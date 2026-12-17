import React, { useEffect, useRef, useState } from 'react';
import { clearDrafts, useDraft } from '../lib/resume';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { Check, ChevronRight, CircleCheck, Fingerprint, UserPen, Landmark, PiggyBank, ShieldCheck, Users, Zap } from 'lucide-react-native';
import {
  BikeImage, Button, Card, Cell, Checkbox, Field, Group, Hairline, Note, Pad, Row, Screen, StatusHeader, StepBar, T, TopBar,
} from '../components/ui';
import { ChoiceTile } from '../components/kyc';
import { font, useTheme } from '../theme';
import { useFocusEffect, useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { missingDetails } from '../lib/profileCheck';
import { isKycDone, nextScreenFor } from '../lib/kycLimits';
import type { KycProgress, Me } from '../lib/types';
import { captureLocationOnce } from '../lib/location';
import { InsuranceRow } from '../components/InsuranceRow';
import { BNPL, allowedFrequencies, everyLabel, frequencyTitle, perLabel, quotePlan, quoteSavingsPlan, restDayNote, recommendedTenure, usableFrequency, type SavingsSelection, useLoanTerms, compulsorySavingsPerPayment } from '../lib/bnpl';
import { chosenPlan, choosePlan, takeReadyForReview, type ChosenPlan } from '../lib/applyFlow';
import { kycFrequency, kycTenure } from '../lib/kycBike';
import { SavingsPlanSheet } from '../components/SavingsPlanSheet';
import { naira } from '../lib/format';
import { Select } from '../components/Select';

type Bank = { name: string; code: string };
type Finance = { method: '' | 'mono' | 'manual'; bankName: string; bankCode: string; bankAccountNumber: string; bankAccountName: string };
// Guarantors are added once in KYC (step 6) and copied onto the application by the server.
const STEP_TITLES = ['Bank account', 'Review & submit'];
// Bank (1) → guarantors (2, their own screen) → review (3). The plan was chosen on the bike page.

type Gate = 'loading' | 'ok' | 'kyc' | 'profile';

/**
 * 3.21–3.23 Loan application. Steps 2–4 of the purchase flow (step 1 is Choose a plan).
 * Nothing already known is asked again: date of birth and address come from sign-up,
 * BVN (Level 1) and NIN (Level 2). The bank account either comes from Mono (connected after
 * submitting, filled in automatically) or is typed, with the name looked up from the bank.
 */
export default function ApplyScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const nav = useNav();
  const { bike, tenure: tenureParam, repaymentIntervalDays: frequencyParam, savingsPlan: savingsParam } = useParams<'Apply'>();
  // The order: bank (here) → guarantors (last) → review (here). Months and how often to pay
  // were chosen on the bike page; they can be changed on the review.
  const [plan, setPlan] = useState<ChosenPlan>(() => {
    const saved = chosenPlan(bike.id);
    const pickedFrequency = frequencyParam ?? kycFrequency();
    if (saved && BNPL.tenureOptions.includes(saved.tenure)) return { ...saved, repaymentIntervalDays: saved.repaymentIntervalDays ?? pickedFrequency };
    const t = tenureParam ?? kycTenure();
    return { tenure: t && BNPL.tenureOptions.includes(t) ? t : recommendedTenure(), savingsPlan: savingsParam ?? { type: 'none' }, repaymentIntervalDays: pickedFrequency };
  });
  const tenure = plan.tenure;
  const savingsPlan = plan.savingsPlan;
  // A frequency the admin has since switched off falls back to the default.
  const frequency = usableFrequency(plan.repaymentIntervalDays);
  const updatePlan = (p: Partial<ChosenPlan>) => { const np = { ...plan, ...p }; setPlan(np); choosePlan(bike.id, np); };
  // Optional savings: the rider can still add, change or remove it on the review.
  const setSavingsPlan = (sp: SavingsSelection) => updatePlan({ savingsPlan: sp });
  const [savingsOpen, setSavingsOpen] = useState(false);
  const sq = quoteSavingsPlan(savingsPlan, tenure);
  const quote = quotePlan(Number(bike.price), tenure, BNPL.interestRate, sq.equivalentDailyRate, frequency);
  // The whole form is kept if the phone closes the app in the background (one draft per bike).
  const d = `apply.${bike.id}`;
  const [step, setStep] = useDraft(`${d}.step`, 0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [consent, setConsent] = useDraft(`${d}.consent`, false);
  const [shareLocation, setShareLocation] = useDraft(`${d}.shareLocation`, false);
  // The account number is never stored on the phone: it's typed again.
  const [f, setF] = useDraft<Finance>(`${d}.finance`, { method: '', bankName: '', bankCode: '', bankAccountNumber: '', bankAccountName: '' }, { omit: ['bankAccountNumber', 'bankAccountName'] });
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
      else if (k && !isKycDone(k)) setGate('kyc');
      else setGate('ok'); // the server checks again on submit
    });
  // Coming back (from KYC, "Choose a plan" or the guarantors): check again, take the plan,
  // and open the review once the plan and guarantors are done.
  useFocusEffect(() => {
    if (gate !== 'loading') check();
    const p = chosenPlan(bike.id);
    if (p) setPlan(p);
    if (takeReadyForReview(bike.id)) setStep(1);
  });
  useEffect(() => {
    check();
    // Back after the app was closed: the account number wasn't kept, so pick up on the bank step.
    if (step > 0 && f.method === 'manual' && !f.bankAccountNumber) setStep(0);
    // A draft from the older 3-step form: the review is now step 1.
    else if (step > 1) setStep(1);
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
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // Bank done → the guarantors (unless they're already added) → back here on the review.
  const next = () => {
    if (!validate(step)) return;
    choosePlan(bike.id, { ...plan, repaymentIntervalDays: frequency });
    const g = kyc?.guarantors?.state;
    if (g === 'pending' || g === 'verified') setStep(1);
    else nav.push('KycGuarantors', { bike, apply: true });
  };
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
          repaymentIntervalDays: frequency,
          monthlyRepayment: quote.installmentAmount,
          totalRepayable: quote.totalRepayable,
          ...(manual ? { bankName: f.bankName.trim(), bankAccountNumber: f.bankAccountNumber, bankAccountName: f.bankAccountName.trim() } : {}),
          ...(applicationLocation ? { applicationLocation } : {}),
          ...(savingsPlan && savingsPlan.type !== 'none' ? { savingsPlan } : {}),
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
  if (gate === 'kyc' && kyc) {
    const next = nextScreenFor(kyc, bike);
    return (
      <Screen topBar={<TopBar onBack={nav.back} />}
        footer={<Button title="Complete KYC" onPress={() => next ? (nav.push as any)(next.name, next.params) : nav.push('VerifyIdentity', { bike })} />}>
        <Pad style={{ paddingTop: 32 }}>
          <StatusHeader icon={Fingerprint} title="Complete your KYC first">
            {`To apply for ${bike.name} on Buy Now, Pay Later, please complete your KYC verification first. Your plan choice is kept.`}
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title={STEP_TITLES[step]} onBack={back} />}
        footer={step < 1 ? <Button title="Continue" onPress={next} /> : <Button title="Submit application" onPress={submit} loading={submitting} disabled={!consent} />}
      >
        <Pad>
          <StepBar total={3} current={step === 0 ? 1 : 3} />
          {step === 0 ? <Financial f={f} setF={setF} errors={errors} savedBank={savedBank} /> : null}
          {step === 1 ? (
            <Review bike={bike} quote={quote} sq={sq} onSavings={() => setSavingsOpen(true)} f={f} kyc={kyc} savedBank={savedBank} consent={consent} setConsent={setConsent}
              shareLocation={shareLocation} setShareLocation={setShareLocation} edit={setStep}
              price={Number(bike.price)} tenure={tenure} frequency={frequency} savingsRate={sq.equivalentDailyRate}
              onPlan={(t: number, d: number) => updatePlan({ tenure: t, repaymentIntervalDays: d })}
              addGuarantors={() => nav.push('KycGuarantors', { bike, apply: true })} />
          ) : null}
        </Pad>
        <SavingsPlanSheet visible={savingsOpen} onClose={() => setSavingsOpen(false)} value={savingsPlan} onChange={setSavingsPlan} tenureMonths={tenure} />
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

function Review({ bike, quote, sq, onSavings, price, tenure, frequency, savingsRate, onPlan, addGuarantors, f, kyc, savedBank, consent, setConsent, shareLocation, setShareLocation, edit }: any) {
  const c = useTheme();
  const [changing, setChanging] = useState(false);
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
            <T v="caption" tabular>{naira(quote.installmentAmount)} {everyLabel(frequency)} · {quote.tenure} months</T>
          </View>
          <Text onPress={() => setChanging(!changing)} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>{changing ? 'Done' : 'Change'}</Text>
        </View>
        {changing ? <PlanChoice price={price} tenure={tenure} frequency={frequency} savingsRate={savingsRate} onPlan={onPlan} /> : null}
        <Hairline style={{ marginTop: 14, marginBottom: 4 }} />
        <Row label={bike.name} value={naira(Number(bike.price))} />
        <Row label="Down payment" value={naira(0)} />
        <Row label={`Interest · ${BNPL.interestRate}% monthly`} value={naira(quote.totalInterest)} />
        <Row label="Processing fee" value={naira(quote.processingFee)} />
        <InsuranceRow value={naira(quote.healthInsuranceFee)} />
        <Row
          label={sq.type === 'none' ? 'Savings (optional)' : `Savings · ${sq.intervalLabel}`}
          value={sq.type === 'none' ? 'Not added' : naira(quote.totalSavings)}
        />
        <Hairline />
        <Row label="Total repayable" value={naira(quote.totalRepayable)} bold />
        <T v="caption" style={{ marginTop: 4, marginBottom: 8 }}>{quote.numberOfInstallments} payments of {naira(quote.installmentAmount + compulsorySavingsPerPayment(frequency))} {everyLabel(frequency)}{restDayNote(frequency) ? ` (${restDayNote(frequency)})` : ''}{compulsorySavingsPerPayment(frequency) > 0 ? `, including ${naira(compulsorySavingsPerPayment(frequency))} savings paid back when the plan ends` : ''} · first payment on the day you receive your bike</T>
      </Card>
      <Card onPress={onSavings} style={{ marginTop: 12, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: sq.type !== 'none' ? c.brandOnSurface : c.line }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
          <PiggyBank size={20} color={c.brandOnSurface} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="bodyMedium">Savings plan (optional)</T>
          <T v="caption">
            {sq.type === 'none'
              ? 'Tap to add Daily, Weekly, Monthly or Custom savings'
              : `${sq.intervalLabel} · ${naira(sq.monthlyContribution)}/mo (+${sq.interestRatePercent}%/mo interest) · tap to change`}
          </T>
        </View>
        <ChevronRight size={18} color={c.ink3} />
      </Card>
      <Group style={{ marginTop: 12 }}>
        <Cell leading={done} title="BVN and NIN" subtitle="Checked" />
        <Cell leading={f.method === 'mono' && !savedBank ? <Landmark size={18} color={c.brandOnSurface} /> : done} title="Bank account" subtitle={bank} right={savedBank ? undefined : editLink(0)} />
        {kyc?.guarantors?.state === 'pending' || kyc?.guarantors?.state === 'verified' ? (
          <Cell leading={done} title="Guarantors" subtitle={kyc.guarantors.state === 'verified' ? 'Both have accepted' : 'Added: we update you when they answer'} right={<Text onPress={addGuarantors} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Edit</Text>} />
        ) : (
          <Cell leading={<Users size={18} color={c.crit} />} title="Guarantors" subtitle={kyc?.guarantors?.state === 'needs_info' ? 'A guarantor declined: add someone else' : 'Add your 2 guarantors before you submit'} right={<Text onPress={addGuarantors} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Add</Text>} />
        )}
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

/** Months and how often to pay, changed on the review (the same choices as on the bike page). */
function PlanChoice({ price, tenure, frequency, savingsRate, onPlan }: { price: number; tenure: number; frequency: number; savingsRate: number; onPlan: (t: number, d: number) => void }) {
  const c = useTheme();
  const frequencies = allowedFrequencies();
  const chip = (on: boolean, title: string, sub: string, onPress: () => void, key: string | number) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }}
      style={{ flexGrow: 1, flexBasis: 90, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 14, alignItems: 'center',
        backgroundColor: on ? c.tint : 'transparent', borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
      <Text style={{ fontFamily: font.semibold, fontSize: 14, color: on ? c.brandOnSurface : c.ink }}>{title}</Text>
      <Text style={{ fontFamily: font.regular, fontSize: 12, marginTop: 2, color: on ? c.brandOnSurface : c.ink2, fontVariant: ['tabular-nums'] }}>{sub}</Text>
    </Pressable>
  );
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink2 }}>How many months</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {BNPL.tenureOptions.map(t => chip(t === tenure, `${t} months`, `${naira(quotePlan(price, t, BNPL.interestRate, savingsRate, frequency).installmentAmount)} ${perLabel(frequency)}`, () => onPlan(t, frequency), t))}
      </View>
      {frequencies.length > 1 ? (
        <>
          <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink2, marginTop: 14 }}>How often you pay</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            {frequencies.map(d => chip(d === frequency, frequencyTitle(d), `${naira(quotePlan(price, tenure, BNPL.interestRate, savingsRate, d).installmentAmount)} ${perLabel(d)}`, () => onPlan(tenure, d), d))}
          </View>
        </>
      ) : null}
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
