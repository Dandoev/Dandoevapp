import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { api, ApiError } from '../lib/api';
import { continueSetup } from '../lib/setup';
import { rememberUser, SignInMethod } from '../lib/auth';
import { Button, Checkbox, Field, Note, Pad, SafeBottom, Screen, Segmented, T, TopBar } from '../components/ui';
import { Info } from 'lucide-react-native';
import { CodeBoxes, Keypad } from '../components/inputs';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { clearDrafts, useDraft } from '../lib/resume';

function strength(pw: string): { score: number; label: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (/\d/.test(pw)) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score++;
  return { score, label: ['Too short', 'Weak password', 'Fair password', 'Good password', 'Strong password'][score] };
}

const localPhone = (p: string) => p.replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '');

/**
 * 3.17 Create account — with a phone number (SMS code) or an email (email code).
 * The account is only created once the code is right (POST /api/auth/signup/verify).
 */
export default function SignUpScreen() {
  const c = useTheme();
  const nav = useNav();
  // Kept if the phone closes the app in the background (passwords never are).
  const [method, setMethod] = useDraft<SignInMethod>('signup.method', 'phone');
  const [firstName, setFirstName] = useDraft('signup.firstName', '');
  const [lastName, setLastName] = useDraft('signup.lastName', '');
  const [middleName, setMiddleName] = useDraft('signup.middleName', '');
  const [email, setEmail] = useDraft('signup.email', '');
  const [phone, setPhone] = useDraft('signup.phone', '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useDraft('signup.accepted', false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Code step
  const [stage, setStage] = useState<'form' | 'code'>('form');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const pw = strength(password);
  const meterColor = pw.score >= 3 ? c.pos : pw.score === 2 ? c.warn : c.crit;
  const target = method === 'phone' ? { phone: `0${localPhone(phone)}` } : { email: email.trim().toLowerCase() };

  const startTimer = (seconds: number) => {
    setResendIn(seconds);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setResendIn(s => {
      if (s <= 1 && timer.current) clearInterval(timer.current);
      return Math.max(0, s - 1);
    }), 1000);
  };

  const accountExists = () =>
    Alert.alert('You already have an account', `This ${method === 'phone' ? 'number' : 'email'} is already registered. Sign in instead.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign in', onPress: () => nav.replace('SignIn') },
    ]);

  /** Send (or resend) the code. */
  const sendCode = async (): Promise<boolean> => {
    try {
      const res = await api<{ data: { sentTo: string; resendAfter: number } }>('/api/auth/signup/send-code', {
        method: 'POST', auth: false, body: { channel: method, ...target },
      });
      setSentTo(res.data.sentTo);
      startTimer(res.data.resendAfter);
      return true;
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409) { accountExists(); return false; }
      Alert.alert("Couldn't send the code", e.message);
      return false;
    }
  };

  const handleContinue = async () => {
    const e: Record<string, string> = {};
    if (lastName.trim().length < 2) e.lastName = 'Enter your surname';
    else if (/[^\p{L}\p{M}'’ -]/u.test(lastName)) e.lastName = 'Use letters only';
    if (firstName.trim().length < 2) e.firstName = 'Enter your first name';
    else if (/[^\p{L}\p{M}'’ -]/u.test(firstName)) e.firstName = 'Use letters only';
    if (/[^\p{L}\p{M}'’ -]/u.test(middleName)) e.middleName = 'Use letters only';
    if (method === 'phone' && !/^[789][01]\d{8}$/.test(localPhone(phone))) e.phone = 'Enter your phone number, like 0803 123 4567';
    if (method === 'email' && !/^\S+@\S+\.\S+$/.test(email.trim())) e.email = 'Enter a valid email address';
    if (password.length < 8) e.password = 'Use at least 8 characters';
    else if (confirm !== password) e.confirm = "The passwords don't match";
    setErrors(e);
    if (Object.keys(e).length) return;
    if (!accepted) {
      Alert.alert('Terms & Conditions', 'Please accept the terms and conditions to continue.');
      return;
    }
    setLoading(true);
    const ok = await sendCode();
    setLoading(false);
    if (ok) { setCode(''); setCodeError(null); setStage('code'); }
  };

  const verify = async (value: string) => {
    setLoading(true);
    setCodeError(null);
    try {
      const res = await api<{ session: { access_token: string; refresh_token: string } | null }>('/api/auth/signup/verify', {
        method: 'POST', auth: false,
        body: { channel: method, ...target, code: value, firstName: firstName.trim(), lastName: lastName.trim(), middleName: middleName.trim(), password },
      });
      clearDrafts('signup');
      await rememberUser({
        method,
        identifier: method === 'phone' ? target.phone! : target.email!,
        firstName: firstName.trim() || null,
      });
      if (res.session) {
        const { error } = await supabase.auth.setSession(res.session);
        if (!error) { await continueSetup(nav); return; }
      }
      Alert.alert('Account created', 'Your account is ready. Please sign in.', [{ text: 'OK', onPress: () => nav.replace('SignIn') }]);
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409) { accountExists(); return; }
      setCodeError(e.message);
      setCode('');
    } finally {
      setLoading(false);
    }
  };

  const onKey = (d: string) => {
    if (loading || code.length >= 6) return;
    const next = code + d;
    setCode(next);
    setCodeError(null);
    if (next.length === 6) verify(next);
  };

  if (stage === 'code') {
    return (
      <Screen scroll={false} topBar={<TopBar onBack={() => setStage('form')} />}>
        <Pad style={{ paddingTop: 8 }}>
          <T v="title1">Enter the code</T>
          <T v="body" style={{ marginTop: 8 }}>
            We sent a 6‑digit code {method === 'phone' ? 'by SMS' : 'by email'} to{' '}
            <Text style={{ fontFamily: font.semibold, color: c.ink }}>{sentTo}</Text>
          </T>
          {method === 'email' ? <T v="caption" style={{ marginTop: 6 }}>Can't see it? Check your spam or junk folder.</T> : null}
          <View style={{ marginTop: 28 }}><CodeBoxes value={code} error={!!codeError} /></View>
          <View style={{ minHeight: 44, marginTop: 14 }}>
            {loading ? <ActivityIndicator color={c.brandOnSurface} style={{ alignSelf: 'flex-start' }} />
              : codeError ? <T v="caption" color={c.crit}>{codeError}</T> : null}
          </View>
          <T v="caption">
            Didn't get it?{' '}
            {resendIn > 0
              ? <Text style={{ fontVariant: ['tabular-nums'] }}>Resend in {Math.floor(resendIn / 60)}:{String(resendIn % 60).padStart(2, '0')}</Text>
              : <Text onPress={() => { setCode(''); setCodeError(null); sendCode(); }} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Resend code</Text>}
            {'  ·  '}
            <Text onPress={() => setStage('form')} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>
              Change {method === 'phone' ? 'number' : 'email'}
            </Text>
          </T>
        </Pad>
        <View style={{ flex: 1 }} />
        <SafeBottom min={18}>
          <Keypad onKey={onKey} onDelete={() => { setCode(v => v.slice(0, -1)); setCodeError(null); }} />
        </SafeBottom>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar onBack={nav.back} />}
        footer={<>
          <Button title="Continue" onPress={handleContinue} loading={loading} />
          <Text style={{ textAlign: 'center', fontFamily: font.regular, fontSize: 14, color: c.ink2, marginTop: 10 }}>
            Already have an account? <Text onPress={() => nav.replace('SignIn')} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Sign in</Text>
          </Text>
        </>}
      >
        <Pad>
          <T v="title1">Create your account</T>
          <T v="body" style={{ marginTop: 6, marginBottom: 18 }}>It takes about a minute. We'll send you a code to check it's you.</T>
          <View style={{ marginBottom: 18 }}>
            <Segmented
              options={[{ label: 'Phone number', value: 'phone' }, { label: 'Email', value: 'email' }]}
              value={method}
              onChange={m => { setMethod(m); setErrors({}); }}
            />
          </View>
          <Field label="Surname" value={lastName} onChangeText={setLastName} autoComplete="family-name" textContentType="familyName" maxLength={60} error={errors.lastName} />
          <Field label="First name" value={firstName} onChangeText={setFirstName} autoComplete="given-name" textContentType="givenName" maxLength={60} error={errors.firstName} />
          <Field label="Middle name (optional)" value={middleName} onChangeText={setMiddleName} autoComplete="name-middle" textContentType="middleName" maxLength={60} error={errors.middleName}
            helper="If your NIN has a middle name, please add it." />
          <Note icon={Info}>Type your names exactly as they are on your NIN slip, with the surname in the surname box. If they don't match, your identity check will fail and you'll be asked to fix it.</Note>
          {method === 'phone' ? (
            <Field label="Phone number" value={phone} onChangeText={setPhone} placeholder="803 000 0000" keyboardType="phone-pad" autoComplete="tel"
              textContentType="telephoneNumber" error={errors.phone} helper="We'll send a code to this number by SMS."
              prefix={<Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>+234</Text>} />
          ) : (
            <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address"
              autoCapitalize="none" autoComplete="email" textContentType="emailAddress" error={errors.email} helper="We'll send a code to this email." />
          )}
          <Field label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secure autoComplete="new-password" error={errors.password} />
          {password ? (
            <View style={{ marginTop: -6, marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {[0, 1, 2, 3].map(i => <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < pw.score ? meterColor : c.line }} />)}
              </View>
              <Text style={{ fontFamily: font.medium, fontSize: 12, color: meterColor, marginTop: 6 }}>{pw.label}</Text>
            </View>
          ) : null}
          <Field label="Confirm password" value={confirm} onChangeText={t => { setConfirm(t); if (errors.confirm) setErrors({ ...errors, confirm: '' }); }}
            placeholder="Type it again" secure autoCapitalize="none" autoComplete="new-password" textContentType="newPassword"
            error={errors.confirm || (confirm.length >= password.length && confirm && confirm !== password ? "The passwords don't match" : undefined)} />
          <Checkbox checked={accepted} onChange={setAccepted}>
            <Text style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: c.ink2 }}>
              I agree to the <Text onPress={() => nav.push('Terms')} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Terms &amp; Conditions</Text> and Privacy Policy.
            </Text>
          </Checkbox>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
