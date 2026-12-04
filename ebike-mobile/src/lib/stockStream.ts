import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { supabase } from './supabase';
import { useIsVisible } from '../navigation';
import type { Bike } from './types';

export type StockUpdate = {
  bikeId: string;
  stockQuantity: number;
  availability: Bike['availability'];
};

const POLL_MS = 4000;

function sameBikeSnapshot(a: Bike[], b: Bike[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].stockQuantity !== b[i].stockQuantity ||
      a[i].availability !== b[i].availability ||
      a[i].price !== b[i].price
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Keeps the bike list updated in real time via Supabase Realtime broadcast
 * (`inventory:bikes`) plus lightweight polling while the screen is visible.
 */
export function useLiveBikes(initial: Bike[]): Bike[] {
  const isVisible = useIsVisible();
  const [bikes, setBikes] = useState<Bike[]>(initial);

  useEffect(() => {
    setBikes(prev => (sameBikeSnapshot(prev, initial) ? prev : initial));
  }, [initial]);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;

    const applyUpdates = (updates: StockUpdate[]) => {
      if (cancelled || updates.length === 0) return;
      const byId = new Map(updates.map(u => [u.bikeId, u]));
      setBikes(prev =>
        prev.map(b => {
          const u = byId.get(b.id);
          return u ? { ...b, stockQuantity: u.stockQuantity, availability: u.availability } : b;
        })
      );
    };

    const channel = supabase
      .channel('inventory:bikes')
      .on('broadcast', { event: 'stock_updated' }, msg => {
        if (Array.isArray(msg?.payload?.updates)) {
          applyUpdates(msg.payload.updates);
        }
      })
      .subscribe();

    const refresh = () => {
      if (AppState.currentState !== 'active') return;
      api<{ data: Bike[] }>('/api/bikes', { auth: false })
        .then(r => {
          if (!cancelled && Array.isArray(r.data)) {
            setBikes(prev => (sameBikeSnapshot(prev, r.data) ? prev : r.data));
          }
        })
        .catch(() => {});
    };

    const timer = setInterval(refresh, POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [isVisible]);

  return bikes;
}

/**
 * Keeps a single bike's `stockQuantity` and `availability` updated in real time
 * while the user is viewing BikeDetailScreen.
 */
export function useLiveBike(initial: Bike): Bike {
  const isVisible = useIsVisible();
  const [bike, setBike] = useState<Bike>(initial);

  useEffect(() => {
    setBike(initial);
  }, [initial]);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;

    const channel = supabase
      .channel('inventory:bikes')
      .on('broadcast', { event: 'stock_updated' }, msg => {
        if (cancelled || !Array.isArray(msg?.payload?.updates)) return;
        const match = (msg.payload.updates as StockUpdate[]).find(u => u.bikeId === initial.id);
        if (match) {
          setBike(prev => ({ ...prev, stockQuantity: match.stockQuantity, availability: match.availability }));
        }
      })
      .subscribe();

    const refresh = () => {
      if (AppState.currentState !== 'active') return;
      api<{ data: Bike }>(`/api/bikes/${encodeURIComponent(initial.id)}`, { auth: false })
        .then(r => {
          if (!cancelled && r.data) setBike(r.data);
        })
        .catch(() => {});
    };

    refresh();
    const timer = setInterval(refresh, POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [initial.id, isVisible]);

  return bike;
}

export function isBikeOutOfStock(bike: Pick<Bike, 'availability' | 'stockQuantity'>): boolean {
  if (bike.availability === 'out_of_stock') return true;
  if (bike.availability === 'in_stock' && typeof bike.stockQuantity === 'number' && bike.stockQuantity <= 0) return true;
  return false;
}

export function stockBadgeText(bike: Pick<Bike, 'availability' | 'stockQuantity'>): { label: string; tone: 'pos' | 'warn' | 'crit' | 'info' } {
  if (isBikeOutOfStock(bike)) return { label: 'Sold out', tone: 'crit' };
  if (bike.availability === 'pre_order') return { label: 'Pre‑order', tone: 'info' };
  if (typeof bike.stockQuantity === 'number') {
    if (bike.stockQuantity <= 5) return { label: `Only ${bike.stockQuantity} left`, tone: 'warn' };
    return { label: `${bike.stockQuantity} in stock`, tone: 'pos' };
  }
  return { label: 'In stock', tone: 'pos' };
}
