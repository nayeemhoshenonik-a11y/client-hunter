// পরিবেশ ভেরিয়েবল যাচাই — কিছু না থাকলে ওয়ার্কার শুরুতেই পরিষ্কার বার্তা দিয়ে থামে

import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v?.toLowerCase() === 'true');

const required = (msg: string) => z.string({ error: msg }).min(10, msg);

const schema = z.object({
  DATABASE_URL: required('দেওয়া হয়নি — Supabase → Connect → Session pooler-এর URI দিন'),
  GOOGLE_SERVER_KEY: required('দেওয়া হয়নি — Google Cloud-এর সার্ভার কী (Places API + PageSpeed) দিন'),
  ANTHROPIC_API_KEY: required('দেওয়া হয়নি — Claude Console-এর API কী দিন'),
  /** Supabase-এর SSL সার্টিফিকেট: ফাইলের পথ, অথবা ফাইলের পুরো লেখা (Database Settings → SSL → Download certificate) */
  DATABASE_CA_CERT: z.string().optional(),
  /** একসঙ্গে কয়টা লিড প্রসেস হবে */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(3),
  /** একসঙ্গে কয়টা PageSpeed টেস্ট (গাইড: ২–৩) */
  PAGESPEED_CONCURRENCY: z.coerce.number().int().min(1).max(5).default(2),
  /** কাজের অনুরোধ কত সেকেন্ড পরপর দেখা হবে */
  DISPATCH_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(2000),
  /** টেস্টের জন্য: Google/Anthropic-এর বদলে নকল সার্ভার */
  PLACES_BASE_URL: z.string().url().default('https://places.googleapis.com/v1'),
  PAGESPEED_URL: z.string().url().default('https://www.googleapis.com/pagespeedonline/v5/runPagespeed'),
  /** শুধু টেস্টে: localhost/প্রাইভেট আইপির সাইট পড়ার অনুমতি */
  CRAWL_ALLOW_PRIVATE: bool,
  /** Playwright বন্ধ রাখতে (ছোট সার্ভারে মেমরি কম হলে) */
  DISABLE_BROWSER: bool,
  /** নিজের ইনস্টল করা Chrome/Chromium ব্যবহার করতে চাইলে তার পথ (ঐচ্ছিক) */
  CHROMIUM_PATH: z.string().optional(),
  /** সাপ্তাহিক স্ক্যান ও ক্লিনআপের শিডিউল বন্ধ (টেস্টে) */
  DISABLE_SCHEDULES: bool,
});

export type Config = z.infer<typeof schema>;

let cached: Config | null = null;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`পরিবেশ ভেরিয়েবলে সমস্যা:\n${msg}\nVPS-এ .env ফাইল (.env.example দেখে), Railway-তে সার্ভিসের Variables ঠিক করুন।`);
  }
  cached = r.data;
  return r.data;
}

export function config(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}

/** টেস্টে কনফিগ বদলাতে */
export function setConfigForTests(c: Partial<Config>): void {
  cached = { ...(cached ?? loadConfig({ DATABASE_URL: 'postgres://x/x', GOOGLE_SERVER_KEY: 'test-key-123', ANTHROPIC_API_KEY: 'test-key-123' })), ...c };
}
