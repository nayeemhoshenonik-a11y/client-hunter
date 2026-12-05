import { LeadScreen } from '@/components/lead/LeadScreen';

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeadScreen id={id} />;
}
