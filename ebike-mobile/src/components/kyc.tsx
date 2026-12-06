import React from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { Camera, Check, ChevronRight, Lock, LucideIcon } from 'lucide-react-native';
import { font, radius, useTheme } from '../theme';
import { Chip, STROKE, Tone } from './ui';
import type { StepState } from '../lib/types';

/** Plain-words status for a level or step. */
export function stateChip(s: StepState | undefined, locked = false): { label: string; tone: Tone } {
  if (locked) return { label: 'Locked', tone: 'neu' };
  switch (s) {
    case 'verified': return { label: 'Done', tone: 'pos' };
    case 'pending': return { label: 'Checking', tone: 'warn' };
    case 'rejected': return { label: 'Try again', tone: 'crit' };
    case 'needs_info': return { label: 'Try again', tone: 'crit' };
    case 'expired': return { label: 'Do again', tone: 'warn' };
    default: return { label: 'Start', tone: 'info' };
  }
}

/** One level on the "Verify your account" screen: number badge, title, what's inside, status. */
export function LevelCard({ number, title, subtitle, state, locked, partly, onPress, icon: Icon }: {
  number: string; title: string; subtitle: string; state?: StepState; locked?: boolean; /** some of it done */ partly?: boolean; onPress?: () => void; icon: LucideIcon;
}) {
  const c = useTheme();
  const done = state === 'verified';
  const chip = partly && !locked && state !== 'rejected' ? { label: 'Continue', tone: 'info' as Tone } : stateChip(state, locked);
  return (
    <Pressable
      onPress={locked || done ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: locked || done }}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: radius.card,
        backgroundColor: c.surface, borderWidth: 1, borderColor: !locked && !done ? c.brandOnSurface : c.line,
        opacity: locked ? 0.55 : pressed ? 0.85 : 1, marginBottom: 12,
      })}
    >
      <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? c.posTint : c.tint }}>
        {done ? <Check size={24} color={c.pos} strokeWidth={2.4} /> : locked ? <Lock size={20} color={c.ink3} strokeWidth={STROKE} /> : <Icon size={22} color={c.brandOnSurface} strokeWidth={STROKE} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.medium, fontSize: 12, letterSpacing: 0.6, color: c.ink3 }}>{number.toUpperCase()}</Text>
        <Text style={{ fontFamily: font.semibold, fontSize: 17, color: c.ink, marginTop: 1 }}>{title}</Text>
        <Text style={{ fontFamily: font.regular, fontSize: 14, color: c.ink2, marginTop: 2, lineHeight: 19 }}>{subtitle}</Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <Chip label={chip.label} tone={chip.tone} dot={false} />
        {!locked && !done ? <ChevronRight size={18} color={c.ink3} /> : null}
      </View>
    </Pressable>
  );
}

/** A big tile to pick one option (rider company, ID type). */
export function ChoiceTile({ label, hint, selected, onPress }: { label: string; hint?: string; selected?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingHorizontal: 16, paddingVertical: 12,
        borderRadius: radius.tile, borderWidth: selected ? 2 : 1, borderColor: selected ? c.brandOnSurface : c.line,
        backgroundColor: selected ? c.tint : c.surface, opacity: pressed ? 0.85 : 1, marginBottom: 10,
      })}
    >
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? c.brandOnSurface : c.ink3, alignItems: 'center', justifyContent: 'center' }}>
        {selected ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c.brandOnSurface }} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.ink }}>{label}</Text>
        {hint ? <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2, marginTop: 2 }}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A big "add a photo" box that shows the photo once added. */
export function PhotoSlot({ title, hint, uri, onPress, busy, status }: {
  title: string; hint: string; uri?: string | null; onPress: () => void; busy?: boolean; status?: { label: string; tone: Tone } | null;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={busy ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => ({
        borderRadius: radius.card, borderWidth: 1.5, borderStyle: uri ? 'solid' : 'dashed', borderColor: uri ? c.line : c.brandOnSurface,
        backgroundColor: c.surface, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 14, opacity: pressed ? 0.85 : 1, marginBottom: 12,
      })}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: 72, height: 72, borderRadius: 12, backgroundColor: c.stone }} />
      ) : (
        <View style={{ width: 72, height: 72, borderRadius: 12, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Camera size={28} color={c.brandOnSurface} strokeWidth={STROKE} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.ink }}>{title}</Text>
        <Text style={{ fontFamily: font.regular, fontSize: 13.5, color: c.ink2, marginTop: 3, lineHeight: 18 }}>{uri ? 'Tap to change' : hint}</Text>
        {status ? <View style={{ marginTop: 8, alignSelf: 'flex-start' }}><Chip label={status.label} tone={status.tone} dot={false} /></View> : null}
      </View>
      {busy ? <ActivityIndicator color={c.brandOnSurface} /> : null}
    </Pressable>
  );
}

/** "Step 1 of 2" dots for a level. */
export function StepDots({ total, current }: { total: number; current: number }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={{ width: i === current ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i <= current ? c.brandOnSurface : c.line }} />
      ))}
      <Text style={{ fontFamily: font.medium, fontSize: 13, color: c.ink2, marginLeft: 4 }}>Step {current + 1} of {total}</Text>
    </View>
  );
}
