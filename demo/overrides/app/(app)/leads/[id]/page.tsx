// ডেমো: GitHub Pages-এ প্রতিটি লিড পাতা আগে থেকে বানাতে হয়, তাই নির্দিষ্ট আইডির তালিকা

import { LeadScreen } from '@/components/lead/LeadScreen';
import { DEMO_LEAD_IDS } from '@/demo/ids';

export const dynamicParams = false;

export function generateStaticParams() {
  return DEMO_LEAD_IDS.map((id) => ({ id }));
}

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeadScreen id={id} />;
}
