// ডেমোর "ডেটাবেস": ব্রাউজারের মেমরিতে টেবিল, ফোনের localStorage-এ জমা (শুধু এই ফোনে, কোথাও পাঠানো হয় না)

import { DEMO_LEAD_IDS } from '../ids';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export const TABLES = [
  'saved_areas',
  'seen_places',
  'leads',
  'audits',
  'contacts',
  'briefs',
  'activities',
  'do_not_contact',
  'app_settings',
  'work_requests',
  'usage_counters',
] as const;
export type TableName = (typeof TABLES)[number];

/** নমুনা ব্যবসার "Google"-তথ্য — আসল অ্যাপে এগুলো জমা হয় না, প্রতিবার Google থেকে আসে */
export type DemoPlace = {
  place_id: string;
  name: string;
  type: string | null;
  categoryText: string;
  address: string;
  shortAddress: string;
  lat: number;
  lng: number;
  phone: string | null; // 8801XXXXXXXXX
  website: string | null;
  rating: number | null;
  reviews: number | null;
  businessStatus: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY';
  chain: boolean;
  site: SiteFacts;
};

export type SiteFacts = {
  status: 'none' | 'social_only' | 'ok' | 'broken' | 'unknown';
  final_url: string | null;
  host: string | null;
  has_ssl: boolean | null;
  mobile_score: number | null;
  copyright_year: number | null;
  has_online_order: boolean | null;
  has_booking: boolean | null;
  social: string[];
  emails: string[];
  phones: string[];
  whatsapp: string[];
};

export type DemoDb = {
  version: number;
  tables: Record<TableName, Row[]>;
  places: Record<string, DemoPlace>;
  createdAt: string;
};

const KEY = 'client-hunter-demo:v1';
const VERSION = 1;

let db: DemoDb | null = null;
/** খালি ডেটাবেসে নমুনা তথ্য ভরে (চলতি db-তে লেখে) */
let seedFn: (() => void) | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function emptyDb(): DemoDb {
  const tables = Object.fromEntries(TABLES.map((t) => [t, [] as Row[]])) as Record<TableName, Row[]>;
  return { version: VERSION, tables, places: {}, createdAt: new Date().toISOString() };
}

export function setSeed(fn: () => void) {
  seedFn = fn;
}

function fresh(): DemoDb {
  db = emptyDb();
  try {
    seedFn?.();
  } catch (e) {
    console.error('demo seed failed', e);
  }
  return db;
}

function load(): DemoDb | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as DemoDb;
    if (v?.version !== VERSION || !v.tables) return null;
    for (const t of TABLES) v.tables[t] ??= [];
    v.places ??= {};
    return v;
  } catch {
    return null;
  }
}

export function getDb(): DemoDb {
  if (db) return db;
  db = load();
  if (!db) {
    fresh();
    saveNow();
  }
  return db!;
}

export function table(name: TableName): Row[] {
  return getDb().tables[name];
}

export function setTable(name: TableName, rows: Row[]) {
  getDb().tables[name] = rows;
}

export function saveNow() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(db));
  } catch {
    /* জায়গা শেষ হলে শুধু মেমরিতে চলে */
  }
}

/** প্রতিটি লেখার পর ডাকা হয় — একটু পরে একসঙ্গে জমা */
export function touch() {
  listeners.forEach((f) => f());
  if (saveTimer) return;
  saveTimer = setTimeout(saveNow, 250);
}

export function onChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function resetDb() {
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    /* কিছু করার নেই */
  }
  fresh();
  saveNow();
}

/** নতুন লিডের আইডি (আগে থেকে বানানো পাতার তালিকা থেকে); শেষ হলে null */
export function nextLeadId(): string | null {
  const used = new Set(table('leads').map((l) => l.id as string));
  return DEMO_LEAD_IDS.find((id) => !used.has(id)) ?? null;
}

export function freeLeadSlots(): number {
  return DEMO_LEAD_IDS.length - table('leads').length;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (db) saveNow();
  });
}
