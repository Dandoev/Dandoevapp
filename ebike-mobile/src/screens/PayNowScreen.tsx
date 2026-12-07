import React, { useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { CircleAlert, CircleCheck, ExternalLink, ShieldCheck } from 'lucide-react-native';
import { Button, Card, Hairline, Note, Pad, Row, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { openPaystackCheckout } from '../lib/paystackCheckout';
import { dayMonthYear, naira, shortDate, time } from '../lib/format';

type Stage = 'review' | 'waiting' | 'success' | 'failed';

/**
 * Pay a repayment by card or bank transfer through Paystack checkout,
 * then 3.12 Payment received. Card details never touch the app.
 */
export default function PayNowScreen() {
  const c = useTheme();
  const nav = useNav();
  const { loan, repayment } = useParams<'PayNow'>();
  const amount = Number(repayment.amount) - Number(repayment.amountPaid || 0) + Number(repayment.lateFee || 0);
  const [stage, setStage] = useState<Stage>('review');
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [paidAt, setPaidAt] = useState<Date | null>(null);

  const start = async () => {
    setBusy(true);
    try {
      const res = await api<{ data: { authorizationUrl: string; reference: string } }>('/api/payments/initialize', {
        method: 'POST',
        idempotent: true,
        body: { amount, loanId: loan.id, repaymentId: repayment.id, metadata: { source: 'mobile', installment: repayment.installmentNumber } },
      });
      setReference(res.data.reference);
      setUrl(res.data.authorizationUrl);
      setStage('waiting');
      await openPaystackCheckout(res.data.authorizationUrl);
    } catch (e: any) {
      Alert.alert("Couldn't start the payment", e.message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!reference) return;
    setBusy(true);
    try {
      const res = await api<{ data: { status: string } }>(`/api/payments/verify?reference=${encodeURIComponent(reference)}`);
      if (res.data.status === 'success') { setPaidAt(new Date()); setStage('success'); }
      else if (res.data.status === 'abandoned' || res.data.status === 'ongoing' || res.data.status === 'pending') {
        Alert.alert('Not paid yet', 'Paystack hasn’t received your payment. Finish paying in the browser, then come back.');
      } else setStage('failed');
    } catch (e: any) {
      Alert.alert("Couldn't check your payment", e.message);
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'success') {
    return (
      <Screen footer={<Button title="Done" onPress={() => nav.reset('Main', { tab: 'Payments' })} />}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Payment received" align="center">
            {`${naira(amount)} paid towards your ${loan.bike.name} plan.`}
          </StatusHeader>
          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 30 }}>
            <Row label="Date" value={paidAt ? `${dayMonthYear(paidAt)} · ${time(paidAt)}` : ''} />
            <Row label="Payment" value={`${repayment.installmentNumber} of ${loan.repayments.length}`} />
            <Row label="Reference" value={reference ?? ''} />
          </Card>
          <T v="caption" style={{ textAlign: 'center', marginTop: 14 }}>It may take a minute to show in your schedule.</T>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'failed') {
    return (
      <Screen topBar={<TopBar onClose={nav.back} />} footer={<><Button title="Try again" onPress={() => { setStage('review'); setReference(null); }} /><Button variant="text" title="Back to payments" onPress={nav.back} /></>}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleAlert} tone="crit" title="Payment didn't go through">
            Your bank declined it or the payment was cancelled. You haven't been charged.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  return (
    <Screen
      topBar={<TopBar title="Pay now" onClose={nav.back} />}
      footer={stage === 'review'
        ? <Button title={`Pay ${naira(amount)}`} onPress={start} loading={busy} />
        : <><Button title="I've paid" onPress={verify} loading={busy} /><Button variant="text" icon={ExternalLink} title="Open checkout again" onPress={() => url && openPaystackCheckout(url)} /></>}
    >
      <Pad>
        <View style={{ alignItems: 'center', marginTop: 26 }}>
          <T v="caption">Payment {repayment.installmentNumber} · due {shortDate(repayment.dueDate)}</T>
          <T v="amount" style={{ marginTop: 4 }}>{naira(amount)}</T>
        </View>
        <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 28 }}>
          <Row label={`${loan.bike.name} repayment`} value={naira(Number(repayment.amount) - Number(repayment.amountPaid || 0))} />
          {Number(repayment.lateFee) > 0 ? <Row label="Late fee" value={naira(repayment.lateFee)} /> : null}
          <Hairline />
          <Row label="You pay" value={naira(amount)} bold />
        </Card>
        {stage === 'waiting' ? (
          <T v="body" style={{ marginTop: 20, textAlign: 'center' }}>Finish paying in the Paystack page that opened, then come back and tap “I’ve paid”.</T>
        ) : (
          <Note icon={ShieldCheck} iconColor={c.pos}>You'll pay on Paystack's secure page by card, bank transfer or USSD. DandoEV never sees your card details.</Note>
        )}
      </Pad>
    </Screen>
  );
}
