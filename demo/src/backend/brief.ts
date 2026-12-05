// ডেমোর "AI ব্রিফ" — আসল অ্যাপে Claude লেখে; এখানে লিডের তথ্য থেকে ছক মেনে বানানো, যাতে দেখতে কেমন হয় বোঝা যায়।
// নিয়ম আসল প্রম্পটের মতোই: যা তথ্যে নেই তা বানানো হয় না (রেটিং/রিভিউ না থাকলে বলা হয় না)।

import type { Brief } from '@ch/shared';
import { categoryLabel } from '@ch/shared';
import type { DemoPlace, Row } from './store';

const BN = '০১২৩৪৫৬৭৮৯';
const bn = (v: number | string) => String(v).replace(/\d/g, (d) => BN[Number(d)]);

type Kind = 'food' | 'beauty' | 'health' | 'shop' | 'service';

function kindOf(type: string | null): Kind {
  if (['restaurant', 'fast_food_restaurant', 'cafe', 'bakery'].includes(type ?? '')) return 'food';
  if (['beauty_salon', 'hair_salon', 'spa', 'gym'].includes(type ?? '')) return 'beauty';
  if (['dentist', 'doctor', 'medical_lab', 'pharmacy', 'veterinary_care'].includes(type ?? '')) return 'health';
  if (/store|shop|florist|jewel/.test(type ?? '')) return 'shop';
  return 'service';
}

const PACKAGE: Record<Kind, string> = {
  food: 'মেনু + অনলাইন অর্ডার + Google লোকেশন সহ এক পাতার সাইট',
  beauty: 'সার্ভিস ও দামের তালিকা + অনলাইন বুকিং + কাজের ছবি',
  health: 'ডাক্তার/সেবার তালিকা + সিরিয়াল বুকিং + রিপোর্ট ডাউনলোড',
  shop: 'পণ্যের ক্যাটালগ + WhatsApp অর্ডার বাটন',
  service: 'পরিচিতি, সেবা ও যোগাযোগের প্রফেশনাল সাইট',
};

const NEED: Record<Kind, string> = {
  food: 'গ্রাহক মেনু দেখে সরাসরি অর্ডার দিতে পারতেন',
  beauty: 'গ্রাহক দাম দেখে নিজেই সময় বুক করতে পারতেন',
  health: 'রোগী সময় ও সেবা দেখে আগে থেকে সিরিয়াল নিতে পারতেন',
  shop: 'গ্রাহক পণ্য দেখে WhatsApp-এ অর্ডার দিতে পারতেন',
  service: 'নতুন গ্রাহক Google-এ খুঁজে আপনাদের ওপর ভরসা করতে পারতেন',
};

export type BriefInput = {
  place: DemoPlace;
  lead: Row;
  audit: Row | null;
  ownerName: string;
  portfolio: string;
};

export function makeBrief(x: BriefInput, variant = 0): Brief {
  const { place: p, lead, audit } = x;
  const kind = kindOf(p.type);
  const cat = categoryLabel(lead.category ?? p.type) || p.categoryText;
  const area = lead.area_label || p.shortAddress.replace(/, ঢাকা$/, '');
  const status = (audit?.site_status ?? 'none') as string;
  const reviewsStrong = (p.rating ?? 0) >= 4 && (p.reviews ?? 0) >= 50;
  const ratingText = p.rating != null && p.reviews != null ? `${bn(p.rating.toFixed(1))} রেটিং, ${bn(p.reviews)}টা রিভিউ` : null;
  const me = x.ownerName.trim() ? `আমি ${x.ownerName.trim()}` : 'আমি একজন ওয়েব ডিজাইনার';
  const link = x.portfolio.trim();

  const weaknesses: Brief['weaknesses'] = [];
  if (status === 'none') weaknesses.push({ point: 'নিজের কোনো ওয়েবসাইট নেই', evidence: 'Google প্রোফাইলে ওয়েবসাইটের ঘর ফাঁকা', impact: `Google-এ খুঁজে পাওয়া গ্রাহক আর কিছু জানতে পারেন না — ${NEED[kind]}` });
  if (status === 'social_only') weaknesses.push({ point: 'শুধু Facebook পেজ, নিজের সাইট নেই', evidence: `ওয়েবসাইটের জায়গায় Facebook লিংক (${audit?.final_url ?? ''})`, impact: 'Facebook ছাড়া যারা আছেন, তারা তথ্য খুঁজে পান না; Google-এ র‍্যাংকও কম' });
  if (status === 'broken') weaknesses.push({ point: 'ওয়েবসাইট খোলে না', evidence: `${audit?.final_url ?? 'সাইট'} খুলতে গেলে ভুল দেখায়`, impact: 'গ্রাহক লিংকে ঢুকে খালি হাতে ফিরে যান — বিশ্বাস কমে' });
  if (status === 'ok') {
    if (audit?.has_ssl === false) weaknesses.push({ point: 'সাইটে SSL নেই', evidence: 'ঠিকানা http দিয়ে শুরু', impact: 'ব্রাউজার "Not secure" দেখায়, অনেকে সাইট ছেড়ে চলে যান' });
    if (audit?.mobile_score != null && audit.mobile_score < 50) weaknesses.push({ point: 'মোবাইলে সাইট ধীর', evidence: `PageSpeed মোবাইল স্কোর ${bn(audit.mobile_score)}/১০০`, impact: 'বেশিরভাগ গ্রাহক ফোনে দেখেন — ধীর সাইটে অপেক্ষা করেন না' });
    if (audit?.copyright_year && audit.copyright_year < new Date().getFullYear() - 3) weaknesses.push({ point: 'সাইট অনেকদিন হালনাগাদ হয়নি', evidence: `পাতার নিচে কপিরাইট ${bn(audit.copyright_year)}`, impact: 'পুরনো তথ্য দেখে গ্রাহক দ্বিধায় পড়েন' });
    if (kind === 'food' && audit?.has_online_order === false) weaknesses.push({ point: 'অনলাইন অর্ডারের ব্যবস্থা নেই', evidence: 'সাইটে অর্ডারের বাটন/পাতা পাওয়া যায়নি', impact: 'ফোনে অর্ডারের ভিড়ে অর্ডার হারায়' });
    if ((kind === 'beauty' || kind === 'health') && audit?.has_booking === false) weaknesses.push({ point: 'অনলাইন বুকিং নেই', evidence: 'সাইটে বুকিংয়ের ব্যবস্থা পাওয়া যায়নি', impact: 'সময় নিতে ফোন করতেই হয় — ব্যস্ত সময়ে গ্রাহক হারায়' });
  }
  if (!weaknesses.length) weaknesses.push({ point: 'সাইট আছে, তবে উন্নতির জায়গা আছে', evidence: 'বড় কোনো সমস্যা ধরা পড়েনি', impact: 'নতুন ডিজাইন ও দ্রুততায় আরও গ্রাহক ধরা যায়' });

  const praise = reviewsStrong && ratingText ? `Google-এ আপনাদের ${ratingText} দেখলাম — দারুণ!` : ratingText ? `Google-এ আপনাদের প্রোফাইল দেখলাম (${ratingText})।` : 'Google-এ আপনাদের ব্যবসাটা দেখলাম।';
  const problem =
    status === 'none'
      ? 'কিন্তু কোনো ওয়েবসাইট নেই'
      : status === 'social_only'
        ? 'কিন্তু শুধু Facebook পেজ আছে, নিজের সাইট নেই'
        : status === 'broken'
          ? 'কিন্তু আপনাদের ওয়েবসাইটটা খুলছে না'
          : 'আপনাদের সাইটে কয়েকটা ছোট সমস্যা চোখে পড়ল';

  const waVariants = [
    `আসসালামু আলাইকুম! ${praise} ${problem}। ${NEED[kind]} — এমন একটা সাইট বানিয়ে দিতে পারি।${link ? ` আমার কাজ: ${link}` : ''} আগ্রহ থাকলে একটা নমুনা পাঠাই?`,
    `আসসালামু আলাইকুম, ${me}, ওয়েবসাইট বানাই। ${area}-এ আপনাদের ${cat} দেখে লিখছি — ${problem}। ছোট একটা সাইট হলে ${NEED[kind]}।${link ? ` কিছু কাজ: ${link}` : ''} ২ মিনিট কথা বলা যাবে?`,
    `আসসালামু আলাইকুম! ${praise} একটা ছোট পরামর্শ: ${weaknesses[0].point}। এটা ঠিক করলে ${NEED[kind]}। চাইলে বিনা খরচে একটা ডেমো পাতা বানিয়ে দেখাতে পারি।${link ? ` (${link})` : ''}`,
  ];

  const confidence: Brief['confidence'] = (lead.score ?? 0) >= 50 ? 'high' : (lead.score ?? 0) >= 30 ? 'medium' : 'low';
  return {
    summary: `${area}-এর ${cat}${ratingText ? ` — ${ratingText}` : ''}; ${problem.replace(/^কিন্তু /, '')}।`,
    weaknesses: weaknesses.slice(0, 4),
    talking_points: [
      NEED[kind].replace(/^গ্রাহক/, 'গ্রাহক যেন'),
      reviewsStrong ? 'ভালো রিভিউগুলো সাইটে দেখিয়ে আরও বিশ্বাস' : 'Google-এ খুঁজলে সবার আগে নিজের সাইট',
      kind === 'food' ? 'Foodpanda-র কমিশন ছাড়া নিজের অর্ডার' : 'WhatsApp-এ এক ট্যাপে যোগাযোগ',
    ],
    opening_line_call: `আসসালামু আলাইকুম, ${me}, ওয়েবসাইট বানাই। ${praise} ${problem} — এ নিয়ে দুই মিনিট কথা বলা যাবে?`,
    whatsapp_message: waVariants[variant % waVariants.length],
    objections: [
      { objection: 'Facebook পেজ তো আছে', answer: 'পেজ থাকুক — সাইট পেজের সঙ্গে কাজ করবে, আর Google-এ খুঁজলে সাইট আগে আসে' },
      { objection: 'এখন বাজেট নেই', answer: 'ছোট থেকে শুরু করা যায় — এক পাতার সাইট, পরে বাড়ানো যাবে' },
      { objection: 'পরে দেখব', answer: 'ঠিক আছে — একটা নমুনা পাঠিয়ে রাখি, সময় করে দেখবেন' },
    ],
    suggested_package: PACKAGE[kind],
    next_step: status === 'none' || status === 'social_only' ? 'WhatsApp-এ নমুনা ডিজাইন পাঠানো' : 'সমস্যাগুলোর স্ক্রিনশট পাঠিয়ে ছোট মিটিং',
    confidence,
  };
}
