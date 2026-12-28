import React, { useEffect, useState } from 'react';
import { Alert, RefreshControl, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Bike, CalendarClock, CircleCheck, Clock, Info } from 'lucide-react-native';
import { BikeImage, Button, Card, Cell, ErrorState, Group, Hairline, Pad, Row, Screen, Skeleton, StatusHeader, T, Timeline, TopBar } from '../components/ui';
import { useNav, useParams, useFocusEffect } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira, time } from '../lib/format';
import type { Bike as BikeT, CreditCheckInfo, Loan } from '../lib/types';
import { everyLabel } from '../lib/bnpl';
import { BankCheckCard } from '../components/BankCheckCard';
import DirectDebitCard from '../components/DirectDebitCard';
import { GuarantorLinks } from '../components/GuarantorLinks';
import { LocationRow } from '../components/LocationRow';
import type { CapturedLocation } from '../lib/location';
import * as WebBrowser from 'expo-web-browser';

/** 3.24 Under review · 3.25 Approved · 3.26 Not approved */
export default function ApplicationStatusScreen() {
  const nav = useNav();
  const params = useParams<'ApplicationStatus'>();
  const q = useAsync(async () => {
    const loans = (await api<{ data: Loan[] }>('/api/loans')).data ?? [];
    return loans.find(l => l.id === params?.loanId) ?? loans[0] ?? null;
  });
  const loan = q.data;
  const open = loan?.status === 'pending' || loan?.status === 'under_review';
  const bank = useAsync(
    () => (loan && open ? api<{ data: CreditCheckInfo }>(`/api/credit-check?loanId=${loan.id}`).then(r => r.data) : Promise.resolve(null)),
    [loan?.id, open],
  );
  const reload = () => { q.reload(); bank.reload(); };
  useFocusEffect(() => { if (q.data) reload(); });
  // A push about this application (another account, a plan offer, the decision) updates the screen.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => reload());
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [switching, setSwitching] = useState(false);
  const home = () => nav.reset('Main');

  if (q.loading) {
    return <Screen topBar={<TopBar onClose={home} />}><Pad style={{ paddingTop: 40 }}><Skeleton w={72} h={72} r={22} /><Skeleton w={240} h={28} style={{ marginTop: 24 }} /><Skeleton w="100%" h={60} style={{ marginTop: 14 }} /></Pad></Screen>;
  }
  if (!loan) {
    return (
      <Screen topBar={<TopBar onClose={home} />}>
        <Pad style={{ paddingTop: 20 }}>
          {q.error ? <ErrorState title="Couldn't load your application" message={q.error.message} onRetry={q.refresh} />
            : <ErrorState title="No application yet" message="Choose a bike in the Shop to start one." />}
        </Pad>
      </Screen>
    );
  }

  const summary = (
    <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 28 }}>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', paddingVertical: 12 }}>
        <BikeImage uri={loan.bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
        <View style={{ flex: 1 }}><T v="headline">{loan.bike.name}</T><T v="caption">{loan.tenure}‑month plan</T></View>
      </View>
      <Hairline />
      <Row label="Repayment" value={`${naira(loan.monthlyRepayment)} ${everyLabel(loan.repaymentIntervalDays)}`} />
      <Row label="Total repayable" value={naira(loan.totalRepayable)} />
    </Card>
  );

  /** The rider's copy of the invoice issued on approval (view, save as PDF or share). */
  const openInvoice = async () => {
    try {
      const { data } = await api<{ data: { viewUrl: string } }>(`/api/loans/${loan.id}/invoice`);
      await WebBrowser.openBrowserAsync(data.viewUrl);
    } catch (e) {
      Alert.alert("Couldn't open your invoice", e instanceof Error ? e.message : 'Please try again.');
    }
  };

  if (loan.status === 'approved' || loan.status === 'active') {
    return (
      <Screen topBar={<TopBar onClose={home} />} footer={<>
        {!loan.disbursedAt && <Button title="I've picked up my bike" onPress={() => nav.push('Pickup')} />}
        <Button title="View my invoice" variant="secondary" onPress={openInvoice} />
        {loan.disbursedAt ? <Button title="Back to home" onPress={home} /> : null}
      </>}>
        <Pad style={{ paddingTop: 20 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="You're approved">
            {loan.disbursedAt
              ? `Your ${loan.bike.name} plan is running. Your payments are on Home.`
              : loan.pickup
                ? `Please come on ${new Date(loan.pickup.at).toLocaleString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' })}${loan.pickup.place ? ` at ${loan.pickup.place}` : ''} to pick up your ${loan.bike.name}. We'll unbox it with you and record its numbers; then tap "I've picked up my bike" and scan the QR code the staff member shows you. Your first payment is due that day, then ${everyLabel(loan.repaymentIntervalDays)}.${loan.pickup.note ? ` ${loan.pickup.note}` : ''}`
                : `Your ${loan.bike.name} is reserved for you. We'll tell you when to come and pick it up. On the day, tap "I've picked up my bike" and scan the QR code the staff member shows you. Your first payment is due that day, then ${everyLabel(loan.repaymentIntervalDays)}.`}
          </StatusHeader>
          {/* Needed before they collect the bike. */}
          {!loan.disbursedAt ? <View style={{ marginTop: 20 }}><DirectDebitCard /></View> : null}
          {summary}
        </Pad>
      </Screen>
    );
  }

  if (loan.status === 'rejected') {
    return (
      <Screen topBar={<TopBar onClose={home} />} footer={<Button title="See bikes that fit" onPress={() => nav.reset('Main', { tab: 'Shop' })} />}>
        <Pad style={{ paddingTop: 12 }}>
          <StatusHeader icon={Info} tone="neu" title="We can't approve this plan yet">
            {loan.rejectionReason || `We couldn't approve the ${loan.bike.name} on this plan.`}
          </StatusHeader>
          <T v="overline" style={{ marginTop: 28, marginBottom: 10 }}>What you can do</T>
          <Group>
            <Cell icon={Bike} title="Try a lower‑priced bike" subtitle="Smaller payments on every plan" chevron onPress={() => nav.reset('Main', { tab: 'Shop' })} />
            <Cell icon={Clock} title="Choose a longer plan" subtitle="18 months lowers each payment" chevron onPress={() => nav.reset('Main', { tab: 'Shop' })} />
          </Group>
        </Pad>
      </Screen>
    );
  }

  const info = bank.data;
  const every = everyLabel(loan.repaymentIntervalDays);

  /** Move this application to another plan, or accept the plan staff offered. */
  const choosePlan = (body: { tenure: number } | { acceptOffer: true }, what: string) => {
    const accepting = 'acceptOffer' in body;
    Alert.alert(
      accepting ? 'Accept this plan?' : 'Change your plan?',
      accepting ? `${what}. It becomes your plan straight away.` : `${what}. We'll check it again and let you know.`,
      [
      { text: 'Cancel', style: 'cancel' },
      {
        text: accepting ? 'Accept plan' : 'Change plan',
        onPress: async () => {
          setSwitching(true);
          try {
            const res = await api<{ message?: string }>(`/api/loans/${loan.id}/plan`, { method: 'POST', body });
            reload();
            if (accepting && res?.message) Alert.alert('Plan accepted', res.message);
          } catch (e) {
            Alert.alert("Couldn't change your plan", e instanceof Error ? e.message : 'Please try again.');
          } finally {
            setSwitching(false);
          }
        },
      },
      ]
    );
  };

  const openBike = async (bikeId: string) => {
    try {
      const { data } = await api<{ data: BikeT }>(`/api/bikes/${bikeId}`, { auth: false });
      nav.push('BikeDetail', { bike: data });
    } catch {
      nav.reset('Main', { tab: 'Shop' });
    }
  };

  const offerCard = info?.offer && (
    <Card style={{ padding: 18, marginTop: 20 }}>
      <Cell icon={CalendarClock} tone="info" title="We have a plan for you" />
      <T v="body" style={{ marginTop: 4 }}>
        {`A ${info.offer.tenure}‑month plan for the ${loan.bike.name}.`}{info.offer.note ? ` ${info.offer.note}` : ''}
      </T>
      <Row label="Repayment" value={`${naira(info.offer.installmentAmount)} ${everyLabel(info.offer.repaymentIntervalDays)}`} />
      <Row label="Payments" value={String(info.offer.numberOfInstallments)} />
      <Row label="Total repayable" value={naira(info.offer.totalRepayable)} />
      <T v="caption" style={{ marginTop: 8 }}>First payment on the day you receive your bike.</T>
      <Button title="Accept this plan" loading={switching} style={{ marginTop: 14 }}
        onPress={() => choosePlan({ acceptOffer: true }, `Your plan becomes ${info.offer!.tenure} months at ${naira(info.offer!.installmentAmount)} ${everyLabel(info.offer!.repaymentIntervalDays)}`)} />
    </Card>
  );

  const sameBike = info?.suggestions?.sameBike ?? [];
  const otherBikes = info?.suggestions?.otherBikes ?? [];
  const suggestions = (sameBike.length > 0 || otherBikes.length > 0) && (
    <>
      <T v="overline" style={{ marginTop: 28, marginBottom: 10 }}>{sameBike.some(p => p.fits) || otherBikes.length ? 'Plans that fit your income' : 'Smaller payments'}</T>
      <Group>
        {sameBike.map(p => (
          <Cell key={p.tenure} icon={Clock} title={`${p.tenure}‑month plan`} chevron
            subtitle={`${naira(p.installmentAmount)} ${every} · ${p.numberOfInstallments} payments`}
            onPress={() => choosePlan({ tenure: p.tenure }, `Your ${loan.bike.name} plan becomes ${p.tenure} months at ${naira(p.installmentAmount)} ${every}`)} />
        ))}
        {otherBikes.map(b => (
          <Cell key={b.bikeId} icon={Bike} title={b.name} chevron
            subtitle={`${naira(b.installmentAmount)} ${every} on a ${b.tenure}‑month plan`}
            onPress={() => openBike(b.bikeId)} />
        ))}
      </Group>
      {otherBikes.length > 0 && <T v="caption" style={{ marginTop: 8 }}>Choosing another bike starts a new application.</T>}
    </>
  );

  /** They applied without sharing their location: they can add it here, whether or not staff asked. */
  const addLocation = async (location: CapturedLocation) => {
    try {
      await api(`/api/loans/${loan.id}/location`, { method: 'POST', body: { location } });
      Alert.alert('Location added', 'Thank you. It is now part of your application.');
      reload();
    } catch (e) {
      Alert.alert("Couldn't add your location", e instanceof Error ? e.message : 'Please try again.');
    }
  };
  const locationCard = loan.needsLocation && (
    <View style={{ marginTop: 16 }}>
      <LocationRow location={null} onLocation={addLocation}
        hint={loan.locationRequested ? 'Our team asked for this to help review your application' : 'Optional. It can help us review your application faster'} />
    </View>
  );

  const bankCard = info && <BankCheckCard loanId={loan.id} info={info} onChanged={reload} />;

  // Mono says this plan is more than they can afford: show what they can do instead of waiting.
  if (info?.affordability === 'needs_more_evidence') {
    return (
      <Screen
        topBar={<TopBar onClose={home} />}
        footer={<Button variant="secondary" title="See bikes that fit" onPress={() => nav.reset('Main', { tab: 'Shop' })} />}
        refresh={<RefreshControl refreshing={q.refreshing} onRefresh={reload} />}
      >
        <Pad style={{ paddingTop: 12 }}>
          {info.affordabilityReason === 'unreadable' ? (
            <StatusHeader icon={Info} tone="warn" title="We couldn't check your bank account">
              {info.business
                ? 'The account you connected is a business account, and it can only be checked on a personal account. Connect your personal account: the one your earnings are paid into.'
                : 'We couldn’t read the account you connected. Connect the account your earnings are paid into so we can finish your application.'}
            </StatusHeader>
          ) : info.affordabilityReason === 'requested' ? (
            <StatusHeader icon={Info} tone="warn" title="Connect another bank account">
              {`To finish your application for the ${loan.bike.name}, connect the account your earnings are paid into.`}
            </StatusHeader>
          ) : (
            <StatusHeader icon={Info} tone="warn" title="We can't approve this plan yet">
              {`Based on the income in the bank account you connected, the payments for the ${loan.bike.name} would be more than we can responsibly lend. Connect the account you get paid into, or choose a plan with smaller payments.`}
            </StatusHeader>
          )}
          {offerCard}
          {locationCard}
          {bankCard}
          {suggestions}
          {summary}
        </Pad>
      </Screen>
    );
  }

  const submitted = new Date(loan.createdAt);
  return (
    <Screen
      topBar={<TopBar onClose={home} />}
      footer={<Button variant="secondary" title="Back to home" onPress={home} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={reload} />}
    >
      <Pad style={{ paddingTop: 20 }}>
        <StatusHeader icon={Clock} tone="warn" title="Application received">
          {`We're reviewing your application for the ${loan.bike.name}. Most decisions take 1–2 working days. We'll send you a notification when it's done.`}
        </StatusHeader>
        {offerCard}
        {locationCard}
        <Card style={{ padding: 20, marginTop: 28 }}>
          <Timeline steps={[
            { title: 'Submitted', subtitle: `${dayMonthYear(submitted)}, ${time(submitted)}`, state: 'done' },
            { title: 'Under review', subtitle: loan.status === 'under_review' ? 'In progress' : 'Waiting to start', state: 'now' },
            { title: 'Decision', state: 'todo' },
          ]} />
        </Card>
        <GuarantorLinks loanId={loan.id} />
        {bankCard}
        {info?.affordability === 'exhausted' && suggestions}
        {summary}
      </Pad>
    </Screen>
  );
}
