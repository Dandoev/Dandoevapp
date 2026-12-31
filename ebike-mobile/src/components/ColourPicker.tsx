import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { font, useTheme } from '../theme';

/** Dots for the usual colours; any other colour shows its name only. */
const DOTS: Record<string, string> = {
  black: '#111111', white: '#FFFFFF', grey: '#8A8F98', silver: '#C5C9CF', red: '#D92D20', blue: '#1D4ED8',
  green: '#15803D', yellow: '#FACC15', orange: '#F97316', brown: '#7C4A21',
};

/** Choose the bike's colour. With only one there is nothing to choose, so nothing shows. */
export function ColourPicker({ colours, value, onChange }: { colours: string[]; value: string | undefined; onChange: (colour: string) => void }) {
  const c = useTheme();
  if (colours.length < 2) return null;
  return (
    <View>
      <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink2 }}>Choose a colour</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {colours.map(name => {
          const on = name === value;
          const dot = DOTS[name.trim().toLowerCase()];
          return (
            <Pressable key={name} onPress={() => onChange(name)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 14,
                backgroundColor: c.surface, borderWidth: on ? 1.5 : 1, borderColor: on ? c.brandOnSurface : c.line2 }}>
              {dot ? <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: dot, borderWidth: 1, borderColor: c.line }} /> : null}
              <Text style={{ fontFamily: font.semibold, fontSize: 15, color: on ? c.brandOnSurface : c.ink }}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
