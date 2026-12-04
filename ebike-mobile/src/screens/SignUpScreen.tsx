import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { continueSetup } from '../lib/setup';
import { rememberUser } from '../lib/auth';
import { Button, Checkbox, Field, Pad, Screen, T, TopBar } from '../components/ui';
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

/** 3.17 Create account */
export default function SignUpScreen() {
  const c = useTheme();
  const nav = useNav();
  // Kept if the phone closes the app in the background (passwords never are).
  const [firstName, setFirstName] = useDraft('signup.firstName', '');
  const [lastName, setLastName] = useDraft('signup.lastName', '');
  const [email, setEmail] = useDraft('signup.email', '');
  const [phone, setPhone] = useDraft('signup.phone', '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useDraft('signup.accepted', false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const pw = strength(password);
  const meterColor = pw.score >= 3 ? c.pos : pw.score === 2 ? c.warn : c.crit;

  const handleSignUp = async () => {
    const e: Record<string, string> = {};
    if (firstName.trim().length < 2) e.firstName = 'Enter your first name';
    if (lastName.trim().length < 2) e.lastName = 'Enter your last name';
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = 'Enter a valid email address';
    if (password.length < 8) e.password = 'Use at least 8 characters';
    else if (confirm !== password) e.confirm = "The passwords don't match";
    setErrors(e);
    if (Object.keys(e).length) return;
    if (!accepted) {
      Alert.alert('Terms & Conditions', 'Please accept the terms and conditions to continue.');
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            phone: phone.trim() ? `+234${phone.replace(/\D/g, '').replace(/^0/, '')}` : undefined,
          },
        },
      });
      if (error) {
        Alert.alert("Couldn't create your account", error.message);
        return;
      }
      clearDrafts('signup');
      // Remember the account on this phone; it switches to the phone number once that's verified.
      await rememberUser({ method: 'email', identifier: email.trim().toLowerCase(), firstName: firstName.trim() || null });
      if (data.session) {
        await continueSetup(nav);
      } else {
        Alert.alert('Check your email', 'We sent you a link to confirm your email address. Open it, then sign in.', [
          { text: 'OK', onPress: () => nav.replace('SignIn') },
        ]);
      }
    } catch {
      Alert.alert('Connection problem', "We couldn't reach DandoEV. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar onBack={nav.back} />}
        footer={<>
          <Button title="Create account" onPress={handleSignUp} loading={loading} />
          <Text style={{ textAlign: 'center', fontFamily: font.regular, fontSize: 14, color: c.ink2, marginTop: 10 }}>
            Already have an account? <Text onPress={() => nav.replace('SignIn')} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Sign in</Text>
          </Text>
        </>}
      >
        <Pad>
          <T v="title1">Create your account</T>
          <T v="body" style={{ marginTop: 6, marginBottom: 22 }}>It takes about a minute.</T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Field label="First name" value={firstName} onChangeText={setFirstName} autoComplete="given-name" error={errors.firstName} /></View>
            <View style={{ flex: 1 }}><Field label="Last name" value={lastName} onChangeText={setLastName} autoComplete="family-name" error={errors.lastName} /></View>
          </View>
          <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={errors.email} />
          <Field label="Phone number" value={phone} onChangeText={setPhone} placeholder="803 000 0000" keyboardType="phone-pad" autoComplete="tel"
            prefix={<Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>+234</Text>} />
          <Field label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secure autoComplete="new-password" error={errors.password} style={{}} />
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
