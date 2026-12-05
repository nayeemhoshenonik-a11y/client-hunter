'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CATEGORIES, SITE_LABELS, SITE_STATUSES, STATUS_LABELS, type LeadStatus } from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { LEAD_LIST_SELECT, useNames, useSettings, type LeadListItem, useRunEffect } from '@/lib/hooks';
import { LeadRow, NamesButton } from './LeadRow';
import { bn, Button, Empty, ErrorBox, Loading, PageHeader } from './ui';

const PAGE = 20;

type Filters = {
  status: string; // active | all | একটা স্ট্যাটাস
  band: string; // '' | hot | warm | cold
  site: string;
  category: string;
  area: string;
  newBiz: boolean;
  sort: 'score' | 'newest' | 'followup';
  q: string;
};

function readFilters(sp: URLSearchParams): Filters {
  return {
    status: sp.get('status') ?? 'active',
    band: sp.get('band') ?? '',
    site: sp.get('site') ?? '',
    category: sp.get('category') ?? '',
    area: sp.get('area') ?? '',
    newBiz: sp.get('new') === '1',
    sort: (sp.get('sort') as Filters['sort']) ?? 'score',
    q: sp.get('q') ?? '',
  };
}

export function LeadsScreen() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const settings = useSettings();
  const f = useMemo(() => readFilters(new URLSearchParams(sp.toString())), [sp]);
  const [rows, setRows] = useState<LeadListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [areas, setAreas] = useState<{ id: string; name: string }[]>([]);
  const [showFilters, setShowFilters] = useState(false);

  function setParam(k: string, v: string) {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    setLimit(PAGE);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  }

  useEffect(() => {
    supabaseBrowser()
      .from('saved_areas')
      .select('id, name')
      .order('name')
      .then(({ data }) => setAreas(data ?? []));
  }, []);

  const load = useCallback(async () => {
    if (!settings) return;
    const sb = supabaseBrowser();
    // সাইটের অবস্থা দিয়ে ছাঁকতে audits-এর সঙ্গে inner join
    const select = f.site ? LEAD_LIST_SELECT.replace('audits(', 'audits!inner(') : LEAD_LIST_SELECT;
    let q = sb.from('leads').select(select, { count: 'exact' });
    if (f.status === 'active') q = q.in('status', ['new', 'contacted', 'replied', 'meeting']);
    else if (f.status !== 'all') q = q.eq('status', f.status);
    if (f.band === 'hot') q = q.gte('score', settings.hot_score);
    if (f.band === 'warm') q = q.gte('score', settings.warm_score).lt('score', settings.hot_score);
    if (f.band === 'cold') q = q.lt('score', settings.warm_score);
    if (f.site) q = q.eq('audits.site_status', f.site);
    if (f.category) q = q.eq('category', f.category);
    if (f.area) q = q.eq('area_id', f.area);
    if (f.newBiz) q = q.eq('is_new_business', true);
    if (f.q.trim()) q = q.or(`label.ilike.%${f.q.trim().replace(/[%,()]/g, '')}%,notes.ilike.%${f.q.trim().replace(/[%,()]/g, '')}%`);
    if (f.sort === 'score') q = q.order('score', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
    if (f.sort === 'newest') q = q.order('created_at', { ascending: false });
    if (f.sort === 'followup') q = q.order('next_followup_at', { ascending: true, nullsFirst: false });
    const { data, error, count } = await q.range(0, limit - 1);
    if (error) {
      setError(error.message);
      return;
    }
    setError(null);
    setRows(data as unknown as LeadListItem[]);
    setTotal(count ?? 0);
  }, [f, limit, settings]);

  useRunEffect(load);

  const names = useNames(useMemo(() => (rows ?? []).filter((l) => !l.label).map((l) => l.place_id), [rows]));
  const activeFilterCount = [f.band, f.site, f.category, f.area, f.newBiz ? '1' : '', f.status !== 'active' ? '1' : ''].filter(Boolean).length;

  return (
    <>
      <PageHeader
        title="লিড"
        subtitle={rows ? `${bn(total)}টা` : undefined}
        right={<NamesButton enabled={names.enabled} loading={names.loading} onClick={names.enable} />}
      />
      <div className="mb-3 flex gap-2">
        <input
          className="min-w-0 flex-1"
          type="search"
          placeholder="নিজের দেওয়া নাম বা নোটে খুঁজুন"
          defaultValue={f.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setParam('q', (e.target as HTMLInputElement).value);
          }}
          onBlur={(e) => e.target.value !== f.q && setParam('q', e.target.value)}
        />
        <Button variant="secondary" onClick={() => setShowFilters((x) => !x)}>
          ফিল্টার{activeFilterCount ? ` (${bn(activeFilterCount)})` : ''}
        </Button>
      </div>

      {showFilters && (
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-3">
          <select value={f.status} onChange={(e) => setParam('status', e.target.value === 'active' ? '' : e.target.value)} aria-label="স্ট্যাটাস">
            <option value="active">সক্রিয় সব</option>
            <option value="all">সব (বাতিল/বাদসহ)</option>
            {(Object.keys(STATUS_LABELS) as LeadStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select value={f.band} onChange={(e) => setParam('band', e.target.value)} aria-label="স্কোর">
            <option value="">সব স্কোর</option>
            <option value="hot">গরম</option>
            <option value="warm">মাঝারি</option>
            <option value="cold">পরে</option>
          </select>
          <select value={f.site} onChange={(e) => setParam('site', e.target.value)} aria-label="ওয়েবসাইট">
            <option value="">সব ওয়েবসাইট অবস্থা</option>
            {SITE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {SITE_LABELS[s]}
              </option>
            ))}
          </select>
          <select value={f.category} onChange={(e) => setParam('category', e.target.value)} aria-label="ক্যাটাগরি">
            <option value="">সব ক্যাটাগরি</option>
            {CATEGORIES.map((c) => (
              <option key={c.type} value={c.type}>
                {c.bn}
              </option>
            ))}
          </select>
          <select value={f.area} onChange={(e) => setParam('area', e.target.value)} aria-label="এলাকা">
            <option value="">সব এলাকা</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select value={f.sort} onChange={(e) => setParam('sort', e.target.value === 'score' ? '' : e.target.value)} aria-label="সাজানো">
            <option value="score">স্কোর বেশি আগে</option>
            <option value="newest">নতুন আগে</option>
            <option value="followup">ফলো-আপ আগে</option>
          </select>
          <label className="col-span-2 flex items-center gap-2 font-normal">
            <input type="checkbox" checked={f.newBiz} onChange={(e) => setParam('new', e.target.checked ? '1' : '')} />
            শুধু নতুন ব্যবসা
          </label>
          {activeFilterCount > 0 && (
            <Button variant="ghost" className="col-span-2" onClick={() => router.replace(pathname)}>
              সব ফিল্টার মুছুন
            </Button>
          )}
        </div>
      )}

      {error && <ErrorBox>{error}</ErrorBox>}
      {!rows ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty>এই ফিল্টারে কোনো লিড নেই।</Empty>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((l) => (
            <LeadRow key={l.id} lead={l} name={names.enabled ? names.nameOf(l.place_id) : undefined} hot={settings?.hot_score} warm={settings?.warm_score} />
          ))}
          {rows.length < total && (
            <Button variant="secondary" onClick={() => setLimit((x) => x + PAGE)}>
              আরও দেখান ({bn(total - rows.length)}টা বাকি)
            </Button>
          )}
        </div>
      )}
    </>
  );
}
