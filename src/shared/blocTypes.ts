/**
 * Authoritative renderer-independent domain model for Procurator Bloc Charts.
 * Shared across 2D Canvas Editor, 3D Space Viewer, SQLite persistence, Exporters, and Importers.
 */

export const BLOC_SHAPES = [
  'rectangle',
  'rounded',
  'circle',
  'decision',
  'sum',
  'branch',
  'text',
  'equation',
  'image',
] as const;

export type BlocShape = (typeof BLOC_SHAPES)[number];

export const BLOC_PORTS = ['auto', 'top', 'right', 'bottom', 'left'] as const;
export type BlocPort = (typeof BLOC_PORTS)[number];

export const BLOC_EDGE_LINES = ['solid', 'dotted', 'dashed', 'long-dashed', 'dash-dot', 'double'] as const;
export type BlocEdgeLine = (typeof BLOC_EDGE_LINES)[number];

export const BLOC_DASH_PATTERN_PRESETS = ['compact', 'wide', 'custom'] as const;
export type BlocDashPatternPreset = (typeof BLOC_DASH_PATTERN_PRESETS)[number];

export const BLOC_EDGE_ROUTES = ['straight', 'curved', 'smoothstep', 'orthogonal'] as const;
export type BlocEdgeRoute = (typeof BLOC_EDGE_ROUTES)[number];

export const BLOC_ARROWHEADS = ['arrow', 'open', 'none', 'both'] as const;
export type BlocArrowhead = (typeof BLOC_ARROWHEADS)[number];

export const BLOC_EDGE_DIRECTIONS = ['forward', 'bidirectional', 'none'] as const;
export type BlocEdgeDirection = (typeof BLOC_EDGE_DIRECTIONS)[number];

export const BLOC_EDGE_RELATIONSHIPS = [
  'signal',
  'control',
  'feedback',
  'dependency',
  'reference',
  'power',
  'custom',
] as const;
export type BlocEdgeRelationship = (typeof BLOC_EDGE_RELATIONSHIPS)[number];

export const BLOC_EDGE_IMPORTANCES = [1, 2, 3] as const;
export type BlocEdgeImportance = (typeof BLOC_EDGE_IMPORTANCES)[number];

export const BLOC_IMPORTANCE_META: Record<
  BlocEdgeImportance,
  { level: BlocEdgeImportance; name: string; defaultWidth: number; description: string }
> = {
  1: {
    level: 1,
    name: 'Supporting',
    defaultWidth: 1.5,
    description: 'Secondary notes, optional links, or background references.',
  },
  2: {
    level: 2,
    name: 'Important',
    defaultWidth: 3,
    description: 'Standard connections, data paths, and meaningful relationships.',
  },
  3: {
    level: 3,
    name: 'Primary',
    defaultWidth: 5,
    description: 'Main signal flow, critical paths, or highest-priority links.',
  },
};

export const BLOC_RELATIONSHIP_PRESETS: Array<{
  id: BlocEdgeRelationship;
  label: string;
  defaultLine: BlocEdgeLine;
  defaultDirection: BlocEdgeDirection;
  defaultImportance: BlocEdgeImportance;
}> = [
  { id: 'signal', label: 'Signal / Data', defaultLine: 'solid', defaultDirection: 'forward', defaultImportance: 3 },
  { id: 'control', label: 'Control', defaultLine: 'dashed', defaultDirection: 'forward', defaultImportance: 2 },
  { id: 'feedback', label: 'Feedback', defaultLine: 'long-dashed', defaultDirection: 'forward', defaultImportance: 2 },
  { id: 'dependency', label: 'Dependency', defaultLine: 'dotted', defaultDirection: 'forward', defaultImportance: 2 },
  { id: 'reference', label: 'Reference', defaultLine: 'dotted', defaultDirection: 'none', defaultImportance: 1 },
  { id: 'power', label: 'Power', defaultLine: 'double', defaultDirection: 'forward', defaultImportance: 3 },
  { id: 'custom', label: 'Custom', defaultLine: 'solid', defaultDirection: 'forward', defaultImportance: 2 },
];

export const BLOC_SIZE_MODES_3D = ['unique_neighbors', 'incoming', 'outgoing', 'uniform'] as const;
export type BlocSizeMode3D = (typeof BLOC_SIZE_MODES_3D)[number];

export const BLOC_COLOR_SCHEMES_3D = ['block', 'group', 'tag', 'degree'] as const;
export type BlocColorScheme3D = (typeof BLOC_COLOR_SCHEMES_3D)[number];

export const BLOC_LABEL_MODES_3D = ['always', 'nearby', 'hover'] as const;
export type BlocLabelMode3D = (typeof BLOC_LABEL_MODES_3D)[number];

export const BLOC_PRESENTATION_MODES = ['overview', 'guided', 'build', 'explore', 'compare', '3d'] as const;
export type BlocPresentationMode = (typeof BLOC_PRESENTATION_MODES)[number];

export const BLOC_IMPORTANCE_FILTERS = ['all', 'important_plus', 'primary_only'] as const;
export type BlocImportanceFilter = (typeof BLOC_IMPORTANCE_FILTERS)[number];

export const BLOC_APPEARANCE_PRESETS_3D = ['clean_network', 'dimensional', 'technical', 'presentation'] as const;
export type BlocAppearancePreset3D = (typeof BLOC_APPEARANCE_PRESETS_3D)[number];

export const BLOC_NODE_MATERIAL_MODES_3D = ['matte_flat', 'matte_lit'] as const;
export type BlocNodeMaterialMode3D = (typeof BLOC_NODE_MATERIAL_MODES_3D)[number];

export const BLOC_LAYOUT_TYPES_3D = ['manual', 'force', 'radial', 'hierarchical', 'cluster', 'flat'] as const;
export type BlocLayoutType3D = (typeof BLOC_LAYOUT_TYPES_3D)[number];

export const BLOC_ARROW_COLOR_SCHEMES_3D = ['edge', 'relationship', 'source_group', 'importance'] as const;
export type BlocArrowColorScheme3D = (typeof BLOC_ARROW_COLOR_SCHEMES_3D)[number];

export const BLOC_PERFORMANCE_MODES_3D = ['auto', 'low', 'standard', 'high'] as const;
export type BlocPerformanceMode3D = (typeof BLOC_PERFORMANCE_MODES_3D)[number];

export const BLOC_SCALING_MODES_3D = ['sqrt', 'log', 'capped'] as const;
export type BlocScalingMode3D = (typeof BLOC_SCALING_MODES_3D)[number];

export const DEFAULT_BLOC_NODE_SCALE_3D = 0.4;
export const MIN_BLOC_NODE_SCALE_3D = 0.2;
export const MAX_BLOC_NODE_SCALE_3D = 1.0;

export interface BlocSavedLayout3D {
  id: string;
  name: string;
  layoutType: BlocLayoutType3D;
  positions: Record<string, BlocPosition3D>;
  createdAt: string;
}

export interface BlocCameraBookmark3D {
  id: string;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  orthographic?: boolean;
}

export interface BlocPoint2D {
  x: number;
  y: number;
}

export interface BlocPosition3D {
  x: number;
  y: number;
  z: number;
  pinned?: boolean;
}

export interface BlocSumSigns {
  top?: '+' | '-' | '';
  right?: '+' | '-' | '';
  bottom?: '+' | '-' | '';
  left?: '+' | '-' | '';
}

export interface BlocBlock {
  id: string;
  title: string;
  description?: string;
  shape: BlocShape;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  borderColor?: string;
  icon?: string;
  tags?: string[];
  latex?: string;
  assetId?: string;
  locked?: boolean;
  compact?: boolean;
  groupId?: string | null;
  subchartId?: string | null;
  sumSigns?: BlocSumSigns;
  position3D?: BlocPosition3D;
}

export interface BlocEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  description?: string;
  color?: string;
  /** Resolved stroke width in px (derived from importance unless legacyStrokeWidth is preserved) */
  width?: number;
  importance?: BlocEdgeImportance;
  /** Preserved explicit non-default width on legacy charts without importance level */
  legacyStrokeWidth?: number;
  line?: BlocEdgeLine;
  dashPatternPreset?: BlocDashPatternPreset;
  dotSize?: number;
  dashLength?: number;
  gapLength?: number;
  route?: BlocEdgeRoute;
  arrowhead?: BlocArrowhead;
  direction?: BlocEdgeDirection;
  relationship?: BlocEdgeRelationship;
  relationshipLabel?: string;
  sourcePort?: BlocPort;
  targetPort?: BlocPort;
  bendPoints?: BlocPoint2D[];
  /** Optional explicit curve offset for reciprocal / parallel edges */
  curveOffset?: number;
}

export interface BlocGroup {
  id: string;
  title: string;
  color?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed?: boolean;
}

export interface BlocEmbeddedAsset {
  id: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  /** Managed file ID when persisted in local Procurator storage */
  fileId?: string;
  /** Data URL only used inside portable interchange / export payloads */
  dataUrl?: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface BlocCamera2D {
  x: number;
  y: number;
  zoom: number;
}

export interface BlocCamera3D {
  position: [number, number, number];
  target: [number, number, number];
}

export interface BlocViewSettings {
  gridSnap: boolean;
  gridSize: number;
  showMinimap: boolean;
  compactMode: boolean;
  sizeMode3D: BlocSizeMode3D;
  lowDetail3D: boolean;
}

export interface BlocForceParams3D {
  repulsion: number;
  attraction: number;
  linkDistance: number;
  centerGravity: number;
  collisionPadding: number;
  simulationStrength: number;
  importanceWeighted: boolean;
}

export interface BlocGraphSettings {
  gridVisible: boolean;
  axesVisible: boolean;
  flatNetwork: boolean;
  orthographic3D: boolean;
  nodeSizeMultiplier: number;
  connectionWidthMultiplier: number;
  recalculateFilteredMetrics: boolean;
  labelMode3D: BlocLabelMode3D;
  labelFontSize: number;
  labelDensity: number;
  showArrowLabels3D: boolean;
  dimmingStrength: number;
  colorScheme3D: BlocColorScheme3D;
  forceParams: BlocForceParams3D;
  wheelBehavior2D: 'zoom' | 'pan';
  defaultEdgeImportance: BlocEdgeImportance;
  defaultEdgeLine: BlocEdgeLine;
  defaultDashPreset: BlocDashPatternPreset;
  reducedMotion: boolean;
  /** V3 Advanced 3D Space additive fields */
  appearancePreset3D: BlocAppearancePreset3D;
  /** Compact rendered radius multiplier applied to base formula (6 + 4*sqrt(k)). Default 0.40 */
  nodeScaleFactor3D: number;
  nodeMaterialMode3D: BlocNodeMaterialMode3D;
  scalingMode3D: BlocScalingMode3D;
  arrowColorScheme3D: BlocArrowColorScheme3D;
  showDirectionFlow: boolean;
  edgeBundling3D: boolean;
  clusterHulls3D: boolean;
  activeLayout3D: BlocLayoutType3D;
  performanceMode3D: BlocPerformanceMode3D;
  sizeLegendVisible: boolean;
  hasExplicitNodeSize?: boolean;
  savedLayouts3D?: BlocSavedLayout3D[];
  cameraBookmarks3D?: BlocCameraBookmark3D[];
  collapsedClusterIds3D?: string[];
  clusterGroupBy3D?: 'group' | 'tag';
  autoTransitionInstant?: boolean;
}

export interface BlocPresentationStep {
  id: string;
  kind: 'block' | 'edge';
  targetId: string;
  sectionTitle?: string;
  speakerNotes?: string;
  showDescription?: boolean;
  showEquations?: boolean;
  showImages?: boolean;
  showLabels?: boolean;
  showLinks?: boolean;
  branchGroup?: string;
  camera3D?: BlocCamera3D;
  cameraBookmarkId?: string;
}

export interface BlocPresentationPlan {
  id: string;
  name: string;
  mode: BlocPresentationMode;
  startBlockId?: string | null;
  endBlockId?: string | null;
  steps: BlocPresentationStep[];
  branchChoices?: Record<string, string>;
  compareBlockIds?: string[];
  connectionFilter: BlocImportanceFilter;
  autoplaySeconds?: number;
  includeArrowSteps?: boolean;
}

export interface BlocDocument {
  schemaVersion: 1;
  blocks: BlocBlock[];
  edges: BlocEdge[];
  groups: BlocGroup[];
  presentationOrder: string[];
  presentationPlans?: BlocPresentationPlan[];
  activePresentationPlanId?: string | null;
  camera2D: BlocCamera2D;
  camera3D: BlocCamera3D;
  viewSettings: BlocViewSettings;
  graphSettings?: BlocGraphSettings;
  assets: BlocEmbeddedAsset[];
}

export interface BlocFolderRecord {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export type BlocFolder = BlocFolderRecord;

export interface BlocChartSummary {
  id: string;
  title: string;
  description: string;
  folderId: string | null;
  tags: string[];
  favorite: boolean;
  archived: boolean;
  thumbnailSvg: string;
  blockCount: number;
  edgeCount: number;
  revision: number;
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface BlocChartRecord extends BlocChartSummary {
  document: BlocDocument;
}

export interface BlocSnapshotRecord {
  id: string;
  chartId: string;
  label: string;
  blockCount: number;
  edgeCount: number;
  createdAt: string;
}

export interface BlocTemplateRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  isBuiltin?: boolean;
  document: BlocDocument;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_BLOC_WIDTH = 160;
export const DEFAULT_BLOC_HEIGHT = 76;

export function createDefaultBlocGraphSettings(): BlocGraphSettings {
  return {
    gridVisible: false,
    axesVisible: false,
    flatNetwork: false,
    orthographic3D: false,
    nodeSizeMultiplier: 1,
    connectionWidthMultiplier: 1,
    recalculateFilteredMetrics: false,
    labelMode3D: 'nearby',
    labelFontSize: 11,
    labelDensity: 48,
    showArrowLabels3D: false,
    dimmingStrength: 0.45,
    colorScheme3D: 'block',
    forceParams: {
      repulsion: 1,
      attraction: 1,
      linkDistance: 84,
      centerGravity: 0.35,
      collisionPadding: 14,
      simulationStrength: 0.85,
      importanceWeighted: false,
    },
    wheelBehavior2D: 'zoom',
    defaultEdgeImportance: 2,
    defaultEdgeLine: 'solid',
    defaultDashPreset: 'compact',
    reducedMotion: false,
    appearancePreset3D: 'clean_network',
    nodeScaleFactor3D: DEFAULT_BLOC_NODE_SCALE_3D,
    nodeMaterialMode3D: 'matte_flat',
    scalingMode3D: 'sqrt',
    arrowColorScheme3D: 'edge',
    showDirectionFlow: false,
    edgeBundling3D: false,
    clusterHulls3D: false,
    activeLayout3D: 'manual',
    performanceMode3D: 'auto',
    sizeLegendVisible: false,
    hasExplicitNodeSize: false,
    savedLayouts3D: [],
    cameraBookmarks3D: [],
    collapsedClusterIds3D: [],
    clusterGroupBy3D: 'group',
    autoTransitionInstant: false,
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeSavedLayouts3D(raw: unknown): BlocSavedLayout3D[] {
  if (!Array.isArray(raw)) return [];
  const out: BlocSavedLayout3D[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const l = item as Partial<BlocSavedLayout3D>;
    const id = typeof l.id === 'string' && l.id.trim() ? l.id.trim().slice(0, 80) : '';
    const name = typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 80) : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const positions: Record<string, BlocPosition3D> = {};
    if (l.positions && typeof l.positions === 'object') {
      for (const [bid, pos] of Object.entries(l.positions)) {
        if (!pos || typeof pos !== 'object') continue;
        const p = pos as Partial<BlocPosition3D>;
        if (Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)) && Number.isFinite(Number(p.z))) {
          positions[bid] = {
            x: Number(p.x),
            y: Number(p.y),
            z: Number(p.z),
            pinned: Boolean(p.pinned),
          };
        }
      }
    }
    out.push({
      id,
      name,
      layoutType: BLOC_LAYOUT_TYPES_3D.includes(l.layoutType as BlocLayoutType3D)
        ? (l.layoutType as BlocLayoutType3D)
        : 'manual',
      positions,
      createdAt: typeof l.createdAt === 'string' ? l.createdAt : new Date(0).toISOString(),
    });
    if (out.length >= 24) break;
  }
  return out;
}

function normalizeCameraBookmarks3D(raw: unknown): BlocCameraBookmark3D[] {
  if (!Array.isArray(raw)) return [];
  const out: BlocCameraBookmark3D[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Partial<BlocCameraBookmark3D>;
    const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim().slice(0, 80) : '';
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : '';
    if (!id || !name || seen.has(id)) continue;
    if (
      !Array.isArray(b.position) ||
      b.position.length !== 3 ||
      !b.position.every((n) => Number.isFinite(Number(n))) ||
      !Array.isArray(b.target) ||
      b.target.length !== 3 ||
      !b.target.every((n) => Number.isFinite(Number(n)))
    ) {
      continue;
    }
    seen.add(id);
    out.push({
      id,
      name,
      position: [Number(b.position[0]), Number(b.position[1]), Number(b.position[2])],
      target: [Number(b.target[0]), Number(b.target[1]), Number(b.target[2])],
      ...(typeof b.orthographic === 'boolean' ? { orthographic: b.orthographic } : {}),
    });
    if (out.length >= 24) break;
  }
  return out;
}

export function normalizeBlocGraphSettings(raw: unknown): BlocGraphSettings {
  const base = createDefaultBlocGraphSettings();
  if (!raw || typeof raw !== 'object') return base;
  const g = raw as Partial<BlocGraphSettings>;
  const fp = (g.forceParams && typeof g.forceParams === 'object' ? g.forceParams : {}) as Partial<BlocForceParams3D>;

  const rawMult = Number(g.nodeSizeMultiplier);
  const hasExplicitMult = Number.isFinite(rawMult) && Math.abs(rawMult - 1) > 1e-6;
  const hasExplicitFlag = typeof g.hasExplicitNodeSize === 'boolean' ? g.hasExplicitNodeSize : hasExplicitMult;
  const hasScaleFactor = Number.isFinite(Number(g.nodeScaleFactor3D));
  const preset: BlocAppearancePreset3D = BLOC_APPEARANCE_PRESETS_3D.includes(
    g.appearancePreset3D as BlocAppearancePreset3D
  )
    ? (g.appearancePreset3D as BlocAppearancePreset3D)
    : base.appearancePreset3D;

  const resolvedMaterialMode: BlocNodeMaterialMode3D = BLOC_NODE_MATERIAL_MODES_3D.includes(
    g.nodeMaterialMode3D as BlocNodeMaterialMode3D
  )
    ? (g.nodeMaterialMode3D as BlocNodeMaterialMode3D)
    : preset === 'dimensional' || preset === 'presentation'
      ? 'matte_lit'
      : 'matte_flat';

  return {
    gridVisible: Boolean(g.gridVisible),
    axesVisible: Boolean(g.axesVisible),
    flatNetwork: Boolean(g.flatNetwork),
    orthographic3D: Boolean(g.orthographic3D),
    nodeSizeMultiplier: clampNum(g.nodeSizeMultiplier, 0.2, 2.2, base.nodeSizeMultiplier),
    connectionWidthMultiplier: clampNum(g.connectionWidthMultiplier, 0.5, 2.5, base.connectionWidthMultiplier),
    recalculateFilteredMetrics: Boolean(g.recalculateFilteredMetrics),
    labelMode3D: BLOC_LABEL_MODES_3D.includes(g.labelMode3D as BlocLabelMode3D)
      ? (g.labelMode3D as BlocLabelMode3D)
      : base.labelMode3D,
    labelFontSize: clampNum(g.labelFontSize, 9, 18, base.labelFontSize),
    labelDensity: Math.round(clampNum(g.labelDensity, 8, 120, base.labelDensity)),
    showArrowLabels3D: Boolean(g.showArrowLabels3D),
    dimmingStrength: clampNum(g.dimmingStrength, 0.1, 0.85, base.dimmingStrength),
    colorScheme3D: BLOC_COLOR_SCHEMES_3D.includes(g.colorScheme3D as BlocColorScheme3D)
      ? (g.colorScheme3D as BlocColorScheme3D)
      : base.colorScheme3D,
    forceParams: {
      repulsion: clampNum(fp.repulsion, 0.2, 3, base.forceParams.repulsion),
      attraction: clampNum(fp.attraction, 0.2, 3, base.forceParams.attraction),
      linkDistance: clampNum(fp.linkDistance, 30, 240, base.forceParams.linkDistance),
      centerGravity: clampNum(fp.centerGravity, 0, 2, base.forceParams.centerGravity),
      collisionPadding: clampNum(fp.collisionPadding, 2, 48, base.forceParams.collisionPadding),
      simulationStrength: clampNum(fp.simulationStrength, 0.1, 2, base.forceParams.simulationStrength),
      importanceWeighted: Boolean(fp.importanceWeighted),
    },
    wheelBehavior2D: g.wheelBehavior2D === 'pan' ? 'pan' : 'zoom',
    defaultEdgeImportance:
      g.defaultEdgeImportance === 1 || g.defaultEdgeImportance === 2 || g.defaultEdgeImportance === 3
        ? g.defaultEdgeImportance
        : base.defaultEdgeImportance,
    defaultEdgeLine: BLOC_EDGE_LINES.includes(g.defaultEdgeLine as BlocEdgeLine)
      ? (g.defaultEdgeLine as BlocEdgeLine)
      : base.defaultEdgeLine,
    defaultDashPreset: BLOC_DASH_PATTERN_PRESETS.includes(g.defaultDashPreset as BlocDashPatternPreset)
      ? (g.defaultDashPreset as BlocDashPatternPreset)
      : base.defaultDashPreset,
    reducedMotion: Boolean(g.reducedMotion),
    appearancePreset3D: preset,
    nodeScaleFactor3D: hasScaleFactor
      ? clampNum(g.nodeScaleFactor3D, MIN_BLOC_NODE_SCALE_3D, MAX_BLOC_NODE_SCALE_3D, DEFAULT_BLOC_NODE_SCALE_3D)
      : base.nodeScaleFactor3D,
    nodeMaterialMode3D: resolvedMaterialMode,
    scalingMode3D: BLOC_SCALING_MODES_3D.includes(g.scalingMode3D as BlocScalingMode3D)
      ? (g.scalingMode3D as BlocScalingMode3D)
      : base.scalingMode3D,
    arrowColorScheme3D: BLOC_ARROW_COLOR_SCHEMES_3D.includes(g.arrowColorScheme3D as BlocArrowColorScheme3D)
      ? (g.arrowColorScheme3D as BlocArrowColorScheme3D)
      : base.arrowColorScheme3D,
    showDirectionFlow: Boolean(g.showDirectionFlow),
    edgeBundling3D: Boolean(g.edgeBundling3D),
    clusterHulls3D: Boolean(g.clusterHulls3D),
    activeLayout3D: BLOC_LAYOUT_TYPES_3D.includes(g.activeLayout3D as BlocLayoutType3D)
      ? (g.activeLayout3D as BlocLayoutType3D)
      : base.activeLayout3D,
    performanceMode3D: BLOC_PERFORMANCE_MODES_3D.includes(g.performanceMode3D as BlocPerformanceMode3D)
      ? (g.performanceMode3D as BlocPerformanceMode3D)
      : base.performanceMode3D,
    sizeLegendVisible: Boolean(g.sizeLegendVisible),
    hasExplicitNodeSize: hasExplicitFlag,
    savedLayouts3D: normalizeSavedLayouts3D(g.savedLayouts3D),
    cameraBookmarks3D: normalizeCameraBookmarks3D(g.cameraBookmarks3D),
    collapsedClusterIds3D: Array.isArray(g.collapsedClusterIds3D)
      ? g.collapsedClusterIds3D.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 64)
      : [],
    clusterGroupBy3D: g.clusterGroupBy3D === 'tag' ? 'tag' : 'group',
    autoTransitionInstant: Boolean(g.autoTransitionInstant),
  };
}

export function createEmptyBlocDocument(): BlocDocument {
  return {
    schemaVersion: 1,
    blocks: [],
    edges: [],
    groups: [],
    presentationOrder: [],
    presentationPlans: [],
    activePresentationPlanId: null,
    camera2D: { x: 0, y: 0, zoom: 1 },
    camera3D: { position: [0, 80, 260], target: [0, 0, 0] },
    viewSettings: {
      gridSnap: true,
      gridSize: 20,
      showMinimap: false,
      compactMode: false,
      sizeMode3D: 'unique_neighbors',
      lowDetail3D: false,
    },
    graphSettings: createDefaultBlocGraphSettings(),
    assets: [],
  };
}

export function normalizeBlocDocument(raw: unknown): BlocDocument {
  const base = createEmptyBlocDocument();
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as Partial<BlocDocument>;

  const seenBlockIds = new Set<string>();
  const blocks: BlocBlock[] = [];
  if (Array.isArray(d.blocks)) {
    for (const item of d.blocks) {
      if (!item || typeof item !== 'object') continue;
      const b = item as Partial<BlocBlock>;
      const id = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : '';
      if (!id || seenBlockIds.has(id)) continue;
      seenBlockIds.add(id);
      const shape: BlocShape = BLOC_SHAPES.includes(b.shape as BlocShape) ? (b.shape as BlocShape) : 'rounded';
      const defaultW = shape === 'sum' ? 56 : shape === 'branch' ? 24 : shape === 'circle' ? 96 : DEFAULT_BLOC_WIDTH;
      const defaultH = shape === 'sum' ? 56 : shape === 'branch' ? 24 : shape === 'circle' ? 96 : DEFAULT_BLOC_HEIGHT;
      const x = Number.isFinite(Number(b.x)) ? Number(b.x) : 0;
      const y = Number.isFinite(Number(b.y)) ? Number(b.y) : 0;
      const width = Number.isFinite(Number(b.width)) && Number(b.width) >= 16 ? Number(b.width) : defaultW;
      const height = Number.isFinite(Number(b.height)) && Number(b.height) >= 16 ? Number(b.height) : defaultH;
      const pos3 =
        b.position3D &&
        typeof b.position3D === 'object' &&
        Number.isFinite(Number(b.position3D.x)) &&
        Number.isFinite(Number(b.position3D.y)) &&
        Number.isFinite(Number(b.position3D.z))
          ? {
              x: Number(b.position3D.x),
              y: Number(b.position3D.y),
              z: Number(b.position3D.z),
              pinned: Boolean(b.position3D.pinned),
            }
          : undefined;

      blocks.push({
        id,
        title: typeof b.title === 'string' ? b.title : '',
        description: typeof b.description === 'string' ? b.description : undefined,
        shape,
        x,
        y,
        width,
        height,
        color: typeof b.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.color.trim()) ? b.color.trim() : undefined,
        borderColor:
          typeof b.borderColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.borderColor.trim())
            ? b.borderColor.trim()
            : undefined,
        icon: typeof b.icon === 'string' ? b.icon.slice(0, 48) : undefined,
        tags: Array.isArray(b.tags)
          ? b.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
          : undefined,
        latex: typeof b.latex === 'string' ? b.latex : undefined,
        assetId: typeof b.assetId === 'string' && b.assetId.trim() ? b.assetId.trim() : undefined,
        locked: Boolean(b.locked),
        compact: Boolean(b.compact),
        groupId: typeof b.groupId === 'string' && b.groupId.trim() ? b.groupId.trim() : null,
        subchartId: typeof b.subchartId === 'string' && b.subchartId.trim() ? b.subchartId.trim() : null,
        sumSigns: b.sumSigns && typeof b.sumSigns === 'object' ? { ...b.sumSigns } : undefined,
        position3D: pos3,
      });
    }
  }

  const seenEdgeIds = new Set<string>();
  const edges: BlocEdge[] = [];
  if (Array.isArray(d.edges)) {
    for (const item of d.edges) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Partial<BlocEdge>;
      const id = typeof e.id === 'string' && e.id.trim() ? e.id.trim() : '';
      const source = typeof e.source === 'string' ? e.source.trim() : '';
      const target = typeof e.target === 'string' ? e.target.trim() : '';
      if (!id || seenEdgeIds.has(id) || !seenBlockIds.has(source) || !seenBlockIds.has(target)) continue;
      seenEdgeIds.add(id);

      const hasExplicitImportance = e.importance === 1 || e.importance === 2 || e.importance === 3;
      const importance: BlocEdgeImportance = hasExplicitImportance ? (e.importance as BlocEdgeImportance) : 2;
      const rawWidth = Number.isFinite(Number(e.width)) && Number(e.width) > 0 ? Math.min(12, Number(e.width)) : undefined;
      const explicitLegacyWidth =
        Number.isFinite(Number(e.legacyStrokeWidth)) && Number(e.legacyStrokeWidth) > 0
          ? Math.min(12, Number(e.legacyStrokeWidth))
          : !hasExplicitImportance && rawWidth !== undefined && rawWidth !== 2 && rawWidth !== 3
            ? rawWidth
            : undefined;
      const resolvedWidth = explicitLegacyWidth ?? BLOC_IMPORTANCE_META[importance].defaultWidth;

      const rawArrowhead: BlocArrowhead = BLOC_ARROWHEADS.includes(e.arrowhead as BlocArrowhead)
        ? (e.arrowhead as BlocArrowhead)
        : 'arrow';
      const direction: BlocEdgeDirection = BLOC_EDGE_DIRECTIONS.includes(e.direction as BlocEdgeDirection)
        ? (e.direction as BlocEdgeDirection)
        : rawArrowhead === 'both'
          ? 'bidirectional'
          : rawArrowhead === 'none'
            ? 'none'
            : 'forward';
      const normalizedArrowhead: BlocArrowhead =
        direction === 'bidirectional'
          ? 'both'
          : direction === 'none'
            ? 'none'
            : rawArrowhead === 'open'
              ? 'open'
              : 'arrow';

      const bendPoints = Array.isArray(e.bendPoints)
        ? e.bendPoints
            .filter((p) => p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
            .map((p) => ({ x: Number(p.x), y: Number(p.y) }))
        : undefined;

      edges.push({
        id,
        source,
        target,
        label: typeof e.label === 'string' ? e.label : '',
        description: typeof e.description === 'string' && e.description ? e.description.slice(0, 2000) : undefined,
        color: typeof e.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(e.color.trim()) ? e.color.trim() : undefined,
        width: resolvedWidth,
        importance,
        ...(explicitLegacyWidth !== undefined ? { legacyStrokeWidth: explicitLegacyWidth } : {}),
        line: BLOC_EDGE_LINES.includes(e.line as BlocEdgeLine) ? (e.line as BlocEdgeLine) : 'solid',
        ...(BLOC_DASH_PATTERN_PRESETS.includes(e.dashPatternPreset as BlocDashPatternPreset)
          ? { dashPatternPreset: e.dashPatternPreset as BlocDashPatternPreset }
          : {}),
        ...(Number.isFinite(Number(e.dotSize)) && Number(e.dotSize) >= 1
          ? { dotSize: clampNum(e.dotSize, 1, 12, 3) }
          : {}),
        ...(Number.isFinite(Number(e.dashLength)) && Number(e.dashLength) >= 2
          ? { dashLength: clampNum(e.dashLength, 2, 48, 8) }
          : {}),
        ...(Number.isFinite(Number(e.gapLength)) && Number(e.gapLength) >= 2
          ? { gapLength: clampNum(e.gapLength, 2, 48, 6) }
          : {}),
        route: BLOC_EDGE_ROUTES.includes(e.route as BlocEdgeRoute) ? (e.route as BlocEdgeRoute) : 'curved',
        arrowhead: normalizedArrowhead,
        direction,
        ...(BLOC_EDGE_RELATIONSHIPS.includes(e.relationship as BlocEdgeRelationship)
          ? { relationship: e.relationship as BlocEdgeRelationship }
          : {}),
        ...(typeof e.relationshipLabel === 'string' && e.relationshipLabel.trim()
          ? { relationshipLabel: e.relationshipLabel.trim().slice(0, 80) }
          : {}),
        sourcePort: BLOC_PORTS.includes(e.sourcePort as BlocPort) ? (e.sourcePort as BlocPort) : 'auto',
        targetPort: BLOC_PORTS.includes(e.targetPort as BlocPort) ? (e.targetPort as BlocPort) : 'auto',
        bendPoints: bendPoints && bendPoints.length > 0 ? bendPoints : undefined,
        curveOffset: Number.isFinite(Number(e.curveOffset)) ? Number(e.curveOffset) : undefined,
      });
    }
  }

  const seenGroupIds = new Set<string>();
  const groups: BlocGroup[] = [];
  if (Array.isArray(d.groups)) {
    for (const g of d.groups) {
      if (!g || typeof g !== 'object') continue;
      const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim() : '';
      if (!id || seenGroupIds.has(id)) continue;
      seenGroupIds.add(id);
      groups.push({
        id,
        title: typeof g.title === 'string' ? g.title : 'Group',
        color: typeof g.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(g.color.trim()) ? g.color.trim() : undefined,
        x: Number.isFinite(Number(g.x)) ? Number(g.x) : 0,
        y: Number.isFinite(Number(g.y)) ? Number(g.y) : 0,
        width: Number.isFinite(Number(g.width)) && Number(g.width) > 40 ? Number(g.width) : 320,
        height: Number.isFinite(Number(g.height)) && Number(g.height) > 40 ? Number(g.height) : 200,
        collapsed: Boolean(g.collapsed),
      });
    }
  }

  const presentationOrder = Array.isArray(d.presentationOrder)
    ? d.presentationOrder.filter((id): id is string => typeof id === 'string' && seenBlockIds.has(id))
    : [];

  const presentationPlans: BlocPresentationPlan[] = [];
  const seenPlanIds = new Set<string>();
  if (Array.isArray(d.presentationPlans)) {
    for (const p of d.presentationPlans) {
      if (!p || typeof p !== 'object') continue;
      const pid = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
      if (!pid || seenPlanIds.has(pid)) continue;
      seenPlanIds.add(pid);
      const steps: BlocPresentationStep[] = Array.isArray(p.steps)
        ? p.steps
            .filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && typeof s.targetId === 'string')
            .map((s) => ({
              id: String(s.id).trim() || `step-${Math.random().toString(36).slice(2, 8)}`,
              kind: s.kind === 'edge' ? 'edge' : 'block',
              targetId: String(s.targetId).trim(),
              ...(typeof s.sectionTitle === 'string' && s.sectionTitle.trim() ? { sectionTitle: s.sectionTitle.slice(0, 140) } : {}),
              ...(typeof s.speakerNotes === 'string' && s.speakerNotes ? { speakerNotes: s.speakerNotes.slice(0, 4000) } : {}),
              showDescription: s.showDescription !== false,
              showEquations: s.showEquations !== false,
              showImages: s.showImages !== false,
              showLabels: s.showLabels !== false,
              showLinks: s.showLinks !== false,
              ...(typeof s.branchGroup === 'string' && s.branchGroup.trim() ? { branchGroup: s.branchGroup.slice(0, 80) } : {}),
              ...(s.camera3D &&
              typeof s.camera3D === 'object' &&
              Array.isArray(s.camera3D.position) &&
              s.camera3D.position.length === 3 &&
              Array.isArray(s.camera3D.target) &&
              s.camera3D.target.length === 3 &&
              s.camera3D.position.every((n) => Number.isFinite(Number(n))) &&
              s.camera3D.target.every((n) => Number.isFinite(Number(n)))
                ? {
                    camera3D: {
                      position: [Number(s.camera3D.position[0]), Number(s.camera3D.position[1]), Number(s.camera3D.position[2])],
                      target: [Number(s.camera3D.target[0]), Number(s.camera3D.target[1]), Number(s.camera3D.target[2])],
                    },
                  }
                : {}),
              ...(typeof s.cameraBookmarkId === 'string' && s.cameraBookmarkId.trim()
                ? { cameraBookmarkId: s.cameraBookmarkId.trim().slice(0, 80) }
                : {}),
            }))
        : [];
      const branchChoices: Record<string, string> = {};
      if (p.branchChoices && typeof p.branchChoices === 'object') {
        for (const [k, v] of Object.entries(p.branchChoices)) {
          if (typeof v === 'string' && v.trim()) branchChoices[k] = v.trim();
        }
      }
      presentationPlans.push({
        id: pid,
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 120) : 'Presentation Plan',
        mode: BLOC_PRESENTATION_MODES.includes(p.mode as BlocPresentationMode)
          ? (p.mode as BlocPresentationMode)
          : 'guided',
        startBlockId: typeof p.startBlockId === 'string' && p.startBlockId.trim() ? p.startBlockId.trim() : null,
        endBlockId: typeof p.endBlockId === 'string' && p.endBlockId.trim() ? p.endBlockId.trim() : null,
        steps,
        ...(Object.keys(branchChoices).length > 0 ? { branchChoices } : {}),
        ...(Array.isArray(p.compareBlockIds)
          ? { compareBlockIds: p.compareBlockIds.filter((id): id is string => typeof id === 'string' && seenBlockIds.has(id)) }
          : {}),
        connectionFilter: BLOC_IMPORTANCE_FILTERS.includes(p.connectionFilter as BlocImportanceFilter)
          ? (p.connectionFilter as BlocImportanceFilter)
          : 'all',
        autoplaySeconds: clampNum(p.autoplaySeconds, 2, 60, 5),
        includeArrowSteps: Boolean(p.includeArrowSteps),
      });
    }
  }

  const cam2 =
    d.camera2D && typeof d.camera2D === 'object'
      ? {
          x: Number.isFinite(Number(d.camera2D.x)) ? Number(d.camera2D.x) : 0,
          y: Number.isFinite(Number(d.camera2D.y)) ? Number(d.camera2D.y) : 0,
          zoom: Number.isFinite(Number(d.camera2D.zoom)) ? Math.max(0.1, Math.min(4, Number(d.camera2D.zoom))) : 1,
        }
      : base.camera2D;

  const cam3: BlocCamera3D =
    d.camera3D &&
    typeof d.camera3D === 'object' &&
    Array.isArray(d.camera3D.position) &&
    d.camera3D.position.length === 3 &&
    Array.isArray(d.camera3D.target) &&
    d.camera3D.target.length === 3 &&
    d.camera3D.position.every((n) => Number.isFinite(Number(n))) &&
    d.camera3D.target.every((n) => Number.isFinite(Number(n)))
      ? {
          position: [Number(d.camera3D.position[0]), Number(d.camera3D.position[1]), Number(d.camera3D.position[2])],
          target: [Number(d.camera3D.target[0]), Number(d.camera3D.target[1]), Number(d.camera3D.target[2])],
        }
      : base.camera3D;

  const vs = d.viewSettings && typeof d.viewSettings === 'object' ? d.viewSettings : ({} as Partial<BlocViewSettings>);
  const viewSettings: BlocViewSettings = {
    gridSnap: vs.gridSnap !== false,
    gridSize: Number.isFinite(Number(vs.gridSize)) && Number(vs.gridSize) >= 5 ? Math.min(100, Number(vs.gridSize)) : 20,
    showMinimap: Boolean(vs.showMinimap),
    compactMode: Boolean(vs.compactMode),
    sizeMode3D: BLOC_SIZE_MODES_3D.includes(vs.sizeMode3D as BlocSizeMode3D)
      ? (vs.sizeMode3D as BlocSizeMode3D)
      : 'unique_neighbors',
    lowDetail3D: Boolean(vs.lowDetail3D),
  };

  const graphSettings = normalizeBlocGraphSettings(d.graphSettings);

  const assets: BlocEmbeddedAsset[] = [];
  const seenAssets = new Set<string>();
  if (Array.isArray(d.assets)) {
    for (const a of d.assets) {
      if (!a || typeof a !== 'object') continue;
      const id = typeof a.id === 'string' && a.id.trim() ? a.id.trim() : '';
      if (!id || seenAssets.has(id)) continue;
      if (
        a.mimeType !== 'image/png' &&
        a.mimeType !== 'image/jpeg' &&
        a.mimeType !== 'image/webp' &&
        a.mimeType !== 'image/gif'
      ) {
        continue;
      }
      seenAssets.add(id);
      assets.push({
        id,
        mimeType: a.mimeType,
        fileId: typeof a.fileId === 'string' && a.fileId.trim() ? a.fileId.trim() : undefined,
        dataUrl: typeof a.dataUrl === 'string' && a.dataUrl.startsWith(`data:${a.mimeType};base64,`) ? a.dataUrl : undefined,
        width: Number.isFinite(Number(a.width)) ? Number(a.width) : undefined,
        height: Number.isFinite(Number(a.height)) ? Number(a.height) : undefined,
        alt: typeof a.alt === 'string' ? a.alt.slice(0, 200) : undefined,
      });
    }
  }

  return {
    schemaVersion: 1,
    blocks,
    edges,
    groups,
    presentationOrder,
    presentationPlans,
    activePresentationPlanId:
      typeof d.activePresentationPlanId === 'string' && seenPlanIds.has(d.activePresentationPlanId)
        ? d.activePresentationPlanId
        : null,
    camera2D: cam2,
    camera3D: cam3,
    viewSettings,
    graphSettings,
    assets,
  };
}
