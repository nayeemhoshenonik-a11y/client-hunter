// অ্যাপের নিজের সার্ভার-রুটের নকল (/api/...): Google-এর তাজা তথ্য, নাম, কলের ফলাফল

import { applyOutcome, toE164BD, type LeadStatus, type Outcome } from '@ch/shared';
import { incrementUsage, insertRows, updateRows, type Reply } from './rest';
import { placeOf } from './sim';
import { table, touch } from './store';
import { hash32, nowIso, titleCase } from './util';

const HOURS = [
  'শনিবার: সকাল ১০টা – রাত ১০টা',
  'রবিবার: সকাল ১০টা – রাত ১০টা',
  'সোমবার: সকাল ১০টা – রাত ১০টা',
  'মঙ্গলবার: সকাল ১০টা – রাত ১০টা',
  'বুধবার: সকাল ১০টা – রাত ১০টা',
  'বৃহস্পতিবার: সকাল ১০টা – রাত ১১টা',
  'শুক্রবার: দুপুর ৩টা – রাত ১১টা',
];

function nationalPhone(e164: string): string {
  if (/^8801\d{9}$/.test(e164)) return `0${e164.slice(3, 7)}-${e164.slice(7)}`;
  if (e164.startsWith('8802')) return `02-${e164.slice(4)}`;
  return e164;
}

function intlPhone(e164: string): string {
  if (/^8801\d{9}$/.test(e164)) return `+880 ${e164.slice(3, 7)}-${e164.slice(7)}`;
  return `+${e164}`;
}

function json(status: number, body: unknown): Reply {
  return { status, body };
}

function freshPlace(placeId: string): Reply {
  const lead = table('leads').find((l) => l.place_id === placeId);
  if (!lead) return json(404, { error: 'লিড পাওয়া যায়নি' });
  const p = placeOf(placeId);
  if (!p) return json(404, { gone: true });
  incrementUsage('places_details_enterprise');
  lead.lat = p.lat;
  lead.lng = p.lng;
  lead.latlng_fetched_at = nowIso();
  touch();
  const open = hash32(`${placeId}-${new Date().getHours()}`) % 5 !== 0;
  return json(200, {
    id: p.place_id,
    name: p.name,
    address: p.address,
    shortAddress: p.shortAddress,
    category: p.type ? titleCase(p.type.replace(/_/g, ' ')) : p.categoryText,
    businessStatus: p.businessStatus,
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`,
    phone: p.phone ? nationalPhone(p.phone) : null,
    phoneIntl: p.phone ? intlPhone(p.phone) : null,
    website: p.website,
    rating: p.rating,
    reviews: p.reviews,
    openNow: p.businessStatus === 'OPERATIONAL' ? open : false,
    hours: HOURS,
    location: { lat: p.lat, lng: p.lng },
  });
}

function names(body: { placeIds?: string[] }): Reply {
  const ids = [...new Set(body.placeIds ?? [])].filter((id) => table('leads').some((l) => l.place_id === id));
  if (ids.length) incrementUsage('places_details_pro', ids.length);
  const out: Record<string, string | null> = {};
  for (const id of ids) out[id] = placeOf(id)?.name ?? null;
  return json(200, { names: out });
}

function outcome(leadId: string, b: { outcome: Outcome; channel: string; note?: string | null; meetingAt?: string | null; addDoNotContact?: boolean; phone?: string | null }): Reply {
  const lead = table('leads').find((l) => l.id === leadId);
  if (!lead) return json(404, { error: 'লিড পাওয়া যায়নি' });
  const noAnswerCountBefore = b.outcome === 'no_answer' ? table('activities').filter((a) => a.lead_id === leadId && a.outcome === 'no_answer').length : 0;
  const r = applyOutcome({
    current: lead.status as LeadStatus,
    outcome: b.outcome,
    noAnswerCountBefore,
    meetingAt: b.meetingAt ? new Date(b.meetingAt) : null,
  });
  insertRows('activities', [{ lead_id: leadId, kind: b.channel, outcome: b.outcome, body: b.note?.trim() || null }]);
  const patch: Record<string, unknown> = { status: r.status };
  if (r.nextFollowupAt !== undefined) patch.next_followup_at = r.nextFollowupAt ? r.nextFollowupAt.toISOString() : null;
  const [updated] = updateRows('leads', [(x) => x.id === leadId], patch);

  if (b.outcome === 'wrong_number' && b.phone) {
    const value = toE164BD(b.phone);
    const hit = updateRows('contacts', [(c) => c.lead_id === leadId && c.kind === 'phone' && c.value === value], { is_invalid: true });
    if (!hit.length) insertRows('contacts', [{ lead_id: leadId, kind: 'phone', value, source: 'user', is_invalid: true }]);
  }
  if (b.outcome === 'no' && b.addDoNotContact && !table('do_not_contact').some((d) => d.place_id === lead.place_id)) {
    insertRows('do_not_contact', [{ place_id: lead.place_id, reason: 'asked_no_contact' }]);
  }
  return json(200, { lead: updated, noAnswerExhausted: r.noAnswerExhausted });
}

export function handleApi(method: string, path: string, bodyText: string): Reply {
  try {
    const body = bodyText ? JSON.parse(bodyText) : {};
    let m: RegExpExecArray | null;
    if (method === 'POST' && path === '/api/places/names') return names(body);
    if (method === 'GET' && (m = /^\/api\/places\/([^/]+)$/.exec(path))) return freshPlace(decodeURIComponent(m[1]));
    if (method === 'POST' && (m = /^\/api\/leads\/([^/]+)\/outcome$/.exec(path))) return outcome(decodeURIComponent(m[1]), body);
    return json(404, { error: 'পাওয়া যায়নি' });
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) });
  }
}
