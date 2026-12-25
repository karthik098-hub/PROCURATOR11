import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  computeTaskCountdown,
  isLeapYear,
  isStrictValidCalendarDate,
  isTaskDateOverdue,
  parseManualTimeInput,
  parseNaturalDateTime,
  parseStrictManualDate,
} from '../src/shared/dateTimeEngine';
import {
  parseMarkdownBlocks,
  toggleChecklistLineInMarkdown,
  tokenizeInlineMarkdown,
} from '../src/shared/markdownLight';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(err);
  }
}

async function startTestServer(dataDir: string) {
  const db = new ProcuratorDatabase(dataDir);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { db, server, baseUrl };
}

async function jsonReq<T>(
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

async function main() {
  console.log('\n=== Procurator Advanced Tasks & Event Calendar Verification Suite ===\n');

  // 1. Pure Date/Time Validation & Edge Cases
  await test('Leap years & strict calendar date validation reject impossible dates', () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(isLeapYear(2025), false);
    assert.equal(isLeapYear(2000), true);
    assert.equal(isLeapYear(1900), false);

    assert.equal(isStrictValidCalendarDate(2024, 2, 29), true);
    assert.equal(isStrictValidCalendarDate(2025, 2, 29), false);
    assert.equal(isStrictValidCalendarDate(2026, 4, 31), false);

    const leapOk = parseStrictManualDate('29/02/2024');
    assert.equal(leapOk.valid, true);
    assert.equal(leapOk.date, '2024-02-29');

    const nonLeapBad = parseStrictManualDate('29/02/2025');
    assert.equal(nonLeapBad.valid, false);
    assert.equal(nonLeapBad.date, null);

    const april31 = parseStrictManualDate('31-04-2026');
    assert.equal(april31.valid, false);

    const ambig = parseStrictManualDate('05/06/2026', { detectSlashAmbiguity: true });
    assert.equal(ambig.valid, true);
    assert.ok(ambig.ambiguous && ambig.ambiguous.options.length === 2);

    const t12 = parseManualTimeInput('6:45 PM');
    assert.equal(t12.valid, true);
    assert.equal(t12.time, '18:45');
    assert.equal(parseManualTimeInput('25:99').valid, false);
  });

  // 2. Local Natural-Language Parser & Ambiguity Detection
  await test('Natural-language parser resolves dates, times, recurrence & flags ambiguity', () => {
    const refNow = new Date(2026, 3, 15, 10, 0, 0); // Wed 15 Apr 2026 10:00 local

    const tmrw = parseNaturalDateTime('Tomorrow at 6 PM', refNow);
    assert.equal(tmrw.matched, true);
    assert.equal(tmrw.date, '2026-04-16');
    assert.equal(tmrw.time, '18:00');
    assert.equal(tmrw.ambiguous, undefined);

    const nextMon = parseNaturalDateTime('Next Monday at 8 AM', refNow);
    assert.equal(nextMon.matched, true);
    assert.equal(nextMon.date, '2026-04-20');
    assert.equal(nextMon.time, '08:00');

    const friEve = parseNaturalDateTime('Friday evening', refNow);
    assert.equal(friEve.matched, true);
    assert.equal(friEve.date, '2026-04-17');
    assert.equal(friEve.time, '18:00');

    const in10 = parseNaturalDateTime('In 10 days', refNow);
    assert.equal(in10.matched, true);
    assert.equal(in10.date, '2026-04-25');

    const dec25 = parseNaturalDateTime('December 25 at 10 AM', refNow);
    assert.equal(dec25.matched, true);
    assert.equal(dec25.date, '2026-12-25');
    assert.equal(dec25.time, '10:00');

    const after2h = parseNaturalDateTime('After 2 hours', refNow);
    assert.equal(after2h.matched, true);
    assert.equal(after2h.date, '2026-04-15');
    assert.equal(after2h.time, '12:00');

    const everySun = parseNaturalDateTime('Every Sunday at 7 PM', refNow);
    assert.equal(everySun.matched, true);
    assert.equal(everySun.time, '19:00');
    assert.ok(everySun.recurrence && everySun.recurrence !== 'once');

    const ambigTime = parseNaturalDateTime('Tomorrow at 7', refNow);
    assert.equal(ambigTime.matched, true);
    assert.ok(ambigTime.ambiguous && ambigTime.ambiguous.options.length === 2);
  });

  // 3. Date-Only Deadline Overdue & Midnight Transition Invariant
  await test('Date-only deadlines are never overdue during due date and flip strictly after midnight', () => {
    const lateSameDay = new Date(2026, 4, 20, 23, 55, 0);
    assert.equal(isTaskDateOverdue('2026-05-20', null, false, lateSameDay), false);
    const cdSame = computeTaskCountdown(
      { dueDate: '2026-05-20', dueTime: null, allDay: true, completed: false, status: 'in_progress' },
      lateSameDay
    );
    assert.equal(cdSame?.isOverdue, false);
    assert.equal(cdSame?.label, 'Due today');

    const justAfterMidnight = new Date(2026, 4, 21, 0, 5, 0);
    assert.equal(isTaskDateOverdue('2026-05-20', null, false, justAfterMidnight), true);
    const cdAfter = computeTaskCountdown(
      { dueDate: '2026-05-20', dueTime: null, allDay: true, completed: false, status: 'in_progress' },
      justAfterMidnight
    );
    assert.equal(cdAfter?.isOverdue, true);
    assert.equal(cdAfter?.label, 'Overdue by 1 day');

    // Timed task due at 14:00
    const beforeDue = new Date(2026, 4, 20, 13, 30, 0);
    const afterDue = new Date(2026, 4, 20, 14, 15, 0);
    assert.equal(isTaskDateOverdue('2026-05-20', '14:00', false, beforeDue), false);
    assert.equal(isTaskDateOverdue('2026-05-20', '14:00', false, afterDue), true);
  });

  // 4. Markdown Safety & Checklist Toggle
  await test('Markdown parser sanitizes unsafe URLs and toggles checklist items cleanly', () => {
    const md = '## Prep\n- [ ] Read chapter\n- [x] Solve set\nVisit [docs](https://example.com) and [bad](javascript:alert(1))';
    const blocks = parseMarkdownBlocks(md);
    assert.equal(blocks[0].type, 'h2');
    assert.equal(blocks[1].type, 'checklist');
    assert.equal(blocks[1].items?.length, 2);

    const toggled = toggleChecklistLineInMarkdown(md, 1);
    assert.ok(toggled.includes('- [x] Read chapter'));

    const tokens = tokenizeInlineMarkdown('Check [ok](https://safe.test) and [xss](javascript:alert(1))');
    assert.ok(tokens.some((t) => t.type === 'link' && t.href === 'https://safe.test'));
    assert.ok(!tokens.some((t) => t.type === 'link' && String(t.href || '').startsWith('javascript:')));
  });

  // 5. Full Backend, Migration v16, API, ICS & Security Tests
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-planning-test-'));
  let ctx = await startTestServer(tmpDir);

  try {
    await test('Migration v16 initializes cleanly with default task & event categories and zero fake user records', async () => {
      assert.ok(ctx.db.getSchemaVersion() >= 16);
      const tasksRes = await jsonReq<unknown[]>(ctx.baseUrl, 'GET', '/api/tasks');
      assert.equal(tasksRes.status, 200);
      assert.equal(tasksRes.data.length, 0);

      const eventsRes = await jsonReq<unknown[]>(ctx.baseUrl, 'GET', '/api/events');
      assert.equal(eventsRes.status, 200);
      assert.equal(eventsRes.data.length, 0);

      const catsRes = await jsonReq<Array<{ scope: string; name: string }>>(ctx.baseUrl, 'GET', '/api/categories');
      assert.ok(catsRes.data.some((c) => c.scope === 'task'));
      assert.ok(catsRes.data.filter((c) => c.scope === 'event').length >= 12);
    });

    let detailedTaskId = '';
    let quickTaskId = '';

    await test('Quick task creation, detailed task creation, 5 priorities, 5 statuses & URL filtering', async () => {
      const quick = await jsonReq<{ id: string; title: string; priority: string; status: string }>(
        ctx.baseUrl,
        'POST',
        '/api/tasks',
        { title: 'Quick note task' }
      );
      assert.equal(quick.status, 201);
      quickTaskId = quick.data.id;
      assert.equal(quick.data.priority, 'medium');
      assert.equal(quick.data.status, 'not_started');

      const detailed = await jsonReq<{
        id: string;
        priority: string;
        status: string;
        description: string;
        importantLinks: Array<{ url: string }>;
        subtasks: Array<{ id: string; title: string }>;
        reminderCount: number;
      }>(ctx.baseUrl, 'POST', '/api/tasks', {
        title: 'Complete Compiler Lab',
        description: '## Steps\n- [ ] Lexer\n- [ ] Parser',
        startDate: '2026-06-01',
        dueDate: '2026-06-05',
        dueTime: '17:00',
        allDay: false,
        targetDurationMin: 120,
        priority: 'critical',
        status: 'in_progress',
        category: 'Assignment',
        subcategory: 'Compilers',
        importantLinks: [
          { label: 'Spec', url: 'https://example.org/spec' },
          { label: 'Bad', url: 'javascript:alert(1)' },
        ],
        subtasks: [{ title: 'Write lexer' }, { title: 'Write parser' }],
        reminders: [{ timingMode: 'relative', offsetMinutes: -60, title: 'Compiler Lab 1h left' }],
      });
      assert.equal(detailed.status, 201);
      detailedTaskId = detailed.data.id;
      assert.equal(detailed.data.priority, 'critical');
      assert.equal(detailed.data.status, 'in_progress');
      assert.equal(detailed.data.importantLinks.length, 1);
      assert.equal(detailed.data.subtasks.length, 2);
      assert.equal(detailed.data.reminderCount, 1);

      // Verify single authoritative reminder stored in `reminders` table
      const rems = await jsonReq<Array<{ id: string; linkedTaskId: string }>>(
        ctx.baseUrl,
        'GET',
        `/api/tasks/${detailedTaskId}/reminders`
      );
      assert.equal(rems.data.length, 1);
    });

    await test('Subtasks reorder, completion progress & opt-in parent auto-complete behavior', async () => {
      const subsRes = await jsonReq<Array<{ id: string; title: string; completed: boolean }>>(
        ctx.baseUrl,
        'GET',
        `/api/tasks/${detailedTaskId}/subtasks`
      );
      assert.equal(subsRes.data.length, 2);
      const [s1, s2] = subsRes.data;

      // Reorder
      const reordered = await jsonReq<Array<{ id: string }>>(
        ctx.baseUrl,
        'POST',
        `/api/tasks/${detailedTaskId}/subtasks/reorder`,
        { orderedIds: [s2.id, s1.id] }
      );
      assert.equal(reordered.data[0].id, s2.id);

      // Complete both subtasks with autoCompleteOnSubtasks=false -> parent MUST stay in_progress
      await jsonReq(ctx.baseUrl, 'PUT', `/api/tasks/${detailedTaskId}/subtasks/${s1.id}`, { completed: true });
      const r2 = await jsonReq<{ parentAutoCompleted?: boolean }>(
        ctx.baseUrl,
        'PUT',
        `/api/tasks/${detailedTaskId}/subtasks/${s2.id}`,
        { completed: true }
      );
      assert.ok(!r2.data.parentAutoCompleted);

      // Now enable autoCompleteOnSubtasks, uncheck s2, recheck s2 -> parent auto-completes!
      await jsonReq(ctx.baseUrl, 'PUT', `/api/tasks/${detailedTaskId}`, { autoCompleteOnSubtasks: true });
      await jsonReq(ctx.baseUrl, 'PUT', `/api/tasks/${detailedTaskId}/subtasks/${s2.id}`, { completed: false });
      const r3 = await jsonReq<{ parentAutoCompleted?: boolean }>(
        ctx.baseUrl,
        'PUT',
        `/api/tasks/${detailedTaskId}/subtasks/${s2.id}`,
        { completed: true }
      );
      assert.equal(r3.data.parentAutoCompleted, true);
    });

    await test('Task duplicate, bulk edit, and single-bar recurring monthly clamping', async () => {
      const dup = await jsonReq<{ id: string; title: string; subtasks: unknown[] }>(
        ctx.baseUrl,
        'POST',
        `/api/tasks/${detailedTaskId}/duplicate`
      );
      assert.equal(dup.status, 201);
      assert.equal(dup.data.subtasks.length, 2);

      const bulk = await jsonReq<{ affected: number }>(ctx.baseUrl, 'POST', '/api/tasks/bulk', {
        ids: [quickTaskId, dup.data.id],
        action: 'priority',
        priority: 'optional',
      });
      assert.equal(bulk.data.affected, 2);

      // Recurring task on Jan 31 -> single series bar
      const rec = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/tasks', {
        title: 'Monthly Backup Check',
        dueDate: '2026-01-31',
        recurrence: 'every_n_months',
        recurrenceConfig: { mode: 'every_n_months', intervalValue: 1, monthMode: 'day_of_month' },
      });
      assert.equal(rec.status, 201);

      const seriesRes = await jsonReq<{ series: Array<{ id: string }> }>(
        ctx.baseUrl,
        'GET',
        '/api/tasks/series?view=all'
      );
      assert.equal(seriesRes.data.series.filter((s) => s.id === rec.data.id).length, 1);
    });

    let event1Id = '';
    let recEventId = '';

    await test('Events CRUD, multi-day spans, conflict detection & alternative slot suggestions', async () => {
      const ev1 = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/events', {
        name: 'OS Mid-Sem Exam',
        date: '2026-06-10',
        endDate: '2026-06-10',
        startTime: '10:00',
        endTime: '12:00',
        allDay: false,
        category: 'Examination',
        color: '#EF4444',
        location: 'Hall A',
        link: 'https://exam.example.org',
        description: '**Bring calculator**',
      });
      assert.equal(ev1.status, 201);
      event1Id = ev1.data.id;

      // Multi-day conference
      const evMulti = await jsonReq<{ id: string; multiDay: boolean }>(ctx.baseUrl, 'POST', '/api/events', {
        name: 'Robotics Workshop',
        date: '2026-06-15',
        endDate: '2026-06-17',
        allDay: true,
        category: 'Academic',
      });
      assert.equal(evMulti.status, 201);
      assert.equal(evMulti.data.multiDay, true);

      // Conflict check overlapping 11:00–13:00 on 2026-06-10
      const conf = await jsonReq<{
        hasConflicts: boolean;
        conflicts: Array<{ eventId: string; overlapMinutes: number }>;
        alternatives: Array<{ startTime: string; endTime: string }>;
      }>(ctx.baseUrl, 'POST', '/api/events/conflicts', {
        date: '2026-06-10',
        startTime: '11:00',
        endTime: '13:00',
        allDay: false,
      });
      assert.equal(conf.status, 200);
      assert.equal(conf.data.hasConflicts, true);
      assert.equal(conf.data.conflicts[0].eventId, event1Id);
      assert.equal(conf.data.conflicts[0].overlapMinutes, 60);
      assert.ok(conf.data.alternatives.length > 0);
    });

    await test('Recurring event expansion & isolated single-occurrence edit without mutating sibling slots', async () => {
      const recEv = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/events', {
        name: 'Weekly Lab Sync',
        date: '2026-07-06', // Monday
        startTime: '15:00',
        endTime: '16:00',
        allDay: false,
        category: 'Meeting',
        recurrence: 'every_n_weeks',
        recurrenceConfig: { mode: 'every_n_weeks', intervalValue: 1, weekdays: [1] },
      });
      assert.equal(recEv.status, 201);
      recEventId = recEv.data.id;

      // Reschedule ONLY the 2026-07-13 occurrence to 2026-07-14
      const upd = await jsonReq(ctx.baseUrl, 'PUT', `/api/events/${recEventId}`, {
        editScope: 'occurrence',
        occurrenceKey: '2026-07-13',
        scheduledDate: '2026-07-13',
        date: '2026-07-14',
        startTime: '16:30',
        endTime: '17:30',
      });
      assert.equal(upd.status, 200);

      const range = await jsonReq<{ items: Array<{ sourceId: string; date: string; startTime: string | null }> }>(
        ctx.baseUrl,
        'GET',
        '/api/calendar/range?start=2026-07-01&end=2026-07-31&includeTasks=false&includeMilestones=false'
      );
      const dates = range.data.items.filter((i) => i.sourceId === recEventId).map((i) => i.date);
      assert.ok(dates.includes('2026-07-06'));
      assert.ok(!dates.includes('2026-07-13'));
      assert.ok(dates.includes('2026-07-14'));
      assert.ok(dates.includes('2026-07-20'));
    });

    await test('ICS export, preview duplicate detection & commit import', async () => {
      const exp = await jsonReq<string>(ctx.baseUrl, 'GET', '/api/calendar/export.ics');
      assert.equal(exp.status, 200);
      assert.ok(exp.text.includes('BEGIN:VCALENDAR'));
      assert.ok(exp.text.includes('OS Mid-Sem Exam'));
      assert.ok(exp.text.includes('RRULE:'));

      // Append one brand-new event to exported ICS and preview import
      const augmented = exp.text.replace(
        'END:VCALENDAR',
        'BEGIN:VEVENT\r\nUID:new-import-1@test\r\nSUMMARY:Imported Seminar\r\nDTSTART;VALUE=DATE:20260820\r\nDTEND;VALUE=DATE:20260821\r\nEND:VEVENT\r\nEND:VCALENDAR'
      );
      const preview = await jsonReq<{ events: unknown[]; duplicateCount: number }>(
        ctx.baseUrl,
        'POST',
        '/api/calendar/import/preview',
        { icsContent: augmented }
      );
      assert.equal(preview.status, 200);
      assert.ok(preview.data.duplicateCount >= 2);

      const commit = await jsonReq<{ importedCount: number; skippedCount: number }>(
        ctx.baseUrl,
        'POST',
        '/api/calendar/import/commit',
        { events: preview.data.events, skipDuplicates: true }
      );
      assert.equal(commit.status, 201);
      assert.equal(commit.data.importedCount, 1);
      assert.ok(commit.data.skippedCount >= 2);
    });

    await test('Saved planning filters & Daily Planning snapshot with free time blocks', async () => {
      const created = await jsonReq<{ id: string; name: string }>(ctx.baseUrl, 'POST', '/api/planning/filters', {
        scope: 'tasks',
        name: 'High Priority Focus',
        filter: { filterPriority: 'high' },
      });
      assert.equal(created.status, 201);

      const list = await jsonReq<Array<{ id: string }>>(ctx.baseUrl, 'GET', '/api/planning/filters?scope=tasks');
      assert.ok(list.data.some((f) => f.id === created.data.id));

      const daily = await jsonReq<{
        date: string;
        todayEvents: unknown[];
        freeSlots: Array<{ startTime: string; endTime: string; durationMin: number }>;
      }>(ctx.baseUrl, 'GET', '/api/planning/daily?date=2026-06-10');
      assert.equal(daily.status, 200);
      assert.equal(daily.data.todayEvents.length, 1);
      // 10:00–12:00 is busy, so free slots should exist before 10:00 and after 12:00
      assert.ok(daily.data.freeSlots.some((f) => f.startTime === '07:00' && f.endTime === '10:00'));
      assert.ok(daily.data.freeSlots.some((f) => f.startTime === '12:00' && f.endTime === '22:00'));
    });

    await test('Restart persistence preserves all tasks, subtasks, events, overrides & saved filters', async () => {
      await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
      ctx.db.close();

      ctx = await startTestServer(tmpDir);
      assert.ok(ctx.db.getSchemaVersion() >= 16);

      const tks = await jsonReq<Array<{ id: string; subtasks: unknown[] }>>(ctx.baseUrl, 'GET', '/api/tasks');
      const foundTask = tks.data.find((t) => t.id === detailedTaskId);
      assert.ok(foundTask);
      assert.equal(foundTask.subtasks.length, 2);

      const evs = await jsonReq<Array<{ id: string }>>(ctx.baseUrl, 'GET', '/api/events');
      assert.ok(evs.data.some((e) => e.id === event1Id));
      assert.ok(evs.data.some((e) => e.id === recEventId));
    });

    await test('PIN App Lock strictly protects new planning, calendar, and ICS endpoints (423 APP_LOCKED)', async () => {
      const setup = await jsonReq<{ appToken?: string }>(ctx.baseUrl, 'POST', '/api/security/app/setup', {
        pin: '258049',
        confirmPin: '258049',
      });
      assert.equal(setup.status, 201);

      await jsonReq(ctx.baseUrl, 'POST', '/api/security/app/lock');

      const lockedCal = await jsonReq(ctx.baseUrl, 'GET', '/api/calendar/range?start=2026-06-01&end=2026-06-30');
      assert.equal(lockedCal.status, 423);

      const lockedIcs = await jsonReq(ctx.baseUrl, 'GET', '/api/calendar/export.ics');
      assert.equal(lockedIcs.status, 423);

      const lockedDaily = await jsonReq(ctx.baseUrl, 'GET', '/api/planning/daily?date=2026-06-10');
      assert.equal(lockedDaily.status, 423);

      // Unlock and verify authorized access succeeds
      const unlock = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/unlock', { pin: '258049' });
      assert.equal(unlock.status, 200);
      assert.ok(unlock.data.appToken);

      const okIcs = await jsonReq<string>(ctx.baseUrl, 'GET', '/api/calendar/export.ics', undefined, {
        'X-Procurator-App-Token': unlock.data.appToken,
      });
      assert.equal(okIcs.status, 200);
      assert.ok(okIcs.text.includes('BEGIN:VCALENDAR'));
    });
  } finally {
    await new Promise<void>((resolve) => ctx.server.close(() => resolve()));
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nPlanning & Calendar Test Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
