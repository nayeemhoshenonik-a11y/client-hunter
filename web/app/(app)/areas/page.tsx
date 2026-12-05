'use client';

// সেভ করা এলাকা: সাপ্তাহিক স্ক্যান চালু/বন্ধ, এখনই স্ক্যান, মোছা

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { categoryLabel, formatDhaka, type SavedAreaRow } from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { usePolling, useRunEffect } from '@/lib/hooks';
import { useToast } from '@/components/Toast';
import { bn, Button, Card, Empty, ErrorBox, LinkButton, Loading, PageHeader } from '@/components/ui';

type Area = SavedAreaRow & { lead_count: number; new_count: number; scanning: boolean; last_error: string | null };

export default function AreasPage() {
  const toast = useToast();
  const [areas, setAreas] = useState<Area[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data, error } = await sb.from('saved_areas').select('*').order('created_at', { ascending: false });
    if (error) return setError(error.message);
    const out: Area[] = [];
    for (const a of (data ?? []) as SavedAreaRow[]) {
      const [all, fresh, reqs] = await Promise.all([
        sb.from('leads').select('id', { count: 'exact', head: true }).eq('area_id', a.id),
        sb.from('leads').select('id', { count: 'exact', head: true }).eq('area_id', a.id).eq('is_new_business', true).eq('status', 'new'),
        sb.from('work_requests').select('status, error').eq('area_id', a.id).order('created_at', { ascending: false }).limit(1),
      ]);
      const last = (reqs.data ?? [])[0] as { status: string; error: string | null } | undefined;
      out.push({
        ...a,
        lead_count: all.count ?? 0,
        new_count: fresh.count ?? 0,
        scanning: Boolean(last && ['pending', 'queued', 'running'].includes(last.status)),
        last_error: last?.status === 'error' ? last.error : null,
      });
    }
    setError(null);
    setAreas(out);
  }, []);

  useRunEffect(load);
  usePolling(load, 4000, Boolean(areas?.some((a) => a.scanning)));

  async function toggle(a: Area) {
    const { error } = await supabaseBrowser().from('saved_areas').update({ scan_weekly: !a.scan_weekly }).eq('id', a.id);
    if (error) toast.show(error.message, 'error');
    else await load();
  }
  async function scanNow(a: Area) {
    const { error } = await supabaseBrowser().from('work_requests').insert({ kind: 'scan_area', area_id: a.id });
    if (error) return toast.show(error.message, 'error');
    toast.show('স্ক্যান শুরু হয়েছে…', 'info');
    await load();
  }
  async function remove(a: Area) {
    if (!window.confirm(`"${a.name}" মুছবেন? এই এলাকার লিডগুলো থাকবে।`)) return;
    const { error } = await supabaseBrowser().from('saved_areas').delete().eq('id', a.id);
    if (error) toast.show(error.message, 'error');
    else await load();
  }

  return (
    <>
      <PageHeader title="সেভ করা এলাকা" subtitle="প্রতি শুক্রবার রাত ৩টায় নিজে থেকে স্ক্যান" right={<LinkButton href="/map" size="sm">+ ম্যাপ থেকে</LinkButton>} />
      {error && <ErrorBox>{error}</ErrorBox>}
      {!areas ? (
        <Loading />
      ) : areas.length === 0 ? (
        <Empty>
          কোনো এলাকা সেভ নেই। ম্যাপে জায়গা বেছে &quot;এলাকা সেভ&quot; চাপুন — তারপর প্রতি সপ্তাহে নতুন ব্যবসা নিজে থেকে ধরা পড়বে।
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {areas.map((a) => (
            <Card key={a.id}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate font-bold">{a.name}</h2>
                  <p className="text-xs text-slate-500">
                    {categoryLabel(a.included_type ?? a.query)} · শেষ স্ক্যান: {a.last_scanned_at ? formatDhaka(a.last_scanned_at) : 'হয়নি'}
                  </p>
                  <p className="mt-1 text-sm">
                    <Link href={`/leads?area=${a.id}`} className="font-semibold text-brand-700">
                      {bn(a.lead_count)}টা লিড
                    </Link>
                    {a.new_count > 0 && <span className="ml-2 rounded bg-emerald-100 px-1.5 text-xs font-semibold text-emerald-800">{bn(a.new_count)}টা নতুন ব্যবসা</span>}
                  </p>
                  {a.last_error && <p className="mt-1 text-xs text-red-600">শেষ স্ক্যানে সমস্যা: {a.last_error}</p>}
                </div>
                <label className="flex shrink-0 items-center gap-2 text-xs font-normal">
                  <input type="checkbox" checked={a.scan_weekly} onChange={() => void toggle(a)} />
                  সাপ্তাহিক
                </label>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <Button size="sm" variant="secondary" onClick={() => void scanNow(a)} loading={a.scanning}>
                  {a.scanning ? 'চলছে' : 'এখনই স্ক্যান'}
                </Button>
                <LinkButton size="sm" variant="secondary" href={`/map?area=${a.id}`}>
                  ম্যাপে
                </LinkButton>
                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => void remove(a)}>
                  মুছুন
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
