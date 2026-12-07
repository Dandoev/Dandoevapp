import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StatusBar, StyleSheet, Text, View } from 'react-native';
import { HeroBackground } from '../components/ui';
import { font, heroBase } from '../theme';

/**
 * 3.1 Splash: held only while the app loads.
 * The icon pops in and then floats gently. "DandoEv", the motto "The future is here"
 * and "Electric mobility, reimagined" float up one after another.
 * With Reduce Motion on, everything simply fades in.
 */
export default function SplashScreen() {
  const icon = useRef(new Animated.Value(0)).current;
  const word = useRef(new Animated.Value(0)).current;
  const motto = useRef(new Animated.Value(0)).current;
  const pill = useRef(new Animated.Value(0)).current;
  const bob = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let float: Animated.CompositeAnimation | null = null;
    AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((r) => {
      const rise = (v: Animated.Value, delay: number) =>
        Animated.timing(v, { toValue: 1, duration: r ? 250 : 650, delay: r ? 0 : delay, easing: Easing.out(Easing.cubic), useNativeDriver: true });
      Animated.parallel([
        r ? rise(icon, 0) : Animated.spring(icon, { toValue: 1, friction: 6, tension: 60, useNativeDriver: true }),
        rise(word, 250),
        rise(motto, 500),
        rise(pill, 750),
      ]).start();
      if (!r) {
        float = Animated.loop(Animated.sequence([
          Animated.timing(bob, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(bob, { toValue: 0, duration: 1600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ]));
        setTimeout(() => float?.start(), 700);
      }
    });
    return () => float?.stop();
  }, [icon, word, motto, pill, bob]);

  /** Fade in while floating up from a little below. */
  const floatUp = (v: Animated.Value, from = 18) => ({
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }],
  });

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <HeroBackground />
      <View style={styles.center}>
        <Animated.View
          style={[styles.icon, {
            opacity: icon,
            transform: [
              { scale: icon.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
              { translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [0, -7] }) },
            ],
          }]}>
          <Image source={require('../../assets/logo-mark.png')} style={{ width: 74, height: 74 }} resizeMode="contain" />
        </Animated.View>
        <Animated.Text style={[styles.word, floatUp(word, 24)]}>DandoEv</Animated.Text>
        <Animated.Text style={[styles.motto, floatUp(motto)]}>THE FUTURE IS HERE</Animated.Text>
        <Animated.View style={[styles.pill, floatUp(pill, 12)]}>
          <Text style={styles.pillText}>ELECTRIC MOBILITY, REIMAGINED</Text>
        </Animated.View>
      </View>
      <Animated.Text style={[styles.tag, { opacity: pill }]}>Ride now. Pay as you go.</Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: heroBase },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  icon: {
    width: 104, height: 104, borderRadius: 26, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 16 }, elevation: 8,
  },
  word: { marginTop: 28, color: '#FFFFFF', fontFamily: font.bold, fontSize: 40, letterSpacing: -0.8 },
  motto: { marginTop: 6, color: '#FFFFFF', fontFamily: font.semibold, fontSize: 14, letterSpacing: 3 },
  pill: { marginTop: 22, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 999, borderWidth: 1.5, borderColor: 'rgba(120,200,255,0.7)', backgroundColor: 'rgba(255,255,255,0.06)' },
  pillText: { color: '#8FD3FF', fontFamily: font.semibold, fontSize: 12, letterSpacing: 1.4 },
  tag: { position: 'absolute', bottom: 64, left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.45)', fontFamily: font.regular, fontSize: 13 },
});
