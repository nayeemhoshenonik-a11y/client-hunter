// ডেমোর "ওয়ার্কার": আসল অ্যাপে সার্ভারে চলে (Google খোঁজা, সাইট যাচাই, AI ব্রিফ)।
// এখানে ফোনের ব্রাউজারেই নমুনা তথ্য দিয়ে একই ধাপগুলো হয়, একই সময়ের ছন্দে — যাতে অ্যাপটা কেমন চলে বোঝা যায়।

import {
  addDaysAtDhakaHour,
  boxAround,
  CLAUDE_MODELS,
  type CsvLead,
  normalizeSettings,
  rectFromRow,
  scoreLead,
  startOfMonthDhaka,
  type Rect,
} from '@ch/shared';
import { makeBrief } from './brief';
import { eraseLead, incrementUsage, insertRows } from './rest';
import { getDb, table, touch, type DemoPlace, type Row } from './store';
import { DAY, HOUR, between, nowIso, rng } from './util';
import { newBusinessInRect, placeFromCsv, placesInRect } from './world';

export function settings() {
  return normalizeSettings(table('app_settings')[0] ?? null);
}

function remember(p: DemoPlace) {
  getDb().places[p.place_id] = p;
}

export function placeOf(placeId: string): DemoPlace | null {
  return getDb().places[placeId] ?? null;
}

// ---------- খোঁজার ফল জমা (worker/jobs/search.ts-এর saveFoundIds-এর মতো) ----------
type SaveOpts = { areaId: string | null; label: string | null; category: string | null; source: 'map' | 'scan'; markNew?: Set<string>; createdAt?: (i: number) => string };

function saveFound(places: DemoPlace[], o: SaveOpts) {
  const blockedSet = new Set(table('do_not_contact').map((d) => d.place_id));
  let created = 0;
  let blocked = 0;
  let fresh = 0;
  places.forEach((p, i) => {
    remember(p);
    const seen = table('seen_places').find((s) => s.place_id === p.place_id);
    if (seen) {
      seen.last_seen_at = nowIso();
      if (o.areaId && !seen.area_id) seen.area_id = o.areaId;
    } else {
      fresh++;
      table('seen_places').push({ place_id: p.place_id, area_id: o.areaId, first_seen_at: nowIso(), last_seen_at: nowIso() });
    }
    if (blockedSet.has(p.place_id)) {
      blocked++;
      return;
    }
    const existing = table('leads').find((l) => l.place_id === p.place_id);
    if (existing) {
      // আগে ম্যাপে খোঁজা লিড পরে সেভ করা এলাকায় পড়লে এলাকার হিসাবে যোগ
      if (o.areaId && !existing.area_id) {
        existing.area_id = o.areaId;
        existing.area_label ??= o.label;
      }
      return;
    }
    const isNew = o.markNew?.has(p.place_id) ?? false;
    const at = o.createdAt?.(i) ?? nowIso();
    insertRows('leads', [
      {
        place_id: p.place_id,
        source: isNew ? 'scan' : o.source,
        category: o.category,
        area_id: o.areaId,
        area_label: o.label,
        is_new_business: isNew,
        created_at: at,
        updated_at: at,
      },
    ]);
    created++;
  });
  touch();
  return { found: places.length, created, blocked, fresh };
}

export function runSearch(payload: { rect: Rect; query: string; included_type: string | null; label: string | null }, createdAt?: (i: number) => string) {
  const places = placesInRect(payload.rect, payload.included_type ?? null, payload.query);
  incrementUsage('places_search_ids', Math.max(1, Math.ceil(places.length / 20)));
  const r = saveFound(places, { areaId: null, label: payload.label, category: payload.included_type ?? null, source: 'map', createdAt });
  return { found: r.found, new: r.created, blocked: r.blocked, queued: r.created };
}

export function runScan(areaId: string, createdAt?: (i: number) => string) {
  const area = table('saved_areas').find((a) => a.id === areaId);
  if (!area) throw new Error('এলাকা পাওয়া যায়নি (মুছে ফেলা হয়ে থাকতে পারে)');
  const rect = rectFromRow(area as { low_lat: number; low_lng: number; high_lat: number; high_lng: number });
  const isRescan = Boolean(area.last_scanned_at);
  const places = placesInRect(rect, area.included_type ?? null, area.query);
  const markNew = new Set<string>();
  if (isRescan) {
    // নমুনা: প্রতি স্ক্যানে ১–২টা "নতুন খোলা" ব্যবসা
    const r = rng(`${areaId}-${Date.now()}`);
    const n = r() < 0.5 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const p = newBusinessInRect(rect, area.included_type ?? null, area.query, `${areaId.slice(0, 8)}${Date.now().toString(36)}${i}`);
      places.push(p);
      markNew.add(p.place_id);
    }
  }
  incrementUsage('places_search_ids', Math.max(1, Math.ceil(places.length / 20)));
  const r = saveFound(places, { areaId, label: area.name, category: area.included_type ?? null, source: 'scan', markNew, createdAt });
  area.last_scanned_at = nowIso();
  touch();
  return { area: area.name, found: r.found, new: r.created, new_businesses: isRescan ? markNew.size : 0, blocked: r.blocked };
}

// ---------- একটা লিড যাচাই (worker/jobs/process-lead.ts-এর মতো) ----------
export function processLead(lead: Row, opts: { csv?: CsvLead | null; autoBrief?: boolean; at?: string } = {}) {
  let place = placeOf(lead.place_id);
  if (opts.csv || !place) {
    place = placeFromCsv(lead.place_id, opts.csv ?? null, lead.category ?? null);
    remember(place);
  }
  const at = opts.at ?? nowIso();
  incrementUsage('places_details_enterprise');
  lead.lat = place.lat;
  lead.lng = place.lng;
  lead.latlng_fetched_at = at;
  lead.processed_at = at;
  lead.process_error = null;
  lead.updated_at = at;
  if (lead.status === 'skip' && lead.skip_reason === 'do_not_contact') return touch();

  if (place.businessStatus === 'CLOSED_PERMANENTLY' || place.chain) {
    lead.status = 'skip';
    lead.skip_reason = place.chain ? 'chain' : 'closed_permanently';
    lead.score = null;
    lead.score_reasons = null;
    return touch();
  }

  const s = place.site;
  insertRows(
    'audits',
    [
      {
        lead_id: lead.id,
        site_status: s.status,
        final_url: s.final_url,
        site_host: s.host,
        has_ssl: s.has_ssl,
        mobile_score: s.mobile_score,
        copyright_year: s.copyright_year,
        has_online_order: s.has_online_order,
        has_booking: s.has_booking,
        social_links: s.social,
        checked_at: at,
      },
    ],
    { upsert: 'merge', onConflict: ['lead_id'] },
  );
  if (s.status === 'ok') incrementUsage('pagespeed');

  const contacts: Row[] = [
    ...s.emails.map((v) => ({ kind: 'email', value: v })),
    ...s.phones.map((v) => ({ kind: 'phone', value: v })),
    ...s.whatsapp.map((v) => ({ kind: 'whatsapp', value: v })),
    ...s.social.map((v) => ({ kind: /instagram/.test(v) ? 'instagram' : 'facebook', value: v })),
  ].map((c) => ({ ...c, lead_id: lead.id, source: 'website', created_at: at }));
  if (contacts.length) insertRows('contacts', contacts, { upsert: 'ignore', onConflict: ['lead_id', 'kind', 'value'] });

  const st = settings();
  const r = scoreLead(
    {
      businessStatus: place.businessStatus,
      rating: place.rating,
      userRatingCount: place.reviews,
      hasPhone: Boolean(place.phone) || s.phones.length > 0,
      isNewBusiness: Boolean(lead.is_new_business),
      isChain: false,
      audit: { site_status: s.status, mobile_score: s.mobile_score, has_ssl: s.has_ssl, copyright_year: s.copyright_year },
    },
    st.score_weights,
  );
  if (r.skip) {
    lead.status = 'skip';
    lead.skip_reason = r.skip;
  } else {
    lead.score = r.score;
    lead.score_reasons = r.reasons;
  }
  touch();

  // গরম লিডে নিজে থেকে AI ব্রিফ
  const hasBrief = table('briefs').some((b) => b.lead_id === lead.id);
  if ((opts.autoBrief ?? true) && st.auto_brief && !hasBrief && lead.score != null && lead.score >= st.auto_brief_min_score) {
    insertRows('work_requests', [{ kind: 'brief', lead_id: lead.id, payload: { auto: true, use_web_search: st.brief_use_web_search } }]);
  }
}

// ---------- ব্রিফ ----------
function aiSpendThisMonth(): number {
  const from = startOfMonthDhaka().getTime();
  return table('briefs')
    .filter((b) => Date.parse(b.created_at) >= from)
    .reduce((s, b) => s + Number(b.cost_usd ?? 0), 0);
}

export function writeBrief(leadId: string, opts: { webSearch?: boolean; at?: string } = {}) {
  const lead = table('leads').find((l) => l.id === leadId);
  if (!lead) throw new Error('লিড পাওয়া যায়নি');
  const st = settings();
  if (aiSpendThisMonth() >= st.monthly_ai_budget_usd) throw new Error('এই মাসের AI বাজেট শেষ — সেটিংসে বাজেট বাড়ান');
  const place = placeOf(lead.place_id);
  if (!place) throw new Error('ব্যবসার তথ্য পাওয়া যায়নি');
  const audit = table('audits').find((a) => a.lead_id === leadId) ?? null;
  const r = rng(`${leadId}-${Date.now()}`);
  const input = Math.round(between(r, 1800, 2600));
  const output = Math.round(between(r, 900, 1500));
  const web = opts.webSearch ? 2 : 0;
  const cost = Math.round(((input * 2 + output * 10) / 1e6 + web * 0.01) * 1e6) / 1e6;
  insertRows('briefs', [
    {
      lead_id: leadId,
      model: CLAUDE_MODELS.brief,
      content: makeBrief({ place, lead, audit, ownerName: st.owner_name, portfolio: st.portfolio_url }, 0),
      cost_usd: cost,
      input_tokens: input,
      output_tokens: output,
      web_searches: web,
      _variant: 0,
      ...(opts.at ? { created_at: opts.at } : {}),
    },
  ]);
  incrementUsage('claude_briefs');
}

export function rewriteMessage(leadId: string) {
  const brief = table('briefs')
    .filter((b) => b.lead_id === leadId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!brief) throw new Error('এই লিডের ব্রিফ নেই — আগে ব্রিফ বানান');
  const st = settings();
  if (aiSpendThisMonth() >= st.monthly_ai_budget_usd) throw new Error('এই মাসের AI বাজেট শেষ — সেটিংসে বাজেট বাড়ান');
  const lead = table('leads').find((l) => l.id === leadId)!;
  const place = placeOf(lead.place_id);
  if (!place) throw new Error('ব্যবসার তথ্য পাওয়া যায়নি');
  const audit = table('audits').find((a) => a.lead_id === leadId) ?? null;
  const variant = (Number(brief._variant) || 0) + 1;
  const msg = makeBrief({ place, lead, audit, ownerName: st.owner_name, portfolio: st.portfolio_url }, variant).whatsapp_message;
  brief.content = { ...brief.content, whatsapp_message: msg };
  brief._variant = variant;
  brief.cost_usd = Math.round((Number(brief.cost_usd) + 0.0004) * 1e6) / 1e6;
  touch();
}

// ---------- কাজের সারি ----------
const DURATION: Record<string, number> = { search: 2600, scan_area: 3200, process_lead: 1800, brief: 4200, rewrite_message: 2600 };

function runRequest(req: Row): Record<string, unknown> | null {
  switch (req.kind) {
    case 'search':
      return runSearch(req.payload);
    case 'scan_area':
      return runScan(req.area_id);
    case 'process_lead': {
      const lead = table('leads').find((l) => l.id === req.lead_id);
      if (!lead) throw new Error('লিড পাওয়া যায়নি');
      processLead(lead, { csv: (req.payload?.csv as CsvLead | undefined) ?? null });
      return null;
    }
    case 'brief':
      writeBrief(req.lead_id, { webSearch: Boolean(req.payload?.use_web_search) });
      return null;
    case 'rewrite_message':
      rewriteMessage(req.lead_id);
      return null;
  }
  throw new Error(`অজানা কাজ: ${req.kind}`);
}

export function tick() {
  const now = Date.now();
  let changed = false;
  for (const req of table('work_requests')) {
    if (req.status !== 'pending' && req.status !== 'running' && req.status !== 'queued') continue;
    const age = now - Date.parse(req.created_at);
    if (req.status !== 'running' && age > 700) {
      req.status = 'running';
      req.updated_at = nowIso();
      changed = true;
    } else if (req.status === 'running' && age > (DURATION[req.kind] ?? 2000)) {
      try {
        req.result = runRequest(req);
        req.status = 'done';
        req.error = null;
      } catch (e) {
        req.status = 'error';
        req.error = e instanceof Error ? e.message : String(e);
      }
      req.updated_at = nowIso();
      changed = true;
    }
  }
  // খোঁজায় আসা নতুন লিডগুলো একটু একটু করে যাচাই (আসল ওয়ার্কারের মতো)
  const busy = new Set(
    table('work_requests')
      .filter((r) => r.kind === 'process_lead' && ['pending', 'running', 'queued'].includes(r.status))
      .map((r) => r.lead_id),
  );
  const waiting = table('leads')
    .filter((l) => !l.processed_at && l.status !== 'skip' && !busy.has(l.id) && now - Date.parse(l.created_at) > 1200)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(0, 3);
  for (const l of waiting) {
    processLead(l);
    changed = true;
  }
  if (changed) touch();
}

// ---------- শুরুর নমুনা তথ্য ----------
export function seed() {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  table('app_settings').push({
    id: 1,
    owner_name: '',
    portfolio_url: '',
    score_weights: {},
    hot_score: 50,
    warm_score: 30,
    auto_brief: true,
    auto_brief_min_score: 50,
    brief_on_open: true,
    brief_use_web_search: false,
    brief_system_prompt: null,
    whatsapp_daily_limit: 25,
    chain_brands: null,
    monthly_ai_budget_usd: 10,
    daily_details_limit: 300,
    updated_at: iso(now),
  });

  // ১) সেভ করা এলাকা: গুলশানের রেস্টুরেন্ট (প্রথম স্ক্যান ৭ দিন আগে) — ম্যাপ খুললেই দেখা যায়
  const gulshan = boxAround(23.7925, 90.4078, 1);
  const [area] = insertRows('saved_areas', [
    {
      name: 'গুলশান – রেস্টুরেন্ট',
      query: 'restaurant',
      included_type: 'restaurant',
      low_lat: gulshan.low.latitude,
      low_lng: gulshan.low.longitude,
      high_lat: gulshan.high.latitude,
      high_lng: gulshan.high.longitude,
      scan_weekly: true,
      created_at: iso(now - 7 * DAY),
    },
  ]);
  runScan(area.id, (i) => iso(now - 7 * DAY + i * 60_000));

  // ২) ম্যাপ থেকে খোঁজা: বনানীর বিউটি পার্লার (২ দিন আগে)
  runSearch({ rect: boxAround(23.7937, 90.4, 1), query: 'beauty salon', included_type: 'beauty_salon', label: 'বনানী' }, (i) => iso(now - 2 * DAY + i * 60_000));

  // ৩) সাপ্তাহিক স্ক্যান (২ দিন আগে) — নতুন খোলা ব্যবসা
  area.last_scanned_at = iso(now - 7 * DAY);
  runScan(area.id, () => iso(now - 2 * DAY - 3 * HOUR));
  area.last_scanned_at = iso(now - 2 * DAY - 3 * HOUR);

  // সব লিড যাচাই
  for (const l of table('leads')) processLead(l, { autoBrief: false, at: iso(Date.parse(l.created_at) + 2 * 60_000) });

  // ৪) কয়েকটা গরম লিড নতুন অবস্থায় থাকে ("আজ" পাতায় "আজই কল"); বাকিগুলো দিয়ে পাইপলাইন
  const scored = table('leads')
    .filter((l) => l.status !== 'skip' && l.score != null && !l.is_new_business)
    .sort((a, b) => b.score - a.score || Date.parse(a.created_at) - Date.parse(b.created_at));
  const hot = scored.filter((l) => l.score >= 50).slice(0, 3);
  const rest = scored.filter((l) => !hot.includes(l));

  // ৫) পাইপলাইনে কিছু কাজ — যাতে "আজ", পাইপলাইন আর ফলো-আপ দেখা যায়
  const act = (lead: Row, kind: string, outcome: string | null, body: string | null, at: number) =>
    insertRows('activities', [{ lead_id: lead.id, kind, outcome, body, created_at: iso(at) }]);
  const named = (l: Row) => {
    l.label = placeOf(l.place_id)?.name ?? null;
  };
  const today10 = addDaysAtDhakaHour(new Date(now), 0, 10); // ঢাকায় আজ সকাল ১০টা
  const [a, b, c, d, e, f] = rest;
  if (a) {
    named(a);
    a.status = 'contacted';
    a.next_followup_at = iso(Math.min(today10.getTime(), now - 30 * 60_000));
    act(a, 'call', 'no_answer', null, now - DAY);
  }
  if (b) {
    named(b);
    b.status = 'replied';
    b.next_followup_at = iso(today10.getTime() + DAY);
    act(b, 'whatsapp', 'sent', null, now - 3 * DAY);
    act(b, 'call', 'interested', 'মালিক আগ্রহী, দাম জানতে চেয়েছেন। ছেলের সঙ্গে কথা বলে জানাবেন।', now - DAY);
  }
  if (c) {
    named(c);
    c.status = 'meeting';
    c.next_followup_at = iso(today10.getTime() + DAY + 6 * HOUR);
    act(c, 'call', 'meeting_set', 'কাল বিকেল ৪টায় দোকানে দেখা', now - 5 * HOUR);
  }
  if (d) {
    named(d);
    d.status = 'won';
    act(d, 'meeting', 'won', 'এক পাতার সাইট + মেনু — কাজ পাওয়া গেছে', now - 4 * DAY);
  }
  if (e) {
    named(e);
    e.status = 'lost';
    act(e, 'call', 'no', 'আগ্রহ নেই, আর ফোন করতে নিষেধ করেছেন', now - 2 * DAY);
    table('do_not_contact').push({ place_id: e.place_id, reason: 'asked_no_contact', created_at: iso(now - 2 * DAY) });
  }
  if (f) {
    f.status = 'contacted';
    f.next_followup_at = iso(today10.getTime() + 2 * DAY);
    act(f, 'whatsapp', 'sent', null, now - 2 * HOUR);
  }

  // ৬) ব্রিফ: গরম লিডগুলোয় (নিজে থেকে) আর যাদের সঙ্গে কথা হয়েছে
  for (const l of [...hot, a, b, c, d].filter(Boolean) as Row[]) writeBrief(l.id, { at: iso(Date.parse(l.processed_at) + 60_000) });
  incrementUsage('places_details_pro', 12);
  touch();
}

export { eraseLead };
