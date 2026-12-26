import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { computeWheelScaleFactor } from '../../../shared/zoomEngine';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  Box,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Diamond,
  Download,
  Eye,
  EyeOff,
  Filter,
  GitBranch,
  GitFork,
  Grid,
  Hand,
  History,
  Image as ImageIcon,
  Layers,
  ListTree,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  MousePointer2,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Sigma,
  Sliders,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  assignEdgeGeometrySlots,
  buildGuidedPresentationSequence,
  computeAutoLayout,
  computeBlockMetrics,
  computeDocumentBounds,
  computeEdgeGeometry,
  filterEdgesByImportance,
  findFeedbackLoops,
  findIsolatedBlocks,
  findShortestDirectedPath,
  resolveEdgeStrokeStyle,
} from '../../../shared/blocGraph';
import {
  BLOC_IMPORTANCE_META,
  createDefaultBlocGraphSettings,
  DEFAULT_BLOC_HEIGHT,
  DEFAULT_BLOC_WIDTH,
  normalizeBlocGraphSettings,
  type BlocBlock,
  type BlocCamera2D,
  type BlocChartRecord,
  type BlocChartSummary,
  type BlocDocument,
  type BlocEdge,
  type BlocEdgeImportance,
  type BlocGraphSettings,
  type BlocImportanceFilter,
  type BlocPresentationMode,
  type BlocPresentationPlan,
  type BlocPresentationStep,
  type BlocShape,
  type BlocSnapshotRecord,
  type BlocViewSettings,
} from '../../../shared/blocTypes';
import { api } from '../../api';
import { EntityLinksBar } from '../EntityLinksBar';
import { BlocEdgeInspector } from './BlocEdgeInspector';
import { BlocFullscreenStrip } from './BlocFullscreenStrip';
import { BlocGraphSettingsPanel } from './BlocGraphSettingsPanel';
import { BlocPresentationHUD } from './BlocPresentationHUD';
import { BlocPresentationModal } from './BlocPresentationModal';
import { useBlocFullscreen, type UseBlocFullscreenResult } from './useBlocFullscreen';

type PrimaryTool = 'select' | 'hand' | 'connect';
type ConnectSubmode =
  | 'single'
  | 'parallel'
  | 'reverse'
  | 'bidirectional'
  | 'chain'
  | 'branch'
  | 'merge'
  | 'feedback'
  | 'self-loop';

const CONNECT_MODE_OPTIONS: Array<{ id: ConnectSubmode; label: string; hint: string }> = [
  { id: 'single', label: 'Single (A → B)', hint: 'Click origin, then destination' },
  { id: 'parallel', label: 'Parallel (Extra A → B)', hint: 'Add another arrow between same blocks' },
  { id: 'reverse', label: 'Reverse (B → A)', hint: 'Click A then B to create B → A' },
  { id: 'bidirectional', label: 'Bidirectional (A ↔ B)', hint: 'Single arrow with heads at both ends' },
  { id: 'chain', label: 'Chain (A → B → C)', hint: 'Keep clicking blocks in sequence' },
  { id: 'branch', label: 'Branch (A → B, C, D)', hint: 'Keep origin locked for multiple targets' },
  { id: 'merge', label: 'Merge (A, B → D)', hint: 'Click sources, then click Merge & Pick Target' },
  { id: 'feedback', label: 'Feedback Loop', hint: 'Dashed return path avoiding forward arc' },
  { id: 'self-loop', label: 'Self-Loop (A ↺ A)', hint: 'Click any block to add a self-loop' },
];

interface BlocEditor2DProps {
  chart: BlocChartRecord;
  allCharts: BlocChartSummary[];
  breadcrumbs: Array<{ id: string; title: string }>;
  saveState: 'saved' | 'saving' | 'error' | 'conflict';
  saveError?: string | null;
  selectedBlockIds: string[];
  selectedEdgeIds?: string[];
  selectedEdgeId: string | null;
  focusBlockId?: string | null;
  globalGraphSettings?: BlocGraphSettings;
  activePresentationPlan?: BlocPresentationPlan | null;
  onSelectBlocks: (ids: string[]) => void;
  onSelectEdges?: (ids: string[]) => void;
  onSelectEdge: (id: string | null) => void;
  onChangeDocument: (nextDoc: BlocDocument, opts?: { recordUndo?: boolean }) => void;
  onPersistViewport?: (patch: {
    camera2D?: BlocCamera2D;
    graphSettings?: BlocGraphSettings;
    viewSettings?: BlocViewSettings;
  }) => void;
  onSaveGlobalGraphSettings?: (next: BlocGraphSettings) => void;
  onChangeMeta: (patch: { title?: string; description?: string; tags?: string[] }) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onRetrySave: () => void;
  onReloadConflict: () => void;
  onBackToLibrary: () => void;
  onOpenSubchart: (subchartId: string) => void;
  onNavigateBreadcrumb: (chartId: string) => void;
  onSwitchTo3D: () => void;
  onStartPresentationPlan?: (plan: BlocPresentationPlan) => void;
  onExitPresentation?: () => void;
  onOpenExport: () => void;
  onOpenAiPrompt: () => void;
  onStartActivityTimer: () => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
  initialReadableMode?: boolean;
  fullscreenController?: UseBlocFullscreenResult;
  onRequestSwitchView?: (nextView: '2d' | '3d', opts?: { readable?: boolean; fullscreen?: boolean }) => void;
}

const SHAPE_PALETTE: Array<{
  shape: BlocShape;
  label: string;
  defaultW: number;
  defaultH: number;
  icon: React.FC<{ className?: string }>;
}> = [
  { shape: 'rounded', label: 'Block', defaultW: DEFAULT_BLOC_WIDTH, defaultH: DEFAULT_BLOC_HEIGHT, icon: Square },
  { shape: 'rectangle', label: 'Rectangle', defaultW: DEFAULT_BLOC_WIDTH, defaultH: DEFAULT_BLOC_HEIGHT, icon: Square },
  { shape: 'circle', label: 'Circle / Node', defaultW: 100, defaultH: 100, icon: Circle },
  { shape: 'decision', label: 'Decision', defaultW: 150, defaultH: 94, icon: Diamond },
  { shape: 'sum', label: 'Summing (Σ)', defaultW: 60, defaultH: 60, icon: Plus },
  { shape: 'branch', label: 'Branch Point', defaultW: 28, defaultH: 28, icon: GitBranch },
  { shape: 'equation', label: 'Equation', defaultW: 190, defaultH: 84, icon: Sigma },
  { shape: 'text', label: 'Text Note', defaultW: 180, defaultH: 64, icon: Type },
  { shape: 'image', label: 'Image Block', defaultW: 190, defaultH: 128, icon: ImageIcon },
];

const BLOCK_COLOR_PRESETS = ['#2563EB', '#0D9488', '#7C3AED', '#EA580C', '#DC2626', '#16A34A', '#475569'];

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function snapValue(v: number, enabled: boolean, gridSize: number): number {
  if (!enabled) return Math.round(v);
  return Math.round(v / gridSize) * gridSize;
}

export const BlocEditor2D: React.FC<BlocEditor2DProps> = ({
  chart,
  allCharts,
  breadcrumbs,
  saveState,
  saveError,
  selectedBlockIds,
  selectedEdgeIds: selectedEdgeIdsProp,
  selectedEdgeId,
  focusBlockId,
  globalGraphSettings,
  activePresentationPlan,
  onSelectBlocks,
  onSelectEdges: onSelectEdgesProp,
  onSelectEdge,
  onChangeDocument,
  onPersistViewport,
  onSaveGlobalGraphSettings,
  onChangeMeta,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onRetrySave,
  onReloadConflict,
  onBackToLibrary,
  onOpenSubchart,
  onNavigateBreadcrumb,
  onSwitchTo3D,
  onStartPresentationPlan,
  onExitPresentation,
  onOpenExport,
  onOpenAiPrompt,
  onStartActivityTimer,
  onToast,
  initialReadableMode = false,
  fullscreenController,
  onRequestSwitchView,
}) => {
  const rootWrapRef = useRef<HTMLDivElement | null>(null);
  const doc = chart.document;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const clipboardRef = useRef<{ blocks: BlocBlock[]; edges: BlocEdge[] } | null>(null);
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

  // Graph settings resolved cleanly against defaults
  const graphSettings = useMemo(
    () => normalizeBlocGraphSettings(doc.graphSettings || globalGraphSettings || createDefaultBlocGraphSettings()),
    [doc.graphSettings, globalGraphSettings]
  );

  // Camera 2D (local for 60fps pan/zoom, persisted via lightweight viewport PATCH on settle)
  const [camera, setCamera] = useState(doc.camera2D || { x: 0, y: 0, zoom: 1 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  useEffect(() => {
    setCamera(doc.camera2D || { x: 0, y: 0, zoom: 1 });
  }, [chart.id]);

  // Primary Tool & 9-mode Arrow Connection state
  const [activeTool, setActiveTool] = useState<PrimaryTool>('select');
  const [connectSubmode, setConnectSubmode] = useState<ConnectSubmode>('single');
  const [connectMenuOpen, setConnectMenuOpen] = useState(false);
  const [mergeSourceIds, setMergeSourceIds] = useState<string[]>([]);
  const [mergeTargetReady, setMergeTargetReady] = useState(false);
  const [spacePanHeld, setSpacePanHeld] = useState(false);
  const [isPanningVisual, setIsPanningVisual] = useState(false);
  const [connectOriginId, setConnectOriginId] = useState<string | null>(null);
  const [pointerWorld, setPointerWorld] = useState<{ x: number; y: number } | null>(null);
  const [marqueePromptIds, setMarqueePromptIds] = useState<[string, string] | null>(null);
  const [duplicateArrowPrompt, setDuplicateArrowPrompt] = useState<{
    sourceId: string;
    targetId: string;
    existingEdgeId: string;
  } | null>(null);

  // Importance Filter, Legend, Edge Style Clipboard, & Hover
  const [importanceFilter, setImportanceFilter] = useState<BlocImportanceFilter>('all');
  const [legendOpen, setLegendOpen] = useState(false);
  const [graphSettingsOpen, setGraphSettingsOpen] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [copiedEdgeStyle, setCopiedEdgeStyle] = useState<Partial<BlocEdge> | null>(null);

  // Panels & UI modes
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineSearch, setOutlineSearch] = useState('');
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<BlocSnapshotRecord[]>([]);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [readableMode, setReadableMode] = useState(Boolean(initialReadableMode));
  const localFs = useBlocFullscreen({
    targetRef: rootWrapRef,
    active: !fullscreenController,
  });
  const fs = fullscreenController || localFs;
  const fullscreen = fs.isFullscreen;

  // Advanced Presentation Mode state
  const [presentationModalOpen, setPresentationModalOpen] = useState(false);
  const [localPresentationPlan, setLocalPresentationPlan] = useState<BlocPresentationPlan | null>(null);
  const activePlan = activePresentationPlan || localPresentationPlan;
  const presentationMode = Boolean(activePlan);
  const [presentationStep, setPresentationStep] = useState(0);
  const [presentationInOverview, setPresentationInOverview] = useState(true);
  const [presentationVisited, setPresentationVisited] = useState<Set<string>>(new Set());
  const [presentationJumpReturn, setPresentationJumpReturn] = useState<{
    stepIdx: number;
    inOverview: boolean;
  } | null>(null);
  const [presentationTempFocusId, setPresentationTempFocusId] = useState<string | null>(null);
  const [presentationAutoplay, setPresentationAutoplay] = useState(false);
  const [presentationLaser, setPresentationLaser] = useState(false);
  const [laserWorld, setLaserWorld] = useState<{ x: number; y: number } | null>(null);
  const [presentationHandTool, setPresentationHandTool] = useState(false);
  const [presentationNotesOpen, setPresentationNotesOpen] = useState(true);
  const [presentationStripOpen, setPresentationStripOpen] = useState(false);
  const [presentationFilter, setPresentationFilter] = useState<BlocImportanceFilter>('all');
  const prePresentationSnapshotRef = useRef<{
    tool: PrimaryTool;
    selectedBlocks: string[];
    selectedEdges: string[];
    camera: BlocCamera2D;
    fullscreen: boolean;
  } | null>(null);

  const [recallMode, setRecallMode] = useState(false);
  const [revealedBlockIds, setRevealedBlockIds] = useState<Set<string>>(new Set());
  const [layoutPreview, setLayoutPreview] = useState<{
    kind: 'horizontal' | 'vertical' | 'radial';
    positions: Map<string, { x: number; y: number }>;
  } | null>(null);
  const [inlineEditingBlockId, setInlineEditingBlockId] = useState<string | null>(null);
  const [inlineEditTitle, setInlineEditTitle] = useState('');

  // Pointer & Multi-Touch Refs
  const panRef = useRef<{ startX: number; startY: number; camX: number; camY: number } | null>(null);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number; midX: number; midY: number } | null>(null);
  const dragBlocksRef = useRef<{
    pointerStart: { x: number; y: number };
    initialPositions: Map<string, { x: number; y: number }>;
    moved: boolean;
  } | null>(null);
  const resizeRef = useRef<{
    blockId: string;
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number }>({});

  const gridSnap = doc.viewSettings.gridSnap;
  const gridSize = doc.viewSettings.gridSize || 20;
  const showMinimap = doc.viewSettings.showMinimap;

  const effectiveImportanceFilter = presentationMode ? presentationFilter : importanceFilter;
  const { visibleEdges, hiddenCount: hiddenEdgesCount } = useMemo(
    () => filterEdgesByImportance(doc.edges, effectiveImportanceFilter),
    [doc.edges, effectiveImportanceFilter]
  );

  const blockMap = useMemo(() => new Map(doc.blocks.map((b) => [b.id, b])), [doc.blocks]);
  const edgeMap = useMemo(() => new Map(doc.edges.map((e) => [e.id, e])), [doc.edges]);
  const metrics = useMemo(
    () =>
      computeBlockMetrics(
        doc.blocks,
        graphSettings.recalculateFilteredMetrics ? visibleEdges : doc.edges,
        doc.viewSettings.sizeMode3D
      ),
    [doc.blocks, doc.edges, doc.viewSettings.sizeMode3D, graphSettings.recalculateFilteredMetrics, visibleEdges]
  );
  const feedbackLoops = useMemo(() => findFeedbackLoops(doc.blocks, doc.edges), [doc.blocks, doc.edges]);
  const isolatedBlocks = useMemo(() => findIsolatedBlocks(doc.blocks, doc.edges), [doc.blocks, doc.edges]);

  // Shortest directed path highlight when exactly 2 blocks are selected
  const shortestPath = useMemo(() => {
    if (selectedBlockIds.length !== 2) return null;
    return findShortestDirectedPath(doc.blocks, visibleEdges, selectedBlockIds[0], selectedBlockIds[1]);
  }, [doc.blocks, visibleEdges, selectedBlockIds]);

  const effectiveHandActive =
    (presentationMode && presentationHandTool) || activeTool === 'hand' || spacePanHeld;

  // Convert client pointer coords to canvas world coords
  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const el = svgRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      return {
        x: (clientX - rect.left - camera.x) / camera.zoom,
        y: (clientY - rect.top - camera.y) / camera.zoom,
      };
    },
    [camera]
  );

  // Center canvas on focusBlockId when opened via deep link
  useEffect(() => {
    if (!focusBlockId) return;
    const blk = blockMap.get(focusBlockId);
    const el = svgRef.current;
    if (!blk || !el) return;
    const rect = el.getBoundingClientRect();
    const zoom = Math.max(0.85, Math.min(1.4, camera.zoom));
    setCamera({
      x: rect.width / 2 - (blk.x + blk.width / 2) * zoom,
      y: rect.height / 2 - (blk.y + blk.height / 2) * zoom,
      zoom,
    });
  }, [focusBlockId]);

  const handleFitView = useCallback(() => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (doc.blocks.length === 0) {
      setCamera({ x: rect.width / 2 - 200, y: rect.height / 2 - 120, zoom: 1 });
      return;
    }
    const bounds = computeDocumentBounds(doc, undefined, 64);
    const scaleX = rect.width / Math.max(200, bounds.width);
    const scaleY = rect.height / Math.max(160, bounds.height);
    const zoom = Math.max(0.15, Math.min(1.6, Math.min(scaleX, scaleY)));
    const nextCam = {
      x: rect.width / 2 - (bounds.minX + bounds.width / 2) * zoom,
      y: rect.height / 2 - (bounds.minY + bounds.height / 2) * zoom,
      zoom,
    };
    setCamera(nextCam);
    onPersistViewport?.({ camera2D: nextCam });
  }, [doc, onPersistViewport]);

  // Add a new block at world coords
  const addBlock = useCallback(
    (shape: BlocShape, worldPos?: { x: number; y: number }) => {
      if (readableMode) return;
      const spec = SHAPE_PALETTE.find((s) => s.shape === shape) || SHAPE_PALETTE[0];
      const el = svgRef.current;
      const rect = el?.getBoundingClientRect();
      const cx = worldPos
        ? worldPos.x
        : rect
        ? (rect.width / 2 - camera.x) / camera.zoom
        : 240;
      const cy = worldPos
        ? worldPos.y
        : rect
        ? (rect.height / 2 - camera.y) / camera.zoom
        : 180;

      const offset = (doc.blocks.length % 5) * 14;
      const x = snapValue(cx - spec.defaultW / 2 + (worldPos ? 0 : offset), gridSnap, gridSize);
      const y = snapValue(cy - spec.defaultH / 2 + (worldPos ? 0 : offset), gridSnap, gridSize);

      const newBlock: BlocBlock = {
        id: makeLocalId('blk'),
        title:
          shape === 'sum'
            ? 'Σ'
            : shape === 'branch'
            ? ''
            : shape === 'equation'
            ? 'Equation'
            : `${spec.label} ${doc.blocks.length + 1}`,
        shape,
        x,
        y,
        width: spec.defaultW,
        height: spec.defaultH,
        color: '#2563EB',
        latex: shape === 'equation' ? 'G(s) = \\frac{K}{\\tau s + 1}' : undefined,
        sumSigns: shape === 'sum' ? { left: '+', bottom: '-' } : undefined,
      };
      const nextDoc: BlocDocument = {
        ...doc,
        blocks: [...doc.blocks, newBlock],
      };
      onChangeDocument(nextDoc, { recordUndo: true });
      onSelectBlocks([newBlock.id]);
      onSelectEdge(null);
      return newBlock;
    },
    [camera, doc, gridSize, gridSnap, onChangeDocument, onSelectBlocks, onSelectEdge]
  );

  // Authoritative directed / bidirectional / styled arrow creation
  const createDirectedArrow = useCallback(
    (
      sourceId: string,
      targetId: string,
      opts?: {
        allowParallel?: boolean;
        label?: string;
        patch?: Partial<BlocEdge>;
      }
    ) => {
      if (!blockMap.has(sourceId) || !blockMap.has(targetId)) return null;
      const existingSameDir = doc.edges.find((e) => e.source === sourceId && e.target === targetId);
      if (existingSameDir && !opts?.allowParallel && opts?.patch?.direction !== 'bidirectional') {
        setDuplicateArrowPrompt({
          sourceId,
          targetId,
          existingEdgeId: existingSameDir.id,
        });
        selectEdgeList([existingSameDir.id]);
        return null;
      }

      const imp = opts?.patch?.importance ?? graphSettings.defaultEdgeImportance ?? 2;
      const baseWidth = BLOC_IMPORTANCE_META[imp].defaultWidth;
      const dir = opts?.patch?.direction ?? 'forward';
      const arrowhead =
        opts?.patch?.arrowhead ??
        (dir === 'bidirectional' ? 'both' : dir === 'none' ? 'none' : 'arrow');

      const newEdge: BlocEdge = {
        id: makeLocalId('edg'),
        source: sourceId,
        target: targetId,
        label: opts?.label || '',
        color: '#64748B',
        importance: imp,
        width: baseWidth,
        line: graphSettings.defaultEdgeLine || 'solid',
        dashPatternPreset: graphSettings.defaultDashPreset || 'compact',
        route: 'curved',
        direction: dir,
        arrowhead,
        sourcePort: 'auto',
        targetPort: 'auto',
        ...opts?.patch,
      };
      const nextDoc: BlocDocument = {
        ...doc,
        edges: [...doc.edges, newEdge],
      };
      onChangeDocument(nextDoc, { recordUndo: true });
      setDuplicateArrowPrompt(null);
      selectEdgeList([newEdge.id]);
      return newEdge;
    },
    [
      blockMap,
      doc,
      graphSettings.defaultDashPreset,
      graphSettings.defaultEdgeImportance,
      graphSettings.defaultEdgeLine,
      onChangeDocument,
      selectEdgeList,
    ]
  );

  // Handle ordered arrow creation across all 9 Connect modes
  const handleModeBlockClick = useCallback(
    (clickedBlockId: string) => {
      if (activeTool !== 'connect') return false;

      if (connectSubmode === 'self-loop') {
        createDirectedArrow(clickedBlockId, clickedBlockId, { allowParallel: true });
        return true;
      }

      if (connectSubmode === 'merge') {
        if (mergeTargetReady && mergeSourceIds.length > 0) {
          const createdEdges: BlocEdge[] = [];
          const targetId = clickedBlockId;
          const nextEdges = [...doc.edges];
          const imp = graphSettings.defaultEdgeImportance || 2;
          for (const srcId of mergeSourceIds) {
            if (srcId === targetId) continue;
            const e: BlocEdge = {
              id: makeLocalId('edg'),
              source: srcId,
              target: targetId,
              label: '',
              color: '#64748B',
              importance: imp,
              width: BLOC_IMPORTANCE_META[imp].defaultWidth,
              line: graphSettings.defaultEdgeLine || 'solid',
              dashPatternPreset: graphSettings.defaultDashPreset || 'compact',
              route: 'curved',
              direction: 'forward',
              arrowhead: 'arrow',
              sourcePort: 'auto',
              targetPort: 'auto',
            };
            nextEdges.push(e);
            createdEdges.push(e);
          }
          if (createdEdges.length > 0) {
            onChangeDocument({ ...doc, edges: nextEdges }, { recordUndo: true });
            selectEdgeList(createdEdges.map((e) => e.id));
            onToast(`Merged ${createdEdges.length} source(s) into target.`, 'success');
          }
          setMergeSourceIds([]);
          setMergeTargetReady(false);
          return true;
        }
        setMergeSourceIds((prev) =>
          prev.includes(clickedBlockId) ? prev.filter((id) => id !== clickedBlockId) : [...prev, clickedBlockId]
        );
        return true;
      }

      if (!connectOriginId) {
        setConnectOriginId(clickedBlockId);
        onSelectBlocks([clickedBlockId]);
        return true;
      }

      if (clickedBlockId === connectOriginId) {
        createDirectedArrow(clickedBlockId, clickedBlockId, { allowParallel: true });
        return true;
      }

      if (connectSubmode === 'parallel') {
        createDirectedArrow(connectOriginId, clickedBlockId, { allowParallel: true });
        setConnectOriginId(null);
      } else if (connectSubmode === 'reverse') {
        createDirectedArrow(clickedBlockId, connectOriginId, { allowParallel: true });
        setConnectOriginId(null);
      } else if (connectSubmode === 'bidirectional') {
        createDirectedArrow(connectOriginId, clickedBlockId, {
          allowParallel: true,
          patch: { direction: 'bidirectional', arrowhead: 'both' },
        });
        setConnectOriginId(null);
      } else if (connectSubmode === 'feedback') {
        createDirectedArrow(clickedBlockId, connectOriginId, {
          allowParallel: true,
          patch: {
            relationship: 'feedback',
            line: 'long-dashed',
            curveOffset: -46,
            importance: 2,
            width: BLOC_IMPORTANCE_META[2].defaultWidth,
          },
        });
        setConnectOriginId(null);
      } else if (connectSubmode === 'chain') {
        createDirectedArrow(connectOriginId, clickedBlockId);
        setConnectOriginId(clickedBlockId);
        onSelectBlocks([clickedBlockId]);
      } else if (connectSubmode === 'branch') {
        createDirectedArrow(connectOriginId, clickedBlockId);
        onSelectBlocks([connectOriginId]);
      } else {
        // single
        createDirectedArrow(connectOriginId, clickedBlockId);
        setConnectOriginId(null);
        setActiveTool('select');
      }
      return true;
    },
    [
      activeTool,
      connectOriginId,
      connectSubmode,
      createDirectedArrow,
      doc,
      graphSettings.defaultDashPreset,
      graphSettings.defaultEdgeImportance,
      graphSettings.defaultEdgeLine,
      mergeSourceIds,
      mergeTargetReady,
      onChangeDocument,
      onSelectBlocks,
      onToast,
      selectEdgeList,
    ]
  );

  // Delete selected edges or blocks
  const deleteSelection = useCallback(() => {
    if (selectedEdgeIds.length > 0) {
      const delSet = new Set(selectedEdgeIds);
      const nextDoc: BlocDocument = {
        ...doc,
        edges: doc.edges.filter((e) => !delSet.has(e.id)),
      };
      onChangeDocument(nextDoc, { recordUndo: true });
      selectEdgeList([]);
      return;
    }
    if (selectedBlockIds.length === 0) return;
    const lockedCount = selectedBlockIds.filter((id) => blockMap.get(id)?.locked).length;
    const removable = new Set(selectedBlockIds.filter((id) => !blockMap.get(id)?.locked));
    if (removable.size === 0) {
      onToast('Selected blocks are locked. Unlock them before deleting.', 'warning');
      return;
    }
    const nextDoc: BlocDocument = {
      ...doc,
      blocks: doc.blocks.filter((b) => !removable.has(b.id)),
      edges: doc.edges.filter((e) => !removable.has(e.source) && !removable.has(e.target)),
      presentationOrder: doc.presentationOrder.filter((id) => !removable.has(id)),
    };
    onChangeDocument(nextDoc, { recordUndo: true });
    onSelectBlocks([]);
    setMarqueePromptIds(null);
    if (lockedCount > 0) {
      onToast(`Skipped ${lockedCount} locked block(s).`, 'info');
    }
  }, [blockMap, doc, onChangeDocument, onSelectBlocks, onToast, selectEdgeList, selectedBlockIds, selectedEdgeIds]);

  // Copy / Paste / Duplicate selection
  const copySelection = useCallback(() => {
    if (selectedBlockIds.length === 0) return;
    const selSet = new Set(selectedBlockIds);
    clipboardRef.current = {
      blocks: doc.blocks.filter((b) => selSet.has(b.id)).map((b) => ({ ...b })),
      edges: doc.edges.filter((e) => selSet.has(e.source) && selSet.has(e.target)).map((e) => ({ ...e })),
    };
    onToast(`Copied ${clipboardRef.current.blocks.length} block(s).`, 'info');
  }, [doc.blocks, doc.edges, onToast, selectedBlockIds]);

  const pasteSelection = useCallback(
    (source?: { blocks: BlocBlock[]; edges: BlocEdge[] }) => {
      const clip = source || clipboardRef.current;
      if (!clip || clip.blocks.length === 0) return;
      const idMap = new Map<string, string>();
      const newBlocks = clip.blocks.map((b) => {
        const nid = makeLocalId('blk');
        idMap.set(b.id, nid);
        return {
          ...b,
          id: nid,
          x: b.x + 36,
          y: b.y + 36,
          locked: false,
          position3D: b.position3D
            ? { ...b.position3D, x: b.position3D.x + 18, y: b.position3D.y - 12 }
            : undefined,
        };
      });
      const newEdges = clip.edges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => ({
          ...e,
          id: makeLocalId('edg'),
          source: idMap.get(e.source)!,
          target: idMap.get(e.target)!,
        }));
      onChangeDocument(
        {
          ...doc,
          blocks: [...doc.blocks, ...newBlocks],
          edges: [...doc.edges, ...newEdges],
        },
        { recordUndo: true }
      );
      onSelectBlocks(newBlocks.map((b) => b.id));
    },
    [doc, onChangeDocument, onSelectBlocks]
  );

  const duplicateSelection = useCallback(() => {
    if (selectedBlockIds.length === 0) return;
    const selSet = new Set(selectedBlockIds);
    pasteSelection({
      blocks: doc.blocks.filter((b) => selSet.has(b.id)),
      edges: doc.edges.filter((e) => selSet.has(e.source) && selSet.has(e.target)),
    });
  }, [doc.blocks, doc.edges, pasteSelection, selectedBlockIds]);

  // Alignment & Distribution helpers
  const alignSelected = useCallback(
    (op: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distH' | 'distV') => {
      const movable = selectedBlockIds
        .map((id) => blockMap.get(id))
        .filter((b): b is BlocBlock => Boolean(b && !b.locked));
      if (movable.length < 2) return;

      const updates = new Map<string, { x: number; y: number }>();
      const minX = Math.min(...movable.map((b) => b.x));
      const maxX = Math.max(...movable.map((b) => b.x + b.width));
      const midX = (minX + maxX) / 2;
      const minY = Math.min(...movable.map((b) => b.y));
      const maxY = Math.max(...movable.map((b) => b.y + b.height));
      const midY = (minY + maxY) / 2;

      if (op === 'distH' && movable.length >= 3) {
        const sorted = [...movable].sort((a, b) => a.x - b.x);
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const totalW = sorted.reduce((acc, b) => acc + b.width, 0);
        const gap = (last.x + last.width - first.x - totalW) / (sorted.length - 1);
        let cursor = first.x;
        for (const b of sorted) {
          updates.set(b.id, { x: Math.round(cursor), y: b.y });
          cursor += b.width + gap;
        }
      } else if (op === 'distV' && movable.length >= 3) {
        const sorted = [...movable].sort((a, b) => a.y - b.y);
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const totalH = sorted.reduce((acc, b) => acc + b.height, 0);
        const gap = (last.y + last.height - first.y - totalH) / (sorted.length - 1);
        let cursor = first.y;
        for (const b of sorted) {
          updates.set(b.id, { x: b.x, y: Math.round(cursor) });
          cursor += b.height + gap;
        }
      } else {
        for (const b of movable) {
          if (op === 'left') updates.set(b.id, { x: minX, y: b.y });
          else if (op === 'centerX') updates.set(b.id, { x: Math.round(midX - b.width / 2), y: b.y });
          else if (op === 'right') updates.set(b.id, { x: maxX - b.width, y: b.y });
          else if (op === 'top') updates.set(b.id, { x: b.x, y: minY });
          else if (op === 'centerY') updates.set(b.id, { x: b.x, y: Math.round(midY - b.height / 2) });
          else if (op === 'bottom') updates.set(b.id, { x: b.x, y: maxY - b.height });
        }
      }

      onChangeDocument(
        {
          ...doc,
          blocks: doc.blocks.map((b) => {
            const u = updates.get(b.id);
            return u ? { ...b, x: u.x, y: u.y } : b;
          }),
        },
        { recordUndo: true }
      );
    },
    [blockMap, doc, onChangeDocument, selectedBlockIds]
  );

  // Helper to update importance/batch edges cleanly
  const updateEdgesBatch = useCallback(
    (edgeIds: string[], patch: Partial<BlocEdge>) => {
      const targetSet = new Set(edgeIds);
      onChangeDocument(
        {
          ...doc,
          edges: doc.edges.map((e) => (targetSet.has(e.id) ? { ...e, ...patch } : e)),
        },
        { recordUndo: true }
      );
    },
    [doc, onChangeDocument]
  );

  // Switch active tool cleanly (cancels half-started connect cleanly)
  const switchTool = useCallback((nextTool: PrimaryTool, submode?: ConnectSubmode) => {
    setActiveTool(nextTool);
    if (submode) setConnectSubmode(submode);
    setConnectMenuOpen(false);
    if (nextTool !== 'connect') {
      setConnectOriginId(null);
      setMergeSourceIds([]);
      setMergeTargetReady(false);
      setPointerWorld(null);
    }
  }, []);

  // Build effective presentation steps cleanly
  const presentationSteps: BlocPresentationStep[] = useMemo(() => {
    if (!activePlan) return [];
    const existingValid = activePlan.steps.filter((s) =>
      s.kind === 'block' ? blockMap.has(s.targetId) : edgeMap.has(s.targetId)
    );
    if (existingValid.length > 0 && activePlan.mode !== 'guided') {
      return existingValid;
    }
    if (existingValid.length > 0) {
      return existingValid;
    }
    return buildGuidedPresentationSequence(doc, {
      startBlockId: activePlan.startBlockId,
      endBlockId: activePlan.endBlockId,
      branchChoices: activePlan.branchChoices,
      filter: presentationFilter,
      includeArrowSteps: activePlan.includeArrowSteps,
    }).steps;
  }, [activePlan, blockMap, doc, edgeMap, presentationFilter]);

  const beginPresentation = useCallback(
    (plan: BlocPresentationPlan) => {
      prePresentationSnapshotRef.current = {
        tool: activeTool,
        selectedBlocks: [...selectedBlockIds],
        selectedEdges: [...selectedEdgeIds],
        camera: { ...cameraRef.current },
        fullscreen,
      };
      setLocalPresentationPlan(plan);
      setPresentationFilter(plan.connectionFilter || 'all');
      setPresentationStep(0);
      setPresentationInOverview(plan.mode === 'overview');
      setPresentationVisited(new Set());
      setPresentationJumpReturn(null);
      setPresentationTempFocusId(null);
      setPresentationAutoplay(false);
      setPresentationLaser(false);
      setPresentationHandTool(false);
      setPaletteOpen(false);
      setInspectorOpen(false);
      onStartPresentationPlan?.(plan);
    },
    [activeTool, fullscreen, onStartPresentationPlan, selectedBlockIds, selectedEdgeIds]
  );

  const exitPresentation = useCallback(() => {
    const snap = prePresentationSnapshotRef.current;
    setLocalPresentationPlan(null);
    setPresentationAutoplay(false);
    setPresentationLaser(false);
    setPresentationHandTool(false);
    setPresentationTempFocusId(null);
    setPresentationJumpReturn(null);
    setPaletteOpen(true);
    setInspectorOpen(true);
    if (snap) {
      setActiveTool(snap.tool);
      onSelectBlocks(snap.selectedBlocks);
      selectEdgeList(snap.selectedEdges);
      setCamera(snap.camera);
      if (!snap.fullscreen && fs.isFullscreen) {
        void fs.exitFullscreen();
      }
      prePresentationSnapshotRef.current = null;
    }
    onExitPresentation?.();
  }, [fs, onExitPresentation, onSelectBlocks, selectEdgeList]);

  // Smooth camera focus during presentation step changes
  useEffect(() => {
    if (!presentationMode) return;
    const targetId =
      presentationTempFocusId ||
      (!presentationInOverview ? presentationSteps[presentationStep]?.targetId : null);
    if (targetId) {
      setPresentationVisited((prev) => {
        if (prev.has(targetId)) return prev;
        const n = new Set(prev);
        n.add(targetId);
        return n;
      });
    }
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (presentationInOverview || activePlan?.mode === 'overview') {
      const bounds = computeDocumentBounds(doc, undefined, 64);
      const zoom = Math.max(
        0.15,
        Math.min(1.4, Math.min(rect.width / Math.max(200, bounds.width), rect.height / Math.max(160, bounds.height)))
      );
      setCamera({
        x: rect.width / 2 - (bounds.minX + bounds.width / 2) * zoom,
        y: rect.height / 2 - (bounds.minY + bounds.height / 2) * zoom,
        zoom,
      });
      return;
    }
    const blk = targetId ? blockMap.get(targetId) : null;
    const edg = !blk && targetId ? edgeMap.get(targetId) : null;
    if (blk) {
      const targetZoom = Math.max(0.85, Math.min(1.35, rect.width / Math.max(360, blk.width * 3.2)));
      setCamera({
        x: rect.width / 2 - (blk.x + blk.width / 2) * targetZoom,
        y: rect.height / 2 - (blk.y + blk.height / 2) * targetZoom,
        zoom: targetZoom,
      });
    } else if (edg) {
      const s = blockMap.get(edg.source);
      const t = blockMap.get(edg.target);
      if (s && t) {
        const cx = (s.x + s.width / 2 + t.x + t.width / 2) / 2;
        const cy = (s.y + s.height / 2 + t.y + t.height / 2) / 2;
        setCamera({
          x: rect.width / 2 - cx * 1.0,
          y: rect.height / 2 - cy * 1.0,
          zoom: 1.0,
        });
      }
    }
  }, [
    activePlan?.mode,
    blockMap,
    doc,
    edgeMap,
    presentationInOverview,
    presentationMode,
    presentationStep,
    presentationSteps,
    presentationTempFocusId,
  ]);

  // Presentation Autoplay interval
  useEffect(() => {
    if (!presentationMode || !presentationAutoplay) return;
    const ms = Math.max(2000, (activePlan?.autoplaySeconds || 5) * 1000);
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setPresentationInOverview(false);
      setPresentationTempFocusId(null);
      setPresentationStep((prev) => {
        if (prev >= presentationSteps.length - 1) {
          setPresentationAutoplay(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(timer);
  }, [activePlan?.autoplaySeconds, presentationAutoplay, presentationMode, presentationSteps.length]);

  // Keyboard shortcuts + Space Hand Pan + Blur cleanup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (e.code === 'Space' && !inField && !presentationMode) {
        e.preventDefault();
        setSpacePanHeld(true);
        return;
      }

      if (e.key === 'Escape') {
        if (connectMenuOpen) {
          setConnectMenuOpen(false);
          return;
        }
        if (inlineEditingBlockId) {
          setInlineEditingBlockId(null);
          return;
        }
        if (layoutPreview) {
          setLayoutPreview(null);
          return;
        }
        if (panRef.current) {
          panRef.current = null;
          setIsPanningVisual(false);
          return;
        }
        if (connectOriginId || mergeSourceIds.length > 0 || activeTool === 'connect') {
          setConnectOriginId(null);
          setMergeSourceIds([]);
          setMergeTargetReady(false);
          setActiveTool('select');
          return;
        }
        if (presentationMode) {
          exitPresentation();
          return;
        }
        if (fullscreen) {
          void fs.exitFullscreen();
          return;
        }
        onSelectBlocks([]);
        selectEdgeList([]);
        setMarqueePromptIds(null);
        return;
      }

      if (inField) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      if (presentationMode) {
        if (keyLower === 'h') {
          e.preventDefault();
          setPresentationHandTool((v) => !v);
          return;
        }
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          if (presentationInOverview && presentationSteps.length > 0) {
            setPresentationInOverview(false);
            setPresentationStep(0);
          } else {
            setPresentationTempFocusId(null);
            setPresentationStep((s) => Math.min(Math.max(0, presentationSteps.length - 1), s + 1));
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setPresentationTempFocusId(null);
          setPresentationStep((s) => Math.max(0, s - 1));
        }
        return;
      }

      if (ctrl && keyLower === 'z' && !e.shiftKey) {
        e.preventDefault();
        onUndo();
        return;
      }
      if ((ctrl && keyLower === 'y') || (ctrl && e.shiftKey && keyLower === 'z')) {
        e.preventDefault();
        onRedo();
        return;
      }
      if (ctrl && keyLower === 'c') {
        e.preventDefault();
        copySelection();
        return;
      }
      if (ctrl && keyLower === 'v') {
        e.preventDefault();
        pasteSelection();
        return;
      }
      if (ctrl && keyLower === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (ctrl && keyLower === 'a') {
        e.preventDefault();
        onSelectBlocks(doc.blocks.map((b) => b.id));
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelection();
        return;
      }
      if (!ctrl && keyLower === 'v') {
        e.preventDefault();
        switchTool('select');
        return;
      }
      if (!ctrl && keyLower === 'h') {
        e.preventDefault();
        switchTool('hand');
        return;
      }
      if (!ctrl && keyLower === 'c') {
        if (selectedBlockIds.length === 2 && !marqueePromptIds) {
          e.preventDefault();
          createDirectedArrow(selectedBlockIds[0], selectedBlockIds[1]);
        } else {
          switchTool('connect');
          setConnectOriginId(selectedBlockIds[0] || null);
        }
        return;
      }
      if (!ctrl && selectedEdgeIds.length > 0 && (e.key === '1' || e.key === '2' || e.key === '3')) {
        e.preventDefault();
        const lvl = Number(e.key) as BlocEdgeImportance;
        updateEdgesBatch(selectedEdgeIds, {
          importance: lvl,
          width: BLOC_IMPORTANCE_META[lvl].defaultWidth,
          legacyStrokeWidth: undefined,
        });
        onToast(`Set ${selectedEdgeIds.length} arrow(s) to Level ${lvl}: ${BLOC_IMPORTANCE_META[lvl].name}.`, 'info');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanHeld(false);
      }
    };

    const onBlur = () => {
      setSpacePanHeld(false);
      panRef.current = null;
      setIsPanningVisual(false);
      dragBlocksRef.current = null;
      resizeRef.current = null;
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      touchPointersRef.current.clear();
      pinchStartRef.current = null;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    activeTool,
    connectMenuOpen,
    connectOriginId,
    copySelection,
    createDirectedArrow,
    deleteSelection,
    doc.blocks,
    duplicateSelection,
    exitPresentation,
    fullscreen,
    inlineEditingBlockId,
    layoutPreview,
    marqueePromptIds,
    mergeSourceIds.length,
    onRedo,
    onSelectBlocks,
    onToast,
    onUndo,
    pasteSelection,
    presentationInOverview,
    presentationMode,
    presentationSteps.length,
    selectEdgeList,
    selectedBlockIds,
    selectedEdgeIds,
    switchTool,
    updateEdgesBatch,
  ]);

  // Snapshots loader
  const loadSnapshots = useCallback(async () => {
    try {
      const list = await api.get<BlocSnapshotRecord[]>(`/api/bloc/charts/${chart.id}/snapshots`);
      setSnapshots(list);
    } catch {
      // ignore
    }
  }, [chart.id]);

  useEffect(() => {
    if (snapshotsOpen) void loadSnapshots();
  }, [snapshotsOpen, loadSnapshots]);

  const handleSaveSnapshot = async () => {
    try {
      await api.post(`/api/bloc/charts/${chart.id}/snapshots`, {
        label: snapshotLabel.trim() || `Snapshot ${new Date().toLocaleTimeString()}`,
      });
      setSnapshotLabel('');
      await loadSnapshots();
      onToast('Snapshot saved.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save snapshot.', 'error');
    }
  };

  const handleRestoreSnapshot = async (snapshotId: string, asCopy: boolean) => {
    try {
      const res = await api.post<BlocChartRecord>(
        `/api/bloc/charts/${chart.id}/snapshots/${snapshotId}/restore`,
        { asCopy }
      );
      if (asCopy) {
        onToast(`Restored snapshot as copy "${res.title}".`, 'success');
        onOpenSubchart(res.id);
      } else {
        onChangeDocument(res.document, { recordUndo: true });
        onToast('Restored snapshot into current chart.', 'success');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not restore snapshot.', 'error');
    }
  };

  const handleSaveAsTemplate = async () => {
    try {
      await api.post(`/api/bloc/charts/${chart.id}/save-template`, {
        name: `${chart.title} Template`,
        category: 'Custom',
      });
      onToast('Saved chart as reusable template.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save template.', 'error');
    }
  };

  // Compute visible edge geometries with deterministic parallel & reciprocal slots
  const edgeGeometries = useMemo(() => {
    const slots = assignEdgeGeometrySlots(visibleEdges);
    return visibleEdges.map((edge) => {
      const s = blockMap.get(edge.source);
      const t = blockMap.get(edge.target);
      if (!s || !t) return { edge, geom: null };
      const slot = slots.get(edge.id);
      const sPos = layoutPreview?.positions.get(s.id);
      const tPos = layoutPreview?.positions.get(t.id);
      const effS = sPos ? { ...s, x: sPos.x, y: sPos.y } : s;
      const effT = tPos ? { ...t, x: tPos.x, y: tPos.y } : t;
      const geom = computeEdgeGeometry(edge, effS, effT, slot);
      return { edge, geom };
    });
  }, [blockMap, layoutPreview, visibleEdges]);

  // Wheel zoom-to-pointer or pan preference (Ctrl/Meta always zooms)
  const wheelPersistTimerRef = useRef<number | null>(null);
  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const el = svgRef.current;
    if (!el) return;
    const shouldPan = graphSettings.wheelBehavior2D === 'pan' && !e.ctrlKey && !e.metaKey;
    if (shouldPan) {
      setCamera((prev) => {
        const nextCam = { ...prev, x: prev.x - e.deltaX, y: prev.y - e.deltaY };
        return nextCam;
      });
    } else {
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setCamera((prev) => {
        const nextZoom = computeWheelScaleFactor(prev.zoom, e.deltaY, e.deltaMode, 0.15, 3.5);
        const wx = (mx - prev.x) / prev.zoom;
        const wy = (my - prev.y) / prev.zoom;
        return {
          zoom: nextZoom,
          x: mx - wx * nextZoom,
          y: my - wy * nextZoom,
        };
      });
    }
    if (wheelPersistTimerRef.current !== null) window.clearTimeout(wheelPersistTimerRef.current);
    wheelPersistTimerRef.current = window.setTimeout(() => {
      wheelPersistTimerRef.current = null;
      onPersistViewport?.({ camera2D: cameraRef.current });
    }, 300);
  };

  // Non-passive wheel guard so Chromium/Electron never triggers browser page-zoom during touchpad pinch on 2D canvas
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const preventNativeZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', preventNativeZoom, { passive: false });
    return () => el.removeEventListener('wheel', preventNativeZoom);
  }, []);

  // Canvas & touch pointer handlers (Hand tool pans ANYWHERE safely)
  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPointersRef.current.size === 2) {
      const pts = Array.from(touchPointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartRef.current = {
        dist,
        zoom: cameraRef.current.zoom,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      panRef.current = null;
      dragBlocksRef.current = null;
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      return;
    }

    if (effectiveHandActive || e.button === 1 || (e.button === 0 && e.altKey)) {
      panRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
      };
      setIsPanningVisual(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      return;
    }

    if (e.target !== svgRef.current && (e.target as Element).getAttribute('data-bloc-bg') !== '1') {
      return;
    }
    setDuplicateArrowPrompt(null);
    setMarqueePromptIds(null);
    if (e.button === 0) {
      if (activeTool === 'connect') {
        setConnectOriginId(null);
        return;
      }
      if (presentationMode || readableMode) return;
      onSelectBlocks([]);
      selectEdgeList([]);
      const w = clientToWorld(e.clientX, e.clientY);
      marqueeStartRef.current = w;
      setMarqueeRect({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (touchPointersRef.current.size === 2 && pinchStartRef.current && svgRef.current) {
      const pinch = pinchStartRef.current;
      const pts = Array.from(touchPointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinch.dist > 10) {
        const ratio = dist / pinch.dist;
        const rect = svgRef.current.getBoundingClientRect();
        const mx = (pts[0].x + pts[1].x) / 2 - rect.left;
        const my = (pts[0].y + pts[1].y) / 2 - rect.top;
        const nextZoom = Math.max(0.15, Math.min(3.5, pinch.zoom * ratio));
        setCamera((prev) => {
          const wx = (mx - prev.x) / prev.zoom;
          const wy = (my - prev.y) / prev.zoom;
          return { zoom: nextZoom, x: mx - wx * nextZoom, y: my - wy * nextZoom };
        });
      }
      return;
    }

    const world = clientToWorld(e.clientX, e.clientY);
    if (presentationMode && presentationLaser) {
      setLaserWorld(world);
    }
    if (connectOriginId) {
      setPointerWorld(world);
    }

    if (panRef.current) {
      const pan = panRef.current;
      const nextX = pan.camX + (e.clientX - pan.startX);
      const nextY = pan.camY + (e.clientY - pan.startY);
      setCamera((prev) => ({ ...prev, x: nextX, y: nextY }));
      return;
    }

    if (resizeRef.current) {
      const r = resizeRef.current;
      const dx = (e.clientX - r.startX) / camera.zoom;
      const dy = (e.clientY - r.startY) / camera.zoom;
      const nextW = Math.max(24, snapValue(r.origW + dx, gridSnap, gridSize));
      const nextH = Math.max(24, snapValue(r.origH + dy, gridSnap, gridSize));
      onChangeDocument(
        {
          ...doc,
          blocks: doc.blocks.map((b) => (b.id === r.blockId ? { ...b, width: nextW, height: nextH } : b)),
        },
        { recordUndo: false }
      );
      return;
    }

    if (dragBlocksRef.current) {
      const d = dragBlocksRef.current;
      const dx = world.x - d.pointerStart.x;
      const dy = world.y - d.pointerStart.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;

      let guideX: number | undefined;
      let guideY: number | undefined;
      const movingIds = new Set(d.initialPositions.keys());
      const otherBlocks = doc.blocks.filter((b) => !movingIds.has(b.id));

      const nextBlocks = doc.blocks.map((b) => {
        const init = d.initialPositions.get(b.id);
        if (!init || b.locked) return b;
        let nx = snapValue(init.x + dx, gridSnap, gridSize);
        let ny = snapValue(init.y + dy, gridSnap, gridSize);
        if (d.initialPositions.size === 1) {
          const cx = nx + b.width / 2;
          const cy = ny + b.height / 2;
          for (const ob of otherBlocks) {
            const ocx = ob.x + ob.width / 2;
            const ocy = ob.y + ob.height / 2;
            if (Math.abs(cx - ocx) <= 6) {
              nx = Math.round(ocx - b.width / 2);
              guideX = ocx;
            }
            if (Math.abs(cy - ocy) <= 6) {
              ny = Math.round(ocy - b.height / 2);
              guideY = ocy;
            }
          }
        }
        return { ...b, x: nx, y: ny };
      });
      setSnapGuides({ x: guideX, y: guideY });
      onChangeDocument({ ...doc, blocks: nextBlocks }, { recordUndo: false });
      return;
    }

    if (marqueeStartRef.current) {
      setMarqueeRect({
        x1: marqueeStartRef.current.x,
        y1: marqueeStartRef.current.y,
        x2: world.x,
        y2: world.y,
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    touchPointersRef.current.delete(e.pointerId);
    if (touchPointersRef.current.size < 2 && pinchStartRef.current) {
      pinchStartRef.current = null;
      onPersistViewport?.({ camera2D: cameraRef.current });
    }
    if (panRef.current) {
      panRef.current = null;
      setIsPanningVisual(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      // Persist camera2D via lightweight endpoint — zero revision bump, zero undo history!
      onPersistViewport?.({ camera2D: cameraRef.current });
      return;
    }
    if (resizeRef.current) {
      resizeRef.current = null;
      onChangeDocument({ ...doc }, { recordUndo: true });
      return;
    }
    if (dragBlocksRef.current) {
      const wasMoved = dragBlocksRef.current.moved;
      dragBlocksRef.current = null;
      setSnapGuides({});
      if (wasMoved) {
        onChangeDocument({ ...doc }, { recordUndo: true });
      }
      return;
    }
    if (marqueeStartRef.current && marqueeRect) {
      const minX = Math.min(marqueeRect.x1, marqueeRect.x2);
      const maxX = Math.max(marqueeRect.x1, marqueeRect.x2);
      const minY = Math.min(marqueeRect.y1, marqueeRect.y2);
      const maxY = Math.max(marqueeRect.y1, marqueeRect.y2);
      if (maxX - minX > 6 || maxY - minY > 6) {
        const hit = doc.blocks
          .filter((b) => b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY)
          .map((b) => b.id);
        onSelectBlocks(hit);
        if (hit.length === 2) {
          setMarqueePromptIds([hit[0], hit[1]]);
        }
      }
      marqueeStartRef.current = null;
      setMarqueeRect(null);
    }
  };

  const handleBlockPointerDown = (e: React.PointerEvent, block: BlocBlock) => {
    // When Hand tool (or Space/Alt/Middle pan) is active, let drag pan cleanly without selecting/moving blocks!
    if (effectiveHandActive || e.button === 1 || (e.button === 0 && e.altKey)) {
      return;
    }
    e.stopPropagation();
    setDuplicateArrowPrompt(null);

    if (presentationMode) {
      if (activePlan?.mode === 'explore' || !presentationInOverview) {
        if (!presentationJumpReturn) {
          setPresentationJumpReturn({ stepIdx: presentationStep, inOverview: presentationInOverview });
        }
        const matchIdx = presentationSteps.findIndex((s) => s.kind === 'block' && s.targetId === block.id);
        if (matchIdx >= 0) {
          setPresentationInOverview(false);
          setPresentationTempFocusId(null);
          setPresentationStep(matchIdx);
        } else {
          setPresentationInOverview(false);
          setPresentationTempFocusId(block.id);
        }
      }
      return;
    }

    if (recallMode) {
      setRevealedBlockIds((prev) => {
        const next = new Set(prev);
        if (next.has(block.id)) next.delete(block.id);
        else next.add(block.id);
        return next;
      });
      return;
    }

    if (activeTool === 'connect') {
      handleModeBlockClick(block.id);
      return;
    }

    setMarqueePromptIds(null);
    let nextSelected: string[];
    if (e.shiftKey) {
      if (selectedBlockIds.includes(block.id)) {
        nextSelected = selectedBlockIds.filter((id) => id !== block.id);
      } else {
        nextSelected = [...selectedBlockIds, block.id];
      }
    } else if (selectedBlockIds.includes(block.id)) {
      nextSelected = selectedBlockIds;
    } else {
      nextSelected = [block.id];
    }
    onSelectBlocks(nextSelected);
    selectEdgeList([]);

    if (!readableMode && !block.locked && !e.shiftKey) {
      const world = clientToWorld(e.clientX, e.clientY);
      const initialPositions = new Map<string, { x: number; y: number }>();
      for (const id of nextSelected) {
        const b = blockMap.get(id);
        if (b && !b.locked) initialPositions.set(id, { x: b.x, y: b.y });
      }
      dragBlocksRef.current = { pointerStart: world, initialPositions, moved: false };
    }
  };

  // Block & Edge inspector helpers
  const primaryBlock = selectedBlockIds.length === 1 ? blockMap.get(selectedBlockIds[0]) || null : null;
  const selectedEdges = useMemo(
    () => selectedEdgeIds.map((id) => edgeMap.get(id)).filter((e): e is BlocEdge => Boolean(e)),
    [edgeMap, selectedEdgeIds]
  );

  const updateBlock = (blockId: string, patch: Partial<BlocBlock>) => {
    onChangeDocument(
      {
        ...doc,
        blocks: doc.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
      },
      { recordUndo: true }
    );
  };

  const outlineBlocks = useMemo(() => {
    if (!outlineSearch.trim()) return doc.blocks;
    const q = outlineSearch.trim().toLowerCase();
    return doc.blocks.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q) ||
        (b.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [doc.blocks, outlineSearch]);

  const currentPresStep =
    presentationMode && !presentationInOverview ? presentationSteps[presentationStep] || null : null;
  const activePresentationBlock = useMemo(() => {
    if (!presentationMode || presentationInOverview) return null;
    if (presentationTempFocusId) return blockMap.get(presentationTempFocusId) || null;
    if (currentPresStep?.kind === 'block') return blockMap.get(currentPresStep.targetId) || null;
    return null;
  }, [blockMap, currentPresStep, presentationInOverview, presentationMode, presentationTempFocusId]);

  const outgoingPresentationBranches = useMemo(() => {
    if (!activePresentationBlock) return [];
    return visibleEdges
      .filter((e) => e.source === activePresentationBlock.id && e.target !== activePresentationBlock.id)
      .map((edge) => ({ edge, target: blockMap.get(edge.target) }))
      .filter((x): x is { edge: BlocEdge; target: BlocBlock } => Boolean(x.target));
  }, [activePresentationBlock, blockMap, visibleEdges]);

  const buildRevealSets = useMemo(() => {
    if (!presentationMode || activePlan?.mode !== 'build' || presentationInOverview) return null;
    const blkSet = new Set<string>();
    const edgeSet = new Set<string>();
    for (let i = 0; i <= presentationStep && i < presentationSteps.length; i++) {
      const s = presentationSteps[i];
      if (s.kind === 'block') blkSet.add(s.targetId);
      else edgeSet.add(s.targetId);
    }
    doc.edges.forEach((e) => {
      if (blkSet.has(e.source) && blkSet.has(e.target)) edgeSet.add(e.id);
    });
    return { blkSet, edgeSet };
  }, [activePlan?.mode, doc.edges, presentationInOverview, presentationMode, presentationStep, presentationSteps]);

  const connectOriginBlock = connectOriginId ? blockMap.get(connectOriginId) || null : null;
  const hideChrome = presentationMode || (fullscreen && readableMode) || fs.kind === 'theater';

  return (
    <div
      ref={rootWrapRef}
      className={`flex flex-col min-h-0 bg-[var(--pr-app-bg)] text-[var(--pr-text-primary)] ${
        fullscreen ? 'fixed inset-0 z-[60]' : 'h-full'
      }`}
    >
      {/* Unified Auto-Hiding Fullscreen / Theater Mode Strip */}
      <BlocFullscreenStrip
        visible={fullscreen}
        fullscreenKind={fs.kind}
        viewMode="2d"
        contentMode={presentationMode ? 'presentation' : readableMode ? 'readable' : 'edit'}
        title={chart.title}
        onExitFullscreen={() => void fs.exitFullscreen()}
        onEndPresentation={presentationMode ? exitPresentation : undefined}
        onSwitchViewMode={(next) => {
          if (next === '3d') {
            if (onRequestSwitchView) {
              onRequestSwitchView('3d', { readable: readableMode, fullscreen });
            } else {
              onSwitchTo3D();
            }
          }
        }}
        onSwitchContentMode={(next) => {
          if (next === 'readable') {
            if (presentationMode) exitPresentation();
            setReadableMode(true);
          } else {
            setReadableMode(false);
            if (!presentationMode && doc.presentationPlans && doc.presentationPlans.length > 0) {
              beginPresentation(doc.presentationPlans[0]);
            } else if (!presentationMode) {
              setPresentationModalOpen(true);
            }
          }
        }}
        onFitView={handleFitView}
      />

      {/* Compact Header (hidden in Full-Display Readable / Presentation / Theater mode) */}
      {!hideChrome && (
      <header className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--pr-border)] bg-[var(--pr-panel-bg)]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToLibrary}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Charts
          </button>

          {/* Subchart breadcrumbs */}
          {breadcrumbs.length > 1 && (
            <div className="flex items-center gap-1 text-xs text-[var(--pr-text-muted)]">
              {breadcrumbs.slice(0, -1).map((bc) => (
                <React.Fragment key={bc.id}>
                  <button
                    type="button"
                    onClick={() => onNavigateBreadcrumb(bc.id)}
                    className="hover:underline text-[var(--pr-link)] truncate max-w-[120px] cursor-pointer"
                  >
                    {bc.title}
                  </button>
                  <span>/</span>
                </React.Fragment>
              ))}
            </div>
          )}

          <input
            type="text"
            value={chart.title}
            onChange={(e) => onChangeMeta({ title: e.target.value })}
            aria-label="Chart title"
            className="px-2 py-1 rounded-lg bg-transparent hover:bg-[var(--pr-panel-alt-bg)] focus:bg-[var(--pr-panel-alt-bg)] border border-transparent focus:border-[var(--pr-accent-border)] text-sm font-semibold text-[var(--pr-heading)] max-w-[220px]"
          />

          {/* Save status */}
          {saveState === 'saving' && (
            <span className="text-[11px] text-[var(--pr-text-muted)]">Saving…</span>
          )}
          {saveState === 'saved' && (
            <span className="text-[11px] text-[var(--pr-success)]">Saved</span>
          )}
          {saveState === 'error' && (
            <button
              type="button"
              onClick={onRetrySave}
              className="text-[11px] text-[var(--pr-error)] underline cursor-pointer"
              title={saveError || 'Save failed'}
            >
              Save failed · Retry
            </button>
          )}
          {saveState === 'conflict' && (
            <button
              type="button"
              onClick={onReloadConflict}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--pr-warning)] underline cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Conflict · Reload
            </button>
          )}
        </div>

        {/* Center Primary Mode Bar: Select (V), Hand (H), Connect (C) + 9-mode Dropdown + Filter */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => switchTool('select')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs cursor-pointer ${
              activeTool === 'select'
                ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
            }`}
            title="Select & Move (V)"
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            Select
          </button>
          <button
            type="button"
            onClick={() => switchTool('hand')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs cursor-pointer ${
              activeTool === 'hand'
                ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
            }`}
            title="Hand Tool — Drag anywhere to pan canvas safely (H / hold Space)"
          >
            <Hand className="w-3.5 h-3.5" />
            Hand
          </button>

          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                switchTool('connect');
                setConnectOriginId(selectedBlockIds[0] || null);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-l-lg border text-xs cursor-pointer ${
                activeTool === 'connect'
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
              }`}
              title="Connect Blocks (C)"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              {CONNECT_MODE_OPTIONS.find((m) => m.id === connectSubmode)?.label.split(' ')[0] || 'Connect'}
            </button>
            <button
              type="button"
              onClick={() => setConnectMenuOpen((v) => !v)}
              aria-label="Choose arrow connection mode"
              className={`px-1.5 py-1 rounded-r-lg border-y border-r text-xs cursor-pointer ${
                activeTool === 'connect'
                  ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                  : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
              }`}
            >
              <GitFork className="w-3.5 h-3.5" />
            </button>
            {connectMenuOpen && (
              <div className="absolute left-0 top-full mt-1 w-64 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] shadow-xl z-40 p-1.5 space-y-0.5 text-xs">
                {CONNECT_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      switchTool('connect', opt.id);
                      if (opt.id !== 'merge' && opt.id !== 'self-loop') {
                        setConnectOriginId(selectedBlockIds[0] || null);
                      }
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-left cursor-pointer ${
                      activeTool === 'connect' && connectSubmode === opt.id
                        ? 'bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-semibold'
                        : 'hover:bg-[var(--pr-button-hover)]'
                    }`}
                  >
                    <div>{opt.label}</div>
                    <div className="text-[10px] text-[var(--pr-text-muted)] font-normal">{opt.hint}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="w-px h-4 bg-[var(--pr-border)] mx-0.5" />

          {/* Non-destructive Arrow Importance Filter */}
          <div className="inline-flex items-center gap-1">
            <Filter className="w-3 h-3 text-[var(--pr-text-muted)]" />
            <select
              aria-label="Arrow importance filter"
              value={importanceFilter}
              onChange={(e) => setImportanceFilter(e.target.value as BlocImportanceFilter)}
              className="px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs"
            >
              <option value="all">Arrows: All ({doc.edges.length})</option>
              <option value="important_plus">Important + Primary</option>
              <option value="primary_only">Primary Only</option>
            </select>
            {hiddenEdgesCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[10px] font-medium"
                title={`${hiddenEdgesCount} lower-importance arrow(s) hidden by view filter`}
              >
                +{hiddenEdgesCount} hidden
              </span>
            )}
          </div>

          <span className="w-px h-4 bg-[var(--pr-border)] mx-0.5" />

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] disabled:opacity-40 cursor-pointer"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] disabled:opacity-40 cursor-pointer"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => addBlock('rounded')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Block
          </button>
        </div>

        {/* Right Primary Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const firstPlan =
                doc.presentationPlans && doc.presentationPlans.length > 0
                  ? doc.presentationPlans.find((p) => p.id === doc.activePresentationPlanId) ||
                    doc.presentationPlans[0]
                  : {
                      id: makeLocalId('plan'),
                      name: 'Quick Walkthrough',
                      mode: 'guided' as BlocPresentationMode,
                      steps: buildGuidedPresentationSequence(doc, { filter: importanceFilter }).steps,
                      connectionFilter: importanceFilter,
                      autoplaySeconds: 5,
                    };
              beginPresentation(firstPlan);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--pr-accent-subtle-bg)] border border-[var(--pr-accent-border)] text-[var(--pr-accent)] text-xs font-medium cursor-pointer"
            title="Start Presentation Walkthrough"
          >
            <Play className="w-3.5 h-3.5" />
            Present
          </button>
          <button
            type="button"
            onClick={() => setPresentationModalOpen(true)}
            className="px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
            title="Configure Presentation Plans & Modes"
          >
            Plans
          </button>
          <button
            type="button"
            onClick={onSwitchTo3D}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-xs font-medium cursor-pointer"
            title="Open 3D Knowledge Graph Space"
          >
            <Box className="w-3.5 h-3.5" />
            3D Space
          </button>
          <button
            type="button"
            onClick={() => setGraphSettingsOpen((v) => !v)}
            className={`p-1.5 rounded-lg border text-xs cursor-pointer ${
              graphSettingsOpen
                ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
            }`}
            title="Graph & Interaction Settings"
          >
            <Sliders className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
          <button
            type="button"
            onClick={onOpenAiPrompt}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-xs cursor-pointer"
            title="Copy AI Prompt for Bloc"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
            AI Prompt
          </button>
          <button
            type="button"
            onClick={onStartActivityTimer}
            className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title="Start Activity Timer for this chart"
          >
            <Timer className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setReadableMode((v) => !v);
              setActiveTool('hand');
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs cursor-pointer ${
              readableMode
                ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] font-medium'
                : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)]'
            }`}
            title="Readable Mode (view only — pan/zoom/inspect enabled, edits disabled)"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Readable
          </button>
          <button
            type="button"
            onClick={() => void fs.toggleFullscreen()}
            className="p-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title={fullscreen ? 'Exit Full Screen (F11 / Esc)' : 'True Full Screen (F11)'}
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>
      )}

      {/* Contextual Action Banners */}
      {!hideChrome && !presentationMode &&
        (activeTool === 'connect' ||
          activeTool === 'hand' ||
          (selectedBlockIds.length === 2 && !marqueePromptIds) ||
          marqueePromptIds ||
          duplicateArrowPrompt ||
          layoutPreview) && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-xs">
          {activeTool === 'hand' && (
            <div className="flex items-center gap-2">
              <Hand className="w-3.5 h-3.5 text-[var(--pr-accent)]" />
              <span>
                <strong>Hand Tool active:</strong> Drag anywhere to pan canvas safely without moving or editing blocks.
                Press <kbd className="px-1 rounded border border-[var(--pr-border)]">V</kbd> for Select.
              </span>
            </div>
          )}

          {activeTool === 'connect' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[var(--pr-accent)]">
                Connect ({CONNECT_MODE_OPTIONS.find((m) => m.id === connectSubmode)?.label}):
              </span>
              {connectSubmode === 'merge' ? (
                <>
                  <span>
                    {mergeTargetReady
                      ? `Now click destination block to merge ${mergeSourceIds.length} source(s)`
                      : `${mergeSourceIds.length} source block(s) queued — click source blocks then confirm target`}
                  </span>
                  {!mergeTargetReady && mergeSourceIds.length >= 1 && (
                    <button
                      type="button"
                      onClick={() => setMergeTargetReady(true)}
                      className="px-2 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
                    >
                      Pick Destination Block
                    </button>
                  )}
                </>
              ) : connectSubmode === 'self-loop' ? (
                <span>Click any block to attach a self-loop</span>
              ) : (
                <span>
                  {connectOriginBlock
                    ? `From "${connectOriginBlock.title || 'Block'}" · Click destination`
                    : 'Click an origin block to start'}
                </span>
              )}
              <button
                type="button"
                onClick={() => switchTool('select')}
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] font-medium cursor-pointer"
              >
                Done
              </button>
            </div>
          )}

          {activeTool === 'select' && selectedBlockIds.length === 2 && !marqueePromptIds && (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Ordered selection: <strong>1. {blockMap.get(selectedBlockIds[0])?.title || 'A'}</strong> →{' '}
                <strong>2. {blockMap.get(selectedBlockIds[1])?.title || 'B'}</strong>
              </span>
              <button
                type="button"
                onClick={() => createDirectedArrow(selectedBlockIds[0], selectedBlockIds[1])}
                className="px-2.5 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
              >
                One-Way (A → B)
              </button>
              <button
                type="button"
                onClick={() =>
                  createDirectedArrow(selectedBlockIds[0], selectedBlockIds[1], {
                    allowParallel: true,
                    patch: { direction: 'bidirectional', arrowhead: 'both' },
                  })
                }
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                Two-Way (A ↔ B)
              </button>
              <button
                type="button"
                onClick={() => createDirectedArrow(selectedBlockIds[1], selectedBlockIds[0], { allowParallel: true })}
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                Reverse (B → A)
              </button>
              {shortestPath?.found && (
                <span className="text-[11px] text-[var(--pr-text-secondary)]">
                  Shortest directed path: {shortestPath.edgeIds.length} step(s)
                </span>
              )}
            </div>
          )}

          {marqueePromptIds && (
            <div className="flex flex-wrap items-center gap-2">
              <span>Two blocks marquee-selected — choose explicit arrow direction:</span>
              <button
                type="button"
                onClick={() => {
                  createDirectedArrow(marqueePromptIds[0], marqueePromptIds[1]);
                  setMarqueePromptIds(null);
                }}
                className="px-2 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
              >
                {blockMap.get(marqueePromptIds[0])?.title || 'A'} →{' '}
                {blockMap.get(marqueePromptIds[1])?.title || 'B'}
              </button>
              <button
                type="button"
                onClick={() => {
                  createDirectedArrow(marqueePromptIds[1], marqueePromptIds[0]);
                  setMarqueePromptIds(null);
                }}
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                {blockMap.get(marqueePromptIds[1])?.title || 'B'} →{' '}
                {blockMap.get(marqueePromptIds[0])?.title || 'A'}
              </button>
            </div>
          )}

          {duplicateArrowPrompt && (
            <div className="flex flex-wrap items-center gap-2">
              <span>An arrow already exists in that direction.</span>
              <button
                type="button"
                onClick={() =>
                  createDirectedArrow(duplicateArrowPrompt.sourceId, duplicateArrowPrompt.targetId, {
                    allowParallel: true,
                  })
                }
                className="px-2 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
              >
                Add parallel arrow
              </button>
              <button
                type="button"
                onClick={() => setDuplicateArrowPrompt(null)}
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                Keep single arrow
              </button>
            </div>
          )}

          {layoutPreview && (
            <div className="flex items-center gap-2">
              <span>Previewing {layoutPreview.kind} auto-layout (locked blocks preserved).</span>
              <button
                type="button"
                onClick={() => {
                  onChangeDocument(
                    {
                      ...doc,
                      blocks: doc.blocks.map((b) => {
                        const p = layoutPreview.positions.get(b.id);
                        return p && !b.locked ? { ...b, x: p.x, y: p.y } : b;
                      }),
                    },
                    { recordUndo: true }
                  );
                  setLayoutPreview(null);
                  onToast('Applied auto-layout (Ctrl+Z to undo).', 'success');
                }}
                className="px-2.5 py-0.5 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
              >
                Apply Layout
              </button>
              <button
                type="button"
                onClick={() => setLayoutPreview(null)}
                className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[11px] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Workspace: Collapsible Left Palette + Canvas + Right Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Left Collapsible Palette */}
        {!hideChrome && (
        <aside
          className={`shrink-0 border-r border-[var(--pr-border)] bg-[var(--pr-panel-bg)] flex flex-col transition-all ${
            paletteOpen ? 'w-52' : 'w-10'
          }`}
        >
          <div className="flex items-center justify-between px-2 py-2 border-b border-[var(--pr-border)]">
            {paletteOpen && (
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                Shapes & Tools
              </span>
            )}
            <button
              type="button"
              onClick={() => setPaletteOpen((v) => !v)}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)] cursor-pointer"
              title={paletteOpen ? 'Collapse palette' : 'Expand palette'}
            >
              {paletteOpen ? <ChevronLeft className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>

          {paletteOpen && (
            <div className="flex-1 overflow-y-auto p-2 space-y-3">
              {/* 9 Shapes */}
              <div className="grid grid-cols-1 gap-1">
                {SHAPE_PALETTE.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.shape}
                      type="button"
                      onClick={() => addBlock(item.shape)}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:border-[var(--pr-accent-border)] text-xs text-left cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-[var(--pr-accent)] shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Auto-layout preview */}
              <div className="border-t border-[var(--pr-border)] pt-2 space-y-1">
                <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)]">
                  Auto Layout
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(['horizontal', 'vertical', 'radial'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() =>
                        setLayoutPreview({
                          kind,
                          positions: computeAutoLayout(doc.blocks, doc.edges, kind),
                        })
                      }
                      className="px-1.5 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[10px] capitalize cursor-pointer"
                    >
                      {kind === 'horizontal' ? 'L → R' : kind === 'vertical' ? 'T → B' : 'Radial'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Study & View Modes */}
              <div className="border-t border-[var(--pr-border)] pt-2 space-y-1">
                <div className="text-[10px] font-semibold uppercase text-[var(--pr-text-muted)]">
                  Study & Views
                </div>
                <button
                  type="button"
                  onClick={() => setPresentationModalOpen(true)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                    presentationMode
                      ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                      : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  Presentation Plans
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRevealedBlockIds(new Set());
                    setRecallMode((v) => !v);
                  }}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border text-xs cursor-pointer ${
                    recallMode
                      ? 'border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                      : 'border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]'
                  }`}
                >
                  {recallMode ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  Recall Mode
                </button>
                <button
                  type="button"
                  onClick={() => setOutlineOpen((v) => !v)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs cursor-pointer"
                >
                  <ListTree className="w-3.5 h-3.5" />
                  Outline ({doc.blocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotsOpen((v) => !v)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  Snapshots
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveAsTemplate()}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-xs cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  Save as Template
                </button>
              </div>

              {/* Graph Insights */}
              <div className="border-t border-[var(--pr-border)] pt-2 text-[11px] text-[var(--pr-text-muted)] space-y-0.5">
                <div>Blocks: {doc.blocks.length} · Arrows: {doc.edges.length}</div>
                <div>Feedback loops: {feedbackLoops.length}</div>
                <div>Isolated blocks: {isolatedBlocks.length}</div>
              </div>
            </div>
          )}
        </aside>
        )}

        {/* Interactive 2D SVG Canvas */}
        <div
          data-zoom-surface="local"
          className={`flex-1 relative min-w-0 min-h-0 overflow-hidden bg-[var(--pr-app-bg)] select-none ${
            isPanningVisual
              ? 'cursor-grabbing'
              : effectiveHandActive
                ? 'cursor-grab'
                : activeTool === 'connect'
                  ? 'cursor-crosshair'
                  : ''
          }`}
        >
          <svg
            ref={svgRef}
            className="w-full h-full touch-none"
            onWheel={handleWheel}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onPointerLeave={() => {
              if (presentationLaser) setLaserWorld(null);
            }}
            onDoubleClick={(e) => {
              if (effectiveHandActive || presentationMode) return;
              if (e.target === svgRef.current || (e.target as Element).getAttribute('data-bloc-bg') === '1') {
                const world = clientToWorld(e.clientX, e.clientY);
                addBlock('rounded', world);
              }
            }}
          >
            <defs>
              <pattern
                id="bloc-grid-pattern"
                width={gridSize * camera.zoom}
                height={gridSize * camera.zoom}
                patternUnits="userSpaceOnUse"
                x={camera.x % (gridSize * camera.zoom)}
                y={camera.y % (gridSize * camera.zoom)}
              >
                <circle
                  cx={1}
                  cy={1}
                  r={1}
                  fill="var(--pr-border)"
                  opacity={gridSnap ? 0.55 : 0.25}
                />
              </pattern>
              <marker
                id="bloc-arrow-end"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="context-stroke" />
              </marker>
              <marker
                id="bloc-arrow-open"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="context-stroke" strokeWidth="1.6" />
              </marker>
            </defs>

            {/* Grid background */}
            <rect width="100%" height="100%" fill="url(#bloc-grid-pattern)" data-bloc-bg="1" />

            <g transform={`translate(${camera.x}, ${camera.y}) scale(${camera.zoom})`}>
              {/* Alignment snap guides */}
              {snapGuides.x !== undefined && (
                <line
                  x1={snapGuides.x}
                  y1={-5000}
                  x2={snapGuides.x}
                  y2={5000}
                  stroke="var(--pr-accent)"
                  strokeWidth={1 / camera.zoom}
                  strokeDasharray="4 4"
                />
              )}
              {snapGuides.y !== undefined && (
                <line
                  x1={-5000}
                  y1={snapGuides.y}
                  x2={5000}
                  y2={snapGuides.y}
                  stroke="var(--pr-accent)"
                  strokeWidth={1 / camera.zoom}
                  strokeDasharray="4 4"
                />
              )}

              {/* Groups */}
              {doc.groups.map((g) => (
                <g key={g.id}>
                  <rect
                    x={g.x}
                    y={g.y}
                    width={g.width}
                    height={g.height}
                    rx={12}
                    fill={g.color || 'var(--pr-panel-alt-bg)'}
                    fillOpacity={0.14}
                    stroke={g.color || 'var(--pr-border)'}
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                  />
                  <text
                    x={g.x + 12}
                    y={g.y + 20}
                    fill="var(--pr-text-secondary)"
                    fontSize={12}
                    fontWeight={600}
                  >
                    {g.title}
                  </text>
                </g>
              ))}

              {/* Directed, Bidirectional & Styled Edges */}
              {edgeGeometries.map(({ edge, geom }) => {
                if (!geom) return null;
                const style = resolveEdgeStrokeStyle(edge, graphSettings.connectionWidthMultiplier);
                const isSelected = selectedEdgeIds.includes(edge.id);
                const isHovered = hoveredEdgeId === edge.id;
                const isPresEdge = currentPresStep?.kind === 'edge' && currentPresStep.targetId === edge.id;
                const hiddenByBuild = Boolean(buildRevealSets && !buildRevealSets.edgeSet.has(edge.id));
                const onPath = Boolean(shortestPath?.found && shortestPath.edgeIds.includes(edge.id));
                const stroke = isSelected || onPath || isPresEdge ? 'var(--pr-accent)' : edge.color || '#64748B';
                const markerEnd = !style.hasEndArrow
                  ? undefined
                  : style.isOpenArrow
                    ? 'url(#bloc-arrow-open)'
                    : 'url(#bloc-arrow-end)';
                const markerStart = style.hasStartArrow ? 'url(#bloc-arrow-end)' : undefined;
                const effWidth = isSelected || onPath || isPresEdge ? style.effectiveWidth + 1.2 : style.effectiveWidth;
                const doubleMaskId = `bloc-dbl-${edge.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

                return (
                  <g
                    key={edge.id}
                    opacity={hiddenByBuild ? 0.12 : isHovered || isSelected ? 1 : 0.94}
                    className={effectiveHandActive ? 'cursor-grab' : 'cursor-pointer'}
                    onPointerEnter={() => setHoveredEdgeId(edge.id)}
                    onPointerLeave={() => setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))}
                    onPointerDown={(ev) => {
                      if (effectiveHandActive || ev.button === 1 || (ev.button === 0 && ev.altKey)) {
                        return;
                      }
                      ev.stopPropagation();
                      if (ev.shiftKey) {
                        selectEdgeList(
                          selectedEdgeIds.includes(edge.id)
                            ? selectedEdgeIds.filter((id) => id !== edge.id)
                            : [...selectedEdgeIds, edge.id]
                        );
                      } else {
                        selectEdgeList([edge.id]);
                      }
                      onSelectBlocks([]);
                    }}
                  >
                    {style.isDouble && (
                      <defs>
                        <mask id={doubleMaskId}>
                          <rect x="-10000" y="-10000" width="20000" height="20000" fill="white" />
                          <path
                            d={geom.pathD}
                            fill="none"
                            stroke="black"
                            strokeWidth={Math.max(1.5, effWidth * 0.8)}
                          />
                        </mask>
                      </defs>
                    )}
                    {/* Wide invisible hit stroke (solid so gaps remain clickable) */}
                    <path
                      d={geom.pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(16, effWidth + 12)}
                    />
                    <path
                      d={geom.pathD}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={style.isDouble ? effWidth * 2.2 : effWidth}
                      strokeDasharray={style.isDouble ? undefined : style.strokeDasharray || undefined}
                      strokeLinecap={style.isDouble ? 'butt' : style.strokeLinecap}
                      mask={style.isDouble ? `url(#${doubleMaskId})` : undefined}
                      markerEnd={markerEnd}
                      markerStart={markerStart}
                    />
                    {edge.label && (
                      <g transform={`translate(${geom.labelPos.x}, ${geom.labelPos.y})`}>
                        <rect
                          x={-Math.max(24, edge.label.length * 3.6 + 8)}
                          y={-11}
                          width={Math.max(48, edge.label.length * 7.2 + 16)}
                          height={22}
                          rx={6}
                          fill="var(--pr-panel-elevated-bg)"
                          stroke={isSelected ? 'var(--pr-accent)' : 'var(--pr-border)'}
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill="var(--pr-text-primary)"
                          fontSize={11}
                          fontWeight={500}
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Live preview arrow in Connect/Chain/Branch mode */}
              {connectOriginBlock && pointerWorld && (
                <line
                  x1={connectOriginBlock.x + connectOriginBlock.width / 2}
                  y1={connectOriginBlock.y + connectOriginBlock.height / 2}
                  x2={pointerWorld.x}
                  y2={pointerWorld.y}
                  stroke="var(--pr-accent)"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  markerEnd="url(#bloc-arrow-end)"
                  className="pointer-events-none"
                />
              )}

              {/* Blocks */}
              {doc.blocks.map((block) => {
                const previewPos = layoutPreview?.positions.get(block.id);
                const bx = previewPos && !block.locked ? previewPos.x : block.x;
                const by = previewPos && !block.locked ? previewPos.y : block.y;
                const selIdx = selectedBlockIds.indexOf(block.id);
                const isSelected = selIdx >= 0;
                const isOrigin = connectOriginId === block.id || mergeSourceIds.includes(block.id);
                const isPresActive = activePresentationBlock?.id === block.id;
                const dimmedByPres =
                  Boolean(activePresentationBlock && !isPresActive) ||
                  Boolean(buildRevealSets && !buildRevealSets.blkSet.has(block.id));
                const hiddenByRecall = recallMode && !revealedBlockIds.has(block.id);
                const fill = block.color || '#2563EB';
                const stroke =
                  isSelected || isOrigin || isPresActive
                    ? 'var(--pr-accent)'
                    : block.borderColor || fill;

                let katexHtml: string | null = null;
                if (block.shape === 'equation' && block.latex) {
                  try {
                    katexHtml = katex.renderToString(block.latex, {
                      throwOnError: false,
                      trust: false,
                      output: 'html',
                    });
                  } catch {
                    katexHtml = null;
                  }
                }

                return (
                  <g
                    key={block.id}
                    transform={`translate(${bx}, ${by})`}
                    opacity={dimmedByPres ? 0.28 : 1}
                    className="cursor-pointer"
                    onPointerDown={(ev) => handleBlockPointerDown(ev, block)}
                    onDoubleClick={(ev) => {
                      ev.stopPropagation();
                      if (block.subchartId && ev.ctrlKey) {
                        onOpenSubchart(block.subchartId);
                        return;
                      }
                      setInlineEditingBlockId(block.id);
                      setInlineEditTitle(block.title);
                    }}
                  >
                    {/* Shape geometry */}
                    {block.shape === 'circle' || block.shape === 'sum' || block.shape === 'branch' ? (
                      <ellipse
                        cx={block.width / 2}
                        cy={block.height / 2}
                        rx={block.width / 2}
                        ry={block.height / 2}
                        fill={fill}
                        fillOpacity={block.shape === 'branch' ? 0.9 : 0.16}
                        stroke={stroke}
                        strokeWidth={isSelected || isOrigin ? 2.8 : 1.8}
                      />
                    ) : block.shape === 'decision' ? (
                      <polygon
                        points={`${block.width / 2},0 ${block.width},${block.height / 2} ${block.width / 2},${block.height} 0,${block.height / 2}`}
                        fill={fill}
                        fillOpacity={0.16}
                        stroke={stroke}
                        strokeWidth={isSelected || isOrigin ? 2.8 : 1.8}
                      />
                    ) : (
                      <rect
                        width={block.width}
                        height={block.height}
                        rx={block.shape === 'rounded' ? 12 : block.shape === 'text' ? 6 : 3}
                        fill={block.shape === 'text' ? 'var(--pr-panel-bg)' : fill}
                        fillOpacity={block.shape === 'text' ? 0.9 : 0.16}
                        stroke={stroke}
                        strokeWidth={isSelected || isOrigin ? 2.8 : block.shape === 'text' ? 1.2 : 1.8}
                        strokeDasharray={block.shape === 'text' ? '4 3' : undefined}
                      />
                    )}

                    {/* Summing junction +/- signs */}
                    {block.shape === 'sum' && block.sumSigns && (
                      <g fill="var(--pr-text-secondary)" fontSize={12} fontWeight={700}>
                        {block.sumSigns.top && <text x={block.width / 2} y={-5} textAnchor="middle">{block.sumSigns.top}</text>}
                        {block.sumSigns.bottom && <text x={block.width / 2} y={block.height + 13} textAnchor="middle">{block.sumSigns.bottom}</text>}
                        {block.sumSigns.left && <text x={-9} y={block.height / 2 + 4} textAnchor="middle">{block.sumSigns.left}</text>}
                        {block.sumSigns.right && <text x={block.width + 9} y={block.height / 2 + 4} textAnchor="middle">{block.sumSigns.right}</text>}
                      </g>
                    )}

                    {/* Block Content (Equation via KaTeX, or Clean Title/Recall) */}
                    {block.shape !== 'branch' && (
                      <foreignObject x={6} y={6} width={Math.max(12, block.width - 12)} height={Math.max(12, block.height - 12)}>
                        <div className="w-full h-full flex flex-col items-center justify-center text-center overflow-hidden px-1">
                          {hiddenByRecall ? (
                            <span className="text-[11px] font-medium text-[var(--pr-text-muted)]">
                              Click to reveal
                            </span>
                          ) : inlineEditingBlockId === block.id ? (
                            <input
                              autoFocus
                              value={inlineEditTitle}
                              onChange={(ev) => setInlineEditTitle(ev.target.value)}
                              onBlur={() => {
                                updateBlock(block.id, { title: inlineEditTitle });
                                setInlineEditingBlockId(null);
                              }}
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter') {
                                  updateBlock(block.id, { title: inlineEditTitle });
                                  setInlineEditingBlockId(null);
                                }
                              }}
                              onPointerDown={(ev) => ev.stopPropagation()}
                              className="w-full text-center text-xs bg-[var(--pr-panel-elevated-bg)] border border-[var(--pr-accent)] rounded px-1 py-0.5 text-[var(--pr-text-primary)]"
                            />
                          ) : katexHtml ? (
                            <div
                              className="text-xs text-[var(--pr-heading)] overflow-hidden"
                              dangerouslySetInnerHTML={{ __html: katexHtml }}
                            />
                          ) : (
                            <>
                              <div className="text-xs font-semibold text-[var(--pr-heading)] leading-tight line-clamp-2 break-words">
                                {block.title || (block.shape === 'sum' ? 'Σ' : 'Untitled')}
                              </div>
                              {!doc.viewSettings.compactMode && block.description && block.height >= 64 && (
                                <div className="text-[10px] text-[var(--pr-text-secondary)] mt-0.5 line-clamp-2">
                                  {block.description}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </foreignObject>
                    )}

                    {/* Ordered Selection Badge (1, 2, ...) when Shift-selecting multiple blocks */}
                    {isSelected && selectedBlockIds.length >= 2 && !marqueePromptIds && (
                      <g transform={`translate(${block.width - 6}, -6)`}>
                        <circle r={10} fill="var(--pr-accent)" />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="var(--pr-accent-fg)"
                          fontSize={10}
                          fontWeight={700}
                        >
                          {selIdx + 1}
                        </text>
                      </g>
                    )}

                    {/* Lock indicator */}
                    {block.locked && (
                      <g transform="translate(8, 8)">
                        <circle r={6} fill="var(--pr-panel-elevated-bg)" stroke="var(--pr-border)" />
                        <text textAnchor="middle" dominantBaseline="central" fontSize={8} fill="var(--pr-text-muted)">
                          L
                        </text>
                      </g>
                    )}

                    {/* Resize handle when singly selected and unlocked */}
                    {isSelected && selectedBlockIds.length === 1 && !block.locked && (
                      <rect
                        x={block.width - 6}
                        y={block.height - 6}
                        width={12}
                        height={12}
                        rx={3}
                        fill="var(--pr-accent)"
                        stroke="var(--pr-panel-bg)"
                        strokeWidth={1.5}
                        className="cursor-nwse-resize"
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          resizeRef.current = {
                            blockId: block.id,
                            startX: ev.clientX,
                            startY: ev.clientY,
                            origW: block.width,
                            origH: block.height,
                          };
                        }}
                      />
                    )}
                  </g>
                );
              })}

              {/* Marquee rectangle */}
              {marqueeRect && (
                <rect
                  x={Math.min(marqueeRect.x1, marqueeRect.x2)}
                  y={Math.min(marqueeRect.y1, marqueeRect.y2)}
                  width={Math.abs(marqueeRect.x2 - marqueeRect.x1)}
                  height={Math.abs(marqueeRect.y2 - marqueeRect.y1)}
                  fill="var(--pr-accent)"
                  fillOpacity={0.12}
                  stroke="var(--pr-accent)"
                  strokeWidth={1.2 / camera.zoom}
                  strokeDasharray="4 3"
                />
              )}

              {/* Laser Pointer inside Presentation */}
              {presentationMode && presentationLaser && laserWorld && (
                <g className="pointer-events-none">
                  <circle cx={laserWorld.x} cy={laserWorld.y} r={12 / camera.zoom} fill="#EF4444" fillOpacity={0.22} />
                  <circle cx={laserWorld.x} cy={laserWorld.y} r={5 / camera.zoom} fill="#EF4444" />
                </g>
              )}
            </g>
          </svg>

          {/* Graph Settings Drawer Overlay */}
          {graphSettingsOpen && (
            <div className="absolute top-3 right-3 z-40">
              <BlocGraphSettingsPanel
                settings={graphSettings}
                mode="2d"
                onChangeChartSettings={(next) => {
                  onPersistViewport?.({ graphSettings: next });
                }}
                onSaveAsGlobalDefault={onSaveGlobalGraphSettings}
                onClose={() => setGraphSettingsOpen(false)}
              />
            </div>
          )}

          {/* Edge Hover Tooltip */}
          {hoveredEdgeId && (() => {
            const he = edgeMap.get(hoveredEdgeId);
            if (!he) return null;
            const st = resolveEdgeStrokeStyle(he, graphSettings.connectionWidthMultiplier);
            return (
              <div className="pointer-events-none absolute top-3 left-3 z-20 max-w-xs rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] px-2.5 py-1.5 text-[11px] shadow">
                <div className="font-semibold text-[var(--pr-heading)]">
                  {he.label || `${blockMap.get(he.source)?.title || '?'} → ${blockMap.get(he.target)?.title || '?'}`}
                </div>
                <div className="text-[10px] text-[var(--pr-text-muted)]">
                  Level {st.importance}: {BLOC_IMPORTANCE_META[st.importance].name} ({st.effectiveWidth}px) · {st.line}
                  {he.relationship ? ` · ${he.relationship}` : ''}
                </div>
                {he.description && <div className="mt-0.5 text-[10px] text-[var(--pr-text-secondary)]">{he.description}</div>}
              </div>
            );
          })()}

          {/* Bottom-left Floating Zoom, Grid & Legend Controls */}
          {!hideChrome && (
            <div className="absolute left-3 bottom-3 flex items-center gap-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-1 text-xs shadow">
              <button
                type="button"
                onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.15, c.zoom * 0.85) }))}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[11px]">{Math.round(camera.zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(3.5, c.zoom * 1.18) }))}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFitView}
                className="px-2 py-1 rounded hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDocument(
                    { ...doc, viewSettings: { ...doc.viewSettings, gridSnap: !gridSnap } },
                    { recordUndo: false }
                  )
                }
                className={`p-1 rounded cursor-pointer ${
                  gridSnap ? 'text-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]' : 'hover:bg-[var(--pr-button-hover)]'
                }`}
                title="Toggle Snap to Grid"
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDocument(
                    { ...doc, viewSettings: { ...doc.viewSettings, showMinimap: !showMinimap } },
                    { recordUndo: false }
                  )
                }
                className={`p-1 rounded cursor-pointer ${
                  showMinimap ? 'text-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]' : 'hover:bg-[var(--pr-button-hover)]'
                }`}
                title="Toggle Minimap"
              >
                <MapIcon className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLegendOpen((v) => !v)}
                className={`px-1.5 py-1 rounded text-[11px] cursor-pointer ${
                  legendOpen ? 'text-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]' : 'hover:bg-[var(--pr-button-hover)]'
                }`}
                title="Arrow Importance & Style Legend"
              >
                Legend
              </button>
            </div>
          )}

          {/* Compact Arrow Importance Legend */}
          {legendOpen && !presentationMode && (
            <div className="absolute left-3 bottom-14 z-20 w-56 rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-2.5 shadow-lg text-[11px] space-y-1.5">
              <div className="font-semibold text-[var(--pr-heading)]">Arrow Importance Levels</div>
              {([3, 2, 1] as const).map((lvl) => {
                const meta = BLOC_IMPORTANCE_META[lvl];
                return (
                  <div key={lvl} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block w-8 rounded-full bg-[var(--pr-text-primary)]"
                        style={{ height: `${meta.defaultWidth}px` }}
                      />
                      <span>
                        {lvl}. {meta.name}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[var(--pr-text-muted)]">{meta.defaultWidth}px</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Full Multi-Mode Presentation HUD */}
          {presentationMode && activePlan && (
            <BlocPresentationHUD
              plan={activePlan}
              currentStepIdx={presentationStep}
              inOverview={presentationInOverview}
              steps={presentationSteps}
              visitedIds={presentationVisited}
              canReturnFromJump={Boolean(presentationJumpReturn || presentationTempFocusId)}
              autoplayActive={presentationAutoplay}
              laserActive={presentationLaser}
              handToolActive={presentationHandTool}
              fullscreen={fullscreen}
              notesDrawerOpen={presentationNotesOpen}
              overviewStripOpen={presentationStripOpen}
              importanceFilter={presentationFilter}
              blockMap={blockMap}
              edgeMap={edgeMap}
              outgoingBranches={outgoingPresentationBranches}
              onPrev={() => {
                setPresentationTempFocusId(null);
                setPresentationStep((s) => Math.max(0, s - 1));
              }}
              onNext={() => {
                setPresentationTempFocusId(null);
                if (presentationInOverview) {
                  setPresentationInOverview(false);
                  setPresentationStep(0);
                } else {
                  setPresentationStep((s) => Math.min(presentationSteps.length - 1, s + 1));
                }
              }}
              onJumpToStep={(idx) => {
                setPresentationTempFocusId(null);
                setPresentationInOverview(false);
                setPresentationStep(idx);
              }}
              onOpenOverview={() => {
                setPresentationTempFocusId(null);
                setPresentationInOverview(true);
              }}
              onResumeFromOverview={() => {
                setPresentationInOverview(false);
              }}
              onReturnFromJump={() => {
                if (presentationJumpReturn) {
                  setPresentationStep(presentationJumpReturn.stepIdx);
                  setPresentationInOverview(presentationJumpReturn.inOverview);
                }
                setPresentationTempFocusId(null);
                setPresentationJumpReturn(null);
              }}
              onChooseBranch={(targetBlockId) => {
                const matchIdx = presentationSteps.findIndex(
                  (s) => s.kind === 'block' && s.targetId === targetBlockId
                );
                if (matchIdx >= 0) {
                  setPresentationTempFocusId(null);
                  setPresentationStep(matchIdx);
                } else {
                  setPresentationTempFocusId(targetBlockId);
                }
              }}
              onToggleAutoplay={() => setPresentationAutoplay((v) => !v)}
              onToggleLaser={() => setPresentationLaser((v) => !v)}
              onToggleHand={() => setPresentationHandTool((v) => !v)}
              onResetFocus={() => {
                setPresentationTempFocusId(null);
                setPresentationInOverview(true);
              }}
              onToggleFullscreen={() => void fs.toggleFullscreen()}
              onToggleNotesDrawer={() => setPresentationNotesOpen((v) => !v)}
              onToggleOverviewStrip={() => setPresentationStripOpen((v) => !v)}
              onChangeMode={(nextMode) => {
                const updatedPlan: BlocPresentationPlan = { ...activePlan, mode: nextMode };
                setLocalPresentationPlan(updatedPlan);
                setPresentationInOverview(nextMode === 'overview');
                onStartPresentationPlan?.(updatedPlan);
              }}
              onChangeFilter={setPresentationFilter}
              onExit={exitPresentation}
            />
          )}

          {/* Optional Minimap */}
          {showMinimap && doc.blocks.length > 0 && (() => {
            const bnds = computeDocumentBounds(doc, undefined, 24);
            return (
              <div className="absolute right-3 bottom-3 w-40 h-24 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] p-1 shadow">
                <svg
                  viewBox={`${bnds.minX} ${bnds.minY} ${bnds.width} ${bnds.height}`}
                  className="w-full h-full"
                >
                  {doc.blocks.map((b) => (
                    <rect
                      key={b.id}
                      x={b.x}
                      y={b.y}
                      width={b.width}
                      height={b.height}
                      fill={b.color || '#2563EB'}
                      fillOpacity={0.65}
                    />
                  ))}
                </svg>
              </div>
            );
          })()}
        </div>

        {/* Optional Outline or Snapshots Drawer */}
        {(outlineOpen || snapshotsOpen) && (
          <div className="w-64 shrink-0 border-l border-[var(--pr-border)] bg-[var(--pr-panel-bg)] flex flex-col min-h-0">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--pr-border)]">
              <span className="text-xs font-semibold text-[var(--pr-heading)]">
                {snapshotsOpen ? 'Chart Snapshots' : 'Outline'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setOutlineOpen(false);
                  setSnapshotsOpen(false);
                }}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {snapshotsOpen ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={snapshotLabel}
                    onChange={(e) => setSnapshotLabel(e.target.value)}
                    placeholder="Snapshot label…"
                    className="flex-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveSnapshot()}
                    className="px-2 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                  </button>
                </div>
                {snapshots.length === 0 ? (
                  <p className="text-[11px] text-[var(--pr-text-muted)]">No snapshots saved yet.</p>
                ) : (
                  snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="p-2 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-1.5"
                    >
                      <div className="font-medium text-[var(--pr-heading)]">{snap.label}</div>
                      <div className="text-[10px] text-[var(--pr-text-muted)]">
                        {snap.blockCount} blocks · {snap.edgeCount} arrows
                      </div>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => void handleRestoreSnapshot(snap.id, false)}
                          className="px-2 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] text-[10px] cursor-pointer"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRestoreSnapshot(snap.id, true)}
                          className="px-2 py-0.5 rounded bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[10px] cursor-pointer"
                        >
                          Restore as Copy
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
                <input
                  type="text"
                  value={outlineSearch}
                  onChange={(e) => setOutlineSearch(e.target.value)}
                  placeholder="Search blocks…"
                  className="w-full px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                />
                {outlineBlocks.map((b) => {
                  const m = metrics.get(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onSelectBlocks([b.id])}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left cursor-pointer ${
                        selectedBlockIds.includes(b.id)
                          ? 'bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)]'
                          : 'hover:bg-[var(--pr-button-hover)]'
                      }`}
                    >
                      <span className="truncate">{b.title || 'Untitled'}</span>
                      <span className="text-[10px] text-[var(--pr-text-muted)] font-mono">
                        {m?.uniqueNeighborCount ?? 0}n
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Right Contextual Inspector */}
        {!hideChrome && (
        <aside
          className={`shrink-0 border-l border-[var(--pr-border)] bg-[var(--pr-panel-bg)] flex flex-col transition-all ${
            inspectorOpen ? 'w-72' : 'w-10'
          }`}
        >
          <div className="flex items-center justify-between px-2 py-2 border-b border-[var(--pr-border)]">
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-secondary)] cursor-pointer"
              title={inspectorOpen ? 'Collapse inspector' : 'Expand inspector'}
            >
              {inspectorOpen ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
            </button>
            {inspectorOpen && (
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pr-text-muted)]">
                {primaryBlock
                  ? 'Block Inspector'
                  : selectedEdges.length > 1
                    ? `${selectedEdges.length} Arrows Selected`
                    : selectedEdges.length === 1
                      ? 'Arrow Inspector'
                      : selectedBlockIds.length > 1
                        ? `${selectedBlockIds.length} Blocks Selected`
                        : 'Chart Details'}
              </span>
            )}
          </div>

          {inspectorOpen && (
            <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
              {primaryBlock ? (
                <>
                  <div className="space-y-2">
                    <label className="block text-[11px] text-[var(--pr-text-secondary)]">Title</label>
                    <input
                      type="text"
                      value={primaryBlock.title}
                      onChange={(e) => updateBlock(primaryBlock.id, { title: e.target.value })}
                      className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                    />

                    <label className="block text-[11px] text-[var(--pr-text-secondary)]">Description</label>
                    <textarea
                      rows={3}
                      value={primaryBlock.description || ''}
                      onChange={(e) => updateBlock(primaryBlock.id, { description: e.target.value })}
                      className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs resize-y"
                    />

                    <label className="block text-[11px] text-[var(--pr-text-secondary)]">Shape</label>
                    <select
                      value={primaryBlock.shape}
                      onChange={(e) => updateBlock(primaryBlock.id, { shape: e.target.value as BlocShape })}
                      className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                    >
                      {SHAPE_PALETTE.map((s) => (
                        <option key={s.shape} value={s.shape}>
                          {s.label}
                        </option>
                      ))}
                    </select>

                    {primaryBlock.shape === 'equation' && (
                      <div className="space-y-1">
                        <label className="block text-[11px] text-[var(--pr-text-secondary)]">LaTeX Formula</label>
                        <input
                          type="text"
                          value={primaryBlock.latex || ''}
                          onChange={(e) => updateBlock(primaryBlock.id, { latex: e.target.value })}
                          className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] font-mono text-xs"
                        />
                      </div>
                    )}

                    {/* Color presets */}
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[var(--pr-text-secondary)]">Color</label>
                      <div className="flex flex-wrap gap-1.5">
                        {BLOCK_COLOR_PRESETS.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => updateBlock(primaryBlock.id, { color: hex })}
                            style={{ backgroundColor: hex }}
                            className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                              primaryBlock.color === hex ? 'border-[var(--pr-heading)]' : 'border-transparent'
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Subchart Link */}
                    <div className="space-y-1 pt-1">
                      <label className="block text-[11px] text-[var(--pr-text-secondary)]">
                        Drill-down Subchart
                      </label>
                      <div className="flex gap-1">
                        <select
                          value={primaryBlock.subchartId || ''}
                          onChange={(e) =>
                            updateBlock(primaryBlock.id, { subchartId: e.target.value || null })
                          }
                          className="flex-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs"
                        >
                          <option value="">None</option>
                          {allCharts
                            .filter((c) => c.id !== chart.id)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title}
                              </option>
                            ))}
                        </select>
                        {primaryBlock.subchartId && (
                          <button
                            type="button"
                            onClick={() => onOpenSubchart(primaryBlock.subchartId!)}
                            className="px-2 py-1 rounded bg-[var(--pr-accent-subtle-bg)] text-[var(--pr-accent)] text-[11px] cursor-pointer"
                          >
                            Open
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Explicit Self-Loop, Duplicate, Lock, Delete */}
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--pr-border)]">
                      <button
                        type="button"
                        onClick={() =>
                          createDirectedArrow(primaryBlock.id, primaryBlock.id, { allowParallel: true })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Add Self-Loop
                      </button>
                      <button
                        type="button"
                        onClick={() => updateBlock(primaryBlock.id, { locked: !primaryBlock.locked })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer"
                      >
                        {primaryBlock.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        {primaryBlock.locked ? 'Unlock' : 'Lock'}
                      </button>
                      <button
                        type="button"
                        onClick={duplicateSelection}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelection}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] text-[var(--pr-error)] text-[11px] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>

                  {/* Block-level Procurator Backlinks */}
                  <div className="border-t border-[var(--pr-border)] pt-3">
                    <EntityLinksBar
                      entityType="bloc_block"
                      entityId={`${chart.id}::${primaryBlock.id}`}
                      compact
                      label="Block Links"
                    />
                  </div>
                </>
              ) : selectedEdges.length > 0 ? (
                <BlocEdgeInspector
                  selectedEdges={selectedEdges}
                  blockMap={blockMap}
                  connectionWidthMultiplier={graphSettings.connectionWidthMultiplier}
                  copiedEdgeStyle={copiedEdgeStyle}
                  onUpdateEdges={updateEdgesBatch}
                  onResetEdgeStyles={(edgeIds) => {
                    updateEdgesBatch(edgeIds, {
                      importance: 2,
                      width: BLOC_IMPORTANCE_META[2].defaultWidth,
                      legacyStrokeWidth: undefined,
                      line: 'solid',
                      dashPatternPreset: 'compact',
                      dotSize: undefined,
                      dashLength: undefined,
                      gapLength: undefined,
                      direction: 'forward',
                      arrowhead: 'arrow',
                      relationship: 'custom',
                      color: '#64748B',
                    });
                  }}
                  onReverseEdge={(edgeId) => {
                    const ed = edgeMap.get(edgeId);
                    if (ed) {
                      updateEdgesBatch([edgeId], { source: ed.target, target: ed.source });
                    }
                  }}
                  onDuplicateEdge={(edgeId) => {
                    const ed = edgeMap.get(edgeId);
                    if (ed) {
                      createDirectedArrow(ed.source, ed.target, {
                        allowParallel: true,
                        label: ed.label,
                        patch: { ...ed, id: undefined },
                      });
                    }
                  }}
                  onCopyStyle={(edge) => {
                    setCopiedEdgeStyle({
                      color: edge.color,
                      importance: edge.importance,
                      width: edge.width,
                      legacyStrokeWidth: edge.legacyStrokeWidth,
                      line: edge.line,
                      dashPatternPreset: edge.dashPatternPreset,
                      dotSize: edge.dotSize,
                      dashLength: edge.dashLength,
                      gapLength: edge.gapLength,
                      direction: edge.direction,
                      arrowhead: edge.arrowhead,
                      relationship: edge.relationship,
                      route: edge.route,
                    });
                    onToast('Copied arrow style.', 'info');
                  }}
                  onDeleteEdges={(edgeIds) => {
                    const delSet = new Set(edgeIds);
                    onChangeDocument(
                      { ...doc, edges: doc.edges.filter((e) => !delSet.has(e.id)) },
                      { recordUndo: true }
                    );
                    selectEdgeList([]);
                  }}
                />
              ) : selectedBlockIds.length > 1 ? (
                <div className="space-y-3">
                  <div className="text-[11px] font-medium text-[var(--pr-text-secondary)]">
                    Align & Distribute
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <button type="button" onClick={() => alignSelected('left')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Left">
                      <AlignStartVertical className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => alignSelected('centerX')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Center X">
                      <AlignCenterVertical className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => alignSelected('right')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Right">
                      <AlignEndVertical className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => alignSelected('top')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Top">
                      <AlignStartHorizontal className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => alignSelected('centerY')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Middle Y">
                      <AlignCenterHorizontal className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => alignSelected('bottom')} className="p-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] flex justify-center cursor-pointer" title="Align Bottom">
                      <AlignEndHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {selectedBlockIds.length >= 3 && (
                    <div className="grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => alignSelected('distH')} className="px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer">
                        Distribute H
                      </button>
                      <button type="button" onClick={() => alignSelected('distV')} className="px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer">
                        Distribute V
                      </button>
                    </div>
                  )}
                  <div className="flex gap-1.5 pt-2 border-t border-[var(--pr-border)]">
                    <button type="button" onClick={duplicateSelection} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] cursor-pointer">
                      <Copy className="w-3 h-3" /> Duplicate
                    </button>
                    <button type="button" onClick={deleteSelection} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-border)] text-[var(--pr-error)] text-[11px] cursor-pointer">
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-[var(--pr-text-secondary)] mb-1">
                      Chart Description
                    </label>
                    <textarea
                      rows={3}
                      value={chart.description}
                      onChange={(e) => onChangeMeta({ description: e.target.value })}
                      placeholder="Notes or summary for this chart…"
                      className="w-full px-2 py-1.5 rounded border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs resize-y"
                    />
                  </div>
                  <div className="p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[11px] text-[var(--pr-text-secondary)] space-y-1">
                    <div className="font-semibold text-[var(--pr-heading)]">Quick Arrow Tips</div>
                    <p>• Shift-click block 1 then block 2, then press C.</p>
                    <p>• Or pick Connect, Chain, or Branch in the top bar.</p>
                    <p>• Double-click canvas to add a block; Alt+drag to pan.</p>
                  </div>
                  <div className="border-t border-[var(--pr-border)] pt-3">
                    <EntityLinksBar
                      entityType="bloc_chart"
                      entityId={chart.id}
                      compact
                      label="Linked Workspace Items"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
        )}
      </div>

      {/* Multi-Mode Presentation Plan Builder Modal */}
      <BlocPresentationModal
        open={presentationModalOpen}
        onClose={() => setPresentationModalOpen(false)}
        document={doc}
        onSavePlans={(plans, activeId) => {
          onChangeDocument(
            { ...doc, presentationPlans: plans, activePresentationPlanId: activeId },
            { recordUndo: true }
          );
          onToast('Presentation plans saved.', 'success');
        }}
        onStartPresentation={(plan) => beginPresentation(plan)}
      />
    </div>
  );
};

export default BlocEditor2D;
