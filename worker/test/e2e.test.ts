// পুরো পাইপলাইন টেস্ট: আসল PostgreSQL + pg-boss + নকল Google/Claude + নমুনা ওয়েবসাইট
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { boxAround } from '@ch/shared';
import { createTestDb, DB_AVAILABLE, type TestDb } from './helpers/testdb';
import { html, json, SAMPLE_BRIEF, serve } from './helpers/mocks';
import { loadConfig } from '../src/config';
import { setPoolForTests } from '../src/db';
import { resetClaudeClientForTests } from '../src/lib/claude';
import { clearSettingsCache } from '../src/lib/settings';
import { searchArea } from '../src/lib/places';

const CENTER = { lat: 23.8069, lng: 90.3687 }; // মিরপুর ১০
const CHROME = '/usr/bin/google-chrome';

let db: TestDb;
let stopWorker: (() => Promise<void>) | null = null;
const closers: (() => Promise<void>)[] = [];

// নকল সার্ভারের অবস্থা
const calls = { search: [] as Record<string, unknown>[], details: [] as string[], fieldMasks: [] as string[], pagespeed: [] as string[], claude: [] as Record<string, unknown>[] };
const places = new Map<string, Record<string, unknown>>();
let searchIdsList: string[] = [];

const P = {
  nosite: 'ChIJ_nosite_000001',
  fb: 'ChIJ_facebook_00002',
  good: 'ChIJ_goodsite_00003',
  old: 'ChIJ_oldsite_000004',
  broken: 'ChIJ_broken_000005',
  parked: 'ChIJ_parked_000006',
  closed: 'ChIJ_closed_000007',
  chain: 'ChIJ_chainkfc_00008',
  redirect: 'ChIJ_redirectfb_009',
  js: 'ChIJ_jsapp_0000010',
  robots: 'ChIJ_robots_000011',
  nophone: 'ChIJ_nophone_00012',
  dnc: 'ChIJ_dnc_000000013',
  gone: 'ChIJ_gone_00000014',
  fresh: 'ChIJ_brandnew_00015',
};

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 90_000, every = 300): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(`timeout waiting${last ? `: ${String(last)}` : ''}`);
}

async function leadBy(placeId: string) {
  const r = await db.pool.query(
    `select l.*, a.site_status, a.has_ssl, a.mobile_score, a.copyright_year, a.has_online_order, a.has_booking, a.final_url, a.site_host
       from public.leads l left join public.audits a on a.lead_id = l.id where l.place_id = $1`,
    [placeId],
  );
  return r.rows[0];
}

beforeAll(async () => {
  if (!DB_AVAILABLE) return;
  db = await createTestDb();

  // ---------- নমুনা ওয়েবসাইট (প্রতিটা আলাদা পোর্টে, যাতে "সাইট প্রতি ১ অনুরোধ/সেকেন্ড" টেস্ট দ্রুত হয়) ----------
  const good = await serve((req, _b, res) => {
    if (req.url === '/robots.txt') return html(res, 'User-agent: *\nDisallow: /admin', 200, { 'content-type': 'text/plain' });
    if (req.url === '/contact') return html(res, `<p>Email: hello@goodbiz.com.bd</p><p>Phone: 01811-223344</p>`);
    return html(
      res,
      `<html><head><title>Good Biz</title></head><body><h1>Good Biz Restaurant</h1>
       <p>${'Fresh food daily. '.repeat(40)}</p><a href="/contact">Contact</a><a href="https://www.facebook.com/goodbiz">FB</a>
       <button>Order Now</button><footer>© 2025 Good Biz</footer></body></html>`,
    );
  });
  const old = await serve((req, _b, res) => {
    if (req.url === '/robots.txt') return html(res, '', 404);
    return html(res, `<html><head><title>Old Shop</title></head><body><p>${'Welcome to our shop. '.repeat(40)}</p>
      <p>Call ০১৭১১-২২২৩৩৩</p><footer>Copyright &copy; 2016-2018 Old Shop</footer></body></html>`);
  });
  const broken = await serve((_req, _b, res) => html(res, 'Not found', 404));
  const parked = await serve((req, _b, res) =>
    req.url === '/robots.txt' ? html(res, '', 404) : html(res, '<html><title>example.com</title><body>This domain is for sale! Buy this domain.</body></html>'),
  );
  const redirect = await serve((req, _b, res) => {
    if (req.url === '/robots.txt') return html(res, '', 404);
    res.writeHead(302, { location: 'https://www.facebook.com/redirectbiz' });
    res.end();
  });
  const jsapp = await serve((req, _b, res) => {
    if (req.url === '/robots.txt') return html(res, '', 404);
    return html(
      res,
      `<html><head><title>JS Cafe</title></head><body><div id="root"></div><script>
        document.getElementById('root').innerHTML = '<h1>JS Cafe</h1><p>' + 'Best coffee in Mirpur. '.repeat(40) + '</p><p>Book a table: 01922-334455</p><footer>© 2024</footer>';
       </script></body></html>`,
    );
  });
  const robots = await serve((req, _b, res) => {
    if (req.url === '/robots.txt') return html(res, 'User-agent: *\nDisallow: /', 200, { 'content-type': 'text/plain' });
    return html(res, '<html><body>secret content 01733-444555</body></html>');
  });
  closers.push(good.close, old.close, broken.close, parked.close, redirect.close, jsapp.close, robots.close);

  // ---------- নকল Google + Anthropic ----------
  const placeFix = (id: string, extra: Record<string, unknown>) => ({
    id,
    location: { latitude: CENTER.lat + Math.random() * 0.002, longitude: CENTER.lng + Math.random() * 0.002 },
    businessStatus: 'OPERATIONAL',
    shortFormattedAddress: 'Mirpur 10, Dhaka',
    primaryTypeDisplayName: { text: 'Restaurant' },
    ...extra,
  });
  places.set(P.nosite, placeFix(P.nosite, { displayName: { text: 'Kacchi Ghor Mirpur' }, rating: 4.5, userRatingCount: 120, internationalPhoneNumber: '+880 1712-345678' }));
  places.set(P.fb, placeFix(P.fb, { displayName: { text: 'FB Fashion' }, rating: 4.1, userRatingCount: 60, websiteUri: 'https://www.facebook.com/fbfashion', nationalPhoneNumber: '01700-000001' }));
  places.set(P.good, placeFix(P.good, { displayName: { text: 'Good Biz' }, rating: 3.9, userRatingCount: 300, websiteUri: `${good.url}/`, nationalPhoneNumber: '01700-000002' }));
  places.set(P.old, placeFix(P.old, { displayName: { text: 'Old Shop' }, rating: 4.6, userRatingCount: 200, websiteUri: `${old.url}/`, nationalPhoneNumber: '01700-000003' }));
  places.set(P.broken, placeFix(P.broken, { displayName: { text: 'Broken Site Ltd' }, websiteUri: `${broken.url}/`, nationalPhoneNumber: '01700-000004' }));
  places.set(P.parked, placeFix(P.parked, { displayName: { text: 'Parked Co' }, websiteUri: `${parked.url}/`, nationalPhoneNumber: '01700-000005' }));
  places.set(P.closed, placeFix(P.closed, { displayName: { text: 'Closed Forever' }, businessStatus: 'CLOSED_PERMANENTLY' }));
  places.set(P.chain, placeFix(P.chain, { displayName: { text: 'KFC Mirpur 10' }, rating: 4.4, userRatingCount: 5000, nationalPhoneNumber: '01700-000006' }));
  places.set(P.redirect, placeFix(P.redirect, { displayName: { text: 'Redirect Biz' }, websiteUri: `${redirect.url}/`, nationalPhoneNumber: '01700-000007' }));
  places.set(P.js, placeFix(P.js, { displayName: { text: 'JS Cafe' }, websiteUri: `${jsapp.url}/`, nationalPhoneNumber: '01700-000008' }));
  places.set(P.robots, placeFix(P.robots, { displayName: { text: 'Robots Blocked' }, websiteUri: `${robots.url}/`, nationalPhoneNumber: '01700-000009' }));
  places.set(P.nophone, placeFix(P.nophone, { displayName: { text: 'No Phone Shop' } }));
  places.set(P.dnc, placeFix(P.dnc, { displayName: { text: 'Do Not Call' } }));
  places.set(P.fresh, placeFix(P.fresh, { displayName: { text: 'Brand New Bakery' }, rating: 4.8, userRatingCount: 55, internationalPhoneNumber: '+880 1999-888777' }));
  searchIdsList = Object.values(P).filter((id) => id !== P.fresh);

  const api = await serve(async (req, body, res) => {
    const url = new URL(req.url!, 'http://x');
    // --- Places Text Search ---
    if (req.method === 'POST' && url.pathname === '/v1/places:searchText') {
      if (req.headers['x-goog-api-key'] !== 'test-google-key') return json(res, 403, { error: 'bad key' });
      if (req.headers['x-goog-fieldmask'] !== 'places.id,nextPageToken') return json(res, 400, { error: 'field mask must be IDs only' });
      const b = JSON.parse(body) as Record<string, unknown>;
      calls.search.push(b);
      const { pageToken, ...rest } = b;
      const sig = JSON.stringify(rest);
      let ids: string[];
      if (rest.textQuery === 'many') {
        // বড় আয়তক্ষেত্রে ৬০টা (সীমা), ছোটগুলোতে ১০টা করে
        const r = rest.locationRestriction as { rectangle: { low: { latitude: number }; high: { latitude: number } } };
        const h = r.rectangle.high.latitude - r.rectangle.low.latitude;
        ids = h > 0.02 ? Array.from({ length: 60 }, (_, i) => `ChIJ_many_big_${String(i).padStart(4, '0')}`) : Array.from({ length: 10 }, (_, i) => `ChIJ_many_${r.rectangle.low.latitude.toFixed(5)}_${(r.rectangle as unknown as { low: { longitude: number } }).low.longitude.toFixed(5)}_${i}`);
      } else {
        ids = searchIdsList;
      }
      const page = pageToken ? Number(String(pageToken).split('|')[0]) : 0;
      if (pageToken && String(pageToken).split('|')[1] !== sig) return json(res, 400, { error: { status: 'INVALID_ARGUMENT', message: 'params changed' } });
      const slice = ids.slice(page * 20, page * 20 + 20);
      const next = (page + 1) * 20 < ids.length && page < 2 ? `${page + 1}|${sig}` : undefined;
      return json(res, 200, { places: slice.map((id) => ({ id })), ...(next ? { nextPageToken: next } : {}) });
    }
    // --- Place Details ---
    const dm = /^\/v1\/places\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && dm) {
      const id = decodeURIComponent(dm[1]!);
      calls.details.push(id);
      calls.fieldMasks.push(String(req.headers['x-goog-fieldmask']));
      const p = places.get(id);
      if (!p || id === P.gone) return json(res, 404, { error: { status: 'NOT_FOUND' } });
      return json(res, 200, p);
    }
    // --- PageSpeed ---
    if (url.pathname === '/pagespeed') {
      const target = url.searchParams.get('url') ?? '';
      calls.pagespeed.push(target);
      if (url.searchParams.get('strategy') !== 'mobile') return json(res, 400, {});
      const score = target.startsWith(old.url) ? 0.3 : 0.85;
      return json(res, 200, { lighthouseResult: { categories: { performance: { score } } } });
    }
    // --- Anthropic Messages ---
    if (req.method === 'POST' && url.pathname === '/anthropic/v1/messages') {
      const authOk = req.headers['x-api-key'] === 'test-anthropic-key' || req.headers.authorization === 'Bearer test-anthropic-key';
      if (!authOk) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'bad' } });
      const b = JSON.parse(body) as Record<string, unknown>;
      calls.claude.push(b);
      const base = { id: 'msg_test', type: 'message', role: 'assistant', model: b.model, stop_sequence: null };
      const usage = (searches = 0) => ({ input_tokens: 2000, output_tokens: 1500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: searches ? { web_search_requests: searches } : null, service_tier: 'standard' });
      const tools = b.tools as { type: string }[] | undefined;
      if (tools?.[0]?.type === 'web_search_20250305') {
        const msgs = b.messages as unknown[];
        if (msgs.length === 1) {
          return json(res, 200, { ...base, content: [{ type: 'text', text: 'খুঁজছি…' }], stop_reason: 'pause_turn', usage: usage(1) });
        }
        return json(res, 200, { ...base, content: [{ type: 'text', text: 'এই নিন:\n```json\n' + JSON.stringify(SAMPLE_BRIEF) + '\n```' }], stop_reason: 'end_turn', usage: usage(1) });
      }
      const fmt = (b.output_config as { format?: { type?: string } } | undefined)?.format;
      if (fmt?.type !== 'json_schema') return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'expected json_schema' } });
      if (b.model === 'claude-haiku-5-5') {
        return json(res, 200, { ...base, content: [{ type: 'text', text: JSON.stringify({ message: 'নতুন করে লেখা বার্তা: আপনাদের রিভিউ দেখে ভালো লাগলো, একটা নমুনা পাঠাব?' }) }], stop_reason: 'end_turn', usage: { ...usage(0), input_tokens: 600, output_tokens: 200 } });
      }
      return json(res, 200, { ...base, content: [{ type: 'text', text: JSON.stringify(SAMPLE_BRIEF) }], stop_reason: 'end_turn', usage: usage(0) });
    }
    json(res, 404, { error: 'not found' });
  });
  closers.push(api.close);

  // ---------- কনফিগ ----------
  process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
  process.env.ANTHROPIC_BASE_URL = `${api.url}/anthropic`;
  resetClaudeClientForTests();
  loadConfig({
    DATABASE_URL: db.url,
    GOOGLE_SERVER_KEY: 'test-google-key',
    ANTHROPIC_API_KEY: 'test-anthropic-key',
    PLACES_BASE_URL: `${api.url}/v1`,
    PAGESPEED_URL: `${api.url}/pagespeed`,
    CRAWL_ALLOW_PRIVATE: 'true',
    DISABLE_SCHEDULES: 'true',
    DISPATCH_INTERVAL_MS: '300',
    WORKER_CONCURRENCY: '4',
    ...(existsSync(CHROME) ? { CHROMIUM_PATH: CHROME } : { DISABLE_BROWSER: 'true' }),
  });
  setPoolForTests(null);

  // মালিক ও সেটিংস
  await db.pool.query(`insert into auth.users (email) values ('me@example.com')`);
  await db.pool.query(`update public.app_settings set owner_name = 'নাঈম', portfolio_url = 'https://example.com/portfolio'`);
  await db.pool.query(`insert into public.do_not_contact (place_id, reason) values ($1, 'asked')`, [P.dnc]);
  clearSettingsCache();

  const { startWorker } = await import('../src/index');
  stopWorker = await startWorker();
}, 120_000);

afterAll(async () => {
  if (stopWorker) await stopWorker();
  for (const c of closers) await c().catch(() => {});
  await db?.drop();
});

describe.skipIf(!DB_AVAILABLE)('end-to-end pipeline', () => {
  it('map search → leads → audit → score → auto brief', { timeout: 180_000 }, async () => {
    const rect = boxAround(CENTER.lat, CENTER.lng, 1);
    const req = (
      await db.pool.query(
        `insert into public.work_requests (kind, payload) values ('search', $1) returning id`,
        [JSON.stringify({ rect, query: 'restaurant', included_type: 'restaurant', label: 'মিরপুর ১০' })],
      )
    ).rows[0].id;

    const done = await waitFor(async () => {
      const r = await db.pool.query('select status, result, error from public.work_requests where id = $1', [req]);
      return r.rows[0].status === 'done' ? r.rows[0] : r.rows[0].status === 'error' ? Promise.reject(new Error(r.rows[0].error)) : null;
    });
    expect(done.result).toMatchObject({ found: 14, new: 13, blocked: 1 });

    // সব লিড প্রসেস হওয়া পর্যন্ত
    await waitFor(async () => {
      const r = await db.pool.query(`select count(*)::int n from public.leads where processed_at is null`);
      return r.rows[0].n === 0;
    });
    // গরম লিডের ব্রিফ পর্যন্ত
    await waitFor(async () => (await db.pool.query(`select count(*)::int n from public.briefs`)).rows[0].n >= 2);

    // Text Search: IDs-only, একই body রেখে পাতা বদল (না হলে নকল সার্ভার 400 দিত)
    expect(calls.search.length).toBe(1);
    expect(calls.search[0]).toMatchObject({ textQuery: 'restaurant', includedType: 'restaurant', strictTypeFiltering: true, regionCode: 'BD', pageSize: 20 });
    // DNC-র জন্য বিস্তারিত আনা হয়নি
    expect(calls.details).not.toContain(P.dnc);
    // দুই ধরনের field mask: পূর্ণ বিস্তারিত (Enterprise), আর চেইন যাচাইয়ে শুধু নাম (Pro)
    const masks = [...new Set(calls.fieldMasks)].sort();
    expect(masks).toHaveLength(2);
    expect(masks).toContain('id,displayName');
    const full = masks.find((m) => m !== 'id,displayName')!;
    expect(full).toContain('websiteUri');
    expect(full).not.toContain('reviews');

    const nosite = await leadBy(P.nosite);
    expect(nosite).toMatchObject({ status: 'new', score: 50, site_status: 'none', source: 'map', category: 'restaurant', area_label: 'মিরপুর ১০' });
    expect(nosite.score_reasons).toEqual({ no_website: 30, strong_reputation: 20 });
    expect(nosite.lat).toBeCloseTo(CENTER.lat, 2);
    expect(nosite.latlng_fetched_at).not.toBeNull();

    const fb = await leadBy(P.fb);
    expect(fb).toMatchObject({ site_status: 'social_only', score: 45 });

    const good = await leadBy(P.good);
    expect(good).toMatchObject({ site_status: 'ok', has_ssl: false, mobile_score: 85, copyright_year: 2025, has_online_order: true, score: 10 });
    const goodContacts = (await db.pool.query(`select kind, value, source from public.contacts where lead_id = $1 order by kind, value`, [good.id])).rows;
    expect(goodContacts).toEqual(
      expect.arrayContaining([
        { kind: 'email', value: 'hello@goodbiz.com.bd', source: 'website' },
        { kind: 'phone', value: '8801811223344', source: 'website' },
        { kind: 'facebook', value: 'https://www.facebook.com/goodbiz', source: 'website' },
      ]),
    );

    const old = await leadBy(P.old);
    expect(old).toMatchObject({ site_status: 'ok', mobile_score: 30, copyright_year: 2018 });
    expect(old.score_reasons).toEqual({ slow_mobile: 15, no_ssl: 10, outdated: 10, strong_reputation: 20 });
    expect(old.score).toBe(55);

    expect(await leadBy(P.broken)).toMatchObject({ site_status: 'broken', score: 25 });
    expect(await leadBy(P.parked)).toMatchObject({ site_status: 'broken', score: 25 });
    expect(await leadBy(P.closed)).toMatchObject({ status: 'skip', skip_reason: 'closed_permanently', score: null });
    expect(await leadBy(P.chain)).toMatchObject({ status: 'skip', skip_reason: 'chain', score: null });
    expect(await leadBy(P.redirect)).toMatchObject({ site_status: 'social_only', score: 25 });
    expect(await leadBy(P.robots)).toMatchObject({ site_status: 'ok' });
    expect(await leadBy(P.nophone)).toMatchObject({ site_status: 'none', score: 10 });
    expect(await leadBy(P.gone)).toMatchObject({ status: 'skip', skip_reason: 'not_found' });
    expect(await leadBy(P.dnc)).toBeUndefined();

    // robots.txt Disallow: / → কোনো বিষয়বস্তু পড়া হয়নি, তাই সেখানকার নম্বর নেই
    const robotsLead = await leadBy(P.robots);
    const rc = await db.pool.query('select count(*)::int n from public.contacts where lead_id = $1', [robotsLead.id]);
    expect(rc.rows[0].n).toBe(0);

    if (existsSync(CHROME)) {
      // JavaScript-নির্ভর সাইট ব্রাউজারে রেন্ডার করে পড়া
      const js = await leadBy(P.js);
      expect(js).toMatchObject({ site_status: 'ok', copyright_year: 2024, has_booking: true });
      const jc = await db.pool.query(`select value from public.contacts where lead_id = $1 and kind = 'phone'`, [js.id]);
      expect(jc.rows.map((r) => r.value)).toContain('8801922334455');
    }

    // গরম লিডে (৫০+) নিজে থেকে ব্রিফ — শুধু nosite (৫০) আর old (৫৫)
    const briefs = await db.pool.query(`select l.place_id, b.content, b.cost_usd, b.model from public.briefs b join public.leads l on l.id = b.lead_id order by l.place_id`);
    expect(briefs.rows.map((r) => r.place_id).sort()).toEqual([P.nosite, P.old].sort());
    expect(briefs.rows[0].content.confidence).toBe('high');
    expect(briefs.rows[0].model).toBe('claude-sonnet-5-5');
    expect(Number(briefs.rows[0].cost_usd)).toBeCloseTo(0.019, 4);
    // Claude-কে তাজা তথ্য দেওয়া হয়েছে (নাম, ডিজাইনার)
    const sent = calls.claude.find((c) => JSON.stringify(c.messages).includes('Kacchi Ghor Mirpur'));
    expect(sent).toBeTruthy();
    expect(JSON.stringify(sent!.messages)).toContain('নাঈম');
    expect(sent!.model).toBe('claude-sonnet-5-5');
  });

  it('never stores Google names, phones or addresses', async () => {
    const dump = await db.pool.query(`
      select string_agg(t, ' ') as all_text from (
        select row_to_json(l)::text t from public.leads l
        union all select row_to_json(a)::text from public.audits a
        union all select row_to_json(c)::text from public.contacts c
        union all select row_to_json(s)::text from public.seen_places s
        union all select row_to_json(w)::text from public.work_requests w
      ) x`);
    const all = dump.rows[0].all_text as string;
    for (const s of ['Kacchi Ghor Mirpur', 'Mirpur 10, Dhaka', '8801712345678', '1712-345678', 'FB Fashion', 'KFC Mirpur', '01700-000002']) {
      expect(all.includes(s), s).toBe(false);
    }
  });

  it('brief with web search handles pause_turn and counts searches', { timeout: 120_000 }, async () => {
    const fb = await leadBy(P.fb);
    const req = (
      await db.pool.query(`insert into public.work_requests (kind, lead_id, payload) values ('brief', $1, '{"use_web_search": true}') returning id`, [fb.id])
    ).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, result, error from public.work_requests where id = $1', [req])).rows[0];
      if (x.status === 'error') throw new Error(x.error);
      return x.status === 'done' ? x : null;
    });
    expect(r.result.web_searches).toBe(2);
    const b = (await db.pool.query('select cost_usd, web_searches from public.briefs where lead_id = $1', [fb.id])).rows[0];
    expect(b.web_searches).toBe(2);
    expect(Number(b.cost_usd)).toBeCloseTo(2 * 0.019 + 0.02, 4);
  });

  it('saved area: first scan learns, second scan flags new businesses', { timeout: 120_000 }, async () => {
    const rect = boxAround(CENTER.lat, CENTER.lng, 1);
    const area = (
      await db.pool.query(
        `insert into public.saved_areas (name, query, included_type, low_lat, low_lng, high_lat, high_lng) values ('মিরপুর ১০ – রেস্টুরেন্ট', 'restaurant', 'restaurant', $1, $2, $3, $4) returning id`,
        [rect.low.latitude, rect.low.longitude, rect.high.latitude, rect.high.longitude],
      )
    ).rows[0].id;
    const scan = async () => {
      const id = (await db.pool.query(`insert into public.work_requests (kind, area_id) values ('scan_area', $1) returning id`, [area])).rows[0].id;
      return waitFor(async () => {
        const x = (await db.pool.query('select status, result, error from public.work_requests where id = $1', [id])).rows[0];
        if (x.status === 'error') throw new Error(x.error);
        return x.status === 'done' ? x.result : null;
      });
    };
    const first = await scan();
    expect(first).toMatchObject({ new: 0, new_businesses: 0 });
    // ম্যাপে আগে পাওয়া লিডগুলোও এখন এই এলাকার
    const claimed = await db.pool.query('select count(*)::int n from public.leads where area_id = $1', [area]);
    expect(claimed.rows[0].n).toBe(13);

    searchIdsList = [...searchIdsList, P.fresh];
    const second = await scan();
    expect(second).toMatchObject({ new: 1, new_businesses: 1 });
    await waitFor(async () => (await leadBy(P.fresh))?.processed_at);
    const fresh = await leadBy(P.fresh);
    expect(fresh).toMatchObject({ is_new_business: true, source: 'scan', area_id: area, area_label: 'মিরপুর ১০ – রেস্টুরেন্ট' });
    expect(fresh.score_reasons).toEqual({ no_website: 30, strong_reputation: 20, new_business: 15 });
    expect(fresh.score).toBe(65);
  });

  it('CSV import skips the paid details call and clears the temporary data', async () => {
    // স্কোর ৫০ হলে নিজে থেকে ব্রিফ হয়, আর ব্রিফ তাজা তথ্যের জন্য details ডাকে — এই টেস্টে সেটা বন্ধ
    await db.pool.query(`update public.app_settings set auto_brief = false`);
    clearSettingsCache();
    const lead = (await db.pool.query(`insert into public.leads (place_id, source) values ('ChIJ_csv_only_0001', 'csv') returning id`)).rows[0].id;
    const csv = { placeId: 'ChIJ_csv_only_0001', name: 'CSV Bakery', phone: '01712000000', website: null, rating: 4.2, reviews: 75, businessStatus: 'OPERATIONAL', lat: 23.8, lng: 90.36 };
    const req = (
      await db.pool.query(`insert into public.work_requests (kind, lead_id, payload) values ('process_lead', $1, $2) returning id`, [lead, JSON.stringify({ csv })])
    ).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, payload, error from public.work_requests where id = $1', [req])).rows[0];
      if (x.status === 'error') throw new Error(x.error);
      return x.status === 'done' ? x : null;
    });
    expect(r.payload).toBeNull();
    expect(calls.details).not.toContain('ChIJ_csv_only_0001');
    expect(await leadBy('ChIJ_csv_only_0001')).toMatchObject({ score: 50, site_status: 'none' });
    await db.pool.query(`update public.app_settings set auto_brief = true`);
    clearSettingsCache();
  });

  it('daily details limit defers work to tomorrow instead of spending', async () => {
    await db.pool.query(`update public.app_settings set daily_details_limit = 10`);
    clearSettingsCache();
    const lead = await leadBy(P.good);
    const before = calls.details.filter((d) => d === P.good).length;
    const req = (await db.pool.query(`insert into public.work_requests (kind, lead_id) values ('process_lead', $1) returning id`, [lead.id])).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, error from public.work_requests where id = $1', [req])).rows[0];
      return x.status === 'queued' && x.error ? x : null;
    });
    expect(r.error).toContain('দৈনিক সীমা');
    expect(calls.details.filter((d) => d === P.good).length).toBe(before);
    expect((await leadBy(P.good)).process_error).toContain('দৈনিক সীমা');
    const jobs = await db.pool.query(`select start_after from pgboss.job where name = 'process-lead' and state = 'created' and singleton_key = $1`, [lead.id]);
    expect(jobs.rows).toHaveLength(1);
    expect(new Date(jobs.rows[0].start_after).getTime()).toBeGreaterThan(Date.now() + 60_000);
    await db.pool.query(`update public.app_settings set daily_details_limit = 300`);
    clearSettingsCache();
  });

  it('monthly AI budget stops new briefs', async () => {
    await db.pool.query(`update public.app_settings set monthly_ai_budget_usd = 0.01`);
    clearSettingsCache();
    const lead = await leadBy(P.broken);
    const before = calls.claude.length;
    const req = (await db.pool.query(`insert into public.work_requests (kind, lead_id) values ('brief', $1) returning id`, [lead.id])).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, error from public.work_requests where id = $1', [req])).rows[0];
      return x.status === 'error' ? x : null;
    });
    expect(r.error).toContain('বাজেট');
    expect(calls.claude.length).toBe(before);
    await db.pool.query(`update public.app_settings set monthly_ai_budget_usd = 10`);
    clearSettingsCache();
  });

  it('rewrites the WhatsApp message with Haiku and adds the cost to the brief', async () => {
    const lead = await leadBy(P.nosite);
    const before = (await db.pool.query('select content, cost_usd from public.briefs where lead_id = $1 order by created_at desc limit 1', [lead.id])).rows[0];
    const req = (await db.pool.query(`insert into public.work_requests (kind, lead_id) values ('rewrite_message', $1) returning id`, [lead.id])).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, result, error from public.work_requests where id = $1', [req])).rows[0];
      if (x.status === 'error') throw new Error(x.error);
      return x.status === 'done' ? x : null;
    });
    expect(r.result.model).toBe('claude-haiku-5-5');
    const after = (await db.pool.query('select content, cost_usd from public.briefs where lead_id = $1 order by created_at desc limit 1', [lead.id])).rows[0];
    expect(after.content.whatsapp_message).toContain('নতুন করে লেখা বার্তা');
    expect(after.content.whatsapp_message).not.toBe(before.content.whatsapp_message);
    expect(after.content.summary).toBe(before.content.summary);
    expect(Number(after.cost_usd)).toBeCloseTo(Number(before.cost_usd) + (600 * 0.1 + 200 * 0.5) / 1e6, 6);
    const haikuCall = calls.claude.find((c) => c.model === 'claude-haiku-5-5');
    expect(JSON.stringify(haikuCall)).toContain('নাঈম');
  });

  it('rewrite without a brief fails clearly (no retries, no AI call)', async () => {
    const lead = await leadBy(P.broken);
    await db.pool.query('delete from public.briefs where lead_id = $1', [lead.id]);
    const n = calls.claude.length;
    const req = (await db.pool.query(`insert into public.work_requests (kind, lead_id) values ('rewrite_message', $1) returning id`, [lead.id])).rows[0].id;
    const r = await waitFor(async () => {
      const x = (await db.pool.query('select status, error from public.work_requests where id = $1', [req])).rows[0];
      return x.status === 'error' ? x : null;
    });
    expect(r.error).toContain('আগে AI ব্রিফ');
    expect(calls.claude.length).toBe(n);
  });

  it('cleanup job clears lat/lng after 30 days', async () => {
    await db.pool.query(`update public.leads set latlng_fetched_at = now() - interval '31 days' where place_id = $1`, [P.nosite]);
    const { boss, Q } = await import('../src/queues');
    await boss().send(Q.cleanup, {});
    await waitFor(async () => (await leadBy(P.nosite)).lat === null);
    expect((await leadBy(P.good)).lat).not.toBeNull();
  });

  it('searchArea splits a full (60) rectangle into quadrants', async () => {
    const manyCalls = () => calls.search.filter((c) => c.textQuery === 'many').length;
    const before = manyCalls();
    const ids = await searchArea('many', boxAround(CENTER.lat, CENTER.lng, 2));
    // ৬০ → ৪ ভাগ, প্রতিটায় ১০টা নতুন: মোট ৬০ + ৪০
    expect(ids.length).toBe(100);
    // বড় ঘরে ৩ পাতা + ৪টা ছোট ঘরে ১ পাতা করে
    expect(manyCalls() - before).toBe(7);
  });
});

// অব্যবহৃত import এড়াতে
void pg;
