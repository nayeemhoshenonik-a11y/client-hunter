// ওয়েবসাইট অডিট — গাইডের অংশ ৮
// সাইট আছে কি না, থাকলে কতটা দুর্বল, আর কোন পথে যোগাযোগ করা যায়।
// নিয়ম: প্রতি সাইটে সর্বোচ্চ ৪টা পাতা, সেকেন্ডে একটার বেশি অনুরোধ নয়, robots.txt মানা, HTML জমা নয়।

import type { SiteStatus } from '@ch/shared';
import { bnToEnDigits } from '@ch/shared';
import { config } from '../config';
import { renderHtml } from './browser';
import { contactPages, extractContacts, mergeContacts, type ExtractedContacts } from './contacts';
import { looksParkedOrDead, pageTitle, visibleText } from './html';
import { assertCrawlableUrl, errorChain, fetchPage, isDnsError, isTlsError, semaphore, sleep, type FetchedPage } from './net';
import { isAllowed } from './robots';
import { incrementUsage } from './usage';

/** ওয়েবসাইটের জায়গায় এগুলো থাকলে আসলে নিজের সাইট নেই */
const SOCIAL_HOSTS =
  /(^|\.)(facebook\.com|fb\.com|fb\.me|m\.me|instagram\.com|linktr\.ee|wa\.me|whatsapp\.com|tiktok\.com|youtube\.com|youtu\.be|x\.com|twitter\.com|linkedin\.com|pinterest\.com|daraz\.com\.bd|foodpanda\.com\.bd|foodpanda\.com|beacons\.ai|bio\.link|linkin\.bio|taplink\.cc)$/i;

/** Google-এর নিজের প্রোফাইল/ম্যাপ লিংক — মানে ওয়েবসাইট নেই */
const GOOGLE_PROFILE = /(^|\.)(g\.page|business\.site|maps\.app\.goo\.gl|goo\.gl)$|^(maps\.)?google\.[a-z.]+$|^business\.google\.com$/i;

export function isSocialHost(host: string): boolean {
  return SOCIAL_HOSTS.test(host.toLowerCase().replace(/^www\./, ''));
}

export function isGoogleProfileHost(host: string): boolean {
  return GOOGLE_PROFILE.test(host.toLowerCase().replace(/^www\./, ''));
}

export type AuditResult = {
  site_status: SiteStatus;
  final_url: string | null;
  site_host: string | null;
  has_ssl: boolean | null;
  copyright_year: number | null;
  has_online_order: boolean | null;
  has_booking: boolean | null;
  social_links: string[];
  contacts: ExtractedContacts;
  note: string | null;
  pages_fetched: number;
};

const EMPTY_CONTACTS: ExtractedContacts = { emails: [], phones: [], whatsapp: [], facebook: [], instagram: [] };

function base(status: SiteStatus, extra: Partial<AuditResult> = {}): AuditResult {
  return {
    site_status: status,
    final_url: null,
    site_host: null,
    has_ssl: null,
    copyright_year: null,
    has_online_order: null,
    has_booking: null,
    social_links: [],
    contacts: EMPTY_CONTACTS,
    note: null,
    pages_fetched: 0,
    ...extra,
  };
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** ফুটারের © সাল (বাংলা সংখ্যাও) */
export function copyrightYear(text: string, now = new Date()): number | null {
  const t = bnToEnDigits(text);
  const max = now.getFullYear() + 1;
  const years = [...t.matchAll(/(?:©|\(c\)|copyright)\s*(?:\d{4}\s*[-–—]\s*)?(\d{4})/gi)]
    .map((m) => Number(m[1]))
    .filter((y) => y >= 1995 && y <= max);
  return years.length ? Math.max(...years) : null;
}

export function detectOrder(text: string): boolean {
  return /(add to cart|add to bag|checkout|order now|order online|buy now|shop now|place order|অর্ডার করুন|অর্ডার দিন|কার্টে যোগ|এখনই কিনুন)/i.test(text);
}

export function detectBooking(text: string): boolean {
  return /(book now|book a table|book an appointment|book appointment|make an appointment|reservation|reserve a table|reserve now|বুকিং|অ্যাপয়েন্টমেন্ট|অ্যাপয়েনমেন্ট|সিরিয়াল নিন|সিরিয়াল দিন)/i.test(text);
}

const stopAtHost = (h: string) => isSocialHost(h) || isGoogleProfileHost(h);

async function fetchWithRetry(url: string, method: 'GET' | 'HEAD', signal?: AbortSignal): Promise<FetchedPage> {
  try {
    return await fetchPage(url, { method, signal, stopAtHost });
  } catch (e) {
    if (signal?.aborted || isTlsError(e) || isDnsError(e)) throw e;
    await sleep(3000); // সাময়িক সমস্যা হলে একবার আবার
    return fetchPage(url, { method, signal, stopAtHost });
  }
}

export async function auditSite(websiteUri: string | null | undefined, signal?: AbortSignal): Promise<AuditResult> {
  const raw = websiteUri?.trim();
  if (!raw) return base('none');

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
  } catch {
    return base('broken', { note: 'invalid_url' });
  }

  if (isGoogleProfileHost(url.hostname)) return base('none', { note: 'google_profile_link' });
  if (isSocialHost(url.hostname)) {
    return base('social_only', { final_url: url.toString(), social_links: [url.toString()] });
  }

  try {
    assertCrawlableUrl(url.toString());
  } catch {
    return base('unknown', { final_url: url.toString(), site_host: hostOf(url.toString()), note: 'blocked_url' });
  }

  const allowed = await isAllowed(url.toString(), signal).catch(() => true);
  let pagesFetched = 0;
  let page: FetchedPage | null = null;
  let sslBroken = false;

  try {
    page = await fetchWithRetry(url.toString(), allowed ? 'GET' : 'HEAD', signal);
    pagesFetched++;
  } catch (e) {
    if (signal?.aborted) throw e;
    if (isTlsError(e) && url.protocol === 'https:') {
      // https ভাঙা → http দিয়ে চেষ্টা; চললে সাইট আছে কিন্তু SSL নেই
      sslBroken = true;
      const httpUrl = new URL(url.toString());
      httpUrl.protocol = 'http:';
      try {
        page = await fetchPage(httpUrl.toString(), { method: allowed ? 'GET' : 'HEAD', signal, stopAtHost });
        pagesFetched++;
      } catch {
        page = null;
      }
    }
    if (!page) {
      return base('broken', {
        final_url: url.toString(),
        site_host: hostOf(url.toString()),
        note: isDnsError(e) ? 'dns_not_found' : isTlsError(e) ? 'ssl_error' : `fetch_failed: ${errorChain(e).slice(0, 120)}`,
        pages_fetched: pagesFetched,
      });
    }
  }

  let finalUrl = page.url;
  const finalHost = hostOf(finalUrl);
  if (finalHost && isGoogleProfileHost(finalHost)) return base('none', { note: 'redirects_to_google_profile', pages_fetched: pagesFetched });
  if (finalHost && isSocialHost(finalHost)) {
    return base('social_only', { final_url: finalUrl, social_links: [finalUrl], note: 'redirects_to_social', pages_fetched: pagesFetched });
  }
  const hasSsl = sslBroken ? false : finalUrl.startsWith('https://');

  // robots.txt হোমপেজ পড়তে না দিলে: শুধু সাইট খোলে কি না (HEAD)
  if (!allowed) {
    const st: SiteStatus = page.status >= 200 && page.status < 400 ? 'ok' : page.status === 404 || page.status === 410 || page.status >= 500 ? 'broken' : 'unknown';
    return base(st, { final_url: finalUrl, site_host: finalHost, has_ssl: hasSsl, note: 'robots_disallow', pages_fetched: pagesFetched });
  }

  let html = page.body;
  if ([401, 403, 429, 503].includes(page.status)) {
    // বট আটকানো সাইট — ব্রাউজার দিয়ে একবার চেষ্টা
    const r = await renderHtml(finalUrl);
    if (r && r.status >= 200 && r.status < 400 && visibleText(r.html).length > 200) {
      html = r.html;
      finalUrl = r.finalUrl;
    } else {
      return base('unknown', { final_url: finalUrl, site_host: finalHost, has_ssl: hasSsl, note: `http_${page.status}`, pages_fetched: pagesFetched });
    }
  } else if (page.status >= 400 || page.status < 200) {
    return base('broken', { final_url: finalUrl, site_host: finalHost, has_ssl: hasSsl, note: `http_${page.status}`, pages_fetched: pagesFetched });
  }

  // JavaScript-নির্ভর সাইট: লেখা খুব কম হলে ব্রাউজারে রেন্ডার
  if (visibleText(html).length < 500) {
    const r = await renderHtml(finalUrl);
    if (r && visibleText(r.html).length > visibleText(html).length) html = r.html;
  }

  const text = visibleText(html);
  const title = pageTitle(html);
  if (looksParkedOrDead(text, title)) {
    return base('broken', { final_url: finalUrl, site_host: finalHost, has_ssl: hasSsl, note: 'parked_or_placeholder', pages_fetched: pagesFetched });
  }
  if (text.length < 40) {
    return base('broken', { final_url: finalUrl, site_host: finalHost, has_ssl: hasSsl, note: 'empty_page', pages_fetched: pagesFetched });
  }

  const found: ExtractedContacts[] = [extractContacts(html)];
  let allText = text;
  // Contact/About পাতা (সর্বোচ্চ ৩টা — মোট ৪ পাতা)
  for (const p of contactPages(html, finalUrl)) {
    if (pagesFetched >= 4 || signal?.aborted) break;
    try {
      if (!(await isAllowed(p, signal))) continue;
      const sub = await fetchPage(p, { signal, timeoutMs: 15_000 });
      pagesFetched++;
      if (sub.status >= 200 && sub.status < 300 && sub.body) {
        found.push(extractContacts(sub.body));
        allText += ' ' + visibleText(sub.body);
      }
    } catch {
      /* একটা পাতা না খুললে বাকিগুলো চলবে */
    }
  }
  const contacts = mergeContacts(found);

  return {
    site_status: 'ok',
    final_url: finalUrl,
    site_host: hostOf(finalUrl),
    has_ssl: hasSsl,
    copyright_year: copyrightYear(text),
    has_online_order: detectOrder(allText),
    has_booking: detectBooking(allText),
    social_links: [...new Set([...contacts.facebook, ...contacts.instagram])].slice(0, 6),
    contacts,
    note: null,
    pages_fetched: pagesFetched,
  };
}

// ---------- মোবাইল গতি (PageSpeed Insights, strategy=mobile) ----------
let psLimit: ReturnType<typeof semaphore> | null = null;

export async function mobileScore(url: string, signal?: AbortSignal): Promise<number | null> {
  if (!psLimit) psLimit = semaphore(config().PAGESPEED_CONCURRENCY);
  return psLimit(async () => {
    const api = new URL(config().PAGESPEED_URL);
    api.searchParams.set('url', url);
    api.searchParams.set('strategy', 'mobile');
    api.searchParams.set('category', 'performance');
    api.searchParams.set('key', config().GOOGLE_SERVER_KEY);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) return null;
      try {
        await incrementUsage('pagespeed');
        // একটা টেস্টে ২০–৬০ সেকেন্ড লাগতে পারে
        const timeout = AbortSignal.timeout(90_000);
        const res = await fetch(api, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
        if (res.status === 429 || res.status >= 500) {
          await sleep(attempt === 0 ? 10_000 : 30_000);
          continue;
        }
        if (!res.ok) return null; // যেমন 400: সাইট লোড হয়নি
        const json = (await res.json()) as { lighthouseResult?: { categories?: { performance?: { score?: number | null } } } };
        const s = json.lighthouseResult?.categories?.performance?.score;
        return typeof s === 'number' ? Math.round(s * 100) : null;
      } catch {
        if (signal?.aborted) return null;
      }
    }
    return null;
  });
}
