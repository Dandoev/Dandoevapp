import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import type { Bike, Loan, Order, Repayment } from './lib/types';

export type TabName = 'Home' | 'Shop' | 'Payments' | 'Savings' | 'Profile';

/** Every screen and the params it takes. */
export type Routes = {
  Welcome: undefined;
  SignIn: undefined;
  SignUp: undefined;
  ForgotPassword: undefined;
  Terms: undefined;
  Main: { tab?: TabName } | undefined;
  BikeDetail: { bike: Bike };
  /** tenure: the plan length the previous screen showed (defaults to the headline one). */
  PlanPicker: { bike: Bike; tenure?: number; fromApply?: boolean };
  /** quantity: how many, as chosen on the bike page (default 1). */
  BuyOutright: { bike: Bike; quantity?: number; color?: string };
  Cart: undefined;
  Apply: { bike: Bike; tenure?: number; repaymentIntervalDays?: number };
  ApplicationStatus: { loanId?: string } | undefined;
  Schedule: { loan: Loan };
  PayNow: { loan: Loan; repayment: Repayment };
  Activity: undefined;
  Order: { order: Order };
  /** Scan the handover QR (or type the code) when picking up a plan bike. */
  Pickup: undefined;
  ContactSupport: undefined;
  DeleteAccount: undefined;
  // Setup after signing up / in (each takes `setup: true` when part of the sequence)
  VerifyPhone: { setup?: boolean } | undefined;
  AboutYou: { setup?: boolean; changeAddress?: boolean } | undefined;
  EditProfile: { thenPlan?: Bike; kyc?: boolean; bike?: Bike } | undefined;
  KycLevelDone: { bike?: Bike } | undefined;
  EnableBiometrics: { setup?: boolean } | undefined;
  NotificationPermission: { setup?: boolean } | undefined;
  SetNewPassword: { email?: string } | undefined;
  // Account
  VerifyIdentity: { bike?: Bike } | undefined;
  WorkDetails: undefined;
  /** change: opened from "Your work" to change company, so it goes back there when sent. */
  KycRider: { bike?: Bike; change?: boolean } | undefined;
  KycLevel1: { kind?: 'bvn' | 'nin'; withSelfie?: boolean; bike?: Bike } | undefined;
  KycLevel2: { bike?: Bike } | undefined;
  KycLevel3: { bike?: Bike } | undefined;
  KycGuarantors: { bike?: Bike; apply?: boolean } | undefined;
  VerifyBvn: { bike?: Bike } | undefined;
  TopUp: { amount?: number } | undefined;
  Withdraw: undefined;
  Transactions: undefined;
  Invoices: undefined;
  SignInActivity: undefined;
};
export type RouteName = keyof Routes;
type Entry = { key: string; name: RouteName; params: any };

export type Nav = {
  push: <N extends RouteName>(name: N, ...params: undefined extends Routes[N] ? [] | [Routes[N]] : [Routes[N]]) => void;
  replace: <N extends RouteName>(name: N, ...params: undefined extends Routes[N] ? [] | [Routes[N]] : [Routes[N]]) => void;
  reset: <N extends RouteName>(name: N, ...params: undefined extends Routes[N] ? [] | [Routes[N]] : [Routes[N]]) => void;
  back: () => void;
  canGoBack: boolean;
};

const NavContext = createContext<Nav | null>(null);
const RouteContext = createContext<Entry | null>(null);

let seq = 0;
const entry = (name: RouteName, params: any): Entry => ({ key: `${name}-${++seq}`, name, params });

export function useNav(): Nav {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error('useNav must be used inside <Navigator>');
  return ctx;
}

export function useParams<N extends RouteName>(_name?: N): Routes[N] {
  return useContext(RouteContext)?.params as Routes[N];
}

/**
 * True when this screen is the one on screen: top of the stack and, inside
 * the tab bar, the selected tab. Hidden screens stay mounted, so anything
 * global (status bar style, refetching) must check this first.
 */
export const VisibleContext = createContext(true);
const TopContext = VisibleContext;
export const useIsVisible = () => useContext(VisibleContext);

/** Runs `effect` each time this screen becomes the visible one (e.g. to refresh data after going back). */
export function useFocusEffect(effect: () => void) {
  const isTop = useContext(TopContext);
  const ref = useRef(effect);
  ref.current = effect;
  useEffect(() => { if (isTop) ref.current(); }, [isTop]);
}

const styles = StyleSheet.create({ hidden: { display: 'none' } });

/**
 * A minimal stack navigator: renders the top screen only and handles the
 * Android back button. Enough for this app without adding a navigation library.
 */
/** Lets code outside the screens (e.g. a tapped notification) navigate. */
export type NavHandle = { nav: Nav; routes: () => RouteName[] };

export function Navigator({ initial, initialParams, initialStack, screens, handle, onChange, onStackChange }: {
  initial: RouteName;
  initialParams?: any;
  /** Screens to reopen, bottom to top (after the app was closed in the background). Wins over initial. */
  initialStack?: { name: RouteName; params: unknown }[] | null;
  /** Called with the open screens and their params whenever they change, to save them. */
  onStackChange?: (stack: { name: RouteName; params: unknown }[]) => void;
  screens: Record<RouteName, React.ComponentType>;
  handle?: React.MutableRefObject<NavHandle | null>;
  /** Called with the open screens, bottom to top, whenever they change. */
  onChange?: (routes: RouteName[]) => void;
}) {
  const [stack, setStack] = useState<Entry[]>(() =>
    initialStack?.length ? initialStack.map(e => entry(e.name, e.params)) : [entry(initial, initialParams)]);
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const back = useCallback(() => setStack(s => (s.length > 1 ? s.slice(0, -1) : s)), []);

  const nav = useMemo<Nav>(() => ({
    push: (name: RouteName, params?: any) => setStack(s => [...s, entry(name, params)]),
    replace: (name: RouteName, params?: any) => setStack(s => [...s.slice(0, -1), entry(name, params)]),
    reset: (name: RouteName, params?: any) => setStack([entry(name, params)]),
    back,
    canGoBack: stack.length > 1,
  }) as Nav, [back, stack.length]);

  useEffect(() => {
    if (handle) handle.current = { nav, routes: () => stackRef.current.map(e => e.name) };
  }, [handle, nav]);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onStackChangeRef = useRef(onStackChange);
  onStackChangeRef.current = onStackChange;
  useEffect(() => {
    onChangeRef.current?.(stack.map(e => e.name));
    onStackChangeRef.current?.(stack.map(e => ({ name: e.name, params: e.params })));
  }, [stack]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stackRef.current.length > 1) { back(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [back]);

  // Screens below the top stay mounted (hidden) so going back keeps their state.
  return (
    <NavContext.Provider value={nav}>
      {stack.map((e, i) => {
        const Screen = screens[e.name];
        const isTop = i === stack.length - 1;
        return (
          <View key={e.key} style={[StyleSheet.absoluteFill, !isTop && styles.hidden]} pointerEvents={isTop ? 'auto' : 'none'}>
            <RouteContext.Provider value={e}>
              <TopContext.Provider value={isTop}>
                <Screen />
              </TopContext.Provider>
            </RouteContext.Provider>
          </View>
        );
      })}
    </NavContext.Provider>
  );
}
