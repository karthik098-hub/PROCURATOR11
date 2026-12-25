import type {
  ActiveSession,
  AcademicSubject,
  AcademicUnit,
  ActivityCategoryRecord,
  FinancialTransaction,
  FuturePlanRecord,
  HabitItem,
  LearningItem,
  PeriodReview,
  PlannerActivity,
  ProjectRecord,
  ProjectStatus,
  RevisionPlan,
  StudySessionRecord,
  TaskItem,
} from './types';

export type AnalyticsRangePreset = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';
export type AnalyticsGranularity = 'auto' | 'hourly' | 'daily' | 'weekly' | 'monthly';
export type AnalyticsCompareMode = 'elapsed' | 'full' | 'none';
export type AnalyticsAcademicScope = 'all' | 'semester' | 'gate' | 'others' | (string & {});

export type AnalyticsTargetMetric =
  | 'productive_minutes'
  | 'study_minutes'
  | 'practice_minutes'
  | 'activity_minutes'
  | 'questions_attempted'
  | 'revision_sessions';

export type AnalyticsTargetPeriod = 'daily' | 'weekly' | 'monthly';

export type AnalyticsTargetScopeType = 'all' | 'scope' | 'subject' | 'project' | 'activity_category';

export interface ActiveTimeSegment {
  startIso: string;
  endIso: string;
}

export interface AnalyticsTargetRecord {
  id: string;
  metric: AnalyticsTargetMetric;
  period: AnalyticsTargetPeriod;
  scopeType: AnalyticsTargetScopeType;
  scopeId: string | null;
  scopeLabel: string;
  targetValue: number;
  unit: string;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProgressSnapshotRecord {
  id: string;
  entityType: 'academic_unit' | 'project' | 'learning_item' | 'future_plan';
  entityId: string;
  parentId: string | null;
  entityLabel: string;
  metricName: string;
  previousValue: string | null;
  newValue: string;
  source: string;
  recordedAt: string; // ISO timestamp
}

export interface AnalyticsQueryFilters {
  range: AnalyticsRangePreset;
  from?: string; // YYYY-MM-DD (custom)
  to?: string; // YYYY-MM-DD (custom, inclusive in UI)
  periodOffset?: number; // 0 = current, -1 = previous, +1 = next
  granularity?: AnalyticsGranularity;
  compareMode?: AnalyticsCompareMode;
  academicScope?: AnalyticsAcademicScope;
  subjectId?: string | null;
  projectId?: string | null;
  skillId?: string | null;
  category?: string | null;
  status?: string | null;
  includeLive?: boolean;
  streakThresholdMin?: number;
  firstDayOfWeek?: 'monday' | 'sunday';
  nowIso?: string; // deterministic reference timestamp for testing
}

export interface DateWindow {
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  exclusiveEndDate: string; // YYYY-MM-DD exclusive (next local midnight)
  startMs: number;
  endMs: number; // exclusive local midnight ms
  label: string;
  dayCount: number;
  isPartial: boolean;
  elapsedEndDate: string; // min(endDate, today)
}

export interface MetricDelta {
  current: number;
  previous: number | null;
  delta: number | null;
  pctChange: number | null; // null when previous === 0 or no comparison
  label: string; // e.g. '+12.5%', 'New activity', 'No change', 'N/A'
}

export interface OverviewSummaryKpis {
  productiveSec: number;
  studySec: number;
  problemSolvingSec: number;
  projectSec: number;
  revisionSec: number;
  questionsAttempted: number;
  executionCompleted: number;
  executionEligible: number;
  executionRatePct: number | null; // null => N/A
  executionRuleLabel: string;
  deltas: {
    productiveSec: MetricDelta;
    studySec: MetricDelta;
    problemSolvingSec: MetricDelta;
    projectSec: MetricDelta;
    revisionSec: MetricDelta;
    questionsAttempted: MetricDelta;
    executionRatePct: MetricDelta;
  };
  sparklines: {
    productiveMin: { label: string; value: number }[];
    studyMin: { label: string; value: number }[];
    problemSolvingMin: { label: string; value: number }[];
    projectMin: { label: string; value: number }[];
    revisionMin: { label: string; value: number }[];
    executionPct: { label: string; value: number | null }[];
  };
}

export interface DynamicCategoryMetric {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  internalKey: string | null;
  relationshipType: string;
  archived: boolean;
  seconds: number;
  minutes: number;
  sessionCount: number;
  avgDurationSec: number;
  pct: number;
  previousSeconds: number | null;
  deltaPct: number | null;
  deltaLabel: string;
  subcategories: {
    subcategoryId: string;
    name: string;
    color: string;
    seconds: number;
    minutes: number;
    sessionCount: number;
    avgDurationSec: number;
    pctOfParent: number;
  }[];
}

export interface TimeSeriesBucket {
  key: string; // YYYY-MM-DD, YYYY-MM-DDTHH, YYYY-Wxx, or YYYY-MM
  label: string;
  startDate: string;
  endDate: string;
  studySec: number;
  problemSolvingSec: number;
  projectSec: number;
  revisionSec: number;
  otherSec?: number;
  categorySeconds?: Record<string, number>;
  productiveSec: number;
  questionsAttempted: number;
  plannedMin: number;
  linkedActualSec: number;
  unscheduledActualSec: number;
  executionCompleted: number;
  executionEligible: number;
  cumulativeProductiveSec: number;
  cumulativeQuestions: number;
}

export interface TimeAllocationSlice {
  key: string; // legacy key OR categoryId
  categoryId?: string;
  label: string;
  color?: string;
  icon?: string;
  seconds: number;
  minutes: number;
  sessionCount?: number;
  avgDurationSec?: number;
  pct: number;
}

export interface PlannedVsActualSummary {
  totalPlannedMin: number;
  totalLinkedActualSec: number;
  totalUnscheduledActualSec: number;
  totalAllActualSec: number;
  linkedRatioPct: number | null; // uncapped!
  allActualRatioPct: number | null; // uncapped!
  modeLabel: string;
}

export interface TargetAttainmentRow {
  target: AnalyticsTargetRecord;
  periodLabel: string;
  actualValue: number;
  targetValue: number;
  unit: string;
  attainmentPct: number | null; // uncapped!
  visualFillPct: number; // clamped 0..100 for bar width
  editedDuringRange: boolean;
}

export interface HeatmapCell {
  date: string; // YYYY-MM-DD
  weekday: number; // 0=Sun..6=Sat
  weekIndex: number;
  productiveSec: number;
  studySec: number;
  problemSolvingSec: number;
  projectSec: number;
  revisionSec: number;
  bucket: 0 | 1 | 2 | 3 | 4; // 0, >0-1h, >1-2h, >2-4h, >4h
  isFuture: boolean;
  isOutsideRange: boolean;
}

export interface ProductivityHeatmapData {
  startDate: string;
  endDate: string;
  cells: HeatmapCell[];
  activeDays: number;
  totalRangeDays: number;
  currentStreak: number;
  longestStreak: number;
  streakThresholdMin: number;
  streakRuleLabel: string;
  buckets: { level: 0 | 1 | 2 | 3 | 4; label: string }[];
}

export interface PeriodComparisonRow {
  key: 'productiveHours' | 'studyHours' | 'practiceHours' | 'questionsAttempted' | 'revisionHours' | 'completedActivities';
  label: string;
  unit: string;
  current: number;
  previous: number;
  delta: number;
  pctChange: number | null;
  deltaLabel: string;
}

export interface OverlapWarning {
  sessionIdA: string;
  sessionIdB: string;
  date: string;
  overlapMinutes: number;
  message: string;
}

export interface LiveSessionSummary {
  id: string;
  title: string;
  kind: string;
  status: 'running' | 'paused';
  activeSec: number;
  includedInTotals: boolean;
}

export interface AcademicSubjectAnalytics {
  id: string;
  name: string;
  code: string;
  scope: 'semester' | 'gate' | (string & {});
  semesterNumber: number | null;
  studySec: number;
  practiceSec: number;
  revisionSec: number;
  totalSec: number;
  questionsAttempted: number;
  progressPct: number | null; // unweighted mean of assessed units only; null if none assessed
  assessedUnits: number;
  totalUnits: number;
  unassessedUnits: number;
  units: {
    id: string;
    title: string;
    progress: number | null; // null when unassessed!
    assessed: boolean;
    completed: boolean;
  }[];
}

export interface AcademicsAnalytics {
  subjects: AcademicSubjectAnalytics[];
  overallProgressPct: number | null;
  assessedUnitCount: number;
  totalUnitCount: number;
  unassessedUnitCount: number;
  weightingLabel: string;
  timeTrend: { key: string; label: string; studyMin: number; practiceMin: number; revisionMin: number }[];
  snapshots: ProgressSnapshotRecord[];
}

export interface ProblemSolvingAnalytics {
  totalAttempts: number;
  sessionCount: number;
  totalDurationSec: number;
  attemptsPerActiveHour: number | null;
  byBucket: { key: string; label: string; attempts: number; cumulativeAttempts: number; durationMin: number }[];
  byTopic: { topicKey: string; topicName: string; subjectName: string; attempts: number; durationMin: number; sessions: number }[];
  sessions: StudySessionRecord[];
}

export interface ProjectsAnalytics {
  statusCounts: { status: ProjectStatus; count: number }[];
  workTimeByProject: { projectId: string; title: string; status: ProjectStatus; seconds: number; minutes: number }[];
  milestonesByProject: {
    projectId: string;
    title: string;
    status: ProjectStatus;
    completed: number;
    total: number;
    pct: number | null;
  }[];
  milestoneTimeline: {
    projectId: string;
    projectTitle: string;
    milestoneId: string;
    milestoneTitle: string;
    dueDate: string | null;
    completed: boolean;
    overdue: boolean;
  }[];
  expensesByProject: {
    projectId: string;
    title: string;
    totalPaise: number;
    txCount: number;
  }[];
  expensesByDate: {
    date: string;
    totalPaise: number;
  }[];
  totalExpensePaise: number;
}

export interface SkillsBooksAnalytics {
  skills: {
    id: string;
    title: string;
    category: string;
    status: string;
    roadmapDone: number;
    roadmapTotal: number;
    roadmapPct: number | null;
    loggedSec: number;
    loggedMin: number;
  }[];
  skillTimeTrend: { key: string; label: string; minutes: number }[];
  books: {
    id: string;
    title: string;
    author: string;
    status: string;
    currentPage: number;
    totalPages: number | null;
    readingPct: number | null; // null => N/A when totalPages unknown or 0
    loggedSec: number;
  }[];
  pageSnapshots: ProgressSnapshotRecord[];
}

export interface HabitsTasksAnalytics {
  habits: {
    overallRatePct: number | null;
    completedEligibleCells: number;
    totalEligibleCells: number;
    streakRuleLabel: string;
    perHabit: {
      id: string;
      name: string;
      paused: boolean;
      recurrenceLabel: string;
      completed: number;
      eligible: number;
      ratePct: number | null;
      currentStreak: number;
      longestStreak: number;
    }[];
    weeklyMatrixDates: string[]; // last 7 local dates ending at min(endDate, today)
    weeklyMatrix: {
      habitId: string;
      name: string;
      cells: { date: string; status: 'done' | 'missed' | 'ineligible' | 'future' }[];
    }[];
    monthlyHeatmap: { date: string; completed: number; eligible: number; ratePct: number | null; isFuture: boolean }[];
    consistencyTrend: { date: string; label: string; ratePct: number | null; completed: number; eligible: number }[];
  };
  tasks: {
    cohortLabel: string;
    dueCompleted: number;
    dueIncomplete: number;
    dueTotal: number;
    cohortCompletionPct: number | null;
    unscheduledActive: number;
    unscheduledCompleted: number;
    overdueCount: number;
    completedByDate: { key: string; label: string; completed: number }[];
    records: TaskItem[];
  };
}

export interface FuturePlansAnalytics {
  horizons: {
    horizonKey: FuturePlanRecord['horizonKey'];
    label: string;
    plans: {
      id: string;
      title: string;
      startDate: string;
      endDate: string;
      assessed: boolean;
      objectivesCompleted: number;
      objectivesTotal: number;
      objectivesPct: number | null;
      milestonesCompleted: number;
      milestonesTotal: number;
      milestonesPct: number | null;
    }[];
  }[];
  upcomingTimeline: {
    planId: string;
    planTitle: string;
    horizonKey: string;
    objectiveId: string;
    title: string;
    targetDate: string;
    completed: boolean;
    overdue: boolean;
  }[];
}

export interface RevisionReviewAnalytics {
  completedCount: number;
  dueTodayCount: number;
  overdueCount: number;
  upcomingCount: number;
  dueCohortTotal: number;
  dueCohortCompleted: number;
  dueCohortOnTime: number;
  dueCohortLate: number;
  completionRatePct: number | null;
  dueVsCompletedTrend: { key: string; label: string; due: number; completed: number }[];
  futureWorkload: { date: string; count: number }[];
  bySubject: { subjectName: string; completed: number; pending: number; overdue: number; total: number }[];
  revisionTimeTrend: { key: string; label: string; minutes: number }[];
  occurrences: {
    planId: string;
    occurrenceId: string;
    subjectName: string;
    topicName: string;
    scheduledDate: string;
    status: 'completed' | 'due_today' | 'overdue' | 'upcoming';
    completedAt: string | null;
    onTime: boolean | null;
  }[];
  reviews: PeriodReview[];
}

export interface AnalyticsDashboardPayload {
  error: string | null;
  today: string;
  currency: string;
  window: DateWindow;
  comparisonWindow: DateWindow | null;
  resolvedGranularity: Exclude<AnalyticsGranularity, 'auto'>;
  filters: Required<Pick<AnalyticsQueryFilters, 'range' | 'periodOffset' | 'granularity' | 'compareMode' | 'academicScope' | 'includeLive' | 'streakThresholdMin' | 'firstDayOfWeek'>> & {
    from: string;
    to: string;
    subjectId: string | null;
    projectId: string | null;
    skillId: string | null;
    category: string | null;
    status: string | null;
  };
  liveSession: LiveSessionSummary | null;
  overlapWarnings: OverlapWarning[];
  overview: OverviewSummaryKpis;
  timeSeries: TimeSeriesBucket[];
  allocation: {
    totalSec: number;
    slices: TimeAllocationSlice[];
    dynamicSlices?: TimeAllocationSlice[];
  };
  dynamicCategories: {
    totalSec: number;
    totalSessions: number;
    avgDurationSec: number;
    categories: DynamicCategoryMetric[];
  };
  plannedVsActual: PlannedVsActualSummary;
  targets: TargetAttainmentRow[];
  heatmap: ProductivityHeatmapData;
  periodComparison: PeriodComparisonRow[];
  academics: AcademicsAnalytics;
  problemSolving: ProblemSolvingAnalytics;
  projects: ProjectsAnalytics;
  skillsBooks: SkillsBooksAnalytics;
  habitsTasks: HabitsTasksAnalytics;
  futurePlans: FuturePlansAnalytics;
  revisionReview: RevisionReviewAnalytics;
  filteredSessions: StudySessionRecord[];
  filteredActivities: PlannerActivity[];
}

export interface AnalyticsEngineInput {
  sessions: StudySessionRecord[];
  activeSession: ActiveSession | null;
  activities: PlannerActivity[];
  activityCategories?: ActivityCategoryRecord[];
  subjects: (AcademicSubject & { units: AcademicUnit[] })[];
  learningItems: LearningItem[];
  projects: ProjectRecord[];
  transactions: FinancialTransaction[];
  habits: HabitItem[];
  tasks: TaskItem[];
  futurePlans: FuturePlanRecord[];
  revisions: RevisionPlan[];
  reviews: PeriodReview[];
  targets: AnalyticsTargetRecord[];
  snapshots: ProgressSnapshotRecord[];
  currency: string;
}
