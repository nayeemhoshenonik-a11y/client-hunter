'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ACTIVITY_LABELS,
  categoryLabel,
  formatBdPhone,
  formatDhaka,
  isBdMobile,
  OUTCOME_LABELS,
  REASON_LABELS,
  SKIP_LABELS,
  startOfDayDhaka,
  STATUS_LABELS,
  telHref,
  toE164BD,
  waLink,
  type ActivityKind,
  type AuditRow,
  type ContactRow,
  type LeadRow,
  type LeadStatus,
  type Outcome,
  type ScoreKey,
} from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { usePolling, useSettings, useRunEffect } from '@/lib/hooks';
import { fetchFresh, type BriefRow, type FreshPlace, type LeadBundle } from '@/lib/lead-data';
import { useToast } from '@/components/Toast';
import { bn, Button, Card, cx, ErrorBox, GoogleAttribution, LinkButton, Loading, ScoreBadge, SectionTitle, SiteBadge, Spinner, StatusBadge } from '@/components/ui';
import { BriefCard } from './BriefCard';

type PendingWork = {
  brief: boolean;
  process: boolean;
  rewrite: boolean;
  briefError: string | null;
  rewriteError: string | null;
  deferred: string | null;
};

type PhoneOpt = { value: string; source: 'google' | 'website' | 'user'; invalid: boolean; mobile: boolean };

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function LeadScreen({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const settings = useSettings();
  const [bundle, setBundle] = useState<LeadBundle | null>(null);
  const [freshState, setFreshState] = useState<{ placeId: string; data: FreshPlace | null; error: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingWork, setPendingWork] = useState<PendingWork>({ brief: false, process: false, rewrite: false, briefError: null, rewriteError: null, deferred: null });
  const [waTodayLeads, setWaTodayLeads] = useState<string[]>([]);
  const autoBriefAsked = useRef(false);
  const [phoneChoice, setPhone] = useState<string>('');
  const [outcomeOpen, setOutcomeOpen] = useState(false);
  const [lastChannel, setLastChannel] = useState<ActivityKind>('call');

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const [l, a, c, b, act, w, wa] = await Promise.all([
      sb.from('leads').select('*').eq('id', id).maybeSingle(),
      sb.from('audits').select('*').eq('lead_id', id).maybeSingle(),
      sb.from('contacts').select('*').eq('lead_id', id).order('created_at'),
      sb.from('briefs').select('id, content, model, cost_usd, created_at, web_searches').eq('lead_id', id).order('created_at', { ascending: false }).limit(1),
      sb.from('activities').select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(100),
      sb.from('work_requests').select('kind, status, error, created_at').eq('lead_id', id).order('created_at', { ascending: false }).limit(20),
      sb.from('activities').select('lead_id').eq('kind', 'whatsapp').gte('created_at', startOfDayDhaka().toISOString()).limit(1000),
    ]);
    const err = l.error || a.error || c.error || b.error || act.error || w.error;
    if (err) return setError(err.message);
    if (!l.data) return setError('লিড পাওয়া যায়নি (মুছে ফেলা হয়ে থাকতে পারে)');
    setError(null);
    setBundle({
      lead: l.data as LeadRow,
      audit: (a.data as AuditRow) ?? null,
      contacts: (c.data ?? []) as ContactRow[],
      brief: ((b.data ?? [])[0] as BriefRow) ?? null,
      activities: (act.data ?? []) as LeadBundle['activities'],
    });
    const reqs = (w.data ?? []) as { kind: string; status: string; error: string | null }[];
    // "queued" + error = দৈনিক সীমায় কালকের জন্য রাখা — চলমান নয়
    const running = (k: string) => reqs.some((r) => r.kind === k && ['pending', 'queued', 'running'].includes(r.status) && !(r.status === 'queued' && r.error));
    const last = (k: string) => reqs.find((r) => r.kind === k);
    const lastErr = (k: string) => (last(k)?.status === 'error' ? (last(k)?.error ?? 'সমস্যা') : null);
    const deferred = reqs.find((r) => r.kind === 'process_lead' && r.status === 'queued' && r.error);
    setPendingWork({
      brief: running('brief'),
      process: running('process_lead'),
      rewrite: running('rewrite_message'),
      briefError: lastErr('brief'),
      rewriteError: lastErr('rewrite_message'),
      deferred: deferred?.error ?? null,
    });
    setWaTodayLeads([...new Set(((wa.data ?? []) as { lead_id: string }[]).map((r) => r.lead_id))]);
  }, [id]);

  useRunEffect(load);

  const placeId = bundle?.lead.place_id;
  useEffect(() => {
    if (!placeId) return;
    let alive = true;
    fetchFresh(placeId).then((r) => {
      if (alive) setFreshState({ placeId, data: r.data, error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [placeId]);
  const freshLoading = !freshState || freshState.placeId !== placeId;
  const fresh = freshLoading ? null : freshState.data;
  const freshErr = freshLoading ? null : freshState.error;

  const stillProcessing = bundle ? !bundle.lead.processed_at && bundle.lead.status !== 'skip' && !pendingWork.deferred : false;
  usePolling(load, 3000, pendingWork.brief || pendingWork.process || pendingWork.rewrite || stillProcessing);

  // গাইড (অংশ ৭, ধাপ ৫): লিড খুললে ব্রিফ না থাকলে নিজে থেকে বানানো — একবারই, আগের চেষ্টা ব্যর্থ হলে নয়
  useEffect(() => {
    if (!bundle || !settings || autoBriefAsked.current) return;
    const { lead: l, brief: b } = bundle;
    if (!settings.brief_on_open || b || !l.processed_at || l.status === 'skip') return;
    if (pendingWork.brief || pendingWork.briefError) return;
    autoBriefAsked.current = true;
    const t = setTimeout(() => {
      void supabaseBrowser()
        .from('work_requests')
        .insert({ kind: 'brief', lead_id: l.id, payload: { use_web_search: settings.brief_use_web_search } })
        .then(({ error }) => (error ? toast.show(error.message, 'error') : load()));
    }, 0);
    return () => clearTimeout(t);
  }, [bundle, settings, pendingWork.brief, pendingWork.briefError, load, toast]);

  // ---------- ফোন নম্বরগুলো ----------
  const phones: PhoneOpt[] = useMemo(() => {
    if (!bundle) return [];
    const invalid = new Set(bundle.contacts.filter((c) => c.kind === 'phone' && c.is_invalid).map((c) => c.value));
    const out = new Map<string, PhoneOpt>();
    const g = fresh?.phoneIntl ?? fresh?.phone;
    if (g) {
      const v = toE164BD(g);
      out.set(v, { value: v, source: 'google', invalid: invalid.has(v), mobile: isBdMobile(v) });
    }
    for (const c of bundle.contacts) {
      if ((c.kind === 'phone' || c.kind === 'whatsapp') && /^\d{9,15}$/.test(c.value) && !out.has(c.value)) {
        out.set(c.value, { value: c.value, source: c.source === 'user' ? 'user' : 'website', invalid: invalid.has(c.value) || c.is_invalid, mobile: isBdMobile(c.value) });
      }
    }
    return [...out.values()].sort((a, b) => Number(a.invalid) - Number(b.invalid));
  }, [bundle, fresh]);

  // আপনার বাছাই করা নম্বর, না হলে প্রথম ঠিক নম্বর
  const phone = phones.some((p) => p.value === phoneChoice) ? phoneChoice : (phones.find((p) => !p.invalid)?.value ?? phones[0]?.value ?? '');

  if (error) return <div className="pt-4"><ErrorBox>{error}</ErrorBox></div>;
  if (!bundle || !settings) return <Loading />;

  const { lead, audit, contacts, brief, activities } = bundle;
  const selected = phones.find((p) => p.value === phone);
  const emails = contacts.filter((c) => c.kind === 'email');
  const waMessage = brief?.content.whatsapp_message?.trim() || defaultWhatsApp(settings.owner_name, settings.portfolio_url);
  const displayName = lead.label || fresh?.name || (freshLoading ? 'লোড হচ্ছে…' : 'নাম পাওয়া যায়নি');

  // সরাসরি লিংক (iPhone-এ await-এর পরে window.open আটকে যায়); সীমা যাচাই আগে থেকে লোড করা তথ্যে
  function onWhatsAppClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (!selected?.mobile) {
      e.preventDefault();
      return;
    }
    const newChat = !waTodayLeads.includes(lead.id);
    if (newChat && waTodayLeads.length >= settings!.whatsapp_daily_limit) {
      const ok = window.confirm(
        `আজ ${bn(waTodayLeads.length)}টা চ্যাট হয়ে গেছে (সীমা ${bn(settings!.whatsapp_daily_limit)})। বেশি নতুন চ্যাট খুললে নম্বর ব্লক হতে পারে। তবু খুলবেন?`,
      );
      if (!ok) {
        e.preventDefault();
        return;
      }
    }
    setLastChannel('whatsapp');
    setOutcomeOpen(true);
  }

  async function updateLead(patch: Partial<LeadRow>, okMsg?: string) {
    const { error } = await supabaseBrowser().from('leads').update(patch).eq('id', lead.id);
    if (error) toast.show(error.message, 'error');
    else {
      if (okMsg) toast.show(okMsg);
      await load();
    }
  }

  async function requestWork(kind: 'brief' | 'process_lead' | 'rewrite_message', payload?: Record<string, unknown>) {
    const { error } = await supabaseBrowser().from('work_requests').insert({ kind, lead_id: lead.id, payload: payload ?? null });
    if (error) return toast.show(error.message, 'error');
    toast.show(kind === 'brief' ? 'ব্রিফ বানানো শুরু হয়েছে…' : kind === 'rewrite_message' ? 'বার্তা নতুন করে লেখা হচ্ছে…' : 'আবার যাচাই শুরু হয়েছে…', 'info');
    await load();
  }

  return (
    <div className="flex flex-col gap-4 pt-3">
      {/* ---------- মাথা ---------- */}
      <div className="flex items-start gap-3">
        <button onClick={() => router.back()} className="mt-1 rounded-lg px-2 py-1 text-xl text-slate-500" aria-label="পেছনে">
          ‹
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold leading-snug">{displayName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <StatusBadge status={lead.status} />
            {lead.category && <span>{categoryLabel(lead.category)}</span>}
            {lead.area_label && <span>· {lead.area_label}</span>}
            {lead.is_new_business && <span className="rounded bg-emerald-100 px-1.5 font-semibold text-emerald-800">নতুন ব্যবসা</span>}
          </div>
        </div>
        <ScoreBadge score={lead.score} hot={settings.hot_score} warm={settings.warm_score} />
      </div>

      {lead.status === 'skip' && lead.skip_reason && (
        <ErrorBox>এই লিড বাদ দেওয়া: {SKIP_LABELS[lead.skip_reason] ?? lead.skip_reason}</ErrorBox>
      )}
      {lead.process_error && <ErrorBox>{pendingWork.deferred ? '' : 'যাচাইয়ে সমস্যা: '}{lead.process_error}</ErrorBox>}

      {/* ---------- যোগাযোগের বোতাম ---------- */}
      <Card>
        {phones.length > 1 && (
          <select className="mb-3 w-full" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="নম্বর বাছুন">
            {phones.map((p) => (
              <option key={p.value} value={p.value}>
                {formatBdPhone(p.value)} — {p.source === 'google' ? 'Google' : p.source === 'user' ? 'আপনার' : 'সাইট'}
                {p.invalid ? ' (ভুল নম্বর)' : ''}
              </option>
            ))}
          </select>
        )}
        {phones.length === 1 && selected && (
          <div className={cx('mb-3 text-center text-lg font-semibold', selected.invalid && 'text-red-600 line-through')}>{formatBdPhone(selected.value)}</div>
        )}
        {phones.length === 0 && !freshLoading && <p className="mb-3 text-center text-sm text-slate-500">কোনো ফোন নম্বর পাওয়া যায়নি — Facebook পেজ হাতে দেখুন।</p>}
        {selected && !selected.mobile && phones.length > 0 && <p className="mb-2 text-center text-xs text-slate-500">এটা মোবাইল নম্বর নয়, তাই WhatsApp চলবে না।</p>}
        <div className="grid grid-cols-2 gap-2">
          <LinkButton
            href={selected ? telHref(selected.value) : '#'}
            size="lg"
            variant="primary"
            className={cx(!selected && 'pointer-events-none opacity-50')}
            onClick={() => {
              setLastChannel('call');
              setOutcomeOpen(true);
            }}
          >
            📞 কল
          </LinkButton>
          <LinkButton
            href={selected?.mobile ? waLink(selected.value, waMessage) : '#'}
            size="lg"
            variant="whatsapp"
            className={cx(!selected?.mobile && 'pointer-events-none opacity-50')}
            onClick={onWhatsAppClick}
          >
            WhatsApp
          </LinkButton>
        </div>
        {emails.length > 0 && (
          <LinkButton
            className="mt-2 w-full"
            variant="secondary"
            href={`mailto:${emails[0]!.value}?subject=${encodeURIComponent('আপনার ব্যবসার ওয়েবসাইট নিয়ে')}&body=${encodeURIComponent(waMessage)}`}
            onClick={() => {
              setLastChannel('email');
              setOutcomeOpen(true);
            }}
          >
            ✉️ ইমেইল খসড়া ({emails[0]!.value})
          </LinkButton>
        )}
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setOutcomeOpen((x) => !x)}>
          {outcomeOpen ? 'ফলাফল প্যানেল বন্ধ' : 'কলের ফলাফল লিখুন'}
        </Button>
        {outcomeOpen && (
          <OutcomePanel
            key={lastChannel}
            leadId={lead.id}
            defaultChannel={lastChannel}
            phone={selected?.value ?? null}
            onDone={async (msg) => {
              toast.show(msg);
              setOutcomeOpen(false);
              await load();
            }}
          />
        )}
      </Card>

      {/* ---------- AI ব্রিফ ---------- */}
      <BriefCard
        brief={brief}
        running={pendingWork.brief}
        error={pendingWork.briefError}
        rewriting={pendingWork.rewrite}
        rewriteError={pendingWork.rewriteError}
        onRewrite={() => void requestWork('rewrite_message')}
        defaultWebSearch={settings.brief_use_web_search}
        onGenerate={(web) => void requestWork('brief', { use_web_search: web })}
      />

      {/* ---------- Google-এর তাজা তথ্য ---------- */}
      <Card>
        <SectionTitle right={<GoogleAttribution />}>ব্যবসার তথ্য</SectionTitle>
        {freshLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Spinner small /> Google থেকে আনা হচ্ছে…
          </div>
        ) : freshErr ? (
          <ErrorBox>{freshErr}</ErrorBox>
        ) : fresh ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
            {fresh.name && (
              <>
                <dt className="text-slate-500">নাম</dt>
                <dd className="font-medium">{fresh.name}</dd>
              </>
            )}
            {fresh.category && (
              <>
                <dt className="text-slate-500">ধরন</dt>
                <dd>{fresh.category}</dd>
              </>
            )}
            <dt className="text-slate-500">রেটিং</dt>
            <dd>{fresh.rating != null ? `★ ${bn(fresh.rating.toFixed(1))} (${bn(fresh.reviews ?? 0)}টা রিভিউ)` : 'নেই'}</dd>
            {fresh.address && (
              <>
                <dt className="text-slate-500">ঠিকানা</dt>
                <dd>{fresh.address}</dd>
              </>
            )}
            {fresh.openNow != null && (
              <>
                <dt className="text-slate-500">এখন</dt>
                <dd className={fresh.openNow ? 'text-emerald-700' : 'text-red-600'}>{fresh.openNow ? 'খোলা' : 'বন্ধ'}</dd>
              </>
            )}
            {fresh.businessStatus && fresh.businessStatus !== 'OPERATIONAL' && (
              <>
                <dt className="text-slate-500">অবস্থা</dt>
                <dd className="text-red-600">{fresh.businessStatus === 'CLOSED_TEMPORARILY' ? 'সাময়িক বন্ধ' : 'স্থায়ীভাবে বন্ধ'}</dd>
              </>
            )}
          </dl>
        ) : null}
        {fresh?.hours?.length ? (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-slate-600">খোলার সময়</summary>
            <ul className="mt-1 text-slate-600">
              {fresh.hours.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {fresh?.mapsUrl && (
          <a href={fresh.mapsUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm font-semibold text-brand-700">
            Google Maps-এ দেখুন ↗
          </a>
        )}
        <LabelEditor key={lead.label ?? ''} lead={lead} googleName={fresh?.name ?? null} onSave={(label) => updateLead({ label }, 'নাম সেভ হয়েছে')} />
      </Card>

      {/* ---------- কেন এই স্কোর ---------- */}
      <Card>
        <SectionTitle>কেন এই স্কোর</SectionTitle>
        {lead.score_reasons && Object.keys(lead.score_reasons).length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {Object.entries(lead.score_reasons).map(([k, v]) => (
              <li key={k} className="flex justify-between gap-3">
                <span>{REASON_LABELS[k as ScoreKey] ?? k}</span>
                <span className={cx('font-semibold', v < 0 ? 'text-red-600' : 'text-emerald-700')}>
                  {v > 0 ? '+' : ''}
                  {bn(v)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">{lead.processed_at ? 'কোনো সংকেত নেই' : 'যাচাই চলছে…'}</p>
        )}
      </Card>

      {/* ---------- ওয়েবসাইট অডিট ---------- */}
      <AuditCard
        audit={audit}
        processed={Boolean(lead.processed_at)}
        skipped={lead.status === 'skip' ? (SKIP_LABELS[lead.skip_reason ?? ''] ?? 'বাদ') : null}
        running={pendingWork.process}
        onRecheck={() => void requestWork('process_lead')}
      />

      {/* ---------- যোগাযোগ ---------- */}
      <ContactsCard leadId={lead.id} contacts={contacts} onChange={load} />

      {/* ---------- ফলো-আপ, স্ট্যাটাস, নোট ---------- */}
      <Card>
        <SectionTitle>পাইপলাইন</SectionTitle>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="status">স্ট্যাটাস</label>
            <select id="status" value={lead.status} onChange={(e) => void updateLead({ status: e.target.value as LeadStatus }, 'স্ট্যাটাস বদলেছে')}>
              {(Object.keys(STATUS_LABELS) as LeadStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="fu">পরের ফলো-আপ</label>
            <input
              id="fu"
              type="datetime-local"
              defaultValue={toLocalInput(lead.next_followup_at)}
              key={lead.next_followup_at ?? 'none'}
              onBlur={(e) => {
                const v = e.target.value;
                const iso = v ? new Date(v).toISOString() : null;
                if (iso !== lead.next_followup_at) void updateLead({ next_followup_at: iso }, v ? 'ফলো-আপ ঠিক হয়েছে' : 'ফলো-আপ মুছে গেছে');
              }}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-col gap-1">
          <label htmlFor="notes">নোট</label>
          <textarea
            id="notes"
            rows={3}
            defaultValue={lead.notes ?? ''}
            key={lead.updated_at}
            maxLength={5000}
            onBlur={(e) => e.target.value !== (lead.notes ?? '') && void updateLead({ notes: e.target.value || null }, 'নোট সেভ হয়েছে')}
          />
        </div>
      </Card>

      {/* ---------- কাজের ইতিহাস ---------- */}
      <Card>
        <SectionTitle>ইতিহাস</SectionTitle>
        {activities.length ? (
          <ol className="flex flex-col gap-2 text-sm">
            {activities.map((a) => (
              <li key={a.id} className="border-l-2 border-slate-200 pl-3">
                <div className="font-medium">
                  {ACTIVITY_LABELS[a.kind]}
                  {a.outcome && ` · ${OUTCOME_LABELS[a.outcome]}`}
                </div>
                {a.body && <div className="whitespace-pre-wrap text-slate-600">{a.body}</div>}
                <div className="text-xs text-slate-400">{formatDhaka(a.created_at)}</div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-slate-500">এখনো কোনো যোগাযোগ হয়নি।</p>
        )}
      </Card>

      <DangerZone
        lead={lead}
        onDnc={async () => {
          const { error } = await supabaseBrowser().from('do_not_contact').upsert({ place_id: lead.place_id, reason: 'manual' }, { onConflict: 'place_id', ignoreDuplicates: true });
          if (error) return toast.show(error.message, 'error');
          toast.show('"আর যোগাযোগ নয়" তালিকায় যোগ হয়েছে');
          await load();
        }}
        onErase={async () => {
          const { error } = await supabaseBrowser().rpc('erase_lead', { p_lead_id: lead.id, p_reason: 'erase_request' });
          if (error) return toast.show(error.message, 'error');
          toast.show('লিডের সব তথ্য মুছে ফেলা হয়েছে');
          router.replace('/leads');
        }}
      />
      <div className="pb-4 text-center">
        <Link href="/leads" className="text-sm text-slate-500">
          ← লিড তালিকা
        </Link>
      </div>
    </div>
  );
}

function defaultWhatsApp(owner: string, portfolio: string): string {
  return `আসসালামু আলাইকুম! আমি ${owner || '[আপনার নাম]'}, ব্যবসার জন্য ওয়েবসাইট বানাই। আপনাদের ব্যবসাটা Google-এ দেখলাম, ভালো লাগলো। নিজের একটা ওয়েবসাইট থাকলে গ্রাহকরা সহজে মেনু/সেবা দেখে অর্ডার বা যোগাযোগ করতে পারেন।${
    portfolio ? ` আমার কাজের নমুনা: ${portfolio}` : ''
  } ২ মিনিট কথা বলা যাবে?`;
}

// ---------- ফলাফল প্যানেল ----------
const OUTCOME_BUTTONS: { o: Outcome; cls: string }[] = [
  { o: 'interested', cls: 'bg-emerald-600 text-white' },
  { o: 'meeting_set', cls: 'bg-emerald-700 text-white' },
  { o: 'not_now', cls: 'bg-amber-100 text-amber-900' },
  { o: 'no_answer', cls: 'bg-slate-200 text-slate-800' },
  { o: 'sent', cls: 'bg-sky-100 text-sky-900' },
  { o: 'wrong_number', cls: 'bg-orange-100 text-orange-900' },
  { o: 'no', cls: 'bg-red-100 text-red-800' },
  { o: 'won', cls: 'bg-emerald-900 text-white' },
];

function OutcomePanel({ leadId, defaultChannel, phone, onDone }: { leadId: string; defaultChannel: ActivityKind; phone: string | null; onDone: (msg: string) => Promise<void> }) {
  const toast = useToast();
  const [channel, setChannel] = useState<ActivityKind>(defaultChannel);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [note, setNote] = useState('');
  const [meetingAt, setMeetingAt] = useState('');
  const [dnc, setDnc] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!outcome) return;
    setSaving(true);
    const res = await fetch(`/api/leads/${leadId}/outcome`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        outcome,
        channel,
        note: note.trim() || null,
        meetingAt: outcome === 'meeting_set' && meetingAt ? new Date(meetingAt).toISOString() : null,
        addDoNotContact: outcome === 'no' ? dnc : undefined,
        phone: outcome === 'wrong_number' ? phone : null,
      }),
    });
    setSaving(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string; lead?: LeadRow; noAnswerExhausted?: boolean };
    if (!res.ok) return toast.show(j.error ?? 'সেভ হয়নি', 'error');
    const fu = j.lead?.next_followup_at;
    const msg = j.noAnswerExhausted
      ? '৩ বার ফোন ধরেনি — আর রিমাইন্ডার নয়'
      : fu
        ? `সেভ হয়েছে · পরের ফলো-আপ ${formatDhaka(fu)}`
        : 'সেভ হয়েছে';
    setOutcome(null);
    setNote('');
    await onDone(msg);
  }

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-slate-200 pt-3">
      <div className="grid grid-cols-4 gap-1.5">
        {(['call', 'whatsapp', 'email', 'meeting'] as ActivityKind[]).map((k) => (
          <button
            key={k}
            onClick={() => setChannel(k)}
            className={cx('min-h-9 rounded-lg border text-xs font-semibold', channel === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300')}
          >
            {ACTIVITY_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {OUTCOME_BUTTONS.map(({ o, cls }) => (
          <button
            key={o}
            onClick={() => setOutcome(o)}
            className={cx('min-h-12 rounded-xl px-2 text-sm font-semibold', cls, outcome === o ? 'ring-4 ring-brand-500/60' : outcome ? 'opacity-60' : '')}
          >
            {OUTCOME_LABELS[o]}
          </button>
        ))}
      </div>
      {outcome === 'meeting_set' && (
        <div className="flex flex-col gap-1">
          <label htmlFor="meet">মিটিংয়ের সময়</label>
          <input id="meet" type="datetime-local" value={meetingAt} onChange={(e) => setMeetingAt(e.target.value)} />
        </div>
      )}
      {outcome === 'no' && (
        <label className="flex items-center gap-2 font-normal">
          <input type="checkbox" checked={dnc} onChange={(e) => setDnc(e.target.checked)} />
          &quot;আর ফোন করবেন না&quot; বলেছে — &quot;আর যোগাযোগ নয়&quot; তালিকায় যোগ করুন
        </label>
      )}
      {outcome === 'wrong_number' && <p className="text-xs text-slate-500">{phone ? `${formatBdPhone(phone)} ভুল হিসেবে চিহ্নিত হবে।` : 'কোনো নম্বর বাছা নেই।'}</p>}
      <textarea rows={2} placeholder="নোট (ঐচ্ছিক) — কী কথা হলো, পরের ধাপ" value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} />
      <Button onClick={save} loading={saving} disabled={!outcome}>
        ফলাফল সেভ
      </Button>
    </div>
  );
}

// ---------- নিজের দেওয়া নাম ----------
function LabelEditor({ lead, googleName, onSave }: { lead: LeadRow; googleName: string | null; onSave: (label: string | null) => Promise<void> }) {
  const [v, setV] = useState(lead.label ?? '');
  return (
    <div className="mt-4 flex flex-col gap-1.5 border-t border-slate-100 pt-3">
      <label htmlFor="label">আপনার দেওয়া নাম (কলে নিশ্চিত হলে)</label>
      <div className="flex gap-2">
        <input id="label" className="min-w-0 flex-1" value={v} onChange={(e) => setV(e.target.value)} maxLength={120} placeholder={googleName ?? 'নাম'} />
        <Button variant="secondary" size="sm" onClick={() => void onSave(v.trim() || null)} disabled={(lead.label ?? '') === v.trim()}>
          সেভ
        </Button>
      </div>
      {googleName && !v && (
        <button className="self-start text-xs font-semibold text-brand-700" onClick={() => setV(googleName)}>
          Google-এর নামটা বসান
        </button>
      )}
      <p className="text-[11px] text-slate-400">তালিকায় এই নাম দেখাবে। Google-এর নাম নিজে থেকে জমা রাখা হয় না (Google-এর নীতি)।</p>
    </div>
  );
}

// ---------- অডিট ----------
function AuditCard({
  audit,
  processed,
  skipped,
  running,
  onRecheck,
}: {
  audit: AuditRow | null;
  processed: boolean;
  skipped: string | null;
  running: boolean;
  onRecheck: () => void;
}) {
  const yes = (b: boolean | null | undefined) => (b == null ? '—' : b ? 'আছে' : 'নেই');
  return (
    <Card>
      <SectionTitle
        right={
          <Button size="sm" variant="ghost" onClick={onRecheck} loading={running}>
            আবার যাচাই
          </Button>
        }
      >
        ওয়েবসাইট অডিট
      </SectionTitle>
      {processed && !audit ? (
        <p className="text-sm text-slate-500">ওয়েবসাইট যাচাই হয়নি{skipped ? ` (লিড বাদ: ${skipped})` : ''}।</p>
      ) : !processed || !audit ? (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Spinner small /> যাচাই চলছে…
        </p>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <div>
            <SiteBadge status={audit.site_status} />
          </div>
          {audit.final_url && (
            <a href={audit.final_url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-brand-700">
              {audit.final_url} ↗
            </a>
          )}
          {audit.site_status === 'ok' && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-slate-500">SSL (https)</dt>
              <dd>{yes(audit.has_ssl)}</dd>
              <dt className="text-slate-500">মোবাইল গতি</dt>
              <dd className={cx(audit.mobile_score != null && audit.mobile_score < 50 && 'font-semibold text-red-600')}>
                {audit.mobile_score != null ? `${bn(audit.mobile_score)}/১০০` : '—'}
              </dd>
              <dt className="text-slate-500">কপিরাইট সাল</dt>
              <dd>{audit.copyright_year ? bn(audit.copyright_year) : '—'}</dd>
              <dt className="text-slate-500">অনলাইন অর্ডার</dt>
              <dd>{yes(audit.has_online_order)}</dd>
              <dt className="text-slate-500">বুকিং</dt>
              <dd>{yes(audit.has_booking)}</dd>
            </dl>
          )}
          <p className="text-xs text-slate-400">যাচাই: {formatDhaka(audit.checked_at)}</p>
        </div>
      )}
    </Card>
  );
}

// ---------- যোগাযোগের তালিকা ----------
const KIND_LABEL: Record<string, string> = { phone: 'ফোন', whatsapp: 'WhatsApp', email: 'ইমেইল', facebook: 'Facebook', instagram: 'Instagram', other: 'অন্য' };

function ContactsCard({ leadId, contacts, onChange }: { leadId: string; contacts: ContactRow[]; onChange: () => Promise<void> }) {
  const toast = useToast();
  const [kind, setKind] = useState('phone');
  const [value, setValue] = useState('');
  const [adding, setAdding] = useState(false);

  async function add() {
    let v = value.trim();
    if (!v) return;
    if (kind === 'phone' || kind === 'whatsapp') {
      v = toE164BD(v);
      if (!/^\d{9,15}$/.test(v)) return toast.show('নম্বর ঠিক নেই', 'error');
    }
    if (kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return toast.show('ইমেইল ঠিক নেই', 'error');
    if ((kind === 'facebook' || kind === 'instagram' || kind === 'other') && !/^https?:\/\//.test(v)) v = `https://${v}`;
    setAdding(true);
    const { error } = await supabaseBrowser().from('contacts').insert({ lead_id: leadId, kind, value: v, source: 'user', verified: true });
    setAdding(false);
    if (error) return toast.show(/duplicate/.test(error.message) ? 'আগেই আছে' : error.message, 'error');
    setValue('');
    await onChange();
  }

  async function remove(c: ContactRow) {
    const { error } = await supabaseBrowser().from('contacts').delete().eq('id', c.id);
    if (error) toast.show(error.message, 'error');
    else await onChange();
  }

  const href = (c: ContactRow) =>
    c.kind === 'phone'
      ? telHref(c.value)
      : c.kind === 'whatsapp'
        ? /^\d+$/.test(c.value)
          ? waLink(c.value)
          : c.value
        : c.kind === 'email'
          ? `mailto:${c.value}`
          : c.value;

  return (
    <Card>
      <SectionTitle>যোগাযোগ ({bn(contacts.length)})</SectionTitle>
      {contacts.length ? (
        <ul className="flex flex-col gap-2 text-sm">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-center gap-2">
              <span className="w-20 shrink-0 text-xs text-slate-500">{KIND_LABEL[c.kind]}</span>
              <a
                href={href(c)}
                target={/^https?:/.test(href(c)) ? '_blank' : undefined}
                rel="noopener noreferrer nofollow"
                className={cx('min-w-0 flex-1 truncate text-brand-700', c.is_invalid && 'text-red-600 line-through')}
              >
                {c.kind === 'phone' || (c.kind === 'whatsapp' && /^\d+$/.test(c.value)) ? formatBdPhone(c.value) : c.value}
              </a>
              <span className="shrink-0 text-right text-[11px] leading-tight text-slate-400">
                {c.source === 'user' ? 'আপনার' : c.source === 'website' ? 'সাইট' : c.source}
                <br />
                {formatDhaka(c.created_at, false)}
              </span>
              {c.source === 'user' && (
                <button onClick={() => void remove(c)} className="shrink-0 px-1 text-slate-400" aria-label="মুছুন">
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">সাইট থেকে কিছু পাওয়া যায়নি। Facebook পেজ হাতে দেখে নিচে যোগ করুন।</p>
      )}
      <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3">
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="w-28 shrink-0" aria-label="ধরন">
          {Object.entries(KIND_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input className="min-w-0 flex-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder="নম্বর / ইমেইল / লিংক" maxLength={300} />
        <Button size="sm" onClick={add} loading={adding}>
          যোগ
        </Button>
      </div>
    </Card>
  );
}

// ---------- মোছা ----------
function DangerZone({ lead, onDnc, onErase }: { lead: LeadRow; onDnc: () => Promise<void>; onErase: () => Promise<void> }) {
  const [busy, setBusy] = useState<'dnc' | 'erase' | null>(null);
  return (
    <Card className="border-red-100">
      <SectionTitle>আর যোগাযোগ নয় / মুছে ফেলা</SectionTitle>
      <div className="flex flex-col gap-2">
        <Button
          variant="secondary"
          loading={busy === 'dnc'}
          disabled={lead.skip_reason === 'do_not_contact'}
          onClick={async () => {
            if (!window.confirm('এই ব্যবসাকে আর কখনো যোগাযোগ করা হবে না, সাপ্তাহিক স্ক্যানেও আসবে না। ঠিক আছে?')) return;
            setBusy('dnc');
            await onDnc();
            setBusy(null);
          }}
        >
          {lead.skip_reason === 'do_not_contact' ? 'আর যোগাযোগ নয় তালিকায় আছে' : 'আর যোগাযোগ নয়'}
        </Button>
        <Button
          variant="danger"
          loading={busy === 'erase'}
          onClick={async () => {
            if (!window.confirm('এই লিডের সব তথ্য (নোট, যোগাযোগ, ব্রিফ, ইতিহাস) চিরতরে মুছে যাবে, আর আবার যোগাযোগ করা হবে না। মুছবেন?')) return;
            setBusy('erase');
            await onErase();
            setBusy(null);
          }}
        >
          সব তথ্য মুছুন (অনুরোধ এলে)
        </Button>
      </div>
    </Card>
  );
}
