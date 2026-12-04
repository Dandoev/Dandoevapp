import React, { useEffect, useRef, useState } from 'react';
import { clearDrafts, useDraft } from '../lib/resume';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Briefcase, Check, CircleCheck, Fingerprint, UserPen, Landmark, ShieldCheck, Users, Zap } from 'lucide-react-native';
import {
  BikeImage, Button, Card, Cell, Checkbox, Field, Group, Hairline, Note, Pad, Pill, Row, Screen, StatusHeader, StepBar, STROKE, T, TopBar,
} from '../components/ui';
import { ChoiceTile } from '../components/kyc';
import { font, useTheme } from '../theme';
import { useFocusEffect, useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { missingDetails } from '../lib/profileCheck';
import { allowanceText, levelNeeded } from '../lib/kycLimits';
import type { KycProgress, Me } from '../lib/types';
import { captureLocationOnce } from '../lib/location';
import { BNPL, everyLabel, quotePlan } from '../lib/bnpl';
import { naira } from '../lib/format';
import { Select } from '../components/Select';

/** Two guarantors: one family member or friend, and one working person. */
const GUARANTOR_KINDS = [
  {
    kind: 'family_friend' as const,
    title: 'Family member or friend',
    hint: 'Someone close to you: a parent, brother, sister, spouse or good friend.',
    relationships: ['Parent', 'Brother / sister', 'Spouse', 'Other relative', 'Friend'],
  },
  {
    kind: 'professional' as const,
    title: 'Working person',
    hint: 'Someone with a steady job or business, like a civil servant, company worker or business owner.',
    relationships: ['Employer / boss', 'Colleague', 'Friend', 'Relative', 'Neighbour'],
  },
];
const JOB_TYPES = ['Civil servant', 'Company staff', 'Business owner', 'Professional (teacher, nurse…)'];

type Bank = { name: string; code: string };
type Guarantor = { fullName: string; phone: string; email: string; relationship: string; jobType?: string };
type Finance = { method: '' | 'mono' | 'manual'; bankName: string; bankCode: string; bankAccountNumber: string; bankAccountName: string };
const STEP_TITLES = ['Bank account', 'Guarantors', 'Review & submit'];

type Gate = 'loading' | 'ok' | 'level' | 'profile';

/**
 * 3.21–3.23 Loan application. Steps 2–4 of the purchase flow (step 1 is Choose a plan).
 * Nothing already known is asked again: date of birth and address come from sign-up,
 * BVN (Level 1) and NIN (Level 2). The bank account either comes from Mono (connected after
 * submitting, filled in automatically) or is typed, with the name looked up from the bank.
 */
export default function ApplyScreen() {
  const nav = useNav();
  const { bike, tenure } = useParams<'Apply'>();
  const quote = quotePlan(Number(bike.price), tenure);
  // The whole form is kept if the phone closes the app in the background (one draft per bike).
  const d = `apply.${bike.id}`;
  const [step, setStep] = useDraft(`${d}.step`, 0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [consent, setConsent] = useDraft(`${d}.consent`, false);
  const [shareLocation, setShareLocation] = useDraft(`${d}.shareLocation`, false);
  // The account number is never stored on the phone: it's typed again.
  const [f, setF] = useDraft<Finance>(`${d}.finance`, { method: '', bankName: '', bankCode: '', bankAccountNumber: '', bankAccountName: '' }, { omit: ['bankAccountNumber', 'bankAccountName'] });
  // [0] family member or friend, [1] working person
  const [g, setG] = useDraft<Guarantor[]>(`${d}.guarantors.v2`, [
    { fullName: '', phone: '', email: '', relationship: '' },
    { fullName: '', phone: '', email: '', relationship: '', jobType: '' },
  ]);
  const [gate, setGate] = useState<Gate>('loading');
  const [kyc, setKyc] = useState<KycProgress | null>(null);
  const [me, setMe] = useState<Me | null>(null);

  const check = () =>
    Promise.all([
      api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data).catch(() => null),
      api<{ user: Me }>('/api/auth/me').then(r => r.user).catch(() => null),
    ]).then(([k, u]) => {
      setMe(u);
      setKyc(k);
      if (missingDetails(u).length) setGate('profile');
      // Each verification level allows a certain amount and number of bikes: does this plan fit?
      else if (k && k.limits && (() => { const need = levelNeeded(k.limits, Number(bike.price)); return need === null || k.verifiedLevel < need; })()) setGate('level');
      else setGate('ok'); // the server checks again on submit
    });
  // Coming back from "About you" or "Verify your account": check again.
  useFocusEffect(() => { if (gate === 'profile' || gate === 'level') check(); });
  useEffect(() => {
    check();
    // Back after the app was closed: the account number wasn't kept, so pick up on the bank step.
    if (step > 0 && f.method === 'manual' && !f.bankAccountNumber) setStep(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Already has a bank account on file (e.g. from Mono on an earlier application): no bank step.
  const savedBank = me?.bankName && me?.bankAccountName ? `${me.bankName} · ${me.bankAccountName}` : null;

  const validate = (s: number) => {
    const e: Record<string, string> = {};
    if (s === 0 && !savedBank) {
      if (!f.method) e.method = 'Choose one';
      if (f.method === 'manual') {
        if (!f.bankName.trim()) e.bankName = 'Choose your bank';
        if (!/^\d{10}$/.test(f.bankAccountNumber)) e.bankAccountNumber = 'Account numbers are 10 numbers';
        else if (f.bankAccountName.trim().length < 3) e.bankAccountName = f.bankCode ? 'Wait for the account name to show' : 'Type the name on the account';
      }
    }
    if (s === 1) {
      g.forEach((x, i) => {
        if (x.fullName.trim().split(/\s+/).length < 2) e[`g${i}name`] = 'Type their first and last name';
        if (x.phone.replace(/\D/g, '').length < 10) e[`g${i}phone`] = 'Type a valid phone number';
        if (!x.relationship) e[`g${i}rel`] = 'Choose one';
        if (i === 1 && !x.jobType) e.g1job = 'Choose their kind of work';
      });
      if (g[0].phone && g[0].phone.replace(/\D/g, '') === g[1].phone.replace(/\D/g, '')) e.g1phone = 'Use two different people';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const next = () => { if (validate(step)) setStep(step + 1); };
  const back = () => (step === 0 ? nav.back() : setStep(step - 1));

  const submit = async () => {
    if (!consent) { Alert.alert('Consent needed', 'Please confirm the credit check to submit your application.'); return; }
    setSubmitting(true);
    try {
      // Optional, one-time, only if the applicant ticked the box and allows it.
      const applicationLocation = shareLocation ? await captureLocationOnce() : null;
      const manual = !savedBank && f.method === 'manual';
      const res = await api<{ data?: { id: string } }>('/api/loans', {
        method: 'POST',
        idempotent: true,
        body: {
          bikeId: bike.id,
          bikeName: bike.name,
          bikePrice: Number(bike.price),
          downPayment: 0,
          loanAmount: Number(bike.price),
          interestRate: BNPL.interestRate,
          serviceFee: BNPL.processingFee,
          tenure,
          monthlyRepayment: quote.installmentAmount,
          totalRepayable: quote.totalRepayable,
          ...(manual ? { bankName: f.bankName.trim(), bankAccountNumber: f.bankAccountNumber, bankAccountName: f.bankAccountName.trim() } : {}),
          ...(applicationLocation ? { applicationLocation } : {}),
          guarantors: g.map((x: Guarantor, i: number) => ({
            fullName: x.fullName.trim(), phone: x.phone.trim(), relationship: x.relationship, email: x.email.trim() || undefined,
            kind: GUARANTOR_KINDS[i].kind, ...(i === 1 && x.jobType ? { jobType: x.jobType } : {}),
          })),
        },
      });
      clearDrafts(d);
      nav.reset('Main');
      nav.push('ApplicationStatus', { loanId: res.data?.id });
    } catch (e: any) {
      Alert.alert("Couldn't submit your application", e.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (gate === 'loading') {
    return <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View></Screen>;
  }
  if (gate === 'profile') {
    const missing = missingDetails(me);
    return (
      <Screen topBar={<TopBar onBack={nav.back} />} footer={<Button title="Edit profile" onPress={() => nav.push('EditProfile', { kyc: true })} />}>
        <Pad style={{ paddingTop: 32 }}>
          <StatusHeader icon={UserPen} tone="warn" title="Your details are not complete">
            {`You haven't added your ${missing.join(' and ')}. Edit your profile to add ${missing.length > 1 ? 'them' : 'it'}, then come back here.`}
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }
  if (gate === 'level' && kyc) {
    const need = levelNeeded(kyc.limits, Number(bike.price));
    const needed = kyc.limits.limits.find(l => l.level === need);
    return (
      <Screen topBar={<TopBar onBack={nav.back} />}
        footer={need ? <Button title={`Verify to Level ${need}`} onPress={() => nav.push('VerifyIdentity')} /> : <Button title="Choose another bike" onPress={nav.back} />}>
        <Pad style={{ paddingTop: 32 }}>
          <StatusHeader icon={Fingerprint} title={need ? `This plan needs Level ${need}` : "We can't lend this much yet"}>
            {need
              ? `${bike.name} on this plan is ${naira(Number(bike.price))}. ${kyc.verifiedLevel ? `You're on Level ${kyc.verifiedLevel}.` : "You haven't verified yet."} Finish Level ${need} and come back: your plan is kept.`
              : kyc.limits.open.bikes ? 'You have the most bikes on plans we allow. Finish a plan first.' : 'This bike costs more than the highest level allows. Choose a cheaper bike.'}
          </StatusHeader>
          {needed ? (
            <Group style={{ marginTop: 24 }}>
              {kyc.verifiedLevel ? <Cell icon={CircleCheck} tone="pos" title={`Level ${kyc.verifiedLevel} (you)`} subtitle={allowanceText(kyc.limits.current)} /> : null}
              <Cell icon={ShieldCheck} tone="neu" title={`Level ${needed.level}`} subtitle={`${allowanceText(needed)}
Needs: ${needed.needs.toLowerCase()}`} />
            </Group>
          ) : null}
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title={STEP_TITLES[step]} onBack={back} />}
        footer={step < 2 ? <Button title="Continue" onPress={next} /> : <Button title="Submit application" onPress={submit} loading={submitting} disabled={!consent} />}
      >
        <Pad>
          <StepBar total={4} current={step + 2} />
          {step === 0 ? <Financial f={f} setF={setF} errors={errors} savedBank={savedBank} /> : null}
          {step === 1 ? <Guarantors g={g} setG={setG} errors={errors} /> : null}
          {step === 2 ? (
            <Review bike={bike} quote={quote} f={f} g={g} savedBank={savedBank} consent={consent} setConsent={setConsent}
              shareLocation={shareLocation} setShareLocation={setShareLocation} edit={setStep} />
          ) : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Financial({ f, setF, errors, savedBank }: { f: Finance; setF: (v: Finance) => void; errors: Record<string, string>; savedBank: string | null }) {
  const c = useTheme();
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [banksFailed, setBanksFailed] = useState(false);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const lastLookup = useRef('');

  useEffect(() => {
    if (f.method !== 'manual' || banks) return;
    api<{ data: Bank[] }>('/api/banks').then(r => setBanks(r.data)).catch(() => setBanksFailed(true));
  }, [f.method, banks]);

  // Look the name up as soon as there are 10 numbers and a bank.
  useEffect(() => {
    const key = `${f.bankCode}:${f.bankAccountNumber}`;
    if (f.method !== 'manual' || !f.bankCode || !/^\d{10}$/.test(f.bankAccountNumber) || key === lastLookup.current) return;
    lastLookup.current = key;
    setLooking(true);
    setLookupError(null);
    api<{ data: { accountName: string } }>(`/api/banks?accountNumber=${f.bankAccountNumber}&bankCode=${encodeURIComponent(f.bankCode)}`)
      .then(r => setF({ ...f, bankAccountName: r.data.accountName }))
      .catch(e => { setLookupError(e.message); setF({ ...f, bankAccountName: '' }); })
      .finally(() => setLooking(false));
  }, [f.bankCode, f.bankAccountNumber, f.method]); // eslint-disable-line react-hooks/exhaustive-deps

  if (savedBank) {
    return (
      <View style={{ marginTop: 22 }}>
        <T v="title2">Your bank account</T>
        <Card style={{ marginTop: 16, paddingHorizontal: 4 }}>
          <Cell icon={CircleCheck} tone="pos" title="Bank account on file" subtitle={savedBank} />
        </Card>
        <Note icon={ShieldCheck}>We'll use this account. Nothing to type.</Note>
      </View>
    );
  }

  return (
    <View style={{ marginTop: 22 }}>
      <T v="title2">Your bank account</T>
      <T v="body" style={{ marginTop: 6, marginBottom: 18 }}>It must be in your own name.</T>
      <ChoiceTile label="Connect my bank with Mono (recommended)" hint="Nothing to type. Your bank details fill in by themselves, and you get an answer faster."
        selected={f.method === 'mono'} onPress={() => setF({ ...f, method: 'mono' })} />
      <ChoiceTile label="Type my bank details" hint="Choose your bank and type your account number"
        selected={f.method === 'manual'} onPress={() => setF({ ...f, method: 'manual' })} />
      {errors.method ? <ErrorText>{errors.method}</ErrorText> : null}

      {f.method === 'mono' ? (
        <Note icon={Zap}>After you submit, tap "Connect bank" and log in to your bank app. It takes about 1 minute.</Note>
      ) : null}

      {f.method === 'manual' ? (
        <View style={{ marginTop: 8 }}>
          {banks ? (
            <Select label="Bank" search value={f.bankName} options={banks.map(b => b.name)} error={errors.bankName}
              onChange={name => setF({ ...f, bankName: name, bankCode: banks.find(b => b.name === name)?.code ?? '', bankAccountName: '' })} />
          ) : banksFailed ? (
            <Field label="Bank" value={f.bankName} onChangeText={v => setF({ ...f, bankName: v, bankCode: '' })} placeholder="e.g. Opay, Moniepoint, GTBank" error={errors.bankName} />
          ) : (
            <ActivityIndicator style={{ marginVertical: 18 }} />
          )}
          <Field label="Account number" value={f.bankAccountNumber} onChangeText={v => setF({ ...f, bankAccountNumber: v.replace(/\D/g, '').slice(0, 10), bankAccountName: f.bankCode ? '' : f.bankAccountName })}
            keyboardType="number-pad" placeholder="10 numbers" error={errors.bankAccountNumber} />
          {f.bankCode ? (
            <View style={{ minHeight: 56, borderRadius: 15, backgroundColor: f.bankAccountName ? c.posTint : c.stone, paddingHorizontal: 16, justifyContent: 'center', marginBottom: 14 }}>
              {looking ? <ActivityIndicator /> : f.bankAccountName ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <CircleCheck size={20} color={c.pos} />
                  <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.ink, flex: 1 }}>{f.bankAccountName}</Text>
                </View>
              ) : (
                <Text style={{ fontFamily: font.regular, fontSize: 15, color: lookupError ? c.crit : c.ink2 }}>
                  {lookupError ?? errors.bankAccountName ?? 'Your account name will show here'}
                </Text>
              )}
            </View>
          ) : banksFailed ? (
            <Field label="Account name" value={f.bankAccountName} onChangeText={v => setF({ ...f, bankAccountName: v })} autoCapitalize="characters" error={errors.bankAccountName} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Guarantors({ g, setG, errors }: { g: Guarantor[]; setG: (v: Guarantor[]) => void; errors: Record<string, string> }) {
  const c = useTheme();
  const u = (i: number, k: keyof Guarantor) => (v: string) => setG(g.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <View style={{ marginTop: 22 }}>
      <T v="title2">Add 2 guarantors</T>
      <T v="body" style={{ marginTop: 6, marginBottom: 22 }}>
        People who will support your plan if you can't pay. We send each one a link by SMS to add their NIN, address and work details.
      </T>
      {GUARANTOR_KINDS.map((k, i) => {
        const x = g[i];
        return (
          <Card key={k.kind} style={{ padding: 16, marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
                {i === 0 ? <Users size={18} color={c.brandOnSurface} strokeWidth={STROKE} /> : <Briefcase size={18} color={c.brandOnSurface} strokeWidth={STROKE} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: font.medium, fontSize: 12, letterSpacing: 0.6, color: c.ink3 }}>{`GUARANTOR ${i + 1}`}</Text>
                <T v="headline">{k.title}</T>
              </View>
            </View>
            <T v="caption" style={{ marginTop: 8, marginBottom: 16 }}>{k.hint}</T>
            <Field label="Full name" value={x.fullName} onChangeText={u(i, 'fullName')} autoComplete="name" error={errors[`g${i}name`]} />
            <Field label="Phone number" value={x.phone} onChangeText={u(i, 'phone')} keyboardType="phone-pad" placeholder="0803 123 4567" error={errors[`g${i}phone`]} />
            {i === 1 ? (
              <>
                <Label>What work do they do?</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {JOB_TYPES.map(j => <Pill key={j} label={j} selected={x.jobType === j} onPress={() => u(i, 'jobType')(j)} />)}
                </View>
                {errors.g1job ? <ErrorText>{errors.g1job}</ErrorText> : <View style={{ height: 16 }} />}
              </>
            ) : null}
            <Label>How do you know them?</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {k.relationships.map(r => <Pill key={r} label={r} selected={x.relationship === r} onPress={() => u(i, 'relationship')(r)} />)}
            </View>
            {errors[`g${i}rel`] ? <ErrorText>{errors[`g${i}rel`]}</ErrorText> : null}
          </Card>
        );
      })}
    </View>
  );
}

function Review({ bike, quote, f, g, savedBank, consent, setConsent, shareLocation, setShareLocation, edit }: any) {
  const c = useTheme();
  const editLink = (s: number) => <Text onPress={() => edit(s)} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Edit</Text>;
  const done = <Check size={18} color={c.pos} strokeWidth={2.2} />;
  const bank = savedBank ?? (f.method === 'mono' ? 'Connect with Mono after you submit' : `${f.bankName} ••${f.bankAccountNumber.slice(-3)}`);
  return (
    <View style={{ marginTop: 20 }}>
      <Card style={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <BikeImage uri={bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
          <View style={{ flex: 1 }}>
            <T v="headline">{bike.name}</T>
            <T v="caption" tabular>{naira(quote.installmentAmount)} {everyLabel()} · {quote.tenure} months</T>
          </View>
        </View>
        <Hairline style={{ marginTop: 14, marginBottom: 4 }} />
        <Row label="Total repayable" value={naira(quote.totalRepayable)} />
        <Row label="Down payment" value={naira(0)} />
      </Card>
      <Group style={{ marginTop: 12 }}>
        <Cell leading={done} title="BVN and NIN" subtitle="Checked" />
        <Cell leading={f.method === 'mono' && !savedBank ? <Landmark size={18} color={c.brandOnSurface} /> : done} title="Bank account" subtitle={bank} right={savedBank ? undefined : editLink(0)} />
        <Cell leading={done} title="Guarantors" subtitle={g.map((x: Guarantor, i: number) => `${x.fullName.split(' ')[0]} (${i === 0 ? 'family / friend' : x.jobType?.split(' (')[0].toLowerCase() ?? 'working'})`).join(', ')} right={editLink(1)} />
      </Group>
      <View style={{ marginTop: 18 }}>
        <Checkbox checked={consent} onChange={setConsent}>
          <Text style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>
            I allow DandoEV to check my credit history using my BVN, and confirm these details are true.
          </Text>
        </Checkbox>
      </View>
      <View style={{ marginTop: 12 }}>
        <Checkbox checked={shareLocation} onChange={setShareLocation}>
          <Text style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>
            Share my location once with this application (optional). It helps us confirm where you live and is never tracked.
          </Text>
        </Checkbox>
      </View>
    </View>
  );
}

/* ---------- small form helpers ---------- */

function Label({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>{children}</Text>;
}
function ErrorText({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.crit, marginBottom: 14, marginTop: 6 }}>{children}</Text>;
}
