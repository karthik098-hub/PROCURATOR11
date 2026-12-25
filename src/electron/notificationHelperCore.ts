import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addDaysLocal, todayLocalDate } from '../shared/domainLogic';
import {
  buildPublicNotificationCopy,
  computeNextReminderTriggerCandidate,
  isInQuietHours,
  localDateTimeToUtcMs,
  normalizeOfflineNotificationSettings,
  utcMsToLocalDateAndTime,
} from '../shared/notificationScheduleEngine';
import { normalizeNotificationConfig } from '../shared/reminderEngine';
import type {
  AppPreferences,
  NotificationModuleKey,
  PublicScheduleCachePayload,
  ReminderItem,
  ScheduledAlertDescriptor,
} from '../shared/types';

export interface CommandExecutionResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  file: string,
  args: string[],
  options?: { timeoutMs?: number }
) => Promise<CommandExecutionResult>;

export interface ParsedProtocolActivation {
  type: 'open' | 'action';
  op: 'open' | 'snooze_10' | 'mark_done';
  sid: string;
  occ?: string;
}

const VALID_SID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const VALID_OCC_RE = /^[A-Za-z0-9:T_-]{1,48}$/;

export function parseProcuratorProtocolUrl(rawUrl: string): ParsedProtocolActivation | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^procurator:\/\/(open|action)\?/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const host = (parsed.hostname || parsed.pathname || '').replace(/^\/+/, '').toLowerCase();
    if (host !== 'open' && host !== 'action') return null;
    const sid = parsed.searchParams.get('sid') || '';
    if (!VALID_SID_RE.test(sid)) return null;
    const rawOp = (parsed.searchParams.get('op') || (host === 'open' ? 'open' : '')).toLowerCase();
    if (rawOp !== 'open' && rawOp !== 'snooze_10' && rawOp !== 'mark_done') return null;
    const rawOcc = parsed.searchParams.get('occ') || '';
    const occ = rawOcc && VALID_OCC_RE.test(rawOcc) ? rawOcc : undefined;
    return {
      type: host as 'open' | 'action',
      op: rawOp,
      sid,
      occ,
    };
  } catch {
    return null;
  }
}

export function defaultExecFileRunner(
  file: string,
  args: string[],
  options?: { timeoutMs?: number }
): Promise<CommandExecutionResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        shell: false,
        windowsHide: true,
        timeout: options?.timeoutMs ?? 15000,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? Number((error as { code: number }).code)
            : error
            ? 1
            : 0;
        resolve({
          code,
          stdout: String(stdout || ''),
          stderr: String(stderr || (error && !stderr ? error.message : '')),
        });
      }
    );
  });
}

export function computeWindowsTaskName(dataDir: string): string {
  const normalized = path.resolve(dataDir).toLowerCase();
  const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 8);
  return `Procurator-Offline-Alert-${hash}`;
}

export function escapeXml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapePowerShellSingleQuoted(value: string): string {
  return String(value || '').replace(/'/g, "''");
}

export function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function buildToastXmlPayload(alert: ScheduledAlertDescriptor): string {
  const title = escapeXml(alert.publicTitle.slice(0, 140));
  const body = escapeXml((alert.publicBody || 'Scheduled Procurator alert').slice(0, 240));
  const occParam = alert.occurrenceKey ? `&amp;occ=${encodeURIComponent(alert.occurrenceKey)}` : '';
  const launchUrl = escapeXml(`procurator://open?sid=${encodeURIComponent(alert.id)}${occParam}`);
  const snoozeUrl = escapeXml(`procurator://action?op=snooze_10&sid=${encodeURIComponent(alert.id)}${occParam}`);
  const markDoneUrl = escapeXml(`procurator://action?op=mark_done&sid=${encodeURIComponent(alert.id)}${occParam}`);
  const audioTag = alert.soundEnabled === false ? '<audio silent="true"/>' : '';

  const markDoneAction = alert.canMarkDone
    ? `<action content="Mark Done" activationType="protocol" arguments="${markDoneUrl}"/>`
    : '';

  return `<toast launch="${launchUrl}" activationType="protocol" duration="${alert.priority === 'urgent' ? 'long' : 'short'}">
  <visual>
    <binding template="ToastGeneric">
      <text>${title}</text>
      <text>${body}</text>
    </binding>
  </visual>
  ${audioTag}
  <actions>
    <action content="Snooze 10 min" activationType="protocol" arguments="${snoozeUrl}"/>
    ${markDoneAction}
  </actions>
</toast>`;
}

export function buildPowerShellToastScript(appId: string, toastXml: string): string {
  const safeAppId = escapePowerShellSingleQuoted(appId || 'com.procurator.desktop');
  const xmlB64 = Buffer.from(toastXml, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
    `$xmlText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${xmlB64}'))`,
    '$doc = New-Object Windows.Data.Xml.Dom.XmlDocument',
    '$doc.LoadXml($xmlText)',
    '$toast = New-Object Windows.UI.Notifications.ToastNotification $doc',
    `$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${safeAppId}')`,
    '$notifier.Show($toast)',
  ].join('\n');
}

export function buildPowerShellRegisterTaskScript(params: {
  taskName: string;
  nodeExePath: string;
  helperScriptPath: string;
  dataDir: string;
  runAtUtcMs: number;
}): string {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(params.taskName)) {
    throw new Error('INVALID_TASK_NAME');
  }
  const safeTask = escapePowerShellSingleQuoted(params.taskName);
  const safeNode = escapePowerShellSingleQuoted(path.resolve(params.nodeExePath));
  const safeScript = escapePowerShellSingleQuoted(path.resolve(params.helperScriptPath));
  const safeDataDir = escapePowerShellSingleQuoted(path.resolve(params.dataDir));
  const safeMs = Math.max(0, Math.round(params.runAtUtcMs));

  return [
    "$ErrorActionPreference = 'Stop'",
    `$taskName = '${safeTask}'`,
    `$exePath = '${safeNode}'`,
    `$argList = '"` + safeScript + `" --trigger --data-dir "` + safeDataDir + `"'`,
    `$runAt = [DateTimeOffset]::FromUnixTimeMilliseconds(${safeMs}).LocalDateTime`,
    '$action = New-ScheduledTaskAction -Execute $exePath -Argument $argList',
    '$trigger = New-ScheduledTaskTrigger -Once -At $runAt',
    '$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances Queue',
    'Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null',
  ].join('\n');
}

export function buildPowerShellDeleteTaskScript(taskName: string): string {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(taskName)) {
    throw new Error('INVALID_TASK_NAME');
  }
  const safeTask = escapePowerShellSingleQuoted(taskName);
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$t = Get-ScheduledTask -TaskName '${safeTask}'`,
    `if ($null -ne $t) { Unregister-ScheduledTask -TaskName '${safeTask}' -Confirm:$false | Out-Null }`,
  ].join('\n');
}

export function buildPowerShellStatusScript(taskName: string): string {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(taskName)) {
    throw new Error('INVALID_TASK_NAME');
  }
  const safeTask = escapePowerShellSingleQuoted(taskName);
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$t = Get-ScheduledTask -TaskName '${safeTask}'`,
    'if ($null -eq $t) { Write-Output \'{"registered":false}\'; exit 0 }',
    `$info = Get-ScheduledTaskInfo -TaskName '${safeTask}'`,
    '$nextRun = if ($info -and $info.NextRunTime) { $info.NextRunTime.ToUniversalTime().ToString("o") } else { $null }',
    '$out = @{ registered = $true; state = [string]$t.State; nextRunIso = $nextRun } | ConvertTo-Json -Compress',
    'Write-Output $out',
  ].join('\n');
}

export async function sendWindowsToastViaPowerShell(
  alert: ScheduledAlertDescriptor,
  options?: { appId?: string; runner?: CommandRunner }
): Promise<{ ok: boolean; error?: string }> {
  const runner = options?.runner || defaultExecFileRunner;
  const xml = buildToastXmlPayload(alert);
  const psScript = buildPowerShellToastScript(options?.appId || 'com.procurator.desktop', xml);
  const encoded = encodePowerShellCommand(psScript);
  const res = await runner('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encoded,
  ]);
  return res.code === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout || `Exit ${res.code}` };
}

export async function syncWindowsTaskScheduler(options: {
  dataDir: string;
  payload: PublicScheduleCachePayload;
  nodeExePath?: string;
  helperScriptPath?: string;
  platform?: string;
  nowMs?: number;
  runner?: CommandRunner;
}): Promise<{
  synced: boolean;
  action: 'scheduled' | 'deleted' | 'noop';
  taskName: string;
  nextRunAtUtcMs: number | null;
  reason?: string;
}> {
  const platform = options.platform || process.platform;
  const taskName = computeWindowsTaskName(options.dataDir);
  if (platform !== 'win32') {
    return {
      synced: false,
      action: 'noop',
      taskName,
      nextRunAtUtcMs: null,
      reason: `Unsupported platform ${platform} for Windows Task Scheduler`,
    };
  }

  const runner = options.runner || defaultExecFileRunner;
  const nowMs = options.nowMs ?? Date.now();
  const futureAlerts = options.payload.masterEnabled
    ? options.payload.schedules
        .filter((s) => (s.status === 'scheduled' || s.status === 'snoozed') && s.scheduledAtUtcMs > nowMs - 10_000)
        .sort((a, b) => a.scheduledAtUtcMs - b.scheduledAtUtcMs)
    : [];

  if (futureAlerts.length === 0) {
    const delScript = buildPowerShellDeleteTaskScript(taskName);
    const res = await runner('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      encodePowerShellCommand(delScript),
    ]);
    return {
      synced: res.code === 0,
      action: 'deleted',
      taskName,
      nextRunAtUtcMs: null,
      reason: res.code === 0 ? undefined : res.stderr || 'Failed to delete Task Scheduler task',
    };
  }

  const earliest = futureAlerts[0];
  const targetMs = Math.max(nowMs + 2000, earliest.scheduledAtUtcMs);
  const nodeExePath = options.nodeExePath || process.execPath;
  const helperScriptPath =
    options.helperScriptPath || path.resolve(process.cwd(), 'dist', 'notification-helper.cjs');

  const regScript = buildPowerShellRegisterTaskScript({
    taskName,
    nodeExePath,
    helperScriptPath,
    dataDir: options.dataDir,
    runAtUtcMs: targetMs,
  });

  const res = await runner('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encodePowerShellCommand(regScript),
  ]);

  return {
    synced: res.code === 0,
    action: 'scheduled',
    taskName,
    nextRunAtUtcMs: targetMs,
    reason: res.code === 0 ? undefined : res.stderr || 'Failed to register Task Scheduler task',
  };
}

export async function removeWindowsScheduledTask(
  dataDir: string,
  runner: CommandRunner = defaultExecFileRunner
): Promise<{ ok: boolean; taskName: string }> {
  const taskName = computeWindowsTaskName(dataDir);
  if (process.platform !== 'win32') return { ok: true, taskName };
  const script = buildPowerShellDeleteTaskScript(taskName);
  const res = await runner('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encodePowerShellCommand(script),
  ]);
  return { ok: res.code === 0, taskName };
}

export async function getWindowsTaskSchedulerStatus(
  dataDir: string,
  runner: CommandRunner = defaultExecFileRunner
): Promise<{
  supported: boolean;
  taskName: string;
  registered: boolean;
  state: string | null;
  nextRunIso: string | null;
}> {
  const taskName = computeWindowsTaskName(dataDir);
  if (process.platform !== 'win32') {
    return { supported: false, taskName, registered: false, state: null, nextRunIso: null };
  }
  const script = buildPowerShellStatusScript(taskName);
  const res = await runner('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encodePowerShellCommand(script),
  ]);
  if (res.code !== 0 || !res.stdout.trim()) {
    return { supported: true, taskName, registered: false, state: null, nextRunIso: null };
  }
  try {
    const parsed = JSON.parse(res.stdout.trim()) as {
      registered?: boolean;
      state?: string;
      nextRunIso?: string | null;
    };
    return {
      supported: true,
      taskName,
      registered: Boolean(parsed.registered),
      state: parsed.state || null,
      nextRunIso: parsed.nextRunIso || null,
    };
  } catch {
    return { supported: true, taskName, registered: false, state: null, nextRunIso: null };
  }
}

function rowToDescriptor(row: Record<string, unknown>): ScheduledAlertDescriptor {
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
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function writeCacheFile(dataDir: string, payload: PublicScheduleCachePayload): void {
  try {
    const cachePath = path.join(path.resolve(dataDir), 'notification-schedule-cache.json');
    const tmp = `${cachePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, cachePath);
  } catch {
    // non-fatal
  }
}

/**
 * Lightweight headless execution entry point called by Windows Task Scheduler when Procurator is closed.
 * Does NOT start Vite, Express, or Electron UI.
 */
export async function processDueSchedulesHeadless(options: {
  dataDir: string;
  nowMs?: number;
  sendToast?: (alert: ScheduledAlertDescriptor) => Promise<{ ok: boolean; error?: string }>;
  syncScheduler?: (payload: PublicScheduleCachePayload) => Promise<void>;
}): Promise<{
  processedCount: number;
  firedIds: string[];
  suppressedQuietIds: string[];
  advancedIds: string[];
  cancelledAll: boolean;
  nextScheduledAtUtcMs: number | null;
}> {
  const rootDir = path.resolve(options.dataDir);
  const nestedDbPath = path.join(rootDir, 'db', 'procurator.sqlite');
  const directDbPath = path.join(rootDir, 'procurator.sqlite');
  const dbPath = fs.existsSync(nestedDbPath) ? nestedDbPath : directDbPath;
  const nowMs = options.nowMs ?? Date.now();
  const tsIso = new Date(nowMs).toISOString();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const sendToast = options.sendToast || ((alert) => sendWindowsToastViaPowerShell(alert));

  if (!fs.existsSync(dbPath)) {
    const emptyPayload: PublicScheduleCachePayload = {
      schemaVersion: 1,
      scheduleEpoch: 0,
      masterEnabled: false,
      hideSensitivePreviews: true,
      timezone,
      quietHours: { enabled: false, start: '22:00', end: '07:00', urgentBypass: true },
      missedPolicy: 'summarize',
      updatedAt: tsIso,
      schedules: [],
    };
    if (options.syncScheduler) {
      await options.syncScheduler(emptyPayload);
    } else {
      await removeWindowsScheduledTask(rootDir);
    }
    return {
      processedCount: 0,
      firedIds: [],
      suppressedQuietIds: [],
      advancedIds: [],
      cancelledAll: true,
      nextScheduledAtUtcMs: null,
    };
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  try {
    const prefRow = db.prepare("SELECT value_json FROM preferences WHERE key = 'app_preferences'").get() as
      | { value_json: string }
      | undefined;
    const rawPrefs = prefRow?.value_json ? (JSON.parse(prefRow.value_json) as Partial<AppPreferences>) : null;
    const settings = normalizeOfflineNotificationSettings(rawPrefs);

    const metaRow = db.prepare("SELECT schedule_epoch FROM notification_scheduler_meta WHERE id = 'default'").get() as
      | { schedule_epoch?: number }
      | undefined;
    const nextEpoch = Number(metaRow?.schedule_epoch || 1) + 1;

    if (!settings.masterEnabled) {
      db.exec('BEGIN IMMEDIATE;');
      db.prepare("UPDATE notification_schedules SET status = 'cancelled', updated_at = ? WHERE status != 'cancelled'").run(tsIso);
      db.prepare(
        "INSERT INTO notification_scheduler_meta (id, last_reconciled_at, schedule_epoch) VALUES ('default', ?, ?) ON CONFLICT(id) DO UPDATE SET last_reconciled_at = excluded.last_reconciled_at, schedule_epoch = excluded.schedule_epoch"
      ).run(tsIso, nextEpoch);
      db.exec('COMMIT;');

      const emptyPayload: PublicScheduleCachePayload = {
        schemaVersion: 1,
        scheduleEpoch: nextEpoch,
        masterEnabled: false,
        hideSensitivePreviews: settings.hideSensitivePreviews,
        timezone,
        quietHours: {
          enabled: settings.quietHoursEnabled,
          start: settings.quietHoursStart,
          end: settings.quietHoursEnd,
          urgentBypass: settings.quietHoursUrgentBypass,
        },
        missedPolicy: settings.missedPolicy,
        updatedAt: tsIso,
        schedules: [],
      };
      writeCacheFile(rootDir, emptyPayload);
      if (options.syncScheduler) await options.syncScheduler(emptyPayload);
      else await syncWindowsTaskScheduler({ dataDir: rootDir, payload: emptyPayload, nowMs });

      return {
        processedCount: 0,
        firedIds: [],
        suppressedQuietIds: [],
        advancedIds: [],
        cancelledAll: true,
        nextScheduledAtUtcMs: null,
      };
    }

    const dueRows = db
      .prepare(
        `SELECT * FROM notification_schedules
         WHERE status IN ('scheduled', 'snoozed') AND scheduled_at_utc_ms <= ?
         ORDER BY scheduled_at_utc_ms ASC`
      )
      .all(nowMs + 5_000) as Array<Record<string, unknown>>;

    const nowLocal = utcMsToLocalDateAndTime(nowMs);
    const quietActive =
      settings.quietHoursEnabled &&
      isInQuietHours(nowLocal.localTime, settings.quietHoursStart, settings.quietHoursEnd);

    const firedIds: string[] = [];
    const suppressedQuietIds: string[] = [];
    const advancedIds: string[] = [];
    const alertsToToast: ScheduledAlertDescriptor[] = [];

    for (const rawRow of dueRows) {
      const desc = rowToDescriptor(rawRow);
      const prevDeliveredKey = rawRow.delivered_occurrence_key ? String(rawRow.delivered_occurrence_key) : null;
      const isSnooze = desc.status === 'snoozed' && desc.snoozedUntilUtcMs !== null;
      const deliveryKey = isSnooze
        ? `snooze:${desc.occurrenceKey}:${desc.snoozedUntilUtcMs}`
        : desc.offsetMinutes > 0
        ? `adv:${desc.offsetMinutes}:${desc.occurrenceKey}`
        : desc.occurrenceKey;

      const alreadySent = prevDeliveredKey === deliveryKey;
      const ageMs = nowMs - desc.scheduledAtUtcMs;
      const withinGrace = ageMs <= 60 * 60_000 || settings.missedPolicy === 'deliver_once' || settings.missedPolicy === 'deliver_most_recent';

      if (!alreadySent && withinGrace) {
        if (quietActive && !desc.quietExempt) {
          suppressedQuietIds.push(desc.id);
        } else {
          alertsToToast.push(desc);
        }
      }
    }

    // Group multiple simultaneous non-empty notifications cleanly to avoid spamming OS toast stack
    if (alertsToToast.length >= 4) {
      const first = alertsToToast[0];
      const groupedCopy = buildPublicNotificationCopy({
        module: first.module,
        rawTitle: `${alertsToToast.length} Procurator Alerts Due`,
        rawSubtitle: alertsToToast
          .slice(0, 3)
          .map((a) => a.publicTitle)
          .join(' • '),
        hideSensitivePreviews: settings.hideSensitivePreviews,
      });
      await sendToast({
        ...first,
        publicTitle: groupedCopy.publicTitle,
        publicBody: groupedCopy.publicBody,
        canMarkDone: false,
      });
      for (const a of alertsToToast) firedIds.push(a.id);
    } else {
      for (const a of alertsToToast) {
        await sendToast(a);
        firedIds.push(a.id);
      }
    }

    // Advance recurring alerts or mark non-recurring delivered atomically in SQLite
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const rawRow of dueRows) {
        const desc = rowToDescriptor(rawRow);
        const isSnooze = desc.status === 'snoozed' && desc.snoozedUntilUtcMs !== null;
        const deliveryKey = isSnooze
          ? `snooze:${desc.occurrenceKey}:${desc.snoozedUntilUtcMs}`
          : desc.offsetMinutes > 0
          ? `adv:${desc.offsetMinutes}:${desc.occurrenceKey}`
          : desc.occurrenceKey;

        // Record reminder delivery row when backed by reminders table so in-app history matches OS delivery
        if (desc.sourceType === 'reminder' || desc.sourceType === 'task' || desc.sourceType === 'event') {
          const remRow = db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(desc.entityId) as
            | Record<string, unknown>
            | undefined;
          if (remRow) {
            const delivId = `del-${crypto.randomUUID()}`;
            const statusVal = suppressedQuietIds.includes(desc.id) ? 'suppressed_quiet' : 'delivered';
            db.prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = excluded.status, delivered_at = excluded.delivered_at`
            ).run(delivId, desc.entityId, deliveryKey, statusVal, new Date(desc.intendedAtUtcMs).toISOString(), tsIso, tsIso);
          }
        }

        let nextSchedMs: number | null = null;
        let nextOccKey: string | null = null;
        let nextIntendedMs: number | null = null;

        if (desc.isRecurring && (desc.sourceType === 'reminder' || desc.sourceType === 'task' || desc.sourceType === 'event')) {
          const remRow = db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL AND enabled = 1 AND (paused IS NULL OR paused = 0)').get(desc.entityId) as
            | Record<string, unknown>
            | undefined;
          if (remRow) {
            const remObj: ReminderItem = {
              id: String(remRow.id),
              title: String(remRow.title),
              description: String(remRow.description || ''),
              category: String(remRow.category || 'general'),
              color: String(remRow.color || '#3B82F6'),
              priority: String(remRow.priority || 'normal') as ReminderItem['priority'],
              date: String(remRow.date),
              time: String(remRow.time),
              recurrence: String(remRow.recurrence || 'once') as ReminderItem['recurrence'],
              recurrenceConfig: remRow.recurrence_config_json ? JSON.parse(String(remRow.recurrence_config_json)) : undefined,
              repeatEndType: String(remRow.repeat_end_type || 'never') as ReminderItem['repeatEndType'],
              repeatEndDate: remRow.repeat_end_date ? String(remRow.repeat_end_date) : null,
              repeatEndCount: remRow.repeat_end_count !== null ? Number(remRow.repeat_end_count) : null,
              notificationConfig: normalizeNotificationConfig(
                remRow.notification_config_json ? JSON.parse(String(remRow.notification_config_json)) : undefined
              ),
              activeStartHour: Number(remRow.active_start_hour ?? 8),
              activeEndHour: Number(remRow.active_end_hour ?? 22),
              intervalHours: Number(remRow.interval_hours ?? 1),
              enabled: Boolean(remRow.enabled),
              paused: Boolean(remRow.paused),
              snoozedUntil: remRow.snoozed_until ? String(remRow.snoozed_until) : null,
              lastDismissedDate: remRow.last_dismissed_date ? String(remRow.last_dismissed_date) : null,
              createdAt: String(remRow.created_at),
              deletedAt: remRow.deleted_at ? String(remRow.deleted_at) : null,
            };
            const minScan = Math.max(nowMs + 1000, desc.intendedAtUtcMs + 1000);
            const nextCand = computeNextReminderTriggerCandidate({
              reminder: remObj,
              offsetMinutes: desc.offsetMinutes,
              minUtcMs: minScan,
              excludedKeys: new Set([desc.occurrenceKey]),
            });
            if (nextCand && nextCand.scheduledAtUtcMs > nowMs) {
              nextSchedMs = nextCand.scheduledAtUtcMs;
              nextOccKey = nextCand.occurrenceKey;
              nextIntendedMs = nextCand.intendedAtUtcMs;
            }
          }
        } else if (desc.isRecurring && desc.sourceType === 'habit') {
          const habitRow = db
            .prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL AND archived = 0 AND (paused IS NULL OR paused = 0) AND reminder_enabled = 1')
            .get(desc.entityId) as Record<string, unknown> | undefined;
          if (habitRow && habitRow.reminder_time) {
            const rTime = String(habitRow.reminder_time);
            let weekdays: number[] = [0, 1, 2, 3, 4, 5, 6];
            if (habitRow.recurrence_days_json) {
              try {
                const parsed = JSON.parse(String(habitRow.recurrence_days_json));
                if (Array.isArray(parsed) && parsed.length > 0) weekdays = parsed.map(Number);
              } catch {
                // ignore
              }
            }
            const endDate = habitRow.end_date ? String(habitRow.end_date) : null;
            const startDay = desc.localDate || todayLocalDate(new Date(nowMs));
            for (let d = 1; d <= 31; d++) {
              const candDate = addDaysLocal(startDay, d);
              if (endDate && candDate > endDate) break;
              const [yy, mm, dd] = candDate.split('-').map(Number);
              if (!weekdays.includes(new Date(yy, mm - 1, dd).getDay())) continue;
              const candMs = localDateTimeToUtcMs(candDate, rTime);
              if (candMs > nowMs) {
                nextSchedMs = candMs;
                nextOccKey = `${candDate}T${rTime}`;
                nextIntendedMs = candMs;
                break;
              }
            }
          }
        }

        if (nextSchedMs !== null && nextOccKey !== null && nextIntendedMs !== null) {
          const parts = utcMsToLocalDateAndTime(nextSchedMs);
          db.prepare(
            `UPDATE notification_schedules
             SET status = 'scheduled', occurrence_key = ?, scheduled_at_utc_ms = ?, intended_at_utc_ms = ?,
                 local_date = ?, local_time = ?, snoozed_until_utc_ms = NULL,
                 delivered_occurrence_key = ?, delivered_at = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            nextOccKey,
            nextSchedMs,
            nextIntendedMs,
            parts.localDate,
            parts.localTime,
            deliveryKey,
            tsIso,
            tsIso,
            desc.id
          );
          advancedIds.push(desc.id);
        } else {
          db.prepare(
            `UPDATE notification_schedules
             SET status = 'delivered', snoozed_until_utc_ms = NULL, delivered_occurrence_key = ?, delivered_at = ?, updated_at = ?
             WHERE id = ?`
          ).run(deliveryKey, tsIso, tsIso, desc.id);
        }
      }

      db.prepare(
        "INSERT INTO notification_scheduler_meta (id, last_reconciled_at, schedule_epoch) VALUES ('default', ?, ?) ON CONFLICT(id) DO UPDATE SET last_reconciled_at = excluded.last_reconciled_at, schedule_epoch = excluded.schedule_epoch"
      ).run(tsIso, nextEpoch);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const remainingRows = db
      .prepare(
        `SELECT * FROM notification_schedules
         WHERE status IN ('scheduled', 'snoozed') AND scheduled_at_utc_ms > ?
         ORDER BY scheduled_at_utc_ms ASC`
      )
      .all(nowMs) as Array<Record<string, unknown>>;
    const remaining = remainingRows.map(rowToDescriptor);
    const updatedPayload: PublicScheduleCachePayload = {
      schemaVersion: 1,
      scheduleEpoch: nextEpoch,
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
      updatedAt: tsIso,
      schedules: remaining,
    };

    writeCacheFile(rootDir, updatedPayload);
    if (options.syncScheduler) {
      await options.syncScheduler(updatedPayload);
    } else {
      await syncWindowsTaskScheduler({ dataDir: rootDir, payload: updatedPayload, nowMs });
    }

    return {
      processedCount: dueRows.length,
      firedIds,
      suppressedQuietIds,
      advancedIds,
      cancelledAll: false,
      nextScheduledAtUtcMs: remaining[0]?.scheduledAtUtcMs ?? null,
    };
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}
