// PostgreSQL সংযোগ (ওয়ার্কার সরাসরি ডেটাবেসে লেখে; service_role কী লাগে না)

import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from './config';
import { log } from './log';

// numeric (যেমন cost_usd) স্ট্রিং না এনে সংখ্যা হিসেবে
pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v)));
// bigint (count(*) ইত্যাদি) সংখ্যা হিসেবে — আমাদের গণনা কখনো এত বড় হবে না
pg.types.setTypeParser(20, (v) => (v == null ? null : Number(v)));

export type SslConfig = false | { rejectUnauthorized: boolean; ca?: string };

/**
 * DATABASE_CA_CERT দুইভাবে দেওয়া যায়: সার্টিফিকেট ফাইলের পথ (VPS),
 * অথবা ফাইলের লেখাটাই (Railway-র মতো জায়গায়, যেখানে ফাইল রাখা যায় না)।
 * এক লাইনে পেস্ট করা লেখায় "\n" থাকলে সেটাকে নতুন লাইন ধরা হয়।
 */
export function caCertText(value: string): string {
  const v = value.trim();
  if (v.includes('-----BEGIN')) return v.replace(/\\n/g, '\n');
  try {
    return readFileSync(v, 'utf8');
  } catch (e) {
    throw new Error(`DATABASE_CA_CERT ফাইল পড়া গেল না (${v}): ${(e as Error).message}`, { cause: e });
  }
}

/**
 * সংযোগ স্ট্রিং থেকে sslmode সরিয়ে নিজে SSL ঠিক করা।
 * Supabase-এর সার্টিফিকেট Node-এর বিশ্বস্ত তালিকায় নেই, তাই CA দিলে পুরো যাচাই,
 * না দিলে এনক্রিপ্টেড কিন্তু যাচাইহীন সংযোগ (একটা সতর্কবার্তাসহ)।
 */
export function pgConnection(url: string, caCert?: string): { connectionString: string; ssl: SslConfig } {
  const u = new URL(url);
  const mode = u.searchParams.get('sslmode');
  for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) u.searchParams.delete(k);
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  const ca = caCert?.trim() ? caCertText(caCert) : undefined;
  let ssl: SslConfig;
  if (mode === 'disable' || (local && !ca)) ssl = false;
  else if (ca) ssl = { rejectUnauthorized: true, ca };
  else ssl = { rejectUnauthorized: false };
  return { connectionString: u.toString(), ssl };
}

let pool: pg.Pool | null = null;
let warned = false;

export function db(): pg.Pool {
  if (pool) return pool;
  const c = config();
  const conn = pgConnection(c.DATABASE_URL, c.DATABASE_CA_CERT);
  if (conn.ssl && !conn.ssl.ca && !warned) {
    warned = true;
    log.warn('ডেটাবেস সংযোগ এনক্রিপ্টেড, কিন্তু সার্টিফিকেট যাচাই হচ্ছে না। নিরাপত্তা বাড়াতে DATABASE_CA_CERT দিন (README দেখুন)।');
  }
  pool = new pg.Pool({ ...conn, max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 15_000, application_name: 'client-hunter-worker' });
  pool.on('error', (e) => log.error('pg pool error', { error: e.message }));
  return pool;
}

export function setPoolForTests(p: pg.Pool | null): void {
  pool = p;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await db().query<T>(text, params);
  return r.rows;
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db().connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
