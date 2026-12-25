import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Box,
  Columns,
  Compass,
  Copy,
  Layers,
  ListChecks,
  Maximize2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { buildGuidedPresentationSequence } from '../../../shared/blocGraph';
import type {
  BlocBlock,
  BlocDocument,
  BlocEdge,
  BlocImportanceFilter,
  BlocPresentationMode,
  BlocPresentationPlan,
  BlocPresentationStep,
} from '../../../shared/blocTypes';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';

interface BlocPresentationModalProps {
  open: boolean;
  onClose: () => void;
  document: BlocDocument;
  onSavePlans: (plans: BlocPresentationPlan[], activePlanId: string | null) => void;
  onStartPresentation: (plan: BlocPresentationPlan) => void;
}

const MODE_OPTIONS: Array<{
  id: BlocPresentationMode;
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Full Overview', desc: 'Show entire diagram with notes & laser pointer.', icon: Maximize2 },
  { id: 'guided', label: 'Guided Flow', desc: 'Follow arrows Primary → Supporting with branches.', icon: Compass },
  { id: 'build', label: 'Step-by-Step Build', desc: 'Reveal each block & arrow progressively.', icon: Layers },
  { id: 'explore', label: 'Focus & Explore', desc: 'Zoom to active block; follow clickable arrows.', icon: Sparkles },
  { id: 'compare', label: 'Compare Branches', desc: 'Inspect two or more blocks side by side.', icon: Columns },
  { id: '3d', label: '3D Presentation', desc: 'Smooth 3D orbit/focus across steps.', icon: Box },
];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildDefaultPlan(doc: BlocDocument): BlocPresentationPlan {
  const guided = buildGuidedPresentationSequence(doc, { filter: 'all', includeArrowSteps: false });
  return {
    id: makeId('plan'),
    name: 'Main Walkthrough',
    mode: 'guided',
    startBlockId: guided.steps[0]?.targetId || doc.blocks[0]?.id || null,
    endBlockId: null,
    steps:
      guided.steps.length > 0
        ? guided.steps
        : doc.blocks.map((b, i) => ({
            id: makeId(`stp-${i}`),
            kind: 'block',
            targetId: b.id,
            showDescription: true,
            showEquations: true,
            showImages: true,
            showLabels: true,
            showLinks: true,
          })),
    connectionFilter: 'all',
    autoplaySeconds: 5,
    includeArrowSteps: false,
    compareBlockIds: doc.blocks.slice(0, 2).map((b) => b.id),
  };
}

export const BlocPresentationModal: React.FC<BlocPresentationModalProps> = ({
  open,
  onClose,
  document,
  onSavePlans,
  onStartPresentation,
}) => {
  const initialPlans = useMemo(() => {
    const existing = document.presentationPlans || [];
    return existing.length > 0 ? existing : [buildDefaultPlan(document)];
  }, [document]);

  const [plans, setPlans] = useState<BlocPresentationPlan[]>(initialPlans);
  const [selectedPlanId, setSelectedPlanId] = useState<string>(
    document.activePresentationPlanId && initialPlans.some((p) => p.id === document.activePresentationPlanId)
      ? document.activePresentationPlanId
      : initialPlans[0].id
  );
  const [editingStepIdx, setEditingStepIdx] = useState<number>(0);

  const { containerRef } = useAccessibleDialog({
    open,
    onClose,
    ariaLabel: 'Presentation Builder',
  });

  if (!open) return null;

  const activePlan = plans.find((p) => p.id === selectedPlanId) || plans[0];
  const blockMap = new Map<string, BlocBlock>(document.blocks.map((b) => [b.id, b]));
  const edgeMap = new Map<string, BlocEdge>(document.edges.map((e) => [e.id, e]));

  const updatePlan = (patch: Partial<BlocPresentationPlan>) => {
    setPlans((prev) => prev.map((p) => (p.id === activePlan.id ? { ...p, ...patch } : p)));
  };

  const staleCount = activePlan.steps.filter((s) =>
    s.kind === 'block' ? !blockMap.has(s.targetId) : !edgeMap.has(s.targetId)
  ).length;

  const handleRebuildGuided = () => {
    const built = buildGuidedPresentationSequence(document, {
      startBlockId: activePlan.startBlockId,
      endBlockId: activePlan.endBlockId,
      branchChoices: activePlan.branchChoices,
      filter: activePlan.connectionFilter,
      includeArrowSteps: Boolean(activePlan.includeArrowSteps),
    });
    updatePlan({ steps: built.steps });
    setEditingStepIdx(0);
  };

  const handleMoveStep = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= activePlan.steps.length) return;
    const copy = [...activePlan.steps];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    updatePlan({ steps: copy });
    setEditingStepIdx(nextIdx);
  };

  const handleAddBlockStep = (blockId: string) => {
    if (!blockId) return;
    const step: BlocPresentationStep = {
      id: makeId('stp'),
      kind: 'block',
      targetId: blockId,
      showDescription: true,
      showEquations: true,
      showImages: true,
      showLabels: true,
      showLinks: true,
    };
    updatePlan({ steps: [...activePlan.steps, step] });
    setEditingStepIdx(activePlan.steps.length);
  };

  const handleCleanStaleSteps = () => {
    updatePlan({
      steps: activePlan.steps.filter((s) =>
        s.kind === 'block' ? blockMap.has(s.targetId) : edgeMap.has(s.targetId)
      ),
    });
  };

  const currentEditingStep = activePlan.steps[editingStepIdx] || null;
  const guidedPreview = buildGuidedPresentationSequence(document, {
    startBlockId: activePlan.startBlockId,
    endBlockId: activePlan.endBlockId,
    branchChoices: activePlan.branchChoices,
    filter: activePlan.connectionFilter,
    includeArrowSteps: activePlan.includeArrowSteps,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Presentation Builder"
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[var(--pr-text-primary)] shadow-2xl overflow-hidden text-xs"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] shrink-0">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-[var(--pr-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--pr-heading)]">Presentation Plans &amp; Modes</h2>
              <p className="text-[11px] text-[var(--pr-text-secondary)]">
                Create walkthroughs with branches, speaker notes, importance filters, and 2D/3D presentation modes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-muted)] cursor-pointer"
            aria-label="Close presentation builder"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* Left: Named Plans List */}
          <div className="md:col-span-3 border-b md:border-b-0 md:border-r border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] p-3 flex flex-col gap-2 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                Saved Plans ({plans.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  const fresh = buildDefaultPlan(document);
                  fresh.name = `Plan ${plans.length + 1}`;
                  setPlans((prev) => [...prev, fresh]);
                  setSelectedPlanId(fresh.id);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[11px] font-medium cursor-pointer"
              >
                <Plus className="w-3 h-3" /> New
              </button>
            </div>

            {plans.map((p) => {
              const selected = p.id === activePlan.id;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    setSelectedPlanId(p.id);
                    setEditingStepIdx(0);
                  }}
                  className={`p-2 rounded-lg border cursor-pointer space-y-1 ${
                    selected
                      ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)]'
                      : 'border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)]'
                  }`}
                >
                  <div className="font-semibold text-[var(--pr-heading)] truncate">{p.name}</div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--pr-text-muted)]">
                    <span className="capitalize">{p.mode}</span>
                    <span>{p.steps.length} steps</span>
                  </div>
                </div>
              );
            })}

            <div className="mt-auto pt-2 border-t border-[var(--pr-border)] flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const copy: BlocPresentationPlan = {
                    ...activePlan,
                    id: makeId('plan'),
                    name: `${activePlan.name} (Copy)`,
                  };
                  setPlans((prev) => [...prev, copy]);
                  setSelectedPlanId(copy.id);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                <Copy className="w-3 h-3" /> Duplicate
              </button>
              {plans.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const remaining = plans.filter((p) => p.id !== activePlan.id);
                    setPlans(remaining);
                    setSelectedPlanId(remaining[0].id);
                  }}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] text-[var(--pr-error)] text-[11px] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Middle & Right: Plan Configuration & Step Editor */}
          <div className="md:col-span-9 overflow-y-auto p-4 space-y-4">
            {/* Plan Name + Mode Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Plan Name</label>
                <input
                  type="text"
                  value={activePlan.name}
                  onChange={(e) => updatePlan({ name: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Arrow Filter</label>
                  <select
                    value={activePlan.connectionFilter}
                    onChange={(e) => updatePlan({ connectionFilter: e.target.value as BlocImportanceFilter })}
                    className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                  >
                    <option value="all">All Arrows</option>
                    <option value="important_plus">Important + Primary</option>
                    <option value="primary_only">Primary Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Autoplay (sec)</label>
                  <input
                    type="number"
                    min={2}
                    max={60}
                    value={activePlan.autoplaySeconds || 5}
                    onChange={(e) => updatePlan({ autoplaySeconds: Number(e.target.value) || 5 })}
                    className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                  />
                </div>
              </div>
            </div>

            {/* 6 Presentation Modes */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--pr-heading)]">Presentation Mode</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {MODE_OPTIONS.map((m) => {
                  const Icon = m.icon;
                  const active = activePlan.mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updatePlan({ mode: m.id })}
                      className={`p-2 rounded-lg border text-left space-y-0.5 cursor-pointer ${
                        active
                          ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)]'
                          : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--pr-heading)]">
                        <Icon className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
                        {m.label}
                      </div>
                      <div className="text-[10px] text-[var(--pr-text-secondary)] leading-snug">{m.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Start / End / Compare Settings */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]">
              <div>
                <label className="block text-[10px] text-[var(--pr-text-secondary)] mb-1">Start Block</label>
                <select
                  value={activePlan.startBlockId || ''}
                  onChange={(e) => updatePlan({ startBlockId: e.target.value || null })}
                  className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                >
                  <option value="">Auto (Root / Primary)</option>
                  {document.blocks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title || b.id}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-[var(--pr-text-secondary)] mb-1">Optional End Block</label>
                <select
                  value={activePlan.endBlockId || ''}
                  onChange={(e) => updatePlan({ endBlockId: e.target.value || null })}
                  className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                >
                  <option value="">Full Flow</option>
                  {document.blocks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title || b.id}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end gap-1.5">
                <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={Boolean(activePlan.includeArrowSteps)}
                    onChange={(e) => updatePlan({ includeArrowSteps: e.target.checked })}
                  />
                  <span>Include arrows as steps</span>
                </label>
                <button
                  type="button"
                  onClick={handleRebuildGuided}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded bg-[var(--pr-accent-subtle-bg)] border border-[var(--pr-accent-border)] text-[var(--pr-accent)] font-medium cursor-pointer"
                >
                  <ListChecks className="w-3.5 h-3.5" /> Auto-Generate Flow
                </button>
              </div>
            </div>

            {/* Compare Branches Block Picker when mode is compare */}
            {activePlan.mode === 'compare' && (
              <div className="p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--pr-heading)]">
                  Compare Blocks Side by Side (Pick 2–4)
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {document.blocks.map((b) => {
                    const checked = (activePlan.compareBlockIds || []).includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          const curr = activePlan.compareBlockIds || [];
                          const next = checked ? curr.filter((x) => x !== b.id) : [...curr, b.id].slice(0, 4);
                          updatePlan({ compareBlockIds: next });
                        }}
                        className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                          checked
                            ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                            : 'border-[var(--pr-border)] bg-[var(--pr-panel-bg)]'
                        }`}
                      >
                        {b.title || b.id}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Stale warning & Guided cycle warning */}
            {staleCount > 0 && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--pr-warning)] bg-[var(--pr-panel-alt-bg)] text-[11px]">
                <span className="flex items-center gap-1.5 text-[var(--pr-warning)] font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {staleCount} step(s) reference deleted blocks or arrows.
                </span>
                <button
                  type="button"
                  onClick={handleCleanStaleSteps}
                  className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
                >
                  Remove Missing Steps
                </button>
              </div>
            )}

            {guidedPreview.warnings.length > 0 && (
              <div className="text-[11px] text-[var(--pr-text-secondary)] px-2">
                {guidedPreview.warnings[0]}
              </div>
            )}

            {/* Steps Sequence & Step Details */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-6 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[var(--pr-heading)]">
                    Steps ({activePlan.steps.length})
                  </span>
                  <select
                    aria-label="Add block step"
                    value=""
                    onChange={(e) => handleAddBlockStep(e.target.value)}
                    className="px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    <option value="">+ Add Block Step…</option>
                    {document.blocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title || b.id}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1 border border-[var(--pr-border)] rounded-lg p-1.5 bg-[var(--pr-app-bg)]">
                  {activePlan.steps.length === 0 ? (
                    <div className="p-4 text-center text-[var(--pr-text-muted)]">
                      No steps yet. Click Auto-Generate Flow or add blocks above.
                    </div>
                  ) : (
                    activePlan.steps.map((stp, idx) => {
                      const blk = stp.kind === 'block' ? blockMap.get(stp.targetId) : null;
                      const edg = stp.kind === 'edge' ? edgeMap.get(stp.targetId) : null;
                      const missing = !blk && !edg;
                      const title = blk
                        ? blk.title || 'Untitled Block'
                        : edg
                          ? `Arrow: ${edg.label || `${blockMap.get(edg.source)?.title || '?'} → ${blockMap.get(edg.target)?.title || '?'}`}`
                          : 'Missing item';
                      return (
                        <div
                          key={stp.id}
                          onClick={() => setEditingStepIdx(idx)}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded cursor-pointer ${
                            editingStepIdx === idx
                              ? 'bg-[var(--pr-accent-subtle-bg)] border border-[var(--pr-accent-border)]'
                              : 'hover:bg-[var(--pr-button-hover)] border border-transparent'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[10px] text-[var(--pr-text-muted)] w-5 shrink-0">
                              {idx + 1}.
                            </span>
                            <span className={`truncate ${missing ? 'text-[var(--pr-warning)]' : ''}`}>{title}</span>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => handleMoveStep(idx, -1)}
                              disabled={idx === 0}
                              className="p-0.5 rounded hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveStep(idx, 1)}
                              disabled={idx === activePlan.steps.length - 1}
                              className="p-0.5 rounded hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updatePlan({ steps: activePlan.steps.filter((_, i) => i !== idx) });
                                setEditingStepIdx(Math.max(0, idx - 1));
                              }}
                              className="p-0.5 rounded hover:bg-[var(--pr-panel-alt-bg)] text-[var(--pr-error)] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Selected Step Inspector */}
              <div className="lg:col-span-6 p-3 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-2.5">
                {currentEditingStep ? (
                  <>
                    <div className="font-semibold text-[var(--pr-heading)]">
                      Step {editingStepIdx + 1} Settings
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--pr-text-secondary)] mb-1">
                        Section Header (Optional)
                      </label>
                      <input
                        type="text"
                        value={currentEditingStep.sectionTitle || ''}
                        onChange={(e) => {
                          const nextSteps = activePlan.steps.map((s, i) =>
                            i === editingStepIdx ? { ...s, sectionTitle: e.target.value } : s
                          );
                          updatePlan({ steps: nextSteps });
                        }}
                        placeholder="e.g., Signal Conditioning Stage"
                        className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--pr-text-secondary)] mb-1">
                        Speaker Notes (Private — omitted from public exports)
                      </label>
                      <textarea
                        rows={3}
                        value={currentEditingStep.speakerNotes || ''}
                        onChange={(e) => {
                          const nextSteps = activePlan.steps.map((s, i) =>
                            i === editingStepIdx ? { ...s, speakerNotes: e.target.value } : s
                          );
                          updatePlan({ steps: nextSteps });
                        }}
                        placeholder="Talking points for this step…"
                        className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs resize-y"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      {(
                        [
                          { key: 'showDescription', label: 'Show description' },
                          { key: 'showEquations', label: 'Show equations' },
                          { key: 'showImages', label: 'Show images' },
                          { key: 'showLabels', label: 'Show labels' },
                          { key: 'showLinks', label: 'Show workspace links' },
                        ] as const
                      ).map((opt) => (
                        <label key={opt.key} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={currentEditingStep[opt.key] !== false}
                            onChange={(e) => {
                              const nextSteps = activePlan.steps.map((s, i) =>
                                i === editingStepIdx ? { ...s, [opt.key]: e.target.checked } : s
                              );
                              updatePlan({ steps: nextSteps });
                            }}
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="text-[var(--pr-text-muted)]">Select a step to configure notes and visibility.</div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] shrink-0">
          <span className="text-[11px] text-[var(--pr-text-muted)]">
            Plans persist inside the chart cleanly without moving blocks or arrows.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSavePlans(plans, activePlan.id);
                onClose();
              }}
              className="px-3 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-xs font-medium cursor-pointer"
            >
              Save Plan
            </button>
            <button
              type="button"
              onClick={() => {
                onSavePlans(plans, activePlan.id);
                onStartPresentation(activePlan);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" /> Save &amp; Present
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
