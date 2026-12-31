import { useEffect, useState } from 'react';
import { readDraft, writeDraft } from './resume';
import type { Bike } from './types';

export type CartItem = {
  bike: Bike;
  quantity: number;
  /** The colour chosen. The same bike in two colours is two lines, sharing the bike's stock. */
  color?: string;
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
  return Math.max(0, maxQtyFor(bike) - countOf(readItems(), bike.id));
}

const isLine = (x: CartItem, bikeId: string, color?: string) => x.bike.id === bikeId && x.color === color;
/** How many of this bike are in the cart, in every colour. */
export const countOf = (items: CartItem[], bikeId: string) => items.reduce((n, x) => (x.bike.id === bikeId ? n + x.quantity : n), 0);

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
export function addToCart(bike: Bike, quantity = 1, color?: string): number {
  const current = readItems();
  const existing = current.find(x => isLine(x, bike.id, color));
  const have = existing?.quantity ?? 0;
  const target = have + Math.min(canAddMore(bike), Math.max(1, quantity));
  if (target <= have) return 0;
  const next = existing
    ? current.map(x => (isLine(x, bike.id, color) ? { ...x, bike, quantity: target } : x))
    : [...current, { bike, color, quantity: target }];
  saveItems(next);
  return target - have;
}

export function updateCartQty(bikeId: string, quantity: number, color?: string) {
  const current = readItems();
  const next =
    quantity <= 0
      ? current.filter(x => !isLine(x, bikeId, color))
      : current.map(x => (isLine(x, bikeId, color) ? { ...x, quantity: Math.min(maxQtyFor(x.bike) - (countOf(current, bikeId) - x.quantity), quantity) } : x));
  saveItems(next.filter(x => x.quantity > 0));
}

/**
 * Stock changed (someone else bought, or a bike sold out): bring the cart in line with the
 * latest bikes. Returns the names of bikes whose quantity went down, to tell the customer.
 */
export function syncCartWithStock(latest: Bike[]): { name: string; now: number }[] {
  const current = readItems();
  const changed: { name: string; now: number }[] = [];
  const left = new Map<string, number>(); // per bike, shared by its colours
  const next = current.map(x => {
    const fresh = latest.find(b => b.id === x.bike.id);
    if (!fresh) return x;
    const max = left.get(fresh.id) ?? maxQtyFor(fresh);
    left.set(fresh.id, Math.max(0, max - x.quantity));
    if (x.quantity > max) {
      if (!changed.some(y => y.name === fresh.name)) changed.push({ name: fresh.name, now: maxQtyFor(fresh) });
      return { ...x, bike: fresh, quantity: max };
    }
    return { ...x, bike: fresh };
  }).filter(x => x.quantity > 0);
  if (changed.length || next.some((x, i) => x.bike !== current[i]?.bike)) saveItems(next);
  return changed;
}

export function removeFromCart(bikeId: string, color?: string) {
  saveItems(readItems().filter(x => !isLine(x, bikeId, color)));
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
