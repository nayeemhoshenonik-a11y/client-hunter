// WhatsApp বার্তা নতুন করে লেখা — সর্বশেষ ব্রিফের বার্তা বদলায়, খরচ ব্রিফের সঙ্গে যোগ হয়

import type { Brief } from '@ch/shared';
import { one, q } from '../db';
import { errMsg, log } from '../log';
import { NonRetryableError, rewriteWhatsApp } from '../lib/claude';
import { getSettings } from '../lib/settings';
import { aiSpendThisMonth } from '../lib/usage';
import type { RewriteData } from '../queues';
import { markRequest } from '../requests';

export async function rewriteMessage(data: RewriteData): Promise<Record<string, unknown>> {
  const brief = await one<{ id: string; content: Brief }>(
    'select id, content from public.briefs where lead_id = $1 order by created_at desc limit 1',
    [data.leadId],
  );
  if (!brief) throw new NonRetryableError('আগে AI ব্রিফ বানান, তারপর বার্তা নতুন করে লেখা যাবে');
  await markRequest(data.requestId, 'running');

  const settings = await getSettings();
  const spent = await aiSpendThisMonth();
  if (spent >= settings.monthly_ai_budget_usd) {
    throw new NonRetryableError(`এই মাসের AI বাজেট ($${settings.monthly_ai_budget_usd}) শেষ — সেটিংসে বাজেট বাড়াতে পারেন।`);
  }

  const c = brief.content;
  const r = await rewriteWhatsApp({
    previous_message: c.whatsapp_message,
    summary: c.summary,
    weaknesses: (c.weaknesses ?? []).map((w) => `${w.point} — ${w.impact}`),
    designer: { name: settings.owner_name, portfolio: settings.portfolio_url },
  });
  await q(
    `update public.briefs
        set content = jsonb_set(content, '{whatsapp_message}', to_jsonb($2::text)),
            cost_usd = cost_usd + $3
      where id = $1`,
    [brief.id, r.message, r.costUsd],
  );
  const result = { cost_usd: r.costUsd, model: r.model };
  await markRequest(data.requestId, 'done', { result });
  return result;
}

export async function rewriteJob(data: RewriteData, retryCount: number, retryLimit: number) {
  try {
    return await rewriteMessage(data);
  } catch (e) {
    const msg = errMsg(e).slice(0, 500);
    log.warn('rewrite failed', { leadId: data.leadId, retryCount, error: msg });
    if (e instanceof NonRetryableError) {
      await markRequest(data.requestId, 'error', { error: msg });
      return { error: msg };
    }
    if (retryCount >= retryLimit) await markRequest(data.requestId, 'error', { error: msg });
    throw e;
  }
}
