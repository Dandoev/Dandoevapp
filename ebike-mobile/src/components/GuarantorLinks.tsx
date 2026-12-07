import React, { useState } from 'react';
import { Alert, Linking, Share, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Copy, MessageCircle, MessageSquare, Share2, Users } from 'lucide-react-native';
import { Button, Card, Cell, Chip, Hairline, T, type Tone } from './ui';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';

type G = {
  id: string; fullName: string; kindLabel: string; relationship: string | null;
  status: 'invited' | 'registered' | 'accepted' | 'declined'; inviteLink: string | null; shareMessage: string | null;
};

const STATUS: Record<G['status'], { label: string; tone: Tone }> = {
  invited: { label: 'Waiting', tone: 'warn' },
  registered: { label: 'Started', tone: 'info' },
  accepted: { label: 'Done', tone: 'pos' },
  declined: { label: 'Declined', tone: 'crit' },
};

/**
 * The customer's guarantors, each with a link the customer sends themselves. The guarantor
 * opens it, adds their photo, name, NIN and documents, and submits: no app or account needed.
 */
export function GuarantorLinks({ loanId, kyc, refreshKey }: { loanId?: string; kyc?: boolean; refreshKey?: unknown }) {
  const path = kyc ? '/api/kyc/guarantors' : `/api/loans/${loanId}/guarantors`;
  const q = useAsync(() => api<{ data: { guarantors: G[] } }>(path).then(r => r.data.guarantors), [path, refreshKey]);
  const [copied, setCopied] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const items = q.data ?? [];
  if (q.loading || q.error || !items.length) return null;

  // KYC guarantors: text the link again from our side.
  const resend = async (g: G) => {
    setResending(g.id);
    try {
      await api('/api/kyc/guarantors', { method: 'POST', body: { action: 'resend', guarantorId: g.id } });
      Alert.alert('Sent', `We texted ${g.fullName.split(' ')[0]} their link again.`);
      q.reload();
    } catch (e: any) {
      Alert.alert("Couldn't send the text", e.message);
    } finally {
      setResending(null);
    }
  };

  const share = (g: G) => g.shareMessage && Share.share({ message: g.shareMessage }).catch(() => undefined);
  const whatsapp = async (g: G) => {
    if (!g.shareMessage) return;
    const url = `whatsapp://send?text=${encodeURIComponent(g.shareMessage)}`;
    if (await Linking.canOpenURL(url).catch(() => false)) Linking.openURL(url);
    else Linking.openURL(`https://wa.me/?text=${encodeURIComponent(g.shareMessage)}`).catch(() => Alert.alert('WhatsApp is not available', 'Use Share or Copy link instead.'));
  };
  const copy = async (g: G) => {
    if (!g.shareMessage) return;
    await Clipboard.setStringAsync(g.shareMessage);
    setCopied(g.id);
    setTimeout(() => setCopied(c => (c === g.id ? null : c)), 2500);
  };

  return (
    <Card style={{ padding: 18, marginTop: 20 }}>
      <Cell icon={Users} tone="info" title={kyc ? 'Your guarantors' : 'Send your guarantors their form'} />
      <T v="body" style={{ marginTop: 4 }}>
        We've texted each guarantor a link. You can also send it yourself. They add their photo, NIN and documents from their phone, and submit.
      </T>
      {items.map((g, i) => (
        <View key={g.id}>
          {i > 0 && <Hairline style={{ marginTop: 14 }} />}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <T v="headline">{g.fullName}</T>
              <T v="caption">{g.kindLabel}{g.relationship ? ` · ${g.relationship}` : ''}</T>
            </View>
            <Chip label={STATUS[g.status]?.label ?? g.status} tone={STATUS[g.status]?.tone ?? 'neu'} />
          </View>
          {g.inviteLink ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <Button small title="WhatsApp" icon={MessageCircle} onPress={() => whatsapp(g)} style={{ flex: 1 }} />
              <Button small variant="secondary" title="Share" icon={Share2} onPress={() => share(g)} style={{ flex: 1 }} />
              <Button small variant="secondary" title={copied === g.id ? 'Copied' : 'Copy'} icon={Copy} onPress={() => copy(g)} style={{ flex: 1 }} />
            </View>
          ) : null}
          {kyc && g.inviteLink ? (
            <Button small variant="text" title="Text the link again" icon={MessageSquare} loading={resending === g.id} onPress={() => resend(g)} style={{ marginTop: 6 }} />
          ) : null}
          {g.status === 'declined' ? <T v="caption" style={{ marginTop: 8 }}>{kyc ? 'They declined. Add someone else above.' : 'They declined. Contact us to add another guarantor.'}</T> : null}
        </View>
      ))}
    </Card>
  );
}
