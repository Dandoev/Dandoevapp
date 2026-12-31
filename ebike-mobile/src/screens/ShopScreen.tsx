import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Info, Search, ShoppingCart } from 'lucide-react-native';
import { Button, Chip, Card, ErrorState, LargeTitle, Pad, Pill, Screen, Skeleton, SafeTop, STROKE, T } from '../components/ui';
import { font, GUTTER, useTheme } from '../theme';
import { TurningBike } from '../components/Bike3D';
import { BikeQuickView } from '../components/BikeSpecs';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { everyLabel, fromAmount, useLoanTerms } from '../lib/bnpl';
import { useCart } from '../lib/cart';
import { stockBadgeText, useLiveBikes } from '../lib/stockStream';
import { naira } from '../lib/format';
import { useFocusEffect, useIsVisible, useNav } from '../navigation';
import type { Bike } from '../lib/types';

const EMPTY_BIKES: Bike[] = [];
/** Height of a bike's picture on its card. */
const PICTURE = 230;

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

  // Only the bikes on the screen are drawn in 3D: each one costs memory. Worked out once scrolling settles.
  const visible = useIsVisible();
  const { height: screenHeight } = useWindowDimensions();
  const [near, setNear] = useState<string[]>([]);
  const tops = useRef<Record<string, number>>({});
  const listTop = useRef(0);
  const scrollY = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settled = useRef(() => {});
  settled.current = () => {
    const ids = list.filter(b => {
      const top = listTop.current + (tops.current[b.id] ?? Infinity) - scrollY.current;
      return top < screenHeight && top + PICTURE > 0;
    }).map(b => b.id);
    setNear(was => (was.join() === ids.join() ? was : ids));
  };
  const look = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => settled.current(), 120);
  };
  const shown = list.map(b => b.id).join();
  useEffect(look, [shown, screenHeight]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Screen refresh={<RefreshControl refreshing={bikes.refreshing} onRefresh={bikes.refresh} />}
      onScrollTo={y => { scrollY.current = y; look(); }}>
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

      <View onLayout={e => { listTop.current = e.nativeEvent.layout.y; look(); }} style={{ paddingHorizontal: GUTTER, marginTop: 18, gap: 12 }}>
        {bikes.loading ? (
          <>
            <Card style={{ overflow: 'hidden' }}><Skeleton w="100%" h={PICTURE} r={0} /><View style={{ padding: 18 }}><Skeleton w={120} h={14} /><Skeleton w={180} h={10} style={{ marginTop: 8 }} /></View></Card>
            <Card style={{ overflow: 'hidden' }}><Skeleton w="100%" h={PICTURE} r={0} /><View style={{ padding: 18 }}><Skeleton w={120} h={14} /></View></Card>
          </>
        ) : bikes.error && !bikes.data ? (
          <ErrorState title="Couldn't load bikes" message={bikes.error.message} onRetry={bikes.refresh} />
        ) : !list.length ? (
          <Card style={{ padding: 28, alignItems: 'center' }}>
            <T v="headline">{query || category !== 'All' ? 'No bikes match' : 'No bikes available right now'}</T>
            <T v="caption" style={{ marginTop: 6, textAlign: 'center' }}>{query || category !== 'All' ? 'Try a different search or category.' : 'New stock is on its way. Check back soon.'}</T>
          </Card>
        ) : (
          <>
            {list.map(b => (
              <View key={b.id} onLayout={e => { tops.current[b.id] = e.nativeEvent.layout.y; look(); }}>
                <Card style={{ overflow: 'hidden' }} onPress={() => nav.push('BikeDetail', { bike: b })}>
                  <TurningBike bike={b} height={PICTURE} near={near.includes(b.id)} playing={visible && !quick} />
                  <View style={{ padding: 18, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <T v="headline">{b.name}</T>
                      <T v="caption" tabular style={{ marginTop: 2 }}>{naira(b.price)}{b.rangeKm ? ` · ${b.rangeKm} km range` : ''}</T>
                      <View style={{ alignSelf: 'flex-start', marginTop: 8 }}>
                        <Chip {...stockBadgeText(b)} />
                      </View>
                    </View>
                    <PerPayment price={Number(b.price)} />
                  </View>
                  <View style={{ paddingHorizontal: 18, paddingBottom: 18 }}>
                    <Button small variant="secondary" icon={Info} title="Quick view" onPress={() => setQuick(b)} />
                  </View>
                </Card>
              </View>
            ))}
          </>
        )}
      </View>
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
      <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>{everyLabel()}</Text>
    </View>
  );
}
