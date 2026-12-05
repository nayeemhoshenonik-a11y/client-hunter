// মাইগ্রেশন ও নিরাপত্তা (RLS) টেস্ট — আসল PostgreSQL-এ
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, createTestDb, DB_AVAILABLE, MIGRATION_SQL, type TestDb } from './helpers/testdb';

let db: TestDb;
let owner: string;
let stranger: string;

beforeAll(async () => {
  if (!DB_AVAILABLE) return;
  db = await createTestDb();
  // মাইগ্রেশন দুবার চালালেও সমস্যা নেই
  await db.pool.query(MIGRATION_SQL);
  owner = (await db.pool.query(`insert into auth.users (email) values ('me@example.com') returning id`)).rows[0].id;
  stranger = (await db.pool.query(`insert into auth.users (email) values ('x@example.com') returning id`)).rows[0].id;
});

afterAll(async () => {
  await db?.drop();
});

describe.skipIf(!DB_AVAILABLE)('migration & security', () => {
  it('first user becomes the only owner', async () => {
    const r = await db.pool.query('select user_id from public.allowed_users');
    expect(r.rows.map((x) => x.user_id)).toEqual([owner]);
  });

  it('settings row exists with defaults', async () => {
    const r = await db.pool.query('select * from public.app_settings');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].auto_brief_min_score).toBe(50);
    expect(r.rows[0].hot_score).toBe(50);
    expect(r.rows[0].whatsapp_daily_limit).toBe(25);
  });

  it('owner can create and read leads; stranger and anon cannot', async () => {
    await asRole(db.pool, 'authenticated', owner, (c) =>
      c.query(`insert into public.leads (place_id, category) values ('ChIJ_owner_lead_1', 'restaurant')`),
    );
    const mine = await asRole(db.pool, 'authenticated', owner, (c) => c.query('select place_id from public.leads'));
    expect(mine.rows).toHaveLength(1);

    const theirs = await asRole(db.pool, 'authenticated', stranger, (c) => c.query('select place_id from public.leads'));
    expect(theirs.rows).toHaveLength(0);

    await expect(
      asRole(db.pool, 'authenticated', stranger, (c) => c.query(`insert into public.leads (place_id) values ('ChIJ_stranger')`)),
    ).rejects.toThrow(/row-level security/);

    await expect(asRole(db.pool, 'anon', null, (c) => c.query('select * from public.leads'))).rejects.toThrow(/permission denied/);
    await expect(asRole(db.pool, 'anon', null, (c) => c.query('select * from public.app_settings'))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('stranger cannot read settings or make themselves owner', async () => {
    const s = await asRole(db.pool, 'authenticated', stranger, (c) => c.query('select * from public.app_settings'));
    expect(s.rows).toHaveLength(0);
    await expect(
      asRole(db.pool, 'authenticated', stranger, (c) => c.query('insert into public.allowed_users (user_id) values ($1)', [stranger])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole(db.pool, 'authenticated', owner, (c) => c.query('insert into public.allowed_users (user_id) values ($1)', [stranger])),
    ).rejects.toThrow(/permission denied/);
  });

  it('settings: owner can update but not insert/delete', async () => {
    await asRole(db.pool, 'authenticated', owner, (c) => c.query(`update public.app_settings set owner_name = 'নাঈম' where id = 1`));
    const r = await db.pool.query('select owner_name from public.app_settings');
    expect(r.rows[0].owner_name).toBe('নাঈম');
    await expect(
      asRole(db.pool, 'authenticated', owner, (c) => c.query('delete from public.app_settings')),
    ).rejects.toThrow(/permission denied/);
  });

  it('cleanup function is not callable by app users', async () => {
    await expect(
      asRole(db.pool, 'authenticated', owner, (c) => c.query('select public.run_daily_cleanup()')),
    ).rejects.toThrow(/permission denied/);
  });

  it('constraints reject bad values', async () => {
    await expect(db.pool.query(`insert into public.leads (place_id, status) values ('ChIJ_bad_status', 'weird')`)).rejects.toThrow();
    await expect(db.pool.query(`insert into public.leads (place_id, score) values ('ChIJ_bad_score', 150)`)).rejects.toThrow();
    await expect(
      db.pool.query(
        `insert into public.saved_areas (name, query, low_lat, low_lng, high_lat, high_lng) values ('x','y', 24, 90, 23, 91)`,
      ),
    ).rejects.toThrow();
  });

  it('do_not_contact marks the lead skipped', async () => {
    const lead = (
      await db.pool.query(
        `insert into public.leads (place_id, status, next_followup_at) values ('ChIJ_dnc_1', 'contacted', now()) returning id`,
      )
    ).rows[0].id;
    await asRole(db.pool, 'authenticated', owner, (c) =>
      c.query(`insert into public.do_not_contact (place_id, reason) values ('ChIJ_dnc_1', 'asked')`),
    );
    const r = await db.pool.query('select status, skip_reason, next_followup_at from public.leads where id = $1', [lead]);
    expect(r.rows[0]).toMatchObject({ status: 'skip', skip_reason: 'do_not_contact', next_followup_at: null });
  });

  it('erase_lead deletes everything and blocks re-contact', async () => {
    const lead = (await db.pool.query(`insert into public.leads (place_id) values ('ChIJ_erase_1') returning id`)).rows[0].id;
    await db.pool.query(`insert into public.seen_places (place_id) values ('ChIJ_erase_1')`);
    await db.pool.query(`insert into public.contacts (lead_id, kind, value) values ($1, 'email', 'a@b.com')`, [lead]);
    await db.pool.query(`insert into public.activities (lead_id, kind, outcome) values ($1, 'call', 'no')`, [lead]);
    await db.pool.query(`insert into public.audits (lead_id, site_status) values ($1, 'none')`, [lead]);
    await db.pool.query(`insert into public.briefs (lead_id, content) values ($1, '{}')`, [lead]);

    const ok = await asRole(db.pool, 'authenticated', owner, (c) => c.query('select public.erase_lead($1) as ok', [lead]));
    expect(ok.rows[0].ok).toBe(true);
    for (const t of ['leads', 'contacts', 'activities', 'audits', 'briefs']) {
      const n = await db.pool.query(`select count(*)::int n from public.${t} where ${t === 'leads' ? 'id' : 'lead_id'} = $1`, [lead]);
      expect(n.rows[0].n, t).toBe(0);
    }
    const seen = await db.pool.query(`select 1 from public.seen_places where place_id = 'ChIJ_erase_1'`);
    expect(seen.rowCount).toBe(0);
    const dnc = await db.pool.query(`select 1 from public.do_not_contact where place_id = 'ChIJ_erase_1'`);
    expect(dnc.rowCount).toBe(1);

    const stranger_try = await asRole(db.pool, 'authenticated', stranger, (c) => c.query('select public.erase_lead($1) as ok', [lead]));
    expect(stranger_try.rows[0].ok).toBe(false);
  });

  it('increment_usage counts per day and validates kind', async () => {
    const a = await asRole(db.pool, 'authenticated', owner, (c) => c.query(`select public.increment_usage('places_details_pro', 3) n`));
    const b = await asRole(db.pool, 'authenticated', owner, (c) => c.query(`select public.increment_usage('places_details_pro') n`));
    expect(a.rows[0].n).toBe(3);
    expect(b.rows[0].n).toBe(4);
    await expect(
      asRole(db.pool, 'authenticated', owner, (c) => c.query(`select public.increment_usage('hack', 1)`)),
    ).rejects.toThrow(/unknown usage kind/);
  });

  it('daily cleanup clears lat/lng older than 30 days only', async () => {
    await db.pool.query(
      `insert into public.leads (place_id, lat, lng, latlng_fetched_at) values
        ('ChIJ_old_ll', 23.8, 90.4, now() - interval '31 days'),
        ('ChIJ_new_ll', 23.8, 90.4, now() - interval '29 days')`,
    );
    const r = await db.pool.query('select public.run_daily_cleanup() as r');
    expect(r.rows[0].r.latlng_cleared).toBeGreaterThanOrEqual(1);
    const rows = await db.pool.query(`select place_id, lat from public.leads where place_id in ('ChIJ_old_ll','ChIJ_new_ll') order by place_id`);
    expect(rows.rows).toEqual([
      { place_id: 'ChIJ_new_ll', lat: 23.8 },
      { place_id: 'ChIJ_old_ll', lat: null },
    ]);
  });

  it('upgrades a database created with the first version of 001_init.sql', async () => {
    const v1 = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/001_init_v1.sql'), 'utf8');
    const old = await createTestDb(`ch_upgrade_${Date.now()}`, v1);
    try {
      await old.pool.query(`insert into public.leads (place_id) values ('ChIJ_kept_after_upgrade')`);
      await expect(old.pool.query(`insert into public.work_requests (kind) values ('rewrite_message')`)).rejects.toThrow();
      await old.pool.query(MIGRATION_SQL);
      const s = await old.pool.query('select brief_on_open from public.app_settings');
      expect(s.rows[0].brief_on_open).toBe(true);
      await old.pool.query(`insert into public.work_requests (kind) values ('rewrite_message')`);
      const kept = await old.pool.query(`select count(*)::int n from public.leads where place_id = 'ChIJ_kept_after_upgrade'`);
      expect(kept.rows[0].n).toBe(1);
    } finally {
      await old.drop();
    }
  });

  it('updated_at is touched on update', async () => {
    const before = (await db.pool.query(`select updated_at from public.leads where place_id = 'ChIJ_new_ll'`)).rows[0].updated_at;
    await new Promise((r) => setTimeout(r, 20));
    await db.pool.query(`update public.leads set notes = 'x' where place_id = 'ChIJ_new_ll'`);
    const after = (await db.pool.query(`select updated_at from public.leads where place_id = 'ChIJ_new_ll'`)).rows[0].updated_at;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
  });
});
