'use client';

import { useEffect } from 'react';

/** ফোনে "Add to Home Screen" করে অ্যাপের মতো চালানোর জন্য সার্ভিস ওয়ার্কার (শুধু প্রোডাকশনে) */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
  }, []);
  return null;
}
