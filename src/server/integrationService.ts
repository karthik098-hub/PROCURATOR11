import type { DatabaseSync } from 'node:sqlite';
import {
  addDaysLocal,
  minutesToTime,
  timeToMinutes,
  todayLocalDate,
} from '../shared/domainLogic';
import {
  computeSeriesProgressAndStreaks,
  describeRecurrence,
  generateReminderOccurrenceSlots,
  isWithinQuietHours,
  normalizeNotificationConfig,
  normalizeRecurrenceConfig,
  prioritySortWeight,
  taskToRecurrenceShape,
  type EvaluableOccurrenceState,
  type ReminderSlot,
} from '../shared/reminderEngine';
import type {
  EntityLinkRecord,
  LinkableEntityType,
  ModuleId,
  ReminderDeliveryRecord,
  ReminderItem,
  ReminderMissedPolicy,
  ReminderOccurrenceItem,
  ReminderOccurrenceStatus,
  ReminderPriority,
  ReminderRecurrenceConfig,
  ReminderSeriesSummary,
  TaskItem,
  TaskOccurrenceItem,
  TaskOccurrenceStatus,
  TaskSeriesSummary,
} from '../shared/types';
import { newId, nowIso } from './db';

const VALID_MISSED_POLICIES = new Set<ReminderMissedPolicy>([
  'skip',
  'deliver_most_recent',
  'summarize',
  'deliver_once',
  'deliver_all',
  'mark_missed',
]);

export function normalizeMissedPolicy(raw: unknown, fallback: ReminderMissedPolicy = 'mark_missed'): ReminderMissedPolicy {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return VALID_MISSED_POLICIES.has(s as ReminderMissedPolicy) ? (s as ReminderMissedPolicy) : fallback;
}

export const ALLOWED_LINKABLE_TYPES = new Set<LinkableEntityType>([
  'note',
  'task',
  'event',
  'activity',
  'project',
  'subject',
  'unit',
  'future_plan',
  'revision',
  'learning_item',
  'inventory_item',
  'file',
  'bloc_chart',
  'bloc_block',
]);

export const REMINDER_SOURCE_TYPES = new Set([
  'task',
  'event',
  'activity',
  'revision',
  'timetable_occurrence',
  'project',
  'subject',
  'note',
]);

const pad2 = (n: number) => String(n).padStart(2, '0');

export function isValidLocalDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function isValidHHMM(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const m = /^(\d{2}):(\d{2})$/.exec(val.trim());
  if (!m) return false;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h <= 23 && min >= 0 && min <= 59;
}

/**
 * Shift a local date + HH:MM time by offsetMinutes (negative = earlier, positive = later),
 * handling midnight and month boundaries accurately using local calendar math.
 */
export function shiftDateTimeMinutes(
  dateStr: string,
  timeStr: string,
  offsetMinutes: number
): { date: string; time: string } {
  const baseMin = timeToMinutes(timeStr);
  const total = baseMin + Math.round(offsetMinutes);
  const dayDelta = Math.floor(total / 1440);
  const remMin = ((total % 1440) + 1440) % 1440;
  return {
    date: dayDelta === 0 ? dateStr : addDaysLocal(dateStr, dayDelta),
    time: minutesToTime(remMin),
  };
}

/**
 * Convert a local YYYY-MM-DD + HH:MM pair into a comparable millisecond timestamp
 * in the server's local timezone (matching todayLocalDate).
 */
export function localDateTimeToMs(dateStr: string, timeStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0).getTime();
}

export function mapReminderRow(r: Record<string, unknown>): ReminderItem {
  let recurrenceConfig: ReminderRecurrenceConfig | null = null;
  if (r.recurrence_config_json) {
    try {
      recurrenceConfig = JSON.parse(String(r.recurrence_config_json)) as ReminderRecurrenceConfig;
    } catch {
      recurrenceConfig = null;
    }
  }

  let notificationConfig = null;
  if (r.notification_config_json) {
    try {
      notificationConfig = JSON.parse(String(r.notification_config_json));
    } catch {
      notificationConfig = null;
    }
  }

  const linkedTaskId = r.linked_task_id
    ? String(r.linked_task_id)
    : r.source_type === 'task' && r.source_id
    ? String(r.source_id)
    : null;

  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description || ''),
    category: String(r.category || 'Personal'),
    color: String(r.color || ''),
    priority: (r.priority ? String(r.priority) : 'normal') as ReminderItem['priority'],
    date: String(r.date),
    time: String(r.time),
    recurrence: String(r.recurrence) as ReminderItem['recurrence'],
    recurrenceConfig,
    repeatEndType: (r.repeat_end_type ? String(r.repeat_end_type) : 'never') as ReminderItem['repeatEndType'],
    repeatEndDate: r.repeat_end_date ? String(r.repeat_end_date) : null,
    repeatEndCount: r.repeat_end_count !== null && r.repeat_end_count !== undefined ? Number(r.repeat_end_count) : null,
    notificationConfig,
    activeStartHour: Number(r.active_start_hour ?? 8),
    activeEndHour: Number(r.active_end_hour ?? 22),
    intervalHours: Number(r.interval_hours ?? 1),
    enabled: Boolean(r.enabled),
    paused: Boolean(r.paused),
    snoozedUntil: r.snoozed_until ? String(r.snoozed_until) : null,
    lastDismissedDate: r.last_dismissed_date ? String(r.last_dismissed_date) : null,
    linkedTaskId,
    isTaskLinked: Boolean(linkedTaskId),
    sourceType: (r.source_type ? String(r.source_type) : null) as ReminderItem['sourceType'],
    sourceId: r.source_id ? String(r.source_id) : null,
    sourceOccurrenceId: r.source_occurrence_id ? String(r.source_occurrence_id) : null,
    timingMode: r.timing_mode === 'relative' ? 'relative' : 'fixed',
    offsetMinutes: r.offset_minutes !== null && r.offset_minutes !== undefined ? Number(r.offset_minutes) : null,
    cancelOnComplete: r.cancel_on_complete === undefined ? true : Boolean(r.cancel_on_complete),
    missedPolicy: normalizeMissedPolicy(r.missed_policy, 'mark_missed'),
    suppressedReason: r.suppressed_reason ? String(r.suppressed_reason) : null,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function mapTaskRow(r: Record<string, unknown>): TaskItem {
  let recurrenceConfig: ReminderRecurrenceConfig | null = null;
  if (r.recurrence_config_json) {
    try {
      recurrenceConfig = JSON.parse(String(r.recurrence_config_json)) as ReminderRecurrenceConfig;
    } catch {
      recurrenceConfig = null;
    }
  }
  let importantLinks: Array<{ label: string; url: string }> = [];
  if (r.important_links_json) {
    try {
      const parsed = JSON.parse(String(r.important_links_json));
      if (Array.isArray(parsed)) {
        importantLinks = parsed
          .filter((x) => x && typeof x.url === 'string')
          .map((x) => ({ label: String(x.label || x.url), url: String(x.url) }));
      }
    } catch {
      importantLinks = [];
    }
  }
  const completed = Boolean(r.completed);
  const rawStatus = r.status ? String(r.status) : '';
  const status = (
    rawStatus === 'not_started' ||
    rawStatus === 'in_progress' ||
    rawStatus === 'on_hold' ||
    rawStatus === 'completed' ||
    rawStatus === 'cancelled'
      ? rawStatus
      : completed
      ? 'completed'
      : 'not_started'
  ) as TaskItem['status'];

  const rawPriority = String(r.priority || 'medium').toLowerCase();
  const priority = (
    rawPriority === 'critical' ||
    rawPriority === 'high' ||
    rawPriority === 'medium' ||
    rawPriority === 'low' ||
    rawPriority === 'optional'
      ? rawPriority
      : 'medium'
  ) as TaskItem['priority'];

  return {
    id: String(r.id),
    title: String(r.title),
    description: String(r.description || ''),
    priority,
    status,
    startDate: r.start_date ? String(r.start_date) : null,
    startTime: r.start_time ? String(r.start_time) : null,
    dueDate: r.due_date ? String(r.due_date) : null,
    dueTime: r.due_time ? String(r.due_time) : null,
    allDay: Boolean(r.all_day),
    completed: completed || status === 'completed',
    completedAt: r.completed_at ? String(r.completed_at) : null,
    linkedModule: r.linked_module ? String(r.linked_module) : null,
    linkedEntityId: r.linked_entity_id ? String(r.linked_entity_id) : null,
    relatedSubjectId: r.related_subject_id ? String(r.related_subject_id) : null,
    relatedProjectId: r.related_project_id ? String(r.related_project_id) : null,
    relatedEventId: r.related_event_id ? String(r.related_event_id) : null,
    recurrence: (r.recurrence ? String(r.recurrence) : 'once') as TaskItem['recurrence'],
    recurrenceConfig,
    repeatEndType: (r.repeat_end_type ? String(r.repeat_end_type) : 'never') as TaskItem['repeatEndType'],
    repeatEndDate: r.repeat_end_date ? String(r.repeat_end_date) : null,
    repeatEndCount:
      r.repeat_end_count !== null && r.repeat_end_count !== undefined ? Number(r.repeat_end_count) : null,
    paused: Boolean(r.paused),
    targetDurationMin:
      r.target_duration_min !== null && r.target_duration_min !== undefined ? Number(r.target_duration_min) : null,
    category: r.category ? String(r.category) : 'General',
    categoryId: r.category_id ? String(r.category_id) : null,
    subcategory: r.subcategory ? String(r.subcategory) : '',
    notes: r.notes ? String(r.notes) : '',
    importantLinks,
    autoCompleteOnSubtasks: Boolean(r.auto_complete_on_subtasks),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

// --- IDEMPOTENCY KEYS ---

export function getIdempotentResponse(
  db: DatabaseSync,
  key: string | null | undefined,
  endpoint: string
): { statusCode: number; payload: unknown } | null {
  const cleanKey = typeof key === 'string' ? key.trim() : '';
  if (!cleanKey) return null;
  const row = db
    .prepare('SELECT endpoint, status_code, response_json FROM idempotency_keys WHERE key = ?')
    .get(cleanKey) as { endpoint: string; status_code: number; response_json: string } | undefined;
  if (!row || row.endpoint !== endpoint) return null;
  try {
    return { statusCode: Number(row.status_code), payload: JSON.parse(row.response_json) };
  } catch {
    return null;
  }
}

export function saveIdempotentResponse(
  db: DatabaseSync,
  key: string | null | undefined,
  endpoint: string,
  statusCode: number,
  payload: unknown
): void {
  const cleanKey = typeof key === 'string' ? key.trim() : '';
  if (!cleanKey) return;
  db.prepare(
    `INSERT OR IGNORE INTO idempotency_keys (key, endpoint, status_code, response_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(cleanKey, endpoint, statusCode, JSON.stringify(payload), nowIso());
}

// --- SAFE NOTES VAULT ISOLATION CHECK ---

export function isVaultEntityId(db: DatabaseSync, id: string): boolean {
  if (!id) return false;
  const inNotes = db.prepare('SELECT 1 FROM safe_notes WHERE id = ?').get(id);
  if (inNotes) return true;
  const inFolders = db.prepare('SELECT 1 FROM safe_note_folders WHERE id = ?').get(id);
  if (inFolders) return true;
  const inAtt = db.prepare('SELECT 1 FROM safe_note_attachments WHERE id = ?').get(id);
  return Boolean(inAtt);
}

// --- CANONICAL ENTITY RESOLUTION BY ID ---

export interface ResolvedEntityInfo {
  title: string;
  subtitle?: string;
  moduleId: ModuleId;
  status: 'active' | 'deleted' | 'missing';
}

export function resolveEntityById(
  db: DatabaseSync,
  entityType: LinkableEntityType,
  entityId: string
): ResolvedEntityInfo {
  // Never resolve Safe Notes vault records through ordinary entity resolution
  if (isVaultEntityId(db, entityId)) {
    return { title: 'Protected item', moduleId: 'notes', status: 'missing' };
  }

  switch (entityType) {
    case 'note': {
      const r = db.prepare('SELECT title, deleted_at FROM notes WHERE id = ?').get(entityId) as
        | { title: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable note', moduleId: 'notes', status: 'missing' };
      return {
        title: r.title,
        subtitle: 'General Note',
        moduleId: 'notes',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'task': {
      const r = db.prepare('SELECT title, completed, due_date, deleted_at FROM tasks WHERE id = ?').get(entityId) as
        | { title: string; completed: number; due_date: string | null; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable task', moduleId: 'home', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.completed ? 'Completed task' : r.due_date ? `Due ${r.due_date}` : 'Task',
        moduleId: 'home',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'event': {
      const r = db.prepare('SELECT name, date, start_time, deleted_at FROM calendar_events WHERE id = ?').get(entityId) as
        | { name: string; date: string; start_time: string | null; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable event', moduleId: 'home', status: 'missing' };
      return {
        title: r.name,
        subtitle: r.start_time ? `${r.date} · ${r.start_time}` : r.date,
        moduleId: 'home',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'activity': {
      const r = db.prepare('SELECT title, date, start_time, deleted_at FROM planner_activities WHERE id = ?').get(entityId) as
        | { title: string; date: string | null; start_time: string | null; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable activity', moduleId: 'planner', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.date ? `${r.date}${r.start_time ? ` · ${r.start_time}` : ''}` : 'Unscheduled',
        moduleId: 'planner',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'project': {
      const r = db.prepare('SELECT title, status, deleted_at FROM projects WHERE id = ?').get(entityId) as
        | { title: string; status: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable project', moduleId: 'projects', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.status,
        moduleId: 'projects',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'subject': {
      const r = db
        .prepare(
          `SELECT a.name, a.scope, a.semester_number, a.deleted_at,
                  s.name as section_name, g.name as group_name
           FROM academic_subjects a
           LEFT JOIN study_sections s ON s.id = a.section_id
           LEFT JOIN study_groups g ON g.id = a.group_id
           WHERE a.id = ?`
        )
        .get(entityId) as
        | {
            name: string;
            scope: string;
            semester_number: number | null;
            deleted_at: string | null;
            section_name: string | null;
            group_name: string | null;
          }
        | undefined;
      if (!r) return { title: 'Unavailable subject', moduleId: 'study-hub', status: 'missing' };
      const secName = r.section_name || (r.scope === 'gate' ? 'GATE' : 'Semester');
      const subLabel = r.group_name
        ? `${secName} · ${r.group_name}`
        : r.semester_number
        ? `${secName} · Sem ${r.semester_number}`
        : secName;
      return {
        title: r.name,
        subtitle: subLabel,
        moduleId: 'study-hub',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'unit': {
      const r = db
        .prepare(
          `SELECT u.title, u.deleted_at as unit_deleted_at, s.name as subject_name, s.deleted_at as subj_deleted_at
           FROM academic_units u
           LEFT JOIN academic_subjects s ON s.id = u.subject_id WHERE u.id = ?`
        )
        .get(entityId) as
        | { title: string; unit_deleted_at: string | null; subject_name: string | null; subj_deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable unit/topic', moduleId: 'study-hub', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.subject_name ? `Unit · ${r.subject_name}` : 'Unit',
        moduleId: 'study-hub',
        status: r.unit_deleted_at || r.subj_deleted_at ? 'deleted' : 'active',
      };
    }
    case 'future_plan': {
      const r = db.prepare('SELECT title, horizon_key, deleted_at FROM future_plans WHERE id = ?').get(entityId) as
        | { title: string; horizon_key: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable plan', moduleId: 'future-plans', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.horizon_key,
        moduleId: 'future-plans',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'revision': {
      const r = db.prepare('SELECT topic_name, subject_name, deleted_at FROM revision_plans WHERE id = ?').get(entityId) as
        | { topic_name: string; subject_name: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable revision', moduleId: 'revision-review', status: 'missing' };
      return {
        title: r.topic_name,
        subtitle: r.subject_name || 'Revision Plan',
        moduleId: 'revision-review',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'learning_item': {
      const r = db.prepare('SELECT title, category, deleted_at FROM learning_items WHERE id = ?').get(entityId) as
        | { title: string; category: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable learning item', moduleId: 'other-skills', status: 'missing' };
      return {
        title: r.title,
        subtitle: r.category,
        moduleId: 'other-skills',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'inventory_item': {
      const r = db
        .prepare('SELECT name, category, model_type, deleted_at FROM inventory_items WHERE id = ?')
        .get(entityId) as
        | { name: string; category: string; model_type: string | null; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable component', moduleId: 'tools-components', status: 'missing' };
      return {
        title: r.name,
        subtitle: r.model_type ? `${r.category} · ${r.model_type}` : r.category,
        moduleId: 'tools-components',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'file': {
      const r = db.prepare('SELECT display_name, owner_type, category, deleted_at FROM managed_files WHERE id = ?').get(entityId) as
        | { display_name: string; owner_type: string; category: string; deleted_at: string | null }
        | undefined;
      if (!r) return { title: 'Unavailable file', moduleId: 'study-hub', status: 'missing' };
      return {
        title: r.display_name,
        subtitle: `File · ${r.category}`,
        moduleId: r.owner_type.includes('project') ? 'projects' : 'study-hub',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'bloc_chart': {
      const r = db
        .prepare(
          `SELECT c.title, c.block_count, c.edge_count, c.deleted_at, f.name as folder_name
           FROM bloc_charts c
           LEFT JOIN bloc_folders f ON f.id = c.folder_id AND f.deleted_at IS NULL
           WHERE c.id = ?`
        )
        .get(entityId) as
        | {
            title: string;
            block_count: number;
            edge_count: number;
            deleted_at: string | null;
            folder_name: string | null;
          }
        | undefined;
      if (!r) return { title: 'Unavailable chart', moduleId: 'bloc', status: 'missing' };
      return {
        title: r.title || 'Untitled Chart',
        subtitle: r.folder_name
          ? `Bloc · ${r.folder_name}`
          : `Bloc · ${Number(r.block_count || 0)} blocks`,
        moduleId: 'bloc',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
    case 'bloc_block': {
      const sepIdx = entityId.indexOf('::');
      const chartId = sepIdx >= 0 ? entityId.slice(0, sepIdx) : entityId;
      const blockId = sepIdx >= 0 ? entityId.slice(sepIdx + 2) : '';
      const r = db
        .prepare('SELECT title, document_json, deleted_at FROM bloc_charts WHERE id = ?')
        .get(chartId) as { title: string; document_json: string; deleted_at: string | null } | undefined;
      if (!r) return { title: 'Unavailable block', moduleId: 'bloc', status: 'missing' };
      let blockTitle = 'Block';
      let found = false;
      try {
        const doc = JSON.parse(r.document_json || '{}') as { blocks?: Array<{ id: string; title?: string }> };
        const blk = Array.isArray(doc.blocks) ? doc.blocks.find((b) => b.id === blockId) : undefined;
        if (blk) {
          blockTitle = String(blk.title || 'Untitled Block');
          found = true;
        }
      } catch {
        found = false;
      }
      if (!found && !r.deleted_at) {
        return {
          title: 'Unavailable block',
          subtitle: `Bloc · ${r.title}`,
          moduleId: 'bloc',
          status: 'missing',
        };
      }
      return {
        title: blockTitle,
        subtitle: `Block in ${r.title || 'Untitled Chart'}`,
        moduleId: 'bloc',
        status: r.deleted_at ? 'deleted' : 'active',
      };
    }
  }
}

export function getLinksForEntity(
  db: DatabaseSync,
  entityType: LinkableEntityType,
  entityId: string
): EntityLinkRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM entity_links
       WHERE (source_type = ? AND source_id = ?) OR (target_type = ? AND target_id = ?)
       ORDER BY created_at DESC`
    )
    .all(entityType, entityId, entityType, entityId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const isOutgoing = String(r.source_type) === entityType && String(r.source_id) === entityId;
    const peerType = (isOutgoing ? String(r.target_type) : String(r.source_type)) as LinkableEntityType;
    const peerId = isOutgoing ? String(r.target_id) : String(r.source_id);
    const resolved = resolveEntityById(db, peerType, peerId);
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(String(r.metadata_json || '{}')) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
    return {
      id: String(r.id),
      sourceType: String(r.source_type) as LinkableEntityType,
      sourceId: String(r.source_id),
      targetType: String(r.target_type) as LinkableEntityType,
      targetId: String(r.target_id),
      relation: String(r.relation || 'reference'),
      metadata,
      createdAt: String(r.created_at),
      peerType,
      peerId,
      peerTitle: resolved.title,
      peerSubtitle: resolved.subtitle,
      peerModuleId: resolved.moduleId,
      peerStatus: resolved.status,
      direction: isOutgoing ? 'outgoing' : 'incoming',
    };
  });
}

export function createEntityLink(
  db: DatabaseSync,
  opts: {
    sourceType: LinkableEntityType;
    sourceId: string;
    targetType: LinkableEntityType;
    targetId: string;
    relation?: string;
    metadata?: Record<string, unknown>;
  }
): { ok: true; link: EntityLinkRecord; created: boolean } | { ok: false; status: number; error: string; message: string } {
  const { sourceType, sourceId, targetType, targetId, relation = 'reference', metadata = {} } = opts;

  if (!ALLOWED_LINKABLE_TYPES.has(sourceType) || !ALLOWED_LINKABLE_TYPES.has(targetType)) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Invalid sourceType or targetType' };
  }
  if (!sourceId || !targetId) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'sourceId and targetId are required' };
  }
  if (sourceType === targetType && sourceId === targetId) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Cannot link an entity to itself' };
  }
  // Enforce strict Safe Notes isolation: ordinary entity_links must NEVER point to encrypted vault IDs
  if (isVaultEntityId(db, sourceId) || isVaultEntityId(db, targetId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes vault items cannot be linked into ordinary workspace links.',
    };
  }

  const srcInfo = resolveEntityById(db, sourceType, sourceId);
  const tgtInfo = resolveEntityById(db, targetType, targetId);
  if (srcInfo.status !== 'active' || tgtInfo.status !== 'active') {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Both linked entities must exist and be active' };
  }

  // Check for existing link in either direction with same relation
  const existing = db
    .prepare(
      `SELECT * FROM entity_links
       WHERE ((source_type = ? AND source_id = ? AND target_type = ? AND target_id = ?)
          OR  (source_type = ? AND source_id = ? AND target_type = ? AND target_id = ?))
         AND relation = ?`
    )
    .get(sourceType, sourceId, targetType, targetId, targetType, targetId, sourceType, sourceId, relation) as
    | Record<string, unknown>
    | undefined;

  if (existing) {
    const hydrated = getLinksForEntity(db, sourceType, sourceId).find((l) => l.id === String(existing.id));
    if (hydrated) return { ok: true, link: hydrated, created: false };
  }

  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO entity_links (id, source_type, source_id, target_type, target_id, relation, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, sourceType, sourceId, targetType, targetId, relation, JSON.stringify(metadata), ts);

  if (sourceType === 'inventory_item' && targetType === 'note') {
    db.prepare(
      'INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)'
    ).run(id, sourceId, targetId, ts);
  } else if (sourceType === 'note' && targetType === 'inventory_item') {
    db.prepare(
      'INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)'
    ).run(id, targetId, sourceId, ts);
  }

  const hydrated = getLinksForEntity(db, sourceType, sourceId).find((l) => l.id === id)!;
  return { ok: true, link: hydrated, created: true };
}

// --- REMINDER LIFECYCLE & IDEMPOTENT DISPATCH ---

/**
 * Recalculate future relative reminders linked to a moved source (event, activity, task, or timetable occurrence).
 * Fixed-time reminders (timing_mode = 'fixed') remain completely untouched!
 */
export function syncRelativeRemindersForSource(
  db: DatabaseSync,
  sourceType: 'event' | 'activity' | 'task' | 'revision' | 'timetable_occurrence',
  sourceId: string,
  newDate: string | null,
  newTime: string | null,
  newTitle?: string,
  sourceOccurrenceId?: string | null
): number {
  const rows = sourceOccurrenceId
    ? (db
        .prepare(
          `SELECT * FROM reminders
           WHERE source_type = ? AND source_id = ? AND source_occurrence_id = ? AND deleted_at IS NULL`
        )
        .all(sourceType, sourceId, sourceOccurrenceId) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT * FROM reminders
           WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL`
        )
        .all(sourceType, sourceId) as Array<Record<string, unknown>>);

  let updatedCount = 0;
  for (const r of rows) {
    if (String(r.timing_mode || 'fixed') !== 'relative') continue;
    if (!newDate) {
      // Unscheduled source: disable relative reminder without deleting it
      db.prepare(`UPDATE reminders SET enabled = 0, suppressed_reason = 'source_unscheduled' WHERE id = ?`).run(
        String(r.id)
      );
      updatedCount++;
      continue;
    }
    const baseTime = newTime && isValidHHMM(newTime) ? newTime : String(r.time || '09:00');
    const offsetMin = Number(r.offset_minutes ?? 0);
    const shifted = shiftDateTimeMinutes(newDate, baseTime, offsetMin);
    const nextTitle = newTitle ? newTitle : String(r.title);
    db.prepare(
      `UPDATE reminders
       SET date = ?, time = ?, title = ?, snoozed_until = NULL, suppressed_reason = NULL
       WHERE id = ?`
    ).run(shifted.date, shifted.time, nextTitle, String(r.id));
    // Cancel obsolete pending delivery markers for the old slot if any
    db.prepare(
      `UPDATE reminder_deliveries SET status = 'cancelled' WHERE reminder_id = ? AND status = 'snoozed'`
    ).run(String(r.id));
    updatedCount++;
  }
  return updatedCount;
}

/**
 * When a task is completed or reopened:
 * - On complete: cancel/disable pending completion-dependent reminders (cancel_on_complete = 1); preserve independent reminders & history.
 * - On reopen: re-enable ONLY future eligible reminders (never re-triggering past-due overdue notifications).
 */
export function syncRemindersOnTaskCompletionChange(
  db: DatabaseSync,
  taskId: string,
  completed: boolean,
  nowMs: number = Date.now()
): { suppressed: number; reactivated: number } {
  const rows = db
    .prepare(
      `SELECT * FROM reminders
       WHERE (linked_task_id = ? OR (source_type = 'task' AND source_id = ?)) AND deleted_at IS NULL`
    )
    .all(taskId, taskId) as Array<Record<string, unknown>>;

  let suppressed = 0;
  let reactivated = 0;

  for (const r of rows) {
    const cancelOnComplete = r.cancel_on_complete === undefined ? true : Boolean(r.cancel_on_complete);
    if (!cancelOnComplete) continue;
    // Never disable recurring reminder series when a single task occurrence is toggled
    if (String(r.recurrence || 'once') !== 'once') continue;

    if (completed) {
      if (Boolean(r.enabled)) {
        db.prepare(
          `UPDATE reminders SET enabled = 0, snoozed_until = NULL, suppressed_reason = 'source_completed' WHERE id = ?`
        ).run(String(r.id));
        suppressed++;
      }
    } else if (String(r.suppressed_reason || '') === 'source_completed') {
      const dueMs = localDateTimeToMs(String(r.date), String(r.time));
      const isRecurring = String(r.recurrence) !== 'once';
      if (isRecurring || dueMs > nowMs) {
        db.prepare(
          `UPDATE reminders SET enabled = 1, suppressed_reason = NULL WHERE id = ?`
        ).run(String(r.id));
        reactivated++;
      } else {
        // Past-due one-shot reminder stays suppressed so reopening doesn't spam stale overdue alerts
        db.prepare(`UPDATE reminders SET suppressed_reason = 'expired_before_reopen' WHERE id = ?`).run(String(r.id));
      }
    }
  }
  return { suppressed, reactivated };
}

/**
 * Suppress linked pending reminders when a source entity is soft-deleted into Recycle Bin.
 */
export function suppressRemindersForDeletedSource(
  db: DatabaseSync,
  sourceType: 'task' | 'event' | 'activity' | 'revision',
  sourceId: string
): number {
  const res =
    sourceType === 'task'
      ? db
          .prepare(
            `UPDATE reminders
             SET enabled = 0, snoozed_until = NULL, suppressed_reason = 'source_deleted'
             WHERE (linked_task_id = ? OR (source_type = 'task' AND source_id = ?)) AND deleted_at IS NULL AND enabled = 1`
          )
          .run(sourceId, sourceId)
      : db
          .prepare(
            `UPDATE reminders
             SET enabled = 0, snoozed_until = NULL, suppressed_reason = 'source_deleted'
             WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL AND enabled = 1`
          )
          .run(sourceType, sourceId);
  return Number(res.changes || 0);
}

/**
 * When a source entity is restored from Recycle Bin, re-enable ONLY future eligible reminders
 * (never re-sending expired reminders by default!).
 */
export function restoreRemindersForRestoredSource(
  db: DatabaseSync,
  sourceType: 'task' | 'event' | 'activity' | 'revision',
  sourceId: string,
  nowMs: number = Date.now()
): { reactivated: number; skippedExpired: number } {
  const rows = db
    .prepare(
      `SELECT * FROM reminders
       WHERE source_type = ? AND source_id = ? AND deleted_at IS NULL AND suppressed_reason = 'source_deleted'`
    )
    .all(sourceType, sourceId) as Array<Record<string, unknown>>;

  let reactivated = 0;
  let skippedExpired = 0;
  for (const r of rows) {
    const dueMs = localDateTimeToMs(String(r.date), String(r.time));
    const isRecurring = String(r.recurrence) !== 'once';
    if (isRecurring || dueMs > nowMs) {
      db.prepare(`UPDATE reminders SET enabled = 1, suppressed_reason = NULL WHERE id = ?`).run(String(r.id));
      reactivated++;
    } else {
      db.prepare(`UPDATE reminders SET suppressed_reason = 'expired_while_deleted' WHERE id = ?`).run(String(r.id));
      skippedExpired++;
    }
  }
  return { reactivated, skippedExpired };
}

/**
 * Idempotent reminder evaluation & dispatch using controlled clock `nowIsoStr`.
 * - Respects enabled state, deleted_at, snoozed_until, recurrence, and hourly activeStartHour..activeEndHour bounds.
 * - Uses `reminder_deliveries (UNIQUE(reminder_id, occurrence_key))` so restart/resume NEVER dispatches duplicates.
 * - Applies explicit missed-reminder policy (`mark_missed` for stale past-due slots older than graceWindowMin,
 *   or `deliver_once` if configured) and writes canonical notifications.
 */
export interface GetExpandedOccurrencesOptions {
  startDate?: string;
  endDate?: string;
  view?: 'today' | 'upcoming' | 'overdue' | 'recurring' | 'snoozed' | 'completed' | 'all';
  category?: string;
  priority?: ReminderPriority;
  search?: string;
  reminderId?: string;
  nowIsoStr?: string;
  limit?: number;
}

export function getExpandedOccurrences(
  db: DatabaseSync,
  opts: GetExpandedOccurrencesOptions = {}
): ReminderOccurrenceItem[] {
  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();

  const startDate = isValidLocalDate(opts.startDate) ? opts.startDate : addDaysLocal(todayStr, -7);
  const endDate = isValidLocalDate(opts.endDate) ? opts.endDate : addDaysLocal(todayStr, 30);

  let query = 'SELECT * FROM reminders WHERE deleted_at IS NULL';
  const queryParams: unknown[] = [];
  if (opts.reminderId) {
    query += ' AND id = ?';
    queryParams.push(opts.reminderId);
  }
  if (opts.category && opts.category !== 'all') {
    query += ' AND LOWER(category) = LOWER(?)';
    queryParams.push(opts.category);
  }
  if (opts.priority && (opts.priority as string) !== 'all') {
    query += ' AND priority = ?';
    queryParams.push(opts.priority);
  }

  const reminderRows = (db.prepare(query).all as any)(...queryParams) as Array<Record<string, unknown>>;
  const reminders = reminderRows.map(mapReminderRow);

  // Load all recorded occurrences for these reminders
  const remIds = reminders.map((r) => r.id);
  const recordedOccMap = new Map<string, Record<string, unknown>>(); // key: `${remId}::${occKey}`
  if (remIds.length > 0) {
    const placeholders = remIds.map(() => '?').join(',');
    const occRows = db
      .prepare(`SELECT * FROM reminder_occurrences WHERE reminder_id IN (${placeholders})`)
      .all(...remIds) as Array<Record<string, unknown>>;
    for (const r of occRows) {
      recordedOccMap.set(`${String(r.reminder_id)}::${String(r.occurrence_key)}`, r);
    }
  }

  // Cache resolved linked sources
  const resolvedSourceCache = new Map<string, string>();
  const getSourceLabel = (type?: ReminderItem['sourceType'], id?: string | null): string | null => {
    if (!type || !id) return null;
    const cacheKey = `${type}:${id}`;
    if (resolvedSourceCache.has(cacheKey)) return resolvedSourceCache.get(cacheKey)!;
    const info = resolveEntityById(db, type as LinkableEntityType, id);
    const label = info.title || type;
    resolvedSourceCache.set(cacheKey, label);
    return label;
  };

  const results: ReminderOccurrenceItem[] = [];

  for (const rem of reminders) {
    const slots = generateReminderOccurrenceSlots(rem, startDate, endDate, 5000);
    const recurrenceSummary = describeRecurrence(rem);
    const sourceLabel = getSourceLabel(rem.sourceType, rem.sourceId);

    for (const slot of slots) {
      const rec = recordedOccMap.get(`${rem.id}::${slot.occurrenceKey}`);
      const effectiveDate = rec?.effective_date ? String(rec.effective_date) : slot.date;
      const effectiveTime = rec?.effective_time ? String(rec.effective_time) : slot.time;
      const effectiveAt = rec?.effective_at ? String(rec.effective_at) : slot.scheduledAt;
      const rescheduledAt = rec?.rescheduled_at ? String(rec.rescheduled_at) : null;
      const status = (rec?.status ? String(rec.status) : 'scheduled') as ReminderOccurrenceStatus;
      // Only fallback to series-level snoozedUntil for non-recurring reminders so snoozing 1 slot never leaks
      const snoozedUntil = rec?.snoozed_until
        ? String(rec.snoozed_until)
        : rem.recurrence === 'once' && rem.snoozedUntil
        ? rem.snoozedUntil
        : null;
      const deliveredAt = rec?.delivered_at ? String(rec.delivered_at) : null;
      const completedAt = rec?.completed_at ? String(rec.completed_at) : null;
      const skippedAt = rec?.skipped_at ? String(rec.skipped_at) : null;
      const dismissedAt = rec?.dismissed_at ? String(rec.dismissed_at) : null;

      const occMs = localDateTimeToMs(effectiveDate, effectiveTime);
      const isTaskLinked = Boolean(rem.linkedTaskId);
      const isClosed =
        status === 'completed' || status === 'dismissed' || status === 'skipped' || status === 'cancelled';
      // Ordinary notification-only reminders NEVER become overdue tasks
      const isOverdue = isTaskLinked && !isClosed && status !== 'snoozed' && occMs < nowMs;
      const linkedTaskStatus: TaskOccurrenceStatus | null = isTaskLinked
        ? status === 'completed'
          ? 'completed'
          : status === 'skipped'
          ? 'skipped'
          : status === 'cancelled'
          ? 'cancelled'
          : isOverdue
          ? 'overdue'
          : 'pending'
        : null;

      const item: ReminderOccurrenceItem = {
        occurrenceKey: slot.occurrenceKey,
        reminderId: rem.id,
        title: rem.title,
        description: rem.description || '',
        category: rem.category || 'Personal',
        color: rem.color || '',
        priority: rem.priority || 'normal',
        recurrence: rem.recurrence,
        recurrenceSummary,
        isRecurring: rem.recurrence !== 'once',
        isTaskLinked,
        linkedTaskId: rem.linkedTaskId || null,
        linkedTaskStatus,
        scheduledDate: slot.date,
        scheduledTime: slot.time,
        scheduledAt: slot.scheduledAt,
        effectiveDate,
        effectiveTime,
        effectiveAt,
        rescheduledAt,
        status,
        snoozedUntil,
        snoozedAt: rec?.snoozed_at ? String(rec.snoozed_at) : null,
        deliveredAt,
        deliveryError: rec?.delivery_error ? String(rec.delivery_error) : null,
        completedAt: isTaskLinked ? completedAt : null,
        skippedAt,
        dismissedAt,
        enabled: rem.enabled,
        paused: Boolean(rem.paused),
        sourceType: rem.sourceType,
        sourceId: rem.sourceId,
        sourceLabel,
        isOverdue,
        reminder: rem,
      };

      // Filter by view
      const view = opts.view || 'all';
      if (view === 'today') {
        const isToday = effectiveDate === todayStr;
        const isOverdueOpen = isTaskLinked && effectiveDate < todayStr && !isClosed;
        if (!isToday && !isOverdueOpen) continue;
      } else if (view === 'upcoming') {
        if (effectiveDate <= todayStr || isClosed) {
          continue;
        }
      } else if (view === 'overdue') {
        if (!isTaskLinked || !isOverdue) {
          continue;
        }
      } else if (view === 'recurring') {
        if (!item.isRecurring) continue;
      } else if (view === 'snoozed') {
        if (status !== 'snoozed' && !snoozedUntil) continue;
      } else if (view === 'completed') {
        if (!isTaskLinked || status !== 'completed') continue;
      }

      // Filter by search text
      if (opts.search && opts.search.trim()) {
        const q = opts.search.trim().toLowerCase();
        const hay = `${item.title} ${item.description} ${item.category} ${item.sourceLabel || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      results.push(item);
    }
  }

  // Sort chronologically by effective date & time
  results.sort((a, b) => {
    const cmp = a.effectiveDate.localeCompare(b.effectiveDate);
    if (cmp !== 0) return cmp;
    return a.effectiveTime.localeCompare(b.effectiveTime);
  });

  if (opts.limit && opts.limit > 0) {
    return results.slice(0, opts.limit);
  }
  return results;
}

/**
 * Idempotent reminder evaluation & dispatch using controlled clock `nowIsoStr`.
 * - Expands occurrence slots accurately via shared recurrence engine.
 * - Respects per-occurrence status (completed, dismissed, cancelled never fire).
 * - Respects quiet hours with optional urgent bypass.
 * - Emits advance notifications and scheduled notifications via unique idempotency keys.
 */
export function evaluateDueReminders(
  db: DatabaseSync,
  nowIsoStr: string = nowIso(),
  graceWindowMin = 60
): {
  delivered: Array<{ reminderId: string; occurrenceKey: string; title: string; notificationId: string }>;
  missed: Array<{ reminderId: string; occurrenceKey: string; title: string }>;
} {
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const nowMs = nowDateObj.getTime();
  const todayStr = todayLocalDate(nowDateObj);
  const nowTimeStr = `${pad2(nowDateObj.getHours())}:${pad2(nowDateObj.getMinutes())}`;
  const graceMs = Math.max(1, graceWindowMin) * 60 * 1000;

  // Retrieve app-wide quiet hours preferences
  let quietEnabled = false;
  let quietStart = '22:00';
  let quietEnd = '07:00';
  let quietUrgentBypass = true;
  try {
    const prefRow = db.prepare("SELECT value_json FROM preferences WHERE key = 'app_preferences'").get() as
      | { value_json: string }
      | undefined;
    if (prefRow?.value_json) {
      const parsed = JSON.parse(prefRow.value_json);
      if (parsed.reminderPreferences) {
        quietEnabled = Boolean(parsed.reminderPreferences.quietHoursEnabled);
        quietStart = parsed.reminderPreferences.quietHoursStart || '22:00';
        quietEnd = parsed.reminderPreferences.quietHoursEnd || '07:00';
        quietUrgentBypass = parsed.reminderPreferences.quietHoursUrgentBypass !== false;
      } else if (parsed.notificationQuietStart && parsed.notificationQuietEnd) {
        quietEnabled = true;
        quietStart = parsed.notificationQuietStart;
        quietEnd = parsed.notificationQuietEnd;
      }
    }
  } catch {
    // fallback defaults
  }

  const lookbackStart = addDaysLocal(todayStr, -2);
  const lookaheadEnd = addDaysLocal(todayStr, 2);

  const reminders = db
    .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL AND enabled = 1 AND (paused IS NULL OR paused = 0)')
    .all() as Array<Record<string, unknown>>;

  const delivered: Array<{ reminderId: string; occurrenceKey: string; title: string; notificationId: string }> = [];
  const missed: Array<{ reminderId: string; occurrenceKey: string; title: string }> = [];

  for (const raw of reminders) {
    const rem = mapReminderRow(raw);
    const notifCfg = normalizeNotificationConfig(rem);

    // Expand slots in evaluation window
    const slots = generateReminderOccurrenceSlots(rem, lookbackStart, lookaheadEnd);
    const missedCandidates: Array<{
      slot: ReminderSlot;
      occKey: string;
      effectiveDate: string;
      effectiveTime: string;
      occMs: number;
    }> = [];

    for (const slot of slots) {
      const occKey = slot.occurrenceKey;

      // Check existing occurrence state in reminder_occurrences
      const occRow = db
        .prepare('SELECT * FROM reminder_occurrences WHERE reminder_id = ? AND occurrence_key = ?')
        .get(rem.id, occKey) as Record<string, unknown> | undefined;

      const occStatus = (occRow?.status ? String(occRow.status) : 'scheduled') as ReminderOccurrenceStatus;
      if (occStatus === 'completed' || occStatus === 'dismissed' || occStatus === 'skipped' || occStatus === 'cancelled') {
        continue;
      }

      // Check per-occurrence snooze strictly (only fallback to rem.snoozedUntil for single non-recurring reminders)
      const snoozedUntilStr = occRow?.snoozed_until
        ? String(occRow.snoozed_until)
        : rem.recurrence === 'once' && rem.snoozedUntil
        ? rem.snoozedUntil
        : null;
      if (snoozedUntilStr) {
        const snoozeMs = Date.parse(snoozedUntilStr);
        if (Number.isFinite(snoozeMs) && nowMs < snoozeMs) {
          continue; // Still snoozed
        }
      }

      const effectiveDate = occRow?.effective_date ? String(occRow.effective_date) : slot.date;
      const effectiveTime = occRow?.effective_time ? String(occRow.effective_time) : slot.time;
      const occMs = localDateTimeToMs(effectiveDate, effectiveTime);

      // Check Advance Notification delivery
      const advMinutesList = Array.isArray(notifCfg.advanceMinutes)
        ? notifCfg.advanceMinutes
        : typeof notifCfg.advanceMinutes === 'number'
        ? [notifCfg.advanceMinutes]
        : [];
      for (const advMin of advMinutesList) {
        const advMs = occMs - advMin * 60 * 1000;
        if (nowMs >= advMs && nowMs < occMs) {
          const advDeliveryKey = `adv:${advMin}:${occKey}`;
          const alreadyAdv = db
            .prepare('SELECT id FROM reminder_deliveries WHERE reminder_id = ? AND occurrence_key = ?')
            .get(rem.id, advDeliveryKey);
          if (!alreadyAdv) {
            const inQuiet = quietEnabled && isWithinQuietHours(nowTimeStr, quietStart, quietEnd);
            if (inQuiet && !(rem.priority === 'urgent' && quietUrgentBypass)) {
              continue;
            }
            const notifId = newId();
            db.exec('BEGIN;');
            try {
              db.prepare(
                `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
                 VALUES (?, ?, ?, 'delivered', ?, ?, ?)`
              ).run(newId(), rem.id, advDeliveryKey, `${effectiveDate}T${effectiveTime}:00`, nowIsoStr, nowIsoStr);
              db.prepare(
                `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
                 VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
              ).run(notifId, rem.title, `Reminder in ${advMin} min (${effectiveTime})`, nowIsoStr);
              db.exec('COMMIT;');
              delivered.push({ reminderId: rem.id, occurrenceKey: advDeliveryKey, title: rem.title, notificationId: notifId });
            } catch (err) {
              db.exec('ROLLBACK;');
              throw err;
            }
          }
        }
      }

      // Check scheduled slot
      if (nowMs < occMs) {
        continue; // Future slot, not due yet
      }

      // Already delivered / handled for this exact occurrence key
      const already = db
        .prepare('SELECT id, status FROM reminder_deliveries WHERE reminder_id = ? AND occurrence_key = ?')
        .get(rem.id, occKey) as { id: string; status: string } | undefined;
      if (already) {
        continue;
      }

      const lagMs = nowMs - occMs;
      if (lagMs > graceMs) {
        missedCandidates.push({ slot, occKey, effectiveDate, effectiveTime, occMs });
        continue;
      }

      // Within grace window: deliver cleanly (never blocks next slot, never auto-completes a linked task)
      const inQuiet = quietEnabled && isWithinQuietHours(nowTimeStr, quietStart, quietEnd);
      if (inQuiet && !(rem.priority === 'urgent' && quietUrgentBypass)) {
        continue; // Quiet hours deferral
      }

      const notifId = newId();
      db.exec('BEGIN;');
      try {
        db.prepare(
          `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
           VALUES (?, ?, ?, 'delivered', ?, ?, ?)`
        ).run(newId(), rem.id, occKey, `${effectiveDate}T${effectiveTime}:00`, nowIsoStr, nowIsoStr);
        db.prepare(
          `INSERT INTO reminder_occurrences (
             reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
             effective_date, effective_time, effective_at, status, delivered_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?, ?)
           ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
             status = 'delivered', delivered_at = excluded.delivered_at, updated_at = excluded.updated_at`
        ).run(
          rem.id,
          occKey,
          slot.date,
          slot.time,
          slot.scheduledAt,
          effectiveDate,
          effectiveTime,
          `${effectiveDate}T${effectiveTime}:00`,
          nowIsoStr,
          nowIsoStr
        );
        db.prepare(
          `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
           VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
        ).run(
          notifId,
          rem.title,
          rem.description ? `${rem.description} (${effectiveTime})` : `Reminder due at ${effectiveTime}`,
          nowIsoStr
        );
        db.exec('COMMIT;');
        delivered.push({ reminderId: rem.id, occurrenceKey: occKey, title: rem.title, notificationId: notifId });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }

    // Apply configured missed-notification policy without flooding on restart
    if (missedCandidates.length > 0) {
      missedCandidates.sort((a, b) => a.occMs - b.occMs);
      const policy = rem.missedPolicy || 'mark_missed';
      const inQuiet = quietEnabled && isWithinQuietHours(nowTimeStr, quietStart, quietEnd);
      const canDeliverNow = !inQuiet || (rem.priority === 'urgent' && quietUrgentBypass);

      if (policy === 'skip') {
        db.exec('BEGIN;');
        try {
          for (const mc of missedCandidates) {
            db.prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'skipped', ?, NULL, ?)`
            ).run(newId(), rem.id, mc.occKey, `${mc.effectiveDate}T${mc.effectiveTime}:00`, nowIsoStr);
            db.prepare(
              `INSERT INTO reminder_occurrences (
                 reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, skipped_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'skipped', ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'skipped', skipped_at = excluded.skipped_at, updated_at = excluded.updated_at`
            ).run(
              rem.id,
              mc.occKey,
              mc.slot.date,
              mc.slot.time,
              mc.slot.scheduledAt,
              mc.effectiveDate,
              mc.effectiveTime,
              `${mc.effectiveDate}T${mc.effectiveTime}:00`,
              nowIsoStr,
              nowIsoStr
            );
          }
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      } else if (policy === 'mark_missed' || policy === 'summarize') {
        const latestMissed = missedCandidates[missedCandidates.length - 1];
        const summaryNotifId = policy === 'summarize' && canDeliverNow ? newId() : null;
        db.exec('BEGIN;');
        try {
          for (const mc of missedCandidates) {
            db.prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'missed', ?, NULL, ?)`
            ).run(newId(), rem.id, mc.occKey, `${mc.effectiveDate}T${mc.effectiveTime}:00`, nowIsoStr);
            db.prepare(
              `INSERT INTO reminder_occurrences (
                 reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'missed', ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'missed', updated_at = excluded.updated_at`
            ).run(
              rem.id,
              mc.occKey,
              mc.slot.date,
              mc.slot.time,
              mc.slot.scheduledAt,
              mc.effectiveDate,
              mc.effectiveTime,
              `${mc.effectiveDate}T${mc.effectiveTime}:00`,
              nowIsoStr
            );
            missed.push({ reminderId: rem.id, occurrenceKey: mc.occKey, title: rem.title });
          }
          if (summaryNotifId) {
            const count = missedCandidates.length;
            db.prepare(
              `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
               VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
            ).run(
              summaryNotifId,
              rem.title,
              count === 1
                ? `1 missed notification from ${latestMissed.effectiveTime}`
                : `${count} missed notifications (latest at ${latestMissed.effectiveTime})`,
              nowIsoStr
            );
          }
          db.exec('COMMIT;');
          if (summaryNotifId) {
            delivered.push({
              reminderId: rem.id,
              occurrenceKey: `summary::${latestMissed.occKey}`,
              title: rem.title,
              notificationId: summaryNotifId,
            });
          }
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      } else if (policy === 'deliver_most_recent') {
        const olderMissed = missedCandidates.slice(0, -1);
        const latestMissed = missedCandidates[missedCandidates.length - 1];
        db.exec('BEGIN;');
        try {
          for (const mc of olderMissed) {
            db.prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'missed', ?, NULL, ?)`
            ).run(newId(), rem.id, mc.occKey, `${mc.effectiveDate}T${mc.effectiveTime}:00`, nowIsoStr);
            db.prepare(
              `INSERT INTO reminder_occurrences (
                 reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'missed', ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET status = 'missed', updated_at = excluded.updated_at`
            ).run(
              rem.id,
              mc.occKey,
              mc.slot.date,
              mc.slot.time,
              mc.slot.scheduledAt,
              mc.effectiveDate,
              mc.effectiveTime,
              `${mc.effectiveDate}T${mc.effectiveTime}:00`,
              nowIsoStr
            );
            missed.push({ reminderId: rem.id, occurrenceKey: mc.occKey, title: rem.title });
          }

          let latestNotifId: string | null = null;
          if (canDeliverNow) {
            latestNotifId = newId();
            db.prepare(
              `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
               VALUES (?, ?, ?, 'delivered', ?, ?, ?)`
            ).run(newId(), rem.id, latestMissed.occKey, `${latestMissed.effectiveDate}T${latestMissed.effectiveTime}:00`, nowIsoStr, nowIsoStr);
            db.prepare(
              `INSERT INTO reminder_occurrences (
                 reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                 effective_date, effective_time, effective_at, status, delivered_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?, ?)
               ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
                 status = 'delivered', delivered_at = excluded.delivered_at, updated_at = excluded.updated_at`
            ).run(
              rem.id,
              latestMissed.occKey,
              latestMissed.slot.date,
              latestMissed.slot.time,
              latestMissed.slot.scheduledAt,
              latestMissed.effectiveDate,
              latestMissed.effectiveTime,
              `${latestMissed.effectiveDate}T${latestMissed.effectiveTime}:00`,
              nowIsoStr,
              nowIsoStr
            );
            db.prepare(
              `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
               VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
            ).run(
              latestNotifId,
              rem.title,
              rem.description
                ? `${rem.description} (most recent missed at ${latestMissed.effectiveTime})`
                : `Reminder due at ${latestMissed.effectiveTime}`,
              nowIsoStr
            );
          }
          db.exec('COMMIT;');
          if (latestNotifId) {
            delivered.push({
              reminderId: rem.id,
              occurrenceKey: latestMissed.occKey,
              title: rem.title,
              notificationId: latestNotifId,
            });
          }
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      } else {
        // deliver_once / deliver_all
        if (canDeliverNow) {
          for (const mc of missedCandidates) {
            const notifId = newId();
            db.exec('BEGIN;');
            try {
              db.prepare(
                `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
                 VALUES (?, ?, ?, 'delivered', ?, ?, ?)`
              ).run(newId(), rem.id, mc.occKey, `${mc.effectiveDate}T${mc.effectiveTime}:00`, nowIsoStr, nowIsoStr);
              db.prepare(
                `INSERT INTO reminder_occurrences (
                   reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
                   effective_date, effective_time, effective_at, status, delivered_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?, ?)
                 ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
                   status = 'delivered', delivered_at = excluded.delivered_at, updated_at = excluded.updated_at`
              ).run(
                rem.id,
                mc.occKey,
                mc.slot.date,
                mc.slot.time,
                mc.slot.scheduledAt,
                mc.effectiveDate,
                mc.effectiveTime,
                `${mc.effectiveDate}T${mc.effectiveTime}:00`,
                nowIsoStr,
                nowIsoStr
              );
              db.prepare(
                `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
                 VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
              ).run(
                notifId,
                rem.title,
                rem.description ? `${rem.description} (${mc.effectiveTime})` : `Reminder due at ${mc.effectiveTime}`,
                nowIsoStr
              );
              db.exec('COMMIT;');
              delivered.push({ reminderId: rem.id, occurrenceKey: mc.occKey, title: rem.title, notificationId: notifId });
            } catch (err) {
              db.exec('ROLLBACK;');
              throw err;
            }
          }
        }
      }
    }
  }

  return { delivered, missed };
}

export function getDeliveriesForReminder(db: DatabaseSync, reminderId: string): ReminderDeliveryRecord[] {
  const rows = db
    .prepare('SELECT * FROM reminder_deliveries WHERE reminder_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(reminderId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    reminderId: String(r.reminder_id),
    occurrenceKey: String(r.occurrence_key),
    status: String(r.status) as ReminderDeliveryRecord['status'],
    scheduledFor: String(r.scheduled_for),
    deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
    createdAt: String(r.created_at),
  }));
}

// --- CANONICAL SUBJECT / TOPIC NAME LOOKUP ---

export function buildCanonicalAcademicMaps(db: DatabaseSync): {
  subjectNames: Map<string, string>;
  unitTitles: Map<string, string>;
  sectionNames: Map<string, string>;
} {
  const subjectNames = new Map<string, string>();
  const unitTitles = new Map<string, string>();
  const sectionNames = new Map<string, string>();
  const subs = db.prepare('SELECT id, name FROM academic_subjects').all() as Array<{ id: string; name: string }>;
  for (const s of subs) subjectNames.set(s.id, s.name);
  const units = db.prepare('SELECT id, title FROM academic_units').all() as Array<{ id: string; title: string }>;
  for (const u of units) unitTitles.set(u.id, u.title);
  const secs = db
    .prepare('SELECT id, internal_key, name FROM study_sections WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; internal_key: string | null; name: string }>;
  for (const sec of secs) {
    sectionNames.set(sec.id, sec.name);
    if (sec.internal_key) sectionNames.set(sec.internal_key, sec.name);
  }
  return { subjectNames, unitTitles, sectionNames };
}

// =========================================================================
// UNIFIED SINGLE-BAR SERIES ENGINE (REMINDERS & RECURRING TASKS)
// =========================================================================

function parseOccKeyParts(occKey: string, fallbackDate: string, fallbackTime: string): { date: string; time: string } {
  const [dPart, tPart] = occKey.split('T');
  return {
    date: isValidLocalDate(dPart) ? dPart : fallbackDate,
    time: isValidHHMM(tPart) ? tPart : fallbackTime,
  };
}

export function upsertReminderOccurrenceState(
  db: DatabaseSync,
  reminderRow: Record<string, unknown>,
  occKey: string,
  patch: {
    status: ReminderOccurrenceStatus;
    effectiveDate?: string;
    effectiveTime?: string;
    snoozedUntil?: string | null;
    snoozedAt?: string | null;
    deliveredAt?: string | null;
    deliveryError?: string | null;
    completedAt?: string | null;
    skippedAt?: string | null;
    dismissedAt?: string | null;
    rescheduledAt?: string | null;
    nowIsoStr?: string;
  }
): void {
  const ts = patch.nowIsoStr || nowIso();
  const { date: schedDate, time: schedTime } = parseOccKeyParts(
    occKey,
    String(reminderRow.date || todayLocalDate()),
    String(reminderRow.time || '09:00')
  );
  const existing = db
    .prepare('SELECT * FROM reminder_occurrences WHERE reminder_id = ? AND occurrence_key = ?')
    .get(String(reminderRow.id), occKey) as Record<string, unknown> | undefined;

  const effDate = patch.effectiveDate || (existing?.effective_date ? String(existing.effective_date) : schedDate);
  const effTime = patch.effectiveTime || (existing?.effective_time ? String(existing.effective_time) : schedTime);
  const schedAt = `${schedDate}T${schedTime}:00`;
  const effAt = `${effDate}T${effTime}:00`;

  const snoozedUntil = patch.snoozedUntil !== undefined ? patch.snoozedUntil : (existing?.snoozed_until ? String(existing.snoozed_until) : null);
  const snoozedAt = patch.snoozedAt !== undefined ? patch.snoozedAt : (existing?.snoozed_at ? String(existing.snoozed_at) : null);
  const deliveredAt = patch.deliveredAt !== undefined ? patch.deliveredAt : (existing?.delivered_at ? String(existing.delivered_at) : null);
  const deliveryError = patch.deliveryError !== undefined ? patch.deliveryError : (existing?.delivery_error ? String(existing.delivery_error) : null);
  const completedAt = patch.completedAt !== undefined ? patch.completedAt : (existing?.completed_at ? String(existing.completed_at) : null);
  const skippedAt = patch.skippedAt !== undefined ? patch.skippedAt : (existing?.skipped_at ? String(existing.skipped_at) : null);
  const dismissedAt = patch.dismissedAt !== undefined ? patch.dismissedAt : (existing?.dismissed_at ? String(existing.dismissed_at) : null);
  const rescheduledAt = patch.rescheduledAt !== undefined ? patch.rescheduledAt : (existing?.rescheduled_at ? String(existing.rescheduled_at) : null);

  db.prepare(
    `INSERT INTO reminder_occurrences (
      reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
      effective_date, effective_time, effective_at, rescheduled_at,
      status, snoozed_until, snoozed_at, delivered_at, delivery_error, completed_at, skipped_at, dismissed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(reminder_id, occurrence_key) DO UPDATE SET
      effective_date = excluded.effective_date,
      effective_time = excluded.effective_time,
      effective_at = excluded.effective_at,
      rescheduled_at = excluded.rescheduled_at,
      status = excluded.status,
      snoozed_until = excluded.snoozed_until,
      snoozed_at = excluded.snoozed_at,
      delivered_at = excluded.delivered_at,
      delivery_error = excluded.delivery_error,
      completed_at = excluded.completed_at,
      skipped_at = excluded.skipped_at,
      dismissed_at = excluded.dismissed_at,
      updated_at = excluded.updated_at`
  ).run(
    String(reminderRow.id),
    occKey,
    schedDate,
    schedTime,
    schedAt,
    effDate,
    effTime,
    effAt,
    rescheduledAt,
    patch.status,
    snoozedUntil,
    snoozedAt,
    deliveredAt,
    deliveryError,
    completedAt,
    skippedAt,
    dismissedAt,
    ts
  );
}

export function upsertTaskOccurrenceState(
  db: DatabaseSync,
  taskRow: Record<string, unknown>,
  occKey: string,
  patch: {
    status: ReminderOccurrenceStatus;
    effectiveDate?: string;
    effectiveTime?: string;
    snoozedUntil?: string | null;
    completedAt?: string | null;
    skippedAt?: string | null;
    dismissedAt?: string | null;
    rescheduledAt?: string | null;
    actualDurationMin?: number | null;
    nowIsoStr?: string;
  }
): void {
  const ts = patch.nowIsoStr || nowIso();
  const fallbackDate = taskRow.due_date ? String(taskRow.due_date) : todayLocalDate();
  const fallbackTime = taskRow.due_time ? String(taskRow.due_time) : '09:00';
  const { date: schedDate, time: schedTime } = parseOccKeyParts(occKey, fallbackDate, fallbackTime);
  const existing = db
    .prepare('SELECT * FROM task_occurrences WHERE task_id = ? AND occurrence_key = ?')
    .get(String(taskRow.id), occKey) as Record<string, unknown> | undefined;

  const effDate = patch.effectiveDate || (existing?.effective_date ? String(existing.effective_date) : schedDate);
  const effTime = patch.effectiveTime || (existing?.effective_time ? String(existing.effective_time) : schedTime);
  const schedAt = `${schedDate}T${schedTime}:00`;
  const effAt = `${effDate}T${effTime}:00`;

  const snoozedUntil = patch.snoozedUntil !== undefined ? patch.snoozedUntil : (existing?.snoozed_until ? String(existing.snoozed_until) : null);
  const completedAt = patch.completedAt !== undefined ? patch.completedAt : (existing?.completed_at ? String(existing.completed_at) : null);
  const skippedAt = patch.skippedAt !== undefined ? patch.skippedAt : (existing?.skipped_at ? String(existing.skipped_at) : null);
  const dismissedAt = patch.dismissedAt !== undefined ? patch.dismissedAt : (existing?.dismissed_at ? String(existing.dismissed_at) : null);
  const rescheduledAt = patch.rescheduledAt !== undefined ? patch.rescheduledAt : (existing?.rescheduled_at ? String(existing.rescheduled_at) : null);
  const actualDurationMin =
    patch.actualDurationMin !== undefined
      ? patch.actualDurationMin
      : existing?.actual_duration_min !== null && existing?.actual_duration_min !== undefined
      ? Number(existing.actual_duration_min)
      : null;

  db.prepare(
    `INSERT INTO task_occurrences (
      task_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
      effective_date, effective_time, effective_at, rescheduled_at,
      status, snoozed_until, completed_at, skipped_at, dismissed_at, actual_duration_min, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id, occurrence_key) DO UPDATE SET
      effective_date = excluded.effective_date,
      effective_time = excluded.effective_time,
      effective_at = excluded.effective_at,
      rescheduled_at = excluded.rescheduled_at,
      status = excluded.status,
      snoozed_until = excluded.snoozed_until,
      completed_at = excluded.completed_at,
      skipped_at = excluded.skipped_at,
      dismissed_at = excluded.dismissed_at,
      actual_duration_min = excluded.actual_duration_min,
      updated_at = excluded.updated_at`
  ).run(
    String(taskRow.id),
    occKey,
    schedDate,
    schedTime,
    schedAt,
    effDate,
    effTime,
    effAt,
    rescheduledAt,
    patch.status,
    snoozedUntil,
    completedAt,
    skippedAt,
    dismissedAt,
    actualDurationMin,
    ts
  );
}

export interface SeriesQueryOptions {
  view?:
    | 'today'
    | 'upcoming'
    | 'overdue'
    | 'overdue_tasks'
    | 'recurring'
    | 'snoozed'
    | 'completed'
    | 'completed_tasks'
    | 'missed'
    | 'history'
    | 'paused'
    | 'all';
  category?: string;
  priority?: string;
  search?: string;
  sortBy?: 'time_asc' | 'time_desc' | 'priority' | 'title';
  nowIsoStr?: string;
  limit?: number;
  offset?: number;
}

export interface SeriesCounts {
  today: number;
  upcoming: number;
  overdue: number;
  recurring: number;
  snoozed: number;
  completed: number;
  missed?: number;
  history?: number;
  paused: number;
  all: number;
}

function getAppFirstDayOfWeek(db: DatabaseSync): 'monday' | 'sunday' {
  try {
    const row = db.prepare("SELECT value_json FROM preferences WHERE key = 'app_preferences'").get() as
      | { value_json: string }
      | undefined;
    if (row?.value_json) {
      const parsed = JSON.parse(row.value_json);
      if (parsed?.firstDayOfWeek === 'sunday') return 'sunday';
    }
  } catch {
    // default
  }
  return 'monday';
}

function buildReminderOccItem(
  rem: ReminderItem,
  slot: ReminderSlot,
  rec: Record<string, unknown> | undefined,
  recurrenceSummary: string,
  sourceLabel: string | null,
  nowMs: number,
  linkedTaskRow?: Record<string, unknown> | null,
  linkedTaskOccRow?: Record<string, unknown> | null
): ReminderOccurrenceItem {
  const isTaskLinked = Boolean(linkedTaskRow);
  const effectiveDate = rec?.effective_date ? String(rec.effective_date) : slot.date;
  const effectiveTime = rec?.effective_time ? String(rec.effective_time) : slot.time;
  const effectiveAt = rec?.effective_at ? String(rec.effective_at) : slot.scheduledAt;
  const rescheduledAt = rec?.rescheduled_at ? String(rec.rescheduled_at) : null;
  let status = (rec?.status ? String(rec.status) : 'scheduled') as ReminderOccurrenceStatus;

  // For ordinary notification-only reminders, never interpret historical 'completed' rows as active tasks
  if (!isTaskLinked && status === 'completed') {
    status = rec?.delivered_at ? 'delivered' : 'dismissed';
  }

  const snoozedUntil = rec?.snoozed_until
    ? String(rec.snoozed_until)
    : rem.recurrence === 'once' && rem.snoozedUntil
    ? rem.snoozedUntil
    : null;
  const occMs = localDateTimeToMs(effectiveDate, effectiveTime);

  let completedAt: string | null = null;
  let linkedTaskStatus: TaskOccurrenceStatus | null = null;
  let isOverdue = false;

  if (isTaskLinked) {
    const taskOccStatus = linkedTaskOccRow?.status ? String(linkedTaskOccRow.status) : null;
    const isTaskDone =
      taskOccStatus === 'completed' ||
      status === 'completed' ||
      (rem.recurrence === 'once' && Boolean(linkedTaskRow?.completed) && taskOccStatus !== 'scheduled');
    const isTaskSkipped = taskOccStatus === 'skipped' || status === 'skipped';
    const isTaskCancelled = taskOccStatus === 'cancelled' || status === 'cancelled';

    if (isTaskDone) {
      status = 'completed';
      completedAt =
        (linkedTaskOccRow?.completed_at ? String(linkedTaskOccRow.completed_at) : null) ||
        (rec?.completed_at ? String(rec.completed_at) : null) ||
        (linkedTaskRow?.updated_at ? String(linkedTaskRow.updated_at) : null);
      linkedTaskStatus = 'completed';
    } else if (isTaskSkipped) {
      linkedTaskStatus = 'skipped';
    } else if (isTaskCancelled) {
      linkedTaskStatus = 'cancelled';
    } else {
      isOverdue = status !== 'snoozed' && occMs < nowMs;
      linkedTaskStatus = isOverdue ? 'overdue' : 'pending';
    }
  }

  return {
    occurrenceKey: slot.occurrenceKey,
    reminderId: rem.id,
    title: rem.title,
    description: rem.description || '',
    category: rem.category || 'Personal',
    color: rem.color || '',
    priority: rem.priority || 'normal',
    recurrence: rem.recurrence,
    recurrenceSummary,
    isRecurring: rem.recurrence !== 'once',
    isTaskLinked,
    linkedTaskId: isTaskLinked ? String(linkedTaskRow!.id) : null,
    linkedTaskStatus,
    scheduledDate: slot.date,
    scheduledTime: slot.time,
    scheduledAt: slot.scheduledAt,
    effectiveDate,
    effectiveTime,
    effectiveAt,
    rescheduledAt,
    status,
    snoozedUntil,
    snoozedAt: rec?.snoozed_at ? String(rec.snoozed_at) : null,
    deliveredAt: rec?.delivered_at ? String(rec.delivered_at) : null,
    deliveryError: rec?.delivery_error ? String(rec.delivery_error) : null,
    completedAt,
    skippedAt: rec?.skipped_at ? String(rec.skipped_at) : null,
    dismissedAt: rec?.dismissed_at ? String(rec.dismissed_at) : null,
    enabled: rem.enabled,
    paused: Boolean(rem.paused),
    sourceType: rem.sourceType,
    sourceId: rem.sourceId,
    sourceLabel,
    isOverdue,
    reminder: rem,
  };
}

export function getReminderSeriesSummaries(
  db: DatabaseSync,
  opts: SeriesQueryOptions = {}
): { series: ReminderSeriesSummary[]; counts: SeriesCounts; total: number } {
  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();
  const firstDayOfWeek = getAppFirstDayOfWeek(db);

  const rawReminders = db
    .prepare('SELECT * FROM reminders WHERE deleted_at IS NULL ORDER BY date ASC, time ASC')
    .all() as Array<Record<string, unknown>>;
  const reminders = rawReminders.map(mapReminderRow);
  const remIds = reminders.map((r) => r.id);

  const occByRem = new Map<string, Map<string, Record<string, unknown>>>();
  if (remIds.length > 0) {
    const placeholders = remIds.map(() => '?').join(',');
    const occRows = db
      .prepare(`SELECT * FROM reminder_occurrences WHERE reminder_id IN (${placeholders})`)
      .all(...remIds) as Array<Record<string, unknown>>;
    for (const row of occRows) {
      const rid = String(row.reminder_id);
      if (!occByRem.has(rid)) occByRem.set(rid, new Map());
      occByRem.get(rid)!.set(String(row.occurrence_key), row);
    }
  }

  // Batch-load live linked tasks and their task_occurrences for task-linked reminders only
  const linkedTaskIds = Array.from(
    new Set(reminders.map((r) => r.linkedTaskId).filter((id): id is string => Boolean(id)))
  );
  const liveTaskMap = new Map<string, Record<string, unknown>>();
  const taskOccByTask = new Map<string, Map<string, Record<string, unknown>>>();
  if (linkedTaskIds.length > 0) {
    const placeholders = linkedTaskIds.map(() => '?').join(',');
    const taskRows = db
      .prepare(`SELECT * FROM tasks WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
      .all(...linkedTaskIds) as Array<Record<string, unknown>>;
    for (const tr of taskRows) {
      liveTaskMap.set(String(tr.id), tr);
    }
    const taskOccRows = db
      .prepare(`SELECT * FROM task_occurrences WHERE task_id IN (${placeholders})`)
      .all(...linkedTaskIds) as Array<Record<string, unknown>>;
    for (const tor of taskOccRows) {
      const tid = String(tor.task_id);
      if (!taskOccByTask.has(tid)) taskOccByTask.set(tid, new Map());
      taskOccByTask.get(tid)!.set(String(tor.occurrence_key), tor);
    }
  }

  const resolvedSourceCache = new Map<string, string>();
  const getSourceLabel = (type?: ReminderItem['sourceType'], id?: string | null): string | null => {
    if (!type || !id) return null;
    const cacheKey = `${type}:${id}`;
    if (resolvedSourceCache.has(cacheKey)) return resolvedSourceCache.get(cacheKey)!;
    const info = resolveEntityById(db, type as LinkableEntityType, id);
    const label = info.title || type;
    resolvedSourceCache.set(cacheKey, label);
    return label;
  };

  const counts: SeriesCounts = {
    today: 0,
    upcoming: 0,
    overdue: 0,
    recurring: 0,
    snoozed: 0,
    completed: 0,
    missed: 0,
    history: 0,
    paused: 0,
    all: reminders.length,
  };

  const allSeries: ReminderSeriesSummary[] = [];

  for (const rem of reminders) {
    const linkedTaskRow = rem.linkedTaskId ? liveTaskMap.get(rem.linkedTaskId) || null : null;
    const isTaskLinked = Boolean(linkedTaskRow);
    const linkedTaskId = isTaskLinked ? String(linkedTaskRow!.id) : null;
    const linkedTaskTitle = isTaskLinked ? String(linkedTaskRow!.title) : null;
    const effectiveRem: ReminderItem = { ...rem, isTaskLinked, linkedTaskId };

    const recMap = occByRem.get(rem.id) || new Map<string, Record<string, unknown>>();
    const linkedTaskOccMap = linkedTaskId
      ? taskOccByTask.get(linkedTaskId) || new Map<string, Record<string, unknown>>()
      : new Map<string, Record<string, unknown>>();

    const evalMap = new Map<string, Partial<EvaluableOccurrenceState>>();
    for (const [k, row] of recMap.entries()) {
      let st = (row.status ? String(row.status) : 'scheduled') as ReminderOccurrenceStatus;
      if (!isTaskLinked && st === 'completed') {
        st = row.delivered_at ? 'delivered' : 'dismissed';
      }
      evalMap.set(k, {
        occurrenceKey: k,
        scheduledDate: String(row.scheduled_date || rem.date),
        scheduledTime: String(row.scheduled_time || rem.time),
        effectiveDate: String(row.effective_date || row.scheduled_date || rem.date),
        effectiveTime: String(row.effective_time || row.scheduled_time || rem.time),
        status: st,
        snoozedUntil: row.snoozed_until ? String(row.snoozed_until) : null,
      });
    }
    // Synchronize task_occurrences completion states onto task-linked reminder evaluations
    if (isTaskLinked) {
      for (const [k, trow] of linkedTaskOccMap.entries()) {
        const cur = evalMap.get(k);
        const tStatus = String(trow.status || 'scheduled') as ReminderOccurrenceStatus;
        evalMap.set(k, {
          occurrenceKey: k,
          scheduledDate: cur?.scheduledDate || String(trow.scheduled_date || rem.date),
          scheduledTime: cur?.scheduledTime || String(trow.scheduled_time || rem.time),
          effectiveDate: cur?.effectiveDate || String(trow.effective_date || trow.scheduled_date || rem.date),
          effectiveTime: cur?.effectiveTime || String(trow.effective_time || trow.scheduled_time || rem.time),
          status: tStatus === 'completed' || tStatus === 'skipped' || tStatus === 'cancelled' ? tStatus : cur?.status || tStatus,
          snoozedUntil: cur?.snoozedUntil ?? (trow.snoozed_until ? String(trow.snoozed_until) : null),
        });
      }
    }

    const recurrenceSummary = describeRecurrence(effectiveRem);
    const sourceLabel = linkedTaskTitle || getSourceLabel(rem.sourceType, rem.sourceId);
    const isRecurring = rem.recurrence !== 'once';
    const isLinkedOnceCompleted = isTaskLinked && !isRecurring && Boolean(linkedTaskRow?.completed);

    const stats = computeSeriesProgressAndStreaks({
      seriesShape: effectiveRem,
      recordedStates: evalMap,
      todayStr,
      nowMs,
      firstDayOfWeek,
      isSingleCompletedFallback: isLinkedOnceCompleted,
      isTaskLinked,
    });

    // Scan a compact lookback + forward horizon to resolve actionable & next occurrence items
    const scanStart = addDaysLocal(todayStr, -14) > rem.date ? addDaysLocal(todayStr, -14) : rem.date;
    const scanEnd = addDaysLocal(todayStr, isRecurring ? 90 : 365);
    const rawSlots = generateReminderOccurrenceSlots(effectiveRem, scanStart, scanEnd, 4000);
    const slotMap = new Map<string, ReminderSlot>();
    for (const s of rawSlots) slotMap.set(s.occurrenceKey, s);
    for (const [k, row] of recMap.entries()) {
      if (!slotMap.has(k)) {
        slotMap.set(k, {
          occurrenceKey: k,
          date: String(row.scheduled_date || rem.date),
          time: String(row.scheduled_time || rem.time),
          scheduledAt: String(row.scheduled_at || `${rem.date}T${rem.time}:00`),
        });
      }
    }

    const occItems = Array.from(slotMap.values())
      .map((s) =>
        buildReminderOccItem(
          effectiveRem,
          s,
          recMap.get(s.occurrenceKey),
          recurrenceSummary,
          sourceLabel,
          nowMs,
          linkedTaskRow,
          linkedTaskOccMap.get(s.occurrenceKey) || null
        )
      )
      .sort((a, b) => `${a.effectiveDate}T${a.effectiveTime}`.localeCompare(`${b.effectiveDate}T${b.effectiveTime}`));

    const deliveredItems = occItems.filter((o) => Boolean(o.deliveredAt) || o.status === 'delivered');
    const lastDeliveredAt =
      deliveredItems.length > 0
        ? deliveredItems[deliveredItems.length - 1].deliveredAt || deliveredItems[deliveredItems.length - 1].effectiveAt
        : null;

    let nextUpcoming: ReminderOccurrenceItem | null = null;
    let actionableOccurrence: ReminderOccurrenceItem | null = null;

    if (!isTaskLinked) {
      // Ordinary reminder: automatically advance past delivered/missed/dismissed/skipped slots to the next upcoming notification
      const activeNotificationSlots = occItems.filter(
        (o) =>
          o.status !== 'delivered' &&
          o.status !== 'missed' &&
          o.status !== 'dismissed' &&
          o.status !== 'skipped' &&
          o.status !== 'cancelled' &&
          o.status !== 'delivery_failed'
      );
      const activeSnoozed = activeNotificationSlots.find(
        (o) => o.status === 'snoozed' && (!o.snoozedUntil || Date.parse(o.snoozedUntil) > nowMs)
      );
      const futureSlot =
        activeNotificationSlots.find(
          (o) => o.status !== 'snoozed' && localDateTimeToMs(o.effectiveDate, o.effectiveTime) >= nowMs
        ) || null;
      nextUpcoming = activeSnoozed && (!futureSlot || (activeSnoozed.snoozedUntil && Date.parse(activeSnoozed.snoozedUntil) <= localDateTimeToMs(futureSlot.effectiveDate, futureSlot.effectiveTime)))
        ? activeSnoozed
        : futureSlot || activeSnoozed || null;
      actionableOccurrence = activeSnoozed || futureSlot || deliveredItems[deliveredItems.length - 1] || occItems[occItems.length - 1] || null;
    } else {
      const openItems = occItems.filter(
        (o) =>
          o.status !== 'completed' &&
          o.status !== 'dismissed' &&
          o.status !== 'skipped' &&
          o.status !== 'cancelled'
      );
      nextUpcoming = openItems.find((o) => localDateTimeToMs(o.effectiveDate, o.effectiveTime) >= nowMs) || openItems[0] || null;
      actionableOccurrence =
        openItems.find((o) => o.effectiveDate === todayStr && !o.isOverdue) ||
        openItems.find((o) => o.effectiveDate === todayStr) ||
        openItems.find((o) => o.isOverdue) ||
        nextUpcoming;
    }

    const latestCompletedOccurrence = isTaskLinked
      ? [...occItems].reverse().find((o) => o.status === 'completed') || null
      : null;

    // Enforce strict separation: ordinary reminders NEVER count as overdue tasks or completed tasks!
    const hasOverdue = isTaskLinked && (stats.todayOverdue > 0 || occItems.some((o) => Boolean(o.isOverdue)));
    const hasSnoozed =
      stats.snoozedCount > 0 ||
      occItems.some((o) => o.status === 'snoozed' && (!o.snoozedUntil || Date.parse(o.snoozedUntil) > nowMs)) ||
      Boolean(rem.recurrence === 'once' && rem.snoozedUntil && Date.parse(rem.snoozedUntil) > nowMs);
    const hasToday =
      stats.todayScheduled > 0 ||
      (isTaskLinked && stats.todayPending > 0) ||
      occItems.some((o) => o.effectiveDate === todayStr);
    const hasUpcoming =
      stats.upcomingCount > 0 ||
      occItems.some(
        (o) =>
          o.effectiveDate > todayStr &&
          o.status !== 'completed' &&
          o.status !== 'dismissed' &&
          o.status !== 'skipped' &&
          o.status !== 'cancelled'
      );
    const hasCompleted =
      isTaskLinked && (stats.totalCompleted > 0 || isLinkedOnceCompleted || occItems.some((o) => o.status === 'completed'));
    const hasMissed =
      stats.missedCount > 0 || occItems.some((o) => o.status === 'missed' || o.status === 'delivery_failed');
    const hasNotificationHistory =
      (stats.totalDelivered || 0) > 0 ||
      stats.missedCount > 0 ||
      stats.dismissedCount > 0 ||
      stats.skippedCount > 0 ||
      stats.snoozedCount > 0 ||
      (stats.deliveryFailedCount || 0) > 0 ||
      occItems.some((o) => o.status !== 'scheduled');

    let seriesStatus: ReminderSeriesSummary['seriesStatus'] = 'active';
    if (rem.paused) seriesStatus = 'paused';
    else if (isTaskLinked && !isRecurring && hasCompleted) seriesStatus = 'completed';
    else if (hasSnoozed && (!nextUpcoming || nextUpcoming.status === 'snoozed')) seriesStatus = 'snoozed';

    if (hasToday || hasOverdue) counts.today++;
    if (hasUpcoming) counts.upcoming++;
    if (hasOverdue) counts.overdue++;
    if (isRecurring) counts.recurring++;
    if (hasSnoozed) counts.snoozed++;
    if (hasCompleted) counts.completed++;
    if (hasMissed) counts.missed = (counts.missed || 0) + 1;
    if (hasNotificationHistory) counts.history = (counts.history || 0) + 1;
    if (rem.paused) counts.paused++;

    allSeries.push({
      id: rem.id,
      seriesType: 'reminder',
      reminder: effectiveRem,
      title: rem.title,
      description: rem.description || '',
      category: rem.category || 'Personal',
      color: rem.color || '#3B82F6',
      priority: rem.priority || 'normal',
      recurrence: rem.recurrence,
      recurrenceLabel: recurrenceSummary,
      isRecurring,
      isTaskLinked,
      linkedTaskId,
      linkedTaskTitle,
      seriesStatus,
      paused: Boolean(rem.paused),
      enabled: rem.enabled,
      nextOccurrence: nextUpcoming,
      actionableOccurrence,
      latestCompletedOccurrence,
      lastDeliveredAt,
      stats,
      hasOverdue,
      hasSnoozed,
      hasToday,
      hasUpcoming,
      hasCompleted,
      hasMissed,
      hasNotificationHistory,
      sourceType: rem.sourceType,
      sourceId: rem.sourceId,
      sourceLabel,
    });
  }

  // Apply filters strictly at series level (one bar per series ID)
  const view = opts.view || 'all';
  let filtered = allSeries.filter((s) => {
    if (view === 'today') return s.hasToday || s.hasOverdue;
    if (view === 'upcoming') return s.hasUpcoming;
    if (view === 'overdue' || view === 'overdue_tasks') return s.isTaskLinked && s.hasOverdue;
    if (view === 'recurring') return s.isRecurring;
    if (view === 'snoozed') return s.hasSnoozed;
    if (view === 'completed' || view === 'completed_tasks') return s.isTaskLinked && s.hasCompleted;
    if (view === 'missed') return s.hasMissed;
    if (view === 'history') return s.hasNotificationHistory;
    if (view === 'paused') return s.paused;
    return true;
  });

  if (opts.category && opts.category !== 'all') {
    const catLower = opts.category.toLowerCase();
    filtered = filtered.filter((s) => (s.category || 'Personal').toLowerCase() === catLower);
  }
  if (opts.priority && opts.priority !== 'all') {
    filtered = filtered.filter((s) => s.priority === opts.priority);
  }
  if (opts.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    filtered = filtered.filter((s) =>
      `${s.title} ${s.description} ${s.category} ${s.recurrenceLabel} ${s.sourceLabel || ''} ${s.linkedTaskTitle || ''}`
        .toLowerCase()
        .includes(q)
    );
  }

  const sortBy = opts.sortBy || 'time_asc';
  filtered.sort((a, b) => {
    if (sortBy === 'priority') {
      const diff = prioritySortWeight(b.priority) - prioritySortWeight(a.priority);
      if (diff !== 0) return diff;
    } else if (sortBy === 'title') {
      return a.title.localeCompare(b.title);
    }
    const ta = a.nextOccurrence
      ? `${a.nextOccurrence.effectiveDate}T${a.nextOccurrence.effectiveTime}`
      : `9999-12-31T23:59`;
    const tb = b.nextOccurrence
      ? `${b.nextOccurrence.effectiveDate}T${b.nextOccurrence.effectiveTime}`
      : `9999-12-31T23:59`;
    return sortBy === 'time_desc' ? tb.localeCompare(ta) : ta.localeCompare(tb);
  });

  const total = filtered.length;
  const offset = Math.max(0, Number(opts.offset || 0));
  const limit = opts.limit && opts.limit > 0 ? Math.min(200, Number(opts.limit)) : total;
  return { series: filtered.slice(offset, offset + limit), counts, total };
}

export function getReminderOccurrencesForSeriesPage(
  db: DatabaseSync,
  reminderId: string,
  opts: {
    filter?:
      | 'today'
      | 'upcoming'
      | 'overdue'
      | 'completed'
      | 'delivered'
      | 'missed'
      | 'delivery_failed'
      | 'snoozed'
      | 'dismissed'
      | 'skipped'
      | 'history'
      | 'all';
    date?: string;
    limit?: number;
    offset?: number;
    nowIsoStr?: string;
  } = {}
): { items: ReminderOccurrenceItem[]; total: number; hasMore: boolean } {
  const row = db
    .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
    .get(reminderId) as Record<string, unknown> | undefined;
  if (!row) return { items: [], total: 0, hasMore: false };

  const rem = mapReminderRow(row);
  const linkedTaskRow = rem.linkedTaskId
    ? ((db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(rem.linkedTaskId) as
        | Record<string, unknown>
        | undefined) || null)
    : null;
  const isTaskLinked = Boolean(linkedTaskRow);
  const effectiveRem: ReminderItem = {
    ...rem,
    isTaskLinked,
    linkedTaskId: isTaskLinked ? String(linkedTaskRow!.id) : null,
  };

  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();
  const filter = opts.filter || 'today';
  const targetDate = isValidLocalDate(opts.date) ? opts.date : null;

  let startDate = todayStr;
  let endDate = todayStr;
  if (targetDate) {
    startDate = targetDate;
    endDate = targetDate;
  } else if (filter === 'today') {
    startDate = todayStr;
    endDate = todayStr;
  } else if (filter === 'upcoming') {
    startDate = addDaysLocal(todayStr, 1);
    endDate = addDaysLocal(todayStr, rem.recurrence === 'interval_minutes' ? 7 : 60);
  } else if (
    filter === 'overdue' ||
    filter === 'history' ||
    filter === 'completed' ||
    filter === 'delivered' ||
    filter === 'missed' ||
    filter === 'delivery_failed' ||
    filter === 'dismissed' ||
    filter === 'skipped'
  ) {
    startDate = addDaysLocal(todayStr, -30) > rem.date ? addDaysLocal(todayStr, -30) : rem.date;
    endDate = todayStr;
  } else {
    startDate = addDaysLocal(todayStr, -14) > rem.date ? addDaysLocal(todayStr, -14) : rem.date;
    endDate = addDaysLocal(todayStr, 14);
  }

  const occRows = db
    .prepare('SELECT * FROM reminder_occurrences WHERE reminder_id = ?')
    .all(reminderId) as Array<Record<string, unknown>>;
  const recMap = new Map<string, Record<string, unknown>>();
  for (const r of occRows) recMap.set(String(r.occurrence_key), r);

  const taskOccMap = new Map<string, Record<string, unknown>>();
  if (linkedTaskRow) {
    const tOccRows = db
      .prepare('SELECT * FROM task_occurrences WHERE task_id = ?')
      .all(String(linkedTaskRow.id)) as Array<Record<string, unknown>>;
    for (const tr of tOccRows) taskOccMap.set(String(tr.occurrence_key), tr);
  }

  const slots = generateReminderOccurrenceSlots(effectiveRem, startDate, endDate, 5000);
  const slotMap = new Map<string, ReminderSlot>();
  for (const s of slots) slotMap.set(s.occurrenceKey, s);

  for (const [k, r] of recMap.entries()) {
    const effDate = String(r.effective_date || r.scheduled_date || rem.date);
    if (effDate >= startDate && effDate <= endDate && !slotMap.has(k)) {
      slotMap.set(k, {
        occurrenceKey: k,
        date: String(r.scheduled_date || rem.date),
        time: String(r.scheduled_time || rem.time),
        scheduledAt: String(r.scheduled_at || `${rem.date}T${rem.time}:00`),
      });
    }
  }

  const recurrenceSummary = describeRecurrence(effectiveRem);
  const sourceLabel = linkedTaskRow
    ? String(linkedTaskRow.title)
    : rem.sourceType && rem.sourceId
    ? resolveEntityById(db, rem.sourceType as LinkableEntityType, rem.sourceId).title
    : null;

  let items = Array.from(slotMap.values()).map((s) =>
    buildReminderOccItem(
      effectiveRem,
      s,
      recMap.get(s.occurrenceKey),
      recurrenceSummary,
      sourceLabel,
      nowMs,
      linkedTaskRow,
      taskOccMap.get(s.occurrenceKey) || null
    )
  );

  items = items.filter((item) => {
    if (targetDate) {
      return item.effectiveDate === targetDate;
    }
    switch (filter) {
      case 'today':
        return item.effectiveDate === todayStr;
      case 'upcoming':
        return (
          item.effectiveDate > todayStr &&
          item.status !== 'completed' &&
          item.status !== 'dismissed' &&
          item.status !== 'skipped'
        );
      case 'overdue':
        return isTaskLinked && Boolean(item.isOverdue);
      case 'completed':
        return isTaskLinked && item.status === 'completed';
      case 'delivered':
        return item.status === 'delivered' || Boolean(item.deliveredAt);
      case 'missed':
        return item.status === 'missed';
      case 'delivery_failed':
        return item.status === 'delivery_failed';
      case 'snoozed':
        return item.status === 'snoozed' || Boolean(item.snoozedUntil);
      case 'dismissed':
        return item.status === 'dismissed';
      case 'skipped':
        return item.status === 'skipped';
      case 'history':
        return item.effectiveDate <= todayStr || item.status !== 'scheduled';
      case 'all':
      default:
        return true;
    }
  });

  if (
    filter === 'history' ||
    filter === 'completed' ||
    filter === 'delivered' ||
    filter === 'missed' ||
    filter === 'delivery_failed' ||
    filter === 'dismissed' ||
    filter === 'skipped'
  ) {
    items.sort((a, b) => `${b.effectiveDate}T${b.effectiveTime}`.localeCompare(`${a.effectiveDate}T${a.effectiveTime}`));
  } else {
    items.sort((a, b) => `${a.effectiveDate}T${a.effectiveTime}`.localeCompare(`${b.effectiveDate}T${b.effectiveTime}`));
  }

  const total = items.length;
  const offset = Math.max(0, Number(opts.offset || 0));
  const limit = Math.max(1, Math.min(100, Number(opts.limit || 25)));
  const sliced = items.slice(offset, offset + limit);
  return { items: sliced, total, hasMore: offset + sliced.length < total };
}

function buildTaskOccItem(
  task: TaskItem,
  slot: ReminderSlot,
  rec: Record<string, unknown> | undefined,
  recurrenceSummary: string,
  nowMs: number
): TaskOccurrenceItem {
  const isRecurring = (task.recurrence || 'once') !== 'once';
  const effectiveDate = rec?.effective_date ? String(rec.effective_date) : slot.date;
  const effectiveTime = rec?.effective_time ? String(rec.effective_time) : slot.time;
  const effectiveAt = rec?.effective_at ? String(rec.effective_at) : slot.scheduledAt;
  const status = (
    rec?.status
      ? String(rec.status)
      : !isRecurring && task.completed
      ? 'completed'
      : 'scheduled'
  ) as ReminderOccurrenceStatus;
  const snoozedUntil = rec?.snoozed_until ? String(rec.snoozed_until) : null;
  const occMs = localDateTimeToMs(effectiveDate, effectiveTime);
  const isClosed = status === 'completed' || status === 'dismissed' || status === 'skipped' || status === 'cancelled';
  const isOverdue = !isClosed && status !== 'snoozed' && Boolean(task.dueDate || isRecurring) && occMs < nowMs;

  return {
    occurrenceKey: slot.occurrenceKey,
    taskId: task.id,
    title: task.title,
    description: task.description || '',
    category: task.category || 'General',
    priority: task.priority,
    recurrence: task.recurrence || 'once',
    recurrenceSummary,
    isRecurring,
    scheduledDate: slot.date,
    scheduledTime: slot.time,
    scheduledAt: slot.scheduledAt,
    effectiveDate,
    effectiveTime,
    effectiveAt,
    rescheduledAt: rec?.rescheduled_at ? String(rec.rescheduled_at) : null,
    status,
    snoozedUntil,
    completedAt: rec?.completed_at ? String(rec.completed_at) : !isRecurring ? task.completedAt : null,
    skippedAt: rec?.skipped_at ? String(rec.skipped_at) : null,
    dismissedAt: rec?.dismissed_at ? String(rec.dismissed_at) : null,
    actualDurationMin:
      rec?.actual_duration_min !== null && rec?.actual_duration_min !== undefined
        ? Number(rec.actual_duration_min)
        : null,
    targetDurationMin: task.targetDurationMin ?? null,
    isOverdue,
    task,
  };
}

export function getTaskSeriesSummaries(
  db: DatabaseSync,
  opts: SeriesQueryOptions = {}
): { series: TaskSeriesSummary[]; counts: SeriesCounts; total: number } {
  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();
  const firstDayOfWeek = getAppFirstDayOfWeek(db);

  const rawTasks = db
    .prepare('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY completed ASC, created_at DESC')
    .all() as Array<Record<string, unknown>>;
  const tasks = rawTasks.map(mapTaskRow);
  const taskIds = tasks.map((t) => t.id);

  const occByTask = new Map<string, Map<string, Record<string, unknown>>>();
  const subtasksByTask = new Map<string, NonNullable<TaskItem['subtasks']>>();
  const reminderCountByTask = new Map<string, number>();
  const attachmentCountByTask = new Map<string, number>();

  if (taskIds.length > 0) {
    const placeholders = taskIds.map(() => '?').join(',');
    const occRows = db
      .prepare(`SELECT * FROM task_occurrences WHERE task_id IN (${placeholders})`)
      .all(...taskIds) as Array<Record<string, unknown>>;
    for (const row of occRows) {
      const tid = String(row.task_id);
      if (!occByTask.has(tid)) occByTask.set(tid, new Map());
      occByTask.get(tid)!.set(String(row.occurrence_key), row);
    }

    try {
      const subRows = db
        .prepare(`SELECT * FROM task_subtasks WHERE task_id IN (${placeholders}) ORDER BY sort_order ASC, created_at ASC`)
        .all(...taskIds) as Array<Record<string, unknown>>;
      for (const s of subRows) {
        const tid = String(s.task_id);
        if (!subtasksByTask.has(tid)) subtasksByTask.set(tid, []);
        subtasksByTask.get(tid)!.push({
          id: String(s.id),
          taskId: tid,
          title: String(s.title),
          description: String(s.description || ''),
          completed: Boolean(s.completed),
          completedAt: s.completed_at ? String(s.completed_at) : null,
          dueDate: s.due_date ? String(s.due_date) : null,
          priority: (String(s.priority || 'medium') as TaskItem['priority']),
          sortOrder: Number(s.sort_order ?? 0),
          createdAt: String(s.created_at),
          updatedAt: s.updated_at ? String(s.updated_at) : undefined,
        });
      }
    } catch {
      // Table may not exist before v16 migration
    }

    const remCounts = db
      .prepare(
        `SELECT COALESCE(linked_task_id, source_id) AS tid, COUNT(*) AS cnt
         FROM reminders
         WHERE deleted_at IS NULL
           AND (linked_task_id IN (${placeholders}) OR (source_type = 'task' AND source_id IN (${placeholders})))
         GROUP BY COALESCE(linked_task_id, source_id)`
      )
      .all(...taskIds, ...taskIds) as Array<{ tid: string; cnt: number }>;
    for (const rc of remCounts) {
      reminderCountByTask.set(String(rc.tid), Number(rc.cnt || 0));
    }

    const fileCounts = db
      .prepare(
        `SELECT owner_id AS tid, COUNT(*) AS cnt
         FROM managed_files
         WHERE deleted_at IS NULL AND owner_type = 'task' AND owner_id IN (${placeholders})
         GROUP BY owner_id`
      )
      .all(...taskIds) as Array<{ tid: string; cnt: number }>;
    for (const fc of fileCounts) {
      attachmentCountByTask.set(String(fc.tid), Number(fc.cnt || 0));
    }

    for (const t of tasks) {
      const subs = subtasksByTask.get(t.id) || [];
      t.subtasks = subs;
      t.subtaskCount = subs.length;
      t.subtaskCompletedCount = subs.filter((s) => s.completed).length;
      t.reminderCount = reminderCountByTask.get(t.id) || 0;
      t.attachmentCount = attachmentCountByTask.get(t.id) || 0;
    }
  }

  const counts: SeriesCounts = {
    today: 0,
    upcoming: 0,
    overdue: 0,
    recurring: 0,
    snoozed: 0,
    completed: 0,
    paused: 0,
    all: tasks.length,
  };

  const allSeries: TaskSeriesSummary[] = [];

  for (const task of tasks) {
    const shape = taskToRecurrenceShape(task);
    const isRecurring = (task.recurrence || 'once') !== 'once';
    const recMap = occByTask.get(task.id) || new Map<string, Record<string, unknown>>();
    const evalMap = new Map<string, Partial<EvaluableOccurrenceState>>();
    for (const [k, row] of recMap.entries()) {
      evalMap.set(k, {
        occurrenceKey: k,
        scheduledDate: String(row.scheduled_date || shape.date || todayStr),
        scheduledTime: String(row.scheduled_time || shape.time || '09:00'),
        effectiveDate: String(row.effective_date || row.scheduled_date || shape.date || todayStr),
        effectiveTime: String(row.effective_time || row.scheduled_time || shape.time || '09:00'),
        status: (row.status ? String(row.status) : 'scheduled') as ReminderOccurrenceStatus,
        snoozedUntil: row.snoozed_until ? String(row.snoozed_until) : null,
      });
    }

    const recurrenceSummary = describeRecurrence(shape);
    const stats = computeSeriesProgressAndStreaks({
      seriesShape: shape,
      recordedStates: evalMap,
      todayStr,
      nowMs,
      firstDayOfWeek,
      isSingleCompletedFallback: !isRecurring && task.completed,
      hasDueSchedule: isRecurring || Boolean(task.dueDate),
    });

    const anchorDate = shape.date || todayStr;
    const scanStart = addDaysLocal(todayStr, -14) > anchorDate ? addDaysLocal(todayStr, -14) : anchorDate;
    const scanEnd = addDaysLocal(todayStr, isRecurring ? 90 : 365);
    const rawSlots = generateReminderOccurrenceSlots(shape, scanStart, scanEnd, 4000);
    const slotMap = new Map<string, ReminderSlot>();
    for (const s of rawSlots) slotMap.set(s.occurrenceKey, s);
    for (const [k, row] of recMap.entries()) {
      if (!slotMap.has(k)) {
        slotMap.set(k, {
          occurrenceKey: k,
          date: String(row.scheduled_date || anchorDate),
          time: String(row.scheduled_time || shape.time || '09:00'),
          scheduledAt: String(row.scheduled_at || `${anchorDate}T${shape.time || '09:00'}:00`),
        });
      }
    }

    const occItems = Array.from(slotMap.values())
      .map((s) => buildTaskOccItem(task, s, recMap.get(s.occurrenceKey), recurrenceSummary, nowMs))
      .sort((a, b) => `${a.effectiveDate}T${a.effectiveTime}`.localeCompare(`${b.effectiveDate}T${b.effectiveTime}`));

    const openItems = occItems.filter(
      (o) =>
        o.status !== 'completed' &&
        o.status !== 'dismissed' &&
        o.status !== 'skipped' &&
        o.status !== 'cancelled'
    );
    const nextUpcoming = openItems.find((o) => localDateTimeToMs(o.effectiveDate, o.effectiveTime) >= nowMs) || openItems[0] || null;
    const actionable =
      openItems.find((o) => o.effectiveDate === todayStr && !o.isOverdue) ||
      openItems.find((o) => o.effectiveDate === todayStr) ||
      openItems.find((o) => o.isOverdue) ||
      nextUpcoming;

    const isCancelled = !isRecurring && task.status === 'cancelled';
    const hasOverdue = !isCancelled && (stats.todayOverdue > 0 || occItems.some((o) => Boolean(o.isOverdue)));
    const hasSnoozed = !isCancelled && (stats.snoozedCount > 0 || occItems.some((o) => o.status === 'snoozed'));
    const hasToday =
      !isCancelled &&
      (stats.todayScheduled > 0 ||
        stats.todayPending > 0 ||
        (!task.dueDate && !isRecurring && !task.completed) ||
        occItems.some((o) => o.effectiveDate === todayStr));
    const hasUpcoming = !isCancelled && (stats.upcomingCount > 0 || openItems.some((o) => o.effectiveDate > todayStr));
    const hasCompleted = stats.totalCompleted > 0 || (!isRecurring && task.completed);

    let seriesStatus: TaskSeriesSummary['seriesStatus'] = 'active';
    if (task.paused) seriesStatus = 'paused';
    else if (!isRecurring && (task.completed || isCancelled)) seriesStatus = 'completed';
    else if (openItems.length === 0 && hasCompleted && !isRecurring) seriesStatus = 'completed';
    else if (hasSnoozed && (!nextUpcoming || nextUpcoming.status === 'snoozed')) seriesStatus = 'snoozed';

    if (hasToday || hasOverdue) counts.today++;
    if (hasUpcoming) counts.upcoming++;
    if (hasOverdue) counts.overdue++;
    if (isRecurring) counts.recurring++;
    if (hasSnoozed) counts.snoozed++;
    if (hasCompleted) counts.completed++;
    if (task.paused) counts.paused++;

    allSeries.push({
      id: task.id,
      seriesType: 'task',
      task,
      title: task.title,
      description: task.description || '',
      category: task.category || 'General',
      priority: task.priority,
      recurrence: task.recurrence || 'once',
      recurrenceLabel: recurrenceSummary,
      isRecurring,
      seriesStatus,
      paused: Boolean(task.paused),
      targetDurationMin: task.targetDurationMin ?? null,
      nextOccurrence: nextUpcoming,
      actionableOccurrence: actionable,
      stats,
      hasOverdue,
      hasSnoozed,
      hasToday,
      hasUpcoming,
      hasCompleted,
    });
  }

  const view = opts.view || 'all';
  let filtered = allSeries.filter((s) => {
    if (view === 'today') return s.hasToday || s.hasOverdue;
    if (view === 'upcoming') return s.hasUpcoming;
    if (view === 'overdue') return s.hasOverdue;
    if (view === 'recurring') return s.isRecurring;
    if (view === 'snoozed') return s.hasSnoozed;
    if (view === 'completed') return s.hasCompleted;
    if (view === 'paused') return s.paused;
    return true;
  });

  if (opts.category && opts.category !== 'all') {
    const catLower = opts.category.toLowerCase();
    filtered = filtered.filter((s) => (s.category || 'General').toLowerCase() === catLower);
  }
  if (opts.priority && opts.priority !== 'all') {
    filtered = filtered.filter((s) => s.priority === opts.priority);
  }
  if (opts.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    filtered = filtered.filter((s) =>
      `${s.title} ${s.description} ${s.category} ${s.recurrenceLabel}`.toLowerCase().includes(q)
    );
  }

  const total = filtered.length;
  const offset = Math.max(0, Number(opts.offset || 0));
  const limit = opts.limit && opts.limit > 0 ? Math.min(200, Number(opts.limit)) : total;
  return { series: filtered.slice(offset, offset + limit), counts, total };
}

export function getTaskOccurrencesForSeriesPage(
  db: DatabaseSync,
  taskId: string,
  opts: {
    filter?: 'today' | 'upcoming' | 'overdue' | 'completed' | 'snoozed' | 'dismissed' | 'skipped' | 'history' | 'all';
    date?: string;
    limit?: number;
    offset?: number;
    nowIsoStr?: string;
  } = {}
): { items: TaskOccurrenceItem[]; total: number; hasMore: boolean } {
  const row = db
    .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
    .get(taskId) as Record<string, unknown> | undefined;
  if (!row) return { items: [], total: 0, hasMore: false };

  const task = mapTaskRow(row);
  const shape = taskToRecurrenceShape(task);
  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();
  const filter = opts.filter || 'today';
  const targetDate = isValidLocalDate(opts.date) ? opts.date : null;
  const anchorDate = shape.date || todayStr;

  let startDate = todayStr;
  let endDate = todayStr;
  if (targetDate) {
    startDate = targetDate;
    endDate = targetDate;
  } else if (filter === 'today') {
    startDate = todayStr;
    endDate = todayStr;
  } else if (filter === 'upcoming') {
    startDate = addDaysLocal(todayStr, 1);
    endDate = addDaysLocal(todayStr, task.recurrence === 'interval_minutes' ? 7 : 60);
  } else if (filter === 'overdue' || filter === 'history' || filter === 'completed' || filter === 'dismissed' || filter === 'skipped') {
    startDate = addDaysLocal(todayStr, -30) > anchorDate ? addDaysLocal(todayStr, -30) : anchorDate;
    endDate = todayStr;
  } else {
    startDate = addDaysLocal(todayStr, -14) > anchorDate ? addDaysLocal(todayStr, -14) : anchorDate;
    endDate = addDaysLocal(todayStr, 14);
  }

  const occRows = db
    .prepare('SELECT * FROM task_occurrences WHERE task_id = ?')
    .all(taskId) as Array<Record<string, unknown>>;
  const recMap = new Map<string, Record<string, unknown>>();
  for (const r of occRows) recMap.set(String(r.occurrence_key), r);

  const slots = generateReminderOccurrenceSlots(shape, startDate, endDate, 5000);
  const slotMap = new Map<string, ReminderSlot>();
  for (const s of slots) slotMap.set(s.occurrenceKey, s);

  for (const [k, r] of recMap.entries()) {
    const effDate = String(r.effective_date || r.scheduled_date || anchorDate);
    if (effDate >= startDate && effDate <= endDate && !slotMap.has(k)) {
      slotMap.set(k, {
        occurrenceKey: k,
        date: String(r.scheduled_date || anchorDate),
        time: String(r.scheduled_time || shape.time || '09:00'),
        scheduledAt: String(r.scheduled_at || `${anchorDate}T${shape.time || '09:00'}:00`),
      });
    }
  }

  const recurrenceSummary = describeRecurrence(shape);
  let items = Array.from(slotMap.values()).map((s) =>
    buildTaskOccItem(task, s, recMap.get(s.occurrenceKey), recurrenceSummary, nowMs)
  );

  items = items.filter((item) => {
    if (targetDate) return item.effectiveDate === targetDate;
    switch (filter) {
      case 'today':
        return item.effectiveDate === todayStr;
      case 'upcoming':
        return item.effectiveDate > todayStr && item.status !== 'completed' && item.status !== 'dismissed' && item.status !== 'skipped';
      case 'overdue':
        return Boolean(item.isOverdue);
      case 'completed':
        return item.status === 'completed';
      case 'snoozed':
        return item.status === 'snoozed' || Boolean(item.snoozedUntil);
      case 'dismissed':
        return item.status === 'dismissed';
      case 'skipped':
        return item.status === 'skipped';
      case 'history':
        return item.effectiveDate <= todayStr || item.status !== 'scheduled';
      case 'all':
      default:
        return true;
    }
  });

  if (filter === 'history' || filter === 'completed' || filter === 'dismissed' || filter === 'skipped') {
    items.sort((a, b) => `${b.effectiveDate}T${b.effectiveTime}`.localeCompare(`${a.effectiveDate}T${a.effectiveTime}`));
  } else {
    items.sort((a, b) => `${a.effectiveDate}T${a.effectiveTime}`.localeCompare(`${b.effectiveDate}T${b.effectiveTime}`));
  }

  const total = items.length;
  const offset = Math.max(0, Number(opts.offset || 0));
  const limit = Math.max(1, Math.min(100, Number(opts.limit || 25)));
  const sliced = items.slice(offset, offset + limit);
  return { items: sliced, total, hasMore: offset + sliced.length < total };
}

// =========================================================================
// EXPLICIT REMINDER <-> TASK ASSOCIATION & NOTIFICATION HELPERS
// =========================================================================

function mapReminderPriorityToTaskPriority(priority?: string | null): 'low' | 'medium' | 'high' {
  if (priority === 'high' || priority === 'urgent') return 'high';
  if (priority === 'low') return 'low';
  return 'medium';
}

/**
 * Trigger an immediate notification delivery for a reminder without altering its recurrence schedule
 * or auto-completing any linked task.
 */
export function triggerReminderNotificationNow(
  db: DatabaseSync,
  reminderId: string,
  nowIsoStr: string = nowIso()
): { notificationId: string; occurrenceKey: string; deliveredAt: string } | null {
  const row = db
    .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
    .get(reminderId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const rem = mapReminderRow(row);
  const dt = new Date(Date.parse(nowIsoStr));
  const dateStr = todayLocalDate(dt);
  const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  const occKey = `manual::${dateStr}T${timeStr}::${newId().slice(0, 6)}`;
  const notifId = newId();

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO reminder_deliveries (id, reminder_id, occurrence_key, status, scheduled_for, delivered_at, created_at)
       VALUES (?, ?, ?, 'delivered', ?, ?, ?)`
    ).run(newId(), rem.id, occKey, `${dateStr}T${timeStr}:00`, nowIsoStr, nowIsoStr);
    db.prepare(
      `INSERT INTO reminder_occurrences (
         reminder_id, occurrence_key, scheduled_date, scheduled_time, scheduled_at,
         effective_date, effective_time, effective_at, status, delivered_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?, ?)`
    ).run(
      rem.id,
      occKey,
      dateStr,
      timeStr,
      `${dateStr}T${timeStr}:00`,
      dateStr,
      timeStr,
      `${dateStr}T${timeStr}:00`,
      nowIsoStr,
      nowIsoStr
    );
    db.prepare(
      `INSERT INTO notifications (id, title, message, category, route, read, dismissed, snoozed_until, created_at)
       VALUES (?, ?, ?, 'reminder', 'reminders', 0, 0, NULL, ?)`
    ).run(
      notifId,
      rem.title,
      rem.description ? `${rem.description} (manual alert)` : `Reminder notification triggered now`,
      nowIsoStr
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { notificationId: notifId, occurrenceKey: occKey, deliveredAt: nowIsoStr };
}

/**
 * Explicitly associate a reminder with an existing task OR create ONE synchronized task.
 * Idempotent: if createTask is requested for a reminder that already has a live linked task,
 * returns that existing task instead of duplicating task records.
 */
export function linkReminderToTask(
  db: DatabaseSync,
  reminderId: string,
  opts: { taskId?: string | null; createTask?: boolean; taskTitle?: string; targetDurationMin?: number | null }
): { reminder: ReminderItem; task: TaskItem; created: boolean } {
  const remRow = db
    .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
    .get(reminderId) as Record<string, unknown> | undefined;
  if (!remRow) {
    throw new Error('REMINDER_NOT_FOUND');
  }

  const ts = nowIso();

  if (opts.taskId) {
    const taskRow = db
      .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
      .get(opts.taskId) as Record<string, unknown> | undefined;
    if (!taskRow) {
      throw new Error('TASK_NOT_FOUND');
    }
    db.prepare(
      `UPDATE reminders
       SET linked_task_id = ?, source_type = 'task', source_id = ?, suppressed_reason = NULL, updated_at = ?
       WHERE id = ?`
    ).run(opts.taskId, opts.taskId, ts, reminderId);

    const updatedRem = db.prepare('SELECT * FROM reminders WHERE id = ?').get(reminderId) as Record<string, unknown>;
    return { reminder: mapReminderRow(updatedRem), task: mapTaskRow(taskRow), created: false };
  }

  // If already linked to a live task, never create a duplicate task on repeated edits/calls
  const existingLinkId = remRow.linked_task_id
    ? String(remRow.linked_task_id)
    : remRow.source_type === 'task' && remRow.source_id
    ? String(remRow.source_id)
    : null;
  if (existingLinkId) {
    const existingTask = db
      .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
      .get(existingLinkId) as Record<string, unknown> | undefined;
    if (existingTask) {
      if (!remRow.linked_task_id) {
        db.prepare(`UPDATE reminders SET linked_task_id = ?, updated_at = ? WHERE id = ?`).run(
          existingLinkId,
          ts,
          reminderId
        );
      }
      const updatedRem = db.prepare('SELECT * FROM reminders WHERE id = ?').get(reminderId) as Record<string, unknown>;
      return { reminder: mapReminderRow(updatedRem), task: mapTaskRow(existingTask), created: false };
    }
  }

  if (!opts.createTask) {
    throw new Error('TASK_LINK_PARAMS_REQUIRED');
  }

  const taskId = newId();
  const title = (opts.taskTitle && opts.taskTitle.trim()) || String(remRow.title);
  const description = String(remRow.description || '');
  const priority = mapReminderPriorityToTaskPriority(remRow.priority ? String(remRow.priority) : 'normal');
  const category = String(remRow.category || 'General');
  const dueDate = remRow.date ? String(remRow.date) : null;
  const dueTime = remRow.time ? String(remRow.time) : '09:00';
  const recurrence = String(remRow.recurrence || 'once');
  const recurrenceConfigJson = String(remRow.recurrence_config_json || '{}');
  const repeatEndType = String(remRow.repeat_end_type || 'never');
  const repeatEndDate = remRow.repeat_end_date ? String(remRow.repeat_end_date) : null;
  const repeatEndCount =
    remRow.repeat_end_count !== null && remRow.repeat_end_count !== undefined ? Number(remRow.repeat_end_count) : null;
  const targetDurationMin =
    opts.targetDurationMin !== undefined && opts.targetDurationMin !== null ? Math.max(1, Number(opts.targetDurationMin)) : null;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO tasks (
        id, title, description, completed, priority, due_date, due_time, category,
        recurrence, recurrence_config_json, repeat_end_type, repeat_end_date, repeat_end_count,
        paused, target_duration_min, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      taskId,
      title,
      description,
      priority,
      dueDate,
      dueTime,
      category,
      recurrence,
      recurrenceConfigJson,
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
      remRow.paused ? 1 : 0,
      targetDurationMin,
      ts,
      ts
    );

    db.prepare(
      `UPDATE reminders
       SET linked_task_id = ?, source_type = 'task', source_id = ?, suppressed_reason = NULL, updated_at = ?
       WHERE id = ?`
    ).run(taskId, taskId, ts, reminderId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const updatedRem = db.prepare('SELECT * FROM reminders WHERE id = ?').get(reminderId) as Record<string, unknown>;
  const createdTask = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown>;
  return { reminder: mapReminderRow(updatedRem), task: mapTaskRow(createdTask), created: true };
}

/**
 * Remove the reminder-to-task association. Preserves the task and its completion history intact by default.
 */
export function unlinkReminderFromTask(
  db: DatabaseSync,
  reminderId: string,
  deleteTask = false
): { reminder: ReminderItem; unlinkedTaskId: string | null; taskPreserved: boolean } {
  const remRow = db
    .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
    .get(reminderId) as Record<string, unknown> | undefined;
  if (!remRow) {
    throw new Error('REMINDER_NOT_FOUND');
  }
  const prevTaskId = remRow.linked_task_id
    ? String(remRow.linked_task_id)
    : remRow.source_type === 'task' && remRow.source_id
    ? String(remRow.source_id)
    : null;
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    const clearSource = remRow.source_type === 'task';
    db.prepare(
      `UPDATE reminders
       SET linked_task_id = NULL,
           source_type = CASE WHEN ? = 1 THEN NULL ELSE source_type END,
           source_id = CASE WHEN ? = 1 THEN NULL ELSE source_id END,
           suppressed_reason = CASE WHEN suppressed_reason IN ('source_completed', 'source_deleted') THEN NULL ELSE suppressed_reason END,
           enabled = CASE WHEN suppressed_reason IN ('source_completed', 'source_deleted') THEN 1 ELSE enabled END,
           updated_at = ?
       WHERE id = ?`
    ).run(clearSource ? 1 : 0, clearSource ? 1 : 0, ts, reminderId);

    if (deleteTask && prevTaskId) {
      db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
        ts,
        ts,
        prevTaskId
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const updatedRem = db.prepare('SELECT * FROM reminders WHERE id = ?').get(reminderId) as Record<string, unknown>;
  return {
    reminder: mapReminderRow(updatedRem),
    unlinkedTaskId: prevTaskId,
    taskPreserved: !deleteTask,
  };
}

/**
 * Retrieve notification delivery history + upcoming scheduled notification times for a reminder.
 */
export function getReminderNotificationHistory(
  db: DatabaseSync,
  reminderId: string,
  opts: { limit?: number; nowIsoStr?: string } = {}
): {
  reminderId: string;
  isTaskLinked: boolean;
  linkedTaskId: string | null;
  history: Array<{
    occurrenceKey: string;
    scheduledAt: string;
    effectiveAt: string;
    status: ReminderOccurrenceStatus;
    deliveredAt: string | null;
    snoozedAt: string | null;
    snoozedUntil: string | null;
    dismissedAt: string | null;
    skippedAt: string | null;
    deliveryError: string | null;
  }>;
  upcoming: Array<{ occurrenceKey: string; scheduledDate: string; scheduledTime: string; scheduledAt: string }>;
} | null {
  const row = db
    .prepare('SELECT * FROM reminders WHERE id = ? AND deleted_at IS NULL')
    .get(reminderId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const rem = mapReminderRow(row);
  const limit = Math.max(1, Math.min(200, Number(opts.limit || 50)));
  const nowIsoStr = opts.nowIsoStr || nowIso();
  const nowDateObj = new Date(Date.parse(nowIsoStr));
  const todayStr = todayLocalDate(nowDateObj);
  const nowMs = nowDateObj.getTime();

  const occRows = db
    .prepare(
      `SELECT * FROM reminder_occurrences
       WHERE reminder_id = ?
       ORDER BY effective_date DESC, effective_time DESC
       LIMIT ?`
    )
    .all(reminderId, limit) as Array<Record<string, unknown>>;

  const history = occRows.map((r) => {
    let st = String(r.status || 'scheduled') as ReminderOccurrenceStatus;
    if (!rem.isTaskLinked && st === 'completed') {
      st = r.delivered_at ? 'delivered' : 'dismissed';
    }
    return {
      occurrenceKey: String(r.occurrence_key),
      scheduledAt: String(r.scheduled_at),
      effectiveAt: String(r.effective_at),
      status: st,
      deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
      snoozedAt: r.snoozed_at ? String(r.snoozed_at) : null,
      snoozedUntil: r.snoozed_until ? String(r.snoozed_until) : null,
      dismissedAt: r.dismissed_at ? String(r.dismissed_at) : null,
      skippedAt: r.skipped_at ? String(r.skipped_at) : null,
      deliveryError: r.delivery_error ? String(r.delivery_error) : null,
    };
  });

  const endDate = addDaysLocal(todayStr, rem.recurrence === 'interval_minutes' ? 3 : 30);
  const slots = generateReminderOccurrenceSlots(rem, todayStr, endDate, 200);
  const closedSet = new Set(
    occRows
      .filter((r) => ['delivered', 'dismissed', 'skipped', 'cancelled', 'missed'].includes(String(r.status)))
      .map((r) => String(r.occurrence_key))
  );
  const upcoming = slots
    .filter((s) => !closedSet.has(s.occurrenceKey) && localDateTimeToMs(s.date, s.time) >= nowMs)
    .slice(0, 10)
    .map((s) => ({
      occurrenceKey: s.occurrenceKey,
      scheduledDate: s.date,
      scheduledTime: s.time,
      scheduledAt: s.scheduledAt,
    }));

  return {
    reminderId: rem.id,
    isTaskLinked: Boolean(rem.isTaskLinked),
    linkedTaskId: rem.linkedTaskId || null,
    history,
    upcoming,
  };
}

