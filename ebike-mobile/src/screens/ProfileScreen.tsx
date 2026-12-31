import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, Switch, View } from 'react-native';
import {
  ArrowLeftRight, ArrowUpRight, Bell, Headset, Camera, BellRing, FileText, Fingerprint, History, IdCard, KeyRound, LogOut, MapPin, Plus, ReceiptText, ScanFace, Smartphone, Trash2, Truck, User, UserPen,
} from 'lucide-react-native';
import { Avatar, Card, Cell, Chip, Group, LargeTitle, Pad, SafeTop, Screen, Skeleton, T } from '../components/ui';
import { useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { supabase } from '../lib/supabase';
import { api, apiForm } from '../lib/api';
import { choosePhoto } from '../lib/photo';
import { useAccount } from '../lib/account';
import { useAsync } from '../lib/useAsync';
import { initials } from '../lib/format';
import { authenticate, biometrics, Biometrics, isBiometricLockOn, setBiometricLock } from '../lib/security';
import { pushPermission, PushPermission } from '../lib/usePushNotifications';
import type { Me, Order } from '../lib/types';
import { missingDetails } from '../lib/profileCheck';

const KYC: Record<string, { label: string; tone: 'pos' | 'warn' | 'neu' | 'crit' }> = {
  verified: { label: 'Verified', tone: 'pos' },
  pending: { label: 'Not verified', tone: 'neu' },
  failed: { label: 'Needs attention', tone: 'crit' },
  expired: { label: 'Expired', tone: 'warn' },
};

/** 3.16 Profile — grouped settings, destructive actions last. */
export default function ProfileScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(async () => {
    const [me, orders] = await Promise.all([
      api<{ user: Me }>('/api/auth/me').then(r => r.user),
      api<{ data: Order[] }>('/api/orders').then(r => r.data ?? []).catch(() => [] as Order[]),
    ]);
    return { me, order: orders[0] ?? null };
  });
  const me = q.data?.me;
  const account = useAccount();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null | undefined>(undefined); // undefined = use the one from the server
  const photoUrl = photo === undefined ? me?.profileImageUrl ?? null : photo;

  /** Tap the picture: take or choose a new profile photo, or remove it. */
  const changePhoto = async () => {
    const pick = async () => {
      const p = await choosePhoto('Profile photo', { front: true, crop: true });
      if (!p) return;
      setPhotoBusy(true);
      try {
        const form = new FormData();
        form.append('file', { uri: p.uri, name: p.name, type: p.type } as any);
        const r = await apiForm<{ data: { url: string | null } }>('/api/user/photo', form);
        setPhoto(r.data.url ?? p.uri);
        account.reload();
      } catch (e: any) {
        Alert.alert("Couldn't save your photo", e.message);
      } finally {
        setPhotoBusy(false);
      }
    };
    if (!photoUrl) return pick();
    Alert.alert('Profile photo', undefined, [
      { text: 'Change photo', onPress: pick },
      { text: 'Remove photo', style: 'destructive', onPress: async () => {
        setPhotoBusy(true);
        try { await api('/api/user/photo', { method: 'DELETE' }); setPhoto(null); account.reload(); }
        catch (e: any) { Alert.alert("Couldn't remove it", e.message); }
        finally { setPhotoBusy(false); }
      } },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const kyc = KYC[me?.kycStatus ?? 'pending'] ?? KYC.pending;

  const [bio, setBio] = useState<Biometrics | null>(null);
  const [lockOn, setLockOn] = useState(false);
  const [push, setPush] = useState<PushPermission | null>(null);

  useEffect(() => { biometrics().then(setBio); }, []);
  useFocusEffect(() => {
    isBiometricLockOn().then(setLockOn);
    pushPermission().then(setPush);
    if (q.data) q.reload();
  });

  const bioLabel = bio?.title ?? 'Biometrics';

  const toggleLock = async (on: boolean) => {
    if (on && !bio?.available) {
      Alert.alert(`${bioLabel} isn't set up`, `Set up ${bio?.label ?? 'Face ID'} in your phone's settings first.`);
      return;
    }
    // Confirm it's really the owner before changing the lock either way.
    const ok = await authenticate(on ? `Turn on ${bio?.label}` : `Turn off ${bio?.label}`).catch(() => false);
    if (!ok) return;
    await setBiometricLock(on);
    setLockOn(on);
  };

  const signOut = () => Alert.alert('Sign out?', 'You’ll need your email and password to sign back in.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => { supabase.auth.signOut(); } },
  ]);

  const section = (label: string) => <T v="overline" style={{ marginTop: 22, marginBottom: 8, marginLeft: 4 }}>{label}</T>;

  return (
    <Screen refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}>
      <SafeTop />
      <LargeTitle>Profile</LargeTitle>
      <Pad style={{ marginTop: 16 }}>
        <Card style={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          {me ? (
            <Pressable onPress={changePhoto} disabled={photoBusy} accessibilityRole="button" accessibilityLabel={photoUrl ? 'Change profile photo' : 'Add a profile photo'}>
              <Avatar label={initials(`${me.firstName} ${me.lastName}`)} size={54} uri={photoUrl} />
              <View style={{ position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 11, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, alignItems: 'center', justifyContent: 'center' }}>
                {photoBusy ? <ActivityIndicator size="small" /> : <Camera size={12} color={c.ink} strokeWidth={2} />}
              </View>
            </Pressable>
          ) : <Skeleton w={54} h={54} r={27} />}
          <View style={{ flex: 1 }}>
            {me ? (
              <>
                <T v="headline">{`${me.firstName} ${me.lastName}`}</T>
                <T v="caption" tabular>{me.phone || me.email}</T>
              </>
            ) : <><Skeleton w={130} h={14} /><Skeleton w={160} h={10} style={{ marginTop: 8 }} /></>}
          </View>
          {me ? <Chip tone={kyc.tone} label={kyc.label} /> : null}
        </Card>

        {section('Account')}
        <Group>
          <Cell icon={User} tone="neu" title="Email" subtitle={me?.email ?? "Not added (you signed up with your phone)"} />
          <Cell icon={Smartphone} tone="neu" title="Phone number" subtitle={me?.phone ?? 'Not added'}
            right={me ? <Chip tone={me.isPhoneVerified ? 'pos' : 'neu'} label={me.isPhoneVerified ? 'Verified' : 'Verify'} dot={!!me.isPhoneVerified} /> : undefined}
            onPress={me?.isPhoneVerified ? undefined : () => nav.push('VerifyPhone')} />
          <Cell icon={UserPen} tone={missingDetails(me).length ? 'warn' : 'neu'} title="Personal details"
            subtitle={missingDetails(me).length ? `Not complete: add your ${missingDetails(me).join(' and ')}` : 'Date of birth and home address'}
            chevron onPress={() => nav.push('EditProfile')} />
          {me?.workAreas ? (
            <Cell icon={MapPin} tone={me.workAreas.length ? 'neu' : 'warn'} title="Your work and operational area"
              subtitle={me.workAreas.join(', ') || 'Add the areas you ride in'} chevron onPress={() => nav.push('WorkDetails')} />
          ) : null}
          <Cell icon={IdCard} tone="neu" title="KYC verification" subtitle="Required for Buy Now, Pay Later" chevron onPress={() => nav.push('VerifyIdentity')} />
          {q.data?.order ? <Cell icon={Truck} tone="neu" title="My order" subtitle={q.data.order.bike.name} chevron onPress={() => nav.push('Order', { order: q.data!.order! })} /> : null}
        </Group>

        {section('Money')}
        <Group>
          <Cell icon={ArrowLeftRight} tone="neu" title="Transactions" subtitle="Download monthly statements" chevron onPress={() => nav.push('Transactions')} />
          <Cell icon={ReceiptText} tone="neu" title="My invoices" subtitle="View, download or share" chevron onPress={() => nav.push('Invoices')} />
          <Cell icon={Plus} tone="neu" title="Top up wallet" chevron onPress={() => nav.push('TopUp')} />
          <Cell icon={ArrowUpRight} tone="neu" title="Withdraw" subtitle="Send wallet money to your bank" chevron onPress={() => nav.push('Withdraw')} />
        </Group>

        {section('Security')}
        <Group>
          {bio?.available ? (
            <Cell icon={bio.isFace ? ScanFace : Fingerprint} tone="neu" title={`Unlock with ${bio.label}`} subtitle="Instead of your password when you open the app"
              right={<Switch value={lockOn} onValueChange={toggleLock} trackColor={{ true: c.primaryButton, false: c.line }} thumbColor="#fff" accessibilityLabel={`Unlock with ${bioLabel}`} />} />
          ) : null}
          <Cell icon={History} tone="neu" title="Sign‑in activity" subtitle="Where your account is signed in" chevron onPress={() => nav.push('SignInActivity')} />
          <Cell icon={KeyRound} tone="neu" title="Change password" subtitle="We'll email you a secure link" chevron onPress={() => nav.push('ForgotPassword')} />
        </Group>

        {section('Notifications')}
        <Group>
          <Cell icon={push === 'granted' ? BellRing : Bell} tone="neu" title="Push notifications"
            subtitle={push === 'granted' ? 'On · reminders, receipts and delivery' : 'Off'}
            chevron={push !== 'granted'} onPress={push === 'granted' ? undefined : () => nav.push('NotificationPermission')} />
          <Cell icon={Bell} tone="neu" title="Activity" chevron onPress={() => nav.push('Activity')} />
        </Group>

        {section('Help')}
        <Group>
          <Cell icon={Headset} tone="neu" title="Contact support" subtitle="Call, WhatsApp or email our team" chevron onPress={() => nav.push('ContactSupport')} />
        </Group>

        {section('About')}
        <Group>
          <Cell icon={FileText} tone="neu" title="Terms & conditions" chevron onPress={() => nav.push('Terms')} />
        </Group>

        <Group style={{ marginTop: 22 }}>
          <Cell leading={<LogOut size={18} color={c.ink} strokeWidth={1.6} />} title="Sign out" onPress={signOut} />
          <Cell leading={<Trash2 size={18} color={c.crit} strokeWidth={1.6} />} title="Delete account" titleColor={c.crit} onPress={() => nav.push('DeleteAccount')} />
        </Group>
      </Pad>
    </Screen>
  );
}
