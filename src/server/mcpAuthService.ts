import crypto from 'node:crypto';
import path from 'node:path';
import type {
  McpAuditLogEntry,
  McpClientPublic,
  McpClientScopes,
  McpClientType,
  McpCrudPermission,
  McpDiagnosticsPayload,
  McpModuleId,
  McpModulePermissions,
  McpOperationId,
  McpPermissionPreset,
  McpServerConfig,
  McpServerStatusPayload,
  McpSessionRecord,
  McpTransportKind,
} from '../shared/mcpTypes';
import {
  buildPermissionsForPreset,
  isHardExcludedTarget,
  MCP_RATE_LIMIT_MAX,
  MCP_RATE_LIMIT_MIN,
  normalizePermissions,
  type McpClientRateLimitStatus,
} from '../shared/mcpTypes';
import { newId, nowIso, ProcuratorDatabase } from './db';
import { globalOperationCoordinator } from './operationCoordinator';
import { SecurityService } from './securityService';

export const MCP_SERVER_VERSION = '1.0.0';
export const MCP_PROTOCOL_VERSION = '2025-03-26';

export class McpAuthError extends Error {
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

export interface AuthenticatedMcpClient {
  id: string;
  name: string;
  clientType: McpClientType;
  status: 'active' | 'revoked';
  preset: McpPermissionPreset;
  permissions: McpModulePermissions;
  scopes: McpClientScopes;
  financialOptIn: boolean;
  allowWhileLocked: boolean;
}

export interface TargetScopeContext {
  subjectId?: string | null;
  projectId?: string | null;
  folderId?: string | null;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hashTokenScrypt(token: string, saltHex: string): string {
  return crypto.scryptSync(token, saltHex, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function generateClientBearerToken(): {
  token: string;
  saltHex: string;
  hashHex: string;
  prefix: string;
} {
  const token = `pr_mcp_${crypto.randomBytes(24).toString('hex')}`;
  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = hashTokenScrypt(token, saltHex);
  const prefix = `${token.slice(0, 14)}…`;
  return { token, saltHex, hashHex, prefix };
}

export interface RateLimitCheckResult {
  clientId: string;
  used: number;
  remaining: number;
  limit: number;
  resetInSeconds: number;
  rejectedCount: number;
}

export class McpAuthService {
  private store: ProcuratorDatabase;
  private security: SecurityService;
  private tokenVerifyCache = new Map<string, { clientId: string; cachedAt: number }>();
  private configCache: { value: McpServerConfig; cachedAt: number } | null = null;
  private lastClientTouchMs = new Map<string, number>();
  private lastSessionTouchMs = new Map<string, number>();
  private protocolRateBuckets = new Map<string, number[]>();
  private toolExecBuckets = new Map<string, number[]>();
  private rejectedCounts = new Map<string, number>();
  private totalRateLimitViolations = 0;
  private lastCpuSample = { usage: process.cpuUsage(), timeMs: Date.now(), percent: 0 };
  private revisionCounter = 1;
  private unsubscribeSecurity: (() => void) | null = null;
  private lastRequestAt: string | null = null;
  private lastRequestStatus: 'ok' | 'error' | null = null;
  private lastRequestTool: string | null = null;
  private totalRequestsRecorded = 0;
  private latencySamples: number[] = [];
  private recentErrors: McpDiagnosticsPayload['recentErrors'] = [];

  constructor(store: ProcuratorDatabase, security: SecurityService) {
    this.store = store;
    this.security = security;
    this.unsubscribeSecurity = this.security.subscribeAppLock(() => {
      this.onAppLocked();
    });
  }

  public dispose(): void {
    this.unsubscribeSecurity?.();
    this.unsubscribeSecurity = null;
  }

  private get db() {
    return this.store.db;
  }

  public getRevision(): number {
    return this.revisionCounter;
  }

  public bumpRevision(): number {
    this.revisionCounter += 1;
    return this.revisionCounter;
  }

  public isAppUnlocked(): boolean {
    return this.security.isAppUnlockedState();
  }

  public assertServerAndClientReady(client: AuthenticatedMcpClient): AuthenticatedMcpClient {
    const cfg = this.getServerConfig();
    if (!cfg.enabled) {
      throw new McpAuthError(503, 'MCP_DISABLED', 'Local MCP integration server is currently disabled.');
    }
    const fresh = this.getAuthenticatedClientById(client.id) || client;
    if (fresh.status !== 'active') {
      throw new McpAuthError(401, 'CLIENT_REVOKED', 'This MCP client credential has been revoked.');
    }
    if (!this.security.isAppUnlockedState() && !fresh.allowWhileLocked) {
      throw new McpAuthError(
        423,
        'APP_LOCKED',
        'Procurator is locked. Unlock Procurator locally or enable Trusted Locked-State Access for this client.'
      );
    }
    return fresh;
  }

  public isAppLocked(): boolean {
    return !this.security.isAppUnlockedState();
  }

  // ===========================================================================
  // 1. SERVER CONFIGURATION & LIFECYCLE (DISABLED BY DEFAULT)
  // ===========================================================================

  public getServerConfig(): McpServerConfig {
    if (this.configCache && Date.now() - this.configCache.cachedAt < 3000) {
      return this.configCache.value;
    }
    const row = this.db
      .prepare('SELECT * FROM mcp_server_config WHERE id = ?')
      .get('default') as Record<string, unknown> | undefined;
    if (!row) {
      const ts = nowIso();
      const fallback: McpServerConfig = {
        id: 'default',
        enabled: false,
        httpEnabled: false,
        httpHost: '127.0.0.1',
        httpPort: Number(process.env.PORT || 3000),
        sessionTtlMinutes: 60,
        maxPayloadBytes: 262144,
        rateLimitPerMin: 60,
        auditRetentionDays: 90,
        startedAt: null,
        lastError: null,
        updatedAt: ts,
      };
      this.configCache = { value: fallback, cachedAt: Date.now() };
      return fallback;
    }
    const loaded: McpServerConfig = {
      id: String(row.id),
      enabled: Boolean(row.enabled),
      httpEnabled: Boolean(row.http_enabled),
      httpHost: String(row.http_host || '127.0.0.1'),
      httpPort: Number(row.http_port || process.env.PORT || 3000),
      sessionTtlMinutes: Math.max(5, Math.min(1440, Number(row.session_ttl_minutes || 60))),
      maxPayloadBytes: Math.max(16384, Math.min(1048576, Number(row.max_payload_bytes || 262144))),
      rateLimitPerMin: Math.max(MCP_RATE_LIMIT_MIN, Math.min(MCP_RATE_LIMIT_MAX, Number(row.rate_limit_per_min || 60))),
      auditRetentionDays: Math.max(1, Math.min(3650, Number(row.audit_retention_days || 90))),
      startedAt: row.started_at ? String(row.started_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      updatedAt: String(row.updated_at),
    };
    this.configCache = { value: loaded, cachedAt: Date.now() };
    return loaded;
  }

  public updateServerConfig(patch: Partial<McpServerConfig>): McpServerConfig {
    this.configCache = null;
    const cur = this.getServerConfig();
    const host = patch.httpHost !== undefined ? String(patch.httpHost).trim() : cur.httpHost;
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      throw new McpAuthError(
        400,
        'INVALID_BIND_HOST',
        'MCP HTTP listener must remain bound to loopback (127.0.0.1, localhost, or ::1) for security.'
      );
    }
    let nextRateLimit = cur.rateLimitPerMin;
    if (patch.rateLimitPerMin !== undefined) {
      const rawLimit = Number(patch.rateLimitPerMin);
      if (!Number.isFinite(rawLimit) || !Number.isInteger(rawLimit) || rawLimit < MCP_RATE_LIMIT_MIN || rawLimit > MCP_RATE_LIMIT_MAX) {
        throw new McpAuthError(
          400,
          'INVALID_ARGUMENTS',
          `MCP rate limit must be an integer between ${MCP_RATE_LIMIT_MIN} and ${MCP_RATE_LIMIT_MAX} requests per minute.`
        );
      }
      nextRateLimit = rawLimit;
    }
    const next: McpServerConfig = {
      ...cur,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      httpEnabled: patch.httpEnabled !== undefined ? Boolean(patch.httpEnabled) : cur.httpEnabled,
      httpHost: host,
      httpPort: patch.httpPort !== undefined ? Math.max(1, Math.min(65535, Math.floor(Number(patch.httpPort)))) : cur.httpPort,
      sessionTtlMinutes:
        patch.sessionTtlMinutes !== undefined
          ? Math.max(5, Math.min(1440, Math.floor(Number(patch.sessionTtlMinutes))))
          : cur.sessionTtlMinutes,
      maxPayloadBytes:
        patch.maxPayloadBytes !== undefined
          ? Math.max(16384, Math.min(1048576, Math.floor(Number(patch.maxPayloadBytes))))
          : cur.maxPayloadBytes,
      rateLimitPerMin: nextRateLimit,
      auditRetentionDays:
        patch.auditRetentionDays !== undefined
          ? Math.max(1, Math.min(3650, Math.floor(Number(patch.auditRetentionDays))))
          : cur.auditRetentionDays,
      startedAt:
        patch.enabled === true && !cur.enabled
          ? nowIso()
          : patch.enabled === false
          ? null
          : cur.startedAt,
      lastError: patch.lastError !== undefined ? patch.lastError : cur.lastError,
      updatedAt: nowIso(),
    };

    this.db
      .prepare(
        `INSERT INTO mcp_server_config (
          id, enabled, http_enabled, http_host, http_port, session_ttl_minutes,
          max_payload_bytes, rate_limit_per_min, audit_retention_days, started_at, last_error, updated_at
        ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          enabled = excluded.enabled,
          http_enabled = excluded.http_enabled,
          http_host = excluded.http_host,
          http_port = excluded.http_port,
          session_ttl_minutes = excluded.session_ttl_minutes,
          max_payload_bytes = excluded.max_payload_bytes,
          rate_limit_per_min = excluded.rate_limit_per_min,
          audit_retention_days = excluded.audit_retention_days,
          started_at = excluded.started_at,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`
      )
      .run(
        next.enabled ? 1 : 0,
        next.httpEnabled ? 1 : 0,
        next.httpHost,
        next.httpPort,
        next.sessionTtlMinutes,
        next.maxPayloadBytes,
        next.rateLimitPerMin,
        next.auditRetentionDays,
        next.startedAt,
        next.lastError,
        next.updatedAt
      );

    this.configCache = null;
    if (!next.enabled) {
      this.revokeAllActiveSessions('mcp_server_stopped');
      this.tokenVerifyCache.clear();
    }
    this.bumpRevision();
    return this.getServerConfig();
  }

  public startServer(opts?: { enableHttp?: boolean }): McpServerConfig {
    return this.updateServerConfig({
      enabled: true,
      httpEnabled: opts?.enableHttp !== undefined ? opts.enableHttp : true,
      startedAt: nowIso(),
      lastError: null,
    });
  }

  public stopServer(): McpServerConfig {
    this.revokeAllActiveSessions('mcp_server_stopped');
    this.tokenVerifyCache.clear();
    return this.updateServerConfig({
      enabled: false,
      startedAt: null,
    });
  }

  public restartServer(): McpServerConfig {
    const prev = this.getServerConfig();
    this.revokeAllActiveSessions('mcp_server_restarted');
    this.tokenVerifyCache.clear();
    return this.updateServerConfig({
      enabled: true,
      httpEnabled: prev.httpEnabled || true,
      startedAt: nowIso(),
      lastError: null,
    });
  }

  public getStatus(toolCountTotal = 0): McpServerStatusPayload {
    this.expireStaleSessionsAndApprovals();
    const config = this.getServerConfig();
    const appLocked = !this.security.isAppUnlockedState();
    const activeSessionsCount = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM mcp_sessions WHERE revoked_at IS NULL AND expires_at > ?")
        .get(nowIso()) as { c: number }
    ).c;
    const activeClientsCount = (
      this.db.prepare("SELECT COUNT(*) as c FROM mcp_clients WHERE status = 'active'").get() as { c: number }
    ).c;
    const trustedLockedClientsCount = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM mcp_clients WHERE status = 'active' AND allow_while_locked = 1")
        .get() as { c: number }
    ).c;
    const pendingApprovalsCount = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM mcp_pending_approvals WHERE status = 'pending' AND expires_at > ?")
        .get(nowIso()) as { c: number }
    ).c;
    const lastRow = this.db
      .prepare('SELECT created_at FROM ai_audit_logs ORDER BY created_at DESC LIMIT 1')
      .get() as { created_at: string } | undefined;

    const port = Number(process.env.PORT || config.httpPort || 3000);
    const runtimeState: McpServerStatusPayload['runtimeState'] = config.lastError
      ? 'failed'
      : !config.enabled
      ? 'disabled'
      : appLocked
      ? 'locked'
      : 'running';

    return {
      runtimeState,
      serverVersion: MCP_SERVER_VERSION,
      config,
      appLocked,
      httpEndpointUrl: `http://${config.httpHost}:${port}/api/mcp`,
      stdioCommand: process.execPath,
      stdioArgs: [
        path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx'),
        path.resolve(process.cwd(), 'src', 'mcp', 'stdio.ts'),
      ],
      activeSessionsCount,
      activeClientsCount,
      trustedLockedClientsCount,
      pendingApprovalsCount,
      lastRequestAt: this.lastRequestAt || (lastRow ? String(lastRow.created_at) : null),
      toolCountTotal,
    };
  }

  public recordDiagnosticsSample(sample: {
    ok: boolean;
    durationMs?: number | null;
    toolName?: string | null;
    code?: string | null;
    message?: string | null;
    clientId?: string | null;
    clientName?: string | null;
  }): void {
    const ts = nowIso();
    this.lastRequestAt = ts;
    this.lastRequestStatus = sample.ok ? 'ok' : 'error';
    if (sample.toolName) this.lastRequestTool = sample.toolName;
    this.totalRequestsRecorded += 1;

    if (typeof sample.durationMs === 'number' && Number.isFinite(sample.durationMs) && sample.durationMs >= 0) {
      this.latencySamples.push(sample.durationMs);
      if (this.latencySamples.length > 50) {
        this.latencySamples.shift();
      }
    }
    if (!sample.ok && sample.code) {
      this.recentErrors.unshift({
        timestamp: ts,
        code: String(sample.code),
        message: String(sample.message || 'MCP request failed'),
        clientId: sample.clientId ?? null,
        clientName: sample.clientName ?? null,
        toolName: sample.toolName ?? null,
      });
      if (this.recentErrors.length > 20) {
        this.recentErrors.length = 20;
      }
    }
  }

  private sampleCpuPercent(): number {
    const now = Date.now();
    const elapsedMs = now - this.lastCpuSample.timeMs;
    if (elapsedMs >= 500) {
      const diff = process.cpuUsage(this.lastCpuSample.usage);
      const totalCpuMs = (diff.user + diff.system) / 1000;
      const pct = Math.round(Math.min(100, (totalCpuMs / elapsedMs) * 100) * 10) / 10;
      this.lastCpuSample = { usage: process.cpuUsage(), timeMs: now, percent: pct };
    }
    return this.lastCpuSample.percent;
  }

  public getClientRateLimitSnapshot(clientId: string, clientName: string, limit: number): McpClientRateLimitStatus {
    const now = Date.now();
    const windowMs = 60_000;
    const protoTs = (this.protocolRateBuckets.get(clientId) || []).filter((ts) => now - ts < windowMs);
    this.protocolRateBuckets.set(clientId, protoTs);
    const toolTs = (this.toolExecBuckets.get(clientId) || []).filter((ts) => now - ts < windowMs);
    this.toolExecBuckets.set(clientId, toolTs);
    const used = protoTs.length;
    const remaining = Math.max(0, limit - used);
    const resetInSeconds =
      protoTs.length > 0 ? Math.max(1, Math.ceil((protoTs[0] + windowMs - now) / 1000)) : 0;
    return {
      clientId,
      clientName,
      used,
      remaining,
      limit,
      resetInSeconds,
      rejectedCount: this.rejectedCounts.get(clientId) || 0,
      protocolRequestsPerMin: protoTs.length,
      toolExecutionsPerMin: toolTs.length,
    };
  }

  public getDiagnostics(countAuthorizedTools: (client: AuthenticatedMcpClient) => number = () => 0): McpDiagnosticsPayload {
    const status = this.getStatus(0);
    const avgLatencyMs =
      this.latencySamples.length > 0
        ? Math.round((this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length) * 10) / 10
        : null;
    let p95LatencyMs: number | null = null;
    if (this.latencySamples.length > 0) {
      const sorted = [...this.latencySamples].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
      p95LatencyMs = Math.round(sorted[idx] * 10) / 10;
    }

    const clients = this.listClients();
    const rateLimitStatusByClient = clients.map((c) =>
      this.getClientRateLimitSnapshot(c.id, c.name, status.config.rateLimitPerMin)
    );
    const requestsPerMin = rateLimitStatusByClient.reduce((sum, r) => sum + r.protocolRequestsPerMin, 0);
    const toolExecutionsPerMin = rateLimitStatusByClient.reduce((sum, r) => sum + r.toolExecutionsPerMin, 0);
    const coord = globalOperationCoordinator.getDiagnostics();
    const mem = process.memoryUsage();
    const port = Number(process.env.PORT || status.config.httpPort || 3000);

    return {
      serverStatus: status.runtimeState,
      httpEndpointUrl: status.httpEndpointUrl,
      compactHttpEndpointUrl: `${status.httpEndpointUrl}?discovery=compact`,
      protocolVersion: MCP_PROTOCOL_VERSION,
      supportedTransports: ['streamable_http', 'stdio'],
      lastRequestAt: status.lastRequestAt,
      lastRequestStatus: this.lastRequestStatus,
      lastRequestTool: this.lastRequestTool,
      avgLatencyMs,
      p95LatencyMs,
      totalRequestsRecorded: this.totalRequestsRecorded,
      requestsPerMin,
      toolExecutionsPerMin,
      rateLimitViolations: this.totalRateLimitViolations,
      rateLimitStatusByClient,
      coordinator: {
        activeOperations: coord.activeOperations,
        pendingWrites: coord.pendingWrites,
        contentionCount: coord.contentionCount,
        timeoutCount: coord.timeoutCount,
        conflictCount: coord.conflictCount,
        guiSyncErrors: coord.guiSyncErrors,
        guiConnected: coord.guiConnected,
        windowVisible: coord.windowVisible,
      },
      runtime: {
        backgroundCoreRunning: true,
        guiRunning: coord.guiConnected,
        listeningAddress: `${status.config.httpHost}:${port}`,
        activeSessionsCount: status.activeSessionsCount,
        rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        cpuPercent: this.sampleCpuPercent(),
        uptimeSec: Math.round(process.uptime()),
      },
      recentErrors: [...this.recentErrors],
      authorizedToolsByClient: clients.map((c) => ({
        clientId: c.id,
        clientName: c.name,
        clientType: c.clientType,
        preset: c.preset,
        status: c.status,
        allowWhileLocked: c.allowWhileLocked,
        authorizedToolCount:
          c.status === 'active'
            ? countAuthorizedTools({
                id: c.id,
                name: c.name,
                clientType: c.clientType,
                status: c.status,
                preset: c.preset,
                permissions: c.permissions,
                scopes: c.scopes,
                financialOptIn: c.financialOptIn,
                allowWhileLocked: c.allowWhileLocked,
              })
            : 0,
      })),
    };
  }

  public runSafeDiagnosticSelfTest(
    totalTools: number,
    countAuthorizedTools: (client: AuthenticatedMcpClient) => number
  ): {
    ok: boolean;
    timestamp: string;
    checks: Array<{ id: string; label: string; ok: boolean; detail: string; latencyMs: number }>;
  } {
    const checks: Array<{ id: string; label: string; ok: boolean; detail: string; latencyMs: number }> = [];
    const runCheck = (id: string, label: string, fn: () => { ok: boolean; detail: string }) => {
      const s = Date.now();
      try {
        const res = fn();
        checks.push({ id, label, ok: res.ok, detail: res.detail, latencyMs: Date.now() - s });
      } catch (err) {
        checks.push({
          id,
          label,
          ok: false,
          detail: err instanceof Error ? err.message : 'Check failed',
          latencyMs: Date.now() - s,
        });
      }
    };

    runCheck('database', 'Database Availability & WAL Mode', () => {
      const ping = this.store.ping();
      const modeRow = this.db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      return {
        ok: ping,
        detail: ping ? `SQLite reachable (journal=${modeRow?.journal_mode || 'unknown'}, schema v${this.store.getSchemaVersion()})` : 'SQLite ping failed',
      };
    });

    runCheck('auth', 'Token Authentication & Isolation', () => {
      let rejectedInvalid = false;
      try {
        this.authenticateBearerToken('pr_mcp_invalid_diagnostic_probe');
      } catch (err) {
        rejectedInvalid = err instanceof McpAuthError && err.status === 401;
      }
      const vaultBlocked = isHardExcludedTarget('safe_notes') && isHardExcludedTarget('vault');
      return {
        ok: rejectedInvalid && vaultBlocked,
        detail: rejectedInvalid && vaultBlocked
          ? 'Invalid tokens rejected (401) and Safe Notes Vault hard-excluded.'
          : 'Auth or Vault exclusion check failed.',
      };
    });

    runCheck('discovery', 'Tool Discovery Catalog', () => {
      return {
        ok: totalTools > 0,
        detail: `${totalTools} MCP tools registered and ready for compact on-demand discovery.`,
      };
    });

    runCheck('read_op', 'Non-Mutating Read Operation', () => {
      const row = this.db.prepare('SELECT COUNT(*) as c FROM tasks WHERE deleted_at IS NULL').get() as { c: number };
      return {
        ok: typeof row?.c === 'number',
        detail: `Read-only query verified cleanly (active tasks count readable without mutating user data).`,
      };
    });

    runCheck('locked_access', 'Locked-State Policy', () => {
      const clients = this.listClients();
      const trusted = clients.filter((c) => c.status === 'active' && c.allowWhileLocked);
      return {
        ok: true,
        detail:
          trusted.length > 0
            ? `${trusted.length} active client(s) authorized for locked-state ordinary access (${trusted.map((t) => t.name).join(', ')}).`
            : 'No client currently enabled for locked-state access (default-deny enforced).',
      };
    });

    runCheck('background', 'Background Core Runtime', () => {
      const status = this.getStatus(totalTools);
      const diag = this.getDiagnostics(countAuthorizedTools);
      return {
        ok: status.config.enabled && status.config.httpEnabled,
        detail: status.config.enabled
          ? `Loopback MCP active at ${diag.runtime.listeningAddress} (RSS ${diag.runtime.rssMb} MB, active ops ${diag.coordinator.activeOperations}).`
          : 'MCP server is currently disabled in Settings.',
      };
    });

    return {
      ok: checks.every((c) => c.ok),
      timestamp: nowIso(),
      checks,
    };
  }

  public buildRedactedDiagnosticReport(
    totalTools: number,
    countAuthorizedTools: (client: AuthenticatedMcpClient) => number
  ): string {
    const diag = this.getDiagnostics(countAuthorizedTools);
    const selfTest = this.runSafeDiagnosticSelfTest(totalTools, countAuthorizedTools);
    const cfg = this.getServerConfig();
    const raw = JSON.stringify(
      {
        generatedAt: nowIso(),
        serverVersion: MCP_SERVER_VERSION,
        protocolVersion: diag.protocolVersion,
        config: {
          enabled: cfg.enabled,
          httpEnabled: cfg.httpEnabled,
          httpHost: cfg.httpHost,
          httpPort: cfg.httpPort,
          rateLimitPerMin: cfg.rateLimitPerMin,
          sessionTtlMinutes: cfg.sessionTtlMinutes,
          maxPayloadBytes: cfg.maxPayloadBytes,
          auditRetentionDays: cfg.auditRetentionDays,
        },
        diagnostics: diag,
        selfTest,
      },
      null,
      2
    );
    // Defense-in-depth redaction of any bearer token / secret string
    return raw.replace(/pr_mcp_[a-f0-9]{8,}/gi, '[REDACTED_MCP_TOKEN]');
  }

  // ===========================================================================
  // 2. PER-CLIENT CREDENTIALS, PRESETS, PERMISSIONS & IMMEDIATE REVOCATION
  // ===========================================================================

  private mapClientRow(r: Record<string, unknown>): McpClientPublic {
    const financialOptIn = Boolean(r.financial_opt_in);
    const allowWhileLocked = Boolean(r.allow_while_locked);
    const parsedPerms = parseJsonSafe<Record<string, Partial<McpCrudPermission>>>(
      String(r.permissions_json || '{}'),
      {}
    );
    return {
      id: String(r.id),
      name: String(r.name),
      clientType: (String(r.client_type || 'custom') as McpClientType),
      tokenPrefix: String(r.token_prefix),
      status: r.status === 'revoked' ? 'revoked' : 'active',
      preset: (String(r.preset || 'no_access') as McpPermissionPreset),
      permissions: normalizePermissions(parsedPerms, financialOptIn),
      scopes: parseJsonSafe<McpClientScopes>(String(r.scopes_json || '{}'), {}),
      financialOptIn,
      allowWhileLocked,
      lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      revokedAt: r.revoked_at ? String(r.revoked_at) : null,
    };
  }

  public listClients(): McpClientPublic[] {
    const rows = this.db
      .prepare('SELECT * FROM mcp_clients ORDER BY status ASC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapClientRow(r));
  }

  public getClientPublic(clientId: string): McpClientPublic | null {
    const row = this.db.prepare('SELECT * FROM mcp_clients WHERE id = ?').get(clientId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapClientRow(row) : null;
  }

  public getAuthenticatedClientById(clientId: string): AuthenticatedMcpClient | null {
    const pub = this.getClientPublic(clientId);
    if (!pub) return null;
    return {
      id: pub.id,
      name: pub.name,
      clientType: pub.clientType,
      status: pub.status,
      preset: pub.preset,
      permissions: pub.permissions,
      scopes: pub.scopes,
      financialOptIn: pub.financialOptIn,
      allowWhileLocked: pub.allowWhileLocked,
    };
  }

  public createClient(input: {
    name: string;
    clientType?: McpClientType;
    preset?: McpPermissionPreset;
    permissions?: Partial<Record<string, Partial<McpCrudPermission>>>;
    scopes?: McpClientScopes;
    financialOptIn?: boolean;
    allowWhileLocked?: boolean;
  }): { client: McpClientPublic; secretToken: string } {
    const name = String(input.name || '').trim();
    if (!name || name.length > 80) {
      throw new McpAuthError(400, 'VALIDATION', 'Client name must be 1 to 80 characters.');
    }
    const clientType: McpClientType =
      input.clientType === 'claude_desktop' ||
      input.clientType === 'cursor' ||
      input.clientType === 'vscode' ||
      input.clientType === 'violet'
        ? input.clientType
        : 'custom';
    const financialOptIn = Boolean(input.financialOptIn);
    const allowWhileLocked = Boolean(input.allowWhileLocked);
    // Violet starts strictly locked with NO permissions until user explicitly authorizes!
    const preset: McpPermissionPreset =
      input.preset !== undefined ? input.preset : clientType === 'violet' ? 'no_access' : 'read_only';
    const permissions =
      preset !== 'custom'
        ? buildPermissionsForPreset(preset, financialOptIn)
        : normalizePermissions(input.permissions, financialOptIn);
    const scopes: McpClientScopes = {
      allowedSubjectIds: Array.isArray(input.scopes?.allowedSubjectIds)
        ? input.scopes!.allowedSubjectIds.map(String).filter(Boolean)
        : undefined,
      allowedProjectIds: Array.isArray(input.scopes?.allowedProjectIds)
        ? input.scopes!.allowedProjectIds.map(String).filter(Boolean)
        : undefined,
      allowedFolderIds: Array.isArray(input.scopes?.allowedFolderIds)
        ? input.scopes!.allowedFolderIds.map(String).filter(Boolean)
        : undefined,
    };

    const id = newId();
    const ts = nowIso();
    const cred = generateClientBearerToken();

    this.db
      .prepare(
        `INSERT INTO mcp_clients (
          id, name, client_type, token_hash, token_salt, token_prefix, status,
          preset, permissions_json, scopes_json, financial_opt_in, allow_while_locked,
          last_used_at, created_at, updated_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
      )
      .run(
        id,
        name,
        clientType,
        cred.hashHex,
        cred.saltHex,
        cred.prefix,
        preset,
        JSON.stringify(permissions),
        JSON.stringify(scopes),
        financialOptIn ? 1 : 0,
        allowWhileLocked ? 1 : 0,
        ts,
        ts
      );

    this.bumpRevision();
    return {
      client: this.getClientPublic(id)!,
      secretToken: cred.token,
    };
  }

  public updateClient(
    clientId: string,
    patch: {
      name?: string;
      clientType?: McpClientType;
      preset?: McpPermissionPreset;
      permissions?: Partial<Record<string, Partial<McpCrudPermission>>>;
      scopes?: McpClientScopes;
      financialOptIn?: boolean;
      allowWhileLocked?: boolean;
    }
  ): McpClientPublic {
    const existing = this.getClientPublic(clientId);
    if (!existing) {
      throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
    }
    const name = patch.name !== undefined ? String(patch.name).trim() : existing.name;
    if (!name || name.length > 80) {
      throw new McpAuthError(400, 'VALIDATION', 'Client name must be 1 to 80 characters.');
    }
    const clientType = patch.clientType !== undefined ? patch.clientType : existing.clientType;
    const financialOptIn =
      patch.financialOptIn !== undefined ? Boolean(patch.financialOptIn) : existing.financialOptIn;
    const allowWhileLocked =
      patch.allowWhileLocked !== undefined ? Boolean(patch.allowWhileLocked) : existing.allowWhileLocked;
    const preset: McpPermissionPreset = patch.preset !== undefined ? patch.preset : existing.preset;

    let permissions: McpModulePermissions;
    if (patch.preset && patch.preset !== 'custom') {
      permissions = buildPermissionsForPreset(patch.preset, financialOptIn);
    } else if (patch.permissions !== undefined) {
      permissions = normalizePermissions(patch.permissions, financialOptIn);
    } else {
      permissions = normalizePermissions(existing.permissions, financialOptIn);
    }

    const scopes: McpClientScopes =
      patch.scopes !== undefined
        ? {
            allowedSubjectIds: Array.isArray(patch.scopes.allowedSubjectIds)
              ? patch.scopes.allowedSubjectIds.map(String).filter(Boolean)
              : undefined,
            allowedProjectIds: Array.isArray(patch.scopes.allowedProjectIds)
              ? patch.scopes.allowedProjectIds.map(String).filter(Boolean)
              : undefined,
            allowedFolderIds: Array.isArray(patch.scopes.allowedFolderIds)
              ? patch.scopes.allowedFolderIds.map(String).filter(Boolean)
              : undefined,
          }
        : existing.scopes;

    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE mcp_clients
         SET name = ?, client_type = ?, preset = ?, permissions_json = ?, scopes_json = ?, financial_opt_in = ?, allow_while_locked = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        name,
        clientType,
        preset,
        JSON.stringify(permissions),
        JSON.stringify(scopes),
        financialOptIn ? 1 : 0,
        allowWhileLocked ? 1 : 0,
        ts,
        clientId
      );

    // Permission updates immediately invalidate active sessions & cache for this client so old tool lists cannot persist
    this.revokeClientSessions(clientId);
    this.evictClientCache(clientId);
    this.bumpRevision();
    return this.getClientPublic(clientId)!;
  }

  public rotateClientToken(clientId: string): { client: McpClientPublic; secretToken: string } {
    const existing = this.getClientPublic(clientId);
    if (!existing) {
      throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
    }
    const cred = generateClientBearerToken();
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE mcp_clients
         SET token_hash = ?, token_salt = ?, token_prefix = ?, status = 'active', revoked_at = NULL, updated_at = ?
         WHERE id = ?`
      )
      .run(cred.hashHex, cred.saltHex, cred.prefix, ts, clientId);

    this.revokeClientSessions(clientId);
    this.evictClientCache(clientId);
    this.bumpRevision();
    return {
      client: this.getClientPublic(clientId)!,
      secretToken: cred.token,
    };
  }

  public revokeClient(clientId: string): McpClientPublic {
    const existing = this.getClientPublic(clientId);
    if (!existing) {
      throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
    }
    const ts = nowIso();
    this.db
      .prepare("UPDATE mcp_clients SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ?")
      .run(ts, ts, clientId);
    this.revokeClientSessions(clientId);
    this.db
      .prepare(
        "UPDATE mcp_pending_approvals SET status = 'cancelled', resolved_at = ?, error_message = 'Client revoked' WHERE client_id = ? AND status IN ('pending', 'approved')"
      )
      .run(ts, clientId);
    this.evictClientCache(clientId);
    this.bumpRevision();
    return this.getClientPublic(clientId)!;
  }

  public deleteClient(clientId: string): void {
    const existing = this.getClientPublic(clientId);
    if (!existing) {
      throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
    }
    this.evictClientCache(clientId);
    this.db.prepare('DELETE FROM mcp_clients WHERE id = ?').run(clientId);
    this.bumpRevision();
  }

  private evictClientCache(clientId: string): void {
    for (const [key, entry] of this.tokenVerifyCache.entries()) {
      if (entry.clientId === clientId) {
        this.tokenVerifyCache.delete(key);
      }
    }
  }

  public authenticateBearerToken(rawToken: string | null | undefined): AuthenticatedMcpClient {
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
      throw new McpAuthError(401, 'CLIENT_UNAUTHORIZED', 'Missing MCP bearer credential.');
    }
    const token = rawToken.trim();
    const digest = crypto.createHash('sha256').update(token).digest('hex');
    const cached = this.tokenVerifyCache.get(digest);
    if (cached && Date.now() - cached.cachedAt < 120_000) {
      const client = this.getAuthenticatedClientById(cached.clientId);
      if (client && client.status === 'active') {
        this.touchClientUsed(client.id);
        return client;
      }
      this.tokenVerifyCache.delete(digest);
    }

    const activeRows = this.db
      .prepare("SELECT id, token_hash, token_salt, token_prefix FROM mcp_clients WHERE status = 'active'")
      .all() as Array<{ id: string; token_hash: string; token_salt: string; token_prefix: string }>;

    // Prioritize matching token_prefix so scrypt runs only once instead of blocking across all active clients
    const tokenPrefix = `${token.slice(0, 14)}…`;
    const orderedRows = [
      ...activeRows.filter((r) => r.token_prefix === tokenPrefix),
      ...activeRows.filter((r) => r.token_prefix !== tokenPrefix),
    ];

    for (const row of orderedRows) {
      try {
        const computed = hashTokenScrypt(token, row.token_salt);
        const a = Buffer.from(computed, 'hex');
        const b = Buffer.from(row.token_hash, 'hex');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          const client = this.getAuthenticatedClientById(row.id);
          if (client && client.status === 'active') {
            this.tokenVerifyCache.set(digest, { clientId: client.id, cachedAt: Date.now() });
            this.touchClientUsed(client.id);
            return client;
          }
        }
      } catch {
        // continue checking remaining clients
      }
    }

    throw new McpAuthError(401, 'CLIENT_UNAUTHORIZED', 'Invalid or revoked MCP client credential.');
  }

  private touchClientUsed(clientId: string): void {
    const now = Date.now();
    const prev = this.lastClientTouchMs.get(clientId) || 0;
    if (now - prev < 30_000) return;
    this.lastClientTouchMs.set(clientId, now);
    try {
      this.db.prepare('UPDATE mcp_clients SET last_used_at = ? WHERE id = ?').run(nowIso(), clientId);
    } catch {
      // ignore non-critical timestamp update error
    }
  }

  // ===========================================================================
  // 3. ORIGIN / HOST GUARD, RATE LIMITING, SESSIONS & APP LOCK INVALIDATION
  // ===========================================================================

  public validateLoopbackHostAndOrigin(hostHeader: string | undefined, originHeader: string | undefined): void {
    const allowedHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (hostHeader) {
      const cleanHost = hostHeader.trim().toLowerCase();
      const bracketIdx = cleanHost.startsWith('[') ? cleanHost.indexOf(']') : -1;
      const hostname =
        bracketIdx !== -1
          ? cleanHost.slice(0, bracketIdx + 1)
          : cleanHost.split(':')[0];
      if (!allowedHosts.has(hostname)) {
        throw new McpAuthError(403, 'FORBIDDEN_HOST', `Rejected non-loopback Host header "${hostname}".`);
      }
    }
    if (originHeader && originHeader.trim()) {
      try {
        const parsed = new URL(originHeader.trim());
        const hn = parsed.hostname.toLowerCase();
        if (hn !== 'localhost' && hn !== '127.0.0.1' && hn !== '::1' && hn !== '[::1]') {
          throw new McpAuthError(403, 'FORBIDDEN_ORIGIN', `Rejected disallowed cross-origin request from "${parsed.origin}".`);
        }
      } catch (err) {
        if (err instanceof McpAuthError) throw err;
        throw new McpAuthError(403, 'FORBIDDEN_ORIGIN', 'Malformed Origin header rejected.');
      }
    }
  }

  public recordToolExecutionSample(clientId: string): void {
    const now = Date.now();
    const windowMs = 60_000;
    const prev = (this.toolExecBuckets.get(clientId) || []).filter((ts) => now - ts < windowMs);
    prev.push(now);
    this.toolExecBuckets.set(clientId, prev);
  }

  public checkRateLimit(clientId: string, opts?: { kind?: 'protocol' | 'tool' }): RateLimitCheckResult {
    const cfg = this.getServerConfig();
    const now = Date.now();
    const windowMs = 60_000;
    const kind = opts?.kind || 'protocol';

    if (kind === 'tool') {
      // Tool invocations over HTTP already consumed 1 protocol slot; track tool executions separately for diagnostics
      this.recordToolExecutionSample(clientId);
      const proto = (this.protocolRateBuckets.get(clientId) || []).filter((ts) => now - ts < windowMs);
      const resetInSeconds = proto.length > 0 ? Math.max(1, Math.ceil((proto[0] + windowMs - now) / 1000)) : 0;
      return {
        clientId,
        used: proto.length,
        remaining: Math.max(0, cfg.rateLimitPerMin - proto.length),
        limit: cfg.rateLimitPerMin,
        resetInSeconds,
        rejectedCount: this.rejectedCounts.get(clientId) || 0,
      };
    }

    const prev = (this.protocolRateBuckets.get(clientId) || []).filter((ts) => now - ts < windowMs);
    if (prev.length >= cfg.rateLimitPerMin) {
      this.protocolRateBuckets.set(clientId, prev);
      const retryAfterSeconds = Math.max(1, Math.ceil((prev[0] + windowMs - now) / 1000));
      const nextRejected = (this.rejectedCounts.get(clientId) || 0) + 1;
      this.rejectedCounts.set(clientId, nextRejected);
      this.totalRateLimitViolations += 1;
      throw new McpAuthError(429, 'RATE_LIMITED', 'Request limit reached.', {
        retryAfterSeconds,
        used: prev.length,
        remaining: 0,
        limit: cfg.rateLimitPerMin,
        resetInSeconds: retryAfterSeconds,
        rejectedCount: nextRejected,
      });
    }
    prev.push(now);
    this.protocolRateBuckets.set(clientId, prev);
    const resetInSeconds = Math.max(1, Math.ceil((prev[0] + windowMs - now) / 1000));
    return {
      clientId,
      used: prev.length,
      remaining: Math.max(0, cfg.rateLimitPerMin - prev.length),
      limit: cfg.rateLimitPerMin,
      resetInSeconds,
      rejectedCount: this.rejectedCounts.get(clientId) || 0,
    };
  }

  public resetClientRateLimitBucketForTest(clientId?: string): void {
    if (clientId) {
      this.protocolRateBuckets.delete(clientId);
      this.toolExecBuckets.delete(clientId);
    } else {
      this.protocolRateBuckets.clear();
      this.toolExecBuckets.clear();
    }
  }

  public createSession(clientId: string, transport: McpTransportKind, remoteInfo = '', explicitId?: string): McpSessionRecord {
    const cfg = this.getServerConfig();
    const id = explicitId || newId();
    const ts = nowIso();
    const expiresAt = new Date(Date.now() + cfg.sessionTtlMinutes * 60_000).toISOString();
    this.db
      .prepare(
        `INSERT INTO mcp_sessions (id, client_id, transport, remote_info, created_at, last_seen_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at, expires_at = excluded.expires_at, revoked_at = NULL`
      )
      .run(id, clientId, transport, remoteInfo, ts, ts, expiresAt);
    this.bumpRevision();
    return this.getSession(id)!;
  }

  public getSession(sessionId: string): McpSessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT s.*, c.name as client_name
         FROM mcp_sessions s
         LEFT JOIN mcp_clients c ON c.id = s.client_id
         WHERE s.id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      clientId: String(row.client_id),
      clientName: row.client_name ? String(row.client_name) : undefined,
      transport: String(row.transport) as McpTransportKind,
      remoteInfo: String(row.remote_info || ''),
      createdAt: String(row.created_at),
      lastSeenAt: String(row.last_seen_at),
      expiresAt: String(row.expires_at),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    };
  }

  public assertValidSession(sessionId: string, expectedClientId?: string): McpSessionRecord {
    const sess = this.getSession(sessionId);
    if (!sess) {
      throw new McpAuthError(401, 'SESSION_NOT_FOUND', 'MCP session does not exist or has expired.');
    }
    if (sess.revokedAt) {
      throw new McpAuthError(401, 'SESSION_REVOKED', 'MCP session was revoked.');
    }
    if (Date.parse(sess.expiresAt) <= Date.now()) {
      this.revokeSession(sessionId);
      throw new McpAuthError(401, 'SESSION_EXPIRED', 'MCP session TTL has expired. Please reconnect.');
    }
    if (expectedClientId && sess.clientId !== expectedClientId) {
      throw new McpAuthError(403, 'SESSION_MISMATCH', 'MCP session belongs to a different client.');
    }
    const nowMs = Date.now();
    const lastTouch = this.lastSessionTouchMs.get(sessionId) || 0;
    if (nowMs - lastTouch >= 30_000) {
      this.lastSessionTouchMs.set(sessionId, nowMs);
      this.db.prepare('UPDATE mcp_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), sessionId);
    }
    return sess;
  }

  public listSessions(): McpSessionRecord[] {
    this.expireStaleSessionsAndApprovals();
    const rows = this.db
      .prepare(
        `SELECT s.*, c.name as client_name
         FROM mcp_sessions s
         LEFT JOIN mcp_clients c ON c.id = s.client_id
         ORDER BY s.last_seen_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      clientId: String(row.client_id),
      clientName: row.client_name ? String(row.client_name) : undefined,
      transport: String(row.transport) as McpTransportKind,
      remoteInfo: String(row.remote_info || ''),
      createdAt: String(row.created_at),
      lastSeenAt: String(row.last_seen_at),
      expiresAt: String(row.expires_at),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    }));
  }

  public revokeSession(sessionId: string): void {
    this.db
      .prepare('UPDATE mcp_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?')
      .run(nowIso(), sessionId);
    this.bumpRevision();
  }

  public revokeClientSessions(clientId: string): void {
    this.db
      .prepare('UPDATE mcp_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE client_id = ? AND revoked_at IS NULL')
      .run(nowIso(), clientId);
  }

  public revokeAllActiveSessions(_reason = 'revoked'): void {
    this.db
      .prepare('UPDATE mcp_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE revoked_at IS NULL')
      .run(nowIso());
  }

  public onAppLocked(): void {
    const ts = nowIso();
    // Immediately revoke all sessions belonging to clients that do NOT have explicit Trusted Locked-State Access.
    // Explicitly trusted clients (allow_while_locked = 1) remain re-verified live on every tool call.
    this.db
      .prepare(
        `UPDATE mcp_sessions
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE revoked_at IS NULL
           AND client_id NOT IN (
             SELECT id FROM mcp_clients WHERE status = 'active' AND allow_while_locked = 1
           )`
      )
      .run(ts);
    this.db
      .prepare(
        `UPDATE mcp_pending_approvals
         SET status = 'expired', resolved_at = ?, error_message = 'Invalidated when Procurator was locked'
         WHERE status IN ('pending', 'approved')`
      )
      .run(ts);
    this.tokenVerifyCache.clear();
    this.bumpRevision();
  }

  public expireStaleSessionsAndApprovals(): void {
    const ts = nowIso();
    this.db
      .prepare('UPDATE mcp_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at <= ?')
      .run(ts, ts);
    this.db
      .prepare(
        "UPDATE mcp_pending_approvals SET status = 'expired', resolved_at = ?, error_message = 'Approval request expired' WHERE status IN ('pending', 'approved') AND expires_at <= ?"
      )
      .run(ts, ts);
  }

  // ===========================================================================
  // 4. AUTHORIZATION ENGINE (DEFAULT-DENY, APP LOCK, SAFE NOTES HARD EXCLUSION)
  // ===========================================================================

  public isModuleActionAllowed(
    client: AuthenticatedMcpClient,
    module: McpModuleId | string,
    action: McpOperationId,
    targetScope?: TargetScopeContext
  ): { allowed: boolean; code?: string; reason?: string } {
    const cfg = this.getServerConfig();
    if (!cfg.enabled) {
      return { allowed: false, code: 'MCP_DISABLED', reason: 'Local MCP integration server is currently disabled.' };
    }
    if (isHardExcludedTarget(String(module))) {
      return {
        allowed: false,
        code: 'VAULT_ISOLATION',
        reason: 'Safe Notes, Vault attachments, PINs, recovery keys, and security credentials are permanently excluded from MCP.',
      };
    }
    if (client.status !== 'active') {
      return { allowed: false, code: 'CLIENT_REVOKED', reason: 'This MCP client credential has been revoked.' };
    }
    if (!this.security.isAppUnlockedState() && !client.allowWhileLocked) {
      return {
        allowed: false,
        code: 'APP_LOCKED',
        reason: 'Procurator is locked. Unlock Procurator locally or enable Trusted Locked-State Access for this client.',
      };
    }
    if (module === 'finance' && !client.financialOptIn) {
      return {
        allowed: false,
        code: 'FINANCE_OPT_IN_REQUIRED',
        reason: 'Finance access is denied by default. Enable explicit Finance opt-in for this MCP client in Settings.',
      };
    }
    const modPerms = client.permissions[module as McpModuleId];
    if (!modPerms || !modPerms[action]) {
      return {
        allowed: false,
        code: 'PERMISSION_DENIED',
        reason: `MCP client "${client.name}" lacks "${action}" permission on "${module}".`,
      };
    }

    if (targetScope?.subjectId && client.scopes.allowedSubjectIds && client.scopes.allowedSubjectIds.length > 0) {
      if (!client.scopes.allowedSubjectIds.includes(targetScope.subjectId)) {
        return {
          allowed: false,
          code: 'SCOPE_DENIED',
          reason: `Target subject "${targetScope.subjectId}" is outside this client's configured subject scope.`,
        };
      }
    }
    if (targetScope?.projectId && client.scopes.allowedProjectIds && client.scopes.allowedProjectIds.length > 0) {
      if (!client.scopes.allowedProjectIds.includes(targetScope.projectId)) {
        return {
          allowed: false,
          code: 'SCOPE_DENIED',
          reason: `Target project "${targetScope.projectId}" is outside this client's configured project scope.`,
        };
      }
    }
    if (
      targetScope?.folderId !== undefined &&
      client.scopes.allowedFolderIds &&
      client.scopes.allowedFolderIds.length > 0
    ) {
      if (!targetScope.folderId || !client.scopes.allowedFolderIds.includes(targetScope.folderId)) {
        return {
          allowed: false,
          code: 'SCOPE_DENIED',
          reason: `Target folder "${targetScope.folderId ?? 'unfiled'}" is outside this client's configured note folder scope.`,
        };
      }
    }

    return { allowed: true };
  }

  public assertAuthorized(
    client: AuthenticatedMcpClient,
    module: McpModuleId | string,
    action: McpOperationId,
    targetScope?: TargetScopeContext
  ): void {
    // Re-read fresh client state from DB so live permission changes apply immediately even on open sessions
    const fresh = this.getAuthenticatedClientById(client.id) || client;
    const check = this.isModuleActionAllowed(fresh, module, action, targetScope);
    if (!check.allowed) {
      const status =
        check.code === 'APP_LOCKED'
          ? 423
          : check.code === 'MCP_DISABLED'
          ? 503
          : check.code === 'CLIENT_REVOKED'
          ? 401
          : 403;
      throw new McpAuthError(status, check.code || 'PERMISSION_DENIED', check.reason || 'Access denied.');
    }
  }

  // ===========================================================================
  // 5. AUDIT LOGGING, RETENTION & REDACTED CLIENT SNIPPETS
  // ===========================================================================

  public recordAudit(entry: {
    requestId?: string;
    clientId?: string | null;
    clientName: string;
    module: string;
    action: string;
    toolName?: string;
    decision: McpAuditLogEntry['decision'];
    summary: string;
    affectedIds?: string[];
    approvalId?: string | null;
    approvalState?: string | null;
    errorCategory?: string | null;
    transport?: string;
    durationMs?: number | null;
  }): McpAuditLogEntry {
    const id = newId();
    const requestId = entry.requestId || newId();
    const createdAt = nowIso();
    const affectedIds = Array.isArray(entry.affectedIds) ? entry.affectedIds : [];
    this.db
      .prepare(
        `INSERT INTO ai_audit_logs (
          id, request_id, client_id, client_name, module, action, tool_name,
          decision, summary, affected_ids_json, approval_id, approval_state,
          error_category, transport, duration_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        requestId,
        entry.clientId || null,
        entry.clientName || 'MCP Client',
        entry.module || 'unknown',
        entry.action || 'read',
        entry.toolName || '',
        entry.decision,
        entry.summary,
        JSON.stringify(affectedIds),
        entry.approvalId || null,
        entry.approvalState || null,
        entry.errorCategory || null,
        entry.transport || 'http',
        entry.durationMs ?? null,
        createdAt
      );
    const isOk = entry.decision === 'ALLOWED' || entry.decision === 'APPROVED' || entry.decision === 'PENDING_APPROVAL';
    this.recordDiagnosticsSample({
      ok: isOk,
      durationMs: entry.durationMs ?? null,
      toolName: entry.toolName || null,
      code: isOk ? null : entry.errorCategory || entry.decision,
      message: isOk ? null : entry.summary,
      clientId: entry.clientId || null,
      clientName: entry.clientName || null,
    });
    this.bumpRevision();
    return {
      id,
      requestId,
      clientId: entry.clientId || null,
      clientName: entry.clientName || 'MCP Client',
      module: entry.module || 'unknown',
      action: entry.action || 'read',
      toolName: entry.toolName || '',
      decision: entry.decision,
      summary: entry.summary,
      affectedIds,
      approvalId: entry.approvalId || null,
      approvalState: entry.approvalState || null,
      errorCategory: entry.errorCategory || null,
      transport: entry.transport || 'http',
      durationMs: entry.durationMs ?? null,
      createdAt,
    };
  }

  public listAuditLogs(filters?: {
    search?: string;
    decision?: string;
    clientId?: string;
    module?: string;
    limit?: number;
  }): McpAuditLogEntry[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.decision && filters.decision !== 'all') {
      clauses.push('decision = ?');
      params.push(filters.decision);
    }
    if (filters?.clientId && filters.clientId !== 'all') {
      clauses.push('client_id = ?');
      params.push(filters.clientId);
    }
    if (filters?.module && filters.module !== 'all') {
      clauses.push('module = ?');
      params.push(filters.module);
    }
    if (filters?.search && filters.search.trim()) {
      const like = `%${filters.search.trim().toLowerCase()}%`;
      clauses.push('(LOWER(client_name) LIKE ? OR LOWER(tool_name) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(module) LIKE ?)');
      params.push(like, like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, Number(filters?.limit || 150)));
    const rows = this.db
      .prepare(`SELECT * FROM ai_audit_logs ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      requestId: String(r.request_id || r.id),
      clientId: r.client_id ? String(r.client_id) : null,
      clientName: String(r.client_name || 'MCP Client'),
      module: String(r.module || ''),
      action: String(r.action || ''),
      toolName: String(r.tool_name || ''),
      decision: String(r.decision || 'DENIED') as McpAuditLogEntry['decision'],
      summary: String(r.summary || ''),
      affectedIds: parseJsonSafe<string[]>(String(r.affected_ids_json || '[]'), []),
      approvalId: r.approval_id ? String(r.approval_id) : null,
      approvalState: r.approval_state ? String(r.approval_state) : null,
      errorCategory: r.error_category ? String(r.error_category) : null,
      transport: String(r.transport || 'http'),
      durationMs: r.duration_ms !== null && r.duration_ms !== undefined ? Number(r.duration_ms) : null,
      createdAt: String(r.created_at),
    }));
  }

  public purgeAuditLogs(olderThanDays?: number): { deletedCount: number } {
    const days = olderThanDays ?? this.getServerConfig().auditRetentionDays;
    if (days <= 0) {
      const res = this.db.prepare('DELETE FROM ai_audit_logs').run();
      this.bumpRevision();
      return { deletedCount: Number(res.changes || 0) };
    }
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const res = this.db.prepare('DELETE FROM ai_audit_logs WHERE created_at < ?').run(cutoff);
    this.bumpRevision();
    return { deletedCount: Number(res.changes || 0) };
  }

  public getClientConfigSnippets(clientId: string): {
    client: McpClientPublic;
    claudeDesktopStdio: Record<string, unknown>;
    cursorStdio: Record<string, unknown>;
    vscodeMcp: Record<string, unknown>;
    genericStreamableHttp: Record<string, unknown>;
    violetCompactHttp: Record<string, unknown>;
    notes: string[];
  } {
    const client = this.getClientPublic(clientId);
    if (!client) {
      throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
    }
    const cfg = this.getServerConfig();
    const port = Number(process.env.PORT || cfg.httpPort || 3000);
    const httpUrl = `http://${cfg.httpHost}:${port}/api/mcp`;
    const compactUrl = `${httpUrl}?discovery=compact`;
    const workspaceRoot = process.cwd();
    const tsxBin = path.resolve(workspaceRoot, 'node_modules', '.bin', 'tsx');
    const stdioEntry = path.resolve(workspaceRoot, 'src', 'mcp', 'stdio.ts');
    const tokenPlaceholder = `<PASTE_${client.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_TOKEN_HERE>`;

    return {
      client,
      claudeDesktopStdio: {
        mcpServers: {
          procurator: {
            command: tsxBin,
            args: [stdioEntry],
            env: {
              PROCURATOR_MCP_TOKEN: tokenPlaceholder,
              PROCURATOR_SERVER_URL: `http://${cfg.httpHost}:${port}`,
            },
          },
        },
      },
      cursorStdio: {
        mcpServers: {
          procurator: {
            command: tsxBin,
            args: [stdioEntry],
            env: {
              PROCURATOR_MCP_TOKEN: tokenPlaceholder,
              PROCURATOR_SERVER_URL: `http://${cfg.httpHost}:${port}`,
            },
          },
        },
      },
      vscodeMcp: {
        servers: {
          procurator: {
            type: 'http',
            url: httpUrl,
            headers: {
              Authorization: `Bearer ${tokenPlaceholder}`,
            },
          },
        },
      },
      genericStreamableHttp: {
        transport: 'streamable-http',
        url: httpUrl,
        headers: {
          Authorization: `Bearer ${tokenPlaceholder}`,
          Accept: 'application/json, text/event-stream',
        },
      },
      violetCompactHttp: {
        transport: 'streamable-http',
        url: compactUrl,
        headers: {
          Authorization: `Bearer ${tokenPlaceholder}`,
          Accept: 'application/json, text/event-stream',
          'X-MCP-Discovery': 'compact',
        },
      },
      notes: [
        'Client secret tokens are shown only once at creation or rotation and are intentionally redacted in configuration snippets.',
        'For small-context local models (Violet / Qwen3.5-2B 4096 tokens), use violetCompactHttp (?discovery=compact) and call discover_tools + get_tool_schema on demand.',
        'Store the bearer token in the PROCURATOR_MCP_TOKEN environment variable rather than hardcoding it in Python source files.',
        'Safe Notes, Vault attachments, PINs, recovery keys, and security configuration are permanently excluded from MCP.',
      ],
    };
  }
}
