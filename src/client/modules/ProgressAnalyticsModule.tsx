import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  LayoutGrid,
  Printer,
  Radio,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import type {
  AnalyticsAcademicScope,
  AnalyticsCompareMode,
  AnalyticsDashboardPayload,
  AnalyticsGranularity,
  AnalyticsRangePreset,
  AnalyticsTargetRecord,
  PeriodComparisonRow,
} from '../../shared/analyticsTypes';
import { addDaysLocal, todayLocalDate } from '../../shared/domainLogic';
import type { AcademicSubject, ProjectRecord } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import {
  downloadAnalyticsCsv,
  formatDurationShort,
  getChartPalette,
  triggerPrintAnalyticsReport,
} from '../utils/chartExport';
import { AnalyticsDetailTabs } from '../components/analytics/AnalyticsDetailTabs';
import {
  AnalyticsDrilldownDrawer,
  type DrilldownContext,
} from '../components/analytics/AnalyticsDrilldownDrawer';
import { ChartCard } from '../components/analytics/ChartCard';
import { ProductivityHeatmap } from '../components/analytics/ProductivityHeatmap';
import { TargetsManagerModal } from '../components/analytics/TargetsManagerModal';
import { ActivityCategoryIcon } from '../components/ActivityCategoryIcon';

type AnalyticsTab =
  | 'overview'
  | 'academics'
  | 'problem_solving'
  | 'projects'
  | 'skills_books'
  | 'habits_tasks'
  | 'future_plans'
  | 'revision_review';

const TABS: { id: AnalyticsTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'academics', label: 'Academics' },
  { id: 'problem_solving', label: 'Problem Solving' },
  { id: 'projects', label: 'Projects' },
  { id: 'skills_books', label: 'Skills & Books' },
  { id: 'habits_tasks', label: 'Habits & Tasks' },
  { id: 'future_plans', label: 'Future Plans' },
  { id: 'revision_review', label: 'Revision & Review' },
];

const DEFAULT_WIDGET_ORDER = [
  'daily_stacked',
  'time_allocation',
  'planned_vs_actual',
  'goal_targets',
  'cumulative_progress',
  'period_comparison',
  'calendar_heatmap',
];

const WIDGET_LABELS: Record<string, string> = {
  daily_stacked: 'Daily Productive Time',
  time_allocation: 'Time Allocation Donut',
  planned_vs_actual: 'Planned vs Actual',
  goal_targets: 'Goal / Target Attainment',
  cumulative_progress: 'Cumulative Progress',
  period_comparison: 'Period Comparison',
  calendar_heatmap: 'Productivity Heatmap',
};

export const ProgressAnalyticsModule: React.FC = () => {
  const {
    studySections,
    activityCategories,
    navigate,
    preferences,
    updatePreferences,
    resolvedAppearance,
    dataRevision,
    bumpDataRevision,
    toast,
  } = useProcurator();

  const savedPrefs = preferences.analyticsPreferences || {};

  // Shared filter state
  const [tab, setTab] = useState<AnalyticsTab>('overview');
  const [range, setRange] = useState<AnalyticsRangePreset>(
    (savedPrefs.lastRange as AnalyticsRangePreset) || 'week'
  );
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [customFrom, setCustomFrom] = useState<string>(addDaysLocal(todayLocalDate(), -29));
  const [customTo, setCustomTo] = useState<string>(todayLocalDate());
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('auto');
  const [compareMode, setCompareMode] = useState<AnalyticsCompareMode>(
    (savedPrefs.compareMode as AnalyticsCompareMode) || 'elapsed'
  );
  const [academicScope, setAcademicScope] = useState<AnalyticsAcademicScope>('all');
  const [subjectId, setSubjectId] = useState<string>('');
  const [projectId, setProjectId] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [includeLive, setIncludeLive] = useState<boolean>(false);
  const [streakThresholdMin, setStreakThresholdMin] = useState<number>(savedPrefs.streakThresholdMin || 15);

  // Interactive chart controls
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set());
  const [cumulativeView, setCumulativeView] = useState<'hours' | 'questions' | 'snapshots'>('hours');
  const [comparisonMetric, setComparisonMetric] = useState<PeriodComparisonRow['key'] | 'hours_group'>('hours_group');

  // Layout customization (optional cards only — 6 core KPI cards are always retained)
  const [customizeMode, setCustomizeMode] = useState<boolean>(false);
  const [widgetOrder, setWidgetOrder] = useState<string[]>(
    savedPrefs.widgetOrder && savedPrefs.widgetOrder.length > 0 ? savedPrefs.widgetOrder : DEFAULT_WIDGET_ORDER
  );
  const [hiddenWidgets, setHiddenWidgets] = useState<string[]>(savedPrefs.hiddenWidgets || []);

  // Modals, drawers, export menu
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const [lightPrintMode, setLightPrintMode] = useState<boolean>(true);
  const [showTargetsModal, setShowTargetsModal] = useState<boolean>(false);
  const [drilldown, setDrilldown] = useState<DrilldownContext | null>(null);

  // Data state
  const [data, setData] = useState<AnalyticsDashboardPayload | null>(null);
  const [allTargets, setAllTargets] = useState<AnalyticsTargetRecord[]>([]);
  const [subjectsList, setSubjectsList] = useState<AcademicSubject[]>([]);
  const [projectsList, setProjectsList] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Read live theme palette synchronously from resolved tokens whenever theme/accent/override changes
  const palette = useMemo(
    () => getChartPalette(resolvedAppearance.resolvedTokens),
    [resolvedAppearance.resolvedTokens]
  );

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('range', range);
    if (range === 'custom') {
      p.set('from', customFrom);
      p.set('to', customTo);
    } else if (range !== 'all') {
      p.set('periodOffset', String(periodOffset));
    }
    p.set('granularity', granularity);
    p.set('compareMode', compareMode);
    if (academicScope !== 'all') p.set('academicScope', academicScope);
    if (subjectId) p.set('subjectId', subjectId);
    if (projectId) p.set('projectId', projectId);
    if (categoryFilter !== 'all') p.set('category', categoryFilter);
    if (includeLive) p.set('includeLive', 'true');
    p.set('streakThresholdMin', String(streakThresholdMin));
    return p;
  }, [
    range,
    customFrom,
    customTo,
    periodOffset,
    granularity,
    compareMode,
    academicScope,
    subjectId,
    projectId,
    categoryFilter,
    includeLive,
    streakThresholdMin,
  ]);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dash, targetsRes, subsRes, prjRes] = await Promise.all([
        api.get<AnalyticsDashboardPayload>(`/api/analytics/dashboard?${queryParams.toString()}`),
        api.get<AnalyticsTargetRecord[]>('/api/analytics/targets'),
        api.get<AcademicSubject[]>('/api/academics/subjects'),
        api.get<ProjectRecord[]>('/api/projects'),
      ]);
      setData(dash);
      setAllTargets(targetsRes);
      setSubjectsList(subsRes);
      setProjectsList(prjRes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load analytics data');
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics, dataRevision]);

  const persistAnalyticsPrefs = (patch: Partial<NonNullable<typeof preferences.analyticsPreferences>>) => {
    void updatePreferences({
      analyticsPreferences: {
        ...preferences.analyticsPreferences,
        ...patch,
      },
    });
  };

  const handleRangeChange = (nextRange: AnalyticsRangePreset) => {
    setRange(nextRange);
    setPeriodOffset(0);
    persistAnalyticsPrefs({ lastRange: nextRange });
  };

  const handleCompareChange = (nextMode: AnalyticsCompareMode) => {
    setCompareMode(nextMode);
    persistAnalyticsPrefs({ compareMode: nextMode });
  };

  const handleThresholdChange = (min: number) => {
    setStreakThresholdMin(min);
    persistAnalyticsPrefs({ streakThresholdMin: min });
  };

  const handleResetFilters = () => {
    setRange('week');
    setPeriodOffset(0);
    setGranularity('auto');
    setCompareMode('elapsed');
    setAcademicScope('all');
    setSubjectId('');
    setProjectId('');
    setCategoryFilter('all');
    setHiddenSeries(new Set());
    persistAnalyticsPrefs({ lastRange: 'week', compareMode: 'elapsed' });
    toast('Analytics filters reset', 'info');
  };

  const handleMoveWidget = (id: string, dir: -1 | 1) => {
    const idx = widgetOrder.indexOf(id);
    if (idx < 0) return;
    const swap = idx + dir;
    if (swap < 0 || swap >= widgetOrder.length) return;
    const next = [...widgetOrder];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    setWidgetOrder(next);
    persistAnalyticsPrefs({ widgetOrder: next });
  };

  const handleHideWidget = (id: string) => {
    const next = Array.from(new Set([...hiddenWidgets, id]));
    setHiddenWidgets(next);
    persistAnalyticsPrefs({ hiddenWidgets: next });
  };

  const handleRestoreWidget = (id: string) => {
    const next = hiddenWidgets.filter((x) => x !== id);
    setHiddenWidgets(next);
    persistAnalyticsPrefs({ hiddenWidgets: next });
  };

  const handleResetLayout = () => {
    setWidgetOrder(DEFAULT_WIDGET_ORDER);
    setHiddenWidgets([]);
    persistAnalyticsPrefs({ widgetOrder: DEFAULT_WIDGET_ORDER, hiddenWidgets: [] });
    toast('Analytics layout restored to default', 'info');
  };

  const toggleSeries = (key: string) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCsvDownload = async (
    table: 'daily' | 'sessions' | 'subjects' | 'projects' | 'habits' | 'tasks' | 'revisions'
  ) => {
    setShowExportMenu(false);
    try {
      await downloadAnalyticsCsv(table, queryParams);
      toast(`Downloaded ${table} CSV`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'CSV export failed', 'error');
    }
  };

  // Scope applicability helper (never silently apply academic filter to unrelated modules)
  const academicFilterApplicable =
    tab === 'overview' || tab === 'academics' || tab === 'problem_solving' || tab === 'revision_review';
  const projectFilterApplicable = tab === 'overview' || tab === 'projects';

  const filteredSubjectsForTrack = useMemo(() => {
    if (academicScope === 'all') return subjectsList;
    const sec = studySections.find((s) => s.id === academicScope || s.internalKey === academicScope);
    return subjectsList.filter((s) => {
      if (sec) {
        return s.sectionId === sec.id || s.scope === sec.id || (Boolean(sec.internalKey) && s.scope === sec.internalKey);
      }
      return s.scope === academicScope || s.sectionId === academicScope;
    });
  }, [academicScope, subjectsList, studySections]);

  const activeScopeSummary = useMemo(() => {
    const parts: string[] = [];
    if (academicScope !== 'all') {
      const secName =
        studySections.find((s) => s.id === academicScope || s.internalKey === academicScope)?.name || academicScope;
      parts.push(`Track: ${secName}`);
    }
    if (subjectId) {
      const nm = subjectsList.find((s) => s.id === subjectId)?.name;
      if (nm) parts.push(`Subject: ${nm}`);
    }
    if (projectId) {
      const nm = projectsList.find((p) => p.id === projectId)?.title;
      if (nm) parts.push(`Project: ${nm}`);
    }
    if (categoryFilter !== 'all') {
      const dynCat = activityCategories.find(
        (c) => c.id === categoryFilter || c.internalKey === categoryFilter
      );
      parts.push(`Category: ${dynCat?.name || categoryFilter.replace('_', ' ')}`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'All Workspace';
  }, [academicScope, subjectId, projectId, categoryFilter, subjectsList, projectsList, studySections, activityCategories]);

  const tooltipStyle: React.CSSProperties = {
    backgroundColor: palette.panelBg,
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    fontSize: 12,
    color: palette.textPrimary,
  };

  // Daily productive target reference line (ONLY if user explicitly configured one!)
  const dailyProductiveTargetMin = useMemo(() => {
    if (!data || data.resolvedGranularity !== 'daily') return null;
    const match = allTargets.find(
      (t) => t.enabled && t.metric === 'productive_minutes' && t.period === 'daily' && t.scopeType === 'all'
    );
    return match ? match.targetValue : null;
  }, [allTargets, data]);

  // Dynamic series definitions from backend dynamicCategories
  const dynamicSeriesDefs = useMemo(() => {
    const cats = data?.dynamicCategories?.categories || [];
    if (cats.length > 0) {
      return cats.map((c) => ({
        id: c.categoryId,
        key: c.name,
        color: c.color || palette.accent,
        icon: c.icon,
      }));
    }
    return [
      { id: 'act-cat-study', key: 'Study', color: palette.study, icon: 'book-open' },
      { id: 'act-cat-ps', key: 'Problem Solving', color: palette.problemSolving, icon: 'pen-tool' },
      { id: 'act-cat-project', key: 'Project Work', color: palette.project, icon: 'folder-kanban' },
      { id: 'act-cat-revision', key: 'Revision', color: palette.revision, icon: 'refresh-cw' },
    ];
  }, [data?.dynamicCategories?.categories, palette]);

  // Stacked time-series chart data
  const stackedData = useMemo(() => {
    if (!data) return [];
    const hasDyn = (data.dynamicCategories?.categories?.length || 0) > 0;
    return data.timeSeries.map((b) => {
      const row: Record<string, string | number> = {
        key: b.key,
        label: b.label,
        startDate: b.startDate,
        endDate: b.endDate,
        plannedMin: b.plannedMin,
        linkedActualMin: Math.round(b.linkedActualSec / 60),
        unscheduledActualMin: Math.round(b.unscheduledActualSec / 60),
        cumulativeHours: Math.round((b.cumulativeProductiveSec / 3600) * 100) / 100,
        cumulativeQuestions: b.cumulativeQuestions,
      };
      let totalMin = 0;
      if (hasDyn) {
        for (const sd of dynamicSeriesDefs) {
          const sec = b.categorySeconds?.[sd.id] ?? 0;
          const mins = hiddenSeries.has(sd.key) ? 0 : Math.round(sec / 60);
          row[sd.key] = mins;
          totalMin += mins;
        }
      } else {
        const study = hiddenSeries.has('Study') ? 0 : Math.round(b.studySec / 60);
        const practice = hiddenSeries.has('Problem Solving') ? 0 : Math.round(b.problemSolvingSec / 60);
        const project = hiddenSeries.has('Project Work') ? 0 : Math.round(b.projectSec / 60);
        const revision = hiddenSeries.has('Revision') ? 0 : Math.round(b.revisionSec / 60);
        row.Study = study;
        row['Problem Solving'] = practice;
        row['Project Work'] = project;
        row.Revision = revision;
        totalMin = study + practice + project + revision;
      }
      row.Total = totalMin;
      return row;
    });
  }, [data, hiddenSeries, dynamicSeriesDefs]);

  const openDayDrilldown = (dateStr: string) => {
    if (!data) return;
    const daySessions = data.filteredSessions.filter((s) => s.date === dateStr);
    const dayActivities = data.filteredActivities.filter((a) => a.date === dateStr);
    const dayTasks = data.habitsTasks.tasks.records.filter(
      (t) => t.dueDate === dateStr || (t.completedAt && t.completedAt.slice(0, 10) === dateStr)
    );
    setDrilldown({
      title: `Daily Activity — ${dateStr}`,
      subtitle: 'Sessions, scheduled activities, and tasks for this local date',
      dateFilter: dateStr,
      sessions: daySessions,
      activities: dayActivities,
      tasks: dayTasks,
      sourceModule: 'planner',
      sourceModuleLabel: 'Daily Planner',
    });
  };

  const renderOverviewWidget = (widgetId: string, visibleIdx: number, visibleCount: number) => {
    if (!data) return null;
    const commonCustomize = {
      canCustomize: customizeMode,
      canMoveUp: visibleIdx > 0,
      canMoveDown: visibleIdx < visibleCount - 1,
      onMoveUp: () => handleMoveWidget(widgetId, -1),
      onMoveDown: () => handleMoveWidget(widgetId, 1),
      onHide: () => handleHideWidget(widgetId),
      onToast: toast,
    };

    if (widgetId === 'daily_stacked') {
      const filteredTotalMin = stackedData.reduce((s, d) => s + Number(d.Total || 0), 0);
      const isFiltered = hiddenSeries.size > 0;
      const seriesDefs = dynamicSeriesDefs;
      return (
        <ChartCard
          key={widgetId}
          title="Productive Time Trend"
          subtitle={`${data.resolvedGranularity} buckets · Total${isFiltered ? ' (filtered)' : ''}: ${formatDurationShort(
            filteredTotalMin * 60
          )}`}
          rangeLabel={data.window.label}
          scopeLabel={activeScopeSummary}
          className="lg:col-span-7"
          empty={data.overview.productiveSec === 0 && (data.dynamicCategories?.totalSec || 0) === 0}
          emptyMessage="No productive sessions recorded in this period. Start a timer or log an activity session to view your trend."
          exportFilename="productive-time-stacked"
          {...commonCustomize}
          headerRight={
            <div className="flex flex-wrap items-center gap-1.5 mr-1">
              {seriesDefs.map((sd) => {
                const off = hiddenSeries.has(sd.key);
                return (
                  <button
                    key={sd.id}
                    type="button"
                    onClick={() => toggleSeries(sd.key)}
                    className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded transition-opacity"
                    style={{
                      opacity: off ? 0.38 : 1,
                      color: 'var(--pr-text-secondary)',
                      textDecoration: off ? 'line-through' : 'none',
                    }}
                    title={`Toggle ${sd.key} series`}
                  >
                    <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: sd.color }} />
                    <span className="hidden xl:inline">{sd.key}</span>
                  </button>
                );
              })}
            </div>
          }
          tableView={
            <table className="w-full text-left border-collapse">
              <thead>
                <tr style={{ color: 'var(--pr-text-muted)' }}>
                  <th className="py-1.5 pr-3">Bucket</th>
                  {seriesDefs.map((sd) => (
                    <th key={sd.id} className="py-1.5 pr-3 text-right">
                      {sd.key}
                    </th>
                  ))}
                  <th className="py-1.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {stackedData.map((row) => (
                  <tr key={String(row.key)}>
                    <td className="py-1.5 pr-3">{String(row.label)}</td>
                    {seriesDefs.map((sd) => (
                      <td key={sd.id} className="py-1.5 pr-3 text-right font-mono-tabular">
                        {Number(row[sd.key] || 0)}m
                      </td>
                    ))}
                    <td className="py-1.5 text-right font-mono-tabular font-semibold">{Number(row.Total || 0)}m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <ResponsiveContainer width="100%" height={265}>
            <BarChart
              data={stackedData}
              margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              onClick={(state) => {
                const payload = (state as { activePayload?: { payload?: { startDate?: string; endDate?: string; label?: string } }[] })
                  ?.activePayload?.[0]?.payload;
                if (payload?.startDate) {
                  const bucketSessions = data.filteredSessions.filter(
                    (s) => s.date >= payload.startDate! && s.date <= (payload.endDate || payload.startDate!)
                  );
                  setDrilldown({
                    title: `Sessions — ${payload.label}`,
                    subtitle: `${payload.startDate}${payload.endDate && payload.endDate !== payload.startDate ? ` to ${payload.endDate}` : ''}`,
                    sessions: bucketSessions,
                    sourceModule: 'study-log',
                    sourceModuleLabel: 'Activity Log',
                  });
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
              <YAxis stroke={palette.axisText} fontSize={11} unit="m" domain={[0, 'auto']} />
              <Tooltip contentStyle={tooltipStyle} />
              {dailyProductiveTargetMin !== null && (
                <ReferenceLine
                  y={dailyProductiveTargetMin}
                  stroke={palette.goal}
                  strokeDasharray="4 4"
                  label={{
                    value: `Target ${dailyProductiveTargetMin}m`,
                    position: 'insideTopRight',
                    fill: palette.goal,
                    fontSize: 10,
                  }}
                />
              )}
              {seriesDefs.map((sd, idx) => (
                <Bar
                  key={sd.id}
                  dataKey={sd.key}
                  stackId="prod"
                  fill={sd.color}
                  radius={idx === seriesDefs.length - 1 ? [3, 3, 0, 0] : undefined}
                  cursor="pointer"
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      );
    }

    if (widgetId === 'time_allocation') {
      const dynCats = data.dynamicCategories?.categories || [];
      const dynSlices =
        data.allocation.dynamicSlices && data.allocation.dynamicSlices.length > 0
          ? data.allocation.dynamicSlices
          : data.allocation.slices.map((s) => ({
              ...s,
              color:
                s.key === 'study'
                  ? palette.study
                  : s.key === 'problem_solving'
                  ? palette.problemSolving
                  : s.key === 'project'
                  ? palette.project
                  : palette.revision,
            }));
      const totalAllocSec = data.dynamicCategories?.totalSec ?? data.allocation.totalSec;
      const nonZeroSlices = dynSlices.filter((s) => s.seconds > 0);
      const catsWithSubs = dynCats.filter((c) => c.subcategories.length > 0 && c.seconds > 0);

      const openCategoryDrilldown = (catKey: string, label: string) => {
        const matched = data.filteredSessions.filter(
          (s) => s.activityCategoryId === catKey || s.kind === catKey
        );
        const catMeta = dynCats.find((c) => c.categoryId === catKey);
        const rel = catMeta?.relationshipType;
        setDrilldown({
          title: `${label} Sessions`,
          subtitle: `${data.window.label} · ${catMeta ? `${catMeta.sessionCount} sessions · Avg ${formatDurationShort(catMeta.avgDurationSec)}` : ''}`,
          kindFilter: catKey,
          sessions: matched,
          sourceModule:
            rel === 'project' || catKey === 'project'
              ? 'projects'
              : rel === 'revision' || catKey === 'revision'
              ? 'revision-review'
              : 'study-log',
          sourceModuleLabel:
            rel === 'project' || catKey === 'project'
              ? 'Projects'
              : rel === 'revision' || catKey === 'revision'
              ? 'Revision'
              : 'Activity Log',
        });
      };

      return (
        <ChartCard
          key={widgetId}
          title="Time Allocation by Category"
          subtitle={`${dynSlices.length} active categories · Subcategory shares included`}
          rangeLabel={data.window.label}
          scopeLabel={activeScopeSummary}
          className="lg:col-span-5"
          exportFilename="time-allocation-donut"
          {...commonCustomize}
          tableView={
            <table className="w-full text-left border-collapse">
              <thead>
                <tr style={{ color: 'var(--pr-text-muted)' }}>
                  <th className="py-1.5 pr-3">Category</th>
                  <th className="py-1.5 pr-3 text-right">Sessions</th>
                  <th className="py-1.5 pr-3 text-right">Avg</th>
                  <th className="py-1.5 pr-3 text-right">Duration</th>
                  <th className="py-1.5 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {dynSlices.map((sl) => (
                  <tr key={sl.key}>
                    <td className="py-1.5 pr-3">{sl.label}</td>
                    <td className="py-1.5 pr-3 text-right font-mono-tabular">{sl.sessionCount ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-right font-mono-tabular">
                      {sl.avgDurationSec !== undefined ? formatDurationShort(sl.avgDurationSec) : '—'}
                    </td>
                    <td className="py-1.5 pr-3 text-right font-mono-tabular">{formatDurationShort(sl.seconds)}</td>
                    <td className="py-1.5 text-right font-mono-tabular">{sl.pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          {totalAllocSec === 0 ? (
            <div className="flex flex-col items-center justify-center py-4 gap-3">
              <svg width={150} height={150} viewBox="0 0 150 150" aria-label="No productive time logged">
                <circle
                  cx={75}
                  cy={75}
                  r={52}
                  fill="none"
                  stroke={palette.border}
                  strokeWidth={18}
                  strokeDasharray="4 3"
                />
                <text x={75} y={72} textAnchor="middle" fontSize={14} fontWeight={600} fill={palette.textMuted}>
                  0m
                </text>
                <text x={75} y={89} textAnchor="middle" fontSize={10} fill={palette.textMuted}>
                  No activity
                </text>
              </svg>
              <p className="text-xs text-center" style={{ color: 'var(--pr-text-muted)' }}>
                No activity sessions logged in this range.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-3">
                <div className="relative h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={nonZeroSlices}
                        dataKey="minutes"
                        nameKey="label"
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={84}
                        paddingAngle={nonZeroSlices.length > 1 ? 2 : 0}
                        onClick={(slice) => {
                          const k = (slice as { categoryId?: string; key?: string })?.categoryId || (slice as { key?: string })?.key;
                          const lbl = (slice as { label?: string })?.label || 'Category';
                          if (k) openCategoryDrilldown(k, lbl);
                        }}
                      >
                        {nonZeroSlices.map((sl) => (
                          <Cell key={sl.key} fill={sl.color || palette.accent} cursor="pointer" />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={tooltipStyle}
                        formatter={(v: unknown) => [`${v}m`, 'Duration']}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-base font-semibold font-mono-tabular" style={{ color: 'var(--pr-heading)' }}>
                      {formatDurationShort(totalAllocSec)}
                    </span>
                    <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                      Total active
                    </span>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 text-xs max-h-[220px] overflow-y-auto pr-0.5">
                  {dynSlices.map((sl) => (
                    <button
                      key={sl.key}
                      type="button"
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:opacity-85 text-left"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      onClick={() => openCategoryDrilldown(sl.categoryId || sl.key, sl.label)}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <ActivityCategoryIcon
                          icon={sl.icon || 'clock'}
                          color={sl.color || palette.accent}
                          className="w-3 h-3 shrink-0"
                        />
                        <span className="truncate" style={{ color: 'var(--pr-text-primary)' }}>
                          {sl.label}
                        </span>
                      </span>
                      <span className="font-mono-tabular shrink-0 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {formatDurationShort(sl.seconds)} ({sl.pct}%)
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {catsWithSubs.length > 0 && (
                <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--pr-divider)' }}>
                  <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
                    Subcategory Breakdown
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {catsWithSubs.map((cat) => (
                      <div key={cat.categoryId} className="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-medium" style={{ color: cat.color }}>
                          {cat.name}:
                        </span>
                        {cat.subcategories.map((sub) => (
                          <span key={sub.subcategoryId} className="font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                            {sub.name} {formatDurationShort(sub.seconds)} ({sub.pctOfParent}%)
                          </span>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </ChartCard>
      );
    }

    if (widgetId === 'planned_vs_actual') {
      const pva = data.plannedVsActual;
      return (
        <ChartCard
          key={widgetId}
          title="Planned vs Actual Execution"
          subtitle={`Planned ${pva.totalPlannedMin}m · Linked Actual ${Math.round(pva.totalLinkedActualSec / 60)}m (${
            pva.linkedRatioPct !== null ? `${pva.linkedRatioPct}%` : 'N/A'
          }) · Unscheduled ${Math.round(pva.totalUnscheduledActualSec / 60)}m`}
          rangeLabel={data.window.label}
          scopeLabel={activeScopeSummary}
          className="lg:col-span-7"
          empty={pva.totalPlannedMin === 0 && pva.totalAllActualSec === 0}
          emptyMessage="No planned activities or logged sessions in this range."
          exportFilename="planned-vs-actual"
          {...commonCustomize}
        >
          <ResponsiveContainer width="100%" height={250}>
            <BarChart
              data={stackedData}
              margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              onClick={(state) => {
                const payload = (state as { activePayload?: { payload?: { startDate?: string; endDate?: string; label?: string } }[] })
                  ?.activePayload?.[0]?.payload;
                if (payload?.startDate) {
                  setDrilldown({
                    title: `Planned vs Actual — ${payload.label}`,
                    subtitle: `${payload.startDate} · Scheduled activities and sessions`,
                    sessions: data.filteredSessions.filter(
                      (s) => s.date >= payload.startDate! && s.date <= (payload.endDate || payload.startDate!)
                    ),
                    activities: data.filteredActivities.filter(
                      (a) => a.date && a.date >= payload.startDate! && a.date <= (payload.endDate || payload.startDate!)
                    ),
                    sourceModule: 'planner',
                    sourceModuleLabel: 'Daily Planner',
                  });
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
              <YAxis stroke={palette.axisText} fontSize={11} unit="m" />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="plannedMin" name="Scheduled Planned (m)" fill={palette.planned} radius={[3, 3, 0, 0]} cursor="pointer" />
              <Bar dataKey="linkedActualMin" name="Linked Actual (m)" fill={palette.actual} radius={[3, 3, 0, 0]} cursor="pointer" />
              <Bar dataKey="unscheduledActualMin" name="Unscheduled Actual (m)" fill={palette.revision} radius={[3, 3, 0, 0]} cursor="pointer" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      );
    }

    if (widgetId === 'goal_targets') {
      return (
        <ChartCard
          key={widgetId}
          title="Goal & Target Attainment"
          subtitle="User-configured explicit targets · Actual may exceed 100%"
          rangeLabel="Current target periods"
          className="lg:col-span-5"
          exportFilename="goal-targets"
          {...commonCustomize}
          headerRight={
            <button
              type="button"
              className="pr-btn text-[11px] py-1 px-2 mr-1"
              onClick={() => setShowTargetsModal(true)}
            >
              <Target className="w-3 h-3" />
              Manage
            </button>
          }
        >
          {data.targets.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center text-center py-8 px-4 rounded-lg border border-dashed gap-2.5"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <div className="text-xs font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                Not set
              </div>
              <p className="text-xs max-w-xs" style={{ color: 'var(--pr-text-muted)' }}>
                No active targets configured. Define optional daily, weekly, or monthly targets whenever you want.
              </p>
              <button type="button" className="pr-btn-primary text-xs py-1.5 px-3" onClick={() => setShowTargetsModal(true)}>
                <Target className="w-3.5 h-3.5" />
                Configure Targets
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {data.targets.map((row) => (
                <div key={row.target.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                      {row.target.metric.replace(/_/g, ' ')} ·{' '}
                      <span style={{ color: 'var(--pr-text-muted)' }}>{row.target.scopeLabel}</span>
                    </span>
                    <span className="font-mono-tabular font-semibold shrink-0" style={{ color: 'var(--pr-heading)' }}>
                      {row.actualValue}/{row.targetValue} {row.unit} (
                      {row.attainmentPct !== null ? `${row.attainmentPct}%` : 'N/A'})
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${row.visualFillPct}%`,
                        backgroundColor:
                          (row.attainmentPct ?? 0) >= 100 ? palette.success : palette.accent,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                    <span>{row.periodLabel}</span>
                    {row.editedDuringRange && <span>Target updated during active period</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </ChartCard>
      );
    }

    if (widgetId === 'cumulative_progress') {
      const snapSeries = data.academics.snapshots.map((sn) => ({
        label: sn.recordedAt.slice(0, 10),
        value: Number(sn.newValue),
        entity: sn.entityLabel,
      }));
      const isEmpty =
        cumulativeView === 'hours'
          ? data.overview.productiveSec === 0
          : cumulativeView === 'questions'
          ? data.overview.questionsAttempted === 0
          : snapSeries.length === 0;
      return (
        <ChartCard
          key={widgetId}
          title="Cumulative Progress"
          subtitle={
            cumulativeView === 'snapshots'
              ? 'Discrete recorded snapshots only · No fabricated history'
              : `Single axis · Origin: ${data.window.startDate} (0)`
          }
          rangeLabel={data.window.label}
          scopeLabel={activeScopeSummary}
          className="lg:col-span-6"
          empty={isEmpty}
          emptyMessage={
            cumulativeView === 'snapshots'
              ? 'No progress snapshots recorded yet. Updating unit progress in Study Hub logs timestamped snapshots.'
              : 'No recorded activity for this cumulative series in the selected period.'
          }
          exportFilename={`cumulative-${cumulativeView}`}
          {...commonCustomize}
          headerRight={
            <select
              className="pr-input text-[11px] py-1 px-2 mr-1"
              value={cumulativeView}
              onChange={(e) => setCumulativeView(e.target.value as 'hours' | 'questions' | 'snapshots')}
              aria-label="Select cumulative series"
            >
              <option value="hours">Cumulative Productive Hours</option>
              <option value="questions">Cumulative Questions Attempted</option>
              <option value="snapshots">Unit Progress Snapshots (%)</option>
            </select>
          }
        >
          <ResponsiveContainer width="100%" height={240}>
            {cumulativeView === 'snapshots' ? (
              <LineChart data={snapSeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis domain={[0, 100]} stroke={palette.axisText} fontSize={11} unit="%" />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="stepAfter" dataKey="value" name="Snapshot %" stroke={palette.accent} strokeWidth={2} dot={{ r: 3.5 }} />
              </LineChart>
            ) : (
              <LineChart data={stackedData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis
                  stroke={palette.axisText}
                  fontSize={11}
                  unit={cumulativeView === 'hours' ? 'h' : ''}
                  allowDecimals={cumulativeView === 'hours'}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  type="monotone"
                  dataKey={cumulativeView === 'hours' ? 'cumulativeHours' : 'cumulativeQuestions'}
                  name={cumulativeView === 'hours' ? 'Cumulative Hours' : 'Cumulative Questions'}
                  stroke={cumulativeView === 'hours' ? palette.accent : palette.problemSolving}
                  strokeWidth={2.2}
                  dot={false}
                />
              </LineChart>
            )}
          </ResponsiveContainer>
        </ChartCard>
      );
    }

    if (widgetId === 'period_comparison') {
      const compRows =
        comparisonMetric === 'hours_group'
          ? data.periodComparison.filter((r) => r.unit === 'h')
          : data.periodComparison.filter((r) => r.key === comparisonMetric);
      return (
        <ChartCard
          key={widgetId}
          title="Period Comparison"
          subtitle={
            data.comparisonWindow
              ? `Current (${data.window.startDate}–${data.window.isPartial && compareMode === 'elapsed' ? data.window.elapsedEndDate : data.window.endDate}) vs Prior (${data.comparisonWindow.startDate}–${data.comparisonWindow.endDate})`
              : 'Comparison disabled or All Time selected'
          }
          rangeLabel={data.comparisonWindow ? (data.comparisonWindow.isPartial ? 'Elapsed comparable' : 'Full prior period') : 'Off'}
          className="lg:col-span-6"
          empty={!data.comparisonWindow || compRows.length === 0}
          emptyMessage="Enable period comparison (Elapsed or Full Prior) to compare against the previous comparable window."
          exportFilename="period-comparison"
          {...commonCustomize}
          headerRight={
            <select
              className="pr-input text-[11px] py-1 px-2 mr-1"
              value={comparisonMetric}
              onChange={(e) => setComparisonMetric(e.target.value as PeriodComparisonRow['key'] | 'hours_group')}
              aria-label="Select comparison metric"
            >
              <option value="hours_group">All Hours (h)</option>
              <option value="questionsAttempted">Questions Attempted (Q)</option>
              <option value="completedActivities">Completed Activities</option>
            </select>
          }
        >
          <div className="flex flex-col gap-3">
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={compRows} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={10} />
                <YAxis stroke={palette.axisText} fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="previous" name="Previous Period" fill={palette.planned} radius={[3, 3, 0, 0]} />
                <Bar dataKey="current" name="Current Period" fill={palette.accent} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              {compRows.map((r) => (
                <span key={r.key}>
                  <span style={{ color: 'var(--pr-text-muted)' }}>{r.label}: </span>
                  <strong>
                    {r.delta >= 0 ? `+${r.delta}` : r.delta}
                    {r.unit}
                  </strong>{' '}
                  ({r.deltaLabel})
                </span>
              ))}
            </div>
          </div>
        </ChartCard>
      );
    }

    if (widgetId === 'calendar_heatmap') {
      return (
        <ChartCard
          key={widgetId}
          title="Calendar Productivity Heatmap"
          subtitle={data.heatmap.streakRuleLabel}
          rangeLabel={`${data.heatmap.startDate} – ${data.heatmap.endDate}`}
          scopeLabel={activeScopeSummary}
          className="lg:col-span-12"
          minHeight={200}
          exportFilename="productivity-heatmap"
          {...commonCustomize}
        >
          <ProductivityHeatmap
            data={data.heatmap}
            palette={palette}
            firstDayOfWeek={preferences.firstDayOfWeek}
            onSelectDate={openDayDrilldown}
            onChangeThreshold={handleThresholdChange}
          />
        </ChartCard>
      );
    }

    return null;
  };

  const visibleWidgets = widgetOrder.filter((id) => !hiddenWidgets.includes(id));

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-4 flex flex-col gap-4">
      {/* Print-Only Header (for Print / Save PDF Analytics Report) */}
      <div className="print-only border-b pb-3 mb-2" style={{ borderColor: 'var(--pr-border)' }}>
        <h1 className="text-lg font-bold">Procurator — Progress & Analytics Report</h1>
        <p className="text-xs mt-1">
          Period: {data?.window.label || ''} · Scope: {activeScopeSummary} · Generated on {todayLocalDate()} · Safe Notes
          are permanently excluded from all analytics and exports.
        </p>
      </div>

      {/* Main Header Bar */}
      <header className="shrink-0 flex flex-wrap items-start justify-between gap-3 no-print">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight" style={{ color: 'var(--pr-heading)' }}>
            Progress & Analytics
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
            {data ? (
              <>
                <span className="font-mono-tabular">{data.window.label}</span>
                <span> · {activeScopeSummary}</span>
                {data.comparisonWindow && (
                  <span>
                    {' '}
                    · Comparing vs <span className="font-mono-tabular">{data.comparisonWindow.label}</span>
                    {data.comparisonWindow.isPartial ? ' (elapsed)' : ''}
                  </span>
                )}
              </>
            ) : (
              'Authoritative local-first workspace analytics'
            )}
          </p>
        </div>

        {/* Right Controls: Range Presets + Prev/Next + Compare + Targets + Layout + Export */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Date Presets */}
          <div className="pr-segmented" role="group" aria-label="Date range presets">
            {(
              [
                ['today', 'Today'],
                ['week', 'This Week'],
                ['month', 'This Month'],
                ['year', 'This Year'],
                ['all', 'All Time'],
                ['custom', 'Custom'],
              ] as [AnalyticsRangePreset, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className="pr-segmented-btn"
                data-active={range === k}
                onClick={() => handleRangeChange(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          {/* Prev / Next fixed period navigation */}
          {range !== 'all' && range !== 'custom' && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                className="pr-btn px-2 py-1.5 text-xs"
                onClick={() => setPeriodOffset((o) => o - 1)}
                title="Previous period"
                aria-label="Previous period"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                className="pr-btn px-2 py-1.5 text-xs"
                disabled={periodOffset === 0}
                onClick={() => setPeriodOffset(0)}
                title="Jump to current period"
              >
                Now
              </button>
              <button
                type="button"
                className="pr-btn px-2 py-1.5 text-xs"
                onClick={() => setPeriodOffset((o) => o + 1)}
                title="Next period"
                aria-label="Next period"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Targets Button */}
          <button type="button" className="pr-btn text-xs py-1.5 px-2.5" onClick={() => setShowTargetsModal(true)}>
            <Target className="w-3.5 h-3.5" />
            Targets
          </button>

          {/* Customize Layout */}
          {tab === 'overview' && (
            <button
              type="button"
              className="pr-btn text-xs py-1.5 px-2.5"
              onClick={() => setCustomizeMode((v) => !v)}
              style={
                customizeMode
                  ? { borderColor: 'var(--pr-accent)', color: 'var(--pr-accent)' }
                  : undefined
              }
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {customizeMode ? 'Done Layout' : 'Layout'}
            </button>
          )}

          {/* Export / Print Menu */}
          <div className="relative">
            <button
              type="button"
              className="pr-btn-primary text-xs py-1.5 px-3"
              onClick={() => setShowExportMenu((v) => !v)}
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            {showExportMenu && (
              <div
                className="absolute right-0 mt-1.5 w-60 rounded-lg border p-2 z-40 shadow-xl flex flex-col gap-1 text-xs"
                style={{ backgroundColor: 'var(--pr-dropdown-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div className="px-2 py-1 text-[10px] font-semibold uppercase" style={{ color: 'var(--pr-text-muted)' }}>
                  Date-Filtered CSV Tables
                </div>
                {(
                  [
                    ['daily', 'Daily / Bucket Summary CSV'],
                    ['sessions', 'Filtered Sessions CSV'],
                    ['subjects', 'Academic Subjects CSV'],
                    ['projects', 'Projects & Expenses CSV'],
                    ['habits', 'Habits Consistency CSV'],
                    ['tasks', 'Tasks Cohort CSV'],
                    ['revisions', 'Revision Occurrences CSV'],
                  ] as const
                ).map(([tbl, lbl]) => (
                  <button
                    key={tbl}
                    type="button"
                    className="w-full text-left px-2 py-1.5 rounded hover:opacity-80"
                    style={{ color: 'var(--pr-text-primary)' }}
                    onClick={() => void handleCsvDownload(tbl)}
                  >
                    {lbl}
                  </button>
                ))}
                <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
                <div className="px-2 py-1 text-[10px] font-semibold uppercase" style={{ color: 'var(--pr-text-muted)' }}>
                  Printable / PDF Report
                </div>
                <label className="flex items-center gap-2 px-2 py-1 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lightPrintMode}
                    onChange={(e) => setLightPrintMode(e.target.checked)}
                  />
                  <span>Light print paper theme</span>
                </label>
                <button
                  type="button"
                  className="pr-btn text-xs py-1.5 justify-center mt-1"
                  onClick={() => {
                    setShowExportMenu(false);
                    triggerPrintAnalyticsReport(lightPrintMode);
                  }}
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF Report
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Custom Date Inputs & Context-Aware Filter Strip */}
      <div className="shrink-0 pr-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs no-print">
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-muted)' }} />

          {range === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                className="pr-input text-xs py-1 font-mono-tabular"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                aria-label="Custom start date"
              />
              <span style={{ color: 'var(--pr-text-muted)' }}>to</span>
              <input
                type="date"
                className="pr-input text-xs py-1 font-mono-tabular"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                aria-label="Custom end date inclusive"
              />
            </div>
          )}

          <select
            className="pr-input text-xs py-1"
            value={granularity}
            onChange={(e) => setGranularity(e.target.value as AnalyticsGranularity)}
            aria-label="Time bucket granularity"
          >
            <option value="auto">Granularity: Auto</option>
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>

          <select
            className="pr-input text-xs py-1"
            value={compareMode}
            onChange={(e) => handleCompareChange(e.target.value as AnalyticsCompareMode)}
            aria-label="Comparison window mode"
          >
            <option value="elapsed">Compare: Elapsed Comparable</option>
            <option value="full">Compare: Full Prior Period</option>
            <option value="none">Compare: Off</option>
          </select>

          <select
            className="pr-input text-xs py-1"
            value={academicScope}
            disabled={!academicFilterApplicable}
            title={
              academicFilterApplicable
                ? 'Filter by study section / academic track'
                : 'Academic track filter does not apply to this tab'
            }
            onChange={(e) => {
              setAcademicScope(e.target.value as AnalyticsAcademicScope);
              setSubjectId('');
            }}
            aria-label="Academic scope filter"
          >
            <option value="all">Track: All</option>
            {studySections
              .filter((sec) => !sec.archived)
              .map((sec) => (
                <option key={sec.id} value={sec.id}>
                  Track: {sec.name}
                </option>
              ))}
          </select>

          <select
            className="pr-input text-xs py-1 max-w-[160px]"
            value={subjectId}
            disabled={!academicFilterApplicable}
            onChange={(e) => setSubjectId(e.target.value)}
            aria-label="Subject filter"
          >
            <option value="">All Subjects</option>
            {filteredSubjectsForTrack.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            className="pr-input text-xs py-1 max-w-[160px]"
            value={projectId}
            disabled={!projectFilterApplicable}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Project filter"
          >
            <option value="">All Projects</option>
            {projectsList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>

          {tab === 'overview' && (
            <select
              className="pr-input text-xs py-1 max-w-[180px]"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Activity category filter"
            >
              <option value="all">Category: All</option>
              {activityCategories
                .filter((c) => !c.parentId && !c.archived)
                .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          )}
        </div>

        <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={handleResetFilters}>
          <RotateCcw className="w-3 h-3" />
          Reset Filters
        </button>
      </div>

      {/* 8 Module Tabs — strictly non-shrinking with content-driven height so labels & active state never clip */}
      <nav
        className="shrink-0 flex-none flex items-center gap-1.5 overflow-x-auto overflow-y-hidden pr-nav-strip py-1.5 pb-2 border-b no-print"
        style={{ borderColor: 'var(--pr-border)' }}
        role="tablist"
        aria-label="Analytics sections"
        data-testid="analytics-tab-bar"
      >
        {TABS.map((t, idx) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className="pr-segmented-btn shrink-0"
            data-active={tab === t.id}
            data-analytics-tab={t.id}
            onClick={(e) => {
              setTab(t.id);
              e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
            }}
            onFocus={(e) => e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })}
            onKeyDown={(e) => {
              const buttons = Array.from(
                e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || []
              );
              if (buttons.length === 0) return;
              let nextIdx = -1;
              if (e.key === 'ArrowRight') nextIdx = (idx + 1) % buttons.length;
              else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + buttons.length) % buttons.length;
              else if (e.key === 'Home') nextIdx = 0;
              else if (e.key === 'End') nextIdx = buttons.length - 1;
              if (nextIdx >= 0) {
                e.preventDefault();
                const targetTab = TABS[nextIdx];
                setTab(targetTab.id);
                buttons[nextIdx]?.focus();
              }
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* Layout Customize Restore Bar */}
      {customizeMode && tab === 'overview' && (
        <div className="pr-panel-alt px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
          <div className="flex flex-wrap items-center gap-2">
            <span style={{ color: 'var(--pr-text-secondary)' }}>
              Use card arrows/eye buttons to reorder or hide optional charts. The six summary cards remain anchored.
            </span>
            {hiddenWidgets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span style={{ color: 'var(--pr-text-muted)' }}>Hidden:</span>
                {hiddenWidgets.map((hw) => (
                  <button
                    key={hw}
                    type="button"
                    className="pr-btn text-[11px] py-0.5 px-2"
                    onClick={() => handleRestoreWidget(hw)}
                  >
                    + {WIDGET_LABELS[hw] || hw}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="pr-btn text-xs py-1 px-2.5" onClick={handleResetLayout}>
            Reset Default Layout
          </button>
        </div>
      )}

      {/* Live Running Session Banner (explicitly separated or provisional toggle) */}
      {data?.liveSession && (
        <div
          className="pr-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs no-print"
          style={{ borderColor: 'var(--pr-accent-border)' }}
        >
          <div className="flex items-center gap-2">
            <Radio className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
            <span>
              <strong>Active Timer ({data.liveSession.status}):</strong> {data.liveSession.title} ·{' '}
              <span className="font-mono-tabular">{formatDurationShort(data.liveSession.activeSec)}</span>
              {includeLive ? ' (provisional time included in charts — no duplicate DB record written)' : ' (shown separately from completed totals)'}
            </span>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeLive}
              onChange={(e) => setIncludeLive(e.target.checked)}
            />
            <span>Include provisional live time</span>
          </label>
        </div>
      )}

      {/* Manual Overlap Warning Notice */}
      {data && data.overlapWarnings.length > 0 && (
        <div
          className="pr-panel px-3.5 py-2.5 flex items-start gap-2 text-xs"
          style={{ borderColor: 'var(--pr-warning)' }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--pr-warning)' }} />
          <div>
            <strong style={{ color: 'var(--pr-heading)' }}>
              {data.overlapWarnings.length} overlapping session interval
              {data.overlapWarnings.length === 1 ? '' : 's'} detected:
            </strong>{' '}
            <span style={{ color: 'var(--pr-text-secondary)' }}>
              {data.overlapWarnings[0].message}
              {data.overlapWarnings.length > 1 ? ` (+${data.overlapWarnings.length - 1} more)` : ''}
            </span>
          </div>
        </div>
      )}

      {/* Error State (Never confuse failed query or invalid range with zero!) */}
      {errorMsg ? (
        <div className="pr-panel p-6 flex flex-col items-center justify-center text-center gap-3">
          <AlertTriangle className="w-6 h-6" style={{ color: 'var(--pr-error)' }} />
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Could not compute analytics
            </h2>
            <p className="text-xs mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
              {errorMsg}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="pr-btn-primary text-xs" onClick={() => void fetchAnalytics()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
            <button type="button" className="pr-btn text-xs" onClick={handleResetFilters}>
              Reset Filters
            </button>
          </div>
        </div>
      ) : loading && !data ? (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="pr-panel p-4 h-28 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' ? (
            <div className="flex flex-col gap-4">
              {/* Six Authoritative Summary KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                {[
                  {
                    id: 'productive',
                    label: 'Productive Time',
                    value: formatDurationShort(data.overview.productiveSec),
                    sub: includeLive && data.liveSession ? 'Includes provisional live' : 'Study + Practice + Project + Rev',
                    delta: data.overview.deltas.productiveSec,
                    spark: data.overview.sparklines.productiveMin,
                    color: palette.accent,
                    tooltip:
                      'Productive Time = Study + Problem Solving + Project Work + Revision. Each unique session is counted once; paused time excluded.',
                    onClick: () =>
                      setDrilldown({
                        title: 'All Productive Sessions',
                        subtitle: `${data.window.label} · ${activeScopeSummary}`,
                        sessions: data.filteredSessions,
                        sourceModule: 'study-hub',
                        sourceModuleLabel: 'Study Hub',
                      }),
                  },
                  {
                    id: 'study',
                    label: 'Study Time',
                    value: formatDurationShort(data.overview.studySec),
                    sub: 'Focused study sessions',
                    delta: data.overview.deltas.studySec,
                    spark: data.overview.sparklines.studyMin,
                    color: palette.study,
                    tooltip: 'Active time logged under Study (including Skills/Books explicitly categorized as study).',
                    onClick: () =>
                      setDrilldown({
                        title: 'Study Sessions',
                        subtitle: data.window.label,
                        kindFilter: 'study',
                        sessions: data.filteredSessions.filter((s) => s.kind === 'study'),
                        sourceModule: 'study-hub',
                        sourceModuleLabel: 'Study Hub',
                      }),
                  },
                  {
                    id: 'problem_solving',
                    label: 'Problem Solving',
                    value: formatDurationShort(data.overview.problemSolvingSec),
                    sub: `${data.overview.questionsAttempted} attempts`,
                    delta: data.overview.deltas.problemSolvingSec,
                    spark: data.overview.sparklines.problemSolvingMin,
                    color: palette.problemSolving,
                    tooltip: 'Active Problem Solving time and recorded question attempts (no accuracy or score metrics).',
                    onClick: () => setTab('problem_solving'),
                  },
                  {
                    id: 'project',
                    label: 'Project Work',
                    value: formatDurationShort(data.overview.projectSec),
                    sub: 'Active project time',
                    delta: data.overview.deltas.projectSec,
                    spark: data.overview.sparklines.projectMin,
                    color: palette.project,
                    tooltip: 'Active time logged under Project Work sessions.',
                    onClick: () => setTab('projects'),
                  },
                  {
                    id: 'revision',
                    label: 'Revision Time',
                    value: formatDurationShort(data.overview.revisionSec),
                    sub: 'Dedicated revision',
                    delta: data.overview.deltas.revisionSec,
                    spark: data.overview.sparklines.revisionMin,
                    color: palette.revision,
                    tooltip: 'Active Revision time counted separately from general Study Time.',
                    onClick: () => setTab('revision_review'),
                  },
                  {
                    id: 'execution',
                    label: 'Execution Rate',
                    value:
                      data.overview.executionRatePct !== null ? `${data.overview.executionRatePct}%` : 'N/A',
                    sub:
                      data.overview.executionEligible > 0
                        ? `${data.overview.executionCompleted}/${data.overview.executionEligible} due eligible`
                        : 'No eligible due items',
                    delta: data.overview.deltas.executionRatePct,
                    spark: data.overview.sparklines.executionPct.map((pt) => ({
                      label: pt.label,
                      value: pt.value ?? 0,
                    })),
                    color: palette.success,
                    tooltip: data.overview.executionRuleLabel,
                    onClick: () =>
                      setDrilldown({
                        title: 'Planned Activities — Execution Cohort',
                        subtitle: data.overview.executionRuleLabel,
                        sessions: [],
                        activities: data.filteredActivities,
                        sourceModule: 'planner',
                        sourceModuleLabel: 'Daily Planner',
                      }),
                  },
                ].map((kpi) => (
                  <button
                    key={kpi.id}
                    type="button"
                    onClick={kpi.onClick}
                    className="pr-panel pr-card-interactive p-3.5 text-left flex flex-col justify-between gap-2 min-w-0"
                    title={kpi.tooltip}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        {kpi.label}
                      </span>
                      <Info className="w-3 h-3 shrink-0 opacity-60" style={{ color: 'var(--pr-text-muted)' }} />
                    </div>

                    <div className="flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xl font-bold font-mono-tabular leading-tight" style={{ color: 'var(--pr-heading)' }}>
                          {kpi.value}
                        </div>
                        <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--pr-text-muted)' }}>
                          {kpi.sub}
                        </div>
                      </div>

                      {/* Real data mini-sparkline */}
                      {kpi.spark.length > 1 && kpi.spark.some((pt) => pt.value > 0) && (
                        <div className="w-16 h-8 shrink-0">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={kpi.spark}>
                              <Line
                                type="monotone"
                                dataKey="value"
                                stroke={kpi.color}
                                strokeWidth={1.75}
                                dot={false}
                                isAnimationActive={false}
                              />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>

                    {data.comparisonWindow && (
                      <div className="text-[10px] font-mono-tabular truncate" style={{ color: 'var(--pr-text-muted)' }}>
                        vs prior: <span style={{ color: 'var(--pr-text-secondary)' }}>{kpi.delta.label}</span>
                      </div>
                    )}
                  </button>
                ))}
              </div>

              {/* Responsive 12-col Overview Chart Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {visibleWidgets.map((wid, idx) => renderOverviewWidget(wid, idx, visibleWidgets.length))}
              </div>

              {/* Detailed Source Records Preview Table */}
              <section className="pr-panel p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Recorded Sessions in Period ({data.filteredSessions.length})
                    </h3>
                    <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                      {data.window.label} · {activeScopeSummary}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="pr-btn text-xs py-1 px-2.5 no-print"
                    onClick={() =>
                      setDrilldown({
                        title: 'All Filtered Sessions',
                        subtitle: `${data.window.label} · Inline edit or delete updates charts immediately`,
                        sessions: data.filteredSessions,
                        sourceModule: 'study-hub',
                        sourceModuleLabel: 'Study Hub',
                      })
                    }
                  >
                    Open Full Session Inspector
                  </button>
                </div>

                {data.filteredSessions.length === 0 ? (
                  <p className="text-xs py-4 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                    No sessions match the active date range and filters.
                  </p>
                ) : (
                  <div className="overflow-x-auto max-h-80">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                          <th className="py-2 pr-3">Date</th>
                          <th className="py-2 pr-3">Category</th>
                          <th className="py-2 pr-3">Subject / Title</th>
                          <th className="py-2 pr-3">Topic</th>
                          <th className="py-2 pr-3 text-right">Duration</th>
                          <th className="py-2 pr-3 text-right">Attempts</th>
                          <th className="py-2">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                        {data.filteredSessions.slice(0, 30).map((s) => {
                          const cat = s.activityCategoryId
                            ? activityCategories.find((c) => c.id === s.activityCategoryId)
                            : null;
                          const catColor = s.activityCategoryColor || cat?.color || palette.accent;
                          const catIcon = s.activityCategoryIcon || cat?.icon || 'clock';
                          const catLabel = s.activityCategoryName || cat?.name || s.kind.replace('_', ' ');
                          return (
                            <tr key={s.id}>
                              <td className="py-2 pr-3 font-mono-tabular">{s.date}</td>
                              <td className="py-2 pr-3">
                                <span className="inline-flex items-center gap-1.5">
                                  <ActivityCategoryIcon icon={catIcon} color={catColor} className="w-3 h-3 shrink-0" />
                                  <span>{catLabel}</span>
                                </span>
                                {s.activitySubcategoryName && (
                                  <span className="text-[11px] ml-1" style={{ color: 'var(--pr-text-muted)' }}>
                                    › {s.activitySubcategoryName}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3 font-medium">{s.subjectName || 'Focused Session'}</td>
                              <td className="py-2 pr-3" style={{ color: 'var(--pr-text-secondary)' }}>
                                {s.topicName || '—'}
                              </td>
                              <td className="py-2 pr-3 text-right font-mono-tabular font-semibold">
                                {formatDurationShort(s.durationSec)}
                              </td>
                              <td className="py-2 pr-3 text-right font-mono-tabular">
                                {s.questionsAttempted !== null ? s.questionsAttempted : '—'}
                              </td>
                              <td className="py-2" style={{ color: 'var(--pr-text-muted)' }}>
                                {s.isManual ? 'Manual' : 'Timer'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : (
            <AnalyticsDetailTabs
              tab={tab}
              data={data}
              palette={palette}
              onNavigate={navigate}
              onOpenDrilldown={setDrilldown}
              onToast={toast}
            />
          )}
        </>
      ) : null}

      {/* Targets Manager Modal */}
      {showTargetsModal && (
        <TargetsManagerModal
          targets={allTargets}
          subjects={subjectsList}
          projects={projectsList}
          onClose={() => setShowTargetsModal(false)}
          onChanged={() => {
            bumpDataRevision();
            void fetchAnalytics();
          }}
          onToast={toast}
        />
      )}

      {/* Real Source-Record Drilldown Drawer */}
      {drilldown && (
        <AnalyticsDrilldownDrawer
          context={drilldown}
          onClose={() => setDrilldown(null)}
          onNavigate={navigate}
          onDataMutated={() => {
            bumpDataRevision();
            void fetchAnalytics();
          }}
          onToast={toast}
        />
      )}
    </div>
  );
};
