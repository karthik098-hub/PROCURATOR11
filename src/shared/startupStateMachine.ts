/**
 * Explicit Startup State Machine, Timeout Policy, and Splash Completion Controller.
 * Shared across client, server, and automated regression tests.
 */

export type StartupStage =
  | 'STARTING'
  | 'CHECKING_DATA_DIRECTORY'
  | 'STARTING_BACKEND'
  | 'WAITING_FOR_BACKEND'
  | 'CHECKING_DATABASE'
  | 'INITIALIZING_SECURITY'
  | 'LOADING_WORKSPACE'
  | 'RENDERER_READY'
  | 'READY'
  | 'FAILED';

export const STARTUP_STAGE_ORDER: readonly StartupStage[] = [
  'STARTING',
  'CHECKING_DATA_DIRECTORY',
  'STARTING_BACKEND',
  'WAITING_FOR_BACKEND',
  'CHECKING_DATABASE',
  'INITIALIZING_SECURITY',
  'LOADING_WORKSPACE',
  'RENDERER_READY',
  'READY',
] as const;

export const STARTUP_STAGE_LABELS: Record<StartupStage, string> = {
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
};

export const STARTUP_STAGE_DISPLAY_NAMES: Record<StartupStage, string> = {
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
};

export const STARTUP_TIMEOUT_DEFAULTS = {
  logoAnimationMs: 3000,
  videoLoadMs: 5000,
  videoStallMs: 6000,
  videoMaxDurationMs: 25000,
  backendRequestMs: 3000,
  backendStartupMs: 30000,
  rendererRequestMs: 10000,
  rendererStageBudgetMs: 24000,
  rendererInitMs: 45000,
  overallWatchdogMs: 60000,
  migrationGraceMs: 120000,
} as const;

export interface StartupStageHistoryEntry {
  stage: StartupStage;
  message: string;
  enteredAt: string;
  durationMs?: number;
}

export const STARTUP_SKIP_RESTORE_KEY = 'procurator_skip_restore_once';

export interface StartupStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function markSkipRestoreLastViewOnce(storage?: StartupStorageLike | null): void {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (target) {
      target.setItem(STARTUP_SKIP_RESTORE_KEY, '1');
    }
  } catch {
    // ignore restricted storage
  }
}

export function consumeSkipRestoreLastViewOnce(storage?: StartupStorageLike | null): boolean {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (target) {
      const val = target.getItem(STARTUP_SKIP_RESTORE_KEY);
      if (val === '1') {
        target.removeItem(STARTUP_SKIP_RESTORE_KEY);
        return true;
      }
    }
  } catch {
    // ignore restricted storage
  }
  return false;
}

export interface StartupFailureInfo {
  failedStage: StartupStage;
  failedStageLabel: string;
  errorCode: string;
  message: string;
  elapsedMs: number;
  timestamp: string;
  componentName?: string;
  operation?: string;
  componentStack?: string;
  details?: string;
  diagnostics?: string;
}

export interface StartupSnapshot {
  stage: StartupStage;
  message: string;
  safeMode: boolean;
  migrating: boolean;
  startedAtMs: number;
  elapsedMs: number;
  attempt: number;
  history: StartupStageHistoryEntry[];
  failure: StartupFailureInfo | null;
}

export interface HealthCheckPayload {
  ok: boolean;
  ready: boolean;
  state: StartupStage;
  dbConnected: boolean;
  schemaVersion: number;
  appVersion: string;
  appLocked: boolean;
  safeMode: boolean;
  migrating: boolean;
  dbInitMs: number;
  uptimeMs: number;
}

export interface DesktopStartupInfo {
  isDesktop: boolean;
  version: string;
  dataDir: string;
  port: number;
  safeMode?: boolean;
  logPath?: string;
}

export interface DesktopDiagnosticsPayload {
  logPath: string;
  dataDir: string;
  version: string;
  safeMode: boolean;
  state: StartupSnapshot;
  logoStatus: {
    loaded: boolean;
    source: string;
    usedFallback: boolean;
    error: string | null;
  };
  logTail: string;
}

/**
 * Redacts credentials, tokens, PINs, passphrases, recovery keys, and encrypted vault secrets
 * before writing or displaying startup diagnostics.
 */
export function sanitizeDiagnosticText(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/(x-procurator-(?:app|vault)-token\s*[:=]\s*)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/("(?:pin|passphrase|password|recoveryKey|appToken|vaultToken|token|secret|ciphertext|authTag)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/\b((?:pin|passphrase|password|token|secret|recovery_?key)\s*[:=]\s*)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g, '[REDACTED_TOKEN]');
}

/**
 * Pure, React-Strict-Mode-safe splash completion controller.
 * Fixes the fadingOut-dependency timer cancellation bug by decoupling
 * timer lifetime from React state updates and guaranteeing exactly-once completion.
 */
export interface SplashCompletionController {
  /** Evaluate whether completion should start; safe to call on every render/state change. */
  triggerIfReady: (isReadyConditionMet: boolean) => boolean;
  /** Cancel any pending timer only when component truly unmounts (NOT on fadingOut change). */
  dispose: () => void;
  /** Reset controller state (used for Settings preview replay). */
  reset: () => void;
  /** Inspect current state */
  getState: () => { fading: boolean; finished: boolean };
}

export function createSplashCompletionController(opts: {
  fadeDurationMs?: number;
  onStartFade: () => void;
  onComplete: () => void;
}): SplashCompletionController {
  const fadeMs = typeof opts.fadeDurationMs === 'number' ? Math.max(0, opts.fadeDurationMs) : 320;
  let fading = false;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const completeOnce = () => {
    timer = null;
    if (finished) return;
    finished = true;
    opts.onComplete();
  };

  return {
    triggerIfReady(isReadyConditionMet: boolean): boolean {
      if (!isReadyConditionMet || fading || finished) {
        return false;
      }
      fading = true;
      opts.onStartFade();
      if (fadeMs === 0) {
        completeOnce();
      } else {
        timer = setTimeout(completeOnce, fadeMs);
      }
      return true;
    },
    dispose(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
    reset(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      fading = false;
      finished = false;
    },
    getState() {
      return { fading, finished };
    },
  };
}

export function isTransientStartupError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; name?: string; message?: string };
  if (e.code === 'ABORTED' || e.status === 499) return false;
  if (e.code === 'REQUEST_TIMEOUT' || e.code === 'NETWORK_ERROR') return true;
  if (e.status === 0 || e.status === 408 || e.status === 502 || e.status === 503 || e.status === 504) {
    return true;
  }
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    msg.includes('timed out') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error')
  );
}

export interface StartupRetryOptions<T> {
  totalBudgetMs?: number;
  attemptTimeoutsMs?: readonly number[];
  retryDelayMs?: number;
  signal?: AbortSignal;
  isResultReady?: (value: T) => boolean;
  onRetry?: (info: { attempt: number; maxAttempts: number; error: unknown; delayMs: number }) => void;
}

export async function executeWithStartupRetry<T>(
  operation: (opts: { attempt: number; timeoutMs: number; signal?: AbortSignal }) => Promise<T>,
  options: StartupRetryOptions<T> = {}
): Promise<T> {
  const attemptTimeouts =
    options.attemptTimeoutsMs && options.attemptTimeoutsMs.length > 0
      ? options.attemptTimeoutsMs
      : [10000, 12000, 14000];
  const totalBudgetMs = Math.max(1000, options.totalBudgetMs ?? STARTUP_TIMEOUT_DEFAULTS.rendererStageBudgetMs);
  const retryDelayMs = Math.max(50, options.retryDelayMs ?? 400);
  const startedAt = Date.now();
  const maxAttempts = attemptTimeouts.length;

  let lastError: unknown = new Error('Startup check failed.');

  for (let i = 0; i < maxAttempts; i += 1) {
    if (options.signal?.aborted) {
      throw new Error('Request cancelled.');
    }

    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = totalBudgetMs - elapsedMs;
    if (i > 0 && remainingBudgetMs <= 200) {
      break;
    }

    const attemptTimeout =
      remainingBudgetMs > 0
        ? Math.min(attemptTimeouts[i], remainingBudgetMs)
        : attemptTimeouts[i];

    try {
      const value = await operation({
        attempt: i + 1,
        timeoutMs: Math.max(250, attemptTimeout),
        signal: options.signal,
      });
      if (options.isResultReady && !options.isResultReady(value)) {
        throw Object.assign(new Error('Service reported not ready yet.'), { status: 503, code: 'NOT_READY' });
      }
      return value;
    } catch (err) {
      lastError = err;
      if (options.signal?.aborted) {
        throw err;
      }
      const canRetry = i + 1 < maxAttempts && isTransientStartupError(err);
      if (!canRetry) {
        throw err;
      }
      const waitMs = Math.min(retryDelayMs * (i + 1), Math.max(0, totalBudgetMs - (Date.now() - startedAt) - 250));
      if (waitMs <= 0) {
        throw err;
      }
      options.onRetry?.({
        attempt: i + 1,
        maxAttempts,
        error: err,
        delayMs: waitMs,
      });
      await new Promise<void>((resolve, reject) => {
        if (options.signal?.aborted) {
          reject(new Error('Request cancelled.'));
          return;
        }
        const t = setTimeout(() => {
          cleanup();
          resolve();
        }, waitMs);
        const onAbort = () => {
          clearTimeout(t);
          cleanup();
          reject(new Error('Request cancelled.'));
        };
        const cleanup = () => {
          options.signal?.removeEventListener('abort', onAbort);
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  throw lastError;
}

