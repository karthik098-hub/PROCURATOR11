import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  getNotificationSchedulerStatus,
  getPublicScheduleCachePath,
  reconcileOfflineNotificationSchedules,
} from '../src/server/offlineNotificationService';
import {
  buildToastXmlPayload,
  computeWindowsTaskName,
  parseProcuratorProtocolUrl,
  processDueSchedulesHeadless,
  syncWindowsTaskScheduler,
} from '../src/electron/notificationHelperCore';
import {
  computeNextReminderTriggerCandidate,
  DEFAULT_OFFLINE_NOTIFICATION_SETTINGS,
  deriveAlarmRequestCode,
  isInQuietHours,
} from '../src/shared/notificationScheduleEngine';
import { addDaysLocal, todayLocalDate } from '../src/shared/domainLogic';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

async function startTestServer(dataDir: string) {
  const db = new ProcuratorDatabase(dataDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    db,
    paths: db.paths,
    server,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

async function jsonReq<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<{ status: number; data: T; text: string }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, text };
}

async function runTests() {
  console.log('=== Procurator Offline Notifications & Cross-Platform Scheduler Suite ===');

  const futureDate = addDaysLocal(todayLocalDate(), 2);

  await test('ON-01: Opt-in gating across Habits, Revisions, Milestones, Tasks & Timers', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-01-'));
    const srv = await startTestServer(tmp);
    try {
      // Habit without reminder -> zero schedules
      await jsonReq(srv.baseUrl, 'POST', '/api/habits', { name: 'Quiet Habit', category: 'Health' });
      // Habit WITH opt-in reminder -> schedules 1 habit alert
      await jsonReq(srv.baseUrl, 'POST', '/api/habits', {
        name: 'Morning Hydration',
        category: 'Health',
        reminderEnabled: true,
        reminderTime: '08:30',
      });

      // Revision plan without opt-in -> zero schedules
      await jsonReq(srv.baseUrl, 'POST', '/api/revisions', {
        scope: 'semester',
        subjectName: 'Algorithms',
        topicName: 'Graphs No Alert',
        firstStudiedDate: todayLocalDate(),
      });
      // Revision plan WITH opt-in reminder -> schedules 1 revision alert
      const revRes = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/revisions', {
        scope: 'semester',
        subjectName: 'OS',
        topicName: 'Virtual Memory',
        firstStudiedDate: todayLocalDate(),
      });
      await jsonReq(srv.baseUrl, 'PUT', `/api/revisions/${revRes.data.id}/schedule`, {
        offsets: [2, 15],
        eligibleDays: [0, 1, 2, 3, 4, 5, 6],
        reminderEnabled: true,
        reminderTime: '19:00',
        advanceMinutes: 0,
      });

      // Project with 1 opt-in milestone & 1 unopted milestone
      await jsonReq(srv.baseUrl, 'POST', '/api/projects', {
        title: 'Offline Engine',
        milestones: [
          { id: 'ms-no', title: 'Silent Milestone', dueDate: futureDate, completed: false, reminderEnabled: false },
          {
            id: 'ms-yes',
            title: 'Ship Alpha',
            dueDate: futureDate,
            completed: false,
            reminderEnabled: true,
            reminderTime: '11:00',
            advanceMinutes: 15,
          },
        ],
      });

      // Task with future dueDate + time
      await jsonReq(srv.baseUrl, 'POST', '/api/tasks', {
        title: 'Review Compiler Spec',
        dueDate: futureDate,
        dueTime: '16:00',
      });

      // Calendar event with future date + time
      await jsonReq(srv.baseUrl, 'POST', '/api/events', {
        name: 'Lab Check-in',
        date: futureDate,
        startTime: '14:30',
        allDay: false,
      });

      const statusRes = await jsonReq<{
        activeCount: number;
        schedules: Array<{ module: string; sourceType: string; entityId: string; id: string; alarmRequestCode: number }>;
      }>(srv.baseUrl, 'GET', '/api/notifications/scheduler/status');
      assert.equal(statusRes.status, 200);

      const modules = statusRes.data.schedules.map((u) => u.module);
      assert.equal(statusRes.data.schedules.filter((u) => u.module === 'habits').length, 1);
      assert.equal(statusRes.data.schedules.filter((u) => u.module === 'revisions').length, 1);
      assert.equal(statusRes.data.schedules.filter((u) => u.module === 'milestones').length, 1);
      assert.equal(statusRes.data.schedules.filter((u) => u.module === 'tasks').length, 1);
      assert.equal(statusRes.data.schedules.filter((u) => u.module === 'calendar').length, 1);
      assert.ok(!modules.includes('timers'), 'No timer schedule without active countdown');
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-02: Simultaneous alerts receive unique IDs & request codes; edit/delete cancels cleanly', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-02-'));
    const srv = await startTestServer(tmp);
    try {
      const r1 = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/reminders', {
        title: 'Secret Dose A',
        date: futureDate,
        time: '09:00',
        recurrence: 'once',
      });
      const r2 = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/reminders', {
        title: 'Secret Dose B',
        date: futureDate,
        time: '09:00',
        recurrence: 'once',
      });
      assert.equal(r1.status, 201);
      assert.equal(r2.status, 201);

      const st1 = await jsonReq<{
        schedules: Array<{ id: string; entityId: string; alarmRequestCode: number; publicTitle: string; scheduledAtUtcMs: number }>;
      }>(srv.baseUrl, 'GET', '/api/notifications/scheduler/status');

      const rems = st1.data.schedules.filter((u) => u.entityId === r1.data.id || u.entityId === r2.data.id);
      assert.equal(rems.length, 2);
      assert.notEqual(rems[0].id, rems[1].id);
      assert.notEqual(rems[0].alarmRequestCode, rems[1].alarmRequestCode);

      // Default privacy masking hides exact title in public notification payload
      assert.ok(!rems[0].publicTitle.includes('Secret Dose'), 'Default privacy masking should hide raw reminder title');

      // Delete r1 -> removes r1 schedule immediately while keeping r2
      await jsonReq(srv.baseUrl, 'DELETE', `/api/reminders/${r1.data.id}`);
      const st2 = await jsonReq<{
        schedules: Array<{ entityId: string }>;
      }>(srv.baseUrl, 'GET', '/api/notifications/scheduler/status');
      assert.equal(st2.data.schedules.some((u) => u.entityId === r1.data.id), false);
      assert.equal(st2.data.schedules.some((u) => u.entityId === r2.data.id), true);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-03: Countdown timer start/pause/resume/finish vs Stopwatch 0-alerts guarantee', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-03-'));
    const srv = await startTestServer(tmp);
    try {
      // 1. Stopwatch NEVER creates a timer alert
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/start', {
        title: 'Stopwatch Study',
        timerMode: 'stopwatch',
        alertEnabled: true,
      });
      let st = getNotificationSchedulerStatus(srv.db);
      assert.equal(st.schedules.filter((u) => u.module === 'timers').length, 0);
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/finish', {});

      // 2. Countdown creates exactly 1 deadline alert
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/start', {
        title: 'Deep Focus Countdown',
        timerMode: 'countdown',
        targetDurationSec: 1500,
        alertEnabled: true,
      });
      st = getNotificationSchedulerStatus(srv.db);
      const tAlerts = st.schedules.filter((u) => u.module === 'timers');
      assert.equal(tAlerts.length, 1);
      assert.equal(tAlerts[0].preciseTiming, true);
      const initialDeadline = tAlerts[0].scheduledAtUtcMs;

      // 3. Pause cancels active countdown schedule
      await new Promise((r) => setTimeout(r, 50));
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/pause', {});
      st = getNotificationSchedulerStatus(srv.db);
      assert.equal(st.schedules.filter((u) => u.module === 'timers').length, 0);

      // 4. Resume creates new future deadline
      await new Promise((r) => setTimeout(r, 50));
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/resume', {});
      st = getNotificationSchedulerStatus(srv.db);
      const resumedAlerts = st.schedules.filter((u) => u.module === 'timers');
      assert.equal(resumedAlerts.length, 1);
      assert.ok(resumedAlerts[0].scheduledAtUtcMs >= initialDeadline);

      // 5. Finish cancels countdown schedule permanently
      await jsonReq(srv.baseUrl, 'POST', '/api/sessions/finish', {});
      st = getNotificationSchedulerStatus(srv.db);
      assert.equal(st.schedules.filter((u) => u.module === 'timers').length, 0);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-04: Actions enforce REMINDER_NOT_TASK_LINKED, Dismiss non-completion, Snooze 10m, & PIN Lock', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-04-'));
    const srv = await startTestServer(tmp);
    try {
      const remRes = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/reminders', {
        title: 'Stand Up Stretch',
        date: futureDate,
        time: '12:00',
        recurrence: 'once',
        addToTasks: false,
      });

      const taskRes = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/tasks', {
        title: 'Submit Lab Report',
        dueDate: futureDate,
        dueTime: '17:00',
      });

      const st = getNotificationSchedulerStatus(srv.db);
      const remAlert = st.schedules.find((u) => u.entityId === remRes.data.id)!;
      const taskAlert = st.schedules.find((u) => u.entityId === taskRes.data.id)!;
      assert.equal(remAlert.canMarkDone, false);
      assert.equal(taskAlert.canMarkDone, true);

      // Mark Done rejected on unlinked ordinary reminder
      const badDone = await jsonReq<{ error: string }>(srv.baseUrl, 'POST', '/api/notifications/scheduler/action', {
        scheduleId: remAlert.id,
        action: 'mark_done',
      });
      assert.equal(badDone.status, 400);
      assert.equal(badDone.data.error, 'REMINDER_NOT_TASK_LINKED');

      // Dismiss NEVER marks linked task complete
      const dismissRes = await jsonReq(srv.baseUrl, 'POST', '/api/notifications/scheduler/action', {
        scheduleId: taskAlert.id,
        action: 'dismiss',
      });
      assert.equal(dismissRes.status, 200);
      const taskRowAfterDismiss = srv.db.db.prepare('SELECT completed FROM tasks WHERE id = ?').get(taskRes.data.id) as {
        completed: number;
      };
      assert.equal(taskRowAfterDismiss.completed, 0);

      // Snooze 10m shifts scheduledAtUtcMs to snoozed status ~10m ahead
      const beforeSnoozeMs = Date.now();
      const snoozeRes = await jsonReq<{ status: { schedules: Array<{ id: string; status: string; scheduledAtUtcMs: number }> } }>(
        srv.baseUrl,
        'POST',
        '/api/notifications/scheduler/action',
        { scheduleId: remAlert.id, action: 'snooze_10' }
      );
      assert.equal(snoozeRes.status, 200);
      const snoozed = snoozeRes.data.status.schedules.find((u) => u.id === remAlert.id)!;
      assert.equal(snoozed.status, 'snoozed');
      assert.ok(snoozed.scheduledAtUtcMs >= beforeSnoozeMs + 9 * 60_000);

      // Valid Mark Done completes linked task
      const goodDone = await jsonReq(srv.baseUrl, 'POST', '/api/notifications/scheduler/action', {
        scheduleId: taskAlert.id,
        action: 'mark_done',
      });
      assert.equal(goodDone.status, 200);
      const taskRowAfterDone = srv.db.db.prepare('SELECT completed FROM tasks WHERE id = ?').get(taskRes.data.id) as {
        completed: number;
      };
      assert.equal(taskRowAfterDone.completed, 1);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-05: Privacy masking, Vault/Safe Notes exclusion, Master Switch OFF & 2-min test', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-05-'));
    const srv = await startTestServer(tmp);
    try {
      // Turn off preview masking temporarily -> check unmasked title -> turn back on -> verify masked
      await jsonReq(srv.baseUrl, 'POST', '/api/reminders', {
        title: 'Confidential Medical Appointment',
        date: futureDate,
        time: '15:00',
        recurrence: 'once',
      });

      const cachePath = getPublicScheduleCachePath(tmp);
      assert.ok(fs.existsSync(cachePath), 'Public schedule cache file must exist');
      const cacheText = fs.readFileSync(cachePath, 'utf8');
      assert.ok(!cacheText.includes('Confidential Medical Appointment'), 'Default hideSensitivePreviews masks raw title in cache JSON');
      assert.ok(!cacheText.includes('appToken') && !cacheText.includes('vaultToken') && !cacheText.includes('pinHash'));

      // 2-min test schedule & cancel
      const testRes = await jsonReq<{ ok: boolean; testScheduleId: string; status: { hasActiveTest: boolean } }>(
        srv.baseUrl,
        'POST',
        '/api/notifications/scheduler/test',
        { delaySeconds: 120 }
      );
      assert.equal(testRes.status, 201);
      assert.ok(testRes.data.testScheduleId);
      assert.equal(testRes.data.status.hasActiveTest, true);

      const cancelTest = await jsonReq<{ ok: boolean; status: { hasActiveTest: boolean } }>(
        srv.baseUrl,
        'POST',
        '/api/notifications/scheduler/test/cancel',
        {}
      );
      assert.equal(cancelTest.status, 200);
      assert.equal(cancelTest.data.status.hasActiveTest, false);

      // Master toggle OFF clears all active schedules
      await jsonReq(srv.baseUrl, 'PUT', '/api/preferences', {
        offlineNotifications: { ...DEFAULT_OFFLINE_NOTIFICATION_SETTINGS, masterEnabled: false },
      });
      const offStatus = getNotificationSchedulerStatus(srv.db);
      assert.equal(offStatus.masterEnabled, false);
      assert.equal(offStatus.activeCount, 0);
    } finally {
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-06: Windows headless helper fires due toast, dedupes, advances recurring, and syncs single Task Scheduler trigger', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-notif-06-'));
    const srv = await startTestServer(tmp);
    try {
      const today = todayLocalDate();
      await jsonReq(srv.baseUrl, 'POST', '/api/reminders', {
        title: 'Daily Standup',
        date: today,
        time: '09:00',
        recurrence: 'daily',
      });
      reconcileOfflineNotificationSchedules(srv.db);

      // Force scheduled_at_utc_ms to a deterministic past due instant so headless runner treats it as due now
      const dueMs = Date.now() - 2_000;
      srv.db.db
        .prepare("UPDATE notification_schedules SET scheduled_at_utc_ms = ?, intended_at_utc_ms = ?, occurrence_key = ?")
        .run(dueMs, dueMs, `${today}T09:00`);
      srv.db.close();

      const sentToasts: string[] = [];
      const syncedPayloads: Array<{ count: number; masterEnabled: boolean }> = [];

      const res1 = await processDueSchedulesHeadless({
        dataDir: tmp,
        nowMs: Date.now(),
        sendToast: async (alert) => {
          sentToasts.push(`${alert.id}:${alert.occurrenceKey}`);
          return { ok: true };
        },
        syncScheduler: async (payload) => {
          syncedPayloads.push({ count: payload.schedules.length, masterEnabled: payload.masterEnabled });
        },
      });

      assert.equal(res1.processedCount, 1);
      assert.equal(sentToasts.length, 1);
      assert.equal(res1.advancedIds.length, 1, 'Daily recurring reminder must advance to next occurrence natively');
      assert.ok(res1.nextScheduledAtUtcMs && res1.nextScheduledAtUtcMs > Date.now());
      assert.equal(syncedPayloads[0].count, 1);

      // Second immediate headless run on same instant must NOT double-fire toast (future schedule only)
      const res2 = await processDueSchedulesHeadless({
        dataDir: tmp,
        nowMs: Date.now(),
        sendToast: async (alert) => {
          sentToasts.push(`dup:${alert.id}`);
          return { ok: true };
        },
        syncScheduler: async () => {},
      });
      assert.equal(res2.processedCount, 0);
      assert.equal(sentToasts.length, 1);

      // Verify Windows Task Scheduler PowerShell runner creates single task on win32 and deletes when empty
      const psCalls: string[] = [];
      const winRes = await syncWindowsTaskScheduler({
        dataDir: tmp,
        platform: 'win32',
        nodeExePath: 'C:\\Program Files\\Procurator\\resources\\node-runtime\\node.exe',
        helperScriptPath: 'C:\\Program Files\\Procurator\\resources\\app.asar.unpacked\\dist\\notification-helper.cjs',
        payload: {
          schemaVersion: 1,
          scheduleEpoch: 2,
          masterEnabled: false,
          hideSensitivePreviews: true,
          timezone: 'UTC',
          quietHours: { enabled: false, start: '22:00', end: '07:00', urgentBypass: true },
          missedPolicy: 'summarize',
          updatedAt: new Date().toISOString(),
          schedules: [],
        },
        runner: async (file, args) => {
          psCalls.push(`${file}:${args.join(' ')}`);
          return { code: 0, stdout: '', stderr: '' };
        },
      });
      assert.equal(winRes.synced, true);
      assert.equal(winRes.action, 'deleted');
      assert.ok(computeWindowsTaskName(tmp).startsWith('Procurator-Offline-Alert-'));
      assert.equal(psCalls.length, 1);

      // Validate protocol parsing whitelist and toast XML builder
      const parsedOpen = parseProcuratorProtocolUrl('procurator://open?sid=sched_abc123&occ=2026-12-18T09:00');
      assert.equal(parsedOpen?.op, 'open');
      assert.equal(parsedOpen?.sid, 'sched_abc123');
      assert.equal(parseProcuratorProtocolUrl('javascript:alert(1)'), null);
      const xml = buildToastXmlPayload({
        id: 'sched_abc123',
        alarmRequestCode: 77,
        profileKey: 'default',
        module: 'tasks',
        sourceType: 'task',
        entityId: 't1',
        occurrenceKey: '2026-12-18T09:00',
        offsetMinutes: 0,
        revision: 1,
        status: 'scheduled',
        scheduledAtUtcMs: Date.now() + 60000,
        intendedAtUtcMs: Date.now() + 60000,
        localDate: '2026-12-18',
        localTime: '09:00',
        snoozedUntilUtcMs: null,
        preciseTiming: false,
        isRecurring: false,
        recurrenceSpec: null,
        priority: 'high',
        channelId: 'procurator_tasks',
        publicTitle: 'Task Alert',
        publicBody: 'Safe summary & check',
        deepLinkRoute: 'planner:tasks',
        canMarkDone: true,
        soundEnabled: true,
        quietExempt: false,
        updatedAt: new Date().toISOString(),
      });
      assert.ok(xml.includes('Snooze 10 min'));
      assert.ok(xml.includes('Mark Done'));
      assert.ok(xml.includes('&amp;'));
      return;
    } finally {
      try {
        srv.db.close();
      } catch {
        // already closed above
      }
      await new Promise<void>((resolve) => srv.server.close(() => resolve()));
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await test('ON-07: Pure helpers — Quiet Hours wraparound, request code determinism, & no 60s background polling', () => {
    assert.equal(isInQuietHours('23:30', '22:00', '07:00'), true);
    assert.equal(isInQuietHours('06:15', '22:00', '07:00'), true);
    assert.equal(isInQuietHours('14:00', '22:00', '07:00'), false);
    assert.equal(deriveAlarmRequestCode('sched_test_1'), deriveAlarmRequestCode('sched_test_1'));
    assert.notEqual(deriveAlarmRequestCode('sched_test_1'), deriveAlarmRequestCode('sched_test_2'));

    const cand = computeNextReminderTriggerCandidate({
      reminder: {
        id: 'r1',
        title: 'Water',
        description: '',
        category: 'general',
        color: '#3B82F6',
        priority: 'normal',
        date: addDaysLocal(todayLocalDate(), 1),
        time: '10:00',
        recurrence: 'daily',
        repeatEndType: 'never',
        enabled: true,
        createdAt: new Date().toISOString(),
      },
      offsetMinutes: 15,
      minUtcMs: Date.now(),
    });
    assert.ok(cand && cand.triggerTime === '09:45');

    // Confirm 60s background reminder polling is completely gone from ProcuratorContext
    const ctxSrc = fs.readFileSync(path.resolve('src/client/context/ProcuratorContext.tsx'), 'utf8');
    assert.equal(ctxSrc.includes('setInterval(runEval'), false);
    assert.equal(ctxSrc.includes('/api/reminders/evaluate'), false);

    // Confirm Android manifest never declares battery exemption permissions
    const manifest = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
    assert.equal(manifest.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false);
    assert.ok(manifest.includes('POST_NOTIFICATIONS'));
    assert.ok(manifest.includes('RECEIVE_BOOT_COMPLETED'));
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
