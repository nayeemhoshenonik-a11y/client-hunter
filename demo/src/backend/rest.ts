// Supabase-এর REST (PostgREST) নকল — অ্যাপ যে ধরনের প্রশ্ন করে শুধু সেগুলো:
// select (কলাম + audits(...) যুক্ত), eq/neq/gt/gte/lt/lte/is/in/like/ilike/not/or, order, limit/offset,
// count=exact, HEAD, single/maybeSingle, insert/upsert, update, delete, আর তিনটা rpc।

import { LEAD_STATUSES, OUTCOMES, ACTIVITY_KINDS, WORK_KINDS, WORK_STATUSES, dhakaDateString } from '@ch/shared';
import { nextLeadId, setTable, table, touch, type Row, type TableName, TABLES } from './store';
import { nowIso, uuid } from './util';

export type Reply = { status: number; body: unknown; headers?: Record<string, string>; raw?: boolean };

const PK: Record<TableName, string[]> = {
  saved_areas: ['id'],
  seen_places: ['place_id'],
  leads: ['id'],
  audits: ['id'],
  contacts: ['id'],
  briefs: ['id'],
  activities: ['id'],
  do_not_contact: ['place_id'],
  app_settings: ['id'],
  work_requests: ['id'],
  usage_counters: ['day', 'kind'],
};

const UNIQUE: Partial<Record<TableName, string[][]>> = {
  leads: [['place_id']],
  audits: [['lead_id']],
  contacts: [['lead_id', 'kind', 'value']],
};

const REL: Partial<Record<TableName, Record<string, { table: TableName; fk: string; one: boolean }>>> = {
  leads: {
    audits: { table: 'audits', fk: 'lead_id', one: true },
    contacts: { table: 'contacts', fk: 'lead_id', one: false },
    briefs: { table: 'briefs', fk: 'lead_id', one: false },
    activities: { table: 'activities', fk: 'lead_id', one: false },
  },
};

function defaults(t: TableName): Row {
  const now = nowIso();
  switch (t) {
    case 'saved_areas':
      return { id: uuid(), included_type: null, scan_weekly: true, last_scanned_at: null, created_at: now };
    case 'seen_places':
      return { area_id: null, first_seen_at: now, last_seen_at: now };
    case 'leads':
      return {
        id: null,
        status: 'new',
        score: null,
        score_reasons: null,
        skip_reason: null,
        is_new_business: false,
        source: 'map',
        category: null,
        area_id: null,
        area_label: null,
        label: null,
        lat: null,
        lng: null,
        latlng_fetched_at: null,
        next_followup_at: null,
        notes: null,
        processed_at: null,
        process_error: null,
        created_at: now,
        updated_at: now,
      };
    case 'audits':
      return { id: uuid(), final_url: null, site_host: null, has_ssl: null, mobile_score: null, copyright_year: null, has_online_order: null, has_booking: null, social_links: null, checked_at: now };
    case 'contacts':
      return { id: uuid(), source: 'website', verified: false, is_invalid: false, created_at: now };
    case 'briefs':
      return { id: uuid(), model: null, cost_usd: 0, input_tokens: null, output_tokens: null, web_searches: 0, created_at: now };
    case 'activities':
      return { id: uuid(), outcome: null, body: null, created_at: now };
    case 'do_not_contact':
      return { reason: null, created_at: now };
    case 'work_requests':
      return { id: uuid(), lead_id: null, area_id: null, payload: null, status: 'pending', result: null, error: null, created_at: now, updated_at: now };
    case 'usage_counters':
      return { count: 0 };
    default:
      return {};
  }
}

class PgError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: string | null = null,
  ) {
    super(message);
  }
}

function check(t: TableName, r: Row) {
  const bad = (m: string) => {
    throw new PgError(400, '23514', `new row for relation "${t}" violates check constraint (${m})`);
  };
  if (t === 'leads' && !LEAD_STATUSES.includes(r.status)) bad('status');
  if (t === 'leads' && r.score != null && (r.score < 0 || r.score > 100)) bad('score');
  if (t === 'activities' && !ACTIVITY_KINDS.includes(r.kind)) bad('kind');
  if (t === 'activities' && r.outcome != null && !OUTCOMES.includes(r.outcome)) bad('outcome');
  if (t === 'work_requests' && !WORK_KINDS.includes(r.kind)) bad('kind');
  if (t === 'work_requests' && !WORK_STATUSES.includes(r.status)) bad('status');
  if (t === 'saved_areas' && (!(r.low_lat < r.high_lat) || !(r.low_lng < r.high_lng))) bad('rect');
  if (t === 'saved_areas' && (!r.name || String(r.name).length > 120)) bad('name');
  if (t === 'contacts' && (!r.value || String(r.value).length > 500)) bad('value');
}

// ---------- select ----------
type Sel = { all: boolean; cols: string[]; embeds: { name: string; inner: boolean; sel: Sel }[] };

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let quote = false;
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    if (!quote && ch === '(') depth++;
    if (!quote && ch === ')') depth--;
    if (!quote && ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function parseSelect(s: string | null): Sel {
  const sel: Sel = { all: false, cols: [], embeds: [] };
  if (!s || s.trim() === '*') return { ...sel, all: true };
  for (const item of splitTop(s)) {
    const m = /^([a-z_]+)(!inner)?\((.*)\)$/s.exec(item);
    if (m) sel.embeds.push({ name: m[1], inner: Boolean(m[2]), sel: parseSelect(m[3]) });
    else if (item === '*') sel.all = true;
    else sel.cols.push(item.split(':').pop()!.split('::')[0]);
  }
  return sel;
}

// ---------- ফিল্টার ----------
const ISO = /^\d{4}-\d{2}-\d{2}/;

function coerce(x: unknown, raw: string): [number | string | boolean, number | string | boolean] {
  if (typeof x === 'number') return [x, Number(raw)];
  if (typeof x === 'boolean') return [x, raw === 'true'];
  if (typeof x === 'string' && ISO.test(x) && ISO.test(raw)) return [Date.parse(x), Date.parse(raw)];
  return [String(x), raw];
}

function likeRe(pattern: string, flags: string): RegExp {
  const esc = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*');
  return new RegExp(`^${esc}$`, flags);
}

function parseList(raw: string): string[] {
  const inner = raw.replace(/^\(/, '').replace(/\)$/, '');
  return splitTop(inner).map((v) => v.replace(/^"(.*)"$/, '$1'));
}

type Pred = (r: Row) => boolean;

function makePred(col: string, expr: string): Pred {
  let negate = false;
  if (expr.startsWith('not.')) {
    negate = true;
    expr = expr.slice(4);
  }
  const dot = expr.indexOf('.');
  const op = dot < 0 ? expr : expr.slice(0, dot);
  const raw = dot < 0 ? '' : expr.slice(dot + 1);
  const p: Pred = (r) => {
    const x = r[col];
    switch (op) {
      case 'is':
        if (raw === 'null') return x == null;
        if (raw === 'true') return x === true;
        if (raw === 'false') return x === false;
        return false;
      case 'in':
        return x != null && parseList(raw).includes(String(x));
      case 'like':
        return x != null && likeRe(raw, '').test(String(x));
      case 'ilike':
        return x != null && likeRe(raw, 'i').test(String(x));
    }
    if (x == null) return false;
    const [a, b] = coerce(x, raw);
    switch (op) {
      case 'eq':
        return a === b;
      case 'neq':
        return a !== b;
      case 'gt':
        return a > b;
      case 'gte':
        return a >= b;
      case 'lt':
        return a < b;
      case 'lte':
        return a <= b;
    }
    throw new PgError(400, 'PGRST100', `অজানা অপারেটর: ${op}`);
  };
  return negate ? (r) => !p(r) : p;
}

function parseOr(raw: string): Pred {
  const parts = splitTop(raw.replace(/^\(/, '').replace(/\)$/, ''));
  const preds = parts.map((part) => {
    const dot = part.indexOf('.');
    return makePred(part.slice(0, dot), part.slice(dot + 1));
  });
  return (r) => preds.some((p) => p(r));
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

type Filters = { top: Pred[]; embedded: Map<string, Pred[]> };

function parseFilters(params: URLSearchParams): Filters {
  const f: Filters = { top: [], embedded: new Map() };
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === 'or') {
      f.top.push(parseOr(v));
      continue;
    }
    const dot = k.indexOf('.');
    if (dot > 0) {
      const rel = k.slice(0, dot);
      const list = f.embedded.get(rel) ?? [];
      list.push(makePred(k.slice(dot + 1), v));
      f.embedded.set(rel, list);
    } else f.top.push(makePred(k, v));
  }
  return f;
}

// ---------- order ----------
function sorter(order: string | null): ((a: Row, b: Row) => number) | null {
  if (!order) return null;
  const keys = order.split(',').map((o) => {
    const [col, ...mods] = o.split('.');
    const desc = mods.includes('desc');
    const nullsFirst = mods.includes('nullsfirst') ? true : mods.includes('nullslast') ? false : desc; // Postgres-এর ডিফল্ট
    return { col, desc, nullsFirst };
  });
  return (a, b) => {
    for (const k of keys) {
      const x = a[k.col];
      const y = b[k.col];
      if (x == null && y == null) continue;
      if (x == null) return k.nullsFirst ? -1 : 1;
      if (y == null) return k.nullsFirst ? 1 : -1;
      const [p, q] = typeof x === 'string' && typeof y === 'string' && ISO.test(x) && ISO.test(y) ? [Date.parse(x), Date.parse(y)] : [x, y];
      if (p < q) return k.desc ? 1 : -1;
      if (p > q) return k.desc ? -1 : 1;
    }
    return 0;
  };
}

// ---------- প্রজেকশন ----------
function embedRows(t: TableName, row: Row, e: Sel['embeds'][number], filters: Filters): Row | Row[] | null {
  const rel = REL[t]?.[e.name];
  if (!rel) throw new PgError(400, 'PGRST200', `"${t}" আর "${e.name}"-এর সম্পর্ক পাওয়া যায়নি`);
  const preds = filters.embedded.get(e.name) ?? [];
  const rows = table(rel.table).filter((x) => x[rel.fk] === row.id && preds.every((p) => p(x)));
  const proj = rows.map((x) => project(rel.table, x, e.sel, { top: [], embedded: new Map() }));
  return rel.one ? (proj[0] ?? null) : proj;
}

function project(t: TableName, row: Row, sel: Sel, filters: Filters): Row {
  const out: Row = sel.all ? { ...row } : {};
  if (!sel.all) for (const c of sel.cols) out[c] = row[c] ?? null;
  for (const e of sel.embeds) out[e.name] = embedRows(t, row, e, filters);
  return out;
}

// ---------- মোছা (cascade) ----------
function deleteRows(t: TableName, victims: Row[]) {
  if (!victims.length) return;
  const set = new Set(victims);
  setTable(t, table(t).filter((r) => !set.has(r)));
  if (t === 'leads') {
    const ids = new Set(victims.map((r) => r.id));
    for (const child of ['audits', 'contacts', 'briefs', 'activities', 'work_requests'] as TableName[]) {
      setTable(child, table(child).filter((r) => !ids.has(r.lead_id)));
    }
  }
  if (t === 'saved_areas') {
    const ids = new Set(victims.map((r) => r.id));
    for (const r of table('leads')) if (ids.has(r.area_id)) r.area_id = null;
    for (const r of table('seen_places')) if (ids.has(r.area_id)) r.area_id = null;
    setTable('work_requests', table('work_requests').filter((r) => !ids.has(r.area_id)));
  }
}

// ---------- লেখা ----------
function sameKey(a: Row, b: Row, cols: string[]) {
  return cols.every((c) => a[c] != null && a[c] === b[c]);
}

/** ডেটাবেসের ট্রিগার: "আর যোগাযোগ নয়" তালিকার ব্যবসা লিড হলে সঙ্গে সঙ্গে বাদ */
function leadTriggers(r: Row) {
  if (table('do_not_contact').some((d) => d.place_id === r.place_id)) {
    r.status = 'skip';
    r.skip_reason = 'do_not_contact';
  }
}

export function insertRows(t: TableName, items: Row[], opts: { upsert?: 'ignore' | 'merge'; onConflict?: string[]; columns?: string[] } = {}): Row[] {
  const rows = table(t);
  const out: Row[] = [];
  for (const item of items) {
    const row: Row = { ...defaults(t) };
    if (opts.columns) for (const c of opts.columns) if (!(c in item)) row[c] = null;
    Object.assign(row, item);
    if (t === 'leads' && !row.id) {
      const id = nextLeadId();
      if (!id) throw new PgError(507, 'DEMO1', 'ডেমোতে লিডের জায়গা শেষ — উপরের "রিসেট" চেপে নতুন করে শুরু করুন');
      row.id = id;
    }
    const conflictCols = opts.onConflict ?? PK[t];
    if (opts.upsert) {
      const existing = rows.find((r) => sameKey(r, row, conflictCols));
      if (existing) {
        if (opts.upsert === 'merge') {
          Object.assign(existing, item);
          if (t === 'leads' || t === 'work_requests') existing.updated_at = nowIso();
          out.push(existing);
        }
        continue;
      }
    }
    for (const keys of [PK[t], ...(UNIQUE[t] ?? [])]) {
      if (rows.some((r) => sameKey(r, row, keys))) {
        throw new PgError(409, '23505', `duplicate key value violates unique constraint "${t}_${keys.join('_')}_key"`, `Key (${keys.join(', ')}) already exists.`);
      }
    }
    if (t === 'leads') leadTriggers(row);
    check(t, row);
    rows.push(row);
    out.push(row);
  }
  touch();
  return out;
}

export function updateRows(t: TableName, preds: Pred[], patch: Row): Row[] {
  const hit = table(t).filter((r) => preds.every((p) => p(r)));
  for (const r of hit) {
    const next = { ...r, ...patch };
    check(t, next);
    Object.assign(r, patch);
    if (t === 'leads' || t === 'work_requests' || t === 'app_settings') r.updated_at = nowIso();
  }
  touch();
  return hit;
}

// ---------- rpc ----------
export function incrementUsage(kind: string, n = 1): number {
  const day = dhakaDateString();
  const rows = table('usage_counters');
  let row = rows.find((r) => r.day === day && r.kind === kind);
  if (!row) {
    row = { day, kind, count: 0 };
    rows.push(row);
  }
  row.count += n;
  touch();
  return row.count;
}

export function eraseLead(leadId: string, reason: string) {
  const lead = table('leads').find((l) => l.id === leadId);
  if (!lead) return;
  if (!table('do_not_contact').some((d) => d.place_id === lead.place_id)) {
    table('do_not_contact').push({ place_id: lead.place_id, reason, created_at: nowIso() });
  }
  deleteRows('leads', [lead]);
  setTable('seen_places', table('seen_places').filter((s) => s.place_id !== lead.place_id));
  touch();
}

function rpc(name: string, args: Row): Reply {
  if (name === 'is_owner') return { status: 200, body: true };
  if (name === 'increment_usage') return { status: 200, body: incrementUsage(String(args.p_kind), Number(args.p_n ?? 1)) };
  if (name === 'erase_lead') {
    eraseLead(String(args.p_lead_id), String(args.p_reason ?? 'erase_request'));
    return { status: 200, body: null };
  }
  return { status: 404, body: { code: 'PGRST202', message: `ফাংশন ${name} পাওয়া যায়নি`, details: null, hint: null } };
}

// ---------- মূল হ্যান্ডলার ----------
export function handleRest(method: string, url: URL, headers: Headers, bodyText: string): Reply {
  try {
    const path = url.pathname.replace(/^.*\/rest\/v1\//, '');
    if (path.startsWith('rpc/')) return rpc(path.slice(4), bodyText ? JSON.parse(bodyText) : {});
    const t = path as TableName;
    if (!TABLES.includes(t)) throw new PgError(404, '42P01', `relation "public.${path}" does not exist`);

    const prefer = (headers.get('prefer') ?? '').split(',').map((s) => s.trim());
    const wantObject = (headers.get('accept') ?? '').includes('application/vnd.pgrst.object+json');
    const representation = prefer.includes('return=representation');
    const countExact = prefer.some((p) => p.startsWith('count='));
    const sel = parseSelect(url.searchParams.get('select'));
    const filters = parseFilters(url.searchParams);

    const respond = (rows: Row[], status: number, extra: Record<string, string> = {}): Reply => {
      if (wantObject) {
        if (rows.length !== 1) {
          return { status: 406, body: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null } };
        }
        return { status, body: rows[0], headers: extra };
      }
      return { status, body: rows, headers: extra };
    };

    if (method === 'GET' || method === 'HEAD') {
      let rows = table(t).filter((r) => filters.top.every((p) => p(r)));
      // !inner: সংযুক্ত সারি না থাকলে বাদ
      for (const e of sel.embeds.filter((x) => x.inner)) rows = rows.filter((r) => {
        const v = embedRows(t, r, e, filters);
        return Array.isArray(v) ? v.length > 0 : v != null;
      });
      const s = sorter(url.searchParams.get('order'));
      if (s) rows = [...rows].sort(s);
      const total = rows.length;
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : Infinity;
      rows = rows.slice(offset, offset + limit);
      const range = rows.length ? `${offset}-${offset + rows.length - 1}/${countExact ? total : '*'}` : `*/${countExact ? total : '*'}`;
      if (method === 'HEAD') return { status: 200, body: null, headers: { 'content-range': range } };
      return respond(
        rows.map((r) => project(t, r, sel, filters)),
        200,
        { 'content-range': range },
      );
    }

    if (method === 'POST') {
      const parsed = bodyText ? JSON.parse(bodyText) : [];
      const items = (Array.isArray(parsed) ? parsed : [parsed]) as Row[];
      const resolution = prefer.find((p) => p.startsWith('resolution='));
      const inserted = insertRows(t, items, {
        upsert: resolution === 'resolution=ignore-duplicates' ? 'ignore' : resolution === 'resolution=merge-duplicates' ? 'merge' : undefined,
        onConflict: url.searchParams.get('on_conflict')?.split(',').map((s) => s.trim()),
        columns: url.searchParams.get('columns')?.split(',').map((s) => s.replace(/"/g, '').trim()),
      });
      if (!representation) return { status: 201, body: null };
      return respond(
        inserted.map((r) => project(t, r, sel, filters)),
        201,
      );
    }

    if (method === 'PATCH') {
      const patch = bodyText ? (JSON.parse(bodyText) as Row) : {};
      const hit = updateRows(t, filters.top, patch);
      if (!representation) return { status: 204, body: null };
      return respond(
        hit.map((r) => project(t, r, sel, filters)),
        200,
      );
    }

    if (method === 'DELETE') {
      const hit = table(t).filter((r) => filters.top.every((p) => p(r)));
      const projected = hit.map((r) => project(t, r, sel, filters));
      deleteRows(t, hit);
      touch();
      if (!representation) return { status: 204, body: null };
      return respond(projected, 200);
    }

    return { status: 405, body: { code: 'PGRST', message: `${method} চলে না`, details: null, hint: null } };
  } catch (e) {
    if (e instanceof PgError) return { status: e.status, body: { code: e.code, message: e.message, details: e.details, hint: null } };
    return { status: 500, body: { code: 'DEMO', message: e instanceof Error ? e.message : String(e), details: null, hint: null } };
  }
}
