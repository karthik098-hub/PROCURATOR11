import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Bookmark,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Filter,
  GitBranch,
  Layers,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Presentation,
  RotateCcw,
  Route,
  Search,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLOC_APPEARANCE_PRESET_SPECS,
  applySmallMatteNodesPreset,
  assignEdgeGeometrySlots,
  buildGuidedPresentationSequence,
  computeBlockMetrics,
  computeCompactNodeRadius,
  computeEdgeBundles3D,
  computeFlatNetworkPositions,
  computeGroupClustersLayout3D,
  computeHierarchicalLayout3D,
  computeRadialLayout3D,
  filterEdgesByImportance,
  getAppearancePresetOverrides,
  getEdgeImportance,
  getNeighborhood,
  resolve3DPositions,
  resolveArrowColorForScheme,
  resolveEdgeStrokeStyle,
  traceDirectedPath,
  type BlocBlockMetrics,
  type BlocClusterRegion3D,
  type BlocTracePathResult,
  type EdgeGeometrySlot,
} from '../../../shared/blocGraph';
import {
  BLOC_APPEARANCE_PRESETS_3D,
  BLOC_IMPORTANCE_META,
  createDefaultBlocGraphSettings,
  normalizeBlocGraphSettings,
  type BlocAppearancePreset3D,
  type BlocBlock,
  type BlocCamera2D,
  type BlocCamera3D,
  type BlocCameraBookmark3D,
  type BlocChartRecord,
  type BlocDocument,
  type BlocEdge,
  type BlocEdgeImportance,
  type BlocGraphSettings,
  type BlocImportanceFilter,
  type BlocLayoutType3D,
  type BlocPosition3D,
  type BlocPresentationMode,
  type BlocPresentationPlan,
  type BlocSavedLayout3D,
  type BlocSizeMode3D,
} from '../../../shared/blocTypes';
import { BlocEdgeInspector } from './BlocEdgeInspector';
import { BlocFullscreenStrip } from './BlocFullscreenStrip';
import { BlocGraphSettingsPanel } from './BlocGraphSettingsPanel';
import { BlocPresentationHUD } from './BlocPresentationHUD';
import { BlocPresentationModal } from './BlocPresentationModal';
import { useBlocFullscreen, type UseBlocFullscreenResult } from './useBlocFullscreen';

interface BlocSpace3DProps {
  chart: BlocChartRecord;
  saveState: 'saved' | 'saving' | 'error' | 'conflict';
  selectedBlockIds: string[];
  selectedEdgeIds?: string[];
  selectedEdgeId: string | null;
  globalGraphSettings?: BlocGraphSettings | null;
  activePresentationPlan?: BlocPresentationPlan | null;
  onSelectBlocks: (ids: string[]) => void;
  onSelectEdges?: (ids: string[]) => void;
  onSelectEdge: (id: string | null) => void;
  onChangeDocument: (nextDoc: BlocDocument, opts?: { recordUndo?: boolean }) => void;
  onPersistViewport?: (patch: {
    camera2D?: BlocCamera2D;
    camera3D?: BlocCamera3D;
    graphSettings?: BlocGraphSettings;
  }) => void;
  onSaveGlobalGraphSettings?: (next: BlocGraphSettings) => void;
  onChangePresentationPlan?: (plan: BlocPresentationPlan | null) => void;
  onBackTo2D: () => void;
  onBackToLibrary: () => void;
  onOpenExport: (snapshot3DDataUrl?: string | null) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
  initialReadableMode?: boolean;
  fullscreenController?: UseBlocFullscreenResult;
  onRequestSwitchView?: (nextView: '2d' | '3d', opts?: { readable?: boolean; fullscreen?: boolean }) => void;
}

interface ProjectedLabel {
  id: string;
  title: string;
  x: number;
  y: number;
  selected: boolean;
  hovered: boolean;
  dimmed: boolean;
  uniqueNeighborCount: number;
}

interface ProjectedEdgeLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  dimmed: boolean;
  selected: boolean;
}

interface EdgeCurveData {
  curve: THREE.Curve<THREE.Vector3>;
  points: THREE.Vector3[];
  doubleOffsetVec: THREE.Vector3;
  headPos: THREE.Vector3 | null;
  headDir: THREE.Vector3 | null;
  secondHeadPos: THREE.Vector3 | null;
  secondHeadDir: THREE.Vector3 | null;
  midPoint: THREE.Vector3;
}

interface EdgeVisualEntry {
  edge: BlocEdge;
  group: THREE.Group;
  lines: Line2[];
  lineMaterials: LineMaterial[];
  dotsMesh: THREE.InstancedMesh | null;
  dotsMaterial: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial | null;
  headMesh: THREE.Mesh | null;
  secondHeadMesh: THREE.Mesh | null;
  headMaterial: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial | null;
  pickMesh: THREE.Mesh;
  slot: EdgeGeometrySlot;
  curve: THREE.Curve<THREE.Vector3>;
  midPoint: THREE.Vector3;
}

interface BundlePopoverState {
  x: number;
  y: number;
  edges: BlocEdge[];
}

const SIZE_MODE_LABELS: Record<BlocSizeMode3D, { label: string; formula: string }> = {
  unique_neighbors: {
    label: 'Unique Neighbors',
    formula: 'r = 6 + 4·√(unique neighbors)',
  },
  incoming: {
    label: 'Incoming Arrows',
    formula: 'r = 6 + 4·√(incoming)',
  },
  outgoing: {
    label: 'Outgoing Arrows',
    formula: 'r = 6 + 4·√(outgoing)',
  },
  uniform: {
    label: 'Uniform Size',
    formula: 'r = 10 (uniform)',
  },
};

const DEFAULT_SPHERE_COLOR = '#3B82F6';
const DEFAULT_ARROW_COLOR = '#64748B';
const SCHEME_PALETTE = ['#3B82F6', '#0D9488', '#8B5CF6', '#EA580C', '#EC4899', '#16A34A', '#EAB308', '#06B6D4'];

function detectSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      return /SwiftShader|llvmpipe|Software|Mesa OffScreen|Basic Render Driver/i.test(rendererName);
    }
    const baseRenderer = String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|Software/i.test(baseRenderer);
  } catch {
    return false;
  }
}

function getThemeHex(varName: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw) || /^#[0-9a-fA-F]{3}$/.test(raw)) return raw;
  return fallback;
}

function isDarkHex(hex: string): boolean {
  const c = new THREE.Color(hex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum < 0.45;
}

function hashColorFromPalette(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return SCHEME_PALETTE[Math.abs(h) % SCHEME_PALETTE.length];
}

function degreeColor(count: number, maxCount: number): string {
  if (maxCount <= 0 || count === 0) return '#64748B';
  const t = Math.min(1, count / Math.max(1, maxCount));
  if (t < 0.33) return '#0D9488';
  if (t < 0.66) return '#3B82F6';
  if (t < 0.85) return '#F59E0B';
  return '#F43F5E';
}

function buildEdgeCurveData(
  edge: BlocEdge,
  posA: THREE.Vector3,
  posB: THREE.Vector3,
  rA: number,
  rB: number,
  slot: EdgeGeometrySlot,
  effectiveWidth: number,
  hasStartArrow: boolean,
  hasEndArrow: boolean,
  lowDetail: boolean
): EdgeCurveData {
  const coneLen = Math.max(2.6, Math.min(6.4, 2.35 + effectiveWidth * 0.55));

  if (edge.source === edge.target) {
    const loopR = rA + 10 + slot.parallelIndex * 4.5;
    const p0 = posA.clone().add(new THREE.Vector3(rA * 0.72, rA * 0.72, 0));
    const p1 = posA.clone().add(new THREE.Vector3(loopR * 1.15, loopR * 1.2, 5));
    const p2 = posA.clone().add(new THREE.Vector3(-loopR * 1.15, loopR * 1.2, -5));
    const p3 = posA.clone().add(new THREE.Vector3(-rA * 0.72, rA * 0.72, 0));
    const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    const tangent = curve.getTangent(0.96).normalize();
    const headPos = p3.clone().sub(tangent.clone().multiplyScalar(coneLen * 0.45));
    return {
      curve,
      points: curve.getPoints(lowDetail ? 16 : 28),
      doubleOffsetVec: new THREE.Vector3(0, 0, 1),
      headPos: hasEndArrow ? headPos : null,
      headDir: tangent,
      secondHeadPos: null,
      secondHeadDir: null,
      midPoint: curve.getPoint(0.5),
    };
  }

  const delta = posB.clone().sub(posA);
  const dist = delta.length();
  const dir = dist > 0.001 ? delta.clone().divideScalar(dist) : new THREE.Vector3(1, 0, 0);

  let bendOffset = edge.curveOffset ?? 0;
  if (bendOffset === 0) {
    if (slot.parallelCount > 1) {
      const spread = (slot.parallelIndex - (slot.parallelCount - 1) / 2) * 14;
      bendOffset = slot.hasReciprocal ? (spread >= 0 ? spread + 12 : spread - 5) : spread;
    } else if (slot.hasReciprocal) {
      bendOffset = 12;
    }
  }

  const refUp = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(dir, refUp).normalize();

  const startGap = rA + (hasStartArrow ? 1.05 : 0.45);
  const endGap = rB + (hasEndArrow ? 1.05 : 0.45);

  if (Math.abs(bendOffset) < 0.01) {
    const startPt = posA.clone().add(dir.clone().multiplyScalar(Math.min(startGap, dist * 0.45)));
    const tipPt = posB.clone().sub(dir.clone().multiplyScalar(Math.min(endGap, dist * 0.45)));
    const shaftStart = hasStartArrow
      ? startPt.clone().add(dir.clone().multiplyScalar(Math.min(coneLen * 0.75, startPt.distanceTo(tipPt) * 0.35)))
      : startPt;
    const shaftEnd = hasEndArrow
      ? tipPt.clone().sub(dir.clone().multiplyScalar(Math.min(coneLen * 0.75, startPt.distanceTo(tipPt) * 0.35)))
      : tipPt;
    const curve = new THREE.LineCurve3(shaftStart, shaftEnd);
    return {
      curve,
      points: [shaftStart, shaftEnd],
      doubleOffsetVec: side.clone(),
      headPos: hasEndArrow ? tipPt.clone().sub(dir.clone().multiplyScalar(coneLen * 0.5)) : null,
      headDir: dir,
      secondHeadPos: hasStartArrow ? startPt.clone().add(dir.clone().multiplyScalar(coneLen * 0.5)) : null,
      secondHeadDir: hasStartArrow ? dir.clone().negate() : null,
      midPoint: shaftStart.clone().add(shaftEnd).multiplyScalar(0.5),
    };
  }

  const mid = posA.clone().add(posB).multiplyScalar(0.5).add(side.clone().multiplyScalar(bendOffset));
  const startDir = mid.clone().sub(posA).normalize();
  const endFromMid = posB.clone().sub(mid).normalize();
  const startPt = posA.clone().add(startDir.clone().multiplyScalar(startGap));
  const tipPt = posB.clone().sub(endFromMid.clone().multiplyScalar(endGap));
  const shaftStart = hasStartArrow
    ? startPt.clone().add(startDir.clone().multiplyScalar(coneLen * 0.75))
    : startPt;
  const shaftEnd = hasEndArrow
    ? tipPt.clone().sub(endFromMid.clone().multiplyScalar(coneLen * 0.75))
    : tipPt;

  const curve = new THREE.QuadraticBezierCurve3(shaftStart, mid, shaftEnd);
  const endTangent = curve.getTangent(1).normalize();
  const startTangent = curve.getTangent(0).normalize().negate();

  return {
    curve,
    points: curve.getPoints(lowDetail ? 12 : 22),
    doubleOffsetVec: side.clone(),
    headPos: hasEndArrow ? tipPt.clone().sub(endTangent.clone().multiplyScalar(coneLen * 0.5)) : null,
    headDir: endTangent,
    secondHeadPos: hasStartArrow ? startPt.clone().sub(startTangent.clone().multiplyScalar(coneLen * 0.5)) : null,
    secondHeadDir: hasStartArrow ? startTangent : null,
    midPoint: curve.getPoint(0.5),
  };
}

function populateLineGeometry(geom: LineGeometry, pts: THREE.Vector3[]) {
  const flat: number[] = [];
  for (const p of pts) {
    flat.push(p.x, p.y, p.z);
  }
  geom.setPositions(flat);
}

function updateDottedInstancedMesh(
  inst: THREE.InstancedMesh,
  curve: THREE.Curve<THREE.Vector3>,
  gapWorld: number,
  dotScale: number
) {
  const length = Math.max(1, curve.getLength());
  const step = Math.max(3.6, gapWorld);
  const maxInst = inst.instanceMatrix.count;
  const count = Math.max(2, Math.min(maxInst, Math.floor(length / step) + 1));
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const u = count === 1 ? 0.5 : i / (count - 1);
    const pt = curve.getPointAt(u);
    dummy.position.copy(pt);
    dummy.scale.setScalar(dotScale);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.count = count;
  inst.instanceMatrix.needsUpdate = true;
}

export const BlocSpace3D: React.FC<BlocSpace3DProps> = ({
  chart,
  saveState,
  selectedBlockIds,
  selectedEdgeIds: selectedEdgeIdsProp,
  selectedEdgeId,
  globalGraphSettings,
  activePresentationPlan,
  onSelectBlocks,
  onSelectEdges: onSelectEdgesProp,
  onSelectEdge,
  onChangeDocument,
  onPersistViewport,
  onSaveGlobalGraphSettings,
  onChangePresentationPlan,
  onBackTo2D,
  onBackToLibrary,
  onOpenExport,
  onToast,
  initialReadableMode = false,
  fullscreenController,
  onRequestSwitchView,
}) => {
  const doc = chart.document;
  const rootWrapRef = useRef<HTMLDivElement | null>(null);
  const primarySelectedId = selectedBlockIds[0] || null;
  const selectedEdgeIds = useMemo(
    () => (selectedEdgeIdsProp !== undefined ? selectedEdgeIdsProp : selectedEdgeId ? [selectedEdgeId] : []),
    [selectedEdgeIdsProp, selectedEdgeId]
  );

  const selectEdgeList = useCallback(
    (ids: string[]) => {
      if (onSelectEdgesProp) {
        onSelectEdgesProp(ids);
      } else {
        onSelectEdge(ids[0] || null);
      }
    },
    [onSelectEdge, onSelectEdgesProp]
  );

  const graphSettings = useMemo(
    () => normalizeBlocGraphSettings(doc.graphSettings || globalGraphSettings || createDefaultBlocGraphSettings()),
    [doc.graphSettings, globalGraphSettings]
  );

  const [sizeMode, setSizeMode] = useState<BlocSizeMode3D>(doc.viewSettings.sizeMode3D || 'unique_neighbors');
  const [importanceFilter, setImportanceFilter] = useState<BlocImportanceFilter>('all');
  const [hops, setHops] = useState<1 | 2 | 3>(1);
  const [directionFilter, setDirectionFilter] = useState<'both' | 'upstream' | 'downstream'>('both');
  const [lowDetail, setLowDetail] = useState<boolean>(
    Boolean(doc.viewSettings.lowDetail3D) || doc.blocks.length >= 250
  );
  const [showLabels, setShowLabels] = useState(true);
  const [followSelected, setFollowSelected] = useState(false);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [projectedLabels, setProjectedLabels] = useState<ProjectedLabel[]>([]);
  const [projectedEdgeLabels, setProjectedEdgeLabels] = useState<ProjectedEdgeLabel[]>([]);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [isSoftwareGl, setIsSoftwareGl] = useState(false);
  const [darkBg, setDarkBg] = useState(true);
  const [readableMode, setReadableMode] = useState(Boolean(initialReadableMode));

  // V3 Advanced Toolbar Popovers & Exploration State
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [appearanceMenuOpen, setAppearanceMenuOpen] = useState(false);
  const [bookmarksMenuOpen, setBookmarksMenuOpen] = useState(false);
  const [tracePanelOpen, setTracePanelOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [traceSourceId, setTraceSourceId] = useState('');
  const [traceTargetId, setTraceTargetId] = useState('');
  const [tracePreferImportant, setTracePreferImportant] = useState(false);
  const [traceResult, setTraceResult] = useState<BlocTracePathResult | null>(null);
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null);
  const [bookmarkNameInput, setBookmarkNameInput] = useState('');
  const [layoutNameInput, setLayoutNameInput] = useState('');
  const [presentationModalOpen, setPresentationModalOpen] = useState(false);
  const [copiedEdgeStyle, setCopiedEdgeStyle] = useState<Partial<BlocEdge> | null>(null);
  const [bundlePopover, setBundlePopover] = useState<BundlePopoverState | null>(null);
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [webglLostKey, setWebglLostKey] = useState(0);
  const [selectionHistory, setSelectionHistory] = useState<string[]>([]);
  const [selectionHistIdx, setSelectionHistIdx] = useState(-1);

  // Unified true full-display (uses shared parent controller when available so 2D <-> 3D never drops fullscreen)
  const localFs = useBlocFullscreen({
    targetRef: rootWrapRef,
    active: !fullscreenController,
  });
  const fs = fullscreenController || localFs;
  const fullscreen = fs.isFullscreen;

  // Presentation state in 3D
  const presentationMode = Boolean(activePresentationPlan);
  const [presInOverview, setPresInOverview] = useState(true);
  const [presStepIdx, setPresStepIdx] = useState(0);
  const [presVisited, setPresVisited] = useState<Set<string>>(new Set());
  const [presJumpReturn, setPresJumpReturn] = useState<{ stepIdx: number; inOverview: boolean } | null>(null);
  const [presTempFocusId, setPresTempFocusId] = useState<string | null>(null);
  const [presAutoplay, setPresAutoplay] = useState(false);
  const [presNotesOpen, setPresNotesOpen] = useState(true);
  const [presStripOpen, setPresStripOpen] = useState(false);
  const [presFilter, setPresFilter] = useState<BlocImportanceFilter>('all');

  // Refs for Three.js scene
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCameraRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const axesHelperRef = useRef<THREE.AxesHelper | null>(null);
  const hoverRingRef = useRef<THREE.Mesh | null>(null);
  const sphereMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const hitSphereMapRef = useRef<Map<string, THREE.Mesh>>(new Map());
  const edgeVisualsRef = useRef<EdgeVisualEntry[]>([]);
  const flowGroupRef = useRef<THREE.Group | null>(null);
  const flowAnimRef = useRef<number | null>(null);
  const posMapRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const velocityMapRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const metricsRef = useRef<Map<string, BlocBlockMetrics>>(new Map());
  const renderRequestedRef = useRef(false);
  const renderTimerRef = useRef<number | null>(null);
  const simFrameRef = useRef<number | null>(null);
  const softwareGlRef = useRef(false);
  const viewportSizeRef = useRef<{ width: number; height: number }>({ width: 800, height: 520 });
  const cameraAnimRef = useRef<number | null>(null);
  const readableModeRef = useRef(readableMode);
  readableModeRef.current = readableMode;
  const dragStateRef = useRef<{
    blockId: string;
    plane: THREE.Plane;
    offset: THREE.Vector3;
    moved: boolean;
  } | null>(null);

  const docRef = useRef(doc);
  docRef.current = doc;
  const graphSettingsRef = useRef(graphSettings);
  graphSettingsRef.current = graphSettings;
  const selectedIdRef = useRef(primarySelectedId);
  selectedIdRef.current = primarySelectedId;
  const selectedEdgeIdsRef = useRef(selectedEdgeIds);
  selectedEdgeIdsRef.current = selectedEdgeIds;
  const hoveredIdRef = useRef(hoveredBlockId);
  hoveredIdRef.current = hoveredBlockId;
  const showLabelsRef = useRef(showLabels);
  showLabelsRef.current = showLabels;
  const simulationRunningRef = useRef(simulationRunning);
  simulationRunningRef.current = simulationRunning;
  const presentationModeRef = useRef(presentationMode);
  presentationModeRef.current = presentationMode;

  const effectiveImportanceFilter = presentationMode ? presFilter : importanceFilter;
  const { visibleEdges, hiddenCount: hiddenEdgesCount } = useMemo(
    () => filterEdgesByImportance(doc.edges, effectiveImportanceFilter),
    [doc.edges, effectiveImportanceFilter]
  );

  const blockMap = useMemo(() => new Map(doc.blocks.map((b) => [b.id, b])), [doc.blocks]);
  const edgeMap = useMemo(() => new Map(doc.edges.map((e) => [e.id, e])), [doc.edges]);

  const metricsEdges = graphSettings.recalculateFilteredMetrics ? visibleEdges : doc.edges;
  const metrics = useMemo(() => {
    const raw = computeBlockMetrics(doc.blocks, metricsEdges, sizeMode);
    const scaleFactor = graphSettings.nodeScaleFactor3D;
    const scalingMode = graphSettings.scalingMode3D;
    const explicitMult = graphSettings.hasExplicitNodeSize ? graphSettings.nodeSizeMultiplier : 1;
    const scaled = new Map<string, BlocBlockMetrics>();
    for (const [id, m] of raw.entries()) {
      const k =
        sizeMode === 'incoming' ? m.incomingCount : sizeMode === 'outgoing' ? m.outgoingCount : m.uniqueNeighborCount;
      const compactR = computeCompactNodeRadius(k, scaleFactor, sizeMode, scalingMode);
      scaled.set(id, {
        ...m,
        radius: Number(Math.max(1.5, compactR * explicitMult).toFixed(2)),
      });
    }
    return scaled;
  }, [
    doc.blocks,
    graphSettings.hasExplicitNodeSize,
    graphSettings.nodeScaleFactor3D,
    graphSettings.nodeSizeMultiplier,
    graphSettings.scalingMode3D,
    metricsEdges,
    sizeMode,
  ]);
  metricsRef.current = metrics;

  const groupColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of doc.groups) {
      if (g.color) m.set(g.id, g.color);
    }
    return m;
  }, [doc.groups]);

  const edgeBundleInfo = useMemo(
    () => (graphSettings.edgeBundling3D ? computeEdgeBundles3D(visibleEdges) : null),
    [graphSettings.edgeBundling3D, visibleEdges]
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as Array<{ kind: 'block' | 'edge'; id: string; label: string }>;
    const out: Array<{ kind: 'block' | 'edge'; id: string; label: string }> = [];
    for (const b of doc.blocks) {
      if (
        (b.title || '').toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q) ||
        (b.tags || []).some((t) => t.toLowerCase().includes(q))
      ) {
        out.push({ kind: 'block', id: b.id, label: b.title || b.id });
      }
    }
    for (const e of visibleEdges) {
      if ((e.label || '').toLowerCase().includes(q) || (e.relationship || '').toLowerCase().includes(q)) {
        out.push({ kind: 'edge', id: e.id, label: e.label || `${e.source} -> ${e.target}` });
      }
    }
    return out;
  }, [doc.blocks, searchQuery, visibleEdges]);

  const clusterRegions: BlocClusterRegion3D[] = useMemo(() => {
    if (!graphSettings.clusterHulls3D) return [];
    const { clusters } = computeGroupClustersLayout3D(doc, graphSettings.clusterGroupBy3D || 'group', {
      preservePinned: true,
    });
    return clusters;
  }, [doc, graphSettings.clusterGroupBy3D, graphSettings.clusterHulls3D]);

  const neighborhood = useMemo(() => {
    if (!primarySelectedId) return null;
    return getNeighborhood(doc.blocks, visibleEdges, primarySelectedId, hops, directionFilter);
  }, [doc.blocks, visibleEdges, primarySelectedId, hops, directionFilter]);
  const neighborhoodRef = useRef(neighborhood);
  neighborhoodRef.current = neighborhood;

  // Resolve 3D coordinates (preserving manual positions strictly; never overwriting saved 3D Z in Flat Network mode)
  const savedPos3Map = useMemo(
    () => resolve3DPositions(doc.blocks, doc.edges, sizeMode, false),
    [doc.blocks, doc.edges, sizeMode]
  );

  const displayPos3Map = useMemo(
    () => (graphSettings.flatNetwork ? computeFlatNetworkPositions(doc.blocks, savedPos3Map) : savedPos3Map),
    [doc.blocks, graphSettings.flatNetwork, savedPos3Map]
  );

  useEffect(() => {
    const next = new Map<string, THREE.Vector3>();
    for (const b of doc.blocks) {
      const p = displayPos3Map.get(b.id) || { x: 0, y: 0, z: 0 };
      next.set(b.id, new THREE.Vector3(p.x, p.y, p.z));
    }
    posMapRef.current = next;
  }, [doc.blocks, displayPos3Map]);

  // View-only sphere color computation + Legend items
  const colorAssignment = useMemo(() => {
    const colors = new Map<string, string>();
    const legend: Array<{ label: string; color: string }> = [];
    const seenLegend = new Map<string, string>();
    const maxDeg = Array.from(metrics.values()).reduce((m, x) => Math.max(m, x.uniqueNeighborCount), 0);
    const groupMap = new Map(doc.groups.map((g) => [g.id, g]));

    for (const b of doc.blocks) {
      let hex = b.color || DEFAULT_SPHERE_COLOR;
      let legendLabel = '';
      if (graphSettings.colorScheme3D === 'group') {
        const g = b.groupId ? groupMap.get(b.groupId) : null;
        legendLabel = g ? g.title : 'Ungrouped';
        hex = g?.color || (g ? hashColorFromPalette(g.id) : '#64748B');
      } else if (graphSettings.colorScheme3D === 'tag') {
        const firstTag = b.tags?.[0];
        legendLabel = firstTag || 'Untagged';
        hex = firstTag ? hashColorFromPalette(firstTag) : '#64748B';
      } else if (graphSettings.colorScheme3D === 'degree') {
        const deg = metrics.get(b.id)?.uniqueNeighborCount || 0;
        hex = degreeColor(deg, maxDeg);
      }
      colors.set(b.id, hex);
      if (legendLabel && !seenLegend.has(legendLabel)) {
        seenLegend.set(legendLabel, hex);
        legend.push({ label: legendLabel, color: hex });
      }
    }

    if (graphSettings.colorScheme3D === 'degree') {
      legend.push(
        { label: 'Isolated (0)', color: '#64748B' },
        { label: 'Low', color: '#0D9488' },
        { label: 'Medium', color: '#3B82F6' },
        { label: 'High', color: '#F59E0B' },
        { label: 'Hub', color: '#F43F5E' }
      );
    }

    return { colors, legend: legend.slice(0, 8) };
  }, [doc.blocks, doc.groups, graphSettings.colorScheme3D, metrics]);

  // Presentation sequence & step focus helpers
  const presentationSteps = useMemo(() => {
    if (!activePresentationPlan) return [];
    const valid = activePresentationPlan.steps.filter((s) =>
      s.kind === 'block' ? blockMap.has(s.targetId) : edgeMap.has(s.targetId)
    );
    if (valid.length > 0) return valid;
    return buildGuidedPresentationSequence(doc, {
      startBlockId: activePresentationPlan.startBlockId,
      endBlockId: activePresentationPlan.endBlockId,
      branchChoices: activePresentationPlan.branchChoices,
      filter: presFilter,
      includeArrowSteps: activePresentationPlan.includeArrowSteps,
    }).steps;
  }, [activePresentationPlan, blockMap, doc, edgeMap, presFilter]);

  const currentPresStep =
    presentationMode && !presInOverview ? presentationSteps[presStepIdx] || null : null;

  const presentationHighlightSet = useMemo(() => {
    if (!presentationMode || !activePresentationPlan) return null;
    if (presTempFocusId) {
      return {
        blockIds: new Set<string>([presTempFocusId]),
        edgeIds: new Set<string>(),
      };
    }
    if (activePresentationPlan.mode === 'compare' && (activePresentationPlan.compareBlockIds || []).length > 0) {
      return {
        blockIds: new Set(activePresentationPlan.compareBlockIds),
        edgeIds: new Set<string>(),
      };
    }
    if (presInOverview) return null;
    if (activePresentationPlan.mode === 'build') {
      const bIds = new Set<string>(presVisited);
      const eIds = new Set<string>();
      for (const e of visibleEdges) {
        if (bIds.has(e.source) && bIds.has(e.target)) eIds.add(e.id);
      }
      return { blockIds: bIds, edgeIds: eIds };
    }
    if (currentPresStep) {
      if (currentPresStep.kind === 'block') {
        return getNeighborhood(doc.blocks, visibleEdges, currentPresStep.targetId, 1, 'both');
      }
      const edg = edgeMap.get(currentPresStep.targetId);
      if (edg) {
        return {
          blockIds: new Set([edg.source, edg.target]),
          edgeIds: new Set([edg.id]),
        };
      }
    }
    return null;
  }, [
    activePresentationPlan,
    currentPresStep,
    doc.blocks,
    edgeMap,
    presInOverview,
    presTempFocusId,
    presVisited,
    presentationMode,
    visibleEdges,
  ]);
  const presentationHighlightRef = useRef(presentationHighlightSet);
  presentationHighlightRef.current = presentationHighlightSet;

  // Project borderless floating screen-space labels
  const updateProjectedLabels = useCallback(() => {
    const container = containerRef.current;
    const camera = activeCameraRef.current;
    if (!container || !camera || !showLabelsRef.current) {
      setProjectedLabels([]);
      setProjectedEdgeLabels([]);
      return;
    }
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width < 40 || height < 40) return;

    const currentDoc = docRef.current;
    const gs = graphSettingsRef.current;
    const selId = selectedIdRef.current;
    const hovId = hoveredIdRef.current;
    const hood = presentationModeRef.current ? presentationHighlightRef.current : neighborhoodRef.current;
    const mMap = metricsRef.current;

    const candidates = [...currentDoc.blocks].sort((a, b) => {
      if (a.id === selId) return -1;
      if (b.id === selId) return 1;
      if (a.id === hovId) return -1;
      if (b.id === hovId) return 1;
      const aHood = hood && hood.blockIds.has(a.id) ? 1 : 0;
      const bHood = hood && hood.blockIds.has(b.id) ? 1 : 0;
      if (aHood !== bHood) return bHood - aHood;
      const ma = mMap.get(a.id)?.uniqueNeighborCount || 0;
      const mb = mMap.get(b.id)?.uniqueNeighborCount || 0;
      return mb - ma;
    });

    const placed: ProjectedLabel[] = [];
    const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const maxLabels = gs.labelMode3D === 'hover' ? 12 : Math.min(gs.labelDensity, currentDoc.blocks.length);
    const proj = new THREE.Vector3();
    const camDistCache = new Map<string, number>();

    for (const block of candidates) {
      if (placed.length >= maxLabels) break;
      const isPriority =
        block.id === selId ||
        block.id === hovId ||
        Boolean(hood && hood.blockIds.has(block.id) && (hood.blockIds.size <= 14 || gs.labelMode3D !== 'hover'));

      if (gs.labelMode3D === 'hover' && block.id !== selId && block.id !== hovId && !(hood && hood.blockIds.has(block.id))) {
        continue;
      }

      const p3 = posMapRef.current.get(block.id);
      if (!p3) continue;
      if (gs.labelMode3D === 'nearby' && !isPriority) {
        const dist = camera.position.distanceTo(p3);
        camDistCache.set(block.id, dist);
        if (dist > 460 && placed.length > 16) continue;
      }

      const m = mMap.get(block.id);
      const radius = m?.radius || 6;

      proj.copy(p3);
      proj.y += radius + 3;
      proj.project(camera);
      if (proj.z < -1 || proj.z > 1) continue;

      const sx = (proj.x * 0.5 + 0.5) * width;
      const sy = (-proj.y * 0.5 + 0.5) * height;
      if (sx < 10 || sx > width - 10 || sy < 10 || sy > height - 10) continue;

      const labelTitle = (block.title || (block.shape === 'sum' ? 'Σ' : 'Block')).slice(0, 30);
      const estW = Math.max(42, Math.min(180, labelTitle.length * (gs.labelFontSize * 0.58) + 12));
      const estH = gs.labelFontSize + 8;
      const box = {
        x1: sx - estW / 2,
        y1: sy - estH / 2,
        x2: sx + estW / 2,
        y2: sy + estH / 2,
      };

      if (!isPriority && gs.labelMode3D !== 'always') {
        const overlaps = boxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
        );
        if (overlaps) continue;
      }

      boxes.push(box);
      placed.push({
        id: block.id,
        title: labelTitle,
        x: Math.round(sx),
        y: Math.round(sy),
        selected: block.id === selId,
        hovered: block.id === hovId,
        dimmed: Boolean(hood && !hood.blockIds.has(block.id)),
        uniqueNeighborCount: m?.uniqueNeighborCount || 0,
      });
    }

    setProjectedLabels(placed);

    // Optional edge labels in 3D
    if (gs.showArrowLabels3D) {
      const selEdges = new Set(selectedEdgeIdsRef.current);
      const edgeLabels: ProjectedEdgeLabel[] = [];
      for (const entry of edgeVisualsRef.current) {
        if (edgeLabels.length >= 28) break;
        const txt = entry.edge.label.trim();
        if (!txt) continue;
        proj.copy(entry.midPoint);
        proj.project(camera);
        if (proj.z < -1 || proj.z > 1) continue;
        const sx = (proj.x * 0.5 + 0.5) * width;
        const sy = (-proj.y * 0.5 + 0.5) * height;
        if (sx < 12 || sx > width - 12 || sy < 12 || sy > height - 12) continue;
        edgeLabels.push({
          id: entry.edge.id,
          text: txt.slice(0, 24),
          x: Math.round(sx),
          y: Math.round(sy),
          selected: selEdges.has(entry.edge.id),
          dimmed: Boolean(hood && !hood.edgeIds.has(entry.edge.id)),
        });
      }
      setProjectedEdgeLabels(edgeLabels);
    } else {
      setProjectedEdgeLabels([]);
    }
  }, []);

  // On-demand render scheduler
  const requestRender = useCallback(() => {
    if (renderRequestedRef.current) return;
    renderRequestedRef.current = true;

    const executeFrame = () => {
      renderRequestedRef.current = false;
      renderTimerRef.current = null;
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = activeCameraRef.current;
      if (!renderer || !scene || !camera) return;

      // Keep hover halo ring billboarded toward camera
      const ring = hoverRingRef.current;
      if (ring && ring.visible) {
        ring.quaternion.copy(camera.quaternion);
      }

      renderer.render(scene, camera);
      updateProjectedLabels();
    };

    if (softwareGlRef.current) {
      renderTimerRef.current = window.setTimeout(executeFrame, 32);
    } else {
      renderTimerRef.current = window.requestAnimationFrame(executeFrame);
    }
  }, [updateProjectedLabels]);

  // Persist camera3D cleanly via lightweight viewport PATCH (never touches undo/revision)
  const commitCamera3D = useCallback(() => {
    const cam = activeCameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const nextCam: BlocCamera3D = {
      position: [
        Number(cam.position.x.toFixed(2)),
        Number(cam.position.y.toFixed(2)),
        Number(cam.position.z.toFixed(2)),
      ],
      target: [
        Number(ctrl.target.x.toFixed(2)),
        Number(ctrl.target.y.toFixed(2)),
        Number(ctrl.target.z.toFixed(2)),
      ],
    };
    const curr = docRef.current.camera3D;
    if (
      Math.abs(curr.position[0] - nextCam.position[0]) < 0.5 &&
      Math.abs(curr.position[1] - nextCam.position[1]) < 0.5 &&
      Math.abs(curr.position[2] - nextCam.position[2]) < 0.5 &&
      Math.abs(curr.target[0] - nextCam.target[0]) < 0.5 &&
      Math.abs(curr.target[1] - nextCam.target[1]) < 0.5 &&
      Math.abs(curr.target[2] - nextCam.target[2]) < 0.5
    ) {
      return;
    }
    if (onPersistViewport) {
      onPersistViewport({ camera3D: nextCam });
    } else {
      onChangeDocument({ ...docRef.current, camera3D: nextCam }, { recordUndo: false });
    }
  }, [onChangeDocument, onPersistViewport]);

  const commitBlockPosition3D = useCallback(
    (blockId: string, nextPos: BlocPosition3D, recordUndo = true) => {
      const nextDoc: BlocDocument = {
        ...docRef.current,
        blocks: docRef.current.blocks.map((b) =>
          b.id === blockId ? { ...b, position3D: { ...nextPos } } : b
        ),
      };
      onChangeDocument(nextDoc, { recordUndo });
    },
    [onChangeDocument]
  );

  const commitAllSimulatedPositions = useCallback(() => {
    const isFlat = graphSettingsRef.current.flatNetwork;
    const nextBlocks = docRef.current.blocks.map((b) => {
      const vec = posMapRef.current.get(b.id);
      if (!vec) return b;
      return {
        ...b,
        position3D: {
          x: Number(vec.x.toFixed(2)),
          y: Number(vec.y.toFixed(2)),
          z: isFlat ? (b.position3D?.z ?? 0) : Number(vec.z.toFixed(2)),
          pinned: Boolean(b.position3D?.pinned),
        },
      };
    });
    onChangeDocument({ ...docRef.current, blocks: nextBlocks }, { recordUndo: true });
  }, [onChangeDocument]);

  // Smooth or instant camera focus helper
  const animateCameraTo = useCallback(
    (targetPos: THREE.Vector3, camPos: THREE.Vector3) => {
      const cam = activeCameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return;
      if (cameraAnimRef.current !== null) {
        window.cancelAnimationFrame(cameraAnimRef.current);
        cameraAnimRef.current = null;
      }

      if (graphSettingsRef.current.reducedMotion || softwareGlRef.current) {
        ctrl.target.copy(targetPos);
        cam.position.copy(camPos);
        ctrl.update();
        requestRender();
        commitCamera3D();
        return;
      }

      const startTarget = ctrl.target.clone();
      const startCam = cam.position.clone();
      const startTime = performance.now();
      const duration = 360;

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const ease = 1 - Math.pow(1 - t, 3);
        ctrl.target.lerpVectors(startTarget, targetPos, ease);
        cam.position.lerpVectors(startCam, camPos, ease);
        ctrl.update();
        requestRender();
        if (t < 1) {
          cameraAnimRef.current = window.requestAnimationFrame(step);
        } else {
          cameraAnimRef.current = null;
          commitCamera3D();
        }
      };
      cameraAnimRef.current = window.requestAnimationFrame(step);
    },
    [commitCamera3D, requestRender]
  );

  // Update visual geometry for all edges connected to a set of moved blocks (or specific block)
  const refreshEdgesForBlocks = useCallback(
    (movedIds: Set<string> | null) => {
      const mMap = metricsRef.current;
      const pMap = posMapRef.current;
      const gs = graphSettingsRef.current;
      const coneUp = new THREE.Vector3(0, 1, 0);

      for (const entry of edgeVisualsRef.current) {
        if (movedIds && !movedIds.has(entry.edge.source) && !movedIds.has(entry.edge.target)) continue;
        const posA = pMap.get(entry.edge.source);
        const posB = pMap.get(entry.edge.target);
        if (!posA || !posB) continue;
        const rA = mMap.get(entry.edge.source)?.radius || 6;
        const rB = mMap.get(entry.edge.target)?.radius || 6;
        const style = resolveEdgeStrokeStyle(entry.edge, gs.connectionWidthMultiplier);

        const data = buildEdgeCurveData(
          entry.edge,
          posA,
          posB,
          rA,
          rB,
          entry.slot,
          style.effectiveWidth,
          style.hasStartArrow,
          style.hasEndArrow,
          lowDetail
        );
        entry.midPoint.copy(data.midPoint);

        if (style.isDouble && entry.lines.length >= 2) {
          const offset = data.doubleOffsetVec.clone().multiplyScalar(Math.max(1.2, style.doubleOffset * 0.65));
          const ptsA = data.points.map((pt) => pt.clone().add(offset));
          const ptsB = data.points.map((pt) => pt.clone().sub(offset));
          populateLineGeometry(entry.lines[0].geometry as LineGeometry, ptsA);
          populateLineGeometry(entry.lines[1].geometry as LineGeometry, ptsB);
          entry.lines[0].computeLineDistances();
          entry.lines[1].computeLineDistances();
        } else if (entry.lines.length >= 1) {
          populateLineGeometry(entry.lines[0].geometry as LineGeometry, data.points);
          entry.lines[0].computeLineDistances();
        }

        if (entry.dotsMesh) {
          const dotScale = Math.max(0.55, Math.min(2.2, style.dotSize * 0.34 + style.effectiveWidth * 0.1));
          const gapWorld =
            style.line === 'dash-dot'
              ? Math.max(14, (style.dashLength + style.gapLength) * 1.1)
              : Math.max(4.5, style.gapLength * 1.05);
          updateDottedInstancedMesh(entry.dotsMesh, data.curve, gapWorld, dotScale);
        }

        if (entry.headMesh && data.headPos && data.headDir) {
          entry.headMesh.position.copy(data.headPos);
          entry.headMesh.quaternion.setFromUnitVectors(coneUp, data.headDir);
        }
        if (entry.secondHeadMesh && data.secondHeadPos && data.secondHeadDir) {
          entry.secondHeadMesh.position.copy(data.secondHeadPos);
          entry.secondHeadMesh.quaternion.setFromUnitVectors(coneUp, data.secondHeadDir);
        }

        // Update invisible hit tube cleanly
        const hitRadius = Math.max(2.8, style.effectiveWidth * 0.95);
        entry.pickMesh.geometry.dispose();
        entry.pickMesh.geometry = new THREE.TubeGeometry(data.curve, lowDetail ? 8 : 14, hitRadius, 5, false);
      }
    },
    [lowDetail]
  );

  // Sync theme background + grid/axes visibility
  const applySceneThemeAndHelpers = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const bgHex = getThemeHex('--pr-app-bg', '#0F172A');
    scene.background = new THREE.Color(bgHex);
    setDarkBg(isDarkHex(bgHex));

    if (gridHelperRef.current) {
      gridHelperRef.current.visible = graphSettingsRef.current.gridVisible;
    }
    if (axesHelperRef.current) {
      axesHelperRef.current.visible = graphSettingsRef.current.axesVisible;
    }
    requestRender();
  }, [requestRender]);

  // Watch theme CSS changes live
  useEffect(() => {
    applySceneThemeAndHelpers();
    const obs = new MutationObserver(() => applySceneThemeAndHelpers());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => obs.disconnect();
  }, [applySceneThemeAndHelpers, graphSettings.gridVisible, graphSettings.axesVisible]);

  // Switch Perspective <-> Orthographic camera cleanly
  useEffect(() => {
    const persp = perspCameraRef.current;
    const ortho = orthoCameraRef.current;
    const ctrl = controlsRef.current;
    const prevCam = activeCameraRef.current;
    if (!persp || !ortho || !ctrl || !prevCam) return;

    const target = ctrl.target.clone();
    const nextCam = graphSettings.orthographic3D ? ortho : persp;
    if (nextCam !== prevCam) {
      nextCam.position.copy(prevCam.position);
      if (nextCam instanceof THREE.OrthographicCamera) {
        const dist = Math.max(40, prevCam.position.distanceTo(target));
        const halfH = dist * Math.tan((persp.fov * Math.PI) / 360);
        const aspect = viewportSizeRef.current.width / Math.max(1, viewportSizeRef.current.height);
        nextCam.left = -halfH * aspect;
        nextCam.right = halfH * aspect;
        nextCam.top = halfH;
        nextCam.bottom = -halfH;
        nextCam.zoom = 1;
        nextCam.updateProjectionMatrix();
      }
      activeCameraRef.current = nextCam;
      ctrl.object = nextCam;
      ctrl.target.copy(target);
      ctrl.update();
      requestRender();
    }
  }, [graphSettings.orthographic3D, requestRender]);

  // Initialize Three.js WebGLRenderer, Scene, Matte Lighting, Perspective + Orthographic Cameras, Controls & Raycasting
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;

    try {
      const testCanvas = document.createElement('canvas');
      const testGl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
      if (!testGl) {
        setWebglError('WebGL is unavailable in this environment. Your 2D chart and data remain safe.');
        return;
      }
      const soft = detectSoftwareWebGL(testGl);
      softwareGlRef.current = soft;
      setIsSoftwareGl(soft);
      if (soft) setLowDetail(true);

      const initW = container.clientWidth || 800;
      const initH = container.clientHeight || 520;
      viewportSizeRef.current = { width: initW, height: initH };

      renderer = new THREE.WebGLRenderer({
        antialias: !soft,
        alpha: false,
        powerPreference: soft ? 'low-power' : 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.setPixelRatio(soft ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
      rendererRef.current = renderer;

      const scene = new THREE.Scene();
      const bgHex = getThemeHex('--pr-app-bg', '#0F172A');
      scene.background = new THREE.Color(bgHex);
      setDarkBg(isDarkHex(bgHex));
      sceneRef.current = scene;

      // Clean Obsidian-inspired matte lighting (no reflective PMREM RoomEnvironment)
      const ambient = new THREE.AmbientLight('#FFFFFF', 0.48);
      scene.add(ambient);
      const hemi = new THREE.HemisphereLight('#F8FAFC', '#334155', 0.65);
      scene.add(hemi);
      const keyLight = new THREE.DirectionalLight('#FFFFFF', 0.65);
      keyLight.position.set(160, 220, 180);
      scene.add(keyLight);

      // Hidden-by-default reference grid & axes helpers
      const gridColorA = getThemeHex('--pr-border', '#334155');
      const grid = new THREE.GridHelper(600, 24, gridColorA, gridColorA);
      grid.position.y = -90;
      const gridMat = grid.material as THREE.Material | THREE.Material[];
      for (const m of Array.isArray(gridMat) ? gridMat : [gridMat]) {
        m.transparent = true;
        m.opacity = 0.22;
      }
      grid.visible = graphSettingsRef.current.gridVisible;
      scene.add(grid);
      gridHelperRef.current = grid;

      const axes = new THREE.AxesHelper(140);
      axes.visible = graphSettingsRef.current.axesVisible;
      scene.add(axes);
      axesHelperRef.current = axes;

      // Billboarded matte hover/selection halo ring
      const accentHex = getThemeHex('--pr-accent', '#38BDF8');
      const ringGeom = new THREE.RingGeometry(1.14, 1.32, 36);
      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(accentHex),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.visible = false;
      scene.add(ringMesh);
      hoverRingRef.current = ringMesh;

      const aspect = initW / Math.max(1, initH);
      const perspCamera = new THREE.PerspectiveCamera(48, aspect, 1, 5000);
      const orthoCamera = new THREE.OrthographicCamera(-180 * aspect, 180 * aspect, 180, -180, -2000, 4000);
      const initCam = docRef.current.camera3D;
      perspCamera.position.set(initCam.position[0], initCam.position[1], initCam.position[2]);
      orthoCamera.position.set(initCam.position[0], initCam.position[1], initCam.position[2]);
      perspCameraRef.current = perspCamera;
      orthoCameraRef.current = orthoCamera;

      const initialCam = graphSettingsRef.current.orthographic3D ? orthoCamera : perspCamera;
      activeCameraRef.current = initialCam;

      controls = new OrbitControls(initialCam, renderer.domElement);
      controls.target.set(initCam.target[0], initCam.target[1], initCam.target[2]);
      controls.enableDamping = false;
      controls.minDistance = 24;
      controls.maxDistance = 2000;
      controls.update();
      controlsRef.current = controls;

      const onControlChange = () => {
        if (!disposed) requestRender();
      };
      const onControlEnd = () => {
        if (!disposed) {
          requestRender();
          commitCamera3D();
        }
      };
      controls.addEventListener('change', onControlChange);
      controls.addEventListener('end', onControlEnd);

      const canvasEl = renderer.domElement;
      const onContextLost = (e: Event) => {
        e.preventDefault();
        setWebglError('3D graphics context was interrupted. Return to 2D Editor or reload 3D Space.');
      };
      const onContextRestored = () => {
        setWebglError(null);
        requestRender();
      };
      canvasEl.addEventListener('webglcontextlost', onContextLost, false);
      canvasEl.addEventListener('webglcontextrestored', onContextRestored, false);

      // Raycasting for spheres AND invisible edge hit tubes + bundle selector
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const hitPoint = new THREE.Vector3();
      let pointerDownPos: { x: number; y: number } | null = null;

      const updatePointer = (ev: PointerEvent) => {
        const rect = canvasEl.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      };

      const onPointerDown = (ev: PointerEvent) => {
        if (ev.button !== 0) return;
        pointerDownPos = { x: ev.clientX, y: ev.clientY };
        setBundlePopover(null);
        const cam = activeCameraRef.current;
        if (!cam) return;
        updatePointer(ev);
        raycaster.setFromCamera(pointer, cam);

        const hitTargets = hitSphereMapRef.current.size > 0
          ? Array.from(hitSphereMapRef.current.values())
          : Array.from(sphereMapRef.current.values());
        const sphereHits = raycaster.intersectObjects(hitTargets, false);
        if (sphereHits.length > 0) {
          const blockId = String(sphereHits[0].object.userData.blockId || '');
          if (!blockId) return;
          onSelectBlocks([blockId]);
          selectEdgeList([]);

          const visualMesh = sphereMapRef.current.get(blockId) || sphereHits[0].object;
          const blk = docRef.current.blocks.find((b) => b.id === blockId);
          if (!readableModeRef.current && blk && !blk.position3D?.pinned) {
            const camDir = new THREE.Vector3();
            cam.getWorldDirection(camDir);
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, visualMesh.position);
            if (raycaster.ray.intersectPlane(plane, hitPoint)) {
              const offset = visualMesh.position.clone().sub(hitPoint);
              dragStateRef.current = { blockId, plane, offset, moved: false };
              if (controls) controls.enabled = false;
              canvasEl.setPointerCapture(ev.pointerId);
            }
          }
          requestRender();
          return;
        }

        dragStateRef.current = null;
      };

      const onPointerMove = (ev: PointerEvent) => {
        const cam = activeCameraRef.current;
        if (!cam) return;
        updatePointer(ev);
        raycaster.setFromCamera(pointer, cam);

        const drag = dragStateRef.current;
        if (drag) {
          if (raycaster.ray.intersectPlane(drag.plane, hitPoint)) {
            const nextPos = hitPoint.clone().add(drag.offset);
            if (graphSettingsRef.current.flatNetwork) {
              nextPos.z = 0;
            }
            const mesh = sphereMapRef.current.get(drag.blockId);
            const hitMesh = hitSphereMapRef.current.get(drag.blockId);
            if (mesh) {
              mesh.position.copy(nextPos);
              if (hitMesh) hitMesh.position.copy(nextPos);
              posMapRef.current.set(drag.blockId, nextPos.clone());
              drag.moved = true;
              refreshEdgesForBlocks(new Set([drag.blockId]));
              requestRender();
            }
          }
          return;
        }

        const hitTargets = hitSphereMapRef.current.size > 0
          ? Array.from(hitSphereMapRef.current.values())
          : Array.from(sphereMapRef.current.values());
        const sphereHits = raycaster.intersectObjects(hitTargets, false);
        const nextHover = sphereHits.length > 0 ? String(sphereHits[0].object.userData.blockId || '') : null;
        if (nextHover !== hoveredIdRef.current) {
          setHoveredBlockId(nextHover);
          canvasEl.style.cursor = nextHover ? 'pointer' : 'grab';
          requestRender();
        }
      };

      const onPointerUp = (ev: PointerEvent) => {
        const drag = dragStateRef.current;
        if (drag) {
          if (controls) controls.enabled = true;
          try {
            if (canvasEl.hasPointerCapture(ev.pointerId)) {
              canvasEl.releasePointerCapture(ev.pointerId);
            }
          } catch {
            // ignore
          }
          if (drag.moved) {
            const finalPos = posMapRef.current.get(drag.blockId);
            if (finalPos) {
              const existing = docRef.current.blocks.find((b) => b.id === drag.blockId)?.position3D;
              commitBlockPosition3D(
                drag.blockId,
                {
                  x: Number(finalPos.x.toFixed(2)),
                  y: Number(finalPos.y.toFixed(2)),
                  z: graphSettingsRef.current.flatNetwork
                    ? (existing?.z ?? 0)
                    : Number(finalPos.z.toFixed(2)),
                  pinned: Boolean(existing?.pinned),
                },
                true
              );
            }
          }
          dragStateRef.current = null;
          pointerDownPos = null;
          requestRender();
          return;
        }

        // Check click on edge pick tubes when not dragging/orbiting
        if (ev.button === 0 && pointerDownPos) {
          const movedDist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
          if (movedDist < 5) {
            const cam = activeCameraRef.current;
            if (cam) {
              updatePointer(ev);
              raycaster.setFromCamera(pointer, cam);
              const pickMeshes = edgeVisualsRef.current.map((e) => e.pickMesh);
              const edgeHits = raycaster.intersectObjects(pickMeshes, false);
              if (edgeHits.length > 0) {
                const hitEdgeId = String(edgeHits[0].object.userData.edgeId || '');
                const hitEdge = edgeVisualsRef.current.find((v) => v.edge.id === hitEdgeId)?.edge;
                if (hitEdge) {
                  if (ev.shiftKey) {
                    const prev = selectedEdgeIdsRef.current;
                    const exists = prev.includes(hitEdge.id);
                    selectEdgeList(exists ? prev.filter((id) => id !== hitEdge.id) : [...prev, hitEdge.id]);
                  } else {
                    onSelectBlocks([]);
                    selectEdgeList([hitEdge.id]);
                    // Check if parallel / reciprocal bundle exists between same pair
                    const bundle = edgeVisualsRef.current
                      .map((v) => v.edge)
                      .filter(
                        (e) =>
                          (e.source === hitEdge.source && e.target === hitEdge.target) ||
                          (e.source === hitEdge.target && e.target === hitEdge.source)
                      );
                    if (bundle.length > 1) {
                      const rect = canvasEl.getBoundingClientRect();
                      setBundlePopover({
                        x: Math.min(rect.width - 240, Math.max(12, ev.clientX - rect.left + 8)),
                        y: Math.min(rect.height - 220, Math.max(12, ev.clientY - rect.top + 8)),
                        edges: bundle,
                      });
                    }
                  }
                  requestRender();
                }
              }
            }
          }
        }
        pointerDownPos = null;
      };

      canvasEl.addEventListener('pointerdown', onPointerDown);
      canvasEl.addEventListener('pointermove', onPointerMove);
      canvasEl.addEventListener('pointerup', onPointerUp);
      canvasEl.addEventListener('pointercancel', onPointerUp);

      const resizeObserver = new ResizeObserver(() => {
        if (disposed || !renderer || !container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        viewportSizeRef.current = { width: w, height: h };
        const asp = w / h;
        perspCamera.aspect = asp;
        perspCamera.updateProjectionMatrix();

        const halfH = Math.max(40, (orthoCamera.top - orthoCamera.bottom) / 2);
        orthoCamera.left = -halfH * asp;
        orthoCamera.right = halfH * asp;
        orthoCamera.updateProjectionMatrix();

        renderer.setSize(w, h);
        for (const entry of edgeVisualsRef.current) {
          for (const lm of entry.lineMaterials) {
            lm.resolution.set(w, h);
          }
        }
        requestRender();
      });
      resizeObserver.observe(container);

      requestRender();

      return () => {
        disposed = true;
        if (cameraAnimRef.current !== null) {
          window.cancelAnimationFrame(cameraAnimRef.current);
          cameraAnimRef.current = null;
        }
        if (renderTimerRef.current !== null) {
          if (softwareGlRef.current) window.clearTimeout(renderTimerRef.current);
          else window.cancelAnimationFrame(renderTimerRef.current);
          renderTimerRef.current = null;
        }
        resizeObserver.disconnect();
        canvasEl.removeEventListener('pointerdown', onPointerDown);
        canvasEl.removeEventListener('pointermove', onPointerMove);
        canvasEl.removeEventListener('pointerup', onPointerUp);
        canvasEl.removeEventListener('pointercancel', onPointerUp);
        canvasEl.removeEventListener('webglcontextlost', onContextLost);
        canvasEl.removeEventListener('webglcontextrestored', onContextRestored);
        controls?.removeEventListener('change', onControlChange);
        controls?.removeEventListener('end', onControlEnd);
        controls?.dispose();

        scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          if (mesh.material) {
            const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of ms) m.dispose();
          }
        });
        renderer?.dispose();
        sphereMapRef.current.clear();
        edgeVisualsRef.current = [];
        rendererRef.current = null;
        sceneRef.current = null;
        perspCameraRef.current = null;
        orthoCameraRef.current = null;
        activeCameraRef.current = null;
        controlsRef.current = null;
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL viewport.');
      return undefined;
    }
  }, [commitBlockPosition3D, commitCamera3D, onSelectBlocks, refreshEdgesForBlocks, requestRender, selectEdgeList, webglLostKey]);

  // Rebuild 3D graph objects cleanly when blocks, visible edges, sizing, detail, material preset, cluster hulls, or line thickness change
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const prevGraph = scene.getObjectByName('bloc-graph-root');
    if (prevGraph) {
      prevGraph.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of ms) m.dispose();
        }
      });
      scene.remove(prevGraph);
    }

    sphereMapRef.current.clear();
    hitSphereMapRef.current.clear();
    edgeVisualsRef.current = [];
    flowGroupRef.current = null;

    const graphRoot = new THREE.Group();
    graphRoot.name = 'bloc-graph-root';
    scene.add(graphRoot);

    const perfMode = graphSettings.performanceMode3D;
    const isLowPerf = perfMode === 'low' || (perfMode === 'auto' && (lowDetail || softwareGlRef.current));
    const sphereSegs = isLowPerf ? 12 : perfMode === 'high' ? 28 : 20;
    const coneSegs = isLowPerf ? 8 : 12;
    const sharedConeGeom = new THREE.ConeGeometry(1.75, 4.0, coneSegs);
    const sharedDotGeom = new THREE.SphereGeometry(1, 8, 8);
    const pickMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });

    const useLitMatte = graphSettings.nodeMaterialMode3D === 'matte_lit';
    const makeMatteMat = (color: THREE.Color, opacity: number) =>
      useLitMatte
        ? new THREE.MeshLambertMaterial({ color, transparent: true, opacity })
        : new THREE.MeshBasicMaterial({ color, transparent: true, opacity });

    // Subtle translucent group/tag cluster hulls (never cast shadows or obscure nodes)
    if (graphSettings.clusterHulls3D && clusterRegions.length > 0) {
      for (const region of clusterRegions) {
        if (region.blockIds.length < 2) continue;
        const hullGeom = new THREE.SphereGeometry(Math.max(18, region.radius * 0.92), 18, 14);
        const hullMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(region.color),
          transparent: true,
          opacity: 0.055,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const hull = new THREE.Mesh(hullGeom, hullMat);
        hull.position.set(region.center.x, region.center.y, region.center.z);
        graphRoot.add(hull);
      }
    }

    // Compact matte dot spheres + generous invisible hit-proxy targets
    for (const block of doc.blocks) {
      const m = metrics.get(block.id);
      const radius = m?.radius || 2.4;
      const p = displayPos3Map.get(block.id) || { x: 0, y: 0, z: 0 };
      const vec = new THREE.Vector3(p.x, p.y, p.z);
      posMapRef.current.set(block.id, vec);

      const geom = new THREE.SphereGeometry(radius, sphereSegs, sphereSegs);
      const hexColor = colorAssignment.colors.get(block.id) || DEFAULT_SPHERE_COLOR;
      const mat = makeMatteMat(new THREE.Color(hexColor), 1);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(vec);
      mesh.userData = { blockId: block.id };
      graphRoot.add(mesh);
      sphereMapRef.current.set(block.id, mesh);

      const hitRadius = Math.max(radius * 1.9, 8.5);
      const hitGeom = new THREE.SphereGeometry(hitRadius, 8, 8);
      const hitMesh = new THREE.Mesh(hitGeom, pickMat);
      hitMesh.position.copy(vec);
      hitMesh.userData = { blockId: block.id };
      graphRoot.add(hitMesh);
      hitSphereMapRef.current.set(block.id, hitMesh);
    }

    // Edges using Line2 screen-space thickness hierarchy, matte dotted InstancedMesh, double tracks, tangent-aligned cones, and hit tubes
    const slots = assignEdgeGeometrySlots(visibleEdges);
    const coneUp = new THREE.Vector3(0, 1, 0);
    const { width: vpW, height: vpH } = viewportSizeRef.current;

    for (const edge of visibleEdges) {
      const posA = posMapRef.current.get(edge.source);
      const posB = posMapRef.current.get(edge.target);
      if (!posA || !posB) continue;
      const rA = metrics.get(edge.source)?.radius || 2.4;
      const rB = metrics.get(edge.target)?.radius || 2.4;
      const slot = slots.get(edge.id) || {
        hasReciprocal: false,
        parallelIndex: 0,
        parallelCount: 1,
        signedDirection: 1,
      };
      const style = resolveEdgeStrokeStyle(edge, graphSettings.connectionWidthMultiplier);

      const curveData = buildEdgeCurveData(
        edge,
        posA,
        posB,
        rA,
        rB,
        slot,
        style.effectiveWidth,
        style.hasStartArrow,
        style.hasEndArrow,
        isLowPerf
      );

      const edgeGroup = new THREE.Group();
      const srcBlock = blockMap.get(edge.source);
      const edgeColorHex = resolveArrowColorForScheme(
        edge,
        graphSettings.arrowColorScheme3D,
        srcBlock,
        groupColorMap,
        DEFAULT_ARROW_COLOR
      );
      const edgeColor = new THREE.Color(edgeColorHex);
      const lines: Line2[] = [];
      const lineMaterials: LineMaterial[] = [];
      let dotsMesh: THREE.InstancedMesh | null = null;
      let dotsMaterial: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial | null = null;

      const isDashedLine =
        style.line === 'dashed' || style.line === 'long-dashed' || style.line === 'dash-dot';

      if (style.line === 'dotted') {
        dotsMaterial = makeMatteMat(edgeColor.clone(), 0.9);
        dotsMesh = new THREE.InstancedMesh(sharedDotGeom.clone(), dotsMaterial, 96);
        const dotScale = Math.max(0.5, Math.min(2.0, style.dotSize * 0.3 + style.effectiveWidth * 0.08));
        updateDottedInstancedMesh(dotsMesh, curveData.curve, Math.max(4.5, style.gapLength * 1.05), dotScale);
        edgeGroup.add(dotsMesh);
      } else if (style.isDouble) {
        const offset = curveData.doubleOffsetVec.clone().multiplyScalar(Math.max(1.1, style.doubleOffset * 0.6));
        const ptsA = curveData.points.map((pt) => pt.clone().add(offset));
        const ptsB = curveData.points.map((pt) => pt.clone().sub(offset));
        for (const trackPts of [ptsA, ptsB]) {
          const lg = new LineGeometry();
          populateLineGeometry(lg, trackPts);
          const lm = new LineMaterial({
            color: edgeColor.getHex(),
            linewidth: Math.max(1, style.effectiveWidth * 0.72),
            transparent: true,
            opacity: 0.88,
          });
          lm.resolution.set(vpW, vpH);
          const ln = new Line2(lg, lm);
          ln.computeLineDistances();
          edgeGroup.add(ln);
          lines.push(ln);
          lineMaterials.push(lm);
        }
      } else {
        const lg = new LineGeometry();
        populateLineGeometry(lg, curveData.points);
        const lm = new LineMaterial({
          color: edgeColor.getHex(),
          linewidth: style.effectiveWidth,
          dashed: isDashedLine,
          dashSize: style.line === 'long-dashed' ? Math.max(12, style.dashLength * 0.9) : Math.max(5, style.dashLength * 0.85),
          gapSize:
            style.line === 'dash-dot'
              ? Math.max(7, style.gapLength * 1.4)
              : Math.max(4, style.gapLength * 0.85),
          dashScale: 1,
          transparent: true,
          opacity: 0.88,
        });
        lm.resolution.set(vpW, vpH);
        const ln = new Line2(lg, lm);
        ln.computeLineDistances();
        edgeGroup.add(ln);
        lines.push(ln);
        lineMaterials.push(lm);

        if (style.line === 'dash-dot') {
          dotsMaterial = makeMatteMat(edgeColor.clone(), 0.9);
          dotsMesh = new THREE.InstancedMesh(sharedDotGeom.clone(), dotsMaterial, 64);
          const dotScale = Math.max(0.5, Math.min(1.8, style.dotSize * 0.28 + style.effectiveWidth * 0.08));
          updateDottedInstancedMesh(
            dotsMesh,
            curveData.curve,
            Math.max(14, (style.dashLength + style.gapLength) * 1.1),
            dotScale
          );
          edgeGroup.add(dotsMesh);
        }
      }

      const headMaterial = makeMatteMat(edgeColor.clone(), 0.92);
      const coneScale = Math.max(0.65, Math.min(1.55, 0.52 + style.effectiveWidth * 0.14));

      let headMesh: THREE.Mesh | null = null;
      if (curveData.headPos && curveData.headDir) {
        headMesh = new THREE.Mesh(sharedConeGeom.clone(), headMaterial);
        headMesh.scale.set(style.isOpenArrow ? coneScale * 0.78 : coneScale, coneScale, coneScale);
        headMesh.position.copy(curveData.headPos);
        headMesh.quaternion.setFromUnitVectors(coneUp, curveData.headDir);
        edgeGroup.add(headMesh);
      }

      let secondHeadMesh: THREE.Mesh | null = null;
      if (curveData.secondHeadPos && curveData.secondHeadDir) {
        secondHeadMesh = new THREE.Mesh(sharedConeGeom.clone(), headMaterial);
        secondHeadMesh.scale.set(style.isOpenArrow ? coneScale * 0.78 : coneScale, coneScale, coneScale);
        secondHeadMesh.position.copy(curveData.secondHeadPos);
        secondHeadMesh.quaternion.setFromUnitVectors(coneUp, curveData.secondHeadDir);
        edgeGroup.add(secondHeadMesh);
      }

      const hitRadius = Math.max(3.2, style.effectiveWidth * 1.0);
      const pickGeom = new THREE.TubeGeometry(curveData.curve, isLowPerf ? 8 : 14, hitRadius, 5, false);
      const pickMesh = new THREE.Mesh(pickGeom, pickMat);
      pickMesh.userData = { edgeId: edge.id, source: edge.source, target: edge.target };
      edgeGroup.add(pickMesh);

      graphRoot.add(edgeGroup);
      edgeVisualsRef.current.push({
        edge,
        group: edgeGroup,
        lines,
        lineMaterials,
        dotsMesh,
        dotsMaterial,
        headMesh,
        secondHeadMesh,
        headMaterial,
        pickMesh,
        slot,
        curve: curveData.curve,
        midPoint: curveData.midPoint.clone(),
      });
    }

    // Group for optional animated direction flow beads (only populated on selected/traced/presented edges)
    const flowGroup = new THREE.Group();
    flowGroup.name = 'bloc-direction-flow';
    graphRoot.add(flowGroup);
    flowGroupRef.current = flowGroup;

    // Apply performance profile pixel ratio dynamically
    if (rendererRef.current) {
      const capDpr =
        perfMode === 'low' || softwareGlRef.current
          ? 1
          : perfMode === 'high'
            ? Math.min(window.devicePixelRatio || 1, 2)
            : Math.min(window.devicePixelRatio || 1, 1.5);
      rendererRef.current.setPixelRatio(capDpr);
    }

    sharedConeGeom.dispose();
    sharedDotGeom.dispose();
    pickMat.dispose();
    requestRender();
  }, [
    blockMap,
    clusterRegions,
    colorAssignment.colors,
    displayPos3Map,
    doc.blocks,
    graphSettings.arrowColorScheme3D,
    graphSettings.clusterHulls3D,
    graphSettings.connectionWidthMultiplier,
    graphSettings.nodeMaterialMode3D,
    graphSettings.performanceMode3D,
    groupColorMap,
    lowDetail,
    metrics,
    requestRender,
    visibleEdges,
  ]);

  // Apply selection, traced-path highlight, hover halo ring, presentation focus, and moderate dimming
  useEffect(() => {
    const accentHex = getThemeHex('--pr-accent', '#38BDF8');
    const accentColor = new THREE.Color(accentHex);
    const traceAltColor = new THREE.Color('#F59E0B');
    const selectedEdgeSet = new Set(selectedEdgeIds);
    const tracedPrimaryBlocks = new Set(traceResult?.primary?.blockIds || []);
    const tracedPrimaryEdges = new Set(traceResult?.primary?.edgeIds || []);
    const tracedAltEdges = new Set<string>();
    if (traceResult?.alternates) {
      for (const alt of traceResult.alternates) alt.edgeIds.forEach((id) => tracedAltEdges.add(id));
    }

    const activeHood = presentationMode ? presentationHighlightSet : neighborhood;
    const hasTrace = tracedPrimaryEdges.size > 0;
    const dimOpacity = Math.max(0.12, Math.min(0.88, 1 - graphSettings.dimmingStrength));
    const dimEdgeOpacity = Math.max(0.08, Math.min(0.65, (1 - graphSettings.dimmingStrength) * 0.55));

    for (const [blockId, mesh] of sphereMapRef.current.entries()) {
      const mat = mesh.material as THREE.MeshBasicMaterial | THREE.MeshLambertMaterial;
      const inTrace = !hasTrace || tracedPrimaryBlocks.has(blockId);
      const inHood = !activeHood || activeHood.blockIds.has(blockId);
      mat.opacity = inHood && inTrace ? 1 : dimOpacity;
      mat.needsUpdate = true;
    }

    // Position billboarded matte hover / selection ring cleanly (no emissive glow!)
    const ring = hoverRingRef.current;
    const ringTargetId = hoveredBlockId || primarySelectedId;
    if (ring) {
      const targetMesh = ringTargetId ? sphereMapRef.current.get(ringTargetId) : null;
      if (targetMesh && ringTargetId) {
        const r = Math.max(2.4, metricsRef.current.get(ringTargetId)?.radius || 2.4);
        ring.position.copy(targetMesh.position);
        ring.scale.setScalar(r * 1.15);
        ring.visible = true;
      } else {
        ring.visible = false;
      }
    }

    for (const entry of edgeVisualsRef.current) {
      const inHood = !activeHood || activeHood.edgeIds.has(entry.edge.id);
      const isSelEdge = selectedEdgeSet.has(entry.edge.id);
      const isTracePrimary = tracedPrimaryEdges.has(entry.edge.id);
      const isTraceAlt = tracedAltEdges.has(entry.edge.id);
      const inBundleFocus = !hasTrace || isTracePrimary || isTraceAlt;
      const targetOpacity = isSelEdge || isTracePrimary ? 1 : isTraceAlt ? 0.78 : inHood && inBundleFocus ? 0.88 : dimEdgeOpacity;

      const srcBlock = blockMap.get(entry.edge.source);
      const baseColor = new THREE.Color(
        resolveArrowColorForScheme(
          entry.edge,
          graphSettings.arrowColorScheme3D,
          srcBlock,
          groupColorMap,
          DEFAULT_ARROW_COLOR
        )
      );
      const finalColor = isSelEdge || isTracePrimary ? accentColor : isTraceAlt ? traceAltColor : baseColor;

      for (const lm of entry.lineMaterials) {
        lm.opacity = targetOpacity;
        lm.color.copy(finalColor);
        lm.needsUpdate = true;
      }
      if (entry.dotsMaterial) {
        entry.dotsMaterial.opacity = targetOpacity;
        entry.dotsMaterial.color.copy(finalColor);
        entry.dotsMaterial.needsUpdate = true;
      }
      if (entry.headMaterial) {
        entry.headMaterial.opacity = targetOpacity;
        entry.headMaterial.color.copy(finalColor);
        entry.headMaterial.needsUpdate = true;
      }
    }

    requestRender();
  }, [
    blockMap,
    graphSettings.arrowColorScheme3D,
    graphSettings.dimmingStrength,
    groupColorMap,
    hoveredBlockId,
    neighborhood,
    presentationHighlightSet,
    presentationMode,
    primarySelectedId,
    requestRender,
    selectedEdgeIds,
    traceResult,
  ]);

  // Optional Show Direction Flow animated beads strictly along selected / traced / presented edges
  useEffect(() => {
    const flowGroup = flowGroupRef.current;
    if (flowAnimRef.current !== null) {
      window.cancelAnimationFrame(flowAnimRef.current);
      flowAnimRef.current = null;
    }
    if (flowGroup) {
      while (flowGroup.children.length > 0) {
        const ch = flowGroup.children.pop() as THREE.Mesh;
        if (ch.geometry) ch.geometry.dispose();
        if (ch.material) {
          const ms = Array.isArray(ch.material) ? ch.material : [ch.material];
          ms.forEach((m) => m.dispose());
        }
      }
    }
    if (!flowGroup || !graphSettings.showDirectionFlow || graphSettings.reducedMotion || softwareGlRef.current) {
      requestRender();
      return;
    }

    const activeEdgeIds = new Set<string>(selectedEdgeIds);
    if (traceResult?.primary) traceResult.primary.edgeIds.forEach((id) => activeEdgeIds.add(id));
    if (presentationMode && presentationHighlightSet) {
      presentationHighlightSet.edgeIds.forEach((id) => activeEdgeIds.add(id));
    }
    if (activeEdgeIds.size === 0) return;

    const targetEntries = edgeVisualsRef.current.filter((e) => activeEdgeIds.has(e.edge.id)).slice(0, 48);
    if (targetEntries.length === 0) return;

    const accentHex = getThemeHex('--pr-accent', '#38BDF8');
    const beadGeom = new THREE.SphereGeometry(1.15, 8, 8);
    const beadMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(accentHex) });
    const beads: Array<{ mesh: THREE.Mesh; curve: THREE.Curve<THREE.Vector3>; phase: number }> = [];

    targetEntries.forEach((entry, i) => {
      const m = new THREE.Mesh(beadGeom, beadMat);
      flowGroup.add(m);
      beads.push({ mesh: m, curve: entry.curve, phase: (i * 0.17) % 1 });
    });

    let active = true;
    const t0 = performance.now();
    const tick = (now: number) => {
      if (!active || document.hidden) return;
      const elapsed = (now - t0) / 1400;
      for (const b of beads) {
        const u = (elapsed + b.phase) % 1;
        b.mesh.position.copy(b.curve.getPointAt(u));
      }
      requestRender();
      flowAnimRef.current = window.requestAnimationFrame(tick);
    };
    flowAnimRef.current = window.requestAnimationFrame(tick);

    return () => {
      active = false;
      if (flowAnimRef.current !== null) {
        window.cancelAnimationFrame(flowAnimRef.current);
        flowAnimRef.current = null;
      }
      while (flowGroup.children.length > 0) flowGroup.children.pop();
      beadGeom.dispose();
      beadMat.dispose();
      requestRender();
    };
  }, [
    graphSettings.reducedMotion,
    graphSettings.showDirectionFlow,
    presentationHighlightSet,
    presentationMode,
    requestRender,
    selectedEdgeIds,
    traceResult,
  ]);

  // Interactive 3D Force-Directed Simulation loop (respects pinned nodes, pauses on hidden tab / settle)
  useEffect(() => {
    if (!simulationRunning) {
      if (simFrameRef.current !== null) {
        window.cancelAnimationFrame(simFrameRef.current);
        simFrameRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const pinnedSet = new Set(docRef.current.blocks.filter((b) => b.position3D?.pinned).map((b) => b.id));
    for (const b of docRef.current.blocks) {
      if (!velocityMapRef.current.has(b.id)) {
        velocityMapRef.current.set(b.id, new THREE.Vector3());
      }
    }

    let stepsRun = 0;
    const tick = () => {
      if (cancelled || !simulationRunningRef.current) return;
      if (document.hidden) {
        simFrameRef.current = window.requestAnimationFrame(tick);
        return;
      }

      const blocks = docRef.current.blocks;
      const fp = graphSettingsRef.current.forceParams;
      const isFlat = graphSettingsRef.current.flatNetwork;
      const mMap = metricsRef.current;
      const pMap = posMapRef.current;
      const vMap = velocityMapRef.current;
      const movedIds = new Set<string>();
      const strength = fp.simulationStrength * 0.24;

      // Pairwise repulsion & collision padding
      for (let i = 0; i < blocks.length; i++) {
        const bA = blocks[i];
        const pA = pMap.get(bA.id);
        const vA = vMap.get(bA.id);
        if (!pA || !vA) continue;
        const rA = mMap.get(bA.id)?.radius || 6;

        for (let j = i + 1; j < blocks.length; j++) {
          const bB = blocks[j];
          const pB = pMap.get(bB.id);
          const vB = vMap.get(bB.id);
          if (!pB || !vB) continue;
          const rB = mMap.get(bB.id)?.radius || 6;

          let dx = pB.x - pA.x;
          let dy = pB.y - pA.y;
          let dz = isFlat ? 0 : pB.z - pA.z;
          let distSq = dx * dx + dy * dy + dz * dz;
          if (distSq < 0.01) {
            dx = 1;
            dy = 0.5;
            dz = isFlat ? 0 : 0.4;
            distSq = 1.41;
          }
          const dist = Math.sqrt(distSq);
          const minSep = rA + rB + fp.collisionPadding;
          let repForce = (fp.repulsion * 260) / Math.max(40, distSq);
          if (dist < minSep) {
            repForce += (minSep - dist) * 0.28;
          }
          const fx = (dx / dist) * repForce * strength;
          const fy = (dy / dist) * repForce * strength;
          const fz = isFlat ? 0 : (dz / dist) * repForce * strength;

          if (!pinnedSet.has(bA.id)) vA.add(new THREE.Vector3(-fx, -fy, -fz));
          if (!pinnedSet.has(bB.id)) vB.add(new THREE.Vector3(fx, fy, fz));
        }
      }

      // Spring attraction along visible edges
      for (const e of visibleEdges) {
        if (e.source === e.target) continue;
        const pA = pMap.get(e.source);
        const pB = pMap.get(e.target);
        const vA = vMap.get(e.source);
        const vB = vMap.get(e.target);
        if (!pA || !pB || !vA || !vB) continue;

        const impMult = fp.importanceWeighted ? (getEdgeImportance(e) === 3 ? 1.45 : getEdgeImportance(e) === 1 ? 0.65 : 1) : 1;
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const dz = isFlat ? 0 : pB.z - pA.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const diff = dist - fp.linkDistance / impMult;
        const spring = diff * fp.attraction * 0.015 * impMult * strength;

        const fx = (dx / dist) * spring;
        const fy = (dy / dist) * spring;
        const fz = isFlat ? 0 : (dz / dist) * spring;

        if (!pinnedSet.has(e.source)) vA.add(new THREE.Vector3(fx, fy, fz));
        if (!pinnedSet.has(e.target)) vB.add(new THREE.Vector3(-fx, -fy, -fz));
      }

      // Center gravity + integrate velocity
      let maxSpeed = 0;
      for (const b of blocks) {
        if (pinnedSet.has(b.id)) continue;
        const p = pMap.get(b.id);
        const v = vMap.get(b.id);
        const mesh = sphereMapRef.current.get(b.id);
        if (!p || !v || !mesh) continue;

        v.x -= p.x * fp.centerGravity * 0.012 * strength;
        v.y -= p.y * fp.centerGravity * 0.012 * strength;
        if (!isFlat) v.z -= p.z * fp.centerGravity * 0.012 * strength;
        else {
          p.z = 0;
          v.z = 0;
        }

        v.multiplyScalar(0.82);
        const speed = v.length();
        maxSpeed = Math.max(maxSpeed, speed);
        if (speed > 0.01) {
          p.add(v);
          mesh.position.copy(p);
          const hitMesh = hitSphereMapRef.current.get(b.id);
          if (hitMesh) hitMesh.position.copy(p);
          movedIds.add(b.id);
        }
      }

      if (movedIds.size > 0) {
        refreshEdgesForBlocks(movedIds);
        requestRender();
      }

      stepsRun += 1;
      if ((stepsRun > 18 && maxSpeed < 0.06) || stepsRun >= 260) {
        setSimulationRunning(false);
        commitAllSimulatedPositions();
        return;
      }

      simFrameRef.current = window.requestAnimationFrame(tick);
    };

    simFrameRef.current = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (simFrameRef.current !== null) {
        window.cancelAnimationFrame(simFrameRef.current);
        simFrameRef.current = null;
      }
    };
  }, [commitAllSimulatedPositions, refreshEdgesForBlocks, requestRender, simulationRunning, visibleEdges]);

  // Camera actions
  const handleFitAll = useCallback(() => {
    const cam = activeCameraRef.current;
    if (!cam) return;
    if (posMapRef.current.size === 0) {
      animateCameraTo(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 80, 260));
      return;
    }
    const box = new THREE.Box3();
    for (const [id, vec] of posMapRef.current.entries()) {
      const r = metricsRef.current.get(id)?.radius || 8;
      box.expandByPoint(new THREE.Vector3(vec.x - r, vec.y - r, vec.z - r));
      box.expandByPoint(new THREE.Vector3(vec.x + r, vec.y + r, vec.z + r));
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 60);
    const fov = perspCameraRef.current?.fov || 48;
    const dist = (maxDim / (2 * Math.tan((fov * Math.PI) / 360))) * 1.45;
    animateCameraTo(center, new THREE.Vector3(center.x, center.y + dist * 0.28, center.z + dist));
  }, [animateCameraTo]);

  const handleFocusBlock = useCallback(
    (blockId: string) => {
      const targetVec = posMapRef.current.get(blockId);
      if (!targetVec) return;
      const r = metricsRef.current.get(blockId)?.radius || 10;
      const offset = Math.max(75, r * 6.5);
      animateCameraTo(
        targetVec.clone(),
        new THREE.Vector3(targetVec.x + offset * 0.3, targetVec.y + offset * 0.35, targetVec.z + offset)
      );
    },
    [animateCameraTo]
  );

  // Follow Selected auto-focus
  useEffect(() => {
    if (followSelected && primarySelectedId) {
      handleFocusBlock(primarySelectedId);
    }
  }, [followSelected, handleFocusBlock, primarySelectedId]);

  // Focus active presentation step automatically
  useEffect(() => {
    if (!presentationMode || presInOverview || !currentPresStep) return;
    if (currentPresStep.kind === 'block') {
      handleFocusBlock(currentPresStep.targetId);
    } else {
      const edg = edgeMap.get(currentPresStep.targetId);
      if (edg) {
        const pA = posMapRef.current.get(edg.source);
        const pB = posMapRef.current.get(edg.target);
        if (pA && pB) {
          const mid = pA.clone().add(pB).multiplyScalar(0.5);
          const dist = Math.max(90, pA.distanceTo(pB) * 1.35);
          animateCameraTo(mid, new THREE.Vector3(mid.x + dist * 0.25, mid.y + dist * 0.3, mid.z + dist));
        }
      }
    }
  }, [animateCameraTo, currentPresStep, edgeMap, handleFocusBlock, presInOverview, presentationMode]);

  // Presentation autoplay
  useEffect(() => {
    if (!presentationMode || !presAutoplay || presInOverview || presentationSteps.length === 0) return;
    const delayMs = Math.max(2000, (activePresentationPlan?.autoplaySeconds || 5) * 1000);
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setPresStepIdx((prev) => {
        if (prev >= presentationSteps.length - 1) {
          setPresAutoplay(false);
          return prev;
        }
        const nextIdx = prev + 1;
        const st = presentationSteps[nextIdx];
        if (st) setPresVisited((v) => new Set(v).add(st.targetId));
        return nextIdx;
      });
    }, delayMs);
    return () => window.clearInterval(id);
  }, [activePresentationPlan?.autoplaySeconds, presAutoplay, presInOverview, presentationMode, presentationSteps]);

  const handleChangeChartGraphSettings = useCallback(
    (nextSettings: BlocGraphSettings) => {
      if (onPersistViewport) {
        onChangeDocument({ ...doc, graphSettings: nextSettings }, { recordUndo: false });
        onPersistViewport({ graphSettings: nextSettings });
      } else {
        onChangeDocument({ ...doc, graphSettings: nextSettings }, { recordUndo: false });
      }
    },
    [doc, onChangeDocument, onPersistViewport]
  );

  // Selection history tracking (Back/Forward exploration)
  useEffect(() => {
    if (!primarySelectedId) return;
    setSelectionHistory((prev) => {
      if (prev[prev.length - 1] === primarySelectedId) return prev;
      const next = [...prev.slice(-19), primarySelectedId];
      setSelectionHistIdx(next.length - 1);
      return next;
    });
  }, [primarySelectedId]);

  const toggleFullscreen = useCallback(() => {
    void fs.toggleFullscreen();
  }, [fs]);

  // Update edge(s) batch from inspector or 1/2/3 keyboard shortcuts
  const handleUpdateEdges = useCallback(
    (edgeIds: string[], patch: Partial<BlocEdge>) => {
      if (readableMode) return;
      const targetSet = new Set(edgeIds);
      const nextEdges = doc.edges.map((e) => (targetSet.has(e.id) ? { ...e, ...patch } : e));
      onChangeDocument({ ...doc, edges: nextEdges }, { recordUndo: true });
    },
    [doc, onChangeDocument, readableMode]
  );

  // Keyboard shortcuts: 1/2/3 for selected arrow importance, Escape closes popovers/fullscreen before presentation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        if (searchOpen) { setSearchOpen(false); return; }
        if (tracePanelOpen) { setTracePanelOpen(false); return; }
        if (layoutMenuOpen) { setLayoutMenuOpen(false); return; }
        if (appearanceMenuOpen) { setAppearanceMenuOpen(false); return; }
        if (bookmarksMenuOpen) { setBookmarksMenuOpen(false); return; }
        if (settingsOpen) { setSettingsOpen(false); return; }
        if (fullscreen) { void fs.exitFullscreen(); return; }
      }
      if (!readableMode && (e.key === '1' || e.key === '2' || e.key === '3') && selectedEdgeIds.length > 0 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const lvl = Number(e.key) as BlocEdgeImportance;
        handleUpdateEdges(selectedEdgeIds, {
          importance: lvl,
          width: BLOC_IMPORTANCE_META[lvl].defaultWidth,
          legacyStrokeWidth: undefined,
        });
        onToast(`Set ${selectedEdgeIds.length} arrow(s) to Level ${lvl} (${BLOC_IMPORTANCE_META[lvl].name}).`, 'info');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    appearanceMenuOpen,
    bookmarksMenuOpen,
    fs,
    fullscreen,
    handleUpdateEdges,
    layoutMenuOpen,
    onToast,
    readableMode,
    searchOpen,
    selectedEdgeIds,
    settingsOpen,
    tracePanelOpen,
  ]);

  const handleApplyLayout3D = useCallback(
    (layoutType: BlocLayoutType3D) => {
      if (readableMode) {
        onToast('Exit Readable Mode to rearrange 3D layout.', 'info');
        return;
      }
      setSimulationRunning(false);
      setLayoutNotice(null);
      if (layoutType === 'force') {
        setSimulationRunning(true);
        handleChangeChartGraphSettings({ ...graphSettings, activeLayout3D: 'force', flatNetwork: false });
        onToast('Force-directed 3D layout running (click Pause when settled).', 'info');
        return;
      }
      if (layoutType === 'flat') {
        handleChangeChartGraphSettings({ ...graphSettings, activeLayout3D: 'flat', flatNetwork: true });
        onToast('Flat Network view enabled (saved 3D Z coordinates preserved).', 'info');
        return;
      }
      let nextPosMap: Map<string, BlocPosition3D>;
      if (layoutType === 'radial') {
        const res = computeRadialLayout3D(doc, primarySelectedId, { preservePinned: true, currentPositions: savedPos3Map });
        nextPosMap = res.positions;
        setLayoutNotice(`Radial layout anchored on ${blockMap.get(res.anchorId || '')?.title || 'hub node'}.`);
      } else if (layoutType === 'hierarchical') {
        const res = computeHierarchicalLayout3D(doc, { preservePinned: true, currentPositions: savedPos3Map });
        nextPosMap = res.positions;
        setLayoutNotice(
          res.cycles.length > 0
            ? `Hierarchical layout arranged (${res.layerCount} layers). ${res.cycles.length} feedback cycle(s) grouped safely.`
            : `Hierarchical layout arranged across ${res.layerCount} layers.`
        );
      } else if (layoutType === 'cluster') {
        const res = computeGroupClustersLayout3D(doc, graphSettings.clusterGroupBy3D || 'group', {
          preservePinned: true,
          currentPositions: savedPos3Map,
        });
        nextPosMap = res.positions;
        setLayoutNotice(`Clustered into ${res.clusters.length} group region(s).`);
      } else {
        handleChangeChartGraphSettings({ ...graphSettings, activeLayout3D: 'manual', flatNetwork: false });
        return;
      }

      const nextBlocks = doc.blocks.map((b) => {
        const p = nextPosMap.get(b.id);
        return p ? { ...b, position3D: { ...p } } : b;
      });
      const nextSettings: BlocGraphSettings = {
        ...graphSettings,
        activeLayout3D: layoutType,
        flatNetwork: false,
        ...(layoutType === 'cluster' ? { clusterHulls3D: true } : {}),
      };
      onChangeDocument({ ...doc, blocks: nextBlocks, graphSettings: nextSettings }, { recordUndo: true });
    },
    [blockMap, doc, graphSettings, onChangeDocument, onToast, primarySelectedId, readableMode, savedPos3Map]
  );

  const handleSaveNamedLayout = useCallback(() => {
    const name = layoutNameInput.trim();
    if (!name) return;
    const positions: Record<string, BlocPosition3D> = {};
    for (const b of doc.blocks) {
      const p = savedPos3Map.get(b.id);
      if (p) positions[b.id] = { ...p };
    }
    const nextLayout: BlocSavedLayout3D = {
      id: `lay-${Date.now().toString(36)}`,
      name,
      layoutType: graphSettings.activeLayout3D,
      positions,
      createdAt: new Date().toISOString(),
    };
    const nextList = [...(graphSettings.savedLayouts3D || []), nextLayout].slice(-24);
    handleChangeChartGraphSettings({ ...graphSettings, savedLayouts3D: nextList });
    setLayoutNameInput('');
    onToast(`Saved 3D layout "${name}".`, 'success');
  }, [doc.blocks, graphSettings, layoutNameInput, onToast, savedPos3Map]);

  const handleLoadNamedLayout = useCallback(
    (layout: BlocSavedLayout3D) => {
      if (readableMode) return;
      const nextBlocks = doc.blocks.map((b) => {
        const p = layout.positions[b.id];
        return p ? { ...b, position3D: { ...p } } : b;
      });
      onChangeDocument(
        { ...doc, blocks: nextBlocks, graphSettings: { ...graphSettings, activeLayout3D: layout.layoutType, flatNetwork: false } },
        { recordUndo: true }
      );
      onToast(`Restored 3D layout "${layout.name}".`, 'info');
    },
    [doc, graphSettings, onChangeDocument, onToast, readableMode]
  );

  const handleCameraPreset = useCallback(
    (preset: 'front' | 'back' | 'top' | 'side' | 'iso') => {
      const ctrl = controlsRef.current;
      const cam = activeCameraRef.current;
      if (!ctrl || !cam) return;
      const target = ctrl.target.clone();
      const dist = Math.max(80, cam.position.distanceTo(target));
      const dir =
        preset === 'front'
          ? new THREE.Vector3(0, 0, 1)
          : preset === 'back'
            ? new THREE.Vector3(0, 0, -1)
            : preset === 'top'
              ? new THREE.Vector3(0, 1, 0.01)
              : preset === 'side'
                ? new THREE.Vector3(1, 0, 0)
                : new THREE.Vector3(0.6, 0.45, 0.72);
      dir.normalize();
      animateCameraTo(target, target.clone().add(dir.multiplyScalar(dist)));
    },
    [animateCameraTo]
  );

  const handleSaveBookmark = useCallback(() => {
    const name = bookmarkNameInput.trim();
    const ctrl = controlsRef.current;
    const cam = activeCameraRef.current;
    if (!name || !ctrl || !cam) return;
    const bm: BlocCameraBookmark3D = {
      id: `bm-${Date.now().toString(36)}`,
      name,
      position: [Number(cam.position.x.toFixed(2)), Number(cam.position.y.toFixed(2)), Number(cam.position.z.toFixed(2))],
      target: [Number(ctrl.target.x.toFixed(2)), Number(ctrl.target.y.toFixed(2)), Number(ctrl.target.z.toFixed(2))],
      orthographic: graphSettings.orthographic3D,
    };
    handleChangeChartGraphSettings({
      ...graphSettings,
      cameraBookmarks3D: [...(graphSettings.cameraBookmarks3D || []), bm].slice(-24),
    });
    setBookmarkNameInput('');
    onToast(`Saved camera bookmark "${name}".`, 'success');
  }, [bookmarkNameInput, graphSettings, onToast]);

  const handleJumpBookmark = useCallback(
    (bm: BlocCameraBookmark3D) => {
      if (typeof bm.orthographic === 'boolean' && bm.orthographic !== graphSettings.orthographic3D) {
        handleChangeChartGraphSettings({ ...graphSettings, orthographic3D: bm.orthographic });
      }
      animateCameraTo(
        new THREE.Vector3(bm.target[0], bm.target[1], bm.target[2]),
        new THREE.Vector3(bm.position[0], bm.position[1], bm.position[2])
      );
    },
    [animateCameraTo, graphSettings]
  );

  const handleRunTracePath = useCallback(() => {
    const res = traceDirectedPath(doc.blocks, visibleEdges, traceSourceId, traceTargetId, {
      preferImportant: tracePreferImportant,
      maxAlternates: 2,
    });
    setTraceResult(res);
    if (!res.found) {
      onToast(res.reason || 'No directed path found.', 'warning');
    } else if (res.primary) {
      onToast(`Path traced: ${res.primary.hopCount} hop(s) (+${res.alternates.length} alt).`, 'success');
      handleFocusBlock(res.primary.blockIds[0]);
    }
  }, [doc.blocks, handleFocusBlock, onToast, tracePreferImportant, traceSourceId, traceTargetId, visibleEdges]);

  const handleReset3DLayout = useCallback(() => {
    if (readableMode) return;
    setSimulationRunning(false);
    setLayoutNotice(null);
    const fresh = resolve3DPositions(doc.blocks, doc.edges, sizeMode, true);
    const nextBlocks = doc.blocks.map((b) => {
      const p = fresh.get(b.id);
      return p ? { ...b, position3D: { ...p, pinned: false } } : b;
    });
    onChangeDocument({ ...doc, blocks: nextBlocks }, { recordUndo: true });
    onToast('3D Space layout reset (2D positions unchanged).', 'info');
  }, [doc, onChangeDocument, onToast, readableMode, sizeMode]);

  const handleCaptureSnapshotAndExport = useCallback(() => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = activeCameraRef.current;
    if (!renderer || !scene || !camera) {
      onOpenExport(null);
      return;
    }
    try {
      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');
      onOpenExport(dataUrl);
    } catch {
      onToast('Could not capture 3D PNG snapshot; opening Export dialog.', 'warning');
      onOpenExport(null);
    }
  }, [onOpenExport, onToast]);

  const selectedEdgesList = useMemo(
    () => selectedEdgeIds.map((id) => edgeMap.get(id)).filter((e): e is BlocEdge => Boolean(e)),
    [edgeMap, selectedEdgeIds]
  );

  const inspectedBlock: BlocBlock | null = useMemo(() => {
    const id = primarySelectedId || hoveredBlockId;
    if (!id) return null;
    return doc.blocks.find((b) => b.id === id) || null;
  }, [doc.blocks, hoveredBlockId, primarySelectedId]);

  const inspectedMetrics = inspectedBlock ? metrics.get(inspectedBlock.id) || null : null;
  const inspectedPos = inspectedBlock
    ? savedPos3Map.get(inspectedBlock.id) || { x: 0, y: 0, z: 0, pinned: false }
    : null;

  const neighborSummary = useMemo(() => {
    let minN = Infinity;
    let maxN = 0;
    for (const m of metrics.values()) {
      minN = Math.min(minN, m.uniqueNeighborCount);
      maxN = Math.max(maxN, m.uniqueNeighborCount);
    }
    if (!Number.isFinite(minN)) minN = 0;
    return { minN, maxN };
  }, [metrics]);

  // Outgoing branch choices for active Presentation block
  const outgoingBranches = useMemo(() => {
    if (!currentPresStep || currentPresStep.kind !== 'block') return [];
    const results: Array<{ edge: BlocEdge; target: BlocBlock }> = [];
    for (const e of visibleEdges) {
      if (e.source === currentPresStep.targetId && e.target !== currentPresStep.targetId) {
        const tgt = blockMap.get(e.target);
        if (tgt) results.push({ edge: e, target: tgt });
      }
    }
    results.sort((a, b) => getEdgeImportance(b.edge) - getEdgeImportance(a.edge));
    return results;
  }, [blockMap, currentPresStep, visibleEdges]);

  const hideChrome = presentationMode || (fullscreen && readableMode) || fs.kind === 'theater';

  return (
    <div
      ref={rootWrapRef}
      className={`flex flex-col min-h-0 bg-[var(--pr-app-bg)] text-[var(--pr-text-primary)] ${
        fullscreen ? 'fixed inset-0 z-[60] w-screen h-screen' : 'h-full'
      }`}
    >
      {/* Floating auto-hiding Full-Display control strip (Readable & Presentation modes) */}
      <BlocFullscreenStrip
        visible={fullscreen}
        fullscreenKind={fs.kind}
        viewMode="3d"
        contentMode={presentationMode ? 'presentation' : readableMode ? 'readable' : 'edit'}
        title={chart.title}
        onExitFullscreen={() => void fs.exitFullscreen()}
        onEndPresentation={
          presentationMode
            ? () => {
                setPresAutoplay(false);
                setPresTempFocusId(null);
                onChangePresentationPlan?.(null);
              }
            : undefined
        }
        onSwitchViewMode={
          onRequestSwitchView
            ? (next) => {
                if (next === '2d') {
                  onRequestSwitchView('2d', { readable: readableMode, fullscreen });
                }
              }
            : undefined
        }
        onSwitchContentMode={(next) => {
          if (next === 'readable') {
            if (presentationMode) {
              setPresAutoplay(false);
              onChangePresentationPlan?.(null);
            }
            setReadableMode(true);
          } else {
            setReadableMode(false);
            if (!presentationMode && doc.presentationPlans && doc.presentationPlans.length > 0) {
              onChangePresentationPlan?.(doc.presentationPlans[0]);
            } else if (!presentationMode) {
              setPresentationModalOpen(true);
            }
          }
        }}
        onFitView={handleFitAll}
      />

      {/* Compact V3 3D Space Header */}
      {!hideChrome && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--pr-border)] bg-[var(--pr-panel-bg)]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBackTo2D}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs font-medium cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              2D Editor
            </button>
            <button
              type="button"
              onClick={onBackToLibrary}
              className="px-2 py-1.5 rounded-lg text-xs text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            >
              Charts
            </button>
            <span className="text-xs text-[var(--pr-text-muted)]">/</span>
            <span className="text-sm font-semibold text-[var(--pr-heading)] truncate max-w-[160px]">{chart.title}</span>
            <span className="px-2 py-0.5 rounded bg-[var(--pr-accent-subtle-bg)] border border-[var(--pr-accent-border)] text-[10px] font-medium text-[var(--pr-accent)]">
              {readableMode ? 'Readable 3D' : graphSettings.flatNetwork ? 'Flat Network' : '3D Space'}
            </span>
            {saveState === 'saving' && <span className="text-[11px] text-[var(--pr-text-muted)]">Saving…</span>}
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--pr-success)]">
                <Check className="w-3 h-3" /> Saved
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {/* Search Toggle */}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                searchOpen
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Search nodes and arrows"
            >
              <Search className="w-3.5 h-3.5" />
            </button>

            {/* Trace Path */}
            <button
              type="button"
              onClick={() => {
                setTracePanelOpen((v) => !v);
                if (!traceSourceId && primarySelectedId) setTraceSourceId(primarySelectedId);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                tracePanelOpen || traceResult?.found
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Trace directed path between two nodes"
            >
              <Route className="w-3.5 h-3.5" /> Path
            </button>

            {/* Appearance Presets Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAppearanceMenuOpen((v) => !v);
                  setLayoutMenuOpen(false);
                  setBookmarksMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                  appearanceMenuOpen
                    ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                    : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                }`}
                title="Appearance presets & matte dot sizing"
              >
                <Sparkles className="w-3.5 h-3.5" /> Look
              </button>
              {appearanceMenuOpen && (
                <div className="absolute right-0 top-full mt-1 z-40 w-64 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2.5 shadow-xl text-xs space-y-2">
                  <div className="font-semibold text-[var(--pr-heading)] flex items-center justify-between">
                    <span>3D Appearance</span>
                    <button
                      type="button"
                      onClick={() => handleChangeChartGraphSettings(applySmallMatteNodesPreset(graphSettings))}
                      className="text-[10px] text-[var(--pr-accent)] hover:underline cursor-pointer"
                    >
                      Small Matte Nodes
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {BLOC_APPEARANCE_PRESETS_3D.map((pid: BlocAppearancePreset3D) => {
                      const spec = BLOC_APPEARANCE_PRESET_SPECS[pid];
                      const active = graphSettings.appearancePreset3D === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() =>
                            handleChangeChartGraphSettings({
                              ...graphSettings,
                              ...getAppearancePresetOverrides(pid),
                            })
                          }
                          className={`px-2 py-1.5 rounded-lg border text-left cursor-pointer ${
                            active
                              ? 'border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-heading)] font-medium'
                              : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                          }`}
                        >
                          <div className="text-[11px]">{spec.label}</div>
                        </button>
                      );
                    })}
                  </div>
                  <label className="block text-[10px] text-[var(--pr-text-secondary)]">
                    Dot Size ({graphSettings.nodeScaleFactor3D.toFixed(2)}× base)
                    <input
                      type="range"
                      min={0.2}
                      max={1.0}
                      step={0.02}
                      value={graphSettings.nodeScaleFactor3D}
                      onChange={(e) =>
                        handleChangeChartGraphSettings({
                          ...graphSettings,
                          nodeScaleFactor3D: Number(e.target.value),
                          hasExplicitNodeSize: true,
                        })
                      }
                      className="w-full accent-[var(--pr-accent)]"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={graphSettings.showDirectionFlow}
                      onChange={(e) =>
                        handleChangeChartGraphSettings({ ...graphSettings, showDirectionFlow: e.target.checked })
                      }
                    />
                    <span>Show Direction Flow on active path</span>
                  </label>
                </div>
              )}
            </div>

            {/* 6 Spatial Layouts Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setLayoutMenuOpen((v) => !v);
                  setAppearanceMenuOpen(false);
                  setBookmarksMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                  layoutMenuOpen
                    ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                    : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                }`}
                title="3D Spatial Layouts"
              >
                <Layers className="w-3.5 h-3.5" /> Layout
              </button>
              {layoutMenuOpen && (
                <div className="absolute right-0 top-full mt-1 z-40 w-64 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2.5 shadow-xl text-xs space-y-2">
                  <div className="font-semibold text-[var(--pr-heading)]">Spatial Layouts</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['manual', 'Free / Manual'],
                        ['force', simulationRunning ? 'Pause Force' : 'Force-directed'],
                        ['radial', 'Radial / Hub'],
                        ['hierarchical', 'Hierarchical'],
                        ['cluster', 'Group Clusters'],
                        ['flat', 'Flat Network'],
                      ] as Array<[BlocLayoutType3D, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          if (id === 'force' && simulationRunning) {
                            setSimulationRunning(false);
                            commitAllSimulatedPositions();
                          } else {
                            handleApplyLayout3D(id);
                          }
                        }}
                        className={`px-2 py-1.5 rounded border text-left text-[11px] cursor-pointer ${
                          graphSettings.activeLayout3D === id || (id === 'force' && simulationRunning)
                            ? 'border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                            : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={readableMode}
                    onClick={handleReset3DLayout}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset 3D Layout
                  </button>
                  <div className="border-t border-[var(--pr-border)] pt-2 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)]">Saved Layouts</div>
                    <div className="flex gap-1">
                      <input
                        value={layoutNameInput}
                        onChange={(e) => setLayoutNameInput(e.target.value)}
                        placeholder="Layout name…"
                        className="flex-1 min-w-0 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveNamedLayout}
                        className="px-2 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                    {(graphSettings.savedLayouts3D || []).map((lay) => (
                      <div key={lay.id} className="flex items-center justify-between gap-1 px-1.5 py-1 rounded bg-[var(--pr-panel-alt-bg)]">
                        <button
                          type="button"
                          onClick={() => handleLoadNamedLayout(lay)}
                          className="truncate text-left flex-1 text-[11px] hover:text-[var(--pr-accent)] cursor-pointer"
                        >
                          {lay.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleChangeChartGraphSettings({
                              ...graphSettings,
                              savedLayouts3D: (graphSettings.savedLayouts3D || []).filter((x) => x.id !== lay.id),
                            })
                          }
                          className="p-0.5 text-[var(--pr-text-muted)] hover:text-[var(--pr-error)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Camera Bookmarks & Orientation */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setBookmarksMenuOpen((v) => !v);
                  setLayoutMenuOpen(false);
                  setAppearanceMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                  bookmarksMenuOpen
                    ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                    : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                }`}
                title="Camera orientation views & bookmarks"
              >
                <Compass className="w-3.5 h-3.5" />
              </button>
              {bookmarksMenuOpen && (
                <div className="absolute right-0 top-full mt-1 z-40 w-60 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2.5 shadow-xl text-xs space-y-2">
                  <div className="font-semibold text-[var(--pr-heading)]">Camera Views</div>
                  <div className="grid grid-cols-5 gap-1">
                    {(['front', 'back', 'top', 'side', 'iso'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => handleCameraPreset(v)}
                        className="px-1 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[10px] capitalize cursor-pointer"
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={graphSettings.orthographic3D}
                      onChange={(e) =>
                        handleChangeChartGraphSettings({ ...graphSettings, orthographic3D: e.target.checked })
                      }
                    />
                    <span>Orthographic projection</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={followSelected}
                      onChange={(e) => setFollowSelected(e.target.checked)}
                    />
                    <span>Follow selected node</span>
                  </label>
                  <div className="border-t border-[var(--pr-border)] pt-2 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)] flex items-center gap-1">
                      <Bookmark className="w-3 h-3" /> Bookmarks
                    </div>
                    <div className="flex gap-1">
                      <input
                        value={bookmarkNameInput}
                        onChange={(e) => setBookmarkNameInput(e.target.value)}
                        placeholder="View name…"
                        className="flex-1 min-w-0 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveBookmark}
                        className="px-2 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                    {(graphSettings.cameraBookmarks3D || []).map((bm) => (
                      <div key={bm.id} className="flex items-center justify-between gap-1 px-1.5 py-1 rounded bg-[var(--pr-panel-alt-bg)]">
                        <button
                          type="button"
                          onClick={() => handleJumpBookmark(bm)}
                          className="truncate text-left flex-1 text-[11px] hover:text-[var(--pr-accent)] cursor-pointer"
                        >
                          {bm.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleChangeChartGraphSettings({
                              ...graphSettings,
                              cameraBookmarks3D: (graphSettings.cameraBookmarks3D || []).filter((x) => x.id !== bm.id),
                            })
                          }
                          className="p-0.5 text-[var(--pr-text-muted)] hover:text-[var(--pr-error)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Importance Filter */}
            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]">
              <Filter className="w-3 h-3 text-[var(--pr-text-muted)]" />
              <select
                aria-label="Filter 3D arrows by importance"
                value={importanceFilter}
                onChange={(e) => setImportanceFilter(e.target.value as BlocImportanceFilter)}
                className="bg-transparent text-xs text-[var(--pr-text-primary)] outline-none"
              >
                <option value="all">All Arrows</option>
                <option value="important_plus">Important+</option>
                <option value="primary_only">Primary Only</option>
              </select>
              {hiddenEdgesCount > 0 && (
                <span className="text-[10px] px-1 rounded bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]">
                  +{hiddenEdgesCount}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
              title="Toggle labels"
            >
              {showLabels ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={handleFitAll}
              className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
              title="Fit all nodes in view"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                settingsOpen
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Open 3D Settings (Appearance / Layout / Camera / Performance)"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setReadableMode((v) => !v);
                setSimulationRunning(false);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                readableMode
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
              }`}
              title="Readable Mode (view only — edits disabled, pan/orbit/inspect enabled)"
            >
              <BookOpen className="w-3.5 h-3.5" /> Readable
            </button>

            <button
              type="button"
              onClick={() => setPresentationModalOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
              title="Present this graph in 3D or 2D"
            >
              <Presentation className="w-3.5 h-3.5" /> Present
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
              title={fullscreen ? 'Exit Full Screen (F11)' : 'True Full Screen (F11)'}
            >
              {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={handleCaptureSnapshotAndExport}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" /> Export
            </button>
          </div>
        </div>
      )}

      {/* Main 3D Viewport + Contextual Side Inspector */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 relative min-w-0 min-h-0 bg-[var(--pr-app-bg)]">
          {webglError ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[var(--pr-panel-bg)]">
              <AlertTriangle className="w-9 h-9 text-[var(--pr-warning)]" />
              <h3 className="text-base font-semibold text-[var(--pr-heading)]">3D Space Unavailable on This Device</h3>
              <p className="text-xs text-[var(--pr-text-secondary)] max-w-md">{webglError}</p>
              <div className="flex items-center gap-2 mt-2">
                <button
                  type="button"
                  onClick={onBackTo2D}
                  className="px-3 py-1.5 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer"
                >
                  Return to 2D Editor
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWebglError(null);
                    setWebglLostKey((k) => k + 1);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry 3D
                </button>
                <button
                  type="button"
                  onClick={() => onOpenExport(null)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Chart
                </button>
              </div>
            </div>
          ) : (
            <>
              <div ref={containerRef} data-zoom-surface="local" className="w-full h-full" />

              {/* Borderless Obsidian-Style Floating Node Labels */}
              {showLabels && (projectedLabels.length > 0 || projectedEdgeLabels.length > 0) && (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  {projectedEdgeLabels.map((el) => (
                    <div
                      key={`elbl-${el.id}`}
                      style={{
                        left: `${el.x}px`,
                        top: `${el.y}px`,
                        transform: 'translate(-50%, -50%)',
                        opacity: el.dimmed ? 0.25 : 0.88,
                        fontSize: `${Math.max(9, graphSettings.labelFontSize - 1)}px`,
                        textShadow: darkBg ? '0 1px 3px rgba(0,0,0,0.9)' : '0 1px 3px rgba(255,255,255,0.95)',
                      }}
                      className={`absolute whitespace-nowrap font-medium ${
                        el.selected ? 'text-[var(--pr-accent)]' : 'text-[var(--pr-text-secondary)]'
                      }`}
                    >
                      {el.text}
                    </div>
                  ))}
                  {projectedLabels.map((lbl) => (
                    <div
                      key={lbl.id}
                      style={{
                        left: `${lbl.x}px`,
                        top: `${lbl.y}px`,
                        transform: 'translate(-50%, -50%)',
                        opacity: lbl.dimmed ? Math.max(0.2, 1 - graphSettings.dimmingStrength) : 1,
                        fontSize: `${graphSettings.labelFontSize}px`,
                        textShadow: darkBg
                          ? '0 1px 4px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.8)'
                          : '0 1px 4px rgba(255,255,255,0.95), 0 0 2px rgba(255,255,255,0.9)',
                      }}
                      className={`absolute whitespace-nowrap tracking-tight ${
                        lbl.selected || lbl.hovered
                          ? 'font-semibold text-[var(--pr-accent)]'
                          : 'font-medium text-[var(--pr-text-primary)]'
                      }`}
                    >
                      {lbl.title}
                    </div>
                  ))}
                </div>
              )}

              {/* Clickable Edge Bundle Selector Popover when multiple arrows overlap */}
              {bundlePopover && (
                <div
                  style={{ left: `${bundlePopover.x}px`, top: `${bundlePopover.y}px` }}
                  className="absolute z-30 w-60 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2 shadow-xl text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="font-semibold text-[var(--pr-heading)]">
                      Arrows in Bundle ({bundlePopover.edges.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setBundlePopover(null)}
                      className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {bundlePopover.edges.map((ed) => {
                      const imp = getEdgeImportance(ed);
                      const active = selectedEdgeIds.includes(ed.id);
                      const srcName = blockMap.get(ed.source)?.title || ed.source;
                      const tgtName = blockMap.get(ed.target)?.title || ed.target;
                      return (
                        <button
                          key={ed.id}
                          type="button"
                          onClick={() => {
                            onSelectBlocks([]);
                            selectEdgeList([ed.id]);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded border text-left cursor-pointer ${
                            active
                              ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                              : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">
                              {ed.label || `${srcName} → ${tgtName}`}
                            </div>
                            <div className="text-[10px] text-[var(--pr-text-muted)] truncate">
                              {srcName} → {tgtName}
                            </div>
                          </div>
                          <span className="shrink-0 text-[10px] font-semibold">L{imp}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectBlocks([]);
                      selectEdgeList(bundlePopover.edges.map((e) => e.id));
                      setBundlePopover(null);
                    }}
                    className="w-full py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
                  >
                    Select All ({bundlePopover.edges.length}) for Batch Edit
                  </button>
                </div>
              )}

              {/* Graph Settings Drawer */}
              {settingsOpen && !presentationMode && (
                <div className="absolute top-3 right-3 z-30">
                  <BlocGraphSettingsPanel
                    settings={graphSettings}
                    mode="3d"
                    onChangeChartSettings={handleChangeChartGraphSettings}
                    onSaveAsGlobalDefault={onSaveGlobalGraphSettings}
                    onClose={() => setSettingsOpen(false)}
                  />
                </div>
              )}

              {/* Floating Search Bar Overlay */}
              {searchOpen && (
                <div className="absolute top-3 left-3 z-30 flex items-center gap-1.5 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] px-2.5 py-1.5 shadow-xl text-xs">
                  <Search className="w-3.5 h-3.5 text-[var(--pr-text-muted)]" />
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSearchMatchIdx(0);
                    }}
                    placeholder="Search nodes or arrows…"
                    className="w-44 bg-transparent outline-none text-xs"
                  />
                  {searchQuery && (
                    <span className="text-[10px] text-[var(--pr-text-muted)] whitespace-nowrap">
                      {searchMatches.length === 0 ? '0' : `${searchMatchIdx + 1}/${searchMatches.length}`}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={searchMatches.length === 0}
                    onClick={() => {
                      const prev = (searchMatchIdx - 1 + searchMatches.length) % searchMatches.length;
                      setSearchMatchIdx(prev);
                      const hit = searchMatches[prev];
                      if (hit.kind === 'block') {
                        onSelectBlocks([hit.id]);
                        handleFocusBlock(hit.id);
                      } else {
                        selectEdgeList([hit.id]);
                      }
                    }}
                    className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={searchMatches.length === 0}
                    onClick={() => {
                      const next = (searchMatchIdx + 1) % searchMatches.length;
                      setSearchMatchIdx(next);
                      const hit = searchMatches[next];
                      if (hit.kind === 'block') {
                        onSelectBlocks([hit.id]);
                        handleFocusBlock(hit.id);
                      } else {
                        selectEdgeList([hit.id]);
                      }
                    }}
                    className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchOpen(false);
                    }}
                    className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Floating Trace Directed Path Panel */}
              {tracePanelOpen && !presentationMode && (
                <div className="absolute top-3 left-3 z-30 w-72 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-3 shadow-xl text-xs space-y-2">
                  <div className="flex items-center justify-between font-semibold text-[var(--pr-heading)]">
                    <span className="inline-flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
                      Trace Directed Path
                    </span>
                    <button
                      type="button"
                      onClick={() => setTracePanelOpen(false)}
                      className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <select
                    value={traceSourceId}
                    onChange={(e) => setTraceSourceId(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    <option value="">Source node…</option>
                    {doc.blocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title || b.id}
                      </option>
                    ))}
                  </select>
                  <select
                    value={traceTargetId}
                    onChange={(e) => setTraceTargetId(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-[11px]"
                  >
                    <option value="">Destination node…</option>
                    {doc.blocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title || b.id}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tracePreferImportant}
                      onChange={(e) => setTracePreferImportant(e.target.checked)}
                    />
                    <span>Prefer higher-importance arrows</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRunTracePath}
                      className="flex-1 px-2.5 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] font-medium cursor-pointer"
                    >
                      Trace
                    </button>
                    {traceResult && (
                      <button
                        type="button"
                        onClick={() => setTraceResult(null)}
                        className="px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {traceResult && (
                    <div className="text-[11px] pt-1 border-t border-[var(--pr-border)] text-[var(--pr-text-secondary)]">
                      {traceResult.found && traceResult.primary ? (
                        <div className="space-y-1">
                          <div className="font-medium text-[var(--pr-heading)]">
                            {traceResult.primary.hopCount} hop(s) · {traceResult.alternates.length} alt
                          </div>
                          <div className="text-[10px] break-words">
                            {traceResult.primary.blockIds
                              .map((id) => blockMap.get(id)?.title || id)
                              .join(' → ')}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[var(--pr-warning)]">{traceResult.reason || 'Unreachable'}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Bottom-left Compact Legend & Status */}
              {!hideChrome && (graphSettings.sizeLegendVisible || layoutNotice || isSoftwareGl || edgeBundleInfo) && (
                <div className="pointer-events-none absolute left-3 bottom-3 max-w-xs rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] px-3 py-2 text-[11px] text-[var(--pr-text-secondary)] space-y-1">
                  {graphSettings.sizeLegendVisible && (
                    <>
                      <div className="font-semibold text-[var(--pr-heading)] flex items-center gap-1.5">
                        <Sparkles className="w-3 h-3 text-[var(--pr-accent)]" />
                        {SIZE_MODE_LABELS[sizeMode].label} ({graphSettings.nodeScaleFactor3D.toFixed(2)}× matte)
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-[var(--pr-text-muted)]">
                        <span>{doc.blocks.length} dots</span>
                        <span>·</span>
                        <span>{visibleEdges.length} arrows</span>
                        <span>·</span>
                        <span>neighbors {neighborSummary.minN}–{neighborSummary.maxN}</span>
                      </div>
                      {graphSettings.colorScheme3D !== 'block' && colorAssignment.legend.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-1 border-t border-[var(--pr-border)] text-[10px]">
                          {colorAssignment.legend.map((item) => (
                            <span key={item.label} className="inline-flex items-center gap-1">
                              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                              <span>{item.label}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  {edgeBundleInfo && (
                    <div className="text-[10px] text-[var(--pr-text-muted)]">
                      Bundled view: {edgeBundleInfo.bundles.filter((b) => b.count > 1).length} multi-edge pairs
                    </div>
                  )}
                  {layoutNotice && (
                    <div className="text-[10px] text-[var(--pr-accent)]">{layoutNotice}</div>
                  )}
                  {isSoftwareGl && (
                    <div className="text-[10px] text-[var(--pr-warning)]">
                      Software WebGL detected — Low Detail pacing enabled
                    </div>
                  )}
                </div>
              )}

              {/* Presentation HUD in 3D */}
              {presentationMode && activePresentationPlan && (
                <BlocPresentationHUD
                  plan={activePresentationPlan}
                  currentStepIdx={presStepIdx}
                  inOverview={presInOverview}
                  steps={presentationSteps}
                  visitedIds={presVisited}
                  canReturnFromJump={Boolean(presJumpReturn || presTempFocusId)}
                  autoplayActive={presAutoplay}
                  laserActive={false}
                  handToolActive={false}
                  fullscreen={fullscreen}
                  notesDrawerOpen={presNotesOpen}
                  overviewStripOpen={presStripOpen}
                  importanceFilter={presFilter}
                  blockMap={blockMap}
                  edgeMap={edgeMap}
                  outgoingBranches={outgoingBranches}
                  onPrev={() => {
                    if (presStepIdx > 0) {
                      setPresInOverview(false);
                      setPresTempFocusId(null);
                      setPresStepIdx((i) => i - 1);
                    }
                  }}
                  onNext={() => {
                    setPresTempFocusId(null);
                    if (presInOverview) {
                      if (presentationSteps.length > 0) {
                        setPresInOverview(false);
                        setPresStepIdx(0);
                        setPresVisited(new Set([presentationSteps[0].targetId]));
                      }
                      return;
                    }
                    if (presStepIdx < presentationSteps.length - 1) {
                      const nextIdx = presStepIdx + 1;
                      const st = presentationSteps[nextIdx];
                      setPresStepIdx(nextIdx);
                      if (st) setPresVisited((v) => new Set(v).add(st.targetId));
                    }
                  }}
                  onJumpToStep={(idx) => {
                    setPresInOverview(false);
                    setPresTempFocusId(null);
                    setPresStepIdx(idx);
                    const st = presentationSteps[idx];
                    if (st) setPresVisited((v) => new Set(v).add(st.targetId));
                  }}
                  onOpenOverview={() => {
                    setPresJumpReturn({ stepIdx: presStepIdx, inOverview: presInOverview });
                    setPresInOverview(true);
                    setPresAutoplay(false);
                    handleFitAll();
                  }}
                  onResumeFromOverview={() => {
                    if (presentationSteps.length === 0) return;
                    setPresInOverview(false);
                    setPresTempFocusId(null);
                    const idx = presJumpReturn?.stepIdx ?? presStepIdx;
                    setPresStepIdx(Math.max(0, Math.min(presentationSteps.length - 1, idx)));
                    setPresJumpReturn(null);
                  }}
                  onReturnFromJump={() => {
                    if (presJumpReturn) {
                      setPresInOverview(presJumpReturn.inOverview);
                      setPresStepIdx(presJumpReturn.stepIdx);
                      setPresJumpReturn(null);
                    }
                    setPresTempFocusId(null);
                  }}
                  onChooseBranch={(targetBlockId) => {
                    const idx = presentationSteps.findIndex((s) => s.kind === 'block' && s.targetId === targetBlockId);
                    if (idx >= 0) {
                      setPresInOverview(false);
                      setPresTempFocusId(null);
                      setPresStepIdx(idx);
                      setPresVisited((v) => new Set(v).add(targetBlockId));
                    } else {
                      setPresJumpReturn({ stepIdx: presStepIdx, inOverview: presInOverview });
                      setPresTempFocusId(targetBlockId);
                      handleFocusBlock(targetBlockId);
                    }
                  }}
                  onToggleAutoplay={() => setPresAutoplay((v) => !v)}
                  onToggleLaser={() => undefined}
                  onToggleHand={() => undefined}
                  onResetFocus={() => {
                    if (presInOverview) handleFitAll();
                    else if (currentPresStep?.kind === 'block') handleFocusBlock(currentPresStep.targetId);
                  }}
                  onToggleFullscreen={toggleFullscreen}
                  onToggleNotesDrawer={() => setPresNotesOpen((v) => !v)}
                  onToggleOverviewStrip={() => setPresStripOpen((v) => !v)}
                  onChangeMode={(mode: BlocPresentationMode) => {
                    const updated = { ...activePresentationPlan, mode };
                    onChangePresentationPlan?.(updated);
                  }}
                  onChangeFilter={(f) => setPresFilter(f)}
                  onExit={() => {
                    setPresAutoplay(false);
                    setPresTempFocusId(null);
                    onChangePresentationPlan?.(null);
                  }}
                />
              )}
            </>
          )}
        </div>

        {/* Right Contextual 3D Inspector (hidden during Presentation, Full Screen Readable, or Theater Mode) */}
        {!hideChrome && (
          <aside className="w-72 shrink-0 border-l border-[var(--pr-border)] bg-[var(--pr-panel-bg)] overflow-y-auto p-3 flex flex-col gap-4">
            {/* Multi/Single Arrow Inspector when edge(s) selected */}
            {selectedEdgesList.length > 0 && !readableMode && (
              <section className="space-y-2 border-b border-[var(--pr-border)] pb-3">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--pr-heading)]">
                  <span>Arrow Inspector</span>
                  <button
                    type="button"
                    onClick={() => selectEdgeList([])}
                    className="text-[10px] text-[var(--pr-text-muted)] hover:text-[var(--pr-text-primary)] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <BlocEdgeInspector
                  selectedEdges={selectedEdgesList}
                  blockMap={blockMap}
                  connectionWidthMultiplier={graphSettings.connectionWidthMultiplier}
                  copiedEdgeStyle={copiedEdgeStyle}
                  onUpdateEdges={handleUpdateEdges}
                  onResetEdgeStyles={(ids) => {
                    const s = new Set(ids);
                    const nextEdges = doc.edges.map((e) =>
                      s.has(e.id)
                        ? {
                            ...e,
                            importance: 2 as BlocEdgeImportance,
                            width: BLOC_IMPORTANCE_META[2].defaultWidth,
                            legacyStrokeWidth: undefined,
                            line: 'solid' as const,
                            dashPatternPreset: undefined,
                            dotSize: undefined,
                            dashLength: undefined,
                            gapLength: undefined,
                            color: undefined,
                            direction: 'forward' as const,
                            arrowhead: 'arrow' as const,
                          }
                        : e
                    );
                    onChangeDocument({ ...doc, edges: nextEdges }, { recordUndo: true });
                  }}
                  onReverseEdge={(id) => {
                    const nextEdges = doc.edges.map((e) =>
                      e.id === id
                        ? { ...e, source: e.target, target: e.source, sourcePort: e.targetPort, targetPort: e.sourcePort }
                        : e
                    );
                    onChangeDocument({ ...doc, edges: nextEdges }, { recordUndo: true });
                  }}
                  onDuplicateEdge={(id) => {
                    const orig = edgeMap.get(id);
                    if (!orig) return;
                    const dup: BlocEdge = {
                      ...orig,
                      id: `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                      label: orig.label ? `${orig.label} (copy)` : '',
                    };
                    onChangeDocument({ ...doc, edges: [...doc.edges, dup] }, { recordUndo: true });
                    selectEdgeList([dup.id]);
                  }}
                  onCopyStyle={(edge) => {
                    setCopiedEdgeStyle({
                      color: edge.color,
                      importance: edge.importance,
                      width: edge.width,
                      legacyStrokeWidth: undefined,
                      line: edge.line,
                      dashPatternPreset: edge.dashPatternPreset,
                      dotSize: edge.dotSize,
                      dashLength: edge.dashLength,
                      gapLength: edge.gapLength,
                      arrowhead: edge.arrowhead,
                      direction: edge.direction,
                      relationship: edge.relationship,
                    });
                    onToast('Copied arrow style.', 'info');
                  }}
                  onDeleteEdges={(ids) => {
                    const del = new Set(ids);
                    onChangeDocument({ ...doc, edges: doc.edges.filter((e) => !del.has(e.id)) }, { recordUndo: true });
                    selectEdgeList([]);
                  }}
                />
              </section>
            )}

            {/* Neighborhood Filter */}
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pr-heading)]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
                Neighborhood Focus
              </div>
              <div className="grid grid-cols-3 gap-1">
                {([1, 2, 3] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHops(h)}
                    className={`px-2 py-1 rounded text-xs font-medium border cursor-pointer ${
                      hops === h
                        ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                        : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                    }`}
                  >
                    {h} {h === 1 ? 'Hop' : 'Hops'}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(['both', 'upstream', 'downstream'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDirectionFilter(dir)}
                    className={`px-2 py-1 rounded text-[11px] font-medium border capitalize cursor-pointer ${
                      directionFilter === dir
                        ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                        : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
              {primarySelectedId && (
                <button
                  type="button"
                  onClick={() => onSelectBlocks([])}
                  className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] text-[var(--pr-text-secondary)] cursor-pointer"
                >
                  Clear Focus Highlight
                </button>
              )}
            </section>

            {/* Selected / Hovered Node Inspector */}
            <section className="space-y-2 border-t border-[var(--pr-border)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--pr-heading)]">
                  {primarySelectedId ? 'Selected Node' : hoveredBlockId ? 'Hovered Node' : 'Node Inspector'}
                </div>
                {selectionHistory.length > 1 && (
                  <div className="inline-flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={selectionHistIdx <= 0}
                      onClick={() => {
                        const prevIdx = Math.max(0, selectionHistIdx - 1);
                        const id = selectionHistory[prevIdx];
                        if (id) {
                          setSelectionHistIdx(prevIdx);
                          onSelectBlocks([id]);
                          handleFocusBlock(id);
                        }
                      }}
                      className="p-1 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-30 cursor-pointer"
                      title="Previous visited node"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={selectionHistIdx >= selectionHistory.length - 1}
                      onClick={() => {
                        const nextIdx = Math.min(selectionHistory.length - 1, selectionHistIdx + 1);
                        const id = selectionHistory[nextIdx];
                        if (id) {
                          setSelectionHistIdx(nextIdx);
                          onSelectBlocks([id]);
                          handleFocusBlock(id);
                        }
                      }}
                      className="p-1 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-30 cursor-pointer"
                      title="Next visited node"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              {inspectedBlock && inspectedMetrics && inspectedPos ? (
                <div className="space-y-2.5 text-xs">
                  <div className="p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]">
                    <div className="font-semibold text-[var(--pr-heading)] break-words">
                      {inspectedBlock.title || 'Untitled Block'}
                    </div>
                    {inspectedBlock.description && (
                      <p className="text-[11px] text-[var(--pr-text-secondary)] mt-1 line-clamp-3">
                        {inspectedBlock.description}
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-1.5 mt-2 pt-2 border-t border-[var(--pr-border)] text-[11px]">
                      <div>
                        <span className="text-[var(--pr-text-muted)]">Unique neighbors:</span>{' '}
                        <strong className="text-[var(--pr-text-primary)]">{inspectedMetrics.uniqueNeighborCount}</strong>
                      </div>
                      <div>
                        <span className="text-[var(--pr-text-muted)]">Radius:</span>{' '}
                        <strong className="text-[var(--pr-text-primary)]">{inspectedMetrics.radius.toFixed(1)}</strong>
                      </div>
                      <div>
                        <span className="text-[var(--pr-text-muted)]">Incoming:</span>{' '}
                        <strong className="text-[var(--pr-text-primary)]">{inspectedMetrics.incomingCount}</strong>
                      </div>
                      <div>
                        <span className="text-[var(--pr-text-muted)]">Outgoing:</span>{' '}
                        <strong className="text-[var(--pr-text-primary)]">{inspectedMetrics.outgoingCount}</strong>
                      </div>
                    </div>
                  </div>

                  {primarySelectedId === inspectedBlock.id && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="bloc-3d-depth" className="text-[11px] text-[var(--pr-text-secondary)]">
                          Depth (Z): {inspectedPos.z.toFixed(0)}
                        </label>
                        <button
                          type="button"
                          disabled={readableMode}
                          onClick={() =>
                            commitBlockPosition3D(
                              inspectedBlock.id,
                              { ...inspectedPos, pinned: !inspectedPos.pinned },
                              true
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] disabled:opacity-40 cursor-pointer ${
                            inspectedPos.pinned
                              ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                              : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-secondary)]'
                          }`}
                        >
                          {inspectedPos.pinned ? (
                            <>
                              <Pin className="w-3 h-3" /> Pinned
                            </>
                          ) : (
                            <>
                              <PinOff className="w-3 h-3" /> Pin 3D
                            </>
                          )}
                        </button>
                      </div>
                      <input
                        id="bloc-3d-depth"
                        type="range"
                        min={-240}
                        max={240}
                        step={2}
                        value={Math.round(inspectedPos.z)}
                        disabled={readableMode || Boolean(inspectedPos.pinned) || graphSettings.flatNetwork}
                        onChange={(e) => {
                          if (readableMode) return;
                          const nextZ = Number(e.target.value);
                          const vec = posMapRef.current.get(inspectedBlock.id);
                          const mesh = sphereMapRef.current.get(inspectedBlock.id);
                          const hitMesh = hitSphereMapRef.current.get(inspectedBlock.id);
                          if (vec && mesh) {
                            vec.z = nextZ;
                            mesh.position.z = nextZ;
                            if (hitMesh) hitMesh.position.z = nextZ;
                            refreshEdgesForBlocks(new Set([inspectedBlock.id]));
                            requestRender();
                          }
                          commitBlockPosition3D(
                            inspectedBlock.id,
                            { x: inspectedPos.x, y: inspectedPos.y, z: nextZ, pinned: Boolean(inspectedPos.pinned) },
                            false
                          );
                        }}
                        className="w-full accent-[var(--pr-accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (onRequestSwitchView) {
                            onRequestSwitchView('2d', { readable: readableMode, fullscreen });
                          } else {
                            onBackTo2D();
                          }
                        }}
                        className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] text-[var(--pr-text-primary)] cursor-pointer"
                      >
                        <ArrowLeft className="w-3 h-3" /> Open in 2D
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--pr-text-muted)]">
                  Click any sphere to inspect neighbor metrics, or click an arrow shaft in 3D to edit its style &amp;
                  importance level.
                </p>
              )}
            </section>

            {/* Quick Sphere Jump List */}
            <section className="space-y-1.5 border-t border-[var(--pr-border)] pt-3">
              <div className="text-xs font-semibold text-[var(--pr-heading)]">Spheres ({doc.blocks.length})</div>
              <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                {doc.blocks.map((b) => {
                  const m = metrics.get(b.id);
                  const selected = b.id === primarySelectedId;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => {
                        onSelectBlocks([b.id]);
                        selectEdgeList([]);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left text-xs cursor-pointer ${
                        selected
                          ? 'bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] border border-[var(--pr-accent-border)]'
                          : 'hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-primary)] border border-transparent'
                      }`}
                    >
                      <span className="truncate">{b.title || 'Untitled Block'}</span>
                      <span className="shrink-0 text-[10px] text-[var(--pr-text-muted)] font-mono">
                        {m?.uniqueNeighborCount ?? 0}n
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </aside>
        )}
      </div>

      {/* Presentation Builder Modal */}
      <BlocPresentationModal
        open={presentationModalOpen}
        onClose={() => setPresentationModalOpen(false)}
        document={doc}
        onSavePlans={(plans, activePlanId) => {
          onChangeDocument(
            { ...doc, presentationPlans: plans, activePresentationPlanId: activePlanId },
            { recordUndo: true }
          );
        }}
        onStartPresentation={(plan) => {
          setPresentationModalOpen(false);
          setPresFilter(plan.connectionFilter || 'all');
          setPresInOverview(plan.mode === 'overview' || plan.mode === 'compare');
          setPresStepIdx(0);
          setPresVisited(new Set(plan.steps[0]?.targetId ? [plan.steps[0].targetId] : []));
          setPresJumpReturn(null);
          setPresTempFocusId(null);
          setPresAutoplay(false);
          onChangePresentationPlan?.(plan);
        }}
      />
    </div>
  );
};

export default BlocSpace3D;
