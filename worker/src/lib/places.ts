// Google Places API (New) — গাইডের অংশ ৭
// খরচ বাঁচানো: আগে শুধু আইডি (সীমাহীন ফ্রি), তারপর শুধু নতুন আইডির বিস্তারিত।

import { splitRect, type Rect } from '@ch/shared';
import { config } from '../config';
import { incrementUsage } from './usage';
import { sleep } from './net';

export class PlacesError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryable: boolean,
  ) {
    super(message);
  }
}

async function call(url: string, init: RequestInit & { fieldMask: string }, signal?: AbortSignal): Promise<Response> {
  const { fieldMask, ...rest } = init;
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const timeout = AbortSignal.timeout(20_000);
      const res = await fetch(url, {
        ...rest,
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': config().GOOGLE_SERVER_KEY,
          'X-Goog-FieldMask': fieldMask,
          ...(rest.headers as Record<string, string> | undefined),
        },
      });
      // 429 বা 5xx — একটু থেমে আবার
      if (res.status === 429 || res.status >= 500) {
        last = new PlacesError(`places ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status, true);
        await sleep(1000 * 2 ** attempt + Math.random() * 500);
        continue;
      }
      return res;
    } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

// ১) শুধু আইডি — Text Search Essentials (IDs Only), সীমাহীন ফ্রি
export async function searchIds(query: string, rect: Rect, includedType?: string | null, signal?: AbortSignal): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    // পরের পাতায় একই body রেখে শুধু pageToken যোগ (না হলে 400 INVALID_ARGUMENT)
    const body = {
      textQuery: query,
      pageSize: 20,
      locationRestriction: { rectangle: rect },
      ...(includedType ? { includedType, strictTypeFiltering: true } : {}),
      regionCode: 'BD',
      ...(pageToken ? { pageToken } : {}),
    };
    const res = await call(
      `${config().PLACES_BASE_URL}/places:searchText`,
      { method: 'POST', body: JSON.stringify(body), fieldMask: 'places.id,nextPageToken' },
      signal,
    );
    await incrementUsage('places_search_ids');
    if (!res.ok) {
      const text = (await res.text()).slice(0, 500);
      throw new PlacesError(`searchText ${res.status}: ${text}`, res.status, false);
    }
    const data = (await res.json()) as { places?: { id?: string }[]; nextPageToken?: string };
    for (const p of data.places ?? []) if (p.id) ids.push(p.id);
    pageToken = data.nextPageToken || undefined;
    pages++;
  } while (pageToken && pages < 3);
  return [...new Set(ids)]; // সর্বোচ্চ ৬০টি
}

// ২) বড় এলাকা: ৬০টি এলে চার ভাগ করে আবার খোঁজা (সর্বোচ্চ ৩ স্তর)
export async function searchArea(
  query: string,
  rect: Rect,
  type?: string | null,
  depth = 0,
  signal?: AbortSignal,
): Promise<string[]> {
  const ids = await searchIds(query, rect, type, signal);
  if (ids.length < 60 || depth >= 3) return ids;
  const all = new Set(ids);
  for (const q of splitRect(rect)) {
    for (const id of await searchArea(query, q, type, depth + 1, signal)) all.add(id);
  }
  return [...all];
}

// ৩) বিস্তারিত — Place Details Enterprise (ফোন, ওয়েবসাইট, রেটিং)
export const DETAILS_FIELDS = [
  'id',
  'displayName',
  'formattedAddress',
  'shortFormattedAddress',
  'location',
  'types',
  'primaryType',
  'primaryTypeDisplayName',
  'businessStatus',
  'googleMapsUri',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'websiteUri',
  'rating',
  'userRatingCount',
  'regularOpeningHours',
].join(',');

export type PlaceDetails = {
  id: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude: number; longitude: number };
  types?: string[];
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
  businessStatus?: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY' | string;
  googleMapsUri?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: unknown;
};

/** শুধু নাম (Place Details Pro — মাসে ৫,০০০ ফ্রি); চেইন চেনার জন্য, জমা হয় না */
export async function placeName(placeId: string, signal?: AbortSignal): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) return null;
  await incrementUsage('places_details_pro');
  const res = await call(`${config().PLACES_BASE_URL}/places/${encodeURIComponent(placeId)}`, { method: 'GET', fieldMask: 'id,displayName' }, signal);
  if (!res.ok) return null;
  const j = (await res.json()) as { displayName?: { text?: string } };
  return j.displayName?.text ?? null;
}

/** null = Google-এ আর নেই (NOT_FOUND) */
export async function placeDetails(placeId: string, signal?: AbortSignal): Promise<PlaceDetails | null> {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new PlacesError(`bad place id`, 400, false);
  await incrementUsage('places_details_enterprise');
  const res = await call(`${config().PLACES_BASE_URL}/places/${encodeURIComponent(placeId)}`, { method: 'GET', fieldMask: DETAILS_FIELDS }, signal);
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = (await res.text()).slice(0, 500);
    // পুরনো/অবৈধ আইডি হলে Google 400 INVALID_ARGUMENT দেয় — সেটাও "আর নেই"
    if (res.status === 400 && /not.?found|invalid.*place|NOT_FOUND/i.test(text)) return null;
    throw new PlacesError(`details ${res.status}: ${text}`, res.status, res.status >= 500);
  }
  return (await res.json()) as PlaceDetails;
}
