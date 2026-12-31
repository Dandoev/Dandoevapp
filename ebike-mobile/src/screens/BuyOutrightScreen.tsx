import React, { useEffect, useState } from 'react';
import { clearDrafts, useClearDraftsOnLeave, useDraft } from '../lib/resume';
import { Alert, KeyboardAvoidingView, Linking, Platform, View } from 'react-native';
import { CircleAlert, CircleCheck, ExternalLink, MapPin, ShieldCheck, Truck } from 'lucide-react-native';
import { BikeImage, Button, Card, Field, Hairline, Note, Pad, Row, Screen, Segmented, StatusHeader, T, TopBar } from '../components/ui';
import { Select, STATES } from '../components/Select';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { openPaystackCheckout } from '../lib/paystackCheckout';
import { supabase } from '../lib/supabase';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, outrightDeliveryFee, outrightFees, useLoanTerms } from '../lib/bnpl';
import { naira } from '../lib/format';
import { useCheckOnReturn } from '../lib/useCheckOnReturn';

type Stage = 'details' | 'waiting' | 'success' | 'failed';
type Delivery = 'home' | 'pickup';

/**
 * Buy a bike outright: delivery (fee by state, set in Admin → Loan Settings)
 * or free pick-up, then pay the full amount on Paystack's checkout.
 */
export default function BuyOutrightScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const { bike, quantity: chosen, color } = useParams<'BuyOutright'>();
  // How many: as chosen on the bike page. In stock, no more than are left; pre-order, any number.
  const quantity = Math.max(1, Math.min(chosen ?? 1, bike.availability === 'pre_order' ? 999 : Math.max(1, Number(bike.stockQuantity) || 1)));
  const unitPrice = Number(bike.price);
  const price = unitPrice * quantity;

  // Kept if the phone closes the app while they're paying in the browser (one draft per bike, quantity and colour).
  const d = `outright.${bike.id}${quantity > 1 ? `.x${quantity}` : ''}${color ? `.${color}` : ''}`;
  useClearDraftsOnLeave(d);
  const [stage, setStage] = useDraft<Stage>(`${d}.stage`, 'details');
  const [delivery, setDelivery] = useDraft<Delivery>(`${d}.delivery`, 'home');
  const [form, setForm] = useDraft(`${d}.form`, { address: '', city: '', state: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Kept so paying again after leaving checkout reuses the same order.
  const [order, setOrder] = useDraft<{ id: string; total: number; fee: number } | null>(`${d}.order`, null);
  const [reference, setReference] = useDraft<string | null>(`${d}.reference`, null);
  const [url, setUrl] = useDraft<string | null>(`${d}.url`, null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const phone = (data.user?.user_metadata?.phone as string | undefined) ?? data.user?.phone ?? '';
      if (phone) setForm(f => (f.phone ? f : { ...f, phone: phone.replace(/^\+?234/, '0') }));
    }).catch(() => {});
  }, []);

  const fee = order?.fee ?? outrightDeliveryFee(delivery, form.state);
  const extra = outrightFees(unitPrice, quantity);
  const total = order?.total ?? price + extra.insurance + extra.processingFee + fee;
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

  const pay = async () => {
    if (!order && !validate()) return;
    setBusy(true);
    try {
      let current = order;
      if (!current) {
        const res = await api<{ orderId: string; totalAmount: number; deliveryFee: number }>('/api/orders', {
          method: 'POST',
          idempotent: true,
          body: {
            bikeId: bike.id,
            quantity,
            color,
            paymentMethod: 'card',
            deliveryType: delivery,
            ...(delivery === 'home' ? { deliveryAddress: form.address.trim(), deliveryCity: form.city.trim(), deliveryState: form.state } : {}),
            deliveryPhone: form.phone.replace(/\s/g, ''),
          },
        });
        current = { id: res.orderId, total: Number(res.totalAmount), fee: Number(res.deliveryFee) };
        setOrder(current);
      }
      // The server charges the order's own total; the amount here is only a fallback.
      const pay = await api<{ data: { authorizationUrl: string; reference: string } }>('/api/payments/initialize', {
        method: 'POST',
        idempotent: true,
        body: { amount: current.total, orderId: current.id, metadata: { source: 'mobile', purpose: 'outright_purchase' } },
      });
      setReference(pay.data.reference);
      setUrl(pay.data.authorizationUrl);
      setStage('waiting');
      await openPaystackCheckout(pay.data.authorizationUrl);
      verify(true); // closed the checkout: check straight away
    } catch (e: any) {
      Alert.alert("Couldn't start the payment", e.message);
    } finally {
      setBusy(false);
    }
  };

  /** quiet: checked automatically on coming back to the app, so no "not paid yet" alert. */
  const verify = async (quiet = false) => {
    if (!reference || busy) return;
    setBusy(true);
    try {
      const res = await api<{ data: { status: string } }>(`/api/payments/verify?reference=${encodeURIComponent(reference)}`);
      if (res.data.status === 'success') { clearDrafts(d); setStage('success'); }
      else if (['abandoned', 'ongoing', 'pending'].includes(res.data.status)) {
        if (!quiet) Alert.alert('Not paid yet', 'Paystack hasn’t received your payment. Finish paying in the browser, then come back.');
      } else setStage('failed');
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
          <StatusHeader icon={CircleCheck} tone="pos" title="Order confirmed" align="center">
            {delivery === 'home'
              ? `Your ${bike.name} is paid for. We'll call you on ${form.phone} to arrange delivery to ${form.city}.`
              : `Your ${bike.name} is paid for. We'll call you on ${form.phone} to arrange pick-up.`}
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
      <Screen topBar={<TopBar onClose={nav.back} />} footer={<><Button title="Try again" onPress={() => { setStage('details'); setReference(null); }} /><Button variant="text" title="Back to the bike" onPress={nav.back} /></>}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleAlert} tone="crit" title="Payment didn't go through">
            Your bank declined it or the payment was cancelled. You haven't been charged.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  const feeText = delivery === 'pickup' ? 'Free' : form.state ? naira(fee) : 'Choose a state';
  const locked = !!order; // details are fixed once the order exists

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        scroll
        topBar={<TopBar title="Outright payment" onBack={nav.back} />}
        footer={stage === 'waiting'
          ? <><Button title="I've paid" onPress={() => verify()} loading={busy} /><Button variant="text" icon={ExternalLink} title="Open checkout again" onPress={() => url && openPaystackCheckout(url).then(() => verify(true))} /></>
          : <Button title={delivery === 'home' && !form.state ? 'Continue' : `Pay ${naira(total)}`} onPress={pay} loading={busy} />}
      >
        <Pad>
          <Card style={{ flexDirection: 'row', gap: 14, alignItems: 'center', padding: 14, marginTop: 8 }}>
            <BikeImage uri={bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
            <View style={{ flex: 1 }}><T v="headline">{color ? `${bike.name} · ${color}` : bike.name}</T><T v="caption">{quantity > 1 ? `${quantity} × ${naira(unitPrice)}` : naira(price)}</T></View>
          </Card>

          <T v="overline" style={{ marginTop: 26, marginBottom: 10 }}>How you'll get it</T>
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
              <Note icon={MapPin} iconColor={c.brandOnSurface}>We'll call you to arrange a time to collect your bike from our store.</Note>
            )}
            <View style={{ height: delivery === 'home' ? 0 : 14 }} />
            <Field label="Phone number" value={form.phone} onChangeText={u('phone')} error={errors.phone} keyboardType="phone-pad" editable={!locked} helper="We'll call this number about your delivery" />
          </View>

          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 18 }}>
            <Row label={quantity > 1 ? `Bikes (${quantity} × ${naira(unitPrice)})` : 'Bike'} value={naira(price)} />
            {BNPL.outrightInsurance !== false ? <InsuranceRow value={naira(extra.insurance)} /> : null}
            {BNPL.outrightProcessingFee === true ? <Row label="Processing fee" value={naira(extra.processingFee)} /> : null}
            <Row label={delivery === 'pickup' ? 'Hub pick-up' : `Out of hub delivery${form.state ? ` to ${form.state}` : ''}`} value={feeText} />
            <Hairline />
            <Row label="You pay" value={delivery === 'home' && !form.state ? '—' : naira(total)} bold />
          </Card>

          {stage === 'waiting' ? (
            <T v="body" style={{ marginTop: 20, textAlign: 'center' }}>Finish paying in the Paystack page that opened, then come back and tap “I’ve paid” to verify.</T>
          ) : (
            <Note icon={ShieldCheck} iconColor={c.pos}>No KYC needed for outright payment.{BNPL.outrightInsurance !== false ? ' Insurance is included.' : ''} Pay in full on Paystack by bank transfer, card or USSD, then verify your payment.</Note>
          )}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
