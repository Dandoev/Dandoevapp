import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronDown, ShieldCheck } from 'lucide-react-native';
import { font, type, useTheme } from '../theme';
import { STROKE } from './ui';
import { BNPL } from '../lib/bnpl';

/**
 * The insurance line of a price breakdown. Tapping it opens what the insurance covers
 * (the lines set in Admin → Loan Settings). With no cover lines it is a plain row.
 */
export function InsuranceRow({ value, compact }: { value: string; compact?: boolean }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const cover = (BNPL.insuranceCover ?? []).filter(Boolean);
  const label = `Comprehensive insurance (${BNPL.insurancePercent}%)`;
  const labelStyle = compact
    ? { fontFamily: font.regular, fontSize: 13, color: c.ink2 }
    : [type.body, { color: c.ink2, fontFamily: font.regular }];
  const valueStyle = compact
    ? { fontFamily: font.regular, fontSize: 13, color: c.ink, fontVariant: ['tabular-nums' as const] }
    : [type.body, { color: c.ink, fontFamily: font.medium, fontVariant: ['tabular-nums' as const] }];

  return (
    <View style={{ paddingVertical: compact ? 0 : 11 }}>
      <Pressable
        disabled={!cover.length}
        onPress={() => setOpen(o => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={cover.length ? 'Shows what the insurance covers' : undefined}
        style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
          <Text style={labelStyle as any}>{label}</Text>
          {cover.length ? (
            <ChevronDown size={compact ? 14 : 16} color={c.brandOnSurface} strokeWidth={STROKE}
              style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
          ) : null}
        </View>
        <Text style={valueStyle as any}>{value}</Text>
      </Pressable>
      {cover.length && !open ? (
        <Text onPress={() => setOpen(true)} style={{ fontFamily: font.medium, fontSize: compact ? 11 : 12, color: c.brandOnSurface, marginTop: 2 }}>
          See what's covered
        </Text>
      ) : null}
      {open ? (
        <View style={{ marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line2, gap: 8 }}>
          {cover.map((line, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
              <ShieldCheck size={15} color={c.pos} strokeWidth={STROKE} style={{ marginTop: 1 }} />
              <Text style={{ flex: 1, fontFamily: font.regular, fontSize: 13, lineHeight: 18, color: c.ink }}>{line}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
