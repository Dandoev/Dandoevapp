import React from 'react';
import { Image, StatusBar, Text, View } from 'react-native';
import { Button, SafeTop, T } from '../components/ui';
import { font, GUTTER, useTheme } from '../theme';
import { useIsVisible, useNav } from '../navigation';

/** 3.2 Welcome — a real bike on the Stone stage and one promise. */
export default function WelcomeScreen() {
  const c = useTheme();
  const nav = useNav();
  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      {useIsVisible() ? <StatusBar barStyle="dark-content" translucent backgroundColor="transparent" /> : null}
      <View style={{ flex: 1.15, backgroundColor: '#ECEAE5' }}>
        <SafeTop>
          <Text style={{ marginLeft: GUTTER, marginTop: 12, fontFamily: font.semibold, fontSize: 13, letterSpacing: 2.3, color: '#15162B' }}>DANDOEV</Text>
        </SafeTop>
        <Image
          source={require('../../assets/welcome-bike.png')}
          resizeMode="contain"
          style={{ flex: 1, width: '92%', alignSelf: 'center', marginBottom: 20, mixBlendMode: 'multiply' } as any}
        />
      </View>
      <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 30 }}>
        <T v="display">{'Own your ride.\nPay as you go.'}</T>
        <T v="body" style={{ marginTop: 12 }}>Choose an e‑bike and spread the cost over 6 to 18 months, with no down payment.</T>
        <View style={{ flex: 1 }} />
        <View style={{ paddingBottom: 36 }}>
          <Button title="Get started" onPress={() => nav.push('SignUp')} />
          <Button variant="text" title="I already have an account" onPress={() => nav.push('SignIn')} style={{ marginTop: 6 }} />
        </View>
      </View>
    </View>
  );
}
