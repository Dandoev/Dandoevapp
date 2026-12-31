import React, { useState } from 'react';
import {
  ActivityIndicator, Image, Platform, Pressable, RefreshControlProps, ScrollView, StatusBar,
  StyleProp, StyleSheet, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Check, ChevronLeft, ChevronRight, Eye, EyeOff, X, LucideIcon } from 'lucide-react-native';
import { font, GUTTER, heroBase, heroGlow, Palette, radius, type, useTheme } from '../theme';
import { assetUrl } from '../lib/api';
import { useIsVisible } from '../navigation';

export const STROKE = 1.6;

/* ------------------------------------------------------------------ Text */

type Variant = keyof typeof type;
export function T({ v = 'body', color, style, children, numberOfLines, tabular }: {
  v?: Variant; color?: string; style?: StyleProp<TextStyle>; children: React.ReactNode; numberOfLines?: number; tabular?: boolean;
}) {
  const c = useTheme();
  const defaultColor = v === 'body' || v === 'caption' ? c.ink2 : v === 'overline' ? c.ink3 : c.ink;
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[type[v], { color: color ?? defaultColor }, tabular && { fontVariant: ['tabular-nums'] }, style]}
    >
      {children}
    </Text>
  );
}

/* ---------------------------------------------------------------- Screen */

/**
 * Standard screen: Paper background, safe-area top, optional scroll,
 * optional sticky footer (primary action) and bottom tab bar slot.
 */
export function Screen({ children, scroll = true, footer, tabBar, topBar, refresh, contentStyle, statusBar = 'auto', bg, onScrollTo }: {
  children: React.ReactNode;
  scroll?: boolean;
  footer?: React.ReactNode;
  tabBar?: React.ReactNode;
  topBar?: React.ReactNode;
  refresh?: React.ReactElement<RefreshControlProps>;
  contentStyle?: StyleProp<ViewStyle>;
  statusBar?: 'auto' | 'light';
  bg?: string;
  /** Told how far down the page is as it scrolls. */
  onScrollTo?: (y: number) => void;
}) {
  const c = useTheme();
  const visible = useIsVisible();
  const barStyle = statusBar === 'light' || c.isDark ? 'light-content' : 'dark-content';
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[{ paddingBottom: 32 }, contentStyle]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={refresh}
      onScroll={onScrollTo ? e => onScrollTo(e.nativeEvent.contentOffset.y) : undefined}
      scrollEventThrottle={32}
    >
      {children}
    </ScrollView>
  ) : <View style={[{ flex: 1 }, contentStyle]}>{children}</View>;

  return (
    <View style={{ flex: 1, backgroundColor: bg ?? c.paper }}>
      {visible ? <StatusBar barStyle={barStyle} translucent backgroundColor="transparent" /> : null}
      {topBar ? <SafeTop>{topBar}</SafeTop> : null}
      <View style={{ flex: 1 }}>{body}</View>
      {footer ? <Footer>{footer}</Footer> : null}
      {tabBar}
    </View>
  );
}

/** Pads content below the status bar / notch. */
export function SafeTop({ children, style }: { children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  // Real notch / status-bar height on every phone (falls back to the Android status bar height).
  const top = insets.top || (Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 20);
  return <View style={[{ paddingTop: top }, style]}>{children}</View>;
}

/** Pads content above the home indicator / Android navigation bar. */
export function SafeBottom({ children, style, min = 0 }: { children?: React.ReactNode; style?: StyleProp<ViewStyle>; min?: number }) {
  const insets = useSafeAreaInsets();
  return <View style={[{ paddingBottom: Math.max(insets.bottom, min) }, style]}>{children}</View>;
}

function Footer({ children }: { children: React.ReactNode }) {
  const c = useTheme();
  return (
    <View style={{ backgroundColor: c.paper, paddingHorizontal: GUTTER, paddingTop: 12 }}>
      <SafeBottom min={16}><View style={{ paddingBottom: 8, gap: 6 }}>{children}</View></SafeBottom>
    </View>
  );
}

export const Pad = ({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ paddingHorizontal: GUTTER }, style]}>{children}</View>
);

/* ---------------------------------------------------------------- TopBar */

export function TopBar({ title, onBack, onClose, right }: { title?: string; onBack?: () => void; onClose?: () => void; right?: React.ReactNode }) {
  const c = useTheme();
  return (
    <View style={s.topbar}>
      <View style={{ width: 64, alignItems: 'flex-start' }}>
        {onBack ? <IconButton icon={ChevronLeft} onPress={onBack} label="Back" /> : onClose ? <IconButton icon={X} onPress={onClose} label="Close" /> : null}
      </View>
      <Text style={[type.headline, { color: c.ink, fontSize: 16, flex: 1, textAlign: 'center' }]} numberOfLines={1}>{title}</Text>
      <View style={{ width: 64, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

export function IconButton({ icon: Icon, onPress, label, filled, color, size = 22 }: { icon: LucideIcon; onPress?: () => void; label: string; filled?: boolean; color?: string; size?: number }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [s.iconBtn, filled && { backgroundColor: c.surface, borderWidth: 1, borderColor: c.line2 }, pressed && { opacity: 0.6 }]}
    >
      <Icon size={size} color={color ?? c.ink} strokeWidth={STROKE} />
    </Pressable>
  );
}

export function LargeTitle({ children, right }: { children: string; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: GUTTER, paddingTop: 8, paddingBottom: 4 }}>
      <T v="display" style={{ flex: 1 }}>{children}</T>
      {right}
    </View>
  );
}

/* ---------------------------------------------------------------- Button */

type BtnVariant = 'primary' | 'secondary' | 'text' | 'destructive' | 'destructiveSolid' | 'onDark' | 'ghostDark';
export function Button({ title, onPress, variant = 'primary', icon: Icon, loading, disabled, small, style }: {
  title: string; onPress?: () => void; variant?: BtnVariant; icon?: LucideIcon; loading?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = useTheme();
  const map: Record<BtnVariant, { bg: string; fg: string; border?: string }> = {
    primary: { bg: c.primaryButton, fg: '#FFFFFF' },
    secondary: { bg: c.surface, fg: c.ink, border: c.line },
    text: { bg: 'transparent', fg: c.brandOnSurface },
    destructive: { bg: c.critTint, fg: c.crit },
    destructiveSolid: { bg: c.crit, fg: '#FFFFFF' },
    onDark: { bg: '#FFFFFF', fg: '#0E0F2A' },
    ghostDark: { bg: 'rgba(255,255,255,0.1)', fg: '#FFFFFF', border: 'rgba(255,255,255,0.12)' },
  };
  const m = map[variant];
  const off = disabled || loading;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      style={({ pressed }) => [
        s.btn,
        small && s.btnSmall,
        variant === 'text' && { height: 44 },
        { backgroundColor: m.bg },
        m.border ? { borderWidth: 1, borderColor: m.border } : null,
        disabled && { opacity: 0.38 },
        pressed && !off && { opacity: 0.82 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={m.fg} /> : (
        <>
          {Icon ? <Icon size={small ? 16 : 18} color={m.fg} strokeWidth={1.8} /> : null}
          <Text style={{ fontFamily: font.semibold, fontSize: small ? 14 : 16, color: m.fg, letterSpacing: -0.1 }}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

/* ----------------------------------------------------------------- Field */

export function Field({ label, error, helper, prefix, right, secure, style, ref, ...input }: TextInputProps & {
  label?: string; error?: string | null; helper?: string; prefix?: React.ReactNode; right?: React.ReactNode; secure?: boolean; ref?: React.Ref<TextInput>;
}) {
  const c = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const borderColor = error ? c.crit : focused ? c.brandOnSurface : c.line;
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Text style={[type.caption, { fontFamily: font.medium, color: c.ink2, marginBottom: 8 }]}>{label}</Text> : null}
      <View style={[s.field, { backgroundColor: c.surface, borderColor, borderWidth: focused || error ? 1.5 : 1 }]}>
        {prefix ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>{prefix}<View style={{ width: 1, height: 22, backgroundColor: c.line }} /></View> : null}
        <TextInput
          ref={ref}
          {...input}
          secureTextEntry={secure ? hidden : input.secureTextEntry}
          onFocus={e => { setFocused(true); input.onFocus?.(e); }}
          onBlur={e => { setFocused(false); input.onBlur?.(e); }}
          placeholderTextColor={c.ink3}
          style={[{ flex: 1, fontFamily: font.regular, fontSize: 16, color: c.ink, paddingVertical: 0 }, style]}
        />
        {secure ? (
          <Pressable onPress={() => setHidden(h => !h)} hitSlop={10} accessibilityLabel={hidden ? 'Show password' : 'Hide password'}>
            {hidden ? <Eye size={20} color={c.ink3} strokeWidth={STROKE} /> : <EyeOff size={20} color={c.ink3} strokeWidth={STROKE} />}
          </Pressable>
        ) : right}
      </View>
      {error ? <Text style={[type.caption, { color: c.crit, marginTop: 7 }]}>{error}</Text>
        : helper ? <Text style={[type.caption, { fontSize: 12, color: c.ink2, marginTop: 7 }]}>{helper}</Text> : null}
    </View>
  );
}

/* ------------------------------------------------------------ Status chip */

export type Tone = 'pos' | 'warn' | 'crit' | 'info' | 'neu';
export function toneColors(c: Palette, tone: Tone) {
  return {
    pos: { bg: c.posTint, fg: c.pos },
    warn: { bg: c.warnTint, fg: c.warn },
    crit: { bg: c.critTint, fg: c.crit },
    info: { bg: c.tint, fg: c.brandOnSurface },
    neu: { bg: c.stone, fg: c.ink2 },
  }[tone];
}

export function Chip({ label, tone = 'neu', dot = true }: { label: string; tone?: Tone; dot?: boolean }) {
  const c = useTheme();
  const t = toneColors(c, tone);
  return (
    <View style={[s.chip, { backgroundColor: t.bg }]}>
      {dot ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.fg }} /> : null}
      <Text style={{ fontFamily: font.semibold, fontSize: 12, color: t.fg }}>{label}</Text>
    </View>
  );
}

/** Selectable pill (filters, employment type, amount presets). */
export function Pill({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={[s.pill, selected ? { backgroundColor: c.ink } : { backgroundColor: c.surface, borderWidth: 1, borderColor: c.line }]}
    >
      <Text style={{ fontFamily: selected ? font.semibold : font.medium, fontSize: 14, color: selected ? c.paper : c.ink }}>{label}</Text>
    </Pressable>
  );
}

/* --------------------------------------------------------- Cards & lists */

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const c = useTheme();
  const base = [s.card, { backgroundColor: c.surface, borderColor: c.line2 }, !c.isDark && s.cardShadow, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return <Pressable onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>{children}</Pressable>;
}

export function Group({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[s.group, { backgroundColor: c.surface, borderColor: c.line2 }, style]}>
      {items.map((child, i) => (
        <View key={i}>
          {i > 0 ? <View style={{ height: 1, backgroundColor: c.line2, marginLeft: React.isValidElement(child) && (child.props as any).icon ? 70 : 16 }} /> : null}
          {child}
        </View>
      ))}
    </View>
  );
}

export function IconTile({ icon: Icon, tone = 'info', size = 40 }: { icon: LucideIcon; tone?: Tone; size?: number }) {
  const c = useTheme();
  const t = tone === 'neu' ? { bg: c.stone, fg: c.ink } : toneColors(c, tone);
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={size * 0.5} color={t.fg} strokeWidth={STROKE} />
    </View>
  );
}

export function Cell({ icon, tone, title, subtitle, right, chevron, onPress, titleColor, leading }: {
  icon?: LucideIcon; tone?: Tone; title: string; subtitle?: string; right?: React.ReactNode; chevron?: boolean;
  onPress?: () => void; titleColor?: string; leading?: React.ReactNode;
}) {
  const c = useTheme();
  const content = (
    <>
      {leading ?? (icon ? <IconTile icon={icon} tone={tone} /> : null)}
      <View style={{ flex: 1 }}>
        <Text style={[type.bodyMedium, { color: titleColor ?? c.ink }]}>{title}</Text>
        {subtitle ? <Text style={[type.caption, { color: c.ink2, marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {right}
      {chevron ? <ChevronRight size={20} color={c.isDark ? '#4A4C66' : '#BDBCC4'} strokeWidth={STROKE} /> : null}
    </>
  );
  if (!onPress) return <View style={s.cell}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.cell, pressed && { backgroundColor: c.line2 }]}>
      {content}
    </Pressable>
  );
}

/** Label / value row used in breakdowns and receipts. */
export function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 11, gap: 12 }}>
      <Text style={[type.body, { color: bold ? c.ink : c.ink2, fontFamily: bold ? font.semibold : font.regular }]}>{label}</Text>
      <Text style={[type.body, { color: c.ink, fontFamily: bold ? font.semibold : font.medium, fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
}

export const Hairline = ({ style }: { style?: StyleProp<ViewStyle> }) => {
  const c = useTheme();
  return <View style={[{ height: 1, backgroundColor: c.line }, style]} />;
};

/* -------------------------------------------------------------- Progress */

export function ProgressBar({ value, color, track, height = 6 }: { value: number; color?: string; track?: string; height?: number }) {
  const c = useTheme();
  const pct = Math.max(0, Math.min(100, value));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: track ?? (c.isDark ? '#2A2C44' : c.stone), overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: '100%', borderRadius: height / 2, backgroundColor: color ?? (c.isDark ? '#8E92F2' : c.brand) }} />
    </View>
  );
}

export function ProgressRing({ value, size = 108, stroke = 10, children }: { value: number; size?: number; stroke?: number; children?: React.ReactNode }) {
  const c = useTheme();
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.stone} strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.brandOnSurface} strokeWidth={stroke} fill="none"
          strokeLinecap="round" strokeDasharray={`${(pct / 100) * circ} ${circ}`} />
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>{children}</View>
    </View>
  );
}

/** Segmented step indicator for multi-step flows. */
export function StepBar({ total, current }: { total: number; current: number }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4 }} accessibilityLabel={`Step ${current} of ${total}`}>
      {Array.from({ length: total }).map((_, i) => (
        <View key={i} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: i < current ? c.brandOnSurface : c.line }} />
      ))}
    </View>
  );
}

export function Segmented<V extends string | number>({ options, value, onChange }: { options: { label: string; value: V }[]; value: V; onChange: (v: V) => void }) {
  const c = useTheme();
  return (
    <View style={[s.seg, { backgroundColor: c.stone }]}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable key={String(o.value)} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={[s.segItem, on && { backgroundColor: c.isDark ? '#2C2E48' : '#FFFFFF', ...(c.isDark ? {} : s.segShadow) }]}>
            <Text style={{ fontFamily: on ? font.semibold : font.medium, fontSize: 14, color: on ? c.ink : c.ink2 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  const c = useTheme();
  return (
    <Pressable onPress={() => onChange(!checked)} accessibilityRole="checkbox" accessibilityState={{ checked }} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <View style={[s.check, checked ? { backgroundColor: c.brandOnSurface } : { borderWidth: 1.5, borderColor: '#CFCDC7' }]}>
        {checked ? <Check size={14} color={c.isDark ? '#0E0F2A' : '#FFFFFF'} strokeWidth={2.6} /> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/* --------------------------------------------------------------- Banners */

export function Banner({ tone = 'info', icon: Icon, title, children, action }: { tone?: Tone; icon?: LucideIcon; title?: string; children?: React.ReactNode; action?: React.ReactNode }) {
  const c = useTheme();
  const t = toneColors(c, tone);
  const textColor = tone === 'crit' ? c.critInk : tone === 'info' ? c.ink : t.fg;
  return (
    <View style={[s.banner, { backgroundColor: t.bg }]}>
      {Icon ? <Icon size={20} color={t.fg} strokeWidth={STROKE} style={{ marginTop: 1 }} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text style={{ fontFamily: font.semibold, fontSize: 14, color: textColor, lineHeight: 19 }}>{title}</Text> : null}
        {children ? <Text style={{ fontFamily: font.regular, fontSize: 13.5, color: textColor, lineHeight: 19 }}>{children}</Text> : null}
        {action}
      </View>
    </View>
  );
}

/** Small inline note with an icon, e.g. under forms. */
export function Note({ icon: Icon, children, iconColor }: { icon: LucideIcon; children: React.ReactNode; iconColor?: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
      <Icon size={18} color={iconColor ?? c.brandOnSurface} strokeWidth={STROKE} style={{ marginTop: 1 }} />
      <Text style={[type.caption, { flex: 1, color: c.ink2, lineHeight: 19 }]}>{children}</Text>
    </View>
  );
}

export function Skeleton({ w, h, r = 6, style }: { w: number | `${number}%`; h: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  return <View style={[{ width: w, height: h, borderRadius: r, backgroundColor: c.stone }, style]} />;
}

export function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  const c = useTheme();
  return (
    <Card style={{ padding: 28, alignItems: 'center' }}>
      <T v="headline" style={{ textAlign: 'center' }}>{title}</T>
      <T v="caption" style={{ textAlign: 'center', marginTop: 6 }}>{message}</T>
      {onRetry ? <Button small variant="secondary" title="Try again" onPress={onRetry} style={{ marginTop: 18, alignSelf: 'center' }} /> : null}
    </Card>
  );
}

/* ----------------------------------------------------------- Status hero */

/** Big centred icon + title + text for result and status screens. */
export function StatusHeader({ icon: Icon, tone = 'info', title, children, align = 'left' }: { icon: LucideIcon; tone?: Tone; title: string; children?: React.ReactNode; align?: 'left' | 'center' }) {
  const c = useTheme();
  const t = tone === 'neu' ? { bg: c.stone, fg: c.ink } : toneColors(c, tone);
  return (
    <View style={{ alignItems: align === 'center' ? 'center' : 'flex-start' }}>
      <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={34} color={t.fg} strokeWidth={1.5} />
      </View>
      <T v="title1" style={{ marginTop: 24, textAlign: align }}>{title}</T>
      {children ? <T v="body" style={{ marginTop: 10, textAlign: align }}>{children}</T> : null}
    </View>
  );
}

/* --------------------------------------------------------------- Timeline */

export type TimelineStep = { title: string; subtitle?: string; state: 'done' | 'now' | 'todo' };
export function Timeline({ steps }: { steps: TimelineStep[] }) {
  const c = useTheme();
  return (
    <View>
      {steps.map((st, i) => {
        const last = i === steps.length - 1;
        return (
          <View key={i} style={{ flexDirection: 'row', gap: 14, paddingBottom: last ? 0 : 20 }}>
            {!last ? <View style={{ position: 'absolute', left: 11, top: 26, bottom: 2, width: 1.5, backgroundColor: st.state === 'done' ? c.brandOnSurface : c.line }} /> : null}
            <View style={[s.tlDot,
              st.state === 'done' ? { backgroundColor: c.brandOnSurface } : { backgroundColor: c.surface, borderWidth: 1.5, borderColor: st.state === 'now' ? c.brandOnSurface : c.line }]}>
              {st.state === 'done' ? <Check size={14} color={c.isDark ? '#0E0F2A' : '#FFFFFF'} strokeWidth={2.6} /> : null}
              {st.state === 'now' ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.brandOnSurface }} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: st.state === 'now' ? font.semibold : font.medium, fontSize: 15, color: st.state === 'todo' ? c.ink3 : c.ink }}>{st.title}</Text>
              {st.subtitle ? <Text style={[type.caption, { color: c.ink2, marginTop: 2 }]}>{st.subtitle}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ Hero */

/** Soft black with a faint brand-blue glow from the top-right corner. */
export function HeroBackground({ rounded = true }: { rounded?: boolean }) {
  return (
    <Svg style={[StyleSheet.absoluteFill]} preserveAspectRatio="none">
      <Defs>
        <RadialGradient id="heroGlow" cx="92%" cy="0%" rx="110%" ry="85%" fx="92%" fy="0%">
          <Stop offset="0" stopColor={heroGlow} stopOpacity={0.55} />
          <Stop offset="0.55" stopColor={heroGlow} stopOpacity={0.12} />
          <Stop offset="1" stopColor={heroGlow} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={heroBase} rx={rounded ? 0 : 0} />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroGlow)" />
    </Svg>
  );
}

export function Hero({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ borderBottomLeftRadius: 30, borderBottomRightRadius: 30, overflow: 'hidden' }, style]}>
      <HeroBackground />
      <SafeTop>{children}</SafeTop>
    </View>
  );
}

/* ------------------------------------------------------------ Bike image */

/** Product photo on the Stone stage. White photo backgrounds blend into the stage. */
export function BikeImage({ uri, height, style, radius: r = 0 }: { uri?: string | null; height: number; style?: StyleProp<ViewStyle>; radius?: number }) {
  const src = assetUrl(uri);
  return (
    <View style={[{ height, backgroundColor: '#ECEAE5', borderRadius: r, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
      {src ? <Image source={{ uri: src }} resizeMode="contain" style={{ width: '86%', height: '90%', mixBlendMode: 'multiply' } as any} /> : null}
    </View>
  );
}

/** All of a bike's photos: swipe left and right; dots show which one is on screen. */
export function BikeGallery({ images, height, style }: { images?: (string | null)[] | null; height: number; style?: StyleProp<ViewStyle> }) {
  const photos = (images ?? []).filter(Boolean) as string[];
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(0);
  if (photos.length <= 1) return <BikeImage uri={photos[0]} height={height} style={style} />;
  return (
    <View style={[{ height, backgroundColor: '#ECEAE5' }, style]} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 ? (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={e => {
            const i = Math.round(e.nativeEvent.contentOffset.x / width);
            if (i !== at && i >= 0 && i < photos.length) setAt(i);
          }}
        >
          {photos.map((uri, i) => (
            <BikeImage key={`${i}-${uri}`} uri={uri} height={height} style={{ width }} />
          ))}
        </ScrollView>
      ) : null}
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 10, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
        {photos.map((_, i) => (
          <View key={i} style={{ width: i === at ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === at ? '#15162B' : 'rgba(21,22,43,0.25)' }} />
        ))}
      </View>
    </View>
  );
}

/* --------------------------------------------------------------- Avatar */

export function Avatar({ label, size = 42, onDark, uri }: { label: string; size?: number; onDark?: boolean; uri?: string | null }) {
  const c = useTheme();
  const [broken, setBroken] = React.useState(false);
  if (uri && !broken) return (
    <Image source={{ uri }} onError={() => setBroken(true)} accessibilityLabel="Profile photo"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: onDark ? 'rgba(255,255,255,0.12)' : c.tint }} />
  );
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
      backgroundColor: onDark ? 'rgba(255,255,255,0.12)' : c.isDark ? c.tint : c.night,
      borderWidth: onDark ? 1 : 0, borderColor: 'rgba(255,255,255,0.14)' }}>
      <Text style={{ fontFamily: font.semibold, fontSize: size * 0.36, color: '#FFFFFF' }}>{label}</Text>
    </View>
  );
}

/* ----------------------------------------------------------------- Styles */

const s = StyleSheet.create({
  topbar: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  btn: { height: 54, borderRadius: radius.button, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 20 },
  btnSmall: { height: 40, borderRadius: 12, paddingHorizontal: 16 },
  field: { height: 56, borderRadius: radius.button, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 10 },
  chip: { height: 24, paddingHorizontal: 9, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  pill: { height: 36, paddingHorizontal: 14, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radius.card, borderWidth: 1 },
  cardShadow: { shadowColor: '#141428', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 1 },
  group: { borderRadius: 18, borderWidth: 1, overflow: 'hidden' },
  cell: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3, gap: 3 },
  segItem: { flex: 1, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  segShadow: { shadowColor: '#141428', shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  check: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  banner: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', gap: 10 },
  tlDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
