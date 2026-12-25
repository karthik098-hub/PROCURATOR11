import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Bookmark,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Filter,
  Kanban,
  List as ListIcon,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { addDaysLocal, formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import {
  TASK_PRIORITY_LIST,
  TASK_PRIORITY_META,
  TASK_STATUS_LIST,
  TASK_STATUS_META,
  computeTaskCountdown,
  formatHumanDateShort,
  formatHumanDateWithWeekday,
  isTaskDateOverdue,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../../../shared/dateTimeEngine';
import { stripMarkdownPreview } from '../../../shared/markdownLight';
import { daysInMonth, formatLocalDateParts, parseLocalDateParts, weekdayOfLocalDate } from '../../../shared/reminderEngine';
import type {
  AcademicSubject,
  CalendarEvent,
  ProjectRecord,
  SavedPlanningFilter,
  TaskItem,
  TaskPriority,
  TaskSeriesSummary,
  TaskStatus,
} from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { CategoryManagerModal } from '../CategoryManagerModal';
import { MarkdownDescriptionView } from './MarkdownDescriptionEditor';
import { SmartDateTimePicker } from './SmartDateTimePicker';
import { TaskEditorModal } from './TaskEditorModal';

type TaskViewMode = 'list' | 'kanban' | 'calendar' | 'timeline' | 'deadlines' | 'completed';
type TaskSortField = 'dueDate' | 'priority' | 'status' | 'createdAt' | 'title';

const VIEW_MODES: Array<{ id: TaskViewMode; label: string }> = [
  { id: 'list', label: 'List' },
  { id: 'kanban', label: 'Kanban' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'deadlines', label: 'Upcoming Deadlines' },
  { id: 'completed', label: 'Completed History' },
];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const FullTaskManagerView: React.FC = () => {
  const { categories, refreshCategories, preferences, dataRevision, bumpDataRevision, confirmDeletion, toast } =
    useProcurator();

  const today = todayLocalDate();
  const todayParts = parseLocalDateParts(today);

  const [viewMode, setViewMode] = useState<TaskViewMode>('list');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskSeries, setTaskSeries] = useState<TaskSeriesSummary[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [subjects, setSubjects] = useState<AcademicSubject[]>([]);
  const [savedFilters, setSavedFilters] = useState<SavedPlanningFilter[]>([]);
  const [loading, setLoading] = useState(true);

  // Quick Add
  const [quickTitle, setQuickTitle] = useState('');

  // Search, Filters & Sort
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterProjectId, setFilterProjectId] = useState<string>('all');
  const [filterSubjectId, setFilterSubjectId] = useState<string>('all');
  const [filterRecurrence, setFilterRecurrence] = useState<'all' | 'recurring' | 'one_time'>('all');
  const [filterReminders, setFilterReminders] = useState<'all' | 'yes' | 'no'>('all');
  const [filterFromDate, setFilterFromDate] = useState<string | null>(null);
  const [filterToDate, setFilterToDate] = useState<string | null>(null);
  const [sortField, setSortField] = useState<TaskSortField>('dueDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Save filter inline UI
  const [saveFilterOpen, setSaveFilterOpen] = useState(false);
  const [newFilterName, setNewFilterName] = useState('');

  // Multi-select Bulk Editing
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<TaskStatus>('completed');
  const [bulkPriority, setBulkPriority] = useState<TaskPriority>('medium');
  const [bulkCategory, setBulkCategory] = useState<string>('');
  const [bulkDate, setBulkDate] = useState<string | null>(null);

  // Calendar view state
  const [calYear, setCalYear] = useState(todayParts.year);
  const [calMonth, setCalMonth] = useState(todayParts.month);

  // Dragging in Kanban
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  // Modals & Expansion
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [editorInitialDueDate, setEditorInitialDueDate] = useState<string | null>(null);
  const [editorInitialStatus, setEditorInitialStatus] = useState<TaskStatus | undefined>(undefined);
  const [catManagerOpen, setCatManagerOpen] = useState(false);

  const taskCategories = useMemo(() => {
    const list = categories.filter((c) => c.scope === 'task' && !c.archived).map((c) => c.name);
    return list.length > 0 ? list : ['Study', 'Assignment', 'Project', 'Exam Prep', 'Personal', 'Admin', 'Health', 'General'];
  }, [categories]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tks, tsRes, evs, projs, subs, flts] = await Promise.all([
        api.get<TaskItem[]>('/api/tasks').catch(() => [] as TaskItem[]),
        api.get<{ series: TaskSeriesSummary[] }>('/api/tasks/series?view=all').catch(() => ({ series: [] as TaskSeriesSummary[] })),
        api.get<CalendarEvent[]>('/api/events').catch(() => [] as CalendarEvent[]),
        api.get<ProjectRecord[]>('/api/projects').catch(() => [] as ProjectRecord[]),
        api.get<AcademicSubject[]>('/api/academics/subjects').catch(() => [] as AcademicSubject[]),
        api.get<SavedPlanningFilter[]>('/api/planning/filters?scope=tasks').catch(() => [] as SavedPlanningFilter[]),
      ]);
      setTasks(tks || []);
      setTaskSeries(tsRes.series || []);
      setEvents(evs || []);
      setProjects(projs || []);
      setSubjects(subs || []);
      setSavedFilters(flts || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, dataRevision]);

  const eventDates = useMemo(() => new Set(events.map((e) => e.date).filter(Boolean)), [events]);
  const taskDates = useMemo(
    () => new Set(tasks.map((t) => t.dueDate).filter((d): d is string => Boolean(d))),
    [tasks]
  );

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tasks.filter((t) => {
      const st = normalizeTaskStatus(t.status, t.completed);
      const pri = normalizeTaskPriority(t.priority);

      if (viewMode === 'completed') {
        if (st !== 'completed') return false;
      } else if (viewMode === 'deadlines') {
        if (st === 'completed' || st === 'cancelled' || !t.dueDate) return false;
      } else if (filterStatus !== 'all') {
        if (filterStatus === 'overdue') {
          if (!isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, st === 'completed' || st === 'cancelled')) {
            return false;
          }
        } else if (st !== filterStatus) {
          return false;
        }
      }

      if (q) {
        const hay = `${t.title} ${t.description || ''} ${t.category || ''} ${t.subcategory || ''} ${t.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterPriority !== 'all' && pri !== filterPriority) return false;
      if (filterCategory !== 'all' && (t.category || '') !== filterCategory) return false;
      if (filterProjectId !== 'all' && (t.relatedProjectId || '') !== filterProjectId) return false;
      if (filterSubjectId !== 'all' && (t.relatedSubjectId || '') !== filterSubjectId) return false;
      if (filterRecurrence === 'recurring' && (!t.recurrence || t.recurrence === 'once')) return false;
      if (filterRecurrence === 'one_time' && t.recurrence && t.recurrence !== 'once') return false;
      if (filterReminders === 'yes' && (t.reminderCount || 0) === 0) return false;
      if (filterReminders === 'no' && (t.reminderCount || 0) > 0) return false;
      if (filterFromDate && (!t.dueDate || t.dueDate < filterFromDate)) return false;
      if (filterToDate && (!t.dueDate || t.dueDate > filterToDate)) return false;
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      if (sortField === 'priority') {
        const wa = TASK_PRIORITY_META[normalizeTaskPriority(a.priority)].weight;
        const wb = TASK_PRIORITY_META[normalizeTaskPriority(b.priority)].weight;
        return (wb - wa) * dir;
      }
      if (sortField === 'title') return a.title.localeCompare(b.title) * dir;
      if (sortField === 'status') {
        return normalizeTaskStatus(a.status, a.completed).localeCompare(normalizeTaskStatus(b.status, b.completed)) * dir;
      }
      if (sortField === 'createdAt') return (a.createdAt || '').localeCompare(b.createdAt || '') * dir;
      // Default: dueDate (items without dueDate go to bottom)
      const da = a.dueDate || '9999-12-31';
      const db = b.dueDate || '9999-12-31';
      if (da !== db) return da.localeCompare(db) * dir;
      return (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59') * dir;
    });
  }, [
    tasks,
    viewMode,
    search,
    filterPriority,
    filterStatus,
    filterCategory,
    filterProjectId,
    filterSubjectId,
    filterRecurrence,
    filterReminders,
    filterFromDate,
    filterToDate,
    sortField,
    sortDir,
  ]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = quickTitle.trim();
    if (!t) return;
    await api.post('/api/tasks', {
      title: t,
      priority: filterPriority !== 'all' ? filterPriority : 'medium',
      category: filterCategory !== 'all' ? filterCategory : taskCategories[0] || 'Study',
      status: 'not_started',
    });
    setQuickTitle('');
    bumpDataRevision();
    toast('Task created', 'success');
    await loadAll();
  };

  const handleStatusChange = async (task: TaskItem, nextStatus: TaskStatus) => {
    await api.patch(`/api/tasks/${task.id}/status`, { status: nextStatus });
    bumpDataRevision();
    await loadAll();
  };

  const handleDeleteTask = async (task: TaskItem) => {
    const decision = await confirmDeletion({
      title: 'Move Task to Recycle Bin?',
      items: [{ name: task.title, kind: 'Task' }],
      reversibleNote: 'You can restore this task from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    await api.del(`/api/tasks/${task.id}`);
    bumpDataRevision();
    toast('Task moved to Recycle Bin', 'info');
    await loadAll();
  };

  const handleApplyBulk = async (action: 'status' | 'priority' | 'category' | 'reschedule' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (action === 'delete') {
      const decision = await confirmDeletion({
        title: `Move ${ids.length} tasks to Recycle Bin?`,
        items: ids.map((id) => ({ name: tasks.find((t) => t.id === id)?.title || id, kind: 'Task' })),
        reversibleNote: 'Restorable from Central Recycle Bin.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (decision === 'cancel') return;
      await api.post('/api/tasks/bulk', { ids, action: 'delete' });
    } else if (action === 'status') {
      await api.post('/api/tasks/bulk', { ids, action: 'status', status: bulkStatus });
    } else if (action === 'priority') {
      await api.post('/api/tasks/bulk', { ids, action: 'priority', priority: bulkPriority });
    } else if (action === 'category' && bulkCategory) {
      await api.post('/api/tasks/bulk', { ids, action: 'category', category: bulkCategory });
    } else if (action === 'reschedule') {
      await api.post('/api/tasks/bulk', { ids, action: 'reschedule', dueDate: bulkDate });
    }
    setSelectedIds(new Set());
    bumpDataRevision();
    toast(`Updated ${ids.length} tasks`, 'success');
    await loadAll();
  };

  const handleSaveCurrentFilter = async () => {
    const name = newFilterName.trim();
    if (!name) return;
    const created = await api.post<SavedPlanningFilter>('/api/planning/filters', {
      scope: 'tasks',
      name,
      filter: {
        search,
        filterPriority,
        filterStatus,
        filterCategory,
        filterProjectId,
        filterSubjectId,
        filterRecurrence,
        filterReminders,
        filterFromDate,
        filterToDate,
        sortField,
        sortDir,
      },
    });
    setSavedFilters((prev) => [...prev, created]);
    setNewFilterName('');
    setSaveFilterOpen(false);
    toast(`Saved filter "${name}"`, 'success');
  };

  const applySavedFilter = (flt: SavedPlanningFilter) => {
    const c = flt.filter || {};
    setSearch(typeof c.search === 'string' ? c.search : '');
    setFilterPriority(typeof c.filterPriority === 'string' ? c.filterPriority : 'all');
    setFilterStatus(typeof c.filterStatus === 'string' ? c.filterStatus : 'all');
    setFilterCategory(typeof c.filterCategory === 'string' ? c.filterCategory : 'all');
    setFilterProjectId(typeof c.filterProjectId === 'string' ? c.filterProjectId : 'all');
    setFilterSubjectId(typeof c.filterSubjectId === 'string' ? c.filterSubjectId : 'all');
    setFilterRecurrence((c.filterRecurrence as 'all' | 'recurring' | 'one_time') || 'all');
    setFilterReminders((c.filterReminders as 'all' | 'yes' | 'no') || 'all');
    setFilterFromDate(typeof c.filterFromDate === 'string' ? c.filterFromDate : null);
    setFilterToDate(typeof c.filterToDate === 'string' ? c.filterToDate : null);
    if (typeof c.sortField === 'string') setSortField(c.sortField as TaskSortField);
    if (c.sortDir === 'asc' || c.sortDir === 'desc') setSortDir(c.sortDir);
  };

  const clearFilters = () => {
    setSearch('');
    setFilterPriority('all');
    setFilterStatus('all');
    setFilterCategory('all');
    setFilterProjectId('all');
    setFilterSubjectId('all');
    setFilterRecurrence('all');
    setFilterReminders('all');
    setFilterFromDate(null);
    setFilterToDate(null);
  };

  const hasActiveFilter =
    Boolean(search.trim()) ||
    filterPriority !== 'all' ||
    filterStatus !== 'all' ||
    filterCategory !== 'all' ||
    filterProjectId !== 'all' ||
    filterSubjectId !== 'all' ||
    filterRecurrence !== 'all' ||
    filterReminders !== 'all' ||
    Boolean(filterFromDate) ||
    Boolean(filterToDate);

  // Calendar grid for Task Calendar view
  const calendarCells = useMemo(() => {
    const firstIso = formatLocalDateParts(calYear, calMonth, 1);
    const startDow = weekdayOfLocalDate(firstIso);
    const dim = daysInMonth(calYear, calMonth);
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < startDow; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= dim; d++) cells.push({ iso: formatLocalDateParts(calYear, calMonth, d), day: d });
    while (cells.length % 7 !== 0) cells.push({ iso: null, day: null });
    return cells;
  }, [calYear, calMonth]);

  // Deadline buckets
  const deadlineBuckets = useMemo(() => {
    const tomorrow = addDaysLocal(today, 1);
    const in7 = addDaysLocal(today, 7);
    const buckets: Record<string, TaskItem[]> = {
      Overdue: [],
      Today: [],
      Tomorrow: [],
      'Next 7 Days': [],
      Later: [],
    };
    for (const t of filteredTasks) {
      if (!t.dueDate) continue;
      if (isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, false)) buckets.Overdue.push(t);
      else if (t.dueDate === today) buckets.Today.push(t);
      else if (t.dueDate === tomorrow) buckets.Tomorrow.push(t);
      else if (t.dueDate <= in7) buckets['Next 7 Days'].push(t);
      else buckets.Later.push(t);
    }
    return buckets;
  }, [filteredTasks, today]);

  const renderTaskCard = (task: TaskItem) => {
    const pri = TASK_PRIORITY_META[normalizeTaskPriority(task.priority)];
    const st = normalizeTaskStatus(task.status, task.completed);
    const countdown = computeTaskCountdown(task);
    const expanded = expandedTaskId === task.id;
    const subTotal = task.subtaskCount ?? task.subtasks?.length ?? 0;
    const subDone = task.subtaskCompletedCount ?? (task.subtasks?.filter((s) => s.completed).length || 0);
    const isRecurring = Boolean(task.recurrence && task.recurrence !== 'once');

    return (
      <div
        key={task.id}
        className="rounded-lg border p-3 transition-colors"
        style={{
          borderColor: selectedIds.has(task.id) ? 'var(--pr-accent)' : 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-bg)',
        }}
      >
        <div className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={selectedIds.has(task.id)}
            onChange={() =>
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (next.has(task.id)) next.delete(task.id);
                else next.add(task.id);
                return next;
              })
            }
            className="mt-1 shrink-0"
            title="Select for bulk edit"
          />

          <button
            type="button"
            onClick={() => void handleStatusChange(task, st === 'completed' ? 'not_started' : 'completed')}
            className="w-4 h-4 mt-0.5 rounded border flex items-center justify-center shrink-0"
            style={{
              borderColor: st === 'completed' ? 'var(--pr-success)' : 'var(--pr-border)',
              backgroundColor: st === 'completed' ? 'var(--pr-success)' : 'transparent',
              color: '#FFFFFF',
            }}
            title={st === 'completed' ? 'Reopen task' : 'Complete task'}
          >
            {st === 'completed' && <Check size={11} />}
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                className="text-left text-sm font-medium hover:underline truncate"
                style={{
                  color: st === 'completed' ? 'var(--pr-text-muted)' : 'var(--pr-heading)',
                  textDecoration: st === 'completed' ? 'line-through' : 'none',
                }}
                onClick={() => setExpandedTaskId(expanded ? null : task.id)}
              >
                {task.title}
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <select
                  aria-label="Status"
                  value={st}
                  onChange={(e) => void handleStatusChange(task, e.target.value as TaskStatus)}
                  className="pr-input text-[11px] py-0.5 px-1.5"
                >
                  {TASK_STATUS_LIST.map((sId) => (
                    <option key={sId} value={sId}>
                      {TASK_STATUS_META[sId].label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                  title="Edit details"
                  onClick={() => {
                    setEditingTask(task);
                    setEditorOpen(true);
                  }}
                >
                  <Pencil size={13} style={{ color: 'var(--pr-accent)' }} />
                </button>
                <button
                  type="button"
                  className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                  title="Duplicate task"
                  onClick={async () => {
                    await api.post(`/api/tasks/${task.id}/duplicate`);
                    bumpDataRevision();
                    toast('Task duplicated', 'success');
                    await loadAll();
                  }}
                >
                  <Copy size={13} style={{ color: 'var(--pr-text-secondary)' }} />
                </button>
                <button
                  type="button"
                  className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                  title="Delete task"
                  onClick={() => void handleDeleteTask(task)}
                >
                  <Trash2 size={13} style={{ color: 'var(--pr-error)' }} />
                </button>
              </div>
            </div>

            {!expanded && task.description && (
              <p className="text-xs mt-1 truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                {stripMarkdownPreview(task.description, 150)}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px]">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium"
                style={{ backgroundColor: pri.bgSubtle, color: pri.color }}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: pri.color }} />
                {pri.label}
              </span>

              {task.category && (
                <span
                  className="px-2 py-0.5 rounded border"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  {task.category}
                  {task.subcategory ? ` / ${task.subcategory}` : ''}
                </span>
              )}

              {task.startDate && (
                <span style={{ color: 'var(--pr-text-muted)' }}>Start: {formatHumanDateShort(task.startDate)}</span>
              )}

              {task.dueDate && (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  <CalendarIcon size={11} />
                  {formatHumanDateShort(task.dueDate)}
                  {task.dueTime && !task.allDay ? ` · ${formatTimeDisplay(task.dueTime, preferences.timeFormat)}` : ''}
                </span>
              )}

              {countdown && (
                <span
                  className="font-medium"
                  style={{
                    color:
                      countdown.tone === 'overdue'
                        ? 'var(--pr-error)'
                        : countdown.tone === 'warning'
                        ? 'var(--pr-warning)'
                        : countdown.tone === 'today'
                        ? 'var(--pr-accent)'
                        : 'var(--pr-text-secondary)',
                  }}
                >
                  · {countdown.label}
                </span>
              )}

              {task.targetDurationMin ? (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--pr-text-muted)' }}>
                  <Clock size={11} /> {task.targetDurationMin}m
                </span>
              ) : null}

              {subTotal > 0 && (
                <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  Subtasks: {subDone}/{subTotal}
                  <span className="w-14 h-1.5 rounded-full overflow-hidden inline-block" style={{ backgroundColor: 'var(--pr-border)' }}>
                    <span
                      className="block h-full"
                      style={{
                        width: `${Math.round((subDone / subTotal) * 100)}%`,
                        backgroundColor: 'var(--pr-success)',
                      }}
                    />
                  </span>
                </span>
              )}

              {isRecurring && (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--pr-accent)' }}>
                  <Repeat size={11} /> {task.recurrence}
                </span>
              )}

              {(task.reminderCount || 0) > 0 && (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--pr-accent)' }}>
                  <Bell size={11} /> {task.reminderCount}
                </span>
              )}

              {task.relatedProjectId && projectMap.get(task.relatedProjectId) && (
                <span style={{ color: 'var(--pr-text-muted)' }}>Project: {projectMap.get(task.relatedProjectId)}</span>
              )}
              {task.relatedSubjectId && subjectMap.get(task.relatedSubjectId) && (
                <span style={{ color: 'var(--pr-text-muted)' }}>Subject: {subjectMap.get(task.relatedSubjectId)}</span>
              )}
            </div>

            {expanded && (
              <div className="mt-3 pt-3 border-t space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
                <MarkdownDescriptionView
                  markdown={task.description || ''}
                  emptyText="No description added."
                  onToggleChecklist={async (updated) => {
                    await api.put(`/api/tasks/${task.id}`, { description: updated });
                    bumpDataRevision();
                    await loadAll();
                  }}
                />
                {task.subtasks && task.subtasks.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                      Subtasks
                    </div>
                    {task.subtasks.map((sub) => (
                      <label key={sub.id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sub.completed}
                          onChange={async () => {
                            await api.put(`/api/tasks/${task.id}/subtasks/${sub.id}`, { completed: !sub.completed });
                            bumpDataRevision();
                            await loadAll();
                          }}
                        />
                        <span className={sub.completed ? 'line-through opacity-60' : ''}>{sub.title}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Top Action & View Mode Bar */}
      <div
        className="rounded-xl border p-3 space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {VIEW_MODES.map((vm) => (
              <button
                key={vm.id}
                type="button"
                onClick={() => setViewMode(vm.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors"
                style={{
                  backgroundColor: viewMode === vm.id ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                  color: viewMode === vm.id ? '#FFFFFF' : 'var(--pr-text-secondary)',
                }}
              >
                {vm.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="pr-btn text-xs py-1.5 px-2.5 flex items-center gap-1"
              onClick={() => setCatManagerOpen(true)}
            >
              <Settings size={13} /> Task Categories
            </button>
            <button
              type="button"
              className="pr-btn-accent text-xs py-1.5 px-3 flex items-center gap-1"
              onClick={() => {
                setEditingTask(null);
                setEditorInitialDueDate(null);
                setEditorInitialStatus(undefined);
                setEditorOpen(true);
              }}
            >
              <Plus size={14} /> Detailed Task
            </button>
          </div>
        </div>

        {/* Quick Add + Search + Sort + Filter Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleQuickAdd} className="flex items-center gap-1.5 flex-1 min-w-[240px]">
            <input
              className="pr-input text-xs py-1.5 flex-1"
              placeholder="Quick add task & press Enter..."
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
            />
            <button type="submit" className="pr-btn text-xs py-1.5 px-3">
              Quick Add
            </button>
          </form>

          <div className="relative flex-1 min-w-[200px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-60" />
            <input
              className="pr-input text-xs py-1.5 pl-8 w-full"
              placeholder="Search titles, descriptions, notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            aria-label="Sort tasks"
            className="pr-input text-xs py-1.5"
            value={sortField}
            onChange={(e) => setSortField(e.target.value as TaskSortField)}
          >
            <option value="dueDate">Sort: Due Date</option>
            <option value="priority">Sort: Priority</option>
            <option value="status">Sort: Status</option>
            <option value="createdAt">Sort: Created Date</option>
            <option value="title">Sort: Title</option>
          </select>

          <button
            type="button"
            className="pr-btn text-xs py-1.5 px-2.5"
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            title="Toggle sort direction"
          >
            {sortDir === 'asc' ? '↑ Asc' : '↓ Desc'}
          </button>

          <button
            type="button"
            className="pr-btn text-xs py-1.5 px-2.5 flex items-center gap-1"
            style={{ borderColor: hasActiveFilter ? 'var(--pr-accent)' : undefined }}
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter size={13} /> Filters {hasActiveFilter ? '•' : ''}
          </button>
        </div>

        {/* Saved Filters Row */}
        {(savedFilters.length > 0 || saveFilterOpen) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--pr-text-muted)' }}>
              <Bookmark size={11} /> Saved Views:
            </span>
            {savedFilters.map((f) => (
              <span
                key={f.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px]"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <button type="button" className="hover:underline" onClick={() => applySavedFilter(f)}>
                  {f.name}
                </button>
                <button
                  type="button"
                  className="opacity-60 hover:opacity-100"
                  onClick={async () => {
                    await api.del(`/api/planning/filters/${f.id}`);
                    setSavedFilters((prev) => prev.filter((x) => x.id !== f.id));
                  }}
                >
                  ×
                </button>
              </span>
            ))}
            {saveFilterOpen && (
              <div className="inline-flex items-center gap-1">
                <input
                  className="pr-input text-[11px] py-0.5 px-2 w-40"
                  placeholder="Filter view name..."
                  value={newFilterName}
                  onChange={(e) => setNewFilterName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveCurrentFilter();
                  }}
                />
                <button type="button" className="pr-btn-accent text-[11px] py-0.5 px-2" onClick={() => void handleSaveCurrentFilter()}>
                  Save
                </button>
              </div>
            )}
          </div>
        )}

        {/* Expanded Filter Panel */}
        {showFilters && (
          <div
            className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-3 border-t"
            style={{ borderColor: 'var(--pr-border)' }}
          >
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Priority</label>
              <select className="pr-input w-full text-xs py-1" value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)}>
                <option value="all">All Priorities</option>
                {TASK_PRIORITY_LIST.map((p) => (
                  <option key={p} value={p}>{TASK_PRIORITY_META[p].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Status</label>
              <select className="pr-input w-full text-xs py-1" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="all">All Statuses</option>
                <option value="overdue">Overdue Only</option>
                {TASK_STATUS_LIST.map((s) => (
                  <option key={s} value={s}>{TASK_STATUS_META[s].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Category</label>
              <select className="pr-input w-full text-xs py-1" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                <option value="all">All Categories</option>
                {taskCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Project</label>
              <select className="pr-input w-full text-xs py-1" value={filterProjectId} onChange={(e) => setFilterProjectId(e.target.value)}>
                <option value="all">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Subject</label>
              <select className="pr-input w-full text-xs py-1" value={filterSubjectId} onChange={(e) => setFilterSubjectId(e.target.value)}>
                <option value="all">All Subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] block mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>Recurrence</label>
              <select
                className="pr-input w-full text-xs py-1"
                value={filterRecurrence}
                onChange={(e) => setFilterRecurrence(e.target.value as 'all' | 'recurring' | 'one_time')}
              >
                <option value="all">All</option>
                <option value="recurring">Recurring only</option>
                <option value="one_time">One-time only</option>
              </select>
            </div>
            <SmartDateTimePicker
              label="Due From"
              date={filterFromDate}
              showTime={false}
              compact
              placeholder="Any start"
              onChange={(n) => setFilterFromDate(n.date)}
            />
            <SmartDateTimePicker
              label="Due To"
              date={filterToDate}
              showTime={false}
              compact
              placeholder="Any end"
              onChange={(n) => setFilterToDate(n.date)}
            />
            <div className="col-span-2 md:col-span-4 flex items-center justify-between pt-1">
              <div className="flex items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Reminders:</span>
                  <select
                    className="pr-input text-xs py-0.5"
                    value={filterReminders}
                    onChange={(e) => setFilterReminders(e.target.value as 'all' | 'yes' | 'no')}
                  >
                    <option value="all">Any</option>
                    <option value="yes">With reminders</option>
                    <option value="no">Without reminders</option>
                  </select>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={() => setSaveFilterOpen((v) => !v)}>
                  Save Current Filter
                </button>
                {hasActiveFilter && (
                  <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={clearFilters}>
                    Clear Filters
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bulk Editing Bar */}
      {selectedIds.size > 0 && (
        <div
          className="rounded-xl border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ borderColor: 'var(--pr-accent)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex items-center gap-2">
            <strong style={{ color: 'var(--pr-heading)' }}>{selectedIds.size} selected</strong>
            <button type="button" className="underline" onClick={() => setSelectedIds(new Set(filteredTasks.map((t) => t.id)))}>
              Select all ({filteredTasks.length})
            </button>
            <button type="button" className="underline" onClick={() => setSelectedIds(new Set())}>
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select className="pr-input text-xs py-1" value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value as TaskStatus)}>
              {TASK_STATUS_LIST.map((s) => (
                <option key={s} value={s}>{TASK_STATUS_META[s].label}</option>
              ))}
            </select>
            <button type="button" className="pr-btn text-xs py-1 px-2" onClick={() => void handleApplyBulk('status')}>
              Set Status
            </button>
            <select className="pr-input text-xs py-1" value={bulkPriority} onChange={(e) => setBulkPriority(e.target.value as TaskPriority)}>
              {TASK_PRIORITY_LIST.map((p) => (
                <option key={p} value={p}>{TASK_PRIORITY_META[p].label}</option>
              ))}
            </select>
            <button type="button" className="pr-btn text-xs py-1 px-2" onClick={() => void handleApplyBulk('priority')}>
              Set Priority
            </button>
            <select className="pr-input text-xs py-1" value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)}>
              <option value="">Category...</option>
              {taskCategories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <button type="button" className="pr-btn text-xs py-1 px-2" disabled={!bulkCategory} onClick={() => void handleApplyBulk('category')}>
              Move
            </button>
            <div className="w-40">
              <SmartDateTimePicker
                date={bulkDate}
                showTime={false}
                compact
                placeholder="Reschedule..."
                onChange={(n) => setBulkDate(n.date)}
              />
            </div>
            <button type="button" className="pr-btn text-xs py-1 px-2" onClick={() => void handleApplyBulk('reschedule')}>
              Reschedule
            </button>
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2"
              style={{ color: 'var(--pr-error)' }}
              onClick={() => void handleApplyBulk('delete')}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* VIEW 1: LIST & VIEW 6: COMPLETED HISTORY */}
      {(viewMode === 'list' || viewMode === 'completed') && (
        <div className="space-y-2">
          {loading ? (
            <p className="text-xs py-8 text-center" style={{ color: 'var(--pr-text-muted)' }}>
              Loading tasks...
            </p>
          ) : filteredTasks.length === 0 ? (
            <div
              className="rounded-xl border p-8 text-center space-y-2"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
            >
              <p className="text-sm font-medium" style={{ color: 'var(--pr-heading)' }}>
                {hasActiveFilter ? 'No tasks match your current filters.' : viewMode === 'completed' ? 'No completed tasks yet.' : 'No tasks yet.'}
              </p>
              {hasActiveFilter && (
                <button type="button" className="pr-btn text-xs py-1 px-3" onClick={clearFilters}>
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            filteredTasks.map((t) => renderTaskCard(t))
          )}
        </div>
      )}

      {/* VIEW 2: KANBAN */}
      {viewMode === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3 items-start">
          {TASK_STATUS_LIST.map((sId) => {
            const colTasks = filteredTasks.filter((t) => normalizeTaskStatus(t.status, t.completed) === sId);
            return (
              <div
                key={sId}
                onDragOver={(e) => e.preventDefault()}
                onDrop={async () => {
                  if (!dragTaskId) return;
                  const tk = tasks.find((x) => x.id === dragTaskId);
                  setDragTaskId(null);
                  if (tk && normalizeTaskStatus(tk.status, tk.completed) !== sId) {
                    await handleStatusChange(tk, sId);
                  }
                }}
                className="rounded-xl border p-2.5 space-y-2 min-h-[260px]"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <div className="flex items-center justify-between px-1 pb-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                  <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    {TASK_STATUS_META[sId].label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                      {colTasks.length}
                    </span>
                    <button
                      type="button"
                      className="p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
                      title={`Add task in ${TASK_STATUS_META[sId].label}`}
                      onClick={() => {
                        setEditingTask(null);
                        setEditorInitialStatus(sId);
                        setEditorOpen(true);
                      }}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {colTasks.map((tk) => {
                    const pri = TASK_PRIORITY_META[normalizeTaskPriority(tk.priority)];
                    const cd = computeTaskCountdown(tk);
                    return (
                      <div
                        key={tk.id}
                        draggable
                        onDragStart={() => setDragTaskId(tk.id)}
                        onClick={() => {
                          setEditingTask(tk);
                          setEditorOpen(true);
                        }}
                        className="rounded-lg border p-2.5 cursor-pointer space-y-1.5 hover:border-[var(--pr-accent)] transition-colors"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                      >
                        <div className="text-xs font-medium" style={{ color: 'var(--pr-heading)' }}>
                          {tk.title}
                        </div>
                        {tk.description && (
                          <p className="text-[11px] line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                            {stripMarkdownPreview(tk.description, 80)}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded font-medium" style={{ backgroundColor: pri.bgSubtle, color: pri.color }}>
                            {pri.label}
                          </span>
                          {cd && (
                            <span style={{ color: cd.tone === 'overdue' ? 'var(--pr-error)' : 'var(--pr-text-muted)' }}>
                              {cd.label}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW 3: CALENDAR */}
      {viewMode === 'calendar' && (
        <div className="rounded-xl border p-3 space-y-3" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="pr-btn p-1.5"
                onClick={() => {
                  if (calMonth === 1) {
                    setCalMonth(12);
                    setCalYear((y) => y - 1);
                  } else setCalMonth((m) => m - 1);
                }}
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {MONTH_NAMES[calMonth - 1]} {calYear}
              </span>
              <button
                type="button"
                className="pr-btn p-1.5"
                onClick={() => {
                  if (calMonth === 12) {
                    setCalMonth(1);
                    setCalYear((y) => y + 1);
                  } else setCalMonth((m) => m + 1);
                }}
              >
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="pr-btn text-xs py-1 px-2"
                onClick={() => {
                  setCalYear(todayParts.year);
                  setCalMonth(todayParts.month);
                }}
              >
                Today
              </button>
            </div>
            <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Double-click any date to add a task
            </span>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((c, idx) => {
              if (!c.iso || !c.day) {
                return <div key={idx} className="min-h-[92px] rounded-lg opacity-30" style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }} />;
              }
              const dayTasks = filteredTasks.filter((t) => t.dueDate === c.iso);
              const isToday = c.iso === today;
              return (
                <div
                  key={c.iso}
                  onDoubleClick={() => {
                    setEditingTask(null);
                    setEditorInitialDueDate(c.iso);
                    setEditorOpen(true);
                  }}
                  className="min-h-[92px] rounded-lg border p-1.5 space-y-1"
                  style={{
                    borderColor: isToday ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: isToday ? 'rgba(59,130,246,0.06)' : 'var(--pr-panel-alt-bg)',
                  }}
                >
                  <div className="text-[11px] font-semibold" style={{ color: isToday ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}>
                    {c.day}
                  </div>
                  <div className="space-y-1">
                    {dayTasks.slice(0, 3).map((t) => {
                      const pri = TASK_PRIORITY_META[normalizeTaskPriority(t.priority)];
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setEditingTask(t);
                            setEditorOpen(true);
                          }}
                          className="w-full text-left px-1.5 py-0.5 rounded text-[10px] truncate block"
                          style={{ backgroundColor: pri.bgSubtle, color: pri.color }}
                        >
                          {t.title}
                        </button>
                      );
                    })}
                    {dayTasks.length > 3 && (
                      <div className="text-[10px] pl-1" style={{ color: 'var(--pr-text-muted)' }}>
                        +{dayTasks.length - 3} more
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW 4: TIMELINE */}
      {viewMode === 'timeline' && (
        <div className="rounded-xl border p-4 space-y-3" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
          <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Chronological Task Timeline (Start → Due)
          </div>
          {filteredTasks.filter((t) => t.startDate || t.dueDate).length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--pr-text-muted)' }}>
              No tasks with start or due dates match your current filters.
            </p>
          ) : (
            <div className="space-y-2">
              {filteredTasks
                .filter((t) => t.startDate || t.dueDate)
                .map((t) => {
                  const pri = TASK_PRIORITY_META[normalizeTaskPriority(t.priority)];
                  const cd = computeTaskCountdown(t);
                  return (
                    <div
                      key={t.id}
                      onClick={() => {
                        setEditingTask(t);
                        setEditorOpen(true);
                      }}
                      className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer hover:border-[var(--pr-accent)]"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      <div className="min-w-[200px] flex-1">
                        <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          {t.title}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {t.startDate ? formatHumanDateShort(t.startDate) : 'Unset start'} →{' '}
                          {t.dueDate ? formatHumanDateShort(t.dueDate) : 'No due date'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded font-medium" style={{ backgroundColor: pri.bgSubtle, color: pri.color }}>
                          {pri.label}
                        </span>
                        <span style={{ color: 'var(--pr-text-secondary)' }}>
                          {TASK_STATUS_META[normalizeTaskStatus(t.status, t.completed)].label}
                        </span>
                        {cd && (
                          <span style={{ color: cd.tone === 'overdue' ? 'var(--pr-error)' : 'var(--pr-accent)' }}>
                            {cd.label}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 5: UPCOMING DEADLINES */}
      {viewMode === 'deadlines' && (
        <div className="space-y-3">
          {Object.entries(deadlineBuckets).map(([bucketName, items]) => {
            if (items.length === 0) return null;
            return (
              <div key={bucketName} className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <h3
                    className="text-xs font-bold uppercase tracking-wide"
                    style={{ color: bucketName === 'Overdue' ? 'var(--pr-error)' : 'var(--pr-heading)' }}
                  >
                    {bucketName} ({items.length})
                  </h3>
                </div>
                <div className="space-y-2">{items.map((t) => renderTaskCard(t))}</div>
              </div>
            );
          })}
          {Object.values(deadlineBuckets).every((arr) => arr.length === 0) && (
            <div
              className="rounded-xl border p-8 text-center text-xs"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-muted)' }}
            >
              No upcoming dated deadlines.
            </div>
          )}
        </div>
      )}

      <TaskEditorModal
        open={editorOpen}
        task={editingTask}
        initialDueDate={editorInitialDueDate}
        initialStatus={editorInitialStatus}
        eventDates={eventDates}
        taskDates={taskDates}
        onClose={() => {
          setEditorOpen(false);
          setEditingTask(null);
        }}
        onSaved={() => void loadAll()}
      />

      <CategoryManagerModal
        open={catManagerOpen}
        initialScope="task"
        lockScope
        onClose={() => setCatManagerOpen(false)}
        onChanged={() => void refreshCategories()}
      />
    </div>
  );
};
