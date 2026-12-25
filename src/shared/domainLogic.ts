import type { PlannerActivity, ReminderItem, RevisionPlan } from './types';
import { parseYouTubeInput } from './youtube';

// --- Local Calendar Date Utilities (no UTC midnight drift) ---

export function todayLocalDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function addDaysLocal(dateStr: string, days: number): string {
  const dt = parseLocalDate(dateStr);
  dt.setDate(dt.getDate() + days);
  return todayLocalDate(dt);
}

export function getWeekdayLocal(dateStr: string): number {
  return parseLocalDate(dateStr).getDay(); // 0=Sun..6=Sat
}

export function getWeekDates(anchorDate: string, firstDayOfWeek: 'monday' | 'sunday' = 'monday'): string[] {
  const dt = parseLocalDate(anchorDate);
  const dow = dt.getDay();
  const diff = firstDayOfWeek === 'monday' ? (dow === 0 ? -6 : 1 - dow) : -dow;
  const start = new Date(dt);
  start.setDate(dt.getDate() + diff);
  const result: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    result.push(todayLocalDate(cur));
  }
  return result;
}

export function formatTimeDisplay(hhmm: string | null, format: '12h' | '24h' = '12h'): string {
  if (!hhmm) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  if (format === '24h') {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatDurationSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const remSec = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(remSec).padStart(2, '0')}s`;
  }
  return `${remSec}s`;
}

export function formatStopwatch(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const remSec = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
}

// --- Exact Monetary Arithmetic (integer minor units / paise) ---

export function rupeesToPaise(amount: number | string): number {
  const parsed = typeof amount === 'string' ? Number(amount.trim()) : amount;
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function multiplyQuantityRatePaise(quantity: number, unitRatePaise: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitRatePaise)) return 0;
  return Math.round(quantity * unitRatePaise);
}

export function formatCurrency(paise: number, currency = 'INR'): string {
  const negative = paise < 0;
  const absVal = Math.abs(paise) / 100;
  const symbol = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : currency === 'EUR' ? '€' : `${currency} `;
  const formatted = absVal.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${negative ? '-' : ''}${symbol}${formatted}`;
}

// --- Planner Overlap Detection & Union-Based Daily Time Allocation ---

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(mins: number): string {
  const clamped = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface IntervalOverlap {
  activityAId: string;
  activityBId: string;
  overlapMinutes: number;
}

export function detectScheduleOverlaps(activities: PlannerActivity[]): IntervalOverlap[] {
  const timed = activities
    .filter((a) => !a.deletedAt && a.startTime && a.endTime && a.state !== 'skipped')
    .map((a) => ({
      id: a.id,
      start: timeToMinutes(a.startTime!),
      end: timeToMinutes(a.endTime!),
    }))
    .filter((a) => a.end > a.start)
    .sort((a, b) => a.start - b.start);

  const overlaps: IntervalOverlap[] = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      // Adjacent intervals (a.end === b.start) are NOT overlaps
      if (timed[j].start < timed[i].end) {
        const overlapEnd = Math.min(timed[i].end, timed[j].end);
        overlaps.push({
          activityAId: timed[i].id,
          activityBId: timed[j].id,
          overlapMinutes: overlapEnd - timed[j].start,
        });
      }
    }
  }
  return overlaps;
}

export function computeDailyTimeAllocation(activities: PlannerActivity[]): {
  occupiedMinutes: number;
  freeMinutes: number;
  rawCategorySumMinutes: number;
  hasOverlaps: boolean;
} {
  const intervals = activities
    .filter((a) => !a.deletedAt && a.startTime && a.endTime && a.state !== 'skipped')
    .map((a) => ({
      start: Math.max(0, timeToMinutes(a.startTime!)),
      end: Math.min(1440, timeToMinutes(a.endTime!)),
    }))
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start);

  const rawCategorySumMinutes = intervals.reduce((acc, iv) => acc + (iv.end - iv.start), 0);

  if (intervals.length === 0) {
    return { occupiedMinutes: 0, freeMinutes: 1440, rawCategorySumMinutes: 0, hasOverlaps: false };
  }

  // Merge union of overlapping intervals
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = intervals[i];
    if (curr.start < prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }

  const occupiedMinutes = merged.reduce((acc, iv) => acc + (iv.end - iv.start), 0);
  return {
    occupiedMinutes,
    freeMinutes: Math.max(0, 1440 - occupiedMinutes),
    rawCategorySumMinutes,
    hasOverlaps: rawCategorySumMinutes > occupiedMinutes,
  };
}

// --- Reminder Occurrences for a Specific Local Day ---

export function getReminderOccurrencesForDate(reminder: ReminderItem, dateStr: string): string[] {
  if (!reminder.enabled || reminder.deletedAt) return [];
  if (dateStr < reminder.date) return [];

  if (reminder.recurrence === 'once') {
    return dateStr === reminder.date ? [reminder.time] : [];
  }
  if (reminder.recurrence === 'daily') {
    return [reminder.time];
  }
  // hourly_daily: startHour inclusive, endHour exclusive
  const step = Math.max(1, Math.floor(reminder.intervalHours || 1));
  const startH = Math.max(0, Math.min(23, reminder.activeStartHour));
  const endH = Math.max(startH + 1, Math.min(24, reminder.activeEndHour));
  const times: string[] = [];
  for (let h = startH; h < endH; h += step) {
    times.push(`${String(h).padStart(2, '0')}:00`);
  }
  return times;
}

// --- Revision Scheduler (Offsets + Shift Forward to Eligible Days) ---

export function shiftToNextEligibleDay(nominalDate: string, eligibleDays: number[]): string | null {
  if (!eligibleDays || eligibleDays.length === 0) return null; // Schedule paused
  const allowed = new Set(eligibleDays.map((d) => ((d % 7) + 7) % 7));
  let candidate = nominalDate;
  for (let i = 0; i < 7; i++) {
    if (allowed.has(getWeekdayLocal(candidate))) {
      return candidate;
    }
    candidate = addDaysLocal(candidate, 1);
  }
  return null;
}

export function buildRevisionOccurrences(
  firstStudiedDate: string,
  offsets: number[],
  eligibleDays: number[],
  existingOccurrences: RevisionPlan['occurrences'] = []
): RevisionPlan['occurrences'] {
  const sortedOffsets = Array.from(new Set(offsets.filter((n) => Number.isInteger(n) && n > 0))).sort(
    (a, b) => a - b
  );
  return sortedOffsets.map((offsetDays, idx) => {
    const existing = existingOccurrences.find((o) => o.offsetDays === offsetDays);
    const nominalDate = addDaysLocal(firstStudiedDate, offsetDays);
    // Preserve completed history even if eligible days change
    if (existing && existing.completed) {
      return {
        ...existing,
        index: idx + 1,
        nominalDate,
      };
    }
    const scheduledDate = shiftToNextEligibleDay(nominalDate, eligibleDays);
    return {
      index: idx + 1,
      offsetDays,
      nominalDate,
      scheduledDate,
      completed: false,
      completedAt: null,
      recallRating: existing?.recallRating ?? null,
      durationMin: existing?.durationMin ?? null,
    };
  });
}

// --- Safe URL Validation & Embed Classifier ---

export function isSafeHttpUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractYouTubeId(urlStr: string): string | null {
  const parsed = parseYouTubeInput(urlStr);
  return parsed ? parsed.videoId : null;
}

export function classifyEmbedUrl(urlStr: string): {
  embedKind: 'youtube' | 'image' | 'pdf' | 'github' | 'drive' | 'web';
  defaultPresentation: 'embed' | 'bookmark' | 'link';
  titleHint: string;
} {
  try {
    const ytParsed = parseYouTubeInput(urlStr);
    if (ytParsed) {
      return {
        embedKind: 'youtube',
        defaultPresentation: 'embed',
        titleHint: `YouTube Video (${ytParsed.videoId})`,
      };
    }
    const u = new URL(urlStr.trim());
    if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(u.pathname)) {
      return { embedKind: 'image', defaultPresentation: 'embed', titleHint: u.pathname.split('/').pop() || 'Image' };
    }
    if (/\.pdf$/i.test(u.pathname)) {
      return { embedKind: 'pdf', defaultPresentation: 'embed', titleHint: u.pathname.split('/').pop() || 'PDF Document' };
    }
    if (u.hostname === 'github.com' || u.hostname.endsWith('.github.com')) {
      const repo = u.pathname.split('/').filter(Boolean).slice(0, 2).join('/');
      return { embedKind: 'github', defaultPresentation: 'bookmark', titleHint: repo ? `GitHub: ${repo}` : 'GitHub' };
    }
    if (u.hostname.includes('drive.google.com') || u.hostname.includes('docs.google.com')) {
      return { embedKind: 'drive', defaultPresentation: 'bookmark', titleHint: 'Google Drive Document' };
    }
    return { embedKind: 'web', defaultPresentation: 'bookmark', titleHint: u.hostname.replace(/^www\./, '') };
  } catch {
    return { embedKind: 'web', defaultPresentation: 'link', titleHint: urlStr };
  }
}

// --- Intelligent Paste & Math Detection (preserves currency & code, blocks XSS) ---

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHtmlSafe(html: string): string {
  // Remove active/dangerous tags, inline event handlers (quoted or unquoted), srcdoc, and unsafe URI schemes.
  // Never globally allow data:, blob:, file:, javascript:, or vbscript: URLs inside persisted/pasted HTML.
  let cleaned = html
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base|applet|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|form|meta|link|base|applet|template)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip quoted or unquoted href/src/xlink:href/formaction values using dangerous or non-persisted URI schemes
  cleaned = cleaned.replace(
    /\b(href|src|xlink:href|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (_m, attr: string, dVal?: string, sVal?: string, uVal?: string) => {
      const rawVal = (dVal ?? sVal ?? uVal ?? '').trim();
      const normalizedSchemeCheck = rawVal.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
      if (/^(?:javascript|vbscript|data|blob|file):/.test(normalizedSchemeCheck)) {
        return attr.toLowerCase() === 'src' ? 'src=""' : `${attr}="#"`;
      }
      return dVal !== undefined
        ? `${attr}="${dVal}"`
        : sVal !== undefined
        ? `${attr}='${sVal}'`
        : `${attr}="${uVal ?? ''}"`;
    }
  );

  // Strip srcset attributes that could contain data:/external probes
  cleaned = cleaned.replace(/\s+srcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return cleaned;
}

export interface MathSegment {
  type: 'text' | 'inline-math' | 'block-math';
  content: string;
}

/**
 * Splits plain/markdown prose into text and LaTeX math segments without misinterpreting
 * currency amounts like "₹500 and $20" or escaped "\$".
 */
export function parseMathSegments(input: string): MathSegment[] {
  const segments: MathSegment[] = [];
  // Matches: $$...$$, \[...\], \begin{aligned}...\end{aligned}, \(...\), or $...$ (non-currency)
  const regex =
    /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\begin\{(?:aligned|equation\*?|matrix|bmatrix|pmatrix|cases)\}[\s\S]+?\\end\{(?:aligned|equation\*?|matrix|bmatrix|pmatrix|cases)\}|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$|[.,;!?]))(?:[^$\n]|\\\$)+?(?<!\s)(?<!\\)\$)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', content: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      segments.push({ type: 'block-math', content: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\[') && raw.endsWith('\\]')) {
      segments.push({ type: 'block-math', content: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('\\begin{')) {
      segments.push({ type: 'block-math', content: raw.trim() });
    } else if (raw.startsWith('\\(') && raw.endsWith('\\)')) {
      segments.push({ type: 'inline-math', content: raw.slice(2, -2).trim() });
    } else if (raw.startsWith('$') && raw.endsWith('$')) {
      segments.push({ type: 'inline-math', content: raw.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < input.length) {
    segments.push({ type: 'text', content: input.slice(lastIndex) });
  }
  return segments;
}

export function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
