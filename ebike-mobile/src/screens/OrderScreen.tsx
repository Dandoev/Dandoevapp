import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { LocateFixed, MapPin } from 'lucide-react-native';
import { BikeImage, Button, Card, Checkbox, Chip, Group, Note, Pad, Screen, T, Timeline, TimelineStep, TopBar } from '../components/ui';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { captureLocationOnce } from '../lib/location';
import { dayMonthYear, time } from '../lib/format';
import { orderStatus } from '../lib/status';
import type { OrderStatus } from '../lib/types';

const FLOW: { status: OrderStatus; title: string }[] = [
  { status: 'confirmed', title: 'Order confirmed' },
  { status: 'processing', title: 'Prepared & checked' },
  { status: 'shipped', title: 'Out for delivery' },
  { status: 'delivered', title: 'Delivered' },
];

/** 3.27 Order tracking · 3.28 Confirm delivery */
export default function OrderScreen() {
  const nav = useNav();
  const c = useTheme();
  const { order } = useParams<'Order'>();
  const [status, setStatus] = useState<OrderStatus>(order.status);
  const [checks, setChecks] = useState([false, false, false]);
  const [busy, setBusy] = useState(false);
  const st = orderStatus[status];

  const idx = FLOW.findIndex(f => f.status === status);
  const steps: TimelineStep[] = FLOW.map((f, i) => ({
    title: f.title,
    subtitle: i === idx ? (i === 0 ? `${dayMonthYear(order.createdAt)}, ${time(order.createdAt)}` : `Updated ${dayMonthYear(order.updatedAt)}`) : undefined,
    state: i < idx || status === 'delivered' ? 'done' : i === idx ? 'now' : 'todo',
  }));

  const confirm = async () => {
    setBusy(true);
    try {
      // Recorded once, with permission, as proof of where the bike was handed over. Declining never blocks.
      const location = await captureLocationOnce();
      const res = await api<{ message?: string }>(`/api/orders/${order.id}/confirm-delivery`, { method: 'POST', body: location ? { location } : {} });
      setStatus('delivered');
      Alert.alert('Delivery confirmed', res.message ?? 'Enjoy the ride.');
    } catch (e: any) {
      Alert.alert("Couldn't confirm delivery", e.message);
    } finally {
      setBusy(false);
    }
  };

  const canConfirm = status === 'shipped';
  const allChecked = checks.every(Boolean);
  const labels = ['The frame number matches your documents', 'You received the charger and keys', 'The bike powers on and rides'];

  return (
    <Screen
      topBar={<TopBar title="Your order" onBack={nav.back} />}
      footer={canConfirm ? <Button title="I've received my bike" onPress={confirm} loading={busy} disabled={!allChecked} /> : undefined}
    >
      <Pad>
        <Card style={{ overflow: 'hidden', marginTop: 8 }}>
          <BikeImage uri={order.bike.images?.[0]} height={150} />
          <View style={{ padding: 16, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <T v="headline">{order.bike.name}</T>
              <T v="caption">{order.trackingNumber ? `Tracking ${order.trackingNumber}` : `Order ${order.id.slice(0, 8).toUpperCase()}`}</T>
            </View>
            <Chip tone={st.tone} label={st.label} />
          </View>
        </Card>

        {status === 'cancelled' ? (
          <T v="body" style={{ marginTop: 20 }}>This order was cancelled. If you weren’t expecting this, contact support.</T>
        ) : (
          <View style={{ marginTop: 22, paddingHorizontal: 4 }}><Timeline steps={steps} /></View>
        )}

        {order.deliveryAddress ? <Note icon={MapPin}>{[order.deliveryAddress, order.deliveryCity].filter(Boolean).join(', ')}</Note> : null}

        {canConfirm ? (
          <>
            <T v="headline" style={{ marginTop: 26, marginBottom: 12 }}>When it arrives, check</T>
            <Group>
              {labels.map((l, i) => (
                <View key={l} style={{ padding: 16 }}>
                  <Checkbox checked={checks[i]} onChange={v => setChecks(checks.map((x, j) => (j === i ? v : x)))}>
                    <T v="bodyMedium">{l}</T>
                  </Checkbox>
                </View>
              ))}
            </Group>
            <Note icon={LocateFixed}>We'll save your location once, to record where the bike was handed over. You can say no and still confirm.</Note>
          </>
        ) : null}
      </Pad>
    </Screen>
  );
}
