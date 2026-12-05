'use client';

import { useState } from 'react';
import { formatDhaka } from '@ch/shared';
import type { BriefRow } from '@/lib/lead-data';
import { useToast } from '@/components/Toast';
import { bn, Button, Card, ErrorBox, SectionTitle, Spinner } from '@/components/ui';

function CopyBtn({ text }: { text: string }) {
  const toast = useToast();
  return (
    <button
      className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          toast.show('কপি হয়েছে');
        } catch {
          toast.show('কপি করা যায়নি', 'error');
        }
      }}
    >
      কপি
    </button>
  );
}

export function BriefCard({
  brief,
  running,
  error,
  rewriting,
  rewriteError,
  onRewrite,
  defaultWebSearch,
  onGenerate,
}: {
  brief: BriefRow | null;
  running: boolean;
  error: string | null;
  rewriting: boolean;
  rewriteError: string | null;
  onRewrite: () => void;
  defaultWebSearch: boolean;
  onGenerate: (webSearch: boolean) => void;
}) {
  const [web, setWeb] = useState(defaultWebSearch);
  const b = brief?.content;

  const controls = (
    <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3">
      <label className="flex items-center gap-2 text-sm font-normal">
        <input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} />
        ওয়েব সার্চসহ (প্রতি সার্চ $০.০১ বাড়তি)
      </label>
      <Button variant={b ? 'secondary' : 'primary'} onClick={() => onGenerate(web)} loading={running}>
        {running ? 'ব্রিফ লেখা হচ্ছে…' : b ? 'নতুন ব্রিফ বানান' : 'AI ব্রিফ বানান'}
      </Button>
    </div>
  );

  if (!b) {
    return (
      <Card>
        <SectionTitle>AI ক্লায়েন্ট ব্রিফ</SectionTitle>
        {running ? (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <Spinner small /> ব্রিফ লেখা হচ্ছে (৩০–৬০ সেকেন্ড)…
          </p>
        ) : (
          <p className="text-sm text-slate-500">কলের আগে আধা মিনিটে প্রস্তুতি: দুর্বলতা, কথার বিষয়, শুরুর লাইন, আপত্তির উত্তর।</p>
        )}
        {error && !running && <div className="mt-2"><ErrorBox>{error}</ErrorBox></div>}
        {controls}
      </Card>
    );
  }

  return (
    <Card className="border-brand-100">
      <SectionTitle right={<span className="text-[11px] text-slate-400">{formatDhaka(brief!.created_at)}</span>}>AI ক্লায়েন্ট ব্রিফ</SectionTitle>
      {b.confidence === 'low' && (
        <div className="mb-3 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">⚠ তথ্য কম — কলের আগে নিজে একবার যাচাই করে নিন।</div>
      )}
      <p className="mb-3 font-medium">{b.summary}</p>

      <h3 className="mb-1 text-sm font-bold text-slate-700">কলের শুরু</h3>
      <div className="mb-3 flex items-start gap-2 rounded-xl bg-brand-50 p-3 text-sm">
        <p className="flex-1 whitespace-pre-wrap">{b.opening_line_call}</p>
        <CopyBtn text={b.opening_line_call} />
      </div>

      {b.weaknesses.length > 0 && (
        <>
          <h3 className="mb-1 text-sm font-bold text-slate-700">দুর্বলতা (প্রমাণসহ)</h3>
          <ul className="mb-3 flex flex-col gap-2 text-sm">
            {b.weaknesses.map((w, i) => (
              <li key={i} className="rounded-xl border border-slate-200 p-2">
                <div className="font-semibold">{w.point}</div>
                <div className="text-slate-600">{w.impact}</div>
                <div className="text-xs text-slate-400">প্রমাণ: {w.evidence}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      {b.talking_points.length > 0 && (
        <>
          <h3 className="mb-1 text-sm font-bold text-slate-700">কথার বিষয় (অগ্রাধিকার ক্রমে)</h3>
          <ol className="mb-3 list-decimal pl-5 text-sm">
            {b.talking_points.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ol>
        </>
      )}

      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-700">WhatsApp বার্তা</h3>
        <button
          onClick={onRewrite}
          disabled={rewriting}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800 disabled:opacity-60"
          title="একই কথা, নতুন ভাষায় (Haiku) — প্রতিটি বার্তা আলাদা রাখতে"
        >
          {rewriting && <Spinner small />}
          {rewriting ? 'লেখা হচ্ছে…' : 'নতুন করে লিখুন'}
        </button>
      </div>
      <div className="mb-1 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm">
        <p className="flex-1 whitespace-pre-wrap">{b.whatsapp_message}</p>
        <CopyBtn text={b.whatsapp_message} />
      </div>
      <p className="mb-3 text-[11px] text-slate-400">প্রতিটি বার্তা একটু আলাদা রাখলে WhatsApp নম্বর ব্লকের ঝুঁকি কমে।</p>
      {rewriteError && !rewriting && (
        <div className="mb-3">
          <ErrorBox>বার্তা নতুন করে লেখা যায়নি: {rewriteError}</ErrorBox>
        </div>
      )}

      {b.objections.length > 0 && (
        <details className="mb-3 text-sm">
          <summary className="cursor-pointer font-bold text-slate-700">আপত্তি ও উত্তর ({bn(b.objections.length)})</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {b.objections.map((o, i) => (
              <li key={i}>
                <div className="font-semibold">&ldquo;{o.objection}&rdquo;</div>
                <div className="text-slate-600">→ {o.answer}</div>
              </li>
            ))}
          </ul>
        </details>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-500">প্যাকেজ</dt>
        <dd>{b.suggested_package}</dd>
        <dt className="text-slate-500">পরের ধাপ</dt>
        <dd>{b.next_step}</dd>
      </dl>
      <p className="mt-2 text-[11px] text-slate-400">AI লিখেছে — পাঠানোর আগে একবার পড়ে নিন। খরচ ${Number(brief!.cost_usd).toFixed(3)}</p>
      {error && !running && <div className="mt-2"><ErrorBox>শেষ চেষ্টায় সমস্যা: {error}</ErrorBox></div>}
      {controls}
    </Card>
  );
}
