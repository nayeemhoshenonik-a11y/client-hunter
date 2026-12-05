// লিড স্কোর (১০০-এর মধ্যে) — গাইডের অংশ ৯
// ৭০+ গরম (লাল পিন), ৪০–৬৯ মাঝারি (হলুদ), ৪০-এর নিচে পরে (ধূসর)

import type { SiteStatus } from './types';

export const DEFAULT_WEIGHTS = {
  no_website: 30,
  social_only: 25,
  broken_site: 25,
  slow_mobile: 15,
  no_ssl: 10,
  outdated: 10,
  strong_reputation: 20,
  new_business: 15,
  competitor_has_site: 10, // ধাপ ২
  review_complaints: 10, // ধাপ ২
  no_phone: -20,
} as const;

export type ScoreKey = keyof typeof DEFAULT_WEIGHTS;
export type ScoreWeights = Record<ScoreKey, number>;

export const SCORE_KEYS = Object.keys(DEFAULT_WEIGHTS) as ScoreKey[];

/**
 * গাইডে গরম = ৭০+, মাঝারি = ৪০–৬৯। কিন্তু MVP-তে ধাপ ২-এর সংকেত (প্রতিযোগী, রিভিউর অভিযোগ — মোট ২০) নেই,
 * তাই সবচেয়ে ভালো লিডও (ওয়েবসাইট নেই ৩০ + ভালো রিভিউ ২০ + নতুন ১৫) সর্বোচ্চ ৬৫ পায়।
 * সেজন্য MVP-র ডিফল্ট ৫০/৩০; ধাপ ২ যোগ হলে সেটিংসে ৭০/৪০ করুন।
 */
export const HOT_SCORE = 50;
export const WARM_SCORE = 30;

/** কিছু থ্রেশহোল্ড */
export const SCORE_RULES = {
  slowMobileBelow: 50,
  outdatedYears: 3,
  strongRating: 4.0,
  strongReviewCount: 50,
} as const;

export type ScoreInput = {
  businessStatus?: string | null;
  rating?: number | null;
  userRatingCount?: number | null;
  hasPhone: boolean;
  isNewBusiness: boolean;
  isChain: boolean;
  audit: {
    site_status: SiteStatus;
    mobile_score?: number | null;
    has_ssl?: boolean | null;
    copyright_year?: number | null;
  };
  competitorHasSite?: boolean; // ধাপ ২
  reviewComplaints?: boolean; // ধাপ ২
};

export type ScoreResult =
  | { score: number; reasons: Partial<Record<ScoreKey, number>>; skip: null }
  | { score: null; reasons: Record<string, never>; skip: 'closed_permanently' | 'chain' };

/** সেটিংস থেকে আসা ওজন যাচাই করে ডিফল্টের সঙ্গে মেলায় */
export function normalizeWeights(input: unknown): ScoreWeights {
  const w: ScoreWeights = { ...DEFAULT_WEIGHTS };
  if (input && typeof input === 'object') {
    for (const k of SCORE_KEYS) {
      const v = (input as Record<string, unknown>)[k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= -100 && v <= 100) w[k] = Math.round(v);
    }
  }
  return w;
}

export function scoreLead(x: ScoreInput, weights: ScoreWeights = DEFAULT_WEIGHTS, now: Date = new Date()): ScoreResult {
  if (x.businessStatus === 'CLOSED_PERMANENTLY') return { score: null, reasons: {}, skip: 'closed_permanently' };
  if (x.isChain) return { score: null, reasons: {}, skip: 'chain' };

  const r: Partial<Record<ScoreKey, number>> = {};
  const add = (k: ScoreKey) => {
    if (weights[k] !== 0) r[k] = weights[k];
  };
  const a = x.audit;

  if (a.site_status === 'none') add('no_website');
  if (a.site_status === 'social_only') add('social_only');
  if (a.site_status === 'broken') add('broken_site');
  if (a.site_status === 'ok') {
    if (a.mobile_score != null && a.mobile_score < SCORE_RULES.slowMobileBelow) add('slow_mobile');
    if (a.has_ssl === false) add('no_ssl');
    if (a.copyright_year && a.copyright_year < now.getFullYear() - SCORE_RULES.outdatedYears) add('outdated');
  }
  if ((x.rating ?? 0) >= SCORE_RULES.strongRating && (x.userRatingCount ?? 0) >= SCORE_RULES.strongReviewCount) {
    add('strong_reputation');
  }
  if (x.isNewBusiness) add('new_business');
  if (x.competitorHasSite) add('competitor_has_site');
  if (x.reviewComplaints) add('review_complaints');
  if (!x.hasPhone) add('no_phone');

  const total = Object.values(r).reduce((s, v) => s + (v ?? 0), 0);
  return { score: Math.max(0, Math.min(100, total)), reasons: r, skip: null };
}

export function scoreBand(
  score: number | null | undefined,
  hot: number = HOT_SCORE,
  warm: number = WARM_SCORE,
): 'hot' | 'warm' | 'cold' | 'none' {
  if (score == null) return 'none';
  if (score >= hot) return 'hot';
  if (score >= warm) return 'warm';
  return 'cold';
}

export const SCORE_COLORS = { hot: '#dc2626', warm: '#f59e0b', cold: '#9ca3af', none: '#6b7280' } as const;
