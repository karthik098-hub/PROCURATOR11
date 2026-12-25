import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { todayLocalDate } from '../shared/domainLogic';
import { isHardExcludedTarget, type McpModuleId, type McpTransportKind } from '../shared/mcpTypes';
import { loadAuthoritativeAnalyticsDashboard } from './analyticsLoader';
import { newId } from './db';
import { isVaultEntityId } from './integrationService';
import { MCP_SERVER_VERSION, McpAuthError, type AuthenticatedMcpClient } from './mcpAuthService';
import { resolveToolCategory, type McpToolDefinition, type McpToolRuntime } from './mcpTools/types';

export function buildStrictToolObject(tool: McpToolDefinition) {
  const shape: z.ZodRawShape = tool.requiresApproval
    ? {
        ...tool.inputShape,
        approvalId: tool.inputShape.approvalId || z.string().max(120).optional(),
        approvalNonce: tool.inputShape.approvalNonce || z.string().max(120).optional(),
      }
    : tool.inputShape;
  return z.object(shape).strict();
}

export function buildToolJsonSchema(tool: McpToolDefinition): Record<string, unknown> {
  const strictObj = buildStrictToolObject(tool);
  return z.toJSONSchema(strictObj, { unrepresentable: 'any' }) as Record<string, unknown>;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isToolPermittedForClient(
  tool: McpToolDefinition,
  client: AuthenticatedMcpClient
): boolean {
  if (client.status !== 'active') return false;
  if (tool.anyAuthenticatedClient) return true;
  if (isHardExcludedTarget(tool.module)) return false;
  if (tool.requiresFinanceOptIn && !client.financialOptIn) return false;
  if (tool.module === 'finance' && !client.financialOptIn) return false;

  const primary = client.permissions[tool.module];
  if (!primary || !primary[tool.action]) return false;

  if (tool.extraRequirements && tool.extraRequirements.length > 0) {
    for (const req of tool.extraRequirements) {
      if (isHardExcludedTarget(req.module)) return false;
      if (req.module === 'finance' && !client.financialOptIn) return false;
      const perm = client.permissions[req.module];
      if (!perm || !perm[req.action]) return false;
    }
  }
  return true;
}

const COMPACT_STARTER_TOOL_NAMES = new Set([
  'list_tool_categories',
  'discover_tools',
  'get_tool_schema',
  'get_home_dashboard',
  'search_workspace',
  'check_approval_status',
  'cancel_approval',
]);

export function createScopedMcpServer(params: {
  rt: McpToolRuntime;
  tools: McpToolDefinition[];
  client: AuthenticatedMcpClient;
  getSessionId: () => string | null;
  transportKind: McpTransportKind;
  compactDiscovery?: boolean;
}): McpServer {
  const { rt, tools, client, getSessionId, transportKind, compactDiscovery } = params;
  const server = new McpServer({
    name: 'Procurator',
    version: MCP_SERVER_VERSION,
  });

  const registeredPermittedTools: McpToolDefinition[] = [];

  // ---------------------------------------------------------------------------
  // 1. REGISTER ONLY TOOLS PERMITTED FOR THIS CLIENT (tools/list NEVER leaks hidden tools)
  // ---------------------------------------------------------------------------
  for (const tool of tools) {
    if (!isToolPermittedForClient(tool, client)) continue;
    registeredPermittedTools.push(tool);
    const strictInputSchema = buildStrictToolObject(tool);

    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: strictInputSchema,
        annotations: {
          readOnlyHint: Boolean(tool.readOnlyHint),
          destructiveHint: Boolean(tool.destructiveHint),
        },
      },
      async (args) => {
        const startMs = Date.now();
        const requestId = newId();
        const sessionId = getSessionId();
        let freshClient = client;

        try {
          freshClient = rt.auth.assertServerAndClientReady(client);
          rt.auth.checkRateLimit(freshClient.id);

          if (!tool.anyAuthenticatedClient) {
            rt.auth.assertAuthorized(freshClient, tool.module, tool.action);
          }
          if (tool.requiresFinanceOptIn && !freshClient.financialOptIn) {
            throw new McpAuthError(
              403,
              'FINANCE_OPT_IN_REQUIRED',
              'Finance opt-in is required for this client.'
            );
          }
          if (tool.extraRequirements) {
            for (const req of tool.extraRequirements) {
              rt.auth.assertAuthorized(freshClient, req.module, req.action);
            }
          }

          const result = await tool.handler(
            (args || {}) as Record<string, unknown>,
            {
              client: freshClient,
              sessionId,
              transport: transportKind,
              requestId,
            },
            rt
          );

          if (!tool.readOnlyHint && result.approvalState !== 'pending') {
            rt.auth.bumpRevision();
          }

          const decision = result.approvalState === 'pending' ? 'PENDING_APPROVAL' : 'ALLOWED';
          rt.auth.recordAudit({
            requestId,
            clientId: freshClient.id,
            clientName: freshClient.name,
            module: tool.module,
            action: tool.action,
            toolName: tool.name,
            decision,
            summary: result.auditSummary || `Executed ${tool.name}`,
            affectedIds: result.affectedIds,
            approvalId: result.approvalId ?? null,
            approvalState: result.approvalState ?? null,
            transport: transportKind,
            durationMs: Date.now() - startMs,
          });

          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(result.data, null, 2),
              },
            ],
          };
        } catch (err) {
          const code = err instanceof McpAuthError ? err.code : 'EXECUTION_ERROR';
          const message = err instanceof Error ? err.message : 'Tool execution failed.';
          const isDenied =
            err instanceof McpAuthError && [401, 403, 423, 429, 503].includes(err.status);

          rt.auth.recordAudit({
            requestId,
            clientId: freshClient.id,
            clientName: freshClient.name,
            module: tool.module,
            action: tool.action,
            toolName: tool.name,
            decision: isDenied ? 'DENIED' : 'ERROR',
            summary: `${tool.name} failed (${code}): ${message}`,
            errorCategory: code,
            transport: transportKind,
            durationMs: Date.now() - startMs,
          });

          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({ error: code, message }, null, 2),
              },
            ],
          };
        }
      }
    );
  }

  // In compact discovery mode (designed for small-context models like Violet / Qwen3.5-2B 4096 tokens),
  // tools/list returns only the starter discovery & core tools while tools/call can invoke ANY permitted tool.
  if (compactDiscovery) {
    server.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const freshClient = rt.auth.getAuthenticatedClientById(client.id) || client;
      const starterTools = registeredPermittedTools
        .filter((t) => COMPACT_STARTER_TOOL_NAMES.has(t.name) && isToolPermittedForClient(t, freshClient))
        .map((t) => ({
          name: t.name,
          title: t.title,
          description: `[${resolveToolCategory(t)}] ${t.description}`,
          inputSchema: buildToolJsonSchema(t),
          annotations: {
            readOnlyHint: Boolean(t.readOnlyHint),
            destructiveHint: Boolean(t.destructiveHint),
          },
        }));
      return { tools: starterTools };
    });
  }

  // ---------------------------------------------------------------------------
  // 2. READ-ONLY MCP RESOURCES (PERMISSION-SCOPED & VAULT-ISOLATED)
  // ---------------------------------------------------------------------------
  const registerScopedResource = (
    name: string,
    uriPattern: string,
    module: McpModuleId,
    title: string,
    description: string,
    listResources: (freshClient: AuthenticatedMcpClient) => Array<{ uri: string; name: string; title?: string }>,
    readResource: (
      id: string,
      freshClient: AuthenticatedMcpClient
    ) => { payload: unknown; scope?: { subjectId?: string | null; projectId?: string | null; folderId?: string | null } }
  ) => {
    if (!client.permissions[module]?.read) return;

    const template = new ResourceTemplate(uriPattern, {
      list: async () => {
        const fresh = rt.auth.assertServerAndClientReady(client);
        rt.auth.assertAuthorized(fresh, module, 'read');
        return {
          resources: listResources(fresh).map((r) => ({
            uri: r.uri,
            name: r.name,
            title: r.title,
            mimeType: 'application/json',
          })),
        };
      },
    });

    server.registerResource(
      name,
      template,
      { title, description, mimeType: 'application/json' },
      async (uri, variables) => {
        const startMs = Date.now();
        const requestId = newId();
        let freshClient = client;
        const id = String(Array.isArray(variables.id) ? variables.id[0] : variables.id || '');
        try {
          freshClient = rt.auth.assertServerAndClientReady(client);
          rt.auth.checkRateLimit(freshClient.id);
          if (isHardExcludedTarget(id) || isVaultEntityId(rt.db, id)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes & Vault items are permanently excluded from MCP.');
          }
          const out = readResource(id, freshClient);
          rt.auth.assertAuthorized(freshClient, module, 'read', out.scope);

          rt.auth.recordAudit({
            requestId,
            clientId: freshClient.id,
            clientName: freshClient.name,
            module,
            action: 'resource_read',
            toolName: `resource:${name}`,
            decision: 'ALLOWED',
            summary: `Read resource ${uri.href}`,
            affectedIds: [id],
            transport: transportKind,
            durationMs: Date.now() - startMs,
          });

          return {
            contents: [
              {
                uri: uri.href,
                mimeType: 'application/json',
                text: JSON.stringify(out.payload, null, 2),
              },
            ],
          };
        } catch (err) {
          const code = err instanceof McpAuthError ? err.code : 'RESOURCE_ERROR';
          const message = err instanceof Error ? err.message : 'Resource read failed.';
          rt.auth.recordAudit({
            requestId,
            clientId: freshClient.id,
            clientName: freshClient.name,
            module,
            action: 'resource_read',
            toolName: `resource:${name}`,
            decision: err instanceof McpAuthError && [401, 403, 423, 429, 503].includes(err.status) ? 'DENIED' : 'ERROR',
            summary: `Resource read blocked (${code}): ${message}`,
            errorCategory: code,
            transport: transportKind,
            durationMs: Date.now() - startMs,
          });
          throw err;
        }
      }
    );
  };

  registerScopedResource(
    'task-record',
    'procurator://tasks/{id}',
    'tasks',
    'Task Record',
    'Read-only Task details',
    () => {
      const rows = rt.db
        .prepare('SELECT id, title FROM tasks WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50')
        .all() as Array<{ id: string; title: string }>;
      return rows.map((r) => ({ uri: `procurator://tasks/${r.id}`, name: r.title }));
    },
    (id) => {
      const row = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
      return { payload: row };
    }
  );

  registerScopedResource(
    'note-record',
    'procurator://notes/{id}',
    'notes',
    'General Note Record',
    'Read-only General Note (Safe Notes permanently excluded)',
    (fresh) => {
      const allowedFolders = fresh.scopes.allowedFolderIds || [];
      const rows = rt.db
        .prepare('SELECT id, title, folder_id FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50')
        .all() as Array<{ id: string; title: string; folder_id: string | null }>;
      return rows
        .filter((r) => allowedFolders.length === 0 || (r.folder_id && allowedFolders.includes(r.folder_id)))
        .map((r) => ({ uri: `procurator://notes/${r.id}`, name: r.title }));
    },
    (id) => {
      const row = rt.db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'General note not found.');
      const folderId = row.folder_id ? String(row.folder_id) : null;
      return {
        payload: {
          id: String(row.id),
          title: String(row.title),
          folderId,
          tags: parseJsonSafe<string[]>(String(row.tags_json || '[]'), []),
          document: parseJsonSafe(String(row.content_json || '{}'), {}),
          revision: Number(row.revision || 1),
          updatedAt: String(row.updated_at),
        },
        scope: { folderId },
      };
    }
  );

  registerScopedResource(
    'project-record',
    'procurator://projects/{id}',
    'projects',
    'Project Record',
    'Read-only Project details',
    (fresh) => {
      const allowedProjects = fresh.scopes.allowedProjectIds || [];
      const rows = rt.db
        .prepare('SELECT id, title FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50')
        .all() as Array<{ id: string; title: string }>;
      return rows
        .filter((r) => allowedProjects.length === 0 || allowedProjects.includes(r.id))
        .map((r) => ({ uri: `procurator://projects/${r.id}`, name: r.title }));
    },
    (id) => {
      const row = rt.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
      return {
        payload: {
          id: String(row.id),
          title: String(row.title),
          category: String(row.category),
          objective: String(row.objective || ''),
          requirements: String(row.requirements || ''),
          currentStage: String(row.current_stage || ''),
          status: String(row.status),
          priority: String(row.priority),
          startDate: row.start_date,
          targetDate: row.target_date,
          milestones: parseJsonSafe(String(row.milestones_json || '[]'), []),
          toolRequirements: parseJsonSafe(String(row.tool_requirements_json || '[]'), []),
          importantLinks: parseJsonSafe(String(row.important_links_json || '[]'), []),
          logs: parseJsonSafe(String(row.logs_json || '[]'), []),
          ideasProblems: parseJsonSafe(String(row.ideas_problems_json || '[]'), []),
          updatedAt: String(row.updated_at),
        },
        scope: { projectId: String(row.id) },
      };
    }
  );

  registerScopedResource(
    'activity-record',
    'procurator://activities/{id}',
    'planner',
    'Planner Activity',
    'Read-only Planner Activity',
    () => {
      const rows = rt.db
        .prepare('SELECT id, title FROM planner_activities WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 50')
        .all() as Array<{ id: string; title: string }>;
      return rows.map((r) => ({ uri: `procurator://activities/${r.id}`, name: r.title }));
    },
    (id) => {
      const row = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Planner activity not found.');
      return { payload: row };
    }
  );

  registerScopedResource(
    'study-subject-record',
    'procurator://study-subjects/{id}',
    'study_hub',
    'Study Hub Subject',
    'Read-only Study Hub subject & units',
    (fresh) => {
      const allowedSubjects = fresh.scopes.allowedSubjectIds || [];
      const rows = rt.db
        .prepare('SELECT id, name FROM academic_subjects WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC LIMIT 50')
        .all() as Array<{ id: string; name: string }>;
      return rows
        .filter((r) => allowedSubjects.length === 0 || allowedSubjects.includes(r.id))
        .map((r) => ({ uri: `procurator://study-subjects/${r.id}`, name: r.name }));
    },
    (id) => {
      const row = rt.db.prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Subject not found.');
      const units = rt.db
        .prepare('SELECT * FROM academic_units WHERE subject_id = ? ORDER BY sort_order ASC')
        .all(id);
      return {
        payload: { ...row, units },
        scope: { subjectId: id },
      };
    }
  );

  // ---------------------------------------------------------------------------
  // 3. MCP PROMPTS (HYDRATED ONLY FROM AUTHORIZED NON-VAULT MODULES)
  // ---------------------------------------------------------------------------
  if (client.permissions.planner.read || client.permissions.tasks.read) {
    server.registerPrompt(
      'daily_planning',
      {
        title: 'Daily Planning Assistant',
        description: 'Build a realistic daily plan from today’s authorized Procurator tasks, schedule, and active focus session.',
        argsSchema: {
          date: z.string().optional().describe('YYYY-MM-DD local date (defaults to today)'),
        },
      },
      async (args) => {
        const fresh = rt.auth.assertServerAndClientReady(client);
        const date = args?.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : todayLocalDate();
        const context: Record<string, unknown> = { date };

        if (fresh.permissions.planner.read) {
          rt.auth.assertAuthorized(fresh, 'planner', 'read');
          context.scheduledActivities = rt.db
            .prepare(
              'SELECT id, title, start_time, end_time, planned_duration_min, state, priority FROM planner_activities WHERE deleted_at IS NULL AND date = ? ORDER BY start_time ASC'
            )
            .all(date);
        }
        if (fresh.permissions.tasks.read) {
          rt.auth.assertAuthorized(fresh, 'tasks', 'read');
          context.openTasks = rt.db
            .prepare(
              'SELECT id, title, priority, due_date FROM tasks WHERE deleted_at IS NULL AND completed = 0 ORDER BY due_date ASC LIMIT 20'
            )
            .all();
        }
        if (fresh.permissions.revisions.read) {
          rt.auth.assertAuthorized(fresh, 'revisions', 'read');
          context.revisionPlansCount = (
            rt.db.prepare('SELECT COUNT(*) as c FROM revision_plans WHERE deleted_at IS NULL').get() as { c: number }
          ).c;
        }

        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Plan my day (${date}) in Procurator using only the authorized context below:\n\n${JSON.stringify(
                  context,
                  null,
                  2
                )}`,
              },
            },
          ],
        };
      }
    );
  }

  if (client.permissions.analytics.read || client.permissions.study_hub.read) {
    server.registerPrompt(
      'weekly_review',
      {
        title: 'Weekly Progress Review',
        description: 'Summarize this week’s verified study hours, topic mastery, habit completion, and task closure.',
        argsSchema: {},
      },
      async () => {
        const fresh = rt.auth.assertServerAndClientReady(client);
        const prefs = rt.getPreferences();
        const summary: Record<string, unknown> = {};
        if (fresh.permissions.analytics.read) {
          rt.auth.assertAuthorized(fresh, 'analytics', 'read');
          const dash = loadAuthoritativeAnalyticsDashboard(
            rt.db,
            { range: 'week', firstDayOfWeek: (prefs.firstDayOfWeek as 'monday' | 'sunday') || 'monday' },
            prefs.currency || 'INR'
          );
          summary.overview = dash.overview;
          const allowedSubjs = fresh.scopes.allowedSubjectIds;
          summary.subjects = dash.academics.subjects.filter(
            (s) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(s.id)
          );
        }
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Prepare a concise weekly review based on Procurator authoritative metrics:\n\n${JSON.stringify(
                  summary,
                  null,
                  2
                )}`,
              },
            },
          ],
        };
      }
    );
  }

  if (client.permissions.study_hub.read || client.permissions.revisions.read) {
    server.registerPrompt(
      'study_plan_prep',
      {
        title: 'Study Plan Preparation',
        description: 'Organize subject topics and upcoming spaced-repetition revisions.',
        argsSchema: {
          subjectId: z.string().optional(),
        },
      },
      async (args) => {
        const fresh = rt.auth.assertServerAndClientReady(client);
        const subjectId = args?.subjectId ? String(args.subjectId) : undefined;
        const payload: Record<string, unknown> = {};
        if (fresh.permissions.study_hub.read) {
          rt.auth.assertAuthorized(fresh, 'study_hub', 'read', subjectId ? { subjectId } : undefined);
          payload.subjects = subjectId
            ? rt.db
                .prepare('SELECT id, name, scope, semester_number FROM academic_subjects WHERE id = ? AND deleted_at IS NULL')
                .all(subjectId)
            : rt.db
                .prepare('SELECT id, name, scope, semester_number FROM academic_subjects WHERE deleted_at IS NULL ORDER BY sort_order ASC')
                .all();
        }
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Help me structure my upcoming study & revision schedule:\n\n${JSON.stringify(payload, null, 2)}`,
              },
            },
          ],
        };
      }
    );
  }

  return server;
}
