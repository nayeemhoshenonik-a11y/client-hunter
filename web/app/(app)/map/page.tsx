import { Suspense } from 'react';
import { MapScreen } from '@/components/map/MapScreen';
import { Loading } from '@/components/ui';

export default function MapPage() {
  return (
    <Suspense fallback={<Loading />}>
      <MapScreen />
    </Suspense>
  );
}
