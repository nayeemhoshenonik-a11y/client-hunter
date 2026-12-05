// একটা লিডের পুরো প্রসেস: বিস্তারিত → অডিট → যোগাযোগ → স্কোর → (দরকারে) AI ব্রিফ
// Google-এর নাম/ফোন/রিভিউ কোথাও জমা হয় না; শুধু স্কোর, অডিট (ব্যবসার নিজের সাইট থেকে) আর ৩০ দিনের lat/lng।

import {
  addDaysAtDhakaHour,
  isSharedSiteHost,
  matchesChainBrand,
  scoreLead,
  sharesBrandPrefix,
  type CsvLead,
} from '@ch/shared';
import { one, q, tx } from '../db';
import { log, errMsg } from '../log';
import { auditSite, mobileScore, type AuditResult } from '../lib/audit';
import { placeDetails, placeName, type PlaceDetails } from '../lib/places';
import { getSettings } from '../lib/settings';
import { usageToday } from '../lib/usage';
import { enqueueBrief, enqueueProcessLead, type ProcessLeadData } from '../queues';
import { markRequest } from '../requests';

type LeadDbRow = {
  id: string;
  place_id: string;
  status: string;
  skip_reason: string | null;
  is_new_business: boolean;
};

/** যে তথ্যগুলো স্কোরের জন্য লাগে (Google বা CSV থেকে — শুধু মেমরিতে, জমা নয়) */
type Facts = {
  name: string | null;
  businessStatus: string | null;
  rating: number | null;
  userRatingCount: number | null;
  phone: string | null;
  website: string | null;
  lat: number | null;
  lng: number | null;
};

function factsFromDetails(d: PlaceDetails): Facts {
  return {
    name: d.displayName?.text ?? null,
    businessStatus: d.businessStatus ?? null,
    rating: typeof d.rating === 'number' ? d.rating : null,
    userRatingCount: typeof d.userRatingCount === 'number' ? d.userRatingCount : null,
    phone: d.internationalPhoneNumber ?? d.nationalPhoneNumber ?? null,
    website: d.websiteUri ?? null,
    lat: d.location?.latitude ?? null,
    lng: d.location?.longitude ?? null,
  };
}

function factsFromCsv(c: CsvLead): Facts {
  return {
    name: c.name,
    businessStatus: c.businessStatus,
    rating: c.rating,
    userRatingCount: c.reviews,
    phone: c.phone,
    website: c.website,
    lat: c.lat,
    lng: c.lng,
  };
}

export class DeferredError extends Error {}

export async function processLead(data: ProcessLeadData, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const lead = await one<LeadDbRow>('select id, place_id, status, skip_reason, is_new_business from public.leads where id = $1', [data.leadId]);
  if (!lead) {
    await markRequest(data.requestId, 'done', { result: { missing: true }, clearPayload: true });
    return { missing: true };
  }

  // "আর যোগাযোগ নয়" তালিকায় থাকলে কিছুই নয়
  const dnc = await one('select 1 from public.do_not_contact where place_id = $1', [lead.place_id]);
  if (dnc) {
    await q(`update public.leads set status = 'skip', skip_reason = 'do_not_contact', next_followup_at = null where id = $1 and status <> 'won'`, [lead.id]);
    await markRequest(data.requestId, 'done', { result: { skipped: 'do_not_contact' }, clearPayload: true });
    return { skipped: 'do_not_contact' };
  }

  const settings = await getSettings();
  await markRequest(data.requestId, 'running');

  // ---------- ১) বিস্তারিত ----------
  let csv: CsvLead | null = null;
  if (data.requestId) {
    const req = await one<{ payload: { csv?: CsvLead } | null }>('select payload from public.work_requests where id = $1', [data.requestId]);
    if (req?.payload?.csv && req.payload.csv.placeId === lead.place_id) csv = req.payload.csv;
  }

  let facts: Facts;
  if (csv) {
    facts = factsFromCsv(csv);
  } else {
    // দৈনিক সীমা — বাগ বা বড় খোঁজে বিল যেন না বাড়ে
    const used = await usageToday('places_details_enterprise');
    if (used >= settings.daily_details_limit) {
      const tomorrow = addDaysAtDhakaHour(new Date(), 1, 1);
      await q(`update public.leads set process_error = $2 where id = $1`, [
        lead.id,
        `দৈনিক সীমা (${settings.daily_details_limit}) শেষ — কাল আবার চেষ্টা হবে`,
      ]);
      // এই কাজটা শেষ ধরে কাল আবার সারিতে (singletonKey একই, তাই একটাই থাকবে)
      throw new DeferredError(tomorrow.toISOString());
    }
    const d = await placeDetails(lead.place_id, signal);
    if (!d) {
      await q(
        `update public.leads set status = case when status = 'new' then 'skip' else status end,
                skip_reason = 'not_found', score = null, score_reasons = null, processed_at = now(), process_error = null where id = $1`,
        [lead.id],
      );
      await markRequest(data.requestId, 'done', { result: { skipped: 'not_found' }, clearPayload: true });
      return { skipped: 'not_found' };
    }
    facts = factsFromDetails(d);
  }

  if (facts.lat != null && facts.lng != null) {
    await q('update public.leads set lat = $2, lng = $3, latlng_fetched_at = now() where id = $1', [lead.id, facts.lat, facts.lng]);
  }

  // স্থায়ীভাবে বন্ধ হলে অডিটের দরকার নেই
  if (facts.businessStatus === 'CLOSED_PERMANENTLY') {
    await q(
      `update public.leads set status = case when status = 'new' then 'skip' else status end,
              skip_reason = 'closed_permanently', score = null, score_reasons = null, processed_at = now(), process_error = null
        where id = $1`,
      [lead.id],
    );
    await markRequest(data.requestId, 'done', { result: { skipped: 'closed_permanently' }, clearPayload: true });
    return { skipped: 'closed_permanently' };
  }

  // ---------- ২) ওয়েবসাইট অডিট ও যোগাযোগ ----------
  const audit: AuditResult = await auditSite(facts.website, signal);
  let mobile: number | null = null;
  if (audit.site_status === 'ok' && audit.final_url) mobile = await mobileScore(audit.final_url, signal);

  // ---------- ৩) চেইন চেনা ----------
  // ক) সেটিংসের ব্র্যান্ড তালিকা; খ) একই ওয়েবসাইট ৩+ লিস্টিংয়ে এবং নামের শুরুও এক (যেমন "Kacchi Bhai …")।
  // শুধু একই ওয়েবসাইট যথেষ্ট নয় — মার্কেটের দোকানগুলো প্রায়ই মার্কেটের সাইট দেয়, তারা ভালো লিড।
  let isChain = matchesChainBrand(facts.name, settings.chain_brands);
  let chainByHost = false;
  if (!isChain && facts.name && audit.site_status === 'ok' && audit.site_host && !isSharedSiteHost(audit.site_host)) {
    const others = await q<{ place_id: string }>(
      `select l.place_id from public.audits a join public.leads l on l.id = a.lead_id
        where a.site_host = $1 and a.lead_id <> $2 order by a.checked_at desc limit 3`,
      [audit.site_host, lead.id],
    );
    if (others.length >= 2) {
      let sameBrand = 0;
      for (const o of others) {
        if (sharesBrandPrefix(facts.name, await placeName(o.place_id, signal))) sameBrand++;
      }
      if (sameBrand >= 2) {
        isChain = true;
        chainByHost = true;
      }
    }
  }

  // ---------- ৪) স্কোর ----------
  const hasPhone = Boolean(facts.phone) || audit.contacts.phones.length > 0 || audit.contacts.whatsapp.length > 0;
  const isNewBusiness = Boolean(data.isNewBusiness) || lead.is_new_business;
  const result = scoreLead(
    {
      businessStatus: facts.businessStatus,
      rating: facts.rating,
      userRatingCount: facts.userRatingCount,
      hasPhone,
      isNewBusiness,
      isChain,
      audit: { site_status: audit.site_status, mobile_score: mobile, has_ssl: audit.has_ssl, copyright_year: audit.copyright_year },
    },
    settings.score_weights,
  );

  await tx(async (c) => {
    await c.query(
      `insert into public.audits (lead_id, site_status, final_url, site_host, has_ssl, mobile_score, copyright_year,
                                  has_online_order, has_booking, social_links, checked_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       on conflict (lead_id) do update set
         site_status = excluded.site_status, final_url = excluded.final_url, site_host = excluded.site_host,
         has_ssl = excluded.has_ssl, mobile_score = excluded.mobile_score, copyright_year = excluded.copyright_year,
         has_online_order = excluded.has_online_order, has_booking = excluded.has_booking,
         social_links = excluded.social_links, checked_at = now()`,
      [
        lead.id,
        audit.site_status,
        audit.final_url,
        audit.site_host,
        audit.has_ssl,
        mobile,
        audit.copyright_year,
        audit.has_online_order,
        audit.has_booking,
        JSON.stringify(audit.social_links),
      ],
    );

    // ব্যবসার নিজের সাইট থেকে পাওয়া যোগাযোগ (উৎসসহ)
    const rows: [string, string][] = [
      ...audit.contacts.phones.map((v) => ['phone', v] as [string, string]),
      ...audit.contacts.whatsapp.map((v) => ['whatsapp', v] as [string, string]),
      ...audit.contacts.emails.map((v) => ['email', v] as [string, string]),
      ...audit.contacts.facebook.map((v) => ['facebook', v] as [string, string]),
      ...audit.contacts.instagram.map((v) => ['instagram', v] as [string, string]),
    ];
    if (audit.site_status === 'social_only' && audit.final_url) {
      const kind = /instagram\.com/i.test(audit.final_url) ? 'instagram' : /facebook\.com|fb\.com|fb\.me/i.test(audit.final_url) ? 'facebook' : 'other';
      rows.push([kind, audit.final_url]);
    }
    for (const [kind, value] of rows) {
      await c.query(
        `insert into public.contacts (lead_id, kind, value, source) values ($1, $2, $3, 'website') on conflict (lead_id, kind, value) do nothing`,
        [lead.id, kind, value.slice(0, 500)],
      );
    }

    if (result.skip) {
      await c.query(
        `update public.leads set
            status = case when status = 'new' then 'skip' else status end,
            skip_reason = $2, score = null, score_reasons = null, is_new_business = $3,
            processed_at = now(), process_error = null
          where id = $1`,
        [lead.id, result.skip, isNewBusiness],
      );
    } else {
      await c.query(
        `update public.leads set
            score = $2, score_reasons = $3::jsonb, is_new_business = $4,
            status = case when status = 'skip' and skip_reason in ('chain','closed_permanently','not_found') then 'new' else status end,
            skip_reason = case when skip_reason = 'do_not_contact' then skip_reason else null end,
            processed_at = now(), process_error = null
          where id = $1`,
        [lead.id, result.score, JSON.stringify(result.reasons), isNewBusiness],
      );
    }

    // একই সাইটের অন্য শাখাগুলোও চেইন হিসেবে বাদ (শুধু যখন সাইট-ও-নাম মিলিয়ে চেইন ধরা হয়েছে)
    if (isChain && chainByHost && audit.site_host && !isSharedSiteHost(audit.site_host)) {
      await c.query(
        `update public.leads l set status = 'skip', skip_reason = 'chain', score = null
           from public.audits a
          where a.lead_id = l.id and a.site_host = $1 and l.status = 'new' and l.id <> $2`,
        [audit.site_host, lead.id],
      );
    }
  });

  // ---------- ৫) গরম লিডে নিজে থেকে AI ব্রিফ ----------
  let briefQueued = false;
  if (!result.skip && settings.auto_brief && (result.score ?? 0) >= settings.auto_brief_min_score) {
    const has = await one('select 1 from public.briefs where lead_id = $1 limit 1', [lead.id]);
    if (!has) {
      briefQueued = Boolean(await enqueueBrief({ leadId: lead.id, useWebSearch: settings.brief_use_web_search }));
    }
  }

  const summary = {
    score: result.score,
    skip: result.skip,
    site_status: audit.site_status,
    note: audit.note,
    pages: audit.pages_fetched,
    contacts: audit.contacts.emails.length + audit.contacts.phones.length + audit.contacts.whatsapp.length,
    brief_queued: briefQueued,
  };
  await markRequest(data.requestId, 'done', { result: summary, clearPayload: true });
  return summary;
}

/** pg-boss হ্যান্ডলার — ত্রুটি হলে লিডে লেখা থাকে; শেষ চেষ্টাতেও ব্যর্থ হলে অনুরোধ "সমস্যা" */
export async function processLeadJob(data: ProcessLeadData, retryCount: number, retryLimit: number, signal?: AbortSignal) {
  try {
    return await processLead(data, signal);
  } catch (e) {
    if (e instanceof DeferredError) {
      await enqueueProcessLead({ ...data }, new Date(e.message)).catch(() => {});
      await markRequest(data.requestId, 'queued', { error: 'দৈনিক সীমা — কাল আবার' });
      return { deferred: e.message };
    }
    const msg = errMsg(e).slice(0, 500);
    log.warn('process-lead failed', { leadId: data.leadId, retryCount, error: msg });
    await q('update public.leads set process_error = $2 where id = $1', [data.leadId, msg]).catch(() => {});
    if (retryCount >= retryLimit) await markRequest(data.requestId, 'error', { error: msg, clearPayload: true }).catch(() => {});
    throw e;
  }
}
