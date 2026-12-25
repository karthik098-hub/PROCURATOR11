import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Calendar,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Link2,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  SkipForward,
  Trash2,
  Unlink,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { formatTimeDisplay, todayLocalDate } from '../../shared/domainLogic';
import { formatNextOccurrenceLabel } from '../../shared/reminderEngine';
import type {
  ReminderOccurrenceItem,
  ReminderPriority,
  ReminderSeriesSummary,
  TaskOccurrenceItem,
  TaskSeriesSummary,
} from '../../shared/types';

export type UnifiedSeriesSummary = ReminderSeriesSummary | TaskSeriesSummary;
export type UnifiedOccurrenceItem = ReminderOccurrenceItem | TaskOccurrenceItem;

type OccurrenceFilterTab =
  | 'today'
  | 'upcoming'
  | 'overdue'
  | 'completed'
  | 'delivered'
  | 'missed'
  | 'snoozed'
  | 'dismissed'
  | 'skipped'
  | 'history';

const TASK_OCC_FILTERS: Array<{ id: OccurrenceFilterTab; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'completed', label: 'Completed' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'dismissed', label: 'Dismissed' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'history', label: 'History' },
];

const NOTIFICATION_OCC_FILTERS: Array<{ id: OccurrenceFilterTab; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'dismissed', label: 'Dismissed' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'missed', label: 'Missed' },
  { id: 'history', label: 'History' },
];

export interface RecurringSeriesBarProps {
  series: UnifiedSeriesSummary;
  compact?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  defaultExpanded?: boolean;
  onRefresh: () => Promise<void> | void;
  onEditSeries: (series: UnifiedSeriesSummary, scope: 'occurrence' | 'future' | 'series', occurrenceKey?: string) => void;
  onRescheduleOccurrence: (series: UnifiedSeriesSummary, occ: UnifiedOccurrenceItem) => void;
  onRequestDeleteSeries?: (series: UnifiedSeriesSummary, scope: 'future' | 'series') => void;
  onRequestLinkTask?: (series: ReminderSeriesSummary) => void;
}

function getPriorityStyle(priority: ReminderPriority | 'critical' | 'high' | 'medium' | 'low' | 'optional') {
  switch (priority) {
    case 'critical':
      return { label: 'Critical', bg: 'bg-red-500/15', text: 'text-red-500', border: 'border-red-500/30' };
    case 'urgent':
      return { label: 'Urgent', bg: 'bg-red-500/15', text: 'text-red-500', border: 'border-red-500/30' };
    case 'high':
      return { label: 'High', bg: 'bg-orange-500/15', text: 'text-orange-500', border: 'border-orange-500/30' };
    case 'low':
      return { label: 'Low', bg: 'bg-blue-500/15', text: 'text-blue-400', border: 'border-blue-500/30' };
    case 'optional':
      return { label: 'Optional', bg: 'bg-slate-500/15', text: 'text-slate-400', border: 'border-slate-500/30' };
    case 'normal':
    case 'medium':
    default:
      return { label: 'Medium', bg: 'bg-amber-500/15', text: 'text-amber-500', border: 'border-amber-500/30' };
  }
}

function formatDurationBadge(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatShortIsoTime(isoStr: string | null | undefined, timeFormat: '12h' | '24h'): string | null {
  if (!isoStr) return null;
  const dt = new Date(Date.parse(isoStr));
  if (Number.isNaN(dt.getTime())) return null;
  const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  return formatTimeDisplay(hhmm, timeFormat);
}

export const RecurringSeriesBar: React.FC<RecurringSeriesBarProps> = ({
  series,
  compact = false,
  selectable = false,
  selected = false,
  onToggleSelect,
  defaultExpanded = false,
  onRefresh,
  onEditSeries,
  onRescheduleOccurrence,
  onRequestDeleteSeries,
  onRequestLinkTask,
}) => {
  const { preferences, toast, confirmAction, confirmDeletion, bumpDataRevision, dataRevision, navigate } = useProcurator();
  const timeFormat = preferences.timeFormat || '12h';
  const todayStr = todayLocalDate();
  const isReminder = series.seriesType === 'reminder';
  const isTaskLinkedReminder = isReminder && Boolean(series.isTaskLinked);
  const isOrdinaryReminder = isReminder && !isTaskLinkedReminder;
  const supportsTaskCompletion = !isReminder || isTaskLinkedReminder;
  const apiBase = isReminder ? `/api/reminders/${series.id}` : `/api/tasks/${series.id}`;
  const occFilters = isOrdinaryReminder ? NOTIFICATION_OCC_FILTERS : TASK_OCC_FILTERS;

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [occFilter, setOccFilter] = useState<OccurrenceFilterTab>(() => {
    if (series.stats.todayScheduled > 0 || series.hasToday) return 'today';
    if (supportsTaskCompletion && series.hasOverdue) return 'overdue';
    if (isOrdinaryReminder && series.hasMissed) return 'missed';
    if (series.hasUpcoming) return 'upcoming';
    if (supportsTaskCompletion && series.hasCompleted) return 'completed';
    return 'history';
  });
  const [occDate, setOccDate] = useState('');
  const [occItems, setOccItems] = useState<UnifiedOccurrenceItem[]>([]);
  const [occTotal, setOccTotal] = useState(0);
  const [occHasMore, setOccHasMore] = useState(false);
  const [occLoading, setOccLoading] = useState(false);

  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [occSnoozeKey, setOccSnoozeKey] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOrdinaryReminder && (occFilter === 'overdue' || occFilter === 'completed')) {
      setOccFilter('history');
    }
  }, [isOrdinaryReminder, occFilter]);

  useEffect(() => {
    if (!snoozeMenuOpen && !moreMenuOpen && !occSnoozeKey) return;
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setSnoozeMenuOpen(false);
        setMoreMenuOpen(false);
        setOccSnoozeKey(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSnoozeMenuOpen(false);
        setMoreMenuOpen(false);
        setOccSnoozeKey(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [snoozeMenuOpen, moreMenuOpen, occSnoozeKey]);

  const loadOccurrencesPage = useCallback(
    async (offset = 0, append = false) => {
      setOccLoading(true);
      try {
        const params = new URLSearchParams();
        params.set('filter', occFilter);
        if (occDate) params.set('date', occDate);
        params.set('limit', '15');
        params.set('offset', String(offset));
        const res = await api.get<{
          items: UnifiedOccurrenceItem[];
          total: number;
          hasMore: boolean;
        }>(`${apiBase}/occurrences?${params.toString()}`);
        setOccItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setOccTotal(res.total);
        setOccHasMore(res.hasMore);
      } catch {
        toast('Failed to load occurrences', 'error');
      } finally {
        setOccLoading(false);
      }
    },
    [apiBase, occFilter, occDate, toast]
  );

  useEffect(() => {
    if (expanded) {
      void loadOccurrencesPage(0, false);
    }
  }, [expanded, occFilter, occDate, dataRevision, loadOccurrencesPage]);

  const afterMutation = async (msg?: string, tone: 'success' | 'info' | 'warning' = 'success') => {
    if (msg) toast(msg, tone);
    bumpDataRevision();
    await onRefresh();
    if (expanded) {
      await loadOccurrencesPage(0, false);
    }
  };

  const actionable = series.actionableOccurrence;
  const isCompletedSeries = supportsTaskCompletion && series.seriesStatus === 'completed';
  const isActionableCompleted =
    supportsTaskCompletion && (actionable ? actionable.status === 'completed' : isCompletedSeries);

  const handleTogglePrimaryCheckbox = async () => {
    if (!supportsTaskCompletion) return;
    try {
      if (actionable) {
        const nextCompleted = actionable.status !== 'completed';
        await api.post(`${apiBase}/complete`, {
          occurrenceKey: actionable.occurrenceKey,
          completed: nextCompleted,
        });
        await afterMutation(nextCompleted ? 'Task occurrence completed' : 'Task occurrence reopened');
      } else if (!series.isRecurring) {
        const nextCompleted = !isCompletedSeries;
        await api.post(`${apiBase}/complete`, { completed: nextCompleted });
        await afterMutation(nextCompleted ? 'Task completed' : 'Task reopened');
      }
    } catch {
      toast('Failed to update task completion status', 'error');
    }
  };

  const handleNotifyNow = async () => {
    if (!isReminder) return;
    setMoreMenuOpen(false);
    try {
      await api.post(`/api/reminders/${series.id}/notify-now`, {});
      await afterMutation(`Notification delivered for "${series.title}"`, 'info');
    } catch {
      toast('Failed to deliver notification', 'error');
    }
  };

  const handleLinkTask = async () => {
    if (!isReminder) return;
    setMoreMenuOpen(false);
    if (onRequestLinkTask) {
      onRequestLinkTask(series);
      return;
    }
    try {
      await api.post(`/api/reminders/${series.id}/link-task`, { createTask: true });
      await afterMutation(`Added "${series.title}" to Tasks`, 'success');
    } catch {
      toast('Failed to link reminder to Tasks', 'error');
    }
  };

  const handleUnlinkTask = async () => {
    if (!isReminder || !series.isTaskLinked) return;
    setMoreMenuOpen(false);
    const confirmed = await confirmAction({
      title: 'Remove Task Association?',
      message: `This reminder will return to notification-only mode. The linked task "${series.linkedTaskTitle || series.title}" and its completion history will remain intact in Tasks.`,
      confirmLabel: 'Remove Association',
      cancelLabel: 'Keep Linked',
      tone: 'warning',
    });
    if (!confirmed) return;
    try {
      await api.post(`/api/reminders/${series.id}/unlink-task`, { deleteTask: false });
      await afterMutation('Removed task association (linked task preserved)', 'info');
    } catch {
      toast('Failed to remove task association', 'error');
    }
  };

  const handleSnoozeOccurrence = async (occKey: string, minutes: number) => {
    setSnoozeMenuOpen(false);
    setOccSnoozeKey(null);
    try {
      await api.post(`${apiBase}/snooze`, { occurrenceKey: occKey, minutes });
      await afterMutation(`Snoozed for ${minutes} min`, 'info');
    } catch {
      toast('Failed to snooze occurrence', 'error');
    }
  };

  const handleCompleteOccurrence = async (occ: UnifiedOccurrenceItem) => {
    if (!supportsTaskCompletion) return;
    const nextCompleted = occ.status !== 'completed';
    try {
      await api.post(`${apiBase}/complete`, {
        occurrenceKey: occ.occurrenceKey,
        completed: nextCompleted,
      });
      await afterMutation(nextCompleted ? 'Task occurrence completed' : 'Task occurrence reopened');
    } catch {
      toast('Failed to update task occurrence', 'error');
    }
  };

  const handleSkipOccurrence = async (occ: UnifiedOccurrenceItem) => {
    setMoreMenuOpen(false);
    try {
      await api.post(`${apiBase}/skip`, { occurrenceKey: occ.occurrenceKey });
      await afterMutation('Occurrence skipped', 'info');
    } catch {
      toast('Failed to skip occurrence', 'error');
    }
  };

  const handleDismissOccurrence = async (occ: UnifiedOccurrenceItem) => {
    setMoreMenuOpen(false);
    try {
      await api.post(`${apiBase}/dismiss`, { occurrenceKey: occ.occurrenceKey });
      await afterMutation('Notification dismissed', 'info');
    } catch {
      toast('Failed to dismiss notification', 'error');
    }
  };

  const handleDeleteOccurrence = async (occ: UnifiedOccurrenceItem) => {
    const timeLabel = formatTimeDisplay(occ.effectiveTime || occ.scheduledTime, timeFormat);
    const decision = await confirmDeletion({
      title: 'Delete This Occurrence?',
      items: [{ name: `${series.title} (${occ.effectiveDate} ${timeLabel})`, kind: isReminder ? 'Reminder occurrence' : 'Task occurrence' }],
      consequences: ['Only this scheduled occurrence is cancelled; sibling and future occurrences stay intact.'],
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    try {
      await api.del(`${apiBase}?scope=occurrence&occurrenceKey=${encodeURIComponent(occ.occurrenceKey)}`);
      await afterMutation('Occurrence deleted', 'info');
    } catch {
      toast('Failed to delete occurrence', 'error');
    }
  };

  const handleTogglePause = async () => {
    setMoreMenuOpen(false);
    try {
      await api.post(`${apiBase}/pause`, { paused: !series.paused });
      await afterMutation(series.paused ? 'Series resumed' : 'Series paused', 'info');
    } catch {
      toast('Failed to update pause state', 'error');
    }
  };

  const handleDuplicate = async () => {
    setMoreMenuOpen(false);
    try {
      await api.post(`${apiBase}/duplicate`, {});
      await afterMutation(`Duplicated "${series.title}"`, 'success');
    } catch {
      toast('Failed to duplicate series', 'error');
    }
  };

  const handleDeleteOrEndSeries = async (scope: 'future' | 'series') => {
    setMoreMenuOpen(false);
    if (onRequestDeleteSeries) {
      onRequestDeleteSeries(series, scope);
      return;
    }
    const decision = await confirmDeletion({
      title: scope === 'future' ? 'End Recurring Series?' : `Move "${series.title}" to Recycle Bin?`,
      items: [{ name: series.title, kind: isReminder ? 'Reminder Series' : 'Task Series' }],
      consequences:
        scope === 'future'
          ? ['Stops all future occurrences from today while keeping past history.']
          : ['Moves the entire series and all scheduled occurrences to the Central Recycle Bin.'],
      reversibleNote: scope === 'series' ? 'Restorable from the Central Recycle Bin.' : undefined,
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    try {
      const qs =
        scope === 'future'
          ? `?scope=future&fromDate=${encodeURIComponent(todayStr)}`
          : '?scope=series';
      await api.del(`${apiBase}${qs}`);
      await afterMutation(
        scope === 'future' ? 'Ended recurrence from today' : `Moved "${series.title}" to Recycle Bin`,
        'info'
      );
    } catch {
      toast('Failed to update series', 'error');
    }
  };

  const pStyle = getPriorityStyle(series.priority);
  const accentColor = isReminder ? series.color || '#3B82F6' : 'var(--pr-accent)';
  const isUnscheduledOneTimeTask =
    !isReminder &&
    !series.isRecurring &&
    !series.task.dueDate &&
    !series.nextOccurrence?.rescheduledAt;

  const nextLabel = series.paused
    ? 'Paused'
    : isCompletedSeries
    ? 'Completed'
    : isUnscheduledOneTimeTask
    ? 'No due date'
    : series.nextOccurrence
    ? formatNextOccurrenceLabel(
        series.nextOccurrence.effectiveDate,
        series.nextOccurrence.effectiveTime,
        todayStr,
        timeFormat
      )
    : 'No upcoming schedule';

  const durationLabel =
    series.seriesType === 'task' ? formatDurationBadge(series.targetDurationMin) : null;

  const statusBadge = (() => {
    if (series.seriesStatus === 'paused') {
      return { label: 'Paused', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' };
    }
    if (series.seriesStatus === 'snoozed') {
      return { label: 'Snoozed', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' };
    }
    if (supportsTaskCompletion && series.seriesStatus === 'completed') {
      return { label: 'Completed', cls: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30' };
    }
    return { label: 'Active', cls: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' };
  })();

  return (
    <div
      ref={barRef}
      data-testid={`series-bar-${series.seriesType}-${series.id}`}
      data-series-id={series.id}
      data-series-type={series.seriesType}
      data-task-linked={isReminder ? String(isTaskLinkedReminder) : 'true'}
      className={`rounded-lg border transition-colors ${
        series.paused
          ? 'opacity-75 bg-[var(--pr-panel-alt-bg)] border-[var(--pr-border)]'
          : isCompletedSeries
          ? 'opacity-70 bg-[var(--pr-panel-alt-bg)] border-[var(--pr-border)]'
          : supportsTaskCompletion && series.hasOverdue
          ? 'border-red-500/40 bg-red-500/[0.04]'
          : 'bg-[var(--pr-panel-bg)] border-[var(--pr-border)] hover:border-[var(--pr-accent-border)]'
      }`}
    >
      {/* COLLAPSED PRIMARY SERIES BAR */}
      <div className={`${compact ? 'px-2.5 py-2' : 'p-3.5'} flex items-start justify-between gap-2.5 flex-wrap`}>
        {/* Left side: Bell icon (ordinary reminder) OR Completion checkbox (task / task-linked reminder) + info */}
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {selectable && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect?.()}
              aria-label={`Select ${series.title}`}
              className="mt-1 shrink-0 accent-[var(--pr-accent)]"
            />
          )}

          {isOrdinaryReminder ? (
            <div
              className="mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0"
              style={{
                backgroundColor: `${accentColor}1E`,
                color: accentColor,
              }}
              title="Notification reminder"
              aria-hidden="true"
            >
              {series.seriesStatus === 'snoozed' ? (
                <Clock className="w-3.5 h-3.5 text-amber-500" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleTogglePrimaryCheckbox()}
              aria-label={
                isActionableCompleted
                  ? `Reopen ${series.title}`
                  : actionable
                  ? `Complete current task occurrence of ${series.title}`
                  : `Complete ${series.title}`
              }
              title={
                actionable
                  ? actionable.status === 'completed'
                    ? 'Reopen task occurrence'
                    : `Complete ${formatTimeDisplay(actionable.effectiveTime, timeFormat)} task`
                  : isCompletedSeries
                  ? 'Reopen task'
                  : 'Complete task'
              }
              className={`mt-0.5 w-4.5 h-4.5 rounded border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                isActionableCompleted
                  ? 'bg-emerald-500 border-emerald-500 text-white'
                  : 'border-[var(--pr-border)] hover:border-[var(--pr-accent)]'
              }`}
            >
              {isActionableCompleted && <Check className="w-3 h-3 stroke-[3]" />}
            </button>
          )}

          <div className="min-w-0 flex-1 space-y-1">
            {/* Title + Pattern + Priority + Category + Linked Task Badge + Status */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`font-semibold ${compact ? 'text-xs' : 'text-sm'} truncate ${
                  isCompletedSeries ? 'line-through' : ''
                }`}
                style={{ color: 'var(--pr-heading)' }}
                title={series.title}
              >
                {series.title}
              </span>

              {series.isRecurring && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/12 text-indigo-400 border border-indigo-500/25 font-medium"
                  title={series.recurrenceLabel}
                >
                  <Repeat className="w-2.5 h-2.5 shrink-0" />
                  <span>{series.recurrenceLabel}</span>
                </span>
              )}

              {isTaskLinkedReminder && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-500 border border-emerald-500/25 font-medium"
                  title={`Linked Task: ${series.linkedTaskTitle || series.title}`}
                >
                  <CheckSquare className="w-2.5 h-2.5 shrink-0" />
                  <span>Task Linked</span>
                </span>
              )}

              {!compact && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${pStyle.bg} ${pStyle.text} ${pStyle.border}`}
                >
                  {pStyle.label}
                </span>
              )}

              {series.category && !compact && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                  style={{
                    backgroundColor: isReminder ? `${accentColor}1E` : 'var(--pr-panel-alt-bg)',
                    color: isReminder ? accentColor : 'var(--pr-text-secondary)',
                  }}
                >
                  {series.category}
                </span>
              )}

              {durationLabel && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)] font-mono">
                  Target: {durationLabel}
                </span>
              )}

              {(!compact || series.seriesStatus !== 'active') && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${statusBadge.cls}`}>
                  {statusBadge.label}
                </span>
              )}
            </div>

            {!compact && series.description && (
              <p className="text-xs text-[var(--pr-text-secondary)] line-clamp-1">{series.description}</p>
            )}

            {/* Metadata row: strictly notification-only for ordinary reminders; task progress/overdue/streak ONLY for tasks & task-linked reminders */}
            <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap text-[11px] text-[var(--pr-text-secondary)]">
              <span className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                <Clock className="w-3 h-3 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                <span>Next: {nextLabel}</span>
              </span>

              {isOrdinaryReminder ? (
                <>
                  {(series.stats.todayDelivered || 0) > 0 && (
                    <span className="font-mono-tabular">
                      Today: {series.stats.todayDelivered} delivered
                    </span>
                  )}
                  {series.stats.snoozedCount > 0 && (
                    <span className="font-mono-tabular text-amber-500">
                      Snoozed: {series.stats.snoozedCount}
                    </span>
                  )}
                  {series.stats.missedCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-500 border border-amber-500/30 font-medium text-[10px]">
                      <AlertTriangle className="w-2.5 h-2.5" />
                      <span>Missed: {series.stats.missedCount}</span>
                    </span>
                  )}
                </>
              ) : (
                <>
                  {series.isRecurring && series.stats.todayScheduled > 0 && (
                    <span className="font-mono-tabular">
                      Today: {series.stats.todayCompleted}/{series.stats.todayScheduled} completed
                    </span>
                  )}

                  {!series.isRecurring && series.stats.todayScheduled > 0 && !compact && (isReminder || Boolean(series.task.dueDate)) && (
                    <span className="font-mono-tabular">
                      Today: {series.stats.todayCompleted}/{series.stats.todayScheduled}
                    </span>
                  )}

                  {series.isRecurring && series.stats.todayScheduled === 0 && series.stats.weeklyScheduled > 0 && (
                    <span className="font-mono-tabular">
                      Week: {series.stats.weeklyCompleted}/{series.stats.weeklyScheduled} ({series.stats.weeklyPct}%)
                    </span>
                  )}

                  {series.isRecurring && series.stats.todayPending > 0 && !compact && (
                    <span className="font-mono-tabular">Pending: {series.stats.todayPending}</span>
                  )}

                  {series.stats.todayOverdue > 0 && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-red-500 text-white font-semibold text-[10px]">
                      <AlertTriangle className="w-2.5 h-2.5" />
                      <span>Overdue: {series.stats.todayOverdue}</span>
                    </span>
                  )}

                  {series.isRecurring && series.stats.currentStreak > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-amber-500 font-medium font-mono-tabular">
                      <Flame className="w-3 h-3" />
                      <span>{series.stats.currentStreak}d</span>
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right side: Quick actions + Expand + More menu */}
        <div className="flex items-center gap-1 shrink-0 relative">
          {actionable && !series.paused && (!supportsTaskCompletion || actionable.status !== 'completed') && (
            <>
              {/* Snooze dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setSnoozeMenuOpen((v) => !v);
                  }}
                  className={`pr-btn ${compact ? 'px-1.5 py-1 text-[11px]' : 'px-2 py-1 text-xs'} flex items-center gap-1 cursor-pointer`}
                  title="Snooze notification"
                >
                  <Clock className="w-3 h-3 text-amber-500" />
                  {!compact && <span>Snooze</span>}
                </button>
                {snoozeMenuOpen && (
                  <div
                    className="absolute right-0 top-full mt-1 w-36 rounded-md shadow-lg border z-50 py-1 text-xs"
                    style={{ backgroundColor: 'var(--pr-dropdown-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    {[
                      { label: '10 minutes', min: 10 },
                      { label: '30 minutes', min: 30 },
                      { label: '1 hour', min: 60 },
                      { label: '3 hours', min: 180 },
                      { label: 'Tomorrow (24h)', min: 1440 },
                    ].map((preset) => (
                      <button
                        key={preset.min}
                        type="button"
                        onClick={() => void handleSnoozeOccurrence(actionable.occurrenceKey, preset.min)}
                        className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {!compact && (
                <button
                  type="button"
                  onClick={() => onRescheduleOccurrence(series, actionable)}
                  className="pr-btn px-2 py-1 text-xs flex items-center gap-1 cursor-pointer"
                  title="Reschedule this occurrence"
                >
                  <CalendarDays className="w-3 h-3" />
                  <span>Reschedule</span>
                </button>
              )}
            </>
          )}

          {series.isRecurring && !compact && (
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 cursor-pointer"
              title={series.paused ? 'Resume series' : 'Pause series'}
            >
              {series.paused ? (
                <Play className="w-3 h-3 text-emerald-500" />
              ) : (
                <Pause className="w-3 h-3 text-amber-500" />
              )}
              <span>{series.paused ? 'Resume' : 'Pause'}</span>
            </button>
          )}

          {/* Expand / Collapse drawer */}
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? `Collapse ${isOrdinaryReminder ? 'notification history' : 'occurrences'} for ${series.title}`
                : `Expand ${isOrdinaryReminder ? 'notification history' : 'occurrences'} for ${series.title}`
            }
            onClick={() => setExpanded((v) => !v)}
            className={`pr-btn ${compact ? 'p-1' : 'px-2 py-1 text-xs'} flex items-center gap-1 cursor-pointer`}
            title={
              expanded
                ? 'Collapse details'
                : isOrdinaryReminder
                ? 'View notification history & upcoming schedule'
                : 'View occurrences & completion history'
            }
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {/* More actions menu (⋮) */}
          <div className="relative">
            <button
              type="button"
              aria-label={`More actions for ${series.title}`}
              onClick={() => {
                setSnoozeMenuOpen(false);
                setMoreMenuOpen((v) => !v);
              }}
              className="pr-btn p-1 text-xs cursor-pointer"
              title="More actions"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>

            {moreMenuOpen && (
              <div
                className="absolute right-0 top-full mt-1 w-56 rounded-md shadow-xl border z-50 py-1 text-xs"
                style={{ backgroundColor: 'var(--pr-dropdown-bg)', borderColor: 'var(--pr-border)' }}
              >
                {isReminder && (
                  <button
                    type="button"
                    onClick={() => void handleNotifyNow()}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    <BellRing className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
                    <span>Notify now</span>
                  </button>
                )}

                {isReminder && actionable && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleDismissOccurrence(actionable)}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Dismiss current notification</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSkipOccurrence(actionable)}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      <span>Skip next occurrence</span>
                    </button>
                  </>
                )}

                {isTaskLinkedReminder && (
                  <>
                    <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        void handleTogglePrimaryCheckbox();
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      {isActionableCompleted ? (
                        <RotateCcw className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      )}
                      <span>{isActionableCompleted ? 'Reopen task' : 'Complete task'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        navigate('planner', {
                          entityId: series.linkedTaskId || undefined,
                          label: series.linkedTaskTitle || series.title,
                        });
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>View linked task</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUnlinkTask()}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5 text-amber-500" />
                      <span>Remove task association</span>
                    </button>
                  </>
                )}

                {isOrdinaryReminder && (
                  <>
                    <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                    <button
                      type="button"
                      onClick={() => void handleLinkTask()}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Add to Tasks</span>
                    </button>
                  </>
                )}

                <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />

                {series.isRecurring && actionable && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onEditSeries(series, 'occurrence', actionable.occurrenceKey);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit this occurrence only</span>
                  </button>
                )}

                {series.isRecurring && isReminder && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onEditSeries(series, 'future', actionable?.occurrenceKey);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit this & future</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onEditSeries(series, 'series');
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{series.isRecurring ? 'Edit entire series' : 'Edit'}</span>
                </button>

                {actionable && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onRescheduleOccurrence(series, actionable);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>Reschedule occurrence</span>
                  </button>
                )}

                {series.isRecurring && (
                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    {series.paused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-amber-500" />}
                    <span>{series.paused ? 'Resume series' : 'Pause series'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleDuplicate()}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Duplicate</span>
                </button>

                <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />

                {series.isRecurring && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteOrEndSeries('future')}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] flex items-center gap-2 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5 text-amber-500" />
                    <span>End recurrence from today</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleDeleteOrEndSeries('series')}
                  className="w-full text-left px-3 py-1.5 hover:bg-red-500/10 text-red-500 flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{series.isRecurring ? 'Delete entire series' : 'Move to Recycle Bin'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* EXPANDABLE DRAWER: Notification History (ordinary reminders) OR Task Occurrences & Progress (tasks / task-linked reminders) */}
      {expanded && (
        <div
          className="border-t px-3.5 py-3 space-y-3"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 flex-wrap">
              {occFilters.map((f) => {
                const active = !occDate && occFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setOccDate('');
                      setOccFilter(f.id);
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'pr-btn-accent'
                        : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)]'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              <Calendar className="w-3 h-3 text-[var(--pr-text-secondary)]" />
              <input
                type="date"
                value={occDate}
                onChange={(e) => setOccDate(e.target.value)}
                aria-label="Inspect schedule for date"
                className="pr-input px-1.5 py-0.5 text-[11px]"
              />
              {occDate && (
                <button
                  type="button"
                  onClick={() => setOccDate('')}
                  className="pr-btn p-0.5"
                  title="Clear date filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {occLoading && occItems.length === 0 ? (
            <p className="text-xs py-2 text-[var(--pr-text-secondary)]">Loading...</p>
          ) : occItems.length === 0 ? (
            <p className="text-xs py-2 text-[var(--pr-text-secondary)]">
              {isOrdinaryReminder
                ? 'No notifications match this filter.'
                : 'No occurrences match this filter.'}
            </p>
          ) : (
            <div className="space-y-1">
              {occItems.map((occ) => {
                const isDone = supportsTaskCompletion && occ.status === 'completed';
                const isDelivered = occ.status === 'delivered';
                const isMissed = occ.status === 'missed';
                const isDeliveryFailed = occ.status === 'delivery_failed';
                const isSkipped = occ.status === 'skipped';
                const isDismissed = occ.status === 'dismissed';
                const isSnoozed = occ.status === 'snoozed';
                const isClosed = isDone || isSkipped || isDismissed || (isOrdinaryReminder && isDelivered);
                const effDate = occ.effectiveDate || occ.scheduledDate;
                const effTime = occ.effectiveTime || occ.scheduledTime;
                const dateTimeLabel =
                  effDate === todayStr
                    ? formatTimeDisplay(effTime, timeFormat)
                    : `${effDate} · ${formatTimeDisplay(effTime, timeFormat)}`;

                const deliveredTimeStr =
                  'deliveredAt' in occ ? formatShortIsoTime(occ.deliveredAt, timeFormat) : null;
                const snoozedTargetStr = formatShortIsoTime(occ.snoozedUntil, timeFormat);

                const occStateText = (() => {
                  if (isDone) return 'Completed';
                  if (supportsTaskCompletion && occ.isOverdue) return 'Overdue';
                  if (isDelivered) return deliveredTimeStr ? `Delivered (${deliveredTimeStr})` : 'Delivered';
                  if (isMissed) return 'Missed';
                  if (isDeliveryFailed) return 'Delivery failed';
                  if (isSnoozed) return snoozedTargetStr ? `Snoozed until ${snoozedTargetStr}` : 'Snoozed';
                  if (isSkipped) return 'Skipped';
                  if (isDismissed) return 'Dismissed';
                  if (occ.status === 'rescheduled') return 'Rescheduled';
                  return 'Scheduled';
                })();

                return (
                  <div
                    key={occ.occurrenceKey}
                    className={`px-2.5 py-1.5 rounded border flex flex-wrap items-center justify-between gap-2 text-xs ${
                      isDone
                        ? 'opacity-70 bg-[var(--pr-panel-bg)] border-[var(--pr-border)]'
                        : supportsTaskCompletion && occ.isOverdue
                        ? 'border-red-500/35 bg-red-500/[0.04]'
                        : isMissed || isDeliveryFailed
                        ? 'border-amber-500/35 bg-amber-500/[0.04]'
                        : 'bg-[var(--pr-panel-bg)] border-[var(--pr-border)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isOrdinaryReminder ? (
                        <span className="shrink-0" aria-hidden="true">
                          {isDelivered ? (
                            <BellRing className="w-3.5 h-3.5 text-emerald-500" />
                          ) : isMissed || isDeliveryFailed ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                          ) : isSnoozed ? (
                            <Clock className="w-3.5 h-3.5 text-amber-500" />
                          ) : isSkipped ? (
                            <SkipForward className="w-3.5 h-3.5 text-slate-400" />
                          ) : isDismissed ? (
                            <XCircle className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <Bell className="w-3.5 h-3.5 text-[var(--pr-text-secondary)]" />
                          )}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleCompleteOccurrence(occ)}
                          title={isDone ? 'Reopen task occurrence' : 'Complete task occurrence'}
                          className="shrink-0 cursor-pointer"
                        >
                          {isDone ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500 stroke-[2.5]" />
                          ) : occ.isOverdue ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-500" />
                          ) : isSnoozed ? (
                            <Clock className="w-3.5 h-3.5 text-amber-500" />
                          ) : isSkipped ? (
                            <SkipForward className="w-3.5 h-3.5 text-slate-400" />
                          ) : isDismissed ? (
                            <XCircle className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <span className="inline-block w-3.5 h-3.5 rounded border border-[var(--pr-border)] hover:border-[var(--pr-accent)]" />
                          )}
                        </button>
                      )}

                      <span className={`font-mono-tabular font-medium ${isDone ? 'line-through' : ''}`}>
                        {dateTimeLabel}
                      </span>
                      <span className="text-[var(--pr-text-secondary)]">—</span>
                      <span
                        className={`text-[11px] font-medium ${
                          isDone || isDelivered
                            ? 'text-emerald-500'
                            : supportsTaskCompletion && occ.isOverdue
                            ? 'text-red-500'
                            : isSnoozed || isMissed || isDeliveryFailed
                            ? 'text-amber-500'
                            : 'text-[var(--pr-text-secondary)]'
                        }`}
                      >
                        {occStateText}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 relative">
                      {supportsTaskCompletion && (
                        <button
                          type="button"
                          onClick={() => void handleCompleteOccurrence(occ)}
                          className="pr-btn px-1.5 py-0.5 text-[11px] flex items-center gap-1 cursor-pointer"
                          title={isDone ? 'Reopen' : 'Complete'}
                        >
                          {isDone ? <RotateCcw className="w-3 h-3" /> : <Check className="w-3 h-3 text-emerald-500" />}
                          {!compact && <span>{isDone ? 'Reopen' : 'Done'}</span>}
                        </button>
                      )}

                      {!isClosed && (
                        <>
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setOccSnoozeKey((cur) => (cur === occ.occurrenceKey ? null : occ.occurrenceKey))
                              }
                              className="pr-btn px-1.5 py-0.5 text-[11px] flex items-center gap-1 cursor-pointer"
                              title="Snooze this occurrence"
                            >
                              <Clock className="w-3 h-3 text-amber-500" />
                              {!compact && <span>Snooze</span>}
                            </button>
                            {occSnoozeKey === occ.occurrenceKey && (
                              <div
                                className="absolute right-0 top-full mt-1 w-28 rounded-md shadow-lg border z-50 py-1 text-[11px]"
                                style={{ backgroundColor: 'var(--pr-dropdown-bg)', borderColor: 'var(--pr-border)' }}
                              >
                                {[
                                  { label: '10 min', min: 10 },
                                  { label: '30 min', min: 30 },
                                  { label: '1 hour', min: 60 },
                                  { label: '3 hours', min: 180 },
                                ].map((p) => (
                                  <button
                                    key={p.min}
                                    type="button"
                                    onClick={() => void handleSnoozeOccurrence(occ.occurrenceKey, p.min)}
                                    className="w-full text-left px-2.5 py-1 hover:bg-[var(--pr-panel-alt-bg)] cursor-pointer"
                                  >
                                    {p.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => onRescheduleOccurrence(series, occ)}
                            className="pr-btn px-1.5 py-0.5 text-[11px] cursor-pointer"
                            title="Reschedule this occurrence"
                          >
                            Reschedule
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleSkipOccurrence(occ)}
                            className="pr-btn px-1.5 py-0.5 text-[11px] cursor-pointer"
                            title="Skip this occurrence"
                          >
                            Skip
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDismissOccurrence(occ)}
                            className="pr-btn px-1.5 py-0.5 text-[11px] cursor-pointer"
                            title="Dismiss this notification"
                          >
                            Dismiss
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeleteOccurrence(occ)}
                        className="pr-btn p-1 text-red-500 hover:bg-red-500/10 cursor-pointer"
                        title="Delete this occurrence"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {occHasMore && (
                <div className="pt-1 flex items-center justify-between text-[11px]">
                  <span className="text-[var(--pr-text-secondary)]">
                    Showing {occItems.length} of {occTotal}
                  </span>
                  <button
                    type="button"
                    disabled={occLoading}
                    onClick={() => void loadOccurrencesPage(occItems.length, true)}
                    className="pr-btn px-2.5 py-1 text-[11px] cursor-pointer"
                  >
                    {occLoading ? 'Loading...' : 'Load more'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Drawer Footer: strictly notification metrics for ordinary reminders, task progress & streaks for tasks / task-linked reminders */}
          <div
            className="pt-2 border-t flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--pr-text-secondary)] font-mono-tabular"
            style={{ borderColor: 'var(--pr-border)' }}
          >
            {isOrdinaryReminder ? (
              <>
                <span>Delivered: {series.stats.totalDelivered || 0}</span>
                <span>Snoozed: {series.stats.snoozedCount}</span>
                <span>Missed: {series.stats.missedCount}</span>
                <span>Skipped: {series.stats.skippedCount}</span>
                <span>Dismissed: {series.stats.dismissedCount}</span>
              </>
            ) : (
              <>
                <span>
                  Week: {series.stats.weeklyPct}% ({series.stats.weeklyCompleted}/{series.stats.weeklyScheduled})
                </span>
                <span>
                  Month: {series.stats.monthlyPct}% ({series.stats.monthlyCompleted}/{series.stats.monthlyScheduled})
                </span>
                <span>
                  Streak: {series.stats.currentStreak}d (Best {series.stats.longestStreak}d)
                </span>
                <span>Completed: {series.stats.totalCompleted}</span>
                <span>Missed: {series.stats.missedCount}</span>
                <span>Skipped: {series.stats.skippedCount}</span>
                <span>Dismissed: {series.stats.dismissedCount}</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

