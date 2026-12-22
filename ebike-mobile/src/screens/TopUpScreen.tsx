import React, { useEffect, useMemo, useState } from 'react';
import { clearDrafts, useClearDraftsOnLeave, useDraft } from '../lib/resume';
import { Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Building2, Check, CircleCheck, Copy, CreditCard, ExternalLink, ShieldCheck } from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, Card, Note, Pad, Pill, Row, Screen, Skeleton, StatusHeader, STROKE, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api, ApiError } from '../lib/api';
import { useFee, useTransferIn } from '../lib/useFee';
import { openPaystackCheckout } from '../lib/paystackCheckout';
import { useAccount } from '../lib/account';
import { dayMonthYear, naira, time } from '../lib/format';
import type { FundingAccount } from '../lib/types';
import { useCheckOnReturn } from '../lib/useCheckOnReturn';

type Method = 'transfer' | 'card';
type Stage = 'form' | 'waiting' | 'success' | 'sent';
const MIN_TOPUP = 100;

/**
 * 3.11 Top up wallet — presets include the exact instalment. Bank transfer to
 * the customer's own account number is the default when available; card
 * goes through Paystack checkout. Daily savings and instalments are then
 * collected from the wallet automatically.
 */
export default function TopUpScreen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'TopUp'>();
  const account = useAccount();
  // Kept if the phone closes the app while they're paying in the browser or their bank app.
  useClearDraftsOnLeave('topup');
  const [amountText, setAmountText] = useDraft('topup.amount', params?.amount ? String(Math.ceil(params.amount)) : '');
  const [funding, setFunding] = useState<FundingAccount | null | 'loading' | { error: string; needsPhone?: boolean }>('loading');
  const [method, setMethod] = useDraft<Method>('topup.method', 'transfer');
  const [stage, setStage] = useDraft<Stage>('topup.stage', 'form');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<'account' | 'amount' | null>(null);
  const [checkout, setCheckout] = useDraft<{ url: string; reference: string } | null>('topup.checkout', null);

  // Safety net: credit any top-up Paystack has received that we missed, then refresh the balance.
  const syncWallet = async () => {
    const r = await api<{ data: { credited: number } }>('/api/wallet/sync', { method: 'POST' }).catch(() => null);
    if (r?.data.credited) account.reload();
    return r?.data.credited ?? 0;
  };

  useEffect(() => {
    syncWallet();
    api<{ data: FundingAccount }>('/api/wallet/funding-account')
      .then(r => setFunding(r.data))
      .catch((e: ApiError & { needsPhone?: boolean }) => {
        setFunding({ error: e.message, needsPhone: e.status === 409 });
        setMethod('card');
      });
  }, []);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const balance = account.data?.walletBalance ?? 0;
  const instalment = account.data?.nextDue
    ? Number(account.data.nextDue.amount) - Number(account.data.nextDue.amountPaid || 0) + Number(account.data.nextDue.lateFee || 0)
    : null;
  const presets = useMemo(() => {
    const list = [5000, 10000, 25000, 50000];
    if (instalment && !list.includes(instalment)) list.splice(1, 1, Math.ceil(instalment));
    return list;
  }, [instalment]);

  const transfer = funding && funding !== 'loading' && 'accountNumber' in funding ? funding : null;
  // Transaction charges are paid on top: the amount typed is what lands in the wallet.
  // Card: Paystack takes amount + charge. Transfer: the customer is told to send amount + charge.
  const cardFee = useFee('card', amount);
  const transferQuote = useTransferIn(amount);

  // Nothing chosen yet and an instalment is due: start on that amount, so "Pay by card" is ready.
  useEffect(() => {
    if (!amountText && instalment && instalment >= MIN_TOPUP) setAmountText(String(Math.ceil(instalment)));
  }, [instalment]); // eslint-disable-line react-hooks/exhaustive-deps

  const copyText = async (text: string, what: 'account' | 'amount') => {
    await Clipboard.setStringAsync(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };
  const copy = () => { if (transfer) copyText(transfer.accountNumber, 'account'); };

  const payByCard = async () => {
    if (amount < MIN_TOPUP) {
      Alert.alert('Choose an amount', amount ? `The smallest top‑up is ${naira(MIN_TOPUP)}.` : 'Type how much to add, or tap one of the amounts under it, then tap Pay by card.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ data: { authorizationUrl: string; reference: string } }>('/api/payments/initialize', {
        method: 'POST',
        idempotent: true,
        // "Debit card": Paystack opens on the card form (not its bank-transfer page).
        body: { amount, channels: ['card'], metadata: { purpose: 'wallet_topup', source: 'mobile' } },
      });
      setCheckout({ url: res.data.authorizationUrl, reference: res.data.reference });
      setStage('waiting');
      await openPaystackCheckout(res.data.authorizationUrl);
      verify(true); // closed the checkout: check straight away
    } catch (e: any) {
      Alert.alert("Couldn't start the top‑up", e.message);
    } finally {
      setBusy(false);
    }
  };

  /** quiet: checked automatically on coming back to the app, so no "not paid yet" alert. */
  const verify = async (quiet = false) => {
    if (!checkout || busy) return;
    setBusy(true);
    try {
      const res = await api<{ data: { status: string } }>(`/api/payments/verify?reference=${encodeURIComponent(checkout.reference)}`);
      if (res.data.status === 'success') { clearDrafts('topup'); setStage('success'); }
      else if (['abandoned', 'ongoing', 'pending'].includes(res.data.status)) {
        if (!quiet) Alert.alert('Not paid yet', 'Paystack hasn’t received your payment. If you chose bank transfer it can take a few minutes: we add it to your wallet as soon as it arrives.');
      } else {
        Alert.alert("Payment didn't go through", 'Your bank declined it or it was cancelled. You haven’t been charged.');
        setStage('form');
      }
    } catch (e: any) {
      if (!quiet) Alert.alert("Couldn't check your payment", e.message);
    } finally {
      setBusy(false);
    }
  };
  // Back in the app (from Paystack, or the bank app after a transfer): check straight away.
  useCheckOnReturn(stage === 'waiting' || stage === 'form', () => {
    if (stage === 'waiting') verify(true);
    else syncWallet();
  });

  if (stage === 'success' || stage === 'sent') {
    const now = new Date();
    return (
      <Screen footer={<Button title="Done" onPress={() => nav.reset('Main')} />}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title={stage === 'success' ? 'Wallet topped up' : 'Thanks, we’re watching for it'} align="center">
            {stage === 'success'
              ? `${naira(amount)} has been added to your wallet.`
              : 'Transfers usually arrive within a few minutes. We’ll send you a notification when it lands.'}
          </StatusHeader>
          {stage === 'success' ? (
            <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 30 }}>
              <Row label="Date" value={`${dayMonthYear(now)} · ${time(now)}`} />
              <Row label="New balance" value={naira(balance + amount)} bold />
              <Row label="Reference" value={checkout?.reference ?? ''} />
            </Card>
          ) : null}
        </Pad>
      </Screen>
    );
  }

  const footer = stage === 'waiting'
    ? <><Button title="I've paid" onPress={() => verify()} loading={busy} /><Button variant="text" icon={ExternalLink} title="Open checkout again" onPress={() => checkout && openPaystackCheckout(checkout.url).then(() => verify(true))} /></>
    : method === 'transfer' && transfer
      ? <Button title={transferQuote && amount >= MIN_TOPUP ? `I've sent ${naira(transferQuote.send)}` : "I've sent the money"} onPress={() => { clearDrafts('topup'); setStage('sent'); }} />
      : <Button title={amount >= MIN_TOPUP ? `Pay ${naira(amount + (cardFee ?? 0))} by card` : 'Pay by card'} onPress={payByCard} loading={busy} />;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title="Top up wallet" onClose={nav.back} />} footer={footer}>
        <Pad>
          <View style={{ alignItems: 'center', marginTop: 18 }}>
            <T v="caption">Amount</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
              <Text style={{ fontFamily: font.semibold, fontSize: 44, color: amount ? c.ink : c.ink3, letterSpacing: -1.3 }}>₦</Text>
              <TextInput
                value={amount ? amount.toLocaleString('en-NG') : ''}
                onChangeText={t => setAmountText(t.replace(/[^\d]/g, '').slice(0, 8))}
                placeholder="0"
                placeholderTextColor={c.ink3}
                keyboardType="number-pad"
                editable={stage === 'form'}
                accessibilityLabel="Amount in naira"
                style={{ fontFamily: font.semibold, fontSize: 44, color: c.ink, letterSpacing: -1.3, minWidth: 40, paddingVertical: 0, fontVariant: ['tabular-nums'] }}
              />
            </View>
            <T v="caption" style={{ marginTop: 6 }}>
              {!amount ? 'Type an amount or tap one below' : account.data ? `Balance after top‑up: ${naira(balance + amount)}` : ' '}
            </T>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 18 }}>
            {presets.map(p => (
              <Pill key={p} label={p === Math.ceil(instalment ?? -1) ? `${naira(p)} · instalment` : naira(p)} selected={amount === p} onPress={() => setAmountText(String(p))} />
            ))}
          </ScrollView>

          <T v="overline" style={{ marginTop: 4, marginBottom: 8, marginLeft: 4 }}>Pay with</T>

          {funding === 'loading' ? <Skeleton w="100%" h={108} r={18} /> : transfer ? (
            <MethodCard selected={method === 'transfer'} onPress={() => setMethod('transfer')} icon={Building2} title="Bank transfer"
              subtitle={transferQuote?.charge ? `Arrives in minutes · ${naira(transferQuote.charge)} transaction charge, paid on top` : 'Arrives in minutes'}>
              {method === 'transfer' && amount >= MIN_TOPUP && transferQuote ? (
                <View style={{ marginTop: 14, padding: 14, borderRadius: 14, backgroundColor: c.tint }}>
                  <T v="caption" style={{ fontSize: 12 }}>{`To get ${naira(amount)} in your wallet, send`}</T>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                    <Text selectable style={{ flex: 1, fontFamily: font.semibold, fontSize: 22, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(transferQuote.send)}</Text>
                    <Pressable onPress={() => copyText(String(transferQuote.send), 'amount')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Copy the amount to send"
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 36, borderRadius: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line }}>
                      {copied === 'amount' ? <Check size={16} color={c.pos} strokeWidth={2} /> : <Copy size={16} color={c.ink} strokeWidth={STROKE} />}
                      <Text style={{ fontFamily: font.semibold, fontSize: 13, color: copied === 'amount' ? c.pos : c.ink }}>{copied === 'amount' ? 'Copied' : 'Copy'}</Text>
                    </Pressable>
                  </View>
                  <T v="caption" style={{ fontSize: 12, marginTop: 4 }}>
                    {transferQuote.charge
                      ? `${naira(amount)} + ${naira(transferQuote.charge)} transaction charge. Send a different amount and the charge comes off what arrives.`
                      : 'No transaction charge.'}
                  </T>
                  {transferQuote.ranges.some(r => r.charge > 0) ? (
                    <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: c.line2, paddingTop: 8 }}>
                      <T v="caption" style={{ fontSize: 12, fontFamily: font.semibold, marginBottom: 2 }}>Transfer charges</T>
                      {transferQuote.ranges.map(r => {
                        const mine = amount >= r.from && (r.upTo === null || amount <= r.upTo);
                        return (
                          <View key={r.from} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 1 }}>
                            <T v="caption" style={{ fontSize: 12, fontFamily: mine ? font.semibold : undefined }} color={mine ? c.ink : undefined}>
                              {r.upTo === null ? `${naira(r.from)} and above` : `${naira(r.from)} – ${naira(r.upTo)}`}
                            </T>
                            <T v="caption" style={{ fontSize: 12, fontFamily: mine ? font.semibold : undefined }} color={mine ? c.ink : undefined}>{naira(r.charge)}</T>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              ) : null}
              {method === 'transfer' ? (
                <View style={{ marginTop: 14, padding: 14, borderRadius: 14, backgroundColor: c.paper, flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <T v="caption" style={{ fontSize: 12 }}>{`Your DandoEV account · ${transfer.bankName}`}</T>
                    <Text selectable style={{ fontFamily: font.semibold, fontSize: 22, color: c.ink, letterSpacing: 1, marginTop: 2, fontVariant: ['tabular-nums'] }}>
                      {transfer.accountNumber.replace(/(\d{4})(\d{3})(\d+)/, '$1 $2 $3')}
                    </Text>
                    <T v="caption" style={{ fontSize: 12, marginTop: 2 }}>{transfer.accountName}</T>
                  </View>
                  <Pressable onPress={copy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Copy account number"
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 36, borderRadius: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line }}>
                    {copied === 'account' ? <Check size={16} color={c.pos} strokeWidth={2} /> : <Copy size={16} color={c.ink} strokeWidth={STROKE} />}
                    <Text style={{ fontFamily: font.semibold, fontSize: 13, color: copied === 'account' ? c.pos : c.ink }}>{copied === 'account' ? 'Copied' : 'Copy'}</Text>
                  </Pressable>
                </View>
              ) : null}
            </MethodCard>
          ) : null}

          <MethodCard selected={method === 'card' || !transfer} onPress={() => setMethod('card')} icon={CreditCard} title="Debit card"
            subtitle={cardFee ? `Visa, Mastercard, Verve · ${naira(cardFee)} transaction charge, paid on top` : 'Visa, Mastercard, Verve · on Paystack'} style={{ marginTop: 10 }} />

          {funding && funding !== 'loading' && 'error' in funding ? (
            funding.needsPhone
              ? <Note icon={Building2}>Verify your phone number to get your own account number for bank transfers. <Text onPress={() => nav.push('VerifyPhone')} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Verify now</Text></Note>
              : null
          ) : null}
          {stage === 'waiting'
            ? <T v="body" style={{ marginTop: 20, textAlign: 'center' }}>Finish paying in the Paystack page that opened, then come back and tap “I’ve paid”.</T>
            : <Note icon={ShieldCheck} iconColor={c.pos}>Card payments happen on Paystack's secure page. DandoEV never sees your card details.</Note>}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function MethodCard({ selected, onPress, icon: Icon, title, subtitle, children, style }: {
  selected: boolean; onPress: () => void; icon: typeof CreditCard; title: string; subtitle: string; children?: React.ReactNode; style?: any;
}) {
  const c = useTheme();
  return (
    <Card onPress={onPress} style={[{ padding: 16, borderWidth: selected ? 1.5 : 1, borderColor: selected ? c.brandOnSurface : c.line2 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} accessibilityRole="radio" accessibilityState={{ selected }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Icon size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="bodyMedium">{title}</T>
          <T v="caption">{subtitle}</T>
        </View>
        <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: selected ? 6.5 : 1.5, borderColor: selected ? c.brandOnSurface : c.line }} />
      </View>
      {children}
    </Card>
  );
}
