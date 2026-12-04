import React, { useEffect, useRef, useState } from 'react';
import { useDraft } from '../lib/resume';
import { Alert, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { KeyRound, MailCheck } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import { rememberUser, SignInMethod } from '../lib/auth';
import { continueSetup } from '../lib/setup';
import { Button, Field, IconTile, Pad, Screen, Segmented, StatusHeader, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { RESET_REDIRECT } from '../lib/deepLinks';

/**
 * 3.19 Reset password.
 *   Phone: a 6-digit SMS code, then the new password here (for accounts made with a phone number).
 *   Email: a link by email; the new password is set from that link.
 */
export default function ForgotPasswordScreen() {
  const c = useTheme();
  const nav = useNav();
  const [method, setMethod] = useState<SignInMethod>('phone');
  const [email, setEmail] = useDraft('forgotPassword.email', '');
  const [phone, setPhone] = useDraft('forgotPassword.phone', '');
  const [stage, setStage] = useState<'start' | 'code' | 'sent'>('start');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const startTimer = (seconds: number) => {
    setResendIn(seconds);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setResendIn(s => {
      if (s <= 1 && timer.current) clearInterval(timer.current);
      return Math.max(0, s - 1);
    }), 1000);
  };

  const sendEmail = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter the email you signed up with'); return; }
    setError(null);
    setLoading(true);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: RESET_REDIRECT });
    setLoading(false);
    if (e) setError(e.message);
    else setStage('sent');
  };

  const sendSms = async () => {
    const local = phone.replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '');
    if (!/^[789][01]\d{8}$/.test(local)) { setError('Enter your phone number, like 0803 123 4567'); return; }
    setError(null);
    setLoading(true);
    try {
      const r = await api<{ data: { sentTo: string; resendAfter: number } }>('/api/auth/password-reset/send-code', { method: 'POST', auth: false, body: { phone: `0${local}` } });
      setSentTo(r.data.sentTo);
      startTimer(r.data.resendAfter);
      setStage('code');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    if (!/^\d{6}$/.test(code)) { setError('Type the 6-digit code from the SMS'); return; }
    if (password.length < 8) { setError('Use at least 8 characters for your new password'); return; }
    if (confirm !== password) { setError("The passwords don't match"); return; }
    setError(null);
    setLoading(true);
    try {
      const r = await api<{ session: { access_token: string; refresh_token: string } | null }>('/api/auth/password-reset/verify', {
        method: 'POST', auth: false, body: { phone, code, password },
      });
      await rememberUser({ method: 'phone', identifier: phone.trim(), firstName: null });
      if (r.session && !(await supabase.auth.setSession(r.session)).error) { await continueSetup(nav); return; }
      Alert.alert('Password changed', 'Sign in with your new password.', [{ text: 'OK', onPress: () => nav.replace('SignIn') }]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  if (stage === 'sent') {
    return (
      <Screen topBar={<TopBar onClose={nav.back} />} footer={<Button title="Back to sign in" onPress={nav.back} />}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={MailCheck} tone="pos" title="Check your email">
            {`If ${email.trim()} has a DandoEV account, you'll get a link to set a new password. It expires in 1 hour.`}
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'code') {
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen topBar={<TopBar onBack={() => { setStage('start'); setError(null); }} />} footer={<Button title="Save new password" onPress={reset} loading={loading} />}>
          <Pad style={{ paddingTop: 8 }}>
            <T v="title1">Set a new password</T>
            <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>
              If this number has an account, we sent a 6‑digit code to <Text style={{ fontFamily: font.semibold, color: c.ink }}>{sentTo}</Text>.
            </T>
            <Field label="Code from the SMS" value={code} onChangeText={v => { setCode(v.replace(/\D/g, '').slice(0, 6)); setError(null); }}
              keyboardType="number-pad" placeholder="6 numbers" textContentType="oneTimeCode" autoComplete="sms-otp" />
            <Field label="New password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secure autoComplete="new-password" />
            <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} placeholder="Type it again" secure autoComplete="new-password" />
            {error ? <T v="caption" color={c.crit}>{error}</T> : null}
            <T v="caption" style={{ marginTop: 12 }}>
              Didn't get it?{' '}
              {resendIn > 0
                ? <Text style={{ fontVariant: ['tabular-nums'] }}>Resend in {Math.floor(resendIn / 60)}:{String(resendIn % 60).padStart(2, '0')}</Text>
                : <Text onPress={sendSms} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Resend code</Text>}
            </T>
          </Pad>
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar onClose={nav.back} />}
        footer={<Button title={method === 'phone' ? 'Send code' : 'Send reset link'} onPress={method === 'phone' ? sendSms : sendEmail} loading={loading} />}>
        <Pad style={{ paddingTop: 8 }}>
          <IconTile icon={KeyRound} size={52} />
          <T v="title1" style={{ marginTop: 20 }}>Reset your password</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>
            {method === 'phone' ? "We'll text you a code. Then you choose a new password." : "We'll email you a link to set a new one."}
          </T>
          <View style={{ marginBottom: 18 }}>
            <Segmented options={[{ label: 'Phone number', value: 'phone' }, { label: 'Email', value: 'email' }]} value={method}
              onChange={m => { setMethod(m); setError(null); }} />
          </View>
          {method === 'phone' ? (
            <Field label="Phone number" value={phone} onChangeText={setPhone} placeholder="0803 123 4567" keyboardType="phone-pad" autoComplete="tel" error={error} onSubmitEditing={sendSms} />
          ) : (
            <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={error} onSubmitEditing={sendEmail} />
          )}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
