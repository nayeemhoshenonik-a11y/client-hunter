import { describe, expect, it } from 'vitest';
import {
  applyOutcome,
  advance,
  addDaysAtDhakaHour,
  boxAround,
  claudeCostUsd,
  dhakaDateString,
  findBdMobiles,
  formatBdPhone,
  googleMonthlyUsd,
  isBdMobile,
  isSharedSiteHost,
  sharesBrandPrefix,
  isValidRect,
  mapCsvRow,
  matchesChainBrand,
  normalizeSettings,
  normalizeWeights,
  parseBrief,
  rectAreaKm2,
  scoreBand,
  scoreLead,
  splitRect,
  startOfDayDhaka,
  startOfMonthDhaka,
  telHref,
  toE164BD,
  waLink,
  DEFAULT_WEIGHTS,
  BRIEF_JSON_SCHEMA,
} from '../src';

describe('geo', () => {
  it('boxAround makes a ~2km square for 1km radius', () => {
    const r = boxAround(23.8103, 90.4125, 1);
    expect(isValidRect(r)).toBe(true);
    expect(rectAreaKm2(r)).toBeGreaterThan(3.9);
    expect(rectAreaKm2(r)).toBeLessThan(4.1);
    expect(r.low.latitude).toBeLessThan(23.8103);
    expect(r.high.longitude).toBeGreaterThan(90.4125);
  });
  it('rejects bad input', () => {
    expect(() => boxAround(NaN, 90, 1)).toThrow();
    expect(() => boxAround(23, 90, 0)).toThrow();
  });
  it('splitRect covers the parent exactly', () => {
    const r = boxAround(23.75, 90.39, 2);
    const q = splitRect(r);
    const total = q.reduce((s, x) => s + rectAreaKm2(x), 0);
    expect(total).toBeCloseTo(rectAreaKm2(r), 3);
    expect(q[0].low).toEqual(r.low);
    expect(q[3].high).toEqual(r.high);
    q.forEach((x) => expect(isValidRect(x)).toBe(true));
  });
});

describe('phone', () => {
  it('normalizes Bangladeshi numbers', () => {
    expect(toE164BD('01712345678')).toBe('8801712345678');
    expect(toE164BD('+880 1712-345678')).toBe('8801712345678');
    expect(toE164BD('008801712345678')).toBe('8801712345678');
    expect(toE164BD('1712345678')).toBe('8801712345678');
    expect(toE164BD('০১৭১২৩৪৫৬৭৮')).toBe('8801712345678');
    expect(toE164BD('+880 2-9123456')).toBe('88029123456');
    expect(toE164BD('02-9123456')).toBe('88029123456');
  });
  it('detects mobiles', () => {
    expect(isBdMobile('8801712345678')).toBe(true);
    expect(isBdMobile('8801212345678')).toBe(false);
    expect(isBdMobile('88029123456')).toBe(false);
  });
  it('builds links', () => {
    expect(waLink('01712345678', 'হ্যালো ভাই')).toBe(
      'https://wa.me/8801712345678?text=' + encodeURIComponent('হ্যালো ভাই'),
    );
    expect(waLink('01712345678')).toBe('https://wa.me/8801712345678');
    expect(telHref('01712345678')).toBe('tel:+8801712345678');
    expect(formatBdPhone('01712345678')).toBe('+880 1712-345678');
  });
  it('finds mobiles in text without false matches', () => {
    const text = `Call: 01712-345678, হটলাইন ০১৮১১২২৩৩৪৪, +880 1911 223344.
      id=16171234567890 ts 1712345678901 bad 01212345678`;
    const found = findBdMobiles(text).sort();
    expect(found).toEqual(['8801712345678', '8801811223344', '8801911223344'].sort());
  });
});

describe('score', () => {
  const base = { hasPhone: true, isNewBusiness: false, isChain: false };
  const now = new Date('2026-12-05T06:00:00Z');
  it('matches guide example (social only + strong reputation = 45)', () => {
    const r = scoreLead({ ...base, rating: 4.4, userRatingCount: 320, audit: { site_status: 'social_only' } }, DEFAULT_WEIGHTS, now);
    expect(r.score).toBe(45);
    expect(r.reasons).toEqual({ social_only: 25, strong_reputation: 20 });
  });
  it('no website + reputation + new = 65; no phone subtracts', () => {
    const r = scoreLead({ ...base, isNewBusiness: true, rating: 4.5, userRatingCount: 60, audit: { site_status: 'none' } }, DEFAULT_WEIGHTS, now);
    expect(r.score).toBe(65);
    const r2 = scoreLead({ ...base, hasPhone: false, audit: { site_status: 'none' } }, DEFAULT_WEIGHTS, now);
    expect(r2.score).toBe(10);
  });
  it('weak site signals only count when site is ok', () => {
    const r = scoreLead(
      { ...base, audit: { site_status: 'ok', mobile_score: 30, has_ssl: false, copyright_year: 2019 } },
      DEFAULT_WEIGHTS,
      now,
    );
    expect(r.reasons).toEqual({ slow_mobile: 15, no_ssl: 10, outdated: 10 });
    expect(r.score).toBe(35);
    const r2 = scoreLead({ ...base, audit: { site_status: 'ok', mobile_score: 80, has_ssl: true, copyright_year: 2023 } }, DEFAULT_WEIGHTS, now);
    expect(r2.score).toBe(0);
  });
  it('skips closed and chains', () => {
    expect(scoreLead({ ...base, businessStatus: 'CLOSED_PERMANENTLY', audit: { site_status: 'none' } }).skip).toBe('closed_permanently');
    expect(scoreLead({ ...base, isChain: true, audit: { site_status: 'none' } }).score).toBeNull();
  });
  it('clamps between 0 and 100', () => {
    const big = normalizeWeights({ no_website: 90, strong_reputation: 90 });
    expect(scoreLead({ ...base, rating: 5, userRatingCount: 100, audit: { site_status: 'none' } }, big).score).toBe(100);
    expect(scoreLead({ ...base, hasPhone: false, audit: { site_status: 'ok' } }).score).toBe(0);
  });
  it('normalizeWeights ignores junk', () => {
    const w = normalizeWeights({ no_website: 'x', no_ssl: 500, outdated: 12.4, hacker: 99 });
    expect(w.no_website).toBe(30);
    expect(w.no_ssl).toBe(10);
    expect(w.outdated).toBe(12);
    expect('hacker' in w).toBe(false);
  });
  it('bands (MVP defaults 50/30, configurable)', () => {
    expect(scoreBand(50)).toBe('hot');
    expect(scoreBand(49)).toBe('warm');
    expect(scoreBand(29)).toBe('cold');
    expect(scoreBand(null)).toBe('none');
    expect(scoreBand(69, 70, 40)).toBe('warm');
    expect(scoreBand(70, 70, 40)).toBe('hot');
  });
  it('best MVP lead (no site + reputation) is hot by default', () => {
    const r = scoreLead({ hasPhone: true, isNewBusiness: false, isChain: false, rating: 4.3, userRatingCount: 80, audit: { site_status: 'none' } });
    expect(scoreBand(r.score)).toBe('hot');
  });
});

describe('time (Dhaka)', () => {
  it('start of day', () => {
    // 2026-12-05 01:00 Dhaka = 2026-12-04T19:00Z → day starts 2026-12-04T18:00Z
    expect(startOfDayDhaka(new Date('2026-12-04T19:00:00Z')).toISOString()).toBe('2026-12-04T18:00:00.000Z');
    expect(dhakaDateString(new Date('2026-12-04T19:00:00Z'))).toBe('2026-12-05');
  });
  it('start of month', () => {
    expect(startOfMonthDhaka(new Date('2026-12-05T06:00:00Z')).toISOString()).toBe('2026-11-30T18:00:00.000Z');
  });
  it('n days later at 10am Dhaka', () => {
    expect(addDaysAtDhakaHour(new Date('2026-12-05T06:00:00Z'), 2).toISOString()).toBe('2026-12-07T04:00:00.000Z');
  });
});

describe('followup', () => {
  const now = new Date('2026-12-05T06:00:00Z');
  it('status only moves forward', () => {
    expect(advance('meeting', 'contacted')).toBe('meeting');
    expect(advance('new', 'contacted')).toBe('contacted');
    expect(advance('lost', 'replied')).toBe('replied');
    expect(advance('won', 'contacted')).toBe('won');
  });
  it('follows the guide table', () => {
    expect(applyOutcome({ current: 'new', outcome: 'interested', now })).toMatchObject({ status: 'replied' });
    expect(applyOutcome({ current: 'new', outcome: 'interested', now }).nextFollowupAt?.toISOString()).toBe('2026-12-07T04:00:00.000Z');
    expect(applyOutcome({ current: 'new', outcome: 'not_now', now }).nextFollowupAt?.toISOString()).toBe('2026-12-12T04:00:00.000Z');
    expect(applyOutcome({ current: 'new', outcome: 'no_answer', now }).nextFollowupAt?.toISOString()).toBe('2026-12-06T04:00:00.000Z');
    expect(applyOutcome({ current: 'contacted', outcome: 'no', now })).toEqual({ status: 'lost', nextFollowupAt: null, noAnswerExhausted: false });
    expect(applyOutcome({ current: 'replied', outcome: 'wrong_number', now })).toEqual({ status: 'replied', nextFollowupAt: undefined, noAnswerExhausted: false });
    expect(applyOutcome({ current: 'new', outcome: 'won', now }).status).toBe('won');
  });
  it('stops after 3 no-answers', () => {
    const r = applyOutcome({ current: 'contacted', outcome: 'no_answer', now, noAnswerCountBefore: 2 });
    expect(r.nextFollowupAt).toBeNull();
    expect(r.noAnswerExhausted).toBe(true);
  });
  it('meeting uses chosen time if in future', () => {
    const at = new Date('2026-12-10T08:00:00Z');
    expect(applyOutcome({ current: 'replied', outcome: 'meeting_set', now, meetingAt: at }).nextFollowupAt).toEqual(at);
    expect(applyOutcome({ current: 'replied', outcome: 'meeting_set', now, meetingAt: new Date('2020-01-01') }).nextFollowupAt?.toISOString()).toBe(
      '2026-12-06T04:00:00.000Z',
    );
  });
});

describe('brief', () => {
  const valid = {
    summary: 'ভালো রেস্টুরেন্ট',
    weaknesses: [{ point: 'ওয়েবসাইট নেই', evidence: 'website.status', impact: 'অর্ডার কম' }],
    talking_points: ['অনলাইন মেনু'],
    opening_line_call: 'আসসালামু আলাইকুম',
    whatsapp_message: 'হ্যালো',
    objections: [{ objection: 'খরচ বেশি', answer: 'ছোট প্যাকেজ' }],
    suggested_package: 'মেনু + অর্ডার',
    next_step: 'নমুনা পাঠানো',
    confidence: 'High',
  };
  it('parses JSON wrapped in text and lowercases confidence', () => {
    const b = parseBrief('এই নিন:\n```json\n' + JSON.stringify(valid) + '\n```');
    expect(b.confidence).toBe('high');
  });
  it('rejects bad shape', () => {
    expect(() => parseBrief('{"summary": 1}')).toThrow();
    expect(() => parseBrief('no json')).toThrow();
  });
  it('json schema has additionalProperties false everywhere', () => {
    const walk = (o: unknown): void => {
      if (o && typeof o === 'object') {
        const r = o as Record<string, unknown>;
        if (r.type === 'object') expect(r.additionalProperties).toBe(false);
        Object.values(r).forEach(walk);
      }
    };
    walk(BRIEF_JSON_SCHEMA);
  });
});

describe('csv', () => {
  it('maps Outscraper rows', () => {
    const r = mapCsvRow({
      name: 'Kacchi Ghor',
      place_id: 'ChIJ1234567890abcdef',
      phone: '+880 1712-345678',
      site: 'facebook.com/kacchighor',
      rating: '4.4',
      reviews: '1,320',
      business_status: 'OPERATIONAL',
      latitude: '23.80',
      longitude: '90.36',
    });
    expect(r).toMatchObject({ placeId: 'ChIJ1234567890abcdef', reviews: 1320, rating: 4.4, website: 'http://facebook.com/kacchighor', lat: 23.8 });
  });
  it('maps Apify rows', () => {
    const r = mapCsvRow({ title: 'X', placeId: 'ChIJabcdefghijkl', totalScore: '4', reviewsCount: '10', permanentlyClosed: 'true', website: '' });
    expect(r).toMatchObject({ name: 'X', businessStatus: 'CLOSED_PERMANENTLY', website: null });
  });
  it('rejects rows without a valid place id', () => {
    expect(mapCsvRow({ name: 'x' })).toBeNull();
    expect(mapCsvRow({ place_id: 'bad id!' })).toBeNull();
  });
});

describe('settings', () => {
  it('normalizes junk to defaults', () => {
    const s = normalizeSettings({ whatsapp_daily_limit: 9999, auto_brief: 'yes', chain_brands: ['A', 'KFC', 3], monthly_ai_budget_usd: '5' });
    expect(s.whatsapp_daily_limit).toBe(200);
    expect(s.auto_brief).toBe(true);
    expect(s.chain_brands).toEqual(['KFC']);
    expect(s.monthly_ai_budget_usd).toBe(5);
    expect(normalizeSettings(null).score_weights).toEqual(DEFAULT_WEIGHTS);
    expect(normalizeSettings(null).hot_score).toBe(50);
    expect(normalizeSettings({ hot_score: 40, warm_score: 60 }).warm_score).toBe(39);
  });
  it('chain brand matching is whole-word', () => {
    const brands = ['KFC', "Sultan's Dine", 'Star Kabab'];
    expect(matchesChainBrand('KFC Dhanmondi', brands)).toBe(true);
    expect(matchesChainBrand('Sultans Dine - Gulshan', brands)).toBe(true);
    expect(matchesChainBrand('Star Kabab & Restaurant', brands)).toBe(true);
    expect(matchesChainBrand('KFCX Burger', brands)).toBe(false);
    expect(matchesChainBrand('Rising Star Kitchen', brands)).toBe(false);
  });
  it('brand prefix detects real chains, not mall shops', () => {
    expect(sharesBrandPrefix('Kacchi Bhai Mirpur', 'Kacchi Bhai - Dhanmondi')).toBe(true);
    expect(sharesBrandPrefix("Sultan's Dine Gulshan", 'Sultans Dine Banani')).toBe(true);
    expect(sharesBrandPrefix('Fashion House', 'Fashion World')).toBe(false);
    expect(sharesBrandPrefix('Gadget Zone', 'Shoe Corner')).toBe(false);
    expect(sharesBrandPrefix('The Cafe', 'The Bistro')).toBe(false);
    expect(sharesBrandPrefix(null, 'x')).toBe(false);
  });
  it('shared hosts are not chains', () => {
    expect(isSharedSiteHost('mybiz.wixsite.com')).toBe(true);
    expect(isSharedSiteHost('kfcbd.com')).toBe(false);
  });
});

describe('costs', () => {
  it('claude cost', () => {
    expect(claudeCostUsd('claude-sonnet-5-5', { input_tokens: 2000, output_tokens: 1500 })).toBeCloseTo(0.019, 4);
    expect(claudeCostUsd('claude-sonnet-5-5', { input_tokens: 2000, output_tokens: 1500, server_tool_use: { web_search_requests: 3 } })).toBeCloseTo(0.049, 4);
  });
  it('google monthly', () => {
    expect(googleMonthlyUsd({ places_details_enterprise: 900, places_details_pro: 100 })).toBe(0);
    expect(googleMonthlyUsd({ places_details_enterprise: 1500 })).toBe(10);
  });
});
