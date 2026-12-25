import {
  DEFAULT_ACTIVITY_CATEGORIES,
  legacyKindToDefaultCategoryId,
} from './activityTypes';
import type {
  ActiveTimeSegment,
  AcademicSubjectAnalytics,
  AnalyticsDashboardPayload,
  AnalyticsEngineInput,
  AnalyticsGranularity,
  AnalyticsQueryFilters,
  DateWindow,
  DynamicCategoryMetric,
  HeatmapCell,
  MetricDelta,
  OverlapWarning,
  PeriodComparisonRow,
  TargetAttainmentRow,
  TimeAllocationSlice,
  TimeSeriesBucket,
} from './analyticsTypes';
import type {
  ActiveSession,
  ActivityCategoryRecord,
  FuturePlanRecord,
  HabitItem,
  PlannerActivity,
  ProjectStatus,
  StudySessionRecord,
} from './types';

export const PRODUCTIVE_KINDS = new Set(['study', 'problem_solving', 'project', 'revision', 'other']);
export const PROJECT_STATUSES_ORDER: ProjectStatus[] = [
  'Yet to Start',
  'In Progress',
  'On Hold',
  'Completed',
  'Dropped',
];
export const FUTURE_HORIZONS: { key: FuturePlanRecord['horizonKey']; label: string }[] = [
  { key: '10-year', label: '10-Year Vision' },
  { key: '3-year', label: '3-Year Plan' },
  { key: '1-year', label: '1-Year Plan' },
  { key: '3-month', label: '3-Month Plan' },
  { key: '1-month', label: '1-Month Plan' },
  { key: 'custom', label: 'Custom Horizon' },
];

export const HEATMAP_BUCKETS: { level: 0 | 1 | 2 | 3 | 4; label: string }[] = [
  { level: 0, label: '0m' },
  { level: 1, label: '>0–1h' },
  { level: 2, label: '>1–2h' },
  { level: 3, label: '>2–4h' },
  { level: 4, label: '>4h' },
];

// =========================================================================
// LOCAL CALENDAR DATE UTILITIES (DST-SAFE, HALF-OPEN LOCAL MIDNIGHT BOUNDS)
// =========================================================================

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateStr(s: string | undefined | null): s is string {
  if (!s || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function addDaysLocal(dateStr: string, days: number): string {
  const dt = parseLocalDate(dateStr);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

export function diffDaysLocal(startDate: string, endDate: string): number {
  const a = parseLocalDate(startDate);
  const b = parseLocalDate(endDate);
  // Use UTC midnight difference to avoid DST 23h/25h off-by-one errors
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

export function localMidnightMs(dateStr: string): number {
  return parseLocalDate(dateStr).getTime();
}

export function enumerateDates(startDate: string, endDate: string): string[] {
  if (startDate > endDate) return [];
  const res: string[] = [];
  const total = diffDaysLocal(startDate, endDate);
  for (let i = 0; i <= total; i++) {
    res.push(addDaysLocal(startDate, i));
  }
  return res;
}

export function weekdayOf(dateStr: string): number {
  return parseLocalDate(dateStr).getDay(); // 0=Sun..6=Sat
}

export function startOfCalendarWeek(dateStr: string, firstDayOfWeek: 'monday' | 'sunday'): string {
  const wd = weekdayOf(dateStr);
  const offset = firstDayOfWeek === 'monday' ? (wd + 6) % 7 : wd;
  return addDaysLocal(dateStr, -offset);
}

export function monthStart(year: number, monthIndex0: number): string {
  return formatLocalDate(new Date(year, monthIndex0, 1));
}

export function monthEnd(year: number, monthIndex0: number): string {
  return formatLocalDate(new Date(year, monthIndex0 + 1, 0));
}

function formatShortDate(dateStr: string): string {
  const d = parseLocalDate(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatRangeLabel(startDate: string, endDate: string): string {
  if (startDate === endDate) {
    return parseLocalDate(startDate).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  const s = parseLocalDate(startDate);
  const e = parseLocalDate(endDate);
  if (s.getFullYear() === e.getFullYear()) {
    return `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${e.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }
  return `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} – ${e.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export function resolveDateWindows(
  filters: AnalyticsQueryFilters,
  earliestRecordDate: string | null
): { window: DateWindow | null; comparisonWindow: DateWindow | null; today: string; error: string | null } {
  const refDate = filters.nowIso ? new Date(filters.nowIso) : new Date();
  const today = formatLocalDate(Number.isNaN(refDate.getTime()) ? new Date() : refDate);
  const firstDay = filters.firstDayOfWeek === 'sunday' ? 'sunday' : 'monday';
  const offset = Math.trunc(Number(filters.periodOffset || 0));
  const compareMode = filters.compareMode || 'elapsed';

  let startDate = today;
  let endDate = today;

  if (filters.range === 'today') {
    startDate = addDaysLocal(today, offset);
    endDate = startDate;
  } else if (filters.range === 'week') {
    const baseStart = startOfCalendarWeek(today, firstDay);
    startDate = addDaysLocal(baseStart, offset * 7);
    endDate = addDaysLocal(startDate, 6);
  } else if (filters.range === 'month') {
    const base = parseLocalDate(today);
    const target = new Date(base.getFullYear(), base.getMonth() + offset, 1);
    startDate = monthStart(target.getFullYear(), target.getMonth());
    endDate = monthEnd(target.getFullYear(), target.getMonth());
  } else if (filters.range === 'year') {
    const y = parseLocalDate(today).getFullYear() + offset;
    startDate = `${y}-01-01`;
    endDate = `${y}-12-31`;
  } else if (filters.range === 'all') {
    startDate = earliestRecordDate && earliestRecordDate <= today ? earliestRecordDate : today;
    endDate = today;
  } else if (filters.range === 'custom') {
    if (!isValidDateStr(filters.from) || !isValidDateStr(filters.to)) {
      return {
        window: null,
        comparisonWindow: null,
        today,
        error: 'Invalid custom date range. Please provide valid YYYY-MM-DD start and end dates.',
      };
    }
    if (filters.from > filters.to) {
      return {
        window: null,
        comparisonWindow: null,
        today,
        error: 'Custom start date cannot be after end date.',
      };
    }
    startDate = filters.from;
    endDate = filters.to;
  }

  const exclusiveEndDate = addDaysLocal(endDate, 1);
  const dayCount = diffDaysLocal(startDate, endDate) + 1;
  const isPartial = startDate <= today && today < endDate;
  const elapsedEndDate = endDate > today ? (startDate <= today ? today : endDate) : endDate;

  const mainWindow: DateWindow = {
    startDate,
    endDate,
    exclusiveEndDate,
    startMs: localMidnightMs(startDate),
    endMs: localMidnightMs(exclusiveEndDate),
    label: formatRangeLabel(startDate, endDate),
    dayCount,
    isPartial,
    elapsedEndDate,
  };

  if (compareMode === 'none' || filters.range === 'all') {
    return { window: mainWindow, comparisonWindow: null, today, error: null };
  }

  // Determine previous comparable window
  let prevStart = addDaysLocal(startDate, -dayCount);
  let prevEnd = addDaysLocal(startDate, -1);

  if (filters.range === 'today') {
    prevStart = addDaysLocal(startDate, -1);
    prevEnd = prevStart;
  } else if (filters.range === 'week') {
    prevStart = addDaysLocal(startDate, -7);
    if (compareMode === 'elapsed' && isPartial) {
      const elapsedDays = diffDaysLocal(startDate, today);
      prevEnd = addDaysLocal(prevStart, elapsedDays);
    } else {
      prevEnd = addDaysLocal(prevStart, 6);
    }
  } else if (filters.range === 'month') {
    const s = parseLocalDate(startDate);
    const prevMonth = new Date(s.getFullYear(), s.getMonth() - 1, 1);
    prevStart = monthStart(prevMonth.getFullYear(), prevMonth.getMonth());
    const prevFullEnd = monthEnd(prevMonth.getFullYear(), prevMonth.getMonth());
    if (compareMode === 'elapsed' && isPartial) {
      const elapsedDays = diffDaysLocal(startDate, today);
      const candidate = addDaysLocal(prevStart, elapsedDays);
      prevEnd = candidate <= prevFullEnd ? candidate : prevFullEnd;
    } else {
      prevEnd = prevFullEnd;
    }
  } else if (filters.range === 'year') {
    const prevY = parseLocalDate(startDate).getFullYear() - 1;
    prevStart = `${prevY}-01-01`;
    const prevFullEnd = `${prevY}-12-31`;
    if (compareMode === 'elapsed' && isPartial) {
      const elapsedDays = diffDaysLocal(startDate, today);
      const candidate = addDaysLocal(prevStart, elapsedDays);
      prevEnd = candidate <= prevFullEnd ? candidate : prevFullEnd;
    } else {
      prevEnd = prevFullEnd;
    }
  } else if (filters.range === 'custom') {
    const span = compareMode === 'elapsed' && isPartial ? diffDaysLocal(startDate, today) + 1 : dayCount;
    prevEnd = addDaysLocal(startDate, -1);
    prevStart = addDaysLocal(prevEnd, -(span - 1));
  }

  const prevExcl = addDaysLocal(prevEnd, 1);
  const compWindow: DateWindow = {
    startDate: prevStart,
    endDate: prevEnd,
    exclusiveEndDate: prevExcl,
    startMs: localMidnightMs(prevStart),
    endMs: localMidnightMs(prevExcl),
    label: formatRangeLabel(prevStart, prevEnd),
    dayCount: diffDaysLocal(prevStart, prevEnd) + 1,
    isPartial: compareMode === 'elapsed' && isPartial,
    elapsedEndDate: prevEnd,
  };

  return { window: mainWindow, comparisonWindow: compWindow, today, error: null };
}

export function resolveGranularity(
  requested: AnalyticsGranularity | undefined,
  window: DateWindow
): Exclude<AnalyticsGranularity, 'auto'> {
  if (requested && requested !== 'auto') {
    if (requested === 'hourly' && window.dayCount > 3) return 'daily';
    return requested;
  }
  if (window.dayCount === 1) return 'hourly';
  if (window.dayCount <= 45) return 'daily';
  if (window.dayCount <= 180) return 'weekly';
  return 'monthly';
}

// =========================================================================
// ACTIVE SEGMENT SPLITTING (LOCAL MIDNIGHT & HOURLY ACCURACY)
// =========================================================================

export interface DayHourSlice {
  date: string; // YYYY-MM-DD
  hour: number; // 0..23
  seconds: number;
}

/**
 * Splits a list of active ISO intervals across exact local calendar day and hour boundaries.
 * Paused intervals are excluded because they are absent from `segments`.
 */
export function splitSegmentsByLocalDayHour(segments: ActiveTimeSegment[]): DayHourSlice[] {
  const acc = new Map<string, DayHourSlice>();
  for (const seg of segments) {
    const startMs = Date.parse(seg.startIso);
    const endMs = Date.parse(seg.endIso);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    let cursor = startMs;
    while (cursor < endMs) {
      const d = new Date(cursor);
      const date = formatLocalDate(d);
      const hour = d.getHours();
      const nextHourMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour + 1, 0, 0, 0).getTime();
      const sliceEnd = Math.min(endMs, nextHourMs);
      const sec = Math.max(0, (sliceEnd - cursor) / 1000);
      if (sec > 0) {
        const key = `${date}|${hour}`;
        const prev = acc.get(key);
        if (prev) prev.seconds += sec;
        else acc.set(key, { date, hour, seconds: sec });
      }
      cursor = sliceEnd;
    }
  }
  return Array.from(acc.values()).map((s) => ({
    ...s,
    seconds: Math.round(s.seconds),
  }));
}

export function getSessionDayHourSlices(session: StudySessionRecord): DayHourSlice[] {
  const segs = session.activeSegments;
  if (Array.isArray(segs) && segs.length > 0) {
    const slices = splitSegmentsByLocalDayHour(segs);
    const segSum = slices.reduce((s, x) => s + x.seconds, 0);
    if (segSum > 0) {
      // If user manually edited durationSec after finishing, scale slices proportionally so edits take effect accurately
      if (Math.abs(segSum - session.durationSec) > 2 && session.durationSec >= 0) {
        const ratio = session.durationSec / segSum;
        return slices.map((sl) => ({ ...sl, seconds: Math.round(sl.seconds * ratio) }));
      }
      return slices;
    }
  }
  // If startedAt & endedAt exist without explicit activeSegments, split [startedAt, endedAt) scaled to durationSec
  if (session.startedAt && session.endedAt) {
    const sMs = Date.parse(session.startedAt);
    const eMs = Date.parse(session.endedAt);
    if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
      const rawSlices = splitSegmentsByLocalDayHour([{ startIso: session.startedAt, endIso: session.endedAt }]);
      const rawSum = rawSlices.reduce((s, x) => s + x.seconds, 0);
      if (rawSum > 0) {
        const ratio = session.durationSec / rawSum;
        return rawSlices.map((sl) => ({ ...sl, seconds: Math.round(sl.seconds * ratio) }));
      }
    }
  }
  // Manual or legacy session without timestamps: assign to session.date at noon (no fabricated time)
  if (!isValidDateStr(session.date)) return [];
  return [{ date: session.date, hour: 12, seconds: Math.max(0, Math.round(session.durationSec || 0)) }];
}

export function computeLiveSessionSlices(active: ActiveSession, nowIso: string): { slices: DayHourSlice[]; totalSec: number } {
  const nowMs = Date.parse(nowIso);
  const segs: ActiveTimeSegment[] = Array.isArray(active.segments) ? [...active.segments] : [];
  if (active.status === 'running' && active.lastResumedAt && Number.isFinite(nowMs)) {
    const lastMs = Date.parse(active.lastResumedAt);
    if (Number.isFinite(lastMs) && nowMs > lastMs) {
      segs.push({ startIso: active.lastResumedAt, endIso: nowIso });
    }
  }
  if (segs.length > 0) {
    const slices = splitSegmentsByLocalDayHour(segs);
    const totalSec = slices.reduce((s, x) => s + x.seconds, 0);
    return { slices, totalSec };
  }
  // Fallback when segments weren't recorded on an older active session
  let totalSec = Math.max(0, Math.round(active.accumulatedSec || 0));
  if (active.status === 'running' && active.lastResumedAt && Number.isFinite(nowMs)) {
    const lastMs = Date.parse(active.lastResumedAt);
    if (Number.isFinite(lastMs) && nowMs > lastMs) {
      totalSec += Math.floor((nowMs - lastMs) / 1000);
    }
  }
  const fallbackDate = formatLocalDate(new Date(Number.isFinite(nowMs) ? nowMs : Date.now()));
  const fallbackHour = new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).getHours();
  return {
    slices: totalSec > 0 ? [{ date: fallbackDate, hour: fallbackHour, seconds: totalSec }] : [],
    totalSec,
  };
}

export function detectOverlappingSessions(sessions: StudySessionRecord[]): OverlapWarning[] {
  const intervals: { id: string; date: string; startMs: number; endMs: number }[] = [];
  for (const s of sessions) {
    if (s.activeSegments && s.activeSegments.length > 0) {
      for (const seg of s.activeSegments) {
        const a = Date.parse(seg.startIso);
        const b = Date.parse(seg.endIso);
        if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
          intervals.push({ id: s.id, date: formatLocalDate(new Date(a)), startMs: a, endMs: b });
        }
      }
    } else if (s.startedAt && s.endedAt) {
      const a = Date.parse(s.startedAt);
      const b = Date.parse(s.endedAt);
      if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
        intervals.push({ id: s.id, date: s.date, startMs: a, endMs: b });
      }
    }
  }
  intervals.sort((x, y) => x.startMs - y.startMs);
  const warnings: OverlapWarning[] = [];
  const seenPairs = new Set<string>();
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      if (intervals[j].startMs >= intervals[i].endMs) break;
      if (intervals[i].id === intervals[j].id) continue;
      const overlapSec = Math.floor((Math.min(intervals[i].endMs, intervals[j].endMs) - intervals[j].startMs) / 1000);
      if (overlapSec >= 60) {
        const pairKey = [intervals[i].id, intervals[j].id].sort().join('|');
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          const mins = Math.round(overlapSec / 60);
          warnings.push({
            sessionIdA: intervals[i].id,
            sessionIdB: intervals[j].id,
            date: intervals[i].date,
            overlapMinutes: mins,
            message: `Two recorded sessions overlap by ${mins}m on ${intervals[i].date}. Both records are preserved.`,
          });
        }
      }
    }
  }
  return warnings;
}

// =========================================================================
// SAFE DELTA & PERCENTAGE HELPERS (ZERO NaN / INFINITY)
// =========================================================================

export function safePct(numerator: number, denominator: number, decimals = 1): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  const factor = Math.pow(10, decimals);
  return Math.round((numerator / denominator) * 100 * factor) / factor;
}

export function buildDelta(current: number, previous: number | null): MetricDelta {
  if (previous === null || !Number.isFinite(previous)) {
    return { current, previous: null, delta: null, pctChange: null, label: 'No baseline' };
  }
  const delta = Math.round((current - previous) * 100) / 100;
  if (previous === 0) {
    if (current > 0) {
      return { current, previous: 0, delta, pctChange: null, label: 'New activity' };
    }
    return { current, previous: 0, delta: 0, pctChange: null, label: 'No change' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  const sign = pct > 0 ? '+' : '';
  return { current, previous, delta, pctChange: pct, label: `${sign}${pct}%` };
}

export function heatmapBucketForSeconds(sec: number): 0 | 1 | 2 | 3 | 4 {
  if (sec <= 0) return 0;
  if (sec <= 3600) return 1; // >0 - 1h
  if (sec <= 7200) return 2; // >1 - 2h
  if (sec <= 14400) return 3; // >2 - 4h
  return 4; // >4h
}

// =========================================================================
// HABIT ELIGIBILITY & STREAKS
// =========================================================================

export function isHabitEligibleOnDate(habit: HabitItem, dateStr: string, today: string): boolean {
  if (habit.archived || habit.paused) return false;
  if (dateStr > today) return false;
  const createdDate = isValidDateStr(habit.createdAt.slice(0, 10))
    ? habit.createdAt.slice(0, 10)
    : formatLocalDate(new Date(habit.createdAt));
  const startBound = habit.startDate && isValidDateStr(habit.startDate) ? habit.startDate : createdDate;
  if (dateStr < startBound) return false;
  if (habit.endDate && isValidDateStr(habit.endDate) && dateStr > habit.endDate) return false;
  if (Array.isArray(habit.recurrenceDays) && habit.recurrenceDays.length > 0) {
    const wd = weekdayOf(dateStr);
    if (!habit.recurrenceDays.includes(wd)) return false;
  }
  return true;
}

export function computeHabitStreaks(habit: HabitItem, today: string): { currentStreak: number; longestStreak: number } {
  if (habit.archived || habit.paused) return { currentStreak: 0, longestStreak: 0 };
  const createdDate = isValidDateStr(habit.createdAt.slice(0, 10))
    ? habit.createdAt.slice(0, 10)
    : formatLocalDate(new Date(habit.createdAt));
  const startBound = habit.startDate && isValidDateStr(habit.startDate) ? habit.startDate : createdDate;
  const endBound = habit.endDate && isValidDateStr(habit.endDate) && habit.endDate < today ? habit.endDate : today;
  if (startBound > endBound) return { currentStreak: 0, longestStreak: 0 };

  const compSet = new Set(habit.completions);
  const dates = enumerateDates(startBound, endBound);
  let longest = 0;
  let running = 0;
  for (const d of dates) {
    if (!isHabitEligibleOnDate(habit, d, today)) continue;
    if (compSet.has(d)) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }
  return { currentStreak: running, longestStreak: longest };
}

// =========================================================================
// MAIN AUTHORITATIVE ANALYTICS AGGREGATION ENGINE
// =========================================================================

function deduplicateSessions(raw: StudySessionRecord[]): StudySessionRecord[] {
  const map = new Map<string, StudySessionRecord>();
  for (const s of raw) {
    if (s.deletedAt) continue;
    if (!map.has(s.id)) {
      map.set(s.id, s);
    }
  }
  return Array.from(map.values());
}

function matchesAcademicScope(
  scopeVal: string | undefined | null,
  sectionIdVal: string | undefined | null,
  filterScope: string | undefined | null
): boolean {
  if (!filterScope || filterScope === 'all') return true;
  if (scopeVal === filterScope || sectionIdVal === filterScope) return true;
  if (filterScope === 'sec-semester' && scopeVal === 'semester') return true;
  if (filterScope === 'sec-gate' && scopeVal === 'gate') return true;
  if (filterScope === 'sec-others' && scopeVal === 'others') return true;
  if (filterScope === 'semester' && sectionIdVal === 'sec-semester') return true;
  if (filterScope === 'gate' && sectionIdVal === 'sec-gate') return true;
  if (filterScope === 'others' && sectionIdVal === 'sec-others') return true;
  return false;
}

interface ResolvedCatMeta {
  categoryId: string;
  subcategoryId: string | null;
  name: string;
  color: string;
  icon: string;
  internalKey: string | null;
  relationshipType: string;
  productive: boolean;
  allowQuestionsAttempted: boolean;
  legacyBucket: 'study' | 'problem_solving' | 'project' | 'revision' | 'other';
}

function buildCategoryLookup(categories?: ActivityCategoryRecord[]): Map<string, ActivityCategoryRecord> {
  const map = new Map<string, ActivityCategoryRecord>();
  const now = '1970-01-01T00:00:00.000Z';
  for (const seed of DEFAULT_ACTIVITY_CATEGORIES) {
    map.set(seed.id, {
      id: seed.id,
      parentId: null,
      internalKey: seed.internalKey,
      name: seed.name,
      color: seed.color,
      icon: seed.icon,
      relationshipType: seed.relationshipType,
      relationConfig: { ...seed.relationConfig },
      sortOrder: seed.sortOrder,
      isDefault: seed.isDefault,
      pinned: seed.pinned,
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (Array.isArray(categories)) {
    for (const c of categories) {
      map.set(c.id, c);
    }
  }
  return map;
}

function resolveSessionCatMeta(
  s: Pick<
    StudySessionRecord,
    | 'kind'
    | 'activityCategoryId'
    | 'activitySubcategoryId'
    | 'activityCategoryName'
    | 'activityCategoryColor'
    | 'activityCategoryIcon'
    | 'relationshipType'
  >,
  catMap: Map<string, ActivityCategoryRecord>
): ResolvedCatMeta {
  let subObj = s.activitySubcategoryId ? catMap.get(s.activitySubcategoryId) : undefined;
  let parentObj = s.activityCategoryId ? catMap.get(s.activityCategoryId) : undefined;
  if (parentObj && parentObj.parentId) {
    subObj = subObj || parentObj;
    parentObj = catMap.get(parentObj.parentId) || parentObj;
  }
  if (!parentObj && subObj?.parentId) {
    parentObj = catMap.get(subObj.parentId);
  }
  if (!parentObj) {
    const fallbackId = legacyKindToDefaultCategoryId(s.kind);
    parentObj = catMap.get(fallbackId);
  }
  const categoryId = parentObj?.id || s.activityCategoryId || legacyKindToDefaultCategoryId(s.kind);
  const internalKey = parentObj?.internalKey || null;
  const legacyBucket: ResolvedCatMeta['legacyBucket'] =
    s.kind === 'study' || internalKey === 'study'
      ? 'study'
      : s.kind === 'problem_solving' || internalKey === 'problem_solving'
      ? 'problem_solving'
      : s.kind === 'project' || internalKey === 'project'
      ? 'project'
      : s.kind === 'revision' || internalKey === 'revision'
      ? 'revision'
      : 'other';

  return {
    categoryId,
    subcategoryId: subObj?.id || s.activitySubcategoryId || null,
    name: parentObj?.name || s.activityCategoryName || 'Other',
    color: parentObj?.color || s.activityCategoryColor || '#64748b',
    icon: parentObj?.icon || s.activityCategoryIcon || 'clock',
    internalKey,
    relationshipType: parentObj?.relationshipType || s.relationshipType || 'general',
    productive: parentObj?.relationConfig?.productive !== false,
    allowQuestionsAttempted: Boolean(parentObj?.relationConfig?.allowQuestionsAttempted || s.kind === 'problem_solving'),
    legacyBucket,
  };
}

function sessionMatchesFilters(
  s: StudySessionRecord,
  filters: AnalyticsQueryFilters,
  catMap: Map<string, ActivityCategoryRecord>
): boolean {
  if (!matchesAcademicScope(s.scope, s.sectionId, filters.academicScope)) return false;
  if (filters.subjectId && s.subjectId !== filters.subjectId) return false;
  if (filters.projectId && s.projectId !== filters.projectId) return false;
  if (filters.skillId && s.learningItemId !== filters.skillId) return false;
  if (filters.category && filters.category !== 'all') {
    const meta = resolveSessionCatMeta(s, catMap);
    const f = filters.category;
    if (
      meta.categoryId !== f &&
      meta.subcategoryId !== f &&
      meta.internalKey !== f &&
      s.kind !== f
    ) {
      return false;
    }
  }
  return true;
}

function activityMatchesFilters(a: PlannerActivity, filters: AnalyticsQueryFilters): boolean {
  if (a.deletedAt) return false;
  if (filters.academicScope && filters.academicScope !== 'all') {
    const catMap: Record<string, string> = {
      Semester: 'semester',
      GATE: 'gate',
      Skill: 'others',
      Book: 'others',
    };
    if (!matchesAcademicScope(catMap[a.category], null, filters.academicScope)) return false;
  }
  if (filters.subjectId && a.linkedSubjectId !== filters.subjectId) return false;
  if (filters.projectId && a.linkedProjectId !== filters.projectId) return false;
  if (filters.category && filters.category !== 'all') {
    const f = filters.category;
    if (
      a.trackedWorkKind !== f &&
      a.activityCategoryId !== f &&
      a.activitySubcategoryId !== f
    ) {
      return false;
    }
  }
  return true;
}

function isActivityEligibleForExecution(a: PlannerActivity, window: DateWindow, today: string): boolean {
  if (a.deletedAt || !a.date || !isValidDateStr(a.date)) return false;
  if (a.date < window.startDate || a.date > window.endDate) return false;
  // Cancelled / postponed occurrences are excluded from eligible denominator
  if (a.state === 'postponed') return false;
  // Future not-yet-due occurrences do not enter denominator unless completed early
  if (a.date > today) {
    return a.state === 'completed';
  }
  return true;
}

interface BucketMeta {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
}

function buildBuckets(
  window: DateWindow,
  granularity: Exclude<AnalyticsGranularity, 'auto'>,
  firstDayOfWeek: 'monday' | 'sunday'
): BucketMeta[] {
  const buckets: BucketMeta[] = [];
  if (granularity === 'hourly') {
    const dates = enumerateDates(window.startDate, window.endDate);
    for (const d of dates) {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, '0');
        buckets.push({
          key: `${d}T${hh}`,
          label: dates.length === 1 ? `${hh}:00` : `${d.slice(5)} ${hh}:00`,
          startDate: d,
          endDate: d,
        });
      }
    }
    return buckets;
  }
  if (granularity === 'daily') {
    for (const d of enumerateDates(window.startDate, window.endDate)) {
      buckets.push({
        key: d,
        label: window.dayCount <= 14 ? formatShortDate(d) : d.slice(5),
        startDate: d,
        endDate: d,
      });
    }
    return buckets;
  }
  if (granularity === 'weekly') {
    let cursor = startOfCalendarWeek(window.startDate, firstDayOfWeek);
    while (cursor <= window.endDate) {
      const weekEnd = addDaysLocal(cursor, 6);
      const clampedStart = cursor < window.startDate ? window.startDate : cursor;
      const clampedEnd = weekEnd > window.endDate ? window.endDate : weekEnd;
      buckets.push({
        key: cursor,
        label: formatShortDate(clampedStart),
        startDate: clampedStart,
        endDate: clampedEnd,
      });
      cursor = addDaysLocal(cursor, 7);
    }
    return buckets;
  }
  // monthly
  const s = parseLocalDate(window.startDate);
  const e = parseLocalDate(window.endDate);
  let y = s.getFullYear();
  let m = s.getMonth();
  while (y < e.getFullYear() || (y === e.getFullYear() && m <= e.getMonth())) {
    const mStart = monthStart(y, m);
    const mEnd = monthEnd(y, m);
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    const label = new Date(y, m, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    buckets.push({
      key,
      label,
      startDate: mStart < window.startDate ? window.startDate : mStart,
      endDate: mEnd > window.endDate ? window.endDate : mEnd,
    });
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return buckets;
}

function bucketKeyForDateHour(
  date: string,
  hour: number,
  granularity: Exclude<AnalyticsGranularity, 'auto'>,
  firstDayOfWeek: 'monday' | 'sunday'
): string {
  if (granularity === 'hourly') return `${date}T${String(hour).padStart(2, '0')}`;
  if (granularity === 'daily') return date;
  if (granularity === 'weekly') return startOfCalendarWeek(date, firstDayOfWeek);
  return date.slice(0, 7);
}

interface CategoryAccum {
  seconds: number;
  sessionIds: Set<string>;
  subcategories: Map<string, { seconds: number; sessionIds: Set<string> }>;
}

interface PeriodTotals {
  studySec: number;
  problemSolvingSec: number;
  projectSec: number;
  revisionSec: number;
  otherSec: number;
  productiveSec: number;
  questionsAttempted: number;
  executionCompleted: number;
  executionEligible: number;
  executionRatePct: number | null;
  byCategory: Map<string, CategoryAccum>;
}

function addCategorySec(
  byCategory: Map<string, CategoryAccum>,
  categoryId: string,
  subcategoryId: string | null,
  seconds: number,
  sessionId: string | null
) {
  let acc = byCategory.get(categoryId);
  if (!acc) {
    acc = { seconds: 0, sessionIds: new Set(), subcategories: new Map() };
    byCategory.set(categoryId, acc);
  }
  acc.seconds += seconds;
  if (sessionId) acc.sessionIds.add(sessionId);
  if (subcategoryId) {
    let subAcc = acc.subcategories.get(subcategoryId);
    if (!subAcc) {
      subAcc = { seconds: 0, sessionIds: new Set() };
      acc.subcategories.set(subcategoryId, subAcc);
    }
    subAcc.seconds += seconds;
    if (sessionId) subAcc.sessionIds.add(sessionId);
  }
}

function computeWindowTotals(
  sessions: StudySessionRecord[],
  activities: PlannerActivity[],
  window: DateWindow,
  today: string,
  catMap: Map<string, ActivityCategoryRecord>,
  liveSlices: {
    id: string;
    kind: string;
    meta: ResolvedCatMeta;
    slices: DayHourSlice[];
  } | null
): PeriodTotals {
  let studySec = 0;
  let problemSolvingSec = 0;
  let projectSec = 0;
  let revisionSec = 0;
  let otherSec = 0;
  let productiveSec = 0;
  let questionsAttempted = 0;
  const byCategory = new Map<string, CategoryAccum>();

  for (const s of sessions) {
    const meta = resolveSessionCatMeta(s, catMap);
    const slices = getSessionDayHourSlices(s);
    let inRangeSec = 0;
    for (const sl of slices) {
      if (sl.date >= window.startDate && sl.date <= window.endDate) {
        inRangeSec += sl.seconds;
      }
    }
    const qDate = slices.length > 0 ? slices[0].date : s.date;
    const hasQuestionsInWindow =
      meta.allowQuestionsAttempted &&
      s.questionsAttempted !== null &&
      qDate >= window.startDate &&
      qDate <= window.endDate;

    if (inRangeSec > 0 || hasQuestionsInWindow) {
      if (meta.productive) {
        if (meta.legacyBucket === 'study') studySec += inRangeSec;
        else if (meta.legacyBucket === 'problem_solving') problemSolvingSec += inRangeSec;
        else if (meta.legacyBucket === 'project') projectSec += inRangeSec;
        else if (meta.legacyBucket === 'revision') revisionSec += inRangeSec;
        else otherSec += inRangeSec;
        productiveSec += inRangeSec;
      }
      addCategorySec(byCategory, meta.categoryId, meta.subcategoryId, inRangeSec, s.id);
    }

    if (hasQuestionsInWindow && s.questionsAttempted !== null) {
      questionsAttempted += Math.max(0, s.questionsAttempted);
    }
  }

  if (liveSlices) {
    let liveInRange = 0;
    for (const sl of liveSlices.slices) {
      if (sl.date >= window.startDate && sl.date <= window.endDate) {
        liveInRange += sl.seconds;
      }
    }
    if (liveInRange > 0) {
      if (liveSlices.meta.productive) {
        if (liveSlices.meta.legacyBucket === 'study') studySec += liveInRange;
        else if (liveSlices.meta.legacyBucket === 'problem_solving') problemSolvingSec += liveInRange;
        else if (liveSlices.meta.legacyBucket === 'project') projectSec += liveInRange;
        else if (liveSlices.meta.legacyBucket === 'revision') revisionSec += liveInRange;
        else otherSec += liveInRange;
        productiveSec += liveInRange;
      }
      addCategorySec(
        byCategory,
        liveSlices.meta.categoryId,
        liveSlices.meta.subcategoryId,
        liveInRange,
        liveSlices.id
      );
    }
  }

  let executionEligible = 0;
  let executionCompleted = 0;
  for (const a of activities) {
    if (!isActivityEligibleForExecution(a, window, today)) continue;
    executionEligible += 1;
    if (a.state === 'completed') executionCompleted += 1;
  }

  return {
    studySec,
    problemSolvingSec,
    projectSec,
    revisionSec,
    otherSec,
    productiveSec,
    questionsAttempted,
    executionCompleted,
    executionEligible,
    executionRatePct: safePct(executionCompleted, executionEligible),
    byCategory,
  };
}

export function computeAnalyticsDashboard(
  input: AnalyticsEngineInput,
  rawFilters: AnalyticsQueryFilters
): AnalyticsDashboardPayload {
  const nowIso = rawFilters.nowIso || new Date().toISOString();
  const firstDayOfWeek = rawFilters.firstDayOfWeek === 'sunday' ? 'sunday' : 'monday';
  const streakThresholdMin = Math.max(1, Math.round(Number(rawFilters.streakThresholdMin ?? 15)));
  const includeLive = Boolean(rawFilters.includeLive);

  // Deduplicate active (non-deleted) sessions by stable ID
  const allSessions = deduplicateSessions(input.sessions);
  const allActivities = input.activities.filter((a) => !a.deletedAt);

  // Find earliest real record date for 'all' range
  let earliestDate: string | null = null;
  const considerDate = (d: string | null | undefined) => {
    if (d && isValidDateStr(d) && (!earliestDate || d < earliestDate)) earliestDate = d;
  };
  for (const s of allSessions) considerDate(s.date);
  for (const a of allActivities) considerDate(a.date);
  for (const h of input.habits) {
    if (!h.archived) considerDate(h.startDate || h.createdAt.slice(0, 10));
  }
  for (const t of input.tasks) {
    if (!t.deletedAt) considerDate(t.dueDate || t.completedAt?.slice(0, 10));
  }

  const { window, comparisonWindow, today, error } = resolveDateWindows(
    { ...rawFilters, nowIso, firstDayOfWeek },
    earliestDate
  );

  // If custom date range is invalid, return clean structured error payload with zero NaN/fake bars
  if (error || !window) {
    const fallbackWindow: DateWindow = {
      startDate: today,
      endDate: today,
      exclusiveEndDate: addDaysLocal(today, 1),
      startMs: localMidnightMs(today),
      endMs: localMidnightMs(addDaysLocal(today, 1)),
      label: 'Invalid Range',
      dayCount: 0,
      isPartial: false,
      elapsedEndDate: today,
    };
    return buildEmptyErrorPayload(error || 'Invalid date range', today, input.currency, fallbackWindow, rawFilters, firstDayOfWeek, streakThresholdMin);
  }

  const catMap = buildCategoryLookup(input.activityCategories);
  const resolvedGranularity = resolveGranularity(rawFilters.granularity, window);
  const scopedSessions = allSessions.filter((s) => sessionMatchesFilters(s, rawFilters, catMap));
  const scopedActivities = allActivities.filter((a) => activityMatchesFilters(a, rawFilters));

  // Live session calculation (never writes duplicate records)
  let liveSessionSummary = null;
  let liveSlicesForTotals: {
    id: string;
    kind: string;
    meta: ResolvedCatMeta;
    slices: DayHourSlice[];
  } | null = null;
  if (input.activeSession) {
    const computed = computeLiveSessionSlices(input.activeSession, nowIso);
    const liveMeta = resolveSessionCatMeta(
      {
        kind: input.activeSession.trackedWorkKind,
        activityCategoryId: input.activeSession.activityCategoryId,
        activitySubcategoryId: input.activeSession.activitySubcategoryId,
        activityCategoryName: input.activeSession.activityCategoryName ?? undefined,
        activityCategoryColor: input.activeSession.activityCategoryColor ?? undefined,
        activityCategoryIcon: input.activeSession.activityCategoryIcon ?? undefined,
        relationshipType: input.activeSession.relationshipType,
      },
      catMap
    );
    liveSessionSummary = {
      id: input.activeSession.id,
      title: input.activeSession.title,
      kind: input.activeSession.trackedWorkKind,
      status: input.activeSession.status,
      activeSec: computed.totalSec,
      includedInTotals: includeLive,
    };
    if (includeLive) {
      liveSlicesForTotals = {
        id: `live:${input.activeSession.id}`,
        kind: input.activeSession.trackedWorkKind,
        meta: liveMeta,
        slices: computed.slices,
      };
    }
  }

  // Filter sessions that actually contribute inside the main window (for drill-down & overlap warnings)
  const sessionsInWindow: StudySessionRecord[] = [];
  const sessionWindowSlices = new Map<string, DayHourSlice[]>();
  for (const s of scopedSessions) {
    const slices = getSessionDayHourSlices(s).filter((sl) => sl.date >= window.startDate && sl.date <= window.endDate);
    const meta = resolveSessionCatMeta(s, catMap);
    const hasQuestionsInRange =
      meta.allowQuestionsAttempted &&
      s.questionsAttempted !== null &&
      s.date >= window.startDate &&
      s.date <= window.endDate;
    if (slices.length > 0 || hasQuestionsInRange) {
      sessionsInWindow.push(s);
      sessionWindowSlices.set(s.id, slices);
    }
  }

  const overlapWarnings: OverlapWarning[] = detectOverlappingSessions(sessionsInWindow);

  // Compute Overview totals (current & comparison)
  const currentTotals = computeWindowTotals(scopedSessions, scopedActivities, window, today, catMap, liveSlicesForTotals);

  // If comparing a partial period under 'elapsed' mode, compare current elapsed sub-window against comparisonWindow
  const currentComparableWindow: DateWindow =
    comparisonWindow && comparisonWindow.isPartial && window.isPartial
      ? {
          ...window,
          endDate: window.elapsedEndDate,
          exclusiveEndDate: addDaysLocal(window.elapsedEndDate, 1),
          endMs: localMidnightMs(addDaysLocal(window.elapsedEndDate, 1)),
        }
      : window;

  const currentForComparison =
    comparisonWindow && currentComparableWindow.endDate !== window.endDate
      ? computeWindowTotals(scopedSessions, scopedActivities, currentComparableWindow, today, catMap, liveSlicesForTotals)
      : currentTotals;

  const previousTotals = comparisonWindow
    ? computeWindowTotals(scopedSessions, scopedActivities, comparisonWindow, today, catMap, null)
    : null;

  // Build time series buckets (zero-activity dates explicitly included)
  const bucketMetas = buildBuckets(window, resolvedGranularity, firstDayOfWeek);
  const bucketMap = new Map<string, TimeSeriesBucket>();
  for (const bm of bucketMetas) {
    bucketMap.set(bm.key, {
      key: bm.key,
      label: bm.label,
      startDate: bm.startDate,
      endDate: bm.endDate,
      studySec: 0,
      problemSolvingSec: 0,
      projectSec: 0,
      revisionSec: 0,
      otherSec: 0,
      categorySeconds: {},
      productiveSec: 0,
      questionsAttempted: 0,
      plannedMin: 0,
      linkedActualSec: 0,
      unscheduledActualSec: 0,
      executionCompleted: 0,
      executionEligible: 0,
      cumulativeProductiveSec: 0,
      cumulativeQuestions: 0,
    });
  }

  // Track which planner activities already have linked study_sessions so we never double-count
  const linkedSessionsByActivity = new Map<string, number>();

  for (const s of sessionsInWindow) {
    const meta = resolveSessionCatMeta(s, catMap);
    const slices = sessionWindowSlices.get(s.id) || [];
    for (const sl of slices) {
      const bKey = bucketKeyForDateHour(sl.date, sl.hour, resolvedGranularity, firstDayOfWeek);
      const b = bucketMap.get(bKey);
      if (!b) continue;
      b.categorySeconds![meta.categoryId] = (b.categorySeconds![meta.categoryId] || 0) + sl.seconds;
      if (meta.productive) {
        if (meta.legacyBucket === 'study') b.studySec += sl.seconds;
        else if (meta.legacyBucket === 'problem_solving') b.problemSolvingSec += sl.seconds;
        else if (meta.legacyBucket === 'project') b.projectSec += sl.seconds;
        else if (meta.legacyBucket === 'revision') b.revisionSec += sl.seconds;
        else b.otherSec = (b.otherSec || 0) + sl.seconds;
        b.productiveSec += sl.seconds;

        if (s.plannerActivityId) {
          b.linkedActualSec += sl.seconds;
          linkedSessionsByActivity.set(
            s.plannerActivityId,
            (linkedSessionsByActivity.get(s.plannerActivityId) || 0) + sl.seconds
          );
        }
      }
    }
    if (meta.allowQuestionsAttempted && s.questionsAttempted !== null) {
      const firstSl = slices[0];
      const qDate = firstSl ? firstSl.date : s.date;
      const qHour = firstSl ? firstSl.hour : 12;
      if (qDate >= window.startDate && qDate <= window.endDate) {
        const bKey = bucketKeyForDateHour(qDate, qHour, resolvedGranularity, firstDayOfWeek);
        const b = bucketMap.get(bKey);
        if (b) b.questionsAttempted += Math.max(0, s.questionsAttempted);
      }
    }
  }

  if (liveSlicesForTotals) {
    const lm = liveSlicesForTotals.meta;
    for (const sl of liveSlicesForTotals.slices) {
      if (sl.date < window.startDate || sl.date > window.endDate) continue;
      const bKey = bucketKeyForDateHour(sl.date, sl.hour, resolvedGranularity, firstDayOfWeek);
      const b = bucketMap.get(bKey);
      if (!b) continue;
      b.categorySeconds![lm.categoryId] = (b.categorySeconds![lm.categoryId] || 0) + sl.seconds;
      if (lm.productive) {
        if (lm.legacyBucket === 'study') b.studySec += sl.seconds;
        else if (lm.legacyBucket === 'problem_solving') b.problemSolvingSec += sl.seconds;
        else if (lm.legacyBucket === 'project') b.projectSec += sl.seconds;
        else if (lm.legacyBucket === 'revision') b.revisionSec += sl.seconds;
        else b.otherSec = (b.otherSec || 0) + sl.seconds;
        b.productiveSec += sl.seconds;
      }
    }
  }

  // Planned vs actual & execution per bucket
  const filteredActivitiesInWindow: PlannerActivity[] = [];
  for (const a of scopedActivities) {
    if (!a.date || !isValidDateStr(a.date)) continue;
    if (a.date < window.startDate || a.date > window.endDate) continue;
    filteredActivitiesInWindow.push(a);

    const hour = a.startTime ? Math.min(23, Math.max(0, parseInt(a.startTime.slice(0, 2), 10) || 9)) : 9;
    const bKey = bucketKeyForDateHour(a.date, hour, resolvedGranularity, firstDayOfWeek);
    const b = bucketMap.get(bKey);
    if (!b) continue;

    if (isActivityEligibleForExecution(a, window, today)) {
      b.plannedMin += Math.max(0, Math.round(a.plannedDurationMin || 0));
      // Fallback for legacy planner activities that tracked actualDurationSec before plannerActivityId existed
      if (!linkedSessionsByActivity.has(a.id) && a.actualDurationSec > 0) {
        b.linkedActualSec += Math.round(a.actualDurationSec);
      }
      b.executionEligible += 1;
      if (a.state === 'completed') b.executionCompleted += 1;
    }
  }

  // Finalize unscheduled actual and cumulative sums
  const timeSeries: TimeSeriesBucket[] = [];
  let runProd = 0;
  let runQ = 0;
  let totalPlannedMin = 0;
  let totalLinkedActualSec = 0;
  let totalUnscheduledActualSec = 0;
  for (const b of bucketMap.values()) {
    b.unscheduledActualSec = Math.max(0, b.productiveSec - b.linkedActualSec);
    runProd += b.productiveSec;
    runQ += b.questionsAttempted;
    b.cumulativeProductiveSec = runProd;
    b.cumulativeQuestions = runQ;
    totalPlannedMin += b.plannedMin;
    totalLinkedActualSec += b.linkedActualSec;
    totalUnscheduledActualSec += b.unscheduledActualSec;
    timeSeries.push(b);
  }

  const totalAllActualSec = currentTotals.productiveSec;

  // Dynamic Categories breakdown (preserving archived categories if sessions exist in range)
  const parentCategories = Array.from(catMap.values())
    .filter((c) => !c.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const subCategoriesByParent = new Map<string, ActivityCategoryRecord[]>();
  for (const c of catMap.values()) {
    if (c.parentId) {
      if (!subCategoriesByParent.has(c.parentId)) subCategoriesByParent.set(c.parentId, []);
      subCategoriesByParent.get(c.parentId)!.push(c);
    }
  }
  for (const subs of subCategoriesByParent.values()) {
    subs.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }

  let dynamicTotalSec = 0;
  const allDynamicSessionIds = new Set<string>();
  for (const [catId, acc] of currentTotals.byCategory.entries()) {
    dynamicTotalSec += acc.seconds;
    for (const sid of acc.sessionIds) allDynamicSessionIds.add(sid);
    if (!catMap.has(catId)) {
      parentCategories.push({
        id: catId,
        parentId: null,
        internalKey: null,
        name: catId,
        color: '#64748b',
        icon: 'clock',
        relationshipType: 'general',
        relationConfig: { productive: true },
        sortOrder: 9999,
        isDefault: false,
        pinned: false,
        archived: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  const dynamicCategoryList: DynamicCategoryMetric[] = [];
  for (const cat of parentCategories) {
    const acc = currentTotals.byCategory.get(cat.id);
    const compAcc = currentForComparison.byCategory.get(cat.id);
    const prevAcc = previousTotals ? previousTotals.byCategory.get(cat.id) : null;
    const sec = acc?.seconds || 0;
    const sessCount = acc?.sessionIds.size || 0;
    if (cat.archived && sec === 0 && sessCount === 0) continue;

    const compSec = compAcc?.seconds || 0;
    const prevSec = previousTotals ? prevAcc?.seconds || 0 : null;
    const delta = buildDelta(compSec, prevSec);

    const subsForParent = subCategoriesByParent.get(cat.id) || [];
    const subMetrics: DynamicCategoryMetric['subcategories'] = [];
    for (const sub of subsForParent) {
      const subAcc = acc?.subcategories.get(sub.id);
      const subSec = subAcc?.seconds || 0;
      const subCount = subAcc?.sessionIds.size || 0;
      if (sub.archived && subSec === 0 && subCount === 0) continue;
      subMetrics.push({
        subcategoryId: sub.id,
        name: sub.name,
        color: sub.color || cat.color,
        seconds: subSec,
        minutes: Math.round(subSec / 60),
        sessionCount: subCount,
        avgDurationSec: subCount > 0 ? Math.round(subSec / subCount) : 0,
        pctOfParent: sec > 0 ? Math.round((subSec / sec) * 1000) / 10 : 0,
      });
    }

    dynamicCategoryList.push({
      categoryId: cat.id,
      name: cat.name,
      color: cat.color,
      icon: cat.icon,
      internalKey: cat.internalKey,
      relationshipType: cat.relationshipType,
      archived: cat.archived,
      seconds: sec,
      minutes: Math.round(sec / 60),
      sessionCount: sessCount,
      avgDurationSec: sessCount > 0 ? Math.round(sec / sessCount) : 0,
      pct: dynamicTotalSec > 0 ? Math.round((sec / dynamicTotalSec) * 1000) / 10 : 0,
      previousSeconds: prevSec,
      deltaPct: delta.pctChange,
      deltaLabel: delta.label,
      subcategories: subMetrics,
    });
  }

  // Allocation donut (4 mutually exclusive legacy slices + full dynamicSlices)
  const allocTotal = currentTotals.productiveSec;
  const legacyAllocDenominator =
    currentTotals.studySec +
    currentTotals.problemSolvingSec +
    currentTotals.projectSec +
    currentTotals.revisionSec;
  const legacyDenom = legacyAllocDenominator > 0 ? legacyAllocDenominator : allocTotal;
  const allocationSlices: TimeAllocationSlice[] = [
    {
      key: 'study',
      categoryId: 'act-cat-study',
      label: catMap.get('act-cat-study')?.name || 'Study',
      color: catMap.get('act-cat-study')?.color || '#3b82f6',
      seconds: currentTotals.studySec,
      minutes: Math.round(currentTotals.studySec / 60),
      pct: legacyDenom > 0 ? Math.round((currentTotals.studySec / legacyDenom) * 1000) / 10 : 0,
    },
    {
      key: 'problem_solving',
      categoryId: 'act-cat-problem-solving',
      label: catMap.get('act-cat-problem-solving')?.name || 'Problem Solving',
      color: catMap.get('act-cat-problem-solving')?.color || '#8b5cf6',
      seconds: currentTotals.problemSolvingSec,
      minutes: Math.round(currentTotals.problemSolvingSec / 60),
      pct: legacyDenom > 0 ? Math.round((currentTotals.problemSolvingSec / legacyDenom) * 1000) / 10 : 0,
    },
    {
      key: 'project',
      categoryId: 'act-cat-project',
      label: catMap.get('act-cat-project')?.name || 'Project Work',
      color: catMap.get('act-cat-project')?.color || '#10b981',
      seconds: currentTotals.projectSec,
      minutes: Math.round(currentTotals.projectSec / 60),
      pct: legacyDenom > 0 ? Math.round((currentTotals.projectSec / legacyDenom) * 1000) / 10 : 0,
    },
    {
      key: 'revision',
      categoryId: 'act-cat-revision',
      label: catMap.get('act-cat-revision')?.name || 'Revision',
      color: catMap.get('act-cat-revision')?.color || '#f59e0b',
      seconds: currentTotals.revisionSec,
      minutes: Math.round(currentTotals.revisionSec / 60),
      pct: legacyDenom > 0 ? Math.round((currentTotals.revisionSec / legacyDenom) * 1000) / 10 : 0,
    },
  ];
  const dynamicSlices: TimeAllocationSlice[] = dynamicCategoryList.map((c) => ({
    key: c.internalKey || c.categoryId,
    categoryId: c.categoryId,
    label: c.name,
    color: c.color,
    icon: c.icon,
    seconds: c.seconds,
    minutes: c.minutes,
    sessionCount: c.sessionCount,
    avgDurationSec: c.avgDurationSec,
    pct: c.pct,
  }));

  // Calendar productivity heatmap (up to 365 days ending at min(window.endDate, today) or year-end)
  const heatmapEndDate = window.dayCount >= 360 ? window.endDate : today;
  const heatmapSpanDays = Math.min(364, Math.max(window.dayCount - 1, 181));
  const rawHeatStart = addDaysLocal(heatmapEndDate, -heatmapSpanDays);
  // Align heatmap start to user's firstDayOfWeek so 7 rows align cleanly
  const heatmapStartDate = startOfCalendarWeek(rawHeatStart, firstDayOfWeek);
  const heatDayTotals = new Map<string, { study: number; practice: number; project: number; revision: number; other: number }>();

  for (const s of scopedSessions) {
    const meta = resolveSessionCatMeta(s, catMap);
    if (!meta.productive) continue;
    for (const sl of getSessionDayHourSlices(s)) {
      if (sl.date < heatmapStartDate || sl.date > heatmapEndDate) continue;
      const cur = heatDayTotals.get(sl.date) || { study: 0, practice: 0, project: 0, revision: 0, other: 0 };
      if (meta.legacyBucket === 'study') cur.study += sl.seconds;
      else if (meta.legacyBucket === 'problem_solving') cur.practice += sl.seconds;
      else if (meta.legacyBucket === 'project') cur.project += sl.seconds;
      else if (meta.legacyBucket === 'revision') cur.revision += sl.seconds;
      else cur.other += sl.seconds;
      heatDayTotals.set(sl.date, cur);
    }
  }
  if (liveSlicesForTotals && liveSlicesForTotals.meta.productive) {
    const lm = liveSlicesForTotals.meta;
    for (const sl of liveSlicesForTotals.slices) {
      if (sl.date < heatmapStartDate || sl.date > heatmapEndDate) continue;
      const cur = heatDayTotals.get(sl.date) || { study: 0, practice: 0, project: 0, revision: 0, other: 0 };
      if (lm.legacyBucket === 'study') cur.study += sl.seconds;
      else if (lm.legacyBucket === 'problem_solving') cur.practice += sl.seconds;
      else if (lm.legacyBucket === 'project') cur.project += sl.seconds;
      else if (lm.legacyBucket === 'revision') cur.revision += sl.seconds;
      else cur.other += sl.seconds;
      heatDayTotals.set(sl.date, cur);
    }
  }

  const heatDates = enumerateDates(heatmapStartDate, heatmapEndDate);
  const heatmapCells: HeatmapCell[] = [];
  let activeDays = 0;
  let totalRangeDays = 0;
  let longestStreak = 0;
  let runningStreak = 0;
  const thresholdSec = streakThresholdMin * 60;

  heatDates.forEach((d, idx) => {
    const t = heatDayTotals.get(d) || { study: 0, practice: 0, project: 0, revision: 0, other: 0 };
    const prod = t.study + t.practice + t.project + t.revision + t.other;
    const isFuture = d > today;
    const isOutsideRange = d < window.startDate || d > window.endDate;
    heatmapCells.push({
      date: d,
      weekday: weekdayOf(d),
      weekIndex: Math.floor(idx / 7),
      productiveSec: prod,
      studySec: t.study,
      problemSolvingSec: t.practice,
      projectSec: t.project,
      revisionSec: t.revision,
      bucket: isFuture ? 0 : heatmapBucketForSeconds(prod),
      isFuture,
      isOutsideRange,
    });
    if (!isFuture) {
      if (prod >= thresholdSec) {
        runningStreak += 1;
        if (runningStreak > longestStreak) longestStreak = runningStreak;
      } else {
        runningStreak = 0;
      }
      if (!isOutsideRange) {
        totalRangeDays += 1;
        if (prod >= thresholdSec) activeDays += 1;
      }
    }
  });

  // Period comparison rows
  const periodComparison: PeriodComparisonRow[] = previousTotals
    ? [
        buildCompRow('productiveHours', 'Productive Hours', 'h', round2(currentForComparison.productiveSec / 3600), round2(previousTotals.productiveSec / 3600)),
        buildCompRow('studyHours', 'Study Hours', 'h', round2(currentForComparison.studySec / 3600), round2(previousTotals.studySec / 3600)),
        buildCompRow('practiceHours', 'Practice Hours', 'h', round2(currentForComparison.problemSolvingSec / 3600), round2(previousTotals.problemSolvingSec / 3600)),
        buildCompRow('questionsAttempted', 'Questions Attempted', 'Q', currentForComparison.questionsAttempted, previousTotals.questionsAttempted),
        buildCompRow('revisionHours', 'Revision Hours', 'h', round2(currentForComparison.revisionSec / 3600), round2(previousTotals.revisionSec / 3600)),
        buildCompRow('completedActivities', 'Completed Activities', 'acts', currentForComparison.executionCompleted, previousTotals.executionCompleted),
      ]
    : [];

  // Target attainment rows (explicit user targets only — never auto-generated)
  const targetRows: TargetAttainmentRow[] = input.targets
    .filter((t) => t.enabled)
    .map((target) => computeTargetAttainment(target, allSessions, input.revisions, today, firstDayOfWeek, catMap, liveSlicesForTotals));

  // =========================================================================
  // TAB 2: ACADEMICS DRILL-DOWN (§6)
  // =========================================================================
  const academicSubjects = input.subjects.filter((sub) => {
    if (sub.deletedAt) return false;
    if (rawFilters.academicScope === 'others' || rawFilters.academicScope === 'sec-others') return false;
    if (!matchesAcademicScope(sub.scope, sub.sectionId, rawFilters.academicScope)) return false;
    if (rawFilters.subjectId && sub.id !== rawFilters.subjectId) return false;
    return true;
  });

  const subjectAnalytics: AcademicSubjectAnalytics[] = [];
  let totalAssessedUnits = 0;
  let totalUnits = 0;
  let assessedProgressSum = 0;

  for (const sub of academicSubjects) {
    let studySec = 0;
    let practiceSec = 0;
    let revisionSec = 0;
    let qCount = 0;
    for (const s of sessionsInWindow) {
      if (s.subjectId !== sub.id) continue;
      const sec = (sessionWindowSlices.get(s.id) || []).reduce((acc, sl) => acc + sl.seconds, 0);
      if (s.kind === 'study') studySec += sec;
      else if (s.kind === 'problem_solving') {
        practiceSec += sec;
        if (s.questionsAttempted !== null) qCount += Math.max(0, s.questionsAttempted);
      } else if (s.kind === 'revision') revisionSec += sec;
    }

    const mappedUnits = sub.units.map((u) => {
      // Explicit assessed semantics: unit is assessed if marked assessed, completed, or progress > 0
      const assessed = Boolean(u.assessed || u.completed || u.progress > 0);
      return {
        id: u.id,
        title: u.title,
        progress: assessed ? u.progress : null,
        assessed,
        completed: u.completed,
      };
    });

    const assessedList = mappedUnits.filter((u) => u.assessed && u.progress !== null);
    const subMean =
      assessedList.length > 0
        ? Math.round((assessedList.reduce((acc, u) => acc + (u.progress as number), 0) / assessedList.length) * 10) / 10
        : null;

    totalUnits += mappedUnits.length;
    totalAssessedUnits += assessedList.length;
    assessedProgressSum += assessedList.reduce((acc, u) => acc + (u.progress as number), 0);

    subjectAnalytics.push({
      id: sub.id,
      name: sub.name,
      code: sub.code,
      scope: sub.scope,
      semesterNumber: sub.semesterNumber,
      studySec,
      practiceSec,
      revisionSec,
      totalSec: studySec + practiceSec + revisionSec,
      questionsAttempted: qCount,
      progressPct: subMean,
      assessedUnits: assessedList.length,
      totalUnits: mappedUnits.length,
      unassessedUnits: mappedUnits.length - assessedList.length,
      units: mappedUnits,
    });
  }

  const academicTimeTrend = timeSeries.map((b) => ({
    key: b.key,
    label: b.label,
    studyMin: Math.round(b.studySec / 60),
    practiceMin: Math.round(b.problemSolvingSec / 60),
    revisionMin: Math.round(b.revisionSec / 60),
  }));

  const academicSnapshots = input.snapshots
    .filter((sn) => sn.entityType === 'academic_unit')
    .filter((sn) => !rawFilters.subjectId || sn.parentId === rawFilters.subjectId)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

  // =========================================================================
  // TAB 3: PROBLEM SOLVING DRILL-DOWN (§7 — ZERO ACCURACY/SCORE METRICS)
  // =========================================================================
  const practiceSessions = sessionsInWindow.filter((s) => s.kind === 'problem_solving');
  let psTotalAttempts = 0;
  let psTotalSec = 0;
  const topicAgg = new Map<string, { topicName: string; subjectName: string; attempts: number; sec: number; sessions: number }>();

  for (const s of practiceSessions) {
    const sec = (sessionWindowSlices.get(s.id) || []).reduce((acc, sl) => acc + sl.seconds, 0);
    const att = s.questionsAttempted !== null ? Math.max(0, s.questionsAttempted) : 0;
    psTotalSec += sec;
    psTotalAttempts += att;

    const tKey = s.topicId || `${s.subjectName || 'General'}::${s.topicName || 'General Practice'}`;
    const existing = topicAgg.get(tKey) || {
      topicName: s.topicName || s.subjectName || 'General Practice',
      subjectName: s.subjectName || 'General',
      attempts: 0,
      sec: 0,
      sessions: 0,
    };
    existing.attempts += att;
    existing.sec += sec;
    existing.sessions += 1;
    topicAgg.set(tKey, existing);
  }

  const attemptsPerActiveHour =
    psTotalSec > 0 ? Math.round((psTotalAttempts / (psTotalSec / 3600)) * 10) / 10 : null;

  // =========================================================================
  // TAB 4: PROJECTS DRILL-DOWN (§8 — EXACT 5 STATUSES + PAISE EXPENSES)
  // =========================================================================
  const activeProjects = input.projects
    .filter((p) => !p.deletedAt)
    .filter((p) => !rawFilters.projectId || p.id === rawFilters.projectId)
    .filter((p) => !rawFilters.status || rawFilters.status === 'all' || p.status === rawFilters.status);

  const statusMap = new Map<ProjectStatus, number>();
  for (const st of PROJECT_STATUSES_ORDER) statusMap.set(st, 0);
  for (const p of activeProjects) {
    if (statusMap.has(p.status)) {
      statusMap.set(p.status, (statusMap.get(p.status) || 0) + 1);
    }
  }

  const projectTimeMap = new Map<string, number>();
  for (const s of sessionsInWindow) {
    if (s.projectId) {
      const sec = (sessionWindowSlices.get(s.id) || []).reduce((acc, sl) => acc + sl.seconds, 0);
      projectTimeMap.set(s.projectId, (projectTimeMap.get(s.projectId) || 0) + sec);
    }
  }

  const milestoneTimeline: AnalyticsDashboardPayload['projects']['milestoneTimeline'] = [];
  const milestonesByProject = activeProjects.map((p) => {
    const total = p.milestones.length;
    const completed = p.milestones.filter((m) => m.completed).length;
    for (const m of p.milestones) {
      milestoneTimeline.push({
        projectId: p.id,
        projectTitle: p.title,
        milestoneId: m.id,
        milestoneTitle: m.title,
        dueDate: m.dueDate,
        completed: m.completed,
        overdue: Boolean(!m.completed && m.dueDate && m.dueDate < today),
      });
    }
    return {
      projectId: p.id,
      title: p.title,
      status: p.status,
      completed,
      total,
      pct: safePct(completed, total),
    };
  });
  milestoneTimeline.sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'));

  const projectExpenseMap = new Map<string, { title: string; totalPaise: number; txCount: number }>();
  const projectExpenseDateMap = new Map<string, number>();
  const projectTitleById = new Map(activeProjects.map((p) => [p.id, p.title]));
  let totalProjectExpensePaise = 0;

  for (const tx of input.transactions) {
    if (tx.deletedAt || tx.txType !== 'expense' || !tx.projectId) continue;
    if (rawFilters.projectId && tx.projectId !== rawFilters.projectId) continue;
    if (tx.date < window.startDate || tx.date > window.endDate) continue;
    const title = projectTitleById.get(tx.projectId);
    if (!title) continue;
    totalProjectExpensePaise += tx.amountPaise;
    const cur = projectExpenseMap.get(tx.projectId) || { title, totalPaise: 0, txCount: 0 };
    cur.totalPaise += tx.amountPaise;
    cur.txCount += 1;
    projectExpenseMap.set(tx.projectId, cur);
    projectExpenseDateMap.set(tx.date, (projectExpenseDateMap.get(tx.date) || 0) + tx.amountPaise);
  }

  // =========================================================================
  // TAB 5: SKILLS & BOOKS (§10)
  // =========================================================================
  const activeLearning = input.learningItems
    .filter((l) => !l.deletedAt)
    .filter((l) => !rawFilters.skillId || l.id === rawFilters.skillId);

  const learningTimeMap = new Map<string, number>();
  const skillBucketMap = new Map<string, number>();
  for (const bm of bucketMetas) skillBucketMap.set(bm.key, 0);

  for (const s of sessionsInWindow) {
    if (!s.learningItemId) continue;
    const slices = sessionWindowSlices.get(s.id) || [];
    for (const sl of slices) {
      learningTimeMap.set(s.learningItemId, (learningTimeMap.get(s.learningItemId) || 0) + sl.seconds);
      const bKey = bucketKeyForDateHour(sl.date, sl.hour, resolvedGranularity, firstDayOfWeek);
      if (skillBucketMap.has(bKey)) {
        skillBucketMap.set(bKey, (skillBucketMap.get(bKey) || 0) + sl.seconds);
      }
    }
  }

  const skillsAnalytics = activeLearning
    .filter((l) => l.type !== 'book')
    .map((l) => {
      const done = l.roadmap.filter((r) => r.completed).length;
      const total = l.roadmap.length;
      const sec = learningTimeMap.get(l.id) || 0;
      return {
        id: l.id,
        title: l.title,
        category: l.category,
        status: l.status,
        roadmapDone: done,
        roadmapTotal: total,
        roadmapPct: safePct(done, total),
        loggedSec: sec,
        loggedMin: Math.round(sec / 60),
      };
    });

  const booksAnalytics = activeLearning
    .filter((l) => l.type === 'book')
    .map((b) => {
      const validTotal = b.totalPages !== null && b.totalPages > 0 ? b.totalPages : null;
      const readingPct = validTotal ? Math.min(100, safePct(b.currentPage, validTotal) ?? 0) : null;
      return {
        id: b.id,
        title: b.title,
        author: b.authorOrProvider,
        status: b.status,
        currentPage: b.currentPage,
        totalPages: validTotal,
        readingPct,
        loggedSec: learningTimeMap.get(b.id) || 0,
      };
    });

  const pageSnapshots = input.snapshots
    .filter((sn) => sn.entityType === 'learning_item' && sn.metricName === 'current_page')
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

  // =========================================================================
  // TAB 6: HABITS & TASKS (§9)
  // =========================================================================
  const activeHabits = input.habits.filter((h) => !h.archived);
  const habitEndCap = window.endDate > today ? today : window.endDate;
  const habitEvalDates = window.startDate <= habitEndCap ? enumerateDates(window.startDate, habitEndCap) : [];

  let totalHabitEligible = 0;
  let totalHabitCompleted = 0;
  const dailyHabitStats = new Map<string, { completed: number; eligible: number }>();
  for (const d of habitEvalDates) dailyHabitStats.set(d, { completed: 0, eligible: 0 });

  const perHabit = activeHabits.map((h) => {
    const compSet = new Set(h.completions);
    let eligible = 0;
    let completed = 0;
    for (const d of habitEvalDates) {
      if (!isHabitEligibleOnDate(h, d, today)) continue;
      eligible += 1;
      const dayStat = dailyHabitStats.get(d)!;
      dayStat.eligible += 1;
      if (compSet.has(d)) {
        completed += 1;
        dayStat.completed += 1;
      }
    }
    totalHabitEligible += eligible;
    totalHabitCompleted += completed;
    const streaks = computeHabitStreaks(h, today);
    const recLabel =
      h.paused
        ? 'Paused'
        : Array.isArray(h.recurrenceDays) && h.recurrenceDays.length > 0 && h.recurrenceDays.length < 7
        ? h.recurrenceDays.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(', ')
        : 'Daily';
    return {
      id: h.id,
      name: h.name,
      paused: Boolean(h.paused),
      recurrenceLabel: recLabel,
      completed,
      eligible,
      ratePct: safePct(completed, eligible),
      currentStreak: streaks.currentStreak,
      longestStreak: streaks.longestStreak,
    };
  });

  const matrixEnd = window.endDate > today ? today : window.endDate;
  const weeklyMatrixDates = enumerateDates(addDaysLocal(matrixEnd, -6), matrixEnd);
  const weeklyMatrix = activeHabits.map((h) => {
    const compSet = new Set(h.completions);
    return {
      habitId: h.id,
      name: h.name,
      cells: weeklyMatrixDates.map((d) => {
        if (d > today) return { date: d, status: 'future' as const };
        if (!isHabitEligibleOnDate(h, d, today)) return { date: d, status: 'ineligible' as const };
        return { date: d, status: compSet.has(d) ? ('done' as const) : ('missed' as const) };
      }),
    };
  });

  // Monthly habit heatmap (current month of matrixEnd)
  const mRef = parseLocalDate(matrixEnd);
  const mStart = monthStart(mRef.getFullYear(), mRef.getMonth());
  const mEnd = monthEnd(mRef.getFullYear(), mRef.getMonth());
  const monthlyHeatmap = enumerateDates(mStart, mEnd).map((d) => {
    if (d > today) return { date: d, completed: 0, eligible: 0, ratePct: null, isFuture: true };
    let el = 0;
    let done = 0;
    for (const h of activeHabits) {
      if (!isHabitEligibleOnDate(h, d, today)) continue;
      el += 1;
      if (h.completions.includes(d)) done += 1;
    }
    return { date: d, completed: done, eligible: el, ratePct: safePct(done, el), isFuture: false };
  });

  const consistencyTrend = habitEvalDates.map((d) => {
    const st = dailyHabitStats.get(d) || { completed: 0, eligible: 0 };
    return {
      date: d,
      label: formatShortDate(d),
      ratePct: safePct(st.completed, st.eligible),
      completed: st.completed,
      eligible: st.eligible,
    };
  });

  // Tasks analytics (cohort = due in range, unscheduled separate, overdue separate, completedAt trend)
  const activeTasks = input.tasks.filter((t) => !t.deletedAt);
  const dueInRangeTasks = activeTasks.filter(
    (t) => t.dueDate && isValidDateStr(t.dueDate) && t.dueDate >= window.startDate && t.dueDate <= window.endDate
  );
  const dueCompleted = dueInRangeTasks.filter((t) => t.completed).length;
  const dueIncomplete = dueInRangeTasks.length - dueCompleted;
  const unscheduledActive = activeTasks.filter((t) => !t.dueDate && !t.completed).length;
  const unscheduledCompleted = activeTasks.filter((t) => !t.dueDate && t.completed).length;
  const overdueCount = activeTasks.filter((t) => !t.completed && t.dueDate && t.dueDate < today).length;

  const taskCompletedBucketMap = new Map<string, number>();
  for (const bm of bucketMetas) taskCompletedBucketMap.set(bm.key, 0);
  for (const t of activeTasks) {
    if (!t.completed || !t.completedAt) continue;
    const compDate = isValidDateStr(t.completedAt.slice(0, 10))
      ? t.completedAt.slice(0, 10)
      : formatLocalDate(new Date(t.completedAt));
    if (compDate < window.startDate || compDate > window.endDate) continue;
    const compHour = new Date(t.completedAt).getHours() || 12;
    const bKey = bucketKeyForDateHour(compDate, compHour, resolvedGranularity, firstDayOfWeek);
    if (taskCompletedBucketMap.has(bKey)) {
      taskCompletedBucketMap.set(bKey, (taskCompletedBucketMap.get(bKey) || 0) + 1);
    }
  }

  // =========================================================================
  // TAB 7: FUTURE PLANS (§10)
  // =========================================================================
  const activePlans = input.futurePlans.filter((fp) => !fp.deletedAt);
  const fpTimeline: AnalyticsDashboardPayload['futurePlans']['upcomingTimeline'] = [];
  const horizons = FUTURE_HORIZONS.map((h) => {
    const matching = activePlans.filter((fp) => fp.horizonKey === h.key);
    return {
      horizonKey: h.key,
      label: h.label,
      plans: matching.map((fp) => {
        const objTotal = fp.objectives.length;
        const objDone = fp.objectives.filter((o) => o.completed).length;
        let msTotal = 0;
        let msDone = 0;
        for (const o of fp.objectives) {
          msTotal += o.milestones.length;
          msDone += o.milestones.filter((m) => m.completed).length;
          if (o.targetDate) {
            fpTimeline.push({
              planId: fp.id,
              planTitle: fp.title,
              horizonKey: h.label,
              objectiveId: o.id,
              title: o.title,
              targetDate: o.targetDate,
              completed: o.completed,
              overdue: !o.completed && o.targetDate < today,
            });
          }
        }
        return {
          id: fp.id,
          title: fp.title,
          startDate: fp.startDate,
          endDate: fp.endDate,
          assessed: objTotal > 0 || msTotal > 0,
          objectivesCompleted: objDone,
          objectivesTotal: objTotal,
          objectivesPct: safePct(objDone, objTotal),
          milestonesCompleted: msDone,
          milestonesTotal: msTotal,
          milestonesPct: safePct(msDone, msTotal),
        };
      }),
    };
  });
  fpTimeline.sort((a, b) => a.targetDate.localeCompare(b.targetDate));

  // =========================================================================
  // TAB 8: REVISION & REVIEW (§11)
  // =========================================================================
  const activeRevisions = input.revisions.filter((r) => !r.deletedAt);
  let revCompletedCount = 0;
  let revDueTodayCount = 0;
  let revOverdueCount = 0;
  let revUpcomingCount = 0;
  let dueCohortTotal = 0;
  let dueCohortCompleted = 0;
  let dueCohortOnTime = 0;
  let dueCohortLate = 0;

  const revDueBucket = new Map<string, { due: number; completed: number }>();
  for (const bm of bucketMetas) revDueBucket.set(bm.key, { due: 0, completed: 0 });
  const futureWorkloadMap = new Map<string, number>();
  const revBySubjectMap = new Map<string, { completed: number; pending: number; overdue: number }>();
  const revOccurrences: AnalyticsDashboardPayload['revisionReview']['occurrences'] = [];

  for (const plan of activeRevisions) {
    if (!matchesAcademicScope(plan.scope, plan.sectionId, rawFilters.academicScope)) {
      continue;
    }
    if (rawFilters.subjectId && plan.subjectId !== rawFilters.subjectId) continue;

    const subName = plan.subjectName || 'General';
    if (!revBySubjectMap.has(subName)) revBySubjectMap.set(subName, { completed: 0, pending: 0, overdue: 0 });
    const subStat = revBySubjectMap.get(subName)!;

    for (const occ of plan.occurrences) {
      const schedDate = occ.scheduledDate || occ.nominalDate;
      const compDate = occ.completedAt ? occ.completedAt.slice(0, 10) : null;
      const isCompleted = Boolean(occ.completed);
      let status: 'completed' | 'due_today' | 'overdue' | 'upcoming';
      if (isCompleted) {
        status = 'completed';
        revCompletedCount += 1;
        subStat.completed += 1;
      } else if (schedDate === today) {
        status = 'due_today';
        revDueTodayCount += 1;
        subStat.pending += 1;
      } else if (schedDate < today) {
        status = 'overdue';
        revOverdueCount += 1;
        subStat.overdue += 1;
      } else {
        status = 'upcoming';
        revUpcomingCount += 1;
        subStat.pending += 1;
      }

      const onTime = isCompleted && compDate ? compDate <= schedDate : null;

      // Due-cohort inside selected range (exclude future not-yet-due unless completed early)
      if (schedDate >= window.startDate && schedDate <= window.endDate) {
        if (schedDate <= today || isCompleted) {
          dueCohortTotal += 1;
          if (isCompleted) {
            dueCohortCompleted += 1;
            if (onTime) dueCohortOnTime += 1;
            else dueCohortLate += 1;
          }
        }
        const bKey = bucketKeyForDateHour(schedDate, 12, resolvedGranularity, firstDayOfWeek);
        if (revDueBucket.has(bKey)) revDueBucket.get(bKey)!.due += 1;
      }
      if (isCompleted && compDate && compDate >= window.startDate && compDate <= window.endDate) {
        const bKey = bucketKeyForDateHour(compDate, 12, resolvedGranularity, firstDayOfWeek);
        if (revDueBucket.has(bKey)) revDueBucket.get(bKey)!.completed += 1;
      }
      if (!isCompleted && schedDate >= today && schedDate <= addDaysLocal(today, 30)) {
        futureWorkloadMap.set(schedDate, (futureWorkloadMap.get(schedDate) || 0) + 1);
      }

      revOccurrences.push({
        planId: plan.id,
        occurrenceId: `${plan.id}-${occ.index}`,
        subjectName: subName,
        topicName: plan.topicName,
        scheduledDate: schedDate,
        status,
        completedAt: occ.completedAt,
        onTime,
      });
    }
  }
  revOccurrences.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

  return {
    error: null,
    today,
    currency: input.currency || 'INR',
    window,
    comparisonWindow,
    resolvedGranularity,
    filters: {
      range: rawFilters.range,
      from: window.startDate,
      to: window.endDate,
      periodOffset: Math.trunc(Number(rawFilters.periodOffset || 0)),
      granularity: rawFilters.granularity || 'auto',
      compareMode: rawFilters.compareMode || 'elapsed',
      academicScope: rawFilters.academicScope || 'all',
      subjectId: rawFilters.subjectId || null,
      projectId: rawFilters.projectId || null,
      skillId: rawFilters.skillId || null,
      category: rawFilters.category || null,
      status: rawFilters.status || null,
      includeLive,
      streakThresholdMin,
      firstDayOfWeek,
    },
    liveSession: liveSessionSummary,
    overlapWarnings,
    overview: {
      productiveSec: currentTotals.productiveSec,
      studySec: currentTotals.studySec,
      problemSolvingSec: currentTotals.problemSolvingSec,
      projectSec: currentTotals.projectSec,
      revisionSec: currentTotals.revisionSec,
      questionsAttempted: currentTotals.questionsAttempted,
      executionCompleted: currentTotals.executionCompleted,
      executionEligible: currentTotals.executionEligible,
      executionRatePct: currentTotals.executionRatePct,
      executionRuleLabel:
        'Completed eligible due activities / eligible due non-postponed activities in period (future not-yet-due excluded; completed early counts once).',
      deltas: {
        productiveSec: buildDelta(currentForComparison.productiveSec, previousTotals ? previousTotals.productiveSec : null),
        studySec: buildDelta(currentForComparison.studySec, previousTotals ? previousTotals.studySec : null),
        problemSolvingSec: buildDelta(currentForComparison.problemSolvingSec, previousTotals ? previousTotals.problemSolvingSec : null),
        projectSec: buildDelta(currentForComparison.projectSec, previousTotals ? previousTotals.projectSec : null),
        revisionSec: buildDelta(currentForComparison.revisionSec, previousTotals ? previousTotals.revisionSec : null),
        questionsAttempted: buildDelta(currentForComparison.questionsAttempted, previousTotals ? previousTotals.questionsAttempted : null),
        executionRatePct: buildDelta(
          currentForComparison.executionRatePct ?? 0,
          previousTotals && previousTotals.executionRatePct !== null ? previousTotals.executionRatePct : null
        ),
      },
      sparklines: {
        productiveMin: timeSeries.map((b) => ({ label: b.label, value: Math.round(b.productiveSec / 60) })),
        studyMin: timeSeries.map((b) => ({ label: b.label, value: Math.round(b.studySec / 60) })),
        problemSolvingMin: timeSeries.map((b) => ({ label: b.label, value: Math.round(b.problemSolvingSec / 60) })),
        projectMin: timeSeries.map((b) => ({ label: b.label, value: Math.round(b.projectSec / 60) })),
        revisionMin: timeSeries.map((b) => ({ label: b.label, value: Math.round(b.revisionSec / 60) })),
        executionPct: timeSeries.map((b) => ({
          label: b.label,
          value: safePct(b.executionCompleted, b.executionEligible),
        })),
      },
    },
    timeSeries,
    allocation: {
      totalSec: allocTotal,
      slices: allocationSlices,
      dynamicSlices,
    },
    dynamicCategories: {
      totalSec: dynamicTotalSec,
      totalSessions: allDynamicSessionIds.size,
      avgDurationSec: allDynamicSessionIds.size > 0 ? Math.round(dynamicTotalSec / allDynamicSessionIds.size) : 0,
      categories: dynamicCategoryList,
    },
    plannedVsActual: {
      totalPlannedMin,
      totalLinkedActualSec,
      totalUnscheduledActualSec,
      totalAllActualSec,
      linkedRatioPct: totalPlannedMin > 0 ? safePct(totalLinkedActualSec / 60, totalPlannedMin) : null,
      allActualRatioPct: totalPlannedMin > 0 ? safePct(totalAllActualSec / 60, totalPlannedMin) : null,
      modeLabel: 'Linked active minutes vs scheduled planned minutes (unscheduled active work shown separately).',
    },
    targets: targetRows,
    heatmap: {
      startDate: heatmapStartDate,
      endDate: heatmapEndDate,
      cells: heatmapCells,
      activeDays,
      totalRangeDays,
      currentStreak: runningStreak,
      longestStreak,
      streakThresholdMin,
      streakRuleLabel: `Consecutive days with at least ${streakThresholdMin}m active productive time.`,
      buckets: HEATMAP_BUCKETS,
    },
    periodComparison,
    academics: {
      subjects: subjectAnalytics,
      overallProgressPct:
        totalAssessedUnits > 0 ? Math.round((assessedProgressSum / totalAssessedUnits) * 10) / 10 : null,
      assessedUnitCount: totalAssessedUnits,
      totalUnitCount: totalUnits,
      unassessedUnitCount: totalUnits - totalAssessedUnits,
      weightingLabel: 'Unweighted arithmetic mean of assessed units only (unassessed units excluded).',
      timeTrend: academicTimeTrend,
      snapshots: academicSnapshots,
    },
    problemSolving: {
      totalAttempts: psTotalAttempts,
      sessionCount: practiceSessions.length,
      totalDurationSec: psTotalSec,
      attemptsPerActiveHour,
      byBucket: timeSeries.map((b) => ({
        key: b.key,
        label: b.label,
        attempts: b.questionsAttempted,
        cumulativeAttempts: b.cumulativeQuestions,
        durationMin: Math.round(b.problemSolvingSec / 60),
      })),
      byTopic: Array.from(topicAgg.entries())
        .map(([topicKey, v]) => ({
          topicKey,
          topicName: v.topicName,
          subjectName: v.subjectName,
          attempts: v.attempts,
          durationMin: Math.round(v.sec / 60),
          sessions: v.sessions,
        }))
        .sort((a, b) => b.attempts - a.attempts || b.durationMin - a.durationMin),
      sessions: practiceSessions,
    },
    projects: {
      statusCounts: PROJECT_STATUSES_ORDER.map((status) => ({
        status,
        count: statusMap.get(status) || 0,
      })),
      workTimeByProject: activeProjects
        .map((p) => {
          const sec = projectTimeMap.get(p.id) || 0;
          return { projectId: p.id, title: p.title, status: p.status, seconds: sec, minutes: Math.round(sec / 60) };
        })
        .sort((a, b) => b.seconds - a.seconds),
      milestonesByProject,
      milestoneTimeline,
      expensesByProject: Array.from(projectExpenseMap.entries())
        .map(([projectId, v]) => ({ projectId, ...v }))
        .sort((a, b) => b.totalPaise - a.totalPaise),
      expensesByDate: Array.from(projectExpenseDateMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, totalPaise]) => ({ date, totalPaise })),
      totalExpensePaise: totalProjectExpensePaise,
    },
    skillsBooks: {
      skills: skillsAnalytics,
      skillTimeTrend: bucketMetas.map((bm) => ({
        key: bm.key,
        label: bm.label,
        minutes: Math.round((skillBucketMap.get(bm.key) || 0) / 60),
      })),
      books: booksAnalytics,
      pageSnapshots,
    },
    habitsTasks: {
      habits: {
        overallRatePct: safePct(totalHabitCompleted, totalHabitEligible),
        completedEligibleCells: totalHabitCompleted,
        totalEligibleCells: totalHabitEligible,
        streakRuleLabel: 'Consecutive completed eligible occurrences through latest eligible date (excludes pre-creation, paused, ineligible weekdays, and future dates).',
        perHabit,
        weeklyMatrixDates,
        weeklyMatrix,
        monthlyHeatmap,
        consistencyTrend,
      },
      tasks: {
        cohortLabel: `Tasks due in ${window.label}`,
        dueCompleted,
        dueIncomplete,
        dueTotal: dueInRangeTasks.length,
        cohortCompletionPct: safePct(dueCompleted, dueInRangeTasks.length),
        unscheduledActive,
        unscheduledCompleted,
        overdueCount,
        completedByDate: bucketMetas.map((bm) => ({
          key: bm.key,
          label: bm.label,
          completed: taskCompletedBucketMap.get(bm.key) || 0,
        })),
        records: activeTasks,
      },
    },
    futurePlans: {
      horizons,
      upcomingTimeline: fpTimeline,
    },
    revisionReview: {
      completedCount: revCompletedCount,
      dueTodayCount: revDueTodayCount,
      overdueCount: revOverdueCount,
      upcomingCount: revUpcomingCount,
      dueCohortTotal,
      dueCohortCompleted,
      dueCohortOnTime,
      dueCohortLate,
      completionRatePct: safePct(dueCohortCompleted, dueCohortTotal),
      dueVsCompletedTrend: bucketMetas.map((bm) => {
        const st = revDueBucket.get(bm.key) || { due: 0, completed: 0 };
        return { key: bm.key, label: bm.label, due: st.due, completed: st.completed };
      }),
      futureWorkload: Array.from(futureWorkloadMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
      bySubject: Array.from(revBySubjectMap.entries())
        .map(([subjectName, v]) => ({
          subjectName,
          completed: v.completed,
          pending: v.pending,
          overdue: v.overdue,
          total: v.completed + v.pending + v.overdue,
        }))
        .sort((a, b) => b.total - a.total),
      revisionTimeTrend: timeSeries.map((b) => ({
        key: b.key,
        label: b.label,
        minutes: Math.round(b.revisionSec / 60),
      })),
      occurrences: revOccurrences,
      reviews: input.reviews,
    },
    filteredSessions: sessionsInWindow,
    filteredActivities: filteredActivitiesInWindow,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function buildCompRow(
  key: PeriodComparisonRow['key'],
  label: string,
  unit: string,
  current: number,
  previous: number
): PeriodComparisonRow {
  const d = buildDelta(current, previous);
  return {
    key,
    label,
    unit,
    current,
    previous,
    delta: d.delta ?? 0,
    pctChange: d.pctChange,
    deltaLabel: d.label,
  };
}

function computeTargetAttainment(
  target: AnalyticsEngineInput['targets'][number],
  allSessions: StudySessionRecord[],
  revisions: AnalyticsEngineInput['revisions'],
  today: string,
  firstDayOfWeek: 'monday' | 'sunday',
  catMap: Map<string, ActivityCategoryRecord>,
  liveSlices: { id: string; kind: string; meta: ResolvedCatMeta; slices: DayHourSlice[] } | null
): TargetAttainmentRow {
  let start = today;
  let end = today;
  let periodLabel = `Today (${today})`;
  if (target.period === 'weekly') {
    start = startOfCalendarWeek(today, firstDayOfWeek);
    end = addDaysLocal(start, 6);
    periodLabel = `Week ${formatRangeLabel(start, end)}`;
  } else if (target.period === 'monthly') {
    const d = parseLocalDate(today);
    start = monthStart(d.getFullYear(), d.getMonth());
    end = monthEnd(d.getFullYear(), d.getMonth());
    periodLabel = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  let actualValue = 0;
  if (target.metric === 'revision_sessions') {
    for (const plan of revisions) {
      if (plan.deletedAt) continue;
      if (target.scopeType === 'subject' && target.scopeId && plan.subjectId !== target.scopeId) continue;
      if (target.scopeType === 'scope' && target.scopeId && plan.scope !== target.scopeId) continue;
      for (const occ of plan.occurrences) {
        if (occ.completed && occ.completedAt) {
          const cd = occ.completedAt.slice(0, 10);
          if (cd >= start && cd <= end) actualValue += 1;
        }
      }
    }
  } else {
    let secTotal = 0;
    let qTotal = 0;
    for (const s of allSessions) {
      const meta = resolveSessionCatMeta(s, catMap);
      if (target.scopeType === 'scope' && target.scopeId && s.scope !== target.scopeId) continue;
      if (target.scopeType === 'subject' && target.scopeId && s.subjectId !== target.scopeId) continue;
      if (target.scopeType === 'project' && target.scopeId && s.projectId !== target.scopeId) continue;
      if (target.scopeType === 'activity_category' && target.scopeId) {
        if (meta.categoryId !== target.scopeId && meta.subcategoryId !== target.scopeId) continue;
      }

      const kindMatch =
        (target.metric === 'activity_minutes' && meta.productive) ||
        (target.metric === 'productive_minutes' && meta.productive) ||
        (target.metric === 'study_minutes' && meta.legacyBucket === 'study') ||
        ((target.metric === 'practice_minutes' || target.metric === 'questions_attempted') &&
          meta.allowQuestionsAttempted);
      if (!kindMatch) continue;

      const slices = getSessionDayHourSlices(s);
      for (const sl of slices) {
        if (sl.date >= start && sl.date <= end) secTotal += sl.seconds;
      }
      if (
        target.metric === 'questions_attempted' &&
        s.questionsAttempted !== null &&
        s.date >= start &&
        s.date <= end
      ) {
        qTotal += Math.max(0, s.questionsAttempted);
      }
    }
    if (
      liveSlices &&
      (target.scopeType === 'all' ||
        (target.scopeType === 'activity_category' &&
          target.scopeId &&
          (liveSlices.meta.categoryId === target.scopeId || liveSlices.meta.subcategoryId === target.scopeId)))
    ) {
      const liveMatch =
        (target.metric === 'activity_minutes' && liveSlices.meta.productive) ||
        (target.metric === 'productive_minutes' && liveSlices.meta.productive) ||
        (target.metric === 'study_minutes' && liveSlices.meta.legacyBucket === 'study') ||
        (target.metric === 'practice_minutes' && liveSlices.meta.allowQuestionsAttempted);
      if (liveMatch) {
        for (const sl of liveSlices.slices) {
          if (sl.date >= start && sl.date <= end) secTotal += sl.seconds;
        }
      }
    }
    actualValue = target.metric === 'questions_attempted' ? qTotal : Math.round((secTotal / 60) * 10) / 10;
  }

  const pct = target.targetValue > 0 ? safePct(actualValue, target.targetValue) : null;
  return {
    target,
    periodLabel,
    actualValue,
    targetValue: target.targetValue,
    unit: target.unit,
    attainmentPct: pct,
    visualFillPct: pct !== null ? Math.min(100, Math.max(0, pct)) : 0,
    editedDuringRange: target.updatedAt > target.createdAt && target.updatedAt.slice(0, 10) >= start,
  };
}

function buildEmptyErrorPayload(
  error: string,
  today: string,
  currency: string,
  window: DateWindow,
  rawFilters: AnalyticsQueryFilters,
  firstDayOfWeek: 'monday' | 'sunday',
  streakThresholdMin: number
): AnalyticsDashboardPayload {
  const zeroDelta = buildDelta(0, null);
  return {
    error,
    today,
    currency: currency || 'INR',
    window,
    comparisonWindow: null,
    resolvedGranularity: 'daily',
    filters: {
      range: rawFilters.range,
      from: rawFilters.from || today,
      to: rawFilters.to || today,
      periodOffset: 0,
      granularity: rawFilters.granularity || 'auto',
      compareMode: rawFilters.compareMode || 'elapsed',
      academicScope: rawFilters.academicScope || 'all',
      subjectId: rawFilters.subjectId || null,
      projectId: rawFilters.projectId || null,
      skillId: rawFilters.skillId || null,
      category: rawFilters.category || null,
      status: rawFilters.status || null,
      includeLive: Boolean(rawFilters.includeLive),
      streakThresholdMin,
      firstDayOfWeek,
    },
    liveSession: null,
    overlapWarnings: [],
    overview: {
      productiveSec: 0,
      studySec: 0,
      problemSolvingSec: 0,
      projectSec: 0,
      revisionSec: 0,
      questionsAttempted: 0,
      executionCompleted: 0,
      executionEligible: 0,
      executionRatePct: null,
      executionRuleLabel: '',
      deltas: {
        productiveSec: zeroDelta,
        studySec: zeroDelta,
        problemSolvingSec: zeroDelta,
        projectSec: zeroDelta,
        revisionSec: zeroDelta,
        questionsAttempted: zeroDelta,
        executionRatePct: zeroDelta,
      },
      sparklines: {
        productiveMin: [],
        studyMin: [],
        problemSolvingMin: [],
        projectMin: [],
        revisionMin: [],
        executionPct: [],
      },
    },
    timeSeries: [],
    allocation: { totalSec: 0, slices: [], dynamicSlices: [] },
    dynamicCategories: { totalSec: 0, totalSessions: 0, avgDurationSec: 0, categories: [] },
    plannedVsActual: {
      totalPlannedMin: 0,
      totalLinkedActualSec: 0,
      totalUnscheduledActualSec: 0,
      totalAllActualSec: 0,
      linkedRatioPct: null,
      allActualRatioPct: null,
      modeLabel: '',
    },
    targets: [],
    heatmap: {
      startDate: today,
      endDate: today,
      cells: [],
      activeDays: 0,
      totalRangeDays: 0,
      currentStreak: 0,
      longestStreak: 0,
      streakThresholdMin,
      streakRuleLabel: '',
      buckets: HEATMAP_BUCKETS,
    },
    periodComparison: [],
    academics: {
      subjects: [],
      overallProgressPct: null,
      assessedUnitCount: 0,
      totalUnitCount: 0,
      unassessedUnitCount: 0,
      weightingLabel: '',
      timeTrend: [],
      snapshots: [],
    },
    problemSolving: {
      totalAttempts: 0,
      sessionCount: 0,
      totalDurationSec: 0,
      attemptsPerActiveHour: null,
      byBucket: [],
      byTopic: [],
      sessions: [],
    },
    projects: {
      statusCounts: PROJECT_STATUSES_ORDER.map((status) => ({ status, count: 0 })),
      workTimeByProject: [],
      milestonesByProject: [],
      milestoneTimeline: [],
      expensesByProject: [],
      expensesByDate: [],
      totalExpensePaise: 0,
    },
    skillsBooks: { skills: [], skillTimeTrend: [], books: [], pageSnapshots: [] },
    habitsTasks: {
      habits: {
        overallRatePct: null,
        completedEligibleCells: 0,
        totalEligibleCells: 0,
        streakRuleLabel: '',
        perHabit: [],
        weeklyMatrixDates: [],
        weeklyMatrix: [],
        monthlyHeatmap: [],
        consistencyTrend: [],
      },
      tasks: {
        cohortLabel: '',
        dueCompleted: 0,
        dueIncomplete: 0,
        dueTotal: 0,
        cohortCompletionPct: null,
        unscheduledActive: 0,
        unscheduledCompleted: 0,
        overdueCount: 0,
        completedByDate: [],
        records: [],
      },
    },
    futurePlans: { horizons: [], upcomingTimeline: [] },
    revisionReview: {
      completedCount: 0,
      dueTodayCount: 0,
      overdueCount: 0,
      upcomingCount: 0,
      dueCohortTotal: 0,
      dueCohortCompleted: 0,
      dueCohortOnTime: 0,
      dueCohortLate: 0,
      completionRatePct: null,
      dueVsCompletedTrend: [],
      futureWorkload: [],
      bySubject: [],
      revisionTimeTrend: [],
      occurrences: [],
      reviews: [],
    },
    filteredSessions: [],
    filteredActivities: [],
  };
}

// =========================================================================
// RFC 4180 SAFE CSV SERIALIZER (FORMULA-INJECTION HARDENED, ZERO SAFE NOTES)
// =========================================================================

export function csvEscape(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // Prevent CSV formula injection when opened in spreadsheet software
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeAnalyticsCsv(
  table: 'daily' | 'sessions' | 'subjects' | 'projects' | 'habits' | 'tasks' | 'revisions',
  payload: AnalyticsDashboardPayload
): string {
  const rows: string[][] = [];
  if (table === 'daily') {
    rows.push([
      'Bucket',
      'Start Date',
      'End Date',
      'Productive (min)',
      'Study (min)',
      'Problem Solving (min)',
      'Project Work (min)',
      'Revision (min)',
      'Questions Attempted',
      'Planned (min)',
      'Linked Actual (min)',
      'Unscheduled Actual (min)',
      'Execution Completed',
      'Execution Eligible',
    ]);
    for (const b of payload.timeSeries) {
      rows.push([
        b.label,
        b.startDate,
        b.endDate,
        String(Math.round(b.productiveSec / 60)),
        String(Math.round(b.studySec / 60)),
        String(Math.round(b.problemSolvingSec / 60)),
        String(Math.round(b.projectSec / 60)),
        String(Math.round(b.revisionSec / 60)),
        String(b.questionsAttempted),
        String(b.plannedMin),
        String(Math.round(b.linkedActualSec / 60)),
        String(Math.round(b.unscheduledActualSec / 60)),
        String(b.executionCompleted),
        String(b.executionEligible),
      ]);
    }
  } else if (table === 'sessions') {
    rows.push([
      'Session ID',
      'Date',
      'Category',
      'Subcategory',
      'Kind',
      'Scope',
      'Subject',
      'Topic',
      'Duration (min)',
      'Questions Attempted',
      'Manual Entry',
      'Description',
      'Summary',
    ]);
    for (const s of payload.filteredSessions) {
      rows.push([
        s.id,
        s.date,
        s.activityCategoryName || s.kind,
        s.activitySubcategoryName || '',
        s.kind,
        s.scope,
        s.subjectName,
        s.topicName,
        String(Math.round(s.durationSec / 60)),
        s.questionsAttempted !== null ? String(s.questionsAttempted) : '',
        s.isManual ? 'Yes' : 'No',
        s.description || '',
        s.summary,
      ]);
    }
  } else if (table === 'subjects') {
    rows.push([
      'Subject',
      'Scope',
      'Study (min)',
      'Practice (min)',
      'Revision (min)',
      'Total (min)',
      'Questions Attempted',
      'Recorded Progress (%)',
      'Assessed Units',
      'Total Units',
    ]);
    for (const sub of payload.academics.subjects) {
      rows.push([
        sub.name,
        sub.scope,
        String(Math.round(sub.studySec / 60)),
        String(Math.round(sub.practiceSec / 60)),
        String(Math.round(sub.revisionSec / 60)),
        String(Math.round(sub.totalSec / 60)),
        String(sub.questionsAttempted),
        sub.progressPct !== null ? String(sub.progressPct) : 'Not assessed',
        String(sub.assessedUnits),
        String(sub.totalUnits),
      ]);
    }
  } else if (table === 'projects') {
    rows.push(['Project', 'Status', 'Logged Time (min)', 'Milestones Done', 'Milestones Total', 'Milestone %', `Expenses (${payload.currency})`]);
    const expMap = new Map(payload.projects.expensesByProject.map((e) => [e.projectId, e.totalPaise]));
    const timeMap = new Map(payload.projects.workTimeByProject.map((w) => [w.projectId, w.minutes]));
    for (const m of payload.projects.milestonesByProject) {
      const paise = expMap.get(m.projectId) || 0;
      rows.push([
        m.title,
        m.status,
        String(timeMap.get(m.projectId) || 0),
        String(m.completed),
        String(m.total),
        m.pct !== null ? String(m.pct) : 'N/A',
        (paise / 100).toFixed(2),
      ]);
    }
  } else if (table === 'habits') {
    rows.push(['Habit', 'Recurrence', 'Completed', 'Eligible', 'Consistency (%)', 'Current Streak', 'Longest Streak']);
    for (const h of payload.habitsTasks.habits.perHabit) {
      rows.push([
        h.name,
        h.recurrenceLabel,
        String(h.completed),
        String(h.eligible),
        h.ratePct !== null ? String(h.ratePct) : 'N/A',
        String(h.currentStreak),
        String(h.longestStreak),
      ]);
    }
  } else if (table === 'tasks') {
    rows.push(['Title', 'Priority', 'Due Date', 'Completed', 'Completed At']);
    for (const t of payload.habitsTasks.tasks.records) {
      rows.push([t.title, t.priority, t.dueDate || 'Unscheduled', t.completed ? 'Yes' : 'No', t.completedAt || '']);
    }
  } else if (table === 'revisions') {
    rows.push(['Subject', 'Topic', 'Scheduled Date', 'Status', 'Completed At', 'On Time']);
    for (const r of payload.revisionReview.occurrences) {
      rows.push([
        r.subjectName,
        r.topicName,
        r.scheduledDate,
        r.status,
        r.completedAt || '',
        r.onTime === null ? '' : r.onTime ? 'Yes' : 'Late',
      ]);
    }
  }
  return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
}
