import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View, SafeAreaView } from 'react-native';
import { Check, Delete } from 'lucide-react-native';
import { font, radius, useTheme } from '../theme';
import { STROKE } from './ui';

/* ------------------------------------------------------------- Code boxes */

/** Six boxes showing a one-time code as it's typed; the active box is outlined. */
export function CodeBoxes({ value, length = 6, error }: { value: string; length?: number; error?: boolean }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 9 }} accessibilityLabel={`Code, ${value.length} of ${length} digits entered`}>
      {Array.from({ length }, (_, i) => {
        const active = i === value.length;
        const border = error ? c.crit : active ? c.brandOnSurface : c.line;
        return (
          <View key={i} style={[s.box, { backgroundColor: c.surface, borderColor: border, borderWidth: active || error ? 1.5 : 1 }]}>
            <Text style={{ fontFamily: font.semibold, fontSize: 24, color: c.ink, fontVariant: ['tabular-nums'] }}>{value[i] ?? ''}</Text>
          </View>
        );
      })}
    </View>
  );
}

/* ----------------------------------------------------------------- Keypad */

/** Built-in numeric keypad, so codes and amounts never fight the system keyboard. */
export function Keypad({ onKey, onDelete }: { onKey: (d: string) => void; onDelete: () => void }) {
  const c = useTheme();
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12 }}>
      {keys.map((k, i) => (
        <View key={i} style={{ width: '33.33%', padding: 4 }}>
          {k === '' ? <View style={{ height: 54 }} /> : (
            <Pressable
              onPress={() => (k === 'del' ? onDelete() : onKey(k))}
              accessibilityRole="button"
              accessibilityLabel={k === 'del' ? 'Delete' : k}
              style={({ pressed }) => [s.key, pressed && { backgroundColor: c.line2 }]}
            >
              {k === 'del'
                ? <Delete size={24} color={c.ink} strokeWidth={STROKE} />
                : <Text style={{ fontFamily: font.medium, fontSize: 26, color: c.ink }}>{k}</Text>}
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ Sheet */

/** Bottom sheet over a dimmed screen. */
export function Sheet({ visible, onClose, children, dismissable = true }: {
  visible: boolean; onClose: () => void; children: React.ReactNode; dismissable?: boolean;
}) {
  const c = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={dismissable ? onClose : () => {}} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8,9,24,0.48)' }]} onPress={dismissable ? onClose : undefined} accessibilityLabel="Close" />
        <View style={{ backgroundColor: c.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet }}>
          <SafeAreaView>
            <View style={{ alignItems: 'center', paddingTop: 10 }}>
              <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: c.line }} />
            </View>
            <View style={{ paddingHorizontal: 22, paddingTop: 18, paddingBottom: 26 }}>{children}</View>
          </SafeAreaView>
        </View>
      </View>
    </Modal>
  );
}

/* ------------------------------------------------------------- Rule tick */

/** A requirement that ticks off live (password rules). */
export function Rule({ ok, children }: { ok: boolean; children: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 4 }} accessibilityState={{ checked: ok }}>
      <View style={{ width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: ok ? c.pos : 'transparent', borderWidth: ok ? 0 : 1.5, borderColor: c.line }}>
        {ok ? <Check size={12} color="#fff" strokeWidth={3} /> : null}
      </View>
      <Text style={{ fontFamily: font.regular, fontSize: 14, color: ok ? c.ink : c.ink2 }}>{children}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  box: { flex: 1, height: 56, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  key: { height: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
