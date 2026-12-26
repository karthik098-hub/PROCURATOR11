import { z } from 'zod';
import { addDaysLocal, isSafeHttpUrl, todayLocalDate } from '../../shared/domainLogic';
import {
  describeRecurrence,
  generateReminderOccurrenceSlots,
  taskToRecurrenceShape,
} from '../../shared/reminderEngine';
import { resolveActivityCategorySelection } from '../activityCategoryService';
import { resolveActiveCategory } from '../categoryService';
import { newId, nowIso } from '../db';
import { restoreBinItem } from '../deletionService';
import {
  getIdempotentResponse,
  getLinksForEntity,
  getReminderNotificationHistory,
  getReminderOccurrencesForSeriesPage,
  getReminderSeriesSummaries,
  getTaskSeriesSummaries,
  isValidHHMM,
  isValidLocalDate,
  isVaultEntityId,
  linkReminderToTask,
  localDateTimeToMs,
  mapReminderRow,
  mapTaskRow,
  normalizeMissedPolicy,
  REMINDER_SOURCE_TYPES,
  saveIdempotentResponse,
  shiftDateTimeMinutes,
  suppressRemindersForDeletedSource,
  syncRelativeRemindersForSource,
  syncRemindersOnTaskCompletionChange,
  triggerReminderNotificationNow,
  unlinkReminderFromTask,
  upsertReminderOccurrenceState,
  upsertTaskOccurrenceState,
} from '../integrationService';
import { McpAuthError } from '../mcpAuthService';
import { globalOperationCoordinator } from '../operationCoordinator';
import {
  clampLimit,
  clampOffset,
  handleApprovalGatedTool,
  parseJsonSafe,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';

const RECURRENCE_MODES = z.enum([
  'once',
  'daily',
  'hourly_daily',
  'weekdays',
  'weekends',
  'selected_weekdays',
  'every_n_days',
  'every_n_weeks',
  'every_n_months',
  'every_n_years',
  'multiple_daily_times',
  'interval_minutes',
  'interval_hours',
]);

const REPEAT_END_TYPES = z.enum(['never', 'on_date', 'after_count']);
const REMINDER_PRIORITIES = z.enum(['low', 'normal', 'medium', 'high', 'urgent']);

const RECURRENCE_CONFIG_SCHEMA = z
  .object({
    mode: RECURRENCE_MODES.optional(),
    intervalValue: z.number().int().min(1).max(720).optional(),
    intervalMinutes: z.number().int().min(5).max(720).optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).optional(),
    selectedWeekdays: z.array(z.number().int().min(0).max(6)).optional(),
    monthMode: z.enum(['day_of_month', 'nth_weekday']).optional(),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
    nthWeekday: z.number().int().min(-1).max(5).optional(),
    weekdayForMonth: z.number().int().min(0).max(6).optional(),
    missingDatePolicy: z.enum(['skip', 'last_day']).optional(),
    dailyTimes: z.array(z.string().max(10)).optional(),
    timesPerDay: z.array(z.string().max(10)).optional(),
    windowStartTime: z.string().max(10).optional(),
    windowEndTime: z.string().max(10).optional(),
    activeDays: z.array(z.number().int().min(0).max(6)).optional(),
    excludedOccurrenceKeys: z.array(z.string().max(40)).optional(),
  })
  .optional();

function normalizeRecurrenceConfigJson(
  recurrence: string,
  cfg: Record<string, unknown> | undefined | null
): string | null {
  if (!cfg || typeof cfg !== 'object') return null;
  const merged = { mode: recurrence, ...cfg };
  return JSON.stringify(merged);
}

function mapTask(r: Record<string, unknown>) {
  const mapped = mapTaskRow(r);
  return {
    ...mapped,
    revision: Number(r.revision ?? 1),
    lastOrigin: r.last_origin ? String(r.last_origin) : 'human_gui',
    recurrenceSummary: describeRecurrence(taskToRecurrenceShape(mapped)),
  };
}

function mapActivity(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description || ''),
    category: String(r.category || 'Personal'),
    trackedWorkKind: String(r.tracked_work_kind || 'other'),
    activityCategoryId: r.activity_category_id ? String(r.activity_category_id) : null,
    activitySubcategoryId: r.activity_subcategory_id ? String(r.activity_subcategory_id) : null,
    date: r.date ? String(r.date) : null,
    startTime: r.start_time ? String(r.start_time) : null,
    endTime: r.end_time ? String(r.end_time) : null,
    plannedDurationMin: Number(r.planned_duration_min ?? 30),
    actualDurationSec: Number(r.actual_duration_sec || 0),
    deadline: r.deadline ? String(r.deadline) : null,
    priority: String(r.priority || 'medium'),
    state: String(r.state || 'planned'),
    linkedSubjectId: r.linked_subject_id ? String(r.linked_subject_id) : null,
    linkedTopicId: r.linked_topic_id ? String(r.linked_topic_id) : null,
    linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
    linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
    templateId: r.template_id ? String(r.template_id) : null,
    occurrenceKey: r.occurrence_key ? String(r.occurrence_key) : null,
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
  };
}

function mapEvent(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name),
    date: String(r.date),
    startTime: r.start_time ? String(r.start_time) : null,
    endTime: r.end_time ? String(r.end_time) : null,
    allDay: Boolean(r.all_day),
    description: String(r.description || ''),
    link: String(r.link || ''),
    createdAt: String(r.created_at),
  };
}

function registerPlanningApprovalExecutors(rt: McpToolRuntime): void {
  // delete_task
  rt.approvals.registerExecutor(
    'delete_task',
    async ({ args }) => {
      const id = String(args.id);
      const scope = args.scope ? String(args.scope) : 'series';
      const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found or already deleted.');
      const ts = nowIso();
      if (scope === 'occurrence') {
        const occKey = String(
          args.occurrenceKey || `${existing.due_date || todayLocalDate()}T${existing.due_time || '09:00'}`
        );
        upsertTaskOccurrenceState(rt.db, existing, occKey, {
          status: 'cancelled',
          dismissedAt: ts,
          nowIsoStr: ts,
        });
        return {
          result: { deleted: true, id, scope: 'occurrence', occurrenceKey: occKey },
          affectedIds: [id],
          summary: `Cancelled task occurrence ${occKey} for "${String(existing.title)}"`,
        };
      }
      if (scope === 'future') {
        const fromDate = String(args.fromDate || todayLocalDate());
        rt.db
          .prepare(`UPDATE tasks SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
          .run(fromDate, ts, id);
        return {
          result: { deleted: false, updated: true, id, scope: 'future', fromDate },
          affectedIds: [id],
          summary: `Ended recurring task "${String(existing.title)}" on ${fromDate}`,
        };
      }
      rt.db.exec('BEGIN;');
      try {
        rt.db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
        suppressRemindersForDeletedSource(rt.db, 'task', id);
        rt.logChange('Tasks', 'delete', 'task', id, `MCP deleted task "${String(existing.title)}" to Recycle Bin`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, title: String(existing.title), recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved task "${String(existing.title)}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT completed, deleted_at, due_date, title FROM tasks WHERE id = ?').get(String(expected.taskId)) as
        | { completed: number; deleted_at: string | null; due_date: string | null; title: string }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Task was modified or deleted before approval.');
      const sig = `${row.title}|${row.completed}|${row.due_date || ''}`;
      if (sig !== expected.taskSignature) throw new McpAuthError(409, 'STALE_RECORD', 'Task changed after approval preview was created.');
    }
  );

  // reschedule_activity
  rt.approvals.registerExecutor(
    'reschedule_activity',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Planner activity not found.');
      const nextDate = args.date !== undefined ? (args.date ? String(args.date) : null) : (existing.date as string | null);
      const nextStart = args.startTime !== undefined ? (args.startTime ? String(args.startTime) : null) : (existing.start_time as string | null);
      const nextEnd = args.endTime !== undefined ? (args.endTime ? String(args.endTime) : null) : (existing.end_time as string | null);
      const nextTitle = args.title !== undefined ? String(args.title).trim() : String(existing.title);
      const ts = nowIso();
      let remindersUpdated = 0;
      rt.db.exec('BEGIN;');
      try {
        rt.db
          .prepare('UPDATE planner_activities SET title = ?, date = ?, start_time = ?, end_time = ?, updated_at = ? WHERE id = ?')
          .run(nextTitle, nextDate, nextStart, nextEnd, ts, id);
        remindersUpdated = syncRelativeRemindersForSource(rt.db, 'activity', id, nextDate, nextStart, nextTitle);
        rt.logChange('Planner', 'update', 'activity', id, `MCP rescheduled "${nextTitle}"`, mapActivity(existing), {
          date: nextDate,
          startTime: nextStart,
          endTime: nextEnd,
        });
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      const updated = mapActivity(rt.db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(id) as Record<string, unknown>);
      return {
        result: { activity: updated, remindersUpdated },
        affectedIds: [id],
        summary: `Rescheduled "${updated.title}" to ${nextDate || 'Unscheduled'} ${nextStart || ''}`.trim(),
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT updated_at, deleted_at FROM planner_activities WHERE id = ?').get(String(expected.activityId)) as
        | { updated_at: string | null; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Activity was deleted before approval.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Activity changed after approval preview was created.');
      }
    }
  );

  // cancel_activity
  rt.approvals.registerExecutor(
    'cancel_activity',
    async ({ args }) => {
      const id = String(args.id);
      const moveToBin = Boolean(args.moveToBin);
      const existing = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Planner activity not found.');
      const ts = nowIso();
      rt.db.exec('BEGIN;');
      try {
        if (moveToBin) {
          rt.db.prepare('UPDATE planner_activities SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
          suppressRemindersForDeletedSource(rt.db, 'activity', id);
        } else {
          rt.db.prepare("UPDATE planner_activities SET state = 'skipped', updated_at = ? WHERE id = ?").run(ts, id);
          suppressRemindersForDeletedSource(rt.db, 'activity', id);
        }
        rt.logChange('Planner', moveToBin ? 'delete' : 'update', 'activity', id, `MCP cancelled "${String(existing.title)}"`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { cancelled: true, id, movedToBin: moveToBin, state: moveToBin ? 'deleted' : 'skipped' },
        affectedIds: [id],
        summary: `Cancelled planner activity "${String(existing.title)}"`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT updated_at, deleted_at FROM planner_activities WHERE id = ?').get(String(expected.activityId)) as
        | { updated_at: string | null; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Activity no longer exists.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Activity changed after approval preview.');
      }
    }
  );

  // delete_event
  rt.approvals.registerExecutor(
    'delete_event',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Event not found.');
      rt.db.exec('BEGIN;');
      try {
        rt.db.prepare('UPDATE calendar_events SET deleted_at = ? WHERE id = ?').run(nowIso(), id);
        suppressRemindersForDeletedSource(rt.db, 'event', id);
        rt.logChange('Home', 'delete', 'event', id, `MCP deleted event "${String(existing.name)}"`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, name: String(existing.name) },
        affectedIds: [id],
        summary: `Moved calendar event "${String(existing.name)}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT deleted_at FROM calendar_events WHERE id = ?').get(String(expected.eventId)) as
        | { deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Event already deleted.');
    }
  );

  // delete_reminder
  rt.approvals.registerExecutor(
    'delete_reminder',
    async ({ args }) => {
      const id = String(args.id);
      const scope = args.scope ? String(args.scope) : 'series';
      const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
      const ts = nowIso();
      if (scope === 'occurrence') {
        const occKey = String(args.occurrenceKey || `${existing.date}T${existing.time}`);
        upsertReminderOccurrenceState(rt.db, existing, occKey, {
          status: 'cancelled',
          dismissedAt: ts,
          snoozedUntil: null,
          nowIsoStr: ts,
        });
        return {
          result: { deleted: true, id, scope: 'occurrence', occurrenceKey: occKey },
          affectedIds: [id],
          summary: `Cancelled reminder occurrence ${occKey} for "${String(existing.title)}"`,
        };
      }
      if (scope === 'future') {
        const fromDate = String(args.fromDate || todayLocalDate());
        rt.db
          .prepare(`UPDATE reminders SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
          .run(fromDate, ts, id);
        return {
          result: { deleted: false, updated: true, id, scope: 'future', fromDate },
          affectedIds: [id],
          summary: `Ended recurring reminder "${String(existing.title)}" on ${fromDate}`,
        };
      }
      rt.db.prepare('UPDATE reminders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
      return {
        result: { deleted: true, id, scope: 'series', title: String(existing.title) },
        affectedIds: [id],
        summary: `Moved reminder "${String(existing.title)}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT deleted_at FROM reminders WHERE id = ?').get(String(expected.reminderId)) as
        | { deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Reminder already deleted.');
    }
  );
}

export function buildPlanningTools(rt: McpToolRuntime): McpToolDefinition[] {
  registerPlanningApprovalExecutors(rt);

  return [
    // ================= TASKS =================
    {
      name: 'list_tasks',
      title: 'List Tasks',
      description: 'List active tasks with optional completion status, priority, dueDate, and pagination.',
      module: 'tasks',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        status: z.enum(['all', 'open', 'completed']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        dueDate: z.string().max(20).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.status === 'open') clauses.push('completed = 0');
        else if (args.status === 'completed') clauses.push('completed = 1');
        if (args.priority) {
          clauses.push('priority = ?');
          params.push(String(args.priority));
        }
        if (args.dueDate) {
          clauses.push('due_date = ?');
          params.push(String(args.dueDate));
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM tasks WHERE ${clauses.join(' AND ')} ORDER BY completed ASC, due_date ASC, created_at DESC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;
        return { data: { tasks: rows.map(mapTask), count: rows.length, limit, offset } };
      },
    },
    {
      name: 'get_task',
      title: 'Get Task',
      description: 'Fetch a single task by ID along with its non-vault cross-module links.',
      module: 'tasks',
      action: 'read',
      readOnlyHint: true,
      inputShape: { id: z.string().min(1).max(120) },
      handler: async (args) => {
        const row = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(String(args.id)) as
          | Record<string, unknown>
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        const links = getLinksForEntity(rt.db, 'task', String(args.id)).filter(
          (l) => !isVaultEntityId(rt.db, l.targetId) && !isVaultEntityId(rt.db, l.sourceId)
        );
        return { data: { task: mapTask(row), links } };
      },
    },
    {
      name: 'create_task',
      title: 'Create Task',
      description: 'Create a new one-time or recurring task in Procurator with optional dueTime, recurrence, targetDurationMin, category, and module link.',
      module: 'tasks',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(240),
        description: z.string().max(4000).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        category: z.string().max(80).optional(),
        dueDate: z.string().max(20).nullable().optional(),
        dueTime: z.string().max(10).nullable().optional(),
        recurrence: RECURRENCE_MODES.optional(),
        recurrenceConfig: RECURRENCE_CONFIG_SCHEMA,
        repeatEndType: REPEAT_END_TYPES.optional(),
        repeatEndDate: z.string().max(20).nullable().optional(),
        repeatEndCount: z.number().int().min(1).max(5000).nullable().optional(),
        paused: z.boolean().optional(),
        targetDurationMin: z.number().int().min(1).max(1440).nullable().optional(),
        durationMinutes: z.number().int().min(1).max(1440).nullable().optional(),
        estimatedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
        linkedModule: z.string().max(60).nullable().optional(),
        linkedEntityId: z.string().max(120).nullable().optional(),
        idempotencyKey: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const idemKey = typeof args.idempotencyKey === 'string' ? args.idempotencyKey.trim() : '';
        const cached = getIdempotentResponse(rt.db, idemKey, 'MCP:create_task');
        if (cached) return { data: cached.payload };

        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Task title is required.');
        if (args.dueDate && !isValidLocalDate(args.dueDate)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD dueDate required.');
        }
        if (args.dueTime && !isValidHHMM(args.dueTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM dueTime required.');
        }
        if (args.linkedEntityId && isVaultEntityId(rt.db, String(args.linkedEntityId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot link Safe Notes vault records.');
        }
        const recurrence = args.recurrence ? String(args.recurrence) : 'once';
        const effectiveDueDate = args.dueDate ? String(args.dueDate) : recurrence !== 'once' ? todayLocalDate() : null;
        const recurrenceConfigJson = normalizeRecurrenceConfigJson(
          recurrence,
          args.recurrenceConfig as Record<string, unknown> | undefined
        );
        const repeatEndType = args.repeatEndType ? String(args.repeatEndType) : 'never';
        const repeatEndDate = args.repeatEndDate ? String(args.repeatEndDate) : null;
        const repeatEndCount =
          args.repeatEndCount !== undefined && args.repeatEndCount !== null ? Number(args.repeatEndCount) : null;
        const rawDuration = args.targetDurationMin ?? args.durationMinutes ?? args.estimatedMinutes;
        const targetDurationMin =
          rawDuration !== undefined && rawDuration !== null
            ? Math.max(1, Math.round(Number(rawDuration)))
            : null;
        const category = args.category ? String(args.category).trim() || 'General' : 'General';
        const paused = args.paused ? 1 : 0;

        const id = newId();
        const ts = nowIso();
        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;
        let created: ReturnType<typeof mapTask>;
        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare(
              `INSERT INTO tasks (
                id, title, description, priority, due_date, due_time, completed, completed_at,
                linked_module, linked_entity_id, recurrence, recurrence_config_json,
                repeat_end_type, repeat_end_date, repeat_end_count, paused, target_duration_min,
                category, revision, last_origin, last_operation_id, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, NULL)`
            )
            .run(
              id,
              title,
              String(args.description || ''),
              String(args.priority || 'medium'),
              effectiveDueDate,
              args.dueTime ? String(args.dueTime) : null,
              args.linkedModule ? String(args.linkedModule) : null,
              args.linkedEntityId ? String(args.linkedEntityId) : null,
              recurrence,
              recurrenceConfigJson,
              repeatEndType,
              repeatEndDate,
              repeatEndCount,
              paused,
              targetDurationMin,
              category,
              origin,
              operationId,
              ts,
              ts
            );
          created = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
          rt.logChange('Tasks', 'create', 'task', id, `MCP created task "${created.title}"`, null, created);
          saveIdempotentResponse(rt.db, idemKey, 'MCP:create_task', 201, created);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return { data: created, affectedIds: [id], auditSummary: `Created task "${created.title}"` };
      },
    },
    {
      name: 'update_task',
      title: 'Update Task',
      description: 'Update task or recurring task series fields, or reschedule a single occurrence. Automatically syncs linked relative reminders.',
      module: 'tasks',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(240).optional(),
        description: z.string().max(4000).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        category: z.string().max(80).optional(),
        dueDate: z.string().max(20).nullable().optional(),
        dueTime: z.string().max(10).nullable().optional(),
        recurrence: RECURRENCE_MODES.optional(),
        recurrenceConfig: RECURRENCE_CONFIG_SCHEMA,
        repeatEndType: REPEAT_END_TYPES.optional(),
        repeatEndDate: z.string().max(20).nullable().optional(),
        repeatEndCount: z.number().int().min(1).max(5000).nullable().optional(),
        paused: z.boolean().optional(),
        targetDurationMin: z.number().int().min(1).max(1440).nullable().optional(),
        scope: z.enum(['series', 'occurrence']).optional(),
        occurrenceKey: z.string().max(40).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        const currentRevision = Number(existing.revision ?? 1);
        const lastOrigin = (existing.last_origin ? String(existing.last_origin) : 'human_gui') as
          | 'human_gui'
          | 'violet_mcp'
          | 'other_mcp_client'
          | 'scheduled_system'
          | 'internal_system';
        if (args.expectedRevision !== undefined) {
          globalOperationCoordinator.assertRevision({
            module: 'tasks',
            entityType: 'task',
            entityId: id,
            expectedRevision: Number(args.expectedRevision),
            currentRevision,
            lastOrigin,
            origin: ctx.origin || 'violet_mcp',
            operationId: ctx.operationId || newId(),
          });
        }
        const ts = nowIso();
        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;

        if (args.scope === 'occurrence' && args.occurrenceKey) {
          const occKey = String(args.occurrenceKey);
          const nextDate = args.dueDate && isValidLocalDate(args.dueDate) ? String(args.dueDate) : occKey.split('T')[0];
          const nextTime = args.dueTime && isValidHHMM(args.dueTime) ? String(args.dueTime) : occKey.split('T')[1] || '09:00';
          upsertTaskOccurrenceState(rt.db, existing, occKey, {
            status: 'rescheduled',
            effectiveDate: nextDate,
            effectiveTime: nextTime,
            rescheduledAt: ts,
            nowIsoStr: ts,
          });
          rt.db
            .prepare('UPDATE tasks SET revision = COALESCE(revision, 1) + 1, last_origin = ?, last_operation_id = ?, updated_at = ? WHERE id = ?')
            .run(origin, operationId, ts, id);
          const updated = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
          rt.auth.bumpRevision();
          return { data: updated, affectedIds: [id], auditSummary: `Rescheduled task occurrence ${occKey}` };
        }

        const title = args.title !== undefined ? String(args.title).trim() : String(existing.title);
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Task title cannot be empty.');
        const dueDate =
          args.dueDate !== undefined ? (args.dueDate ? String(args.dueDate) : null) : (existing.due_date as string | null);
        if (dueDate && !isValidLocalDate(dueDate)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD dueDate required.');
        }
        const dueTime =
          args.dueTime !== undefined ? (args.dueTime ? String(args.dueTime) : null) : (existing.due_time as string | null);
        if (dueTime && !isValidHHMM(dueTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM dueTime required.');
        }
        const nextRecurrence =
          args.recurrence !== undefined ? String(args.recurrence) : String(existing.recurrence || 'once');
        const nextRecurrenceConfigJson =
          args.recurrenceConfig !== undefined
            ? normalizeRecurrenceConfigJson(nextRecurrence, args.recurrenceConfig as Record<string, unknown> | undefined)
            : (existing.recurrence_config_json as string | null);
        const nextRepeatEndType =
          args.repeatEndType !== undefined ? String(args.repeatEndType) : String(existing.repeat_end_type || 'never');
        const nextRepeatEndDate =
          args.repeatEndDate !== undefined
            ? args.repeatEndDate
              ? String(args.repeatEndDate)
              : null
            : (existing.repeat_end_date as string | null);
        const nextRepeatEndCount =
          args.repeatEndCount !== undefined
            ? args.repeatEndCount !== null
              ? Number(args.repeatEndCount)
              : null
            : (existing.repeat_end_count as number | null);
        const nextPaused = args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused ?? 0);
        const nextTargetDurationMin =
          args.targetDurationMin !== undefined
            ? args.targetDurationMin !== null
              ? Math.max(1, Math.round(Number(args.targetDurationMin)))
              : null
            : (existing.target_duration_min as number | null);
        const nextCategory =
          args.category !== undefined ? String(args.category).trim() || 'General' : String(existing.category || 'General');

        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare(
              `UPDATE tasks
               SET title = ?, description = ?, priority = ?, due_date = ?, due_time = ?,
                   recurrence = ?, recurrence_config_json = ?, repeat_end_type = ?,
                   repeat_end_date = ?, repeat_end_count = ?, paused = ?, target_duration_min = ?,
                   category = ?, revision = COALESCE(revision, 1) + 1, last_origin = ?, last_operation_id = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(
              title,
              args.description !== undefined ? String(args.description) : String(existing.description || ''),
              args.priority !== undefined ? String(args.priority) : String(existing.priority || 'medium'),
              dueDate,
              dueTime,
              nextRecurrence,
              nextRecurrenceConfigJson,
              nextRepeatEndType,
              nextRepeatEndDate,
              nextRepeatEndCount,
              nextPaused,
              nextTargetDurationMin,
              nextCategory,
              origin,
              operationId,
              ts,
              id
            );
          if (args.dueDate !== undefined || args.title !== undefined) {
            syncRelativeRemindersForSource(rt.db, 'task', id, dueDate, dueTime, title);
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
        rt.logChange('Tasks', 'update', 'task', id, `MCP updated task "${updated.title}"`, mapTask(existing), updated);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `Updated task "${updated.title}"` };
      },
    },
    {
      name: 'complete_task',
      title: 'Complete Task',
      description: 'Mark a task (or specific recurring occurrence) as completed.',
      module: 'tasks',
      action: 'complete',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
        completed: z.boolean().optional(),
        actualDurationMin: z.number().int().min(1).max(1440).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        if (args.expectedRevision !== undefined) {
          globalOperationCoordinator.assertRevision({
            module: 'tasks',
            entityType: 'task',
            entityId: id,
            expectedRevision: Number(args.expectedRevision),
            currentRevision: Number(existing.revision ?? 1),
            lastOrigin: (existing.last_origin ? String(existing.last_origin) : 'human_gui') as
              | 'human_gui'
              | 'violet_mcp'
              | 'other_mcp_client'
              | 'scheduled_system'
              | 'internal_system',
            origin: ctx.origin || 'violet_mcp',
            operationId: ctx.operationId || newId(),
          });
        }
        const completed = args.completed !== false;
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        if (!isRecurring && completed && Boolean(existing.completed)) {
          return { data: { task: mapTask(existing), alreadyCompleted: true }, affectedIds: [id] };
        }
        const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : fallbackKey;
        const ts = nowIso();
        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;
        rt.db.exec('BEGIN;');
        try {
          upsertTaskOccurrenceState(rt.db, existing, occKey, {
            status: completed ? 'completed' : 'scheduled',
            completedAt: completed ? ts : null,
            snoozedUntil: null,
            actualDurationMin: args.actualDurationMin !== undefined ? Number(args.actualDurationMin) : undefined,
            nowIsoStr: ts,
          });
          if (!isRecurring) {
            rt.db
              .prepare(
                'UPDATE tasks SET completed = ?, completed_at = ?, revision = COALESCE(revision, 1) + 1, last_origin = ?, last_operation_id = ?, updated_at = ? WHERE id = ?'
              )
              .run(completed ? 1 : 0, completed ? ts : null, origin, operationId, ts, id);
            syncRemindersOnTaskCompletionChange(rt.db, id, completed, Date.now());
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return {
          data: { task: updated, occurrenceKey: occKey, completed, alreadyCompleted: false },
          affectedIds: [id],
          auditSummary: `${completed ? 'Completed' : 'Reopened'} task "${updated.title}" (${occKey})`,
        };
      },
    },
    {
      name: 'reopen_task',
      title: 'Reopen Task',
      description: 'Reopen a completed task (or recurring occurrence) and re-enable eligible future reminders.',
      module: 'tasks',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : fallbackKey;
        const ts = nowIso();
        rt.db.exec('BEGIN;');
        try {
          upsertTaskOccurrenceState(rt.db, existing, occKey, {
            status: 'scheduled',
            completedAt: null,
            nowIsoStr: ts,
          });
          if (!isRecurring) {
            rt.db.prepare('UPDATE tasks SET completed = 0, completed_at = NULL, updated_at = ? WHERE id = ?').run(ts, id);
            syncRemindersOnTaskCompletionChange(rt.db, id, false, Date.now());
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: { task: updated, occurrenceKey: occKey }, affectedIds: [id], auditSummary: `Reopened task "${updated.title}"` };
      },
    },
    {
      name: 'delete_task',
      title: 'Delete Task (Approval Required)',
      description: 'Soft-delete a task series, future occurrences, or single occurrence. Always requires user confirmation inside Procurator UI.',
      module: 'tasks',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1).max(120),
        scope: z.enum(['series', 'future', 'occurrence']).optional(),
        occurrenceKey: z.string().max(40).optional(),
        fromDate: z.string().max(20).optional(),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const scope = args.scope ? String(args.scope) : 'series';
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_task',
          module: 'tasks',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
            const linkedReminders = rt.db
              .prepare("SELECT id, title FROM reminders WHERE source_type = 'task' AND source_id = ? AND deleted_at IS NULL")
              .all(id) as Array<{ id: string; title: string }>;
            return {
              summary:
                scope === 'occurrence'
                  ? `Cancel occurrence ${String(args.occurrenceKey || '')} of task "${String(row.title)}"`
                  : scope === 'future'
                  ? `End recurring task "${String(row.title)}" after ${String(args.fromDate || todayLocalDate())}`
                  : `Move task "${String(row.title)}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete task "${String(row.title)}" (${scope})`,
                module: 'tasks',
                operation: 'delete',
                affectedRecords: [{ entityType: 'task', id, label: String(row.title) }],
                before: mapTask(row),
                after: scope === 'series' ? { deleted: true, recoverableInBin: true } : { scope },
                affectedLinks: linkedReminders.map((r) => ({
                  relation: 'suppress_reminder',
                  entityType: 'reminder',
                  entityId: r.id,
                  label: r.title,
                })),
                sideEffects:
                  scope === 'series' && linkedReminders.length > 0
                    ? [`Suppresses ${linkedReminders.length} linked reminder(s)`]
                    : ['Soft-deletes or scopes task safely'],
              },
              expectedVersions: {
                taskId: id,
                taskSignature: `${String(row.title)}|${Number(row.completed)}|${String(row.due_date || '')}`,
              },
            };
          },
          execute: async () => {
            const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
            const ts = nowIso();
            if (scope === 'occurrence') {
              const occKey = String(
                args.occurrenceKey || `${existing.due_date || todayLocalDate()}T${existing.due_time || '09:00'}`
              );
              upsertTaskOccurrenceState(rt.db, existing, occKey, {
                status: 'cancelled',
                dismissedAt: ts,
                nowIsoStr: ts,
              });
              return {
                result: { deleted: true, id, scope: 'occurrence', occurrenceKey: occKey },
                affectedIds: [id],
                summary: `Cancelled task occurrence ${occKey}`,
              };
            }
            if (scope === 'future') {
              const fromDate = String(args.fromDate || todayLocalDate());
              rt.db
                .prepare(`UPDATE tasks SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
                .run(fromDate, ts, id);
              return {
                result: { deleted: false, updated: true, id, scope: 'future', fromDate },
                affectedIds: [id],
                summary: `Ended recurring task "${String(existing.title)}" on ${fromDate}`,
              };
            }
            rt.db.exec('BEGIN;');
            try {
              rt.db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
              suppressRemindersForDeletedSource(rt.db, 'task', id);
              rt.logChange('Tasks', 'delete', 'task', id, `MCP deleted task "${String(existing.title)}"`);
              rt.db.exec('COMMIT;');
            } catch (err) {
              rt.db.exec('ROLLBACK;');
              throw err;
            }
            return {
              result: { deleted: true, id, title: String(existing.title) },
              affectedIds: [id],
              summary: `Deleted task "${String(existing.title)}"`,
            };
          },
        });
      },
    },
    {
      name: 'restore_task',
      title: 'Restore Task',
      description: 'Restore a soft-deleted task from the Recycle Bin.',
      module: 'tasks',
      action: 'restore',
      inputShape: { id: z.string().min(1).max(120) },
      handler: async (args) => {
        const res = restoreBinItem(rt.db, { entityType: 'task', id: String(args.id) });
        if (!res.ok) throw new McpAuthError(res.status || 400, 'RESTORE_FAILED', res.message);
        rt.auth.bumpRevision();
        return { data: res, affectedIds: [String(args.id)], auditSummary: `Restored task "${res.restoredTitle}"` };
      },
    },

    // ================= PLANNER =================
    {
      name: 'list_schedule',
      title: 'List Schedule',
      description: 'List planner activities with optional date range, state, category, and pagination.',
      module: 'planner',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        dateFrom: z.string().max(20).optional(),
        dateTo: z.string().max(20).optional(),
        state: z.enum(['planned', 'in_progress', 'completed', 'skipped', 'postponed']).optional(),
        category: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.dateFrom) {
          clauses.push('date >= ?');
          params.push(String(args.dateFrom));
        }
        if (args.dateTo) {
          clauses.push('date <= ?');
          params.push(String(args.dateTo));
        }
        if (args.state) {
          clauses.push('state = ?');
          params.push(String(args.state));
        }
        if (args.category) {
          clauses.push('LOWER(category) = LOWER(?)');
          params.push(String(args.category));
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM planner_activities WHERE ${clauses.join(' AND ')} ORDER BY date ASC, start_time ASC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;
        return { data: { activities: rows.map(mapActivity), count: rows.length, limit, offset } };
      },
    },
    {
      name: 'get_daily_plan',
      title: 'Get Daily Plan',
      description: 'Fetch a unified daily schedule snapshot: planner activities, calendar events, reminders, due tasks, and timetable entries for a date.',
      module: 'planner',
      action: 'read',
      readOnlyHint: true,
      inputShape: { date: z.string().max(20).optional() },
      handler: async (args) => {
        const date = args.date ? String(args.date).trim() : todayLocalDate();
        if (!isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');
        const activities = (
          rt.db
            .prepare('SELECT * FROM planner_activities WHERE deleted_at IS NULL AND date = ? ORDER BY start_time ASC')
            .all(date) as Array<Record<string, unknown>>
        ).map(mapActivity);
        const events = (
          rt.db
            .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL AND date = ? ORDER BY start_time ASC')
            .all(date) as Array<Record<string, unknown>>
        ).map(mapEvent);
        const reminders = (
          rt.db
            .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL AND enabled = 1 AND date = ? ORDER BY time ASC')
            .all(date) as Array<Record<string, unknown>>
        ).map(mapReminderRow);
        const dueTasks = (
          rt.db
            .prepare('SELECT * FROM tasks WHERE deleted_at IS NULL AND completed = 0 AND due_date IS NOT NULL AND due_date <= ? ORDER BY due_date ASC')
            .all(date) as Array<Record<string, unknown>>
        ).map(mapTask);
        return { data: { date, activities, events, reminders, dueTasks } };
      },
    },
    {
      name: 'create_activity',
      title: 'Create Planner Activity',
      description: 'Schedule a planner activity with overlap warning check and optional linked task or reminder.',
      module: 'planner',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(240),
        description: z.string().max(4000).optional(),
        category: z.string().max(80).optional(),
        trackedWorkKind: z.enum(['study', 'problem_solving', 'revision', 'project', 'skill', 'reading', 'other']).optional(),
        activityCategoryId: z.string().max(120).optional(),
        activitySubcategoryId: z.string().max(120).optional(),
        date: z.string().max(20).nullable().optional(),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        plannedDurationMin: z.number().int().min(0).max(1440).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        linkedSubjectId: z.string().max(120).nullable().optional(),
        linkedTopicId: z.string().max(120).nullable().optional(),
        linkedProjectId: z.string().max(120).nullable().optional(),
        linkedTaskId: z.string().max(120).nullable().optional(),
        alsoAddReminder: z.boolean().optional(),
        reminderOffsetMinutes: z.number().int().min(-1440).max(1440).optional(),
        notes: z.string().max(4000).optional(),
        idempotencyKey: z.string().max(120).optional(),
      },
      handler: async (args) => {
        const idemKey = typeof args.idempotencyKey === 'string' ? args.idempotencyKey.trim() : '';
        const cached = getIdempotentResponse(rt.db, idemKey, 'MCP:create_activity');
        if (cached) return { data: cached.payload };

        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Activity title is required.');
        if (args.date && !isValidLocalDate(args.date)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');
        if (args.startTime && !isValidHHMM(args.startTime)) throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM startTime required.');
        if (args.endTime && !isValidHHMM(args.endTime)) throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM endTime required.');
        if (args.startTime && args.endTime && String(args.endTime) <= String(args.startTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'endTime must be after startTime.');
        }

        const conflicts =
          args.date && args.startTime && args.endTime
            ? (rt.db
                .prepare(
                  `SELECT id, title, start_time, end_time FROM planner_activities
                   WHERE deleted_at IS NULL AND date = ? AND start_time IS NOT NULL AND end_time IS NOT NULL
                   AND NOT (end_time <= ? OR start_time >= ?)`
                )
                .all(String(args.date), String(args.startTime), String(args.endTime)) as Array<Record<string, unknown>>)
            : [];

        const id = newId();
        const ts = nowIso();
        let created: ReturnType<typeof mapActivity>;
        rt.db.exec('BEGIN;');
        try {
          const catRec = resolveActiveCategory(rt.db, 'learning', {
            categoryName: args.category ? String(args.category) : null,
          });
          const actResolved = resolveActivityCategorySelection(rt.db, {
            activityCategoryId: args.activityCategoryId ? String(args.activityCategoryId) : null,
            activitySubcategoryId: args.activitySubcategoryId ? String(args.activitySubcategoryId) : null,
            trackedWorkKind: args.trackedWorkKind ? String(args.trackedWorkKind) : null,
            categoryName: args.category ? String(args.category) : null,
          });
          rt.db
            .prepare(
              `INSERT INTO planner_activities (
                id, title, description, category, category_id, tracked_work_kind, activity_category_id, activity_subcategory_id,
                date, start_time, end_time, planned_duration_min, actual_duration_sec, deadline, priority, state,
                linked_subject_id, linked_topic_id, linked_project_id, linked_task_id,
                template_id, template_entry_id, occurrence_key, notes, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, 'planned', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, NULL)`
            )
            .run(
              id,
              title,
              String(args.description || ''),
              catRec ? catRec.name : String(args.category || 'Personal'),
              catRec ? catRec.id : null,
              String(args.trackedWorkKind || actResolved.legacyKind || 'other'),
              actResolved.categoryId,
              actResolved.subcategoryId,
              args.date ? String(args.date) : null,
              args.startTime ? String(args.startTime) : null,
              args.endTime ? String(args.endTime) : null,
              args.plannedDurationMin !== undefined ? Number(args.plannedDurationMin) : 30,
              String(args.priority || 'medium'),
              args.linkedSubjectId ? String(args.linkedSubjectId) : null,
              args.linkedTopicId ? String(args.linkedTopicId) : null,
              args.linkedProjectId ? String(args.linkedProjectId) : null,
              args.linkedTaskId ? String(args.linkedTaskId) : null,
              String(args.notes || ''),
              ts,
              ts
            );
          if (args.alsoAddReminder && args.date && args.startTime) {
            const offset = Number(args.reminderOffsetMinutes ?? -15);
            const shifted = shiftDateTimeMinutes(String(args.date), String(args.startTime), offset);
            rt.db
              .prepare(
                `INSERT INTO reminders (
                  id, title, date, time, recurrence, active_start_hour, active_end_hour, interval_hours, enabled,
                  source_type, source_id, source_occurrence_id, timing_mode, offset_minutes, cancel_on_complete,
                  missed_policy, suppressed_reason, created_at, deleted_at
                ) VALUES (?, ?, ?, ?, 'once', 8, 22, 1, 1, 'activity', ?, NULL, 'relative', ?, 1, 'mark_missed', NULL, ?, NULL)`
              )
              .run(newId(), title, shifted.date, shifted.time, id, offset, ts);
          }
          created = mapActivity(rt.db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(id) as Record<string, unknown>);
          const payload = { activity: created, overlapWarnings: conflicts };
          rt.logChange('Planner', 'create', 'activity', id, `MCP created activity "${created.title}"`, null, created);
          saveIdempotentResponse(rt.db, idemKey, 'MCP:create_activity', 201, payload);
          rt.db.exec('COMMIT;');
          rt.auth.bumpRevision();
          return { data: payload, affectedIds: [id], auditSummary: `Scheduled activity "${created.title}"` };
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
      },
    },
    {
      name: 'reschedule_activity',
      title: 'Reschedule Activity (Approval Required)',
      description: 'Reschedule a planner activity to a new date/time with overlap check and preview. Requires user approval in Procurator UI.',
      module: 'planner',
      action: 'update',
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1).max(120),
        date: z.string().max(20).nullable().optional(),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        title: z.string().min(1).max(240).optional(),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        if (args.date && !isValidLocalDate(args.date)) throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date required.');
        if (args.startTime && !isValidHHMM(args.startTime)) throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM startTime required.');
        if (args.endTime && !isValidHHMM(args.endTime)) throw new McpAuthError(400, 'VALIDATION', 'Valid HH:MM endTime required.');
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'reschedule_activity',
          module: 'planner',
          operation: 'reschedule',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Planner activity not found.');
            const nextDate = args.date !== undefined ? (args.date ? String(args.date) : null) : (row.date as string | null);
            const nextStart = args.startTime !== undefined ? (args.startTime ? String(args.startTime) : null) : (row.start_time as string | null);
            const nextEnd = args.endTime !== undefined ? (args.endTime ? String(args.endTime) : null) : (row.end_time as string | null);
            if (nextStart && nextEnd && nextEnd <= nextStart) {
              throw new McpAuthError(400, 'VALIDATION', 'endTime must be after startTime.');
            }
            const relReminders = rt.db
              .prepare("SELECT id, title FROM reminders WHERE source_type = 'activity' AND source_id = ? AND timing_mode = 'relative' AND deleted_at IS NULL")
              .all(id) as Array<{ id: string; title: string }>;
            return {
              summary: `Reschedule "${String(row.title)}" to ${nextDate || 'Unscheduled'} ${nextStart || ''}`.trim(),
              preview: {
                actionSummary: `Reschedule "${String(row.title)}"`,
                module: 'planner',
                operation: 'reschedule',
                affectedRecords: [{ entityType: 'activity', id, label: String(row.title) }],
                before: { date: row.date, startTime: row.start_time, endTime: row.end_time },
                after: { date: nextDate, startTime: nextStart, endTime: nextEnd },
                affectedLinks: relReminders.map((r) => ({
                  relation: 'recalculate_relative_reminder',
                  entityType: 'reminder',
                  entityId: r.id,
                  label: r.title,
                })),
                sideEffects: [
                  'Recalculates future relative reminders for this activity',
                  'Historical Study Log sessions remain unchanged',
                ],
              },
              expectedVersions: { activityId: id, updatedAt: String(row.updated_at || '') },
            };
          },
          execute: async () => {
            const row = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Activity not found.');
            const nextDate = args.date !== undefined ? (args.date ? String(args.date) : null) : (row.date as string | null);
            const nextStart = args.startTime !== undefined ? (args.startTime ? String(args.startTime) : null) : (row.start_time as string | null);
            const nextEnd = args.endTime !== undefined ? (args.endTime ? String(args.endTime) : null) : (row.end_time as string | null);
            const nextTitle = args.title !== undefined ? String(args.title).trim() : String(row.title);
            let remindersUpdated = 0;
            rt.db.exec('BEGIN;');
            try {
              rt.db
                .prepare('UPDATE planner_activities SET title = ?, date = ?, start_time = ?, end_time = ?, updated_at = ? WHERE id = ?')
                .run(nextTitle, nextDate, nextStart, nextEnd, nowIso(), id);
              remindersUpdated = syncRelativeRemindersForSource(rt.db, 'activity', id, nextDate, nextStart, nextTitle);
              rt.db.exec('COMMIT;');
            } catch (err) {
              rt.db.exec('ROLLBACK;');
              throw err;
            }
            const updated = mapActivity(rt.db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(id) as Record<string, unknown>);
            return {
              result: { activity: updated, remindersUpdated },
              affectedIds: [id],
              summary: `Rescheduled "${updated.title}"`,
            };
          },
        });
      },
    },
    {
      name: 'update_activity',
      title: 'Update Planner Activity',
      description: 'Update non-schedule fields of a planner activity (title, description, priority, state, notes, links). Use reschedule_activity to change date/time.',
      module: 'planner',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(240).optional(),
        description: z.string().max(4000).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        state: z.enum(['planned', 'in_progress', 'completed', 'skipped', 'postponed']).optional(),
        notes: z.string().max(4000).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Activity not found.');
        rt.db
          .prepare('UPDATE planner_activities SET title = ?, description = ?, priority = ?, state = ?, notes = ?, updated_at = ? WHERE id = ?')
          .run(
            args.title !== undefined ? String(args.title).trim() : String(existing.title),
            args.description !== undefined ? String(args.description) : String(existing.description || ''),
            args.priority !== undefined ? String(args.priority) : String(existing.priority || 'medium'),
            args.state !== undefined ? String(args.state) : String(existing.state || 'planned'),
            args.notes !== undefined ? String(args.notes) : String(existing.notes || ''),
            nowIso(),
            id
          );
        const updated = mapActivity(rt.db.prepare('SELECT * FROM planner_activities WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `Updated activity "${updated.title}"` };
      },
    },
    {
      name: 'cancel_activity',
      title: 'Cancel Activity (Approval Required)',
      description: 'Cancel/skip or move a planner activity to Recycle Bin. Requires user approval in Procurator UI.',
      module: 'planner',
      action: 'update',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1).max(120),
        moveToBin: z.boolean().optional(),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const moveToBin = Boolean(args.moveToBin);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'cancel_activity',
          module: 'planner',
          operation: moveToBin ? 'delete' : 'update',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Activity not found.');
            return {
              summary: `${moveToBin ? 'Move to Recycle Bin' : 'Cancel (skip)'} activity "${String(row.title)}"`,
              preview: {
                actionSummary: `Cancel activity "${String(row.title)}"`,
                module: 'planner',
                operation: moveToBin ? 'delete' : 'update',
                affectedRecords: [{ entityType: 'activity', id, label: String(row.title) }],
                before: { state: row.state, date: row.date, startTime: row.start_time },
                after: { state: moveToBin ? 'deleted' : 'skipped', moveToBin },
                affectedLinks: [],
                sideEffects: ['Suppresses linked reminders for this activity'],
              },
              expectedVersions: { activityId: id, updatedAt: String(row.updated_at || '') },
            };
          },
          execute: async () => {
            const existing = rt.db.prepare('SELECT * FROM planner_activities WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Activity not found.');
            const ts = nowIso();
            rt.db.exec('BEGIN;');
            try {
              if (moveToBin) {
                rt.db.prepare('UPDATE planner_activities SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
              } else {
                rt.db.prepare("UPDATE planner_activities SET state = 'skipped', updated_at = ? WHERE id = ?").run(ts, id);
              }
              suppressRemindersForDeletedSource(rt.db, 'activity', id);
              rt.db.exec('COMMIT;');
            } catch (err) {
              rt.db.exec('ROLLBACK;');
              throw err;
            }
            return {
              result: { cancelled: true, id, movedToBin: moveToBin },
              affectedIds: [id],
              summary: `Cancelled activity "${String(existing.title)}"`,
            };
          },
        });
      },
    },
    {
      name: 'list_timetable',
      title: 'List Timetable Templates',
      description: 'List recurring weekly timetable templates and their entries.',
      module: 'planner',
      action: 'read',
      readOnlyHint: true,
      inputShape: {},
      handler: async () => {
        const rows = rt.db.prepare('SELECT * FROM timetable_templates ORDER BY created_at DESC').all() as Array<
          Record<string, unknown>
        >;
        return {
          data: {
            timetables: rows.map((r) => ({
              id: String(r.id),
              title: String(r.title),
              active: Boolean(r.active),
              effectiveFrom: r.effective_from ? String(r.effective_from) : null,
              effectiveTo: r.effective_to ? String(r.effective_to) : null,
              entries: parseJsonSafe(String(r.entries_json), []),
              exceptions: parseJsonSafe(String(r.exceptions_json), []),
            })),
          },
        };
      },
    },

    // ================= EVENTS =================
    {
      name: 'list_events',
      title: 'List Calendar Events',
      description: 'List calendar events filtered by optional dateFrom/dateTo.',
      module: 'events',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        dateFrom: z.string().max(20).optional(),
        dateTo: z.string().max(20).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.dateFrom) {
          clauses.push('date >= ?');
          params.push(String(args.dateFrom));
        }
        if (args.dateTo) {
          clauses.push('date <= ?');
          params.push(String(args.dateTo));
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM calendar_events WHERE ${clauses.join(' AND ')} ORDER BY date ASC, start_time ASC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;
        return { data: { events: rows.map(mapEvent), count: rows.length, limit, offset } };
      },
    },
    {
      name: 'create_event',
      title: 'Create Calendar Event',
      description: 'Create a calendar event with optional linked relative reminder.',
      module: 'events',
      action: 'create',
      inputShape: {
        name: z.string().min(1).max(200),
        date: z.string().min(8).max(20),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        allDay: z.boolean().optional(),
        description: z.string().max(2000).optional(),
        link: z.string().max(500).optional(),
        alsoAddReminder: z.boolean().optional(),
        reminderOffsetMinutes: z.number().int().min(-1440).max(1440).optional(),
        idempotencyKey: z.string().max(120).optional(),
      },
      handler: async (args) => {
        const idemKey = typeof args.idempotencyKey === 'string' ? args.idempotencyKey.trim() : '';
        const cached = getIdempotentResponse(rt.db, idemKey, 'MCP:create_event');
        if (cached) return { data: cached.payload };

        const name = String(args.name || '').trim();
        const date = String(args.date || '').trim();
        if (!name || !isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Event name and YYYY-MM-DD date required.');
        const allDay = Boolean(args.allDay);
        const startTime = allDay ? null : args.startTime ? String(args.startTime).trim() : null;
        const endTime = allDay ? null : args.endTime ? String(args.endTime).trim() : null;
        if (startTime && !isValidHHMM(startTime)) throw new McpAuthError(400, 'VALIDATION', 'Invalid startTime.');
        if (endTime && !isValidHHMM(endTime)) throw new McpAuthError(400, 'VALIDATION', 'Invalid endTime.');
        if (args.link && !isSafeHttpUrl(String(args.link))) throw new McpAuthError(400, 'VALIDATION', 'Link must be http/https.');

        const id = newId();
        const ts = nowIso();
        let createdReminderId: string | null = null;
        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare(
              `INSERT INTO calendar_events (id, name, date, start_time, end_time, all_day, description, link, created_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
            )
            .run(id, name, date, startTime, endTime, allDay ? 1 : 0, String(args.description || ''), String(args.link || ''), ts);
          if (args.alsoAddReminder) {
            createdReminderId = newId();
            const offset = Number(args.reminderOffsetMinutes ?? -15);
            const shifted = shiftDateTimeMinutes(date, startTime || '09:00', offset);
            rt.db
              .prepare(
                `INSERT INTO reminders (
                  id, title, date, time, recurrence, active_start_hour, active_end_hour, interval_hours, enabled,
                  source_type, source_id, source_occurrence_id, timing_mode, offset_minutes, cancel_on_complete,
                  missed_policy, suppressed_reason, created_at, deleted_at
                ) VALUES (?, ?, ?, ?, 'once', 8, 22, 1, 1, 'event', ?, NULL, 'relative', ?, 1, 'mark_missed', NULL, ?, NULL)`
              )
              .run(createdReminderId, name, shifted.date, shifted.time, id, offset, ts);
          }
          const created = { ...mapEvent(rt.db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<string, unknown>), createdReminderId };
          saveIdempotentResponse(rt.db, idemKey, 'MCP:create_event', 201, created);
          rt.db.exec('COMMIT;');
          rt.auth.bumpRevision();
          return { data: created, affectedIds: [id], auditSummary: `Created event "${name}"` };
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
      },
    },
    {
      name: 'update_event',
      title: 'Update Calendar Event',
      description: 'Update an event; automatically recalculates linked future relative reminders (fixed reminders remain untouched).',
      module: 'events',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        name: z.string().min(1).max(200).optional(),
        date: z.string().max(20).optional(),
        startTime: z.string().max(10).nullable().optional(),
        endTime: z.string().max(10).nullable().optional(),
        allDay: z.boolean().optional(),
        description: z.string().max(2000).optional(),
        link: z.string().max(500).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Event not found.');
        const name = args.name !== undefined ? String(args.name).trim() : String(existing.name);
        const date = args.date !== undefined ? String(args.date).trim() : String(existing.date);
        if (!name || !isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Valid name and YYYY-MM-DD date required.');
        const allDay = args.allDay !== undefined ? Boolean(args.allDay) : Boolean(existing.all_day);
        const startTime = allDay ? null : args.startTime !== undefined ? (args.startTime ? String(args.startTime) : null) : (existing.start_time as string | null);
        const endTime = allDay ? null : args.endTime !== undefined ? (args.endTime ? String(args.endTime) : null) : (existing.end_time as string | null);
        if (startTime && !isValidHHMM(startTime)) throw new McpAuthError(400, 'VALIDATION', 'Invalid startTime.');
        if (endTime && !isValidHHMM(endTime)) throw new McpAuthError(400, 'VALIDATION', 'Invalid endTime.');
        if (args.link && !isSafeHttpUrl(String(args.link))) throw new McpAuthError(400, 'VALIDATION', 'Link must be http/https.');

        let remindersUpdated = 0;
        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare('UPDATE calendar_events SET name = ?, date = ?, start_time = ?, end_time = ?, all_day = ?, description = ?, link = ? WHERE id = ?')
            .run(
              name,
              date,
              startTime,
              endTime,
              allDay ? 1 : 0,
              args.description !== undefined ? String(args.description) : String(existing.description || ''),
              args.link !== undefined ? String(args.link) : String(existing.link || ''),
              id
            );
          remindersUpdated = syncRelativeRemindersForSource(rt.db, 'event', id, date, allDay ? '09:00' : startTime || '09:00', name);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapEvent(rt.db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: { ...updated, remindersUpdated }, affectedIds: [id], auditSummary: `Updated event "${name}"` };
      },
    },
    {
      name: 'delete_event',
      title: 'Delete Event (Approval Required)',
      description: 'Move a calendar event to Recycle Bin and suppress its linked reminders. Requires UI approval.',
      module: 'events',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1).max(120),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_event',
          module: 'events',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Event not found.');
            return {
              summary: `Move event "${String(row.name)}" to Recycle Bin`,
              preview: {
                actionSummary: `Move event "${String(row.name)}" to Recycle Bin`,
                module: 'events',
                operation: 'delete',
                affectedRecords: [{ entityType: 'event', id, label: String(row.name) }],
                before: mapEvent(row),
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Suppresses linked reminders'],
              },
              expectedVersions: { eventId: id },
            };
          },
          execute: async () => {
            const row = rt.db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Event not found.');
            rt.db.exec('BEGIN;');
            try {
              rt.db.prepare('UPDATE calendar_events SET deleted_at = ? WHERE id = ?').run(nowIso(), id);
              suppressRemindersForDeletedSource(rt.db, 'event', id);
              rt.db.exec('COMMIT;');
            } catch (err) {
              rt.db.exec('ROLLBACK;');
              throw err;
            }
            return { result: { deleted: true, id }, affectedIds: [id], summary: `Deleted event "${String(row.name)}"` };
          },
        });
      },
    },

    // ================= REMINDERS & SERIES =================
    {
      name: 'list_reminders',
      title: 'List Reminders',
      description: 'List active reminder series with optional sourceType, date, enabled filter, and pagination.',
      module: 'reminders',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        enabledOnly: z.boolean().optional(),
        sourceType: z.string().max(40).optional(),
        date: z.string().max(20).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.enabledOnly) clauses.push('enabled = 1');
        if (args.sourceType) {
          clauses.push('source_type = ?');
          params.push(String(args.sourceType));
        }
        if (args.date) {
          clauses.push('date = ?');
          params.push(String(args.date));
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM reminders WHERE ${clauses.join(' AND ')} ORDER BY date ASC, time ASC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;
        return { data: { reminders: rows.map(mapReminderRow), count: rows.length } };
      },
    },
    {
      name: 'list_reminder_series',
      title: 'List Consolidated Reminder Series',
      description:
        'List unified single-bar reminder series. Ordinary reminders are notification-only (bell icon, delivery/snooze/missed stats, zero overdue/task completion metrics); task-linked reminders include task completion and overdue tracking.',
      module: 'reminders',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        view: z
          .enum([
            'today',
            'upcoming',
            'overdue',
            'overdue_tasks',
            'recurring',
            'snoozed',
            'completed',
            'completed_tasks',
            'paused',
            'missed',
            'history',
            'all',
          ])
          .optional(),
        category: z.string().max(80).optional(),
        priority: REMINDER_PRIORITIES.optional(),
        search: z.string().max(200).optional(),
        sortBy: z.enum(['time_asc', 'time_desc', 'priority', 'title']).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const res = getReminderSeriesSummaries(rt.db, {
          view: (args.view as any) || 'all',
          category: args.category ? String(args.category) : undefined,
          priority: args.priority ? String(args.priority) : undefined,
          search: args.search ? String(args.search) : undefined,
          sortBy: (args.sortBy as any) || 'time_asc',
          limit: args.limit !== undefined ? Number(args.limit) : undefined,
          offset: args.offset !== undefined ? Number(args.offset) : 0,
        });
        return { data: res };
      },
    },
    {
      name: 'get_reminder_series',
      title: 'Get Reminder Series',
      description: 'Fetch a single consolidated reminder series summary by ID along with optional occurrences or notification history.',
      module: 'reminders',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        id: z.string().min(1).max(120),
        includeOccurrences: z.boolean().optional(),
        occurrenceFilter: z
          .enum(['today', 'upcoming', 'overdue', 'completed', 'delivered', 'missed', 'delivery_failed', 'snoozed', 'dismissed', 'skipped', 'history', 'all'])
          .optional(),
        occurrenceLimit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const all = getReminderSeriesSummaries(rt.db, { view: 'all' });
        const found = all.series.find((s) => s.id === id);
        if (!found) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder series not found.');
        const occPage = args.includeOccurrences
          ? getReminderOccurrencesForSeriesPage(rt.db, id, {
              filter: (args.occurrenceFilter as any) || 'today',
              limit: args.occurrenceLimit ? Number(args.occurrenceLimit) : 25,
              offset: 0,
            })
          : undefined;
        return { data: { series: found, occurrences: occPage } };
      },
    },
    {
      name: 'list_reminder_occurrences',
      title: 'Expand Reminder Occurrences (Series or Range)',
      description:
        'Fetch paginated occurrences for a specific reminderId with status filtering, OR expand active reminders between fromDate and toDate.',
      module: 'reminders',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        reminderId: z.string().min(1).max(120).optional(),
        filter: z
          .enum(['today', 'upcoming', 'overdue', 'completed', 'delivered', 'missed', 'delivery_failed', 'snoozed', 'dismissed', 'skipped', 'history', 'all'])
          .optional(),
        date: z.string().max(20).optional(),
        fromDate: z.string().max(20).optional(),
        toDate: z.string().max(20).optional(),
        category: z.string().max(80).optional(),
        enabledOnly: z.boolean().optional(),
        limit: z.number().int().min(1).max(300).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        if (args.reminderId && !args.fromDate && !args.toDate) {
          const page = getReminderOccurrencesForSeriesPage(rt.db, String(args.reminderId), {
            filter: (args.filter as any) || 'today',
            date: args.date ? String(args.date) : undefined,
            limit: clampLimit(args.limit, 25, 100),
            offset: clampOffset(args.offset),
          });
          return {
            data: {
              reminderId: String(args.reminderId),
              filter: args.filter || 'today',
              items: page.items,
              occurrences: page.items,
              total: page.total,
              hasMore: page.hasMore,
              count: page.items.length,
            },
          };
        }

        const fromDate = args.fromDate && isValidLocalDate(String(args.fromDate)) ? String(args.fromDate) : todayLocalDate();
        const toDate = args.toDate && isValidLocalDate(String(args.toDate)) ? String(args.toDate) : addDaysLocal(fromDate, 7);
        if (toDate < fromDate) {
          throw new McpAuthError(400, 'VALIDATION', 'toDate must be on or after fromDate.');
        }

        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.reminderId) {
          clauses.push('id = ?');
          params.push(String(args.reminderId));
        }
        if (args.enabledOnly !== false) clauses.push('enabled = 1');
        const rows = rt.db
          .prepare(`SELECT * FROM reminders WHERE ${clauses.join(' AND ')} ORDER BY date ASC, time ASC`)
          .all(...params) as Array<Record<string, unknown>>;

        const deliveries = rt.db
          .prepare('SELECT reminder_id, occurrence_key, status, delivered_at FROM reminder_deliveries')
          .all() as Array<{
          reminder_id: string;
          occurrence_key: string;
          status: string;
          delivered_at: string | null;
        }>;
        const occurrencesState = rt.db
          .prepare('SELECT * FROM reminder_occurrences')
          .all() as Array<Record<string, unknown>>;
        const stateMap = new Map<string, Record<string, unknown>>();
        for (const d of deliveries) {
          stateMap.set(`${d.reminder_id}::${d.occurrence_key}`, d as Record<string, unknown>);
        }
        for (const occ of occurrencesState) {
          stateMap.set(`${String(occ.reminder_id)}::${String(occ.occurrence_key)}`, occ);
        }

        const liveTaskIds = new Set(
          (rt.db.prepare('SELECT id FROM tasks WHERE deleted_at IS NULL').all() as Array<{ id: string }>).map((t) => String(t.id))
        );
        const nowMs = Date.now();
        const catFilter = args.category ? String(args.category).trim().toLowerCase() : '';
        const expanded: Array<{
          reminderId: string;
          occurrenceKey: string;
          title: string;
          category: string;
          priority: string;
          date: string;
          time: string;
          effectiveDate: string;
          effectiveTime: string;
          scheduledAt: string;
          recurrenceSummary: string;
          status: string;
          snoozedUntil: string | null;
          isOverdue: boolean;
          linkedTaskId: string | null;
          isTaskLinked: boolean;
          sourceType: string | null;
          sourceId: string | null;
        }> = [];

        for (const r of rows) {
          const mapped = mapReminderRow(r);
          if (catFilter && String(mapped.category || 'Personal').toLowerCase() !== catFilter) continue;
          const liveLinkedTaskId = mapped.linkedTaskId && liveTaskIds.has(mapped.linkedTaskId) ? mapped.linkedTaskId : null;
          const isTaskLinked = Boolean(liveLinkedTaskId);
          const slots = generateReminderOccurrenceSlots(mapped, fromDate, toDate, 100);
          const summary = describeRecurrence(mapped);
          for (const slot of slots) {
            const rec = stateMap.get(`${mapped.id}::${slot.occurrenceKey}`);
            const effectiveDate = rec?.effective_date ? String(rec.effective_date) : slot.date;
            const effectiveTime = rec?.effective_time ? String(rec.effective_time) : slot.time;
            const status = rec?.status ? String(rec.status) : 'scheduled';
            const snoozedUntil = rec?.snoozed_until
              ? String(rec.snoozed_until)
              : mapped.recurrence === 'once' && mapped.snoozedUntil
              ? mapped.snoozedUntil
              : null;
            const isClosed = status === 'completed' || status === 'dismissed' || status === 'skipped' || status === 'cancelled';
            // Ordinary reminders are notification-only and NEVER generate overdue task counts.
            const isOverdue = isTaskLinked && !isClosed && status !== 'snoozed' && localDateTimeToMs(effectiveDate, effectiveTime) < nowMs;
            expanded.push({
              reminderId: mapped.id,
              occurrenceKey: slot.occurrenceKey,
              title: mapped.title,
              category: String(mapped.category || 'Personal'),
              priority: String(mapped.priority || 'normal'),
              date: slot.date,
              time: slot.time,
              effectiveDate,
              effectiveTime,
              scheduledAt: slot.scheduledAt,
              recurrenceSummary: summary,
              status,
              snoozedUntil,
              isOverdue,
              linkedTaskId: liveLinkedTaskId,
              isTaskLinked,
              sourceType: mapped.sourceType ?? null,
              sourceId: mapped.sourceId ?? null,
            });
          }
        }

        expanded.sort((a, b) => `${a.effectiveDate}T${a.effectiveTime}`.localeCompare(`${b.effectiveDate}T${b.effectiveTime}`));
        const maxOut = clampLimit(args.limit, 120, 300);
        const offset = clampOffset(args.offset);
        const sliced = expanded.slice(offset, offset + maxOut);
        return {
          data: { fromDate, toDate, occurrences: sliced, items: sliced, count: sliced.length, totalExpanded: expanded.length },
          auditSummary: `Expanded ${sliced.length} reminder occurrences (${fromDate} to ${toDate})`,
        };
      },
    },
    {
      name: 'create_reminder',
      title: 'Create Reminder',
      description:
        'Create a notification-only one-time or recurring reminder across all 13 recurrence modes. Does NOT create a task unless addToTasks=true or existingTaskId is explicitly provided.',
      module: 'reminders',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(200),
        description: z.string().max(2000).optional(),
        category: z.string().max(80).optional(),
        color: z.string().max(30).optional(),
        priority: REMINDER_PRIORITIES.optional(),
        date: z.string().max(20).optional(),
        time: z.string().max(10).optional(),
        recurrence: RECURRENCE_MODES.optional(),
        recurrenceConfig: RECURRENCE_CONFIG_SCHEMA,
        repeatEndType: REPEAT_END_TYPES.optional(),
        repeatEndDate: z.string().max(20).nullable().optional(),
        repeatEndCount: z.number().int().min(1).max(5000).nullable().optional(),
        activeStartHour: z.number().int().min(0).max(23).optional(),
        activeEndHour: z.number().int().min(1).max(24).optional(),
        intervalHours: z.number().int().min(1).max(24).optional(),
        paused: z.boolean().optional(),
        enabled: z.boolean().optional(),
        timingMode: z.enum(['fixed', 'relative']).optional(),
        offsetMinutes: z.number().int().min(-10080).max(10080).optional(),
        sourceType: z.string().max(40).optional(),
        sourceId: z.string().max(120).optional(),
        missedPolicy: z.enum(['skip', 'deliver_most_recent', 'summarize', 'mark_missed', 'deliver_once', 'deliver_all']).optional(),
        addToTasks: z.boolean().optional(),
        existingTaskId: z.string().max(120).optional(),
      },
      handler: async (args) => {
        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Reminder title is required.');
        if (args.sourceId && isVaultEntityId(rt.db, String(args.sourceId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be linked to reminders.');
        }
        if (args.existingTaskId && isVaultEntityId(rt.db, String(args.existingTaskId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be linked to reminders.');
        }
        const remDate = String(args.date || todayLocalDate()).trim();
        const remTime = String(args.time || '09:00').trim();
        if (!isValidLocalDate(remDate) || !isValidHHMM(remTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date and HH:MM time required.');
        }
        const id = newId();
        const ts = nowIso();
        const recurrence = String(args.recurrence || 'once');
        const recurrenceConfigJson =
          normalizeRecurrenceConfigJson(recurrence, args.recurrenceConfig as Record<string, unknown> | undefined) || '{}';
        const timingMode = args.timingMode === 'relative' ? 'relative' : 'fixed';
        const sourceType = args.sourceType && REMINDER_SOURCE_TYPES.has(String(args.sourceType)) ? String(args.sourceType) : null;
        const intervalHours = Math.max(1, Math.floor(Number(args.intervalHours ?? 1)));
        const activeStartHour = Math.max(0, Math.min(23, Number(args.activeStartHour ?? 8)));
        const activeEndHour = Math.max(activeStartHour + 1, Math.min(24, Number(args.activeEndHour ?? 22)));
        const missedPolicy = normalizeMissedPolicy(args.missedPolicy);
        const explicitTaskId = args.existingTaskId
          ? String(args.existingTaskId).trim()
          : sourceType === 'task' && args.sourceId
          ? String(args.sourceId).trim()
          : null;
        const shouldLinkTask = Boolean(args.addToTasks) || Boolean(explicitTaskId);

        let linkedTask: Record<string, unknown> | null = null;
        rt.db
          .prepare(
            `INSERT INTO reminders (
              id, title, description, category, color, priority, date, time, recurrence,
              recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
              notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
              snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
              cancel_on_complete, missed_policy, suppressed_reason, linked_task_id, created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL, ?, ?, 1, ?, NULL, NULL, ?, ?, NULL)`
          )
          .run(
            id,
            title,
            String(args.description || ''),
            String(args.category || 'Personal').trim() || 'Personal',
            String(args.color || '#3B82F6'),
            String(args.priority || 'normal'),
            remDate,
            remTime,
            recurrence,
            recurrenceConfigJson,
            String(args.repeatEndType || 'never'),
            args.repeatEndDate ? String(args.repeatEndDate) : null,
            args.repeatEndCount !== undefined && args.repeatEndCount !== null ? Number(args.repeatEndCount) : null,
            args.paused ? 1 : 0,
            activeStartHour,
            activeEndHour,
            intervalHours,
            args.enabled === false ? 0 : 1,
            sourceType,
            args.sourceId ? String(args.sourceId) : null,
            timingMode,
            timingMode === 'relative' ? Number(args.offsetMinutes ?? -15) : null,
            missedPolicy,
            ts,
            ts
          );
        if (shouldLinkTask) {
          try {
            const linked = linkReminderToTask(rt.db, id, {
              taskId: explicitTaskId || undefined,
              createTask: !explicitTaskId,
            });
            linkedTask = linked.task as unknown as Record<string, unknown>;
          } catch (err) {
            rt.db.prepare('DELETE FROM reminders WHERE id = ?').run(id);
            const msg = err instanceof Error ? err.message : 'Failed to link reminder to task.';
            if (msg === 'TASK_NOT_FOUND' || msg.includes('not found')) {
              throw new McpAuthError(404, 'NOT_FOUND', msg);
            }
            throw err;
          }
        }
        const created = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return {
          data: linkedTask ? { ...created, linkedTask } : created,
          affectedIds: linkedTask && linkedTask.id ? [id, String(linkedTask.id)] : [id],
          auditSummary: `Created ${created.isTaskLinked ? 'task-linked' : 'notification-only'} reminder "${title}"`,
        };
      },
    },
    {
      name: 'update_reminder',
      title: 'Update Reminder',
      description: 'Update reminder series fields, missed-notification policy, optional task association, split future occurrences, or reschedule a single occurrence.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).optional(),
        category: z.string().max(80).optional(),
        color: z.string().max(30).optional(),
        priority: REMINDER_PRIORITIES.optional(),
        date: z.string().max(20).optional(),
        time: z.string().max(10).optional(),
        recurrence: RECURRENCE_MODES.optional(),
        recurrenceConfig: RECURRENCE_CONFIG_SCHEMA,
        repeatEndType: REPEAT_END_TYPES.optional(),
        repeatEndDate: z.string().max(20).nullable().optional(),
        repeatEndCount: z.number().int().min(1).max(5000).nullable().optional(),
        missedPolicy: z.enum(['skip', 'deliver_most_recent', 'summarize', 'mark_missed', 'deliver_once', 'deliver_all']).optional(),
        addToTasks: z.boolean().optional(),
        existingTaskId: z.string().max(120).optional(),
        paused: z.boolean().optional(),
        enabled: z.boolean().optional(),
        scope: z.enum(['series', 'occurrence', 'future']).optional(),
        occurrenceKey: z.string().max(40).optional(),
        fromDate: z.string().max(20).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const nextDate = args.date !== undefined ? String(args.date).trim() : String(existing.date);
        const nextTime = args.time !== undefined ? String(args.time).trim() : String(existing.time);
        if (!isValidLocalDate(nextDate) || !isValidHHMM(nextTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date and HH:MM time required.');
        }
        const ts = nowIso();
        const scope = args.scope ? String(args.scope) : 'series';

        if (scope === 'occurrence' && args.occurrenceKey) {
          const occKey = String(args.occurrenceKey);
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'rescheduled',
            effectiveDate: nextDate,
            effectiveTime: nextTime,
            rescheduledAt: ts,
            nowIsoStr: ts,
          });
          const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
          rt.auth.bumpRevision();
          return { data: updated, affectedIds: [id], auditSummary: `Rescheduled reminder occurrence ${occKey}` };
        }

        const nextRecurrence = args.recurrence !== undefined ? String(args.recurrence) : String(existing.recurrence || 'once');
        const nextRecurrenceConfigJson =
          args.recurrenceConfig !== undefined
            ? normalizeRecurrenceConfigJson(nextRecurrence, args.recurrenceConfig as Record<string, unknown> | undefined) || '{}'
            : String(existing.recurrence_config_json || '{}');

        if (scope === 'future' && args.fromDate && isValidLocalDate(args.fromDate) && String(args.fromDate) > String(existing.date)) {
          const splitDate = String(args.fromDate);
          const dayBefore = addDaysLocal(splitDate, -1);
          const newRemId = newId();
          rt.db.exec('BEGIN;');
          try {
            rt.db
              .prepare(`UPDATE reminders SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
              .run(dayBefore, ts, id);
            rt.db
              .prepare(
                `INSERT INTO reminders (
                  id, title, description, category, color, priority, date, time, recurrence,
                  recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
                  notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
                  snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
                  cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
              )
              .run(
                newRemId,
                args.title !== undefined ? String(args.title).trim() : String(existing.title),
                args.description !== undefined ? String(args.description) : String(existing.description || ''),
                args.category !== undefined ? String(args.category).trim() : String(existing.category || 'Personal'),
                args.color !== undefined ? String(args.color) : String(existing.color || '#3B82F6'),
                args.priority !== undefined ? String(args.priority) : String(existing.priority || 'normal'),
                splitDate,
                nextTime,
                nextRecurrence,
                nextRecurrenceConfigJson,
                args.repeatEndType !== undefined ? String(args.repeatEndType) : String(existing.repeat_end_type || 'never'),
                args.repeatEndDate !== undefined
                  ? args.repeatEndDate
                    ? String(args.repeatEndDate)
                    : null
                  : (existing.repeat_end_date as string | null),
                args.repeatEndCount !== undefined
                  ? args.repeatEndCount !== null
                    ? Number(args.repeatEndCount)
                    : null
                  : (existing.repeat_end_count as number | null),
                String(existing.notification_config_json || '{}'),
                args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused ?? 0),
                Number(existing.active_start_hour ?? 8),
                Number(existing.active_end_hour ?? 22),
                Number(existing.interval_hours ?? 1),
                args.enabled !== undefined ? (args.enabled ? 1 : 0) : Number(existing.enabled ?? 1),
                existing.source_type ? String(existing.source_type) : null,
                existing.source_id ? String(existing.source_id) : null,
                existing.source_occurrence_id ? String(existing.source_occurrence_id) : null,
                String(existing.timing_mode || 'fixed'),
                existing.offset_minutes !== null && existing.offset_minutes !== undefined ? Number(existing.offset_minutes) : null,
                Number(existing.cancel_on_complete ?? 1),
                String(existing.missed_policy || 'mark_missed'),
                ts,
                ts
              );
            rt.db.exec('COMMIT;');
          } catch (err) {
            rt.db.exec('ROLLBACK;');
            throw err;
          }
          const splitCreated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(newRemId) as Record<string, unknown>);
          rt.auth.bumpRevision();
          return { data: splitCreated, affectedIds: [id, newRemId], auditSummary: `Updated future occurrences from ${splitDate}` };
        }

        if (args.existingTaskId && isVaultEntityId(rt.db, String(args.existingTaskId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be linked to reminders.');
        }
        const nextMissedPolicy =
          args.missedPolicy !== undefined ? normalizeMissedPolicy(args.missedPolicy) : normalizeMissedPolicy(existing.missed_policy);

        rt.db
          .prepare(
            `UPDATE reminders
             SET title = ?, description = ?, category = ?, color = ?, priority = ?,
                 date = ?, time = ?, recurrence = ?, recurrence_config_json = ?,
                 repeat_end_type = ?, repeat_end_date = ?, repeat_end_count = ?,
                 missed_policy = ?, paused = ?, enabled = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            args.title !== undefined ? String(args.title).trim() : String(existing.title),
            args.description !== undefined ? String(args.description) : String(existing.description || ''),
            args.category !== undefined ? String(args.category).trim() : String(existing.category || 'Personal'),
            args.color !== undefined ? String(args.color) : String(existing.color || '#3B82F6'),
            args.priority !== undefined ? String(args.priority) : String(existing.priority || 'normal'),
            nextDate,
            nextTime,
            nextRecurrence,
            nextRecurrenceConfigJson,
            args.repeatEndType !== undefined ? String(args.repeatEndType) : String(existing.repeat_end_type || 'never'),
            args.repeatEndDate !== undefined
              ? args.repeatEndDate
                ? String(args.repeatEndDate)
                : null
              : (existing.repeat_end_date as string | null),
            args.repeatEndCount !== undefined
              ? args.repeatEndCount !== null
                ? Number(args.repeatEndCount)
                : null
              : (existing.repeat_end_count as number | null),
            nextMissedPolicy,
            args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused ?? 0),
            args.enabled !== undefined ? (args.enabled ? 1 : 0) : Number(existing.enabled),
            ts,
            id
          );
        try {
          if (args.addToTasks === false) {
            unlinkReminderFromTask(rt.db, id, false);
          } else if (args.addToTasks === true || args.existingTaskId) {
            linkReminderToTask(rt.db, id, {
              taskId: args.existingTaskId ? String(args.existingTaskId).trim() : undefined,
              createTask: !args.existingTaskId,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to update reminder task association.';
          if (msg === 'TASK_NOT_FOUND' || msg === 'REMINDER_NOT_FOUND' || msg.includes('not found')) {
            throw new McpAuthError(404, 'NOT_FOUND', msg);
          }
          throw err;
        }
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `Updated reminder "${updated.title}"` };
      },
    },
    {
      name: 'snooze_reminder',
      title: 'Snooze Reminder',
      description: 'Snooze an active reminder occurrence by N minutes without leaking snooze across other recurring occurrences.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
        minutes: z.number().int().min(1).max(1440).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const minutes = Math.max(1, Math.min(1440, Number(args.minutes ?? 10)));
        const snoozedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const ts = nowIso();
        const isRecurring = String(existing.recurrence || 'once') !== 'once';

        rt.db.exec('BEGIN;');
        try {
          if (!isRecurring) {
            rt.db.prepare('UPDATE reminders SET snoozed_until = ?, enabled = 1, updated_at = ? WHERE id = ?').run(snoozedUntil, ts, id);
          }
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'snoozed',
            snoozedUntil,
            snoozedAt: ts,
            nowIsoStr: ts,
          });
          rt.db
            .prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'snoozed', ?, NULL, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'snoozed', scheduled_for = excluded.scheduled_for`
            )
            .run(newId(), id, occKey, snoozedUntil, ts);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return {
          data: { ...updated, occurrenceKey: occKey, occurrenceSnoozedUntil: snoozedUntil },
          affectedIds: [id],
          auditSummary: `Snoozed reminder "${updated.title}" (${occKey}) for ${minutes}m`,
        };
      },
    },
    {
      name: 'dismiss_reminder',
      title: 'Dismiss Reminder',
      description: 'Dismiss a reminder occurrence cleanly without altering linked tasks or sibling occurrences.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const [occDate, occTime] = occKey.split('T');
        const ts = nowIso();
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        rt.db.exec('BEGIN;');
        try {
          if (!isRecurring) {
            rt.db.prepare('UPDATE reminders SET snoozed_until = NULL, last_dismissed_date = ?, updated_at = ? WHERE id = ?').run(
              todayLocalDate(),
              ts,
              id
            );
          }
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'dismissed',
            dismissedAt: ts,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          rt.db
            .prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'dismissed', ?, ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'dismissed', delivered_at = excluded.delivered_at`
            )
            .run(newId(), id, occKey, `${occDate || existing.date}T${occTime || existing.time}:00`, ts, ts);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: { ...updated, occurrenceKey: occKey }, affectedIds: [id], auditSummary: `Dismissed reminder "${updated.title}" (${occKey})` };
      },
    },
    {
      name: 'delete_reminder',
      title: 'Delete Reminder (Approval Required)',
      description: 'Soft-delete a reminder series, end future occurrences, or cancel a single occurrence. Requires UI approval.',
      module: 'reminders',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1).max(120),
        scope: z.enum(['series', 'future', 'occurrence']).optional(),
        occurrenceKey: z.string().max(40).optional(),
        fromDate: z.string().max(20).optional(),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const scope = args.scope ? String(args.scope) : 'series';
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_reminder',
          module: 'reminders',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
            return {
              summary:
                scope === 'occurrence'
                  ? `Cancel occurrence ${String(args.occurrenceKey || '')} of "${String(row.title)}"`
                  : scope === 'future'
                  ? `End reminder series "${String(row.title)}" on ${String(args.fromDate || todayLocalDate())}`
                  : `Move reminder "${String(row.title)}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete reminder "${String(row.title)}" (${scope})`,
                module: 'reminders',
                operation: 'delete',
                affectedRecords: [{ entityType: 'reminder', id, label: String(row.title) }],
                before: mapReminderRow(row),
                after: scope === 'series' ? { deleted: true } : { scope },
                affectedLinks: [],
                sideEffects: [],
              },
              expectedVersions: { reminderId: id },
            };
          },
          execute: async () => {
            const row = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
            const ts = nowIso();
            if (scope === 'occurrence') {
              const occKey = String(args.occurrenceKey || `${row.date}T${row.time}`);
              upsertReminderOccurrenceState(rt.db, row, occKey, {
                status: 'cancelled',
                dismissedAt: ts,
                snoozedUntil: null,
                nowIsoStr: ts,
              });
              return { result: { deleted: true, id, scope: 'occurrence', occurrenceKey: occKey }, affectedIds: [id], summary: `Cancelled reminder occurrence ${occKey}` };
            }
            if (scope === 'future') {
              const fromDate = String(args.fromDate || todayLocalDate());
              rt.db
                .prepare(`UPDATE reminders SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
                .run(fromDate, ts, id);
              return { result: { deleted: false, updated: true, id, scope: 'future', fromDate }, affectedIds: [id], summary: `Ended reminder "${String(row.title)}" on ${fromDate}` };
            }
            rt.db.prepare('UPDATE reminders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
            return { result: { deleted: true, id, scope: 'series' }, affectedIds: [id], summary: `Deleted reminder "${String(row.title)}"` };
          },
        });
      },
    },
    {
      name: 'complete_reminder_occurrence',
      title: 'Complete Task-Linked Reminder Occurrence',
      description:
        'Mark a single occurrence of a TASK-LINKED reminder series as completed or reopen it without closing future occurrences. Rejected for ordinary notification-only reminders.',
      module: 'reminders',
      action: 'complete',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
        completed: z.boolean().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const linkedTaskId = existing.linked_task_id ? String(existing.linked_task_id) : null;
        const linkedTaskRow = linkedTaskId
          ? (rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(linkedTaskId) as Record<string, unknown> | undefined)
          : undefined;
        if (!linkedTaskRow) {
          throw new McpAuthError(
            400,
            'REMINDER_NOT_TASK_LINKED',
            'Ordinary reminders are notification-only and do not require completion. Use dismiss_reminder_occurrence, snooze_reminder_occurrence, or link this reminder to a task first.'
          );
        }
        const completed = args.completed !== false;
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const [occDate, occTime] = occKey.split('T');
        const ts = nowIso();
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        const isTaskRecurring = String(linkedTaskRow.recurrence || 'once') !== 'once';
        rt.db.exec('BEGIN;');
        try {
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: completed ? 'completed' : 'scheduled',
            completedAt: completed ? ts : null,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          upsertTaskOccurrenceState(rt.db, linkedTaskRow, occKey, {
            status: completed ? 'completed' : 'scheduled',
            completedAt: completed ? ts : null,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          if (!isTaskRecurring) {
            rt.db
              .prepare('UPDATE tasks SET completed = ?, completed_at = ?, updated_at = ? WHERE id = ?')
              .run(completed ? 1 : 0, completed ? ts : null, ts, String(linkedTaskRow.id));
          }
          if (completed) {
            rt.db
              .prepare(
                `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
                 VALUES (?, ?, ?, 'completed', ?, ?, ?)
                 ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'completed', delivered_at = excluded.delivered_at`
              )
              .run(newId(), id, occKey, `${occDate || existing.date}T${occTime || existing.time}:00`, ts, ts);
          }
          if (!isRecurring) {
            rt.db.prepare('UPDATE reminders SET enabled = ?, updated_at = ? WHERE id = ?').run(completed ? 0 : 1, ts, id);
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, linkedTaskId: String(linkedTaskRow.id), occurrenceKey: occKey, completed },
          affectedIds: [id, String(linkedTaskRow.id)],
          auditSummary: `${completed ? 'Completed' : 'Reopened'} task-linked reminder occurrence ${occKey}`,
        };
      },
    },
    {
      name: 'dismiss_reminder_occurrence',
      title: 'Dismiss Reminder Occurrence',
      description: 'Dismiss a single notification occurrence of a reminder series without affecting sibling occurrences or linked tasks.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const [occDate, occTime] = occKey.split('T');
        const ts = nowIso();
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        rt.db.exec('BEGIN;');
        try {
          if (!isRecurring) {
            rt.db
              .prepare('UPDATE reminders SET snoozed_until = NULL, last_dismissed_date = ?, updated_at = ? WHERE id = ?')
              .run(todayLocalDate(), ts, id);
          }
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'dismissed',
            dismissedAt: ts,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          rt.db
            .prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'dismissed', ?, ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'dismissed', delivered_at = excluded.delivered_at`
            )
            .run(newId(), id, occKey, `${occDate || existing.date}T${occTime || existing.time}:00`, ts, ts);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, status: 'dismissed' },
          affectedIds: [id],
          auditSummary: `Dismissed reminder occurrence ${occKey}`,
        };
      },
    },
    {
      name: 'get_notification_history',
      title: 'Get Reminder Notification History',
      description: 'Read chronological reminder notification delivery, snooze, dismiss, skip, missed, and delivery-failure history.',
      module: 'reminders',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        reminderId: z.string().max(120).optional(),
        status: z.enum(['delivered', 'missed', 'snoozed', 'dismissed', 'skipped', 'delivery_failed', 'all']).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const limit = clampLimit(args.limit, 50, 200);
        const offset = clampOffset(args.offset);
        const statusFilter = args.status && args.status !== 'all' ? String(args.status) : null;
        if (args.reminderId) {
          const res = getReminderNotificationHistory(rt.db, String(args.reminderId), { limit: limit + offset });
          if (!res) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
          const filtered = statusFilter ? res.history.filter((h) => h.status === statusFilter) : res.history;
          const sliced = filtered.slice(offset, offset + limit);
          return { data: { ...res, history: sliced, items: sliced, total: filtered.length } };
        }
        const clauses = ['r.deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (statusFilter) {
          clauses.push('o.status = ?');
          params.push(statusFilter);
        }
        const rows = rt.db
          .prepare(
            `SELECT o.*, r.title AS reminder_title, r.linked_task_id
             FROM reminder_occurrences o
             JOIN reminders r ON r.id = o.reminder_id
             WHERE ${clauses.join(' AND ')}
             ORDER BY o.effective_date DESC, o.effective_time DESC
             LIMIT ? OFFSET ?`
          )
          .all(...params, limit, offset) as Array<Record<string, unknown>>;
        const items = rows.map((r) => ({
          reminderId: String(r.reminder_id),
          title: String(r.reminder_title || ''),
          occurrenceKey: String(r.occurrence_key),
          scheduledAt: String(r.scheduled_at),
          effectiveAt: String(r.effective_at),
          status: String(r.status || 'scheduled'),
          deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
          snoozedAt: r.snoozed_at ? String(r.snoozed_at) : null,
          snoozedUntil: r.snoozed_until ? String(r.snoozed_until) : null,
          dismissedAt: r.dismissed_at ? String(r.dismissed_at) : null,
          skippedAt: r.skipped_at ? String(r.skipped_at) : null,
          deliveryError: r.delivery_error ? String(r.delivery_error) : null,
        }));
        return { data: { history: items, items, count: items.length } };
      },
    },
    {
      name: 'notify_reminder_now',
      title: 'Trigger Reminder Notification Now',
      description: 'Send an immediate notification for a reminder and record it in notification history without altering its recurrence schedule.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
      },
      handler: async (args) => {
        const id = String(args.id);
        const result = triggerReminderNotificationNow(rt.db, id, nowIso());
        if (!result) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        rt.auth.bumpRevision();
        return {
          data: { success: true, ...result },
          affectedIds: [id],
          auditSummary: `Triggered immediate notification for reminder ${id}`,
        };
      },
    },
    {
      name: 'link_reminder_to_task',
      title: 'Link Reminder to Task',
      description: 'Explicitly associate a notification-only reminder with an existing task (existingTaskId) or create a synchronized task (createTask=true). Rejects Vault IDs.',
      module: 'reminders',
      action: 'link',
      inputShape: {
        id: z.string().min(1).max(120),
        existingTaskId: z.string().max(120).optional(),
        createTask: z.boolean().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        if (args.existingTaskId && isVaultEntityId(rt.db, String(args.existingTaskId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be linked to reminders.');
        }
        try {
          const result = linkReminderToTask(rt.db, id, {
            taskId: args.existingTaskId ? String(args.existingTaskId).trim() : undefined,
            createTask: args.existingTaskId ? false : args.createTask !== false,
          });
          rt.auth.bumpRevision();
          return {
            data: { ...result, createdTask: result.created },
            affectedIds: [id, result.task.id],
            auditSummary: `Linked reminder "${result.reminder.title}" to task "${result.task.title}"`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to link reminder to task.';
          if (msg === 'REMINDER_NOT_FOUND' || msg === 'TASK_NOT_FOUND' || msg.includes('not found')) {
            throw new McpAuthError(404, 'NOT_FOUND', msg);
          }
          throw new McpAuthError(400, 'VALIDATION', msg);
        }
      },
    },
    {
      name: 'unlink_reminder_from_task',
      title: 'Unlink Reminder from Task',
      description: 'Remove the task association from a reminder, returning it to notification-only mode while preserving the linked task and its completion history.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
      },
      handler: async (args) => {
        const id = String(args.id);
        try {
          const result = unlinkReminderFromTask(rt.db, id, false);
          rt.auth.bumpRevision();
          return {
            data: { ...result, previousTaskId: result.unlinkedTaskId },
            affectedIds: result.unlinkedTaskId ? [id, result.unlinkedTaskId] : [id],
            auditSummary: `Unlinked reminder "${result.reminder.title}" from task (task preserved)`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to unlink reminder.';
          if (msg === 'REMINDER_NOT_FOUND' || msg.includes('not found')) {
            throw new McpAuthError(404, 'NOT_FOUND', msg);
          }
          throw new McpAuthError(400, 'VALIDATION', msg);
        }
      },
    },
    {
      name: 'create_task_from_reminder',
      title: 'Create Task from Reminder',
      description: 'Explicitly create a synchronized task from an existing reminder (or return its existing linked task without creating a duplicate).',
      module: 'tasks',
      action: 'create',
      inputShape: {
        reminderId: z.string().min(1).max(120),
      },
      handler: async (args) => {
        const reminderId = String(args.reminderId);
        try {
          const result = linkReminderToTask(rt.db, reminderId, { createTask: true });
          rt.auth.bumpRevision();
          return {
            data: { ...result, createdTask: result.created },
            affectedIds: [reminderId, result.task.id],
            auditSummary: `${result.created ? 'Created' : 'Reused'} synchronized task "${result.task.title}" from reminder`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to create task from reminder.';
          if (msg === 'REMINDER_NOT_FOUND' || msg === 'TASK_NOT_FOUND' || msg.includes('not found')) {
            throw new McpAuthError(404, 'NOT_FOUND', msg);
          }
          throw new McpAuthError(400, 'VALIDATION', msg);
        }
      },
    },
    {
      name: 'snooze_reminder_occurrence',
      title: 'Snooze Reminder Occurrence',
      description: 'Snooze one exact reminder occurrence by N minutes without affecting sibling occurrences in the series.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
        minutes: z.number().int().min(1).max(1440).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const minutes = Math.max(1, Math.min(1440, Number(args.minutes ?? 10)));
        const snoozedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const ts = nowIso();
        rt.db.exec('BEGIN;');
        try {
          if (String(existing.recurrence || 'once') === 'once') {
            rt.db.prepare('UPDATE reminders SET snoozed_until = ?, enabled = 1, updated_at = ? WHERE id = ?').run(snoozedUntil, ts, id);
          }
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'snoozed',
            snoozedUntil,
            snoozedAt: ts,
            nowIsoStr: ts,
          });
          rt.db
            .prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'snoozed', ?, NULL, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'snoozed', scheduled_for = excluded.scheduled_for`
            )
            .run(newId(), id, occKey, snoozedUntil, ts);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, snoozedUntil },
          affectedIds: [id],
          auditSummary: `Snoozed occurrence ${occKey} for ${minutes}m`,
        };
      },
    },
    {
      name: 'reschedule_reminder_occurrence',
      title: 'Reschedule Reminder Occurrence',
      description: 'Reschedule one occurrence of a reminder series to a new date/time while preserving the recurrence pattern.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().min(1).max(40),
        newDate: z.string().min(8).max(20),
        newTime: z.string().min(4).max(10),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const newDate = String(args.newDate).trim();
        const newTime = String(args.newTime).trim();
        if (!isValidLocalDate(newDate) || !isValidHHMM(newTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid newDate (YYYY-MM-DD) and newTime (HH:MM) required.');
        }
        const occKey = String(args.occurrenceKey);
        const ts = nowIso();
        rt.db.exec('BEGIN;');
        try {
          upsertReminderOccurrenceState(rt.db, existing, occKey, {
            status: 'rescheduled',
            effectiveDate: newDate,
            effectiveTime: newTime,
            rescheduledAt: ts,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          if (String(existing.recurrence || 'once') === 'once') {
            rt.db.prepare('UPDATE reminders SET date = ?, time = ?, updated_at = ? WHERE id = ?').run(newDate, newTime, ts, id);
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, newDate, newTime },
          affectedIds: [id],
          auditSummary: `Rescheduled occurrence ${occKey} to ${newDate} ${newTime}`,
        };
      },
    },
    {
      name: 'skip_reminder_occurrence',
      title: 'Skip Reminder Occurrence',
      description: 'Skip a single occurrence of a reminder series cleanly without affecting other occurrences or future schedule.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : `${String(existing.date)}T${String(existing.time)}`;
        const ts = nowIso();
        upsertReminderOccurrenceState(rt.db, existing, occKey, {
          status: 'skipped',
          skippedAt: ts,
          snoozedUntil: null,
          nowIsoStr: ts,
        });
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, status: 'skipped' },
          affectedIds: [id],
          auditSummary: `Skipped reminder occurrence ${occKey}`,
        };
      },
    },
    {
      name: 'pause_reminder_series',
      title: 'Pause Reminder Series',
      description: 'Pause (or unpause) a recurring reminder series while preserving its schedule and history.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        paused: z.boolean().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const paused = args.paused !== false ? 1 : 0;
        const ts = nowIso();
        rt.db.prepare('UPDATE reminders SET paused = ?, updated_at = ? WHERE id = ?').run(paused, ts, id);
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `${paused ? 'Paused' : 'Resumed'} reminder "${updated.title}"` };
      },
    },
    {
      name: 'resume_reminder_series',
      title: 'Resume Reminder Series',
      description: 'Resume a paused reminder series and ensure it is enabled.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const ts = nowIso();
        rt.db.prepare('UPDATE reminders SET paused = 0, enabled = 1, updated_at = ? WHERE id = ?').run(ts, id);
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `Resumed reminder "${updated.title}"` };
      },
    },
    {
      name: 'update_reminder_series',
      title: 'Update Reminder Series',
      description: 'Update series-level properties (title, schedule, recurrence rules, priority, category, end bounds) for all or future occurrences.',
      module: 'reminders',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).optional(),
        category: z.string().max(80).optional(),
        color: z.string().max(30).optional(),
        priority: REMINDER_PRIORITIES.optional(),
        date: z.string().max(20).optional(),
        time: z.string().max(10).optional(),
        recurrence: RECURRENCE_MODES.optional(),
        recurrenceConfig: RECURRENCE_CONFIG_SCHEMA,
        repeatEndType: REPEAT_END_TYPES.optional(),
        repeatEndDate: z.string().max(20).nullable().optional(),
        repeatEndCount: z.number().int().min(1).max(5000).nullable().optional(),
        activeStartHour: z.number().int().min(0).max(23).optional(),
        activeEndHour: z.number().int().min(1).max(24).optional(),
        intervalHours: z.number().int().min(1).max(24).optional(),
        paused: z.boolean().optional(),
        enabled: z.boolean().optional(),
        scope: z.enum(['series', 'future']).optional(),
        fromDate: z.string().max(20).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Reminder not found.');
        const nextDate = args.date !== undefined ? String(args.date).trim() : String(existing.date);
        const nextTime = args.time !== undefined ? String(args.time).trim() : String(existing.time);
        if (!isValidLocalDate(nextDate) || !isValidHHMM(nextTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid YYYY-MM-DD date and HH:MM time required.');
        }
        const ts = nowIso();
        const nextRecurrence = args.recurrence !== undefined ? String(args.recurrence) : String(existing.recurrence || 'once');
        const nextRecurrenceConfigJson =
          args.recurrenceConfig !== undefined
            ? normalizeRecurrenceConfigJson(nextRecurrence, args.recurrenceConfig as Record<string, unknown> | undefined) || '{}'
            : String(existing.recurrence_config_json || '{}');

        if (args.scope === 'future' && args.fromDate && isValidLocalDate(args.fromDate) && String(args.fromDate) > String(existing.date)) {
          const splitDate = String(args.fromDate);
          const dayBefore = addDaysLocal(splitDate, -1);
          const newRemId = newId();
          rt.db.exec('BEGIN;');
          try {
            rt.db
              .prepare(`UPDATE reminders SET repeat_end_type = 'on_date', repeat_end_date = ?, updated_at = ? WHERE id = ?`)
              .run(dayBefore, ts, id);
            rt.db
              .prepare(
                `INSERT INTO reminders (
                  id, title, description, category, color, priority, date, time, recurrence,
                  recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
                  notification_config_json, paused, active_start_hour, active_end_hour, interval_hours, enabled,
                  snoozed_until, last_dismissed_date, source_type, source_id, source_occurrence_id, timing_mode, offset_minutes,
                  cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
              )
              .run(
                newRemId,
                args.title !== undefined ? String(args.title).trim() : String(existing.title),
                args.description !== undefined ? String(args.description) : String(existing.description || ''),
                args.category !== undefined ? String(args.category).trim() : String(existing.category || 'Personal'),
                args.color !== undefined ? String(args.color) : String(existing.color || '#3B82F6'),
                args.priority !== undefined ? String(args.priority) : String(existing.priority || 'normal'),
                splitDate,
                nextTime,
                nextRecurrence,
                nextRecurrenceConfigJson,
                args.repeatEndType !== undefined ? String(args.repeatEndType) : String(existing.repeat_end_type || 'never'),
                args.repeatEndDate !== undefined
                  ? args.repeatEndDate
                    ? String(args.repeatEndDate)
                    : null
                  : (existing.repeat_end_date as string | null),
                args.repeatEndCount !== undefined
                  ? args.repeatEndCount !== null
                    ? Number(args.repeatEndCount)
                    : null
                  : (existing.repeat_end_count as number | null),
                String(existing.notification_config_json || '{}'),
                args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused ?? 0),
                args.activeStartHour !== undefined ? Number(args.activeStartHour) : Number(existing.active_start_hour ?? 8),
                args.activeEndHour !== undefined ? Number(args.activeEndHour) : Number(existing.active_end_hour ?? 22),
                args.intervalHours !== undefined ? Math.max(1, Number(args.intervalHours)) : Number(existing.interval_hours ?? 1),
                args.enabled !== undefined ? (args.enabled ? 1 : 0) : Number(existing.enabled ?? 1),
                existing.source_type ? String(existing.source_type) : null,
                existing.source_id ? String(existing.source_id) : null,
                existing.source_occurrence_id ? String(existing.source_occurrence_id) : null,
                String(existing.timing_mode || 'fixed'),
                existing.offset_minutes !== null && existing.offset_minutes !== undefined ? Number(existing.offset_minutes) : null,
                Number(existing.cancel_on_complete ?? 1),
                String(existing.missed_policy || 'mark_missed'),
                ts,
                ts
              );
            rt.db.exec('COMMIT;');
          } catch (err) {
            rt.db.exec('ROLLBACK;');
            throw err;
          }
          const created = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(newRemId) as Record<string, unknown>);
          rt.auth.bumpRevision();
          return { data: created, affectedIds: [id, newRemId], auditSummary: `Split future reminder series from ${splitDate}` };
        }

        rt.db
          .prepare(
            `UPDATE reminders
             SET title = ?, description = ?, category = ?, color = ?, priority = ?,
                 date = ?, time = ?, recurrence = ?, recurrence_config_json = ?,
                 repeat_end_type = ?, repeat_end_date = ?, repeat_end_count = ?,
                 active_start_hour = ?, active_end_hour = ?, interval_hours = ?,
                 paused = ?, enabled = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            args.title !== undefined ? String(args.title).trim() : String(existing.title),
            args.description !== undefined ? String(args.description) : String(existing.description || ''),
            args.category !== undefined ? String(args.category).trim() : String(existing.category || 'Personal'),
            args.color !== undefined ? String(args.color) : String(existing.color || '#3B82F6'),
            args.priority !== undefined ? String(args.priority) : String(existing.priority || 'normal'),
            nextDate,
            nextTime,
            nextRecurrence,
            nextRecurrenceConfigJson,
            args.repeatEndType !== undefined ? String(args.repeatEndType) : String(existing.repeat_end_type || 'never'),
            args.repeatEndDate !== undefined
              ? args.repeatEndDate
                ? String(args.repeatEndDate)
                : null
              : (existing.repeat_end_date as string | null),
            args.repeatEndCount !== undefined
              ? args.repeatEndCount !== null
                ? Number(args.repeatEndCount)
                : null
              : (existing.repeat_end_count as number | null),
            args.activeStartHour !== undefined ? Number(args.activeStartHour) : Number(existing.active_start_hour ?? 8),
            args.activeEndHour !== undefined ? Number(args.activeEndHour) : Number(existing.active_end_hour ?? 22),
            args.intervalHours !== undefined ? Math.max(1, Number(args.intervalHours)) : Number(existing.interval_hours ?? 1),
            args.paused !== undefined ? (args.paused ? 1 : 0) : Number(existing.paused ?? 0),
            args.enabled !== undefined ? (args.enabled ? 1 : 0) : Number(existing.enabled),
            ts,
            id
          );
        const updated = mapReminderRow(rt.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return { data: updated, affectedIds: [id], auditSummary: `Updated reminder series "${updated.title}"` };
      },
    },
    {
      name: 'list_recurring_tasks',
      title: 'List Consolidated Task Series',
      description:
        'List unified single-bar recurring (or all) task series with next occurrence, today/weekly progress, streaks, and target durations.',
      module: 'tasks',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        view: z.enum(['today', 'upcoming', 'overdue', 'recurring', 'snoozed', 'completed', 'paused', 'all']).optional(),
        category: z.string().max(80).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        search: z.string().max(200).optional(),
        sortBy: z.enum(['time_asc', 'time_desc', 'priority', 'title']).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const res = getTaskSeriesSummaries(rt.db, {
          view: (args.view as any) || 'recurring',
          category: args.category ? String(args.category) : undefined,
          priority: args.priority ? String(args.priority) : undefined,
          search: args.search ? String(args.search) : undefined,
          sortBy: (args.sortBy as any) || 'time_asc',
          limit: args.limit !== undefined ? Number(args.limit) : undefined,
          offset: args.offset !== undefined ? Number(args.offset) : 0,
        });
        return { data: res };
      },
    },
    {
      name: 'complete_task_occurrence',
      title: 'Complete Task Occurrence',
      description: 'Complete or reopen a specific occurrence of a recurring task series (with optional actualDurationMin) without closing future occurrences.',
      module: 'tasks',
      action: 'complete',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().max(40).optional(),
        completed: z.boolean().optional(),
        actualDurationMin: z.number().int().min(1).max(1440).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        const completed = args.completed !== false;
        const isRecurring = String(existing.recurrence || 'once') !== 'once';
        const fallbackKey = `${String(existing.due_date || todayLocalDate())}T${String(existing.due_time || '09:00')}`;
        const occKey = args.occurrenceKey ? String(args.occurrenceKey) : fallbackKey;
        const ts = nowIso();
        rt.db.exec('BEGIN;');
        try {
          upsertTaskOccurrenceState(rt.db, existing, occKey, {
            status: completed ? 'completed' : 'scheduled',
            completedAt: completed ? ts : null,
            snoozedUntil: null,
            actualDurationMin: args.actualDurationMin !== undefined ? Number(args.actualDurationMin) : undefined,
            nowIsoStr: ts,
          });
          if (!isRecurring) {
            rt.db.prepare('UPDATE tasks SET completed = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(
              completed ? 1 : 0,
              completed ? ts : null,
              ts,
              id
            );
            syncRemindersOnTaskCompletionChange(rt.db, id, completed, Date.now());
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const updated = mapTask(rt.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>);
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, completed, task: updated },
          affectedIds: [id],
          auditSummary: `${completed ? 'Completed' : 'Reopened'} task occurrence ${occKey}`,
        };
      },
    },
    {
      name: 'reschedule_task_occurrence',
      title: 'Reschedule Task Occurrence',
      description: 'Reschedule a single occurrence of a recurring task to a new date/time while preserving the task recurrence pattern.',
      module: 'tasks',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        occurrenceKey: z.string().min(1).max(40),
        newDate: z.string().min(8).max(20),
        newTime: z.string().min(4).max(10),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Task not found.');
        const newDate = String(args.newDate).trim();
        const newTime = String(args.newTime).trim();
        if (!isValidLocalDate(newDate) || !isValidHHMM(newTime)) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid newDate (YYYY-MM-DD) and newTime (HH:MM) required.');
        }
        const occKey = String(args.occurrenceKey);
        const ts = nowIso();
        rt.db.exec('BEGIN;');
        try {
          upsertTaskOccurrenceState(rt.db, existing, occKey, {
            status: 'rescheduled',
            effectiveDate: newDate,
            effectiveTime: newTime,
            rescheduledAt: ts,
            snoozedUntil: null,
            nowIsoStr: ts,
          });
          if (String(existing.recurrence || 'once') === 'once') {
            rt.db.prepare('UPDATE tasks SET due_date = ?, due_time = ?, updated_at = ? WHERE id = ?').run(newDate, newTime, ts, id);
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        rt.auth.bumpRevision();
        return {
          data: { success: true, id, occurrenceKey: occKey, newDate, newTime },
          affectedIds: [id],
          auditSummary: `Rescheduled task occurrence ${occKey} to ${newDate} ${newTime}`,
        };
      },
    },
  ];
}
