import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Bike, CircleCheck, Lock, Wallet } from 'lucide-react-native';
import { Button, Card, Pad, Screen, StatusHeader, T } from '../components/ui';
import { font, radius, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { naira } from '../lib/format';
import { nextScreenFor } from '../lib/kycLimits';
import type { KycProgress, LevelLimit } from '../lib/types';

/**
 * "You've done Level N": what the rider can do now (bikes and amount for their level),
 * and what the next level unlocks. Riders don't have to do every level at once:
 * they verify as far as the bike and plan they want needs.
 */
export default function KycLevelDoneScreen() {
  const c = useTheme();
  const nav = useNav();
  const { level } = useParams<'KycLevelDone'>();
  const q = useAsync(() => api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data));
  const k = q.data;
  const now = k?.limits.limits.find(l => l.level === level);
  const next = k?.limits.limits.find(l => l.level === level + 1);
  const go = k ? nextScreenFor(k) : null;

  const Allow = ({ l, muted }: { l: LevelLimit; muted?: boolean }) => (
    <View style={{ gap: 10 }}>
      <Row icon={Bike} muted={muted} text={`Up to ${l.maxBikes} bike${l.maxBikes === 1 ? '' : 's'} on a plan at once`} />
      <Row icon={Wallet} muted={muted} text={`Borrow up to ${naira(l.maxLoan)} in total`} />
    </View>
  );
  const Row = ({ icon: Icon, text, muted }: { icon: typeof Bike; text: string; muted?: boolean }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 34, height: 34, borderRadius: radius.tile, backgroundColor: muted ? c.stone : c.tint, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={18} color={muted ? c.ink3 : c.brandOnSurface} />
      </View>
      <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 15.5, color: muted ? c.ink2 : c.ink }}>{text}</Text>
    </View>
  );

  return (
    <Screen
      footer={<>
        <Button title="Choose a bike" onPress={() => nav.reset('Main', { tab: 'Shop' })} />
        {next && go ? <Button variant="text" title={`Go on to Level ${next.level}`} onPress={() => (nav.replace as any)(go.name, go.params)} /> : null}
      </>}
    >
      <Pad style={{ paddingTop: 48 }}>
        <StatusHeader icon={CircleCheck} tone="pos" title={`Level ${level} done`} align="center">
          {level === 3 ? 'Your account is fully verified.' : 'You can apply for a bike now, up to what this level allows.'}
        </StatusHeader>

        {!k ? (
          <View style={{ paddingTop: 32 }}><ActivityIndicator color={c.brandOnSurface} /></View>
        ) : (
          <>
            {now ? (
              <Card style={{ padding: 18, marginTop: 28 }}>
                <T v="callout" style={{ marginBottom: 14 }}>What you can do now</T>
                <Allow l={now} />
              </Card>
            ) : null}
            {next ? (
              <Card style={{ padding: 18, marginTop: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <Lock size={15} color={c.ink3} />
                  <T v="callout">Level {next.level} unlocks more</T>
                </View>
                <T v="caption" style={{ marginBottom: 14 }}>{next.needs}. A few minutes.</T>
                <Allow l={next} muted />
              </Card>
            ) : null}
          </>
        )}
      </Pad>
    </Screen>
  );
}
