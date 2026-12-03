import React, { useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, Platform, RefreshControl, View } from 'react-native';
import { Camera, CreditCard, FileText, Fingerprint, Home, Lock, Smartphone, User } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { Cell, Chip, ErrorState, Group, Note, Pad, ProgressBar, Screen, Skeleton, T, TopBar, Tone } from '../components/ui';
import { useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear } from '../lib/format';
import type { DocumentType, KycOverview } from '../lib/types';

type ItemState = { label: string; tone: Tone };
const DONE: ItemState = { label: 'Verified', tone: 'pos' };
const REVIEW: ItemState = { label: 'In review', tone: 'warn' };
const REJECTED: ItemState = { label: 'Try again', tone: 'crit' };
const TODO: ItemState = { label: 'To do', tone: 'neu' };

const ID_TYPES: { type: DocumentType; label: string }[] = [
  { type: 'national_id', label: 'National ID (NIN slip or card)' },
  { type: 'drivers_license', label: "Driver's licence" },
  { type: 'passport', label: 'International passport' },
];

/**
 * 3.13 Verify identity — a checklist rather than a long form. Each item shows
 * its own status, and documents can be added in any order.
 */
export default function VerifyIdentityScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: KycOverview }>('/api/kyc/documents').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const [uploading, setUploading] = useState<DocumentType | 'id' | null>(null);
  const k = q.data;

  const doc = (types: DocumentType[]) => k?.documents.find(d => types.includes(d.type)) ?? null;
  const docState = (types: DocumentType[]): ItemState => {
    const d = doc(types);
    return !d ? TODO : d.status === 'verified' ? DONE : d.status === 'rejected' ? REJECTED : REVIEW;
  };
  const docSub = (types: DocumentType[], fallback: string) => {
    const d = doc(types);
    if (!d) return fallback;
    if (d.status === 'rejected') return "We couldn't read it. Please upload it again.";
    return d.status === 'verified' && d.verifiedAt ? `Verified ${dayMonthYear(d.verifiedAt)}` : `Uploaded ${dayMonthYear(d.uploadedAt)}`;
  };

  const ID = ID_TYPES.map(t => t.type);
  const items: { state: ItemState }[] = k ? [
    { state: k.profileComplete ? DONE : TODO },
    { state: k.phoneVerified ? DONE : TODO },
    { state: k.bvnVerified ? DONE : TODO },
    { state: docState(ID) },
    { state: docState(['selfie']) },
    { state: docState(['utility_bill']) },
  ] : [];
  const complete = items.filter(i => i.state === DONE || i.state === REVIEW).length;

  const upload = async (type: DocumentType, source: 'camera' | 'library') => {
    const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(source === 'camera' ? 'Camera access needed' : 'Photo access needed', 'Allow access in your phone’s settings to add this document.');
      return;
    }
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      quality: 0.5,
      base64: true,
      allowsEditing: type !== 'selfie',
      cameraType: type === 'selfie' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
    };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const asset = res.canceled ? null : res.assets[0];
    if (!asset?.base64) return;

    setUploading(ID.includes(type) ? 'id' : type);
    try {
      await api('/api/kyc/upload-base64', { method: 'POST', body: { base64: asset.base64, type } });
      await q.reload();
    } catch (e: any) {
      Alert.alert("Couldn't upload", e.message);
    } finally {
      setUploading(null);
    }
  };

  const choose = (options: { label: string; run: () => void }[], title: string) => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title, options: [...options.map(o => o.label), 'Cancel'], cancelButtonIndex: options.length },
        i => { if (i < options.length) options[i].run(); },
      );
    } else {
      Alert.alert(title, undefined, [...options.map(o => ({ text: o.label, onPress: o.run })), { text: 'Cancel', style: 'cancel' as const }]);
    }
  };

  const addDocument = (type: DocumentType, title: string) => choose([
    { label: 'Take a photo', run: () => upload(type, 'camera') },
    { label: 'Choose from photos', run: () => upload(type, 'library') },
  ], title);

  const addId = () => choose(ID_TYPES.map(t => ({ label: t.label, run: () => addDocument(t.type, t.label) })), 'Which ID do you have?');

  const right = (state: ItemState, busy?: boolean) => busy ? <ActivityIndicator color={c.brandOnSurface} /> : <Chip tone={state.tone} label={state.label} />;

  return (
    <Screen topBar={<TopBar onBack={nav.back} />} refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}>
      <Pad>
        <T v="title1">Verify your identity</T>
        <T v="body" style={{ marginTop: 8 }}>We need a few details to approve your plan. This usually takes about 5 minutes.</T>

        {q.loading && !k ? (
          <View style={{ marginTop: 24, gap: 10 }}>{[0, 1, 2, 3].map(i => <Skeleton key={i} w="100%" h={62} r={14} />)}</View>
        ) : !k ? (
          <View style={{ marginTop: 20 }}><ErrorState title="Couldn't load your checklist" message={q.error?.message ?? ''} onRetry={q.refresh} /></View>
        ) : (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 24, marginBottom: 8 }}>
              <T v="callout">{`${complete} of ${items.length} complete`}</T>
              <T v="callout" tabular color={c.ink2}>{`${Math.round((complete / items.length) * 100)}%`}</T>
            </View>
            <ProgressBar value={(complete / items.length) * 100} />

            <Group style={{ marginTop: 20 }}>
              <Cell icon={User} tone="neu" title="Personal details" subtitle="Name, address, income"
                right={right(k.profileComplete ? DONE : TODO)} />
              <Cell icon={Smartphone} tone="neu" title="Phone number" subtitle={k.phone ? k.phone.replace(/^(\+234\d{3})\d{3}(\d{4})$/, '$1 ••• $2') : 'Verify by text message'}
                right={right(k.phoneVerified ? DONE : TODO)} chevron={!k.phoneVerified} onPress={k.phoneVerified ? undefined : () => nav.push('VerifyPhone')} />
              <Cell icon={Fingerprint} tone="neu" title="BVN" subtitle={k.bvnVerified ? 'Matched to your bank record' : 'Confirm with a code from your bank'}
                right={right(k.bvnVerified ? DONE : TODO)} chevron={!k.bvnVerified} onPress={k.bvnVerified ? undefined : () => nav.push('VerifyBvn')} />
              <Cell icon={CreditCard} tone="neu" title="Government ID" subtitle={docSub(ID, 'NIN, driver’s licence or passport')}
                right={right(docState(ID), uploading === 'id')} chevron={docState(ID) !== DONE} onPress={docState(ID) === DONE ? undefined : addId} />
              <Cell icon={Camera} tone="neu" title="Selfie" subtitle={docSub(['selfie'], 'A clear photo of your face')}
                right={right(docState(['selfie']), uploading === 'selfie')} chevron={docState(['selfie']) !== DONE}
                onPress={docState(['selfie']) === DONE ? undefined : () => upload('selfie', 'camera')} />
              <Cell icon={Home} tone="neu" title="Proof of address" subtitle={docSub(['utility_bill'], 'Utility bill from the last 3 months')}
                right={right(docState(['utility_bill']), uploading === 'utility_bill')} chevron={docState(['utility_bill']) !== DONE}
                onPress={docState(['utility_bill']) === DONE ? undefined : () => addDocument('utility_bill', 'Proof of address')} />
            </Group>

            {!k.profileComplete ? (
              <Note icon={FileText}>Your personal details are filled in when you apply for a plan.</Note>
            ) : null}
            <Note icon={Lock}>Your documents are encrypted and only used to assess your application.</Note>
          </>
        )}
      </Pad>
    </Screen>
  );
}
