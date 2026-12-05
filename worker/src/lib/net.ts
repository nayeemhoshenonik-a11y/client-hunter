// নিরাপদ HTTP: শুধু পাবলিক ইন্টারনেটের সাইট (লোকাল/প্রাইভেট আইপি নিষেধ), আকারের সীমা, সাইট প্রতি গতি সীমা।
// কারণ: Google লিস্টিংয়ের "ওয়েবসাইট" যে কেউ বসাতে পারে — কেউ http://127.0.0.1 বা ক্লাউড মেটাডেটা দিলে
// আপনার সার্ভারের ভেতরের কিছু যেন পড়া না যায় (SSRF)।

import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as ufetch, type Response as UResponse } from 'undici';
import { config } from '../config';

export const USER_AGENT = 'Mozilla/5.0 (compatible; LeadAudit/1.0; +https://example.com/bot)';

export class BlockedUrlError extends Error {}

/** প্রাইভেট/লোকাল/রিজার্ভড আইপি কি না */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number) as [number, number, number, number];
    const [a, b] = p;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8');
  }
  return true;
}

function allowPrivate(): boolean {
  return config().CRAWL_ALLOW_PRIVATE;
}

/** সংযোগের মুহূর্তে আইপি যাচাই (DNS rebinding-ও আটকায়) */
const safeLookup: typeof dns.lookup = ((hostname: string, options: dns.LookupOptions, callback: (...a: unknown[]) => void) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = (addresses as dns.LookupAddress[]).filter((a) => allowPrivate() || !isPrivateIp(a.address));
    if (!list.length) return callback(new BlockedUrlError(`blocked private address for ${hostname}`));
    if (options.all) return callback(null, list);
    const first = list[0]!;
    return callback(null, first.address, first.family);
  });
}) as typeof dns.lookup;

let agent: Agent | null = null;
function dispatcher(): Agent {
  if (!agent) {
    agent = new Agent({
      connect: { lookup: safeLookup, timeout: 15_000 },
      headersTimeout: 20_000,
      bodyTimeout: 20_000,
      connections: 20,
    });
  }
  return agent;
}

export async function closeNet(): Promise<void> {
  if (agent) {
    const a = agent;
    agent = null;
    await a.close();
  }
}

/** URL প্রাথমিক যাচাই: শুধু http/https, সাধারণ পোর্ট, আইপি হলে পাবলিক */
export function assertCrawlableUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError(`invalid url: ${raw}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BlockedUrlError(`bad protocol: ${u.protocol}`);
  if (u.username || u.password) throw new BlockedUrlError('credentials in url');
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  if (!allowPrivate() && ![80, 443, 8080, 8443].includes(port)) throw new BlockedUrlError(`port ${port} not allowed`);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate()) {
    if (net.isIP(host) && isPrivateIp(host)) throw new BlockedUrlError(`private ip ${host}`);
    if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) throw new BlockedUrlError(`local host ${host}`);
  }
  return u;
}

// ---------- সাইট প্রতি গতি সীমা (সেকেন্ডে সর্বোচ্চ ১টা অনুরোধ) ----------
const nextSlot = new Map<string, number>();
export async function politeWait(host: string, minGapMs = 1000): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + minGapMs);
  if (nextSlot.size > 5000) {
    for (const [h, t] of nextSlot) if (t < now) nextSlot.delete(h);
  }
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export type FetchedPage = {
  url: string; // চূড়ান্ত URL (রিডাইরেক্টের পর)
  status: number;
  contentType: string;
  body: string;
  redirects: string[];
};

const MAX_BYTES = 3 * 1024 * 1024;

function decodeBody(buf: Uint8Array, contentType: string): string {
  const m = /charset=([^;]+)/i.exec(contentType);
  const charset = (m?.[1] ?? 'utf-8').trim().replace(/["']/g, '').toLowerCase();
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

async function readLimited(res: UResponse): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) {
      chunks.push(chunk.subarray(0, chunk.byteLength - (total - MAX_BYTES)));
      break;
    }
    chunks.push(chunk);
  }
  const out = new Uint8Array(Math.min(total, MAX_BYTES));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/**
 * একটা পাতা আনা — প্রতিটি রিডাইরেক্ট আলাদাভাবে যাচাই করে (সর্বোচ্চ ৫টা)।
 * শুধু HTML/টেক্সট পড়ে; অন্য ধরনের ফাইল হলে body খালি।
 */
export async function fetchPage(
  rawUrl: string,
  opts: {
    timeoutMs?: number;
    method?: 'GET' | 'HEAD';
    signal?: AbortSignal;
    /** রিডাইরেক্ট এমন হোস্টে গেলে (যেমন facebook.com) সেখানে না গিয়ে থামা */
    stopAtHost?: (host: string) => boolean;
  } = {},
): Promise<FetchedPage> {
  let url = assertCrawlableUrl(rawUrl);
  const redirects: string[] = [];
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
  const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;

  for (let hop = 0; hop <= 5; hop++) {
    await politeWait(url.host);
    const res = await ufetch(url, {
      method: opts.method ?? 'GET',
      redirect: 'manual',
      signal,
      dispatcher: dispatcher(),
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'accept-language': 'en,bn;q=0.8',
      },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => {});
      const next = new URL(res.headers.get('location')!, url);
      redirects.push(next.toString());
      if (opts.stopAtHost?.(next.hostname)) {
        return { url: next.toString(), status: res.status, contentType: '', body: '', redirects };
      }
      url = assertCrawlableUrl(next.toString());
      continue;
    }
    const contentType = res.headers.get('content-type') ?? '';
    const isText = /text\/html|application\/xhtml|text\/plain/i.test(contentType) || contentType === '';
    let body = '';
    if (opts.method !== 'HEAD' && isText) body = decodeBody(await readLimited(res), contentType);
    else await res.body?.cancel().catch(() => {});
    return { url: url.toString(), status: res.status, contentType, body, redirects };
  }
  throw new Error('too many redirects');
}

/** ত্রুটির ধরন: TLS/সার্টিফিকেট সমস্যা কি না */
export function isTlsError(e: unknown): boolean {
  const s = errorChain(e);
  return /CERT|SSL|TLS|self[- ]signed|unable to verify|ERR_TLS|EPROTO|altnames/i.test(s);
}

export function isDnsError(e: unknown): boolean {
  return /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(errorChain(e));
}

export function errorChain(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    if (cur instanceof Error) {
      parts.push(`${cur.name}:${(cur as { code?: string }).code ?? ''}:${cur.message}`);
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join(' <- ');
}

/** সহজ সেমাফোর — একসঙ্গে সর্বোচ্চ n টা কাজ */
export function semaphore(n: number) {
  let active = 0;
  const waiters: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    // জায়গা খালি না থাকলে অপেক্ষা; ছাড়ার সময় জায়গাটা সরাসরি পরের জনকে দেওয়া হয়
    if (active >= n) await new Promise<void>((r) => waiters.push(r));
    else active++;
    try {
      return await fn();
    } finally {
      const next = waiters.shift();
      if (next) next();
      else active--;
    }
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
