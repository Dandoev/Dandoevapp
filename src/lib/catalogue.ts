'use client';

// ============================================================
// Website catalogue — loads bikes from the server (GET /api/bikes, /api/bikes/[id])
// and converts them to the `Bike` shape the pages use. Also remembers which bike
// the customer chose, so checkout and the BNPL application use that bike.
// ============================================================
import { useEffect, useState } from 'react';
import type { Bike, BikeAvailability } from './types';
import { bikeSpecs } from './bike-specs';
import { supabase } from './supabase';

type StockUpdate = {
  bikeId: string;
  stockQuantity: number;
  availability: BikeAvailability;
};

function subscribeBikeStock(onUpdates: (updates: StockUpdate[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let closed = false;
  let es: EventSource | null = null;

  try {
    es = new EventSource('/api/bikes/stream');
    const handleEvent = (ev: MessageEvent) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(ev.data);
        if (Array.isArray(parsed?.updates)) onUpdates(parsed.updates);
      } catch {}
    };
    es.addEventListener('snapshot', handleEvent);
    es.addEventListener('stock_updated', handleEvent);
  } catch {}

  let channel: ReturnType<typeof supabase.channel> | null = null;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    try {
      channel = supabase
        .channel('inventory:bikes')
        .on('broadcast', { event: 'stock_updated' }, (msg) => {
          if (!closed && Array.isArray(msg?.payload?.updates)) {
            onUpdates(msg.payload.updates);
          }
        })
        .subscribe();
    } catch {}
  }

  return () => {
    closed = true;
    es?.close();
    if (channel) supabase.removeChannel(channel).catch(() => {});
  };
}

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
    specs: b.specs ?? bikeSpecs(b),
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

/** All bikes customers can buy, updated in real time as stock changes. */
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

    const unsubscribe = subscribeBikeStock((updates) => {
      if (cancelled || updates.length === 0) return;
      const byId = new Map(updates.map((u) => [u.bikeId, u]));
      setState((prev) => ({
        ...prev,
        data: prev.data.map((b) => {
          const u = byId.get(b.id);
          return u ? { ...b, stockQuantity: u.stockQuantity, availability: u.availability } : b;
        }),
      }));
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);
  return state;
}

/** One bike by id (null while loading or when it doesn't exist), with live stock updates. */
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

    const unsubscribe = subscribeBikeStock((updates) => {
      if (cancelled) return;
      const match = updates.find((u) => u.bikeId === id);
      if (!match) return;
      setState((prev) =>
        prev.data
          ? { ...prev, data: { ...prev.data, stockQuantity: match.stockQuantity, availability: match.availability } }
          : prev
      );
    });

    return () => {
      cancelled = true;
      unsubscribe();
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
