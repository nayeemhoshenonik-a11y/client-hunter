'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { normalizeSettings, type AppSettings, type AuditRow, type LeadRow } from '@ch/shared';
import { supabaseBrowser } from './supabase/client';

// ---------- সেটিংস ----------
let settingsCache: { s: AppSettings; at: number } | null = null;

export function invalidateSettings() {
  settingsCache = null;
}

export function useSettings(): AppSettings | null {
  const [s, setS] = useState<AppSettings | null>(settingsCache?.s ?? null);
  useEffect(() => {
    if (settingsCache && Date.now() - settingsCache.at < 60_000) return;
    let alive = true;
    supabaseBrowser()
      .from('app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        const v = normalizeSettings(data);
        settingsCache = { s: v, at: Date.now() };
        if (alive) setS(v);
      });
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

// ---------- ডেটা লোড: মাউন্ট/বদলের পর একবার চালানো (ইফেক্টের ভেতরে সরাসরি setState এড়াতে) ----------
export function useRunEffect(fn: () => unknown) {
  useEffect(() => {
    const t = setTimeout(() => void fn(), 0);
    return () => clearTimeout(t);
  }, [fn]);
}

// ---------- এখনকার সময় (প্রতি মিনিটে হালনাগাদ) ----------
let nowValue = Date.now();
const nowSubs = new Set<() => void>();
let nowTimer: ReturnType<typeof setInterval> | null = null;
function subscribeNow(cb: () => void) {
  nowSubs.add(cb);
  if (!nowTimer) {
    nowTimer = setInterval(() => {
      nowValue = Date.now();
      nowSubs.forEach((f) => f());
    }, 60_000);
  }
  return () => {
    nowSubs.delete(cb);
    if (!nowSubs.size && nowTimer) {
      clearInterval(nowTimer);
      nowTimer = null;
    }
  };
}
export function useNow(): number {
  return useSyncExternalStore(
    subscribeNow,
    () => nowValue,
    () => nowValue,
  );
}

// ---------- পোলিং ----------
export function usePolling(fn: () => void | Promise<void>, ms: number, enabled = true) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  }, [fn]);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        try {
          await ref.current();
        } catch {
          /* পরের বার */
        }
      }
      timer = setTimeout(loop, ms);
    };
    timer = setTimeout(loop, ms);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ms, enabled]);
}

// ---------- Google-এর নাম (চাইলে) — শুধু এই সেশনের মেমরিতে, কোথাও জমা নয় ----------
const nameCache = new Map<string, { name: string | null; at: number }>();
const NAME_TTL = 30 * 60 * 1000;
let namesEnabledThisSession = false;

export function useNames(placeIds: string[]) {
  const [, force] = useState(0);
  const [loading, setLoading] = useState(false);
  const [enabled, setEnabled] = useState(namesEnabledThisSession);
  const key = placeIds.join(',');

  const load = useCallback(async (ids: string[]) => {
    const need = ids.filter((id) => {
      const c = nameCache.get(id);
      return !c || Date.now() - c.at > NAME_TTL;
    });
    if (!need.length) return;
    setLoading(true);
    try {
      for (let i = 0; i < need.length; i += 30) {
        const res = await fetch('/api/places/names', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ placeIds: need.slice(i, i + 30) }),
        });
        if (!res.ok) break;
        const j = (await res.json()) as { names: Record<string, string | null> };
        for (const [id, name] of Object.entries(j.names)) nameCache.set(id, { name, at: Date.now() });
      }
    } finally {
      setLoading(false);
      force((x) => x + 1);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !key) return;
    const t = setTimeout(() => void load(key.split(',')), 0);
    return () => clearTimeout(t);
  }, [enabled, key, load]);

  const enable = useCallback(() => {
    namesEnabledThisSession = true;
    setEnabled(true);
  }, []);

  const nameOf = (id: string): string | null | undefined => nameCache.get(id)?.name;
  return { nameOf, enable, enabled, loading };
}

export function rememberName(placeId: string, name: string | null) {
  nameCache.set(placeId, { name, at: Date.now() });
}

// ---------- লিড ও অডিট ----------
export type LeadListItem = Pick<
  LeadRow,
  | 'id'
  | 'place_id'
  | 'status'
  | 'score'
  | 'score_reasons'
  | 'skip_reason'
  | 'is_new_business'
  | 'category'
  | 'area_label'
  | 'label'
  | 'next_followup_at'
  | 'created_at'
  | 'processed_at'
  | 'process_error'
  | 'lat'
  | 'lng'
> & { audits: Pick<AuditRow, 'site_status' | 'final_url'> | Pick<AuditRow, 'site_status' | 'final_url'>[] | null };

export const LEAD_LIST_SELECT =
  'id, place_id, status, score, score_reasons, skip_reason, is_new_business, category, area_label, label, next_followup_at, created_at, processed_at, process_error, lat, lng, audits(site_status, final_url)';

/** PostgREST এক-এক সম্পর্কে অবজেক্ট দেয়, কখনো অ্যারে — দুটোই সামলানো */
export function one<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}
