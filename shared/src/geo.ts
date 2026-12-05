// ম্যাপের বিন্দু ও আয়তক্ষেত্রের হিসাব (Places API-র locationRestriction শুধু আয়তক্ষেত্র নেয়)

export type LatLng = { latitude: number; longitude: number };
export type Rect = { low: LatLng; high: LatLng };

const KM_PER_DEG_LAT = 111.32;

/** ট্যাপ করা বিন্দুর চারপাশে km ব্যাসার্ধের বর্গ (বাহু = 2 × km) */
export function boxAround(lat: number, lng: number, km: number): Rect {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(km) || km <= 0) {
    throw new Error('boxAround: invalid input');
  }
  const dLat = km / KM_PER_DEG_LAT;
  const cos = Math.cos((lat * Math.PI) / 180);
  const dLng = km / (KM_PER_DEG_LAT * Math.max(cos, 0.01));
  return {
    low: { latitude: clampLat(lat - dLat), longitude: lng - dLng },
    high: { latitude: clampLat(lat + dLat), longitude: lng + dLng },
  };
}

/** একটা আয়তক্ষেত্রকে চার ভাগ (SW, SE, NW, NE) */
export function splitRect(rect: Rect): [Rect, Rect, Rect, Rect] {
  const midLat = (rect.low.latitude + rect.high.latitude) / 2;
  const midLng = (rect.low.longitude + rect.high.longitude) / 2;
  return [
    { low: rect.low, high: { latitude: midLat, longitude: midLng } },
    { low: { latitude: rect.low.latitude, longitude: midLng }, high: { latitude: midLat, longitude: rect.high.longitude } },
    { low: { latitude: midLat, longitude: rect.low.longitude }, high: { latitude: rect.high.latitude, longitude: midLng } },
    { low: { latitude: midLat, longitude: midLng }, high: rect.high },
  ];
}

export function isValidRect(rect: Rect): boolean {
  const { low, high } = rect;
  return (
    [low.latitude, low.longitude, high.latitude, high.longitude].every(Number.isFinite) &&
    low.latitude >= -90 &&
    high.latitude <= 90 &&
    low.latitude < high.latitude &&
    low.longitude < high.longitude &&
    low.longitude >= -180 &&
    high.longitude <= 180
  );
}

/** আয়তক্ষেত্রের আনুমানিক ক্ষেত্রফল (বর্গ কিমি) — খুব বড় এলাকা আটকাতে */
export function rectAreaKm2(rect: Rect): number {
  const midLat = (rect.low.latitude + rect.high.latitude) / 2;
  const h = (rect.high.latitude - rect.low.latitude) * KM_PER_DEG_LAT;
  const w = (rect.high.longitude - rect.low.longitude) * KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180);
  return Math.abs(h * w);
}

export function rectContains(rect: Rect, lat: number, lng: number): boolean {
  return lat >= rect.low.latitude && lat <= rect.high.latitude && lng >= rect.low.longitude && lng <= rect.high.longitude;
}

export function rectFromRow(row: { low_lat: number; low_lng: number; high_lat: number; high_lng: number }): Rect {
  return {
    low: { latitude: Number(row.low_lat), longitude: Number(row.low_lng) },
    high: { latitude: Number(row.high_lat), longitude: Number(row.high_lng) },
  };
}

function clampLat(v: number): number {
  return Math.max(-89.9999, Math.min(89.9999, v));
}
