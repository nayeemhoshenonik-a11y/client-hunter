'use client';

import type { ActivityRow, AuditRow, Brief, ContactRow, LeadRow } from '@ch/shared';

export type FreshPlace = {
  id: string;
  name: string | null;
  address: string | null;
  shortAddress: string | null;
  category: string | null;
  businessStatus: string | null;
  mapsUrl: string | null;
  phone: string | null;
  phoneIntl: string | null;
  website: string | null;
  rating: number | null;
  reviews: number | null;
  openNow: boolean | null;
  hours: string[];
  location: { lat: number; lng: number } | null;
};

export type BriefRow = { id: string; content: Brief; model: string | null; cost_usd: number; created_at: string; web_searches: number };

export type LeadBundle = {
  lead: LeadRow;
  audit: AuditRow | null;
  contacts: ContactRow[];
  brief: BriefRow | null;
  activities: ActivityRow[];
};

// লিড পাতায় Google-এর তাজা তথ্য: শুধু এই সেশনের মেমরিতে ১০ মিনিট (বারবার একই খরচ এড়াতে)
const freshCache = new Map<string, { data: FreshPlace | null; at: number }>();

export async function fetchFresh(placeId: string, force = false): Promise<{ data: FreshPlace | null; error: string | null }> {
  const c = freshCache.get(placeId);
  if (!force && c && Date.now() - c.at < 10 * 60_000) return { data: c.data, error: null };
  const res = await fetch(`/api/places/${encodeURIComponent(placeId)}`, { cache: 'no-store' });
  if (res.status === 404) {
    const j = (await res.json().catch(() => ({}))) as { gone?: boolean; error?: string };
    if (j.gone) {
      freshCache.set(placeId, { data: null, at: Date.now() });
      return { data: null, error: 'এই ব্যবসাটা Google-এ আর পাওয়া যাচ্ছে না' };
    }
    return { data: null, error: j.error ?? 'পাওয়া যায়নি' };
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return { data: null, error: j.error ?? `Google থেকে তথ্য আনা যায়নি (${res.status})` };
  }
  const data = (await res.json()) as FreshPlace;
  freshCache.set(placeId, { data, at: Date.now() });
  return { data, error: null };
}
