import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderInput,
  MoreVertical,
  Pencil,
  Plus,
  Repeat,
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
  isTaskDateOverdue,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../../../shared/dateTimeEngine';
import { stripMarkdownPreview } from '../../../shared/markdownLight';
import type {
  CalendarEvent,
  TaskItem,
  TaskPriority,
  TaskSeriesSummary,
  TaskStatus,
} from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { RecurringSeriesBar, type UnifiedOccurrenceItem, type UnifiedSeriesSummary } from '../RecurringSeriesBar';
import { MarkdownDescriptionView } from './MarkdownDescriptionEditor';
import { TaskEditorModal } from './TaskEditorModal';

type DashboardTaskGroup = 'today' | 'tomorrow' | 'upcoming' | 'overdue' | 'no_date' | 'completed' | 'all';

interface DashboardTasksWidgetProps {
  taskSeries: TaskSeriesSummary[];
  events: CalendarEvent[];
  widgetStyle?: React.CSSProperties;
  onRefresh: () => Promise<void> | void;
  onRescheduleOccurrence: (series: UnifiedSeriesSummary, occ: UnifiedOccurrenceItem) => void;
}

const GROUP_TABS: Array<{ id: DashboardTaskGroup; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'no_date', label: 'No date' },
  { id: 'completed', label: 'Completed' },
];

export const DashboardTasksWidget: React.FC<DashboardTasksWidgetProps> = ({
  taskSeries,
  events,
  widgetStyle,
  onRefresh,
  onRescheduleOccurrence,
}) => {
  const { categories, preferences, navigate, confirmDeletion, bumpDataRevision, toast } = useProcurator();
  const today = todayLocalDate();
  const tomorrow = addDaysLocal(today, 1);

  const [quickTitle, setQuickTitle] = useState('');
  const [group, setGroup] = useState<DashboardTaskGroup>('all');
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<{ task: TaskItem; x: number; y: number } | null>(null);
  const [inlineSubtaskTaskId, setInlineSubtaskTaskId] = useState<string | null>(null);
  const [inlineSubtaskText, setInlineSubtaskText] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [editingOccKey, setEditingOccKey] = useState<string | null>(null);

  const taskCategories = useMemo(() => {
    const list = categories.filter((c) => c.scope === 'task' && !c.archived).map((c) => c.name);
    return list.length > 0 ? list : ['Study', 'Assignment', 'Project', 'Exam Prep', 'Personal', 'General'];
  }, [categories]);

  const eventDates = useMemo(() => new Set(events.map((e) => e.date).filter(Boolean)), [events]);
  const taskDates = useMemo(
    () => new Set(taskSeries.map((s) => s.task.dueDate).filter((d): d is string => Boolean(d))),
    [taskSeries]
  );

  useEffect(() => {
    if (!menuState) return;
    const close = () => setMenuState(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuState]);

  const filteredSeries = useMemo(() => {
    return taskSeries.filter((s) => {
      const t = s.task;
      const st = normalizeTaskStatus(t.status, t.completed);
      const isDone = st === 'completed' || st === 'cancelled' || s.seriesStatus === 'completed';
      const effDate = s.nextOccurrence?.effectiveDate || t.dueDate || null;
      const overdue = !isDone && isTaskDateOverdue(effDate, t.allDay ? null : t.dueTime, isDone);

      switch (group) {
        case 'completed':
          return isDone;
        case 'overdue':
          return overdue;
        case 'today':
          return !isDone && effDate === today;
        case 'tomorrow':
          return !isDone && effDate === tomorrow;
        case 'upcoming':
          return !isDone && Boolean(effDate && effDate > tomorrow);
        case 'no_date':
          return !isDone && !effDate;
        case 'all':
        default:
          return !isDone;
      }
    });
  }, [taskSeries, group, today, tomorrow]);

  const openCount = useMemo(
    () =>
      taskSeries.filter((s) => {
        const st = normalizeTaskStatus(s.task.status, s.task.completed);
        return st !== 'completed' && st !== 'cancelled' && s.seriesStatus !== 'completed';
      }).length,
    [taskSeries]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    try {
      await api.post('/api/tasks', {
        title,
        dueDate: group === 'today' ? today : group === 'tomorrow' ? tomorrow : null,
        priority: 'medium',
        status: 'not_started',
      });
      setQuickTitle('');
      bumpDataRevision();
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create task', 'error');
    }
  };

  const handleQuickStatus = async (task: TaskItem, nextStatus: TaskStatus) => {
    try {
      await api.patch(`/api/tasks/${task.id}/status`, { status: nextStatus });
      bumpDataRevision();
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const handleQuickPriority = async (task: TaskItem, priority: TaskPriority) => {
    try {
      await api.put(`/api/tasks/${task.id}`, { priority });
      bumpDataRevision();
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update priority', 'error');
    }
  };

  const handleQuickCategory = async (task: TaskItem, category: string) => {
    try {
      await api.put(`/api/tasks/${task.id}`, { category });
      bumpDataRevision();
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to move task', 'error');
    }
  };

  const handleDuplicate = async (task: TaskItem) => {
    try {
      await api.post(`/api/tasks/${task.id}/duplicate`);
      toast('Task duplicated', 'success');
      bumpDataRevision();
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to duplicate task', 'error');
    }
  };

  const handleDeleteTask = async (task: TaskItem) => {
    const decision = await confirmDeletion({
      title: 'Move Task to Recycle Bin?',
      items: [{ name: task.title, kind: 'Task' }],
      consequences: ['Subtasks and task-linked reminders will also be hidden while in Recycle Bin.'],
      reversibleNote: 'You can restore this task from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    await api.del(`/api/tasks/${task.id}`);
    bumpDataRevision();
    toast('Task moved to Recycle Bin', 'info');
    await onRefresh();
  };

  const handleBulkComplete = async () => {
    if (selectedIds.size === 0) return;
    await api.post('/api/tasks/bulk', { ids: Array.from(selectedIds), action: 'complete' });
    setSelectedIds(new Set());
    setBulkMode(false);
    bumpDataRevision();
    toast('Selected tasks completed', 'success');
    await onRefresh();
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const decision = await confirmDeletion({
      title: `Move ${selectedIds.size} tasks to Recycle Bin?`,
      items: Array.from(selectedIds).map((id) => ({
        name: taskSeries.find((s) => s.id === id)?.title || id,
        kind: 'Task',
      })),
      reversibleNote: 'You can restore deleted tasks from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    await api.post('/api/tasks/bulk', { ids: Array.from(selectedIds), action: 'delete' });
    setSelectedIds(new Set());
    setBulkMode(false);
    bumpDataRevision();
    await onRefresh();
  };

  const handleAddInlineSubtask = async (taskId: string) => {
    const text = inlineSubtaskText.trim();
    if (!text) return;
    try {
      await api.post(`/api/tasks/${taskId}/subtasks`, { title: text });
      setInlineSubtaskText('');
      setInlineSubtaskTaskId(null);
      bumpDataRevision();
      toast('Subtask added', 'success');
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add subtask', 'error');
    }
  };

  return (
    <section className="home-widget" style={widgetStyle} data-widget="tasks">
      <div className="home-widget-header">
        <h2 className="font-display font-semibold text-[13px] flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
          <CheckSquare className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          Tasks
          <span className="text-[11px] font-mono-tabular font-normal" style={{ color: 'var(--pr-text-secondary)' }}>
            ({openCount})
          </span>
        </h2>
        <div className="flex items-center gap-1.5">
          {taskSeries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBulkMode((v) => !v);
                setSelectedIds(new Set());
              }}
              className="text-[11px] hover:underline"
              style={{ color: bulkMode ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
            >
              {bulkMode ? 'Done' : 'Select'}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('planner', { params: { view: 'tasks' }, label: 'Task Manager' })}
            className="text-[11px] hover:underline"
            style={{ color: 'var(--pr-accent)' }}
            title="Open Full Task Manager"
          >
            Open Task Manager
          </button>
        </div>
      </div>

      {/* Quick Task Creation + Detailed Button */}
      <form
        onSubmit={handleQuickAdd}
        className="flex gap-1.5 px-3 py-2 border-b shrink-0"
        style={{ borderColor: 'var(--pr-border)' }}
      >
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Quick add task & press Enter..."
          className="pr-input flex-1 px-2.5 py-1 text-xs"
        />
        <button
          type="button"
          onClick={() => {
            setEditingTask(null);
            setEditingOccKey(null);
            setEditorOpen(true);
          }}
          className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
          title="Detailed task creation (dates, description, subtasks, recurrence, reminders)"
        >
          <SlidersHorizontal className="w-3 h-3" style={{ color: 'var(--pr-accent)' }} />
          <span className="hidden sm:inline">Detailed</span>
        </button>
        <button type="submit" className="pr-btn-accent px-2.5 py-1 text-xs">
          Add
        </button>
      </form>

      {/* Compact Grouping Tabs */}
      <div
        className="flex items-center gap-1 px-2.5 py-1.5 border-b overflow-x-auto shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        {GROUP_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setGroup(tab.id)}
            className="px-2 py-0.5 rounded text-[11px] whitespace-nowrap shrink-0 transition-colors"
            style={{
              backgroundColor: group === tab.id ? 'var(--pr-accent)' : 'transparent',
              color: group === tab.id ? '#FFFFFF' : 'var(--pr-text-secondary)',
              fontWeight: group === tab.id ? 600 : 400,
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Bulk Toolbar */}
      {(bulkMode || selectedIds.size > 0) && (
        <div
          className="flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <span className="font-mono-tabular">{selectedIds.size} selected</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.size === filteredSeries.length ? new Set() : new Set(filteredSeries.map((t) => t.id))
                )
              }
              className="underline"
            >
              {selectedIds.size === filteredSeries.length ? 'None' : 'All'}
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => void handleBulkComplete()}
              className="pr-btn px-1.5 py-0.5 text-[11px] disabled:opacity-40"
            >
              Complete
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => void handleBulkDelete()}
              className="pr-btn px-1.5 py-0.5 text-[11px] disabled:opacity-40"
              style={{ color: 'var(--pr-error)' }}
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Task List */}
      <div className="home-widget-body space-y-1.5">
        {filteredSeries.length === 0 ? (
          <p className="text-xs py-3 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
            No tasks in "{GROUP_TABS.find((t) => t.id === group)?.label}".
          </p>
        ) : (
          filteredSeries.map((series) => {
            const task = series.task;
            // Preserve single-bar recurring occurrence drawer for recurring series
            if (series.isRecurring) {
              return (
                <RecurringSeriesBar
                  key={series.id}
                  series={series}
                  compact
                  selectable={bulkMode}
                  selected={selectedIds.has(series.id)}
                  onToggleSelect={() =>
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(series.id)) next.delete(series.id);
                      else next.add(series.id);
                      return next;
                    })
                  }
                  onRefresh={onRefresh}
                  onEditSeries={(s, _scope, occKey) => {
                    if (s.seriesType === 'task') {
                      setEditingTask(s.task);
                      setEditingOccKey(occKey || s.nextOccurrence?.occurrenceKey || null);
                      setEditorOpen(true);
                    }
                  }}
                  onRescheduleOccurrence={onRescheduleOccurrence}
                />
              );
            }

            const pri = TASK_PRIORITY_META[normalizeTaskPriority(task.priority)];
            const status = normalizeTaskStatus(task.status, task.completed);
            const countdown = computeTaskCountdown(task);
            const isExpanded = expandedTaskId === task.id;
            const subTotal = task.subtaskCount ?? task.subtasks?.length ?? 0;
            const subDone = task.subtaskCompletedCount ?? (task.subtasks?.filter((x) => x.completed).length || 0);

            return (
              <div
                key={task.id}
                className="rounded-lg border px-2.5 py-2 transition-colors"
                style={{
                  borderColor: isExpanded ? 'var(--pr-accent)' : 'var(--pr-border)',
                  backgroundColor: isExpanded ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
                }}
              >
                <div className="flex items-start gap-2">
                  {bulkMode && (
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
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void handleQuickStatus(task, status === 'completed' ? 'not_started' : 'completed')}
                    className="w-4 h-4 mt-0.5 rounded border flex items-center justify-center shrink-0 transition-colors"
                    style={{
                      borderColor: status === 'completed' ? 'var(--pr-success)' : 'var(--pr-border)',
                      backgroundColor: status === 'completed' ? 'var(--pr-success)' : 'transparent',
                      color: '#FFFFFF',
                    }}
                    title={status === 'completed' ? 'Mark Not Started' : 'Mark Completed'}
                  >
                    {status === 'completed' && <Check size={11} />}
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                        className="text-left text-xs font-medium leading-snug flex items-center gap-1 min-w-0"
                        style={{
                          color: status === 'completed' ? 'var(--pr-text-muted)' : 'var(--pr-heading)',
                          textDecoration: status === 'completed' ? 'line-through' : 'none',
                        }}
                      >
                        {task.description ? (
                          isExpanded ? (
                            <ChevronDown size={11} className="shrink-0 opacity-60" />
                          ) : (
                            <ChevronRight size={11} className="shrink-0 opacity-60" />
                          )
                        ) : null}
                        <span className="truncate">{task.title}</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuState({
                            task,
                            x: Math.min(rect.left, window.innerWidth - 205),
                            y: Math.min(rect.bottom + 4, window.innerHeight - 310),
                          });
                        }}
                        className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] shrink-0"
                        title="Task actions"
                      >
                        <MoreVertical size={13} style={{ color: 'var(--pr-text-secondary)' }} />
                      </button>
                    </div>

                    {/* Description 1-line preview when collapsed */}
                    {!isExpanded && task.description && (
                      <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        {stripMarkdownPreview(task.description, 90)}
                      </p>
                    )}

                    {/* Meta Row: Priority (Color + Text), Status selector, Due + Countdown, Subtasks, Reminder */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[10px]">
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
                        style={{ backgroundColor: pri.bgSubtle, color: pri.color }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: pri.color }} />
                        {pri.label}
                      </span>

                      <select
                        aria-label="Task status"
                        value={status}
                        onChange={(e) => void handleQuickStatus(task, e.target.value as TaskStatus)}
                        className="bg-transparent border rounded px-1 py-0.5 text-[10px] outline-none cursor-pointer"
                        style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                      >
                        {TASK_STATUS_LIST.map((sId) => (
                          <option key={sId} value={sId}>
                            {TASK_STATUS_META[sId].label}
                          </option>
                        ))}
                      </select>

                      {task.category && (
                        <span style={{ color: 'var(--pr-text-muted)' }}>{task.category}</span>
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
                          {countdown.label}
                          {task.dueTime && !task.allDay
                            ? ` (${formatTimeDisplay(task.dueTime, preferences.timeFormat)})`
                            : ''}
                        </span>
                      )}

                      {subTotal > 0 && (
                        <span className="inline-flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                          <span>
                            {subDone}/{subTotal}
                          </span>
                          <span className="w-8 h-1 rounded-full overflow-hidden inline-block" style={{ backgroundColor: 'var(--pr-border)' }}>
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

                      {(task.reminderCount || 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--pr-accent)' }} title="Has reminders">
                          <Bell size={10} />
                          {task.reminderCount}
                        </span>
                      )}
                    </div>

                    {/* Expanded Description Preview */}
                    {isExpanded && (
                      <div className="mt-2 pt-2 border-t space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
                        {task.description ? (
                          <MarkdownDescriptionView
                            markdown={task.description}
                            compact
                            onToggleChecklist={async (updated) => {
                              await api.put(`/api/tasks/${task.id}`, { description: updated });
                              bumpDataRevision();
                              await onRefresh();
                            }}
                          />
                        ) : (
                          <p className="text-[11px] italic" style={{ color: 'var(--pr-text-muted)' }}>
                            No description yet.
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className="text-[11px] hover:underline"
                            style={{ color: 'var(--pr-accent)' }}
                            onClick={() => {
                              setEditingTask(task);
                              setEditingOccKey(null);
                              setEditorOpen(true);
                            }}
                          >
                            Open Full Details
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Quick Add Subtask */}
                    {inlineSubtaskTaskId === task.id && (
                      <div className="mt-2 flex items-center gap-1">
                        <input
                          className="pr-input text-[11px] py-0.5 px-2 flex-1"
                          placeholder="New subtask title..."
                          value={inlineSubtaskText}
                          autoFocus
                          onChange={(e) => setInlineSubtaskText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddInlineSubtask(task.id);
                            } else if (e.key === 'Escape') {
                              setInlineSubtaskTaskId(null);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="pr-btn-accent text-[11px] py-0.5 px-2"
                          onClick={() => void handleAddInlineSubtask(task.id)}
                        >
                          Add
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Portal Three-Dot Context Menu */}
      {menuState &&
        createPortal(
          <div
            className="fixed z-[95] w-52 rounded-lg border shadow-xl py-1 text-xs"
            style={{
              top: `${menuState.y}px`,
              left: `${menuState.x}px`,
              backgroundColor: 'var(--pr-modal-bg)',
              borderColor: 'var(--pr-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
              onClick={() => {
                setEditingTask(menuState.task);
                setEditingOccKey(null);
                setEditorOpen(true);
                setMenuState(null);
              }}
            >
              <Pencil size={12} /> Open details / Edit
            </button>
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
              onClick={() => {
                setInlineSubtaskTaskId(menuState.task.id);
                setInlineSubtaskText('');
                setMenuState(null);
              }}
            >
              <Plus size={12} /> Add subtask
            </button>
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
              onClick={() => {
                setEditingTask(menuState.task);
                setEditingOccKey(null);
                setEditorOpen(true);
                setMenuState(null);
              }}
            >
              <CalendarClock size={12} /> Reschedule
            </button>
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
              onClick={() => {
                void handleDuplicate(menuState.task);
                setMenuState(null);
              }}
            >
              <Copy size={12} /> Duplicate
            </button>
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
              onClick={() => {
                void handleQuickStatus(
                  menuState.task,
                  menuState.task.status === 'completed' ? 'not_started' : 'completed'
                );
                setMenuState(null);
              }}
            >
              <Check size={12} /> {menuState.task.status === 'completed' ? 'Mark Not Started' : 'Mark Completed'}
            </button>

            <div className="my-1 border-t px-3 pt-1" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="text-[10px] mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Change priority
              </div>
              <div className="flex flex-wrap gap-1 pb-1">
                {TASK_PRIORITY_LIST.map((pId) => (
                  <button
                    key={pId}
                    type="button"
                    className="px-1.5 py-0.5 rounded text-[10px] border"
                    style={{
                      borderColor: TASK_PRIORITY_META[pId].color,
                      color: TASK_PRIORITY_META[pId].color,
                    }}
                    onClick={() => {
                      void handleQuickPriority(menuState.task, pId);
                      setMenuState(null);
                    }}
                  >
                    {TASK_PRIORITY_META[pId].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="my-1 border-t px-3 pt-1" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="text-[10px] mb-1 flex items-center gap-1" style={{ color: 'var(--pr-text-muted)' }}>
                <FolderInput size={10} /> Move to category
              </div>
              <div className="flex flex-wrap gap-1 pb-1">
                {taskCategories.slice(0, 6).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="px-1.5 py-0.5 rounded text-[10px] border"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                    onClick={() => {
                      void handleQuickCategory(menuState.task, cat);
                      setMenuState(null);
                    }}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t mt-1 pt-1" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2"
                style={{ color: 'var(--pr-error)' }}
                onClick={() => {
                  const target = menuState.task;
                  setMenuState(null);
                  void handleDeleteTask(target);
                }}
              >
                <Trash2 size={12} /> Delete
              </button>
            </div>
          </div>,
          document.body
        )}

      <TaskEditorModal
        open={editorOpen}
        task={editingTask}
        occurrenceKey={editingOccKey}
        eventDates={eventDates}
        taskDates={taskDates}
        onClose={() => {
          setEditorOpen(false);
          setEditingTask(null);
          setEditingOccKey(null);
        }}
        onSaved={() => void onRefresh()}
      />
    </section>
  );
};
