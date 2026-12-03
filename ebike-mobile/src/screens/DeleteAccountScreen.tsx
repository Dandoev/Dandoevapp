import React, { useCallback, useEffect, useState } from 'react';
import { clearDrafts, useDraft } from '../lib/resume';
import { Alert, TextInput, View } from 'react-native';
import { Clock, Lock, X } from 'lucide-react-native';
import { Banner, Button, Card, Pad, Screen, Skeleton, StatusHeader, T, Timeline, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { dayMonthYear } from '../lib/format';

type DeletionRequest = {
  id: string;
  status: 'pending' | 'completed' | 'rejected' | 'cancelled';
  rejectionReason: string | null;
  requestedAt: string;
};

const BLOCKER_TEXT: Record<string, string> = {
  OPEN_LOAN: 'You have an open loan application or active loan.',
  OUTSTANDING_BALANCE: 'You have unpaid installments.',
  DEFAULTED: 'Your loan is in default.',
  RECOVERY_CASE: 'You have an open recovery case.',
  WALLET_BALANCE: 'Your wallet still holds money that needs to be paid out.',
};

const DELETED_ITEMS = [
  'Your login — you will no longer be able to sign in',
  'Your profile, contact, employment and bank details',
  'Your BVN, NIN and identity documents not linked to a loan',
  'Your notifications, saved cards and push notification settings',
];

/** 3.35 Delete account · 3.36 Deletion under review */
export default function DeleteAccountScreen() {
  const c = useTheme();
  const nav = useNav();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [request, setRequest] = useState<DeletionRequest | null>(null);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [reviewDays, setReviewDays] = useState(7);
  const [reason, setReason] = useDraft('deleteAccount.reason', '');

  const load = useCallback(async () => {
    try {
      const { data } = await api('/api/user/account/deletion-request');
      setRequest(data.request);
      setBlockers(data.blockers || []);
      setReviewDays(data.reviewDays || 7);
    } catch (e: any) {
      Alert.alert("Couldn't load your account status", e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const call = async (method: 'POST' | 'DELETE', body?: object) => {
    setSubmitting(true);
    try {
      const data = await api<{ message?: string }>('/api/user/account/deletion-request', { method, body });
      if (method === 'POST') clearDrafts('deleteAccount');
      if (data.message) Alert.alert(method === 'POST' ? 'Request sent' : 'Request cancelled', data.message);
      await load();
    } catch (e: any) {
      Alert.alert('Something went wrong', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const confirmRequest = () => Alert.alert(
    'Delete your account?',
    `Your account will be permanently deleted within ${reviewDays} days, once our team confirms you have no outstanding loan balance. This cannot be undone.`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => call('POST', { reason: reason.trim() || undefined }) }],
  );

  const confirmCancel = () => Alert.alert('Cancel your request?', 'Your account will be kept.', [
    { text: 'No', style: 'cancel' },
    { text: 'Yes, keep my account', onPress: () => call('DELETE') },
  ]);

  const topBar = <TopBar title="Delete account" onBack={nav.back} />;

  if (loading) {
    return <Screen topBar={topBar}><Pad style={{ gap: 12, marginTop: 8 }}><Skeleton w="100%" h={60} r={16} /><Skeleton w="100%" h={140} r={20} /></Pad></Screen>;
  }

  if (request?.status === 'pending') {
    const requested = new Date(request.requestedAt);
    const due = new Date(requested); due.setDate(due.getDate() + reviewDays);
    return (
      <Screen topBar={topBar} footer={<Button variant="secondary" title="Cancel deletion request" onPress={confirmCancel} loading={submitting} />}>
        <Pad style={{ paddingTop: 30 }}>
          <StatusHeader icon={Clock} tone="warn" title="Request under review">
            {`You asked us to delete your account on ${dayMonthYear(requested)}. We'll check your account and finish within ${reviewDays} days, then email you to confirm.`}
          </StatusHeader>
          <Card style={{ padding: 20, marginTop: 26 }}>
            <Timeline steps={[
              { title: 'Request sent', subtitle: dayMonthYear(requested), state: 'done' },
              { title: 'Account review', subtitle: 'Checking for outstanding balances', state: 'now' },
              { title: 'Deleted', subtitle: `By ${dayMonthYear(due)}`, state: 'todo' },
            ]} />
          </Card>
          <T v="caption" style={{ marginTop: 16 }}>You can keep using DandoEV until then.</T>
        </Pad>
      </Screen>
    );
  }

  return (
    <Screen
      topBar={topBar}
      footer={<>
        <Button title="Keep my account" onPress={nav.back} />
        <Button variant="text" title="Request deletion" onPress={confirmRequest} loading={submitting} style={{ }} />
      </>}
    >
      <Pad style={{ gap: 12 }}>
        {request?.status === 'rejected' ? (
          <Banner tone="crit" title="Your last request wasn't approved">
            {`${request.rejectionReason || 'Please contact support for details.'} Once this is resolved you can send a new request.`}
          </Banner>
        ) : null}
        {blockers.length ? (
          <Banner tone="crit" icon={Lock} title="Before we can approve">
            {`${blockers.map(b => BLOCKER_TEXT[b] || 'Your account has an open item to resolve.').join(' ')} You can still send a request, but it can only be approved once these are resolved.`}
          </Banner>
        ) : null}

        <T v="overline" style={{ marginTop: 10, marginLeft: 4 }}>How it works</T>
        <Card style={{ padding: 18 }}>
          {['You send a deletion request.', 'We check there’s no outstanding loan balance and you’re not in default.', `Your account is deleted within ${reviewDays} days and we email you to confirm.`].map((t, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 12, marginTop: i ? 12 : 0 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: c.line, alignItems: 'center', justifyContent: 'center' }}>
                <T v="caption" color={c.ink} style={{ fontFamily: font.semibold, fontSize: 11 }}>{String(i + 1)}</T>
              </View>
              <T v="body" color={c.ink} style={{ flex: 1, fontSize: 14 }}>{t}</T>
            </View>
          ))}
        </Card>

        <T v="overline" style={{ marginTop: 10, marginLeft: 4 }}>What gets deleted</T>
        <View style={{ gap: 8, paddingHorizontal: 4 }}>
          {DELETED_ITEMS.map(t => (
            <View key={t} style={{ flexDirection: 'row', gap: 10 }}>
              <X size={16} color={c.ink2} strokeWidth={1.6} style={{ marginTop: 2 }} />
              <T v="caption" style={{ flex: 1, fontSize: 13.5, lineHeight: 19 }}>{t}</T>
            </View>
          ))}
          <T v="caption" style={{ marginTop: 4, fontSize: 12.5 }}>Records of past loans, repayments and payments are kept in de‑identified form, as Nigerian financial record‑keeping rules require.</T>
        </View>

        <T v="overline" style={{ marginTop: 10, marginLeft: 4 }}>Reason (optional)</T>
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Tell us why you're leaving"
          placeholderTextColor={c.ink3}
          multiline
          maxLength={1000}
          editable={!submitting}
          style={{ minHeight: 96, borderRadius: 15, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, padding: 16, fontFamily: font.regular, fontSize: 15, color: c.ink, textAlignVertical: 'top' }}
        />
      </Pad>
    </Screen>
  );
}
