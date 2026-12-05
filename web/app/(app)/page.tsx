'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { endOfDayDhaka, startOfDayDhaka, startOfMonthDhaka, formatDhaka } from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { LEAD_LIST_SELECT, useNames, usePolling, useSettings, type LeadListItem, useRunEffect } from '@/lib/hooks';
import { LeadRow, NamesButton } from '@/components/LeadRow';
import { bn, Card, Empty, ErrorBox, Loading, PageHeader, SectionTitle } from '@/components/ui';

type Stats = { waToday: number; aiMonth: number; pending: number; stalePending: boolean; processing: number; totalLeads: number };

export default function TodayPage() {
  const settings = useSettings();
  const [followups, setFollowups] = useState<LeadListItem[] | null>(null);
  const [hot, setHot] = useState<LeadListItem[] | null>(null);
  const [fresh, setFresh] = useState<LeadListItem[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!settings) return;
    const sb = supabaseBrowser();
    const now = new Date();
    const [f, h, n, wa, ai, pend, proc, total] = await Promise.all([
      sb
        .from('leads')
        .select(LEAD_LIST_SELECT)
        .lte('next_followup_at', endOfDayDhaka(now).toISOString())
        .in('status', ['new', 'contacted', 'replied', 'meeting'])
        .order('next_followup_at', { ascending: true })
        .limit(30),
      sb
        .from('leads')
        .select(LEAD_LIST_SELECT)
        .eq('status', 'new')
        .gte('score', settings.hot_score)
        .is('next_followup_at', null)
        .order('score', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(15),
      sb
        .from('leads')
        .select(LEAD_LIST_SELECT)
        .eq('status', 'new')
        .eq('is_new_business', true)
        .gte('created_at', new Date(now.getTime() - 14 * 86400_000).toISOString())
        .order('created_at', { ascending: false })
        .limit(15),
      sb.from('activities').select('lead_id').eq('kind', 'whatsapp').gte('created_at', startOfDayDhaka(now).toISOString()).limit(1000),
      sb.from('briefs').select('cost_usd').gte('created_at', startOfMonthDhaka(now).toISOString()).limit(5000),
      sb.from('work_requests').select('status, created_at').in('status', ['pending', 'queued', 'running']).order('created_at').limit(200),
      sb.from('leads').select('id', { count: 'exact', head: true }).is('processed_at', null).neq('status', 'skip'),
      sb.from('leads').select('id', { count: 'exact', head: true }),
    ]);
    const err = f.error || h.error || n.error || wa.error || ai.error || pend.error || proc.error || total.error;
    if (err) {
      setError(err.message);
      return;
    }
    setError(null);
    setFollowups(f.data as unknown as LeadListItem[]);
    setHot(h.data as unknown as LeadListItem[]);
    setFresh(n.data as unknown as LeadListItem[]);
    const pendingRows = (pend.data ?? []) as { status: string; created_at: string }[];
    setStats({
      waToday: new Set(((wa.data ?? []) as { lead_id: string }[]).map((r) => r.lead_id)).size,
      aiMonth: (ai.data ?? []).reduce((s, r) => s + Number((r as { cost_usd: number }).cost_usd || 0), 0),
      pending: pendingRows.length,
      stalePending: pendingRows.some((r) => r.status === 'pending' && Date.now() - new Date(r.created_at).getTime() > 2 * 60_000),
      processing: proc.count ?? 0,
      totalLeads: total.count ?? 0,
    });
  }, [settings]);

  useRunEffect(load);
  usePolling(load, 15_000, Boolean(settings));

  const ids = useMemo(() => [...(followups ?? []), ...(hot ?? []), ...(fresh ?? [])].filter((l) => !l.label).map((l) => l.place_id), [followups, hot, fresh]);
  const names = useNames(ids);

  if (!settings || !stats) {
    return (
      <>
        <PageHeader title="আজকের তালিকা" />
        {error ? <ErrorBox>{error}</ErrorBox> : <Loading />}
      </>
    );
  }

  const hotT = settings.hot_score;
  const warmT = settings.warm_score;
  const overdue = (followups ?? []).filter((l) => l.next_followup_at && new Date(l.next_followup_at).getTime() < startOfDayDhaka().getTime()).length;

  return (
    <>
      <PageHeader
        title="আজকের তালিকা"
        subtitle={formatDhaka(new Date(), false)}
        right={<NamesButton enabled={names.enabled} loading={names.loading} onClick={names.enable} />}
      />
      {error && <ErrorBox>{error}</ErrorBox>}

      {stats.stalePending && (
        <div className="mb-3">
          <ErrorBox>ওয়ার্কার সাড়া দিচ্ছে না — কাজগুলো অপেক্ষায় আছে। সার্ভারে ওয়ার্কার চালু আছে কি না দেখুন (README: &quot;ওয়ার্কার&quot;)।</ErrorBox>
        </div>
      )}

      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <Stat label="আজ WhatsApp" value={`${bn(stats.waToday)}/${bn(settings.whatsapp_daily_limit)}`} warn={stats.waToday >= settings.whatsapp_daily_limit} />
        <Stat label="এই মাসে AI" value={`$${stats.aiMonth.toFixed(2)}`} warn={stats.aiMonth >= settings.monthly_ai_budget_usd * 0.8} />
        <Stat label="যাচাই চলছে" value={bn(stats.processing)} />
      </div>

      {stats.totalLeads === 0 && (
        <Card className="mb-4">
          <p className="mb-3 text-slate-700">এখনো কোনো লিড নেই। ম্যাপে একটা এলাকা বেছে খোঁজা শুরু করুন।</p>
          <Link href="/map" className="font-semibold text-brand-700">
            ম্যাপে যান →
          </Link>
        </Card>
      )}

      <div className="flex flex-col gap-5">
        <section>
          <SectionTitle right={overdue > 0 ? <span className="text-xs font-semibold text-red-600">{bn(overdue)}টা দেরি</span> : null}>
            আজকের ফলো-আপ ({bn(followups?.length ?? 0)})
          </SectionTitle>
          {followups?.length ? (
            <div className="flex flex-col gap-2">
              {followups.map((l) => (
                <LeadRow key={l.id} lead={l} name={names.enabled ? names.nameOf(l.place_id) : undefined} hot={hotT} warm={warmT} />
              ))}
            </div>
          ) : (
            <Empty>আজ কোনো ফলো-আপ নেই।</Empty>
          )}
        </section>

        <section>
          <SectionTitle right={<Link href="/leads?band=hot" className="text-sm font-semibold text-brand-700">সব →</Link>}>
            গরম লিড — আজই কল ({bn(hot?.length ?? 0)})
          </SectionTitle>
          {hot?.length ? (
            <div className="flex flex-col gap-2">
              {hot.map((l) => (
                <LeadRow key={l.id} lead={l} name={names.enabled ? names.nameOf(l.place_id) : undefined} hot={hotT} warm={warmT} showFollowup={false} />
              ))}
            </div>
          ) : (
            <Empty>এখন কোনো নতুন গরম লিড নেই।</Empty>
          )}
        </section>

        <section>
          <SectionTitle>নতুন ব্যবসা (সাপ্তাহিক স্ক্যান)</SectionTitle>
          {fresh?.length ? (
            <div className="flex flex-col gap-2">
              {fresh.map((l) => (
                <LeadRow key={l.id} lead={l} name={names.enabled ? names.nameOf(l.place_id) : undefined} hot={hotT} warm={warmT} />
              ))}
            </div>
          ) : (
            <Empty>নতুন ব্যবসা পাওয়া গেলে এখানে আসবে। এলাকা সেভ করলে প্রতি শুক্রবার নিজে থেকে স্ক্যান হয়।</Empty>
          )}
        </section>
      </div>
    </>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={`rounded-2xl border p-3 ${warn ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-white'}`}>
      <div className={`text-lg font-bold ${warn ? 'text-red-700' : 'text-slate-900'}`}>{value}</div>
      <div className="text-[11px] text-slate-500">{label}</div>
    </div>
  );
}
