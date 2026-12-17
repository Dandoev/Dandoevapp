import { useEffect, useState } from 'react';
import { api } from './api';

/** The transaction charge for moving `amount` this way (server: Paystack's fee × the admin's multiplier). */
export function useFee(kind: 'card' | 'transfer_in' | 'payout', amount: number): number | null {
  const [fee, setFee] = useState<number | null>(null);
  useEffect(() => {
    if (!(amount > 0)) { setFee(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api<{ data: { charge: number } }>(`/api/wallet/fee?kind=${kind}&amount=${amount}`)
        .then(r => { if (live) setFee(r.data.charge); })
        .catch(() => { if (live) setFee(null); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [kind, amount]);
  return fee;
}
