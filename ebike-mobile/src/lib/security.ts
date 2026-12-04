import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';

const BIOMETRIC_KEY = 'dandoev.biometricLock';
const SEEN_PREFIX = 'dandoev.seen.';

export type BiometricKind = 'faceId' | 'touchId' | 'fingerprint' | 'face' | 'iris' | 'none';
export type Biometrics = {
  /** Hardware present and at least one biometric enrolled on the phone. */
  available: boolean;
  kind: BiometricKind;
  /** For sentences: "Face ID", "Touch ID", "fingerprint", "face unlock". */
  label: string;
  /** For buttons and titles: "Face ID", "Fingerprint", "Face unlock". */
  title: string;
  isFace: boolean;
};

/**
 * What this phone actually uses to unlock.
 *  - iOS: Face ID on Face ID iPhones, Touch ID otherwise.
 *  - Android: fingerprint whenever the phone has a sensor (it's the strong,
 *    standard option); face or iris only on phones that have no fingerprint.
 * Android doesn't say which one the person enrolled, so when several exist
 * the system prompt itself lets them use any enrolled method.
 */
export async function biometrics(): Promise<Biometrics> {
  let hardware = false;
  let enrolled = false;
  let types: LocalAuthentication.AuthenticationType[] = [];
  try {
    [hardware, enrolled, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
  } catch {
    // Treated as unavailable.
  }

  const { FINGERPRINT, FACIAL_RECOGNITION, IRIS } = LocalAuthentication.AuthenticationType;
  let kind: BiometricKind = 'none';
  if (Platform.OS === 'ios') {
    kind = types.includes(FACIAL_RECOGNITION) ? 'faceId' : types.includes(FINGERPRINT) ? 'touchId' : 'none';
  } else {
    kind = types.includes(FINGERPRINT) ? 'fingerprint' : types.includes(FACIAL_RECOGNITION) ? 'face' : types.includes(IRIS) ? 'iris' : 'none';
  }

  const labels: Record<BiometricKind, [string, string]> = {
    faceId: ['Face ID', 'Face ID'],
    touchId: ['Touch ID', 'Touch ID'],
    fingerprint: ['fingerprint', 'Fingerprint'],
    face: ['face unlock', 'Face unlock'],
    iris: ['iris scan', 'Iris scan'],
    none: ['biometrics', 'Biometrics'],
  };
  const [label, title] = labels[kind];
  return { available: hardware && enrolled && kind !== 'none', kind, label, title, isFace: kind === 'faceId' || kind === 'face' };
}

export async function authenticate(reason: string): Promise<boolean> {
  const res = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: 'Use password',
    // The app has its own password fallback, so don't offer the phone PIN.
    disableDeviceFallback: true,
    fallbackLabel: '',
  });
  return res.success;
}

export async function isBiometricLockOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(BIOMETRIC_KEY)) === '1';
}

export async function setBiometricLock(on: boolean) {
  await AsyncStorage.setItem(BIOMETRIC_KEY, on ? '1' : '0');
}

/** One-time prompts (biometric offer, notification explainer). */
export async function hasSeen(key: string) {
  return (await AsyncStorage.getItem(SEEN_PREFIX + key)) === '1';
}
export async function markSeen(key: string) {
  await AsyncStorage.setItem(SEEN_PREFIX + key, '1');
}
