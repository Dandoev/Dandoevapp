import React, { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Landmark } from 'lucide-react-native';
import { api } from '../lib/api';
import { Button, Card, IconTile, T } from './ui';
import { useTheme } from '../theme';

type Mandate = { status: string; readyToDebit: boolean; bankName: string | null; accountLast4: string | null; url: string | null } | null;
type View_ = { enabled: boolean; hasLoan: boolean; mandate: Mandate };

/**
 * "Pay automatically from your bank": sets up a Mono direct debit so weekly
 * payments are taken from the rider's bank account. Hidden when not offered.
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

  if (m?.readyToDebit) {
    return (
      <Card style={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <IconTile icon={Landmark} tone="pos" />
        <View style={{ flex: 1 }}>
          <T v="headline">Automatic payments are on</T>
          <T v="caption">{[m.bankName, m.accountLast4 ? `•••• ${m.accountLast4}` : null].filter(Boolean).join(' ') || 'From your bank account'}</T>
        </View>
      </Card>
    );
  }

  const start = async () => {
    setBusy(true);
    try {
      const r = await api<any>('/api/payments/mandate', { method: 'POST', body: { returnTo: 'app' } });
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

  const pending = !!m && !m.readyToDebit;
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
              This also covers your other bank accounts linked to your BVN (up to 3). If your main account is short on the due day, the payment is taken from one of them instead.
            </T>
          ) : null}
        </View>
      </View>
      <Button title={pending ? 'Continue setup' : 'Set up'} onPress={start} loading={busy} style={{ height: 46, marginTop: 14, borderRadius: 13 }} />
    </Card>
  );
}
