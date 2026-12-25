import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { buildCompleteBackupArchive, restoreBackupArchive, verifyBackupArchive } from '../src/server/backupService';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import { RandomAccessZip } from '../src/server/zipReader';
import type { ProjectRecord } from '../src/shared/types';
import type { ProjectExperiment, ProjectJournalEntry, ProjectTestResult, ProjectVersion } from '../src/shared/projectTypes';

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
  // Tests run synchronous SQLite migrations/backups on the same event loop as
  // this server. On slow Windows runners, an idle fetch keep-alive socket may
  // expire while the loop is blocked, then be reused before the close event
  // is delivered (ECONNRESET). Use fresh connections; never retry mutations.
  app.use((_req, res, next) => {
    res.setHeader('Connection', 'close');
    next();
  });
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

async function binReq(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<{ status: number; buf: Buffer; headers: Headers }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ab = await res.arrayBuffer();
  return { status: res.status, buf: Buffer.from(ab), headers: res.headers };
}

async function main() {
  console.log('\n=== Procurator Desktop: Adaptive Engineering Projects Suite (PROJ-01..PROJ-10) ===\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-proj-adaptive-'));
  const ctx = await startTestServer(tmpDir);

  let combinedProjId = '';
  let hwProjId = '';
  let swProjId = '';
  let invId = '';
  let accId = '';
  let resourceLinkId = '';

  try {
    await test('PROJ-01: Fresh workspace initializes zero fake projects and seeds two-level engineering categories', async () => {
      assert.ok(ctx.db.getSchemaVersion() >= 18);

      const listRes = await jsonReq<ProjectRecord[]>(ctx.baseUrl, 'GET', '/api/projects');
      assert.equal(listRes.status, 200);
      assert.equal(listRes.data.length, 0);

      const catRes = await jsonReq<Array<{ id: string; scope: string; name: string; parentId: string | null }>>(
        ctx.baseUrl,
        'GET',
        '/api/categories?scope=project'
      );
      assert.equal(catRes.status, 200);
      const topNames = catRes.data.filter((c) => !c.parentId).map((c) => c.name);
      assert.ok(topNames.includes('Hardware'), 'Missing top-level Hardware category');
      assert.ok(topNames.includes('Software'), 'Missing top-level Software category');
      assert.ok(topNames.includes('Simulation'), 'Missing top-level Simulation category');

      const hwTop = catRes.data.find((c) => !c.parentId && c.name === 'Hardware');
      assert.ok(hwTop);
      const hwSubs = catRes.data.filter((c) => c.parentId === hwTop.id).map((c) => c.name);
      assert.ok(hwSubs.includes('Embedded Systems'), 'Missing Hardware > Embedded Systems subcategory');
      assert.ok(hwSubs.includes('VLSI'), 'Missing Hardware > VLSI subcategory');
      assert.ok(hwSubs.includes('FPGA'), 'Missing Hardware > FPGA subcategory');
    });

    await test('PROJ-02: Pre-v18 workspace upgrades with verified backup and backfills legacy logs, tools & ideas', async () => {
      const migTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mig18-'));
      try {
        const db0 = new ProcuratorDatabase(migTmp);
        const paths0 = db0.paths;
        const ts = new Date().toISOString();
        const legacyLogs = [
          {
            id: 'leg-log-1',
            date: '2026-10-01',
            description: 'Initial breadboard bring-up passed power-rail checks.',
            experiment: '5V -> 3.3V LDO thermal test',
            result: '41C steady state',
            nextStep: 'Route 2-layer PCB',
            sessionId: null,
          },
        ];
        const legacyTools = [
          {
            id: 'leg-tool-1',
            name: 'STM32F411 BlackPill',
            requiredQty: 2,
            inventoryItemId: null,
            notes: 'Main MCU',
            isSoftware: false,
          },
        ];
        const legacyIdeas = [
          {
            id: 'leg-idea-1',
            kind: 'Problem',
            description: 'SPI flash CS bounce at 24MHz',
            severity: 'Medium',
            status: 'Resolved',
            solution: 'Added 33-ohm series termination',
            date: '2026-10-02',
          },
        ];

        db0.db
          .prepare(
            `INSERT INTO projects (
              id, title, category, objective, requirements, current_stage, status, priority,
              milestones_json, tool_requirements_json, important_links_json, logs_json, ideas_problems_json,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '[]', ?, ?, ?, ?, NULL)`
          )
          .run(
            'leg-proj-1',
            'Legacy Motor Controller',
            'Hardware',
            'Closed-loop BLDC driver',
            '24V 10A stage',
            'Prototype',
            'In Progress',
            'high',
            JSON.stringify(legacyTools),
            JSON.stringify(legacyLogs),
            JSON.stringify(legacyIdeas),
            ts,
            ts
          );
        db0.close();

        // Roll back DB to simulated pre-v18 state
        const raw = new DatabaseSync(paths0.dbPath);
        raw.exec(`
          DROP TABLE IF EXISTS project_domains;
          DROP TABLE IF EXISTS project_subcategories;
          DROP TABLE IF EXISTS project_journal_entries;
          DROP TABLE IF EXISTS project_resource_links;
          DROP TABLE IF EXISTS project_experiments;
          DROP TABLE IF EXISTS project_test_results;
          DROP TABLE IF EXISTS project_versions;
          DROP TABLE IF EXISTS project_report_sections;
          DROP TABLE IF EXISTS project_report_snapshots;
          DROP TABLE IF EXISTS project_activity_events;
          ALTER TABLE projects DROP COLUMN domains_json;
          ALTER TABLE projects DROP COLUMN subcategory_ids_json;
          ALTER TABLE projects DROP COLUMN tags_json;
          ALTER TABLE projects DROP COLUMN tools_used_json;
          ALTER TABLE projects DROP COLUMN ai_methods_json;
          ALTER TABLE projects DROP COLUMN progress_mode;
          ALTER TABLE projects DROP COLUMN manual_progress;
          ALTER TABLE projects DROP COLUMN estimated_budget_paise;
          ALTER TABLE projects DROP COLUMN overview_json;
          ALTER TABLE projects DROP COLUMN domain_specs_json;
          ALTER TABLE projects DROP COLUMN section_config_json;
          ALTER TABLE projects DROP COLUMN last_activity_at;
          ALTER TABLE projects DROP COLUMN archived;
          DELETE FROM schema_migrations WHERE version >= 18;
        `);
        raw.close();

        // Re-open -> verifies pre-migration-v18 backup + idempotent backfill
        const upgraded = new ProcuratorDatabase(migTmp);
        assert.ok(upgraded.getSchemaVersion() >= 18);

        const preBak = fs.readdirSync(paths0.backupsDir).filter((f) => f.includes('pre-migration-v18'));
        assert.ok(preBak.length >= 1, 'Expected pre-migration-v18 verified backup');
        const bakPayload = JSON.parse(fs.readFileSync(path.join(paths0.backupsDir, preBak[0]), 'utf-8'));
        assert.equal(verifyBackupArchive(bakPayload).valid, true);

        const journalCnt = (
          upgraded.db
            .prepare('SELECT COUNT(*) as c FROM project_journal_entries WHERE project_id = ?')
            .get('leg-proj-1') as { c: number }
        ).c;
        assert.equal(journalCnt, 1, 'Legacy work log must backfill into project_journal_entries');

        const resCnt = (
          upgraded.db
            .prepare('SELECT COUNT(*) as c FROM project_resource_links WHERE project_id = ?')
            .get('leg-proj-1') as { c: number }
        ).c;
        assert.equal(resCnt, 1, 'Legacy tool requirement must backfill into project_resource_links');

        const domainRow = upgraded.db
          .prepare('SELECT domain_id FROM project_domains WHERE project_id = ?')
          .get('leg-proj-1') as { domain_id: string } | undefined;
        assert.equal(domainRow?.domain_id, 'hardware');

        upgraded.close();
      } finally {
        fs.rmSync(migTmp, { recursive: true, force: true });
      }
    });

    await test('PROJ-03: Create pure Hardware, pure Software (with secret-leak guard), and combined HW+SW+Sim projects', async () => {
      // 1) Pure Hardware via embedded template + folder presets
      const hwRes = await jsonReq<ProjectRecord>(ctx.baseUrl, 'POST', '/api/projects', {
        title: 'CAN-FD Telemetry Node',
        domains: ['hardware'],
        templateId: 'embedded-prototype',
        subcategoryNames: ['Embedded Systems', 'Digital Logic / VLSI'],
        toolsUsed: ['KiCad 8', 'STM32CubeIDE', 'Vivado'],
        tags: ['embedded', 'vlsi'],
        objective: 'Low-jitter CAN-FD bridge with FPGA timestamping',
        createPresetFolders: true,
      });
      assert.equal(hwRes.status, 201);
      hwProjId = hwRes.data.id;
      assert.deepEqual(hwRes.data.domains, ['hardware']);
      assert.equal(hwRes.data.domainLabel, 'Hardware');

      // Ensure engineering preset folders created
      const foldersRes = await jsonReq<{ folders: Array<{ name: string }> }>(
        ctx.baseUrl,
        'GET',
        `/api/files?ownerType=project&ownerId=${hwProjId}&category=Documents`
      );
      assert.equal(foldersRes.status, 200);
      assert.ok(foldersRes.data.folders.length >= 4, 'Expected preset engineering folders');

      // 2) Pure Software + AI-Assist secret guard
      const swRes = await jsonReq<ProjectRecord>(ctx.baseUrl, 'POST', '/api/projects', {
        title: 'Local Index Daemon',
        domains: ['software'],
        toolsUsed: ['TypeScript', 'Node.js', 'SQLite'],
        tags: ['cli', 'fts5'],
      });
      assert.equal(swRes.status, 201);
      swProjId = swRes.data.id;

      // Attempt saving an OpenAI/GitHub secret inside AI-Assisted prompt log -> must block with 400
      const secretRes = await jsonReq<{ error: string }>(ctx.baseUrl, 'PUT', `/api/projects/${swProjId}`, {
        domainSpecs: {
          software: {
            enableAiMlPanel: false,
            aiAssistLogs: [
              {
                id: 'ai-1',
                date: '2026-12-16',
                toolName: 'Copilot',
                purpose: 'Auth test',
                promptSummary: 'Use key sk-proj-abcdefghijklmnopqrstuvwxyz123456',
                generatedSummary: 'Rejected test',
              },
            ],
          },
        },
      });
      assert.equal(secretRes.status, 400);
      assert.equal(secretRes.data.error, 'SENSITIVE_CREDENTIAL_DETECTED');

      // Valid software version release
      const verRes = await jsonReq<ProjectVersion>(ctx.baseUrl, 'POST', `/api/projects/${swProjId}/versions`, {
        versionTag: 'v0.9.0-rc1',
        domain: 'software',
        title: 'FTS5 incremental watcher',
        summary: 'Zero-copy SQLite WAL batcher',
        commitRef: 'a1b2c3d',
      });
      assert.equal(verRes.status, 201);
      assert.equal(verRes.data.versionTag, 'v0.9.0-rc1');

      // 3) Combined Hardware + Software + Simulation + TinyML Wake-Word project
      const combRes = await jsonReq<ProjectRecord>(ctx.baseUrl, 'POST', '/api/projects', {
        title: 'Edge Wake-Word Coprocessor',
        domains: ['hardware', 'software', 'simulation'],
        subcategoryNames: ['Embedded Systems', 'AI / ML Model', 'SPICE / Circuit'],
        tags: ['Wake-Word', 'TinyML'],
        toolsUsed: ['Python', 'PyTorch', 'STM32', 'LTspice'],
        aiMethods: ['Quantized DS-CNN', 'MFCC Front-End'],
        estimatedBudgetPaise: 150000,
        objective: 'Sub-2mW wake-word detector combining quantized DS-CNN, STM32 firmware, and analog AFE.',
      });
      assert.equal(combRes.status, 201);
      combinedProjId = combRes.data.id;
      assert.equal(combRes.data.domainLabel, 'Hardware + Software + Simulation');
      assert.equal(combRes.data.status, 'Yet to Start');
    });

    await test('PROJ-04: Zero-loss domain switching preserves dormant domain specs, experiments, and bench tests', async () => {
      // Save hardware & AI/ML domain specs on combined project
      const putSpecs = await jsonReq<ProjectRecord>(ctx.baseUrl, 'PUT', `/api/projects/${combinedProjId}`, {
        domainSpecs: {
          hardware: {
            architecture: 'INMP441 I2S mic -> STM32U585',
            pinMappings: 'PA4=SCK, PA6=WS, PA7=SD',
            enableEmbeddedPanel: true,
            embedded: {
              microcontroller: 'STM32U585RIT6',
              firmwareVersion: '1.2.0',
              toolchain: 'arm-none-eabi-gcc',
              pinAssignments: 'I2S1 on Port A',
              protocols: 'I2S / SPI / UART',
              interfaces: 'USB-C CDC',
              memoryNotes: '786 KB SRAM',
            },
          },
          aiml: {
            baseModel: 'DS-CNN-S (int8)',
            datasetSources: 'Google Speech Commands v2',
            trainSplit: '80%',
            valSplit: '10%',
            testSplit: '10%',
            wakeWordMode: true,
            wakeWordConfig: {
              triggerPhrase: 'Hey Procurator',
              sampleRateHz: '16000',
              windowMs: '1000',
              threshold: '0.68',
              targetFar: '< 0.5 / hr',
              targetFrr: '< 2.5%',
            },
            targetMetrics: [
              { id: 'm1', metricName: 'Latency', split: 'benchmark', targetValue: '12', measuredValue: '10.4', unit: 'ms', notes: 'Int8 QAT' },
            ],
          },
          simulation: {
            theory: 'V_out = V_in * (1 + R2/R1)',
            assumptions: 'Linear mic preamp up to 20kHz',
            simulatorName: 'LTspice',
            parameters: [{ id: 'p1', name: 'R_fb', value: '47', unit: 'kOhm', notes: 'Feedback resistor' }],
          },
        },
      });
      assert.equal(putSpecs.status, 200);

      // Add an AI/ML experiment and a Theoretical vs Simulated vs Physical test result
      const expRes = await jsonReq<ProjectExperiment>(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/experiments`, {
        domain: 'aiml',
        title: 'Run 07: Int8 QAT with SpecAugment',
        hypothesis: 'QAT recovers <0.5% accuracy loss from FP32',
        revisionLabel: 'rev-7',
        seedValue: '42',
        status: 'completed',
        outcomeSummary: '97.4% val acc, 0.31 FAR/hr',
      });
      assert.equal(expRes.status, 201);

      const testRes = await jsonReq<ProjectTestResult>(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/tests`, {
        domain: 'simulation',
        testType: 'bench_vs_sim',
        name: 'Preamp Passband Gain',
        conditionLabel: '1 kHz sine, 10 mVpp',
        theoreticalValue: '20.0',
        simulatedValue: '19.8',
        measuredValue: '19.6',
        unit: 'dB',
        instrument: 'Rigol MSO5074',
        status: 'passed',
        prototypeRevision: 'Rev B',
      });
      assert.equal(testRes.status, 201);

      // Remove 'hardware' and 'simulation' domains temporarily -> leave only ['software']
      const stripRes = await jsonReq<ProjectRecord>(ctx.baseUrl, 'PUT', `/api/projects/${combinedProjId}`, {
        domains: ['software'],
      });
      assert.equal(stripRes.status, 200);
      assert.deepEqual(stripRes.data.domains, ['software']);

      // Re-add ['hardware', 'software', 'simulation'] -> hardware embedded specs & sim tests MUST still exist!
      const restoreDomainsRes = await jsonReq<ProjectRecord>(ctx.baseUrl, 'PUT', `/api/projects/${combinedProjId}`, {
        domains: ['hardware', 'software', 'simulation'],
      });
      assert.equal(restoreDomainsRes.status, 200);

      const wsRes = await jsonReq<{
        project: ProjectRecord;
        experiments: ProjectExperiment[];
        tests: ProjectTestResult[];
      }>(ctx.baseUrl, 'GET', `/api/projects/${combinedProjId}/workspace`);
      assert.equal(wsRes.status, 200);
      const specs = wsRes.data.project.domainSpecs as Record<string, Record<string, unknown>>;
      const embedded = specs.hardware.embedded as Record<string, string>;
      assert.equal(embedded.microcontroller, 'STM32U585RIT6');
      assert.equal(wsRes.data.experiments.length, 1);
      assert.equal(wsRes.data.tests.length, 1);
      assert.equal(wsRes.data.tests[0].measuredValue, '19.6');
    });

    await test('PROJ-05: Chronological Engineering Diary stays strictly distinct from System Activity timeline', async () => {
      const e1 = await jsonReq<ProjectJournalEntry>(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/journal`, {
        entryDate: '2026-12-15',
        entryTime: '09:15',
        title: 'Bench power rail bring-up',
        contentMarkdown: '### Morning Check\nMeasured **3.298 V** clean rail with zero ripple.',
        entryType: 'Work Session',
        durationMinutes: 45,
        tags: ['power', 'hardware'],
        prompts: { planned: 'Verify 3.3V buck stability', nextStep: 'Capture I2S clocks' },
      });
      assert.equal(e1.status, 201);

      const e2 = await jsonReq<ProjectJournalEntry>(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/journal`, {
        entryDate: '2026-12-15',
        entryTime: '14:30',
        title: 'I2S DMA ring buffer overflow debugging',
        contentMarkdown: 'Found missing cache invalidate before DMA half-transfer ISR.',
        entryType: 'Debugging',
        durationMinutes: 60,
        tags: ['firmware', 'dma'],
      });
      assert.equal(e2.status, 201);

      // Edit e2 -> revisionCount increments
      const upd = await jsonReq<ProjectJournalEntry>(ctx.baseUrl, 'PUT', `/api/projects/${combinedProjId}/journal/${e2.data.id}`, {
        title: 'I2S DMA ring buffer fix verified',
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.data.revisionCount, 2);

      // Search & filter journal
      const filterRes = await jsonReq<ProjectJournalEntry[]>(
        ctx.baseUrl,
        'GET',
        `/api/projects/${combinedProjId}/journal?entryType=Debugging&q=DMA`
      );
      assert.equal(filterRes.status, 200);
      assert.equal(filterRes.data.length, 1);
      assert.equal(filterRes.data[0].id, e2.data.id);

      // Verify chronological sort order (desc -> 14:30 before 09:15)
      const ws = await jsonReq<{
        journal: ProjectJournalEntry[];
        activityEvents: Array<{ eventType: string; summary: string }>;
      }>(ctx.baseUrl, 'GET', `/api/projects/${combinedProjId}/workspace`);
      assert.equal(ws.status, 200);
      assert.equal(ws.data.journal.length, 2);
      assert.equal(ws.data.journal[0].entryTime, '14:30');
      assert.equal(ws.data.journal[1].entryTime, '09:15');
      // System activity must contain project_created and must NOT mirror raw prose diary entries
      assert.ok(ws.data.activityEvents.some((ev) => ev.eventType === 'project_created'));
      assert.ok(!ws.data.activityEvents.some((ev) => ev.summary.includes('Bench power rail bring-up')));
    });

    await test('PROJ-06: Weighted milestones, progress decoupling from status & integrated time tracking audit', async () => {
      const mPut = await jsonReq<ProjectRecord>(ctx.baseUrl, 'PUT', `/api/projects/${combinedProjId}`, {
        progressMode: 'milestone_derived',
        milestones: [
          { id: 'ms-1', title: 'AFE Schematic & BOM', dueDate: '2026-12-20', completed: true, status: 'completed', weight: 3, sortOrder: 0 },
          { id: 'ms-2', title: 'Enclosures & Acoustic Test', dueDate: '2026-12-28', completed: false, status: 'pending', weight: 1, sortOrder: 1 },
        ],
      });
      assert.equal(mPut.status, 200);
      assert.equal(mPut.data.progressPercent, 75);
      // Status stays 'Yet to Start' unless changed explicitly in Project Settings
      assert.equal(mPut.data.status, 'Yet to Start');

      // Log audited manual engineering time + live project timer
      const manTime = await jsonReq<{ id: string; durationMinutes: number }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/time/manual`,
        { durationMinutes: 50, reason: 'Offline acoustic chamber measurement', domainLabel: 'Hardware' }
      );
      assert.equal(manTime.status, 201);
      assert.equal(manTime.data.durationMinutes, 50);

      const startTimer = await jsonReq(ctx.baseUrl, 'POST', '/api/sessions/start', {
        title: 'Firmware latency benchmark',
        category: 'Project',
        trackedWorkKind: 'project',
        projectId: combinedProjId,
      });
      assert.equal(startTimer.status, 201);
      const stopTimer = await jsonReq(ctx.baseUrl, 'POST', '/api/sessions/finish', { summary: 'Captured 10.4ms mean inference' });
      assert.equal(stopTimer.status, 200);

      const ws = await jsonReq<{
        time: { totalTrackedMinutes: number; sessionCount: number; recentSessions: Array<{ isManual?: boolean }> };
        activityEvents: Array<{ eventType: string }>;
      }>(ctx.baseUrl, 'GET', `/api/projects/${combinedProjId}/workspace`);
      assert.equal(ws.status, 200);
      assert.ok(ws.data.time.totalTrackedMinutes >= 50);
      assert.ok(ws.data.time.sessionCount >= 2);
      assert.ok(ws.data.time.recentSessions.some((s) => s.isManual));
      assert.ok(ws.data.activityEvents.some((e) => e.eventType === 'manual_time_logged'));
    });

    await test('PROJ-07: Unified BOM / Resources links never silently alter inventory; explicit allocate/release works atomically', async () => {
      const invRes = await jsonReq<{ id: string; quantity: number }>(ctx.baseUrl, 'POST', '/api/inventory', {
        name: 'STM32U585RIT6 MCU',
        category: 'Microcontrollers',
        quantity: 10,
        minQuantity: 2,
        unitPricePaise: 42000,
        location: 'Bin A4',
      });
      assert.equal(invRes.status, 201);
      invId = invRes.data.id;

      // Add to project BOM -> inventory quantity MUST remain 10!
      const linkRes = await jsonReq<{ id: string; stockCommitted: boolean }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/resources`,
        {
          domain: 'hardware',
          resourceType: 'component',
          name: 'STM32U585RIT6 MCU',
          inventoryItemId: invId,
          requiredQty: 3,
          unit: 'pcs',
          allocationStatus: 'planned',
        }
      );
      assert.equal(linkRes.status, 201);
      assert.equal(linkRes.data.stockCommitted, false);
      resourceLinkId = linkRes.data.id;

      const checkInv1 = await jsonReq<Array<{ id: string; quantity: number }>>(ctx.baseUrl, 'GET', '/api/inventory');
      assert.equal(checkInv1.data.find((i) => i.id === invId)?.quantity, 10, 'Adding BOM item must NOT mutate inventory stock');

      // Allocate without confirm=true -> blocked 400 CONFIRM_REQUIRED
      const badAlloc = await jsonReq<{ error: string }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/resources/${resourceLinkId}/allocate-stock`,
        { confirm: false, action: 'allocate' }
      );
      assert.equal(badAlloc.status, 400);
      assert.equal(badAlloc.data.error, 'CONFIRM_REQUIRED');

      // Confirmed allocate -> deducts 3 cleanly (10 -> 7)
      const allocOk = await jsonReq<{ inventoryQuantity: number; resource: { stockCommitted: boolean; allocationStatus: string } }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/resources/${resourceLinkId}/allocate-stock`,
        { confirm: true, action: 'allocate' }
      );
      assert.equal(allocOk.status, 200);
      assert.equal(allocOk.data.inventoryQuantity, 7);
      assert.equal(allocOk.data.resource.stockCommitted, true);

      // Confirmed release -> restores 3 cleanly (7 -> 10)
      const relOk = await jsonReq<{ inventoryQuantity: number; resource: { stockCommitted: boolean; allocationStatus: string } }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/resources/${resourceLinkId}/allocate-stock`,
        { confirm: true, action: 'release' }
      );
      assert.equal(relOk.status, 200);
      assert.equal(relOk.data.inventoryQuantity, 10);
      assert.equal(relOk.data.resource.stockCommitted, false);
    });

    await test('PROJ-08: Project Finance links 1:1 with Money Manager (exact paise) and survives project soft-delete', async () => {
      const accRes = await jsonReq<{ id: string }>(ctx.baseUrl, 'POST', '/api/money/accounts', {
        name: 'Lab Operating Card',
        type: 'bank',
        openingBalancePaise: 500000,
      });
      assert.equal(accRes.status, 201);
      accId = accRes.data.id;

      const t1 = await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 12550,
        accountId: accId,
        category: 'Components & Tools',
        title: 'JLCPCB 4-Layer Prototype Order',
        date: '2026-12-15',
        projectId: combinedProjId,
        reimbursable: false,
      });
      assert.equal(t1.status, 201);

      const t2 = await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 4500,
        accountId: accId,
        category: 'Components & Tools',
        title: 'MEMS Mic Breakout Kit',
        date: '2026-12-15',
        projectId: combinedProjId,
        reimbursable: true,
      });
      assert.equal(t2.status, 201);

      const ws = await jsonReq<{
        finance: { estimatedBudgetPaise: number; actualSpentPaise: number; variancePaise: number; reimbursablePaise: number };
      }>(ctx.baseUrl, 'GET', `/api/projects/${combinedProjId}/workspace`);
      assert.equal(ws.status, 200);
      assert.equal(ws.data.finance.estimatedBudgetPaise, 150000);
      assert.equal(ws.data.finance.actualSpentPaise, 17050);
      assert.equal(ws.data.finance.reimbursablePaise, 4500);
      assert.equal(ws.data.finance.variancePaise, 132950);

      // Verify deleting the software project preserves Money Manager transactions if any linked
      await jsonReq(ctx.baseUrl, 'POST', '/api/money/transactions', {
        txType: 'expense',
        amountPaise: 1999,
        accountId: accId,
        category: 'Education',
        title: 'Temp license',
        date: '2026-12-15',
        projectId: swProjId,
      });
      await jsonReq(ctx.baseUrl, 'DELETE', `/api/projects/${swProjId}`);
      const txList = await jsonReq<Array<{ title: string; amountPaise: number }>>(
        ctx.baseUrl,
        'GET',
        '/api/money/transactions?limit=50'
      );
      assert.ok(txList.data.some((tx) => tx.title === 'Temp license' && tx.amountPaise === 1999));
    });

    await test('PROJ-09: Living Report, snapshots, offline DOCX OOXML, Portable Archive ZIP & FTS5 search', async () => {
      // Save editable Conclusion section (never overwritten by auto-summary)
      const conclRes = await jsonReq<{ narrativeMarkdown: string }>(
        ctx.baseUrl,
        'PUT',
        `/api/projects/${combinedProjId}/report-sections/conclusion`,
        {
          title: 'Conclusion & Future Work',
          narrativeMarkdown: 'Quantized DS-CNN hits 10.4ms on STM32U585. Next sprint will seal the acoustic baffle.',
        }
      );
      assert.equal(conclRes.status, 200);

      // Generate live report markdown in archival mode
      const repRes = await jsonReq<{ markdown: string }>(
        ctx.baseUrl,
        'GET',
        `/api/projects/${combinedProjId}/report?mode=archival`
      );
      assert.equal(repRes.status, 200);
      assert.ok(repRes.data.markdown.includes('Edge Wake-Word Coprocessor'));
      assert.ok(repRes.data.markdown.includes('Hey Procurator'));
      assert.ok(repRes.data.markdown.includes('Quantized DS-CNN hits 10.4ms on STM32U585'));
      assert.ok(repRes.data.markdown.includes('_Not recorded_'), 'Missing empty-field marker');

      // Save dated snapshot
      const snapRes = await jsonReq<{ id: string; title: string }>(
        ctx.baseUrl,
        'POST',
        `/api/projects/${combinedProjId}/report/snapshots`,
        { title: 'Baseline Milestone Snapshot', mode: 'detailed' }
      );
      assert.equal(snapRes.status, 201);

      // Export offline DOCX and verify valid OOXML ZIP container
      const docxRes = await binReq(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/report/export`, {
        format: 'docx',
        mode: 'detailed',
      });
      assert.equal(docxRes.status, 200);
      assert.equal(docxRes.buf.subarray(0, 2).toString('utf8'), 'PK');
      const docxPath = path.join(tmpDir, 'test-report.docx');
      fs.writeFileSync(docxPath, docxRes.buf);
      const docxZip = RandomAccessZip.open(docxPath);
      const docxEntryNames = docxZip.entries.map((e) => e.name);
      assert.ok(docxEntryNames.includes('[Content_Types].xml'));
      assert.ok(docxEntryNames.includes('_rels/.rels'));
      assert.ok(docxEntryNames.includes('word/document.xml'));
      const docXml = (await docxZip.readEntryBuffer('word/document.xml')).toString('utf8');
      assert.ok(docXml.includes('Edge Wake-Word Coprocessor'));

      // Attach a non-vault managed file directly to test archive inclusion
      const sampleFileBytes = Buffer.from('%PDF-1.4\n%Procurator Test Spec\n', 'utf-8');
      const relKey = 'projects-test-spec.pdf';
      fs.writeFileSync(path.join(ctx.paths.filesDir, relKey), sampleFileBytes);
      ctx.db.db
        .prepare(
          `INSERT INTO managed_files (
            id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes,
            storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at
          ) VALUES (?, 'project', ?, 'Documents', NULL, 'afe-schematic.pdf', 'application/pdf', ?, ?, 'deadbeef', 0, '[]', ?, ?, NULL)`
        )
        .run('proj-file-1', combinedProjId, sampleFileBytes.length, relKey, new Date().toISOString(), new Date().toISOString());

      // Export Portable Project Archive ZIP
      const zipRes = await binReq(ctx.baseUrl, 'POST', `/api/projects/${combinedProjId}/archive/export`, {
        includeAllFiles: true,
      });
      assert.equal(zipRes.status, 200);
      const archPath = path.join(tmpDir, 'test-archive.zip');
      fs.writeFileSync(archPath, zipRes.buf);
      const archZip = RandomAccessZip.open(archPath);
      const archNames = archZip.entries.map((e) => e.name);
      assert.ok(archNames.some((n) => n.endsWith('/manifest.json')));
      assert.ok(archNames.some((n) => n.endsWith('/report.md')));
      assert.ok(archNames.some((n) => n.endsWith('/report.docx')));
      assert.ok(archNames.some((n) => n.endsWith('/files/afe-schematic.pdf')));

      // Verify FTS5 Global Search indexes new adaptive domains, tags & journal
      const searchRes = await jsonReq<{ results: Array<{ entityId: string; module: string }> }>(
        ctx.baseUrl,
        'GET',
        '/api/search?q=Coprocessor&format=v2&refresh=1'
      );
      assert.equal(searchRes.status, 200);
      assert.ok(searchRes.data.results.some((r) => r.module === 'projects' && r.entityId === combinedProjId));
    });

    await test('PROJ-10: Backup & Restore preserves all normalized project_* tables, and PIN Lock enforces 423 APP_LOCKED', async () => {
      // 1) Full v2 Backup + Restore round-trip
      const archive = buildCompleteBackupArchive(ctx.db, 'full');
      const verify = verifyBackupArchive(archive);
      assert.equal(verify.valid, true);
      assert.ok((archive.manifest.tableCounts.project_journal_entries || 0) >= 2);
      assert.ok((archive.manifest.tableCounts.project_experiments || 0) >= 1);
      assert.ok((archive.manifest.tableCounts.project_test_results || 0) >= 1);
      assert.ok((archive.manifest.tableCounts.project_report_snapshots || 0) >= 1);

      const restDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-proj-restore-'));
      try {
        const restDb = new ProcuratorDatabase(restDir);
        restoreBackupArchive(restDb, archive);
        const restoredExpCount = (
          restDb.db
            .prepare('SELECT COUNT(*) as c FROM project_experiments WHERE project_id = ?')
            .get(combinedProjId) as { c: number }
        ).c;
        assert.equal(restoredExpCount, 1);
        restDb.close();
      } finally {
        fs.rmSync(restDir, { recursive: true, force: true });
      }

      // 2) PIN Application Lock enforcement across adaptive project endpoints
      const setupPin = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/setup', {
        pin: '482917',
        confirmPin: '482917',
      });
      assert.equal(setupPin.status, 201);
      const token = setupPin.data.appToken;

      const lockRes = await jsonReq(ctx.baseUrl, 'POST', '/api/security/app/lock', {}, { 'x-procurator-app-token': token });
      assert.equal(lockRes.status, 200);

      for (const ep of [
        ['GET', `/api/projects/${combinedProjId}/workspace`],
        ['GET', `/api/projects/${combinedProjId}/report`],
        ['POST', `/api/projects/${combinedProjId}/report/export`],
        ['POST', `/api/projects/${combinedProjId}/archive/export`],
      ] as const) {
        const lockedResp = await jsonReq<{ error: string }>(ctx.baseUrl, ep[0], ep[1], ep[0] === 'POST' ? {} : undefined);
        assert.equal(lockedResp.status, 423, `Expected 423 APP_LOCKED on ${ep[0]} ${ep[1]}`);
        assert.equal(lockedResp.data.error, 'APP_LOCKED');
      }

      // Re-unlock with PIN -> returns 200 OK
      const unlockRes = await jsonReq<{ appToken: string }>(ctx.baseUrl, 'POST', '/api/security/app/unlock', {
        pin: '482917',
      });
      assert.equal(unlockRes.status, 200);
      const unlockedWs = await jsonReq(
        ctx.baseUrl,
        'GET',
        `/api/projects/${combinedProjId}/workspace`,
        undefined,
        { 'x-procurator-app-token': unlockRes.data.appToken }
      );
      assert.equal(unlockedWs.status, 200);
    });
  } finally {
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nAdaptive Projects Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
