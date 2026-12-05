// ব্যবহার গণনা — খরচের সীমা ও সেটিংস পাতার "এই মাসের খরচ"-এর জন্য

import { dhakaDateString, startOfMonthDhaka, type UsageKind } from '@ch/shared';
import { one, q } from '../db';
import { log } from '../log';

export async function incrementUsage(kind: UsageKind, n = 1): Promise<void> {
  try {
    await q('select public.increment_usage($1, $2)', [kind, n]);
  } catch (e) {
    // গণনা ব্যর্থ হলে মূল কাজ থামানো হবে না
    log.warn('usage count failed', { kind, error: (e as Error).message });
  }
}

export async function usageToday(kind: UsageKind, now = new Date()): Promise<number> {
  const r = await one<{ count: number }>('select count from public.usage_counters where day = $1::date and kind = $2', [
    dhakaDateString(now),
    kind,
  ]);
  return r?.count ?? 0;
}

/** এই মাসে AI ব্রিফে খরচ (USD) */
export async function aiSpendThisMonth(now = new Date()): Promise<number> {
  const r = await one<{ total: number | null }>('select coalesce(sum(cost_usd), 0) as total from public.briefs where created_at >= $1', [
    startOfMonthDhaka(now),
  ]);
  return Number(r?.total ?? 0);
}
