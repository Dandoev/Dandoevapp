import { ActionSheetIOS, Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export type Photo = { uri: string; base64: string | null; name: string; type: string };

/** Take a photo or pick one. Asks for permission; returns null if cancelled. */
export async function getPhoto(source: 'camera' | 'library', opts: { front?: boolean; crop?: boolean } = {}): Promise<Photo | null> {
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert(source === 'camera' ? 'Camera access needed' : 'Photo access needed', 'Allow access in your phone’s settings, then try again.');
    return null;
  }
  const o: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.5,
    base64: true,
    allowsEditing: !!opts.crop,
    cameraType: opts.front ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
  };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(o) : await ImagePicker.launchImageLibraryAsync(o);
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  return { uri: a.uri, base64: a.base64 ?? null, name: a.fileName ?? `photo-${Date.now()}.jpg`, type: a.mimeType ?? 'image/jpeg' };
}

/** "Take a photo" / "Choose from photos" sheet. */
export function choosePhoto(title: string, opts: { front?: boolean; crop?: boolean } = {}): Promise<Photo | null> {
  return new Promise(resolve => {
    const run = (s: 'camera' | 'library') => getPhoto(s, opts).then(resolve, () => resolve(null));
    const labels = ['Take a photo', 'Choose from my photos'];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ title, options: [...labels, 'Cancel'], cancelButtonIndex: 2 }, i => {
        if (i === 0) run('camera'); else if (i === 1) run('library'); else resolve(null);
      });
    } else {
      Alert.alert(title, undefined, [
        { text: labels[0], onPress: () => run('camera') },
        { text: labels[1], onPress: () => run('library') },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ], { cancelable: true, onDismiss: () => resolve(null) });
    }
  });
}
