import 'server-only';

// সার্ভার থেকে Google Places — কী কখনো ব্রাউজারে যায় না। ফলাফল দেখানোর জন্য, জমা রাখার জন্য নয়।

const BASE = process.env.PLACES_BASE_URL || 'https://places.googleapis.com/v1';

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

export const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/;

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

export class GoogleError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function key(): string {
  const k = process.env.GOOGLE_SERVER_KEY;
  if (!k) throw new GoogleError('GOOGLE_SERVER_KEY সেট করা নেই (হোস্টিংয়ের Environment Variables দেখুন)', 500);
  return k;
}

async function get(placeId: string, fieldMask: string): Promise<Response> {
  return fetch(`${BASE}/places/${encodeURIComponent(placeId)}`, {
    headers: { 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': fieldMask },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
}

type RawPlace = {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude: number; longitude: number };
  primaryTypeDisplayName?: { text?: string };
  businessStatus?: string;
  googleMapsUri?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
};

/** Place Details Enterprise — লিড পাতায় তাজা তথ্য; null = Google-এ আর নেই */
export async function freshPlace(placeId: string): Promise<FreshPlace | null> {
  const res = await get(placeId, DETAILS_FIELDS);
  if (res.status === 404) return null;
  if (!res.ok) throw new GoogleError(`Google ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  const p = (await res.json()) as RawPlace;
  return {
    id: p.id,
    name: p.displayName?.text ?? null,
    address: p.formattedAddress ?? null,
    shortAddress: p.shortFormattedAddress ?? null,
    category: p.primaryTypeDisplayName?.text ?? null,
    businessStatus: p.businessStatus ?? null,
    mapsUrl: p.googleMapsUri ?? null,
    phone: p.nationalPhoneNumber ?? null,
    phoneIntl: p.internationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    rating: typeof p.rating === 'number' ? p.rating : null,
    reviews: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
    openNow: typeof p.regularOpeningHours?.openNow === 'boolean' ? p.regularOpeningHours.openNow : null,
    hours: p.regularOpeningHours?.weekdayDescriptions ?? [],
    location: p.location ? { lat: p.location.latitude, lng: p.location.longitude } : null,
  };
}

/** শুধু নাম (Place Details Pro — মাসে ৫,০০০ ফ্রি) */
export async function placeNameOnly(placeId: string): Promise<string | null> {
  const res = await get(placeId, 'id,displayName');
  if (!res.ok) return null;
  const p = (await res.json()) as RawPlace;
  return p.displayName?.text ?? null;
}
