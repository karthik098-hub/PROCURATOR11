import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  Check,
  Clock,
  Download,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import { useProcurator } from '../context/ProcuratorContext';
import {
  MIN_INTERVAL_MINUTES,
  previewNextOccurrences,
  REMINDER_DEFAULT_CATEGORIES,
} from '../../shared/reminderEngine';
import { todayLocalDate, formatTimeDisplay } from '../../shared/domainLogic';
import type {
  ReminderItem,
  ReminderMissedPolicy,
  ReminderOccurrenceItem,
  ReminderPriority,
  ReminderRecurrenceMode,
  ReminderRecurrenceConfig,
  ReminderNotificationConfig,
  ReminderSeriesSummary,
  TaskItem,
} from '../../shared/types';
import { api, downloadAuthorizedFile } from '../api';
import {
  RecurringSeriesBar,
  type UnifiedOccurrenceItem,
  type UnifiedSeriesSummary,
} from '../components/RecurringSeriesBar';

type ReminderViewTab =
  | 'today'
  | 'upcoming'
  | 'recurring'
  | 'snoozed'
  | 'paused'
  | 'history'
  | 'missed'
  | 'overdue_tasks'
  | 'completed_tasks'
  | 'all'
  | 'calendar';

interface SeriesCounts {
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

const DEFAULT_COUNTS: SeriesCounts = {
  today: 0,
  upcoming: 0,
  overdue: 0,
  recurring: 0,
  snoozed: 0,
  completed: 0,
  missed: 0,
  history: 0,
  paused: 0,
  all: 0,
};

export const RemindersModule: React.FC = () => {
  const { toast, bumpDataRevision, dataRevision, activeEntityId, preferences } = useProcurator();
  const timeFormat = preferences.timeFormat || '12h';

  const [activeTab, setActiveTab] = useState<ReminderViewTab>('today');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'time_asc' | 'time_desc' | 'priority' | 'title'>('time_asc');
  const [focusedSeriesId, setFocusedSeriesId] = useState<string | null>(null);

  const [seriesList, setSeriesList] = useState<ReminderSeriesSummary[]>([]);
  const [counts, setCounts] = useState<SeriesCounts>(DEFAULT_COUNTS);
  const [calendarOccurrences, setCalendarOccurrences] = useState<ReminderOccurrenceItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Month Calendar View State
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date();
    return { year: today.getFullYear(), month: today.getMonth() };
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(todayLocalDate());

  // Create / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<ReminderItem | null>(null);
  const [editScope, setEditScope] = useState<'series' | 'future' | 'occurrence'>('series');
  const [editOccurrenceKey, setEditOccurrenceKey] = useState<string | undefined>(undefined);

  // Form Fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('general');
  const [color, setColor] = useState('#3B82F6');
  const [priority, setPriority] = useState<ReminderPriority>('normal');
  const [date, setDate] = useState(todayLocalDate());
  const [time, setTime] = useState('09:00');
  const [recurrence, setRecurrence] = useState<ReminderRecurrenceMode>('once');
  const [intervalValue, setIntervalValue] = useState(2);
  const [intervalHours, setIntervalHours] = useState(1);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [activeStartHour, setActiveStartHour] = useState(8);
  const [activeEndHour, setActiveEndHour] = useState(22);
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [multipleTimesStr, setMultipleTimesStr] = useState('09:00, 14:00, 20:00');
  const [dayOfMonth, setDayOfMonth] = useState(15);
  const [repeatEndType, setRepeatEndType] = useState<'never' | 'on_date' | 'after_count'>('never');
  const [repeatEndDate, setRepeatEndDate] = useState('');
  const [repeatEndCount, setRepeatEndCount] = useState(10);
  const [advanceMinutes, setAdvanceMinutes] = useState(0);
  const [missedPolicy, setMissedPolicy] = useState<ReminderMissedPolicy>('mark_missed');
  const [preciseTiming, setPreciseTiming] = useState(false);

  // Opt-in Add to Tasks state (default OFF — ordinary reminders are strictly notification-only)
  const [addToTasks, setAddToTasks] = useState(false);
  const [taskLinkMode, setTaskLinkMode] = useState<'create' | 'existing'>('create');
  const [existingTaskId, setExistingTaskId] = useState('');
  const [availableTasks, setAvailableTasks] = useState<TaskItem[]>([]);

  // Standalone Link-to-Task modal triggered from any ordinary reminder's More menu
  const [linkTaskModalTarget, setLinkTaskModalTarget] = useState<ReminderSeriesSummary | null>(null);
  const [linkModalMode, setLinkModalMode] = useState<'create' | 'existing'>('create');
  const [linkModalTaskId, setLinkModalTaskId] = useState('');

  // Scope deletion modal state
  const [deleteTarget, setDeleteTarget] = useState<{
    reminderId: string;
    title: string;
    isRecurring: boolean;
    defaultScope?: 'future' | 'series';
  } | null>(null);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<{
    reminderId: string;
    title: string;
    occurrenceKey: string;
    currentDate: string;
    currentTime: string;
  } | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(todayLocalDate());
  const [rescheduleTime, setRescheduleTime] = useState('09:00');

  const todayDateStr = todayLocalDate();

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === 'calendar') {
        const monthStart = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}-01`;
        const nextM = calendarMonth.month === 11 ? 0 : calendarMonth.month + 1;
        const nextY = calendarMonth.month === 11 ? calendarMonth.year + 1 : calendarMonth.year;
        const lastDay = new Date(nextY, nextM, 0).getDate();
        const monthEnd = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        const [seriesRes, occRes] = await Promise.all([
          api.get<{ series: ReminderSeriesSummary[]; counts: SeriesCounts }>('/api/reminders/series?view=all'),
          api.get<ReminderOccurrenceItem[]>(
            `/api/reminders/occurrences?startDate=${encodeURIComponent(monthStart)}&endDate=${encodeURIComponent(monthEnd)}&limit=2000`
          ),
        ]);
        setCounts(seriesRes.counts);
        setSeriesList(seriesRes.series);
        setCalendarOccurrences(occRes);
      } else {
        const params = new URLSearchParams();
        params.set('view', activeTab);
        if (categoryFilter !== 'all') params.set('category', categoryFilter);
        if (priorityFilter !== 'all') params.set('priority', priorityFilter);
        if (search.trim()) params.set('search', search.trim());
        params.set('sortBy', sortBy);
        const seriesRes = await api.get<{ series: ReminderSeriesSummary[]; counts: SeriesCounts }>(
          `/api/reminders/series?${params.toString()}`
        );
        setSeriesList(seriesRes.series);
        setCounts(seriesRes.counts);
      }
    } catch (err: any) {
      toast(err?.message || 'Failed to load reminders', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeTab, categoryFilter, priorityFilter, search, sortBy, calendarMonth, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  // Focus specific series when navigated via Search, Quick Access, or Calendar
  useEffect(() => {
    if (!activeEntityId) return;
    setFocusedSeriesId(activeEntityId);
    setActiveTab('all');
  }, [activeEntityId]);

  const loadAvailableTasks = useCallback(async () => {
    try {
      const list = await api.get<TaskItem[]>('/api/tasks');
      setAvailableTasks(list);
    } catch {
      // non-fatal
    }
  }, []);

  const openCreateModal = (initialDate?: string) => {
    setEditingSeries(null);
    setEditScope('series');
    setEditOccurrenceKey(undefined);
    setTitle('');
    setDescription('');
    setCategory('general');
    setColor('#3B82F6');
    setPriority('normal');
    setDate(initialDate || todayLocalDate());
    setTime('09:00');
    setRecurrence('once');
    setIntervalValue(2);
    setIntervalHours(1);
    setIntervalMinutes(30);
    setActiveStartHour(8);
    setActiveEndHour(22);
    setSelectedWeekdays([1, 2, 3, 4, 5]);
    setMultipleTimesStr('09:00, 14:00, 20:00');
    setDayOfMonth(Number((initialDate || todayLocalDate()).slice(8, 10)) || 15);
    setRepeatEndType('never');
    setRepeatEndDate('');
    setRepeatEndCount(10);
    setAdvanceMinutes(0);
    setMissedPolicy('mark_missed');
    setPreciseTiming(false);
    setAddToTasks(false);
    setTaskLinkMode('create');
    setExistingTaskId('');
    void loadAvailableTasks();
    setModalOpen(true);
  };

  const openEditModal = (
    rem: ReminderItem,
    scope: 'series' | 'future' | 'occurrence' = 'series',
    occurrenceKey?: string
  ) => {
    setEditingSeries(rem);
    setEditScope(scope);
    setEditOccurrenceKey(occurrenceKey);
    setTitle(rem.title);
    setDescription(rem.description || '');
    setCategory(rem.category || 'general');
    setColor(rem.color || '#3B82F6');
    setPriority(rem.priority || 'normal');
    if (scope === 'occurrence' && occurrenceKey) {
      const [occD, occT] = occurrenceKey.split('T');
      setDate(occD || rem.date);
      setTime(occT || rem.time);
    } else {
      setDate(rem.date);
      setTime(rem.time);
    }
    setRecurrence(rem.recurrence);
    const recCfg = rem.recurrenceConfig;
    const iv = recCfg?.intervalValue ?? rem.intervalHours ?? 1;
    setIntervalValue(iv);
    setIntervalHours(recCfg?.intervalValue ?? rem.intervalHours ?? 1);
    setActiveStartHour(rem.activeStartHour ?? 8);
    setActiveEndHour(rem.activeEndHour ?? 22);
    setIntervalMinutes(recCfg?.intervalValue ?? recCfg?.intervalMinutes ?? 30);
    const wd = recCfg?.weekdays || recCfg?.selectedWeekdays;
    setSelectedWeekdays(wd && wd.length > 0 ? wd : [1, 2, 3, 4, 5]);
    const dt = recCfg?.dailyTimes || recCfg?.timesPerDay;
    setMultipleTimesStr(dt && dt.length > 0 ? dt.join(', ') : '09:00, 14:00, 20:00');
    setDayOfMonth(recCfg?.dayOfMonth ?? (Number(rem.date.slice(8, 10)) || 1));
    setRepeatEndType(rem.repeatEndType || 'never');
    setRepeatEndDate(rem.repeatEndDate || '');
    setRepeatEndCount(rem.repeatEndCount || 10);
    const adv = rem.notificationConfig?.advanceMinutes;
    setAdvanceMinutes(Array.isArray(adv) ? adv[0] || 0 : typeof adv === 'number' ? adv : 0);
    setMissedPolicy(rem.missedPolicy || 'mark_missed');
    setPreciseTiming(Boolean(rem.notificationConfig?.preciseTiming));
    const currentlyLinked = Boolean(rem.isTaskLinked || rem.linkedTaskId);
    setAddToTasks(currentlyLinked);
    setTaskLinkMode(currentlyLinked && rem.linkedTaskId ? 'existing' : 'create');
    setExistingTaskId(rem.linkedTaskId || '');
    void loadAvailableTasks();
    setModalOpen(true);
  };

  // Live Recurrence Preview (Next 5 occurrences)
  const previewOccurrences = useMemo(() => {
    const parsedTimes = multipleTimesStr
      .split(',')
      .map((t) => t.trim())
      .filter((t) => /^\d{2}:\d{2}$/.test(t));

    const effectiveIntervalVal =
      recurrence === 'interval_minutes'
        ? intervalMinutes
        : recurrence === 'interval_hours' || recurrence === 'hourly_daily'
        ? intervalHours
        : intervalValue;

    const candidate: Partial<ReminderItem> = {
      date,
      time,
      recurrence,
      intervalHours: recurrence === 'interval_hours' || recurrence === 'hourly_daily' ? intervalHours : 1,
      activeStartHour,
      activeEndHour,
      repeatEndType,
      repeatEndDate: repeatEndDate || null,
      repeatEndCount: repeatEndType === 'after_count' ? repeatEndCount : null,
      recurrenceConfig: {
        mode: recurrence,
        intervalValue: effectiveIntervalVal,
        weekdays:
          recurrence === 'selected_weekdays' || recurrence === 'every_n_weeks'
            ? selectedWeekdays
            : undefined,
        dailyTimes: parsedTimes.length > 0 ? parsedTimes : undefined,
        dayOfMonth: recurrence === 'every_n_months' ? dayOfMonth : undefined,
        monthMode: recurrence === 'every_n_months' ? 'day_of_month' : undefined,
      },
    };
    return previewNextOccurrences(candidate, 5, `${date}T${time}:00`);
  }, [
    date,
    time,
    recurrence,
    intervalValue,
    intervalHours,
    intervalMinutes,
    activeStartHour,
    activeEndHour,
    selectedWeekdays,
    multipleTimesStr,
    dayOfMonth,
    repeatEndType,
    repeatEndDate,
    repeatEndCount,
  ]);

  const handleSaveReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast('Title is required', 'warning');
      return;
    }

    if (editingSeries && editScope === 'occurrence' && editOccurrenceKey) {
      try {
        await api.put(`/api/reminders/${editingSeries.id}`, {
          scope: 'occurrence',
          occurrenceKey: editOccurrenceKey,
          date,
          time,
        });
        toast('Updated this occurrence only', 'success');
        setModalOpen(false);
        await loadData();
        bumpDataRevision();
      } catch (err: any) {
        toast(err?.message || 'Failed to update occurrence', 'error');
      }
      return;
    }

    const dailyTimes =
      recurrence === 'multiple_daily_times'
        ? multipleTimesStr
            .split(',')
            .map((t) => t.trim())
            .filter((t) => /^\d{2}:\d{2}$/.test(t))
        : undefined;

    const effectiveIntervalVal =
      recurrence === 'interval_minutes'
        ? intervalMinutes
        : recurrence === 'interval_hours' || recurrence === 'hourly_daily'
        ? intervalHours
        : intervalValue;

    const recurrenceConfig: ReminderRecurrenceConfig = {
      mode: recurrence,
      intervalValue:
        recurrence === 'interval_minutes' ||
        recurrence === 'interval_hours' ||
        recurrence === 'hourly_daily' ||
        recurrence === 'every_n_days' ||
        recurrence === 'every_n_weeks' ||
        recurrence === 'every_n_months' ||
        recurrence === 'every_n_years'
          ? effectiveIntervalVal
          : undefined,
      weekdays:
        recurrence === 'selected_weekdays' || recurrence === 'every_n_weeks'
          ? selectedWeekdays
          : undefined,
      dailyTimes,
      monthMode: recurrence === 'every_n_months' ? 'day_of_month' : undefined,
      dayOfMonth: recurrence === 'every_n_months' ? dayOfMonth : undefined,
    };

    const notificationConfig: ReminderNotificationConfig = {
      advanceMinutes: advanceMinutes > 0 ? [advanceMinutes] : [],
      soundEnabled: true,
      persistentNotification: priority === 'urgent',
      preciseTiming,
    };

    const payload: Record<string, unknown> = {
      title: title.trim(),
      description: description.trim(),
      category: category.trim() || 'general',
      color,
      priority,
      date,
      time,
      recurrence,
      intervalHours: recurrence === 'interval_hours' || recurrence === 'hourly_daily' ? intervalHours : 1,
      activeStartHour,
      activeEndHour,
      recurrenceConfig,
      repeatEndType,
      repeatEndDate: repeatEndType === 'on_date' ? repeatEndDate : null,
      repeatEndCount: repeatEndType === 'after_count' ? Number(repeatEndCount) : null,
      notificationConfig,
      missedPolicy,
      addToTasks,
    };

    if (addToTasks && taskLinkMode === 'existing') {
      if (!existingTaskId) {
        toast('Please choose an existing task to link, or switch to creating a new task.', 'warning');
        return;
      }
      payload.existingTaskId = existingTaskId;
    }

    if (editingSeries && editScope === 'future') {
      payload.scope = 'future';
      payload.fromDate = (editOccurrenceKey ? editOccurrenceKey.split('T')[0] : '') || todayDateStr;
    }

    try {
      if (editingSeries) {
        await api.put(`/api/reminders/${editingSeries.id}`, payload);
        toast(editScope === 'future' ? 'Updated future occurrences' : 'Reminder updated', 'success');
      } else {
        await api.post('/api/reminders', payload);
        toast(addToTasks ? 'Reminder scheduled and linked to Tasks' : 'Notification reminder scheduled', 'success');
      }
      setModalOpen(false);
      await loadData();
      bumpDataRevision();
    } catch (err: any) {
      toast(err?.message || 'Failed to save reminder', 'error');
    }
  };

  const handleConfirmLinkModal = async () => {
    if (!linkTaskModalTarget) return;
    if (linkModalMode === 'existing' && !linkModalTaskId) {
      toast('Select a task to link', 'warning');
      return;
    }
    try {
      await api.post(`/api/reminders/${linkTaskModalTarget.id}/link-task`, {
        taskId: linkModalMode === 'existing' ? linkModalTaskId : undefined,
        createTask: linkModalMode === 'create',
      });
      toast(
        linkModalMode === 'create'
          ? `Created and linked task for "${linkTaskModalTarget.title}"`
          : `Linked "${linkTaskModalTarget.title}" to existing task`,
        'success'
      );
      setLinkTaskModalTarget(null);
      await loadData();
      bumpDataRevision();
    } catch (err: any) {
      toast(err?.message || 'Failed to link reminder to task', 'error');
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget) return;
    try {
      await api.post(`/api/reminders/${rescheduleTarget.reminderId}/reschedule`, {
        occurrenceKey: rescheduleTarget.occurrenceKey,
        newDate: rescheduleDate,
        newTime: rescheduleTime,
      });
      toast('Occurrence rescheduled', 'success');
      setRescheduleTarget(null);
      await loadData();
      bumpDataRevision();
    } catch {
      toast('Failed to reschedule occurrence', 'error');
    }
  };

  const executeDeleteScope = async (scope: 'future' | 'series') => {
    if (!deleteTarget) return;
    try {
      if (scope === 'future') {
        await api.del(`/api/reminders/${deleteTarget.reminderId}?scope=future&fromDate=${todayLocalDate()}`);
        toast('Ended repeating series from today', 'info');
      } else {
        await api.del(`/api/reminders/${deleteTarget.reminderId}?scope=series`);
        toast('Reminder series moved to Recycle Bin', 'info');
      }
      setDeleteTarget(null);
      await loadData();
      bumpDataRevision();
    } catch {
      toast('Failed to delete reminder', 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      await downloadAuthorizedFile('/api/reminders/export/csv', `Procurator-Reminders-${todayLocalDate()}.csv`);
      toast('Exported Reminders CSV', 'success');
    } catch {
      toast('Failed to export Reminders CSV', 'error');
    }
  };

  const handlePrevMonth = () => {
    setCalendarMonth((cur) => (cur.month === 0 ? { year: cur.year - 1, month: 11 } : { year: cur.year, month: cur.month - 1 }));
  };

  const handleNextMonth = () => {
    setCalendarMonth((cur) => (cur.month === 11 ? { year: cur.year + 1, month: 0 } : { year: cur.year, month: cur.month + 1 }));
  };

  const calendarDays = useMemo(() => {
    const { year, month } = calendarMonth;
    const firstDay = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const days: Array<{ dayNumber: number; dateStr: string; isCurrentMonth: boolean }> = [];

    const prevMonthDays = new Date(year, month, 0).getDate();
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const m = month === 0 ? 12 : month;
      const y = month === 0 ? year - 1 : year;
      days.push({ dayNumber: d, dateStr: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, isCurrentMonth: false });
    }
    for (let d = 1; d <= totalDays; d++) {
      days.push({
        dayNumber: d,
        dateStr: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        isCurrentMonth: true,
      });
    }
    const totalCells = Math.ceil(days.length / 7) * 7;
    let nextDay = 1;
    while (days.length < totalCells) {
      const m = month + 2 > 12 ? 1 : month + 2;
      const y = month + 2 > 12 ? year + 1 : year;
      days.push({
        dayNumber: nextDay,
        dateStr: `${y}-${String(m).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`,
        isCurrentMonth: false,
      });
      nextDay++;
    }
    return days;
  }, [calendarMonth]);

  const selectedDayCalendarOccurrences = useMemo(() => {
    if (!selectedCalendarDate) return [];
    return calendarOccurrences.filter(
      (o) => o.effectiveDate === selectedCalendarDate || o.scheduledDate === selectedCalendarDate
    );
  }, [calendarOccurrences, selectedCalendarDate]);

  const handleCalendarOccToggle = async (occ: ReminderOccurrenceItem) => {
    try {
      await api.post(`/api/reminders/${occ.reminderId}/complete`, {
        occurrenceKey: occ.occurrenceKey,
        completed: occ.status !== 'completed',
      });
      toast(occ.status === 'completed' ? 'Occurrence reopened' : 'Occurrence completed', 'success');
      await loadData();
      bumpDataRevision();
    } catch {
      toast('Failed to update occurrence', 'error');
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden" style={{ backgroundColor: 'var(--pr-app-bg)' }}>
      {/* Top Header */}
      <div
        className="px-6 py-4 border-b flex flex-col gap-3 shrink-0"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', color: 'var(--pr-accent)' }}
            >
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-display font-semibold leading-tight" style={{ color: 'var(--pr-heading)' }}>
                Advanced Reminders
              </h1>
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Unified series tracking, expandable occurrence history, quiet hours & calendar matrix
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
              title="Export all reminder occurrences to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void loadData()}
              className="pr-btn p-1.5 text-xs cursor-pointer"
              title="Refresh reminders"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => openCreateModal()}
              className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5 font-medium shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Reminder</span>
            </button>
          </div>
        </div>

        {/* View Mode Tab Strip — Notification Views separated from Task-Linked Views */}
        <div className="flex items-center gap-1 overflow-x-auto pt-1 border-t shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
          {[
            { id: 'today', label: 'Today', count: counts.today },
            { id: 'upcoming', label: 'Upcoming', count: counts.upcoming },
            { id: 'recurring', label: 'Recurring', count: counts.recurring },
            { id: 'snoozed', label: 'Snoozed', count: counts.snoozed },
            { id: 'paused', label: 'Paused', count: counts.paused },
            { id: 'history', label: 'Notification History', count: counts.history ?? 0 },
            {
              id: 'missed',
              label: 'Missed Notifications',
              count: counts.missed ?? 0,
              alert: (counts.missed ?? 0) > 0,
              alertTone: 'amber',
            },
            { id: 'all', label: 'All Series', count: counts.all },
            { id: 'calendar', label: 'Calendar' },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as ReminderViewTab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'pr-btn-accent'
                    : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                      tab.alert
                        ? 'bg-amber-500 text-white font-bold'
                        : isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}

          <div className="h-4 w-px mx-1 shrink-0" style={{ backgroundColor: 'var(--pr-border)' }} />

          {[
            { id: 'overdue_tasks', label: 'Overdue Tasks', count: counts.overdue, alert: counts.overdue > 0 },
            { id: 'completed_tasks', label: 'Completed Tasks', count: counts.completed },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as ReminderViewTab)}
                title="Applies strictly to reminders explicitly linked to a Task"
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'pr-btn-accent'
                    : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                    tab.alert
                      ? 'bg-red-500 text-white font-bold'
                      : isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter / Search Toolbar */}
      {activeTab !== 'calendar' && (
        <div
          className="px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--pr-text-secondary)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reminders by title, pattern, or note..."
                className="pr-input w-full pl-8 pr-7 py-1 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--pr-text-secondary)]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="pr-input px-2.5 py-1 text-xs"
            >
              <option value="all">All Categories</option>
              {REMINDER_DEFAULT_CATEGORIES.map((c) => (
                <option key={c} value={c.toLowerCase()}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="pr-input px-2.5 py-1 text-xs"
            >
              <option value="all">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Sort:
            </span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="pr-input px-2 py-1 text-xs"
            >
              <option value="time_asc">Next Scheduled (Earliest)</option>
              <option value="time_desc">Next Scheduled (Latest)</option>
              <option value="priority">Priority (Highest)</option>
              <option value="title">Alphabetical (A-Z)</option>
            </select>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {/* CALENDAR MATRIX VIEW (Chronological occurrences linked to parent series) */}
        {activeTab === 'calendar' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={handlePrevMonth} className="pr-btn p-1.5 cursor-pointer">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h2 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                  {new Date(calendarMonth.year, calendarMonth.month).toLocaleString('default', {
                    month: 'long',
                    year: 'numeric',
                  })}
                </h2>
                <button type="button" onClick={handleNextMonth} className="pr-btn p-1.5 cursor-pointer">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {selectedCalendarDate && (
                <div className="flex items-center gap-2 text-xs">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Selected date:</span>
                  <span className="font-mono font-semibold" style={{ color: 'var(--pr-accent)' }}>
                    {selectedCalendarDate}
                  </span>
                  <button
                    type="button"
                    onClick={() => openCreateModal(selectedCalendarDate)}
                    className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add on {selectedCalendarDate}
                  </button>
                </div>
              )}
            </div>

            <div
              className="grid grid-cols-7 gap-1 p-2 rounded-lg border text-xs"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
            >
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <div
                  key={day}
                  className="p-1.5 text-center font-semibold text-[11px] text-[var(--pr-text-secondary)] border-b border-[var(--pr-border)]"
                >
                  {day}
                </div>
              ))}

              {calendarDays.map((cell, idx) => {
                const dayOccs = calendarOccurrences.filter(
                  (o) => o.effectiveDate === cell.dateStr || o.scheduledDate === cell.dateStr
                );
                const isSelected = selectedCalendarDate === cell.dateStr;
                const isToday = cell.dateStr === todayDateStr;

                return (
                  <div
                    key={idx}
                    onClick={() => setSelectedCalendarDate(cell.dateStr)}
                    className={`min-h-[76px] p-1.5 rounded-md border cursor-pointer transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]'
                        : isToday
                        ? 'border-[var(--pr-accent)]/50 bg-[var(--pr-panel-bg)]'
                        : cell.isCurrentMonth
                        ? 'border-transparent hover:border-[var(--pr-border)] bg-[var(--pr-panel-bg)]'
                        : 'border-transparent opacity-30 bg-[var(--pr-panel-alt-bg)]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[11px] font-mono px-1 rounded ${
                          isToday ? 'bg-[var(--pr-accent)] text-white font-bold' : ''
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                      {dayOccs.length > 0 && (
                        <span className="text-[10px] font-mono px-1 rounded-full bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]">
                          {dayOccs.length}
                        </span>
                      )}
                    </div>

                    <div className="space-y-0.5 mt-1 overflow-hidden">
                      {dayOccs.slice(0, 2).map((o) => (
                        <div
                          key={o.occurrenceKey}
                          className={`text-[10px] px-1 py-0.5 rounded truncate font-medium flex items-center gap-1 ${
                            o.status === 'completed' ? 'line-through opacity-60' : ''
                          }`}
                          style={{
                            backgroundColor: `${o.color || '#3B82F6'}18`,
                            color: o.color || '#3B82F6',
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: o.color || '#3B82F6' }}
                          />
                          <span className="truncate">
                            {formatTimeDisplay(o.effectiveTime || o.scheduledTime, timeFormat)} {o.title}
                          </span>
                        </div>
                      ))}
                      {dayOccs.length > 2 && (
                        <span className="text-[9px] text-[var(--pr-text-secondary)] block text-right">
                          +{dayOccs.length - 2} more
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Selected Calendar Date Chronological Occurrences */}
            {selectedCalendarDate && (
              <div
                className="rounded-lg border p-4 space-y-2.5"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--pr-text-secondary)]">
                    Scheduled on {selectedCalendarDate} ({selectedDayCalendarOccurrences.length})
                  </h3>
                </div>
                {selectedDayCalendarOccurrences.length === 0 ? (
                  <p className="text-xs text-[var(--pr-text-secondary)]">
                    No reminder occurrences scheduled on {selectedCalendarDate}.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedDayCalendarOccurrences.map((occ) => (
                      <div
                        key={`${occ.reminderId}::${occ.occurrenceKey}`}
                        className="px-3 py-2 rounded border flex flex-wrap items-center justify-between gap-2 text-xs"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {occ.isTaskLinked ? (
                            <button
                              type="button"
                              onClick={() => void handleCalendarOccToggle(occ)}
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                                occ.status === 'completed'
                                  ? 'bg-emerald-500 border-emerald-500 text-white'
                                  : 'border-[var(--pr-border)]'
                              }`}
                              title={occ.status === 'completed' ? 'Reopen linked task' : 'Complete linked task'}
                            >
                              {occ.status === 'completed' && <Check className="w-3 h-3 stroke-[3]" />}
                            </button>
                          ) : (
                            <Bell className="w-3.5 h-3.5 shrink-0" style={{ color: occ.color || 'var(--pr-accent)' }} />
                          )}
                          <span className="font-mono font-semibold" style={{ color: 'var(--pr-accent)' }}>
                            {formatTimeDisplay(occ.effectiveTime || occ.scheduledTime, timeFormat)}
                          </span>
                          <span className={`font-medium truncate ${occ.isTaskLinked && occ.status === 'completed' ? 'line-through opacity-65' : ''}`}>
                            {occ.title}
                          </span>
                          {occ.isRecurring && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-500/15 text-indigo-400">
                              {occ.recurrenceSummary}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setRescheduleTarget({
                                reminderId: occ.reminderId,
                                title: occ.title,
                                occurrenceKey: occ.occurrenceKey,
                                currentDate: occ.effectiveDate,
                                currentTime: occ.effectiveTime,
                              });
                              setRescheduleDate(occ.effectiveDate);
                              setRescheduleTime(occ.effectiveTime);
                            }}
                            className="pr-btn px-2 py-0.5 text-[11px] cursor-pointer"
                          >
                            Reschedule
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFocusedSeriesId(occ.reminderId);
                              setActiveTab('all');
                            }}
                            className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" /> Open Series
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* UNIFIED SINGLE-BAR SERIES LIST VIEW (All list tabs) */}
        {activeTab !== 'calendar' && (
          <div className="space-y-2.5" data-testid="reminders-series-list">
            {seriesList.length === 0 ? (
              <div className="p-8 text-center rounded-lg border border-dashed border-[var(--pr-border)] space-y-2">
                <Bell className="w-8 h-8 mx-auto text-[var(--pr-text-secondary)] opacity-50" />
                <p className="text-xs font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                  {activeTab === 'overdue_tasks' || activeTab === 'completed_tasks'
                    ? 'No task-linked reminders match this view. Ordinary notification reminders never appear here.'
                    : 'No reminders found for this view.'}
                </p>
                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="pr-btn-accent px-3 py-1 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Schedule reminder</span>
                </button>
              </div>
            ) : (
              seriesList.map((series) => (
                <RecurringSeriesBar
                  key={series.id}
                  series={series}
                  defaultExpanded={focusedSeriesId === series.id}
                  onRefresh={loadData}
                  onEditSeries={(s: UnifiedSeriesSummary, scope, occKey) => {
                    if (s.seriesType === 'reminder') {
                      openEditModal(s.reminder, scope, occKey);
                    }
                  }}
                  onRequestLinkTask={(s) => {
                    setLinkTaskModalTarget(s);
                    setLinkModalMode('create');
                    setLinkModalTaskId('');
                    void loadAvailableTasks();
                  }}
                  onRescheduleOccurrence={(s: UnifiedSeriesSummary, occ: UnifiedOccurrenceItem) => {
                    setRescheduleTarget({
                      reminderId: s.id,
                      title: s.title,
                      occurrenceKey: occ.occurrenceKey,
                      currentDate: occ.effectiveDate || occ.scheduledDate,
                      currentTime: occ.effectiveTime || occ.scheduledTime,
                    });
                    setRescheduleDate(occ.effectiveDate || occ.scheduledDate);
                    setRescheduleTime(occ.effectiveTime || occ.scheduledTime);
                  }}
                  onRequestDeleteSeries={(s, scope) => {
                    if (scope === 'future') {
                      setDeleteTarget({
                        reminderId: s.id,
                        title: s.title,
                        isRecurring: s.isRecurring,
                        defaultScope: 'future',
                      });
                    } else {
                      setDeleteTarget({
                        reminderId: s.id,
                        title: s.title,
                        isRecurring: s.isRecurring,
                        defaultScope: 'series',
                      });
                    }
                  }}
                />
              ))
            )}
          </div>
        )}
      </div>

      {/* CREATE / EDIT REMINDER MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-xl max-h-[90vh] rounded-lg shadow-xl border overflow-hidden flex flex-col"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                  {editingSeries
                    ? editScope === 'occurrence'
                      ? 'Edit Single Occurrence'
                      : editScope === 'future'
                      ? 'Edit This & Future Occurrences'
                      : 'Edit Reminder Series'
                    : 'Schedule New Reminder'}
                </h3>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded hover:bg-[var(--pr-button-hover)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveReminder} className="p-5 space-y-4 overflow-y-auto flex-1">
              {editingSeries && editingSeries.recurrence !== 'once' && (
                <div className="p-2.5 rounded border text-xs flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                  <span className="font-medium" style={{ color: 'var(--pr-text-secondary)' }}>Edit scope:</span>
                  <div className="flex items-center gap-1.5">
                    {editOccurrenceKey && (
                      <button
                        type="button"
                        onClick={() => setEditScope('occurrence')}
                        className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${editScope === 'occurrence' ? 'pr-btn-accent' : 'pr-btn'}`}
                      >
                        This occurrence
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditScope('future')}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${editScope === 'future' ? 'pr-btn-accent' : 'pr-btn'}`}
                    >
                      This & future
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditScope('series')}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${editScope === 'series' ? 'pr-btn-accent' : 'pr-btn'}`}
                    >
                      Entire series
                    </button>
                  </div>
                </div>
              )}

              {editScope === 'occurrence' ? (
                <div className="space-y-3">
                  <p className="text-xs text-[var(--pr-text-secondary)]">
                    Updating date and time for this single occurrence of <strong style={{ color: 'var(--pr-text-primary)' }}>{title}</strong>. Sibling occurrences stay unchanged.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Occurrence Date</label>
                      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="pr-input w-full px-3 py-1.5 text-xs" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Occurrence Time</label>
                      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required className="pr-input w-full px-3 py-1.5 text-xs" />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Title & Description */}
                  <div className="space-y-2">
                    <div>
                      <label className="block text-xs font-medium mb-1">Title *</label>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Drink water, Review Analog Circuits lecture"
                        required
                        className="pr-input w-full px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Description / Notes (optional)</label>
                      <textarea
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Optional details, links, or instructions..."
                        rows={2}
                        className="pr-input w-full px-3 py-1.5 text-xs resize-none"
                      />
                    </div>
                  </div>

                  {/* Category, Color & Priority */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Category</label>
                      <select value={category} onChange={(e) => setCategory(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs">
                        {REMINDER_DEFAULT_CATEGORIES.map((c) => (
                          <option key={c} value={c.toLowerCase()}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">Priority</label>
                      <select
                        value={priority}
                        onChange={(e) => setPriority(e.target.value as ReminderPriority)}
                        className="pr-input w-full px-2 py-1.5 text-xs"
                      >
                        <option value="low">Low</option>
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">Color Tag</label>
                      <div className="flex items-center gap-1.5 pt-1">
                        {['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899'].map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setColor(c)}
                            className={`w-5 h-5 rounded-full transition-transform ${color === c ? 'scale-125 ring-2 ring-offset-1 ring-white' : ''}`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Scheduling: Date & Time */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Start Date</label>
                      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="pr-input w-full px-3 py-1.5 text-xs" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Start Time</label>
                      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required className="pr-input w-full px-3 py-1.5 text-xs" />
                    </div>
                  </div>

                  {/* Recurrence Mode Selector */}
                  <div className="p-3 rounded-lg border space-y-3" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                    <div>
                      <label className="block text-xs font-medium mb-1">Recurrence Pattern</label>
                      <select
                        value={recurrence}
                        onChange={(e) => setRecurrence(e.target.value as ReminderRecurrenceMode)}
                        className="pr-input w-full px-2 py-1.5 text-xs font-medium"
                      >
                        <option value="once">One-time only (No repeat)</option>
                        <option value="daily">Daily</option>
                        <option value="weekdays">Weekdays (Mon–Fri)</option>
                        <option value="weekends">Weekends (Sat–Sun)</option>
                        <option value="selected_weekdays">Selected Days of Week</option>
                        <option value="every_n_days">Every N Days</option>
                        <option value="every_n_weeks">Every N Weeks</option>
                        <option value="every_n_months">Every N Months</option>
                        <option value="every_n_years">Every N Years</option>
                        <option value="interval_hours">Hourly / Interval Hours</option>
                        <option value="interval_minutes">Minute Intervals (e.g. Every 15 min)</option>
                        <option value="multiple_daily_times">Multiple Times Daily</option>
                      </select>
                    </div>

                    {(recurrence === 'selected_weekdays' || recurrence === 'every_n_weeks') && (
                      <div className="space-y-2">
                        {recurrence === 'every_n_weeks' && (
                          <div>
                            <label className="block text-[11px] mb-1">Repeat Every (Weeks)</label>
                            <input
                              type="number"
                              min={1}
                              max={52}
                              value={intervalValue}
                              onChange={(e) => setIntervalValue(Math.max(1, Number(e.target.value)))}
                              className="pr-input w-28 px-2 py-1 text-xs"
                            />
                          </div>
                        )}
                        <div>
                          <label className="block text-[11px] font-medium mb-1.5">Repeat on days:</label>
                          <div className="flex gap-1.5">
                            {[
                              { day: 1, label: 'Mon' },
                              { day: 2, label: 'Tue' },
                              { day: 3, label: 'Wed' },
                              { day: 4, label: 'Thu' },
                              { day: 5, label: 'Fri' },
                              { day: 6, label: 'Sat' },
                              { day: 0, label: 'Sun' },
                            ].map((w) => {
                              const active = selectedWeekdays.includes(w.day);
                              return (
                                <button
                                  key={w.day}
                                  type="button"
                                  onClick={() =>
                                    setSelectedWeekdays((prev) =>
                                      active ? prev.filter((d) => d !== w.day) : [...prev, w.day]
                                    )
                                  }
                                  className={`flex-1 py-1 rounded text-[11px] font-medium border transition-colors ${
                                    active
                                      ? 'bg-[var(--pr-accent)] text-white border-[var(--pr-accent)]'
                                      : 'bg-[var(--pr-panel-bg)] border-[var(--pr-border)] text-[var(--pr-text-secondary)]'
                                  }`}
                                >
                                  {w.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {recurrence === 'every_n_days' && (
                      <div>
                        <label className="block text-[11px] mb-1">Repeat Every (Days)</label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={intervalValue}
                          onChange={(e) => setIntervalValue(Math.max(1, Number(e.target.value)))}
                          className="pr-input w-32 px-2 py-1 text-xs"
                        />
                      </div>
                    )}

                    {recurrence === 'every_n_months' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] mb-1">Repeat Every (Months)</label>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={intervalValue}
                            onChange={(e) => setIntervalValue(Math.max(1, Number(e.target.value)))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] mb-1">Day of Month (1–31)</label>
                          <input
                            type="number"
                            min={1}
                            max={31}
                            value={dayOfMonth}
                            onChange={(e) => setDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value))))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {recurrence === 'every_n_years' && (
                      <div>
                        <label className="block text-[11px] mb-1">Repeat Every (Years)</label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={intervalValue}
                          onChange={(e) => setIntervalValue(Math.max(1, Number(e.target.value)))}
                          className="pr-input w-32 px-2 py-1 text-xs"
                        />
                      </div>
                    )}

                    {(recurrence === 'interval_hours' || recurrence === 'hourly_daily') && (
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] mb-1">Repeat Every (Hours)</label>
                          <input
                            type="number"
                            min={1}
                            max={12}
                            value={intervalHours}
                            onChange={(e) => setIntervalHours(Math.max(1, Number(e.target.value)))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] mb-1">From Hour</label>
                          <input
                            type="number"
                            min={0}
                            max={23}
                            value={activeStartHour}
                            onChange={(e) => setActiveStartHour(Number(e.target.value))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] mb-1">Until Hour</label>
                          <input
                            type="number"
                            min={1}
                            max={24}
                            value={activeEndHour}
                            onChange={(e) => setActiveEndHour(Number(e.target.value))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {recurrence === 'interval_minutes' && (
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] mb-1">Minutes Interval (min {MIN_INTERVAL_MINUTES})</label>
                          <input
                            type="number"
                            min={MIN_INTERVAL_MINUTES}
                            max={180}
                            value={intervalMinutes}
                            onChange={(e) => setIntervalMinutes(Math.max(MIN_INTERVAL_MINUTES, Number(e.target.value)))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] mb-1">Start Hour</label>
                          <input
                            type="number"
                            min={0}
                            max={23}
                            value={activeStartHour}
                            onChange={(e) => setActiveStartHour(Number(e.target.value))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] mb-1">End Hour</label>
                          <input
                            type="number"
                            min={1}
                            max={24}
                            value={activeEndHour}
                            onChange={(e) => setActiveEndHour(Number(e.target.value))}
                            className="pr-input w-full px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {recurrence === 'multiple_daily_times' && (
                      <div>
                        <label className="block text-[11px] mb-1">Times per day (comma separated HH:MM):</label>
                        <input
                          type="text"
                          value={multipleTimesStr}
                          onChange={(e) => setMultipleTimesStr(e.target.value)}
                          placeholder="09:00, 14:00, 20:00"
                          className="pr-input w-full px-2.5 py-1 text-xs font-mono"
                        />
                      </div>
                    )}

                    {recurrence !== 'once' && (
                      <div className="pt-2 border-t border-[var(--pr-border)] grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] mb-1">Repeat Ends</label>
                          <select
                            value={repeatEndType}
                            onChange={(e) => setRepeatEndType(e.target.value as any)}
                            className="pr-input w-full px-2 py-1 text-xs"
                          >
                            <option value="never">Never (Indefinite)</option>
                            <option value="on_date">On specific date</option>
                            <option value="after_count">After N occurrences</option>
                          </select>
                        </div>

                        {repeatEndType === 'on_date' && (
                          <div>
                            <label className="block text-[11px] mb-1">End Date</label>
                            <input
                              type="date"
                              value={repeatEndDate}
                              onChange={(e) => setRepeatEndDate(e.target.value)}
                              className="pr-input w-full px-2 py-1 text-xs"
                            />
                          </div>
                        )}

                        {repeatEndType === 'after_count' && (
                          <div>
                            <label className="block text-[11px] mb-1">Number of times</label>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={repeatEndCount}
                              onChange={(e) => setRepeatEndCount(Number(e.target.value))}
                              className="pr-input w-full px-2 py-1 text-xs"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Notification Timing & Missed Notification Policy */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Notification Timing</label>
                      <select
                        value={advanceMinutes}
                        onChange={(e) => setAdvanceMinutes(Number(e.target.value))}
                        className="pr-input w-full px-2.5 py-1.5 text-xs"
                      >
                        <option value={0}>At time of event</option>
                        <option value={5}>5 minutes before</option>
                        <option value={15}>15 minutes before</option>
                        <option value={30}>30 minutes before</option>
                        <option value={60}>1 hour before</option>
                        <option value={1440}>1 day before</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">If App Was Offline (Missed Policy)</label>
                      <select
                        value={missedPolicy}
                        onChange={(e) => setMissedPolicy(e.target.value as ReminderMissedPolicy)}
                        className="pr-input w-full px-2.5 py-1.5 text-xs"
                      >
                        <option value="mark_missed">Record in Missed Notifications</option>
                        <option value="skip">Skip missed notifications</option>
                        <option value="deliver_most_recent">Deliver only most recent missed</option>
                        <option value="summarize">Display single missed summary</option>
                        <option value="deliver_once">Deliver missed notification</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preciseTiming}
                      onChange={(e) => setPreciseTiming(e.target.checked)}
                      className="accent-[var(--pr-accent)]"
                    />
                    <span>Request exact OS alarm timing (where permitted by Android / OS power policy)</span>
                  </label>

                  {/* Opt-in Add to Tasks toggle (Default: OFF — Notification-only by default) */}
                  <div
                    className="p-3 rounded-lg border space-y-2.5"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <label className="flex items-start justify-between gap-3 cursor-pointer">
                      <div className="space-y-0.5">
                        <span className="block text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          Add to Tasks
                        </span>
                        <span className="block text-[11px] text-[var(--pr-text-secondary)]">
                          Off by default. Ordinary reminders only notify you without requiring completion or generating overdue counts.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={addToTasks}
                        onChange={(e) => setAddToTasks(e.target.checked)}
                        className="mt-0.5 accent-[var(--pr-accent)] w-4 h-4 shrink-0 cursor-pointer"
                      />
                    </label>

                    {addToTasks && (
                      <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => setTaskLinkMode('create')}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                              taskLinkMode === 'create' ? 'pr-btn-accent' : 'pr-btn'
                            }`}
                          >
                            Create linked task
                          </button>
                          <button
                            type="button"
                            onClick={() => setTaskLinkMode('existing')}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                              taskLinkMode === 'existing' ? 'pr-btn-accent' : 'pr-btn'
                            }`}
                          >
                            Link existing task
                          </button>
                        </div>

                        {taskLinkMode === 'existing' && (
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Choose Existing Task</label>
                            <select
                              value={existingTaskId}
                              onChange={(e) => setExistingTaskId(e.target.value)}
                              className="pr-input w-full px-2.5 py-1.5 text-xs"
                            >
                              <option value="">Select a task...</option>
                              {availableTasks.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.title} {t.dueDate ? `(${t.dueDate})` : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    {editingSeries && Boolean(editingSeries.linkedTaskId || editingSeries.isTaskLinked) && !addToTasks && (
                      <p className="text-[11px] text-amber-500">
                        Removing task association will keep the linked task and its completion history intact in Tasks.
                      </p>
                    )}
                  </div>

                  {/* Live Preview of Next 5 Occurrences */}
                  {recurrence !== 'once' && previewOccurrences.length > 0 && (
                    <div className="p-2.5 rounded border text-xs space-y-1.5 bg-[var(--pr-panel-bg)] border-[var(--pr-border)]">
                      <span className="font-semibold text-[11px] text-[var(--pr-text-secondary)] flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-[var(--pr-accent)]" />
                        <span>Next 5 scheduled triggers:</span>
                      </span>
                      <div className="space-y-1">
                        {previewOccurrences.map((p, idx) => (
                          <div key={idx} className="flex items-center justify-between font-mono text-[11px] text-[var(--pr-text-primary)]">
                            <span>{p.date}</span>
                            <span className="text-[var(--pr-accent)]">{formatTimeDisplay(p.time, timeFormat)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
                <button type="button" onClick={() => setModalOpen(false)} className="pr-btn px-3 py-1.5 text-xs cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs font-medium cursor-pointer">
                  {editingSeries ? 'Save Changes' : 'Schedule Reminder'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESCHEDULE MODAL */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-sm rounded-lg shadow-xl border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                Reschedule Occurrence
              </h3>
              <button type="button" onClick={() => setRescheduleTarget(null)} className="p-1 rounded hover:bg-[var(--pr-button-hover)]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--pr-text-secondary)] truncate">
              Change date & time for: <span className="font-semibold text-[var(--pr-text-primary)]">{rescheduleTarget.title}</span>
            </p>

            <div className="space-y-2">
              <div>
                <label className="block text-xs font-medium mb-1">New Date</label>
                <input
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">New Time</label>
                <input
                  type="time"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button type="button" onClick={() => setRescheduleTarget(null)} className="pr-btn px-3 py-1 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={() => void handleConfirmReschedule()} className="pr-btn-accent px-3 py-1 text-xs cursor-pointer">
                Confirm Reschedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE SCOPE SELECTION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-md rounded-lg shadow-xl border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center gap-2 text-red-500">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h3 className="font-display font-semibold text-sm">
                {deleteTarget.defaultScope === 'future' ? 'End Recurring Series' : 'Delete Reminder Series'}
              </h3>
            </div>
            <p className="text-xs text-[var(--pr-text-primary)]">
              Choose how to update <span className="font-semibold">&quot;{deleteTarget.title}&quot;</span>:
            </p>

            <div className="space-y-2 pt-1">
              {deleteTarget.isRecurring && (
                <button
                  type="button"
                  onClick={() => void executeDeleteScope('future')}
                  className="w-full p-2.5 rounded-md border text-left hover:border-[var(--pr-accent)] hover:bg-[var(--pr-panel-alt-bg)] transition-colors cursor-pointer"
                  style={{ borderColor: 'var(--pr-border)' }}
                >
                  <p className="text-xs font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                    End recurring series from today
                  </p>
                  <p className="text-[11px] text-[var(--pr-text-secondary)]">
                    Keeps past completion history and stops all future repeats.
                  </p>
                </button>
              )}

              <button
                type="button"
                onClick={() => void executeDeleteScope('series')}
                className="w-full p-2.5 rounded-md border text-left hover:border-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                style={{ borderColor: 'var(--pr-border)' }}
              >
                <p className="text-xs font-semibold text-red-500">
                  Move entire reminder series to Recycle Bin
                </p>
                <p className="text-[11px] text-[var(--pr-text-secondary)]">
                  Moves the reminder series and occurrences to the Central Recycle Bin.
                </p>
              </button>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="pr-btn px-3 py-1.5 text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD TO TASKS / LINK EXISTING TASK MODAL */}
      {linkTaskModalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-md rounded-lg shadow-xl border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                Add Reminder to Tasks
              </h3>
              <button
                type="button"
                onClick={() => setLinkTaskModalTarget(null)}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--pr-text-secondary)]">
              Enable completion tracking for <strong style={{ color: 'var(--pr-text-primary)' }}>{linkTaskModalTarget.title}</strong> by creating a linked task or associating an existing task.
            </p>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setLinkModalMode('create')}
                className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer ${
                  linkModalMode === 'create' ? 'pr-btn-accent' : 'pr-btn'
                }`}
              >
                Create new task
              </button>
              <button
                type="button"
                onClick={() => setLinkModalMode('existing')}
                className={`flex-1 py-1.5 rounded text-xs font-medium cursor-pointer ${
                  linkModalMode === 'existing' ? 'pr-btn-accent' : 'pr-btn'
                }`}
              >
                Link existing task
              </button>
            </div>

            {linkModalMode === 'existing' && (
              <div>
                <label className="block text-xs font-medium mb-1">Existing Task</label>
                <select
                  value={linkModalTaskId}
                  onChange={(e) => setLinkModalTaskId(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">Choose a task...</option>
                  {availableTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} {t.dueDate ? `(${t.dueDate})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                onClick={() => setLinkTaskModalTarget(null)}
                className="pr-btn px-3 py-1 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmLinkModal()}
                className="pr-btn-accent px-3 py-1 text-xs cursor-pointer"
              >
                {linkModalMode === 'create' ? 'Create & Link Task' : 'Link Task'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
