import React, { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Landmark } from 'lucide-react-native';
import { api } from '../lib/api';
import { Button, Card, IconTile, T } from './ui';
import { useTheme } from '../theme';

type Mandate = { id?: string; status: string; readyToDebit: boolean; bankName: string | null; accountLast4: string | null; url: string | null };
type View_ = {
  enabled: boolean;
  hasLoan: boolean;
  mandate: Mandate | null;
  accounts?: Mandate[];
  canAddAccount?: boolean;
  maxAccounts?: number;
  /** Banks direct debit works with; null or missing when not known. */
  supportedBanks?: string[] | null;
};

const accountLabel = (m: Mandate) => [m.bankName, m.accountLast4 ? `•••• ${m.accountLast4}` : null].filter(Boolean).join(' ') || 'Bank account';

/**
 * "Pay automatically from your bank": sets up a direct debit so weekly payments are taken
 * from the rider's bank account. A rider can add more than one account: if one is short on
 * the due day, the next one is tried. Hidden when not offered.
 */
export default function DirectDebitCard() {
  const c = useTheme();
  const [state, setState] = useState<View_ | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ data?: View_ } & View_>('/api/payments/mandate').then(r => setState(r.data ?? r)).catch(() => setState(null));
  }, []);
  useEffect(load, [load]);

  if (!state?.enabled || !state.hasLoan) return null;
  const m = state.mandate;
  const on = (state.accounts ?? (m ? [m] : [])).filter(a => a.readyToDebit);
  const settingUp = (state.accounts ?? []).filter(a => !a.readyToDebit);

  const banksNote = state.supportedBanks?.length ? (
    <T v="caption" color={c.ink2} style={{ marginTop: 10 }}>
      Banks that work: {state.supportedBanks.join(', ')}. If your bank isn&apos;t listed, you can&apos;t link it yet; you can still pay from your wallet or with a card.
    </T>
  ) : null;

  const start = async (addAccount = false) => {
    setBusy(true);
    try {
      const r = await api<any>('/api/payments/mandate', { method: 'POST', body: { returnTo: 'app', ...(addAccount ? { addAccount: true } : {}) } });
      const url: string | undefined = r.url ?? r.data?.url;
      if (!url) throw new Error('We could not start the bank setup. Please try again.');
      await WebBrowser.openAuthSessionAsync(url, 'dandoev://direct-debit-done');
      await api('/api/payments/mandate', { method: 'PATCH' }).catch(() => null);
      load();
    } catch (e: any) {
      Alert.alert('Could not set up', e.message);
    } finally {
      setBusy(false);
    }
  };

  if (on.length > 0) {
    return (
      <Card style={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <IconTile icon={Landmark} tone="pos" />
          <View style={{ flex: 1 }}>
            <T v="headline">Automatic payments are on</T>
            {on.map(a => (
              <T key={a.id ?? accountLabel(a)} v="caption">{accountLabel(a)}</T>
            ))}
            {settingUp.length > 0 ? (
              <T v="caption" color={c.ink3} style={{ marginTop: 4 }}>
                Another account is still being confirmed by the bank.
              </T>
            ) : null}
          </View>
        </View>
        {state.canAddAccount ? (
          <>
            <T v="caption" color={c.ink2} style={{ marginTop: 12 }}>
              Paid into another account? Add it too (up to {state.maxAccounts ?? 3}). If one account is short on the due day, we take the payment from the next one.
            </T>
            {banksNote}
            <Button
              variant="secondary"
              title={settingUp.some(a => a.url) ? 'Continue adding account' : 'Add another bank account'}
              onPress={() => start(true)}
              loading={busy}
              style={{ height: 44, marginTop: 10, borderRadius: 13 }}
            />
          </>
        ) : null}
      </Card>
    );
  }

  const pending = !!m && !m.readyToDebit && ['initiated', 'approved'].includes(m.status);
  return (
    <Card style={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <IconTile icon={Landmark} tone="neu" />
        <View style={{ flex: 1 }}>
          <T v="headline">Pay automatically from your bank</T>
          <T v="caption" color={c.ink2}>
            {pending ? 'Your bank is still confirming. Finish the steps if you stopped halfway.' : 'Never miss a week. We take each payment from your bank on the due day.'}
          </T>
          {!pending ? (
            <T v="caption" color={c.ink3} style={{ marginTop: 6 }}>
              You&apos;ll confirm with a small transfer (₦50, or ₦100 from some banks) from the account. Each payment taken from your bank includes a ₦50 service charge. Once it&apos;s on, you can add your other bank accounts too.
            </T>
          ) : null}
        </View>
      </View>
      {banksNote}
      <Button title={pending ? 'Continue setup' : 'Set up'} onPress={() => start()} loading={busy} style={{ height: 46, marginTop: 14, borderRadius: 13 }} />
    </Card>
  );
}
