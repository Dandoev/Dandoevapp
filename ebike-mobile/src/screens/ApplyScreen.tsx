import React, { useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';
import { Check, ChevronDown, Lock, ShieldCheck, Users } from 'lucide-react-native';
import {
  BikeImage, Button, Card, Cell, Checkbox, Field, Group, Hairline, Note, Pad, Pill, Row, Screen, StepBar, STROKE, T, TopBar,
} from '../components/ui';
import { font, GUTTER, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { captureLocationOnce } from '../lib/location';
import { BNPL, quotePlan } from '../lib/bnpl';
import { naira } from '../lib/format';

const STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun',
  'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];
const EMPLOYMENT = ['Employed (Full-time)', 'Employed (Part-time)', 'Self-employed', 'Business Owner', 'Freelancer', 'Civil Servant', 'Retired'];
const RELATIONSHIPS = ['Parent', 'Sibling', 'Spouse', 'Relative'];

type Guarantor = { fullName: string; phone: string; email: string; relationship: string };
const STEP_TITLES = ['Personal info', 'Financial', 'Guarantors', 'Review & submit'];

/**
 * 3.21–3.23 Loan application. Steps 2–5 of the purchase flow
 * (step 1 is Choose a plan). Submits to POST /api/loans.
 */
export default function ApplyScreen() {
  const nav = useNav();
  const { bike, tenure } = useParams<'Apply'>();
  const quote = quotePlan(Number(bike.price), tenure);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [consent, setConsent] = useState(false);
  const [shareLocation, setShareLocation] = useState(false);

  const [p, setP] = useState({ dateOfBirth: '', address: '', city: '', state: '', employmentStatus: '', employerName: '', monthlyIncome: '' });
  const [f, setF] = useState({ bankName: '', bankAccountNumber: '', bankAccountName: '', bvn: '', ninNumber: '' });
  const [g, setG] = useState<Guarantor[]>([
    { fullName: '', phone: '', email: '', relationship: 'Civil Servant' },
    { fullName: '', phone: '', email: '', relationship: '' },
  ]);

  const income = Number(p.monthlyIncome.replace(/\D/g, ''));

  const validate = (s: number) => {
    const e: Record<string, string> = {};
    if (s === 0) {
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(p.dateOfBirth)) e.dateOfBirth = 'Use DD/MM/YYYY';
      if (p.address.trim().length < 5) e.address = 'Enter your home address';
      if (!p.city.trim()) e.city = 'Enter your city';
      if (!p.state) e.state = 'Choose your state';
      if (!p.employmentStatus) e.employmentStatus = 'Choose one';
      if (!income) e.monthlyIncome = 'Enter your monthly income';
      else if (income < BNPL.minMonthlyIncome) e.monthlyIncome = `The minimum is ${naira(BNPL.minMonthlyIncome)} a month`;
    }
    if (s === 1) {
      if (!f.bankName.trim()) e.bankName = 'Enter your bank';
      if (!/^\d{10}$/.test(f.bankAccountNumber)) e.bankAccountNumber = 'Account numbers are 10 digits';
      if (f.bankAccountName.trim().length < 3) e.bankAccountName = 'Enter the name on the account';
      if (!/^\d{11}$/.test(f.bvn)) e.bvn = 'BVN must be 11 digits';
      if (f.ninNumber && !/^\d{11}$/.test(f.ninNumber)) e.ninNumber = 'NIN must be 11 digits';
    }
    if (s === 2) {
      g.forEach((x, i) => {
        if (x.fullName.trim().length < 2) e[`g${i}name`] = 'Enter their full name';
        if (x.phone.replace(/\D/g, '').length < 10) e[`g${i}phone`] = 'Enter a valid phone number';
        if (!x.relationship) e[`g${i}rel`] = 'Choose a relationship';
      });
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const next = () => { if (validate(step)) setStep(step + 1); };
  const back = () => (step === 0 ? nav.back() : setStep(step - 1));

  const submit = async () => {
    if (!consent) { Alert.alert('Consent needed', 'Please confirm the credit check to submit your application.'); return; }
    setSubmitting(true);
    const [dd, mm, yyyy] = p.dateOfBirth.split('/');
    try {
      // Optional, one-time, only if the applicant ticked the box and allows it.
      const applicationLocation = shareLocation ? await captureLocationOnce() : null;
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
          dateOfBirth: `${yyyy}-${mm}-${dd}`,
          address: p.address.trim(),
          city: p.city.trim(),
          state: p.state,
          employmentStatus: p.employmentStatus,
          employerName: p.employerName.trim() || undefined,
          monthlyIncome: income,
          bvn: f.bvn,
          ninNumber: f.ninNumber || undefined,
          bankName: f.bankName.trim(),
          bankAccountNumber: f.bankAccountNumber,
          bankAccountName: f.bankAccountName.trim(),
          ...(applicationLocation ? { applicationLocation } : {}),
          guarantors: g.map(x => ({ fullName: x.fullName.trim(), phone: x.phone.trim(), relationship: x.relationship, email: x.email.trim() || undefined })),
        },
      });
      nav.reset('Main');
      nav.push('ApplicationStatus', { loanId: res.data?.id });
    } catch (e: any) {
      Alert.alert("Couldn't submit your application", e.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title={STEP_TITLES[step]} onBack={back} onClose={undefined} />}
        footer={step < 3 ? <Button title="Continue" onPress={next} /> : <Button title="Submit application" onPress={submit} loading={submitting} disabled={!consent} />}
      >
        <Pad>
          <StepBar total={5} current={step + 2} />
          {step === 0 ? <Personal p={p} setP={setP} errors={errors} /> : null}
          {step === 1 ? <Financial f={f} setF={setF} errors={errors} /> : null}
          {step === 2 ? <Guarantors g={g} setG={setG} errors={errors} /> : null}
          {step === 3 ? (
            <Review bike={bike} quote={quote} p={p} f={f} g={g} consent={consent} setConsent={setConsent} shareLocation={shareLocation} setShareLocation={setShareLocation} edit={setStep} />
          ) : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Personal({ p, setP, errors }: { p: any; setP: (v: any) => void; errors: Record<string, string> }) {
  const u = (k: string) => (v: string) => setP({ ...p, [k]: v });
  const formatDob = (v: string) => {
    const d = v.replace(/\D/g, '').slice(0, 8);
    return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
  };
  return (
    <View style={{ marginTop: 22 }}>
      <T v="title2" style={{ marginBottom: 18 }}>Tell us about you</T>
      <Field label="Date of birth" value={p.dateOfBirth} onChangeText={v => setP({ ...p, dateOfBirth: formatDob(v) })} placeholder="DD/MM/YYYY" keyboardType="number-pad" error={errors.dateOfBirth} />
      <Field label="Home address" value={p.address} onChangeText={u('address')} placeholder="House number and street" autoComplete="street-address" error={errors.address} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="City" value={p.city} onChangeText={u('city')} error={errors.city} /></View>
        <View style={{ flex: 1 }}><Select label="State" value={p.state} options={STATES} onChange={u('state')} error={errors.state} /></View>
      </View>
      <Label>Employment</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: errors.employmentStatus ? 6 : 14 }}>
        {EMPLOYMENT.map(o => <Pill key={o} label={o} selected={p.employmentStatus === o} onPress={() => setP({ ...p, employmentStatus: o })} />)}
      </View>
      {errors.employmentStatus ? <ErrorText>{errors.employmentStatus}</ErrorText> : null}
      {p.employmentStatus && p.employmentStatus !== 'Retired' ? (
        <Field label={p.employmentStatus.startsWith('Employed') || p.employmentStatus === 'Civil Servant' ? 'Employer' : 'Business or platform'} value={p.employerName} onChangeText={u('employerName')} />
      ) : null}
      <Field label="Monthly income" value={p.monthlyIncome} onChangeText={v => setP({ ...p, monthlyIncome: v.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') })}
        keyboardType="number-pad" prefix={<CurrencyPrefix />} helper={`Minimum ${naira(BNPL.minMonthlyIncome)} a month`} error={errors.monthlyIncome} />
    </View>
  );
}

function Financial({ f, setF, errors }: { f: any; setF: (v: any) => void; errors: Record<string, string> }) {
  const u = (k: string, digits?: number) => (v: string) => setF({ ...f, [k]: digits ? v.replace(/\D/g, '').slice(0, digits) : v });
  return (
    <View style={{ marginTop: 22 }}>
      <T v="title2">Your bank account</T>
      <T v="body" style={{ marginTop: 6, marginBottom: 22 }}>We use it to confirm your income. It must be in your own name.</T>
      <Field label="Bank" value={f.bankName} onChangeText={u('bankName')} placeholder="e.g. Guaranty Trust Bank" error={errors.bankName} />
      <Field label="Account number" value={f.bankAccountNumber} onChangeText={u('bankAccountNumber', 10)} keyboardType="number-pad" placeholder="10 digits" error={errors.bankAccountNumber} />
      <Field label="Account name" value={f.bankAccountName} onChangeText={u('bankAccountName')} placeholder="As it appears on your bank account" autoCapitalize="characters" error={errors.bankAccountName} />
      <T v="headline" style={{ marginTop: 10, marginBottom: 14 }}>Identity</T>
      <Field label="BVN" value={f.bvn} onChangeText={u('bvn', 11)} keyboardType="number-pad" placeholder="11 digits" helper="Dial *565*0# to get your BVN" error={errors.bvn} />
      <Field label="NIN (optional)" value={f.ninNumber} onChangeText={u('ninNumber', 11)} keyboardType="number-pad" placeholder="11 digits" error={errors.ninNumber} />
      <Note icon={Lock}>Your BVN is only used to verify your identity and check your credit history. We can never move money from your bank account.</Note>
    </View>
  );
}

function Guarantors({ g, setG, errors }: { g: Guarantor[]; setG: (v: Guarantor[]) => void; errors: Record<string, string> }) {
  const c = useTheme();
  const u = (i: number, k: keyof Guarantor) => (v: string) => setG(g.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <View style={{ marginTop: 22 }}>
      <T v="title2">Add your guarantors</T>
      <T v="body" style={{ marginTop: 6, marginBottom: 22 }}>People you trust who agree to support your plan if you can’t make payments. They’ll get an SMS to confirm.</T>
      {g.map((x, i) => (
        <Card key={i} style={{ padding: 16, marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <Users size={18} color={c.brandOnSurface} strokeWidth={STROKE} />
            <T v="headline">{i === 0 ? 'Civil servant' : 'Family member'}</T>
          </View>
          <Field label="Full name" value={x.fullName} onChangeText={u(i, 'fullName')} autoComplete="name" error={errors[`g${i}name`]} />
          <Field label="Phone number" value={x.phone} onChangeText={u(i, 'phone')} keyboardType="phone-pad" error={errors[`g${i}phone`]} />
          <Field label="Email (optional)" value={x.email} onChangeText={u(i, 'email')} keyboardType="email-address" autoCapitalize="none" />
          {i === 1 ? (
            <>
              <Label>Relationship</Label>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {RELATIONSHIPS.map(r => <Pill key={r} label={r === 'Relative' ? 'Other relative' : r} selected={x.relationship === r} onPress={() => u(i, 'relationship')(r)} />)}
              </View>
              {errors[`g${i}rel`] ? <ErrorText>{errors[`g${i}rel`]}</ErrorText> : null}
            </>
          ) : null}
        </Card>
      ))}
    </View>
  );
}

function Review({ bike, quote, p, f, g, consent, setConsent, shareLocation, setShareLocation, edit }: any) {
  const c = useTheme();
  const editLink = (s: number) => <Text onPress={() => edit(s)} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Edit</Text>;
  const done = <Check size={18} color={c.pos} strokeWidth={2.2} />;
  return (
    <View style={{ marginTop: 20 }}>
      <Card style={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <BikeImage uri={bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
          <View style={{ flex: 1 }}>
            <T v="headline">{bike.name}</T>
            <T v="caption" tabular>{naira(quote.installmentAmount)} every 2 days · {quote.tenure} months</T>
          </View>
        </View>
        <Hairline style={{ marginTop: 14, marginBottom: 4 }} />
        <Row label="Total repayable" value={naira(quote.totalRepayable)} />
        <Row label="Down payment" value={naira(0)} />
      </Card>
      <Group style={{ marginTop: 12 }}>
        <Cell leading={done} title="Personal info" subtitle={`${p.city}, ${p.state}`} right={editLink(0)} />
        <Cell leading={done} title="Bank account" subtitle={`${f.bankName} ••${f.bankAccountNumber.slice(-3)}`} right={editLink(1)} />
        <Cell leading={done} title="BVN" subtitle={`•••• ••• ${f.bvn.slice(-4)}`} right={editLink(1)} />
        <Cell leading={done} title="Guarantors" subtitle={g.map((x: Guarantor) => x.fullName.split(' ')[0]).join(', ')} right={editLink(2)} />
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
      <Note icon={ShieldCheck} iconColor={c.pos}>We may ask you for an ID document and a selfie after you submit.</Note>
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
function CurrencyPrefix() {
  const c = useTheme();
  return <Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink2 }}>₦</Text>;
}

function Select({ label, value, options, onChange, error }: { label: string; value: string; options: string[]; onChange: (v: string) => void; error?: string }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginBottom: 14 }}>
      <Label>{label}</Label>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${value || 'not chosen'}`}
        style={{ height: 56, borderRadius: 15, backgroundColor: c.surface, borderWidth: error ? 1.5 : 1, borderColor: error ? c.crit : c.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
        <Text style={{ flex: 1, fontFamily: font.regular, fontSize: 16, color: value ? c.ink : c.ink3 }}>{value || 'Choose'}</Text>
        <ChevronDown size={20} color={c.ink3} strokeWidth={STROKE} />
      </Pressable>
      {error ? <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.crit, marginTop: 7 }}>{error}</Text> : null}
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(14,15,42,0.42)' }} onPress={() => setOpen(false)} />
        <View style={{ maxHeight: '65%', backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12 }}>
          <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center', marginBottom: 12 }} />
          <T v="headline" style={{ paddingHorizontal: GUTTER, marginBottom: 6 }}>{label}</T>
          <FlatList
            data={options}
            keyExtractor={o => o}
            contentContainerStyle={{ paddingBottom: 40 }}
            renderItem={({ item }) => (
              <Pressable onPress={() => { onChange(item); setOpen(false); }} style={({ pressed }) => [{ paddingHorizontal: GUTTER, paddingVertical: 14, flexDirection: 'row', alignItems: 'center' }, pressed && { backgroundColor: c.line2 }]}>
                <Text style={{ flex: 1, fontFamily: item === value ? font.semibold : font.regular, fontSize: 16, color: c.ink }}>{item}</Text>
                {item === value ? <Check size={18} color={c.brandOnSurface} strokeWidth={2.2} /> : null}
              </Pressable>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}
