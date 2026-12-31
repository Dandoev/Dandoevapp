import React, { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, Text, View } from 'react-native';
import { CircleAlert, CircleCheck, ExternalLink, MapPin, Minus, Plus, ShieldCheck, ShoppingCart, Trash2, Truck } from 'lucide-react-native';
import { Banner, BikeImage, Button, Card, Field, Hairline, Note, Pad, Row, Screen, Segmented, StatusHeader, STROKE, T, TopBar } from '../components/ui';
import { Select, STATES } from '../components/Select';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { openPaystackCheckout } from '../lib/paystackCheckout';
import { supabase } from '../lib/supabase';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, outrightDeliveryFee, outrightFees, useLoanTerms } from '../lib/bnpl';
import { clearCart, countOf, maxQtyFor, removeFromCart, syncCartWithStock, updateCartQty, useCart } from '../lib/cart';
import { useCheckOnReturn } from '../lib/useCheckOnReturn';
import { isBikeOutOfStock, useLiveBikes } from '../lib/stockStream';
import { clearDrafts, useClearDraftsOnLeave, useDraft } from '../lib/resume';
import { naira } from '../lib/format';

type Stage = 'cart' | 'waiting' | 'success' | 'failed';
type Delivery = 'home' | 'pickup';

/**
 * Multi-product cart & outright checkout. Outright purchases require no KYC:
 * calculates subtotal + delivery once, pays all items in one Paystack transaction,
 * and verifies payment before confirming all orders.
 */
export default function CartScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const { items: rawItems, count, subtotal } = useCart();
  const liveBikes = useLiveBikes(rawItems.map(x => x.bike));
  const liveById = new Map(liveBikes.map(b => [b.id, b]));
  const items = rawItems.map(x => ({ ...x, bike: liveById.get(x.bike.id) ?? x.bike }));
  // Someone else bought, or a bike sold out: bring the cart down to what's left, and say so.
  const [stockNote, setStockNote] = useState<string | null>(null);

  const d = 'cart.checkout';
  useClearDraftsOnLeave(d);
  const [stage, setStage] = useDraft<Stage>(`${d}.stage`, 'cart');
  const [delivery, setDelivery] = useDraft<Delivery>(`${d}.delivery`, 'home');
  const [form, setForm] = useDraft(`${d}.form`, { address: '', city: '', state: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useDraft<{ orderIds: string[]; total: number; fee: number; itemCount: number } | null>(`${d}.order`, null);
  const [reference, setReference] = useDraft<string | null>(`${d}.reference`, null);
  const [url, setUrl] = useDraft<string | null>(`${d}.url`, null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const phone = (data.user?.user_metadata?.phone as string | undefined) ?? data.user?.phone ?? '';
      if (phone) setForm(f => (f.phone ? f : { ...f, phone: phone.replace(/^\+?234/, '0') }));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (order) return; // already checking out: the server holds these bikes
    const changed = syncCartWithStock(liveBikes);
    if (changed.length) {
      setStockNote(changed.map(x => (x.now > 0 ? `Only ${x.now} ${x.name} left now` : `${x.name} sold out`)).join('. ') + '. We updated your cart.');
    }
  }, [liveBikes, order]);

  const fee = order?.fee ?? outrightDeliveryFee(delivery, form.state);
  const extra = items.reduce((sum, x, i) => {
    const f = outrightFees(Number(x.bike.price), x.quantity, i === 0);
    return { insurance: sum.insurance + f.insurance, processingFee: sum.processingFee + f.processingFee };
  }, { insurance: 0, processingFee: 0 });
  const total = order?.total ?? subtotal + extra.insurance + extra.processingFee + fee;
  const u = (k: keyof typeof form) => (v: string) => { setForm(f => ({ ...f, [k]: v })); setErrors(e => ({ ...e, [k]: '' })); };

  const validate = () => {
    const e: Record<string, string> = {};
    if (delivery === 'home') {
      if (form.address.trim().length < 5) e.address = 'Enter the street address';
      if (form.city.trim().length < 2) e.city = 'Enter the town or city';
      if (!form.state) e.state = 'Choose the state';
    }
    if (form.phone.replace(/\D/g, '').length < 10) e.phone = 'Enter a phone number we can call';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const payAll = async () => {
    if (!order && (items.length === 0 || !validate())) return;
    setBusy(true);
    try {
      let current = order;
      if (!current) {
        const res = await api<{ orderId: string; orderIds?: string[]; totalAmount: number; deliveryFee: number }>('/api/orders', {
          method: 'POST',
          idempotent: true,
          body: {
            items: items.map(x => ({ bikeId: x.bike.id, quantity: x.quantity, color: x.color })),
            paymentMethod: 'card',
            deliveryType: delivery,
            ...(delivery === 'home' ? { deliveryAddress: form.address.trim(), deliveryCity: form.city.trim(), deliveryState: form.state } : {}),
            deliveryPhone: form.phone.replace(/\s/g, ''),
          },
        });
        current = {
          orderIds: res.orderIds?.length ? res.orderIds : [res.orderId],
          total: Number(res.totalAmount),
          fee: Number(res.deliveryFee),
          itemCount: count,
        };
        setOrder(current);
      }

      const pay = await api<{ data: { authorizationUrl: string; reference: string } }>('/api/payments/initialize', {
        method: 'POST',
        idempotent: true,
        body: {
          amount: current.total,
          orderIds: current.orderIds,
          metadata: { source: 'mobile', purpose: 'outright_cart_purchase', itemCount: current.itemCount },
        },
      });
      setReference(pay.data.reference);
      setUrl(pay.data.authorizationUrl);
      setStage('waiting');
      await openPaystackCheckout(pay.data.authorizationUrl);
      verify(true); // closed the checkout: check straight away
    } catch (e: any) {
      Alert.alert(e.code === 'NOT_ENOUGH_STOCK' || e.code === 'OUT_OF_STOCK' ? 'Not enough in stock' : "Couldn't start the payment", e.message);
    } finally {
      setBusy(false);
    }
  };

  /** quiet: checked automatically on coming back from Paystack, so no "not paid yet" alert. */
  const verify = async (quiet = false) => {
    if (!reference || busy) return;
    setBusy(true);
    try {
      const res = await api<{ data: { status: string } }>(`/api/payments/verify?reference=${encodeURIComponent(reference)}`);
      if (res.data.status === 'success') {
        clearCart();
        clearDrafts(d);
        setStage('success');
      } else if (['abandoned', 'ongoing', 'pending'].includes(res.data.status)) {
        if (!quiet) Alert.alert('Not paid yet', 'Paystack hasn’t received your payment. Finish paying in the browser, then come back.');
      } else {
        setStage('failed');
      }
    } catch (e: any) {
      if (!quiet) Alert.alert("Couldn't check your payment", e.message);
    } finally {
      setBusy(false);
    }
  };
  // Back from Paystack: check straight away.
  useCheckOnReturn(stage === 'waiting', () => { verify(true); });

  if (stage === 'success') {
    return (
      <Screen footer={<Button title="Done" onPress={() => nav.reset('Main')} />}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Orders confirmed" align="center">
            {delivery === 'home'
              ? `Your outright purchase (${order?.itemCount ?? 1} item${(order?.itemCount ?? 1) === 1 ? '' : 's'}) is paid for. We'll call you on ${form.phone} to arrange delivery to ${form.city}.`
              : `Your outright purchase is paid for. We'll call you on ${form.phone} to arrange pick-up.`}
          </StatusHeader>
          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 30 }}>
            <Row label="Paid" value={naira(total)} bold />
            <Row label="Reference" value={reference ?? ''} />
          </Card>
          <T v="caption" style={{ textAlign: 'center', marginTop: 14 }}>You can follow your order from Home.</T>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'failed') {
    return (
      <Screen
        topBar={<TopBar onClose={nav.back} />}
        footer={
          <>
            <Button title="Try again" onPress={() => { setStage('cart'); setReference(null); }} />
            <Button variant="text" title="Back to cart" onPress={() => setStage('cart')} />
          </>
        }
      >
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleAlert} tone="crit" title="Payment didn't go through">
            Your bank declined it or the payment was cancelled. You haven't been charged.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (items.length === 0 && !order) {
    return (
      <Screen topBar={<TopBar title="Cart" onBack={nav.back} />} footer={<Button title="Browse bikes" onPress={() => nav.reset('Main', { tab: 'Shop' })} />}>
        <Pad style={{ paddingTop: 64 }}>
          <StatusHeader icon={ShoppingCart} tone="neu" title="Your cart is empty" align="center">
            Add one or more bikes for outright payment, then check out all at once with no KYC needed.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  const feeText = delivery === 'pickup' ? 'Free' : form.state ? naira(fee) : 'Choose a state';
  const locked = !!order;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        scroll
        topBar={<TopBar title={`Cart (${count})`} onBack={nav.back} />}
        footer={
          stage === 'waiting' ? (
            <>
              <Button title="I've paid" onPress={() => verify()} loading={busy} />
              <Button variant="text" icon={ExternalLink} title="Open checkout again" onPress={() => url && openPaystackCheckout(url).then(() => verify(true))} />
            </>
          ) : (
            <Button title={delivery === 'home' && !form.state ? 'Continue' : `Pay all ${naira(total)}`} onPress={payAll} loading={busy} />
          )
        }
      >
        <Pad>
          {stockNote ? <View style={{ marginTop: 8 }}><Banner tone="warn">{stockNote}</Banner></View> : null}
          <T v="overline" style={{ marginTop: 8, marginBottom: 10 }}>Items in your cart</T>
          <View style={{ gap: 10 }}>
            {items.map(({ bike, quantity, color }) => {
              const unit = Number(bike.price);
              const soldOut = isBikeOutOfStock(bike);
              const maxQty = maxQtyFor(bike) - (countOf(items, bike.id) - quantity); // other colours share the stock
              const preorder = bike.availability === 'pre_order';
              return (
                <Card key={`${bike.id}-${color ?? ''}`} style={{ padding: 14, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                  <BikeImage uri={bike.images?.[0]} height={54} radius={12} style={{ width: 66 }} />
                  <View style={{ flex: 1 }}>
                    <T v="headline">{color ? `${bike.name} · ${color}` : bike.name}</T>
                    <T v="caption" tabular>{soldOut ? 'Sold out' : `${naira(unit)} each · ${preorder ? 'Pre‑order' : typeof bike.stockQuantity === 'number' ? `${bike.stockQuantity} left` : 'In stock'}`}</T>
                    <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface, marginTop: 4, fontVariant: ['tabular-nums'] }}>
                      {naira(unit * quantity)}
                    </Text>
                  </View>
                  {!locked ? (
                    <View style={{ alignItems: 'flex-end', gap: 8 }}>
                      <Pressable onPress={() => removeFromCart(bike.id, color)} hitSlop={8} accessibilityLabel={`Remove ${bike.name}`}>
                        <Trash2 size={16} color={c.ink3} strokeWidth={STROKE} />
                      </Pressable>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.stone, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 4 }}>
                        <Pressable onPress={() => updateCartQty(bike.id, quantity - 1, color)} hitSlop={6} accessibilityLabel="Decrease quantity">
                          <Minus size={16} color={c.ink} />
                        </Pressable>
                        <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.ink, minWidth: 18, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
                          {quantity}
                        </Text>
                        <Pressable onPress={() => { if (quantity < maxQty) updateCartQty(bike.id, quantity + 1, color); }} hitSlop={6} accessibilityLabel="Increase quantity">
                          <Plus size={16} color={quantity >= maxQty ? c.ink3 : c.ink} />
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <T v="caption" tabular>{`Qty ${quantity}`}</T>
                  )}
                </Card>
              );
            })}
          </View>

          <T v="overline" style={{ marginTop: 24, marginBottom: 10 }}>How you'll get it</T>
          <Segmented
            options={[{ label: 'Out of hub delivery', value: 'home' as Delivery }, { label: 'Hub pick-up: Free', value: 'pickup' as Delivery }]}
            value={delivery}
            onChange={v => { if (!locked) setDelivery(v); }}
          />

          <View style={{ marginTop: 18 }}>
            {delivery === 'home' ? (
              <>
                <Select label="State" value={form.state} options={STATES} onChange={v => { if (!locked) u('state')(v); }} error={errors.state} />
                {form.state ? (
                  <Note icon={Truck} iconColor={c.brandOnSurface}>
                    {`Out of hub delivery to ${form.state} is ${naira(fee)}. In Lagos it's ${naira(BNPL.outrightDeliveryFeeLagos)}; other states ${naira(BNPL.outrightDeliveryFeeOtherStates)}. Hub pick-up is free.`}
                  </Note>
                ) : null}
                <View style={{ height: 14 }} />
                <Field label="Street address" value={form.address} onChangeText={u('address')} error={errors.address} editable={!locked} autoComplete="street-address" />
                <Field label="Town or city" value={form.city} onChangeText={u('city')} error={errors.city} editable={!locked} />
              </>
            ) : (
              <Note icon={MapPin} iconColor={c.brandOnSurface}>We'll call you to arrange a time to collect your bikes from our store.</Note>
            )}
            <View style={{ height: delivery === 'home' ? 0 : 14 }} />
            <Field label="Phone number" value={form.phone} onChangeText={u('phone')} error={errors.phone} keyboardType="phone-pad" editable={!locked} helper="We'll call this number about your delivery" />
          </View>

          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 18 }}>
            <Row label={`Items (${count})`} value={naira(subtotal)} />
            {BNPL.outrightInsurance !== false ? <InsuranceRow value={naira(extra.insurance)} /> : null}
            {BNPL.outrightProcessingFee === true ? <Row label="Processing fee" value={naira(extra.processingFee)} /> : null}
            <Row label={delivery === 'pickup' ? 'Hub pick-up' : `Out of hub delivery${form.state ? ` to ${form.state}` : ''}`} value={feeText} />
            <Hairline />
            <Row label="Total to pay" value={delivery === 'home' && !form.state ? '—' : naira(total)} bold />
          </Card>

          {stage === 'waiting' ? (
            <T v="body" style={{ marginTop: 20, textAlign: 'center' }}>Finish paying in the Paystack page that opened, then come back and tap “I’ve paid” to verify.</T>
          ) : (
            <Note icon={ShieldCheck} iconColor={c.pos}>No KYC needed for outright cart purchases. Pay the combined total on Paystack and verify your payment.</Note>
          )}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
