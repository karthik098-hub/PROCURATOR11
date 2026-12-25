import type { DatabaseSync } from 'node:sqlite';
import { computeAnalyticsDashboard } from '../shared/analyticsEngine';
import type {
  ActiveTimeSegment,
  AnalyticsDashboardPayload,
  AnalyticsQueryFilters,
  AnalyticsTargetMetric,
  AnalyticsTargetPeriod,
  AnalyticsTargetRecord,
  AnalyticsTargetScopeType,
  ProgressSnapshotRecord,
} from '../shared/analyticsTypes';
import type { ActivityCategory, TrackedWorkKind } from '../shared/types';
import {
  buildCanonicalActivityLookupMaps,
  listActivityCategories,
  mapSessionRecord,
} from './activityCategoryService';
import { mapTransactionRow } from './financeService';
import { buildCanonicalAcademicMaps } from './integrationService';

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapAnalyticsTargetRow(r: Record<string, unknown>): AnalyticsTargetRecord {
  return {
    id: String(r.id),
    metric: String(r.metric) as AnalyticsTargetMetric,
    period: String(r.period) as AnalyticsTargetPeriod,
    scopeType: String(r.scope_type || 'all') as AnalyticsTargetScopeType,
    scopeId: r.scope_id ? String(r.scope_id) : null,
    scopeLabel: String(r.scope_label || 'All Workspace'),
    targetValue: Number(r.target_value || 0),
    unit: String(r.unit || 'min'),
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to ? String(r.effective_to) : null,
    enabled: Boolean(r.enabled),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function mapSnapshotRow(r: Record<string, unknown>): ProgressSnapshotRecord {
  return {
    id: String(r.id),
    entityType: String(r.entity_type) as ProgressSnapshotRecord['entityType'],
    entityId: String(r.entity_id),
    parentId: r.parent_id ? String(r.parent_id) : null,
    entityLabel: String(r.entity_label),
    metricName: String(r.metric_name),
    previousValue: r.previous_value !== null && r.previous_value !== undefined ? String(r.previous_value) : null,
    newValue: String(r.new_value),
    source: String(r.source || 'user_edit'),
    recordedAt: String(r.recorded_at),
  };
}

/**
 * Shared authoritative Analytics loader used by both REST /api/analytics/dashboard
 * and MCP analytics tools — strictly excludes Safe Notes & encrypted vault tables.
 */
export function loadAuthoritativeAnalyticsDashboard(
  db: DatabaseSync,
  filters: AnalyticsQueryFilters,
  currency = 'INR'
): AnalyticsDashboardPayload {
  const canonicalMaps = buildCanonicalAcademicMaps(db);
  const activityCategories = listActivityCategories(db, true);
  const actLookups = buildCanonicalActivityLookupMaps(db);

  const sessions = (
    db.prepare('SELECT * FROM study_sessions WHERE deleted_at IS NULL ORDER BY date DESC, created_at DESC').all() as Array<
      Record<string, unknown>
    >
  ).map((r) => mapSessionRecord(r, actLookups));

  const activeRow = db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
  const activeCatId = activeRow?.activity_category_id ? String(activeRow.activity_category_id) : null;
  const activeSubId = activeRow?.activity_subcategory_id ? String(activeRow.activity_subcategory_id) : null;
  const activeCatObj = activeCatId ? actLookups.categoryById.get(activeCatId) : undefined;
  const activeSubObj = activeSubId ? actLookups.categoryById.get(activeSubId) : undefined;
  const activeSession = activeRow
    ? {
        id: String(activeRow.id),
        title: String(activeRow.title),
        subtitle: String(activeRow.subtitle || ''),
        category: String(activeRow.category || 'Personal') as ActivityCategory,
        trackedWorkKind: String(activeRow.tracked_work_kind || 'other') as TrackedWorkKind,
        activityCategoryId: activeCatId,
        activitySubcategoryId: activeSubId,
        activityCategoryName: activeCatObj?.name || String(activeRow.category || 'Study'),
        activityCategoryColor: activeCatObj?.color || '#3b82f6',
        activityCategoryIcon: activeCatObj?.icon || 'clock',
        activitySubcategoryName: activeSubObj?.name || null,
        relationshipType: activeCatObj?.relationshipType || 'general',
        activityId: activeRow.activity_id ? String(activeRow.activity_id) : null,
        subjectId: activeRow.subject_id ? String(activeRow.subject_id) : null,
        unitId: activeRow.unit_id ? String(activeRow.unit_id) : null,
        topicId: activeRow.topic_id ? String(activeRow.topic_id) : null,
        projectId: activeRow.project_id ? String(activeRow.project_id) : null,
        milestoneId: activeRow.milestone_id ? String(activeRow.milestone_id) : null,
        taskId: activeRow.task_id ? String(activeRow.task_id) : null,
        learningItemId: activeRow.learning_item_id ? String(activeRow.learning_item_id) : null,
        resourceId: activeRow.resource_id ? String(activeRow.resource_id) : null,
        revisionPlanId: activeRow.revision_plan_id ? String(activeRow.revision_plan_id) : null,
        description: String(activeRow.description || ''),
        status: (activeRow.status === 'paused' ? 'paused' : 'running') as 'running' | 'paused',
        accumulatedSec: Number(activeRow.accumulated_sec || 0),
        lastResumedAt: String(activeRow.last_resumed_at),
        startedAt: String(activeRow.started_at),
        segments: parseJsonSafe<ActiveTimeSegment[]>(String(activeRow.segments_json || '[]'), []),
      }
    : null;

  const activities = (
    db.prepare('SELECT * FROM planner_activities WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>
  ).map((r) => {
    const aCatId = r.activity_category_id ? String(r.activity_category_id) : null;
    const aSubId = r.activity_subcategory_id ? String(r.activity_subcategory_id) : null;
    const aCat = aCatId ? actLookups.categoryById.get(aCatId) : undefined;
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ''),
      category: String(r.category || 'Personal') as ActivityCategory,
      trackedWorkKind: String(r.tracked_work_kind || 'other') as TrackedWorkKind,
      activityCategoryId: aCatId,
      activitySubcategoryId: aSubId,
      activityCategoryName: aCat?.name || null,
      activityCategoryColor: aCat?.color || null,
      date: r.date ? String(r.date) : null,
      startTime: r.start_time ? String(r.start_time) : null,
      endTime: r.end_time ? String(r.end_time) : null,
      plannedDurationMin: Number(r.planned_duration_min || 0),
      actualDurationSec: Number(r.actual_duration_sec || 0),
      deadline: r.deadline ? String(r.deadline) : null,
      priority: String(r.priority || 'medium') as 'low' | 'medium' | 'high',
      state: String(r.state || 'planned') as 'planned' | 'in_progress' | 'completed' | 'skipped' | 'postponed',
      linkedSubjectId: r.linked_subject_id ? String(r.linked_subject_id) : null,
      linkedTopicId: r.linked_topic_id ? String(r.linked_topic_id) : null,
      linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
      linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
      templateId: r.template_id ? String(r.template_id) : null,
      notes: String(r.notes || ''),
      createdAt: String(r.created_at),
      deletedAt: null,
    };
  });

  const subjectRows = db
    .prepare('SELECT * FROM academic_subjects WHERE deleted_at IS NULL ORDER BY semester_number ASC, sort_order ASC, name ASC')
    .all() as Array<Record<string, unknown>>;
  const unitRows = db
    .prepare('SELECT * FROM academic_units WHERE deleted_at IS NULL ORDER BY sort_order ASC')
    .all() as Array<Record<string, unknown>>;
  const unitMap = new Map<
    string,
    Array<{ id: string; subjectId: string; title: string; progress: number; assessed: boolean; completed: boolean; sortOrder: number }>
  >();
  for (const u of unitRows) {
    const sid = String(u.subject_id);
    if (!unitMap.has(sid)) unitMap.set(sid, []);
    unitMap.get(sid)!.push({
      id: String(u.id),
      subjectId: sid,
      title: String(u.title),
      progress: Number(u.progress || 0),
      assessed: Boolean(u.assessed || Number(u.progress || 0) > 0 || Boolean(u.completed)),
      completed: Boolean(u.completed),
      sortOrder: Number(u.sort_order || 0),
    });
  }
  const subjects = subjectRows.map((s) => ({
    id: String(s.id),
    scope: String(s.scope || 'semester'),
    sectionId: s.section_id ? String(s.section_id) : null,
    groupId: s.group_id ? String(s.group_id) : null,
    semesterNumber: s.semester_number !== null ? Number(s.semester_number) : null,
    name: String(s.name),
    code: String(s.code || ''),
    sortOrder: Number(s.sort_order || 0),
    createdAt: String(s.created_at),
    deletedAt: null,
    units: unitMap.get(String(s.id)) || [],
  }));

  const learningItems = (
    db.prepare('SELECT * FROM learning_items WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: String(r.id),
    type: String(r.type),
    category: String(r.category),
    categoryId: r.category_id ? String(r.category_id) : null,
    title: String(r.title),
    authorOrProvider: String(r.author_or_provider || ''),
    sourceUrl: String(r.source_url || ''),
    currentTopicOrChapter: String(r.current_topic_or_chapter || ''),
    currentPage: Number(r.current_page || 0),
    totalPages: r.total_pages !== null ? Number(r.total_pages) : null,
    status: String(r.status || 'Yet to Start'),
    showInPersonalLearning: Boolean(r.show_in_personal_learning),
    roadmap: parseJsonSafe(String(r.roadmap_json), []),
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: null,
  })) as unknown as Parameters<typeof computeAnalyticsDashboard>[0]['learningItems'];

  const projects = (
    db.prepare('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    category: String(r.category || 'General'),
    categoryId: r.category_id ? String(r.category_id) : null,
    objective: String(r.objective || ''),
    requirements: String(r.requirements || ''),
    currentStage: String(r.current_stage || 'Planning'),
    status: String(r.status || 'Yet to Start'),
    priority: String(r.priority || 'medium'),
    startDate: r.start_date ? String(r.start_date) : null,
    targetDate: r.target_date ? String(r.target_date) : null,
    milestones: parseJsonSafe(String(r.milestones_json), []),
    toolRequirements: parseJsonSafe(String(r.tool_requirements_json), []),
    importantLinks: parseJsonSafe(String(r.important_links_json), []),
    logs: parseJsonSafe(String(r.logs_json), []),
    ideasProblems: parseJsonSafe(String(r.ideas_problems_json), []),
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: null,
  })) as unknown as Parameters<typeof computeAnalyticsDashboard>[0]['projects'];

  const transactions = (
    db.prepare('SELECT * FROM financial_transactions WHERE deleted_at IS NULL').all() as Array<Record<string, unknown>>
  ).map(mapTransactionRow);

  const habitRows = db
    .prepare('SELECT * FROM habits WHERE deleted_at IS NULL ORDER BY created_at ASC')
    .all() as Array<Record<string, unknown>>;
  const compRows = db.prepare('SELECT habit_id, date FROM habit_completions').all() as Array<{
    habit_id: string;
    date: string;
  }>;
  const compMap = new Map<string, string[]>();
  for (const c of compRows) {
    if (!compMap.has(c.habit_id)) compMap.set(c.habit_id, []);
    compMap.get(c.habit_id)!.push(c.date);
  }
  const habits = habitRows.map((h) => ({
    id: String(h.id),
    name: String(h.name),
    archived: Boolean(h.archived),
    createdAt: String(h.created_at),
    completions: compMap.get(String(h.id)) || [],
    recurrenceDays: h.recurrence_days_json ? parseJsonSafe<number[] | null>(String(h.recurrence_days_json), null) : null,
    startDate: h.start_date ? String(h.start_date) : null,
    endDate: h.end_date ? String(h.end_date) : null,
    paused: Boolean(h.paused),
  }));

  const tasks = (
    db.prepare('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    description: String(r.description || ''),
    priority: String(r.priority || 'medium') as 'low' | 'medium' | 'high',
    dueDate: r.due_date ? String(r.due_date) : null,
    completed: Boolean(r.completed),
    completedAt: r.completed_at ? String(r.completed_at) : null,
    linkedModule: r.linked_module ? String(r.linked_module) : null,
    linkedEntityId: r.linked_entity_id ? String(r.linked_entity_id) : null,
    createdAt: String(r.created_at),
    deletedAt: null,
  }));

  const futurePlans = (
    db.prepare('SELECT * FROM future_plans WHERE deleted_at IS NULL ORDER BY created_at ASC').all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: String(r.id),
    horizonKey: String(r.horizon_key),
    title: String(r.title),
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    description: String(r.description || ''),
    objectives: parseJsonSafe(String(r.objectives_json), []),
    createdAt: String(r.created_at),
    deletedAt: null,
  })) as unknown as Parameters<typeof computeAnalyticsDashboard>[0]['futurePlans'];

  const revisions = (
    db.prepare('SELECT * FROM revision_plans WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >
  ).map((r) => {
    const subjectId = r.subject_id ? String(r.subject_id) : null;
    const topicId = r.topic_id ? String(r.topic_id) : null;
    return {
      id: String(r.id),
      scope: String(r.scope),
      sectionId: r.section_id ? String(r.section_id) : null,
      subjectId,
      subjectName: (subjectId && canonicalMaps.subjectNames.get(subjectId)) || String(r.subject_name || ''),
      topicId,
      topicName: (topicId && canonicalMaps.unitTitles.get(topicId)) || String(r.topic_name || ''),
      firstStudiedDate: String(r.first_studied_date),
      offsets: parseJsonSafe<number[]>(String(r.offsets_json), [15, 30, 37, 44, 51, 58]),
      eligibleDays: parseJsonSafe<number[]>(String(r.eligible_days_json), [5, 6, 0]),
      occurrences: parseJsonSafe<Array<Record<string, unknown>>>(String(r.occurrences_json), []),
      createdAt: String(r.created_at),
      deletedAt: null,
    };
  }) as unknown as Parameters<typeof computeAnalyticsDashboard>[0]['revisions'];

  const reviews = (
    db.prepare('SELECT * FROM period_reviews ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    periodType: String(r.period_type) as 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly',
    periodKey: String(r.period_key),
    periodLabel: String(r.period_label),
    whatWentWell: String(r.what_went_well || ''),
    obstacles: String(r.obstacles || ''),
    nextImprovements: String(r.next_improvements || ''),
    metricsSnapshot: r.metrics_snapshot_json ? parseJsonSafe(String(r.metrics_snapshot_json), null) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  const targets = (
    db.prepare('SELECT * FROM analytics_targets WHERE deleted_at IS NULL ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >
  ).map(mapAnalyticsTargetRow);

  const snapshots = (
    db.prepare('SELECT * FROM progress_history_snapshots ORDER BY recorded_at ASC').all() as Array<Record<string, unknown>>
  ).map(mapSnapshotRow);

  return computeAnalyticsDashboard(
    {
      sessions: sessions as unknown as Parameters<typeof computeAnalyticsDashboard>[0]['sessions'],
      activeSession,
      activities,
      activityCategories,
      subjects,
      learningItems,
      projects,
      transactions,
      habits,
      tasks,
      futurePlans,
      revisions,
      reviews,
      targets,
      snapshots,
      currency,
    },
    filters
  );
}
