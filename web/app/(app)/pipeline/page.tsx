'use client';

// কানবান: নতুন → যোগাযোগ → উত্তর → মিটিং → ডিল/বাতিল (গাইডের ফিচার ৮)

import { useCallback, useMemo, useState } from 'react';
import { PIPELINE_COLUMNS, STATUS_LABELS, type LeadStatus } from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { LEAD_LIST_SELECT, useNames, useSettings, type LeadListItem, useRunEffect } from '@/lib/hooks';
import { LeadRow, NamesButton } from '@/components/LeadRow';
import { bn, ErrorBox, Loading, PageHeader } from '@/components/ui';
import { useToast } from '@/components/Toast';

const PER_COLUMN = 30;

export default function PipelinePage() {
  const settings = useSettings();
  const toast = useToast();
  const [cols, setCols] = useState<Record<string, LeadListItem[]> | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const results = await Promise.all(
      PIPELINE_COLUMNS.map((s) =>
        sb
          .from('leads')
          .select(LEAD_LIST_SELECT, { count: 'exact' })
          .eq('status', s)
          .order(s === 'new' ? 'score' : 'updated_at', { ascending: false, nullsFirst: false })
          .limit(PER_COLUMN),
      ),
    );
    const err = results.find((r) => r.error)?.error;
    if (err) return setError(err.message);
    const c: Record<string, LeadListItem[]> = {};
    const n: Record<string, number> = {};
    PIPELINE_COLUMNS.forEach((s, i) => {
      c[s] = (results[i]!.data ?? []) as unknown as LeadListItem[];
      n[s] = results[i]!.count ?? 0;
    });
    setCols(c);
    setCounts(n);
  }, []);

  useRunEffect(load);

  const ids = useMemo(() => Object.values(cols ?? {}).flat().filter((l) => !l.label).map((l) => l.place_id), [cols]);
  const names = useNames(ids);

  async function move(lead: LeadListItem, to: LeadStatus) {
    const { error } = await supabaseBrowser().from('leads').update({ status: to }).eq('id', lead.id);
    if (error) toast.show(error.message, 'error');
    else {
      toast.show(`"${STATUS_LABELS[to]}"-এ সরানো হয়েছে`);
      await load();
    }
  }

  return (
    <>
      <PageHeader title="পাইপলাইন" right={<NamesButton enabled={names.enabled} loading={names.loading} onClick={names.enable} />} />
      {error && <ErrorBox>{error}</ErrorBox>}
      {!cols || !settings ? (
        <Loading />
      ) : (
        <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4">
          {PIPELINE_COLUMNS.map((s) => (
            <section key={s} className="w-[85vw] max-w-sm shrink-0 snap-start">
              <h2 className="mb-2 flex items-center justify-between font-bold">
                <span>{STATUS_LABELS[s]}</span>
                <span className="rounded-full bg-slate-200 px-2 text-sm">{bn(counts[s] ?? 0)}</span>
              </h2>
              <div className="flex flex-col gap-2">
                {cols[s]!.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400">খালি</p>}
                {cols[s]!.map((l) => (
                  <div key={l.id}>
                    <LeadRow lead={l} name={names.enabled ? names.nameOf(l.place_id) : undefined} hot={settings.hot_score} warm={settings.warm_score} showStatus={false} />
                    <select
                      className="mt-1 w-full py-1.5 text-sm"
                      value=""
                      onChange={(e) => e.target.value && void move(l, e.target.value as LeadStatus)}
                      aria-label="অন্য কলামে সরান"
                    >
                      <option value="">সরান →</option>
                      {PIPELINE_COLUMNS.filter((x) => x !== s).map((x) => (
                        <option key={x} value={x}>
                          {STATUS_LABELS[x]}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
                {(counts[s] ?? 0) > PER_COLUMN && (
                  <p className="text-center text-xs text-slate-500">আরও {bn((counts[s] ?? 0) - PER_COLUMN)}টা — লিড তালিকায় দেখুন</p>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
