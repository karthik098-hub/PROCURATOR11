import {
  BLOC_IMPORTANCE_META,
  DEFAULT_BLOC_NODE_SCALE_3D,
  MIN_BLOC_NODE_SCALE_3D,
  MAX_BLOC_NODE_SCALE_3D,
  type BlocAppearancePreset3D,
  type BlocArrowColorScheme3D,
  type BlocBlock,
  type BlocDocument,
  type BlocEdge,
  type BlocEdgeDirection,
  type BlocEdgeImportance,
  type BlocGraphSettings,
  type BlocImportanceFilter,
  type BlocPoint2D,
  type BlocPort,
  type BlocPosition3D,
  type BlocPresentationStep,
  type BlocScalingMode3D,
  type BlocSizeMode3D,
} from './blocTypes';

export interface BlocBlockMetrics {
  blockId: string;
  uniqueNeighborIds: string[];
  uniqueNeighborCount: number;
  incomingCount: number;
  outgoingCount: number;
  selfLoopCount: number;
  radius: number;
}

export function getEdgeImportance(edge: Pick<BlocEdge, 'importance'>): BlocEdgeImportance {
  if (edge.importance === 1 || edge.importance === 2 || edge.importance === 3) {
    return edge.importance;
  }
  return 2;
}

export function resolveEdgeDirection(edge: Pick<BlocEdge, 'direction' | 'arrowhead'>): BlocEdgeDirection {
  if (edge.direction === 'forward' || edge.direction === 'bidirectional' || edge.direction === 'none') {
    return edge.direction;
  }
  if (edge.arrowhead === 'both') return 'bidirectional';
  if (edge.arrowhead === 'none') return 'none';
  return 'forward';
}

export interface ResolvedEdgeStrokeStyle {
  importance: BlocEdgeImportance;
  baseWidth: number;
  effectiveWidth: number;
  line: NonNullable<BlocEdge['line']>;
  preset: NonNullable<BlocEdge['dashPatternPreset']>;
  strokeDasharray: string;
  dashArrayNumbers: number[];
  strokeLinecap: 'round' | 'butt';
  dotSize: number;
  dashLength: number;
  gapLength: number;
  isDouble: boolean;
  doubleOffset: number;
  hasStartArrow: boolean;
  hasEndArrow: boolean;
  isOpenArrow: boolean;
  isLegacyCustomWidth: boolean;
}

function clampStyleNum(n: unknown, min: number, max: number, fallback: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

export function resolveEdgeStrokeStyle(
  edge: BlocEdge,
  connectionWidthMultiplier = 1
): ResolvedEdgeStrokeStyle {
  const importance = getEdgeImportance(edge);
  const mult = clampStyleNum(connectionWidthMultiplier, 0.5, 2.5, 1);
  const isLegacyCustomWidth = typeof edge.legacyStrokeWidth === 'number' && edge.legacyStrokeWidth > 0;
  const baseWidth = isLegacyCustomWidth
    ? edge.legacyStrokeWidth!
    : BLOC_IMPORTANCE_META[importance].defaultWidth;
  const effectiveWidth = Number(Math.max(1, baseWidth * mult).toFixed(2));
  const line = edge.line || 'solid';
  const preset = edge.dashPatternPreset || 'compact';
  const wideScale = preset === 'wide' ? 1.65 : 1;

  const defaultDot = clampStyleNum(Math.max(1.5, effectiveWidth * 1.1), 1, 12, effectiveWidth);
  const dotSize = clampStyleNum(edge.dotSize, 1, 12, defaultDot);

  let defaultDash = 8;
  let defaultGap = 6;
  if (line === 'dotted') {
    defaultDash = 0.01;
    defaultGap = Math.max(5.5, effectiveWidth * 2.25) * wideScale;
  } else if (line === 'dashed') {
    defaultDash = Math.max(7, effectiveWidth * 2.4);
    defaultGap = Math.max(5.5, effectiveWidth * 1.9) * wideScale;
  } else if (line === 'long-dashed') {
    defaultDash = Math.max(16, effectiveWidth * 4.8);
    defaultGap = Math.max(8, effectiveWidth * 2.4) * wideScale;
  } else if (line === 'dash-dot') {
    defaultDash = Math.max(12, effectiveWidth * 3.8);
    defaultGap = Math.max(5.5, effectiveWidth * 1.85) * wideScale;
  }

  const dashLength = Number(
    clampStyleNum(preset === 'custom' ? edge.dashLength : undefined, 2, 48, defaultDash).toFixed(2)
  );
  const gapLength = Number(
    clampStyleNum(preset === 'custom' ? edge.gapLength : undefined, 2, 48, defaultGap).toFixed(2)
  );

  let dashArrayNumbers: number[] = [];
  let strokeLinecap: 'round' | 'butt' = 'round';
  if (line === 'dotted') {
    dashArrayNumbers = [0.01, gapLength];
    strokeLinecap = 'round';
  } else if (line === 'dashed' || line === 'long-dashed') {
    dashArrayNumbers = [dashLength, gapLength];
    strokeLinecap = 'butt';
  } else if (line === 'dash-dot') {
    dashArrayNumbers = [dashLength, gapLength, Math.max(1.2, dotSize * 0.45), gapLength];
    strokeLinecap = 'round';
  }

  const dir = resolveEdgeDirection(edge);
  const ah = edge.arrowhead || (dir === 'bidirectional' ? 'both' : dir === 'none' ? 'none' : 'arrow');
  const hasStartArrow = dir === 'bidirectional' || ah === 'both';
  const hasEndArrow = dir !== 'none' && ah !== 'none';

  return {
    importance,
    baseWidth,
    effectiveWidth,
    line,
    preset,
    strokeDasharray: dashArrayNumbers.join(' '),
    dashArrayNumbers,
    strokeLinecap,
    dotSize,
    dashLength,
    gapLength,
    isDouble: line === 'double',
    doubleOffset: Number(Math.max(2.2, effectiveWidth * 0.7).toFixed(2)),
    hasStartArrow,
    hasEndArrow,
    isOpenArrow: ah === 'open',
    isLegacyCustomWidth,
  };
}

export function filterEdgesByImportance(
  edges: readonly BlocEdge[],
  filter: BlocImportanceFilter
): { visibleEdges: BlocEdge[]; hiddenCount: number } {
  if (filter === 'all') {
    return { visibleEdges: [...edges], hiddenCount: 0 };
  }
  const minImportance = filter === 'primary_only' ? 3 : 2;
  const visibleEdges = edges.filter((e) => getEdgeImportance(e) >= minImportance);
  return { visibleEdges, hiddenCount: edges.length - visibleEdges.length };
}

export interface EdgeGeometrySlot {
  hasReciprocal: boolean;
  parallelIndex: number;
  parallelCount: number;
  signedDirection: 1 | -1;
}

/**
 * Computes deterministic, order-preserving bundle offsets for parallel & reciprocal edges
 * so parallel or opposing connections remain cleanly separated in both 2D and 3D renderers.
 */
export function assignEdgeGeometrySlots(edges: readonly BlocEdge[]): Map<string, EdgeGeometrySlot> {
  const directedBuckets = new Map<string, BlocEdge[]>();
  for (const e of edges) {
    const k = `${e.source}->${e.target}`;
    const list = directedBuckets.get(k) || [];
    list.push(e);
    directedBuckets.set(k, list);
  }

  const slots = new Map<string, EdgeGeometrySlot>();
  for (const [k, list] of directedBuckets.entries()) {
    const sample = list[0];
    const hasReciprocal = sample.source !== sample.target && directedBuckets.has(`${sample.target}->${sample.source}`);
    const signedDirection: 1 | -1 = sample.source <= sample.target ? 1 : -1;
    list.forEach((e, idx) => {
      slots.set(e.id, {
        hasReciprocal,
        parallelIndex: idx,
        parallelCount: list.length,
        signedDirection,
      });
    });
  }
  return slots;
}

/**
 * Authoritative Section 4 radius formula:
 * radius = 6 + 4 * sqrt(count) in scene units (uniform mode = 10).
 * For unique_neighbors: excludes self-loops, workspace links, and parallel duplicates.
 * A -> B plus B -> A counts as 1 unique neighbor each.
 */
export function computeSphereRadius(count: number, mode: BlocSizeMode3D = 'unique_neighbors'): number {
  if (mode === 'uniform') return 10;
  const safeCount = Math.max(0, Number.isFinite(count) ? count : 0);
  return 6 + 4 * Math.sqrt(safeCount);
}

export function computeBlockMetrics(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  sizeMode: BlocSizeMode3D = 'unique_neighbors'
): Map<string, BlocBlockMetrics> {
  const neighborSets = new Map<string, Set<string>>();
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  const selfLoops = new Map<string, number>();

  for (const b of blocks) {
    neighborSets.set(b.id, new Set<string>());
    incoming.set(b.id, 0);
    outgoing.set(b.id, 0);
    selfLoops.set(b.id, 0);
  }

  for (const e of edges) {
    if (!neighborSets.has(e.source) || !neighborSets.has(e.target)) continue;
    if (e.source === e.target) {
      selfLoops.set(e.source, (selfLoops.get(e.source) || 0) + 1);
      continue;
    }
    const dir = resolveEdgeDirection(e);
    if (dir === 'bidirectional') {
      outgoing.set(e.source, (outgoing.get(e.source) || 0) + 1);
      incoming.set(e.target, (incoming.get(e.target) || 0) + 1);
      outgoing.set(e.target, (outgoing.get(e.target) || 0) + 1);
      incoming.set(e.source, (incoming.get(e.source) || 0) + 1);
    } else if (dir === 'forward') {
      outgoing.set(e.source, (outgoing.get(e.source) || 0) + 1);
      incoming.set(e.target, (incoming.get(e.target) || 0) + 1);
    }
    neighborSets.get(e.source)!.add(e.target);
    neighborSets.get(e.target)!.add(e.source);
  }

  const result = new Map<string, BlocBlockMetrics>();
  for (const b of blocks) {
    const uniq = Array.from(neighborSets.get(b.id) || []);
    const inc = incoming.get(b.id) || 0;
    const out = outgoing.get(b.id) || 0;
    const sl = selfLoops.get(b.id) || 0;
    const countForSize =
      sizeMode === 'incoming' ? inc : sizeMode === 'outgoing' ? out : uniq.length;
    result.set(b.id, {
      blockId: b.id,
      uniqueNeighborIds: uniq,
      uniqueNeighborCount: uniq.length,
      incomingCount: inc,
      outgoingCount: out,
      selfLoopCount: sl,
      radius: computeSphereRadius(countForSize, sizeMode),
    });
  }
  return result;
}

/**
 * Shortest directed path (BFS with visited set so cycles never loop infinitely).
 * Respects bidirectional edges as traversable in both directions and ignores unheaded ('none') edges.
 */
export function findShortestDirectedPath(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  sourceId: string,
  targetId: string
): { found: boolean; blockIds: string[]; edgeIds: string[] } {
  if (!sourceId || !targetId) return { found: false, blockIds: [], edgeIds: [] };
  const validIds = new Set(blocks.map((b) => b.id));
  if (!validIds.has(sourceId) || !validIds.has(targetId)) {
    return { found: false, blockIds: [], edgeIds: [] };
  }
  if (sourceId === targetId) {
    const selfEdge = edges.find((e) => e.source === sourceId && e.target === targetId);
    return {
      found: true,
      blockIds: [sourceId],
      edgeIds: selfEdge ? [selfEdge.id] : [],
    };
  }

  const adj = new Map<string, Array<{ nextId: string; edgeId: string }>>();
  for (const e of edges) {
    if (!validIds.has(e.source) || !validIds.has(e.target)) continue;
    const dir = resolveEdgeDirection(e);
    if (dir === 'none') continue;
    const fwd = adj.get(e.source) || [];
    fwd.push({ nextId: e.target, edgeId: e.id });
    adj.set(e.source, fwd);
    if (dir === 'bidirectional') {
      const rev = adj.get(e.target) || [];
      rev.push({ nextId: e.source, edgeId: e.id });
      adj.set(e.target, rev);
    }
  }

  const visited = new Set<string>([sourceId]);
  const parent = new Map<string, { prevBlock: string; edgeId: string }>();
  const queue: string[] = [sourceId];
  let head = 0;

  while (head < queue.length) {
    const curr = queue[head++];
    const outs = adj.get(curr) || [];
    for (const step of outs) {
      if (visited.has(step.nextId)) continue;
      visited.add(step.nextId);
      parent.set(step.nextId, { prevBlock: curr, edgeId: step.edgeId });
      if (step.nextId === targetId) {
        const blockIds: string[] = [targetId];
        const edgeIds: string[] = [];
        let cursor = targetId;
        while (cursor !== sourceId) {
          const prev = parent.get(cursor)!;
          edgeIds.push(prev.edgeId);
          blockIds.push(prev.prevBlock);
          cursor = prev.prevBlock;
        }
        blockIds.reverse();
        edgeIds.reverse();
        return { found: true, blockIds, edgeIds };
      }
      queue.push(step.nextId);
    }
  }

  return { found: false, blockIds: [], edgeIds: [] };
}

export function findIsolatedBlocks(blocks: readonly BlocBlock[], edges: readonly BlocEdge[]): BlocBlock[] {
  const connected = new Set<string>();
  for (const e of edges) {
    if (e.source !== e.target) {
      connected.add(e.source);
      connected.add(e.target);
    }
  }
  return blocks.filter((b) => !connected.has(b.id));
}

export interface BlocFeedbackLoop {
  blockIds: string[];
  edgeIds: string[];
}

/**
 * Bounded informational cycle finder (feedback loops are intentional in control/signal diagrams).
 */
export function findFeedbackLoops(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  maxLoops = 32
): BlocFeedbackLoop[] {
  const adj = new Map<string, Array<{ nextId: string; edgeId: string }>>();
  const blockIds = blocks.map((b) => b.id);
  const valid = new Set(blockIds);
  for (const e of edges) {
    if (!valid.has(e.source) || !valid.has(e.target)) continue;
    const dir = resolveEdgeDirection(e);
    if (dir === 'none') continue;
    const list = adj.get(e.source) || [];
    list.push({ nextId: e.target, edgeId: e.id });
    adj.set(e.source, list);
    if (dir === 'bidirectional') {
      const rev = adj.get(e.target) || [];
      rev.push({ nextId: e.source, edgeId: e.id });
      adj.set(e.target, rev);
    }
  }

  const loops: BlocFeedbackLoop[] = [];
  const seenSigs = new Set<string>();

  for (const startId of blockIds) {
    if (loops.length >= maxLoops) break;
    const pathBlocks: string[] = [startId];
    const pathEdges: string[] = [];
    const inPath = new Set<string>([startId]);

    const dfs = (curr: string, depth: number) => {
      if (loops.length >= maxLoops || depth > 10) return;
      for (const edge of adj.get(curr) || []) {
        if (edge.nextId === startId) {
          const cycleBlocks = [...pathBlocks];
          const minIdx = cycleBlocks.reduce(
            (best, id, idx) => (id < cycleBlocks[best] ? idx : best),
            0
          );
          const canonical = [
            ...cycleBlocks.slice(minIdx),
            ...cycleBlocks.slice(0, minIdx),
          ].join('->');
          if (!seenSigs.has(canonical)) {
            seenSigs.add(canonical);
            loops.push({
              blockIds: [...pathBlocks],
              edgeIds: [...pathEdges, edge.edgeId],
            });
          }
        } else if (!inPath.has(edge.nextId) && edge.nextId > startId) {
          inPath.add(edge.nextId);
          pathBlocks.push(edge.nextId);
          pathEdges.push(edge.edgeId);
          dfs(edge.nextId, depth + 1);
          pathEdges.pop();
          pathBlocks.pop();
          inPath.delete(edge.nextId);
        }
      }
    };

    dfs(startId, 0);
  }

  return loops;
}

/**
 * 1..3 hop neighborhood computation for 3D space and filtering.
 */
export function getNeighborhood(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  centerId: string,
  hops: number,
  direction: 'both' | 'upstream' | 'downstream'
): { blockIds: Set<string>; edgeIds: Set<string> } {
  const valid = new Set(blocks.map((b) => b.id));
  const blockIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!valid.has(centerId)) return { blockIds, edgeIds };

  blockIds.add(centerId);
  let frontier = new Set<string>([centerId]);
  const maxHops = Math.max(1, Math.min(3, Math.round(hops)));

  for (let step = 0; step < maxHops; step++) {
    const nextFrontier = new Set<string>();
    for (const e of edges) {
      if (!valid.has(e.source) || !valid.has(e.target)) continue;
      const dir = resolveEdgeDirection(e);
      if (dir === 'none' && direction !== 'both') continue;
      const forwardHit =
        (direction === 'both' || direction === 'downstream' || dir === 'bidirectional') && frontier.has(e.source);
      const backwardHit =
        (direction === 'both' || direction === 'upstream' || dir === 'bidirectional') && frontier.has(e.target);

      if (forwardHit) {
        edgeIds.add(e.id);
        if (!blockIds.has(e.target)) {
          blockIds.add(e.target);
          nextFrontier.add(e.target);
        }
      }
      if (backwardHit) {
        edgeIds.add(e.id);
        if (!blockIds.has(e.source)) {
          blockIds.add(e.source);
          nextFrontier.add(e.source);
        }
      }
    }
    if (nextFrontier.size === 0) break;
    frontier = nextFrontier;
  }

  return { blockIds, edgeIds };
}

/**
 * Deterministic undoable auto-layout respecting locked nodes.
 */
export function computeAutoLayout(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  kind: 'horizontal' | 'vertical' | 'radial'
): Map<string, BlocPoint2D> {
  const positions = new Map<string, BlocPoint2D>();
  if (blocks.length === 0) return positions;

  // Compute topological layers via Kahn/BFS (handles feedback cycles cleanly)
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const b of blocks) {
    inDeg.set(b.id, 0);
    adj.set(b.id, []);
  }
  for (const e of edges) {
    if (e.source === e.target || !adj.has(e.source) || !inDeg.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
  }

  const level = new Map<string, number>();
  const roots = blocks.filter((b) => (inDeg.get(b.id) || 0) === 0);
  const startNodes = roots.length > 0 ? roots : [blocks[0]];
  const queue: string[] = [];
  for (const r of startNodes) {
    level.set(r.id, 0);
    queue.push(r.id);
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const currLvl = level.get(curr) || 0;
    for (const next of adj.get(curr) || []) {
      if (!level.has(next)) {
        level.set(next, currLvl + 1);
        queue.push(next);
      }
    }
  }
  // Assign any disconnected components
  for (const b of blocks) {
    if (!level.has(b.id)) level.set(b.id, 0);
  }

  const buckets = new Map<number, BlocBlock[]>();
  for (const b of blocks) {
    const l = level.get(b.id) || 0;
    const arr = buckets.get(l) || [];
    arr.push(b);
    buckets.set(l, arr);
  }

  if (kind === 'horizontal') {
    const sortedLevels = Array.from(buckets.keys()).sort((a, b) => a - b);
    sortedLevels.forEach((lvl, colIdx) => {
      const col = buckets.get(lvl)!;
      col.forEach((b, rowIdx) => {
        if (b.locked) {
          positions.set(b.id, { x: b.x, y: b.y });
        } else {
          positions.set(b.id, {
            x: 80 + colIdx * 240,
            y: 80 + rowIdx * 136,
          });
        }
      });
    });
  } else if (kind === 'vertical') {
    const sortedLevels = Array.from(buckets.keys()).sort((a, b) => a - b);
    sortedLevels.forEach((lvl, rowIdx) => {
      const row = buckets.get(lvl)!;
      const totalWidth = row.length * 220;
      row.forEach((b, colIdx) => {
        if (b.locked) {
          positions.set(b.id, { x: b.x, y: b.y });
        } else {
          positions.set(b.id, {
            x: Math.round(420 - totalWidth / 2 + colIdx * 220),
            y: 80 + rowIdx * 150,
          });
        }
      });
    });
  } else {
    // Radial mind map centered on highest-degree or root block
    const metrics = computeBlockMetrics(blocks, edges);
    const centerBlock =
      blocks.reduce((best, b) => {
        const mB = metrics.get(b.id)?.uniqueNeighborCount || 0;
        const mBest = metrics.get(best.id)?.uniqueNeighborCount || 0;
        return mB > mBest ? b : best;
      }, blocks[0]);

    const cx = 420;
    const cy = 300;
    const sortedLevels = Array.from(buckets.keys()).sort((a, b) => a - b);
    const orderedRings: BlocBlock[][] = [[centerBlock]];
    const placed = new Set<string>([centerBlock.id]);
    for (const lvl of sortedLevels) {
      const ring = (buckets.get(lvl) || []).filter((b) => !placed.has(b.id));
      if (ring.length > 0) {
        orderedRings.push(ring);
        ring.forEach((b) => placed.add(b.id));
      }
    }

    orderedRings.forEach((ring, ringIdx) => {
      if (ringIdx === 0) {
        const b = ring[0];
        positions.set(b.id, b.locked ? { x: b.x, y: b.y } : { x: cx - b.width / 2, y: cy - b.height / 2 });
        return;
      }
      const radius = 190 * ringIdx;
      ring.forEach((b, i) => {
        if (b.locked) {
          positions.set(b.id, { x: b.x, y: b.y });
          return;
        }
        const angle = (2 * Math.PI * i) / ring.length - Math.PI / 2;
        positions.set(b.id, {
          x: Math.round(cx + radius * Math.cos(angle) - b.width / 2),
          y: Math.round(cy + radius * Math.sin(angle) - b.height / 2),
        });
      });
    });
  }

  return positions;
}

/**
 * Seeds initial 3D coordinates from 2D layout with depth separation and runs bounded
 * collision avoidance using exact sphere radii. Preserves manually moved / pinned positions.
 */
export function resolve3DPositions(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  sizeMode: BlocSizeMode3D = 'unique_neighbors',
  forceRecomputeAll = false
): Map<string, BlocPosition3D> {
  const result = new Map<string, BlocPosition3D>();
  if (blocks.length === 0) return result;

  const metrics = computeBlockMetrics(blocks, edges, sizeMode);

  // Center of 2D layout
  let sumX = 0;
  let sumY = 0;
  for (const b of blocks) {
    sumX += b.x + b.width / 2;
    sumY += b.y + b.height / 2;
  }
  const cx = sumX / blocks.length;
  const cy = sumY / blocks.length;
  const scale = 0.28;

  const movable = new Set<string>();
  blocks.forEach((b, idx) => {
    if (!forceRecomputeAll && b.position3D) {
      result.set(b.id, { ...b.position3D });
      if (!b.position3D.pinned) {
        // Keep manual position untouched unless overlapping severely
      }
      return;
    }
    const m = metrics.get(b.id);
    const deg = m ? m.uniqueNeighborCount : 0;
    const zSeed = ((idx % 5) - 2) * 18 + (deg > 0 ? Math.sin(idx * 1.618) * 24 : -42);
    result.set(b.id, {
      x: Number(((b.x + b.width / 2 - cx) * scale).toFixed(2)),
      y: Number((-(b.y + b.height / 2 - cy) * scale).toFixed(2)),
      z: Number(zSeed.toFixed(2)),
      pinned: false,
    });
    movable.add(b.id);
  });

  if (movable.size === 0) return result;

  // Bounded relaxation & collision avoidance (max 45 iterations, stops early when settled)
  const ids = blocks.map((b) => b.id);
  const maxIter = blocks.length > 250 ? 22 : 45;
  for (let iter = 0; iter < maxIter; iter++) {
    let maxMove = 0;
    for (let i = 0; i < ids.length; i++) {
      const idA = ids[i];
      const posA = result.get(idA)!;
      const rA = metrics.get(idA)?.radius || 6;

      for (let j = i + 1; j < ids.length; j++) {
        const idB = ids[j];
        const posB = result.get(idB)!;
        const rB = metrics.get(idB)?.radius || 6;

        let dx = posB.x - posA.x;
        let dy = posB.y - posA.y;
        let dz = posB.z - posA.z;
        let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const minDist = rA + rB + 14;

        if (dist < minDist) {
          if (dist < 0.001) {
            dx = 1;
            dy = 0.5;
            dz = 0.5;
            dist = Math.sqrt(1.5);
          }
          const push = (minDist - dist) * 0.45;
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          if (movable.has(idA)) {
            posA.x -= nx * push;
            posA.y -= ny * push;
            posA.z -= nz * push;
            maxMove = Math.max(maxMove, push);
          }
          if (movable.has(idB)) {
            posB.x += nx * push;
            posB.y += ny * push;
            posB.z += nz * push;
            maxMove = Math.max(maxMove, push);
          }
        }
      }
    }

    // Gentle spring attraction along directed edges for newly seeded nodes
    for (const e of edges) {
      if (e.source === e.target) continue;
      const posA = result.get(e.source);
      const posB = result.get(e.target);
      if (!posA || !posB) continue;
      const rA = metrics.get(e.source)?.radius || 6;
      const rB = metrics.get(e.target)?.radius || 6;
      const targetDist = rA + rB + 34;
      const dx = posB.x - posA.x;
      const dy = posB.y - posA.y;
      const dz = posB.z - posA.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      if (dist > targetDist * 1.8) {
        const pull = (dist - targetDist * 1.4) * 0.03;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        if (movable.has(e.source)) {
          posA.x += nx * pull;
          posA.y += ny * pull;
          posA.z += nz * pull;
        }
        if (movable.has(e.target)) {
          posB.x -= nx * pull;
          posB.y -= ny * pull;
          posB.z -= nz * pull;
        }
      }
    }

    if (maxMove < 0.2) break;
  }

  for (const [id, p] of result.entries()) {
    result.set(id, {
      x: Number(p.x.toFixed(2)),
      y: Number(p.y.toFixed(2)),
      z: Number(p.z.toFixed(2)),
      pinned: Boolean(p.pinned),
    });
  }
  return result;
}

/**
 * Exact 2D shape boundary intersection so arrowheads always terminate cleanly
 * right on the block border (rectangle, rounded, circle, sum, branch, decision).
 */
export function getBlockCenter(block: BlocBlock): BlocPoint2D {
  return { x: block.x + block.width / 2, y: block.y + block.height / 2 };
}

export function getPortAnchor(block: BlocBlock, port: BlocPort | undefined, toward: BlocPoint2D): BlocPoint2D {
  const cx = block.x + block.width / 2;
  const cy = block.y + block.height / 2;
  const hw = block.width / 2;
  const hh = block.height / 2;

  if (port === 'top') return { x: cx, y: block.y };
  if (port === 'right') return { x: block.x + block.width, y: cy };
  if (port === 'bottom') return { x: cx, y: block.y + block.height };
  if (port === 'left') return { x: block.x, y: cy };

  const dx = toward.x - cx;
  const dy = toward.y - cy;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return { x: block.x + block.width, y: cy };

  if (block.shape === 'circle' || block.shape === 'sum' || block.shape === 'branch') {
    const rx = hw;
    const ry = hh;
    const scale = 1 / Math.hypot(dx / rx, dy / ry);
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  if (block.shape === 'decision') {
    // Diamond boundary: |x/hw| + |y/hh| = 1
    const denom = Math.abs(dx) / hw + Math.abs(dy) / hh;
    const t = denom > 0 ? 1 / denom : 1;
    return { x: cx + dx * t, y: cy + dy * t };
  }

  // Rectangle / rounded / text / equation / image
  const tx = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

export interface ComputedEdgeGeometry {
  pathD: string;
  start: BlocPoint2D;
  end: BlocPoint2D;
  labelPos: BlocPoint2D;
  /** Unit tangent angle at end in degrees for arrowhead rotation */
  endAngleDeg: number;
  startAngleDeg: number;
  controlPoint?: BlocPoint2D;
}

export function computeEdgeGeometry(
  edge: BlocEdge,
  sourceBlock: BlocBlock,
  targetBlock: BlocBlock,
  opts?: { hasReciprocal?: boolean; parallelIndex?: number; parallelCount?: number }
): ComputedEdgeGeometry {
  const sCenter = getBlockCenter(sourceBlock);
  const tCenter = getBlockCenter(targetBlock);

  // Self-loop geometry
  if (edge.source === edge.target) {
    const loopOffset = 34 + (opts?.parallelIndex || 0) * 18;
    const sx = sourceBlock.x + sourceBlock.width * 0.72;
    const sy = sourceBlock.y;
    const ex = sourceBlock.x + sourceBlock.width;
    const ey = sourceBlock.y + sourceBlock.height * 0.35;
    const c1x = sx + loopOffset * 0.7;
    const c1y = sy - loopOffset * 1.4;
    const c2x = ex + loopOffset * 1.4;
    const c2y = ey - loopOffset * 0.5;
    const pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
    const angle = (Math.atan2(ey - c2y, ex - c2x) * 180) / Math.PI;
    return {
      pathD,
      start: { x: sx, y: sy },
      end: { x: ex, y: ey },
      labelPos: { x: (c1x + c2x) / 2, y: (c1y + c2y) / 2 - 4 },
      endAngleDeg: angle,
      startAngleDeg: -90,
    };
  }

  const bends = edge.bendPoints && edge.bendPoints.length > 0 ? edge.bendPoints : [];
  const route = edge.route || 'curved';

  // Compute deterministic curve offset for reciprocal or parallel edges
  const parallelCount = opts?.parallelCount || 1;
  const parallelIndex = opts?.parallelIndex || 0;
  let curveOffset = edge.curveOffset ?? 0;
  if (curveOffset === 0) {
    if (parallelCount > 1) {
      const spread = (parallelIndex - (parallelCount - 1) / 2) * 34;
      curveOffset = opts?.hasReciprocal ? (spread >= 0 ? spread + 28 : spread - 10) : spread;
    } else if (opts?.hasReciprocal) {
      curveOffset = 28;
    }
  }

  // If manual bend points exist, route through them directly
  if (bends.length > 0) {
    const start = getPortAnchor(sourceBlock, edge.sourcePort, bends[0]);
    const end = getPortAnchor(targetBlock, edge.targetPort, bends[bends.length - 1]);
    const pts = [start, ...bends, end];
    let pathD = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      pathD += ` L ${pts[i].x} ${pts[i].y}`;
    }
    const midIdx = Math.floor(pts.length / 2);
    const pA = pts[midIdx - 1];
    const pB = pts[midIdx];
    const labelPos =
      bends.length % 2 === 1
        ? bends[Math.floor(bends.length / 2)]
        : { x: (pA.x + pB.x) / 2, y: (pA.y + pB.y) / 2 };
    const lastPrev = pts[pts.length - 2];
    const endAngleDeg = (Math.atan2(end.y - lastPrev.y, end.x - lastPrev.x) * 180) / Math.PI;
    const startAngleDeg = (Math.atan2(pts[1].y - start.y, pts[1].x - start.x) * 180) / Math.PI;
    return { pathD, start, end, labelPos, endAngleDeg, startAngleDeg };
  }

  const start = getPortAnchor(sourceBlock, edge.sourcePort, tCenter);
  const end = getPortAnchor(targetBlock, edge.targetPort, sCenter);

  if (route === 'orthogonal' || route === 'smoothstep') {
    const midX = (start.x + end.x) / 2 + curveOffset * 0.65;
    const midY = (start.y + end.y) / 2 + curveOffset * 0.65;
    const horizontalFirst = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
    const pts: BlocPoint2D[] = horizontalFirst
      ? [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]
      : [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end];

    let pathD = '';
    if (route === 'smoothstep') {
      const seg1 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const seg2 = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
      const seg3 = Math.hypot(pts[3].x - pts[2].x, pts[3].y - pts[2].y);
      const rad = Math.max(0, Math.min(16, seg1 * 0.4, seg2 * 0.4, seg3 * 0.4));
      if (rad >= 2) {
        const u10x = (pts[1].x - pts[0].x) / (seg1 || 1);
        const u10y = (pts[1].y - pts[0].y) / (seg1 || 1);
        const u21x = (pts[2].x - pts[1].x) / (seg2 || 1);
        const u21y = (pts[2].y - pts[1].y) / (seg2 || 1);
        const u32x = (pts[3].x - pts[2].x) / (seg3 || 1);
        const u32y = (pts[3].y - pts[2].y) / (seg3 || 1);
        const c1a = { x: pts[1].x - u10x * rad, y: pts[1].y - u10y * rad };
        const c1b = { x: pts[1].x + u21x * rad, y: pts[1].y + u21y * rad };
        const c2a = { x: pts[2].x - u21x * rad, y: pts[2].y - u21y * rad };
        const c2b = { x: pts[2].x + u32x * rad, y: pts[2].y + u32y * rad };
        pathD = `M ${pts[0].x} ${pts[0].y} L ${c1a.x} ${c1a.y} Q ${pts[1].x} ${pts[1].y} ${c1b.x} ${c1b.y} L ${c2a.x} ${c2a.y} Q ${pts[2].x} ${pts[2].y} ${c2b.x} ${c2b.y} L ${pts[3].x} ${pts[3].y}`;
      }
    }
    if (!pathD) {
      pathD = `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y} L ${pts[2].x} ${pts[2].y} L ${pts[3].x} ${pts[3].y}`;
    }
    const endAngleDeg = (Math.atan2(pts[3].y - pts[2].y, pts[3].x - pts[2].x) * 180) / Math.PI;
    const startAngleDeg = (Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) * 180) / Math.PI;
    return {
      pathD,
      start,
      end,
      labelPos: { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 },
      endAngleDeg,
      startAngleDeg,
    };
  }

  if (route === 'straight' && curveOffset === 0) {
    const pathD = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
    const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
    return {
      pathD,
      start,
      end,
      labelPos: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      endAngleDeg: angle,
      startAngleDeg: angle,
    };
  }

  // Curved quadratic Bezier (naturally separates reciprocal A->B and B->A)
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const effectiveOffset = curveOffset !== 0 ? curveOffset : 0;
  const ctrl: BlocPoint2D = {
    x: (start.x + end.x) / 2 + nx * effectiveOffset,
    y: (start.y + end.y) / 2 + ny * effectiveOffset,
  };
  // Re-anchor on boundaries aiming toward control point when curved noticeably
  const adjStart = effectiveOffset !== 0 ? getPortAnchor(sourceBlock, edge.sourcePort, ctrl) : start;
  const adjEnd = effectiveOffset !== 0 ? getPortAnchor(targetBlock, edge.targetPort, ctrl) : end;
  const pathD = `M ${adjStart.x} ${adjStart.y} Q ${ctrl.x} ${ctrl.y} ${adjEnd.x} ${adjEnd.y}`;
  // Quadratic Bezier point at t = 0.5
  const labelPos = {
    x: 0.25 * adjStart.x + 0.5 * ctrl.x + 0.25 * adjEnd.x,
    y: 0.25 * adjStart.y + 0.5 * ctrl.y + 0.25 * adjEnd.y,
  };
  const endAngleDeg = (Math.atan2(adjEnd.y - ctrl.y, adjEnd.x - ctrl.x) * 180) / Math.PI;
  const startAngleDeg = (Math.atan2(ctrl.y - adjStart.y, ctrl.x - adjStart.x) * 180) / Math.PI;
  return {
    pathD,
    start: adjStart,
    end: adjEnd,
    labelPos,
    endAngleDeg,
    startAngleDeg,
    controlPoint: ctrl,
  };
}

/**
 * Computes full bounding box across all blocks, groups, bend points, and labels.
 */
export function computeDocumentBounds(
  doc: BlocDocument,
  onlyBlockIds?: Set<string>,
  margin = 48
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  const blocks = onlyBlockIds ? doc.blocks.filter((b) => onlyBlockIds.has(b.id)) : doc.blocks;
  if (blocks.length === 0) {
    return { minX: 0, minY: 0, maxX: 640, maxY: 360, width: 640, height: 360 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const b of blocks) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (!onlyBlockIds) {
    for (const g of doc.groups) {
      minX = Math.min(minX, g.x);
      minY = Math.min(minY, g.y);
      maxX = Math.max(maxX, g.x + g.width);
      maxY = Math.max(maxY, g.y + g.height);
    }
  }
  for (const e of doc.edges) {
    if (onlyBlockIds && (!onlyBlockIds.has(e.source) || !onlyBlockIds.has(e.target))) continue;
    for (const p of e.bendPoints || []) {
      minX = Math.min(minX, p.x - 16);
      minY = Math.min(minY, p.y - 16);
      maxX = Math.max(maxX, p.x + 16);
      maxY = Math.max(maxY, p.y + 16);
    }
  }
  minX -= margin;
  minY -= margin;
  maxX += margin;
  maxY += margin;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(200, maxX - minX),
    height: Math.max(140, maxY - minY),
  };
}

function escapeXml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a lightweight, theme-friendly inline SVG thumbnail for Charts library cards
 * and Note inline preview cards (zero external resources, pure vector paths).
 */
export function renderBlocThumbnailSvg(doc: BlocDocument, width = 320, height = 180): string {
  if (doc.blocks.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="none"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle" dominant-baseline="middle" fill="currentColor" opacity="0.45" font-family="system-ui,sans-serif" font-size="12">Blank chart</text></svg>`;
  }

  const bounds = computeDocumentBounds(doc, undefined, 28);
  const blockMap = new Map(doc.blocks.map((b) => [b.id, b]));
  const pairCounts = new Map<string, number>();
  const pairSeen = new Map<string, number>();
  const directedSet = new Set<string>();
  for (const e of doc.edges) {
    const k = `${e.source}->${e.target}`;
    pairCounts.set(k, (pairCounts.get(k) || 0) + 1);
    directedSet.add(k);
  }

  const slots = assignEdgeGeometrySlots(doc.edges);
  const edgeSvgs: string[] = [];
  for (const e of doc.edges.slice(0, 400)) {
    const s = blockMap.get(e.source);
    const t = blockMap.get(e.target);
    if (!s || !t) continue;
    const slot = slots.get(e.id);
    const geom = computeEdgeGeometry(e, s, t, slot);
    const style = resolveEdgeStrokeStyle(e);
    const stroke = e.color || '#64748b';
    const dash = style.strokeDasharray ? ` stroke-dasharray="${style.strokeDasharray}" stroke-linecap="${style.strokeLinecap}"` : '';
    const mEnd = style.hasEndArrow ? ' marker-end="url(#bloc-thumb-arr)"' : '';
    const mStart = style.hasStartArrow ? ' marker-start="url(#bloc-thumb-arr)"' : '';
    edgeSvgs.push(
      `<path d="${geom.pathD}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${style.effectiveWidth}"${dash}${mStart}${mEnd} />`
    );
  }

  const blockSvgs: string[] = [];
  for (const b of doc.blocks.slice(0, 250)) {
    const fill = b.color || '#2563EB';
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    let shapeEl = '';
    if (b.shape === 'circle' || b.shape === 'sum' || b.shape === 'branch') {
      shapeEl = `<ellipse cx="${cx}" cy="${cy}" rx="${b.width / 2}" ry="${b.height / 2}" fill="${escapeXml(fill)}" fill-opacity="0.22" stroke="${escapeXml(fill)}" stroke-width="2" />`;
    } else if (b.shape === 'decision') {
      const pts = `${cx},${b.y} ${b.x + b.width},${cy} ${cx},${b.y + b.height} ${b.x},${cy}`;
      shapeEl = `<polygon points="${pts}" fill="${escapeXml(fill)}" fill-opacity="0.22" stroke="${escapeXml(fill)}" stroke-width="2" />`;
    } else {
      const rx = b.shape === 'rounded' ? 12 : 3;
      shapeEl = `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${rx}" fill="${escapeXml(fill)}" fill-opacity="0.2" stroke="${escapeXml(fill)}" stroke-width="2" />`;
    }
    const label = escapeXml((b.title || (b.shape === 'sum' ? 'Σ' : '')).slice(0, 26));
    blockSvgs.push(
      `${shapeEl}<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" fill="currentColor" font-family="system-ui,sans-serif" font-size="13" font-weight="600">${label}</text>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"><defs><marker id="bloc-thumb-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/></marker></defs>${edgeSvgs.join('')}${blockSvgs.join('')}</svg>`;
}

/**
 * Non-destructive planar projection for "Flat Network" mode inside the 3D/Network Space.
 */
export function computeFlatNetworkPositions(
  blocks: readonly BlocBlock[],
  pos3Map: Map<string, BlocPosition3D>
): Map<string, BlocPosition3D> {
  const flat = new Map<string, BlocPosition3D>();
  for (const b of blocks) {
    const p = pos3Map.get(b.id) || { x: 0, y: 0, z: 0, pinned: false };
    flat.set(b.id, { x: p.x, y: p.y, z: 0, pinned: p.pinned });
  }
  return flat;
}

export interface GuidedPresentationBuildResult {
  steps: BlocPresentationStep[];
  branchPoints: Array<{ blockId: string; choices: Array<{ edgeId: string; targetId: string; importance: BlocEdgeImportance; label: string }> }>;
  cycleEdgesDetected: string[];
  warnings: string[];
}

/**
 * Deterministic Guided Flow sequence builder:
 * Prioritizes Level 3 (Primary) outgoing arrows before Level 2 before Level 1,
 * tie-breaks deterministically by peer title/ID, honors saved branchChoices,
 * detects cycles without infinite loops, and optionally interleaves arrow steps.
 */
export function buildGuidedPresentationSequence(
  doc: BlocDocument,
  opts?: {
    startBlockId?: string | null;
    endBlockId?: string | null;
    branchChoices?: Record<string, string>;
    filter?: BlocImportanceFilter;
    includeArrowSteps?: boolean;
  }
): GuidedPresentationBuildResult {
  const blocks = doc.blocks;
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const { visibleEdges } = filterEdgesByImportance(doc.edges, opts?.filter || 'all');

  if (blocks.length === 0) {
    return { steps: [], branchPoints: [], cycleEdgesDetected: [], warnings: [] };
  }

  // Choose deterministic root: explicit startBlockId -> zero-in-degree block with highest Primary outgoing -> first block
  const inCount = new Map<string, number>();
  const outgoingMap = new Map<string, Array<{ edge: BlocEdge; peerId: string }>>();
  for (const b of blocks) {
    inCount.set(b.id, 0);
    outgoingMap.set(b.id, []);
  }
  for (const e of visibleEdges) {
    if (!blockMap.has(e.source) || !blockMap.has(e.target) || e.source === e.target) continue;
    const dir = resolveEdgeDirection(e);
    if (dir === 'none') continue;
    outgoingMap.get(e.source)!.push({ edge: e, peerId: e.target });
    inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
    if (dir === 'bidirectional') {
      outgoingMap.get(e.target)!.push({ edge: e, peerId: e.source });
      inCount.set(e.source, (inCount.get(e.source) || 0) + 1);
    }
  }

  // Sort each block's outgoing choices: Primary (3) > Important (2) > Supporting (1), then preferred branchChoice, then title/id
  const branchPoints: GuidedPresentationBuildResult['branchPoints'] = [];
  for (const b of blocks) {
    const raw = outgoingMap.get(b.id) || [];
    const chosenTarget = opts?.branchChoices?.[b.id];
    raw.sort((a, bItem) => {
      if (chosenTarget) {
        if (a.peerId === chosenTarget && bItem.peerId !== chosenTarget) return -1;
        if (bItem.peerId === chosenTarget && a.peerId !== chosenTarget) return 1;
      }
      const impDiff = getEdgeImportance(bItem.edge) - getEdgeImportance(a.edge);
      if (impDiff !== 0) return impDiff;
      const tA = (blockMap.get(a.peerId)?.title || a.peerId).toLowerCase();
      const tB = (blockMap.get(bItem.peerId)?.title || bItem.peerId).toLowerCase();
      if (tA !== tB) return tA < tB ? -1 : 1;
      return a.edge.id < bItem.edge.id ? -1 : 1;
    });
    if (raw.length > 1) {
      branchPoints.push({
        blockId: b.id,
        choices: raw.map((c) => ({
          edgeId: c.edge.id,
          targetId: c.peerId,
          importance: getEdgeImportance(c.edge),
          label: c.edge.label || blockMap.get(c.peerId)?.title || c.peerId,
        })),
      });
    }
  }

  let rootId = opts?.startBlockId && blockMap.has(opts.startBlockId) ? opts.startBlockId : '';
  if (!rootId) {
    const roots = blocks.filter((b) => (inCount.get(b.id) || 0) === 0);
    const candidatePool = roots.length > 0 ? roots : blocks;
    candidatePool.sort((a, b) => {
      const topA = (outgoingMap.get(a.id) || []).reduce((m, x) => Math.max(m, getEdgeImportance(x.edge)), 0);
      const topB = (outgoingMap.get(b.id) || []).reduce((m, x) => Math.max(m, getEdgeImportance(x.edge)), 0);
      if (topB !== topA) return topB - topA;
      return (outgoingMap.get(b.id)?.length || 0) - (outgoingMap.get(a.id)?.length || 0);
    });
    rootId = candidatePool[0].id;
  }

  const visited = new Set<string>();
  const steps: BlocPresentationStep[] = [];
  const cycleEdgesDetected: string[] = [];
  const warnings: string[] = [];
  const includeArrows = Boolean(opts?.includeArrowSteps);

  const pushBlockStep = (blockId: string, viaEdge?: BlocEdge) => {
    if (viaEdge && includeArrows) {
      steps.push({
        id: `step-edge-${viaEdge.id}-${steps.length}`,
        kind: 'edge',
        targetId: viaEdge.id,
        showDescription: true,
        showEquations: true,
        showImages: true,
        showLabels: true,
        showLinks: true,
      });
    }
    steps.push({
      id: `step-blk-${blockId}-${steps.length}`,
      kind: 'block',
      targetId: blockId,
      showDescription: true,
      showEquations: true,
      showImages: true,
      showLabels: true,
      showLinks: true,
    });
  };

  let reachedEnd = false;
  const walk = (currId: string, viaEdge?: BlocEdge) => {
    if (reachedEnd || visited.has(currId)) return;
    visited.add(currId);
    pushBlockStep(currId, viaEdge);
    if (opts?.endBlockId && currId === opts.endBlockId) {
      reachedEnd = true;
      return;
    }
    for (const next of outgoingMap.get(currId) || []) {
      if (visited.has(next.peerId)) {
        cycleEdgesDetected.push(next.edge.id);
        continue;
      }
      walk(next.peerId, next.edge);
      if (reachedEnd) return;
    }
  };

  walk(rootId);

  // Append any disconnected / remaining components deterministically if no explicit endBlockId stopped the walk
  if (!opts?.endBlockId) {
    for (const b of blocks) {
      if (!visited.has(b.id)) {
        walk(b.id);
      }
    }
  }

  if (cycleEdgesDetected.length > 0) {
    warnings.push(
      `Detected ${cycleEdgesDetected.length} feedback/cycle connection${cycleEdgesDetected.length > 1 ? 's' : ''}; each node is visited once to prevent infinite loops.`
    );
  }

  return { steps, branchPoints, cycleEdgesDetected, warnings };
}

/* =========================================================================
 * V3 Advanced 3D Space Pure Algorithms (Zero DOM / Three.js Dependencies)
 * ========================================================================= */

/**
 * Authoritative V3 compact matte dot radius formula:
 * r_base = 6 + 4 * sqrt(k) (or log / capped option for dense graphs).
 * Actual rendered radius = clamp(scaleFactor, 0.20, 1.00) * r_base.
 * Default scaleFactor = 0.40 (isolated k=0 -> 2.4u, k=1 -> 4.0u, k=4 -> 5.6u, k=9 -> 7.2u).
 */
export function computeCompactNodeRadius(
  count: number,
  scaleFactor = DEFAULT_BLOC_NODE_SCALE_3D,
  mode: BlocSizeMode3D = 'unique_neighbors',
  scalingMode: BlocScalingMode3D = 'sqrt'
): number {
  const safeScale = clampStyleNum(scaleFactor, MIN_BLOC_NODE_SCALE_3D, MAX_BLOC_NODE_SCALE_3D, DEFAULT_BLOC_NODE_SCALE_3D);
  let rBase = 10;
  if (mode !== 'uniform') {
    const k = Math.max(0, Number.isFinite(count) ? count : 0);
    if (scalingMode === 'log') {
      rBase = 6 + 5.2 * Math.log2(1 + k);
    } else if (scalingMode === 'capped') {
      rBase = Math.min(20, 6 + 4 * Math.sqrt(k));
    } else {
      rBase = 6 + 4 * Math.sqrt(k);
    }
  }
  return Number((rBase * safeScale).toFixed(3));
}

export interface BlocAppearancePresetSpec {
  id: BlocAppearancePreset3D;
  label: string;
  description: string;
  patch: Partial<BlocGraphSettings>;
}

export const BLOC_APPEARANCE_PRESET_SPECS: Record<BlocAppearancePreset3D, BlocAppearancePresetSpec> = {
  clean_network: {
    id: 'clean_network',
    label: 'Clean Network',
    description: 'Compact flat matte dots, dark/light theme background, zero glare or floor clutter.',
    patch: {
      appearancePreset3D: 'clean_network',
      nodeMaterialMode3D: 'matte_flat',
      nodeScaleFactor3D: DEFAULT_BLOC_NODE_SCALE_3D,
      gridVisible: false,
      axesVisible: false,
      showArrowLabels3D: false,
      dimmingStrength: 0.45,
      labelMode3D: 'nearby',
    },
  },
  dimensional: {
    id: 'dimensional',
    label: 'Dimensional',
    description: 'Subtle soft diffuse shading (zero specular shine) for easier spatial depth reading.',
    patch: {
      appearancePreset3D: 'dimensional',
      nodeMaterialMode3D: 'matte_lit',
      nodeScaleFactor3D: 0.48,
      gridVisible: false,
      axesVisible: false,
      dimmingStrength: 0.5,
      labelMode3D: 'nearby',
    },
  },
  technical: {
    id: 'technical',
    label: 'Technical',
    description: 'Crisp matte engineering schematic with subtle reference grid, axes, and arrow labels.',
    patch: {
      appearancePreset3D: 'technical',
      nodeMaterialMode3D: 'matte_flat',
      nodeScaleFactor3D: 0.42,
      gridVisible: true,
      axesVisible: true,
      showArrowLabels3D: true,
      dimmingStrength: 0.55,
      labelMode3D: 'always',
    },
  },
  presentation: {
    id: 'presentation',
    label: 'Presentation',
    description: 'Clean calm stage with soft matte nodes, stronger context dimming, and clear labels.',
    patch: {
      appearancePreset3D: 'presentation',
      nodeMaterialMode3D: 'matte_lit',
      nodeScaleFactor3D: 0.5,
      gridVisible: false,
      axesVisible: false,
      showArrowLabels3D: false,
      dimmingStrength: 0.68,
      labelMode3D: 'nearby',
    },
  },
};

export function getAppearancePresetOverrides(preset: BlocAppearancePreset3D): Partial<BlocGraphSettings> {
  return { ...(BLOC_APPEARANCE_PRESET_SPECS[preset]?.patch || BLOC_APPEARANCE_PRESET_SPECS.clean_network.patch) };
}

export function applySmallMatteNodesPreset(settings: BlocGraphSettings): BlocGraphSettings {
  return {
    ...settings,
    appearancePreset3D: 'clean_network',
    nodeMaterialMode3D: 'matte_flat',
    nodeScaleFactor3D: DEFAULT_BLOC_NODE_SCALE_3D,
    nodeSizeMultiplier: 1,
    hasExplicitNodeSize: false,
    gridVisible: false,
    axesVisible: false,
  };
}

/**
 * Arrow color scheme lookup (visual-only, never mutates saved edge colors).
 */
export function resolveArrowColorForScheme(
  edge: BlocEdge,
  scheme: BlocArrowColorScheme3D,
  sourceBlock: BlocBlock | undefined,
  groupColorMap: Map<string, string>,
  fallbackColor: string
): string {
  if (scheme === 'importance') {
    const imp = getEdgeImportance(edge);
    if (imp === 3) return '#2563eb';
    if (imp === 2) return '#64748b';
    return '#94a3b8';
  }
  if (scheme === 'relationship') {
    switch (edge.relationship) {
      case 'signal':
        return '#2563eb';
      case 'control':
        return '#7c3aed';
      case 'feedback':
        return '#d97706';
      case 'dependency':
        return '#0d9488';
      case 'reference':
        return '#64748b';
      case 'power':
        return '#dc2626';
      default:
        return edge.color || fallbackColor;
    }
  }
  if (scheme === 'source_group' && sourceBlock?.groupId) {
    return groupColorMap.get(sourceBlock.groupId) || sourceBlock.color || edge.color || fallbackColor;
  }
  return edge.color || fallbackColor;
}

/**
 * Radial / Hub 3D layout: places an anchor node (selected or highest unique-neighbor degree)
 * at origin and arranges reachable nodes into concentric hop shells, with subtle vertical separation.
 * Respects pinned positions and never mutates 2D coordinates.
 */
export function computeRadialLayout3D(
  doc: BlocDocument,
  anchorBlockId?: string | null,
  opts?: { preservePinned?: boolean; currentPositions?: Map<string, BlocPosition3D>; ringSpacing?: number }
): { positions: Map<string, BlocPosition3D>; anchorId: string | null } {
  const positions = new Map<string, BlocPosition3D>();
  if (doc.blocks.length === 0) return { positions, anchorId: null };

  const blockMap = new Map(doc.blocks.map((b) => [b.id, b]));
  const metrics = computeBlockMetrics(doc.blocks, doc.edges, 'unique_neighbors');

  let anchorId = anchorBlockId && blockMap.has(anchorBlockId) ? anchorBlockId : '';
  if (!anchorId) {
    const sorted = [...doc.blocks].sort((a, b) => {
      const da = metrics.get(a.id)?.uniqueNeighborCount || 0;
      const db = metrics.get(b.id)?.uniqueNeighborCount || 0;
      if (db !== da) return db - da;
      return a.id < b.id ? -1 : 1;
    });
    anchorId = sorted[0].id;
  }

  // Undirected hop distance via BFS so reciprocal/reference edges sit nicely around the hub
  const adj = new Map<string, Set<string>>();
  for (const b of doc.blocks) adj.set(b.id, new Set());
  for (const e of doc.edges) {
    if (!blockMap.has(e.source) || !blockMap.has(e.target) || e.source === e.target) continue;
    adj.get(e.source)!.add(e.target);
    adj.get(e.target)!.add(e.source);
  }

  const hopMap = new Map<string, number>();
  hopMap.set(anchorId, 0);
  const queue: string[] = [anchorId];
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const h = hopMap.get(curr) || 0;
    for (const next of adj.get(curr) || []) {
      if (!hopMap.has(next)) {
        hopMap.set(next, h + 1);
        queue.push(next);
      }
    }
  }

  const maxReachedHop = Array.from(hopMap.values()).reduce((m, v) => Math.max(m, v), 0);
  for (const b of doc.blocks) {
    if (!hopMap.has(b.id)) hopMap.set(b.id, maxReachedHop + 1);
  }

  const rings = new Map<number, BlocBlock[]>();
  for (const b of doc.blocks) {
    const h = hopMap.get(b.id) || 0;
    const arr = rings.get(h) || [];
    arr.push(b);
    rings.set(h, arr);
  }

  const ringSpacing = opts?.ringSpacing ?? 64;
  for (const [hop, list] of rings.entries()) {
    if (hop === 0) {
      const b = list[0];
      const existing = opts?.currentPositions?.get(b.id) || b.position3D;
      if (opts?.preservePinned && existing?.pinned) {
        positions.set(b.id, { ...existing });
      } else {
        positions.set(b.id, { x: 0, y: 0, z: 0, pinned: Boolean(existing?.pinned) });
      }
      continue;
    }
    const r = hop * ringSpacing;
    list.sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id));
    list.forEach((b, idx) => {
      const existing = opts?.currentPositions?.get(b.id) || b.position3D;
      if (opts?.preservePinned && existing?.pinned) {
        positions.set(b.id, { ...existing });
        return;
      }
      const angle = (2 * Math.PI * idx) / list.length;
      const yWave = list.length > 6 ? Math.sin(angle * 2) * 18 : ((idx % 2) * 2 - 1) * 8;
      positions.set(b.id, {
        x: Number((Math.cos(angle) * r).toFixed(2)),
        y: Number(yWave.toFixed(2)),
        z: Number((Math.sin(angle) * r).toFixed(2)),
        pinned: Boolean(existing?.pinned),
      });
    });
  }

  return { positions, anchorId };
}

/**
 * Cycle-safe Hierarchical 3D Layout using Tarjan's Strongly Connected Components (SCC).
 * Condenses feedback cycles into super-nodes for topological layering, reports detected cycles,
 * and never loops infinitely or loses nodes. Respects pinned positions.
 */
export function computeHierarchicalLayout3D(
  doc: BlocDocument,
  opts?: { preservePinned?: boolean; currentPositions?: Map<string, BlocPosition3D>; layerSpacing?: number; nodeSpacing?: number }
): { positions: Map<string, BlocPosition3D>; cycles: string[][]; layerCount: number } {
  const positions = new Map<string, BlocPosition3D>();
  if (doc.blocks.length === 0) return { positions, cycles: [], layerCount: 0 };

  const blockIds = doc.blocks.map((b) => b.id);
  const blockMap = new Map(doc.blocks.map((b) => [b.id, b]));
  const adj = new Map<string, string[]>();
  for (const id of blockIds) adj.set(id, []);
  for (const e of doc.edges) {
    if (!blockMap.has(e.source) || !blockMap.has(e.target) || e.source === e.target) continue;
    const dir = resolveEdgeDirection(e);
    if (dir === 'none') continue;
    adj.get(e.source)!.push(e.target);
    if (dir === 'bidirectional') adj.get(e.target)!.push(e.source);
  }

  // Tarjan SCC
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sccs: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, nextIndex);
    lowlink.set(v, nextIndex);
    nextIndex++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w = '';
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      sccs.push(comp);
    }
  };

  for (const id of blockIds) {
    if (!indices.has(id)) strongConnect(id);
  }

  const cycles = sccs.filter((c) => c.length > 1);
  const sccOf = new Map<string, number>();
  sccs.forEach((comp, idx) => comp.forEach((id) => sccOf.set(id, idx)));

  // Condensed DAG
  const dagAdj = new Map<number, Set<number>>();
  const inDeg = new Map<number, number>();
  for (let i = 0; i < sccs.length; i++) {
    dagAdj.set(i, new Set());
    inDeg.set(i, 0);
  }
  for (const [u, outs] of adj.entries()) {
    const cu = sccOf.get(u)!;
    for (const v of outs) {
      const cv = sccOf.get(v)!;
      if (cu !== cv && !dagAdj.get(cu)!.has(cv)) {
        dagAdj.get(cu)!.add(cv);
        inDeg.set(cv, (inDeg.get(cv) || 0) + 1);
      }
    }
  }

  // Longest-path layering on DAG (Kahn's order)
  const layerOfScc = new Map<number, number>();
  const q: number[] = [];
  for (let i = 0; i < sccs.length; i++) {
    if ((inDeg.get(i) || 0) === 0) {
      layerOfScc.set(i, 0);
      q.push(i);
    }
  }
  let head = 0;
  while (head < q.length) {
    const cu = q[head++];
    const lu = layerOfScc.get(cu) || 0;
    for (const cv of dagAdj.get(cu) || []) {
      layerOfScc.set(cv, Math.max(layerOfScc.get(cv) || 0, lu + 1));
      const nextDeg = (inDeg.get(cv) || 1) - 1;
      inDeg.set(cv, nextDeg);
      if (nextDeg === 0) q.push(cv);
    }
  }

  const buckets = new Map<number, BlocBlock[]>();
  let maxLayer = 0;
  for (const b of doc.blocks) {
    const l = layerOfScc.get(sccOf.get(b.id)!) || 0;
    maxLayer = Math.max(maxLayer, l);
    const arr = buckets.get(l) || [];
    arr.push(b);
    buckets.set(l, arr);
  }

  const layerSpacing = opts?.layerSpacing ?? 64;
  const nodeSpacing = opts?.nodeSpacing ?? 46;
  const xCenterOffset = (maxLayer * layerSpacing) / 2;

  for (const [layer, list] of buckets.entries()) {
    list.sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id));
    const cols = Math.max(1, Math.ceil(Math.sqrt(list.length)));
    const rows = Math.ceil(list.length / cols);
    list.forEach((b, idx) => {
      const existing = opts?.currentPositions?.get(b.id) || b.position3D;
      if (opts?.preservePinned && existing?.pinned) {
        positions.set(b.id, { ...existing });
        return;
      }
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const x = layer * layerSpacing - xCenterOffset;
      const y = (rows - 1) * nodeSpacing * 0.5 - r * nodeSpacing;
      const z = (c - (cols - 1) / 2) * nodeSpacing;
      positions.set(b.id, {
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        z: Number(z.toFixed(2)),
        pinned: Boolean(existing?.pinned),
      });
    });
  }

  return { positions, cycles, layerCount: maxLayer + 1 };
}

export interface BlocClusterRegion3D {
  clusterId: string;
  label: string;
  color: string;
  blockIds: string[];
  center: { x: number; y: number; z: number };
  radius: number;
}

/**
 * Group Clusters 3D layout: clusters nodes by explicit groupId or first tag,
 * keeping unclustered nodes in a neat perimeter region. Returns hull metadata for translucent contours.
 */
export function computeGroupClustersLayout3D(
  doc: BlocDocument,
  groupBy: 'group' | 'tag' = 'group',
  opts?: { preservePinned?: boolean; currentPositions?: Map<string, BlocPosition3D>; clusterSpread?: number }
): { positions: Map<string, BlocPosition3D>; clusters: BlocClusterRegion3D[] } {
  const positions = new Map<string, BlocPosition3D>();
  const clusters: BlocClusterRegion3D[] = [];
  if (doc.blocks.length === 0) return { positions, clusters };

  const groupMap = new Map(doc.groups.map((g) => [g.id, g]));
  const palette = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#dc2626', '#059669', '#0284c7', '#be185d'];
  const bucketMap = new Map<string, { label: string; color: string; blocks: BlocBlock[] }>();

  for (const b of doc.blocks) {
    let key = '__unclustered__';
    let label = 'Unclustered';
    let color = '#64748b';
    if (groupBy === 'group' && b.groupId && groupMap.has(b.groupId)) {
      const grp = groupMap.get(b.groupId)!;
      key = `grp:${grp.id}`;
      label = grp.title || 'Group';
      color = grp.color || palette[bucketMap.size % palette.length];
    } else if (groupBy === 'tag' && b.tags && b.tags.length > 0) {
      const tag = b.tags[0];
      key = `tag:${tag.toLowerCase()}`;
      label = tag;
      color = palette[bucketMap.size % palette.length];
    }
    const bucket = bucketMap.get(key) || { label, color, blocks: [] };
    bucket.blocks.push(b);
    bucketMap.set(key, bucket);
  }

  const entries = Array.from(bucketMap.entries());
  const clusterCount = entries.length;
  const clusterOrbit = clusterCount <= 1 ? 0 : Math.max(opts?.clusterSpread ?? 95, clusterCount * 24);

  entries.forEach(([clusterId, bucket], cIdx) => {
    const isUnclustered = clusterId === '__unclustered__';
    const angle = (2 * Math.PI * cIdx) / Math.max(1, clusterCount);
    const cx = clusterCount <= 1 ? 0 : Math.cos(angle) * clusterOrbit;
    const cy = isUnclustered && clusterCount > 1 ? -24 : ((cIdx % 3) - 1) * 18;
    const cz = clusterCount <= 1 ? 0 : Math.sin(angle) * clusterOrbit;

    // Distribute members in a Fibonacci-like sphere shell around cluster center
    const count = bucket.blocks.length;
    const innerR = count <= 1 ? 0 : 20 + Math.sqrt(count) * 14;
    let maxDist = 14;

    bucket.blocks.forEach((b, idx) => {
      const existing = opts?.currentPositions?.get(b.id) || b.position3D;
      if (opts?.preservePinned && existing?.pinned) {
        positions.set(b.id, { ...existing });
        maxDist = Math.max(maxDist, Math.hypot(existing.x - cx, existing.y - cy, existing.z - cz));
        return;
      }
      if (count === 1) {
        positions.set(b.id, { x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), z: Number(cz.toFixed(2)), pinned: false });
        return;
      }
      const phi = Math.acos(1 - (2 * (idx + 0.5)) / count);
      const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
      const x = cx + innerR * Math.sin(phi) * Math.cos(theta);
      const y = cy + innerR * Math.cos(phi) * 0.72;
      const z = cz + innerR * Math.sin(phi) * Math.sin(theta);
      positions.set(b.id, {
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        z: Number(z.toFixed(2)),
        pinned: Boolean(existing?.pinned),
      });
      maxDist = Math.max(maxDist, Math.hypot(x - cx, y - cy, z - cz));
    });

    clusters.push({
      clusterId,
      label: bucket.label,
      color: bucket.color,
      blockIds: bucket.blocks.map((b) => b.id),
      center: { x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), z: Number(cz.toFixed(2)) },
      radius: Number((maxDist + 14).toFixed(2)),
    });
  });

  return { positions, clusters };
}

export interface BlocTracedPath {
  blockIds: string[];
  edgeIds: string[];
  hopCount: number;
  weightScore: number;
}

export interface BlocTracePathResult {
  found: boolean;
  mode: 'shortest' | 'importance_weighted';
  primary: BlocTracedPath | null;
  alternates: BlocTracedPath[];
  reason?: string;
}

/**
 * Enhanced directed path tracer:
 * - shortest: cycle-safe BFS by hop count
 * - importance_weighted: Dijkstra where edge cost = 4 - importance (Primary=1, Important=2, Supporting=3)
 * Returns primary path plus up to `maxAlternates` distinct edge-penalized alternate paths.
 */
export function traceDirectedPath(
  blocks: readonly BlocBlock[],
  edges: readonly BlocEdge[],
  sourceId: string,
  targetId: string,
  opts?: { preferImportant?: boolean; maxAlternates?: number }
): BlocTracePathResult {
  const mode = opts?.preferImportant ? 'importance_weighted' : 'shortest';
  if (!sourceId || !targetId) {
    return { found: false, mode, primary: null, alternates: [], reason: 'Select both a source and destination node.' };
  }
  const valid = new Set(blocks.map((b) => b.id));
  if (!valid.has(sourceId) || !valid.has(targetId)) {
    return { found: false, mode, primary: null, alternates: [], reason: 'Source or target node does not exist.' };
  }
  if (sourceId === targetId) {
    return {
      found: true,
      mode,
      primary: { blockIds: [sourceId], edgeIds: [], hopCount: 0, weightScore: 0 },
      alternates: [],
    };
  }

  const adj = new Map<string, Array<{ nextId: string; edgeId: string; baseCost: number; importance: number }>>();
  for (const e of edges) {
    if (!valid.has(e.source) || !valid.has(e.target) || e.source === e.target) continue;
    const dir = resolveEdgeDirection(e);
    if (dir === 'none') continue;
    const imp = getEdgeImportance(e);
    const baseCost = opts?.preferImportant ? 4 - imp : 1;
    const fwd = adj.get(e.source) || [];
    fwd.push({ nextId: e.target, edgeId: e.id, baseCost, importance: imp });
    adj.set(e.source, fwd);
    if (dir === 'bidirectional') {
      const rev = adj.get(e.target) || [];
      rev.push({ nextId: e.source, edgeId: e.id, baseCost, importance: imp });
      adj.set(e.target, rev);
    }
  }

  const runDijkstra = (penalizedEdges: Set<string>): BlocTracedPath | null => {
    const dist = new Map<string, number>();
    const prev = new Map<string, { from: string; edgeId: string; imp: number }>();
    const settled = new Set<string>();
    dist.set(sourceId, 0);

    while (true) {
      let bestId: string | null = null;
      let bestD = Infinity;
      for (const [id, d] of dist.entries()) {
        if (!settled.has(id) && d < bestD) {
          bestD = d;
          bestId = id;
        }
      }
      if (!bestId) break;
      if (bestId === targetId) break;
      settled.add(bestId);

      for (const step of adj.get(bestId) || []) {
        if (settled.has(step.nextId)) continue;
        const alt = bestD + step.baseCost + (penalizedEdges.has(step.edgeId) ? 50 : 0);
        if (alt < (dist.get(step.nextId) ?? Infinity)) {
          dist.set(step.nextId, alt);
          prev.set(step.nextId, { from: bestId, edgeId: step.edgeId, imp: step.importance });
        }
      }
    }

    if (!prev.has(targetId)) return null;
    const blockIds: string[] = [targetId];
    const edgeIds: string[] = [];
    let weightScore = 0;
    let cur = targetId;
    const guard = new Set<string>([targetId]);
    while (cur !== sourceId) {
      const p = prev.get(cur);
      if (!p || guard.has(p.from)) return null;
      guard.add(p.from);
      edgeIds.push(p.edgeId);
      blockIds.push(p.from);
      weightScore += p.imp;
      cur = p.from;
    }
    blockIds.reverse();
    edgeIds.reverse();
    return { blockIds, edgeIds, hopCount: edgeIds.length, weightScore };
  };

  const primary = runDijkstra(new Set());
  if (!primary) {
    return {
      found: false,
      mode,
      primary: null,
      alternates: [],
      reason: 'No directed path exists between the selected nodes.',
    };
  }

  const alternates: BlocTracedPath[] = [];
  const seenSigs = new Set<string>([primary.edgeIds.join('|')]);
  const maxAlts = Math.max(0, Math.min(3, opts?.maxAlternates ?? 2));
  const usedEdges = new Set<string>(primary.edgeIds);

  for (let i = 0; i < maxAlts; i++) {
    const alt = runDijkstra(usedEdges);
    if (!alt) break;
    const sig = alt.edgeIds.join('|');
    if (seenSigs.has(sig)) break;
    seenSigs.add(sig);
    alternates.push(alt);
    alt.edgeIds.forEach((eid) => usedEdges.add(eid));
  }

  return { found: true, mode, primary, alternates };
}

export interface BlocEdgeBundleInfo {
  key: string;
  source: string;
  target: string;
  edgeIds: string[];
  maxImportance: BlocEdgeImportance;
  count: number;
}

/**
 * View-only parallel/bidirectional edge bundling summary for crowded overviews.
 * Never merges or deletes underlying saved edges.
 */
export function computeEdgeBundles3D(edges: readonly BlocEdge[]): {
  bundles: BlocEdgeBundleInfo[];
  edgeToBundleKey: Map<string, string>;
} {
  const map = new Map<string, BlocEdgeBundleInfo>();
  const edgeToBundleKey = new Map<string, string>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    const a = e.source <= e.target ? e.source : e.target;
    const b = e.source <= e.target ? e.target : e.source;
    const key = `${a}<->${b}`;
    const imp = getEdgeImportance(e);
    const existing = map.get(key);
    if (existing) {
      existing.edgeIds.push(e.id);
      existing.count += 1;
      if (imp > existing.maxImportance) existing.maxImportance = imp;
    } else {
      map.set(key, {
        key,
        source: e.source,
        target: e.target,
        edgeIds: [e.id],
        maxImportance: imp,
        count: 1,
      });
    }
    edgeToBundleKey.set(e.id, key);
  }
  return { bundles: Array.from(map.values()), edgeToBundleKey };
}

