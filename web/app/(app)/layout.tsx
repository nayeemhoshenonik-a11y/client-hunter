import { redirect } from 'next/navigation';
import { BottomNav } from '@/components/BottomNav';
import { supabaseServer } from '@/lib/supabase/server';
import { missingPublicEnv } from '@/lib/env';
import { SignOutButton } from '@/components/SignOutButton';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (missingPublicEnv().length) redirect('/login');
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login');
  const { data: isOwner } = await supabase.rpc('is_owner');
  if (isOwner !== true) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-xl font-bold">অনুমতি নেই</h1>
        <p className="text-slate-600">
          এই অ্যাকাউন্ট অ্যাপের মালিক হিসেবে যুক্ত নয়। Supabase-এ প্রথম যে ব্যবহারকারী তৈরি হয় সে-ই মালিক। README-র &quot;মালিক ঠিক করা&quot; অংশ দেখুন।
        </p>
        <SignOutButton />
      </main>
    );
  }
  return (
    <>
      <div className="pb-nav mx-auto min-h-dvh max-w-xl px-4">{children}</div>
      <BottomNav />
    </>
  );
}
