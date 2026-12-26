import { z } from 'zod';
import { computeHabitStreaks } from '../../shared/analyticsEngine';
import type { AnalyticsQueryFilters } from '../../shared/analyticsTypes';
import { todayLocalDate } from '../../shared/domainLogic';
import { classifyLinkProvider, normalizeSafeHttpUrl } from '../../shared/linkProviders';
import {
  MCP_TOOL_CATEGORIES,
  isHardExcludedTarget,
  type McpOperationId,
  type McpToolCategory,
} from '../../shared/mcpTypes';
import { PROJECT_STATUSES, type LinkableEntityType, type ProjectStatus } from '../../shared/types';
import { loadAuthoritativeAnalyticsDashboard } from '../analyticsLoader';
import { resolveActiveCategory } from '../categoryService';
import { newId, nowIso } from '../db';
import { listTransactions, mapTransactionRow } from '../financeService';
import {
  ALLOWED_LINKABLE_TYPES,
  createEntityLink,
  getReminderSeriesSummaries,
  isValidHHMM,
  isValidLocalDate,
  isVaultEntityId,
  mapTaskRow,
  suppressRemindersForDeletedSource,
  syncRelativeRemindersForSource,
} from '../integrationService';
import { allocateStockToProject, listProjectAllocations } from '../inventoryAllocationService';
import { McpAuthError } from '../mcpAuthService';
import { buildToolJsonSchema, isToolPermittedForClient } from '../mcpServerFactory';
import {
  checkEventConflicts,
  createTaskSubtask,
  deleteTaskSubtask,
  listTaskSubtasks,
  mapEventRow,
  updateTaskSubtask,
} from '../planningService';
import { listQuickAccessEntries } from '../quickAccessService';
import { updateStudyGroup, updateStudySection } from '../studyHubService';
import {
  clampLimit,
  clampOffset,
  handleApprovalGatedTool,
  parseJsonSafe,
  resolveSingleCandidateOrThrowAmbiguity,
  resolveToolCategory,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';

function registerVioletApprovalExecutors(rt: McpToolRuntime): void {
  // 1. delete_habit
  rt.approvals.registerExecutor(
    'delete_habit',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db
        .prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL')
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Habit not found or already deleted.');
      const ts = nowIso();
      const batchId = newId();
      rt.db.exec('BEGIN;');
      try {
        rt.db
          .prepare('UPDATE habits SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?')
          .run(ts, batchId, ts, id);
        rt.db
          .prepare(
            'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
          )
          .run(
            batchId,
            'Habit Tracker',
            `MCP moved habit "${String(existing.name)}" to Recycle Bin`,
            JSON.stringify([{ entityType: 'habit', id, title: String(existing.name) }]),
            ts
          );
        rt.logChange(
          'Habit Tracker',
          'delete',
          'habit',
          id,
          `MCP deleted habit "${String(existing.name)}" to Recycle Bin`,
          existing,
          { batchId },
          true,
          batchId
        );
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, name: String(existing.name), batchId, recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved habit "${String(existing.name)}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT updated_at, deleted_at FROM habits WHERE id = ?')
        .get(String(expected.habitId)) as { updated_at: string | null; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Habit no longer exists.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Habit changed after approval preview was created.');
      }
    }
  );

  // 2. reschedule_event
  rt.approvals.registerExecutor(
    'reschedule_event',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db
        .prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL')
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Calendar event not found.');
      const nextDate = args.date !== undefined ? String(args.date).trim() : String(existing.date);
      if (!isValidLocalDate(nextDate)) throw new McpAuthError(400, 'VALIDATION', 'Invalid date (YYYY-MM-DD).');
      const nextEndDate =
        args.endDate !== undefined
          ? args.endDate
            ? String(args.endDate).trim()
            : null
          : (existing.end_date as string | null);
      const nextAllDay = args.allDay !== undefined ? Boolean(args.allDay) : Boolean(existing.all_day);
      const nextStartTime = nextAllDay
        ? null
        : args.startTime !== undefined
          ? args.startTime
            ? String(args.startTime).trim()
            : null
          : (existing.start_time as string | null);
      const nextEndTime = nextAllDay
        ? null
        : args.endTime !== undefined
          ? args.endTime
            ? String(args.endTime).trim()
            : null
          : (existing.end_time as string | null);
      const nextName = String(existing.name);
      const ts = nowIso();
      let remindersUpdated = 0;

      rt.db.exec('BEGIN;');
      try {
        rt.db
          .prepare(
            `UPDATE calendar_events
             SET date = ?, end_date = ?, start_time = ?, end_time = ?, all_day = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(nextDate, nextEndDate, nextStartTime, nextEndTime, nextAllDay ? 1 : 0, ts, id);
        remindersUpdated = syncRelativeRemindersForSource(rt.db, 'event', id, nextDate, nextStartTime, nextName);
        rt.logChange('Home', 'update', 'event', id, `MCP rescheduled event "${nextName}" to ${nextDate}`, existing, {
          date: nextDate,
          endDate: nextEndDate,
          startTime: nextStartTime,
          endTime: nextEndTime,
          allDay: nextAllDay,
        });
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      const updated = mapEventRow(rt.db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<string, unknown>);
      return {
        result: { event: updated, remindersUpdated },
        affectedIds: [id],
        summary: `Rescheduled event "${nextName}" to ${nextDate}${nextStartTime ? ` ${nextStartTime}` : ''}`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT name, date, start_time, end_time, deleted_at FROM calendar_events WHERE id = ?')
        .get(String(expected.eventId)) as
        | { name: string; date: string; start_time: string | null; end_time: string | null; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Event no longer exists.');
      const sig = `${row.name}|${row.date}|${row.start_time || ''}|${row.end_time || ''}`;
      if (sig !== expected.eventSignature) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Event changed after approval preview was created.');
      }
    }
  );

  // 3. delete_study_log
  rt.approvals.registerExecutor(
    'delete_study_log',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db
        .prepare('SELECT * FROM study_sessions WHERE id = ? AND deleted_at IS NULL')
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Activity log not found or already deleted.');
      const ts = nowIso();
      const batchId = newId();
      const title =
        String(existing.subject_name || existing.topic_name || existing.summary || `Activity Log (${existing.date})`).trim();
      rt.db.exec('BEGIN;');
      try {
        rt.db
          .prepare('UPDATE study_sessions SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?')
          .run(ts, batchId, ts, id);
        rt.db
          .prepare(
            'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
          )
          .run(
            batchId,
            'Activity Log',
            `MCP moved activity log "${title}" to Recycle Bin`,
            JSON.stringify([{ entityType: 'study_session', id, title }]),
            ts
          );
        rt.logChange('Activity Log', 'delete', 'study_session', id, `MCP deleted activity log "${title}"`, existing, { batchId }, true, batchId);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, title, batchId, recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved activity log "${title}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT updated_at, deleted_at FROM study_sessions WHERE id = ?')
        .get(String(expected.sessionId)) as { updated_at: string | null; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Activity log no longer exists.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Activity log changed after approval preview was created.');
      }
    }
  );

  // 4. delete_revision_plan
  rt.approvals.registerExecutor(
    'delete_revision_plan',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db
        .prepare('SELECT * FROM revision_plans WHERE id = ? AND deleted_at IS NULL')
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Revision plan not found or already deleted.');
      const ts = nowIso();
      const batchId = newId();
      const title = String(existing.topic_name || existing.subject_name || 'Revision Plan');
      rt.db.exec('BEGIN;');
      try {
        rt.db.prepare('UPDATE revision_plans SET deleted_at = ?, delete_batch_id = ? WHERE id = ?').run(ts, batchId, id);
        suppressRemindersForDeletedSource(rt.db, 'revision', id);
        rt.db
          .prepare(
            'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
          )
          .run(
            batchId,
            'Revision & Review',
            `MCP moved revision plan "${title}" to Recycle Bin`,
            JSON.stringify([{ entityType: 'revision_plan', id, title }]),
            ts
          );
        rt.logChange('Revision & Review', 'delete', 'revision_plan', id, `MCP deleted revision plan "${title}"`, existing, { batchId }, true, batchId);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, title, batchId, recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved revision plan "${title}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT created_at, deleted_at FROM revision_plans WHERE id = ?')
        .get(String(expected.revisionPlanId)) as { created_at: string; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Revision plan no longer exists.');
    }
  );
}

function buildAnalyticsFiltersFromArgs(rt: McpToolRuntime, args: Record<string, unknown>): AnalyticsQueryFilters {
  const prefs = rt.getPreferences();
  return {
    range: (args.range as AnalyticsQueryFilters['range']) || 'week',
    from: typeof args.from === 'string' ? args.from : undefined,
    to: typeof args.to === 'string' ? args.to : undefined,
    periodOffset: args.periodOffset !== undefined ? Number(args.periodOffset) : 0,
    granularity: (args.granularity as AnalyticsQueryFilters['granularity']) || 'auto',
    compareMode: (args.compareMode as AnalyticsQueryFilters['compareMode']) || 'elapsed',
    academicScope: (args.academicScope as AnalyticsQueryFilters['academicScope']) || 'all',
    subjectId: typeof args.subjectId === 'string' && args.subjectId ? args.subjectId : null,
    projectId: typeof args.projectId === 'string' && args.projectId ? args.projectId : null,
    category: typeof args.category === 'string' && args.category ? args.category : null,
    includeLive: Boolean(args.includeLive),
    firstDayOfWeek: (prefs.firstDayOfWeek as 'monday' | 'sunday') || 'monday',
  };
}

function mapHabitRow(r: Record<string, unknown>, completions: string[], targetDate: string) {
  const habitObj = {
    id: String(r.id),
    name: String(r.name),
    archived: Boolean(r.archived),
    createdAt: String(r.created_at),
    completions,
    recurrenceDays: r.recurrence_days_json ? parseJsonSafe<number[] | null>(String(r.recurrence_days_json), null) : null,
    startDate: r.start_date ? String(r.start_date) : null,
    endDate: r.end_date ? String(r.end_date) : null,
    paused: Boolean(r.paused),
  };
  const streaks = computeHabitStreaks(habitObj, targetDate);
  return {
    id: habitObj.id,
    name: habitObj.name,
    category: String(r.category || 'Personal'),
    categoryId: r.category_id ? String(r.category_id) : null,
    archived: habitObj.archived,
    paused: habitObj.paused,
    recurrenceDays: habitObj.recurrenceDays,
    startDate: habitObj.startDate,
    endDate: habitObj.endDate,
    reminderEnabled: Boolean(r.reminder_enabled),
    reminderTime: r.reminder_time ? String(r.reminder_time) : null,
    preciseTiming: Boolean(r.precise_timing),
    completedOnDate: completions.includes(targetDate),
    currentStreak: streaks.currentStreak,
    longestStreak: streaks.longestStreak,
    totalCompletions: completions.length,
    createdAt: habitObj.createdAt,
    updatedAt: r.updated_at ? String(r.updated_at) : habitObj.createdAt,
  };
}

export function buildVioletAssistantTools(
  rt: McpToolRuntime,
  getAllTools: () => McpToolDefinition[]
): McpToolDefinition[] {
  registerVioletApprovalExecutors(rt);

  return [
    // =========================================================================
    // 1. SMALL-LLM DISCOVERY META-TOOLS (TOKEN-BUDGETED FOR QWEN3.5-2B)
    // =========================================================================
    {
      name: 'list_tool_categories',
      title: 'List Tool Categories',
      description: 'Return compact tool categories and permitted tool counts so Violet can load only relevant tools.',
      module: 'global',
      action: 'read',
      category: 'discovery',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {},
      handler: async (_args, ctx) => {
        const allTools = getAllTools();
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const counts = new Map<McpToolCategory, number>();
        for (const t of allTools) {
          if (!isToolPermittedForClient(t, freshClient)) continue;
          const cat = resolveToolCategory(t);
          counts.set(cat, (counts.get(cat) || 0) + 1);
        }
        const categories = MCP_TOOL_CATEGORIES.map((c) => ({
          id: c.id,
          label: c.label,
          description: c.description,
          permittedToolCount: counts.get(c.id) || 0,
        })).filter((c) => c.permittedToolCount > 0 || c.id === 'discovery');

        const totalPermitted = Array.from(counts.values()).reduce((s, n) => s + n, 0);
        const schemaVersion = `v2.11-${allTools.length}-${totalPermitted}`;
        return {
          data: {
            clientName: freshClient.name,
            schemaVersion,
            totalPermittedTools: totalPermitted,
            categories,
            nextStepHint: 'Call discover_tools(category=...) to list matching tools, then get_tool_schema(toolNames=[...]) before invoking.',
          },
          auditSummary: `Listed ${categories.length} permitted MCP tool categories (${totalPermitted} tools)`,
        };
      },
    },
    {
      name: 'discover_tools',
      title: 'Discover Permitted MCP Tools',
      description: 'Filter permitted tools by category, module, operation, or keyword with pagination to minimize LLM context usage.',
      module: 'global',
      action: 'read',
      category: 'discovery',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        category: z.string().max(40).optional(),
        module: z.string().max(40).optional(),
        operation: z.string().max(30).optional(),
        search: z.string().max(100).optional(),
        query: z.string().max(100).optional(),
        readOnlyOnly: z.boolean().optional(),
        requiresApproval: z.boolean().optional(),
        includeSchema: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args, ctx) => {
        const allTools = getAllTools();
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const catFilter = args.category ? String(args.category).trim().toLowerCase() : '';
        const modFilter = args.module ? String(args.module).trim().toLowerCase() : '';
        const opFilter = args.operation ? (String(args.operation).trim().toLowerCase() as McpOperationId) : '';
        const q = (args.search || args.query) ? String(args.search || args.query).trim().toLowerCase() : '';
        const readOnlyOnly = Boolean(args.readOnlyOnly);
        const includeSchema = Boolean(args.includeSchema);
        const limit = clampLimit(args.limit, includeSchema ? 5 : 20, includeSchema ? 10 : 50);
        const offset = clampOffset(args.offset);

        const matched = allTools.filter((t) => {
          if (!isToolPermittedForClient(t, freshClient)) return false;
          if (catFilter && resolveToolCategory(t) !== catFilter) return false;
          if (modFilter && t.module !== modFilter) return false;
          if (opFilter && t.action !== opFilter) return false;
          if (readOnlyOnly && !t.readOnlyHint) return false;
          if (args.requiresApproval !== undefined && Boolean(t.requiresApproval) !== Boolean(args.requiresApproval)) {
            return false;
          }
          if (q) {
            const hay = `${t.name} ${t.title} ${t.description} ${t.module} ${resolveToolCategory(t)}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const inferOperationType = (t: McpToolDefinition): 'read' | 'create' | 'update' | 'delete' | 'control' => {
          if (t.readOnlyHint || t.action === 'read' || t.action === 'search') return 'read';
          if (t.action === 'delete' || t.destructiveHint) return 'delete';
          if (t.action === 'create') return 'create';
          if (t.action === 'start' || t.action === 'stop' || t.name.includes('navigate') || t.name.includes('tab')) {
            return 'control';
          }
          return 'update';
        };

        const page = matched.slice(offset, offset + limit).map((t) => {
          const fullSchema = buildToolJsonSchema(t);
          const requiredArgs = Array.isArray(fullSchema.required) ? (fullSchema.required as string[]) : [];
          return {
            name: t.name,
            title: t.title,
            category: resolveToolCategory(t),
            module: t.module,
            operation: t.action,
            operationType: inferOperationType(t),
            requiredArgs,
            readOnlyHint: Boolean(t.readOnlyHint),
            requiresApproval: Boolean(t.requiresApproval),
            destructiveHint: Boolean(t.destructiveHint),
            description: t.description,
            ...(includeSchema ? { inputSchema: fullSchema } : {}),
          };
        });

        return {
          data: {
            schemaVersion: `v2.11-${allTools.length}`,
            tools: page,
            count: page.length,
            totalMatched: matched.length,
            offset,
            hasMore: offset + page.length < matched.length,
          },
          auditSummary: `Discovered ${page.length}/${matched.length} permitted tools`,
        };
      },
    },
    {
      name: 'get_tool_schema',
      title: 'Get Strict Tool Schema',
      description: 'Fetch full strict JSON schemas for 1 to 6 specific permitted tools on demand.',
      module: 'global',
      action: 'read',
      category: 'discovery',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        toolNames: z.array(z.string().min(1).max(80)).min(1).max(6).optional(),
        toolName: z.string().min(1).max(80).optional(),
      },
      handler: async (args, ctx) => {
        const allTools = getAllTools();
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const requested = Array.isArray(args.toolNames)
          ? args.toolNames.map(String)
          : args.toolName
            ? [String(args.toolName)]
            : [];
        if (requested.length === 0) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Provide toolNames array or toolName.');
        }
        const byName = new Map(allTools.map((t) => [t.name, t]));

        const schemas: Array<Record<string, unknown>> = [];
        const unavailable: Array<{ name: string; reason: string }> = [];

        for (const name of requested) {
          const tool = byName.get(name);
          if (!tool) {
            unavailable.push({ name, reason: 'NOT_FOUND' });
            continue;
          }
          if (!isToolPermittedForClient(tool, freshClient)) {
            unavailable.push({ name, reason: 'PERMISSION_DENIED' });
            continue;
          }
          const jsonSchema = buildToolJsonSchema(tool);
          schemas.push({
            name: tool.name,
            title: tool.title,
            category: resolveToolCategory(tool),
            module: tool.module,
            operation: tool.action,
            operationType: tool.readOnlyHint
              ? 'read'
              : tool.destructiveHint || tool.action === 'delete'
                ? 'delete'
                : tool.action === 'create'
                  ? 'create'
                  : tool.action === 'start' || tool.action === 'stop'
                    ? 'control'
                    : 'update',
            requiredArgs: Array.isArray(jsonSchema.required) ? jsonSchema.required : [],
            readOnlyHint: Boolean(tool.readOnlyHint),
            requiresApproval: Boolean(tool.requiresApproval),
            destructiveHint: Boolean(tool.destructiveHint),
            description: tool.description,
            inputSchema: jsonSchema,
          });
        }

        const single = schemas.length === 1 ? schemas[0] : null;
        return {
          data: {
            schemaVersion: `v2.11-${allTools.length}`,
            ...(single ? { requiredArgs: single.requiredArgs, operationType: single.operationType, name: single.name } : {}),
            schemas,
            unavailable,
          },
          auditSummary: `Retrieved schemas for ${schemas.length} tool(s)`,
        };
      },
    },

    // =========================================================================
    // 2. HOME DASHBOARD, QUICK ACCESS & IMPORTANT LINKS
    // =========================================================================
    {
      name: 'get_home_dashboard',
      title: 'Get Home Dashboard Overview',
      description:
        'Return a compact, permission-filtered summary of today’s open tasks, today’s notification reminders (kept separate from tasks), upcoming events, active timer, Quick Access, and Important Links.',
      module: 'global',
      action: 'read',
      category: 'home',
      readOnlyHint: true,
      inputShape: {
        date: z.string().max(20).optional(),
      },
      handler: async (args, ctx) => {
        const today = args.date && isValidLocalDate(String(args.date)) ? String(args.date) : todayLocalDate();
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const canRead = (mod: keyof typeof freshClient.permissions) =>
          mod !== 'finance' || freshClient.financialOptIn ? Boolean(freshClient.permissions[mod]?.read) : false;

        const permittedSections: string[] = [];
        const payload: Record<string, unknown> = {
          date: today,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
        };

        if (canRead('tasks')) {
          permittedSections.push('tasks');
          const taskRows = rt.db
            .prepare(
              `SELECT * FROM tasks
               WHERE deleted_at IS NULL AND completed = 0
               ORDER BY (due_date IS NULL) ASC, due_date ASC, priority DESC
               LIMIT 40`
            )
            .all() as Array<Record<string, unknown>>;
          const mappedTasks = taskRows.map(mapTaskRow);
          payload.tasksSummary = {
            openCount: mappedTasks.length,
            overdueCount: mappedTasks.filter((t) => Boolean(t.dueDate && t.dueDate < today)).length,
            dueToday: mappedTasks.filter((t) => t.dueDate === today).slice(0, 10),
            overdue: mappedTasks.filter((t) => Boolean(t.dueDate && t.dueDate < today)).slice(0, 10),
          };
        }

        if (canRead('reminders')) {
          permittedSections.push('reminders');
          const series = getReminderSeriesSummaries(rt.db, { view: 'all' }).series.filter(
            (s) => s.enabled && !s.paused && (s.hasToday || (s.hasOverdue && s.isTaskLinked))
          );
          payload.todayReminders = {
            count: series.length,
            notificationOnlyCount: series.filter((s) => !s.isTaskLinked).length,
            taskLinkedCount: series.filter((s) => s.isTaskLinked).length,
            items: series.slice(0, 12).map((s) => ({
              id: s.id,
              title: s.title,
              date: s.nextOccurrence?.effectiveDate || s.reminder.date,
              time: s.nextOccurrence?.effectiveTime || s.reminder.time,
              recurrence: s.recurrence,
              isTaskLinked: s.isTaskLinked,
              linkedTaskId: s.linkedTaskId || null,
            })),
          };
        }

        if (canRead('events')) {
          permittedSections.push('events');
          const eventRows = rt.db
            .prepare(
              `SELECT * FROM calendar_events
               WHERE deleted_at IS NULL AND date >= ?
               ORDER BY date ASC, COALESCE(start_time, '00:00') ASC
               LIMIT 15`
            )
            .all(today) as Array<Record<string, unknown>>;
          payload.upcomingEvents = eventRows.map(mapEventRow);
        }

        if (canRead('sessions')) {
          permittedSections.push('sessions');
          const active = rt.db.prepare('SELECT id, title, status, accumulated_sec, started_at, category FROM active_sessions LIMIT 1').get() as
            | Record<string, unknown>
            | undefined;
          payload.activeFocusSession = active
            ? {
                id: String(active.id),
                title: String(active.title),
                status: String(active.status),
                accumulatedSec: Number(active.accumulated_sec || 0),
                startedAt: String(active.started_at),
                category: String(active.category || 'Personal'),
              }
            : null;
        }

        const qa = listQuickAccessEntries(rt.db, { limit: 12 }).filter((entry) => {
          const modMap: Record<string, keyof typeof freshClient.permissions> = {
            'study-hub': 'study_hub',
            'study-log': 'sessions',
            'money-manager': 'finance',
            'other-skills': 'learning',
            'revision-review': 'revisions',
            'future-plans': 'future_plans',
            'tools-components': 'inventory',
            progress: 'analytics',
            home: 'global',
          };
          const mappedMod = modMap[entry.moduleId] || (entry.moduleId as keyof typeof freshClient.permissions);
          return !freshClient.permissions[mappedMod] || canRead(mappedMod);
        });
        permittedSections.push('quickAccess');
        payload.quickAccess = qa.slice(0, 6);

        if (canRead('resources') || canRead('global')) {
          permittedSections.push('importantLinks');
          const links = rt.db
            .prepare(
              `SELECT id, title, url, resource_id as resourceId, sort_order as sortOrder, provider_hint as providerHint
               FROM important_links ORDER BY sort_order ASC, created_at DESC LIMIT 10`
            )
            .all();
          payload.importantLinks = links;
        }

        payload.permittedSections = permittedSections;
        return {
          data: payload,
          auditSummary: `Read Home Dashboard overview (${permittedSections.join(', ')})`,
        };
      },
    },
    {
      name: 'list_quick_access',
      title: 'List Quick Access Items',
      description: 'List active non-vault Quick Access destinations resolved against live workspace items.',
      module: 'global',
      action: 'read',
      category: 'home',
      readOnlyHint: true,
      inputShape: {
        mode: z.enum(['most_used', 'recently_used', 'pinned_only', 'hybrid']).optional(),
        limit: z.number().int().min(1).max(30).optional(),
      },
      handler: async (args) => {
        const entries = listQuickAccessEntries(rt.db, {
          modeOverride: args.mode as 'most_used' | 'recently_used' | 'pinned_only' | 'hybrid' | undefined,
          limit: clampLimit(args.limit, 10, 30),
        });
        return {
          data: { entries, count: entries.length },
          auditSummary: `Listed ${entries.length} Quick Access entries`,
        };
      },
    },
    {
      name: 'list_important_links',
      title: 'List Important Links',
      description: 'List pinned Important Links shown on the Home Dashboard.',
      module: 'resources',
      action: 'read',
      category: 'home',
      readOnlyHint: true,
      inputShape: {},
      handler: async () => {
        const rows = rt.db
          .prepare(
            `SELECT id, title, url, resource_id as resourceId, sort_order as sortOrder, icon_override as iconOverride, provider_hint as providerHint, created_at as createdAt
             FROM important_links ORDER BY sort_order ASC, created_at DESC`
          )
          .all() as Array<Record<string, unknown>>;
        const links = rows.map((r) => {
          const meta = classifyLinkProvider(String(r.url || ''), r.iconOverride ? String(r.iconOverride) : null);
          return { ...r, provider: meta.id, shortLabel: meta.shortLabel };
        });
        return {
          data: { links, count: links.length },
          auditSummary: `Listed ${links.length} Important Links`,
        };
      },
    },
    {
      name: 'update_important_link',
      title: 'Update Important Link',
      description: 'Update title, URL (http/https only), or icon override on a Dashboard Important Link.',
      module: 'resources',
      action: 'update',
      category: 'home',
      inputShape: {
        id: z.string().optional(),
        titleQuery: z.string().max(160).optional(),
        title: z.string().min(1).max(180).optional(),
        url: z.string().max(2000).optional(),
        iconOverride: z.string().max(60).nullable().optional(),
      },
      handler: async (args) => {
        let row: Record<string, unknown> | undefined;
        if (args.id) {
          row = rt.db.prepare('SELECT * FROM important_links WHERE id = ?').get(String(args.id)) as
            | Record<string, unknown>
            | undefined;
        } else if (args.titleQuery) {
          const q = String(args.titleQuery).trim();
          const matches = rt.db
            .prepare('SELECT * FROM important_links WHERE LOWER(title) LIKE LOWER(?) ORDER BY sort_order ASC')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          row = resolveSingleCandidateOrThrowAmbiguity(matches, 'important_link', q, (m) => ({
            id: m.id,
            title: String(m.title),
            url: String(m.url),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide id or titleQuery to identify the Important Link.');
        }

        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Important link not found.');
        const nextUrl = args.url !== undefined ? normalizeSafeHttpUrl(String(args.url)) : String(row.url);
        if (!nextUrl) throw new McpAuthError(400, 'INVALID_URL', 'Only valid http:// or https:// URLs are allowed.');
        const nextTitle = args.title !== undefined ? String(args.title).trim() : String(row.title);
        if (!nextTitle) throw new McpAuthError(400, 'VALIDATION', 'Link title cannot be empty.');
        const nextIcon =
          args.iconOverride !== undefined
            ? args.iconOverride
              ? String(args.iconOverride).trim()
              : null
            : (row.icon_override as string | null);
        const meta = classifyLinkProvider(nextUrl, nextIcon);

        rt.db
          .prepare('UPDATE important_links SET title = ?, url = ?, icon_override = ?, provider_hint = ? WHERE id = ?')
          .run(nextTitle, nextUrl, nextIcon, meta.id, String(row.id));

        return {
          data: { id: String(row.id), title: nextTitle, url: nextUrl, provider: meta.id },
          affectedIds: [String(row.id)],
          auditSummary: `Updated Important Link "${nextTitle}"`,
        };
      },
    },

    // =========================================================================
    // 3. HABITS CRUD, COMPLETION TOGGLE, ARCHIVE & APPROVAL-GATED DELETE
    // =========================================================================
    {
      name: 'list_habits',
      title: 'List Habits',
      description: 'List tracked habits with active streak counts, schedules, and completion status for a date.',
      module: 'tasks',
      action: 'read',
      category: 'habits',
      readOnlyHint: true,
      inputShape: {
        includeArchived: z.boolean().optional(),
        includePaused: z.boolean().optional(),
        category: z.string().max(80).optional(),
        date: z.string().max(20).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const targetDate = args.date && isValidLocalDate(String(args.date)) ? String(args.date) : todayLocalDate();
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (!args.includeArchived) clauses.push('archived = 0');
        if (args.includePaused === false) clauses.push('paused = 0');
        if (args.category) {
          clauses.push('LOWER(category) = LOWER(?)');
          params.push(String(args.category).trim());
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM habits WHERE ${clauses.join(' AND ')} ORDER BY archived ASC, created_at ASC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;

        const compRows = rt.db.prepare('SELECT habit_id, date FROM habit_completions').all() as Array<{
          habit_id: string;
          date: string;
        }>;
        const compMap = new Map<string, string[]>();
        for (const c of compRows) {
          if (!compMap.has(c.habit_id)) compMap.set(c.habit_id, []);
          compMap.get(c.habit_id)!.push(c.date);
        }

        const habits = rows.map((r) => mapHabitRow(r, compMap.get(String(r.id)) || [], targetDate));
        return {
          data: { date: targetDate, habits, count: habits.length },
          auditSummary: `Listed ${habits.length} habits`,
        };
      },
    },
    {
      name: 'create_habit',
      title: 'Create Habit',
      description: 'Create a new recurring or daily habit in the Habit Tracker.',
      module: 'tasks',
      action: 'create',
      category: 'habits',
      inputShape: {
        name: z.string().min(1).max(160),
        category: z.string().max(80).optional(),
        recurrenceDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        startDate: z.string().max(20).optional(),
        endDate: z.string().max(20).optional(),
        paused: z.boolean().optional(),
        reminderEnabled: z.boolean().optional(),
        reminderTime: z.string().max(10).optional(),
        preciseTiming: z.boolean().optional(),
      },
      handler: async (args) => {
        const name = String(args.name || '').trim();
        if (!name) throw new McpAuthError(400, 'VALIDATION', 'Habit name is required.');
        if (args.startDate && !isValidLocalDate(String(args.startDate))) {
          throw new McpAuthError(400, 'VALIDATION', 'Invalid startDate (YYYY-MM-DD).');
        }
        if (args.endDate && !isValidLocalDate(String(args.endDate))) {
          throw new McpAuthError(400, 'VALIDATION', 'Invalid endDate (YYYY-MM-DD).');
        }
        const reminderEnabled = Boolean(args.reminderEnabled);
        const rawTime = args.reminderTime ? String(args.reminderTime).trim() : null;
        if (reminderEnabled && (!rawTime || !isValidHHMM(rawTime))) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM reminderTime required when reminderEnabled is true.');
        }

        const catRec = resolveActiveCategory(rt.db, 'habit', {
          categoryName: args.category ? String(args.category) : 'Personal',
        });
        const id = newId();
        const ts = nowIso();
        const recDays = Array.isArray(args.recurrenceDays) ? args.recurrenceDays : null;

        rt.db
          .prepare(
            `INSERT INTO habits (
              id, name, category, category_id, archived, created_at, updated_at, deleted_at,
              recurrence_days_json, start_date, end_date, paused, reminder_enabled, reminder_time, precise_timing
            ) VALUES (?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            name,
            catRec ? catRec.name : String(args.category || 'Personal'),
            catRec ? catRec.id : null,
            ts,
            ts,
            recDays ? JSON.stringify(recDays) : null,
            args.startDate ? String(args.startDate) : null,
            args.endDate ? String(args.endDate) : null,
            args.paused ? 1 : 0,
            reminderEnabled ? 1 : 0,
            rawTime && isValidHHMM(rawTime) ? rawTime : null,
            args.preciseTiming ? 1 : 0
          );

        const row = rt.db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as Record<string, unknown>;
        return {
          data: { habit: mapHabitRow(row, [], todayLocalDate()) },
          affectedIds: [id],
          auditSummary: `Created habit "${name}"`,
        };
      },
    },
    {
      name: 'update_habit',
      title: 'Update Habit',
      description: 'Update habit name, category, schedule, pause state, or reminder timing (supports id or unambiguous nameQuery).',
      module: 'tasks',
      action: 'update',
      category: 'habits',
      inputShape: {
        id: z.string().optional(),
        nameQuery: z.string().max(160).optional(),
        name: z.string().min(1).max(160).optional(),
        category: z.string().max(80).optional(),
        recurrenceDays: z.array(z.number().int().min(0).max(6)).nullable().optional(),
        startDate: z.string().max(20).nullable().optional(),
        endDate: z.string().max(20).nullable().optional(),
        paused: z.boolean().optional(),
        reminderEnabled: z.boolean().optional(),
        reminderTime: z.string().max(10).nullable().optional(),
      },
      handler: async (args) => {
        let existing: Record<string, unknown> | undefined;
        if (args.id) {
          existing = rt.db
            .prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL')
            .get(String(args.id)) as Record<string, unknown> | undefined;
        } else if (args.nameQuery) {
          const q = String(args.nameQuery).trim();
          const matches = rt.db
            .prepare('SELECT * FROM habits WHERE deleted_at IS NULL AND LOWER(name) LIKE LOWER(?) ORDER BY created_at ASC')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          existing = resolveSingleCandidateOrThrowAmbiguity(matches, 'habit', q, (m) => ({
            id: m.id,
            name: String(m.name),
            category: String(m.category || 'Personal'),
            archived: Boolean(m.archived),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide habit id or nameQuery.');
        }

        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Habit not found.');
        const id = String(existing.id);
        const nextName = args.name !== undefined ? String(args.name).trim() : String(existing.name);
        if (!nextName) throw new McpAuthError(400, 'VALIDATION', 'Habit name cannot be empty.');
        const nextPaused = args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused || 0);
        const nextRemEnabled =
          args.reminderEnabled !== undefined ? Boolean(args.reminderEnabled) : Boolean(existing.reminder_enabled);
        const nextRemTime =
          args.reminderTime !== undefined
            ? args.reminderTime
              ? String(args.reminderTime).trim()
              : null
            : (existing.reminder_time as string | null);
        if (nextRemEnabled && (!nextRemTime || !isValidHHMM(nextRemTime))) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM reminderTime required when reminder is enabled.');
        }

        const catRec = args.category
          ? resolveActiveCategory(rt.db, 'habit', { categoryName: String(args.category), allowArchivedForExisting: true })
          : null;
        const ts = nowIso();

        rt.db
          .prepare(
            `UPDATE habits
             SET name = ?, category = ?, category_id = ?, recurrence_days_json = ?, start_date = ?, end_date = ?, paused = ?, reminder_enabled = ?, reminder_time = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nextName,
            catRec ? catRec.name : args.category ? String(args.category) : String(existing.category || 'Personal'),
            catRec ? catRec.id : (existing.category_id as string | null),
            args.recurrenceDays !== undefined
              ? args.recurrenceDays
                ? JSON.stringify(args.recurrenceDays)
                : null
              : (existing.recurrence_days_json as string | null),
            args.startDate !== undefined
              ? args.startDate
                ? String(args.startDate)
                : null
              : (existing.start_date as string | null),
            args.endDate !== undefined
              ? args.endDate
                ? String(args.endDate)
                : null
              : (existing.end_date as string | null),
            nextPaused,
            nextRemEnabled ? 1 : 0,
            nextRemTime,
            ts,
            id
          );

        const compDates = (
          rt.db.prepare('SELECT date FROM habit_completions WHERE habit_id = ?').all(id) as Array<{ date: string }>
        ).map((c) => c.date);
        const updated = rt.db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as Record<string, unknown>;
        return {
          data: { habit: mapHabitRow(updated, compDates, todayLocalDate()) },
          affectedIds: [id],
          auditSummary: `Updated habit "${nextName}"`,
        };
      },
    },
    {
      name: 'log_habit_completion',
      title: 'Log Habit Completion',
      description: 'Mark a habit complete (default) or incomplete for a specific date using id or unambiguous nameQuery.',
      module: 'tasks',
      action: 'complete',
      category: 'habits',
      inputShape: {
        id: z.string().optional(),
        nameQuery: z.string().max(160).optional(),
        date: z.string().max(20).optional(),
        completed: z.boolean().optional(),
      },
      handler: async (args) => {
        const targetDate = args.date ? String(args.date).trim() : todayLocalDate();
        if (!isValidLocalDate(targetDate)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');

        let row: Record<string, unknown> | undefined;
        if (args.id) {
          row = rt.db
            .prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL')
            .get(String(args.id)) as Record<string, unknown> | undefined;
        } else if (args.nameQuery) {
          const q = String(args.nameQuery).trim();
          const matches = rt.db
            .prepare('SELECT * FROM habits WHERE deleted_at IS NULL AND archived = 0 AND LOWER(name) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          row = resolveSingleCandidateOrThrowAmbiguity(matches, 'habit', q, (m) => ({
            id: m.id,
            name: String(m.name),
            category: String(m.category || 'Personal'),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide habit id or nameQuery.');
        }

        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Habit not found.');
        const id = String(row.id);
        const completed = args.completed !== false;

        if (completed) {
          rt.db.prepare('INSERT OR IGNORE INTO habit_completions (habit_id, date) VALUES (?, ?)').run(id, targetDate);
        } else {
          rt.db.prepare('DELETE FROM habit_completions WHERE habit_id = ? AND date = ?').run(id, targetDate);
        }

        const compDates = (
          rt.db.prepare('SELECT date FROM habit_completions WHERE habit_id = ?').all(id) as Array<{ date: string }>
        ).map((c) => c.date);
        return {
          data: {
            habitId: id,
            name: String(row.name),
            date: targetDate,
            completed,
            habit: mapHabitRow(row, compDates, targetDate),
          },
          affectedIds: [id],
          auditSummary: `${completed ? 'Completed' : 'Unchecked'} habit "${String(row.name)}" for ${targetDate}`,
        };
      },
    },
    {
      name: 'archive_habit',
      title: 'Archive or Unarchive Habit',
      description: 'Archive or unarchive a habit without losing its historical completion streak data.',
      module: 'tasks',
      action: 'archive',
      category: 'habits',
      inputShape: {
        id: z.string().optional(),
        nameQuery: z.string().max(160).optional(),
        archived: z.boolean().optional(),
      },
      handler: async (args) => {
        let row: Record<string, unknown> | undefined;
        if (args.id) {
          row = rt.db
            .prepare('SELECT * FROM habits WHERE id = ? AND deleted_at IS NULL')
            .get(String(args.id)) as Record<string, unknown> | undefined;
        } else if (args.nameQuery) {
          const q = String(args.nameQuery).trim();
          const matches = rt.db
            .prepare('SELECT * FROM habits WHERE deleted_at IS NULL AND LOWER(name) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          row = resolveSingleCandidateOrThrowAmbiguity(matches, 'habit', q, (m) => ({
            id: m.id,
            name: String(m.name),
            archived: Boolean(m.archived),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide habit id or nameQuery.');
        }

        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Habit not found.');
        const id = String(row.id);
        const archived = args.archived !== false;
        rt.db.prepare('UPDATE habits SET archived = ?, updated_at = ? WHERE id = ?').run(archived ? 1 : 0, nowIso(), id);

        return {
          data: { id, name: String(row.name), archived },
          affectedIds: [id],
          auditSummary: `${archived ? 'Archived' : 'Unarchived'} habit "${String(row.name)}"`,
        };
      },
    },
    {
      name: 'delete_habit',
      title: 'Delete Habit (Requires Approval)',
      description: 'Request local UI confirmation to move a habit into the Central Recycle Bin.',
      module: 'tasks',
      action: 'delete',
      category: 'habits',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_habit',
          module: 'tasks',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db
              .prepare('SELECT id, name, category, updated_at FROM habits WHERE id = ? AND deleted_at IS NULL')
              .get(id) as { id: string; name: string; category: string; updated_at: string | null } | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Habit not found.');
            const compCount = (
              rt.db.prepare('SELECT COUNT(*) as c FROM habit_completions WHERE habit_id = ?').get(id) as { c: number }
            ).c;
            return {
              summary: `Move habit "${row.name}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete habit "${row.name}"`,
                module: 'tasks',
                operation: 'delete',
                affectedRecords: [{ entityType: 'habit', id, label: row.name }],
                before: { ...row, completionsCount: compCount },
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: [
                  `Habit "${row.name}" and its ${compCount} completion record(s) will be hidden from Habit Tracker.`,
                ],
                affectedCount: 1,
                consequences: ['Removes habit from Habit Tracker views & active streak metrics.', 'Preserves completion history for Recycle Bin restore.'],
                reversibility: 'Reversible — Recoverable from Central Recycle Bin',
              },
              expectedVersions: { habitId: id, updatedAt: row.updated_at || '' },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },

    // =========================================================================
    // 4. STUDY HUB ADDITIONS
    // =========================================================================
    {
      name: 'archive_study_section',
      title: 'Archive Study Hub Section',
      description: 'Archive or unarchive a Study Hub section cleanly.',
      module: 'study_hub',
      action: 'archive',
      category: 'study_hub',
      inputShape: {
        sectionId: z.string().optional(),
        nameQuery: z.string().max(120).optional(),
        archived: z.boolean().optional(),
      },
      handler: async (args) => {
        let id = args.sectionId ? String(args.sectionId) : '';
        if (!id && args.nameQuery) {
          const q = String(args.nameQuery).trim();
          const matches = rt.db
            .prepare('SELECT id, name, archived FROM study_sections WHERE deleted_at IS NULL AND LOWER(name) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string; name: string; archived: number }>;
          id = resolveSingleCandidateOrThrowAmbiguity(matches, 'study_section', q, (m) => ({
            id: m.id,
            name: m.name,
            archived: Boolean(m.archived),
          })).id;
        }
        if (!id) throw new McpAuthError(400, 'VALIDATION', 'Provide sectionId or nameQuery.');
        const archived = args.archived !== false;
        const updated = updateStudySection(rt.db, id, { archived }, rt.logChange);
        return {
          data: { section: updated },
          affectedIds: [id],
          auditSummary: `${archived ? 'Archived' : 'Unarchived'} Study Hub section "${updated.name}"`,
        };
      },
    },
    {
      name: 'archive_study_group',
      title: 'Archive Study Hub Group / Semester',
      description: 'Archive or unarchive a Study Hub group or semester.',
      module: 'study_hub',
      action: 'archive',
      category: 'study_hub',
      inputShape: {
        groupId: z.string().optional(),
        nameQuery: z.string().max(120).optional(),
        archived: z.boolean().optional(),
      },
      handler: async (args) => {
        let id = args.groupId ? String(args.groupId) : '';
        if (!id && args.nameQuery) {
          const q = String(args.nameQuery).trim();
          const matches = rt.db
            .prepare('SELECT id, name, section_id, archived FROM study_groups WHERE deleted_at IS NULL AND LOWER(name) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string; name: string; section_id: string; archived: number }>;
          id = resolveSingleCandidateOrThrowAmbiguity(matches, 'study_group', q, (m) => ({
            id: m.id,
            name: m.name,
            sectionId: m.section_id,
            archived: Boolean(m.archived),
          })).id;
        }
        if (!id) throw new McpAuthError(400, 'VALIDATION', 'Provide groupId or nameQuery.');
        const archived = args.archived !== false;
        const updated = updateStudyGroup(rt.db, id, { archived }, rt.logChange);
        return {
          data: { group: updated },
          affectedIds: [id],
          auditSummary: `${archived ? 'Archived' : 'Unarchived'} Study Hub group "${updated.name}"`,
        };
      },
    },
    {
      name: 'mark_topic_complete',
      title: 'Mark Syllabus Topic / Unit Complete',
      description: 'Update syllabus completion on an academic unit/topic without fabricating study time logs.',
      module: 'study_hub',
      action: 'complete',
      category: 'study_hub',
      inputShape: {
        unitId: z.string().min(1),
        completed: z.boolean().optional(),
        progress: z.number().int().min(0).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const unitId = String(args.unitId);
        const unit = rt.db
          .prepare('SELECT id, subject_id, title, progress, completed FROM academic_units WHERE id = ? AND deleted_at IS NULL')
          .get(unitId) as
          | { id: string; subject_id: string; title: string; progress: number; completed: number }
          | undefined;
        if (!unit) throw new McpAuthError(404, 'NOT_FOUND', 'Academic unit/topic not found.');

        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'complete', { subjectId: unit.subject_id });

        const completed = args.completed !== false;
        const nextProgress = args.progress !== undefined ? Number(args.progress) : completed ? 100 : 0;
        const ts = nowIso();
        rt.db
          .prepare('UPDATE academic_units SET completed = ?, progress = ?, assessed = 1, updated_at = ? WHERE id = ?')
          .run(completed ? 1 : 0, nextProgress, ts, unitId);

        rt.recordProgressSnapshot(
          'academic_unit',
          unitId,
          unit.subject_id,
          unit.title,
          'progress',
          String(unit.progress),
          String(nextProgress),
          'mcp'
        );
        return {
          data: { id: unitId, subjectId: unit.subject_id, title: unit.title, completed, progress: nextProgress },
          affectedIds: [unitId],
          auditSummary: `Marked topic "${unit.title}" ${completed ? 'complete' : 'incomplete'} (${nextProgress}%)`,
        };
      },
    },

    // =========================================================================
    // 5. TASKS, SUBTASKS & CALENDAR ADDITIONS
    // =========================================================================
    {
      name: 'search_tasks',
      title: 'Search Tasks',
      description: 'Search tasks by keyword, priority, status, or due date window.',
      module: 'tasks',
      action: 'search',
      category: 'tasks',
      readOnlyHint: true,
      inputShape: {
        query: z.string().max(160).optional(),
        status: z.enum(['all', 'open', 'completed']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        dueBefore: z.string().max(20).optional(),
        dueAfter: z.string().max(20).optional(),
        overdueOnly: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const today = todayLocalDate();
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.status === 'open' || args.overdueOnly) clauses.push('completed = 0');
        else if (args.status === 'completed') clauses.push('completed = 1');
        if (args.priority) {
          clauses.push('priority = ?');
          params.push(String(args.priority));
        }
        if (args.dueBefore) {
          clauses.push('due_date IS NOT NULL AND due_date <= ?');
          params.push(String(args.dueBefore));
        }
        if (args.dueAfter) {
          clauses.push('due_date IS NOT NULL AND due_date >= ?');
          params.push(String(args.dueAfter));
        }
        if (args.overdueOnly) {
          clauses.push('due_date IS NOT NULL AND due_date < ?');
          params.push(today);
        }
        if (args.query && String(args.query).trim()) {
          const pat = `%${String(args.query).trim()}%`;
          clauses.push('(LOWER(title) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?))');
          params.push(pat, pat);
        }
        const limit = clampLimit(args.limit, 30, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM tasks WHERE ${clauses.join(' AND ')} ORDER BY completed ASC, (due_date IS NULL) ASC, due_date ASC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;

        return {
          data: { tasks: rows.map(mapTaskRow), count: rows.length },
          auditSummary: `Searched tasks (${rows.length} matches)`,
        };
      },
    },
    {
      name: 'link_task',
      title: 'Link Task to Workspace Record',
      description: 'Create an authoritative link between a Task and a Project, Note, Subject, Goal, or Resource (Vault excluded).',
      module: 'tasks',
      action: 'link',
      category: 'tasks',
      inputShape: {
        taskId: z.string().min(1),
        targetType: z.string().min(1).max(40),
        targetId: z.string().min(1),
        relation: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const taskId = String(args.taskId);
        const targetType = String(args.targetType);
        const targetId = String(args.targetId);
        if (isHardExcludedTarget(targetType) || isHardExcludedTarget(targetId) || isVaultEntityId(rt.db, targetId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault entities cannot be linked via MCP.');
        }
        if (!ALLOWED_LINKABLE_TYPES.has(targetType as LinkableEntityType)) {
          throw new McpAuthError(400, 'VALIDATION', `Unsupported link targetType "${targetType}".`);
        }
        const task = rt.db.prepare('SELECT id, title FROM tasks WHERE id = ? AND deleted_at IS NULL').get(taskId) as
          | { id: string; title: string }
          | undefined;
        if (!task) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');

        const link = createEntityLink(rt.db, {
          sourceType: 'task',
          sourceId: taskId,
          targetType: targetType as LinkableEntityType,
          targetId,
          relation: args.relation ? String(args.relation) : 'related',
        });
        return {
          data: { link },
          affectedIds: [taskId, targetId],
          auditSummary: `Linked task "${task.title}" to ${targetType}:${targetId}`,
        };
      },
    },
    {
      name: 'manage_task_subtask',
      title: 'Manage Task Subtasks',
      description: 'List, create, update, complete/toggle, or delete subtasks inside a parent Task.',
      module: 'tasks',
      action: 'update',
      category: 'tasks',
      inputShape: {
        taskId: z.string().min(1),
        operation: z.enum(['list', 'create', 'update', 'toggle', 'delete']),
        subtaskId: z.string().optional(),
        title: z.string().max(240).optional(),
        description: z.string().max(1000).optional(),
        dueDate: z.string().max(20).nullable().optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        completed: z.boolean().optional(),
      },
      handler: async (args) => {
        const taskId = String(args.taskId);
        const task = rt.db.prepare('SELECT id, title FROM tasks WHERE id = ? AND deleted_at IS NULL').get(taskId) as
          | { id: string; title: string }
          | undefined;
        if (!task) throw new McpAuthError(404, 'NOT_FOUND', 'Parent task not found.');

        const op = String(args.operation);
        if (op === 'list') {
          const subtasks = listTaskSubtasks(rt.db, taskId);
          return { data: { taskId, subtasks, count: subtasks.length }, auditSummary: `Listed subtasks for "${task.title}"` };
        }
        if (op === 'create') {
          if (!args.title || !String(args.title).trim()) {
            throw new McpAuthError(400, 'VALIDATION', 'Subtask title is required.');
          }
          const created = createTaskSubtask(rt.db, taskId, {
            title: String(args.title),
            description: args.description ? String(args.description) : undefined,
            dueDate: args.dueDate ? String(args.dueDate) : null,
            priority: args.priority as 'low' | 'medium' | 'high' | undefined,
          });
          return {
            data: { subtask: created },
            affectedIds: [taskId, created.id],
            auditSummary: `Created subtask "${created.title}" on "${task.title}"`,
          };
        }

        const subId = args.subtaskId ? String(args.subtaskId) : '';
        if (!subId) throw new McpAuthError(400, 'VALIDATION', 'subtaskId is required.');

        if (op === 'delete') {
          const deleted = deleteTaskSubtask(rt.db, taskId, subId);
          if (!deleted) throw new McpAuthError(404, 'NOT_FOUND', 'Subtask not found.');
          return { data: { deleted: true, taskId, subtaskId: subId }, affectedIds: [taskId, subId], auditSummary: `Deleted subtask ${subId}` };
        }

        const existingSub = rt.db
          .prepare('SELECT completed FROM task_subtasks WHERE id = ? AND task_id = ?')
          .get(subId, taskId) as { completed: number } | undefined;
        if (!existingSub) throw new McpAuthError(404, 'NOT_FOUND', 'Subtask not found.');

        const nextCompleted =
          op === 'toggle'
            ? args.completed !== undefined
              ? Boolean(args.completed)
              : !Boolean(existingSub.completed)
            : args.completed;

        const updated = updateTaskSubtask(rt.db, taskId, subId, {
          title: args.title !== undefined ? String(args.title) : undefined,
          description: args.description !== undefined ? String(args.description) : undefined,
          dueDate: args.dueDate !== undefined ? (args.dueDate ? String(args.dueDate) : null) : undefined,
          priority: args.priority as 'low' | 'medium' | 'high' | undefined,
          completed: nextCompleted !== undefined ? Boolean(nextCompleted) : undefined,
        });
        return {
          data: updated,
          affectedIds: [taskId, subId],
          auditSummary: `Updated subtask "${updated.subtask.title}" on "${task.title}"`,
        };
      },
    },
    {
      name: 'check_schedule_conflicts',
      title: 'Check Calendar & Planner Conflicts',
      description: 'Detect overlapping calendar events and timed planner activities for a candidate date/time slot.',
      module: 'events',
      action: 'read',
      category: 'calendar',
      readOnlyHint: true,
      inputShape: {
        date: z.string().min(10).max(20),
        endDate: z.string().max(20).optional(),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        allDay: z.boolean().optional(),
        excludeEventId: z.string().optional(),
      },
      handler: async (args) => {
        const date = String(args.date).trim();
        if (!isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');
        const allDay = Boolean(args.allDay);
        const startTime = allDay ? null : args.startTime ? String(args.startTime).trim() : null;
        const endTime = allDay ? null : args.endTime ? String(args.endTime).trim() : null;

        const eventConflictRes = checkEventConflicts(rt.db, {
          id: args.excludeEventId ? String(args.excludeEventId) : undefined,
          date,
          endDate: args.endDate ? String(args.endDate) : null,
          startTime,
          endTime,
          allDay,
        });

        const activityRows = rt.db
          .prepare('SELECT id, title, date, start_time, end_time, planned_duration_min, state FROM planner_activities WHERE deleted_at IS NULL AND date = ?')
          .all(date) as Array<Record<string, unknown>>;

        const plannerOverlaps: Array<Record<string, unknown>> = [];
        if (allDay && activityRows.length > 0) {
          for (const a of activityRows) {
            if (a.state !== 'skipped') plannerOverlaps.push({ id: a.id, title: a.title, startTime: a.start_time, endTime: a.end_time });
          }
        } else if (startTime) {
          const toMin = (hhmm: string) => {
            const [h, m] = hhmm.split(':').map(Number);
            return h * 60 + m;
          };
          const candStart = toMin(startTime);
          const candEnd = endTime ? toMin(endTime) : candStart + 30;
          for (const a of activityRows) {
            if (a.state === 'skipped' || !a.start_time) continue;
            const aStart = toMin(String(a.start_time));
            const aEnd = a.end_time ? toMin(String(a.end_time)) : aStart + Math.max(15, Number(a.planned_duration_min || 30));
            if (candStart < aEnd && aStart < candEnd) {
              plannerOverlaps.push({ id: a.id, title: a.title, startTime: a.start_time, endTime: a.end_time });
            }
          }
        }

        const hasConflict = eventConflictRes.hasConflicts || plannerOverlaps.length > 0;
        return {
          data: {
            hasConflict,
            eventConflicts: eventConflictRes.conflicts,
            plannerOverlaps,
          },
          auditSummary: `Checked conflicts on ${date}: ${hasConflict ? 'conflicts detected' : 'clear'}`,
        };
      },
    },
    {
      name: 'link_event',
      title: 'Link Calendar Event to Record',
      description: 'Create an authoritative entity link between a Calendar Event and a Project, Note, Subject, or Task (Vault excluded).',
      module: 'events',
      action: 'link',
      category: 'calendar',
      inputShape: {
        eventId: z.string().min(1),
        targetType: z.string().min(1).max(40),
        targetId: z.string().min(1),
        relation: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const eventId = String(args.eventId);
        const targetType = String(args.targetType);
        const targetId = String(args.targetId);
        if (isHardExcludedTarget(targetType) || isHardExcludedTarget(targetId) || isVaultEntityId(rt.db, targetId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault entities cannot be linked via MCP.');
        }
        if (!ALLOWED_LINKABLE_TYPES.has(targetType as LinkableEntityType)) {
          throw new McpAuthError(400, 'VALIDATION', `Unsupported link targetType "${targetType}".`);
        }
        const ev = rt.db.prepare('SELECT id, name FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(eventId) as
          | { id: string; name: string }
          | undefined;
        if (!ev) throw new McpAuthError(404, 'NOT_FOUND', 'Calendar event not found.');
        const link = createEntityLink(rt.db, {
          sourceType: 'event',
          sourceId: eventId,
          targetType: targetType as LinkableEntityType,
          targetId,
          relation: args.relation ? String(args.relation) : 'related',
        });
        return {
          data: { link },
          affectedIds: [eventId, targetId],
          auditSummary: `Linked event "${ev.name}" to ${targetType}:${targetId}`,
        };
      },
    },
    {
      name: 'reschedule_event',
      title: 'Reschedule Calendar Event (Requires Approval)',
      description: 'Request local UI approval to reschedule a Calendar Event, checking schedule conflicts and syncing relative reminders.',
      module: 'events',
      action: 'update',
      category: 'calendar',
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        date: z.string().min(10).max(20),
        endDate: z.string().max(20).nullable().optional(),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        allDay: z.boolean().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const date = String(args.date).trim();
        if (!isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');

        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'reschedule_event',
          module: 'events',
          operation: 'reschedule',
          args,
          buildPreview: () => {
            const row = rt.db
              .prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL')
              .get(id) as Record<string, unknown> | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Calendar event not found.');
            const allDay = args.allDay !== undefined ? Boolean(args.allDay) : Boolean(row.all_day);
            const startTime = allDay ? null : args.startTime !== undefined ? (args.startTime ? String(args.startTime) : null) : (row.start_time as string | null);
            const endTime = allDay ? null : args.endTime !== undefined ? (args.endTime ? String(args.endTime) : null) : (row.end_time as string | null);
            const endDate = args.endDate !== undefined ? (args.endDate ? String(args.endDate) : null) : (row.end_date as string | null);

            const conflicts = checkEventConflicts(rt.db, { id, date, endDate, startTime, endTime, allDay });
            const sideEffects = ['Synchronizes any relative event reminders attached to this event.'];
            if (conflicts.hasConflicts) {
              sideEffects.push(`Conflict warning: overlaps ${conflicts.conflicts.map((c) => c.eventName).join(', ')}`);
            }
            const name = String(row.name);
            const sig = `${name}|${String(row.date)}|${String(row.start_time || '')}|${String(row.end_time || '')}`;
            return {
              summary: `Reschedule event "${name}" to ${date}${startTime ? ` ${startTime}` : ''}`,
              preview: {
                actionSummary: `Reschedule event "${name}"`,
                module: 'events',
                operation: 'reschedule',
                affectedRecords: [{ entityType: 'event', id, label: name }],
                before: { date: row.date, startTime: row.start_time, endTime: row.end_time, allDay: Boolean(row.all_day) },
                after: { date, endDate, startTime, endTime, allDay },
                affectedLinks: [],
                sideEffects,
                affectedCount: 1,
                consequences: sideEffects,
                reversibility: 'Reversible — Can be rescheduled again or reverted via Change History',
              },
              expectedVersions: { eventId: id, eventSignature: sig },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },

    // =========================================================================
    // 6. PROJECTS & SESSIONS ADDITIONS
    // =========================================================================
    {
      name: 'set_project_status',
      title: 'Set Project Status',
      description: 'Update a Project status using strictly one of the 5 official values (Yet to Start, In Progress, On Hold, Completed, Dropped).',
      module: 'projects',
      action: 'update',
      category: 'projects',
      inputShape: {
        projectId: z.string().optional(),
        titleQuery: z.string().max(160).optional(),
        status: z.enum(PROJECT_STATUSES as unknown as [string, ...string[]]),
        currentStage: z.string().max(80).optional(),
      },
      handler: async (args, ctx) => {
        let row: Record<string, unknown> | undefined;
        if (args.projectId) {
          row = rt.db
            .prepare('SELECT id, title, status, current_stage FROM projects WHERE id = ? AND deleted_at IS NULL')
            .get(String(args.projectId)) as Record<string, unknown> | undefined;
        } else if (args.titleQuery) {
          const q = String(args.titleQuery).trim();
          const matches = rt.db
            .prepare('SELECT id, title, status, current_stage FROM projects WHERE deleted_at IS NULL AND LOWER(title) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          row = resolveSingleCandidateOrThrowAmbiguity(matches, 'project', q, (m) => ({
            id: m.id,
            title: String(m.title),
            status: String(m.status),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide projectId or titleQuery.');
        }

        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const id = String(row.id);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId: id });
        const nextStatus = String(args.status) as ProjectStatus;
        const nextStage = args.currentStage ? String(args.currentStage).trim() : String(row.current_stage || 'Planning');
        rt.db
          .prepare('UPDATE projects SET status = ?, current_stage = ?, updated_at = ? WHERE id = ?')
          .run(nextStatus, nextStage, nowIso(), id);
        rt.recordProgressSnapshot('project', id, null, String(row.title), 'status', String(row.status), nextStatus, 'mcp');

        return {
          data: { id, title: String(row.title), status: nextStatus, currentStage: nextStage },
          affectedIds: [id],
          auditSummary: `Updated project "${String(row.title)}" status to "${nextStatus}"`,
        };
      },
    },
    {
      name: 'update_project_requirements',
      title: 'Update Project Requirements & BOM',
      description: 'Update requirements text and/or tool/component requirements checklist on a Project.',
      module: 'projects',
      action: 'update',
      category: 'projects',
      inputShape: {
        projectId: z.string().min(1),
        requirements: z.string().max(10000).optional(),
        toolRequirements: z
          .array(
            z.object({
              id: z.string().optional(),
              name: z.string().min(1).max(200),
              quantityNeeded: z.number().min(0).optional(),
              inventoryItemId: z.string().optional(),
              acquired: z.boolean().optional(),
              notes: z.string().max(500).optional(),
            })
          )
          .max(100)
          .optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const existing = rt.db
          .prepare('SELECT id, title, requirements, tool_requirements_json FROM projects WHERE id = ? AND deleted_at IS NULL')
          .get(projectId) as
          | { id: string; title: string; requirements: string; tool_requirements_json: string }
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');

        const nextReq = args.requirements !== undefined ? String(args.requirements) : existing.requirements;
        const nextTools =
          args.toolRequirements !== undefined
            ? (args.toolRequirements as Array<Record<string, unknown>>).map((item) => ({
                id: item.id ? String(item.id) : newId(),
                name: String(item.name),
                quantityNeeded: Number(item.quantityNeeded ?? 1),
                inventoryItemId: item.inventoryItemId ? String(item.inventoryItemId) : null,
                acquired: Boolean(item.acquired),
                notes: item.notes ? String(item.notes) : '',
              }))
            : parseJsonSafe<Array<Record<string, unknown>>>(existing.tool_requirements_json, []);

        rt.db
          .prepare('UPDATE projects SET requirements = ?, tool_requirements_json = ?, updated_at = ? WHERE id = ?')
          .run(nextReq, JSON.stringify(nextTools), nowIso(), projectId);

        return {
          data: { projectId, title: existing.title, requirements: nextReq, toolRequirementsCount: nextTools.length },
          affectedIds: [projectId],
          auditSummary: `Updated requirements on project "${existing.title}"`,
        };
      },
    },
    {
      name: 'delete_study_log',
      title: 'Delete Activity Log (Requires Approval)',
      description: 'Request local UI approval to soft-delete an Activity / Study Log entry to the Central Recycle Bin.',
      module: 'sessions',
      action: 'delete',
      category: 'sessions',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_study_log',
          module: 'sessions',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db
              .prepare(
                'SELECT id, date, duration_sec, subject_name, topic_name, summary, updated_at FROM study_sessions WHERE id = ? AND deleted_at IS NULL'
              )
              .get(id) as
              | {
                  id: string;
                  date: string;
                  duration_sec: number;
                  subject_name: string;
                  topic_name: string;
                  summary: string;
                  updated_at: string | null;
                }
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Activity log not found.');
            const label = row.subject_name || row.topic_name || row.summary || `Activity Log (${row.date})`;
            return {
              summary: `Move activity log "${label}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete activity log "${label}"`,
                module: 'sessions',
                operation: 'delete',
                affectedRecords: [{ entityType: 'study_session', id, label }],
                before: row,
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: [
                  `Subtracts ${Math.round(Number(row.duration_sec || 0) / 60)}m from Analytics totals until restored.`,
                ],
                affectedCount: 1,
                consequences: ['Moves log to Central Recycle Bin', 'Updates Study Log & Analytics totals cleanly'],
                reversibility: 'Reversible — Recoverable from Central Recycle Bin',
              },
              expectedVersions: { sessionId: id, updatedAt: row.updated_at || '' },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },

    // =========================================================================
    // 7. INVENTORY, TOOLBOXES & COMPONENT ALLOCATIONS
    // =========================================================================
    {
      name: 'list_toolboxes',
      title: 'List Inventory Toolboxes & Containers',
      description: 'List storage toolboxes/boxes used to organize hardware tools and electronic components.',
      module: 'inventory',
      action: 'read',
      category: 'inventory',
      readOnlyHint: true,
      inputShape: {
        includeArchived: z.boolean().optional(),
      },
      handler: async (args) => {
        const where = args.includeArchived ? 'deleted_at IS NULL' : 'deleted_at IS NULL AND archived = 0';
        const boxes = rt.db
          .prepare(`SELECT * FROM inventory_toolboxes WHERE ${where} ORDER BY sort_order ASC, name ASC`)
          .all() as Array<Record<string, unknown>>;
        const lotCounts = new Map<string, number>();
        const rows = rt.db
          .prepare('SELECT toolbox_id, COUNT(*) as c FROM inventory_stock_lots WHERE deleted_at IS NULL AND toolbox_id IS NOT NULL GROUP BY toolbox_id')
          .all() as Array<{ toolbox_id: string; c: number }>;
        for (const r of rows) lotCounts.set(r.toolbox_id, Number(r.c || 0));

        return {
          data: {
            toolboxes: boxes.map((b) => ({
              id: String(b.id),
              name: String(b.name),
              parentId: b.parent_id ? String(b.parent_id) : null,
              storageType: String(b.storage_type || ''),
              locationNote: String(b.location_note || ''),
              binLabel: String(b.bin_label || ''),
              archived: Boolean(b.archived),
              stockLotsCount: lotCounts.get(String(b.id)) || 0,
            })),
            count: boxes.length,
          },
          auditSummary: `Listed ${boxes.length} toolboxes`,
        };
      },
    },
    {
      name: 'list_component_allocations',
      title: 'List Project Component Allocations',
      description: 'List stock allocations tying Tools & Components inventory items to Projects.',
      module: 'inventory',
      action: 'read',
      category: 'inventory',
      readOnlyHint: true,
      inputShape: {
        projectId: z.string().optional(),
        itemId: z.string().optional(),
        includeClosed: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        if (args.projectId) {
          rt.auth.assertAuthorized(ctx.client, 'inventory', 'read', { projectId: String(args.projectId) });
        }
        const allocations = listProjectAllocations(rt.db, {
          projectId: args.projectId ? String(args.projectId) : undefined,
          itemId: args.itemId ? String(args.itemId) : undefined,
          includeClosed: Boolean(args.includeClosed),
        });
        return {
          data: { allocations, count: allocations.length },
          auditSummary: `Listed ${allocations.length} component allocations`,
        };
      },
    },
    {
      name: 'allocate_component_to_project',
      title: 'Allocate Component Stock to Project',
      description: 'Reserve and allocate inventory component quantity to a specific Project atomically.',
      module: 'inventory',
      action: 'link',
      category: 'inventory',
      extraRequirements: [{ module: 'projects', action: 'update' }],
      inputShape: {
        projectId: z.string().min(1),
        itemId: z.string().min(1),
        quantity: z.number().positive(),
        notes: z.string().max(400).optional(),
        operationId: z.string().max(80).optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const result = allocateStockToProject(rt.db, {
          projectId,
          items: [{ itemId: String(args.itemId), quantity: Number(args.quantity), notes: args.notes ? String(args.notes) : undefined }],
          operationId: args.operationId ? String(args.operationId) : undefined,
          notes: args.notes ? String(args.notes) : undefined,
        });
        return {
          data: result,
          affectedIds: [projectId, String(args.itemId)],
          auditSummary: `Allocated ${args.quantity} of ${args.itemId} to project ${projectId}`,
        };
      },
    },

    // =========================================================================
    // 8. FINANCE READ INSIGHTS (OPT-IN REQUIRED, EXACT INTEGER PAISE)
    // =========================================================================
    {
      name: 'get_spending_breakdown',
      title: 'Get Money Manager Spending Breakdown',
      description:
        'Return integer paise expense & income breakdown by category/payment method (strictly excludes internal transfers & loans from income/expense).',
      module: 'finance',
      action: 'read',
      category: 'finance',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: {
        month: z.string().max(10).optional(),
        fromDate: z.string().max(20).optional(),
        toDate: z.string().max(20).optional(),
      },
      handler: async (args) => {
        const month = args.month && /^\d{4}-\d{2}$/.test(String(args.month)) ? String(args.month) : undefined;
        const fromDate = args.fromDate && isValidLocalDate(String(args.fromDate)) ? String(args.fromDate) : undefined;
        const toDate = args.toDate && isValidLocalDate(String(args.toDate)) ? String(args.toDate) : undefined;
        const targetMonth = !fromDate && !toDate ? month || todayLocalDate().slice(0, 7) : undefined;

        const txs = listTransactions(rt.db, {
          month: targetMonth,
          fromDate,
          toDate,
        });

        let totalExpensePaise = 0;
        let totalIncomePaise = 0;
        let excludedTransfersPaise = 0;
        let excludedLoansPaise = 0;
        const byCategory = new Map<string, { paise: number; count: number }>();
        const byPaymentMethod = new Map<string, { paise: number; count: number }>();

        for (const tx of txs) {
          if (tx.txType === 'expense') {
            totalExpensePaise += tx.amountPaise;
            const cat = tx.category || 'General';
            const cEntry = byCategory.get(cat) || { paise: 0, count: 0 };
            cEntry.paise += tx.amountPaise;
            cEntry.count += 1;
            byCategory.set(cat, cEntry);

            const pm = tx.paymentMethod || 'Unspecified';
            const pmEntry = byPaymentMethod.get(pm) || { paise: 0, count: 0 };
            pmEntry.paise += tx.amountPaise;
            pmEntry.count += 1;
            byPaymentMethod.set(pm, pmEntry);
          } else if (tx.txType === 'income') {
            totalIncomePaise += tx.amountPaise;
          } else if (tx.txType === 'transfer') {
            excludedTransfersPaise += tx.amountPaise;
          } else if (tx.txType === 'loan_disburse' || tx.txType === 'loan_repay') {
            excludedLoansPaise += tx.amountPaise;
          }
        }

        return {
          data: {
            period: targetMonth || { fromDate, toDate },
            totalExpensePaise,
            totalIncomePaise,
            netFlowPaise: totalIncomePaise - totalExpensePaise,
            excludedInternalTransfersPaise: excludedTransfersPaise,
            excludedLoanMovementsPaise: excludedLoansPaise,
            categories: Array.from(byCategory.entries())
              .map(([category, v]) => ({ category, amountPaise: v.paise, transactionCount: v.count }))
              .sort((a, b) => b.amountPaise - a.amountPaise),
            paymentMethods: Array.from(byPaymentMethod.entries())
              .map(([paymentMethod, v]) => ({ paymentMethod, amountPaise: v.paise, transactionCount: v.count }))
              .sort((a, b) => b.amountPaise - a.amountPaise),
          },
          auditSummary: `Computed Money Manager spending breakdown (${txs.length} rows scanned)`,
        };
      },
    },
    {
      name: 'list_financial_categories',
      title: 'List Finance Categories & Payment Methods',
      description: 'List active Money Manager expense/income categories and payment methods.',
      module: 'finance',
      action: 'read',
      category: 'finance',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: {
        scope: z.enum(['all', 'expense', 'income', 'payment_method']).optional(),
      },
      handler: async (args) => {
        const scope = args.scope && args.scope !== 'all' ? String(args.scope) : null;
        const rows = scope
          ? rt.db
              .prepare('SELECT id, scope, name, color, archived FROM categories WHERE deleted_at IS NULL AND scope = ? ORDER BY sort_order ASC, name ASC')
              .all(scope)
          : rt.db
              .prepare("SELECT id, scope, name, color, archived FROM categories WHERE deleted_at IS NULL AND scope IN ('expense', 'income', 'payment_method') ORDER BY scope ASC, sort_order ASC, name ASC")
              .all();
        return {
          data: { categories: rows, count: rows.length },
          auditSummary: `Listed ${rows.length} finance categories`,
        };
      },
    },
    {
      name: 'list_subscriptions',
      title: 'List Subscriptions',
      description: 'List active/paused subscriptions in Money Manager with exact integer paise amounts.',
      module: 'finance',
      action: 'read',
      category: 'finance',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: {
        activeOnly: z.boolean().optional(),
      },
      handler: async (args) => {
        const where = args.activeOnly ? 'deleted_at IS NULL AND active = 1' : 'deleted_at IS NULL';
        const rows = rt.db
          .prepare(`SELECT * FROM subscriptions WHERE ${where} ORDER BY next_renewal_date ASC`)
          .all() as Array<Record<string, unknown>>;
        const subscriptions = rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          amountPaise: Number(r.amount_paise || 0),
          recurrence: String(r.recurrence || 'monthly'),
          nextRenewalDate: String(r.next_renewal_date),
          accountId: r.account_id ? String(r.account_id) : null,
          category: String(r.category || 'Subscription'),
          active: Boolean(r.active),
          reminderEnabled: Boolean(r.reminder_enabled),
        }));
        return {
          data: { subscriptions, count: subscriptions.length },
          auditSummary: `Listed ${subscriptions.length} subscriptions`,
        };
      },
    },
    {
      name: 'list_loans',
      title: 'List Borrowed & Lent Loans',
      description: 'List active Borrowed & Lent records with principal and remaining balance in integer paise.',
      module: 'finance',
      action: 'read',
      category: 'finance',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: {},
      handler: async () => {
        const rows = rt.db
          .prepare('SELECT * FROM loans WHERE deleted_at IS NULL ORDER BY date DESC')
          .all() as Array<Record<string, unknown>>;
        const loans = rows.map((r) => {
          const repayments = parseJsonSafe<Array<{ amountPaise?: number }>>(String(r.repayments_json || '[]'), []);
          const repaidPaise = repayments.reduce((s, rep) => s + Math.round(Number(rep.amountPaise || 0)), 0);
          const principalPaise = Math.round(Number(r.principal_paise || 0));
          return {
            id: String(r.id),
            person: String(r.person),
            direction: String(r.direction),
            principalPaise,
            repaidPaise,
            remainingPaise: Math.max(0, principalPaise - repaidPaise),
            date: String(r.date),
            dueDate: r.due_date ? String(r.due_date) : null,
            notes: String(r.notes || ''),
          };
        });
        return {
          data: { loans, count: loans.length },
          auditSummary: `Listed ${loans.length} loans`,
        };
      },
    },

    // =========================================================================
    // 9. LEARNING, REVISIONS, FUTURE PLANS & WORKSPACE HISTORY
    // =========================================================================
    {
      name: 'complete_learning_item',
      title: 'Complete Skill or Book',
      description: 'Mark a skill or book in Other Skills as Completed (supports id or unambiguous titleQuery).',
      module: 'learning',
      action: 'complete',
      category: 'learning',
      inputShape: {
        id: z.string().optional(),
        titleQuery: z.string().max(160).optional(),
      },
      handler: async (args) => {
        let row: Record<string, unknown> | undefined;
        if (args.id) {
          row = rt.db
            .prepare('SELECT * FROM learning_items WHERE id = ? AND deleted_at IS NULL')
            .get(String(args.id)) as Record<string, unknown> | undefined;
        } else if (args.titleQuery) {
          const q = String(args.titleQuery).trim();
          const matches = rt.db
            .prepare('SELECT * FROM learning_items WHERE deleted_at IS NULL AND LOWER(title) LIKE LOWER(?)')
            .all(`%${q}%`) as Array<{ id: string } & Record<string, unknown>>;
          row = resolveSingleCandidateOrThrowAmbiguity(matches, 'learning_item', q, (m) => ({
            id: m.id,
            title: String(m.title),
            type: String(m.type),
            status: String(m.status),
          }));
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide id or titleQuery.');
        }

        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Learning item not found.');
        const id = String(row.id);
        const totalPages = row.total_pages !== null && row.total_pages !== undefined ? Number(row.total_pages) : null;
        const nextPage = totalPages !== null ? totalPages : Number(row.current_page || 0);
        const ts = nowIso();
        rt.db
          .prepare("UPDATE learning_items SET status = 'Completed', current_page = ?, updated_at = ? WHERE id = ?")
          .run(nextPage, ts, id);
        rt.recordProgressSnapshot('learning_item', id, null, String(row.title), 'status', String(row.status), 'Completed', 'mcp');

        return {
          data: { id, title: String(row.title), status: 'Completed', currentPage: nextPage, totalPages },
          affectedIds: [id],
          auditSummary: `Completed learning item "${String(row.title)}"`,
        };
      },
    },
    {
      name: 'archive_learning_item',
      title: 'Archive or Unarchive Learning Item',
      description: 'Hide or restore a skill/book from Personal Learning visibility without deleting it.',
      module: 'learning',
      action: 'archive',
      category: 'learning',
      inputShape: {
        id: z.string().min(1),
        archived: z.boolean().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const row = rt.db
          .prepare('SELECT id, title FROM learning_items WHERE id = ? AND deleted_at IS NULL')
          .get(id) as { id: string; title: string } | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Learning item not found.');
        const archived = args.archived !== false;
        rt.db
          .prepare('UPDATE learning_items SET show_in_personal_learning = ?, updated_at = ? WHERE id = ?')
          .run(archived ? 0 : 1, nowIso(), id);
        return {
          data: { id, title: row.title, archived, showInPersonalLearning: !archived },
          affectedIds: [id],
          auditSummary: `${archived ? 'Archived' : 'Unarchived'} learning item "${row.title}"`,
        };
      },
    },
    {
      name: 'get_revision_stats',
      title: 'Get Revision & Review Statistics',
      description: 'Summarize due today, overdue, upcoming, completed revision occurrences and recall breakdown by subject.',
      module: 'revisions',
      action: 'read',
      category: 'revisions',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all']).optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(
          rt.db,
          buildAnalyticsFiltersFromArgs(rt, { range: args.range || 'month' }),
          prefs.currency || 'INR'
        );
        const r = dash.revisionReview;
        return {
          data: {
            window: dash.window,
            dueTodayCount: r.dueTodayCount,
            overdueCount: r.overdueCount,
            upcomingCount: r.upcomingCount,
            completedCount: r.completedCount,
            completionRatePct: r.completionRatePct,
            bySubject: r.bySubject,
          },
          auditSummary: `Read revision stats (${r.overdueCount} overdue, ${r.dueTodayCount} due today)`,
        };
      },
    },
    {
      name: 'delete_revision_plan',
      title: 'Delete Revision Plan (Requires Approval)',
      description: 'Request local UI approval to soft-delete a Revision & Review plan to the Central Recycle Bin.',
      module: 'revisions',
      action: 'delete',
      category: 'revisions',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_revision_plan',
          module: 'revisions',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db
              .prepare('SELECT id, topic_name, subject_name, first_studied_date FROM revision_plans WHERE id = ? AND deleted_at IS NULL')
              .get(id) as
              | { id: string; topic_name: string; subject_name: string; first_studied_date: string }
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Revision plan not found.');
            return {
              summary: `Move revision plan "${row.topic_name}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete revision plan "${row.topic_name}"`,
                module: 'revisions',
                operation: 'delete',
                affectedRecords: [{ entityType: 'revision_plan', id, label: row.topic_name }],
                before: row,
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Suppresses relative revision reminders and removes due revision slots from planner/home views.'],
                affectedCount: 1,
                consequences: ['Removes revision schedule from Revision & Review', 'Suppresses attached reminders cleanly'],
                reversibility: 'Reversible — Recoverable from Central Recycle Bin',
              },
              expectedVersions: { revisionPlanId: id },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'complete_goal_objective',
      title: 'Complete Future Plan Objective',
      description: 'Mark an objective inside a Future Plan completed or incomplete.',
      module: 'future_plans',
      action: 'complete',
      category: 'future_plans',
      inputShape: {
        planId: z.string().min(1),
        objectiveId: z.string().optional(),
        objectiveTitleQuery: z.string().max(160).optional(),
        completed: z.boolean().optional(),
      },
      handler: async (args) => {
        const planId = String(args.planId);
        const plan = rt.db
          .prepare('SELECT id, title, objectives_json FROM future_plans WHERE id = ? AND deleted_at IS NULL')
          .get(planId) as { id: string; title: string; objectives_json: string } | undefined;
        if (!plan) throw new McpAuthError(404, 'NOT_FOUND', 'Future plan not found.');
        const objectives = parseJsonSafe<Array<Record<string, unknown>>>(plan.objectives_json, []);

        let idx = -1;
        if (args.objectiveId) {
          idx = objectives.findIndex((o) => String(o.id || '') === String(args.objectiveId));
        } else if (args.objectiveTitleQuery) {
          const q = String(args.objectiveTitleQuery).trim().toLowerCase();
          const matchedIndices = objectives
            .map((o, i) => ({ o, i }))
            .filter(({ o }) => String(o.title || '').toLowerCase().includes(q));
          if (matchedIndices.length === 0) {
            throw new McpAuthError(404, 'NOT_FOUND', `No objective matched "${args.objectiveTitleQuery}".`);
          }
          if (matchedIndices.length > 1) {
            throw new McpAuthError(409, 'AMBIGUOUS_MATCH', `Multiple objectives matched "${args.objectiveTitleQuery}".`, {
              ambiguous: true,
              entityType: 'goal_objective',
              query: String(args.objectiveTitleQuery),
              candidates: matchedIndices.map(({ o }) => ({ id: String(o.id || ''), title: String(o.title || '') })),
            });
          }
          idx = matchedIndices[0].i;
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide objectiveId or objectiveTitleQuery.');
        }

        if (idx < 0) throw new McpAuthError(404, 'NOT_FOUND', 'Objective not found in Future Plan.');
        const completed = args.completed !== false;
        const targetObj = objectives[idx];
        objectives[idx] = { ...targetObj, completed, completedAt: completed ? nowIso() : null };
        rt.db.prepare('UPDATE future_plans SET objectives_json = ? WHERE id = ?').run(JSON.stringify(objectives), planId);

        return {
          data: { planId, planTitle: plan.title, objective: objectives[idx] },
          affectedIds: [planId],
          auditSummary: `${completed ? 'Completed' : 'Reopened'} objective "${String(targetObj.title || '')}" in "${plan.title}"`,
        };
      },
    },
    {
      name: 'list_recent_changes',
      title: 'List Recent Workspace Changes',
      description: 'List recent non-vault workspace changes recorded in Change History for review or undo selection.',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      inputShape: {
        limit: z.number().int().min(1).max(50).optional(),
      },
      handler: async (args) => {
        const limit = clampLimit(args.limit, 20, 50);
        const rows = rt.db
          .prepare(
            `SELECT id, module, action, entity_type as entityType, entity_id as entityId, summary, reversible, undone, created_at as createdAt
             FROM change_history
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .all(limit * 2) as Array<Record<string, unknown>>;
        const filtered = rows
          .filter(
            (r) =>
              !isHardExcludedTarget(String(r.entityType || '')) &&
              !isHardExcludedTarget(String(r.module || '')) &&
              !isVaultEntityId(rt.db, String(r.entityId || ''))
          )
          .slice(0, limit);
        return {
          data: { changes: filtered, count: filtered.length },
          auditSummary: `Listed ${filtered.length} recent non-vault workspace changes`,
        };
      },
    },

    // =========================================================================
    // 10. AUTHORITATIVE SERVER-SIDE ANALYTICS INSIGHTS
    // =========================================================================
    {
      name: 'get_study_subject_analytics',
      title: 'Get Study Subject Analytics (Zero-Study Safe)',
      description:
        'Return authoritative subject study time rankings (mostStudied, leastStudiedNonZero, explicit zeroStudySubjects), separate syllabus progress, and complete range/timezone metadata.',
      module: 'analytics',
      action: 'read',
      category: 'analytics',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'custom', 'all']).optional(),
        from: z.string().max(20).optional(),
        to: z.string().max(20).optional(),
        periodOffset: z.number().int().min(-365).max(365).optional(),
        academicScope: z.enum(['all', 'semester', 'gate']).optional(),
        includeLive: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const prefs = rt.getPreferences();
        const filters = buildAnalyticsFiltersFromArgs(rt, args);
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, filters, prefs.currency || 'INR');
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;

        const scopedSubjects = dash.academics.subjects.filter(
          (s) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(s.id)
        );

        const totalStudySec = scopedSubjects.reduce((s, item) => s + Number(item.totalSec || 0), 0);
        const studied = scopedSubjects
          .filter((s) => Number(s.totalSec || 0) > 0)
          .map((s) => ({
            subjectId: s.id,
            subjectName: s.name,
            code: s.code,
            scope: s.scope,
            semesterNumber: s.semesterNumber,
            totalSec: s.totalSec,
            studySec: s.studySec,
            practiceSec: s.practiceSec,
            revisionSec: s.revisionSec,
            totalMinutes: Math.round(s.totalSec / 60),
            questionsAttempted: s.questionsAttempted,
          }));

        const mostStudied = [...studied].sort((a, b) => b.totalSec - a.totalSec);
        const leastStudiedNonZero = [...studied].sort((a, b) => a.totalSec - b.totalSec);
        const zeroStudySubjects = scopedSubjects
          .filter((s) => Number(s.totalSec || 0) === 0)
          .map((s) => ({
            subjectId: s.id,
            subjectName: s.name,
            code: s.code,
            scope: s.scope,
            semesterNumber: s.semesterNumber,
            totalSec: 0,
            totalMinutes: 0,
          }));

        const syllabusProgress = scopedSubjects.map((s) => ({
          subjectId: s.id,
          subjectName: s.name,
          progressPct: s.progressPct,
          assessedUnits: s.assessedUnits,
          totalUnits: s.totalUnits,
          unassessedUnits: s.unassessedUnits,
        }));

        return {
          data: {
            requestedRange: filters.range,
            actualRange: {
              startDate: dash.window.startDate,
              endDate: dash.window.endDate,
              label: dash.window.label,
              isPartial: dash.window.isPartial,
            },
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
            dataComplete: true,
            windowIsPartial: Boolean(dash.window.isPartial),
            hasLoggedStudyTime: totalStudySec > 0,
            totalLoggedMinutes: Math.round(totalStudySec / 60),
            subjectCount: scopedSubjects.length,
            mostStudied,
            leastStudiedNonZero,
            zeroStudySubjects,
            syllabusProgress,
          },
          auditSummary: `Analyzed ${scopedSubjects.length} subjects (${mostStudied.length} studied, ${zeroStudySubjects.length} zero-study)`,
        };
      },
    },
    {
      name: 'get_overdue_overview',
      title: 'Get Overdue Tasks, Revisions & Habit Consistency',
      description:
        'Return authoritative overdue tasks, overdue revisions, lowest-completion active habits (separated from unstarted habits), and due task-linked vs notification reminders.',
      module: 'analytics',
      action: 'read',
      category: 'analytics',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month']).optional(),
      },
      handler: async (args, ctx) => {
        const today = todayLocalDate();
        const prefs = rt.getPreferences();
        const filters = buildAnalyticsFiltersFromArgs(rt, { range: args.range || 'week' });
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, filters, prefs.currency || 'INR');

        const overdueTasks = ctx.client.permissions.tasks?.read
          ? (
              rt.db
                .prepare(
                  `SELECT id, title, priority, due_date as dueDate, linked_module as linkedModule
                   FROM tasks
                   WHERE deleted_at IS NULL AND completed = 0 AND due_date IS NOT NULL AND due_date < ?
                   ORDER BY due_date ASC LIMIT 50`
                )
                .all(today) as Array<Record<string, unknown>>
            )
          : [];

        const overdueRevisions = ctx.client.permissions.revisions?.read
          ? dash.revisionReview.occurrences
              .filter((o) => o.status === 'overdue')
              .slice(0, 50)
          : [];

        const lowestCompletionActiveHabits = dash.habitsTasks.habits.perHabit
          .filter((h) => h.eligible > 0)
          .sort((a, b) => (a.ratePct ?? 100) - (b.ratePct ?? 100));

        const unstartedOrIneligibleHabits = dash.habitsTasks.habits.perHabit.filter(
          (h) => h.eligible === 0
        );

        const activeReminders = ctx.client.permissions.reminders?.read
          ? getReminderSeriesSummaries(rt.db, { view: 'all' }).series.filter((s) => s.enabled && !s.paused)
          : [];
        const overdueReminders = activeReminders.filter((s) => s.hasOverdue);
        const notificationOnlyReminders = activeReminders.filter((s) => !s.isTaskLinked);

        return {
          data: {
            today,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
            overdueTasks: { count: overdueTasks.length, items: overdueTasks },
            overdueRevisions: { count: overdueRevisions.length, items: overdueRevisions },
            lowestCompletionActiveHabits,
            unstartedOrIneligibleHabits,
            overdueReminders: {
              taskLinkedCount: overdueReminders.length,
              notificationOnlyCount: notificationOnlyReminders.length,
              items: overdueReminders.slice(0, 25).map((r) => ({
                id: r.id,
                title: r.title,
                nextOccurrenceDate: r.nextOccurrence?.effectiveDate || r.reminder.date,
                isTaskLinked: r.isTaskLinked,
                linkedTaskId: r.linkedTaskId || null,
              })),
            },
          },
          auditSummary: `Read overdue overview (${overdueTasks.length} tasks, ${overdueRevisions.length} revisions)`,
        };
      },
    },
    {
      name: 'get_period_comparison',
      title: 'Get Period Comparison Analytics',
      description: 'Compare active time, sessions, tasks completed, and practice metrics between current and previous windows with metadata.',
      module: 'analytics',
      action: 'read',
      category: 'analytics',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'custom']).optional(),
        from: z.string().max(20).optional(),
        to: z.string().max(20).optional(),
        periodOffset: z.number().int().min(-365).max(365).optional(),
        compareMode: z.enum(['elapsed', 'full', 'none']).optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const filters = buildAnalyticsFiltersFromArgs(rt, args);
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, filters, prefs.currency || 'INR');
        return {
          data: {
            requestedRange: filters.range,
            currentRange: {
              startDate: dash.window.startDate,
              endDate: dash.window.endDate,
              label: dash.window.label,
              isPartial: dash.window.isPartial,
            },
            comparisonRange: dash.comparisonWindow
              ? {
                  startDate: dash.comparisonWindow.startDate,
                  endDate: dash.comparisonWindow.endDate,
                  label: dash.comparisonWindow.label,
                }
              : null,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
            dataComplete: true,
            windowIsPartial: Boolean(dash.window.isPartial),
            rows: dash.periodComparison,
          },
          auditSummary: `Computed period comparison for ${dash.window.label}`,
        };
      },
    },
  ];
}
