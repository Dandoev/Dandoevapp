import React, { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { Info, Search, ShoppingCart } from 'lucide-react-native';
import { BikeImage, Button, Chip, Card, ErrorState, LargeTitle, Pad, Pill, Screen, Skeleton, SafeTop, STROKE, T } from '../components/ui';
import { font, GUTTER, useTheme } from '../theme';
import { BikeQuickView } from '../components/BikeSpecs';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { everyLabel, fromAmount, perLabel, useLoanTerms } from '../lib/bnpl';
import { useCart } from '../lib/cart';
import { stockBadgeText, useLiveBikes } from '../lib/stockStream';
import { naira } from '../lib/format';
import { useFocusEffect, useNav } from '../navigation';
import type { Bike } from '../lib/types';

const EMPTY_BIKES: Bike[] = [];

/** 3.6 Shop — every card leads with the price per payment and live stock countdown. */
export default function ShopScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const { count: cartCount } = useCart();
  const bikes = useAsync(() => api<{ data: Bike[] }>('/api/bikes', { auth: false }).then(r => r.data ?? []));
  useFocusEffect(() => {
    if (!bikes.loading && (!bikes.data || bikes.data.length === 0)) bikes.reload();
  });
  const liveBikes = useLiveBikes(bikes.data ?? EMPTY_BIKES);
  const [quick, setQuick] = useState<Bike | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All');

  const categories = useMemo(() => ['All', ...Array.from(new Set(liveBikes.map(b => b.category).filter(Boolean) as string[]))], [liveBikes]);
  const list = liveBikes.filter(b =>
    (category === 'All' || b.category === category) &&
    (!query.trim() || `${b.name} ${b.brand} ${b.category ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())));
  const [featured, ...rest] = list;

  return (
    <Screen refresh={<RefreshControl refreshing={bikes.refreshing} onRefresh={bikes.refresh} />}>
      <SafeTop />
      <LargeTitle
        right={
          <Pressable
            onPress={() => nav.push('Cart')}
            accessibilityRole="button"
            accessibilityLabel={`Cart, ${cartCount} items`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              height: 38,
              paddingHorizontal: 12,
              borderRadius: 19,
              backgroundColor: c.tint,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <ShoppingCart size={18} color={c.brandOnSurface} strokeWidth={STROKE} />
            <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.brandOnSurface, fontVariant: ['tabular-nums'] }}>
              {cartCount > 0 ? `Cart (${cartCount})` : 'Cart'}
            </Text>
          </Pressable>
        }
      >
        Shop
      </LargeTitle>
      <Pad style={{ marginTop: 14 }}>
        <View style={{ height: 46, borderRadius: 13, backgroundColor: c.stone, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10 }}>
          <Search size={20} color={c.ink3} strokeWidth={STROKE} />
          <TextInput value={query} onChangeText={setQuery} placeholder="Search bikes" placeholderTextColor={c.ink3}
            style={{ flex: 1, fontFamily: font.regular, fontSize: 15, color: c.ink, paddingVertical: 0 }} returnKeyType="search" />
        </View>
      </Pad>
      {categories.length > 2 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: GUTTER, gap: 8, marginTop: 14 }}>
          {categories.map(cat => <Pill key={cat} label={cat} selected={cat === category} onPress={() => setCategory(cat)} />)}
        </ScrollView>
      ) : null}

      <Pad style={{ marginTop: 18, gap: 12 }}>
        {bikes.loading ? (
          <>
            <Card style={{ overflow: 'hidden' }}><Skeleton w="100%" h={196} r={0} /><View style={{ padding: 18 }}><Skeleton w={120} h={14} /><Skeleton w={180} h={10} style={{ marginTop: 8 }} /></View></Card>
            <View style={{ flexDirection: 'row', gap: 12 }}>{[0, 1].map(i => <Card key={i} style={{ flex: 1, overflow: 'hidden' }}><Skeleton w="100%" h={118} r={0} /><View style={{ padding: 14 }}><Skeleton w={80} h={12} /></View></Card>)}</View>
          </>
        ) : bikes.error && !bikes.data ? (
          <ErrorState title="Couldn't load bikes" message={bikes.error.message} onRetry={bikes.refresh} />
        ) : !featured ? (
          <Card style={{ padding: 28, alignItems: 'center' }}>
            <T v="headline">{query || category !== 'All' ? 'No bikes match' : 'No bikes available right now'}</T>
            <T v="caption" style={{ marginTop: 6, textAlign: 'center' }}>{query || category !== 'All' ? 'Try a different search or category.' : 'New stock is on its way. Check back soon.'}</T>
          </Card>
        ) : (
          <>
            <Card style={{ overflow: 'hidden' }} onPress={() => nav.push('BikeDetail', { bike: featured })}>
              <BikeImage uri={featured.images?.[0]} height={196} />
              <View style={{ padding: 18, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <T v="headline">{featured.name}</T>
                  <T v="caption" tabular style={{ marginTop: 2 }}>{naira(featured.price)}{featured.rangeKm ? ` · ${featured.rangeKm} km range` : ''}</T>
                  <View style={{ alignSelf: 'flex-start', marginTop: 8 }}>
                    <Chip {...stockBadgeText(featured)} />
                  </View>
                </View>
                <PerPayment price={Number(featured.price)} />
              </View>
              <View style={{ paddingHorizontal: 18, paddingBottom: 18 }}>
                <Button small variant="secondary" icon={Info} title="Quick view" onPress={() => setQuick(featured)} />
              </View>
            </Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {rest.map(b => {
                const badge = stockBadgeText(b);
                return (
                  <Card key={b.id} style={{ width: '47.5%', overflow: 'hidden' }} onPress={() => nav.push('BikeDetail', { bike: b })}>
                    <BikeImage uri={b.images?.[0]} height={118} />
                    <View style={{ padding: 14 }}>
                      <Text style={{ fontFamily: font.semibold, fontSize: 15, color: c.ink }} numberOfLines={1}>{b.name}</Text>
                      <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.brandOnSurface, marginTop: 3, fontVariant: ['tabular-nums'] }}>
                        {naira(fromAmount(Number(b.price)))} <Text style={{ fontFamily: font.regular, color: c.ink2 }}>{perLabel()}</Text>
                      </Text>
                      <View style={{ alignSelf: 'flex-start', marginTop: 8 }}>
                        <Chip tone={badge.tone} label={badge.label} />
                      </View>
                      <Button small variant="secondary" icon={Info} title="Quick view" onPress={() => setQuick(b)} style={{ marginTop: 12, paddingHorizontal: 8 }} />
                    </View>
                  </Card>
                );
              })}
            </View>
          </>
        )}
      </Pad>
      {/* The live bike, so its stock stays right while the sheet is open */}
      <BikeQuickView bike={quick && (liveBikes.find(b => b.id === quick.id) ?? quick)} onClose={() => setQuick(null)}
        onOpen={bike => { setQuick(null); nav.push('BikeDetail', { bike }); }} />
    </Screen>
  );
}

function PerPayment({ price }: { price: number }) {
  const c = useTheme();
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <Text style={{ fontFamily: font.semibold, fontSize: 17, color: c.brandOnSurface, fontVariant: ['tabular-nums'] }}>{naira(fromAmount(price))}</Text>
      <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>from, {everyLabel()}</Text>
    </View>
  );
}
