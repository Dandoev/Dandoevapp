import React from 'react';
import { Image, StatusBar, Text, View } from 'react-native';
import { Button, HeroBackground, SafeBottom, SafeTop } from '../components/ui';
import { font, GUTTER, heroBase } from '../theme';
import { useIsVisible, useNav } from '../navigation';

/** 3.2 Welcome — soft black with a faint brand glow, a real bike and one promise. */
export default function WelcomeScreen() {
  const nav = useNav();
  return (
    <View style={{ flex: 1, backgroundColor: heroBase }}>
      {useIsVisible() ? <StatusBar barStyle="light-content" translucent backgroundColor="transparent" /> : null}
      <HeroBackground />
      <SafeTop>
        <Text style={{ marginLeft: GUTTER, marginTop: 12, fontFamily: font.semibold, fontSize: 13, letterSpacing: 2.3, color: '#FFFFFF' }}>DANDOEV</Text>
      </SafeTop>
      <View style={{ flex: 1.1, marginHorizontal: GUTTER, marginTop: 18, borderRadius: 28, backgroundColor: '#ECEAE5', overflow: 'hidden' }}>
        <Image
          source={require('../../assets/welcome-bike.png')}
          resizeMode="contain"
          style={{ flex: 1, width: '92%', alignSelf: 'center', mixBlendMode: 'multiply' } as any}
        />
      </View>
      <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 28 }}>
        <Text style={{ fontFamily: font.semibold, fontSize: 34, lineHeight: 40, letterSpacing: -0.85, color: '#FFFFFF' }}>
          {'Own your ride.\nPay as you go.'}
        </Text>
        <Text style={{ fontFamily: font.regular, fontSize: 16, lineHeight: 23, color: 'rgba(255,255,255,0.7)', marginTop: 12 }}>
          An e‑bike for your deliveries. Pay small every week, no down payment.
        </Text>
        <View style={{ flex: 1 }} />
        <SafeBottom min={24}>
          <Button variant="onDark" title="Get started" onPress={() => nav.push('SignUp')} />
          <Button variant="ghostDark" title="I already have an account" onPress={() => nav.push('SignIn')} style={{ marginTop: 10 }} />
        </SafeBottom>
      </View>
    </View>
  );
}
