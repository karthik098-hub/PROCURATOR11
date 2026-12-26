import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ProcuratorDatabase } from '../src/server/db';
import { McpAuthService } from '../src/server/mcpAuthService';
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

function makeTempStore(): { rootDir: string; store: ProcuratorDatabase; cleanup: () => void } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-mcp-bg-locked-'));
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

function parseToolJson(callRes: { content: Array<{ type: string; text?: string }>; isError?: boolean }): Record<string, unknown> {
  const txt = callRes.content.find((c) => c.type === 'text')?.text || '{}';
  return JSON.parse(txt) as Record<string, unknown>;
}

async function connectMcpHttp(baseUrl: string, bearerToken: string, compact = true) {
  const endpoint = compact ? `${baseUrl}/api/mcp?discovery=compact` : `${baseUrl}/api/mcp`;
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: `Bearer ${bearerToken}` } },
  });
  const client = new Client({ name: 'violet-v0.7-test', version: '0.7.0' });
  await client.connect(transport);
  return { client, transport };
}

// =============================================================================
// 1. DEFAULT-OFF LOCKED ACCESS & STRICT TOKEN AUTH ORDER
// =============================================================================

await test('Locked state denies invalid tokens with 401 and untrusted clients with 423 while keeping admin APIs locked', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const setup = await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  assert.ok(setup.appToken);

  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  const untrusted = auth.createClient({
    name: 'Violet Untrusted Default',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
  });
  assert.equal(untrusted.client.allowWhileLocked, false, 'allowWhileLocked must default to false');

  const srv = await startLiveHttpServer(store, security);
  try {
    security.lockApp();

    // Missing/invalid bearer token -> 401 UNAUTHORIZED (never bypasses auth)
    const badTokenRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer pr_mcp_invalid_token_1234567890',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(badTokenRes.status, 401);

    // Valid untrusted client token while locked -> 423 APP_LOCKED
    const untrustedRes = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${untrusted.secretToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }),
    });
    assert.equal(untrustedRes.status, 423);

    // Admin management endpoints stay locked -> 423
    const adminRes = await fetch(`${srv.baseUrl}/api/mcp/clients`);
    assert.equal(adminRes.status, 423);

    // Health endpoint exposes non-sensitive tray status cleanly while locked
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      appLocked: boolean;
      mcpEnabled: boolean;
      mcpTrustedLockedClientsCount: number;
    };
    assert.equal(health.appLocked, true);
    assert.equal(health.mcpEnabled, true);
    assert.equal(health.mcpTrustedLockedClientsCount, 0);
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 2. REAL STREAMABLE HTTP MCP ACROSS OPEN -> LOCKED -> HEADLESS TRAY -> UNLOCKED
// =============================================================================

await test('Trusted Violet client creates/updates notes & tasks while open, locked, and closed-to-tray while enforcing Vault isolation & deletion confirmation', async () => {
  const { store, cleanup } = makeTempStore();
  const security = new SecurityService(store);
  const setup = await security.setupAppPin({ pin: '123456', confirmPin: '123456', generateAppRecoveryKey: false });
  assert.ok(setup.appToken);

  const vaultSetup = await security.setupVault({
    useAppPin: true,
    pin: '123456',
    generateRecoveryKey: false,
  });
  assert.ok(vaultSetup.vaultToken);
  const safeNote = security.createSafeNote(vaultSetup.vaultToken!, {
    title: 'UltraSecretHiddenLockedNote777',
    folderId: null,
    document: { schemaVersion: 2, flowHtml: '<p>Top secret vault data</p>', objects: [], canvasWidth: 1120, canvasHeight: 760 },
  });

  const auth = new McpAuthService(store, security);
  auth.startServer({ enableHttp: true });

  // Trusted Violet client (explicitly enabled allowWhileLocked)
  const violet = auth.createClient({
    name: 'Violet V0.7',
    clientType: 'violet',
    preset: 'personal_assistant',
    financialOptIn: false,
    allowWhileLocked: true,
  });
  assert.equal(violet.client.allowWhileLocked, true);

  // Trusted Read-Only client (allowWhileLocked=true, read_only preset -> must STILL block writes while locked)
  const reader = auth.createClient({
    name: 'Locked Read-Only Companion',
    clientType: 'custom',
    preset: 'read_only',
    financialOptIn: false,
    allowWhileLocked: true,
  });

  // Untrusted sibling client (allowWhileLocked=false -> must be severed when App Lock engages)
  const sibling = auth.createClient({
    name: 'Untrusted Sibling',
    clientType: 'cursor',
    preset: 'full_access',
    financialOptIn: false,
    allowWhileLocked: false,
  });

  const srv = await startLiveHttpServer(store, security);
  try {
    // -------------------------------------------------------------------------
    // PHASE A: GUI OPEN / UNLOCKED
    // -------------------------------------------------------------------------
    const openConn = await connectMcpHttp(srv.baseUrl, violet.secretToken, true);
    const siblingConn = await connectMcpHttp(srv.baseUrl, sibling.secretToken, false);

    const openNoteCall = await openConn.client.callTool({
      name: 'create_note',
      arguments: {
        title: 'Violet Open-State Note',
        plainText: 'Created directly while Procurator is unlocked.',
      },
    });
    assert.notEqual(openNoteCall.isError, true, 'Unlocked create_note must succeed without confirmation');
    const openNoteData = parseToolJson(openNoteCall as { content: Array<{ type: string; text?: string }> }) as {
      note?: { id?: string };
    };
    assert.ok(typeof openNoteData.note?.id === 'string' && openNoteData.note.id.length > 0);

    // -------------------------------------------------------------------------
    // PHASE B: APP LOCKED — EXISTING SESSION PERSISTS FOR TRUSTED CLIENT ONLY
    // -------------------------------------------------------------------------
    security.lockApp();

    // Untrusted sibling's open session must now fail with 423/error
    await assert.rejects(
      () => siblingConn.client.callTool({ name: 'list_tasks', arguments: {} }),
      'Untrusted client session must be terminated on App Lock'
    );
    await siblingConn.client.close().catch(() => {});

    // Trusted Violet's already-open session continues seamlessly while locked!
    const lockedSameSessionNote = await openConn.client.callTool({
      name: 'create_note',
      arguments: {
        title: 'Violet Locked-State Persistent Note',
        plainText: 'Created while locked over persistent session.',
      },
    });
    assert.notEqual(lockedSameSessionNote.isError, true, 'Trusted client persistent session must work while locked');
    await openConn.transport.terminateSession().catch(() => {});
    await openConn.client.close();

    // -------------------------------------------------------------------------
    // PHASE C: FRESH HEADLESS / CLOSED-TO-TRAY CONNECTION WHILE LOCKED
    // -------------------------------------------------------------------------
    const healthWhileLocked = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as {
      appLocked: boolean;
      mcpEnabled: boolean;
      mcpTrustedLockedClientsCount: number;
    };
    assert.equal(healthWhileLocked.appLocked, true);
    assert.equal(healthWhileLocked.mcpEnabled, true);
    assert.equal(healthWhileLocked.mcpTrustedLockedClientsCount, 2);

    const freshLockedConn = await connectMcpHttp(srv.baseUrl, violet.secretToken, true);

    // 1. Authorized non-destructive note creation + append + read without confirmation
    const createdLockedNoteRes = await freshLockedConn.client.callTool({
      name: 'create_note',
      arguments: {
        title: 'Violet Headless Tray Note',
        plainText: 'Initial note body from Violet while GUI closed/locked.',
      },
    });
    assert.notEqual(createdLockedNoteRes.isError, true);
    const lockedNote = parseToolJson(createdLockedNoteRes as { content: Array<{ type: string; text?: string }> }) as {
      note?: { id?: string };
    };
    const lockedNoteId = String(lockedNote.note?.id || '');
    assert.ok(lockedNoteId);

    const appendRes = await freshLockedConn.client.callTool({
      name: 'append_note',
      arguments: {
        id: lockedNoteId,
        text: 'Appended cleanly while locked in system tray.',
      },
    });
    assert.notEqual(appendRes.isError, true, 'append_note must succeed without confirmation while locked');

    const readBackRes = await freshLockedConn.client.callTool({
      name: 'get_note',
      arguments: { id: lockedNoteId },
    });
    assert.notEqual(readBackRes.isError, true);
    const readBackData = parseToolJson(readBackRes as { content: Array<{ type: string; text?: string }> }) as {
      note?: { title?: string; plainText?: string };
    };
    assert.equal(readBackData.note?.title, 'Violet Headless Tray Note');
    assert.ok(String(readBackData.note?.plainText || '').includes('Appended cleanly while locked'));

    // 2. Authorized non-destructive task creation + completion without confirmation
    const taskRes = await freshLockedConn.client.callTool({
      name: 'create_task',
      arguments: { title: 'Review DSP Lecture Notes', priority: 'high' },
    });
    assert.notEqual(taskRes.isError, true);
    const taskData = parseToolJson(taskRes as { content: Array<{ type: string; text?: string }> });
    const taskId = String(taskData.id || (taskData.task as { id?: string } | undefined)?.id || '');
    assert.ok(taskId);
    const completeRes = await freshLockedConn.client.callTool({
      name: 'complete_task',
      arguments: { id: taskId },
    });
    assert.notEqual(completeRes.isError, true);

    // 3. Module permissions still strictly enforced while locked (read_only cannot create)
    const readerConn = await connectMcpHttp(srv.baseUrl, reader.secretToken, false);
    const readerList = await readerConn.client.callTool({ name: 'list_notes', arguments: {} });
    assert.notEqual(readerList.isError, true, 'Trusted read_only client can read notes while locked');
    const readerWrite = await readerConn.client.callTool({
      name: 'create_note',
      arguments: { title: 'Should Fail', plainText: 'Unauthorized write' },
    });
    assert.equal(readerWrite.isError, true, 'Trusted read_only client must NOT create notes while locked');
    await readerConn.transport.terminateSession().catch(() => {});
    await readerConn.client.close();

    // 4. Permanent Safe Notes Vault isolation while locked
    const vaultProbe = await freshLockedConn.client.callTool({
      name: 'get_note',
      arguments: { id: safeNote.id },
    });
    assert.equal(vaultProbe.isError, true);
    assert.equal(
      parseToolJson(vaultProbe as { content: Array<{ type: string; text?: string }> }).error,
      'VAULT_ISOLATION'
    );
    const vaultSearch = await freshLockedConn.client.callTool({
      name: 'search_notes',
      arguments: { query: 'UltraSecretHiddenLockedNote777' },
    });
    assert.notEqual(vaultSearch.isError, true);
    assert.equal(
      ((parseToolJson(vaultSearch as { content: Array<{ type: string; text?: string }> }).notes as unknown[]) || []).length,
      0
    );
    const vaultKeywordSearch = await freshLockedConn.client.callTool({
      name: 'search_notes',
      arguments: { query: 'vault' },
    });
    assert.equal(vaultKeywordSearch.isError, true);
    assert.equal(
      parseToolJson(vaultKeywordSearch as { content: Array<{ type: string; text?: string }> }).error,
      'VAULT_ISOLATION'
    );

    // 5. Mandatory deletion confirmation while locked (cannot execute or self-approve)
    const deleteReq = await freshLockedConn.client.callTool({
      name: 'delete_note',
      arguments: { id: lockedNoteId },
    });
    assert.notEqual(deleteReq.isError, true);
    const deleteData = parseToolJson(deleteReq as { content: Array<{ type: string; text?: string }> });
    assert.equal(deleteData.status, 'approval_required', 'Deletion while locked MUST require explicit UI approval');
    const approvalId = String(deleteData.approvalId);
    assert.ok(approvalId);

    // Verify note was NOT deleted yet
    const stillActiveRow = store.db.prepare('SELECT deleted_at FROM notes WHERE id = ?').get(lockedNoteId) as {
      deleted_at: string | null;
    };
    assert.equal(stillActiveRow.deleted_at, null);

    // Attempting UI approval while locked fails closed with 423 APP_LOCKED
    const lockedApproveRes = await fetch(`${srv.baseUrl}/api/mcp/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(lockedApproveRes.status, 423);

    // Health reflects the pending approval for the tray menu
    const healthPending = (await (await fetch(`${srv.baseUrl}/api/health`)).json()) as {
      mcpPendingApprovalsCount: number;
    };
    assert.equal(healthPending.mcpPendingApprovalsCount, 1);

    // -------------------------------------------------------------------------
    // PHASE D: USER UNLOCKS & APPROVES QUEUED DELETION
    // -------------------------------------------------------------------------
    const unlocked = await security.unlockApp('123456');
    const approveRes = await fetch(`${srv.baseUrl}/api/mcp/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Procurator-App-Token': unlocked.appToken,
      },
      body: '{}',
    });
    assert.equal(approveRes.status, 200);
    const approvedJson = (await approveRes.json()) as { status: string };
    assert.equal(approvedJson.status, 'consumed');

    const deletedAfterApprove = store.db.prepare('SELECT deleted_at FROM notes WHERE id = ?').get(lockedNoteId) as {
      deleted_at: string | null;
    };
    assert.ok(deletedAfterApprove.deleted_at, 'Note must be soft-deleted only after unlocked UI confirmation');

    // -------------------------------------------------------------------------
    // PHASE E: DISABLING TRUSTED ACCESS OR REVOKING CLIENT TAKES EFFECT IMMEDIATELY
    // -------------------------------------------------------------------------
    const disableRes = await fetch(`${srv.baseUrl}/api/mcp/clients/${violet.client.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Procurator-App-Token': unlocked.appToken,
      },
      body: JSON.stringify({ allowWhileLocked: false }),
    });
    assert.equal(disableRes.status, 200);
    const disabledClient = (await disableRes.json()) as { allowWhileLocked: boolean };
    assert.equal(disabledClient.allowWhileLocked, false);

    security.lockApp();

    const blockedAfterToggle = await fetch(`${srv.baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${violet.secretToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'initialize', params: {} }),
    });
    assert.equal(blockedAfterToggle.status, 423, 'Disabling allowWhileLocked must immediately block locked access');

    await freshLockedConn.client.close().catch(() => {});
  } finally {
    auth.dispose();
    await srv.close();
    cleanup();
  }
});

// =============================================================================
// 3. ELECTRON PERSISTENT SYSTEM TRAY, HIDDEN STARTUP & GENUINE QUIT CONTRACT
// =============================================================================

await test('Electron main.cjs & preload.cjs pass Node syntax check and implement tray keep-alive, hidden Windows startup, and genuine Quit', () => {
  const mainPath = path.resolve(process.cwd(), 'electron', 'main.cjs');
  const preloadPath = path.resolve(process.cwd(), 'electron', 'preload.cjs');

  execFileSync(process.execPath, ['--check', mainPath], { stdio: 'pipe' });
  execFileSync(process.execPath, ['--check', preloadPath], { stdio: 'pipe' });

  const mainSrc = fs.readFileSync(mainPath, 'utf8');
  const preloadSrc = fs.readFileSync(preloadPath, 'utf8');

  assert(mainSrc.includes('Tray'), 'electron/main.cjs must import and use Electron Tray');
  assert(mainSrc.includes('Menu'), 'electron/main.cjs must build a system tray Menu');
  assert(mainSrc.includes('setLoginItemSettings'), 'electron/main.cjs must configure Windows startup via setLoginItemSettings');
  assert(mainSrc.includes('--background'), 'electron/main.cjs must support --background hidden startup launch');
  assert(mainSrc.includes("mainWindow.on('close'"), 'electron/main.cjs must intercept main window close to hide to tray');
  assert(mainSrc.includes('WINDOW_ALL_CLOSED_TRAY_KEEPALIVE'), 'window-all-closed must preserve backend when tray keep-alive is enabled');
  assert(mainSrc.includes('function quitApplication'), 'electron/main.cjs must provide a genuine quit path that stops backend');
  assert(mainSrc.includes("ipcMain.handle('procurator:quit-app'"), 'main.cjs must expose procurator:quit-app IPC');
  assert(mainSrc.includes("ipcMain.handle('procurator:update-background-settings'"), 'main.cjs must expose background settings IPC');

  assert(preloadSrc.includes('quitApp:'), 'preload.cjs must expose quitApp');
  assert(preloadSrc.includes('hideToTray:'), 'preload.cjs must expose hideToTray');
  assert(preloadSrc.includes('getBackgroundSettings:'), 'preload.cjs must expose getBackgroundSettings');
  assert(preloadSrc.includes('updateBackgroundSettings:'), 'preload.cjs must expose updateBackgroundSettings');
});

// =============================================================================
// 4. MIGRATION V28 SCHEMA PRESERVATION CHECK
// =============================================================================

await test('Schema Migration v28 adds allow_while_locked defaulting to 0 and preserves existing SQLite data', () => {
  const { store, cleanup } = makeTempStore();
  try {
    assert(store.getSchemaVersion() >= 28, `Expected schema version >= 28, got ${store.getSchemaVersion()}`);
    const cols = store.db.prepare('PRAGMA table_info(mcp_clients)').all() as Array<{ name: string; dflt_value: string | null }>;
    const col = cols.find((c) => c.name === 'allow_while_locked');
    assert.ok(col, 'mcp_clients must contain allow_while_locked column');
    assert.equal(col.dflt_value, '0', 'allow_while_locked must default to 0');
  } finally {
    cleanup();
  }
});

const failed = results.filter((r) => !r.passed);
console.log(`\nSummary: ${results.length - failed.length} passed, ${failed.length} failed.`);
if (failed.length > 0) {
  process.exit(1);
}
