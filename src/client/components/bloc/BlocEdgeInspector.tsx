import React from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Copy,
  Minus,
  Paintbrush,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { resolveEdgeStrokeStyle } from '../../../shared/blocGraph';
import {
  BLOC_DASH_PATTERN_PRESETS,
  BLOC_EDGE_IMPORTANCES,
  BLOC_EDGE_LINES,
  BLOC_EDGE_ROUTES,
  BLOC_IMPORTANCE_META,
  BLOC_RELATIONSHIP_PRESETS,
  type BlocArrowhead,
  type BlocBlock,
  type BlocDashPatternPreset,
  type BlocEdge,
  type BlocEdgeDirection,
  type BlocEdgeImportance,
  type BlocEdgeLine,
  type BlocEdgeRelationship,
  type BlocEdgeRoute,
  type BlocPort,
} from '../../../shared/blocTypes';

const EDGE_COLOR_PRESETS = ['#64748B', '#2563EB', '#0D9488', '#7C3AED', '#EA580C', '#DC2626', '#16A34A'];

const LINE_LABELS: Record<BlocEdgeLine, string> = {
  solid: 'Solid',
  dotted: 'Dotted',
  dashed: 'Dashed',
  'long-dashed': 'Long-Dashed',
  'dash-dot': 'Dash-Dot',
  double: 'Double Line',
};

const ROUTE_LABELS: Record<BlocEdgeRoute, string> = {
  curved: 'Curved',
  smoothstep: 'Smoothstep',
  straight: 'Straight',
  orthogonal: 'Orthogonal',
};

interface BlocEdgeInspectorProps {
  selectedEdges: BlocEdge[];
  blockMap: Map<string, BlocBlock>;
  connectionWidthMultiplier?: number;
  copiedEdgeStyle: Partial<BlocEdge> | null;
  onUpdateEdges: (edgeIds: string[], patch: Partial<BlocEdge>) => void;
  onResetEdgeStyles: (edgeIds: string[]) => void;
  onReverseEdge: (edgeId: string) => void;
  onDuplicateEdge: (edgeId: string) => void;
  onCopyStyle: (edge: BlocEdge) => void;
  onDeleteEdges: (edgeIds: string[]) => void;
}

export const EdgeMiniPreviewSvg: React.FC<{ edge: BlocEdge; connectionWidthMultiplier?: number }> = ({
  edge,
  connectionWidthMultiplier = 1,
}) => {
  const style = resolveEdgeStrokeStyle(edge, connectionWidthMultiplier);
  const stroke = edge.color || '#64748B';
  const maskId = `bloc-preview-double-${edge.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pathD = 'M 14 20 L 206 20';

  return (
    <svg
      viewBox="0 0 220 40"
      className="w-full h-10 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)]"
      aria-label="Live arrow style preview"
    >
      <defs>
        <marker
          id="bloc-mini-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth={Math.max(5, Math.min(9, 4 + style.effectiveWidth * 0.7))}
          markerHeight={Math.max(5, Math.min(9, 4 + style.effectiveWidth * 0.7))}
          orient="auto-start-reverse"
        >
          {style.isOpenArrow ? (
            <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="context-stroke" strokeWidth="1.7" />
          ) : (
            <path d="M 0 1 L 10 5 L 0 9 z" fill="context-stroke" />
          )}
        </marker>
        {style.isDouble && (
          <mask id={maskId}>
            <rect x="0" y="0" width="220" height="40" fill="white" />
            <path d={pathD} fill="none" stroke="black" strokeWidth={Math.max(1.5, style.effectiveWidth * 0.8)} />
          </mask>
        )}
      </defs>
      <path
        d={pathD}
        fill="none"
        stroke={stroke}
        strokeWidth={style.isDouble ? style.effectiveWidth * 2.2 : style.effectiveWidth}
        strokeDasharray={style.isDouble ? undefined : style.strokeDasharray || undefined}
        strokeLinecap={style.isDouble ? 'butt' : style.strokeLinecap}
        mask={style.isDouble ? `url(#${maskId})` : undefined}
        markerStart={style.hasStartArrow ? 'url(#bloc-mini-arrow)' : undefined}
        markerEnd={style.hasEndArrow ? 'url(#bloc-mini-arrow)' : undefined}
      />
    </svg>
  );
};

export const BlocEdgeInspector: React.FC<BlocEdgeInspectorProps> = ({
  selectedEdges,
  blockMap,
  connectionWidthMultiplier = 1,
  copiedEdgeStyle,
  onUpdateEdges,
  onResetEdgeStyles,
  onReverseEdge,
  onDuplicateEdge,
  onCopyStyle,
  onDeleteEdges,
}) => {
  if (selectedEdges.length === 0) return null;

  const isMulti = selectedEdges.length > 1;
  const primaryEdge = selectedEdges[0];
  const selectedIds = selectedEdges.map((e) => e.id);
  const style = resolveEdgeStrokeStyle(primaryEdge, connectionWidthMultiplier);
  const isPatterned =
    style.line === 'dotted' ||
    style.line === 'dashed' ||
    style.line === 'long-dashed' ||
    style.line === 'dash-dot';

  const applyBatch = (patch: Partial<BlocEdge>) => {
    onUpdateEdges(selectedIds, patch);
  };

  const applyImportance = (lvl: BlocEdgeImportance) => {
    applyBatch({
      importance: lvl,
      width: BLOC_IMPORTANCE_META[lvl].defaultWidth,
      legacyStrokeWidth: undefined,
    });
  };

  const applyDirection = (dir: BlocEdgeDirection) => {
    const arrowhead: BlocArrowhead =
      dir === 'bidirectional'
        ? 'both'
        : dir === 'none'
          ? 'none'
          : primaryEdge.arrowhead === 'open'
            ? 'open'
            : 'arrow';
    applyBatch({ direction: dir, arrowhead });
  };

  const applyRelationship = (rel: BlocEdgeRelationship) => {
    const preset = BLOC_RELATIONSHIP_PRESETS.find((r) => r.id === rel);
    if (!preset) {
      applyBatch({ relationship: rel });
      return;
    }
    const arrowhead: BlocArrowhead =
      preset.defaultDirection === 'bidirectional'
        ? 'both'
        : preset.defaultDirection === 'none'
          ? 'none'
          : 'arrow';
    applyBatch({
      relationship: rel,
      line: preset.defaultLine,
      direction: preset.defaultDirection,
      arrowhead,
      importance: preset.defaultImportance,
      width: BLOC_IMPORTANCE_META[preset.defaultImportance].defaultWidth,
      legacyStrokeWidth: undefined,
    });
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Header Summary */}
      <div className="p-2 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-1">
        {isMulti ? (
          <div className="font-semibold text-[var(--pr-heading)]">
            {selectedEdges.length} Arrows Selected (Batch Edit)
          </div>
        ) : (
          <div className="text-[11px] text-[var(--pr-text-primary)] font-medium break-words">
            {blockMap.get(primaryEdge.source)?.title || 'Source'}{' '}
            <span className="text-[var(--pr-accent)]">
              {style.hasStartArrow && style.hasEndArrow ? '↔' : style.hasEndArrow ? '→' : '—'}
            </span>{' '}
            {blockMap.get(primaryEdge.target)?.title || 'Target'}
          </div>
        )}
        <div className="text-[10px] text-[var(--pr-text-muted)] flex items-center justify-between">
          <span>
            Level {style.importance} · {BLOC_IMPORTANCE_META[style.importance].name} ({style.effectiveWidth}px)
          </span>
          <span>{LINE_LABELS[style.line]}</span>
        </div>
      </div>

      {/* Live Miniature Line Style Preview */}
      <EdgeMiniPreviewSvg edge={primaryEdge} connectionWidthMultiplier={connectionWidthMultiplier} />

      {/* Title & Notes (single edge) */}
      {!isMulti && (
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Arrow Label</label>
            <input
              type="text"
              value={primaryEdge.label}
              onChange={(e) => applyBatch({ label: e.target.value })}
              placeholder="e.g., Control signal, Data sync…"
              className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Arrow Notes</label>
            <textarea
              rows={2}
              value={primaryEdge.description || ''}
              onChange={(e) => applyBatch({ description: e.target.value })}
              placeholder="Optional explanation shown during hover & Presentation Mode…"
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs resize-y"
            />
          </div>
        </div>
      )}

      {/* Three Levels of Arrow Importance */}
      <div className="space-y-1.5 pt-1 border-t border-[var(--pr-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--pr-heading)]">Importance Level</span>
          <span className="text-[10px] text-[var(--pr-text-muted)]">Keys 1 · 2 · 3</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {BLOC_EDGE_IMPORTANCES.map((lvl) => {
            const meta = BLOC_IMPORTANCE_META[lvl];
            const active = style.importance === lvl && !style.isLegacyCustomWidth;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => applyImportance(lvl)}
                title={`${meta.name} (${meta.defaultWidth}px): ${meta.description}`}
                className={`flex flex-col items-center gap-1 px-1.5 py-1.5 rounded-lg border text-[10px] cursor-pointer ${
                  active
                    ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-semibold'
                    : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)]'
                }`}
              >
                <span
                  className="w-full rounded-full"
                  style={{
                    height: `${meta.defaultWidth}px`,
                    backgroundColor: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                  }}
                />
                <span>
                  {lvl}. {meta.name}
                </span>
              </button>
            );
          })}
        </div>
        {style.isLegacyCustomWidth && (
          <div className="text-[10px] text-[var(--pr-warning)]">
            Preserving legacy custom width ({primaryEdge.legacyStrokeWidth}px). Click a level above to adopt standard
            hierarchy.
          </div>
        )}
      </div>

      {/* Direction & Relationship Preset */}
      <div className="space-y-2 pt-1 border-t border-[var(--pr-border)]">
        <div>
          <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">Direction</label>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'forward', label: 'One-Way', icon: ArrowRight },
                { id: 'bidirectional', label: 'Two-Way', icon: ArrowLeftRight },
                { id: 'none', label: 'No Arrow', icon: Minus },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = resolveEdgeStrokeStyle(primaryEdge).hasStartArrow
                ? opt.id === 'bidirectional'
                : resolveEdgeStrokeStyle(primaryEdge).hasEndArrow
                  ? opt.id === 'forward'
                  : opt.id === 'none';
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => applyDirection(opt.id)}
                  className={`inline-flex items-center justify-center gap-1 px-1.5 py-1 rounded border text-[11px] cursor-pointer ${
                    active
                      ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                      : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">Relationship Preset</label>
            <select
              value={primaryEdge.relationship || 'custom'}
              onChange={(e) => applyRelationship(e.target.value as BlocEdgeRelationship)}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              {BLOC_RELATIONSHIP_PRESETS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">Arrowhead Style</label>
            <select
              value={primaryEdge.arrowhead || 'arrow'}
              onChange={(e) => {
                const ah = e.target.value as BlocArrowhead;
                const dir: BlocEdgeDirection =
                  ah === 'both' ? 'bidirectional' : ah === 'none' ? 'none' : 'forward';
                applyBatch({ arrowhead: ah, direction: dir });
              }}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              <option value="arrow">Filled</option>
              <option value="open">Open</option>
              <option value="both">Both Ends</option>
              <option value="none">None</option>
            </select>
          </div>
        </div>
      </div>

      {/* Line Pattern & Dash Spacing */}
      <div className="space-y-2 pt-1 border-t border-[var(--pr-border)]">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">Line Pattern</label>
            <select
              value={primaryEdge.line || 'solid'}
              onChange={(e) => applyBatch({ line: e.target.value as BlocEdgeLine })}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              {BLOC_EDGE_LINES.map((ln) => (
                <option key={ln} value={ln}>
                  {LINE_LABELS[ln]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">Route Shape</label>
            <select
              value={primaryEdge.route || 'curved'}
              onChange={(e) => applyBatch({ route: e.target.value as BlocEdgeRoute })}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              {BLOC_EDGE_ROUTES.map((rt) => (
                <option key={rt} value={rt}>
                  {ROUTE_LABELS[rt]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isPatterned && (
          <div className="p-2 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--pr-text-secondary)]">Pattern Spacing</span>
              <div className="flex gap-1">
                {BLOC_DASH_PATTERN_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyBatch({ dashPatternPreset: preset })}
                    className={`px-1.5 py-0.5 rounded text-[10px] capitalize border cursor-pointer ${
                      (primaryEdge.dashPatternPreset || 'compact') === preset
                        ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                        : 'border-[var(--pr-border)] bg-[var(--pr-panel-bg)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {primaryEdge.dashPatternPreset === 'custom' && (
              <div className="space-y-1.5">
                {(style.line === 'dotted' || style.line === 'dash-dot') && (
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                    Dot Size ({Math.round(style.dotSize)}px)
                    <input
                      type="range"
                      min={1}
                      max={10}
                      step={0.5}
                      value={style.dotSize}
                      onChange={(e) => applyBatch({ dotSize: Number(e.target.value) })}
                      className="w-full accent-[var(--pr-accent)]"
                    />
                  </label>
                )}
                {style.line !== 'dotted' && (
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                    Dash Length ({Math.round(style.dashLength)}px)
                    <input
                      type="range"
                      min={3}
                      max={36}
                      step={1}
                      value={style.dashLength}
                      onChange={(e) => applyBatch({ dashLength: Number(e.target.value) })}
                      className="w-full accent-[var(--pr-accent)]"
                    />
                  </label>
                )}
                <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                  Gap Spacing ({Math.round(style.gapLength)}px)
                  <input
                    type="range"
                    min={2}
                    max={36}
                    step={1}
                    value={style.gapLength}
                    onChange={(e) => applyBatch({ gapLength: Number(e.target.value) })}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </label>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Ports & Color */}
      <div className="space-y-2 pt-1 border-t border-[var(--pr-border)]">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">From Port</label>
            <select
              value={primaryEdge.sourcePort || 'auto'}
              onChange={(e) => applyBatch({ sourcePort: e.target.value as BlocPort })}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              <option value="auto">Auto</option>
              <option value="top">Top</option>
              <option value="right">Right</option>
              <option value="bottom">Bottom</option>
              <option value="left">Left</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">To Port</label>
            <select
              value={primaryEdge.targetPort || 'auto'}
              onChange={(e) => applyBatch({ targetPort: e.target.value as BlocPort })}
              className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
            >
              <option value="auto">Auto</option>
              <option value="top">Top</option>
              <option value="right">Right</option>
              <option value="bottom">Bottom</option>
              <option value="left">Left</option>
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] text-[var(--pr-text-secondary)]">Arrow Color</label>
          <div className="flex flex-wrap items-center gap-1.5">
            {EDGE_COLOR_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => applyBatch({ color: hex })}
                style={{ backgroundColor: hex }}
                className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                  (primaryEdge.color || '#64748B').toUpperCase() === hex.toUpperCase()
                    ? 'border-[var(--pr-heading)]'
                    : 'border-transparent'
                }`}
                title={hex}
              />
            ))}
            <input
              type="color"
              aria-label="Custom arrow color"
              value={primaryEdge.color || '#64748B'}
              onChange={(e) => applyBatch({ color: e.target.value })}
              className="w-6 h-6 rounded border border-[var(--pr-border)] bg-transparent cursor-pointer p-0"
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--pr-border)]">
        {!isMulti && (
          <>
            <button
              type="button"
              onClick={() => onReverseEdge(primaryEdge.id)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Reverse
            </button>
            <button
              type="button"
              onClick={() => onDuplicateEdge(primaryEdge.id)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
            >
              <Copy className="w-3 h-3" /> Duplicate
            </button>
            <button
              type="button"
              onClick={() => onCopyStyle(primaryEdge)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
            >
              <Paintbrush className="w-3 h-3" /> Copy Style
            </button>
          </>
        )}
        {copiedEdgeStyle && (
          <button
            type="button"
            onClick={() => applyBatch(copiedEdgeStyle)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[11px] cursor-pointer"
          >
            <Paintbrush className="w-3 h-3" /> Apply Copied Style
          </button>
        )}
        <button
          type="button"
          onClick={() => onResetEdgeStyles(selectedIds)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" /> Reset Style
        </button>
        <button
          type="button"
          onClick={() => onDeleteEdges(selectedIds)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] text-[var(--pr-error)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
        >
          <Trash2 className="w-3 h-3" /> {isMulti ? `Delete (${selectedIds.length})` : 'Delete'}
        </button>
      </div>
    </div>
  );
};
