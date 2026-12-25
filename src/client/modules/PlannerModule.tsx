import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Play,
  Plus,
  SkipForward,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDaysLocal,
  computeDailyTimeAllocation,
  detectScheduleOverlaps,
  formatTimeDisplay,
  getWeekDates,
  minutesToTime,
  timeToMinutes,
  todayLocalDate,
} from '../../shared/domainLogic';
import {
  generateReminderOccurrenceSlots,
  taskToRecurrenceShape,
} from '../../shared/reminderEngine';
import type {
  ActivityCategory,
  CalendarEvent,
  PlannerActivity,
  RevisionPlan,
  TaskSeriesSummary,
  TimetableTemplate,
  TrackedWorkKind,
} from '../../shared/types';
import { api } from '../api';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { EntityLinksBar } from '../components/EntityLinksBar';
import { DailyPlanningView } from '../components/planning/DailyPlanningView';
import { FullEventCalendarView } from '../components/planning/FullEventCalendarView';
import { FullTaskManagerView } from '../components/planning/FullTaskManagerView';
import { useProcurator } from '../context/ProcuratorContext';

type PlannerTab = 'tasks' | 'calendar' | 'daily-plan' | 'daily' | 'weekly' | 'timetable' | 'future';
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const PlannerModule: React.FC = () => {
  const {
    currentLocation,
    navigate,
    preferences,
    activeSession,
    refreshActiveSession,
    dataRevision,
    bumpDataRevision,
    getCategoriesForScope,
    activityCategories,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();
  const [tab, setTab] = useState<PlannerTab>(() => {
    const v = currentLocation.params?.view;
    if (v === 'tasks' || v === 'calendar' || v === 'daily-plan' || v === 'daily' || v === 'weekly' || v === 'timetable' || v === 'future') {
      return v;
    }
    return 'daily';
  });

  useEffect(() => {
    if (currentLocation.moduleId !== 'planner') return;
    const v = currentLocation.params?.view;
    if (v === 'tasks' || v === 'calendar' || v === 'daily-plan' || v === 'daily' || v === 'weekly' || v === 'timetable' || v === 'future') {
      setTab(v);
    } else if (!v) {
      setTab('daily');
    }
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.params]);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(todayLocalDate());
  const [activities, setActivities] = useState<PlannerActivity[]>([]);
  const [timetables, setTimetables] = useState<TimetableTemplate[]>([]);
  const [dayEvents, setDayEvents] = useState<CalendarEvent[]>([]);
  const [taskSeries, setTaskSeries] = useState<TaskSeriesSummary[]>([]);
  const [allRevisions, setAllRevisions] = useState<RevisionPlan[]>([]);

  // Add / Edit Activity modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ActivityCategory>('Semester');
  const [activityCategoryId, setActivityCategoryId] = useState<string>('act-cat-study');
  const [activitySubcategoryId, setActivitySubcategoryId] = useState<string>('');
  const [actDate, setActDate] = useState<string>(todayLocalDate());
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [durationMin, setDurationMin] = useState(60);
  const [unscheduled, setUnscheduled] = useState(false);
  const [deadline, setDeadline] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [notes, setNotes] = useState('');
  const [alsoAddToTasks, setAlsoAddToTasks] = useState(false);
  const [alsoAddReminder, setAlsoAddReminder] = useState(false);

  const activeActivityParents = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories]
  );

  const activitySubcategoriesForForm = useMemo(
    () =>
      activityCategories
        .filter((c) => c.parentId === activityCategoryId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories, activityCategoryId]
  );

  const learningCategories = useMemo(
    () => getCategoriesForScope('learning'),
    [getCategoriesForScope]
  );
  const defaultLearningCategory = learningCategories[0]?.name || 'Semester';

  const [ttTitle, setTtTitle] = useState('');
  const [ttEntryTitle, setTtEntryTitle] = useState('');
  const [ttEntryDay, setTtEntryDay] = useState(1);
  const [ttEntryStart, setTtEntryStart] = useState('09:00');
  const [ttEntryEnd, setTtEntryEnd] = useState('10:00');
  const [ttEntryCat, setTtEntryCat] = useState<ActivityCategory>(defaultLearningCategory);

  // Drag state for Weekly Planner & Bulk Selection
  const [dragActId, setDragActId] = useState<string | null>(null);
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([]);
  const [activitySelectMode, setActivitySelectMode] = useState(false);

  const loadData = useCallback(async () => {
    const [acts, tts, evs, tsRes, revs] = await Promise.all([
      api.get<PlannerActivity[]>('/api/planner/activities'),
      api.get<TimetableTemplate[]>('/api/planner/timetables'),
      api.get<CalendarEvent[]>('/api/events').catch(() => [] as CalendarEvent[]),
      api.get<{ series: TaskSeriesSummary[] }>('/api/tasks/series?view=all').catch(() => ({ series: [] as TaskSeriesSummary[] })),
      api.get<RevisionPlan[]>('/api/revisions').catch(() => [] as RevisionPlan[]),
    ]);
    setActivities(acts);
    setTimetables(tts);
    setDayEvents(evs);
    setTaskSeries(tsRes.series);
    setAllRevisions(revs);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData, dataRevision]);

  const projectedEvents = useMemo(
    () => dayEvents.filter((ev) => ev.date === selectedDate),
    [dayEvents, selectedDate]
  );

  const projectedDueTasks = useMemo(() => {
    const results: Array<{
      series: TaskSeriesSummary;
      occurrenceKey: string | null;
      slotsToday: number;
    }> = [];
    for (const s of taskSeries) {
      if (s.seriesStatus === 'completed' || s.paused) continue;
      if (s.isRecurring) {
        const shape = taskToRecurrenceShape(s.task);
        const slots = generateReminderOccurrenceSlots(shape, selectedDate, selectedDate, 200);
        if (slots.length > 0 || s.nextOccurrence?.effectiveDate === selectedDate) {
          const occKey =
            s.actionableOccurrence?.effectiveDate === selectedDate
              ? s.actionableOccurrence.occurrenceKey
              : slots[0]?.occurrenceKey || null;
          results.push({ series: s, occurrenceKey: occKey, slotsToday: slots.length });
        }
      } else if (!s.task.completed && s.task.dueDate === selectedDate) {
        results.push({
          series: s,
          occurrenceKey: s.actionableOccurrence?.occurrenceKey || null,
          slotsToday: 1,
        });
      }
    }
    return results;
  }, [taskSeries, selectedDate]);

  const projectedDueRevisions = useMemo(() => {
    const items: Array<{ planId: string; title: string; subtitle: string; occIndex: number }> = [];
    for (const rev of allRevisions) {
      for (const occ of rev.occurrences || []) {
        if (!occ.completed && occ.scheduledDate === selectedDate) {
          items.push({
            planId: rev.id,
            title: rev.topicName,
            subtitle: `${rev.subjectName || rev.scope} · Revision #${occ.index}`,
            occIndex: occ.index,
          });
        }
      }
    }
    return items;
  }, [allRevisions, selectedDate]);

  const dayActivities = useMemo(
    () =>
      activities
        .filter((a) => a.date === selectedDate)
        .sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99')),
    [activities, selectedDate]
  );

  const backlogActivities = useMemo(
    () => activities.filter((a) => !a.date && a.state !== 'completed'),
    [activities]
  );

  const overlaps = useMemo(() => detectScheduleOverlaps(dayActivities), [dayActivities]);
  const allocation = useMemo(() => computeDailyTimeAllocation(dayActivities), [dayActivities]);

  const weekDates = useMemo(
    () => getWeekDates(selectedDate, preferences.firstDayOfWeek),
    [selectedDate, preferences.firstDayOfWeek]
  );

  const futureActivities = useMemo(() => {
    const today = todayLocalDate();
    return activities
      .filter((a) => (a.date && a.date >= today) || a.deadline)
      .sort((a, b) => (a.deadline || a.date || '9999').localeCompare(b.deadline || b.date || '9999'));
  }, [activities]);

  const openAddForm = (presetDate: string | null = selectedDate) => {
    setEditingId(null);
    setTitle('');
    setCategory(defaultLearningCategory);
    setActivityCategoryId(activeActivityParents[0]?.id || 'act-cat-study');
    setActivitySubcategoryId('');
    setActDate(presetDate || todayLocalDate());
    setUnscheduled(presetDate === null);
    setStartTime('09:00');
    setEndTime('10:00');
    setDurationMin(60);
    setDeadline('');
    setPriority('medium');
    setNotes('');
    setAlsoAddToTasks(false);
    setAlsoAddReminder(false);
    setFormOpen(true);
  };

  const openEditForm = (act: PlannerActivity) => {
    setEditingId(act.id);
    setTitle(act.title);
    setCategory(act.category);
    setActivityCategoryId(act.activityCategoryId || activeActivityParents[0]?.id || 'act-cat-study');
    setActivitySubcategoryId(act.activitySubcategoryId || '');
    setActDate(act.date || todayLocalDate());
    setUnscheduled(!act.date);
    setStartTime(act.startTime || '09:00');
    setEndTime(act.endTime || '10:00');
    setDurationMin(act.plannedDurationMin || 60);
    setDeadline(act.deadline || '');
    setPriority(act.priority);
    setNotes(act.notes || '');
    setAlsoAddToTasks(false);
    setAlsoAddReminder(false);
    setFormOpen(true);
  };

  const syncEndFromDuration = (st: string, dur: number) => {
    setStartTime(st);
    setDurationMin(dur);
    setEndTime(minutesToTime(timeToMinutes(st) + dur));
  };

  const syncDurationFromEnd = (en: string) => {
    setEndTime(en);
    const diff = timeToMinutes(en) - timeToMinutes(startTime);
    if (diff > 0) setDurationMin(diff);
  };

  const handleSaveActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (!unscheduled && startTime && endTime && timeToMinutes(endTime) <= timeToMinutes(startTime)) {
      toast('End time must be after start time', 'warning');
      return;
    }
    const payload = {
      title: title.trim(),
      category,
      activityCategoryId: activityCategoryId || null,
      activitySubcategoryId: activitySubcategoryId || null,
      date: unscheduled ? null : actDate,
      startTime: unscheduled ? null : startTime,
      endTime: unscheduled ? null : endTime,
      plannedDurationMin: Math.max(5, Number(durationMin || 30)),
      deadline: deadline || null,
      priority,
      notes,
      alsoAddToTasks,
      alsoAddReminder,
    };
    if (editingId) {
      await api.put(`/api/planner/activities/${editingId}`, payload);
      toast('Activity updated', 'success');
    } else {
      await api.post('/api/planner/activities', payload);
      toast('Activity saved', 'success');
    }
    setFormOpen(false);
    bumpDataRevision();
    await loadData();
  };

  const closeActivityFormSafely = async () => {
    const isDirty = Boolean(title.trim() || notes.trim() || deadline);
    if (isDirty) {
      const choice = await confirmUnsavedChanges({
        title: editingId ? 'Discard Activity Edits?' : 'Discard New Activity?',
        message: 'You have unsaved details in this activity form.',
        saveLabel: editingId ? 'Save Changes' : 'Create Activity',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        if (!title.trim()) {
          toast('Activity title is required before saving', 'warning');
          return;
        }
        await handleSaveActivity({ preventDefault: () => {} } as React.FormEvent);
        return;
      }
    }
    setFormOpen(false);
  };

  const handleBulkCompleteActivities = async () => {
    if (selectedActivityIds.length === 0) return;
    await Promise.all(
      selectedActivityIds.map((id) => api.put(`/api/planner/activities/${id}`, { state: 'completed' }))
    );
    setSelectedActivityIds([]);
    bumpDataRevision();
    await loadData();
    toast('Marked selected activities completed', 'success');
  };

  const handleBulkDeleteActivities = async () => {
    const targets = dayActivities.filter((a) => selectedActivityIds.includes(a.id));
    if (targets.length === 0) return;
    const mode = await confirmDeletion({
      title: `Move ${targets.length} planned activit${targets.length === 1 ? 'y' : 'ies'} to Recycle Bin?`,
      items: targets.map((a) => ({
        name: a.title,
        kind: `Planner Activity (${a.date || 'Unscheduled'} · ${a.category} · ${a.plannedDurationMin}m)`,
      })),
      consequences: ['Removes selected time blocks from Daily and Weekly views until restored.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    await Promise.all(targets.map((a) => api.del(`/api/planner/activities/${a.id}`)));
    setSelectedActivityIds([]);
    setActivitySelectMode(false);
    bumpDataRevision();
    await loadData();
    toast(`Moved ${targets.length} activit${targets.length === 1 ? 'y' : 'ies'} to Recycle Bin`, 'info');
  };

  const handleStartActivity = async (act: PlannerActivity) => {
    if (activeSession) {
      toast('Finish or pause the active session first', 'warning');
      return;
    }
    await api.post('/api/sessions/start', {
      title: act.title,
      subtitle: act.category,
      category: act.category,
      trackedWorkKind: act.trackedWorkKind,
      activityCategoryId: act.activityCategoryId || null,
      activitySubcategoryId: act.activitySubcategoryId || null,
      activityId: act.id,
      projectId: act.linkedProjectId,
    });
    await refreshActiveSession();
    bumpDataRevision();
    toast(`Started "${act.title}"`, 'success');
  };

  const handleUpdateState = async (act: PlannerActivity, state: PlannerActivity['state']) => {
    const patch: Record<string, unknown> = { state };
    if (state === 'postponed' && act.date) {
      patch.date = addDaysLocal(act.date, 1);
      patch.state = 'planned';
    }
    await api.put(`/api/planner/activities/${act.id}`, patch);
    bumpDataRevision();
    await loadData();
    toast(state === 'postponed' ? 'Postponed to next day' : `Marked ${state}`, 'info');
  };

  const handleCopyDayToTomorrow = async () => {
    if (dayActivities.length === 0) return;
    const tomorrow = addDaysLocal(selectedDate, 1);
    for (const a of dayActivities) {
      await api.post('/api/planner/activities', {
        title: a.title,
        category: a.category,
        trackedWorkKind: a.trackedWorkKind,
        activityCategoryId: a.activityCategoryId || null,
        activitySubcategoryId: a.activitySubcategoryId || null,
        date: tomorrow,
        startTime: a.startTime,
        endTime: a.endTime,
        plannedDurationMin: a.plannedDurationMin,
        priority: a.priority,
        notes: a.notes,
      });
    }
    bumpDataRevision();
    await loadData();
    toast(`Copied ${dayActivities.length} planned blocks to ${tomorrow}`, 'success');
  };

  const handleDropOnDay = async (targetDate: string) => {
    if (!dragActId) return;
    const act = activities.find((a) => a.id === dragActId);
    setDragActId(null);
    if (!act || act.date === targetDate) return;
    await api.put(`/api/planner/activities/${act.id}`, { date: targetDate });
    bumpDataRevision();
    await loadData();
    toast(`Moved "${act.title}" to ${targetDate}`, 'success');
  };

  const handleCreateTimetable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ttTitle.trim()) return;
    await api.post('/api/planner/timetables', { title: ttTitle.trim(), active: true, entries: [] });
    setTtTitle('');
    await loadData();
    toast('Timetable template created', 'success');
  };

  const handleAddTimetableEntry = async (tt: TimetableTemplate) => {
    if (!ttEntryTitle.trim()) return;
    const nextEntries = [
      ...tt.entries,
      {
        id: `${Date.now()}`,
        weekday: ttEntryDay,
        startTime: ttEntryStart,
        endTime: ttEntryEnd,
        title: ttEntryTitle.trim(),
        category: ttEntryCat,
        trackedWorkKind: ttEntryCat === 'Project' ? 'project' : ttEntryCat === 'Revision' ? 'revision' : 'study',
      },
    ];
    await api.put(`/api/planner/timetables/${tt.id}`, { entries: nextEntries });
    setTtEntryTitle('');
    await loadData();
    toast('Recurring slot added to template', 'success');
  };

  const handleApplyTimetableToDate = async (tt: TimetableTemplate, targetDate: string) => {
    const dow = new Date(`${targetDate}T12:00:00`).getDay();
    const matching = tt.entries.filter((e) => e.weekday === dow);
    if (matching.length === 0) {
      toast('No template slots for this weekday', 'info');
      return;
    }
    let added = 0;
    for (const entry of matching) {
      const skipped = tt.exceptions.some((ex) => ex.entryId === entry.id && ex.date === targetDate && ex.action === 'skip');
      if (skipped) continue;
      // Avoid duplicate materialization
      const already = activities.some(
        (a) => a.templateId === tt.id && a.date === targetDate && a.title === entry.title && a.startTime === entry.startTime
      );
      if (already) continue;
      await api.post('/api/planner/activities', {
        title: entry.title,
        category: entry.category,
        trackedWorkKind: entry.trackedWorkKind,
        date: targetDate,
        startTime: entry.startTime,
        endTime: entry.endTime,
        plannedDurationMin: Math.max(15, timeToMinutes(entry.endTime) - timeToMinutes(entry.startTime)),
        templateId: tt.id,
      });
      added++;
    }
    await loadData();
    toast(added > 0 ? `Applied ${added} slots to ${targetDate}` : 'All slots already materialized for this date', 'success');
  };

  return (
    <div className="p-4 max-w-[1440px] w-full mx-auto space-y-4">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-lg" style={{ color: 'var(--pr-heading)' }}>
            Planner
          </h1>
          <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            Daily schedule, weekly rescheduling, recurring timetable templates, and dated future commitments
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg border overflow-x-auto max-w-full" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
            {(
              [
                ['tasks', 'Task Manager'],
                ['calendar', 'Event Calendar'],
                ...(preferences.showDailyPlanningView || tab === 'daily-plan'
                  ? ([['daily-plan', 'Daily Planning']] as Array<[PlannerTab, string]>)
                  : []),
                ['daily', 'Daily Schedule'],
                ['weekly', 'Weekly Planner'],
                ['timetable', 'Timetable'],
                ['future', 'Future Schedule'],
              ] as Array<[PlannerTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  navigate('planner', { params: { view: id }, label });
                }}
                className="px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                style={{
                  backgroundColor: tab === id ? 'var(--pr-accent)' : 'transparent',
                  color: tab === id ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {tab !== 'tasks' && tab !== 'calendar' && tab !== 'daily-plan' && (
            <>
              <button
                type="button"
                onClick={() => setCatManagerOpen(true)}
                className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1 whitespace-nowrap"
              >
                <Tag className="w-3.5 h-3.5" /> Categories
              </button>

              <button
                type="button"
                onClick={() => openAddForm(selectedDate)}
                className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> Add Activity
              </button>
            </>
          )}
        </div>
      </div>

      {/* FULL-SCREEN TASK MANAGER */}
      {tab === 'tasks' && <FullTaskManagerView />}

      {/* FULL-SCREEN EVENT CALENDAR */}
      {tab === 'calendar' && <FullEventCalendarView />}

      {/* OPTIONAL DAILY PLANNING VIEW */}
      {tab === 'daily-plan' && <DailyPlanningView />}

      {/* TAB 1: DAILY SCHEDULE */}
      {tab === 'daily' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)] gap-4">
          <div className="pr-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedDate(addDaysLocal(selectedDate, -1))}
                  className="pr-btn p-1.5"
                  aria-label="Previous day"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="pr-input px-2.5 py-1 text-xs font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={() => setSelectedDate(addDaysLocal(selectedDate, 1))}
                  className="pr-btn p-1.5"
                  aria-label="Next day"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayLocalDate())}
                  className="pr-btn px-2.5 py-1 text-xs"
                >
                  Today
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                {dayActivities.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActivitySelectMode((v) => !v);
                      setSelectedActivityIds([]);
                    }}
                    className="pr-btn px-2.5 py-1 text-xs"
                  >
                    {activitySelectMode ? 'Done Selecting' : 'Select'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyDayToTomorrow}
                  disabled={dayActivities.length === 0}
                  className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
                >
                  <Copy className="w-3 h-3" /> Copy to Tomorrow
                </button>
              </div>
            </div>

            {activitySelectMode && dayActivities.length > 0 && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border text-xs"
                style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedActivityIds(
                        selectedActivityIds.length === dayActivities.length ? [] : dayActivities.map((a) => a.id)
                      )
                    }
                    className="pr-btn px-2 py-0.5 text-[11px]"
                  >
                    {selectedActivityIds.length === dayActivities.length ? 'Clear All' : 'Select All'}
                  </button>
                  <span style={{ color: 'var(--pr-text-secondary)' }}>
                    {selectedActivityIds.length} selected
                  </span>
                </div>
                {selectedActivityIds.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={handleBulkCompleteActivities} className="pr-btn px-2.5 py-1 text-[11px]">
                      <Check className="w-3 h-3 inline mr-1" /> Complete
                    </button>
                    <button
                      type="button"
                      onClick={handleBulkDeleteActivities}
                      className="pr-btn px-2.5 py-1 text-[11px]"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Trash2 className="w-3 h-3 inline mr-1" /> Delete
                    </button>
                  </div>
                )}
              </div>
            )}

            {overlaps.length > 0 && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded border text-xs"
                style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-warning)' }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {overlaps.length} overlapping interval{overlaps.length > 1 ? 's' : ''} detected. Occupied daily allocation uses the union of intervals ({allocation.occupiedMinutes}m occupied vs {allocation.rawCategorySumMinutes}m raw sum).
                </span>
              </div>
            )}

            {dayActivities.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-sm" style={{ color: 'var(--pr-text-secondary)' }}>
                  No activities scheduled for {selectedDate}.
                </p>
                <button type="button" onClick={() => openAddForm(selectedDate)} className="pr-btn px-3 py-1.5 text-xs">
                  Schedule First Block
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {dayActivities.map((act) => {
                  const isSelected = selectedActivityIds.includes(act.id);
                  return (
                  <div
                    key={act.id}
                    className="p-3 rounded border flex flex-wrap items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    {activitySelectMode && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() =>
                          setSelectedActivityIds((prev) =>
                            prev.includes(act.id) ? prev.filter((id) => id !== act.id) : [...prev, act.id]
                          )
                        }
                        className="accent-[var(--pr-accent)]"
                        aria-label={`Select ${act.title}`}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-xs" style={{ color: 'var(--pr-accent)' }}>
                          {act.startTime
                            ? `${formatTimeDisplay(act.startTime, preferences.timeFormat)} – ${formatTimeDisplay(act.endTime, preferences.timeFormat)}`
                            : 'Flexible'}
                        </span>
                        <span className="text-sm font-medium truncate">{act.title}</span>
                      </div>
                      <div className="text-xs mt-0.5 flex flex-wrap items-center gap-2" style={{ color: 'var(--pr-text-secondary)' }}>
                        <span>{act.category}</span>
                        <span>·</span>
                        <span>
                          {activityCategories.find((c) => c.id === act.activityCategoryId)?.name ||
                            act.trackedWorkKind.replace('_', ' ')}
                        </span>
                        <span>·</span>
                        <span className="font-mono-tabular">
                          Planned {act.plannedDurationMin}m
                          {act.actualDurationSec > 0 ? ` / Actual ${Math.round(act.actualDurationSec / 60)}m` : ''}
                        </span>
                        <span>·</span>
                        <span className="capitalize">{act.state}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {act.state !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => handleStartActivity(act)}
                          className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
                          title="Start activity timer"
                        >
                          <Play className="w-3 h-3" /> Start
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleUpdateState(act, act.state === 'completed' ? 'planned' : 'completed')}
                        className="pr-btn p-1.5"
                        title="Toggle complete"
                      >
                        <Check className="w-3.5 h-3.5" style={{ color: 'var(--pr-success)' }} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateState(act, 'postponed')}
                        className="pr-btn p-1.5"
                        title="Postpone to next day"
                      >
                        <SkipForward className="w-3.5 h-3.5" style={{ color: 'var(--pr-warning)' }} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(act)}
                        className="pr-btn px-2 py-1 text-xs"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const mode = await confirmDeletion({
                            title: `Move "${act.title}" to Recycle Bin?`,
                            items: [
                              {
                                name: act.title,
                                kind: `Planner Activity (${act.date || 'Unscheduled'} · ${act.category} · ${act.plannedDurationMin}m)`,
                              },
                            ],
                            consequences: ['Removes the time block from Daily and Weekly Planner views.'],
                            reversibleNote: 'Restorable from Settings -> Recycle Bin.',
                            allowSoftDelete: true,
                            allowPermanentDelete: false,
                          });
                          if (mode === 'cancel') return;
                          await api.del(`/api/planner/activities/${act.id}`);
                          bumpDataRevision();
                          await loadData();
                          toast('Moved activity to Recycle Bin', 'info');
                        }}
                        className="pr-btn p-1.5"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                      </button>
                    </div>
                  </div>
                );
                })}
              </div>
            )}
          </div>

          {/* Right column: Daily Time Allocation + Unscheduled Backlog */}
          <div className="space-y-4">
            <div className="pr-panel p-4 space-y-3">
              <h3 className="font-display font-semibold text-sm flex items-center gap-1.5">
                <Clock className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Daily Time Allocation
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div style={{ color: 'var(--pr-text-secondary)' }}>Scheduled (Union)</div>
                  <div className="font-mono-tabular text-base font-semibold mt-0.5">
                    {Math.floor(allocation.occupiedMinutes / 60)}h {allocation.occupiedMinutes % 60}m
                  </div>
                </div>
                <div className="p-2.5 rounded border" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}>
                  <div style={{ color: 'var(--pr-text-secondary)' }}>Free Time (24h)</div>
                  <div className="font-mono-tabular text-base font-semibold mt-0.5">
                    {Math.floor(allocation.freeMinutes / 60)}h {allocation.freeMinutes % 60}m
                  </div>
                </div>
              </div>
              <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                <div
                  className="h-full"
                  style={{
                    width: `${Math.min(100, (allocation.occupiedMinutes / 1440) * 100)}%`,
                    backgroundColor: 'var(--pr-progress-fill)',
                  }}
                />
              </div>
            </div>

            <div className="pr-panel p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-semibold text-sm">Unscheduled Backlog</h3>
                <button type="button" onClick={() => openAddForm(null)} className="pr-btn px-2 py-1 text-xs">
                  + Backlog
                </button>
              </div>
              {backlogActivities.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No unscheduled activities queued.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {backlogActivities.map((b) => (
                    <div
                      key={b.id}
                      className="p-2 rounded border text-xs flex items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{b.title}</div>
                        <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {b.priority} · Est. {b.plannedDurationMin}m
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.put(`/api/planner/activities/${b.id}`, {
                            date: selectedDate,
                            startTime: '09:00',
                            endTime: minutesToTime(540 + b.plannedDurationMin),
                          });
                          bumpDataRevision();
                          await loadData();
                          toast(`Scheduled on ${selectedDate}`, 'success');
                        }}
                        className="pr-btn px-2 py-1 text-[11px] shrink-0"
                      >
                        Schedule
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Read-only Canonical Projections for Selected Day (Zero Duplicate Records) */}
            {(projectedEvents.length > 0 || projectedDueTasks.length > 0 || projectedDueRevisions.length > 0) && (
              <div className="pr-panel p-4 space-y-2.5">
                <h3 className="font-display font-semibold text-sm flex items-center gap-1.5">
                  <CalendarIcon className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> On This Day
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Canonical projections from Event Calendar, Tasks, and Revision & Review
                </p>
                <div className="space-y-1.5 text-xs">
                  {projectedEvents.map((ev) => (
                    <div
                      key={`ev-${ev.id}`}
                      className="p-2 rounded border"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="font-medium truncate">{ev.name}</div>
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Event · {ev.allDay ? 'All day' : formatTimeDisplay(ev.startTime, preferences.timeFormat)}
                      </div>
                    </div>
                  ))}
                  {projectedDueTasks.map(({ series, occurrenceKey, slotsToday }) => (
                    <div
                      key={`tk-${series.id}`}
                      className="p-2 rounded border flex items-center justify-between gap-2"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{series.title}</div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                          {series.isRecurring
                            ? `${series.recurrenceLabel}${slotsToday > 1 ? ` · ${slotsToday} today` : ''}`
                            : `Task due · Priority ${series.priority}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/api/tasks/${series.id}/complete`, {
                            occurrenceKey: occurrenceKey || undefined,
                            completed: true,
                          });
                          bumpDataRevision();
                          await loadData();
                          toast(
                            series.isRecurring
                              ? `Completed occurrence for "${series.title}"`
                              : `Completed "${series.title}"`,
                            'success'
                          );
                        }}
                        className="pr-btn px-2 py-0.5 text-[11px] shrink-0 cursor-pointer"
                        title="Complete current occurrence"
                      >
                        <Check className="w-3 h-3 text-emerald-500" />
                      </button>
                    </div>
                  ))}
                  {projectedDueRevisions.map((rv) => (
                    <div
                      key={`rv-${rv.planId}-${rv.occIndex}`}
                      className="p-2 rounded border"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="font-medium truncate">{rv.title}</div>
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {rv.subtitle}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: WEEKLY PLANNER (7-day drag-and-drop rescheduling) */}
      {tab === 'weekly' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSelectedDate(addDaysLocal(selectedDate, -7))} className="pr-btn p-1.5">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-mono-tabular font-medium">
                {weekDates[0]} — {weekDates[6]}
              </span>
              <button type="button" onClick={() => setSelectedDate(addDaysLocal(selectedDate, 7))} className="pr-btn p-1.5">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Drag cards between days to reschedule while preserving stable IDs
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5">
            {weekDates.map((d) => {
              const items = activities
                .filter((a) => a.date === d)
                .sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99'));
              const totalMin = items.reduce((s, x) => s + x.plannedDurationMin, 0);
              const dow = new Date(`${d}T12:00:00`).getDay();
              return (
                <div
                  key={d}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropOnDay(d)}
                  className="pr-panel p-2.5 min-h-[340px] flex flex-col gap-2"
                  style={{ borderColor: d === todayLocalDate() ? 'var(--pr-accent)' : 'var(--pr-border)' }}
                >
                  <div className="flex items-center justify-between pb-1.5 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                    <div>
                      <div className="text-xs font-semibold">{WEEKDAY_NAMES[dow]}</div>
                      <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                        {d.slice(5)} · {totalMin}m
                      </div>
                    </div>
                    <button type="button" onClick={() => openAddForm(d)} className="p-1 rounded hover:bg-[var(--pr-button-hover)]">
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="space-y-1.5 flex-1">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => setDragActId(item.id)}
                        onDragEnd={() => setDragActId(null)}
                        onClick={() => openEditForm(item)}
                        className="p-2 rounded border text-xs cursor-grab active:cursor-grabbing hover:border-[var(--pr-accent)]"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--pr-accent)' }}>
                          {item.startTime ? formatTimeDisplay(item.startTime, preferences.timeFormat) : 'Anytime'}
                        </div>
                        <div className="font-medium truncate">{item.title}</div>
                        <div className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {item.category} · {item.plannedDurationMin}m
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: TIMETABLE TEMPLATES */}
      {tab === 'timetable' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateTimetable} className="pr-panel p-3 flex items-center gap-2">
            <input
              type="text"
              value={ttTitle}
              onChange={(e) => setTtTitle(e.target.value)}
              placeholder="New recurring timetable name (e.g. Semester Weekday Routine)..."
              className="pr-input flex-1 px-3 py-1.5 text-xs"
            />
            <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
              Create Template
            </button>
          </form>

          {timetables.length === 0 ? (
            <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No recurring timetable templates yet. Create one above to manage repeating weekday slots and single-occurrence exceptions.
            </div>
          ) : (
            timetables.map((tt) => (
              <div key={tt.id} className="pr-panel p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-semibold text-sm">{tt.title}</h3>
                    <span className="text-xs" style={{ color: tt.active ? 'var(--pr-success)' : 'var(--pr-text-secondary)' }}>
                      {tt.active ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleApplyTimetableToDate(tt, selectedDate)}
                      className="pr-btn-accent px-3 py-1 text-xs"
                    >
                      Apply to {selectedDate}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.put(`/api/planner/timetables/${tt.id}`, { active: !tt.active });
                        await loadData();
                      }}
                      className="pr-btn px-2.5 py-1 text-xs"
                    >
                      {tt.active ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const mode = await confirmDeletion({
                          title: `Move timetable "${tt.title}" to Recycle Bin?`,
                          items: [{ name: tt.title, kind: `Timetable Template (${tt.entries.length} slot(s))` }],
                          consequences: ['Already materialized daily activities stay on their scheduled dates.'],
                          reversibleNote: 'Restorable from Settings -> Recycle Bin.',
                          allowSoftDelete: true,
                          allowPermanentDelete: false,
                        });
                        if (mode === 'cancel') return;
                        await api.del(`/api/planner/timetables/${tt.id}`);
                        await loadData();
                        toast('Moved timetable template to Recycle Bin', 'info');
                      }}
                      className="pr-btn p-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                    </button>
                  </div>
                </div>

                {/* Add slot row */}
                <div className="grid grid-cols-2 md:grid-cols-7 gap-2 items-end">
                  <input
                    type="text"
                    value={ttEntryTitle}
                    onChange={(e) => setTtEntryTitle(e.target.value)}
                    placeholder="Slot title"
                    className="pr-input px-2.5 py-1.5 text-xs md:col-span-2"
                  />
                  <select
                    value={ttEntryCat}
                    onChange={(e) => setTtEntryCat(e.target.value as ActivityCategory)}
                    className="pr-input px-2 py-1.5 text-xs"
                  >
                    {learningCategories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={ttEntryDay}
                    onChange={(e) => setTtEntryDay(Number(e.target.value))}
                    className="pr-input px-2 py-1.5 text-xs"
                  >
                    {WEEKDAY_NAMES.map((w, idx) => (
                      <option key={w} value={idx}>
                        {w}
                      </option>
                    ))}
                  </select>
                  <input type="time" value={ttEntryStart} onChange={(e) => setTtEntryStart(e.target.value)} className="pr-input px-2 py-1.5 text-xs" />
                  <input type="time" value={ttEntryEnd} onChange={(e) => setTtEntryEnd(e.target.value)} className="pr-input px-2 py-1.5 text-xs" />
                  <button type="button" onClick={() => handleAddTimetableEntry(tt)} className="pr-btn px-3 py-1.5 text-xs">
                    + Add Slot
                  </button>
                </div>

                {tt.entries.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {tt.entries.map((en) => (
                      <div
                        key={en.id}
                        className="p-2 rounded border text-xs flex items-center justify-between"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <div>
                          <div className="font-medium">{en.title}</div>
                          <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                            {WEEKDAY_NAMES[en.weekday]} · {en.startTime}–{en.endTime}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.put(`/api/planner/timetables/${tt.id}`, {
                              entries: tt.entries.filter((x) => x.id !== en.id),
                            });
                            await loadData();
                          }}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 4: FUTURE SCHEDULE */}
      {tab === 'future' && (
        <div className="pr-panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-semibold text-sm flex items-center gap-1.5">
              <CalendarIcon className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Dated Future Commitments & Deadlines
            </h3>
            <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Distinct from long-term Goals in Future Plans
            </span>
          </div>
          {futureActivities.length === 0 ? (
            <p className="text-xs py-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
              No upcoming dated activities or deadlines.
            </p>
          ) : (
            <div className="space-y-1.5">
              {futureActivities.map((fa) => (
                <div
                  key={fa.id}
                  className="p-2.5 rounded border text-xs flex items-center justify-between gap-3"
                  style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <div>
                    <div className="font-medium">{fa.title}</div>
                    <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      {fa.category} · Priority: {fa.priority}
                      {fa.date ? ` · Scheduled: ${fa.date}` : ''}
                      {fa.deadline ? ` · Deadline: ${fa.deadline}` : ''}
                    </div>
                  </div>
                  <button type="button" onClick={() => openEditForm(fa)} className="pr-btn px-2.5 py-1 text-xs">
                    Edit
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT ACTIVITY MODAL */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeActivityFormSafely();
          }}
        >
          <form onSubmit={handleSaveActivity} className="w-full max-w-lg rounded-lg border p-4 space-y-3" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">{editingId ? 'Edit Activity' : 'Add Activity'}</h4>
              <button type="button" onClick={() => void closeActivityFormSafely()}><X className="w-4 h-4" /></button>
            </div>

            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Activity title"
              className="pr-input w-full px-3 py-2 text-xs"
              autoFocus
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>Schedule Label</label>
                  <button
                    type="button"
                    onClick={() => setCatManagerOpen(true)}
                    className="text-[11px] hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    Manage
                  </button>
                </div>
                <select value={category} onChange={(e) => setCategory(e.target.value as ActivityCategory)} className="pr-input w-full px-2.5 py-1.5 text-xs">
                  {learningCategories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
                  {!learningCategories.some((c) => c.name === category) && (
                    <option value={category}>{category}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Activity Category</label>
                <select
                  value={activityCategoryId}
                  onChange={(e) => {
                    setActivityCategoryId(e.target.value);
                    setActivitySubcategoryId('');
                  }}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  {activeActivityParents.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Subcategory</label>
                <select
                  value={activitySubcategoryId}
                  onChange={(e) => setActivitySubcategoryId(e.target.value)}
                  disabled={activitySubcategoriesForForm.length === 0}
                  className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                >
                  <option value="">None</option>
                  {activitySubcategoriesForForm.map((sub) => (
                    <option key={sub.id} value={sub.id}>{sub.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={unscheduled} onChange={(e) => setUnscheduled(e.target.checked)} className="accent-[var(--pr-accent)]" />
              Save to Unscheduled Backlog (no fixed time slot)
            </label>

            {!unscheduled && (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Date</label>
                  <input type="date" value={actDate} onChange={(e) => setActDate(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Start</label>
                  <input type="time" value={startTime} onChange={(e) => syncEndFromDuration(e.target.value, durationMin)} className="pr-input w-full px-2 py-1.5 text-xs" />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>End</label>
                  <input type="time" value={endTime} onChange={(e) => syncDurationFromEnd(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Est. Duration (min)</label>
                <input type="number" min={5} value={durationMin} onChange={(e) => syncEndFromDuration(startTime, Number(e.target.value))} className="pr-input w-full px-2 py-1.5 text-xs font-mono-tabular" />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Priority</label>
                <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="pr-input w-full px-2 py-1.5 text-xs">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>Deadline (optional)</label>
                <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="pr-input w-full px-2 py-1.5 text-xs" />
              </div>
            </div>

            {!editingId && (
              <div className="flex flex-wrap gap-4 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={alsoAddToTasks} onChange={(e) => setAlsoAddToTasks(e.target.checked)} className="accent-[var(--pr-accent)]" />
                  Also add to Tasks
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={alsoAddReminder} onChange={(e) => setAlsoAddReminder(e.target.checked)} className="accent-[var(--pr-accent)]" />
                  Add reminder
                </label>
              </div>
            )}

            {editingId && (
              <EntityLinksBar
                entityType="activity"
                entityId={editingId}
                compact
                label="Linked Notes, Tasks, Projects & Events"
              />
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => void closeActivityFormSafely()} className="pr-btn px-3 py-1.5 text-xs">Cancel</button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">{editingId ? 'Save Changes' : 'Create Activity'}</button>
            </div>
          </form>
        </div>
      )}

      <CategoryManagerModal
        open={catManagerOpen}
        initialScope="learning"
        onClose={() => setCatManagerOpen(false)}
      />
    </div>
  );
};
