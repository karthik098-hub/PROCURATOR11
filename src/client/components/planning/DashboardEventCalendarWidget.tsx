import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  MapPin,
  Pencil,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react';
import { formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import {
  computeEventCountdown,
  formatHumanDateWithWeekday,
  getEventCategoryColor,
} from '../../../shared/dateTimeEngine';
import { daysInMonth, formatLocalDateParts, parseLocalDateParts, weekdayOfLocalDate } from '../../../shared/reminderEngine';
import type { CalendarEvent, TaskItem } from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { EntityLinksBar } from '../EntityLinksBar';
import { EventEditorModal } from './EventEditorModal';
import { MarkdownDescriptionView } from './MarkdownDescriptionEditor';

interface DashboardEventCalendarWidgetProps {
  events: CalendarEvent[];
  tasks: TaskItem[];
  widgetStyle?: React.CSSProperties;
  onRefresh: () => Promise<void> | void;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_MINI = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export const DashboardEventCalendarWidget: React.FC<DashboardEventCalendarWidgetProps> = ({
  events,
  tasks,
  widgetStyle,
  onRefresh,
}) => {
  const { preferences, updatePreferences, navigate, confirmDeletion, bumpDataRevision, toast } = useProcurator();
  const today = todayLocalDate();
  const todayParts = parseLocalDateParts(today);

  const [miniMonthOpen, setMiniMonthOpen] = useState(false);
  const [miniYear, setMiniYear] = useState(todayParts.year);
  const [miniMonth, setMiniMonth] = useState(todayParts.month);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [editorInitialDate, setEditorInitialDate] = useState<string | null>(null);

  const showTaskDeadlines = Boolean(preferences.showTaskDeadlinesInDashboardCalendar);

  const eventDateSet = useMemo(() => {
    const s = new Set<string>();
    for (const ev of events) {
      if (ev.date) s.add(ev.date);
    }
    return s;
  }, [events]);

  const taskDateSet = useMemo(() => {
    const s = new Set<string>();
    for (const t of tasks) {
      if (t.dueDate && !t.completed && t.status !== 'cancelled') s.add(t.dueDate);
    }
    return s;
  }, [tasks]);

  // Group ONLY dates that have events (and optionally open task deadlines)
  const groupedAgenda = useMemo(() => {
    const map = new Map<string, { events: CalendarEvent[]; deadlines: TaskItem[] }>();
    const ensure = (d: string) => {
      let bucket = map.get(d);
      if (!bucket) {
        bucket = { events: [], deadlines: [] };
        map.set(d, bucket);
      }
      return bucket;
    };

    for (const ev of events) {
      if (!ev.date) continue;
      if (focusedDate && ev.date !== focusedDate) continue;
      if (!focusedDate && (ev.endDate || ev.date) < today) continue;
      ensure(ev.date).events.push(ev);
    }

    if (showTaskDeadlines) {
      for (const t of tasks) {
        if (!t.dueDate || t.completed || t.status === 'cancelled') continue;
        if (focusedDate && t.dueDate !== focusedDate) continue;
        if (!focusedDate && t.dueDate < today) continue;
        ensure(t.dueDate).deadlines.push(t);
      }
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, bucket]) => ({
        dateKey,
        events: bucket.events.sort((a, b) => (a.startTime || '00:00').localeCompare(b.startTime || '00:00')),
        deadlines: bucket.deadlines,
      }));
  }, [events, tasks, showTaskDeadlines, focusedDate, today]);

  const miniCells = useMemo(() => {
    const firstIso = formatLocalDateParts(miniYear, miniMonth, 1);
    const startDow = weekdayOfLocalDate(firstIso);
    const dim = daysInMonth(miniYear, miniMonth);
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < startDow; i++) cells.push({ iso: null, day: null });
    for (let d = 1; d <= dim; d++) cells.push({ iso: formatLocalDateParts(miniYear, miniMonth, d), day: d });
    return cells;
  }, [miniYear, miniMonth]);

  const handleDeleteEvent = async (ev: CalendarEvent) => {
    const decision = await confirmDeletion({
      title: 'Move Event to Recycle Bin?',
      items: [{ name: `${ev.name} (${ev.date})`, kind: 'Calendar Event' }],
      consequences: ['Linked event reminders will also be suppressed.'],
      reversibleNote: 'You can restore this event from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    await api.del(`/api/events/${ev.id}`);
    setExpandedEventId(null);
    bumpDataRevision();
    toast('Event moved to Recycle Bin', 'info');
    await onRefresh();
  };

  return (
    <section className="home-widget" style={widgetStyle} data-widget="event-calendar">
      <div className="home-widget-header">
        <h2 className="font-display font-semibold text-[13px] flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
          <Calendar className="w-3.5 h-3.5" style={{ color: 'var(--pr-calendar-accent)' }} />
          Event Calendar
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMiniMonthOpen((v) => !v)}
            className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
            title={miniMonthOpen ? 'Hide mini monthly selector' : 'Expand mini monthly selector'}
            style={{ color: miniMonthOpen ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
          >
            <CalendarDays className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => updatePreferences({ showTaskDeadlinesInDashboardCalendar: !showTaskDeadlines })}
            className="px-1.5 py-0.5 rounded text-[10px] border"
            style={{
              borderColor: showTaskDeadlines ? 'var(--pr-accent)' : 'var(--pr-border)',
              color: showTaskDeadlines ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
            }}
            title="Toggle showing task deadlines alongside events"
          >
            Deadlines
          </button>
          <button
            type="button"
            onClick={() => navigate('planner', { params: { view: 'calendar' }, label: 'Event Calendar' })}
            className="text-[11px] hover:underline px-1"
            style={{ color: 'var(--pr-accent)' }}
            title="Open Full Event Calendar"
          >
            Open Calendar
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingEvent(null);
              setEditorInitialDate(focusedDate || today);
              setEditorOpen(true);
            }}
            className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
            title="Add Event"
          >
            <Plus className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          </button>
        </div>
      </div>

      <div className="home-widget-body space-y-2">
        {/* Optional Expandable Mini Monthly Selector */}
        {miniMonthOpen && (
          <div
            className="rounded-lg border p-2 space-y-1.5"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
          >
            <div className="flex items-center justify-between text-[11px]">
              <button
                type="button"
                className="p-0.5 rounded hover:opacity-80"
                onClick={() => {
                  if (miniMonth === 1) {
                    setMiniMonth(12);
                    setMiniYear((y) => y - 1);
                  } else {
                    setMiniMonth((m) => m - 1);
                  }
                }}
              >
                <ChevronLeft size={13} />
              </button>
              <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {MONTH_SHORT[miniMonth - 1]} {miniYear}
              </span>
              <button
                type="button"
                className="p-0.5 rounded hover:opacity-80"
                onClick={() => {
                  if (miniMonth === 12) {
                    setMiniMonth(1);
                    setMiniYear((y) => y + 1);
                  } else {
                    setMiniMonth((m) => m + 1);
                  }
                }}
              >
                <ChevronRight size={13} />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[10px]">
              {WD_MINI.map((w, i) => (
                <div key={i} style={{ color: 'var(--pr-text-muted)' }}>
                  {w}
                </div>
              ))}
              {miniCells.map((c, idx) => {
                if (!c.iso || !c.day) return <div key={idx} className="h-6" />;
                const isToday = c.iso === today;
                const isFocused = c.iso === focusedDate;
                const hasEv = eventDateSet.has(c.iso);
                const hasTk = showTaskDeadlines && taskDateSet.has(c.iso);
                return (
                  <button
                    key={c.iso}
                    type="button"
                    onClick={() => setFocusedDate(isFocused ? null : c.iso)}
                    className="h-6 rounded flex flex-col items-center justify-center relative text-[11px]"
                    style={{
                      backgroundColor: isFocused
                        ? 'var(--pr-accent)'
                        : isToday
                        ? 'rgba(59,130,246,0.18)'
                        : 'transparent',
                      color: isFocused ? '#FFFFFF' : isToday ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
                    }}
                  >
                    <span>{c.day}</span>
                    {(hasEv || hasTk) && (
                      <span className="flex gap-0.5 absolute bottom-0.5">
                        {hasEv && (
                          <span
                            className="w-1 h-1 rounded-full"
                            style={{ backgroundColor: isFocused ? '#FFFFFF' : 'var(--pr-calendar-accent)' }}
                          />
                        )}
                        {hasTk && (
                          <span
                            className="w-1 h-1 rounded-full"
                            style={{ backgroundColor: isFocused ? '#FDE047' : 'var(--pr-warning)' }}
                          />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {focusedDate && (
              <div className="flex items-center justify-between text-[10px] pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                <span style={{ color: 'var(--pr-text-secondary)' }}>Filtered: {formatHumanDateWithWeekday(focusedDate)}</span>
                <button
                  type="button"
                  className="underline"
                  style={{ color: 'var(--pr-accent)' }}
                  onClick={() => setFocusedDate(null)}
                >
                  Show all upcoming
                </button>
              </div>
            )}
          </div>
        )}

        {/* Agenda listing ONLY dates that contain events (and optional deadlines) */}
        {groupedAgenda.length === 0 ? (
          <p className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
            {focusedDate
              ? `No events scheduled on ${formatHumanDateWithWeekday(focusedDate)}.`
              : 'No upcoming events. Only dates containing events are listed here.'}
          </p>
        ) : (
          groupedAgenda.map(({ dateKey, events: dayEvents, deadlines }) => {
            const totalCount = dayEvents.length + deadlines.length;
            return (
              <div key={dateKey} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-calendar-accent)' }}>
                    {dateKey === today ? `Today · ${formatHumanDateWithWeekday(dateKey)}` : formatHumanDateWithWeekday(dateKey)}
                  </span>
                  <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {totalCount} {totalCount === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {dayEvents.map((ev) => {
                  const evColor = getEventCategoryColor(ev.category, ev.color);
                  const countdown = computeEventCountdown(ev);
                  const expanded = expandedEventId === ev.id;
                  return (
                    <div
                      key={ev.id}
                      className="rounded-md border transition-colors"
                      style={{
                        borderColor: expanded ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: expanded ? 'var(--pr-panel-alt-bg)' : 'transparent',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedEventId(expanded ? null : ev.id)}
                        className="w-full text-left px-2 py-1.5 text-xs flex items-start gap-2"
                      >
                        <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ backgroundColor: evColor }} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-medium" style={{ color: 'var(--pr-heading)' }}>
                              {ev.name}
                            </span>
                            {expanded ? <ChevronUp size={12} className="shrink-0 opacity-60" /> : <ChevronDown size={12} className="shrink-0 opacity-60" />}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                            <span className="flex items-center gap-0.5">
                              <Clock size={10} />
                              {ev.allDay || !ev.startTime
                                ? 'All day'
                                : `${formatTimeDisplay(ev.startTime, preferences.timeFormat)}${
                                    ev.endTime ? `–${formatTimeDisplay(ev.endTime, preferences.timeFormat)}` : ''
                                  }`}
                            </span>
                            {ev.endDate && ev.endDate > ev.date && <span>→ {ev.endDate}</span>}
                            <span>{ev.category || 'Other'}</span>
                            <span
                              style={{
                                color:
                                  countdown.state === 'in_progress'
                                    ? 'var(--pr-success)'
                                    : countdown.state === 'upcoming_soon'
                                    ? 'var(--pr-warning)'
                                    : 'var(--pr-text-muted)',
                              }}
                            >
                              · {countdown.label}
                            </span>
                            {ev.recurrence && ev.recurrence !== 'once' && <Repeat size={10} style={{ color: 'var(--pr-accent)' }} />}
                          </div>
                        </div>
                      </button>

                      {expanded && (
                        <div className="px-2.5 pb-2 pt-1 space-y-1.5 border-t text-[11px]" style={{ borderColor: 'var(--pr-border)' }}>
                          {ev.description && <MarkdownDescriptionView markdown={ev.description} compact />}
                          {ev.location && (
                            <div className="flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                              <MapPin size={11} /> {ev.location}
                            </div>
                          )}
                          {ev.link && (
                            <a
                              href={ev.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 hover:underline"
                              style={{ color: 'var(--pr-accent)' }}
                            >
                              <ExternalLink size={11} /> Join meeting link
                            </a>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <EntityLinksBar entityType="event" entityId={ev.id} compact label="Linked" />
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                className="inline-flex items-center gap-0.5 hover:underline"
                                style={{ color: 'var(--pr-accent)' }}
                                onClick={() => {
                                  setEditingEvent(ev);
                                  setEditorOpen(true);
                                }}
                              >
                                <Pencil size={11} /> Edit
                              </button>
                              <button
                                type="button"
                                className="inline-flex items-center gap-0.5 hover:underline"
                                style={{ color: 'var(--pr-error)' }}
                                onClick={() => void handleDeleteEvent(ev)}
                              >
                                <Trash2 size={11} /> Delete
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {deadlines.map((tk) => (
                  <div
                    key={`dl-${tk.id}`}
                    className="px-2 py-1 rounded text-[11px] flex items-center justify-between gap-2 border border-dashed"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  >
                    <span className="truncate">
                      <strong style={{ color: 'var(--pr-warning)' }}>Task due:</strong> {tk.title}
                    </span>
                    <button
                      type="button"
                      className="text-[10px] hover:underline shrink-0"
                      style={{ color: 'var(--pr-accent)' }}
                      onClick={() => navigate('planner', { params: { view: 'tasks' }, label: 'Task Manager' })}
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>

      <EventEditorModal
        open={editorOpen}
        event={editingEvent}
        initialStartDate={editorInitialDate}
        eventDates={eventDateSet}
        taskDates={taskDateSet}
        onClose={() => {
          setEditorOpen(false);
          setEditingEvent(null);
        }}
        onSaved={() => void onRefresh()}
      />
    </section>
  );
};
