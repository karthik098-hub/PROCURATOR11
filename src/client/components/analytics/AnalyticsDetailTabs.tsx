import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink, ArrowUpDown, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import type { AnalyticsDashboardPayload } from '../../../shared/analyticsTypes';
import type { ModuleId } from '../../../shared/types';
import type { ChartPalette } from '../../utils/chartExport';
import { useProcurator } from '../../context/ProcuratorContext';
import { formatCurrencyMinor, formatDurationShort } from '../../utils/chartExport';
import { ChartCard } from './ChartCard';
import type { DrilldownContext } from './AnalyticsDrilldownDrawer';

interface DetailTabsProps {
  tab:
    | 'academics'
    | 'problem_solving'
    | 'projects'
    | 'skills_books'
    | 'habits_tasks'
    | 'future_plans'
    | 'revision_review';
  data: AnalyticsDashboardPayload;
  palette: ChartPalette;
  onNavigate: (moduleId: ModuleId, opts?: { entityId?: string | null }) => void;
  onOpenDrilldown: (ctx: DrilldownContext) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

const tooltipStyle = (palette: ChartPalette): React.CSSProperties => ({
  backgroundColor: palette.panelBg,
  border: `1px solid ${palette.border}`,
  borderRadius: 8,
  fontSize: 12,
  color: palette.textPrimary,
});

export const AnalyticsDetailTabs: React.FC<DetailTabsProps> = ({
  tab,
  data,
  palette,
  onNavigate,
  onOpenDrilldown,
  onToast,
}) => {
  const { studySections } = useProcurator();
  const [acadSort, setAcadSort] = useState<'time' | 'progress' | 'name'>('time');
  const [selectedSnapshotUnitId, setSelectedSnapshotUnitId] = useState<string>('all');

  const sortedSubjects = useMemo(() => {
    const arr = [...data.academics.subjects];
    if (acadSort === 'time') arr.sort((a, b) => b.totalSec - a.totalSec || a.name.localeCompare(b.name));
    else if (acadSort === 'progress') {
      arr.sort((a, b) => (b.progressPct ?? -1) - (a.progressPct ?? -1) || a.name.localeCompare(b.name));
    } else {
      arr.sort((a, b) => a.name.localeCompare(b.name));
    }
    return arr;
  }, [data.academics.subjects, acadSort]);

  const rangeLabel = data.window.label;
  const scopeLabel =
    data.filters.academicScope === 'all'
      ? 'All tracks'
      : studySections.find(
          (s) => s.id === data.filters.academicScope || s.internalKey === data.filters.academicScope
        )?.name || data.filters.academicScope;

  // =========================================================================
  // TAB 2: ACADEMICS (§6)
  // =========================================================================
  if (tab === 'academics') {
    const acad = data.academics;
    const progressBarData = sortedSubjects.map((s) => ({
      id: s.id,
      name: s.name.length > 20 ? `${s.name.slice(0, 19)}…` : s.name,
      fullName: s.name,
      progress: s.progressPct,
      assessedUnits: s.assessedUnits,
      totalUnits: s.totalUnits,
    }));

    const timeBarData = sortedSubjects
      .filter((s) => s.totalSec > 0 || sortedSubjects.length <= 12)
      .slice(0, 14)
      .map((s) => ({
        id: s.id,
        name: s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name,
        fullName: s.name,
        Study: Math.round(s.studySec / 60),
        Practice: Math.round(s.practiceSec / 60),
        Revision: Math.round(s.revisionSec / 60),
      }));

    const snapshotUnits = Array.from(
      new Map(acad.snapshots.map((sn) => [sn.entityId, sn.entityLabel])).entries()
    );
    const filteredSnaps = acad.snapshots
      .filter((sn) => selectedSnapshotUnitId === 'all' || sn.entityId === selectedSnapshotUnitId)
      .map((sn) => ({
        recordedAt: sn.recordedAt.slice(0, 16).replace('T', ' '),
        label: sn.entityLabel,
        progress: Number(sn.newValue),
        previous: sn.previousValue !== null ? Number(sn.previousValue) : null,
      }));

    return (
      <div className="flex flex-col gap-4">
        {/* Academics Summary Strip */}
        <div className="pr-panel p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <span style={{ color: 'var(--pr-text-muted)' }}>Mean Assessed Progress: </span>
              <strong className="font-mono-tabular text-sm" style={{ color: 'var(--pr-heading)' }}>
                {acad.overallProgressPct !== null ? `${acad.overallProgressPct}%` : 'Not assessed'}
              </strong>
            </div>
            <span style={{ color: 'var(--pr-text-muted)' }}>·</span>
            <div className="font-mono-tabular">
              <span style={{ color: 'var(--pr-text-muted)' }}>Assessed Units: </span>
              <strong style={{ color: 'var(--pr-text-primary)' }}>
                {acad.assessedUnitCount}/{acad.totalUnitCount}
              </strong>
              {acad.unassessedUnitCount > 0 && (
                <span style={{ color: 'var(--pr-text-muted)' }}> ({acad.unassessedUnitCount} unassessed)</span>
              )}
            </div>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            {acad.weightingLabel} Current state displayed.
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Subject Manual Progress Horizontal Bar Chart */}
          <ChartCard
            title="Subject Coverage / Recorded Progress"
            subtitle="Current manual unit progress · Unassessed excluded"
            rangeLabel="Current state"
            scopeLabel={scopeLabel}
            empty={progressBarData.every((d) => d.progress === null)}
            emptyMessage="No units have been assessed yet. Update unit progress in Study Hub to populate this chart."
            exportFilename="academics-subject-progress"
            onToast={onToast}
            tableView={
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr style={{ color: 'var(--pr-text-muted)' }}>
                    <th className="py-1.5 pr-3">Subject</th>
                    <th className="py-1.5 pr-3">Progress</th>
                    <th className="py-1.5">Assessed Units</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                  {sortedSubjects.map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 pr-3">{s.name}</td>
                      <td className="py-1.5 pr-3 font-mono-tabular">
                        {s.progressPct !== null ? `${s.progressPct}%` : 'Not assessed'}
                      </td>
                      <td className="py-1.5 font-mono-tabular">
                        {s.assessedUnits}/{s.totalUnits}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          >
            <ResponsiveContainer width="100%" height={Math.max(240, Math.min(420, progressBarData.filter((d) => d.progress !== null).length * 34 + 40))}>
              <BarChart
                data={progressBarData.filter((d) => d.progress !== null)}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} horizontal={false} />
                <XAxis type="number" domain={[0, 100]} unit="%" stroke={palette.axisText} fontSize={11} />
                <YAxis type="category" dataKey="name" width={130} stroke={palette.axisText} fontSize={11} />
                <Tooltip
                  contentStyle={tooltipStyle(palette)}
                  formatter={(v: unknown) => [`${v}%`, 'Mean assessed progress']}
                />
                <Bar dataKey="progress" fill={palette.study} radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Subject-wise Stacked Time */}
          <ChartCard
            title="Subject Time Breakdown (Study · Practice · Revision)"
            subtitle="Active minutes in selected period"
            rangeLabel={rangeLabel}
            scopeLabel={scopeLabel}
            empty={timeBarData.every((d) => d.Study + d.Practice + d.Revision === 0)}
            emptyMessage="No academic sessions logged in this period."
            exportFilename="academics-subject-time"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={timeBarData} margin={{ top: 8, right: 12, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="name" stroke={palette.axisText} fontSize={10} angle={-18} textAnchor="end" height={45} />
                <YAxis stroke={palette.axisText} fontSize={11} unit="m" />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Study" stackId="a" fill={palette.study} />
                <Bar dataKey="Practice" stackId="a" fill={palette.problemSolving} />
                <Bar dataKey="Revision" stackId="a" fill={palette.revision} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Subject × Unit Progress Matrix */}
        <ChartCard
          title="Subject × Unit Progress Matrix"
          subtitle="Click any unit cell to open Study Hub · Missing assessments labeled explicitly"
          rangeLabel="Current state"
          scopeLabel={scopeLabel}
          empty={sortedSubjects.length === 0}
          emptyMessage="No subjects found for this academic track."
          exportFilename="academics-unit-matrix"
          onToast={onToast}
        >
          <div className="flex flex-col gap-3 overflow-x-auto">
            {sortedSubjects.map((sub) => (
              <div key={sub.id} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    className="font-medium hover:underline text-left flex items-center gap-1.5"
                    style={{ color: 'var(--pr-text-primary)' }}
                    onClick={() => onNavigate('study-hub', { entityId: sub.id })}
                  >
                    <span>{sub.name}</span>
                    {sub.code && (
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        ({sub.code})
                      </span>
                    )}
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </button>
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {sub.progressPct !== null ? `${sub.progressPct}% mean` : 'Not assessed'} · {sub.assessedUnits}/
                    {sub.totalUnits} assessed
                  </span>
                </div>
                {sub.units.length === 0 ? (
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    No units added to this subject yet.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {sub.units.map((u) => {
                      const pct = u.progress;
                      const bg =
                        pct === null
                          ? 'var(--pr-panel-alt-bg)'
                          : pct >= 80
                          ? `color-mix(in srgb, ${palette.success} 22%, var(--pr-panel-bg))`
                          : pct >= 40
                          ? `color-mix(in srgb, ${palette.study} 22%, var(--pr-panel-bg))`
                          : `color-mix(in srgb, ${palette.warning} 22%, var(--pr-panel-bg))`;
                      const border =
                        pct === null
                          ? 'var(--pr-border)'
                          : pct >= 80
                          ? palette.success
                          : pct >= 40
                          ? palette.study
                          : palette.warning;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => onNavigate('study-hub', { entityId: sub.id })}
                          className="px-2.5 py-1.5 rounded-md border text-left transition-opacity hover:opacity-85"
                          style={{ backgroundColor: bg, borderColor: border, minWidth: 118 }}
                          title={`${sub.name} — ${u.title}: ${pct !== null ? `${pct}%` : 'Not assessed'}`}
                        >
                          <div className="text-[11px] font-medium truncate max-w-[160px]" style={{ color: 'var(--pr-text-primary)' }}>
                            {u.title}
                          </div>
                          <div className="text-[10px] font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                            {pct !== null ? `${pct}%` : 'Not assessed'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </ChartCard>

        {/* Subject Time Trend + Prospective Snapshot History */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard
            title="Academic Time Trend"
            subtitle="Active minutes per bucket"
            rangeLabel={rangeLabel}
            scopeLabel={scopeLabel}
            empty={acad.timeTrend.every((t) => t.studyMin + t.practiceMin + t.revisionMin === 0)}
            exportFilename="academics-time-trend"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={acad.timeTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} unit="m" />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="studyMin" name="Study (m)" stroke={palette.study} strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="practiceMin" name="Practice (m)" stroke={palette.problemSolving} strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="revisionMin" name="Revision (m)" stroke={palette.revision} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title="Recorded Unit Progress Snapshots"
            subtitle="Prospective step history · No pre-update interpolation"
            rangeLabel="Recorded timestamps"
            scopeLabel={scopeLabel}
            headerRight={
              snapshotUnits.length > 0 ? (
                <select
                  className="pr-input text-[11px] py-1 px-2"
                  value={selectedSnapshotUnitId}
                  onChange={(e) => setSelectedSnapshotUnitId(e.target.value)}
                  aria-label="Filter snapshots by unit"
                >
                  <option value="all">All units ({acad.snapshots.length})</option>
                  {snapshotUnits.map(([id, lbl]) => (
                    <option key={id} value={id}>
                      {lbl}
                    </option>
                  ))}
                </select>
              ) : null
            }
            empty={filteredSnaps.length === 0}
            emptyMessage="No progress snapshot history recorded yet. Updates to unit progress in Study Hub will append real timestamped snapshots here."
            exportFilename="academics-progress-snapshots"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={filteredSnaps} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="recordedAt" stroke={palette.axisText} fontSize={10} />
                <YAxis domain={[0, 100]} stroke={palette.axisText} fontSize={11} unit="%" />
                <Tooltip
                  contentStyle={tooltipStyle(palette)}
                  formatter={(v: unknown) => [`${v}%`, 'Recorded progress']}
                />
                <Line
                  type="stepAfter"
                  dataKey="progress"
                  name="Progress %"
                  stroke={palette.accent}
                  strokeWidth={2}
                  dot={{ r: 3.5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Sortable Subject Performance Table */}
        <section className="pr-panel p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Subject Performance Table
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                {rangeLabel} · {scopeLabel}
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs no-print">
              <ArrowUpDown className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-muted)' }} />
              {(['time', 'progress', 'name'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className="pr-segmented-btn"
                  data-active={acadSort === k}
                  onClick={() => setAcadSort(k)}
                >
                  Sort by {k}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Track</th>
                  <th className="py-2 pr-3 text-right">Study</th>
                  <th className="py-2 pr-3 text-right">Practice</th>
                  <th className="py-2 pr-3 text-right">Revision</th>
                  <th className="py-2 pr-3 text-right">Total</th>
                  <th className="py-2 pr-3 text-right">Attempts</th>
                  <th className="py-2 text-right">Recorded Progress</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                {sortedSubjects.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 font-medium">
                      <button
                        type="button"
                        className="hover:underline text-left"
                        style={{ color: 'var(--pr-text-primary)' }}
                        onClick={() =>
                          onOpenDrilldown({
                            title: s.name,
                            subtitle: `${rangeLabel} · Academic subject sessions`,
                            sessions: data.filteredSessions.filter((sess) => sess.subjectId === s.id),
                            sourceModule: 'study-hub',
                            sourceModuleLabel: 'Study Hub',
                          })
                        }
                      >
                        {s.name}
                      </button>
                    </td>
                    <td className="py-2 pr-3 capitalize" style={{ color: 'var(--pr-text-muted)' }}>
                      {s.scope === 'semester' && s.semesterNumber ? `Sem ${s.semesterNumber}` : s.scope.toUpperCase()}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-tabular">{formatDurationShort(s.studySec)}</td>
                    <td className="py-2 pr-3 text-right font-mono-tabular">{formatDurationShort(s.practiceSec)}</td>
                    <td className="py-2 pr-3 text-right font-mono-tabular">{formatDurationShort(s.revisionSec)}</td>
                    <td className="py-2 pr-3 text-right font-mono-tabular font-semibold">
                      {formatDurationShort(s.totalSec)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-tabular">{s.questionsAttempted}</td>
                    <td className="py-2 text-right font-mono-tabular">
                      {s.progressPct !== null ? `${s.progressPct}%` : 'Not assessed'}{' '}
                      <span style={{ color: 'var(--pr-text-muted)' }}>
                        ({s.assessedUnits}/{s.totalUnits})
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  // =========================================================================
  // TAB 3: PROBLEM SOLVING (§7 — ATTEMPTS ONLY, ZERO ACCURACY/SCORE)
  // =========================================================================
  if (tab === 'problem_solving') {
    const ps = data.problemSolving;
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="pr-panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Total Questions Attempted
            </div>
            <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-heading)' }}>
              {ps.totalAttempts}
            </div>
            <div className="text-[10px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
              Recorded attempts (not unique IDs)
            </div>
          </div>
          <div className="pr-panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Practice Sessions
            </div>
            <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-heading)' }}>
              {ps.sessionCount}
            </div>
            <div className="text-[10px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
              Includes 0-attempt sessions if logged
            </div>
          </div>
          <div className="pr-panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Active Practice Duration
            </div>
            <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-heading)' }}>
              {formatDurationShort(ps.totalDurationSec)}
            </div>
            <div className="text-[10px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
              Excludes paused time
            </div>
          </div>
          <div className="pr-panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Pace (Attempts / Active Hour)
            </div>
            <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-heading)' }}>
              {ps.attemptsPerActiveHour !== null ? `${ps.attemptsPerActiveHour}/h` : 'N/A'}
            </div>
            <div className="text-[10px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
              Volume rate only · No accuracy/score
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard
            title="Questions Attempted per Period"
            subtitle="Recorded problem-solving volume"
            rangeLabel={rangeLabel}
            scopeLabel={scopeLabel}
            empty={ps.totalAttempts === 0}
            emptyMessage="No problem-solving attempts recorded in this period."
            exportFilename="problem-solving-attempts"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={ps.byBucket} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Bar dataKey="attempts" name="Questions Attempted" fill={palette.problemSolving} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title="Cumulative Questions Attempted"
            subtitle={`Origin: ${data.window.startDate} (0)`}
            rangeLabel={rangeLabel}
            scopeLabel={scopeLabel}
            empty={ps.totalAttempts === 0}
            exportFilename="problem-solving-cumulative"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={ps.byBucket} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Line
                  type="monotone"
                  dataKey="cumulativeAttempts"
                  name="Cumulative Attempts"
                  stroke={palette.problemSolving}
                  strokeWidth={2.2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        <ChartCard
          title="Topic-Wise Questions Attempted"
          subtitle="Click a topic to inspect its sessions"
          rangeLabel={rangeLabel}
          scopeLabel={scopeLabel}
          empty={ps.byTopic.length === 0}
          emptyMessage="No practice topics logged in this period."
          exportFilename="problem-solving-topics"
          onToast={onToast}
        >
          <ResponsiveContainer width="100%" height={Math.max(220, Math.min(380, ps.byTopic.slice(0, 12).length * 32 + 30))}>
            <BarChart data={ps.byTopic.slice(0, 12)} layout="vertical" margin={{ top: 4, right: 24, left: 10, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} horizontal={false} />
              <XAxis type="number" stroke={palette.axisText} fontSize={11} allowDecimals={false} />
              <YAxis type="category" dataKey="topicName" width={140} stroke={palette.axisText} fontSize={11} />
              <Tooltip contentStyle={tooltipStyle(palette)} />
              <Bar dataKey="attempts" name="Attempts" fill={palette.problemSolving} radius={[0, 4, 4, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Session List */}
        <section className="pr-panel p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Practice Sessions ({ps.sessions.length})
            </h3>
            <button
              type="button"
              className="pr-btn text-xs py-1 px-2.5 no-print"
              onClick={() =>
                onOpenDrilldown({
                  title: 'Problem Solving Sessions',
                  subtitle: `${rangeLabel} · Edit or inspect practice entries`,
                  sessions: ps.sessions,
                  sourceModule: 'study-hub',
                  sourceModuleLabel: 'Study Hub',
                })
              }
            >
              Manage / Edit Sessions
            </button>
          </div>
          {ps.sessions.length === 0 ? (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--pr-text-muted)' }}>
              No problem-solving sessions recorded in this period.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Topic</th>
                    <th className="py-2 pr-3 text-right">Duration</th>
                    <th className="py-2 pr-3 text-right">Attempts</th>
                    <th className="py-2">Entry</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                  {ps.sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 pr-3 font-mono-tabular">{s.date}</td>
                      <td className="py-2 pr-3">{s.subjectName || 'General'}</td>
                      <td className="py-2 pr-3">{s.topicName || '—'}</td>
                      <td className="py-2 pr-3 text-right font-mono-tabular">{formatDurationShort(s.durationSec)}</td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-semibold">
                        {s.questionsAttempted ?? 0}
                      </td>
                      <td className="py-2" style={{ color: 'var(--pr-text-muted)' }}>
                        {s.isManual ? 'Manual' : 'Timer'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  // =========================================================================
  // TAB 4: PROJECTS (§8 — EXACT 5 STATUSES, MILESTONES, PAISE EXPENSES)
  // =========================================================================
  if (tab === 'projects') {
    const prj = data.projects;
    const statusColor: Record<string, string> = {
      'Yet to Start': palette.statusYet,
      'In Progress': palette.statusProgress,
      'On Hold': palette.statusHold,
      Completed: palette.statusCompleted,
      Dropped: palette.statusDropped,
    };

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Status Distribution (Always includes all 5 exact statuses) */}
          <ChartCard
            title="Project Status Distribution"
            subtitle="Current project state · All 5 statuses represented"
            rangeLabel="Current state"
            scopeLabel={data.filters.projectId ? 'Single project' : 'All projects'}
            exportFilename="projects-status-distribution"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={prj.statusCounts} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="status" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Bar dataKey="count" name="Projects" radius={[4, 4, 0, 0]}>
                  {prj.statusCounts.map((entry) => (
                    <Cell key={entry.status} fill={statusColor[entry.status] || palette.project} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Project Work Time */}
          <ChartCard
            title="Logged Project Work Time"
            subtitle="Active project session minutes"
            rangeLabel={rangeLabel}
            empty={prj.workTimeByProject.every((w) => w.minutes === 0)}
            emptyMessage="No project work sessions logged in this period."
            exportFilename="projects-work-time"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <BarChart
                data={prj.workTimeByProject.filter((w) => w.minutes > 0).slice(0, 10)}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} horizontal={false} />
                <XAxis type="number" stroke={palette.axisText} fontSize={11} unit="m" />
                <YAxis type="category" dataKey="title" width={130} stroke={palette.axisText} fontSize={11} />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Bar dataKey="minutes" name="Minutes" fill={palette.project} radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Milestone Completion Bars */}
          <ChartCard
            title="Project Milestone Completion"
            subtitle="Completed / Total recorded milestones"
            rangeLabel="Current state"
            empty={prj.milestonesByProject.length === 0}
            emptyMessage="No projects created yet."
            exportFilename="projects-milestones"
            onToast={onToast}
          >
            <div className="flex flex-col gap-3">
              {prj.milestonesByProject.map((p) => (
                <div key={p.projectId} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <button
                      type="button"
                      className="font-medium hover:underline truncate text-left"
                      style={{ color: 'var(--pr-text-primary)' }}
                      onClick={() => onNavigate('projects', { entityId: p.projectId })}
                    >
                      {p.title}
                    </button>
                    <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      {p.total > 0 ? `${p.completed}/${p.total} (${p.pct}%)` : 'No milestones'} · {p.status}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${p.pct ?? 0}%`,
                        backgroundColor: statusColor[p.status] || palette.project,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </ChartCard>

          {/* Project Expenses from Authoritative Financial Transactions */}
          <ChartCard
            title={`Project Expenses (${data.currency})`}
            subtitle={`Total: ${formatCurrencyMinor(prj.totalExpensePaise, data.currency)} · From Money Manager ledger`}
            rangeLabel={rangeLabel}
            empty={prj.expensesByProject.length === 0}
            emptyMessage="No project-linked expense transactions recorded in this period."
            exportFilename="projects-expenses"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <BarChart
                data={prj.expensesByProject.map((e) => ({
                  title: e.title,
                  amount: Number((e.totalPaise / 100).toFixed(2)),
                  txCount: e.txCount,
                }))}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} horizontal={false} />
                <XAxis type="number" stroke={palette.axisText} fontSize={11} />
                <YAxis type="category" dataKey="title" width={130} stroke={palette.axisText} fontSize={11} />
                <Tooltip
                  contentStyle={tooltipStyle(palette)}
                  formatter={(v: unknown) => [formatCurrencyMinor(Math.round(Number(v) * 100), data.currency), 'Expenses']}
                />
                <Bar dataKey="amount" name="Expenses" fill={palette.warning} radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Milestone Timeline */}
        <section className="pr-panel p-4 flex flex-col gap-2">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Milestone Due & Completion Timeline
          </h3>
          {prj.milestoneTimeline.length === 0 ? (
            <p className="text-xs py-3" style={{ color: 'var(--pr-text-muted)' }}>
              No project milestones recorded yet.
            </p>
          ) : (
            <div className="divide-y text-xs" style={{ borderColor: 'var(--pr-divider)' }}>
              {prj.milestoneTimeline.slice(0, 20).map((m) => (
                <div key={m.milestoneId} className="py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {m.completed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-success)' }} />
                    ) : m.overdue ? (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-error)' }} />
                    ) : (
                      <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
                    )}
                    <span className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                      {m.milestoneTitle}
                    </span>
                    <span className="text-[11px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                      · {m.projectTitle}
                    </span>
                  </div>
                  <span
                    className="font-mono-tabular text-[11px] shrink-0"
                    style={{ color: m.overdue ? 'var(--pr-error)' : 'var(--pr-text-muted)' }}
                  >
                    {m.dueDate || 'No due date'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // =========================================================================
  // TAB 5: SKILLS & BOOKS (§10)
  // =========================================================================
  if (tab === 'skills_books') {
    const sb = data.skillsBooks;
    const pageHistoryData = sb.pageSnapshots.map((sn) => ({
      at: sn.recordedAt.slice(0, 16).replace('T', ' '),
      label: sn.entityLabel,
      page: Number(sn.newValue),
      prev: sn.previousValue !== null ? Number(sn.previousValue) : null,
    }));

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard
            title="Skill Roadmap Progress"
            subtitle="Manual roadmap checklist completion"
            rangeLabel="Current state"
            empty={sb.skills.length === 0}
            emptyMessage="No skills or courses added in Skills & Books yet."
            exportFilename="skills-roadmap"
            onToast={onToast}
          >
            <div className="flex flex-col gap-3">
              {sb.skills.map((sk) => (
                <div key={sk.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <button
                      type="button"
                      className="font-medium hover:underline truncate text-left"
                      style={{ color: 'var(--pr-text-primary)' }}
                      onClick={() => onNavigate('other-skills', { entityId: sk.id })}
                    >
                      {sk.title}
                    </button>
                    <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      {sk.roadmapTotal > 0 ? `${sk.roadmapDone}/${sk.roadmapTotal} (${sk.roadmapPct}%)` : 'No roadmap'} ·{' '}
                      {formatDurationShort(sk.loggedSec)}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${sk.roadmapPct ?? 0}%`, backgroundColor: palette.study }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </ChartCard>

          <ChartCard
            title="Skill & Course Time Trend"
            subtitle="Counted once in cross-module totals"
            rangeLabel={rangeLabel}
            empty={sb.skillTimeTrend.every((x) => x.minutes === 0)}
            emptyMessage="No learning item sessions logged in this period."
            exportFilename="skills-time-trend"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={sb.skillTimeTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} unit="m" />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Line type="monotone" dataKey="minutes" name="Minutes" stroke={palette.study} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Books Reading Progress */}
          <ChartCard
            title="Books Reading Progress"
            subtitle="Current page / Total pages · N/A when total unknown"
            rangeLabel="Current state"
            empty={sb.books.length === 0}
            emptyMessage="No books tracked yet. Add books in Skills & Books."
            exportFilename="books-reading-progress"
            onToast={onToast}
          >
            <div className="flex flex-col gap-3">
              {sb.books.map((bk) => (
                <div key={bk.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <button
                      type="button"
                      className="font-medium hover:underline truncate text-left"
                      style={{ color: 'var(--pr-text-primary)' }}
                      onClick={() => onNavigate('other-skills', { entityId: bk.id })}
                    >
                      {bk.title}
                      {bk.author ? (
                        <span style={{ color: 'var(--pr-text-muted)' }}> · {bk.author}</span>
                      ) : null}
                    </button>
                    <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      {bk.totalPages !== null
                        ? `p. ${bk.currentPage} / ${bk.totalPages} (${bk.readingPct}%)`
                        : `p. ${bk.currentPage} / Unknown (N/A)`}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${bk.readingPct ?? 0}%`, backgroundColor: palette.revision }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </ChartCard>

          {/* Book Page-Position Change History */}
          <ChartCard
            title="Book Page-Position Change History"
            subtitle="Recorded page position updates (step series)"
            rangeLabel="Recorded timestamps"
            empty={pageHistoryData.length === 0}
            emptyMessage="No page updates recorded yet. Updating current page on a book appends a timestamped entry."
            exportFilename="books-page-history"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={pageHistoryData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="at" stroke={palette.axisText} fontSize={10} />
                <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle(palette)} formatter={(v: unknown) => [`Page ${v}`, 'Page position']} />
                <Line type="stepAfter" dataKey="page" name="Page position" stroke={palette.revision} strokeWidth={2} dot={{ r: 3.5 }} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </div>
    );
  }

  // =========================================================================
  // TAB 6: HABITS & TASKS (§9 — STRICT ELIGIBILITY & SEPARATE TASK COHORT)
  // =========================================================================
  if (tab === 'habits_tasks') {
    const ht = data.habitsTasks;
    return (
      <div className="flex flex-col gap-4">
        {/* Habit Consistency Summary */}
        <div className="pr-panel p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
            <span>
              <span style={{ color: 'var(--pr-text-muted)' }}>Habit Consistency: </span>
              <strong className="text-sm" style={{ color: 'var(--pr-heading)' }}>
                {ht.habits.overallRatePct !== null ? `${ht.habits.overallRatePct}%` : 'N/A'}
              </strong>
            </span>
            <span style={{ color: 'var(--pr-text-muted)' }}>·</span>
            <span>
              {ht.habits.completedEligibleCells}/{ht.habits.totalEligibleCells} eligible occurrences
            </span>
          </div>
          <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            {ht.habits.streakRuleLabel}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per-Habit Completion Bar + Streaks */}
          <ChartCard
            title="Per-Habit Completion & Eligible Streaks"
            subtitle="Respects creation/start/end date, recurrence, and paused status"
            rangeLabel={rangeLabel}
            empty={ht.habits.perHabit.length === 0}
            emptyMessage="No active habits configured."
            exportFilename="habits-per-habit"
            onToast={onToast}
          >
            <div className="flex flex-col gap-3">
              {ht.habits.perHabit.map((h) => (
                <div key={h.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                      {h.name}{' '}
                      <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        · {h.recurrenceLabel}
                      </span>
                    </span>
                    <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      {h.ratePct !== null ? `${h.completed}/${h.eligible} (${h.ratePct}%)` : 'N/A'} · Streak{' '}
                      {h.currentStreak}d (best {h.longestStreak}d)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${h.ratePct ?? 0}%`, backgroundColor: palette.success }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </ChartCard>

          {/* 7-Day Weekly Habit Matrix */}
          <ChartCard
            title="7-Day Weekly Habit Matrix"
            subtitle="Color + symbol accessible grid"
            rangeLabel={`${ht.habits.weeklyMatrixDates[0] || ''} – ${ht.habits.weeklyMatrixDates[ht.habits.weeklyMatrixDates.length - 1] || ''}`}
            empty={ht.habits.weeklyMatrix.length === 0}
            exportFilename="habits-weekly-matrix"
            onToast={onToast}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr style={{ color: 'var(--pr-text-muted)' }}>
                    <th className="py-1.5 pr-2 text-left">Habit</th>
                    {ht.habits.weeklyMatrixDates.map((d) => (
                      <th key={d} className="py-1.5 px-1 text-center font-mono-tabular text-[10px]">
                        {d.slice(5)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--pr-divider)' }}>
                  {ht.habits.weeklyMatrix.map((row) => (
                    <tr key={row.habitId}>
                      <td className="py-2 pr-2 font-medium truncate max-w-[140px]">{row.name}</td>
                      {row.cells.map((c) => (
                        <td key={c.date} className="py-1.5 px-1 text-center">
                          <span
                            className="inline-flex items-center justify-center w-6 h-6 rounded text-[10px] font-mono-tabular border"
                            title={`${row.name} · ${c.date}: ${c.status}`}
                            style={{
                              backgroundColor:
                                c.status === 'done'
                                  ? `color-mix(in srgb, ${palette.success} 28%, var(--pr-panel-bg))`
                                  : c.status === 'missed'
                                  ? `color-mix(in srgb, ${palette.error} 14%, var(--pr-panel-bg))`
                                  : 'transparent',
                              borderColor:
                                c.status === 'done'
                                  ? palette.success
                                  : c.status === 'missed'
                                  ? palette.border
                                  : 'var(--pr-divider)',
                              color:
                                c.status === 'done'
                                  ? palette.success
                                  : c.status === 'missed'
                                  ? palette.textSecondary
                                  : palette.textMuted,
                            }}
                          >
                            {c.status === 'done' ? '✓' : c.status === 'missed' ? '·' : '—'}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ChartCard>

          {/* Monthly Habit Calendar Heatmap */}
          <ChartCard
            title="Monthly Habit Consistency Grid"
            subtitle="Daily eligible completion rate"
            rangeLabel={ht.habits.monthlyHeatmap[0]?.date.slice(0, 7) || ''}
            empty={ht.habits.monthlyHeatmap.length === 0}
            exportFilename="habits-monthly-grid"
            onToast={onToast}
          >
            <div className="grid grid-cols-7 gap-1.5">
              {ht.habits.monthlyHeatmap.map((d) => {
                const bg =
                  d.isFuture || d.ratePct === null
                    ? 'var(--pr-panel-alt-bg)'
                    : d.ratePct >= 80
                    ? `color-mix(in srgb, ${palette.success} 45%, var(--pr-panel-bg))`
                    : d.ratePct > 0
                    ? `color-mix(in srgb, ${palette.success} 22%, var(--pr-panel-bg))`
                    : 'var(--pr-panel-alt-bg)';
                return (
                  <div
                    key={d.date}
                    className="rounded p-1.5 border text-center"
                    style={{
                      backgroundColor: bg,
                      borderColor: 'var(--pr-border)',
                      opacity: d.isFuture ? 0.45 : 1,
                    }}
                    title={`${d.date}: ${d.ratePct !== null ? `${d.completed}/${d.eligible} (${d.ratePct}%)` : 'No eligible habits'}`}
                  >
                    <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                      {Number(d.date.slice(8))}
                    </div>
                    <div className="text-[10px] font-mono-tabular font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                      {d.isFuture ? '—' : d.ratePct !== null ? `${Math.round(d.ratePct)}%` : '—'}
                    </div>
                  </div>
                );
              })}
            </div>
          </ChartCard>

          {/* Habit Consistency Trend */}
          <ChartCard
            title="Habit Consistency Trend"
            subtitle="Daily % of eligible habits completed"
            rangeLabel={rangeLabel}
            empty={ht.habits.consistencyTrend.every((x) => x.ratePct === null)}
            exportFilename="habits-consistency-trend"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={230}>
              <LineChart data={ht.habits.consistencyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis domain={[0, 100]} stroke={palette.axisText} fontSize={11} unit="%" />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Line type="monotone" dataKey="ratePct" name="Consistency %" stroke={palette.success} strokeWidth={2} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        {/* Tasks Analytics (Strictly separate from Planner Execution Rate) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ChartCard
            title="Tasks Cohort Summary"
            subtitle={`${ht.tasks.cohortLabel} · Separate from planner execution`}
            rangeLabel={rangeLabel}
            exportFilename="tasks-cohort"
            onToast={onToast}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs mb-3">
              <div className="pr-panel-alt p-2.5">
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Due & Completed
                </div>
                <div className="text-base font-semibold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-success)' }}>
                  {ht.tasks.dueCompleted}
                </div>
              </div>
              <div className="pr-panel-alt p-2.5">
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Due & Incomplete
                </div>
                <div className="text-base font-semibold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-primary)' }}>
                  {ht.tasks.dueIncomplete}
                </div>
              </div>
              <div className="pr-panel-alt p-2.5">
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Unscheduled (No Due)
                </div>
                <div className="text-base font-semibold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  {ht.tasks.unscheduledActive} open
                </div>
              </div>
              <div className="pr-panel-alt p-2.5">
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Overdue Active
                </div>
                <div className="text-base font-semibold font-mono-tabular mt-0.5" style={{ color: 'var(--pr-error)' }}>
                  {ht.tasks.overdueCount}
                </div>
              </div>
            </div>
            <div className="text-xs flex items-center justify-between" style={{ color: 'var(--pr-text-secondary)' }}>
              <span>
                Due-cohort rate:{' '}
                <strong className="font-mono-tabular">
                  {ht.tasks.cohortCompletionPct !== null ? `${ht.tasks.cohortCompletionPct}%` : 'N/A'}
                </strong>{' '}
                ({ht.tasks.dueCompleted}/{ht.tasks.dueTotal})
              </span>
              <button
                type="button"
                className="pr-btn text-xs py-1 px-2.5 no-print"
                onClick={() =>
                  onOpenDrilldown({
                    title: 'Tasks Drill-Down',
                    subtitle: `${ht.tasks.records.length} active workspace tasks`,
                    sessions: [],
                    tasks: ht.tasks.records,
                    sourceModule: 'home',
                    sourceModuleLabel: 'Tasks',
                  })
                }
              >
                Inspect Tasks
              </button>
            </div>
          </ChartCard>

          <ChartCard
            title="Tasks Completed by Date"
            subtitle="Grouped strictly by completedAt timestamp (never createdAt)"
            rangeLabel={rangeLabel}
            empty={ht.tasks.completedByDate.every((x) => x.completed === 0)}
            emptyMessage="No tasks completed in this period."
            exportFilename="tasks-completed-trend"
            onToast={onToast}
          >
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={ht.tasks.completedByDate} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
                <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle(palette)} />
                <Bar dataKey="completed" name="Tasks Completed" fill={palette.success} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </div>
    );
  }

  // =========================================================================
  // TAB 7: FUTURE PLANS (§10)
  // =========================================================================
  if (tab === 'future_plans') {
    const fp = data.futurePlans;
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {fp.horizons.map((h) => (
            <section key={h.horizonKey} className="pr-panel p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {h.label}
                </h3>
                <button
                  type="button"
                  className="pr-icon-btn no-print"
                  title="Open Future Plans"
                  onClick={() => onNavigate('future-plans')}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
              {h.plans.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                  No plan in this horizon.
                </p>
              ) : (
                h.plans.map((p) => (
                  <div key={p.id} className="flex flex-col gap-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate" style={{ color: 'var(--pr-text-primary)' }}>
                        {p.title}
                      </span>
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                        {p.startDate} → {p.endDate}
                      </span>
                    </div>
                    {!p.assessed ? (
                      <div
                        className="text-[11px] py-2 px-2.5 rounded border border-dashed"
                        style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
                      >
                        Not assessed — no objectives or milestones recorded yet
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span style={{ color: 'var(--pr-text-secondary)' }}>Objectives</span>
                            <span className="font-mono-tabular">
                              {p.objectivesCompleted}/{p.objectivesTotal} ({p.objectivesPct ?? 0}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${p.objectivesPct ?? 0}%`, backgroundColor: palette.accent }}
                            />
                          </div>
                        </div>
                        {p.milestonesTotal > 0 && (
                          <div>
                            <div className="flex justify-between text-[11px] mb-1">
                              <span style={{ color: 'var(--pr-text-secondary)' }}>Milestones</span>
                              <span className="font-mono-tabular">
                                {p.milestonesCompleted}/{p.milestonesTotal} ({p.milestonesPct ?? 0}%)
                              </span>
                            </div>
                            <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${p.milestonesPct ?? 0}%`, backgroundColor: palette.success }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          ))}
        </div>

        <ChartCard
          title="Upcoming & Overdue Objective Targets"
          subtitle="Real target dates from Future Plans"
          rangeLabel="All horizons"
          empty={fp.upcomingTimeline.length === 0}
          emptyMessage="No dated objectives recorded across future plans."
          exportFilename="future-plans-timeline"
          onToast={onToast}
        >
          <div className="divide-y text-xs" style={{ borderColor: 'var(--pr-divider)' }}>
            {fp.upcomingTimeline.map((item) => (
              <div key={item.objectiveId} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                    {item.title}
                  </span>
                  <span className="text-[11px] ml-2" style={{ color: 'var(--pr-text-muted)' }}>
                    {item.horizonKey} · {item.planTitle}
                  </span>
                </div>
                <span
                  className="font-mono-tabular text-[11px] shrink-0"
                  style={{
                    color: item.completed
                      ? 'var(--pr-success)'
                      : item.overdue
                      ? 'var(--pr-error)'
                      : 'var(--pr-text-secondary)',
                  }}
                >
                  {item.targetDate} {item.completed ? '· Completed' : item.overdue ? '· Overdue' : ''}
                </span>
              </div>
            ))}
          </div>
        </ChartCard>
      </div>
    );
  }

  // =========================================================================
  // TAB 8: REVISION & REVIEW (§11)
  // =========================================================================
  const rev = data.revisionReview;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="pr-panel p-3.5">
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Completed
          </div>
          <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-success)' }}>
            {rev.completedCount}
          </div>
        </div>
        <div className="pr-panel p-3.5">
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Due Today
          </div>
          <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-accent)' }}>
            {rev.dueTodayCount}
          </div>
        </div>
        <div className="pr-panel p-3.5">
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Overdue
          </div>
          <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-error)' }}>
            {rev.overdueCount}
          </div>
        </div>
        <div className="pr-panel p-3.5">
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Upcoming
          </div>
          <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-text-primary)' }}>
            {rev.upcomingCount}
          </div>
        </div>
        <div className="pr-panel p-3.5 col-span-2 lg:col-span-1">
          <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Due-Cohort Rate
          </div>
          <div className="text-xl font-semibold font-mono-tabular mt-1" style={{ color: 'var(--pr-heading)' }}>
            {rev.completionRatePct !== null ? `${rev.completionRatePct}%` : 'N/A'}
          </div>
          <div className="text-[10px] font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
            {rev.dueCohortOnTime} on-time · {rev.dueCohortLate} late
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Revisions Due vs Completed"
          subtitle="Schedule defaults: 15, 30, 37, 44, 51, 58d · Fri–Sun"
          rangeLabel={rangeLabel}
          scopeLabel={scopeLabel}
          empty={rev.dueVsCompletedTrend.every((x) => x.due === 0 && x.completed === 0)}
          emptyMessage="No revision occurrences due or completed in this period."
          exportFilename="revision-due-vs-completed"
          onToast={onToast}
        >
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={rev.dueVsCompletedTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
              <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle(palette)} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="due" name="Scheduled Due" fill={palette.planned} radius={[3, 3, 0, 0]} />
              <Bar dataKey="completed" name="Completed" fill={palette.revision} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Upcoming Revision Workload (Next 30 Days)"
          subtitle="Pending occurrences by scheduled local date"
          rangeLabel="Next 30 days"
          empty={rev.futureWorkload.length === 0}
          emptyMessage="No upcoming pending revisions scheduled in the next 30 days."
          exportFilename="revision-future-workload"
          onToast={onToast}
        >
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={rev.futureWorkload} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="date" stroke={palette.axisText} fontSize={10} />
              <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle(palette)} />
              <Bar dataKey="count" name="Pending Revisions" fill={palette.accent} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Subject-Wise Revision Counts"
          subtitle="Completed · Pending · Overdue"
          rangeLabel="All active plans"
          empty={rev.bySubject.length === 0}
          exportFilename="revision-by-subject"
          onToast={onToast}
        >
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={rev.bySubject.slice(0, 12)} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="subjectName" stroke={palette.axisText} fontSize={10} />
              <YAxis stroke={palette.axisText} fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle(palette)} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="completed" name="Completed" stackId="r" fill={palette.revision} />
              <Bar dataKey="pending" name="Upcoming/Due" stackId="r" fill={palette.study} />
              <Bar dataKey="overdue" name="Overdue" stackId="r" fill={palette.error} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title="Revision Time Trend"
          subtitle="Separate from general Study Time"
          rangeLabel={rangeLabel}
          empty={rev.revisionTimeTrend.every((x) => x.minutes === 0)}
          emptyMessage="No revision sessions logged in this period."
          exportFilename="revision-time-trend"
          onToast={onToast}
        >
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={rev.revisionTimeTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
              <XAxis dataKey="label" stroke={palette.axisText} fontSize={11} />
              <YAxis stroke={palette.axisText} fontSize={11} unit="m" />
              <Tooltip contentStyle={tooltipStyle(palette)} />
              <Line type="monotone" dataKey="minutes" name="Revision (min)" stroke={palette.revision} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Period Reviews Reflection Panel */}
      <section className="pr-panel p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Saved Period Reviews & Reflections ({rev.reviews.length})
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              User-written reflections kept separate from live computed metrics
            </p>
          </div>
          <button
            type="button"
            className="pr-btn text-xs py-1 px-2.5 no-print"
            onClick={() => onNavigate('revision-review')}
          >
            Open Revision & Review
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
        {rev.reviews.length === 0 ? (
          <p className="text-xs py-2" style={{ color: 'var(--pr-text-muted)' }}>
            No period reviews saved yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {rev.reviews.slice(0, 6).map((r) => (
              <div key={r.id} className="pr-panel-alt p-3 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <strong style={{ color: 'var(--pr-text-primary)' }}>{r.periodLabel}</strong>
                  <span className="text-[10px] uppercase font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                    {r.periodType}
                  </span>
                </div>
                {r.whatWentWell && (
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    <span style={{ color: 'var(--pr-success)' }}>Went well:</span> {r.whatWentWell}
                  </p>
                )}
                {r.obstacles && (
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    <span style={{ color: 'var(--pr-warning)' }}>Obstacles:</span> {r.obstacles}
                  </p>
                )}
                {r.nextImprovements && (
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    <span style={{ color: 'var(--pr-accent)' }}>Next:</span> {r.nextImprovements}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
