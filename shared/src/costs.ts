// খরচের হিসাব — দাম যাচাই: Google Maps Platform pricing ও Claude pricing (ডিসেম্বর ২০২৬)
// দাম বদলালে শুধু এই ফাইল বদলান।

export const GOOGLE_PRICING = {
  /** Text Search Essentials (IDs Only) — সীমাহীন ফ্রি */
  places_search_ids: { freePerMonth: Infinity, usdPer1000: 0 },
  /** Place Details Pro (displayName ইত্যাদি) */
  places_details_pro: { freePerMonth: 5000, usdPer1000: 17 },
  /** Place Details Enterprise (ফোন, ওয়েবসাইট, রেটিং) */
  places_details_enterprise: { freePerMonth: 1000, usdPer1000: 20 },
  /** PageSpeed Insights — ফ্রি (দিনে ২৫,০০০) */
  pagespeed: { freePerMonth: Infinity, usdPer1000: 0 },
} as const;

export type UsageKind = keyof typeof GOOGLE_PRICING | 'claude_briefs';

export const CLAUDE_MODELS = {
  brief: 'claude-sonnet-5-5',
  small: 'claude-haiku-5-5',
} as const;

/** USD প্রতি মিলিয়ন টোকেন */
export const CLAUDE_PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export const WEB_SEARCH_USD_EACH = 10 / 1000;

export type ClaudeUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

export function claudeCostUsd(model: string, u: ClaudeUsage): number {
  const p = CLAUDE_PRICING[model] ?? CLAUDE_PRICING['claude-sonnet-5-5']!;
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  const cost =
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
      1e6 +
    searches * WEB_SEARCH_USD_EACH;
  return Math.round(cost * 1e6) / 1e6; // ৬ দশমিক — Haiku-র ছোট খরচও ঠিকঠাক
}

/** মাসের ব্যবহার থেকে Google-এর আনুমানিক বিল */
export function googleMonthlyUsd(counts: Partial<Record<keyof typeof GOOGLE_PRICING, number>>): number {
  let total = 0;
  for (const [k, p] of Object.entries(GOOGLE_PRICING)) {
    const n = counts[k as keyof typeof GOOGLE_PRICING] ?? 0;
    if (Number.isFinite(p.freePerMonth)) total += (Math.max(0, n - p.freePerMonth) * p.usdPer1000) / 1000;
  }
  return Math.round(total * 100) / 100;
}
