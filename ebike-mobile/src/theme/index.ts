import { useColorScheme, TextStyle } from 'react-native';

/**
 * DandoEV design tokens — see docs/design/DandoEV-Mobile-UI-Template.pdf.
 * Components read colours from `useTheme()` and never hard-code hex values,
 * so light and dark mode stay in sync.
 */
export type Palette = {
  night: string;
  brand: string;
  brandOnSurface: string; // brand colour for text/icons on the current surface
  primaryButton: string;
  tint: string;
  paper: string;
  surface: string;
  stone: string;
  line: string;
  line2: string;
  ink: string;
  ink2: string;
  ink3: string;
  pos: string;
  posTint: string;
  warn: string;
  warnTint: string;
  crit: string;
  critTint: string;
  critInk: string; // text colour inside critical-tinted banners
  tabBar: string;
  isDark: boolean;
};

export const light: Palette = {
  night: '#1C1C1F',
  brand: '#2E3192',
  brandOnSurface: '#2E3192',
  primaryButton: '#2E3192',
  tint: '#EEEEFA',
  paper: '#F6F5F2',
  surface: '#FFFFFF',
  stone: '#ECEAE5',
  line: '#E4E2DC',
  line2: '#EFEDE8',
  ink: '#15162B',
  ink2: '#5E5E6E',
  ink3: '#9494A0',
  pos: '#1E8E5E',
  posTint: '#E5F3EB',
  warn: '#A86A12',
  warnTint: '#FBF0DA',
  crit: '#C2412D',
  critTint: '#FBE8E4',
  critInk: '#8E2E20',
  tabBar: 'rgba(255,255,255,0.97)',
  isDark: false,
};

export const dark: Palette = {
  night: '#1C1C1F',
  brand: '#2E3192',
  brandOnSurface: '#9A9DF7',
  primaryButton: '#5458E0',
  tint: '#23264F',
  paper: '#121214',
  surface: '#1C1C1F',
  stone: '#26262A',
  line: '#2E2E33',
  line2: '#242428',
  ink: '#F3F3F7',
  ink2: '#A6A6AE',
  ink3: '#76767F',
  pos: '#4CC38A',
  posTint: '#14301F',
  warn: '#E3A64C',
  warnTint: '#372A12',
  crit: '#F07866',
  critTint: '#3A1C18',
  critInk: '#F5A193',
  tabBar: 'rgba(28,28,31,0.97)',
  isDark: true,
};

/**
 * Hero background: a soft black, with the brand blue only as a faint glow laid
 * over one corner (drawn with react-native-svg in HeroBackground).
 */
export const heroBase = '#1C1C1F';
export const heroGlow = '#2E3192';
/** @deprecated kept for old imports: base colour stops of the hero. */
export const heroGradient = [heroGlow, '#232329', heroBase] as const;

export function useTheme(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const font = {
  regular: 'InterTight_400Regular',
  medium: 'InterTight_500Medium',
  semibold: 'InterTight_600SemiBold',
  bold: 'InterTight_700Bold',
};

/** Type scale: size / line height, weight, tracking (letterSpacing in px). */
export const type: Record<string, TextStyle> = {
  display: { fontFamily: font.semibold, fontSize: 34, lineHeight: 40, letterSpacing: -0.85 },
  title1: { fontFamily: font.semibold, fontSize: 28, lineHeight: 34, letterSpacing: -0.56 },
  title2: { fontFamily: font.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.33 },
  headline: { fontFamily: font.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.17 },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22 },
  bodyMedium: { fontFamily: font.medium, fontSize: 15.5, lineHeight: 21 },
  callout: { fontFamily: font.medium, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  overline: { fontFamily: font.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 1, textTransform: 'uppercase' },
  amount: { fontFamily: font.semibold, fontSize: 44, lineHeight: 50, letterSpacing: -1.3, fontVariant: ['tabular-nums'] },
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 40 };
export const radius = { chip: 8, tile: 12, button: 15, card: 20, sheet: 28, pill: 999 };
export const GUTTER = 20;
