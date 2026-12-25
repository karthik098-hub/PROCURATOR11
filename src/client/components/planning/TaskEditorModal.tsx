import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  Check,
  Clock,
  ExternalLink,
  FolderKanban,
  GripVertical,
  Info,
  Link2,
  Paperclip,
  Plus,
  Repeat,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  TASK_PRIORITY_LIST,
  TASK_PRIORITY_META,
  TASK_STATUS_LIST,
  TASK_STATUS_META,
  normalizeTaskPriority,
  normalizeTaskStatus,
} from '../../../shared/dateTimeEngine';
import { isSafeHttpUrl } from '../../../shared/markdownLight';
import { formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import type {
  AcademicSubject,
  ProjectRecord,
  ReminderItem,
  ReminderRecurrenceConfig,
  ReminderRecurrenceMode,
  ReminderRepeatEndType,
  TaskItem,
  TaskLinkItem,
  TaskPriority,
  TaskStatus,
  TaskSubtask,
} from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';
import { CategoryManagerModal } from '../CategoryManagerModal';
import { ManagedFileManager } from '../ManagedFileManager';
import { MarkdownDescriptionEditor } from './MarkdownDescriptionEditor';
import { SmartDateTimePicker } from './SmartDateTimePicker';

interface DraftSubtask {
  tempId: string;
  title: string;
  priority: TaskPriority;
  dueDate: string | null;
}

interface DraftReminder {
  tempId: string;
  timingMode: 'relative' | 'fixed';
  offsetMinutes: number; // negative for before deadline
  date: string;
  time: string;
  label: string;
}

export interface TaskEditorModalProps {
  open: boolean;
  task?: TaskItem | null;
  occurrenceKey?: string | null;
  initialDueDate?: string | null;
  initialStatus?: TaskStatus;
  initialProjectId?: string | null;
  initialSubjectId?: string | null;
  eventDates?: Set<string>;
  taskDates?: Set<string>;
  onClose: () => void;
  onSaved: (task: TaskItem) => void;
}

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
  { label: 'At time of deadline', minutes: 0 },
  { label: '15 minutes before', minutes: 15 },
  { label: '30 minutes before', minutes: 30 },
  { label: '1 hour before', minutes: 60 },
  { label: '3 hours before', minutes: 180 },
  { label: '1 day before', minutes: 1440 },
];

export const TaskEditorModal: React.FC<TaskEditorModalProps> = ({
  open,
  task,
  occurrenceKey,
  initialDueDate,
  initialStatus,
  initialProjectId,
  initialSubjectId,
  eventDates,
  taskDates,
  onClose,
  onSaved,
}) => {
  const { categories, refreshCategories, preferences, bumpDataRevision, toast } = useProcurator();
  const isEditing = Boolean(task?.id);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [dueTime, setDueTime] = useState<string | null>(null);
  const [allDay, setAllDay] = useState(true);
  const [targetDurationMin, setTargetDurationMin] = useState<string>('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('not_started');
  const [category, setCategory] = useState('Study');
  const [subcategory, setSubcategory] = useState('');
  const [relatedSubjectId, setRelatedSubjectId] = useState<string>('');
  const [relatedProjectId, setRelatedProjectId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [importantLinks, setImportantLinks] = useState<TaskLinkItem[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [autoCompleteOnSubtasks, setAutoCompleteOnSubtasks] = useState(false);

  // Recurrence
  const [recurrence, setRecurrence] = useState<ReminderRecurrenceMode>('once');
  const [recIntervalValue, setRecIntervalValue] = useState<number>(1);
  const [recWeekdays, setRecWeekdays] = useState<number[]>([1]);
  const [recMonthMode, setRecMonthMode] = useState<'day_of_month' | 'nth_weekday'>('day_of_month');
  const [recNthWeekday, setRecNthWeekday] = useState<number>(1);
  const [recWeekdayForMonth, setRecWeekdayForMonth] = useState<number>(1);
  const [repeatEndType, setRepeatEndType] = useState<ReminderRepeatEndType>('never');
  const [repeatEndCount, setRepeatEndCount] = useState<number>(10);
  const [repeatEndDate, setRepeatEndDate] = useState<string | null>(null);
  const [editScope, setEditScope] = useState<'series' | 'occurrence' | 'future'>('series');

  // Subtasks
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([]);
  const [draftSubtasks, setDraftSubtasks] = useState<DraftSubtask[]>([]);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [dragSubId, setDragSubId] = useState<string | null>(null);

  // Reminders
  const [existingReminders, setExistingReminders] = useState<ReminderItem[]>([]);
  const [draftReminders, setDraftReminders] = useState<DraftReminder[]>([]);
  const [remMode, setRemMode] = useState<'relative' | 'fixed'>('relative');
  const [remOffset, setRemOffset] = useState<number>(30);
  const [remCustomDate, setRemCustomDate] = useState<string | null>(todayLocalDate());
  const [remCustomTime, setRemCustomTime] = useState<string | null>('09:00');

  // Relational lists & UI
  const [subjects, setSubjects] = useState<AcademicSubject[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'details' | 'subtasks' | 'schedule' | 'relations'>('details');
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const taskCategories = useMemo(() => {
    const list = categories.filter((c) => c.scope === 'task' && !c.archived);
    return list.length > 0
      ? list.map((c) => c.name)
      : ['Study', 'Assignment', 'Project', 'Exam Prep', 'Personal', 'Admin', 'Health', 'General'];
  }, [categories]);

  useEffect(() => {
    if (!open) return;
    void Promise.all([
      api.get<AcademicSubject[]>('/api/academics/subjects').catch(() => []),
      api.get<ProjectRecord[]>('/api/projects').catch(() => []),
    ]).then(([subs, projs]) => {
      setSubjects(subs || []);
      setProjects(projs || []);
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setActiveTab('details');
    setEditScope(occurrenceKey ? 'occurrence' : 'series');

    if (task) {
      setTitle(task.title || '');
      setDescription(task.description || '');
      setStartDate(task.startDate || null);
      setStartTime(task.startTime || null);
      setDueDate(task.dueDate || null);
      setDueTime(task.dueTime || null);
      setAllDay(task.allDay ?? !task.dueTime);
      setTargetDurationMin(task.targetDurationMin ? String(task.targetDurationMin) : '');
      setPriority(normalizeTaskPriority(task.priority));
      setStatus(normalizeTaskStatus(task.status, task.completed));
      setCategory(task.category || 'Study');
      setSubcategory(task.subcategory || '');
      setRelatedSubjectId(task.relatedSubjectId || '');
      setRelatedProjectId(task.relatedProjectId || '');
      setNotes(task.notes || '');
      setImportantLinks(Array.isArray(task.importantLinks) ? task.importantLinks : []);
      setAutoCompleteOnSubtasks(Boolean(task.autoCompleteOnSubtasks));

      const mode = (task.recurrence || 'once') as ReminderRecurrenceMode;
      setRecurrence(mode);
      const cfg = task.recurrenceConfig;
      setRecIntervalValue(cfg?.intervalValue || 1);
      setRecWeekdays(cfg?.weekdays?.length ? cfg.weekdays : [1]);
      setRecMonthMode(cfg?.monthMode === 'nth_weekday' ? 'nth_weekday' : 'day_of_month');
      setRecNthWeekday(cfg?.nthWeekday ?? 1);
      setRecWeekdayForMonth(cfg?.weekdayForMonth ?? 1);
      setRepeatEndType(task.repeatEndType || 'never');
      setRepeatEndCount(task.repeatEndCount || 10);
      setRepeatEndDate(task.repeatEndDate || null);

      setSubtasks(task.subtasks || []);
      setDraftSubtasks([]);
      setDraftReminders([]);

      void Promise.all([
        api.get<TaskSubtask[]>(`/api/tasks/${task.id}/subtasks`).catch(() => []),
        api.get<ReminderItem[]>(`/api/tasks/${task.id}/reminders`).catch(() => []),
      ]).then(([subs, rems]) => {
        setSubtasks(subs || []);
        setExistingReminders(rems || []);
      });
    } else {
      setTitle('');
      setDescription('');
      setStartDate(null);
      setStartTime(null);
      setDueDate(initialDueDate || null);
      setDueTime(null);
      setAllDay(true);
      setTargetDurationMin('');
      setPriority('medium');
      setStatus(initialStatus || 'not_started');
      setCategory(taskCategories[0] || 'Study');
      setSubcategory('');
      setRelatedSubjectId(initialSubjectId || '');
      setRelatedProjectId(initialProjectId || '');
      setNotes('');
      setImportantLinks([]);
      setAutoCompleteOnSubtasks(Boolean(preferences.autoCompleteTaskOnSubtasks));
      setRecurrence('once');
      setRecIntervalValue(1);
      setRecWeekdays([1]);
      setRecMonthMode('day_of_month');
      setRecNthWeekday(1);
      setRecWeekdayForMonth(1);
      setRepeatEndType('never');
      setRepeatEndCount(10);
      setRepeatEndDate(null);
      setSubtasks([]);
      setDraftSubtasks([]);
      setExistingReminders([]);
      setDraftReminders([]);
    }
  }, [open, task, occurrenceKey, initialDueDate, initialStatus, initialProjectId, initialSubjectId]);

  const handleAutoSaveDescription = useCallback(
    async (nextMarkdown: string) => {
      if (!task?.id) return;
      await api.put(`/api/tasks/${task.id}`, { description: nextMarkdown });
      bumpDataRevision();
    },
    [task?.id, bumpDataRevision]
  );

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

  const handleAddSubtask = async () => {
    const trimmed = newSubtaskTitle.trim();
    if (!trimmed) return;
    if (task?.id) {
      try {
        const created = await api.post<TaskSubtask>(`/api/tasks/${task.id}/subtasks`, {
          title: trimmed,
          priority: 'medium',
        });
        setSubtasks((prev) => [...prev, created]);
        setNewSubtaskTitle('');
        bumpDataRevision();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to add subtask', 'error');
      }
    } else {
      setDraftSubtasks((prev) => [
        ...prev,
        { tempId: `draft-${Date.now()}-${Math.random()}`, title: trimmed, priority: 'medium', dueDate: null },
      ]);
      setNewSubtaskTitle('');
    }
  };

  const handleToggleSubtask = async (sub: TaskSubtask) => {
    if (!task?.id) return;
    try {
      const res = await api.put<{ subtask: TaskSubtask; parentAutoCompleted?: boolean }>(
        `/api/tasks/${task.id}/subtasks/${sub.id}`,
        { completed: !sub.completed }
      );
      setSubtasks((prev) => prev.map((s) => (s.id === sub.id ? res.subtask : s)));
      if (res.parentAutoCompleted) {
        setStatus('completed');
        toast('All subtasks done — parent task marked completed', 'success');
      }
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update subtask', 'error');
    }
  };

  const handleDeleteSubtask = async (subId: string) => {
    if (!task?.id) return;
    try {
      await api.del(`/api/tasks/${task.id}/subtasks/${subId}`);
      setSubtasks((prev) => prev.filter((s) => s.id !== subId));
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete subtask', 'error');
    }
  };

  const handleDropSubtask = async (targetId: string) => {
    if (!dragSubId || dragSubId === targetId) return;
    if (task?.id) {
      const next = [...subtasks];
      const fromIdx = next.findIndex((s) => s.id === dragSubId);
      const toIdx = next.findIndex((s) => s.id === targetId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setSubtasks(next);
      setDragSubId(null);
      try {
        await api.post(`/api/tasks/${task.id}/subtasks/reorder`, { orderedIds: next.map((s) => s.id) });
        bumpDataRevision();
      } catch {
        // ignore
      }
    } else {
      const next = [...draftSubtasks];
      const fromIdx = next.findIndex((s) => s.tempId === dragSubId);
      const toIdx = next.findIndex((s) => s.tempId === targetId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setDraftSubtasks(next);
      setDragSubId(null);
    }
  };

  const handleAddReminder = async () => {
    const negOffset = -Math.abs(remOffset);
    if (task?.id) {
      try {
        const spec =
          remMode === 'relative'
            ? { timingMode: 'relative', offsetMinutes: negOffset, title: title.trim() || task.title }
            : {
                timingMode: 'fixed',
                date: remCustomDate || dueDate || todayLocalDate(),
                time: remCustomTime || '09:00',
                title: title.trim() || task.title,
              };
        const created = await api.post<ReminderItem[]>(`/api/tasks/${task.id}/reminders`, { reminders: [spec] });
        setExistingReminders((prev) => [...prev, ...(created || [])]);
        toast('Reminder added', 'success');
        bumpDataRevision();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to add reminder', 'error');
      }
    } else {
      setDraftReminders((prev) => [
        ...prev,
        {
          tempId: `rem-${Date.now()}-${Math.random()}`,
          timingMode: remMode,
          offsetMinutes: negOffset,
          date: remCustomDate || dueDate || todayLocalDate(),
          time: remCustomTime || '09:00',
          label:
            remMode === 'relative'
              ? REMINDER_OFFSETS.find((o) => o.minutes === remOffset)?.label || `${remOffset}m before`
              : `${remCustomDate || dueDate || todayLocalDate()} at ${remCustomTime || '09:00'}`,
        },
      ]);
    }
  };

  const handleRemoveExistingReminder = async (remId: string) => {
    if (!task?.id) return;
    try {
      await api.del(`/api/tasks/${task.id}/reminders/${remId}`);
      setExistingReminders((prev) => prev.filter((r) => r.id !== remId));
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to remove reminder', 'error');
    }
  };

  const handleAddLink = () => {
    const url = newLinkUrl.trim();
    if (!isSafeHttpUrl(url)) {
      toast('Enter a valid http:// or https:// URL', 'error');
      return;
    }
    setImportantLinks((prev) => [...prev, { label: newLinkLabel.trim() || url, url }]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Task title is required.');
      return;
    }
    if (startDate && dueDate && dueDate < startDate) {
      setError('Due date cannot be earlier than start date.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const estNum = targetDurationMin.trim() ? Math.max(0, Math.round(Number(targetDurationMin))) : null;
      const payload: Record<string, unknown> = {
        title: cleanTitle,
        description,
        startDate,
        startTime: startDate ? startTime : null,
        dueDate,
        dueTime: allDay ? null : dueTime,
        allDay: Boolean(allDay || !dueTime),
        targetDurationMin: estNum && Number.isFinite(estNum) ? estNum : null,
        priority,
        status,
        completed: status === 'completed',
        category,
        subcategory: subcategory.trim(),
        relatedSubjectId: relatedSubjectId || null,
        relatedProjectId: relatedProjectId || null,
        notes,
        importantLinks,
        autoCompleteOnSubtasks,
        recurrence,
        recurrenceConfig: buildRecurrenceConfig(),
        repeatEndType,
        repeatEndCount: repeatEndType === 'after_count' ? Math.max(1, repeatEndCount) : null,
        repeatEndDate: repeatEndType === 'on_date' ? repeatEndDate : null,
      };

      let saved: TaskItem;
      if (task?.id) {
        if (task.recurrence && task.recurrence !== 'once' && occurrenceKey) {
          payload.editScope = editScope;
          payload.occurrenceKey = occurrenceKey;
        }
        saved = await api.put<TaskItem>(`/api/tasks/${task.id}`, payload);
      } else {
        saved = await api.post<TaskItem>('/api/tasks', {
          ...payload,
          subtasks: draftSubtasks.map((s) => ({ title: s.title, priority: s.priority, dueDate: s.dueDate })),
          reminders: draftReminders.map((r) =>
            r.timingMode === 'relative'
              ? { timingMode: 'relative', offsetMinutes: r.offsetMinutes, title: cleanTitle }
              : { timingMode: 'fixed', date: r.date, time: r.time, title: cleanTitle }
          ),
        });
      }

      bumpDataRevision();
      toast(isEditing ? 'Task updated' : 'Task created', 'success');
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save task');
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

  const isRecurringExisting = Boolean(task?.id && task.recurrence && task.recurrence !== 'once' && occurrenceKey);
  const completedSubCount = subtasks.filter((s) => s.completed).length;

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
        aria-label={isEditing ? 'Edit Task' : 'Create Detailed Task'}
        tabIndex={-1}
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden focus:outline-none"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {isEditing ? 'Edit Task' : 'Create Detailed Task'}
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Only the title is mandatory. All schedules, subtasks, reminders, and links are optional.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:opacity-80" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Sub-navigation Tabs */}
        <div
          className="flex items-center gap-1 px-5 pt-2.5 border-b shrink-0 overflow-x-auto"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          {(
            [
              { id: 'details', label: 'Details & Description' },
              { id: 'schedule', label: 'Dates, Recurrence & Reminders' },
              {
                id: 'subtasks',
                label: `Subtasks (${isEditing ? subtasks.length : draftSubtasks.length})`,
              },
              { id: 'relations', label: 'Links, Relations & Files' },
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

        {/* Body */}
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
                <Repeat size={13} /> Recurring task edit scope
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
                      name="taskEditScope"
                      checked={editScope === opt.id}
                      onChange={() => setEditScope(opt.id)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'details' && (
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-heading)' }}>
                  Task Title <span style={{ color: 'var(--pr-error)' }}>*</span>
                </label>
                <input
                  className="pr-input w-full text-sm font-medium"
                  placeholder="What needs to be accomplished?"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Priority
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {TASK_PRIORITY_LIST.map((pId) => {
                      const meta = TASK_PRIORITY_META[pId];
                      const active = priority === pId;
                      return (
                        <button
                          key={pId}
                          type="button"
                          onClick={() => setPriority(pId)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-all"
                          style={{
                            borderColor: active ? meta.color : 'var(--pr-border)',
                            backgroundColor: active ? meta.bgSubtle : 'var(--pr-panel-bg)',
                            color: active ? meta.color : 'var(--pr-text-secondary)',
                          }}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color }} />
                          {meta.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Status
                  </label>
                  <select
                    className="pr-input w-full text-xs"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                  >
                    {TASK_STATUS_LIST.map((sId) => (
                      <option key={sId} value={sId}>
                        {TASK_STATUS_META[sId].label}
                      </option>
                    ))}
                  </select>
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
                      <Settings size={11} /> Manage
                    </button>
                  </div>
                  <select
                    className="pr-input w-full text-xs"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    {!taskCategories.includes(category) && category && (
                      <option value={category}>{category}</option>
                    )}
                    {taskCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Subcategory (optional)
                  </label>
                  <input
                    className="pr-input w-full text-xs"
                    placeholder="e.g. Lab 4, Backend, Revision"
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Detailed Description (Markdown, checklists &amp; links supported)
                </label>
                <MarkdownDescriptionEditor
                  value={description}
                  onChange={setDescription}
                  onAutoSave={isEditing ? handleAutoSaveDescription : undefined}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <SmartDateTimePicker
                  label="Due Date & Time (optional)"
                  date={dueDate}
                  time={dueTime}
                  allDay={allDay}
                  eventDates={eventDates}
                  taskDates={taskDates}
                  onChange={(next) => {
                    setDueDate(next.date);
                    if (next.time !== undefined) setDueTime(next.time);
                    if (next.allDay !== undefined) setAllDay(next.allDay);
                    if (next.recurrence) {
                      setRecurrence(next.recurrence);
                      if (next.recurrenceConfig?.weekdays) setRecWeekdays(next.recurrenceConfig.weekdays);
                      if (next.recurrenceConfig?.intervalValue) setRecIntervalValue(next.recurrenceConfig.intervalValue);
                    }
                  }}
                />
                <div>
                  <label className="text-[11px] font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Estimated Completion Duration (minutes)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      className="pr-input text-xs py-1.5 w-24"
                      placeholder="e.g. 45"
                      value={targetDurationMin}
                      onChange={(e) => setTargetDurationMin(e.target.value)}
                    />
                    {[15, 30, 60, 120].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="px-2 py-1 rounded border text-[11px] hover:opacity-85"
                        style={{
                          borderColor: targetDurationMin === String(m) ? 'var(--pr-accent)' : 'var(--pr-border)',
                          color: 'var(--pr-text-secondary)',
                        }}
                        onClick={() => setTargetDurationMin(String(m))}
                      >
                        {m < 60 ? `${m}m` : `${m / 60}h`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'schedule' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <SmartDateTimePicker
                  label="Start Date & Time (optional)"
                  date={startDate}
                  time={startTime}
                  allDay={!startTime}
                  eventDates={eventDates}
                  taskDates={taskDates}
                  onChange={(next) => {
                    setStartDate(next.date);
                    setStartTime(next.allDay ? null : next.time ?? null);
                  }}
                />
                <SmartDateTimePicker
                  label="Due Date & Time (optional)"
                  date={dueDate}
                  time={dueTime}
                  allDay={allDay}
                  eventDates={eventDates}
                  taskDates={taskDates}
                  onChange={(next) => {
                    setDueDate(next.date);
                    if (next.time !== undefined) setDueTime(next.time);
                    if (next.allDay !== undefined) setAllDay(next.allDay);
                    if (next.recurrence) setRecurrence(next.recurrence);
                  }}
                />
              </div>

              {/* Recurrence Builder */}
              <div
                className="rounded-lg p-3.5 border space-y-3"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                    <Repeat size={13} /> Recurrence Pattern
                  </span>
                  <select
                    className="pr-input text-xs py-1"
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as ReminderRecurrenceMode)}
                  >
                    <option value="once">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays (Mon–Fri)</option>
                    <option value="weekends">Weekends (Sat–Sun)</option>
                    <option value="selected_weekdays">Weekly (selected weekdays)</option>
                    <option value="every_n_days">Every N days</option>
                    <option value="every_n_weeks">Every N weeks</option>
                    <option value="every_n_months">Monthly / Every N months</option>
                    <option value="every_n_years">Yearly / Every N years</option>
                    <option value="interval_hours">Every N hours</option>
                  </select>
                </div>

                {(recurrence === 'every_n_days' ||
                  recurrence === 'every_n_weeks' ||
                  recurrence === 'every_n_months' ||
                  recurrence === 'every_n_years' ||
                  recurrence === 'interval_hours') && (
                  <div className="flex items-center gap-2 text-xs">
                    <span>Repeat every</span>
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
                        : recurrence === 'every_n_years'
                        ? 'year(s)'
                        : 'hour(s)'}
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
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Ends:</span>
                    <select
                      className="pr-input text-xs py-1"
                      value={repeatEndType}
                      onChange={(e) => setRepeatEndType(e.target.value as ReminderRepeatEndType)}
                    >
                      <option value="never">Never</option>
                      <option value="after_count">After N occurrences</option>
                      <option value="on_date">On specific date</option>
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

              {/* Multiple Reminders */}
              <div
                className="rounded-lg p-3.5 border space-y-3"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <Bell size={13} /> Reminders (synced with Reminders module)
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="pr-input text-xs py-1"
                    value={remMode}
                    onChange={(e) => setRemMode(e.target.value as 'relative' | 'fixed')}
                  >
                    <option value="relative">Before due date/time</option>
                    <option value="fixed">Custom date &amp; time</option>
                  </select>

                  {remMode === 'relative' ? (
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
                  ) : (
                    <div className="w-64">
                      <SmartDateTimePicker
                        date={remCustomDate}
                        time={remCustomTime}
                        allDay={false}
                        compact
                        allowClear={false}
                        onChange={(n) => {
                          setRemCustomDate(n.date);
                          setRemCustomTime(n.time ?? '09:00');
                        }}
                      />
                    </div>
                  )}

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
                          {r.date} at {formatTimeDisplay(r.time, preferences.timeFormat)} — {r.title}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="p-1 hover:opacity-80"
                        style={{ color: 'var(--pr-error)' }}
                        onClick={() => handleRemoveExistingReminder(r.id)}
                        title="Remove reminder"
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
                      <span className="flex items-center gap-2">
                        <Bell size={12} style={{ color: 'var(--pr-accent)' }} />
                        <span>{r.label} (created on save)</span>
                      </span>
                      <button
                        type="button"
                        className="p-1 hover:opacity-80"
                        style={{ color: 'var(--pr-error)' }}
                        onClick={() => setDraftReminders((prev) => prev.filter((x) => x.tempId !== r.tempId))}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  {existingReminders.length === 0 && draftReminders.length === 0 && (
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      No reminders attached yet.
                    </p>
                  )}
                </div>

                <p className="text-[11px] flex items-start gap-1.5" style={{ color: 'var(--pr-text-muted)' }}>
                  <Info size={12} className="shrink-0 mt-0.5" />
                  <span>
                    Desktop alerts fire automatically while Procurator is running. Any reminders scheduled while the app is closed surface immediately on next launch.
                  </span>
                </p>
              </div>
            </div>
          )}

          {activeTab === 'subtasks' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCompleteOnSubtasks}
                    onChange={(e) => setAutoCompleteOnSubtasks(e.target.checked)}
                  />
                  <span>Auto-complete parent task when all subtasks are completed (optional)</span>
                </label>
                {isEditing && subtasks.length > 0 && (
                  <span className="text-xs font-medium" style={{ color: 'var(--pr-accent)' }}>
                    {completedSubCount}/{subtasks.length} completed ({Math.round((completedSubCount / subtasks.length) * 100)}%)
                  </span>
                )}
              </div>

              {isEditing && subtasks.length > 0 && (
                <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-border)' }}>
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${Math.round((completedSubCount / subtasks.length) * 100)}%`,
                      backgroundColor: 'var(--pr-success)',
                    }}
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  className="pr-input text-xs flex-1"
                  placeholder="Add a subtask and press Enter..."
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddSubtask();
                    }
                  }}
                />
                <button type="button" className="pr-btn-accent text-xs py-1.5 px-3 flex items-center gap-1" onClick={handleAddSubtask}>
                  <Plus size={13} /> Add
                </button>
              </div>

              <div className="space-y-1.5">
                {isEditing
                  ? subtasks.map((sub) => (
                      <div
                        key={sub.id}
                        draggable
                        onDragStart={() => setDragSubId(sub.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => void handleDropSubtask(sub.id)}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <GripVertical size={13} className="cursor-grab opacity-50 shrink-0" />
                        <button
                          type="button"
                          onClick={() => void handleToggleSubtask(sub)}
                          className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                          style={{
                            borderColor: sub.completed ? 'var(--pr-success)' : 'var(--pr-border)',
                            backgroundColor: sub.completed ? 'var(--pr-success)' : 'transparent',
                            color: '#FFFFFF',
                          }}
                        >
                          {sub.completed && <Check size={11} />}
                        </button>
                        <span className={`flex-1 ${sub.completed ? 'line-through opacity-60' : ''}`}>{sub.title}</span>
                        <button
                          type="button"
                          className="p-1 opacity-70 hover:opacity-100"
                          style={{ color: 'var(--pr-error)' }}
                          onClick={() => void handleDeleteSubtask(sub.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))
                  : draftSubtasks.map((sub) => (
                      <div
                        key={sub.tempId}
                        draggable
                        onDragStart={() => setDragSubId(sub.tempId)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => void handleDropSubtask(sub.tempId)}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <GripVertical size={13} className="cursor-grab opacity-50 shrink-0" />
                        <span className="flex-1">{sub.title}</span>
                        <button
                          type="button"
                          className="p-1 opacity-70 hover:opacity-100"
                          style={{ color: 'var(--pr-error)' }}
                          onClick={() => setDraftSubtasks((prev) => prev.filter((x) => x.tempId !== sub.tempId))}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                {(isEditing ? subtasks.length : draftSubtasks.length) === 0 && (
                  <p className="text-xs italic py-4 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                    No subtasks yet. Drag subtasks to reorder them anytime.
                  </p>
                )}
              </div>
            </div>
          )}

          {activeTab === 'relations' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Related Subject (Academics / Study Hub)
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
                  <label className="text-xs font-medium block mb-1 flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <FolderKanban size={12} /> Related Project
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

              <div className="space-y-2">
                <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  <Link2 size={12} /> Important Links
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    className="pr-input text-xs py-1 flex-1 min-w-[120px]"
                    placeholder="Label (e.g. Spec Doc)"
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                  />
                  <input
                    className="pr-input text-xs py-1 flex-[2] min-w-[180px]"
                    placeholder="https://..."
                    value={newLinkUrl}
                    onChange={(e) => setNewLinkUrl(e.target.value)}
                  />
                  <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={handleAddLink}>
                    Add Link
                  </button>
                </div>
                {importantLinks.length > 0 && (
                  <div className="space-y-1">
                    {importantLinks.map((lk, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded border text-xs"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <a
                          href={lk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1.5 hover:underline truncate"
                          style={{ color: 'var(--pr-accent)' }}
                        >
                          <ExternalLink size={12} />
                          <span className="truncate">{lk.label || lk.url}</span>
                        </a>
                        <button
                          type="button"
                          className="p-1"
                          style={{ color: 'var(--pr-error)' }}
                          onClick={() => setImportantLinks((prev) => prev.filter((_, idx) => idx !== i))}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-medium block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Additional Notes
                </label>
                <textarea
                  className="pr-input w-full text-xs"
                  rows={3}
                  placeholder="Optional reference notes..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  <Paperclip size={12} /> File Attachments
                </label>
                {task?.id ? (
                  <div className="rounded-lg border p-2" style={{ borderColor: 'var(--pr-border)' }}>
                    <ManagedFileManager ownerType="task" ownerId={task.id} category="attachments" />
                  </div>
                ) : (
                  <p
                    className="text-xs p-3 rounded-lg border"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    Save this task first to upload or attach local workspace files.
                  </p>
                )}
              </div>
            </div>
          )}
        </form>

        {/* Footer */}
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
            {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Task'}
          </button>
        </div>
      </div>

      <CategoryManagerModal
        open={catManagerOpen}
        initialScope="task"
        lockScope
        onClose={() => setCatManagerOpen(false)}
        onChanged={() => void refreshCategories()}
      />
    </div>,
    document.body
  );
};
