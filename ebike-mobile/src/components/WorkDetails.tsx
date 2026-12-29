import React, { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { Check, ChevronDown, ChevronRight, Plus } from 'lucide-react-native';
import { ErrorState, Skeleton, STROKE, T } from './ui';
import { ChoiceTile } from './kyc';
import { font, GUTTER, useTheme } from '../theme';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';

type Details = {
  workType: string | null; areas: string[];
  /** The company they sent in KYC, null if none yet. */
  company?: { name: string; status: string } | null;
  workTypes: { name: string; hint: string }[]; areaOptions: string[]; haulRider: string; haulRiderHint: string; maxAreas: number;
};

/** The rider's kind of work and operational areas: loads what's saved and the lists to choose from. */
export function useWorkDetails() {
  const q = useAsync(() => api<{ data: Details }>('/api/user/work-details').then(r => r.data));
  const [workType, setWorkType] = useState('');
  const [areas, setAreas] = useState<string[]>([]);
  // Only when what's saved changes, so a reload never drops choices not saved yet.
  const saved = q.data ? JSON.stringify([q.data.workType, q.data.areas]) : '';
  useEffect(() => {
    if (!q.data) return;
    setWorkType(q.data.workType ?? '');
    setAreas(q.data.areas);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  return { q, workType, setWorkType, areas, setAreas, complete: !!workType && areas.length > 0 };
}
type Work = ReturnType<typeof useWorkDetails>;

export function WorkTypeChoice({ work }: { work: Work }) {
  const { q } = work;
  if (!q.data) {
    return q.loading || q.refreshing
      ? <View style={{ gap: 10, marginBottom: 10 }}>{[0, 1, 2, 3].map(i => <Skeleton key={i} w="100%" h={58} r={12} />)}</View>
      : <ErrorState title="Couldn't load the choices" message={q.error?.message ?? ''} onRetry={q.refresh} />;
  }
  return <>{q.data.workTypes.map(t => <ChoiceTile key={t.name} label={t.name} hint={t.hint} selected={work.workType === t.name} onPress={() => work.setWorkType(t.name)} />)}</>;
}

/** The company they ride for, already filled in. Tapping it goes to where it can be changed. */
export function WorkCompanyField({ work, onPress }: { work: Work; onPress: () => void }) {
  const c = useTheme();
  const d = work.q.data;
  const company = d?.company;
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>Company</Text>
      <Pressable onPress={onPress} disabled={!d} accessibilityRole="button" accessibilityLabel={`Company: ${company?.name ?? 'not added'}`}
        style={{ height: 56, borderRadius: 15, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, opacity: d ? 1 : 0.6 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: font.regular, fontSize: 16, color: company ? c.ink : c.ink3 }}>{company?.name ?? 'Add your company'}</Text>
        {company ? <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Change</Text> : <ChevronRight size={20} color={c.ink3} strokeWidth={STROKE} />}
      </Pressable>
      {company ? <T v="caption" style={{ marginTop: 7 }}>{company.status === 'pending' ? "We're checking this company. " : ''}To change it, you send a new screenshot of your work dashboard.</T> : null}
    </View>
  );
}

/** A field that opens a sheet of areas to tick: one, several, or "Haul rider" for no particular area. */
export function WorkAreaSelect({ work }: { work: Work }) {
  const c = useTheme();
  const { areas, setAreas } = work;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const d = work.q.data;
  const haulRider = d?.haulRider ?? '';
  const typed = query.trim();
  // Areas they typed themselves are listed too, so they can be unticked.
  const all = d ? [haulRider, ...areas.filter(a => a !== haulRider && !d.areaOptions.includes(a)), ...d.areaOptions] : [];
  const shown = all.filter(a => a.toLowerCase().includes(typed.toLowerCase()));
  const canAdd = typed.length >= 2 && !all.some(a => a.toLowerCase() === typed.toLowerCase());
  const full = !areas.includes(haulRider) && areas.length >= (d?.maxAreas ?? 0);
  const label = areas.length > 1 ? `${areas[0]} +${areas.length - 1}` : areas[0];
  const toggle = (a: string) => setAreas(
    areas.includes(a) ? areas.filter(x => x !== a) : a === haulRider ? [a] : [...areas.filter(x => x !== haulRider), a]);
  const close = () => { setOpen(false); setQuery(''); };

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>Operational area</Text>
      <Pressable onPress={() => setOpen(true)} disabled={!d} accessibilityRole="button" accessibilityLabel={`Operational area: ${areas.join(', ') || 'not chosen'}`}
        style={{ height: 56, borderRadius: 15, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, opacity: d ? 1 : 0.6 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: font.regular, fontSize: 16, color: label ? c.ink : c.ink3 }}>{label || 'Choose'}</Text>
        <ChevronDown size={20} color={c.ink3} strokeWidth={STROKE} />
      </Pressable>
      <Modal visible={open} animationType="slide" transparent onRequestClose={close}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(14,15,42,0.42)' }} onPress={close} accessibilityLabel="Close" />
        <View style={{ height: '85%', backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12 }}>
          <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center', marginBottom: 12 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: GUTTER }}>
            <View style={{ flex: 1 }}>
              <T v="headline">Where do you ride?</T>
              <T v="caption" style={{ marginTop: 2 }}>{full ? `That's the most you can choose. If you have no particular area, choose ${haulRider}.` : 'Tick every area you work in'}</T>
            </View>
            {/* At the top so the keyboard never covers it */}
            <Pressable onPress={close} hitSlop={12} accessibilityRole="button">
              <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.brandOnSurface }}>Done</Text>
            </Pressable>
          </View>
          <TextInput value={query} onChangeText={setQuery} placeholder="Search or type an area" placeholderTextColor={c.ink3} autoCorrect={false} maxLength={40}
            style={{ marginHorizontal: GUTTER, marginVertical: 12, height: 48, borderRadius: 12, borderWidth: 1, borderColor: c.line, paddingHorizontal: 14, fontFamily: font.regular, fontSize: 16, color: c.ink, backgroundColor: c.paper }} />
          <FlatList
            data={shown}
            keyboardShouldPersistTaps="handled"
            keyExtractor={a => a}
            contentContainerStyle={{ paddingBottom: 40 }}
            ListHeaderComponent={canAdd && !full ? (
              <Pressable onPress={() => { toggle(typed); setQuery(''); }} accessibilityRole="button"
                style={{ paddingHorizontal: GUTTER, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Plus size={20} color={c.brandOnSurface} strokeWidth={2} />
                <Text style={{ flex: 1, fontFamily: font.semibold, fontSize: 16, color: c.brandOnSurface }}>{`Add "${typed}"`}</Text>
              </Pressable>
            ) : null}
            renderItem={({ item }) => {
              const on = areas.includes(item);
              const off = full && !on && item !== haulRider;
              return (
                <Pressable onPress={() => toggle(item)} disabled={off} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: off }}
                  style={({ pressed }) => [{ paddingHorizontal: GUTTER, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: off ? 0.4 : 1 }, pressed && { backgroundColor: c.line2 }]}>
                  <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: on ? 0 : 2, borderColor: c.ink3, backgroundColor: on ? c.primaryButton : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                    {on ? <Check size={15} color="#fff" strokeWidth={3} /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: on ? font.semibold : font.regular, fontSize: 16, color: c.ink }}>{item}</Text>
                    {item === haulRider ? <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, marginTop: 2 }}>{d?.haulRiderHint}</Text> : null}
                  </View>
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </View>
  );
}
