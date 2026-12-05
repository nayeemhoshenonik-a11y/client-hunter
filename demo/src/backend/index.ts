// ডেমোর ঢোকার দরজা: অ্যাপের সব নেটওয়ার্ক অনুরোধ (Supabase, /api) এখানে ধরে নকল উত্তর দেয়।
// কোনো তথ্য ইন্টারনেটে যায় না; সব ফোনের ব্রাউজারেই থাকে।

import { handleApi } from './api';
import { handleRest, type Reply } from './rest';
import { seed, tick } from './sim';
import { getDb, resetDb, setSeed } from './store';
import { sleep } from './util';

export const DEMO_SUPABASE_URL = 'https://demo.supabase.invalid';
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

setSeed(seed);

// ---------- লগইন (যেকোনো ইমেইল/পাসওয়ার্ড) ----------
function b64url(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function session(email: string) {
  const id = '11111111-1111-4111-8111-111111111111';
  const exp = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  const user = {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    identities: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: new Date().toISOString(),
  };
  const access_token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: id, aud: 'authenticated', role: 'authenticated', email, exp, iat: exp - 365 * 24 * 3600, session_id: 'demo' })}.ZGVtbw`;
  return { access_token, token_type: 'bearer', expires_in: 365 * 24 * 3600, expires_at: exp, refresh_token: 'demo-refresh', user };
}

function handleAuth(method: string, url: URL, bodyText: string): Reply {
  const path = url.pathname.replace(/^.*\/auth\/v1/, '');
  if (path === '/token' && method === 'POST') {
    const b = bodyText ? (JSON.parse(bodyText) as { email?: string }) : {};
    return { status: 200, body: session(b.email || 'demo@example.com') };
  }
  if (path === '/user') return { status: 200, body: session('demo@example.com').user };
  if (path === '/logout') return { status: 204, body: null };
  return { status: 404, body: { code: 404, msg: 'not found' } };
}

// ---------- ফেচ ----------
function isApi(u: URL): boolean {
  if (typeof location === 'undefined' || u.origin !== location.origin) return false;
  return u.pathname.startsWith('/api/') || (BASE !== '' && u.pathname.startsWith(`${BASE}/api/`));
}

export function isDemoUrl(input: RequestInfo | URL): boolean {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let u: URL;
  try {
    u = new URL(raw, typeof location === 'undefined' ? 'http://localhost' : location.href);
  } catch {
    return false;
  }
  return u.origin === DEMO_SUPABASE_URL || isApi(u);
}

function toResponse(r: Reply, method: string): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', ...(r.headers ?? {}) });
  const empty = method === 'HEAD' || r.status === 204 || (r.body === null && r.status === 201);
  return new Response(empty ? null : JSON.stringify(r.body), { status: r.status, headers });
}

export async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  installDemoBackend();
  const req = new Request(input instanceof URL ? input.href : input, init);
  const url = new URL(req.url);
  const method = req.method.toUpperCase();
  const body = method === 'GET' || method === 'HEAD' ? '' : await req.text();
  // আসল নেটওয়ার্কের মতো একটু দেরি
  await sleep(url.pathname.includes('/api/') ? 350 : 60);
  getDb();
  let reply: Reply;
  if (url.origin === DEMO_SUPABASE_URL && url.pathname.startsWith('/rest/v1/')) reply = handleRest(method, url, req.headers, body);
  else if (url.origin === DEMO_SUPABASE_URL && url.pathname.startsWith('/auth/v1/')) reply = handleAuth(method, url, body);
  else reply = handleApi(method, BASE && url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : url.pathname, body);
  return toResponse(reply, method);
}

// ---------- চালু ----------
let installed = false;

export function installDemoBackend() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => (isDemoUrl(input) ? demoFetch(input, init) : original(input, init))) as typeof window.fetch;
  getDb();
  // "ওয়ার্কার" — পাতা খোলা থাকলে কাজ চলে
  setInterval(() => {
    try {
      tick();
    } catch (e) {
      console.error('demo worker', e);
    }
  }, 700);
}

export function resetDemo() {
  resetDb();
}
