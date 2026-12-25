import crypto from 'node:crypto';
import type {
  McpApprovalPreview,
  McpApprovalStatus,
  McpModuleId,
  McpOperationId,
  McpPendingApproval,
} from '../shared/mcpTypes';
import { newId, nowIso, ProcuratorDatabase } from './db';
import { McpAuthError, McpAuthService, type AuthenticatedMcpClient } from './mcpAuthService';
import { SecurityService } from './securityService';

export function canonicalizeJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = canonicalizeJson(v);
    }
  }
  return sorted;
}

export function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalizeJson(value));
}

export function hashCanonicalArgs(canonicalJsonStr: string): string {
  return crypto.createHash('sha256').update(canonicalJsonStr).digest('hex');
}

export type ApprovalExecutorFn = (params: {
  client: AuthenticatedMcpClient;
  toolName: string;
  args: Record<string, unknown>;
  expectedVersions: Record<string, string | number | null>;
}) => Promise<{
  result: unknown;
  affectedIds: string[];
  summary: string;
}>;

export type VersionVerifierFn = (
  expectedVersions: Record<string, string | number | null>
) => void;

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class McpApprovalService {
  private store: ProcuratorDatabase;
  private auth: McpAuthService;
  private security: SecurityService;
  private executors = new Map<string, ApprovalExecutorFn>();
  private versionVerifiers = new Map<string, VersionVerifierFn>();

  constructor(store: ProcuratorDatabase, auth: McpAuthService, security: SecurityService) {
    this.store = store;
    this.auth = auth;
    this.security = security;
  }

  private get db() {
    return this.store.db;
  }

  public registerExecutor(
    toolName: string,
    executor: ApprovalExecutorFn,
    verifier?: VersionVerifierFn
  ): void {
    this.executors.set(toolName, executor);
    if (verifier) {
      this.versionVerifiers.set(toolName, verifier);
    }
  }

  private mapRow(r: Record<string, unknown>): McpPendingApproval {
    const rawOp = String(r.operation || 'update');
    const parsedPreview = parseJsonSafe<McpApprovalPreview>(String(r.preview_json || '{}'), {
      actionSummary: String(r.summary || ''),
      module: String(r.module) as McpModuleId,
      operation: 'update',
      affectedRecords: [],
      before: null,
      after: null,
      affectedLinks: [],
      sideEffects: [],
    });
    const affectedRecords = Array.isArray(parsedPreview.affectedRecords) ? parsedPreview.affectedRecords : [];
    const sideEffects = Array.isArray(parsedPreview.sideEffects) ? parsedPreview.sideEffects : [];
    const enrichedPreview: McpApprovalPreview = {
      ...parsedPreview,
      affectedRecords,
      sideEffects,
      affectedCount:
        typeof parsedPreview.affectedCount === 'number'
          ? parsedPreview.affectedCount
          : Math.max(1, affectedRecords.length),
      consequences:
        Array.isArray(parsedPreview.consequences) && parsedPreview.consequences.length > 0
          ? parsedPreview.consequences
          : sideEffects.length > 0
          ? sideEffects
          : rawOp === 'delete'
          ? ['Record is moved out of active views into Recycle Bin.']
          : ['Record state will be updated in Procurator workspace.'],
      reversibility:
        parsedPreview.reversibility ||
        (rawOp === 'delete'
          ? 'Reversible — Moved to Recycle Bin (recoverable via Restore)'
          : rawOp === 'restore'
          ? 'Reversible — Moves item from Recycle Bin back to active workspace'
          : rawOp === 'purchase'
          ? 'Recorded as linked ledger expense & inventory update (soft-deletable)'
          : 'Reversible — Can be edited or undone in workspace history'),
    };
    return {
      id: String(r.id),
      clientId: String(r.client_id),
      clientName: r.client_name ? String(r.client_name) : undefined,
      sessionId: r.session_id ? String(r.session_id) : null,
      toolName: String(r.tool_name),
      module: String(r.module) as McpModuleId,
      operation: rawOp,
      summary: String(r.summary),
      argsHash: String(r.args_hash),
      canonicalArgs: parseJsonSafe<Record<string, unknown>>(String(r.canonical_args_json || '{}'), {}),
      preview: enrichedPreview,
      expectedVersions: parseJsonSafe<Record<string, string | number | null>>(
        String(r.expected_versions_json || '{}'),
        {}
      ),
      status: String(r.status || 'pending') as McpApprovalStatus,
      expiresAt: String(r.expires_at),
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      result: r.result_json ? parseJsonSafe(String(r.result_json), null) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
    };
  }

  public createPendingApproval(input: {
    clientId: string;
    clientName: string;
    sessionId: string | null;
    toolName: string;
    module: McpModuleId;
    operation: McpApprovalPreview['operation'];
    summary: string;
    args: Record<string, unknown>;
    preview: McpApprovalPreview;
    expectedVersions: Record<string, string | number | null>;
    ttlMinutes?: number;
  }): { approval: McpPendingApproval; nonce: string } {
    this.auth.expireStaleSessionsAndApprovals();

    // Strip any untrusted caller-supplied approval/confirmation fields before hashing canonical arguments
    const cleanArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input.args)) {
      if (k === 'approvalId' || k === 'approvalNonce' || k === 'approved' || k === 'confirm' || k === 'userApproved') {
        continue;
      }
      cleanArgs[k] = v;
    }

    const canonicalStr = canonicalStringify(cleanArgs);
    const argsHash = hashCanonicalArgs(canonicalStr);
    const id = newId();
    const nonce = crypto.randomBytes(24).toString('hex');
    const ts = nowIso();
    const ttlMin = Math.max(1, Math.min(60, input.ttlMinutes ?? 15));
    const expiresAt = new Date(Date.now() + ttlMin * 60_000).toISOString();

    this.db
      .prepare(
        `INSERT INTO mcp_pending_approvals (
          id, client_id, session_id, tool_name, module, operation, summary,
          canonical_args_json, args_hash, preview_json, expected_versions_json,
          nonce, status, expires_at, created_at, resolved_at, result_json, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL, NULL)`
      )
      .run(
        id,
        input.clientId,
        input.sessionId,
        input.toolName,
        input.module,
        input.operation,
        input.summary,
        canonicalStr,
        argsHash,
        JSON.stringify(input.preview),
        JSON.stringify(input.expectedVersions),
        nonce,
        expiresAt,
        ts
      );

    // Emit local Notification Centre entry so user is alerted anywhere in Procurator
    try {
      this.db
        .prepare(
          `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
           VALUES (?, ?, ?, 'mcp_approval', 'settings', 0, 0, NULL, ?)`
        )
        .run(
          newId(),
          `MCP Approval Requested: ${input.clientName}`,
          `${input.summary} (ID: ${id.slice(0, 8)}…)`,
          ts
        );
    } catch {
      // ignore non-critical notification write errors
    }

    this.auth.bumpRevision();
    const row = this.db
      .prepare(
        `SELECT a.*, c.name as client_name
         FROM mcp_pending_approvals a
         LEFT JOIN mcp_clients c ON c.id = a.client_id
         WHERE a.id = ?`
      )
      .get(id) as Record<string, unknown>;
    return {
      approval: this.mapRow(row),
      nonce,
    };
  }

  public listApprovals(statusFilter?: string): McpPendingApproval[] {
    this.auth.expireStaleSessionsAndApprovals();
    const rows =
      statusFilter && statusFilter !== 'all'
        ? (this.db
            .prepare(
              `SELECT a.*, c.name as client_name
               FROM mcp_pending_approvals a
               LEFT JOIN mcp_clients c ON c.id = a.client_id
               WHERE a.status = ?
               ORDER BY a.created_at DESC
               LIMIT 100`
            )
            .all(statusFilter) as Array<Record<string, unknown>>)
        : (this.db
            .prepare(
              `SELECT a.*, c.name as client_name
               FROM mcp_pending_approvals a
               LEFT JOIN mcp_clients c ON c.id = a.client_id
               ORDER BY CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END, a.created_at DESC
               LIMIT 100`
            )
            .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapRow(r));
  }

  public getApprovalStatusForClient(approvalId: string, clientId: string): McpPendingApproval {
    this.auth.expireStaleSessionsAndApprovals();
    const row = this.db
      .prepare(
        `SELECT a.*, c.name as client_name
         FROM mcp_pending_approvals a
         LEFT JOIN mcp_clients c ON c.id = a.client_id
         WHERE a.id = ?`
      )
      .get(approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new McpAuthError(404, 'NOT_FOUND', 'Approval request not found.');
    }
    if (String(row.client_id) !== clientId) {
      throw new McpAuthError(403, 'CLIENT_MISMATCH', 'Approval request belongs to a different MCP client.');
    }
    return this.mapRow(row);
  }

  private assertVersionsMatch(toolName: string, expectedVersions: Record<string, string | number | null>): void {
    const verifier = this.versionVerifiers.get(toolName);
    if (verifier) {
      verifier(expectedVersions);
    }
  }

  /**
   * Trusted Local UI approval -> checks App Lock, client authorization, expiry, and record versions,
   * then executes atomically and marks the approval 'consumed'.
   */
  public async approveAndExecuteFromUi(approvalId: string, options?: { approveOnly?: boolean }): Promise<McpPendingApproval> {
    this.auth.expireStaleSessionsAndApprovals();
    if (!this.security.isAppUnlockedState()) {
      throw new McpAuthError(423, 'APP_LOCKED', 'Cannot approve MCP action while Procurator is locked.');
    }
    const row = this.db
      .prepare('SELECT * FROM mcp_pending_approvals WHERE id = ?')
      .get(approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new McpAuthError(404, 'NOT_FOUND', 'Approval request not found.');
    }
    const status = String(row.status);
    if (status === 'consumed') {
      throw new McpAuthError(409, 'ALREADY_EXECUTED', 'This approval request has already been executed.');
    }
    if (status !== 'pending') {
      throw new McpAuthError(409, 'APPROVAL_NOT_PENDING', `Approval request is "${status}" and cannot be approved.`);
    }
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      this.db
        .prepare("UPDATE mcp_pending_approvals SET status = 'expired', resolved_at = ? WHERE id = ?")
        .run(nowIso(), approvalId);
      throw new McpAuthError(409, 'APPROVAL_EXPIRED', 'Approval request has expired.');
    }

    const client = this.auth.getAuthenticatedClientById(String(row.client_id));
    if (!client || client.status !== 'active') {
      throw new McpAuthError(403, 'CLIENT_REVOKED', 'Client is revoked or no longer active.');
    }

    const actionVerb: McpOperationId =
      row.operation === 'create' || row.operation === 'purchase'
        ? 'create'
        : row.operation === 'delete'
        ? 'delete'
        : row.operation === 'restore'
        ? 'restore'
        : 'update';
    this.auth.assertAuthorized(client, String(row.module), actionVerb);

    const expectedVersions = parseJsonSafe<Record<string, string | number | null>>(
      String(row.expected_versions_json || '{}'),
      {}
    );
    const toolName = String(row.tool_name);
    const args = parseJsonSafe<Record<string, unknown>>(String(row.canonical_args_json || '{}'), {});

    // Verify expected versions haven't drifted since preview generation
    try {
      this.assertVersionsMatch(toolName, expectedVersions);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare("UPDATE mcp_pending_approvals SET status = 'expired', resolved_at = ?, error_message = ? WHERE id = ?")
        .run(nowIso(), msg, approvalId);
      this.auth.bumpRevision();
      throw err;
    }

    if (options?.approveOnly) {
      this.db
        .prepare("UPDATE mcp_pending_approvals SET status = 'approved', resolved_at = ? WHERE id = ?")
        .run(nowIso(), approvalId);
      this.auth.recordAudit({
        clientId: client.id,
        clientName: client.name,
        module: String(row.module),
        action: actionVerb,
        toolName,
        decision: 'APPROVED',
        summary: `User approved pending MCP action "${String(row.summary)}" (awaiting nonce execution)`,
        approvalId,
        approvalState: 'approved',
        transport: 'ui',
      });
      this.auth.bumpRevision();
      return this.getApprovalStatusForClient(approvalId, client.id);
    }

    const executor = this.executors.get(toolName);
    if (!executor) {
      throw new McpAuthError(500, 'MISSING_EXECUTOR', `No approval executor registered for tool "${toolName}".`);
    }

    const startMs = Date.now();
    try {
      const execRes = await executor({ client, toolName, args, expectedVersions });
      const ts = nowIso();
      this.db
        .prepare(
          "UPDATE mcp_pending_approvals SET status = 'consumed', resolved_at = ?, result_json = ?, error_message = NULL WHERE id = ?"
        )
        .run(ts, JSON.stringify(execRes.result), approvalId);

      this.auth.recordAudit({
        clientId: client.id,
        clientName: client.name,
        module: String(row.module),
        action: actionVerb,
        toolName,
        decision: 'APPROVED',
        summary: `Approved & committed: ${execRes.summary}`,
        affectedIds: execRes.affectedIds,
        approvalId,
        approvalState: 'consumed',
        transport: 'ui',
        durationMs: Date.now() - startMs,
      });
      this.auth.bumpRevision();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare("UPDATE mcp_pending_approvals SET error_message = ? WHERE id = ?")
        .run(msg, approvalId);
      this.auth.recordAudit({
        clientId: client.id,
        clientName: client.name,
        module: String(row.module),
        action: actionVerb,
        toolName,
        decision: 'ERROR',
        summary: `Approved execution failed: ${msg}`,
        approvalId,
        approvalState: 'failed',
        errorCategory: err instanceof McpAuthError ? err.code : 'EXECUTION_ERROR',
        transport: 'ui',
        durationMs: Date.now() - startMs,
      });
      this.auth.bumpRevision();
      throw err;
    }

    return this.getApprovalStatusForClient(approvalId, client.id);
  }

  /**
   * Optional explicit retry path for MCP clients using an already-approved approvalId + one-time nonce.
   * Strictly enforces:
   * - status === 'approved' (never 'pending' or 'consumed')
   * - exact client match
   * - exact canonical arguments hash match (rejects tampered args)
   * - constant-time nonce match (prevents replay)
   * - non-expired TTL & App Lock unlocked
   * - unchanged expected record versions (rejects stale records)
   */
  public verifyAndConsumeApprovedRetry(params: {
    approvalId: string;
    approvalNonce: string;
    client: AuthenticatedMcpClient;
    toolName: string;
    args: Record<string, unknown>;
  }): { approval: McpPendingApproval; expectedVersions: Record<string, string | number | null> } {
    this.auth.expireStaleSessionsAndApprovals();
    if (!this.security.isAppUnlockedState()) {
      throw new McpAuthError(423, 'APP_LOCKED', 'Procurator is locked.');
    }
    const row = this.db
      .prepare('SELECT * FROM mcp_pending_approvals WHERE id = ?')
      .get(params.approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new McpAuthError(404, 'APPROVAL_NOT_FOUND', 'Approval ID does not exist.');
    }
    if (String(row.client_id) !== params.client.id) {
      throw new McpAuthError(403, 'APPROVAL_CLIENT_MISMATCH', 'Approval belongs to another MCP client.');
    }
    if (String(row.tool_name) !== params.toolName) {
      throw new McpAuthError(403, 'APPROVAL_TOOL_MISMATCH', 'Approval was issued for a different tool.');
    }
    const status = String(row.status);
    if (status === 'consumed') {
      throw new McpAuthError(409, 'NONCE_REPLAYED', 'This approval one-time nonce has already been consumed.');
    }
    if (status === 'rejected' || status === 'cancelled') {
      throw new McpAuthError(403, 'APPROVAL_DENIED', `Approval request was ${status} by the user.`);
    }
    if (status === 'expired' || Date.parse(String(row.expires_at)) <= Date.now()) {
      this.db
        .prepare("UPDATE mcp_pending_approvals SET status = 'expired', resolved_at = ? WHERE id = ?")
        .run(nowIso(), params.approvalId);
      throw new McpAuthError(409, 'APPROVAL_EXPIRED', 'Approval request has expired.');
    }
    if (status !== 'approved') {
      throw new McpAuthError(
        403,
        'APPROVAL_REQUIRED',
        'Approval has not yet been granted by the user inside Procurator UI.'
      );
    }

    const storedNonce = Buffer.from(String(row.nonce || ''), 'utf8');
    const providedNonce = Buffer.from(String(params.approvalNonce || ''), 'utf8');
    if (storedNonce.length === 0 || storedNonce.length !== providedNonce.length || !crypto.timingSafeEqual(storedNonce, providedNonce)) {
      throw new McpAuthError(403, 'INVALID_NONCE', 'Invalid approval one-time nonce.');
    }

    const cleanArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params.args)) {
      if (k === 'approvalId' || k === 'approvalNonce' || k === 'approved' || k === 'confirm' || k === 'userApproved') {
        continue;
      }
      cleanArgs[k] = v;
    }
    const providedHash = hashCanonicalArgs(canonicalStringify(cleanArgs));
    if (providedHash !== String(row.args_hash)) {
      throw new McpAuthError(
        409,
        'APPROVAL_ARGS_MISMATCH',
        'Arguments differ from the approved preview. Re-submit for fresh user approval.'
      );
    }

    const expectedVersions = parseJsonSafe<Record<string, string | number | null>>(
      String(row.expected_versions_json || '{}'),
      {}
    );
    this.assertVersionsMatch(params.toolName, expectedVersions);

    const claim = this.db
      .prepare(
        "UPDATE mcp_pending_approvals SET status = 'consumed', resolved_at = ? WHERE id = ? AND status = 'approved'"
      )
      .run(nowIso(), params.approvalId);
    if (Number(claim.changes || 0) !== 1) {
      throw new McpAuthError(409, 'NONCE_REPLAYED', 'Approval nonce was already consumed.');
    }
    this.auth.bumpRevision();

    return {
      approval: this.getApprovalStatusForClient(params.approvalId, params.client.id),
      expectedVersions,
    };
  }

  public recordConsumedApprovalResult(approvalId: string, result: unknown): void {
    this.db
      .prepare('UPDATE mcp_pending_approvals SET result_json = ? WHERE id = ?')
      .run(JSON.stringify(result), approvalId);
  }

  public getApprovalNonceForUiTestOnly(approvalId: string): string | null {
    const row = this.db
      .prepare('SELECT nonce FROM mcp_pending_approvals WHERE id = ?')
      .get(approvalId) as { nonce: string } | undefined;
    return row ? String(row.nonce) : null;
  }

  public rejectApproval(approvalId: string, reason = 'Rejected by user in Procurator UI'): McpPendingApproval {
    const row = this.db
      .prepare('SELECT * FROM mcp_pending_approvals WHERE id = ?')
      .get(approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new McpAuthError(404, 'NOT_FOUND', 'Approval request not found.');
    }
    if (String(row.status) !== 'pending' && String(row.status) !== 'approved') {
      throw new McpAuthError(409, 'APPROVAL_NOT_PENDING', `Cannot reject approval in status "${String(row.status)}".`);
    }
    const ts = nowIso();
    this.db
      .prepare("UPDATE mcp_pending_approvals SET status = 'rejected', resolved_at = ?, error_message = ? WHERE id = ?")
      .run(ts, reason, approvalId);

    const client = this.auth.getClientPublic(String(row.client_id));
    this.auth.recordAudit({
      clientId: String(row.client_id),
      clientName: client?.name || 'MCP Client',
      module: String(row.module),
      action: String(row.operation),
      toolName: String(row.tool_name),
      decision: 'REJECTED',
      summary: `User rejected MCP request: ${String(row.summary)}`,
      approvalId,
      approvalState: 'rejected',
      transport: 'ui',
    });
    this.auth.bumpRevision();
    const updated = this.db
      .prepare(
        `SELECT a.*, c.name as client_name
         FROM mcp_pending_approvals a
         LEFT JOIN mcp_clients c ON c.id = a.client_id
         WHERE a.id = ?`
      )
      .get(approvalId) as Record<string, unknown>;
    return this.mapRow(updated);
  }

  public cancelApproval(approvalId: string, clientId?: string): McpPendingApproval {
    const row = this.db
      .prepare('SELECT * FROM mcp_pending_approvals WHERE id = ?')
      .get(approvalId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new McpAuthError(404, 'NOT_FOUND', 'Approval request not found.');
    }
    if (clientId && String(row.client_id) !== clientId) {
      throw new McpAuthError(403, 'CLIENT_MISMATCH', 'Cannot cancel another client approval request.');
    }
    if (String(row.status) !== 'pending' && String(row.status) !== 'approved') {
      throw new McpAuthError(409, 'APPROVAL_NOT_PENDING', `Cannot cancel approval in status "${String(row.status)}".`);
    }
    this.db
      .prepare("UPDATE mcp_pending_approvals SET status = 'cancelled', resolved_at = ?, error_message = 'Cancelled' WHERE id = ?")
      .run(nowIso(), approvalId);
    this.auth.bumpRevision();
    const updated = this.db
      .prepare(
        `SELECT a.*, c.name as client_name
         FROM mcp_pending_approvals a
         LEFT JOIN mcp_clients c ON c.id = a.client_id
         WHERE a.id = ?`
      )
      .get(approvalId) as Record<string, unknown>;
    return this.mapRow(updated);
  }
}
