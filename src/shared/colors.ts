export interface NamedColorSwatch {
  id: string;
  name: string;
  hex: string;
  rgb: { r: number; g: number; b: number };
  hsl: { h: number; s: number; l: number };
  palette: 'standard' | 'grayscale' | 'vibrant';
  row?: number;
  col?: number;
  q?: number;
  rCoord?: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[0] + cleaned[0];
    const g = cleaned[1] + cleaned[1];
    const b = cleaned[2] + cleaned[2];
    return `#${(r + g + b).toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number; a: number } {
  const norm = normalizeHex(hex) ?? '#8EAFD2';
  const raw = norm.slice(1);
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  const a = raw.length === 8 ? Math.round((parseInt(raw.slice(6, 8), 16) / 255) * 100) / 100 : 1;
  return { r, g, b, a };
}

export function rgbToHex(r: number, g: number, b: number, a = 1): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
  const base = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  if (a < 1) {
    return `${base}${toHex(a * 255)}`;
  }
  return base;
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hn = ((h % 360) + 360) % 360 / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getContrastRatio(hex1: string, hex2: string): number {
  const l1 = getRelativeLuminance(hex1);
  const l2 = getRelativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * Generates an accurate, human-readable descriptive colour name matching actual hue, saturation, and lightness.
 */
export function describeColorName(h: number, s: number, l: number): string {
  if (s <= 6) {
    if (l >= 96) return 'Pure White';
    if (l >= 88) return 'Snow Mist';
    if (l >= 75) return 'Silver Ash';
    if (l >= 55) return 'Cool Pewter';
    if (l >= 35) return 'Graphite Gray';
    if (l >= 18) return 'Charcoal Slate';
    return 'Obsidian Black';
  }

  // Hue families (24 distinct chromatic anchors)
  const hueNormalized = ((h % 360) + 360) % 360;
  let baseName = 'Red';
  if (hueNormalized < 10 || hueNormalized >= 350) baseName = l < 42 && s < 65 ? 'Mahogany' : 'Crimson';
  else if (hueNormalized < 22) baseName = l < 45 && s < 65 ? 'Sienna' : 'Vermilion';
  else if (hueNormalized < 34) baseName = l < 42 && s < 68 ? 'Chestnut' : 'Terracotta';
  else if (hueNormalized < 46) baseName = l < 45 && s < 65 ? 'Umber' : 'Amber';
  else if (hueNormalized < 58) baseName = l < 45 ? 'Ochre' : 'Gold';
  else if (hueNormalized < 72) baseName = l < 45 ? 'Olive' : 'Citrine';
  else if (hueNormalized < 90) baseName = l < 45 ? 'Moss' : 'Chartreuse';
  else if (hueNormalized < 115) baseName = l < 42 ? 'Forest Green' : 'Fern Green';
  else if (hueNormalized < 140) baseName = l < 42 ? 'Pine Green' : 'Emerald';
  else if (hueNormalized < 162) baseName = l < 42 ? 'Spruce' : 'Jade';
  else if (hueNormalized < 180) baseName = l < 42 ? 'Deep Teal' : 'Seafoam';
  else if (hueNormalized < 196) baseName = l < 42 ? 'Petroleum' : 'Aqua';
  else if (hueNormalized < 212) baseName = l < 42 ? 'Prussian Blue' : 'Cerulean';
  else if (hueNormalized < 228) baseName = l < 42 ? 'Navy Blue' : 'Azure';
  else if (hueNormalized < 244) baseName = l < 42 ? 'Midnight Blue' : 'Cobalt';
  else if (hueNormalized < 262) baseName = l < 42 ? 'Deep Indigo' : 'Indigo';
  else if (hueNormalized < 280) baseName = l < 42 ? 'Eggplant' : 'Violet';
  else if (hueNormalized < 298) baseName = l < 42 ? 'Plum' : 'Amethyst';
  else if (hueNormalized < 316) baseName = l < 42 ? 'Mulberry' : 'Orchid';
  else if (hueNormalized < 334) baseName = l < 42 ? 'Burgundy' : 'Fuchsia';
  else baseName = l < 42 ? 'Wine Red' : 'Rose';

  // Lightness & saturation qualifier
  let prefix = '';
  if (l >= 86) prefix = 'Ice';
  else if (l >= 76) prefix = 'Pale';
  else if (l >= 64) prefix = s < 48 ? 'Dusty' : 'Soft';
  else if (l >= 50) prefix = s < 45 ? 'Muted' : 'Clear';
  else if (l >= 38) prefix = s < 48 ? 'Smoky' : 'Rich';
  else if (l >= 26) prefix = 'Deep';
  else prefix = 'Dark';

  // Avoid redundant prefix like "Deep Deep Teal" or "Dark Midnight Blue"
  if (baseName.startsWith('Deep ') || baseName.startsWith('Dark ') || baseName.startsWith('Midnight ')) {
    return baseName;
  }
  return `${prefix} ${baseName}`;
}

/**
 * Generates the exact 169-swatch radius-7 hexagonal spectrum (row counts 8..15..8)
 * arranged by polar angle (hue) and radial distance (saturation & depth).
 */
export function buildHexSpectrumPalette(): NamedColorSwatch[] {
  const R = 7;
  const swatches: NamedColorSwatch[] = [];
  const usedNames = new Map<string, number>();

  for (let rCoord = -R; rCoord <= R; rCoord++) {
    const qMin = Math.max(-R, -rCoord - R);
    const qMax = Math.min(R, -rCoord + R);
    const rowIndex = rCoord + R;
    let colIndex = 0;

    for (let q = qMin; q <= qMax; q++) {
      const sCoord = -q - rCoord;
      const hexDist = Math.max(Math.abs(q), Math.abs(rCoord), Math.abs(sCoord));

      // Convert axial hex (q, rCoord) to 2D Euclidean point for smooth 360-degree spectrum
      const px = Math.sqrt(3) * (q + rCoord / 2);
      const py = 1.5 * rCoord;
      const maxEuclid = Math.sqrt(3) * R;
      const distNorm = clamp(Math.hypot(px, py) / maxEuclid, 0, 1);

      let h = 0;
      let s = 0;
      let l = 96;

      if (hexDist === 0) {
        h = 210;
        s = 8;
        l = 97;
      } else {
        const angleRad = Math.atan2(py, px);
        // Align red at upper-left/top, sweeping smoothly through orange, yellow, green, cyan, blue, indigo, violet, rose
        h = Math.round(((angleRad * 180) / Math.PI + 360 + 210) % 360);

        // Rings 1..4 move from pastel center to crisp mid-tones; rings 5..7 deepen into rich/muted/dark shades
        if (hexDist === 1) {
          s = 42;
          l = 86;
        } else if (hexDist === 2) {
          s = 56;
          l = 77;
        } else if (hexDist === 3) {
          s = 68;
          l = 67;
        } else if (hexDist === 4) {
          s = 76;
          l = 56;
        } else if (hexDist === 5) {
          s = 72;
          l = 45;
        } else if (hexDist === 6) {
          s = 62;
          l = 34;
        } else {
          // Outer ring: deep, rich & earthy dark tones
          s = Math.round(52 + (1 - distNorm) * 18);
          l = 23;
        }
      }

      const rgb = hslToRgb(h, s, l);
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      const actualHsl = rgbToHsl(rgb.r, rgb.g, rgb.b);

      let name = hexDist === 0 ? 'Warm Ivory' : describeColorName(actualHsl.h, actualHsl.s, actualHsl.l);
      const count = usedNames.get(name) ?? 0;
      usedNames.set(name, count + 1);
      if (count > 0) {
        const nuances = ['Tint', 'Shade', 'Tone', 'Mist', 'Glow', 'Depth', 'Hue'];
        name = `${name} ${nuances[(count - 1) % nuances.length]}`;
      }

      swatches.push({
        id: `hex-${rowIndex}-${colIndex}`,
        name,
        hex,
        rgb,
        hsl: actualHsl,
        palette: 'standard',
        row: rowIndex,
        col: colIndex,
        q,
        rCoord,
      });
      colIndex++;
    }
  }

  return swatches;
}

const GRAYSCALE_SPECS: Array<{ name: string; hex: string }> = [
  { name: 'Pure White', hex: '#FFFFFF' },
  { name: 'Alabaster White', hex: '#F2F4F7' },
  { name: 'Frost Gray', hex: '#E1E5EC' },
  { name: 'Silver Mist', hex: '#CFD5DF' },
  { name: 'Cloud Gray', hex: '#BBC3D0' },
  { name: 'Light Pewter', hex: '#A5AEBD' },
  { name: 'Cool Ash', hex: '#8E98A8' },
  { name: 'Slate Silver', hex: '#778191' },
  { name: 'Mid Steel', hex: '#616A79' },
  { name: 'Storm Gray', hex: '#4D5563' },
  { name: 'Dark Graphite', hex: '#3B424E' },
  { name: 'Iron Charcoal', hex: '#2D323D' },
  { name: 'Deep Slate', hex: '#20242E' },
  { name: 'Midnight Charcoal', hex: '#161920' },
  { name: 'Obsidian Gray', hex: '#0D0F14' },
  { name: 'Pure Black', hex: '#000000' },
];

export const GRAYSCALE_SWATCHES: NamedColorSwatch[] = GRAYSCALE_SPECS.map((g, idx) => {
  const rgb = hexToRgb(g.hex);
  return {
    id: `gray-${idx}`,
    name: g.name,
    hex: g.hex,
    rgb: { r: rgb.r, g: rgb.g, b: rgb.b },
    hsl: rgbToHsl(rgb.r, rgb.g, rgb.b),
    palette: 'grayscale',
    col: idx,
  };
});

const VIBRANT_SPECS: Array<{ name: string; hex: string }> = [
  { name: 'Electric Blue', hex: '#0080FF' },
  { name: 'Neon Green', hex: '#39FF14' },
  { name: 'Electric Violet', hex: '#8F00FF' },
  { name: 'Hot Pink', hex: '#FF69B4' },
  { name: 'Neon Pink', hex: '#FF10F0' },
  { name: 'Cyan', hex: '#00FFFF' },
  { name: 'Vivid Orange', hex: '#FF5F00' },
  { name: 'Lemon Yellow', hex: '#FFF700' },
  { name: 'Crimson', hex: '#DC143C' },
  { name: 'Magenta', hex: '#FF00FF' },
  { name: 'Royal Blue', hex: '#4169E1' },
  { name: 'Turquoise', hex: '#40E0D0' },
  { name: 'Lime', hex: '#00FF00' },
  { name: 'Coral', hex: '#FF7F50' },
  { name: 'Gold', hex: '#FFD700' },
  { name: 'Spring Green', hex: '#00FF7F' },
  { name: 'Deep Pink', hex: '#FF1493' },
  { name: 'Chartreuse', hex: '#7FFF00' },
  { name: 'Scarlet', hex: '#FF2400' },
  { name: 'Bright Purple', hex: '#BF00FF' },
];

export const VIBRANT_SWATCHES: NamedColorSwatch[] = VIBRANT_SPECS.map((v, idx) => {
  const rgb = hexToRgb(v.hex);
  return {
    id: `vibrant-${idx}`,
    name: v.name,
    hex: v.hex,
    rgb: { r: rgb.r, g: rgb.g, b: rgb.b },
    hsl: rgbToHsl(rgb.r, rgb.g, rgb.b),
    palette: 'vibrant',
    col: idx,
  };
});

export const HEX_SPECTRUM_SWATCHES: NamedColorSwatch[] = buildHexSpectrumPalette();
export const ALL_NAMED_SWATCHES: NamedColorSwatch[] = [
  ...HEX_SPECTRUM_SWATCHES,
  ...GRAYSCALE_SWATCHES,
  ...VIBRANT_SWATCHES,
];

export function searchSwatches(query: string, swatches: NamedColorSwatch[] = ALL_NAMED_SWATCHES): NamedColorSwatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return swatches;
  return swatches.filter(
    (s) => s.name.toLowerCase().includes(q) || s.hex.toLowerCase().includes(q)
  );
}
