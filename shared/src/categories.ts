// খোঁজার ক্যাটাগরি — সবগুলো Google Place Types Table A-তে আছে (includedType হিসেবে চলে)

export type Category = { type: string; query: string; bn: string };

export const CATEGORIES: Category[] = [
  { type: 'restaurant', query: 'restaurant', bn: 'রেস্টুরেন্ট' },
  { type: 'fast_food_restaurant', query: 'fast food', bn: 'ফাস্ট ফুড' },
  { type: 'cafe', query: 'cafe', bn: 'ক্যাফে' },
  { type: 'bakery', query: 'bakery', bn: 'বেকারি / কেক শপ' },
  { type: 'beauty_salon', query: 'beauty salon', bn: 'বিউটি পার্লার' },
  { type: 'hair_salon', query: 'hair salon', bn: 'সেলুন' },
  { type: 'spa', query: 'spa', bn: 'স্পা' },
  { type: 'gym', query: 'gym', bn: 'জিম / ফিটনেস' },
  { type: 'dentist', query: 'dentist', bn: 'ডেন্টিস্ট' },
  { type: 'doctor', query: 'doctor clinic', bn: 'ডাক্তার / ক্লিনিক' },
  { type: 'medical_lab', query: 'diagnostic center', bn: 'ডায়াগনস্টিক সেন্টার' },
  { type: 'pharmacy', query: 'pharmacy', bn: 'ফার্মেসি' },
  { type: 'veterinary_care', query: 'veterinary', bn: 'পশু চিকিৎসা' },
  { type: 'school', query: 'school', bn: 'স্কুল' },
  { type: 'preschool', query: 'preschool', bn: 'প্রি-স্কুল / কিন্ডারগার্টেন' },
  { type: 'real_estate_agency', query: 'real estate agency', bn: 'রিয়েল এস্টেট' },
  { type: 'clothing_store', query: 'clothing store', bn: 'পোশাকের দোকান' },
  { type: 'shoe_store', query: 'shoe store', bn: 'জুতার দোকান' },
  { type: 'jewelry_store', query: 'jewelry store', bn: 'জুয়েলারি' },
  { type: 'furniture_store', query: 'furniture store', bn: 'ফার্নিচার' },
  { type: 'electronics_store', query: 'electronics store', bn: 'ইলেকট্রনিক্স' },
  { type: 'cell_phone_store', query: 'mobile phone shop', bn: 'মোবাইল ফোনের দোকান' },
  { type: 'gift_shop', query: 'gift shop', bn: 'গিফট শপ' },
  { type: 'florist', query: 'florist', bn: 'ফুলের দোকান' },
  { type: 'car_repair', query: 'car repair', bn: 'গাড়ি মেরামত' },
  { type: 'car_dealer', query: 'car dealer', bn: 'গাড়ির শোরুম' },
  { type: 'lawyer', query: 'lawyer', bn: 'আইনজীবী' },
  { type: 'accounting', query: 'accounting firm', bn: 'অ্যাকাউন্টিং ফার্ম' },
  { type: 'insurance_agency', query: 'insurance agency', bn: 'ইনস্যুরেন্স' },
  { type: 'hotel', query: 'hotel', bn: 'হোটেল' },
  { type: 'travel_agency', query: 'travel agency', bn: 'ট্রাভেল এজেন্সি' },
  { type: 'event_venue', query: 'event venue', bn: 'ইভেন্ট ভেন্যু' },
  { type: 'wedding_venue', query: 'wedding venue', bn: 'কমিউনিটি সেন্টার / বিয়ের ভেন্যু' },
];

export const CATEGORY_TYPES = new Set(CATEGORIES.map((c) => c.type));

export function categoryLabel(typeOrQuery: string | null | undefined): string {
  if (!typeOrQuery) return '';
  const c = CATEGORIES.find((x) => x.type === typeOrQuery || x.query === typeOrQuery);
  return c ? c.bn : typeOrQuery;
}

/** ব্যাসার্ধের বিকল্প (কিমি) */
export const RADIUS_OPTIONS = [1, 2, 5] as const;

/** খুব বড় এলাকা এক খোঁজে নয় (প্রায় ২০×২০ কিমি পর্যন্ত) */
export const MAX_SEARCH_AREA_KM2 = 450;
