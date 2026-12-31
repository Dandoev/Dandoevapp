import React from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { BatteryFull, Check, Clock, Gauge, Route, Weight, X, Zap, type LucideIcon } from 'lucide-react-native';
import { BikeImage, Button, Card, Chip, STROKE, T } from './ui';
import { font, useTheme } from '../theme';
import { fromAmount, perLabel } from '../lib/bnpl';
import { naira } from '../lib/format';
import { stockBadgeText } from '../lib/stockStream';
import type { Bike } from '../lib/types';

const hours = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);

function batteryText(bike: Bike): string | null {
  const s = bike.specs;
  if (!s) return null;
  if (s.batteryVolts && s.batteryAh) return `${s.batteryVolts}V ${s.batteryAh}Ah`;
  return s.batteryWh ? `${s.batteryWh} Wh` : s.batteryAh ? `${s.batteryAh} Ah` : null;
}

/** What the bike comes with, in words. */
function comesWith(bike: Bike): string[] {
  const s = bike.specs;
  if (!s) return bike.features ?? [];
  return [s.tyres, s.brakes, s.dashboard, ...s.extras, s.maxLoadKg ? `Carries up to ${s.maxLoadKg} kg` : null, s.pedalRangeKm ? `Up to ${s.pedalRangeKm} km with assisted pedalling` : null, bike.warranty ? `Warranty: ${bike.warranty}` : null]
    .filter(Boolean) as string[];
}

/** The main figures at a glance, three to a row. Anything staff haven't filled in is left out. */
export function SpecTiles({ bike }: { bike: Bike }) {
  const c = useTheme();
  const battery = batteryText(bike);
  const tiles = [
    bike.motorPower ? { icon: Zap, label: 'Motor', value: `${bike.motorPower} W` } : null,
    battery ? { icon: BatteryFull, label: 'Battery', value: battery } : null,
    bike.rangeKm ? { icon: Route, label: 'Max range', value: `${bike.rangeKm} km` } : null,
    bike.topSpeed ? { icon: Gauge, label: 'Top speed', value: `${bike.topSpeed} km/h` } : null,
    Number(bike.chargingTime) ? { icon: Clock, label: 'Full charge', value: hours(Number(bike.chargingTime)) } : null,
    Number(bike.weight) ? { icon: Weight, label: 'Weight', value: `${Number(bike.weight)} kg` } : null,
  ].filter(Boolean) as { icon: LucideIcon; label: string; value: string }[];
  if (!tiles.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {tiles.map(({ icon: Icon, label, value }) => (
        <Card key={label} style={{ flexGrow: 1, flexBasis: '30%', padding: 12, borderRadius: 16 }}>
          <Icon size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
            style={{ fontFamily: font.semibold, fontSize: 17, color: c.ink, marginTop: 6, fontVariant: ['tabular-nums'] }}>{value}</Text>
          <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2 }}>{label}</Text>
        </Card>
      ))}
    </View>
  );
}

/** What the tiles don't already say, as plain bullets under the description. Never repeat a tile here. */
export function SpecBullets({ bike }: { bike: Bike }) {
  const c = useTheme();
  const items = [...comesWith(bike)];
  if (bike.colors?.length) items.push(`${bike.colors.length > 1 ? 'Colours' : 'Colour'}: ${bike.colors.join(', ')}`);
  if (!items.length) return null;
  return (
    <View style={{ gap: 10 }}>
      {items.map((f, i) => (
        <View key={`${i}-${f}`} style={{ flexDirection: 'row', gap: 10 }}>
          <T v="body" color={c.ink}>•</T>
          <T v="body" color={c.ink} style={{ flex: 1 }}>{f}</T>
        </View>
      ))}
    </View>
  );
}

function Ticks({ items }: { items: string[] }) {
  const c = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {items.map((f, i) => (
        <View key={`${i}-${f}`} style={{ flexDirection: 'row', gap: 10 }}>
          <Check size={18} color={c.pos} strokeWidth={2} style={{ marginTop: 2 }} />
          <T v="body" style={{ flex: 1 }}>{f}</T>
        </View>
      ))}
    </View>
  );
}

/** Quick view: everything about a bike without leaving the shop. "Choose how to pay" opens its page. */
export function BikeQuickView({ bike, onClose, onOpen }: { bike: Bike | null; onClose: () => void; onOpen: (bike: Bike) => void }) {
  const c = useTheme();
  if (!bike) return null;
  const has = comesWith(bike);
  const rating = Number(bike.rating) && bike.reviewCount ? `${Number(bike.rating)} from ${bike.reviewCount} reviews` : null;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable onPress={onClose} accessibilityLabel="Close quick view" style={{ flex: 1, backgroundColor: 'rgba(15, 16, 32, 0.5)' }} />
        <View accessibilityViewIsModal style={{ backgroundColor: c.paper, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '90%', overflow: 'hidden' }}>
          <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center', marginTop: 10 }} />
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 18, gap: 14 }}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <BikeImage uri={bike.images?.[0]} height={96} radius={16} style={{ width: 116 }} />
              <View style={{ flex: 1, alignItems: 'flex-start', gap: 5 }}>
                <T v="title2">{bike.name}</T>
                <T v="caption">{[bike.category, rating].filter(Boolean).join(' · ')}</T>
                <Chip {...stockBadgeText(bike)} />
              </View>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close"
                style={{ alignSelf: 'flex-start', width: 44, height: 44, borderRadius: 22, backgroundColor: c.stone, alignItems: 'center', justifyContent: 'center' }}>
                <X size={20} color={c.ink} strokeWidth={STROKE} />
              </Pressable>
            </View>
            {bike.description ? <T v="body" color={c.ink2}>{bike.description}</T> : null}
            <SpecTiles bike={bike} />
            {has.length ? <View style={{ gap: 10 }}><T v="headline">What it comes with</T><Ticks items={has} /></View> : null}
          </ScrollView>
          <View style={{ backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.line, paddingHorizontal: 20, paddingTop: 14, paddingBottom: Platform.OS === 'ios' ? 32 : 20, gap: 12 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontFamily: font.semibold, fontSize: 20, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(bike.price)}</Text>
              {bike.bnplEligible ? <Text style={{ fontFamily: font.regular, fontSize: 14, color: c.ink2, fontVariant: ['tabular-nums'] }}>or from {naira(fromAmount(Number(bike.price)))} {perLabel()}</Text> : null}
            </View>
            <Button title="Choose how to pay" onPress={() => onOpen(bike)} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
