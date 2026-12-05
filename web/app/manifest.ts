import type { MetadataRoute } from 'next';
import { BASE_PATH, IS_DEMO } from '@/lib/env';

// ডেমো বিল্ডে (output: export) ফাইলটা বিল্ডের সময় একবারই তৈরি হয়
export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: IS_DEMO ? 'ক্লায়েন্ট হান্টার (ডেমো)' : 'ক্লায়েন্ট হান্টার',
    short_name: IS_DEMO ? 'হান্টার ডেমো' : 'হান্টার',
    description: 'Google Maps থেকে ওয়েবসাইট ডিজাইনের ক্লায়েন্ট খোঁজা',
    start_url: `${BASE_PATH}/`,
    scope: `${BASE_PATH}/`,
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f8fafc',
    theme_color: '#4f46e5',
    lang: 'bn',
    icons: [
      { src: `${BASE_PATH}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `${BASE_PATH}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
      { src: `${BASE_PATH}/icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
