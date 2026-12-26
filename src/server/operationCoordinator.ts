import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { newId, nowIso } from './db';

export type OperationOrigin =
  | 'human_gui'
  | 'violet_mcp'
  | 'other_mcp_client'
  | 'scheduled_system'
  | 'internal_system';

export type WorkspaceChangeEventType =
  | 'task.created'
  | 'task.updated'
  | 'task.completed'
  | 'task.deleted'
  | 'note.created'
  | 'note.updated'
  | 'note.deleted'
  | 'project.created'
  | 'project.updated'
  | 'project.deleted'
  | 'reminder.created'
  | 'reminder.updated'
  | 'reminder.deleted'
  | 'reminder.triggered'
  | 'activity.started'
  | 'activity.paused'
  | 'activity.resumed'
  | 'activity.finished'
  | 'activity.cancelled'
  | 'activity.logged'
  | 'study_hub.updated'
  | 'inventory.updated'
  | 'finance.updated'
  | 'record.deleted'
  | 'operation.conflict'
  | 'navigation.requested'
  | 'assistant.notification'
  | 'workspace.updated'
  | 'workspace.changed';

export interface WorkspaceChangeEvent {
  seq: number;
  type: WorkspaceChangeEventType;
  module: string;
  entityType?: string | null;
  entityId?: string | null;
  revision?: number | null;
  origin: OperationOrigin;
  operationId: string;
  timestamp: string;
  summary?: string;
  payload?: Record<string, unknown>;
}

export interface CoordinatedOperationMeta {
  operationId: string;
  origin: OperationOrigin;
  clientId?: string | null;
  clientName?: string | null;
  idempotencyKey?: string | null;
  expectedRevision?: number | null;
  workflowId?: string | null;
  timestamp: string;
}

export interface LiveGuiTabSummary {
  id: string;
  title: string;
  moduleId: string;
  entityId?: string | null;
  params?: Record<string, string | null | undefined>;
  pinned?: boolean;
  isActive?: boolean;
  hasUnsavedChanges?: boolean;
}

export interface LiveGuiViewState {
  guiConnected: boolean;
  windowVisible: boolean;
  windowFocused: boolean;
  activeTabId: string | null;
  activeLocation: {
    key: string;
    moduleId: string;
    entityId?: string | null;
    label?: string;
    params?: Record<string, string | null | undefined>;
  } | null;
  openTabs: LiveGuiTabSummary[];
  updatedAt: string | null;
}

export class OperationConflictError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly currentRevision?: number;
  public readonly lastOrigin?: string;
  public readonly extra?: Record<string, unknown>;

  constructor(
    message: string,
    opts?: {
      status?: number;
      code?: string;
      retryable?: boolean;
      currentRevision?: number;
      lastOrigin?: string;
      extra?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = 'OperationConflictError';
    this.status = opts?.status ?? 409;
    this.code = opts?.code ?? 'RECORD_CONFLICT';
    this.retryable = opts?.retryable ?? false;
    this.currentRevision = opts?.currentRevision;
    this.lastOrigin = opts?.lastOrigin;
    this.extra = opts?.extra;
  }
}

export interface CoordinatorDiagnostics {
  activeOperations: number;
  pendingWrites: number;
  maxQueuedPerResource: number;
  contentionCount: number;
  timeoutCount: number;
  conflictCount: number;
  guiSyncErrors: number;
  sseSubscribers: number;
  eventSequence: number;
  guiConnected: boolean;
  windowVisible: boolean;
}

const MAX_QUEUE_PER_RESOURCE = 32;
const MAX_EVENT_BUFFER = 250;
const MAX_IDEMPOTENCY_ROWS = 500;
const GUI_STALE_MS = 45_000;

export function resolveMcpOrigin(clientType?: string | null): OperationOrigin {
  return clientType === 'violet' ? 'violet_mcp' : 'other_mcp_client';
}

export function hashCanonicalArgs(args: unknown): string {
  const canonical = (val: unknown): unknown => {
    if (val === null || val === undefined) return null;
    if (Array.isArray(val)) return val.map(canonical);
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        if (k === 'idempotencyKey' || k === 'workflowId') continue;
        out[k] = canonical((val as Record<string, unknown>)[k]);
      }
      return out;
    }
    return val;
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical(args))).digest('hex');
}

export class OperationCoordinator {
  private resourceQueues = new Map<string, Promise<void>>();
  private resourcePendingCounts = new Map<string, number>();
  private activeOperations = 0;
  private pendingWrites = 0;
  private contentionCount = 0;
  private timeoutCount = 0;
  private conflictCount = 0;
  private guiSyncErrors = 0;

  private eventSeq = 0;
  private eventBuffer: WorkspaceChangeEvent[] = [];
  private listeners = new Set<(ev: WorkspaceChangeEvent) => void>();

  private guiState: LiveGuiViewState = {
    guiConnected: false,
    windowVisible: false,
    windowFocused: false,
    activeTabId: null,
    activeLocation: null,
    openTabs: [],
    updatedAt: null,
  };

  public createMeta(input?: Partial<CoordinatedOperationMeta>): CoordinatedOperationMeta {
    return {
      operationId: input?.operationId || newId(),
      origin: input?.origin || 'human_gui',
      clientId: input?.clientId ?? null,
      clientName: input?.clientName ?? null,
      idempotencyKey: input?.idempotencyKey ?? null,
      expectedRevision: input?.expectedRevision ?? null,
      workflowId: input?.workflowId ?? null,
      timestamp: input?.timestamp || nowIso(),
    };
  }

  /**
   * Serializes conflicting writes targeting the same `resourceKey` while letting
   * independent resources and read-only queries execute concurrently.
   * Uses a bounded queue and bounded timeout to prevent freezes or deadlocks.
   */
  public async withWriteLock<T>(
    resourceKey: string,
    fn: () => Promise<T> | T,
    opts?: { timeoutMs?: number; origin?: OperationOrigin }
  ): Promise<T> {
    const key = resourceKey || 'global';
    const currentQueued = this.resourcePendingCounts.get(key) || 0;
    if (currentQueued >= MAX_QUEUE_PER_RESOURCE) {
      this.contentionCount += 1;
      throw new OperationConflictError('Too many queued writes for this resource. Please retry shortly.', {
        status: 503,
        code: 'WRITE_QUEUE_FULL',
        retryable: true,
      });
    }

    const timeoutMs = Math.max(500, Math.min(30_000, opts?.timeoutMs ?? 8_000));
    const prevChain = this.resourceQueues.get(key);
    if (prevChain) {
      this.contentionCount += 1;
    }

    this.resourcePendingCounts.set(key, currentQueued + 1);
    this.pendingWrites += 1;

    let releaseLock!: () => void;
    const myTurnDone = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const nextChain = (prevChain || Promise.resolve()).then(() => myTurnDone);
    this.resourceQueues.set(key, nextChain);

    let acquired = false;
    try {
      if (prevChain) {
        await Promise.race([
          prevChain,
          new Promise<never>((_resolve, reject) => {
            const timer = setTimeout(() => {
              this.timeoutCount += 1;
              reject(
                new OperationConflictError('Operation timed out waiting for conflicting write to finish.', {
                  status: 504,
                  code: 'OPERATION_TIMEOUT',
                  retryable: true,
                })
              );
            }, timeoutMs);
            timer.unref?.();
          }),
        ]);
      }

      acquired = true;
      this.activeOperations += 1;
      return await fn();
    } finally {
      if (acquired) {
        this.activeOperations = Math.max(0, this.activeOperations - 1);
      }
      this.pendingWrites = Math.max(0, this.pendingWrites - 1);
      const left = (this.resourcePendingCounts.get(key) || 1) - 1;
      if (left <= 0) {
        this.resourcePendingCounts.delete(key);
        if (this.resourceQueues.get(key) === nextChain) {
          this.resourceQueues.delete(key);
        }
      } else {
        this.resourcePendingCounts.set(key, left);
      }
      releaseLock();
    }
  }

  /**
   * Optimistic concurrency check. If `expectedRevision` is supplied and differs from
   * `currentRevision`, records a conflict event and throws structured RECORD_CONFLICT.
   */
  public assertRevision(params: {
    module: string;
    entityType: string;
    entityId: string;
    currentRevision: number;
    expectedRevision?: number | null;
    lastOrigin?: string | null;
    origin: OperationOrigin;
    operationId: string;
  }): void {
    if (params.expectedRevision === undefined || params.expectedRevision === null) return;
    if (Number(params.currentRevision) !== Number(params.expectedRevision)) {
      this.conflictCount += 1;
      const modifiedByHuman = !params.lastOrigin || params.lastOrigin === 'human_gui';
      const msg = modifiedByHuman
        ? 'The record was modified by the user.'
        : 'The record was modified by another operation.';
      this.emit({
        type: 'operation.conflict',
        module: params.module,
        entityType: params.entityType,
        entityId: params.entityId,
        revision: params.currentRevision,
        origin: params.origin,
        operationId: params.operationId,
        summary: `Conflict on ${params.entityType} (${params.entityId}): expected rev ${params.expectedRevision}, actual rev ${params.currentRevision}`,
      });
      throw new OperationConflictError(msg, {
        status: 409,
        code: 'RECORD_CONFLICT',
        retryable: false,
        currentRevision: params.currentRevision,
        lastOrigin: params.lastOrigin || 'human_gui',
        extra: {
          expectedRevision: params.expectedRevision,
          currentRevision: params.currentRevision,
          lastOrigin: params.lastOrigin || 'human_gui',
        },
      });
    }
  }

  public recordConflict(params: {
    module: string;
    entityType: string;
    entityId?: string | null;
    origin: OperationOrigin;
    operationId: string;
    summary: string;
    revision?: number | null;
  }): void {
    this.conflictCount += 1;
    this.emit({
      type: 'operation.conflict',
      module: params.module,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      revision: params.revision ?? null,
      origin: params.origin,
      operationId: params.operationId,
      summary: params.summary,
    });
  }

  public recordGuiSyncError(): void {
    this.guiSyncErrors += 1;
  }

  /**
   * Checks bounded SQLite idempotency table for MCP operations.
   */
  public getIdempotentMcpResult(
    db: DatabaseSync,
    clientId: string,
    idempotencyKey: string | null | undefined,
    toolName: string,
    argsHash: string
  ): { hit: false } | { hit: true; operationId: string; data: unknown } {
    const key = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
    if (!key) return { hit: false };
    try {
      const row = db
        .prepare(
          `SELECT operation_id, tool_name, args_hash, result_json
           FROM mcp_idempotency_keys
           WHERE client_id = ? AND idempotency_key = ?`
        )
        .get(clientId, key) as
        | { operation_id: string; tool_name: string; args_hash: string; result_json: string }
        | undefined;
      if (!row) return { hit: false };
      if (row.tool_name !== toolName || row.args_hash !== argsHash) {
        throw new OperationConflictError(
          `Idempotency key "${key}" was already used with different tool parameters.`,
          { status: 409, code: 'RECORD_CONFLICT', retryable: false }
        );
      }
      return {
        hit: true,
        operationId: row.operation_id,
        data: JSON.parse(row.result_json),
      };
    } catch (err) {
      if (err instanceof OperationConflictError) throw err;
      return { hit: false };
    }
  }

  public saveIdempotentMcpResult(
    db: DatabaseSync,
    params: {
      clientId: string;
      idempotencyKey: string | null | undefined;
      operationId: string;
      toolName: string;
      argsHash: string;
      data: unknown;
    }
  ): void {
    const key = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';
    if (!key) return;
    try {
      db.prepare(
        `INSERT OR IGNORE INTO mcp_idempotency_keys (
          client_id, idempotency_key, operation_id, tool_name, args_hash, result_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.clientId,
        key,
        params.operationId,
        params.toolName,
        params.argsHash,
        JSON.stringify(params.data),
        nowIso()
      );
      // Keep bounded idempotency history
      db.prepare(
        `DELETE FROM mcp_idempotency_keys
         WHERE rowid NOT IN (
           SELECT rowid FROM mcp_idempotency_keys ORDER BY created_at DESC LIMIT ?
         )`
      ).run(MAX_IDEMPOTENCY_ROWS);
    } catch {
      // ignore non-fatal cache insert issues
    }
  }

  // ---------------------------------------------------------------------------
  // CENTRALIZED CHANGE EVENT BUS
  // ---------------------------------------------------------------------------

  public emit(input: Omit<WorkspaceChangeEvent, 'seq' | 'timestamp'> & { timestamp?: string }): WorkspaceChangeEvent {
    this.eventSeq += 1;
    const ev: WorkspaceChangeEvent = {
      seq: this.eventSeq,
      type: input.type,
      module: input.module,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      revision: input.revision ?? null,
      origin: input.origin,
      operationId: input.operationId,
      timestamp: input.timestamp || nowIso(),
      summary: input.summary,
      payload: input.payload,
    };
    this.eventBuffer.push(ev);
    if (this.eventBuffer.length > MAX_EVENT_BUFFER) {
      this.eventBuffer.splice(0, this.eventBuffer.length - MAX_EVENT_BUFFER);
    }
    for (const listener of this.listeners) {
      try {
        listener(ev);
      } catch {
        this.guiSyncErrors += 1;
      }
    }
    return ev;
  }

  public subscribe(listener: (ev: WorkspaceChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getEventsSince(sinceSeq = 0, limit = 50): {
    latestSeq: number;
    events: WorkspaceChangeEvent[];
  } {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
    const filtered = this.eventBuffer.filter((e) => e.seq > sinceSeq);
    return {
      latestSeq: this.eventSeq,
      events: filtered.slice(-safeLimit),
    };
  }

  // ---------------------------------------------------------------------------
  // LIVE GUI VIEW STATE (REPORTED BY RENDERER FOR NAVIGATION & CONTEXT SNAPSHOT)
  // ---------------------------------------------------------------------------

  public updateGuiViewState(patch: Partial<LiveGuiViewState>): LiveGuiViewState {
    this.guiState = {
      ...this.guiState,
      ...patch,
      guiConnected: patch.guiConnected !== undefined ? patch.guiConnected : true,
      updatedAt: nowIso(),
    };
    return this.getGuiViewState();
  }

  public markGuiDisconnected(): void {
    this.guiState = {
      ...this.guiState,
      guiConnected: false,
      windowVisible: false,
      windowFocused: false,
      updatedAt: nowIso(),
    };
  }

  public getGuiViewState(): LiveGuiViewState {
    const updatedMs = this.guiState.updatedAt ? Date.parse(this.guiState.updatedAt) : 0;
    const isFresh = updatedMs > 0 && Date.now() - updatedMs < GUI_STALE_MS;
    const connected = Boolean(this.guiState.guiConnected && (isFresh || this.listeners.size > 0));
    return {
      ...this.guiState,
      guiConnected: connected,
      windowVisible: connected && this.guiState.windowVisible,
      windowFocused: connected && this.guiState.windowFocused,
      openTabs: connected ? [...this.guiState.openTabs] : [],
    };
  }

  public getDiagnostics(): CoordinatorDiagnostics {
    const gui = this.getGuiViewState();
    return {
      activeOperations: this.activeOperations,
      pendingWrites: this.pendingWrites,
      maxQueuedPerResource: MAX_QUEUE_PER_RESOURCE,
      contentionCount: this.contentionCount,
      timeoutCount: this.timeoutCount,
      conflictCount: this.conflictCount,
      guiSyncErrors: this.guiSyncErrors,
      sseSubscribers: this.listeners.size,
      eventSequence: this.eventSeq,
      guiConnected: gui.guiConnected,
      windowVisible: gui.windowVisible,
    };
  }
}

/** Shared process-level singleton coordinator for GUI REST routes & MCP tools */
export const globalOperationCoordinator = new OperationCoordinator();
