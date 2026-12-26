import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import express, { type Request, type Response, type Router } from 'express';
import { MCP_MODULE_LIST, MCP_TOOL_CATEGORIES } from '../shared/mcpTypes';
import { newId, type ProcuratorDatabase } from './db';
import { McpApprovalService } from './mcpApprovalService';
import { McpAuthError, McpAuthService } from './mcpAuthService';
import { buildToolJsonSchema, createScopedMcpServer, isToolPermittedForClient } from './mcpServerFactory';
import { resolveToolCategory } from './mcpTools/types';
import { createAllMcpTools, createMcpRuntime } from './mcpTools/financeAnalyticsGlobalTools';
import type { SecurityService } from './securityService';

interface ActiveHttpTransportEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  clientId: string;
  expiresAtMs: number;
}

function sendJsonRpcError(
  res: Response,
  httpStatus: number,
  code: string,
  message: string,
  reqBody?: unknown,
  extra?: Record<string, unknown>
): void {
  const reqId =
    reqBody && typeof reqBody === 'object' && !Array.isArray(reqBody) && 'id' in reqBody
      ? (reqBody as { id: string | number | null }).id
      : null;
  res.setHeader('Cache-Control', 'no-store');
  if (httpStatus === 429) {
    if (typeof extra?.retryAfterSeconds === 'number') {
      res.setHeader('Retry-After', String(extra.retryAfterSeconds));
    }
    if (typeof extra?.limit === 'number') {
      res.setHeader('X-RateLimit-Limit', String(extra.limit));
    }
    res.setHeader('X-RateLimit-Remaining', String(typeof extra?.remaining === 'number' ? extra.remaining : 0));
    if (typeof extra?.resetInSeconds === 'number') {
      res.setHeader('X-RateLimit-Reset', String(extra.resetInSeconds));
    }
  }
  res.status(httpStatus).json({
    jsonrpc: '2.0',
    code,
    message,
    ...(extra || {}),
    error: {
      code: -32000,
      message,
      data: { code, status: httpStatus, ...(extra || {}) },
    },
    id: reqId ?? null,
  });
}

function sendAdminError(res: Response, err: unknown): void {
  res.setHeader('Cache-Control', 'no-store');
  if (err instanceof McpAuthError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      ...(err.extra || {}),
    });
    return;
  }
  const msg = err instanceof Error ? err.message : 'MCP operation failed.';
  res.status(500).json({ error: 'MCP_ERROR', message: msg });
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export interface McpRoutersBundle {
  protocolRouter: Router;
  adminRouter: Router;
  auth: McpAuthService;
  approvals: McpApprovalService;
  closeAllTransports: () => Promise<void>;
}

export function createMcpRouters(
  store: ProcuratorDatabase,
  security: SecurityService
): McpRoutersBundle {
  const auth = new McpAuthService(store, security);
  const approvals = new McpApprovalService(store, auth, security);
  const rt = createMcpRuntime({ store, auth, approvals });
  // Must invoke createAllMcpTools(rt) on startup so all approval executors & version verifiers are registered!
  const allTools = createAllMcpTools(rt);

  const activeTransports = new Map<string, ActiveHttpTransportEntry>();

  const closeTransportsMatching = async (predicate: (entry: ActiveHttpTransportEntry) => boolean) => {
    const toClose: Array<[string, ActiveHttpTransportEntry]> = [];
    for (const [sid, entry] of activeTransports.entries()) {
      if (predicate(entry)) {
        toClose.push([sid, entry]);
      }
    }
    for (const [sid, entry] of toClose) {
      activeTransports.delete(sid);
      try {
        await entry.transport.close();
      } catch {
        // ignore close error
      }
      try {
        await entry.server.close();
      } catch {
        // ignore close error
      }
    }
  };

  const closeAllTransports = async () => {
    await closeTransportsMatching(() => true);
  };

  security.subscribeAppLock(() => {
    void closeTransportsMatching((entry) => {
      const fresh = auth.getAuthenticatedClientById(entry.clientId);
      return !(fresh && fresh.status === 'active' && fresh.allowWhileLocked);
    });
  });

  // ---------------------------------------------------------------------------
  // 1. STREAMABLE HTTP MCP PROTOCOL ROUTER (mounted at /api/mcp BEFORE AppLockGuard;
  //    enforces loopback Host/Origin, enabled state, App Lock 423, payload cap,
  //    Bearer scrypt token, rate limit, and session TTL)
  // ---------------------------------------------------------------------------
  const protocolRouter = express.Router();

  const handleMcpProtocol = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      auth.validateLoopbackHostAndOrigin(
        typeof req.headers.host === 'string' ? req.headers.host : undefined,
        typeof req.headers.origin === 'string' ? req.headers.origin : undefined
      );

      const cfg = auth.getServerConfig();
      if (!cfg.enabled || !cfg.httpEnabled) {
        sendJsonRpcError(
          res,
          503,
          'MCP_DISABLED',
          'Local MCP server is disabled. Enable it in Procurator Settings → AI & Integrations.',
          req.body
        );
        return;
      }

      const contentLengthHeader = Number(req.headers['content-length'] || 0);
      const parsedBodySize = req.body ? Buffer.byteLength(JSON.stringify(req.body), 'utf8') : 0;
      if (Math.max(contentLengthHeader, parsedBodySize) > cfg.maxPayloadBytes) {
        sendJsonRpcError(
          res,
          413,
          'PAYLOAD_TOO_LARGE',
          `MCP payload exceeds configured ${cfg.maxPayloadBytes}-byte limit.`,
          req.body
        );
        return;
      }

      const authHeader = req.headers.authorization;
      const rawBearer =
        typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : null;
      const client = auth.authenticateBearerToken(rawBearer);
      const quota = auth.checkRateLimit(client.id, { kind: 'protocol' });
      res.setHeader('X-RateLimit-Limit', String(quota.limit));
      res.setHeader('X-RateLimit-Remaining', String(quota.remaining));
      res.setHeader('X-RateLimit-Reset', String(quota.resetInSeconds));

      if (!security.isAppUnlockedState() && !client.allowWhileLocked) {
        sendJsonRpcError(
          res,
          423,
          'APP_LOCKED',
          'Procurator is locked. Unlock Procurator locally or enable Trusted Locked-State Access for this client.',
          req.body
        );
        return;
      }

      const sidHeader = req.headers['mcp-session-id'];
      const sessionId =
        typeof sidHeader === 'string'
          ? sidHeader.trim()
          : Array.isArray(sidHeader)
          ? sidHeader[0]?.trim()
          : undefined;

      if (sessionId) {
        auth.assertValidSession(sessionId, client.id);
        const entry = activeTransports.get(sessionId);
        if (!entry) {
          sendJsonRpcError(
            res,
            404,
            'SESSION_NOT_FOUND',
            'Active MCP HTTP transport session not found. Please re-initialize.',
            req.body
          );
          return;
        }
        if (entry.clientId !== client.id) {
          sendJsonRpcError(res, 403, 'SESSION_MISMATCH', 'Session belongs to a different client.', req.body);
          return;
        }
        if (req.method === 'DELETE') {
          await entry.transport.handleRequest(req, res, req.body);
          auth.revokeSession(sessionId);
          activeTransports.delete(sessionId);
          try {
            await entry.server.close();
          } catch {
            // ignore
          }
          return;
        }
        await entry.transport.handleRequest(req, res, req.body);
        return;
      }

      // No session ID -> must be POST initialize
      if (req.method !== 'POST' || !isInitializeRequest(req.body)) {
        sendJsonRpcError(
          res,
          400,
          'BAD_REQUEST',
          'Missing Mcp-Session-Id header or valid initialize request.',
          req.body
        );
        return;
      }

      let initializedSessionId = '';
      let scopedServer: McpServer;

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => newId(),
        onsessioninitialized: (sid) => {
          initializedSessionId = sid;
          const sess = auth.createSession(client.id, 'streamable_http', req.ip || '127.0.0.1', sid);
          activeTransports.set(sid, {
            transport,
            server: scopedServer,
            clientId: client.id,
            expiresAtMs: Date.parse(sess.expiresAt),
          });
        },
      });

      const compactDiscovery =
        req.query.discovery === 'compact' ||
        String(req.headers['x-mcp-discovery'] || '').toLowerCase() === 'compact';

      scopedServer = createScopedMcpServer({
        rt,
        tools: allTools,
        client,
        getSessionId: () => initializedSessionId || null,
        transportKind: 'streamable_http',
        compactDiscovery,
      });

      transport.onclose = () => {
        if (initializedSessionId) {
          activeTransports.delete(initializedSessionId);
          auth.revokeSession(initializedSessionId);
        }
      };

      await scopedServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (err instanceof McpAuthError) {
        auth.recordDiagnosticsSample({ ok: false, code: err.code, message: err.message });
        sendJsonRpcError(res, err.status, err.code, err.message, req.body, err.extra);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Internal MCP server error';
      auth.recordDiagnosticsSample({ ok: false, code: 'INTERNAL_ERROR', message: msg });
      sendJsonRpcError(res, 500, 'INTERNAL_ERROR', msg, req.body);
    }
  };

  protocolRouter.post('/mcp', handleMcpProtocol);
  protocolRouter.get('/mcp', handleMcpProtocol);
  protocolRouter.delete('/mcp', handleMcpProtocol);

  // ---------------------------------------------------------------------------
  // 2. LOCAL UI MANAGEMENT & CONTROL CONSOLE ROUTER (protected by AppLockGuard)
  // ---------------------------------------------------------------------------
  const adminRouter = express.Router();

  adminRouter.get('/mcp/revision', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const status = auth.getStatus(allTools.length);
      res.json({
        revision: auth.getRevision(),
        pendingApprovalsCount: status.pendingApprovalsCount,
        appLocked: status.appLocked,
        runtimeState: status.runtimeState,
      });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.get('/mcp/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(auth.getStatus(allTools.length));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/server/start', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      auth.startServer({ enableHttp: true });
      res.json(auth.getStatus(allTools.length));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/server/stop', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      auth.stopServer();
      await closeAllTransports();
      res.json(auth.getStatus(allTools.length));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/server/restart', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await closeAllTransports();
      auth.restartServer();
      res.json(auth.getStatus(allTools.length));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.put('/mcp/config', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const cfg = auth.updateServerConfig((req.body || {}) as Record<string, unknown>);
      if (!cfg.enabled) {
        await closeAllTransports();
      }
      res.json(auth.getStatus(allTools.length));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/test-connection', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const started = Date.now();
    try {
      const status = auth.getStatus(allTools.length);
      if (status.appLocked) {
        res.status(423).json({ error: 'APP_LOCKED', message: 'Application is locked.' });
        return;
      }
      if (!status.config.enabled) {
        res.json({
          ok: false,
          runtimeState: status.runtimeState,
          message: 'MCP server is currently disabled. Start the server to test connections.',
          latencyMs: Date.now() - started,
        });
        return;
      }
      const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
      let permittedToolsCount = allTools.length;
      if (clientId) {
        const client = auth.getAuthenticatedClientById(clientId);
        if (!client) {
          throw new McpAuthError(404, 'NOT_FOUND', 'Client not found.');
        }
        permittedToolsCount = allTools.filter((t) => isToolPermittedForClient(t, client)).length;
      }
      res.json({
        ok: true,
        runtimeState: status.runtimeState,
        serverVersion: status.serverVersion,
        httpEndpointUrl: status.httpEndpointUrl,
        totalTools: allTools.length,
        permittedToolsCount,
        activeClientsCount: status.activeClientsCount,
        pendingApprovalsCount: status.pendingApprovalsCount,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.get('/mcp/diagnostics', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const diagnostics = auth.getDiagnostics((client) => allTools.filter((t) => isToolPermittedForClient(t, client)).length);
      res.json(diagnostics);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/diagnostics/self-test', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = auth.runSafeDiagnosticSelfTest(
        allTools.length,
        (client) => allTools.filter((t) => isToolPermittedForClient(t, client)).length
      );
      res.json(report);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.get('/mcp/diagnostics/report', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const text = auth.buildRedactedDiagnosticReport(
        allTools.length,
        (client) => allTools.filter((t) => isToolPermittedForClient(t, client)).length
      );
      res.json({ report: text });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  // --- CLIENTS & PERMISSIONS ---
  adminRouter.get('/mcp/clients', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(auth.listClients());
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/clients', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const created = auth.createClient((req.body || {}) as Parameters<McpAuthService['createClient']>[0]);
      res.status(201).json(created);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.put('/mcp/clients/:id', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const updated = auth.updateClient(req.params.id, (req.body || {}) as Parameters<McpAuthService['updateClient']>[1]);
      await closeTransportsMatching((entry) => entry.clientId === req.params.id);
      res.json(updated);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/clients/:id/rotate-token', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rotated = auth.rotateClientToken(req.params.id);
      await closeTransportsMatching((entry) => entry.clientId === req.params.id);
      res.json(rotated);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/clients/:id/revoke', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const revoked = auth.revokeClient(req.params.id);
      await closeTransportsMatching((entry) => entry.clientId === req.params.id);
      res.json(revoked);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.delete('/mcp/clients/:id', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await closeTransportsMatching((entry) => entry.clientId === req.params.id);
      auth.deleteClient(req.params.id);
      res.json({ deleted: true });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.get('/mcp/clients/:id/configs', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(auth.getClientConfigSnippets(req.params.id));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  // --- TOOL CATALOG / MANAGER (FILTERED & PAGINATED FOR LARGE REGISTRIES) ---
  adminRouter.get('/mcp/tools', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const clientId = typeof req.query.clientId === 'string' && req.query.clientId.trim() ? req.query.clientId.trim() : null;
      const client = clientId ? auth.getAuthenticatedClientById(clientId) : null;
      if (clientId && !client) {
        throw new McpAuthError(404, 'NOT_FOUND', 'MCP client not found.');
      }
      const categoryFilter = typeof req.query.category === 'string' && req.query.category.trim() !== '' && req.query.category !== 'all'
        ? req.query.category.trim()
        : null;
      const moduleFilter = typeof req.query.module === 'string' && req.query.module.trim() !== '' && req.query.module !== 'all'
        ? req.query.module.trim()
        : null;
      const operationFilter = typeof req.query.operation === 'string' && req.query.operation.trim() !== '' && req.query.operation !== 'all'
        ? req.query.operation.trim()
        : null;
      const approvalFilter = typeof req.query.requiresApproval === 'string' ? req.query.requiresApproval.trim() : null;
      const permittedOnly = req.query.permittedOnly === 'true';
      const includeSchema = req.query.includeSchema === 'true';
      const searchQuery = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const limitParam = req.query.limit !== undefined ? Math.max(1, Math.min(300, Number(req.query.limit) || 250)) : 250;
      const offsetParam = req.query.offset !== undefined ? Math.max(0, Number(req.query.offset) || 0) : 0;

      const mapped = allTools
        .map((tool) => {
          const category = resolveToolCategory(tool);
          const permittedForClient = client ? isToolPermittedForClient(tool, client) : null;
          return {
            name: tool.name,
            title: tool.title,
            description: tool.description,
            category,
            module: tool.module,
            action: tool.action,
            readOnlyHint: Boolean(tool.readOnlyHint),
            destructiveHint: Boolean(tool.destructiveHint),
            requiresApproval: Boolean(tool.requiresApproval),
            requiresFinanceOptIn: Boolean(tool.requiresFinanceOptIn),
            anyAuthenticatedClient: Boolean(tool.anyAuthenticatedClient),
            permittedForClient,
            ...(includeSchema ? { inputSchema: buildToolJsonSchema(tool) } : {}),
          };
        })
        .filter((t) => {
          if (categoryFilter && t.category !== categoryFilter) return false;
          if (moduleFilter && t.module !== moduleFilter) return false;
          if (operationFilter && t.action !== operationFilter) return false;
          if (approvalFilter === 'true' && !t.requiresApproval) return false;
          if (approvalFilter === 'false' && t.requiresApproval) return false;
          if (permittedOnly && client && !t.permittedForClient) return false;
          if (searchQuery) {
            const hay = `${t.name} ${t.title} ${t.description} ${t.module} ${t.category} ${t.action}`.toLowerCase();
            if (!hay.includes(searchQuery)) return false;
          }
          return true;
        });

      const sliced = mapped.slice(offsetParam, offsetParam + limitParam);
      res.json({
        total: allTools.length,
        filteredTotal: mapped.length,
        limit: limitParam,
        offset: offsetParam,
        hasMore: offsetParam + sliced.length < mapped.length,
        clientId: client ? client.id : null,
        modules: MCP_MODULE_LIST,
        categories: MCP_TOOL_CATEGORIES,
        tools: sliced,
      });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  // --- SESSIONS ---
  adminRouter.get('/mcp/sessions', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(auth.listSessions());
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/sessions/:id/revoke', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      auth.revokeSession(req.params.id);
      const entry = activeTransports.get(req.params.id);
      if (entry) {
        activeTransports.delete(req.params.id);
        try {
          await entry.transport.close();
          await entry.server.close();
        } catch {
          // ignore
        }
      }
      res.json({ revoked: true });
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  // --- PENDING APPROVALS ---
  adminRouter.get('/mcp/approvals', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      res.json(approvals.listApprovals(status));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/approvals/:id/approve', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const resolved = await approvals.approveAndExecuteFromUi(req.params.id);
      res.json(resolved);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/approvals/:id/reject', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const resolved = approvals.rejectApproval(req.params.id, reason);
      res.json(resolved);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  // --- AUDIT LOGS ---
  adminRouter.get('/mcp/audit', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const logs = auth.listAuditLogs({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        decision: typeof req.query.decision === 'string' ? req.query.decision : undefined,
        clientId: typeof req.query.clientId === 'string' ? req.query.clientId : undefined,
        module: typeof req.query.module === 'string' ? req.query.module : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json(logs);
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.get('/mcp/audit/export', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const logs = auth.listAuditLogs({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        decision: typeof req.query.decision === 'string' ? req.query.decision : undefined,
        clientId: typeof req.query.clientId === 'string' ? req.query.clientId : undefined,
        module: typeof req.query.module === 'string' ? req.query.module : undefined,
        limit: 500,
      });
      if (format === 'csv') {
        const header = 'id,createdAt,clientName,module,action,toolName,decision,transport,approvalId,approvalState,errorCategory,durationMs,summary';
        const rows = logs.map((l) =>
          [
            l.id,
            l.createdAt,
            l.clientName,
            l.module,
            l.action,
            l.toolName,
            l.decision,
            l.transport,
            l.approvalId || '',
            l.approvalState || '',
            l.errorCategory || '',
            l.durationMs ?? '',
            l.summary,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="procurator-mcp-audit.csv"');
        res.send([header, ...rows].join('\n'));
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="procurator-mcp-audit.json"');
      res.send(JSON.stringify(logs, null, 2));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  adminRouter.post('/mcp/audit/purge', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const olderThanDays =
        req.body?.olderThanDays !== undefined ? Number(req.body.olderThanDays) : undefined;
      res.json(auth.purgeAuditLogs(olderThanDays));
    } catch (err) {
      sendAdminError(res, err);
    }
  });

  return {
    protocolRouter,
    adminRouter,
    auth,
    approvals,
    closeAllTransports,
  };
}
