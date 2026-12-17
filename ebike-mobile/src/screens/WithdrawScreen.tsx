import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Text, TextInput, View } from 'react-native';
import { Building2, CircleCheck, Lock } from 'lucide-react-native';
import { Banner, Button, Card, Field, Note, Pad, Pill, Row, Screen, Skeleton, StatusHeader, T, TopBar } from '../components/ui';
import { Select } from '../components/Select';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { useFee } from '../lib/useFee';
import { useAccount } from '../lib/account';
import { dayMonthYear, naira, time } from '../lib/format';

type Info = { available: number; bonus?: number; min: number; savedBank: { bankName: string; accountLast4: string; accountName: string | null } | null; blocked: string | null };
type Bank = { name: string; code: string };

/**
 * Withdraw from the main wallet to the rider's own bank account (Paystack transfer).
 * The saved account is used by default; a different one must be in their own name.
 * Locked savings stay locked.
 */
export default function WithdrawScreen() {
  const c = useTheme();
  const nav = useNav();
  const account = useAccount();
  const [info, setInfo] = useState<Info | null | { error: string }>(null);
  const [amountText, setAmountText] = useState('');
  const [useOther, setUseOther] = useState(false);
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [bank, setBank] = useState<Bank | null>(null);
  const [number, setNumber] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ amount: number; bank: string; status: string; reference: string; message: string } | null>(null);
  const lastLookup = useRef('');

  useEffect(() => {
    api<{ data: Info }>('/api/wallet/withdraw')
      .then(r => { setInfo(r.data); if (!r.data.savedBank) setUseOther(true); })
      .catch(e => setInfo({ error: e.message }));
  }, []);
  useEffect(() => {
    if (useOther && !banks) api<{ data: Bank[] }>('/api/banks').then(r => setBanks(r.data)).catch(() => setBanks([]));
  }, [useOther, banks]);
  // Look the name up as soon as there are 10 numbers and a bank.
  useEffect(() => {
    const key = `${bank?.code}:${number}`;
    if (!useOther || !bank || !/^\d{10}$/.test(number) || key === lastLookup.current) return;
    lastLookup.current = key;
    setLooking(true); setLookupError(null); setName(null);
    api<{ data: { accountName: string } }>(`/api/banks?accountNumber=${number}&bankCode=${encodeURIComponent(bank.code)}`)
      .then(r => setName(r.data.accountName))
      .catch(e => setLookupError(e.message))
      .finally(() => setLooking(false));
  }, [bank, number, useOther]);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const ready = info && !('error' in info) ? info : null;
  const available = ready?.available ?? 0;
  const bankOk = useOther ? !!(bank && name) : !!ready?.savedBank;
  const canSend = !!ready && !ready.blocked && amount >= ready.min && amount <= available && bankOk && !busy;
  // Transaction charge: taken from the wallet on top, or out of the amount when the wallet can't cover both.
  const fee = useFee('payout', amount);
  const feeOnTop = fee !== null && amount + fee <= available;

  const send = () => {
    const to = useOther ? `${bank!.name} ••${number.slice(-4)} (${name})` : `${ready!.savedBank!.bankName} ••${ready!.savedBank!.accountLast4}`;
    Alert.alert('Withdraw?', `Send ${naira(amount)} to ${to}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Withdraw', onPress: async () => {
          setBusy(true);
          try {
            const r = await api<{ data: { amount: number; bank: string; status: string; reference: string }; message: string }>('/api/wallet/withdraw', {
              method: 'POST', idempotent: true,
              body: useOther ? { amount, bankCode: bank!.code, accountNumber: number } : { amount },
            });
            setDone({ ...r.data, message: r.message });
            account.reload();
          } catch (e: any) {
            Alert.alert("Couldn't withdraw", e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  if (done) {
    const now = new Date();
    return (
      <Screen footer={<Button title="Done" onPress={() => nav.reset('Main')} />}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title={done.status === 'success' ? 'Money sent' : 'Withdrawal on its way'} align="center">
            {done.message}
          </StatusHeader>
          <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 30 }}>
            <Row label="Amount" value={naira(done.amount)} bold />
            <Row label="To" value={done.bank} />
            <Row label="Date" value={`${dayMonthYear(now)} · ${time(now)}`} />
            <Row label="Reference" value={done.reference} />
          </Card>
          <Note icon={Building2}>If it doesn't arrive, the money comes back to your wallet automatically.</Note>
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title="Withdraw" onClose={nav.back} />}
        footer={<Button title={amount ? `Withdraw ${naira(amount)}` : 'Withdraw'} onPress={send} loading={busy} disabled={!canSend} />}>
        <Pad>
          {info === null ? <Skeleton w="100%" h={160} r={18} style={{ marginTop: 18 }} /> : 'error' in info ? (
            <Banner tone="crit" title="Couldn't load your wallet">{info.error}</Banner>
          ) : (
            <>
              {info.blocked ? <View style={{ marginTop: 12 }}><Banner tone="warn" icon={Lock} title="Withdrawals are paused">{info.blocked}</Banner></View> : null}
              <View style={{ alignItems: 'center', marginTop: 18 }}>
                <T v="caption">Amount</T>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                  <Text style={{ fontFamily: font.semibold, fontSize: 44, color: amount ? c.ink : c.ink3, letterSpacing: -1.3 }}>₦</Text>
                  <TextInput
                    value={amount ? amount.toLocaleString('en-NG') : ''}
                    onChangeText={t => setAmountText(t.replace(/[^\d]/g, '').slice(0, 9))}
                    placeholder="0" placeholderTextColor={c.ink3} keyboardType="number-pad" editable={!info.blocked}
                    accessibilityLabel="Amount in naira"
                    style={{ fontFamily: font.semibold, fontSize: 44, color: c.ink, letterSpacing: -1.3, minWidth: 40, paddingVertical: 0, fontVariant: ['tabular-nums'] }}
                  />
                </View>
                <T v="caption" style={{ marginTop: 6, color: amount > available ? c.crit : undefined }}>
                  {amount > available ? 'More than you can withdraw' : `Available: ${naira(available)}`}{ready?.bonus ? ` · ${naira(ready.bonus)} bonus pays instalments only` : ''}
                </T>
                {fee && amount <= available ? (
                  <T v="caption" style={{ marginTop: 4 }}>
                    {feeOnTop ? `Transaction charge ${naira(fee)}, taken from your wallet. Your bank gets ${naira(amount)}.` : `Transaction charge ${naira(fee)}. Your bank gets ${naira(amount - fee)}.`}
                  </T>
                ) : null}
              </View>
              <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 18, justifyContent: 'center' }}>
                {available >= info.min ? <Pill label="All of it" selected={amount === Math.floor(available)} onPress={() => setAmountText(String(Math.floor(available)))} /> : null}
              </View>

              <T v="overline" style={{ marginBottom: 8, marginLeft: 4 }}>Send to</T>
              {info.savedBank ? (
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                  <Pill label={`${info.savedBank.bankName} ••${info.savedBank.accountLast4}`} selected={!useOther} onPress={() => setUseOther(false)} />
                  <Pill label="Another account" selected={useOther} onPress={() => setUseOther(true)} />
                </View>
              ) : null}
              {!useOther && info.savedBank ? (
                <Card style={{ padding: 16 }}>
                  <T v="headline">{info.savedBank.bankName} ••{info.savedBank.accountLast4}</T>
                  {info.savedBank.accountName ? <T v="caption" style={{ marginTop: 2 }}>{info.savedBank.accountName}</T> : null}
                </Card>
              ) : (
                <View style={{ gap: 12 }}>
                  {banks === null ? <ActivityIndicator /> : (
                    <Select label="Bank" search value={bank?.name ?? ''} options={banks.map(b => b.name)}
                      onChange={n => { setBank(banks.find(b => b.name === n) ?? null); setName(null); }} />
                  )}
                  <Field label="Account number" value={number} keyboardType="number-pad" maxLength={10}
                    onChangeText={t => { setNumber(t.replace(/\D/g, '').slice(0, 10)); setName(null); }}
                    error={lookupError ?? undefined}
                    helper={looking ? 'Checking the account…' : name ? `Account name: ${name}` : 'It must be an account in your own name.'} />
                </View>
              )}
              <View style={{ marginTop: 16 }}>
                <Note icon={Lock}>Only your main wallet can be withdrawn. Your locked savings stay locked until your plan rules release them.</Note>
              </View>
            </>
          )}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
