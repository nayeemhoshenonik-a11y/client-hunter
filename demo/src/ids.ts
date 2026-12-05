// ডেমোর লিড আইডি — GitHub Pages-এ প্রতিটি লিড পাতা আগে থেকে বানিয়ে রাখতে হয় (static export),
// তাই আইডিগুলো নির্দিষ্ট একটা তালিকা থেকে আসে। তালিকা শেষ হলে "ডেমো রিসেট" করতে হয়।

export const DEMO_LEAD_LIMIT = 400;

export function demoLeadId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export const DEMO_LEAD_IDS: string[] = Array.from({ length: DEMO_LEAD_LIMIT }, (_, i) => demoLeadId(i + 1));
