import { normalizeSettings, type AppSettings } from '@ch/shared';
import { one } from '../db';

let cache: { s: AppSettings; at: number } | null = null;

/** সেটিংস (৩০ সেকেন্ড ক্যাশ — অ্যাপে বদলালে আধা মিনিটের মধ্যে কার্যকর) */
export async function getSettings(force = false): Promise<AppSettings> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.s;
  const row = await one('select * from public.app_settings where id = 1');
  const s = normalizeSettings(row);
  cache = { s, at: Date.now() };
  return s;
}

export function clearSettingsCache(): void {
  cache = null;
}
