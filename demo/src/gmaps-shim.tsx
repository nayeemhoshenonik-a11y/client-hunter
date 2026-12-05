'use client';

// ডেমোতে Google Maps-এর বদলে OpenStreetMap (Leaflet) — Google-এর কী ছাড়াই ম্যাপ চলে।
// অ্যাপের ম্যাপ-স্ক্রিন যে কয়টা অংশ ব্যবহার করে (@vis.gl/react-google-maps-এর APIProvider, Map,
// AdvancedMarker, Marker, Pin, Rectangle) সেগুলোর একই নামের ছোট সংস্করণ, যাতে আসল স্ক্রিনের কোড না বদলায়।

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';

type LeafletNS = typeof Leaflet;
let leafletPromise: Promise<LeafletNS> | null = null;
function loadLeaflet(): Promise<LeafletNS> {
  leafletPromise ??= import('leaflet').then((m) => ((m as unknown as { default?: LeafletNS }).default ?? (m as unknown as LeafletNS)));
  return leafletPromise;
}

type Ctx = { L: LeafletNS; map: Leaflet.Map };
const MapCtx = createContext<Ctx | null>(null);

export type MapMouseEvent = { detail: { latLng: google.maps.LatLngLiteral | null } };
export type MapEvent = { map: google.maps.Map };

export function APIProvider({ children }: { apiKey: string; language?: string; region?: string; onError?: (e: unknown) => void; children?: ReactNode }) {
  return <>{children}</>;
}

/** Google Map-এর যে কয়টা ফাংশন অ্যাপ ডাকে */
function adapter(map: Leaflet.Map): google.maps.Map {
  const a = {
    getBounds: () => {
      const b = map.getBounds();
      return { toJSON: () => ({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }) };
    },
    fitBounds: (b: google.maps.LatLngBoundsLiteral, padding?: number) =>
      map.fitBounds(
        [
          [b.south, b.west],
          [b.north, b.east],
        ],
        { padding: [padding ?? 0, padding ?? 0] },
      ),
    panTo: (p: google.maps.LatLngLiteral) => map.panTo([p.lat, p.lng]),
    setZoom: (z: number) => map.setZoom(z),
    getZoom: () => map.getZoom(),
  };
  return a as unknown as google.maps.Map;
}

type MapProps = {
  className?: string;
  style?: CSSProperties;
  defaultCenter: google.maps.LatLngLiteral;
  defaultZoom: number;
  mapId?: string;
  gestureHandling?: string;
  disableDefaultUI?: boolean;
  clickableIcons?: boolean;
  onIdle?: (e: MapEvent) => void;
  onClick?: (e: MapMouseEvent) => void;
  children?: ReactNode;
};

export function Map({ className, style, defaultCenter, defaultZoom, onIdle, onClick, children }: MapProps) {
  const el = useRef<HTMLDivElement>(null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const idleRef = useRef(onIdle);
  const clickRef = useRef(onClick);
  useEffect(() => {
    idleRef.current = onIdle;
    clickRef.current = onClick;
  });

  useEffect(() => {
    let alive = true;
    let map: Leaflet.Map | null = null;
    void loadLeaflet().then((L) => {
      if (!alive || !el.current) return;
      map = L.map(el.current, { zoomControl: false, attributionControl: true }).setView([defaultCenter.lat, defaultCenter.lng], defaultZoom);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      }).addTo(map);
      const m = map;
      const idle = () => idleRef.current?.({ map: adapter(m) });
      m.on('moveend', idle);
      m.on('click', (e: Leaflet.LeafletMouseEvent) => clickRef.current?.({ detail: { latLng: { lat: e.latlng.lat, lng: e.latlng.lng } } }));
      setCtx({ L, map: m });
      setTimeout(idle, 0);
    });
    return () => {
      alive = false;
      map?.remove();
    };
    // ম্যাপ একবারই তৈরি হয় (Google-এর defaultCenter/defaultZoom-এর মতো)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      {/* isolation: Leaflet-এর ভেতরের z-index যেন অ্যাপের বোতাম ঢেকে না দেয় */}
      <div ref={el} className={className} style={{ position: 'relative', zIndex: 0, isolation: 'isolate', background: '#e5e7eb', ...style }} />
      {ctx && <MapCtx.Provider value={ctx}>{children}</MapCtx.Provider>}
    </>
  );
}

function toLL(b: google.maps.LatLngBoundsLiteral): Leaflet.LatLngBoundsExpression {
  return [
    [b.south, b.west],
    [b.north, b.east],
  ];
}

export function Rectangle({
  bounds,
  strokeColor = '#4f46e5',
  strokeWeight = 2,
  fillColor = '#4f46e5',
  fillOpacity = 0.1,
}: {
  bounds: google.maps.LatLngBoundsLiteral;
  strokeColor?: string;
  strokeWeight?: number;
  fillColor?: string;
  fillOpacity?: number;
  clickable?: boolean;
}) {
  const ctx = useContext(MapCtx);
  const { south, west, north, east } = bounds;
  useEffect(() => {
    if (!ctx) return;
    const r = ctx.L.rectangle(toLL({ south, west, north, east }), { color: strokeColor, weight: strokeWeight, fillColor, fillOpacity, interactive: false }).addTo(ctx.map);
    return () => {
      r.remove();
    };
  }, [ctx, south, west, north, east, strokeColor, strokeWeight, fillColor, fillOpacity]);
  return null;
}

export function AdvancedMarker({
  position,
  zIndex,
  onClick,
  title,
  children,
}: {
  position: google.maps.LatLngLiteral;
  zIndex?: number;
  onClick?: () => void;
  title?: string;
  children?: ReactNode;
}) {
  const ctx = useContext(MapCtx);
  // পিনের ভেতরের অংশ এই div-এ আঁকা হয়; Leaflet div-টাকে ম্যাপে বসায় (শুধু ব্রাউজারে — ম্যাপ তৈরির পরেই এটা আঁকা হয়)
  const [el] = useState<HTMLElement | null>(() => (typeof document === 'undefined' ? null : document.createElement('div')));
  const clickRef = useRef(onClick);
  useEffect(() => {
    clickRef.current = onClick;
  });
  const { lat, lng } = position;
  const clickable = Boolean(onClick);
  useEffect(() => {
    if (!ctx || !el) return;
    const icon = ctx.L.divIcon({ html: el, className: 'demo-marker', iconSize: [0, 0] });
    const m = ctx.L.marker([lat, lng], { icon, zIndexOffset: zIndex ?? 0, title, keyboard: false, bubblingMouseEvents: false }).addTo(ctx.map);
    m.on('click', () => clickRef.current?.());
    return () => {
      m.remove();
    };
  }, [ctx, el, lat, lng, zIndex, title]);
  if (!el) return null;
  // Google-এর মতো: পিনের নিচের মাঝখান জায়গাটার ওপর
  return createPortal(
    <div style={{ position: 'absolute', left: 0, top: 0, transform: 'translate(-50%,-100%)', whiteSpace: 'nowrap', cursor: clickable ? 'pointer' : 'default' }}>{children}</div>,
    el,
  );
}

export function Pin({ background = '#ea4335', borderColor = '#ffffff', glyphColor = '#ffffff', scale = 1 }: { background?: string; borderColor?: string; glyphColor?: string; scale?: number }) {
  return (
    <svg width={26 * scale} height={37 * scale} viewBox="0 0 26 37" style={{ display: 'block', filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,.35))' }} aria-hidden>
      <path d="M13 36C13 36 1 22.5 1 13a12 12 0 0 1 24 0c0 9.5-12 23-12 23z" fill={background} stroke={borderColor} strokeWidth="1.5" />
      <circle cx="13" cy="13" r="4.5" fill={glyphColor} />
    </svg>
  );
}

export function Marker({
  position,
  onClick,
  icon,
}: {
  position: google.maps.LatLngLiteral;
  onClick?: () => void;
  icon?: { path?: unknown; scale?: number; fillColor?: string; fillOpacity?: number; strokeColor?: string; strokeWeight?: number };
}) {
  const ctx = useContext(MapCtx);
  const clickRef = useRef(onClick);
  useEffect(() => {
    clickRef.current = onClick;
  });
  const { lat, lng } = position;
  const { scale = 8, fillColor = '#4f46e5', fillOpacity = 1, strokeColor = '#ffffff', strokeWeight = 2 } = icon ?? {};
  useEffect(() => {
    if (!ctx) return;
    const m = ctx.L.circleMarker([lat, lng], { radius: scale, fillColor, fillOpacity, color: strokeColor, weight: strokeWeight, bubblingMouseEvents: false }).addTo(ctx.map);
    m.on('click', () => clickRef.current?.());
    return () => {
      m.remove();
    };
  }, [ctx, lat, lng, scale, fillColor, fillOpacity, strokeColor, strokeWeight]);
  return null;
}
