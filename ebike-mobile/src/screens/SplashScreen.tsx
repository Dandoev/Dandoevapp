import React, { useEffect, useRef } from 'react';
import { Animated, Image, StatusBar, StyleSheet, Text, View } from 'react-native';
import { HeroBackground } from '../components/ui';
import { font, heroBase } from '../theme';

/** 3.1 Splash — app icon on the soft-black hero, held only while the app loads. */
export default function SplashScreen() {
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start();
  }, [fade]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <HeroBackground />
      <Animated.View style={[styles.center, { opacity: fade }]}>
        <View style={styles.icon}>
          <Image source={require('../../assets/logo-mark.png')} style={{ width: 74, height: 74 }} resizeMode="contain" />
        </View>
        <Text style={styles.word}>DANDOEV</Text>
      </Animated.View>
      <Text style={styles.tag}>Ride now. Pay as you go.</Text>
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
  // Echoes the logo's wordmark: bold, widely spaced capitals.
  word: { marginTop: 28, color: '#FFFFFF', fontFamily: font.bold, fontSize: 17, letterSpacing: 5 },
  tag: { position: 'absolute', bottom: 64, left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.45)', fontFamily: font.regular, fontSize: 13 },
});
