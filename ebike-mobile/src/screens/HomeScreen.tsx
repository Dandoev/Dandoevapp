import React, { useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { ArrowUpRight, Bell, Check, ChevronRight, CircleHelp, Eye, EyeOff, Lock, List, MapPin, Truck, WifiOff, Plus, ShieldCheck, ShoppingCart } from 'lucide-react-native';
import { api } from '../lib/api';
import { askForNotificationsOnce } from '../lib/usePushNotifications';
import { useCart } from '../lib/cart';
import { isKycDone, kycStepCounts } from '../lib/kycLimits';
import type { Bike, KycProgress } from '../lib/types';
import { kycBike } from '../lib/kycBike';
import {
  Avatar, Banner, BikeImage, Button, Card, Cell, Chip, ErrorState, Group, Hero, Pad, ProgressBar, Screen, Skeleton, STROKE, T,
} from '../components/ui';
import { font, GUTTER, useTheme } from '../theme';
import { useNav, useFocusEffect } from '../navigation';
import { useTabs } from '../tabs';
import { graceEnds, lateFee, useAccount, Account } from '../lib/account';
import { daysFromToday, greeting, initials, longDate, naira, nairaParts, shortDate, time } from '../lib/format';
import { loanStatus, orderStatus } from '../lib/status';
import { everyLabel } from '../lib/bnpl';

/** 3.5 Home · 3.32 Overdue · 3.38 New customer · 3.39 Offline · 3.40 Loading */
export default function HomeScreen() {
  const nav = useNav();
  const { setTab } = useTabs();
  const acc = useAccount();
  const { count: cartCount } = useCart();
  const [hidden, setHidden] = useState(false);
  useFocusEffect(() => { if (acc.data) acc.reload(); });

  // First time on Home: the phone's own "Allow notifications?" prompt (once per install).
  useEffect(() => { askForNotificationsOnce(); }, []);

  // A push that arrives while Home is open lights the bell straight away.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => acc.reload());
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the number on the app icon in step with unread Activity.
  const unread = acc.data?.unread;
  useEffect(() => {
    if (unread !== undefined) Notifications.setBadgeCountAsync(unread).catch(() => {});
  }, [unread]);

  const a = acc.data;
  if (acc.loading && !a) return <HomeSkeleton />;

  return (
    <Screen
      scroll
      statusBar="light"
      refresh={<RefreshControl refreshing={acc.refreshing} onRefresh={acc.refresh} tintColor="#fff" />}
    >
      <Hero>
        <Pad style={{ paddingBottom: 24 }}>
          {/* Brand on the left; cart, activity and your initials on the right */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                <Image source={require('../../assets/logo-mark.png')} style={{ width: 26, height: 26 }} resizeMode="contain" />
              </View>
              <View>
                <Text style={{ fontFamily: font.bold, fontSize: 18, color: '#fff', letterSpacing: -0.2 }}>DandoEv</Text>
                <Text style={{ fontFamily: font.semibold, fontSize: 10.5, color: 'rgba(255,255,255,0.65)', letterSpacing: 1.6, marginTop: 1 }}>ELECTRIC MOBILITY</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable onPress={() => nav.push('Cart')} accessibilityRole="button" accessibilityLabel={`Cart${cartCount ? `, ${cartCount} items` : ''}`}
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
                <ShoppingCart size={19} color="#fff" strokeWidth={STROKE} />
                {cartCount > 0 ? (
                  <View style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: '#F2B544', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#1C1C1F' }}>
                    <Text style={{ fontFamily: font.bold, fontSize: 9.5, color: '#1C1C1F', fontVariant: ['tabular-nums'] }}>{cartCount > 9 ? '9+' : cartCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              <Pressable onPress={() => nav.push('Activity')} accessibilityLabel={`Activity${a?.unread ? `, ${a.unread} unread` : ''}`}
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
                <Bell size={20} color="#fff" strokeWidth={STROKE} />
                {a?.unread ? <View style={{ position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: '#F2B544', borderWidth: 1.5, borderColor: '#1C1C1F' }} /> : null}
              </Pressable>
              <Pressable onPress={() => setTab('Profile')} accessibilityRole="button" accessibilityLabel="Your profile">
                <Avatar label={initials(a?.name) || '•'} onDark uri={a?.photoUrl} size={40} />
              </Pressable>
            </View>
          </View>

          {/* Greeting on one line */}
          <Text style={{ marginTop: 22, fontFamily: font.regular, fontSize: 16, color: 'rgba(255,255,255,0.75)' }} numberOfLines={1}>
            {a?.loan || a?.application ? greeting() : 'Welcome'}, <Text style={{ fontFamily: font.semibold, color: '#fff' }}>{a?.firstName || 'there'}</Text>
          </Text>

          {/* Wallet in its own box */}
          <View style={{ marginTop: 14, borderRadius: 18, padding: 16, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}>
            <Pressable onPress={() => setHidden(h => !h)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }} accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'}>
              <Text style={{ fontFamily: font.regular, fontSize: 13, color: 'rgba(255,255,255,0.65)' }}>Wallet balance</Text>
              {hidden ? <EyeOff size={15} color="rgba(255,255,255,0.65)" strokeWidth={STROKE} /> : <Eye size={15} color="rgba(255,255,255,0.65)" strokeWidth={STROKE} />}
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
              <View style={{ flex: 1 }}><BalanceText value={a?.walletBalance ?? 0} hidden={hidden} /></View>
              <Pressable onPress={() => nav.push('TopUp')} accessibilityRole="button" accessibilityLabel="Top up wallet"
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: '#fff', opacity: pressed ? 0.8 : 1 })}>
                <Plus size={16} color="#14142B" strokeWidth={2.2} />
                <Text style={{ fontFamily: font.semibold, fontSize: 14, color: '#14142B' }}>Top up</Text>
              </Pressable>
            </View>
            {(a?.walletBalance ?? 0) < 0 && !hidden ? (
              <Text style={{ fontFamily: font.regular, fontSize: 12.5, color: 'rgba(255,255,255,0.75)', marginTop: 6 }}>This is what you owe. Top up to clear it.</Text>
            ) : null}
            <Pressable onPress={() => nav.push('Withdraw')} accessibilityRole="button" accessibilityLabel="Withdraw to your bank"
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 8, opacity: pressed ? 0.6 : 1 })}>
              <ArrowUpRight size={14} color="rgba(255,255,255,0.7)" strokeWidth={2} />
              <Text style={{ fontFamily: font.semibold, fontSize: 12.5, color: 'rgba(255,255,255,0.7)' }}>Withdraw to your bank</Text>
            </Pressable>
          </View>

          {a?.loan && a.nextDue ? (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 22 }}>
              <Button variant="onDark" icon={ArrowUpRight} title="Pay now" style={{ flex: 1, height: 46, borderRadius: 13 }}
                onPress={() => nav.push('PayNow', { loan: a.loan!, repayment: a.nextDue! })} />
              <Button variant="ghostDark" icon={List} title="Schedule" style={{ flex: 1, height: 46, borderRadius: 13 }}
                onPress={() => nav.push('Schedule', { loan: a.loan! })} />
            </View>
          ) : null}
        </Pad>
      </Hero>

      <Pad style={{ marginTop: 20, gap: 14 }}>
        {acc.error ? (
          <Banner tone="neu" icon={WifiOff} title={acc.error.offline ? "You're offline" : "Couldn't refresh"}>
            {a && acc.updatedAt ? `Showing data from ${time(acc.updatedAt)}.` : acc.error.message}
          </Banner>
        ) : null}

        {!a ? <ErrorState title="Couldn't load your account" message={acc.error?.message ?? ''} onRetry={acc.refresh} /> : (
          <>
            {!a.loan ? <VerifyCard onOpen={bike => nav.push('VerifyIdentity', { bike })} onBrowse={() => setTab('Shop')} /> : null}
            {a.loan ? <PlanCard a={a} onPay={() => nav.push('PayNow', { loan: a.loan!, repayment: a.nextDue! })} onOpen={() => setTab('Payments')} />
              : a.application ? <ApplicationCard a={a} onOpen={() => nav.push('ApplicationStatus', { loanId: a.application!.id })} />
              : <NewCustomer onBrowse={() => setTab('Shop')} />}

            {a.needsWorkAreas ? (
              <Group>
                <Cell icon={MapPin} tone="warn" title="Where do you ride?" subtitle="Add the areas you work in, e.g. Ikeja or Lekki" chevron onPress={() => nav.push('WorkDetails')} />
              </Group>
            ) : null}

            {a.order && a.order.status !== 'delivered' ? (
              <Group>
                <Cell icon={Truck} title={`Your ${a.order.bike.name}`} subtitle={orderStatus[a.order.status].label} chevron onPress={() => nav.push('Order', { order: a.order! })} />
              </Group>
            ) : null}

            {a.loan || a.savings?.lockedSaving ? (
              <Group>
                <Cell icon={Lock} title="Savings vault"
                  subtitle={`${naira(a.savings?.lockedSaving ?? 0)} · ${a.savings?.dailyStats.collected ?? 0} of ${a.savings?.dailyStats.total ?? 0} days`}
                  chevron onPress={() => setTab('Savings')} />
                {a.loan ? (
                  <Cell
                    leading={<BikeImage uri={a.loan.bike.images?.[0]} height={40} radius={12} style={{ width: 40 }} />}
                    title={`My ${a.loan.bike.name}`} subtitle={`${a.loan.tenure}‑month plan`} chevron onPress={() => setTab('Payments')} />
                ) : null}
              </Group>
            ) : null}

            {a.isOverdue ? (
              <Group>
                <Cell icon={CircleHelp} tone="neu" title="Having trouble paying?" subtitle="Talk to us about your options" chevron onPress={() => setTab('Profile')} />
              </Group>
            ) : null}
          </>
        )}
      </Pad>
    </Screen>
  );
}

function BalanceText({ value, hidden }: { value: number; hidden: boolean }) {
  const [whole, kobo] = nairaParts(value);
  return (
    <Text style={{ fontFamily: font.semibold, fontSize: 36, letterSpacing: -1.1, color: '#fff', marginTop: 2, fontVariant: ['tabular-nums'] }}
      accessibilityLabel={hidden ? 'Balance hidden' : `${naira(value)}`}>
      {hidden ? '₦ ••••••' : whole}
      {hidden ? null : <Text style={{ color: 'rgba(255,255,255,0.42)' }}>{kobo}</Text>}
    </Text>
  );
}

function PlanCard({ a, onPay, onOpen }: { a: Account; onPay: () => void; onOpen: () => void }) {
  const c = useTheme();
  const due = a.nextDue;
  if (!due) {
    return (
      <Card style={{ padding: 20 }} onPress={onOpen}>
        <T v="overline">Your plan</T>
        <T v="title2" style={{ marginTop: 10 }}>All payments made</T>
        <T v="caption" style={{ marginTop: 4 }}>{a.loan!.bike.name} · {naira(a.amountPaid)} paid</T>
      </Card>
    );
  }
  // What they owe now, late fee included (matches Pay now).
  const amount = Number(due.amount) - Number(due.amountPaid || 0) + Number(due.lateFee || 0);
  const days = daysFromToday(due.dueDate);

  if (a.isOverdue) {
    const fee = lateFee(Number(due.amount) - Number(due.amountPaid || 0));
    const shortfall = Math.max(0, amount - a.walletBalance);
    return (
      <Card style={{ padding: 20, borderColor: c.crit, borderWidth: 1.5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <T v="overline" color={c.crit} style={{ flex: 1 }}>Payment overdue</T>
          <Chip tone="crit" label={a.daysLate === 1 ? '1 day late' : `${a.daysLate} days late`} />
        </View>
        <T v="title1" tabular style={{ marginTop: 10, fontSize: 30 }}>{naira(amount)}</T>
        <T v="caption" style={{ marginTop: 2 }}>Was due {longDate(due.dueDate)}</T>
        <View style={{ marginTop: 16 }}>
          <Banner tone="crit">
            {Number(due.lateFee) > 0
              ? `A late fee of ${naira(due.lateFee)} has been added to this payment.`
              : `Your grace period ends ${shortDate(graceEnds(due.dueDate))}. After that, a late fee of ${naira(fee)} is added.`}
          </Banner>
        </View>
        <Button title={`Pay ${naira(amount)} now`} onPress={onPay} style={{ marginTop: 16, height: 50 }} />
        {a.walletBalance > 0 && shortfall > 0 ? <T v="caption" style={{ marginTop: 8, textAlign: 'center' }}>Your wallet covers {naira(a.walletBalance)} of it.</T> : null}
      </Card>
    );
  }

  return (
    <Card style={{ padding: 20 }} onPress={onOpen}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T v="overline" style={{ flex: 1 }}>Next payment</T>
        <Chip tone={days <= 2 ? 'warn' : 'info'} label={days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`} />
      </View>
      <T v="title1" tabular style={{ marginTop: 10, fontSize: 30 }}>{naira(amount)}</T>
      <T v="caption" style={{ marginTop: 2 }}>{longDate(due.dueDate)} · Auto‑debit from wallet</T>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 18, marginBottom: 8 }}>
        <T v="caption">{a.loan!.bike.name} plan</T>
        <T v="caption" color={c.ink} style={{ fontFamily: font.semibold }} tabular>{Math.floor(a.progress)}% repaid</T>
      </View>
      <ProgressBar value={a.progress} />
    </Card>
  );
}

function ApplicationCard({ a, onOpen }: { a: Account; onOpen: () => void }) {
  const app = a.application!;
  const st = loanStatus[app.status];
  const copy: Record<string, string> = {
    pending: 'We’ve received your application and will start reviewing it shortly.',
    under_review: 'We’re reviewing your application. Most decisions take 1–2 working days.',
    approved: 'You’re approved. Your bike is reserved and we’ll be in touch to arrange delivery.',
    rejected: 'We couldn’t approve this plan. See what you can do next.',
  };
  return (
    <Card style={{ padding: 20 }} onPress={onOpen}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T v="overline" style={{ flex: 1 }}>Your application</T>
        <Chip tone={st.tone} label={st.label} />
      </View>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 14 }}>
        <BikeImage uri={app.bike.images?.[0]} height={56} radius={12} style={{ width: 70 }} />
        <View style={{ flex: 1 }}>
          <T v="headline">{app.bike.name}</T>
          <T v="caption" tabular>{naira(app.monthlyRepayment)} {everyLabel(app.repaymentIntervalDays)} · {app.tenure} months</T>
        </View>
      </View>
      <T v="caption" style={{ marginTop: 14 }}>{copy[app.status]}</T>
    </Card>
  );
}

function NewCustomer({ onBrowse }: { onBrowse: () => void }) {
  const c = useTheme();
  const steps = [
    { title: 'Create your account', done: true },
    { title: 'Choose a bike and a plan', done: false },
    { title: 'Apply in about 5 minutes', done: false },
  ];
  return (
    <>
      <Card style={{ overflow: 'hidden' }}>
        <View style={{ height: 124, backgroundColor: '#ECEAE5', alignItems: 'center', justifyContent: 'center' }}>
          <Image source={require('../../assets/welcome-bike.png')} resizeMode="contain" style={{ width: 170, height: 108, mixBlendMode: 'multiply' } as any} />
        </View>
        <View style={{ padding: 18 }}>
          <T v="headline">Find your first e‑bike</T>
          <T v="caption" style={{ marginTop: 3 }}>₦0 down payment. Spread the cost over 6 to 18 months.</T>
          <Button title="Browse bikes" onPress={onBrowse} style={{ height: 46, borderRadius: 13, marginTop: 14 }} />
        </View>
      </Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
        <T v="headline" style={{ flex: 1 }}>Get ready to apply</T>
        <T v="caption" tabular>1 of 3</T>
      </View>
      <Group>
        {steps.map(s => (
          <Cell key={s.title}
            leading={s.done ? <Check size={18} color={c.pos} strokeWidth={2.2} /> : <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: '#CFCDC7' }} />}
            title={s.title} titleColor={s.done ? c.ink2 : undefined} onPress={s.done ? undefined : onBrowse} chevron={!s.done} />
        ))}
      </Group>
    </>
  );
}

/**
 * "Complete your KYC": shown until all KYC steps are submitted/verified. KYC is done for a
 * bike, so until the rider has picked one it asks them to choose a bike first.
 */
function VerifyCard({ onOpen, onBrowse }: { onOpen: (bike: Bike) => void; onBrowse: () => void }) {
  const c = useTheme();
  const [k, setK] = useState<KycProgress | null>(null);
  useFocusEffect(() => { api<{ data: KycProgress }>('/api/kyc/status').then(r => setK(r.data)).catch(() => null); });
  if (!k || isKycDone(k)) return null;
  const bike = kycBike();
  if (!bike) {
    return (
      <Card onPress={onBrowse} style={{ padding: 18, borderWidth: 1.5, borderColor: c.brandOnSurface }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <ShieldCheck size={26} color={c.brandOnSurface} strokeWidth={STROKE} />
          <View style={{ flex: 1 }}>
            <T v="headline">Get a bike on Buy Now, Pay Later</T>
            <T v="caption" style={{ marginTop: 2 }}>Choose your bike first, then complete KYC for it. You only do KYC once.</T>
          </View>
          <ChevronRight size={20} color={c.ink3} />
        </View>
        <Button small title="Choose a bike" onPress={onBrowse} style={{ marginTop: 14 }} />
      </Card>
    );
  }
  const open = () => onOpen(bike);
  const label = {
    details: 'Your details', rider: 'Work details', level2: 'Selfie and NIN',
    level1: 'BVN', level3: 'Proof of address', guarantors: 'Guarantors',
  }[k.nextStep as Exclude<KycProgress['nextStep'], 'complete'>];
  const counts = kycStepCounts(k);
  return (
    <Card onPress={open} style={{ padding: 18, borderWidth: 1.5, borderColor: c.brandOnSurface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <ShieldCheck size={26} color={c.brandOnSurface} strokeWidth={STROKE} />
        <View style={{ flex: 1 }}>
          <T v="headline">{`Complete your KYC for the ${bike.name}`}</T>
          <T v="caption" style={{ marginTop: 2 }}>
            {counts.done ? `${counts.done} of ${counts.total} completed · Required for BNPL` : 'Required for Buy Now, Pay Later'}
          </T>
          <T v="caption" style={{ marginTop: 2 }}>{`Next: ${label}`}</T>
        </View>
        <ChevronRight size={20} color={c.ink3} />
      </View>
      <View style={{ marginTop: 14 }}><ProgressBar value={(counts.done / counts.total) * 100} /></View>
      <Button small title={counts.done === 0 ? 'Start KYC' : 'Continue KYC'} onPress={open} style={{ marginTop: 14 }} />
    </Card>
  );
}

/** Skeleton matches the final layout so nothing jumps when data arrives. */
function HomeSkeleton() {
  const bar = (w: number, h: number, o = 0.12, mt = 0) => <View style={{ width: w, height: h, borderRadius: h / 2.5, backgroundColor: `rgba(255,255,255,${o})`, marginTop: mt }} />;
  return (
    <Screen scroll={false} statusBar="light">
      <Hero>
        <Pad style={{ paddingBottom: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.1)' }} />
            <View style={{ flex: 1 }}>{bar(80, 10)}{bar(110, 13, 0.16, 8)}</View>
          </View>
          {bar(100, 10, 0.12, 34)}
          {bar(210, 38, 0.14, 12)}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 22 }}>
            <View style={{ flex: 1, height: 46, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.1)' }} />
            <View style={{ flex: 1, height: 46, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.08)' }} />
          </View>
        </Pad>
      </Hero>
      <View style={{ paddingHorizontal: GUTTER, marginTop: 20, gap: 14 }}>
        <Card style={{ padding: 20 }}>
          <Skeleton w={96} h={10} />
          <Skeleton w={150} h={28} r={8} style={{ marginTop: 14 }} />
          <Skeleton w={220} h={10} style={{ marginTop: 10 }} />
          <Skeleton w="100%" h={6} r={3} style={{ marginTop: 24 }} />
        </Card>
        <Card style={{ padding: 16, flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <Skeleton w={40} h={40} r={12} />
          <View><Skeleton w={120} h={11} /><Skeleton w={170} h={9} style={{ marginTop: 8 }} /></View>
        </Card>
      </View>
    </Screen>
  );
}
