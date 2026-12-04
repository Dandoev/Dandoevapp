import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Landmark, CircleCheck, Clock, CircleAlert } from 'lucide-react-native';
import { Button, Card, Cell, STROKE, T } from './ui';
import { useTheme } from '../theme';
import { useNav } from '../navigation';
import { api, ApiError } from '../lib/api';
import type { CreditCheckInfo } from '../lib/types';

/** Where the Mono page hands back to the app when linking is done. */
const RETURN_URL = 'dandoev://bank-linked';

const label = (a: { bankName: string | null; accountLast4: string | null }) =>
  a.bankName ? `${a.bankName}${a.accountLast4 ? ` ••${a.accountLast4}` : ''}` : 'Bank account';

/**
 * Asks the applicant to connect a bank account through Mono, so we can check the plan is
 * affordable from their real income and spending. When the first account isn't enough,
 * they can connect another (up to accountsAllowed).
 */
export function BankCheckCard({ loanId, info, onChanged }: { loanId: string; info: CreditCheckInfo; onChanged: () => void }) {
  const nav = useNav();
  const c = useTheme();
  const [busy, setBusy] = useState(false);

  const another = info.affordability === 'needs_more_evidence';
  const atLimit = info.accountsChecked >= info.accountsAllowed;
  const checking = info.status === 'checking';
  const wantsAccount = !checking && !atLimit && (info.status !== 'done' || another);

  const connect = async () => {
    setBusy(true);
    try {
      const { data } = await api<{ data: { status: string; monoUrl: string | null } }>('/api/credit-check', { method: 'POST', body: { loanId } });
      if (data.monoUrl) await WebBrowser.openAuthSessionAsync(data.monoUrl, RETURN_URL);
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'bvn_required') {
        Alert.alert('Verify your BVN first', 'We need your BVN before you connect your bank.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Verify now', onPress: () => nav.push('KycLevel1', { kind: 'bvn' }) },
        ]);
      } else if (e instanceof ApiError && e.code === 'bank_limit_reached') {
        Alert.alert('No more accounts', "You've connected the most bank accounts we can check for this application.");
        onChanged();
      } else {
        Alert.alert("Couldn't open bank linking", e instanceof Error ? e.message : 'Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const list = info.accounts.length > 0 && (
    <View style={{ marginTop: wantsAccount ? 12 : 0 }}>
      {info.accounts.map((a, i) => (
        <Cell
          key={i}
          icon={a.state === 'checked' ? CircleCheck : a.state === 'checking' ? Clock : CircleAlert}
          tone={a.state === 'checked' ? 'pos' : a.state === 'checking' ? 'info' : 'warn'}
          title={label(a)}
          subtitle={a.state === 'checked' ? 'Checked' : a.state === 'checking' ? "We're reading your statement now" : a.message ?? "We couldn't read this account"}
        />
      ))}
    </View>
  );

  if (!wantsAccount) {
    return (
      <Card style={{ marginTop: 16, paddingHorizontal: 4 }}>
        {list || (
          <Cell icon={checking ? Clock : CircleCheck} tone={checking ? 'info' : 'pos'} title="Bank account connected"
            subtitle={checking ? "We're reading your statement now." : 'Thanks, this helps us review your application.'} />
        )}
        {atLimit && another && (
          <T v="caption" style={{ paddingHorizontal: 14, paddingBottom: 12 }}>You've connected the most accounts we can check for this application.</T>
        )}
      </Card>
    );
  }

  const failed = info.status === 'failed';
  const title = another ? 'Connect another bank account' : failed ? 'Connect your bank again' : 'Connect your bank account';
  const body = another
    ? 'Use the account your salary or earnings are paid into. We check each account on its own.'
    : failed
      ? "We couldn't read your last bank connection. Try again, or use another account you get paid into."
      : 'Helps us decide on your application faster. Use the account you get paid into.';

  return (
    <Card style={{ marginTop: 16, padding: 18 }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Landmark size={22} color={c.ink} strokeWidth={STROKE} />
        <T v="headline" style={{ flex: 1 }}>{title}</T>
      </View>
      <T v="body" style={{ marginTop: 8 }}>{body}</T>
      {list}
      <T v="caption" style={{ marginTop: 8 }}>
        You log in to your bank securely through Mono. We can't see your password or move money from your account.
      </T>
      <Button
        title={info.status === 'not_finished' ? 'Finish connecting' : another ? 'Connect another account' : 'Connect bank'}
        onPress={connect}
        loading={busy}
        style={{ marginTop: 14 }}
      />
    </Card>
  );
}
