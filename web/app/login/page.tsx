'use client';

import { useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BASE_PATH, IS_DEMO, missingPublicEnv } from '@/lib/env';
import { Button, ErrorBox } from '@/components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = missingPublicEnv();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setLoading(false);
      setError(/invalid/i.test(error.message) ? 'ইমেইল বা পাসওয়ার্ড ভুল' : error.message);
      return;
    }
    const next = new URLSearchParams(window.location.search).get('next');
    // নিরাপত্তা: শুধু নিজের সাইটের পাতায় ফেরা
    window.location.assign(BASE_PATH + (next && next.startsWith('/') && !next.startsWith('//') ? next : '/'));
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <div className="text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${BASE_PATH}/icons/icon-192.png`} alt="" width={72} height={72} className="mx-auto mb-3 rounded-2xl" />
        <h1 className="text-2xl font-bold">ক্লায়েন্ট হান্টার</h1>
        <p className="mt-1 text-sm text-slate-500">ওয়েবসাইট ডিজাইনের ক্লায়েন্ট খোঁজার অ্যাপ</p>
      </div>
      {missing.length > 0 && (
        <ErrorBox>
          সেটআপ বাকি: হোস্টিংয়ে এই Environment Variables দিন — {missing.join(', ')}। তারপর আবার ডিপ্লয় করুন।
        </ErrorBox>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email">ইমেইল</label>
          <input id="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="password">পাসওয়ার্ড</label>
          <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && <ErrorBox>{error}</ErrorBox>}
        <Button type="submit" size="lg" loading={loading} disabled={missing.length > 0}>
          লগইন
        </Button>
      </form>
      <p className="text-center text-xs text-slate-400">
        {IS_DEMO ? 'ডেমো: যেকোনো ইমেইল ও পাসওয়ার্ড দিয়ে ঢোকা যায়।' : 'শুধু মালিকের জন্য। নতুন অ্যাকাউন্ট খোলা বন্ধ।'}
      </p>
    </main>
  );
}
