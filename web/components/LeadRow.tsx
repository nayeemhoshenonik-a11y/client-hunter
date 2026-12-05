'use client';

import Link from 'next/link';
import { categoryLabel, formatDhaka, SKIP_LABELS } from '@ch/shared';
import { one, useNow, type LeadListItem } from '@/lib/hooks';
import { cx, ScoreBadge, SiteBadge, StatusBadge } from './ui';

export function LeadRow({
  lead,
  name,
  hot,
  warm,
  showStatus = true,
  showFollowup = true,
}: {
  lead: LeadListItem;
  name?: string | null;
  hot?: number;
  warm?: number;
  showStatus?: boolean;
  showFollowup?: boolean;
}) {
  const audit = one(lead.audits);
  const title = lead.label || name || null;
  const now = useNow();
  const overdue = lead.next_followup_at && new Date(lead.next_followup_at).getTime() < now;
  return (
    <Link
      href={`/leads/${lead.id}`}
      className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm active:bg-slate-50"
    >
      <ScoreBadge score={lead.score} hot={hot} warm={warm} />
      <div className="min-w-0 flex-1">
        <div className={cx('truncate font-semibold', !title && 'text-slate-400')}>
          {title ?? (name === undefined ? 'নাম লুকানো — "নাম দেখান" চাপুন' : 'নাম পাওয়া যায়নি')}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          {lead.category && <span>{categoryLabel(lead.category)}</span>}
          {lead.area_label && <span>· {lead.area_label}</span>}
          {lead.is_new_business && <span className="rounded bg-emerald-100 px-1.5 font-semibold text-emerald-800">নতুন ব্যবসা</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {lead.status === 'skip' && lead.skip_reason ? (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">বাদ: {SKIP_LABELS[lead.skip_reason] ?? lead.skip_reason}</span>
          ) : (
            <SiteBadge status={lead.processed_at ? (audit?.site_status ?? null) : null} />
          )}
          {showStatus && lead.status !== 'new' && lead.status !== 'skip' && <StatusBadge status={lead.status} />}
          {showFollowup && lead.next_followup_at && (
            <span className={cx('text-xs', overdue ? 'font-semibold text-red-600' : 'text-slate-500')}>⏰ {formatDhaka(lead.next_followup_at)}</span>
          )}
          {lead.process_error && !lead.processed_at && <span className="text-xs text-red-600">⚠ {lead.process_error.slice(0, 60)}</span>}
        </div>
      </div>
      <span className="text-slate-300" aria-hidden>
        ›
      </span>
    </Link>
  );
}

export function NamesButton({ enabled, loading, onClick }: { enabled: boolean; loading: boolean; onClick: () => void }) {
  if (enabled) return loading ? <span className="text-xs text-slate-500">নাম আনা হচ্ছে…</span> : null;
  return (
    <button onClick={onClick} className="rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700">
      নাম দেখান
    </button>
  );
}
