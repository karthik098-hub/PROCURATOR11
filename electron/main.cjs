'use strict';

const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, Tray } = require('electron');
const { spawn, execFile } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const {
  STARTUP_STAGES,
  STAGE_MESSAGES,
  DEFAULT_TIMEOUTS,
  parseSafeModeFlag,
  sanitizeDiagnosticText,
  resolveBrandingLogo,
  StartupLogger,
  StartupStateMachine,
  StartupWatchdog,
  findAvailablePort,
  waitForBackendHealth,
} = require('./startupCore.cjs');

// Preserve persistent application identity across all upgrades
app.setName('Procurator');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.procurator.desktop');
}

const isSafeMode = parseSafeModeFlag(process.argv, process.env);
const hasBackgroundLaunchFlag =
  process.argv.includes('--background') || process.argv.includes('--hidden');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow = null;
let splashWindow = null;
let tray = null;
let serverProcess = null;
let serverPort = 3000;
let dataDir = null;
let logger = null;
let stateMachine = null;
let watchdog = null;
let logoAsset = null;
let startupInProgress = false;
let activeAttemptToken = 0;
let backendProcessFailure = null;
let backendStderrBuffer = [];
let ipcRegistered = false;
let pendingNotificationActivation = null;
let isQuitting = false;
let pendingStartHidden = false;
let trayBalloonShown = false;
let trayRefreshTimer = null;
let lastTrayHealth = null;
let desktopRuntimeSettings = {
  keepRunningInTray: true,
  startWithWindows: false,
  startHiddenInTray: true,
};

function parseProcuratorProtocolUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^procurator:\/\/(open|action)\?[A-Za-z0-9_=&.%:-]{4,300}$/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const host = (parsed.hostname || parsed.pathname || '').replace(/^\/+/, '').toLowerCase();
    if (host !== 'open' && host !== 'action') return null;
    const sid = parsed.searchParams.get('sid') || '';
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(sid)) return null;
    const rawOp = (parsed.searchParams.get('op') || (host === 'open' ? 'open' : '')).toLowerCase();
    if (rawOp !== 'open' && rawOp !== 'snooze_10' && rawOp !== 'mark_done') return null;
    const rawOcc = parsed.searchParams.get('occ') || '';
    const occ = rawOcc && /^[A-Za-z0-9:T_-]{1,48}$/.test(rawOcc) ? rawOcc : undefined;
    return { type: host, op: rawOp, sid, occ };
  } catch {
    return null;
  }
}

function extractProtocolActivationFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().startsWith('procurator://')) {
      const parsed = parseProcuratorProtocolUrl(arg);
      if (parsed) return parsed;
    }
  }
  return null;
}

pendingNotificationActivation = extractProtocolActivationFromArgv(process.argv);

function forwardOrStoreNotificationActivation(activation) {
  if (!activation) return;
  pendingNotificationActivation = activation;
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.webContents &&
    stateMachine &&
    stateMachine.getSnapshot().stage === STARTUP_STAGES.READY
  ) {
    mainWindow.webContents.send('procurator:notification-activated', activation);
  }
}

function runNotificationHelper(args) {
  return new Promise((resolve) => {
    const useStandaloneNode = app.isPackaged && process.platform === 'win32';
    const appPath = useStandaloneNode ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath();
    const helperScriptPath = path.join(appPath, 'dist', 'notification-helper.cjs');
    const runtime = useStandaloneNode ? path.join(process.resourcesPath, 'node-runtime', 'node.exe') : process.execPath;

    if (!fs.existsSync(runtime) || !fs.existsSync(helperScriptPath)) {
      resolve({ ok: false, errorCode: 'HELPER_MISSING', message: 'Offline notification helper bundle not found.' });
      return;
    }

    const env = { ...process.env };
    if (useStandaloneNode) {
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      delete env.NODE_PATH;
    } else {
      env.ELECTRON_RUN_AS_NODE = '1';
    }
    if (dataDir) {
      env.PROCURATOR_DATA_DIR = dataDir;
    }

    execFile(
      runtime,
      [helperScriptPath, ...args],
      {
        env,
        shell: false,
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 1024 * 1024,
      },
      (err, stdout, stderr) => {
        const out = String(stdout || '').trim();
        if (out) {
          try {
            const parsed = JSON.parse(out);
            resolve({ ok: err ? false : true, ...parsed });
            return;
          } catch {
            // fall through to structured response
          }
        }
        resolve({
          ok: !err,
          stdout: out,
          stderr: String(stderr || (err ? err.message : '')),
        });
      }
    );
  });
}

function getPermanentDataDir() {
  if (process.env.PROCURATOR_DATA_DIR && process.env.PROCURATOR_DATA_DIR.trim()) {
    return path.resolve(process.env.PROCURATOR_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || app.getPath('appData');
    return path.join(appData, 'Procurator');
  }
  return path.join(app.getPath('userData'), 'ProcuratorData');
}

function getDesktopRuntimeConfigPath() {
  return path.join(dataDir || getPermanentDataDir(), 'desktop-runtime.json');
}

function isLoginItemSupported() {
  return process.platform === 'win32' || process.platform === 'darwin';
}

function getLoginItemArgs(startHiddenInTray) {
  const args = [];
  if (process.defaultApp && process.argv.length >= 2) {
    args.push(path.resolve(process.argv[1]));
  }
  if (startHiddenInTray) {
    args.push('--background');
  }
  return args;
}

function loadDesktopRuntimeSettings() {
  const defaults = {
    keepRunningInTray: true,
    startWithWindows: false,
    startHiddenInTray: true,
  };
  let loaded = { ...defaults };
  try {
    const cfgPath = getDesktopRuntimeConfigPath();
    if (fs.existsSync(cfgPath)) {
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (raw && typeof raw === 'object') {
        if (typeof raw.keepRunningInTray === 'boolean') loaded.keepRunningInTray = raw.keepRunningInTray;
        if (typeof raw.startWithWindows === 'boolean') loaded.startWithWindows = raw.startWithWindows;
        if (typeof raw.startHiddenInTray === 'boolean') loaded.startHiddenInTray = raw.startHiddenInTray;
      }
    }
  } catch (err) {
    if (logger) logger.warn('DESKTOP_RUNTIME_CONFIG_READ_FAILED', err instanceof Error ? err.message : String(err));
  }

  if (isLoginItemSupported()) {
    try {
      const loginInfo = app.getLoginItemSettings({
        path: process.execPath,
        args: getLoginItemArgs(loaded.startHiddenInTray),
      });
      if (loginInfo && typeof loginInfo.openAtLogin === 'boolean' && loginInfo.openAtLogin && !loaded.startWithWindows) {
        loaded.startWithWindows = true;
      }
    } catch {
      // ignore login item probe errors on unsupported environments
    }
  }

  desktopRuntimeSettings = loaded;
  return loaded;
}

function applyWindowsStartupLoginItem(settings) {
  if (!isLoginItemSupported()) {
    return { supported: false, applied: false };
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(settings.startWithWindows),
      openAsHidden: Boolean(settings.startHiddenInTray),
      path: process.execPath,
      args: getLoginItemArgs(Boolean(settings.startHiddenInTray)),
    });
    if (logger) {
      logger.info(
        'LOGIN_ITEM_UPDATED',
        `openAtLogin=${Boolean(settings.startWithWindows)} hidden=${Boolean(settings.startHiddenInTray)}`
      );
    }
    return { supported: true, applied: true };
  } catch (err) {
    if (logger) logger.warn('LOGIN_ITEM_UPDATE_FAILED', err instanceof Error ? err.message : String(err));
    return { supported: true, applied: false };
  }
}

function getBackgroundSettingsPayload(extra = {}) {
  return {
    keepRunningInTray: Boolean(desktopRuntimeSettings.keepRunningInTray),
    startWithWindows: Boolean(desktopRuntimeSettings.startWithWindows),
    startHiddenInTray: Boolean(desktopRuntimeSettings.startHiddenInTray),
    loginItemSupported: isLoginItemSupported(),
    trayActive: Boolean(tray && !tray.isDestroyed()),
    backendRunning: Boolean(serverProcess),
    port: serverPort,
    platform: process.platform,
    ...extra,
  };
}

function updateDesktopRuntimeSettings(patch) {
  const next = {
    keepRunningInTray:
      patch && typeof patch.keepRunningInTray === 'boolean'
        ? patch.keepRunningInTray
        : desktopRuntimeSettings.keepRunningInTray,
    startWithWindows:
      patch && typeof patch.startWithWindows === 'boolean'
        ? patch.startWithWindows
        : desktopRuntimeSettings.startWithWindows,
    startHiddenInTray:
      patch && typeof patch.startHiddenInTray === 'boolean'
        ? patch.startHiddenInTray
        : desktopRuntimeSettings.startHiddenInTray,
  };
  desktopRuntimeSettings = next;

  try {
    const cfgPath = getDesktopRuntimeConfigPath();
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    const tmpPath = `${cfgPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, cfgPath);
  } catch (err) {
    if (logger) logger.warn('DESKTOP_RUNTIME_CONFIG_WRITE_FAILED', err instanceof Error ? err.message : String(err));
  }

  const loginRes = applyWindowsStartupLoginItem(next);
  updateTrayMenu();
  const payload = getBackgroundSettingsPayload({ loginItemApplied: loginRes.applied });
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    try {
      mainWindow.webContents.send('procurator:background-settings-changed', payload);
    } catch {
      // ignore closed webContents
    }
  }
  return payload;
}

function fetchLocalHealthSummary() {
  return new Promise((resolve) => {
    if (!serverProcess || !serverPort) {
      resolve(null);
      return;
    }
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port: serverPort,
        path: '/api/health',
        timeout: 1200,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 32768) req.destroy();
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            lastTrayHealth = parsed;
            resolve(parsed);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function lockWorkspaceFromTray() {
  if (!serverProcess || !serverPort) return;
  const req = http.request(
    {
      hostname: '127.0.0.1',
      port: serverPort,
      path: '/api/security/app/lock',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': 2 },
      timeout: 2000,
    },
    (res) => {
      res.resume();
      void fetchLocalHealthSummary().then(() => updateTrayMenu());
    }
  );
  req.on('error', () => {});
  req.write('{}');
  req.end();
}

function resolveTrayNativeIcon() {
  const candidates = [
    logoAsset && logoAsset.filePath,
    path.join(app.getAppPath(), 'public', 'assets', 'branding', 'procurator-logo.png'),
    path.join(app.getAppPath(), 'public', 'icon.png'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        let img = nativeImage.createFromPath(candidate);
        if (img && !img.isEmpty()) {
          const targetSize = process.platform === 'win32' ? 16 : 22;
          img = img.resize({ width: targetSize, height: targetSize, quality: 'best' });
          return img;
        }
      }
    } catch {
      // try next icon candidate
    }
  }
  return nativeImage.createEmpty();
}

function openOrCreateMainWindow(reason = 'tray-open') {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    updateTrayMenu();
    return;
  }
  if (serverProcess && serverPort) {
    if (logger) logger.info('OPEN_MAIN_WINDOW_FROM_TRAY', `reason=${reason} port=${serverPort}`);
    createMainWindow(serverPort, activeAttemptToken, { showImmediatelyWhenReady: true });
    return;
  }
  if (!startupInProgress) {
    createSplashWindow();
    void runStartupSequence({ startHidden: false });
  }
}

function quitApplication(reason = 'user-quit') {
  if (isQuitting) return;
  isQuitting = true;
  if (logger) logger.info('APP_GENUINE_QUIT', `reason=${reason}`);
  if (trayRefreshTimer) {
    clearInterval(trayRefreshTimer);
    trayRefreshTimer = null;
  }
  if (tray && !tray.isDestroyed()) {
    try {
      tray.destroy();
    } catch {
      // ignore tray destroy error
    }
    tray = null;
  }
  if (watchdog) watchdog.stop();
  cleanupExternalOpenStaging();
  stopBackendProcess();
  app.quit();
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const health = lastTrayHealth;
  const windowVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  let mcpLabel = 'MCP Server: Starting...';
  if (health) {
    if (!health.mcpEnabled) {
      mcpLabel = 'MCP Server: Disabled';
    } else if (health.appLocked) {
      mcpLabel =
        Number(health.mcpTrustedLockedClientsCount || 0) > 0
          ? `MCP: Active While Locked (${health.mcpTrustedLockedClientsCount} trusted)`
          : 'MCP: Blocked (App Locked)';
    } else {
      mcpLabel = 'MCP Server: Running (Loopback)';
    }
  }
  const pendingCount = Number((health && health.mcpPendingApprovalsCount) || 0);
  const canLockNow = Boolean(health && health.appLockEnabled && !health.appLocked);

  const template = [
    {
      label: `Procurator · 127.0.0.1:${serverPort}`,
      enabled: false,
    },
    {
      label: mcpLabel,
      enabled: false,
    },
  ];
  if (pendingCount > 0) {
    template.push({
      label: `Pending MCP Approvals (${pendingCount}) — Open to Review`,
      click: () => openOrCreateMainWindow('tray-pending-approvals'),
    });
  }
  template.push(
    { type: 'separator' },
    {
      label: windowVisible ? 'Focus Procurator' : 'Open Procurator',
      click: () => openOrCreateMainWindow('tray-menu-open'),
    }
  );
  if (windowVisible) {
    template.push({
      label: 'Hide to System Tray',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
          updateTrayMenu();
        }
      },
    });
  }
  if (canLockNow) {
    template.push({
      label: 'Lock Workspace',
      click: () => lockWorkspaceFromTray(),
    });
  }
  template.push(
    { type: 'separator' },
    {
      label: 'Keep Running in System Tray on Close',
      type: 'checkbox',
      checked: Boolean(desktopRuntimeSettings.keepRunningInTray),
      click: (menuItem) => {
        updateDesktopRuntimeSettings({ keepRunningInTray: Boolean(menuItem.checked) });
      },
    }
  );
  if (isLoginItemSupported()) {
    template.push({
      label: 'Start Automatically with Windows (Hidden)',
      type: 'checkbox',
      checked: Boolean(desktopRuntimeSettings.startWithWindows),
      click: (menuItem) => {
        updateDesktopRuntimeSettings({
          startWithWindows: Boolean(menuItem.checked),
          startHiddenInTray: true,
        });
      },
    });
  }
  template.push(
    { type: 'separator' },
    {
      label: 'Quit Procurator (Stop Background Service)',
      click: () => quitApplication('tray-quit'),
    }
  );

  tray.setToolTip(`Procurator — ${mcpLabel}`);
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function ensureSystemTray() {
  if (tray && !tray.isDestroyed()) {
    updateTrayMenu();
    return;
  }
  try {
    tray = new Tray(resolveTrayNativeIcon());
    tray.setToolTip('Procurator — Local Workspace & MCP');
    tray.on('double-click', () => openOrCreateMainWindow('tray-double-click'));
    tray.on('click', () => {
      if (process.platform !== 'darwin') {
        void fetchLocalHealthSummary().then(() => updateTrayMenu());
      }
    });
    tray.on('right-click', () => {
      void fetchLocalHealthSummary().then(() => {
        updateTrayMenu();
        if (tray && !tray.isDestroyed()) tray.popUpContextMenu();
      });
    });
    void fetchLocalHealthSummary().then(() => updateTrayMenu());
    if (!trayRefreshTimer) {
      trayRefreshTimer = setInterval(() => {
        if (!tray || tray.isDestroyed() || isQuitting) return;
        void fetchLocalHealthSummary().then(() => updateTrayMenu());
      }, 15000);
      if (typeof trayRefreshTimer.unref === 'function') {
        trayRefreshTimer.unref();
      }
    }
  } catch (err) {
    if (logger) logger.warn('TRAY_INIT_FAILED', err instanceof Error ? err.message : String(err));
  }
}

function isPathInsideDir(rootDir, targetPath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (process.platform === 'win32') {
    return resolvedTarget.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return resolvedTarget.startsWith(prefix);
}

function parseAllowedExternalHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, errorCode: 'INVALID_URL', message: 'URL must be a string.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, errorCode: 'INVALID_URL', message: 'URL is empty or contains invalid characters.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, errorCode: 'INVALID_URL', message: 'URL syntax is not valid.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      errorCode: 'BLOCKED_SCHEME',
      message: `Blocked URL scheme "${parsed.protocol}". Only http:// and https:// links can be opened.`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, errorCode: 'INVALID_URL', message: 'URL is missing a host name.' };
  }
  return { ok: true, href: parsed.href };
}

function isLocalAppOriginUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    const isLocalHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    return parsed.protocol === 'http:' && isLocalHost && Number(parsed.port || 80) === Number(serverPort);
  } catch {
    return false;
  }
}

function isTrustedMainWindowIpcEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || !event) return false;
  if (event.sender !== mainWindow.webContents) return false;
  const frameUrl = event.senderFrame && typeof event.senderFrame.url === 'string' ? event.senderFrame.url : '';
  if (!frameUrl || !isLocalAppOriginUrl(frameUrl)) return false;
  return true;
}

function getStartupTimeoutConfig() {
  const parseEnvMs = (key, fallback) => {
    const v = Number(process.env[key]);
    return Number.isFinite(v) && v >= 500 ? v : fallback;
  };
  return {
    backendRequestMs: parseEnvMs('PROCURATOR_BACKEND_REQUEST_TIMEOUT_MS', DEFAULT_TIMEOUTS.backendRequestMs),
    backendStartupMs: parseEnvMs('PROCURATOR_BACKEND_STARTUP_TIMEOUT_MS', DEFAULT_TIMEOUTS.backendStartupMs),
    rendererInitMs: parseEnvMs('PROCURATOR_RENDERER_TIMEOUT_MS', DEFAULT_TIMEOUTS.rendererInitMs),
    overallWatchdogMs: parseEnvMs('PROCURATOR_STARTUP_TIMEOUT_MS', DEFAULT_TIMEOUTS.overallWatchdogMs),
    migrationGraceMs: parseEnvMs('PROCURATOR_MIGRATION_GRACE_MS', DEFAULT_TIMEOUTS.migrationGraceMs),
  };
}

function pushStateToSplash(snapshot) {
  if (splashWindow && !splashWindow.isDestroyed() && splashWindow.webContents) {
    try {
      splashWindow.webContents.send('procuratorSplash:state', snapshot);
      if (snapshot && snapshot.stage === STARTUP_STAGES.FAILED) {
        // Resize splash window cleanly to fit recovery controls + optional diagnostics drawer
        const bounds = splashWindow.getBounds();
        if (bounds.height < 470 || bounds.width < 560) {
          splashWindow.setSize(560, 490, true);
          splashWindow.center();
        }
        splashWindow.setAlwaysOnTop(false);
        splashWindow.show();
        splashWindow.focus();
      }
    } catch {
      // ignore if splash already closed
    }
  }
}

function closeSplashAndShowMain(reason) {
  if (watchdog) watchdog.stop();
  if (logger) logger.info('REVEAL_MAIN_WINDOW', `reason=${reason}`);

  if (splashWindow && !splashWindow.isDestroyed()) {
    try {
      splashWindow.destroy();
    } catch {
      // ignore
    }
    splashWindow = null;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  }
}

function failStartup(errorCode, message, details = '') {
  if (watchdog) watchdog.stop();
  startupInProgress = false;

  if (!stateMachine) return;
  const current = stateMachine.getSnapshot();
  if (current.stage === STARTUP_STAGES.READY) return;

  const snap = stateMachine.fail(errorCode, message, details);

  // Ensure splash recovery window is visible if mainWindow isn't already showing a React recovery screen
  if ((!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) && (!splashWindow || splashWindow.isDestroyed())) {
    createSplashWindow();
  }
  pushStateToSplash(snap);
}

function stopBackendProcess() {
  if (serverProcess) {
    const proc = serverProcess;
    serverProcess = null;
    try {
      if (!proc.killed) {
        proc.kill();
      }
    } catch {
      // ignore
    }
  }
}

function startBackendServer(port, targetDataDir, attemptToken) {
  // Packaged Windows uses the same standalone Node/SQLite build as CI, not Electron's SQLite build.
  // Standalone Node cannot read app.asar, so use the physically unpacked assets.
  const useStandaloneNode = app.isPackaged && process.platform === 'win32';
  const appPath = useStandaloneNode ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath();
  const distDir = path.join(appPath, 'dist');
  const serverEntry = path.join(distDir, 'server.cjs');
  const runtime = useStandaloneNode ? path.join(process.resourcesPath, 'node-runtime', 'node.exe') : process.execPath;
  if (!fs.existsSync(runtime)) {
    const err = new Error(`Bundled backend runtime not found at ${runtime}`);
    err.code = 'STARTUP_RUNTIME_MISSING';
    throw err;
  }

  backendProcessFailure = null;
  backendStderrBuffer = [];

  if (!fs.existsSync(serverEntry)) {
    const err = new Error(`Bundled server entry not found at ${serverEntry}`);
    err.code = 'STARTUP_SERVER_BUNDLE_MISSING';
    throw err;
  }

  if (logger) {
    logger.info('BACKEND_SPAWN', `entry=${serverEntry} runtime=${runtime} port=${port} safeMode=${isSafeMode}`);
  }

  const backendEnv = { ...process.env };
  if (useStandaloneNode) {
    delete backendEnv.ELECTRON_RUN_AS_NODE;
    delete backendEnv.NODE_OPTIONS;
    delete backendEnv.NODE_PATH;
  } else {
    backendEnv.ELECTRON_RUN_AS_NODE = '1';
  }
  const proc = spawn(runtime, [serverEntry], {
    env: {
      ...backendEnv,
      NODE_ENV: 'production',
      PORT: String(port),
      PROCURATOR_HOST: '127.0.0.1',
      PROCURATOR_DATA_DIR: targetDataDir,
      PROCURATOR_DIST_DIR: distDir,
      PROCURATOR_APP_DIR: appPath,
      PROCURATOR_SAFE_MODE: isSafeMode ? '1' : '0',
      ELECTRON_USER_DATA: app.getPath('userData'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProcess = proc;

  proc.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('[PROCURATOR_STAGE]')) {
        const jsonPart = line.slice('[PROCURATOR_STAGE]'.length).trim();
        try {
          const parsed = JSON.parse(jsonPart);
          if (attemptToken === activeAttemptToken && stateMachine) {
            const isMig = Boolean(parsed.migrating);
            if (parsed.stage && STARTUP_STAGES[parsed.stage]) {
              stateMachine.transition(parsed.stage, parsed.message);
              if (isMig) {
                stateMachine.updateMessage(parsed.message, { migrating: true });
              }
            } else if (parsed.message) {
              stateMachine.updateMessage(parsed.message, { migrating: isMig });
            }
            if (watchdog) {
              watchdog.heartbeat({ migrating: isMig });
            }
          }
        } catch {
          // ignore malformed stage tag
        }
        continue;
      }
      if (logger) logger.info('BACKEND_STDOUT', line);
      console.log(`[server] ${line}`);
    }
  });

  proc.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const safeLine = sanitizeDiagnosticText(line);
      backendStderrBuffer.push(safeLine);
      if (backendStderrBuffer.length > 40) backendStderrBuffer.shift();
      if (logger) logger.error('BACKEND_STDERR', safeLine);
      console.error(`[server-err] ${safeLine}`);
    }
  });

  proc.on('error', (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (logger) logger.error('BACKEND_PROCESS_ERROR', msg);
    if (attemptToken === activeAttemptToken) {
      backendProcessFailure = {
        code: 'STARTUP_BACKEND_SPAWN_ERROR',
        message: `Local server process error: ${msg}`,
        details: backendStderrBuffer.slice(-8).join('\n'),
      };
      if (stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
        failStartup(backendProcessFailure.code, backendProcessFailure.message, backendProcessFailure.details);
      }
    }
  });

  proc.on('exit', (code, signal) => {
    const summary = `code=${code ?? 'null'} signal=${signal ?? 'null'}`;
    if (logger) logger.warn('BACKEND_PROCESS_EXIT', summary);
    if (serverProcess === proc) {
      serverProcess = null;
    }
    if (attemptToken === activeAttemptToken && stateMachine) {
      const snap = stateMachine.getSnapshot();
      if (snap.stage !== STARTUP_STAGES.READY && snap.stage !== STARTUP_STAGES.FAILED) {
        const stderrTail = backendStderrBuffer.slice(0, 24).join(' | ');
        backendProcessFailure = {
          code: 'STARTUP_BACKEND_CRASHED',
          message: `Local server terminated unexpectedly (${summary})${stderrTail ? `: ${stderrTail}` : ''}`,
          details: stderrTail,
        };
        failStartup(backendProcessFailure.code, backendProcessFailure.message, backendProcessFailure.details);
      }
    }
  });
}

function createSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.show();
    return;
  }

  splashWindow = new BrowserWindow({
    width: 500,
    height: 340,
    frame: false,
    resizable: false,
    center: true,
    show: true,
    backgroundColor: '#090d16',
    alwaysOnTop: true,
    icon: logoAsset && logoAsset.filePath ? logoAsset.filePath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'splashPreload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  splashWindow.on('closed', () => {
    splashWindow = null;
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html')).catch((err) => {
    if (logger) logger.error('SPLASH_LOAD_ERROR', err instanceof Error ? err.message : String(err));
  });
}

function createMainWindow(port, attemptToken) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.destroy();
    } catch {
      // ignore
    }
    mainWindow = null;
  }

  const windowIcon =
    (logoAsset && logoAsset.filePath) ||
    (fs.existsSync(path.join(app.getAppPath(), 'public', 'icon.png'))
      ? path.join(app.getAppPath(), 'public', 'icon.png')
      : undefined);

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'Procurator',
    icon: windowIcon,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#090d16',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const checked = parseAllowedExternalHttpUrl(url);
    if (checked.ok) {
      shell.openExternal(checked.href).catch((err) => {
        if (logger) logger.warn('WINDOW_OPEN_EXTERNAL_FAILED', err instanceof Error ? err.message : String(err));
      });
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isLocalAppOriginUrl(targetUrl)) return;
    event.preventDefault();
    const checked = parseAllowedExternalHttpUrl(targetUrl);
    if (checked.ok) {
      shell.openExternal(checked.href).catch((err) => {
        if (logger) logger.warn('WILL_NAVIGATE_EXTERNAL_FAILED', err instanceof Error ? err.message : String(err));
      });
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) {
      // Log non-aborted subresource/chunk load errors for diagnostics without failing startup
      if (logger && errorCode !== -3) {
        logger.warn('RENDERER_SUBRESOURCE_LOAD_FAILED', `code=${errorCode} desc=${errorDescription} url=${validatedURL}`);
      }
      return;
    }
    if (logger) {
      logger.error('RENDERER_DID_FAIL_LOAD', `code=${errorCode} desc=${errorDescription} url=${validatedURL}`);
    }
    if (attemptToken === activeAttemptToken && stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
      failStartup(
        'STARTUP_RENDERER_LOAD_FAILED',
        `Failed to load workspace interface (${errorDescription || errorCode}).`,
        `url=${validatedURL} code=${errorCode}`
      );
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (logger) {
      logger.error('RENDERER_PROCESS_GONE', `reason=${details.reason} exitCode=${details.exitCode}`);
    }
    if (attemptToken === activeAttemptToken && stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
      failStartup(
        'STARTUP_RENDERER_CRASHED',
        `Renderer process terminated unexpectedly (${details.reason}).`,
        `exitCode=${details.exitCode}`
      );
    }
  });

  mainWindow.on('unresponsive', () => {
    if (logger) logger.error('RENDERER_UNRESPONSIVE', 'Main window became unresponsive');
    if (attemptToken === activeAttemptToken && stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
      failStartup(
        'STARTUP_RENDERER_UNRESPONSIVE',
        'Workspace interface became unresponsive during startup.',
        'BrowserWindow emitted unresponsive event'
      );
    }
  });

  const emitFullscreenChange = (isFs) => {
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('procurator:fullscreen-change', { isFullscreen: Boolean(isFs) });
      }
    } catch {
      // ignore closed webContents
    }
  };
  mainWindow.on('enter-full-screen', () => emitFullscreenChange(true));
  mainWindow.on('leave-full-screen', () => emitFullscreenChange(false));

  mainWindow.webContents.on('did-finish-load', () => {
    if (logger) logger.info('RENDERER_DID_FINISH_LOAD', `url=http://127.0.0.1:${port}`);
    if (watchdog) watchdog.heartbeat();
    // Keep visual pinch zoom locked at 1x so Procurator's managed zoom handles mouse/touchpad pinch cleanly
    try {
      if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.webContents.setVisualZoomLevelLimits === 'function') {
        void mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
      }
    } catch {
      // ignore if unsupported in environment
    }
    // If renderer reloads after startup already completed, ensure mainWindow stays visible
    if (stateMachine && stateMachine.getSnapshot().stage === STARTUP_STAGES.READY && mainWindow && !mainWindow.isVisible()) {
      closeSplashAndShowMain('renderer-reload-while-ready');
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && desktopRuntimeSettings.keepRunningInTray && serverProcess) {
      event.preventDefault();
      ensureSystemTray();
      mainWindow.hide();
      if (logger) logger.info('WINDOW_HIDDEN_TO_TRAY', 'Main window closed to system tray; backend & MCP remain active');
      void fetchLocalHealthSummary().then(() => updateTrayMenu());
      if (process.platform === 'win32' && !trayBalloonShown && tray && !tray.isDestroyed() && typeof tray.displayBalloon === 'function') {
        trayBalloonShown = true;
        try {
          tray.displayBalloon({
            title: 'Procurator Running in Background',
            content: 'Local backend and MCP server remain active in the system tray. Right-click the tray icon to open or quit.',
          });
        } catch {
          // ignore unsupported balloon errors
        }
      }
    }
  });

  mainWindow.on('show', () => {
    updateTrayMenu();
  });

  mainWindow.on('hide', () => {
    updateTrayMenu();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    updateTrayMenu();
  });

  const targetUrl = `http://127.0.0.1:${port}${isSafeMode ? '?safeMode=1' : ''}`;
  mainWindow.loadURL(targetUrl).catch((err) => {
    if (logger) logger.error('MAIN_LOAD_URL_ERROR', err instanceof Error ? err.message : String(err));
    if (attemptToken === activeAttemptToken && stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
      failStartup('STARTUP_RENDERER_LOAD_FAILED', `Failed to open ${targetUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

function registerAllIpcHandlers() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  // --- Splash window IPC handlers ---
  ipcMain.handle('procuratorSplash:get-bootstrap', (event) => {
    if (!splashWindow || event.sender !== splashWindow.webContents) {
      return null;
    }
    return {
      version: app.getVersion(),
      safeMode: isSafeMode,
      logo: logoAsset
        ? {
            loaded: logoAsset.loaded,
            dataUri: logoAsset.dataUri,
            source: logoAsset.source,
            usedFallback: logoAsset.usedFallback,
          }
        : { loaded: false, dataUri: null, source: 'uninitialized', usedFallback: true },
      state: stateMachine ? stateMachine.getSnapshot() : null,
    };
  });

  ipcMain.handle('procuratorSplash:retry', async (event) => {
    if (!splashWindow || event.sender !== splashWindow.webContents) return false;
    return await retryStartupSequence();
  });

  ipcMain.handle('procuratorSplash:get-diagnostics', (event) => {
    if (!splashWindow || event.sender !== splashWindow.webContents) return null;
    return buildDiagnosticsPayload();
  });

  ipcMain.handle('procuratorSplash:open-data-folder', async (event) => {
    if (!splashWindow || event.sender !== splashWindow.webContents) return false;
    if (dataDir) await shell.openPath(dataDir);
    return true;
  });

  ipcMain.handle('procuratorSplash:close-app', (event) => {
    if (!splashWindow || event.sender !== splashWindow.webContents) return false;
    quitApplication('splash-close-app');
    return true;
  });

  // --- Main renderer IPC handlers (registered BEFORE renderer loads!) ---
  ipcMain.handle('procurator:app-ready', (_event, options) => {
    const phase = options && typeof options.phase === 'string' ? options.phase : 'ready';
    if (logger) logger.info('IPC_APP_READY', `phase=${phase}`);
    if (stateMachine) {
      const snap = stateMachine.getSnapshot();
      if (snap.stage !== STARTUP_STAGES.READY) {
        stateMachine.transition(STARTUP_STAGES.READY, STAGE_MESSAGES.READY);
      }
    }
    startupInProgress = false;
    closeSplashAndShowMain(`ipc-app-ready:${phase}`);
    if (pendingNotificationActivation && mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
      const act = pendingNotificationActivation;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
          mainWindow.webContents.send('procurator:notification-activated', act);
        }
      }, 150);
    }
    return true;
  });

  ipcMain.handle('procurator:startup-progress', (_event, payload) => {
    const stage = payload && typeof payload.stage === 'string' ? payload.stage : null;
    const message = payload && typeof payload.message === 'string' ? payload.message : undefined;
    const migrating = Boolean(payload && payload.migrating);
    if (stateMachine) {
      if (stage && STARTUP_STAGES[stage] && stage !== STARTUP_STAGES.FAILED && stage !== STARTUP_STAGES.READY) {
        stateMachine.transition(stage, message);
      } else if (message) {
        stateMachine.updateMessage(message, { migrating });
      }
    }
    if (watchdog) watchdog.heartbeat({ migrating });
    return true;
  });

  ipcMain.handle('procurator:startup-failed', (_event, payload) => {
    const code = payload && typeof payload.errorCode === 'string' ? payload.errorCode : 'STARTUP_RENDERER_ERROR';
    const msg = payload && typeof payload.message === 'string' ? payload.message : 'Workspace initialization failed.';
    const details = payload && typeof payload.details === 'string' ? payload.details : '';
    if (logger) logger.error('IPC_STARTUP_FAILED', `code=${code} message="${msg}"`);
    if (watchdog) watchdog.stop();
    startupInProgress = false;
    if (stateMachine) {
      stateMachine.fail(code, msg, details);
    }
    // Reveal mainWindow so the React StartupRecoveryScreen is immediately interactive
    closeSplashAndShowMain(`ipc-startup-failed:${code}`);
    return true;
  });

  ipcMain.handle('procurator:log-module-event', (event, payload) => {
    if (!isTrustedMainWindowIpcEvent(event)) return false;
    if (logger && payload && typeof payload === 'object') {
      const kind = typeof payload.kind === 'string' ? payload.kind.slice(0, 64) : 'unknown';
      const modId = typeof payload.moduleId === 'string' ? payload.moduleId.slice(0, 64) : 'unknown';
      const attempt = Number.isFinite(Number(payload.attempt)) ? Number(payload.attempt) : 1;
      const dur = typeof payload.durationMs === 'number' ? ` durationMs=${Math.round(payload.durationMs)}` : '';
      const errMsg = typeof payload.errorMessage === 'string' ? ` error="${payload.errorMessage.slice(0, 240)}"` : '';
      const chunk = typeof payload.chunkUrl === 'string' ? ` chunk=${payload.chunkUrl.slice(0, 200)}` : '';
      if (kind === 'load_failed' || kind === 'load_timeout') {
        logger.error('MODULE_LOAD_EVENT', `kind=${kind} module=${modId} attempt=${attempt}${dur}${chunk}${errMsg}`);
      } else {
        logger.info('MODULE_LOAD_EVENT', `kind=${kind} module=${modId} attempt=${attempt}${dur}`);
      }
    }
    return true;
  });

  ipcMain.handle('procurator:get-startup-state', () => {
    return stateMachine ? stateMachine.getSnapshot() : null;
  });

  ipcMain.handle('procurator:get-diagnostics', () => {
    return buildDiagnosticsPayload();
  });

  ipcMain.handle('procurator:retry-startup', async () => {
    return await retryStartupSequence();
  });

  ipcMain.handle('procurator:close-app', () => {
    quitApplication('ipc-close-app');
    return true;
  });

  ipcMain.handle('procurator:quit-app', (event) => {
    if (!isTrustedMainWindowIpcEvent(event)) return false;
    quitApplication('ipc-quit-app');
    return true;
  });

  ipcMain.handle('procurator:hide-to-tray', (event) => {
    if (!isTrustedMainWindowIpcEvent(event)) return false;
    ensureSystemTray();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
      updateTrayMenu();
    }
    return true;
  });

  ipcMain.handle('procurator:get-background-settings', (event) => {
    if (!isTrustedMainWindowIpcEvent(event)) return null;
    return getBackgroundSettingsPayload();
  });

  ipcMain.handle('procurator:update-background-settings', (event, patch) => {
    if (!isTrustedMainWindowIpcEvent(event)) {
      throw new Error('PERMISSION_DENIED: Untrusted background settings IPC sender');
    }
    return updateDesktopRuntimeSettings(patch && typeof patch === 'object' ? patch : {});
  });

  ipcMain.handle('procurator:get-info', () => ({
    isDesktop: true,
    version: app.getVersion(),
    dataDir,
    port: serverPort,
    safeMode: isSafeMode,
    logPath: logger ? logger.logPath : path.join(dataDir || '', 'logs', 'startup.log'),
    backgroundSettings: getBackgroundSettingsPayload(),
  }));

  ipcMain.handle('procurator:open-data-folder', async () => {
    if (dataDir) await shell.openPath(dataDir);
    return true;
  });

  ipcMain.handle('procurator:open-external-url', async (event, rawUrl) => {
    if (!isTrustedMainWindowIpcEvent(event)) {
      return {
        opened: false,
        errorCode: 'PERMISSION_DENIED',
        message: 'Unauthorized external link request source.',
      };
    }
    const checked = parseAllowedExternalHttpUrl(rawUrl);
    if (!checked.ok) {
      return {
        opened: false,
        errorCode: checked.errorCode,
        message: checked.message,
      };
    }
    try {
      await shell.openExternal(checked.href);
      return { opened: true, url: checked.href };
    } catch (err) {
      return {
        opened: false,
        url: checked.href,
        errorCode: 'EXTERNAL_OPEN_FAILED',
        message:
          err && err.message
            ? `Unable to open link in default browser (${err.message}).`
            : 'Unable to open link in default browser.',
      };
    }
  });

  ipcMain.handle('procurator:launch-installer', async (_event, installerPath) => {
    const resolvedUpdatesDir = path.resolve(path.join(dataDir, 'updates'));
    const resolvedTarget = path.resolve(String(installerPath || ''));
    if (!isPathInsideDir(resolvedUpdatesDir, resolvedTarget) || !fs.existsSync(resolvedTarget)) {
      throw new Error('PERMISSION_DENIED: Installer path must be inside managed updates folder');
    }
    const ext = path.extname(resolvedTarget).toLowerCase();
    if (ext === '.exe' || ext === '.msi') {
      spawn(resolvedTarget, [], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => quitApplication('installer-launch'), 400);
      return { launched: true, quitting: true };
    }
    await shell.showItemInFolder(resolvedTarget);
    return { launched: false, revealedInFolder: true };
  });

  ipcMain.handle('procurator:restart', () => {
    isQuitting = true;
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle('procurator:start-native-drag', async (event, stagedFilePath) => {
    if (!stagedFilePath || typeof stagedFilePath !== 'string') return false;
    const resolvedStagingDir = path.resolve(path.join(dataDir, 'exports', 'staging'));
    const resolvedAltStagingDir = path.resolve(path.join(dataDir, 'export-staging'));
    const target = path.resolve(stagedFilePath);
    if (
      !isPathInsideDir(resolvedStagingDir, target) &&
      !isPathInsideDir(resolvedAltStagingDir, target)
    ) {
      throw new Error('SECURITY_VIOLATION: Native drag allowed only for staged export files');
    }
    if (!fs.existsSync(target)) return false;

    const iconPath =
      (logoAsset && logoAsset.filePath) ||
      (fs.existsSync(path.join(app.getAppPath(), 'public', 'icon.png'))
        ? path.join(app.getAppPath(), 'public', 'icon.png')
        : path.join(__dirname, 'icon.png'));

    event.sender.startDrag({
      file: target,
      icon: iconPath,
    });
    return true;
  });

  ipcMain.handle('procurator:set-fullscreen', (_event, enabled) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(Boolean(enabled));
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('procurator:get-fullscreen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('procurator:set-zoom-factor', (event, rawFactor) => {
    if (!isTrustedMainWindowIpcEvent(event)) {
      throw new Error('SECURITY_VIOLATION: Untrusted zoom factor IPC sender');
    }
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
      return 1;
    }
    const numeric = Number(rawFactor);
    const clamped = Number.isFinite(numeric) ? Math.max(0.5, Math.min(2.0, numeric)) : 1;
    mainWindow.webContents.setZoomFactor(clamped);
    return mainWindow.webContents.getZoomFactor();
  });

  ipcMain.handle('procurator:get-zoom-factor', (event) => {
    if (!isTrustedMainWindowIpcEvent(event)) {
      throw new Error('SECURITY_VIOLATION: Untrusted zoom factor IPC sender');
    }
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
      return 1;
    }
    return mainWindow.webContents.getZoomFactor();
  });

  ipcMain.handle('procurator:export-pdf', async (_event, options) => {
    const opts = options && typeof options === 'object' ? options : {};
    const html = typeof opts.html === 'string' ? opts.html : '';
    if (!html || html.length > 60 * 1024 * 1024) {
      throw new Error('INVALID_EXPORT_HTML: Export HTML document missing or oversized');
    }
    const stagingDir = path.join(dataDir, 'export-staging');
    fs.mkdirSync(stagingDir, { recursive: true });
    const tempHtml = path.join(stagingDir, `pdf-render-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(tempHtml, html, 'utf8');

    const printWin = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try {
      await printWin.loadFile(tempHtml);
      await printWin.webContents.executeJavaScript(`
        (async () => {
          if (document.fonts && document.fonts.ready) await document.fonts.ready;
          const imgs = Array.from(document.querySelectorAll('img'));
          await Promise.all(imgs.map((img) => img.decode ? img.decode().catch(() => {}) : Promise.resolve()));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return true;
        })();
      `);
      const pdfOptions = {
        printBackground: opts.printBackground !== false,
        landscape: Boolean(opts.landscape),
        margins: {
          marginType: opts.marginsType === 'none' ? 'none' : 'default',
        },
        displayHeaderFooter: Boolean(opts.showPageNumbers),
        headerTemplate: '<div></div>',
        footerTemplate: opts.showPageNumbers
          ? '<div style="font-size:9px;color:#64748b;width:100%;text-align:center;padding:0 16px;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>'
          : '<div></div>',
      };
      if (opts.continuous && typeof opts.pageWidthMicrons === 'number' && typeof opts.pageHeightMicrons === 'number') {
        pdfOptions.pageSize = {
          width: Math.max(100000, Math.round(opts.pageWidthMicrons)),
          height: Math.max(100000, Math.round(opts.pageHeightMicrons)),
        };
      } else {
        pdfOptions.pageSize = 'A4';
      }
      const pdfBuf = await printWin.webContents.printToPDF(pdfOptions);
      return pdfBuf.toString('base64');
    } finally {
      if (!printWin.isDestroyed()) printWin.destroy();
      try {
        if (fs.existsSync(tempHtml)) fs.unlinkSync(tempHtml);
      } catch {
        // ignore
      }
    }
  });

  ipcMain.handle('procurator:cleanup-external-files', async () => {
    cleanupExternalOpenStaging();
    return true;
  });

  ipcMain.handle('procurator:open-external-file', async (_event, payload) => {
    const fileId = payload && typeof payload.fileId === 'string' ? payload.fileId.trim() : '';
    const appToken = payload && typeof payload.appToken === 'string' ? payload.appToken.trim() : '';

    if (!fileId || fileId.length > 128 || !/^[A-Za-z0-9._-]+$/.test(fileId)) {
      return {
        opened: false,
        errorCode: 'INVALID_FILE_ID',
        message: 'Invalid file identifier.',
      };
    }

    if (/^(safe_?note|safe_?folder|safe_?shared|snote-|sfolder-|vault)/i.test(fileId)) {
      return {
        opened: false,
        errorCode: 'VAULT_ISOLATION',
        message: 'Safe Notes vault files cannot be opened in external applications.',
      };
    }

    if (!dataDir || !serverPort) {
      return {
        opened: false,
        errorCode: 'SERVER_UNAVAILABLE',
        message: 'Local workspace server is not ready.',
      };
    }

    const authHeaders = { 'Content-Type': 'application/json' };
    if (appToken) {
      authHeaders['X-Procurator-App-Token'] = appToken;
    }

    const authRes = await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: serverPort,
          path: `/api/files/${encodeURIComponent(fileId)}/authorize-external-open`,
          method: 'POST',
          headers: authHeaders,
          timeout: 8000,
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = raw ? JSON.parse(raw) : {};
              resolve({ status: res.statusCode || 500, data: parsed });
            } catch {
              resolve({ status: res.statusCode || 500, data: {} });
            }
          });
        }
      );
      req.on('error', (err) => {
        resolve({ status: 0, data: { error: 'NETWORK_ERROR', message: err.message } });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ status: 408, data: { error: 'TIMEOUT', message: 'Authorization timed out.' } });
      });
      req.end('{}');
    });

    if (authRes.status < 200 || authRes.status >= 300) {
      return {
        opened: false,
        errorCode: (authRes.data && authRes.data.error) || (authRes.status === 423 ? 'APP_LOCKED' : 'AUTHORIZATION_FAILED'),
        message:
          (authRes.data && authRes.data.message) ||
          (authRes.status === 423
            ? 'Application is locked. Verify your PIN to open this file.'
            : 'Unable to authorize external file open.'),
      };
    }

    const stagedPath = authRes.data && typeof authRes.data.stagedPath === 'string' ? authRes.data.stagedPath : '';
    const externalOpenRoot = path.resolve(path.join(dataDir, 'export-staging', 'external-open'));
    const resolvedTarget = path.resolve(stagedPath);
    if (!stagedPath || !isPathInsideDir(externalOpenRoot, resolvedTarget)) {
      return {
        opened: false,
        errorCode: 'SECURITY_VIOLATION',
        message: 'Resolved external file path escaped the approved staging directory.',
      };
    }

    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
      return {
        opened: false,
        errorCode: 'FILE_NOT_FOUND',
        message: 'Staged external file is missing.',
      };
    }

    const blockedExternalExts = new Set([
      '.exe', '.msi', '.msix', '.msp', '.com', '.bat', '.cmd', '.scr', '.pif',
      '.lnk', '.url', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh',
      '.ps1', '.psm1', '.psd1', '.reg', '.hta', '.cpl', '.jar', '.jnlp',
      '.sh', '.bash', '.zsh', '.csh', '.ksh', '.app', '.dmg', '.pkg',
      '.deb', '.rpm', '.appimage', '.run', '.elf', '.dll', '.sys', '.drv',
      '.inf', '.scf', '.application', '.gadget', '.vb', '.chm',
    ]);
    const targetExt = path.extname(resolvedTarget).toLowerCase();
    if (targetExt && blockedExternalExts.has(targetExt)) {
      try {
        fs.rmSync(path.dirname(resolvedTarget), { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      return {
        opened: false,
        errorCode: 'DANGEROUS_EXTERNAL_OPEN_BLOCKED',
        message: `External launch is blocked for executable or script files (${targetExt}). Inspect inside Procurator or use Save Copy instead.`,
      };
    }

    const openErr = await shell.openPath(resolvedTarget);
    if (openErr) {
      try {
        fs.rmSync(path.dirname(resolvedTarget), { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      const ext = path.extname(resolvedTarget).toLowerCase();
      const friendlyMessage = /no application|failed to open|association|not associated/i.test(openErr)
        ? `No default application is installed to open "${ext || 'this'}" files. Use the built-in viewer or Save Copy instead.`
        : openErr;
      return {
        opened: false,
        errorCode: 'EXTERNAL_OPEN_FAILED',
        message: friendlyMessage,
      };
    }

    return {
      opened: true,
      displayName: (authRes.data && authRes.data.displayName) || path.basename(resolvedTarget),
      notice:
        'Opened with default application. Externally opened files are managed outside Procurator and remain accessible even after Procurator locks.',
    };
  });

  ipcMain.handle('procurator:save-file-as', async (_event, payload) => {
    const fileId = payload && typeof payload.fileId === 'string' ? payload.fileId.trim() : '';
    const appToken = payload && typeof payload.appToken === 'string' ? payload.appToken : '';
    const rawName = payload && typeof payload.suggestedName === 'string' ? payload.suggestedName : 'file';
    const safeName =
      path
        .basename(rawName)
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .trim() || 'file';

    if (!fileId || !serverPort) {
      return {
        saved: false,
        cancelled: false,
        errorCode: 'INVALID_REQUEST',
        message: 'Local workspace server is unavailable.',
      };
    }

    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const dialogResult = await dialog.showSaveDialog(parentWin, {
      title: 'Save Copy As',
      defaultPath: path.join(app.getPath('downloads'), safeName),
    });

    if (dialogResult.canceled || !dialogResult.filePath) {
      return { saved: false, cancelled: true };
    }

    const destinationPath = path.resolve(dialogResult.filePath);
    const headers = {};
    if (appToken) headers['X-Procurator-App-Token'] = appToken;

    return await new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: serverPort,
          path: `/api/files/${encodeURIComponent(fileId)}/content?download=1`,
          method: 'GET',
          headers,
          timeout: 60000,
        },
        (res) => {
          const status = res.statusCode || 500;
          if (status < 200 || status >= 300) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              if (errBody.length < 4096) errBody += chunk;
            });
            res.on('end', () => {
              let parsed = {};
              try {
                parsed = errBody ? JSON.parse(errBody) : {};
              } catch {
                parsed = {};
              }
              finish({
                saved: false,
                cancelled: false,
                status,
                errorCode:
                  parsed.error ||
                  (status === 423
                    ? 'APP_LOCKED'
                    : status === 403
                    ? 'VAULT_ISOLATION'
                    : status === 404
                    ? 'FILE_NOT_FOUND'
                    : 'SAVE_FAILED'),
                message:
                  parsed.message ||
                  (status === 423
                    ? 'Application is locked. Verify your PIN to save this file.'
                    : 'Unable to save file copy.'),
              });
            });
            return;
          }

          let bytesWritten = 0;
          const outStream = fs.createWriteStream(destinationPath);
          res.on('data', (chunk) => {
            bytesWritten += chunk.length;
          });
          outStream.on('error', (err) => {
            res.destroy();
            try {
              if (fs.existsSync(destinationPath)) fs.unlinkSync(destinationPath);
            } catch {
              // ignore cleanup failure
            }
            finish({
              saved: false,
              cancelled: false,
              errorCode: 'DISK_WRITE_ERROR',
              message: err && err.message ? err.message : 'Unable to write destination file.',
            });
          });
          outStream.on('finish', () => {
            finish({
              saved: true,
              cancelled: false,
              savedPath: destinationPath,
              bytesWritten,
            });
          });
          res.on('error', (err) => {
            outStream.destroy();
            try {
              if (fs.existsSync(destinationPath)) fs.unlinkSync(destinationPath);
            } catch {
              // ignore cleanup failure
            }
            finish({
              saved: false,
              cancelled: false,
              errorCode: 'STREAM_ERROR',
              message: err && err.message ? err.message : 'Interrupted while saving file.',
            });
          });
          res.pipe(outStream);
        }
      );
      req.on('error', (err) => {
        finish({
          saved: false,
          cancelled: false,
          errorCode: 'NETWORK_ERROR',
          message: err && err.message ? err.message : 'Failed to connect to local server.',
        });
      });
      req.on('timeout', () => {
        req.destroy();
        finish({
          saved: false,
          cancelled: false,
          errorCode: 'TIMEOUT',
          message: 'Timed out while reading local file.',
        });
      });
      req.end();
    });
  });

  ipcMain.handle('procurator:write-clipboard-image', async (event, payload) => {
    const senderUrl = event && event.senderFrame ? event.senderFrame.url : '';
    const allowedPrefix = `http://127.0.0.1:${serverPort}`;
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !event ||
      event.sender !== mainWindow.webContents ||
      (senderUrl && !senderUrl.startsWith(allowedPrefix) && !senderUrl.startsWith('http://localhost:'))
    ) {
      return {
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        message: 'Unauthorized clipboard request source.',
      };
    }

    const fileId = payload && typeof payload.fileId === 'string' ? payload.fileId.trim() : '';
    const appToken = payload && typeof payload.appToken === 'string' ? payload.appToken.trim() : '';
    const rawCrop = payload && payload.crop && typeof payload.crop === 'object' ? payload.crop : null;

    if (!fileId || fileId.length > 128 || !/^[A-Za-z0-9._-]+$/.test(fileId)) {
      return {
        ok: false,
        errorCode: 'INVALID_FILE_ID',
        message: 'Invalid file identifier.',
      };
    }

    if (/^(safe_?note|safe_?folder|safe_?shared|snote-|sfolder-|vault)/i.test(fileId)) {
      return {
        ok: false,
        errorCode: 'VAULT_ISOLATION',
        message: 'Safe Notes vault images cannot be copied via standard desktop clipboard IPC.',
      };
    }

    if (!serverPort) {
      return {
        ok: false,
        errorCode: 'SERVER_UNAVAILABLE',
        message: 'Local workspace server is not ready.',
      };
    }

    const headers = {};
    if (appToken) headers['X-Procurator-App-Token'] = appToken;

    const fetchRes = await new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: serverPort,
          path: `/api/files/${encodeURIComponent(fileId)}/content`,
          method: 'GET',
          headers,
          timeout: 30000,
        },
        (res) => {
          const status = res.statusCode || 500;
          const chunks = [];
          let totalBytes = 0;
          const maxBytes = 25 * 1024 * 1024;
          res.on('data', (chunk) => {
            totalBytes += chunk.length;
            if (totalBytes <= maxBytes) {
              chunks.push(chunk);
            } else {
              res.destroy();
              finish({
                ok: false,
                status: 413,
                errorCode: 'IMAGE_TOO_LARGE',
                message: 'Image exceeds desktop clipboard copy size limit (25 MiB).',
              });
            }
          });
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            if (status < 200 || status >= 300) {
              let parsed = {};
              try {
                parsed = buf.length > 0 ? JSON.parse(buf.toString('utf8')) : {};
              } catch {
                parsed = {};
              }
              finish({
                ok: false,
                status,
                errorCode:
                  parsed.error ||
                  (status === 423
                    ? 'APP_LOCKED'
                    : status === 403
                    ? 'VAULT_ISOLATION'
                    : status === 404
                    ? 'FILE_NOT_FOUND'
                    : 'CLIPBOARD_FETCH_FAILED'),
                message:
                  parsed.message ||
                  (status === 423
                    ? 'Application is locked. Verify your PIN to copy this image.'
                    : 'Unable to read image for clipboard copy.'),
              });
              return;
            }
            finish({ ok: true, status, buffer: buf });
          });
          res.on('error', (err) => {
            finish({
              ok: false,
              status: 500,
              errorCode: 'STREAM_ERROR',
              message: err && err.message ? err.message : 'Failed reading image stream.',
            });
          });
        }
      );
      req.on('error', (err) => {
        finish({
          ok: false,
          status: 0,
          errorCode: 'NETWORK_ERROR',
          message: err && err.message ? err.message : 'Failed connecting to local server.',
        });
      });
      req.on('timeout', () => {
        req.destroy();
        finish({
          ok: false,
          status: 408,
          errorCode: 'TIMEOUT',
          message: 'Timed out while loading image for clipboard.',
        });
      });
      req.end();
    });

    if (!fetchRes.ok || !fetchRes.buffer) {
      return {
        ok: false,
        errorCode: fetchRes.errorCode || 'CLIPBOARD_FETCH_FAILED',
        message: fetchRes.message || 'Unable to load image bytes.',
      };
    }

    try {
      let img = nativeImage.createFromBuffer(fetchRes.buffer);
      if (!img || img.isEmpty()) {
        return {
          ok: false,
          errorCode: 'UNSUPPORTED_IMAGE',
          message: 'Desktop clipboard could not decode this image format. Use Save Image instead.',
        };
      }
      let size = img.getSize();
      if (!size || size.width <= 0 || size.height <= 0 || size.width > 16384 || size.height > 16384) {
        return {
          ok: false,
          errorCode: 'INVALID_IMAGE_DIMENSIONS',
          message: 'Image dimensions are invalid for clipboard copy.',
        };
      }
      if (rawCrop) {
        const cx = Math.max(0, Math.min(0.95, Number(rawCrop.x) || 0));
        const cy = Math.max(0, Math.min(0.95, Number(rawCrop.y) || 0));
        const cw = Math.max(0.05, Math.min(1 - cx, Number(rawCrop.width) || 1));
        const ch = Math.max(0.05, Math.min(1 - cy, Number(rawCrop.height) || 1));
        if (cx > 0.001 || cy > 0.001 || cw < 0.999 || ch < 0.999) {
          const rect = {
            x: Math.max(0, Math.round(cx * size.width)),
            y: Math.max(0, Math.round(cy * size.height)),
            width: Math.max(1, Math.min(size.width, Math.round(cw * size.width))),
            height: Math.max(1, Math.min(size.height, Math.round(ch * size.height))),
          };
          rect.width = Math.max(1, Math.min(size.width - rect.x, rect.width));
          rect.height = Math.max(1, Math.min(size.height - rect.y, rect.height));
          img = img.crop(rect);
          if (!img || img.isEmpty()) {
            return {
              ok: false,
              errorCode: 'CROP_FAILED',
              message: 'Unable to crop image for clipboard copy.',
            };
          }
          size = img.getSize();
        }
      }
      clipboard.writeImage(img);
      return {
        ok: true,
        width: size.width,
        height: size.height,
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'CLIPBOARD_WRITE_FAILED',
        message: err && err.message ? err.message : 'Unable to write image to system clipboard.',
      };
    }
  });

  ipcMain.handle('procurator:notifications-sync-windows', async () => {
    if (!dataDir) return { ok: false, errorCode: 'NO_DATA_DIR' };
    return await runNotificationHelper(['--sync-task', '--data-dir', dataDir]);
  });

  ipcMain.handle('procurator:notifications-windows-status', async () => {
    if (!dataDir) return { supported: false, registered: false, state: null, nextRunIso: null };
    return await runNotificationHelper(['--task-status', '--data-dir', dataDir]);
  });

  ipcMain.handle('procurator:notifications-test-toast', async (_event, options) => {
    if (!dataDir) return { ok: false, errorCode: 'NO_DATA_DIR' };
    const args = ['--test-toast', '--data-dir', dataDir];
    if (options && typeof options.title === 'string' && options.title.trim()) {
      args.push('--title', options.title.trim().slice(0, 120));
    }
    if (options && typeof options.body === 'string' && options.body.trim()) {
      args.push('--body', options.body.trim().slice(0, 200));
    }
    return await runNotificationHelper(args);
  });

  ipcMain.handle('procurator:notifications-consume-activation', () => {
    const next = pendingNotificationActivation;
    pendingNotificationActivation = null;
    return next;
  });
}

function cleanupExternalOpenStaging() {
  if (!dataDir) return;
  try {
    const extRoot = path.resolve(path.join(dataDir, 'export-staging', 'external-open'));
    if (fs.existsSync(extRoot)) {
      fs.rmSync(extRoot, { recursive: true, force: true });
    }
  } catch {
    // non-fatal staging cleanup
  }
}

function buildDiagnosticsPayload() {
  return {
    logPath: logger ? logger.logPath : '',
    dataDir: dataDir || '',
    version: app.getVersion(),
    safeMode: isSafeMode,
    state: stateMachine ? stateMachine.getSnapshot() : null,
    logoStatus: logoAsset
      ? {
          loaded: logoAsset.loaded,
          source: logoAsset.source,
          usedFallback: logoAsset.usedFallback,
          error: logoAsset.error,
        }
      : { loaded: false, source: 'unknown', usedFallback: true, error: 'Logo not initialized' },
    logTail: logger ? logger.readTail(120) : '',
  };
}

async function retryStartupSequence() {
  if (startupInProgress) {
    if (logger) logger.warn('RETRY_SKIPPED', 'Startup already in progress');
    return false;
  }
  if (stateMachine && stateMachine.getSnapshot().migrating) {
    if (logger) logger.warn('RETRY_BLOCKED', 'Database migration currently active');
    return false;
  }
  if (logger) logger.info('STARTUP_RETRY_REQUESTED', 'User initiated startup retry');
  stopBackendProcess();
  if (stateMachine) stateMachine.reset(true);
  await runStartupSequence();
  return true;
}

async function runStartupSequence(options = {}) {
  if (startupInProgress) return;
  const startHidden = Boolean(
    options && typeof options.startHidden === 'boolean' ? options.startHidden : pendingStartHidden
  );
  pendingStartHidden = false;
  startupInProgress = true;
  const attemptToken = ++activeAttemptToken;
  const timeouts = getStartupTimeoutConfig();

  if (watchdog) watchdog.stop();
  watchdog = new StartupWatchdog({
    timeoutMs: timeouts.overallWatchdogMs,
    migrationGraceMs: timeouts.migrationGraceMs,
    onTimeout: ({ elapsedMs, migrating }) => {
      if (attemptToken !== activeAttemptToken) return;
      const snap = stateMachine ? stateMachine.getSnapshot() : null;
      if (snap && (snap.stage === STARTUP_STAGES.READY || snap.stage === STARTUP_STAGES.FAILED)) return;
      const stage = snap ? snap.stage : STARTUP_STAGES.STARTING;
      const code = migrating
        ? 'STARTUP_DATABASE_TIMEOUT'
        : stage === STARTUP_STAGES.WAITING_FOR_BACKEND || stage === STARTUP_STAGES.STARTING_BACKEND
        ? 'STARTUP_BACKEND_TIMEOUT'
        : stage === STARTUP_STAGES.RENDERER_READY || stage === STARTUP_STAGES.LOADING_WORKSPACE
        ? 'STARTUP_RENDERER_TIMEOUT'
        : 'STARTUP_WATCHDOG_TIMEOUT';
      failStartup(
        code,
        `Startup exceeded bounded timeout (${Math.round(elapsedMs / 1000)}s) while in stage ${stage}.`,
        backendStderrBuffer.slice(-6).join(' | ')
      );
    },
  });
  watchdog.start();

  try {
    // 1. CHECKING_DATA_DIRECTORY
    stateMachine.transition(STARTUP_STAGES.CHECKING_DATA_DIRECTORY, 'Checking data directory...');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
    watchdog.heartbeat();

    // 2. STARTING_BACKEND
    stateMachine.transition(STARTUP_STAGES.STARTING_BACKEND, 'Starting local server...');
    serverPort = await findAvailablePort(3000);
    if (attemptToken !== activeAttemptToken) return;
    startBackendServer(serverPort, dataDir, attemptToken);
    watchdog.heartbeat();

    // 3. WAITING_FOR_BACKEND (polls /api/health with 3s per-request timeout; works even when App Lock is active!)
    stateMachine.transition(STARTUP_STAGES.WAITING_FOR_BACKEND, 'Starting local server...');
    const healthRes = await waitForBackendHealth({
      port: serverPort,
      host: '127.0.0.1',
      healthPath: '/api/health',
      requestTimeoutMs: timeouts.backendRequestMs,
      totalTimeoutMs: timeouts.backendStartupMs,
      migrationGraceMs: timeouts.migrationGraceMs,
      getProcessFailure: () => backendProcessFailure,
      isCancelled: () => attemptToken !== activeAttemptToken,
      isMigrating: () => Boolean(stateMachine && stateMachine.getSnapshot().migrating),
      onProgress: (p) => {
        if (attemptToken !== activeAttemptToken) return;
        stateMachine.updateMessage(p.message, { migrating: Boolean(p.migrating) });
        watchdog.heartbeat({ migrating: Boolean(p.migrating) });
      },
    });
    if (attemptToken !== activeAttemptToken) return;

    lastTrayHealth = healthRes.health || null;
    if (logger) {
      logger.info(
        'BACKEND_HEALTH_OK',
        `elapsedMs=${healthRes.elapsedMs} dbInitMs=${healthRes.health.dbInitMs ?? 'n/a'} schemaVersion=${healthRes.health.schemaVersion} appLocked=${healthRes.health.appLocked} startHidden=${startHidden}`
      );
    }

    ensureSystemTray();

    if (startHidden) {
      if (watchdog) watchdog.stop();
      startupInProgress = false;
      stateMachine.transition(STARTUP_STAGES.READY, 'Running in background system tray.');
      if (logger) logger.info('BACKGROUND_STARTUP_READY', `port=${serverPort} hidden=true`);
      updateTrayMenu();
      return;
    }

    // 4. Verified DB connectivity via /api/health; open renderer to run security & workspace bootstrap
    stateMachine.transition(STARTUP_STAGES.CHECKING_DATABASE, 'Checking database compatibility...');
    watchdog.heartbeat();

    createMainWindow(serverPort, attemptToken);
    stateMachine.transition(STARTUP_STAGES.INITIALIZING_SECURITY, 'Initializing security...');
    watchdog.heartbeat();
  } catch (err) {
    if (attemptToken !== activeAttemptToken) return;
    const code = (err && err.code) || 'STARTUP_FAILED';
    const msg = err instanceof Error ? err.message : String(err);
    const details = (err && err.details) || backendStderrBuffer.slice(-8).join(' | ');
    failStartup(code, msg, details);
  }
}

app.on('second-instance', (_event, commandLine) => {
  const protocolAct = extractProtocolActivationFromArgv(commandLine);
  if (protocolAct) {
    forwardOrStoreNotificationActivation(protocolAct);
  }
  const wantsHidden =
    Array.isArray(commandLine) &&
    (commandLine.includes('--background') || commandLine.includes('--hidden')) &&
    !protocolAct;
  if (wantsHidden) return;

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.focus();
  } else {
    openOrCreateMainWindow('second-instance');
  }
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  if (logger) logger.error('UNHANDLED_REJECTION', msg);
  if (stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
    failStartup('STARTUP_UNHANDLED_REJECTION', msg);
  }
});

process.on('uncaughtException', (err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (logger) logger.error('UNCAUGHT_EXCEPTION', msg);
  if (stateMachine && stateMachine.getSnapshot().stage !== STARTUP_STAGES.READY) {
    failStartup('STARTUP_UNCAUGHT_EXCEPTION', msg);
  }
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') {
    try {
      if (process.defaultApp && process.argv.length >= 2) {
        app.setAsDefaultProtocolClient('procurator', process.execPath, [path.resolve(process.argv[1])]);
      } else {
        app.setAsDefaultProtocolClient('procurator');
      }
    } catch {
      // non-fatal protocol registration fallback
    }
  }
  dataDir = getPermanentDataDir();
  cleanupExternalOpenStaging();
  logger = new StartupLogger(dataDir);
  loadDesktopRuntimeSettings();

  let openedAtLoginHidden = false;
  if (isLoginItemSupported()) {
    try {
      const loginInfo = app.getLoginItemSettings();
      if (loginInfo && (loginInfo.wasOpenedAsHidden || (loginInfo.wasOpenedAtLogin && desktopRuntimeSettings.startHiddenInTray))) {
        openedAtLoginHidden = true;
      }
    } catch {
      // ignore login item query failure
    }
  }
  const shouldStartHidden =
    !pendingNotificationActivation &&
    !isSafeMode &&
    (hasBackgroundLaunchFlag || openedAtLoginHidden);

  logger.info(
    'APP_LAUNCH',
    `version=${app.getVersion()} packaged=${app.isPackaged} platform=${process.platform} arch=${process.arch} safeMode=${isSafeMode} startHidden=${shouldStartHidden} keepRunningInTray=${desktopRuntimeSettings.keepRunningInTray} dataDir=${dataDir}`
  );

  // Resolve and verify official logo BEFORE showing splash window or tray icon
  logoAsset = resolveBrandingLogo({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath || null,
  });
  if (logoAsset.loaded) {
    logger.info('LOGO_ASSET_LOADED', `source=${logoAsset.source} sizeBytes=${logoAsset.sizeBytes} fallback=${logoAsset.usedFallback}`);
  } else {
    logger.error('LOGO_ASSET_MISSING', logoAsset.error || 'Official logo unavailable');
  }

  stateMachine = new StartupStateMachine({
    safeMode: isSafeMode,
    logger,
    onChange: (snapshot) => {
      pushStateToSplash(snapshot);
    },
  });

  // Register ALL IPC handlers BEFORE creating any BrowserWindow
  registerAllIpcHandlers();
  if (!shouldStartHidden) {
    createSplashWindow();
  }
  pendingStartHidden = shouldStartHidden;
  await runStartupSequence();
}).catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (logger) logger.error('WHEN_READY_FATAL', msg);
  failStartup('STARTUP_FATAL', msg);
});

app.on('window-all-closed', () => {
  if (!isQuitting && desktopRuntimeSettings.keepRunningInTray && serverProcess) {
    ensureSystemTray();
    if (logger) logger.info('WINDOW_ALL_CLOSED_TRAY_KEEPALIVE', 'Keeping backend & MCP server alive in system tray');
    return;
  }
  if (watchdog) watchdog.stop();
  cleanupExternalOpenStaging();
  stopBackendProcess();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  if (trayRefreshTimer) {
    clearInterval(trayRefreshTimer);
    trayRefreshTimer = null;
  }
  if (tray && !tray.isDestroyed()) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
    tray = null;
  }
  if (watchdog) watchdog.stop();
  cleanupExternalOpenStaging();
  stopBackendProcess();
});
