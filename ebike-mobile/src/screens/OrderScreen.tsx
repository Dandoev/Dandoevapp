import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { CreditCard, LocateFixed, MapPin } from 'lucide-react-native';
import { BikeImage, Button, Card, Checkbox, Chip, Group, Note, Pad, Screen, T, Timeline, TimelineStep, TopBar } from '../components/ui';
import { InvoiceActions } from '../components/InvoiceActions';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { openPaystackCheckout } from '../lib/paystackCheckout';
import { useCheckOnReturn } from '../lib/useCheckOnReturn';
import { naira } from '../lib/format';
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

  // Not paid yet (bought outright or pre-ordered): pay now, or cancel it.
  const unpaid = status === 'pending' && !order.loanId;
  const [reference, setReference] = useState<string | null>(null);

  const checkPaid = async (quiet = false) => {
    if (!reference) return;
    try {
      const res = await api<{ data: { status: string } }>(`/api/payments/verify?reference=${encodeURIComponent(reference)}`);
      if (res.data.status === 'success') {
        setStatus('confirmed');
        setReference(null);
        Alert.alert('Payment received', "Your order is confirmed. We'll call you to arrange delivery or pick-up.");
      } else if (!quiet) {
        Alert.alert('Not paid yet', "Paystack hasn't received your payment. Finish paying in the browser, or try another payment method.");
      }
    } catch (e: any) {
      if (!quiet) Alert.alert("Couldn't check your payment", e.message);
    }
  };
  useCheckOnReturn(!!reference, () => { checkPaid(true); });

  const payNow = async () => {
    setBusy(true);
    try {
      // The server charges the order's own total; the amount here is only a fallback.
      const pay = await api<{ data: { authorizationUrl: string; reference: string } }>('/api/payments/initialize', {
        method: 'POST',
        idempotent: true,
        body: { amount: Number(order.totalAmount), orderId: order.id, metadata: { source: 'mobile', purpose: 'outright_purchase' } },
      });
      setReference(pay.data.reference);
      await openPaystackCheckout(pay.data.authorizationUrl);
    } catch (e: any) {
      Alert.alert("Couldn't start the payment", e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = () => {
    Alert.alert('Cancel this order?', `Your ${order.bike.name} order will be cancelled. You haven't paid for it, so nothing is charged.`, [
      { text: 'Keep order', style: 'cancel' },
      {
        text: 'Cancel order',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await api(`/api/orders/${order.id}/cancel`, { method: 'POST' });
            setStatus('cancelled');
          } catch (e: any) {
            Alert.alert("Couldn't cancel the order", e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const canConfirm = status === 'shipped';
  const allChecked = checks.every(Boolean);
  const labels = ['The frame number matches your documents', 'You received the charger and keys', 'The bike powers on and rides'];

  return (
    <Screen
      topBar={<TopBar title="Your order" onBack={nav.back} />}
      footer={canConfirm ? <Button title="I've received my bike" onPress={confirm} loading={busy} disabled={!allChecked} />
        : unpaid ? (
          <View style={{ gap: 8 }}>
            {reference
              ? <Button title="I've paid" onPress={() => checkPaid()} loading={busy} />
              : <Button icon={CreditCard} title={`Pay ${naira(Number(order.totalAmount))}`} onPress={payNow} loading={busy} />}
            {reference ? <Button variant="text" title="Pay again or another way" onPress={payNow} disabled={busy} /> : null}
            <Button variant="text" title="Cancel order" onPress={cancelOrder} disabled={busy} />
          </View>
        ) : undefined}
    >
      <Pad>
        <Card style={{ overflow: 'hidden', marginTop: 8 }}>
          <BikeImage uri={order.bike.images?.[0]} height={150} />
          <View style={{ padding: 16, flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <T v="headline">{order.bikeColor ? `${order.bike.name} · ${order.bikeColor}` : order.bike.name}</T>
              <T v="caption">{order.trackingNumber ? `Tracking ${order.trackingNumber}` : `Order ${order.id.slice(0, 8).toUpperCase()}`}</T>
            </View>
            <Chip tone={st.tone} label={st.label} />
          </View>
        </Card>

        {unpaid ? (
          <Note icon={CreditCard}>
            {`Not paid yet: ${naira(Number(order.totalAmount))}${order.quantity && order.quantity > 1 ? ` for ${order.quantity} bikes` : ''}, delivery included. ${order.isPreorder ? 'Pay to confirm your pre-order' : 'Pay to confirm it, or cancel it if you no longer want it'}.`}
          </Note>
        ) : null}

        {status === 'cancelled' ? (
          <T v="body" style={{ marginTop: 20 }}>This order was cancelled. If you weren’t expecting this, contact support.</T>
        ) : (
          <View style={{ marginTop: 22, paddingHorizontal: 4 }}><Timeline steps={steps} /></View>
        )}

        {/* A plan bike: its invoice is ready as soon as they confirm they have it. */}
        {status === 'delivered' && order.loanId ? <View style={{ marginTop: 22 }}><InvoiceActions loanId={order.loanId} /></View> : null}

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
