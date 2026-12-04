import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { ShieldAlert } from 'lucide-react-native';
import { Sheet } from './inputs';
import { Button, T } from './ui';
import { font, useTheme } from '../theme';
import { useIsVisible } from '../navigation';
import { api } from '../lib/api';
import { dayMonthYear, time } from '../lib/format';
import { signOutTo } from '../lib/session';
import type { SignInEvent } from '../lib/types';

const COUNTRIES: Record<string, string> = { NG: 'Nigeria', GB: 'United Kingdom', US: 'United States', GH: 'Ghana', ZA: 'South Africa', KE: 'Kenya', CA: 'Canada', AE: 'United Arab Emirates', FR: 'France', DE: 'Germany', CN: 'China', IN: 'India' };
export const countryName = (code: string | null) => (code ? COUNTRIES[code] ?? code : null);
export const placeOf = (e: Pick<SignInEvent, 'city' | 'country'>, long = false) =>
  [e.city, long ? countryName(e.country) : e.country].filter(Boolean).join(', ') || 'Unknown location';

export async function answerSignIn(event: SignInEvent, wasMe: boolean): Promise<void> {
  const res = await api<{ signedOut?: boolean; message?: string }>(`/api/user/sign-in-events/${event.id}/review`, { method: 'POST', body: { wasMe } });
  if (res.signedOut) {
    Alert.alert('Your account is secured', res.message ?? 'We signed you out everywhere. Reset your password to sign in again.', [
      { text: 'Reset password', onPress: () => signOutTo('ForgotPassword') },
    ], { cancelable: false });
  }
}

/** 3.34 "Was this you?" — a sheet after a flagged sign-in. The protective option is the primary action. */
export function WasThisYouSheet({ event, onDone }: { event: SignInEvent | null; onDone: () => void }) {
  const c = useTheme();
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);

  const answer = async (wasMe: boolean) => {
    if (!event) return;
    setBusy(wasMe ? 'yes' : 'no');
    try {
      await answerSignIn(event, wasMe);
      onDone();
    } catch (e: any) {
      Alert.alert("Couldn't save your answer", e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet visible={!!event} onClose={onDone} dismissable={false}>
      {event ? (
        <>
          <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: c.warnTint, alignItems: 'center', justifyContent: 'center' }}>
            <ShieldAlert size={26} color={c.warn} strokeWidth={1.6} />
          </View>
          <T v="title2" style={{ marginTop: 16 }}>Was this you?</T>
          <T v="body" style={{ marginTop: 6 }}>Someone signed in to your account from a new location.</T>
          <View style={{ marginTop: 18, marginBottom: 22, borderRadius: 14, backgroundColor: c.paper, paddingHorizontal: 16, paddingVertical: 4 }}>
            <Detail label="Location" value={placeOf(event, true)} />
            <Detail label="Device" value={event.device} />
            <Detail label="Time" value={`${dayMonthYear(event.createdAt)}, ${time(event.createdAt)}`} last />
          </View>
          <Button title="No, secure my account" onPress={() => answer(false)} loading={busy === 'no'} disabled={!!busy} />
          <Button variant="secondary" title="Yes, it was me" onPress={() => answer(true)} loading={busy === 'yes'} disabled={!!busy} style={{ marginTop: 8 }} />
        </>
      ) : null}
    </Sheet>
  );
}

function Detail({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, borderBottomWidth: last ? 0 : 1, borderBottomColor: c.line2, gap: 12 }}>
      <Text style={{ fontFamily: font.regular, fontSize: 14, color: c.ink2 }}>{label}</Text>
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: c.ink, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

/**
 * Checks for flagged sign-ins the customer hasn't answered, each time the
 * signed-in app comes into view, and asks about the most recent one.
 */
export function SecurityCheck() {
  const visible = useIsVisible();
  const [event, setEvent] = useState<SignInEvent | null>(null);

  const check = useCallback(() => {
    api<{ data: SignInEvent[] }>('/api/user/sign-in-events')
      .then(r => setEvent(r.data.find(e => e.review === 'needed') ?? null))
      .catch(() => null);
  }, []);

  useEffect(() => { if (visible) check(); }, [visible, check]);

  return <WasThisYouSheet event={event} onDone={() => setEvent(null)} />;
}
