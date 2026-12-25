import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Flag,
  GripHorizontal,
  MapPin,
  PanelRight,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  addDaysLocal,
  formatTimeDisplay,
  getWeekDates,
  minutesToTime,
  timeToMinutes,
  todayLocalDate,
} from '../../../shared/domainLogic';
import {
  DEFAULT_EVENT_CATEGORY_COLORS,
  computeEventCountdown,
  formatHumanDateShort,
  formatHumanDateWithWeekday,
  getEventCategoryColor,
} from '../../../shared/dateTimeEngine';
import type { IcsParseResult, ParsedIcsEvent } from '../../../shared/icsEngine';
import { daysInMonth, formatLocalDateParts, parseLocalDateParts, weekdayOfLocalDate } from '../../../shared/reminderEngine';
import type {
  CalendarEvent,
  CalendarOccurrenceProjection,
  TaskItem,
} from '../../../shared/types';
import { api, downloadAuthorizedFile } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { CategoryManagerModal } from '../CategoryManagerModal';
import { EventEditorModal } from './EventEditorModal';
import { MarkdownDescriptionView } from './MarkdownDescriptionEditor';
import { SmartDateTimePicker } from './SmartDateTimePicker';
import { TaskEditorModal } from './TaskEditorModal';

type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda' | 'year' | 'timeline';

const VIEW_MODES: Array<{ id: CalendarViewMode; label: string }> = [
  { id: 'month', label: 'Month' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'year', label: 'Year' },
  { id: 'timeline', label: 'Timeline' },
];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 06:00 to 23:00

interface UndoAction {
  label: string;
  undo: () => Promise<void>;
}

export const FullEventCalendarView: React.FC = () => {
  const { categories, refreshCategories, preferences, dataRevision, bumpDataRevision, confirmDeletion, toast } =
    useProcurator();

  const today = todayLocalDate();
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [search, setSearch] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
  const [showTasksLayer, setShowTasksLayer] = useState(true);
  const [showMilestonesLayer, setShowMilestonesLayer] = useState(true);
  const [showRevisionsLayer, setShowRevisionsLayer] = useState(false);
  const [showTaskSidebar, setShowTaskSidebar] = useState(true);

  const [feedItems, setFeedItems] = useState<CalendarOccurrenceProjection[]>([]);
  const [allEvents, setAllEvents] = useState<CalendarEvent[]>([]);
  const [allTasks, setAllTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Month drag-to-select range for multi-day event creation
  const [rangeDragStart, setRangeDragStart] = useState<string | null>(null);
  const [rangeDragEnd, setRangeDragEnd] = useState<string | null>(null);

  // Dragging events or tasks
  const [dragPayload, setDragPayload] = useState<
    | { kind: 'event'; event: CalendarEvent; occurrenceKey?: string }
    | { kind: 'task'; task: TaskItem }
    | null
  >(null);

  // Undo notification bar
  const [undoBar, setUndoBar] = useState<UndoAction | null>(null);

  // Modals
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [editingOccDate, setEditingOccDate] = useState<string | null>(null);
  const [modalStartDate, setModalStartDate] = useState<string | null>(null);
  const [modalEndDate, setModalEndDate] = useState<string | null>(null);
  const [modalStartTime, setModalStartTime] = useState<string | null | undefined>(undefined);
  const [modalEndTime, setModalEndTime] = useState<string | null | undefined>(undefined);

  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [catManagerOpen, setCatManagerOpen] = useState(false);

  // ICS Import modal
  const [icsModalOpen, setIcsModalOpen] = useState(false);
  const [icsPreview, setIcsPreview] = useState<IcsParseResult | null>(null);
  const [icsSkipDuplicates, setIcsSkipDuplicates] = useState(true);
  const [icsImporting, setIcsImporting] = useState(false);
  const icsFileInputRef = useRef<HTMLInputElement | null>(null);

  const selParts = useMemo(() => parseLocalDateParts(selectedDate), [selectedDate]);

  const eventCategories = useMemo(() => {
    const list = categories.filter((c) => c.scope === 'event' && !c.archived);
    if (list.length > 0) return list;
    return Object.entries(DEFAULT_EVENT_CATEGORY_COLORS).map(([name, color]) => ({ id: name, name, color }));
  }, [categories]);

  // Compute fetch range for current viewMode
  const fetchBounds = useMemo(() => {
    if (viewMode === 'year') {
      return {
        start: `${selParts.year}-01-01`,
        end: `${selParts.year}-12-31`,
      };
    }
    if (viewMode === 'agenda' || viewMode === 'timeline') {
      return {
        start: addDaysLocal(selectedDate, -7),
        end: addDaysLocal(selectedDate, 90),
      };
    }
    if (viewMode === 'week') {
      const wd = getWeekDates(selectedDate, preferences.firstDayOfWeek);
      return { start: wd[0], end: wd[wd.length - 1] };
    }
    if (viewMode === 'day') {
      return { start: selectedDate, end: selectedDate };
    }
    // Month view (padded by 7 days each side)
    const first = formatLocalDateParts(selParts.year, selParts.month, 1);
    const last = formatLocalDateParts(selParts.year, selParts.month, daysInMonth(selParts.year, selParts.month));
    return {
      start: addDaysLocal(first, -7),
      end: addDaysLocal(last, 7),
    };
  }, [viewMode, selectedDate, selParts.year, selParts.month, preferences.firstDayOfWeek]);

  const loadCalendarData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        start: fetchBounds.start,
        end: fetchBounds.end,
        includeTasks: String(showTasksLayer),
        includeMilestones: String(showMilestonesLayer),
        includeRevisions: String(showRevisionsLayer),
      });
      const [rangeRes, tks] = await Promise.all([
        api.get<{ items: CalendarOccurrenceProjection[]; events: CalendarEvent[] }>(`/api/calendar/range?${qs.toString()}`),
        api.get<TaskItem[]>('/api/tasks').catch(() => [] as TaskItem[]),
      ]);
      setFeedItems(rangeRes.items || []);
      setAllEvents(rangeRes.events || []);
      setAllTasks(tks || []);
    } finally {
      setLoading(false);
    }
  }, [fetchBounds.start, fetchBounds.end, showTasksLayer, showMilestonesLayer, showRevisionsLayer]);

  useEffect(() => {
    void loadCalendarData();
  }, [loadCalendarData, dataRevision]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feedItems.filter((item) => {
      if (q) {
        const hay = `${item.title} ${item.description || ''} ${item.category || ''} ${item.location || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (selectedCategories.size > 0 && item.sourceType === 'event') {
        if (!selectedCategories.has(item.category || 'Other')) return false;
      }
      return true;
    });
  }, [feedItems, search, selectedCategories]);

  // Index items by date (including multi-day expansion across every covered date!)
  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarOccurrenceProjection[]>();
    for (const item of filteredItems) {
      const start = item.date;
      const end = item.endDate && item.endDate >= start ? item.endDate : start;
      let cursor = start;
      let guard = 0;
      while (cursor <= end && guard < 62) {
        if (!map.has(cursor)) map.set(cursor, []);
        map.get(cursor)!.push(item);
        cursor = addDaysLocal(cursor, 1);
        guard++;
      }
    }
    return map;
  }, [filteredItems]);

  const eventDates = useMemo(() => new Set(allEvents.map((e) => e.date).filter(Boolean)), [allEvents]);
  const taskDates = useMemo(
    () => new Set(allTasks.map((t) => t.dueDate).filter((d): d is string => Boolean(d))),
    [allTasks]
  );

  const sidebarTasks = useMemo(
    () => allTasks.filter((t) => !t.completed && t.status !== 'cancelled').slice(0, 40),
    [allTasks]
  );

  // Navigation Prev/Next
  const stepNavigation = (dir: -1 | 1) => {
    if (viewMode === 'day') {
      setSelectedDate(addDaysLocal(selectedDate, dir));
    } else if (viewMode === 'week') {
      setSelectedDate(addDaysLocal(selectedDate, dir * 7));
    } else if (viewMode === 'year') {
      setSelectedDate(formatLocalDateParts(selParts.year + dir, selParts.month, 1));
    } else {
      let m = selParts.month + dir;
      let y = selParts.year;
      if (m < 1) {
        m = 12;
        y -= 1;
      } else if (m > 12) {
        m = 1;
        y += 1;
      }
      const d = Math.min(selParts.day, daysInMonth(y, m));
      setSelectedDate(formatLocalDateParts(y, m, d));
    }
  };

  const openCreateEvent = (start: string, end?: string, startT?: string | null, endT?: string | null) => {
    setEditingEvent(null);
    setEditingOccDate(null);
    setModalStartDate(start);
    setModalEndDate(end || start);
    setModalStartTime(startT);
    setModalEndTime(endT);
    setEventModalOpen(true);
  };

  const openEditProjection = (item: CalendarOccurrenceProjection) => {
    if (item.sourceType === 'event' && item.event) {
      setEditingEvent(item.event);
      setEditingOccDate(item.occurrenceKey ? item.date : null);
      setEventModalOpen(true);
    } else if (item.sourceType === 'task' && item.task) {
      setEditingTask(item.task);
      setTaskModalOpen(true);
    }
  };

  // Drag & Drop reschedule handler with Undo
  const handleDropOnSlot = async (targetDate: string, targetTime?: string) => {
    if (!dragPayload) return;
    const payload = dragPayload;
    setDragPayload(null);

    if (payload.kind === 'task') {
      const prevDate = payload.task.dueDate;
      const prevTime = payload.task.dueTime || null;
      const prevAllDay = payload.task.allDay;
      await api.put(`/api/tasks/${payload.task.id}`, {
        dueDate: targetDate,
        dueTime: targetTime ?? prevTime,
        allDay: targetTime ? false : prevAllDay,
      });
      bumpDataRevision();
      setUndoBar({
        label: `Scheduled task "${payload.task.title}" to ${formatHumanDateShort(targetDate)}${targetTime ? ` at ${formatTimeDisplay(targetTime, preferences.timeFormat)}` : ''}`,
        undo: async () => {
          await api.put(`/api/tasks/${payload.task.id}`, { dueDate: prevDate, dueTime: prevTime, allDay: prevAllDay });
          bumpDataRevision();
          await loadCalendarData();
        },
      });
      await loadCalendarData();
      return;
    }

    // Event drop
    const ev = payload.event;
    const prevDate = ev.date;
    const prevEndDate = ev.endDate || ev.date;
    const prevStart = ev.startTime;
    const prevEnd = ev.endTime;
    const spanDays = Math.max(
      0,
      Math.round((new Date(`${prevEndDate}T12:00:00`).getTime() - new Date(`${prevDate}T12:00:00`).getTime()) / 86400000)
    );
    const nextEndDate = addDaysLocal(targetDate, spanDays);
    let nextStart = prevStart;
    let nextEnd = prevEnd;
    let nextAllDay = ev.allDay;
    if (targetTime) {
      const dur = prevStart && prevEnd ? Math.max(30, timeToMinutes(prevEnd) - timeToMinutes(prevStart)) : 60;
      nextStart = targetTime;
      nextEnd = minutesToTime(Math.min(23 * 60 + 55, timeToMinutes(targetTime) + dur));
      nextAllDay = false;
    }

    const isRec = Boolean(ev.recurrence && ev.recurrence !== 'once' && payload.occurrenceKey);
    await api.put(`/api/events/${ev.id}`, {
      date: targetDate,
      endDate: nextEndDate,
      startTime: nextStart,
      endTime: nextEnd,
      allDay: nextAllDay,
      ...(isRec ? { editScope: 'occurrence', occurrenceKey: payload.occurrenceKey, scheduledDate: payload.occurrenceKey } : {}),
    });
    bumpDataRevision();
    setUndoBar({
      label: `Moved "${ev.name}" to ${formatHumanDateShort(targetDate)}${nextStart && !nextAllDay ? ` (${formatTimeDisplay(nextStart, preferences.timeFormat)})` : ''}`,
      undo: async () => {
        await api.put(`/api/events/${ev.id}`, {
          date: prevDate,
          endDate: prevEndDate,
          startTime: prevStart,
          endTime: prevEnd,
          allDay: ev.allDay,
          ...(isRec ? { editScope: 'occurrence', occurrenceKey: payload.occurrenceKey, scheduledDate: payload.occurrenceKey } : {}),
        });
        bumpDataRevision();
        await loadCalendarData();
      },
    });
    await loadCalendarData();
  };

  // Resize event duration by +/- 30 min in Week/Day views
  const handleResizeDuration = async (ev: CalendarEvent, deltaMinutes: number) => {
    if (!ev.startTime) return;
    const prevEnd = ev.endTime;
    const startMin = timeToMinutes(ev.startTime);
    const curEndMin = prevEnd ? timeToMinutes(prevEnd) : startMin + 60;
    const nextEndMin = Math.min(23 * 60 + 45, Math.max(startMin + 30, curEndMin + deltaMinutes));
    const nextEnd = minutesToTime(nextEndMin);
    await api.put(`/api/events/${ev.id}`, { endTime: nextEnd, allDay: false });
    bumpDataRevision();
    setUndoBar({
      label: `Resized "${ev.name}" end time to ${formatTimeDisplay(nextEnd, preferences.timeFormat)}`,
      undo: async () => {
        await api.put(`/api/events/${ev.id}`, { endTime: prevEnd });
        bumpDataRevision();
        await loadCalendarData();
      },
    });
    await loadCalendarData();
  };

  // ICS Export (authenticated!)
  const handleExportIcs = async () => {
    try {
      await downloadAuthorizedFile('/api/calendar/export.ics', `procurator-calendar-${today}.ics`);
      toast('Exported calendar (.ics)', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to export .ics', 'error');
    }
  };

  // ICS File Load -> Preview
  const handleIcsFileSelected = async (file: File) => {
    try {
      const text = await file.text();
      const preview = await api.post<IcsParseResult>('/api/calendar/import/preview', { icsContent: text });
      setIcsPreview(preview);
      setIcsModalOpen(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to parse .ics file', 'error');
    }
  };

  const handleCommitIcsImport = async () => {
    if (!icsPreview) return;
    setIcsImporting(true);
    try {
      const res = await api.post<{ importedCount: number; skippedCount: number }>('/api/calendar/import/commit', {
        events: icsPreview.events,
        skipDuplicates: icsSkipDuplicates,
      });
      toast(`Imported ${res.importedCount} event(s), skipped ${res.skippedCount}`, 'success');
      setIcsModalOpen(false);
      setIcsPreview(null);
      bumpDataRevision();
      await loadCalendarData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setIcsImporting(false);
    }
  };

  // Month grid cells
  const monthGridCells = useMemo(() => {
    const firstIso = formatLocalDateParts(selParts.year, selParts.month, 1);
    const startDow = weekdayOfLocalDate(firstIso);
    const dim = daysInMonth(selParts.year, selParts.month);
    const cells: Array<{ iso: string; day: number; inMonth: boolean; dow: number }> = [];
    for (let i = startDow - 1; i >= 0; i--) {
      const iso = addDaysLocal(firstIso, -(i + 1));
      const p = parseLocalDateParts(iso);
      cells.push({ iso, day: p.day, inMonth: false, dow: weekdayOfLocalDate(iso) });
    }
    for (let d = 1; d <= dim; d++) {
      const iso = formatLocalDateParts(selParts.year, selParts.month, d);
      cells.push({ iso, day: d, inMonth: true, dow: weekdayOfLocalDate(iso) });
    }
    const lastIso = formatLocalDateParts(selParts.year, selParts.month, dim);
    let extra = 1;
    while (cells.length % 7 !== 0) {
      const iso = addDaysLocal(lastIso, extra++);
      const p = parseLocalDateParts(iso);
      cells.push({ iso, day: p.day, inMonth: false, dow: weekdayOfLocalDate(iso) });
    }
    return cells;
  }, [selParts.year, selParts.month]);

  const weekDates = useMemo(
    () => getWeekDates(selectedDate, preferences.firstDayOfWeek),
    [selectedDate, preferences.firstDayOfWeek]
  );

  const yearsOptions = useMemo(() => {
    const list: number[] = [];
    for (let y = selParts.year - 10; y <= selParts.year + 15; y++) list.push(y);
    return list;
  }, [selParts.year]);

  // Helper to check if iso is inside drag range
  const isInDragRange = (iso: string) => {
    if (!rangeDragStart || !rangeDragEnd) return false;
    const lo = rangeDragStart <= rangeDragEnd ? rangeDragStart : rangeDragEnd;
    const hi = rangeDragStart <= rangeDragEnd ? rangeDragEnd : rangeDragStart;
    return iso >= lo && iso <= hi;
  };

  return (
    <div className="space-y-3">
      {/* Top Toolbar */}
      <div
        className="rounded-xl border p-3 space-y-2.5"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Navigation & View Switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="pr-btn text-xs py-1.5 px-2.5" onClick={() => setSelectedDate(today)}>
              Today
            </button>
            <button type="button" className="pr-btn p-1.5" aria-label="Previous" onClick={() => stepNavigation(-1)}>
              <ChevronLeft size={14} />
            </button>
            <button type="button" className="pr-btn p-1.5" aria-label="Next" onClick={() => stepNavigation(1)}>
              <ChevronRight size={14} />
            </button>
            <select
              aria-label="Month"
              className="pr-input text-xs py-1 px-2"
              value={selParts.month}
              onChange={(e) => {
                const m = Number(e.target.value);
                setSelectedDate(formatLocalDateParts(selParts.year, m, Math.min(selParts.day, daysInMonth(selParts.year, m))));
              }}
            >
              {MONTH_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>{name}</option>
              ))}
            </select>
            <select
              aria-label="Year"
              className="pr-input text-xs py-1 px-2"
              value={selParts.year}
              onChange={(e) => {
                const y = Number(e.target.value);
                setSelectedDate(formatLocalDateParts(y, selParts.month, Math.min(selParts.day, daysInMonth(y, selParts.month))));
              }}
            >
              {yearsOptions.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <div className="w-44">
              <SmartDateTimePicker
                date={selectedDate}
                showTime={false}
                allowClear={false}
                compact
                eventDates={eventDates}
                taskDates={taskDates}
                onChange={(n) => n.date && setSelectedDate(n.date)}
              />
            </div>
          </div>

          {/* View Mode Buttons */}
          <div className="flex flex-wrap items-center gap-1">
            {VIEW_MODES.map((vm) => (
              <button
                key={vm.id}
                type="button"
                onClick={() => setViewMode(vm.id)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor: viewMode === vm.id ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                  color: viewMode === vm.id ? '#FFFFFF' : 'var(--pr-text-secondary)',
                }}
              >
                {vm.label}
              </button>
            ))}
          </div>
        </div>

        {/* Second Row: Search, Layers, ICS, Sidebar toggle, + New Event */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative min-w-[200px] max-w-xs flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-60" />
              <input
                className="pr-input text-xs py-1 pl-8 w-full"
                placeholder="Search events, locations, tasks..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <label className="flex items-center gap-1 text-xs cursor-pointer">
              <input type="checkbox" checked={showTasksLayer} onChange={(e) => setShowTasksLayer(e.target.checked)} />
              <span>Tasks</span>
            </label>
            <label className="flex items-center gap-1 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={showMilestonesLayer}
                onChange={(e) => setShowMilestonesLayer(e.target.checked)}
              />
              <span>Milestones</span>
            </label>
            <label className="flex items-center gap-1 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={showRevisionsLayer}
                onChange={(e) => setShowRevisionsLayer(e.target.checked)}
              />
              <span>Revisions</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={icsFileInputRef}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleIcsFileSelected(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2 flex items-center gap-1"
              onClick={() => icsFileInputRef.current?.click()}
              title="Import local .ics calendar file"
            >
              <Upload size={12} /> Import .ics
            </button>
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2 flex items-center gap-1"
              onClick={() => void handleExportIcs()}
              title="Export calendar to .ics"
            >
              <Download size={12} /> Export .ics
            </button>
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2 flex items-center gap-1"
              onClick={() => setCatManagerOpen(true)}
            >
              <Settings size={12} /> Categories
            </button>
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2 flex items-center gap-1"
              style={{ borderColor: showTaskSidebar ? 'var(--pr-accent)' : undefined }}
              onClick={() => setShowTaskSidebar((v) => !v)}
              title="Toggle draggable tasks sidebar"
            >
              <PanelRight size={12} /> Tasks Dock
            </button>
            <button
              type="button"
              className="pr-btn-accent text-xs py-1 px-3 flex items-center gap-1"
              onClick={() => openCreateEvent(selectedDate)}
            >
              <Plus size={13} /> New Event
            </button>
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="flex flex-wrap items-center gap-1 pt-1">
          <button
            type="button"
            className="px-2 py-0.5 rounded text-[11px] border"
            style={{
              borderColor: selectedCategories.size === 0 ? 'var(--pr-accent)' : 'var(--pr-border)',
              backgroundColor: selectedCategories.size === 0 ? 'var(--pr-accent)' : 'transparent',
              color: selectedCategories.size === 0 ? '#FFFFFF' : 'var(--pr-text-secondary)',
            }}
            onClick={() => setSelectedCategories(new Set())}
          >
            All Categories
          </button>
          {eventCategories.map((c) => {
            const active = selectedCategories.has(c.name);
            const col = getEventCategoryColor(c.name, c.color);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  setSelectedCategories((prev) => {
                    const next = new Set(prev);
                    if (next.has(c.name)) next.delete(c.name);
                    else next.add(c.name);
                    return next;
                  })
                }
                className="px-2 py-0.5 rounded text-[11px] border inline-flex items-center gap-1"
                style={{
                  borderColor: active ? col : 'var(--pr-border)',
                  backgroundColor: active ? `${col}22` : 'transparent',
                  color: active ? col : 'var(--pr-text-secondary)',
                }}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col }} />
                {c.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Undo Bar after Drag/Drop or Resize */}
      {undoBar && (
        <div
          className="rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs"
          style={{ borderColor: 'var(--pr-accent)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <span>{undoBar.label}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="pr-btn-accent text-xs py-0.5 px-2.5 flex items-center gap-1"
              onClick={async () => {
                const fn = undoBar.undo;
                setUndoBar(null);
                await fn();
                toast('Schedule change undone', 'info');
              }}
            >
              <RotateCcw size={11} /> Undo
            </button>
            <button type="button" className="p-0.5 opacity-70 hover:opacity-100" onClick={() => setUndoBar(null)}>
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {/* Main Content + Optional Draggable Tasks Dock */}
      <div className="flex flex-col lg:flex-row gap-3 items-start">
        <div className="flex-1 min-w-0 w-full">
          {/* MONTH VIEW */}
          {viewMode === 'month' && (
            <div
              className="rounded-xl border p-3 space-y-2 select-none"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
              onMouseUp={() => {
                if (rangeDragStart && rangeDragEnd && rangeDragStart !== rangeDragEnd) {
                  const lo = rangeDragStart <= rangeDragEnd ? rangeDragStart : rangeDragEnd;
                  const hi = rangeDragStart <= rangeDragEnd ? rangeDragEnd : rangeDragStart;
                  openCreateEvent(lo, hi, null, null);
                }
                setRangeDragStart(null);
                setRangeDragEnd(null);
              }}
            >
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                <span>Double-click any date to create an event · Drag across dates for multi-day event · Drop events/tasks onto dates</span>
                {loading && <span>Syncing...</span>}
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold">
                {WD_SHORT.map((w, i) => (
                  <div key={w} className="py-1" style={{ color: i === 0 || i === 6 ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}>
                    {w}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {monthGridCells.map((cell) => {
                  const dayItems = itemsByDate.get(cell.iso) || [];
                  const isToday = cell.iso === today;
                  const isSel = cell.iso === selectedDate;
                  const isWeekend = cell.dow === 0 || cell.dow === 6;
                  const inDrag = isInDragRange(cell.iso);

                  return (
                    <div
                      key={cell.iso}
                      onMouseDown={(e) => {
                        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
                        setSelectedDate(cell.iso);
                        setRangeDragStart(cell.iso);
                        setRangeDragEnd(cell.iso);
                      }}
                      onMouseEnter={() => {
                        if (rangeDragStart) setRangeDragEnd(cell.iso);
                      }}
                      onDoubleClick={() => openCreateEvent(cell.iso)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => void handleDropOnSlot(cell.iso)}
                      className="min-h-[106px] rounded-lg border p-1.5 space-y-1 transition-colors"
                      style={{
                        borderColor: inDrag
                          ? 'var(--pr-accent)'
                          : isSel
                          ? 'var(--pr-accent)'
                          : isToday
                          ? 'var(--pr-calendar-accent)'
                          : 'var(--pr-border)',
                        backgroundColor: inDrag
                          ? 'rgba(59,130,246,0.16)'
                          : isToday
                          ? 'rgba(59,130,246,0.06)'
                          : isWeekend
                          ? 'var(--pr-panel-alt-bg)'
                          : 'var(--pr-app-bg)',
                        opacity: cell.inMonth ? 1 : 0.45,
                      }}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className="w-5 h-5 rounded-full flex items-center justify-center font-semibold"
                          style={{
                            backgroundColor: isToday ? 'var(--pr-accent)' : 'transparent',
                            color: isToday ? '#FFFFFF' : 'var(--pr-heading)',
                          }}
                        >
                          {cell.day}
                        </span>
                        {dayItems.length > 0 && (
                          <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {dayItems.length}
                          </span>
                        )}
                      </div>

                      <div className="space-y-0.5">
                        {dayItems.slice(0, 4).map((item) => (
                          <button
                            key={`${item.occurrenceId}-${cell.iso}`}
                            type="button"
                            draggable={item.sourceType === 'event' || item.sourceType === 'task'}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              if (item.sourceType === 'event' && item.event) {
                                setDragPayload({ kind: 'event', event: item.event, occurrenceKey: item.occurrenceKey });
                              } else if (item.sourceType === 'task' && item.task) {
                                setDragPayload({ kind: 'task', task: item.task });
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditProjection(item);
                            }}
                            className="w-full text-left px-1.5 py-0.5 rounded text-[10px] truncate flex items-center gap-1 hover:opacity-90"
                            style={{
                              backgroundColor: `${item.color}24`,
                              color: 'var(--pr-heading)',
                              border: `1px solid ${item.color}55`,
                            }}
                            title={`${item.title}${item.startTime ? ` (${formatTimeDisplay(item.startTime, preferences.timeFormat)})` : ''}`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                            <span className="truncate">
                              {item.startTime && !item.allDay ? `${formatTimeDisplay(item.startTime, preferences.timeFormat)} ` : ''}
                              {item.title}
                            </span>
                          </button>
                        ))}
                        {dayItems.length > 4 && (
                          <button
                            type="button"
                            className="text-[10px] pl-1 hover:underline"
                            style={{ color: 'var(--pr-accent)' }}
                            onClick={() => {
                              setSelectedDate(cell.iso);
                              setViewMode('day');
                            }}
                          >
                            +{dayItems.length - 4} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* WEEK VIEW (Hourly Time-Block Grid + Drag + Resize) */}
          {viewMode === 'week' && (
            <div
              className="rounded-xl border overflow-x-auto"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
            >
              <div className="min-w-[760px]">
                {/* Day Headers */}
                <div className="grid grid-cols-[64px_repeat(7,1fr)] border-b" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="p-2 text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>Time</div>
                  {weekDates.map((d) => {
                    const p = parseLocalDateParts(d);
                    const isToday = d === today;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setSelectedDate(d)}
                        className="p-2 text-center border-l text-xs"
                        style={{
                          borderColor: 'var(--pr-border)',
                          backgroundColor: d === selectedDate ? 'rgba(59,130,246,0.1)' : 'transparent',
                        }}
                      >
                        <div className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {WD_SHORT[weekdayOfLocalDate(d)]}
                        </div>
                        <div className="font-semibold" style={{ color: isToday ? 'var(--pr-accent)' : 'var(--pr-heading)' }}>
                          {p.day} {MONTH_SHORT[p.month - 1]}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* All-Day Strip */}
                <div className="grid grid-cols-[64px_repeat(7,1fr)] border-b" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                  <div className="p-1.5 text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>All day</div>
                  {weekDates.map((d) => {
                    const allDayItems = (itemsByDate.get(d) || []).filter((i) => i.allDay || !i.startTime);
                    return (
                      <div
                        key={d}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => void handleDropOnSlot(d)}
                        className="p-1 border-l space-y-0.5 min-h-[34px]"
                        style={{ borderColor: 'var(--pr-border)' }}
                      >
                        {allDayItems.map((it) => (
                          <button
                            key={it.occurrenceId}
                            type="button"
                            onClick={() => openEditProjection(it)}
                            className="w-full text-left px-1.5 py-0.5 rounded text-[10px] truncate block"
                            style={{ backgroundColor: `${it.color}25`, color: 'var(--pr-heading)' }}
                          >
                            {it.title}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>

                {/* Hourly Rows */}
                {HOURS.map((hr) => {
                  const hhmm = `${String(hr).padStart(2, '0')}:00`;
                  return (
                    <div key={hr} className="grid grid-cols-[64px_repeat(7,1fr)] border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                      <div className="p-1.5 text-[10px] text-right pr-2" style={{ color: 'var(--pr-text-muted)' }}>
                        {formatTimeDisplay(hhmm, preferences.timeFormat)}
                      </div>
                      {weekDates.map((d) => {
                        const slotItems = (itemsByDate.get(d) || []).filter((it) => {
                          if (it.allDay || !it.startTime) return false;
                          return Math.floor(timeToMinutes(it.startTime) / 60) === hr;
                        });
                        return (
                          <div
                            key={`${d}-${hr}`}
                            onDoubleClick={() => openCreateEvent(d, d, hhmm, `${String(Math.min(23, hr + 1)).padStart(2, '0')}:00`)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => void handleDropOnSlot(d, hhmm)}
                            className="border-l p-1 min-h-[46px] space-y-1 hover:bg-[var(--pr-panel-alt-bg)] transition-colors"
                            style={{ borderColor: 'var(--pr-border)' }}
                          >
                            {slotItems.map((it) => (
                              <div
                                key={it.occurrenceId}
                                draggable={it.sourceType === 'event' || it.sourceType === 'task'}
                                onDragStart={() => {
                                  if (it.sourceType === 'event' && it.event) {
                                    setDragPayload({ kind: 'event', event: it.event, occurrenceKey: it.occurrenceKey });
                                  } else if (it.sourceType === 'task' && it.task) {
                                    setDragPayload({ kind: 'task', task: it.task });
                                  }
                                }}
                                onClick={() => openEditProjection(it)}
                                className="rounded px-1.5 py-1 text-[10px] cursor-pointer space-y-0.5"
                                style={{
                                  backgroundColor: `${it.color}28`,
                                  border: `1px solid ${it.color}66`,
                                }}
                              >
                                <div className="font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>{it.title}</div>
                                <div className="flex items-center justify-between gap-1 text-[9px]" style={{ color: 'var(--pr-text-secondary)' }}>
                                  <span>
                                    {it.startTime ? formatTimeDisplay(it.startTime, preferences.timeFormat) : ''}
                                    {it.endTime ? `–${formatTimeDisplay(it.endTime, preferences.timeFormat)}` : ''}
                                  </span>
                                  {it.sourceType === 'event' && it.event && (
                                    <span className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                                      <button
                                        type="button"
                                        title="Shorten 30 min"
                                        className="px-1 rounded border"
                                        style={{ borderColor: 'var(--pr-border)' }}
                                        onClick={() => void handleResizeDuration(it.event!, -30)}
                                      >
                                        -
                                      </button>
                                      <button
                                        type="button"
                                        title="Extend 30 min"
                                        className="px-1 rounded border"
                                        style={{ borderColor: 'var(--pr-border)' }}
                                        onClick={() => void handleResizeDuration(it.event!, 30)}
                                      >
                                        +
                                      </button>
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* DAY VIEW (Hourly Timeline + All-Day Header) */}
          {viewMode === 'day' && (
            <div className="rounded-xl border p-3 space-y-3" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {formatHumanDateWithWeekday(selectedDate)}
                </h3>
                <button
                  type="button"
                  className="pr-btn text-xs py-1 px-2.5 flex items-center gap-1"
                  onClick={() => openCreateEvent(selectedDate)}
                >
                  <Plus size={12} /> Add on this day
                </button>
              </div>

              {/* All-day items */}
              {(itemsByDate.get(selectedDate) || []).filter((i) => i.allDay || !i.startTime).length > 0 && (
                <div className="rounded-lg border p-2 space-y-1" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                    All-day events, deadlines &amp; milestones
                  </div>
                  {(itemsByDate.get(selectedDate) || [])
                    .filter((i) => i.allDay || !i.startTime)
                    .map((it) => (
                      <button
                        key={it.occurrenceId}
                        type="button"
                        onClick={() => openEditProjection(it)}
                        className="w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between"
                        style={{ backgroundColor: `${it.color}22`, color: 'var(--pr-heading)' }}
                      >
                        <span className="font-medium">{it.title}</span>
                        <span className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>{it.category}</span>
                      </button>
                    ))}
                </div>
              )}

              {/* Hourly timeline */}
              <div className="divide-y border rounded-lg overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
                {HOURS.map((hr) => {
                  const hhmm = `${String(hr).padStart(2, '0')}:00`;
                  const slotItems = (itemsByDate.get(selectedDate) || []).filter((it) => {
                    if (it.allDay || !it.startTime) return false;
                    return Math.floor(timeToMinutes(it.startTime) / 60) === hr;
                  });
                  return (
                    <div
                      key={hr}
                      onDoubleClick={() =>
                        openCreateEvent(selectedDate, selectedDate, hhmm, `${String(Math.min(23, hr + 1)).padStart(2, '0')}:00`)
                      }
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => void handleDropOnSlot(selectedDate, hhmm)}
                      className="flex items-stretch min-h-[48px]"
                      style={{ borderColor: 'var(--pr-border)' }}
                    >
                      <div className="w-20 p-2 text-[11px] text-right border-r shrink-0" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                        {formatTimeDisplay(hhmm, preferences.timeFormat)}
                      </div>
                      <div className="flex-1 p-1.5 space-y-1.5">
                        {slotItems.map((it) => (
                          <div
                            key={it.occurrenceId}
                            onClick={() => openEditProjection(it)}
                            className="rounded-lg px-3 py-2 text-xs cursor-pointer flex items-center justify-between gap-2"
                            style={{ backgroundColor: `${it.color}22`, border: `1px solid ${it.color}66` }}
                          >
                            <div>
                              <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>{it.title}</div>
                              <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                                {it.startTime ? formatTimeDisplay(it.startTime, preferences.timeFormat) : ''}
                                {it.endTime ? ` – ${formatTimeDisplay(it.endTime, preferences.timeFormat)}` : ''}
                                {it.location ? ` · ${it.location}` : ''}
                              </div>
                            </div>
                            {it.sourceType === 'event' && it.event && (
                              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="pr-btn text-[10px] py-0.5 px-1.5"
                                  onClick={() => void handleResizeDuration(it.event!, -30)}
                                >
                                  -30m
                                </button>
                                <button
                                  type="button"
                                  className="pr-btn text-[10px] py-0.5 px-1.5"
                                  onClick={() => void handleResizeDuration(it.event!, 30)}
                                >
                                  +30m
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* AGENDA VIEW */}
          {viewMode === 'agenda' && (
            <div className="space-y-3">
              {itemsByDate.size === 0 ? (
                <div className="rounded-xl border p-8 text-center text-xs" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-muted)' }}>
                  No scheduled events or deadlines in this window.
                </div>
              ) : (
                Array.from(itemsByDate.entries())
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([dateKey, items]) => (
                    <div
                      key={dateKey}
                      className="rounded-xl border p-3.5 space-y-2"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                    >
                      <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                        <span className="text-xs font-semibold" style={{ color: dateKey === today ? 'var(--pr-accent)' : 'var(--pr-heading)' }}>
                          {dateKey === today ? `Today · ${formatHumanDateWithWeekday(dateKey)}` : formatHumanDateWithWeekday(dateKey)}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                          {items.length} {items.length === 1 ? 'item' : 'items'}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {items.map((it) => {
                          const cd = it.event ? computeEventCountdown(it.event) : null;
                          return (
                            <div
                              key={it.occurrenceId}
                              className="rounded-lg border p-2.5 flex items-start justify-between gap-3"
                              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <span className="w-2.5 h-2.5 rounded-full mt-1 shrink-0" style={{ backgroundColor: it.color }} />
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                                      {it.title}
                                    </span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                                      {it.sourceType === 'event' ? it.category : it.sourceType}
                                    </span>
                                    {cd && (
                                      <span className="text-[10px]" style={{ color: 'var(--pr-accent)' }}>
                                        {cd.label}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] flex flex-wrap items-center gap-3" style={{ color: 'var(--pr-text-secondary)' }}>
                                    <span className="inline-flex items-center gap-1">
                                      <Clock size={11} />
                                      {it.allDay || !it.startTime
                                        ? 'All day'
                                        : `${formatTimeDisplay(it.startTime, preferences.timeFormat)}${
                                            it.endTime ? `–${formatTimeDisplay(it.endTime, preferences.timeFormat)}` : ''
                                          }`}
                                    </span>
                                    {it.location && (
                                      <span className="inline-flex items-center gap-1">
                                        <MapPin size={11} /> {it.location}
                                      </span>
                                    )}
                                    {it.link && (
                                      <a
                                        href={it.link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 hover:underline"
                                        style={{ color: 'var(--pr-accent)' }}
                                      >
                                        <ExternalLink size={11} /> Meeting Link
                                      </a>
                                    )}
                                  </div>
                                  {it.description && <MarkdownDescriptionView markdown={it.description} compact />}
                                </div>
                              </div>
                              {(it.sourceType === 'event' || it.sourceType === 'task') && (
                                <button
                                  type="button"
                                  className="pr-btn text-[11px] py-1 px-2 shrink-0"
                                  onClick={() => openEditProjection(it)}
                                >
                                  <Pencil size={11} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
              )}
            </div>
          )}

          {/* YEAR VIEW (12-Month Overview) */}
          {viewMode === 'year' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {MONTH_NAMES.map((mName, idx) => {
                const mNum = idx + 1;
                const first = formatLocalDateParts(selParts.year, mNum, 1);
                const startDow = weekdayOfLocalDate(first);
                const dim = daysInMonth(selParts.year, mNum);
                const cells: Array<{ iso: string | null; day: number | null }> = [];
                for (let i = 0; i < startDow; i++) cells.push({ iso: null, day: null });
                for (let d = 1; d <= dim; d++) cells.push({ iso: formatLocalDateParts(selParts.year, mNum, d), day: d });
                return (
                  <div
                    key={mName}
                    className="rounded-xl border p-2.5 space-y-1.5"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                  >
                    <button
                      type="button"
                      className="text-xs font-semibold hover:underline"
                      style={{ color: 'var(--pr-heading)' }}
                      onClick={() => {
                        setSelectedDate(first);
                        setViewMode('month');
                      }}
                    >
                      {mName} {selParts.year}
                    </button>
                    <div className="grid grid-cols-7 gap-0.5 text-center text-[9px]">
                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => (
                        <div key={i} style={{ color: 'var(--pr-text-muted)' }}>{w}</div>
                      ))}
                      {cells.map((c, i) => {
                        if (!c.iso || !c.day) return <div key={i} className="h-5" />;
                        const cnt = (itemsByDate.get(c.iso) || []).length;
                        const isToday = c.iso === today;
                        return (
                          <button
                            key={c.iso}
                            type="button"
                            onClick={() => {
                              setSelectedDate(c.iso!);
                              setViewMode('day');
                            }}
                            className="h-5 rounded flex flex-col items-center justify-center relative text-[10px]"
                            style={{
                              backgroundColor: isToday
                                ? 'var(--pr-accent)'
                                : cnt > 0
                                ? 'rgba(59,130,246,0.18)'
                                : 'transparent',
                              color: isToday ? '#FFFFFF' : 'var(--pr-text-primary)',
                              fontWeight: cnt > 0 || isToday ? 600 : 400,
                            }}
                            title={cnt > 0 ? `${cnt} scheduled item(s)` : undefined}
                          >
                            {c.day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* TIMELINE VIEW */}
          {viewMode === 'timeline' && (
            <div className="rounded-xl border p-4 space-y-2.5" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                90-Day Schedule Timeline
              </div>
              {filteredItems.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                  No scheduled items in this 90-day range.
                </p>
              ) : (
                filteredItems.map((it) => (
                  <div
                    key={it.occurrenceId}
                    onClick={() => openEditProjection(it)}
                    className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border cursor-pointer hover:border-[var(--pr-accent)]"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    <div className="flex items-center gap-2.5 min-w-[200px] flex-1">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: it.color }} />
                      <div>
                        <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>{it.title}</div>
                        <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {formatHumanDateWithWeekday(it.date)}
                          {it.endDate && it.endDate > it.date ? ` → ${formatHumanDateWithWeekday(it.endDate)}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      <span>{it.allDay || !it.startTime ? 'All day' : formatTimeDisplay(it.startTime, preferences.timeFormat)}</span>
                      <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                        {it.category}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Draggable Tasks Dock (Drag tasks directly onto calendar dates or Week/Day hours) */}
        {showTaskSidebar && (
          <aside
            className="w-full lg:w-64 shrink-0 rounded-xl border p-3 space-y-2"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Drag Tasks to Calendar
              </h3>
              <button
                type="button"
                className="p-0.5 rounded hover:opacity-80"
                onClick={() => setShowTaskSidebar(false)}
                title="Hide dock"
              >
                <X size={13} />
              </button>
            </div>
            <p className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
              Drag any task onto a date or time slot to schedule or reschedule it.
            </p>
            <div className="space-y-1.5 max-h-[540px] overflow-y-auto pr-0.5">
              {sidebarTasks.length === 0 ? (
                <p className="text-xs py-4 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                  No open tasks.
                </p>
              ) : (
                sidebarTasks.map((tk) => (
                  <div
                    key={tk.id}
                    draggable
                    onDragStart={() => setDragPayload({ kind: 'task', task: tk })}
                    onClick={() => {
                      setEditingTask(tk);
                      setTaskModalOpen(true);
                    }}
                    className="rounded-lg border px-2.5 py-2 text-xs cursor-grab hover:border-[var(--pr-accent)] space-y-0.5"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    <div className="font-medium truncate" style={{ color: 'var(--pr-heading)' }}>{tk.title}</div>
                    <div className="text-[10px] flex items-center justify-between" style={{ color: 'var(--pr-text-muted)' }}>
                      <span>{tk.dueDate ? formatHumanDateShort(tk.dueDate) : 'Unscheduled'}</span>
                      <span>{tk.category || 'General'}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ICS Import Preview & Confirmation Modal */}
      {icsModalOpen &&
        icsPreview &&
        createPortal(
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center p-4"
            style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
            data-pr-modal-open="true"
            onClick={() => setIcsModalOpen(false)}
          >
            <div
              className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
              style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    Import Calendar (.ics) Preview
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Found {icsPreview.events.length} event(s) · {icsPreview.duplicateCount} potential duplicate(s)
                  </p>
                </div>
                <button type="button" onClick={() => setIcsModalOpen(false)} className="p-1">
                  <X size={16} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={icsSkipDuplicates}
                    onChange={(e) => setIcsSkipDuplicates(e.target.checked)}
                  />
                  <span>Automatically skip duplicate events ({icsPreview.duplicateCount})</span>
                </label>

                {icsPreview.errors.length > 0 && (
                  <div className="rounded p-2 text-[11px] border" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                    {icsPreview.errors.join(' · ')}
                  </div>
                )}

                <div className="space-y-1.5">
                  {icsPreview.events.map((ev: ParsedIcsEvent, i: number) => {
                    const isDup = Boolean(ev.duplicateOfId);
                    return (
                      <div
                        key={i}
                        className="rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2"
                        style={{
                          borderColor: isDup ? 'var(--pr-warning)' : 'var(--pr-border)',
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                          opacity: isDup && icsSkipDuplicates ? 0.55 : 1,
                        }}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{ev.name}</div>
                          <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            {ev.date}
                            {ev.endDate && ev.endDate > ev.date ? ` → ${ev.endDate}` : ''}
                            {ev.allDay ? ' · All day' : ev.startTime ? ` · ${ev.startTime}` : ''}
                          </div>
                        </div>
                        {isDup && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded border shrink-0" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-warning)' }}>
                            Duplicate
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                <button type="button" className="pr-btn text-xs py-1.5 px-3" onClick={() => setIcsModalOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={icsImporting || icsPreview.events.length === 0}
                  className="pr-btn-accent text-xs py-1.5 px-4"
                  onClick={() => void handleCommitIcsImport()}
                >
                  {icsImporting ? 'Importing...' : 'Confirm Import'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      <EventEditorModal
        open={eventModalOpen}
        event={editingEvent}
        occurrenceDate={editingOccDate}
        initialStartDate={modalStartDate}
        initialEndDate={modalEndDate}
        initialStartTime={modalStartTime}
        initialEndTime={modalEndTime}
        eventDates={eventDates}
        taskDates={taskDates}
        onClose={() => {
          setEventModalOpen(false);
          setEditingEvent(null);
          setEditingOccDate(null);
        }}
        onSaved={() => void loadCalendarData()}
      />

      <TaskEditorModal
        open={taskModalOpen}
        task={editingTask}
        eventDates={eventDates}
        taskDates={taskDates}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        onSaved={() => void loadCalendarData()}
      />

      <CategoryManagerModal
        open={catManagerOpen}
        initialScope="event"
        lockScope
        onClose={() => setCatManagerOpen(false)}
        onChanged={() => void refreshCategories()}
      />
    </div>
  );
};
