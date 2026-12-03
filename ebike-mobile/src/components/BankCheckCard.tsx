import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Landmark, CircleCheck, Clock } from 'lucide-react-native';
import { Button, Card, Cell, STROKE, T } from './ui';
import { useTheme } from '../theme';
import { useNav } from '../navigation';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';

type CheckStatus = 'not_started' | 'not_finished' | 'checking' | 'done' | 'failed';
type CheckInfo = { status: CheckStatus; bankName: string | null; accountLast4: string | null };

/** Where the Mono page hands back to the app when linking is done. */
const RETURN_URL = 'dandoev://bank-linked';

/**
 * Asks the applicant to connect their bank account through Mono, so we can
 * check the plan is affordable from their real income and spending.
 */
export function BankCheckCard({ loanId }: { loanId: string }) {
  const nav = useNav();
  const c = useTheme();
  const q = useAsync(() => api<{ data: CheckInfo }>(`/api/credit-check?loanId=${loanId}`).then(r => r.data), [loanId]);
  const [busy, setBusy] = useState(false);
  const info = q.data;
  if (!info) return null;

  const bank = info.bankName ? `${info.bankName}${info.accountLast4 ? ` ••${info.accountLast4}` : ''}` : 'Your bank account';

  if (info.status === 'done' || info.status === 'checking') {
    return (
      <Card style={{ marginTop: 16 }}>
        <Cell
          icon={info.status === 'done' ? CircleCheck : Clock}
          tone={info.status === 'done' ? 'pos' : 'info'}
          title="Bank account connected"
          subtitle={info.status === 'done' ? `${bank}. Thanks, this helps us review your application.` : `${bank}. We're reading your statement now.`}
        />
      </Card>
    );
  }

  const connect = async () => {
    setBusy(true);
    try {
      const { data } = await api<{ data: { status: CheckStatus; monoUrl: string | null } }>('/api/credit-check', { method: 'POST', body: { loanId } });
      if (data.monoUrl) await WebBrowser.openAuthSessionAsync(data.monoUrl, RETURN_URL);
      q.reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'bvn_required') {
        Alert.alert('Verify your BVN first', 'We need your BVN before you connect your bank.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Verify BVN', onPress: () => nav.push('VerifyBvn') },
        ]);
      } else {
        Alert.alert("Couldn't open bank linking", e instanceof Error ? e.message : 'Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginTop: 16, padding: 18 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Landmark size={22} color={c.ink} strokeWidth={STROKE} />
        <T v="headline" style={{ flex: 1 }}>{info.status === 'failed' ? 'Connect your bank again' : 'Connect your bank account'}</T>
      </View>
      <T v="body" style={{ marginTop: 8 }}>
        {info.status === 'failed'
          ? "We couldn't read your last bank connection. Try again, or use another account you get paid into."
          : 'Helps us decide on your application faster. Use the account you get paid into.'}
      </T>
      <T v="caption" style={{ marginTop: 8 }}>
        You log in to your bank securely through Mono. We can't see your password or move money from your account.
      </T>
      <Button title={info.status === 'not_finished' ? 'Finish connecting' : 'Connect bank'} onPress={connect} loading={busy} style={{ marginTop: 14 }} />
    </Card>
  );
}
