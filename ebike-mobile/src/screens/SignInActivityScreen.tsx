import React, { useMemo, useState } from 'react';
import { Alert, RefreshControl, View } from 'react-native';
import { Globe, Monitor, ShieldAlert, Smartphone } from 'lucide-react-native';
import { Button, Note, Card, Cell, Chip, ErrorState, Group, Pad, Screen, Skeleton, T, TopBar } from '../components/ui';
import { placeOf, WasThisYouSheet } from '../components/SecurityCheck';
import { useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, time } from '../lib/format';
import { thisDeviceLabel } from '../lib/device';
import { supabase } from '../lib/supabase';
import type { SignInEvent } from '../lib/types';

/** 3.33 Sign-in activity — device, city and time. Sign-ins from outside Nigeria are flagged, matching the server check. */
export default function SignInActivityScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: SignInEvent[] }>('/api/user/sign-in-events').then(r => r.data));
  const [reviewing, setReviewing] = useState<SignInEvent | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const { current, recent, needsReview } = useMemo(() => {
    const list = q.data ?? [];
    const cur = list.find(e => e.channel === 'mobile' && e.device?.toLowerCase() === thisDeviceLabel.toLowerCase()) ?? null;
    return {
      current: cur,
      recent: list.filter(e => e !== cur),
      needsReview: list.filter(e => e.review === 'needed'),
    };
  }, [q.data]);

  const signOutOthers = () => Alert.alert('Sign out of all other devices?', 'You’ll stay signed in on this phone.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Sign out others', style: 'destructive', onPress: async () => {
        setSigningOut(true);
        const { error } = await supabase.auth.signOut({ scope: 'others' });
        setSigningOut(false);
        if (error) Alert.alert("Couldn't sign out other devices", error.message);
        else Alert.alert('Done', 'Every other device has been signed out.');
      },
    },
  ]);

  const when = (e: SignInEvent) => {
    const d = new Date(e.createdAt);
    return new Date().toDateString() === d.toDateString() ? `Today, ${time(d)}` : `${dayMonthYear(d)}, ${time(d)}`;
  };

  return (
    <Screen
      topBar={<TopBar title="Sign‑in activity" onBack={nav.back} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      footer={<Button variant="secondary" title="Sign out of all other devices" onPress={signOutOthers} loading={signingOut} />}
    >
      <Pad style={{ marginTop: 6 }}>
        {needsReview.length ? (
          <Card onPress={() => setReviewing(needsReview[0])} style={{ padding: 16, flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: c.warnTint, borderColor: c.warnTint }}>
            <ShieldAlert size={22} color={c.warn} strokeWidth={1.7} />
            <View style={{ flex: 1 }}>
              <T v="bodyMedium">{`${needsReview.length} sign‑in${needsReview.length === 1 ? ' needs' : 's need'} your review`}</T>
              <T v="caption">From outside Nigeria · Tap to answer</T>
            </View>
          </Card>
        ) : null}

        {q.loading && !q.data ? (
          <View style={{ marginTop: 20, gap: 10 }}>{[0, 1, 2].map(i => <Skeleton key={i} w="100%" h={62} r={14} />)}</View>
        ) : !q.data ? (
          <ErrorState title="Couldn't load sign‑ins" message={q.error?.message ?? ''} onRetry={q.refresh} />
        ) : (
          <>
            {current ? (
              <>
                <T v="overline" style={{ marginTop: 22, marginBottom: 8, marginLeft: 4 }}>This device</T>
                <Group>
                  <Cell icon={Smartphone} tone="neu" title={current.device} subtitle={`${placeOf(current)} · Active now`} right={<Chip tone="pos" label="Current" />} />
                </Group>
              </>
            ) : null}

            <T v="overline" style={{ marginTop: 22, marginBottom: 8, marginLeft: 4 }}>Recent</T>
            {recent.length ? (
              <Group>
                {recent.map(e => (
                  <Cell
                    key={e.id}
                    icon={e.flagged ? Globe : e.channel === 'mobile' ? Smartphone : Monitor}
                    tone={e.flagged && e.review !== 'confirmed' ? 'warn' : 'neu'}
                    title={e.device}
                    subtitle={`${placeOf(e)} · ${when(e)}`}
                    onPress={e.review === 'needed' ? () => setReviewing(e) : undefined}
                    right={e.review === 'needed' ? <Chip tone="warn" label="Flagged" />
                      : e.review === 'disowned' ? <Chip tone="crit" label="Not you" />
                      : e.review === 'confirmed' ? <Chip tone="neu" label="You" /> : undefined}
                  />
                ))}
              </Group>
            ) : <T v="body">No other sign‑ins.</T>}

            <Note icon={Globe}>Locations are estimated from your internet connection, so they may show a nearby city. Your phone's GPS is never used for this.</Note>
          </>
        )}
      </Pad>
      <WasThisYouSheet event={reviewing} onDone={() => { setReviewing(null); q.reload(); }} />
    </Screen>
  );
}
