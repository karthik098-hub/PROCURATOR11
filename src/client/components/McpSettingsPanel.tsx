import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  KeyRound,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  buildPermissionsForPreset,
  EMPTY_CRUD,
  MCP_MODULE_LIST,
  MCP_OPERATION_LIST,
  MCP_RATE_LIMIT_MAX,
  MCP_RATE_LIMIT_MIN,
  MCP_TOOL_CATEGORIES,
  normalizePermissions,
  type McpAuditLogEntry,
  type McpClientPublic,
  type McpClientScopes,
  type McpClientType,
  type McpCrudPermission,
  type McpDiagnosticsPayload,
  type McpModuleMeta,
  type McpModuleId,
  type McpModulePermissions,
  type McpOperationId,
  type McpPendingApproval,
  type McpPermissionPreset,
  type McpServerConfig,
  type McpServerStatusPayload,
  type McpSessionRecord,
  type McpToolCategory,
  type McpToolCategoryMeta,
} from '../../shared/mcpTypes';
import { api, downloadAuthorizedFile } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { DesktopBackgroundSettingsCard } from './DesktopBackgroundSettingsCard';

type McpTabId = 'server' | 'clients' | 'tools' | 'approvals' | 'sessions' | 'audit';

interface McpToolCatalogItem {
  name: string;
  title: string;
  description: string;
  category: McpToolCategory;
  module: McpModuleId;
  action: McpOperationId;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  requiresApproval: boolean;
  requiresFinanceOptIn: boolean;
  anyAuthenticatedClient: boolean;
  permittedForClient: boolean | null;
  inputSchema?: Record<string, unknown>;
}

interface McpToolsCatalogResponse {
  total: number;
  filteredTotal: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  clientId: string | null;
  modules: McpModuleMeta[];
  categories: McpToolCategoryMeta[];
  tools: McpToolCatalogItem[];
}

interface ClientSnippetsPayload {
  client: McpClientPublic;
  claudeDesktopStdio: Record<string, unknown>;
  cursorStdio: Record<string, unknown>;
  vscodeMcp: Record<string, unknown>;
  genericStreamableHttp: Record<string, unknown>;
  violetCompactHttp: Record<string, unknown>;
  notes: string[];
}

interface ScopeOption {
  id: string;
  label: string;
}

const PRESET_OPTIONS: Array<{ value: McpPermissionPreset; label: string }> = [
  { value: 'no_access', label: 'No Access (Default for Violet)' },
  { value: 'read_only', label: 'Read Only' },
  { value: 'read_create', label: 'Read + Create' },
  { value: 'read_edit', label: 'Read + Edit (No Delete)' },
  { value: 'personal_assistant', label: 'Personal Assistant (Guided · UI Confirmation for Deletes)' },
  { value: 'full_access', label: 'Full Access (Approvals Still Enforced)' },
  { value: 'custom', label: 'Custom Matrix' },
];

const CLIENT_TYPE_OPTIONS: Array<{ value: McpClientType; label: string }> = [
  { value: 'violet', label: 'Violet — Personal AI Assistant' },
  { value: 'claude_desktop', label: 'Claude Desktop' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'vscode', label: 'VS Code / Copilot' },
  { value: 'custom', label: 'Custom Local Client' },
];

const TOOLS_PAGE_SIZE = 25;

export const McpSettingsPanel: React.FC = () => {
  const {
    studySections,
    currentLocation,
    updateCurrentLocation,
    mcpRevision,
    refreshMcpRevision,
    bumpDataRevision,
    refreshNotifications,
    toast,
  } = useProcurator();

  const initialTab = (currentLocation.params?.mcpTab as McpTabId) || 'server';
  const [activeTab, setActiveTab] = useState<McpTabId>(initialTab);

  // Sync sub-tab when navigated directly via Header Approvals button or Notification Centre
  useEffect(() => {
    const paramTab = currentLocation.params?.mcpTab as McpTabId | undefined;
    if (
      paramTab &&
      (paramTab === 'server' ||
        paramTab === 'clients' ||
        paramTab === 'tools' ||
        paramTab === 'approvals' ||
        paramTab === 'sessions' ||
        paramTab === 'audit')
    ) {
      setActiveTab(paramTab);
    }
  }, [currentLocation.params]);

  const selectTab = (tab: McpTabId) => {
    setActiveTab(tab);
    updateCurrentLocation({
      params: { ...(currentLocation.params || {}), settingsTab: 'ai', mcpTab: tab },
    });
  };

  // Core data states
  const [status, setStatus] = useState<McpServerStatusPayload | null>(null);
  const [diagnostics, setDiagnostics] = useState<McpDiagnosticsPayload | null>(null);
  const [configDraft, setConfigDraft] = useState<Partial<McpServerConfig>>({});
  const [clients, setClients] = useState<McpClientPublic[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<McpSessionRecord[]>([]);
  const [approvals, setApprovals] = useState<McpPendingApproval[]>([]);
  const [approvalFilter, setApprovalFilter] = useState<string>('pending');
  const [auditLogs, setAuditLogs] = useState<McpAuditLogEntry[]>([]);

  // Tool Manager catalog & filters
  const [toolsCatalog, setToolsCatalog] = useState<McpToolCatalogItem[]>([]);
  const [toolsTotalCount, setToolsTotalCount] = useState(0);
  const [toolsFilteredCount, setToolsFilteredCount] = useState(0);
  const [toolsHasMore, setToolsHasMore] = useState(false);
  const [toolPage, setToolPage] = useState(0);
  const [toolSearch, setToolSearch] = useState('');
  const [toolCategoryFilter, setToolCategoryFilter] = useState('all');
  const [toolModuleFilter, setToolModuleFilter] = useState('all');
  const [toolActionFilter, setToolActionFilter] = useState('all');
  const [toolApprovalFilter, setToolApprovalFilter] = useState('all');
  const [toolPreviewClientId, setToolPreviewClientId] = useState<string>('');
  const [expandedToolSchema, setExpandedToolSchema] = useState<string | null>(null);

  // Audit filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditDecision, setAuditDecision] = useState('all');
  const [auditClientId, setAuditClientId] = useState('all');
  const [auditModule, setAuditModule] = useState('all');

  // Scope pickers from workspace
  const [subjectOptions, setSubjectOptions] = useState<ScopeOption[]>([]);
  const [projectOptions, setProjectOptions] = useState<ScopeOption[]>([]);
  const [folderOptions, setFolderOptions] = useState<ScopeOption[]>([]);

  // UI feedback states
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);
  const [selfTestResult, setSelfTestResult] = useState<{
    ok: boolean;
    executedAt: string;
    durationMs: number;
    checks: Array<{ name: string; ok: boolean; detail: string }>;
  } | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{
    clientName: string;
    token: string;
    reason: 'created' | 'rotated';
  } | null>(null);

  // Create Client Modal / Inline form
  const [createOpen, setCreateOpen] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientType, setNewClientType] = useState<McpClientType>('claude_desktop');
  const [newClientPreset, setNewClientPreset] = useState<McpPermissionPreset>('read_only');
  const [newClientFinanceOptIn, setNewClientFinanceOptIn] = useState(false);
  const [newClientAllowWhileLocked, setNewClientAllowWhileLocked] = useState(false);

  // Client editor draft
  const [clientNameDraft, setClientNameDraft] = useState('');
  const [clientTypeDraft, setClientTypeDraft] = useState<McpClientType>('custom');
  const [clientPresetDraft, setClientPresetDraft] = useState<McpPermissionPreset>('read_only');
  const [clientFinanceOptInDraft, setClientFinanceOptInDraft] = useState(false);
  const [clientAllowWhileLockedDraft, setClientAllowWhileLockedDraft] = useState(false);
  const [clientPermsDraft, setClientPermsDraft] = useState<McpModulePermissions | null>(null);
  const [clientScopesDraft, setClientScopesDraft] = useState<McpClientScopes>({});
  const [snippets, setSnippets] = useState<ClientSnippetsPayload | null>(null);
  const [snippetTab, setSnippetTab] = useState<'claude' | 'cursor' | 'vscode' | 'http' | 'violet'>('claude');

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmApprovalTarget, setConfirmApprovalTarget] = useState<McpPendingApproval | null>(null);
  const [confirmDeleteClientId, setConfirmDeleteClientId] = useState<string | null>(null);

  const loadAllMcpData = useCallback(async () => {
    try {
      const [st, cls, sess, appr, diag] = await Promise.all([
        api.get<McpServerStatusPayload>('/api/mcp/status'),
        api.get<McpClientPublic[]>('/api/mcp/clients'),
        api.get<McpSessionRecord[]>('/api/mcp/sessions'),
        api.get<McpPendingApproval[]>(`/api/mcp/approvals?status=${encodeURIComponent(approvalFilter)}`),
        api.get<McpDiagnosticsPayload>('/api/mcp/diagnostics').catch(() => null),
      ]);
      setStatus(st);
      setConfigDraft(st.config);
      setClients(cls);
      setSessions(sess);
      setApprovals(appr);
      if (diag) setDiagnostics(diag);
      setSelectedClientId((prev) => {
        if (prev && cls.some((c) => c.id === prev)) return prev;
        return cls[0]?.id || null;
      });
    } catch {
      // ignore transient error
    }
  }, [approvalFilter]);

  const loadAudit = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (auditSearch.trim()) params.set('search', auditSearch.trim());
      if (auditDecision !== 'all') params.set('decision', auditDecision);
      if (auditClientId !== 'all') params.set('clientId', auditClientId);
      if (auditModule !== 'all') params.set('module', auditModule);
      params.set('limit', '150');
      const rows = await api.get<McpAuditLogEntry[]>(`/api/mcp/audit?${params.toString()}`);
      setAuditLogs(rows);
    } catch {
      // ignore
    }
  }, [auditSearch, auditDecision, auditClientId, auditModule]);

  const loadScopeOptions = useCallback(async () => {
    try {
      const [subjs, projs, folders] = await Promise.all([
        api.get<Array<{ id: string; name: string; scope: string; sectionId?: string | null; semesterNumber: number | null }>>('/api/academics/subjects').catch(() => []),
        api.get<Array<{ id: string; title: string }>>('/api/projects').catch(() => []),
        api.get<Array<{ id: string; name: string }>>('/api/notes/folders').catch(() => []),
      ]);
      setSubjectOptions(
        subjs.map((s) => {
          const sec = studySections.find((item) => item.id === s.sectionId || item.internalKey === s.scope);
          const secTag = sec ? sec.name : s.scope === 'gate' ? 'GATE' : s.semesterNumber ? `Sem ${s.semesterNumber}` : s.scope;
          return {
            id: s.id,
            label: `${s.name} (${secTag})`,
          };
        })
      );
      setProjectOptions(projs.map((p) => ({ id: p.id, label: p.title })));
      setFolderOptions(folders.map((f) => ({ id: f.id, label: f.name })));
    } catch {
      // ignore
    }
  }, [studySections]);

  const loadToolsCatalog = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (toolPreviewClientId) params.set('clientId', toolPreviewClientId);
      if (toolCategoryFilter !== 'all') params.set('category', toolCategoryFilter);
      if (toolModuleFilter !== 'all') params.set('module', toolModuleFilter);
      if (toolActionFilter !== 'all') params.set('operation', toolActionFilter);
      if (toolApprovalFilter !== 'all') params.set('requiresApproval', toolApprovalFilter);
      if (toolSearch.trim()) params.set('search', toolSearch.trim());
      params.set('includeSchema', 'true');
      params.set('limit', String(TOOLS_PAGE_SIZE));
      params.set('offset', String(toolPage * TOOLS_PAGE_SIZE));

      const res = await api.get<McpToolsCatalogResponse>(`/api/mcp/tools?${params.toString()}`);
      setToolsCatalog(res.tools || []);
      setToolsTotalCount(res.total || 0);
      setToolsFilteredCount(res.filteredTotal ?? (res.tools || []).length);
      setToolsHasMore(Boolean(res.hasMore));
    } catch {
      // ignore transient error
    }
  }, [
    toolPreviewClientId,
    toolCategoryFilter,
    toolModuleFilter,
    toolActionFilter,
    toolApprovalFilter,
    toolSearch,
    toolPage,
  ]);

  useEffect(() => {
    setToolPage(0);
  }, [toolPreviewClientId, toolCategoryFilter, toolModuleFilter, toolActionFilter, toolApprovalFilter, toolSearch]);

  useEffect(() => {
    void loadAllMcpData();
    void loadScopeOptions();
  }, [loadAllMcpData, loadScopeOptions, mcpRevision]);

  useEffect(() => {
    void loadToolsCatalog();
  }, [loadToolsCatalog, mcpRevision]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit, mcpRevision]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const violetClients = useMemo(
    () => clients.filter((c) => c.clientType === 'violet'),
    [clients]
  );

  useEffect(() => {
    if (!selectedClient) {
      setClientPermsDraft(null);
      setSnippets(null);
      return;
    }
    setClientNameDraft(selectedClient.name);
    setClientTypeDraft(selectedClient.clientType);
    setClientPresetDraft(selectedClient.preset);
    setClientFinanceOptInDraft(selectedClient.financialOptIn);
    setClientAllowWhileLockedDraft(Boolean(selectedClient.allowWhileLocked));
    setClientPermsDraft(JSON.parse(JSON.stringify(selectedClient.permissions)) as McpModulePermissions);
    setClientScopesDraft(JSON.parse(JSON.stringify(selectedClient.scopes || {})) as McpClientScopes);
    if (selectedClient.clientType === 'violet') {
      setSnippetTab('violet');
    }
    api
      .get<ClientSnippetsPayload>(`/api/mcp/clients/${selectedClient.id}/configs`)
      .then(setSnippets)
      .catch(() => setSnippets(null));
  }, [selectedClient]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied to clipboard`, 'success');
    } catch {
      toast('Clipboard copy failed — please copy manually', 'warning');
    }
  };

  // Server lifecycle actions
  const runServerAction = async (action: 'start' | 'stop' | 'restart') => {
    setBusy(true);
    try {
      const next = await api.post<McpServerStatusPayload>(`/api/mcp/server/${action}`, {});
      setStatus(next);
      setConfigDraft(next.config);
      await refreshMcpRevision();
      toast(
        action === 'start'
          ? 'Local MCP server started on loopback'
          : action === 'stop'
          ? 'Local MCP server stopped'
          : 'Local MCP server restarted',
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Server action failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveServerConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const rate = Number(configDraft.rateLimitPerMin ?? 60);
    if (!Number.isFinite(rate) || rate < MCP_RATE_LIMIT_MIN || rate > MCP_RATE_LIMIT_MAX) {
      toast(`Rate limit must be between ${MCP_RATE_LIMIT_MIN} and ${MCP_RATE_LIMIT_MAX} requests/min per client.`, 'error');
      return;
    }
    setBusy(true);
    try {
      const next = await api.put<McpServerStatusPayload>('/api/mcp/config', configDraft);
      setStatus(next);
      setConfigDraft(next.config);
      await refreshMcpRevision();
      toast('MCP server settings saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save MCP settings', 'error');
    } finally {
      setBusy(false);
    }
  };

  const runTestConnection = async () => {
    setBusy(true);
    try {
      const res = await api.post<Record<string, unknown>>('/api/mcp/test-connection', {
        clientId: selectedClientId || undefined,
      });
      setTestResult(res);
      toast(res.ok ? 'MCP connection check passed' : String(res.message || 'MCP server is disabled'), res.ok ? 'success' : 'warning');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Connection test failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const runSafeSelfTest = async () => {
    setBusy(true);
    try {
      const res = await api.post<{
        ok: boolean;
        executedAt: string;
        durationMs: number;
        checks: Array<{ name: string; ok: boolean; detail: string }>;
      }>('/api/mcp/diagnostics/self-test', {});
      setSelfTestResult(res);
      await loadAllMcpData();
      toast(
        res.ok
          ? `Safe diagnostic self-test passed (${res.checks.length} checks in ${res.durationMs} ms)`
          : 'Safe self-test reported one or more issues',
        res.ok ? 'success' : 'warning'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Safe self-test failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyRedactedDiagnosticReport = async () => {
    setBusy(true);
    try {
      const report = await api.get<Record<string, unknown>>('/api/mcp/diagnostics/report');
      await copyText(JSON.stringify(report, null, 2), 'Redacted diagnostic report');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not build diagnostic report', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSetupViolet = async () => {
    setBusy(true);
    try {
      const existingViolet = clients.find((c) => c.clientType === 'violet' && c.status === 'active');
      if (existingViolet) {
        setSelectedClientId(existingViolet.id);
        setSnippetTab('violet');
        toast('Selected active Violet — Personal AI Assistant profile', 'info');
        return;
      }
      const res = await api.post<{ client: McpClientPublic; secretToken: string }>('/api/mcp/clients', {
        name: 'Violet — Personal AI Assistant',
        clientType: 'violet',
        preset: 'no_access',
        financialOptIn: false,
      });
      setRevealedSecret({
        clientName: res.client.name,
        token: res.secretToken,
        reason: 'created',
      });
      setCreateOpen(false);
      setSelectedClientId(res.client.id);
      setSnippetTab('violet');
      await loadAllMcpData();
      await refreshMcpRevision();
      toast('Violet profile created with zero permissions. Authorize desired capabilities below.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to initialize Violet profile', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Client CRUD & token management
  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim()) return;
    setBusy(true);
    try {
      const res = await api.post<{ client: McpClientPublic; secretToken: string }>('/api/mcp/clients', {
        name: newClientName.trim(),
        clientType: newClientType,
        preset: newClientPreset,
        financialOptIn: newClientFinanceOptIn,
        allowWhileLocked: newClientAllowWhileLocked,
      });
      setRevealedSecret({
        clientName: res.client.name,
        token: res.secretToken,
        reason: 'created',
      });
      setCreateOpen(false);
      setNewClientName('');
      setNewClientFinanceOptIn(false);
      setNewClientAllowWhileLocked(false);
      setSelectedClientId(res.client.id);
      await loadAllMcpData();
      await refreshMcpRevision();
      toast(`Created MCP client "${res.client.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create client', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClientEdits = async () => {
    if (!selectedClient || !clientPermsDraft) return;
    setBusy(true);
    try {
      const normalized = normalizePermissions(clientPermsDraft, clientFinanceOptInDraft);
      await api.put<McpClientPublic>(`/api/mcp/clients/${selectedClient.id}`, {
        name: clientNameDraft.trim(),
        clientType: clientTypeDraft,
        preset: clientPresetDraft,
        permissions: normalized,
        scopes: clientScopesDraft,
        financialOptIn: clientFinanceOptInDraft,
        allowWhileLocked: clientAllowWhileLockedDraft,
      });
      await loadAllMcpData();
      await refreshMcpRevision();
      toast(`Updated permissions for "${clientNameDraft.trim()}" (active sessions refreshed)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update client', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRotateToken = async (client: McpClientPublic) => {
    setBusy(true);
    try {
      const res = await api.post<{ client: McpClientPublic; secretToken: string }>(
        `/api/mcp/clients/${client.id}/rotate-token`,
        {}
      );
      setRevealedSecret({
        clientName: res.client.name,
        token: res.secretToken,
        reason: 'rotated',
      });
      await loadAllMcpData();
      await refreshMcpRevision();
      toast(`Rotated bearer token for "${client.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Token rotation failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeClient = async (client: McpClientPublic) => {
    setBusy(true);
    try {
      await api.post(`/api/mcp/clients/${client.id}/revoke`, {});
      await loadAllMcpData();
      await refreshMcpRevision();
      toast(`Revoked "${client.name}" and closed its active sessions`, 'warning');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to revoke client', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteClient = async (clientId: string) => {
    setBusy(true);
    try {
      await api.del(`/api/mcp/clients/${clientId}`);
      setConfirmDeleteClientId(null);
      await loadAllMcpData();
      await refreshMcpRevision();
      toast('Deleted MCP client credential', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete client', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Approval Queue actions
  const handleApprove = async (approvalId: string) => {
    setBusy(true);
    try {
      await api.post(`/api/mcp/approvals/${approvalId}/approve`, {});
      await loadAllMcpData();
      await loadAudit();
      await refreshMcpRevision();
      await refreshNotifications();
      bumpDataRevision();
      toast('Approved & executed MCP action', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Approval execution failed', 'error');
      await loadAllMcpData();
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (approvalId: string) => {
    setBusy(true);
    try {
      await api.post(`/api/mcp/approvals/${approvalId}/reject`, {
        reason: rejectReason.trim() || 'Rejected by user in Procurator UI',
      });
      setRejectingId(null);
      setRejectReason('');
      await loadAllMcpData();
      await loadAudit();
      await refreshMcpRevision();
      await refreshNotifications();
      toast('Rejected MCP approval request', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Reject failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setBusy(true);
    try {
      await api.post(`/api/mcp/sessions/${sessionId}/revoke`, {});
      await loadAllMcpData();
      await refreshMcpRevision();
      toast('Revoked active MCP session', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to revoke session', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAudit = async (format: 'json' | 'csv') => {
    try {
      const params = new URLSearchParams({ format });
      if (auditSearch.trim()) params.set('search', auditSearch.trim());
      if (auditDecision !== 'all') params.set('decision', auditDecision);
      if (auditClientId !== 'all') params.set('clientId', auditClientId);
      if (auditModule !== 'all') params.set('module', auditModule);
      await downloadAuthorizedFile(
        `/api/mcp/audit/export?${params.toString()}`,
        `procurator-mcp-audit.${format}`
      );
      toast(`Exported MCP audit log (${format.toUpperCase()})`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Audit export failed', 'error');
    }
  };

  const handlePurgeAudit = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ deletedCount: number }>('/api/mcp/audit/purge', {});
      await loadAudit();
      toast(`Purged ${res.deletedCount} expired audit entries`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Purge failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleScopeItem = (key: keyof McpClientScopes, id: string) => {
    setClientScopesDraft((prev) => {
      const cur = prev[key] || [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      return { ...prev, [key]: next };
    });
  };

  const pendingCount = status?.pendingApprovalsCount || 0;
  const runtimeBadge = useMemo(() => {
    const state = status?.runtimeState || 'disabled';
    if (state === 'running') {
      return {
        label: 'Running (Loopback)',
        color: 'var(--pr-success)',
        icon: CheckCircle2,
      };
    }
    if (state === 'locked') {
      const trustedCount = status?.trustedLockedClientsCount || 0;
      return {
        label: trustedCount > 0 ? `Locked (${trustedCount} trusted active)` : 'Blocked (App Locked)',
        color: 'var(--pr-warning)',
        icon: Lock,
      };
    }
    if (state === 'failed') {
      return {
        label: 'Error',
        color: 'var(--pr-error)',
        icon: AlertTriangle,
      };
    }
    return {
      label: 'Disabled (Default-Deny)',
      color: 'var(--pr-text-secondary)',
      icon: PauseCircle,
    };
  }, [status?.runtimeState]);

  const RuntimeIcon = runtimeBadge.icon;

  const activeSnippetJson = useMemo(() => {
    if (!snippets) return '';
    const obj =
      snippetTab === 'violet'
        ? snippets.violetCompactHttp
        : snippetTab === 'claude'
        ? snippets.claudeDesktopStdio
        : snippetTab === 'cursor'
        ? snippets.cursorStdio
        : snippetTab === 'vscode'
        ? snippets.vscodeMcp
        : snippets.genericStreamableHttp;
    return JSON.stringify(obj, null, 2);
  }, [snippets, snippetTab]);

  const confirmModalRecords = confirmApprovalTarget?.preview?.affectedRecords || [];
  const confirmModalConsequences =
    confirmApprovalTarget?.preview?.consequences && confirmApprovalTarget.preview.consequences.length > 0
      ? confirmApprovalTarget.preview.consequences
      : confirmApprovalTarget?.preview?.sideEffects || [];
  const confirmModalModuleMeta = confirmApprovalTarget
    ? MCP_MODULE_LIST.find((m) => m.id === confirmApprovalTarget.module)
    : undefined;
  const confirmModalIsDelete = confirmApprovalTarget?.operation === 'delete';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
            <Bot size={17} style={{ color: 'var(--pr-accent)' }} />
            AI & Local MCP Server Control Console
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Default-deny local-only MCP server with per-client bearer tokens, scoped permissions, UI write approvals, and Safe Notes Vault isolation.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium whitespace-nowrap shrink-0">
          <RuntimeIcon size={14} style={{ color: runtimeBadge.color }} />
          <span style={{ color: runtimeBadge.color }}>{runtimeBadge.label}</span>
          <span aria-hidden="true" style={{ color: 'var(--pr-text-secondary)' }}>·</span>
          <span className="font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
            {status?.toolCountTotal ?? 0} tools
          </span>
        </div>
      </div>

      {/* Reveal-Once Secret Token Banner */}
      {revealedSecret && (
        <div
          className="pr-panel p-4 space-y-2 border"
          style={{
            backgroundColor: 'var(--pr-accent-subtle-bg)',
            borderColor: 'var(--pr-accent-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              <KeyRound size={14} style={{ color: 'var(--pr-accent)' }} />
              <span>
                One-Time Bearer Token ({revealedSecret.reason === 'created' ? 'Created' : 'Rotated'} for {revealedSecret.clientName})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRevealedSecret(null)}
              className="pr-icon-btn"
              title="Dismiss token banner"
              aria-label="Dismiss token banner"
            >
              <X size={14} />
            </button>
          </div>
          <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            Copy and save this secret token now. Only its salted scrypt hash is stored — it will never be displayed again.
          </p>
          <div className="flex items-center gap-2">
            <code
              className="flex-1 px-3 py-2 rounded border font-mono text-xs select-all overflow-x-auto"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-heading)',
              }}
            >
              {revealedSecret.token}
            </code>
            <button
              type="button"
              onClick={() => copyText(revealedSecret.token, 'MCP Bearer Token')}
              className="pr-btn-accent px-3 py-2 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Copy size={13} /> Copy Token
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div
        className="flex flex-wrap items-center gap-1 p-1 rounded-lg border"
        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
      >
        {(
          [
            { id: 'server', label: 'Server & Status' },
            { id: 'clients', label: `Clients & Permissions (${clients.length})` },
            { id: 'tools', label: `Tools (${status?.toolCountTotal ?? toolsCatalog.length})` },
            { id: 'approvals', label: pendingCount > 0 ? `Approvals (${pendingCount})` : 'Approvals' },
            { id: 'sessions', label: `Sessions (${sessions.filter((s) => !s.revokedAt).length})` },
            { id: 'audit', label: 'Audit Log' },
          ] as Array<{ id: McpTabId; label: string }>
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{
                backgroundColor: isActive ? 'var(--pr-panel-bg)' : 'transparent',
                color: isActive ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                border: isActive ? '1px solid var(--pr-border)' : '1px solid transparent',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: SERVER & STATUS                                                */}
      {/* ===================================================================== */}
      {activeTab === 'server' && (
        <div className="space-y-4">
          <div className="pr-panel p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                  Local MCP Server Runtime
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  <span>Loopback Only</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">Version {status?.serverVersion || '1.0.0'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{status?.activeClientsCount ?? 0} active clients</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{status?.activeSessionsCount ?? 0} live sessions</span>
                  {(status?.trustedLockedClientsCount ?? 0) > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular" style={{ color: 'var(--pr-accent)' }}>
                        {status?.trustedLockedClientsCount} trusted while locked
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {status?.config.enabled ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runServerAction('restart')}
                      className="pr-btn text-xs px-3 py-1.5 flex items-center gap-1.5"
                    >
                      <RotateCw size={13} /> Restart
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runServerAction('stop')}
                      className="pr-btn text-xs px-3 py-1.5 flex items-center gap-1.5"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Square size={13} /> Stop Server
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runServerAction('start')}
                    className="pr-btn-accent text-xs px-3.5 py-1.5 flex items-center gap-1.5"
                  >
                    <Play size={13} /> Start Local MCP Server
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={runTestConnection}
                  className="pr-btn text-xs px-3 py-1.5 flex items-center gap-1.5"
                >
                  <RefreshCw size={13} /> Test Connection
                </button>
              </div>
            </div>

            {testResult && (
              <div
                className="p-3 rounded border font-mono text-[11px] space-y-1"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  {testResult.ok ? (
                    <CheckCircle2 size={13} style={{ color: 'var(--pr-success)' }} />
                  ) : (
                    <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
                  )}
                  <span>{testResult.ok ? 'Loopback MCP Ready' : String(testResult.message || 'Unavailable')}</span>
                </div>
                {Boolean(testResult.ok) && (
                  <div style={{ color: 'var(--pr-text-secondary)' }}>
                    Endpoint: {String(testResult.httpEndpointUrl)} · Total tools: {String(testResult.totalTools)} · Latency: {String(testResult.latencyMs)} ms
                  </div>
                )}
              </div>
            )}

            {/* Transport Endpoints */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="space-y-1.5">
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Streamable HTTP Endpoint (Loopback)
                </div>
                <div className="flex items-center gap-2">
                  <code
                    className="flex-1 px-2.5 py-1.5 rounded border font-mono text-[11px] truncate"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    {status?.httpEndpointUrl || 'http://127.0.0.1:3000/api/mcp'}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText(status?.httpEndpointUrl || 'http://127.0.0.1:3000/api/mcp', 'Endpoint URL')}
                    className="pr-btn px-2.5 py-1.5 text-[11px]"
                  >
                    <Copy size={12} />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <Terminal size={12} /> Stdio Entrypoint Command
                </div>
                <div className="flex items-center gap-2">
                  <code
                    className="flex-1 px-2.5 py-1.5 rounded border font-mono text-[11px] truncate"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    npm run mcp:stdio
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText('npm run mcp:stdio', 'Stdio command')}
                    className="pr-btn px-2.5 py-1.5 text-[11px]"
                  >
                    <Copy size={12} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <DesktopBackgroundSettingsCard />

          {/* Live Diagnostics & Violet Telemetry Panel */}
          {diagnostics && (
            <div className="pr-panel p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                  <Activity size={14} style={{ color: 'var(--pr-accent)' }} />
                  Server Diagnostics, Quotas &amp; Coordinator Health
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runSafeSelfTest()}
                    className="pr-btn px-2.5 py-1 text-[11px] flex items-center gap-1"
                  >
                    <ShieldCheck size={11} /> Run Safe Self-Test
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void copyRedactedDiagnosticReport()}
                    className="pr-btn px-2.5 py-1 text-[11px] flex items-center gap-1"
                  >
                    <Copy size={11} /> Copy Redacted Report
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadAllMcpData()}
                    className="pr-btn px-2.5 py-1 text-[11px] flex items-center gap-1"
                  >
                    <RefreshCw size={11} /> Refresh
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Requests / Tool Execs (1m)</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.requestsPerMin ?? 0} req · {diagnostics.toolExecutionsPerMin ?? 0} tools
                  </div>
                </div>
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Latency (Avg / p95)</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.avgLatencyMs !== null
                      ? `${diagnostics.avgLatencyMs} ms / ${diagnostics.p95LatencyMs ?? diagnostics.avgLatencyMs} ms`
                      : 'No calls yet'}
                  </div>
                </div>
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Coordinator (Active / Queue)</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.coordinator?.activeOperations ?? 0} active · {diagnostics.coordinator?.pendingWrites ?? 0} queued
                  </div>
                </div>
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Core Memory (RSS / Heap)</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.runtime
                      ? `${diagnostics.runtime.rssMb} MB / ${diagnostics.runtime.heapUsedMb} MB`
                      : 'N/A'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>MCP Protocol</div>
                  <div className="font-mono font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.protocolVersion}
                  </div>
                </div>
                <div className="p-2 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Last Request</div>
                  <div className="font-mono truncate mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.lastRequestTool || 'None'}
                    {diagnostics.lastRequestStatus ? ` (${diagnostics.lastRequestStatus})` : ''}
                  </div>
                </div>
                <div className="p-2 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Recorded Calls / 429s</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.totalRequestsRecorded} / {diagnostics.rateLimitViolations ?? 0}
                  </div>
                </div>
                <div className="p-2 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div className="text-[10px] uppercase" style={{ color: 'var(--pr-text-secondary)' }}>Conflicts / Timeouts</div>
                  <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                    {diagnostics.coordinator?.conflictCount ?? 0} / {diagnostics.coordinator?.timeoutCount ?? 0}
                  </div>
                </div>
              </div>

              {selfTestResult && (
                <div
                  className="p-2.5 rounded border space-y-1.5"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: selfTestResult.ok ? 'var(--pr-success)' : 'var(--pr-warning)',
                  }}
                >
                  <div className="flex items-center justify-between font-medium">
                    <span className="flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      {selfTestResult.ok ? (
                        <CheckCircle2 size={13} style={{ color: 'var(--pr-success)' }} />
                      ) : (
                        <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
                      )}
                      Safe Self-Test {selfTestResult.ok ? 'Passed' : 'Warnings'} ({selfTestResult.durationMs} ms)
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelfTestResult(null)}
                      className="text-[11px] cursor-pointer"
                      style={{ color: 'var(--pr-text-secondary)' }}
                    >
                      Dismiss
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                    {selfTestResult.checks.map((chk) => (
                      <div key={chk.name} className="flex items-center gap-1.5 truncate">
                        {chk.ok ? (
                          <Check size={11} style={{ color: 'var(--pr-success)' }} className="shrink-0" />
                        ) : (
                          <XCircle size={11} style={{ color: 'var(--pr-error)' }} className="shrink-0" />
                        )}
                        <span className="font-medium shrink-0">{chk.name}:</span>
                        <span className="truncate" style={{ color: 'var(--pr-text-secondary)' }}>{chk.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[11px] font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Compact Discovery URL (Recommended for Violet / Qwen3.5-2B 4096-token budget)
                </div>
                <div className="flex items-center gap-2">
                  <code
                    className="flex-1 px-2.5 py-1.5 rounded border font-mono text-[11px] truncate"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    {diagnostics.compactHttpEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText(diagnostics.compactHttpEndpointUrl, 'Compact Discovery URL')}
                    className="pr-btn px-2.5 py-1.5 text-[11px]"
                  >
                    <Copy size={12} />
                  </button>
                </div>
              </div>

              {diagnostics.rateLimitStatusByClient && diagnostics.rateLimitStatusByClient.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Per-Client Rate Limit Quotas (Rolling 60s Window)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {diagnostics.rateLimitStatusByClient.map((q) => (
                      <div
                        key={q.clientId}
                        className="px-2.5 py-1 rounded border text-[11px] font-mono-tabular"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <strong style={{ color: 'var(--pr-heading)' }}>{q.clientName}</strong>: {q.used}/{q.limit} ({q.remaining} left · reset {q.resetInSeconds}s
                        {q.rejectedCount > 0 ? ` · ${q.rejectedCount} rejected` : ''})
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {diagnostics.authorizedToolsByClient.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Authorized Tools by Client
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {diagnostics.authorizedToolsByClient.map((c) => (
                      <div
                        key={c.clientId}
                        className="px-2.5 py-1 rounded border text-[11px] font-mono-tabular"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <strong style={{ color: 'var(--pr-heading)' }}>{c.clientName}</strong>: {c.authorizedToolCount} tools ({c.status})
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {diagnostics.recentErrors.length > 0 && (
                <div className="space-y-1 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="text-[11px] font-medium" style={{ color: 'var(--pr-error)' }}>
                    Recent Diagnostic Errors ({diagnostics.recentErrors.length})
                  </div>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {diagnostics.recentErrors.slice(0, 6).map((errItem, idx) => (
                      <div key={idx} className="text-[11px] font-mono truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        [{errItem.timestamp.slice(11, 19)}] {errItem.code}: {errItem.message}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Security & Transport Settings Form */}
          <form onSubmit={saveServerConfig} className="pr-panel p-4 space-y-4 text-xs">
            <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Transport & Security Limits
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Loopback Host</span>
                <select
                  value={configDraft.httpHost || '127.0.0.1'}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, httpHost: e.target.value }))}
                  className="pr-input w-full font-mono"
                >
                  <option value="127.0.0.1">127.0.0.1 (IPv4 Loopback)</option>
                  <option value="localhost">localhost</option>
                  <option value="::1">::1 (IPv6 Loopback)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Session TTL (minutes)</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={configDraft.sessionTtlMinutes ?? 60}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, sessionTtlMinutes: Number(e.target.value) }))}
                  className="pr-input w-full font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>
                  Rate Limit ({MCP_RATE_LIMIT_MIN}–{MCP_RATE_LIMIT_MAX} req / min / client)
                </span>
                <input
                  type="number"
                  min={MCP_RATE_LIMIT_MIN}
                  max={MCP_RATE_LIMIT_MAX}
                  value={configDraft.rateLimitPerMin ?? 60}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, rateLimitPerMin: Number(e.target.value) }))}
                  className="pr-input w-full font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Max Payload Size (bytes)</span>
                <input
                  type="number"
                  min={16384}
                  max={1048576}
                  step={1024}
                  value={configDraft.maxPayloadBytes ?? 262144}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, maxPayloadBytes: Number(e.target.value) }))}
                  className="pr-input w-full font-mono-tabular"
                />
              </label>

              <label className="space-y-1">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Audit Log Retention (days)</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={configDraft.auditRetentionDays ?? 90}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, auditRetentionDays: Number(e.target.value) }))}
                  className="pr-input w-full font-mono-tabular"
                />
              </label>

              <label className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={Boolean(configDraft.httpEnabled)}
                  onChange={(e) => setConfigDraft((p) => ({ ...p, httpEnabled: e.target.checked }))}
                />
                <span>Allow Streamable HTTP Loopback Transport</span>
              </label>
            </div>

            <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-2" style={{ color: 'var(--pr-text-secondary)' }}>
                <ShieldCheck size={14} style={{ color: 'var(--pr-success)' }} />
                <span>
                  Safe Notes, Vault attachments, PINs, and recovery keys are permanently isolated and never accessible to MCP.
                </span>
              </div>
              <button type="submit" disabled={busy} className="pr-btn-accent px-4 py-1.5 text-xs whitespace-nowrap shrink-0">
                Save Configuration
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CLIENTS & PERMISSIONS                                          */}
      {/* ===================================================================== */}
      {activeTab === 'clients' && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div style={{ color: 'var(--pr-text-secondary)' }}>
              Each external AI client receives an independent scrypt-hashed bearer token (`pr_mcp_*`) and granular 12-operation module matrix.
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={handleQuickSetupViolet}
                className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
                style={{ borderColor: 'var(--pr-accent-border)', color: 'var(--pr-accent)' }}
              >
                <Sparkles size={13} /> {violetClients.length > 0 ? 'Select Violet Profile' : 'Setup Violet Assistant'}
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen((v) => !v)}
                className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus size={13} /> New MCP Client
              </button>
            </div>
          </div>

          {createOpen && (
            <form onSubmit={handleCreateClient} className="pr-panel p-4 space-y-3">
              <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Register New MCP Client
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Client Name</span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    placeholder="e.g., Violet — Personal AI Assistant"
                    className="pr-input w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Client Type</span>
                  <select
                    value={newClientType}
                    onChange={(e) => {
                      const nextType = e.target.value as McpClientType;
                      setNewClientType(nextType);
                      if (nextType === 'violet') {
                        setNewClientPreset('no_access');
                        if (!newClientName.trim()) {
                          setNewClientName('Violet — Personal AI Assistant');
                        }
                      }
                    }}
                    className="pr-input w-full"
                  >
                    {CLIENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Initial Permission Preset</span>
                  <select
                    value={newClientPreset}
                    onChange={(e) => setNewClientPreset(e.target.value as McpPermissionPreset)}
                    className="pr-input w-full"
                  >
                    {PRESET_OPTIONS.filter((p) => p.value !== 'custom').map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={newClientFinanceOptIn}
                  onChange={(e) => setNewClientFinanceOptIn(e.target.checked)}
                />
                <span>
                  Opt in to Money Manager (Finance) access (off by default; Finance writes still require UI approval)
                </span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={newClientAllowWhileLocked}
                  onChange={(e) => setNewClientAllowWhileLocked(e.target.checked)}
                />
                <span>
                  Allow trusted locked-state access for authorized ordinary records (Safe Notes Vault stays excluded; deletions still require unlock &amp; approval)
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setCreateOpen(false)} className="pr-btn px-3 py-1.5">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="pr-btn-accent px-3.5 py-1.5">
                  Create & Reveal Token
                </button>
              </div>
            </form>
          )}

          {clients.length === 0 ? (
            <div className="pr-panel p-8 text-center space-y-2">
              <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                No MCP Clients Configured
              </div>
              <p style={{ color: 'var(--pr-text-secondary)' }}>
                Create a client credential for Claude Desktop, Cursor, VS Code, or a local automation script to connect.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Client List */}
              <div className="lg:col-span-4 pr-panel divide-y overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
                {clients.map((c) => {
                  const isSel = c.id === selectedClientId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedClientId(c.id)}
                      className="w-full text-left p-3 transition-colors cursor-pointer"
                      style={{
                        backgroundColor: isSel ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        borderColor: 'var(--pr-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          {c.name}
                        </span>
                        <span
                          className="text-[11px] font-medium whitespace-nowrap"
                          style={{ color: c.status === 'active' ? 'var(--pr-success)' : 'var(--pr-error)' }}
                        >
                          {c.status === 'active' ? 'Active' : 'Revoked'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                        <span>{c.tokenPrefix}</span>
                        <span aria-hidden="true">·</span>
                        <span>{c.preset.replace(/_/g, ' ')}</span>
                        {c.financialOptIn && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span style={{ color: 'var(--pr-warning)' }}>Finance opt-in</span>
                          </>
                        )}
                        {c.allowWhileLocked && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span style={{ color: 'var(--pr-accent)' }}>Locked access</span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Client Editor & Snippets */}
              {selectedClient && clientPermsDraft && (
                <div className="lg:col-span-8 space-y-4">
                  <div className="pr-panel p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                      <div>
                        <div className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                          {selectedClient.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                          Prefix: {selectedClient.tokenPrefix} · Created {selectedClient.createdAt.slice(0, 10)}
                          {selectedClient.lastUsedAt ? ` · Last used ${selectedClient.lastUsedAt.slice(0, 16).replace('T', ' ')}` : ' · Never used'}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRotateToken(selectedClient)}
                          className="pr-btn px-2.5 py-1 text-[11px] flex items-center gap-1"
                        >
                          <KeyRound size={12} /> Rotate Token
                        </button>
                        {selectedClient.status === 'active' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRevokeClient(selectedClient)}
                            className="pr-btn px-2.5 py-1 text-[11px]"
                            style={{ color: 'var(--pr-warning)' }}
                          >
                            Revoke
                          </button>
                        )}
                        {confirmDeleteClientId === selectedClient.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteClient(selectedClient.id)}
                              className="pr-btn px-2 py-1 text-[11px]"
                              style={{ color: 'var(--pr-error)' }}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteClientId(null)}
                              className="pr-btn px-2 py-1 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteClientId(selectedClient.id)}
                            className="pr-icon-btn"
                            title="Delete client"
                            aria-label="Delete client"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Basic client metadata & Preset */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="space-y-1">
                        <span style={{ color: 'var(--pr-text-secondary)' }}>Name</span>
                        <input
                          type="text"
                          value={clientNameDraft}
                          onChange={(e) => setClientNameDraft(e.target.value)}
                          className="pr-input w-full"
                        />
                      </label>
                      <label className="space-y-1">
                        <span style={{ color: 'var(--pr-text-secondary)' }}>Type</span>
                        <select
                          value={clientTypeDraft}
                          onChange={(e) => setClientTypeDraft(e.target.value as McpClientType)}
                          className="pr-input w-full"
                        >
                          {CLIENT_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span style={{ color: 'var(--pr-text-secondary)' }}>Permission Preset</span>
                        <select
                          value={clientPresetDraft}
                          onChange={(e) => {
                            const p = e.target.value as McpPermissionPreset;
                            setClientPresetDraft(p);
                            if (p !== 'custom') {
                              setClientPermsDraft(buildPermissionsForPreset(p, clientFinanceOptInDraft));
                            }
                          }}
                          className="pr-input w-full"
                        >
                          {PRESET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {/* Explicit Finance Opt-In Toggle */}
                    <div
                      className="p-3 rounded border flex flex-wrap items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="flex items-start gap-2">
                        <ShieldAlert size={15} className="shrink-0 mt-0.5" style={{ color: 'var(--pr-warning)' }} />
                        <div>
                          <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                            Money Manager (Finance) Explicit Opt-In
                          </div>
                          <div style={{ color: 'var(--pr-text-secondary)' }}>
                            Disabled by default even on Full Access. Finance writes and component purchases still require UI approval.
                          </div>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 font-medium shrink-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clientFinanceOptInDraft}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setClientFinanceOptInDraft(checked);
                            setClientPermsDraft((prev) => normalizePermissions(prev, checked));
                          }}
                        />
                        <span>Allow Finance</span>
                      </label>
                    </div>

                    {/* Trusted Locked-State Access Toggle */}
                    <div
                      className="p-3 rounded border flex flex-wrap items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="flex items-start gap-2">
                        <Lock size={15} className="shrink-0 mt-0.5" style={{ color: 'var(--pr-accent)' }} />
                        <div>
                          <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                            Trusted Locked-State Access (Background &amp; Locked GUI)
                          </div>
                          <div style={{ color: 'var(--pr-text-secondary)' }}>
                            Off by default. Allows this authenticated client to run authorized non-destructive operations on ordinary records while Procurator is locked or minimized to the system tray. Safe Notes Vault stays permanently isolated and deletions still require unlock + UI confirmation.
                          </div>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 font-medium shrink-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clientAllowWhileLockedDraft}
                          onChange={(e) => setClientAllowWhileLockedDraft(e.target.checked)}
                        />
                        <span>Allow While Locked</span>
                      </label>
                    </div>

                    {/* 17-Module x 12-Operation Permission Matrix */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        <span>Granular 12-Operation Permission Matrix (each operation toggles independently)</span>
                        {selectedClient.clientType === 'violet' && selectedClient.preset === 'no_access' && (
                          <span className="font-medium" style={{ color: 'var(--pr-warning)' }}>
                            Violet starts with zero access — choose a preset or enable individual cells below.
                          </span>
                        )}
                      </div>
                      <div className="overflow-x-auto border rounded" style={{ borderColor: 'var(--pr-border)' }}>
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                              <th className="py-2 pl-2.5 pr-3 sticky left-0 z-10 min-w-[180px]" style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                                Module
                              </th>
                              {MCP_OPERATION_LIST.map((op) => (
                                <th
                                  key={op.id}
                                  className="py-2 px-1.5 text-center whitespace-nowrap"
                                  title={op.description}
                                  style={op.destructive ? { color: 'var(--pr-error)' } : undefined}
                                >
                                  {op.shortLabel}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {MCP_MODULE_LIST.map((mod) => {
                              const rowPerms = clientPermsDraft[mod.id] || { ...EMPTY_CRUD };
                              const financeLocked = mod.id === 'finance' && !clientFinanceOptInDraft;
                              return (
                                <tr key={mod.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                                  <td className="py-2 pl-2.5 pr-3 sticky left-0 z-10" style={{ backgroundColor: 'var(--pr-panel-bg)' }}>
                                    <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                                      {mod.label}
                                    </div>
                                    <div className="text-[10px] truncate max-w-[200px]" title={mod.description} style={{ color: 'var(--pr-text-secondary)' }}>
                                      {mod.description}
                                    </div>
                                  </td>
                                  {MCP_OPERATION_LIST.map((op) => {
                                    const verb = op.id;
                                    const disabled =
                                      financeLocked ||
                                      (Boolean(mod.readOnlyOnly) && verb !== 'read' && verb !== 'search' && verb !== 'export');
                                    return (
                                      <td key={verb} className="py-2 px-1.5 text-center">
                                        <input
                                          type="checkbox"
                                          aria-label={`${mod.label} ${op.label}`}
                                          disabled={disabled}
                                          checked={Boolean(rowPerms[verb]) && !disabled}
                                          onChange={(e) => {
                                            setClientPresetDraft('custom');
                                            setClientPermsDraft((prev) => {
                                              if (!prev) return prev;
                                              return {
                                                ...prev,
                                                [mod.id]: {
                                                  ...(prev[mod.id] || EMPTY_CRUD),
                                                  [verb]: e.target.checked,
                                                },
                                              };
                                            });
                                          }}
                                        />
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Scope Restrictions */}
                    <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          Optional Resource Scopes
                        </div>
                        <div style={{ color: 'var(--pr-text-secondary)' }}>
                          Leave empty to allow all non-vault records in permitted modules, or select specific allowed IDs.
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="p-2.5 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                          <div className="font-medium">Allowed Subjects ({(clientScopesDraft.allowedSubjectIds || []).length || 'All'})</div>
                          <div className="max-h-32 overflow-y-auto space-y-1">
                            {subjectOptions.map((opt) => (
                              <label key={opt.id} className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={(clientScopesDraft.allowedSubjectIds || []).includes(opt.id)}
                                  onChange={() => toggleScopeItem('allowedSubjectIds', opt.id)}
                                />
                                <span className="truncate">{opt.label}</span>
                              </label>
                            ))}
                            {subjectOptions.length === 0 && (
                              <span style={{ color: 'var(--pr-text-secondary)' }}>No subjects yet</span>
                            )}
                          </div>
                        </div>

                        <div className="p-2.5 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                          <div className="font-medium">Allowed Projects ({(clientScopesDraft.allowedProjectIds || []).length || 'All'})</div>
                          <div className="max-h-32 overflow-y-auto space-y-1">
                            {projectOptions.map((opt) => (
                              <label key={opt.id} className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={(clientScopesDraft.allowedProjectIds || []).includes(opt.id)}
                                  onChange={() => toggleScopeItem('allowedProjectIds', opt.id)}
                                />
                                <span className="truncate">{opt.label}</span>
                              </label>
                            ))}
                            {projectOptions.length === 0 && (
                              <span style={{ color: 'var(--pr-text-secondary)' }}>No projects yet</span>
                            )}
                          </div>
                        </div>

                        <div className="p-2.5 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                          <div className="font-medium">Allowed Note Folders ({(clientScopesDraft.allowedFolderIds || []).length || 'All'})</div>
                          <div className="max-h-32 overflow-y-auto space-y-1">
                            {folderOptions.map((opt) => (
                              <label key={opt.id} className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={(clientScopesDraft.allowedFolderIds || []).includes(opt.id)}
                                  onChange={() => toggleScopeItem('allowedFolderIds', opt.id)}
                                />
                                <span className="truncate">{opt.label}</span>
                              </label>
                            ))}
                            {folderOptions.length === 0 && (
                              <span style={{ color: 'var(--pr-text-secondary)' }}>No note folders yet</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleSaveClientEdits}
                        className="pr-btn-accent px-4 py-1.5 text-xs"
                      >
                        Save Permissions & Scopes
                      </button>
                    </div>
                  </div>

                  {/* Redacted Client Config Snippets */}
                  {snippets && (
                    <div className="pr-panel p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          Client Configuration Snippets (Token Redacted)
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              { id: 'violet', label: 'Violet Compact HTTP' },
                              { id: 'claude', label: 'Claude Desktop' },
                              { id: 'cursor', label: 'Cursor' },
                              { id: 'vscode', label: 'VS Code' },
                              { id: 'http', label: 'Streamable HTTP' },
                            ] as const
                          ).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setSnippetTab(t.id)}
                              className="px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer"
                              style={{
                                backgroundColor: snippetTab === t.id ? 'var(--pr-button-bg)' : 'transparent',
                                color: snippetTab === t.id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                              }}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <pre
                        className="p-3 rounded border font-mono text-[11px] overflow-x-auto"
                        style={{
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                          borderColor: 'var(--pr-border)',
                          color: 'var(--pr-text-primary)',
                        }}
                      >
                        {activeSnippetJson}
                      </pre>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          Replace the placeholder with the one-time token shown at creation/rotation.
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(activeSnippetJson, 'Configuration snippet')}
                          className="pr-btn px-3 py-1 text-[11px] flex items-center gap-1.5"
                        >
                          <Copy size={12} /> Copy Snippet
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: PENDING APPROVALS QUEUE                                        */}
      {/* ===================================================================== */}
      {activeTab === 'approvals' && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div style={{ color: 'var(--pr-text-secondary)' }}>
              Destructive deletes, reschedules, Finance mutations, purchases, and restores wait here for your explicit confirmation.
            </div>
            <div className="flex items-center gap-1">
              {(['pending', 'all', 'consumed', 'rejected', 'expired'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setApprovalFilter(f)}
                  className="px-2.5 py-1 rounded text-xs capitalize cursor-pointer"
                  style={{
                    backgroundColor: approvalFilter === f ? 'var(--pr-button-bg)' : 'transparent',
                    color: approvalFilter === f ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {approvals.length === 0 ? (
            <div className="pr-panel p-8 text-center space-y-1.5">
              <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                No {approvalFilter === 'all' ? '' : `${approvalFilter} `}approval requests
              </div>
              <p style={{ color: 'var(--pr-text-secondary)' }}>
                When an MCP client requests a write or destructive change requiring confirmation, its preview diff will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {approvals.map((ap) => {
                const isPending = ap.status === 'pending';
                const statusColor =
                  ap.status === 'consumed'
                    ? 'var(--pr-success)'
                    : ap.status === 'pending'
                    ? 'var(--pr-accent)'
                    : ap.status === 'rejected'
                    ? 'var(--pr-error)'
                    : 'var(--pr-text-secondary)';
                return (
                  <div key={ap.id} className="pr-panel p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                          {ap.summary}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          <span>Client: {ap.clientName || ap.clientId}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{ap.toolName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">Expires {ap.expiresAt.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                      </div>
                      <span className="text-xs font-semibold uppercase" style={{ color: statusColor }}>
                        {ap.status}
                      </span>
                    </div>

                    {(ap.preview?.affectedRecords || []).length > 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Affected records:{' '}
                        {(ap.preview?.affectedRecords || []).map((r) => `${r.entityType}: ${r.label}`).join(' · ')}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                          Before
                        </div>
                        <pre
                          className="p-2.5 rounded border font-mono text-[11px] overflow-x-auto max-h-40"
                          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                        >
                          {JSON.stringify(ap.preview?.before ?? null, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                          Proposed After
                        </div>
                        <pre
                          className="p-2.5 rounded border font-mono text-[11px] overflow-x-auto max-h-40"
                          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                        >
                          {JSON.stringify(ap.preview?.after ?? null, null, 2)}
                        </pre>
                      </div>
                    </div>

                    {(ap.preview?.affectedLinks || []).length > 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Affected links:{' '}
                        {(ap.preview?.affectedLinks || [])
                          .map((l) => `${l.relation} (${l.entityType}: ${l.label})`)
                          .join(' · ')}
                      </div>
                    )}

                    {(ap.preview?.sideEffects || []).length > 0 && (
                      <ul className="list-disc pl-4 text-[11px] space-y-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        {(ap.preview?.sideEffects || []).map((eff, idx) => (
                          <li key={idx}>{eff}</li>
                        ))}
                      </ul>
                    )}

                    {ap.errorMessage && (
                      <div className="text-[11px]" style={{ color: 'var(--pr-error)' }}>
                        Note: {ap.errorMessage}
                      </div>
                    )}

                    {isPending && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                        {rejectingId === ap.id ? (
                          <div className="flex items-center gap-2 flex-1 justify-end">
                            <input
                              type="text"
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Optional rejection reason..."
                              className="pr-input max-w-xs text-xs"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleReject(ap.id)}
                              className="pr-btn px-3 py-1.5 text-xs"
                              style={{ color: 'var(--pr-error)' }}
                            >
                              Confirm Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectReason('');
                              }}
                              className="pr-btn px-3 py-1.5 text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setRejectingId(ap.id)}
                              className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1"
                            >
                              <XCircle size={13} /> Reject
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmApprovalTarget(ap)}
                              className={ap.operation === 'delete' ? 'pr-btn px-3.5 py-1.5 text-xs flex items-center gap-1' : 'pr-btn-accent px-3.5 py-1.5 text-xs flex items-center gap-1'}
                              style={ap.operation === 'delete' ? { color: 'var(--pr-error)', borderColor: 'var(--pr-error)' } : undefined}
                            >
                              <Check size={13} /> {ap.operation === 'delete' ? 'Review & Confirm Delete' : 'Review & Approve'}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: ACTIVE SESSIONS                                                */}
      {/* ===================================================================== */}
      {activeTab === 'sessions' && (
        <div className="pr-panel overflow-hidden text-xs">
          {sessions.length === 0 ? (
            <div className="p-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
              No MCP client sessions recorded yet.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                  <th className="p-3">Client</th>
                  <th className="p-3">Transport</th>
                  <th className="p-3">Started</th>
                  <th className="p-3">Expires</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const expired = Date.parse(s.expiresAt) <= Date.now();
                  const active = !s.revokedAt && !expired;
                  return (
                    <tr key={s.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                      <td className="p-3">
                        <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                          {s.clientName || s.clientId}
                        </div>
                        <div className="font-mono text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {s.id.slice(0, 12)}… · {s.remoteInfo || 'loopback'}
                        </div>
                      </td>
                      <td className="p-3 font-mono">{s.transport}</td>
                      <td className="p-3 font-mono-tabular">{s.createdAt.slice(0, 19).replace('T', ' ')}</td>
                      <td className="p-3 font-mono-tabular">{s.expiresAt.slice(0, 19).replace('T', ' ')}</td>
                      <td className="p-3">
                        <span style={{ color: active ? 'var(--pr-success)' : 'var(--pr-text-secondary)' }}>
                          {s.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Active'}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        {active && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRevokeSession(s.id)}
                            className="pr-btn px-2.5 py-1 text-[11px]"
                            style={{ color: 'var(--pr-error)' }}
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: AUDIT LOG                                                      */}
      {/* ===================================================================== */}
      {activeTab === 'audit' && (
        <div className="space-y-3 text-xs">
          <div className="pr-panel p-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search tool, client, or summary..."
              className="pr-input flex-1 min-w-[180px]"
            />
            <select value={auditDecision} onChange={(e) => setAuditDecision(e.target.value)} className="pr-input">
              <option value="all">All Decisions</option>
              <option value="ALLOWED">ALLOWED</option>
              <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
              <option value="APPROVED">APPROVED</option>
              <option value="REJECTED">REJECTED</option>
              <option value="DENIED">DENIED</option>
              <option value="ERROR">ERROR</option>
            </select>
            <select value={auditClientId} onChange={(e) => setAuditClientId(e.target.value)} className="pr-input">
              <option value="all">All Clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {violetClients.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstViolet = violetClients[0];
                  setAuditClientId((prev) => (prev === firstViolet.id ? 'all' : firstViolet.id));
                }}
                className="pr-btn px-2.5 py-1.5 whitespace-nowrap"
                style={
                  violetClients.some((v) => v.id === auditClientId)
                    ? { backgroundColor: 'var(--pr-accent-subtle-bg)', borderColor: 'var(--pr-accent-border)', color: 'var(--pr-accent)' }
                    : undefined
                }
              >
                Violet Only
              </button>
            )}
            <select value={auditModule} onChange={(e) => setAuditModule(e.target.value)} className="pr-input">
              <option value="all">All Modules</option>
              {MCP_MODULE_LIST.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => handleExportAudit('json')} className="pr-btn px-2.5 py-1.5 flex items-center gap-1">
              <Download size={12} /> JSON
            </button>
            <button type="button" onClick={() => handleExportAudit('csv')} className="pr-btn px-2.5 py-1.5 flex items-center gap-1">
              <Download size={12} /> CSV
            </button>
            <button type="button" disabled={busy} onClick={handlePurgeAudit} className="pr-btn px-2.5 py-1.5">
              Purge Expired
            </button>
          </div>

          <div className="pr-panel overflow-hidden">
            {auditLogs.length === 0 ? (
              <div className="p-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                No MCP audit log entries match your filters.
              </div>
            ) : (
              <div className="divide-y max-h-[460px] overflow-y-auto" style={{ borderColor: 'var(--pr-border)' }}>
                {auditLogs.map((entry) => {
                  const decisionColor =
                    entry.decision === 'ALLOWED' || entry.decision === 'APPROVED'
                      ? 'var(--pr-success)'
                      : entry.decision === 'PENDING_APPROVAL'
                      ? 'var(--pr-accent)'
                      : 'var(--pr-error)';
                  return (
                    <div key={entry.id} className="p-3 flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[11px]" style={{ color: decisionColor }}>
                            {entry.decision}
                          </span>
                          <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                            {entry.clientName}
                          </span>
                          <span aria-hidden="true" style={{ color: 'var(--pr-text-secondary)' }}>·</span>
                          <span className="font-mono text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            {entry.toolName || `${entry.module}.${entry.action}`}
                          </span>
                          {entry.transport && (
                            <>
                              <span aria-hidden="true" style={{ color: 'var(--pr-text-secondary)' }}>·</span>
                              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                                {entry.transport}
                              </span>
                            </>
                          )}
                          {entry.durationMs !== null && (
                            <>
                              <span aria-hidden="true" style={{ color: 'var(--pr-text-secondary)' }}>·</span>
                              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                                {entry.durationMs} ms
                              </span>
                            </>
                          )}
                        </div>
                        <div style={{ color: 'var(--pr-text-primary)' }}>{entry.summary}</div>
                      </div>
                      <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                        {entry.createdAt.slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: TOOL MANAGER & CAPABILITIES                                    */}
      {/* ===================================================================== */}
      {activeTab === 'tools' && (
        <div className="space-y-3 text-xs">
          <div className="pr-panel p-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={toolSearch}
              onChange={(e) => setToolSearch(e.target.value)}
              placeholder="Search tools by name, title, or capability..."
              className="pr-input flex-1 min-w-[200px]"
            />
            <select
              value={toolCategoryFilter}
              onChange={(e) => setToolCategoryFilter(e.target.value)}
              className="pr-input"
              aria-label="Filter tools by category"
            >
              <option value="all">All Categories</option>
              {MCP_TOOL_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              value={toolModuleFilter}
              onChange={(e) => setToolModuleFilter(e.target.value)}
              className="pr-input"
              aria-label="Filter tools by module"
            >
              <option value="all">All Modules ({toolsTotalCount})</option>
              {MCP_MODULE_LIST.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              value={toolActionFilter}
              onChange={(e) => setToolActionFilter(e.target.value)}
              className="pr-input"
              aria-label="Filter tools by operation"
            >
              <option value="all">All Operations</option>
              {MCP_OPERATION_LIST.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.label}
                </option>
              ))}
            </select>
            <select
              value={toolApprovalFilter}
              onChange={(e) => setToolApprovalFilter(e.target.value)}
              className="pr-input"
              aria-label="Filter tools by approval policy"
            >
              <option value="all">Any Approval Mode</option>
              <option value="true">Approval Required</option>
              <option value="false">Direct Execution</option>
            </select>
            <select
              value={toolPreviewClientId}
              onChange={(e) => setToolPreviewClientId(e.target.value)}
              className="pr-input"
              aria-label="Preview permissions for MCP client"
            >
              <option value="">All Clients (Catalog View)</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  Preview: {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1" style={{ color: 'var(--pr-text-secondary)' }}>
            <span>
              Showing{' '}
              <strong style={{ color: 'var(--pr-heading)' }}>
                {toolsFilteredCount === 0 ? 0 : toolPage * TOOLS_PAGE_SIZE + 1}–
                {toolPage * TOOLS_PAGE_SIZE + toolsCatalog.length}
              </strong>{' '}
              of <strong style={{ color: 'var(--pr-heading)' }}>{toolsFilteredCount}</strong> matching ({toolsTotalCount} total registered).
              Safe Notes, Vault files, PIN hashes, and credentials are permanently excluded.
            </span>

            {toolsFilteredCount > TOOLS_PAGE_SIZE && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={toolPage === 0}
                  onClick={() => setToolPage((p) => Math.max(0, p - 1))}
                  className="pr-btn px-2 py-1 text-[11px] flex items-center gap-1"
                >
                  <ChevronLeft size={12} /> Prev
                </button>
                <span className="font-mono-tabular text-[11px]">
                  Page {toolPage + 1} / {Math.max(1, Math.ceil(toolsFilteredCount / TOOLS_PAGE_SIZE))}
                </span>
                <button
                  type="button"
                  disabled={!toolsHasMore}
                  onClick={() => setToolPage((p) => p + 1)}
                  className="pr-btn px-2 py-1 text-[11px] flex items-center gap-1"
                >
                  Next <ChevronRight size={12} />
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {toolsCatalog.length === 0 ? (
              <div className="pr-panel p-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                No MCP tools match the selected filters.
              </div>
            ) : (
              toolsCatalog.map((tool) => {
                const modMeta = MCP_MODULE_LIST.find((m) => m.id === tool.module);
                const catMeta = MCP_TOOL_CATEGORIES.find((c) => c.id === tool.category);
                const schemaExpanded = expandedToolSchema === tool.name;
                return (
                  <div
                    key={tool.name}
                    className="pr-panel p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                            {tool.title}
                          </span>
                          <code
                            className="font-mono text-[11px] px-1.5 py-0.5 rounded border"
                            style={{
                              backgroundColor: 'var(--pr-input-bg)',
                              borderColor: 'var(--pr-border)',
                              color: 'var(--pr-accent)',
                            }}
                          >
                            {tool.name}
                          </code>
                          <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            {catMeta ? catMeta.label : tool.category} · {modMeta ? modMeta.label : tool.module} · {tool.action.toUpperCase()}
                          </span>
                        </div>
                        <div style={{ color: 'var(--pr-text-primary)' }}>{tool.description}</div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {tool.readOnlyHint && (
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-medium border"
                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-success)' }}
                          >
                            Read-Only
                          </span>
                        )}
                        {tool.requiresApproval && (
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-medium border"
                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-warning)' }}
                          >
                            Approval Required
                          </span>
                        )}
                        {tool.requiresFinanceOptIn && (
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-medium border"
                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-accent)' }}
                          >
                            Finance Opt-In
                          </span>
                        )}
                        {tool.permittedForClient !== null && (
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-semibold border"
                            style={{
                              borderColor: 'var(--pr-border)',
                              color: tool.permittedForClient ? 'var(--pr-success)' : 'var(--pr-error)',
                            }}
                          >
                            {tool.permittedForClient ? 'Permitted' : 'Blocked'}
                          </span>
                        )}
                        {tool.inputSchema && (
                          <button
                            type="button"
                            onClick={() => setExpandedToolSchema(schemaExpanded ? null : tool.name)}
                            className="pr-btn px-2 py-0.5 text-[10px] flex items-center gap-1"
                          >
                            <ChevronDown
                              size={11}
                              style={{ transform: schemaExpanded ? 'rotate(180deg)' : undefined, transition: 'transform 120ms' }}
                            />
                            Schema
                          </button>
                        )}
                      </div>
                    </div>

                    {schemaExpanded && tool.inputSchema && (
                      <pre
                        className="p-2.5 rounded border font-mono text-[11px] overflow-x-auto max-h-56"
                        style={{
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                          borderColor: 'var(--pr-border)',
                          color: 'var(--pr-text-primary)',
                        }}
                      >
                        {JSON.stringify(tool.inputSchema, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* DESTRUCTIVE / CRITICAL ACTION CONFIRMATION MODAL                      */}
      {/* ===================================================================== */}
      {confirmApprovalTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="mcp-confirm-title"
        >
          <div
            className="pr-panel w-full max-w-2xl p-5 space-y-4 text-xs shadow-2xl border max-h-[90vh] overflow-y-auto"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: confirmModalIsDelete ? 'var(--pr-error)' : 'var(--pr-border)' }}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-2">
                <ShieldAlert
                  size={18}
                  style={{ color: confirmModalIsDelete ? 'var(--pr-error)' : 'var(--pr-warning)' }}
                />
                <div>
                  <h2 id="mcp-confirm-title" className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    {confirmModalIsDelete ? 'Confirm Destructive Action' : 'Confirm Assistant Action'}
                  </h2>
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Requested by {confirmApprovalTarget.clientName || confirmApprovalTarget.clientId} via {confirmApprovalTarget.toolName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmApprovalTarget(null)}
                className="pr-icon-btn"
                aria-label="Close confirmation dialog"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Operation Type
                </div>
                <div className="font-semibold uppercase mt-0.5" style={{ color: confirmModalIsDelete ? 'var(--pr-error)' : 'var(--pr-heading)' }}>
                  {confirmApprovalTarget.operation}
                </div>
              </div>

              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Affected Module
                </div>
                <div className="font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                  {confirmModalModuleMeta ? confirmModalModuleMeta.label : confirmApprovalTarget.module}
                </div>
              </div>

              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Record Name
                </div>
                <div className="font-medium mt-0.5 break-words" style={{ color: 'var(--pr-heading)' }}>
                  {confirmModalRecords.map((r) => r.label).join(', ') || confirmApprovalTarget.summary}
                </div>
              </div>

              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Record ID
                </div>
                <div className="font-mono mt-0.5 break-all" style={{ color: 'var(--pr-heading)' }}>
                  {confirmModalRecords.map((r) => r.id).join(', ') || 'Pending'}
                </div>
              </div>

              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Affected Records
                </div>
                <div className="font-mono-tabular font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                  {confirmApprovalTarget.preview.affectedCount ?? Math.max(1, confirmModalRecords.length)}
                </div>
              </div>

              <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Reversibility
                </div>
                <div className="font-medium mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                  {confirmApprovalTarget.preview.reversibility ||
                    (confirmModalIsDelete
                      ? 'Reversible — Recoverable from Central Recycle Bin'
                      : 'Tracked via Change History / Audit Log')}
                </div>
              </div>
            </div>

            <div className="p-3 rounded border space-y-1.5" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
              <div className="text-[10px] uppercase font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Consequences
              </div>
              {confirmModalConsequences.length > 0 ? (
                <ul className="list-disc pl-4 space-y-0.5" style={{ color: 'var(--pr-text-primary)' }}>
                  {confirmModalConsequences.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <div style={{ color: 'var(--pr-text-primary)' }}>{confirmApprovalTarget.preview.actionSummary}</div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmApprovalTarget(null)}
                className="pr-btn px-3.5 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const targetId = confirmApprovalTarget.id;
                  setConfirmApprovalTarget(null);
                  await handleApprove(targetId);
                }}
                className={confirmModalIsDelete ? 'pr-btn px-4 py-1.5 text-xs font-semibold flex items-center gap-1.5' : 'pr-btn-accent px-4 py-1.5 text-xs font-semibold flex items-center gap-1.5'}
                style={
                  confirmModalIsDelete
                    ? { backgroundColor: 'var(--pr-error)', color: '#ffffff', borderColor: 'var(--pr-error)' }
                    : undefined
                }
              >
                <Check size={13} /> {confirmModalIsDelete ? 'Confirm Deletion' : 'Approve & Execute'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
