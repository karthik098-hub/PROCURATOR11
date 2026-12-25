import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { buildCompleteBackupArchive, restoreBackupArchive, verifyBackupArchive } from '../src/server/backupService';
import { ProcuratorDatabase } from '../src/server/db';
import { McpApprovalService } from '../src/server/mcpApprovalService';
import { McpAuthError, McpAuthService } from '../src/server/mcpAuthService';
import { createAllMcpTools, createMcpRuntime } from '../src/server/mcpTools/financeAnalyticsGlobalTools';
import { createApiRouter } from '../src/server/routes';
import { SecurityService } from '../src/server/securityService';
import { DEFAULT_ACTIVITY_CATEGORIES, type ActivityCategoryRecord } from '../src/shared/activityTypes';
import type { AnalyticsDashboardPayload } from '../src/shared/analyticsTypes';
import { PRIMARY_NAV_TABS } from '../src/shared/navigationEngine';
import type { StudySessionRecord } from '../src/shared/types';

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
  const security = new SecurityService(db);
  const app = express();
  // Tests run synchronous SQLite migrations/backups on the same event loop as
  // this server. On slow Windows runners, an idle fetch keep-alive socket may
  // expire while the loop is blocked, then be reused before the close event
  // is delivered (ECONNRESET). Use fresh connections; never retry mutations.
  app.use((_req, res, next) => {
    res.setHeader('Connection', 'close');
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db, security));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    db,
    security,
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

async function main() {
  console.log('\n=== Procurator Desktop: Dynamic Activity Categories, Activity Log & Analytics Suite (ACT-01..ACT-09) ===\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-act-cat-'));
  const ctx = await startTestServer(tmpDir);

  let customParentId = '';
  let customSubId = '';
  let mergeSourceId = '';
  let subjectId = '';
  let unitId = '';
  let projectId = '';
  let milestoneId = '';
  let taskId = '';
  let manualSessionId = '';
  let bulkSessionA = '';
  let bulkSessionB = '';

  try {
    await test('ACT-01: Schema v19 initializes default activity categories, Activity Log tab label, and zero fake sessions', async () => {
      assert.ok(ctx.db.getSchemaVersion() >= 19, 'Expected schema version >= 19');

      const studyLogTab = PRIMARY_NAV_TABS.find((t) => t.id === 'study-log');
      assert.ok(studyLogTab, 'Canonical module id study-log must stay intact');
      assert.equal(studyLogTab.label, 'Activity Log');

      const catsRes = await jsonReq<ActivityCategoryRecord[]>(ctx.baseUrl, 'GET', '/api/activity-categories');
      assert.equal(catsRes.status, 200);
      assert.equal(catsRes.data.length, DEFAULT_ACTIVITY_CATEGORIES.length);
      for (const def of DEFAULT_ACTIVITY_CATEGORIES) {
        assert.ok(catsRes.data.some((c) => c.id === def.id && c.name === def.name));
      }

      const sessRes = await jsonReq<StudySessionRecord[]>(ctx.baseUrl, 'GET', '/api/study-sessions');
      assert.equal(sessRes.status, 200);
      assert.equal(sessRes.data.length, 0, 'Fresh workspace must have zero fake activity logs');
    });

    await test('ACT-02: Unlimited custom categories, 2-level subcategories, duplicate & max-depth guards', async () => {
      const created = await jsonReq<ActivityCategoryRecord>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: 'Research & Labs',
        color: '#0EA5E9',
        icon: 'flask',
        relationshipType: 'academic',
        relationConfig: {
          allowTaskLink: true,
          allowResourceLink: true,
          allowQuestionsAttempted: false,
          productive: true,
        },
        pinned: true,
      });
      assert.equal(created.status, 201);
      customParentId = created.data.id;
      assert.equal(created.data.color, '#0ea5e9');
      assert.equal(created.data.pinned, true);

      // Duplicate top-level name rejected (409)
      const dupParent = await jsonReq<{ error: string }>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: '  research & labs ',
        color: '#ef4444',
      });
      assert.equal(dupParent.status, 409);
      assert.equal(dupParent.data.error, 'DUPLICATE_CATEGORY');

      // 2-level subcategory allowed
      const sub = await jsonReq<ActivityCategoryRecord>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: 'Signal Analysis',
        parentId: customParentId,
        color: '#38bdf8',
      });
      assert.equal(sub.status, 201);
      customSubId = sub.data.id;
      assert.equal(sub.data.parentId, customParentId);

      // 3rd-level nesting rejected (400 MAX_DEPTH_EXCEEDED)
      const level3 = await jsonReq<{ error: string }>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: 'Too Deep',
        parentId: customSubId,
      });
      assert.equal(level3.status, 400);
      assert.equal(level3.data.error, 'MAX_DEPTH_EXCEEDED');

      // Same subcategory name allowed under a DIFFERENT parent
      const subOther = await jsonReq<ActivityCategoryRecord>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: 'Signal Analysis',
        parentId: 'act-cat-project',
      });
      assert.equal(subOther.status, 201);

      // Reorder categories persists
      const reordered = await jsonReq<ActivityCategoryRecord[]>(ctx.baseUrl, 'POST', '/api/activity-categories/reorder', {
        orderedIds: [customParentId, 'act-cat-study', 'act-cat-project'],
      });
      assert.equal(reordered.status, 200);
      assert.equal(reordered.data[0].id, customParentId);
    });

    await test('ACT-03: Timer lifecycle with custom category + mid-session rename & midnight/active segment tracking', async () => {
      // Create subject + unit + project + task links to attach to sessions
      const subj = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/academics/subjects', {
        scope: 'semester',
        sectionId: 'sec-semester',
        name: 'Digital Signal Processing',
        code: 'EC401',
      });
      assert.equal(subj.status, 201);
      subjectId = subj.data.id;

      const unit = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', `/api/academics/subjects/${subjectId}/units`, {
        title: 'Z-Transform & FIR Design',
      });
      assert.equal(unit.status, 201);
      unitId = unit.data.id;

      const proj = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/projects', {
        title: 'DSP Real-Time Filter',
        milestones: [{ id: 'ms-dsp-1', title: 'FIR Coefficient Tuning', completed: false }],
      });
      assert.equal(proj.status, 201);
      projectId = proj.data.id;
      milestoneId = 'ms-dsp-1';

      const tsk = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/tasks', {
        title: 'Benchmark FFT Pipeline',
        priority: 'high',
      });
      assert.equal(tsk.status, 201);
      taskId = tsk.data.id;

      // Start session with custom parent + subcategory at 23:45 on day 1
      const startRes = await jsonReq<{ id: string; activityCategoryId: string; activitySubcategoryId: string }>(
        ctx.baseUrl,
        'POST',
        '/api/sessions/start',
        {
          title: 'FIR Filter Derivation',
          subtitle: 'Windowed Sinc Proof',
          activityCategoryId: customParentId,
          activitySubcategoryId: customSubId,
          subjectId,
          unitId,
          taskId,
          description: 'Deriving Hamming window transition width',
          nowIso: '2026-12-10T23:45:00.000Z',
        }
      );
      assert.equal(startRes.status, 201);
      assert.equal(startRes.data.activityCategoryId, customParentId);
      assert.equal(startRes.data.activitySubcategoryId, customSubId);

      // Pause after 25 minutes (1500s) crossing midnight into 2026-12-11T00:10:00.000Z
      const pauseRes = await jsonReq<{ status: string; accumulatedSec: number }>(
        ctx.baseUrl,
        'POST',
        '/api/sessions/pause',
        { nowIso: '2026-12-11T00:10:00.000Z' }
      );
      assert.equal(pauseRes.status, 200);
      assert.equal(pauseRes.data.accumulatedSec, 1500);

      // Rename the active category MID-SESSION!
      const renameRes = await jsonReq<ActivityCategoryRecord>(
        ctx.baseUrl,
        'PUT',
        `/api/activity-categories/${customParentId}`,
        { name: 'Applied Research', color: '#14b8a6' }
      );
      assert.equal(renameRes.status, 200);
      assert.equal(renameRes.data.name, 'Applied Research');

      // Resume 20 minutes later (pause interval excluded) and run for another 15 minutes (900s)
      const resumeRes = await jsonReq(ctx.baseUrl, 'POST', '/api/sessions/resume', {
        nowIso: '2026-12-11T00:30:00.000Z',
      });
      assert.equal(resumeRes.status, 200);

      const finishRes = await jsonReq<{
        sessionId: string;
        durationSec: number;
        activityCategoryId: string;
        activitySubcategoryId: string;
        activityCategoryName: string;
        segments: Array<{ startIso: string; endIso: string }>;
      }>(ctx.baseUrl, 'POST', '/api/sessions/finish', {
        nowIso: '2026-12-11T00:45:00.000Z',
        summary: 'Completed Hamming proof and coefficient simulation',
      });
      assert.equal(finishRes.status, 200);
      assert.equal(finishRes.data.durationSec, 2400, 'Expected exact 1500s + 900s = 2400s excluding 20m pause');
      assert.equal(finishRes.data.activityCategoryId, customParentId);
      assert.equal(finishRes.data.activitySubcategoryId, customSubId);
      assert.equal(finishRes.data.activityCategoryName, 'Applied Research');
      assert.equal(finishRes.data.segments.length, 2);

      // Verify Activity Log list, Search & Analytics all reflect renamed category & color
      const listRes = await jsonReq<StudySessionRecord[]>(ctx.baseUrl, 'GET', '/api/activity-sessions');
      assert.equal(listRes.status, 200);
      assert.equal(listRes.data.length, 1);
      assert.equal(listRes.data[0].activityCategoryName, 'Applied Research');
      assert.equal(listRes.data[0].activityCategoryColor, '#14b8a6');
      assert.equal(listRes.data[0].activitySubcategoryName, 'Signal Analysis');
      assert.equal(listRes.data[0].unitTitle, 'Z-Transform & FIR Design');
      assert.equal(listRes.data[0].taskTitle, 'Benchmark FFT Pipeline');

      const searchRes = await jsonReq<{ results: Array<{ module: string; title: string; snippet: string }> }>(
        ctx.baseUrl,
        'GET',
        '/api/search?q=Hamming&format=v2&refresh=1'
      );
      assert.equal(searchRes.status, 200);
      assert.ok(
        searchRes.data.results.some((r) => r.module === 'study-log'),
        'Search must return Activity Log hit'
      );
    });

    await test('ACT-04: Manual Activity Log CRUD, CSV export, bulk Recycle Bin delete/restore & completion isolation', async () => {
      // Create manual session with explicit startTime/endTime -> auto-calculated duration (75 min = 4500s)
      const createManual = await jsonReq<StudySessionRecord>(ctx.baseUrl, 'POST', '/api/activity-sessions', {
        activityCategoryId: 'act-cat-project',
        date: '2026-12-12',
        startedAt: '2026-12-12T09:00:00',
        endedAt: '2026-12-12T10:15:00',
        projectId,
        milestoneId,
        subjectName: 'DSP Real-Time Filter',
        topicName: 'Fixed-Point Quantization',
        description: 'Implemented Q15 coefficients and verified overflow flags.',
      });
      assert.equal(createManual.status, 201);
      manualSessionId = createManual.data.id;
      assert.equal(createManual.data.durationSec, 4500);
      assert.equal(createManual.data.isManual, true);
      assert.equal(createManual.data.projectTitle, 'DSP Real-Time Filter');
      assert.equal(createManual.data.milestoneTitle, 'FIR Coefficient Tuning');

      // Verify logging activity never auto-completed subject unit or project milestone
      const unitCheck = await jsonReq<Array<{ id: string; units: Array<{ id: string; completed: boolean; progress: number }> }>>(
        ctx.baseUrl,
        'GET',
        '/api/academics/subjects'
      );
      const subjRow = unitCheck.data.find((s) => s.id === subjectId);
      assert.ok(subjRow);
      assert.equal(subjRow.units.find((u) => u.id === unitId)?.completed, false);
      const projCheck = await jsonReq<Array<{ id: string; milestones: Array<{ id: string; completed: boolean }> }>>(
        ctx.baseUrl,
        'GET',
        '/api/projects'
      );
      const projRow = projCheck.data.find((p) => p.id === projectId);
      assert.ok(projRow);
      assert.equal(projRow.milestones.find((m) => m.id === milestoneId)?.completed, false);

      // Edit session duration & description
      const editManual = await jsonReq<StudySessionRecord>(ctx.baseUrl, 'PUT', `/api/activity-sessions/${manualSessionId}`, {
        durationSec: 5400,
        description: 'Updated Q15 + Q31 benchmark results.',
      });
      assert.equal(editManual.status, 200);
      assert.equal(editManual.data.durationSec, 5400);
      assert.equal(editManual.data.description, 'Updated Q15 + Q31 benchmark results.');

      // CSV export returns all columns including Category & Subcategory
      const csvRes = await fetch(`${ctx.baseUrl}/api/activity-log/export/csv`);
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('Category,Subcategory'));
      assert.ok(csvText.includes('Applied Research,Signal Analysis'));
      assert.ok(csvText.includes('FIR Coefficient Tuning'));

      // Bulk create two extra sessions -> bulk delete -> verify deleted -> restore one via Recycle Bin
      const sA = await jsonReq<StudySessionRecord>(ctx.baseUrl, 'POST', '/api/activity-sessions', {
        activityCategoryId: 'act-cat-study',
        date: '2026-12-13',
        durationSec: 600,
        subjectName: 'Bulk Temp A',
      });
      const sB = await jsonReq<StudySessionRecord>(ctx.baseUrl, 'POST', '/api/activity-sessions', {
        activityCategoryId: 'act-cat-revision',
        date: '2026-12-13',
        durationSec: 900,
        subjectName: 'Bulk Temp B',
      });
      bulkSessionA = sA.data.id;
      bulkSessionB = sB.data.id;

      const bulkDel = await jsonReq<{ deleted: number }>(ctx.baseUrl, 'POST', '/api/activity-sessions/bulk-delete', {
        ids: [bulkSessionA, bulkSessionB],
      });
      assert.equal(bulkDel.status, 200);
      assert.equal(bulkDel.data.deleted, 2);

      const afterDel = await jsonReq<StudySessionRecord[]>(ctx.baseUrl, 'GET', '/api/activity-sessions');
      assert.ok(!afterDel.data.some((s) => s.id === bulkSessionA || s.id === bulkSessionB));

      // Restore bulkSessionA via /api/bin/restore
      const restoreRes = await jsonReq<{ restored: boolean }>(ctx.baseUrl, 'POST', '/api/bin/restore', {
        entityType: 'study_session',
        id: bulkSessionA,
      });
      assert.equal(restoreRes.status, 200);
      assert.equal(restoreRes.data.restored, true);

      // Delete permanently from active list for clean math in next test
      await jsonReq(ctx.baseUrl, 'DELETE', `/api/activity-sessions/${bulkSessionA}`);
    });

    await test('ACT-05: Archive/restore preserves analytics totals & confirmed merge reparents all modules cleanly', async () => {
      // Create temporary category to merge later
      const srcCat = await jsonReq<ActivityCategoryRecord>(ctx.baseUrl, 'POST', '/api/activity-categories', {
        name: 'Lab Experiments',
        color: '#f97316',
        relationshipType: 'project',
      });
      assert.equal(srcCat.status, 201);
      mergeSourceId = srcCat.data.id;

      const sMerged = await jsonReq<StudySessionRecord>(ctx.baseUrl, 'POST', '/api/activity-sessions', {
        activityCategoryId: mergeSourceId,
        date: '2026-12-12',
        durationSec: 1800,
        subjectName: 'Oscilloscope Capture',
      });
      assert.equal(sMerged.status, 201);

      // Archive category -> excluded from active-only query, but historical analytics total still includes its 1800s!
      const archRes = await jsonReq<ActivityCategoryRecord>(
        ctx.baseUrl,
        'POST',
        `/api/activity-categories/${mergeSourceId}/archive`,
        {}
      );
      assert.equal(archRes.status, 200);
      assert.equal(archRes.data.archived, true);

      const activeOnly = await jsonReq<ActivityCategoryRecord[]>(
        ctx.baseUrl,
        'GET',
        '/api/activity-categories?includeArchived=false'
      );
      assert.ok(!activeOnly.data.some((c) => c.id === mergeSourceId));

      const dashWithArchived = await jsonReq<AnalyticsDashboardPayload>(
        ctx.baseUrl,
        'GET',
        '/api/analytics/dashboard?range=custom&from=2026-12-10&to=2026-12-14'
      );
      assert.equal(dashWithArchived.status, 200);
      assert.equal(dashWithArchived.data.dynamicCategories.totalSec, 2400 + 5400 + 1800, 'Archived category history must persist');
      const labRow = dashWithArchived.data.dynamicCategories.categories.find((c) => c.categoryId === mergeSourceId);
      assert.ok(labRow && labRow.seconds === 1800 && labRow.archived === true);

      // Restore archived category
      const restCat = await jsonReq<ActivityCategoryRecord>(
        ctx.baseUrl,
        'POST',
        `/api/activity-categories/${mergeSourceId}/restore`,
        {}
      );
      assert.equal(restCat.status, 200);
      assert.equal(restCat.data.archived, false);

      // Unconfirmed merge must fail with 400 CONFIRMATION_REQUIRED
      const badMerge = await jsonReq<{ error: string }>(ctx.baseUrl, 'POST', '/api/activity-categories/merge', {
        sourceId: mergeSourceId,
        targetId: customParentId,
        confirmed: false,
      });
      assert.equal(badMerge.status, 400);
      assert.equal(badMerge.data.error, 'CONFIRMATION_REQUIRED');

      // Confirmed merge reparents sMerged -> customParentId
      const goodMerge = await jsonReq<{ merged: boolean; movedSessions: number }>(
        ctx.baseUrl,
        'POST',
        '/api/activity-categories/merge',
        {
          sourceId: mergeSourceId,
          targetId: customParentId,
          confirmed: true,
        }
      );
      assert.equal(goodMerge.status, 200);
      assert.equal(goodMerge.data.merged, true);
      assert.equal(goodMerge.data.movedSessions, 1);

      const movedCheck = await jsonReq<StudySessionRecord[]>(ctx.baseUrl, 'GET', '/api/activity-sessions');
      const underTarget = movedCheck.data.filter((s) => s.activityCategoryId === customParentId);
      assert.equal(underTarget.length, 2, 'Expected both Applied Research + merged Lab Experiments session under customParentId');
    });

    await test('ACT-06: Progress Analytics subcategory rollups & custom activity_category targets match without double counting', async () => {
      // Create an activity_minutes target scoped directly to customParentId
      const tgt = await jsonReq<{ id: string; scopeType: string; scopeId: string }>(
        ctx.baseUrl,
        'POST',
        '/api/analytics/targets',
        {
          metric: 'activity_minutes',
          period: 'weekly',
          scopeType: 'activity_category',
          scopeId: customParentId,
          scopeLabel: 'Applied Research',
          targetValue: 60,
          effectiveFrom: '2026-12-01',
        }
      );
      assert.equal(tgt.status, 201);
      assert.equal(tgt.data.scopeType, 'activity_category');
      assert.equal(tgt.data.scopeId, customParentId);

      // Query analytics dashboard across 2026-12-10..2026-12-13 with nowIso inside window
      const dash = await jsonReq<AnalyticsDashboardPayload>(
        ctx.baseUrl,
        'GET',
        '/api/analytics/dashboard?range=custom&from=2026-12-10&to=2026-12-13&nowIso=2026-12-12T12:00:00'
      );
      assert.equal(dash.status, 200);
      assert.equal(dash.data.dynamicCategories.totalSec, 2400 + 5400 + 1800, 'Zero double counting across categories');

      const parentRow = dash.data.dynamicCategories.categories.find((c) => c.categoryId === customParentId);
      assert.ok(parentRow);
      assert.equal(parentRow.seconds, 2400 + 1800);
      assert.equal(parentRow.sessionCount, 2);
      const subRow = parentRow.subcategories.find((s) => s.subcategoryId === customSubId);
      assert.ok(subRow);
      assert.equal(subRow.seconds, 2400);

      // Allocation dynamicSlices sum matches dynamicCategories.totalSec
      const sliceSum = (dash.data.allocation.dynamicSlices || []).reduce((acc, s) => acc + s.seconds, 0);
      assert.equal(sliceSum, dash.data.dynamicCategories.totalSec);

      // Target attainment for Applied Research: (2400 + 1800)/60 = 70 min vs 60 min goal -> 117%
      const tgtRow = dash.data.targets.find((t) => t.target.id === tgt.data.id);
      assert.ok(tgtRow);
      assert.equal(tgtRow.actualValue, 70);
      assert.equal(tgtRow.targetValue, 60);
      assert.ok((tgtRow.attainmentPct || 0) >= 116);
    });

    await test('ACT-07: Pre-v19 SQLite upgrade creates verified pre-migration-v19 backup and backfills legacy kinds', async () => {
      const migTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mig19-'));
      try {
        const initDb = new ProcuratorDatabase(migTmp);
        const paths0 = initDb.paths;
        // Insert a session and planner activity cleanly, then simulate pre-v19 schema
        initDb.db
          .prepare(
            `INSERT INTO study_sessions (
              id, kind, date, duration_sec, scope, subject_name, topic_name, summary, started_at, ended_at, is_manual, created_at
            ) VALUES ('leg-sess-1', 'problem_solving', '2026-12-01', 1200, 'gate', 'Networks', 'TCP', 'Old summary', NULL, NULL, 1, '2026-12-01T10:00:00.000Z')`
          )
          .run();
        initDb.db
          .prepare(
            `INSERT INTO planner_activities (
              id, date, title, tracked_work_kind, state, actual_duration_sec, created_at
            ) VALUES ('leg-act-1', '2026-12-01', 'Solve Gate Set', 'revision', 'scheduled', 0, '2026-12-01T08:00:00.000Z')`
          )
          .run();
        initDb.close();

        // Roll back v19 columns & table
        const raw = new DatabaseSync(paths0.dbPath);
        raw.exec(`
          DROP INDEX IF EXISTS idx_study_sessions_act_cat;
          DROP INDEX IF EXISTS idx_study_sessions_act_subcat;
          DROP INDEX IF EXISTS idx_study_sessions_task;
          DROP TABLE IF EXISTS activity_categories;
          ALTER TABLE study_sessions DROP COLUMN activity_category_id;
          ALTER TABLE study_sessions DROP COLUMN activity_subcategory_id;
          ALTER TABLE study_sessions DROP COLUMN unit_id;
          ALTER TABLE study_sessions DROP COLUMN milestone_id;
          ALTER TABLE study_sessions DROP COLUMN task_id;
          ALTER TABLE study_sessions DROP COLUMN revision_item_id;
          ALTER TABLE study_sessions DROP COLUMN resource_id;
          ALTER TABLE study_sessions DROP COLUMN description;
          ALTER TABLE study_sessions DROP COLUMN updated_at;
          ALTER TABLE active_sessions DROP COLUMN activity_category_id;
          ALTER TABLE active_sessions DROP COLUMN activity_subcategory_id;
          ALTER TABLE active_sessions DROP COLUMN unit_id;
          ALTER TABLE active_sessions DROP COLUMN milestone_id;
          ALTER TABLE active_sessions DROP COLUMN task_id;
          ALTER TABLE active_sessions DROP COLUMN revision_item_id;
          ALTER TABLE active_sessions DROP COLUMN resource_id;
          ALTER TABLE active_sessions DROP COLUMN description;
          ALTER TABLE planner_activities DROP COLUMN activity_category_id;
          ALTER TABLE planner_activities DROP COLUMN activity_subcategory_id;
          ALTER TABLE analytics_targets DROP COLUMN activity_category_id;
          DELETE FROM study_seed_registry WHERE entity_type = 'activity_category';
          DELETE FROM schema_migrations WHERE version >= 19;
        `);
        raw.close();

        // Re-open -> verifies pre-migration-v19 backup + idempotent backfill
        const upgraded = new ProcuratorDatabase(migTmp);
        assert.ok(upgraded.getSchemaVersion() >= 19);

        const preBak = fs.readdirSync(paths0.backupsDir).filter((f) => f.includes('pre-migration-v19'));
        assert.ok(preBak.length >= 1, 'Expected pre-migration-v19 verified backup');
        const bakPayload = JSON.parse(fs.readFileSync(path.join(paths0.backupsDir, preBak[0]), 'utf-8'));
        assert.equal(verifyBackupArchive(bakPayload).valid, true);

        const backfilledSess = upgraded.db
          .prepare('SELECT activity_category_id, description FROM study_sessions WHERE id = ?')
          .get('leg-sess-1') as { activity_category_id: string; description: string };
        assert.equal(backfilledSess.activity_category_id, 'act-cat-problem-solving');
        assert.equal(backfilledSess.description, 'Old summary');

        const backfilledAct = upgraded.db
          .prepare('SELECT activity_category_id FROM planner_activities WHERE id = ?')
          .get('leg-act-1') as { activity_category_id: string };
        assert.equal(backfilledAct.activity_category_id, 'act-cat-revision');

        upgraded.close();
      } finally {
        fs.rmSync(migTmp, { recursive: true, force: true });
      }
    });

    await test('ACT-08: Full Backup/Restore preserves custom activity categories & subcategories without loss', async () => {
      const archive = buildCompleteBackupArchive(ctx.db, 'full');
      const verification = verifyBackupArchive(archive);
      assert.equal(verification.valid, true);
      assert.ok((archive.manifest.tableCounts.activity_categories || 0) >= 6);

      const restDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-act-restore-'));
      try {
        const restDb = new ProcuratorDatabase(restDir);
        restoreBackupArchive(restDb, archive);
        const restoredCustom = restDb.db
          .prepare('SELECT name, color FROM activity_categories WHERE id = ?')
          .get(customParentId) as { name: string; color: string } | undefined;
        assert.ok(restoredCustom);
        assert.equal(restoredCustom.name, 'Applied Research');
        assert.equal(restoredCustom.color, '#14b8a6');
        restDb.close();
      } finally {
        fs.rmSync(restDir, { recursive: true, force: true });
      }
    });

    await test('ACT-09: MCP dynamic activity & analytics tools work and enforce 423 APP_LOCKED when locked', async () => {
      const auth = new McpAuthService(ctx.db, ctx.security);
      const approvals = new McpApprovalService(ctx.db, auth, ctx.security);
      const rt = createMcpRuntime({ store: ctx.db, auth, approvals });
      const tools = createAllMcpTools(rt);
      auth.startServer({ enableHttp: true });

      const { client } = auth.createClient({
        name: 'Activity Analytics Client',
        clientType: 'custom',
        preset: 'full_access',
      });
      const mcpCtx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'req-act-1' };
      const findTool = (n: string) => {
        const t = tools.find((item) => item.name === n);
        assert.ok(t, `Missing expected MCP tool ${n}`);
        return t;
      };

      try {
        const listCats = await findTool('list_activity_categories').handler({}, mcpCtx, rt);
        const listData = listCats.data as { categories: Array<{ id: string; subcategories: Array<{ id: string }> }> };
        assert.ok(listData.categories.some((c) => c.id === customParentId && c.subcategories.some((s) => s.id === customSubId)));

        const started = await findTool('start_activity').handler(
          {
            userIntent: true,
            title: 'MCP Spectrum Review',
            activityCategoryId: customParentId,
            activitySubcategoryId: customSubId,
            subjectId,
            projectId,
          },
          mcpCtx,
          rt
        );
        assert.equal((started.data as { activityCategoryId: string }).activityCategoryId, customParentId);

        const finished = await findTool('finish_activity').handler({ description: 'MCP logged check' }, mcpCtx, rt);
        assert.equal((finished.data as { activityCategoryId: string }).activityCategoryId, customParentId);

        const catSummary = await findTool('get_activity_summary_by_category').handler({ range: 'all' }, mcpCtx, rt);
        assert.ok((catSummary.data as { dynamicCategories: { categories: unknown[] } }).dynamicCategories.categories.length >= 5);

        const histSummary = await findTool('get_activity_history_summary').handler({ range: 'all' }, mcpCtx, rt);
        assert.ok((histSummary.data as { totalSessions: number }).totalSessions >= 3);

        const dailySummary = await findTool('get_daily_weekly_activity_summary').handler(
          { range: 'all', granularity: 'daily' },
          mcpCtx,
          rt
        );
        assert.equal((dailySummary.data as { granularity: string }).granularity, 'daily');

        const linkedSummary = await findTool('get_linked_activity_time').handler({ range: 'all' }, mcpCtx, rt);
        const linkedData = linkedSummary.data as { subjects: Array<{ id: string }>; projects: Array<{ projectId: string }> };
        assert.ok(linkedData.subjects.some((s) => s.id === subjectId));
        assert.ok(linkedData.projects.some((p) => p.projectId === projectId));

        // Verify App Lock enforces HTTP 423 APP_LOCKED across dynamic activity endpoints
        const setupPin = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/setup', {
          pin: '519283',
          confirmPin: '519283',
        });
        assert.equal(setupPin.status, 201);
        const appToken = setupPin.data.appToken;

        const lockRes = await jsonReq(ctx.baseUrl, 'POST', '/api/security/app/lock', {}, { 'x-procurator-app-token': appToken });
        assert.equal(lockRes.status, 200);

        for (const [method, endpoint] of [
          ['GET', '/api/activity-categories'],
          ['GET', '/api/activity-sessions'],
          ['GET', '/api/activity-log/export/csv'],
          ['GET', '/api/analytics/dashboard'],
        ] as const) {
          const lockedRes = await jsonReq<{ error: string }>(ctx.baseUrl, method, endpoint);
          assert.equal(lockedRes.status, 423, `Expected 423 APP_LOCKED on ${method} ${endpoint}`);
          assert.equal(lockedRes.data.error, 'APP_LOCKED');
        }

        // Also verify MCP HTTP endpoint returns 423 when App Lock is active
        const { secretToken } = auth.createClient({
          name: 'HTTP Lock Check Client',
          clientType: 'custom',
          preset: 'read_only',
        });
        const lockedMcp = await jsonReq<{ error?: string }>(
          ctx.baseUrl,
          'POST',
          '/api/mcp',
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
          { Authorization: `Bearer ${secretToken}` }
        );
        assert.equal(lockedMcp.status, 423, 'MCP HTTP endpoint must enforce 423 APP_LOCKED');
      } finally {
        auth.dispose();
      }
    });
  } finally {
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nDynamic Activity Categories & Analytics Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
