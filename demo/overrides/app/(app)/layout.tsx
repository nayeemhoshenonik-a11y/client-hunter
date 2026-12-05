// ডেমো: সার্ভারে লগইন যাচাইয়ের বদলে ব্রাউজারেই চলে (GitHub Pages-এ সার্ভার নেই)

import { BottomNav } from '@/components/BottomNav';
import { DemoShell } from '@/demo/DemoShell';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <DemoShell />
      <div className="pb-nav mx-auto min-h-dvh max-w-xl px-4">{children}</div>
      <BottomNav />
    </>
  );
}
