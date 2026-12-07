import { useEffect, useState } from 'react';
import { readDraft, writeDraft } from './resume';
import type { Bike } from './types';

export type CartItem = {
  bike: Bike;
  quantity: number;
};

const DRAFT_KEY = 'cart.items.v1';
/** Technical ceiling only (pre-orders have no business limit). */
const PREORDER_MAX = 100_000;

/**
 * Most of this bike a customer can have in the cart: in stock, only what's left;
 * pre-order, no limit (the company orders them in); sold out, none.
 */
export function maxQtyFor(bike: Pick<Bike, 'availability' | 'stockQuantity'>): number {
  if (bike.availability === 'pre_order') return PREORDER_MAX;
  if (bike.availability !== 'in_stock') return 0;
  return typeof bike.stockQuantity === 'number' ? Math.max(0, bike.stockQuantity) : 1;
}

/** Room left for this bike in the cart (0 when the cart already holds all that's left). */
export function canAddMore(bike: Bike): number {
  const inCart = readItems().find(x => x.bike.id === bike.id)?.quantity ?? 0;
  return Math.max(0, maxQtyFor(bike) - inCart);
}

let listeners = new Set<() => void>();
let itemsCache: CartItem[] | null = null;

function readItems(): CartItem[] {
  if (itemsCache) return itemsCache;
  const saved = readDraft<CartItem[]>(DRAFT_KEY);
  itemsCache = Array.isArray(saved) ? saved.filter(x => x?.bike?.id && x.quantity > 0) : [];
  return itemsCache;
}

function saveItems(next: CartItem[]) {
  itemsCache = next;
  writeDraft(DRAFT_KEY, next);
  listeners.forEach(fn => fn());
}

/** Adds up to what's available. Returns how many were actually added (0 = none left). */
export function addToCart(bike: Bike, quantity = 1): number {
  const current = readItems();
  const existing = current.find(x => x.bike.id === bike.id);
  const max = maxQtyFor(bike);
  const have = existing?.quantity ?? 0;
  const target = Math.min(max, have + Math.max(1, quantity));
  if (target <= have) return 0;
  const next = existing
    ? current.map(x => (x.bike.id === bike.id ? { ...x, bike, quantity: target } : x))
    : [...current, { bike, quantity: target }];
  saveItems(next);
  return target - have;
}

export function updateCartQty(bikeId: string, quantity: number) {
  const current = readItems();
  const next =
    quantity <= 0
      ? current.filter(x => x.bike.id !== bikeId)
      : current.map(x => (x.bike.id === bikeId ? { ...x, quantity: Math.min(maxQtyFor(x.bike), quantity) } : x));
  saveItems(next.filter(x => x.quantity > 0));
}

/**
 * Stock changed (someone else bought, or a bike sold out): bring the cart in line with the
 * latest bikes. Returns the names of bikes whose quantity went down, to tell the customer.
 */
export function syncCartWithStock(latest: Bike[]): { name: string; now: number }[] {
  const current = readItems();
  const changed: { name: string; now: number }[] = [];
  const next = current.map(x => {
    const fresh = latest.find(b => b.id === x.bike.id);
    if (!fresh) return x;
    const max = maxQtyFor(fresh);
    if (x.quantity > max) {
      changed.push({ name: fresh.name, now: max });
      return { ...x, bike: fresh, quantity: max };
    }
    return { ...x, bike: fresh };
  }).filter(x => x.quantity > 0);
  if (changed.length || next.some((x, i) => x.bike !== current[i]?.bike)) saveItems(next);
  return changed;
}

export function removeFromCart(bikeId: string) {
  saveItems(readItems().filter(x => x.bike.id !== bikeId));
}

export function clearCart() {
  saveItems([]);
}

export function useCart() {
  const [items, setItems] = useState<CartItem[]>(() => readItems());
  useEffect(() => {
    const sync = () => setItems([...readItems()]);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const count = items.reduce((s, x) => s + x.quantity, 0);
  const subtotal = items.reduce((s, x) => s + Number(x.bike.price) * x.quantity, 0);
  return { items, count, subtotal };
}
