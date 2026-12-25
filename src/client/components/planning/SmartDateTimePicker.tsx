import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Sparkles,
  X,
} from 'lucide-react';
import { formatTimeDisplay, todayLocalDate } from '../../../shared/domainLogic';
import {
  formatHumanDateShort,
  formatHumanDateWithWeekday,
  getQuickDateShortcuts,
  isStrictValidIsoDate,
  parseManualTimeInput,
  parseNaturalDateTime,
  parseStrictManualDate,
} from '../../../shared/dateTimeEngine';
import { daysInMonth, formatLocalDateParts, parseLocalDateParts, weekdayOfLocalDate } from '../../../shared/reminderEngine';
import type { ReminderRecurrenceConfig, ReminderRecurrenceMode } from '../../../shared/types';
import { useProcurator } from '../../context/ProcuratorContext';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const QUICK_TIMES = [
  { label: '08:00', value: '08:00' },
  { label: '09:00', value: '09:00' },
  { label: '12:00', value: '12:00' },
  { label: '14:00', value: '14:00' },
  { label: '18:00', value: '18:00' },
  { label: '21:00', value: '21:00' },
];

export interface SmartDateTimePickerProps {
  date: string | null;
  time?: string | null;
  allDay?: boolean;
  showTime?: boolean;
  allowClear?: boolean;
  placeholder?: string;
  label?: string;
  compact?: boolean;
  eventDates?: Set<string>;
  taskDates?: Set<string>;
  onChange: (next: {
    date: string | null;
    time?: string | null;
    allDay?: boolean;
    recurrence?: ReminderRecurrenceMode;
    recurrenceConfig?: ReminderRecurrenceConfig | null;
  }) => void;
}

export const SmartDateTimePicker: React.FC<SmartDateTimePickerProps> = ({
  date,
  time = null,
  allDay = false,
  showTime = true,
  allowClear = true,
  placeholder = 'Select date',
  label,
  compact = false,
  eventDates,
  taskDates,
  onChange,
}) => {
  const { preferences } = useProcurator();
  const [open, setOpen] = useState(false);
  const [timeFmt, setTimeFmt] = useState<'12h' | '24h'>(preferences.timeFormat === '24h' ? '24h' : '12h');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({ top: 100, left: 100, width: 392 });

  const today = todayLocalDate();
  const initialDate = date && isStrictValidIsoDate(date) ? date : today;
  const initialParts = parseLocalDateParts(initialDate);

  const [viewYear, setViewYear] = useState<number>(initialParts.year);
  const [viewMonth, setViewMonth] = useState<number>(initialParts.month);
  const [manualInput, setManualInput] = useState<string>(date || '');
  const [manualError, setManualError] = useState<string>('');
  const [manualAmbiguity, setManualAmbiguity] = useState<{
    reason: string;
    options: Array<{ label: string; date: string }>;
  } | null>(null);

  const [nlInput, setNlInput] = useState<string>('');
  const [timeText, setTimeText] = useState<string>(time || '');
  const [timeError, setTimeError] = useState<string>('');

  useEffect(() => {
    setTimeFmt(preferences.timeFormat === '24h' ? '24h' : '12h');
  }, [preferences.timeFormat]);

  useEffect(() => {
    if (open) {
      const base = date && isStrictValidIsoDate(date) ? date : todayLocalDate();
      const p = parseLocalDateParts(base);
      setViewYear(p.year);
      setViewMonth(p.month);
      setManualInput(date || '');
      setManualError('');
      setManualAmbiguity(null);
      setTimeText(time || '');
      setTimeError('');
    }
  }, [open, date, time]);

  // Viewport-aware positioning
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popWidth = Math.min(430, window.innerWidth - 24);
    const estHeight = showTime ? 540 : 440;
    let top = rect.bottom + 6;
    if (top + estHeight > window.innerHeight - 12) {
      top = Math.max(12, rect.top - estHeight - 6);
    }
    let left = rect.left;
    if (left + popWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popWidth - 12);
    }
    setPos({ top, left, width: popWidth });
  }, [open, showTime]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const shortcuts = useMemo(() => getQuickDateShortcuts(new Date()), []);
  const nlParsed = useMemo(
    () => (nlInput.trim() ? parseNaturalDateTime(nlInput, new Date(), timeFmt) : null),
    [nlInput, timeFmt]
  );

  // Calendar grid days
  const calendarCells = useMemo(() => {
    const firstIso = formatLocalDateParts(viewYear, viewMonth, 1);
    const startDow = weekdayOfLocalDate(firstIso); // 0=Sun..6=Sat
    const dim = daysInMonth(viewYear, viewMonth);
    const cells: Array<{ iso: string | null; day: number | null; dow: number }> = [];
    for (let i = 0; i < startDow; i++) {
      cells.push({ iso: null, day: null, dow: i });
    }
    for (let d = 1; d <= dim; d++) {
      const iso = formatLocalDateParts(viewYear, viewMonth, d);
      cells.push({ iso, day: d, dow: (startDow + d - 1) % 7 });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ iso: null, day: null, dow: cells.length % 7 });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const yearsRange = useMemo(() => {
    const base = new Date().getFullYear();
    const list: number[] = [];
    for (let y = base - 20; y <= base + 25; y++) list.push(y);
    if (!list.includes(viewYear)) list.push(viewYear);
    return list.sort((a, b) => a - b);
  }, [viewYear]);

  const selectDate = (iso: string | null, nextTime?: string | null, nextAllDay?: boolean) => {
    setManualInput(iso || '');
    setManualError('');
    setManualAmbiguity(null);
    onChange({
      date: iso,
      time: nextTime !== undefined ? nextTime : time,
      allDay: nextAllDay !== undefined ? nextAllDay : allDay,
    });
  };

  const applyManualDate = () => {
    const raw = manualInput.trim();
    if (!raw) {
      if (allowClear) selectDate(null, null, false);
      return;
    }
    const parsed = parseStrictManualDate(raw, { detectSlashAmbiguity: true });
    if (!parsed.valid) {
      setManualError(parsed.error || 'Invalid date');
      setManualAmbiguity(parsed.ambiguous || null);
      return;
    }
    if (parsed.ambiguous) {
      setManualError('');
      setManualAmbiguity(parsed.ambiguous);
      return;
    }
    if (parsed.date) {
      const p = parseLocalDateParts(parsed.date);
      setViewYear(p.year);
      setViewMonth(p.month);
      selectDate(parsed.date);
    }
  };

  const applyTimeString = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setTimeError('');
      onChange({ date, time: null, allDay: true });
      return;
    }
    const parsed = parseManualTimeInput(trimmed);
    if (!parsed.valid || !parsed.time) {
      setTimeError(parsed.error || 'Invalid time');
      return;
    }
    setTimeError('');
    setTimeText(parsed.time);
    onChange({ date: date || today, time: parsed.time, allDay: false });
  };

  const parsedTimeParts = useMemo(() => {
    const t = time && /^\d{2}:\d{2}$/.test(time) ? time : '09:00';
    const [h24, min] = t.split(':').map(Number);
    const mer: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return { h24, h12, min, mer };
  }, [time]);

  const setTimeFromParts = (h24: number, min: number) => {
    const hhmm = `${String(h24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    setTimeText(hhmm);
    setTimeError('');
    onChange({ date: date || today, time: hhmm, allDay: false });
  };

  const displayLabel = useMemo(() => {
    if (!date || !isStrictValidIsoDate(date)) return placeholder;
    const datePart = compact ? formatHumanDateShort(date) : formatHumanDateWithWeekday(date);
    if (!showTime) return datePart;
    if (allDay || !time) return `${datePart}`;
    return `${datePart} · ${formatTimeDisplay(time, timeFmt)}`;
  }, [date, time, allDay, showTime, placeholder, compact, timeFmt]);

  return (
    <div className="inline-flex flex-col gap-1 w-full">
      {label && (
        <span className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
          {label}
        </span>
      )}
      <div className="flex items-center gap-1 w-full">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={`pr-input flex items-center justify-between gap-2 text-left w-full ${compact ? 'py-1 px-2 text-xs' : 'py-1.5 px-2.5 text-xs'}`}
          style={{
            color: date ? 'var(--pr-text-primary)' : 'var(--pr-text-muted)',
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <CalendarIcon size={13} className="shrink-0" style={{ color: 'var(--pr-accent)' }} />
            <span className="truncate">{displayLabel}</span>
          </span>
          {showTime && time && !allDay && (
            <Clock size={12} className="shrink-0 opacity-70" />
          )}
        </button>
        {allowClear && date && (
          <button
            type="button"
            title="Clear date"
            aria-label="Clear date"
            className="p-1.5 rounded border hover:opacity-80 shrink-0"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            onClick={() => selectDate(null, null, false)}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="fixed z-[95] rounded-xl border shadow-2xl p-3 space-y-2.5 max-h-[88vh] overflow-y-auto"
            style={{
              top: `${pos.top}px`,
              left: `${pos.left}px`,
              width: `${pos.width}px`,
              backgroundColor: 'var(--pr-modal-bg)',
              borderColor: 'var(--pr-border)',
            }}
            data-pr-modal-open="true"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Natural Language Input */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <Sparkles size={12} style={{ color: 'var(--pr-accent)' }} />
                <input
                  className="pr-input text-xs py-1 flex-1"
                  placeholder='Try "Tomorrow at 6 PM", "Next Monday", "In 10 days", "Every Sunday at 7 PM"'
                  value={nlInput}
                  onChange={(e) => setNlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && nlParsed?.matched && !nlParsed.ambiguous) {
                      e.preventDefault();
                      onChange({
                        date: nlParsed.date,
                        time: nlParsed.time,
                        allDay: nlParsed.allDay ?? !nlParsed.time,
                        recurrence: nlParsed.recurrence,
                        recurrenceConfig: nlParsed.recurrenceConfig,
                      });
                      setNlInput('');
                      setOpen(false);
                    }
                  }}
                />
              </div>
              {nlParsed && (
                <div
                  className="rounded-lg px-2.5 py-1.5 text-xs space-y-1.5 border"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: nlParsed.matched ? 'var(--pr-accent)' : 'var(--pr-border)',
                  }}
                >
                  {nlParsed.matched ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--pr-heading)' }}>{nlParsed.previewLabel}</span>
                        {!nlParsed.ambiguous && (
                          <button
                            type="button"
                            className="pr-btn-accent text-[11px] py-0.5 px-2 shrink-0"
                            onClick={() => {
                              onChange({
                                date: nlParsed.date,
                                time: nlParsed.time,
                                allDay: nlParsed.allDay ?? !nlParsed.time,
                                recurrence: nlParsed.recurrence,
                                recurrenceConfig: nlParsed.recurrenceConfig,
                              });
                              setNlInput('');
                              setOpen(false);
                            }}
                          >
                            Apply
                          </button>
                        )}
                      </div>
                      {nlParsed.ambiguous && (
                        <div className="space-y-1">
                          <div className="text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                            {nlParsed.ambiguous.reason}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {nlParsed.ambiguous.options.map((opt, idx) => (
                              <button
                                key={idx}
                                type="button"
                                className="px-2 py-0.5 rounded text-[11px] border hover:opacity-90"
                                style={{
                                  borderColor: 'var(--pr-accent)',
                                  color: 'var(--pr-heading)',
                                  backgroundColor: 'var(--pr-panel-bg)',
                                }}
                                onClick={() => {
                                  onChange({
                                    date: opt.date,
                                    time: opt.time,
                                    allDay: opt.allDay ?? !opt.time,
                                    recurrence: opt.recurrence,
                                    recurrenceConfig: opt.recurrenceConfig,
                                  });
                                  setNlInput('');
                                  setOpen(false);
                                }}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      No date phrase recognized yet. Use calendar, shortcuts, or DD/MM/YYYY below.
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Quick Date Shortcuts */}
            <div className="flex flex-wrap gap-1">
              {shortcuts
                .filter((s) => allowClear || s.date !== null)
                .map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className="px-2 py-0.5 rounded text-[11px] border hover:opacity-90 transition-opacity"
                    style={{
                      borderColor: sc.date === date ? 'var(--pr-accent)' : 'var(--pr-border)',
                      backgroundColor: sc.date === date ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                      color: sc.date === date ? '#FFFFFF' : 'var(--pr-text-primary)',
                    }}
                    onClick={() => {
                      if (sc.date) {
                        const p = parseLocalDateParts(sc.date);
                        setViewYear(p.year);
                        setViewMonth(p.month);
                      }
                      selectDate(
                        sc.date,
                        sc.time !== undefined ? sc.time : sc.date === null ? null : time,
                        sc.allDay !== undefined ? sc.allDay : allDay
                      );
                    }}
                  >
                    {sc.label}
                  </button>
                ))}
            </div>

            {/* Monthly Calendar Header */}
            <div className="flex items-center justify-between gap-1.5 pt-1">
              <button
                type="button"
                className="p-1 rounded border hover:opacity-80"
                style={{ borderColor: 'var(--pr-border)' }}
                aria-label="Previous month"
                onClick={() => {
                  if (viewMonth === 1) {
                    setViewMonth(12);
                    setViewYear((y) => y - 1);
                  } else {
                    setViewMonth((m) => m - 1);
                  }
                }}
              >
                <ChevronLeft size={14} />
              </button>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Month"
                  className="pr-input text-xs py-0.5 px-1.5"
                  value={viewMonth}
                  onChange={(e) => setViewMonth(Number(e.target.value))}
                >
                  {MONTH_NAMES.map((mName, idx) => (
                    <option key={mName} value={idx + 1}>
                      {mName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Year"
                  className="pr-input text-xs py-0.5 px-1.5"
                  value={viewYear}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                >
                  {yearsRange.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="p-1 rounded border hover:opacity-80"
                style={{ borderColor: 'var(--pr-border)' }}
                aria-label="Next month"
                onClick={() => {
                  if (viewMonth === 12) {
                    setViewMonth(1);
                    setViewYear((y) => y + 1);
                  } else {
                    setViewMonth((m) => m + 1);
                  }
                }}
              >
                <ChevronRight size={14} />
              </button>
            </div>

            {/* Calendar Grid */}
            <div>
              <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                {WEEKDAY_HEADERS.map((wd, i) => (
                  <div
                    key={wd}
                    className="text-[10px] font-semibold py-0.5"
                    style={{ color: i === 0 || i === 6 ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}
                  >
                    {wd}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-0.5">
                {calendarCells.map((cell, idx) => {
                  if (!cell.iso || cell.day === null) {
                    return <div key={idx} className="h-8" />;
                  }
                  const isToday = cell.iso === today;
                  const isSelected = cell.iso === date;
                  const isWeekend = cell.dow === 0 || cell.dow === 6;
                  const hasEvent = eventDates?.has(cell.iso);
                  const hasTask = taskDates?.has(cell.iso);

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => selectDate(cell.iso)}
                      className="h-8 rounded-md flex flex-col items-center justify-center relative text-xs transition-colors"
                      style={{
                        backgroundColor: isSelected
                          ? 'var(--pr-accent)'
                          : isToday
                          ? 'rgba(59,130,246,0.16)'
                          : isWeekend
                          ? 'var(--pr-panel-alt-bg)'
                          : 'transparent',
                        color: isSelected
                          ? '#FFFFFF'
                          : isToday
                          ? 'var(--pr-accent)'
                          : 'var(--pr-text-primary)',
                        border: isToday && !isSelected ? '1px solid var(--pr-accent)' : '1px solid transparent',
                        fontWeight: isSelected || isToday ? 600 : 400,
                      }}
                    >
                      <span>{cell.day}</span>
                      {(hasEvent || hasTask) && (
                        <span className="flex items-center gap-0.5 absolute bottom-0.5">
                          {hasEvent && (
                            <span
                              className="w-1 h-1 rounded-full"
                              style={{ backgroundColor: isSelected ? '#FFFFFF' : 'var(--pr-calendar-accent)' }}
                            />
                          )}
                          {hasTask && (
                            <span
                              className="w-1 h-1 rounded-full"
                              style={{ backgroundColor: isSelected ? '#FDE047' : 'var(--pr-warning)' }}
                            />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Manual Date Keyboard Entry */}
            <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-1.5">
                <input
                  className="pr-input text-xs py-1 flex-1"
                  placeholder="Type DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD"
                  value={manualInput}
                  onChange={(e) => {
                    setManualInput(e.target.value);
                    setManualError('');
                    setManualAmbiguity(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyManualDate();
                    }
                  }}
                />
                <button type="button" className="pr-btn text-xs py-1 px-2" onClick={applyManualDate}>
                  Set
                </button>
              </div>
              {manualError && (
                <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--pr-error)' }}>
                  <AlertCircle size={12} /> {manualError}
                </div>
              )}
              {manualAmbiguity && (
                <div
                  className="rounded p-2 text-[11px] space-y-1 border"
                  style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div style={{ color: 'var(--pr-warning)' }}>{manualAmbiguity.reason}</div>
                  <div className="flex flex-wrap gap-1">
                    {manualAmbiguity.options.map((opt) => (
                      <button
                        key={opt.date}
                        type="button"
                        className="px-2 py-0.5 rounded border text-[11px]"
                        style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-heading)' }}
                        onClick={() => {
                          const p = parseLocalDateParts(opt.date);
                          setViewYear(p.year);
                          setViewMonth(p.month);
                          selectDate(opt.date);
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Time Selector */}
            {showTime && (
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(allDay || !time)}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setTimeText('');
                          onChange({ date, time: null, allDay: true });
                        } else {
                          const nextT = time || '09:00';
                          setTimeText(nextT);
                          onChange({ date: date || today, time: nextT, allDay: false });
                        }
                      }}
                    />
                    <span>All-day / no specific time</span>
                  </label>
                  <div className="flex rounded overflow-hidden border text-[10px]" style={{ borderColor: 'var(--pr-border)' }}>
                    <button
                      type="button"
                      className="px-1.5 py-0.5"
                      style={{
                        backgroundColor: timeFmt === '12h' ? 'var(--pr-accent)' : 'transparent',
                        color: timeFmt === '12h' ? '#FFFFFF' : 'var(--pr-text-secondary)',
                      }}
                      onClick={() => setTimeFmt('12h')}
                    >
                      12h
                    </button>
                    <button
                      type="button"
                      className="px-1.5 py-0.5"
                      style={{
                        backgroundColor: timeFmt === '24h' ? 'var(--pr-accent)' : 'transparent',
                        color: timeFmt === '24h' ? '#FFFFFF' : 'var(--pr-text-secondary)',
                      }}
                      onClick={() => setTimeFmt('24h')}
                    >
                      24h
                    </button>
                  </div>
                </div>

                {!allDay && (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {timeFmt === '12h' ? (
                        <>
                          <select
                            aria-label="Hour"
                            className="pr-input text-xs py-1 px-1.5"
                            value={parsedTimeParts.h12}
                            onChange={(e) => {
                              const h12 = Number(e.target.value);
                              const h24 = (h12 % 12) + (parsedTimeParts.mer === 'PM' ? 12 : 0);
                              setTimeFromParts(h24, parsedTimeParts.min);
                            }}
                          >
                            {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                              <option key={h} value={h}>
                                {String(h).padStart(2, '0')}
                              </option>
                            ))}
                          </select>
                          <span>:</span>
                          <select
                            aria-label="Minute"
                            className="pr-input text-xs py-1 px-1.5"
                            value={parsedTimeParts.min}
                            onChange={(e) => setTimeFromParts(parsedTimeParts.h24, Number(e.target.value))}
                          >
                            {Array.from({ length: 60 }, (_, m) => (
                              <option key={m} value={m}>
                                {String(m).padStart(2, '0')}
                              </option>
                            ))}
                          </select>
                          <div className="flex rounded overflow-hidden border text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                            {(['AM', 'PM'] as const).map((mer) => (
                              <button
                                key={mer}
                                type="button"
                                className="px-2 py-1 text-[11px]"
                                style={{
                                  backgroundColor: parsedTimeParts.mer === mer ? 'var(--pr-accent)' : 'transparent',
                                  color: parsedTimeParts.mer === mer ? '#FFFFFF' : 'var(--pr-text-secondary)',
                                }}
                                onClick={() => {
                                  const h24 = (parsedTimeParts.h12 % 12) + (mer === 'PM' ? 12 : 0);
                                  setTimeFromParts(h24, parsedTimeParts.min);
                                }}
                              >
                                {mer}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <>
                          <select
                            aria-label="Hour 24h"
                            className="pr-input text-xs py-1 px-1.5"
                            value={parsedTimeParts.h24}
                            onChange={(e) => setTimeFromParts(Number(e.target.value), parsedTimeParts.min)}
                          >
                            {Array.from({ length: 24 }, (_, h) => (
                              <option key={h} value={h}>
                                {String(h).padStart(2, '0')}
                              </option>
                            ))}
                          </select>
                          <span>:</span>
                          <select
                            aria-label="Minute"
                            className="pr-input text-xs py-1 px-1.5"
                            value={parsedTimeParts.min}
                            onChange={(e) => setTimeFromParts(parsedTimeParts.h24, Number(e.target.value))}
                          >
                            {Array.from({ length: 60 }, (_, m) => (
                              <option key={m} value={m}>
                                {String(m).padStart(2, '0')}
                              </option>
                            ))}
                          </select>
                        </>
                      )}

                      <input
                        className="pr-input text-xs py-1 flex-1 min-w-[95px]"
                        placeholder="e.g. 6:30 PM"
                        value={timeText}
                        onChange={(e) => {
                          setTimeText(e.target.value);
                          setTimeError('');
                        }}
                        onBlur={() => {
                          if (timeText.trim()) applyTimeString(timeText);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            applyTimeString(timeText);
                          }
                        }}
                      />
                    </div>
                    {timeError && (
                      <div className="text-[11px]" style={{ color: 'var(--pr-error)' }}>
                        {timeError}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {QUICK_TIMES.map((qt) => (
                        <button
                          key={qt.value}
                          type="button"
                          className="px-1.5 py-0.5 rounded text-[11px] border hover:opacity-85"
                          style={{
                            borderColor: time === qt.value ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: time === qt.value ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                            color: time === qt.value ? '#FFFFFF' : 'var(--pr-text-secondary)',
                          }}
                          onClick={() => {
                            setTimeText(qt.value);
                            onChange({ date: date || today, time: qt.value, allDay: false });
                          }}
                        >
                          {formatTimeDisplay(qt.value, timeFmt)}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="px-1.5 py-0.5 rounded text-[11px] border hover:opacity-85"
                        style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-accent)' }}
                        onClick={() => {
                          const now = new Date();
                          const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                          setTimeText(hhmm);
                          onChange({ date: date || today, time: hhmm, allDay: false });
                        }}
                      >
                        Now
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Footer */}
            <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              {allowClear ? (
                <button
                  type="button"
                  className="text-xs hover:underline"
                  style={{ color: 'var(--pr-text-secondary)' }}
                  onClick={() => {
                    selectDate(null, null, false);
                    setOpen(false);
                  }}
                >
                  Clear date
                </button>
              ) : (
                <span />
              )}
              <button type="button" className="pr-btn-accent text-xs py-1 px-3" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
