import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { CircleCheck, LockKeyhole } from 'lucide-react-native';
import { Button, Field, IconTile, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { Rule } from '../components/inputs';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { supabase } from '../lib/supabase';
import { continueSetup } from '../lib/setup';

/**
 * 3.19 Set a new password — reached from the reset link in the email.
 * The rules tick off live, so the customer never submits a password that will be rejected.
 */
export default function SetNewPasswordScreen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'SetNewPassword'>();
  const [email, setEmail] = useState(params?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!email) supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''));
  }, [email]);

  const rules = {
    length: password.length >= 8,
    number: /\d/.test(password),
    match: password.length > 0 && password === confirm,
  };
  const valid = rules.length && rules.number && rules.match;

  const save = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.updateUser({ password });
    if (e) { setBusy(false); setError(e.message); return; }
    // The reset link already proves who this is; end every other session.
    await supabase.auth.signOut({ scope: 'others' }).catch(() => null);
    setBusy(false);
    setDone(true);
  };

  if (done) {
    return (
      <Screen footer={<Button title="Continue" onPress={() => continueSetup(nav)} />}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Password updated" align="center">
            You're signed in on this phone. Any other devices have been signed out.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar onClose={async () => { await supabase.auth.signOut(); }} />}
        footer={<Button title="Update password" onPress={save} loading={busy} disabled={!valid} />}
      >
        <Pad style={{ paddingTop: 8 }}>
          <IconTile icon={LockKeyhole} size={52} />
          <T v="title1" style={{ marginTop: 20 }}>Set a new password</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 24 }}>
            {email ? <>For <Text style={{ fontFamily: font.semibold, color: c.ink }}>{email}</Text>. </> : null}
            You'll be signed out of other devices.
          </T>
          <Field label="New password" value={password} onChangeText={setPassword} secure autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" />
          <Field label="Confirm password" value={confirm} onChangeText={setConfirm} secure autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" error={error} onSubmitEditing={save} />
          <View style={{ marginTop: 4 }}>
            <Rule ok={rules.length}>At least 8 characters</Rule>
            <Rule ok={rules.number}>Includes a number</Rule>
            <Rule ok={rules.match}>Passwords match</Rule>
          </View>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
