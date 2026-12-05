// ম্যাপে খোঁজা ও সেভ করা এলাকার স্ক্যান — গাইডের অংশ ৭

import { z } from 'zod';
import { isValidRect, MAX_SEARCH_AREA_KM2, rectAreaKm2, rectFromRow, CATEGORY_TYPES, type Rect } from '@ch/shared';
import { one, q, tx } from '../db';
import { errMsg, log } from '../log';
import { searchArea } from '../lib/places';
import { enqueueProcessLead, type ScanAreaData, type SearchData } from '../queues';
import { markRequest } from '../requests';

const latLng = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) });

export const searchPayloadSchema = z.object({
  rect: z.object({ low: latLng, high: latLng }),
  query: z.string().trim().min(1).max(200),
  included_type: z.string().trim().max(60).nullable().optional(),
  label: z.string().trim().max(120).nullable().optional(),
});

const CHUNK = 200;

function chunks<T>(arr: T[], n = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export type SaveResult = { found: number; blocked: number; created: number; queued: number; fresh: number };

/**
 * পাওয়া আইডিগুলো সেভ করা: do_not_contact বাদ, seen_places-এ যোগ, নতুনদের লিড বানিয়ে প্রসেসের সারিতে।
 * fresh = আগে কখনো দেখা হয়নি (না seen_places-এ, না leads-এ)।
 */
export async function saveFoundIds(
  ids: string[],
  opts: { source: 'map' | 'scan' | 'csv'; areaId: string | null; areaLabel: string | null; category: string | null; markNewBusiness: boolean },
): Promise<SaveResult & { createdIds: { id: string; place_id: string; fresh: boolean }[] }> {
  const unique = [...new Set(ids)];
  const blocked = new Set<string>();
  const seen = new Set<string>();
  const existingLeads = new Set<string>();
  for (const part of chunks(unique)) {
    for (const r of await q<{ place_id: string }>('select place_id from public.do_not_contact where place_id = any($1)', [part])) blocked.add(r.place_id);
    for (const r of await q<{ place_id: string }>('select place_id from public.seen_places where place_id = any($1)', [part])) seen.add(r.place_id);
    for (const r of await q<{ place_id: string }>('select place_id from public.leads where place_id = any($1)', [part])) existingLeads.add(r.place_id);
  }
  const allowed = unique.filter((id) => !blocked.has(id));
  const fresh = new Set(allowed.filter((id) => !seen.has(id) && !existingLeads.has(id)));

  const created: { id: string; place_id: string; fresh: boolean }[] = [];
  await tx(async (c) => {
    for (const part of chunks(allowed)) {
      await c.query(
        `insert into public.seen_places as sp (place_id, area_id, first_seen_at, last_seen_at)
         select x, $2::uuid, now(), now() from unnest($1::text[]) as x
         on conflict (place_id) do update set last_seen_at = now(), area_id = coalesce(excluded.area_id, sp.area_id)`,
        [part, opts.areaId],
      );
      // ম্যাপে আগে পাওয়া লিডও এই সেভ করা এলাকার হিসাবে আসে (এলাকার লিড-সংখ্যা ও ফিল্টার ঠিক রাখতে)
      if (opts.areaId) {
        await c.query(
          `update public.leads set area_id = $2::uuid, area_label = coalesce(area_label, $3)
            where place_id = any($1::text[]) and area_id is null`,
          [part, opts.areaId, opts.areaLabel],
        );
      }
      const toCreate = part.filter((id) => !existingLeads.has(id));
      if (toCreate.length) {
        const r = await c.query<{ id: string; place_id: string }>(
          `insert into public.leads (place_id, source, area_id, area_label, category, is_new_business)
           select x, $2, $3::uuid, $4, $5, ($6::boolean and x = any($7::text[])) from unnest($1::text[]) as x
           on conflict (place_id) do nothing
           returning id, place_id`,
          [toCreate, opts.source, opts.areaId, opts.areaLabel, opts.category, opts.markNewBusiness, [...fresh]],
        );
        for (const row of r.rows) created.push({ ...row, fresh: fresh.has(row.place_id) });
      }
    }
  });

  let queued = 0;
  for (const l of created) {
    if (await enqueueProcessLead({ leadId: l.id, isNewBusiness: opts.markNewBusiness && l.fresh })) queued++;
  }
  // আগে তৈরি কিন্তু কখনো প্রসেস হয়নি এমন লিডও সারিতে
  if (existingLeads.size) {
    for (const part of chunks([...existingLeads].filter((id) => !blocked.has(id)))) {
      const stale = await q<{ id: string }>(
        `select id from public.leads where place_id = any($1) and processed_at is null and status = 'new'`,
        [part],
      );
      for (const s of stale) if (await enqueueProcessLead({ leadId: s.id })) queued++;
    }
  }
  return { found: unique.length, blocked: blocked.size, created: created.length, queued, fresh: fresh.size, createdIds: created };
}

export async function runSearch(data: SearchData, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const req = await one<{ id: string; payload: unknown; status: string }>('select id, payload, status from public.work_requests where id = $1', [
    data.requestId,
  ]);
  if (!req) return { missing: true };
  await markRequest(req.id, 'running');
  const parsed = searchPayloadSchema.safeParse(req.payload);
  if (!parsed.success) {
    await markRequest(req.id, 'error', { error: 'invalid search payload' });
    return { error: 'invalid payload' };
  }
  const p = parsed.data;
  const rect = p.rect as Rect;
  if (!isValidRect(rect) || rectAreaKm2(rect) > MAX_SEARCH_AREA_KM2) {
    await markRequest(req.id, 'error', { error: 'এলাকা অনেক বড় বা ভুল' });
    return { error: 'bad rect' };
  }
  const type = p.included_type && CATEGORY_TYPES.has(p.included_type) ? p.included_type : null;
  const ids = await searchArea(p.query, rect, type, 0, signal);
  const r = await saveFoundIds(ids, {
    source: 'map',
    areaId: null,
    areaLabel: p.label ?? null,
    category: type ?? p.query,
    markNewBusiness: false,
  });
  const result = { found: r.found, new: r.created, blocked: r.blocked, queued: r.queued };
  await markRequest(req.id, 'done', { result });
  log.info('search done', { requestId: req.id, ...result });
  return result;
}

type AreaRow = {
  id: string;
  name: string;
  query: string;
  included_type: string | null;
  low_lat: number;
  low_lng: number;
  high_lat: number;
  high_lng: number;
  last_scanned_at: Date | null;
};

/** একটা সেভ করা এলাকা স্ক্যান — প্রথম স্ক্যানে সবই "অদেখা", তাই নতুন ব্যবসা ধরা হয় শুধু পরের স্ক্যান থেকে */
export async function scanArea(areaId: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const area = await one<AreaRow>('select * from public.saved_areas where id = $1', [areaId]);
  if (!area) return { missing: true };
  const rect = rectFromRow(area);
  if (!isValidRect(rect)) return { error: 'bad rect' };
  const type = area.included_type && CATEGORY_TYPES.has(area.included_type) ? area.included_type : null;
  const ids = await searchArea(area.query, rect, type, 0, signal);
  const isRescan = area.last_scanned_at !== null;
  const r = await saveFoundIds(ids, {
    source: 'scan',
    areaId: area.id,
    areaLabel: area.name,
    category: type ?? area.query,
    markNewBusiness: isRescan,
  });
  await q('update public.saved_areas set last_scanned_at = now() where id = $1', [area.id]);
  const result = { area: area.name, found: r.found, new: r.created, new_businesses: isRescan ? r.fresh : 0, blocked: r.blocked };
  log.info('scan done', result);
  return result;
}

export async function scanAreaJob(data: ScanAreaData, retryCount: number, retryLimit: number, signal?: AbortSignal) {
  try {
    await markRequest(data.requestId, 'running');
    const r = await scanArea(data.areaId, signal);
    await markRequest(data.requestId, 'done', { result: r });
    return r;
  } catch (e) {
    if (retryCount >= retryLimit) await markRequest(data.requestId, 'error', { error: errMsg(e).slice(0, 500) });
    throw e;
  }
}

export async function searchJob(data: SearchData, retryCount: number, retryLimit: number, signal?: AbortSignal) {
  try {
    return await runSearch(data, signal);
  } catch (e) {
    const msg = errMsg(e).slice(0, 500);
    log.warn('search failed', { requestId: data.requestId, retryCount, error: msg });
    if (retryCount >= retryLimit) await markRequest(data.requestId, 'error', { error: msg });
    else await markRequest(data.requestId, 'running', { error: `আবার চেষ্টা হচ্ছে: ${msg.slice(0, 200)}` });
    throw e;
  }
}

/** সাপ্তাহিক স্ক্যান: সব সক্রিয় এলাকা একটার পর একটা */
export async function weeklyScan(signal?: AbortSignal): Promise<Record<string, unknown>> {
  const areas = await q<{ id: string; name: string }>('select id, name from public.saved_areas where scan_weekly = true order by created_at');
  const results: unknown[] = [];
  for (const a of areas) {
    if (signal?.aborted) break;
    try {
      results.push(await scanArea(a.id, signal));
    } catch (e) {
      log.error('weekly scan area failed', { area: a.name, error: errMsg(e) });
      results.push({ area: a.name, error: errMsg(e).slice(0, 200) });
    }
  }
  return { areas: areas.length, results };
}
