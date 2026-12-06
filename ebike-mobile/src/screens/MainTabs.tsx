import React, { useState } from 'react';
import { readDraft, writeDraft } from '../lib/resume';
import { TabContext } from '../tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bike, House, Lock, Receipt, User, LucideIcon } from 'lucide-react-native';
import { font, useTheme } from '../theme';
import { TabName, useIsVisible, useParams, VisibleContext } from '../navigation';
import HomeScreen from './HomeScreen';
import ShopScreen from './ShopScreen';
import PaymentsScreen from './PaymentsScreen';
import SavingsScreen from './SavingsScreen';
import ProfileScreen from './ProfileScreen';
import { SecurityCheck } from '../components/SecurityCheck';
import { SafeBottom } from '../components/ui';

const TABS: { name: TabName; icon: LucideIcon; screen: React.ComponentType }[] = [
  { name: 'Home', icon: House, screen: HomeScreen },
  { name: 'Shop', icon: Bike, screen: ShopScreen },
  { name: 'Payments', icon: Receipt, screen: PaymentsScreen },
  { name: 'Savings', icon: Lock, screen: SavingsScreen },
  { name: 'Profile', icon: User, screen: ProfileScreen },
];


/** Root of the signed-in app: five tabs, each kept mounted so they keep their scroll and data. */
export default function MainTabs() {
  const params = useParams<'Main'>();
  const stackVisible = useIsVisible();
  // A tab asked for wins; otherwise the one they were on before the phone closed the app.
  const [tab, setTab] = useState<TabName>(() => params?.tab ?? readDraft<TabName>('main.tab') ?? 'Home');
  const [visited, setVisited] = useState<Set<TabName>>(() => new Set([tab]));
  const select = (t: TabName) => { setTab(t); writeDraft('main.tab', t); setVisited(v => new Set(v).add(t)); };

  return (
    <TabContext.Provider value={{ tab, setTab: select }}>
      <View style={{ flex: 1 }}>
        {TABS.map(t => (visited.has(t.name) ? (
          <View key={t.name} style={[StyleSheet.absoluteFill, t.name !== tab && { display: 'none' }]}>
            <VisibleContext.Provider value={stackVisible && t.name === tab}>
              <t.screen />
            </VisibleContext.Provider>
          </View>
        ) : null))}
      </View>
      <TabBar tab={tab} onSelect={select} />
      <SecurityCheck />
    </TabContext.Provider>
  );
}

function TabBar({ tab, onSelect }: { tab: TabName; onSelect: (t: TabName) => void }) {
  const c = useTheme();
  return (
    <View style={{ backgroundColor: c.tabBar, borderTopWidth: 1, borderTopColor: c.line2 }}>
      <SafeBottom>
        <View style={{ flexDirection: 'row', paddingTop: 9, paddingBottom: 6, paddingHorizontal: 6 }} accessibilityRole="tablist">
          {TABS.map(t => {
            const on = t.name === tab;
            const color = on ? c.brandOnSurface : c.ink3;
            return (
              <Pressable key={t.name} onPress={() => onSelect(t.name)} style={{ flex: 1, alignItems: 'center', gap: 4 }}
                accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t.name}>
                <t.icon size={24} color={color} strokeWidth={on ? 1.9 : 1.6} />
                <Text style={{ fontFamily: font.medium, fontSize: 10.5, color }}>{t.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeBottom>
    </View>
  );
}
