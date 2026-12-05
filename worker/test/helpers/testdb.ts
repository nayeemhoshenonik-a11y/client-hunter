import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres';

export const STUB_SQL = readFileSync(path.join(here, '../fixtures/supabase-stub.sql'), 'utf8');
export const MIGRATION_SQL = readFileSync(path.join(here, '../../../supabase/migrations/001_init.sql'), 'utf8');

/** লোকাল PostgreSQL না থাকলে ডেটাবেস টেস্টগুলো বাদ যায় (কারণসহ) */
async function canConnect(): Promise<boolean> {
  const c = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    console.warn(`[test] PostgreSQL পাওয়া যায়নি (${ADMIN_URL}) — ডেটাবেস টেস্ট বাদ। TEST_DATABASE_URL দিন।`);
    return false;
  }
}
export const DB_AVAILABLE = await canConnect();

export type TestDb = { url: string; pool: pg.Pool; drop: () => Promise<void> };

/** নতুন ডেটাবেস বানিয়ে Supabase স্টাব + মাইগ্রেশন চালায় */
export async function createTestDb(
  name = `ch_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
  migration: string = MIGRATION_SQL,
): Promise<TestDb> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  await pool.query(STUB_SQL);
  await pool.query(migration);
  return {
    url,
    pool,
    drop: async () => {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

/** Supabase-এর মতো রোল ও JWT দিয়ে কোয়েরি চালানো (লেনদেন শেষে রোলব্যাক নয়, কমিট) */
export async function asRole<T>(
  pool: pg.Pool,
  role: 'anon' | 'authenticated',
  userId: string | null,
  fn: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(userId ? { sub: userId, role } : { role }),
    ]);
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
