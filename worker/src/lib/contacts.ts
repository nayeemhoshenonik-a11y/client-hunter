// ব্যবসার নিজের সাইট থেকে যোগাযোগ: ইমেইল, বাংলাদেশি মোবাইল, WhatsApp, Facebook/Instagram — গাইডের অংশ ৮

import { findBdMobiles, isBdMobile, toE164BD } from '@ch/shared';
import { decodeEntities, hrefs, visibleText } from './html';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,24}/gi;

const JUNK_EMAIL =
  /(\.(png|jpe?g|gif|webp|svg|avif|css|js)$|@example\.|example\.com$|@sentry|sentry\.io$|wixpress\.com$|@(domain|email|yourdomain|company|mail)\.(com|net|org)$|^(name|user|username|your|youremail|yourname|email|test)@|@2x|^u00|^[0-9a-f]{24,}@)/i;

/** Cloudflare-এর লুকানো ইমেইল (data-cfemail) খোলা */
export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out.includes('@') ? out : null;
}

function cleanEmail(e: string): string | null {
  const v = e.trim().toLowerCase().replace(/^mailto:/, '').split('?')[0]!;
  const at = v.indexOf('@');
  if (at < 1 || at > 64 || v.length > 254) return null;
  if (JUNK_EMAIL.test(v)) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(v)) return null;
  return v;
}

const SOCIAL_SKIP = /\/(sharer|share|dialog|plugins|tr\?|tr\/|login|privacy|policies|help|watch|hashtag|intent)(\b|\/|\.php)|[?&](u|href)=/i;

function normalizeSocial(url: string, kind: 'facebook' | 'instagram'): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www\.|m\.|web\.|business\.)/, '');
    const okHost = kind === 'facebook' ? /^(facebook\.com|fb\.com|fb\.me)$/ : /^instagram\.com$/;
    if (!okHost.test(host)) return null;
    if (SOCIAL_SKIP.test(u.pathname + u.search)) return null;
    const path = u.pathname.replace(/\/+$/, '');
    if (!path || path === '/') return null;
    // profile.php?id=... রাখতে হয়
    const keepQuery = /profile\.php/i.test(path) && u.searchParams.get('id') ? `?id=${u.searchParams.get('id')}` : '';
    return `https://www.${kind === 'facebook' && host !== 'fb.me' ? 'facebook.com' : host}${path}${keepQuery}`;
  } catch {
    return null;
  }
}

export type ExtractedContacts = {
  emails: string[];
  phones: string[]; // 8801XXXXXXXXX
  whatsapp: string[]; // 8801XXXXXXXXX বা wa.me লিংক
  facebook: string[];
  instagram: string[];
};

export function extractContacts(html: string): ExtractedContacts {
  const text = visibleText(html);
  const links = hrefs(html);

  const emails = new Set<string>();
  for (const m of text.match(EMAIL) ?? []) {
    const e = cleanEmail(m);
    if (e) emails.add(e);
  }
  for (const l of links) {
    if (/^mailto:/i.test(l)) {
      const e = cleanEmail(decodeURIComponent(l.replace(/^mailto:/i, '')));
      if (e) emails.add(e);
    }
  }
  for (const m of html.matchAll(/data-cfemail\s*=\s*["']([0-9a-f]+)["']/gi)) {
    const d = decodeCfEmail(m[1]!);
    const e = d ? cleanEmail(d) : null;
    if (e) emails.add(e);
  }
  // [at] / (at) লেখা ইমেইল
  for (const m of text.matchAll(/([a-z0-9._%+-]+)\s*[[(]\s*at\s*[\])]\s*([a-z0-9-]+(?:\s*[[(]\s*dot\s*[\])]\s*|\.)[a-z.]{2,})/gi)) {
    const e = cleanEmail(`${m[1]}@${m[2]!.replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.')}`);
    if (e) emails.add(e);
  }

  const phones = new Set<string>(findBdMobiles(text));
  for (const l of links) {
    if (/^tel:/i.test(l)) {
      const n = toE164BD(decodeURIComponent(l.slice(4)));
      if (isBdMobile(n)) phones.add(n);
    }
  }

  const whatsapp = new Set<string>();
  for (const l of links) {
    const m = /^https?:\/\/(?:wa\.me\/(\+?\d+)|(?:api|web)\.whatsapp\.com\/send\/?\?(?:[^#]*&)?phone=(\+?\d+))/i.exec(l);
    if (m) {
      const n = toE164BD(m[1] ?? m[2] ?? '');
      whatsapp.add(isBdMobile(n) ? n : l.slice(0, 300));
    }
  }

  const facebook = new Set<string>();
  const instagram = new Set<string>();
  for (const l of links) {
    const fb = normalizeSocial(l, 'facebook');
    if (fb) facebook.add(fb);
    const ig = normalizeSocial(l, 'instagram');
    if (ig) instagram.add(ig);
  }

  return {
    emails: [...emails].slice(0, 10),
    phones: [...phones].slice(0, 10),
    whatsapp: [...whatsapp].slice(0, 5),
    facebook: [...facebook].slice(0, 5),
    instagram: [...instagram].slice(0, 5),
  };
}

export function mergeContacts(list: ExtractedContacts[]): ExtractedContacts {
  const m = (k: keyof ExtractedContacts, max: number) => [...new Set(list.flatMap((x) => x[k]))].slice(0, max);
  return { emails: m('emails', 10), phones: m('phones', 10), whatsapp: m('whatsapp', 5), facebook: m('facebook', 5), instagram: m('instagram', 5) };
}

/** একই সাইটের Contact/About পাতার লিংক (সর্বোচ্চ ৩টি) */
export function contactPages(html: string, base: string): string[] {
  const baseUrl = new URL(base);
  const bareHost = (h: string) => h.replace(/^www\./, '');
  const out = new Set<string>();
  for (const l of hrefs(html)) {
    const decoded = decodeEntities(l);
    if (!/contact|about|যোগাযোগ|আমাদের|reach|find-us|location/i.test(decoded)) continue;
    try {
      const u = new URL(decoded, baseUrl);
      if (!['http:', 'https:'].includes(u.protocol)) continue;
      if (bareHost(u.hostname) !== bareHost(baseUrl.hostname)) continue;
      u.hash = '';
      if (u.toString() === baseUrl.toString()) continue;
      if (/\.(pdf|jpe?g|png|zip|docx?)$/i.test(u.pathname)) continue;
      out.add(u.toString());
    } catch {
      /* ignore */
    }
    if (out.size >= 3) break;
  }
  return [...out];
}
