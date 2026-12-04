'use client';

import { useEffect, useState } from 'react';
import type { Bike } from './types';

export type WebCartItem = {
    bike: Pick<Bike, 'id' | 'name' | 'brand' | 'price' | 'images' | 'availability'>;
    quantity: number;
};

const STORAGE_KEY = 'dandoev_cart';
const EVENT_NAME = 'dandoev:cart';
const MAX_QTY = 10;

export function readCart(): WebCartItem[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((x) => x?.bike?.id && x.quantity > 0) : [];
    } catch {
        return [];
    }
}

function writeCart(items: WebCartItem[]) {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
        window.dispatchEvent(new Event(EVENT_NAME));
    } catch {}
}

export function addToCart(bike: WebCartItem['bike'], quantity = 1) {
    const current = readCart();
    const existing = current.find((x) => x.bike.id === bike.id);
    const next = existing
        ? current.map((x) => (x.bike.id === bike.id ? { ...x, bike, quantity: Math.min(MAX_QTY, x.quantity + quantity) } : x))
        : [...current, { bike, quantity: Math.min(MAX_QTY, Math.max(1, quantity)) }];
    writeCart(next);
}

export function updateCartQty(bikeId: string, quantity: number) {
    const current = readCart();
    const next =
        quantity <= 0
            ? current.filter((x) => x.bike.id !== bikeId)
            : current.map((x) => (x.bike.id === bikeId ? { ...x, quantity: Math.min(MAX_QTY, quantity) } : x));
    writeCart(next);
}

export function removeFromCart(bikeId: string) {
    writeCart(readCart().filter((x) => x.bike.id !== bikeId));
}

export function clearCart() {
    writeCart([]);
}

export function useCart() {
    const [items, setItems] = useState<WebCartItem[]>([]);
    useEffect(() => {
        const sync = () => setItems(readCart());
        sync();
        window.addEventListener(EVENT_NAME, sync);
        window.addEventListener('storage', sync);
        return () => {
            window.removeEventListener(EVENT_NAME, sync);
            window.removeEventListener('storage', sync);
        };
    }, []);
    const count = items.reduce((sum, x) => sum + x.quantity, 0);
    const subtotal = items.reduce((sum, x) => sum + Number(x.bike.price) * x.quantity, 0);
    return { items, count, subtotal };
}
