import { clamp, describeColorName, hexToRgb, normalizeHex, rgbToHex, rgbToHsl } from './colors';
import type {
  AccentPresetId,
  AppearanceConfig,
  AppearanceMode,
  BasePresetId,
  GenerationMode,
  IntensityControls,
  ThemeRecord,
  ThemeTokenKey,
  ThemeTokenMap,
  TokenOrigin,
  TonalStep,
  TonalSwatch,
} from './types';

export const COLOR_ENGINE_ALGORITHM_VERSION = 'oklch-v1';

export const DEFAULT_INTENSITY_CONTROLS: IntensityControls = {
  themeColorIntensity: 55,
  accentIntensity: 75,
  surfaceContrast: 55,
  neutralization: 20,
};

export interface BaseThemePresetSpec {
  id: BasePresetId;
  name: string;
  tagline: string;
  mode: 'dark' | 'light';
  appBg: string;
  panelBg: string;
  headerBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  recommendedAccentId: AccentPresetId;
  recommendedAccentHex: string;
  baseSeed: string;
}

export interface AccentPresetSpec {
  id: AccentPresetId;
  name: string;
  hex: string;
}

/**
 * Six immutable built-in base themes with exact specification foundation values.
 */
export const BASE_THEME_PRESETS: BaseThemePresetSpec[] = [
  {
    id: 'preset-obsidian',
    name: 'Obsidian',
    tagline: 'Premium near-neutral black',
    mode: 'dark',
    appBg: '#0D0F12',
    panelBg: '#181B20',
    headerBg: '#13161A',
    border: '#2D323B',
    textPrimary: '#E6EAF0',
    textSecondary: '#919BAA',
    recommendedAccentId: 'accent-ice-blue',
    recommendedAccentHex: '#90B5E8',
    baseSeed: '#181B20',
  },
  {
    id: 'preset-midnight-blue',
    name: 'Midnight Blue',
    tagline: 'Technology-oriented deep slate blue',
    mode: 'dark',
    appBg: '#0B1120',
    panelBg: '#151E30',
    headerBg: '#10192A',
    border: '#293952',
    textPrimary: '#DFE9FA',
    textSecondary: '#8FA3BF',
    recommendedAccentId: 'accent-electric-blue',
    recommendedAccentHex: '#60A5FA',
    baseSeed: '#151E30',
  },
  {
    id: 'preset-graphite',
    name: 'Graphite',
    tagline: 'Industrial neutral grayscale',
    mode: 'dark',
    appBg: '#171717',
    panelBg: '#242424',
    headerBg: '#1D1D1D',
    border: '#3B3B3B',
    textPrimary: '#EEEEEE',
    textSecondary: '#A3A3A3',
    recommendedAccentId: 'accent-silver',
    recommendedAccentHex: '#C4C4C4',
    baseSeed: '#242424',
  },
  {
    id: 'preset-deep-forest',
    name: 'Deep Forest',
    tagline: 'Calm botanical emerald dark',
    mode: 'dark',
    appBg: '#0D1814',
    panelBg: '#172921',
    headerBg: '#122019',
    border: '#30483C',
    textPrimary: '#E0EDE6',
    textSecondary: '#91AE9D',
    recommendedAccentId: 'accent-emerald',
    recommendedAccentHex: '#6EE7B7',
    baseSeed: '#172921',
  },
  {
    id: 'preset-royal-purple',
    name: 'Royal Purple',
    tagline: 'Sophisticated plum-indigo dark',
    mode: 'dark',
    appBg: '#140F20',
    panelBg: '#211A30',
    headerBg: '#1B1428',
    border: '#3C3053',
    textPrimary: '#EDE5FA',
    textSecondary: '#A99ABB',
    recommendedAccentId: 'accent-violet',
    recommendedAccentHex: '#B794F6',
    baseSeed: '#211A30',
  },
  {
    id: 'preset-porcelain',
    name: 'Porcelain',
    tagline: 'Bright academic daylight surface',
    mode: 'light',
    appBg: '#EDF0F5',
    panelBg: '#FFFFFF',
    headerBg: '#F7F9FC',
    border: '#D3DAE5',
    textPrimary: '#253044',
    textSecondary: '#65748A',
    recommendedAccentId: 'accent-electric-blue',
    recommendedAccentHex: '#4169C1',
    baseSeed: '#EDF0F5',
  },
];

/**
 * Eight built-in accent colours with exact specification HEX values.
 */
export const ACCENT_PRESETS: AccentPresetSpec[] = [
  { id: 'accent-ice-blue', name: 'Ice Blue', hex: '#90B5E8' },
  { id: 'accent-electric-blue', name: 'Electric Blue', hex: '#2979FF' },
  { id: 'accent-violet', name: 'Violet', hex: '#A78BFA' },
  { id: 'accent-emerald', name: 'Emerald', hex: '#34D399' },
  { id: 'accent-cyan', name: 'Cyan', hex: '#00E5FF' },
  { id: 'accent-amber', name: 'Amber', hex: '#FBBF24' },
  { id: 'accent-crimson', name: 'Crimson', hex: '#F43F5E' },
  { id: 'accent-silver', name: 'Silver', hex: '#BFC7D5' },
];

export const BASE_PRESET_MAP = new Map<BasePresetId, BaseThemePresetSpec>(
  BASE_THEME_PRESETS.map((p) => [p.id, p])
);

export const ACCENT_PRESET_MAP = new Map<AccentPresetId, AccentPresetSpec>(
  ACCENT_PRESETS.map((a) => [a.id, a])
);

// =============================================================================
// 1. OKLCH / OKLab / Linear sRGB COLOUR SPACE MATH (Zero external dependencies)
// =============================================================================

export interface OklchColor {
  L: number; // 0..1 perceptual lightness
  C: number; // 0..~0.37 perceptual chroma
  h: number; // 0..360 degrees (0 when achromatic)
  achromatic: boolean;
}

function srgbChannelToLinear(c8: number): number {
  const s = clamp(c8, 0, 255) / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearChannelToSrgb(lin: number): number {
  const clamped = clamp(lin, 0, 1);
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
}

export function rgbToOklch(r: number, g: number, b: number): OklchColor {
  const lr = srgbChannelToLinear(r);
  const lg = srgbChannelToLinear(g);
  const lb = srgbChannelToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bVal = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bVal);
  const achromatic = C < 0.0025;
  let h = achromatic ? 0 : (Math.atan2(bVal, a) * 180) / Math.PI;
  if (h < 0) h += 360;

  return {
    L: clamp(L, 0, 1),
    C: achromatic ? 0 : C,
    h: achromatic ? 0 : h,
    achromatic,
  };
}

export function hexToOklch(hex: string): OklchColor {
  const { r, g, b } = hexToRgb(hex);
  return rgbToOklch(r, g, b);
}

function oklchToLinearRgbRaw(L: number, C: number, h: number): { lr: number; lg: number; lb: number } {
  const rad = (h * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    lr: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    lg: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    lb: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

function isInLinearSrgbGamut(lr: number, lg: number, lb: number): boolean {
  const eps = 1e-6;
  return lr >= -eps && lr <= 1 + eps && lg >= -eps && lg <= 1 + eps && lb >= -eps && lb <= 1 + eps;
}

/**
 * Perceptually maps any OKLCH colour into displayable sRGB gamut via binary search
 * chroma reduction while preserving perceptual lightness (L) and hue (h).
 */
export function oklchToRgbGamutMapped(L: number, C: number, h: number): { r: number; g: number; b: number } {
  const clampedL = clamp(L, 0, 1);
  if (clampedL <= 0.0001) return { r: 0, g: 0, b: 0 };
  if (clampedL >= 0.9999) return { r: 255, g: 255, b: 255 };

  const safeC = Math.max(0, C);
  const normH = ((h % 360) + 360) % 360;

  let raw = oklchToLinearRgbRaw(clampedL, safeC, normH);
  if (isInLinearSrgbGamut(raw.lr, raw.lg, raw.lb)) {
    return {
      r: linearChannelToSrgb(raw.lr),
      g: linearChannelToSrgb(raw.lg),
      b: linearChannelToSrgb(raw.lb),
    };
  }

  let lo = 0;
  let hi = safeC;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    const candidate = oklchToLinearRgbRaw(clampedL, mid, normH);
    if (isInLinearSrgbGamut(candidate.lr, candidate.lg, candidate.lb)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  raw = oklchToLinearRgbRaw(clampedL, lo, normH);
  return {
    r: linearChannelToSrgb(raw.lr),
    g: linearChannelToSrgb(raw.lg),
    b: linearChannelToSrgb(raw.lb),
  };
}

export function oklchToHexGamutMapped(L: number, C: number, h: number, alpha = 1): string {
  const { r, g, b } = oklchToRgbGamutMapped(L, C, h);
  return rgbToHex(r, g, b, clamp(alpha, 0, 1));
}

export function withAlphaHex(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHex(r, g, b, clamp(alpha, 0, 1));
}

// =============================================================================
// 2. ALPHA COMPOSITING & WCAG 2.1 CONTRAST PROTECTION
// =============================================================================

export function compositeOver(fgHex: string, bgHex: string): string {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  const a = clamp(fg.a, 0, 1);
  if (a >= 0.999) return rgbToHex(fg.r, fg.g, fg.b);
  const r = fg.r * a + bg.r * (1 - a);
  const g = fg.g * a + bg.g * (1 - a);
  const b = fg.b * a + bg.b * (1 - a);
  return rgbToHex(r, g, b);
}

export function getLinearLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function getEffectiveContrastRatio(fgHex: string, bgHex: string): number {
  const compositedFg = compositeOver(fgHex, bgHex);
  const l1 = getLinearLuminance(compositedFg);
  const l2 = getLinearLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * Adjusts foreground OKLCH lightness (and gently reduces chroma if needed near gamut edges)
 * so that contrast against bgHex meets or exceeds targetRatio.
 */
export function ensureContrast(
  fgHex: string,
  bgHex: string,
  targetRatio: number,
  preferDirection?: 'lighter' | 'darker'
): { hex: string; ratio: number; adjusted: boolean } {
  const initialRatio = getEffectiveContrastRatio(fgHex, bgHex);
  if (initialRatio >= targetRatio) {
    return { hex: normalizeHex(fgHex) || fgHex, ratio: initialRatio, adjusted: false };
  }

  const fgOklch = hexToOklch(fgHex);
  const bgLum = getLinearLuminance(bgHex);
  const dir: 'lighter' | 'darker' =
    preferDirection || (bgLum < 0.18 ? 'lighter' : 'darker');

  let bestHex = normalizeHex(fgHex) || fgHex;
  let bestRatio = initialRatio;

  const trySearch = (direction: 'lighter' | 'darker') => {
    let lo = direction === 'lighter' ? fgOklch.L : 0.02;
    let hi = direction === 'lighter' ? 0.99 : fgOklch.L;

    // First verify if the extreme in this direction can satisfy targetRatio
    const extremeL = direction === 'lighter' ? 0.99 : 0.02;
    const extremeHex = oklchToHexGamutMapped(extremeL, fgOklch.C * 0.45, fgOklch.h);
    const extremeRatio = getEffectiveContrastRatio(extremeHex, bgHex);
    if (extremeRatio > bestRatio) {
      bestHex = extremeHex;
      bestRatio = extremeRatio;
    }
    if (extremeRatio < targetRatio) return false;

    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      // Preserve as much chroma as possible; gently relax only near extreme lightness
      const chromaScale = mid > 0.88 || mid < 0.16 ? 0.72 : 0.96;
      const candHex = oklchToHexGamutMapped(mid, fgOklch.C * chromaScale, fgOklch.h);
      const candRatio = getEffectiveContrastRatio(candHex, bgHex);
      if (candRatio >= targetRatio) {
        bestHex = candHex;
        bestRatio = candRatio;
        if (direction === 'lighter') hi = mid;
        else lo = mid;
      } else {
        if (direction === 'lighter') lo = mid;
        else hi = mid;
      }
    }
    return bestRatio >= targetRatio;
  };

  if (!trySearch(dir)) {
    trySearch(dir === 'lighter' ? 'darker' : 'lighter');
  }

  return { hex: bestHex, ratio: bestRatio, adjusted: true };
}

/**
 * Strict 6-digit sRGB HEX normalizer (#RRGGBB or RRGGBB -> #RRGGBB).
 * Rejects partial strings, 3-digit shorthand, alpha channels, and non-hex characters.
 */
export function normalizeStrictSixDigitHex(input: string): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toUpperCase()}`;
}

/**
 * Picks optimal accessible foreground text colour on top of an accent fill
 * WITHOUT EVER mutating the user's exact sRGB fill colour.
 *
 * Mathematical guarantee: for every sRGB colour X, max(contrast(#000000, X),
 * contrast(#FFFFFF, X)) >= sqrt(21) ~= 4.58:1 (> 4.5:1 WCAG AA).
 * We prefer soft dark (#0D1015) or crisp light (#F8FAFC) ink whenever it meets
 * >= 4.5:1, and step to pure #000000 / #FFFFFF in the narrow mid-luminance band
 * so the primary fill stays 100% bit-exact.
 */
export function resolveAccentButtonPair(accentHex: string): {
  fillHex: string;
  foregroundHex: string;
  ratio: number;
} {
  const exactFill = (normalizeHex(accentHex) || accentHex).slice(0, 7).toUpperCase();
  const softDarkInk = '#0D1015';
  const softLightInk = '#F8FAFC';

  const softDarkRatio = getEffectiveContrastRatio(softDarkInk, exactFill);
  const softLightRatio = getEffectiveContrastRatio(softLightInk, exactFill);

  if (Math.max(softDarkRatio, softLightRatio) >= 4.5) {
    return softDarkRatio >= softLightRatio
      ? { fillHex: exactFill, foregroundHex: softDarkInk, ratio: softDarkRatio }
      : { fillHex: exactFill, foregroundHex: softLightInk, ratio: softLightRatio };
  }

  const pureDarkInk = '#000000';
  const pureLightInk = '#FFFFFF';
  const pureDarkRatio = getEffectiveContrastRatio(pureDarkInk, exactFill);
  const pureLightRatio = getEffectiveContrastRatio(pureLightInk, exactFill);

  return pureDarkRatio >= pureLightRatio
    ? { fillHex: exactFill, foregroundHex: pureDarkInk, ratio: pureDarkRatio }
    : { fillHex: exactFill, foregroundHex: pureLightInk, ratio: pureLightRatio };
}

export function suggestAccessibleAlternative(
  fgHex: string,
  bgHex: string,
  targetRatio = 4.5
): { hex: string; ratio: number } {
  const res = ensureContrast(fgHex, bgHex, targetRatio);
  return { hex: res.hex, ratio: res.ratio };
}

// =============================================================================
// 3. TONAL SCALE GENERATOR (50 .. 950)
// =============================================================================

export const TONAL_STEPS: TonalStep[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

const TONAL_LIGHTNESS_MAP: Record<TonalStep, number> = {
  50: 0.968,
  100: 0.928,
  200: 0.858,
  300: 0.772,
  400: 0.678,
  500: 0.585,
  600: 0.495,
  700: 0.405,
  800: 0.315,
  900: 0.232,
  950: 0.158,
};

const TONAL_CHROMA_ENVELOPE: Record<TonalStep, number> = {
  50: 0.22,
  100: 0.38,
  200: 0.58,
  300: 0.78,
  400: 0.94,
  500: 1.0,
  600: 0.96,
  700: 0.88,
  800: 0.76,
  900: 0.62,
  950: 0.48,
};

export function generateTonalScale(
  seedHex: string,
  options?: { chromaMultiplier?: number; maxChroma?: number }
): TonalSwatch[] {
  const normalized = normalizeHex(seedHex) || '#8EAFD2';
  const seed = hexToOklch(normalized);
  const mult = options?.chromaMultiplier ?? 1;
  const maxC = options?.maxChroma ?? 0.28;

  // Give very dark or very light chromatic seeds a usable mid-chroma reference
  const referenceC = seed.achromatic ? 0 : clamp(Math.max(seed.C, 0.04) * mult, 0, maxC);

  return TONAL_STEPS.map((step) => {
    const L = TONAL_LIGHTNESS_MAP[step];
    const C = seed.achromatic ? 0 : clamp(referenceC * TONAL_CHROMA_ENVELOPE[step], 0, maxC);
    const hex = oklchToHexGamutMapped(L, C, seed.h);
    const { r, g, b } = hexToRgb(hex);
    const hsl = rgbToHsl(r, g, b);
    const actualOklch = rgbToOklch(r, g, b);
    return {
      step,
      hex,
      name: describeColorName(hsl.h, hsl.s, hsl.l),
      oklchL: Math.round(actualOklch.L * 1000) / 1000,
      oklchC: Math.round(actualOklch.C * 1000) / 1000,
      oklchH: Math.round(actualOklch.h),
    };
  });
}

// =============================================================================
// 4. APPEARANCE MODE RESOLUTION (Dark / Light / System / Automatic)
// =============================================================================

/**
 * Deterministic appearance mode resolver.
 * Automatic rule: if base seed OKLCH perceptual lightness L >= 0.68 -> 'light', else 'dark'.
 */
export function resolveAppearanceMode(
  mode: AppearanceMode,
  baseSeedHex: string,
  systemPrefersDark = true
): 'dark' | 'light' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  if (mode === 'system') return systemPrefersDark ? 'dark' : 'light';
  const seed = hexToOklch(baseSeedHex);
  return seed.L >= 0.68 ? 'light' : 'dark';
}

// =============================================================================
// 5. INDEPENDENT SEMANTIC STATUS COLOURS (Hue-protected from Base Seed)
// =============================================================================

function generateSemanticStatuses(
  mode: 'dark' | 'light',
  panelBg: string
): Pick<
  ThemeTokenMap,
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'overdue'
  | 'taskCompleted'
  | 'habitComplete'
  | 'statusYetToStart'
  | 'statusInProgress'
  | 'statusOnHold'
  | 'statusCompleted'
  | 'statusDropped'
  | 'chartSeries2'
  | 'chartSeries3'
  | 'chartSeries4'
> {
  const isDark = mode === 'dark';
  const rawSuccess = oklchToHexGamutMapped(isDark ? 0.74 : 0.48, isDark ? 0.13 : 0.14, 154);
  const rawWarning = oklchToHexGamutMapped(isDark ? 0.78 : 0.56, isDark ? 0.14 : 0.15, 76);
  const rawError = oklchToHexGamutMapped(isDark ? 0.68 : 0.50, isDark ? 0.17 : 0.19, 22);
  const rawInfo = oklchToHexGamutMapped(isDark ? 0.73 : 0.50, isDark ? 0.13 : 0.14, 244);
  const rawOverdue = oklchToHexGamutMapped(isDark ? 0.65 : 0.47, isDark ? 0.19 : 0.20, 18);
  const rawYet = oklchToHexGamutMapped(isDark ? 0.69 : 0.49, 0.025, 250);
  const rawChart4 = oklchToHexGamutMapped(isDark ? 0.73 : 0.50, isDark ? 0.14 : 0.15, 300);

  const success = ensureContrast(rawSuccess, panelBg, 4.5).hex;
  const warning = ensureContrast(rawWarning, panelBg, 4.5).hex;
  const error = ensureContrast(rawError, panelBg, 4.5).hex;
  const info = ensureContrast(rawInfo, panelBg, 4.5).hex;
  const overdue = ensureContrast(rawOverdue, panelBg, 4.5).hex;
  const statusYetToStart = ensureContrast(rawYet, panelBg, 4.5).hex;
  const chartSeries4 = ensureContrast(rawChart4, panelBg, 3.2).hex;

  return {
    success,
    warning,
    error,
    info,
    overdue,
    taskCompleted: success,
    habitComplete: success,
    statusYetToStart,
    statusInProgress: info,
    statusOnHold: warning,
    statusCompleted: success,
    statusDropped: error,
    chartSeries2: success,
    chartSeries3: warning,
    chartSeries4,
  };
}

// =============================================================================
// 6. SEPARATE BASE THEME GENERATOR
// =============================================================================

export interface BaseGenerationOutput {
  resolvedMode: 'dark' | 'light';
  baseScale: TonalSwatch[];
  baseTokens: ThemeTokenMap;
}

/**
 * Generates all base surface, elevation, border, typography, scrollbar, semantic status,
 * and Notes canvas tokens from either an immutable built-in preset or an arbitrary RGB seed.
 *
 * Documented intensity & neutralization formula:
 *   effectiveChromaFactor = (themeColorIntensity / 100) * (1 - (neutralization / 100) * 0.85)
 *   surfaceSeparationScale = 0.65 + (surfaceContrast / 100) * 0.70  (0.65x .. 1.35x)
 */
export function generateBasePalette(
  basePresetId: BasePresetId | 'custom',
  baseSeedHex: string,
  appearanceMode: AppearanceMode,
  intensity: IntensityControls,
  systemPrefersDark = true,
  highContrast = false
): BaseGenerationOutput {
  const safeIntensity = clamp(intensity.themeColorIntensity, 0, 100);
  const safeContrast = clamp(highContrast ? Math.max(intensity.surfaceContrast, 88) : intensity.surfaceContrast, 0, 100);
  const safeNeutral = clamp(intensity.neutralization, 0, 100);

  const requestedMode: 'dark' | 'light' | null =
    appearanceMode === 'dark'
      ? 'dark'
      : appearanceMode === 'light'
      ? 'light'
      : appearanceMode === 'system'
      ? systemPrefersDark
        ? 'dark'
        : 'light'
      : null;

  // Built-in preset path preserves exact foundational Table §3 HEX values when mode matches!
  const preset = basePresetId !== 'custom' ? BASE_PRESET_MAP.get(basePresetId) : undefined;
  if (preset && (!requestedMode || requestedMode === preset.mode) && !highContrast) {
    const mode = preset.mode;
    const isDark = mode === 'dark';
    const seedOklch = hexToOklch(preset.panelBg);
    const hue = seedOklch.achromatic ? 245 : seedOklch.h;
    const baseC = seedOklch.achromatic ? 0 : clamp(seedOklch.C, 0.008, 0.055);
    const sepScale = 0.72 + (safeContrast / 100) * 0.56;

    const appOklch = hexToOklch(preset.appBg);
    const panelOklch = hexToOklch(preset.panelBg);
    const borderOklch = hexToOklch(preset.border);

    const navBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.022 * sepScale, 0.14, 0.34), baseC * 1.05, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L + 0.014, 0.90, 0.985), baseC * 0.9, hue);
    const sidebarBg = isDark
      ? oklchToHexGamutMapped(clamp((appOklch.L + panelOklch.L) * 0.52, 0.12, 0.28), baseC * 0.92, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L + 0.022, 0.92, 0.99), baseC * 0.7, hue);
    const panelAltBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.042 * sepScale, 0.18, 0.38), baseC * 1.12, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L + 0.006, 0.89, 0.97), baseC * 1.0, hue);
    const panelElevatedBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.068 * sepScale, 0.21, 0.42), baseC * 1.15, hue)
      : '#FFFFFF';
    const dropdownBg = panelElevatedBg;
    const modalBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.028 * sepScale, 0.16, 0.36), baseC * 1.06, hue)
      : '#FFFFFF';
    const notificationBg = panelElevatedBg;
    const inputBg = isDark
      ? oklchToHexGamutMapped(clamp(appOklch.L + 0.02, 0.10, 0.25), baseC * 0.9, hue)
      : '#FFFFFF';
    const inputBorder = preset.border;
    const divider = isDark
      ? oklchToHexGamutMapped(clamp(borderOklch.L - 0.03, 0.20, 0.42), baseC * 0.85, hue)
      : oklchToHexGamutMapped(clamp(borderOklch.L + 0.03, 0.82, 0.94), baseC * 0.85, hue);

    const buttonBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.062 * sepScale, 0.20, 0.39), baseC * 1.1, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.022 * sepScale, 0.84, 0.94), baseC * 1.1, hue);
    const buttonHover = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.102 * sepScale, 0.24, 0.44), baseC * 1.15, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.055 * sepScale, 0.80, 0.91), baseC * 1.2, hue);
    const buttonActive = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.135 * sepScale, 0.28, 0.48), baseC * 1.2, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.088 * sepScale, 0.76, 0.88), baseC * 1.25, hue);

    const disabledBg = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.015, 0.14, 0.30), baseC * 0.5, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.01, 0.88, 0.95), baseC * 0.5, hue);
    const disabledText = ensureContrast(
      oklchToHexGamutMapped(isDark ? 0.52 : 0.62, baseC * 0.4, hue),
      panelBgSafe(preset.panelBg),
      2.6
    ).hex;

    const heading = isDark
      ? ensureContrast(oklchToHexGamutMapped(0.96, baseC * 0.35, hue), preset.panelBg, 10).hex
      : ensureContrast(oklchToHexGamutMapped(0.22, baseC * 0.8, hue), preset.panelBg, 10).hex;
    const textMuted = ensureContrast(
      oklchToHexGamutMapped(isDark ? 0.60 : 0.56, baseC * 0.55, hue),
      preset.panelBg,
      3.5
    ).hex;
    const placeholder = ensureContrast(
      oklchToHexGamutMapped(isDark ? 0.58 : 0.58, baseC * 0.5, hue),
      inputBg,
      3.2
    ).hex;
    const icon = ensureContrast(preset.textSecondary, preset.panelBg, 4.5).hex;

    const scrollbarTrack = 'transparent';
    const scrollbarThumb = isDark
      ? oklchToHexGamutMapped(clamp(borderOklch.L + 0.06, 0.30, 0.50), baseC * 0.9, hue)
      : oklchToHexGamutMapped(clamp(borderOklch.L - 0.10, 0.68, 0.84), baseC * 0.9, hue);
    const overlayBg = isDark ? '#06080CC2' : '#0F172A66';

    const habitEmpty = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.05, 0.18, 0.36), baseC * 0.9, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.025, 0.85, 0.94), baseC * 0.9, hue);
    const progressTrack = habitEmpty;

    const notesCanvasBg = isDark
      ? oklchToHexGamutMapped(clamp(appOklch.L + 0.018, 0.11, 0.25), baseC * 0.85, hue)
      : '#FAFBFD';
    const notesBoxBg = preset.panelBg;
    const notesBoxBorder = preset.border;
    const notesEquationBg = panelAltBg;
    const notesGridLine = isDark
      ? oklchToHexGamutMapped(clamp(panelOklch.L + 0.045, 0.18, 0.36), baseC * 0.8, hue)
      : oklchToHexGamutMapped(clamp(appOklch.L - 0.035, 0.84, 0.93), baseC * 0.8, hue);

    const semantics = generateSemanticStatuses(mode, preset.panelBg);
    const baseScale = generateTonalScale(preset.baseSeed, {
      chromaMultiplier: seedOklch.achromatic ? 0 : 1.1,
      maxChroma: 0.14,
    });

    const baseTokens: ThemeTokenMap = {
      appBg: preset.appBg,
      headerBg: preset.headerBg,
      navBg,
      navTabActiveBg: panelAltBg,
      navTabInactiveText: preset.textSecondary,
      sidebarBg,
      panelBg: preset.panelBg,
      panelAltBg,
      panelElevatedBg,
      dropdownBg,
      border: preset.border,
      divider,
      textPrimary: preset.textPrimary,
      textSecondary: preset.textSecondary,
      textMuted,
      heading,
      icon,
      link: preset.recommendedAccentHex,
      accent: preset.recommendedAccentHex,
      accentForeground: '#0D1015',
      accentHover: preset.recommendedAccentHex,
      accentActive: preset.recommendedAccentHex,
      accentSubtleBg: withAlphaHex(preset.recommendedAccentHex, isDark ? 0.14 : 0.12),
      accentSelectedBg: withAlphaHex(preset.recommendedAccentHex, isDark ? 0.22 : 0.18),
      accentBorder: withAlphaHex(preset.recommendedAccentHex, isDark ? 0.55 : 0.50),
      buttonBg,
      buttonText: preset.textPrimary,
      buttonHover,
      buttonActive,
      disabledBg,
      disabledText,
      inputBg,
      inputBorder,
      placeholder,
      focusRing: preset.recommendedAccentHex,
      selectionBg: withAlphaHex(preset.recommendedAccentHex, isDark ? 0.30 : 0.24),
      scrollbarTrack,
      scrollbarThumb,
      modalBg,
      overlayBg,
      notificationBg,
      ...semantics,
      calendarAccent: preset.recommendedAccentHex,
      habitEmpty,
      progressTrack,
      progressFill: preset.recommendedAccentHex,
      chartSeries1: preset.recommendedAccentHex,
      notesCanvasBg,
      notesBoxBg,
      notesBoxBorder,
      notesEquationBg,
      notesGridLine,
      notesGuideLine: preset.recommendedAccentHex,
      notesHandle: preset.recommendedAccentHex,
    };

    return { resolvedMode: mode, baseScale, baseTokens };
  }

  // Custom Adaptive Base Theme Generation (OKLCH perceptual pipeline for ANY arbitrary RGB seed!)
  const normSeed = normalizeHex(baseSeedHex) || '#2563EB';
  const seed = hexToOklch(normSeed);
  const mode = resolveAppearanceMode(appearanceMode, normSeed, systemPrefersDark);
  const isDark = mode === 'dark';

  // Effective tint chroma factor:
  // Theme colour intensity controls strength (0..100%), Neutralization pulls surfaces toward neutral (0..100%).
  const effectiveTint = (safeIntensity / 100) * (1 - (safeNeutral / 100) * 0.85);
  // Cap surface chroma cleanly so neon/pure red/emerald/orange produce refined, readable tinted surfaces!
  const seedChromaNorm = seed.achromatic ? 0 : clamp(seed.C / 0.18, 0.25, 1.15);
  const surfaceC = seed.achromatic ? 0 : clamp(0.048 * effectiveTint * seedChromaNorm, 0, 0.068);
  const borderC = seed.achromatic ? 0 : clamp(surfaceC * 1.25, 0, 0.088);
  const textC = seed.achromatic ? 0 : clamp(surfaceC * 0.55, 0, 0.032);
  const hue = seed.achromatic ? 245 : seed.h;

  // Surface separation scale bounded cleanly so controls remain clearly separated at 0% and comfortable at 100%
  const sep = 0.65 + (safeContrast / 100) * 0.70; // 0.65 .. 1.35

  const appBgL = isDark ? clamp(0.155 - (sep - 1) * 0.025, 0.125, 0.19) : clamp(0.942 - (sep - 1) * 0.024, 0.905, 0.962);
  const headerBgL = isDark ? clamp(appBgL + 0.026 * sep, 0.15, 0.23) : clamp(appBgL + 0.026 * sep, 0.94, 0.985);
  const sidebarBgL = isDark ? clamp(appBgL + 0.018 * sep, 0.145, 0.22) : clamp(appBgL + 0.018 * sep, 0.93, 0.98);
  const panelBgL = isDark ? clamp(appBgL + 0.048 * sep, 0.175, 0.265) : clamp(0.985 + (sep - 0.65) * 0.015, 0.975, 0.998);
  const navBgL = isDark ? clamp(panelBgL + 0.024 * sep, 0.195, 0.295) : clamp(appBgL + 0.010, 0.915, 0.975);
  const panelAltBgL = isDark ? clamp(panelBgL + 0.044 * sep, 0.21, 0.325) : clamp(appBgL - 0.010 * sep, 0.885, 0.955);
  const panelElevatedBgL = isDark ? clamp(panelBgL + 0.068 * sep, 0.235, 0.355) : 0.996;
  const inputBgL = isDark ? clamp(appBgL + 0.016, 0.14, 0.21) : 0.996;
  const borderL = isDark ? clamp(panelBgL + 0.115 * sep, 0.275, 0.42) : clamp(appBgL - 0.105 * sep, 0.74, 0.875);
  const dividerL = isDark ? clamp(borderL - 0.032, 0.24, 0.39) : clamp(borderL + 0.04, 0.79, 0.91);

  const appBg = oklchToHexGamutMapped(appBgL, surfaceC * 0.92, hue);
  const headerBg = oklchToHexGamutMapped(headerBgL, surfaceC * 0.96, hue);
  const sidebarBg = oklchToHexGamutMapped(sidebarBgL, surfaceC * 0.92, hue);
  const panelBg = oklchToHexGamutMapped(panelBgL, surfaceC * 1.0, hue);
  const navBg = oklchToHexGamutMapped(navBgL, surfaceC * 1.02, hue);
  const panelAltBg = oklchToHexGamutMapped(panelAltBgL, surfaceC * 1.08, hue);
  const panelElevatedBg = oklchToHexGamutMapped(panelElevatedBgL, isDark ? surfaceC * 1.12 : surfaceC * 0.35, hue);
  const modalBg = isDark
    ? oklchToHexGamutMapped(clamp(panelBgL + 0.028 * sep, 0.195, 0.305), surfaceC * 1.04, hue)
    : oklchToHexGamutMapped(0.996, surfaceC * 0.25, hue);
  const dropdownBg = panelElevatedBg;
  const notificationBg = panelElevatedBg;
  const inputBg = oklchToHexGamutMapped(inputBgL, isDark ? surfaceC * 0.85 : surfaceC * 0.25, hue);

  const border = ensureContrast(
    oklchToHexGamutMapped(borderL, borderC, hue),
    panelBg,
    isDark ? 1.45 : 1.35,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const divider = oklchToHexGamutMapped(dividerL, borderC * 0.8, hue);
  const inputBorder = border;

  const buttonBg = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.062 * sep, 0.23, 0.35) : clamp(appBgL - 0.032 * sep, 0.84, 0.93),
    surfaceC * 1.08,
    hue
  );
  const buttonHover = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.102 * sep, 0.27, 0.40) : clamp(appBgL - 0.068 * sep, 0.79, 0.90),
    surfaceC * 1.15,
    hue
  );
  const buttonActive = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.135 * sep, 0.30, 0.44) : clamp(appBgL - 0.100 * sep, 0.75, 0.87),
    surfaceC * 1.2,
    hue
  );
  const disabledBg = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.018, 0.18, 0.28) : clamp(appBgL - 0.01, 0.88, 0.95),
    surfaceC * 0.45,
    hue
  );

  // Foreground typography verified against actual panelBg & appBg (WCAG AA >= 4.5:1)
  const heading = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.96 : 0.20, textC * 0.55, hue),
    panelBg,
    10.0,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const textPrimary = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.91 : 0.26, textC * 0.65, hue),
    panelBg,
    8.5,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const textSecondary = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.72 : 0.47, textC * 0.95, hue),
    panelBg,
    4.6,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const textMuted = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.62 : 0.54, textC * 0.7, hue),
    panelBg,
    3.5,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const disabledText = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.53 : 0.60, textC * 0.45, hue),
    panelBg,
    2.6,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const icon = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.74 : 0.45, textC * 0.9, hue),
    panelBg,
    4.5,
    isDark ? 'lighter' : 'darker'
  ).hex;
  const placeholder = ensureContrast(
    oklchToHexGamutMapped(isDark ? 0.58 : 0.56, textC * 0.6, hue),
    inputBg,
    3.2,
    isDark ? 'lighter' : 'darker'
  ).hex;

  const buttonText = ensureContrast(textPrimary, buttonBg, 4.6, isDark ? 'lighter' : 'darker').hex;

  const scrollbarTrack = 'transparent';
  const scrollbarThumb = oklchToHexGamutMapped(
    isDark ? clamp(borderL + 0.06, 0.34, 0.52) : clamp(borderL - 0.10, 0.64, 0.80),
    borderC * 0.9,
    hue
  );
  const overlayBg = isDark ? '#06080CC2' : '#0F172A66';

  const habitEmpty = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.052 * sep, 0.22, 0.34) : clamp(appBgL - 0.025 * sep, 0.85, 0.94),
    surfaceC * 0.9,
    hue
  );
  const progressTrack = habitEmpty;

  const notesCanvasBg = isDark
    ? oklchToHexGamutMapped(clamp(appBgL + 0.02, 0.145, 0.23), surfaceC * 0.82, hue)
    : oklchToHexGamutMapped(0.988, surfaceC * 0.4, hue);
  const notesBoxBg = panelBg;
  const notesBoxBorder = border;
  const notesEquationBg = panelAltBg;
  const notesGridLine = oklchToHexGamutMapped(
    isDark ? clamp(panelBgL + 0.045, 0.21, 0.34) : clamp(appBgL - 0.04, 0.83, 0.92),
    surfaceC * 0.8,
    hue
  );

  const semantics = generateSemanticStatuses(mode, panelBg);
  const baseScale = generateTonalScale(normSeed, {
    chromaMultiplier: seed.achromatic ? 0 : clamp(0.45 + effectiveTint * 0.95, 0.15, 1.35),
    maxChroma: 0.22,
  });

  const baseTokens: ThemeTokenMap = {
    appBg,
    headerBg,
    navBg,
    navTabActiveBg: panelAltBg,
    navTabInactiveText: textSecondary,
    sidebarBg,
    panelBg,
    panelAltBg,
    panelElevatedBg,
    dropdownBg,
    border,
    divider,
    textPrimary,
    textSecondary,
    textMuted,
    heading,
    icon,
    link: textPrimary,
    accent: textPrimary,
    accentForeground: isDark ? '#0D1015' : '#F8FAFC',
    accentHover: textPrimary,
    accentActive: textPrimary,
    accentSubtleBg: panelAltBg,
    accentSelectedBg: panelAltBg,
    accentBorder: border,
    buttonBg,
    buttonText,
    buttonHover,
    buttonActive,
    disabledBg,
    disabledText,
    inputBg,
    inputBorder,
    placeholder,
    focusRing: textPrimary,
    selectionBg: panelAltBg,
    scrollbarTrack,
    scrollbarThumb,
    modalBg,
    overlayBg,
    notificationBg,
    ...semantics,
    calendarAccent: textPrimary,
    habitEmpty,
    progressTrack,
    progressFill: textPrimary,
    chartSeries1: textPrimary,
    notesCanvasBg,
    notesBoxBg,
    notesBoxBorder,
    notesEquationBg,
    notesGridLine,
    notesGuideLine: textPrimary,
    notesHandle: textPrimary,
  };

  return { resolvedMode: mode, baseScale, baseTokens };
}

function panelBgSafe(hex: string): string {
  return normalizeHex(hex) || '#181B20';
}

// =============================================================================
// 7. SEPARATE ACCENT GENERATOR
// =============================================================================

export type AccentTokenSubset = Pick<
  ThemeTokenMap,
  | 'accent'
  | 'accentForeground'
  | 'accentHover'
  | 'accentActive'
  | 'accentSubtleBg'
  | 'accentSelectedBg'
  | 'accentBorder'
  | 'focusRing'
  | 'selectionBg'
  | 'link'
  | 'calendarAccent'
  | 'progressFill'
  | 'chartSeries1'
  | 'notesHandle'
  | 'notesGuideLine'
  | 'navTabActiveBg'
  | 'statusInProgress'
>;

export interface AccentGenerationOutput {
  accentScale: TonalSwatch[];
  accentTokens: AccentTokenSubset;
  preservedSeedHex: string;
}

/**
 * Generates contrast-safe accent interaction variants independently from the base generator.
 * Always stores and uses the exact selected sRGB HEX directly for the primary accent fill
 * (never round-tripped through a palette, hue bucket, or lossy lightness clamp), while
 * deriving separate contrast-safe foregrounds, links, borders, focus rings, and surface tints.
 */
export function generateAccentPalette(
  accentSeedHex: string,
  baseTokens: ThemeTokenMap,
  resolvedMode: 'dark' | 'light',
  accentIntensity: number
): AccentGenerationOutput {
  const normSeed = (normalizeHex(accentSeedHex) || '#90B5E8').slice(0, 7).toUpperCase();
  const seed = hexToOklch(normSeed);
  const isDark = resolvedMode === 'dark';
  const intensityScale = clamp(accentIntensity, 0, 100) / 100;

  // Use the exact selected RGB value directly for primary fills — never round-trip or clamp!
  const buttonPair = resolveAccentButtonPair(normSeed);
  const accent = buttonPair.fillHex; // Guaranteed bit-exact === normSeed
  const accentForeground = buttonPair.foregroundHex;
  const accentOklch = seed;

  // Distinct hover & pressed states derived from exact accent while strictly preserving >= 4.5:1 ink contrast
  const fgIsDark = accentForeground === '#0D1015' || accentForeground === '#000000';
  let hoverTargetL: number;
  let activeTargetL: number;
  if (fgIsDark) {
    if (accentOklch.L >= 0.80) {
      hoverTargetL = clamp(accentOklch.L - 0.06, 0.54, 0.94);
      activeTargetL = clamp(accentOklch.L - 0.12, 0.48, 0.88);
    } else {
      hoverTargetL = clamp(accentOklch.L + 0.055, 0.56, 0.95);
      activeTargetL = clamp(accentOklch.L + 0.11, 0.60, 0.98);
    }
  } else {
    if (accentOklch.L <= 0.28) {
      hoverTargetL = clamp(accentOklch.L + 0.08, 0.14, 0.52);
      activeTargetL = clamp(accentOklch.L + 0.15, 0.20, 0.58);
    } else {
      hoverTargetL = clamp(accentOklch.L - 0.055, 0.12, 0.60);
      activeTargetL = clamp(accentOklch.L - 0.11, 0.08, 0.55);
    }
  }

  let accentHover = ensureContrast(
    oklchToHexGamutMapped(hoverTargetL, accentOklch.C, accentOklch.h),
    accentForeground,
    4.5,
    fgIsDark ? 'lighter' : 'darker'
  ).hex;
  if (accentHover === accent) {
    const altL = fgIsDark
      ? clamp(accentOklch.L >= 0.85 ? accentOklch.L - 0.08 : accentOklch.L + 0.08, 0.12, 0.96)
      : clamp(accentOklch.L <= 0.18 ? accentOklch.L + 0.10 : accentOklch.L - 0.08, 0.06, 0.88);
    accentHover = ensureContrast(
      oklchToHexGamutMapped(altL, accentOklch.C, accentOklch.h),
      accentForeground,
      4.5,
      fgIsDark ? 'lighter' : 'darker'
    ).hex;
  }

  let accentActive = ensureContrast(
    oklchToHexGamutMapped(activeTargetL, accentOklch.C, accentOklch.h),
    accentForeground,
    4.5,
    fgIsDark ? 'lighter' : 'darker'
  ).hex;
  if (accentActive === accentHover || accentActive === accent) {
    const hoverL = hexToOklch(accentHover).L;
    const nudgeL = fgIsDark
      ? clamp(hoverL >= 0.85 ? hoverL - 0.07 : hoverL + 0.07, 0.12, 0.98)
      : clamp(hoverL <= 0.22 ? hoverL + 0.08 : hoverL - 0.07, 0.05, 0.85);
    accentActive = ensureContrast(
      oklchToHexGamutMapped(nudgeL, accentOklch.C, accentOklch.h),
      accentForeground,
      4.5,
      fgIsDark ? 'lighter' : 'darker'
    ).hex;
  }

  // Separate contrast-safe text/link and outline/focus variants against panelBg (never mutates `accent`)
  const link = ensureContrast(accent, baseTokens.panelBg, 4.5, isDark ? 'lighter' : 'darker').hex;
  const focusRing = ensureContrast(accent, baseTokens.panelBg, 3.1, isDark ? 'lighter' : 'darker').hex;

  // For extreme zero-contrast pairings (#000000 on dark or #FFFFFF on light), keep borders,
  // subtle tints, progress bars, and chart series visible using the contrast-safe focusRing.
  const panelAccentContrast = getEffectiveContrastRatio(accent, baseTokens.panelBg);
  const trackAccentContrast = getEffectiveContrastRatio(accent, baseTokens.progressTrack);
  const tintSource = panelAccentContrast >= 1.55 ? accent : focusRing;
  const borderSource = panelAccentContrast >= 1.85 ? accent : focusRing;

  // Intensity slider gently modulates derived tint strength (default 75% -> 1.0x)
  const tintScale = clamp(0.65 + intensityScale * 0.48, 0.65, 1.15);
  const accentSubtleBg = withAlphaHex(tintSource, clamp((isDark ? 0.14 : 0.12) * tintScale, 0.08, 0.22));
  const accentSelectedBg = withAlphaHex(tintSource, clamp((isDark ? 0.24 : 0.18) * tintScale, 0.12, 0.34));
  const accentBorder = withAlphaHex(borderSource, panelAccentContrast >= 1.85 ? (isDark ? 0.58 : 0.50) : isDark ? 0.72 : 0.65);
  const selectionBg = withAlphaHex(tintSource, isDark ? 0.32 : 0.24);
  const navTabActiveBg = withAlphaHex(tintSource, clamp((isDark ? 0.14 : 0.11) * tintScale, 0.08, 0.22));

  const visibleFill = trackAccentContrast >= 1.5 ? accent : focusRing;

  const accentScale = generateTonalScale(normSeed, {
    chromaMultiplier: seed.achromatic ? 0 : 0.35 + intensityScale * 0.9,
    maxChroma: 0.27,
  });

  return {
    accentScale,
    preservedSeedHex: normSeed,
    accentTokens: {
      accent,
      accentForeground,
      accentHover,
      accentActive,
      accentSubtleBg,
      accentSelectedBg,
      accentBorder,
      focusRing,
      selectionBg,
      link,
      calendarAccent: link,
      progressFill: visibleFill,
      chartSeries1: visibleFill,
      notesHandle: focusRing,
      notesGuideLine: focusRing,
      navTabActiveBg,
      statusInProgress: link,
    },
  };
}

// =============================================================================
// 8. FULL ADAPTIVE THEME PIPELINE & 4-LEVEL OVERRIDE RESOLUTION
// =============================================================================

export interface ContrastCheckItem {
  id: string;
  label: string;
  fgKey: ThemeTokenKey;
  bgKey: ThemeTokenKey;
  fgHex: string;
  bgHex: string;
  ratio: number;
  target: number;
  passes: boolean;
  suggestionHex?: string;
}

export interface AdaptiveThemeResult {
  resolvedMode: 'dark' | 'light';
  baseScale: TonalSwatch[];
  accentScale: TonalSwatch[];
  generatedTokens: ThemeTokenMap; // Before manual overrides
  resolvedTokens: ThemeTokenMap; // After global/module/widget overrides
  contrastChecks: ContrastCheckItem[];
}

export function createDefaultAppearanceConfig(): AppearanceConfig {
  return {
    algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
    basePresetId: 'preset-obsidian',
    baseSeed: '#181B20',
    accentPresetId: 'accent-ice-blue',
    accentSeed: '#90B5E8',
    appearanceMode: 'dark',
    generationMode: 'automatic',
    intensity: { ...DEFAULT_INTENSITY_CONTROLS },
    globalOverrides: {},
    moduleOverrides: {},
    widgetOverrides: {},
  };
}

export function evaluateContrastChecks(tokens: ThemeTokenMap): ContrastCheckItem[] {
  const pairs: Array<{ id: string; label: string; fgKey: ThemeTokenKey; bgKey: ThemeTokenKey; target: number }> = [
    { id: 'text-panel', label: 'Primary Text on Panel', fgKey: 'textPrimary', bgKey: 'panelBg', target: 4.5 },
    { id: 'sec-panel', label: 'Secondary Text on Panel', fgKey: 'textSecondary', bgKey: 'panelBg', target: 4.5 },
    { id: 'heading-panel', label: 'Heading on Panel', fgKey: 'heading', bgKey: 'panelBg', target: 4.5 },
    { id: 'accent-btn', label: 'Accent Button Text', fgKey: 'accentForeground', bgKey: 'accent', target: 4.5 },
    { id: 'link-panel', label: 'Hyperlink on Panel', fgKey: 'link', bgKey: 'panelBg', target: 4.5 },
    { id: 'btn-text', label: 'Secondary Button Text', fgKey: 'buttonText', bgKey: 'buttonBg', target: 4.5 },
    { id: 'input-text', label: 'Input Text on Input', fgKey: 'textPrimary', bgKey: 'inputBg', target: 4.5 },
    { id: 'focus-panel', label: 'Focus Ring on Panel', fgKey: 'focusRing', bgKey: 'panelBg', target: 3.0 },
    { id: 'success-panel', label: 'Success Status on Panel', fgKey: 'success', bgKey: 'panelBg', target: 4.5 },
    { id: 'error-panel', label: 'Error Status on Panel', fgKey: 'error', bgKey: 'panelBg', target: 4.5 },
  ];

  return pairs.map((p) => {
    const fgHex = tokens[p.fgKey];
    const bgHex = tokens[p.bgKey];
    const ratio = getEffectiveContrastRatio(fgHex, bgHex);
    const passes = ratio >= p.target;
    return {
      ...p,
      fgHex,
      bgHex,
      ratio,
      passes,
      suggestionHex: passes ? undefined : suggestAccessibleAlternative(fgHex, bgHex, p.target).hex,
    };
  });
}

function applyHighContrastBoost(tokens: ThemeTokenMap, mode: 'dark' | 'light'): ThemeTokenMap {
  const isDark = mode === 'dark';
  return {
    ...tokens,
    heading: isDark ? '#FFFFFF' : '#05070B',
    textPrimary: isDark ? '#F8FAFC' : '#0A0D14',
    textSecondary: isDark ? '#DCE4F2' : '#263042',
    textMuted: isDark ? '#B9C4D8' : '#3E4B63',
    border: isDark ? '#64748B' : '#64748B',
    inputBorder: isDark ? '#7E8FA8' : '#475569',
    divider: isDark ? '#475569' : '#94A3B8',
    navTabInactiveText: isDark ? '#E2E8F0' : '#1E293B',
    buttonText: isDark ? '#FFFFFF' : '#0A0D14',
  };
}

/**
 * Master deterministic pipeline:
 *   1. Respects customizationScope:
 *        - 'accent-only': keeps neutral/preset surfaces and updates only accent & interactive tokens
 *        - 'adaptive-full': generates full harmonious base + accent tokens from baseSeed & accentSeed
 *        - 'manual': starts from savedTokens (if present) merged with generated fallbacks
 *   2. Applies high-contrast accessibility boost if enabled
 *   3. Applies 4-level override precedence:
 *        Widget Override > Module Override > Global Override > Generated / Preset Token
 */
export function resolveAppearance(
  config: AppearanceConfig,
  options?: { systemPrefersDark?: boolean; moduleId?: string; widgetId?: string; forceRegenerate?: boolean }
): AdaptiveThemeResult {
  const systemPrefersDark = options?.systemPrefersDark ?? true;
  const scope =
    config.customizationScope ||
    (config.generationMode === 'manual' ? 'manual' : 'adaptive-full');

  // In accent-only mode, keep base surfaces neutral (built-in preset or Obsidian/Porcelain)
  const effectiveBasePresetId: BasePresetId | 'custom' =
    scope === 'accent-only'
      ? config.basePresetId !== 'custom'
        ? config.basePresetId
        : config.appearanceMode === 'light' || (config.appearanceMode === 'system' && !systemPrefersDark)
        ? 'preset-porcelain'
        : 'preset-obsidian'
      : config.basePresetId;

  const effectiveBaseSeed =
    scope === 'accent-only'
      ? BASE_PRESET_MAP.get(effectiveBasePresetId as BasePresetId)?.baseSeed || config.baseSeed
      : config.baseSeed;

  const baseOut = generateBasePalette(
    effectiveBasePresetId,
    effectiveBaseSeed,
    config.appearanceMode,
    config.intensity,
    systemPrefersDark,
    Boolean(config.highContrast)
  );
  const accentOut = generateAccentPalette(
    config.accentSeed,
    baseOut.baseTokens,
    baseOut.resolvedMode,
    config.intensity.accentIntensity
  );

  let freshlyGenerated: ThemeTokenMap = {
    ...baseOut.baseTokens,
    ...accentOut.accentTokens,
  };

  if (config.highContrast) {
    freshlyGenerated = applyHighContrastBoost(freshlyGenerated, baseOut.resolvedMode);
  }

  // Only preserve savedTokens in explicit manual mode (never block live custom seed regeneration!)
  const useSavedBase =
    !options?.forceRegenerate &&
    scope === 'manual' &&
    Boolean(config.savedTokens);

  const generatedTokens: ThemeTokenMap = useSavedBase
    ? { ...freshlyGenerated, ...(config.savedTokens as Partial<ThemeTokenMap>) }
    : freshlyGenerated;

  const globalOv = config.globalOverrides || {};
  const modOv = options?.moduleId ? config.moduleOverrides?.[options.moduleId] || {} : {};
  const widOv = options?.widgetId ? config.widgetOverrides?.[options.widgetId] || {} : {};

  // 4-level precedence: Widget > Module > Global > Generated/Preset
  const resolvedTokens: ThemeTokenMap = {
    ...generatedTokens,
    ...globalOv,
    ...modOv,
    ...widOv,
  };

  return {
    resolvedMode: baseOut.resolvedMode,
    baseScale: baseOut.baseScale,
    accentScale: accentOut.accentScale,
    generatedTokens,
    resolvedTokens,
    contrastChecks: evaluateContrastChecks(resolvedTokens),
  };
}

export function getTokenOrigin(
  config: AppearanceConfig,
  key: ThemeTokenKey,
  moduleId?: string,
  widgetId?: string
): TokenOrigin {
  if (widgetId && config.widgetOverrides?.[widgetId]?.[key]) return 'widget-override';
  if (moduleId && config.moduleOverrides?.[moduleId]?.[key]) return 'module-override';
  if (config.globalOverrides?.[key]) return 'global-override';
  if (config.generationMode === 'manual') return 'manual';
  return config.basePresetId === 'custom' ? 'generated' : 'preset';
}

// =============================================================================
// 9. DATA-ONLY VALIDATED THEME IMPORT / EXPORT (Schema v2 + Legacy v1 support)
// =============================================================================

const SAFE_HEX_REGEX = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeTokenMapPartial(input: unknown, allowedKeys: Set<string>): Partial<ThemeTokenMap> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Partial<ThemeTokenMap> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k) || !allowedKeys.has(k)) continue;
    if (typeof v !== 'string') throw new Error(`Invalid token value for "${k}"`);
    const trimmed = v.trim();
    if (trimmed === 'transparent' && k === 'scrollbarTrack') {
      out[k as ThemeTokenKey] = 'transparent';
      continue;
    }
    if (!SAFE_HEX_REGEX.test(trimmed)) {
      throw new Error(`Invalid HEX colour "${trimmed}" for token "${k}"`);
    }
    out[k as ThemeTokenKey] = trimmed.toUpperCase();
  }
  return out;
}

function sanitizeScopedOverrides(
  input: unknown,
  allowedKeys: Set<string>
): Record<string, Partial<ThemeTokenMap>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Record<string, Partial<ThemeTokenMap>> = {};
  for (const [scopeKey, val] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(scopeKey) || !/^[a-z0-9_-]{1,64}$/i.test(scopeKey)) continue;
    const cleaned = sanitizeTokenMapPartial(val, allowedKeys);
    if (Object.keys(cleaned).length > 0) {
      out[scopeKey] = cleaned;
    }
  }
  return out;
}

export interface ValidatedThemeImport {
  name: string;
  description: string;
  mode: 'dark' | 'light';
  algorithmVersion: string;
  config: AppearanceConfig;
  tokens: ThemeTokenMap;
  globalOverrides: Partial<ThemeTokenMap>;
  moduleOverrides: Record<string, Partial<ThemeTokenMap>>;
  widgetOverrides: Record<string, Partial<ThemeTokenMap>>;
}

export function validateThemeImport(
  raw: unknown,
  allowedTokenKeys: Set<string>
): { valid: true; data: ValidatedThemeImport } | { valid: false; error: string } {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { valid: false, error: 'Theme file must be a JSON object.' };
    }
    const obj = raw as Record<string, unknown>;
    const rawStr = JSON.stringify(obj);
    if (/<script|javascript:|@import|expression\(/i.test(rawStr)) {
      return { valid: false, error: 'Theme import rejected: executable CSS or scripts are not permitted.' };
    }

    const name = typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 80)
      : '';
    if (!name) {
      return { valid: false, error: 'Theme JSON must include a valid non-empty "name".' };
    }

    const description = typeof obj.description === 'string' ? obj.description.trim().slice(0, 200) : '';
    const rawTokens = sanitizeTokenMapPartial(obj.tokens, allowedTokenKeys);
    const rawConfig = obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)
      ? (obj.config as Record<string, unknown>)
      : null;

    if (Object.keys(rawTokens).length === 0 && !rawConfig) {
      return { valid: false, error: 'Theme JSON must include valid "tokens" or "config".' };
    }

    const defaultCfg = createDefaultAppearanceConfig();
    const basePresetCandidate = typeof rawConfig?.basePresetId === 'string' ? rawConfig.basePresetId : 'custom';
    const basePresetId: BasePresetId | 'custom' =
      basePresetCandidate === 'custom' || BASE_PRESET_MAP.has(basePresetCandidate as BasePresetId)
        ? (basePresetCandidate as BasePresetId | 'custom')
        : 'custom';

    const accentPresetCandidate = typeof rawConfig?.accentPresetId === 'string' ? rawConfig.accentPresetId : 'custom';
    const accentPresetId: AccentPresetId | 'custom' =
      accentPresetCandidate === 'custom' || ACCENT_PRESET_MAP.has(accentPresetCandidate as AccentPresetId)
        ? (accentPresetCandidate as AccentPresetId | 'custom')
        : 'custom';

    const baseSeedRaw = typeof rawConfig?.baseSeed === 'string' ? rawConfig.baseSeed.trim() : rawTokens.panelBg || defaultCfg.baseSeed;
    const accentSeedRaw = typeof rawConfig?.accentSeed === 'string' ? rawConfig.accentSeed.trim() : rawTokens.accent || defaultCfg.accentSeed;

    if (!SAFE_HEX_REGEX.test(baseSeedRaw) || !SAFE_HEX_REGEX.test(accentSeedRaw)) {
      return { valid: false, error: 'Theme baseSeed and accentSeed must be valid #RRGGBB HEX colours.' };
    }

    const appearanceMode: AppearanceMode =
      rawConfig?.appearanceMode === 'dark' ||
      rawConfig?.appearanceMode === 'light' ||
      rawConfig?.appearanceMode === 'system' ||
      rawConfig?.appearanceMode === 'auto'
        ? rawConfig.appearanceMode
        : obj.mode === 'light'
        ? 'light'
        : 'dark';

    const generationMode =
      rawConfig?.generationMode === 'automatic' ||
      rawConfig?.generationMode === 'automatic-with-overrides' ||
      rawConfig?.generationMode === 'manual'
        ? rawConfig.generationMode
        : Object.keys(rawTokens).length > 0 && !rawConfig
        ? 'manual'
        : 'automatic-with-overrides';

    const rawInt = (rawConfig?.intensity as Record<string, unknown> | undefined) || {};
    const numInRange = (v: unknown, fallback: number) => {
      if (typeof v !== 'number' || Number.isNaN(v)) return fallback;
      return clamp(Math.round(v), 0, 100);
    };

    const intensity: IntensityControls = {
      themeColorIntensity: numInRange(rawInt.themeColorIntensity, DEFAULT_INTENSITY_CONTROLS.themeColorIntensity),
      accentIntensity: numInRange(rawInt.accentIntensity, DEFAULT_INTENSITY_CONTROLS.accentIntensity),
      surfaceContrast: numInRange(rawInt.surfaceContrast, DEFAULT_INTENSITY_CONTROLS.surfaceContrast),
      neutralization: numInRange(rawInt.neutralization, DEFAULT_INTENSITY_CONTROLS.neutralization),
    };

    const globalOverrides = sanitizeTokenMapPartial(
      rawConfig?.globalOverrides ?? obj.globalOverrides,
      allowedTokenKeys
    );
    const moduleOverrides = sanitizeScopedOverrides(
      rawConfig?.moduleOverrides ?? obj.moduleOverrides,
      allowedTokenKeys
    );
    const widgetOverrides = sanitizeScopedOverrides(
      rawConfig?.widgetOverrides ?? obj.widgetOverrides,
      allowedTokenKeys
    );

    const algorithmVersion =
      typeof rawConfig?.algorithmVersion === 'string' && rawConfig.algorithmVersion.trim()
        ? rawConfig.algorithmVersion.trim().slice(0, 32)
        : COLOR_ENGINE_ALGORITHM_VERSION;

    const config: AppearanceConfig = {
      algorithmVersion,
      basePresetId,
      baseSeed: baseSeedRaw.slice(0, 7).toUpperCase(),
      accentPresetId,
      accentSeed: accentSeedRaw.slice(0, 7).toUpperCase(),
      appearanceMode,
      generationMode,
      intensity,
      globalOverrides,
      moduleOverrides,
      widgetOverrides,
      savedTokens: Object.keys(rawTokens).length > 0 ? rawTokens : undefined,
    };

    const resolved = resolveAppearance(config, { systemPrefersDark: true });
    const finalTokens: ThemeTokenMap = { ...resolved.resolvedTokens, ...rawTokens };

    return {
      valid: true,
      data: {
        name,
        description,
        mode: resolved.resolvedMode,
        algorithmVersion,
        config: { ...config, savedTokens: finalTokens },
        tokens: finalTokens,
        globalOverrides,
        moduleOverrides,
        widgetOverrides,
      },
    };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Malformed theme JSON' };
  }
}

export function buildExportThemePayload(theme: ThemeRecord, activeConfig?: AppearanceConfig): Record<string, unknown> {
  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    application: 'Procurator',
    id: theme.id,
    name: theme.name,
    description: theme.description || '',
    mode: theme.mode,
    algorithmVersion: theme.algorithmVersion || activeConfig?.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
    config: activeConfig || theme.config || createDefaultAppearanceConfig(),
    tokens: theme.tokens,
    globalOverrides: theme.globalOverrides || activeConfig?.globalOverrides || {},
    moduleOverrides: theme.moduleOverrides || {},
    widgetOverrides: theme.widgetOverrides || {},
  };
}

/**
 * Resolves the canonical activeThemeId for an AppearanceConfig without ever
 * snapping a Custom selection to a preset (even when HEX values match a preset).
 */
export function resolveCanonicalActiveThemeId(
  config: AppearanceConfig,
  savedCustomThemeId?: string | null
): string {
  const hasOverrides =
    Object.keys(config.globalOverrides || {}).length > 0 ||
    Object.keys(config.moduleOverrides || {}).some((k) => Object.keys(config.moduleOverrides[k] || {}).length > 0) ||
    Object.keys(config.widgetOverrides || {}).some((k) => Object.keys(config.widgetOverrides[k] || {}).length > 0);

  if (config.basePresetId !== 'custom') {
    const preset = BASE_PRESET_MAP.get(config.basePresetId);
    if (
      preset &&
      !hasOverrides &&
      !config.highContrast &&
      config.customizationScope !== 'manual' &&
      config.accentPresetId === preset.recommendedAccentId
    ) {
      return preset.id;
    }
  }
  if (savedCustomThemeId && savedCustomThemeId !== 'custom' && !BASE_PRESET_MAP.has(savedCustomThemeId as BasePresetId)) {
    return savedCustomThemeId;
  }
  return 'custom';
}

/**
 * Safely derives a complete AppearanceConfig from any saved or legacy ThemeRecord,
 * ensuring legacy themes without a `config` JSON blob still apply their saved tokens accurately.
 */
export function deriveAppearanceConfigFromTheme(theme: ThemeRecord): AppearanceConfig {
  if (theme.config) {
    const cloned = JSON.parse(JSON.stringify(theme.config)) as AppearanceConfig;
    if (!cloned.lastCustomBaseSeed && cloned.basePresetId === 'custom' && cloned.baseSeed) {
      cloned.lastCustomBaseSeed = cloned.baseSeed.slice(0, 7).toUpperCase();
    }
    if (!cloned.lastCustomAccentSeed && cloned.accentPresetId === 'custom' && cloned.accentSeed) {
      cloned.lastCustomAccentSeed = cloned.accentSeed.slice(0, 7).toUpperCase();
    }
    return cloned;
  }
  const presetMatch = BASE_PRESET_MAP.get(theme.id as BasePresetId);
  const baseSeed =
    normalizeHex(theme.tokens?.panelBg || theme.tokens?.appBg || '') ||
    (theme.mode === 'light' ? '#F3F5F8' : '#161A22');
  const accentSeed = normalizeHex(theme.tokens?.accent || '') || '#8EAFD2';
  const hasSavedTokens = Boolean(theme.tokens && Object.keys(theme.tokens).length > 0);
  const cleanBase = baseSeed.slice(0, 7).toUpperCase();
  const cleanAccent = accentSeed.slice(0, 7).toUpperCase();
  return {
    algorithmVersion: theme.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
    basePresetId: presetMatch ? presetMatch.id : 'custom',
    baseSeed: cleanBase,
    accentPresetId: presetMatch ? presetMatch.recommendedAccentId : 'custom',
    accentSeed: cleanAccent,
    lastCustomBaseSeed: presetMatch ? undefined : cleanBase,
    lastCustomAccentSeed: presetMatch ? undefined : cleanAccent,
    appearanceMode: theme.mode === 'light' ? 'light' : 'dark',
    generationMode: presetMatch ? 'automatic' : hasSavedTokens ? 'manual' : 'automatic',
    customizationScope: presetMatch ? 'adaptive-full' : hasSavedTokens ? 'manual' : 'adaptive-full',
    highContrast: false,
    intensity: { ...DEFAULT_INTENSITY_CONTROLS },
    globalOverrides: { ...(theme.globalOverrides || {}) },
    moduleOverrides: JSON.parse(JSON.stringify(theme.moduleOverrides || {})),
    widgetOverrides: JSON.parse(JSON.stringify(theme.widgetOverrides || {})),
    savedTokens: !presetMatch && hasSavedTokens ? { ...theme.tokens } : undefined,
  };
}

/**
 * Validates an incoming AppearanceConfig payload before persistence.
 * Rejects malformed seed colours or non-HEX overrides to keep stored theme state consistent.
 */
export function validateAppearancePatch(
  raw: unknown,
  allowedTokenKeys?: Set<string>
): { valid: true; config: AppearanceConfig } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Appearance configuration must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const baseSeed = typeof obj.baseSeed === 'string' ? normalizeStrictSixDigitHex(obj.baseSeed) : null;
  if (!baseSeed) {
    return { valid: false, error: `Invalid baseSeed colour: "${String(obj.baseSeed ?? '')}"` };
  }
  const accentSeed = typeof obj.accentSeed === 'string' ? normalizeStrictSixDigitHex(obj.accentSeed) : null;
  if (!accentSeed) {
    return { valid: false, error: `Invalid accentSeed colour: "${String(obj.accentSeed ?? '')}"` };
  }
  let lastCustomBaseSeed: string | undefined;
  if (obj.lastCustomBaseSeed !== undefined && obj.lastCustomBaseSeed !== null && obj.lastCustomBaseSeed !== '') {
    const normLastBase = typeof obj.lastCustomBaseSeed === 'string' ? normalizeStrictSixDigitHex(obj.lastCustomBaseSeed) : null;
    if (!normLastBase) {
      return { valid: false, error: `Invalid lastCustomBaseSeed colour: "${String(obj.lastCustomBaseSeed)}"` };
    }
    lastCustomBaseSeed = normLastBase;
  }
  let lastCustomAccentSeed: string | undefined;
  if (obj.lastCustomAccentSeed !== undefined && obj.lastCustomAccentSeed !== null && obj.lastCustomAccentSeed !== '') {
    const normLastAcc = typeof obj.lastCustomAccentSeed === 'string' ? normalizeStrictSixDigitHex(obj.lastCustomAccentSeed) : null;
    if (!normLastAcc) {
      return { valid: false, error: `Invalid lastCustomAccentSeed colour: "${String(obj.lastCustomAccentSeed)}"` };
    }
    lastCustomAccentSeed = normLastAcc;
  }

  const appearanceMode = obj.appearanceMode;
  if (
    appearanceMode !== 'dark' &&
    appearanceMode !== 'light' &&
    appearanceMode !== 'system' &&
    appearanceMode !== 'auto'
  ) {
    return { valid: false, error: `Invalid appearanceMode: "${String(appearanceMode ?? '')}"` };
  }
  const generationMode: GenerationMode =
    obj.generationMode === 'manual' || obj.generationMode === 'automatic-with-overrides' || obj.generationMode === 'automatic'
      ? obj.generationMode
      : 'automatic';
  const customizationScope =
    obj.customizationScope === 'accent-only' ||
    obj.customizationScope === 'adaptive-full' ||
    obj.customizationScope === 'manual'
      ? obj.customizationScope
      : generationMode === 'manual'
      ? 'manual'
      : 'adaptive-full';

  try {
    const allowed =
      allowedTokenKeys || new Set<string>(Object.keys(resolveAppearance(createDefaultAppearanceConfig()).resolvedTokens));
    const globalOverrides = sanitizeTokenMapPartial(obj.globalOverrides, allowed);
    const moduleOverrides = sanitizeScopedOverrides(obj.moduleOverrides, allowed);
    const widgetOverrides = sanitizeScopedOverrides(obj.widgetOverrides, allowed);
    const savedTokens =
      obj.savedTokens && typeof obj.savedTokens === 'object'
        ? sanitizeTokenMapPartial(obj.savedTokens, allowed)
        : undefined;

    const rawInt = (obj.intensity && typeof obj.intensity === 'object' ? obj.intensity : {}) as Record<string, unknown>;
    const intensity: IntensityControls = {
      themeColorIntensity: clamp(
        Number(rawInt.themeColorIntensity ?? DEFAULT_INTENSITY_CONTROLS.themeColorIntensity),
        0,
        100
      ),
      accentIntensity: clamp(Number(rawInt.accentIntensity ?? DEFAULT_INTENSITY_CONTROLS.accentIntensity), 0, 100),
      surfaceContrast: clamp(Number(rawInt.surfaceContrast ?? DEFAULT_INTENSITY_CONTROLS.surfaceContrast), 0, 100),
      neutralization: clamp(Number(rawInt.neutralization ?? DEFAULT_INTENSITY_CONTROLS.neutralization), 0, 100),
    };

    const basePresetId: BasePresetId | 'custom' =
      typeof obj.basePresetId === 'string' && BASE_PRESET_MAP.has(obj.basePresetId as BasePresetId)
        ? (obj.basePresetId as BasePresetId)
        : 'custom';
    const accentPresetId: AccentPresetId | 'custom' =
      typeof obj.accentPresetId === 'string' && ACCENT_PRESET_MAP.has(obj.accentPresetId as AccentPresetId)
        ? (obj.accentPresetId as AccentPresetId)
        : 'custom';

    // Automatically track last custom seeds whenever custom mode is active
    const finalLastCustomBase = lastCustomBaseSeed || (basePresetId === 'custom' ? baseSeed : undefined);
    const finalLastCustomAccent = lastCustomAccentSeed || (accentPresetId === 'custom' ? accentSeed : undefined);

    return {
      valid: true,
      config: {
        algorithmVersion:
          typeof obj.algorithmVersion === 'string' && obj.algorithmVersion.trim()
            ? obj.algorithmVersion.trim().slice(0, 32)
            : COLOR_ENGINE_ALGORITHM_VERSION,
        basePresetId,
        baseSeed,
        accentPresetId,
        accentSeed,
        ...(finalLastCustomBase ? { lastCustomBaseSeed: finalLastCustomBase } : {}),
        ...(finalLastCustomAccent ? { lastCustomAccentSeed: finalLastCustomAccent } : {}),
        appearanceMode,
        generationMode,
        customizationScope,
        highContrast: Boolean(obj.highContrast),
        intensity,
        globalOverrides,
        moduleOverrides,
        widgetOverrides,
        savedTokens: savedTokens && Object.keys(savedTokens).length > 0 ? savedTokens : undefined,
      },
    };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'Invalid appearance colour overrides.' };
  }
}
