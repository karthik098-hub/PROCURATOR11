'use strict';

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const STARTUP_STAGES = Object.freeze({
  STARTING: 'STARTING',
  CHECKING_DATA_DIRECTORY: 'CHECKING_DATA_DIRECTORY',
  STARTING_BACKEND: 'STARTING_BACKEND',
  WAITING_FOR_BACKEND: 'WAITING_FOR_BACKEND',
  CHECKING_DATABASE: 'CHECKING_DATABASE',
  INITIALIZING_SECURITY: 'INITIALIZING_SECURITY',
  LOADING_WORKSPACE: 'LOADING_WORKSPACE',
  RENDERER_READY: 'RENDERER_READY',
  READY: 'READY',
  FAILED: 'FAILED',
});

const STAGE_MESSAGES = Object.freeze({
  STARTING: 'Starting Procurator...',
  CHECKING_DATA_DIRECTORY: 'Checking data directory...',
  STARTING_BACKEND: 'Starting local server...',
  WAITING_FOR_BACKEND: 'Starting local server...',
  CHECKING_DATABASE: 'Connecting to database...',
  INITIALIZING_SECURITY: 'Checking database compatibility...',
  LOADING_WORKSPACE: 'Loading preferences...',
  RENDERER_READY: 'Preparing workspace...',
  READY: 'Workspace ready.',
  FAILED: 'Unable to initialize workspace.',
});

const STAGE_DISPLAY_NAMES = Object.freeze({
  STARTING: 'Starting application',
  CHECKING_DATA_DIRECTORY: 'Checking data directory',
  STARTING_BACKEND: 'Starting local server',
  WAITING_FOR_BACKEND: 'Waiting for local server',
  CHECKING_DATABASE: 'Connecting to local database',
  INITIALIZING_SECURITY: 'Initializing security',
  LOADING_WORKSPACE: 'Loading workspace preferences',
  RENDERER_READY: 'Initializing user interface',
  READY: 'Workspace ready',
  FAILED: 'Startup failed',
});

const DEFAULT_TIMEOUTS = Object.freeze({
  logoAnimationMs: 3000,
  videoLoadMs: 5000,
  backendRequestMs: 3000,
  backendStartupMs: 30000,
  rendererInitMs: 30000,
  overallWatchdogMs: 60000,
  migrationGraceMs: 120000,
});

function parseSafeModeFlag(argv, env) {
  const args = Array.isArray(argv) ? argv : process.argv;
  const environment = env || process.env;
  if (args.some((a) => a === '--safe-mode' || a === '--safe')) return true;
  if (String(environment.PROCURATOR_SAFE_MODE || '').trim() === '1') return true;
  if (String(environment.PROCURATOR_SAFE_MODE || '').trim().toLowerCase() === 'true') return true;
  return false;
}

function sanitizeDiagnosticText(input) {
  if (!input) return '';
  return String(input)
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/(x-procurator-(?:app|vault)-token\s*[:=]\s*)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(
      /("(?:pin|passphrase|password|recoveryKey|appToken|vaultToken|token|secret|ciphertext|authTag)"\s*:\s*")[^"]*(")/gi,
      '$1[REDACTED]$2'
    )
    .replace(/\b((?:pin|passphrase|password|token|secret|recovery_?key)\s*[:=]\s*)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g, '[REDACTED_TOKEN]');
}

function isValidPngBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return false;
  return buf.subarray(0, 8).equals(PNG_MAGIC);
}

/**
 * Resolves and validates the official Procurator logo from packaged or dev locations.
 * Returns a Base64 data URI so the native splash window never depends on blocked file:// URLs.
 * Falls back cleanly to packaged public/icon.png, and finally to a text-only fallback with logged error.
 */
function resolveBrandingLogo(options = {}) {
  const appPath = options.appPath || process.cwd();
  const resourcesPath = options.resourcesPath || null;
  const customCandidates = Array.isArray(options.candidates) ? options.candidates : null;

  const candidates = customCandidates
    ? customCandidates.map((c, idx) =>
        typeof c === 'string'
          ? { path: c, label: path.basename(c), isFallback: idx > 0 }
          : c
      )
    : [
        {
          path: path.join(appPath, 'public', 'assets', 'branding', 'procurator-logo.png'),
          label: 'public/assets/branding/procurator-logo.png',
          isFallback: false,
        },
        {
          path: path.join(appPath, 'dist', 'assets', 'branding', 'procurator-logo.png'),
          label: 'dist/assets/branding/procurator-logo.png',
          isFallback: false,
        },
        {
          path: path.join(appPath, 'public', 'icon.png'),
          label: 'public/icon.png',
          isFallback: true,
        },
        {
          path: path.join(appPath, 'dist', 'icon.png'),
          label: 'dist/icon.png',
          isFallback: true,
        },
        ...(resourcesPath
          ? [
              {
                path: path.join(resourcesPath, 'public', 'assets', 'branding', 'procurator-logo.png'),
                label: 'resources/public/assets/branding/procurator-logo.png',
                isFallback: false,
              },
              {
                path: path.join(resourcesPath, 'public', 'icon.png'),
                label: 'resources/public/icon.png',
                isFallback: true,
              },
            ]
          : []),
      ];

  const diagnostics = [];
  for (const candidate of candidates) {
    try {
      if (!candidate.path || !fs.existsSync(candidate.path)) {
        diagnostics.push(`missing: ${candidate.label}`);
        continue;
      }
      const stat = fs.statSync(candidate.path);
      if (!stat.isFile() || stat.size < 32) {
        diagnostics.push(`invalid-size(${stat.size}): ${candidate.label}`);
        continue;
      }
      const bytes = fs.readFileSync(candidate.path);
      if (!isValidPngBuffer(bytes)) {
        diagnostics.push(`corrupt-png-header: ${candidate.label}`);
        continue;
      }
      return {
        loaded: true,
        dataUri: `data:image/png;base64,${bytes.toString('base64')}`,
        filePath: candidate.path,
        source: candidate.label,
        sizeBytes: bytes.length,
        usedFallback: Boolean(candidate.isFallback),
        error: null,
        diagnostics,
      };
    } catch (err) {
      diagnostics.push(`read-error(${candidate.label}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    loaded: false,
    dataUri: null,
    filePath: null,
    source: 'text-only-fallback',
    sizeBytes: 0,
    usedFallback: true,
    error: `All official branding logo candidates failed (${diagnostics.join('; ')})`,
    diagnostics,
  };
}

/**
 * Persistent rotating startup diagnostic logger.
 * Writes strictly sanitized lines to <dataDir>/logs/startup.log.
 */
class StartupLogger {
  constructor(dataDir, options = {}) {
    this.dataDir = path.resolve(dataDir);
    this.logsDir = path.join(this.dataDir, 'logs');
    this.logPath = path.join(this.logsDir, 'startup.log');
    this.maxBytes = typeof options.maxBytes === 'number' ? Math.max(4096, options.maxBytes) : 1024 * 1024;
    this.maxBackups = typeof options.maxBackups === 'number' ? Math.max(1, options.maxBackups) : 3;
    this.memoryLines = [];
    this.maxMemoryLines = 300;
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
    } catch {
      // Directory error will be surfaced during CHECKING_DATA_DIRECTORY
    }
  }

  rotateIfNeeded() {
    try {
      if (!fs.existsSync(this.logPath)) return;
      const stat = fs.statSync(this.logPath);
      if (stat.size < this.maxBytes) return;

      for (let i = this.maxBackups; i >= 1; i -= 1) {
        const src = i === 1 ? this.logPath : `${this.logPath}.${i - 1}`;
        const dst = `${this.logPath}.${i}`;
        if (fs.existsSync(src)) {
          try {
            if (fs.existsSync(dst)) fs.unlinkSync(dst);
            fs.renameSync(src, dst);
          } catch {
            // ignore rotation race
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  write(level, event, detail = '') {
    const ts = new Date().toISOString();
    const safeEvent = sanitizeDiagnosticText(String(event || 'LOG'));
    const safeDetail = detail
      ? sanitizeDiagnosticText(typeof detail === 'string' ? detail : JSON.stringify(detail))
      : '';
    const line = `[${ts}] [${String(level || 'INFO').toUpperCase()}] ${safeEvent}${safeDetail ? ` | ${safeDetail}` : ''}`;

    this.memoryLines.push(line);
    if (this.memoryLines.length > this.maxMemoryLines) {
      this.memoryLines.splice(0, this.memoryLines.length - this.maxMemoryLines);
    }

    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      this.rotateIfNeeded();
      fs.appendFileSync(this.logPath, `${line}\n`, 'utf8');
    } catch {
      // never throw from logging
    }
    return line;
  }

  info(event, detail) {
    return this.write('INFO', event, detail);
  }

  warn(event, detail) {
    return this.write('WARN', event, detail);
  }

  error(event, detail) {
    return this.write('ERROR', event, detail);
  }

  readTail(maxLines = 120) {
    try {
      if (fs.existsSync(this.logPath)) {
        const raw = fs.readFileSync(this.logPath, 'utf8');
        const lines = raw.split(/\r?\n/).filter(Boolean);
        return lines.slice(-maxLines).join('\n');
      }
    } catch {
      // fall through to memory buffer
    }
    return this.memoryLines.slice(-maxLines).join('\n');
  }
}

/**
 * Explicit Startup State Machine with stage duration tracking and bounded watchdog support.
 */
class StartupStateMachine {
  constructor(options = {}) {
    this.safeMode = Boolean(options.safeMode);
    this.logger = options.logger || null;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : null;
    this.attempt = 0;
    this.reset(false);
  }

  reset(incrementAttempt = true) {
    if (incrementAttempt) this.attempt += 1;
    else if (this.attempt === 0) this.attempt = 1;

    const now = Date.now();
    this.startedAtMs = now;
    this.stageEnteredAtMs = now;
    this.stage = STARTUP_STAGES.STARTING;
    this.message = STAGE_MESSAGES.STARTING;
    this.migrating = false;
    this.failure = null;
    this.history = [
      {
        stage: STARTUP_STAGES.STARTING,
        message: STAGE_MESSAGES.STARTING,
        enteredAt: new Date(now).toISOString(),
      },
    ];
    if (this.logger) {
      this.logger.info('STATE_TRANSITION', `attempt=${this.attempt} stage=STARTING safeMode=${this.safeMode}`);
    }
    this.emit();
  }

  transition(nextStage, customMessage) {
    if (this.stage === STARTUP_STAGES.READY && nextStage !== STARTUP_STAGES.STARTING) {
      return this.getSnapshot();
    }
    if (this.stage === STARTUP_STAGES.FAILED && nextStage !== STARTUP_STAGES.STARTING) {
      return this.getSnapshot();
    }
    const now = Date.now();
    const prevEntry = this.history[this.history.length - 1];
    if (prevEntry && prevEntry.durationMs === undefined) {
      prevEntry.durationMs = Math.max(0, now - this.stageEnteredAtMs);
    }

    const msg = customMessage || STAGE_MESSAGES[nextStage] || nextStage;
    this.stage = nextStage;
    this.message = msg;
    this.stageEnteredAtMs = now;
    if (nextStage === STARTUP_STAGES.READY) {
      this.migrating = false;
      this.failure = null;
    }

    this.history.push({
      stage: nextStage,
      message: msg,
      enteredAt: new Date(now).toISOString(),
    });

    if (this.logger) {
      const prevDur = prevEntry && prevEntry.durationMs !== undefined ? ` prevDurationMs=${prevEntry.durationMs}` : '';
      this.logger.info('STATE_TRANSITION', `stage=${nextStage} message="${msg}" elapsedMs=${now - this.startedAtMs}${prevDur}`);
    }
    this.emit();
    return this.getSnapshot();
  }

  updateMessage(customMessage, opts = {}) {
    if (this.stage === STARTUP_STAGES.FAILED || this.stage === STARTUP_STAGES.READY) {
      return this.getSnapshot();
    }
    if (customMessage) this.message = customMessage;
    if (typeof opts.migrating === 'boolean') this.migrating = opts.migrating;
    if (this.logger) {
      this.logger.info('STAGE_PROGRESS', `stage=${this.stage} migrating=${this.migrating} message="${this.message}"`);
    }
    this.emit();
    return this.getSnapshot();
  }

  fail(errorCode, message, details = '') {
    if (this.stage === STARTUP_STAGES.READY) {
      return this.getSnapshot();
    }
    const now = Date.now();
    const failedStage = this.stage === STARTUP_STAGES.FAILED && this.failure ? this.failure.failedStage : this.stage;
    const prevEntry = this.history[this.history.length - 1];
    if (prevEntry && prevEntry.durationMs === undefined) {
      prevEntry.durationMs = Math.max(0, now - this.stageEnteredAtMs);
    }

    this.stage = STARTUP_STAGES.FAILED;
    this.migrating = false;
    this.message = STAGE_MESSAGES.FAILED;
    this.failure = {
      failedStage,
      failedStageLabel: STAGE_DISPLAY_NAMES[failedStage] || failedStage,
      errorCode: String(errorCode || 'STARTUP_ERROR'),
      message: sanitizeDiagnosticText(String(message || 'Unable to initialize workspace.')),
      elapsedMs: Math.max(0, now - this.startedAtMs),
      timestamp: new Date(now).toISOString(),
      details: sanitizeDiagnosticText(String(details || '')),
    };

    this.history.push({
      stage: STARTUP_STAGES.FAILED,
      message: `${this.failure.errorCode}: ${this.failure.message}`,
      enteredAt: new Date(now).toISOString(),
      durationMs: 0,
    });

    if (this.logger) {
      this.logger.error(
        'STARTUP_FAILED',
        `failedStage=${failedStage} errorCode=${this.failure.errorCode} elapsedMs=${this.failure.elapsedMs} message="${this.failure.message}" details="${this.failure.details}"`
      );
    }
    this.emit();
    return this.getSnapshot();
  }

  getSnapshot() {
    return {
      stage: this.stage,
      message: this.message,
      safeMode: this.safeMode,
      migrating: this.migrating,
      startedAtMs: this.startedAtMs,
      elapsedMs: Math.max(0, Date.now() - this.startedAtMs),
      attempt: this.attempt,
      history: this.history.map((h) => ({ ...h })),
      failure: this.failure ? { ...this.failure } : null,
    };
  }

  emit() {
    if (this.onChange) {
      try {
        this.onChange(this.getSnapshot());
      } catch {
        // ignore listener errors
      }
    }
  }
}

/**
 * Independent Startup Watchdog that starts immediately on launch (never gated on ready-to-show).
 * Respects active database migration progress heartbeats so migrations are never aborted mid-flight.
 */
class StartupWatchdog {
  constructor(options = {}) {
    this.timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : DEFAULT_TIMEOUTS.overallWatchdogMs;
    this.migrationGraceMs =
      typeof options.migrationGraceMs === 'number' ? options.migrationGraceMs : DEFAULT_TIMEOUTS.migrationGraceMs;
    this.onTimeout = typeof options.onTimeout === 'function' ? options.onTimeout : () => {};
    this.timer = null;
    this.stopped = false;
    this.startedAt = 0;
    this.lastProgressAt = 0;
    this.migrating = false;
  }

  start() {
    this.stop();
    this.stopped = false;
    this.startedAt = Date.now();
    this.lastProgressAt = this.startedAt;
    this.migrating = false;
    this.schedule(this.timeoutMs);
  }

  schedule(delayMs) {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      const now = Date.now();
      // If active migration progress was recently reported, extend safely up to migrationGraceMs
      if (this.migrating && now - this.lastProgressAt < this.timeoutMs && now - this.startedAt < this.migrationGraceMs) {
        const remaining = Math.min(this.timeoutMs, this.migrationGraceMs - (now - this.startedAt));
        this.schedule(Math.max(500, remaining));
        return;
      }
      this.stopped = true;
      this.onTimeout({
        elapsedMs: now - this.startedAt,
        migrating: this.migrating,
      });
    }, Math.max(100, delayMs));
  }

  heartbeat(opts = {}) {
    if (this.stopped) return;
    this.lastProgressAt = Date.now();
    if (typeof opts.migrating === 'boolean') {
      this.migrating = opts.migrating;
    }
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

function findAvailablePort(preferred = 3000) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = addr && typeof addr === 'object' ? addr.port : 39300;
        fallback.close(() => resolve(port));
      });
    });
    srv.listen(preferred, '127.0.0.1', () => {
      const addr = srv.address();
      const resolvedPort = addr && typeof addr === 'object' && addr.port > 0 ? addr.port : preferred;
      srv.close(() => resolve(resolvedPort));
    });
  });
}

function httpGetJsonWithTimeout(url, requestTimeoutMs = DEFAULT_TIMEOUTS.backendRequestMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(result);
    };

    const req = http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = bodyText ? JSON.parse(bodyText) : null;
        } catch {
          json = null;
        }
        finish(null, { statusCode: res.statusCode || 0, json, bodyText });
      });
      res.on('error', (err) => finish(err));
    });

    req.on('error', (err) => finish(err));

    const hardTimer = setTimeout(() => {
      try {
        req.destroy(new Error(`Health request timed out after ${requestTimeoutMs}ms`));
      } catch {
        // ignore
      }
      finish(new Error(`STARTUP_BACKEND_REQUEST_TIMEOUT: Health request timed out after ${requestTimeoutMs}ms`));
    }, Math.max(100, requestTimeoutMs));
  });
}

/**
 * Waits for backend HTTP readiness with:
 * - Per-request timeout (default 3s)
 * - Overall bounded timeout (default 30s, extended safely while migrating)
 * - Immediate failure if backend child process crashes or exits unexpectedly
 * - Works cleanly even when Application Lock is enabled (polls non-sensitive /api/health)
 */
async function waitForBackendHealth(options) {
  const port = options.port;
  const host = options.host || '127.0.0.1';
  const healthPath = options.healthPath || '/api/health';
  const requestTimeoutMs =
    typeof options.requestTimeoutMs === 'number' ? options.requestTimeoutMs : DEFAULT_TIMEOUTS.backendRequestMs;
  const totalTimeoutMs =
    typeof options.totalTimeoutMs === 'number' ? options.totalTimeoutMs : DEFAULT_TIMEOUTS.backendStartupMs;
  const pollIntervalMs = typeof options.pollIntervalMs === 'number' ? options.pollIntervalMs : 150;
  const migrationGraceMs =
    typeof options.migrationGraceMs === 'number' ? options.migrationGraceMs : DEFAULT_TIMEOUTS.migrationGraceMs;
  const getProcessFailure = typeof options.getProcessFailure === 'function' ? options.getProcessFailure : () => null;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;
  const isMigrating = typeof options.isMigrating === 'function' ? options.isMigrating : () => false;

  const url = `http://${host}:${port}${healthPath}`;
  const startMs = Date.now();
  let lastError = 'No response from local server';
  let sawMigrating = false;

  while (true) {
    if (isCancelled()) {
      const err = new Error('Startup attempt cancelled');
      err.code = 'STARTUP_CANCELLED';
      throw err;
    }

    if (isMigrating()) {
      sawMigrating = true;
    }

    const procFailure = getProcessFailure();
    if (procFailure) {
      const err = new Error(procFailure.message || 'Local server process exited unexpectedly');
      err.code = procFailure.code || 'STARTUP_BACKEND_CRASHED';
      err.details = procFailure.details || '';
      throw err;
    }

    try {
      const res = await httpGetJsonWithTimeout(url, requestTimeoutMs);
      if (res.statusCode === 200 && res.json && res.json.ok === true && res.json.ready === true) {
        return {
          health: res.json,
          elapsedMs: Date.now() - startMs,
        };
      }
      if (res.json && res.json.migrating === true) {
        sawMigrating = true;
        onProgress({
          migrating: true,
          message: res.json.message || 'Checking database compatibility...',
        });
      }
      lastError = `Server responded with HTTP ${res.statusCode}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (isMigrating()) {
      sawMigrating = true;
    }

    const elapsed = Date.now() - startMs;
    const effectiveLimit = sawMigrating ? migrationGraceMs : totalTimeoutMs;
    if (elapsed >= effectiveLimit) {
      const err = new Error(`Timed out waiting for Procurator local server (${lastError})`);
      err.code = sawMigrating ? 'STARTUP_DATABASE_TIMEOUT' : 'STARTUP_BACKEND_TIMEOUT';
      err.details = lastError;
      throw err;
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
}

module.exports = {
  PNG_MAGIC,
  STARTUP_STAGES,
  STAGE_MESSAGES,
  STAGE_DISPLAY_NAMES,
  DEFAULT_TIMEOUTS,
  parseSafeModeFlag,
  sanitizeDiagnosticText,
  isValidPngBuffer,
  resolveBrandingLogo,
  StartupLogger,
  StartupStateMachine,
  StartupWatchdog,
  findAvailablePort,
  httpGetJsonWithTimeout,
  waitForBackendHealth,
};
