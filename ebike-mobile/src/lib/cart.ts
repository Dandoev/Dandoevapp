import { useEffect, useState } from 'react';
import { readDraft, writeDraft } from './resume';
import type { Bike } from './types';

export type CartItem = {
  bike: Bike;
  quantity: number;
};

const DRAFT_KEY = 'cart.items.v1';
const MAX_QTY = 10;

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

export function addToCart(bike: Bike, quantity = 1) {
  const current = readItems();
  const existing = current.find(x => x.bike.id === bike.id);
  const next = existing
    ? current.map(x =>
        x.bike.id === bike.id ? { ...x, bike, quantity: Math.min(MAX_QTY, x.quantity + quantity) } : x
      )
    : [...current, { bike, quantity: Math.min(MAX_QTY, Math.max(1, quantity)) }];
  saveItems(next);
}

export function updateCartQty(bikeId: string, quantity: number) {
  const current = readItems();
  const next =
    quantity <= 0
      ? current.filter(x => x.bike.id !== bikeId)
      : current.map(x => (x.bike.id === bikeId ? { ...x, quantity: Math.min(MAX_QTY, quantity) } : x));
  saveItems(next);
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
