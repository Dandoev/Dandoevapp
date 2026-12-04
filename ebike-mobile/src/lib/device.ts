import { Platform } from 'react-native';
import * as Device from 'expo-device';
import Constants from 'expo-constants';

/** e.g. "Pixel 7" or "iPhone 15". Matches how the server labels app sign-ins. */
export const deviceName = Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android');

/**
 * Sent as User-Agent on API calls so sign-in activity can say which phone
 * signed in: "DandoEV/1.0.0 (Android 14; Pixel 7)".
 */
export const userAgent = `DandoEV/${Constants.expoConfig?.version ?? '1.0.0'} (${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Device.osVersion ?? ''}; ${deviceName})`;

/** The label the server gives this device in sign-in activity. */
export const thisDeviceLabel = `${deviceName} · DandoEV app`;
