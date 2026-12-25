import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { addDaysLocal, todayLocalDate } from '../shared/domainLogic';
import {
  buildCompactRecurrenceSpec,
  buildPublicNotificationCopy,
  buildStableNotificationId,
  computeNextReminderTriggerCandidate,
  deriveAlarmRequestCode,
  getChannelForModule,
  isSensitiveSourceBlocked,
  localDateTimeToUtcMs,
  normalizeOfflineNotificationSettings,
  shiftLocalDateTime,
  utcMsToLocalDateAndTime,
} from '../shared/notificationScheduleEngine';
import {
  formatNextOccurrenceLabel,
  isValidDateFormat,
  isValidHHMMFormat,
  normalizeNotificationConfig,
} from '../shared/reminderEngine';
import type {
  AppPreferences,
  NotificationModuleKey,
  NotificationSchedulerStatus,
  OfflineNotificationSettings,
  OverdueAlertSummary,
  PublicScheduleCachePayload,
  ReminderItem,
  ScheduledAlertDescriptor,
} from '../shared/types';
import type { ProjectMilestone } from '../shared/projectTypes';
import { newId, nowIso, type ProcuratorDatabase } from './db';
import { isVaultEntityId, mapReminderRow } from './integrationService';

export const PUBLIC_SCHEDULE_CACHE_FILENAME = 'notification-schedule-cache.json';

type ReconcileHook = (payload: PublicScheduleCachePayload, rootDir: string) => void;
const reconcileHooks = new Set<ReconcileHook>();

export function registerNotificationReconcileHook(hook: ReconcileHook): () => void {
  reconcileHooks.add(hook);
  return () => {
    reconcileHooks.delete(hook);
  };
}

function getDbAndRoot(storeOrDb: ProcuratorDatabase | DatabaseSync, rootDirOverride?: string): {
  db: DatabaseSync;
  rootDir: string | null;
} {
  if ('db' in storeOrDb && 'paths' in storeOrDb) {
    return { db: storeOrDb.db, rootDir: storeOrDb.paths.rootDir };
  }
  return { db: storeOrDb, rootDir: rootDirOverride || null };
}

export function getPublicScheduleCachePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), PUBLIC_SCHEDULE_CACHE_FILENAME);
}

export function getAppPreferencesFromDb(db: DatabaseSync): Partial<AppPreferences> | null {
  try {
    const row = db.prepare("SELECT value_json FROM preferences WHERE key = 'app_preferences'").get() as
      | { value_json: string }
      | undefined;
    if (!row?.value_json) return null;
    return JSON.parse(row.value_json) as Partial<AppPreferences>;
  } catch {
    return null;
  }
}

export function getOfflineNotificationSettingsFromDb(db: DatabaseSync): OfflineNotificationSettings {
  return normalizeOfflineNotificationSettings(getAppPreferencesFromDb(db));
}

function getSchedulerMeta(db: DatabaseSync): {
  lastReconciledAt: string | null;
  lastClosedAt: string | null;
  lastAppOpenAt: string | null;
  testScheduleId: string | null;
  scheduleEpoch: number;
} {
  const row = db.prepare("SELECT * FROM notification_scheduler_meta WHERE id = 'default'").get() as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    return {
      lastReconciledAt: null,
      lastClosedAt: null,
      lastAppOpenAt: null,
      testScheduleId: null,
      scheduleEpoch: 1,
    };
  }
  return {
    lastReconciledAt: row.last_reconciled_at ? String(row.last_reconciled_at) : null,
    lastClosedAt: row.last_closed_at ? String(row.last_closed_at) : null,
    lastAppOpenAt: row.last_app_open_at ? String(row.last_app_open_at) : null,
    testScheduleId: row.test_schedule_id ? String(row.test_schedule_id) : null,
    scheduleEpoch: Number(row.schedule_epoch || 1),
  };
}

function computeContentRevisionHash(parts: Array<string | number | boolean | null | undefined>): number {
  const str = parts.map((p) => (p === null || p === undefined ? '' : String(p))).join('|');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2_000_000_000 || 1;
}

function mapReminderSourceModule(sourceType?: string | null): NotificationModuleKey {
  switch (sourceType) {
    case 'task':
      return 'tasks';
    case 'event':
      return 'calendar';
    case 'revision':
      return 'revisions';
    case 'project':
      return 'milestones';
    default:
      return 'reminders';
  }
}

function buildDeepLinkRoute(module: NotificationModuleKey | 'test', sourceType: string, entityId: string): string {
  if (module === 'test') return 'settings:notifications';
  if (module === 'timers') return 'home:timer';
  if (module === 'habits') return `home:habit:${entityId}`;
  if (module === 'revisions') return `revision-review:plan:${entityId}`;
  if (module === 'milestones') {
    const projectId = entityId.includes('::') ? entityId.split('::')[0] : entityId;
    return `projects:milestones:${projectId}`;
  }
  if (sourceType === 'event') return `planner:event:${entityId}`;
  if (sourceType === 'task') return `planner:task:${entityId}`;
  return `reminders:series:${entityId}`;
}

function mapScheduleRow(row: Record<string, unknown>): ScheduledAlertDescriptor {
  let recSpec: Record<string, unknown> | null = null;
  if (row.recurrence_json) {
    try {
      recSpec = JSON.parse(String(row.recurrence_json)) as Record<string, unknown>;
    } catch {
      recSpec = null;
    }
  }
  return {
    id: String(row.id),
    alarmRequestCode: Number(row.alarm_request_code || 1),
    profileKey: String(row.profile_key || 'default'),
    module: String(row.module || 'reminders') as NotificationModuleKey | 'test',
    sourceType: String(row.source_type || 'reminder') as ScheduledAlertDescriptor['sourceType'],
    entityId: String(row.entity_id || ''),
    occurrenceKey: String(row.occurrence_key || ''),
    offsetMinutes: Number(row.offset_minutes || 0),
    revision: Number(row.revision || 1),
    status: String(row.status || 'scheduled') as ScheduledAlertDescriptor['status'],
    scheduledAtUtcMs: Number(row.scheduled_at_utc_ms || 0),
    intendedAtUtcMs: Number(row.intended_at_utc_ms || 0),
    localDate: String(row.local_date || ''),
    localTime: String(row.local_time || ''),
    snoozedUntilUtcMs:
      row.snoozed_until_utc_ms !== null && row.snoozed_until_utc_ms !== undefined
        ? Number(row.snoozed_until_utc_ms)
        : null,
    preciseTiming: Boolean(row.precise_timing),
    isRecurring: Boolean(row.is_recurring),
    recurrenceSpec: recSpec,
    priority: (row.priority ? String(row.priority) : 'normal') as ScheduledAlertDescriptor['priority'],
    channelId: String(row.channel_id || 'procurator_reminders'),
    publicTitle: String(row.public_title || 'Procurator Reminder'),
    publicBody: String(row.public_body || ''),
    deepLinkRoute: String(row.deep_link_route || 'reminders'),
    canMarkDone: Boolean(row.can_mark_done),
    soundEnabled: row.sound_enabled === undefined ? true : Boolean(row.sound_enabled),
    quietExempt: Boolean(row.quiet_exempt),
    updatedAt: String(row.updated_at || nowIso()),
  };
}

function writePublicScheduleCache(rootDir: string | null, payload: PublicScheduleCachePayload): void {
  if (!rootDir) return;
  try {
    const cachePath = getPublicScheduleCachePath(rootDir);
    const tmpPath = `${cachePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, cachePath);
  } catch {
    // Non-fatal filesystem mirror error
  }
}

function buildPublicCachePayload(
  settings: OfflineNotificationSettings,
  scheduleEpoch: number,
  schedules: ScheduledAlertDescriptor[],
  ts: string
): PublicScheduleCachePayload {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return {
    schemaVersion: 1,
    scheduleEpoch,
    masterEnabled: settings.masterEnabled,
    hideSensitivePreviews: settings.hideSensitivePreviews,
    timezone,
    quietHours: {
      enabled: settings.quietHoursEnabled,
      start: settings.quietHoursStart,
      end: settings.quietHoursEnd,
      urgentBypass: settings.quietHoursUrgentBypass,
    },
    missedPolicy: settings.missedPolicy,
    updatedAt: ts,
    schedules,
  };
}

/**
 * Authoritative single-path scheduler reconciliation.
 * Computes exact non-sensitive alert descriptors across all connected modules from SQLite,
 * updates `notification_schedules`, writes sanitized `notification-schedule-cache.json`,
 * and notifies any platform bridge hooks (e.g. Windows Task Scheduler).
 */
export function reconcileOfflineNotificationSchedules(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  options?: { nowMs?: number; rootDir?: string; profileKey?: string }
): PublicScheduleCachePayload {
  const { db, rootDir } = getDbAndRoot(storeOrDb, options?.rootDir);
  const nowMs = options?.nowMs ?? Date.now();
  const ts = nowIso();
  const settings = getOfflineNotificationSettingsFromDb(db);
  const meta = getSchedulerMeta(db);
  const profileKey = options?.profileKey || 'default';
  const nextEpoch = meta.scheduleEpoch + 1;

  // Read existing schedules to preserve valid active snoozes when entity revision did not change
  const existingRows = db.prepare('SELECT * FROM notification_schedules').all() as Array<Record<string, unknown>>;
  const existingById = new Map<string, Record<string, unknown>>();
  for (const row of existingRows) {
    existingById.set(String(row.id), row);
  }

  // If master switch is OFF, cancel everything immediately and refuse restoration until re-enabled.
  if (!settings.masterEnabled) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE notification_schedules
         SET status = 'cancelled', snoozed_until_utc_ms = NULL, updated_at = ?
         WHERE status != 'cancelled'`
      ).run(ts);
      db.prepare(
        `INSERT INTO notification_scheduler_meta (id, last_reconciled_at, test_schedule_id, schedule_epoch)
         VALUES ('default', ?, NULL, ?)
         ON CONFLICT(id) DO UPDATE SET
           last_reconciled_at = excluded.last_reconciled_at,
           test_schedule_id = NULL,
           schedule_epoch = excluded.schedule_epoch`
      ).run(ts, nextEpoch);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const emptyPayload = buildPublicCachePayload(settings, nextEpoch, [], ts);
    writePublicScheduleCache(rootDir, emptyPayload);
    if (rootDir) {
      for (const hook of reconcileHooks) hook(emptyPayload, rootDir);
    }
    return emptyPayload;
  }

  const desired = new Map<string, ScheduledAlertDescriptor>();
  const minScanUtcMs = nowMs;

  // 0. Preserve active scheduled 2-minute test notification if still in the future (or just fired within 10s)
  if (meta.testScheduleId && existingById.has(meta.testScheduleId)) {
    const testRow = existingById.get(meta.testScheduleId)!;
    if (testRow.status === 'scheduled' && Number(testRow.scheduled_at_utc_ms || 0) > nowMs - 10_000) {
      const desc = mapScheduleRow(testRow);
      desired.set(desc.id, desc);
    }
  }

  // 1. Reminders module (+ Task-linked reminders + Calendar Event-linked reminders + Project/Revision-linked reminders)
  const reminderRows = db
    .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL AND enabled = 1 AND (paused IS NULL OR paused = 0)')
    .all() as Array<Record<string, unknown>>;

  const reminderLinkedTaskIds = new Set<string>();
  const reminderLinkedEventIds = new Set<string>();

  for (const raw of reminderRows) {
    const rem: ReminderItem = mapReminderRow(raw);
    if (rem.sourceType === 'task' && rem.sourceId) reminderLinkedTaskIds.add(rem.sourceId);
    if (rem.linkedTaskId) reminderLinkedTaskIds.add(rem.linkedTaskId);
    if (rem.sourceType === 'event' && rem.sourceId) reminderLinkedEventIds.add(rem.sourceId);
    if (isSensitiveSourceBlocked(rem.sourceType, rem.sourceId)) continue;
    if (rem.sourceId && isVaultEntityId(db, rem.sourceId)) continue;

    const notifCfg = normalizeNotificationConfig(rem);
    if (notifCfg.desktop === false) continue;

    const targetMod = mapReminderSourceModule(rem.sourceType);
    if (!settings.modules[targetMod]) continue;

    // Verify source record validity
    let taskIsCompleted = false;
    let sourceLabel = '';
    if (rem.sourceType === 'task' && rem.sourceId) {
      const taskRow = db
        .prepare('SELECT title, completed, status, deleted_at FROM tasks WHERE id = ?')
        .get(rem.sourceId) as
        | { title: string; completed: number; status: string; deleted_at: string | null }
        | undefined;
      if (!taskRow || taskRow.deleted_at) continue;
      if (rem.recurrence === 'once' && (taskRow.completed || taskRow.status === 'completed')) {
        taskIsCompleted = true;
      }
      sourceLabel = taskRow.title;
    } else if (rem.linkedTaskId) {
      const linkedTask = db
        .prepare('SELECT completed, status, deleted_at FROM tasks WHERE id = ?')
        .get(rem.linkedTaskId) as
        | { completed: number; status: string; deleted_at: string | null }
        | undefined;
      if (linkedTask && !linkedTask.deleted_at && rem.recurrence === 'once' && (linkedTask.completed || linkedTask.status === 'completed')) {
        taskIsCompleted = true;
      }
    } else if (rem.sourceType === 'event' && rem.sourceId) {
      const evRow = db
        .prepare('SELECT name, deleted_at FROM calendar_events WHERE id = ?')
        .get(rem.sourceId) as { name: string; deleted_at: string | null } | undefined;
      if (!evRow || evRow.deleted_at) continue;
      sourceLabel = evRow.name;
    } else if (rem.sourceType === 'revision' && rem.sourceId) {
      const revRow = db
        .prepare('SELECT topic_name, deleted_at FROM revision_plans WHERE id = ?')
        .get(rem.sourceId) as { topic_name: string; deleted_at: string | null } | undefined;
      if (!revRow || revRow.deleted_at) continue;
      sourceLabel = revRow.topic_name;
    } else if (rem.sourceType === 'project' && rem.sourceId) {
      const projRow = db
        .prepare('SELECT title, deleted_at FROM projects WHERE id = ?')
        .get(rem.sourceId) as { title: string; deleted_at: string | null } | undefined;
      if (!projRow || projRow.deleted_at) continue;
      sourceLabel = projRow.title;
    }
    if (taskIsCompleted) continue;

    // Collect excluded/completed/delivered/rescheduled occurrence states
    const excludedKeys = new Set<string>();
    const overridesByKey = new Map<
      string,
      { effectiveDate: string; effectiveTime: string; skip?: boolean; snoozedUntilUtcMs?: number | null }
    >();

    const occRows = db
      .prepare('SELECT * FROM reminder_occurrences WHERE reminder_id = ?')
      .all(rem.id) as Array<Record<string, unknown>>;
    for (const o of occRows) {
      const occKey = String(o.occurrence_key);
      const st = String(o.status || 'scheduled');
      if (st === 'completed' || st === 'dismissed' || st === 'skipped' || st === 'cancelled' || st === 'delivered') {
        excludedKeys.add(occKey);
        continue;
      }
      const snoozeMs = o.snoozed_until ? Date.parse(String(o.snoozed_until)) : NaN;
      overridesByKey.set(occKey, {
        effectiveDate: String(o.effective_date || o.scheduled_date),
        effectiveTime: String(o.effective_time || o.scheduled_time),
        snoozedUntilUtcMs: Number.isFinite(snoozeMs) ? snoozeMs : null,
      });
    }

    const delivRows = db
      .prepare('SELECT occurrence_key FROM reminder_deliveries WHERE reminder_id = ?')
      .all(rem.id) as Array<{ occurrence_key: string }>;

    // Advance offsets + primary slot (0)
    const rawAdv = Array.isArray(notifCfg.advanceMinutes) ? notifCfg.advanceMinutes : [];
    const offsetSet = Array.from(new Set([0, ...rawAdv.map((x) => Math.max(0, Math.round(Number(x))))]));

    for (const offsetMin of offsetSet) {
      const offsetExcludes = new Set<string>(excludedKeys);
      for (const d of delivRows) {
        if (offsetMin === 0 && !d.occurrence_key.startsWith('adv:')) {
          offsetExcludes.add(d.occurrence_key);
        } else if (offsetMin > 0 && d.occurrence_key.startsWith(`adv:${offsetMin}:`)) {
          offsetExcludes.add(d.occurrence_key.slice(`adv:${offsetMin}:`.length));
        }
      }

      // Single-reminder snooze support when non-recurring
      let singleSnoozeMs: number | null = null;
      if (rem.recurrence === 'once' && rem.snoozedUntil) {
        const parsed = Date.parse(rem.snoozedUntil);
        if (Number.isFinite(parsed) && parsed > nowMs) singleSnoozeMs = parsed;
      }

      const candidate = computeNextReminderTriggerCandidate({
        reminder: rem,
        offsetMinutes: offsetMin,
        minUtcMs: minScanUtcMs,
        excludedKeys: offsetExcludes,
        overridesByKey,
      });
      if (!candidate && !singleSnoozeMs) continue;

      const occOv = candidate?.occurrenceKey ? overridesByKey.get(candidate.occurrenceKey) : undefined;
      const activeOccSnoozeMs =
        occOv?.snoozedUntilUtcMs && occOv.snoozedUntilUtcMs > nowMs ? occOv.snoozedUntilUtcMs : null;

      const effectiveScheduledMs = singleSnoozeMs
        ? singleSnoozeMs
        : activeOccSnoozeMs
        ? activeOccSnoozeMs
        : candidate!.scheduledAtUtcMs;

      if (effectiveScheduledMs < nowMs - 1_000) continue;

      const localTrig = utcMsToLocalDateAndTime(effectiveScheduledMs);
      const occKey = candidate?.occurrenceKey || `${rem.date}T${rem.time}`;
      const rev = computeContentRevisionHash([
        rem.title,
        rem.date,
        rem.time,
        rem.recurrence,
        JSON.stringify(rem.recurrenceConfig || null),
        rem.repeatEndType,
        rem.repeatEndDate,
        rem.repeatEndCount,
        offsetMin,
        settings.hideSensitivePreviews,
      ]);

      const stableId = buildStableNotificationId({
        profileKey,
        sourceType: rem.sourceType || 'reminder',
        entityId: rem.id,
        offsetMinutes: offsetMin,
      });

      const prevRow = existingById.get(stableId);
      let finalScheduledMs = effectiveScheduledMs;
      let status: ScheduledAlertDescriptor['status'] =
        singleSnoozeMs || activeOccSnoozeMs ? 'snoozed' : 'scheduled';
      let snoozedUntilUtcMs: number | null = singleSnoozeMs || activeOccSnoozeMs || null;
      if (
        !snoozedUntilUtcMs &&
        prevRow &&
        Number(prevRow.revision) === rev &&
        prevRow.snoozed_until_utc_ms &&
        Number(prevRow.snoozed_until_utc_ms) > nowMs &&
        prevRow.status === 'snoozed'
      ) {
        snoozedUntilUtcMs = Number(prevRow.snoozed_until_utc_ms);
        finalScheduledMs = snoozedUntilUtcMs;
        status = 'snoozed';
      }

      const trigParts = utcMsToLocalDateAndTime(finalScheduledMs);
      const publicCopy = buildPublicNotificationCopy({
        module: targetMod,
        rawTitle: rem.title,
        rawSubtitle: sourceLabel || rem.description || `${localTrig.localDate} ${localTrig.localTime}`,
        offsetMinutes: offsetMin,
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });

      const canMarkDone = Boolean(rem.linkedTaskId) || rem.sourceType === 'task' || rem.sourceType === 'revision';
      const preciseTiming = Boolean(notifCfg.preciseTiming || settings.preferExactTiming);

      desired.set(stableId, {
        id: stableId,
        alarmRequestCode: deriveAlarmRequestCode(stableId),
        profileKey,
        module: targetMod,
        sourceType: (rem.sourceType === 'task' ? 'task' : rem.sourceType === 'event' ? 'event' : rem.sourceType === 'revision' ? 'revision' : 'reminder'),
        entityId: rem.id,
        occurrenceKey: occKey,
        offsetMinutes: offsetMin,
        revision: rev,
        status,
        scheduledAtUtcMs: finalScheduledMs,
        intendedAtUtcMs: candidate?.intendedAtUtcMs || effectiveScheduledMs,
        localDate: trigParts.localDate,
        localTime: trigParts.localTime,
        snoozedUntilUtcMs,
        preciseTiming,
        isRecurring: rem.recurrence !== 'once',
        recurrenceSpec:
          rem.recurrence !== 'once'
            ? (buildCompactRecurrenceSpec(rem, offsetMin) as unknown as Record<string, unknown>)
            : null,
        priority: rem.priority || 'normal',
        channelId: getChannelForModule(targetMod),
        publicTitle: publicCopy.publicTitle,
        publicBody: publicCopy.publicBody,
        deepLinkRoute: buildDeepLinkRoute(targetMod, rem.sourceType || 'reminder', rem.sourceId || rem.id),
        canMarkDone,
        soundEnabled: notifCfg.sound !== false && settings.soundEnabled,
        quietExempt: Boolean(rem.priority === 'urgent' && settings.quietHoursUrgentBypass),
        updatedAt: ts,
      });
    }
  }

  // 1B. Direct Scheduled Tasks (when timed & not already represented by an active linked reminder)
  if (settings.modules.tasks) {
    const taskRows = db
      .prepare(
        `SELECT * FROM tasks
         WHERE deleted_at IS NULL AND (paused IS NULL OR paused = 0) AND (all_day IS NULL OR all_day = 0)
           AND due_time IS NOT NULL AND due_time != ''
           AND (completed = 0 OR (recurrence IS NOT NULL AND recurrence != 'once'))`
      )
      .all() as Array<Record<string, unknown>>;

    for (const t of taskRows) {
      const tid = String(t.id);
      if (reminderLinkedTaskIds.has(tid) || isVaultEntityId(db, tid)) continue;
      const dueTime = String(t.due_time || '');
      const baseDate = t.due_date ? String(t.due_date) : t.start_date ? String(t.start_date) : '';
      if (!isValidHHMMFormat(dueTime) || !isValidDateFormat(baseDate)) continue;

      const recMode = (t.recurrence ? String(t.recurrence) : 'once') as ReminderItem['recurrence'];
      let recCfg: ReminderItem['recurrenceConfig'] = undefined;
      if (t.recurrence_config_json) {
        try {
          recCfg = JSON.parse(String(t.recurrence_config_json));
        } catch {
          recCfg = undefined;
        }
      }

      const excludedKeys = new Set<string>();
      const overridesByKey = new Map<
        string,
        { effectiveDate: string; effectiveTime: string; skip?: boolean; snoozedUntilUtcMs?: number | null }
      >();
      const taskOccs = db.prepare('SELECT * FROM task_occurrences WHERE task_id = ?').all(tid) as Array<Record<string, unknown>>;
      for (const o of taskOccs) {
        const occKey = String(o.occurrence_key);
        const st = String(o.status || 'scheduled');
        if (st === 'completed' || st === 'skipped' || st === 'cancelled' || st === 'dismissed') {
          excludedKeys.add(occKey);
          continue;
        }
        const snoozeMs = o.snoozed_until ? Date.parse(String(o.snoozed_until)) : NaN;
        overridesByKey.set(occKey, {
          effectiveDate: String(o.effective_date || o.scheduled_date),
          effectiveTime: String(o.effective_time || o.scheduled_time),
          snoozedUntilUtcMs: Number.isFinite(snoozeMs) ? snoozeMs : null,
        });
      }

      const virtualRem: Partial<ReminderItem> = {
        id: tid,
        title: String(t.title || 'Task'),
        date: baseDate,
        time: dueTime,
        recurrence: recMode,
        recurrenceConfig: recCfg,
        repeatEndType: (t.repeat_end_type ? String(t.repeat_end_type) : 'never') as ReminderItem['repeatEndType'],
        repeatEndDate: t.repeat_end_date ? String(t.repeat_end_date) : null,
        repeatEndCount: t.repeat_end_count !== null && t.repeat_end_count !== undefined ? Number(t.repeat_end_count) : null,
      };

      const candidate = computeNextReminderTriggerCandidate({
        reminder: virtualRem,
        offsetMinutes: 0,
        minUtcMs: minScanUtcMs,
        excludedKeys,
        overridesByKey,
      });
      if (!candidate || candidate.scheduledAtUtcMs < nowMs - 1_000) continue;

      const stableId = buildStableNotificationId({
        profileKey,
        sourceType: 'task',
        entityId: tid,
        offsetMinutes: 0,
      });
      const rev = computeContentRevisionHash([
        String(t.updated_at || t.created_at || ''),
        String(t.title || ''),
        baseDate,
        dueTime,
        recMode,
        String(t.recurrence_config_json || ''),
        settings.hideSensitivePreviews,
      ]);

      const prevRow = existingById.get(stableId);
      if (
        prevRow &&
        Number(prevRow.revision) === rev &&
        prevRow.delivered_occurrence_key &&
        String(prevRow.delivered_occurrence_key) === candidate.occurrenceKey
      ) {
        if (recMode === 'once') continue;
        excludedKeys.add(candidate.occurrenceKey);
        const nextCand = computeNextReminderTriggerCandidate({
          reminder: virtualRem,
          offsetMinutes: 0,
          minUtcMs: minScanUtcMs,
          excludedKeys,
          overridesByKey,
        });
        if (!nextCand || nextCand.scheduledAtUtcMs < nowMs - 1_000) continue;
        Object.assign(candidate, nextCand);
      }

      let finalScheduledMs = candidate.scheduledAtUtcMs;
      let status: ScheduledAlertDescriptor['status'] = 'scheduled';
      let snoozedUntilUtcMs: number | null = null;
      if (
        prevRow &&
        Number(prevRow.revision) === rev &&
        prevRow.snoozed_until_utc_ms &&
        Number(prevRow.snoozed_until_utc_ms) > nowMs &&
        prevRow.status === 'snoozed'
      ) {
        snoozedUntilUtcMs = Number(prevRow.snoozed_until_utc_ms);
        finalScheduledMs = Math.max(finalScheduledMs, snoozedUntilUtcMs);
        status = 'snoozed';
      }

      const trigParts = utcMsToLocalDateAndTime(finalScheduledMs);
      const priority = (['low', 'normal', 'high', 'urgent'].includes(String(t.priority || ''))
        ? String(t.priority)
        : String(t.priority || '') === 'medium'
        ? 'normal'
        : 'normal') as ScheduledAlertDescriptor['priority'];
      const publicCopy = buildPublicNotificationCopy({
        module: 'tasks',
        rawTitle: String(t.title || 'Task Due'),
        rawSubtitle: `Due ${trigParts.localDate} at ${trigParts.localTime}`,
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });

      desired.set(stableId, {
        id: stableId,
        alarmRequestCode: deriveAlarmRequestCode(stableId),
        profileKey,
        module: 'tasks',
        sourceType: 'task',
        entityId: tid,
        occurrenceKey: candidate.occurrenceKey,
        offsetMinutes: 0,
        revision: rev,
        status,
        scheduledAtUtcMs: finalScheduledMs,
        intendedAtUtcMs: candidate.intendedAtUtcMs,
        localDate: trigParts.localDate,
        localTime: trigParts.localTime,
        snoozedUntilUtcMs,
        preciseTiming: Boolean(settings.preferExactTiming),
        isRecurring: recMode !== 'once',
        recurrenceSpec:
          recMode !== 'once'
            ? (buildCompactRecurrenceSpec(virtualRem, 0) as unknown as Record<string, unknown>)
            : null,
        priority,
        channelId: getChannelForModule('tasks'),
        publicTitle: publicCopy.publicTitle,
        publicBody: publicCopy.publicBody,
        deepLinkRoute: buildDeepLinkRoute('tasks', 'task', tid),
        canMarkDone: true,
        soundEnabled: settings.soundEnabled,
        quietExempt: Boolean(priority === 'urgent' && settings.quietHoursUrgentBypass),
        updatedAt: ts,
      });
    }
  }

  // 1C. Direct Scheduled Calendar Events (when timed & not already represented by an active linked reminder)
  if (settings.modules.calendar) {
    const evRows = db
      .prepare(
        `SELECT * FROM calendar_events
         WHERE deleted_at IS NULL AND (all_day IS NULL OR all_day = 0)
           AND date IS NOT NULL AND date != '' AND start_time IS NOT NULL AND start_time != ''`
      )
      .all() as Array<Record<string, unknown>>;

    for (const ev of evRows) {
      const eid = String(ev.id);
      if (reminderLinkedEventIds.has(eid) || isVaultEntityId(db, eid)) continue;
      const evDate = String(ev.date || '');
      const evTime = String(ev.start_time || '');
      if (!isValidDateFormat(evDate) || !isValidHHMMFormat(evTime)) continue;

      const recMode = (ev.recurrence ? String(ev.recurrence) : 'once') as ReminderItem['recurrence'];
      let recCfg: ReminderItem['recurrenceConfig'] = undefined;
      if (ev.recurrence_config_json) {
        try {
          recCfg = JSON.parse(String(ev.recurrence_config_json));
        } catch {
          recCfg = undefined;
        }
      }

      const excludedKeys = new Set<string>();
      const overridesByKey = new Map<
        string,
        { effectiveDate: string; effectiveTime: string; skip?: boolean; snoozedUntilUtcMs?: number | null }
      >();
      const evOccs = db.prepare('SELECT * FROM event_occurrences WHERE event_id = ?').all(eid) as Array<Record<string, unknown>>;
      for (const o of evOccs) {
        const occKey = String(o.occurrence_key);
        const st = String(o.status || 'scheduled');
        if (st === 'cancelled' || st === 'skipped') {
          excludedKeys.add(occKey);
          continue;
        }
        overridesByKey.set(occKey, {
          effectiveDate: String(o.effective_date || o.scheduled_date),
          effectiveTime: String(o.effective_start_time || evTime),
        });
      }

      const virtualRem: Partial<ReminderItem> = {
        id: eid,
        title: String(ev.name || 'Calendar Event'),
        date: evDate,
        time: evTime,
        recurrence: recMode,
        recurrenceConfig: recCfg,
        repeatEndType: (ev.repeat_end_type ? String(ev.repeat_end_type) : 'never') as ReminderItem['repeatEndType'],
        repeatEndDate: ev.repeat_end_date ? String(ev.repeat_end_date) : null,
        repeatEndCount: ev.repeat_end_count !== null && ev.repeat_end_count !== undefined ? Number(ev.repeat_end_count) : null,
      };

      const candidate = computeNextReminderTriggerCandidate({
        reminder: virtualRem,
        offsetMinutes: 0,
        minUtcMs: minScanUtcMs,
        excludedKeys,
        overridesByKey,
      });
      if (!candidate || candidate.scheduledAtUtcMs < nowMs - 1_000) continue;

      const stableId = buildStableNotificationId({
        profileKey,
        sourceType: 'event',
        entityId: eid,
        offsetMinutes: 0,
      });
      const rev = computeContentRevisionHash([
        String(ev.updated_at || ev.created_at || ''),
        String(ev.name || ''),
        evDate,
        evTime,
        recMode,
        String(ev.recurrence_config_json || ''),
        settings.hideSensitivePreviews,
      ]);

      const prevRow = existingById.get(stableId);
      if (
        prevRow &&
        Number(prevRow.revision) === rev &&
        prevRow.delivered_occurrence_key &&
        String(prevRow.delivered_occurrence_key) === candidate.occurrenceKey
      ) {
        if (recMode === 'once') continue;
        excludedKeys.add(candidate.occurrenceKey);
        const nextCand = computeNextReminderTriggerCandidate({
          reminder: virtualRem,
          offsetMinutes: 0,
          minUtcMs: minScanUtcMs,
          excludedKeys,
          overridesByKey,
        });
        if (!nextCand || nextCand.scheduledAtUtcMs < nowMs - 1_000) continue;
        Object.assign(candidate, nextCand);
      }

      let finalScheduledMs = candidate.scheduledAtUtcMs;
      let status: ScheduledAlertDescriptor['status'] = 'scheduled';
      let snoozedUntilUtcMs: number | null = null;
      if (
        prevRow &&
        Number(prevRow.revision) === rev &&
        prevRow.snoozed_until_utc_ms &&
        Number(prevRow.snoozed_until_utc_ms) > nowMs &&
        prevRow.status === 'snoozed'
      ) {
        snoozedUntilUtcMs = Number(prevRow.snoozed_until_utc_ms);
        finalScheduledMs = Math.max(finalScheduledMs, snoozedUntilUtcMs);
        status = 'snoozed';
      }

      const trigParts = utcMsToLocalDateAndTime(finalScheduledMs);
      const publicCopy = buildPublicNotificationCopy({
        module: 'calendar',
        rawTitle: String(ev.name || 'Calendar Event'),
        rawSubtitle: `${trigParts.localDate} at ${trigParts.localTime}${ev.location ? ` · ${String(ev.location)}` : ''}`,
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });

      desired.set(stableId, {
        id: stableId,
        alarmRequestCode: deriveAlarmRequestCode(stableId),
        profileKey,
        module: 'calendar',
        sourceType: 'event',
        entityId: eid,
        occurrenceKey: candidate.occurrenceKey,
        offsetMinutes: 0,
        revision: rev,
        status,
        scheduledAtUtcMs: finalScheduledMs,
        intendedAtUtcMs: candidate.intendedAtUtcMs,
        localDate: trigParts.localDate,
        localTime: trigParts.localTime,
        snoozedUntilUtcMs,
        preciseTiming: Boolean(settings.preferExactTiming),
        isRecurring: recMode !== 'once',
        recurrenceSpec:
          recMode !== 'once'
            ? (buildCompactRecurrenceSpec(virtualRem, 0) as unknown as Record<string, unknown>)
            : null,
        priority: 'normal',
        channelId: getChannelForModule('calendar'),
        publicTitle: publicCopy.publicTitle,
        publicBody: publicCopy.publicBody,
        deepLinkRoute: buildDeepLinkRoute('calendar', 'event', eid),
        canMarkDone: false,
        soundEnabled: settings.soundEnabled,
        quietExempt: false,
        updatedAt: ts,
      });
    }
  }

  // 2. Habits module (Strictly opt-in: reminder_enabled = 1 AND valid reminder_time)
  if (settings.modules.habits) {
    const habitRows = db
      .prepare(
        `SELECT * FROM habits
         WHERE deleted_at IS NULL AND archived = 0 AND (paused IS NULL OR paused = 0)
           AND reminder_enabled = 1 AND reminder_time IS NOT NULL AND reminder_time != ''`
      )
      .all() as Array<Record<string, unknown>>;

    const compRows = db.prepare('SELECT habit_id, date FROM habit_completions').all() as Array<{
      habit_id: string;
      date: string;
    }>;
    const compMap = new Map<string, Set<string>>();
    for (const c of compRows) {
      if (!compMap.has(c.habit_id)) compMap.set(c.habit_id, new Set());
      compMap.get(c.habit_id)!.add(c.date);
    }

    const todayStr = todayLocalDate(new Date(nowMs));
    for (const h of habitRows) {
      const hid = String(h.id);
      const rTime = String(h.reminder_time || '');
      if (!isValidHHMMFormat(rTime)) continue;
      let weekdays: number[] = [0, 1, 2, 3, 4, 5, 6];
      if (h.recurrence_days_json) {
        try {
          const arr = JSON.parse(String(h.recurrence_days_json));
          if (Array.isArray(arr) && arr.length > 0) weekdays = arr.map(Number);
        } catch {
          // keep daily
        }
      }
      const startDate = h.start_date && isValidDateFormat(String(h.start_date)) ? String(h.start_date) : null;
      const endDate = h.end_date && isValidDateFormat(String(h.end_date)) ? String(h.end_date) : null;
      const completedDates = compMap.get(hid) || new Set<string>();

      let nextCandidate: { date: string; utcMs: number } | null = null;
      for (let d = 0; d <= 31; d++) {
        const cur = addDaysLocal(todayStr, d);
        if (startDate && cur < startDate) continue;
        if (endDate && cur > endDate) break;
        if (completedDates.has(cur)) continue;
        const [yy, mm, dd] = cur.split('-').map(Number);
        const wd = new Date(yy, mm - 1, dd).getDay();
        if (!weekdays.includes(wd)) continue;
        const utcMs = localDateTimeToUtcMs(cur, rTime);
        if (utcMs >= nowMs) {
          nextCandidate = { date: cur, utcMs };
          break;
        }
      }
      if (!nextCandidate) continue;

      const stableId = buildStableNotificationId({
        profileKey,
        sourceType: 'habit',
        entityId: hid,
        offsetMinutes: 0,
      });
      const rev = computeContentRevisionHash([
        String(h.updated_at || h.created_at || ''),
        String(h.name || ''),
        rTime,
        h.recurrence_days_json ? String(h.recurrence_days_json) : '',
        nextCandidate.date,
        settings.hideSensitivePreviews,
      ]);
      const publicCopy = buildPublicNotificationCopy({
        module: 'habits',
        rawTitle: `Habit: ${String(h.name)}`,
        rawSubtitle: `Daily check-in at ${rTime}`,
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });
      const recSpec = {
        mode: weekdays.length === 7 ? 'daily' : 'selected_weekdays',
        startDate: startDate || todayStr,
        time: rTime,
        weekdays,
        repeatEndType: endDate ? 'on_date' : 'never',
        repeatEndDate: endDate,
        offsetMinutes: 0,
      };

      desired.set(stableId, {
        id: stableId,
        alarmRequestCode: deriveAlarmRequestCode(stableId),
        profileKey,
        module: 'habits',
        sourceType: 'habit',
        entityId: hid,
        occurrenceKey: `${nextCandidate.date}T${rTime}`,
        offsetMinutes: 0,
        revision: rev,
        status: 'scheduled',
        scheduledAtUtcMs: nextCandidate.utcMs,
        intendedAtUtcMs: nextCandidate.utcMs,
        localDate: nextCandidate.date,
        localTime: rTime,
        snoozedUntilUtcMs: null,
        preciseTiming: Boolean(h.precise_timing || settings.preferExactTiming),
        isRecurring: true,
        recurrenceSpec: recSpec,
        priority: 'normal',
        channelId: getChannelForModule('habits'),
        publicTitle: publicCopy.publicTitle,
        publicBody: publicCopy.publicBody,
        deepLinkRoute: buildDeepLinkRoute('habits', 'habit', hid),
        canMarkDone: true,
        soundEnabled: settings.soundEnabled,
        quietExempt: false,
        updatedAt: ts,
      });
    }
  }

  // 3. Revision & Review plans (Strictly opt-in: reminder_enabled = 1 AND valid reminder_time)
  if (settings.modules.revisions) {
    const revRows = db
      .prepare(
        `SELECT * FROM revision_plans
         WHERE deleted_at IS NULL AND reminder_enabled = 1 AND reminder_time IS NOT NULL AND reminder_time != ''`
      )
      .all() as Array<Record<string, unknown>>;

    for (const rp of revRows) {
      const planId = String(rp.id);
      const rTime = String(rp.reminder_time || '09:00');
      if (!isValidHHMMFormat(rTime)) continue;
      const advMin = Math.max(0, Math.round(Number(rp.advance_minutes || 0)));
      let occurrences: Array<{ index: number; scheduledDate: string | null; completed: boolean }> = [];
      try {
        occurrences = JSON.parse(String(rp.occurrences_json || '[]'));
      } catch {
        occurrences = [];
      }

      let bestOcc: { index: number; date: string; intendedMs: number; schedMs: number; localDate: string; localTime: string } | null = null;
      for (const occ of occurrences) {
        if (occ.completed || !occ.scheduledDate || !isValidDateFormat(occ.scheduledDate)) continue;
        const intendedMs = localDateTimeToUtcMs(occ.scheduledDate, rTime);
        const shifted = advMin > 0 ? shiftLocalDateTime(occ.scheduledDate, rTime, -advMin) : { localDate: occ.scheduledDate, localTime: rTime };
        const schedMs = localDateTimeToUtcMs(shifted.localDate, shifted.localTime);
        if (schedMs < nowMs) continue;
        if (!bestOcc || schedMs < bestOcc.schedMs) {
          bestOcc = { index: occ.index, date: occ.scheduledDate, intendedMs, schedMs, localDate: shifted.localDate, localTime: shifted.localTime };
        }
      }
      if (!bestOcc) continue;

      const stableId = buildStableNotificationId({
        profileKey,
        sourceType: 'revision',
        entityId: planId,
        offsetMinutes: advMin,
      });
      const revHash = computeContentRevisionHash([
        planId,
        rp.topic_name ? String(rp.topic_name) : '',
        rTime,
        advMin,
        bestOcc.index,
        bestOcc.date,
        settings.hideSensitivePreviews,
      ]);
      const publicCopy = buildPublicNotificationCopy({
        module: 'revisions',
        rawTitle: `Revise: ${String(rp.topic_name || 'Topic')}`,
        rawSubtitle: `${String(rp.subject_name || 'Revision')} · Review #${bestOcc.index + 1}`,
        offsetMinutes: advMin,
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });

      desired.set(stableId, {
        id: stableId,
        alarmRequestCode: deriveAlarmRequestCode(stableId),
        profileKey,
        module: 'revisions',
        sourceType: 'revision',
        entityId: planId,
        occurrenceKey: `rev:${bestOcc.index}:${bestOcc.date}T${rTime}`,
        offsetMinutes: advMin,
        revision: revHash,
        status: 'scheduled',
        scheduledAtUtcMs: bestOcc.schedMs,
        intendedAtUtcMs: bestOcc.intendedMs,
        localDate: bestOcc.localDate,
        localTime: bestOcc.localTime,
        snoozedUntilUtcMs: null,
        preciseTiming: Boolean(rp.precise_timing || settings.preferExactTiming),
        isRecurring: false,
        recurrenceSpec: null,
        priority: 'normal',
        channelId: getChannelForModule('revisions'),
        publicTitle: publicCopy.publicTitle,
        publicBody: publicCopy.publicBody,
        deepLinkRoute: buildDeepLinkRoute('revisions', 'revision', planId),
        canMarkDone: true,
        soundEnabled: settings.soundEnabled,
        quietExempt: false,
        updatedAt: ts,
      });
    }
  }

  // 4. Project Milestones (Strictly opt-in: milestone.reminderEnabled === true && !completed && dueDate)
  if (settings.modules.milestones) {
    const projectRows = db
      .prepare("SELECT id, title, status, milestones_json, updated_at, created_at FROM projects WHERE deleted_at IS NULL AND status NOT IN ('Completed', 'Dropped')")
      .all() as Array<Record<string, unknown>>;

    for (const p of projectRows) {
      const projectId = String(p.id);
      const projectTitle = String(p.title || 'Project');
      let milestones: ProjectMilestone[] = [];
      try {
        milestones = JSON.parse(String(p.milestones_json || '[]')) as ProjectMilestone[];
      } catch {
        milestones = [];
      }
      if (!Array.isArray(milestones)) continue;

      for (const ms of milestones) {
        if (!ms || !ms.reminderEnabled || ms.completed || ms.status === 'completed') continue;
        if (!ms.dueDate || !isValidDateFormat(ms.dueDate)) continue;
        const mTime = ms.reminderTime && isValidHHMMFormat(ms.reminderTime) ? ms.reminderTime : '09:00';
        const advMin = Math.max(0, Math.round(Number(ms.advanceMinutes || 0)));
        const intendedMs = localDateTimeToUtcMs(ms.dueDate, mTime);
        const shifted = advMin > 0 ? shiftLocalDateTime(ms.dueDate, mTime, -advMin) : { localDate: ms.dueDate, localTime: mTime };
        const schedMs = localDateTimeToUtcMs(shifted.localDate, shifted.localTime);
        if (schedMs < nowMs) continue;

        const compositeId = `${projectId}::${ms.id}`;
        const stableId = buildStableNotificationId({
          profileKey,
          sourceType: 'milestone',
          entityId: compositeId,
          offsetMinutes: advMin,
        });
        const revHash = computeContentRevisionHash([
          projectId,
          ms.id,
          ms.title,
          ms.dueDate,
          mTime,
          advMin,
          settings.hideSensitivePreviews,
        ]);
        const publicCopy = buildPublicNotificationCopy({
          module: 'milestones',
          rawTitle: `Milestone: ${ms.title}`,
          rawSubtitle: `${projectTitle} · Due ${ms.dueDate}`,
          offsetMinutes: advMin,
          hideSensitivePreviews: settings.hideSensitivePreviews,
        });

        desired.set(stableId, {
          id: stableId,
          alarmRequestCode: deriveAlarmRequestCode(stableId),
          profileKey,
          module: 'milestones',
          sourceType: 'milestone',
          entityId: compositeId,
          occurrenceKey: `${ms.dueDate}T${mTime}`,
          offsetMinutes: advMin,
          revision: revHash,
          status: 'scheduled',
          scheduledAtUtcMs: schedMs,
          intendedAtUtcMs: intendedMs,
          localDate: shifted.localDate,
          localTime: shifted.localTime,
          snoozedUntilUtcMs: null,
          preciseTiming: Boolean(ms.preciseTiming || settings.preferExactTiming),
          isRecurring: false,
          recurrenceSpec: null,
          priority: 'high',
          channelId: getChannelForModule('milestones'),
          publicTitle: publicCopy.publicTitle,
          publicBody: publicCopy.publicBody,
          deepLinkRoute: buildDeepLinkRoute('milestones', 'milestone', projectId),
          canMarkDone: true,
          soundEnabled: settings.soundEnabled,
          quietExempt: false,
          updatedAt: ts,
        });
      }
    }
  }

  // 5. Current Activity Countdown Timer (Strictly ONLY running countdowns; stopwatches & paused NEVER schedule!)
  if (settings.modules.timers) {
    const sess = db
      .prepare(
        `SELECT id, title, timer_mode, target_duration_sec, deadline_at, status, alert_enabled
         FROM active_sessions
         WHERE timer_mode = 'countdown' AND status = 'running' AND deadline_at IS NOT NULL AND (alert_enabled IS NULL OR alert_enabled = 1)
         LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    if (sess) {
      const deadlineMs = Date.parse(String(sess.deadline_at));
      if (Number.isFinite(deadlineMs) && deadlineMs >= nowMs - 5_000) {
        const sid = String(sess.id);
        const stableId = buildStableNotificationId({
          profileKey,
          sourceType: 'timer',
          entityId: sid,
          offsetMinutes: 0,
        });
        const localParts = utcMsToLocalDateAndTime(deadlineMs);
        const publicCopy = buildPublicNotificationCopy({
          module: 'timers',
          rawTitle: String(sess.title || 'Countdown Timer'),
          rawSubtitle: `Countdown finished (${Math.round(Number(sess.target_duration_sec || 0) / 60)}m)`,
          hideSensitivePreviews: settings.hideSensitivePreviews,
        });
        const revHash = computeContentRevisionHash([sid, sess.deadline_at ? String(sess.deadline_at) : '', sess.title ? String(sess.title) : '', settings.hideSensitivePreviews]);

        desired.set(stableId, {
          id: stableId,
          alarmRequestCode: deriveAlarmRequestCode(stableId),
          profileKey,
          module: 'timers',
          sourceType: 'timer',
          entityId: sid,
          occurrenceKey: String(sess.deadline_at),
          offsetMinutes: 0,
          revision: revHash,
          status: 'scheduled',
          scheduledAtUtcMs: deadlineMs,
          intendedAtUtcMs: deadlineMs,
          localDate: localParts.localDate,
          localTime: localParts.localTime,
          snoozedUntilUtcMs: null,
          preciseTiming: true, // Timers always qualify for exact timing where OS permits
          isRecurring: false,
          recurrenceSpec: null,
          priority: 'urgent',
          channelId: getChannelForModule('timers'),
          publicTitle: publicCopy.publicTitle,
          publicBody: publicCopy.publicBody,
          deepLinkRoute: 'home:timer',
          canMarkDone: false,
          soundEnabled: settings.soundEnabled,
          quietExempt: true,
          updatedAt: ts,
        });
      }
    }
  }

  // Persist atomically into SQLite `notification_schedules`
  db.exec('BEGIN IMMEDIATE;');
  try {
    const activeIds = new Set(desired.keys());
    const upsertStmt = db.prepare(`
      INSERT INTO notification_schedules (
        id, alarm_request_code, profile_key, module, source_type, entity_id, occurrence_key, offset_minutes,
        revision, status, scheduled_at_utc_ms, intended_at_utc_ms, local_date, local_time,
        snoozed_until_utc_ms, precise_timing, is_recurring, recurrence_json, priority, channel_id,
        public_title, public_body, deep_link_route, can_mark_done, sound_enabled, quiet_exempt,
        delivered_occurrence_key, delivered_at, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        alarm_request_code = excluded.alarm_request_code,
        module = excluded.module,
        source_type = excluded.source_type,
        entity_id = excluded.entity_id,
        occurrence_key = excluded.occurrence_key,
        offset_minutes = excluded.offset_minutes,
        revision = excluded.revision,
        status = excluded.status,
        scheduled_at_utc_ms = excluded.scheduled_at_utc_ms,
        intended_at_utc_ms = excluded.intended_at_utc_ms,
        local_date = excluded.local_date,
        local_time = excluded.local_time,
        snoozed_until_utc_ms = excluded.snoozed_until_utc_ms,
        precise_timing = excluded.precise_timing,
        is_recurring = excluded.is_recurring,
        recurrence_json = excluded.recurrence_json,
        priority = excluded.priority,
        channel_id = excluded.channel_id,
        public_title = excluded.public_title,
        public_body = excluded.public_body,
        deep_link_route = excluded.deep_link_route,
        can_mark_done = excluded.can_mark_done,
        sound_enabled = excluded.sound_enabled,
        quiet_exempt = excluded.quiet_exempt,
        updated_at = excluded.updated_at
    `);

    for (const d of desired.values()) {
      upsertStmt.run(
        d.id,
        d.alarmRequestCode,
        d.profileKey,
        d.module,
        d.sourceType,
        d.entityId,
        d.occurrenceKey,
        d.offsetMinutes,
        d.revision,
        d.status,
        d.scheduledAtUtcMs,
        d.intendedAtUtcMs,
        d.localDate,
        d.localTime,
        d.snoozedUntilUtcMs,
        d.preciseTiming ? 1 : 0,
        d.isRecurring ? 1 : 0,
        d.recurrenceSpec ? JSON.stringify(d.recurrenceSpec) : null,
        d.priority,
        d.channelId,
        d.publicTitle,
        d.publicBody,
        d.deepLinkRoute,
        d.canMarkDone ? 1 : 0,
        d.soundEnabled ? 1 : 0,
        d.quietExempt ? 1 : 0,
        ts,
        ts
      );
    }

    for (const existing of existingRows) {
      const id = String(existing.id);
      if (!activeIds.has(id) && existing.status !== 'cancelled') {
        db.prepare(
          "UPDATE notification_schedules SET status = 'cancelled', snoozed_until_utc_ms = NULL, updated_at = ? WHERE id = ?"
        ).run(ts, id);
      }
    }

    const activeTestId =
      meta.testScheduleId && activeIds.has(meta.testScheduleId) ? meta.testScheduleId : null;

    db.prepare(
      `INSERT INTO notification_scheduler_meta (id, last_reconciled_at, test_schedule_id, schedule_epoch)
       VALUES ('default', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_reconciled_at = excluded.last_reconciled_at,
         test_schedule_id = excluded.test_schedule_id,
         schedule_epoch = excluded.schedule_epoch`
    ).run(ts, activeTestId, nextEpoch);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const orderedSchedules = Array.from(desired.values()).sort((a, b) => a.scheduledAtUtcMs - b.scheduledAtUtcMs);
  const payload = buildPublicCachePayload(settings, nextEpoch, orderedSchedules, ts);
  writePublicScheduleCache(rootDir, payload);
  if (rootDir) {
    for (const hook of reconcileHooks) hook(payload, rootDir);
  }
  return payload;
}

export function scheduleTestOfflineNotification(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  delaySeconds = 120,
  options?: { nowMs?: number; rootDir?: string }
): { scheduled: ScheduledAlertDescriptor; payload: PublicScheduleCachePayload } {
  const { db, rootDir } = getDbAndRoot(storeOrDb, options?.rootDir);
  const settings = getOfflineNotificationSettingsFromDb(db);
  if (!settings.masterEnabled) {
    throw new Error('NOTIFICATIONS_DISABLED: Enable master notifications before scheduling a test alert.');
  }
  const nowMs = options?.nowMs ?? Date.now();
  const safeDelay = Math.max(5, Math.min(3600, Math.round(delaySeconds)));
  const fireAtMs = nowMs + safeDelay * 1000;
  const local = utcMsToLocalDateAndTime(fireAtMs);
  const stableId = buildStableNotificationId({
    profileKey: 'default',
    sourceType: 'test',
    entityId: 'offline-test',
    offsetMinutes: 0,
  });
  const ts = nowIso();
  const copy = buildPublicNotificationCopy({
    module: 'test',
    rawTitle: 'Procurator Test Notification',
    rawSubtitle: `Scheduled for ${local.localTime} (${safeDelay}s test)`,
    hideSensitivePreviews: settings.hideSensitivePreviews,
  });

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`
      INSERT INTO notification_schedules (
        id, alarm_request_code, profile_key, module, source_type, entity_id, occurrence_key, offset_minutes,
        revision, status, scheduled_at_utc_ms, intended_at_utc_ms, local_date, local_time,
        snoozed_until_utc_ms, precise_timing, is_recurring, recurrence_json, priority, channel_id,
        public_title, public_body, deep_link_route, can_mark_done, sound_enabled, quiet_exempt,
        delivered_occurrence_key, delivered_at, last_error, created_at, updated_at
      ) VALUES (?, ?, 'default', 'test', 'test', 'offline-test', ?, 0, ?, 'scheduled', ?, ?, ?, ?, NULL, 1, 0, NULL, 'high', 'procurator_reminders', ?, ?, 'settings:notifications', 0, ?, 1, NULL, NULL, NULL, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = 'scheduled',
        revision = notification_schedules.revision + 1,
        occurrence_key = excluded.occurrence_key,
        scheduled_at_utc_ms = excluded.scheduled_at_utc_ms,
        intended_at_utc_ms = excluded.intended_at_utc_ms,
        local_date = excluded.local_date,
        local_time = excluded.local_time,
        public_title = excluded.public_title,
        public_body = excluded.public_body,
        sound_enabled = excluded.sound_enabled,
        delivered_occurrence_key = NULL,
        delivered_at = NULL,
        updated_at = excluded.updated_at
    `).run(
      stableId,
      deriveAlarmRequestCode(stableId),
      `${local.localDate}T${local.localTime}`,
      nowMs % 1_000_000 || 1,
      fireAtMs,
      fireAtMs,
      local.localDate,
      local.localTime,
      copy.publicTitle,
      copy.publicBody,
      settings.soundEnabled ? 1 : 0,
      ts,
      ts
    );

    db.prepare(
      `INSERT INTO notification_scheduler_meta (id, test_schedule_id, schedule_epoch)
       VALUES ('default', ?, 1)
       ON CONFLICT(id) DO UPDATE SET test_schedule_id = excluded.test_schedule_id`
    ).run(stableId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const payload = reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });
  const scheduled = payload.schedules.find((s) => s.id === stableId) || mapScheduleRow(db.prepare('SELECT * FROM notification_schedules WHERE id = ?').get(stableId) as Record<string, unknown>);
  return { scheduled, payload };
}

export function cancelTestOfflineNotification(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  options?: { nowMs?: number; rootDir?: string }
): PublicScheduleCachePayload {
  const { db, rootDir } = getDbAndRoot(storeOrDb, options?.rootDir);
  const stableId = buildStableNotificationId({
    profileKey: 'default',
    sourceType: 'test',
    entityId: 'offline-test',
    offsetMinutes: 0,
  });
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare("UPDATE notification_schedules SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
      nowIso(),
      stableId
    );
    db.prepare("UPDATE notification_scheduler_meta SET test_schedule_id = NULL WHERE id = 'default'").run();
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return reconcileOfflineNotificationSchedules(storeOrDb, {
    nowMs: options?.nowMs ?? Date.now(),
    rootDir: rootDir || undefined,
  });
}

export function getNotificationSchedulerStatus(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  timeFormat: '12h' | '24h' = '12h',
  nowMs: number = Date.now()
): NotificationSchedulerStatus {
  const { db } = getDbAndRoot(storeOrDb);
  const settings = getOfflineNotificationSettingsFromDb(db);
  const meta = getSchedulerMeta(db);

  const rows = db
    .prepare(
      `SELECT * FROM notification_schedules
       WHERE status IN ('scheduled', 'snoozed') AND scheduled_at_utc_ms >= ?
       ORDER BY scheduled_at_utc_ms ASC`
    )
    .all(nowMs - 5_000) as Array<Record<string, unknown>>;

  const schedules = rows.map(mapScheduleRow);
  const next = schedules[0] || null;
  const testItem = schedules.find((s) => s.module === 'test') || null;
  const todayStr = todayLocalDate(new Date(nowMs));

  return {
    masterEnabled: settings.masterEnabled,
    modules: settings.modules,
    hideSensitivePreviews: settings.hideSensitivePreviews,
    preferExactTiming: settings.preferExactTiming,
    activeCount: schedules.length,
    nextScheduledAtUtcMs: next ? next.scheduledAtUtcMs : null,
    nextScheduledTitle: next ? next.publicTitle : null,
    nextScheduledLocalLabel: next
      ? formatNextOccurrenceLabel(next.localDate, next.localTime, todayStr, timeFormat)
      : null,
    hasActiveTest: Boolean(testItem),
    testScheduledAtUtcMs: testItem ? testItem.scheduledAtUtcMs : null,
    scheduleEpoch: meta.scheduleEpoch,
    lastReconciledAt: meta.lastReconciledAt,
    schedules,
  };
}

/**
 * Handles notification actions (Snooze 10m, Dismiss, Mark Done) cleanly and authoritatively.
 * Rejects `mark_done` on ordinary unlinked reminders (`400 REMINDER_NOT_TASK_LINKED`) and
 * guarantees dismissal NEVER completes any task.
 */
export function executeScheduledNotificationAction(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  params: {
    scheduleId: string;
    action: 'snooze_10' | 'mark_done' | 'dismiss';
    occurrenceKey?: string;
    snoozeMinutes?: number;
    nowMs?: number;
    rootDir?: string;
    isAuthenticated?: boolean;
  }
): {
  ok: boolean;
  statusCode: number;
  error?: string;
  message?: string;
  payload?: PublicScheduleCachePayload;
  snoozedUntil?: string;
} {
  const { db, rootDir } = getDbAndRoot(storeOrDb, params.rootDir);
  const nowMs = params.nowMs ?? Date.now();
  const row = db.prepare('SELECT * FROM notification_schedules WHERE id = ?').get(params.scheduleId) as
    | Record<string, unknown>
    | undefined;

  if (!row) {
    return { ok: false, statusCode: 404, error: 'NOT_FOUND', message: 'Scheduled alert not found.' };
  }

  const sched = mapScheduleRow(row);
  const occKey = params.occurrenceKey || sched.occurrenceKey;
  const ts = nowIso();

  if (params.action === 'snooze_10') {
    const mins = Math.max(1, Math.min(240, Math.round(params.snoozeMinutes || 10)));
    const snoozeUtcMs = nowMs + mins * 60_000;
    const snoozeIso = new Date(snoozeUtcMs).toISOString();
    const localParts = utcMsToLocalDateAndTime(snoozeUtcMs);

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE notification_schedules
         SET status = 'snoozed', snoozed_until_utc_ms = ?, scheduled_at_utc_ms = ?,
             local_date = ?, local_time = ?, updated_at = ?
         WHERE id = ?`
      ).run(snoozeUtcMs, snoozeUtcMs, localParts.localDate, localParts.localTime, ts, sched.id);

      if (sched.sourceType === 'reminder' || sched.sourceType === 'task' || sched.sourceType === 'event') {
        const remRow = db.prepare('SELECT id, recurrence, date, time FROM reminders WHERE id = ?').get(sched.entityId) as
          | { id: string; recurrence: string; date: string; time: string }
          | undefined;
        if (remRow) {
          if (remRow.recurrence === 'once') {
            db.prepare('UPDATE reminders SET snoozed_until = ?, updated_at = ? WHERE id = ?').run(snoozeIso, ts, remRow.id);
          }
          if (occKey && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(occKey)) {
            const [sDate, sTimePart] = occKey.split('T');
            const sTime = (sTimePart || '09:00').slice(0, 5);
            db.prepare(
              `INSERT INTO reminder_occurrences (
                 reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, snoozed_until, snoozed_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'snoozed', ?, ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
                 status = 'snoozed', snoozed_until = excluded.snoozed_until, snoozed_at = excluded.snoozed_at,
                 effective_date = excluded.effective_date, effective_time = excluded.effective_time,
                 effective_at = excluded.effective_at, updated_at = excluded.updated_at`
            ).run(
              remRow.id,
              occKey,
              sDate,
              sTime,
              `${sDate}T${sTime}:00`,
              localParts.localDate,
              localParts.localTime,
              `${localParts.localDate}T${localParts.localTime}:00`,
              snoozeIso,
              ts,
              ts
            );
          }
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const payload = reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });
    return { ok: true, statusCode: 200, payload, snoozedUntil: snoozeIso };
  }

  if (params.action === 'dismiss') {
    // Strictly dismiss notification only — NEVER complete a linked task or habit or milestone!
    db.exec('BEGIN IMMEDIATE;');
    try {
      if (sched.sourceType === 'reminder' || sched.sourceType === 'task' || sched.sourceType === 'event') {
        const remRow = db.prepare('SELECT id FROM reminders WHERE id = ?').get(sched.entityId) as { id: string } | undefined;
        if (remRow && occKey && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(occKey)) {
          const [sDate, sTimePart] = occKey.split('T');
          const sTime = (sTimePart || '09:00').slice(0, 5);
          db.prepare(
            `INSERT INTO reminder_occurrences (
               reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
               effective_date, effective_time, effective_at, status, dismissed_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'dismissed', ?, ?)
             ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
               status = 'dismissed', dismissed_at = excluded.dismissed_at, updated_at = excluded.updated_at`
          ).run(remRow.id, occKey, sDate, sTime, `${sDate}T${sTime}:00`, sDate, sTime, `${sDate}T${sTime}:00`, ts, ts);
        }
      }
      db.prepare(
        "UPDATE notification_schedules SET status = 'delivered', delivered_occurrence_key = ?, delivered_at = ?, updated_at = ? WHERE id = ?"
      ).run(occKey, ts, ts, sched.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    const payload = reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });
    return { ok: true, statusCode: 200, payload };
  }

  // Protected action: mark_done requires unlock/authentication & explicit eligibility
  if (params.isAuthenticated === false) {
    return {
      ok: false,
      statusCode: 423,
      error: 'APP_LOCKED',
      message: 'Unlock Procurator with your PIN before marking items done.',
    };
  }

  if (!sched.canMarkDone) {
    return {
      ok: false,
      statusCode: 400,
      error: 'REMINDER_NOT_TASK_LINKED',
      message: 'Ordinary reminders are notification-only and do not support completion.',
    };
  }

  if (sched.sourceType === 'habit') {
    const compDate = sched.localDate || todayLocalDate(new Date(nowMs));
    db.prepare('INSERT OR IGNORE INTO habit_completions (habit_id, date) VALUES (?, ?)').run(sched.entityId, compDate);
  } else if (sched.sourceType === 'milestone') {
    const [projectId, milestoneId] = sched.entityId.split('::');
    const proj = db.prepare('SELECT milestones_json FROM projects WHERE id = ?').get(projectId) as
      | { milestones_json: string }
      | undefined;
    if (proj?.milestones_json) {
      const list = JSON.parse(proj.milestones_json) as ProjectMilestone[];
      const next = list.map((m) =>
        m.id === milestoneId
          ? { ...m, completed: true, status: 'completed' as const, completedDate: todayLocalDate(new Date(nowMs)) }
          : m
      );
      db.prepare('UPDATE projects SET milestones_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(next),
        ts,
        projectId
      );
    }
  } else if (sched.sourceType === 'revision') {
    const rp = db.prepare('SELECT occurrences_json FROM revision_plans WHERE id = ?').get(sched.entityId) as
      | { occurrences_json: string }
      | undefined;
    const revMatch = /^rev:(\d+):/.exec(occKey);
    const idx = revMatch ? Number(revMatch[1]) : 0;
    if (rp?.occurrences_json) {
      const occs = JSON.parse(rp.occurrences_json) as Array<{ index: number; completed?: boolean; completedAt?: string | null }>;
      const next = occs.map((o) => (Number(o.index) === idx ? { ...o, completed: true, completedAt: ts } : o));
      db.prepare('UPDATE revision_plans SET occurrences_json = ? WHERE id = ?').run(JSON.stringify(next), sched.entityId);
    }
  } else {
    // Task-linked reminder or direct task reminder: complete ONLY the targeted occurrence (leave future occurrences intact)
    const remRow = db.prepare('SELECT * FROM reminders WHERE id = ?').get(sched.entityId) as Record<string, unknown> | undefined;
    if (!remRow) {
      if (sched.sourceType === 'task') {
        const directTask = db.prepare('SELECT id, recurrence, due_time FROM tasks WHERE id = ? AND deleted_at IS NULL').get(sched.entityId) as
          | { id: string; recurrence?: string; due_time?: string | null }
          | undefined;
        if (!directTask) {
          return { ok: false, statusCode: 404, error: 'NOT_FOUND', message: 'Task not found' };
        }
        const [sDate, sTimePart] = occKey.split('T');
        const sTime = (sTimePart || directTask.due_time || '09:00').slice(0, 5);
        db.exec('BEGIN IMMEDIATE;');
        try {
          if (!directTask.recurrence || directTask.recurrence === 'once') {
            db.prepare("UPDATE tasks SET completed = 1, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(
              ts,
              ts,
              directTask.id
            );
          } else {
            db.prepare(
              `INSERT INTO task_occurrences (
                 task_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, completed_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
               ON CONFLICT(task_id, occurrence_key) DO UPDATE SET
                 status = 'completed', completed_at = excluded.completed_at, updated_at = excluded.updated_at`
            ).run(directTask.id, occKey, sDate, sTime, `${sDate}T${sTime}:00`, sDate, sTime, `${sDate}T${sTime}:00`, ts, ts);
          }
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        const payload = reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });
        return { ok: true, statusCode: 200, payload };
      }
      return { ok: false, statusCode: 404, error: 'NOT_FOUND', message: 'Reminder not found' };
    }
    const rem = mapReminderRow(remRow);
    if (!rem.linkedTaskId) {
      return {
        ok: false,
        statusCode: 400,
        error: 'REMINDER_NOT_TASK_LINKED',
        message: 'Ordinary reminders are notification-only and do not support task completion.',
      };
    }
    const [sDate, sTimePart] = occKey.split('T');
    const sTime = (sTimePart || rem.time || '09:00').slice(0, 5);
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO reminder_occurrences (
           reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
           effective_date, effective_time, effective_at, status, completed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
         ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
           status = 'completed', completed_at = excluded.completed_at, snoozed_until = NULL, updated_at = excluded.updated_at`
      ).run(rem.id, occKey, sDate, sTime, `${sDate}T${sTime}:00`, sDate, sTime, `${sDate}T${sTime}:00`, ts, ts);

      if (rem.recurrence === 'once') {
        db.prepare("UPDATE tasks SET completed = 1, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?").run(
          ts,
          ts,
          rem.linkedTaskId
        );
      } else {
        db.prepare(
          `INSERT INTO task_occurrences (
             task_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
             effective_date, effective_time, effective_at, status, completed_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
           ON CONFLICT(task_id, occurrence_key) DO UPDATE SET
             status = 'completed', completed_at = excluded.completed_at, updated_at = excluded.updated_at`
        ).run(rem.linkedTaskId, occKey, sDate, sTime, `${sDate}T${sTime}:00`, sDate, sTime, `${sDate}T${sTime}:00`, ts, ts);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const payload = reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });
  return { ok: true, statusCode: 200, payload };
}

/**
 * Summarizes overdue/missed scheduled alerts once upon app resume/launch without flooding
 * repeated past notifications, then reconciles future schedules cleanly.
 */
export function buildOverdueSummaryAndReconcileOnOpen(
  storeOrDb: ProcuratorDatabase | DatabaseSync,
  options?: { nowMs?: number; rootDir?: string; includeSensitiveTitles?: boolean }
): OverdueAlertSummary {
  const { db, rootDir } = getDbAndRoot(storeOrDb, options?.rootDir);
  const nowMs = options?.nowMs ?? Date.now();
  const ts = nowIso();
  const settings = getOfflineNotificationSettingsFromDb(db);

  const overdueRows = db
    .prepare(
      `SELECT * FROM notification_schedules
       WHERE status IN ('scheduled', 'snoozed')
         AND scheduled_at_utc_ms < ?
         AND delivered_occurrence_key IS NULL
       ORDER BY scheduled_at_utc_ms DESC`
    )
    .all(nowMs - 15_000) as Array<Record<string, unknown>>;

  const items: OverdueAlertSummary['items'] = [];
  if (settings.masterEnabled && settings.missedPolicy !== 'skip') {
    for (const r of overdueRows) {
      const s = mapScheduleRow(r);
      items.push({
        scheduleId: s.id,
        module: s.module,
        occurrenceKey: s.occurrenceKey,
        localDate: s.localDate,
        localTime: s.localTime,
        title: options?.includeSensitiveTitles === false || settings.hideSensitivePreviews ? `Missed ${s.module} alert` : s.publicTitle,
        deepLinkRoute: s.deepLinkRoute,
      });
    }
  }

  if (overdueRows.length > 0) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const r of overdueRows) {
        db.prepare(
          `UPDATE notification_schedules
           SET status = 'delivered', delivered_occurrence_key = occurrence_key, delivered_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(ts, ts, String(r.id));
      }
      db.prepare(
        `INSERT INTO notification_scheduler_meta (id, last_app_open_at)
         VALUES ('default', ?)
         ON CONFLICT(id) DO UPDATE SET last_app_open_at = excluded.last_app_open_at`
      ).run(ts);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  reconcileOfflineNotificationSchedules(storeOrDb, { nowMs, rootDir: rootDir || undefined });

  return {
    totalMissed: items.length,
    generatedAt: ts,
    items: items.slice(0, 12),
  };
}
