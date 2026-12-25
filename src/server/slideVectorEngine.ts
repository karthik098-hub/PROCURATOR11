import path from 'node:path';
import katex from 'katex';
import {
  getLowerExtension,
  type SlideBackgroundSpec,
  type SlideCanvasNode,
  type SlideChartData,
  type SlideChartSeries,
  type SlideDetailPayload,
  type SlideElementBlock,
  type SlideFillSpec,
  type SlideGradientStop,
  type SlideParagraph,
  type SlideStrokeSpec,
  type SlideSummaryItem,
  type SlideTableCell,
  type SlideTableData,
  type SlideTextRun,
} from '../shared/filePreview';
import type { RandomAccessZip } from './zipReader';

const EMU_PER_PT = 12700;
const SAFE_MEDIA_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);

/* =========================================================================
 * 1. XML ENTITIES & BALANCED ELEMENT SCANNER (HANDLES NESTED GROUPS)
 * ========================================================================= */

export interface XmlNodeSlice {
  tagName: string; // Full tag name as written (e.g. p:sp)
  localName: string; // Prefix stripped (e.g. sp)
  attrs: string;
  innerXml: string;
  rawXml: string;
  selfClosing: boolean;
}

export function decodeXmlEntities(text: string): string {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function getXmlAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? '');
}

export function getXmlRelAttr(attrs: string, localName: string): string | null {
  const exact = getXmlAttr(attrs, `r:${localName}`);
  if (exact) return exact;
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixed = attrs.match(
    new RegExp(`(?:^|\\s)[a-z0-9_-]+:${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  );
  if (prefixed) return decodeXmlEntities(prefixed[1] ?? prefixed[2] ?? '');
  return null;
}

function getLocalTagName(fullName: string): string {
  const colon = fullName.lastIndexOf(':');
  return (colon >= 0 ? fullName.slice(colon + 1) : fullName).toLowerCase();
}

function findTagEnd(xml: string, startIdx: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = startIdx; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Parses top-level XML elements inside `xmlFragment` preserving exact document order
 * even when sibling or descendant tags share the same tag name (e.g. nested `<p:grpSp>`).
 */
export function parseDirectChildElements(xmlFragment: string): XmlNodeSlice[] {
  const nodes: XmlNodeSlice[] = [];
  if (!xmlFragment) return nodes;
  let pos = 0;
  const len = xmlFragment.length;

  while (pos < len) {
    const lt = xmlFragment.indexOf('<', pos);
    if (lt === -1) break;

    // Skip comments, processing instructions, CDATA, closing tags at top level
    if (xmlFragment.startsWith('<!--', lt)) {
      const endComment = xmlFragment.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }
    if (xmlFragment.startsWith('<?', lt)) {
      const endPi = xmlFragment.indexOf('?>', lt + 2);
      pos = endPi === -1 ? len : endPi + 2;
      continue;
    }
    if (xmlFragment.startsWith('<![CDATA[', lt)) {
      const endCdata = xmlFragment.indexOf(']]>', lt + 9);
      pos = endCdata === -1 ? len : endCdata + 3;
      continue;
    }
    if (xmlFragment[lt + 1] === '/' || xmlFragment[lt + 1] === '!') {
      const closeLt = findTagEnd(xmlFragment, lt + 2);
      pos = closeLt === -1 ? len : closeLt + 1;
      continue;
    }

    const gt = findTagEnd(xmlFragment, lt + 1);
    if (gt === -1) break;

    const tagContent = xmlFragment.slice(lt + 1, gt);
    const selfClosing = tagContent.trimEnd().endsWith('/');
    const cleanTagContent = selfClosing ? tagContent.trimEnd().slice(0, -1) : tagContent;
    const spaceIdx = cleanTagContent.search(/[\s\r\n\t]/);
    const fullName = (spaceIdx === -1 ? cleanTagContent : cleanTagContent.slice(0, spaceIdx)).trim();
    const attrs = spaceIdx === -1 ? '' : cleanTagContent.slice(spaceIdx + 1);
    const localName = getLocalTagName(fullName);

    if (!fullName) {
      pos = gt + 1;
      continue;
    }

    if (selfClosing) {
      nodes.push({
        tagName: fullName,
        localName,
        attrs,
        innerXml: '',
        rawXml: xmlFragment.slice(lt, gt + 1),
        selfClosing: true,
      });
      pos = gt + 1;
      continue;
    }

    // Walk forward balancing tags with the same localName
    let depth = 1;
    let scan = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;

    while (scan < len) {
      const nextLt = xmlFragment.indexOf('<', scan);
      if (nextLt === -1) break;

      if (xmlFragment.startsWith('<!--', nextLt)) {
        const ec = xmlFragment.indexOf('-->', nextLt + 4);
        scan = ec === -1 ? len : ec + 3;
        continue;
      }
      if (xmlFragment.startsWith('<![CDATA[', nextLt)) {
        const ec = xmlFragment.indexOf(']]>', nextLt + 9);
        scan = ec === -1 ? len : ec + 3;
        continue;
      }
      const nextGt = findTagEnd(xmlFragment, nextLt + 1);
      if (nextGt === -1) break;

      const nextBody = xmlFragment.slice(nextLt + 1, nextGt);
      if (nextBody.startsWith('/')) {
        const closeName = nextBody.slice(1).trim().split(/[\s\r\n\t]/)[0] || '';
        if (getLocalTagName(closeName) === localName) {
          depth -= 1;
          if (depth === 0) {
            closeStart = nextLt;
            closeEnd = nextGt + 1;
            break;
          }
        }
      } else if (!nextBody.startsWith('?') && !nextBody.startsWith('!')) {
        const nextSelf = nextBody.trimEnd().endsWith('/');
        if (!nextSelf) {
          const openName = nextBody.trim().split(/[\s\r\n\t]/)[0] || '';
          if (getLocalTagName(openName) === localName) {
            depth += 1;
          }
        }
      }
      scan = nextGt + 1;
    }

    if (closeStart === -1) {
      // Unclosed tag safety bail
      pos = gt + 1;
      continue;
    }

    nodes.push({
      tagName: fullName,
      localName,
      attrs,
      innerXml: xmlFragment.slice(gt + 1, closeStart),
      rawXml: xmlFragment.slice(lt, closeEnd),
      selfClosing: false,
    });
    pos = closeEnd;
  }

  return nodes;
}

function findDirectChild(nodes: XmlNodeSlice[], localName: string): XmlNodeSlice | undefined {
  const target = localName.toLowerCase();
  return nodes.find((n) => n.localName === target);
}

function findDirectChildren(nodes: XmlNodeSlice[], localName: string): XmlNodeSlice[] {
  const target = localName.toLowerCase();
  return nodes.filter((n) => n.localName === target);
}

function parseRootInnerXml(xml: string, expectedLocalName?: string): XmlNodeSlice | undefined {
  const top = parseDirectChildElements(xml);
  if (!expectedLocalName) return top[0];
  return findDirectChild(top, expectedLocalName) || top[0];
}

/* =========================================================================
 * 2. RELATIONSHIP & PATH UTILITIES
 * ========================================================================= */

export type RelMap = Map<string, { target: string; type: string }>;

function parseRelsXml(xml: string): RelMap {
  const map: RelMap = new Map();
  const re = /<(?:[a-z0-9_-]+:)?Relationship\b([^>]*?)\/?\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const id = getXmlAttr(m[1], 'Id');
    const target = getXmlAttr(m[1], 'Target');
    const type = getXmlAttr(m[1], 'Type') || '';
    if (id && target) {
      map.set(id, { target, type });
    }
  }
  return map;
}

function toPartRelsPath(partPath: string): string {
  const dir = path.posix.dirname(partPath);
  const base = path.posix.basename(partPath);
  return dir && dir !== '.' ? `${dir}/_rels/${base}.rels` : `_rels/${base}.rels`;
}

function resolveZipRelTarget(zip: RandomAccessZip, baseDir: string, target: string): string | null {
  const candidates: string[] = [];
  const normalize = (t: string) => {
    const stripped = t.split('#')[0].split('?')[0].trim().replace(/\\/g, '/');
    if (stripped.startsWith('/')) return stripped.replace(/^\/+/, '');
    const parts = `${baseDir}/${stripped}`.split('/');
    const out: string[] = [];
    for (const p of parts) {
      if (!p || p === '.') continue;
      if (p === '..') out.pop();
      else out.push(p);
    }
    return out.join('/');
  };
  try {
    const decoded = decodeURIComponent(target);
    if (decoded !== target) candidates.push(normalize(decoded));
  } catch {
    // ignore malformed URI sequence
  }
  candidates.push(normalize(target));
  for (const c of candidates) {
    const entry = zip.getEntry(c);
    if (entry) return entry.name;
  }
  return null;
}

function loadPartRels(zip: RandomAccessZip, partPath: string): RelMap {
  const relsPath = toPartRelsPath(partPath);
  if (!zip.hasEntry(relsPath)) return new Map();
  try {
    return parseRelsXml(zip.readEntryText(relsPath, 4 * 1024 * 1024));
  } catch {
    return new Map();
  }
}

/* =========================================================================
 * 3. THEME, COLOR MAP, TINT/SHADE/LUMMOD COLOR ENGINE
 * ========================================================================= */

export interface OoxmlTheme {
  colors: Record<string, string>; // dk1, lt1, dk2, lt2, accent1..accent6, hlink, folHlink
  majorFont: string;
  minorFont: string;
}

const DEFAULT_THEME: OoxmlTheme = {
  colors: {
    dk1: '#000000',
    lt1: '#FFFFFF',
    dk2: '#1F497D',
    lt2: '#EEECE1',
    accent1: '#4F81BD',
    accent2: '#C0504D',
    accent3: '#9BBB59',
    accent4: '#8064A2',
    accent5: '#4BACC6',
    accent6: '#F79646',
    hlink: '#0000FF',
    folhlink: '#800080',
  },
  majorFont: 'Calibri Light',
  minorFont: 'Calibri',
};

const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink',
};

const PRESET_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  silver: '#C0C0C0',
  gray: '#808080',
  grey: '#808080',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00FF00',
  aqua: '#00FFFF',
  teal: '#008080',
  navy: '#000080',
  fuchsia: '#FF00FF',
  purple: '#800080',
  orange: '#FFA500',
  dkgray: '#A9A9A9',
  ltgray: '#D3D3D3',
  dkblue: '#00008B',
  ltblue: '#ADD8E6',
};

function parseThemeXml(themeXml: string): OoxmlTheme {
  const theme: OoxmlTheme = {
    colors: { ...DEFAULT_THEME.colors },
    majorFont: DEFAULT_THEME.majorFont,
    minorFont: DEFAULT_THEME.minorFont,
  };
  const schemeMatch = themeXml.match(/<(?:[a-z0-9_-]+:)?clrScheme\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?clrScheme>/i);
  if (schemeMatch) {
    const slots = parseDirectChildElements(schemeMatch[1]);
    for (const slot of slots) {
      const srgb = slot.innerXml.match(/<(?:[a-z0-9_-]+:)?srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/i);
      const sys = slot.innerXml.match(/<(?:[a-z0-9_-]+:)?sysClr\b([^>]*)/i);
      if (srgb) {
        theme.colors[slot.localName] = `#${srgb[1].toUpperCase()}`;
      } else if (sys) {
        const lastClr = getXmlAttr(sys[1], 'lastClr');
        const val = getXmlAttr(sys[1], 'val');
        if (lastClr && /^[0-9A-Fa-f]{6}$/.test(lastClr)) {
          theme.colors[slot.localName] = `#${lastClr.toUpperCase()}`;
        } else if (val === 'windowText') {
          theme.colors[slot.localName] = '#000000';
        } else if (val === 'window') {
          theme.colors[slot.localName] = '#FFFFFF';
        }
      }
    }
  }

  const fontSchemeMatch = themeXml.match(
    /<(?:[a-z0-9_-]+:)?fontScheme\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?fontScheme>/i
  );
  if (fontSchemeMatch) {
    const major = fontSchemeMatch[1].match(
      /<(?:[a-z0-9_-]+:)?majorFont\b[^>]*>[\s\S]*?<(?:[a-z0-9_-]+:)?latin\b[^>]*typeface="([^"]+)"/i
    );
    const minor = fontSchemeMatch[1].match(
      /<(?:[a-z0-9_-]+:)?minorFont\b[^>]*>[\s\S]*?<(?:[a-z0-9_-]+:)?latin\b[^>]*typeface="([^"]+)"/i
    );
    if (major?.[1] && major[1] !== '+mj-lt') theme.majorFont = decodeXmlEntities(major[1]);
    if (minor?.[1] && minor[1] !== '+mn-lt') theme.minorFont = decodeXmlEntities(minor[1]);
  }
  return theme;
}

function parseColorMap(xml: string, base: Record<string, string>): Record<string, string> {
  const m = xml.match(/<(?:[a-z0-9_-]+:)?clrMap(?:Ovr)?\b([^>]*)/i);
  if (!m) return base;
  const attrs = m[1];
  const next = { ...base };
  for (const k of ['bg1', 'tx1', 'bg2', 'tx2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const v = getXmlAttr(attrs, k);
    if (v) next[k] = v;
  }
  return next;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (x: number) => clampByte(x).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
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
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    clampByte(hue2rgb(p, q, h) * 255),
    clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

interface ResolvedColor {
  css: string;
  hex: string;
  alpha: number;
}

function resolveColorNode(
  colorContainerInnerXml: string,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  phClrHex?: string
): ResolvedColor | null {
  const children = parseDirectChildElements(colorContainerInnerXml);
  for (const ch of children) {
    let baseHex: string | null = null;
    if (ch.localName === 'srgbclr') {
      const val = getXmlAttr(ch.attrs, 'val');
      if (val && /^[0-9A-Fa-f]{6}$/.test(val)) baseHex = `#${val.toUpperCase()}`;
    } else if (ch.localName === 'schemeclr') {
      const val = getXmlAttr(ch.attrs, 'val') || '';
      const valLower = val.toLowerCase();
      if (valLower === 'phclr' && phClrHex) {
        baseHex = phClrHex;
      } else {
        const mapped = clrMap[val] || clrMap[valLower] || val;
        baseHex = theme.colors[mapped.toLowerCase()] || theme.colors[mapped] || theme.colors[valLower] || null;
      }
    } else if (ch.localName === 'sysclr') {
      const lastClr = getXmlAttr(ch.attrs, 'lastClr');
      const val = getXmlAttr(ch.attrs, 'val');
      if (lastClr && /^[0-9A-Fa-f]{6}$/.test(lastClr)) baseHex = `#${lastClr.toUpperCase()}`;
      else if (val === 'windowText') baseHex = '#000000';
      else if (val === 'window') baseHex = '#FFFFFF';
    } else if (ch.localName === 'prstclr') {
      const val = (getXmlAttr(ch.attrs, 'val') || '').toLowerCase();
      baseHex = PRESET_COLORS[val] || null;
    }

    if (!baseHex) continue;

    let [r, g, b] = hexToRgb(baseHex);
    let alpha = 1;

    if (ch.innerXml) {
      const mods = parseDirectChildElements(ch.innerXml);
      let [h, s, l] = rgbToHsl(r, g, b);
      let hslDirty = false;
      for (const m of mods) {
        const v = Number(getXmlAttr(m.attrs, 'val'));
        if (!Number.isFinite(v)) continue;
        const frac = v / 100000;
        if (m.localName === 'lummod') {
          l = Math.max(0, Math.min(1, l * frac));
          hslDirty = true;
        } else if (m.localName === 'lumoff') {
          l = Math.max(0, Math.min(1, l + frac));
          hslDirty = true;
        } else if (m.localName === 'satmod') {
          s = Math.max(0, Math.min(1, s * frac));
          hslDirty = true;
        } else if (m.localName === 'tint') {
          if (hslDirty) {
            [r, g, b] = hslToRgb(h, s, l);
            hslDirty = false;
          }
          r = r + (255 - r) * (1 - frac);
          g = g + (255 - g) * (1 - frac);
          b = b + (255 - b) * (1 - frac);
          [h, s, l] = rgbToHsl(r, g, b);
        } else if (m.localName === 'shade') {
          if (hslDirty) {
            [r, g, b] = hslToRgb(h, s, l);
            hslDirty = false;
          }
          r = r * frac;
          g = g * frac;
          b = b * frac;
          [h, s, l] = rgbToHsl(r, g, b);
        } else if (m.localName === 'alpha') {
          alpha = Math.max(0, Math.min(1, frac));
        }
      }
      if (hslDirty) {
        [r, g, b] = hslToRgb(h, s, l);
      }
    }

    const finalHex = rgbToHex(r, g, b);
    const css = alpha < 0.999 ? `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Number(alpha.toFixed(3))})` : finalHex;
    return { css, hex: finalHex, alpha };
  }
  return null;
}

/* =========================================================================
 * 4. ENHANCED OMML EQUATION -> LATEX -> KATEX
 * ========================================================================= */

export function ommlToLatexEnhanced(xml: string): string {
  const convert = (node: string): string => {
    let out = node;

    // Repeated passes cleanly resolve nested fractions/roots/matrices inside expressions
    for (let pass = 0; pass < 4; pass += 1) {
      const prev = out;

      // Matrix <m:m><m:mr><m:e>...</m:e></m:mr></m:m>
      out = out.replace(/<m:m\b[^>]*>([\s\S]*?)<\/m:m>/gi, (_, inner) => {
        const rows: string[] = [];
        const mrRe = /<m:mr\b[^>]*>([\s\S]*?)<\/m:mr>/gi;
        let mrm: RegExpExecArray | null;
        while ((mrm = mrRe.exec(inner)) !== null) {
          const cells: string[] = [];
          const eRe = /<m:e\b[^>]*>([\s\S]*?)<\/m:e>/gi;
          let em: RegExpExecArray | null;
          while ((em = eRe.exec(mrm[1])) !== null) {
            cells.push(convert(em[1]));
          }
          if (cells.length > 0) rows.push(cells.join(' & '));
        }
        return rows.length > 0 ? `\\begin{bmatrix} ${rows.join(' \\\\ ')} \\end{bmatrix}` : '';
      });

      // Delimiters <m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e>...</m:e></m:d>
      out = out.replace(/<m:d\b[^>]*>([\s\S]*?)<\/m:d>/gi, (_, inner) => {
        const begM = inner.match(/<m:begChr\b[^>]*m:val="([^"]*)"/i);
        const endM = inner.match(/<m:endChr\b[^>]*m:val="([^"]*)"/i);
        const sepM = inner.match(/<m:sepChr\b[^>]*m:val="([^"]*)"/i);
        const beg = begM ? decodeXmlEntities(begM[1]) : '(';
        const end = endM ? decodeXmlEntities(endM[1]) : ')';
        const sep = sepM ? decodeXmlEntities(sepM[1]) : ', ';
        const parts: string[] = [];
        const eRe = /<m:e\b[^>]*>([\s\S]*?)<\/m:e>/gi;
        let em: RegExpExecArray | null;
        while ((em = eRe.exec(inner)) !== null) parts.push(convert(em[1]));
        const lDelim = beg === '[' || beg === '(' || beg === '|' ? beg : beg === '{' ? '\\{' : '.';
        const rDelim = end === ']' || end === ')' || end === '|' ? end : end === '}' ? '\\}' : '.';
        return `\\left${lDelim} ${parts.join(` ${sep} `)} \\right${rDelim}`;
      });

      // Fractions <m:f>
      out = out.replace(
        /<m:f\b[^>]*>[\s\S]*?<m:num>([\s\S]*?)<\/m:num>[\s\S]*?<m:den>([\s\S]*?)<\/m:den>[\s\S]*?<\/m:f>/gi,
        (_, num, den) => `\\frac{${convert(num)}}{${convert(den)}}`
      );

      // Radicals <m:rad>
      out = out.replace(/<m:rad\b[^>]*>([\s\S]*?)<\/m:rad>/gi, (_, inner) => {
        const degM = inner.match(/<m:deg>([\s\S]*?)<\/m:deg>/i);
        const eM = inner.match(/<m:e>([\s\S]*?)<\/m:e>/i);
        const deg = degM ? convert(degM[1]).trim() : '';
        const body = eM ? convert(eM[1]).trim() : '';
        return deg ? `\\sqrt[${deg}]{${body}}` : `\\sqrt{${body}}`;
      });

      // Sub-Superscript
      out = out.replace(
        /<m:sSubSup\b[^>]*>[\s\S]*?<m:e>([\s\S]*?)<\/m:e>[\s\S]*?<m:sub>([\s\S]*?)<\/m:sub>[\s\S]*?<m:sup>([\s\S]*?)<\/m:sup>[\s\S]*?<\/m:sSubSup>/gi,
        (_, base, sub, sup) => `{${convert(base)}}_{${convert(sub)}}^{${convert(sup)}}`
      );

      // Superscript
      out = out.replace(
        /<m:sSup\b[^>]*>[\s\S]*?<m:e>([\s\S]*?)<\/m:e>[\s\S]*?<m:sup>([\s\S]*?)<\/m:sup>[\s\S]*?<\/m:sSup>/gi,
        (_, base, sup) => `{${convert(base)}}^{${convert(sup)}}`
      );

      // Subscript
      out = out.replace(
        /<m:sSub\b[^>]*>[\s\S]*?<m:e>([\s\S]*?)<\/m:e>[\s\S]*?<m:sub>([\s\S]*?)<\/m:sub>[\s\S]*?<\/m:sSub>/gi,
        (_, base, sub) => `{${convert(base)}}_{${convert(sub)}}`
      );

      // N-ary operators
      out = out.replace(/<m:nary\b[^>]*>([\s\S]*?)<\/m:nary>/gi, (_, inner) => {
        const chrMatch = inner.match(/<m:chr\b[^>]*m:val="([^"]*)"/i);
        const chr = chrMatch ? decodeXmlEntities(chrMatch[1]) : '∫';
        const op =
          chr === '∑'
            ? '\\sum'
            : chr === '∏'
            ? '\\prod'
            : chr === '∬'
            ? '\\iint'
            : chr === '∮'
            ? '\\oint'
            : '\\int';
        const subM = inner.match(/<m:sub>([\s\S]*?)<\/m:sub>/i);
        const supM = inner.match(/<m:sup>([\s\S]*?)<\/m:sup>/i);
        const eM = inner.match(/<m:e>([\s\S]*?)<\/m:e>/i);
        const sub = subM ? `_{${convert(subM[1]).trim()}}` : '';
        const sup = supM ? `^{${convert(supM[1]).trim()}}` : '';
        const body = eM ? convert(eM[1]).trim() : '';
        return `${op}${sub}${sup} ${body}`;
      });

      // Function application (sin, cos, lim, log)
      out = out.replace(
        /<m:func\b[^>]*>[\s\S]*?<m:fName>([\s\S]*?)<\/m:fName>[\s\S]*?<m:e>([\s\S]*?)<\/m:e>[\s\S]*?<\/m:func>/gi,
        (_, fn, arg) => `\\operatorname{${convert(fn).trim()}} ${convert(arg).trim()}`
      );

      // Accents / overbar
      out = out.replace(/<m:bar\b[^>]*>([\s\S]*?)<\/m:bar>/gi, (_, inner) => {
        const eM = inner.match(/<m:e>([\s\S]*?)<\/m:e>/i);
        return eM ? `\\overline{${convert(eM[1]).trim()}}` : '';
      });
      out = out.replace(/<m:acc\b[^>]*>([\s\S]*?)<\/m:acc>/gi, (_, inner) => {
        const chrM = inner.match(/<m:chr\b[^>]*m:val="([^"]*)"/i);
        const eM = inner.match(/<m:e>([\s\S]*?)<\/m:e>/i);
        const chr = chrM ? decodeXmlEntities(chrM[1]) : '^';
        const cmd = chr === '~' || chr === '˜' ? '\\tilde' : chr === '˙' ? '\\dot' : chr === '→' ? '\\vec' : '\\hat';
        return eM ? `${cmd}{${convert(eM[1]).trim()}}` : '';
      });

      if (out === prev) break;
    }

    const stripped = out.replace(/<m:t\b[^>]*>([\s\S]*?)<\/m:t>/gi, (_, t) => decodeXmlEntities(t));
    return stripped
      .replace(/<[^>]+>/g, '')
      .replace(/∞/g, '\\infty ')
      .replace(/×/g, '\\times ')
      .replace(/÷/g, '\\div ')
      .replace(/±/g, '\\pm ')
      .replace(/≤/g, '\\le ')
      .replace(/≥/g, '\\ge ')
      .replace(/≠/g, '\\ne ')
      .replace(/≈/g, '\\approx ')
      .replace(/→/g, '\\to ')
      .replace(/⇒/g, '\\Rightarrow ')
      .replace(/∂/g, '\\partial ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  return convert(xml);
}

function renderLatexSlideSafe(latex: string, displayMode: boolean): string {
  const clean = latex.trim();
  if (!clean) return '';
  try {
    return katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
  } catch {
    return `<code>${clean.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`;
  }
}

/* =========================================================================
 * 5. GEOMETRY, STROKE, FILL & TEXT RUN HELPERS
 * ========================================================================= */

interface XfrmBox {
  xPt: number;
  yPt: number;
  wPt: number;
  hPt: number;
  rotDeg: number;
  flipH: boolean;
  flipV: boolean;
  chXPt?: number;
  chYPt?: number;
  chWPt?: number;
  chHPt?: number;
}

function parseXfrm(containerInnerXml: string): XfrmBox | null {
  const children = parseDirectChildElements(containerInnerXml);
  const xfrm = findDirectChild(children, 'xfrm');
  if (!xfrm) return null;
  const xChildren = parseDirectChildElements(xfrm.innerXml);
  const off = findDirectChild(xChildren, 'off');
  const ext = findDirectChild(xChildren, 'ext');
  if (!off || !ext) return null;

  const xPt = (Number(getXmlAttr(off.attrs, 'x')) || 0) / EMU_PER_PT;
  const yPt = (Number(getXmlAttr(off.attrs, 'y')) || 0) / EMU_PER_PT;
  const wPt = (Number(getXmlAttr(ext.attrs, 'cx')) || 0) / EMU_PER_PT;
  const hPt = (Number(getXmlAttr(ext.attrs, 'cy')) || 0) / EMU_PER_PT;
  const rotRaw = Number(getXmlAttr(xfrm.attrs, 'rot') || 0);
  const rotDeg = Number.isFinite(rotRaw) ? rotRaw / 60000 : 0;
  const flipH = getXmlAttr(xfrm.attrs, 'flipH') === '1' || getXmlAttr(xfrm.attrs, 'flipH') === 'true';
  const flipV = getXmlAttr(xfrm.attrs, 'flipV') === '1' || getXmlAttr(xfrm.attrs, 'flipV') === 'true';

  const chOff = findDirectChild(xChildren, 'chOff');
  const chExt = findDirectChild(xChildren, 'chExt');
  return {
    xPt,
    yPt,
    wPt,
    hPt,
    rotDeg,
    flipH,
    flipV,
    chXPt: chOff ? (Number(getXmlAttr(chOff.attrs, 'x')) || 0) / EMU_PER_PT : undefined,
    chYPt: chOff ? (Number(getXmlAttr(chOff.attrs, 'y')) || 0) / EMU_PER_PT : undefined,
    chWPt: chExt ? (Number(getXmlAttr(chExt.attrs, 'cx')) || 0) / EMU_PER_PT : undefined,
    chHPt: chExt ? (Number(getXmlAttr(chExt.attrs, 'cy')) || 0) / EMU_PER_PT : undefined,
  };
}

interface AffineTransform {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
}

const IDENTITY_TRANSFORM: AffineTransform = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 };

function applyAffine(box: XfrmBox, t: AffineTransform): { xPt: number; yPt: number; wPt: number; hPt: number } {
  return {
    xPt: t.offsetX + box.xPt * t.scaleX,
    yPt: t.offsetY + box.yPt * t.scaleY,
    wPt: box.wPt * t.scaleX,
    hPt: box.hPt * t.scaleY,
  };
}

function parseFillFromContainer(
  spPrInnerXml: string,
  styleXml: string | undefined,
  theme: OoxmlTheme,
  clrMap: Record<string, string>
): SlideFillSpec | undefined {
  const children = parseDirectChildElements(spPrInnerXml);
  if (findDirectChild(children, 'noFill')) {
    return { type: 'none' };
  }
  const solid = findDirectChild(children, 'solidFill');
  if (solid) {
    const col = resolveColorNode(solid.innerXml, theme, clrMap);
    if (col) {
      return { type: 'solid', color: col.css, opacity: col.alpha };
    }
  }
  const grad = findDirectChild(children, 'gradFill');
  if (grad) {
    const gsLst = grad.innerXml.match(/<(?:[a-z0-9_-]+:)?gsLst\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?gsLst>/i);
    const stops: SlideGradientStop[] = [];
    if (gsLst) {
      for (const gs of parseDirectChildElements(gsLst[1])) {
        if (gs.localName !== 'gs') continue;
        const posPct = Math.max(0, Math.min(100, (Number(getXmlAttr(gs.attrs, 'pos')) || 0) / 1000));
        const col = resolveColorNode(gs.innerXml, theme, clrMap);
        if (col) stops.push({ posPct, color: col.css });
      }
    }
    const linM = grad.innerXml.match(/<(?:[a-z0-9_-]+:)?lin\b([^>]*)/i);
    const angRaw = linM ? Number(getXmlAttr(linM[1], 'ang') || 0) : 0;
    const angleDeg = (angRaw / 60000 + 90) % 360;
    if (stops.length > 0) {
      stops.sort((a, b) => a.posPct - b.posPct);
      return { type: 'gradient', gradient: { angleDeg, stops } };
    }
  }
  if (styleXml) {
    const fillRefM = styleXml.match(/<(?:[a-z0-9_-]+:)?fillRef\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?fillRef>/i);
    if (fillRefM) {
      const idx = Number(getXmlAttr(fillRefM[1], 'idx') || 0);
      if (idx > 0) {
        const col = resolveColorNode(fillRefM[2], theme, clrMap);
        if (col) return { type: 'solid', color: col.css, opacity: col.alpha };
      }
    }
  }
  return undefined;
}

function parseArrowHeadType(attrs: string | null): SlideStrokeSpec['headEnd'] {
  if (!attrs) return 'none';
  const type = (getXmlAttr(attrs, 'type') || 'none').toLowerCase();
  if (type === 'triangle' || type === 'stealth' || type === 'oval' || type === 'diamond' || type === 'arrow') {
    return type;
  }
  return 'none';
}

function parseStrokeFromContainer(
  spPrInnerXml: string,
  styleXml: string | undefined,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  isConnectorOrLine = false
): SlideStrokeSpec | undefined {
  const children = parseDirectChildElements(spPrInnerXml);
  const ln = findDirectChild(children, 'ln');
  if (ln) {
    const lnChildren = parseDirectChildElements(ln.innerXml);
    if (findDirectChild(lnChildren, 'noFill')) return undefined;
    const wRaw = Number(getXmlAttr(ln.attrs, 'w'));
    const widthPt = Number.isFinite(wRaw) && wRaw > 0 ? Math.max(0.5, wRaw / EMU_PER_PT) : 1;
    const solid = findDirectChild(lnChildren, 'solidFill');
    const col = solid ? resolveColorNode(solid.innerXml, theme, clrMap) : null;
    const dashEl = findDirectChild(lnChildren, 'prstDash');
    const dashVal = (dashEl ? getXmlAttr(dashEl.attrs, 'val') : null) || 'solid';
    const dash: SlideStrokeSpec['dash'] =
      dashVal === 'dash' || dashVal === 'lgDash'
        ? 'dash'
        : dashVal === 'dot' || dashVal === 'sysDot'
        ? 'dot'
        : dashVal === 'dashDot' || dashVal === 'lgDashDot'
        ? 'dashDot'
        : 'solid';
    const headEndEl = findDirectChild(lnChildren, 'headEnd');
    const tailEndEl = findDirectChild(lnChildren, 'tailEnd');
    const headEnd = parseArrowHeadType(headEndEl?.attrs || null);
    const tailEnd = parseArrowHeadType(tailEndEl?.attrs || null);

    if (col || isConnectorOrLine || styleXml) {
      return {
        color: col?.css || '#334155',
        widthPt,
        dash,
        headEnd,
        tailEnd,
      };
    }
  }
  if (styleXml) {
    const lnRefM = styleXml.match(/<(?:[a-z0-9_-]+:)?lnRef\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?lnRef>/i);
    if (lnRefM) {
      const idx = Number(getXmlAttr(lnRefM[1], 'idx') || 0);
      if (idx > 0) {
        const col = resolveColorNode(lnRefM[2], theme, clrMap);
        if (col) {
          return { color: col.css, widthPt: 1, dash: 'solid', headEnd: 'none', tailEnd: 'none' };
        }
      }
    }
  }
  return undefined;
}

function parseCustomGeomSvgPath(spPrInnerXml: string): { path: string; w: number; h: number } | undefined {
  const custM = spPrInnerXml.match(/<(?:[a-z0-9_-]+:)?custGeom\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?custGeom>/i);
  if (!custM) return undefined;
  const pathM = custM[1].match(/<(?:[a-z0-9_-]+:)?path\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?path>/i);
  if (!pathM) return undefined;
  const w = Math.max(1, Number(getXmlAttr(pathM[1], 'w')) || 100);
  const h = Math.max(1, Number(getXmlAttr(pathM[1], 'h')) || 100);
  const cmds: string[] = [];
  const children = parseDirectChildElements(pathM[2]);
  for (const cmd of children) {
    const pts = parseDirectChildElements(cmd.innerXml)
      .filter((c) => c.localName === 'pt')
      .map((pt) => ({
        x: Number(getXmlAttr(pt.attrs, 'x')) || 0,
        y: Number(getXmlAttr(pt.attrs, 'y')) || 0,
      }));
    if (cmd.localName === 'moveto' && pts[0]) {
      cmds.push(`M ${pts[0].x} ${pts[0].y}`);
    } else if (cmd.localName === 'lnto' && pts[0]) {
      cmds.push(`L ${pts[0].x} ${pts[0].y}`);
    } else if (cmd.localName === 'cubicbezto' && pts.length >= 3) {
      cmds.push(`C ${pts[0].x} ${pts[0].y}, ${pts[1].x} ${pts[1].y}, ${pts[2].x} ${pts[2].y}`);
    } else if (cmd.localName === 'quadbezto' && pts.length >= 2) {
      cmds.push(`Q ${pts[0].x} ${pts[0].y}, ${pts[1].x} ${pts[1].y}`);
    } else if (cmd.localName === 'close') {
      cmds.push('Z');
    }
  }
  if (cmds.length === 0) return undefined;
  return { path: cmds.join(' '), w, h };
}

interface TextStyleDefaults {
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  fontFamily?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  bullet?: string;
}

function resolveFontFamily(raw: string | null, theme: OoxmlTheme): string | undefined {
  if (!raw) return undefined;
  if (raw === '+mj-lt' || raw === '+mj-ea' || raw === '+mj-cs') return theme.majorFont;
  if (raw === '+mn-lt' || raw === '+mn-ea' || raw === '+mn-cs') return theme.minorFont;
  return raw;
}

function parseRPrStyle(
  rPrNode: XmlNodeSlice | undefined,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  fallback: TextStyleDefaults
): TextStyleDefaults {
  if (!rPrNode) return { ...fallback };
  const attrs = rPrNode.attrs;
  const szRaw = getXmlAttr(attrs, 'sz');
  const bRaw = getXmlAttr(attrs, 'b');
  const iRaw = getXmlAttr(attrs, 'i');
  const children = parseDirectChildElements(rPrNode.innerXml);
  const solid = findDirectChild(children, 'solidFill');
  const col = solid ? resolveColorNode(solid.innerXml, theme, clrMap) : null;
  const latin = findDirectChild(children, 'latin');
  const typeface = latin ? resolveFontFamily(getXmlAttr(latin.attrs, 'typeface'), theme) : undefined;

  return {
    fontSizePt: szRaw ? Math.max(6, Number(szRaw) / 100) : fallback.fontSizePt,
    bold: bRaw !== null ? bRaw === '1' || bRaw === 'true' : fallback.bold,
    italic: iRaw !== null ? iRaw === '1' || iRaw === 'true' : fallback.italic,
    color: col ? col.css : fallback.color,
    fontFamily: typeface || fallback.fontFamily,
    align: fallback.align,
    bullet: fallback.bullet,
  };
}

function extractLstStyleByLevel(
  lstStyleXml: string | undefined,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  baseDefault: TextStyleDefaults
): Record<number, TextStyleDefaults> {
  const out: Record<number, TextStyleDefaults> = { 0: { ...baseDefault } };
  if (!lstStyleXml) return out;
  const children = parseDirectChildElements(lstStyleXml);
  for (const ch of children) {
    const m = ch.localName.match(/^lvl(\d)pPr$/i);
    if (!m) continue;
    const lvl = Math.max(0, Number(m[1]) - 1);
    const algnRaw = getXmlAttr(ch.attrs, 'algn');
    const align: TextStyleDefaults['align'] =
      algnRaw === 'ctr' ? 'center' : algnRaw === 'r' ? 'right' : algnRaw === 'just' ? 'justify' : algnRaw === 'l' ? 'left' : baseDefault.align;
    const pCh = parseDirectChildElements(ch.innerXml);
    const defRPr = findDirectChild(pCh, 'defRPr');
    const buChar = findDirectChild(pCh, 'buChar');
    const buNone = findDirectChild(pCh, 'buNone');
    const bullet = buNone ? '' : buChar ? getXmlAttr(buChar.attrs, 'char') || '•' : baseDefault.bullet;
    out[lvl] = {
      ...parseRPrStyle(defRPr, theme, clrMap, baseDefault),
      align,
      bullet,
    };
  }
  return out;
}

function parseParagraphsFromTxBody(
  txBodyXml: string,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  levelDefaults: Record<number, TextStyleDefaults>,
  slideNumber: number,
  fontRefColor?: string
): {
  paragraphs: SlideParagraph[];
  textVAlign: 'top' | 'middle' | 'bottom';
  insetsPt: { l: number; r: number; t: number; b: number };
} {
  const children = parseDirectChildElements(txBodyXml);
  const bodyPr = findDirectChild(children, 'bodyPr');
  const anchorRaw = bodyPr ? getXmlAttr(bodyPr.attrs, 'anchor') : null;
  const textVAlign: 'top' | 'middle' | 'bottom' =
    anchorRaw === 'ctr' ? 'middle' : anchorRaw === 'b' ? 'bottom' : 'top';
  const insetsPt = {
    l: bodyPr && getXmlAttr(bodyPr.attrs, 'lIns') !== null ? Number(getXmlAttr(bodyPr.attrs, 'lIns')) / EMU_PER_PT : 7.2,
    r: bodyPr && getXmlAttr(bodyPr.attrs, 'rIns') !== null ? Number(getXmlAttr(bodyPr.attrs, 'rIns')) / EMU_PER_PT : 7.2,
    t: bodyPr && getXmlAttr(bodyPr.attrs, 'tIns') !== null ? Number(getXmlAttr(bodyPr.attrs, 'tIns')) / EMU_PER_PT : 3.6,
    b: bodyPr && getXmlAttr(bodyPr.attrs, 'bIns') !== null ? Number(getXmlAttr(bodyPr.attrs, 'bIns')) / EMU_PER_PT : 3.6,
  };

  // Include shape's own lstStyle merged over inherited defaults
  const ownLstStyle = findDirectChild(children, 'lstStyle');
  const mergedDefaults: Record<number, TextStyleDefaults> = { ...levelDefaults };
  if (ownLstStyle) {
    const parsedOwn = extractLstStyleByLevel(ownLstStyle.innerXml, theme, clrMap, mergedDefaults[0] || {});
    for (const [k, v] of Object.entries(parsedOwn)) {
      mergedDefaults[Number(k)] = { ...(mergedDefaults[Number(k)] || mergedDefaults[0]), ...v };
    }
  }

  const pNodes = findDirectChildren(children, 'p');
  const paragraphs: SlideParagraph[] = [];

  for (const pNode of pNodes) {
    const pChildren = parseDirectChildElements(pNode.innerXml);
    const pPr = findDirectChild(pChildren, 'pPr');
    const lvl = pPr && getXmlAttr(pPr.attrs, 'lvl') ? Math.max(0, Number(getXmlAttr(pPr.attrs, 'lvl'))) : 0;
    const baseStyle = mergedDefaults[lvl] || mergedDefaults[0] || {};

    let align: SlideParagraph['align'] = baseStyle.align || 'left';
    let bullet: string | undefined = baseStyle.bullet;
    let indentPt = lvl > 0 ? lvl * 18 : 0;
    let spaceBeforePt: number | undefined;
    let spaceAfterPt: number | undefined;

    if (pPr) {
      const algn = getXmlAttr(pPr.attrs, 'algn');
      if (algn === 'ctr') align = 'center';
      else if (algn === 'r') align = 'right';
      else if (algn === 'just') align = 'justify';
      else if (algn === 'l') align = 'left';

      const marL = getXmlAttr(pPr.attrs, 'marL');
      if (marL !== null && Number.isFinite(Number(marL))) {
        indentPt = Math.max(0, Number(marL) / EMU_PER_PT);
      }

      const pPrCh = parseDirectChildElements(pPr.innerXml);
      if (findDirectChild(pPrCh, 'buNone')) {
        bullet = undefined;
      } else {
        const buChar = findDirectChild(pPrCh, 'buChar');
        const buAuto = findDirectChild(pPrCh, 'buAutoNum');
        if (buChar) bullet = getXmlAttr(buChar.attrs, 'char') || '•';
        else if (buAuto) bullet = '•';
      }

      const spcBef = findDirectChild(pPrCh, 'spcBef');
      const spcBefPts = spcBef?.innerXml.match(/<(?:[a-z0-9_-]+:)?spcPts\b[^>]*val="(\d+)"/i);
      if (spcBefPts) spaceBeforePt = Number(spcBefPts[1]) / 100;

      const spcAft = findDirectChild(pPrCh, 'spcAft');
      const spcAftPts = spcAft?.innerXml.match(/<(?:[a-z0-9_-]+:)?spcPts\b[^>]*val="(\d+)"/i);
      if (spcAftPts) spaceAfterPt = Number(spcAftPts[1]) / 100;
    }

    const runs: SlideTextRun[] = [];
    const buildRunFromNode = (node: XmlNodeSlice): SlideTextRun | null => {
      const rCh = parseDirectChildElements(node.innerXml);
      const rPr = findDirectChild(rCh, 'rPr');
      const tNode = findDirectChild(rCh, 't');
      let rawText = tNode ? decodeXmlEntities(tNode.innerXml) : '';
      if (node.localName === 'fld') {
        const fldType = (getXmlAttr(node.attrs, 'type') || '').toLowerCase();
        if (fldType === 'slidenum') {
          rawText = String(slideNumber);
        }
      }
      if (!rawText) return null;

      const szRaw = rPr ? getXmlAttr(rPr.attrs, 'sz') : null;
      const bRaw = rPr ? getXmlAttr(rPr.attrs, 'b') : null;
      const iRaw = rPr ? getXmlAttr(rPr.attrs, 'i') : null;
      const uRaw = rPr ? getXmlAttr(rPr.attrs, 'u') : null;
      const strikeRaw = rPr ? getXmlAttr(rPr.attrs, 'strike') : null;
      const baseRaw = rPr ? Number(getXmlAttr(rPr.attrs, 'baseline') || 0) : 0;

      const rPrCh = rPr ? parseDirectChildElements(rPr.innerXml) : [];
      const solid = findDirectChild(rPrCh, 'solidFill');
      const col = solid ? resolveColorNode(solid.innerXml, theme, clrMap) : null;
      const latin = findDirectChild(rPrCh, 'latin');
      const fontFamily = (latin ? resolveFontFamily(getXmlAttr(latin.attrs, 'typeface'), theme) : undefined) || baseStyle.fontFamily;

      return {
        text: rawText,
        fontSizePt: szRaw ? Math.max(6, Number(szRaw) / 100) : baseStyle.fontSizePt || 16,
        bold: bRaw !== null ? bRaw === '1' || bRaw === 'true' : baseStyle.bold,
        italic: iRaw !== null ? iRaw === '1' || iRaw === 'true' : baseStyle.italic,
        underline: uRaw ? uRaw !== 'none' : false,
        strike: strikeRaw ? strikeRaw !== 'noStrike' : false,
        superscript: baseRaw > 15000,
        subscript: baseRaw < -15000,
        fontFamily,
        color: col?.css || baseStyle.color || fontRefColor || '#111827',
      };
    };

    const appendNodeContent = (node: XmlNodeSlice) => {
      if (node.localName === 'r' || node.localName === 'fld') {
        const built = buildRunFromNode(node);
        if (built) runs.push(built);
      } else if (node.localName === 't') {
        const txt = decodeXmlEntities(node.innerXml);
        if (txt) {
          runs.push({
            text: txt,
            fontSizePt: baseStyle.fontSizePt || 16,
            bold: baseStyle.bold,
            italic: baseStyle.italic,
            fontFamily: baseStyle.fontFamily,
            color: baseStyle.color || fontRefColor || '#111827',
          });
        }
      } else if (node.localName === 'br') {
        runs.push({ isLineBreak: true, text: '\n' });
      } else if (node.localName === 'omathpara' || node.localName === 'omath') {
        const latex = ommlToLatexEnhanced(node.rawXml);
        if (latex) {
          const isDisp = node.localName === 'omathpara';
          runs.push({
            mathLatex: latex,
            mathDisplay: isDisp,
            mathHtml: renderLatexSlideSafe(latex, isDisp),
            fontSizePt: baseStyle.fontSizePt || 16,
            color: baseStyle.color || fontRefColor || '#111827',
          });
        }
      } else if (node.localName === 'alternatecontent') {
        // Unwrap Fallback or Choice inside AlternateContent (e.g. embedded equation containers)
        const acCh = parseDirectChildElements(node.innerXml);
        const choice = findDirectChild(acCh, 'choice') || findDirectChild(acCh, 'fallback');
        if (choice) {
          for (const sub of parseDirectChildElements(choice.innerXml)) {
            appendNodeContent(sub);
          }
        }
      } else if (node.localName === 'math') {
        // Standalone <a14:m> math wrapper holding <m:oMathPara> or <m:oMath>
        for (const sub of parseDirectChildElements(node.innerXml)) {
          appendNodeContent(sub);
        }
      } else if (node.localName === 'm') {
        for (const sub of parseDirectChildElements(node.innerXml)) {
          appendNodeContent(sub);
        }
      }
    };

    for (const child of pChildren) {
      appendNodeContent(child);
    }

    // Even check raw nested OMML if wrapped deeply inside non-standard DrawingML elements
    if (runs.length === 0 && /<m:oMath/i.test(pNode.innerXml)) {
      const mRe = /<m:oMathPara\b[^>]*>[\s\S]*?<\/m:oMathPara>|<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>/gi;
      let mm: RegExpExecArray | null;
      while ((mm = mRe.exec(pNode.innerXml)) !== null) {
        const latex = ommlToLatexEnhanced(mm[0]);
        if (latex) {
          const isDisp = /^<m:oMathPara/i.test(mm[0]);
          runs.push({
            mathLatex: latex,
            mathDisplay: isDisp,
            mathHtml: renderLatexSlideSafe(latex, isDisp),
            fontSizePt: baseStyle.fontSizePt || 16,
            color: baseStyle.color || fontRefColor || '#111827',
          });
        }
      }
    }

    if (runs.length > 0) {
      paragraphs.push({
        align,
        bullet,
        level: lvl,
        indentPt,
        spaceBeforePt,
        spaceAfterPt,
        runs,
      });
    }
  }

  return { paragraphs, textVAlign, insetsPt };
}

/* =========================================================================
 * 6. TABLE & CHART EXTRACTORS
 * ========================================================================= */

function parsePptxTable(
  tblXml: string,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  slideNumber: number
): SlideTableData | undefined {
  const tblNode = parseRootInnerXml(tblXml, 'tbl');
  if (!tblNode) return undefined;
  const tblChildren = parseDirectChildElements(tblNode.innerXml);
  const grid = findDirectChild(tblChildren, 'tblGrid');
  const colWidthsRaw = grid
    ? findDirectChildren(parseDirectChildElements(grid.innerXml), 'gridCol').map((c) => Number(getXmlAttr(c.attrs, 'w')) || 1)
    : [];
  const totalGridW = colWidthsRaw.reduce((acc, w) => acc + Math.max(1, w), 0) || 1;
  const colWidthsPct = colWidthsRaw.map((w) => Number(((Math.max(1, w) / totalGridW) * 100).toFixed(2)));

  const trNodes = findDirectChildren(tblChildren, 'tr');
  const rows: SlideTableCell[][] = [];
  const rowHeightsPt: number[] = [];

  for (let rIdx = 0; rIdx < trNodes.length; rIdx += 1) {
    const tr = trNodes[rIdx];
    const hRaw = Number(getXmlAttr(tr.attrs, 'h')) || 0;
    if (hRaw > 0) rowHeightsPt.push(hRaw / EMU_PER_PT);
    const tcNodes = findDirectChildren(parseDirectChildElements(tr.innerXml), 'tc');
    const rowCells: SlideTableCell[] = [];
    for (const tc of tcNodes) {
      if (getXmlAttr(tc.attrs, 'hMerge') === '1' || getXmlAttr(tc.attrs, 'vMerge') === '1') {
        continue;
      }
      const colSpan = Math.max(1, Number(getXmlAttr(tc.attrs, 'gridSpan')) || 1);
      const rowSpan = Math.max(1, Number(getXmlAttr(tc.attrs, 'rowSpan')) || 1);
      const tcChildren = parseDirectChildElements(tc.innerXml);
      const tcPr = findDirectChild(tcChildren, 'tcPr');
      const txBody = findDirectChild(tcChildren, 'txBody');

      let fillColor: string | undefined;
      let vAlign: SlideTableCell['vAlign'] = 'middle';
      if (tcPr) {
        const anchor = getXmlAttr(tcPr.attrs, 'anchor');
        if (anchor === 't') vAlign = 'top';
        else if (anchor === 'b') vAlign = 'bottom';
        const tcPrFill = parseFillFromContainer(tcPr.innerXml, undefined, theme, clrMap);
        if (tcPrFill?.type === 'solid') fillColor = tcPrFill.color;
      }
      const cellParsed = txBody
        ? parseParagraphsFromTxBody(
            txBody.innerXml,
            theme,
            clrMap,
            { 0: { fontSizePt: 11, bold: rIdx === 0, color: '#111827' } },
            slideNumber
          )
        : { paragraphs: [] };

      rowCells.push({
        paragraphs: cellParsed.paragraphs,
        fillColor: fillColor || (rIdx === 0 ? '#E2E8F0' : '#FFFFFF'),
        colSpan,
        rowSpan,
        vAlign,
        borderColor: '#CBD5E1',
        borderWidthPt: 0.75,
      });
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }

  if (rows.length === 0) return undefined;
  return {
    colWidthsPct: colWidthsPct.length > 0 ? colWidthsPct : rows[0].map(() => Number((100 / Math.max(1, rows[0].length)).toFixed(2))),
    rowHeightsPt: rowHeightsPt.length > 0 ? rowHeightsPt : undefined,
    rows,
  };
}

function parsePptxChart(chartXml: string, theme: OoxmlTheme): SlideChartData | undefined {
  let chartType: SlideChartData['chartType'] = 'col';
  if (/<(?:c:)?lineChart\b/i.test(chartXml) || /<(?:c:)?line3DChart\b/i.test(chartXml)) chartType = 'line';
  else if (/<(?:c:)?pieChart\b/i.test(chartXml) || /<(?:c:)?pie3DChart\b/i.test(chartXml) || /<(?:c:)?doughnutChart\b/i.test(chartXml))
    chartType = 'pie';
  else if (/<(?:c:)?scatterChart\b/i.test(chartXml)) chartType = 'scatter';
  else if (/<(?:c:)?areaChart\b/i.test(chartXml)) chartType = 'area';
  else if (/<(?:c:)?barChart\b/i.test(chartXml)) {
    const barDir = chartXml.match(/<(?:c:)?barDir\b[^>]*val="([^"]+)"/i)?.[1];
    chartType = barDir === 'bar' ? 'bar' : 'col';
  }

  let title: string | undefined;
  const titleM = chartXml.match(/<(?:c:)?title\b[^>]*>([\s\S]*?)<\/(?:c:)?title>/i);
  if (titleM) {
    const tParts: string[] = [];
    const tRe = /<(?:[a-z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?t>/gi;
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(titleM[1])) !== null) tParts.push(decodeXmlEntities(m[1]));
    const joined = tParts.join('').trim();
    if (joined) title = joined;
  }

  const palette = [
    theme.colors.accent1 || '#2563EB',
    theme.colors.accent2 || '#DC2626',
    theme.colors.accent3 || '#16A34A',
    theme.colors.accent4 || '#9333EA',
    theme.colors.accent5 || '#0891B2',
    theme.colors.accent6 || '#EA580C',
  ];

  const categories: string[] = [];
  const series: SlideChartSeries[] = [];
  const serRe = /<(?:c:)?ser\b[^>]*>([\s\S]*?)<\/(?:c:)?ser>/gi;
  let sm: RegExpExecArray | null;
  let sIdx = 0;

  while ((sm = serRe.exec(chartXml)) !== null) {
    const serXml = sm[1];
    const txNameMatch = serXml.match(/<(?:c:)?tx\b[^>]*>[\s\S]*?<(?:c:)?v\b[^>]*>([\s\S]*?)<\/(?:c:)?v>/i);
    const serName = txNameMatch ? decodeXmlEntities(txNameMatch[1]).trim() : `Series ${sIdx + 1}`;

    if (categories.length === 0) {
      const catM = serXml.match(/<(?:c:)?cat\b[^>]*>([\s\S]*?)<\/(?:c:)?cat>/i);
      if (catM) {
        const ptRe = /<(?:c:)?v\b[^>]*>([\s\S]*?)<\/(?:c:)?v>/gi;
        let cm: RegExpExecArray | null;
        while ((cm = ptRe.exec(catM[1])) !== null) {
          categories.push(decodeXmlEntities(cm[1]).trim());
        }
      }
    }

    const valM = serXml.match(/<(?:c:)?(?:val|yVal)\b[^>]*>([\s\S]*?)<\/(?:c:)?(?:val|yVal)>/i);
    const values: number[] = [];
    if (valM) {
      const ptRe = /<(?:c:)?v\b[^>]*>([\s\S]*?)<\/(?:c:)?v>/gi;
      let vm: RegExpExecArray | null;
      while ((vm = ptRe.exec(valM[1])) !== null) {
        const n = Number(vm[1]);
        values.push(Number.isFinite(n) ? n : 0);
      }
    }

    if (values.length > 0) {
      series.push({
        name: serName,
        color: palette[sIdx % palette.length],
        values,
      });
      sIdx += 1;
    }
  }

  if (series.length === 0) return undefined;
  return { chartType, title, categories, series };
}

/* =========================================================================
 * 7. MASTER / LAYOUT / THEME BACKGROUND & PLACEHOLDER INHERITANCE
 * ========================================================================= */

interface PlaceholderRule {
  key: string; // `${type}:${idx}` or `type:${type}` or `idx:${idx}`
  type: string;
  idx: string;
  box?: XfrmBox;
  levelDefaults: Record<number, TextStyleDefaults>;
  fill?: SlideFillSpec;
  stroke?: SlideStrokeSpec;
}

interface ParsedLayerPart {
  partPath: string;
  partDir: string;
  rels: RelMap;
  clrMap: Record<string, string>;
  background?: SlideBackgroundSpec;
  showMasterSp: boolean;
  placeholders: Map<string, PlaceholderRule>;
  decorativeSpTreeXml?: string;
}

function normalizePhType(rawType: string): string {
  const t = rawType.toLowerCase();
  if (t === 'ctrtitle') return 'title';
  if (t === 'subtitle') return 'body';
  return t;
}

function parseBackgroundFromXml(
  xml: string,
  zip: RandomAccessZip,
  partDir: string,
  rels: RelMap,
  theme: OoxmlTheme,
  clrMap: Record<string, string>
): SlideBackgroundSpec | undefined {
  const bgM = xml.match(/<(?:[a-z0-9_-]+:)?bg\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?bg>/i);
  if (!bgM) return undefined;
  const bgInner = bgM[1];
  const bgPrM = bgInner.match(/<(?:[a-z0-9_-]+:)?bgPr\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?bgPr>/i);
  if (bgPrM) {
    const bgPr = bgPrM[1];
    const blipM = bgPr.match(/<(?:[a-z0-9_-]+:)?blip\b([^>]*?)\/?\s*>/i);
    if (blipM) {
      const rEmbed = getXmlRelAttr(blipM[1], 'embed');
      const rel = rEmbed ? rels.get(rEmbed) : undefined;
      const assetKey = rel ? resolveZipRelTarget(zip, partDir, rel.target) : null;
      if (assetKey && SAFE_MEDIA_EXTS.has(getLowerExtension(assetKey))) {
        return { imageAssetKey: assetKey };
      }
    }
    const fill = parseFillFromContainer(bgPr, undefined, theme, clrMap);
    if (fill?.type === 'solid') return { color: fill.color, opacity: fill.opacity };
    if (fill?.type === 'gradient' && fill.gradient) return { gradient: fill.gradient };
  }
  const bgRefM = bgInner.match(/<(?:[a-z0-9_-]+:)?bgRef\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?bgRef>/i);
  if (bgRefM) {
    const col = resolveColorNode(bgRefM[1], theme, clrMap);
    if (col) return { color: col.css, opacity: col.alpha };
  }
  return undefined;
}

function collectPlaceholdersFromSpTree(
  spTreeXml: string,
  theme: OoxmlTheme,
  clrMap: Record<string, string>,
  masterTxStyles: { title?: Record<number, TextStyleDefaults>; body?: Record<number, TextStyleDefaults>; other?: Record<number, TextStyleDefaults> }
): Map<string, PlaceholderRule> {
  const map = new Map<string, PlaceholderRule>();
  for (const node of parseDirectChildElements(spTreeXml)) {
    if (node.localName !== 'sp') continue;
    const spCh = parseDirectChildElements(node.innerXml);
    const nvSpPr = findDirectChild(spCh, 'nvSpPr');
    const phM = nvSpPr?.innerXml.match(/<(?:[a-z0-9_-]+:)?ph\b([^>]*?)\/?\s*>/i);
    if (!phM) continue;
    const rawType = (getXmlAttr(phM[1], 'type') || 'body').toLowerCase();
    const normType = normalizePhType(rawType);
    const idx = getXmlAttr(phM[1], 'idx') || '';

    const spPr = findDirectChild(spCh, 'spPr');
    const style = findDirectChild(spCh, 'style');
    const txBody = findDirectChild(spCh, 'txBody');
    const lstStyleM = txBody?.innerXml.match(/<(?:[a-z0-9_-]+:)?lstStyle\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?lstStyle>/i);

    const baseStyleMap =
      normType === 'title'
        ? masterTxStyles.title
        : normType === 'ftr' || normType === 'dt' || normType === 'sldnum'
        ? masterTxStyles.other
        : masterTxStyles.body;
    const levelDefaults: Record<number, TextStyleDefaults> = { ...(baseStyleMap || { 0: { fontSizePt: 18, color: '#111827' } }) };
    if (lstStyleM) {
      const own = extractLstStyleByLevel(lstStyleM[1], theme, clrMap, levelDefaults[0] || {});
      for (const [k, v] of Object.entries(own)) {
        levelDefaults[Number(k)] = { ...(levelDefaults[Number(k)] || levelDefaults[0]), ...v };
      }
    }

    const rule: PlaceholderRule = {
      key: `${normType}:${idx}`,
      type: normType,
      idx,
      box: spPr ? parseXfrm(spPr.innerXml) || undefined : undefined,
      levelDefaults,
      fill: spPr ? parseFillFromContainer(spPr.innerXml, style?.innerXml, theme, clrMap) : undefined,
      stroke: spPr ? parseStrokeFromContainer(spPr.innerXml, style?.innerXml, theme, clrMap) : undefined,
    };

    if (idx) map.set(`idx:${idx}`, rule);
    if (rawType) map.set(`type:${rawType}`, rule);
    map.set(`type:${normType}`, rule);
    if (idx && normType) map.set(`${normType}:${idx}`, rule);
  }
  return map;
}

function parseLayerPart(
  zip: RandomAccessZip,
  partPath: string,
  theme: OoxmlTheme,
  parentClrMap: Record<string, string>,
  masterTxStyles: { title?: Record<number, TextStyleDefaults>; body?: Record<number, TextStyleDefaults>; other?: Record<number, TextStyleDefaults> }
): ParsedLayerPart {
  const xml = zip.readEntryText(partPath, 8 * 1024 * 1024);
  const partDir = path.posix.dirname(partPath) === '.' ? '' : path.posix.dirname(partPath);
  const rels = loadPartRels(zip, partPath);
  const clrMap = parseColorMap(xml, parentClrMap);
  const rootM = xml.match(/<(?:[a-z0-9_-]+:)?(?:sldMaster|sldLayout|sld)\b([^>]*)/i);
  const showMasterSpAttr = rootM ? getXmlAttr(rootM[1], 'showMasterSp') : null;
  const showMasterSp = showMasterSpAttr !== '0' && showMasterSpAttr !== 'false';
  const cSldM = xml.match(/<(?:[a-z0-9_-]+:)?cSld\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?cSld>/i);
  const cSldXml = cSldM ? cSldM[1] : xml;
  const spTreeM = cSldXml.match(/<(?:[a-z0-9_-]+:)?spTree\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?spTree>/i);
  const spTreeXml = spTreeM ? spTreeM[1] : '';

  return {
    partPath,
    partDir,
    rels,
    clrMap,
    background: parseBackgroundFromXml(cSldXml, zip, partDir, rels, theme, clrMap),
    showMasterSp,
    placeholders: collectPlaceholdersFromSpTree(spTreeXml, theme, clrMap, masterTxStyles),
    decorativeSpTreeXml: spTreeXml,
  };
}

function parseMasterTxStyles(
  masterXml: string,
  theme: OoxmlTheme,
  clrMap: Record<string, string>
): {
  title: Record<number, TextStyleDefaults>;
  body: Record<number, TextStyleDefaults>;
  other: Record<number, TextStyleDefaults>;
} {
  const txStylesM = masterXml.match(/<(?:[a-z0-9_-]+:)?txStyles\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?txStyles>/i);
  const titleDefault: TextStyleDefaults = { fontSizePt: 36, bold: true, color: theme.colors.dk1 || '#111827', fontFamily: theme.majorFont, align: 'center' };
  const bodyDefault: TextStyleDefaults = { fontSizePt: 20, color: theme.colors.dk1 || '#111827', fontFamily: theme.minorFont, align: 'left' };
  const otherDefault: TextStyleDefaults = { fontSizePt: 12, color: '#475569', fontFamily: theme.minorFont, align: 'left' };

  if (!txStylesM) {
    return { title: { 0: titleDefault }, body: { 0: bodyDefault }, other: { 0: otherDefault } };
  }
  const ch = parseDirectChildElements(txStylesM[1]);
  const titleEl = findDirectChild(ch, 'titleStyle');
  const bodyEl = findDirectChild(ch, 'bodyStyle');
  const otherEl = findDirectChild(ch, 'otherStyle');

  return {
    title: extractLstStyleByLevel(titleEl?.innerXml, theme, clrMap, titleDefault),
    body: extractLstStyleByLevel(bodyEl?.innerXml, theme, clrMap, bodyDefault),
    other: extractLstStyleByLevel(otherEl?.innerXml, theme, clrMap, otherDefault),
  };
}

/* =========================================================================
 * 8. RECURSIVE SP TREE WALKER (PRESERVES EXACT Z-ORDER & GROUPS)
 * ========================================================================= */

interface WalkContext {
  zip: RandomAccessZip;
  partDir: string;
  rels: RelMap;
  theme: OoxmlTheme;
  clrMap: Record<string, string>;
  sourceLayer: 'master' | 'layout' | 'slide';
  slideNumber: number;
  slideTitleCandidate: string;
  nodes: SlideCanvasNode[];
  elements: SlideElementBlock[];
  placeholdersLookup?: (rawType: string, idx: string) => PlaceholderRule | undefined;
  skipPlaceholders?: boolean;
}

function walkSpTreeNodes(spTreeInnerXml: string, transform: AffineTransform, ctx: WalkContext): void {
  const children = parseDirectChildElements(spTreeInnerXml);

  for (const node of children) {
    if (node.localName === 'grpsp') {
      const grpCh = parseDirectChildElements(node.innerXml);
      const grpSpPr = findDirectChild(grpCh, 'grpSpPr');
      const grpXfrm = grpSpPr ? parseXfrm(grpSpPr.innerXml) : null;
      let nextTransform = transform;
      if (grpXfrm && grpXfrm.wPt > 0 && grpXfrm.hPt > 0) {
        const chW = grpXfrm.chWPt && grpXfrm.chWPt > 0 ? grpXfrm.chWPt : grpXfrm.wPt;
        const chH = grpXfrm.chHPt && grpXfrm.chHPt > 0 ? grpXfrm.chHPt : grpXfrm.hPt;
        const chX = grpXfrm.chXPt ?? 0;
        const chY = grpXfrm.chYPt ?? 0;
        const sx = grpXfrm.wPt / chW;
        const sy = grpXfrm.hPt / chH;
        nextTransform = {
          scaleX: transform.scaleX * sx,
          scaleY: transform.scaleY * sy,
          offsetX: transform.offsetX + (grpXfrm.xPt - chX * sx) * transform.scaleX,
          offsetY: transform.offsetY + (grpXfrm.yPt - chY * sy) * transform.scaleY,
        };
      }
      walkSpTreeNodes(node.innerXml, nextTransform, ctx);
      continue;
    }

    if (node.localName === 'sp') {
      const spCh = parseDirectChildElements(node.innerXml);
      const nvSpPr = findDirectChild(spCh, 'nvSpPr');
      const phM = nvSpPr?.innerXml.match(/<(?:[a-z0-9_-]+:)?ph\b([^>]*?)\/?\s*>/i);
      if (ctx.skipPlaceholders && phM) {
        // In Master/Layout decorative pass, keep populated ftr/dt/sldNum but skip empty template boxes
        const rawPhType = (getXmlAttr(phM[1], 'type') || '').toLowerCase();
        if (rawPhType !== 'ftr' && rawPhType !== 'dt' && rawPhType !== 'sldnum') {
          continue;
        }
      }

      const rawPhType = phM ? (getXmlAttr(phM[1], 'type') || 'body').toLowerCase() : '';
      const phIdx = phM ? getXmlAttr(phM[1], 'idx') || '' : '';
      const inheritedRule = phM && ctx.placeholdersLookup ? ctx.placeholdersLookup(rawPhType, phIdx) : undefined;

      const spPr = findDirectChild(spCh, 'spPr');
      const style = findDirectChild(spCh, 'style');
      const txBody = findDirectChild(spCh, 'txBody');

      const ownXfrm = spPr ? parseXfrm(spPr.innerXml) : null;
      const fallbackSpBox: XfrmBox = {
        xPt: 48,
        yPt: Math.min(440, 48 + ctx.nodes.length * 76),
        wPt: 864,
        hPt: 72,
        rotDeg: 0,
        flipH: false,
        flipV: false,
      };
      const effXfrm = ownXfrm || inheritedRule?.box || (txBody ? fallbackSpBox : null);
      if (!effXfrm) continue;

      const mapped = applyAffine(effXfrm, transform);
      if (mapped.wPt <= 0.5 && mapped.hPt <= 0.5) continue;

      const prstM = spPr?.innerXml.match(/<(?:[a-z0-9_-]+:)?prstGeom\b[^>]*prst="([^"]+)"/i);
      const presetGeom = prstM ? prstM[1] : 'rect';
      const customGeom = spPr ? parseCustomGeomSvgPath(spPr.innerXml) : undefined;

      const fill = (spPr ? parseFillFromContainer(spPr.innerXml, style?.innerXml, ctx.theme, ctx.clrMap) : undefined) || inheritedRule?.fill;
      const stroke =
        (spPr ? parseStrokeFromContainer(spPr.innerXml, style?.innerXml, ctx.theme, ctx.clrMap, presetGeom === 'line') : undefined) ||
        inheritedRule?.stroke;

      let fontRefColor: string | undefined;
      if (style) {
        const fontRefM = style.innerXml.match(/<(?:[a-z0-9_-]+:)?fontRef\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?fontRef>/i);
        if (fontRefM) {
          const fc = resolveColorNode(fontRefM[1], ctx.theme, ctx.clrMap);
          if (fc) fontRefColor = fc.css;
        }
      }

      const defaultLvlMap = inheritedRule?.levelDefaults || {
        0: {
          fontSizePt: rawPhType === 'title' || rawPhType === 'ctrtitle' ? 32 : 16,
          bold: rawPhType === 'title' || rawPhType === 'ctrtitle',
          color: '#111827',
          align: rawPhType === 'title' || rawPhType === 'ctrtitle' ? 'center' : 'left',
        },
      };

      const txParsed = txBody
        ? parseParagraphsFromTxBody(txBody.innerXml, ctx.theme, ctx.clrMap, defaultLvlMap, ctx.slideNumber, fontRefColor)
        : { paragraphs: [], textVAlign: 'top' as const, insetsPt: { l: 7.2, r: 7.2, t: 3.6, b: 3.6 } };

      const plainLines = txParsed.paragraphs
        .map((p) => p.runs.map((r) => r.text || (r.mathLatex ? `$${r.mathLatex}$` : '')).join('').trim())
        .filter(Boolean);

      if (ctx.skipPlaceholders && plainLines.some((l) => /^Click to edit Master/i.test(l))) {
        continue;
      }

      // Skip totally empty invisible placeholder boxes with no fill, no stroke, no text
      if (!fill && !stroke && txParsed.paragraphs.length === 0) continue;

      const nodeId = `${ctx.sourceLayer}-sp-${ctx.nodes.length}`;
      ctx.nodes.push({
        id: nodeId,
        kind: presetGeom === 'line' ? 'connector' : 'shape',
        xPt: mapped.xPt,
        yPt: mapped.yPt,
        wPt: mapped.wPt,
        hPt: mapped.hPt,
        rotDeg: effXfrm.rotDeg,
        flipH: effXfrm.flipH,
        flipV: effXfrm.flipV,
        zIndex: ctx.nodes.length,
        sourceLayer: ctx.sourceLayer,
        presetGeom,
        customSvgPath: customGeom?.path,
        customPathW: customGeom?.w,
        customPathH: customGeom?.h,
        fill,
        stroke,
        paragraphs: txParsed.paragraphs,
        textVAlign: txParsed.textVAlign,
        textInsetsPt: txParsed.insetsPt,
      });

      if (ctx.sourceLayer === 'slide' && plainLines.length > 0) {
        const isTitle = rawPhType === 'title' || rawPhType === 'ctrtitle';
        if (isTitle || (!ctx.slideTitleCandidate && ctx.elements.length === 0)) {
          ctx.slideTitleCandidate = plainLines.join(' ');
          ctx.elements.push({ type: 'heading', text: ctx.slideTitleCandidate });
        } else if (plainLines.length === 1) {
          ctx.elements.push({ type: 'text', text: plainLines[0] });
        } else {
          ctx.elements.push({ type: 'list', items: plainLines });
        }
      }
      continue;
    }

    if (node.localName === 'cxnsp') {
      const cxCh = parseDirectChildElements(node.innerXml);
      const spPr = findDirectChild(cxCh, 'spPr');
      const style = findDirectChild(cxCh, 'style');
      if (!spPr) continue;
      const xfrm = parseXfrm(spPr.innerXml);
      if (!xfrm) continue;
      const mapped = applyAffine(xfrm, transform);
      const prstM = spPr.innerXml.match(/<(?:[a-z0-9_-]+:)?prstGeom\b[^>]*prst="([^"]+)"/i);
      const presetGeom = prstM ? prstM[1] : 'straightConnector1';
      const customGeom = parseCustomGeomSvgPath(spPr.innerXml);
      const stroke = parseStrokeFromContainer(spPr.innerXml, style?.innerXml, ctx.theme, ctx.clrMap, true) || {
        color: '#334155',
        widthPt: 1.5,
        dash: 'solid',
        headEnd: 'none',
        tailEnd: 'none',
      };
      ctx.nodes.push({
        id: `${ctx.sourceLayer}-cxn-${ctx.nodes.length}`,
        kind: 'connector',
        xPt: mapped.xPt,
        yPt: mapped.yPt,
        wPt: mapped.wPt,
        hPt: mapped.hPt,
        rotDeg: xfrm.rotDeg,
        flipH: xfrm.flipH,
        flipV: xfrm.flipV,
        zIndex: ctx.nodes.length,
        sourceLayer: ctx.sourceLayer,
        presetGeom,
        customSvgPath: customGeom?.path,
        customPathW: customGeom?.w,
        customPathH: customGeom?.h,
        stroke,
      });
      continue;
    }

    if (node.localName === 'pic') {
      const picCh = parseDirectChildElements(node.innerXml);
      const nvPicPr = findDirectChild(picCh, 'nvPicPr');
      const blipFill = findDirectChild(picCh, 'blipFill');
      const spPr = findDirectChild(picCh, 'spPr');
      if (!blipFill) continue;

      const blipM = blipFill.innerXml.match(/<(?:[a-z0-9_-]+:)?blip\b([^>]*?)\/?\s*>/i);
      const rEmbed = blipM ? getXmlRelAttr(blipM[1], 'embed') : null;
      const rel = rEmbed ? ctx.rels.get(rEmbed) : undefined;
      const assetKey = rel ? resolveZipRelTarget(ctx.zip, ctx.partDir || 'ppt/slides', rel.target) : null;
      if (!assetKey || !SAFE_MEDIA_EXTS.has(getLowerExtension(assetKey))) continue;

      const xfrm = (spPr ? parseXfrm(spPr.innerXml) : null) || {
        xPt: 80,
        yPt: Math.min(360, 120 + ctx.nodes.length * 40),
        wPt: 360,
        hPt: 220,
        rotDeg: 0,
        flipH: false,
        flipV: false,
      };
      const mapped = applyAffine(xfrm, transform);
      const srcRectM = blipFill.innerXml.match(/<(?:[a-z0-9_-]+:)?srcRect\b([^>]*?)\/?\s*>/i);
      const crop = srcRectM
        ? {
            lPct: Math.max(0, Math.min(90, (Number(getXmlAttr(srcRectM[1], 'l')) || 0) / 1000)),
            tPct: Math.max(0, Math.min(90, (Number(getXmlAttr(srcRectM[1], 't')) || 0) / 1000)),
            rPct: Math.max(0, Math.min(90, (Number(getXmlAttr(srcRectM[1], 'r')) || 0) / 1000)),
            bPct: Math.max(0, Math.min(90, (Number(getXmlAttr(srcRectM[1], 'b')) || 0) / 1000)),
          }
        : undefined;

      const cNvM = nvPicPr?.innerXml.match(/<(?:[a-z0-9_-]+:)?cNvPr\b([^>]*?)\/?\s*>/i);
      const alt = (cNvM ? getXmlAttr(cNvM[1], 'descr') || getXmlAttr(cNvM[1], 'name') : '') || path.basename(assetKey);
      const stroke = spPr ? parseStrokeFromContainer(spPr.innerXml, undefined, ctx.theme, ctx.clrMap) : undefined;

      ctx.nodes.push({
        id: `${ctx.sourceLayer}-img-${ctx.nodes.length}`,
        kind: 'image',
        xPt: mapped.xPt,
        yPt: mapped.yPt,
        wPt: mapped.wPt,
        hPt: mapped.hPt,
        rotDeg: xfrm.rotDeg,
        flipH: xfrm.flipH,
        flipV: xfrm.flipV,
        zIndex: ctx.nodes.length,
        sourceLayer: ctx.sourceLayer,
        assetKey,
        alt,
        crop,
        stroke,
      });
      if (ctx.sourceLayer === 'slide') {
        ctx.elements.push({ type: 'image', assetKey, alt });
      }
      continue;
    }

    if (node.localName === 'graphicframe') {
      const gfCh = parseDirectChildElements(node.innerXml);
      const xfrmNode = findDirectChild(gfCh, 'xfrm');
      const xfrm = xfrmNode ? parseXfrm(`<xfrm ${xfrmNode.attrs}>${xfrmNode.innerXml}</xfrm>`) : null;
      if (!xfrm) continue;
      const mapped = applyAffine(xfrm, transform);

      const tblM = node.innerXml.match(/<(?:[a-z0-9_-]+:)?tbl\b[\s\S]*<\/(?:[a-z0-9_-]+:)?tbl>/i);
      if (tblM) {
        const table = parsePptxTable(tblM[0], ctx.theme, ctx.clrMap, ctx.slideNumber);
        if (table) {
          ctx.nodes.push({
            id: `${ctx.sourceLayer}-tbl-${ctx.nodes.length}`,
            kind: 'table',
            xPt: mapped.xPt,
            yPt: mapped.yPt,
            wPt: mapped.wPt,
            hPt: mapped.hPt,
            zIndex: ctx.nodes.length,
            sourceLayer: ctx.sourceLayer,
            table,
          });
          if (ctx.sourceLayer === 'slide') {
            const plainRows = table.rows.map((r) =>
              r.map((c) => c.paragraphs.map((p) => p.runs.map((rn) => rn.text || rn.mathLatex || '').join('')).join(' '))
            );
            ctx.elements.push({ type: 'table', rows: plainRows });
          }
        }
        continue;
      }

      const chartM = node.innerXml.match(/<(?:[a-z0-9_-]+:)?chart\b([^>]*?)\/?\s*>/i);
      if (chartM) {
        const rId = getXmlRelAttr(chartM[1], 'id');
        const rel = rId ? ctx.rels.get(rId) : undefined;
        const chartPath = rel ? resolveZipRelTarget(ctx.zip, ctx.partDir || 'ppt/slides', rel.target) : null;
        if (chartPath && ctx.zip.hasEntry(chartPath)) {
          try {
            const chartXml = ctx.zip.readEntryText(chartPath, 4 * 1024 * 1024);
            const chart = parsePptxChart(chartXml, ctx.theme);
            if (chart) {
              ctx.nodes.push({
                id: `${ctx.sourceLayer}-chart-${ctx.nodes.length}`,
                kind: 'chart',
                xPt: mapped.xPt,
                yPt: mapped.yPt,
                wPt: mapped.wPt,
                hPt: mapped.hPt,
                zIndex: ctx.nodes.length,
                sourceLayer: ctx.sourceLayer,
                chart,
              });
            }
          } catch {
            // ignore corrupt chart sub-part
          }
        }
      }
      continue;
    }

    if (node.localName === 'alternatecontent') {
      const acCh = parseDirectChildElements(node.innerXml);
      const choice = findDirectChild(acCh, 'choice') || findDirectChild(acCh, 'fallback');
      if (choice) walkSpTreeNodes(choice.innerXml, transform, ctx);
    }
  }
}

/* =========================================================================
 * 9. PUBLIC OOXML SLIDE PARSER & TEXT SEARCH
 * ========================================================================= */

export function parseOoxmlSlideDetailed(opts: {
  fileId: string;
  zip: RandomAccessZip;
  slidePath: string;
  slideIndex: number;
  slideCount: number;
  presDir: string;
  presRels: RelMap;
  slideWidthPt: number;
  slideHeightPt: number;
}): SlideDetailPayload {
  const { fileId, zip, slidePath, slideIndex, slideCount, presDir, presRels, slideWidthPt, slideHeightPt } = opts;
  const slideDir = path.posix.dirname(slidePath) === '.' ? '' : path.posix.dirname(slidePath);
  const slideXml = zip.readEntryText(slidePath, 16 * 1024 * 1024);
  const slideRels = loadPartRels(zip, slidePath);

  // Follow layout -> master -> theme relationships
  let layoutPath: string | null = null;
  for (const rel of slideRels.values()) {
    if (/slideLayout/i.test(rel.type) || /slideLayouts\//i.test(rel.target)) {
      layoutPath = resolveZipRelTarget(zip, slideDir || 'ppt/slides', rel.target);
      if (layoutPath) break;
    }
  }

  let masterPath: string | null = null;
  if (layoutPath && zip.hasEntry(layoutPath)) {
    const lRels = loadPartRels(zip, layoutPath);
    for (const rel of lRels.values()) {
      if (/slideMaster/i.test(rel.type) || /slideMasters\//i.test(rel.target)) {
        masterPath = resolveZipRelTarget(zip, path.posix.dirname(layoutPath), rel.target);
        if (masterPath) break;
      }
    }
  }
  if (!masterPath) {
    for (const rel of presRels.values()) {
      if (/slideMaster/i.test(rel.type)) {
        masterPath = resolveZipRelTarget(zip, presDir, rel.target);
        if (masterPath) break;
      }
    }
  }

  // Load theme from master rels -> presentation rels -> default ppt/theme/theme1.xml
  let theme: OoxmlTheme = DEFAULT_THEME;
  let themePath: string | null = null;
  if (masterPath && zip.hasEntry(masterPath)) {
    const mRels = loadPartRels(zip, masterPath);
    for (const rel of mRels.values()) {
      if (/theme/i.test(rel.type)) {
        themePath = resolveZipRelTarget(zip, path.posix.dirname(masterPath), rel.target);
        if (themePath) break;
      }
    }
  }
  if (!themePath) {
    for (const rel of presRels.values()) {
      if (/theme/i.test(rel.type)) {
        themePath = resolveZipRelTarget(zip, presDir, rel.target);
        if (themePath) break;
      }
    }
  }
  if (!themePath && zip.hasEntry('ppt/theme/theme1.xml')) themePath = 'ppt/theme/theme1.xml';
  if (themePath && zip.hasEntry(themePath)) {
    try {
      theme = parseThemeXml(zip.readEntryText(themePath, 4 * 1024 * 1024));
    } catch {
      // fall back to default theme
    }
  }

  let masterLayer: ParsedLayerPart | undefined;
  let masterTxStyles: ReturnType<typeof parseMasterTxStyles> = {
    title: { 0: { fontSizePt: 36, bold: true, color: '#111827', align: 'center' } },
    body: { 0: { fontSizePt: 20, color: '#111827', align: 'left' } },
    other: { 0: { fontSizePt: 12, color: '#475569', align: 'left' } },
  };
  let activeClrMap = { ...DEFAULT_CLR_MAP };

  if (masterPath && zip.hasEntry(masterPath)) {
    try {
      const mXml = zip.readEntryText(masterPath, 8 * 1024 * 1024);
      activeClrMap = parseColorMap(mXml, activeClrMap);
      masterTxStyles = parseMasterTxStyles(mXml, theme, activeClrMap);
      masterLayer = parseLayerPart(zip, masterPath, theme, activeClrMap, masterTxStyles);
      activeClrMap = masterLayer.clrMap;
    } catch {
      // ignore invalid master
    }
  }

  let layoutLayer: ParsedLayerPart | undefined;
  if (layoutPath && zip.hasEntry(layoutPath)) {
    try {
      layoutLayer = parseLayerPart(zip, layoutPath, theme, activeClrMap, masterTxStyles);
      activeClrMap = layoutLayer.clrMap;
    } catch {
      // ignore invalid layout
    }
  }

  const slideLayer = parseLayerPart(zip, slidePath, theme, activeClrMap, masterTxStyles);
  activeClrMap = slideLayer.clrMap;

  // Cascade background: slide -> layout -> master -> #FFFFFF (immune to dark UI theme)
  const resolvedBg: SlideBackgroundSpec =
    slideLayer.background || layoutLayer?.background || masterLayer?.background || { color: '#FFFFFF' };
  const backgroundColor = resolvedBg.color || '#FFFFFF';

  const lookupPlaceholder = (rawType: string, idx: string): PlaceholderRule | undefined => {
    const norm = normalizePhType(rawType || 'body');
    const keys = [
      idx ? `${norm}:${idx}` : '',
      idx ? `idx:${idx}` : '',
      rawType ? `type:${rawType.toLowerCase()}` : '',
      `type:${norm}`,
    ].filter(Boolean);
    const lPh = layoutLayer?.placeholders;
    const mPh = masterLayer?.placeholders;
    for (const k of keys) {
      if (lPh?.has(k) && lPh.get(k)?.box) return lPh.get(k);
    }
    for (const k of keys) {
      if (lPh?.has(k)) return lPh.get(k);
    }
    for (const k of keys) {
      if (mPh?.has(k)) return mPh.get(k);
    }
    return undefined;
  };

  const nodes: SlideCanvasNode[] = [];
  const elements: SlideElementBlock[] = [];
  let slideTitleCandidate = '';

  // Render Master decorative items if both slide and layout allow showMasterSp
  if (masterLayer?.decorativeSpTreeXml && slideLayer.showMasterSp && (layoutLayer ? layoutLayer.showMasterSp : true)) {
    const ctxM: WalkContext = {
      zip,
      partDir: masterLayer.partDir,
      rels: masterLayer.rels,
      theme,
      clrMap: masterLayer.clrMap,
      sourceLayer: 'master',
      slideNumber: slideIndex + 1,
      slideTitleCandidate: '',
      nodes,
      elements,
      skipPlaceholders: true,
    };
    walkSpTreeNodes(masterLayer.decorativeSpTreeXml, IDENTITY_TRANSFORM, ctxM);
  }

  // Render Layout decorative items if slide allows showMasterSp
  if (layoutLayer?.decorativeSpTreeXml && slideLayer.showMasterSp) {
    const ctxL: WalkContext = {
      zip,
      partDir: layoutLayer.partDir,
      rels: layoutLayer.rels,
      theme,
      clrMap: layoutLayer.clrMap,
      sourceLayer: 'layout',
      slideNumber: slideIndex + 1,
      slideTitleCandidate: '',
      nodes,
      elements,
      skipPlaceholders: true,
    };
    walkSpTreeNodes(layoutLayer.decorativeSpTreeXml, IDENTITY_TRANSFORM, ctxL);
  }

  // Render Slide shapes, connectors, images, tables, charts in exact XML z-order
  const ctxS: WalkContext = {
    zip,
    partDir: slideLayer.partDir,
    rels: slideRels,
    theme,
    clrMap: activeClrMap,
    sourceLayer: 'slide',
    slideNumber: slideIndex + 1,
    slideTitleCandidate: '',
    nodes,
    elements,
    placeholdersLookup: lookupPlaceholder,
    skipPlaceholders: false,
  };
  if (slideLayer.decorativeSpTreeXml) {
    walkSpTreeNodes(slideLayer.decorativeSpTreeXml, IDENTITY_TRANSFORM, ctxS);
  }
  slideTitleCandidate = ctxS.slideTitleCandidate;

  // Fallback for non-standard text outside <p:sp>
  if (elements.length === 0) {
    const fallbackLines: string[] = [];
    const pRe = /<(?:[a-z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?p>/gi;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(slideXml)) !== null) {
      const parts: string[] = [];
      const tRe = /<(?:[a-z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?t>/gi;
      let tx: RegExpExecArray | null;
      while ((tx = tRe.exec(pm[1])) !== null) parts.push(decodeXmlEntities(tx[1]));
      const line = parts.join('').trim();
      if (line) fallbackLines.push(line);
    }
    if (fallbackLines.length > 0) {
      slideTitleCandidate = fallbackLines[0];
      elements.push({ type: 'heading', text: slideTitleCandidate });
      if (fallbackLines.length > 1) elements.push({ type: 'list', items: fallbackLines.slice(1) });
    }
  }

  // Speaker Notes
  let notes = '';
  for (const rel of slideRels.values()) {
    if (/notesSlide/i.test(rel.type) || /notesSlides\//i.test(rel.target)) {
      const notesPath = resolveZipRelTarget(zip, slideDir || 'ppt/slides', rel.target);
      if (notesPath && zip.hasEntry(notesPath)) {
        const notesXml = zip.readEntryText(notesPath, 4 * 1024 * 1024);
        const noteLines: string[] = [];
        const pRe = /<(?:[a-z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?p>/gi;
        let pm: RegExpExecArray | null;
        while ((pm = pRe.exec(notesXml)) !== null) {
          const parts: string[] = [];
          const tRe = /<(?:[a-z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?t>/gi;
          let tx: RegExpExecArray | null;
          while ((tx = tRe.exec(pm[1])) !== null) parts.push(decodeXmlEntities(tx[1]));
          const text = parts.join('').trim();
          if (text && !/^\d+$/.test(text)) noteLines.push(text);
        }
        notes = noteLines.join('\n');
      }
      break;
    }
  }

  return {
    fileId,
    index: slideIndex,
    slideCount,
    title: slideTitleCandidate || `Slide ${slideIndex + 1}`,
    notes,
    slideWidthPt,
    slideHeightPt,
    backgroundColor,
    background: resolvedBg,
    layers: nodes,
    elements,
  };
}

/* =========================================================================
 * 10. ODP POSITIONED VECTOR PARSER
 * ========================================================================= */

function parseOdfLenToPt(raw: string | null, fallbackPt: number): number {
  if (!raw) return fallbackPt;
  const m = raw.trim().match(/^(-?\d+(?:\.\d+)?)(cm|mm|in|pt|px)?$/i);
  if (!m) return fallbackPt;
  const v = Number(m[1]);
  const unit = (m[2] || 'pt').toLowerCase();
  if (!Number.isFinite(v)) return fallbackPt;
  if (unit === 'cm') return (v * 72) / 2.54;
  if (unit === 'mm') return (v * 72) / 25.4;
  if (unit === 'in') return v * 72;
  if (unit === 'px') return v * 0.75;
  return v;
}

export function parseOdpDeckDetailed(fileId: string, zip: RandomAccessZip): {
  slides: SlideDetailPayload[];
  summaries: SlideSummaryItem[];
  slideWidthPt: number;
  slideHeightPt: number;
} {
  const contentXml = zip.readEntryText('content.xml', 16 * 1024 * 1024);
  const stylesXml = zip.hasEntry('styles.xml') ? zip.readEntryText('styles.xml', 8 * 1024 * 1024) : '';

  // Page dimensions from styles.xml <style:page-layout-properties>
  let slideWidthPt = 793.7; // 28cm default ODP widescreen/landscape
  let slideHeightPt = 446.5; // 15.75cm
  const pageLayoutM = (stylesXml + '\n' + contentXml).match(/<(?:style:)?page-layout-properties\b([^>]*)/i);
  if (pageLayoutM) {
    slideWidthPt = Math.max(200, parseOdfLenToPt(getXmlAttr(pageLayoutM[1], 'fo:page-width'), 793.7));
    slideHeightPt = Math.max(150, parseOdfLenToPt(getXmlAttr(pageLayoutM[1], 'fo:page-height'), 446.5));
  }

  // Extract graphic, drawing-page & text styles by name
  const styleMap = new Map<string, { bgColor?: string; strokeColor?: string; color?: string; fontSizePt?: number; align?: 'left' | 'center' | 'right' }>();
  const styleRe = /<style:style\b([^>]*)>([\s\S]*?)<\/style:style>/gi;
  let stm: RegExpExecArray | null;
  while ((stm = styleRe.exec(stylesXml + '\n' + contentXml)) !== null) {
    const sName = getXmlAttr(stm[1], 'style:name');
    if (!sName) continue;
    const body = stm[2];
    const gProps = body.match(/<style:graphic-properties\b([^>]*)/i)?.[1] || '';
    const dpProps = body.match(/<style:drawing-page-properties\b([^>]*)/i)?.[1] || '';
    const tProps = body.match(/<style:text-properties\b([^>]*)/i)?.[1] || '';
    const pProps = body.match(/<style:paragraph-properties\b([^>]*)/i)?.[1] || '';
    const fillSource = dpProps || gProps;
    const fillMode = getXmlAttr(fillSource, 'draw:fill');
    const bgColor = fillMode === 'none' ? undefined : getXmlAttr(fillSource, 'draw:fill-color') || undefined;
    const strokeMode = getXmlAttr(gProps, 'draw:stroke');
    const strokeColor = strokeMode === 'none' ? undefined : getXmlAttr(gProps, 'svg:stroke-color') || undefined;
    const color = getXmlAttr(tProps, 'fo:color') || undefined;
    const fontSizeStr = getXmlAttr(tProps, 'fo:font-size');
    const fontSizePt = fontSizeStr ? parseOdfLenToPt(fontSizeStr, 16) : undefined;
    const alignRaw = getXmlAttr(pProps, 'fo:text-align');
    const align: 'left' | 'center' | 'right' | undefined =
      alignRaw === 'center' ? 'center' : alignRaw === 'end' || alignRaw === 'right' ? 'right' : alignRaw ? 'left' : undefined;
    styleMap.set(sName, { bgColor, strokeColor, color, fontSizePt, align });
  }

  const masterPageBgMap = new Map<string, string>();
  const mpRe = /<style:master-page\b([^>]*)/gi;
  let mpm: RegExpExecArray | null;
  while ((mpm = mpRe.exec(stylesXml)) !== null) {
    const mpName = getXmlAttr(mpm[1], 'style:name');
    const mpStyle = getXmlAttr(mpm[1], 'draw:style-name');
    if (mpName && mpStyle) masterPageBgMap.set(mpName, mpStyle);
  }

  const odpSlides: SlideDetailPayload[] = [];
  const summaries: SlideSummaryItem[] = [];
  const pageRe = /<(?:[a-z0-9_-]+:)?page\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?page>/gi;
  let pm: RegExpExecArray | null;

  while ((pm = pageRe.exec(contentXml)) !== null) {
    const idx = odpSlides.length;
    const pageAttrs = pm[1];
    const pageStyleName = getXmlAttr(pageAttrs, 'draw:style-name');
    const masterPageName = getXmlAttr(pageAttrs, 'draw:master-page-name');
    const resolvedPageBg =
      (pageStyleName ? styleMap.get(pageStyleName)?.bgColor : undefined) ||
      (masterPageName ? styleMap.get(masterPageBgMap.get(masterPageName) || '')?.bgColor : undefined) ||
      '#FFFFFF';
    const body = pm[2];
    const notesMatch = body.match(/<(?:[a-z0-9_-]+:)?notes\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?notes>/i);
    const notesText = notesMatch
      ? decodeXmlEntities(notesMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      : '';
    const slideOnly = notesMatch ? body.replace(notesMatch[0], '') : body;

    const elements: SlideElementBlock[] = [];
    const nodes: SlideCanvasNode[] = [];
    const textBlocks: string[] = [];
    let imageCount = 0;

    for (const child of parseDirectChildElements(slideOnly)) {
      if (child.localName === 'frame' || child.localName === 'custom-shape' || child.localName === 'rect' || child.localName === 'ellipse') {
        const xPt = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:x'), 36);
        const yPt = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:y'), 36);
        const wPt = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:width'), slideWidthPt - 72);
        const hPt = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:height'), 80);
        const stName = getXmlAttr(child.attrs, 'draw:style-name') || '';
        const st = styleMap.get(stName);
        const presClass = (getXmlAttr(child.attrs, 'presentation:class') || '').toLowerCase();

        const imgM = child.innerXml.match(/<(?:[a-z0-9_-]+:)?image\b[^>]*href="([^"]+)"/i);
        if (imgM) {
          const assetKey = resolveZipRelTarget(zip, '', imgM[1]);
          if (assetKey && SAFE_MEDIA_EXTS.has(getLowerExtension(assetKey))) {
            imageCount += 1;
            elements.push({ type: 'image', assetKey, alt: path.basename(assetKey) });
            nodes.push({
              id: `odp-img-${nodes.length}`,
              kind: 'image',
              xPt,
              yPt,
              wPt,
              hPt,
              zIndex: nodes.length,
              sourceLayer: 'slide',
              assetKey,
              alt: path.basename(assetKey),
            });
            continue;
          }
        }

        const paragraphs: SlideParagraph[] = [];
        const pRe = /<(?:[a-z0-9_-]+:)?p\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?p>/gi;
        let tm: RegExpExecArray | null;
        while ((tm = pRe.exec(child.innerXml)) !== null) {
          const line = decodeXmlEntities(tm[2].replace(/<[^>]+>/g, '').trim());
          if (!line) continue;
          textBlocks.push(line);
          const pSt = styleMap.get(getXmlAttr(tm[1], 'text:style-name') || '');
          paragraphs.push({
            align: pSt?.align || st?.align || (presClass === 'title' ? 'center' : 'left'),
            runs: [
              {
                text: line,
                fontSizePt: pSt?.fontSizePt || st?.fontSizePt || (presClass === 'title' ? 28 : 16),
                bold: presClass === 'title',
                color: pSt?.color || st?.color || '#111827',
              },
            ],
          });
        }

        nodes.push({
          id: `odp-sp-${nodes.length}`,
          kind: 'shape',
          xPt,
          yPt,
          wPt,
          hPt,
          zIndex: nodes.length,
          sourceLayer: 'slide',
          presetGeom: child.localName === 'ellipse' ? 'ellipse' : 'rect',
          fill: st?.bgColor ? { type: 'solid', color: st.bgColor } : undefined,
          stroke: st?.strokeColor ? { color: st.strokeColor, widthPt: 1, dash: 'solid', headEnd: 'none', tailEnd: 'none' } : undefined,
          paragraphs,
        });
      } else if (child.localName === 'line' || child.localName === 'connector') {
        const x1 = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:x1'), 0);
        const y1 = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:y1'), 0);
        const x2 = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:x2'), 100);
        const y2 = parseOdfLenToPt(getXmlAttr(child.attrs, 'svg:y2'), 0);
        const st = styleMap.get(getXmlAttr(child.attrs, 'draw:style-name') || '');
        nodes.push({
          id: `odp-ln-${nodes.length}`,
          kind: 'connector',
          xPt: Math.min(x1, x2),
          yPt: Math.min(y1, y2),
          wPt: Math.max(1, Math.abs(x2 - x1)),
          hPt: Math.max(1, Math.abs(y2 - y1)),
          flipH: x2 < x1,
          flipV: y2 < y1,
          zIndex: nodes.length,
          sourceLayer: 'slide',
          presetGeom: 'straightConnector1',
          stroke: {
            color: st?.strokeColor || '#334155',
            widthPt: 1.5,
            dash: 'solid',
            headEnd: 'none',
            tailEnd: child.localName === 'connector' ? 'triangle' : 'none',
          },
        });
      }
    }

    if (textBlocks.length > 0) {
      elements.push({ type: 'heading', text: textBlocks[0] });
      if (textBlocks.length > 1) elements.push({ type: 'list', items: textBlocks.slice(1) });
    }

    const title = textBlocks[0] || `Slide ${idx + 1}`;
    odpSlides.push({
      fileId,
      index: idx,
      slideCount: 0,
      title,
      notes: notesText,
      slideWidthPt,
      slideHeightPt,
      backgroundColor: resolvedPageBg,
      background: { color: resolvedPageBg },
      layers: nodes,
      elements,
    });
    summaries.push({
      index: idx,
      title,
      snippet: textBlocks.slice(1, 3).join(' · ').slice(0, 140),
      hasNotes: Boolean(notesText),
      imageCount,
    });
  }

  for (const s of odpSlides) s.slideCount = odpSlides.length;
  return { slides: odpSlides, summaries, slideWidthPt, slideHeightPt };
}
