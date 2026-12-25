import crypto from 'node:crypto';
import fs from 'node:fs';
import { stripHtmlToPlainText } from '../shared/domainLogic';
import { extractNotePlainText, normalizeNoteDocument } from '../shared/noteLayout';
import { validatePinFormat } from '../shared/pinValidation';
import type {
  AppInactivityOption,
  EncryptedSafeExportBundle,
  MoveToSafeAnalysis,
  RateLimitState,
  SafeNoteAttachment,
  SafeNoteFolder,
  SafeNoteRecord,
  SecurityConfig,
  SecurityStatus,
  VaultInactivityOption,
} from '../shared/securityTypes';
import type { NoteCanvasObject, NoteDocumentPayload } from '../shared/types';
import { scrubQuickAccessForEntity } from './quickAccessService';
import {
  createCredentialVerifier,
  decryptBytesWithKey,
  decryptJsonWithKey,
  encryptBytesWithKey,
  encryptJsonWithKey,
  generateRecoveryKey,
  generateSessionToken,
  generateVaultDataKey,
  normalizeRecoveryKey,
  unwrapVaultDataKey,
  VAULT_FORMAT_VERSION,
  verifyCredentialSecret,
  wrapVaultDataKey,
  zeroBuffer,
  type CredentialVerifierRecord,
  type ScryptParams,
  type WrappedKeyEnvelope,
} from './cryptoVault';
import { newId, nowIso, ProcuratorDatabase, resolveSafeManagedPath } from './db';

const ALLOWED_APP_INACTIVITY = new Set<number>([0, 1, 5, 10, 15, 30, -1]);
const ALLOWED_VAULT_INACTIVITY = new Set<number>([1, 2, 5, 10, -1]);
const MAX_COOLDOWN_MS = 15 * 60 * 1000; // 15-minute cap

type RateLimitScope = 'app_pin' | 'vault_pin' | 'recovery';

interface SafeNoteDecryptedPayload {
  title: string;
  pinned: boolean;
  tags: string[];
  document: NoteDocumentPayload;
  plainTextExcerpt: string;
}

interface SafeFolderDecryptedPayload {
  name: string;
}

interface SafeSharedDecryptedPayload {
  htmlContent: string;
}

interface SafeAttachmentMetaPayload {
  originalName: string;
  mimeType: string;
  sha256: string;
}

export class SecurityError extends Error {
  public status: number;
  public code: string;
  public extra?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function computeCooldownDurationMs(failedAttempts: number): number {
  if (failedAttempts < 5) return 0;
  // 5th failure -> 30s, 6th -> 60s, 7th -> 120s, 8th -> 240s, 9th -> 480s, >=10th -> 900s (15 min cap)
  const exp = failedAttempts - 5;
  return Math.min(30_000 * Math.pow(2, exp), MAX_COOLDOWN_MS);
}

export class SecurityService {
  private store: ProcuratorDatabase;
  private appUnlocked = false;
  private appSessionToken: string | null = null;
  private vaultUnlocked = false;
  private vaultSessionToken: string | null = null;
  private vaultSessionEpoch = 0;
  private vaultKey: Buffer | null = null;
  private appLockListeners = new Set<() => void>();

  constructor(store: ProcuratorDatabase) {
    this.store = store;
    this.initializeStartupLockState();
  }

  public subscribeAppLock(listener: () => void): () => void {
    this.appLockListeners.add(listener);
    return () => {
      this.appLockListeners.delete(listener);
    };
  }

  public isAppUnlockedState(): boolean {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) return true;
    return this.appUnlocked;
  }

  private get db() {
    return this.store.db;
  }

  /**
   * On every server startup (including after crash/forced termination),
   * if Application Lock is enabled and lockOnStartup is true, begin LOCKED.
   * Safe Notes Vault ALWAYS begins locked on startup.
   */
  public initializeStartupLockState(): void {
    const cfg = this.getConfig();
    this.lockVault();
    if (cfg.appLockEnabled && cfg.lockOnStartup) {
      this.appUnlocked = false;
      this.appSessionToken = null;
      this.appLockListeners.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore listener error
        }
      });
    } else if (!cfg.appLockEnabled) {
      this.appUnlocked = true;
      this.appSessionToken = null;
    } else {
      // appLockEnabled === true && lockOnStartup === false
      this.appUnlocked = true;
      this.appSessionToken = generateSessionToken();
    }
  }

  public getConfig(): SecurityConfig {
    const row = this.db
      .prepare('SELECT * FROM security_config WHERE id = ?')
      .get('default') as Record<string, unknown> | undefined;
    if (!row) {
      const ts = nowIso();
      return {
        appLockEnabled: false,
        lockOnStartup: true,
        appInactivityMinutes: 5,
        lockOnSleep: true,
        lockOnMinimize: false,
        lockShortcut: 'Ctrl+Alt+L',
        vaultEnabled: false,
        vaultUsesSeparatePin: false,
        vaultHasPassphrase: false,
        vaultInactivityMinutes: 2,
        vaultLockOnLeave: true,
        vaultLockOnSleep: true,
        appRecoveryEnabled: false,
        vaultRecoveryEnabled: false,
        updatedAt: ts,
      };
    }
    return {
      appLockEnabled: Boolean(row.app_lock_enabled),
      lockOnStartup: Boolean(row.lock_on_startup),
      appInactivityMinutes: Number(row.app_inactivity_minutes) as AppInactivityOption,
      lockOnSleep: Boolean(row.lock_on_sleep),
      lockOnMinimize: Boolean(row.lock_on_minimize),
      lockShortcut: String(row.lock_shortcut || 'Ctrl+Alt+L'),
      vaultEnabled: Boolean(row.vault_enabled),
      vaultUsesSeparatePin: Boolean(row.vault_uses_separate_pin),
      vaultHasPassphrase: Boolean(row.vault_has_passphrase),
      vaultInactivityMinutes: Number(row.vault_inactivity_minutes) as VaultInactivityOption,
      vaultLockOnLeave: Boolean(row.vault_lock_on_leave),
      vaultLockOnSleep: Boolean(row.vault_lock_on_sleep),
      appRecoveryEnabled: Boolean(row.app_recovery_enabled),
      vaultRecoveryEnabled: Boolean(row.vault_recovery_enabled),
      updatedAt: String(row.updated_at),
    };
  }

  public getStatus(presentedAppToken?: string | null, presentedVaultToken?: string | null): SecurityStatus {
    const config = this.getConfig();
    const appAuthorized = this.isAppAuthorized(presentedAppToken);
    const vaultAuthorized = appAuthorized && this.isVaultAuthorized(presentedVaultToken);
    return {
      config,
      appLocked: config.appLockEnabled ? !appAuthorized : false,
      vaultLocked: config.vaultEnabled ? !vaultAuthorized : true,
      vaultSessionEpoch: this.vaultSessionEpoch,
      appRateLimit: this.getRateLimitState('app_pin'),
      vaultRateLimit: this.getRateLimitState('vault_pin'),
      recoveryRateLimit: this.getRateLimitState('recovery'),
      platformCapabilities: {
        runtime: 'local-web-server',
        hasOsKeychainDpapi: false,
        hasNativeSleepHook: false,
        hasVisibilityInactivityDetection: true,
        hasMultiTabSync: true,
      },
    };
  }

  public isAppAuthorized(presentedToken?: string | null): boolean {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) return true;
    if (!this.appUnlocked || !this.appSessionToken) return false;
    if (!presentedToken || typeof presentedToken !== 'string') return false;
    const a = Buffer.from(presentedToken, 'utf8');
    const b = Buffer.from(this.appSessionToken, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public isVaultAuthorized(presentedToken?: string | null): boolean {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled) return false;
    if (!this.vaultUnlocked || !this.vaultSessionToken || !this.vaultKey) return false;
    if (!presentedToken || typeof presentedToken !== 'string') return false;
    const a = Buffer.from(presentedToken, 'utf8');
    const b = Buffer.from(this.vaultSessionToken, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public getActiveAppSessionTokenIfUnlockedNoStartupLock(): string | null {
    const cfg = this.getConfig();
    if (cfg.appLockEnabled && !cfg.lockOnStartup && this.appUnlocked) {
      return this.appSessionToken;
    }
    return null;
  }

  // ===========================================================================
  // 1. PERSISTED RATE LIMITING & CLOCK-SKEW SAFE COOLDOWNS
  // ===========================================================================

  public getRateLimitState(scope: RateLimitScope): RateLimitState {
    const row = this.db
      .prepare('SELECT failed_attempts, cooldown_until_ms, cooldown_duration_ms FROM security_rate_limits WHERE scope = ?')
      .get(scope) as { failed_attempts: number; cooldown_until_ms: number; cooldown_duration_ms: number } | undefined;
    if (!row) {
      return { failedAttempts: 0, cooldownRemainingSec: 0, cooldownUntilMs: 0 };
    }
    const now = Date.now();
    let until = Number(row.cooldown_until_ms) || 0;
    const dur = Math.min(Number(row.cooldown_duration_ms) || 0, MAX_COOLDOWN_MS);

    // Clock-skew protection: if system clock moved backward, clamp remaining wait to stored duration
    if (until > now && until - now > dur + 5_000) {
      until = now + dur;
      this.db
        .prepare('UPDATE security_rate_limits SET cooldown_until_ms = ? WHERE scope = ?')
        .run(until, scope);
    }

    const remainingMs = Math.max(0, until - now);
    return {
      failedAttempts: Number(row.failed_attempts) || 0,
      cooldownRemainingSec: Math.ceil(remainingMs / 1000),
      cooldownUntilMs: remainingMs > 0 ? until : 0,
    };
  }

  private assertNotRateLimited(scope: RateLimitScope): void {
    const state = this.getRateLimitState(scope);
    if (state.cooldownRemainingSec > 0) {
      throw new SecurityError(
        429,
        'RATE_LIMITED',
        `Too many failed attempts. Try again in ${state.cooldownRemainingSec}s.`,
        { cooldownRemainingSec: state.cooldownRemainingSec, failedAttempts: state.failedAttempts }
      );
    }
  }

  private recordFailure(scope: RateLimitScope): RateLimitState {
    const prev = this.getRateLimitState(scope);
    const failedAttempts = prev.failedAttempts + 1;
    const durationMs = computeCooldownDurationMs(failedAttempts);
    const untilMs = durationMs > 0 ? Date.now() + durationMs : 0;
    this.db
      .prepare(
        `INSERT INTO security_rate_limits (scope, failed_attempts, cooldown_until_ms, cooldown_duration_ms, last_attempt_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET
           failed_attempts = excluded.failed_attempts,
           cooldown_until_ms = excluded.cooldown_until_ms,
           cooldown_duration_ms = excluded.cooldown_duration_ms,
           last_attempt_at = excluded.last_attempt_at`
      )
      .run(scope, failedAttempts, untilMs, durationMs, nowIso());
    return this.getRateLimitState(scope);
  }

  private resetRateLimit(scope: RateLimitScope): void {
    this.db.prepare('DELETE FROM security_rate_limits WHERE scope = ?').run(scope);
  }

  // ===========================================================================
  // 2. CREDENTIAL & KEY ENVELOPE STORAGE HELPERS
  // ===========================================================================

  private getCredential(id: 'app_pin' | 'vault_pin' | 'app_recovery' | 'vault_recovery'): CredentialVerifierRecord | null {
    const row = this.db
      .prepare('SELECT kdf_algo, kdf_params_json, salt_b64, verifier_b64 FROM security_credentials WHERE id = ?')
      .get(id) as
      | { kdf_algo: string; kdf_params_json: string; salt_b64: string; verifier_b64: string }
      | undefined;
    if (!row) return null;
    return {
      kdfAlgo: row.kdf_algo,
      kdfParams: JSON.parse(row.kdf_params_json) as ScryptParams,
      saltB64: row.salt_b64,
      verifierB64: row.verifier_b64,
    };
  }

  private saveCredential(
    id: 'app_pin' | 'vault_pin' | 'app_recovery' | 'vault_recovery',
    rec: CredentialVerifierRecord
  ): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO security_credentials (id, kdf_algo, kdf_params_json, salt_b64, verifier_b64, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kdf_algo = excluded.kdf_algo,
           kdf_params_json = excluded.kdf_params_json,
           salt_b64 = excluded.salt_b64,
           verifier_b64 = excluded.verifier_b64,
           updated_at = excluded.updated_at`
      )
      .run(id, rec.kdfAlgo, JSON.stringify(rec.kdfParams), rec.saltB64, rec.verifierB64, ts, ts);
  }

  private getEnvelope(id: 'primary_pin' | 'recovery_key'): WrappedKeyEnvelope | null {
    const row = this.db
      .prepare('SELECT * FROM vault_key_envelopes WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id,
      formatVersion: Number(row.format_version),
      kdfAlgo: String(row.kdf_algo),
      kdfParams: JSON.parse(String(row.kdf_params_json)) as ScryptParams,
      saltB64: String(row.salt_b64),
      cipherAlgo: String(row.cipher_algo),
      nonceB64: String(row.nonce_b64),
      tagB64: String(row.tag_b64),
      ciphertextB64: String(row.ciphertext_b64),
      aadVersion: Number(row.aad_version),
    };
  }

  private saveEnvelope(env: WrappedKeyEnvelope): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO vault_key_envelopes (
          id, format_version, kdf_algo, kdf_params_json, salt_b64,
          cipher_algo, nonce_b64, tag_b64, ciphertext_b64, aad_version,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          format_version = excluded.format_version,
          kdf_algo = excluded.kdf_algo,
          kdf_params_json = excluded.kdf_params_json,
          salt_b64 = excluded.salt_b64,
          cipher_algo = excluded.cipher_algo,
          nonce_b64 = excluded.nonce_b64,
          tag_b64 = excluded.tag_b64,
          ciphertext_b64 = excluded.ciphertext_b64,
          aad_version = excluded.aad_version,
          updated_at = excluded.updated_at`
      )
      .run(
        env.id,
        env.formatVersion,
        env.kdfAlgo,
        JSON.stringify(env.kdfParams),
        env.saltB64,
        env.cipherAlgo,
        env.nonceB64,
        env.tagB64,
        env.ciphertextB64,
        env.aadVersion,
        ts,
        ts
      );
  }

  // ===========================================================================
  // 3. APPLICATION LOCK LIFECYCLE
  // ===========================================================================

  public async setupAppPin(params: {
    pin: string;
    confirmPin: string;
    generateAppRecoveryKey?: boolean;
  }): Promise<{ appToken: string; appRecoveryKey?: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (cfg.appLockEnabled) {
      throw new SecurityError(400, 'ALREADY_ENABLED', 'Application PIN is already configured. Use Change PIN instead.');
    }
    const validation = validatePinFormat(params.pin);
    if (!validation.valid) {
      throw new SecurityError(400, 'INVALID_PIN', validation.error || 'Invalid PIN format.');
    }
    if (params.pin !== params.confirmPin) {
      throw new SecurityError(400, 'PIN_MISMATCH', 'PIN confirmation does not match.');
    }

    const appVerifier = await createCredentialVerifier('app-pin-verifier', params.pin);
    let appRecoveryKey: string | undefined;
    let recoveryVerifier: CredentialVerifierRecord | undefined;
    if (params.generateAppRecoveryKey !== false) {
      appRecoveryKey = generateRecoveryKey();
      recoveryVerifier = await createCredentialVerifier(
        'app-recovery-verifier',
        normalizeRecoveryKey(appRecoveryKey)
      );
    }

    // If vault was already enabled using its own PIN while app lock was disabled, mark separate PIN clearly!
    const vaultUsesSeparate = cfg.vaultEnabled ? 1 : 0;

    this.db.exec('BEGIN;');
    try {
      this.saveCredential('app_pin', appVerifier);
      if (recoveryVerifier) {
        this.saveCredential('app_recovery', recoveryVerifier);
      }
      this.db
        .prepare(
          `UPDATE security_config SET
             app_lock_enabled = 1,
             vault_uses_separate_pin = CASE WHEN vault_enabled = 1 THEN ? ELSE vault_uses_separate_pin END,
             app_recovery_enabled = ?,
             updated_at = ?
           WHERE id = 'default'`
        )
        .run(vaultUsesSeparate, recoveryVerifier ? 1 : 0, nowIso());
      this.resetRateLimit('app_pin');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.appUnlocked = true;
    this.appSessionToken = generateSessionToken();
    return {
      appToken: this.appSessionToken,
      appRecoveryKey,
      status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
    };
  }

  public async unlockApp(pin: string): Promise<{ appToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) {
      return { appToken: '', status: this.getStatus(null, null) };
    }
    this.assertNotRateLimited('app_pin');
    const cred = this.getCredential('app_pin');
    if (!cred) {
      throw new SecurityError(500, 'MISSING_CREDENTIAL', 'Application credential record is missing.');
    }

    const ok = typeof pin === 'string' && pin.length > 0
      ? await verifyCredentialSecret('app-pin-verifier', pin, cred)
      : false;
    if (!ok) {
      const rl = this.recordFailure('app_pin');
      const msg =
        rl.cooldownRemainingSec > 0
          ? `Incorrect PIN. Try again in ${rl.cooldownRemainingSec}s.`
          : 'Incorrect PIN.';
      throw new SecurityError(401, 'INVALID_CREDENTIALS', msg, {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    this.resetRateLimit('app_pin');
    this.appUnlocked = true;
    this.appSessionToken = generateSessionToken();
    // CRITICAL REQUIREMENT: Unlocking Procurator MUST NEVER automatically unlock Safe Notes!
    this.lockVault();
    return {
      appToken: this.appSessionToken,
      status: this.getStatus(this.appSessionToken, null),
    };
  }

  public lockApp(): SecurityStatus {
    const cfg = this.getConfig();
    // Locking the application ALWAYS locks the Safe Notes vault and zeros its key!
    this.lockVault();
    if (cfg.appLockEnabled) {
      this.appUnlocked = false;
      this.appSessionToken = null;
      this.appLockListeners.forEach((fn) => {
        try {
          fn();
        } catch {
          // ignore listener error
        }
      });
    }
    return this.getStatus(null, null);
  }

  public lockVault(): void {
    zeroBuffer(this.vaultKey);
    this.vaultKey = null;
    this.vaultUnlocked = false;
    this.vaultSessionToken = null;
    this.vaultSessionEpoch += 1;
  }

  public async changeAppPin(params: {
    currentPin: string;
    newPin: string;
    confirmNewPin: string;
    vaultPassphrase?: string;
  }): Promise<{ appToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) {
      throw new SecurityError(400, 'NOT_ENABLED', 'Application PIN is not enabled.');
    }
    this.assertNotRateLimited('app_pin');
    const validation = validatePinFormat(params.newPin);
    if (!validation.valid) {
      throw new SecurityError(400, 'INVALID_PIN', validation.error || 'Invalid new PIN.');
    }
    if (params.newPin !== params.confirmNewPin) {
      throw new SecurityError(400, 'PIN_MISMATCH', 'New PIN confirmation does not match.');
    }

    const cred = this.getCredential('app_pin');
    if (!cred) {
      throw new SecurityError(500, 'MISSING_CREDENTIAL', 'Application credential missing.');
    }
    const ok = await verifyCredentialSecret('app-pin-verifier', params.currentPin, cred);
    if (!ok) {
      const rl = this.recordFailure('app_pin');
      throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Current PIN is incorrect.', {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    const newAppVerifier = await createCredentialVerifier('app-pin-verifier', params.newPin);

    // If Vault shares Application PIN, atomically rewrap existing random VDEK without re-encrypting every note!
    let newVaultEnvelope: WrappedKeyEnvelope | null = null;
    let newVaultVerifier: CredentialVerifierRecord | null = null;
    if (cfg.vaultEnabled && !cfg.vaultUsesSeparatePin) {
      const existingEnv = this.getEnvelope('primary_pin');
      if (!existingEnv) {
        throw new SecurityError(500, 'MISSING_VAULT_ENVELOPE', 'Safe Notes key envelope is missing.');
      }
      if (cfg.vaultHasPassphrase && !params.vaultPassphrase) {
        throw new SecurityError(
          400,
          'PASSPHRASE_REQUIRED',
          'Your Safe Notes vault uses an additional passphrase. Enter your vault passphrase to rewrap the vault key safely.'
        );
      }
      let vdek: Buffer | null = null;
      let verifyUnwrapped: Buffer | null = null;
      try {
        vdek = await unwrapVaultDataKey(existingEnv, params.currentPin, params.vaultPassphrase);
        newVaultEnvelope = await wrapVaultDataKey('primary_pin', vdek, params.newPin, params.vaultPassphrase);
        // Verify new envelope unwraps identically BEFORE committing!
        verifyUnwrapped = await unwrapVaultDataKey(newVaultEnvelope, params.newPin, params.vaultPassphrase);
        if (!crypto.timingSafeEqual(vdek, verifyUnwrapped)) {
          throw new Error('Envelope verification mismatch');
        }
        newVaultVerifier = await createCredentialVerifier(
          'vault-pin-verifier',
          params.newPin,
          params.vaultPassphrase
        );
      } catch (err) {
        if (err instanceof SecurityError) throw err;
        throw new SecurityError(
          401,
          'VAULT_REWRAP_FAILED',
          'Could not verify vault key with the supplied PIN/passphrase. No credentials were changed.'
        );
      } finally {
        zeroBuffer(vdek);
        zeroBuffer(verifyUnwrapped);
      }
    }

    // Commit atomically so a crash can never leave app PIN and vault envelope out of sync!
    this.db.exec('BEGIN;');
    try {
      this.saveCredential('app_pin', newAppVerifier);
      if (newVaultEnvelope && newVaultVerifier) {
        this.saveEnvelope(newVaultEnvelope);
        this.saveCredential('vault_pin', newVaultVerifier);
      }
      this.db.prepare("UPDATE security_config SET updated_at = ? WHERE id = 'default'").run(nowIso());
      this.resetRateLimit('app_pin');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    // Rotate active app session token
    this.appSessionToken = generateSessionToken();
    return {
      appToken: this.appSessionToken,
      status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
    };
  }

  public async disableAppLock(currentPin: string): Promise<{ status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) {
      return { status: this.getStatus(null, this.vaultSessionToken) };
    }
    this.assertNotRateLimited('app_pin');
    const cred = this.getCredential('app_pin');
    if (!cred) {
      throw new SecurityError(500, 'MISSING_CREDENTIAL', 'Application credential missing.');
    }
    const ok = await verifyCredentialSecret('app-pin-verifier', currentPin, cred);
    if (!ok) {
      const rl = this.recordFailure('app_pin');
      throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Current PIN is incorrect.', {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    // CRITICAL REQUIREMENT (§3 & §13): Disabling application lock MUST NOT disable or decrypt Safe Notes!
    // If Safe Notes shared the app PIN, retain its verifier & key envelope as its dedicated vault PIN.
    let preservedVaultVerifier: CredentialVerifierRecord | null = null;
    if (cfg.vaultEnabled && !cfg.vaultUsesSeparatePin && !this.getCredential('vault_pin')) {
      preservedVaultVerifier = await createCredentialVerifier('vault-pin-verifier', currentPin);
    }

    this.db.exec('BEGIN;');
    try {
      this.db.prepare("DELETE FROM security_credentials WHERE id IN ('app_pin', 'app_recovery')").run();
      if (preservedVaultVerifier) {
        this.saveCredential('vault_pin', preservedVaultVerifier);
      }
      this.db
        .prepare(
          `UPDATE security_config SET
             app_lock_enabled = 0,
             app_recovery_enabled = 0,
             vault_uses_separate_pin = CASE WHEN vault_enabled = 1 THEN 1 ELSE 0 END,
             updated_at = ?
           WHERE id = 'default'`
        )
        .run(nowIso());
      this.resetRateLimit('app_pin');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.appUnlocked = true;
    this.appSessionToken = null;
    return { status: this.getStatus(null, this.vaultSessionToken) };
  }

  /**
   * Recover ordinary application access using the separately configured Application Recovery Key.
   * CRITICAL (§14): Resetting ordinary application access MUST NEVER grant access to encrypted Safe Notes!
   */
  public async recoverAppLockWithKey(params: {
    recoveryKey: string;
    newPin?: string;
    confirmNewPin?: string;
    disableLock?: boolean;
  }): Promise<{ appToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled || !cfg.appRecoveryEnabled) {
      throw new SecurityError(400, 'RECOVERY_UNAVAILABLE', 'Application recovery key is not configured.');
    }
    this.assertNotRateLimited('recovery');
    const recCred = this.getCredential('app_recovery');
    if (!recCred) {
      throw new SecurityError(400, 'RECOVERY_UNAVAILABLE', 'Application recovery verifier not found.');
    }

    const normalized = normalizeRecoveryKey(params.recoveryKey || '');
    const ok = normalized.length >= 16
      ? await verifyCredentialSecret('app-recovery-verifier', normalized, recCred)
      : false;
    if (!ok) {
      const rl = this.recordFailure('recovery');
      throw new SecurityError(401, 'INVALID_RECOVERY_KEY', 'Recovery key is incorrect.', {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    this.lockVault(); // Always keep vault strictly locked!

    if (params.disableLock) {
      this.db.exec('BEGIN;');
      try {
        this.db.prepare("DELETE FROM security_credentials WHERE id IN ('app_pin', 'app_recovery')").run();
        this.db
          .prepare(
            `UPDATE security_config SET
               app_lock_enabled = 0,
               app_recovery_enabled = 0,
               vault_uses_separate_pin = CASE WHEN vault_enabled = 1 THEN 1 ELSE 0 END,
               updated_at = ?
             WHERE id = 'default'`
          )
          .run(nowIso());
        this.resetRateLimit('recovery');
        this.resetRateLimit('app_pin');
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
      this.appUnlocked = true;
      this.appSessionToken = null;
      return { appToken: '', status: this.getStatus(null, null) };
    }

    const pinVal = validatePinFormat(params.newPin);
    if (!pinVal.valid || params.newPin !== params.confirmNewPin) {
      throw new SecurityError(400, 'INVALID_PIN', pinVal.error || 'New PIN and confirmation must match (6–12 digits).');
    }

    const newAppVerifier = await createCredentialVerifier('app-pin-verifier', params.newPin!);

    // Notice: Because the old App PIN is forgotten, if Vault previously shared the App PIN,
    // its VDEK remains wrapped under the old PIN + Vault Recovery Key. Mark vault_uses_separate_pin = 1
    // so Safe Notes stays encrypted and untouched rather than broken or bypassed!
    this.db.exec('BEGIN;');
    try {
      this.saveCredential('app_pin', newAppVerifier);
      this.db
        .prepare(
          `UPDATE security_config SET
             vault_uses_separate_pin = CASE WHEN vault_enabled = 1 THEN 1 ELSE vault_uses_separate_pin END,
             updated_at = ?
           WHERE id = 'default'`
        )
        .run(nowIso());
      this.resetRateLimit('recovery');
      this.resetRateLimit('app_pin');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.appUnlocked = true;
    this.appSessionToken = generateSessionToken();
    return {
      appToken: this.appSessionToken,
      status: this.getStatus(this.appSessionToken, null),
    };
  }

  public async rotateAppRecoveryKey(currentPin: string): Promise<{ appRecoveryKey: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.appLockEnabled) {
      throw new SecurityError(400, 'NOT_ENABLED', 'Enable Application PIN first.');
    }
    this.assertNotRateLimited('app_pin');
    const cred = this.getCredential('app_pin');
    if (!cred || !(await verifyCredentialSecret('app-pin-verifier', currentPin, cred))) {
      this.recordFailure('app_pin');
      throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Current PIN is incorrect.');
    }
    const appRecoveryKey = generateRecoveryKey();
    const recVerifier = await createCredentialVerifier(
      'app-recovery-verifier',
      normalizeRecoveryKey(appRecoveryKey)
    );
    this.db.exec('BEGIN;');
    try {
      this.saveCredential('app_recovery', recVerifier);
      this.db.prepare("UPDATE security_config SET app_recovery_enabled = 1, updated_at = ? WHERE id = 'default'").run(nowIso());
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
    return { appRecoveryKey, status: this.getStatus(this.appSessionToken, this.vaultSessionToken) };
  }

  // ===========================================================================
  // 4. SECURITY POLICY SETTINGS UPDATE (PIN-VERIFIED WHEN WEAKENING)
  // ===========================================================================

  public async updatePolicy(
    patch: Partial<{
      lockOnStartup: boolean;
      appInactivityMinutes: AppInactivityOption;
      lockOnSleep: boolean;
      lockOnMinimize: boolean;
      lockShortcut: string;
      vaultInactivityMinutes: VaultInactivityOption;
      vaultLockOnLeave: boolean;
      vaultLockOnSleep: boolean;
    }>,
    currentPin?: string
  ): Promise<SecurityConfig> {
    const cfg = this.getConfig();

    const weakensAppPolicy =
      cfg.appLockEnabled &&
      ((patch.lockOnStartup === false && cfg.lockOnStartup) ||
        (patch.lockOnSleep === false && cfg.lockOnSleep) ||
        (patch.appInactivityMinutes !== undefined &&
          (patch.appInactivityMinutes === -1 ||
            (cfg.appInactivityMinutes >= 0 && patch.appInactivityMinutes > cfg.appInactivityMinutes))));

    const weakensVaultPolicy =
      cfg.vaultEnabled &&
      ((patch.vaultLockOnLeave === false && cfg.vaultLockOnLeave) ||
        (patch.vaultInactivityMinutes !== undefined &&
          (patch.vaultInactivityMinutes === -1 ||
            (cfg.vaultInactivityMinutes > 0 && patch.vaultInactivityMinutes > cfg.vaultInactivityMinutes))));

    if (weakensAppPolicy && cfg.appLockEnabled) {
      const cred = this.getCredential('app_pin');
      if (!currentPin || !cred || !(await verifyCredentialSecret('app-pin-verifier', currentPin, cred))) {
        throw new SecurityError(401, 'PIN_VERIFICATION_REQUIRED', 'Enter your current PIN to weaken lock protection.');
      }
    } else if (weakensVaultPolicy && cfg.vaultEnabled) {
      const cred = this.getCredential('vault_pin') || this.getCredential('app_pin');
      const domain = this.getCredential('vault_pin') ? 'vault-pin-verifier' : 'app-pin-verifier';
      if (!currentPin || !cred || !(await verifyCredentialSecret(domain, currentPin, cred))) {
        throw new SecurityError(401, 'PIN_VERIFICATION_REQUIRED', 'Enter your current PIN to weaken vault timeout policy.');
      }
    }

    const nextAppInact =
      patch.appInactivityMinutes !== undefined && ALLOWED_APP_INACTIVITY.has(patch.appInactivityMinutes)
        ? patch.appInactivityMinutes
        : cfg.appInactivityMinutes;
    const nextVaultInact =
      patch.vaultInactivityMinutes !== undefined && ALLOWED_VAULT_INACTIVITY.has(patch.vaultInactivityMinutes)
        ? patch.vaultInactivityMinutes
        : cfg.vaultInactivityMinutes;
    const nextShortcut =
      typeof patch.lockShortcut === 'string' && patch.lockShortcut.trim().length > 0 && patch.lockShortcut.length <= 32
        ? patch.lockShortcut.trim()
        : cfg.lockShortcut;

    this.db
      .prepare(
        `UPDATE security_config SET
           lock_on_startup = ?,
           app_inactivity_minutes = ?,
           lock_on_sleep = ?,
           lock_on_minimize = ?,
           lock_shortcut = ?,
           vault_inactivity_minutes = ?,
           vault_lock_on_leave = ?,
           vault_lock_on_sleep = 1,
           updated_at = ?
         WHERE id = 'default'`
      )
      .run(
        (patch.lockOnStartup ?? cfg.lockOnStartup) ? 1 : 0,
        nextAppInact,
        (patch.lockOnSleep ?? cfg.lockOnSleep) ? 1 : 0,
        (patch.lockOnMinimize ?? cfg.lockOnMinimize) ? 1 : 0,
        nextShortcut,
        nextVaultInact,
        (patch.vaultLockOnLeave ?? cfg.vaultLockOnLeave) ? 1 : 0,
        nowIso()
      );
    return this.getConfig();
  }

  // ===========================================================================
  // 5. SAFE NOTES VAULT SETUP, UNLOCK, PIN CHANGE & RECOVERY
  // ===========================================================================

  public async setupVault(params: {
    useAppPin?: boolean;
    pin?: string;
    confirmPin?: string;
    optionalPassphrase?: string;
    generateRecoveryKey?: boolean;
  }): Promise<{ vaultToken: string; vaultRecoveryKey?: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (cfg.vaultEnabled) {
      throw new SecurityError(400, 'VAULT_ALREADY_ENABLED', 'Safe Notes vault is already configured.');
    }

    const wantsSharedAppPin = Boolean(params.useAppPin && cfg.appLockEnabled);
    let effectivePin: string;

    if (wantsSharedAppPin) {
      // Must verify the existing Application PIN so we can derive the wrapping key safely
      const appCred = this.getCredential('app_pin');
      if (!params.pin || !appCred || !(await verifyCredentialSecret('app-pin-verifier', params.pin, appCred))) {
        throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Enter your current Application PIN to initialize Safe Notes.');
      }
      effectivePin = params.pin;
    } else {
      const pinVal = validatePinFormat(params.pin);
      if (!pinVal.valid) {
        throw new SecurityError(400, 'INVALID_PIN', pinVal.error || 'Invalid vault PIN.');
      }
      if (params.pin !== params.confirmPin) {
        throw new SecurityError(400, 'PIN_MISMATCH', 'Vault PIN confirmation does not match.');
      }
      effectivePin = params.pin!;
    }

    const passphrase = params.optionalPassphrase?.trim() ? params.optionalPassphrase : undefined;
    const vdek = generateVaultDataKey();
    let vaultRecoveryKey: string | undefined;

    try {
      const primaryEnvelope = await wrapVaultDataKey('primary_pin', vdek, effectivePin, passphrase);
      const vaultVerifier = await createCredentialVerifier('vault-pin-verifier', effectivePin, passphrase);

      let recoveryEnvelope: WrappedKeyEnvelope | undefined;
      let recoveryVerifier: CredentialVerifierRecord | undefined;
      if (params.generateRecoveryKey !== false) {
        vaultRecoveryKey = generateRecoveryKey();
        recoveryEnvelope = await wrapVaultDataKey('recovery_key', vdek, vaultRecoveryKey);
        recoveryVerifier = await createCredentialVerifier(
          'vault-recovery-verifier',
          normalizeRecoveryKey(vaultRecoveryKey)
        );
      }

      this.db.exec('BEGIN;');
      try {
        this.saveEnvelope(primaryEnvelope);
        this.saveCredential('vault_pin', vaultVerifier);
        if (recoveryEnvelope && recoveryVerifier) {
          this.saveEnvelope(recoveryEnvelope);
          this.saveCredential('vault_recovery', recoveryVerifier);
        }
        this.db
          .prepare(
            `UPDATE security_config SET
               vault_enabled = 1,
               vault_uses_separate_pin = ?,
               vault_has_passphrase = ?,
               vault_recovery_enabled = ?,
               updated_at = ?
             WHERE id = 'default'`
          )
          .run(wantsSharedAppPin ? 0 : 1, passphrase ? 1 : 0, recoveryEnvelope ? 1 : 0, nowIso());
        this.resetRateLimit('vault_pin');
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }

      // Open the newly created vault session using a copy of VDEK
      this.lockVault();
      this.vaultKey = Buffer.from(vdek);
      this.vaultUnlocked = true;
      this.vaultSessionToken = generateSessionToken();
      this.vaultSessionEpoch += 1;

      return {
        vaultToken: this.vaultSessionToken,
        vaultRecoveryKey,
        status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
      };
    } finally {
      zeroBuffer(vdek);
    }
  }

  public async unlockVault(pin: string, passphrase?: string): Promise<{ vaultToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled) {
      throw new SecurityError(400, 'VAULT_NOT_ENABLED', 'Safe Notes vault has not been set up yet.');
    }
    this.assertNotRateLimited('vault_pin');

    const verifier = this.getCredential('vault_pin');
    const envelope = this.getEnvelope('primary_pin');
    if (!verifier || !envelope) {
      throw new SecurityError(500, 'VAULT_CORRUPT_METADATA', 'Vault key metadata is missing.');
    }

    const normalizedPass = cfg.vaultHasPassphrase ? passphrase || '' : undefined;
    const ok = typeof pin === 'string' && pin.length > 0
      ? await verifyCredentialSecret('vault-pin-verifier', pin, verifier, normalizedPass)
      : false;
    if (!ok) {
      const rl = this.recordFailure('vault_pin');
      const msg =
        rl.cooldownRemainingSec > 0
          ? `Incorrect vault credentials. Try again in ${rl.cooldownRemainingSec}s.`
          : 'Incorrect vault PIN or passphrase.';
      throw new SecurityError(401, 'INVALID_CREDENTIALS', msg, {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    let vdek: Buffer;
    try {
      vdek = await unwrapVaultDataKey(envelope, pin, normalizedPass);
    } catch {
      const rl = this.recordFailure('vault_pin');
      throw new SecurityError(401, 'DECRYPTION_FAILED', 'Vault key authentication failed.', {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }

    this.resetRateLimit('vault_pin');
    zeroBuffer(this.vaultKey);
    this.vaultKey = vdek;
    this.vaultUnlocked = true;
    this.vaultSessionToken = generateSessionToken();
    this.vaultSessionEpoch += 1;

    return {
      vaultToken: this.vaultSessionToken,
      status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
    };
  }

  public async verifyVaultCredentialsFresh(pin: string, passphrase?: string): Promise<void> {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled) {
      throw new SecurityError(400, 'VAULT_NOT_ENABLED', 'Safe Notes vault is not enabled.');
    }
    this.assertNotRateLimited('vault_pin');
    const verifier = this.getCredential('vault_pin');
    if (!verifier) {
      throw new SecurityError(500, 'MISSING_CREDENTIAL', 'Vault verifier missing.');
    }
    const normalizedPass = cfg.vaultHasPassphrase ? passphrase || '' : undefined;
    const ok = await verifyCredentialSecret('vault-pin-verifier', pin || '', verifier, normalizedPass);
    if (!ok) {
      const rl = this.recordFailure('vault_pin');
      throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Incorrect vault PIN or passphrase.', {
        failedAttempts: rl.failedAttempts,
        cooldownRemainingSec: rl.cooldownRemainingSec,
      });
    }
    this.resetRateLimit('vault_pin');
  }

  public async changeVaultPin(params: {
    currentPin: string;
    currentPassphrase?: string;
    newPin: string;
    confirmNewPin: string;
    newPassphrase?: string;
    separateFromAppPin?: boolean;
  }): Promise<{ vaultToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled) {
      throw new SecurityError(400, 'VAULT_NOT_ENABLED', 'Safe Notes vault is not enabled.');
    }
    this.assertNotRateLimited('vault_pin');
    const val = validatePinFormat(params.newPin);
    if (!val.valid) {
      throw new SecurityError(400, 'INVALID_PIN', val.error || 'Invalid new vault PIN.');
    }
    if (params.newPin !== params.confirmNewPin) {
      throw new SecurityError(400, 'PIN_MISMATCH', 'New vault PIN confirmation does not match.');
    }

    const existingEnv = this.getEnvelope('primary_pin');
    if (!existingEnv) {
      throw new SecurityError(500, 'MISSING_VAULT_ENVELOPE', 'Vault key envelope missing.');
    }
    const oldPass = cfg.vaultHasPassphrase ? params.currentPassphrase || '' : undefined;
    const newPass = params.newPassphrase?.trim() ? params.newPassphrase : undefined;

    let vdek: Buffer | null = null;
    let verifyUnwrap: Buffer | null = null;
    try {
      try {
        vdek = await unwrapVaultDataKey(existingEnv, params.currentPin, oldPass);
      } catch {
        const rl = this.recordFailure('vault_pin');
        throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Current vault PIN/passphrase is incorrect.', {
          failedAttempts: rl.failedAttempts,
          cooldownRemainingSec: rl.cooldownRemainingSec,
        });
      }

      const newEnv = await wrapVaultDataKey('primary_pin', vdek, params.newPin, newPass);
      verifyUnwrap = await unwrapVaultDataKey(newEnv, params.newPin, newPass);
      if (!crypto.timingSafeEqual(vdek, verifyUnwrap)) {
        throw new Error('New envelope verification mismatch');
      }
      const newVerifier = await createCredentialVerifier('vault-pin-verifier', params.newPin, newPass);

      this.db.exec('BEGIN;');
      try {
        this.saveEnvelope(newEnv);
        this.saveCredential('vault_pin', newVerifier);
        this.db
          .prepare(
            `UPDATE security_config SET
               vault_uses_separate_pin = ?,
               vault_has_passphrase = ?,
               updated_at = ?
             WHERE id = 'default'`
          )
          .run(params.separateFromAppPin === false ? 0 : 1, newPass ? 1 : 0, nowIso());
        this.resetRateLimit('vault_pin');
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }

      // Keep vault unlocked with rotated session token
      zeroBuffer(this.vaultKey);
      this.vaultKey = Buffer.from(vdek);
      this.vaultUnlocked = true;
      this.vaultSessionToken = generateSessionToken();
      this.vaultSessionEpoch += 1;
      return {
        vaultToken: this.vaultSessionToken,
        status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
      };
    } finally {
      zeroBuffer(vdek);
      zeroBuffer(verifyUnwrap);
    }
  }

  public async rotateVaultRecoveryKey(
    currentPin: string,
    currentPassphrase?: string
  ): Promise<{ vaultRecoveryKey: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled) {
      throw new SecurityError(400, 'VAULT_NOT_ENABLED', 'Safe Notes vault is not enabled.');
    }
    this.assertNotRateLimited('vault_pin');
    const existingEnv = this.getEnvelope('primary_pin');
    if (!existingEnv) throw new SecurityError(500, 'MISSING_VAULT_ENVELOPE', 'Vault key envelope missing.');

    const oldPass = cfg.vaultHasPassphrase ? currentPassphrase || '' : undefined;
    let vdek: Buffer | null = null;
    try {
      try {
        vdek = await unwrapVaultDataKey(existingEnv, currentPin, oldPass);
      } catch {
        this.recordFailure('vault_pin');
        throw new SecurityError(401, 'INVALID_CREDENTIALS', 'Current vault PIN or passphrase is incorrect.');
      }

      const newRecoveryKey = generateRecoveryKey();
      const recEnv = await wrapVaultDataKey('recovery_key', vdek, newRecoveryKey);
      const recVerifier = await createCredentialVerifier(
        'vault-recovery-verifier',
        normalizeRecoveryKey(newRecoveryKey)
      );

      this.db.exec('BEGIN;');
      try {
        this.saveEnvelope(recEnv);
        this.saveCredential('vault_recovery', recVerifier);
        this.db
          .prepare("UPDATE security_config SET vault_recovery_enabled = 1, updated_at = ? WHERE id = 'default'")
          .run(nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }

      return {
        vaultRecoveryKey: newRecoveryKey,
        status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
      };
    } finally {
      zeroBuffer(vdek);
    }
  }

  /**
   * Unwraps the existing VDEK via the high-entropy Vault Recovery Key and rewraps it under a new PIN
   * (+ optional passphrase), preserving ALL existing encrypted Safe Notes without re-encrypting them!
   */
  public async recoverVaultWithKey(params: {
    recoveryKey: string;
    newPin: string;
    confirmNewPin: string;
    newPassphrase?: string;
  }): Promise<{ vaultToken: string; status: SecurityStatus }> {
    const cfg = this.getConfig();
    if (!cfg.vaultEnabled || !cfg.vaultRecoveryEnabled) {
      throw new SecurityError(400, 'RECOVERY_UNAVAILABLE', 'Vault recovery key is not configured.');
    }
    this.assertNotRateLimited('recovery');

    const val = validatePinFormat(params.newPin);
    if (!val.valid || params.newPin !== params.confirmNewPin) {
      throw new SecurityError(400, 'INVALID_PIN', val.error || 'New PIN and confirmation must match (6–12 digits).');
    }

    const recEnv = this.getEnvelope('recovery_key');
    if (!recEnv) {
      throw new SecurityError(400, 'RECOVERY_UNAVAILABLE', 'Vault recovery envelope not found.');
    }

    let vdek: Buffer | null = null;
    let verifyUnwrap: Buffer | null = null;
    try {
      try {
        vdek = await unwrapVaultDataKey(recEnv, params.recoveryKey || '');
      } catch {
        const rl = this.recordFailure('recovery');
        throw new SecurityError(401, 'INVALID_RECOVERY_KEY', 'Vault recovery key is invalid.', {
          failedAttempts: rl.failedAttempts,
          cooldownRemainingSec: rl.cooldownRemainingSec,
        });
      }

      const newPass = params.newPassphrase?.trim() ? params.newPassphrase : undefined;
      const newPrimaryEnv = await wrapVaultDataKey('primary_pin', vdek, params.newPin, newPass);
      verifyUnwrap = await unwrapVaultDataKey(newPrimaryEnv, params.newPin, newPass);
      if (!crypto.timingSafeEqual(vdek, verifyUnwrap)) {
        throw new Error('Envelope verification mismatch');
      }
      const newVerifier = await createCredentialVerifier('vault-pin-verifier', params.newPin, newPass);

      this.db.exec('BEGIN;');
      try {
        this.saveEnvelope(newPrimaryEnv);
        this.saveCredential('vault_pin', newVerifier);
        this.db
          .prepare(
            `UPDATE security_config SET
               vault_uses_separate_pin = 1,
               vault_has_passphrase = ?,
               updated_at = ?
             WHERE id = 'default'`
          )
          .run(newPass ? 1 : 0, nowIso());
        this.resetRateLimit('recovery');
        this.resetRateLimit('vault_pin');
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }

      zeroBuffer(this.vaultKey);
      this.vaultKey = Buffer.from(vdek);
      this.vaultUnlocked = true;
      this.vaultSessionToken = generateSessionToken();
      this.vaultSessionEpoch += 1;

      return {
        vaultToken: this.vaultSessionToken,
        status: this.getStatus(this.appSessionToken, this.vaultSessionToken),
      };
    } finally {
      zeroBuffer(vdek);
      zeroBuffer(verifyUnwrap);
    }
  }

  /**
   * Explicit destructive vault reset (separate from failed attempts; requires typed confirmation phrase).
   */
  public resetVaultDestructive(confirmationPhrase: string): SecurityStatus {
    if (confirmationPhrase.trim() !== 'DELETE SAFE NOTES VAULT') {
      throw new SecurityError(
        400,
        'CONFIRMATION_REQUIRED',
        'Type "DELETE SAFE NOTES VAULT" exactly to confirm permanent vault erasure.'
      );
    }
    this.lockVault();
    const blobRows = this.db.prepare('SELECT blob_key FROM safe_note_attachments').all() as Array<{ blob_key: string }>;

    this.db.exec('BEGIN;');
    try {
      this.db.exec(`
        DELETE FROM safe_note_attachments;
        DELETE FROM safe_notes;
        DELETE FROM safe_shared_contents;
        DELETE FROM safe_note_folders;
        DELETE FROM vault_key_envelopes;
        DELETE FROM security_credentials WHERE id IN ('vault_pin', 'vault_recovery');
      `);
      this.db
        .prepare(
          `UPDATE security_config SET
             vault_enabled = 0,
             vault_uses_separate_pin = 0,
             vault_has_passphrase = 0,
             vault_recovery_enabled = 0,
             updated_at = ?
           WHERE id = 'default'`
        )
        .run(nowIso());
      this.resetRateLimit('vault_pin');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    for (const r of blobRows) {
      try {
        const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, r.blob_key);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // ignore missing blob
      }
    }

    return this.getStatus(this.appSessionToken, null);
  }

  // ===========================================================================
  // 6. SAFE NOTES ENCRYPTED CRUD, SHARED CHILD NOTES & ATTACHMENTS
  // ===========================================================================

  private requireVaultKey(presentedVaultToken?: string | null): Buffer {
    if (!this.isVaultAuthorized(presentedVaultToken) || !this.vaultKey) {
      throw new SecurityError(423, 'VAULT_LOCKED', 'Safe Notes vault is locked. Verify your PIN to continue.');
    }
    return this.vaultKey;
  }

  public listSafeFolders(vaultToken?: string | null): SafeNoteFolder[] {
    const key = this.requireVaultKey(vaultToken);
    const rows = this.db
      .prepare('SELECT * FROM safe_note_folders WHERE deleted_at IS NULL ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const id = String(r.id);
      const payload = decryptJsonWithKey<SafeFolderDecryptedPayload>(
        key,
        {
          nonceB64: String(r.nonce_b64),
          tagB64: String(r.tag_b64),
          ciphertextB64: String(r.ciphertext_b64),
          formatVersion: Number(r.format_version),
        },
        'safe_folder',
        id
      );
      return {
        id,
        name: payload.name,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      };
    });
  }

  public createSafeFolder(vaultToken: string | null | undefined, name: string): SafeNoteFolder {
    const key = this.requireVaultKey(vaultToken);
    const trimmed = name.trim();
    if (!trimmed) throw new SecurityError(400, 'VALIDATION', 'Folder name is required.');
    const id = newId();
    const ts = nowIso();
    const enc = encryptJsonWithKey(key, { name: trimmed }, 'safe_folder', id);
    this.db
      .prepare(
        `INSERT INTO safe_note_folders (id, format_version, key_id, nonce_b64, tag_b64, ciphertext_b64, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(id, enc.formatVersion, enc.keyId, enc.nonceB64, enc.tagB64, enc.ciphertextB64, ts, ts);
    return { id, name: trimmed, createdAt: ts, updatedAt: ts, deletedAt: null };
  }

  public deleteSafeFolder(vaultToken: string | null | undefined, folderId: string): void {
    this.requireVaultKey(vaultToken);
    const ts = nowIso();
    this.db.prepare('UPDATE safe_notes SET folder_id = NULL WHERE folder_id = ?').run(folderId);
    this.db.prepare('UPDATE safe_note_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, folderId);
  }

  private hydrateSafeNoteRow(key: Buffer, row: Record<string, unknown>): SafeNoteRecord {
    const id = String(row.id);
    const payload = decryptJsonWithKey<SafeNoteDecryptedPayload>(
      key,
      {
        nonceB64: String(row.nonce_b64),
        tagB64: String(row.tag_b64),
        ciphertextB64: String(row.ciphertext_b64),
        formatVersion: Number(row.format_version),
      },
      'safe_note',
      id
    );

    const doc = normalizeNoteDocument(payload.document);

    // Resolve shared child content authority inside the vault
    const sharedContentId = row.shared_content_id ? String(row.shared_content_id) : null;
    if (sharedContentId) {
      const sh = this.db
        .prepare('SELECT * FROM safe_shared_contents WHERE id = ?')
        .get(sharedContentId) as Record<string, unknown> | undefined;
      if (sh) {
        const shDec = decryptJsonWithKey<SafeSharedDecryptedPayload>(
          key,
          {
            nonceB64: String(sh.nonce_b64),
            tagB64: String(sh.tag_b64),
            ciphertextB64: String(sh.ciphertext_b64),
            formatVersion: Number(sh.format_version),
          },
          'safe_shared_content',
          sharedContentId
        );
        doc.flowHtml = shDec.htmlContent;
      }
    }

    doc.objects = doc.objects.map((obj) => {
      if (obj.sharedContentId) {
        const sh = this.db
          .prepare('SELECT * FROM safe_shared_contents WHERE id = ?')
          .get(obj.sharedContentId) as Record<string, unknown> | undefined;
        if (sh) {
          const shDec = decryptJsonWithKey<SafeSharedDecryptedPayload>(
            key,
            {
              nonceB64: String(sh.nonce_b64),
              tagB64: String(sh.tag_b64),
              ciphertextB64: String(sh.ciphertext_b64),
              formatVersion: Number(sh.format_version),
            },
            'safe_shared_content',
            obj.sharedContentId
          );
          return { ...obj, htmlContent: shDec.htmlContent };
        }
      }
      return obj;
    });

    const attRows = this.db
      .prepare('SELECT * FROM safe_note_attachments WHERE safe_note_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
      .all(id) as Array<Record<string, unknown>>;
    const attachments: SafeNoteAttachment[] = attRows.map((a) => {
      const attId = String(a.id);
      const meta = decryptJsonWithKey<SafeAttachmentMetaPayload>(
        key,
        {
          nonceB64: String(a.meta_nonce_b64),
          tagB64: String(a.meta_tag_b64),
          ciphertextB64: String(a.meta_ciphertext_b64),
          formatVersion: Number(a.format_version),
        },
        'safe_attachment_meta',
        attId
      );
      return {
        id: attId,
        safeNoteId: id,
        originalName: meta.originalName,
        mimeType: meta.mimeType,
        sizeBytes: Number(a.size_bytes),
        sha256: meta.sha256,
        createdAt: String(a.created_at),
        deletedAt: a.deleted_at ? String(a.deleted_at) : null,
      };
    });

    return {
      id,
      folderId: row.folder_id ? String(row.folder_id) : null,
      title: payload.title,
      pinned: Boolean(payload.pinned),
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      parentNoteId: row.parent_note_id ? String(row.parent_note_id) : null,
      parentBoxId: row.parent_box_id ? String(row.parent_box_id) : null,
      sharedContentId,
      document: doc,
      plainTextExcerpt: payload.plainTextExcerpt || '',
      attachments,
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    };
  }

  public listSafeNotes(
    vaultToken: string | null | undefined,
    opts?: { trashOnly?: boolean; search?: string }
  ): SafeNoteRecord[] {
    const key = this.requireVaultKey(vaultToken);
    const sql = opts?.trashOnly
      ? 'SELECT * FROM safe_notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
      : 'SELECT * FROM safe_notes WHERE deleted_at IS NULL ORDER BY updated_at DESC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    const notes = rows.map((r) => this.hydrateSafeNoteRow(key, r));

    // Sort pinned first when viewing active safe notes
    if (!opts?.trashOnly) {
      notes.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    }

    const q = opts?.search?.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => {
      const regionText = (n.document.writingRegions || [])
        .map((r) => stripHtmlToPlainText(r.htmlContent || ''))
        .join(' ');
      const boxText = n.document.objects
        .map((o) => `${o.title || ''} ${stripHtmlToPlainText(o.htmlContent || '')}`)
        .join(' ');
      const haystack = `${n.title} ${n.plainTextExcerpt} ${n.tags.join(' ')} ${regionText} ${boxText}`.toLowerCase();
      return haystack.includes(q);
    });
  }

  public getSafeNote(vaultToken: string | null | undefined, noteId: string): SafeNoteRecord {
    const key = this.requireVaultKey(vaultToken);
    const row = this.db.prepare('SELECT * FROM safe_notes WHERE id = ?').get(noteId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Safe note not found.');
    return this.hydrateSafeNoteRow(key, row);
  }

  public createSafeNote(
    vaultToken: string | null | undefined,
    input: {
      title?: string;
      folderId?: string | null;
      pinned?: boolean;
      tags?: string[];
      document?: NoteDocumentPayload;
    }
  ): SafeNoteRecord {
    const key = this.requireVaultKey(vaultToken);
    const id = newId();
    const ts = nowIso();
    const doc = normalizeNoteDocument(
      input.document || {
        schemaVersion: 2,
        flowHtml: '',
        writingRegions: [],
        objects: [],
        canvasWidth: 1120,
        canvasHeight: 760,
      }
    );
    const payload: SafeNoteDecryptedPayload = {
      title: String(input.title || 'Untitled Safe Note').trim() || 'Untitled Safe Note',
      pinned: Boolean(input.pinned),
      tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      document: doc,
      plainTextExcerpt: extractNotePlainText(doc).slice(0, 240),
    };
    const enc = encryptJsonWithKey(key, payload, 'safe_note', id);
    this.db
      .prepare(
        `INSERT INTO safe_notes (
           id, folder_id, parent_note_id, parent_box_id, shared_content_id,
           format_version, key_id, nonce_b64, tag_b64, ciphertext_b64,
           revision, created_at, updated_at, deleted_at
         ) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
      )
      .run(
        id,
        input.folderId ?? null,
        enc.formatVersion,
        enc.keyId,
        enc.nonceB64,
        enc.tagB64,
        enc.ciphertextB64,
        ts,
        ts
      );
    return this.getSafeNote(vaultToken, id);
  }

  public updateSafeNote(
    vaultToken: string | null | undefined,
    noteId: string,
    patch: {
      title?: string;
      folderId?: string | null;
      pinned?: boolean;
      tags?: string[];
      document?: NoteDocumentPayload;
      editedBoxIds?: string[];
      expectedRevision?: number;
    }
  ): SafeNoteRecord {
    const key = this.requireVaultKey(vaultToken);
    const existing = this.getSafeNote(vaultToken, noteId);
    if (patch.expectedRevision !== undefined && Number(patch.expectedRevision) !== existing.revision) {
      throw new SecurityError(409, 'CONFLICT', 'Safe note was updated elsewhere. Refresh to merge safely.');
    }

    const ts = nowIso();
    const nextDoc = normalizeNoteDocument(patch.document ?? existing.document);
    const editedSet = new Set(Array.isArray(patch.editedBoxIds) ? patch.editedBoxIds : []);

    this.db.exec('BEGIN;');
    try {
      // Sync shared content if this safe note IS a promoted child note
      if (existing.sharedContentId && patch.document) {
        const shEnc = encryptJsonWithKey(
          key,
          { htmlContent: nextDoc.flowHtml || '' },
          'safe_shared_content',
          existing.sharedContentId
        );
        this.db
          .prepare(
            `UPDATE safe_shared_contents SET
               format_version = ?, key_id = ?, nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?,
               revision = revision + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(
            shEnc.formatVersion,
            shEnc.keyId,
            shEnc.nonceB64,
            shEnc.tagB64,
            shEnc.ciphertextB64,
            ts,
            existing.sharedContentId
          );
      }

      // Sync shared content for any explicitly edited promoted boxes on parent safe note
      if (patch.document) {
        for (const obj of nextDoc.objects) {
          if (obj.sharedContentId && editedSet.has(obj.id)) {
            const shEnc = encryptJsonWithKey(
              key,
              { htmlContent: obj.htmlContent || '' },
              'safe_shared_content',
              obj.sharedContentId
            );
            this.db
              .prepare(
                `UPDATE safe_shared_contents SET
                   format_version = ?, key_id = ?, nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?,
                   revision = revision + 1, updated_at = ?
                 WHERE id = ?`
              )
              .run(
                shEnc.formatVersion,
                shEnc.keyId,
                shEnc.nonceB64,
                shEnc.tagB64,
                shEnc.ciphertextB64,
                ts,
                obj.sharedContentId
              );
          }
        }
      }

      const nextPayload: SafeNoteDecryptedPayload = {
        title: patch.title !== undefined ? String(patch.title).trim() || 'Untitled Safe Note' : existing.title,
        pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned,
        tags: patch.tags !== undefined ? patch.tags : existing.tags,
        document: nextDoc,
        plainTextExcerpt: extractNotePlainText(nextDoc).slice(0, 240),
      };
      const enc = encryptJsonWithKey(key, nextPayload, 'safe_note', noteId);
      const nextFolderId = patch.folderId !== undefined ? patch.folderId : existing.folderId;

      this.db
        .prepare(
          `UPDATE safe_notes SET
             folder_id = ?, format_version = ?, key_id = ?, nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?,
             revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextFolderId,
          enc.formatVersion,
          enc.keyId,
          enc.nonceB64,
          enc.tagB64,
          enc.ciphertextB64,
          ts,
          noteId
        );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getSafeNote(vaultToken, noteId);
  }

  public promoteSafeBoxToChild(
    vaultToken: string | null | undefined,
    parentNoteId: string,
    boxId: string
  ): { alreadyExisted: boolean; childNote: SafeNoteRecord; parentNote: SafeNoteRecord } {
    const key = this.requireVaultKey(vaultToken);
    const parent = this.getSafeNote(vaultToken, parentNoteId);
    const box = parent.document.objects.find((o) => o.id === boxId);
    if (!box) throw new SecurityError(404, 'NOT_FOUND', 'Box not found in safe note.');

    // Idempotent check
    if (box.childNoteId) {
      const existingRow = this.db
        .prepare('SELECT id FROM safe_notes WHERE id = ? AND deleted_at IS NULL')
        .get(box.childNoteId) as { id: string } | undefined;
      if (existingRow) {
        return {
          alreadyExisted: true,
          childNote: this.getSafeNote(vaultToken, existingRow.id),
          parentNote: parent,
        };
      }
    }

    const sharedId = box.sharedContentId || newId();
    const childId = newId();
    const ts = nowIso();
    const html = box.htmlContent || '';

    this.db.exec('BEGIN;');
    try {
      const shEnc = encryptJsonWithKey(key, { htmlContent: html }, 'safe_shared_content', sharedId);
      this.db
        .prepare(
          `INSERT INTO safe_shared_contents (id, format_version, key_id, nonce_b64, tag_b64, ciphertext_b64, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             nonce_b64 = excluded.nonce_b64, tag_b64 = excluded.tag_b64, ciphertext_b64 = excluded.ciphertext_b64,
             revision = revision + 1, updated_at = excluded.updated_at`
        )
        .run(sharedId, shEnc.formatVersion, shEnc.keyId, shEnc.nonceB64, shEnc.tagB64, shEnc.ciphertextB64, ts, ts);

      const childDoc: NoteDocumentPayload = {
        schemaVersion: 2,
        flowHtml: html,
        objects: [],
        canvasWidth: 1120,
        canvasHeight: 760,
      };
      const childPayload: SafeNoteDecryptedPayload = {
        title: box.title || `${parent.title} — Sub-note`,
        pinned: false,
        tags: [...parent.tags],
        document: childDoc,
        plainTextExcerpt: stripHtmlToPlainText(html).slice(0, 240),
      };
      const childEnc = encryptJsonWithKey(key, childPayload, 'safe_note', childId);
      this.db
        .prepare(
          `INSERT INTO safe_notes (
             id, folder_id, parent_note_id, parent_box_id, shared_content_id,
             format_version, key_id, nonce_b64, tag_b64, ciphertext_b64,
             revision, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
        )
        .run(
          childId,
          parent.folderId,
          parentNoteId,
          boxId,
          sharedId,
          childEnc.formatVersion,
          childEnc.keyId,
          childEnc.nonceB64,
          childEnc.tagB64,
          childEnc.ciphertextB64,
          ts,
          ts
        );

      const updatedObjects = parent.document.objects.map((o) =>
        o.id === boxId ? { ...o, childNoteId: childId, sharedContentId: sharedId } : o
      );
      const updatedParentPayload: SafeNoteDecryptedPayload = {
        title: parent.title,
        pinned: parent.pinned,
        tags: parent.tags,
        document: { ...parent.document, objects: updatedObjects },
        plainTextExcerpt: parent.plainTextExcerpt,
      };
      const parentEnc = encryptJsonWithKey(key, updatedParentPayload, 'safe_note', parentNoteId);
      this.db
        .prepare(
          `UPDATE safe_notes SET
             format_version = ?, key_id = ?, nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?,
             revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(
          parentEnc.formatVersion,
          parentEnc.keyId,
          parentEnc.nonceB64,
          parentEnc.tagB64,
          parentEnc.ciphertextB64,
          ts,
          parentNoteId
        );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return {
      alreadyExisted: false,
      childNote: this.getSafeNote(vaultToken, childId),
      parentNote: this.getSafeNote(vaultToken, parentNoteId),
    };
  }

  public detachSafeChildNote(vaultToken: string | null | undefined, childId: string): SafeNoteRecord {
    const key = this.requireVaultKey(vaultToken);
    const child = this.getSafeNote(vaultToken, childId);
    const ts = nowIso();
    this.db.exec('BEGIN;');
    try {
      if (child.parentNoteId) {
        const parentRow = this.db
          .prepare('SELECT * FROM safe_notes WHERE id = ?')
          .get(child.parentNoteId) as Record<string, unknown> | undefined;
        if (parentRow) {
          const parent = this.hydrateSafeNoteRow(key, parentRow);
          const updatedObjs = parent.document.objects.map((o) =>
            o.childNoteId === childId
              ? { ...o, childNoteId: null, sharedContentId: null, htmlContent: child.document.flowHtml }
              : o
          );
          const pEnc = encryptJsonWithKey(
            key,
            {
              title: parent.title,
              pinned: parent.pinned,
              tags: parent.tags,
              document: { ...parent.document, objects: updatedObjs },
              plainTextExcerpt: parent.plainTextExcerpt,
            },
            'safe_note',
            parent.id
          );
          this.db
            .prepare(
              `UPDATE safe_notes SET nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?, revision = revision + 1, updated_at = ? WHERE id = ?`
            )
            .run(pEnc.nonceB64, pEnc.tagB64, pEnc.ciphertextB64, ts, parent.id);
        }
      }
      const cEnc = encryptJsonWithKey(
        key,
        {
          title: child.title,
          pinned: child.pinned,
          tags: child.tags,
          document: child.document,
          plainTextExcerpt: child.plainTextExcerpt,
        },
        'safe_note',
        childId
      );
      this.db
        .prepare(
          `UPDATE safe_notes SET
             parent_note_id = NULL, parent_box_id = NULL, shared_content_id = NULL,
             nonce_b64 = ?, tag_b64 = ?, ciphertext_b64 = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(cEnc.nonceB64, cEnc.tagB64, cEnc.ciphertextB64, ts, childId);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
    return this.getSafeNote(vaultToken, childId);
  }

  public softDeleteSafeNote(vaultToken: string | null | undefined, noteId: string, force = false): void {
    this.requireVaultKey(vaultToken);
    const row = this.db
      .prepare('SELECT id, parent_note_id, shared_content_id FROM safe_notes WHERE id = ? AND deleted_at IS NULL')
      .get(noteId) as { id: string; parent_note_id: string | null; shared_content_id: string | null } | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Safe note not found.');

    if ((row.parent_note_id || row.shared_content_id) && !force) {
      throw new SecurityError(
        409,
        'LINKED_CHILD_NOTE',
        'This safe note is linked to a parent safe note box. Detach it first or confirm forced deletion.'
      );
    }

    const ts = nowIso();
    this.db.prepare('UPDATE safe_notes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, noteId);
  }

  public restoreSafeNote(vaultToken: string | null | undefined, noteId: string): SafeNoteRecord {
    this.requireVaultKey(vaultToken);
    this.db.prepare('UPDATE safe_notes SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), noteId);
    return this.getSafeNote(vaultToken, noteId);
  }

  public async permanentlyDeleteSafeNote(
    vaultToken: string | null | undefined,
    noteId: string,
    currentPin: string,
    passphrase?: string
  ): Promise<void> {
    this.requireVaultKey(vaultToken);
    if (!currentPin || !String(currentPin).trim()) {
      throw new SecurityError(401, 'PIN_REQUIRED', 'Fresh Vault PIN verification is required to permanently delete a Safe Note.');
    }
    await this.verifyVaultCredentialsFresh(currentPin, passphrase);
    const row = this.db
      .prepare('SELECT id, shared_content_id FROM safe_notes WHERE id = ?')
      .get(noteId) as { id: string; shared_content_id: string | null } | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Safe note not found.');

    // Never destroy shared_content still referenced by another safe note!
    const attRows = this.db
      .prepare('SELECT blob_key FROM safe_note_attachments WHERE safe_note_id = ?')
      .all(noteId) as Array<{ blob_key: string }>;

    this.db.exec('BEGIN;');
    try {
      this.db.prepare('DELETE FROM safe_note_attachments WHERE safe_note_id = ?').run(noteId);
      this.db.prepare('DELETE FROM safe_notes WHERE id = ?').run(noteId);
      if (row.shared_content_id) {
        const refCount = (
          this.db
            .prepare('SELECT COUNT(*) as c FROM safe_notes WHERE shared_content_id = ?')
            .get(row.shared_content_id) as { c: number }
        ).c;
        if (refCount === 0) {
          this.db.prepare('DELETE FROM safe_shared_contents WHERE id = ?').run(row.shared_content_id);
        }
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    for (const a of attRows) {
      try {
        const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, a.blob_key);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // ignore missing
      }
    }
  }

  // --- ENCRYPTED ATTACHMENTS ---

  public uploadSafeAttachment(
    vaultToken: string | null | undefined,
    safeNoteId: string,
    file: { originalName: string; mimeType: string; bytes: Buffer }
  ): SafeNoteAttachment {
    const key = this.requireVaultKey(vaultToken);
    // Verify note exists
    this.getSafeNote(vaultToken, safeNoteId);

    const attId = newId();
    const blobKey = `${attId}.enc`;
    const ts = nowIso();
    const sha256 = crypto.createHash('sha256').update(file.bytes).digest('hex');

    const metaEnc = encryptJsonWithKey(
      key,
      {
        originalName: file.originalName.slice(0, 240),
        mimeType: file.mimeType || 'application/octet-stream',
        sha256,
      } satisfies SafeAttachmentMetaPayload,
      'safe_attachment_meta',
      attId
    );
    const blobEnc = encryptBytesWithKey(key, file.bytes, 'safe_attachment_blob', attId);
    const destPath = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, blobKey);
    fs.writeFileSync(destPath, Buffer.from(blobEnc.ciphertextB64, 'base64'));

    this.db
      .prepare(
        `INSERT INTO safe_note_attachments (
           id, safe_note_id, blob_key, size_bytes, format_version, key_id,
           meta_nonce_b64, meta_tag_b64, meta_ciphertext_b64,
           blob_nonce_b64, blob_tag_b64, created_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        attId,
        safeNoteId,
        blobKey,
        file.bytes.length,
        blobEnc.formatVersion,
        blobEnc.keyId,
        metaEnc.nonceB64,
        metaEnc.tagB64,
        metaEnc.ciphertextB64,
        blobEnc.nonceB64,
        blobEnc.tagB64,
        ts
      );

    return {
      id: attId,
      safeNoteId,
      originalName: file.originalName.slice(0, 240),
      mimeType: file.mimeType || 'application/octet-stream',
      sizeBytes: file.bytes.length,
      sha256,
      createdAt: ts,
      deletedAt: null,
    };
  }

  public readSafeAttachmentDecrypted(
    vaultToken: string | null | undefined,
    attId: string
  ): { bytes: Buffer; meta: SafeAttachmentMetaPayload } {
    const key = this.requireVaultKey(vaultToken);
    const row = this.db
      .prepare('SELECT * FROM safe_note_attachments WHERE id = ? AND deleted_at IS NULL')
      .get(attId) as Record<string, unknown> | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Safe attachment not found.');

    const meta = decryptJsonWithKey<SafeAttachmentMetaPayload>(
      key,
      {
        nonceB64: String(row.meta_nonce_b64),
        tagB64: String(row.meta_tag_b64),
        ciphertextB64: String(row.meta_ciphertext_b64),
        formatVersion: Number(row.format_version),
      },
      'safe_attachment_meta',
      attId
    );
    const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, String(row.blob_key));
    if (!fs.existsSync(full)) {
      throw new SecurityError(404, 'STORAGE_UNAVAILABLE', 'Encrypted attachment file is missing on disk.');
    }
    const cipherBytes = fs.readFileSync(full);
    const plainBytes = decryptBytesWithKey(
      key,
      {
        nonceB64: String(row.blob_nonce_b64),
        tagB64: String(row.blob_tag_b64),
        ciphertextB64: cipherBytes.toString('base64'),
        formatVersion: Number(row.format_version),
      },
      'safe_attachment_blob',
      attId
    );
    return { bytes: plainBytes, meta };
  }

  public deleteSafeAttachment(vaultToken: string | null | undefined, attId: string): void {
    this.requireVaultKey(vaultToken);
    const row = this.db
      .prepare('SELECT blob_key FROM safe_note_attachments WHERE id = ?')
      .get(attId) as { blob_key: string } | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Attachment not found.');
    this.db.prepare('DELETE FROM safe_note_attachments WHERE id = ?').run(attId);
    try {
      const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, row.blob_key);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } catch {
      // ignore
    }
  }

  // ===========================================================================
  // 7. TRANSACTIONAL MOVE: GENERAL NOTES <-> SAFE NOTES
  // ===========================================================================

  public analyzeMoveToSafe(noteId: string): MoveToSafeAnalysis {
    const row = this.db
      .prepare(
        `SELECT n.*, c.document_json
         FROM notes n
         JOIN shared_note_contents c ON n.shared_content_id = c.id
         WHERE n.id = ? AND n.deleted_at IS NULL`
      )
      .get(noteId) as Record<string, unknown> | undefined;
    if (!row) throw new SecurityError(404, 'NOT_FOUND', 'Ordinary note not found.');

    const doc = JSON.parse(String(row.document_json || '{}')) as NoteDocumentPayload;
    const objects = Array.isArray(doc.objects) ? doc.objects : [];

    const parentNoteId = row.parent_note_id ? String(row.parent_note_id) : null;
    let parentTitle: string | null = null;
    if (parentNoteId) {
      const p = this.db.prepare('SELECT title FROM notes WHERE id = ?').get(parentNoteId) as { title: string } | undefined;
      parentTitle = p?.title || null;
    }

    const linkedChildNotes: Array<{ id: string; title: string; boxId: string }> = [];
    for (const obj of objects) {
      if (obj.childNoteId) {
        const c = this.db
          .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
          .get(obj.childNoteId) as { id: string; title: string } | undefined;
        if (c) linkedChildNotes.push({ id: c.id, title: c.title, boxId: obj.id });
      }
    }

    const outboundLinkedNotes: Array<{ id: string; title: string }> = [];
    for (const obj of objects) {
      if (obj.kind === 'note_link' && obj.targetNoteId) {
        const t = this.db
          .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
          .get(obj.targetNoteId) as { id: string; title: string } | undefined;
        if (t) outboundLinkedNotes.push({ id: t.id, title: t.title });
      }
    }

    // Find ordinary notes that reference this note via note_link
    const allOrdinary = this.db
      .prepare(
        `SELECT n.id, n.title, c.document_json
         FROM notes n
         JOIN shared_note_contents c ON n.shared_content_id = c.id
         WHERE n.deleted_at IS NULL AND n.id != ?`
      )
      .all(noteId) as Array<{ id: string; title: string; document_json: string }>;
    const inboundLinkedNotes: Array<{ id: string; title: string }> = [];
    for (const other of allOrdinary) {
      if (other.document_json && other.document_json.includes(noteId)) {
        inboundLinkedNotes.push({ id: other.id, title: other.title });
      }
    }

    let existingBackupsCount = 0;
    if (fs.existsSync(this.store.paths.backupsDir)) {
      existingBackupsCount = fs
        .readdirSync(this.store.paths.backupsDir)
        .filter((f) => f.endsWith('.procurator')).length;
    }

    const warnings: string[] = [
      'Moving a previously unencrypted note encrypts it going forward, but cannot retroactively encrypt prior backups, exports, or OS filesystem/SQLite snapshots.',
    ];
    if (existingBackupsCount > 0) {
      warnings.push(
        `${existingBackupsCount} existing local backup archive(s) in your backups folder may still contain the older unencrypted copy.`
      );
    }
    if (parentNoteId) {
      warnings.push(
        `This note is a synced child of "${parentTitle || 'another ordinary note'}". Moving it will detach its shared link from the ordinary parent so the ordinary parent cannot read protected content.`
      );
    }
    if (linkedChildNotes.length > 0) {
      warnings.push(
        `${linkedChildNotes.length} linked synced child note(s) will move together into Safe Notes under the "Move full closure" option so no ordinary copy remains synced.`
      );
    }
    if (inboundLinkedNotes.length > 0) {
      warnings.push(
        `${inboundLinkedNotes.length} ordinary note(s) link to this note; their links will be scrubbed to a non-revealing "[Protected Safe Note]" reference.`
      );
    }

    return {
      noteId,
      title: String(row.title || 'Untitled'),
      isChildNote: Boolean(parentNoteId),
      parentNoteId,
      parentTitle,
      linkedChildNotes,
      inboundLinkedNotes,
      outboundLinkedNotes,
      existingBackupsCount,
      warnings,
    };
  }

  public moveGeneralNoteToSafe(
    vaultToken: string | null | undefined,
    noteId: string,
    strategy: 'move_closure' | 'detach_copy' = 'move_closure',
    targetSafeFolderId: string | null = null
  ): { movedSafeNote: SafeNoteRecord; movedCount: number; scrubbedReferences: number } {
    const key = this.requireVaultKey(vaultToken);
    const analysis = this.analyzeMoveToSafe(noteId);

    const loadOrdinaryFull = (id: string) => {
      const r = this.db
        .prepare(
          `SELECT n.*, c.document_json
           FROM notes n
           JOIN shared_note_contents c ON n.shared_content_id = c.id
           WHERE n.id = ? AND n.deleted_at IS NULL`
        )
        .get(id) as Record<string, unknown> | undefined;
      if (!r) return null;
      const doc = JSON.parse(String(r.document_json || '{}')) as NoteDocumentPayload;
      doc.objects = (doc.objects || []).map((obj) => {
        if (obj.sharedContentId) {
          const sh = this.db
            .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
            .get(obj.sharedContentId) as { document_json: string } | undefined;
          if (sh) {
            const shDoc = JSON.parse(sh.document_json || '{}') as NoteDocumentPayload;
            return { ...obj, htmlContent: shDoc.flowHtml || obj.htmlContent || '' };
          }
        }
        return obj;
      });
      return {
        id: String(r.id),
        title: String(r.title || 'Untitled'),
        pinned: Boolean(r.pinned),
        parentNoteId: r.parent_note_id ? String(r.parent_note_id) : null,
        sharedContentId: r.shared_content_id ? String(r.shared_content_id) : null,
        document: doc,
      };
    };

    const rootNote = loadOrdinaryFull(noteId);
    if (!rootNote) throw new SecurityError(404, 'NOT_FOUND', 'Ordinary note not found.');

    const ts = nowIso();
    const safeRootId = newId();
    const movedOrdinaryIds: string[] = [];
    const oldSharedIdsToCheck: string[] = [];
    let scrubbedReferences = 0;

    this.db.exec('BEGIN;');
    try {
      const childIdMap = new Map<string, { safeChildId: string; safeSharedId: string }>();

      // Pre-allocate safe child IDs so root note can be inserted first (satisfying parent_note_id FK)
      if (strategy === 'move_closure' && analysis.linkedChildNotes.length > 0) {
        for (const chInfo of analysis.linkedChildNotes) {
          childIdMap.set(chInfo.id, { safeChildId: newId(), safeSharedId: newId() });
        }
      }

      // Rewrite root note objects: rebind moved children, detach unmoved links cleanly
      const rewrittenObjects: NoteCanvasObject[] = rootNote.document.objects.map((o) => {
        if (o.childNoteId && childIdMap.has(o.childNoteId)) {
          const mapped = childIdMap.get(o.childNoteId)!;
          return { ...o, childNoteId: mapped.safeChildId, sharedContentId: mapped.safeSharedId };
        }
        if (o.childNoteId || o.sharedContentId) {
          return { ...o, childNoteId: null, sharedContentId: null };
        }
        return o;
      });

      const normalizedRootDoc = normalizeNoteDocument({ ...rootNote.document, objects: rewrittenObjects });
      const rootPayload: SafeNoteDecryptedPayload = {
        title: rootNote.title,
        pinned: rootNote.pinned,
        tags: [],
        document: normalizedRootDoc,
        plainTextExcerpt: extractNotePlainText(normalizedRootDoc).slice(0, 240),
      };
      const rootEnc = encryptJsonWithKey(key, rootPayload, 'safe_note', safeRootId);
      this.db
        .prepare(
          `INSERT INTO safe_notes (
             id, folder_id, parent_note_id, parent_box_id, shared_content_id,
             format_version, key_id, nonce_b64, tag_b64, ciphertext_b64,
             revision, created_at, updated_at, deleted_at
           ) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
        )
        .run(
          safeRootId,
          targetSafeFolderId,
          rootEnc.formatVersion,
          rootEnc.keyId,
          rootEnc.nonceB64,
          rootEnc.tagB64,
          rootEnc.ciphertextB64,
          ts,
          ts
        );

      // Verify decryption of encrypted root BEFORE retiring ordinary record!
      const verifyRoot = decryptJsonWithKey<SafeNoteDecryptedPayload>(key, rootEnc, 'safe_note', safeRootId);
      if (verifyRoot.title !== rootNote.title) throw new Error('Encrypted payload verification failed');

      // Now encrypt & insert each linked child note + shared content referencing safeRootId
      if (strategy === 'move_closure' && analysis.linkedChildNotes.length > 0) {
        for (const chInfo of analysis.linkedChildNotes) {
          const ch = loadOrdinaryFull(chInfo.id);
          const mapped = childIdMap.get(chInfo.id);
          if (!ch || !mapped) continue;
          const { safeChildId, safeSharedId } = mapped;
          const html = ch.document.flowHtml || '';

          const shEnc = encryptJsonWithKey(key, { htmlContent: html }, 'safe_shared_content', safeSharedId);
          this.db
            .prepare(
              `INSERT INTO safe_shared_contents (id, format_version, key_id, nonce_b64, tag_b64, ciphertext_b64, revision, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
            )
            .run(safeSharedId, shEnc.formatVersion, shEnc.keyId, shEnc.nonceB64, shEnc.tagB64, shEnc.ciphertextB64, ts, ts);

          const chPayload: SafeNoteDecryptedPayload = {
            title: ch.title,
            pinned: ch.pinned,
            tags: [],
            document: ch.document,
            plainTextExcerpt: stripHtmlToPlainText(html).slice(0, 240),
          };
          const chEnc = encryptJsonWithKey(key, chPayload, 'safe_note', safeChildId);
          this.db
            .prepare(
              `INSERT INTO safe_notes (
                 id, folder_id, parent_note_id, parent_box_id, shared_content_id,
                 format_version, key_id, nonce_b64, tag_b64, ciphertext_b64,
                 revision, created_at, updated_at, deleted_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
            )
            .run(
              safeChildId,
              targetSafeFolderId,
              safeRootId,
              chInfo.boxId,
              safeSharedId,
              chEnc.formatVersion,
              chEnc.keyId,
              chEnc.nonceB64,
              chEnc.tagB64,
              chEnc.ciphertextB64,
              ts,
              ts
            );

          // Validate round-trip decryption BEFORE retiring ordinary child
          const verifyCh = decryptJsonWithKey<SafeNoteDecryptedPayload>(key, chEnc, 'safe_note', safeChildId);
          if (verifyCh.title !== ch.title) throw new Error('Child verification failed');

          movedOrdinaryIds.push(ch.id);
          if (ch.sharedContentId) oldSharedIdsToCheck.push(ch.sharedContentId);
        }
      }

      if (strategy === 'move_closure') {
        movedOrdinaryIds.push(rootNote.id);
        if (rootNote.sharedContentId) oldSharedIdsToCheck.push(rootNote.sharedContentId);

        // If moving a child note whose parent remains ordinary, detach parent box so it cannot read protected child!
        if (rootNote.parentNoteId) {
          const pRow = this.db
            .prepare(
              `SELECT n.id, n.shared_content_id, c.document_json
               FROM notes n
               JOIN shared_note_contents c ON n.shared_content_id = c.id
               WHERE n.id = ?`
            )
            .get(rootNote.parentNoteId) as { id: string; shared_content_id: string; document_json: string } | undefined;
          if (pRow) {
            const pDoc = JSON.parse(pRow.document_json) as NoteDocumentPayload;
            pDoc.objects = (pDoc.objects || []).map((o) =>
              o.childNoteId === rootNote.id
                ? {
                    ...o,
                    childNoteId: null,
                    sharedContentId: null,
                    title: 'Protected Safe Note',
                    htmlContent: '<p><em>Moved to Safe Notes (encrypted).</em></p>',
                  }
                : o
            );
            this.db
              .prepare(
                'UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
              )
              .run(JSON.stringify(pDoc), stripHtmlToPlainText(pDoc.flowHtml || ''), ts, pRow.shared_content_id);
            this.db.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(ts, pRow.id);
          }
        }

        // Scrub inbound ordinary note_link references so no title/preview leaks
        const movedSet = new Set(movedOrdinaryIds);
        const remainingNotes = this.db
          .prepare(
            `SELECT n.id, n.shared_content_id, c.document_json
             FROM notes n
             JOIN shared_note_contents c ON n.shared_content_id = c.id
             WHERE n.deleted_at IS NULL`
          )
          .all() as Array<{ id: string; shared_content_id: string; document_json: string }>;
        for (const rem of remainingNotes) {
          if (movedSet.has(rem.id)) continue;
          let modified = false;
          const rDoc = JSON.parse(rem.document_json || '{}') as NoteDocumentPayload;
          if (Array.isArray(rDoc.objects)) {
            rDoc.objects = rDoc.objects.map((o) => {
              if (o.kind === 'note_link' && o.targetNoteId && movedSet.has(o.targetNoteId)) {
                modified = true;
                scrubbedReferences += 1;
                return {
                  ...o,
                  title: 'Protected Safe Note',
                  targetNoteId: undefined,
                  htmlContent: '<p><em>This linked note is stored in Safe Notes.</em></p>',
                };
              }
              return o;
            });
          }
          if (modified) {
            this.db
              .prepare(
                'UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?'
              )
              .run(JSON.stringify(rDoc), stripHtmlToPlainText(rDoc.flowHtml || ''), ts, rem.shared_content_id);
            this.db.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(ts, rem.id);
          }
        }

        // Retire ordinary records & scrub reachable change_history / quick_access references
        for (const ordId of movedOrdinaryIds) {
          this.db.prepare('DELETE FROM notes WHERE id = ?').run(ordId);
          this.db.prepare('DELETE FROM change_history WHERE entity_id = ?').run(ordId);
          scrubQuickAccessForEntity(this.db, ordId);
        }
        for (const shId of oldSharedIdsToCheck) {
          const left = (
            this.db.prepare('SELECT COUNT(*) as c FROM notes WHERE shared_content_id = ?').get(shId) as { c: number }
          ).c;
          if (left === 0) {
            this.db.prepare('DELETE FROM shared_note_contents WHERE id = ?').run(shId);
          }
        }
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    // Best-effort WAL checkpoint to reduce stale plaintext retention in WAL file
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // non-fatal
    }

    return {
      movedSafeNote: this.getSafeNote(vaultToken, safeRootId),
      movedCount: strategy === 'move_closure' ? movedOrdinaryIds.length : 1,
      scrubbedReferences,
    };
  }

  public async moveSafeNoteToGeneral(
    vaultToken: string | null | undefined,
    safeNoteId: string,
    currentPin: string,
    passphrase?: string,
    targetFolderId: string | null = null
  ): Promise<{ ordinaryNoteId: string }> {
    this.requireVaultKey(vaultToken);
    // Require fresh PIN verification before downgrading encrypted content to ordinary workspace!
    await this.verifyVaultCredentialsFresh(currentPin, passphrase);

    const safeNote = this.getSafeNote(vaultToken, safeNoteId);
    const ordId = newId();
    const sharedId = newId();
    const ts = nowIso();
    const plainObjects = safeNote.document.objects.map((o) => ({
      ...o,
      childNoteId: null,
      sharedContentId: null,
    }));
    const ordDoc = normalizeNoteDocument({ ...safeNote.document, objects: plainObjects });
    const plainText = extractNotePlainText(ordDoc);

    const attRows = this.db
      .prepare('SELECT blob_key FROM safe_note_attachments WHERE safe_note_id = ?')
      .all(safeNoteId) as Array<{ blob_key: string }>;

    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare(
          'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
        )
        .run(sharedId, JSON.stringify(ordDoc), plainText, ts);

      this.db
        .prepare(
          `INSERT INTO notes (
             id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id,
             created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL)`
        )
        .run(ordId, safeNote.title, targetFolderId, safeNote.pinned ? 1 : 0, sharedId, ts, ts);

      // Verify ordinary note wrote cleanly before removing encrypted safe note
      const check = this.db.prepare('SELECT id FROM notes WHERE id = ?').get(ordId) as { id: string } | undefined;
      if (!check) throw new Error('Ordinary note insert verification failed');

      // Detach any child safe notes that still pointed to this parent before removing it
      this.db
        .prepare('UPDATE safe_notes SET parent_note_id = NULL, parent_box_id = NULL WHERE parent_note_id = ?')
        .run(safeNoteId);
      this.db.prepare('DELETE FROM safe_note_attachments WHERE safe_note_id = ?').run(safeNoteId);
      this.db.prepare('DELETE FROM safe_notes WHERE id = ?').run(safeNoteId);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    for (const a of attRows) {
      try {
        const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, a.blob_key);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // ignore
      }
    }

    return { ordinaryNoteId: ordId };
  }

  // ===========================================================================
  // 8. ENCRYPTED NATIVE EXPORT, CROSS-DEVICE IMPORT & AUTHORIZED PLAINTEXT EXPORT
  // ===========================================================================

  public exportEncryptedBundle(vaultToken: string | null | undefined, singleNoteId?: string): EncryptedSafeExportBundle {
    this.requireVaultKey(vaultToken);
    const envelopes = (
      this.db.prepare('SELECT * FROM vault_key_envelopes').all() as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id),
      formatVersion: Number(r.format_version),
      kdfAlgo: String(r.kdf_algo),
      kdfParamsJson: String(r.kdf_params_json),
      saltB64: String(r.salt_b64),
      cipherAlgo: String(r.cipher_algo),
      nonceB64: String(r.nonce_b64),
      tagB64: String(r.tag_b64),
      ciphertextB64: String(r.ciphertext_b64),
      aadVersion: Number(r.aad_version),
    }));

    const folders = singleNoteId
      ? []
      : (this.db.prepare('SELECT * FROM safe_note_folders WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>);
    const notes = singleNoteId
      ? (this.db.prepare('SELECT * FROM safe_notes WHERE id = ?').all(singleNoteId) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM safe_notes WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>);
    const sharedContents = this.db.prepare('SELECT * FROM safe_shared_contents').all() as Array<Record<string, unknown>>;

    const noteIds = new Set(notes.map((n) => String(n.id)));
    const attRows = (
      this.db.prepare('SELECT * FROM safe_note_attachments WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>
    ).filter((a) => noteIds.has(String(a.safe_note_id)));

    const attachments = attRows.map((a) => {
      const full = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, String(a.blob_key));
      const encryptedBlobB64 = fs.existsSync(full) ? fs.readFileSync(full).toString('base64') : '';
      return { ...a, encryptedBlobB64 };
    });

    const coreData = { envelopes, folders, sharedContents, notes, attachments };
    const checksumSha256 = crypto.createHash('sha256').update(JSON.stringify(coreData)).digest('hex');

    return {
      format: 'procurator-safe-export-v1',
      exportedAt: nowIso(),
      encrypted: true,
      noteCount: notes.length,
      folderCount: folders.length,
      attachmentCount: attachments.length,
      ...coreData,
      checksumSha256,
    };
  }

  /**
   * Cross-device encrypted Safe Notes import using either the bundle's PIN or Recovery Key.
   * Decrypts with the bundle's VDEK in memory and re-encrypts into the active unlocked vault!
   */
  public async importEncryptedBundle(
    vaultToken: string | null | undefined,
    bundle: EncryptedSafeExportBundle,
    credential: { mode: 'pin' | 'recovery'; secret: string; passphrase?: string }
  ): Promise<{ importedNotes: number; importedAttachments: number }> {
    const destKey = this.requireVaultKey(vaultToken);
    if (!bundle || bundle.format !== 'procurator-safe-export-v1' || !Array.isArray(bundle.envelopes)) {
      throw new SecurityError(400, 'VALIDATION', 'Unsupported or malformed encrypted Safe Notes bundle.');
    }

    const coreData = {
      envelopes: bundle.envelopes,
      folders: bundle.folders || [],
      sharedContents: bundle.sharedContents || [],
      notes: bundle.notes || [],
      attachments: bundle.attachments || [],
    };
    const recomputed = crypto.createHash('sha256').update(JSON.stringify(coreData)).digest('hex');
    if (recomputed !== bundle.checksumSha256) {
      throw new SecurityError(400, 'CHECKSUM_MISMATCH', 'Encrypted Safe Notes bundle checksum failed.');
    }

    const targetEnvId = credential.mode === 'recovery' ? 'recovery_key' : 'primary_pin';
    const rawEnv = bundle.envelopes.find((e) => e.id === targetEnvId);
    if (!rawEnv) {
      throw new SecurityError(400, 'MISSING_ENVELOPE', `Bundle does not contain a ${targetEnvId} envelope.`);
    }

    const env: WrappedKeyEnvelope = {
      id: targetEnvId,
      formatVersion: rawEnv.formatVersion,
      kdfAlgo: rawEnv.kdfAlgo,
      kdfParams: JSON.parse(rawEnv.kdfParamsJson) as ScryptParams,
      saltB64: rawEnv.saltB64,
      cipherAlgo: rawEnv.cipherAlgo,
      nonceB64: rawEnv.nonceB64,
      tagB64: rawEnv.tagB64,
      ciphertextB64: rawEnv.ciphertextB64,
      aadVersion: rawEnv.aadVersion,
    };

    let sourceKey: Buffer | null = null;
    try {
      try {
        sourceKey = await unwrapVaultDataKey(env, credential.secret, credential.passphrase);
      } catch {
        throw new SecurityError(401, 'DECRYPTION_FAILED', 'Could not decrypt bundle with provided PIN or Recovery Key.');
      }

      let importedNotes = 0;
      let importedAttachments = 0;
      const noteIdMap = new Map<string, string>();
      const writtenBlobs: string[] = [];
      const ts = nowIso();

      this.db.exec('BEGIN;');
      try {
        for (const n of coreData.notes) {
          const srcId = String(n.id);
          const payload = decryptJsonWithKey<SafeNoteDecryptedPayload>(
            sourceKey,
            {
              nonceB64: String(n.nonce_b64),
              tagB64: String(n.tag_b64),
              ciphertextB64: String(n.ciphertext_b64),
              formatVersion: Number(n.format_version || VAULT_FORMAT_VERSION),
            },
            'safe_note',
            srcId
          );
          const newNoteId = newId();
          noteIdMap.set(srcId, newNoteId);
          const reEnc = encryptJsonWithKey(destKey, payload, 'safe_note', newNoteId);
          this.db
            .prepare(
              `INSERT INTO safe_notes (
                 id, folder_id, parent_note_id, parent_box_id, shared_content_id,
                 format_version, key_id, nonce_b64, tag_b64, ciphertext_b64,
                 revision, created_at, updated_at, deleted_at
               ) VALUES (?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
            )
            .run(
              newNoteId,
              reEnc.formatVersion,
              reEnc.keyId,
              reEnc.nonceB64,
              reEnc.tagB64,
              reEnc.ciphertextB64,
              ts,
              ts
            );
          importedNotes += 1;
        }

        // Re-encrypt and import encrypted attachments mapped to their imported note IDs
        for (const att of coreData.attachments) {
          const srcAttId = String(att.id);
          const destNoteId = noteIdMap.get(String(att.safe_note_id));
          if (!destNoteId || !att.encryptedBlobB64) continue;
          const meta = decryptJsonWithKey<SafeAttachmentMetaPayload>(
            sourceKey,
            {
              nonceB64: String(att.meta_nonce_b64),
              tagB64: String(att.meta_tag_b64),
              ciphertextB64: String(att.meta_ciphertext_b64),
              formatVersion: Number(att.format_version || VAULT_FORMAT_VERSION),
            },
            'safe_attachment_meta',
            srcAttId
          );
          const plainBlob = decryptBytesWithKey(
            sourceKey,
            {
              nonceB64: String(att.blob_nonce_b64),
              tagB64: String(att.blob_tag_b64),
              ciphertextB64: String(att.encryptedBlobB64),
              formatVersion: Number(att.format_version || VAULT_FORMAT_VERSION),
            },
            'safe_attachment_blob',
            srcAttId
          );
          try {
            const newAttId = newId();
            const newBlobKey = `${newAttId}.enc`;
            const newMetaEnc = encryptJsonWithKey(destKey, meta, 'safe_attachment_meta', newAttId);
            const newBlobEnc = encryptBytesWithKey(destKey, plainBlob, 'safe_attachment_blob', newAttId);
            const destPath = resolveSafeManagedPath(this.store.paths.vaultBlobsDir, newBlobKey);
            fs.writeFileSync(destPath, Buffer.from(newBlobEnc.ciphertextB64, 'base64'));
            writtenBlobs.push(destPath);
            this.db
              .prepare(
                `INSERT INTO safe_note_attachments (
                   id, safe_note_id, blob_key, size_bytes, format_version, key_id,
                   meta_nonce_b64, meta_tag_b64, meta_ciphertext_b64,
                   blob_nonce_b64, blob_tag_b64, created_at, deleted_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
              )
              .run(
                newAttId,
                destNoteId,
                newBlobKey,
                plainBlob.length,
                newBlobEnc.formatVersion,
                newBlobEnc.keyId,
                newMetaEnc.nonceB64,
                newMetaEnc.tagB64,
                newMetaEnc.ciphertextB64,
                newBlobEnc.nonceB64,
                newBlobEnc.tagB64,
                ts
              );
            importedAttachments += 1;
          } finally {
            zeroBuffer(plainBlob);
          }
        }

        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        for (const p of writtenBlobs) {
          try {
            if (fs.existsSync(p)) fs.unlinkSync(p);
          } catch {
            // ignore
          }
        }
        throw err;
      }

      return { importedNotes, importedAttachments };
    } finally {
      zeroBuffer(sourceKey);
    }
  }

  public async authorizePlaintextExport(
    vaultToken: string | null | undefined,
    safeNoteId: string,
    currentPin: string,
    passphrase?: string
  ): Promise<SafeNoteRecord> {
    this.requireVaultKey(vaultToken);
    await this.verifyVaultCredentialsFresh(currentPin, passphrase);
    return this.getSafeNote(vaultToken, safeNoteId);
  }
}
