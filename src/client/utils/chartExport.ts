import { buildAuthorizedHeaders } from '../api';
import type { ThemeTokenMap } from '../../shared/types';

export interface ChartPalette {
  study: string;
  problemSolving: string;
  project: string;
  revision: string;
  other: string;
  planned: string;
  actual: string;
  goal: string;
  success: string;
  warning: string;
  error: string;
  accent: string;
  grid: string;
  axisText: string;
  panelBg: string;
  panelAltBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  statusYet: string;
  statusProgress: string;
  statusHold: string;
  statusCompleted: string;
  statusDropped: string;
  heatmap: [string, string, string, string, string];
}

function readVar(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const v = styles.getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * Reads live resolved theme tokens (or DOM CSS variables as fallback) so every Recharts
 * visualization, SVG heatmap, and exported SVG/PNG updates instantaneously with the active theme.
 */
export function getChartPalette(tokens?: ThemeTokenMap): ChartPalette {
  if (tokens) {
    const study = tokens.chartSeries1;
    const revision = tokens.chartSeries2;
    const project = tokens.chartSeries3;
    const problemSolving = tokens.chartSeries4;
    const accent = tokens.chartSeries1;
    const habitEmpty = tokens.habitEmpty;
    return {
      study,
      problemSolving,
      project,
      revision,
      other: tokens.textMuted,
      planned: tokens.textSecondary,
      actual: accent,
      goal: tokens.warning,
      success: tokens.success,
      warning: tokens.warning,
      error: tokens.error,
      accent,
      grid: tokens.border,
      axisText: tokens.textSecondary,
      panelBg: tokens.panelBg,
      panelAltBg: tokens.panelAltBg,
      border: tokens.border,
      textPrimary: tokens.textPrimary,
      textSecondary: tokens.textSecondary,
      textMuted: tokens.textMuted,
      statusYet: tokens.statusYetToStart,
      statusProgress: tokens.statusInProgress,
      statusHold: tokens.statusOnHold,
      statusCompleted: tokens.statusCompleted,
      statusDropped: tokens.statusDropped,
      heatmap: [
        habitEmpty,
        `color-mix(in srgb, ${accent} 28%, ${habitEmpty})`,
        `color-mix(in srgb, ${accent} 52%, ${habitEmpty})`,
        `color-mix(in srgb, ${accent} 78%, ${habitEmpty})`,
        accent,
      ],
    };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      study: '#90B5E8',
      problemSolving: '#B79CED',
      project: '#E8B85C',
      revision: '#52C49A',
      other: '#8A96A8',
      planned: '#7A889B',
      actual: '#90B5E8',
      goal: '#E8B85C',
      success: '#52C49A',
      warning: '#E8B85C',
      error: '#EF7382',
      accent: '#90B5E8',
      grid: '#2D323B',
      axisText: '#919BAA',
      panelBg: '#181B20',
      panelAltBg: '#20242B',
      border: '#2D323B',
      textPrimary: '#E6EAF0',
      textSecondary: '#919BAA',
      textMuted: '#75808E',
      statusYet: '#919BAA',
      statusProgress: '#90B5E8',
      statusHold: '#E8B85C',
      statusCompleted: '#52C49A',
      statusDropped: '#EF7382',
      heatmap: ['#22262E', '#2A4365', '#3B6CB7', '#5B9BD5', '#90B5E8'],
    };
  }

  const styles = getComputedStyle(document.documentElement);
  const study = readVar(styles, '--pr-chart-1', '#90B5E8');
  const revision = readVar(styles, '--pr-chart-2', '#52C49A');
  const project = readVar(styles, '--pr-chart-3', '#E8B85C');
  const problemSolving = readVar(styles, '--pr-chart-4', '#B79CED');
  const accent = study;
  const success = readVar(styles, '--pr-success', '#52C49A');
  const warning = readVar(styles, '--pr-warning', '#E8B85C');
  const error = readVar(styles, '--pr-error', '#EF7382');
  const panelBg = readVar(styles, '--pr-panel-bg', '#181B20');
  const panelAltBg = readVar(styles, '--pr-panel-alt-bg', '#20242B');
  const border = readVar(styles, '--pr-border', '#2D323B');
  const textPrimary = readVar(styles, '--pr-text-primary', '#E6EAF0');
  const textSecondary = readVar(styles, '--pr-text-secondary', '#919BAA');
  const textMuted = readVar(styles, '--pr-text-muted', '#75808E');
  const habitEmpty = readVar(styles, '--pr-habit-empty', panelAltBg);

  return {
    study,
    problemSolving,
    project,
    revision,
    other: readVar(styles, '--pr-chart-other', textMuted),
    planned: readVar(styles, '--pr-chart-planned', textSecondary),
    actual: accent,
    goal: warning,
    success,
    warning,
    error,
    accent,
    grid: border,
    axisText: textSecondary,
    panelBg,
    panelAltBg,
    border,
    textPrimary,
    textSecondary,
    textMuted,
    statusYet: readVar(styles, '--pr-status-yet', textSecondary),
    statusProgress: readVar(styles, '--pr-status-progress', study),
    statusHold: readVar(styles, '--pr-status-hold', warning),
    statusCompleted: readVar(styles, '--pr-status-completed', success),
    statusDropped: readVar(styles, '--pr-status-dropped', error),
    heatmap: [
      habitEmpty,
      `color-mix(in srgb, ${accent} 28%, ${habitEmpty})`,
      `color-mix(in srgb, ${accent} 52%, ${habitEmpty})`,
      `color-mix(in srgb, ${accent} 78%, ${habitEmpty})`,
      accent,
    ],
  };
}

export function formatDurationShort(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatCurrencyMinor(paise: number, currency = 'INR'): string {
  const amt = (paise || 0) / 100;
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amt);
  } catch {
    return `${currency} ${amt.toFixed(2)}`;
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Resolves CSS custom properties inline on a cloned SVG so exported SVG & PNG files
 * retain the active theme appearance outside the browser DOM.
 */
function cloneResolvedSvg(containerEl: HTMLElement): { svgString: string; width: number; height: number } | null {
  const svgs = Array.from(containerEl.querySelectorAll('svg'));
  // Pick the primary chart SVG (largest bounding area, excluding tiny 14-16px Lucide icons)
  let targetSvg: SVGSVGElement | null = null;
  let maxArea = 0;
  for (const s of svgs) {
    const rect = s.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width >= 80 && rect.height >= 60 && area > maxArea) {
      maxArea = area;
      targetSvg = s;
    }
  }
  if (!targetSvg) return null;

  const rect = targetSvg.getBoundingClientRect();
  const width = Math.max(320, Math.round(rect.width));
  const height = Math.max(180, Math.round(rect.height));
  const rootStyles = getComputedStyle(document.documentElement);
  const panelBg = readVar(rootStyles, '--pr-panel-bg', '#181B20');

  const clone = targetSvg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }

  // Insert solid theme background rectangle behind chart graphics
  const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bgRect.setAttribute('x', '0');
  bgRect.setAttribute('y', '0');
  bgRect.setAttribute('width', String(width));
  bgRect.setAttribute('height', String(height));
  bgRect.setAttribute('fill', panelBg);
  clone.insertBefore(bgRect, clone.firstChild);

  // Resolve computed fill/stroke/font on cloned nodes so standalone SVG viewers render identically
  const origNodes = targetSvg.querySelectorAll('*');
  const cloneNodes = clone.querySelectorAll('*');
  // Offset by +1 because we inserted bgRect at index 0
  for (let i = 0; i < origNodes.length; i++) {
    const orig = origNodes[i];
    const cl = cloneNodes[i + 1];
    if (!cl) break;
    const cs = getComputedStyle(orig);
    if (orig.tagName === 'text' || orig.tagName === 'tspan') {
      cl.setAttribute('fill', cs.fill || readVar(rootStyles, '--pr-text-secondary', '#919BAA'));
      cl.setAttribute('font-family', cs.fontFamily || 'system-ui, sans-serif');
      cl.setAttribute('font-size', cs.fontSize || '11px');
    } else {
      const fillAttr = cl.getAttribute('fill');
      if (fillAttr && (fillAttr.includes('var(') || fillAttr.includes('color-mix('))) {
        cl.setAttribute('fill', cs.fill);
      }
      const strokeAttr = cl.getAttribute('stroke');
      if (strokeAttr && (strokeAttr.includes('var(') || strokeAttr.includes('color-mix('))) {
        cl.setAttribute('stroke', cs.stroke);
      }
    }
  }

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(clone);
  return { svgString, width, height };
}

export function exportChartAsSvg(containerEl: HTMLElement | null, filenameBase: string): boolean {
  if (!containerEl) return false;
  const resolved = cloneResolvedSvg(containerEl);
  if (!resolved) return false;
  const blob = new Blob([resolved.svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerBlobDownload(blob, `${filenameBase}.svg`);
  return true;
}

export async function exportChartAsPng(containerEl: HTMLElement | null, filenameBase: string): Promise<boolean> {
  if (!containerEl) return false;
  const resolved = cloneResolvedSvg(containerEl);
  if (!resolved) return false;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = resolved.width * scale;
  canvas.height = resolved.height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const svgBlob = new Blob([resolved.svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  return new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, resolved.width, resolved.height);
        canvas.toBlob((pngBlob) => {
          URL.revokeObjectURL(url);
          if (!pngBlob) {
            resolve(false);
            return;
          }
          triggerBlobDownload(pngBlob, `${filenameBase}.png`);
          resolve(true);
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        resolve(false);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(false);
    };
    img.src = url;
  });
}

export async function downloadAnalyticsCsv(
  table: 'daily' | 'sessions' | 'subjects' | 'projects' | 'habits' | 'tasks' | 'revisions',
  queryParams: URLSearchParams
): Promise<void> {
  const params = new URLSearchParams(queryParams);
  params.set('table', table);
  const res = await fetch(`/api/analytics/export/csv?${params.toString()}`, {
    headers: buildAuthorizedHeaders({}, true),
  });
  if (!res.ok) {
    throw new Error(`CSV export failed (${res.status})`);
  }
  const text = await res.text();
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `procurator-analytics-${table}.csv`;
  triggerBlobDownload(blob, filename);
}

export function triggerPrintAnalyticsReport(lightPrintMode: boolean): void {
  if (lightPrintMode) {
    document.body.classList.add('pr-print-light');
  } else {
    document.body.classList.remove('pr-print-light');
  }
  const cleanup = () => {
    document.body.classList.remove('pr-print-light');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback cleanup if browser suppresses afterprint
  window.setTimeout(cleanup, 1500);
}
