import React from 'react';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  FileText,
  GitBranch,
  Hand,
  Home,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type {
  BlocBlock,
  BlocEdge,
  BlocImportanceFilter,
  BlocPresentationMode,
  BlocPresentationPlan,
  BlocPresentationStep,
} from '../../../shared/blocTypes';
import { getEdgeImportance } from '../../../shared/blocGraph';

interface BlocPresentationHUDProps {
  plan: BlocPresentationPlan;
  currentStepIdx: number;
  inOverview: boolean;
  steps: BlocPresentationStep[];
  visitedIds: Set<string>;
  canReturnFromJump: boolean;
  autoplayActive: boolean;
  laserActive: boolean;
  handToolActive: boolean;
  fullscreen: boolean;
  notesDrawerOpen: boolean;
  overviewStripOpen: boolean;
  importanceFilter: BlocImportanceFilter;
  blockMap: Map<string, BlocBlock>;
  edgeMap: Map<string, BlocEdge>;
  outgoingBranches: Array<{ edge: BlocEdge; target: BlocBlock }>;
  onPrev: () => void;
  onNext: () => void;
  onJumpToStep: (idx: number) => void;
  onOpenOverview: () => void;
  onResumeFromOverview: () => void;
  onReturnFromJump: () => void;
  onChooseBranch: (targetBlockId: string) => void;
  onToggleAutoplay: () => void;
  onToggleLaser: () => void;
  onToggleHand: () => void;
  onResetFocus: () => void;
  onToggleFullscreen: () => void;
  onToggleNotesDrawer: () => void;
  onToggleOverviewStrip: () => void;
  onChangeMode: (mode: BlocPresentationMode) => void;
  onChangeFilter: (filter: BlocImportanceFilter) => void;
  onExit: () => void;
}

const MODE_LABELS: Record<BlocPresentationMode, string> = {
  overview: 'Overview',
  guided: 'Guided Flow',
  build: 'Step Build',
  explore: 'Explore',
  compare: 'Compare',
  '3d': '3D Tour',
};

export const BlocPresentationHUD: React.FC<BlocPresentationHUDProps> = ({
  plan,
  currentStepIdx,
  inOverview,
  steps,
  visitedIds,
  canReturnFromJump,
  autoplayActive,
  laserActive,
  handToolActive,
  fullscreen,
  notesDrawerOpen,
  overviewStripOpen,
  importanceFilter,
  blockMap,
  edgeMap,
  outgoingBranches,
  onPrev,
  onNext,
  onJumpToStep,
  onOpenOverview,
  onResumeFromOverview,
  onReturnFromJump,
  onChooseBranch,
  onToggleAutoplay,
  onToggleLaser,
  onToggleHand,
  onResetFocus,
  onToggleFullscreen,
  onToggleNotesDrawer,
  onToggleOverviewStrip,
  onChangeMode,
  onChangeFilter,
  onExit,
}) => {
  const step = !inOverview ? steps[currentStepIdx] || null : null;
  const activeBlock = step?.kind === 'block' ? blockMap.get(step.targetId) || null : null;
  const activeEdge = step?.kind === 'edge' ? edgeMap.get(step.targetId) || null : null;

  return (
    <>
      {/* Top-Left Minimal Mode Pill & Return / Overview */}
      <div className="absolute top-3 left-3 z-30 flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] px-2.5 py-1.5 shadow-lg text-xs">
        <span className="font-semibold text-[var(--pr-heading)] truncate max-w-[160px]">{plan.name}</span>
        <select
          aria-label="Presentation mode"
          value={plan.mode}
          onChange={(e) => onChangeMode(e.target.value as BlocPresentationMode)}
          className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
        >
          {(Object.keys(MODE_LABELS) as BlocPresentationMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABELS[m]}
            </option>
          ))}
        </select>

        <select
          aria-label="Presentation arrow filter"
          value={importanceFilter}
          onChange={(e) => onChangeFilter(e.target.value as BlocImportanceFilter)}
          className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
        >
          <option value="all">All Arrows</option>
          <option value="important_plus">Important + Primary</option>
          <option value="primary_only">Primary Only</option>
        </select>

        {!inOverview ? (
          <button
            type="button"
            onClick={onOpenOverview}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
          >
            <Home className="w-3 h-3" /> Overview
          </button>
        ) : (
          <button
            type="button"
            onClick={onResumeFromOverview}
            disabled={steps.length === 0}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium disabled:opacity-40 cursor-pointer"
          >
            <Play className="w-3 h-3" /> Start / Resume Walk
          </button>
        )}

        {canReturnFromJump && (
          <button
            type="button"
            onClick={onReturnFromJump}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[11px] font-medium cursor-pointer"
          >
            <Undo2 className="w-3 h-3" /> Return to Step
          </button>
        )}
      </div>

      {/* Compare Branches Overlay Card */}
      {plan.mode === 'compare' && (plan.compareBlockIds || []).length > 0 && (
        <div className="absolute top-14 left-3 right-3 z-20 pointer-events-none flex justify-center">
          <div className="pointer-events-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-w-5xl w-full">
            {(plan.compareBlockIds || []).map((bid) => {
              const blk = blockMap.get(bid);
              if (!blk) return null;
              return (
                <div
                  key={bid}
                  className="p-3 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] shadow-lg text-xs space-y-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: blk.color || '#2563EB' }}
                    />
                    <span className="font-semibold text-[var(--pr-heading)] truncate">{blk.title || 'Block'}</span>
                  </div>
                  {blk.description ? (
                    <p className="text-[11px] text-[var(--pr-text-secondary)] line-clamp-4">{blk.description}</p>
                  ) : (
                    <p className="text-[11px] text-[var(--pr-text-muted)] italic">No description</p>
                  )}
                  {blk.latex && (
                    <div className="font-mono text-[10px] px-1.5 py-1 rounded bg-[var(--pr-panel-alt-bg)] truncate">
                      {blk.latex}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Right Optional Detail / Speaker Notes Drawer */}
      {notesDrawerOpen && (
        <div className="absolute top-3 right-3 bottom-16 w-72 z-30 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] shadow-xl flex flex-col overflow-hidden text-xs">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]">
            <span className="font-semibold text-[var(--pr-heading)]">
              {inOverview ? 'Overview Notes' : step?.sectionTitle || activeBlock?.title || 'Step Details'}
            </span>
            <button
              type="button"
              onClick={onToggleNotesDrawer}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {inOverview ? (
              <p className="text-[11px] text-[var(--pr-text-secondary)]">
                Overview shows the complete graph ({blockMap.size} blocks, {edgeMap.size} arrows). Click any block or
                press Next / Resume Walk to focus step-by-step.
              </p>
            ) : (
              <>
                {activeBlock && step?.showDescription !== false && activeBlock.description && (
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)] mb-1">
                      Block Content
                    </div>
                    <p className="text-[11px] text-[var(--pr-text-primary)] whitespace-pre-wrap">
                      {activeBlock.description}
                    </p>
                  </div>
                )}
                {activeEdge && (
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)] mb-1">
                      Connection Details
                    </div>
                    <div className="font-medium text-[var(--pr-heading)]">{activeEdge.label || 'Arrow'}</div>
                    {activeEdge.description && (
                      <p className="text-[11px] text-[var(--pr-text-secondary)] mt-1">{activeEdge.description}</p>
                    )}
                  </div>
                )}
                {step?.speakerNotes && (
                  <div className="p-2 rounded-lg border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)]">
                    <div className="text-[10px] font-semibold uppercase text-[var(--pr-accent)] mb-1">
                      Speaker Notes
                    </div>
                    <p className="text-[11px] text-[var(--pr-text-primary)] whitespace-pre-wrap">
                      {step.speakerNotes}
                    </p>
                  </div>
                )}
                {outgoingBranches.length > 1 && (
                  <div className="space-y-1.5 border-t border-[var(--pr-border)] pt-2">
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-[var(--pr-heading)]">
                      <GitBranch className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
                      Choose Next Branch
                    </div>
                    {outgoingBranches.map(({ edge, target }) => {
                      const imp = getEdgeImportance(edge);
                      return (
                        <button
                          key={edge.id}
                          type="button"
                          onClick={() => onChooseBranch(target.id)}
                          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:border-[var(--pr-accent-border)] text-left text-[11px] cursor-pointer"
                        >
                          <span className="truncate font-medium">{target.title || target.id}</span>
                          <span className="shrink-0 text-[10px] text-[var(--pr-text-muted)]">
                            {imp === 3 ? 'Primary' : imp === 2 ? 'Important' : 'Supporting'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Step Thumbnail Strip Overlay */}
      {overviewStripOpen && steps.length > 0 && (
        <div className="absolute left-3 right-3 bottom-16 z-30 flex justify-center pointer-events-none">
          <div className="pointer-events-auto max-w-4xl w-full rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2 shadow-xl flex gap-1.5 overflow-x-auto">
            {steps.map((s, idx) => {
              const blk = s.kind === 'block' ? blockMap.get(s.targetId) : null;
              const edg = s.kind === 'edge' ? edgeMap.get(s.targetId) : null;
              const visited = visitedIds.has(s.targetId);
              const active = !inOverview && idx === currentStepIdx;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onJumpToStep(idx)}
                  className={`shrink-0 max-w-[140px] px-2.5 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer ${
                    active
                      ? 'border-[var(--pr-accent)] bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] font-semibold'
                      : visited
                        ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-text-primary)]'
                        : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                  }`}
                >
                  <div className="text-[9px] opacity-75">Step {idx + 1}</div>
                  <div className="truncate">{blk ? blk.title : edg ? edg.label || 'Arrow' : 'Missing'}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Compact Floating Bottom Control Bar */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--pr-accent-border)] bg-[var(--pr-panel-elevated-bg)] px-3 py-1.5 text-xs shadow-xl">
        <button
          type="button"
          onClick={onPrev}
          disabled={inOverview || currentStepIdx <= 0}
          className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-35 cursor-pointer"
          title="Previous Step (Left Arrow)"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <span className="px-1.5 font-semibold text-[var(--pr-heading)] whitespace-nowrap">
          {inOverview
            ? 'Overview'
            : steps.length > 0
              ? `Step ${currentStepIdx + 1} / ${steps.length}${activeBlock ? `: ${activeBlock.title || 'Block'}` : ''}`
              : 'No Steps'}
        </span>

        <button
          type="button"
          onClick={onNext}
          disabled={steps.length === 0 || (!inOverview && currentStepIdx >= steps.length - 1)}
          className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-35 cursor-pointer"
          title="Next Step (Right Arrow / Space)"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <span className="w-px h-4 bg-[var(--pr-border)] mx-0.5" />

        <button
          type="button"
          onClick={onToggleAutoplay}
          className={`p-1.5 rounded cursor-pointer ${
            autoplayActive ? 'bg-[var(--pr-accent)] text-[var(--pr-accent-fg)]' : 'hover:bg-[var(--pr-button-hover)]'
          }`}
          title={autoplayActive ? 'Pause Autoplay' : 'Start Autoplay'}
        >
          {autoplayActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>

        {plan.mode !== '3d' && (
          <>
            <button
              type="button"
              onClick={onToggleHand}
              className={`p-1.5 rounded cursor-pointer ${
                handToolActive ? 'bg-[var(--pr-accent)] text-[var(--pr-accent-fg)]' : 'hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Hand Tool — Pan Canvas (H)"
            >
              <Hand className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleLaser}
              className={`p-1.5 rounded cursor-pointer ${
                laserActive ? 'bg-[var(--pr-error)] text-[var(--pr-accent-fg)]' : 'hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Laser Pointer"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onResetFocus}
          className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
          title="Reset Camera Focus"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleOverviewStrip}
          className={`p-1.5 rounded cursor-pointer ${
            overviewStripOpen ? 'bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]' : 'hover:bg-[var(--pr-button-hover)]'
          }`}
          title="Toggle Steps Strip"
        >
          <LayoutGrid className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleNotesDrawer}
          className={`p-1.5 rounded cursor-pointer ${
            notesDrawerOpen ? 'bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]' : 'hover:bg-[var(--pr-button-hover)]'
          }`}
          title="Toggle Notes & Branch Panel"
        >
          <FileText className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
          title={fullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => onChangeMode(plan.mode === '3d' ? 'guided' : '3d')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
          title={plan.mode === '3d' ? 'Switch to 2D Presentation' : 'Switch to 3D Presentation'}
        >
          {plan.mode === '3d' ? <Eye className="w-3 h-3" /> : <Box className="w-3 h-3" />}
          {plan.mode === '3d' ? '2D' : '3D'}
        </button>

        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] text-[var(--pr-error)] hover:bg-[var(--pr-button-hover)] text-[11px] font-medium cursor-pointer"
        >
          <X className="w-3.5 h-3.5" /> Exit
        </button>
      </div>
    </>
  );
};
