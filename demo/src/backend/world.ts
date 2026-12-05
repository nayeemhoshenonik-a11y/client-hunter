// নমুনা "পৃথিবী": ম্যাপের যেকোনো জায়গায় খুঁজলে বানানো ব্যবসা পাওয়া যায়।
// একই জায়গা ও ক্যাটাগরিতে বারবার খুঁজলে একই ব্যবসা আসে (আসল Google-এর মতো) — তাই "নতুন ০টা" ঠিকঠাক দেখায়।
// সব নাম, নম্বর, ঠিকানা বানানো; সাইটের ঠিকানা .example (যেটা কখনো আসল সাইট হয় না)।

import { CATEGORIES, categoryLabel, type Rect } from '@ch/shared';
import { between, hash32, intBetween, pick, rng, slugify, titleCase } from './util';
import type { DemoPlace, SiteFacts } from './store';

const CELL = 0.004; // প্রায় ৪৫০ মিটার
export const MAX_RESULTS = 40;

const PREFIXES = [
  'Shapla', 'Padma', 'Meghna', 'Jamuna', 'Rupsha', 'Surma', 'Doel', 'Moyna', 'Kotha', 'Ananda',
  'Sonali', 'Rongdhonu', 'Projapoti', 'Nobanno', 'Shotabdi', 'Utsho', 'Barnali', 'Prottoy', 'Sopno', 'Ekota',
  'Nobodoy', 'Shuvechha', 'Aloghor', 'Dhrubo', 'Nilachol', 'Sabuj Bangla', 'Chader Alo', 'Ruposhi', 'Shohag', 'Bondhu',
  'Mayer Doa', 'Bismillah', 'Al-Madina', 'Tasnim', 'Jannat', 'Nur', 'Green Leaf', 'Golden', 'Royal', 'City',
];

const TYPE_WORDS: Record<string, string[]> = {
  restaurant: ['Restaurant', 'Kitchen', 'Bhoj Ghar', 'Food Corner', 'Biriyani House', 'Kabab Ghar', 'Hotel & Restaurant', 'Dining'],
  fast_food_restaurant: ['Fast Food', 'Burger Point', 'Pizza Corner', 'Fried Chicken', 'Snacks Corner'],
  cafe: ['Cafe', 'Coffee House', 'Chai Adda', 'Coffee Lab', 'Tea Garden'],
  bakery: ['Bakery', 'Cake Shop', 'Sweets & Bakery', 'Patisserie'],
  beauty_salon: ['Beauty Parlour', 'Beauty Salon', 'Makeover Studio', 'Bridal Studio'],
  hair_salon: ["Men's Salon", 'Hair Studio', 'Barber Shop', 'Hair Cut Salon'],
  gym: ['Fitness Club', 'Gym', 'Fitness Center'],
  dentist: ['Dental Care', 'Dental Clinic', 'Dental Point'],
  doctor: ['Medical Center', 'Clinic', 'Health Care'],
  medical_lab: ['Diagnostic Center', 'Diagnostic & Consultation', 'Pathology Lab'],
  pharmacy: ['Pharmacy', 'Medicine Corner', 'Drug House'],
  school: ['School', 'Model School', 'High School'],
  preschool: ['Kindergarten', 'Pre-School', 'Kids Academy'],
  real_estate_agency: ['Properties', 'Real Estate', 'Housing Ltd'],
  clothing_store: ['Fashion', 'Boutique', 'Fashion House', 'Collection'],
  jewelry_store: ['Jewellers', 'Jewellery', 'Gold House'],
  furniture_store: ['Furniture', 'Furniture Mart', 'Interiors'],
  electronics_store: ['Electronics', 'Digital World', 'Electronics Mart'],
  cell_phone_store: ['Mobile Shop', 'Telecom', 'Mobile Gallery'],
  hotel: ['Hotel', 'Residential Hotel', 'Inn'],
  travel_agency: ['Tours & Travels', 'Travel Agency', 'Air Travels'],
  wedding_venue: ['Community Center', 'Convention Hall', 'Party Center'],
  event_venue: ['Convention Center', 'Event Hall', 'Banquet'],
};

const DENSITY: Record<string, number> = {
  restaurant: 0.75,
  fast_food_restaurant: 0.55,
  cafe: 0.5,
  bakery: 0.5,
  beauty_salon: 0.55,
  hair_salon: 0.55,
  pharmacy: 0.6,
  clothing_store: 0.6,
  cell_phone_store: 0.5,
};

const AREAS: { bn: string; lat: number; lng: number }[] = [
  { bn: 'মিরপুর ১০', lat: 23.8069, lng: 90.3687 },
  { bn: 'মিরপুর ১', lat: 23.7956, lng: 90.3537 },
  { bn: 'ধানমন্ডি', lat: 23.7461, lng: 90.3742 },
  { bn: 'মোহাম্মদপুর', lat: 23.7662, lng: 90.3589 },
  { bn: 'শ্যামলী', lat: 23.7746, lng: 90.3657 },
  { bn: 'গুলশান', lat: 23.7925, lng: 90.4078 },
  { bn: 'বনানী', lat: 23.7937, lng: 90.4 },
  { bn: 'উত্তরা', lat: 23.8759, lng: 90.3795 },
  { bn: 'বসুন্ধরা', lat: 23.8193, lng: 90.4526 },
  { bn: 'বাড্ডা', lat: 23.7805, lng: 90.4267 },
  { bn: 'রামপুরা', lat: 23.7614, lng: 90.4207 },
  { bn: 'খিলগাঁও', lat: 23.7515, lng: 90.4252 },
  { bn: 'মালিবাগ', lat: 23.7487, lng: 90.4116 },
  { bn: 'মগবাজার', lat: 23.749, lng: 90.4045 },
  { bn: 'ফার্মগেট', lat: 23.7577, lng: 90.3896 },
  { bn: 'মতিঝিল', lat: 23.733, lng: 90.4172 },
  { bn: 'পুরান ঢাকা', lat: 23.7104, lng: 90.4074 },
  { bn: 'যাত্রাবাড়ী', lat: 23.7104, lng: 90.4347 },
];

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const bnNum = (n: number | string) => String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);

export function nearestArea(lat: number, lng: number): string {
  let best = AREAS[0];
  let bestD = Infinity;
  for (const a of AREAS) {
    const d = (a.lat - lat) ** 2 + ((a.lng - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  // প্রায় ১৫ কিমির বেশি দূরে হলে ঢাকার এলাকার নাম নয়
  return Math.sqrt(bestD) * 111 > 15 ? 'নিকটবর্তী এলাকা' : best.bn;
}

function typeKey(includedType: string | null, query: string): string {
  return includedType ?? `q-${slugify(query).slice(0, 24) || 'custom'}`;
}

function typeWordsFor(includedType: string | null, query: string): string[] {
  if (includedType && TYPE_WORDS[includedType]) return TYPE_WORDS[includedType];
  const c = CATEGORIES.find((x) => x.type === includedType);
  return [titleCase(c?.query ?? query.trim().slice(0, 40) ?? 'Shop')];
}

function mobile(r: () => number): string {
  return `8801${pick(r, ['3', '4', '5', '6', '7', '8', '9'])}${String(intBetween(r, 0, 99_999_999)).padStart(8, '0')}`;
}

const cellCode = (n: number) => (n < 0 ? `m${-n}` : String(n));

/** একটা place_id থেকে পুরো নমুনা ব্যবসা — একই আইডিতে সবসময় একই ফল */
export function makePlace(placeId: string, opts: { lat: number; lng: number; includedType: string | null; query: string; newBusiness?: boolean }): DemoPlace {
  const r = rng(placeId);
  const words = typeWordsFor(opts.includedType, opts.query);
  const chain = !opts.newBusiness && r() < 0.04;
  const closed = !opts.newBusiness && r() < 0.025;
  let name = `${pick(r, PREFIXES)} ${pick(r, words)}`;
  if (chain) name += ` - Branch ${intBetween(r, 2, 14)}`;
  const area = nearestArea(opts.lat, opts.lng);
  const house = intBetween(r, 1, 120);
  const road = intBetween(r, 1, 27);
  const address = area === 'নিকটবর্তী এলাকা' ? `বাড়ি ${bnNum(house)}, রোড ${bnNum(road)}` : `বাড়ি ${bnNum(house)}, রোড ${bnNum(road)}, ${area}, ঢাকা`;

  const hasRating = opts.newBusiness ? r() < 0.4 : r() < 0.78;
  const reviews = hasRating ? (opts.newBusiness ? intBetween(r, 1, 9) : Math.max(1, Math.floor(Math.exp(between(r, 1.5, 7))))) : null;
  const rating = hasRating ? Math.round(between(r, opts.newBusiness ? 4.3 : 3.5, 5.0) * 10) / 10 : null;

  const phoneRoll = r();
  const phone = phoneRoll < 0.72 ? mobile(r) : phoneRoll < 0.86 ? `8802${String(intBetween(r, 0, 99_999_999)).padStart(8, '0')}` : null;

  const slug = `${slugify(name)}-${(hash32(placeId) % 9000) + 1000}`;
  const site = makeSite(r, slug, opts.includedType, opts.newBusiness ?? false);

  return {
    place_id: placeId,
    name,
    type: opts.includedType,
    categoryText: categoryLabel(opts.includedType ?? opts.query) || titleCase(opts.query),
    address,
    shortAddress: area === 'নিকটবর্তী এলাকা' ? `রোড ${bnNum(road)}` : `${area}, ঢাকা`,
    lat: opts.lat,
    lng: opts.lng,
    phone,
    website: site.status === 'none' ? null : site.final_url,
    rating,
    reviews,
    businessStatus: closed ? 'CLOSED_PERMANENTLY' : 'OPERATIONAL',
    chain,
    site,
  };
}

function makeSite(r: () => number, slug: string, type: string | null, newBusiness: boolean): SiteFacts {
  const base: SiteFacts = {
    status: 'none',
    final_url: null,
    host: null,
    has_ssl: null,
    mobile_score: null,
    copyright_year: null,
    has_online_order: null,
    has_booking: null,
    social: [],
    emails: [],
    phones: [],
    whatsapp: [],
  };
  const roll = r();
  const food = ['restaurant', 'fast_food_restaurant', 'cafe', 'bakery'].includes(type ?? '');
  const booking = ['beauty_salon', 'hair_salon', 'spa', 'dentist', 'doctor', 'medical_lab', 'gym', 'hotel'].includes(type ?? '');
  if (newBusiness ? roll < 0.6 : roll < 0.32) return base;
  if (newBusiness ? roll < 0.95 : roll < 0.57) {
    const fb = `https://www.facebook.com/${slug}`;
    return { ...base, status: 'social_only', final_url: fb, social: [fb] };
  }
  if (roll < 0.65) {
    const host = `${slug}.example`;
    return { ...base, status: 'broken', final_url: `http://${host}/`, host };
  }
  if (roll < 0.68) {
    const host = `www.${slug}.example`;
    return { ...base, status: 'unknown', final_url: `https://${host}/`, host };
  }
  const ssl = r() < 0.62;
  const host = `www.${slug}.example`;
  const year = ssl ? intBetween(r, 2019, 2026) : intBetween(r, 2014, 2023);
  const site: SiteFacts = {
    ...base,
    status: 'ok',
    final_url: `${ssl ? 'https' : 'http'}://${host}/`,
    host,
    has_ssl: ssl,
    mobile_score: intBetween(r, ssl ? 35 : 15, ssl ? 97 : 70),
    copyright_year: r() < 0.85 ? year : null,
    has_online_order: food ? r() < 0.3 : null,
    has_booking: booking ? r() < 0.3 : null,
    social: r() < 0.7 ? [`https://www.facebook.com/${slug}`] : [],
    emails: r() < 0.6 ? [`info@${host.replace(/^www\./, '')}`] : [],
  };
  if (r() < 0.5) {
    const m = mobile(r);
    site.phones = [m];
    if (r() < 0.6) site.whatsapp = [m];
  }
  return site;
}

/** একটা এলাকার ভেতরের নমুনা ব্যবসা (সর্বোচ্চ ৪০টা, আসল খোঁজার মতো) */
export function placesInRect(rect: Rect, includedType: string | null, query: string): DemoPlace[] {
  const key = typeKey(includedType, query);
  const density = DENSITY[includedType ?? ''] ?? 0.35;
  const x0 = Math.floor(rect.low.longitude / CELL);
  const x1 = Math.floor(rect.high.longitude / CELL);
  const y0 = Math.floor(rect.low.latitude / CELL);
  const y1 = Math.floor(rect.high.latitude / CELL);
  const out: { p: DemoPlace; order: number }[] = [];
  // খুব বড় এলাকায় ঘর গোনা সীমিত (ফোনে ধীর না হয়)
  const stepX = Math.max(1, Math.ceil((x1 - x0 + 1) / 60));
  const stepY = Math.max(1, Math.ceil((y1 - y0 + 1) / 60));
  for (let x = x0; x <= x1; x += stepX) {
    for (let y = y0; y <= y1; y += stepY) {
      const cellId = `${key}_${cellCode(x)}_${cellCode(y)}`;
      const r = rng(cellId);
      let n = 0;
      if (r() < density) n++;
      if (r() < density * 0.35) n++;
      for (let k = 0; k < n; k++) {
        const lat = (y + 0.1 + r() * 0.8) * CELL;
        const lng = (x + 0.1 + r() * 0.8) * CELL;
        if (lat < rect.low.latitude || lat > rect.high.latitude || lng < rect.low.longitude || lng > rect.high.longitude) continue;
        const placeId = `DemoP_${cellId}_${k}`.replace(/[^A-Za-z0-9_-]/g, '');
        out.push({ p: makePlace(placeId, { lat, lng, includedType, query }), order: hash32(placeId) });
      }
    }
  }
  // Google-এর মতো: কেন্দ্রের কাছের আর জনপ্রিয়গুলো আগে
  const cLat = (rect.low.latitude + rect.high.latitude) / 2;
  const cLng = (rect.low.longitude + rect.high.longitude) / 2;
  out.sort((a, b) => {
    const da = (a.p.lat - cLat) ** 2 + (a.p.lng - cLng) ** 2;
    const db = (b.p.lat - cLat) ** 2 + (b.p.lng - cLng) ** 2;
    return da - db || a.order - b.order;
  });
  return out.slice(0, MAX_RESULTS).map((x) => x.p);
}

/** সাপ্তাহিক স্ক্যানে "নতুন খোলা" ব্যবসা */
export function newBusinessInRect(rect: Rect, includedType: string | null, query: string, seed: string): DemoPlace {
  const r = rng(seed);
  const lat = between(r, rect.low.latitude, rect.high.latitude);
  const lng = between(r, rect.low.longitude, rect.high.longitude);
  const placeId = `DemoN_${seed}`.replace(/[^A-Za-z0-9_-]/g, '');
  return makePlace(placeId, { lat, lng, includedType, query, newBusiness: true });
}

/** CSV থেকে আসা ব্যবসা: যা জানা আছে তা নিয়ে, বাকিটা বানানো */
export function placeFromCsv(
  placeId: string,
  csv: { name: string | null; phone: string | null; website: string | null; rating: number | null; reviews: number | null; businessStatus: string | null; lat: number | null; lng: number | null } | null,
  category: string | null,
): DemoPlace {
  const r = rng(`csv-${placeId}`);
  const lat = csv?.lat ?? between(r, 23.74, 23.82);
  const lng = csv?.lng ?? between(r, 90.35, 90.43);
  const p = makePlace(placeId, { lat, lng, includedType: category, query: category ?? 'business' });
  if (!csv) return p;
  const website = csv.website;
  let site = p.site;
  if (csv.website !== undefined) {
    if (!website) site = { ...p.site, status: 'none', final_url: null, host: null, has_ssl: null, mobile_score: null, copyright_year: null, social: [], emails: [], phones: [], whatsapp: [] };
    else if (/facebook\.com|fb\.com|instagram\.com/i.test(website)) site = { ...p.site, status: 'social_only', final_url: website, host: null, social: [website], emails: [], phones: [], whatsapp: [] };
    else if (p.site.status === 'none' || p.site.status === 'social_only') site = { ...makeSite(() => 0.9, slugify(csv.name ?? placeId), category, false), final_url: website, host: hostOf(website) };
    else site = { ...p.site, final_url: website, host: hostOf(website) };
  }
  return {
    ...p,
    name: csv.name ?? p.name,
    phone: csv.phone ? normalizeBd(csv.phone) : p.phone,
    website: website ?? p.website,
    rating: csv.rating ?? p.rating,
    reviews: csv.reviews ?? p.reviews,
    businessStatus: (csv.businessStatus as DemoPlace['businessStatus']) ?? p.businessStatus,
    chain: false,
    site,
  };
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function normalizeBd(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00880')) d = d.slice(2);
  if (d.startsWith('880')) return d;
  if (d.startsWith('01')) return `88${d}`;
  return d;
}
