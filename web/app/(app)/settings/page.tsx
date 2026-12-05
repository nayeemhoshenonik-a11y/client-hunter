'use client';

import { useCallback, useState } from 'react';
import {
  BRIEF_SYSTEM_PROMPT,
  CLAUDE_MODELS,
  DEFAULT_CHAIN_BRANDS,
  DEFAULT_WEIGHTS,
  dhakaDateString,
  formatDhaka,
  googleMonthlyUsd,
  REASON_LABELS,
  SCORE_KEYS,
  settingsPatchSchema,
  startOfMonthDhaka,
  type AppSettings,
  type ScoreKey,
} from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { invalidateSettings, useRunEffect } from '@/lib/hooks';
import { useToast } from '@/components/Toast';
import { bn, Button, Card, ErrorBox, Loading, PageHeader, SectionTitle } from '@/components/ui';
import { normalizeSettings } from '@ch/shared';

type Usage = Record<string, number>;

export default function SettingsPage() {
  const toast = useToast();
  const [s, setS] = useState<AppSettings | null>(null);
  const [chainText, setChainText] = useState('');
  const [usage, setUsage] = useState<Usage>({});
  const [aiCost, setAiCost] = useState(0);
  const [dnc, setDnc] = useState<{ place_id: string; reason: string | null; created_at: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const monthStart = startOfMonthDhaka();
    const [st, u, b, d] = await Promise.all([
      sb.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('usage_counters').select('kind, count').gte('day', dhakaDateString(monthStart)),
      sb.from('briefs').select('cost_usd').gte('created_at', monthStart.toISOString()).limit(10000),
      sb.from('do_not_contact').select('place_id, reason, created_at').order('created_at', { ascending: false }).limit(200),
    ]);
    if (st.error) return setError(st.error.message);
    const v = normalizeSettings(st.data);
    setS(v);
    setChainText(v.chain_brands.join('\n'));
    const agg: Usage = {};
    for (const r of (u.data ?? []) as { kind: string; count: number }[]) agg[r.kind] = (agg[r.kind] ?? 0) + r.count;
    setUsage(agg);
    setAiCost(((b.data ?? []) as { cost_usd: number }[]).reduce((x, r) => x + Number(r.cost_usd || 0), 0));
    setDnc((d.data ?? []) as typeof dnc);
  }, []);

  useRunEffect(load);

  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!s) return <Loading />;

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS({ ...s, [k]: v });

  async function save() {
    if (!s) return;
    const patch = {
      ...s,
      chain_brands: [...new Set(chainText.split('\n').map((x) => x.trim()).filter((x) => x.length >= 2))],
      brief_system_prompt: s.brief_system_prompt?.trim() && s.brief_system_prompt.trim() !== BRIEF_SYSTEM_PROMPT.trim() ? s.brief_system_prompt : null,
    };
    if (patch.warm_score >= patch.hot_score) return toast.show('মাঝারির সীমা গরমের চেয়ে কম হতে হবে', 'error');
    const parsed = settingsPatchSchema.safeParse(patch);
    if (!parsed.success) return toast.show(`ভুল মান: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`, 'error');
    setSaving(true);
    const { error } = await supabaseBrowser().from('app_settings').update(parsed.data).eq('id', 1);
    setSaving(false);
    if (error) return toast.show(error.message, 'error');
    invalidateSettings();
    toast.show('সেটিংস সেভ হয়েছে (ওয়ার্কারে আধা মিনিটের মধ্যে কার্যকর)');
    await load();
  }

  async function removeDnc(placeId: string) {
    if (!window.confirm('তালিকা থেকে সরালে এই ব্যবসাকে আবার যোগাযোগ করা যাবে। নিশ্চিত?')) return;
    const sb = supabaseBrowser();
    const { error } = await sb.from('do_not_contact').delete().eq('place_id', placeId);
    if (error) return toast.show(error.message, 'error');
    await sb.from('leads').update({ status: 'new', skip_reason: null }).eq('place_id', placeId).eq('skip_reason', 'do_not_contact');
    toast.show('সরানো হয়েছে');
    await load();
  }

  const googleUsd = googleMonthlyUsd({
    places_details_enterprise: usage.places_details_enterprise ?? 0,
    places_details_pro: usage.places_details_pro ?? 0,
  });

  return (
    <>
      <PageHeader
        title="সেটিংস"
        right={
          <Button size="sm" onClick={save} loading={saving}>
            সেভ
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <Card>
          <SectionTitle>নিজের তথ্য (AI ব্রিফ ও বার্তায় বসে)</SectionTitle>
          <div className="flex flex-col gap-3">
            <Field label="আপনার নাম">
              <input value={s.owner_name} onChange={(e) => set('owner_name', e.target.value)} maxLength={100} placeholder="যেমন: নাঈম" />
            </Field>
            <Field label="পোর্টফোলিও লিংক">
              <input type="url" value={s.portfolio_url} onChange={(e) => set('portfolio_url', e.target.value)} placeholder="https://..." />
            </Field>
          </div>
        </Card>

        <Card>
          <SectionTitle>এই মাসের খরচ (আনুমানিক)</SectionTitle>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            <dt>Google বিস্তারিত (Enterprise, মাসে ১,০০০ ফ্রি)</dt>
            <dd className="text-right">{bn(usage.places_details_enterprise ?? 0)}</dd>
            <dt>Google নাম (Pro, মাসে ৫,০০০ ফ্রি)</dt>
            <dd className="text-right">{bn(usage.places_details_pro ?? 0)}</dd>
            <dt>Google খোঁজা (IDs only — ফ্রি)</dt>
            <dd className="text-right">{bn(usage.places_search_ids ?? 0)}</dd>
            <dt>PageSpeed (ফ্রি)</dt>
            <dd className="text-right">{bn(usage.pagespeed ?? 0)}</dd>
            <dt>AI ব্রিফ</dt>
            <dd className="text-right">{bn(usage.claude_briefs ?? 0)}টা</dd>
            <dt className="border-t border-slate-100 pt-1 font-semibold">Google বিল</dt>
            <dd className="border-t border-slate-100 pt-1 text-right font-semibold">${googleUsd.toFixed(2)}</dd>
            <dt className="font-semibold">Claude (AI) বিল</dt>
            <dd className="text-right font-semibold">${aiCost.toFixed(2)}</dd>
          </dl>
          <p className="mt-2 text-xs text-slate-500">আসল বিল Google Cloud ও Claude Console-এ দেখুন। ম্যাপ লোড (মাসে ১০,০০০ ফ্রি) এখানে গোনা হয় না।</p>
        </Card>

        <Card>
          <SectionTitle>খরচের সীমা</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <Field label="মাসিক AI বাজেট ($)">
              <input type="number" min={0} max={1000} step={1} value={s.monthly_ai_budget_usd} onChange={(e) => set('monthly_ai_budget_usd', Number(e.target.value))} />
            </Field>
            <Field label="দিনে সর্বোচ্চ লিড যাচাই">
              <input type="number" min={10} max={5000} value={s.daily_details_limit} onChange={(e) => set('daily_details_limit', Number(e.target.value))} />
            </Field>
          </div>
          <p className="mt-2 text-xs text-slate-500">সীমা পেরোলে AI ব্রিফ থামে, আর বাকি লিড পরের দিন যাচাই হয় — বাগ বা বড় খোঁজে বিল হঠাৎ বাড়ে না।</p>
        </Card>

        <Card>
          <SectionTitle>AI ব্রিফ</SectionTitle>
          <div className="flex flex-col gap-3">
            <label className="flex items-center gap-2 font-normal">
              <input type="checkbox" checked={s.auto_brief} onChange={(e) => set('auto_brief', e.target.checked)} />
              গরম লিডে নিজে থেকে ব্রিফ বানাও
            </label>
            <label className="flex items-center gap-2 font-normal">
              <input type="checkbox" checked={s.brief_on_open} onChange={(e) => set('brief_on_open', e.target.checked)} />
              লিড খুললে ব্রিফ না থাকলে নিজে থেকে বানাও
            </label>
            <Field label="নিজে থেকে ব্রিফ — ন্যূনতম স্কোর">
              <input type="number" min={0} max={100} value={s.auto_brief_min_score} onChange={(e) => set('auto_brief_min_score', Number(e.target.value))} />
            </Field>
            <label className="flex items-center gap-2 font-normal">
              <input type="checkbox" checked={s.brief_use_web_search} onChange={(e) => set('brief_use_web_search', e.target.checked)} />
              ডিফল্টে ওয়েব সার্চ ব্যবহার (প্রতি সার্চ $০.০১)
            </label>
            <Field label={`সিস্টেম প্রম্পট (মডেল: ${CLAUDE_MODELS.brief})`}>
              <textarea rows={10} className="font-mono text-xs" value={s.brief_system_prompt ?? BRIEF_SYSTEM_PROMPT} onChange={(e) => set('brief_system_prompt', e.target.value)} maxLength={8000} />
            </Field>
            <Button variant="ghost" size="sm" className="self-start" onClick={() => set('brief_system_prompt', null)}>
              ডিফল্ট প্রম্পটে ফেরা
            </Button>
          </div>
        </Card>

        <Card>
          <SectionTitle>লিড স্কোর</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <Field label="গরম (লাল পিন) — কমপক্ষে">
              <input type="number" min={1} max={100} value={s.hot_score} onChange={(e) => set('hot_score', Number(e.target.value))} />
            </Field>
            <Field label="মাঝারি (হলুদ) — কমপক্ষে">
              <input type="number" min={0} max={99} value={s.warm_score} onChange={(e) => set('warm_score', Number(e.target.value))} />
            </Field>
          </div>
          <p className="my-2 text-xs text-slate-500">
            গাইডে গরম ৭০+ ধরা ছিল, কিন্তু ধাপ ২-এর সংকেত ছাড়া সবচেয়ে ভালো লিডও ৬৫ পায় — তাই এখন ৫০/৩০। ধাপ ২ যোগ হলে ৭০/৪০ করুন। পয়েন্ট বদলালে নতুন যাচাই থেকে কার্যকর।
          </p>
          <div className="flex flex-col gap-2">
            {SCORE_KEYS.map((k: ScoreKey) => (
              <div key={k} className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  {REASON_LABELS[k]}
                  {(k === 'competitor_has_site' || k === 'review_complaints') && <span className="text-xs text-slate-400"> (ধাপ ২)</span>}
                </span>
                <input
                  type="number"
                  className="w-20 text-right"
                  min={-100}
                  max={100}
                  value={s.score_weights[k]}
                  onChange={(e) => set('score_weights', { ...s.score_weights, [k]: Number(e.target.value) })}
                />
              </div>
            ))}
          </div>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => set('score_weights', { ...DEFAULT_WEIGHTS })}>
            ডিফল্ট পয়েন্টে ফেরা
          </Button>
        </Card>

        <Card>
          <SectionTitle>যোগাযোগ</SectionTitle>
          <Field label="দিনে নতুন WhatsApp চ্যাটের সীমা (নম্বর ব্লক এড়াতে)">
            <input type="number" min={1} max={200} value={s.whatsapp_daily_limit} onChange={(e) => set('whatsapp_daily_limit', Number(e.target.value))} />
          </Field>
        </Card>

        <Card>
          <SectionTitle>চেইন ব্র্যান্ড (লিড নয়)</SectionTitle>
          <p className="mb-2 text-xs text-slate-500">প্রতি লাইনে একটা। নামের শুরুতে বা ভেতরে পুরো শব্দ মিললে বাদ। সাধারণ শব্দ (যেমন &quot;Star&quot;) দেবেন না।</p>
          <textarea rows={6} value={chainText} onChange={(e) => setChainText(e.target.value)} />
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setChainText(DEFAULT_CHAIN_BRANDS.join('\n'))}>
            ডিফল্ট তালিকা
          </Button>
        </Card>

        <Card>
          <SectionTitle>আর যোগাযোগ নয় ({bn(dnc.length)})</SectionTitle>
          {dnc.length === 0 ? (
            <p className="text-sm text-slate-500">তালিকা খালি।</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {dnc.map((d) => (
                <li key={d.place_id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-slate-600">
                    {d.place_id.slice(0, 14)}… · {d.reason ?? ''} · {formatDhaka(d.created_at, false)}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void removeDnc(d.place_id)}>
                    সরান
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Button size="lg" onClick={save} loading={saving}>
          সব সেটিংস সেভ
        </Button>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label>{label}</label>
      {children}
    </div>
  );
}
