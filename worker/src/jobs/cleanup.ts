// প্রতিদিনের ক্লিনআপ: ৩০ দিনের পুরনো lat/lng মোছা (Google নীতি), পুরনো অনুরোধ মোছা

import { one } from '../db';
import { log } from '../log';

export async function dailyCleanup(): Promise<Record<string, unknown>> {
  const r = await one<{ r: Record<string, unknown> }>('select public.run_daily_cleanup() as r');
  const result = r?.r ?? {};
  log.info('daily cleanup', result);
  return result;
}
