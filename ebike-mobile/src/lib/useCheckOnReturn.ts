import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * While `active`, runs `check` each time the app comes back to the front, e.g. after paying
 * on Paystack in the browser (Paystack sends the customer back to the app when they finish).
 */
export function useCheckOnReturn(active: boolean, check: () => void) {
  const fn = useRef(check);
  fn.current = check;
  useEffect(() => {
    if (!active) return;
    const sub = AppState.addEventListener('change', s => { if (s === 'active') fn.current(); });
    return () => sub.remove();
  }, [active]);
}
