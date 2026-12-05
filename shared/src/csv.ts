// Outscraper / Apify CSV-র সারি থেকে দরকারি ঘর বের করা (গাইডের ফিচার ১১)

export type CsvLead = {
  placeId: string;
  name: string | null;
  phone: string | null;
  website: string | null;
  rating: number | null;
  reviews: number | null;
  businessStatus: string | null;
  lat: number | null;
  lng: number | null;
};

const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/;

export function isPlaceId(v: string): boolean {
  return PLACE_ID_RE.test(v);
}

function pick(row: Record<string, unknown>, keys: string[]): string | null {
  const lower: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) lower[k.trim().toLowerCase()] = v;
  for (const k of keys) {
    const v = lower[k.toLowerCase()];
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return null;
}

function num(v: string | null): number | null {
  if (v == null) return null;
  const n = Number(v.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function truthy(v: string | null): boolean {
  return v != null && /^(true|1|yes)$/i.test(v);
}

/** একটা CSV সারিকে CsvLead বানায়; place_id না থাকলে null */
export function mapCsvRow(row: Record<string, unknown>): CsvLead | null {
  const placeId = pick(row, ['place_id', 'placeId', 'place id', 'google_place_id']);
  if (!placeId || !isPlaceId(placeId)) return null;

  let businessStatus = pick(row, ['business_status', 'businessStatus', 'status']);
  if (!businessStatus) {
    if (truthy(pick(row, ['permanentlyClosed', 'permanently_closed']))) businessStatus = 'CLOSED_PERMANENTLY';
    else if (truthy(pick(row, ['temporarilyClosed', 'temporarily_closed']))) businessStatus = 'CLOSED_TEMPORARILY';
  }
  if (businessStatus) {
    const s = businessStatus.toUpperCase().replace(/\s+/g, '_');
    businessStatus = s === 'OPERATIONAL' || s === 'CLOSED_TEMPORARILY' || s === 'CLOSED_PERMANENTLY' ? s : null;
  }

  const lat = num(pick(row, ['latitude', 'lat', 'location/lat', 'location.lat']));
  const lng = num(pick(row, ['longitude', 'lng', 'lon', 'location/lng', 'location.lng']));

  let website = pick(row, ['site', 'website', 'websiteUri', 'url_website', 'domain']);
  if (website && !/^https?:\/\//i.test(website)) website = /\./.test(website) ? `http://${website}` : null;

  return {
    placeId,
    name: pick(row, ['name', 'title', 'displayName']),
    phone: pick(row, ['phone', 'phone_1', 'phoneUnformatted', 'international_phone', 'phone_number']),
    website,
    rating: num(pick(row, ['rating', 'totalScore', 'stars'])),
    reviews: num(pick(row, ['reviews', 'reviewsCount', 'reviews_count', 'userRatingCount'])),
    businessStatus,
    lat: lat != null && lat >= -90 && lat <= 90 ? lat : null,
    lng: lng != null && lng >= -180 && lng <= 180 ? lng : null,
  };
}
