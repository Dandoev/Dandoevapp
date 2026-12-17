import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { supabase } from './supabase';
import { apiUrl } from './config';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type PushPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

/** Current permission, without asking. */
export async function pushPermission(): Promise<PushPermission> {
  if (!Device.isDevice) return 'unsupported';
  const { status, canAskAgain } = await Notifications.getPermissionsAsync();
  if (status === 'granted') return 'granted';
  return status === 'undetermined' || canAskAgain ? 'undetermined' : 'denied';
}

/**
 * Shows the system prompt. Called from the notification explainer screen,
 * so the customer knows why before the OS asks.
 */
export async function requestPushPermission(): Promise<boolean> {
  if (!Device.isDevice) return false;
  const { status } = await Notifications.requestPermissionsAsync();
  if (status === 'granted') {
    await registerPushToken();
    return true;
  }
  return false;
}

/**
 * Home: the phone's own "Allow notifications?" prompt, once per install, so payment
 * reminders and alerts reach the customer (there is no notifications screen after sign-up).
 */
export async function askForNotificationsOnce(): Promise<void> {
  try {
    const { hasSeen, markSeen } = await import('./security');
    if (await hasSeen('NotificationPermission')) return;
    if ((await pushPermission()) !== 'undetermined') return;
    await markSeen('NotificationPermission');
    await requestPushPermission();
  } catch {
    // Never stop Home over this.
  }
}

/** Sends this device's push token to the server, if permission was already given. Never prompts. */
export async function registerPushToken(): Promise<void> {
  try {
    if (!Device.isDevice) return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Payments and orders',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
      });
    }
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    // The phone's own Apple (APNs) or Google (FCM) token: the server sends to Apple and
    // Google directly, so no Expo account or project ID is needed.
    // Android needs google-services.json; iPhone needs the Push Notifications capability.
    const device = await Notifications.getDevicePushTokenAsync();
    const token = typeof device.data === 'string' ? device.data : String(device.data);
    const platform = Platform.OS === 'ios' ? (__DEV__ ? 'apns-sandbox' : 'apns') : 'fcm';

    await fetch(apiUrl('/api/user/push-token'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ token, platform }),
    });
  } catch (error) {
    console.warn('Push registration failed', error);
  }
}

/**
 * Registers the push token at launch and after each sign-in, when permission
 * has already been given. Asking for permission is left to the explainer screen.
 */
export function usePushNotifications() {
  useEffect(() => {
    registerPushToken();
    const { data: sub } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN') registerPushToken();
    });
    return () => sub.subscription.unsubscribe();
  }, []);
}
