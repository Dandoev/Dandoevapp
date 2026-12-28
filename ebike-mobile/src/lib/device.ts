import { Platform } from 'react-native';
import * as Device from 'expo-device';
import Constants from 'expo-constants';

/** e.g. "Pixel 7" or "iPhone 15". Matches how the server labels app sign-ins. */
export const deviceName = Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android');

/**
 * Sent as User-Agent on API calls so sign-in activity can say which phone
 * signed in: "DandoEv/1.0.0 (Android 14; Pixel 7)".
 */
export const userAgent = `DandoEv/${Constants.expoConfig?.version ?? '1.0.0'} (${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Device.osVersion ?? ''}; ${deviceName})`;

/** Sent with an application, so staff can see which phone it came from. */
export const applicantDevice = {
  brand: Device.manufacturer ?? undefined,
  model: deviceName,
  os: `${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Device.osVersion ?? ''}`.trim(),
  appVersion: Constants.expoConfig?.version,
};

/** The label the server gives this device in sign-in activity. */
export const thisDeviceLabel = `${deviceName} · DandoEv app`;
