import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  Clock,
  Cpu,
  ExternalLink,
  FileText,
  FolderKanban,
  GraduationCap,
  MoreVertical,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  Square,
  Tag,
  Timer,
  Trash2,
  Wallet,
  X,
  EyeOff,
  Copy,
  AlertTriangle,
  Repeat,
} from 'lucide-react';
import { ActivityCategoryIcon } from '../components/ActivityCategoryIcon';
import { ActivityCategoryManagerModal } from '../components/ActivityCategoryManagerModal';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { EntityLinksBar } from '../components/EntityLinksBar';
import { SmartLinksWidget } from '../components/SmartLinksWidget';
import { BlocIcon } from '../components/bloc/BlocIcon';
import {
  RecurringSeriesBar,
  type UnifiedOccurrenceItem,
  type UnifiedSeriesSummary,
} from '../components/RecurringSeriesBar';
import { DashboardEventCalendarWidget } from '../components/planning/DashboardEventCalendarWidget';
import { DashboardTasksWidget } from '../components/planning/DashboardTasksWidget';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  formatStopwatch,
  formatTimeDisplay,
  getWeekDates,
  todayLocalDate,
} from '../../shared/domainLogic';
import { DEFAULT_SHORTCUT_ORDER } from '../../shared/themes';
import type { RecentOpenedDocument } from '../../shared/filePreview';
import type {
  AcademicSubject,
  AcademicUnit,
  CalendarEvent,
  HabitItem,
  LearningItem,
  ManagedFile,
  ModuleId,
  PlannerActivity,
  ProjectRecord,
  QuickAccessEntry,
  QuickAccessMode,
  QuickAccessWindow,
  ReminderItem,
  ReminderRecurrenceMode,
  ReminderSeriesSummary,
  TaskItem,
  TaskSeriesSummary,
} from '../../shared/types';
import { api } from '../api';
import { useIsTabActive, useProcurator } from '../context/ProcuratorContext';
import { fetchRecentOpenedDocuments } from '../services/authenticatedFiles';

const LazyAuthenticatedFileViewerModal = lazy(() =>
  import('../components/AuthenticatedFileViewerModal').then((m) => ({ default: m.AuthenticatedFileViewerModal }))
);

const SHORTCUT_META: Record<
  string,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  bloc: { label: 'Bloc', icon: BlocIcon },
  notes: { label: 'Notes', icon: FileText },
  'tools-components': { label: 'Tools & Components', icon: Cpu },
  'study-hub': { label: 'Study Hub', icon: GraduationCap },
  'study-log': { label: 'Activity Log', icon: Timer },
  progress: { label: 'Progress', icon: BarChart3 },
  'money-manager': { label: 'Money Manager', icon: Wallet },
  'other-skills': { label: 'Other Skills', icon: Sparkles },
  'revision-review': { label: 'Revision & Review', icon: RefreshCw },
};

const DAY_LETTERS_MON = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_LETTERS_SUN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export const HomeDashboard: React.FC = () => {
  const isTabActive = useIsTabActive();
  const pendingDashboardRefreshRef = useRef(false);
  const hasLoadedDashboardOnceRef = useRef(false);
  const {
    navigate,
    preferences,
    updatePreferences,
    effectiveAppearance,
    getWidgetThemeVars,
    quickAccess,
    sessionQuickAccess,
    refreshSessionQuickAccess,
    activeGuiSessionId,
    pinQuickAccessTarget,
    hideQuickAccessEntry,
    removeQuickAccessEntry,
    importantLinks,
    refreshImportantLinks,
    activeSession,
    refreshActiveSession,
    getCategoriesForScope,
    activityCategories,
    refreshActivityCategories,
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    lockApp,
    toast,
  } = useProcurator();

  const [qaSettingsOpen, setQaSettingsOpen] = useState(false);
  const [qaMenu, setQaMenu] = useState<{ entry: QuickAccessEntry; x: number; y: number } | null>(null);
  const [qaUnavailableTarget, setQaUnavailableTarget] = useState<QuickAccessEntry | null>(null);

  useEffect(() => {
    if (!qaMenu) return;
    const close = () => setQaMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [qaMenu]);

  const [taskSeries, setTaskSeries] = useState<TaskSeriesSummary[]>([]);
  const [habits, setHabits] = useState<HabitItem[]>([]);
  const [allHabits, setAllHabits] = useState<HabitItem[]>([]);
  const [showArchivedHabits, setShowArchivedHabits] = useState(false);
  const [habitCatModalOpen, setHabitCatModalOpen] = useState(false);
  const [habitMenuState, setHabitMenuState] = useState<{ habit: HabitItem; x: number; y: number } | null>(null);
  const [editingHabit, setEditingHabit] = useState<HabitItem | null>(null);
  const [editHabitName, setEditHabitName] = useState('');
  const [editHabitCategoryId, setEditHabitCategoryId] = useState('');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [todayReminderSeries, setTodayReminderSeries] = useState<ReminderSeriesSummary[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [academicSubjects, setAcademicSubjects] = useState<(AcademicSubject & { units: AcademicUnit[] })[]>([]);
  const [learningItems, setLearningItems] = useState<LearningItem[]>([]);
  const [activities, setActivities] = useState<PlannerActivity[]>([]);
  const [recentDocs, setRecentDocs] = useState<RecentOpenedDocument[]>([]);
  const [readerFile, setReaderFile] = useState<ManagedFile | null>(null);

  // Inline quick-add states
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [taskFormTitle, setTaskFormTitle] = useState('');
  const [taskFormPriority, setTaskFormPriority] = useState<'critical' | 'high' | 'medium' | 'low' | 'optional'>('medium');
  const [taskFormCategory, setTaskFormCategory] = useState('General');
  const [taskFormDueDate, setTaskFormDueDate] = useState(todayLocalDate());
  const [taskFormDueTime, setTaskFormDueTime] = useState('09:00');
  const [taskFormDurationMin, setTaskFormDurationMin] = useState('');
  const [taskFormRecurrence, setTaskFormRecurrence] = useState<ReminderRecurrenceMode>('once');
  const [taskFormIntervalVal, setTaskFormIntervalVal] = useState(1);
  const [taskFormWeekdays, setTaskFormWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [taskFormEndType, setTaskFormEndType] = useState<'never' | 'on_date' | 'after_count'>('never');
  const [taskFormEndDate, setTaskFormEndDate] = useState('');
  const [taskFormEndCount, setTaskFormEndCount] = useState(10);

  const [newHabitOpen, setNewHabitOpen] = useState(false);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitCategoryId, setNewHabitCategoryId] = useState('');
  const [newHabitReminderEnabled, setNewHabitReminderEnabled] = useState(false);
  const [newHabitReminderTime, setNewHabitReminderTime] = useState('09:00');
  const [editHabitReminderEnabled, setEditHabitReminderEnabled] = useState(false);
  const [editHabitReminderTime, setEditHabitReminderTime] = useState('09:00');
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [newEventName, setNewEventName] = useState('');
  const [newEventDate, setNewEventDate] = useState(todayLocalDate());
  const [newEventTime, setNewEventTime] = useState('');
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editEventName, setEditEventName] = useState('');
  const [editEventDate, setEditEventDate] = useState('');
  const [editEventTime, setEditEventTime] = useState('');
  const [newReminderOpen, setNewReminderOpen] = useState(false);
  const [newRemTitle, setNewRemTitle] = useState('');
  const [newRemTime, setNewRemTime] = useState('09:00');
  const [newRemRec, setNewRemRec] = useState<'once' | 'daily' | 'hourly_daily' | 'interval_hours' | 'interval_minutes'>('once');
  const [newRemIntervalVal, setNewRemIntervalVal] = useState(30);
  const [newRemStartH, setNewRemStartH] = useState(8);
  const [newRemEndH, setNewRemEndH] = useState(22);
  const [newRemAddToTasks, setNewRemAddToTasks] = useState(false);

  // Reschedule modal for single occurrence from Home
  const [homeReschedule, setHomeReschedule] = useState<{
    seriesType: 'reminder' | 'task';
    id: string;
    title: string;
    occurrenceKey: string;
    date: string;
    time: string;
  } | null>(null);

  // Current Activity start/finish & category manager modal
  const [actCatManagerOpen, setActCatManagerOpen] = useState(false);
  const [startActOpen, setStartActOpen] = useState(false);
  const [startActTitle, setStartActTitle] = useState('');
  const [startActSub, setStartActSub] = useState('');
  const [startActDesc, setStartActDesc] = useState('');
  const [startActCatId, setStartActCatId] = useState('act-cat-study');
  const [startActSubcatId, setStartActSubcatId] = useState('');
  const [startActCatSearch, setStartActCatSearch] = useState('');
  const [startActSubjectId, setStartActSubjectId] = useState('');
  const [startActUnitId, setStartActUnitId] = useState('');
  const [startActProjectId, setStartActProjectId] = useState('');
  const [startActMilestoneId, setStartActMilestoneId] = useState('');
  const [startActTaskId, setStartActTaskId] = useState('');
  const [startActLearningId, setStartActLearningId] = useState('');
  const [startActTimerMode, setStartActTimerMode] = useState<'stopwatch' | 'countdown'>('stopwatch');
  const [startActDurationMin, setStartActDurationMin] = useState(25);
  const [startActAlertEnabled, setStartActAlertEnabled] = useState(true);
  const [finishPromptOpen, setFinishPromptOpen] = useState(false);
  const [finishQuestions, setFinishQuestions] = useState('0');
  const [finishSummary, setFinishSummary] = useState('');
  const [timerSettingsOpen, setTimerSettingsOpen] = useState(false);
  const [liveSec, setLiveSec] = useState(0);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  const [taskBulkMode, setTaskBulkMode] = useState(false);

  const today = todayLocalDate();
  const weekDates = useMemo(
    () => getWeekDates(today, preferences.firstDayOfWeek),
    [today, preferences.firstDayOfWeek]
  );

  const habitCategories = useMemo(() => getCategoriesForScope('habit'), [getCategoriesForScope]);
  const archivedHabitsCount = useMemo(() => allHabits.filter((x) => x.archived).length, [allHabits]);

  const activeParentActivityCategories = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories]
  );

  const quickPickActivityCategories = useMemo(() => {
    const pinned = activeParentActivityCategories.filter((c) => c.pinned);
    return (pinned.length > 0 ? pinned : activeParentActivityCategories).slice(0, 6);
  }, [activeParentActivityCategories]);

  const filteredModalCategories = useMemo(() => {
    const q = startActCatSearch.trim().toLowerCase();
    if (!q) return activeParentActivityCategories;
    return activeParentActivityCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [activeParentActivityCategories, startActCatSearch]);

  const selectedStartCategory = useMemo(
    () =>
      activeParentActivityCategories.find((c) => c.id === startActCatId) ||
      activeParentActivityCategories.find((c) => c.isDefault) ||
      activeParentActivityCategories[0] ||
      null,
    [activeParentActivityCategories, startActCatId]
  );

  const availableStartSubcategories = useMemo(
    () =>
      selectedStartCategory
        ? activityCategories
            .filter((c) => c.parentId === selectedStartCategory.id && !c.archived)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        : [],
    [activityCategories, selectedStartCategory]
  );

  useEffect(() => {
    if (selectedStartCategory && selectedStartCategory.id !== startActCatId) {
      setStartActCatId(selectedStartCategory.id);
    }
  }, [selectedStartCategory, startActCatId]);

  const loadDashboardData = useCallback(async () => {
    try {
      const [ts, h, e, rs, p, subs, l, a, rec] = await Promise.all([
        api.get<{ series: TaskSeriesSummary[] }>('/api/tasks/series?view=all'),
        api.get<HabitItem[]>('/api/habits'),
        api.get<CalendarEvent[]>('/api/events'),
        api.get<{ series: ReminderSeriesSummary[] }>('/api/reminders/series?view=today'),
        api.get<ProjectRecord[]>('/api/projects'),
        api.get<(AcademicSubject & { units: AcademicUnit[] })[]>('/api/academics/subjects').catch(() => []),
        api.get<LearningItem[]>('/api/learning-items'),
        api.get<PlannerActivity[]>('/api/planner/activities'),
        fetchRecentOpenedDocuments(8).catch(() => [] as RecentOpenedDocument[]),
      ]);
      setTaskSeries(ts.series);
      setAllHabits(h);
      setHabits(showArchivedHabits ? h : h.filter((x) => !x.archived));
      setEvents(e);
      setTodayReminderSeries(rs.series);
      setProjects(p);
      setAcademicSubjects(subs);
      setLearningItems(l.filter((x) => x.showInPersonalLearning));
      setActivities(a);
      setRecentDocs(rec);
    } catch {
      // ignore transient error
    }
  }, [showArchivedHabits]);

  useEffect(() => {
    if (!isTabActive && hasLoadedDashboardOnceRef.current) {
      // Defer background reloads while Home tab is hidden so other modules don't compete for HTTP/1.1 slots
      pendingDashboardRefreshRef.current = true;
      return;
    }
    hasLoadedDashboardOnceRef.current = true;
    pendingDashboardRefreshRef.current = false;
    void loadDashboardData();
    void refreshSessionQuickAccess();
  }, [isTabActive, loadDashboardData, refreshSessionQuickAccess, dataRevision, activeGuiSessionId]);

  useEffect(() => {
    if (isTabActive && pendingDashboardRefreshRef.current) {
      pendingDashboardRefreshRef.current = false;
      void loadDashboardData();
      void refreshSessionQuickAccess();
    }
  }, [isTabActive, loadDashboardData, refreshSessionQuickAccess]);

  useEffect(() => {
    if (!habitMenuState) return;
    const close = () => setHabitMenuState(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHabitMenuState(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [habitMenuState]);

  // Live session stopwatch display projection (server timestamps remain authoritative!)
  useEffect(() => {
    if (!activeSession) {
      setLiveSec(0);
      return;
    }
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (activeSession.status === 'paused') {
        setLiveSec(activeSession.accumulatedSec);
      } else {
        const delta = Math.max(0, Math.floor((Date.now() - Date.parse(activeSession.lastResumedAt)) / 1000));
        setLiveSec(activeSession.accumulatedSec + delta);
      }
    };
    tick();
    if (!isTabActive) return;
    const id = setInterval(tick, 1000);
    const onVis = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [activeSession, isTabActive]);

  // Widget-level 4-level theme override style resolver (supports live preview + committed overrides)
  const widgetStyle = (widgetId: string): React.CSSProperties => {
    const ov = effectiveAppearance.widgetOverrides[widgetId];
    if (!ov || Object.keys(ov).length === 0) return {};
    return getWidgetThemeVars(widgetId) as React.CSSProperties;
  };

  // Next scheduled activity for today
  const nextScheduled = useMemo(() => {
    return (
      activities
        .filter((a) => a.date === today && a.state === 'planned')
        .sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99'))[0] || null
    );
  }, [activities, today]);

  // Grouped upcoming/today agenda events (NO monthly grid!)
  const groupedEvents = useMemo(() => {
    const upcoming = events.filter((ev) => ev.date >= today);
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of upcoming) {
      if (!map.has(ev.date)) map.set(ev.date, []);
      map.get(ev.date)!.push(ev);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [events, today]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await api.post<TaskItem>('/api/tasks', { title: newTaskTitle.trim() });
    setNewTaskTitle('');
    bumpDataRevision();
    await loadDashboardData();
  };

  const openTaskModal = (task?: TaskItem) => {
    if (task) {
      setEditingTask(task);
      setTaskFormTitle(task.title);
      setTaskFormPriority(task.priority || 'medium');
      setTaskFormCategory(task.category || 'General');
      setTaskFormDueDate(task.dueDate || todayLocalDate());
      setTaskFormDueTime(task.dueTime || '09:00');
      setTaskFormDurationMin(task.targetDurationMin ? String(task.targetDurationMin) : '');
      setTaskFormRecurrence(task.recurrence || 'once');
      setTaskFormIntervalVal(task.recurrenceConfig?.intervalValue || 1);
      setTaskFormWeekdays(task.recurrenceConfig?.weekdays || [1, 2, 3, 4, 5]);
      setTaskFormEndType(task.repeatEndType || 'never');
      setTaskFormEndDate(task.repeatEndDate || '');
      setTaskFormEndCount(task.repeatEndCount || 10);
    } else {
      setEditingTask(null);
      setTaskFormTitle(newTaskTitle.trim());
      setTaskFormPriority('medium');
      setTaskFormCategory('General');
      setTaskFormDueDate(todayLocalDate());
      setTaskFormDueTime('09:00');
      setTaskFormDurationMin('');
      setTaskFormRecurrence('daily');
      setTaskFormIntervalVal(1);
      setTaskFormWeekdays([1, 2, 3, 4, 5]);
      setTaskFormEndType('never');
      setTaskFormEndDate('');
      setTaskFormEndCount(10);
    }
    setTaskModalOpen(true);
  };

  const handleSaveTaskModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskFormTitle.trim()) return;
    const payload = {
      title: taskFormTitle.trim(),
      priority: taskFormPriority,
      category: taskFormCategory.trim() || 'General',
      dueDate: taskFormDueDate || todayLocalDate(),
      dueTime: taskFormDueTime || '09:00',
      targetDurationMin: taskFormDurationMin ? Math.max(1, Number(taskFormDurationMin)) : null,
      recurrence: taskFormRecurrence,
      recurrenceConfig:
        taskFormRecurrence === 'once'
          ? null
          : {
              mode: taskFormRecurrence,
              intervalValue: taskFormIntervalVal,
              weekdays:
                taskFormRecurrence === 'selected_weekdays' || taskFormRecurrence === 'every_n_weeks'
                  ? taskFormWeekdays
                  : undefined,
            },
      repeatEndType: taskFormEndType,
      repeatEndDate: taskFormEndType === 'on_date' ? taskFormEndDate : null,
      repeatEndCount: taskFormEndType === 'after_count' ? Number(taskFormEndCount) : null,
    };
    if (editingTask) {
      await api.put(`/api/tasks/${editingTask.id}`, payload);
      toast('Task updated', 'success');
    } else {
      await api.post('/api/tasks', payload);
      setNewTaskTitle('');
      toast('Task scheduled', 'success');
    }
    setTaskModalOpen(false);
    bumpDataRevision();
    await loadDashboardData();
  };

  const handleBulkCompleteTasks = async (completed: boolean) => {
    const ids = Array.from(selectedTaskIds);
    if (ids.length === 0) return;
    for (const id of ids) {
      const series = taskSeries.find((s) => s.id === id);
      if (series?.actionableOccurrence) {
        await api.post(`/api/tasks/${id}/complete`, {
          occurrenceKey: series.actionableOccurrence.occurrenceKey,
          completed,
        });
      } else {
        await api.post(`/api/tasks/${id}/complete`, { completed });
      }
    }
    setSelectedTaskIds(new Set());
    bumpDataRevision();
    await loadDashboardData();
    toast(`${completed ? 'Completed' : 'Reopened'} ${ids.length} task${ids.length === 1 ? '' : 's'}`, 'success');
  };

  const handleBulkDeleteTasks = async () => {
    const chosen = taskSeries.filter((t) => selectedTaskIds.has(t.id));
    if (chosen.length === 0) return;
    const decision = await confirmDeletion({
      title: `Move ${chosen.length} Selected Task${chosen.length === 1 ? '' : 's'} to Recycle Bin?`,
      items: chosen.map((t) => ({ name: t.title, kind: 'Task' })),
      consequences: ['All selected tasks will be moved to Recycle Bin and linked reminders suppressed.'],
      reversibleNote: 'Reversible from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    for (const t of chosen) {
      await api.del(`/api/tasks/${t.id}?scope=series`);
    }
    setSelectedTaskIds(new Set());
    bumpDataRevision();
    await loadDashboardData();
    toast(`Moved ${chosen.length} task${chosen.length === 1 ? '' : 's'} to Recycle Bin`, 'info');
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHabitName.trim()) return;
    const chosenCat = habitCategories.find((c) => c.id === newHabitCategoryId) || habitCategories[0];
    const created = await api.post<HabitItem>('/api/habits', {
      name: newHabitName.trim(),
      category: chosenCat?.name || 'Personal',
      categoryId: chosenCat?.id || null,
      reminderEnabled: newHabitReminderEnabled,
      reminderTime: newHabitReminderEnabled ? newHabitReminderTime : null,
    });
    setAllHabits((prev) => [...prev, created]);
    setHabits((prev) => [...prev, created]);
    setNewHabitName('');
    setNewHabitReminderEnabled(false);
    setNewHabitReminderTime('09:00');
    setNewHabitOpen(false);
    bumpDataRevision();
  };

  const handleSaveHabitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHabit || !editHabitName.trim()) return;
    const chosenCat = habitCategories.find((c) => c.id === editHabitCategoryId);
    await api.put(`/api/habits/${editingHabit.id}`, {
      name: editHabitName.trim(),
      category: chosenCat?.name || editingHabit.category || 'Personal',
      categoryId: chosenCat?.id ?? editingHabit.categoryId ?? null,
      reminderEnabled: editHabitReminderEnabled,
      reminderTime: editHabitReminderEnabled ? editHabitReminderTime : null,
    });
    setEditingHabit(null);
    bumpDataRevision();
    await loadDashboardData();
    toast('Habit updated', 'success');
  };

  const handleToggleArchiveHabit = async (habit: HabitItem) => {
    const nextArchived = !habit.archived;
    await api.put(`/api/habits/${habit.id}`, { archived: nextArchived });
    bumpDataRevision();
    await loadDashboardData();
    toast(nextArchived ? `Archived "${habit.name}"` : `Unarchived "${habit.name}"`, 'success');
  };

  const handleDeleteHabit = async (habit: HabitItem) => {
    const decision = await confirmDeletion({
      title: 'Move Habit to Recycle Bin?',
      items: [{ name: habit.name, kind: 'Habit' }],
      consequences: [`Completion logs (${habit.completions.length} checked days) stay preserved inside the Recycle Bin.`],
      reversibleNote: 'You can restore this habit from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    const res = await api.del<{ batchId?: string }>(`/api/habits/${habit.id}`);
    bumpDataRevision();
    await loadDashboardData();
    toast(
      `Moved "${habit.name}" to Recycle Bin`,
      'info',
      res?.batchId ? { batchId: res.batchId } : undefined
    );
  };

  const handleToggleHabit = async (habitId: string, dateStr: string) => {
    const res = await api.post<{ completed: boolean; date: string }>(`/api/habits/${habitId}/toggle`, { date: dateStr });
    const updater = (prev: HabitItem[]) =>
      prev.map((h) => {
        if (h.id !== habitId) return h;
        const comps = res.completed
          ? Array.from(new Set([...h.completions, dateStr]))
          : h.completions.filter((d) => d !== dateStr);
        return { ...h, completions: comps };
      });
    setAllHabits(updater);
    setHabits(updater);
    bumpDataRevision();
  };

  const resetStartActivityForm = useCallback(() => {
    setStartActTitle('');
    setStartActSub('');
    setStartActDesc('');
    setStartActSubcatId('');
    setStartActCatSearch('');
    setStartActSubjectId('');
    setStartActUnitId('');
    setStartActProjectId('');
    setStartActMilestoneId('');
    setStartActTaskId('');
    setStartActLearningId('');
    setStartActTimerMode('stopwatch');
    setStartActDurationMin(25);
    setStartActAlertEnabled(true);
  }, []);

  const handleStartSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const subj = academicSubjects.find((s) => s.id === startActSubjectId);
    const proj = projects.find((p) => p.id === startActProjectId);
    const resolvedTitle = startActTitle.trim() || subj?.name || proj?.title || selectedStartCategory?.name || '';
    if (!resolvedTitle) return;
    try {
      const targetDurationSec =
        startActTimerMode === 'countdown' ? Math.max(60, Math.round(startActDurationMin * 60)) : null;
      await api.post('/api/sessions/start', {
        title: resolvedTitle,
        subtitle: startActSub.trim(),
        description: startActDesc.trim(),
        activityCategoryId: selectedStartCategory?.id || startActCatId,
        activitySubcategoryId: startActSubcatId || null,
        category: selectedStartCategory?.name || 'Personal',
        subjectId: startActSubjectId || null,
        unitId: startActUnitId || null,
        topicId: startActUnitId || null,
        projectId: startActProjectId || null,
        milestoneId: startActMilestoneId || null,
        taskId: startActTaskId || null,
        learningItemId: startActLearningId || null,
        timerMode: startActTimerMode,
        targetDurationSec,
        alertEnabled: startActTimerMode === 'countdown' ? startActAlertEnabled : false,
      });
      await Promise.all([refreshActiveSession(), refreshActivityCategories()]);
      bumpDataRevision();
      setStartActOpen(false);
      resetStartActivityForm();
    } catch (err) {
      toast(String(err), 'warning');
    }
  };

  const handleStartScheduled = async (act: PlannerActivity) => {
    try {
      await api.post('/api/sessions/start', {
        title: act.title,
        subtitle: act.category,
        description: act.description || '',
        category: act.category,
        trackedWorkKind: act.trackedWorkKind,
        activityCategoryId: act.activityCategoryId || null,
        activitySubcategoryId: act.activitySubcategoryId || null,
        activityId: act.id,
        subjectId: act.linkedSubjectId || null,
        topicId: act.linkedTopicId || null,
        projectId: act.linkedProjectId || null,
        taskId: act.linkedTaskId || null,
      });
      await refreshActiveSession();
      bumpDataRevision();
    } catch (err) {
      toast(String(err), 'warning');
    }
  };

  const finishSaveBtnRef = useRef<HTMLButtonElement | null>(null);
  const finishInFlightRef = useRef(false);

  const activeCategoryObj = useMemo(() => {
    if (!activeSession) return null;
    if (activeSession.activityCategoryId) {
      return activityCategories.find((c) => c.id === activeSession.activityCategoryId) || null;
    }
    return null;
  }, [activeSession, activityCategories]);

  const activeSubcategoryObj = useMemo(() => {
    if (!activeSession?.activitySubcategoryId) return null;
    return activityCategories.find((c) => c.id === activeSession.activitySubcategoryId) || null;
  }, [activeSession, activityCategories]);

  const activeAllowsQuestions = Boolean(
    activeCategoryObj?.relationConfig?.allowQuestionsAttempted || activeSession?.trackedWorkKind === 'problem_solving'
  );

  const submitFinishSession = useCallback(async () => {
    if (finishInFlightRef.current || !activeSession) return;
    finishInFlightRef.current = true;
    try {
      const res = await api.post<{ durationSec: number; title: string }>('/api/sessions/finish', {
        questionsAttempted: activeAllowsQuestions ? Number(finishQuestions || 0) : null,
        summary: finishSummary,
        description: finishSummary || activeSession.description || '',
      });
      await Promise.all([refreshActiveSession(), refreshActivityCategories()]);
      bumpDataRevision();
      setFinishPromptOpen(false);
      setFinishQuestions('0');
      setFinishSummary('');
      toast(`Logged "${res.title}" (${formatStopwatch(res.durationSec)})`, 'success');
    } catch (err) {
      toast(String(err), 'error');
    } finally {
      finishInFlightRef.current = false;
    }
  }, [activeSession, activeAllowsQuestions, finishQuestions, finishSummary, refreshActiveSession, refreshActivityCategories, bumpDataRevision, toast]);

  const handleFinishSession = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitFinishSession();
  };

  const finishDialog = useAccessibleDialog({
    open: Boolean(finishPromptOpen && activeSession),
    onClose: () => setFinishPromptOpen(false),
    onConfirm: submitFinishSession,
    enterConfirms: true,
    allowCtrlEnterSubmit: true,
    initialFocus: 'primary',
    primaryRef: finishSaveBtnRef,
  });

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEventName.trim() || !newEventDate) return;
    await api.post('/api/events', {
      name: newEventName.trim(),
      date: newEventDate,
      startTime: newEventTime || null,
      allDay: !newEventTime,
    });
    setNewEventName('');
    setNewEventTime('');
    setNewEventOpen(false);
    bumpDataRevision();
    await loadDashboardData();
  };

  const handleSaveEventEdit = async (e: React.FormEvent, evId: string) => {
    e.preventDefault();
    if (!editEventName.trim() || !editEventDate) return;
    await api.put(`/api/events/${evId}`, {
      name: editEventName.trim(),
      date: editEventDate,
      startTime: editEventTime || null,
      allDay: !editEventTime,
    });
    setEditingEventId(null);
    bumpDataRevision();
    await loadDashboardData();
    toast('Event updated (relative reminders synced)', 'success');
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemTitle.trim()) return;
    await api.post('/api/reminders', {
      title: newRemTitle.trim(),
      date: today,
      time: newRemTime,
      recurrence: newRemRec,
      activeStartHour: newRemStartH,
      activeEndHour: newRemEndH,
      intervalHours: newRemRec === 'interval_hours' ? Math.max(1, newRemIntervalVal) : 1,
      recurrenceConfig:
        newRemRec === 'interval_minutes' || newRemRec === 'interval_hours'
          ? { mode: newRemRec, intervalValue: Math.max(1, newRemIntervalVal) }
          : undefined,
      addToTasks: newRemAddToTasks,
    });
    setNewRemTitle('');
    setNewRemAddToTasks(false);
    setNewReminderOpen(false);
    bumpDataRevision();
    await loadDashboardData();
  };

  const handleConfirmHomeReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!homeReschedule) return;
    const endpoint =
      homeReschedule.seriesType === 'reminder'
        ? `/api/reminders/${homeReschedule.id}/reschedule`
        : `/api/tasks/${homeReschedule.id}/reschedule`;
    await api.post(endpoint, {
      occurrenceKey: homeReschedule.occurrenceKey,
      newDate: homeReschedule.date,
      newTime: homeReschedule.time,
    });
    setHomeReschedule(null);
    bumpDataRevision();
    await loadDashboardData();
    toast('Occurrence rescheduled', 'success');
  };

  const shortcutsOrder =
    preferences.dashboardShortcutOrder && preferences.dashboardShortcutOrder.length === 8
      ? preferences.dashboardShortcutOrder
      : DEFAULT_SHORTCUT_ORDER;

  const hidden = new Set(preferences.dashboardHiddenWidgets || []);
  const dayLetters = preferences.firstDayOfWeek === 'sunday' ? DAY_LETTERS_SUN : DAY_LETTERS_MON;

  const statusColorVar = (status: string) => {
    switch (status) {
      case 'In Progress':
        return 'var(--pr-status-progress)';
      case 'Completed':
        return 'var(--pr-status-completed)';
      case 'On Hold':
        return 'var(--pr-status-hold)';
      case 'Dropped':
        return 'var(--pr-status-dropped)';
      default:
        return 'var(--pr-status-yet)';
    }
  };

  return (
    <div className="home-workspace" data-testid="home-workspace">
      {/* LEFT REGION (~67%): 6 Widgets (3 cols x 2 aligned bands) + 8 Compact Square Shortcuts */}
      <div className="home-left" data-testid="home-left">
        <div className="home-six">
          {/* 1. QUICK ACCESS (Col 1, Upper — Last-Session intelligent recommendations + Pinned) */}
          {!hidden.has('quick-access') && (() => {
            const qaPrefs = {
              mode: preferences.quickAccessPreferences?.mode || 'last_session',
              windowDays: preferences.quickAccessPreferences?.windowDays ?? 30,
              trackExactPages: preferences.quickAccessPreferences?.trackExactPages ?? true,
              paused: preferences.quickAccessPreferences?.paused ?? false,
              excludedModules: preferences.quickAccessPreferences?.excludedModules || [],
              maxShortcuts: preferences.quickAccessPreferences?.maxShortcuts ?? 8,
              sessionInactivityMinutes: preferences.quickAccessPreferences?.sessionInactivityMinutes ?? 30,
            };

            const isSessionMode = qaPrefs.mode === 'last_session' || qaPrefs.mode === 'current_session';
            const pinnedItems = isSessionMode ? sessionQuickAccess?.pinned || [] : [];
            const recommendedItems = isSessionMode
              ? sessionQuickAccess?.recommendations || []
              : quickAccess.slice(0, qaPrefs.maxShortcuts);
            const totalDisplayed = isSessionMode
              ? pinnedItems.length + recommendedItems.length
              : recommendedItems.length;

            const openQuickAccessItem = (qa: QuickAccessEntry) => {
              if (qa.availability !== 'active') {
                setQaUnavailableTarget(qa);
                return;
              }
              navigate(qa.moduleId, {
                entityId: qa.entityId ?? null,
                params: qa.params,
                label: qa.label,
              });
            };

            const removeSessionItem = async (targetKey: string) => {
              try {
                await api.del(
                  `/api/quick-access/session/entry?targetKey=${encodeURIComponent(targetKey)}${
                    sessionQuickAccess?.sourceSessionId
                      ? `&sessionId=${encodeURIComponent(sessionQuickAccess.sourceSessionId)}`
                      : ''
                  }`
                );
                await refreshSessionQuickAccess();
                toast('Removed from Last Session recommendations', 'info');
              } catch {
                toast('Could not remove shortcut', 'error');
              }
            };

            const resetLastSession = async () => {
              try {
                await api.post('/api/quick-access/session/reset', {
                  sessionId: sessionQuickAccess?.sourceSessionId || null,
                });
                await refreshSessionQuickAccess();
                toast('Last Session recommendations cleared (Pinned shortcuts preserved)', 'success');
              } catch {
                toast('Could not reset Last Session recommendations', 'error');
              }
            };

            const renderQaRow = (qa: QuickAccessEntry, fromSession = false) => {
              const countVal = fromSession
                ? qa.visitCount
                : qaPrefs.windowDays === 'all'
                ? qa.visitCount
                : qa.windowVisitCount;
              const isUnavailable = qa.availability !== 'active';
              return (
                <div
                  key={`${fromSession ? 's-' : ''}${qa.targetKey || qa.route}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setQaMenu({
                      entry: qa,
                      x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                      y: Math.min(window.innerHeight - 170, Math.max(8, e.clientY)),
                    });
                  }}
                  className={`group flex items-center gap-1 rounded hover:bg-[var(--pr-panel-alt-bg)] transition-colors ${
                    isUnavailable ? 'opacity-65' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openQuickAccessItem(qa)}
                    className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer"
                    title={qa.parentBreadcrumb ? `${qa.parentBreadcrumb} › ${qa.label}` : qa.label}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 min-w-0">
                        {qa.pinned && (
                          <Pin className="w-2.5 h-2.5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                        )}
                        {isUnavailable && (
                          <AlertTriangle className="w-2.5 h-2.5 shrink-0" style={{ color: 'var(--pr-warning)' }} />
                        )}
                        <span className="truncate font-medium">{qa.label}</span>
                      </div>
                      {qa.parentBreadcrumb && (
                        <div className="text-[10px] truncate leading-tight" style={{ color: 'var(--pr-text-muted)' }}>
                          {qa.parentBreadcrumb}
                        </div>
                      )}
                    </div>
                    <span
                      className="text-[10px] font-mono-tabular shrink-0"
                      style={{ color: 'var(--pr-text-secondary)' }}
                    >
                      {qa.pinned && countVal === 0 ? 'Pin' : `${countVal}×`}
                    </span>
                  </button>
                  {fromSession && !qa.pinned ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeSessionItem(qa.targetKey);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer shrink-0"
                      title="Remove from session recommendations"
                      aria-label={`Remove ${qa.label}`}
                    >
                      <X className="w-3 h-3" style={{ color: 'var(--pr-text-secondary)' }} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setQaMenu({
                          entry: qa,
                          x: Math.min(window.innerWidth - 190, Math.max(8, rect.left - 140)),
                          y: Math.min(window.innerHeight - 170, Math.max(8, rect.bottom + 4)),
                        });
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer shrink-0"
                      aria-label={`Actions for ${qa.label}`}
                    >
                      <MoreVertical className="w-3 h-3" style={{ color: 'var(--pr-text-secondary)' }} />
                    </button>
                  )}
                </div>
              );
            };

            return (
              <section
                className="home-widget relative"
                style={{ gridArea: 'quick', ...widgetStyle('quick-access') }}
                data-widget="quick-access"
                data-testid="home-quick-access-widget"
              >
                <div className="home-widget-header">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
                      Quick Access
                    </h2>
                    {isSessionMode && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextMode: QuickAccessMode =
                            qaPrefs.mode === 'last_session' ? 'current_session' : 'last_session';
                          void updatePreferences({
                            quickAccessPreferences: { ...qaPrefs, mode: nextMode },
                          }).then(() => refreshSessionQuickAccess(nextMode));
                        }}
                        className="text-[10px] px-1.5 py-0.5 rounded border cursor-pointer shrink-0"
                        style={{
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                          borderColor: 'var(--pr-border)',
                          color: 'var(--pr-text-secondary)',
                        }}
                        title="Toggle between Last Session and This Session"
                      >
                        {qaPrefs.mode === 'current_session' ? 'This Session' : 'Last Session'}
                      </button>
                    )}
                    {qaPrefs.paused && (
                      <span className="text-[10px] px-1 py-0.5 rounded" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-muted)' }}>
                        Paused
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      {totalDisplayed}/{qaPrefs.maxShortcuts}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQaSettingsOpen((v) => !v)}
                      className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                      title="Quick Access settings"
                      aria-label="Quick Access settings"
                      data-testid="qa-widget-gear"
                    >
                      <SettingsIcon className="w-3.5 h-3.5" style={{ color: 'var(--pr-icon)' }} />
                    </button>
                  </div>
                </div>

                {qaSettingsOpen && (
                  <div
                    className="px-3 py-2 border-b space-y-2 text-[11px]"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    data-testid="qa-widget-popover"
                  >
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={qaPrefs.mode}
                        onChange={(e) => {
                          const nextMode = e.target.value as QuickAccessMode;
                          void updatePreferences({
                            quickAccessPreferences: { ...qaPrefs, mode: nextMode },
                          }).then(() => {
                            if (nextMode === 'last_session' || nextMode === 'current_session') {
                              void refreshSessionQuickAccess(nextMode);
                            }
                          });
                        }}
                        className="pr-input text-[11px] py-1 px-1.5"
                        aria-label="Quick Access ranking mode"
                      >
                        <option value="last_session">Last Session</option>
                        <option value="current_session">This Session</option>
                        <option value="most_used">Most Used (All)</option>
                        <option value="recently_used">Recent (All)</option>
                        <option value="hybrid">Hybrid</option>
                        <option value="pinned_only">Pinned Only</option>
                      </select>
                      {isSessionMode ? (
                        <select
                          value={String(qaPrefs.maxShortcuts)}
                          onChange={(e) => {
                            const maxShortcuts = Number.parseInt(e.target.value, 10) || 8;
                            void updatePreferences({
                              quickAccessPreferences: { ...qaPrefs, maxShortcuts },
                            }).then(() => refreshSessionQuickAccess());
                          }}
                          className="pr-input text-[11px] py-1 px-1.5"
                          aria-label="Max Quick Access shortcuts"
                        >
                          <option value="5">Up to 5 items</option>
                          <option value="8">Up to 8 items</option>
                          <option value="12">Up to 12 items</option>
                        </select>
                      ) : (
                        <select
                          value={String(qaPrefs.windowDays)}
                          onChange={(e) => {
                            const v = e.target.value;
                            const nextWin: QuickAccessWindow =
                              v === 'all' ? 'all' : (Number.parseInt(v, 10) as 7 | 30 | 90);
                            updatePreferences({
                              quickAccessPreferences: { ...qaPrefs, windowDays: nextWin },
                            });
                          }}
                          className="pr-input text-[11px] py-1 px-1.5"
                          aria-label="Quick Access time window"
                        >
                          <option value="7">7 days</option>
                          <option value="30">30 days</option>
                          <option value="90">90 days</option>
                          <option value="all">All time</option>
                        </select>
                      )}
                    </div>
                    {isSessionMode && (
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          <span>Session timeout</span>
                          <select
                            value={String(qaPrefs.sessionInactivityMinutes)}
                            onChange={(e) => {
                              const mins = Number.parseInt(e.target.value, 10) || 30;
                              void updatePreferences({
                                quickAccessPreferences: { ...qaPrefs, sessionInactivityMinutes: mins },
                              });
                            }}
                            className="pr-input text-[10px] py-0.5 px-1"
                          >
                            <option value="15">15 min</option>
                            <option value="30">30 min</option>
                            <option value="60">60 min</option>
                          </select>
                        </label>
                        <button
                          type="button"
                          onClick={() => void resetLastSession()}
                          className="pr-btn px-2 py-0.5 text-[10px]"
                        >
                          Reset Last Session
                        </button>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updatePreferences({
                            quickAccessPreferences: { ...qaPrefs, paused: !qaPrefs.paused },
                          })
                        }
                        className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                      >
                        {qaPrefs.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                        {qaPrefs.paused ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQaSettingsOpen(false);
                          navigate('settings', { params: { settingsTab: 'dashboard' }, label: 'Dashboard' });
                        }}
                        className="text-[11px] hover:underline cursor-pointer"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        Manage All →
                      </button>
                    </div>
                  </div>
                )}

                <div className="home-widget-body space-y-1">
                  {isSessionMode ? (
                    totalDisplayed === 0 ? (
                      <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                        {qaPrefs.mode === 'current_session'
                          ? 'Pages you open during this session will appear here automatically.'
                          : 'Your most-used pages, semesters, projects, and settings from your previous session appear here.'}
                      </p>
                    ) : (
                      <>
                        {pinnedItems.length > 0 && (
                          <div className="space-y-0.5">
                            <div className="px-2 pt-0.5 text-[10px] uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
                              Pinned
                            </div>
                            {pinnedItems.map((qa) => renderQaRow(qa, false))}
                          </div>
                        )}
                        {recommendedItems.length > 0 && (
                          <div className="space-y-0.5">
                            {pinnedItems.length > 0 && (
                              <div className="px-2 pt-1 text-[10px] uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
                                {qaPrefs.mode === 'current_session' ? 'This Session' : 'Last Session'}
                              </div>
                            )}
                            {recommendedItems.map((qa) => renderQaRow(qa, true))}
                          </div>
                        )}
                      </>
                    )
                  ) : recommendedItems.length === 0 ? (
                    <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                      {qaPrefs.mode === 'pinned_only'
                        ? 'No pinned shortcuts yet. Pin any page from the navigation bar.'
                        : 'Most visited internal pages, semesters, subjects, and folders appear here automatically.'}
                    </p>
                  ) : (
                    recommendedItems.map((qa) => renderQaRow(qa, false))
                  )}
                </div>
              </section>
            );
          })()}

          {/* 2. CURRENT ACTIVITY (Col 2, Upper) */}
          {!hidden.has('current-activity') && (
            <section className="home-widget" style={{ gridArea: 'activity', ...widgetStyle('current-activity') }} data-widget="current-activity">
              <div className="home-widget-header">
                <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
                  Current Activity
                </h2>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setActCatManagerOpen(true)}
                    className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                    title="Manage activity categories"
                    aria-label="Manage activity categories"
                  >
                    <Tag className="w-3.5 h-3.5" style={{ color: 'var(--pr-icon)' }} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimerSettingsOpen((v) => !v)}
                    className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                    title="Timer mode settings"
                    aria-label="Current Activity settings"
                  >
                    <SettingsIcon className="w-3.5 h-3.5" style={{ color: 'var(--pr-icon)' }} />
                  </button>
                </div>
              </div>
              <div className="home-widget-body flex flex-col gap-2">
                {timerSettingsOpen && (
                  <div className="p-2 rounded border text-xs flex items-center justify-between gap-1" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Mode</span>
                    <div className="flex gap-1">
                      {(['stopwatch', 'timer', 'pomodoro'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updatePreferences({ activityTimerMode: m })}
                          className="px-1.5 py-0.5 rounded capitalize text-[11px]"
                          style={{
                            backgroundColor: preferences.activityTimerMode === m ? 'var(--pr-accent)' : 'transparent',
                            color: preferences.activityTimerMode === m ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                          }}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeSession ? (
                  <div className="space-y-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ActivityCategoryIcon
                          icon={activeCategoryObj?.icon || activeSession.activityCategoryIcon}
                          color={activeCategoryObj?.color || activeSession.activityCategoryColor}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          {activeSession.title}
                        </div>
                      </div>
                      <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        <span>{activeCategoryObj?.name || activeSession.activityCategoryName || activeSession.category}</span>
                        {(activeSubcategoryObj?.name || activeSession.activitySubcategoryName) && (
                          <span> › {activeSubcategoryObj?.name || activeSession.activitySubcategoryName}</span>
                        )}
                        {activeSession.subtitle ? ` · ${activeSession.subtitle}` : ''} ·{' '}
                        <span style={{ color: activeSession.status === 'paused' ? 'var(--pr-warning)' : 'var(--pr-success)' }}>
                          {activeSession.status === 'paused' ? 'Paused' : 'Active'}
                        </span>
                      </div>
                      {activeSession.description && (
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                          {activeSession.description}
                        </div>
                      )}
                    </div>
                    <div className="flex items-baseline gap-2">
                      <div className="font-mono-tabular text-xl font-semibold tracking-tight" style={{ color: 'var(--pr-link)' }}>
                        {activeSession.timerMode === 'countdown' && typeof activeSession.targetDurationSec === 'number'
                          ? formatStopwatch(Math.max(0, activeSession.targetDurationSec - liveSec))
                          : formatStopwatch(liveSec)}
                      </div>
                      {activeSession.timerMode === 'countdown' && typeof activeSession.targetDurationSec === 'number' && (
                        <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          Countdown remaining ({Math.round(activeSession.targetDurationSec / 60)}m target)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {activeSession.status === 'running' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.post('/api/sessions/pause');
                            await refreshActiveSession();
                            bumpDataRevision();
                          }}
                          className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                        >
                          <Pause className="w-3 h-3" /> Pause
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.post('/api/sessions/resume');
                            await refreshActiveSession();
                            bumpDataRevision();
                          }}
                          className="pr-btn-accent px-2.5 py-1 text-xs flex items-center gap-1"
                        >
                          <Play className="w-3 h-3" /> Resume
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setFinishSummary(activeSession.description || '');
                          setFinishPromptOpen(true);
                        }}
                        className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                      >
                        <Square className="w-3 h-3" /> Finish
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-lg" style={{ color: 'var(--pr-text-secondary)' }}>
                        00:00:00
                      </span>
                      <button
                        type="button"
                        onClick={() => setStartActOpen(true)}
                        className="pr-btn-accent px-2.5 py-1 text-xs flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Start
                      </button>
                    </div>
                    {quickPickActivityCategories.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {quickPickActivityCategories.slice(0, 4).map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              setStartActCatId(cat.id);
                              setStartActSubcatId('');
                              setStartActOpen(true);
                            }}
                            className="px-2 py-1 rounded border text-[11px] flex items-center gap-1 hover:bg-[var(--pr-button-hover)]"
                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                          >
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cat.color }} />
                            <span className="truncate max-w-[92px]">{cat.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      No active session. Pick a category or launch a scheduled block.
                    </p>
                  </div>
                )}

                {/* Next scheduled activity */}
                <div className="pt-2 border-t text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Next scheduled
                  </div>
                  {nextScheduled ? (
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="truncate font-medium">
                        {nextScheduled.startTime ? `${formatTimeDisplay(nextScheduled.startTime, preferences.timeFormat)} · ` : ''}
                        {nextScheduled.title}
                      </span>
                      {!activeSession && (
                        <button
                          type="button"
                          onClick={() => handleStartScheduled(nextScheduled)}
                          className="text-[11px] shrink-0 underline"
                          style={{ color: 'var(--pr-accent)' }}
                        >
                          Start
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px]" style={{ color: 'var(--pr-placeholder)' }}>
                      Nothing queued today
                    </span>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 3. HABIT TRACKER (Col 3, Upper) */}
          {!hidden.has('habit-tracker') && (
            <section className="home-widget" style={{ gridArea: 'habits', ...widgetStyle('habit-tracker') }} data-widget="habit-tracker">
              <div className="home-widget-header">
                <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
                  Habit Tracker
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setHabitCatModalOpen(true)}
                    className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                    title="Manage habit categories"
                    aria-label="Manage habit categories"
                  >
                    <Tag className="w-3.5 h-3.5" style={{ color: 'var(--pr-icon)' }} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewHabitOpen((v) => !v)}
                    className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
              </div>
              <div className="home-widget-body">
                {newHabitOpen && (
                  <form onSubmit={handleAddHabit} className="space-y-1.5 mb-2 p-2 rounded border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newHabitName}
                        onChange={(e) => setNewHabitName(e.target.value)}
                        placeholder="New habit name..."
                        className="pr-input flex-1 px-2 py-1 text-xs"
                        autoFocus
                      />
                      <button type="submit" className="pr-btn-accent px-2.5 py-1 text-xs">
                        Add
                      </button>
                    </div>
                    {habitCategories.length > 0 && (
                      <select
                        value={newHabitCategoryId || habitCategories[0]?.id || ''}
                        onChange={(e) => setNewHabitCategoryId(e.target.value)}
                        className="pr-input w-full px-2 py-1 text-[11px]"
                        aria-label="Habit category"
                      >
                        {habitCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newHabitReminderEnabled}
                          onChange={(e) => setNewHabitReminderEnabled(e.target.checked)}
                        />
                        <span>Daily reminder</span>
                      </label>
                      {newHabitReminderEnabled && (
                        <input
                          type="time"
                          value={newHabitReminderTime}
                          onChange={(e) => setNewHabitReminderTime(e.target.value)}
                          className="pr-input px-2 py-0.5 text-[11px] font-mono-tabular"
                        />
                      )}
                    </div>
                  </form>
                )}

                {habits.length === 0 ? (
                  <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                    No habits tracked yet. Add daily habits to track Mon–Sun completion.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-[minmax(0,1fr)_repeat(7,22px)_18px] items-center gap-1 text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      <span>Habit</span>
                      {dayLetters.map((ltr, idx) => (
                        <span
                          key={idx}
                          className="text-center"
                          style={{ color: weekDates[idx] === today ? 'var(--pr-accent)' : undefined }}
                        >
                          {ltr}
                        </span>
                      ))}
                      <span />
                    </div>
                    {habits.map((h) => (
                      <div
                        key={h.id}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setHabitMenuState({ habit: h, x: e.clientX, y: e.clientY });
                        }}
                        className="group grid grid-cols-[minmax(0,1fr)_repeat(7,22px)_18px] items-center gap-1 text-xs"
                        style={{ opacity: h.archived ? 0.6 : 1 }}
                      >
                        <div className="min-w-0 pr-1" title={`${h.name}${h.category ? ` (${h.category})` : ''}`}>
                          <div className="truncate">{h.name}</div>
                          {h.category && (
                            <div className="text-[9px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                              {h.category}{h.archived ? ' · Archived' : ''}
                            </div>
                          )}
                        </div>
                        {weekDates.map((d) => {
                          const done = h.completions.includes(d);
                          return (
                            <button
                              key={d}
                              type="button"
                              onClick={() => handleToggleHabit(h.id, d)}
                              aria-label={`${h.name} on ${d}: ${done ? 'completed' : 'not completed'}`}
                              title={`${h.name} (${d})`}
                              className="w-[20px] h-[20px] rounded-[5px] flex items-center justify-center transition-all duration-150 hover:scale-105 active:scale-95 cursor-pointer border"
                              style={{
                                backgroundColor: done ? 'var(--pr-habit-complete)' : 'var(--pr-habit-empty)',
                                borderColor: d === today ? 'var(--pr-accent)' : 'var(--pr-border)',
                              }}
                            >
                              {done && <Check className="w-3 h-3" style={{ color: 'var(--pr-accent-fg)' }} strokeWidth={3} />}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setHabitMenuState({ habit: h, x: rect.right, y: rect.bottom + 4 });
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
                          title="Habit options"
                          aria-label={`Habit options for ${h.name}`}
                        >
                          <MoreVertical className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {archivedHabitsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchivedHabits((v) => !v)}
                    className="mt-2 text-[10px] hover:underline"
                    style={{ color: 'var(--pr-text-secondary)' }}
                  >
                    {showArchivedHabits ? 'Hide archived habits' : `Show archived habits (${archivedHabitsCount})`}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* 4. IMPORTANT LINKS (Col 1, Lower) */}
          {!hidden.has('important-links') && (
            <SmartLinksWidget style={widgetStyle('important-links')} />
          )}

          {/* 5. PERSONAL LEARNING (Col 2, Lower) */}
          {!hidden.has('personal-learning') && (
            <section className="home-widget" style={{ gridArea: 'learning', ...widgetStyle('personal-learning') }} data-widget="personal-learning">
              <div className="home-widget-header">
                <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
                  Personal Learning
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('other-skills')}
                  className="text-[11px] hover:underline"
                  style={{ color: 'var(--pr-link)' }}
                >
                  Manage
                </button>
              </div>
              <div className="home-widget-body space-y-1.5">
                {learningItems.length === 0 ? (
                  <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                    Active skills, courses, and books pinned from Other Skills appear here.
                  </p>
                ) : (
                  learningItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate('other-skills', { entityId: item.id, label: item.title })}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--pr-panel-alt-bg)] transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium truncate">{item.title}</span>
                        <span className="text-[10px] capitalize shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                          {item.type}
                        </span>
                      </div>
                      <div className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        {item.type === 'book' && item.totalPages
                          ? `Page ${item.currentPage}/${item.totalPages}${item.currentTopicOrChapter ? ` · ${item.currentTopicOrChapter}` : ''}`
                          : item.currentTopicOrChapter || item.status}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </section>
          )}

          {/* 6. PROJECTS (Col 3, Lower — NO progress bars, read-only status!) */}
          {!hidden.has('projects') && (
            <section className="home-widget" style={{ gridArea: 'projects', ...widgetStyle('projects') }} data-widget="projects">
              <div className="home-widget-header">
                <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
                  Projects
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('projects')}
                    className="text-[11px] hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    View all
                  </button>
                </div>
              </div>
              <div className="home-widget-body space-y-1.5">
                {projects.length === 0 ? (
                  <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                    No projects yet. Create one in Projects to track stages and work logs.
                  </p>
                ) : (
                  projects.map((proj) => (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => navigate('projects', { entityId: proj.id, label: proj.title })}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--pr-panel-alt-bg)] flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{proj.title}</div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                          {proj.currentStage || 'Planning'}
                        </div>
                      </div>
                      <span
                        className="text-[11px] font-medium shrink-0 whitespace-nowrap"
                        style={{ color: statusColorVar(proj.status) }}
                      >
                        {proj.status}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>
          )}
        </div>

        {/* RECENTLY OPENED DOCUMENTS (Real reading progress from SQLite — zero fake data) */}
        {recentDocs.length > 0 && (
          <section
            className="home-widget mt-2"
            data-testid="recent-documents-strip"
            aria-label="Recently Opened Documents"
          >
            <div className="home-widget-header">
              <h2
                className="font-display font-semibold text-[13px] flex items-center gap-1.5"
                style={{ color: 'var(--pr-heading)' }}
              >
                <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                Recently Opened Documents
              </h2>
              <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                {recentDocs.length}
              </span>
            </div>
            <div className="px-2.5 pb-2.5 flex items-center gap-2 overflow-x-auto">
              {recentDocs.map((doc) => {
                const posLabel =
                  doc.progress.lastPage && doc.progress.totalPages
                    ? `Page ${doc.progress.lastPage}/${doc.progress.totalPages}`
                    : doc.progress.lastSlide !== null && doc.progress.totalSlides
                    ? `Slide ${doc.progress.lastSlide + 1}/${doc.progress.totalSlides}`
                    : doc.progress.lastSheet
                    ? `Sheet: ${doc.progress.lastSheet}`
                    : doc.readerKind.toUpperCase();
                return (
                  <button
                    key={doc.fileId}
                    type="button"
                    onClick={() =>
                      setReaderFile({
                        id: doc.fileId,
                        ownerType: doc.ownerType,
                        ownerId: doc.ownerId,
                        category: doc.category,
                        folderId: doc.folderId,
                        displayName: doc.displayName,
                        mimeType: doc.mimeType,
                        sizeBytes: doc.sizeBytes,
                        storageKey: '',
                        checksum: '',
                        favorite: false,
                        tags: [],
                        createdAt: doc.progress.lastOpenedAt,
                        updatedAt: doc.progress.updatedAt,
                        deletedAt: null,
                      })
                    }
                    className="shrink-0 w-48 text-left px-2.5 py-2 rounded-lg border hover:bg-[var(--pr-panel-alt-bg)] transition-colors cursor-pointer"
                    style={{ borderColor: 'var(--pr-border)' }}
                  >
                    <div className="text-xs font-medium truncate">{doc.displayName}</div>
                    <div
                      className="text-[10px] font-mono-tabular truncate mt-0.5"
                      style={{ color: 'var(--pr-text-secondary)' }}
                    >
                      {posLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* 8 COMPACT SQUARE SHORTCUTS — STRICTLY CONFINED TO LEFT WORKSPACE BOTTOM */}
        <div className="home-shortcuts" data-testid="home-shortcuts" aria-label="Module shortcuts">
          {shortcutsOrder.map((modId) => {
            const meta = SHORTCUT_META[modId] || { label: modId, icon: BookOpen };
            const Icon = meta.icon;
            return (
              <button
                key={modId}
                type="button"
                onClick={() => navigate(modId as ModuleId)}
                className="home-shortcut"
                data-shortcut={modId}
              >
                <span className="home-shortcut-icon">
                  <Icon className="w-[18px] h-[18px] shrink-0 text-[var(--pr-accent)]" />
                </span>
                <span className="text-[11px] font-medium text-center leading-tight line-clamp-2 px-0.5">
                  {meta.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* RIGHT REGION (~33%): Event Calendar, compact Reminders, Tasks spanning FULL height */}
      <div className="home-right" data-testid="home-right">
        {/* 7. EVENT CALENDAR (Compact Event-Dates Agenda + Expandable Mini Month + Open Calendar) */}
        {!hidden.has('event-calendar') && (
          <DashboardEventCalendarWidget
            events={events}
            tasks={taskSeries.map((s) => s.task)}
            widgetStyle={widgetStyle('event-calendar')}
            onRefresh={loadDashboardData}
          />
        )}

        {/* 8. REMINDERS (Single-bar series presentation with expandable occurrence drawer) */}
        {!hidden.has('reminders') && (
          <section className="home-widget" style={widgetStyle('reminders')} data-widget="reminders">
            <div className="home-widget-header py-1.5">
              <h2 className="font-display font-semibold text-[13px]" style={{ color: 'var(--pr-heading)' }}>
                Reminders (Today)
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => navigate('reminders')}
                  className="text-[11px] hover:underline"
                  style={{ color: 'var(--pr-accent)' }}
                  title="Open Reminders Workspace"
                >
                  View all
                </button>
                <button
                  type="button"
                  onClick={() => setNewReminderOpen(true)}
                  className="p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
                  title="Add Reminder"
                >
                  <Plus className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                </button>
              </div>
            </div>
            <div className="home-widget-body py-1.5 space-y-1.5">
              {todayReminderSeries.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No reminders scheduled for today.
                </p>
              ) : (
                todayReminderSeries.map((series) => (
                  <RecurringSeriesBar
                    key={series.id}
                    series={series}
                    compact
                    onRefresh={loadDashboardData}
                    onEditSeries={(s: UnifiedSeriesSummary) => {
                      navigate('reminders', { entityId: s.id, label: s.title });
                    }}
                    onRescheduleOccurrence={(s: UnifiedSeriesSummary, occ: UnifiedOccurrenceItem) => {
                      setHomeReschedule({
                        seriesType: 'reminder',
                        id: s.id,
                        title: s.title,
                        occurrenceKey: occ.occurrenceKey,
                        date: occ.effectiveDate || occ.scheduledDate,
                        time: occ.effectiveTime || occ.scheduledTime,
                      });
                    }}
                  />
                ))
              )}
            </div>
          </section>
        )}

        {/* 9. TASKS (Right-bottom, compact task cards + grouping tabs + single-bar recurring + Open Task Manager) */}
        {!hidden.has('tasks') && (
          <DashboardTasksWidget
            taskSeries={taskSeries}
            events={events}
            widgetStyle={widgetStyle('tasks')}
            onRefresh={loadDashboardData}
            onRescheduleOccurrence={(s: UnifiedSeriesSummary, occ: UnifiedOccurrenceItem) => {
              setHomeReschedule({
                seriesType: 'task',
                id: s.id,
                title: s.title,
                occurrenceKey: occ.occurrenceKey,
                date: occ.effectiveDate || occ.scheduledDate,
                time: occ.effectiveTime || occ.scheduledTime,
              });
            }}
          />
        )}
      </div>

      {/* Start Activity Modal */}
      {startActOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={async (e) => {
            if (e.target === e.currentTarget) {
              if (startActTitle.trim() || startActSub.trim() || startActDesc.trim()) {
                const c = await confirmUnsavedChanges({ title: 'Discard Activity Draft?', message: 'Discard the unstarted activity details?' });
                if (c === 'cancel') return;
                if (c === 'save') {
                  await api.post('/api/sessions/start', {
                    title: startActTitle.trim() || selectedStartCategory?.name || 'Activity Session',
                    subtitle: startActSub.trim(),
                    description: startActDesc.trim(),
                    activityCategoryId: selectedStartCategory?.id || startActCatId,
                    activitySubcategoryId: startActSubcatId || null,
                    category: selectedStartCategory?.name || 'Personal',
                    subjectId: startActSubjectId || null,
                    unitId: startActUnitId || null,
                    projectId: startActProjectId || null,
                    milestoneId: startActMilestoneId || null,
                    taskId: startActTaskId || null,
                    learningItemId: startActLearningId || null,
                  });
                  await refreshActiveSession();
                  bumpDataRevision();
                }
              }
              setStartActOpen(false);
            }
          }}
        >
          <form onSubmit={handleStartSession} className="w-full max-w-lg pr-modal-panel p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>Start Activity Session</h4>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActCatManagerOpen(true)}
                  className="pr-btn px-2 py-1 text-[11px] flex items-center gap-1"
                >
                  <Tag className="w-3 h-3" /> Manage Categories
                </button>
                <button type="button" onClick={() => setStartActOpen(false)} className="pr-icon-btn" aria-label="Close">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Category quick picks + searchable select */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>Activity Category</label>
                <input
                  type="text"
                  value={startActCatSearch}
                  onChange={(e) => setStartActCatSearch(e.target.value)}
                  placeholder="Search categories..."
                  className="pr-input px-2 py-0.5 text-[11px] w-40"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {filteredModalCategories.map((cat) => {
                  const selected = selectedStartCategory?.id === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setStartActCatId(cat.id);
                        setStartActSubcatId('');
                      }}
                      className="px-2.5 py-1 rounded border text-xs flex items-center gap-1.5 transition-colors"
                      style={{
                        borderColor: selected ? cat.color : 'var(--pr-border)',
                        backgroundColor: selected ? `${cat.color}22` : 'var(--pr-panel-alt-bg)',
                        color: selected ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      <ActivityCategoryIcon icon={cat.icon} color={cat.color} className="w-3.5 h-3.5 shrink-0" />
                      <span>{cat.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {availableStartSubcategories.length > 0 && (
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Subcategory (optional)</label>
                <select
                  value={startActSubcatId}
                  onChange={(e) => setStartActSubcatId(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">None (top-level category)</option>
                  {availableStartSubcategories.map((sub) => (
                    <option key={sub.id} value={sub.id}>{sub.name}</option>
                  ))}
                </select>
              </div>
            )}

            {/* Context-sensitive linked entity pickers based on category relationshipType */}
            {(selectedStartCategory?.relationshipType === 'academic' || selectedStartCategory?.relationshipType === 'revision') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Subject (optional)</label>
                  <select
                    value={startActSubjectId}
                    onChange={(e) => {
                      const sid = e.target.value;
                      setStartActSubjectId(sid);
                      setStartActUnitId('');
                      const sub = academicSubjects.find((x) => x.id === sid);
                      if (sub && !startActTitle.trim()) setStartActTitle(sub.name);
                    }}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">None / Custom title</option>
                    {academicSubjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Unit / Topic</label>
                  <select
                    value={startActUnitId}
                    onChange={(e) => {
                      const uid = e.target.value;
                      setStartActUnitId(uid);
                      const sub = academicSubjects.find((x) => x.id === startActSubjectId);
                      const unit = sub?.units.find((u) => u.id === uid);
                      if (unit && !startActSub.trim()) setStartActSub(unit.title);
                    }}
                    disabled={!startActSubjectId}
                    className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    <option value="">Any / Custom focus</option>
                    {(academicSubjects.find((s) => s.id === startActSubjectId)?.units || []).map((u) => (
                      <option key={u.id} value={u.id}>{u.title}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {selectedStartCategory?.relationshipType === 'project' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Project (optional)</label>
                  <select
                    value={startActProjectId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setStartActProjectId(pid);
                      setStartActMilestoneId('');
                      const proj = projects.find((x) => x.id === pid);
                      if (proj && !startActTitle.trim()) setStartActTitle(proj.title);
                    }}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">None / Custom title</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Milestone (optional)</label>
                  <select
                    value={startActMilestoneId}
                    onChange={(e) => {
                      const mid = e.target.value;
                      setStartActMilestoneId(mid);
                      const proj = projects.find((x) => x.id === startActProjectId);
                      const ms = proj?.milestones.find((m) => m.id === mid);
                      if (ms && !startActSub.trim()) setStartActSub(ms.title);
                    }}
                    disabled={!startActProjectId}
                    className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                  >
                    <option value="">Any milestone</option>
                    {(projects.find((p) => p.id === startActProjectId)?.milestones || []).map((m) => (
                      <option key={m.id} value={m.id}>{m.title}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Activity / Subject Title</label>
              <input
                type="text"
                required={!startActSubjectId && !startActProjectId}
                value={startActTitle}
                onChange={(e) => setStartActTitle(e.target.value)}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
                placeholder="e.g. Signals & Systems"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Topic / Focus</label>
                <input
                  type="text"
                  value={startActSub}
                  onChange={(e) => setStartActSub(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                  placeholder="e.g. Fourier Transform"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Linked Task (optional)</label>
                <select
                  value={startActTaskId}
                  onChange={(e) => setStartActTaskId(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {taskSeries.filter((ts) => ts.seriesStatus !== 'completed').slice(0, 40).map((ts) => (
                    <option key={ts.id} value={ts.id}>{ts.title}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Activity Description (optional)</label>
              <textarea
                value={startActDesc}
                onChange={(e) => setStartActDesc(e.target.value)}
                rows={2}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
                placeholder="Notes, chapters, deliverables, or goals for this session..."
              />
            </div>

            <div className="p-2.5 rounded border space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>Timer Mode</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStartActTimerMode('stopwatch')}
                    className={startActTimerMode === 'stopwatch' ? 'pr-btn-accent px-2.5 py-1 text-[11px]' : 'pr-btn px-2.5 py-1 text-[11px]'}
                  >
                    Stopwatch
                  </button>
                  <button
                    type="button"
                    onClick={() => setStartActTimerMode('countdown')}
                    className={startActTimerMode === 'countdown' ? 'pr-btn-accent px-2.5 py-1 text-[11px]' : 'pr-btn px-2.5 py-1 text-[11px]'}
                  >
                    Countdown Timer
                  </button>
                </div>
              </div>
              {startActTimerMode === 'countdown' ? (
                <div className="space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[15, 25, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setStartActDurationMin(mins)}
                        className={startActDurationMin === mins ? 'pr-btn-accent px-2 py-0.5' : 'pr-btn px-2 py-0.5'}
                      >
                        {mins}m
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={480}
                      value={startActDurationMin}
                      onChange={(e) => setStartActDurationMin(Math.max(1, Number(e.target.value)))}
                      className="pr-input w-20 px-2 py-0.5 font-mono-tabular"
                    />
                    <span style={{ color: 'var(--pr-text-secondary)' }}>min</span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={startActAlertEnabled}
                      onChange={(e) => setStartActAlertEnabled(e.target.checked)}
                    />
                    <span>Send OS completion alert if timer finishes while Procurator is closed</span>
                  </label>
                </div>
              ) : (
                <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Elapsed stopwatch counts upward continuously and never triggers offline alerts.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setStartActOpen(false)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {startActTimerMode === 'countdown' ? `Start ${startActDurationMin}m Countdown` : 'Start Timer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Finish Activity Modal */}
      {finishPromptOpen && activeSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !finishDialog.submitting) setFinishPromptOpen(false);
          }}
        >
          <div
            ref={finishDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Finish ${activeSession.title}`}
            tabIndex={-1}
            className="w-full max-w-sm pr-modal-panel p-5 focus:outline-none"
          >
            <form onSubmit={handleFinishSession} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ActivityCategoryIcon
                    icon={activeCategoryObj?.icon || activeSession.activityCategoryIcon}
                    color={activeCategoryObj?.color || activeSession.activityCategoryColor}
                    className="w-4 h-4 shrink-0"
                  />
                  <h4 className="font-display font-semibold text-sm truncate" style={{ color: 'var(--pr-heading)' }}>
                    Finish "{activeSession.title}"
                  </h4>
                </div>
                <button type="button" onClick={() => setFinishPromptOpen(false)} className="pr-icon-btn shrink-0" aria-label="Close">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                Category: <strong>{activeCategoryObj?.name || activeSession.activityCategoryName || activeSession.category}</strong>
                {activeSubcategoryObj ? ` › ${activeSubcategoryObj.name}` : ''}. Active duration (excluding pauses):{' '}
                <strong className="font-mono-tabular" style={{ color: 'var(--pr-accent)' }}>{formatStopwatch(liveSec)}</strong>.
              </p>
              {activeAllowsQuestions && (
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Questions Attempted (attempts only, no accuracy)
                  </label>
                  <input type="number" min="0" value={finishQuestions} onChange={(e) => setFinishQuestions(e.target.value)} className="pr-input w-full px-2.5 py-1.5 text-xs font-mono-tabular" />
                </div>
              )}
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Session Summary / Description (Ctrl+Enter to save)</label>
                <textarea value={finishSummary} onChange={(e) => setFinishSummary(e.target.value)} rows={3} className="pr-input w-full px-2.5 py-1.5 text-xs" />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>Enter to save · Esc to cancel</span>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setFinishPromptOpen(false)} disabled={finishDialog.submitting} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
                  <button ref={finishSaveBtnRef} type="submit" disabled={finishDialog.submitting} className="pr-btn-accent px-4 py-1.5 text-xs disabled:opacity-50">
                    {finishDialog.submitting ? 'Saving...' : 'Save Session'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <ActivityCategoryManagerModal open={actCatManagerOpen} onClose={() => setActCatManagerOpen(false)} />

      {/* Add Reminder Modal (supports Once, Daily, Hourly, Interval Hours/Minutes) */}
      {newReminderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewReminderOpen(false);
          }}
        >
          <form onSubmit={handleAddReminder} className="w-full max-w-sm pr-modal-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>Add Reminder</h4>
              <button type="button" onClick={() => setNewReminderOpen(false)} className="pr-icon-btn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input type="text" required value={newRemTitle} onChange={(e) => setNewRemTitle(e.target.value)} placeholder="Reminder title" className="pr-input w-full px-2.5 py-1.5 text-xs" autoFocus />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Recurrence</label>
                <select value={newRemRec} onChange={(e) => setNewRemRec(e.target.value as typeof newRemRec)} className="pr-input w-full px-2 py-1.5 text-xs">
                  <option value="once">Once</option>
                  <option value="daily">Daily</option>
                  <option value="hourly_daily">Every 1 hour</option>
                  <option value="interval_hours">Every N hours</option>
                  <option value="interval_minutes">Every N minutes</option>
                </select>
              </div>
              {newRemRec !== 'hourly_daily' && newRemRec !== 'interval_hours' && newRemRec !== 'interval_minutes' && (
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Time</label>
                  <input type="time" value={newRemTime} onChange={(e) => setNewRemTime(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
                </div>
              )}
              {(newRemRec === 'interval_hours' || newRemRec === 'interval_minutes') && (
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    {newRemRec === 'interval_hours' ? 'Every (hours)' : 'Every (minutes)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={newRemRec === 'interval_hours' ? 12 : 180}
                    value={newRemRec === 'interval_hours' ? Math.min(12, Math.max(1, newRemIntervalVal)) : newRemIntervalVal}
                    onChange={(e) => setNewRemIntervalVal(Math.max(1, Number(e.target.value)))}
                    className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                  />
                </div>
              )}
            </div>
            {(newRemRec === 'hourly_daily' || newRemRec === 'interval_hours' || newRemRec === 'interval_minutes') && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Start Hour (inclusive)</label>
                  <input type="number" min={0} max={23} value={newRemStartH} onChange={(e) => setNewRemStartH(Number(e.target.value))} className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular" />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>End Hour (exclusive)</label>
                  <input type="number" min={1} max={24} value={newRemEndH} onChange={(e) => setNewRemEndH(Number(e.target.value))} className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular" />
                </div>
              </div>
            )}
            <label
              className="flex items-start gap-2 p-2 rounded border cursor-pointer"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <input
                type="checkbox"
                checked={newRemAddToTasks}
                onChange={(e) => setNewRemAddToTasks(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-[11px] leading-snug">
                <span className="font-medium block" style={{ color: 'var(--pr-heading)' }}>Add to Tasks</span>
                <span style={{ color: 'var(--pr-text-secondary)' }}>
                  Off by default (notification-only). Enable to track completion and overdue status in Tasks.
                </span>
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setNewReminderOpen(false)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">Save Reminder</button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Recurring Task Modal */}
      {taskModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTaskModalOpen(false);
          }}
        >
          <form onSubmit={handleSaveTaskModal} className="w-full max-w-md pr-modal-panel p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Repeat className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                {editingTask ? 'Edit Task Series' : 'New Recurring / Scheduled Task'}
              </h4>
              <button type="button" onClick={() => setTaskModalOpen(false)} className="pr-icon-btn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Title *</label>
              <input
                type="text"
                required
                value={taskFormTitle}
                onChange={(e) => setTaskFormTitle(e.target.value)}
                placeholder="e.g. Solve 20 GATE PYQs"
                className="pr-input w-full px-2.5 py-1.5 text-xs"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Priority</label>
                <select
                  value={taskFormPriority}
                  onChange={(e) => setTaskFormPriority(e.target.value as 'low' | 'medium' | 'high')}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                >
                  <option value="low">Low</option>
                  <option value="medium">Normal</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Category</label>
                <input
                  type="text"
                  value={taskFormCategory}
                  onChange={(e) => setTaskFormCategory(e.target.value)}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Target (min)</label>
                <input
                  type="number"
                  min={1}
                  placeholder="45"
                  value={taskFormDurationMin}
                  onChange={(e) => setTaskFormDurationMin(e.target.value)}
                  className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Start / Due Date</label>
                <input type="date" value={taskFormDueDate} onChange={(e) => setTaskFormDueDate(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Time</label>
                <input type="time" value={taskFormDueTime} onChange={(e) => setTaskFormDueTime(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
              </div>
            </div>

            <div className="p-2.5 rounded border space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Recurrence</label>
                <select
                  value={taskFormRecurrence}
                  onChange={(e) => setTaskFormRecurrence(e.target.value as ReminderRecurrenceMode)}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                >
                  <option value="once">One-time task</option>
                  <option value="daily">Daily</option>
                  <option value="weekdays">Weekdays (Mon–Fri)</option>
                  <option value="weekends">Weekends (Sat–Sun)</option>
                  <option value="selected_weekdays">Selected weekdays</option>
                  <option value="every_n_days">Every N days</option>
                  <option value="every_n_weeks">Every N weeks</option>
                  <option value="every_n_months">Every N months</option>
                  <option value="every_n_years">Every N years</option>
                  <option value="interval_hours">Every N hours</option>
                  <option value="interval_minutes">Every N minutes</option>
                </select>
              </div>

              {(taskFormRecurrence === 'every_n_days' ||
                taskFormRecurrence === 'every_n_weeks' ||
                taskFormRecurrence === 'every_n_months' ||
                taskFormRecurrence === 'every_n_years' ||
                taskFormRecurrence === 'interval_hours' ||
                taskFormRecurrence === 'interval_minutes') && (
                <div>
                  <label className="block text-[11px] mb-1">Interval</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={taskFormIntervalVal}
                    onChange={(e) => setTaskFormIntervalVal(Math.max(1, Number(e.target.value)))}
                    className="pr-input w-28 px-2 py-1 text-xs"
                  />
                </div>
              )}

              {(taskFormRecurrence === 'selected_weekdays' || taskFormRecurrence === 'every_n_weeks') && (
                <div className="flex gap-1">
                  {[
                    { day: 1, label: 'M' },
                    { day: 2, label: 'T' },
                    { day: 3, label: 'W' },
                    { day: 4, label: 'T' },
                    { day: 5, label: 'F' },
                    { day: 6, label: 'S' },
                    { day: 0, label: 'S' },
                  ].map((w) => {
                    const active = taskFormWeekdays.includes(w.day);
                    return (
                      <button
                        key={w.day}
                        type="button"
                        onClick={() =>
                          setTaskFormWeekdays((prev) =>
                            active ? prev.filter((d) => d !== w.day) : [...prev, w.day]
                          )
                        }
                        className={`flex-1 py-1 rounded text-[11px] border ${
                          active ? 'pr-btn-accent' : 'bg-[var(--pr-panel-bg)] border-[var(--pr-border)]'
                        }`}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {taskFormRecurrence !== 'once' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] mb-1">Ends</label>
                    <select
                      value={taskFormEndType}
                      onChange={(e) => setTaskFormEndType(e.target.value as any)}
                      className="pr-input w-full px-2 py-1 text-xs"
                    >
                      <option value="never">Never</option>
                      <option value="on_date">On date</option>
                      <option value="after_count">After N times</option>
                    </select>
                  </div>
                  {taskFormEndType === 'on_date' && (
                    <div>
                      <label className="block text-[11px] mb-1">End Date</label>
                      <input type="date" value={taskFormEndDate} onChange={(e) => setTaskFormEndDate(e.target.value)} className="pr-input w-full px-2 py-1 text-xs" />
                    </div>
                  )}
                  {taskFormEndType === 'after_count' && (
                    <div>
                      <label className="block text-[11px] mb-1">Count</label>
                      <input type="number" min={1} max={500} value={taskFormEndCount} onChange={(e) => setTaskFormEndCount(Number(e.target.value))} className="pr-input w-full px-2 py-1 text-xs" />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setTaskModalOpen(false)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                {editingTask ? 'Save Task' : 'Create Task'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Home Reschedule Occurrence Modal */}
      {homeReschedule && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHomeReschedule(null);
          }}
        >
          <form onSubmit={handleConfirmHomeReschedule} className="w-full max-w-sm pr-modal-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                Reschedule Occurrence
              </h4>
              <button type="button" onClick={() => setHomeReschedule(null)} className="pr-icon-btn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs truncate" style={{ color: 'var(--pr-text-secondary)' }}>
              {homeReschedule.title}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs mb-1">Date</label>
                <input
                  type="date"
                  value={homeReschedule.date}
                  onChange={(e) => setHomeReschedule((cur) => (cur ? { ...cur, date: e.target.value } : null))}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs mb-1">Time</label>
                <input
                  type="time"
                  value={homeReschedule.time}
                  onChange={(e) => setHomeReschedule((cur) => (cur ? { ...cur, time: e.target.value } : null))}
                  className="pr-input w-full px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setHomeReschedule(null)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">Confirm</button>
            </div>
          </form>
        </div>
      )}

      {/* Habit Row Context Menu */}
      {habitMenuState && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[80] min-w-[165px] py-1 rounded-lg border shadow-xl text-xs"
          style={{
            left: Math.min(habitMenuState.x, window.innerWidth - 180),
            top: Math.min(habitMenuState.y, window.innerHeight - 150),
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              const target = habitMenuState.habit;
              setHabitMenuState(null);
              setEditingHabit(target);
              setEditHabitName(target.name);
              const matchedCat =
                habitCategories.find((c) => c.id === target.categoryId || c.name === target.category) ||
                habitCategories[0];
              setEditHabitCategoryId(matchedCat?.id || '');
              setEditHabitReminderEnabled(Boolean(target.reminderEnabled));
              setEditHabitReminderTime(target.reminderTime || '09:00');
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil className="w-3.5 h-3.5" /> Edit Habit
          </button>
          <button
            type="button"
            onClick={() => {
              const target = habitMenuState.habit;
              setHabitMenuState(null);
              void handleToggleArchiveHabit(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Archive className="w-3.5 h-3.5" /> {habitMenuState.habit.archived ? 'Unarchive' : 'Archive'}
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
          <button
            type="button"
            onClick={() => {
              const target = habitMenuState.habit;
              setHabitMenuState(null);
              void handleDeleteHabit(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin
          </button>
        </div>
      )}

      {/* Edit Habit Modal */}
      {editingHabit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingHabit(null);
          }}
        >
          <form onSubmit={handleSaveHabitEdit} className="w-full max-w-sm pr-modal-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>Edit Habit</h4>
              <button type="button" onClick={() => setEditingHabit(null)} className="pr-icon-btn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Habit Name</label>
              <input
                type="text"
                required
                value={editHabitName}
                onChange={(e) => setEditHabitName(e.target.value)}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Category</label>
              <select
                value={editHabitCategoryId}
                onChange={(e) => setEditHabitCategoryId(e.target.value)}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              >
                {habitCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editHabitReminderEnabled}
                  onChange={(e) => setEditHabitReminderEnabled(e.target.checked)}
                />
                <span>Daily offline reminder (opt-in)</span>
              </label>
              {editHabitReminderEnabled && (
                <input
                  type="time"
                  value={editHabitReminderTime}
                  onChange={(e) => setEditHabitReminderTime(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs font-mono-tabular"
                />
              )}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditingHabit(null)} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">Save Habit</button>
            </div>
          </form>
        </div>
      )}

      <CategoryManagerModal
        open={habitCatModalOpen}
        initialScope="habit"
        onClose={() => setHabitCatModalOpen(false)}
      />

      {/* Quick Access Context Menu */}
      {qaMenu && (
        <div
          className="fixed z-50 min-w-[175px] rounded-lg border shadow-xl py-1 text-xs"
          style={{
            left: qaMenu.x,
            top: qaMenu.y,
            backgroundColor: 'var(--pr-modal-bg)',
            borderColor: 'var(--pr-border-strong)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const target = qaMenu.entry;
              setQaMenu(null);
              if (target.availability !== 'active') {
                setQaUnavailableTarget(target);
              } else {
                navigate(target.moduleId, {
                  entityId: target.entityId ?? null,
                  params: target.params,
                  label: target.label,
                });
              }
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open
          </button>
          <button
            type="button"
            onClick={() => {
              const target = qaMenu.entry;
              setQaMenu(null);
              pinQuickAccessTarget(
                {
                  targetKey: target.targetKey,
                  route: target.route,
                  moduleId: target.moduleId,
                  destType: target.destType,
                  entityId: target.entityId ?? null,
                  params: target.params || {},
                  label: target.label,
                  parentBreadcrumb: target.parentBreadcrumb || '',
                },
                !target.pinned
              )
                .then(() =>
                  toast(target.pinned ? `Unpinned "${target.label}"` : `Pinned "${target.label}"`, 'info')
                )
                .catch(() => {});
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
          >
            {qaMenu.entry.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            {qaMenu.entry.pinned ? 'Unpin' : 'Pin Shortcut'}
          </button>
          <button
            type="button"
            onClick={() => {
              const target = qaMenu.entry;
              setQaMenu(null);
              hideQuickAccessEntry(target.targetKey, true)
                .then(() => toast(`Hidden "${target.label}" from Quick Access`, 'info'))
                .catch(() => {});
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" /> Hide from Quick Access
          </button>
          <button
            type="button"
            onClick={() => {
              const target = qaMenu.entry;
              setQaMenu(null);
              const link = `procurator://${target.targetKey}`;
              navigator.clipboard?.writeText(link).catch(() => {});
              toast('Copied internal destination link', 'info');
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" /> Copy Internal Link
          </button>
        </div>
      )}

      {/* Explicit Unavailable Destination Fallback Modal for Archived/Deleted Pinned Shortcuts */}
      {qaUnavailableTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQaUnavailableTarget(null);
          }}
        >
          <div className="w-full max-w-sm pr-modal-panel p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-warning)' }} />
                <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                  Destination {qaUnavailableTarget.availability === 'archived' ? 'Archived' : 'Unavailable'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQaUnavailableTarget(null)}
                className="pr-icon-btn"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              <strong>{qaUnavailableTarget.label}</strong> is currently{' '}
              {qaUnavailableTarget.availability === 'archived'
                ? 'archived'
                : 'deleted or moved to Recycle Bin'}
              . Choose whether to open its nearest available parent or remove this shortcut.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setQaUnavailableTarget(null)}
                className="pr-btn px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const key = qaUnavailableTarget.targetKey;
                  setQaUnavailableTarget(null);
                  removeQuickAccessEntry(key)
                    .then(() => toast('Removed unavailable shortcut', 'info'))
                    .catch(() => {});
                }}
                className="pr-btn px-3 py-1.5 text-xs"
                style={{ color: 'var(--pr-error)' }}
              >
                Remove Shortcut
              </button>
              {qaUnavailableTarget.fallbackTarget && (
                <button
                  type="button"
                  onClick={() => {
                    const fb = qaUnavailableTarget.fallbackTarget!;
                    setQaUnavailableTarget(null);
                    navigate(fb.moduleId, {
                      entityId: fb.entityId ?? null,
                      params: fb.params,
                      label: fb.label,
                    });
                  }}
                  className="pr-btn-accent px-3 py-1.5 text-xs"
                >
                  Open {qaUnavailableTarget.fallbackTarget.label}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Direct Universal Document Reader Modal for Recently Opened Documents */}
      {readerFile && (
        <Suspense fallback={null}>
          <LazyAuthenticatedFileViewerModal
            file={readerFile}
            onClose={() => {
              setReaderFile(null);
              void loadDashboardData();
            }}
            onRequestUnlock={() => void lockApp()}
            onToast={toast}
          />
        </Suspense>
      )}
    </div>
  );
};
