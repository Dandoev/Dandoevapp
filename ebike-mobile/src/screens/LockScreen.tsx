import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { Fingerprint, ScanFace, ScanEye } from 'lucide-react-native';
import { Button, Field, Pad, Screen, T } from '../components/ui';
import { font, useTheme } from '../theme';
import { authenticate, biometrics, Biometrics, isBiometricLockOn } from '../lib/security';
import { maskedPhone, RememberedUser, rememberedUser, signIn } from '../lib/auth';
import { supabase } from '../lib/supabase';

/**
 * "Welcome back" — shown when the app is opened (and after a while in the
 * background) while signed in. The customer's number is already saved, so
 * they unlock with their password, or with fingerprint / Face ID if they've
 * turned it on. The prompt opens by itself; the password is always there as
 * the fallback.
 */
export default function LockScreen({ onUnlock, onSwitchAccount }: { onUnlock: () => void; onSwitchAccount: () => void }) {
  const c = useTheme();
  const [user, setUser] = useState<RememberedUser | null>(null);
  const [bio, setBio] = useState<Biometrics | null>(null);
  const [bioOn, setBioOn] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlers = useRef({ onUnlock });
  handlers.current = { onUnlock };

  const promptBiometric = useCallback(async (b: Biometrics) => {
    setError(null);
    const ok = await authenticate(`Unlock DandoEV with ${b.label}`).catch(() => false);
    if (ok) handlers.current.onUnlock();
  }, []);

  useEffect(() => {
    (async () => {
      let saved = await rememberedUser();
      if (!saved) {
        // Signed in before this version saved the account: fall back to the session's email.
        const { data } = await supabase.auth.getUser();
        if (data.user?.email) saved = { method: 'email', identifier: data.user.email, firstName: (data.user.user_metadata?.firstName as string) ?? null };
      }
      setUser(saved);
      const [b, on] = await Promise.all([biometrics(), isBiometricLockOn()]);
      setBio(b);
      setBioOn(on && b.available);
      if (on && b.available) promptBiometric(b); // prompt once, straight away
    })();
  }, [promptBiometric]);

  const unlockWithPassword = async () => {
    if (!user || !password) { setError('Enter your password.'); return; }
    setBusy(true);
    setError(null);
    const res = await signIn(user.method, user.identifier, password);
    setBusy(false);
    if (res.ok) handlers.current.onUnlock();
    else setError(res.error);
  };

  const Icon = bio?.kind === 'faceId' || bio?.kind === 'face' ? ScanFace : bio?.kind === 'iris' ? ScanEye : Fingerprint;
  const who = user ? (user.method === 'phone' ? maskedPhone(user.identifier) : user.identifier) : '';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        footer={<Text style={{ textAlign: 'center', fontFamily: font.regular, fontSize: 14, color: c.ink2, paddingBottom: 6 }}>
          Not you? <Text onPress={onSwitchAccount} style={{ color: c.brandOnSurface, fontFamily: font.semibold }}>Sign in with another account</Text>
        </Text>}
      >
        <Pad style={{ alignItems: 'center', paddingTop: Platform.OS === 'android' ? 72 : 96 }}>
          <View style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line2, alignItems: 'center', justifyContent: 'center' }}>
            <Image source={require('../../assets/logo-mark.png')} style={{ width: 42, height: 42 }} resizeMode="contain" />
          </View>
          <T v="title1" style={{ marginTop: 22, textAlign: 'center' }}>{user?.firstName ? `Welcome back, ${user.firstName}` : 'Welcome back'}</T>
          {who ? <T v="body" style={{ marginTop: 6, textAlign: 'center' }} tabular>{who}</T> : null}
        </Pad>

        <Pad style={{ marginTop: 34 }}>
          <Field label="Password" value={password} onChangeText={t => { setPassword(t); setError(null); }} placeholder="Your password" secure
            autoComplete="password" textContentType="password" error={error} onSubmitEditing={unlockWithPassword} returnKeyType="go" />
          <Button title="Unlock" onPress={unlockWithPassword} loading={busy} disabled={!password} style={{ marginTop: 6 }} />

          {bioOn && bio ? (
            <Pressable onPress={() => promptBiometric(bio)} accessibilityRole="button" accessibilityLabel={`Unlock with ${bio.label}`}
              style={({ pressed }) => ({ alignItems: 'center', marginTop: 30, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon size={32} color={c.brandOnSurface} strokeWidth={1.5} />
              </View>
              <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface, marginTop: 10 }}>{`Use ${bio.title}`}</Text>
            </Pressable>
          ) : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
