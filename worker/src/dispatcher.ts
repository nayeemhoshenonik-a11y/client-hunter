// অ্যাপ → ওয়ার্কার: অ্যাপ work_requests টেবিলে অনুরোধ লেখে, এখান থেকে pg-boss-এর সারিতে যায়।
// এতে ওয়েব অ্যাপে ডেটাবেস পাসওয়ার্ড বা গোপন কী লাগে না।

import { z } from 'zod';
import { q } from './db';
import { errMsg, log } from './log';
import { boss, enqueueBrief, enqueueProcessLead, Q } from './queues';
import { markRequest } from './requests';

type Req = { id: string; kind: string; lead_id: string | null; area_id: string | null; payload: Record<string, unknown> | null };

const briefPayload = z.object({ use_web_search: z.boolean().optional() }).nullable();

/** অপেক্ষায় থাকা অনুরোধগুলো দাবি করে সারিতে পাঠায়; কয়টা পাঠানো হলো ফেরত দেয় */
export async function dispatchOnce(limit = 50): Promise<number> {
  const rows = await q<Req>(
    `update public.work_requests w set status = 'queued'
      where w.id in (
        select id from public.work_requests where status = 'pending' order by created_at limit $1 for update skip locked
      )
      returning w.id, w.kind, w.lead_id, w.area_id, w.payload`,
    [limit],
  );
  for (const r of rows) {
    try {
      let jobId: string | null = null;
      switch (r.kind) {
        case 'search':
          jobId = await boss().send(Q.search, { requestId: r.id });
          break;
        case 'scan_area':
          if (!r.area_id) throw new Error('area_id missing');
          jobId = await boss().send(Q.scanArea, { areaId: r.area_id, requestId: r.id }, { singletonKey: r.area_id });
          break;
        case 'process_lead':
          if (!r.lead_id) throw new Error('lead_id missing');
          jobId = await enqueueProcessLead({ leadId: r.lead_id, requestId: r.id });
          break;
        case 'brief': {
          if (!r.lead_id) throw new Error('lead_id missing');
          const p = briefPayload.safeParse(r.payload);
          jobId = await enqueueBrief({
            leadId: r.lead_id,
            requestId: r.id,
            ...(p.success && p.data?.use_web_search !== undefined ? { useWebSearch: p.data.use_web_search } : {}),
          });
          break;
        }
        case 'rewrite_message':
          if (!r.lead_id) throw new Error('lead_id missing');
          jobId = await boss().send(Q.rewrite, { leadId: r.lead_id, requestId: r.id }, { singletonKey: r.lead_id });
          break;
        default:
          throw new Error(`unknown kind ${r.kind}`);
      }
      if (!jobId) {
        // একই লিডের কাজ আগে থেকেই সারিতে আছে
        await markRequest(r.id, 'done', { result: { duplicate: true }, clearPayload: true });
      }
    } catch (e) {
      log.warn('dispatch failed', { id: r.id, kind: r.kind, error: errMsg(e) });
      await markRequest(r.id, 'error', { error: errMsg(e).slice(0, 300) }).catch(() => {});
    }
  }
  return rows.length;
}

export function startDispatcher(intervalMs: number): () => Promise<void> {
  let stopped = false;
  let running: Promise<void> | null = null;
  const tick = async () => {
    if (stopped) return;
    try {
      // একবারে ৫০টার বেশি থাকলে সঙ্গে সঙ্গে আবার
      while (!stopped && (await dispatchOnce()) >= 50) {
        /* continue */
      }
    } catch (e) {
      log.warn('dispatcher tick failed', { error: errMsg(e) });
    }
  };
  const timer = setInterval(() => {
    if (!running) running = tick().finally(() => (running = null));
  }, intervalMs);
  running = tick().finally(() => (running = null));
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
