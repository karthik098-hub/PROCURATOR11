import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bell,
  Clock,
  Info,
  Link2,
  MapPin,
  Paperclip,
  Plus,
  Repeat,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { DEFAULT_EVENT_CATEGORY_COLORS, getEventCategoryColor } from '../../../shared/dateTimeEngine';
import { isSafeHttpUrl } from '../../../shared/markdownLight';
import { formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import type {
  AcademicSubject,
  CalendarEvent,
  EventConflictCheckResult,
  ProjectRecord,
  ReminderItem,
  ReminderRecurrenceConfig,
  ReminderRecurrenceMode,
  ReminderRepeatEndType,
  TaskItem,
} from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';
import { CategoryManagerModal } from '../CategoryManagerModal';
import { ManagedFileManager } from '../ManagedFileManager';
import { MarkdownDescriptionEditor } from './MarkdownDescriptionEditor';
import { SmartDateTimePicker } from './SmartDateTimePicker';

const COLOR_SWATCHES = [
  '#3B82F6',
  '#8B5CF6',
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#10B981',
  '#06B6D4',
  '#EC4899',
  '#0EA5E9',
  '#64748B',
];

const WEEKDAY_BTNS = [
  { label: 'Sun', value: 0 },
  { label: 'Mon', value: 1 },
  { label: 'Tue', value: 2 },
  { label: 'Wed', value: 3 },
  { label: 'Thu', value: 4 },
  { label: 'Fri', value: 5 },
  { label: 'Sat', value: 6 },
];

const REMINDER_OFFSETS = [
  { label: 'At event start', minutes: 0 },
  { label: '15 minutes before', minutes: 15 },
  { label: '30 minutes before', minutes: 30 },
  { label: '1 hour before', minutes: 60 },
  { label: '1 day before', minutes: 1440 },
];

export interface EventEditorModalProps {
  open: boolean;
  event?: CalendarEvent | null;
  occurrenceDate?: string | null;
  initialStartDate?: string | null;
  initialEndDate?: string | null;
  initialStartTime?: string | null;
  initialEndTime?: string | null;
  eventDates?: Set<string>;
  taskDates?: Set<string>;
  onClose: () => void;
  onSaved: (ev: CalendarEvent) => void;
}

export const EventEditorModal: React.FC<EventEditorModalProps> = ({
  open,
  event,
  occurrenceDate,
  initialStartDate,
  initialEndDate,
  initialStartTime,
  initialEndTime,
  eventDates,
  taskDates,
  onClose,
  onSaved,
}) => {
  const { categories, refreshCategories, preferences, bumpDataRevision, toast } = useProcurator();
  const isEditing = Boolean(event?.id);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Academic');
  const [color, setColor] = useState('#3B82F6');
  const [customColorSet, setCustomColorSet] = useState(false);

  const [startDate, setStartDate] = useState<string>(todayLocalDate());
  const [endDate, setEndDate] = useState<string>(todayLocalDate());
  const [startTime, setStartTime] = useState<string | null>('09:00');
  const [endTime, setEndTime] = useState<string | null>('10:00');
  const [allDay, setAllDay] = useState(false);

  const [location, setLocation] = useState('');
  const [link, setLink] = useState('');
  const [notes, setNotes] = useState('');
  const [relatedProjectId, setRelatedProjectId] = useState('');
  const [relatedSubjectId, setRelatedSubjectId] = useState('');
  const [linkedTaskIds, setLinkedTaskIds] = useState<string[]>([]);

  // Recurrence
  const [recurrence, setRecurrence] = useState<ReminderRecurrenceMode>('once');
  const [recIntervalValue, setRecIntervalValue] = useState(1);
  const [recWeekdays, setRecWeekdays] = useState<number[]>([1]);
  const [recMonthMode, setRecMonthMode] = useState<'day_of_month' | 'nth_weekday'>('day_of_month');
  const [recNthWeekday, setRecNthWeekday] = useState(1);
  const [recWeekdayForMonth, setRecWeekdayForMonth] = useState(1);
  const [repeatEndType, setRepeatEndType] = useState<ReminderRepeatEndType>('never');
  const [repeatEndCount, setRepeatEndCount] = useState(10);
  const [repeatEndDate, setRepeatEndDate] = useState<string | null>(null);
  const [editScope, setEditScope] = useState<'series' | 'occurrence' | 'future'>('series');

  // Reminders
  const [existingReminders, setExistingReminders] = useState<ReminderItem[]>([]);
  const [draftReminders, setDraftReminders] = useState<Array<{ tempId: string; offsetMinutes: number; label: string }>>([]);
  const [remOffset, setRemOffset] = useState(30);

  // Conflicts
  const [conflictInfo, setConflictInfo] = useState<EventConflictCheckResult | null>(null);
  const [overrideConflict, setOverrideConflict] = useState(false);

  // Lookups & UI
  const [subjects, setSubjects] = useState<AcademicSubject[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [allTasks, setAllTasks] = useState<TaskItem[]>([]);
  const [activeTab, setActiveTab] = useState<'details' | 'schedule' | 'relations'>('details');
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const eventCategories = useMemo(() => {
    const list = categories.filter((c) => c.scope === 'event' && !c.archived);
    if (list.length > 0) return list;
    return Object.entries(DEFAULT_EVENT_CATEGORY_COLORS).map(([cName, cColor]) => ({
      id: cName,
      name: cName,
      color: cColor,
    }));
  }, [categories]);

  useEffect(() => {
    if (!open) return;
    void Promise.all([
      api.get<AcademicSubject[]>('/api/academics/subjects').catch(() => []),
      api.get<ProjectRecord[]>('/api/projects').catch(() => []),
      api.get<TaskItem[]>('/api/tasks').catch(() => []),
    ]).then(([subs, projs, tks]) => {
      setSubjects(subs || []);
      setProjects(projs || []);
      setAllTasks((tks || []).filter((t) => !t.completed));
      if (event?.id) {
        setLinkedTaskIds((tks || []).filter((t) => t.relatedEventId === event.id).map((t) => t.id));
      }
    });
  }, [open, event?.id]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setActiveTab('details');
    setOverrideConflict(false);
    setConflictInfo(null);
    setEditScope(occurrenceDate ? 'occurrence' : 'series');

    if (event) {
      setName(event.name || '');
      setDescription(event.description || '');
      setCategory(event.category || 'Academic');
      setColor(getEventCategoryColor(event.category, event.color));
      setCustomColorSet(Boolean(event.color));
      setStartDate(occurrenceDate || event.date || todayLocalDate());
      setEndDate(event.endDate || occurrenceDate || event.date || todayLocalDate());
      setStartTime(event.startTime || null);
      setEndTime(event.endTime || null);
      setAllDay(Boolean(event.allDay || !event.startTime));
      setLocation(event.location || '');
      setLink(event.link || '');
      setNotes(event.notes || '');
      setRelatedProjectId(event.relatedProjectId || '');
      setRelatedSubjectId(event.relatedSubjectId || '');

      const mode = (event.recurrence || 'once') as ReminderRecurrenceMode;
      setRecurrence(mode);
      const cfg = event.recurrenceConfig;
      setRecIntervalValue(cfg?.intervalValue || 1);
      setRecWeekdays(cfg?.weekdays?.length ? cfg.weekdays : [1]);
      setRecMonthMode(cfg?.monthMode === 'nth_weekday' ? 'nth_weekday' : 'day_of_month');
      setRecNthWeekday(cfg?.nthWeekday ?? 1);
      setRecWeekdayForMonth(cfg?.weekdayForMonth ?? 1);
      setRepeatEndType(event.repeatEndType || 'never');
      setRepeatEndCount(event.repeatEndCount || 10);
      setRepeatEndDate(event.repeatEndDate || null);

      setDraftReminders([]);
      void api
        .get<ReminderItem[]>(`/api/events/${event.id}/reminders`)
        .then((rems) => setExistingReminders(rems || []))
        .catch(() => setExistingReminders([]));
    } else {
      const sd = initialStartDate || todayLocalDate();
      const ed = initialEndDate && initialEndDate >= sd ? initialEndDate : sd;
      setName('');
      setDescription('');
      setCategory('Academic');
      setColor(DEFAULT_EVENT_CATEGORY_COLORS.Academic || '#3B82F6');
      setCustomColorSet(false);
      setStartDate(sd);
      setEndDate(ed);
      setStartTime(initialStartTime !== undefined ? initialStartTime : '09:00');
      setEndTime(initialEndTime !== undefined ? initialEndTime : '10:00');
      setAllDay(initialStartTime === null);
      setLocation('');
      setLink('');
      setNotes('');
      setRelatedProjectId('');
      setRelatedSubjectId('');
      setLinkedTaskIds([]);
      setRecurrence('once');
      setRecIntervalValue(1);
      setRecWeekdays([1]);
      setRecMonthMode('day_of_month');
      setRecNthWeekday(1);
      setRecWeekdayForMonth(1);
      setRepeatEndType('never');
      setRepeatEndCount(10);
      setRepeatEndDate(null);
      setExistingReminders([]);
      setDraftReminders([]);
    }
  }, [open, event, occurrenceDate, initialStartDate, initialEndDate, initialStartTime, initialEndTime]);

  useEffect(() => {
    if (!open || !startDate || allDay || !startTime) {
      setConflictInfo(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void api
        .post<EventConflictCheckResult>('/api/events/conflicts', {
          id: event?.id,
          date: startDate,
          endDate: endDate >= startDate ? endDate : startDate,
          startTime,
          endTime: endTime || null,
          allDay: false,
        })
        .then((res) => setConflictInfo(res))
        .catch(() => setConflictInfo(null));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [open, startDate, endDate, startTime, endTime, allDay, event?.id]);

  const buildRecurrenceConfig = (): ReminderRecurrenceConfig | null => {
    if (recurrence === 'once') return null;
    const cfg: ReminderRecurrenceConfig = {
      mode: recurrence,
      intervalValue: Math.max(1, recIntervalValue),
    };
    if (recurrence === 'selected_weekdays' || recurrence === 'every_n_weeks') {
      cfg.weekdays = recWeekdays.length > 0 ? recWeekdays : [1];
    }
    if (recurrence === 'every_n_months') {
      cfg.monthMode = recMonthMode;
      if (recMonthMode === 'nth_weekday') {
        cfg.nthWeekday = recNthWeekday;
        cfg.weekdayForMonth = recWeekdayForMonth;
      }
    }
    return cfg;
  };

  const handleAddReminder = async () => {
    const label = REMINDER_OFFSETS.find((o) => o.minutes === remOffset)?.label || `${remOffset}m before`;
    const negOffset = -Math.abs(remOffset);
    if (event?.id) {
      try {
        const created = await api.post<ReminderItem[]>(`/api/events/${event.id}/reminders`, {
          reminders: [{ timingMode: 'relative', offsetMinutes: negOffset, title: name.trim() || event.name }],
        });
        setExistingReminders((prev) => [...prev, ...(created || [])]);
        bumpDataRevision();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to add reminder', 'error');
      }
    } else {
      setDraftReminders((prev) => [...prev, { tempId: `er-${Date.now()}`, offsetMinutes: negOffset, label }]);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Event title is required.');
      return;
    }
    if (!startDate) {
      setError('Start date is required.');
      return;
    }
    const finalEndDate = endDate && endDate >= startDate ? endDate : startDate;
    if (link.trim() && !isSafeHttpUrl(link.trim())) {
      setError('Meeting link must be a valid http:// or https:// URL.');
      return;
    }
    if (conflictInfo?.hasConflicts && !overrideConflict) {
      setError('Scheduling conflict detected. Pick an alternative slot or confirm override below.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const payload: Record<string, unknown> = {
        name: cleanName,
        description,
        category,
        color,
        date: startDate,
        endDate: finalEndDate,
        multiDay: finalEndDate > startDate,
        startTime: allDay ? null : startTime,
        endTime: allDay ? null : endTime,
        allDay,
        location: location.trim(),
        link: link.trim(),
        notes,
        relatedProjectId: relatedProjectId || null,
        relatedSubjectId: relatedSubjectId || null,
        recurrence,
        recurrenceConfig: buildRecurrenceConfig(),
        repeatEndType,
        repeatEndCount: repeatEndType === 'after_count' ? Math.max(1, repeatEndCount) : null,
        repeatEndDate: repeatEndType === 'on_date' ? repeatEndDate : null,
      };

      let saved: CalendarEvent;
      if (event?.id) {
        if (event.recurrence && event.recurrence !== 'once' && occurrenceDate) {
          payload.editScope = editScope;
          payload.occurrenceKey = occurrenceDate;
          payload.scheduledDate = occurrenceDate;
        }
        saved = await api.put<CalendarEvent>(`/api/events/${event.id}`, payload);
      } else {
        saved = await api.post<CalendarEvent>('/api/events', {
          ...payload,
          reminders: draftReminders.map((r) => ({
            timingMode: 'relative',
            offsetMinutes: r.offsetMinutes,
            title: cleanName,
          })),
        });
      }

      // Sync linked preparation tasks (set relatedEventId on selected tasks)
      if (saved?.id && linkedTaskIds.length > 0) {
        await Promise.all(
          linkedTaskIds.map((tid) => api.put(`/api/tasks/${tid}`, { relatedEventId: saved.id }).catch(() => {}))
        );
      }

      bumpDataRevision();
      toast(isEditing ? 'Event updated' : 'Event created', 'success');
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save event');
    } finally {
      setSaving(false);
    }
  };

  const dialog = useAccessibleDialog({
    open,
    onClose,
    onConfirm: () => handleSave(),
    enterConfirms: false,
    allowCtrlEnterSubmit: true,
    busy: saving,
    initialFocus: 'none',
  });

  if (!open) return null;

  const isRecurringExisting = Boolean(event?.id && event.recurrence && event.recurrence !== 'once' && occurrenceDate);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      data-pr-modal-open="true"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        ref={dialog.containerRef}
        role="dialog"
        aria-modal="true"
        aria-label={isEditing ? 'Edit Calendar Event' : 'Create Calendar Event'}
        tabIndex={-1}
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden focus:outline-none"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div className="flex items-center gap-2.5">
            <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: color }} />
            <div>
              <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {isEditing ? 'Edit Calendar Event' : 'Create Calendar Event'}
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Supports multi-day schedules, recurrence, conflict detection, and linked preparation tasks.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:opacity-80" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div
          className="flex items-center gap-1 px-5 pt-2.5 border-b shrink-0 overflow-x-auto"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          {(
            [
              { id: 'details', label: 'Event Details' },
              { id: 'schedule', label: 'Recurrence & Reminders' },
              { id: 'relations', label: 'Links, Tasks & Files' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className="px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0"
              style={{
                borderColor: activeTab === t.id ? 'var(--pr-accent)' : 'transparent',
                color: activeTab === t.id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div
              className="rounded-lg px-3 py-2 text-xs border"
              style={{ borderColor: 'var(--pr-error)', color: 'var(--pr-error)', backgroundColor: 'rgba(239,68,68,0.08)' }}
            >
              {error}
            </div>
          )}

          {isRecurringExisting && (
            <div
              className="rounded-lg p-3 border space-y-1.5"
              style={{ borderColor: 'var(--pr-accent)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Repeat size={13} /> Recurring event edit scope
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                {(
                  [
                    { id: 'occurrence', label: 'This occurrence only' },
                    { id: 'future', label: 'This and future occurrences' },
                    { id: 'series', label: 'Entire series' },
                  ] as const
                ).map((opt) => (
                  <label key={opt.id} className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="eventEditScope"
                      checked={editScope === opt.id}
                      onChange={() => setEditScope(opt.id)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {conflictInfo?.hasConflicts && (
            <div
              className="rounded-lg p-3 border space-y-2"
              style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'rgba(234, 179, 8, 0.1)' }}
            >
              <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--pr-warning)' }}>
                <AlertTriangle size={14} />
                Scheduling conflict detected ({conflictInfo.conflicts.length}{' '}
                {conflictInfo.conflicts.length === 1 ? 'overlap' : 'overlaps'})
              </div>
              <ul className="text-xs space-y-0.5 pl-5 list-disc" style={{ color: 'var(--pr-text-primary)' }}>
                {conflictInfo.conflicts.map((c, idx) => (
                  <li key={idx}>
                    <strong>{c.eventName}</strong> · {formatTimeDisplay(c.startTime, preferences.timeFormat)}–
                    {formatTimeDisplay(c.endTime, preferences.timeFormat)} ({c.overlapMinutes}m overlap)
                  </li>
                ))}
              </ul>
              {conflictInfo.alternatives.length > 0 && (
                <div className="space-y-1 pt-1">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Suggested conflict-free slots:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {conflictInfo.alternatives.map((alt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="px-2 py-1 rounded border text-[11px] font-medium hover:opacity-90"
                        style={{
                          borderColor: 'var(--pr-accent)',
                          backgroundColor: 'var(--pr-panel-bg)',
                          color: 'var(--pr-heading)',
                        }}
                        onClick={() => {
                          setStartDate(alt.date);
                          setEndDate(alt.date);
                          setStartTime(alt.startTime);
                          setEndTime(alt.endTime);
                          setOverrideConflict(false);
                        }}
                      >
                        {alt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="flex items-center gap-1.5 text-xs pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overrideConflict}
                  onChange={(e) => setOverrideConflict(e.target.checked)}
                />
                <span>Keep this overlapping time anyway</span>
              </label>
            </div>
          )}

          {activeTab === 'details' && (
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-heading)' }}>
                  Event Title <span style={{ color: 'var(--pr-error)' }}>*</span>
                </label>
                <input
                  className="pr-input w-full text-sm font-medium"
                  placeholder="e.g. Operating Systems Mid-Sem Exam, Sprint Review"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allDay}
                    onChange={(e) => {
                      setAllDay(e.target.checked);
                      if (!e.target.checked && !startTime) {
                        setStartTime('09:00');
                        setEndTime('10:00');
                      }
                    }}
                  />
                  <span>All-day event</span>
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <SmartDateTimePicker
                    label="Start Date & Time"
                    date={startDate}
                    time={startTime}
                    allDay={allDay}
                    allowClear={false}
                    eventDates={eventDates}
                    taskDates={taskDates}
                    onChange={(next) => {
                      if (next.date) {
                        setStartDate(next.date);
                        if (endDate < next.date) setEndDate(next.date);
                      }
                      if (next.time !== undefined) setStartTime(next.time);
                      if (next.allDay !== undefined) setAllDay(next.allDay);
                      if (next.recurrence) setRecurrence(next.recurrence);
                    }}
                  />
                  <SmartDateTimePicker
                    label="End Date & Time (multi-day supported)"
                    date={endDate}
                    time={endTime}
                    allDay={allDay}
                    allowClear={false}
                    eventDates={eventDates}
                    taskDates={taskDates}
                    onChange={(next) => {
                      if (next.date) setEndDate(next.date < startDate ? startDate : next.date);
                      if (next.time !== undefined) setEndTime(next.time);
                      if (next.allDay !== undefined) setAllDay(next.allDay);
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                      Category
                    </label>
                    <button
                      type="button"
                      className="text-[11px] flex items-center gap-1 hover:underline"
                      style={{ color: 'var(--pr-accent)' }}
                      onClick={() => setCatManagerOpen(true)}
                    >
                      <Settings size={11} /> Manage Categories
                    </button>
                  </div>
                  <select
                    className="pr-input w-full text-xs"
                    value={category}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setCategory(nextCat);
                      if (!customColorSet) {
                        const found = eventCategories.find((c) => c.name === nextCat);
                        setColor(getEventCategoryColor(nextCat, found?.color));
                      }
                    }}
                  >
                    {!eventCategories.some((c) => c.name === category) && category && (
                      <option value={category}>{category}</option>
                    )}
                    {eventCategories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Event Colour
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COLOR_SWATCHES.map((sw) => (
                      <button
                        key={sw}
                        type="button"
                        onClick={() => {
                          setColor(sw);
                          setCustomColorSet(true);
                        }}
                        className="w-6 h-6 rounded-md border-2 transition-transform"
                        style={{
                          backgroundColor: sw,
                          borderColor: color === sw ? '#FFFFFF' : 'transparent',
                          transform: color === sw ? 'scale(1.12)' : 'scale(1)',
                        }}
                        title={sw}
                      />
                    ))}
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => {
                        setColor(e.target.value);
                        setCustomColorSet(true);
                      }}
                      className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                      title="Custom colour"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium flex items-center gap-1 mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <MapPin size={12} /> Location (optional)
                  </label>
                  <input
                    className="pr-input w-full text-xs"
                    placeholder="Room 302, Main Auditorium, etc."
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium flex items-center gap-1 mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Link2 size={12} /> Meeting Link (optional)
                  </label>
                  <input
                    className="pr-input w-full text-xs"
                    placeholder="https://meet.example.com/..."
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Detailed Description (Markdown supported)
                </label>
                <MarkdownDescriptionEditor value={description} onChange={setDescription} minRows={4} />
              </div>
            </div>
          )}

          {activeTab === 'schedule' && (
            <div className="space-y-4">
              <div
                className="rounded-lg p-3.5 border space-y-3"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                    <Repeat size={13} /> Recurrence
                  </span>
                  <select
                    className="pr-input text-xs py-1"
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as ReminderRecurrenceMode)}
                  >
                    <option value="once">One-time event</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays (Mon–Fri)</option>
                    <option value="weekends">Weekends (Sat–Sun)</option>
                    <option value="selected_weekdays">Weekly (selected weekdays)</option>
                    <option value="every_n_days">Every N days</option>
                    <option value="every_n_weeks">Every N weeks</option>
                    <option value="every_n_months">Monthly / Every N months</option>
                    <option value="every_n_years">Yearly / Every N years</option>
                  </select>
                </div>

                {(recurrence === 'every_n_days' ||
                  recurrence === 'every_n_weeks' ||
                  recurrence === 'every_n_months' ||
                  recurrence === 'every_n_years') && (
                  <div className="flex items-center gap-2 text-xs">
                    <span>Every</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      className="pr-input w-20 text-xs py-1"
                      value={recIntervalValue}
                      onChange={(e) => setRecIntervalValue(Math.max(1, Number(e.target.value) || 1))}
                    />
                    <span>
                      {recurrence === 'every_n_days'
                        ? 'day(s)'
                        : recurrence === 'every_n_weeks'
                        ? 'week(s)'
                        : recurrence === 'every_n_months'
                        ? 'month(s)'
                        : 'year(s)'}
                    </span>
                  </div>
                )}

                {(recurrence === 'selected_weekdays' || recurrence === 'every_n_weeks') && (
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAY_BTNS.map((d) => {
                      const active = recWeekdays.includes(d.value);
                      return (
                        <button
                          key={d.value}
                          type="button"
                          className="px-2.5 py-1 rounded text-xs border"
                          style={{
                            borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: active ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                            color: active ? '#FFFFFF' : 'var(--pr-text-secondary)',
                          }}
                          onClick={() =>
                            setRecWeekdays((prev) =>
                              prev.includes(d.value)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== d.value)
                                  : prev
                                : [...prev, d.value].sort()
                            )
                          }
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {recurrence === 'every_n_months' && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        checked={recMonthMode === 'day_of_month'}
                        onChange={() => setRecMonthMode('day_of_month')}
                      />
                      Same day of month
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        checked={recMonthMode === 'nth_weekday'}
                        onChange={() => setRecMonthMode('nth_weekday')}
                      />
                      Specific weekday:
                    </label>
                    {recMonthMode === 'nth_weekday' && (
                      <>
                        <select
                          className="pr-input text-xs py-1"
                          value={recNthWeekday}
                          onChange={(e) => setRecNthWeekday(Number(e.target.value))}
                        >
                          <option value={1}>First</option>
                          <option value={2}>Second</option>
                          <option value={3}>Third</option>
                          <option value={4}>Fourth</option>
                          <option value={-1}>Last</option>
                        </select>
                        <select
                          className="pr-input text-xs py-1"
                          value={recWeekdayForMonth}
                          onChange={(e) => setRecWeekdayForMonth(Number(e.target.value))}
                        >
                          {WEEKDAY_BTNS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                )}

                {recurrence !== 'once' && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                    <span>Ends:</span>
                    <select
                      className="pr-input text-xs py-1"
                      value={repeatEndType}
                      onChange={(e) => setRepeatEndType(e.target.value as ReminderRepeatEndType)}
                    >
                      <option value="never">Never</option>
                      <option value="after_count">After N occurrences</option>
                      <option value="on_date">On date</option>
                    </select>
                    {repeatEndType === 'after_count' && (
                      <input
                        type="number"
                        min={1}
                        max={500}
                        className="pr-input w-20 text-xs py-1"
                        value={repeatEndCount}
                        onChange={(e) => setRepeatEndCount(Math.max(1, Number(e.target.value) || 1))}
                      />
                    )}
                    {repeatEndType === 'on_date' && (
                      <div className="w-52">
                        <SmartDateTimePicker
                          date={repeatEndDate}
                          showTime={false}
                          compact
                          placeholder="End date"
                          onChange={(n) => setRepeatEndDate(n.date)}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div
                className="rounded-lg p-3.5 border space-y-3"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <Bell size={13} /> Event Reminders
                </span>
                <div className="flex items-center gap-2">
                  <select
                    className="pr-input text-xs py-1"
                    value={remOffset}
                    onChange={(e) => setRemOffset(Number(e.target.value))}
                  >
                    {REMINDER_OFFSETS.map((o) => (
                      <option key={o.minutes} value={o.minutes}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="pr-btn text-xs py-1 px-2.5 flex items-center gap-1" onClick={handleAddReminder}>
                    <Plus size={12} /> Add Reminder
                  </button>
                </div>

                <div className="space-y-1">
                  {existingReminders.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded border text-xs"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                    >
                      <span className="flex items-center gap-2">
                        <Clock size={12} style={{ color: 'var(--pr-accent)' }} />
                        <span>
                          {r.date} at {formatTimeDisplay(r.time, preferences.timeFormat)}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="p-1"
                        style={{ color: 'var(--pr-error)' }}
                        onClick={async () => {
                          if (!event?.id) return;
                          await api.del(`/api/events/${event.id}/reminders/${r.id}`);
                          setExistingReminders((prev) => prev.filter((x) => x.id !== r.id));
                          bumpDataRevision();
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  {draftReminders.map((r) => (
                    <div
                      key={r.tempId}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded border text-xs"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                    >
                      <span>{r.label} (created on save)</span>
                      <button
                        type="button"
                        className="p-1"
                        style={{ color: 'var(--pr-error)' }}
                        onClick={() => setDraftReminders((prev) => prev.filter((x) => x.tempId !== r.tempId))}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] flex items-start gap-1.5" style={{ color: 'var(--pr-text-muted)' }}>
                  <Info size={12} className="shrink-0 mt-0.5" />
                  <span>Event reminders are stored in the unified Reminders module and notify while Procurator is running.</span>
                </p>
              </div>
            </div>
          )}

          {activeTab === 'relations' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Related Subject
                  </label>
                  <select className="pr-input w-full text-xs" value={relatedSubjectId} onChange={(e) => setRelatedSubjectId(e.target.value)}>
                    <option value="">None</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Related Project
                  </label>
                  <select className="pr-input w-full text-xs" value={relatedProjectId} onChange={(e) => setRelatedProjectId(e.target.value)}>
                    <option value="">None</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium block" style={{ color: 'var(--pr-text-secondary)' }}>
                  Linked Preparation Tasks ({linkedTaskIds.length} selected)
                </label>
                <div
                  className="max-h-36 overflow-y-auto rounded-lg border p-2 space-y-1"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  {allTasks.length === 0 ? (
                    <p className="text-xs italic" style={{ color: 'var(--pr-text-muted)' }}>
                      No open tasks available to link.
                    </p>
                  ) : (
                    allTasks.map((t) => {
                      const checked = linkedTaskIds.includes(t.id);
                      return (
                        <label key={t.id} className="flex items-center gap-2 text-xs cursor-pointer py-0.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setLinkedTaskIds((prev) =>
                                e.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                              )
                            }
                          />
                          <span className="truncate flex-1">{t.title}</span>
                          {t.dueDate && (
                            <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                              {t.dueDate}
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Notes
                </label>
                <textarea
                  className="pr-input w-full text-xs"
                  rows={3}
                  placeholder="Extra preparation notes..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  <Paperclip size={12} /> Attachments
                </label>
                {event?.id ? (
                  <div className="rounded-lg border p-2" style={{ borderColor: 'var(--pr-border)' }}>
                    <ManagedFileManager ownerType="event" ownerId={event.id} category="attachments" />
                  </div>
                ) : (
                  <p
                    className="text-xs p-3 rounded-lg border"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    Save this event first to attach documents or files.
                  </p>
                )}
              </div>
            </div>
          )}
        </form>

        <div
          className="flex items-center justify-end gap-2 px-5 py-3 border-t shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <button type="button" className="pr-btn text-xs py-1.5 px-3" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            className="pr-btn-accent text-xs py-1.5 px-4"
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving...' : isEditing ? 'Save Event' : 'Create Event'}
          </button>
        </div>
      </div>

      <CategoryManagerModal
        open={catManagerOpen}
        initialScope="event"
        lockScope
        onClose={() => setCatManagerOpen(false)}
        onChanged={() => void refreshCategories()}
      />
    </div>,
    document.body
  );
};
