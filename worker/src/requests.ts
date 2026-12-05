// work_requests টেবিলের অবস্থা হালনাগাদ (অ্যাপ এখান থেকে অগ্রগতি দেখে)

import { q } from './db';

export async function markRequest(
  id: string | undefined | null,
  status: 'queued' | 'running' | 'done' | 'error',
  extra: { result?: Record<string, unknown>; error?: string | null; clearPayload?: boolean } = {},
): Promise<void> {
  if (!id) return;
  await q(
    `update public.work_requests
        set status = $2,
            result = coalesce($3::jsonb, result),
            error = $4,
            payload = case when $5 then null else payload end
      where id = $1`,
    [id, status, extra.result ? JSON.stringify(extra.result) : null, extra.error ?? null, extra.clearPayload ?? false],
  );
}
