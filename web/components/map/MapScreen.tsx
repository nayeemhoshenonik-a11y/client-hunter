'use client';

// ম্যাপে খোঁজা (গাইডের অংশ ৭): ট্যাপ → ব্যাসার্ধ ও ক্যাটাগরি → "এখানে খুঁজুন" → ওয়ার্কার খোঁজে → রঙিন পিন

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { APIProvider, AdvancedMarker, Map as GoogleMap, Marker, Pin, Rectangle, type MapMouseEvent } from '@vis.gl/react-google-maps';
import {
  boxAround,
  CATEGORIES,
  categoryLabel,
  isValidRect,
  MAX_SEARCH_AREA_KM2,
  RADIUS_OPTIONS,
  rectAreaKm2,
  rectFromRow,
  scoreBand,
  SCORE_COLORS,
  type Rect,
  type SiteStatus,
} from '@ch/shared';
import { PUBLIC_ENV } from '@/lib/env';
import { supabaseBrowser } from '@/lib/supabase/client';
import { one, rememberName, usePolling, useSettings } from '@/lib/hooks';
import { useToast } from '@/components/Toast';
import { bn, Button, cx, ErrorBox, GoogleAttribution, ScoreBadge, SiteBadge } from '@/components/ui';

const DHAKA = { lat: 23.8103, lng: 90.4125 };
const CUSTOM = '__custom';

type MapLead = {
  id: string;
  place_id: string;
  status: string;
  score: number | null;
  label: string | null;
  category: string | null;
  lat: number;
  lng: number;
  processed_at: string | null;
  audits: { site_status: SiteStatus } | { site_status: SiteStatus }[] | null;
};

type Req = { id: string; status: string; result: Record<string, number> | null; error: string | null };

function toBounds(r: Rect): google.maps.LatLngBoundsLiteral {
  return { south: r.low.latitude, west: r.low.longitude, north: r.high.latitude, east: r.high.longitude };
}

export function MapScreen() {
  const settings = useSettings();
  const toast = useToast();
  const params = useSearchParams();
  const mapRef = useRef<google.maps.Map | null>(null);
  const fittedArea = useRef<string | null>(null);

  const [point, setPoint] = useState<google.maps.LatLngLiteral | null>(null);
  const [radius, setRadius] = useState<number>(1);
  const [category, setCategory] = useState<string>('restaurant');
  const [customQuery, setCustomQuery] = useState('');
  const [areaLabel, setAreaLabel] = useState('');
  const [savedArea, setSavedArea] = useState<{ id: string; name: string; rect: Rect } | null>(null);
  const [bounds, setBounds] = useState<google.maps.LatLngBoundsLiteral | null>(null);
  const [leads, setLeads] = useState<MapLead[]>([]);
  const [selected, setSelected] = useState<MapLead | null>(null);
  const [selectedName, setSelectedName] = useState<string | null | undefined>(undefined);
  const [req, setReq] = useState<Req | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [mapsError, setMapsError] = useState<string | null>(null);

  // Google কী-তে সমস্যা (বিলিং বন্ধ, referrer-এ ডোমেইন নেই) হলে Google এই ফাংশন ডাকে
  useEffect(() => {
    const w = window as unknown as { gm_authFailure?: () => void };
    w.gm_authFailure = () =>
      setMapsError('Google Maps কী কাজ করছে না — Google Cloud-এ বিলিং চালু আছে কি না, আর ব্রাউজার কী-র Websites তালিকায় এই ডোমেইন আছে কি না দেখুন।');
    return () => {
      delete w.gm_authFailure;
    };
  }, []);

  const rect: Rect | null = useMemo(() => (point ? boxAround(point.lat, point.lng, radius) : (savedArea?.rect ?? null)), [point, radius, savedArea]);
  const query = category === CUSTOM ? customQuery.trim() : (CATEGORIES.find((c) => c.type === category)?.query ?? category);
  const includedType = category === CUSTOM ? null : category;

  // ---------- ?area=... হলে সেভ করা এলাকা দেখানো ----------
  const areaId = params.get('area');
  useEffect(() => {
    if (!areaId) return;
    supabaseBrowser()
      .from('saved_areas')
      .select('*')
      .eq('id', areaId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        const r = rectFromRow(data);
        setSavedArea({ id: data.id, name: data.name, rect: r });
        if (data.included_type) setCategory(data.included_type);
        else {
          setCategory(CUSTOM);
          setCustomQuery(data.query);
        }
        // ম্যাপ তৈরি থাকলে এখনই, না হলে প্রথম idle-এ জুম
        if (mapRef.current) {
          mapRef.current.fitBounds(toBounds(r), 40);
          fittedArea.current = data.id;
        }
      });
  }, [areaId]);

  // ---------- দৃশ্যমান এলাকার লিড ----------
  const loadLeads = useCallback(async () => {
    if (!bounds) return;
    const { data, error } = await supabaseBrowser()
      .from('leads')
      .select('id, place_id, status, score, label, category, lat, lng, processed_at, audits(site_status)')
      .gte('lat', bounds.south)
      .lte('lat', bounds.north)
      .gte('lng', bounds.west)
      .lte('lng', bounds.east)
      .neq('status', 'skip')
      .order('score', { ascending: false, nullsFirst: false })
      .limit(500);
    if (!error) setLeads((data ?? []) as unknown as MapLead[]);
  }, [bounds]);

  useEffect(() => {
    const t = setTimeout(() => void loadLeads(), 250);
    return () => clearTimeout(t);
  }, [loadLeads]);

  // ---------- খোঁজার অগ্রগতি ----------
  const pollProgress = useCallback(async () => {
    const sb = supabaseBrowser();
    if (req && (req.status === 'pending' || req.status === 'queued' || req.status === 'running')) {
      const { data } = await sb.from('work_requests').select('id, status, result, error').eq('id', req.id).maybeSingle();
      if (data) {
        setReq(data as Req);
        if (data.status === 'done') {
          const r = (data.result ?? {}) as Record<string, number>;
          toast.show(`${bn(r.found ?? 0)}টা ব্যবসা পাওয়া গেছে, ${bn(r.new ?? 0)}টা নতুন — যাচাই চলছে`, 'ok');
        } else if (data.status === 'error') {
          toast.show(`খোঁজায় সমস্যা: ${data.error ?? ''}`, 'error');
        }
      }
    }
    const { count } = await sb.from('leads').select('id', { count: 'exact', head: true }).is('processed_at', null).neq('status', 'skip');
    setPendingCount(count ?? 0);
    await loadLeads();
  }, [req, loadLeads, toast]);

  const active = Boolean(req && ['pending', 'queued', 'running'].includes(req.status)) || pendingCount > 0;
  usePolling(pollProgress, active ? 3000 : 20000, true);

  // ---------- কাজ ----------
  async function startSearch() {
    if (!rect) return;
    if (!query) return toast.show('কী খুঁজবেন লিখুন', 'error');
    if (!isValidRect(rect) || rectAreaKm2(rect) > MAX_SEARCH_AREA_KM2) return toast.show('এলাকা অনেক বড় — ছোট ব্যাসার্ধ নিন', 'error');
    setBusy(true);
    const { data, error } = await supabaseBrowser()
      .from('work_requests')
      .insert({ kind: 'search', payload: { rect, query, included_type: includedType, label: areaLabel.trim() || savedArea?.name || null } })
      .select('id, status, result, error')
      .single();
    setBusy(false);
    if (error) return toast.show(error.message, 'error');
    setReq(data as Req);
    toast.show('খোঁজা শুরু হয়েছে…', 'info');
  }

  async function saveArea(name: string, weekly: boolean) {
    if (!rect) return;
    const sb = supabaseBrowser();
    const { data, error } = await sb
      .from('saved_areas')
      .insert({
        name,
        query,
        included_type: includedType,
        low_lat: rect.low.latitude,
        low_lng: rect.low.longitude,
        high_lat: rect.high.latitude,
        high_lng: rect.high.longitude,
        scan_weekly: weekly,
      })
      .select('id')
      .single();
    if (error) return toast.show(error.message, 'error');
    // প্রথম স্ক্যান এখনই — যা আছে তা "দেখা" হিসেবে শিখে নেয়; পরের স্ক্যান থেকে নতুন ব্যবসা ধরা পড়বে
    await sb.from('work_requests').insert({ kind: 'scan_area', area_id: data.id });
    setShowSave(false);
    toast.show(weekly ? 'এলাকা সেভ হয়েছে — প্রতি শুক্রবার নিজে থেকে স্ক্যান হবে' : 'এলাকা সেভ হয়েছে', 'ok');
  }

  function locateMe() {
    if (!navigator.geolocation) return toast.show('এই ফোনে অবস্থান পাওয়া যাচ্ছে না', 'error');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPoint(p);
        setSavedArea(null);
        mapRef.current?.panTo(p);
        mapRef.current?.setZoom(15);
      },
      () => toast.show('অবস্থানের অনুমতি দেওয়া হয়নি', 'error'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function selectLead(l: MapLead) {
    setSelected(l);
    setSelectedName(l.label ?? undefined);
    if (!l.label) {
      const res = await fetch('/api/places/names', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ placeIds: [l.place_id] }),
      });
      if (res.ok) {
        const j = (await res.json()) as { names: Record<string, string | null> };
        const n = j.names[l.place_id] ?? null;
        rememberName(l.place_id, n);
        setSelectedName(n);
      } else setSelectedName(null);
    }
  }

  if (!PUBLIC_ENV.mapsBrowserKey) {
    return (
      <div className="pt-6">
        <ErrorBox>
          Google Maps-এর ব্রাউজার কী নেই। হোস্টিংয়ে NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ও NEXT_PUBLIC_GOOGLE_MAP_ID দিয়ে আবার ডিপ্লয় করুন (README দেখুন)।
        </ErrorBox>
      </div>
    );
  }

  const hot = settings?.hot_score;
  const warm = settings?.warm_score;
  const useAdvanced = Boolean(PUBLIC_ENV.mapId);

  return (
    <div className="fixed inset-x-0 top-0 bottom-[calc(4rem+env(safe-area-inset-bottom))]">
      <APIProvider
        apiKey={PUBLIC_ENV.mapsBrowserKey}
        language="bn"
        region="BD"
        onError={() => setMapsError('Google Maps লোড হয়নি — ইন্টারনেট সংযোগ দেখে পাতাটা আবার খুলুন।')}
      >
        <GoogleMap
          className="h-full w-full"
          {...(useAdvanced ? { mapId: PUBLIC_ENV.mapId } : {})}
          defaultCenter={DHAKA}
          defaultZoom={13}
          gestureHandling="greedy"
          disableDefaultUI
          clickableIcons={false}
          onIdle={(e) => {
            mapRef.current = e.map;
            if (savedArea && fittedArea.current !== savedArea.id) {
              fittedArea.current = savedArea.id;
              e.map.fitBounds(toBounds(savedArea.rect), 40);
              return;
            }
            const b = e.map.getBounds()?.toJSON();
            if (b) setBounds(b);
          }}
          onClick={(e: MapMouseEvent) => {
            if (e.detail.latLng) {
              setPoint(e.detail.latLng);
              setSavedArea(null);
              setSelected(null);
              setPanelOpen(true);
            }
          }}
        >
          {rect && <Rectangle bounds={toBounds(rect)} strokeColor="#4f46e5" strokeWeight={2} fillColor="#4f46e5" fillOpacity={0.08} clickable={false} />}
          {point &&
            (useAdvanced ? (
              <AdvancedMarker position={point} zIndex={1000}>
                <div className="h-4 w-4 rounded-full border-2 border-white bg-brand-600 shadow" />
              </AdvancedMarker>
            ) : (
              <Marker position={point} />
            ))}
          {leads.map((l) => {
            const color = SCORE_COLORS[scoreBand(l.score, hot, warm)];
            return useAdvanced ? (
              <AdvancedMarker key={l.id} position={{ lat: l.lat, lng: l.lng }} onClick={() => void selectLead(l)} title={l.label ?? undefined}>
                <Pin background={color} borderColor="#ffffff" glyphColor="#ffffff" scale={l.score != null && l.score >= (hot ?? 50) ? 1.1 : 0.9} />
              </AdvancedMarker>
            ) : (
              <Marker
                key={l.id}
                position={{ lat: l.lat, lng: l.lng }}
                onClick={() => void selectLead(l)}
                icon={{ path: 0 as unknown as google.maps.SymbolPath, scale: 7, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }}
              />
            );
          })}
        </GoogleMap>
      </APIProvider>

      {mapsError && (
        <div className="absolute inset-x-3 top-16 z-30">
          <ErrorBox>{mapsError}</ErrorBox>
        </div>
      )}

      {/* উপরের বোতাম */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
        <div className="pointer-events-auto rounded-xl bg-white/95 px-3 py-2 text-xs shadow">
          {savedArea ? <b>{savedArea.name}</b> : <span>ম্যাপে ট্যাপ করে জায়গা বাছুন</span>}
          {pendingCount > 0 && <div className="text-amber-700">যাচাই চলছে: {bn(pendingCount)}টা</div>}
          {!useAdvanced && <div className="text-red-600">Map ID নেই — সাধারণ পিন দেখানো হচ্ছে</div>}
        </div>
        <div className="pointer-events-auto flex gap-2">
          <button onClick={locateMe} className="rounded-xl bg-white px-3 py-2 text-sm font-semibold shadow" aria-label="আমার অবস্থান">
            📍 আমি
          </button>
          <Link href="/areas" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold shadow">
            এলাকা
          </Link>
        </div>
      </div>

      {/* পিনে ট্যাপ করলে */}
      {selected && (
        <div className="absolute inset-x-3 bottom-3 z-20 rounded-2xl bg-white p-4 shadow-xl">
          <div className="flex items-start gap-3">
            <ScoreBadge score={selected.score} hot={hot} warm={warm} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-bold">{selectedName === undefined ? 'নাম আনা হচ্ছে…' : (selectedName ?? 'নাম পাওয়া যায়নি')}</div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                {selected.category && <span>{categoryLabel(selected.category)}</span>}
                <SiteBadge status={selected.processed_at ? (one(selected.audits)?.site_status ?? null) : null} />
              </div>
              {!selected.label && <GoogleAttribution />}
            </div>
            <button onClick={() => setSelected(null)} className="px-2 text-xl text-slate-400" aria-label="বন্ধ">
              ×
            </button>
          </div>
          <Link href={`/leads/${selected.id}`} className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-brand-600 font-semibold text-white">
            লিড খুলুন
          </Link>
        </div>
      )}

      {/* খোঁজার প্যানেল */}
      {!selected && rect && (
        <div className="absolute inset-x-0 bottom-0 z-10 rounded-t-3xl bg-white p-4 shadow-[0_-8px_30px_rgba(0,0,0,0.12)]">
          <button className="mx-auto mb-2 block h-1.5 w-12 rounded-full bg-slate-300" onClick={() => setPanelOpen((x) => !x)} aria-label="প্যানেল ছোট/বড়" />
          {panelOpen && (
            <div className="flex flex-col gap-3">
              {!savedArea && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-600">ব্যাসার্ধ</span>
                  {RADIUS_OPTIONS.map((r) => (
                    <button
                      key={r}
                      onClick={() => setRadius(r)}
                      className={cx('min-h-10 flex-1 rounded-xl border text-sm font-semibold', radius === r ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300')}
                    >
                      {bn(r)} কিমি
                    </button>
                  ))}
                </div>
              )}
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="ক্যাটাগরি">
                {CATEGORIES.map((c) => (
                  <option key={c.type} value={c.type}>
                    {c.bn}
                  </option>
                ))}
                <option value={CUSTOM}>নিজে লিখুন…</option>
              </select>
              {category === CUSTOM && (
                <input value={customQuery} onChange={(e) => setCustomQuery(e.target.value)} placeholder="যেমন: coaching center, kacchi" maxLength={200} />
              )}
              {!savedArea && (
                <input value={areaLabel} onChange={(e) => setAreaLabel(e.target.value)} placeholder="এলাকার নাম (ঐচ্ছিক), যেমন: মিরপুর ১০" maxLength={120} />
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={startSearch} loading={busy || (req ? ['pending', 'queued', 'running'].includes(req.status) : false)}>
                  এখানে খুঁজুন
                </Button>
                <Button variant="secondary" onClick={() => setShowSave(true)} disabled={!!savedArea}>
                  এলাকা সেভ
                </Button>
              </div>
              {req && (
                <p className="text-center text-xs text-slate-500">
                  {req.status === 'done'
                    ? `পাওয়া গেছে ${bn(req.result?.found ?? 0)}টা · নতুন ${bn(req.result?.new ?? 0)}টা · আর-যোগাযোগ-নয় ${bn(req.result?.blocked ?? 0)}টা`
                    : req.status === 'error'
                      ? `সমস্যা: ${req.error ?? ''}`
                      : 'Google-এ খোঁজা চলছে…'}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {showSave && rect && (
        <SaveAreaDialog
          defaultName={`${areaLabel.trim() || 'এলাকা'} – ${category === CUSTOM ? customQuery : categoryLabel(category)}`}
          onCancel={() => setShowSave(false)}
          onSave={saveArea}
        />
      )}
    </div>
  );
}

function SaveAreaDialog({ defaultName, onCancel, onSave }: { defaultName: string; onCancel: () => void; onSave: (name: string, weekly: boolean) => Promise<void> }) {
  const [name, setName] = useState(defaultName);
  const [weekly, setWeekly] = useState(true);
  const [saving, setSaving] = useState(false);
  // ম্যাপের ভেতরে রাখলে নিচের ট্যাব বার "সেভ" বোতাম ঢেকে দেয় — তাই পাতার একদম ওপরে
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h2 className="mb-3 text-lg font-bold">এলাকা সেভ করুন</h2>
        <div className="flex flex-col gap-3">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="এলাকার নাম" />
          <label className="flex items-center gap-2 font-normal">
            <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
            প্রতি সপ্তাহে নিজে থেকে স্ক্যান (নতুন ব্যবসা অ্যালার্ট)
          </label>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={onCancel}>
              বাতিল
            </Button>
            <Button
              loading={saving}
              disabled={!name.trim()}
              onClick={async () => {
                setSaving(true);
                await onSave(name.trim(), weekly);
                setSaving(false);
              }}
            >
              সেভ
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
