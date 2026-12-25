import React, { useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  FolderKanban,
  LayoutGrid,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { resolveAppearance, type AdaptiveThemeResult } from '../../shared/adaptiveColorEngine';
import { tokensToCssVars } from '../../shared/themes';
import type { AppearanceConfig } from '../../shared/types';

interface AppearanceLivePreviewProps {
  config: AppearanceConfig;
  resolved: AdaptiveThemeResult;
  currentResolved?: AdaptiveThemeResult;
  systemPrefersDark: boolean;
}

const PREVIEW_TABS = ['Home', 'Planner', 'Study Hub', 'Projects', 'Notes', 'Progress', 'Money', 'Settings'];

const PREVIEW_LEFT_WIDGETS: Array<{ id: string; title: string; line1: string; line2: string }> = [
  { id: 'quick-access', title: 'Quick Access', line1: 'Study Hub · Signals', line2: 'Projects · DSP Lab' },
  { id: 'current-activity', title: 'Current Activity', line1: 'Analog Filters', line2: '00:42:18 running' },
  { id: 'habit-tracker', title: 'Habit Tracker', line1: 'Daily Problem Set', line2: '12-day streak' },
  { id: 'important-links', title: 'Important Links', line1: 'IEEE Reference Docs', line2: 'Course Syllabus' },
  { id: 'personal-learning', title: 'Personal Learning', line1: 'GATE ECE · 68%', line2: 'Control Systems' },
  { id: 'projects-overview', title: 'Projects Overview', line1: 'FPGA Filter Design', line2: 'In Progress · 74%' },
];

const PREVIEW_SHORTCUTS = ['Study', 'Plan', 'Notes', 'Proj', 'Tools', 'Money', 'Revise', 'Stats'];

export const AppearanceLivePreview: React.FC<AppearanceLivePreviewProps> = ({
  config,
  resolved,
  currentResolved,
  systemPrefersDark,
}) => {
  const [previewTab, setPreviewTab] = useState<'dashboard' | 'controls' | 'compare'>('dashboard');

  const rootVars = useMemo(
    () => tokensToCssVars(resolved.resolvedTokens) as React.CSSProperties,
    [resolved.resolvedTokens]
  );
  const currentVars = useMemo(
    () =>
      currentResolved
        ? (tokensToCssVars(currentResolved.resolvedTokens) as React.CSSProperties)
        : rootVars,
    [currentResolved, rootVars]
  );

  const widgetStyleMap = useMemo(() => {
    const map: Record<string, React.CSSProperties> = {};
    const ids = [...PREVIEW_LEFT_WIDGETS.map((w) => w.id), 'event-calendar', 'reminders', 'tasks'];
    for (const wid of ids) {
      const hasOv = Boolean(config.widgetOverrides[wid] && Object.keys(config.widgetOverrides[wid] || {}).length > 0);
      if (hasOv) {
        const wRes = resolveAppearance(config, {
          systemPrefersDark,
          moduleId: 'home',
          widgetId: wid,
        });
        map[wid] = tokensToCssVars(wRes.resolvedTokens) as React.CSSProperties;
      }
    }
    return map;
  }, [config, systemPrefersDark]);

  return (
    <div className="pr-panel p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
            <Sparkles size={13} style={{ color: 'var(--pr-accent)' }} />
            Live Appearance Preview
          </div>
          <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            Illustrative Preview Data — updates instantaneously without modifying your stored workspace records.
          </div>
        </div>
        <div
          className="flex items-center gap-1 p-0.5 rounded border"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <button
            type="button"
            onClick={() => setPreviewTab('dashboard')}
            className="px-2.5 py-1 rounded text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: previewTab === 'dashboard' ? 'var(--pr-accent)' : 'transparent',
              color: previewTab === 'dashboard' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
            }}
          >
            Home Dashboard
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('controls')}
            className="px-2.5 py-1 rounded text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: previewTab === 'controls' ? 'var(--pr-accent)' : 'transparent',
              color: previewTab === 'controls' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
            }}
          >
            Controls, Notes & Charts
          </button>
          {currentResolved && (
            <button
              type="button"
              onClick={() => setPreviewTab('compare')}
              className="px-2.5 py-1 rounded text-[11px] font-medium transition-colors"
              style={{
                backgroundColor: previewTab === 'compare' ? 'var(--pr-accent)' : 'transparent',
                color: previewTab === 'compare' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
              }}
            >
              Compare Current vs Draft
            </button>
          )}
        </div>
      </div>

      {/* Scoped Live Preview Surface */}
      <div
        style={{
          ...rootVars,
          backgroundColor: 'var(--pr-app-bg)',
          color: 'var(--pr-text-primary)',
          borderColor: 'var(--pr-border)',
        }}
        className="rounded-lg border overflow-hidden shadow-sm"
      >
        {/* Top Bar */}
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 border-b"
          style={{ backgroundColor: 'var(--pr-header-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-2">
            <span
              className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-bold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              P
            </span>
            <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Procurator
            </span>
            <span
              className="text-[10px] px-1.5 py-0.5 rounded border"
              style={{
                backgroundColor: 'var(--pr-accent-subtle-bg)',
                borderColor: 'var(--pr-accent-border)',
                color: 'var(--pr-link)',
              }}
            >
              {resolved.resolvedMode === 'dark' ? 'Dark' : 'Light'}
            </span>
          </div>

          <div
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] w-48"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-input-border)',
              color: 'var(--pr-placeholder)',
            }}
          >
            <Search size={10} /> Search workspace...
          </div>

          <div className="flex items-center gap-1.5">
            <span
              className="px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Plus size={10} /> Quick Create
            </span>
            <span
              className="w-6 h-6 rounded flex items-center justify-center border"
              style={{ backgroundColor: 'var(--pr-button-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-icon)' }}
            >
              <Bell size={11} />
            </span>
          </div>
        </div>

        {/* Horizontal 8-Tab Nav Bar */}
        <div
          className="flex items-center gap-1 px-3 py-1.5 border-b overflow-x-auto"
          style={{ backgroundColor: 'var(--pr-nav-bg)', borderColor: 'var(--pr-border)' }}
        >
          {PREVIEW_TABS.map((t, idx) => {
            const active = idx === 0;
            return (
              <span
                key={t}
                className="px-2 py-1 rounded text-[10px] font-medium whitespace-nowrap border"
                style={{
                  backgroundColor: active ? 'var(--pr-nav-tab-active-bg)' : 'transparent',
                  borderColor: active ? 'var(--pr-accent-border)' : 'transparent',
                  color: active ? 'var(--pr-link)' : 'var(--pr-nav-tab-inactive-text)',
                }}
              >
                {t}
              </span>
            );
          })}
        </div>

        {/* VIEW 1: FAITHFUL HOME DASHBOARD LAYOUT */}
        {previewTab === 'dashboard' && (
          <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-2.5">
            {/* Left Side: 6 Widgets + 8 Compact Square Shortcuts strictly under Left */}
            <div className="lg:col-span-8 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PREVIEW_LEFT_WIDGETS.map((w, i) => (
                  <div
                    key={w.id}
                    style={{
                      ...(widgetStyleMap[w.id] || {}),
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                    }}
                    className="rounded-md border p-2 flex flex-col justify-between gap-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                        {w.title}
                      </span>
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            i === 2 ? 'var(--pr-habit-complete)' : i === 1 ? 'var(--pr-accent)' : 'var(--pr-icon)',
                        }}
                      />
                    </div>
                    <div className="space-y-0.5 text-[10px]">
                      <div className="truncate" style={{ color: 'var(--pr-text-primary)' }}>
                        {w.line1}
                      </div>
                      <div className="truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        {w.line2}
                      </div>
                    </div>
                    {i === 4 && (
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                        <div className="h-full w-2/3 rounded-full" style={{ backgroundColor: 'var(--pr-progress-fill)' }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* 8 Compact Square Shortcuts strictly under Left */}
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                {PREVIEW_SHORTCUTS.map((label, idx) => (
                  <div
                    key={label}
                    className="rounded-md border py-1.5 px-1 flex flex-col items-center justify-center gap-1"
                    style={{
                      backgroundColor: idx === 0 ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-bg)',
                      borderColor: idx === 0 ? 'var(--pr-accent-border)' : 'var(--pr-border)',
                    }}
                  >
                    <LayoutGrid size={11} style={{ color: idx === 0 ? 'var(--pr-accent)' : 'var(--pr-icon)' }} />
                    <span
                      className="text-[9px] font-medium truncate"
                      style={{ color: idx === 0 ? 'var(--pr-link)' : 'var(--pr-text-secondary)' }}
                    >
                      {label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Column: Event Calendar, Reminders, Tasks */}
            <div className="lg:col-span-4 flex flex-col gap-2">
              <div
                style={{
                  ...(widgetStyleMap['event-calendar'] || {}),
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                }}
                className="rounded-md border p-2 space-y-1.5"
              >
                <div className="flex items-center justify-between text-[10px] font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  <span className="flex items-center gap-1">
                    <Calendar size={10} style={{ color: 'var(--pr-calendar-accent)' }} /> Event Calendar
                  </span>
                  <span style={{ color: 'var(--pr-text-muted)' }}>Today</span>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[9px]">
                  {['12', '13', '14', '15', '16', '17', '18'].map((d, idx) => (
                    <span
                      key={d}
                      className="py-0.5 rounded"
                      style={{
                        backgroundColor: idx === 1 ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                        color: idx === 1 ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {d}
                    </span>
                  ))}
                </div>
              </div>

              <div
                style={{
                  ...(widgetStyleMap['reminders'] || {}),
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                }}
                className="rounded-md border p-2 space-y-1"
              >
                <div className="flex items-center justify-between text-[10px] font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  <span className="flex items-center gap-1">
                    <Clock size={10} style={{ color: 'var(--pr-warning)' }} /> Reminders
                  </span>
                  <span style={{ color: 'var(--pr-warning)' }}>18:00</span>
                </div>
                <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                  Revise Laplace Transforms
                </div>
              </div>

              <div
                style={{
                  ...(widgetStyleMap['tasks'] || {}),
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                }}
                className="rounded-md border p-2 space-y-1"
              >
                <div className="flex items-center justify-between text-[10px] font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  <span className="flex items-center gap-1">
                    <CheckCircle2 size={10} style={{ color: 'var(--pr-task-completed)' }} /> Tasks
                  </span>
                  <span style={{ color: 'var(--pr-overdue)' }}>1 overdue</span>
                </div>
                <div className="text-[10px] flex items-center justify-between">
                  <span className="truncate" style={{ color: 'var(--pr-text-primary)' }}>
                    Submit Lab Report
                  </span>
                  <span
                    className="text-[9px] px-1 rounded"
                    style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', color: 'var(--pr-link)' }}
                  >
                    High
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 2: CONTROLS, NOTIFICATIONS, NOTES & CHARTS */}
        {previewTab === 'controls' && (
          <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
            {/* Form Controls & Button States */}
            <div
              className="rounded-md border p-3 space-y-2.5"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Controls, States & Focus
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="px-2.5 py-1 rounded font-semibold"
                  style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                >
                  Primary
                </span>
                <span
                  className="px-2.5 py-1 rounded font-semibold"
                  style={{ backgroundColor: 'var(--pr-accent-hover)', color: 'var(--pr-accent-fg)' }}
                >
                  Hover
                </span>
                <span
                  className="px-2.5 py-1 rounded font-semibold"
                  style={{ backgroundColor: 'var(--pr-accent-active)', color: 'var(--pr-accent-fg)' }}
                >
                  Pressed
                </span>
                <span
                  className="px-2.5 py-1 rounded border"
                  style={{
                    backgroundColor: 'var(--pr-button-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-button-text)',
                  }}
                >
                  Secondary
                </span>
                <span
                  className="px-2.5 py-1 rounded border"
                  style={{
                    backgroundColor: 'var(--pr-disabled-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-disabled-text)',
                  }}
                >
                  Disabled
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div
                  className="px-2 py-1.5 rounded border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-focus-ring)',
                    boxShadow: '0 0 0 2px var(--pr-accent-subtle-bg)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  Focused Input
                </div>
                <div
                  className="px-2 py-1.5 rounded border flex items-center justify-between"
                  style={{
                    backgroundColor: 'var(--pr-dropdown-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-secondary)',
                  }}
                >
                  <span>Dropdown Item</span>
                  <span style={{ color: 'var(--pr-link)' }}>Selected</span>
                </div>
              </div>

              {/* Semantic Status Badges (Hue-Independent) */}
              <div className="pt-1 border-t space-y-1.5" style={{ borderColor: 'var(--pr-divider)' }}>
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Hue-Independent Semantic Statuses & Toast
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-medium">
                  {[
                    ['Success', 'var(--pr-success)'],
                    ['Warning', 'var(--pr-warning)'],
                    ['Error', 'var(--pr-error)'],
                    ['Info', 'var(--pr-info)'],
                    ['Overdue', 'var(--pr-overdue)'],
                    ['Done', 'var(--pr-task-completed)'],
                  ].map(([lbl, colorVar]) => (
                    <span
                      key={lbl}
                      className="px-2 py-0.5 rounded border flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--pr-notification-bg)',
                        borderColor: 'var(--pr-border)',
                        color: colorVar,
                      }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: colorVar }} />
                      {lbl}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Notes Editor & Charts Preview */}
            <div className="space-y-2.5">
              {/* Notes Canvas */}
              <div
                className="rounded-md border p-2.5 space-y-1.5"
                style={{
                  backgroundColor: 'var(--pr-notes-canvas)',
                  borderColor: 'var(--pr-border)',
                  backgroundImage:
                    'linear-gradient(to right, var(--pr-notes-grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--pr-notes-grid-line) 1px, transparent 1px)',
                  backgroundSize: '16px 16px',
                }}
              >
                <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  <span className="flex items-center gap-1 font-medium" style={{ color: 'var(--pr-heading)' }}>
                    <FileText size={10} style={{ color: 'var(--pr-accent)' }} /> Notes Canvas
                  </span>
                  <span style={{ color: 'var(--pr-link)' }}>Equation Box</span>
                </div>
                <div
                  className="rounded p-2 border space-y-1"
                  style={{
                    backgroundColor: 'var(--pr-notes-box-bg)',
                    borderColor: 'var(--pr-notes-handle)',
                  }}
                >
                  <div className="text-[10px] font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                    Fourier Transform Identity
                  </div>
                  <div
                    className="px-2 py-1 rounded font-mono text-[10px]"
                    style={{
                      backgroundColor: 'var(--pr-notes-equation-bg)',
                      color: 'var(--pr-link)',
                    }}
                  >
                    X(ω) = ∫ x(t) · e^(-jωt) dt
                  </div>
                </div>
              </div>

              {/* Analytics Bar Chart */}
              <div
                className="rounded-md border p-2.5 space-y-2"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--pr-heading)' }}>
                    <FolderKanban size={10} style={{ color: 'var(--pr-accent)' }} /> Analytics Chart
                  </span>
                  <span style={{ color: 'var(--pr-text-muted)' }}>4 Series</span>
                </div>
                <div
                  className="grid grid-cols-4 items-end gap-2 h-14 px-2 pt-2 border-b"
                  style={{ borderColor: 'var(--pr-divider)' }}
                >
                  {[
                    { h: '78%', c: 'var(--pr-chart-1)', label: 'Study' },
                    { h: '54%', c: 'var(--pr-chart-2)', label: 'Build' },
                    { h: '90%', c: 'var(--pr-chart-3)', label: 'Solve' },
                    { h: '64%', c: 'var(--pr-chart-4)', label: 'Revise' },
                  ].map((bar) => (
                    <div key={bar.label} className="flex flex-col items-center justify-end h-full gap-1">
                      <div className="w-full rounded-t" style={{ height: bar.h, backgroundColor: bar.c }} />
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-4 text-center text-[9px]" style={{ color: 'var(--pr-text-muted)' }}>
                  <span>Study</span>
                  <span>Build</span>
                  <span>Solve</span>
                  <span>Revise</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 3: SIDE-BY-SIDE CURRENT VS DRAFT COMPARISON */}
        {previewTab === 'compare' && currentResolved && (
          <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
            {[
              { label: 'Current Active Theme', vars: currentVars, res: currentResolved },
              { label: 'New Draft Preview', vars: rootVars, res: resolved },
            ].map((side) => (
              <div
                key={side.label}
                style={{
                  ...side.vars,
                  backgroundColor: 'var(--pr-app-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
                className="rounded-lg border p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    {side.label}
                  </span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded border font-mono"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-secondary)',
                    }}
                  >
                    {side.res.resolvedMode.toUpperCase()} · {side.res.resolvedTokens.accent}
                  </span>
                </div>
                <div
                  className="rounded-md border p-2.5 space-y-2"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Dashboard Card
                    </span>
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-semibold"
                      style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                    >
                      Primary Action
                    </span>
                  </div>
                  <div style={{ color: 'var(--pr-text-secondary)' }}>
                    Signals & Systems · Lab Report due 18:00
                  </div>
                  <div
                    className="px-2 py-1 rounded border text-[10px]"
                    style={{
                      backgroundColor: 'var(--pr-input-bg)',
                      borderColor: 'var(--pr-input-border)',
                      color: 'var(--pr-placeholder)',
                    }}
                  >
                    Search or add entry...
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 h-6 items-end pt-1">
                    <div className="h-full rounded-t" style={{ backgroundColor: 'var(--pr-chart-1)' }} />
                    <div className="h-3/4 rounded-t" style={{ backgroundColor: 'var(--pr-chart-2)' }} />
                    <div className="h-5/6 rounded-t" style={{ backgroundColor: 'var(--pr-chart-3)' }} />
                    <div className="h-2/3 rounded-t" style={{ backgroundColor: 'var(--pr-chart-4)' }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
