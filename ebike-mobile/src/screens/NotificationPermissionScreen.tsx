import React, { useEffect, useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { Bell, CalendarClock, Receipt, Truck } from 'lucide-react-native';
import { Button, Cell, Group, Pad, Screen, T, TopBar } from '../components/ui';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { markSeen } from '../lib/security';
import { continueSetup } from '../lib/setup';
import { pushPermission, PushPermission, requestPushPermission } from '../lib/usePushNotifications';

/** 3.37 Notification permission — shown before the system prompt, so the request comes with a reason. */
export default function NotificationPermissionScreen() {
  const c = useTheme();
  const nav = useNav();
  const setup = !!useParams<'NotificationPermission'>()?.setup;
  const [perm, setPerm] = useState<PushPermission | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { pushPermission().then(setPerm); }, []);

  const done = async () => {
    await markSeen('NotificationPermission');
    if (setup) continueSetup(nav, 'NotificationPermission');
    else nav.back();
  };

  const turnOn = async () => {
    if (perm === 'denied') { Linking.openSettings(); return; }
    setBusy(true);
    const ok = await requestPushPermission().catch(() => false);
    setBusy(false);
    if (!ok) Alert.alert('Notifications are off', 'You can turn them on later in your phone’s settings.');
    done();
  };

  return (
    <Screen
      topBar={<TopBar onBack={!setup && nav.canGoBack ? nav.back : undefined} />}
      footer={perm === 'granted'
        ? <Button title="Done" onPress={done} />
        : <><Button title={perm === 'denied' ? 'Open settings' : 'Turn on notifications'} onPress={turnOn} loading={busy} disabled={perm === 'unsupported'} /><Button variant="text" title="Maybe later" onPress={done} /></>}
    >
      <Pad style={{ alignItems: 'center', paddingTop: 36 }}>
        <View style={{ width: 96, height: 96, borderRadius: 30, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Bell size={46} color={c.brandOnSurface} strokeWidth={1.4} />
          <View style={{ position: 'absolute', top: 24, right: 26, width: 14, height: 14, borderRadius: 7, backgroundColor: c.crit, borderWidth: 2.5, borderColor: c.tint }} />
        </View>
        <T v="title1" style={{ marginTop: 26, textAlign: 'center' }}>{perm === 'granted' ? 'Notifications are on' : 'Never miss a payment'}</T>
        <T v="body" style={{ marginTop: 10, textAlign: 'center', maxWidth: 300 }}>
          We'll only notify you about your money and your bike. No marketing.
        </T>
        {perm === 'denied' ? (
          <T v="caption" color={c.warn} style={{ marginTop: 12, textAlign: 'center' }}>Notifications are turned off for DandoEV in your phone's settings.</T>
        ) : perm === 'unsupported' ? (
          <T v="caption" style={{ marginTop: 12, textAlign: 'center' }}>Notifications need a real phone, not a simulator.</T>
        ) : null}
      </Pad>
      <Pad style={{ marginTop: 32 }}>
        <Group>
          <Cell icon={CalendarClock} title="Payment reminders" subtitle="The day before each due date" />
          <Cell icon={Receipt} title="Receipts" subtitle="When a payment or top‑up lands" />
          <Cell icon={Truck} title="Order & delivery" subtitle="Each step until it reaches you" />
        </Group>
      </Pad>
    </Screen>
  );
}
