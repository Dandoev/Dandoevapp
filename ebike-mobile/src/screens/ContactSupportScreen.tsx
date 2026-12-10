import React from 'react';
import { ActivityIndicator, Alert, Linking, View } from 'react-native';
import { Clock, Info, Mail, MessageCircle, Phone } from 'lucide-react-native';
import { Cell, Group, Note, Pad, Screen, T, TopBar } from '../components/ui';
import { useNav } from '../navigation';
import { useAsync } from '../lib/useAsync';
import { apiUrl } from '../lib/config';

type Contact = { phone: string; whatsapp: string; email: string; hours: string };

/** Profile → Contact support: call, WhatsApp or email the DandoEV team (contacts set by staff in the admin). */
export default function ContactSupportScreen() {
  const nav = useNav();
  const q = useAsync(async () => {
    const r = await fetch(apiUrl('/api/support-contact'));
    if (!r.ok) throw new Error('Could not load the support contacts.');
    return ((await r.json()).data ?? { phone: '', whatsapp: '', email: '', hours: '' }) as Contact;
  });
  const s = q.data;

  const open = (url: string, fallback?: string) =>
    Linking.openURL(url).catch(() =>
      fallback ? Linking.openURL(fallback).catch(() => Alert.alert("Couldn't open it", 'Please try another way.')) : Alert.alert("Couldn't open it", 'Please try another way.')
    );
  const digits = (n: string) => n.replace(/[^\d+]/g, '');
  // WhatsApp wants the international number without + (0803… becomes 234803…).
  const waNumber = (n: string) => { const d = n.replace(/\D/g, ''); return d.startsWith('0') ? `234${d.slice(1)}` : d; };
  const hello = encodeURIComponent('Hello DandoEV support, I need help with my account.');

  return (
    <Screen topBar={<TopBar title="Contact support" onBack={nav.back} />}>
      <Pad>
        <T v="body" style={{ marginTop: 8 }}>Questions about your bike, payments or your account? Our team is here to help.</T>
        {q.loading && !s ? (
          <View style={{ paddingVertical: 40 }}><ActivityIndicator /></View>
        ) : !s ? (
          <Note icon={Info}>We couldn't load the support contacts. Check your connection and open this screen again.</Note>
        ) : !s.phone && !s.whatsapp && !s.email ? (
          <Note icon={Info}>Support contacts aren't available yet. Please try again later.</Note>
        ) : (
          <Group style={{ marginTop: 18 }}>
            {s.phone ? <Cell icon={Phone} tone="neu" title="Call us" subtitle={s.phone} chevron onPress={() => open(`tel:${digits(s.phone)}`)} /> : null}
            {s.whatsapp ? (
              <Cell icon={MessageCircle} tone="neu" title="Chat on WhatsApp" subtitle={s.whatsapp} chevron
                onPress={() => open(`whatsapp://send?phone=${waNumber(s.whatsapp)}&text=${hello}`, `https://wa.me/${waNumber(s.whatsapp)}?text=${hello}`)} />
            ) : null}
            {s.email ? <Cell icon={Mail} tone="neu" title="Email us" subtitle={s.email} chevron onPress={() => open(`mailto:${s.email}?subject=${encodeURIComponent('DandoEV support')}`)} /> : null}
            {s.hours ? <Cell icon={Clock} tone="neu" title="Opening hours" subtitle={s.hours} /> : null}
          </Group>
        )}
      </Pad>
    </Screen>
  );
}
