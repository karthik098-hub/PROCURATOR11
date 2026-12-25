/**
 * RFC 5545 iCalendar (.ics) Export & Import Engine
 *
 * Local-first, zero external dependencies, strict input validation & URL sanitization.
 */

import { addDaysLocal } from './domainLogic';
import { isStrictValidCalendarDate, isStrictValidIsoDate } from './dateTimeEngine';
import type { CalendarEvent, ReminderRecurrenceConfig, ReminderRecurrenceMode } from './types';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function unescapeIcsText(text: string): string {
  return text
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [];
  let i = 0;
  parts.push(line.slice(0, 75));
  i = 75;
  while (i < line.length) {
    parts.push(' ' + line.slice(i, i + 74));
    i += 74;
  }
  return parts.join('\r\n');
}

function formatDateCompact(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function formatDateTimeCompact(isoDate: string, hhmm: string): string {
  const [h, m] = hhmm.split(':');
  return `${formatDateCompact(isoDate)}T${pad2(Number(h) || 0)}${pad2(Number(m) || 0)}00`;
}

function formatUtcStamp(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

const ICS_BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function buildRRule(ev: CalendarEvent): string | null {
  const mode = ev.recurrence || 'once';
  if (mode === 'once') return null;
  const cfg = ev.recurrenceConfig || { mode };
  const parts: string[] = [];

  if (mode === 'daily') {
    parts.push('FREQ=DAILY');
  } else if (mode === 'weekdays') {
    parts.push('FREQ=WEEKLY', 'BYDAY=MO,TU,WE,TH,FR');
  } else if (mode === 'weekends') {
    parts.push('FREQ=WEEKLY', 'BYDAY=SA,SU');
  } else if (mode === 'selected_weekdays') {
    const wds = (cfg.weekdays || cfg.selectedWeekdays || []).filter((d) => d >= 0 && d <= 6);
    parts.push('FREQ=WEEKLY');
    if (wds.length > 0) parts.push(`BYDAY=${wds.map((d) => ICS_BYDAY[d]).join(',')}`);
  } else if (mode === 'every_n_days') {
    parts.push('FREQ=DAILY', `INTERVAL=${Math.max(1, cfg.intervalValue || 1)}`);
  } else if (mode === 'every_n_weeks') {
    parts.push('FREQ=WEEKLY', `INTERVAL=${Math.max(1, cfg.intervalValue || 1)}`);
  } else if (mode === 'every_n_months') {
    parts.push('FREQ=MONTHLY', `INTERVAL=${Math.max(1, cfg.intervalValue || 1)}`);
    if (cfg.monthMode === 'nth_weekday' && cfg.nthWeekday && cfg.weekdayForMonth !== undefined) {
      parts.push(`BYDAY=${cfg.nthWeekday}${ICS_BYDAY[cfg.weekdayForMonth]}`);
    } else if (cfg.dayOfMonth) {
      parts.push(`BYMONTHDAY=${cfg.dayOfMonth}`);
    }
  } else if (mode === 'every_n_years') {
    parts.push('FREQ=YEARLY', `INTERVAL=${Math.max(1, cfg.intervalValue || 1)}`);
  } else {
    return null;
  }

  if (ev.repeatEndType === 'after_count' && ev.repeatEndCount && ev.repeatEndCount > 0) {
    parts.push(`COUNT=${Math.floor(ev.repeatEndCount)}`);
  } else if (ev.repeatEndType === 'on_date' && ev.repeatEndDate && isStrictValidIsoDate(ev.repeatEndDate)) {
    parts.push(`UNTIL=${formatDateCompact(ev.repeatEndDate)}T235959Z`);
  }

  return parts.join(';');
}

export function exportEventsToIcs(events: CalendarEvent[], calendarName = 'Procurator Calendar'): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Procurator//Desktop Event Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
  ];

  const stamp = formatUtcStamp();

  for (const ev of events) {
    if (ev.deletedAt || !isStrictValidIsoDate(ev.date)) continue;
    const uid = ev.icsUid || `procurator-${ev.id}@procurator.local`;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.name)}`);

    const endDate = ev.endDate && isStrictValidIsoDate(ev.endDate) && ev.endDate >= ev.date ? ev.endDate : ev.date;

    if (ev.allDay || !ev.startTime) {
      lines.push(`DTSTART;VALUE=DATE:${formatDateCompact(ev.date)}`);
      // RFC 5545 all-day DTEND is exclusive (endDate + 1 day)
      lines.push(`DTEND;VALUE=DATE:${formatDateCompact(addDaysLocal(endDate, 1))}`);
    } else {
      lines.push(`DTSTART:${formatDateTimeCompact(ev.date, ev.startTime)}`);
      const endT = ev.endTime || ev.startTime;
      lines.push(`DTEND:${formatDateTimeCompact(endDate, endT)}`);
    }

    if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (ev.category) lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
    if (ev.link && /^https?:\/\//i.test(ev.link.trim())) {
      lines.push(`URL:${ev.link.trim()}`);
    }
    const rrule = buildRRule(ev);
    if (rrule) lines.push(`RRULE:${rrule}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

// --- ICS Import Parser & Duplicate Detector ---

export interface ParsedIcsEvent {
  uid: string;
  name: string;
  date: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  multiDay: boolean;
  description: string;
  location: string;
  link: string;
  category: string;
  recurrence: ReminderRecurrenceMode;
  recurrenceConfig: ReminderRecurrenceConfig | null;
  repeatEndType: 'never' | 'on_date' | 'after_count';
  repeatEndDate: string | null;
  repeatEndCount: number | null;
  duplicateOfId?: string | null;
  duplicateReason?: string | null;
}

export interface IcsParseResult {
  events: ParsedIcsEvent[];
  errors: string[];
  duplicateCount: number;
}

function parseIcsDateValue(rawVal: string, params: string): { date: string; time: string | null; isDateOnly: boolean } | null {
  const val = rawVal.trim();
  const isDateParam = /VALUE=DATE\b/i.test(params);

  // YYYYMMDD
  const dOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
  if (dOnly || (isDateParam && /^(\d{4})(\d{2})(\d{2})/.test(val))) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(val)!;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!isStrictValidCalendarDate(y, mo, d)) return null;
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, isDateOnly: true };
  }

  // YYYYMMDDTHHMMSS(Z)?
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (dt) {
    const y = Number(dt[1]);
    const mo = Number(dt[2]);
    const d = Number(dt[3]);
    const hh = Number(dt[4]);
    const mm = Number(dt[5]);
    const ss = Number(dt[6]);
    if (!isStrictValidCalendarDate(y, mo, d) || hh > 23 || mm > 59 || ss > 59) return null;
    if (dt[7]) {
      // UTC timestamp -> convert to local date & time
      const localDt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
      return {
        date: `${localDt.getFullYear()}-${pad2(localDt.getMonth() + 1)}-${pad2(localDt.getDate())}`,
        time: `${pad2(localDt.getHours())}:${pad2(localDt.getMinutes())}`,
        isDateOnly: false,
      };
    }
    return {
      date: `${dt[1]}-${dt[2]}-${dt[3]}`,
      time: `${dt[4]}:${dt[5]}`,
      isDateOnly: false,
    };
  }
  return null;
}

function parseRRule(rruleRaw: string): {
  recurrence: ReminderRecurrenceMode;
  recurrenceConfig: ReminderRecurrenceConfig | null;
  repeatEndType: 'never' | 'on_date' | 'after_count';
  repeatEndDate: string | null;
  repeatEndCount: number | null;
} {
  const map = new Map<string, string>();
  for (const part of rruleRaw.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      map.set(part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).trim().toUpperCase());
    }
  }
  const freq = map.get('FREQ') || '';
  const interval = Math.max(1, Number(map.get('INTERVAL') || '1') || 1);
  const byday = map.get('BYDAY') || '';
  const bymonthday = map.get('BYMONTHDAY') ? Number(map.get('BYMONTHDAY')) : undefined;

  let repeatEndType: 'never' | 'on_date' | 'after_count' = 'never';
  let repeatEndDate: string | null = null;
  let repeatEndCount: number | null = null;
  if (map.has('COUNT')) {
    const c = Number(map.get('COUNT'));
    if (c > 0) {
      repeatEndType = 'after_count';
      repeatEndCount = Math.floor(c);
    }
  } else if (map.has('UNTIL')) {
    const u = parseIcsDateValue(map.get('UNTIL')!, '');
    if (u) {
      repeatEndType = 'on_date';
      repeatEndDate = u.date;
    }
  }

  if (freq === 'DAILY') {
    if (interval === 1) {
      return { recurrence: 'daily', recurrenceConfig: { mode: 'daily' }, repeatEndType, repeatEndDate, repeatEndCount };
    }
    return {
      recurrence: 'every_n_days',
      recurrenceConfig: { mode: 'every_n_days', intervalValue: interval },
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
    };
  }

  if (freq === 'WEEKLY') {
    if (byday === 'MO,TU,WE,TH,FR') {
      return {
        recurrence: 'weekdays',
        recurrenceConfig: { mode: 'weekdays', weekdays: [1, 2, 3, 4, 5] },
        repeatEndType,
        repeatEndDate,
        repeatEndCount,
      };
    }
    if (byday === 'SA,SU' || byday === 'SU,SA') {
      return {
        recurrence: 'weekends',
        recurrenceConfig: { mode: 'weekends', weekdays: [0, 6] },
        repeatEndType,
        repeatEndDate,
        repeatEndCount,
      };
    }
    if (byday) {
      const wds = byday
        .split(',')
        .map((code) => ICS_BYDAY.indexOf(code.replace(/[^A-Z]/g, '')))
        .filter((i) => i >= 0);
      if (wds.length > 0) {
        return {
          recurrence: 'selected_weekdays',
          recurrenceConfig: { mode: 'selected_weekdays', weekdays: wds, intervalValue: interval },
          repeatEndType,
          repeatEndDate,
          repeatEndCount,
        };
      }
    }
    return {
      recurrence: 'every_n_weeks',
      recurrenceConfig: { mode: 'every_n_weeks', intervalValue: interval },
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
    };
  }

  if (freq === 'MONTHLY') {
    const nthMatch = /^(-?\d+)([A-Z]{2})$/.exec(byday);
    if (nthMatch && ICS_BYDAY.includes(nthMatch[2])) {
      return {
        recurrence: 'every_n_months',
        recurrenceConfig: {
          mode: 'every_n_months',
          intervalValue: interval,
          monthMode: 'nth_weekday',
          nthWeekday: Number(nthMatch[1]),
          weekdayForMonth: ICS_BYDAY.indexOf(nthMatch[2]),
        },
        repeatEndType,
        repeatEndDate,
        repeatEndCount,
      };
    }
    return {
      recurrence: 'every_n_months',
      recurrenceConfig: {
        mode: 'every_n_months',
        intervalValue: interval,
        monthMode: 'day_of_month',
        dayOfMonth: bymonthday && bymonthday >= 1 && bymonthday <= 31 ? bymonthday : undefined,
      },
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
    };
  }

  if (freq === 'YEARLY') {
    return {
      recurrence: 'every_n_years',
      recurrenceConfig: { mode: 'every_n_years', intervalValue: interval },
      repeatEndType,
      repeatEndDate,
      repeatEndCount,
    };
  }

  return { recurrence: 'once', recurrenceConfig: null, repeatEndType: 'never', repeatEndDate: null, repeatEndCount: null };
}

export function parseIcsContent(icsText: string, existingEvents: CalendarEvent[] = []): IcsParseResult {
  const errors: string[] = [];
  if (!icsText || !icsText.includes('BEGIN:VCALENDAR')) {
    return { events: [], errors: ['Not a valid iCalendar (.ics) file (missing BEGIN:VCALENDAR).'], duplicateCount: 0 };
  }

  // Unfold RFC 5545 folded lines (CRLF + single space or tab)
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const rawLines = unfolded.split(/\r?\n/);

  const existingByUid = new Map<string, CalendarEvent>();
  const existingBySignature = new Map<string, CalendarEvent>();
  for (const ev of existingEvents) {
    if (ev.deletedAt) continue;
    if (ev.icsUid) existingByUid.set(ev.icsUid, ev);
    const sig = `${ev.name.trim().toLowerCase()}|${ev.date}|${ev.startTime || 'allday'}`;
    existingBySignature.set(sig, ev);
  }

  const parsed: ParsedIcsEvent[] = [];
  let inEvent = false;
  let inSubComponent = false;
  let cur: Record<string, { value: string; params: string }> = {};
  let eventIndex = 0;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      inSubComponent = false;
      cur = {};
      eventIndex++;
      continue;
    }
    if (line === 'END:VEVENT') {
      inEvent = false;
      const summary = cur.SUMMARY ? unescapeIcsText(cur.SUMMARY.value).trim() : '';
      const dtStart = cur.DTSTART ? parseIcsDateValue(cur.DTSTART.value, cur.DTSTART.params) : null;
      if (!summary || !dtStart) {
        errors.push(`Skipped VEVENT #${eventIndex}: missing or invalid SUMMARY / DTSTART.`);
        continue;
      }

      const dtEnd = cur.DTEND ? parseIcsDateValue(cur.DTEND.value, cur.DTEND.params) : null;
      const allDay = dtStart.isDateOnly;
      let endDate: string | null = null;
      let endTime: string | null = null;

      if (dtEnd) {
        if (allDay) {
          // RFC 5545 exclusive DTEND -> subtract 1 day for inclusive endDate
          const inclusive = addDaysLocal(dtEnd.date, -1);
          endDate = inclusive >= dtStart.date ? inclusive : dtStart.date;
        } else {
          endDate = dtEnd.date >= dtStart.date ? dtEnd.date : dtStart.date;
          endTime = dtEnd.time;
        }
      }

      const multiDay = Boolean(endDate && endDate > dtStart.date);
      const rawLink = cur.URL ? cur.URL.value.trim() : '';
      const safeLink = /^https?:\/\//i.test(rawLink) ? rawLink : '';
      const rawCat = cur.CATEGORIES ? unescapeIcsText(cur.CATEGORIES.value).split(',')[0]?.trim() || 'Other' : 'Other';
      const uid = cur.UID ? cur.UID.value.trim() : `import-${eventIndex}-${dtStart.date}`;
      const rrule = cur.RRULE
        ? parseRRule(cur.RRULE.value)
        : {
            recurrence: 'once' as ReminderRecurrenceMode,
            recurrenceConfig: null,
            repeatEndType: 'never' as const,
            repeatEndDate: null,
            repeatEndCount: null,
          };

      const sig = `${summary.toLowerCase()}|${dtStart.date}|${allDay ? 'allday' : dtStart.time || 'allday'}`;
      const dupByUid = existingByUid.get(uid);
      const dupBySig = existingBySignature.get(sig);
      const dup = dupByUid || dupBySig || null;

      parsed.push({
        uid,
        name: summary,
        date: dtStart.date,
        endDate: multiDay ? endDate : null,
        startTime: allDay ? null : dtStart.time,
        endTime: allDay ? null : endTime,
        allDay,
        multiDay,
        description: cur.DESCRIPTION ? unescapeIcsText(cur.DESCRIPTION.value) : '',
        location: cur.LOCATION ? unescapeIcsText(cur.LOCATION.value) : '',
        link: safeLink,
        category: rawCat,
        ...rrule,
        duplicateOfId: dup ? dup.id : null,
        duplicateReason: dupByUid
          ? 'Matches existing event UID'
          : dupBySig
          ? 'Matches existing event title, date, and start time'
          : null,
      });
      continue;
    }

    if (!inEvent) continue;
    if (line.startsWith('BEGIN:')) {
      inSubComponent = true; // e.g., VALARM
      continue;
    }
    if (line.startsWith('END:')) {
      inSubComponent = false;
      continue;
    }
    if (inSubComponent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const left = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = left.indexOf(';');
    const propName = (semiIdx >= 0 ? left.slice(0, semiIdx) : left).toUpperCase();
    const params = semiIdx >= 0 ? left.slice(semiIdx + 1) : '';
    if (!cur[propName]) {
      cur[propName] = { value, params };
    }
  }

  const duplicateCount = parsed.filter((e) => Boolean(e.duplicateOfId)).length;
  return { events: parsed, errors, duplicateCount };
}
