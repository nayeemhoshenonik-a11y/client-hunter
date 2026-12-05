// AI ক্লায়েন্ট ব্রিফ — Google থেকে তাজা তথ্য এনে (জমা না করে) Claude-কে দেওয়া

import { categoryLabel, type BriefFacts, type SiteStatus } from '@ch/shared';
import { one, q } from '../db';
import { errMsg, log } from '../log';
import { NonRetryableError, writeBrief } from '../lib/claude';
import { placeDetails } from '../lib/places';
import { getSettings } from '../lib/settings';
import { aiSpendThisMonth, incrementUsage } from '../lib/usage';
import type { BriefData } from '../queues';
import { markRequest } from '../requests';

type Row = {
  id: string;
  place_id: string;
  category: string | null;
  area_label: string | null;
  score: number | null;
  score_reasons: Record<string, number> | null;
  is_new_business: boolean;
  site_status: SiteStatus | null;
  final_url: string | null;
  mobile_score: number | null;
  has_ssl: boolean | null;
  copyright_year: number | null;
  has_online_order: boolean | null;
  has_booking: boolean | null;
  site_phones: number;
};

export async function generateBrief(data: BriefData, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const row = await one<Row>(
    `select l.id, l.place_id, l.category, l.area_label, l.score, l.score_reasons, l.is_new_business,
            a.site_status, a.final_url, a.mobile_score, a.has_ssl, a.copyright_year, a.has_online_order, a.has_booking,
            (select count(*)::int from public.contacts c where c.lead_id = l.id and c.kind in ('phone','whatsapp') and not c.is_invalid) as site_phones
       from public.leads l left join public.audits a on a.lead_id = l.id
      where l.id = $1`,
    [data.leadId],
  );
  if (!row) {
    await markRequest(data.requestId, 'done', { result: { missing: true } });
    return { missing: true };
  }
  await markRequest(data.requestId, 'running');

  const settings = await getSettings();
  const spent = await aiSpendThisMonth();
  if (spent >= settings.monthly_ai_budget_usd) {
    throw new NonRetryableError(
      `এই মাসের AI বাজেট ($${settings.monthly_ai_budget_usd}) শেষ — খরচ $${spent.toFixed(2)}। সেটিংসে বাজেট বাড়াতে পারেন।`,
    );
  }

  const d = await placeDetails(row.place_id, signal);
  if (!d) throw new NonRetryableError('ব্যবসাটা Google-এ আর পাওয়া যাচ্ছে না');

  const facts: BriefFacts = {
    name: d.displayName?.text ?? 'অজানা',
    category: d.primaryTypeDisplayName?.text ?? categoryLabel(row.category) ?? '',
    area: d.shortFormattedAddress ?? d.formattedAddress ?? row.area_label ?? '',
    rating: typeof d.rating === 'number' ? d.rating : null,
    reviews_count: typeof d.userRatingCount === 'number' ? d.userRatingCount : null,
    website: { status: row.site_status ?? (d.websiteUri ? 'unknown' : 'none'), url: row.final_url ?? d.websiteUri ?? null },
    mobile_score: row.mobile_score,
    has_ssl: row.has_ssl,
    copyright_year: row.copyright_year,
    has_online_order: row.has_online_order,
    has_booking: row.has_booking,
    phone_available: Boolean(d.internationalPhoneNumber || d.nationalPhoneNumber) || row.site_phones > 0,
    is_new_business: row.is_new_business,
    score: row.score,
    score_reasons: row.score_reasons ?? {},
    designer: { name: settings.owner_name, portfolio: settings.portfolio_url },
  };

  const r = await writeBrief(facts, {
    useWebSearch: data.useWebSearch ?? settings.brief_use_web_search,
    systemPrompt: settings.brief_system_prompt,
  });

  await q(
    `insert into public.briefs (lead_id, model, content, cost_usd, input_tokens, output_tokens, web_searches)
     values ($1, $2, $3::jsonb, $4, $5, $6, $7)`,
    [row.id, r.model, JSON.stringify(r.brief), r.costUsd, r.inputTokens, r.outputTokens, r.webSearches],
  );
  await incrementUsage('claude_briefs');
  const result = { cost_usd: r.costUsd, confidence: r.brief.confidence, web_searches: r.webSearches };
  await markRequest(data.requestId, 'done', { result });
  return result;
}

export async function briefJob(data: BriefData, retryCount: number, retryLimit: number, signal?: AbortSignal) {
  try {
    return await generateBrief(data, signal);
  } catch (e) {
    const msg = errMsg(e).slice(0, 500);
    log.warn('brief failed', { leadId: data.leadId, retryCount, error: msg });
    if (e instanceof NonRetryableError) {
      await markRequest(data.requestId, 'error', { error: msg });
      return { error: msg }; // আবার চেষ্টা করে লাভ নেই
    }
    if (retryCount >= retryLimit) await markRequest(data.requestId, 'error', { error: msg });
    throw e;
  }
}
