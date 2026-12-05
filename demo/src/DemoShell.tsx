'use client';

// ডেমোর উপরের হলুদ ফিতা, প্রথমবারের পরিচিতি, আর বাইরের লিংক আটকানো
// (নমুনা নম্বরে যেন ভুল করে কাউকে কল/WhatsApp না যায়)।

import { useEffect, useState } from 'react';
import { installDemoBackend, resetDemo } from './backend';

const WELCOME_KEY = 'client-hunter-demo:welcomed';
const BAR = 'calc(1.75rem + env(safe-area-inset-top))';

type Notice = { title: string; lines: string[] };

function describe(u: URL): Notice {
  if (u.protocol === 'tel:') return { title: 'এখানে কল যেত', lines: [`নম্বর: ${decodeURIComponent(u.pathname)}`, 'ডেমোর নম্বরগুলো বানানো, তাই কল করা হচ্ছে না।'] };
  if (u.protocol === 'mailto:') {
    const p = new URLSearchParams(u.search);
    return { title: 'ইমেইলের খসড়া খুলত', lines: [`প্রাপক: ${decodeURIComponent(u.pathname)}`, `বিষয়: ${p.get('subject') ?? ''}`, (p.get('body') ?? '').slice(0, 400)] };
  }
  if (/(^|\.)wa\.me$|whatsapp\.com$/.test(u.hostname)) {
    const n = u.pathname.replace(/\D/g, '');
    return { title: 'WhatsApp খুলত, বার্তা ভরা অবস্থায়', lines: [`নম্বর: +${n}`, u.searchParams.get('text') ?? '', 'আসল অ্যাপে পাঠানোর আগে বার্তাটা আপনি দেখে নেন — পাঠান আপনি নিজে।'] };
  }
  return { title: 'বাইরের লিংক', lines: [u.href, 'ডেমোতে ব্যবসার সাইট, Facebook আর Google Maps-এর ঠিকানা বানানো, তাই খোলা হচ্ছে না।'] };
}

export function DemoShell() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    installDemoBackend();
    let seen = true;
    try {
      seen = Boolean(localStorage.getItem(WELCOME_KEY));
    } catch {
      /* ব্যক্তিগত মোডে localStorage না থাকলেও চলে */
    }
    if (!seen) {
      const t = setTimeout(() => setWelcome(true), 0);
      return () => clearTimeout(t);
    }
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      let u: URL;
      try {
        u = new URL(a.getAttribute('href') ?? '', location.href);
      } catch {
        return;
      }
      if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.origin === location.origin || /(^|\.)openstreetmap\.org$/.test(u.hostname))) return;
      e.preventDefault();
      setNotice(describe(u));
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  function closeWelcome() {
    try {
      localStorage.setItem(WELCOME_KEY, '1');
    } catch {
      /* কিছু করার নেই */
    }
    setWelcome(false);
  }

  return (
    <>
      <style>{`
        body { padding-top: ${BAR}; }
        .fixed.inset-x-0.top-0 { top: ${BAR} !important; }
        .demo-marker { background: none; border: none; }
      `}</style>
      <div
        role="status"
        style={{ height: BAR, paddingTop: 'env(safe-area-inset-top)' }}
        className="fixed inset-x-0 top-[0px] z-[90] flex items-center justify-center gap-2 bg-amber-300 px-3 text-xs font-semibold text-amber-950 shadow-sm"
      >
        <span>ডেমো — সব ব্যবসা, নাম ও নম্বর বানানো</span>
        <button type="button" onClick={() => setWelcome(true)} className="rounded-md bg-amber-950/10 px-2 py-0.5">
          কীভাবে?
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('ডেমোর সব তথ্য মুছে শুরুর নমুনায় ফিরবেন?')) {
              resetDemo();
              location.reload();
            }
          }}
          className="rounded-md bg-amber-950/10 px-2 py-0.5"
        >
          রিসেট
        </button>
      </div>

      {(welcome || notice) && (
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/40 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:items-center" role="dialog" aria-modal="true">
          <div className="max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            {notice ? (
              <>
                <h2 className="mb-2 text-lg font-bold">{notice.title}</h2>
                {notice.lines.filter(Boolean).map((l, i) => (
                  <p key={i} className="mb-2 break-words whitespace-pre-wrap text-sm text-slate-700">
                    {l}
                  </p>
                ))}
                <button type="button" onClick={() => setNotice(null)} className="mt-2 min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white">
                  ঠিক আছে
                </button>
              </>
            ) : (
              <>
                <h2 className="mb-3 text-lg font-bold">ক্লায়েন্ট হান্টার — ডেমো</h2>
                <ul className="mb-3 flex list-disc flex-col gap-2 pl-5 text-sm text-slate-700">
                  <li>এটা পরীক্ষার জন্য। Google, ডেটাবেস বা AI-এর কোনো চাবি লাগে না, খরচও নেই।</li>
                  <li>
                    <b>ম্যাপ</b>-এ যেকোনো জায়গায় ট্যাপ → ক্যাটাগরি বাছুন → <b>এখানে খুঁজুন</b>। কয়েক সেকেন্ডে নমুনা ব্যবসার পিন আসবে।
                  </li>
                  <li>পিনে ট্যাপ করে লিড খুলুন: সাইটের অবস্থা, স্কোর, AI ব্রিফ, কল/WhatsApp বাটন, কলের পর ফলাফল।</li>
                  <li>সব ব্যবসা, নাম, নম্বর বানানো। কল বা WhatsApp চাপলে কাউকে যাবে না, শুধু দেখাবে কী যেত।</li>
                  <li>তথ্য শুধু এই ফোনের ব্রাউজারে থাকে। উপরের <b>রিসেট</b> দিয়ে শুরুতে ফেরা যায়।</li>
                </ul>
                <p className="mb-3 text-xs text-slate-500">আসল খোঁজার জন্য Supabase, Google আর ওয়ার্কার সেটআপ লাগে — GitHub-এর README দেখুন।</p>
                <button type="button" onClick={closeWelcome} className="min-h-11 w-full rounded-xl bg-brand-600 font-semibold text-white">
                  শুরু করি
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
