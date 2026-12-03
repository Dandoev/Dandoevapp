import React, { useState } from 'react';
import { useDraft } from '../lib/resume';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { KeyRound, MailCheck } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { Button, Field, IconTile, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { useNav } from '../navigation';
import { RESET_REDIRECT } from '../lib/deepLinks';

/** 3.19 Reset password — sends the reset link. The new password is set from that link. */
export default function ForgotPasswordScreen() {
  const nav = useNav();
  const [email, setEmail] = useDraft('forgotPassword.email', '');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter the email you signed up with'); return; }
    setError(null);
    setLoading(true);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: RESET_REDIRECT });
    setLoading(false);
    if (e) setError(e.message);
    else setSent(true);
  };

  if (sent) {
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

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar onClose={nav.back} />} footer={<Button title="Send reset link" onPress={send} loading={loading} />}>
        <Pad style={{ paddingTop: 8 }}>
          <IconTile icon={KeyRound} size={52} />
          <T v="title1" style={{ marginTop: 20 }}>Reset your password</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 26 }}>We'll email you a link to set a new one. You'll be signed out of other devices.</T>
          <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={error} onSubmitEditing={send} />
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
