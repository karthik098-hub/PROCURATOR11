/**
 * Advanced Task Management & Event Calendar Server Service
 *
 * Single authoritative storage layer backed by SQLite:
 * - Task subtasks CRUD + drag-reorder + optional preference-controlled parent auto-complete
 * - Multi-reminder management using the existing `reminders` table (zero duplication)
 * - Advanced Calendar Events (multi-day, categories, recurrence, per-occurrence overrides)
 * - Scheduling conflict detection + alternative available time slots
 * - Unified Calendar Range feed (events, task deadlines, project milestones, revisions, activities)
 * - Local ICS import (preview + duplicate detection + transactional commit) & export
 * - Saved planning filters & Daily Planning Dashboard snapshot
 */

import type { DatabaseSync } from 'node:sqlite';
import { addDaysLocal, minutesToTime, timeToMinutes, todayLocalDate } from '../shared/domainLogic';
import {
  detectEventConflicts,
  expandCalendarEventInRange,
  getEventCategoryColor,
  isStrictValidIsoDate,
  isTaskDateOverdue,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../shared/dateTimeEngine';
import { exportEventsToIcs, parseIcsContent, type IcsParseResult, type ParsedIcsEvent } from '../shared/icsEngine';
import { isSafeHttpUrl } from '../shared/markdownLight';
import type {
  CalendarEvent,
  CalendarOccurrenceProjection,
  EventConflictCheckResult,
  ReminderItem,
  ReminderRecurrenceConfig,
  SavedPlanningFilter,
  TaskItem,
  TaskPriority,
  TaskStatus,
  TaskSubtask,
} from '../shared/types';
import { newId, nowIso } from './db';
import {
  isValidHHMM,
  isValidLocalDate,
  mapReminderRow,
  mapTaskRow,
  shiftDateTimeMinutes,
  suppressRemindersForDeletedSource,
} from './integrationService';

export function mapSubtaskRow(r: Record<string, unknown>): TaskSubtask {
  return {
    id: String(r.id),
    taskId: String(r.task_id),
    title: String(r.title),
    description: String(r.description || ''),
    completed: Boolean(r.completed),
    completedAt: r.completed_at ? String(r.completed_at) : null,
    dueDate: r.due_date ? String(r.due_date) : null,
    priority: normalizeTaskPriority(r.priority),
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

export function mapEventRow(r: Record<string, unknown>): CalendarEvent {
  let recurrenceConfig: ReminderRecurrenceConfig | null = null;
  if (r.recurrence_config_json) {
    try {
      recurrenceConfig = JSON.parse(String(r.recurrence_config_json)) as ReminderRecurrenceConfig;
    } catch {
      recurrenceConfig = null;
    }
  }
  const date = String(r.date);
  const endDate = r.end_date ? String(r.end_date) : null;
  const multiDay = Boolean(r.multi_day) || Boolean(endDate && endDate > date);
  const category = r.category ? String(r.category) : 'Other';
  const color = r.color ? String(r.color) : '';

  return {
    id: String(r.id),
    name: String(r.name),
    date,
    endDate,
    startTime: r.start_time ? String(r.start_time) : null,
    endTime: r.end_time ? String(r.end_time) : null,
    allDay: Boolean(r.all_day),
    multiDay,
    category,
    categoryId: r.category_id ? String(r.category_id) : null,
    color: color || getEventCategoryColor(category, null),
    location: r.location ? String(r.location) : '',
    description: String(r.description || ''),
    notes: r.notes ? String(r.notes) : '',
    link: String(r.link || ''),
    relatedProjectId: r.related_project_id ? String(r.related_project_id) : null,
    relatedSubjectId: r.related_subject_id ? String(r.related_subject_id) : null,
    recurrence: (r.recurrence ? String(r.recurrence) : 'once') as CalendarEvent['recurrence'],
    recurrenceConfig,
    repeatEndType: (r.repeat_end_type ? String(r.repeat_end_type) : 'never') as CalendarEvent['repeatEndType'],
    repeatEndDate: r.repeat_end_date ? String(r.repeat_end_date) : null,
    repeatEndCount:
      r.repeat_end_count !== null && r.repeat_end_count !== undefined ? Number(r.repeat_end_count) : null,
    icsUid: r.ics_uid ? String(r.ics_uid) : null,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function hydrateTasksWithMeta(db: DatabaseSync, tasks: TaskItem[]): TaskItem[] {
  if (tasks.length === 0) return tasks;
  const ids = tasks.map((t) => t.id);
  const ph = ids.map(() => '?').join(',');

  const subMap = new Map<string, TaskSubtask[]>();
  const subRows = db
    .prepare(`SELECT * FROM task_subtasks WHERE task_id IN (${ph}) ORDER BY sort_order ASC, created_at ASC`)
    .all(...ids) as Array<Record<string, unknown>>;
  for (const r of subRows) {
    const s = mapSubtaskRow(r);
    if (!subMap.has(s.taskId)) subMap.set(s.taskId, []);
    subMap.get(s.taskId)!.push(s);
  }

  const remMap = new Map<string, number>();
  const remRows = db
    .prepare(
      `SELECT COALESCE(linked_task_id, source_id) AS tid, COUNT(*) AS cnt
       FROM reminders
       WHERE deleted_at IS NULL
         AND (linked_task_id IN (${ph}) OR (source_type = 'task' AND source_id IN (${ph})))
       GROUP BY COALESCE(linked_task_id, source_id)`
    )
    .all(...ids, ...ids) as Array<{ tid: string; cnt: number }>;
  for (const r of remRows) remMap.set(String(r.tid), Number(r.cnt || 0));

  const fileMap = new Map<string, number>();
  const fileRows = db
    .prepare(
      `SELECT owner_id AS tid, COUNT(*) AS cnt
       FROM managed_files
       WHERE deleted_at IS NULL AND owner_type = 'task' AND owner_id IN (${ph})
       GROUP BY owner_id`
    )
    .all(...ids) as Array<{ tid: string; cnt: number }>;
  for (const r of fileRows) fileMap.set(String(r.tid), Number(r.cnt || 0));

  return tasks.map((t) => {
    const subs = subMap.get(t.id) || [];
    return {
      ...t,
      subtasks: subs,
      subtaskCount: subs.length,
      subtaskCompletedCount: subs.filter((s) => s.completed).length,
      reminderCount: remMap.get(t.id) || 0,
      attachmentCount: fileMap.get(t.id) || 0,
    };
  });
}

export function hydrateEventsWithMeta(db: DatabaseSync, events: CalendarEvent[]): CalendarEvent[] {
  if (events.length === 0) return events;
  const ids = events.map((e) => e.id);
  const ph = ids.map(() => '?').join(',');

  const remMap = new Map<string, number>();
  const remRows = db
    .prepare(
      `SELECT source_id AS eid, COUNT(*) AS cnt
       FROM reminders
       WHERE deleted_at IS NULL AND source_type = 'event' AND source_id IN (${ph})
       GROUP BY source_id`
    )
    .all(...ids) as Array<{ eid: string; cnt: number }>;
  for (const r of remRows) remMap.set(String(r.eid), Number(r.cnt || 0));

  const taskMap = new Map<string, number>();
  const taskRows = db
    .prepare(
      `SELECT related_event_id AS eid, COUNT(*) AS cnt
       FROM tasks
       WHERE deleted_at IS NULL AND related_event_id IN (${ph})
       GROUP BY related_event_id`
    )
    .all(...ids) as Array<{ eid: string; cnt: number }>;
  for (const r of taskRows) taskMap.set(String(r.eid), Number(r.cnt || 0));

  const fileMap = new Map<string, number>();
  const fileRows = db
    .prepare(
      `SELECT owner_id AS eid, COUNT(*) AS cnt
       FROM managed_files
       WHERE deleted_at IS NULL AND owner_type = 'event' AND owner_id IN (${ph})
       GROUP BY owner_id`
    )
    .all(...ids) as Array<{ eid: string; cnt: number }>;
  for (const r of fileRows) fileMap.set(String(r.eid), Number(r.cnt || 0));

  // Lookup category colors for user-customized event categories
  const catColorMap = new Map<string, string>();
  const catRows = db
    .prepare(`SELECT name, color FROM categories WHERE scope = 'event' AND deleted_at IS NULL`)
    .all() as Array<{ name: string; color: string }>;
  for (const c of catRows) {
    if (c.color) catColorMap.set(c.name.toLowerCase(), c.color);
  }

  return events.map((ev) => {
    const catCustomColor = ev.category ? catColorMap.get(ev.category.toLowerCase()) : undefined;
    return {
      ...ev,
      color: ev.color || catCustomColor || getEventCategoryColor(ev.category, null),
      reminderCount: remMap.get(ev.id) || 0,
      linkedTaskCount: taskMap.get(ev.id) || 0,
      attachmentCount: fileMap.get(ev.id) || 0,
    };
  });
}

// --- Sanitization Helpers ---

export function sanitizeLinksArray(raw: unknown): Array<{ label: string; url: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ label: string; url: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const url = String(rec.url || '').trim();
    if (!url || !isSafeHttpUrl(url)) continue;
    const label = String(rec.label || url).trim().slice(0, 120) || url;
    out.push({ label, url });
  }
  return out.slice(0, 30);
}

export function sanitizeOptionalUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return isSafeHttpUrl(s) ? s : '';
}

// --- Subtasks CRUD & Drag-Reorder ---

export function listTaskSubtasks(db: DatabaseSync, taskId: string): TaskSubtask[] {
  const rows = db
    .prepare('SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY sort_order ASC, created_at ASC')
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map(mapSubtaskRow);
}

export function createTaskSubtask(
  db: DatabaseSync,
  taskId: string,
  input: { title: string; description?: string; dueDate?: string | null; priority?: TaskPriority }
): TaskSubtask {
  const cleanTitle = String(input.title || '').trim();
  if (!cleanTitle) throw new Error('Subtask title is required');
  if (input.dueDate && !isStrictValidIsoDate(input.dueDate)) {
    throw new Error('Valid YYYY-MM-DD due date required for subtask');
  }
  const maxRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS mx FROM task_subtasks WHERE task_id = ?')
    .get(taskId) as { mx: number };
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO task_subtasks (
      id, task_id, title, description, completed, completed_at, due_date, priority, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?)`
  ).run(
    id,
    taskId,
    cleanTitle,
    String(input.description || ''),
    input.dueDate || null,
    normalizeTaskPriority(input.priority),
    Number(maxRow.mx) + 1,
    ts,
    ts
  );
  return mapSubtaskRow(db.prepare('SELECT * FROM task_subtasks WHERE id = ?').get(id) as Record<string, unknown>);
}

export function updateTaskSubtask(
  db: DatabaseSync,
  taskId: string,
  subId: string,
  patch: {
    title?: string;
    description?: string;
    completed?: boolean;
    dueDate?: string | null;
    priority?: TaskPriority;
    globalAutoCompletePref?: boolean;
  }
): { subtask: TaskSubtask; parentAutoCompleted: boolean } {
  const existing = db
    .prepare('SELECT * FROM task_subtasks WHERE id = ? AND task_id = ?')
    .get(subId, taskId) as Record<string, unknown> | undefined;
  if (!existing) throw new Error('Subtask not found');

  const title = patch.title !== undefined ? String(patch.title).trim() : String(existing.title);
  if (!title) throw new Error('Subtask title cannot be empty');
  const description = patch.description !== undefined ? String(patch.description) : String(existing.description || '');
  const completed = patch.completed !== undefined ? (patch.completed ? 1 : 0) : Number(existing.completed || 0);
  const ts = nowIso();
  const completedAt =
    patch.completed !== undefined ? (patch.completed ? ts : null) : (existing.completed_at as string | null);
  const dueDate =
    patch.dueDate !== undefined ? (patch.dueDate ? String(patch.dueDate) : null) : (existing.due_date as string | null);
  if (dueDate && !isStrictValidIsoDate(dueDate)) {
    throw new Error('Valid YYYY-MM-DD due date required for subtask');
  }
  const priority =
    patch.priority !== undefined ? normalizeTaskPriority(patch.priority) : normalizeTaskPriority(existing.priority);

  let parentAutoCompleted = false;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE task_subtasks
       SET title = ?, description = ?, completed = ?, completed_at = ?, due_date = ?, priority = ?, updated_at = ?
       WHERE id = ? AND task_id = ?`
    ).run(title, description, completed, completedAt, dueDate, priority, ts, subId, taskId);

    // Check optional auto-complete preference (NEVER auto-complete unless user enabled it on task or global pref!)
    if (completed === 1) {
      const parentRow = db
        .prepare('SELECT completed, auto_complete_on_subtasks FROM tasks WHERE id = ? AND deleted_at IS NULL')
        .get(taskId) as { completed: number; auto_complete_on_subtasks: number } | undefined;
      const allowAutoComplete = Boolean(parentRow?.auto_complete_on_subtasks) || Boolean(patch.globalAutoCompletePref);
      if (parentRow && !parentRow.completed && allowAutoComplete) {
        const stats = db
          .prepare('SELECT COUNT(*) AS total, SUM(completed) AS done FROM task_subtasks WHERE task_id = ?')
          .get(taskId) as { total: number; done: number };
        if (stats.total > 0 && Number(stats.done) === Number(stats.total)) {
          db.prepare(
            `UPDATE tasks SET completed = 1, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`
          ).run(ts, ts, taskId);
          parentAutoCompleted = true;
        }
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const updated = mapSubtaskRow(db.prepare('SELECT * FROM task_subtasks WHERE id = ?').get(subId) as Record<string, unknown>);
  return { subtask: updated, parentAutoCompleted };
}

export function reorderTaskSubtasks(db: DatabaseSync, taskId: string, orderedIds: string[]): TaskSubtask[] {
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    const stmt = db.prepare('UPDATE task_subtasks SET sort_order = ?, updated_at = ? WHERE id = ? AND task_id = ?');
    orderedIds.forEach((id, idx) => {
      stmt.run(idx, ts, String(id), taskId);
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listTaskSubtasks(db, taskId);
}

export function deleteTaskSubtask(db: DatabaseSync, taskId: string, subId: string): boolean {
  const res = db.prepare('DELETE FROM task_subtasks WHERE id = ? AND task_id = ?').run(subId, taskId);
  return Number(res.changes) > 0;
}

// --- Multi-Reminder Integration (Uses Single Authoritative `reminders` Table) ---

export interface EntityReminderSpec {
  timingMode: 'relative' | 'fixed';
  offsetMinutes?: number | null; // e.g., 0, -5, -30, -60, -1440, -10080
  date?: string | null;
  time?: string | null;
  title?: string;
}

export function listEntityReminders(db: DatabaseSync, sourceType: 'task' | 'event', sourceId: string): ReminderItem[] {
  const rows =
    sourceType === 'task'
      ? (db
          .prepare(
            `SELECT * FROM reminders
             WHERE deleted_at IS NULL AND (linked_task_id = ? OR (source_type = 'task' AND source_id = ?))
             ORDER BY date ASC, time ASC`
          )
          .all(sourceId, sourceId) as Array<Record<string, unknown>>)
      : (db
          .prepare(
            `SELECT * FROM reminders
             WHERE deleted_at IS NULL AND source_type = 'event' AND source_id = ?
             ORDER BY date ASC, time ASC`
          )
          .all(sourceId) as Array<Record<string, unknown>>);
  return rows.map(mapReminderRow);
}

export function createEntityReminders(
  db: DatabaseSync,
  opts: {
    sourceType: 'task' | 'event';
    sourceId: string;
    title: string;
    baseDate: string;
    baseTime: string;
    category?: string;
    specs: EntityReminderSpec[];
  }
): ReminderItem[] {
  const created: ReminderItem[] = [];
  const ts = nowIso();
  const baseDate = isValidLocalDate(opts.baseDate) ? opts.baseDate : todayLocalDate();
  const baseTime = isValidHHMM(opts.baseTime) ? opts.baseTime : '09:00';

  for (const spec of opts.specs) {
    const mode = spec.timingMode === 'fixed' ? 'fixed' : 'relative';
    const offsetMin = mode === 'relative' ? Math.round(Number(spec.offsetMinutes ?? 0)) : null;
    const computed =
      mode === 'relative'
        ? shiftDateTimeMinutes(baseDate, baseTime, offsetMin ?? 0)
        : {
            date: spec.date && isValidLocalDate(spec.date) ? spec.date : baseDate,
            time: spec.time && isValidHHMM(spec.time) ? spec.time : baseTime,
          };

    const id = newId();
    db.prepare(
      `INSERT INTO reminders (
        id, title, description, category, color, priority, date, time, recurrence,
        active_start_hour, active_end_hour, interval_hours, enabled, paused,
        snoozed_until, last_dismissed_date, linked_task_id, source_type, source_id, source_occurrence_id,
        timing_mode, offset_minutes, cancel_on_complete, missed_policy, suppressed_reason, created_at, updated_at, deleted_at
      ) VALUES (?, ?, '', ?, '', 'normal', ?, ?, 'once', 8, 22, 1, 1, 0, NULL, NULL, ?, ?, ?, NULL, ?, ?, 1, 'mark_missed', NULL, ?, ?, NULL)`
    ).run(
      id,
      String(spec.title || opts.title).trim(),
      opts.category || (opts.sourceType === 'task' ? 'Study' : 'Personal'),
      computed.date,
      computed.time,
      opts.sourceType === 'task' ? opts.sourceId : null,
      opts.sourceType,
      opts.sourceId,
      mode,
      offsetMin,
      ts,
      ts
    );
    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Record<string, unknown>;
    created.push(mapReminderRow(row));
  }
  return created;
}

// --- Bulk Task Editing ---

export function bulkUpdateTasks(
  db: DatabaseSync,
  input: {
    ids: string[];
    action: 'complete' | 'delete' | 'priority' | 'status' | 'category' | 'reschedule';
    priority?: TaskPriority;
    status?: TaskStatus;
    category?: string;
    dueDate?: string | null;
    dueTime?: string | null;
  }
): { affected: number } {
  const cleanIds = Array.from(new Set((input.ids || []).map((x) => String(x).trim()).filter(Boolean)));
  if (cleanIds.length === 0) return { affected: 0 };
  const ts = nowIso();
  let affected = 0;

  db.exec('BEGIN;');
  try {
    for (const id of cleanIds) {
      if (input.action === 'complete') {
        const r = db
          .prepare(`UPDATE tasks SET completed = 1, status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(ts, ts, id);
        affected += Number(r.changes);
      } else if (input.action === 'delete') {
        const r = db
          .prepare(`UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(ts, ts, id);
        if (Number(r.changes) > 0) {
          suppressRemindersForDeletedSource(db, 'task', id);
          affected += Number(r.changes);
        }
      } else if (input.action === 'priority' && input.priority) {
        const r = db
          .prepare(`UPDATE tasks SET priority = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(normalizeTaskPriority(input.priority), ts, id);
        affected += Number(r.changes);
      } else if (input.action === 'status' && input.status) {
        const st = normalizeTaskStatus(input.status);
        const comp = st === 'completed' ? 1 : 0;
        const r = db
          .prepare(`UPDATE tasks SET status = ?, completed = ?, completed_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(st, comp, comp ? ts : null, ts, id);
        affected += Number(r.changes);
      } else if (input.action === 'category' && input.category) {
        const r = db
          .prepare(`UPDATE tasks SET category = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(String(input.category).trim() || 'General', ts, id);
        affected += Number(r.changes);
      } else if (input.action === 'reschedule') {
        if (input.dueDate && !isStrictValidIsoDate(input.dueDate)) {
          throw new Error('Invalid YYYY-MM-DD dueDate for bulk reschedule');
        }
        if (input.dueTime && !isValidHHMM(input.dueTime)) {
          throw new Error('Invalid HH:MM dueTime for bulk reschedule');
        }
        const r = db
          .prepare(`UPDATE tasks SET due_date = ?, due_time = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
          .run(input.dueDate ?? null, input.dueTime ?? null, ts, id);
        affected += Number(r.changes);
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { affected };
}

// --- Event Occurrence Overrides (Recurring Event Single/Future/Series Edits) ---

export function upsertEventOccurrenceState(
  db: DatabaseSync,
  eventId: string,
  occurrenceKey: string,
  patch: {
    scheduledDate: string;
    effectiveDate: string;
    effectiveEndDate?: string | null;
    effectiveStartTime?: string | null;
    effectiveEndTime?: string | null;
    overrideName?: string | null;
    status: 'scheduled' | 'rescheduled' | 'cancelled';
  }
): void {
  const ts = nowIso();
  const existing = db
    .prepare('SELECT id FROM event_occurrences WHERE event_id = ? AND occurrence_key = ?')
    .get(eventId, occurrenceKey) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE event_occurrences
       SET effective_date = ?, effective_end_date = ?, effective_start_time = ?,
           effective_end_time = ?, override_name = ?, status = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      patch.effectiveDate,
      patch.effectiveEndDate ?? null,
      patch.effectiveStartTime ?? null,
      patch.effectiveEndTime ?? null,
      patch.overrideName ?? null,
      patch.status,
      ts,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO event_occurrences (
        id, event_id, occurrence_key, scheduled_date, effective_date, effective_end_date,
        effective_start_time, effective_end_time, override_name, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      eventId,
      occurrenceKey,
      patch.scheduledDate,
      patch.effectiveDate,
      patch.effectiveEndDate ?? null,
      patch.effectiveStartTime ?? null,
      patch.effectiveEndTime ?? null,
      patch.overrideName ?? null,
      patch.status,
      ts
    );
  }
}

// --- Scheduling Conflict Detection ---

export function checkEventConflicts(
  db: DatabaseSync,
  candidate: {
    id?: string | null;
    date: string;
    endDate?: string | null;
    startTime: string | null;
    endTime: string | null;
    allDay: boolean;
  }
): EventConflictCheckResult {
  const rows = db
    .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL')
    .all() as Array<Record<string, unknown>>;
  const events = rows.map(mapEventRow);
  return detectEventConflicts(candidate, events);
}

// --- Unified Calendar Range Projection (Single Authoritative Records, Zero Duplication) ---

export function getCalendarRangeFeed(
  db: DatabaseSync,
  opts: {
    startDate: string;
    endDate: string;
    includeTasks?: boolean;
    includeMilestones?: boolean;
    includeRevisions?: boolean;
    includeActivities?: boolean;
  }
): { items: CalendarOccurrenceProjection[]; events: CalendarEvent[] } {
  const startDate = isStrictValidIsoDate(opts.startDate) ? opts.startDate : todayLocalDate();
  const endDate = isStrictValidIsoDate(opts.endDate) ? opts.endDate : addDaysLocal(startDate, 31);

  const eventRows = db
    .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL ORDER BY date ASC, start_time ASC')
    .all() as Array<Record<string, unknown>>;
  const events = hydrateEventsWithMeta(db, eventRows.map(mapEventRow));

  // Batch load event_occurrences overrides
  const occMapByEvent = new Map<
    string,
    Map<
      string,
      {
        status: string;
        effectiveDate: string;
        effectiveEndDate: string | null;
        effectiveStartTime: string | null;
        effectiveEndTime: string | null;
        overrideName?: string | null;
      }
    >
  >();
  if (events.length > 0) {
    const occRows = db.prepare('SELECT * FROM event_occurrences').all() as Array<Record<string, unknown>>;
    for (const r of occRows) {
      const eid = String(r.event_id);
      if (!occMapByEvent.has(eid)) occMapByEvent.set(eid, new Map());
      occMapByEvent.get(eid)!.set(String(r.occurrence_key), {
        status: String(r.status || 'scheduled'),
        effectiveDate: String(r.effective_date),
        effectiveEndDate: r.effective_end_date ? String(r.effective_end_date) : null,
        effectiveStartTime: r.effective_start_time ? String(r.effective_start_time) : null,
        effectiveEndTime: r.effective_end_time ? String(r.effective_end_time) : null,
        overrideName: r.override_name ? String(r.override_name) : null,
      });
    }
  }

  const items: CalendarOccurrenceProjection[] = [];

  for (const ev of events) {
    const expanded = expandCalendarEventInRange(ev, startDate, endDate, occMapByEvent.get(ev.id));
    for (const inst of expanded) {
      items.push({
        occurrenceId: `event:${inst.eventId}:${inst.occurrenceKey}`,
        sourceType: 'event',
        sourceId: inst.eventId,
        occurrenceKey: inst.occurrenceKey,
        title: inst.event.name,
        date: inst.date,
        endDate: inst.endDate,
        startTime: inst.startTime,
        endTime: inst.endTime,
        allDay: inst.allDay,
        multiDay: inst.multiDay,
        category: inst.event.category || 'Other',
        color: inst.event.color || getEventCategoryColor(inst.event.category, null),
        description: inst.event.description || '',
        location: inst.event.location || '',
        link: inst.event.link || '',
        isRecurring: (inst.event.recurrence || 'once') !== 'once',
        event: inst.event,
      });
    }
  }

  // Project Task Deadlines (authoritative `tasks` rows — never duplicated!)
  if (opts.includeTasks !== false) {
    const taskRows = db
      .prepare('SELECT * FROM tasks WHERE deleted_at IS NULL AND due_date IS NOT NULL')
      .all() as Array<Record<string, unknown>>;
    const hydratedTasks = hydrateTasksWithMeta(db, taskRows.map(mapTaskRow));
    const now = new Date();
    for (const t of hydratedTasks) {
      if (!t.dueDate) continue;
      if (t.dueDate < startDate || t.dueDate > endDate) continue;
      const status = normalizeTaskStatus(t.status, t.completed);
      const isDone = status === 'completed' || status === 'cancelled';
      const overdue = isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, isDone, now);
      items.push({
        occurrenceId: `task:${t.id}:${t.dueDate}`,
        sourceType: 'task',
        sourceId: t.id,
        title: t.title,
        date: t.dueDate,
        endDate: t.dueDate,
        startTime: t.allDay ? null : t.dueTime || null,
        endTime: null,
        allDay: Boolean(t.allDay || !t.dueTime),
        multiDay: false,
        category: t.category || 'General',
        color: overdue ? '#EF4444' : t.priority === 'critical' ? '#EF4444' : t.priority === 'high' ? '#F97316' : '#3B82F6',
        description: t.description || '',
        priority: t.priority,
        status,
        completed: t.completed,
        isRecurring: (t.recurrence || 'once') !== 'once',
        isOverdue: overdue,
        task: t,
      });
    }
  }

  // Project Project Milestones / Target Dates
  if (opts.includeMilestones !== false) {
    const projRows = db
      .prepare('SELECT id, title, category, status, target_date, objective FROM projects WHERE deleted_at IS NULL AND target_date IS NOT NULL')
      .all() as Array<Record<string, unknown>>;
    for (const p of projRows) {
      const td = String(p.target_date || '');
      if (!isStrictValidIsoDate(td) || td < startDate || td > endDate) continue;
      items.push({
        occurrenceId: `milestone:${String(p.id)}:${td}`,
        sourceType: 'milestone',
        sourceId: String(p.id),
        title: `Milestone: ${String(p.title)}`,
        date: td,
        endDate: td,
        startTime: null,
        endTime: null,
        allDay: true,
        multiDay: false,
        category: String(p.category || 'Project'),
        color: '#0EA5E9',
        description: String(p.objective || ''),
        status: String(p.status || ''),
      });
    }
  }

  // Project Revision Schedules
  if (opts.includeRevisions) {
    const revRows = db
      .prepare('SELECT id, topic_name, subject_name, scope, occurrences_json FROM revision_plans WHERE deleted_at IS NULL')
      .all() as Array<Record<string, unknown>>;
    for (const r of revRows) {
      let occs: Array<{ index: number; scheduledDate: string; completed?: boolean }> = [];
      try {
        occs = JSON.parse(String(r.occurrences_json || '[]'));
      } catch {
        occs = [];
      }
      for (const occ of occs) {
        if (!occ.scheduledDate || occ.scheduledDate < startDate || occ.scheduledDate > endDate) continue;
        items.push({
          occurrenceId: `revision:${String(r.id)}:${occ.index}`,
          sourceType: 'revision',
          sourceId: String(r.id),
          title: `Revise: ${String(r.topic_name)} (#${occ.index})`,
          date: occ.scheduledDate,
          endDate: occ.scheduledDate,
          startTime: null,
          endTime: null,
          allDay: true,
          multiDay: false,
          category: String(r.subject_name || r.scope || 'Revision'),
          color: '#8B5CF6',
          description: '',
          completed: Boolean(occ.completed),
        });
      }
    }
  }

  // Optional Planner Activities
  if (opts.includeActivities) {
    const actRows = db
      .prepare('SELECT * FROM planner_activities WHERE deleted_at IS NULL AND date IS NOT NULL AND date >= ? AND date <= ?')
      .all(startDate, endDate) as Array<Record<string, unknown>>;
    for (const a of actRows) {
      const d = String(a.date);
      items.push({
        occurrenceId: `activity:${String(a.id)}`,
        sourceType: 'activity',
        sourceId: String(a.id),
        title: String(a.title),
        date: d,
        endDate: d,
        startTime: a.start_time ? String(a.start_time) : null,
        endTime: a.end_time ? String(a.end_time) : null,
        allDay: !a.start_time,
        multiDay: false,
        category: String(a.category || 'Study'),
        color: '#14B8A6',
        description: String(a.description || a.notes || ''),
        status: String(a.state || 'planned'),
        completed: String(a.state) === 'completed',
      });
    }
  }

  items.sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
  });

  return { items, events };
}

// --- ICS Export & Import ---

export function buildIcsExport(db: DatabaseSync, selectedIds?: string[]): string {
  let rows: Array<Record<string, unknown>>;
  if (selectedIds && selectedIds.length > 0) {
    const cleanIds = selectedIds.map((x) => String(x).trim()).filter(Boolean);
    const ph = cleanIds.map(() => '?').join(',');
    rows = db
      .prepare(`SELECT * FROM calendar_events WHERE deleted_at IS NULL AND id IN (${ph}) ORDER BY date ASC, start_time ASC`)
      .all(...cleanIds) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL ORDER BY date ASC, start_time ASC')
      .all() as Array<Record<string, unknown>>;
  }
  return exportEventsToIcs(rows.map(mapEventRow));
}

export function previewIcsImport(db: DatabaseSync, icsText: string): IcsParseResult {
  const existing = (
    db.prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>
  ).map(mapEventRow);
  return parseIcsContent(icsText, existing);
}

export function commitIcsImport(
  db: DatabaseSync,
  eventsToImport: ParsedIcsEvent[],
  opts?: { skipDuplicates?: boolean }
): { importedCount: number; skippedCount: number; createdIds: string[] } {
  const skipDuplicates = opts?.skipDuplicates !== false;
  const existing = (
    db.prepare('SELECT * FROM calendar_events WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>
  ).map(mapEventRow);
  const existingUids = new Set(existing.map((e) => e.icsUid).filter(Boolean));
  const existingSigs = new Set(
    existing.map((e) => `${e.name.trim().toLowerCase()}|${e.date}|${e.startTime || 'allday'}`)
  );

  let importedCount = 0;
  let skippedCount = 0;
  const createdIds: string[] = [];
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    const insertStmt = db.prepare(
      `INSERT INTO calendar_events (
        id, name, date, end_date, start_time, end_time, all_day, multi_day,
        category, color, location, description, notes, link,
        recurrence, recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
        ics_uid, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    );

    for (const ev of eventsToImport) {
      const name = String(ev.name || '').trim();
      if (!name || !isStrictValidIsoDate(ev.date)) {
        skippedCount++;
        continue;
      }
      const sig = `${name.toLowerCase()}|${ev.date}|${ev.allDay ? 'allday' : ev.startTime || 'allday'}`;
      if (skipDuplicates && ((ev.uid && existingUids.has(ev.uid)) || existingSigs.has(sig))) {
        skippedCount++;
        continue;
      }
      const id = newId();
      const safeLink = sanitizeOptionalUrl(ev.link);
      const endDate = ev.endDate && isStrictValidIsoDate(ev.endDate) && ev.endDate >= ev.date ? ev.endDate : null;
      const multiDay = Boolean(ev.multiDay || (endDate && endDate > ev.date));
      const category = String(ev.category || 'Other').trim() || 'Other';
      insertStmt.run(
        id,
        name,
        ev.date,
        endDate,
        ev.allDay ? null : ev.startTime && isValidHHMM(ev.startTime) ? ev.startTime : null,
        ev.allDay ? null : ev.endTime && isValidHHMM(ev.endTime) ? ev.endTime : null,
        ev.allDay ? 1 : 0,
        multiDay ? 1 : 0,
        category,
        getEventCategoryColor(category, null),
        String(ev.location || ''),
        String(ev.description || ''),
        safeLink,
        ev.recurrence || 'once',
        ev.recurrenceConfig ? JSON.stringify(ev.recurrenceConfig) : null,
        ev.repeatEndType || 'never',
        ev.repeatEndDate && isStrictValidIsoDate(ev.repeatEndDate) ? ev.repeatEndDate : null,
        ev.repeatEndCount ?? null,
        ev.uid || null,
        ts,
        ts
      );
      if (ev.uid) existingUids.add(ev.uid);
      existingSigs.add(sig);
      createdIds.push(id);
      importedCount++;
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { importedCount, skippedCount, createdIds };
}

// --- Saved Planning Filters ---

export function listSavedPlanningFilters(db: DatabaseSync, scope?: 'tasks' | 'events'): SavedPlanningFilter[] {
  const rows = scope
    ? (db
        .prepare('SELECT * FROM saved_planning_filters WHERE scope = ? ORDER BY created_at DESC')
        .all(scope) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM saved_planning_filters ORDER BY created_at DESC').all() as Array<Record<string, unknown>>);

  return rows.map((r) => {
    let filter: Record<string, unknown> = {};
    try {
      filter = JSON.parse(String(r.filter_json || '{}'));
    } catch {
      filter = {};
    }
    return {
      id: String(r.id),
      name: String(r.name),
      scope: r.scope === 'events' ? 'events' : 'tasks',
      filter,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });
}

export function createSavedPlanningFilter(
  db: DatabaseSync,
  input: { name: string; scope: 'tasks' | 'events'; filter: Record<string, unknown> }
): SavedPlanningFilter {
  const cleanName = String(input.name || '').trim();
  if (!cleanName) throw new Error('Filter name is required');
  const scope = input.scope === 'events' ? 'events' : 'tasks';
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO saved_planning_filters (id, name, scope, filter_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, cleanName, scope, JSON.stringify(input.filter || {}), ts, ts);
  return { id, name: cleanName, scope, filter: input.filter || {}, createdAt: ts, updatedAt: ts };
}

export function deleteSavedPlanningFilter(db: DatabaseSync, id: string): boolean {
  const res = db.prepare('DELETE FROM saved_planning_filters WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// --- Daily Planning Dashboard Aggregation ---

export interface DailyFreeSlot {
  startTime: string;
  endTime: string;
  durationMin: number;
}

export function getDailyPlanningSnapshot(db: DatabaseSync, targetDate?: string) {
  const date = targetDate && isStrictValidIsoDate(targetDate) ? targetDate : todayLocalDate();
  const upcomingEnd = addDaysLocal(date, 7);

  const feed = getCalendarRangeFeed(db, {
    startDate: date,
    endDate: date,
    includeTasks: true,
    includeMilestones: true,
    includeRevisions: true,
    includeActivities: true,
  });

  const todayEvents = feed.items.filter((i) => i.sourceType === 'event');
  const todayActivities = feed.items.filter((i) => i.sourceType === 'activity');
  const todayMilestones = feed.items.filter((i) => i.sourceType === 'milestone');
  const todayRevisions = feed.items.filter((i) => i.sourceType === 'revision');

  const allTasks = hydrateTasksWithMeta(
    db,
    (db.prepare('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY completed ASC, due_date ASC').all() as Array<
      Record<string, unknown>
    >).map(mapTaskRow)
  );
  const now = new Date();
  const todayTasks = allTasks.filter((t) => {
    const st = normalizeTaskStatus(t.status, t.completed);
    if (st === 'cancelled') return false;
    return t.dueDate === date || t.startDate === date || (!t.completed && isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, false, now));
  });
  const upcomingDeadlines = allTasks
    .filter((t) => !t.completed && t.status !== 'cancelled' && t.dueDate && t.dueDate > date && t.dueDate <= upcomingEnd)
    .slice(0, 12);

  const todayReminders = (
    db
      .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL AND enabled = 1 AND date <= ? ORDER BY time ASC LIMIT 40')
      .all(date) as Array<Record<string, unknown>>
  )
    .map(mapReminderRow)
    .filter((r) => r.date === date || r.recurrence !== 'once');

  const upcomingMilestones = (
    db
      .prepare(
        `SELECT id, title, category, status, target_date FROM projects
         WHERE deleted_at IS NULL AND target_date IS NOT NULL AND target_date >= ? AND target_date <= ?
         ORDER BY target_date ASC`
      )
      .all(date, addDaysLocal(date, 30)) as Array<Record<string, unknown>>
  ).map((p) => ({
    id: String(p.id),
    title: String(p.title),
    category: String(p.category || 'Project'),
    status: String(p.status || ''),
    targetDate: String(p.target_date),
  }));

  // Compute available unscheduled time blocks between 07:00 and 22:00
  const busy: Array<{ start: number; end: number }> = [];
  for (const item of [...todayEvents, ...todayActivities]) {
    if (item.allDay || !item.startTime) continue;
    const s = timeToMinutes(item.startTime);
    const e = item.endTime ? Math.max(s + 15, timeToMinutes(item.endTime)) : Math.min(1440, s + 60);
    busy.push({ start: Math.max(7 * 60, s), end: Math.min(22 * 60, e) });
  }
  busy.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of busy) {
    if (iv.end <= iv.start) continue;
    if (merged.length === 0 || iv.start > merged[merged.length - 1].end) merged.push({ ...iv });
    else merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, iv.end);
  }

  const freeSlots: DailyFreeSlot[] = [];
  let cursor = 7 * 60;
  for (const b of merged) {
    if (b.start - cursor >= 30) {
      freeSlots.push({ startTime: minutesToTime(cursor), endTime: minutesToTime(b.start), durationMin: b.start - cursor });
    }
    cursor = Math.max(cursor, b.end);
  }
  if (22 * 60 - cursor >= 30) {
    freeSlots.push({ startTime: minutesToTime(cursor), endTime: minutesToTime(22 * 60), durationMin: 22 * 60 - cursor });
  }

  const totalScheduledMin = merged.reduce((acc, b) => acc + (b.end - b.start), 0);
  const totalFreeMin = freeSlots.reduce((acc, f) => acc + f.durationMin, 0);

  return {
    date,
    todayTasks,
    todayEvents,
    todayReminders,
    upcomingDeadlines,
    todayStudySessions: todayActivities,
    todayRevisions,
    todayMilestones,
    upcomingMilestones,
    freeSlots,
    totalScheduledMin,
    totalFreeMin,
  };
}
