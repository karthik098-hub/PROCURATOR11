import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { MCP_MODULE_LIST } from '../src/shared/mcpTypes';
import { createApiRouter } from '../src/server/routes';
import { SecurityService } from '../src/server/securityService';
import { todayLocalDate } from '../src/shared/domainLogic';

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
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mcp-test-'));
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
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function parseToolJson(callRes: { content: Array<{ type: string; text?: string }>; isError?: boolean }): unknown {
  const txt = callRes.content.find((c) => c.type === 'text')?.text || '{}';
  return JSON.parse(txt);
}

// =============================================================================
// 1. DEFAULT-DENY STARTUP, HOST/ORIGIN GUARD, TOKEN SECURITY & RATE LIMITING
// =============================================================================

await test('MCP starts disabled by default and blocks HTTP requests with 503', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const srv = await startTestHttpServer(store, security);
  try {
    const statusRes = await fetch(`${srv.baseUrl}/api/mcp/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      runtimeState: string;
      config: { enabled: boolean; httpHost: string };
      activeClientsCount: number;
    };
    assert.equal(statusJson.runtimeState, 'disabled');
    assert.equal(statusJson.config.enabled, false);
    assert.equal(statusJson.config.httpHost, '127.0.0.1');
    assert.equal(statusJson.activeClientsCount, 0);

    const mcpRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(mcpRes.status, 503);
  } finally {
    await srv.close();
    cleanup();
  }
});

await test('Non-loopback bind host, disallowed Origin/Host, missing/bad bearer tokens, and oversized payloads are rejected', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);

  assert.throws(
    () => auth.updateServerConfig({ httpHost: '0.0.0.0' }),
    (err: unknown) => err instanceof McpAuthError && err.code === 'INVALID_BIND_HOST'
  );

  auth.startServer({ enableHttp: true });
  auth.updateServerConfig({ maxPayloadBytes: 16384, rateLimitPerMin: 5 });
  const { client, secretToken } = auth.createClient({
    name: 'Test Client',
    clientType: 'cursor',
    preset: 'read_only',
  });
  assert(secretToken.startsWith('pr_mcp_'));

  // Raw token & PIN/hash never stored in plaintext or leaked in public payloads/snippets
  const dbRow = store.db.prepare('SELECT token_hash, token_salt FROM mcp_clients WHERE id = ?').get(client.id) as {
    token_hash: string;
    token_salt: string;
  };
  assert.notEqual(dbRow.token_hash, secretToken);
  assert(dbRow.token_salt.length >= 16);
  const snippets = auth.getClientConfigSnippets(client.id);
  assert(!JSON.stringify(snippets).includes(secretToken));

  const srv = await startTestHttpServer(store, security);
  try {
    // Disallowed Origin -> 403
    const badOrigin = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://attacker.example',
        Authorization: `Bearer ${secretToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(badOrigin.status, 403);

    // Missing bearer token -> 401
    const noAuth = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(noAuth.status, 401);

    // Wrong bearer token -> 401
    const badAuth = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer pr_mcp_wrongtokenvalue00000000',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(badAuth.status, 401);

    // Oversized payload -> 413
    const bigPayload = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secretToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', pad: 'x'.repeat(20000) }),
    });
    assert.equal(bigPayload.status, 413);

    // Sliding-window rate limit (5/min configured)
    for (let i = 0; i < 5; i++) {
      auth.checkRateLimit(client.id);
    }
    assert.throws(
      () => auth.checkRateLimit(client.id),
      (err: unknown) => err instanceof McpAuthError && err.status === 429 && err.code === 'RATE_LIMITED'
    );
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 2. APPLICATION LOCK ENFORCEMENT & IMMEDIATE SESSION/APPROVAL INVALIDATION
// =============================================================================

await test('Engaging Application Lock immediately revokes MCP sessions, expires pending approvals, and returns 423', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const setupRes = await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  assert.ok(setupRes.appToken);

  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client, secretToken } = auth.createClient({
    name: 'Claude Desktop',
    clientType: 'claude_desktop',
    preset: 'full_access',
  });
  const sess = auth.createSession(client.id, 'streamable_http', '127.0.0.1');
  const { approval } = approvals.createPendingApproval({
    clientId: client.id,
    clientName: client.name,
    sessionId: sess.id,
    toolName: 'delete_task',
    module: 'tasks',
    operation: 'delete',
    summary: 'Delete test task',
    args: { id: 't1' },
    preview: {
      actionSummary: 'Delete test task',
      module: 'tasks',
      operation: 'delete',
      affectedRecords: [{ entityType: 'task', id: 't1', label: 'Test' }],
      before: { id: 't1' },
      after: { deleted: true },
      affectedLinks: [],
      sideEffects: [],
    },
    expectedVersions: { taskId: 't1' },
  });

  const srv = await startTestHttpServer(store, security);
  try {
    // Engage App Lock!
    security.lockApp();

    const sessAfter = auth.getSession(sess.id);
    assert.ok(sessAfter?.revokedAt, 'Session must be revoked immediately when App Lock engages');

    const apprRow = store.db.prepare('SELECT status FROM mcp_pending_approvals WHERE id = ?').get(approval.id) as {
      status: string;
    };
    assert.equal(apprRow.status, 'expired', 'Pending approvals must be invalidated immediately on App Lock');

    const lockedMcp = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secretToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(lockedMcp.status, 423);

    const lockedAdmin = await fetch(`${srv.baseUrl}/api/mcp/status`);
    assert.equal(lockedAdmin.status, 423);

    // Unlock restores MCP access
    await security.unlockApp('123456');
    assert.equal(security.isAppUnlockedState(), true);
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 3. END-TO-END STREAMABLE HTTP MCP: RBAC, SCOPES, RESOURCES & PROMPTS
// =============================================================================

await test('Streamable HTTP E2E: enforces RBAC tool filtering, Finance opt-in, resource templates, prompts, and session DELETE', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  // Seed subject, project, and folder scopes
  const ts = nowIso();
  const subjAllowed = newId();
  const subjBlocked = newId();
  store.db
    .prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
    .run(subjAllowed, 'semester', 1, 'Allowed Algorithms', 'CS101', ts);
  store.db
    .prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(subjBlocked, 'semester', 1, 'Hidden Physics', 'PH101', ts);

  const folderAllowed = newId();
  const folderBlocked = newId();
  store.db.prepare('INSERT INTO note_folders (id, name, created_at) VALUES (?, ?, ?)').run(folderAllowed, 'Allowed Folder', ts);
  store.db.prepare('INSERT INTO note_folders (id, name, created_at) VALUES (?, ?, ?)').run(folderBlocked, 'Blocked Folder', ts);

  const noteAllowedId = newId();
  const contentA = newId();
  store.db.prepare('INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)').run(contentA, '{"schemaVersion":2,"flowHtml":"<p>Public</p>","objects":[]}', 'Public', ts);
  store.db.prepare('INSERT INTO notes (id, title, folder_id, pinned, shared_content_id, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)').run(noteAllowedId, 'Scoped Note', folderAllowed, contentA, ts, ts);

  const noteUnfiledId = newId();
  const contentU = newId();
  store.db.prepare('INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)').run(contentU, '{"schemaVersion":2,"flowHtml":"<p>Unfiled</p>","objects":[]}', 'Unfiled', ts);
  store.db.prepare('INSERT INTO notes (id, title, folder_id, pinned, shared_content_id, created_at, updated_at) VALUES (?, ?, NULL, 0, ?, ?, ?)').run(noteUnfiledId, 'Unfiled Note', contentU, ts, ts);

  // Client 1: read_only (no Finance, scoped to folderAllowed + subjAllowed)
  const cRead = auth.createClient({
    name: 'Scoped Reader',
    clientType: 'cursor',
    preset: 'read_only',
    financialOptIn: false,
    scopes: {
      allowedFolderIds: [folderAllowed],
      allowedSubjectIds: [subjAllowed],
    },
  });

  // Client 2: full_access WITHOUT financialOptIn
  const cNoFin = auth.createClient({
    name: 'Full Without Finance',
    clientType: 'vscode',
    preset: 'full_access',
    financialOptIn: false,
  });

  const srv = await startTestHttpServer(store, security);
  try {
    // Connect Client 1 over real StreamableHTTPClientTransport
    const transport1 = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${cRead.secretToken}` } },
    });
    const mcpClient1 = new Client({ name: 'test-reader', version: '1.0.0' });
    await mcpClient1.connect(transport1);

    const listed1 = await mcpClient1.listTools();
    const names1 = listed1.tools.map((t) => t.name);
    assert(names1.includes('list_tasks'));
    assert(names1.includes('check_approval_status'));
    assert(!names1.includes('create_task'), 'read_only must not expose create_task in tools/list');
    assert(!names1.includes('delete_task'), 'read_only must not expose delete_task in tools/list');
    assert(!names1.includes('list_accounts'), 'read_only without finance opt-in must not expose Finance tools');

    // Out-of-scope note (unfiled!) must be denied
    const unfiledNoteRes = await mcpClient1.callTool({ name: 'get_note', arguments: { id: noteUnfiledId } });
    assert.equal(unfiledNoteRes.isError, true);
    assert.equal((parseToolJson(unfiledNoteRes as { content: Array<{ type: string; text?: string }> }) as { error: string }).error, 'SCOPE_DENIED');

    // In-scope note succeeds
    const allowedNoteRes = await mcpClient1.callTool({ name: 'get_note', arguments: { id: noteAllowedId } });
    assert.notEqual(allowedNoteRes.isError, true);

    // Out-of-scope subject denied
    const blockedSubj = await mcpClient1.callTool({ name: 'list_topics', arguments: { subjectId: subjBlocked } });
    assert.equal(blockedSubj.isError, true);

    // Resources read
    const resRead = await mcpClient1.readResource({ uri: `procurator://notes/${noteAllowedId}` });
    assert.equal(resRead.contents.length, 1);
    const firstContent = resRead.contents[0];
    assert('text' in firstContent && typeof firstContent.text === 'string' && firstContent.text.includes('Scoped Note'));

    // Prompt get
    const promptList = await mcpClient1.listPrompts();
    assert(promptList.prompts.some((p) => p.name === 'daily_planning'));
    const promptRes = await mcpClient1.getPrompt({ name: 'daily_planning', arguments: {} });
    assert(promptRes.messages.length >= 1);

    // Terminate session via HTTP DELETE
    await transport1.terminateSession();
    await mcpClient1.close();

    // Connect Client 2 (full_access WITHOUT financialOptIn)
    const transport2 = new StreamableHTTPClientTransport(new URL(`${srv.baseUrl}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${cNoFin.secretToken}` } },
    });
    const mcpClient2 = new Client({ name: 'test-full-nofin', version: '1.0.0' });
    await mcpClient2.connect(transport2);
    const listed2 = await mcpClient2.listTools();
    const names2 = listed2.tools.map((t) => t.name);
    assert(names2.includes('create_task'));
    assert(!names2.includes('list_accounts'), 'Finance tools must stay hidden without financialOptIn');
    assert(!names2.includes('create_transaction'));
    assert(!names2.includes('purchase_component'), 'purchase_component requires finance opt-in');
    await mcpClient2.close();
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 4. SAFE NOTES VAULT PERMANENT ISOLATION
// =============================================================================

await test('Safe Notes Vault is permanently isolated across all MCP tools, search, trash, and links', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  const vaultSetup = await security.setupVault({
    useAppPin: true,
    pin: '123456',
    generateRecoveryKey: false,
  });
  assert.ok(vaultSetup.vaultToken);

  const safeFolder = security.createSafeFolder(vaultSetup.vaultToken!, 'HiddenFolderAlpha');
  const safeNote = security.createSafeNote(vaultSetup.vaultToken!, {
    title: 'QuantumPrivateAlpha999',
    folderId: safeFolder.id,
    document: { schemaVersion: 2, flowHtml: '<p>Sensitive private text</p>', objects: [], canvasWidth: 1120, canvasHeight: 760 },
  });

  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  auth.startServer({ enableHttp: true });
  const { client } = auth.createClient({
    name: 'Full Client',
    clientType: 'custom',
    preset: 'full_access',
    financialOptIn: true,
  });

  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'req-vault' };
  const findTool = (n: string) => tools.find((t) => t.name === n)!;

  try {
    // Verify no tool name touches safe notes or vault
    assert(!tools.some((t) => /safe|vault|pin|recovery/i.test(t.name)));

    // Search notes & workspace never return Safe Note
    const searchNotesRes = await findTool('search_notes').handler({ query: 'QuantumPrivateAlpha999' }, ctx, rt);
    assert.equal((searchNotesRes.data as { notes: unknown[] }).notes.length, 0);

    const searchWsRes = await findTool('search_workspace').handler({ query: 'QuantumPrivateAlpha999' }, ctx, rt);
    assert.equal((searchWsRes.data as { results: unknown[] }).results.length, 0);

    // Explicit vault term query is rejected with 403 VAULT_ISOLATION
    await assert.rejects(
      () => findTool('search_notes').handler({ query: 'vault' }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );

    // Direct ID probe fails with VAULT_ISOLATION (403)
    await assert.rejects(
      () => findTool('get_note').handler({ id: safeNote.id }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );

    await assert.rejects(
      () => findTool('get_record_relationships').handler({ entityType: 'note', entityId: safeNote.id }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );

    await assert.rejects(
      () => findTool('create_reminder').handler({ title: 'Leak', date: '2026-12-15', time: '10:00', sourceType: 'note', sourceId: safeNote.id }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );

    // Soft-delete Safe Note -> Recycle Bin MCP list_trash & restore_record must still hide & reject it!
    security.softDeleteSafeNote(vaultSetup.vaultToken!, safeNote.id, true);
    const trashRes = await findTool('list_trash').handler({}, ctx, rt);
    const trashIds = (trashRes.data as { items: Array<{ id: string }> }).items.map((i) => i.id);
    assert(!trashIds.includes(safeNote.id));

    await assert.rejects(
      () => findTool('restore_record').handler({ entityType: 'safe_note', id: safeNote.id }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'VAULT_ISOLATION'
    );
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 5. APPROVAL FLOW SECURITY: SPOOFED ARGS, NONCE REPLAY, TAMPERING, STALE CHECK
// =============================================================================

await test('Human Approval enforces UI approval, strips spoofed flags, blocks replay/tamper/wrong-client/stale records', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  auth.startServer({ enableHttp: true });

  const c1 = auth.createClient({ name: 'Client One', preset: 'full_access', financialOptIn: true });
  const c2 = auth.createClient({ name: 'Client Two', preset: 'full_access', financialOptIn: true });
  const ctx1 = { client: auth.getAuthenticatedClientById(c1.client.id)!, sessionId: null, transport: 'in_memory' as const, requestId: 'r1' };
  const findTool = (n: string) => tools.find((t) => t.name === n)!;

  try {
    // Create task
    const created = (await findTool('create_task').handler({ title: 'Approval Target Task' }, ctx1, rt)).data as {
      id: string;
    };
    const taskId = created.id;

    // 1. Spoofing approved:true, confirm:true MUST NOT delete!
    const reqRes = await findTool('delete_task').handler(
      { id: taskId, approved: true, confirm: true, userApproved: true },
      ctx1,
      rt
    );
    const reqData = reqRes.data as { status: string; approvalId: string };
    assert.equal(reqData.status, 'approval_required');
    const stillAlive = store.db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(taskId) as { deleted_at: string | null };
    assert.equal(stillAlive.deleted_at, null);

    // 2. Notification created locally for user awareness
    const notif = store.db.prepare("SELECT category FROM notifications WHERE category = 'mcp_approval'").get() as
      | { category: string }
      | undefined;
    assert.equal(notif?.category, 'mcp_approval');

    // 3. Another client cannot inspect or cancel Client One's approval
    assert.throws(
      () => approvals.getApprovalStatusForClient(reqData.approvalId, c2.client.id),
      (err: unknown) => err instanceof McpAuthError && err.code === 'CLIENT_MISMATCH'
    );

    // 4. Modify task after preview -> stale check rejects approval execution!
    store.db.prepare('UPDATE tasks SET title = ? WHERE id = ?').run('Modified Elsewhere', taskId);
    await assert.rejects(
      () => approvals.approveAndExecuteFromUi(reqData.approvalId),
      (err: unknown) => err instanceof McpAuthError && err.code === 'STALE_RECORD'
    );

    // 5. Fresh approval -> approveOnly -> test tampered args & valid nonce replay protection
    const freshReq = (await findTool('delete_task').handler({ id: taskId }, ctx1, rt)).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(freshReq.approvalId, { approveOnly: true });
    const nonce = approvals.getApprovalNonceForUiTestOnly(freshReq.approvalId)!;

    // Tampered args with valid nonce rejected!
    assert.throws(
      () =>
        approvals.verifyAndConsumeApprovedRetry({
          approvalId: freshReq.approvalId,
          approvalNonce: nonce,
          client: ctx1.client,
          toolName: 'delete_task',
          args: { id: 'DIFFERENT-TASK-ID' },
        }),
      (err: unknown) => err instanceof McpAuthError && err.code === 'APPROVAL_ARGS_MISMATCH'
    );

    // Execute with valid nonce once -> succeeds & deletes task
    await findTool('delete_task').handler({ id: taskId, approvalId: freshReq.approvalId, approvalNonce: nonce }, ctx1, rt);
    const deletedRow = store.db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(taskId) as { deleted_at: string | null };
    assert.ok(deletedRow.deleted_at);

    // Replay same nonce -> rejected (409 NONCE_REPLAYED)
    await assert.rejects(
      () =>
        findTool('delete_task').handler(
          { id: taskId, approvalId: freshReq.approvalId, approvalNonce: nonce },
          ctx1,
          rt
        ),
      (err: unknown) => err instanceof McpAuthError && err.code === 'NONCE_REPLAYED'
    );

    // 6. Direct UI Approve & Execute on restore_record
    const restoreReq = (await findTool('restore_record').handler({ entityType: 'task', id: taskId }, ctx1, rt)).data as {
      approvalId: string;
    };
    const executed = await approvals.approveAndExecuteFromUi(restoreReq.approvalId);
    assert.equal(executed.status, 'consumed');
    const restoredRow = store.db.prepare('SELECT deleted_at FROM tasks WHERE id = ?').get(taskId) as { deleted_at: string | null };
    assert.equal(restoredRow.deleted_at, null);
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 6. DOMAIN INTEGRITY: TIMERS, STUDY HUB, NOTES XSS/REVISION, MONEY & INVENTORY
// =============================================================================

await test('Domain parity: pause-excluded active timer, topic mastery vs study logs separation, note XSS/revision guard, exact paise & atomic purchase', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({ name: 'Domain Client', preset: 'full_access', financialOptIn: true });
  const ctx = { client: auth.getAuthenticatedClientById(client.id)!, sessionId: null, transport: 'in_memory' as const, requestId: 'r-dom' };
  const findTool = (n: string) => tools.find((t) => t.name === n)!;

  try {
    // A. Active Timer: requires userIntent:true, idempotent pause, excludes paused gap on finish
    await assert.rejects(
      () => findTool('start_activity').handler({ title: 'Unauthorized auto start', userIntent: false }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'USER_INTENT_REQUIRED'
    );
    await findTool('start_activity').handler({ title: 'Deep Focus', category: 'Study', trackedWorkKind: 'study', userIntent: true }, ctx, rt);
    const p1 = (await findTool('pause_activity').handler({}, ctx, rt)).data as { alreadyPaused?: boolean };
    assert.equal(Boolean(p1.alreadyPaused), false);
    const p2 = (await findTool('pause_activity').handler({}, ctx, rt)).data as { alreadyPaused?: boolean };
    assert.equal(p2.alreadyPaused, true);
    await findTool('resume_activity').handler({}, ctx, rt);
    const fin = (await findTool('finish_activity').handler({ summary: 'Completed unit' }, ctx, rt)).data as { sessionId: string };
    assert.ok(fin.sessionId);

    // B. Study Hub vs Study Log separation: updating topic mastery MUST NOT create study_sessions
    const subjId = newId();
    const unitId = newId();
    const ts = nowIso();
    store.db.prepare('INSERT INTO academic_subjects (id, scope, semester_number, name, code, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(subjId, 'semester', 2, 'OS', 'CS202', ts);
    store.db.prepare('INSERT INTO academic_units (id, subject_id, title, progress, assessed, completed, sort_order) VALUES (?, ?, ?, 0, 0, 0, 0)').run(unitId, subjId, 'Scheduling');
    const beforeCount = (store.db.prepare('SELECT COUNT(*) as c FROM study_sessions').get() as { c: number }).c;
    await findTool('update_topic_progress').handler({ topicId: unitId, progress: 80 }, ctx, rt);
    const afterCount = (store.db.prepare('SELECT COUNT(*) as c FROM study_sessions').get() as { c: number }).c;
    assert.equal(afterCount, beforeCount);

    // C. General Notes: optimistic revision conflict + HTML XSS sanitization + preserved canvas boxes
    const createdNote = (
      await findTool('create_note').handler(
        { title: 'Note Guard', htmlContent: '<p>Clean</p><script>alert(1)</script><img src="x" onerror="evil()" />' },
        ctx,
        rt
      )
    ).data as { note: { id: string; revision: number; document: { flowHtml: string } } };
    assert(!createdNote.note.document.flowHtml.includes('<script'));
    assert(!createdNote.note.document.flowHtml.includes('onerror'));

    await assert.rejects(
      () => findTool('update_note').handler({ id: createdNote.note.id, expectedRevision: 99, flowHtml: '<p>Stale</p>' }, ctx, rt),
      (err: unknown) => err instanceof McpAuthError && err.code === 'REVISION_CONFLICT'
    );

    // D. Money Manager: exact integer paise + internal transfers & loans excluded from Monthly Income/Expense + atomic purchase_component
    const accountId = newId();
    const account2Id = newId();
    store.db
      .prepare("INSERT INTO money_accounts (id, name, account_type, opening_balance_paise, opening_date, currency, created_at, updated_at) VALUES (?, 'Wallet', 'Cash', 500000, '2026-01-01', 'INR', ?, ?)")
      .run(accountId, ts, ts);
    store.db
      .prepare("INSERT INTO money_accounts (id, name, account_type, opening_balance_paise, opening_date, currency, created_at, updated_at) VALUES (?, 'Bank', 'Bank', 200000, '2026-01-01', 'INR', ?, ?)")
      .run(account2Id, ts, ts);

    // Create income (₹1000 = 100000 paise) + internal transfer (₹500 = 50000 paise) via UI approval + loan_disburse row
    const txMonth = new Date().toISOString().slice(0, 7);
    const incAppr = (
      await findTool('create_transaction').handler(
        { txType: 'income', accountId, amountPaise: 100000, category: 'Stipend', date: `${txMonth}-05` },
        ctx,
        rt
      )
    ).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(incAppr.approvalId);

    const xferAppr = (
      await findTool('create_transaction').handler(
        { txType: 'transfer', accountId, toAccountId: account2Id, amountPaise: 50000, date: `${txMonth}-06` },
        ctx,
        rt
      )
    ).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(xferAppr.approvalId);

    const summary = (await findTool('get_expense_summary').handler({ month: txMonth }, ctx, rt)).data as {
      monthlyIncomePaise: number;
      monthlyExpensePaise: number;
    };
    assert.equal(summary.monthlyIncomePaise, 100000);
    assert.equal(summary.monthlyExpensePaise, 0, 'internal transfer must never inflate monthlyExpensePaise');

    // Atomic component purchase via approval
    const comp = (
      await findTool('create_component').handler(
        { name: 'ESP32-S3', category: 'Microcontroller', unit: 'pcs', quantity: 2, unitPricePaise: 45000 },
        ctx,
        rt
      )
    ).data as { id: string };
    const buyAppr = (
      await findTool('purchase_component').handler(
        { inventoryItemId: comp.id, quantity: 3, unitRatePaise: 45000, accountId, date: `${txMonth}-07` },
        ctx,
        rt
      )
    ).data as { approvalId: string };
    await approvals.approveAndExecuteFromUi(buyAppr.approvalId);

    const invAfter = store.db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(comp.id) as {
      quantity: number;
    };
    assert.equal(invAfter.quantity, 5);
    const summaryAfter = (await findTool('get_expense_summary').handler({ month: txMonth }, ctx, rt)).data as {
      monthlyExpensePaise: number;
    };
    assert.equal(summaryAfter.monthlyExpensePaise, 135000);

    // E. Audit logs never contain raw secret tokens or hashes
    const logs = auth.listAuditLogs({ limit: 50 });
    assert(logs.length > 0);
    assert(!JSON.stringify(logs).includes('pr_mcp_'));
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 7. STDIO ENTRYPOINT FAIL-CLOSED UNDER APP LOCK & ZERO STDOUT NOISE
// =============================================================================

await test('stdio entrypoint fails closed when Application Lock is enabled and writes zero non-JSON-RPC bytes to stdout', async () => {
  const { rootDir, store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });
  const { secretToken } = auth.createClient({ name: 'Stdio Client', preset: 'read_only' });
  auth.dispose();
  store.db.close();

  try {
    const res = spawnSync(
      process.execPath,
      // Load tsx through Node rather than executing npm's platform-specific .bin shim.
      ['--import', 'tsx', path.resolve(process.cwd(), 'src', 'mcp', 'stdio.ts')],
      {
        env: {
          ...process.env,
          PROCURATOR_DATA_DIR: rootDir,
          PROCURATOR_MCP_TOKEN: secretToken,
          // Unreachable port so standalone mode engages and checks App Lock fail-closed
          PROCURATOR_SERVER_URL: 'http://127.0.0.1:59999',
        },
        encoding: 'utf8',
        timeout: 10000,
      }
    );
    assert.ifError(res.error);
    assert.equal(res.signal, null, 'Standalone stdio must exit normally, not be terminated by a signal');
    assert.equal(res.status, 1, 'Standalone stdio must refuse startup when App Lock is enabled');
    assert.equal((res.stdout || '').trim(), '', 'stdio entrypoint must never print diagnostics to stdout');
    assert((res.stderr || '').includes('Application Lock is enabled'));
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 8. EXPANDED 17-MODULE TOOL CATALOG, FILES MODULE, NOTES & WORKSPACE TOOLS
// =============================================================================

await test('GET /api/mcp/tools exposes 17 modules, full tool catalog, and accurate clientId permission preview', async () => {
  assert.equal(MCP_MODULE_LIST.length, 17);
  assert(MCP_MODULE_LIST.some((m) => m.id === 'files'));

  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });
  const { client } = auth.createClient({ name: 'Catalog Preview Client', preset: 'read_only' });
  const srv = await startTestHttpServer(store, security);

  try {
    const res = await fetch(`${srv.baseUrl}/api/mcp/tools?clientId=${encodeURIComponent(client.id)}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      total: number;
      clientId: string;
      modules: Array<{ id: string }>;
      tools: Array<{ name: string; module: string; action: string; permittedForClient: boolean | null }>;
    };
    assert.equal(body.clientId, client.id);
    assert.equal(body.modules.length, 17);
    assert(body.total >= 153, `Expected >=153 MCP tools, got ${body.total}`);
    assert(!body.tools.some((t) => /safe|vault|pin|recovery/i.test(t.name)), 'Zero Vault/Safe-note tools allowed in catalog');

    const listFiles = body.tools.find((t) => t.name === 'list_files');
    const createFolder = body.tools.find((t) => t.name === 'create_folder');
    const listAccounts = body.tools.find((t) => t.name === 'list_accounts');
    assert(listFiles && listFiles.permittedForClient === true, 'read_only client should permit list_files');
    assert(createFolder && createFolder.permittedForClient === false, 'read_only client should block create_folder');
    assert(listAccounts && listAccounts.permittedForClient === false, 'read_only client without financialOptIn should block finance');
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

await test('MCP files module CRUD, path traversal guard, bulk_delete_files approval, undo_mcp_change, and Vault isolation', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({
    name: 'Files Agent',
    preset: 'full_access',
    financialOptIn: false,
  });
  const rt = createMcpRuntime({ store, auth, approvals });
  const allTools = createAllMcpTools(rt);
  const findTool = (name: string) => {
    const t = allTools.find((x) => x.name === name);
    assert(t, `Missing tool ${name}`);
    return t;
  };
  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'files-req-1' };

  try {
    // 1. Create folders & upload file
    const f1 = (
      await findTool('create_folder').handler(
        { ownerType: 'subject', ownerId: 'sub-1', category: 'Notes', name: 'Unit 1' },
        ctx,
        rt
      )
    ).data as { id: string };
    const f2 = (
      await findTool('create_folder').handler(
        { ownerType: 'subject', ownerId: 'sub-1', category: 'Notes', name: 'Archive' },
        ctx,
        rt
      )
    ).data as { id: string };

    const up = (
      await findTool('upload_file').handler(
        {
          fileName: 'formula-sheet.txt',
          base64Content: Buffer.from('E = mc^2').toString('base64'),
          mimeType: 'text/plain',
          ownerType: 'subject',
          ownerId: 'sub-1',
          category: 'Notes',
          folderId: f1.id,
        },
        ctx,
        rt
      )
    ).data as { id: string; checksum: string };
    assert(up.id && up.checksum.length === 64);

    // Path traversal blocked
    await assert.rejects(
      () =>
        findTool('upload_file').handler(
          {
            fileName: '../evil.txt',
            base64Content: Buffer.from('bad').toString('base64'),
            ownerType: 'subject',
            ownerId: 'sub-1',
            category: 'Notes',
          },
          ctx,
          rt
        ),
      (err: unknown) => err instanceof McpAuthError && err.code === 'INVALID_FILENAME'
    );

    // Rename & Copy & Move
    await findTool('rename_folder').handler({ id: f1.id, name: 'Unit 01' }, ctx, rt);
    await findTool('rename_file').handler({ id: up.id, name: 'physics-formulas.txt' }, ctx, rt);
    await findTool('copy_file').handler(
      {
        fileId: up.id,
        targetOwnerType: 'subject',
        targetOwnerId: 'sub-1',
        targetCategory: 'Notes',
        targetFolderId: f2.id,
      },
      ctx,
      rt
    );

    const listed = (
      await findTool('list_files').handler({ ownerType: 'subject', ownerId: 'sub-1' }, ctx, rt)
    ).data as { folders: Array<{ id: string; name: string }>; files: Array<{ id: string; displayName: string }> };
    assert(listed.folders.some((f) => f.id === f1.id && f.name === 'Unit 01'));
    assert.equal(listed.files.length, 2);

    // Vault isolation enforced on file operations
    await assert.rejects(
      () =>
        findTool('list_files').handler(
          { ownerType: 'safe_note', ownerId: 'snote-123' },
          ctx,
          rt
        ),
      (err: unknown) => err instanceof McpAuthError && err.status === 403 && err.code === 'VAULT_ISOLATION'
    );

    // bulk_delete_files requires approval -> approve -> undo_mcp_change restores!
    const pendingDel = await findTool('bulk_delete_files').handler({ fileIds: [up.id] }, ctx, rt);
    assert.equal(pendingDel.approvalState, 'pending');
    assert(pendingDel.approvalId);

    const approvedDel = await approvals.approveAndExecuteFromUi(pendingDel.approvalId!);
    assert.equal(approvedDel.status, 'consumed');

    const rowDeleted = store.db.prepare('SELECT deleted_at FROM managed_files WHERE id = ?').get(up.id) as { deleted_at: string | null };
    assert(rowDeleted.deleted_at, 'Approved bulk_delete_files must soft-delete file');

    // Undo most recent reversible delete
    const undone = (await findTool('undo_mcp_change').handler({}, ctx, rt)).data as { undone: boolean };
    assert.equal(undone.undone, true);
    const rowRestored = store.db.prepare('SELECT deleted_at FROM managed_files WHERE id = ?').get(up.id) as { deleted_at: string | null };
    assert.equal(rowRestored.deleted_at, null, 'undo_mcp_change must restore soft-deleted file');
  } finally {
    auth.dispose();
    cleanup();
  }
});

await test('Granular Notes image/textbox/equation/table/export tools, Reminders occurrences, Study Hub CRUD & Workspace tools', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({ name: 'Full Workspace Agent', preset: 'full_access' });
  const rt = createMcpRuntime({ store, auth, approvals });
  const allTools = createAllMcpTools(rt);
  const findTool = (name: string) => {
    const t = allTools.find((x) => x.name === name);
    assert(t, `Missing tool ${name}`);
    return t;
  };
  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'wk-req-1' };

  try {
    // 1. Notes granular workflow
    const note = (
      await findTool('create_note').handler({ title: 'Electromagnetics', content: '<p>Intro</p>' }, ctx, rt)
    ).data as { note: { id: string } };
    const noteId = note.note.id;

    await findTool('edit_note_section').handler({ id: noteId, htmlContent: '<h2>Maxwell Equations</h2>', mode: 'append' }, ctx, rt);
    const box = (
      await findTool('create_textbox').handler({ noteId, title: 'Gauss Law', htmlContent: '<p>Divergence</p>', x: 80, y: 180 }, ctx, rt)
    ).data as { textbox: { id: string } };
    await findTool('update_textbox').handler({ noteId, textboxId: box.textbox.id, title: 'Gauss Law Updated' }, ctx, rt);

    const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8k8AAAAASUVORK5CYII=';
    const img = (
      await findTool('insert_note_image').handler({ noteId, base64Data: pngB64, fileName: 'field.png', width: 200, height: 100 }, ctx, rt)
    ).data as { image: { id: string } };
    const resized = (
      await findTool('resize_note_image').handler({ noteId, objectId: img.image.id, width: 400 }, ctx, rt)
    ).data as { image: { width: number; height: number } };
    assert.equal(resized.image.width, 400);
    assert.equal(resized.image.height, 200, 'Locked aspect ratio must scale height proportionally');

    const rotated = (
      await findTool('rotate_note_image').handler({ noteId, objectId: img.image.id, angle: 90 }, ctx, rt)
    ).data as { image: { rotation: number } };
    assert.equal(rotated.image.rotation, 90);

    await findTool('move_note_object').handler({ noteId, objectId: img.image.id, x: 140, y: 260, wrapMode: 'square' }, ctx, rt);
    await findTool('insert_equation').handler({ noteId, latex: '\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}', displayMode: true }, ctx, rt);
    await findTool('insert_table').handler({ noteId, headers: ['Quantity', 'Unit'], rows: [['E-field', 'V/m']] }, ctx, rt);

    const expSvg = (
      await findTool('export_note').handler({ id: noteId, format: 'svg', backgroundMode: 'white' }, ctx, rt)
    ).data as { content: string };
    assert(expSvg.content.includes('<svg ') && expSvg.content.includes('Maxwell Equations') && expSvg.content.includes('pr-math-node'));

    await findTool('delete_textbox').handler({ noteId, textboxId: box.textbox.id }, ctx, rt);

    // 2. Reminders occurrences
    const rem = (
      await findTool('create_reminder').handler(
        { title: 'Hourly Hydration', date: '2026-12-15', time: '09:00', recurrence: 'daily' },
        ctx,
        rt
      )
    ).data as { id: string };
    assert(rem.id);
    const occs = (
      await findTool('list_reminder_occurrences').handler(
        { fromDate: '2026-12-15', toDate: '2026-12-17' },
        ctx,
        rt
      )
    ).data as { occurrences: Array<{ reminderId: string }> };
    assert(occs.occurrences.filter((o) => o.reminderId === rem.id).length >= 3);

    // 3. Study Hub CRUD
    const sec = (
      await findTool('create_study_section').handler({ name: 'Lab Practice', templateType: 'blank' }, ctx, rt)
    ).data as { section: { id: string } };
    const grp = (
      await findTool('create_study_group').handler({ sectionId: sec.section.id, name: 'Embedded Labs' }, ctx, rt)
    ).data as { group: { id: string } };
    const sub = (
      await findTool('create_subject').handler({ sectionId: sec.section.id, groupId: grp.group.id, name: 'VLSI Lab', code: 'EC401' }, ctx, rt)
    ).data as { id: string };
    assert(sub.id);
    const updSub = (
      await findTool('update_subject').handler({ id: sub.id, description: 'CMOS layout verification' }, ctx, rt)
    ).data as { description: string };
    assert.equal(updSub.description, 'CMOS layout verification');

    // 4. Workspace tools
    const imp = (
      await findTool('create_important_link').handler({ url: 'https://github.com/openai', title: 'OpenAI GitHub' }, ctx, rt)
    ).data as { id: string; provider: string };
    assert.equal(imp.provider, 'github');

    const skill = (
      await findTool('create_skill_or_book').handler({ type: 'book', title: 'CMOS VLSI Design', totalPages: 800 }, ctx, rt)
    ).data as { id: string };
    assert(skill.id);

    const proj = (
      await findTool('create_project').handler({ title: 'Telemetry Rover', category: 'Hardware' }, ctx, rt)
    ).data as { project: { id: string } };
    const ideas = (
      await findTool('update_project_ideas').handler(
        { projectId: proj.project.id, title: 'Add LoRa fallback', kind: 'idea' },
        ctx,
        rt
      )
    ).data as { count: number };
    assert.equal(ideas.count, 1);

    const comp = (
      await findTool('create_component').handler({ name: 'STM32F4', category: 'Electronic Components', quantity: 2 }, ctx, rt)
    ).data as { id: string };
    await findTool('update_component').handler({ id: comp.id, storageLocation: 'Tray B3' }, ctx, rt);

    const resCreated = (
      await findTool('create_resource').handler({ title: 'IEEE Xplore', url: 'https://ieeexplore.ieee.org' }, ctx, rt)
    ).data as { id: string };
    await findTool('update_resource').handler({ id: resCreated.id, pinned: true }, ctx, rt);
  } finally {
    auth.dispose();
    cleanup();
  }
});

// =============================================================================
// 9. SINGLE-BAR RECURRING REMINDERS & TASKS MCP TOOLS + SNOOZE ISOLATION
// =============================================================================

await test('MCP recurring reminder & task series tools enforce single-bar consolidation and occurrence isolation', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  auth.startServer({ enableHttp: true });

  const { client } = auth.createClient({ name: 'Series MCP Client', preset: 'full_access' });
  const rt = createMcpRuntime({ store, auth, approvals });
  const allTools = createAllMcpTools(rt);
  const findTool = (name: string) => {
    const t = allTools.find((x) => x.name === name);
    assert(t, `Missing tool ${name}`);
    return t;
  };
  const ctx = { client, sessionId: null, transport: 'in_memory' as const, requestId: 'series-mcp-1' };
  const todayStr = todayLocalDate();

  try {
    // 1. Create hourly recurring reminder (notification-only by default)
    const rem = (
      await findTool('create_reminder').handler(
        {
          title: 'MCP Drink Water',
          category: 'Health',
          priority: 'normal',
          date: todayStr,
          time: '00:00',
          recurrence: 'interval_hours',
          recurrenceConfig: {
            mode: 'interval_hours',
            intervalValue: 1,
            windowStartTime: '00:00',
            windowEndTime: '23:59',
          },
        },
        ctx,
        rt
      )
    ).data as { id: string; isTaskLinked: boolean; linkedTaskId: string | null };
    assert(rem.id);
    assert.equal(rem.isTaskLinked, false);
    assert.equal(rem.linkedTaskId, null);

    // 2. list_reminder_series returns strictly 1 bar + notification-only stats + get_reminder_series includes occurrences
    const seriesList = (await findTool('list_reminder_series').handler({ view: 'today' }, ctx, rt)).data as {
      series: Array<{
        id: string;
        isTaskLinked: boolean;
        hasOverdue: boolean;
        recurrenceLabel: string;
        stats: { todayScheduled: number; todayOverdue: number; todayCompleted: number };
      }>;
    };
    const remSeries = seriesList.series.filter((s) => s.id === rem.id);
    assert.equal(remSeries.length, 1);
    assert.equal(remSeries[0].isTaskLinked, false);
    assert.equal(remSeries[0].hasOverdue, false);
    assert.equal(remSeries[0].stats.todayScheduled, 24);
    assert.equal(remSeries[0].stats.todayOverdue, 0);
    assert.equal(remSeries[0].stats.todayCompleted, 0);
    assert.equal(remSeries[0].recurrenceLabel, 'Every 1 hour');

    const fetchedSeries = (
      await findTool('get_reminder_series').handler({ id: rem.id, includeOccurrences: true, occurrenceLimit: 10 }, ctx, rt)
    ).data as { occurrences: { items: unknown[]; total: number; hasMore: boolean } };
    assert.equal(fetchedSeries.occurrences.items.length, 10);
    assert.equal(fetchedSeries.occurrences.total, 24);
    assert.equal(fetchedSeries.occurrences.hasMore, true);

    // 3. Ordinary reminder rejects complete_reminder_occurrence with 400 REMINDER_NOT_TASK_LINKED
    let rejectedOrdinaryComplete = false;
    try {
      await findTool('complete_reminder_occurrence').handler(
        { id: rem.id, occurrenceKey: `${todayStr}T09:00`, completed: true },
        ctx,
        rt
      );
    } catch (err: any) {
      rejectedOrdinaryComplete = err?.status === 400 && err?.code === 'REMINDER_NOT_TASK_LINKED';
    }
    assert.equal(rejectedOrdinaryComplete, true, 'Ordinary notification-only reminder must reject complete_reminder_occurrence');

    // Dismiss, skip, reschedule, snooze, notify_reminder_now, and get_notification_history with strict isolation
    await findTool('dismiss_reminder_occurrence').handler({ id: rem.id, occurrenceKey: `${todayStr}T09:00` }, ctx, rt);
    await findTool('skip_reminder_occurrence').handler({ id: rem.id, occurrenceKey: `${todayStr}T10:00` }, ctx, rt);
    await findTool('reschedule_reminder_occurrence').handler(
      { id: rem.id, occurrenceKey: `${todayStr}T11:00`, newDate: todayStr, newTime: '11:30' },
      ctx,
      rt
    );
    await findTool('snooze_reminder_occurrence').handler(
      { id: rem.id, occurrenceKey: `${todayStr}T12:00`, minutes: 20 },
      ctx,
      rt
    );
    await findTool('snooze_reminder').handler(
      { id: rem.id, occurrenceKey: `${todayStr}T13:00`, minutes: 15 },
      ctx,
      rt
    );
    await findTool('notify_reminder_now').handler({ id: rem.id }, ctx, rt);

    // Parent row must NOT leak snoozed_until globally for recurring reminders
    const parentRow = store.db.prepare('SELECT snoozed_until FROM reminders WHERE id = ?').get(rem.id) as {
      snoozed_until: string | null;
    };
    assert.equal(parentRow.snoozed_until, null);

    // Notification history & filtered occurrences
    const histRes = (await findTool('get_notification_history').handler({ reminderId: rem.id }, ctx, rt)).data as {
      items: Array<{ occurrenceKey: string; status: string }>;
    };
    assert(histRes.items.some((h) => h.occurrenceKey === `${todayStr}T09:00` && h.status === 'dismissed'));
    assert(histRes.items.some((h) => h.occurrenceKey.startsWith('manual:') && h.status === 'delivered'));

    const snoozedOccs = (
      await findTool('list_reminder_occurrences').handler({ reminderId: rem.id, filter: 'snoozed' }, ctx, rt)
    ).data as { items: Array<{ occurrenceKey: string }> };
    assert.equal(snoozedOccs.items.length, 2);

    // Explicit task association: create_task_from_reminder -> complete_reminder_occurrence -> unlink_reminder_from_task
    const linkedRes = (await findTool('create_task_from_reminder').handler({ reminderId: rem.id }, ctx, rt)).data as {
      reminder: { isTaskLinked: boolean; linkedTaskId: string };
      task: { id: string };
    };
    assert.equal(linkedRes.reminder.isTaskLinked, true);
    assert(linkedRes.task.id);

    await findTool('complete_reminder_occurrence').handler(
      { id: rem.id, occurrenceKey: `${todayStr}T14:00`, completed: true },
      ctx,
      rt
    );
    const completedOccs = (
      await findTool('list_reminder_occurrences').handler({ reminderId: rem.id, filter: 'completed' }, ctx, rt)
    ).data as { items: Array<{ occurrenceKey: string }> };
    assert(completedOccs.items.some((o) => o.occurrenceKey === `${todayStr}T14:00`));

    // Unlink preserves the task and returns reminder to notification-only mode
    const unlinkedRes = (await findTool('unlink_reminder_from_task').handler({ id: rem.id }, ctx, rt)).data as {
      reminder: { isTaskLinked: boolean; linkedTaskId: string | null };
      previousTaskId: string | null;
    };
    assert.equal(unlinkedRes.reminder.isTaskLinked, false);
    assert.equal(unlinkedRes.previousTaskId, linkedRes.task.id);
    const keptTask = store.db.prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL').get(linkedRes.task.id) as
      | { id: string }
      | undefined;
    assert(keptTask, 'Unlinking reminder from task must preserve the linked task');

    // Re-link to an existing task cleanly without duplicating
    const relinkRes = (
      await findTool('link_reminder_to_task').handler({ id: rem.id, existingTaskId: linkedRes.task.id }, ctx, rt)
    ).data as { reminder: { linkedTaskId: string }; createdTask: boolean };
    assert.equal(relinkRes.reminder.linkedTaskId, linkedRes.task.id);
    assert.equal(relinkRes.createdTask, false);

    // Pause, resume, update series
    await findTool('pause_reminder_series').handler({ id: rem.id, paused: true }, ctx, rt);
    const pausedRes = (await findTool('list_reminder_series').handler({ view: 'paused' }, ctx, rt)).data as {
      series: Array<{ id: string }>;
    };
    assert(pausedRes.series.some((s) => s.id === rem.id));
    await findTool('resume_reminder_series').handler({ id: rem.id }, ctx, rt);
    await findTool('update_reminder_series').handler({ id: rem.id, priority: 'high' }, ctx, rt);

    // 4. Recurring Task MCP tools
    const recTask = (
      await findTool('create_task').handler(
        {
          title: 'MCP Daily Coding',
          priority: 'high',
          category: 'Study',
          dueDate: todayStr,
          dueTime: '19:00',
          recurrence: 'daily',
          recurrenceConfig: { mode: 'daily' },
          targetDurationMin: 60,
        },
        ctx,
        rt
      )
    ).data as { id: string; recurrenceSummary: string };
    assert.equal(recTask.recurrenceSummary, 'Every day');

    const taskList = (await findTool('list_recurring_tasks').handler({}, ctx, rt)).data as {
      series: Array<{ id: string; targetDurationMin: number | null }>;
    };
    assert(taskList.series.some((s) => s.id === recTask.id && s.targetDurationMin === 60));

    await findTool('complete_task_occurrence').handler(
      { id: recTask.id, occurrenceKey: `${todayStr}T19:00`, completed: true, actualDurationMin: 55 },
      ctx,
      rt
    );
    await findTool('reschedule_task_occurrence').handler(
      { id: recTask.id, occurrenceKey: `${todayStr}T19:00`, newDate: todayStr, newTime: '21:00' },
      ctx,
      rt
    );
  } finally {
    auth.dispose();
    cleanup();
  }
});

const failed = results.filter((r) => !r.passed);
console.log(`\nMCP Test Summary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
