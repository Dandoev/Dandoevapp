import React, { useState } from 'react';
import { Alert, Pressable, Share, Text, View } from 'react-native';
import { Battery, CalendarDays, ChevronLeft, Gauge, Minus, Plus, Share as ShareIcon, ShoppingCart, Zap } from 'lucide-react-native';
import { BikeGallery, Button, Card, Chip, IconButton, Pad, SafeTop, Screen, STROKE, T } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, allowedFrequencies, everyLabel, frequencyTitle, fromAmount, perLabel, quotePlan, recommendedTenure, restDayNote, usableFrequency, useLoanTerms, compulsorySavingsPerPayment } from '../lib/bnpl';
import { addToCart, maxQtyFor, useCart } from '../lib/cart';
import { isBikeOutOfStock, stockBadgeText, useLiveBike } from '../lib/stockStream';
import { naira } from '../lib/format';
import { isKycDone, nextScreenFor } from '../lib/kycLimits';
import { rememberKycBike, rememberKycFrequency, rememberKycTenure } from '../lib/kycBike';
import type { KycProgress } from '../lib/types';

/** 3.7 Bike detail — stage, three key specs, live stock countdown, and payment selection: Buy Now, Pay Later or Outright Payment / Cart. */
export default function BikeDetailScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const { bike: initialBike } = useParams<'BikeDetail'>();
  const bike = useLiveBike(initialBike);
  const { items: cartItems, count: cartCount } = useCart();
  const price = Number(bike.price);
  // The rider picks the plan length here; we suggest one (the admin's default plan).
  const recommended = recommendedTenure();
  // Until the rider picks, follow the admin's recommended length (it may arrive after the screen opens).
  const [pickedTenure, setTenure] = useState<number | null>(null);
  const tenure = pickedTenure !== null && BNPL.tenureOptions.includes(pickedTenure) ? pickedTenure : recommended;
  // …and how often they pay, from what the admin offers (daily / weekly / monthly).
  const [pickedFrequency, setFrequency] = useState<number | null>(null);
  const frequencies = allowedFrequencies();
  const frequency = usableFrequency(pickedFrequency);
  const quote = quotePlan(price, tenure, undefined, 0, frequency);
  const outOfStock = isBikeOutOfStock(bike);
  const available = !outOfStock && bike.bnplEligible;
  const inStock = !outOfStock && bike.availability === 'in_stock';
  const stockChip = stockBadgeText(bike);
  const inCartQty = cartItems.find(x => x.bike.id === bike.id)?.quantity ?? 0;
  // In stock: no more than what's left. Pre-order: no limit (the company orders them in).
  const preorder = bike.availability === 'pre_order';
  const cartFull = !preorder && inCartQty >= maxQtyFor(bike);
  const [checkingKyc, setCheckingKyc] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  // How many to add: in stock, up to what's left (minus what's already in the cart); pre-order, no limit.
  const room = Math.max(0, maxQtyFor(bike) - inCartQty);
  const [qty, setQty] = useState(1);
  const pickQty = Math.min(qty, Math.max(1, room));

  const onBnpl = async () => {
    setCheckingKyc(true);
    // One payment-plan application at a time: not while another is still being decided.
    // (Buying outright is still allowed.) The server refuses it too.
    const open = await api<{ data: { id: string; status: string; bike?: { name?: string } }[] }>('/api/loans')
      .then(r => (r.data ?? []).find(l => l.status === 'pending' || l.status === 'under_review'))
      .catch(() => undefined);
    if (open) {
      setCheckingKyc(false);
      Alert.alert(
        'Application under review',
        `Your application for the ${open.bike?.name ?? 'bike'} is still under review. You can apply for another bike on a payment plan once it has been decided. You can still buy this bike outright.`,
        [
          { text: 'View application', onPress: () => nav.push('ApplicationStatus', { loanId: open.id }) },
          { text: 'Buy outright', onPress: () => nav.push('BuyOutright', { bike }) },
          { text: 'OK', style: 'cancel' },
        ]
      );
      return;
    }
    // KYC is done for this bike: remember it so the rider can carry on later from Home.
    rememberKycBike(bike);
    rememberKycTenure(tenure);
    rememberKycFrequency(frequency);
    try {
      const { data: kyc } = await api<{ data: KycProgress }>('/api/kyc/status');
      if (isKycDone(kyc)) {
        nav.push('Apply', { bike, tenure, repaymentIntervalDays: frequency });
      } else {
        const next = nextScreenFor(kyc, bike);
        if (next) (nav.push as any)(next.name, next.params);
        else nav.push('VerifyIdentity', { bike });
      }
    } catch {
      nav.push('VerifyIdentity', { bike });
    } finally {
      setCheckingKyc(false);
    }
  };

  const specs = [
    bike.rangeKm ? { icon: Battery, value: `${bike.rangeKm} km`, label: 'Range' } : null,
    bike.topSpeed ? { icon: Gauge, value: `${bike.topSpeed} km/h`, label: 'Top speed' } : null,
    bike.chargingTime ? { icon: Zap, value: `${Number(bike.chargingTime)} h`, label: 'Full charge' } : null,
  ].filter(Boolean) as { icon: typeof Battery; value: string; label: string }[];

  return (
    <Screen
      bg={c.paper}
      footer={
        <View style={{ gap: 12 }}>
          <View>
            <Text style={{ fontFamily: font.semibold, fontSize: 19, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(price)}</Text>
            <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>
              {available ? `or from ${naira(fromAmount(price))} ${perLabel()}` : 'Pay in full, plus delivery'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {bike.bnplEligible ? (
              <Button title={outOfStock ? 'Sold out' : available ? 'Buy Now, Pay Later' : 'Unavailable'} disabled={!available} loading={checkingKyc} onPress={onBnpl} style={{ flex: 1 }} />
            ) : null}
            <Button
              variant={bike.bnplEligible ? 'secondary' : 'primary'}
              title={inStock ? 'Outright payment' : outOfStock ? 'Out of stock' : 'Pre-order'}
              disabled={!(inStock || preorder) || checkingKyc}
              onPress={() => nav.push('BuyOutright', { bike, quantity: pickQty })}
              style={{ flex: 1 }}
            />
          </View>
          {(inStock || preorder) && !cartFull ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text style={{ fontFamily: font.medium, fontSize: 14, color: c.ink2 }}>Quantity</Text>
              <Pressable onPress={() => setQty(Math.max(1, pickQty - 1))} disabled={pickQty <= 1} hitSlop={8} accessibilityLabel="Fewer"
                style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', opacity: pickQty <= 1 ? 0.4 : 1 }}>
                <Minus size={16} color={c.ink} />
              </Pressable>
              <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.ink, minWidth: 24, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{pickQty}</Text>
              <Pressable onPress={() => setQty(Math.min(room, pickQty + 1))} disabled={pickQty >= room} hitSlop={8} accessibilityLabel="More"
                style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center', opacity: pickQty >= room ? 0.4 : 1 }}>
                <Plus size={16} color={c.ink} />
              </Pressable>
              <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2, flex: 1, textAlign: 'right' }}>
                {preorder ? 'Pre‑order: no limit' : `${maxQtyFor(bike)} left${inCartQty ? ` · ${inCartQty} in cart` : ''}`}
              </Text>
            </View>
          ) : null}
          {inStock || preorder ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                small
                variant="secondary"
                icon={ShoppingCart}
                disabled={cartFull}
                title={cartFull
                  ? `All ${inCartQty} left are in your cart`
                  : justAdded ? `Added to cart (${inCartQty})`
                  : `Add ${pickQty} to cart${preorder ? ' (pre‑order)' : ''}`}
                onPress={() => {
                  if (addToCart(bike, pickQty) === 0) return;
                  setQty(1);
                  setJustAdded(true);
                  setTimeout(() => setJustAdded(false), 1800);
                }}
                style={{ flex: 1 }}
              />
              {cartCount > 0 ? (
                <Button small title={`Checkout (${cartCount})`} onPress={() => nav.push('Cart')} />
              ) : null}
            </View>
          ) : null}
        </View>
      }
    >
      <View style={{ backgroundColor: '#ECEAE5' }}>
        <SafeTop>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 6 }}>
            <IconButton icon={ChevronLeft} label="Back" onPress={nav.back} filled color="#15162B" />
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Pressable
                onPress={() => nav.push('Cart')}
                accessibilityRole="button"
                accessibilityLabel={`Cart, ${cartCount} items`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.92)' }}
              >
                <ShoppingCart size={18} color="#15162B" strokeWidth={STROKE} />
                {cartCount > 0 ? <Text style={{ fontFamily: font.semibold, fontSize: 13, color: '#15162B' }}>{cartCount}</Text> : null}
              </Pressable>
              <IconButton icon={ShareIcon} label="Share" filled color="#15162B" size={20}
                onPress={() => Share.share({ message: `${bike.name} on DandoEV: ${naira(price)}, or from ${naira(fromAmount(price))} ${everyLabel()} with ₦0 down payment.` })} />
            </View>
          </View>
        </SafeTop>
        <BikeGallery images={bike.images} height={280} style={{ marginBottom: 30 }} />
      </View>

      <View style={{ marginTop: -24, backgroundColor: c.paper, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 26 }}>
        <Pad>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <T v="title1">{bike.name}</T>
              <T v="caption" style={{ marginTop: 4 }}>{[bike.category, bike.brand].filter(Boolean).join(' · ')}</T>
            </View>
            <View style={{ marginTop: 6 }}>
              <Chip tone={stockChip.tone} label={stockChip.label} />
            </View>
          </View>

          {specs.length ? (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              {specs.map(sp => (
                <Card key={sp.label} style={{ flex: 1, padding: 14, borderRadius: 16 }}>
                  <sp.icon size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
                  <T v="headline" tabular style={{ marginTop: 10 }}>{sp.value}</T>
                  <T v="caption" style={{ fontSize: 12 }}>{sp.label}</T>
                </Card>
              ))}
            </View>
          ) : null}

          {bike.bnplEligible ? (
            <View style={{ marginTop: 14, backgroundColor: c.tint, borderRadius: 16, padding: 16 }}>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <CalendarDays size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
                <Text style={{ flex: 1, fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: c.ink }}>
                  <Text style={{ fontFamily: font.semibold }}>₦0 down payment.</Text> Ride home, then pay {naira(quote.installmentAmount + compulsorySavingsPerPayment(frequency))} {everyLabel(frequency)} for {tenure} months{compulsorySavingsPerPayment(frequency) > 0 ? `, including ${naira(compulsorySavingsPerPayment(frequency))} savings you get back when the plan ends` : ''}.
                </Text>
              </View>
              <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink2, marginTop: 14 }}>Choose how many months</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                {BNPL.tenureOptions.map(t => {
                  const on = t === tenure;
                  return (
                    <Pressable key={t} onPress={() => setTenure(t)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                      style={{ flexGrow: 1, flexBasis: 90, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 14, alignItems: 'center',
                        backgroundColor: on ? c.surface : 'transparent', borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
                      <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{t} months</Text>
                      <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>
                        {naira(quotePlan(price, t, undefined, 0, frequency).installmentAmount)} {perLabel(frequency)}
                      </Text>
                      {t === recommended ? (
                        <Text style={{ fontFamily: font.semibold, fontSize: 11, marginTop: 4, color: c.brandOnSurface }}>Recommended</Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>

              {frequencies.length > 1 ? (
                <>
                  <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink2, marginTop: 16 }}>How often do you want to pay?</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    {frequencies.map(d => {
                      const on = d === frequency;
                      return (
                        <Pressable key={d} onPress={() => setFrequency(d)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                          style={{ flexGrow: 1, flexBasis: 90, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 14, alignItems: 'center',
                            backgroundColor: on ? c.surface : 'transparent', borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
                          <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{frequencyTitle(d)}</Text>
                          <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>
                            {naira(quotePlan(price, tenure, undefined, 0, d).installmentAmount)} {perLabel(d)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line2, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2 }}>{frequencyTitle(frequency)} payment</Text>
                  <Text style={{ fontFamily: font.semibold, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(quote.installmentAmount + compulsorySavingsPerPayment(frequency))}</Text>
                </View>
                {compulsorySavingsPerPayment(frequency) > 0 ? (
                  <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>
                    {naira(quote.installmentAmount)} for the bike + {naira(compulsorySavingsPerPayment(frequency))} savings (yours, paid back when the plan ends)
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2 }}>Number of payments</Text>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>{quote.numberOfInstallments}</Text>
                </View>
                {restDayNote(frequency) ? <Text style={{ fontFamily: font.regular, fontSize: 11, color: c.ink3, marginTop: -2 }}>{restDayNote(frequency)}</Text> : null}
                <View style={{ height: 1, backgroundColor: c.line2, marginVertical: 6 }} />
                <Text style={{ fontFamily: font.semibold, fontSize: 12, color: c.ink2 }}>What you pay for</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, flexShrink: 1 }}>{bike.name}</Text>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(price)}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, flexShrink: 1 }}>Down payment</Text>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(0)}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, flexShrink: 1 }}>{`Interest · ${BNPL.interestRate}% monthly`}</Text>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(quote.totalInterest)}</Text>
                </View>
                <InsuranceRow compact value={naira(quote.healthInsuranceFee)} />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, flexShrink: 1 }}>Processing fee</Text>
                  <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(quote.processingFee)}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                  <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.ink }}>Total you pay</Text>
                  <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(quote.totalRepayable)}</Text>
                </View>
                <Text style={{ fontFamily: font.regular, fontSize: 11, color: c.ink3, marginTop: 2 }}>Insurance covers health and personal accident. Optional savings are added later if you choose them.</Text>
              </View>
            </View>
          ) : null}

          {bike.description ? <T v="body" style={{ marginTop: 20 }}>{bike.description}</T> : null}
          {bike.features?.length ? (
            <View style={{ marginTop: 16, gap: 8 }}>
              {bike.features.map(f => (
                <View key={f} style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: c.ink3, marginTop: 8 }} />
                  <T v="body" style={{ flex: 1 }}>{f}</T>
                </View>
              ))}
            </View>
          ) : null}
        </Pad>
      </View>
    </Screen>
  );
}
