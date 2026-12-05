import type { Metadata, Viewport } from 'next';
import '@fontsource/noto-sans-bengali/400.css';
import '@fontsource/noto-sans-bengali/600.css';
import '@fontsource/noto-sans-bengali/700.css';
import './globals.css';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { ToastProvider } from '@/components/Toast';
import { BASE_PATH } from '@/lib/env';

export const metadata: Metadata = {
  title: 'ক্লায়েন্ট হান্টার',
  description: 'Google Maps থেকে ওয়েবসাইট ডিজাইনের ক্লায়েন্ট খোঁজা',
  applicationName: 'ক্লায়েন্ট হান্টার',
  appleWebApp: { capable: true, title: 'ক্লায়েন্ট হান্টার', statusBarStyle: 'default' },
  icons: {
    icon: [
      { url: `${BASE_PATH}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { url: `${BASE_PATH}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: `${BASE_PATH}/icons/apple-touch-icon.png`, sizes: '180x180' }],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#4f46e5',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="bn">
      <body>
        <ToastProvider>{children}</ToastProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
