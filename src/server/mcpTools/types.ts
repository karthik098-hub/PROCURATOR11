import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { newId, nowIso, ProcuratorDatabase } from '../db';
import { McpApprovalService } from '../mcpApprovalService';
import {
  McpAuthError,
  McpAuthService,
  type AuthenticatedMcpClient,
  type TargetScopeContext,
} from '../mcpAuthService';
import type {
  McpApprovalPreview,
  McpModuleId,
  McpOperationId,
  McpToolCategory,
  McpTransportKind,
} from '../../shared/mcpTypes';
import type { BatchLogFn } from '../deletionService';

import type { OperationOrigin } from '../operationCoordinator';

export interface McpToolExecutionContext {
  client: AuthenticatedMcpClient;
  sessionId: string | null;
  transport: McpTransportKind;
  requestId: string;
  operationId?: string;
  origin?: OperationOrigin;
}

export interface McpToolRuntime {
  store: ProcuratorDatabase;
  db: DatabaseSync;
  auth: McpAuthService;
  approvals: McpApprovalService;
  logChange: BatchLogFn;
  recordProgressSnapshot: (
    entityType: 'academic_unit' | 'learning_item' | 'project' | 'future_plan' | 'habit',
    entityId: string,
    parentId: string | null,
    entityLabel: string,
    metricName: string,
    previousValue: string | null,
    newValue: string,
    source?: string
  ) => void;
  getPreferences: () => { currency?: string; firstDayOfWeek?: string; revisionDefaultOffsets?: number[]; revisionEligibleDays?: number[] };
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  module: McpModuleId;
  action: McpOperationId;
  category?: McpToolCategory;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  requiresApproval?: boolean;
  requiresFinanceOptIn?: boolean;
  /** Additional module/action requirements (e.g. purchase_component requires inventory.create + finance.create) */
  extraRequirements?: Array<{ module: McpModuleId; action: McpOperationId }>;
  /** Always exposed to any authenticated active client (e.g. check_approval_status, cancel_approval, discover_tools) */
  anyAuthenticatedClient?: boolean;
  inputShape: z.ZodRawShape;
  handler: (
    args: Record<string, unknown>,
    ctx: McpToolExecutionContext,
    rt: McpToolRuntime
  ) => Promise<{
    data: unknown;
    affectedIds?: string[];
    auditSummary?: string;
    approvalId?: string | null;
    approvalState?: string | null;
  }>;
}

const MODULE_DEFAULT_CATEGORY: Record<McpModuleId, McpToolCategory> = {
  tasks: 'tasks',
  planner: 'calendar',
  events: 'calendar',
  reminders: 'reminders',
  notes: 'notes',
  study_hub: 'study_hub',
  files: 'files',
  sessions: 'sessions',
  revisions: 'revisions',
  projects: 'projects',
  learning: 'learning',
  future_plans: 'future_plans',
  inventory: 'inventory',
  resources: 'resources',
  finance: 'finance',
  analytics: 'analytics',
  global: 'system',
};

export function resolveToolCategory(tool: Pick<McpToolDefinition, 'module' | 'category'>): McpToolCategory {
  return tool.category || MODULE_DEFAULT_CATEGORY[tool.module] || 'system';
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function clampLimit(raw: unknown, def = 50, max = 100): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(max, Math.floor(n));
}

export function clampOffset(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

/**
 * Shared ambiguous-match detector: resolves an array of candidates matched by query/title.
 * - 0 matches -> throws 404 NOT_FOUND
 * - 1 match -> returns that single authoritative record
 * - >1 matches -> NEVER guesses; throws 409 AMBIGUOUS_MATCH with structured candidate summaries so Violet can ask the user!
 */
export function resolveSingleCandidateOrThrowAmbiguity<T extends { id: string }>(
  matches: T[],
  entityLabel: string,
  query: string,
  summarize: (item: T) => Record<string, unknown>
): T {
  if (matches.length === 0) {
    throw new McpAuthError(404, 'NOT_FOUND', `No matching ${entityLabel} found for "${query}".`);
  }
  if (matches.length > 1) {
    const candidates = matches.slice(0, 10).map(summarize);
    throw new McpAuthError(
      409,
      'AMBIGUOUS_MATCH',
      `Multiple ${entityLabel} records (${matches.length}) matched "${query}". Clarify with the exact record id before modifying.`,
      {
        ambiguous: true,
        entityType: entityLabel,
        query,
        candidateCount: matches.length,
        candidates,
      }
    );
  }
  return matches[0];
}

export function createLogChangeHelper(db: DatabaseSync): BatchLogFn {
  return (
    moduleName: string,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
    beforeObj: unknown = null,
    afterObj: unknown = null,
    reversible = true,
    batchId: string | null = null
  ): string => {
    const id = newId();
    db.prepare(
      `INSERT INTO change_history (id, module, action, entity_type, entity_id, summary, before_json, after_json, reversible, undone, created_at, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      moduleName,
      action,
      entityType,
      entityId,
      summary,
      beforeObj ? JSON.stringify(beforeObj) : null,
      afterObj ? JSON.stringify(afterObj) : null,
      reversible ? 1 : 0,
      nowIso(),
      batchId
    );
    db.prepare(
      `DELETE FROM change_history WHERE id NOT IN (SELECT id FROM change_history ORDER BY created_at DESC LIMIT 100)`
    ).run();
    return id;
  };
}

export function createProgressSnapshotHelper(db: DatabaseSync) {
  return (
    entityType: 'academic_unit' | 'learning_item' | 'project' | 'future_plan' | 'habit',
    entityId: string,
    parentId: string | null,
    entityLabel: string,
    metricName: string,
    previousValue: string | null,
    newValue: string,
    source = 'mcp'
  ) => {
    if (previousValue === newValue) return;
    db.prepare(
      `INSERT INTO progress_history_snapshots (
        id, entity_type, entity_id, parent_id, entity_label, metric_name, previous_value, new_value, source, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      entityType,
      entityId,
      parentId,
      entityLabel,
      metricName,
      previousValue,
      newValue,
      source,
      nowIso()
    );
  };
}

export function assertScopeAllowed(
  rt: McpToolRuntime,
  client: AuthenticatedMcpClient,
  module: McpModuleId,
  action: McpOperationId,
  scope?: TargetScopeContext
): void {
  rt.auth.assertAuthorized(client, module, action, scope);
}

/**
 * Wraps an approval-gated tool mutation.
 * - If caller supplies `approvalId` + `approvalNonce`, verifies via `verifyAndConsumeApprovedRetry` and executes!
 * - Otherwise NEVER commits immediately (even if caller passes `approved: true` or `confirm: true`) —
 *   instead creates a `mcp_pending_approvals` row with preview + expected versions and returns `approval_required`.
 */
export async function handleApprovalGatedTool(params: {
  rt: McpToolRuntime;
  ctx: McpToolExecutionContext;
  toolName: string;
  module: McpModuleId;
  operation: McpApprovalPreview['operation'];
  args: Record<string, unknown>;
  buildPreview: () => {
    summary: string;
    preview: McpApprovalPreview;
    expectedVersions: Record<string, string | number | null>;
  };
  execute: () => Promise<{ result: unknown; affectedIds: string[]; summary: string }>;
}): Promise<{
  data: unknown;
  affectedIds?: string[];
  auditSummary: string;
  approvalId: string;
  approvalState: string;
}> {
  const { rt, ctx, toolName, module, operation, args, buildPreview, execute } = params;
  const approvalId = typeof args.approvalId === 'string' ? args.approvalId.trim() : '';
  const approvalNonce = typeof args.approvalNonce === 'string' ? args.approvalNonce.trim() : '';

  if (approvalId && approvalNonce) {
    rt.approvals.verifyAndConsumeApprovedRetry({
      approvalId,
      approvalNonce,
      client: ctx.client,
      toolName,
      args,
    });
    const out = await execute();
    rt.approvals.recordConsumedApprovalResult(approvalId, out.result);
    rt.auth.bumpRevision();
    return {
      data: out.result,
      affectedIds: out.affectedIds,
      auditSummary: out.summary,
      approvalId,
      approvalState: 'consumed',
    };
  }

  const built = buildPreview();
  const { approval } = rt.approvals.createPendingApproval({
    clientId: ctx.client.id,
    clientName: ctx.client.name,
    sessionId: ctx.sessionId,
    toolName,
    module,
    operation,
    summary: built.summary,
    args,
    preview: built.preview,
    expectedVersions: built.expectedVersions,
  });

  return {
    data: {
      status: 'approval_required',
      approvalId: approval.id,
      expiresAt: approval.expiresAt,
      message:
        'User confirmation inside Procurator UI is required before this change can execute. Ask the user to review and approve in Settings → AI & Integrations or the header Approvals drawer, then poll check_approval_status.',
      preview: approval.preview,
    },
    affectedIds: built.preview.affectedRecords.map((r) => r.id),
    auditSummary: `Requested approval (${approval.id}): ${built.summary}`,
    approvalId: approval.id,
    approvalState: 'pending',
  };
}

export function throwToolError(code: string, message: string, status = 400): never {
  throw new McpAuthError(status, code, message);
}
