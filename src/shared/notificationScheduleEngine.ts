/**
 * Unified Offline Notification Schedule Engine
 *
 * Shared pure TypeScript utilities used by:
 * - Express backend scheduler (`src/server/offlineNotificationService.ts`)
 * - Windows headless Task Scheduler helper (`src/electron/notificationHelperCore.ts`)
 * - Client settings / timer / bridge (`src/client/services/offlineNotificationsClient.ts`)
 *
 * Design invariants:
 * - Zero Node-only dependencies so client & headless helpers share identical calculations.
 * - Deterministic stable IDs & positive 31-bit Android request codes per
 *   `(profileKey, sourceType, entityId, offsetMinutes, occurrenceKey)` so simultaneous alerts never collide.
 * - Strict privacy filtering (`hideSensitivePreviews` default ON): Safe Notes, vault records,
 *   journal contents, PINs, and tokens never appear in schedule payloads or deep link args.
 */

import { addDaysLocal, minutesToTime, timeToMinutes } from './domainLogic';
import {
  generateReminderOccurrenceSlots,
  isValidDateFormat,
  isValidHHMMFormat,
  normalizeRecurrenceConfig,
  parseLocalDateParts,
} from './reminderEngine';
import type {
  ActiveSession,
  AppPreferences,
  NotificationModuleKey,
  OfflineNotificationSettings,
  ReminderItem,
  ReminderRecurrenceConfig,
} from './types';

export const DEFAULT_OFFLINE_NOTIFICATION_SETTINGS: OfflineNotificationSettings = {
  masterEnabled: true,
  modules: {
    reminders: true,
    tasks: true,
    calendar: true,
    habits: true,
    revisions: true,
    milestones: true,
    timers: true,
  },
  hideSensitivePreviews: true,
  preferExactTiming: false,
  soundEnabled: true,
  defaultSnoozeMinutes: 10,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  quietHoursUrgentBypass: true,
  missedPolicy: 'summarize',
};

export function normalizeOfflineNotificationSettings(
  prefs?: Partial<AppPreferences> | null
): OfflineNotificationSettings {
  const raw = prefs?.offlineNotifications;
  const legacyRem = prefs?.reminderPreferences;
  const rawMods = raw?.modules;
  return {
    masterEnabled: raw?.masterEnabled !== undefined ? Boolean(raw.masterEnabled) : true,
    modules: {
      reminders: rawMods?.reminders !== undefined ? Boolean(rawMods.reminders) : true,
      tasks: rawMods?.tasks !== undefined ? Boolean(rawMods.tasks) : true,
      calendar: rawMods?.calendar !== undefined ? Boolean(rawMods.calendar) : true,
      habits: rawMods?.habits !== undefined ? Boolean(rawMods.habits) : true,
      revisions: rawMods?.revisions !== undefined ? Boolean(rawMods.revisions) : true,
      milestones: rawMods?.milestones !== undefined ? Boolean(rawMods.milestones) : true,
      timers: rawMods?.timers !== undefined ? Boolean(rawMods.timers) : true,
    },
    hideSensitivePreviews:
      raw?.hideSensitivePreviews !== undefined ? Boolean(raw.hideSensitivePreviews) : true,
    preferExactTiming: raw?.preferExactTiming !== undefined ? Boolean(raw.preferExactTiming) : false,
    soundEnabled:
      raw?.soundEnabled !== undefined
        ? Boolean(raw.soundEnabled)
        : prefs?.notificationSound !== undefined
        ? Boolean(prefs.notificationSound)
        : legacyRem?.soundEnabled !== undefined
        ? Boolean(legacyRem.soundEnabled)
        : true,
    defaultSnoozeMinutes: Math.max(
      1,
      Math.min(
        240,
        Math.floor(
          Number(
            raw?.defaultSnoozeMinutes ?? legacyRem?.defaultSnoozeMinutes ?? 10
          ) || 10
        )
      )
    ),
    quietHoursEnabled:
      raw?.quietHoursEnabled !== undefined
        ? Boolean(raw.quietHoursEnabled)
        : Boolean(legacyRem?.quietHoursEnabled),
    quietHoursStart:
      isValidHHMMFormat(raw?.quietHoursStart)
        ? raw!.quietHoursStart
        : isValidHHMMFormat(legacyRem?.quietHoursStart)
        ? legacyRem!.quietHoursStart
        : isValidHHMMFormat(prefs?.notificationQuietStart)
        ? prefs!.notificationQuietStart!
        : '22:00',
    quietHoursEnd:
      isValidHHMMFormat(raw?.quietHoursEnd)
        ? raw!.quietHoursEnd
        : isValidHHMMFormat(legacyRem?.quietHoursEnd)
        ? legacyRem!.quietHoursEnd
        : isValidHHMMFormat(prefs?.notificationQuietEnd)
        ? prefs!.notificationQuietEnd!
        : '07:00',
    quietHoursUrgentBypass:
      raw?.quietHoursUrgentBypass !== undefined
        ? Boolean(raw.quietHoursUrgentBypass)
        : legacyRem?.quietHoursUrgentBypass !== false,
    missedPolicy:
      raw?.missedPolicy === 'skip' ||
      raw?.missedPolicy === 'deliver_most_recent' ||
      raw?.missedPolicy === 'summarize' ||
      raw?.missedPolicy === 'deliver_once'
        ? raw.missedPolicy
        : legacyRem?.missedPolicyDefault === 'deliver_once'
        ? 'deliver_once'
        : 'summarize',
  };
}

/**
 * Pure deterministic dual FNV-1a hash yielding a 16-hex-char stable ID + positive 31-bit int code.
 */
function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch & 0xff;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (ch >>> 8) ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function deriveAlarmRequestCode(stableId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < stableId.length; i++) {
    h ^= stableId.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const positive31 = (h >>> 1) & 0x7fffffff;
  return positive31 === 0 ? 1 : positive31;
}

export function buildStableNotificationId(params: {
  profileKey?: string;
  sourceType: string;
  entityId: string;
  offsetMinutes?: number;
  seriesSlotKey?: string;
}): string {
  const profile = (params.profileKey || 'default').trim() || 'default';
  const offset = Math.round(Number(params.offsetMinutes || 0));
  const canonical = `${profile}|${params.sourceType}|${params.entityId}|${offset}|${params.seriesSlotKey || ''}`;
  const digest = fnv1a64Hex(canonical);
  return `nsched_${params.sourceType}_${digest}`;
}

/**
 * Resolves a local calendar date (`YYYY-MM-DD`) and local clock time (`HH:MM`) into the exact
 * UTC epoch milliseconds corresponding to that intended local wall-clock instant.
 * Always evaluates in the runtime's active timezone (preserving e.g. 19:00 across DST boundaries).
 */
export function localDateTimeToUtcMs(localDate: string, localTime: string): number {
  const { year, month, day } = parseLocalDateParts(localDate);
  const parts = (isValidHHMMFormat(localTime) ? localTime : '09:00').split(':').map(Number);
  const hh = Number.isFinite(parts[0]) ? parts[0] : 9;
  const mm = Number.isFinite(parts[1]) ? parts[1] : 0;
  return new Date(year, (month || 1) - 1, day || 1, hh, mm, 0, 0).getTime();
}

export function utcMsToLocalDateAndTime(utcMs: number): { localDate: string; localTime: string } {
  const dt = new Date(utcMs);
  const y = String(dt.getFullYear()).padStart(4, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return { localDate: `${y}-${m}-${d}`, localTime: `${hh}:${mm}` };
}

export function shiftLocalDateTime(
  localDate: string,
  localTime: string,
  deltaMinutes: number
): { localDate: string; localTime: string } {
  const baseMin = timeToMinutes(isValidHHMMFormat(localTime) ? localTime : '09:00');
  const total = baseMin + Math.round(deltaMinutes);
  const dayDelta = Math.floor(total / 1440);
  const remMin = ((total % 1440) + 1440) % 1440;
  return {
    localDate: dayDelta === 0 ? localDate : addDaysLocal(localDate, dayDelta),
    localTime: minutesToTime(remMin),
  };
}

export function isInQuietHours(localHHMM: string, startHHMM: string, endHHMM: string): boolean {
  const cur = timeToMinutes(isValidHHMMFormat(localHHMM) ? localHHMM : '00:00');
  const start = timeToMinutes(isValidHHMMFormat(startHHMM) ? startHHMM : '22:00');
  const end = timeToMinutes(isValidHHMMFormat(endHHMM) ? endHHMM : '07:00');
  if (start === end) return false;
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end;
}

/**
 * Privacy filter for OS notification payloads and closed-app schedule caches.
 * Guarantees sensitive titles/vault references/journal snippets never leak when privacy masking is active.
 */
export function buildPublicNotificationCopy(params: {
  module: NotificationModuleKey | 'test';
  rawTitle: string;
  rawSubtitle?: string;
  offsetMinutes?: number;
  hideSensitivePreviews: boolean;
}): { publicTitle: string; publicBody: string } {
  const moduleLabels: Record<NotificationModuleKey | 'test', string> = {
    reminders: 'Reminder',
    tasks: 'Task Reminder',
    calendar: 'Calendar Event',
    habits: 'Habit Check-in',
    revisions: 'Revision Due',
    milestones: 'Project Milestone',
    timers: 'Countdown Timer',
    test: 'Notification Test',
  };
  const label = moduleLabels[params.module] || 'Reminder';
  const advText =
    params.offsetMinutes && params.offsetMinutes > 0
      ? `In ${params.offsetMinutes} min`
      : params.module === 'timers'
      ? 'Timer completed'
      : 'Scheduled now';

  if (params.module === 'test') {
    return {
      publicTitle: 'Procurator Test Notification',
      publicBody: params.hideSensitivePreviews
        ? 'Offline scheduled notification check succeeded.'
        : params.rawSubtitle || 'Offline scheduled notification check succeeded.',
    };
  }

  if (params.hideSensitivePreviews) {
    return {
      publicTitle: `Procurator ${label}`,
      publicBody: `${advText} · Open Procurator to view details`,
    };
  }

  const sanitizedTitle = (params.rawTitle || `Procurator ${label}`)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120);
  const sanitizedSub = (params.rawSubtitle || advText)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 180);

  return {
    publicTitle: sanitizedTitle || `Procurator ${label}`,
    publicBody: sanitizedSub || advText,
  };
}

export function isSensitiveSourceBlocked(sourceType?: string | null, entityId?: string | null): boolean {
  const s = (sourceType || '').toLowerCase();
  const id = (entityId || '').toLowerCase();
  if (s === 'safe_note' || s === 'vault' || s === 'vault_note') return true;
  if (/^(safe_?note|safe_?folder|safe_?shared|snote-|sfolder-|vault)/.test(id)) return true;
  return false;
}

export function getChannelForModule(module: NotificationModuleKey | 'test'): string {
  switch (module) {
    case 'timers':
      return 'procurator_timers';
    case 'tasks':
    case 'calendar':
    case 'milestones':
      return 'procurator_tasks_events';
    case 'habits':
    case 'revisions':
      return 'procurator_revisions_habits';
    case 'reminders':
    case 'test':
    default:
      return 'procurator_reminders';
  }
}

export interface CompactRecurrenceSpec {
  mode: ReminderRecurrenceConfig['mode'];
  startDate: string;
  time: string;
  intervalValue?: number;
  weekdays?: number[];
  monthMode?: 'day_of_month' | 'nth_weekday';
  dayOfMonth?: number;
  nthWeekday?: number;
  weekdayForMonth?: number;
  missingDatePolicy?: 'skip' | 'last_day';
  dailyTimes?: string[];
  windowStartTime?: string;
  windowEndTime?: string;
  activeDays?: number[];
  excludedOccurrenceKeys?: string[];
  activeStartHour?: number;
  activeEndHour?: number;
  intervalHours?: number;
  repeatEndType?: 'never' | 'on_date' | 'after_count';
  repeatEndDate?: string | null;
  repeatEndCount?: number | null;
  offsetMinutes?: number;
}

export function buildCompactRecurrenceSpec(
  rem: Partial<ReminderItem>,
  offsetMinutes = 0
): CompactRecurrenceSpec {
  const cfg = normalizeRecurrenceConfig(rem);
  return {
    mode: cfg.mode,
    startDate: isValidDateFormat(rem.date) ? rem.date : utcMsToLocalDateAndTime(Date.now()).localDate,
    time: isValidHHMMFormat(rem.time) ? rem.time : '09:00',
    intervalValue: cfg.intervalValue,
    weekdays: cfg.weekdays,
    monthMode: cfg.monthMode,
    dayOfMonth: cfg.dayOfMonth,
    nthWeekday: cfg.nthWeekday,
    weekdayForMonth: cfg.weekdayForMonth,
    missingDatePolicy: cfg.missingDatePolicy,
    dailyTimes: cfg.dailyTimes,
    windowStartTime: cfg.windowStartTime,
    windowEndTime: cfg.windowEndTime,
    activeDays: cfg.activeDays,
    excludedOccurrenceKeys: cfg.excludedOccurrenceKeys,
    activeStartHour: rem.activeStartHour,
    activeEndHour: rem.activeEndHour,
    intervalHours: rem.intervalHours,
    repeatEndType: rem.repeatEndType || 'never',
    repeatEndDate: rem.repeatEndDate || null,
    repeatEndCount: rem.repeatEndCount ?? null,
    offsetMinutes,
  };
}

/**
 * Computes the next trigger candidate strictly after `afterUtcMs` (or >= `minUtcMs` when initial scheduling)
 * directly from a reminder/compact recurrence spec, anchored to intended local calendar time.
 */
export function computeNextReminderTriggerCandidate(params: {
  reminder: Partial<ReminderItem>;
  offsetMinutes?: number;
  minUtcMs: number;
  excludedKeys?: Set<string>;
  overridesByKey?: Map<string, { effectiveDate: string; effectiveTime: string; skip?: boolean; snoozedUntilUtcMs?: number | null }>;
  horizonDays?: number;
}): {
  occurrenceKey: string;
  intendedDate: string;
  intendedTime: string;
  triggerDate: string;
  triggerTime: string;
  intendedAtUtcMs: number;
  scheduledAtUtcMs: number;
} | null {
  const { reminder, minUtcMs, excludedKeys, overridesByKey } = params;
  const offsetMin = Math.max(0, Math.round(Number(params.offsetMinutes || 0)));
  const horizonDays = Math.max(14, Math.min(730, params.horizonDays || 365));

  const { localDate: minLocalDate } = utcMsToLocalDateAndTime(minUtcMs);
  const startDate = isValidDateFormat(reminder.date) ? reminder.date : minLocalDate;
  const scanStart = addDaysLocal(minLocalDate, -2) < startDate ? startDate : addDaysLocal(minLocalDate, -2);
  const scanEnd = addDaysLocal(minLocalDate, horizonDays);

  const slots = generateReminderOccurrenceSlots(reminder, scanStart, scanEnd, 400);
  let best: {
    occurrenceKey: string;
    intendedDate: string;
    intendedTime: string;
    triggerDate: string;
    triggerTime: string;
    intendedAtUtcMs: number;
    scheduledAtUtcMs: number;
  } | null = null;

  for (const slot of slots) {
    if (excludedKeys && excludedKeys.has(slot.occurrenceKey)) continue;
    const ov = overridesByKey?.get(slot.occurrenceKey);
    if (ov?.skip) continue;

    const effDate = ov?.effectiveDate || slot.date;
    const effTime = ov?.effectiveTime || slot.time;
    const intendedAtUtcMs = localDateTimeToUtcMs(effDate, effTime);
    const shifted =
      offsetMin > 0
        ? shiftLocalDateTime(effDate, effTime, -offsetMin)
        : { localDate: effDate, localTime: effTime };

    let scheduledAtUtcMs = localDateTimeToUtcMs(shifted.localDate, shifted.localTime);
    if (ov?.snoozedUntilUtcMs && ov.snoozedUntilUtcMs >= minUtcMs - 1000) {
      scheduledAtUtcMs = ov.snoozedUntilUtcMs;
    }

    if (scheduledAtUtcMs < minUtcMs) continue;
    if (!best || scheduledAtUtcMs < best.scheduledAtUtcMs) {
      best = {
        occurrenceKey: slot.occurrenceKey,
        intendedDate: effDate,
        intendedTime: effTime,
        triggerDate: shifted.localDate,
        triggerTime: shifted.localTime,
        intendedAtUtcMs,
        scheduledAtUtcMs,
      };
    }
  }

  return best;
}

/**
 * Pure timestamp-derived countdown/stopwatch helpers so active UI updates never become the source of truth.
 */
export function computeSessionElapsedSec(session: ActiveSession | null, nowMs: number = Date.now()): number {
  if (!session) return 0;
  if (session.status === 'paused') return Math.max(0, Math.floor(session.accumulatedSec || 0));
  const lastMs = Date.parse(session.lastResumedAt);
  const delta = Number.isFinite(lastMs) ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : 0;
  return Math.max(0, Math.floor(session.accumulatedSec || 0) + delta);
}

export function computeSessionRemainingSec(session: ActiveSession | null, nowMs: number = Date.now()): number | null {
  if (!session || session.timerMode !== 'countdown' || !session.targetDurationSec) {
    return null;
  }
  if (session.status === 'running' && session.deadlineAt) {
    const deadlineMs = Date.parse(session.deadlineAt);
    if (Number.isFinite(deadlineMs)) {
      return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
    }
  }
  const elapsed = computeSessionElapsedSec(session, nowMs);
  return Math.max(0, Math.floor(session.targetDurationSec) - elapsed);
}

export function computeResumedDeadlineIso(
  targetDurationSec: number,
  accumulatedSec: number,
  nowMs: number = Date.now()
): string {
  const remainingSec = Math.max(0, Math.floor(targetDurationSec) - Math.floor(accumulatedSec));
  return new Date(nowMs + remainingSec * 1000).toISOString();
}
