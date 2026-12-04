'use client';

// ============================================================
// Website catalogue — loads bikes from the server (GET /api/bikes, /api/bikes/[id])
// and converts them to the `Bike` shape the pages use. Also remembers which bike
// the customer chose, so checkout and the BNPL application use that bike.
// ============================================================
import { useEffect, useState } from 'react';
import type { Bike } from './types';

type ApiBike = Record<string, any>;

const num = (v: unknown, fallback = 0) => {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
};

/** Database bike → the shape the website pages render. Prices arrive as text (Decimal). */
export function toWebBike(b: ApiBike): Bike {
  return {
    id: b.id,
    name: b.name ?? '',
    brand: b.brand ?? '',
    model: b.model ?? '',
    description: b.description ?? '',
    price: num(b.price),
    images: Array.isArray(b.images) ? b.images : [],
    category: b.category ?? '',
    motorPower: num(b.motorPower),
    batteryCapacity: num(b.batteryCapacity),
    range: num(b.rangeKm),
    topSpeed: num(b.topSpeed),
    weight: num(b.weight),
    chargingTime: num(b.chargingTime),
    warranty: b.warranty ?? '',
    color: Array.isArray(b.colors) ? b.colors : [],
    availability: b.availability ?? 'in_stock',
    bnplEligible: b.bnplEligible ?? true,
    bnplMinDownPayment: num(b.bnplMinDownPayment),
    stockQuantity: num(b.stockQuantity),
    rating: num(b.rating),
    reviewCount: num(b.reviewCount),
    features: Array.isArray(b.features) ? b.features : [],
    createdAt: b.createdAt ?? '',
    updatedAt: b.updatedAt ?? '',
  };
}

type Loadable<T> = { data: T; loading: boolean; error: string };

/** All bikes customers can buy. */
export function useCatalogue(): Loadable<Bike[]> {
  const [state, setState] = useState<Loadable<Bike[]>>({ data: [], loading: true, error: '' });
  useEffect(() => {
    let cancelled = false;
    fetch('/api/bikes')
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not load bikes');
        if (!cancelled) setState({ data: (d.data ?? []).map(toWebBike), loading: false, error: '' });
      })
      .catch((e) => !cancelled && setState({ data: [], loading: false, error: e.message || 'Could not load bikes' }));
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** One bike by id (null while loading or when it doesn't exist). */
export function useCatalogueBike(id: string | null | undefined): Loadable<Bike | null> {
  const [state, setState] = useState<Loadable<Bike | null>>({ data: null, loading: !!id, error: '' });
  useEffect(() => {
    if (!id) {
      setState({ data: null, loading: false, error: '' });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    fetch(`/api/bikes/${encodeURIComponent(id)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (r.status === 404) return !cancelled && setState({ data: null, loading: false, error: '' });
        if (!r.ok) throw new Error(d.error || 'Could not load the bike');
        if (!cancelled) setState({ data: toWebBike(d.data), loading: false, error: '' });
      })
      .catch((e) => !cancelled && setState({ data: null, loading: false, error: e.message || 'Could not load the bike' }));
    return () => {
      cancelled = true;
    };
  }, [id]);
  return state;
}

// ---- The bike the customer chose (kept for checkout and the BNPL application) ----

const SELECTED_KEY = 'dandoev_selected_bike';

export function rememberSelectedBike(id: string): void {
  try {
    sessionStorage.setItem(SELECTED_KEY, id);
  } catch {
    /* storage unavailable — pages fall back to the ?bike= link */
  }
}

export function getSelectedBikeId(): string | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = new URLSearchParams(window.location.search).get('bike');
  if (fromUrl) {
    rememberSelectedBike(fromUrl);
    return fromUrl;
  }
  try {
    return sessionStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

/** The chosen bike, read once on the client after the page loads. */
export function useSelectedBike(): Loadable<Bike | null> & { bikeId: string | null } {
  const [bikeId, setBikeId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setBikeId(getSelectedBikeId());
    setChecked(true);
  }, []);
  const bike = useCatalogueBike(bikeId);
  return { ...bike, loading: !checked || bike.loading, bikeId };
}
