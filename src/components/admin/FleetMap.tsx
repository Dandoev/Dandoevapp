'use client';

import { useEffect, useRef, useState } from 'react';

// Minimal typings for the parts of the Google Maps JavaScript API used here
// (the full @types/google.maps package is large and slows down builds).
type LatLngLiteral = { lat: number; lng: number };
interface GMap {
  setCenter(c: LatLngLiteral): void;
  setZoom(z: number): void;
  fitBounds(b: GLatLngBounds, padding?: number): void;
}
interface GMarker {
  setMap(m: GMap | null): void;
  addListener(event: 'click', handler: () => void): void;
}
interface GInfoWindow {
  setContent(c: HTMLElement): void;
  open(opts: { map: GMap; anchor: GMarker }): void;
}
interface GLatLngBounds {
  extend(p: LatLngLiteral): void;
  getCenter(): LatLngLiteral;
}
interface GoogleMapsApi {
  Map: new (el: HTMLElement, opts: Record<string, unknown>) => GMap;
  Marker: new (opts: Record<string, unknown>) => GMarker;
  InfoWindow: new () => GInfoWindow;
  LatLngBounds: new () => GLatLngBounds;
  SymbolPath: { CIRCLE: number };
}
function mapsApi(): GoogleMapsApi | undefined {
  return (window as unknown as { google?: { maps?: GoogleMapsApi } }).google?.maps;
}

export type FleetPoint = {
  id: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  source: 'loan_application' | 'delivery' | 'tracker' | 'home_address';
  recordedAt: string;
  paymentState: 'current' | 'overdue' | 'defaulted' | 'none';
  overdueInstallments: number;
  customer: { id: string; name: string; phone: string | null };
  loan: { id: string; status: string } | null;
  order: { id: string; status: string } | null;
  bikeName: string | null;
};

export const PAYMENT_STATE_COLORS: Record<FleetPoint['paymentState'], string> = {
  current: '#10B981',
  overdue: '#F59E0B',
  defaulted: '#EF4444',
  none: '#6B7280',
};

const SOURCE_LABELS: Record<FleetPoint['source'], string> = {
  loan_application: 'Location at loan application',
  delivery: 'Delivery handover point',
  tracker: 'Bike GPS tracker',
  home_address: 'Home address confirmed by agent visit',
};

// Centre of Nigeria, used when there are no points yet.
const NIGERIA_CENTER = { lat: 9.082, lng: 8.6753 };

const BUILD_TIME_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

let mapsScriptPromise: Promise<void> | null = null;

/** Load the Google Maps JavaScript API once per page. */
function loadGoogleMaps(apiKey: string): Promise<void> {
  if (typeof window !== 'undefined' && mapsApi()) return Promise.resolve();
  if (mapsScriptPromise) return mapsScriptPromise;

  mapsScriptPromise = new Promise<void>((resolve, reject) => {
    const callbackName = '__dandoevMapsReady';
    (window as unknown as Record<string, () => void>)[callbackName] = () => resolve();
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&loading=async&callback=${callbackName}`;
    script.async = true;
    script.onerror = () => {
      mapsScriptPromise = null;
      reject(new Error('Google Maps failed to load'));
    };
    document.head.appendChild(script);
  });
  return mapsScriptPromise;
}

function popupContent(p: FleetPoint): HTMLElement {
  // Built with DOM nodes (not HTML strings) so customer data can't inject markup.
  const root = document.createElement('div');
  root.style.minWidth = '180px';
  root.style.fontSize = '13px';
  const line = (text: string, bold = false) => {
    const el = document.createElement('div');
    el.textContent = text;
    if (bold) el.style.fontWeight = '700';
    el.style.marginBottom = '2px';
    root.appendChild(el);
  };
  line(p.customer.name || 'Customer', true);
  if (p.customer.phone) line(p.customer.phone);
  if (p.bikeName) line(`Bike: ${p.bikeName}`);
  if (p.loan) line(`Loan: ${p.loan.status.replace(/_/g, ' ')}`);
  if (p.overdueInstallments > 0) line(`Overdue installments: ${p.overdueInstallments}`);
  line(SOURCE_LABELS[p.source]);
  line(new Date(p.recordedAt).toLocaleString('en-NG'));
  if (p.accuracyMeters) line(`Accuracy: about ${Math.round(p.accuracyMeters)} m`);
  return root;
}

export default function FleetMap({ points, height = 520 }: { points: FleetPoint[]; height?: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GMap | null>(null);
  const markersRef = useRef<GMarker[]>([]);
  const infoWindowRef = useRef<GInfoWindow | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  // undefined = still loading. The key comes from Admin → Integrations at runtime,
  // falling back to the one baked in at build time.
  const [apiKey, setApiKey] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    fetch('/api/admin/maps-config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setApiKey(d?.data?.apiKey || BUILD_TIME_MAPS_KEY || null))
      .catch(() => setApiKey(BUILD_TIME_MAPS_KEY || null));
  }, []);

  // Create the map once the key is known.
  useEffect(() => {
    if (!apiKey) return;
    let cancelled = false;

    loadGoogleMaps(apiKey)
      .then(() => {
        const maps = mapsApi();
        if (cancelled || !maps || !containerRef.current || mapRef.current) return;
        mapRef.current = new maps.Map(containerRef.current, {
          center: NIGERIA_CENTER,
          zoom: 6,
          mapTypeControl: true,
          streetViewControl: false,
          fullscreenControl: true,
        });
        infoWindowRef.current = new maps.InfoWindow();
        setMapReady(true);
      })
      .catch(() => {
        if (!cancelled) setLoadError('Google Maps could not be loaded. Check the API key and its allowed websites.');
      });

    return () => {
      cancelled = true;
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];
      mapRef.current = null;
      setMapReady(false);
    };
  }, [apiKey]);

  // Redraw markers whenever the points change (once the map exists).
  useEffect(() => {
    const map = mapRef.current;
    const maps = mapsApi();
    if (!mapReady || !map || !maps) return;

    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    const bounds = new maps.LatLngBounds();
    for (const p of points) {
      const position = { lat: p.latitude, lng: p.longitude };
      const marker = new maps.Marker({
        map,
        position,
        title: p.customer.name,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          scale: 8,
          fillColor: PAYMENT_STATE_COLORS[p.paymentState],
          fillOpacity: 0.95,
          strokeColor: '#FFFFFF',
          strokeWeight: 2,
        },
      });
      marker.addListener('click', () => {
        infoWindowRef.current?.setContent(popupContent(p));
        infoWindowRef.current?.open({ map, anchor: marker });
      });
      markersRef.current.push(marker);
      bounds.extend(position);
    }

    // Bikes at (nearly) the same place: fitting the map to them would zoom all the way in
    // (only building outlines show), so stay at street level instead.
    const lats = points.map((p) => p.latitude);
    const lngs = points.map((p) => p.longitude);
    const spanDeg = points.length ? Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs)) : 0;
    if (points.length === 1) {
      map.setCenter(bounds.getCenter());
      map.setZoom(13);
    } else if (points.length > 1 && spanDeg < 0.003) { // within ~300 m
      map.setCenter(bounds.getCenter());
      map.setZoom(15);
    } else if (points.length > 1) {
      map.fitBounds(bounds, 40);
    }
  }, [points, mapReady]);

  const boxStyle = {
    height,
    width: '100%',
    borderRadius: 'var(--radius-2xl)',
    overflow: 'hidden',
    border: '1px solid var(--gray-200)',
  } as const;

  if (apiKey === undefined) {
    return <div style={{ height, display: 'grid', placeItems: 'center', color: 'var(--gray-400)' }}>Loading map…</div>;
  }

  if (!apiKey || loadError) {
    return (
      <div style={{ ...boxStyle, display: 'grid', placeItems: 'center', padding: '1.5rem', textAlign: 'center', color: 'var(--gray-500)', background: 'var(--gray-50)' }}>
        {loadError || 'The map needs a Google Maps API key. Add it in Admin → Integrations.'}
      </div>
    );
  }

  return <div ref={containerRef} style={boxStyle} aria-label="Map of financed bikes" />;
}
