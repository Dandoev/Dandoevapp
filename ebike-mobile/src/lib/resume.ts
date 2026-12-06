// ============================================================
// Pick up where the customer left off
//
// Android (and sometimes iOS) closes apps in the background to free memory, often while the
// customer is in the camera, a file picker or a bank page. When they come back the app would
// start from scratch. This keeps two things on the phone so it doesn't:
//
//   - the screens they had open (restored on the next cold start)
//   - drafts of the forms they were filling in (useDraft)
//
// Never stored: passwords, BVN, NIN, OTP codes, account numbers. Everything is cleared on
// sign-out, and old state expires.
// ============================================================
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RouteName } from '../navigation';

const STORE_KEY = 'resume:v1';
/** Form drafts older than this are dropped. */
const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Open screens older than this aren't restored: after that long, start from Home. */
const NAV_MAX_AGE_MS = 6 * 60 * 60 * 1000;

type Stored = {
  drafts: Record<string, { at: number; value: unknown }>;
  nav: { at: number; signedIn: boolean; stack: { name: RouteName; params: unknown }[] } | null;
};

let store: Stored = { drafts: {}, nav: null };
let loaded = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function write() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  AsyncStorage.setItem(STORE_KEY, JSON.stringify(store)).catch(() => {});
}

/** Saves soon (typing produces many changes); background saves at once. */
function scheduleWrite() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(write, 400);
}

// The app can be closed any time after it goes to the background: save now.
AppState.addEventListener('change', state => {
  if (state !== 'active' && writeTimer) write();
});

/** Load once at start-up, before the first screen renders (App waits for it during the splash). */
export async function loadResumeState() {
  if (loaded) return;
  try {
    const raw = await AsyncStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Stored;
      const now = Date.now();
      store = {
        drafts: Object.fromEntries(Object.entries(parsed.drafts ?? {}).filter(([, d]) => now - d.at < DRAFT_MAX_AGE_MS)),
        nav: parsed.nav && now - parsed.nav.at < NAV_MAX_AGE_MS ? parsed.nav : null,
      };
    }
  } catch {
    store = { drafts: {}, nav: null };
  }
  loaded = true;
}

/** Wipes everything (sign-out). */
export async function clearResumeState() {
  store = { drafts: {}, nav: null };
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  await AsyncStorage.removeItem(STORE_KEY).catch(() => {});
}

// ---- Open screens ----

/** Screens of the signed-out part of the app. */
const SIGNED_OUT: RouteName[] = ['Welcome', 'SignIn', 'SignUp', 'ForgotPassword', 'Terms'];
/** Never reopened: they depend on a one-time link or a moment that has passed. */
const NOT_RESTORED: RouteName[] = ['SetNewPassword'];

export const isSignedOutRoute = (name: RouteName | undefined) => !!name && SIGNED_OUT.includes(name);

export function saveNavStack(stack: { name: RouteName; params: unknown }[], signedIn: boolean) {
  store.nav = { at: Date.now(), signedIn, stack };
  scheduleWrite();
}

/**
 * The screens to reopen after a cold start, or null to start normally. Only restored when it
 * matches who is signed in now (a stack from a signed-in session never shows after sign-out).
 */
export function restoredNavStack(signedIn: boolean): { name: RouteName; params: unknown }[] | null {
  const nav = store.nav;
  if (!nav || nav.signedIn !== signedIn || nav.stack.length === 0) return null;
  if (nav.stack.some(e => NOT_RESTORED.includes(e.name))) return null;
  const rootSignedOut = SIGNED_OUT.includes(nav.stack[0].name);
  if (rootSignedOut === signedIn) return null;
  // Only one screen, and it's where they'd land anyway: nothing to restore.
  if (nav.stack.length === 1 && (nav.stack[0].name === 'Main' || nav.stack[0].name === 'Welcome')) return null;
  return nav.stack;
}

// ---- Form drafts ----

export function readDraft<T>(key: string): T | undefined {
  return store.drafts[key]?.value as T | undefined;
}

/** Forms finished or left on purpose: later changes on that screen aren't saved. */
const finished = new Set<string>();
const prefixOf = (key: string, prefix: string) => key === prefix || key.startsWith(`${prefix}.`);

export function writeDraft(key: string, value: unknown) {
  for (const f of finished) if (prefixOf(key, f)) return;
  store.drafts[key] = { at: Date.now(), value };
  scheduleWrite();
}

/** Drop the drafts of a form once it's sent: every key starting with `prefix`. */
export function clearDrafts(prefix: string) {
  finished.add(prefix);
  let changed = false;
  for (const k of Object.keys(store.drafts)) {
    if (prefixOf(k, prefix)) { delete store.drafts[k]; changed = true; }
  }
  if (changed) scheduleWrite();
}

/**
 * useState that survives the app being closed in the background. Use for what the customer
 * types or picks; never for passwords, BVN, NIN, OTP codes or account numbers.
 *
 *   const [email, setEmail] = useDraft('signup.email', '');
 *
 * For objects, `omit` lists fields that must not be stored (they come back empty).
 */
export function useDraft<T>(key: string, initial: T | (() => T), opts?: { omit?: (keyof T)[] }) {
  const [value, setValue] = useState<T>(() => {
    // Opening the form again starts a new draft.
    for (const f of finished) if (prefixOf(key, f)) finished.delete(f);
    const base = typeof initial === 'function' ? (initial as () => T)() : initial;
    const saved = readDraft<T>(key);
    if (saved === undefined) return base;
    // Objects: start from the defaults so new fields and omitted ones are present.
    if (base && typeof base === 'object' && !Array.isArray(base) && saved && typeof saved === 'object') {
      return { ...base, ...saved } as T;
    }
    return saved;
  });

  const omit = useRef(opts?.omit);
  omit.current = opts?.omit;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; } // nothing typed yet
    let toSave: unknown = value;
    if (omit.current?.length && value && typeof value === 'object' && !Array.isArray(value)) {
      const copy = { ...(value as Record<string, unknown>) };
      for (const k of omit.current) delete copy[k as string];
      toSave = copy;
    }
    writeDraft(key, toSave);
  }, [key, value]);

  return [value, setValue] as const;
}

/**
 * For payment screens: drop the draft when the customer leaves the screen themselves (back,
 * done). It's only kept for when the phone closes the app, which doesn't unmount anything.
 */
export function useClearDraftsOnLeave(prefix: string) {
  useEffect(() => () => clearDrafts(prefix), [prefix]);
}
