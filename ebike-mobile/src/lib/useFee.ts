import { useEffect, useState } from 'react';
import { api } from './api';

/** The transaction charge for moving `amount` this way (server: Paystack's fee × the admin's multiplier). */
export function useFee(kind: 'card' | 'transfer_in' | 'payout', amount: number): number | null {
  const [fee, setFee] = useState<{ amount: number; charge: number } | null>(null);
  useEffect(() => {
    if (!(amount > 0)) return;
    let live = true;
    const t = setTimeout(() => {
      api<{ data: { charge: number } }>(`/api/wallet/fee?kind=${kind}&amount=${amount}`)
        .then(r => { if (live) setFee({ amount, charge: r.data.charge }); })
        .catch(() => { if (live) setFee(null); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [kind, amount]);
  // Only the charge for the amount on screen (none while typing a new one).
  return fee && fee.amount === amount ? fee.charge : null;
}

/**
 * Bank transfer in, charge on top: to get `want` into the wallet, send `send`
 * (the charge comes off what arrives). Null while the amount is being typed.
 */
export type FeeRange = { from: number; upTo: number | null; charge: number };
export function useTransferIn(want: number): { send: number; charge: number; ranges: FeeRange[] } | null {
  const [q, setQ] = useState<{ want: number; send: number; charge: number; ranges: FeeRange[] } | null>(null);
  useEffect(() => {
    if (!(want > 0)) return;
    let live = true;
    const t = setTimeout(() => {
      api<{ data: { charge: number; send?: number; ranges?: FeeRange[] } }>(`/api/wallet/fee?kind=transfer_in&amount=${want}`)
        .then(r => { if (live) setQ({ want, send: r.data.send ?? want + r.data.charge, charge: r.data.charge, ranges: r.data.ranges ?? [] }); })
        .catch(() => { if (live) setQ(null); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [want]);
  return q && q.want === want ? { send: q.send, charge: q.charge, ranges: q.ranges } : null;
}
