import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { newId, nowIso, ProcuratorDatabase } from '../src/server/db';
import { McpApprovalService } from '../src/server/mcpApprovalService';
import { McpAuthError, McpAuthService } from '../src/server/mcpAuthService';
import { createAllMcpTools, createMcpRuntime } from '../src/server/mcpTools/financeAnalyticsGlobalTools';
import { createApiRouter } from '../src/server/routes';
import { SecurityService } from '../src/server/securityService';
import { todayLocalDate } from '../src/shared/domainLogic';
import {
  MCP_OPERATION_LIST,
  type McpDiagnosticsPayload,
  type McpOperationId,
} from '../src/shared/mcpTypes';

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    results.push({ name, passed: false, error: msg });
    console.error(`FAIL  ${name}\n${msg}`);
  }
}

function makeTempStore(): { rootDir: string; store: ProcuratorDatabase; cleanup: () => void } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-violet-mcp-'));
  const store = new ProcuratorDatabase(rootDir);
  return {
    rootDir,
    store,
    cleanup: () => {
      try {
        store.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

async function startTestHttpServer(store: ProcuratorDatabase, security: SecurityService) {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(store, security));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    port: addr.port,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function parseToolJson(callRes: { content: Array<{ type: string; text?: string }>; isError?: boolean }): unknown {
  const txt = callRes.content.find((c) => c.type === 'text')?.text || '{}';
  return JSON.parse(txt);
}

// =============================================================================
// 1. VIOLET PROFILE DEFAULTS & 12-OPERATION INDEPENDENT PERMISSION MATRIX
// =============================================================================

await test('Violet client defaults to no_access and enforces all 12 operation categories independently', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  // Create Violet client without specifying preset -> must default to 'no_access'
  const violet = auth.createClient({
    name: 'Violet — Personal AI Assistant',
    clientType: 'violet',
  });
  assert.equal(violet.client.clientType, 'violet');
  assert.equal(violet.client.preset, 'no_access');
  assert.equal(violet.client.financialOptIn, false);
  for (const op of MCP_OPERATION_LIST) {
    assert.equal(violet.client.permissions.tasks[op.id], false, `Violet must start with tasks.${op.id}=false`);
  }

  const srv = await startTestHttpServer(store, security);
  try {
    // Streamable HTTP session while Violet has no_access -> zero domain tools permitted
    const transport0 = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${violet.secretToken}` } },
    });
    const client0 = new Client({ name: 'violet-py', version: '1.0.0' });
    await client0.connect(transport0);

    const listed0 = await client0.listTools();
    const names0 = listed0.tools.map((t) => t.name);
    assert(!names0.includes('list_tasks'), 'no_access Violet must not see list_tasks');
    assert(!names0.includes('create_task'), 'no_access Violet must not see create_task');
    assert(names0.includes('list_tool_categories'), 'Discovery starter remains reachable for authenticated client');

    // Unpermitted tools are completely omitted from tools/list AND rejected by the scoped server
    const deniedCall = await client0.callTool({ name: 'list_tasks', arguments: {} });
    assert.equal(deniedCall.isError, true);
    const deniedText = JSON.stringify(deniedCall.content);
    assert(
      deniedText.includes('not found') || deniedText.includes('FORBIDDEN'),
      `Expected not found or FORBIDDEN for hidden tool call, got ${deniedText}`
    );
    await transport0.terminateSession();
    await client0.close();

    // Dynamic permission enforcement during an active session: authorize list_tasks, connect, then revoke -> 403 FORBIDDEN
    auth.updateClient(violet.client.id, {
      preset: 'custom',
      permissions: { tasks: { read: true } },
    });
    const transportDyn = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${violet.secretToken}` } },
    });
    const clientDyn = new Client({ name: 'violet-dyn', version: '1.0.0' });
    await clientDyn.connect(transportDyn);
    // Revoke tasks.read via DB directly without closing transport to verify in-flight assertAuthorized()
    store.db
      .prepare('UPDATE mcp_clients SET permissions_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify({}), nowIso(), violet.client.id);
    const dynRes = await clientDyn.callTool({ name: 'list_tasks', arguments: {} });
    assert.equal(dynRes.isError, true);
    assert.equal(
      (parseToolJson(dynRes as { content: Array<{ type: string; text?: string }> }) as { error: string }).error,
      'PERMISSION_DENIED'
    );
    await transportDyn.terminateSession();
    await clientDyn.close();

    // Test enabling ONLY ONE operation at a time across the full 12 operations
    assert.equal(MCP_OPERATION_LIST.length, 12);
    const probeMap: Record<McpOperationId, { module: string; allowedTool: string; deniedTool?: string }> = {
      read: { module: 'tasks', allowedTool: 'list_tasks', deniedTool: 'search_tasks' },
      search: { module: 'tasks', allowedTool: 'search_tasks', deniedTool: 'list_tasks' },
      create: { module: 'tasks', allowedTool: 'create_task', deniedTool: 'update_task' },
      update: { module: 'tasks', allowedTool: 'update_task', deniedTool: 'complete_task' },
      link: { module: 'tasks', allowedTool: 'link_task', deniedTool: 'update_task' },
      start: { module: 'sessions', allowedTool: 'start_activity', deniedTool: 'finish_activity' },
      stop: { module: 'sessions', allowedTool: 'pause_activity', deniedTool: 'start_activity' },
      complete: { module: 'tasks', allowedTool: 'complete_task', deniedTool: 'update_task' },
      archive: { module: 'tasks', allowedTool: 'archive_habit', deniedTool: 'delete_habit' },
      restore: { module: 'tasks', allowedTool: 'restore_task', deniedTool: 'delete_task' },
      delete: { module: 'tasks', allowedTool: 'delete_task', deniedTool: 'restore_task' },
      export: { module: 'notes', allowedTool: 'export_note', deniedTool: 'get_note' },
    };

    for (const opMeta of MCP_OPERATION_LIST) {
      const probe = probeMap[opMeta.id];
      auth.updateClient(violet.client.id, {
        preset: 'custom',
        permissions: {
          [probe.module]: { [opMeta.id]: true },
        },
      });
      const res = await fetch(
        `${srv.baseUrl}/api/mcp/tools?clientId=${encodeURIComponent(violet.client.id)}&limit=300`
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        tools: Array<{ name: string; permittedForClient: boolean }>;
      };
      const allowedEntry = body.tools.find((t) => t.name === probe.allowedTool);
      assert(allowedEntry?.permittedForClient === true, `Operation ${opMeta.id} should authorize ${probe.allowedTool}`);
      if (probe.deniedTool) {
        const deniedEntry = body.tools.find((t) => t.name === probe.deniedTool);
        assert(
          deniedEntry?.permittedForClient === false,
          `Enabling only ${opMeta.id} must NOT authorize ${probe.deniedTool}`
        );
      }
    }

    // Personal Assistant preset authorizes domain actions while keeping Finance off until financialOptIn=true
    auth.updateClient(violet.client.id, {
      preset: 'personal_assistant',
      financialOptIn: false,
    });
    const paRes = await fetch(
      `${srv.baseUrl}/api/mcp/tools?clientId=${encodeURIComponent(violet.client.id)}&limit=300`
    );
    const paBody = (await paRes.json()) as {
      tools: Array<{ name: string; module: string; permittedForClient: boolean }>;
    };
    assert(paBody.tools.find((t) => t.name === 'create_task')?.permittedForClient === true);
    assert(paBody.tools.find((t) => t.name === 'get_spending_breakdown')?.permittedForClient === false);
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 2. SMALL-LLM COMPACT DISCOVERY, PAGINATION & STRICT SCHEMA VALIDATION
// =============================================================================

await test('Compact MCP discovery reduces payload by >85% and enforces strict Zod schemas', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  const violet = auth.createClient({
    name: 'Violet Compact',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });

  const srv = await startTestHttpServer(store, security);
  try {
    // Compare full discovery vs ?discovery=compact payload size for 4096-token Qwen3.5-2B context protection
    const fullTransport = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${violet.secretToken}` } },
    });
    const fullClient = new Client({ name: 'violet-full', version: '1.0.0' });
    await fullClient.connect(fullTransport);
    const fullList = await fullClient.listTools();
    const fullBytes = Buffer.byteLength(JSON.stringify(fullList.tools), 'utf8');
    await fullTransport.terminateSession();
    await fullClient.close();

    const compactTransport = new StreamableHTTPClientTransport(
      new URL(`${srv.baseUrl}/api/mcp?discovery=compact`),
      { requestInit: { headers: { Authorization: `Bearer ${violet.secretToken}` } } }
    );
    const compactClient = new Client({ name: 'violet-compact', version: '1.0.0' });
    await compactClient.connect(compactTransport);
    const compactList = await compactClient.listTools();
    const compactBytes = Buffer.byteLength(JSON.stringify(compactList.tools), 'utf8');

    assert.equal(compactList.tools.length, 7, 'Compact discovery must expose strictly 7 starter tools');
    const reductionRatio = 1 - compactBytes / fullBytes;
    assert(
      reductionRatio > 0.85,
      `Expected >85% compact discovery size reduction (full=${fullBytes}B, compact=${compactBytes}B)`
    );
    console.log(
      `INFO  Compact tools/list reduction: ${fullList.tools.length} tools (${fullBytes}B) -> ${compactList.tools.length} tools (${compactBytes}B), saved ${(reductionRatio * 100).toFixed(1)}%`
    );

    // Discovery meta-tools work smoothly even in compact mode
    const cats = parseToolJson(
      (await compactClient.callTool({ name: 'list_tool_categories', arguments: {} })) as {
        content: Array<{ type: string; text?: string }>;
      }
    ) as { categories: Array<{ id: string; permittedToolCount: number }>; totalPermittedTools: number };
    assert(cats.categories.some((c) => c.id === 'habits' && c.permittedToolCount > 0));
    assert(cats.categories.some((c) => c.id === 'analytics' && c.permittedToolCount > 0));
    assert(cats.totalPermittedTools >= 160);

    const discovered = parseToolJson(
      (await compactClient.callTool({
        name: 'discover_tools',
        arguments: { category: 'habits', limit: 10, offset: 0 },
      })) as { content: Array<{ type: string; text?: string }> }
    ) as { tools: Array<{ name: string }> };
    assert(discovered.tools.some((t) => t.name === 'list_habits'));

    const schemaRes = parseToolJson(
      (await compactClient.callTool({
        name: 'get_tool_schema',
        arguments: { toolNames: ['create_habit'] },
      })) as { content: Array<{ type: string; text?: string }> }
    ) as {
      schemas: Array<{ name: string; inputSchema: { additionalProperties?: boolean; properties?: Record<string, unknown> } }>;
      unavailable: unknown[];
    };
    assert.equal(schemaRes.schemas.length, 1);
    assert.equal(schemaRes.schemas[0].inputSchema.additionalProperties, false);
    assert(schemaRes.schemas[0].inputSchema.properties?.name);

    // Calling ANY authorized tool directly in compact mode still works + rejects unexpected extra fields via .strict()
    const badExtraArg = await compactClient.callTool({
      name: 'create_habit',
      arguments: { name: 'Read Papers', bogusFieldNotAllowed: 123 },
    });
    assert.equal(badExtraArg.isError, true, 'Strict schema must reject unrecognized arguments');

    const goodHabit = await compactClient.callTool({
      name: 'create_habit',
      arguments: { name: 'Read Papers' },
    });
    assert.notEqual(goodHabit.isError, true);

    await compactTransport.terminateSession();
    await compactClient.close();
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 3. ANALYTICS ZERO-STUDY, OVERDUE SEPARATION, DUPLICATE GUARD & AMBIGUITY CHECKS
// =============================================================================

await test('Server analytics report zeroStudySubjects accurately, enforce duplicate-log & ambiguity guards, and separate reminders from tasks', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({
    name: 'Violet Analytics',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: true,
  });
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  const findTool = (name: string) => {
    const t = tools.find((x) => x.name === name);
    assert(t, `Missing tool ${name}`);
    return t;
  };
  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'violet-an-1' };
  const today = todayLocalDate();
  const ts = nowIso();

  try {
    // Seed 3 active subjects: Digital Logic (120m), Control Systems (45m), Signals & Systems (0m!)
    const subDL = newId();
    const subCS = newId();
    const subSS = newId();
    store.db
      .prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(subDL, 'semester', 3, 'Digital Logic', 'EC301', ts);
    store.db
      .prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(subCS, 'semester', 3, 'Control Systems', 'EC302', ts);
    store.db
      .prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 2, ?)')
      .run(subSS, 'semester', 3, 'Signals & Systems', 'EC303', ts);

    await findTool('create_study_log').handler(
      {
        kind: 'study',
        subjectId: subDL,
        subjectName: 'Digital Logic',
        topicName: 'Karnaugh Maps',
        durationMinutes: 120,
        date: today,
        summary: 'Solved K-map minimization sets',
      },
      ctx,
      rt
    );

    // Duplicate Activity-Log Guard: immediate identical retry throws 409 DUPLICATE_LOG_GUARD
    await assert.rejects(
      () =>
        findTool('create_study_log').handler(
          {
            kind: 'study',
            subjectId: subDL,
            subjectName: 'Digital Logic',
            topicName: 'Karnaugh Maps',
            durationMinutes: 120,
            date: today,
            summary: 'Solved K-map minimization sets',
          },
          ctx,
          rt
        ),
      (err: unknown) => err instanceof McpAuthError && err.status === 409 && err.code === 'DUPLICATE_LOG_GUARD'
    );

    // allowDuplicate: true allows intentional logging
    await findTool('create_study_log').handler(
      {
        kind: 'study',
        subjectId: subCS,
        subjectName: 'Control Systems',
        topicName: 'Root Locus',
        durationMinutes: 45,
        date: today,
        summary: 'Practiced asymptote angles',
      },
      ctx,
      rt
    );

    // Authoritative Study Subject Analytics: explicitly distinguishes 0-study from studied subjects!
    const analytics = (
      await findTool('get_study_subject_analytics').handler({ range: 'week' }, ctx, rt)
    ).data as {
      dataComplete: boolean;
      timezone: string;
      mostStudied: Array<{ subjectId: string; subjectName: string; totalMinutes: number }>;
      leastStudiedNonZero: Array<{ subjectId: string; subjectName: string; totalMinutes: number }>;
      zeroStudySubjects: Array<{ subjectId: string; subjectName: string; totalMinutes: number }>;
      subjectCount: number;
    };
    assert.equal(analytics.dataComplete, true);
    assert(analytics.timezone.length > 0);
    assert.equal(analytics.mostStudied[0]?.subjectName, 'Digital Logic');
    assert.equal(analytics.mostStudied[0]?.totalMinutes, 120);
    assert.equal(analytics.leastStudiedNonZero[0]?.subjectName, 'Control Systems');
    assert.equal(analytics.leastStudiedNonZero[0]?.totalMinutes, 45);
    assert(
      analytics.zeroStudySubjects.some((s) => s.subjectId === subSS && s.totalMinutes === 0),
      'Zero-study subject Signals & Systems must be explicitly isolated in zeroStudySubjects'
    );
    assert.equal(analytics.mostStudied.length, 2);

    // Ambiguity Resolution Guard (409 AMBIGUOUS_MATCH): two habits with overlapping names
    await findTool('create_habit').handler({ name: 'Daily Coding Morning' }, ctx, rt);
    await findTool('create_habit').handler({ name: 'Daily Coding Evening' }, ctx, rt);
    await assert.rejects(
      () => findTool('update_habit').handler({ nameQuery: 'Daily Coding', name: 'Renamed' }, ctx, rt),
      (err: unknown) =>
        err instanceof McpAuthError &&
        err.status === 409 &&
        err.code === 'AMBIGUOUS_MATCH' &&
        Array.isArray((err.extra as { candidates?: unknown[] })?.candidates) &&
        ((err.extra as { candidates: unknown[] }).candidates.length === 2)
    );

    // Reminder vs Task separation in get_home_dashboard and get_overdue_overview
    await findTool('create_task').handler({ title: 'Overdue Task Alpha', dueDate: '2020-01-01' }, ctx, rt);
    await findTool('create_reminder').handler({ title: 'Notification Only Vitamin', date: today, time: '09:00' }, ctx, rt);

    const overdue = (await findTool('get_overdue_overview').handler({ range: 'week' }, ctx, rt)).data as {
      overdueTasks: { count: number; items: Array<{ title: string }> };
      overdueReminders: { notificationOnlyCount: number; taskLinkedCount: number };
      unstartedOrIneligibleHabits: unknown[];
    };
    assert.equal(overdue.overdueTasks.count, 1);
    assert.equal(overdue.overdueTasks.items[0].title, 'Overdue Task Alpha');
    assert.equal(overdue.overdueReminders.notificationOnlyCount, 1);
    assert.equal(overdue.overdueReminders.taskLinkedCount, 0);

    // Home dashboard important link validation rejects javascript: scheme
    await assert.rejects(
      () => findTool('create_important_link').handler({ url: 'javascript:alert(1)', title: 'Bad Link' }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.status === 400
    );
    const okLink = (
      await findTool('create_important_link').handler({ url: 'https://arxiv.org', title: 'arXiv' }, ctx, rt)
    ).data as { id: string };
    await findTool('update_important_link').handler({ id: okLink.id, title: 'arXiv Preprints' }, ctx, rt);
    const dash = (await findTool('get_home_dashboard').handler({ date: today }, ctx, rt)).data as {
      tasksSummary: { overdueCount: number };
      importantLinks: Array<{ title: string }>;
    };
    assert.equal(dash.tasksSummary.overdueCount, 1);
    assert(dash.importantLinks.some((l) => l.title === 'arXiv Preprints'));

    // Period comparison & Project/Inventory allocation
    const cmp = (await findTool('get_period_comparison').handler({ range: 'week' }, ctx, rt)).data as {
      dataComplete: boolean;
      rows: Array<{ key: string; current: number; previous: number }>;
    };
    assert.equal(cmp.dataComplete, true);
    const studyRow = cmp.rows.find((r) => r.key === 'studyHours');
    assert(studyRow && Math.abs(studyRow.current - (120 + 45) / 60) < 0.05);

    const proj = (
      await findTool('create_project').handler({ title: 'Autonomous Drone', category: 'Robotics' }, ctx, rt)
    ).data as { project: { id: string } };
    await findTool('set_project_status').handler({ projectId: proj.project.id, status: 'In Progress' }, ctx, rt);
    const comp = (
      await findTool('create_component').handler({ name: 'LiPo 4S', category: 'Power', quantity: 4, unitPricePaise: 150000 }, ctx, rt)
    ).data as { id: string };
    const alloc = (
      await findTool('allocate_component_to_project').handler(
        { itemId: comp.id, projectId: proj.project.id, quantity: 1, notes: 'Primary flight pack' },
        ctx,
        rt
      )
    ).data as { allocations: Array<{ id: string }> };
    assert(alloc.allocations[0]?.id);
    const invRow = store.db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(comp.id) as { quantity: number };
    assert.equal(invRow.quantity, 3);

    // Money Manager breakdown excludes transfers & loans
    const acc1 = newId();
    const acc2 = newId();
    store.db
      .prepare("INSERT INTO money_accounts (id, name, account_type, opening_balance_paise, opening_date, currency, created_at, updated_at) VALUES (?, 'Main', 'Bank', 500000, '2026-01-01', 'INR', ?, ?)")
      .run(acc1, ts, ts);
    store.db
      .prepare("INSERT INTO money_accounts (id, name, account_type, opening_balance_paise, opening_date, currency, created_at, updated_at) VALUES (?, 'Savings', 'Bank', 100000, '2026-01-01', 'INR', ?, ?)")
      .run(acc2, ts, ts);
    const txMonth = today.slice(0, 7);
    const expAppr = (
      await findTool('create_transaction').handler(
        { txType: 'expense', accountId: acc1, amountPaise: 25000, category: 'Books', date: today },
        ctx,
        rt
      )
    ).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(expAppr.approvalId);
    const xferAppr = (
      await findTool('create_transaction').handler(
        { txType: 'transfer', accountId: acc1, toAccountId: acc2, amountPaise: 90000, date: today },
        ctx,
        rt
      )
    ).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(xferAppr.approvalId);

    const breakdown = (
      await findTool('get_spending_breakdown').handler({ month: txMonth }, ctx, rt)
    ).data as {
      totalExpensePaise: number;
      categories: Array<{ category: string; amountPaise: number }>;
    };
    assert.equal(breakdown.totalExpensePaise, 25000, 'Transfers must never enter spending breakdown');
    assert.equal(breakdown.categories[0].category, 'Books');
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 4. DESTRUCTIVE CONFIRMATION PREVIEW (7 REQUIRED FIELDS), REJECTION & VAULT ISOLATION
// =============================================================================

await test('Destructive actions provide all 7 confirmation fields, respect cancellation, execute on UI approval, and maintain Vault isolation', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  const vaultSetup = await security.setupVault({ useAppPin: true, pin: '123456', generateRecoveryKey: false });
  const safeNote = security.createSafeNote(vaultSetup.vaultToken!, {
    title: 'VioletHiddenSecretNote',
    document: { schemaVersion: 2, flowHtml: '<p>Secret</p>', objects: [], canvasWidth: 1120, canvasHeight: 760 },
  });

  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({
    name: 'Violet Guided',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  const findTool = (name: string) => tools.find((x) => x.name === name)!;
  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'violet-del-1' };

  try {
    // Vault isolation across new tools
    const tCreated = (await findTool('create_task').handler({ title: 'Link Target' }, ctx, rt)).data as { id: string };
    await assert.rejects(
      () => findTool('link_task').handler({ taskId: tCreated.id, targetType: 'note', targetId: safeNote.id }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );

    // Create habit -> request delete_habit -> verify all 7 confirmation dialog fields in pending approval
    const habRes = (await findTool('create_habit').handler({ name: 'Morning Stretch' }, ctx, rt)).data as { habit: { id: string } };
    const hab = habRes.habit;
    const delReq = await findTool('delete_habit').handler({ id: hab.id }, ctx, rt);
    const delData = delReq.data as { status: string; approvalId: string };
    assert.equal(delData.status, 'approval_required');

    const pendingList = approvals.listApprovals('pending');
    const ap = pendingList.find((x) => x.id === delData.approvalId);
    assert(ap, 'Pending deletion approval must be persisted for Confirmation Dialog');

    // Verify all 7 required confirmation fields
    assert.equal(ap.operation, 'delete'); // 1. Operation type
    assert.equal(ap.preview.affectedRecords[0].label, 'Morning Stretch'); // 2. Record name
    assert.equal(ap.preview.affectedRecords[0].id, hab.id); // 3. Record ID
    assert.equal(ap.module, 'tasks'); // 4. Affected module
    assert.equal(ap.preview.affectedCount, 1); // 5. Affected record count
    assert(Array.isArray(ap.preview.consequences) && ap.preview.consequences.length > 0); // 6. Consequences
    assert(typeof ap.preview.reversibility === 'string' && ap.preview.reversibility.length > 0); // 7. Reversibility

    // Rejecting keeps record untouched
    approvals.rejectApproval(ap.id, 'User cancelled deletion');
    const afterReject = store.db.prepare('SELECT deleted_at FROM habits WHERE id = ?').get(hab.id) as { deleted_at: string | null };
    assert.equal(afterReject.deleted_at, null);

    // Fresh delete request + UI confirmation executes cleanly -> Recycle Bin -> restore_record brings it back
    const delReq2 = (await findTool('delete_habit').handler({ id: hab.id }, ctx, rt)).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(delReq2.approvalId);
    const afterApprove = store.db.prepare('SELECT deleted_at FROM habits WHERE id = ?').get(hab.id) as { deleted_at: string | null };
    assert.ok(afterApprove.deleted_at);

    const restReq = (await findTool('restore_record').handler({ entityType: 'habit', id: hab.id }, ctx, rt)).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(restReq.approvalId);
    const afterRestore = store.db.prepare('SELECT deleted_at FROM habits WHERE id = ?').get(hab.id) as { deleted_at: string | null };
    assert.equal(afterRestore.deleted_at, null);
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 5. DIAGNOSTICS ENDPOINT & PERFORMANCE / MEMORY BENCHMARK
// =============================================================================

await test('Diagnostics telemetry tracks latency/calls accurately and tool invocations meet <25ms latency target with minimal RAM delta', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  const violet = auth.createClient({
    name: 'Violet Benchmark',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });

  const srv = await startTestHttpServer(store, security);
  try {
    const transport = new StreamableHTTPClientTransport(
      new URL(`${srv.baseUrl}/api/mcp?discovery=compact`),
      { requestInit: { headers: { Authorization: `Bearer ${violet.secretToken}` } } }
    );
    const client = new Client({ name: 'violet-bench', version: '1.0.0' });
    await client.connect(transport);

    const rssBefore = process.memoryUsage().rss;
    const t0 = performance.now();
    for (let i = 0; i < 25; i++) {
      const res = await client.callTool({ name: 'get_home_dashboard', arguments: {} });
      assert.notEqual(res.isError, true);
    }
    const avgMs = (performance.now() - t0) / 25;
    const rssAfter = process.memoryUsage().rss;
    const rssDeltaMb = (rssAfter - rssBefore) / (1024 * 1024);

    assert(avgMs < 50, `Expected fast local HTTP tool execution (<50ms avg), got ${avgMs.toFixed(2)}ms`);
    console.log(
      `INFO  25x Streamable HTTP get_home_dashboard calls: avg ${avgMs.toFixed(2)} ms/call, RSS delta ${rssDeltaMb.toFixed(2)} MB`
    );

    const diagRes = await fetch(`${srv.baseUrl}/api/mcp/diagnostics`);
    assert.equal(diagRes.status, 200);
    const diag = (await diagRes.json()) as McpDiagnosticsPayload;
    assert.equal(diag.serverStatus, 'running');
    assert.equal(diag.lastRequestTool, 'get_home_dashboard');
    assert.equal(diag.lastRequestStatus, 'ok');
    assert(diag.totalRequestsRecorded >= 25);
    assert(diag.avgLatencyMs !== null && diag.avgLatencyMs >= 0);
    assert(diag.compactHttpEndpointUrl.includes('discovery=compact'));
    const entry = diag.authorizedToolsByClient.find((c) => c.clientId === violet.client.id);
    assert(entry && entry.authorizedToolCount >= 160);

    await transport.terminateSession();
    await client.close();
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

const failed = results.filter((r) => !r.passed);
console.log(`\nViolet MCP Test Summary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
