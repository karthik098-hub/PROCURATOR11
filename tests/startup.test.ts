import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import {
  buildCompleteBackupArchive,
  createVerifiedBackupFile,
  restoreBackupFileStreaming,
  verifyBackupArchive,
  verifyBackupFileStreaming,
  writeBackupToFile,
} from '../src/server/backupService';
import { createApiRouter } from '../src/server/routes';
import {
  createSplashCompletionController,
  executeWithStartupRetry,
  isTransientStartupError,
  sanitizeDiagnosticText,
  STARTUP_TIMEOUT_DEFAULTS,
} from '../src/shared/startupStateMachine';
import { PROCURATOR_LOGO_FALLBACK_SRC, PROCURATOR_LOGO_SRC } from '../src/shared/branding';

const require = createRequire(import.meta.url);
const startupCore = require('../electron/startupCore.cjs') as {
  STARTUP_STAGES: Record<string, string>;
  DEFAULT_TIMEOUTS: Record<string, number>;
  parseSafeModeFlag: (argv: string[], env?: Record<string, string>) => boolean;
  sanitizeDiagnosticText: (input: string) => string;
  isValidPngBuffer: (buf: Buffer) => boolean;
  resolveBrandingLogo: (opts?: Record<string, unknown>) => {
    loaded: boolean;
    dataUri: string | null;
    filePath: string | null;
    source: string;
    sizeBytes: number;
    usedFallback: boolean;
    error: string | null;
    diagnostics: string[];
  };
  StartupLogger: new (dataDir: string, opts?: { maxBytes?: number; maxBackups?: number }) => {
    logPath: string;
    info: (event: string, detail?: string) => string;
    warn: (event: string, detail?: string) => string;
    error: (event: string, detail?: string) => string;
    readTail: (maxLines?: number) => string;
  };
  StartupStateMachine: new (opts?: Record<string, unknown>) => {
    reset: (inc?: boolean) => void;
    transition: (stage: string, msg?: string) => Record<string, unknown>;
    updateMessage: (msg: string, opts?: { migrating?: boolean }) => Record<string, unknown>;
    fail: (code: string, msg: string, details?: string) => Record<string, unknown>;
    getSnapshot: () => {
      stage: string;
      message: string;
      safeMode: boolean;
      migrating: boolean;
      elapsedMs: number;
      attempt: number;
      history: Array<{ stage: string; message: string; durationMs?: number }>;
      failure: { failedStage: string; errorCode: string; message: string; elapsedMs: number } | null;
    };
  };
  StartupWatchdog: new (opts?: {
    timeoutMs?: number;
    migrationGraceMs?: number;
    onTimeout?: (info: { elapsedMs: number; migrating: boolean }) => void;
  }) => {
    start: () => void;
    heartbeat: (opts?: { migrating?: boolean }) => void;
    stop: () => void;
  };
  findAvailablePort: (preferred?: number) => Promise<number>;
  waitForBackendHealth: (opts: Record<string, unknown>) => Promise<{
    health: Record<string, unknown>;
    elapsedMs: number;
  }>;
};

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    results.push({ name, passed: false, error: msg });
    console.error(`FAIL  ${name}\n      ${msg}`);
  }
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function startTempExpressServer(dataDir: string): Promise<{
  url: string;
  port: number;
  store: ProcuratorDatabase;
  close: () => Promise<void>;
}> {
  const store = new ProcuratorDatabase(dataDir, { allowAutoMigrate: false });
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(store));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    store,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    },
  };
}

async function main() {
  console.log('\n=== PROCURATOR STARTUP & BRANDING REGRESSION SUITE ===\n');

  const workspaceRoot = process.cwd();

  // 1. Official logo & packaging configuration integrity
  await test('BOOT-01: Official logo is centralized, byte-identical to public/icon.png, and included in electron-builder.json', () => {
    const iconPath = path.join(workspaceRoot, 'public', 'icon.png');
    const brandLogoPath = path.join(workspaceRoot, 'public', 'assets', 'branding', 'procurator-logo.png');
    assert.ok(fs.existsSync(iconPath), 'public/icon.png must exist');
    assert.ok(fs.existsSync(brandLogoPath), 'public/assets/branding/procurator-logo.png must exist');
    assert.equal(sha256File(iconPath), sha256File(brandLogoPath), 'Official logo must match public/icon.png byte-for-byte');
    assert.ok(startupCore.isValidPngBuffer(fs.readFileSync(brandLogoPath)), 'Official logo must be a valid PNG');

    assert.equal(PROCURATOR_LOGO_SRC, '/assets/branding/procurator-logo.png');
    assert.equal(PROCURATOR_LOGO_FALLBACK_SRC, '/icon.png');

    // Verify no stale AI Studio hashed logo reference remains in startup/branding files
    const filesToCheck = [
      'electron/main.cjs',
      'src/client/components/ProcuratorLogo.tsx',
      'src/client/components/StartupSplashScreen.tsx',
      'index.html',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(workspaceRoot, rel), 'utf8');
      assert.ok(!content.includes('b852df75e5ad8a9bd4c5c913d242e37d'), `${rel} must not hardcode AI Studio hashed logo`);
    }

    // Verify electron-builder.json preserves identity and includes branding + startup assets
    const builderCfg = JSON.parse(fs.readFileSync(path.join(workspaceRoot, 'electron-builder.json'), 'utf8')) as {
      appId: string;
      productName: string;
      files: string[];
      nsis: { deleteAppDataOnUninstall: boolean };
    };
    assert.equal(builderCfg.appId, 'com.procurator.desktop');
    assert.equal(builderCfg.productName, 'Procurator');
    assert.equal(builderCfg.nsis.deleteAppDataOnUninstall, false);
    assert.ok(builderCfg.files.includes('public/assets/branding/**/*'), 'electron-builder.json must package branding assets');
    assert.ok(builderCfg.files.includes('public/assets/startup/**/*'), 'electron-builder.json must package startup video assets');
    assert.ok(builderCfg.files.includes('public/icon.png'), 'electron-builder.json must package public/icon.png');
  });

  // 2. Base64 logo resolution: primary, missing primary -> icon fallback, corrupted -> text-only fallback
  await test('BOOT-02: Native splash logo loader embeds verified Base64 PNG, falls back to icon.png, and handles corrupt/missing logos without empty white box', () => {
    const resolved = startupCore.resolveBrandingLogo({ appPath: workspaceRoot });
    assert.equal(resolved.loaded, true);
    assert.equal(resolved.usedFallback, false);
    assert.ok(resolved.dataUri && resolved.dataUri.startsWith('data:image/png;base64,'));
    assert.equal(resolved.source, 'public/assets/branding/procurator-logo.png');

    // Missing primary -> fallback to valid icon.png
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-logo-'));
    try {
      const fakeIcon = path.join(tmpDir, 'icon.png');
      fs.copyFileSync(path.join(workspaceRoot, 'public', 'icon.png'), fakeIcon);
      const fallbackRes = startupCore.resolveBrandingLogo({
        candidates: [
          { path: path.join(tmpDir, 'does-not-exist.png'), label: 'primary', isFallback: false },
          { path: fakeIcon, label: 'icon-fallback', isFallback: true },
        ],
      });
      assert.equal(fallbackRes.loaded, true);
      assert.equal(fallbackRes.usedFallback, true);
      assert.equal(fallbackRes.source, 'icon-fallback');
      assert.ok(fallbackRes.dataUri?.startsWith('data:image/png;base64,'));

      // Corrupted primary AND corrupted fallback -> text-only fallback + diagnostic error
      const corruptPrimary = path.join(tmpDir, 'corrupt1.png');
      const corruptFallback = path.join(tmpDir, 'corrupt2.png');
      fs.writeFileSync(corruptPrimary, Buffer.from('NOT_A_VALID_PNG_HEADER_BYTES_1234567890'));
      fs.writeFileSync(corruptFallback, Buffer.from('STILL_CORRUPT_DATA_12345678901234567890'));

      const textFallback = startupCore.resolveBrandingLogo({
        candidates: [
          { path: corruptPrimary, label: 'corrupt-primary', isFallback: false },
          { path: corruptFallback, label: 'corrupt-fallback', isFallback: true },
        ],
      });
      assert.equal(textFallback.loaded, false);
      assert.equal(textFallback.dataUri, null);
      assert.equal(textFallback.source, 'text-only-fallback');
      assert.ok(textFallback.error && textFallback.error.includes('corrupt-png-header'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 3. Dedicated regression test for React fadingOut timer cancellation bug & Strict Mode
  await test('BOOT-03: Splash completion controller executes onFinished exactly once across fadingOut state updates, rerenders, and Strict Mode', async () => {
    let fadeCalls = 0;
    let completeCalls = 0;

    const controller = createSplashCompletionController({
      fadeDurationMs: 40,
      onStartFade: () => {
        fadeCalls += 1;
        // Simulate React re-rendering immediately with fadingOut=true and calling triggerIfReady again
        controller.triggerIfReady(true);
      },
      onComplete: () => {
        completeCalls += 1;
      },
    });

    // Not ready yet -> does nothing
    assert.equal(controller.triggerIfReady(false), false);
    assert.equal(fadeCalls, 0);
    assert.equal(completeCalls, 0);

    // Ready -> starts fade once; subsequent rerender triggers are harmless no-ops
    assert.equal(controller.triggerIfReady(true), true);
    assert.equal(controller.triggerIfReady(true), false);
    assert.equal(controller.triggerIfReady(true), false);
    assert.equal(fadeCalls, 1);

    await new Promise((r) => setTimeout(r, 90));
    assert.equal(completeCalls, 1, 'onFinished must fire exactly once and never be cancelled by setFadingOut(true)');

    // Extra calls after completion must remain no-ops
    assert.equal(controller.triggerIfReady(true), false);
    assert.equal(completeCalls, 1);

    // Replay reset works cleanly for Settings preview
    controller.reset();
    assert.equal(controller.triggerIfReady(true), true);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(completeCalls, 2);
    controller.dispose();
  });

  // 4. Explicit Startup State Machine transitions & failure isolation
  await test('BOOT-04: Explicit startup state machine tracks every required stage, durations, and controlled FAILED transitions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-sm-'));
    try {
      const logger = new startupCore.StartupLogger(tmpDir);
      const sm = new startupCore.StartupStateMachine({ safeMode: false, logger });
      assert.equal(sm.getSnapshot().stage, 'STARTING');

      const stages = [
        'CHECKING_DATA_DIRECTORY',
        'STARTING_BACKEND',
        'WAITING_FOR_BACKEND',
        'CHECKING_DATABASE',
        'INITIALIZING_SECURITY',
        'LOADING_WORKSPACE',
        'RENDERER_READY',
        'READY',
      ];
      for (const s of stages) {
        sm.transition(s);
      }
      const snap = sm.getSnapshot();
      assert.equal(snap.stage, 'READY');
      assert.equal(snap.history.length, 9);
      assert.equal(snap.failure, null);

      // Separate failure transition from CHECKING_DATABASE
      const smFail = new startupCore.StartupStateMachine({ safeMode: true, logger });
      smFail.transition('CHECKING_DATA_DIRECTORY');
      smFail.transition('STARTING_BACKEND');
      smFail.transition('CHECKING_DATABASE');
      smFail.fail('STARTUP_DATABASE_TIMEOUT', 'Database locked by external process', 'SQLITE_BUSY');
      const failSnap = smFail.getSnapshot();
      assert.equal(failSnap.stage, 'FAILED');
      assert.equal(failSnap.safeMode, true);
      assert.equal(failSnap.failure?.failedStage, 'CHECKING_DATABASE');
      assert.equal(failSnap.failure?.errorCode, 'STARTUP_DATABASE_TIMEOUT');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 5. Persistent rotating startup logger & strict secret redaction
  await test('BOOT-05: StartupLogger writes to <dataDir>/logs/startup.log, rotates files cleanly, and redacts sensitive secrets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-log-'));
    try {
      const logger = new startupCore.StartupLogger(tmpDir, { maxBytes: 4096, maxBackups: 2 });
      logger.info(
        'AUTH_CHECK',
        'Authorization: Bearer supersecret_tok_999 X-Procurator-Vault-Token: vault_secret_abc {"pin":"007391","passphrase":"my secret phrase","recoveryKey":"REC-12345"} ghp_abcdefghijklmnopqrstuvwxyz123456'
      );

      assert.ok(fs.existsSync(logger.logPath), 'startup.log must be created inside <dataDir>/logs/');
      const tail = logger.readTail(20);
      assert.ok(!tail.includes('supersecret_tok_999'), 'Bearer token must be redacted');
      assert.ok(!tail.includes('vault_secret_abc'), 'Vault token must be redacted');
      assert.ok(!tail.includes('007391'), 'PIN must be redacted');
      assert.ok(!tail.includes('my secret phrase'), 'Passphrase must be redacted');
      assert.ok(!tail.includes('REC-12345'), 'Recovery key must be redacted');
      assert.ok(!tail.includes('ghp_abcdefghijklmnopqrstuvwxyz123456'), 'GitHub token must be redacted');
      assert.ok(sanitizeDiagnosticText('password=hello123').includes('[REDACTED]'));

      // Trigger log rotation
      for (let i = 0; i < 90; i++) {
        logger.info('ROTATION_FILL', `line-${i}-` + 'x'.repeat(80));
      }
      assert.ok(fs.existsSync(`${logger.logPath}.1`), 'Log rotation must create startup.log.1');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 6. Port 3000 occupied -> automatic fallback port discovery
  await test('BOOT-06: findAvailablePort recovers automatically when preferred port is already occupied', async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    const occupiedPort = (blocker.address() as { port: number }).port;
    try {
      const chosen = await startupCore.findAvailablePort(occupiedPort);
      assert.notEqual(chosen, occupiedPort, 'Must pick an alternate port when preferred port is occupied');
      assert.ok(chosen > 0 && chosen < 65536);

      const ephemeral = await startupCore.findAvailablePort(0);
      assert.ok(ephemeral > 0 && ephemeral < 65536, `findAvailablePort(0) must resolve non-zero port, got ${ephemeral}`);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  // 7. Backend crash aborts waitForBackendHealth immediately (no infinite hang)
  await test('BOOT-07: Backend process crash aborts health wait immediately with STARTUP_BACKEND_CRASHED', async () => {
    let crashInjected = false;
    setTimeout(() => {
      crashInjected = true;
    }, 80);

    const start = Date.now();
    await assert.rejects(
      () =>
        startupCore.waitForBackendHealth({
          port: 1, // unreachable
          requestTimeoutMs: 300,
          totalTimeoutMs: 10000,
          pollIntervalMs: 40,
          getProcessFailure: () =>
            crashInjected
              ? { code: 'STARTUP_BACKEND_CRASHED', message: 'Process exited with code 1', details: 'EACCES' }
              : null,
        }),
      (err: Error & { code?: string }) => {
        assert.equal(err.code, 'STARTUP_BACKEND_CRASHED');
        return true;
      }
    );
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 3000, `Expected immediate abort on backend crash, took ${elapsed}ms`);
  });

  // 8. Hanging backend readiness endpoint triggers bounded per-request timeout + overall failure
  await test('BOOT-08: Hanging backend readiness endpoint respects per-request timeout and transitions to STARTUP_BACKEND_TIMEOUT', async () => {
    const sockets = new Set<net.Socket>();
    const hangingServer = http.createServer((_req, _res) => {
      // Intentionally never respond
    });
    hangingServer.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((resolve) => hangingServer.listen(0, '127.0.0.1', () => resolve()));
    const hangPort = (hangingServer.address() as { port: number }).port;

    try {
      const start = Date.now();
      await assert.rejects(
        () =>
          startupCore.waitForBackendHealth({
            port: hangPort,
            requestTimeoutMs: 200,
            totalTimeoutMs: 650,
            pollIntervalMs: 50,
          }),
        (err: Error & { code?: string }) => {
          assert.equal(err.code, 'STARTUP_BACKEND_TIMEOUT');
          return true;
        }
      );
      const elapsed = Date.now() - start;
      assert.ok(elapsed >= 550 && elapsed < 2500, `Expected bounded timeout, got ${elapsed}ms`);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    }
  });

  // 9. Watchdog respects active slow database migration heartbeats without premature termination
  await test('BOOT-09: Independent startup watchdog extends safely during active DB migration progress and fires when stalled', async () => {
    let fired = false;
    const wd = new startupCore.StartupWatchdog({
      timeoutMs: 250,
      migrationGraceMs: 1200,
      onTimeout: () => {
        fired = true;
      },
    });
    wd.start();
    // Simulate active migration progress heartbeats beyond ordinary 250ms timeout
    wd.heartbeat({ migrating: true });
    await new Promise((r) => setTimeout(r, 150));
    wd.heartbeat({ migrating: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(fired, false, 'Watchdog must NOT kill an active migration reporting progress');
    wd.stop();

    // Now verify stalled startup DOES trigger timeout reliably
    let stalledFired = false;
    const wdStall = new startupCore.StartupWatchdog({
      timeoutMs: 180,
      migrationGraceMs: 500,
      onTimeout: () => {
        stalledFired = true;
      },
    });
    wdStall.start();
    await new Promise((r) => setTimeout(r, 280));
    assert.equal(stalledFired, true, 'Watchdog must trigger controlled timeout when startup stalls');
    wdStall.stop();
  });

  // 10. Application Lock enabled -> /api/health returns 200 { appLocked: true } while protected APIs still enforce HTTP 423!
  await test('BOOT-10: Application Lock enabled never deadlocks startup (/api/health returns 200) while /api/bootstrap & /api/notes enforce HTTP 423', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-lock-boot-'));
    let srv = await startTempExpressServer(tmpDir);
    try {
      // Enable App Lock with PIN
      const setupRes = await fetch(`${srv.url}/api/security/app/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '004219', confirmPin: '004219' }),
      });
      assert.equal(setupRes.status, 201);

      // Restart server on same dataDir -> boots LOCKED
      await srv.close();
      srv = await startTempExpressServer(tmpDir);

      // waitForBackendHealth must succeed immediately (fixing the 423 startup freeze!)
      const ready = await startupCore.waitForBackendHealth({
        port: srv.port,
        requestTimeoutMs: 2000,
        totalTimeoutMs: 5000,
      });
      assert.equal(ready.health.ok, true);
      assert.equal(ready.health.ready, true);
      assert.equal(ready.health.dbConnected, true);
      assert.equal(ready.health.appLocked, true);

      // Security boundary remains intact: protected endpoints return 423 APP_LOCKED
      const bootRes = await fetch(`${srv.url}/api/bootstrap`);
      assert.equal(bootRes.status, 423);
      const notesRes = await fetch(`${srv.url}/api/notes`);
      assert.equal(notesRes.status, 423);
      const diagRes = await fetch(`${srv.url}/api/startup/diagnostics`);
      assert.equal(diagRes.status, 423);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // 11. Safe Mode flag parsing + backend safe-mode execution + populated workspace preservation
  await test('BOOT-11: --safe-mode flag is parsed accurately and preserves populated workspace data without bypassing security', async () => {
    assert.equal(startupCore.parseSafeModeFlag(['Procurator.exe', '--safe-mode'], {}), true);
    assert.equal(startupCore.parseSafeModeFlag(['Procurator.exe'], { PROCURATOR_SAFE_MODE: '1' }), true);
    assert.equal(startupCore.parseSafeModeFlag(['Procurator.exe'], {}), false);
    assert.equal(STARTUP_TIMEOUT_DEFAULTS.backendRequestMs, 3000);
    assert.equal(STARTUP_TIMEOUT_DEFAULTS.overallWatchdogMs, 60000);

    // Real production bundle spawn test (if dist/server.cjs exists; always built before test in CI / build:all)
    const serverBundle = path.join(workspaceRoot, 'dist', 'server.cjs');
    if (fs.existsSync(serverBundle)) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-bundle-boot-'));
      // Pre-populate DB to verify populated workspace startup + persistence
      const preStore = new ProcuratorDatabase(tmpDir, { allowAutoMigrate: false });
      preStore.db
        .prepare(
          `INSERT INTO tasks (id, title, priority, completed, created_at, updated_at) VALUES (?, ?, 'high', 0, datetime('now'), datetime('now'))`
        )
        .run('task-boot-persist-1', 'Persisted Before Restart');
      preStore.close();

      const port = await startupCore.findAvailablePort(0);
      const stdoutStages: string[] = [];
      const child = spawn(process.execPath, [serverBundle, '--safe-mode'], {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: String(port),
          PROCURATOR_HOST: '127.0.0.1',
          PROCURATOR_DATA_DIR: tmpDir,
          PROCURATOR_DIST_DIR: path.join(workspaceRoot, 'dist'),
          PROCURATOR_APP_DIR: workspaceRoot,
          PROCURATOR_SAFE_MODE: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (c) => {
        for (const l of c.toString('utf8').split(/\r?\n/)) {
          if (l.includes('[PROCURATOR_STAGE]')) stdoutStages.push(l);
        }
      });

      try {
        const boot = await startupCore.waitForBackendHealth({
          port,
          requestTimeoutMs: 3000,
          totalTimeoutMs: 15000,
          getProcessFailure: () =>
            child.exitCode !== null ? { code: 'STARTUP_BACKEND_CRASHED', message: `Exited ${child.exitCode}` } : null,
        });
        assert.equal(boot.health.ok, true);
        assert.equal(boot.health.dbConnected, true);
        assert.equal(boot.health.safeMode, true);
        assert.ok(stdoutStages.length >= 1, 'Bundled server must emit real [PROCURATOR_STAGE] telemetry');

        // Verify persisted record survived cold start of dist/server.cjs
        const tasksRes = await fetch(`http://127.0.0.1:${port}/api/tasks`);
        assert.equal(tasksRes.status, 200);
        const tasks = (await tasksRes.json()) as Array<{ id: string; title: string }>;
        assert.ok(tasks.some((t) => t.id === 'task-boot-persist-1' && t.title === 'Persisted Before Restart'));

        // Verify missing custom video returns clean 404 (triggers animated logo fallback, never crashes)
        const vidRes = await fetch(`http://127.0.0.1:${port}/api/startup/video`);
        assert.ok(vidRes.status === 200 || vidRes.status === 404);

        // Verify branding asset is served from dist/ by bundled production server
        const logoHttp = await fetch(`http://127.0.0.1:${port}/assets/branding/procurator-logo.png`);
        assert.equal(logoHttp.status, 200);
        const logoBuf = Buffer.from(await logoHttp.arrayBuffer());
        assert.ok(startupCore.isValidPngBuffer(logoBuf), 'Production server must serve valid official PNG logo');
        console.log(`      [Perf] dist/server.cjs cold start health ready in ${boot.elapsedMs}ms (dbInitMs=${boot.health.dbInitMs}ms)`);
      } finally {
        if (!child.killed) child.kill();
        await new Promise((r) => setTimeout(r, 150));
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  // 12. Electron main.cjs static architecture assertions (IPC before window, no ready-to-show-only watchdog, security intact)
  await test('BOOT-12: electron/main.cjs registers IPC before BrowserWindow, keeps sandbox/contextIsolation, and avoids ready-to-show-only watchdog', () => {
    const mainSrc = fs.readFileSync(path.join(workspaceRoot, 'electron', 'main.cjs'), 'utf8');
    const whenReadyBlock = mainSrc.slice(mainSrc.indexOf('app.whenReady()'));
    const ipcIdx = whenReadyBlock.indexOf('registerAllIpcHandlers()');
    const splashIdx = whenReadyBlock.indexOf('createSplashWindow()');
    const runIdx = whenReadyBlock.indexOf('await runStartupSequence()');
    assert.ok(ipcIdx > 0 && splashIdx > ipcIdx && runIdx > splashIdx, 'IPC handlers must be registered BEFORE creating windows');

    assert.ok(!mainSrc.includes("mainWindow.once('ready-to-show'"), 'Watchdog must not be gated inside ready-to-show');
    assert.ok(mainSrc.includes("did-fail-load"), 'Must handle renderer did-fail-load');
    assert.ok(mainSrc.includes("render-process-gone"), 'Must handle render-process-gone');
    assert.ok(mainSrc.includes("unresponsive"), 'Must handle unresponsive renderer');
    assert.ok(mainSrc.includes('sandbox: true'), 'Electron sandbox must remain enabled');
    assert.ok(mainSrc.includes('contextIsolation: true'), 'Electron contextIsolation must remain enabled');
    assert.ok(mainSrc.includes('nodeIntegration: false'), 'Electron nodeIntegration must remain disabled');
    assert.ok(!mainSrc.includes('file://${logoFile'), 'Native splash must not use blocked file:// inside data: HTML');
  });

  // 13. Renderer startup retry resilience + fail-closed terminal error preservation
  await test('BOOT-13: executeWithStartupRetry recovers from transient timeouts/503s and preserves immediate fail-closed on terminal errors', async () => {
    assert.equal(isTransientStartupError({ status: 408, code: 'REQUEST_TIMEOUT', message: 'timed out' }), true);
    assert.equal(isTransientStartupError({ status: 503, message: 'Service unavailable' }), true);
    assert.equal(isTransientStartupError({ status: 499, code: 'ABORTED', message: 'cancelled' }), false);
    assert.equal(isTransientStartupError({ status: 500, code: 'DB_CORRUPT', message: 'Database corrupted' }), false);

    // Transient timeouts -> recovers on 3rd attempt
    let transientCalls = 0;
    const retryEvents: number[] = [];
    const recovered = await executeWithStartupRetry(
      async ({ attempt }) => {
        transientCalls += 1;
        if (attempt === 1) {
          throw Object.assign(new Error('Request to /api/health timed out after 10000ms'), {
            status: 408,
            code: 'REQUEST_TIMEOUT',
          });
        }
        if (attempt === 2) {
          return { ok: false, dbConnected: false };
        }
        return { ok: true, dbConnected: true };
      },
      {
        totalBudgetMs: 5000,
        attemptTimeoutsMs: [500, 500, 500],
        retryDelayMs: 50,
        isResultReady: (v) => Boolean(v.ok && v.dbConnected),
        onRetry: ({ attempt }) => retryEvents.push(attempt),
      }
    );
    assert.equal(recovered.ok, true);
    assert.equal(transientCalls, 3);
    assert.deepEqual(retryEvents, [1, 2]);

    // Terminal error (e.g. 500 corrupt DB) -> fails immediately without retrying
    let terminalCalls = 0;
    await assert.rejects(
      () =>
        executeWithStartupRetry(
          async () => {
            terminalCalls += 1;
            throw Object.assign(new Error('Database schema mismatch'), { status: 500, code: 'SCHEMA_MISMATCH' });
          },
          {
            totalBudgetMs: 5000,
            attemptTimeoutsMs: [500, 500, 500],
            retryDelayMs: 50,
          }
        ),
      (err: Error & { code?: string }) => err.code === 'SCHEMA_MISMATCH'
    );
    assert.equal(terminalCalls, 1, 'Terminal errors must fail immediately on first attempt');

    // External AbortSignal cancels cleanly
    const abortCtrl = new AbortController();
    setTimeout(() => abortCtrl.abort(), 30);
    await assert.rejects(
      () =>
        executeWithStartupRetry(
          async () => {
            throw Object.assign(new Error('Timed out'), { status: 408, code: 'REQUEST_TIMEOUT' });
          },
          {
            totalBudgetMs: 5000,
            attemptTimeoutsMs: [500, 500, 500],
            retryDelayMs: 200,
            signal: abortCtrl.signal,
          }
        ),
      /cancelled/i
    );
  });

  // 14. Streaming backup creation, streaming verification, tamper detection & streaming restore (prevents RangeError: Invalid string length)
  await test('BOOT-14: Streaming backup create, verify, tamper rejection, and full restore handle multi-chunk binary files and 0-byte files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-stream-bak-'));
    const restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-stream-res-'));
    let dbA: ProcuratorDatabase | null = null;
    let dbB: ProcuratorDatabase | null = null;
    try {
      dbA = new ProcuratorDatabase(tmpDir, { allowAutoMigrate: false });
      dbA.db
        .prepare(
          `INSERT INTO tasks (id, title, priority, completed, created_at, updated_at) VALUES (?, ?, 'high', 0, datetime('now'), datetime('now'))`
        )
        .run('task-stream-1', 'Escaped "quote" \\ slash & math \\(x^2\\)');

      // Multi-chunk binary (> 260 KB, size not divisible by 3 so Base64 crosses multiple chunks + trailing padding)
      const largeBin = crypto.randomBytes(271_417);
      const nestedDir = path.join(dbA.paths.filesDir, 'nested', 'notes');
      fs.mkdirSync(nestedDir, { recursive: true });
      const largeFilePath = path.join(nestedDir, 'large-lecture.bin');
      fs.writeFileSync(largeFilePath, largeBin);

      // Zero-byte file edge case
      const emptyFilePath = path.join(dbA.paths.filesDir, 'empty.txt');
      fs.writeFileSync(emptyFilePath, Buffer.alloc(0));

      // Startup media file & vault blob
      fs.writeFileSync(path.join(dbA.paths.startupDir, 'intro.bin'), Buffer.from('STARTUP_VIDEO_BYTES'));
      fs.writeFileSync(path.join(dbA.paths.vaultBlobsDir, 'vault-note-1.enc'), crypto.randomBytes(1025));

      const created = createVerifiedBackupFile(dbA, 'full', 'stream-test');
      assert.ok(fs.existsSync(created.filePath), 'Streamed backup file must exist on disk');

      // Both standard JSON parser and streaming parser must validate the streamed archive identically
      const parsedVerify = verifyBackupArchive(JSON.parse(fs.readFileSync(created.filePath, 'utf8')));
      assert.equal(parsedVerify.valid, true, `Standard verify failed: ${parsedVerify.errors.join('; ')}`);

      const streamVerify = verifyBackupFileStreaming(created.filePath);
      assert.equal(streamVerify.valid, true, `Streaming verify failed: ${streamVerify.errors.join('; ')}`);
      assert.equal(streamVerify.filesCount, 3);
      assert.equal(streamVerify.blobsCount, 1);
      assert.equal(streamVerify.tableCount, parsedVerify.tableCount);
      assert.equal(streamVerify.rowCount, parsedVerify.rowCount);

      // Also verify writeBackupToFile streams cleanly without monolithic stringify
      const inMemArchive = buildCompleteBackupArchive(dbA, 'full');
      const written = writeBackupToFile(dbA, inMemArchive, 'stream-write');
      assert.equal(verifyBackupFileStreaming(written.filePath).valid, true);

      // Tampering a single byte in the archive must fail streaming verification & reject restore
      const tamperedPath = path.join(tmpDir, 'tampered.procurator');
      const rawBak = fs.readFileSync(created.filePath, 'utf8').replace('task-stream-1', 'task-stream-X');
      fs.writeFileSync(tamperedPath, rawBak, 'utf8');
      const tamperedVer = verifyBackupFileStreaming(tamperedPath);
      assert.equal(tamperedVer.valid, false);
      assert.ok(tamperedVer.errors.some((e) => e.includes('checksum mismatch')));

      // Streaming restore into fresh workspace restores DB rows, multi-chunk binary, 0-byte file, startup file, and vault blob
      dbB = new ProcuratorDatabase(restoreDir, { allowAutoMigrate: false });
      assert.throws(() => restoreBackupFileStreaming(dbB!, tamperedPath), /RESTORE_VALIDATION_FAILED/);

      const restoreRes = restoreBackupFileStreaming(dbB, created.filePath);
      assert.equal(restoreRes.success, true);
      assert.equal(restoreRes.restored, true);
      assert.equal(restoreRes.restoredFilesCount, 3);
      assert.equal(restoreRes.restoredBlobsCount, 1);
      assert.ok(restoreRes.safetyBackupFilename.startsWith('pre-restore-safety-'));

      const restoredTask = dbB.db.prepare('SELECT title FROM tasks WHERE id = ?').get('task-stream-1') as
        | { title: string }
        | undefined;
      assert.equal(restoredTask?.title, 'Escaped "quote" \\ slash & math \\(x^2\\)');

      const restoredLargeBin = fs.readFileSync(path.join(dbB.paths.filesDir, 'nested', 'notes', 'large-lecture.bin'));
      assert.equal(Buffer.compare(restoredLargeBin, largeBin), 0, 'Multi-chunk binary file must restore byte-for-byte');
      assert.equal(fs.readFileSync(path.join(dbB.paths.filesDir, 'empty.txt')).length, 0);
      assert.equal(fs.readFileSync(path.join(dbB.paths.startupDir, 'intro.bin')).toString('utf8'), 'STARTUP_VIDEO_BYTES');
    } finally {
      try {
        dbA?.close();
      } catch {
        // ignore
      }
      try {
        dbB?.close();
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(restoreDir, { recursive: true, force: true });
    }
  });

  // 15. Pre-health migration grace period + v26 -> v27 migration emits migrating: true heartbeats
  await test('BOOT-15: waitForBackendHealth extends timeout when isMigrating() is active during DB upgrade (v26 -> v27)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-mig-grace-'));
    let db: ProcuratorDatabase | null = null;
    try {
      // Create a workspace and roll back schema_migrations to v26 so opening triggers v27 migration
      db = new ProcuratorDatabase(tmpDir, { allowAutoMigrate: false });
      fs.writeFileSync(path.join(db.paths.filesDir, 'sample.bin'), crypto.randomBytes(8192));
      db.db.prepare('DELETE FROM schema_migrations WHERE version >= 27').run();
      assert.equal(db.getSchemaVersion(), 26);
      db.close();
      db = null;

      const progressEvents: Array<{ migrating?: boolean; message: string }> = [];
      db = new ProcuratorDatabase(tmpDir, {
        onProgress: (info) => progressEvents.push(info),
      });
      assert.equal(db.getSchemaVersion() >= 27, true, 'DB should upgrade from v26 to >= v27');
      assert.ok(
        progressEvents.some((e) => e.migrating === true),
        'Migration must emit migrating: true progress heartbeats before server listen'
      );
      const v27Backups = fs
        .readdirSync(db.paths.backupsDir)
        .filter((f) => f.startsWith('pre-migration-v27-') && f.endsWith('.procurator'));
      assert.equal(v27Backups.length, 1, 'v26 -> v27 upgrade must create a verified pre-migration-v27 backup');
      assert.equal(
        verifyBackupFileStreaming(path.join(db.paths.backupsDir, v27Backups[0])).valid,
        true,
        'pre-migration-v27 backup must pass streaming SHA-256 verification'
      );
      db.close();
      db = null;

      // Verify waitForBackendHealth respects isMigrating() even when backend port is not listening yet
      const server = http.createServer((_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, ready: true, dbConnected: true }));
      });
      const chosenPort = await startupCore.findAvailablePort(0);
      setTimeout(() => {
        server.listen(chosenPort, '127.0.0.1');
      }, 280);

      try {
        const res = await startupCore.waitForBackendHealth({
          port: chosenPort,
          requestTimeoutMs: 120,
          totalTimeoutMs: 180,
          migrationGraceMs: 1500,
          pollIntervalMs: 40,
          isMigrating: () => true,
        });
        assert.equal(res.health.ok, true);
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
      }
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  console.log(`\nStartup Regression Summary: ${passed}/${results.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Startup regression suite fatal error:', err);
  process.exit(1);
});
