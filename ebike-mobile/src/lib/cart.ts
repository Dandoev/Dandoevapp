import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DemoProduct } from './demo-data';

export type MobileCartItem = { product: DemoProduct; quantity: number };
const CART_KEY = '@dandoev/cart/v1';

export async function readCart(): Promise<MobileCartItem[]> {
  try {
    const raw = await AsyncStorage.getItem(CART_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export async function writeCart(items: MobileCartItem[]) {
  await AsyncStorage.setItem(CART_KEY, JSON.stringify(items));
  return items;
}

export async function addToCart(product: DemoProduct) {
  const cart = await readCart();
  const existing = cart.find((item) => item.product.id === product.id);
  if (existing) existing.quantity += 1;
  else cart.push({ product, quantity: 1 });
  return writeCart(cart);
}

export async function removeFromCart(productId: string) {
  return writeCart((await readCart()).filter((item) => item.product.id !== productId));
}

export async function setCartQuantity(productId: string, quantity: number) {
  const cart = await readCart();
  const item = cart.find((entry) => entry.product.id === productId);
  if (item) item.quantity = Math.max(1, quantity);
  return writeCart(cart);
}

export async function clearCart() { await AsyncStorage.removeItem(CART_KEY); }
