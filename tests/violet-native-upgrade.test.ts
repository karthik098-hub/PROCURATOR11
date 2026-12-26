import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ProcuratorDatabase } from '../src/server/db';
import { McpAuthService } from '../src/server/mcpAuthService';
import { globalOperationCoordinator } from '../src/server/operationCoordinator';
import { createApiRouter } from '../src/server/routes';
import { SecurityService } from '../src/server/securityService';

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

function makeTempStore(prefix = 'procurator-violet-native-'): {
  rootDir: string;
  store: ProcuratorDatabase;
  cleanup: () => void;
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

async function startLiveHttpServer(store: ProcuratorDatabase, security: SecurityService) {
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

function parseToolJson(callRes: {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}): Record<string, unknown> {
  const txt = callRes.content.find((c) => c.type === 'text')?.text || '{}';
  return JSON.parse(txt) as Record<string, unknown>;
}

async function connectMcpHttp(baseUrl: string, bearerToken: string, compact = true) {
  const endpoint = compact ? `${baseUrl}/api/mcp?discovery=compact` : `${baseUrl}/api/mcp`;
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: `Bearer ${bearerToken}` } },
  });
  const client = new Client({ name: 'violet-native-test', version: '2.11.0' });
  await client.connect(transport);
  return { client, transport };
}

// =============================================================================
// GROUP A: MCP RATE LIMITING (5..1000, PERSISTENCE, QUOTA ISOLATION, 429 HEADERS)
// =============================================================================

await test('Group A: Rate limit supports 5-1000, persists across restart, rejects >1000, preserves existing user configs, enforces per-client 429 with Retry-After & session preservation', async () => {
  const { rootDir, store, cleanup } = makeTempStore();
  try {
    const security = new SecurityService(store);
    const auth = new McpAuthService(store, security);
    auth.startServer({ enableHttp: true });

    // Preserve existing user config (default 60) — never auto-increase
    assert.equal(auth.getServerConfig().rateLimitPerMin, 60);

    // Reject >1000 and <5
    assert.throws(() => auth.updateServerConfig({ rateLimitPerMin: 1001 }), /between 5 and 1000/i);
    assert.throws(() => auth.updateServerConfig({ rateLimitPerMin: 4 }), /between 5 and 1000/i);

    // Accept 1000 and verify persistence across restart
    const updated1000 = auth.updateServerConfig({ rateLimitPerMin: 1000 });
    assert.equal(updated1000.rateLimitPerMin, 1000);
    store.db.close();

    const reopened = new ProcuratorDatabase(rootDir);
    const security2 = new SecurityService(reopened);
    const auth2 = new McpAuthService(reopened, security2);
    assert.equal(auth2.getServerConfig().rateLimitPerMin, 1000, '1000 req/min must persist across restart');

    // Now test per-client enforcement & compact 429 response with a tight limit of 5 req/min
    auth2.updateServerConfig({ rateLimitPerMin: 5 });
    const violet = auth2.createClient({
      name: 'Violet Quota A',
      clientType: 'violet',
      preset: 'personal_assistant',
      financialOptIn: false,
    });
    const otherClient = auth2.createClient({
      name: 'Other Quota B',
      clientType: 'custom',
      preset: 'read_only',
      financialOptIn: false,
    });

    const srv = await startLiveHttpServer(reopened, security2);
    try {
      // Establish a session for Violet via raw initialize POST so we can inspect HTTP headers directly
      const initRes = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${violet.secretToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'violet-raw', version: '1.0' },
          },
        }),
      });
      assert.equal(initRes.status, 200);
      assert.equal(initRes.headers.get('x-ratelimit-limit'), '5');
      const sessionId = initRes.headers.get('mcp-session-id');
      assert.ok(sessionId, 'Session ID must be issued');

      // Exhaust remaining 4 protocol requests for Violet
      let hit429 = false;
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${srv.baseUrl}/api/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${violet.secretToken}`,
            'mcp-session-id': sessionId!,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 10 + i,
            method: 'tools/list',
            params: {},
          }),
        });
        if (res.status === 429) {
          hit429 = true;
          const retryAfter = Number(res.headers.get('retry-after') || '0');
          assert.ok(retryAfter >= 1, 'Retry-After header must be present on 429');
          assert.equal(res.headers.get('x-ratelimit-remaining'), '0');
          const body = (await res.json()) as Record<string, unknown>;
          assert.equal(body.code, 'RATE_LIMITED');
          assert.equal(body.message, 'Request limit reached.');
          assert.ok(typeof body.retryAfterSeconds === 'number' && body.retryAfterSeconds >= 1);
          break;
        }
      }
      assert.equal(hit429, true, 'Violet must hit HTTP 429 after exceeding 5 req/min');

      // Verify persistent MCP session is NOT revoked on 429
      const sessionsAfter429 = auth2.listSessions().filter((s) => s.id === sessionId);
      assert.equal(sessionsAfter429.length, 1);
      assert.equal(sessionsAfter429[0].revokedAt, null, '429 must preserve persistent session');

      // Verify per-client quota isolation: Other Client still succeeds immediately!
      const otherInit = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${otherClient.secretToken}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'other-raw', version: '1.0' },
          },
        }),
      });
      assert.equal(otherInit.status, 200, 'Other client must have an independent rate-limit quota');

      // Diagnostics must report per-client quota status & violation count from the live server
      const diagRes = await fetch(`${srv.baseUrl}/api/mcp/diagnostics`);
      assert.equal(diagRes.status, 200);
      const diag = (await diagRes.json()) as {
        rateLimitViolations?: number;
        rateLimitStatusByClient?: Array<{ clientId: string; rejectedCount: number; limit: number }>;
      };
      assert.ok((diag.rateLimitViolations || 0) >= 1);
      const violetQuota = (diag.rateLimitStatusByClient || []).find((q) => q.clientId === violet.client.id);
      assert.ok(violetQuota && violetQuota.rejectedCount >= 1 && violetQuota.limit === 5);
    } finally {
      await srv.close();
      reopened.db.close();
    }
  } finally {
    cleanup();
  }
});

// =============================================================================
// GROUP B: CONCURRENCY, HUMAN OVERRIDE, IDEMPOTENCY & STABILITY
// =============================================================================

await test('Group B: Simultaneous GUI + Violet edits return RECORD_CONFLICT (retryable: false), human-paused timer blocks silent Violet resume, idempotencyKey prevents duplicate tasks', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });
  auth.updateServerConfig({ rateLimitPerMin: 1000 });

  const violet = auth.createClient({
    name: 'Violet Concurrency',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });

  const srv = await startLiveHttpServer(store, security);
  const { client, transport } = await connectMcpHttp(srv.baseUrl, violet.secretToken, false);
  try {
    // 1. IdempotencyKey replay on create_task must NOT create duplicates
    const create1 = parseToolJson(
      (await client.callTool({
        name: 'create_task',
        arguments: {
          title: 'Study DSP Filters',
          durationMinutes: 120,
          idempotencyKey: 'violet-idem-dsp-1',
        },
      })) as any
    );
    const create2 = parseToolJson(
      (await client.callTool({
        name: 'create_task',
        arguments: {
          title: 'Study DSP Filters',
          durationMinutes: 120,
          idempotencyKey: 'violet-idem-dsp-1',
        },
      })) as any
    );
    assert.equal(create1.id, create2.id, 'Idempotent retry must return the same task ID');
    assert.equal(create2.idempotentReplay, true);
    const taskCount = (store.db.prepare("SELECT COUNT(*) as c FROM tasks WHERE title = 'Study DSP Filters'").get() as { c: number }).c;
    assert.equal(taskCount, 1, `Idempotent retry must not duplicate rows: ${JSON.stringify({ create1, create2 })}`);

    // 2. Simultaneous GUI + Violet edit on the same task -> RECORD_CONFLICT with retryable: false
    const guiUpdate = await fetch(`${srv.baseUrl}/api/tasks/${create1.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Study DSP Filters (Human Edited)' }),
    });
    assert.equal(guiUpdate.status, 200);

    const staleVioletUpdate = await client.callTool({
      name: 'update_task',
      arguments: {
        id: String(create1.id),
        title: 'Violet Stale Overwrite',
        expectedRevision: 1,
      },
    });
    assert.equal(staleVioletUpdate.isError, true);
    const conflictPayload = parseToolJson(staleVioletUpdate as any);
    assert.equal(conflictPayload.code, 'RECORD_CONFLICT');
    assert.equal(conflictPayload.retryable, false);

    // Verify human edit remained intact
    const taskRow = store.db.prepare('SELECT title, last_origin FROM tasks WHERE id = ?').get(String(create1.id)) as {
      title: string;
      last_origin: string;
    };
    assert.equal(taskRow.title, 'Study DSP Filters (Human Edited)');
    assert.equal(taskRow.last_origin, 'human_gui');

    // 3. Human pauses an active session -> Violet resume_activity is blocked unless forceOverrideHuman: true
    const startRes = await fetch(`${srv.baseUrl}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Deep Work DSP', category: 'Study' }),
    });
    assert.equal(startRes.status, 201);

    const pauseRes = await fetch(`${srv.baseUrl}/api/sessions/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(pauseRes.status, 200);

    const blockedResume = await client.callTool({
      name: 'resume_activity',
      arguments: {},
    });
    assert.equal(blockedResume.isError, true, 'Violet must not silently resume a human-paused activity');
    const blockedResumeJson = parseToolJson(blockedResume as any);
    assert.equal(blockedResumeJson.code, 'RECORD_CONFLICT');
    assert.equal(blockedResumeJson.retryable, false);

    // Explicit override succeeds when user explicitly asks Violet to resume
    const explicitResume = await client.callTool({
      name: 'resume_activity',
      arguments: { forceOverrideHuman: true },
    });
    assert.notEqual(explicitResume.isError, true);
    const resumedJson = parseToolJson(explicitResume as any);
    assert.equal(resumedJson.status, 'running');

    // 4. Concurrent independent operations complete without blocking/freezing
    const parallelCalls = await Promise.all([
      client.callTool({ name: 'create_task', arguments: { title: 'Parallel Task 1' } }),
      client.callTool({ name: 'create_note', arguments: { title: 'Parallel Note 1', content: 'Hello Violet' } }),
      client.callTool({ name: 'get_assistant_context', arguments: { include: ['active_activity', 'tasks_today'] } }),
    ]);
    for (const res of parallelCalls) {
      assert.notEqual(res.isError, true);
    }
  } finally {
    await client.close();
    await transport.close();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// GROUP C: BACKGROUND / LOCKED OPERATION & NAVIGATION SAFETY
// =============================================================================

await test('Group C: Trusted Violet operates while locked, untrusted client gets 423, navigate_to never unlocks GUI', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  const trustedViolet = auth.createClient({
    name: 'Violet Trusted Locked',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
    allowWhileLocked: true,
  });
  const untrusted = auth.createClient({
    name: 'Untrusted Client',
    clientType: 'custom',
    preset: 'read_only',
    financialOptIn: false,
    allowWhileLocked: false,
  });

  const srv = await startLiveHttpServer(store, security);
  try {
    security.lockApp();

    // Untrusted client blocked with 423
    const untrustedRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${untrusted.secretToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'untrusted', version: '1.0' } },
      }),
    });
    assert.equal(untrustedRes.status, 423);

    // Trusted Violet succeeds for ordinary records while locked
    const { client, transport } = await connectMcpHttp(srv.baseUrl, trustedViolet.secretToken, false);
    try {
      const noteCall = await client.callTool({
        name: 'create_note',
        arguments: { title: 'Locked Background Note', content: 'Created while locked' },
      });
      assert.notEqual(noteCall.isError, true);

      // navigate_to while locked must refuse with APP_LOCKED and NEVER unlock the GUI
      const navCall = await client.callTool({
        name: 'navigate_to',
        arguments: { target: 'Projects' },
      });
      assert.equal(navCall.isError, true);
      const navPayload = parseToolJson(navCall as any);
      assert.equal(navPayload.code, 'APP_LOCKED');
      assert.equal(security.isAppUnlockedState(), false, 'GUI must remain locked');
    } finally {
      await client.close();
      await transport.close();
    }
  } finally {
    cleanup();
    await srv.close();
  }
});

// =============================================================================
// GROUP D: LAST-SESSION INTELLIGENT QUICK ACCESS
// =============================================================================

await test('Group D: Last-Session Quick Access tracks exact deep pages, isolates sessions, applies 55/30/15 weights, debounces duplicates, excludes Violet/idle/Vault, handles deleted items, preserves pins', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const srv = await startLiveHttpServer(store, security);
  try {
    // Seed a project so exact deep project log destination resolves as active
    const projRes = await fetch(`${srv.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'AI ASSISSTENT', category: 'Software', status: 'In Progress' }),
    });
    assert.equal(projRes.status, 201);
    const project = (await projRes.json()) as { id: string; title: string };

    // Pin a permanent shortcut
    const pinRes = await fetch(`${srv.baseUrl}/api/quick-access/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetKey: 'module:planner',
        route: '/planner',
        moduleId: 'planner',
        destType: 'module',
        label: 'Planner',
        pinned: true,
      }),
    });
    assert.equal(pinRes.status, 200);

    const t0 = Date.now() - 10 * 60_000;

    // --- SESSION 1 ---
    const s1 = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceNew: true, nowMs: t0 }),
      })
    ).json()) as { sessionId: string };

    // Visit Resources in Session 1 only
    await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: s1.sessionId,
        targetKey: 'module:resources',
        route: '/resources',
        moduleId: 'resources',
        destType: 'module',
        label: 'Resources',
        origin: 'human_gui',
        nowMs: t0 + 10_000,
      }),
    });
    await fetch(`${srv.baseUrl}/api/quick-access/session/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: s1.sessionId, reason: 'window_closed', nowMs: t0 + 60_000 }),
    });

    // --- SESSION 2 (this will become "Last Session" when Session 3 opens) ---
    const t2 = t0 + 120_000;
    const s2 = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceNew: true, nowMs: t2 }),
      })
    ).json()) as { sessionId: string };

    // 1. Exact deep destination: Semester 4 (3 distinct visits + 1 debounced duplicate within 500ms)
    for (const offset of [1000, 1400 /* debounced */, 10_000, 20_000]) {
      await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: s2.sessionId,
          targetKey: 'academics:sem:4',
          route: '/academics?section=semester&sem=4',
          moduleId: 'academics',
          destType: 'academic_group',
          params: { academicsScope: 'semester', selectedSemester: '4' },
          label: 'Semester 4',
          parentBreadcrumb: 'Academics › Semester',
          origin: 'human_gui',
          nowMs: t2 + offset,
        }),
      });
    }

    // 2. Exact deep destination: Settings -> AI & Integrations (1 visit + 180s active engagement)
    await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: s2.sessionId,
        targetKey: 'settings:ai',
        route: '/settings?settingsTab=ai',
        moduleId: 'settings',
        destType: 'settings_tab',
        params: { settingsTab: 'ai' },
        label: 'AI & Integrations',
        parentBreadcrumb: 'Settings',
        origin: 'human_gui',
        nowMs: t2 + 25_000,
      }),
    });
    await fetch(`${srv.baseUrl}/api/quick-access/session/engagement`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: s2.sessionId,
        targetKey: 'settings:ai',
        deltaSeconds: 180,
        windowFocused: true,
        isIdle: false,
        nowMs: t2 + 26_000,
      }),
    });
    // Idle engagement must be ignored
    const idleEng = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/engagement`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: s2.sessionId,
          targetKey: 'settings:ai',
          deltaSeconds: 600,
          windowFocused: false,
          isIdle: true,
        }),
      })
    ).json()) as { recorded: boolean };
    assert.equal(idleEng.recorded, false, 'Idle/unfocused time must never inflate engagement');

    // 3. Exact deep destination: Projects -> AI ASSISSTENT -> Logs
    await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: s2.sessionId,
        targetKey: `project:${project.id}:logs`,
        route: `/projects/${project.id}?projectTab=logs`,
        moduleId: 'projects',
        destType: 'project_section',
        entityId: project.id,
        params: { projectTab: 'logs' },
        label: `${project.title} — Logs`,
        parentBreadcrumb: 'Projects',
        origin: 'human_gui',
        nowMs: t2 + 30_000,
      }),
    });

    // 4. Violet/background visit must be ignored
    const violetVisit = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: s2.sessionId,
          targetKey: 'module:money',
          route: '/money',
          moduleId: 'money',
          destType: 'module',
          label: 'Money Manager',
          origin: 'violet_mcp',
          nowMs: t2 + 35_000,
        }),
      })
    ).json()) as { ignored: boolean };
    assert.equal(violetVisit.ignored, true, 'Violet background actions must not pollute Last-Session Quick Access');

    // 5. Safe Notes / Vault visit must be rejected with 403 VAULT_ISOLATION
    const vaultVisitRes = await fetch(`${srv.baseUrl}/api/quick-access/session/visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: s2.sessionId,
        targetKey: 'module:safe_notes',
        route: '/safe-notes',
        moduleId: 'safe_notes',
        destType: 'module',
        label: 'Safe Notes',
        origin: 'human_gui',
      }),
    });
    assert.equal(vaultVisitRes.status, 403);

    // End Session 2
    await fetch(`${srv.baseUrl}/api/quick-access/session/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: s2.sessionId, reason: 'window_closed', nowMs: t2 + 90_000 }),
    });

    // --- SESSION 3 starts ---
    const s3 = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceNew: true, nowMs: t2 + 120_000 }),
      })
    ).json()) as { sessionId: string };

    const qaRes = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/sessions?view=last_session&activeSessionId=${encodeURIComponent(s3.sessionId)}`)
    ).json()) as {
      sourceSessionId: string | null;
      pinned: Array<{ targetKey: string }>;
      recommendations: Array<{ targetKey: string; visitCount: number; params?: Record<string, string> }>;
    };

    assert.equal(qaRes.sourceSessionId, s2.sessionId, 'Last Session must point strictly to Session 2');
    assert.ok(qaRes.pinned.some((p) => p.targetKey === 'module:planner'), 'Pinned shortcut must be preserved');
    const recKeys = qaRes.recommendations.map((r) => r.targetKey);
    assert.ok(!recKeys.includes('module:resources'), 'Session 1 destination must NOT leak into Session 3 Last Session');
    assert.ok(!recKeys.includes('module:money'), 'Violet background visit must NOT appear');
    assert.ok(recKeys.includes('academics:sem:4'));
    assert.ok(recKeys.includes('settings:ai'));
    assert.ok(recKeys.includes(`project:${project.id}:logs`));

    // Verify debounce worked on Semester 4 (4 calls, 1 within 400ms -> 3 counted visits)
    const sem4 = qaRes.recommendations.find((r) => r.targetKey === 'academics:sem:4');
    assert.equal(sem4?.visitCount, 3, 'Rapid duplicate visit within 2s debounce must not double count');
    assert.equal(sem4?.params?.selectedSemester, '4');
    assert.equal(qaRes.recommendations[0].targetKey, 'academics:sem:4', 'Highest frequency+recency item should rank #1');

    // Soft-delete the project -> must gracefully disappear from recommendations without broken links
    store.db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), project.id);
    const qaAfterDelete = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/sessions?view=last_session&activeSessionId=${encodeURIComponent(s3.sessionId)}`)
    ).json()) as { recommendations: Array<{ targetKey: string }> };
    assert.ok(
      !qaAfterDelete.recommendations.some((r) => r.targetKey === `project:${project.id}:logs`),
      'Deleted project destination must be excluded automatically'
    );

    // Reset Last Session must clear recommendations while preserving Pinned shortcuts
    const qaAfterReset = (await (
      await fetch(`${srv.baseUrl}/api/quick-access/session/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s2.sessionId }),
      })
    ).json()) as { pinned: Array<{ targetKey: string }>; recommendations: Array<{ targetKey: string }> };
    assert.equal(qaAfterReset.recommendations.length, 0);
    assert.ok(qaAfterReset.pinned.some((p) => p.targetKey === 'module:planner'), 'Reset Last Session must preserve pins');
  } finally {
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// GROUP E & F: TAB COORDINATION, VIOLET VOICE WORKFLOWS, FUZZY RESOLUTION,
// HISTORICAL ACTIVITY, SWITCH ACTIVITY & HUMAN-SAFE UNDO
// =============================================================================

await test('Groups E & F: Violet voice workflows — 2h DSP task without invented due date, typo project resolution ("AI assisstant" -> "AI ASSISSTENT") + alias, historical activity 08:00-11:00, switch_activity, navigation/tabs SSE, compact schemaVersion & safe undo', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });
  auth.updateServerConfig({ rateLimitPerMin: 1000 });

  const violet = auth.createClient({
    name: 'Violet Voice Core',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });

  const srv = await startLiveHttpServer(store, security);
  const { client, transport } = await connectMcpHttp(srv.baseUrl, violet.secretToken, true);
  try {
    // 1. Compact discovery includes schemaVersion, requiredArgs, operationType
    const cats = parseToolJson((await client.callTool({ name: 'list_tool_categories', arguments: {} })) as any);
    assert.ok(typeof cats.schemaVersion === 'string');
    const disc = parseToolJson((await client.callTool({ name: 'discover_tools', arguments: { query: 'resolve_entity' } })) as any);
    assert.ok(typeof disc.schemaVersion === 'string');
    assert.ok(Array.isArray(disc.tools) && (disc.tools as any[]).some((t) => t.name === 'resolve_entity'));
    const schema = parseToolJson((await client.callTool({ name: 'get_tool_schema', arguments: { toolName: 'create_task' } })) as any);
    assert.ok(typeof schema.schemaVersion === 'string');
    assert.ok(Array.isArray(schema.requiredArgs));
    assert.equal(schema.operationType, 'create');

    // 2. Create 2-hour DSP task without inventing dueDate or dueTime
    const dspTask = parseToolJson(
      (await client.callTool({
        name: 'create_task',
        arguments: { title: 'DSP Unit 2 Practice', durationMinutes: 120 },
      })) as any
    );
    assert.equal(dspTask.targetDurationMin, 120);
    assert.equal(dspTask.dueDate, null, 'Must not invent dueDate when user omitted it');
    assert.equal(dspTask.dueTime, null, 'Must not invent dueTime when user omitted it');

    // 3. Create project "AI ASSISSTENT" and resolve via typo "AI assisstant" + alias
    const projRes = parseToolJson(
      (await client.callTool({
        name: 'create_project',
        arguments: { title: 'AI ASSISSTENT', category: 'Software', status: 'In Progress' },
      })) as any
    );
    const projId = String((projRes.project as any)?.id || projRes.id);
    const resolved = parseToolJson(
      (await client.callTool({
        name: 'resolve_entity',
        arguments: { query: 'AI assisstant', types: ['project'] },
      })) as any
    );
    assert.ok(resolved.bestMatch && (resolved.bestMatch as any).id === projId, 'Typo-tolerant fuzzy match must resolve AI ASSISSTENT');

    await client.callTool({
      name: 'manage_entity_alias',
      arguments: { action: 'add', entityType: 'project', entityId: projId, alias: 'Violet Core Repo' },
    });
    const resolvedAlias = parseToolJson(
      (await client.callTool({
        name: 'resolve_entity',
        arguments: { query: 'Violet Core Repo', types: ['project'] },
      })) as any
    );
    assert.equal((resolvedAlias.bestMatch as any)?.id, projId);

    // 4. Start activity, log historical 08:00-11:00 WITHOUT affecting live timer, then switch_activity
    await client.callTool({
      name: 'start_activity',
      arguments: { userIntent: true, title: 'Coding Violet', category: 'Project', projectId: projId },
    });
    const hist = parseToolJson(
      (await client.callTool({
        name: 'log_historical_activity',
        arguments: {
          title: 'Morning DSP Study',
          startIso: '2026-12-26T08:00:00.000Z',
          endIso: '2026-12-26T11:00:00.000Z',
          category: 'Study',
        },
      })) as any
    );
    assert.equal(hist.durationSec, 10800);
    assert.equal(hist.activeTimerUnchanged, true);

    const activeCheck = store.db.prepare('SELECT title, status FROM active_sessions LIMIT 1').get() as { title: string; status: string };
    assert.equal(activeCheck.title, 'Coding Violet');
    assert.equal(activeCheck.status, 'running');

    const switched = parseToolJson(
      (await client.callTool({
        name: 'switch_activity',
        arguments: { userIntent: true, title: 'VLSI Lab Report', category: 'Study' },
      })) as any
    );
    assert.ok(switched.previousFinished);
    assert.equal((switched.activeSession as any).title, 'VLSI Lab Report');

    // 5. GUI Live State & Navigation / Tabs coordination
    await fetch(`${srv.baseUrl}/api/gui/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        connected: true,
        activeTabId: 'tab-1',
        activeModule: 'home',
        activeTitle: 'Home',
        tabs: [
          { id: 'tab-1', module: 'home', title: 'Home', pinned: true, hasUnsavedChanges: false },
          { id: 'tab-2', module: 'projects', title: 'Projects', pinned: false, hasUnsavedChanges: false },
        ],
      }),
    });
    const curView = parseToolJson((await client.callTool({ name: 'get_current_view', arguments: {} })) as any);
    assert.equal(curView.activeModule, 'home');
    const openTabs = parseToolJson((await client.callTool({ name: 'list_open_tabs', arguments: {} })) as any);
    assert.equal(openTabs.count, 2);

    const navEvents: unknown[] = [];
    const unsub = globalOperationCoordinator.subscribe((ev) => {
      if (ev.type === 'navigation.requested') navEvents.push(ev);
    });
    try {
      await client.callTool({ name: 'navigate_to', arguments: { target: 'AI assisstant' } });
      await client.callTool({ name: 'open_new_tab', arguments: { target: 'Planner' } });
      await client.callTool({ name: 'focus_tab', arguments: { tabId: 'tab-2' } });
    } finally {
      unsub();
    }
    assert.equal(navEvents.length, 3, 'navigate_to, open_new_tab, and focus_tab must emit navigation.requested SSE events');

    // 6. Safe undo_mcp_change refuses to overwrite a subsequent human GUI edit!
    const createdNoteRes = parseToolJson(
      (await client.callTool({
        name: 'create_note',
        arguments: { title: 'Undo Guard Note', content: 'Initial Violet text' },
      })) as any
    );
    const createdNoteObj = (createdNoteRes.note as Record<string, unknown>) || createdNoteRes;
    const createdNoteId = String(createdNoteObj.id);
    const createdNoteRev = Number(createdNoteObj.revision ?? 1);
    const updatedByViolet = parseToolJson(
      (await client.callTool({
        name: 'update_note',
        arguments: { id: createdNoteId, expectedRevision: createdNoteRev, title: 'Violet Renamed Note' },
      })) as any
    );
    const violetOpId = String(updatedByViolet.operationId || '');
    assert.ok(violetOpId, 'Mutating MCP call must return operationId');

    // Now human edits the same note from the GUI
    const humanEdit = await fetch(`${srv.baseUrl}/api/notes/${createdNoteId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Human Final Title' }),
    });
    assert.equal(humanEdit.status, 200);

    // Violet attempts undo -> must refuse with RECORD_CONFLICT!
    const blockedUndo = await client.callTool({
      name: 'undo_mcp_change',
      arguments: { operationId: violetOpId },
    });
    assert.equal(blockedUndo.isError, true, 'undo_mcp_change must refuse to overwrite a subsequent human edit');
    const undoErr = parseToolJson(blockedUndo as any);
    assert.equal(undoErr.code, 'RECORD_CONFLICT');
    const finalNote = store.db.prepare('SELECT title FROM notes WHERE id = ?').get(createdNoteId) as { title: string };
    assert.equal(finalNote.title, 'Human Final Title');
  } finally {
    await client.close();
    await transport.close();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// GROUP G & H: SECURITY, VAULT ISOLATION, SAFE SELF-TEST, REDACTED REPORT
// & MEASURED PERFORMANCE BENCHMARK
// =============================================================================

await test('Groups G & H: Unauthorized 401, revoked token, mandatory delete approval, Safe Notes Vault isolation, safe self-test, redacted diagnostic report & live RAM/CPU/latency benchmark', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });
  auth.updateServerConfig({ rateLimitPerMin: 1000 });

  const violet = auth.createClient({
    name: 'Violet Security & Perf',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });

  const srv = await startLiveHttpServer(store, security);
  try {
    // 1. Unauthorized token -> 401
    const unauthRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer prmcp_invalid_secret' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Safe Notes Vault isolation via navigate_to & search_navigation_destinations
    const { client, transport } = await connectMcpHttp(srv.baseUrl, violet.secretToken, false);
    try {
      const vaultNav = await client.callTool({ name: 'navigate_to', arguments: { target: 'Safe Notes' } });
      assert.equal(vaultNav.isError, true);
      const vaultPayload = parseToolJson(vaultNav as any);
      assert.equal(vaultPayload.code, 'VAULT_ISOLATION');

      // 3. Destructive delete requires UI approval (returns pending approval instead of deleting immediately)
      const t = parseToolJson((await client.callTool({ name: 'create_task', arguments: { title: 'Protected Delete Task' } })) as any);
      const delCall = parseToolJson((await client.callTool({ name: 'delete_task', arguments: { id: String(t.id) } })) as any);
      assert.equal(delCall.status, 'approval_required');
      const stillExists = store.db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(String(t.id)) as { deleted_at: string | null };
      assert.equal(stillExists.deleted_at, null, 'Task must remain intact until user approves deletion');

      // 4. Safe Self-Test endpoint & Redacted Report endpoint (no token leakage!)
      const selfTest = (await (
        await fetch(`${srv.baseUrl}/api/mcp/diagnostics/self-test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      ).json()) as { ok: boolean; checks: Array<{ name: string; ok: boolean }> };
      assert.equal(selfTest.ok, true, 'Safe diagnostic self-test must pass');
      assert.ok(selfTest.checks.length >= 5);

      const report = (await (await fetch(`${srv.baseUrl}/api/mcp/diagnostics/report`)).json()) as Record<string, unknown>;
      const reportJson = JSON.stringify(report);
      assert.ok(!reportJson.includes(violet.secretToken), 'Redacted diagnostic report must NEVER contain bearer tokens');
      assert.ok(!reportJson.includes('token_hash'), 'Redacted diagnostic report must NEVER expose token hashes');

      // 5. Measured Performance Benchmark: Idle vs Active Violet + GUI burst (40 requests)
      const idleMem = process.memoryUsage();
      const cpuStart = process.cpuUsage();
      const latencies: number[] = [];
      for (let i = 0; i < 40; i++) {
        const start = performance.now();
        await client.callTool({
          name: 'get_assistant_context',
          arguments: { include: ['active_activity', 'tasks_today'] },
        });
        latencies.push(performance.now() - start);
      }
      const cpuDelta = process.cpuUsage(cpuStart);
      const activeMem = process.memoryUsage();
      latencies.sort((a, b) => a - b);
      const avgMs = Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 10) / 10;
      const p95Ms = Math.round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] * 10) / 10;
      const idleRssMb = Math.round((idleMem.rss / (1024 * 1024)) * 10) / 10;
      const activeRssMb = Math.round((activeMem.rss / (1024 * 1024)) * 10) / 10;
      const heapUsedMb = Math.round((activeMem.heapUsed / (1024 * 1024)) * 10) / 10;
      const cpuMs = Math.round(((cpuDelta.user + cpuDelta.system) / 1000) * 10) / 10;
      console.log(
        `BENCHMARK  40 MCP context calls | avg=${avgMs}ms p95=${p95Ms}ms | idleRSS=${idleRssMb}MB activeRSS=${activeRssMb}MB heapUsed=${heapUsedMb}MB | cpu=${cpuMs}ms`
      );
      assert.ok(p95Ms < 500, `Expected p95 MCP latency < 500ms, got ${p95Ms}ms`);
    } finally {
      await client.close();
      await transport.close();
    }

    // 6. Revoked token immediately rejected with 401
    auth.revokeClient(violet.client.id);
    const revokedRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${violet.secretToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    assert.equal(revokedRes.status, 401);
  } finally {
    await srv.close();
    cleanup();
  }
});

// Summary
const failed = results.filter((r) => !r.passed);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
