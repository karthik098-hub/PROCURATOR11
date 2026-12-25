/**
 * Unified Reminder Recurrence, Occurrence Expansion & Quiet Hours Engine
 *
 * Single source of truth shared across:
 * - Express backend scheduler & occurrence APIs
 * - Home Dashboard compact Reminders (Today) widget
 * - Dedicated Reminders workspace (views, calendar, live preview, CSV export)
 * - Automated regression test suite
 */

import { addDaysLocal, formatTimeDisplay, getWeekDates, minutesToTime, timeToMinutes, todayLocalDate } from './domainLogic';
import type {
  ReminderItem,
  ReminderNotificationConfig,
  ReminderOccurrenceItem,
  ReminderOccurrenceStatus,
  ReminderPreferences,
  ReminderPriority,
  ReminderRecurrenceConfig,
  ReminderRecurrenceMode,
  SeriesProgressStats,
  TaskItem,
} from './types';

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  defaultSnoozeMinutes: 10,
  defaultPriority: 'normal',
  defaultCategory: 'Personal',
  soundEnabled: true,
  desktopNotificationsEnabled: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  quietHoursUrgentBypass: true,
  missedPolicyDefault: 'mark_missed',
  showCompletedOnDashboard: false,
  minimizeToTray: false,
  runInBackgroundForReminders: false,
  startWithWindows: false,
};

export const REMINDER_DEFAULT_CATEGORIES = [
  'Study',
  'Exam',
  'Project',
  'Health',
  'Personal',
  'Finance',
  'Errands',
  'Custom',
] as const;

export const MIN_INTERVAL_MINUTES = 5;
export const MAX_OCCURRENCES_PER_EXPANSION = 600;
export const MAX_DAYS_SCAN = 730; // 2-year horizon bound

export interface ReminderSlot {
  occurrenceKey: string; // YYYY-MM-DDTHH:MM
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  scheduledAt: string; // YYYY-MM-DDTHH:MM:00
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function parseLocalDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y || 2026, month: m || 1, day: d || 1 };
}

export function formatLocalDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function weekdayOfLocalDate(dateStr: string): number {
  const { year, month, day } = parseLocalDateParts(dateStr);
  return new Date(year, month - 1, day).getDay(); // 0=Sun..6=Sat
}

export function diffCalendarDays(startDate: string, endDate: string): number {
  const s = parseLocalDateParts(startDate);
  const e = parseLocalDateParts(endDate);
  const msS = Date.UTC(s.year, s.month - 1, s.day);
  const msE = Date.UTC(e.year, e.month - 1, e.day);
  return Math.round((msE - msS) / 86400000);
}

export function isValidHHMMFormat(val: string | null | undefined): val is string {
  if (!val || typeof val !== 'string') return false;
  const m = /^(\d{2}):(\d{2})$/.exec(val.trim());
  if (!m) return false;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

export function isValidDateFormat(val: string | null | undefined): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

/**
 * Computes the local date (YYYY-MM-DD) for the Nth weekday of a given year/month.
 * nth: 1..4 for 1st..4th occurrence, -1 for last occurrence in the month.
 */
export function resolveNthWeekdayOfMonth(
  year: number,
  month: number,
  nth: number,
  weekday: number
): string | null {
  const dim = daysInMonth(year, month);
  const safeWeekday = ((weekday % 7) + 7) % 7;
  if (nth === -1) {
    for (let d = dim; d >= 1; d--) {
      if (new Date(year, month - 1, d).getDay() === safeWeekday) {
        return formatLocalDateParts(year, month, d);
      }
    }
    return null;
  }
  if (nth < 1 || nth > 5) return null;
  let count = 0;
  for (let d = 1; d <= dim; d++) {
    if (new Date(year, month - 1, d).getDay() === safeWeekday) {
      count++;
      if (count === nth) {
        return formatLocalDateParts(year, month, d);
      }
    }
  }
  return null;
}

/**
 * Normalizes a reminder's recurrence configuration with full backward compatibility
 * for legacy `recurrence: 'once' | 'daily' | 'hourly_daily'` rows.
 */
export function normalizeRecurrenceConfig(rem: Partial<ReminderItem>): ReminderRecurrenceConfig {
  const rawMode = (rem.recurrenceConfig?.mode || rem.recurrence || 'once') as ReminderRecurrenceMode;
  const cfg = rem.recurrenceConfig || { mode: rawMode };
  const startDate = isValidDateFormat(rem.date) ? rem.date : todayLocalDate();
  const baseTime = isValidHHMMFormat(rem.time) ? rem.time : '09:00';
  const startParts = parseLocalDateParts(startDate);
  const startWeekday = weekdayOfLocalDate(startDate);

  const activeStartHour = Math.max(0, Math.min(23, Number(rem.activeStartHour ?? 8)));
  const activeEndHour = Math.max(0, Math.min(24, Number(rem.activeEndHour ?? 22)));
  const legacyWindowStart = `${pad2(activeStartHour)}:00`;
  const legacyWindowEnd = activeEndHour >= 24 ? '23:59' : `${pad2(activeEndHour)}:00`;

  const intervalHours = Math.max(1, Math.floor(Number(rem.intervalHours ?? 1)));

  let intervalValue = cfg.intervalValue;
  if (rawMode === 'interval_minutes') {
    const rawMin = intervalValue ?? cfg.intervalMinutes ?? 30;
    intervalValue = Math.max(MIN_INTERVAL_MINUTES, Math.min(720, Math.floor(Number(rawMin))));
  } else if (rawMode === 'hourly_daily' || rawMode === 'interval_hours') {
    intervalValue = Math.max(1, Math.min(24, Math.floor(Number(intervalValue ?? intervalHours))));
  } else if (
    rawMode === 'every_n_days' ||
    rawMode === 'every_n_weeks' ||
    rawMode === 'every_n_months' ||
    rawMode === 'every_n_years'
  ) {
    intervalValue = Math.max(1, Math.min(365, Math.floor(Number(intervalValue ?? 1))));
  }

  const rawWeekdays =
    Array.isArray(cfg.weekdays) && cfg.weekdays.length > 0
      ? cfg.weekdays
      : Array.isArray(cfg.selectedWeekdays) && cfg.selectedWeekdays.length > 0
      ? cfg.selectedWeekdays
      : null;

  const weekdays = rawWeekdays
    ? Array.from(new Set(rawWeekdays.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6))).sort((a, b) => a - b)
    : [startWeekday];

  const activeDays =
    Array.isArray(cfg.activeDays) && cfg.activeDays.length > 0
      ? Array.from(new Set(cfg.activeDays.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6))).sort((a, b) => a - b)
      : undefined;

  const rawDailyTimes =
    Array.isArray(cfg.dailyTimes) && cfg.dailyTimes.length > 0
      ? cfg.dailyTimes
      : Array.isArray(cfg.timesPerDay) && cfg.timesPerDay.length > 0
      ? cfg.timesPerDay
      : null;

  const dailyTimes = rawDailyTimes
    ? Array.from(new Set(rawDailyTimes.filter((t) => isValidHHMMFormat(t)))).sort()
    : [baseTime];

  const excludedOccurrenceKeys = Array.isArray(cfg.excludedOccurrenceKeys)
    ? Array.from(new Set(cfg.excludedOccurrenceKeys.filter((k) => typeof k === 'string' && k.length > 0)))
    : [];

  return {
    mode: rawMode,
    intervalValue,
    weekdays,
    monthMode: cfg.monthMode === 'nth_weekday' ? 'nth_weekday' : 'day_of_month',
    dayOfMonth: Math.max(1, Math.min(31, Math.floor(Number(cfg.dayOfMonth ?? startParts.day)))),
    nthWeekday: cfg.nthWeekday !== undefined ? Number(cfg.nthWeekday) : Math.min(4, Math.ceil(startParts.day / 7)),
    weekdayForMonth: cfg.weekdayForMonth !== undefined ? Number(cfg.weekdayForMonth) : startWeekday,
    missingDatePolicy: cfg.missingDatePolicy === 'skip' ? 'skip' : 'last_day',
    dailyTimes,
    windowStartTime: isValidHHMMFormat(cfg.windowStartTime) ? cfg.windowStartTime : legacyWindowStart,
    windowEndTime: isValidHHMMFormat(cfg.windowEndTime) ? cfg.windowEndTime : legacyWindowEnd,
    activeDays,
    excludedOccurrenceKeys,
  };
}

export function normalizeNotificationConfig(
  rem: Partial<ReminderItem>,
  prefs?: Partial<ReminderPreferences> | null
): ReminderNotificationConfig {
  const cfg = rem.notificationConfig;
  const advanceMinutes = Array.isArray(cfg?.advanceMinutes)
    ? Array.from(
        new Set(
          cfg.advanceMinutes
            .map((n) => Math.floor(Number(n)))
            .filter((n) => Number.isFinite(n) && n > 0 && n <= 10080)
        )
      ).sort((a, b) => a - b)
    : [];
  const snoozePresetsMinutes =
    Array.isArray(cfg?.snoozePresetsMinutes) && cfg.snoozePresetsMinutes.length > 0
      ? Array.from(
          new Set(
            cfg.snoozePresetsMinutes
              .map((n) => Math.floor(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 1 && n <= 1440)
          )
        ).sort((a, b) => a - b)
      : [5, 10, 15, 30, 60];

  return {
    inApp: cfg?.inApp !== false,
    desktop: cfg?.desktop !== undefined ? Boolean(cfg.desktop) : prefs?.desktopNotificationsEnabled !== false,
    sound: cfg?.sound !== undefined ? Boolean(cfg.sound) : prefs?.soundEnabled !== false,
    advanceMinutes,
    respectQuietHours: cfg?.respectQuietHours !== false,
    urgentBypassQuietHours:
      cfg?.urgentBypassQuietHours !== undefined
        ? Boolean(cfg.urgentBypassQuietHours)
        : prefs?.quietHoursUrgentBypass !== false,
    snoozePresetsMinutes,
  };
}

/**
 * Generates intraday HH:MM times for interval-based modes (hourly_daily, interval_hours, interval_minutes)
 * on a given date, supporting BOTH daytime windows (e.g. 08:00–22:00) AND overnight windows (e.g. 22:00–06:00).
 *
 * For legacy `hourly_daily` without explicit windowStartTime/windowEndTime:
 * matches legacy inclusive start / exclusive end (`h = activeStartHour; h < activeEndHour; h += intervalHours`).
 */
function generateIntervalTimesForDate(
  rem: Partial<ReminderItem>,
  cfg: ReminderRecurrenceConfig,
  dateStr: string
): Array<{ date: string; time: string }> {
  const wd = weekdayOfLocalDate(dateStr);
  if (cfg.activeDays && cfg.activeDays.length > 0 && !cfg.activeDays.includes(wd)) {
    return [];
  }

  const stepMin =
    cfg.mode === 'interval_minutes'
      ? Math.max(MIN_INTERVAL_MINUTES, cfg.intervalValue ?? 30)
      : Math.max(1, cfg.intervalValue ?? rem.intervalHours ?? 1) * 60;

  // Legacy hourly_daily compatibility: exclusive activeEndHour when no explicit HH:MM window override was stored
  const hasExplicitWindow = Boolean(rem.recurrenceConfig?.windowStartTime && rem.recurrenceConfig?.windowEndTime);
  if (cfg.mode === 'hourly_daily' && !hasExplicitWindow) {
    const startH = Math.max(0, Math.min(23, Number(rem.activeStartHour ?? 8)));
    const endH = Math.max(startH + 1, Math.min(24, Number(rem.activeEndHour ?? 22)));
    const stepH = Math.max(1, Math.floor(Number(rem.intervalHours ?? 1)));
    const out: Array<{ date: string; time: string }> = [];
    for (let h = startH; h < endH; h += stepH) {
      out.push({ date: dateStr, time: `${pad2(h)}:00` });
    }
    return out;
  }

  const startMin = timeToMinutes(cfg.windowStartTime || '08:00');
  const endMinRaw = timeToMinutes(cfg.windowEndTime || '22:00');
  const isOvernight = endMinRaw <= startMin;
  const endMin = isOvernight ? endMinRaw + 1440 : endMinRaw;

  const out: Array<{ date: string; time: string }> = [];
  const maxPerDay = 288; // 24h / 5m safety bound
  for (let m = startMin, guard = 0; m <= endMin && guard < maxPerDay; m += stepMin, guard++) {
    // Avoid duplicating exact 24:00 wrap if endMin == startMin + 1440
    if (m >= startMin + 1440) break;
    const targetDate = m >= 1440 ? addDaysLocal(dateStr, 1) : dateStr;
    const timeStr = minutesToTime(m % 1440);
    out.push({ date: targetDate, time: timeStr });
  }
  return out;
}

/**
 * Expands a reminder series into concrete occurrence slots within [rangeStartDate, rangeEndDate].
 * Properly accounts for `repeatEndType` (`never` | `on_date` | `after_count`) starting from `rem.date`,
 * and excludes cancelled single occurrences (`excludedOccurrenceKeys`).
 */
export function generateReminderOccurrenceSlots(
  rem: Partial<ReminderItem>,
  rangeStartDate: string,
  rangeEndDate: string,
  maxResults: number = MAX_OCCURRENCES_PER_EXPANSION
): ReminderSlot[] {
  const startDate = isValidDateFormat(rem.date) ? rem.date : todayLocalDate();
  const baseTime = isValidHHMMFormat(rem.time) ? rem.time : '09:00';
  const cfg = normalizeRecurrenceConfig(rem);
  const excluded = new Set(cfg.excludedOccurrenceKeys || []);

  const endType = rem.repeatEndType || 'never';
  const repeatEndDate =
    endType === 'on_date' && isValidDateFormat(rem.repeatEndDate) ? rem.repeatEndDate : null;
  const repeatEndCount =
    endType === 'after_count' && Number(rem.repeatEndCount) > 0
      ? Math.min(5000, Math.floor(Number(rem.repeatEndCount)))
      : null;

  const effectiveEnd =
    repeatEndDate && repeatEndDate < rangeEndDate ? repeatEndDate : rangeEndDate;

  if (effectiveEnd < startDate) return [];

  // Mode: once
  if (cfg.mode === 'once') {
    if (startDate < rangeStartDate || startDate > effectiveEnd) return [];
    const key = `${startDate}T${baseTime}`;
    if (excluded.has(key)) return [];
    return [{ occurrenceKey: key, date: startDate, time: baseTime, scheduledAt: `${key}:00` }];
  }

  // If `after_count` is set, we must count from `startDate` so occurrence numbering is exact.
  // Otherwise we can fast-forward scan start near `rangeStartDate` (with 1-day lookback for overnight windows).
  const isOvernightMode =
    (cfg.mode === 'interval_minutes' || cfg.mode === 'interval_hours' || cfg.mode === 'hourly_daily') &&
    timeToMinutes(cfg.windowEndTime || '22:00') <= timeToMinutes(cfg.windowStartTime || '08:00');

  const scanStart =
    repeatEndCount !== null
      ? startDate
      : isOvernightMode
      ? addDaysLocal(rangeStartDate, -1) < startDate
        ? startDate
        : addDaysLocal(rangeStartDate, -1)
      : rangeStartDate > startDate
      ? rangeStartDate
      : startDate;

  const totalScanDays = Math.min(MAX_DAYS_SCAN, Math.max(0, diffCalendarDays(scanStart, effectiveEnd)));
  const results: ReminderSlot[] = [];
  const seenKeys = new Set<string>();
  let totalGeneratedFromStart = 0;

  const pushCandidate = (date: string, time: string): boolean => {
    if (date < startDate) return true;
    if (repeatEndDate && date > repeatEndDate) return true;
    const key = `${date}T${time}`;
    if (seenKeys.has(key)) return true;
    seenKeys.add(key);

    if (repeatEndCount !== null) {
      totalGeneratedFromStart++;
      if (totalGeneratedFromStart > repeatEndCount) return false;
    }

    if (excluded.has(key)) return true;
    if (date >= rangeStartDate && date <= effectiveEnd) {
      results.push({
        occurrenceKey: key,
        date,
        time,
        scheduledAt: `${key}:00`,
      });
    }
    return results.length < maxResults;
  };

  // Monthly & Yearly handled via calendar-month iteration for exact date accuracy
  if (cfg.mode === 'every_n_months' || cfg.mode === 'every_n_years') {
    const stepMonths =
      cfg.mode === 'every_n_years'
        ? Math.max(1, cfg.intervalValue ?? 1) * 12
        : Math.max(1, cfg.intervalValue ?? 1);
    const sParts = parseLocalDateParts(startDate);
    const eParts = parseLocalDateParts(effectiveEnd);
    const maxMonthsDiff = (eParts.year - sParts.year) * 12 + (eParts.month - sParts.month);
    const boundedMonths = Math.min(1200, Math.max(0, maxMonthsDiff));

    for (let offset = 0; offset <= boundedMonths; offset += stepMonths) {
      const totalM = sParts.year * 12 + (sParts.month - 1) + offset;
      const y = Math.floor(totalM / 12);
      const m = (totalM % 12) + 1;

      let targetDate: string | null = null;
      if (cfg.mode === 'every_n_months' && cfg.monthMode === 'nth_weekday') {
        targetDate = resolveNthWeekdayOfMonth(y, m, cfg.nthWeekday ?? 1, cfg.weekdayForMonth ?? 1);
      } else {
        const desiredDay = cfg.mode === 'every_n_years' ? sParts.day : cfg.dayOfMonth ?? sParts.day;
        const dim = daysInMonth(y, m);
        if (desiredDay <= dim) {
          targetDate = formatLocalDateParts(y, m, desiredDay);
        } else if (cfg.missingDatePolicy === 'last_day') {
          targetDate = formatLocalDateParts(y, m, dim);
        } else {
          targetDate = null; // skip missing dates (e.g. Feb 31)
        }
      }

      if (targetDate && targetDate >= startDate && targetDate <= effectiveEnd) {
        if (!pushCandidate(targetDate, baseTime)) break;
      }
    }
    return results.sort((a, b) => a.occurrenceKey.localeCompare(b.occurrenceKey));
  }

  // Day-by-day modes
  const startWeekAnchor = (() => {
    const wd = weekdayOfLocalDate(startDate);
    return addDaysLocal(startDate, -wd); // Sunday of start week
  })();

  for (let i = 0; i <= totalScanDays; i++) {
    const curDate = addDaysLocal(scanStart, i);
    if (curDate < startDate) continue;
    const wd = weekdayOfLocalDate(curDate);
    const daysSinceStart = diffCalendarDays(startDate, curDate);

    let keepGoing = true;

    switch (cfg.mode) {
      case 'daily': {
        keepGoing = pushCandidate(curDate, baseTime);
        break;
      }
      case 'weekdays': {
        if (wd >= 1 && wd <= 5) keepGoing = pushCandidate(curDate, baseTime);
        break;
      }
      case 'weekends': {
        if (wd === 0 || wd === 6) keepGoing = pushCandidate(curDate, baseTime);
        break;
      }
      case 'selected_weekdays': {
        if ((cfg.weekdays || []).includes(wd)) keepGoing = pushCandidate(curDate, baseTime);
        break;
      }
      case 'every_n_days': {
        const n = Math.max(1, cfg.intervalValue ?? 1);
        if (daysSinceStart >= 0 && daysSinceStart % n === 0) {
          keepGoing = pushCandidate(curDate, baseTime);
        }
        break;
      }
      case 'every_n_weeks': {
        const n = Math.max(1, cfg.intervalValue ?? 1);
        const weeksSinceStart = Math.floor(diffCalendarDays(startWeekAnchor, curDate) / 7);
        const allowedWeekdays = cfg.weekdays && cfg.weekdays.length > 0 ? cfg.weekdays : [weekdayOfLocalDate(startDate)];
        if (weeksSinceStart >= 0 && weeksSinceStart % n === 0 && allowedWeekdays.includes(wd)) {
          keepGoing = pushCandidate(curDate, baseTime);
        }
        break;
      }
      case 'multiple_daily_times': {
        const times = cfg.dailyTimes && cfg.dailyTimes.length > 0 ? cfg.dailyTimes : [baseTime];
        if (!cfg.activeDays || cfg.activeDays.length === 0 || cfg.activeDays.includes(wd)) {
          for (const tm of times) {
            keepGoing = pushCandidate(curDate, tm);
            if (!keepGoing) break;
          }
        }
        break;
      }
      case 'hourly_daily':
      case 'interval_hours':
      case 'interval_minutes': {
        const pairs = generateIntervalTimesForDate(rem, cfg, curDate);
        for (const p of pairs) {
          keepGoing = pushCandidate(p.date, p.time);
          if (!keepGoing) break;
        }
        break;
      }
      default: {
        keepGoing = pushCandidate(curDate, baseTime);
      }
    }

    if (!keepGoing) break;
  }

  return results.sort((a, b) => a.occurrenceKey.localeCompare(b.occurrenceKey));
}

/**
 * Live preview helper for the Create/Edit Reminder modal: returns the next N upcoming occurrence slots.
 */
export function previewNextOccurrences(
  remDraft: Partial<ReminderItem>,
  count = 8,
  fromDateStr?: string
): ReminderSlot[] {
  const startDate = isValidDateFormat(remDraft.date) ? remDraft.date : todayLocalDate();
  const rawDatePart = fromDateStr ? fromDateStr.slice(0, 10) : '';
  const normalizedFromDate = isValidDateFormat(rawDatePart) ? rawDatePart : undefined;
  const rawTimePart = fromDateStr && fromDateStr.includes('T') ? fromDateStr.slice(11, 16) : '';
  const normalizedFromTime = isValidHHMMFormat(rawTimePart) ? rawTimePart : undefined;
  const rangeStart =
    normalizedFromDate && normalizedFromDate > startDate ? normalizedFromDate : startDate;
  const rangeEnd = addDaysLocal(rangeStart, 365);
  let slots = generateReminderOccurrenceSlots(
    remDraft,
    rangeStart,
    rangeEnd,
    Math.max(1, Math.min(60, count * 4))
  );
  if (normalizedFromDate && normalizedFromTime) {
    const minKey = `${normalizedFromDate}T${normalizedFromTime}`;
    slots = slots.filter((s) => s.occurrenceKey >= minKey);
  }
  return slots.slice(0, count);
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function ordinalDay(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function joinHumanList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/**
 * Generates a concise human-readable recurrence description for table rows, series bars, and previews.
 * Never exposes technical identifiers like `interval_hours`, `hourly_daily`, `every_n_days`, etc.
 */
export function describeRecurrence(rem: Partial<ReminderItem>): string {
  const cfg = normalizeRecurrenceConfig(rem);
  const time = rem.time || '09:00';

  switch (cfg.mode) {
    case 'once':
      return 'One-time';
    case 'daily':
      return 'Every day';
    case 'weekdays':
      return 'Every weekday';
    case 'weekends':
      return 'Every weekend';
    case 'selected_weekdays': {
      const days = (cfg.weekdays || []).map((d) => WEEKDAY_FULL[d] || '').filter(Boolean);
      if (days.length === 7) return 'Every day';
      return days.length > 0 ? `Every ${joinHumanList(days)}` : 'Weekly';
    }
    case 'every_n_days': {
      const n = cfg.intervalValue ?? 1;
      return n === 1 ? 'Every day' : `Every ${n} days`;
    }
    case 'every_n_weeks': {
      const n = cfg.intervalValue ?? 1;
      const days = (cfg.weekdays || []).map((d) => WEEKDAY_SHORT[d] || '').filter(Boolean);
      const base = n === 1 ? 'Every week' : `Every ${n} weeks`;
      return days.length > 0 ? `${base} on ${joinHumanList(days)}` : base;
    }
    case 'every_n_months': {
      const n = cfg.intervalValue ?? 1;
      const prefix = n === 1 ? 'Every month' : `Every ${n} months`;
      if (cfg.monthMode === 'nth_weekday') {
        const nthLabel =
          cfg.nthWeekday === -1 ? 'last' : ordinalDay(Math.max(1, cfg.nthWeekday ?? 1));
        return `${prefix} on the ${nthLabel} ${WEEKDAY_FULL[cfg.weekdayForMonth ?? 1]}`;
      }
      return `${prefix} on the ${ordinalDay(cfg.dayOfMonth ?? 1)}`;
    }
    case 'every_n_years': {
      const n = cfg.intervalValue ?? 1;
      return n === 1 ? 'Every year' : `Every ${n} years`;
    }
    case 'multiple_daily_times': {
      const times = cfg.dailyTimes || [time];
      return `${times.length} times daily (${times.slice(0, 3).join(', ')}${times.length > 3 ? '…' : ''})`;
    }
    case 'interval_minutes': {
      const n = cfg.intervalValue ?? 30;
      return `Every ${n} minutes`;
    }
    case 'hourly_daily':
    case 'interval_hours': {
      const n = cfg.intervalValue ?? rem.intervalHours ?? 1;
      return n === 1 ? 'Every 1 hour' : `Every ${n} hours`;
    }
    default:
      return 'Custom schedule';
  }
}

/**
 * Formats a human-readable next scheduled occurrence label such as "Today, 07:00 PM" or "Tomorrow, 09:00 AM".
 */
export function formatNextOccurrenceLabel(
  dateStr: string | null | undefined,
  timeStr: string | null | undefined,
  todayStr: string = todayLocalDate(),
  timeFormat: '12h' | '24h' = '12h'
): string {
  if (!dateStr) return 'No upcoming schedule';
  const formattedTime = timeStr ? formatTimeDisplay(timeStr, timeFormat) : '';
  const tomorrowStr = addDaysLocal(todayStr, 1);
  const yesterdayStr = addDaysLocal(todayStr, -1);
  let dayLabel = dateStr;
  if (dateStr === todayStr) dayLabel = 'Today';
  else if (dateStr === tomorrowStr) dayLabel = 'Tomorrow';
  else if (dateStr === yesterdayStr) dayLabel = 'Yesterday';
  else {
    const { year, month, day } = parseLocalDateParts(dateStr);
    const dt = new Date(year, month - 1, day);
    dayLabel = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return formattedTime ? `${dayLabel}, ${formattedTime}` : dayLabel;
}

/**
 * Maps a TaskItem (possibly recurring) into a ReminderItem-compatible shape so tasks and reminders
 * reuse the exact same slot expansion, recurrence description, and streak/progress engine.
 */
export function taskToRecurrenceShape(task: Partial<TaskItem>): Partial<ReminderItem> {
  const mode = (task.recurrence || 'once') as ReminderRecurrenceMode;
  const isDateOnlyOnce = mode === 'once' && (!task.dueTime || Boolean(task.allDay));
  return {
    id: task.id,
    title: task.title || '',
    date: task.dueDate || (task.createdAt ? task.createdAt.slice(0, 10) : todayLocalDate()),
    time: isDateOnlyOnce ? '23:59' : task.dueTime || '09:00',
    recurrence: mode,
    recurrenceConfig: task.recurrenceConfig || (mode === 'once' ? null : { mode }),
    repeatEndType: task.repeatEndType || 'never',
    repeatEndDate: task.repeatEndDate || null,
    repeatEndCount: task.repeatEndCount ?? null,
    activeStartHour: 8,
    activeEndHour: 22,
    intervalHours: task.recurrenceConfig?.intervalValue || 1,
    enabled: !task.paused,
    paused: Boolean(task.paused),
  };
}

export interface EvaluableOccurrenceState {
  occurrenceKey: string;
  scheduledDate: string;
  scheduledTime: string;
  effectiveDate: string;
  effectiveTime: string;
  status: ReminderOccurrenceStatus;
  snoozedUntil?: string | null;
}

/**
 * Computes comprehensive series-level progress and streak metrics without confusing
 * completed, skipped, dismissed, and missed states, and never counting future occurrences as missed.
 */
export function computeSeriesProgressAndStreaks(params: {
  seriesShape: Partial<ReminderItem>;
  recordedStates: Map<string, Partial<EvaluableOccurrenceState>>;
  todayStr: string;
  nowMs: number;
  firstDayOfWeek?: 'monday' | 'sunday';
  isSingleCompletedFallback?: boolean;
  isTaskLinked?: boolean;
  hasDueSchedule?: boolean;
}): SeriesProgressStats {
  const {
    seriesShape,
    recordedStates,
    todayStr,
    nowMs,
    firstDayOfWeek = 'monday',
    isSingleCompletedFallback,
    isTaskLinked = true,
    hasDueSchedule = true,
  } = params;
  const startDate = isValidDateFormat(seriesShape.date) ? seriesShape.date : todayStr;
  const monthPrefix = todayStr.slice(0, 7);
  const weekDays = new Set(getWeekDates(todayStr, firstDayOfWeek));
  const mode = seriesShape.recurrence || 'once';
  const isIntraday =
    mode === 'interval_minutes' ||
    mode === 'interval_hours' ||
    mode === 'hourly_daily' ||
    mode === 'multiple_daily_times';
  const lookbackCandidate = addDaysLocal(todayStr, isIntraday ? -31 : -90);
  const evalStart = lookbackCandidate > startDate ? lookbackCandidate : startDate;
  const evalEnd = addDaysLocal(todayStr, isIntraday ? 14 : 30);

  const slots = generateReminderOccurrenceSlots(seriesShape, evalStart, evalEnd, 30000);
  const isOnce = mode === 'once';

  let todayCompleted = 0;
  let todayScheduled = 0;
  let todayPending = 0;
  let todayOverdue = 0;
  let todayDelivered = 0;
  let totalDelivered = 0;
  let deliveryFailedCount = 0;
  let upcomingCount = 0;
  let snoozedCount = 0;
  let weeklyCompleted = 0;
  let weeklyScheduled = 0;
  let monthlyCompleted = 0;
  let monthlyScheduled = 0;
  let totalCompleted = 0;
  let missedCount = 0;
  let skippedCount = 0;
  let dismissedCount = 0;

  const dayAggregate = new Map<string, { scheduled: number; completed: number; missedOrOpenPast: number }>();

  const toLocalMs = (d: string, t: string) => {
    const p = parseLocalDateParts(d);
    const [hh, mm] = (t || '09:00').split(':').map(Number);
    return new Date(p.year, p.month - 1, p.day, hh || 0, mm || 0, 0, 0).getTime();
  };

  for (const slot of slots) {
    const rec = recordedStates.get(slot.occurrenceKey);
    const effDate = rec?.effectiveDate || slot.date;
    const effTime = rec?.effectiveTime || slot.time;
    const rawStatus: ReminderOccurrenceStatus =
      rec?.status || (isTaskLinked && isOnce && isSingleCompletedFallback ? 'completed' : 'scheduled');
    const effMs = toLocalMs(effDate, effTime);
    const isPastTime = effMs < nowMs;
    const isPastDate = effDate < todayStr;

    if (rawStatus === 'cancelled') continue;

    const isCompleted = isTaskLinked && rawStatus === 'completed';
    const isDelivered = rawStatus === 'delivered';
    const isDeliveryFailed = rawStatus === 'delivery_failed';
    const isSkipped = rawStatus === 'skipped';
    const isDismissed = rawStatus === 'dismissed';
    const isSnoozed =
      rawStatus === 'snoozed' ||
      Boolean(rec?.snoozedUntil && Date.parse(rec.snoozedUntil) > nowMs);
    const isClosed = isCompleted || isSkipped || isDismissed;
    const isExplicitMissed = rawStatus === 'missed';

    if (isDelivered) totalDelivered++;
    if (isDeliveryFailed) deliveryFailedCount++;
    if (isSkipped) skippedCount++;
    if (isDismissed) dismissedCount++;
    if (isSnoozed) snoozedCount++;

    if (!isTaskLinked) {
      // Ordinary notification-only reminder: NEVER generate task completion, pending, overdue, or streak counts!
      if (isExplicitMissed) missedCount++;
      if (effDate === todayStr) {
        if (!isSkipped) todayScheduled++;
        if (isDelivered) todayDelivered++;
      } else if (effDate > todayStr && !isSkipped && !isDismissed) {
        upcomingCount++;
      }
      continue;
    }

    // Task or task-linked reminder: full task completion, pending, overdue, and streak semantics
    const isOverdueOpen = hasDueSchedule && !isClosed && !isSnoozed && isPastTime;
    if (isCompleted) totalCompleted++;
    if (isExplicitMissed || isOverdueOpen) {
      missedCount++;
    }

    if (effDate === todayStr) {
      if (!isSkipped) todayScheduled++;
      if (isDelivered) todayDelivered++;
      if (isCompleted) todayCompleted++;
      else if (!isClosed) {
        todayPending++;
        if (isOverdueOpen) todayOverdue++;
      }
    } else if (isPastDate && isOverdueOpen) {
      todayOverdue++;
    } else if (effDate > todayStr && !isClosed) {
      upcomingCount++;
    }

    if (weekDays.has(effDate) && !isSkipped) {
      weeklyScheduled++;
      if (isCompleted) weeklyCompleted++;
    }
    if (effDate.startsWith(monthPrefix) && !isSkipped) {
      monthlyScheduled++;
      if (isCompleted) monthlyCompleted++;
    }

    if (hasDueSchedule && effDate <= todayStr && !isSkipped) {
      const cur = dayAggregate.get(effDate) || { scheduled: 0, completed: 0, missedOrOpenPast: 0 };
      cur.scheduled++;
      if (isCompleted) cur.completed++;
      else if (!isClosed && (isPastDate || (effDate === todayStr && isPastTime))) {
        cur.missedOrOpenPast++;
      }
      dayAggregate.set(effDate, cur);
    }
  }

  if (!isTaskLinked) {
    return {
      todayCompleted: 0,
      todayScheduled,
      todayPending: 0,
      todayOverdue: 0,
      todayDelivered,
      totalDelivered,
      deliveryFailedCount,
      upcomingCount,
      snoozedCount,
      weeklyCompleted: 0,
      weeklyScheduled: 0,
      weeklyPct: 0,
      monthlyCompleted: 0,
      monthlyScheduled: 0,
      monthlyPct: 0,
      currentStreak: 0,
      longestStreak: 0,
      totalCompleted: 0,
      missedCount,
      skippedCount,
      dismissedCount,
    };
  }

  // Compute streaks over ordered scheduled dates <= todayStr
  const sortedDates = Array.from(dayAggregate.keys()).sort();
  let longestStreak = 0;
  let running = 0;
  for (const d of sortedDates) {
    const info = dayAggregate.get(d)!;
    if (info.scheduled === 0) continue;
    const allDone = info.completed >= info.scheduled;
    if (allDone) {
      running++;
      if (running > longestStreak) longestStreak = running;
    } else if (d < todayStr) {
      running = 0;
    }
  }

  let currentStreak = 0;
  for (let i = sortedDates.length - 1; i >= 0; i--) {
    const d = sortedDates[i];
    const info = dayAggregate.get(d)!;
    if (info.scheduled === 0) continue;
    const allDone = info.completed >= info.scheduled;
    if (allDone) {
      currentStreak++;
    } else if (d === todayStr) {
      // Today is still in progress: preserve active streak up through yesterday
      continue;
    } else {
      break;
    }
  }

  return {
    todayCompleted,
    todayScheduled,
    todayPending,
    todayOverdue,
    todayDelivered,
    totalDelivered,
    deliveryFailedCount,
    upcomingCount,
    snoozedCount,
    weeklyCompleted,
    weeklyScheduled,
    weeklyPct: weeklyScheduled > 0 ? Math.round((weeklyCompleted / weeklyScheduled) * 100) : 0,
    monthlyCompleted,
    monthlyScheduled,
    monthlyPct: monthlyScheduled > 0 ? Math.round((monthlyCompleted / monthlyScheduled) * 100) : 0,
    currentStreak,
    longestStreak,
    totalCompleted,
    missedCount,
    skippedCount,
    dismissedCount,
  };
}

/**
 * Checks whether a local HH:MM time falls inside a quiet-hours range (supports overnight spans like 22:00–07:00).
 */
export function isWithinQuietHours(hhmm: string, quietStart: string, quietEnd: string): boolean {
  if (!isValidHHMMFormat(hhmm) || !isValidHHMMFormat(quietStart) || !isValidHHMMFormat(quietEnd)) {
    return false;
  }
  const cur = timeToMinutes(hhmm);
  const start = timeToMinutes(quietStart);
  const end = timeToMinutes(quietEnd);
  if (start === end) return false;
  if (start < end) {
    return cur >= start && cur < end;
  }
  // Overnight quiet window (e.g. 22:00 to 07:00)
  return cur >= start || cur < end;
}

export function prioritySortWeight(p: ReminderPriority | 'critical' | 'optional' | string | undefined): number {
  switch (p) {
    case 'critical':
    case 'urgent':
      return 5;
    case 'high':
      return 4;
    case 'medium':
    case 'normal':
      return 3;
    case 'low':
      return 2;
    case 'optional':
      return 1;
    default:
      return 3;
  }
}

/**
 * Escapes CSV cells safely, including formula-injection mitigation for spreadsheet applications.
 */
function csvEscapeCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildRemindersCsv(occurrences: ReminderOccurrenceItem[]): string {
  const headers = [
    'Title',
    'Category',
    'Priority',
    'Scheduled Date',
    'Scheduled Time',
    'Effective Date',
    'Effective Time',
    'Status',
    'Recurrence',
    'Linked Source',
    'Completed At',
    'Delivered At',
    'Description',
  ];
  const lines = [headers.map(csvEscapeCell).join(',')];
  for (const occ of occurrences) {
    lines.push(
      [
        occ.title,
        occ.category,
        occ.priority,
        occ.scheduledDate,
        occ.scheduledTime,
        occ.effectiveDate,
        occ.effectiveTime,
        occ.status,
        occ.recurrenceSummary,
        occ.sourceLabel || occ.sourceType || '',
        occ.completedAt || '',
        occ.deliveredAt || '',
        occ.description || '',
      ]
        .map(csvEscapeCell)
        .join(',')
    );
  }
  return lines.join('\r\n') + '\r\n';
}
