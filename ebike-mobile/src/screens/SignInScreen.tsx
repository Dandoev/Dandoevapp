import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { Button, Field, Pad, Screen, Segmented, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { forgetUser, maskedPhone, RememberedUser, rememberedUser, signIn, SignInMethod } from '../lib/auth';
import { continueSetup } from '../lib/setup';

/**
 * 3.3 Sign in — phone number and password first, email as the alternative.
 * A returning customer sees their saved number and only types the password.
 */
export default function SignInScreen() {
  const c = useTheme();
  const nav = useNav();
  const [saved, setSaved] = useState<RememberedUser | null>(null);
  const [method, setMethod] = useState<SignInMethod>('phone');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    rememberedUser().then(u => {
      if (!u) return;
      setSaved(u);
      setMethod(u.method);
      if (u.method === 'phone') setPhone(u.identifier); else setEmail(u.identifier);
    });
  }, []);

  const identifier = method === 'phone' ? phone : email;

  const submit = async () => {
    if (!identifier.trim() || !password) {
      setError(method === 'phone' ? 'Enter your phone number and password.' : 'Enter your email and password.');
      return;
    }
    setError(null);
    setLoading(true);
    const res = await signIn(method, identifier, password);
    setLoading(false);
    if (!res.ok) { setError(res.error); return; }
    await continueSetup(nav);
  };

  const notYou = async () => {
    await forgetUser();
    setSaved(null);
    setPhone('');
    setEmail('');
    setPassword('');
    setMethod('phone');
    setError(null);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar onBack={nav.canGoBack ? nav.back : undefined} />}
        footer={<Text style={{ textAlign: 'center', fontFamily: font.regular, fontSize: 14, color: c.ink2, paddingBottom: 6 }}>
          New to DandoEV? <Text onPress={() => nav.replace('SignUp')} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Create account</Text>
        </Text>}
      >
        <Pad style={{ paddingTop: 12 }}>
          <T v="title1">{saved?.firstName ? `Welcome back, ${saved.firstName}` : 'Welcome back'}</T>

          {saved ? (
            <>
              <T v="body" style={{ marginTop: 8, marginBottom: 28 }}>
                Signing in as <Text style={{ fontFamily: font.semibold, color: c.ink }}>{saved.method === 'phone' ? maskedPhone(saved.identifier) : saved.identifier}</Text>.{' '}
                <Text onPress={notYou} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Not you?</Text>
              </T>
            </>
          ) : (
            <>
              <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>Sign in to manage your plan and wallet.</T>
              <View style={{ marginBottom: 20 }}>
                <Segmented options={[{ label: 'Phone number', value: 'phone' }, { label: 'Email', value: 'email' }]} value={method} onChange={m => { setMethod(m); setError(null); }} />
              </View>
              {method === 'phone' ? (
                <Field label="Phone number" value={phone} onChangeText={setPhone} placeholder="0803 123 4567" keyboardType="phone-pad"
                  autoComplete="tel" textContentType="telephoneNumber" returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()}
                  prefix={<Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>+234</Text>} />
              ) : (
                <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address"
                  autoCapitalize="none" autoComplete="email" textContentType="emailAddress" returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
              )}
            </>
          )}

          <Field ref={passwordRef} label="Password" value={password} onChangeText={setPassword} placeholder="Your password" secure
            autoComplete="password" textContentType="password" error={error} onSubmitEditing={submit} returnKeyType="go" autoFocus={!!saved} />
          <Pressable onPress={() => nav.push('ForgotPassword')} style={{ alignSelf: 'flex-end' }} hitSlop={8}>
            <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Forgot password?</Text>
          </Pressable>
          <View style={{ marginTop: 28 }}>
            <Button title="Sign in" onPress={submit} loading={loading} />
          </View>
          {method === 'phone' && !saved ? (
            <T v="caption" style={{ marginTop: 14, textAlign: 'center' }}>Phone sign‑in works once your number is verified. You can always use email.</T>
          ) : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
