import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Plus,
} from 'lucide-react';
import { addDaysLocal, formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import {
  TASK_PRIORITY_META,
  formatHumanDateWithWeekday,
  getEventCategoryColor,
  isTaskDateOverdue,
  normalizeTaskPriority,
} from '../../../shared/dateTimeEngine';
import type {
  CalendarOccurrenceProjection,
  ReminderItem,
  TaskItem,
} from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { EventEditorModal } from './EventEditorModal';
import { SmartDateTimePicker } from './SmartDateTimePicker';
import { TaskEditorModal } from './TaskEditorModal';

interface DailySnapshotResponse {
  date: string;
  todayTasks: TaskItem[];
  todayEvents: CalendarOccurrenceProjection[];
  todayReminders: ReminderItem[];
  upcomingDeadlines: TaskItem[];
  todayStudySessions: CalendarOccurrenceProjection[];
  todayRevisions: CalendarOccurrenceProjection[];
  todayMilestones: CalendarOccurrenceProjection[];
  upcomingMilestones: Array<{ id: string; title: string; category: string; status: string; targetDate: string }>;
  freeSlots: Array<{ startTime: string; endTime: string; durationMin: number }>;
  totalScheduledMin: number;
  totalFreeMin: number;
}

export const DailyPlanningView: React.FC = () => {
  const { preferences, dataRevision, bumpDataRevision, toast } = useProcurator();
  const [date, setDate] = useState<string>(todayLocalDate());
  const [snapshot, setSnapshot] = useState<DailySnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [eventModalOpen, setEventModalOpen] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<DailySnapshotResponse>(`/api/planning/daily?date=${encodeURIComponent(date)}`);
      setSnapshot(data);
    } catch {
      setSnapshot(null);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, dataRevision]);

  const toggleCompleteTask = async (task: TaskItem) => {
    await api.patch(`/api/tasks/${task.id}/status`, { status: task.completed ? 'not_started' : 'completed' });
    bumpDataRevision();
    toast(task.completed ? 'Task reopened' : 'Task completed', 'success');
    await loadSnapshot();
  };

  const overdueTasks = (snapshot?.todayTasks || []).filter(
    (t) => !t.completed && isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, false)
  );
  const dueTodayTasks = (snapshot?.todayTasks || []).filter(
    (t) => t.completed || !isTaskDateOverdue(t.dueDate, t.allDay ? null : t.dueTime, false)
  );

  return (
    <div className="space-y-4">
      <div
        className="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="pr-btn p-1.5" onClick={() => setDate(addDaysLocal(date, -1))}>
            <ChevronLeft size={14} />
          </button>
          <div className="w-56">
            <SmartDateTimePicker
              date={date}
              showTime={false}
              allowClear={false}
              compact
              onChange={(n) => n.date && setDate(n.date)}
            />
          </div>
          <button type="button" className="pr-btn p-1.5" onClick={() => setDate(addDaysLocal(date, 1))}>
            <ChevronRight size={14} />
          </button>
          <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={() => setDate(todayLocalDate())}>
            Today
          </button>
          <span className="text-xs font-medium ml-1" style={{ color: 'var(--pr-text-secondary)' }}>
            {formatHumanDateWithWeekday(date)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" className="pr-btn text-xs py-1.5 px-3 flex items-center gap-1" onClick={() => setEventModalOpen(true)}>
            <Plus size={13} /> New Event
          </button>
          <button type="button" className="pr-btn-accent text-xs py-1.5 px-3 flex items-center gap-1" onClick={() => setTaskModalOpen(true)}>
            <Plus size={13} /> New Task
          </button>
        </div>
      </div>

      {loading || !snapshot ? (
        <p className="text-xs text-center py-8" style={{ color: 'var(--pr-text-muted)' }}>
          Loading daily plan...
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Column 1: Today's Tasks & Deadlines */}
          <div className="space-y-4">
            <section className="rounded-xl border p-3.5 space-y-2.5" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <CheckSquare size={14} style={{ color: 'var(--pr-accent)' }} />
                Today&apos;s Tasks ({dueTodayTasks.length})
              </h3>
              {dueTodayTasks.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No tasks scheduled for this date.</p>
              ) : (
                <div className="space-y-1.5">
                  {dueTodayTasks.map((t) => {
                    const pri = TASK_PRIORITY_META[normalizeTaskPriority(t.priority)];
                    return (
                      <div
                        key={t.id}
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <button
                          type="button"
                          onClick={() => void toggleCompleteTask(t)}
                          className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                          style={{
                            borderColor: t.completed ? 'var(--pr-success)' : 'var(--pr-border)',
                            backgroundColor: t.completed ? 'var(--pr-success)' : 'transparent',
                            color: '#FFFFFF',
                          }}
                        >
                          {t.completed && <Check size={10} />}
                        </button>
                        <span className={`flex-1 truncate ${t.completed ? 'line-through opacity-60' : ''}`}>{t.title}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: pri.bgSubtle, color: pri.color }}>
                          {pri.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {overdueTasks.length > 0 && (
                <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--pr-error)' }}>
                    Overdue Tasks ({overdueTasks.length})
                  </div>
                  {overdueTasks.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-xs"
                      style={{ borderColor: 'var(--pr-error)', backgroundColor: 'rgba(239,68,68,0.06)' }}
                    >
                      <span className="truncate">{t.title}</span>
                      <span className="text-[10px] shrink-0" style={{ color: 'var(--pr-error)' }}>{t.dueDate}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Flag size={14} style={{ color: 'var(--pr-warning)' }} />
                Upcoming Deadlines (Next 7 Days)
              </h3>
              {snapshot.upcomingDeadlines.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No upcoming deadlines in the next 7 days.</p>
              ) : (
                snapshot.upcomingDeadlines.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs py-1 border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                    <span className="truncate">{t.title}</span>
                    <span className="text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>{t.dueDate}</span>
                  </div>
                ))
              )}
            </section>
          </div>

          {/* Column 2: Today's Events & Study Sessions */}
          <div className="space-y-4">
            <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <CalendarIcon size={14} style={{ color: 'var(--pr-calendar-accent)' }} />
                Today&apos;s Events ({snapshot.todayEvents.length})
              </h3>
              {snapshot.todayEvents.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No events scheduled.</p>
              ) : (
                snapshot.todayEvents.map((ev) => (
                  <div
                    key={ev.occurrenceId}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: getEventCategoryColor(ev.category, ev.color) }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate" style={{ color: 'var(--pr-heading)' }}>{ev.title}</div>
                      <div className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {ev.allDay || !ev.startTime
                          ? 'All day'
                          : `${formatTimeDisplay(ev.startTime, preferences.timeFormat)}${
                              ev.endTime ? `–${formatTimeDisplay(ev.endTime, preferences.timeFormat)}` : ''
                            }`}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <BookOpen size={14} style={{ color: 'var(--pr-accent)' }} />
                Scheduled Study Sessions ({snapshot.todayStudySessions.length})
              </h3>
              {snapshot.todayStudySessions.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No study sessions planned for this date.</p>
              ) : (
                snapshot.todayStudySessions.map((s) => (
                  <div key={s.occurrenceId} className="flex items-center justify-between text-xs py-1 border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                    <span className="truncate font-medium">{s.title}</span>
                    <span className="text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      {s.startTime ? formatTimeDisplay(s.startTime, preferences.timeFormat) : 'Unscheduled'}
                    </span>
                  </div>
                ))
              )}
            </section>
          </div>

          {/* Column 3: Available Free Blocks, Reminders & Project Milestones */}
          <div className="space-y-4">
            <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Clock size={14} style={{ color: 'var(--pr-success)' }} />
                Available Unscheduled Time Blocks
              </h3>
              {snapshot.freeSlots.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>Your day is fully booked.</p>
              ) : (
                <div className="space-y-1.5">
                  {snapshot.freeSlots.map((b, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-xs"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      <span>
                        {formatTimeDisplay(b.startTime, preferences.timeFormat)} –{' '}
                        {formatTimeDisplay(b.endTime, preferences.timeFormat)}
                      </span>
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-success)' }}>
                        {Math.floor(b.durationMin / 60)}h {b.durationMin % 60}m free
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <h3 className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Bell size={14} style={{ color: 'var(--pr-accent)' }} />
                Reminders ({snapshot.todayReminders.length})
              </h3>
              {snapshot.todayReminders.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>No reminders for this date.</p>
              ) : (
                snapshot.todayReminders.map((r) => (
                  <div key={r.id} className="flex items-center justify-between text-xs py-1 border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                    <span className="truncate">{r.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      {formatTimeDisplay(r.time, preferences.timeFormat)}
                    </span>
                  </div>
                ))
              )}
            </section>

            {snapshot.upcomingMilestones.length > 0 && (
              <section className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
                <h3 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Project Milestones ({snapshot.upcomingMilestones.length})
                </h3>
                {snapshot.upcomingMilestones.map((m) => (
                  <div key={m.id} className="flex items-center justify-between text-xs py-1 border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                    <span className="truncate font-medium">{m.title}</span>
                    <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>{m.targetDate}</span>
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
      )}

      <TaskEditorModal
        open={taskModalOpen}
        initialDueDate={date}
        onClose={() => setTaskModalOpen(false)}
        onSaved={() => void loadSnapshot()}
      />
      <EventEditorModal
        open={eventModalOpen}
        initialStartDate={date}
        onClose={() => setEventModalOpen(false)}
        onSaved={() => void loadSnapshot()}
      />
    </div>
  );
};
