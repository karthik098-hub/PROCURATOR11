import React, { useState } from 'react';
import { RotateCcw, Save, Sliders, Sparkles, X } from 'lucide-react';
import {
  BLOC_APPEARANCE_PRESETS_3D,
  BLOC_ARROW_COLOR_SCHEMES_3D,
  BLOC_COLOR_SCHEMES_3D,
  BLOC_EDGE_IMPORTANCES,
  BLOC_EDGE_LINES,
  BLOC_IMPORTANCE_META,
  BLOC_LABEL_MODES_3D,
  BLOC_LAYOUT_TYPES_3D,
  BLOC_PERFORMANCE_MODES_3D,
  BLOC_SCALING_MODES_3D,
  MAX_BLOC_NODE_SCALE_3D,
  MIN_BLOC_NODE_SCALE_3D,
  createDefaultBlocGraphSettings,
  type BlocAppearancePreset3D,
  type BlocArrowColorScheme3D,
  type BlocColorScheme3D,
  type BlocEdgeImportance,
  type BlocEdgeLine,
  type BlocGraphSettings,
  type BlocLabelMode3D,
  type BlocLayoutType3D,
  type BlocPerformanceMode3D,
  type BlocScalingMode3D,
} from '../../../shared/blocTypes';
import {
  BLOC_APPEARANCE_PRESET_SPECS,
  applySmallMatteNodesPreset,
  getAppearancePresetOverrides,
} from '../../../shared/blocGraph';

interface BlocGraphSettingsPanelProps {
  settings: BlocGraphSettings;
  mode: '2d' | '3d';
  onChangeChartSettings: (next: BlocGraphSettings) => void;
  onSaveAsGlobalDefault?: (next: BlocGraphSettings) => void;
  onClose: () => void;
}

type SettingsTab = 'appearance' | 'layout' | 'camera' | 'performance';

const COLOR_SCHEME_LABELS: Record<BlocColorScheme3D, string> = {
  block: 'Block Colors',
  group: 'By Group',
  tag: 'By First Tag',
  degree: 'By Connection Count',
};

const ARROW_COLOR_LABELS: Record<BlocArrowColorScheme3D, string> = {
  edge: 'Edge Color',
  relationship: 'By Relationship',
  source_group: 'By Source Group',
  importance: 'By Importance',
};

const LABEL_MODE_LABELS: Record<BlocLabelMode3D, string> = {
  always: 'Always Show',
  nearby: 'Nearby & Priority',
  hover: 'Hover & Selected Only',
};

const LAYOUT_LABELS: Record<BlocLayoutType3D, string> = {
  manual: 'Free / Manual',
  force: 'Force-directed',
  radial: 'Radial / Hub',
  hierarchical: 'Hierarchical (DAG/SCC)',
  cluster: 'Group Clusters',
  flat: 'Flat Network (z=0)',
};

const SCALING_LABELS: Record<BlocScalingMode3D, string> = {
  sqrt: 'Square Root (default)',
  log: 'Logarithmic (dense)',
  capped: 'Capped Max',
};

const PERF_LABELS: Record<BlocPerformanceMode3D, string> = {
  auto: 'Auto',
  low: 'Low (Max FPS)',
  standard: 'Standard',
  high: 'High (Crisp DPR)',
};

export const BlocGraphSettingsPanel: React.FC<BlocGraphSettingsPanelProps> = ({
  settings,
  mode,
  onChangeChartSettings,
  onSaveAsGlobalDefault,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>('appearance');

  const update = (patch: Partial<BlocGraphSettings>) => {
    onChangeChartSettings({ ...settings, ...patch });
  };

  const updateForce = (patch: Partial<BlocGraphSettings['forceParams']>) => {
    onChangeChartSettings({
      ...settings,
      forceParams: { ...settings.forceParams, ...patch },
    });
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'layout', label: 'Layout' },
    { id: 'camera', label: 'Camera' },
    { id: 'performance', label: 'Perf' },
  ];

  return (
    <div className="w-80 max-w-full border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] rounded-xl shadow-xl flex flex-col max-h-[82vh] overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] shrink-0">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--pr-heading)]">
          <Sliders className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
          Graph &amp; 3D Settings
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-muted)] cursor-pointer"
          aria-label="Close graph settings"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Grouped Tabs */}
      <div className="grid grid-cols-4 border-b border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] shrink-0">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-1 py-1.5 text-[11px] font-medium border-b-2 cursor-pointer ${
              tab === t.id
                ? 'border-[var(--pr-accent)] text-[var(--pr-accent)] bg-[var(--pr-panel-bg)]'
                : 'border-transparent text-[var(--pr-text-secondary)] hover:text-[var(--pr-heading)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
        {tab === 'appearance' && (
          <>
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                  Preset {mode === '2d' ? '(Saved for 3D)' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => onChangeChartSettings(applySmallMatteNodesPreset(settings))}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[10px] font-medium cursor-pointer"
                  title="Reset node dots to compact 0.40× flat matte styling with no shine or floor grid"
                >
                  <Sparkles className="w-2.5 h-2.5" /> Apply Small Matte Nodes
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {BLOC_APPEARANCE_PRESETS_3D.map((presetId: BlocAppearancePreset3D) => {
                  const spec = BLOC_APPEARANCE_PRESET_SPECS[presetId];
                  const active = settings.appearancePreset3D === presetId;
                  return (
                    <button
                      key={presetId}
                      type="button"
                      onClick={() => update(getAppearancePresetOverrides(presetId))}
                      className={`p-1.5 rounded-lg border text-left cursor-pointer ${
                        active
                          ? 'border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-heading)]'
                          : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)]'
                      }`}
                      title={spec.description}
                    >
                      <div className="text-[11px] font-semibold truncate">{spec.label}</div>
                      <div className="text-[9px] text-[var(--pr-text-muted)] truncate">
                        {presetId === 'clean_network' || presetId === 'technical' ? 'Flat matte' : 'Soft diffuse'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-2 border-t border-[var(--pr-border)] pt-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                Node Dots &amp; Arrows
              </div>
              <label className="block text-[11px] text-[var(--pr-text-secondary)]">
                Node Dot Radius ({settings.nodeScaleFactor3D.toFixed(2)}× of base)
                <input
                  type="range"
                  min={MIN_BLOC_NODE_SCALE_3D}
                  max={MAX_BLOC_NODE_SCALE_3D}
                  step={0.02}
                  value={settings.nodeScaleFactor3D}
                  onChange={(e) =>
                    update({ nodeScaleFactor3D: Number(e.target.value), hasExplicitNodeSize: true })
                  }
                  className="w-full accent-[var(--pr-accent)]"
                />
              </label>
              <label className="block text-[11px] text-[var(--pr-text-secondary)]">
                Connection Thickness ({settings.connectionWidthMultiplier.toFixed(2)}×)
                <input
                  type="range"
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  value={settings.connectionWidthMultiplier}
                  onChange={(e) => update({ connectionWidthMultiplier: Number(e.target.value) })}
                  className="w-full accent-[var(--pr-accent)]"
                />
              </label>
              <label className="block text-[11px] text-[var(--pr-text-secondary)]">
                Dimming Strength ({Math.round(settings.dimmingStrength * 100)}%)
                <input
                  type="range"
                  min={0.1}
                  max={0.85}
                  step={0.05}
                  value={settings.dimmingStrength}
                  onChange={(e) => update({ dimmingStrength: Number(e.target.value) })}
                  className="w-full accent-[var(--pr-accent)]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Node Color By</label>
                  <select
                    value={settings.colorScheme3D}
                    onChange={(e) => update({ colorScheme3D: e.target.value as BlocColorScheme3D })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    {BLOC_COLOR_SCHEMES_3D.map((cs) => (
                      <option key={cs} value={cs}>
                        {COLOR_SCHEME_LABELS[cs]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Arrow Color By</label>
                  <select
                    value={settings.arrowColorScheme3D}
                    onChange={(e) => update({ arrowColorScheme3D: e.target.value as BlocArrowColorScheme3D })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    {BLOC_ARROW_COLOR_SCHEMES_3D.map((cs) => (
                      <option key={cs} value={cs}>
                        {ARROW_COLOR_LABELS[cs]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Size Scaling</label>
                  <select
                    value={settings.scalingMode3D}
                    onChange={(e) => update({ scalingMode3D: e.target.value as BlocScalingMode3D })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    {BLOC_SCALING_MODES_3D.map((sm) => (
                      <option key={sm} value={sm}>
                        {SCALING_LABELS[sm]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Node Labels</label>
                  <select
                    value={settings.labelMode3D}
                    onChange={(e) => update({ labelMode3D: e.target.value as BlocLabelMode3D })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    {BLOC_LABEL_MODES_3D.map((lm) => (
                      <option key={lm} value={lm}>
                        {LABEL_MODE_LABELS[lm]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                  Label Font ({settings.labelFontSize}px)
                  <input
                    type="range"
                    min={9}
                    max={16}
                    step={1}
                    value={settings.labelFontSize}
                    onChange={(e) => update({ labelFontSize: Number(e.target.value) })}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </label>
                <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                  Label Density ({settings.labelDensity})
                  <input
                    type="range"
                    min={12}
                    max={120}
                    step={4}
                    value={settings.labelDensity}
                    onChange={(e) => update({ labelDensity: Number(e.target.value) })}
                    className="w-full accent-[var(--pr-accent)]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.gridVisible}
                    onChange={(e) => update({ gridVisible: e.target.checked })}
                  />
                  <span>Show Grid</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.axesVisible}
                    onChange={(e) => update({ axesVisible: e.target.checked })}
                  />
                  <span>Show Axes</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showArrowLabels3D}
                    onChange={(e) => update({ showArrowLabels3D: e.target.checked })}
                  />
                  <span>Arrow Labels</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.sizeLegendVisible}
                    onChange={(e) => update({ sizeLegendVisible: e.target.checked })}
                  />
                  <span>Show Legend</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.clusterHulls3D}
                    onChange={(e) => update({ clusterHulls3D: e.target.checked })}
                  />
                  <span>Cluster Hulls</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.edgeBundling3D}
                    onChange={(e) => update({ edgeBundling3D: e.target.checked })}
                  />
                  <span>Bundle Parallel</span>
                </label>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={settings.showDirectionFlow}
                  onChange={(e) => update({ showDirectionFlow: e.target.checked })}
                />
                <span>Show Direction Flow (selected/presented paths)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={settings.recalculateFilteredMetrics}
                  onChange={(e) => update({ recalculateFilteredMetrics: e.target.checked })}
                />
                <span>Recalculate sizes when filtering arrows</span>
              </label>
            </section>
          </>
        )}

        {tab === 'layout' && (
          <section className="space-y-2.5">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)] mb-1">
                Active 3D Layout Mode
              </label>
              <select
                value={settings.activeLayout3D}
                onChange={(e) => update({ activeLayout3D: e.target.value as BlocLayoutType3D })}
                className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
              >
                {BLOC_LAYOUT_TYPES_3D.map((lt) => (
                  <option key={lt} value={lt}>
                    {LAYOUT_LABELS[lt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.flatNetwork}
                  onChange={(e) => update({ flatNetwork: e.target.checked })}
                />
                <span>Flat Network (z=0)</span>
              </label>
              <select
                value={settings.clusterGroupBy3D || 'group'}
                onChange={(e) => update({ clusterGroupBy3D: e.target.value === 'tag' ? 'tag' : 'group' })}
                className="ml-auto px-1.5 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[10px]"
              >
                <option value="group">Cluster: Group</option>
                <option value="tag">Cluster: Tag</option>
              </select>
            </div>

            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)] border-t border-[var(--pr-border)] pt-2">
              Force Physics Parameters
            </div>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">
              Repulsion ({settings.forceParams.repulsion.toFixed(2)})
              <input
                type="range"
                min={0.2}
                max={2.6}
                step={0.05}
                value={settings.forceParams.repulsion}
                onChange={(e) => updateForce({ repulsion: Number(e.target.value) })}
                className="w-full accent-[var(--pr-accent)]"
              />
            </label>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">
              Attraction ({settings.forceParams.attraction.toFixed(2)})
              <input
                type="range"
                min={0.2}
                max={2.6}
                step={0.05}
                value={settings.forceParams.attraction}
                onChange={(e) => updateForce({ attraction: Number(e.target.value) })}
                className="w-full accent-[var(--pr-accent)]"
              />
            </label>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">
              Link Distance ({Math.round(settings.forceParams.linkDistance)})
              <input
                type="range"
                min={36}
                max={220}
                step={4}
                value={settings.forceParams.linkDistance}
                onChange={(e) => updateForce({ linkDistance: Number(e.target.value) })}
                className="w-full accent-[var(--pr-accent)]"
              />
            </label>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">
              Center Gravity ({settings.forceParams.centerGravity.toFixed(2)})
              <input
                type="range"
                min={0}
                max={1.6}
                step={0.05}
                value={settings.forceParams.centerGravity}
                onChange={(e) => updateForce({ centerGravity: Number(e.target.value) })}
                className="w-full accent-[var(--pr-accent)]"
              />
            </label>
            <label className="block text-[11px] text-[var(--pr-text-secondary)]">
              Collision Padding ({Math.round(settings.forceParams.collisionPadding)})
              <input
                type="range"
                min={4}
                max={40}
                step={2}
                value={settings.forceParams.collisionPadding}
                onChange={(e) => updateForce({ collisionPadding: Number(e.target.value) })}
                className="w-full accent-[var(--pr-accent)]"
              />
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={settings.forceParams.importanceWeighted}
                onChange={(e) => updateForce({ importanceWeighted: e.target.checked })}
              />
              <span>Pull Primary arrows tighter than Supporting</span>
            </label>
          </section>
        )}

        {tab === 'camera' && (
          <section className="space-y-2.5">
            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={settings.orthographic3D}
                onChange={(e) => update({ orthographic3D: e.target.checked })}
              />
              <span>Orthographic Projection</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={settings.reducedMotion}
                onChange={(e) => update({ reducedMotion: e.target.checked })}
              />
              <span>Reduced Motion (instant camera transitions)</span>
            </label>

            <div className="border-t border-[var(--pr-border)] pt-2 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                2D Navigation &amp; New Arrow Defaults
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Mouse Wheel (2D)</label>
                  <select
                    value={settings.wheelBehavior2D}
                    onChange={(e) => update({ wheelBehavior2D: e.target.value === 'pan' ? 'pan' : 'zoom' })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    <option value="zoom">Zoom to Cursor</option>
                    <option value="pan">Scroll Pan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">Default Importance</label>
                  <select
                    value={settings.defaultEdgeImportance}
                    onChange={(e) => update({ defaultEdgeImportance: Number(e.target.value) as BlocEdgeImportance })}
                    className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    {BLOC_EDGE_IMPORTANCES.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}. {BLOC_IMPORTANCE_META[lvl].name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[10px] text-[var(--pr-text-secondary)]">Default New Arrow Line</label>
                <select
                  value={settings.defaultEdgeLine}
                  onChange={(e) => update({ defaultEdgeLine: e.target.value as BlocEdgeLine })}
                  className="w-full px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                >
                  {BLOC_EDGE_LINES.map((ln) => (
                    <option key={ln} value={ln}>
                      {ln}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>
        )}

        {tab === 'performance' && (
          <section className="space-y-2.5">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)] mb-1">
                3D Rendering Profile
              </label>
              <select
                value={settings.performanceMode3D}
                onChange={(e) => update({ performanceMode3D: e.target.value as BlocPerformanceMode3D })}
                className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
              >
                {BLOC_PERFORMANCE_MODES_3D.map((pm) => (
                  <option key={pm} value={pm}>
                    {PERF_LABELS[pm]}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-[var(--pr-text-secondary)] leading-relaxed">
              <strong>Auto</strong> adapts pixel ratio, geometry detail, and label budget for integrated graphics and
              large charts. 3D Space always renders on demand with flat matte shading (no shadows, bloom, or idle GPU
              loops).
            </p>
            <div className="p-2 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-1 text-[10px] text-[var(--pr-text-secondary)]">
              <div>• <strong>Low</strong>: 1× DPR, minimal sphere segments, fewer labels</div>
              <div>• <strong>Standard</strong>: up to 1.5× DPR, balanced detail</div>
              <div>• <strong>High</strong>: up to 2× DPR, smooth spheres &amp; dense labels</div>
            </div>
          </section>
        )}
      </div>

      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-t border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]">
        <button
          type="button"
          onClick={() => onChangeChartSettings(createDefaultBlocGraphSettings())}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
        {onSaveAsGlobalDefault && (
          <button
            type="button"
            onClick={() => onSaveAsGlobalDefault(settings)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
          >
            <Save className="w-3 h-3" /> Save as Default
          </button>
        )}
      </div>
    </div>
  );
};
