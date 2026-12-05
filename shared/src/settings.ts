// অ্যাপের সেটিংস (app_settings টেবিলের একমাত্র সারি)

import { z } from 'zod';
import { DEFAULT_WEIGHTS, HOT_SCORE, WARM_SCORE, normalizeWeights, type ScoreWeights } from './score';

/**
 * পরিচিত চেইন ব্র্যান্ড — এদের নিজস্ব ওয়েবসাইট/টিম আছে, তাই লিড নয়। সেটিংসে বদলানো যায়।
 * শুধু স্বতন্ত্র নাম রাখা হয়েছে; "Yellow", "Apex"-এর মতো সাধারণ শব্দ রাখলে ছোট দোকানও ভুলে বাদ পড়বে।
 */
export const DEFAULT_CHAIN_BRANDS = [
  'KFC',
  'Pizza Hut',
  "Domino's",
  'Burger King',
  'Starbucks',
  'Shwapno',
  'Meena Bazar',
  'Unimart',
  'Aarong',
  'Kacchi Bhai',
  "Sultan's Dine",
  'Chillox',
  'Star Kabab',
  'Popular Diagnostic',
  'Lazz Pharma',
  'Tasty Treat',
];

/** বিল্ডার/শেয়ার্ড হোস্ট — একই হোস্টে অনেক ব্যবসা থাকলেও এরা চেইন নয় */
export const SHARED_SITE_HOSTS = [
  'wixsite.com',
  'blogspot.com',
  'wordpress.com',
  'sites.google.com',
  'business.site',
  'godaddysites.com',
  'square.site',
  'weebly.com',
  'webnode.page',
  'jimdosite.com',
  'shopify.com',
  'myshopify.com',
  'carrd.co',
  'notion.site',
  'netlify.app',
  'vercel.app',
  'github.io',
];

export function isSharedSiteHost(host: string | null | undefined): boolean {
  if (!host) return true;
  const h = host.toLowerCase();
  return SHARED_SITE_HOSTS.some((s) => h === s || h.endsWith(`.${s}`));
}

export type AppSettings = {
  owner_name: string;
  portfolio_url: string;
  score_weights: ScoreWeights;
  hot_score: number;
  warm_score: number;
  auto_brief: boolean;
  auto_brief_min_score: number;
  /** লিড খুললে ব্রিফ না থাকলে নিজে থেকে বানানো (গাইডের অংশ ৭, ধাপ ৫) */
  brief_on_open: boolean;
  brief_use_web_search: boolean;
  brief_system_prompt: string | null;
  whatsapp_daily_limit: number;
  chain_brands: string[];
  monthly_ai_budget_usd: number;
  daily_details_limit: number;
};

export const DEFAULT_SETTINGS: AppSettings = {
  owner_name: '',
  portfolio_url: '',
  score_weights: { ...DEFAULT_WEIGHTS },
  hot_score: HOT_SCORE,
  warm_score: WARM_SCORE,
  auto_brief: true,
  auto_brief_min_score: HOT_SCORE,
  brief_on_open: true,
  brief_use_web_search: false,
  brief_system_prompt: null,
  whatsapp_daily_limit: 25,
  chain_brands: DEFAULT_CHAIN_BRANDS,
  monthly_ai_budget_usd: 10,
  daily_details_limit: 300,
};

export const settingsPatchSchema = z
  .object({
    owner_name: z.string().max(100),
    portfolio_url: z.union([z.literal(''), z.url().max(300)]),
    score_weights: z.record(z.string(), z.number().int().min(-100).max(100)),
    hot_score: z.number().int().min(1).max(100),
    warm_score: z.number().int().min(0).max(99),
    auto_brief: z.boolean(),
    auto_brief_min_score: z.number().int().min(0).max(100),
    brief_on_open: z.boolean(),
    brief_use_web_search: z.boolean(),
    brief_system_prompt: z.string().max(8000).nullable(),
    whatsapp_daily_limit: z.number().int().min(1).max(200),
    chain_brands: z.array(z.string().trim().min(2).max(80)).max(500),
    monthly_ai_budget_usd: z.number().min(0).max(1000),
    daily_details_limit: z.number().int().min(10).max(5000),
  })
  .partial();

export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

/** ডেটাবেসের সারি (বা যেকোনো অবজেক্ট) থেকে নিরাপদ সেটিংস — ভুল/অনুপস্থিত মানে ডিফল্ট */
export function normalizeSettings(row: unknown): AppSettings {
  const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  const s: AppSettings = { ...DEFAULT_SETTINGS, score_weights: normalizeWeights(r.score_weights) };
  const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
  const int = (v: unknown, d: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d;
  s.owner_name = str(r.owner_name, '');
  s.portfolio_url = str(r.portfolio_url, '');
  s.hot_score = int(r.hot_score, HOT_SCORE, 1, 100);
  s.warm_score = int(r.warm_score, WARM_SCORE, 0, 99);
  if (s.warm_score >= s.hot_score) s.warm_score = Math.max(0, s.hot_score - 1);
  s.auto_brief = typeof r.auto_brief === 'boolean' ? r.auto_brief : DEFAULT_SETTINGS.auto_brief;
  s.auto_brief_min_score = int(r.auto_brief_min_score, DEFAULT_SETTINGS.auto_brief_min_score, 0, 100);
  s.brief_on_open = typeof r.brief_on_open === 'boolean' ? r.brief_on_open : DEFAULT_SETTINGS.brief_on_open;
  s.brief_use_web_search = typeof r.brief_use_web_search === 'boolean' ? r.brief_use_web_search : false;
  s.brief_system_prompt = typeof r.brief_system_prompt === 'string' && r.brief_system_prompt.trim() ? r.brief_system_prompt : null;
  s.whatsapp_daily_limit = int(r.whatsapp_daily_limit, DEFAULT_SETTINGS.whatsapp_daily_limit, 1, 200);
  s.chain_brands = Array.isArray(r.chain_brands)
    ? r.chain_brands.filter((x): x is string => typeof x === 'string' && x.trim().length >= 2)
    : DEFAULT_CHAIN_BRANDS;
  const budget = Number(r.monthly_ai_budget_usd);
  s.monthly_ai_budget_usd = Number.isFinite(budget) && budget >= 0 ? budget : DEFAULT_SETTINGS.monthly_ai_budget_usd;
  s.daily_details_limit = int(r.daily_details_limit, DEFAULT_SETTINGS.daily_details_limit, 10, 5000);
  return s;
}

const GENERIC_WORDS = new Set([
  'the', 'new', 'best', 'shop', 'store', 'restaurant', 'cafe', 'and', 'of', 'bd', 'bangladesh', 'dhaka', 'ltd', 'limited',
  'house', 'center', 'centre', 'point', 'corner', 'mart', 'enterprise', 'traders', 'trading', 'fashion', 'food', 'foods',
  'hotel', 'clinic', 'beauty', 'salon', 'parlour', 'parlor', 'pharmacy', 'super', 'zone', 'world',
]);

function nameTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * দুটো নামের শুরুর অংশ একই ব্র্যান্ড কি না — যেমন "Kacchi Bhai Mirpur" ও "Kacchi Bhai Dhanmondi"।
 * "Fashion House" ও "Fashion World"-এর মতো সাধারণ শব্দের মিল গোনা হয় না।
 */
export function sharesBrandPrefix(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  const common: string[] = [];
  for (let i = 0; i < Math.min(ta.length, tb.length); i++) {
    if (ta[i] !== tb[i]) break;
    common.push(ta[i]!);
  }
  return common.some((t) => t.length >= 3 && !GENERIC_WORDS.has(t) && !/^\d+$/.test(t));
}

/** ব্যবসার নাম কোনো চেইন ব্র্যান্ডের সঙ্গে মেলে কি না (বড়-ছোট হাতের অক্ষর ও বাড়তি চিহ্ন বাদে, পুরো শব্দ হিসেবে) */
export function matchesChainBrand(name: string | null | undefined, brands: string[]): boolean {
  if (!name) return false;
  const norm = (s: string) =>
    ` ${s
      .toLowerCase()
      .replace(/[’'`]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()} `;
  const n = norm(name);
  return brands.some((b) => {
    const nb = norm(b);
    return nb.trim().length >= 2 && n.includes(nb);
  });
}
