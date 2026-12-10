import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { MessageSquare } from 'lucide-react-native';
import { Banner, Button, Note, Pad, Screen, StepBar, T, TopBar } from '../components/ui';
import { markReadyForReview } from '../lib/applyFlow';

import { GuarantorForm, emptyGuarantors, guarantorPayload, validateGuarantors, GUARANTOR_KINDS, type GuarantorDraft } from '../components/GuarantorForm';
import { GuarantorLinks } from '../components/GuarantorLinks';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';
import type { Me } from '../lib/types';

type Saved = {
  id: string; fullName: string; phone: string | null; email: string | null; relationship: string | null;
  kind: 'family_friend' | 'professional'; jobType: string | null; status: 'invited' | 'registered' | 'accepted' | 'declined';
};

/**
 * Guarantors, the last step of the application (after the bank and the plan): two people,
 * one family member or friend and one working person. Added once: they get a text with a link to fill in their own details, photo, NIN and
 * documents, and are reused for every application, so nobody has to do it again.
 */
export default function KycGuarantorsScreen() {
  const nav = useNav();
  const params = useParams<'KycGuarantors'>();
  const bike = params?.bike;
  const inApply = !!params?.apply && !!bike;
  const title = inApply ? 'Guarantors' : 'KYC · Guarantors';
  const dots = inApply ? <StepBar total={4} current={3} /> : null;
  const carryOn = () => {
    if (inApply && bike) { markReadyForReview(bike.id); nav.back(); } // back to the application's review
    else advanceKyc(nav.replace, bike);
  };
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [g, setG] = useState<GuarantorDraft[]>(emptyGuarantors());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [ownPhone, setOwnPhone] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const fill = (rows: Saved[]) => {
    setSaved(rows);
    setG(GUARANTOR_KINDS.map((k, i) => {
      const r = rows.find(x => x.kind === k.kind);
      return r && r.status !== 'declined'
        ? { fullName: r.fullName, phone: r.phone ?? '', email: r.email ?? '', relationship: r.relationship ?? '', ...(i === 1 ? { jobType: r.jobType ?? '' } : {}) }
        : emptyGuarantors()[i];
    }));
    // Nothing yet, or someone declined: show the form.
    setEditing(rows.filter(r => r.status !== 'declined').length < 2);
  };

  useEffect(() => {
    Promise.all([
      api<{ data: { guarantors: Saved[] } }>('/api/kyc/guarantors').then(r => r.data.guarantors),
      api<{ user: Me }>('/api/auth/me').then(r => r.user.phone ?? null).catch(() => null),
    ])
      .then(([rows, phone]) => { setOwnPhone(phone); fill(rows); })
      .catch(() => setEditing(true))
      .finally(() => setLoading(false));
  }, []);

  const locked = GUARANTOR_KINDS.map(k => saved.some(r => r.kind === k.kind && r.status === 'accepted'));

  const save = async () => {
    const e = validateGuarantors(g, ownPhone);
    // Accepted guarantors are kept as they are.
    locked.forEach((l, i) => { if (l) Object.keys(e).filter(k => k.startsWith(`g${i}`)).forEach(k => delete e[k]); });
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await api<{ message?: string; data: { guarantors: Saved[] } }>('/api/kyc/guarantors', {
        method: 'POST',
        body: { action: 'save', guarantors: guarantorPayload(g), ...(bike ? { bikeName: bike.name } : {}) },
      });
      fill(res.data.guarantors);
      setEditing(false);
      setRefreshKey(k => k + 1);
      if (res.message) setMessage(res.message);
    } catch (err: any) {
      Alert.alert("Couldn't save your guarantors", err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <Screen scroll={false} topBar={<TopBar title={title} onBack={nav.back} />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View></Screen>;
  }

  if (!editing) {
    return (
      <Screen
        topBar={<TopBar title={title} onBack={nav.back} />}
        footer={
          <>
            <Button title={inApply ? 'Continue to review' : 'Continue'} onPress={carryOn} />
            <Button variant="text" title="Change a guarantor" onPress={() => setEditing(true)} />
          </>
        }
      >
        <Pad>
          {dots}
          <T v="title1">Your guarantors</T>
          <T v="body" style={{ marginTop: 8 }}>
            You can carry on now. We let you know when both guarantors have filled in their form. You won't need to add them again for your next bike.
          </T>
          {message ? <View style={{ marginTop: 14 }}><Banner tone="info">{message}</Banner></View> : null}
          <GuarantorLinks kyc refreshKey={refreshKey} />
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title={title} onBack={() => (saved.length >= 2 && !saved.some(r => r.status === 'declined') ? setEditing(false) : nav.back())} />}
        footer={<Button icon={MessageSquare} title="Save and text my guarantors" loading={busy} onPress={save} />}
      >
        <Pad>
          {dots}
          <T v="title1">Add 2 guarantors</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 18 }}>
            People who will support your plan if you can't pay. We text each one a link to add their photo, NIN, address and work details from their own phone.
          </T>
          {saved.some(r => r.status === 'declined') ? (
            <View style={{ marginBottom: 14 }}><Banner tone="warn">A guarantor declined. Please add someone else.</Banner></View>
          ) : null}
          <GuarantorForm g={g} setG={setG} errors={errors} locked={locked} />
          <Note icon={MessageSquare}>They get a text from DandoEV with their link. You can also share it yourself on WhatsApp after saving.</Note>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
