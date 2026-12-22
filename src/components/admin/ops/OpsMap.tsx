'use client';
// Operations map: bikes (online / offline / locked), swap stations, road reports and
// geofences. Uses the Google Maps key from Admin → Integrations (same as the Fleet map).
import { useEffect, useRef, useState } from 'react';

type LatLng = { lat: number; lng: number };
export type OpsMapData = {
  bikes: { lat: number; lng: number; online: boolean; chassis: string | null; locked: boolean | null; charge: number | null; at: string | null }[];
  cabinets: { lat: number; lng: number; name: string; online: boolean }[];
  hazards: { lat: number; lng: number; status: string }[];
  zones?: { name: string; lat: number; lng: number; radiusM: number; kind: string }[];
};

/* Minimal typings for the parts of the Maps API used here. */
interface GMap { fitBounds(b: unknown, pad?: number): void; setCenter(c: LatLng): void; setZoom(z: number): void }
interface GOverlay { setMap(m: GMap | null): void; addListener?(e: string, h: () => void): void }
interface GInfo { setContent(c: HTMLElement): void; open(o: { map: GMap; anchor: GOverlay }): void }
interface Maps {
  Map: new (el: HTMLElement, o: Record<string, unknown>) => GMap;
  Marker: new (o: Record<string, unknown>) => GOverlay;
  Circle: new (o: Record<string, unknown>) => GOverlay;
  InfoWindow: new () => GInfo;
  LatLngBounds: new () => { extend(p: LatLng): void; isEmpty(): boolean };
  SymbolPath: { CIRCLE: number };
}
const maps = () => (window as unknown as { google?: { maps?: Maps } }).google?.maps;

let loading: Promise<void> | null = null;
function load(key: string) {
  if (maps()?.Map) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const cb = '__dandoevOpsMapReady';
    (window as unknown as Record<string, () => void>)[cb] = () => resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => { loading = null; reject(new Error('Google Maps failed to load')); };
    document.head.appendChild(s);
  });
  return loading;
}

const LAGOS = { lat: 6.5244, lng: 3.3792 };
// Calm, low-contrast base so the fleet stands out.
const STYLE = [
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ saturation: -100 }, { lightness: 20 }] },
  { featureType: 'landscape', stylers: [{ saturation: -100 }, { lightness: 30 }] },
  { featureType: 'water', stylers: [{ color: '#d6e2ea' }] },
];

export default function OpsMap({ data, height = 360 }: { data: OpsMapData | null; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<GMap | null>(null);
  const overlays = useRef<GOverlay[]>([]);
  const info = useRef<GInfo | null>(null);
  const fitted = useRef(false);
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    fetch('/api/admin/maps-config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setKey(d?.data?.apiKey || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || null))
      .catch(() => setKey(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || null));
  }, []);

  useEffect(() => {
    if (!key || !el.current) return;
    let off = false;
    load(key).then(() => {
      const m = maps();
      if (off || !m || !el.current) return;
      map.current = new m.Map(el.current, { center: LAGOS, zoom: 11, disableDefaultUI: true, zoomControl: true, styles: STYLE, clickableIcons: false });
      info.current = new m.InfoWindow();
      setReady(true);
    }).catch((e) => setErr((e as Error).message));
    return () => { off = true; };
  }, [key]);

  useEffect(() => {
    const m = maps();
    if (!ready || !m || !map.current || !data) return;
    overlays.current.forEach((o) => o.setMap(null));
    overlays.current = [];
    const bounds = new m.LatLngBounds();
    const pop = (anchor: GOverlay, lines: string[]) => anchor.addListener?.('click', () => {
      const root = document.createElement('div');
      root.style.cssText = 'font-size:13px;min-width:150px';
      lines.forEach((t, i) => { const d = document.createElement('div'); d.textContent = t; if (i === 0) d.style.fontWeight = '700'; root.appendChild(d); });
      info.current?.setContent(root);
      info.current?.open({ map: map.current!, anchor });
    });

    for (const z of data.zones ?? []) {
      overlays.current.push(new m.Circle({
        map: map.current, center: { lat: z.lat, lng: z.lng }, radius: z.radiusM, clickable: false,
        strokeColor: z.kind === 'keep_out' ? '#B42318' : '#344054', strokeOpacity: 0.5, strokeWeight: 1,
        fillColor: z.kind === 'keep_out' ? '#B42318' : '#344054', fillOpacity: 0.05,
      }));
    }
    for (const h of data.hazards) {
      const mk = new m.Marker({ map: map.current, position: h, title: 'Road report', icon: { path: m.SymbolPath.CIRCLE, scale: 7, fillColor: h.status === 'active' ? '#D97706' : '#FBBF24', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
      overlays.current.push(mk);
      pop(mk, ['Road report', h.status === 'active' ? 'Live alert' : 'Waiting for review']);
    }
    for (const c of data.cabinets) {
      const mk = new m.Marker({ map: map.current, position: c, title: c.name, zIndex: 50, icon: { path: 'M -6 -6 L 6 -6 L 6 6 L -6 6 Z', scale: 1.1, fillColor: c.online ? '#101828' : '#98A2B3', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
      overlays.current.push(mk);
      pop(mk, [c.name, c.online ? 'Station online' : 'Station offline']);
      bounds.extend(c);
    }
    for (const b of data.bikes) {
      const color = !b.online ? '#98A2B3' : b.locked ? '#9A6400' : '#1B7F4B';
      const mk = new m.Marker({ map: map.current, position: b, title: b.chassis ?? 'Bike', zIndex: 80, icon: { path: m.SymbolPath.CIRCLE, scale: 5.5, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
      overlays.current.push(mk);
      pop(mk, [b.chassis ?? 'Bike', b.online ? 'Online' : 'Offline', b.locked ? 'Locked' : 'Unlocked', b.charge != null ? `Charge ${b.charge}%` : 'Charge —', b.at ? `Seen ${new Date(b.at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}` : '']);
      bounds.extend(b);
    }
    if (!fitted.current && !bounds.isEmpty()) { map.current.fitBounds(bounds, 48); fitted.current = true; }
  }, [ready, data]);

  const legend = [['#1B7F4B', 'Bike online'], ['#9A6400', 'Locked'], ['#98A2B3', 'Offline'], ['#101828', 'Station'], ['#D97706', 'Road report']];
  return (
    <div style={{ position: 'relative' }}>
      <div ref={el} style={{ height, width: '100%', background: 'var(--gray-100, #F2F4F7)' }} />
      {(key === null || err) && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13, color: 'var(--gray-500)', textAlign: 'center', padding: 20 }}>
          {err || 'Add the Google Maps key under Integrations to see the map.'}
        </div>
      )}
      <div style={{ position: 'absolute', left: 12, bottom: 12, display: 'flex', gap: 10, flexWrap: 'wrap', background: 'rgba(255,255,255,0.92)', padding: '6px 10px', borderRadius: 8, fontSize: 12, boxShadow: '0 1px 4px rgba(16,24,40,.08)' }}>
        {legend.map(([c, l]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span style={{ width: 9, height: 9, borderRadius: l === 'Station' ? 2 : 999, background: c }} />{l}</span>)}
      </div>
    </div>
  );
}
