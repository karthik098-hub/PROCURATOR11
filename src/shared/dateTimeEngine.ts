/**
 * Advanced Local Date/Time Parsing, Natural Language Interpretation,
 * Deadline Countdown Intelligence, Priority/Status Metadata, and
 * Event Expansion / Scheduling Conflict Detection Engine.
 *
 * Pure TypeScript, zero network dependencies, local-timezone safe.
 */

import { addDaysLocal, formatTimeDisplay, minutesToTime, timeToMinutes, todayLocalDate } from './domainLogic';
import {
  daysInMonth,
  diffCalendarDays,
  formatLocalDateParts,
  generateReminderOccurrenceSlots,
  parseLocalDateParts,
  weekdayOfLocalDate,
} from './reminderEngine';
import type {
  CalendarEvent,
  EventConflictAlternative,
  EventConflictCheckResult,
  EventConflictItem,
  ReminderItem,
  ReminderRecurrenceConfig,
  ReminderRecurrenceMode,
  TaskItem,
  TaskPriority,
  TaskStatus,
} from './types';

// --- 1. Priority & Status Metadata (Color + Text Label, never color-only) ---

export interface TaskPriorityMeta {
  id: TaskPriority;
  label: string;
  shortLabel: string;
  color: string;
  bgSubtle: string;
  weight: number;
}

export const TASK_PRIORITY_LIST: TaskPriority[] = ['critical', 'high', 'medium', 'low', 'optional'];

export const TASK_PRIORITY_META: Record<TaskPriority, TaskPriorityMeta> = {
  critical: {
    id: 'critical',
    label: 'Critical',
    shortLabel: 'CRIT',
    color: '#EF4444',
    bgSubtle: 'rgba(239, 68, 68, 0.14)',
    weight: 5,
  },
  high: {
    id: 'high',
    label: 'High',
    shortLabel: 'HIGH',
    color: '#F97316',
    bgSubtle: 'rgba(249, 115, 22, 0.14)',
    weight: 4,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    shortLabel: 'MED',
    color: '#EAB308',
    bgSubtle: 'rgba(234, 179, 8, 0.14)',
    weight: 3,
  },
  low: {
    id: 'low',
    label: 'Low',
    shortLabel: 'LOW',
    color: '#3B82F6',
    bgSubtle: 'rgba(59, 130, 246, 0.14)',
    weight: 2,
  },
  optional: {
    id: 'optional',
    label: 'Optional',
    shortLabel: 'OPT',
    color: '#64748B',
    bgSubtle: 'rgba(100, 116, 139, 0.14)',
    weight: 1,
  },
};

export function normalizeTaskPriority(raw: unknown): TaskPriority {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'critical' || s === 'urgent') return 'critical';
  if (s === 'high') return 'high';
  if (s === 'low') return 'low';
  if (s === 'optional' || s === 'none') return 'optional';
  return 'medium';
}

export interface TaskStatusMeta {
  id: TaskStatus;
  label: string;
  colorVar: string;
}

export const TASK_STATUS_LIST: TaskStatus[] = ['not_started', 'in_progress', 'on_hold', 'completed', 'cancelled'];

export const TASK_STATUS_META: Record<TaskStatus, TaskStatusMeta> = {
  not_started: { id: 'not_started', label: 'Not Started', colorVar: 'var(--pr-status-yet)' },
  in_progress: { id: 'in_progress', label: 'In Progress', colorVar: 'var(--pr-status-progress)' },
  on_hold: { id: 'on_hold', label: 'On Hold', colorVar: 'var(--pr-status-hold)' },
  completed: { id: 'completed', label: 'Completed', colorVar: 'var(--pr-status-completed)' },
  cancelled: { id: 'cancelled', label: 'Cancelled', colorVar: 'var(--pr-status-dropped)' },
};

export function normalizeTaskStatus(raw: unknown, completedFallback = false): TaskStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'not_started' || s === 'in_progress' || s === 'on_hold' || s === 'completed' || s === 'cancelled') {
    return s;
  }
  return completedFallback ? 'completed' : 'not_started';
}

export const DEFAULT_EVENT_CATEGORY_COLORS: Record<string, string> = {
  Academic: '#3B82F6',
  Assessment: '#F97316',
  Examination: '#EF4444',
  'GATE preparation': '#8B5CF6',
  Project: '#0EA5E9',
  Meeting: '#06B6D4',
  Personal: '#10B981',
  Financial: '#EAB308',
  Health: '#EC4899',
  Holiday: '#22C55E',
  'Important deadline': '#DC2626',
  Other: '#64748B',
};

export function getEventCategoryColor(category?: string | null, explicitColor?: string | null): string {
  if (explicitColor && /^#[0-9a-fA-F]{6}$/.test(explicitColor.trim())) {
    return explicitColor.trim();
  }
  if (category && DEFAULT_EVENT_CATEGORY_COLORS[category]) {
    return DEFAULT_EVENT_CATEGORY_COLORS[category];
  }
  return '#3B82F6';
}

// --- 2. Strict Calendar Date Validation & Manual Entry ---

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isStrictValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2200) return false;
  if (month < 1 || month > 12) return false;
  const maxDay = daysInMonth(year, month);
  return day >= 1 && day <= maxDay;
}

export function isStrictValidIsoDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return false;
  return isStrictValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export interface ManualDateParseResult {
  valid: boolean;
  date: string | null;
  error?: string;
  ambiguous?: {
    reason: string;
    options: Array<{ label: string; date: string }>;
  };
}

/**
 * Parses manual keyboard date input in YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY formats.
 * Rejects impossible calendar dates (e.g. 29/02/2025, 31/04/2026) and flags
 * potentially ambiguous DD/MM vs MM/DD inputs when requested.
 */
export function parseStrictManualDate(
  raw: string,
  opts?: { detectSlashAmbiguity?: boolean }
): ManualDateParseResult {
  const input = raw.trim();
  if (!input) return { valid: false, date: null, error: 'Enter a date' };

  // ISO YYYY-MM-DD (unambiguous)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (!isStrictValidCalendarDate(y, m, d)) {
      return { valid: false, date: null, error: `Invalid calendar date: ${input}` };
    }
    return { valid: true, date: formatLocalDateParts(y, m, d) };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/.exec(input);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[3]);
    const y = Number(dmy[4]);

    const dmyValid = isStrictValidCalendarDate(y, b, a);
    const mdyValid = isStrictValidCalendarDate(y, a, b);

    if (!dmyValid && !mdyValid) {
      return { valid: false, date: null, error: `Invalid calendar date: ${input}` };
    }
    if (!dmyValid && mdyValid) {
      return {
        valid: false,
        date: null,
        error: `Use DD/MM/YYYY or YYYY-MM-DD format (month ${b} is out of range).`,
        ambiguous: {
          reason: `"${input}" is not valid as DD/MM/YYYY; did you mean MM/DD/YYYY?`,
          options: [
            {
              label: `${formatHumanDateShort(formatLocalDateParts(y, a, b))} (MM/DD/YYYY)`,
              date: formatLocalDateParts(y, a, b),
            },
          ],
        },
      };
    }

    const dmyIso = formatLocalDateParts(y, b, a);
    if (opts?.detectSlashAmbiguity && dmy[2] === '/' && a <= 12 && b <= 12 && a !== b) {
      const mdyIso = formatLocalDateParts(y, a, b);
      return {
        valid: true,
        date: dmyIso,
        ambiguous: {
          reason: `Both day and month are ≤ 12. Confirm which date you meant:`,
          options: [
            { label: `${formatHumanDateShort(dmyIso)} (DD/MM/YYYY)`, date: dmyIso },
            { label: `${formatHumanDateShort(mdyIso)} (MM/DD/YYYY)`, date: mdyIso },
          ],
        },
      };
    }
    return { valid: true, date: dmyIso };
  }

  return {
    valid: false,
    date: null,
    error: 'Use DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD',
  };
}

// --- 3. Manual Time Parsing (12h & 24h) ---

export function parseManualTimeInput(raw: string): { valid: boolean; time: string | null; error?: string } {
  const input = raw.trim().toLowerCase();
  if (!input) return { valid: false, time: null, error: 'Enter a time' };

  // 12-hour with AM/PM e.g. "6 pm", "6:30pm", "12:05 am"
  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(input);
  if (m12) {
    const hRaw = Number(m12[1]);
    const min = m12[2] !== undefined ? Number(m12[2]) : 0;
    const mer = m12[3];
    if (hRaw < 1 || hRaw > 12 || min < 0 || min > 59) {
      return { valid: false, time: null, error: 'Invalid 12-hour time' };
    }
    let h24 = hRaw % 12;
    if (mer === 'pm') h24 += 12;
    return {
      valid: true,
      time: `${String(h24).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    };
  }

  // 24-hour HH:MM
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(input);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) {
      return { valid: false, time: null, error: 'Hours must be 00–23 and minutes 00–59' };
    }
    return {
      valid: true,
      time: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    };
  }

  return { valid: false, time: null, error: 'Use HH:MM or H:MM AM/PM' };
}

// --- 4. Quick Date Shortcuts ---

export interface QuickDateShortcut {
  id: string;
  label: string;
  date: string | null;
  time?: string | null;
  allDay?: boolean;
}

export function getQuickDateShortcuts(now: Date = new Date()): QuickDateShortcut[] {
  const today = todayLocalDate(now);
  const dow = now.getDay(); // 0=Sun..6=Sat
  const daysToSat = dow === 6 ? 0 : (6 - dow + 7) % 7;
  const daysToNextMon = dow === 1 ? 7 : ((1 - dow + 7) % 7) || 7;
  const nextMonthDt = new Date(now.getFullYear(), now.getMonth() + 1, 1, 12, 0, 0);
  const clampedDay = Math.min(now.getDate(), daysInMonth(nextMonthDt.getFullYear(), nextMonthDt.getMonth() + 1));
  const nextMonthStr = formatLocalDateParts(nextMonthDt.getFullYear(), nextMonthDt.getMonth() + 1, clampedDay);

  return [
    { id: 'today', label: 'Today', date: today },
    { id: 'tomorrow', label: 'Tomorrow', date: addDaysLocal(today, 1) },
    { id: 'this_evening', label: 'This evening', date: today, time: '18:00', allDay: false },
    { id: 'this_weekend', label: 'This weekend', date: addDaysLocal(today, daysToSat) },
    { id: 'next_monday', label: 'Next Monday', date: addDaysLocal(today, daysToNextMon) },
    { id: 'next_week', label: 'Next week', date: addDaysLocal(today, 7) },
    { id: 'next_month', label: 'Next month', date: nextMonthStr },
    { id: 'in_3_days', label: 'In 3 days', date: addDaysLocal(today, 3) },
    { id: 'in_7_days', label: 'In 7 days', date: addDaysLocal(today, 7) },
    { id: 'in_30_days', label: 'In 30 days', date: addDaysLocal(today, 30) },
    { id: 'none', label: 'No due date', date: null, time: null },
  ];
}

// --- 5. Local Natural-Language Date/Time & Recurrence Parser ---

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const WEEKDAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function formatHumanDateShort(dateStr: string): string {
  const { year, month, day } = parseLocalDateParts(dateStr);
  return `${day} ${MONTH_SHORT[(month - 1) % 12]} ${year}`;
}

export function formatHumanDateWithWeekday(dateStr: string): string {
  const wd = WEEKDAY_SHORT[weekdayOfLocalDate(dateStr)] || '';
  const { year, month, day } = parseLocalDateParts(dateStr);
  return `${wd}, ${day} ${MONTH_SHORT[(month - 1) % 12]} ${year}`;
}

export interface NaturalDateOption {
  label: string;
  date: string;
  time: string | null;
  allDay?: boolean;
  recurrence?: ReminderRecurrenceMode;
  recurrenceConfig?: ReminderRecurrenceConfig | null;
}

export interface NaturalDateParseResult {
  matched: boolean;
  date: string | null;
  time: string | null;
  allDay?: boolean;
  recurrence?: ReminderRecurrenceMode;
  recurrenceConfig?: ReminderRecurrenceConfig | null;
  previewLabel: string;
  ambiguous?: {
    reason: string;
    options: NaturalDateOption[];
  };
}

function extractTimePhrase(raw: string): {
  time: string | null;
  ambiguousHours?: number;
  cleaned: string;
} {
  let s = raw;

  // Named time of day
  const named: Array<[RegExp, string]> = [
    [/\b(?:at\s+)?midnight\b/i, '00:00'],
    [/\b(?:at\s+)?noon\b/i, '12:00'],
    [/\b(?:in\s+the\s+)?morning\b/i, '09:00'],
    [/\b(?:in\s+the\s+)?afternoon\b/i, '14:00'],
    [/\b(?:in\s+the\s+)?evening\b/i, '18:00'],
    [/\b(?:at\s+)?night\b/i, '21:00'],
  ];
  for (const [rx, hhmm] of named) {
    if (rx.test(s)) {
      return { time: hhmm, cleaned: s.replace(rx, ' ').replace(/\s+/g, ' ').trim() };
    }
  }

  // Explicit 12-hour with AM/PM: "at 6 PM", "8:30 am"
  const m12 = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(s);
  if (m12) {
    const hRaw = Number(m12[1]);
    const min = m12[2] !== undefined ? Number(m12[2]) : 0;
    if (hRaw >= 1 && hRaw <= 12 && min >= 0 && min <= 59) {
      let h24 = hRaw % 12;
      if (m12[3].toLowerCase() === 'pm') h24 += 12;
      const time = `${String(h24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      return { time, cleaned: (s.slice(0, m12.index) + ' ' + s.slice(m12.index + m12[0].length)).replace(/\s+/g, ' ').trim() };
    }
  }

  // Explicit 24-hour HH:MM: "at 18:30", "08:15"
  const m24 = /\b(?:at\s+)?(\d{1,2}):(\d{2})\b/i.exec(s);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      const time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      return { time, cleaned: (s.slice(0, m24.index) + ' ' + s.slice(m24.index + m24[0].length)).replace(/\s+/g, ' ').trim() };
    }
  }

  // Ambiguous bare "at 7" (1..12 without AM/PM)
  const mBare = /\bat\s+(\d{1,2})\b/i.exec(s);
  if (mBare) {
    const h = Number(mBare[1]);
    if (h >= 1 && h <= 12) {
      return {
        time: null,
        ambiguousHours: h,
        cleaned: (s.slice(0, mBare.index) + ' ' + s.slice(mBare.index + mBare[0].length)).replace(/\s+/g, ' ').trim(),
      };
    }
  }

  return { time: null, cleaned: s };
}

/**
 * Local natural-language date/time & recurrence parser.
 * Displays interpreted date/time and asks user to resolve ambiguous expressions
 * instead of silently picking a guess.
 */
export function parseNaturalDateTime(
  rawInput: string,
  referenceNow: Date = new Date(),
  timeFormat: '12h' | '24h' = '12h'
): NaturalDateParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { matched: false, date: null, time: null, previewLabel: '' };

  const today = todayLocalDate(referenceNow);

  // 1. Relative hours / minutes: "after 2 hours", "in 45 minutes", "in 1 hour 30 minutes"
  const relHm = /^(?:in|after)\s+(\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)(?:\s+(?:and\s+)?(\d+)\s*(minutes?|mins?|m))?$/i.exec(trimmed);
  if (relHm) {
    const n1 = Number(relHm[1]);
    const u1 = relHm[2].toLowerCase();
    let totalMin = u1.startsWith('h') ? n1 * 60 : n1;
    if (relHm[3]) totalMin += Number(relHm[3]);
    const target = new Date(referenceNow.getTime() + totalMin * 60000);
    const date = todayLocalDate(target);
    const time = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`;
    return {
      matched: true,
      date,
      time,
      allDay: false,
      previewLabel: `${formatHumanDateWithWeekday(date)} at ${formatTimeDisplay(time, timeFormat)}`,
    };
  }

  // Extract trailing/embedded time phrase
  const { time, ambiguousHours, cleaned } = extractTimePhrase(trimmed);

  // Helper to attach ambiguous AM/PM resolution if bare "at 7" was typed
  const finalize = (
    date: string,
    opts?: {
      recurrence?: ReminderRecurrenceMode;
      recurrenceConfig?: ReminderRecurrenceConfig | null;
      prefix?: string;
    }
  ): NaturalDateParseResult => {
    if (ambiguousHours !== undefined) {
      const amTime = `${String(ambiguousHours % 12).padStart(2, '0')}:00`;
      const pmTime = `${String((ambiguousHours % 12) + 12).padStart(2, '0')}:00`;
      return {
        matched: true,
        date,
        time: null,
        recurrence: opts?.recurrence,
        recurrenceConfig: opts?.recurrenceConfig,
        previewLabel: `${opts?.prefix ? `${opts.prefix} · ` : ''}${formatHumanDateWithWeekday(date)} (choose AM or PM)`,
        ambiguous: {
          reason: `"at ${ambiguousHours}" is ambiguous without AM/PM. Choose the exact time:`,
          options: [
            {
              label: `${formatHumanDateShort(date)} at ${formatTimeDisplay(amTime, timeFormat)}`,
              date,
              time: amTime,
              allDay: false,
              recurrence: opts?.recurrence,
              recurrenceConfig: opts?.recurrenceConfig,
            },
            {
              label: `${formatHumanDateShort(date)} at ${formatTimeDisplay(pmTime, timeFormat)}`,
              date,
              time: pmTime,
              allDay: false,
              recurrence: opts?.recurrence,
              recurrenceConfig: opts?.recurrenceConfig,
            },
          ],
        },
      };
    }

    const timePart = time ? ` at ${formatTimeDisplay(time, timeFormat)}` : '';
    const prefix = opts?.prefix ? `${opts.prefix} · starting ` : '';
    return {
      matched: true,
      date,
      time,
      allDay: !time,
      recurrence: opts?.recurrence,
      recurrenceConfig: opts?.recurrenceConfig,
      previewLabel: `${prefix}${formatHumanDateWithWeekday(date)}${timePart}`,
    };
  };

  // 2. Recurring natural phrases: "Every Sunday at 7 PM", "Every day at 8 AM", "Every weekday", "Every 3 days"
  const everyDay = /^every\s+day$|^daily$/i.exec(cleaned);
  if (everyDay) {
    return finalize(today, {
      recurrence: 'daily',
      recurrenceConfig: { mode: 'daily' },
      prefix: 'Every day',
    });
  }
  const everyWeekday = /^every\s+weekdays?$/i.exec(cleaned);
  if (everyWeekday) {
    return finalize(today, {
      recurrence: 'weekdays',
      recurrenceConfig: { mode: 'weekdays', weekdays: [1, 2, 3, 4, 5] },
      prefix: 'Every weekday (Mon–Fri)',
    });
  }
  const everyWeekend = /^every\s+weekends?$/i.exec(cleaned);
  if (everyWeekend) {
    return finalize(today, {
      recurrence: 'weekends',
      recurrenceConfig: { mode: 'weekends', weekdays: [0, 6] },
      prefix: 'Every weekend (Sat–Sun)',
    });
  }
  const everyNDays = /^every\s+(\d+)\s+days?$/i.exec(cleaned);
  if (everyNDays) {
    const n = Math.max(1, Number(everyNDays[1]));
    return finalize(today, {
      recurrence: 'every_n_days',
      recurrenceConfig: { mode: 'every_n_days', intervalValue: n },
      prefix: `Every ${n} days`,
    });
  }
  const everyWd = /^every\s+([a-z]+)$/i.exec(cleaned);
  if (everyWd && WEEKDAY_MAP[everyWd[1].toLowerCase()] !== undefined) {
    const wd = WEEKDAY_MAP[everyWd[1].toLowerCase()];
    const curDow = referenceNow.getDay();
    const diff = (wd - curDow + 7) % 7;
    const startDate = addDaysLocal(today, diff);
    return finalize(startDate, {
      recurrence: 'selected_weekdays',
      recurrenceConfig: { mode: 'selected_weekdays', weekdays: [wd] },
      prefix: `Every ${WEEKDAY_FULL[wd]}`,
    });
  }

  // 3. Relative days / weeks / months: "in 10 days", "after 3 days", "in 2 weeks", "in 1 month"
  const relDays = /^(?:in|after)\s+(\d+)\s+(days?|weeks?|months?)$/i.exec(cleaned);
  if (relDays) {
    const n = Number(relDays[1]);
    const unit = relDays[2].toLowerCase();
    if (unit.startsWith('day')) return finalize(addDaysLocal(today, n));
    if (unit.startsWith('week')) return finalize(addDaysLocal(today, n * 7));
    if (unit.startsWith('month')) {
      const targetYear = referenceNow.getFullYear() + Math.floor((referenceNow.getMonth() + n) / 12);
      const targetMonth = ((referenceNow.getMonth() + n) % 12) + 1;
      const clampedDay = Math.min(referenceNow.getDate(), daysInMonth(targetYear, targetMonth));
      return finalize(formatLocalDateParts(targetYear, targetMonth, clampedDay));
    }
  }

  // 4. Today / Tomorrow / Tonight / This weekend / Next week / Next month
  if (/^(?:today|tonight|this)$/i.test(cleaned) || (!cleaned && time)) {
    return finalize(today);
  }
  if (/^(?:tomorrow|tmrw|tom)$/i.test(cleaned)) {
    return finalize(addDaysLocal(today, 1));
  }
  if (/^this\s+weekend$/i.test(cleaned)) {
    const dow = referenceNow.getDay();
    const daysToSat = dow === 6 ? 0 : (6 - dow + 7) % 7;
    return finalize(addDaysLocal(today, daysToSat));
  }
  if (/^next\s+week$/i.test(cleaned)) {
    return finalize(addDaysLocal(today, 7));
  }
  if (/^next\s+month$/i.test(cleaned)) {
    const targetYear = referenceNow.getFullYear() + Math.floor((referenceNow.getMonth() + 1) / 12);
    const targetMonth = ((referenceNow.getMonth() + 1) % 12) + 1;
    const clampedDay = Math.min(referenceNow.getDate(), daysInMonth(targetYear, targetMonth));
    return finalize(formatLocalDateParts(targetYear, targetMonth, clampedDay));
  }

  // 5. Weekday expressions: "Next Monday", "This Friday", "Friday"
  const wdMatch = /^(?:(this|next)\s+)?([a-z]+)$/i.exec(cleaned);
  if (wdMatch && WEEKDAY_MAP[wdMatch[2].toLowerCase()] !== undefined) {
    const qualifier = wdMatch[1]?.toLowerCase() || '';
    const targetDow = WEEKDAY_MAP[wdMatch[2].toLowerCase()];
    const curDow = referenceNow.getDay();
    const upcomingDiff = (targetDow - curDow + 7) % 7;

    if (qualifier === 'next') {
      // "Next <weekday>": if target is later this week, some users mean upcoming vs +7 days -> ask if ambiguous!
      const thisWeekDate = addDaysLocal(today, upcomingDiff === 0 ? 7 : upcomingDiff);
      const followingWeekDate = addDaysLocal(today, upcomingDiff === 0 ? 7 : upcomingDiff + 7);
      if (upcomingDiff > 0 && upcomingDiff <= 6) {
        // E.g. Today is Tuesday, user says "Next Monday" -> upcoming Monday IS in next calendar week (unambiguous!).
        // If targetDow > curDow (e.g. Today is Tuesday, user says "Next Friday"), ask between this Friday vs Friday next week!
        if (targetDow > curDow) {
          const t = time;
          const timePart = t ? ` at ${formatTimeDisplay(t, timeFormat)}` : '';
          return {
            matched: true,
            date: thisWeekDate,
            time: t,
            allDay: !t,
            previewLabel: `${formatHumanDateWithWeekday(thisWeekDate)}${timePart} (confirm which ${WEEKDAY_FULL[targetDow]})`,
            ambiguous: {
              reason: `"Next ${WEEKDAY_FULL[targetDow]}" can mean this coming ${WEEKDAY_FULL[targetDow]} or the following week:`,
              options: [
                {
                  label: `This ${WEEKDAY_FULL[targetDow]} (${formatHumanDateShort(thisWeekDate)})${timePart}`,
                  date: thisWeekDate,
                  time: t,
                  allDay: !t,
                },
                {
                  label: `Next week's ${WEEKDAY_FULL[targetDow]} (${formatHumanDateShort(followingWeekDate)})${timePart}`,
                  date: followingWeekDate,
                  time: t,
                  allDay: !t,
                },
              ],
            },
          };
        }
        return finalize(thisWeekDate);
      }
      return finalize(addDaysLocal(today, 7));
    }

    if (qualifier === '' && upcomingDiff === 0) {
      // Today IS that weekday (e.g. "Friday" on a Friday) -> ask today vs next week!
      const nextWeekDate = addDaysLocal(today, 7);
      const t = time;
      const timePart = t ? ` at ${formatTimeDisplay(t, timeFormat)}` : '';
      return {
        matched: true,
        date: today,
        time: t,
        allDay: !t,
        previewLabel: `Today (${formatHumanDateShort(today)})${timePart}`,
        ambiguous: {
          reason: `Today is already ${WEEKDAY_FULL[targetDow]}. Confirm which date you meant:`,
          options: [
            { label: `Today (${formatHumanDateShort(today)})${timePart}`, date: today, time: t, allDay: !t },
            { label: `Next ${WEEKDAY_FULL[targetDow]} (${formatHumanDateShort(nextWeekDate)})${timePart}`, date: nextWeekDate, time: t, allDay: !t },
          ],
        },
      };
    }

    return finalize(addDaysLocal(today, upcomingDiff));
  }

  // 6. Named Month + Day: "December 25", "Dec 25 2026", "25 December", "25 Dec 2027"
  const mdy = /^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i.exec(cleaned);
  if (mdy && MONTH_MAP[mdy[1].toLowerCase()]) {
    const month = MONTH_MAP[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    let year = mdy[3] ? Number(mdy[3]) : referenceNow.getFullYear();
    if (!isStrictValidCalendarDate(year, month, day)) {
      return { matched: false, date: null, time: null, previewLabel: `Invalid date: ${cleaned}` };
    }
    let candidate = formatLocalDateParts(year, month, day);
    if (!mdy[3] && candidate < today) {
      year += 1;
      if (isStrictValidCalendarDate(year, month, day)) {
        candidate = formatLocalDateParts(year, month, day);
      }
    }
    return finalize(candidate);
  }

  const dmyNamed = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)(?:,?\s+(\d{4}))?$/i.exec(cleaned);
  if (dmyNamed && MONTH_MAP[dmyNamed[2].toLowerCase()]) {
    const day = Number(dmyNamed[1]);
    const month = MONTH_MAP[dmyNamed[2].toLowerCase()];
    let year = dmyNamed[3] ? Number(dmyNamed[3]) : referenceNow.getFullYear();
    if (!isStrictValidCalendarDate(year, month, day)) {
      return { matched: false, date: null, time: null, previewLabel: `Invalid date: ${cleaned}` };
    }
    let candidate = formatLocalDateParts(year, month, day);
    if (!dmyNamed[3] && candidate < today) {
      year += 1;
      if (isStrictValidCalendarDate(year, month, day)) {
        candidate = formatLocalDateParts(year, month, day);
      }
    }
    return finalize(candidate);
  }

  // 7. Manual date format inside natural input (e.g. "25/12/2026 at 10 AM")
  const manual = parseStrictManualDate(cleaned, { detectSlashAmbiguity: true });
  if (manual.valid && manual.date) {
    if (manual.ambiguous) {
      const t = time;
      const timePart = t ? ` at ${formatTimeDisplay(t, timeFormat)}` : '';
      return {
        matched: true,
        date: manual.date,
        time: t,
        allDay: !t,
        previewLabel: `${formatHumanDateWithWeekday(manual.date)}${timePart}`,
        ambiguous: {
          reason: manual.ambiguous.reason,
          options: manual.ambiguous.options.map((o) => ({
            label: `${o.label}${timePart}`,
            date: o.date,
            time: t,
            allDay: !t,
          })),
        },
      };
    }
    return finalize(manual.date);
  }

  return { matched: false, date: null, time: null, previewLabel: '' };
}

// --- 6. Countdown & Deadline Intelligence ---

export interface DeadlineIntelligence {
  label: string;
  isOverdue: boolean;
  isToday: boolean;
  isUrgent: boolean;
  tone: 'overdue' | 'warning' | 'today' | 'normal' | 'done';
}

/**
 * Computes accurate deadline/overdue status.
 * Critical invariant: Date-only deadlines (dueTime === null or allDay === true)
 * are NEVER marked overdue during their due date; they become overdue strictly
 * after the end of their due date (i.e., when today > dueDate).
 */
export function isTaskDateOverdue(
  dueDate: string | null | undefined,
  dueTime: string | null | undefined,
  completedOrCancelled: boolean,
  now: Date = new Date()
): boolean {
  if (completedOrCancelled || !dueDate || !isStrictValidIsoDate(dueDate)) return false;
  const today = todayLocalDate(now);
  if (dueDate < today) return true;
  if (dueDate > today) return false;
  // dueDate === today
  if (!dueTime) return false; // Date-only deadline is still valid all day!
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return timeToMinutes(dueTime) < nowMinutes;
}

export function computeTaskCountdown(
  task: Pick<TaskItem, 'dueDate' | 'dueTime' | 'allDay' | 'completed' | 'status'>,
  now: Date = new Date()
): DeadlineIntelligence | null {
  const status = normalizeTaskStatus(task.status, task.completed);
  if (status === 'completed') {
    return { label: 'Completed', isOverdue: false, isToday: false, isUrgent: false, tone: 'done' };
  }
  if (status === 'cancelled') {
    return { label: 'Cancelled', isOverdue: false, isToday: false, isUrgent: false, tone: 'done' };
  }
  if (!task.dueDate || !isStrictValidIsoDate(task.dueDate)) return null;

  const today = todayLocalDate(now);
  const effectiveTime = task.allDay ? null : task.dueTime || null;
  const dayDiff = diffCalendarDays(today, task.dueDate);

  if (dayDiff < 0) {
    const absDays = Math.abs(dayDiff);
    return {
      label: absDays === 1 ? 'Overdue by 1 day' : `Overdue by ${absDays} days`,
      isOverdue: true,
      isToday: false,
      isUrgent: true,
      tone: 'overdue',
    };
  }

  if (dayDiff === 0) {
    if (!effectiveTime) {
      return {
        label: 'Due today',
        isOverdue: false,
        isToday: true,
        isUrgent: false,
        tone: 'today',
      };
    }
    const { year, month, day } = parseLocalDateParts(task.dueDate);
    const [hh, mm] = effectiveTime.split(':').map(Number);
    const targetMs = new Date(year, month - 1, day, hh || 0, mm || 0, 0, 0).getTime();
    const diffMin = Math.round((targetMs - now.getTime()) / 60000);
    if (diffMin < 0) {
      const absMin = Math.abs(diffMin);
      const label =
        absMin < 60
          ? `Overdue by ${absMin} min`
          : `Overdue by ${Math.floor(absMin / 60)}h ${absMin % 60 > 0 ? `${absMin % 60}m` : ''}`.trim();
      return { label, isOverdue: true, isToday: true, isUrgent: true, tone: 'overdue' };
    }
    if (diffMin === 0) {
      return { label: 'Due now', isOverdue: false, isToday: true, isUrgent: true, tone: 'warning' };
    }
    if (diffMin < 60) {
      return { label: `Due in ${diffMin} min`, isOverdue: false, isToday: true, isUrgent: true, tone: 'warning' };
    }
    const hrs = Math.floor(diffMin / 60);
    const rem = diffMin % 60;
    return {
      label: rem > 0 ? `Due in ${hrs}h ${rem}m` : `Due in ${hrs} ${hrs === 1 ? 'hour' : 'hours'}`,
      isOverdue: false,
      isToday: true,
      isUrgent: hrs <= 3,
      tone: hrs <= 3 ? 'warning' : 'today',
    };
  }

  if (dayDiff === 1) {
    return { label: 'Due tomorrow', isOverdue: false, isToday: false, isUrgent: false, tone: 'normal' };
  }
  return {
    label: `${dayDiff} days remaining`,
    isOverdue: false,
    isToday: false,
    isUrgent: false,
    tone: 'normal',
  };
}

export interface EventCountdownInfo {
  label: string;
  state: 'in_progress' | 'upcoming_soon' | 'upcoming' | 'past';
}

export function computeEventCountdown(
  ev: Pick<CalendarEvent, 'date' | 'endDate' | 'startTime' | 'endTime' | 'allDay'>,
  now: Date = new Date()
): EventCountdownInfo {
  const today = todayLocalDate(now);
  const startDate = ev.date;
  const endDate = ev.endDate && ev.endDate >= startDate ? ev.endDate : startDate;

  if (ev.allDay || !ev.startTime) {
    if (today >= startDate && today <= endDate) {
      return { label: 'Happening today', state: 'in_progress' };
    }
    const diffDays = diffCalendarDays(today, startDate);
    if (diffDays === 1) return { label: 'Starts tomorrow', state: 'upcoming_soon' };
    if (diffDays > 1) return { label: `In ${diffDays} days`, state: 'upcoming' };
    const pastDays = Math.abs(diffCalendarDays(today, endDate));
    return { label: pastDays === 1 ? 'Ended yesterday' : `Ended ${pastDays} days ago`, state: 'past' };
  }

  const sp = parseLocalDateParts(startDate);
  const [sh, sm] = ev.startTime.split(':').map(Number);
  const startMs = new Date(sp.year, sp.month - 1, sp.day, sh || 0, sm || 0, 0, 0).getTime();

  const ep = parseLocalDateParts(endDate);
  let endMs: number;
  if (ev.endTime) {
    const [eh, em] = ev.endTime.split(':').map(Number);
    endMs = new Date(ep.year, ep.month - 1, ep.day, eh || 0, em || 0, 0, 0).getTime();
    if (endMs <= startMs) endMs = startMs + 60 * 60000;
  } else {
    endMs = startMs + 60 * 60000;
  }

  const nowMs = now.getTime();
  if (nowMs >= startMs && nowMs < endMs) {
    return { label: 'Event is currently in progress', state: 'in_progress' };
  }

  if (nowMs < startMs) {
    const diffMin = Math.round((startMs - nowMs) / 60000);
    if (diffMin < 60) {
      return { label: `Starts in ${Math.max(1, diffMin)} min`, state: 'upcoming_soon' };
    }
    if (diffMin < 24 * 60) {
      const hrs = Math.floor(diffMin / 60);
      const rem = diffMin % 60;
      return {
        label: rem > 0 ? `Starts in ${hrs}h ${rem}m` : `Starts in ${hrs} ${hrs === 1 ? 'hour' : 'hours'}`,
        state: hrs <= 3 ? 'upcoming_soon' : 'upcoming',
      };
    }
    const diffDays = diffCalendarDays(today, startDate);
    if (diffDays === 1) return { label: 'Starts tomorrow', state: 'upcoming' };
    return { label: `In ${diffDays} days`, state: 'upcoming' };
  }

  const pastMin = Math.round((nowMs - endMs) / 60000);
  if (pastMin < 60) return { label: `Ended ${pastMin}m ago`, state: 'past' };
  const pastDays = Math.abs(diffCalendarDays(today, endDate));
  if (pastDays === 0) return { label: `Ended ${Math.floor(pastMin / 60)}h ago`, state: 'past' };
  return { label: pastDays === 1 ? 'Ended yesterday' : `Ended ${pastDays} days ago`, state: 'past' };
}

// --- 7. Event Recurrence Expansion & Scheduling Conflict Engine ---

export function eventToRecurrenceShape(ev: CalendarEvent): Partial<ReminderItem> {
  return {
    id: ev.id,
    title: ev.name,
    date: ev.date,
    time: ev.startTime || '09:00',
    recurrence: ev.recurrence || 'once',
    recurrenceConfig: ev.recurrenceConfig || null,
    repeatEndType: ev.repeatEndType || 'never',
    repeatEndDate: ev.repeatEndDate || null,
    repeatEndCount: ev.repeatEndCount ?? null,
    activeStartHour: 0,
    activeEndHour: 24,
    intervalHours: 1,
    enabled: true,
    paused: false,
  };
}

export interface ExpandedEventInstance {
  occurrenceKey: string;
  eventId: string;
  event: CalendarEvent;
  date: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  multiDay: boolean;
}

/**
 * Expands a CalendarEvent (single-day, multi-day, or recurring) across [rangeStart, rangeEnd],
 * applying any per-occurrence overrides/cancellations from `event_occurrences`.
 */
export function expandCalendarEventInRange(
  ev: CalendarEvent,
  rangeStart: string,
  rangeEnd: string,
  overrides?: Map<
    string,
    {
      status: string;
      effectiveDate: string;
      effectiveEndDate: string | null;
      effectiveStartTime: string | null;
      effectiveEndTime: string | null;
      overrideName?: string | null;
    }
  >
): ExpandedEventInstance[] {
  const baseSpanDays =
    ev.endDate && ev.endDate > ev.date ? Math.max(0, diffCalendarDays(ev.date, ev.endDate)) : 0;
  const isRec = (ev.recurrence || 'once') !== 'once';

  if (!isRec) {
    const endDate = baseSpanDays > 0 ? addDaysLocal(ev.date, baseSpanDays) : ev.date;
    // Overlap test: [ev.date, endDate] intersects [rangeStart, rangeEnd]
    if (endDate < rangeStart || ev.date > rangeEnd) return [];
    return [
      {
        occurrenceKey: `${ev.date}T${ev.startTime || '00:00'}`,
        eventId: ev.id,
        event: ev,
        date: ev.date,
        endDate,
        startTime: ev.allDay ? null : ev.startTime,
        endTime: ev.allDay ? null : ev.endTime,
        allDay: ev.allDay,
        multiDay: endDate > ev.date || Boolean(ev.multiDay),
      },
    ];
  }

  // Scan slightly before rangeStart so multi-day recurring occurrences spanning into rangeStart are included
  const scanStart = baseSpanDays > 0 ? addDaysLocal(rangeStart, -baseSpanDays) : rangeStart;
  const shape = eventToRecurrenceShape(ev);
  const slots = generateReminderOccurrenceSlots(shape, scanStart, rangeEnd, 800);
  const results: ExpandedEventInstance[] = [];

  for (const slot of slots) {
    const ov = overrides?.get(slot.occurrenceKey) || overrides?.get(slot.date);
    if (ov && (ov.status === 'cancelled' || ov.status === 'deleted')) continue;
    const effDate = ov?.effectiveDate || slot.date;
    const effEnd = ov?.effectiveEndDate || (baseSpanDays > 0 ? addDaysLocal(effDate, baseSpanDays) : effDate);
    if (effEnd < rangeStart || effDate > rangeEnd) continue;
    const effStartTime = ev.allDay ? null : ov?.effectiveStartTime ?? ev.startTime ?? slot.time;
    const effEndTime = ev.allDay ? null : ov?.effectiveEndTime ?? ev.endTime;
    results.push({
      occurrenceKey: slot.occurrenceKey,
      eventId: ev.id,
      event: ov?.overrideName ? { ...ev, name: ov.overrideName } : ev,
      date: effDate,
      endDate: effEnd,
      startTime: effStartTime,
      endTime: effEndTime,
      allDay: ev.allDay,
      multiDay: effEnd > effDate || Boolean(ev.multiDay),
    });
  }

  return results;
}

/**
 * Detects scheduling conflicts for a proposed timed event against existing events
 * and suggests up to 3 alternative conflict-free time slots of the same duration.
 */
export function detectEventConflicts(
  candidate: {
    id?: string | null;
    date: string;
    endDate?: string | null;
    startTime: string | null;
    endTime: string | null;
    allDay: boolean;
  },
  existingEvents: CalendarEvent[]
): EventConflictCheckResult {
  if (candidate.allDay || !candidate.startTime) {
    return { hasConflicts: false, conflicts: [], alternatives: [] };
  }

  const candStartMin = timeToMinutes(candidate.startTime);
  let candEndMin = candidate.endTime ? timeToMinutes(candidate.endTime) : candStartMin + 60;
  if (candEndMin <= candStartMin) candEndMin = Math.min(1440, candStartMin + 60);
  const durationMin = Math.max(15, candEndMin - candStartMin);

  const dayStart = candidate.date;
  const dayEnd = candidate.endDate && candidate.endDate >= dayStart ? candidate.endDate : dayStart;

  // Gather all timed instances on the candidate date(s)
  const dayInstances: ExpandedEventInstance[] = [];
  for (const ev of existingEvents) {
    if (ev.deletedAt) continue;
    if (candidate.id && ev.id === candidate.id) continue;
    const expanded = expandCalendarEventInRange(ev, dayStart, dayEnd);
    dayInstances.push(...expanded);
  }

  const conflicts: EventConflictItem[] = [];
  const busyOnStartDate: Array<{ start: number; end: number }> = [];

  for (const inst of dayInstances) {
    if (inst.allDay || !inst.startTime) continue;
    const s = timeToMinutes(inst.startTime);
    let e = inst.endTime ? timeToMinutes(inst.endTime) : s + 60;
    if (e <= s) e = Math.min(1440, s + 60);
    if (inst.date === dayStart || (inst.date <= dayStart && inst.endDate >= dayStart)) {
      busyOnStartDate.push({ start: s, end: e });
    }
    // Overlap test (strict: adjacent end === start is NOT a conflict)
    const overlapStart = Math.max(candStartMin, s);
    const overlapEnd = Math.min(candEndMin, e);
    if (overlapEnd > overlapStart) {
      conflicts.push({
        eventId: inst.eventId,
        eventName: inst.event.name,
        date: inst.date,
        startTime: inst.startTime,
        endTime: inst.endTime || minutesToTime(e),
        overlapMinutes: overlapEnd - overlapStart,
      });
    }
  }

  if (conflicts.length === 0) {
    return { hasConflicts: false, conflicts: [], alternatives: [] };
  }

  // Merge busy intervals on startDate to compute clean free slots (07:00 - 22:00)
  busyOnStartDate.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of busyOnStartDate) {
    if (merged.length === 0 || iv.start > merged[merged.length - 1].end) {
      merged.push({ ...iv });
    } else {
      merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, iv.end);
    }
  }

  const alternatives: EventConflictAlternative[] = [];
  const workStart = 7 * 60;
  const workEnd = 22 * 60;
  let cursor = workStart;

  const tryGap = (gapStart: number, gapEnd: number, targetDate: string) => {
    if (alternatives.length >= 3) return;
    if (gapEnd - gapStart >= durationMin) {
      const slotStart = gapStart;
      const slotEnd = slotStart + durationMin;
      const st = minutesToTime(slotStart);
      const et = minutesToTime(slotEnd);
      alternatives.push({
        date: targetDate,
        startTime: st,
        endTime: et,
        label: `${targetDate === dayStart ? 'Same day' : formatHumanDateShort(targetDate)} · ${st} – ${et}`,
      });
    }
  };

  for (const b of merged) {
    if (b.start > cursor) {
      tryGap(cursor, Math.min(b.start, workEnd), dayStart);
    }
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < workEnd) {
    tryGap(cursor, workEnd, dayStart);
  }

  // If still fewer than 3 alternatives, offer same time on the next day
  if (alternatives.length < 3) {
    const nextDay = addDaysLocal(dayStart, 1);
    const st = minutesToTime(candStartMin);
    const et = minutesToTime(candEndMin);
    alternatives.push({
      date: nextDay,
      startTime: st,
      endTime: et,
      label: `Next day (${formatHumanDateShort(nextDay)}) · ${st} – ${et}`,
    });
  }

  return { hasConflicts: true, conflicts, alternatives: alternatives.slice(0, 3) };
}
