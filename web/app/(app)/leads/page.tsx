import { Suspense } from 'react';
import { LeadsScreen } from '@/components/LeadsScreen';
import { Loading } from '@/components/ui';

export default function LeadsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LeadsScreen />
    </Suspense>
  );
}
