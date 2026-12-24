import React, { useState } from 'react';
import { FlatList, Modal, Pressable, Text, View, TextInput } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { STROKE, T } from './ui';
import { font, GUTTER, useTheme } from '../theme';

export const STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun',
  'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];

function Label({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginBottom: 8 }}>{children}</Text>;
}

/** A field that opens a bottom sheet of choices (e.g. Nigerian states). */
export function Select({ label, value, options, onChange, error, search }: { label: string; value: string; options: string[]; onChange: (v: string) => void; error?: string; /** show a search box (long lists, e.g. banks) */ search?: boolean }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const shown = query.trim() ? options.filter(o => o.toLowerCase().includes(query.trim().toLowerCase())) : options;
  return (
    <View style={{ marginBottom: 14 }}>
      <Label>{label}</Label>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${value || 'not chosen'}`}
        style={{ height: 56, borderRadius: 15, backgroundColor: c.surface, borderWidth: error ? 1.5 : 1, borderColor: error ? c.crit : c.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: font.regular, fontSize: 16, color: value ? c.ink : c.ink3 }}>{value || 'Choose'}</Text>
        <ChevronDown size={20} color={c.ink3} strokeWidth={STROKE} />
      </Pressable>
      {error ? <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.crit, marginTop: 7 }}>{error}</Text> : null}
      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(14,15,42,0.42)' }} onPress={() => setOpen(false)} />
        <View style={{ maxHeight: search ? '85%' : '65%', backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12 }}>
          <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center', marginBottom: 12 }} />
          <T v="headline" style={{ paddingHorizontal: GUTTER, marginBottom: 6 }}>{label}</T>
          {search ? (
            <TextInput value={query} onChangeText={setQuery} placeholder="Type to search" placeholderTextColor={c.ink3} autoCorrect={false}
              style={{ marginHorizontal: GUTTER, marginBottom: 8, height: 48, borderRadius: 12, borderWidth: 1, borderColor: c.line, paddingHorizontal: 14, fontFamily: font.regular, fontSize: 16, color: c.ink, backgroundColor: c.paper }} />
          ) : null}
          <FlatList
            data={shown}
            keyboardShouldPersistTaps="handled"
            keyExtractor={o => o}
            contentContainerStyle={{ paddingBottom: 40 }}
            renderItem={({ item }) => (
              <Pressable onPress={() => { onChange(item); setOpen(false); setQuery(''); }} style={({ pressed }) => [{ paddingHorizontal: GUTTER, paddingVertical: 14, flexDirection: 'row', alignItems: 'center' }, pressed && { backgroundColor: c.line2 }]}>
                <Text style={{ flex: 1, fontFamily: item === value ? font.semibold : font.regular, fontSize: 16, color: c.ink }}>{item}</Text>
                {item === value ? <Check size={18} color={c.brandOnSurface} strokeWidth={2.2} /> : null}
              </Pressable>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}
