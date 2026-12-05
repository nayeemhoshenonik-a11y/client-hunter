// বাংলাদেশি ফোন নম্বর: বাংলা সংখ্যা, E.164 ফরম্যাট, WhatsApp ও কল লিংক

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/** "০১৭১২" → "01712" */
export function bnToEnDigits(s: string): string {
  let out = '';
  for (const ch of s) {
    const i = BN_DIGITS.indexOf(ch);
    out += i >= 0 ? String(i) : ch;
  }
  return out;
}

/** "01712" → "০১৭১২" (দেখানোর জন্য) */
export function enToBnDigits(s: string | number): string {
  return String(s).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

/**
 * যেকোনো বাংলাদেশি নম্বরকে শুধু-সংখ্যার আন্তর্জাতিক রূপে আনে (প্লাস ছাড়া)।
 * 017XXXXXXXX → 88017XXXXXXXX, +880 1712-345678 → 8801712345678
 */
export function toE164BD(raw: string): string {
  let d = bnToEnDigits(raw).replace(/\D/g, '');
  if (d.startsWith('00880')) d = d.slice(2);
  if (d.startsWith('880')) return d;
  if (d.startsWith('01')) return '88' + d;
  if (d.startsWith('1') && d.length === 10) return '880' + d;
  if (d.startsWith('0') && d.length >= 9 && d.length <= 11) return '88' + d; // ল্যান্ডলাইন, যেমন 02-9123456
  return d;
}

/** 8801[3-9]XXXXXXXX — বাংলাদেশি মোবাইল (WhatsApp চলে) */
export const isBdMobile = (n: string): boolean => /^8801[3-9]\d{8}$/.test(n);

/** এক ট্যাপে WhatsApp — বার্তা ভরা অবস্থায় খোলে, পাঠাবেন আপনি নিজে */
export function waLink(phone: string, text = ''): string {
  const n = toE164BD(phone);
  const q = text.trim() ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${n}${q}`;
}

export function telHref(phone: string): string {
  const n = toE164BD(phone);
  return n.startsWith('880') ? `tel:+${n}` : `tel:${n}`;
}

/** দেখানোর জন্য: 8801712345678 → +880 1712-345678 */
export function formatBdPhone(phone: string): string {
  const n = toE164BD(phone);
  if (isBdMobile(n)) return `+880 ${n.slice(3, 7)}-${n.slice(7)}`;
  if (n.startsWith('880')) return `+880 ${n.slice(3)}`;
  return phone;
}

/** HTML/টেক্সট থেকে বাংলাদেশি মোবাইল নম্বর খোঁজা (সংখ্যার মাঝখান থেকে ভুল মিল আটকাতে সীমানা দেওয়া) */
export function findBdMobiles(text: string): string[] {
  const t = bnToEnDigits(text);
  const re = /(?<![\d])(?:\+?88[\s-]?)?0?1[3-9](?:[\s-]?\d){8}(?![\d])/g;
  const out = new Set<string>();
  for (const m of t.matchAll(re)) {
    const n = toE164BD(m[0]);
    if (isBdMobile(n)) out.add(n);
  }
  return [...out];
}
