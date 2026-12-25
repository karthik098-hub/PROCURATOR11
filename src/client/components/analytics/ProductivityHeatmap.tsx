import React, { useMemo, useState } from 'react';
import type { HeatmapCell, ProductivityHeatmapData } from '../../../shared/analyticsTypes';
import type { ChartPalette } from '../../utils/chartExport';
import { formatDurationShort } from '../../utils/chartExport';

interface ProductivityHeatmapProps {
  data: ProductivityHeatmapData;
  palette: ChartPalette;
  firstDayOfWeek: 'monday' | 'sunday';
  onSelectDate: (date: string) => void;
  onChangeThreshold: (min: number) => void;
}

const WEEKDAY_LABELS_MON = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_LABELS_SUN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const ProductivityHeatmap: React.FC<ProductivityHeatmapProps> = ({
  data,
  palette,
  firstDayOfWeek,
  onSelectDate,
  onChangeThreshold,
}) => {
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);
  const [focusedIdx, setFocusedIdx] = useState<number>(-1);

  const weekCount = useMemo(() => {
    if (data.cells.length === 0) return 0;
    return data.cells[data.cells.length - 1].weekIndex + 1;
  }, [data.cells]);

  const monthLabels = useMemo(() => {
    const seen = new Set<string>();
    const labels: { weekIndex: number; text: string }[] = [];
    for (const c of data.cells) {
      const ym = c.date.slice(0, 7);
      if (!seen.has(ym)) {
        seen.add(ym);
        const [y, m] = ym.split('-').map(Number);
        const txt = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
        labels.push({ weekIndex: c.weekIndex, text: txt });
      }
    }
    return labels;
  }, [data.cells]);

  const rowIndexForWeekday = (wd: number) => (firstDayOfWeek === 'monday' ? (wd + 6) % 7 : wd);
  const weekdayLabels = firstDayOfWeek === 'monday' ? WEEKDAY_LABELS_MON : WEEKDAY_LABELS_SUN;

  const cellSize = 13;
  const gap = 3;
  const leftPad = 32;
  const topPad = 20;
  const svgWidth = leftPad + weekCount * (cellSize + gap) + 8;
  const svgHeight = topPad + 7 * (cellSize + gap) + 6;

  const handleKeyDown = (e: React.KeyboardEvent, idx: number, cell: HeatmapCell) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!cell.isFuture) onSelectDate(cell.date);
      return;
    }
    let next = idx;
    if (e.key === 'ArrowRight') next = Math.min(data.cells.length - 1, idx + 7);
    else if (e.key === 'ArrowLeft') next = Math.max(0, idx - 7);
    else if (e.key === 'ArrowDown') next = Math.min(data.cells.length - 1, idx + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, idx - 1);
    else return;
    e.preventDefault();
    setFocusedIdx(next);
    const el = document.getElementById(`pr-heat-cell-${data.cells[next]?.date}`);
    el?.focus();
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Consistency & Streak summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
          <span>
            <span style={{ color: 'var(--pr-text-muted)' }}>Active days: </span>
            <strong style={{ color: 'var(--pr-text-primary)' }}>
              {data.activeDays}/{data.totalRangeDays}
            </strong>
          </span>
          <span style={{ color: 'var(--pr-text-muted)' }}>·</span>
          <span>
            <span style={{ color: 'var(--pr-text-muted)' }}>Current streak: </span>
            <strong style={{ color: 'var(--pr-text-primary)' }}>{data.currentStreak}d</strong>
          </span>
          <span style={{ color: 'var(--pr-text-muted)' }}>·</span>
          <span>
            <span style={{ color: 'var(--pr-text-muted)' }}>Longest: </span>
            <strong style={{ color: 'var(--pr-text-primary)' }}>{data.longestStreak}d</strong>
          </span>
        </div>

        <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
          <span>Active threshold:</span>
          <select
            className="pr-input text-[11px] py-0.5 px-1.5"
            value={data.streakThresholdMin}
            onChange={(e) => onChangeThreshold(Number(e.target.value))}
            aria-label="Active day threshold in minutes"
          >
            <option value={15}>≥ 15m</option>
            <option value={30}>≥ 30m</option>
            <option value={60}>≥ 1h</option>
            <option value={120}>≥ 2h</option>
          </select>
        </label>
      </div>

      {/* Scrollable SVG grid */}
      <div className="overflow-x-auto pb-1">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="grid"
          aria-label={`Productivity calendar heatmap from ${data.startDate} to ${data.endDate}`}
          className="block select-none"
        >
          {/* Month labels */}
          {monthLabels.map((m) => (
            <text
              key={`${m.weekIndex}-${m.text}`}
              x={leftPad + m.weekIndex * (cellSize + gap)}
              y={12}
              fontSize={10}
              fill={palette.axisText}
            >
              {m.text}
            </text>
          ))}

          {/* Weekday row labels */}
          {weekdayLabels.map((lbl, rIdx) =>
            rIdx % 2 === 0 ? (
              <text
                key={lbl}
                x={0}
                y={topPad + rIdx * (cellSize + gap) + 10}
                fontSize={10}
                fill={palette.axisText}
              >
                {lbl}
              </text>
            ) : null
          )}

          {/* Day cells */}
          {data.cells.map((cell, idx) => {
            const x = leftPad + cell.weekIndex * (cellSize + gap);
            const y = topPad + rowIndexForWeekday(cell.weekday) * (cellSize + gap);
            const fill = cell.isFuture ? 'transparent' : palette.heatmap[cell.bucket];
            const opacity = cell.isFuture ? 0.35 : cell.isOutsideRange ? 0.42 : 1;
            const ariaDesc = cell.isFuture
              ? `${cell.date}: Future date (inactive)`
              : `${cell.date}: ${formatDurationShort(cell.productiveSec)} productive (Study ${formatDurationShort(
                  cell.studySec
                )}, Practice ${formatDurationShort(cell.problemSolvingSec)}, Project ${formatDurationShort(
                  cell.projectSec
                )}, Revision ${formatDurationShort(cell.revisionSec)})`;

            return (
              <rect
                key={cell.date}
                id={`pr-heat-cell-${cell.date}`}
                x={x}
                y={y}
                width={cellSize}
                height={cellSize}
                rx={2.5}
                fill={fill}
                fillOpacity={opacity}
                stroke={
                  hovered?.date === cell.date || focusedIdx === idx
                    ? palette.textPrimary
                    : cell.isFuture
                    ? palette.border
                    : 'transparent'
                }
                strokeDasharray={cell.isFuture ? '2 2' : undefined}
                strokeWidth={hovered?.date === cell.date || focusedIdx === idx ? 1.4 : 0.75}
                tabIndex={cell.isFuture ? -1 : 0}
                role="gridcell"
                aria-label={ariaDesc}
                style={{ cursor: cell.isFuture ? 'default' : 'pointer' }}
                onMouseEnter={() => setHovered(cell)}
                onMouseLeave={() => setHovered((cur) => (cur?.date === cell.date ? null : cur))}
                onFocus={() => {
                  setFocusedIdx(idx);
                  setHovered(cell);
                }}
                onClick={() => {
                  if (!cell.isFuture) onSelectDate(cell.date);
                }}
                onKeyDown={(e) => handleKeyDown(e, idx, cell)}
              />
            );
          })}
        </svg>
      </div>

      {/* Explicit bucket legend + live hover detail readout (accessible without color alone) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
        <div className="flex flex-wrap items-center gap-2">
          <span>Intensity:</span>
          {data.buckets.map((b) => (
            <span key={b.level} className="inline-flex items-center gap-1">
              <span
                className="inline-block w-2.5 h-2.5 rounded-[2px] border"
                style={{
                  backgroundColor: palette.heatmap[b.level],
                  borderColor: 'var(--pr-border)',
                }}
              />
              <span>{b.label}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1 ml-1">
            <span
              className="inline-block w-2.5 h-2.5 rounded-[2px] border border-dashed"
              style={{ borderColor: 'var(--pr-border)' }}
            />
            <span>Future</span>
          </span>
        </div>

        <div className="font-mono-tabular truncate max-w-full" style={{ color: 'var(--pr-text-secondary)' }}>
          {hovered ? (
            hovered.isFuture ? (
              <span>{hovered.date} · Future date (inactive)</span>
            ) : (
              <span>
                <strong>{hovered.date}</strong>: {formatDurationShort(hovered.productiveSec)} · Study{' '}
                {formatDurationShort(hovered.studySec)} · Practice {formatDurationShort(hovered.problemSolvingSec)} ·
                Project {formatDurationShort(hovered.projectSec)} · Rev {formatDurationShort(hovered.revisionSec)}
              </span>
            )
          ) : (
            <span>Click or press Enter on any day to inspect sessions, tasks, and activities</span>
          )}
        </div>
      </div>
    </div>
  );
};
