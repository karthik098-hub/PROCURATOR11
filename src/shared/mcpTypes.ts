export type McpTransportKind = 'streamable_http' | 'stdio' | 'in_memory';

export const MCP_RATE_LIMIT_MIN = 5;
export const MCP_RATE_LIMIT_MAX = 1000;

export type McpPermissionPreset =
  | 'no_access'
  | 'read_only'
  | 'read_create'
  | 'read_edit'
  | 'personal_assistant'
  | 'full_access'
  | 'custom';

export type McpModuleId =
  | 'tasks'
  | 'planner'
  | 'events'
  | 'reminders'
  | 'notes'
  | 'study_hub'
  | 'files'
  | 'sessions'
  | 'revisions'
  | 'projects'
  | 'learning'
  | 'future_plans'
  | 'inventory'
  | 'resources'
  | 'finance'
  | 'analytics'
  | 'global';

export type McpOperationId =
  | 'read'
  | 'search'
  | 'create'
  | 'update'
  | 'link'
  | 'start'
  | 'stop'
  | 'complete'
  | 'archive'
  | 'restore'
  | 'delete'
  | 'export';

export interface McpOperationMeta {
  id: McpOperationId;
  label: string;
  shortLabel: string;
  description: string;
  mutating: boolean;
  destructive?: boolean;
}

export const MCP_OPERATION_LIST: McpOperationMeta[] = [
  { id: 'read', label: 'Read', shortLabel: 'Read', description: 'List and inspect records', mutating: false },
  { id: 'search', label: 'Search', shortLabel: 'Search', description: 'Search & query across records', mutating: false },
  { id: 'create', label: 'Create', shortLabel: 'Create', description: 'Create new records or items', mutating: true },
  { id: 'update', label: 'Update', shortLabel: 'Update', description: 'Modify existing record fields', mutating: true },
  { id: 'link', label: 'Link', shortLabel: 'Link', description: 'Connect records across modules', mutating: true },
  { id: 'start', label: 'Start', shortLabel: 'Start', description: 'Start focus timers & active tracking', mutating: true },
  { id: 'stop', label: 'Stop', shortLabel: 'Stop', description: 'Pause or finish active sessions', mutating: true },
  { id: 'complete', label: 'Complete', shortLabel: 'Done', description: 'Mark tasks, habits, units & revisions complete', mutating: true },
  { id: 'archive', label: 'Archive', shortLabel: 'Archive', description: 'Archive or unarchive items cleanly', mutating: true },
  { id: 'restore', label: 'Restore', shortLabel: 'Restore', description: 'Restore deleted items or undo changes', mutating: true },
  { id: 'delete', label: 'Delete', shortLabel: 'Delete', description: 'Request soft-deletion into Recycle Bin (UI approval required)', mutating: true, destructive: true },
  { id: 'export', label: 'Export', shortLabel: 'Export', description: 'Export notes, reports & structured summaries', mutating: false },
];

export type McpCrudPermission = Record<McpOperationId, boolean>;

export type McpModulePermissions = Record<McpModuleId, McpCrudPermission>;

export interface McpClientScopes {
  allowedSubjectIds?: string[];
  allowedProjectIds?: string[];
  allowedFolderIds?: string[];
}

export type McpClientType = 'claude_desktop' | 'cursor' | 'vscode' | 'violet' | 'custom';

export type McpToolCategory =
  | 'discovery'
  | 'home'
  | 'study_hub'
  | 'tasks'
  | 'calendar'
  | 'reminders'
  | 'notes'
  | 'projects'
  | 'sessions'
  | 'habits'
  | 'inventory'
  | 'finance'
  | 'learning'
  | 'revisions'
  | 'future_plans'
  | 'resources'
  | 'files'
  | 'analytics'
  | 'system';

export interface McpToolCategoryMeta {
  id: McpToolCategory;
  label: string;
  description: string;
}

export const MCP_TOOL_CATEGORIES: McpToolCategoryMeta[] = [
  { id: 'discovery', label: 'Discovery & Schemas', description: 'Lightweight tool catalog pagination & strict schema lookup' },
  { id: 'home', label: 'Home Dashboard', description: 'Daily overview, quick access & pinned important links' },
  { id: 'study_hub', label: 'Study Hub', description: 'Sections, semester/GATE subjects, syllabus units & study links' },
  { id: 'tasks', label: 'Tasks', description: 'Tasks, subtasks, recurring task series & completions' },
  { id: 'calendar', label: 'Calendar & Planner', description: 'Daily schedule, planner activities, calendar events & conflicts' },
  { id: 'reminders', label: 'Reminders', description: 'Single-bar recurring reminder series, snooze & dismiss controls' },
  { id: 'notes', label: 'Notes', description: 'General notes, text boxes, equations, tables, images & exports' },
  { id: 'projects', label: 'Projects', description: 'Projects, milestones, logs, components & statuses' },
  { id: 'sessions', label: 'Activity Log & Timer', description: 'Active focus timer, start/stop controls & logged sessions' },
  { id: 'habits', label: 'Habits', description: 'Daily habits, streaks, completion toggles & adherence' },
  { id: 'inventory', label: 'Tools & Components', description: 'Toolboxes, stock quantities, allocations & purchases' },
  { id: 'finance', label: 'Money Manager', description: 'Accounts, expenses, income, transfers, categories & summaries' },
  { id: 'learning', label: 'Learning (Skills & Books)', description: 'Personal skills, books & reading/roadmap progress' },
  { id: 'revisions', label: 'Revision & Review', description: 'Spaced repetition schedules, ratings & workload stats' },
  { id: 'future_plans', label: 'Future Plans', description: 'Long-term horizons, objectives & milestones' },
  { id: 'resources', label: 'Resources', description: 'Bookmarks, curated references & pinned important links' },
  { id: 'files', label: 'Files & Folders', description: 'Managed explorer files, folders, move/copy & Recycle Bin' },
  { id: 'analytics', label: 'Analytics & Insights', description: 'Authoritative read-only trends, period comparisons & subject metrics' },
  { id: 'system', label: 'Workspace & Approvals', description: 'Global search, trash restore, undo & approval tracking' },
];

export interface McpModuleMeta {
  id: McpModuleId;
  label: string;
  description: string;
  sensitive?: boolean;
  readOnlyOnly?: boolean;
}

export const MCP_MODULE_LIST: McpModuleMeta[] = [
  { id: 'tasks', label: 'Tasks', description: 'Task list, completion, due dates & links' },
  { id: 'planner', label: 'Planner', description: 'Daily schedule, activities & timetable templates' },
  { id: 'events', label: 'Calendar Events', description: 'Scheduled calendar events & relative reminders' },
  { id: 'reminders', label: 'Reminders', description: 'Reminders, snooze & dismiss controls' },
  { id: 'notes', label: 'General Notes', description: 'Ordinary notes & folders (Safe Notes permanently excluded)' },
  { id: 'study_hub', label: 'Study Hub', description: 'Semesters, GATE, subjects, topics & study links' },
  { id: 'files', label: 'Files & Folders', description: 'Managed files, folders, move/copy & organization (Vault isolated)' },
  { id: 'sessions', label: 'Active Timer & Activity Logs', description: 'Focus stopwatch, activity categories & activity session history' },
  { id: 'revisions', label: 'Revision & Review', description: 'Spaced repetition plans & occurrences' },
  { id: 'projects', label: 'Projects', description: 'Projects, milestones, logs & components' },
  { id: 'learning', label: 'Skills & Books', description: 'Other skills, books & reading progress' },
  { id: 'future_plans', label: 'Future Plans', description: 'Multi-horizon goals & milestones' },
  { id: 'inventory', label: 'Tools & Components', description: 'Inventory stock & component purchases' },
  { id: 'resources', label: 'Resources', description: 'Web links & reference library' },
  {
    id: 'finance',
    label: 'Money Manager (Finance)',
    description: 'Accounts, ledger transactions & summaries (requires explicit opt-in & local approval)',
    sensitive: true,
  },
  {
    id: 'analytics',
    label: 'Progress & Analytics',
    description: 'Authoritative read-only summaries, time series & KPIs',
    readOnlyOnly: true,
  },
  {
    id: 'global',
    label: 'Workspace Search, Home & Trash',
    description: 'Home dashboard, permission-filtered search, entity links & Recycle Bin restore',
  },
];

export const EMPTY_CRUD: McpCrudPermission = {
  read: false,
  search: false,
  create: false,
  update: false,
  link: false,
  start: false,
  stop: false,
  complete: false,
  archive: false,
  restore: false,
  delete: false,
  export: false,
};

export function buildEmptyPermissions(): McpModulePermissions {
  const perms = {} as McpModulePermissions;
  for (const mod of MCP_MODULE_LIST) {
    perms[mod.id] = { ...EMPTY_CRUD };
  }
  return perms;
}

export function buildPermissionsForPreset(
  preset: McpPermissionPreset,
  financialOptIn = false
): McpModulePermissions {
  const perms = buildEmptyPermissions();
  if (preset === 'no_access' || preset === 'custom') return perms;

  for (const mod of MCP_MODULE_LIST) {
    if (mod.id === 'finance' && !financialOptIn) {
      perms[mod.id] = { ...EMPTY_CRUD };
      continue;
    }
    const read = true;
    const search = true;
    const exp = true;

    if (mod.readOnlyOnly || preset === 'read_only') {
      perms[mod.id] = {
        ...EMPTY_CRUD,
        read,
        search,
        export: exp,
      };
      continue;
    }

    if (preset === 'read_create') {
      perms[mod.id] = {
        ...EMPTY_CRUD,
        read,
        search,
        create: true,
        export: exp,
      };
      continue;
    }

    if (preset === 'read_edit') {
      perms[mod.id] = {
        read,
        search,
        create: true,
        update: true,
        link: true,
        start: true,
        stop: true,
        complete: true,
        archive: true,
        restore: true,
        delete: false,
        export: exp,
      };
      continue;
    }

    // 'personal_assistant' or 'full_access':
    // All operational capabilities active; destructive operations (delete, restore, purchase, reschedule, finance ledger)
    // still enforce mandatory graphical UI confirmation via McpApprovalService.
    perms[mod.id] = {
      read: true,
      search: true,
      create: true,
      update: true,
      link: true,
      start: true,
      stop: true,
      complete: true,
      archive: true,
      restore: true,
      delete: true,
      export: true,
    };
  }
  return perms;
}

export function normalizePermissions(
  input: Partial<Record<string, Partial<McpCrudPermission>>> | null | undefined,
  financialOptIn: boolean
): McpModulePermissions {
  const out = buildEmptyPermissions();
  if (!input || typeof input !== 'object') return out;
  for (const mod of MCP_MODULE_LIST) {
    if (mod.id === 'finance' && !financialOptIn) {
      out[mod.id] = { ...EMPTY_CRUD };
      continue;
    }
    const raw = input[mod.id];
    if (raw && typeof raw === 'object') {
      const hasExplicitGranularKey =
        'search' in raw ||
        'link' in raw ||
        'start' in raw ||
        'stop' in raw ||
        'complete' in raw ||
        'archive' in raw ||
        'restore' in raw ||
        'export' in raw;
      const isLegacy4KeyRow =
        !hasExplicitGranularKey &&
        'read' in raw &&
        'create' in raw &&
        'update' in raw &&
        'delete' in raw;

      const read = Boolean(raw.read);
      const update = !mod.readOnlyOnly && Boolean(raw.update);
      out[mod.id] = {
        read,
        search: raw.search !== undefined ? Boolean(raw.search) : isLegacy4KeyRow ? read : false,
        create: !mod.readOnlyOnly && Boolean(raw.create),
        update,
        link: !mod.readOnlyOnly && (raw.link !== undefined ? Boolean(raw.link) : isLegacy4KeyRow ? update : false),
        start: !mod.readOnlyOnly && (raw.start !== undefined ? Boolean(raw.start) : isLegacy4KeyRow ? update : false),
        stop: !mod.readOnlyOnly && (raw.stop !== undefined ? Boolean(raw.stop) : isLegacy4KeyRow ? update : false),
        complete:
          !mod.readOnlyOnly && (raw.complete !== undefined ? Boolean(raw.complete) : isLegacy4KeyRow ? update : false),
        archive: !mod.readOnlyOnly && (raw.archive !== undefined ? Boolean(raw.archive) : isLegacy4KeyRow ? update : false),
        restore: !mod.readOnlyOnly && (raw.restore !== undefined ? Boolean(raw.restore) : isLegacy4KeyRow ? update : false),
        delete: !mod.readOnlyOnly && Boolean(raw.delete),
        export: raw.export !== undefined ? Boolean(raw.export) : isLegacy4KeyRow ? read : false,
      };
    }
  }
  return out;
}

export function isHardExcludedTarget(name: string): boolean {
  const s = String(name || '').toLowerCase();
  return /(safe_?note|safe_?folder|safe_?shared|vault|security_config|security_cred|pin_?hash|recovery_?key|credential|mcp_?client|mcp_?admin|password|secret)/.test(
    s
  );
}

export function sanitizeNoteHtml(html: string): string {
  return String(html || '')
    .replace(/<\s*(script|iframe|object|embed|applet|meta|link|base|form)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|applet|meta|link|base|form)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html):[^"']*\2/gi, '$1="#"');
}

export function containsPathTraversal(value: string): boolean {
  const s = String(value || '');
  return s.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(s);
}

export interface McpServerConfig {
  id: string;
  enabled: boolean;
  httpEnabled: boolean;
  httpHost: string;
  httpPort: number;
  sessionTtlMinutes: number;
  maxPayloadBytes: number;
  rateLimitPerMin: number;
  auditRetentionDays: number;
  startedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface McpClientPublic {
  id: string;
  name: string;
  clientType: McpClientType;
  tokenPrefix: string;
  status: 'active' | 'revoked';
  preset: McpPermissionPreset;
  permissions: McpModulePermissions;
  scopes: McpClientScopes;
  financialOptIn: boolean;
  allowWhileLocked: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
}

export interface McpSessionRecord {
  id: string;
  clientId: string;
  clientName?: string;
  transport: McpTransportKind;
  remoteInfo: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface McpApprovalPreview {
  actionSummary: string;
  module: McpModuleId;
  operation: 'create' | 'update' | 'delete' | 'reschedule' | 'restore' | 'purchase';
  affectedRecords: Array<{
    entityType: string;
    id: string;
    label: string;
  }>;
  affectedCount?: number;
  consequences?: string[];
  reversibility?: string;
  before: unknown;
  after: unknown;
  affectedLinks: Array<{
    relation: string;
    entityType: string;
    entityId: string;
    label: string;
  }>;
  sideEffects: string[];
}

export type McpApprovalStatus = 'pending' | 'approved' | 'consumed' | 'rejected' | 'cancelled' | 'expired';

export interface McpPendingApproval {
  id: string;
  clientId: string;
  clientName?: string;
  sessionId: string | null;
  toolName: string;
  module: McpModuleId;
  operation: string;
  summary: string;
  argsHash: string;
  canonicalArgs: Record<string, unknown>;
  preview: McpApprovalPreview;
  expectedVersions: Record<string, string | number | null>;
  status: McpApprovalStatus;
  expiresAt: string;
  createdAt: string;
  resolvedAt: string | null;
  result: unknown;
  errorMessage: string | null;
}

export interface McpAuditLogEntry {
  id: string;
  requestId: string;
  clientId: string | null;
  clientName: string;
  module: string;
  action: string;
  toolName: string;
  decision: 'ALLOWED' | 'DENIED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ERROR';
  summary: string;
  affectedIds: string[];
  approvalId: string | null;
  approvalState: string | null;
  errorCategory: string | null;
  transport: string;
  durationMs: number | null;
  createdAt: string;
}

export interface McpServerStatusPayload {
  runtimeState: 'disabled' | 'running' | 'failed' | 'locked';
  serverVersion: string;
  config: McpServerConfig;
  appLocked: boolean;
  httpEndpointUrl: string;
  stdioCommand: string;
  stdioArgs: string[];
  activeSessionsCount: number;
  activeClientsCount: number;
  trustedLockedClientsCount: number;
  pendingApprovalsCount: number;
  lastRequestAt: string | null;
  toolCountTotal: number;
}

export interface McpClientRateLimitStatus {
  clientId: string;
  clientName: string;
  used: number;
  remaining: number;
  limit: number;
  resetInSeconds: number;
  rejectedCount: number;
  protocolRequestsPerMin: number;
  toolExecutionsPerMin: number;
}

export interface McpDiagnosticsPayload {
  serverStatus: McpServerStatusPayload['runtimeState'];
  httpEndpointUrl: string;
  compactHttpEndpointUrl: string;
  protocolVersion: string;
  supportedTransports: McpTransportKind[];
  lastRequestAt: string | null;
  lastRequestStatus: 'ok' | 'error' | null;
  lastRequestTool: string | null;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  totalRequestsRecorded: number;
  requestsPerMin: number;
  toolExecutionsPerMin: number;
  rateLimitViolations: number;
  rateLimitStatusByClient: McpClientRateLimitStatus[];
  coordinator: {
    activeOperations: number;
    pendingWrites: number;
    contentionCount: number;
    timeoutCount: number;
    conflictCount: number;
    guiSyncErrors: number;
    guiConnected: boolean;
    windowVisible: boolean;
  };
  runtime: {
    backgroundCoreRunning: boolean;
    guiRunning: boolean;
    listeningAddress: string;
    activeSessionsCount: number;
    rssMb: number;
    heapUsedMb: number;
    cpuPercent: number;
    uptimeSec: number;
  };
  recentErrors: Array<{
    timestamp: string;
    code: string;
    message: string;
    clientId?: string | null;
    clientName?: string | null;
    toolName?: string | null;
  }>;
  authorizedToolsByClient: Array<{
    clientId: string;
    clientName: string;
    clientType: McpClientType;
    preset: McpPermissionPreset;
    status: 'active' | 'revoked';
    allowWhileLocked: boolean;
    authorizedToolCount: number;
  }>;
}
