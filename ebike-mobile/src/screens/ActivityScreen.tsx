import React, { useEffect } from 'react';
import { RefreshControl, Text, View, Pressable } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Bell, Bike, CalendarClock, CircleCheck, Clock, Landmark, Lock, Megaphone, ShieldAlert, ShieldCheck, Wallet, LucideIcon } from 'lucide-react-native';
import { ErrorState, Group, IconTile, Pad, Screen, Skeleton, T, TopBar, Tone } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { shortDate, time } from '../lib/format';
import type { Notification } from '../lib/types';

function iconFor(type: string): { icon: LucideIcon; tone: Tone } {
  if (/welcome/.test(type)) return { icon: Bike, tone: 'info' };
  if (/affordability/.test(type)) return { icon: Landmark, tone: 'warn' };
  if (/plan_offered/.test(type)) return { icon: CalendarClock, tone: 'info' };
  if (/plan_started/.test(type)) return { icon: CalendarClock, tone: 'pos' };
  if (/security/.test(type)) return { icon: ShieldAlert, tone: 'crit' };
  if (/topup/.test(type)) return { icon: Wallet, tone: 'pos' };
  if (/announcement/.test(type)) return { icon: Megaphone, tone: 'info' };
  if (/reminder|due|overdue|late/.test(type)) return { icon: Clock, tone: 'warn' };
  if (/saving/.test(type)) return { icon: Lock, tone: 'info' };
  if (/paid|payment|receipt/.test(type)) return { icon: CircleCheck, tone: 'pos' };
  if (/approv|kyc|verif/.test(type)) return { icon: ShieldCheck, tone: 'pos' };
  if (/order|deliver|ship/.test(type)) return { icon: Bike, tone: 'neu' };
  return { icon: Bell, tone: 'neu' };
}

/** 3.15 Activity — notifications grouped by day. */
export default function ActivityScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: Notification[] }>('/api/user/notifications?limit=50').then(r => r.data ?? []));
  const items = q.data ?? [];
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => q.reload());
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const markAll = async () => {
    await api('/api/user/notifications', { method: 'PATCH', body: { all: true } }).catch(() => null);
    q.reload();
  };
  const markOne = (n: Notification) => {
    // About their application: open it, where they can act on it.
    if (/affordability|plan_offered|application_location/.test(n.type)) nav.push('ApplicationStatus');
    // The plan started: they have the bike, so their invoice is ready.
    else if (n.type === 'plan_started') nav.push('Invoices');
    if (n.isRead) return;
    api('/api/user/notifications', { method: 'PATCH', body: { id: n.id } }).then(q.reload).catch(() => null);
  };

  const today = new Date().toDateString();
  const groups = [
    { label: 'Today', items: items.filter(n => new Date(n.createdAt).toDateString() === today) },
    { label: 'Earlier', items: items.filter(n => new Date(n.createdAt).toDateString() !== today) },
  ].filter(g => g.items.length);

  return (
    <Screen
      topBar={<TopBar title="Activity" onBack={nav.back}
        right={items.some(n => !n.isRead) ? <Text onPress={markAll} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface, paddingRight: 8 }}>Read all</Text> : undefined} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <Pad>
        {q.loading ? <View style={{ gap: 10, marginTop: 16 }}>{[0, 1, 2].map(i => <Skeleton key={i} w="100%" h={76} r={18} />)}</View>
          : q.error && !q.data ? <View style={{ marginTop: 16 }}><ErrorState title="Couldn't load activity" message={q.error.message} onRetry={q.refresh} /></View>
          : groups.length === 0 ? (
            <View style={{ alignItems: 'center', marginTop: 80 }}>
              <IconTile icon={Bell} tone="neu" size={56} />
              <T v="headline" style={{ marginTop: 16 }}>Nothing here yet</T>
              <T v="caption" style={{ marginTop: 4, textAlign: 'center' }}>Payment reminders, receipts and delivery updates will show up here.</T>
            </View>
          ) : groups.map(g => (
            <View key={g.label}>
              <T v="overline" style={{ marginTop: 18, marginBottom: 10 }}>{g.label}</T>
              <Group>
                {g.items.map(n => {
                  const { icon, tone } = iconFor(n.type);
                  return (
                    <Pressable key={n.id} onPress={() => markOne(n)} style={{ flexDirection: 'row', gap: 14, padding: 16 }} accessibilityLabel={`${n.title}. ${n.message}${n.isRead ? '' : '. Unread'}`}>
                      <IconTile icon={icon} tone={tone} />
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ flex: 1, fontFamily: n.isRead ? font.medium : font.semibold, fontSize: 15.5, color: c.ink }}>{n.title}</Text>
                          {!n.isRead ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.brandOnSurface }} /> : null}
                        </View>
                        <T v="caption" style={{ marginTop: 2, lineHeight: 19 }}>{n.message}</T>
                        <T v="caption" color={c.ink3} style={{ fontSize: 12, marginTop: 6 }}>{g.label === 'Today' ? time(n.createdAt) : shortDate(n.createdAt)}</T>
                      </View>
                    </Pressable>
                  );
                })}
              </Group>
            </View>
          ))}
      </Pad>
    </Screen>
  );
}
