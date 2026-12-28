import React, { useState } from 'react';
import { ActivityIndicator, Linking, Text } from 'react-native';
import { Check, MapPin } from 'lucide-react-native';
import { Cell, Group } from './ui';
import { font, useTheme } from '../theme';
import { captureLocation, placeName, type CapturedLocation, type LocationProblem } from '../lib/location';

const HELP: Record<LocationProblem, string> = {
  denied: 'You chose not to share it.',
  blocked: 'Location is off for DandoEv on this phone.',
  off: "Your phone's location is off. Turn it on, then tap to try again.",
  failed: "We couldn't find your location. Move near a window or go outside, then tap to try again.",
};

/** Asks for the phone's location once, when tapped, and says what happened. */
export function LocationRow({ location, onLocation, onProblem, hint }: {
  location: CapturedLocation | null; onLocation: (v: CapturedLocation) => void | Promise<void>; onProblem?: () => void; hint: string;
}) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LocationProblem | null>(null);
  const [place, setPlace] = useState<string | null>(null);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await captureLocation(20_000);
      if ('problem' in r) {
        setProblem(r.problem);
        onProblem?.();
        return;
      }
      setProblem(null);
      await onLocation(r.location);
      placeName(r.location).then(setPlace);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Group style={{ marginTop: 12 }}>
        <Cell
          leading={location ? <Check size={18} color={c.pos} strokeWidth={2.2} /> : <MapPin size={18} color={c.brandOnSurface} />}
          title={location ? 'Location added' : 'Share my location'}
          subtitle={busy ? 'Finding your location…' : location ? place ?? undefined : problem ? HELP[problem] : hint}
          right={busy ? <ActivityIndicator /> : undefined}
          chevron={!location && !busy}
          onPress={location ? undefined : share}
        />
      </Group>
      {problem === 'blocked' && !location ? (
        <Text onPress={() => Linking.openSettings()} accessibilityRole="button" style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface, marginTop: 10 }}>Open phone settings</Text>
      ) : null}
    </>
  );
}
