import { z } from 'zod';
import {
  BLOC_APPEARANCE_PRESETS_3D,
  BLOC_ARROW_COLOR_SCHEMES_3D,
  BLOC_ARROWHEADS,
  BLOC_COLOR_SCHEMES_3D,
  BLOC_DASH_PATTERN_PRESETS,
  BLOC_EDGE_DIRECTIONS,
  BLOC_EDGE_LINES,
  BLOC_EDGE_RELATIONSHIPS,
  BLOC_EDGE_ROUTES,
  BLOC_IMPORTANCE_FILTERS,
  BLOC_IMPORTANCE_META,
  BLOC_LABEL_MODES_3D,
  BLOC_LAYOUT_TYPES_3D,
  BLOC_NODE_MATERIAL_MODES_3D,
  BLOC_PERFORMANCE_MODES_3D,
  BLOC_PORTS,
  BLOC_PRESENTATION_MODES,
  BLOC_SCALING_MODES_3D,
  BLOC_SHAPES,
  BLOC_SIZE_MODES_3D,
  DEFAULT_BLOC_HEIGHT,
  DEFAULT_BLOC_WIDTH,
  createEmptyBlocDocument,
  normalizeBlocGraphSettings,
  type BlocBlock,
  type BlocDocument,
  type BlocEdge,
  type BlocEdgeDirection,
  type BlocEdgeImportance,
  type BlocEmbeddedAsset,
  type BlocGroup,
} from './blocTypes';
import { computeAutoLayout } from './blocGraph';

/**
 * Single Authoritative Contract for Procurator Bloc Portable Interchange Format (v1).
 * Importer validation, Copy AI Prompt, Format Guide, and known-good sample HTML are all
 * generated directly from this schema and constants so they can never drift.
 */

export const BLOC_PORTABLE_FORMAT = 'procurator-bloc' as const;
export const BLOC_PORTABLE_SCHEMA_VERSION = 1 as const;
export const BLOC_DATA_SCRIPT_ID = 'procurator-bloc-data' as const;

export const BLOC_IMPORT_LIMITS = {
  maxInputBytes: 15 * 1024 * 1024, // 15 MiB total file/paste cap
  maxBlocks: 1000, // supports >= 500 blocks with safe headroom
  maxEdges: 4000, // supports >= 1,000 edges with safe headroom
  maxGroups: 200,
  maxAssets: 100,
  maxAssetBytes: 4 * 1024 * 1024,
  maxTitleLength: 240,
  maxDescriptionLength: 4000,
  maxEdgeLabelLength: 240,
  maxTagsPerItem: 24,
  maxTagLength: 48,
  maxBendPointsPerEdge: 16,
  maxCoordAbs: 1_000_000,
  maxDimension: 10_000,
  maxJsonDepth: 16,
} as const;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_ASSET_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

const finiteCoord = z
  .number()
  .refine((v) => Number.isFinite(v) && Math.abs(v) <= BLOC_IMPORT_LIMITS.maxCoordAbs, {
    message: `Must be a finite number within ±${BLOC_IMPORT_LIMITS.maxCoordAbs}`,
  });

const positiveDimension = z
  .number()
  .refine((v) => Number.isFinite(v) && v > 0 && v <= BLOC_IMPORT_LIMITS.maxDimension, {
    message: `Must be a finite positive number <= ${BLOC_IMPORT_LIMITS.maxDimension}`,
  });

export const PortablePosition3DSchema = z
  .object({
    x: finiteCoord,
    y: finiteCoord,
    z: finiteCoord,
    pinned: z.boolean().optional(),
  })
  .strict();

export const PortableSumSignsSchema = z
  .object({
    top: z.enum(['+', '-', '']).optional(),
    right: z.enum(['+', '-', '']).optional(),
    bottom: z.enum(['+', '-', '']).optional(),
    left: z.enum(['+', '-', '']).optional(),
  })
  .strict();

export const PortableBlockSchema = z.object({
  id: z.string().trim().min(1, 'Block id must be a nonempty string').max(120),
  title: z.string().max(BLOC_IMPORT_LIMITS.maxTitleLength),
  description: z.string().max(BLOC_IMPORT_LIMITS.maxDescriptionLength).optional(),
  shape: z.enum(BLOC_SHAPES).optional().default('rounded'),
  x: finiteCoord,
  y: finiteCoord,
  width: positiveDimension.optional().default(DEFAULT_BLOC_WIDTH),
  height: positiveDimension.optional().default(DEFAULT_BLOC_HEIGHT),
  color: z.string().regex(HEX_COLOR_RE, 'Color must be a 6-digit hex string like #2563EB').optional(),
  borderColor: z.string().regex(HEX_COLOR_RE, 'Border color must be a 6-digit hex string').optional(),
  icon: z.string().max(48).optional(),
  tags: z.array(z.string().trim().min(1).max(BLOC_IMPORT_LIMITS.maxTagLength)).max(BLOC_IMPORT_LIMITS.maxTagsPerItem).optional(),
  latex: z.string().max(2000).optional(),
  assetId: z.string().trim().min(1).max(120).optional(),
  locked: z.boolean().optional(),
  compact: z.boolean().optional(),
  groupId: z.string().trim().min(1).max(120).nullable().optional(),
  subchartRef: z.string().trim().min(1).max(120).nullable().optional(),
  sumSigns: PortableSumSignsSchema.optional(),
  position3D: PortablePosition3DSchema.optional(),
});

export const PortablePoint2DSchema = z.object({
  x: finiteCoord,
  y: finiteCoord,
});

export const PortableEdgeSchema = z.object({
  id: z.string().trim().min(1, 'Edge id must be a nonempty string').max(120),
  source: z.string().trim().min(1, 'Edge source must be a nonempty block id').max(120),
  target: z.string().trim().min(1, 'Edge target must be a nonempty block id').max(120),
  label: z.string().max(BLOC_IMPORT_LIMITS.maxEdgeLabelLength).optional().default(''),
  description: z.string().max(2000).optional(),
  color: z.string().regex(HEX_COLOR_RE, 'Edge color must be a 6-digit hex string').optional(),
  width: z.number().positive().max(12).optional(),
  importance: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  legacyStrokeWidth: z.number().positive().max(12).optional(),
  line: z.enum(BLOC_EDGE_LINES).optional().default('solid'),
  dashPatternPreset: z.enum(BLOC_DASH_PATTERN_PRESETS).optional(),
  dotSize: z.number().min(1).max(12).optional(),
  dashLength: z.number().min(2).max(48).optional(),
  gapLength: z.number().min(2).max(48).optional(),
  route: z.enum(BLOC_EDGE_ROUTES).optional().default('curved'),
  arrowhead: z.enum(BLOC_ARROWHEADS).optional().default('arrow'),
  direction: z.enum(BLOC_EDGE_DIRECTIONS).optional(),
  relationship: z.enum(BLOC_EDGE_RELATIONSHIPS).optional(),
  relationshipLabel: z.string().max(80).optional(),
  sourcePort: z.enum(BLOC_PORTS).optional().default('auto'),
  targetPort: z.enum(BLOC_PORTS).optional().default('auto'),
  bendPoints: z.array(PortablePoint2DSchema).max(BLOC_IMPORT_LIMITS.maxBendPointsPerEdge).optional(),
  curveOffset: z.number().refine((v) => Number.isFinite(v) && Math.abs(v) <= 600).optional(),
});

export const PortablePresentationStepSchema = z.object({
  id: z.string().trim().min(1).max(120),
  kind: z.enum(['block', 'edge']),
  targetId: z.string().trim().min(1).max(120),
  sectionTitle: z.string().max(140).optional(),
  speakerNotes: z.string().max(4000).optional(),
  showDescription: z.boolean().optional(),
  showEquations: z.boolean().optional(),
  showImages: z.boolean().optional(),
  showLabels: z.boolean().optional(),
  showLinks: z.boolean().optional(),
  branchGroup: z.string().max(80).optional(),
});

export const PortablePresentationPlanSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  mode: z.enum(BLOC_PRESENTATION_MODES),
  startBlockId: z.string().trim().min(1).max(120).nullable().optional(),
  endBlockId: z.string().trim().min(1).max(120).nullable().optional(),
  steps: z.array(PortablePresentationStepSchema).max(BLOC_IMPORT_LIMITS.maxBlocks + BLOC_IMPORT_LIMITS.maxEdges),
  branchChoices: z.record(z.string(), z.string()).optional(),
  compareBlockIds: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
  connectionFilter: z.enum(BLOC_IMPORTANCE_FILTERS).optional().default('all'),
  autoplaySeconds: z.number().min(2).max(60).optional(),
  includeArrowSteps: z.boolean().optional(),
});

export const PortableGroupSchema = z.object({
  id: z.string().trim().min(1).max(120),
  title: z.string().min(1).max(BLOC_IMPORT_LIMITS.maxTitleLength),
  color: z.string().regex(HEX_COLOR_RE).optional(),
  x: finiteCoord,
  y: finiteCoord,
  width: positiveDimension,
  height: positiveDimension,
  collapsed: z.boolean().optional(),
});

export const PortableAssetSchema = z.object({
  id: z.string().trim().min(1).max(120),
  mimeType: z.enum(ALLOWED_ASSET_MIMES),
  dataUrl: z.string().min(16),
  width: positiveDimension.optional(),
  height: positiveDimension.optional(),
  alt: z.string().max(240).optional(),
});

export const PortableChartSchema = z.object({
  title: z.string().trim().min(1, 'Chart title must be nonempty').max(BLOC_IMPORT_LIMITS.maxTitleLength),
  description: z.string().max(BLOC_IMPORT_LIMITS.maxDescriptionLength).optional().default(''),
  tags: z.array(z.string().trim().min(1).max(BLOC_IMPORT_LIMITS.maxTagLength)).max(BLOC_IMPORT_LIMITS.maxTagsPerItem).optional().default([]),
  blocks: z.array(PortableBlockSchema).max(BLOC_IMPORT_LIMITS.maxBlocks),
  edges: z.array(PortableEdgeSchema).max(BLOC_IMPORT_LIMITS.maxEdges),
  groups: z.array(PortableGroupSchema).max(BLOC_IMPORT_LIMITS.maxGroups).optional().default([]),
  presentationOrder: z.array(z.string().trim().min(1).max(120)).max(BLOC_IMPORT_LIMITS.maxBlocks).optional().default([]),
  presentationPlans: z.array(PortablePresentationPlanSchema).max(32).optional(),
  activePresentationPlanId: z.string().trim().min(1).max(120).nullable().optional(),
  camera2D: z
    .object({
      x: finiteCoord,
      y: finiteCoord,
      zoom: z.number().refine((v) => Number.isFinite(v) && v >= 0.1 && v <= 4),
    })
    .optional(),
  camera3D: z
    .object({
      position: z.tuple([finiteCoord, finiteCoord, finiteCoord]),
      target: z.tuple([finiteCoord, finiteCoord, finiteCoord]),
    })
    .optional(),
  viewSettings: z
    .object({
      gridSnap: z.boolean().optional(),
      gridSize: z.number().min(5).max(100).optional(),
      showMinimap: z.boolean().optional(),
      compactMode: z.boolean().optional(),
      sizeMode3D: z.enum(BLOC_SIZE_MODES_3D).optional(),
      lowDetail3D: z.boolean().optional(),
    })
    .optional(),
  graphSettings: z
    .object({
      gridVisible: z.boolean().optional(),
      axesVisible: z.boolean().optional(),
      flatNetwork: z.boolean().optional(),
      orthographic3D: z.boolean().optional(),
      nodeSizeMultiplier: z.number().min(0.2).max(2.2).optional(),
      nodeScaleFactor3D: z.number().min(0.2).max(1.0).optional(),
      scalingMode3D: z.enum(BLOC_SCALING_MODES_3D).optional(),
      appearancePreset3D: z.enum(BLOC_APPEARANCE_PRESETS_3D).optional(),
      nodeMaterialMode3D: z.enum(BLOC_NODE_MATERIAL_MODES_3D).optional(),
      activeLayout3D: z.enum(BLOC_LAYOUT_TYPES_3D).optional(),
      arrowColorScheme3D: z.enum(BLOC_ARROW_COLOR_SCHEMES_3D).optional(),
      showDirectionFlow: z.boolean().optional(),
      edgeBundling3D: z.boolean().optional(),
      showClusterHulls3D: z.boolean().optional(),
      sizeLegendVisible: z.boolean().optional(),
      performanceMode3D: z.enum(BLOC_PERFORMANCE_MODES_3D).optional(),
      hasExplicitNodeSize: z.boolean().optional(),
      savedLayouts3D: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            name: z.string().min(1).max(120),
            layoutType: z.enum(BLOC_LAYOUT_TYPES_3D),
            positions: z.record(z.string(), PortablePosition3DSchema),
            createdAt: z.string().max(64).optional(),
          })
        )
        .max(24)
        .optional(),
      cameraBookmarks3D: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            name: z.string().min(1).max(120),
            position: z.tuple([finiteCoord, finiteCoord, finiteCoord]),
            target: z.tuple([finiteCoord, finiteCoord, finiteCoord]),
            orthographic: z.boolean().optional(),
          })
        )
        .max(24)
        .optional(),
      connectionWidthMultiplier: z.number().min(0.5).max(2.5).optional(),
      recalculateFilteredMetrics: z.boolean().optional(),
      labelMode3D: z.enum(BLOC_LABEL_MODES_3D).optional(),
      labelFontSize: z.number().min(9).max(18).optional(),
      labelDensity: z.number().min(8).max(120).optional(),
      showArrowLabels3D: z.boolean().optional(),
      dimmingStrength: z.number().min(0.1).max(0.85).optional(),
      colorScheme3D: z.enum(BLOC_COLOR_SCHEMES_3D).optional(),
      wheelBehavior2D: z.enum(['zoom', 'pan']).optional(),
      defaultEdgeImportance: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
      defaultEdgeLine: z.enum(BLOC_EDGE_LINES).optional(),
      defaultDashPreset: z.enum(BLOC_DASH_PATTERN_PRESETS).optional(),
      reducedMotion: z.boolean().optional(),
      forceParams: z
        .object({
          repulsion: z.number().optional(),
          attraction: z.number().optional(),
          linkDistance: z.number().optional(),
          centerGravity: z.number().optional(),
          collisionPadding: z.number().optional(),
          simulationStrength: z.number().optional(),
          importanceWeighted: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
  assets: z.array(PortableAssetSchema).max(BLOC_IMPORT_LIMITS.maxAssets).optional().default([]),
});

export const PortableBlocPayloadSchema = z.object({
  format: z.literal(BLOC_PORTABLE_FORMAT),
  schemaVersion: z.number().int(),
  chart: PortableChartSchema,
});

export type PortableBlocPayload = z.infer<typeof PortableBlocPayloadSchema>;

export interface BlocImportIssue {
  fieldPath: string;
  message: string;
  offendingValue?: string;
}

export interface BlocImportParseResult {
  ok: boolean;
  sourceKind: 'procurator-bloc-html' | 'procurator-bloc-json' | 'mermaid-fallback' | 'structured-svg-fallback' | 'unsupported_html' | 'invalid';
  title: string;
  description: string;
  tags: string[];
  document: BlocDocument | null;
  blockCount: number;
  edgeCount: number;
  groupCount: number;
  warnings: string[];
  errors: BlocImportIssue[];
  /** True when invalid edge endpoints can be removed if user explicitly confirms repair */
  canRepairInvalidEdges?: boolean;
  invalidEdgeIds?: string[];
  /** True when file is arbitrary HTML with no recoverable graph structure */
  isUnsupportedHtml?: boolean;
  unsupportedReason?: string;
}

const KNOWN_TOP_KEYS = new Set(['format', 'schemaVersion', 'chart']);
const KNOWN_CHART_KEYS = new Set([
  'title',
  'description',
  'tags',
  'blocks',
  'edges',
  'groups',
  'presentationOrder',
  'presentationPlans',
  'activePresentationPlanId',
  'camera2D',
  'camera3D',
  'viewSettings',
  'graphSettings',
  'assets',
]);
const KNOWN_BLOCK_KEYS = new Set([
  'id', 'title', 'description', 'shape', 'x', 'y', 'width', 'height',
  'color', 'borderColor', 'icon', 'tags', 'latex', 'assetId', 'locked',
  'compact', 'groupId', 'subchartRef', 'sumSigns', 'position3D',
]);
const KNOWN_EDGE_KEYS = new Set([
  'id', 'source', 'target', 'label', 'description', 'color', 'width', 'importance',
  'legacyStrokeWidth', 'line', 'dashPatternPreset', 'dotSize', 'dashLength', 'gapLength',
  'route', 'arrowhead', 'direction', 'relationship', 'relationshipLabel',
  'sourcePort', 'targetPort', 'bendPoints', 'curveOffset',
]);

function checkPrototypePollutionAndDepth(val: unknown, depth = 0, path = '$'): BlocImportIssue | null {
  if (depth > BLOC_IMPORT_LIMITS.maxJsonDepth) {
    return { fieldPath: path, message: `JSON nesting exceeds maximum depth (${BLOC_IMPORT_LIMITS.maxJsonDepth}).` };
  }
  if (!val || typeof val !== 'object') return null;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      const err = checkPrototypePollutionAndDepth(val[i], depth + 1, `${path}[${i}]`);
      if (err) return err;
    }
    return null;
  }
  for (const key of Object.keys(val as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return {
        fieldPath: `${path}.${key}`,
        message: 'Disallowed prototype-pollution key detected.',
        offendingValue: key,
      };
    }
    const err = checkPrototypePollutionAndDepth((val as Record<string, unknown>)[key], depth + 1, `${path}.${key}`);
    if (err) return err;
  }
  return null;
}

/**
 * Safely scans raw HTML text WITHOUT executing scripts, parsing active DOM, or fetching resources.
 * Extracts all `<script ... id="procurator-bloc-data" ...>` blocks to detect missing or duplicate elements.
 */
export function extractBlocDataScriptsFromHtml(htmlText: string): Array<{ attrs: string; body: string }> {
  const results: Array<{ attrs: string; body: string }> = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(htmlText)) !== null) {
    const attrs = m[1] || '';
    const idMatch = attrs.match(/\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const idVal = (idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3] ?? '').trim();
    if (idVal === BLOC_DATA_SCRIPT_ID) {
      results.push({ attrs, body: (m[2] || '').trim() });
    }
  }
  return results;
}

function decodeBasicHtmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Deterministic fallback parser for embedded Mermaid flowchart syntax inside HTML (zero execution).
 */
function tryParseEmbeddedMermaidFallback(rawHtml: string): BlocImportParseResult | null {
  const candidates: string[] = [];
  const blockRe = /<(?:pre|code|div)\b[^>]*class\s*=\s*["'][^"']*mermaid[^"']*["'][^>]*>([\s\S]*?)<\/(?:pre|code|div)>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(rawHtml)) !== null) {
    candidates.push(decodeBasicHtmlEntities(m[1].replace(/<[^>]+>/g, '\n')));
  }
  if (candidates.length === 0) {
    const rawFlowRe = /(?:^|\n)\s*(?:flowchart|graph)\s+(?:LR|RL|TD|TB|BT)\b[\s\S]{10,16000}?(?=<\/(?:pre|code|div|script)|$)/i;
    const fm = rawFlowRe.exec(rawHtml);
    if (fm) candidates.push(decodeBasicHtmlEntities(fm[0].replace(/<[^>]+>/g, '\n')));
  }
  if (candidates.length === 0) return null;

  const src = candidates[0];
  const lines = src.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  const dirMatch = lines[0]?.match(/^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)/i);
  if (!dirMatch) return null;

  const blockMap = new Map<string, BlocBlock>();
  const edges: BlocEdge[] = [];

  const ensureNode = (rawToken: string): string | null => {
    const token = rawToken.trim();
    if (!token) return null;
    const nodeRe = /^([A-Za-z0-9_.-]+)(?:\s*(?:\(\(([^)]+)\)\)|\(\[([^\]]+)\]\)|\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\}))?$/;
    const nm = token.match(nodeRe);
    if (!nm) return null;
    const id = nm[1];
    let shape: BlocBlock['shape'] = 'rounded';
    let label = id;
    if (nm[2]) { shape = 'circle'; label = nm[2]; }
    else if (nm[3]) { shape = 'rounded'; label = nm[3]; }
    else if (nm[4]) { shape = 'rectangle'; label = nm[4]; }
    else if (nm[5]) { shape = 'rounded'; label = nm[5]; }
    else if (nm[6]) { shape = 'decision'; label = nm[6]; }
    label = label.replace(/^["']|["']$/g, '').trim() || id;

    if (!blockMap.has(id)) {
      blockMap.set(id, {
        id,
        title: label,
        shape,
        x: 0,
        y: 0,
        width: DEFAULT_BLOC_WIDTH,
        height: DEFAULT_BLOC_HEIGHT,
      });
    } else if (label !== id && blockMap.get(id)!.title === id) {
      blockMap.get(id)!.title = label;
      blockMap.get(id)!.shape = shape;
    }
    return id;
  };

  let edgeIdx = 1;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/;$/, '').trim();
    if (!line || /^(?:subgraph|end|style|classDef|class|linkStyle)\b/i.test(line)) continue;
    const arrowRe = /^(.+?)\s*(-->|-.->|==>|--\s+([^->]+?)\s+-->)\s*(?:\|([^|]+)\|)?\s*(.+)$/;
    const am = line.match(arrowRe);
    if (am) {
      const sId = ensureNode(am[1]);
      const tId = ensureNode(am[5]);
      if (sId && tId) {
        const edgeLabel = (am[4] || am[3] || '').trim();
        edges.push({
          id: `e${edgeIdx++}`,
          source: sId,
          target: tId,
          label: edgeLabel,
          line: am[2].includes('-.') ? 'dashed' : 'solid',
          route: 'curved',
          arrowhead: 'arrow',
        });
      }
    } else {
      ensureNode(line);
    }
  }

  const blocks = Array.from(blockMap.values());
  if (blocks.length === 0) return null;

  const layoutKind = dirMatch[1].toUpperCase() === 'LR' || dirMatch[1].toUpperCase() === 'RL' ? 'horizontal' : 'vertical';
  const laid = computeAutoLayout(blocks, edges, layoutKind);
  blocks.forEach((b) => {
    const p = laid.get(b.id);
    if (p) { b.x = p.x; b.y = p.y; }
  });

  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicHtmlEntities(titleMatch[1]).trim().slice(0, 120) : 'Imported Mermaid Chart';
  const doc = createEmptyBlocDocument();
  doc.blocks = blocks;
  doc.edges = edges;

  return {
    ok: true,
    sourceKind: 'mermaid-fallback',
    title: title || 'Imported Mermaid Chart',
    description: 'Converted from embedded Mermaid flowchart text.',
    tags: ['imported', 'mermaid'],
    document: doc,
    blockCount: blocks.length,
    edgeCount: edges.length,
    groupCount: 0,
    warnings: [
      'No Procurator Bloc data block was found; converted from embedded Mermaid flowchart syntax.',
      'Original visual colors, custom coordinates, and CSS styling could not be recovered and were auto-laid out.',
    ],
    errors: [],
  };
}

/**
 * Deterministic fallback parser for SVG/HTML elements annotated with explicit
 * `data-bloc-id` (or `data-node-id`) and `data-source` / `data-target` attributes.
 */
function tryParseStructuredSvgFallback(rawHtml: string): BlocImportParseResult | null {
  const blocks: BlocBlock[] = [];
  const blockIds = new Set<string>();
  const edges: BlocEdge[] = [];

  const nodeRe = /<([a-z0-9]+)\b([^>]*\bdata-(?:bloc|node)-id\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)>([\s\S]*?)<\/\1>/gi;
  let nm: RegExpExecArray | null;
  let idx = 0;
  while ((nm = nodeRe.exec(rawHtml)) !== null) {
    const attrs = nm[2] || '';
    const id = (nm[3] || nm[4] || '').trim();
    if (!id || blockIds.has(id)) continue;
    blockIds.add(id);
    const titleAttr = attrs.match(/\bdata-title\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const innerText = decodeBasicHtmlEntities((nm[5] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const xAttr = attrs.match(/\b(?:data-x|x)\s*=\s*["'](-?\d+(?:\.\d+)?)["']/i);
    const yAttr = attrs.match(/\b(?:data-y|y)\s*=\s*["'](-?\d+(?:\.\d+)?)["']/i);
    blocks.push({
      id,
      title: decodeBasicHtmlEntities(titleAttr?.[1] || titleAttr?.[2] || innerText || id).slice(0, 180),
      shape: 'rounded',
      x: xAttr ? Number(xAttr[1]) : 80 + (idx % 4) * 220,
      y: yAttr ? Number(yAttr[1]) : 80 + Math.floor(idx / 4) * 140,
      width: DEFAULT_BLOC_WIDTH,
      height: DEFAULT_BLOC_HEIGHT,
    });
    idx += 1;
  }

  if (blocks.length === 0) return null;

  const edgeRe = /<[a-z0-9]+\b([^>]*\bdata-source\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*\bdata-target\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*)/gi;
  let em: RegExpExecArray | null;
  let eIdx = 1;
  while ((em = edgeRe.exec(rawHtml)) !== null) {
    const attrs = em[1] || '';
    const source = (em[2] || em[3] || '').trim();
    const target = (em[4] || em[5] || '').trim();
    if (!blockIds.has(source) || !blockIds.has(target)) continue;
    const lblAttr = attrs.match(/\bdata-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    edges.push({
      id: `e${eIdx++}`,
      source,
      target,
      label: decodeBasicHtmlEntities(lblAttr?.[1] || lblAttr?.[2] || '').trim(),
      route: 'curved',
      arrowhead: 'arrow',
      line: 'solid',
    });
  }

  const doc = createEmptyBlocDocument();
  doc.blocks = blocks;
  doc.edges = edges;
  return {
    ok: true,
    sourceKind: 'structured-svg-fallback',
    title: 'Imported Structured Diagram',
    description: 'Converted from annotated SVG/HTML block and edge attributes.',
    tags: ['imported'],
    document: doc,
    blockCount: blocks.length,
    edgeCount: edges.length,
    groupCount: 0,
    warnings: [
      'No Procurator Bloc data block was found; converted from structured data-bloc-id / data-source / data-target attributes.',
      'Please verify arrow directions and positions before importing.',
    ],
    errors: [],
  };
}

/**
 * Validates and parses untrusted HTML or JSON input strictly according to Portable Bloc Format v1.
 * Never executes scripts, never mutates the database, and reports actionable field paths on errors.
 */
export function parseUntrustedBlocImport(
  rawText: string,
  options?: { repairInvalidEdges?: boolean }
): BlocImportParseResult {
  const input = String(rawText || '');
  const byteLen = new TextEncoder().encode(input).length;
  if (byteLen === 0 || !input.trim()) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [{ fieldPath: '$', message: 'Import content is empty.' }],
    };
  }
  if (byteLen > BLOC_IMPORT_LIMITS.maxInputBytes) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [
        {
          fieldPath: '$',
          message: `Import exceeds the maximum allowed size of ${Math.round(BLOC_IMPORT_LIMITS.maxInputBytes / (1024 * 1024))} MB.`,
          offendingValue: `${byteLen} bytes`,
        },
      ],
    };
  }

  const trimmed = input.trim();
  const looksLikeJson = trimmed.startsWith('{');
  let jsonBody = '';
  let sourceKind: BlocImportParseResult['sourceKind'] = looksLikeJson ? 'procurator-bloc-json' : 'procurator-bloc-html';

  if (looksLikeJson) {
    jsonBody = trimmed;
  } else {
    const scripts = extractBlocDataScriptsFromHtml(input);
    if (scripts.length > 1) {
      return {
        ok: false,
        sourceKind: 'invalid',
        title: '',
        description: '',
        tags: [],
        document: null,
        blockCount: 0,
        edgeCount: 0,
        groupCount: 0,
        warnings: [],
        errors: [
          {
            fieldPath: 'script#procurator-bloc-data',
            message: `Found ${scripts.length} "${BLOC_DATA_SCRIPT_ID}" script elements. A valid Bloc HTML file must contain exactly one.`,
            offendingValue: `${scripts.length} elements`,
          },
        ],
      };
    }

    if (scripts.length === 1) {
      const typeMatch = scripts[0].attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const scriptType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
      if (scriptType !== 'application/json') {
        return {
          ok: false,
          sourceKind: 'invalid',
          title: '',
          description: '',
          tags: [],
          document: null,
          blockCount: 0,
          edgeCount: 0,
          groupCount: 0,
          warnings: [],
          errors: [
            {
              fieldPath: 'script#procurator-bloc-data[type]',
              message: 'Data element must declare type="application/json" so browsers treat it as inert data.',
              offendingValue: scriptType || '(missing)',
            },
          ],
        };
      }
      jsonBody = scripts[0].body;
    } else {
      // No Bloc data script: try explicit deterministic fallbacks (Mermaid or structured attributes)
      const mermaidFallback = tryParseEmbeddedMermaidFallback(input);
      if (mermaidFallback) return mermaidFallback;
      const svgFallback = tryParseStructuredSvgFallback(input);
      if (svgFallback) return svgFallback;

      return {
        ok: false,
        sourceKind: 'unsupported_html',
        title: '',
        description: '',
        tags: [],
        document: null,
        blockCount: 0,
        edgeCount: 0,
        groupCount: 0,
        warnings: [],
        errors: [
          {
            fieldPath: 'script#procurator-bloc-data',
            message:
              'This HTML file does not contain a Procurator Bloc data block (<script id="procurator-bloc-data" type="application/json">) or recognized Mermaid/structured diagram markup.',
          },
        ],
        isUnsupportedHtml: true,
        unsupportedReason:
          'HTML is a general-purpose document format. Arbitrary webpages, raster screenshots, canvas drawings, or JavaScript-generated charts do not contain reliable editable graph data. You can attach this file as a regular reference file or use Copy AI Prompt to regenerate it in the portable Procurator Bloc HTML format.',
      };
    }
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonBody);
  } catch (err) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [
        {
          fieldPath: '$',
          message: `Malformed JSON: ${err instanceof Error ? err.message : 'Unable to parse JSON'}. Ensure strict JSON without comments or trailing commas.`,
        },
      ],
    };
  }

  const securityErr = checkPrototypePollutionAndDepth(parsedRaw);
  if (securityErr) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [securityErr],
    };
  }

  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [{ fieldPath: '$', message: 'Root JSON value must be an object.' }],
    };
  }

  const rootObj = parsedRaw as Record<string, unknown>;
  if (rootObj.format !== BLOC_PORTABLE_FORMAT) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [
        {
          fieldPath: 'format',
          message: `Expected format "${BLOC_PORTABLE_FORMAT}".`,
          offendingValue: String(rootObj.format ?? '(missing)'),
        },
      ],
    };
  }

  const ver = rootObj.schemaVersion;
  if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [
        {
          fieldPath: 'schemaVersion',
          message: `schemaVersion must be integer ${BLOC_PORTABLE_SCHEMA_VERSION}.`,
          offendingValue: String(ver ?? '(missing)'),
        },
      ],
    };
  }
  if (ver > BLOC_PORTABLE_SCHEMA_VERSION) {
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors: [
        {
          fieldPath: 'schemaVersion',
          message: `Unsupported newer Bloc schemaVersion ${ver}. This version of Procurator supports schemaVersion ${BLOC_PORTABLE_SCHEMA_VERSION}. Update Procurator or re-export with schemaVersion ${BLOC_PORTABLE_SCHEMA_VERSION}.`,
          offendingValue: String(ver),
        },
      ],
    };
  }

  const zodRes = PortableBlocPayloadSchema.safeParse(parsedRaw);
  if (!zodRes.success) {
    const errors: BlocImportIssue[] = zodRes.error.issues.slice(0, 20).map((iss) => ({
      fieldPath: iss.path.join('.') || '$',
      message: iss.message,
    }));
    return {
      ok: false,
      sourceKind: 'invalid',
      title: '',
      description: '',
      tags: [],
      document: null,
      blockCount: 0,
      edgeCount: 0,
      groupCount: 0,
      warnings: [],
      errors,
    };
  }

  const payload = zodRes.data;
  const warnings: string[] = [];
  const errors: BlocImportIssue[] = [];

  // Report unsupported optional fields without silently ignoring them
  for (const k of Object.keys(rootObj)) {
    if (!KNOWN_TOP_KEYS.has(k)) warnings.push(`Ignored unsupported top-level field "${k}".`);
  }
  const rawChart = rootObj.chart as Record<string, unknown>;
  for (const k of Object.keys(rawChart)) {
    if (!KNOWN_CHART_KEYS.has(k)) warnings.push(`Ignored unsupported chart field "${k}".`);
  }

  // Unique block ID validation + unsupported field check
  const blockIdSet = new Set<string>();
  const rawBlocks = Array.isArray(rawChart.blocks) ? rawChart.blocks : [];
  payload.chart.blocks.forEach((b, i) => {
    if (blockIdSet.has(b.id)) {
      errors.push({
        fieldPath: `chart.blocks[${i}].id`,
        message: `Duplicate block id "${b.id}". Every block must have a unique id.`,
        offendingValue: b.id,
      });
    } else {
      blockIdSet.add(b.id);
    }
    const rawB = rawBlocks[i];
    if (rawB && typeof rawB === 'object') {
      for (const k of Object.keys(rawB as Record<string, unknown>)) {
        if (!KNOWN_BLOCK_KEYS.has(k)) {
          if (k === 'radius' || k === 'sphereRadius' || k === 'size3D') {
            warnings.push(`Ignored supplied 3D radius field "${k}" on block "${b.id}" (sphere sizes are derived automatically from unique connected neighbors).`);
          } else {
            warnings.push(`Ignored unsupported block field "${k}" on block "${b.id}".`);
          }
        }
      }
    }
  });

  // Validate groups
  const groupIdSet = new Set<string>();
  const validGroups: BlocGroup[] = [];
  payload.chart.groups.forEach((g, i) => {
    if (groupIdSet.has(g.id)) {
      errors.push({
        fieldPath: `chart.groups[${i}].id`,
        message: `Duplicate group id "${g.id}".`,
        offendingValue: g.id,
      });
    } else {
      groupIdSet.add(g.id);
      validGroups.push(g);
    }
  });

  // Validate embedded assets strictly (reject SVG/HTML/executable data URLs & oversize assets)
  const assetMap = new Map<string, BlocEmbeddedAsset>();
  payload.chart.assets.forEach((a, i) => {
    if (assetMap.has(a.id)) {
      errors.push({
        fieldPath: `chart.assets[${i}].id`,
        message: `Duplicate asset id "${a.id}".`,
        offendingValue: a.id,
      });
      return;
    }
    const expectedPrefix = `data:${a.mimeType};base64,`;
    if (!a.dataUrl.startsWith(expectedPrefix)) {
      errors.push({
        fieldPath: `chart.assets[${i}].dataUrl`,
        message: `Asset "${a.id}" dataUrl must start with "${expectedPrefix}". Only raster PNG, JPEG, WebP, or GIF images are permitted.`,
        offendingValue: a.dataUrl.slice(0, 48),
      });
      return;
    }
    const b64 = a.dataUrl.slice(expectedPrefix.length);
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes > BLOC_IMPORT_LIMITS.maxAssetBytes) {
      errors.push({
        fieldPath: `chart.assets[${i}].dataUrl`,
        message: `Asset "${a.id}" exceeds the ${Math.round(BLOC_IMPORT_LIMITS.maxAssetBytes / (1024 * 1024))} MB per-asset limit.`,
        offendingValue: `${approxBytes} bytes`,
      });
      return;
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) {
      errors.push({
        fieldPath: `chart.assets[${i}].dataUrl`,
        message: `Asset "${a.id}" contains invalid base64 image data.`,
      });
      return;
    }
    assetMap.set(a.id, {
      id: a.id,
      mimeType: a.mimeType,
      dataUrl: a.dataUrl,
      width: a.width,
      height: a.height,
      alt: a.alt,
    });
  });

  // Validate edges (unique IDs + valid endpoints)
  const edgeIdSet = new Set<string>();
  const invalidEdgeIds: string[] = [];
  const validEdges: BlocEdge[] = [];
  const rawEdges = Array.isArray(rawChart.edges) ? rawChart.edges : [];

  payload.chart.edges.forEach((e, i) => {
    const rawE = rawEdges[i];
    if (rawE && typeof rawE === 'object') {
      for (const k of Object.keys(rawE as Record<string, unknown>)) {
        if (!KNOWN_EDGE_KEYS.has(k)) {
          warnings.push(`Ignored unsupported edge field "${k}" on edge "${e.id}".`);
        }
      }
    }
    if (edgeIdSet.has(e.id)) {
      errors.push({
        fieldPath: `chart.edges[${i}].id`,
        message: `Duplicate edge id "${e.id}". Every edge must have a unique id.`,
        offendingValue: e.id,
      });
      return;
    }
    edgeIdSet.add(e.id);

    const missingSource = !blockIdSet.has(e.source);
    const missingTarget = !blockIdSet.has(e.target);
    if (missingSource || missingTarget) {
      invalidEdgeIds.push(e.id);
      if (options?.repairInvalidEdges) {
        warnings.push(`Removed invalid edge "${e.id}" (${e.source} → ${e.target}) after user repair confirmation.`);
      } else {
        if (missingSource) {
          errors.push({
            fieldPath: `chart.edges[${i}].source`,
            message: `Edge "${e.id}" references missing source block "${e.source}".`,
            offendingValue: e.source,
          });
        }
        if (missingTarget) {
          errors.push({
            fieldPath: `chart.edges[${i}].target`,
            message: `Edge "${e.id}" references missing target block "${e.target}".`,
            offendingValue: e.target,
          });
        }
      }
      return;
    }

    const hasExplicitImp = e.importance === 1 || e.importance === 2 || e.importance === 3;
    const importance: BlocEdgeImportance = hasExplicitImp ? e.importance! : 2;
    const legacyStrokeWidth =
      typeof e.legacyStrokeWidth === 'number'
        ? e.legacyStrokeWidth
        : !hasExplicitImp && typeof e.width === 'number' && e.width !== 2 && e.width !== 3
          ? e.width
          : undefined;
    const direction: BlocEdgeDirection =
      e.direction ||
      (e.arrowhead === 'both' ? 'bidirectional' : e.arrowhead === 'none' ? 'none' : 'forward');

    validEdges.push({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label || '',
      description: e.description,
      color: e.color,
      width: legacyStrokeWidth ?? BLOC_IMPORTANCE_META[importance].defaultWidth,
      importance,
      ...(legacyStrokeWidth !== undefined ? { legacyStrokeWidth } : {}),
      line: e.line ?? 'solid',
      dashPatternPreset: e.dashPatternPreset,
      dotSize: e.dotSize,
      dashLength: e.dashLength,
      gapLength: e.gapLength,
      route: e.route ?? 'curved',
      arrowhead: direction === 'bidirectional' ? 'both' : direction === 'none' ? 'none' : e.arrowhead ?? 'arrow',
      direction,
      relationship: e.relationship,
      relationshipLabel: e.relationshipLabel,
      sourcePort: e.sourcePort ?? 'auto',
      targetPort: e.targetPort ?? 'auto',
      bendPoints: e.bendPoints,
      curveOffset: e.curveOffset,
    });
  });

  if (errors.length > 0) {
    const onlyEndpointErrors =
      invalidEdgeIds.length > 0 &&
      errors.every((e) => e.fieldPath.endsWith('.source') || e.fieldPath.endsWith('.target'));
    return {
      ok: false,
      sourceKind,
      title: payload.chart.title,
      description: payload.chart.description || '',
      tags: payload.chart.tags || [],
      document: null,
      blockCount: payload.chart.blocks.length,
      edgeCount: payload.chart.edges.length,
      groupCount: validGroups.length,
      warnings,
      errors,
      canRepairInvalidEdges: onlyEndpointErrors,
      invalidEdgeIds: onlyEndpointErrors ? invalidEdgeIds : undefined,
    };
  }

  // Construct normalized BlocDocument
  const doc = createEmptyBlocDocument();
  doc.blocks = payload.chart.blocks.map((b) => {
    let assetId = b.assetId;
    if (b.shape === 'image') {
      if (!assetId || !assetMap.has(assetId)) {
        warnings.push(
          `Image block "${b.title || b.id}" has missing or unapproved asset "${assetId || '(none)'}" and will display a safe placeholder.`
        );
        assetId = undefined;
      }
    }
    return {
      id: b.id,
      title: b.title,
      description: b.description,
      shape: b.shape ?? 'rounded',
      x: b.x,
      y: b.y,
      width: b.width ?? DEFAULT_BLOC_WIDTH,
      height: b.height ?? DEFAULT_BLOC_HEIGHT,
      color: b.color,
      borderColor: b.borderColor,
      icon: b.icon,
      tags: b.tags,
      latex: b.latex,
      assetId,
      locked: b.locked,
      compact: b.compact,
      groupId: b.groupId && groupIdSet.has(b.groupId) ? b.groupId : null,
      subchartId: null, // Workspace links are never imported blindly from untrusted files
      sumSigns: b.sumSigns,
      position3D: b.position3D,
    };
  });
  doc.edges = validEdges;
  doc.groups = validGroups;
  doc.presentationOrder = (payload.chart.presentationOrder || []).filter((id) => blockIdSet.has(id));
  if (payload.chart.presentationPlans) {
    doc.presentationPlans = payload.chart.presentationPlans.map((p) => ({
      ...p,
      connectionFilter: p.connectionFilter || 'all',
    }));
  }
  if (payload.chart.activePresentationPlanId) {
    doc.activePresentationPlanId = payload.chart.activePresentationPlanId;
  }
  if (payload.chart.camera2D) doc.camera2D = payload.chart.camera2D;
  if (payload.chart.camera3D) doc.camera3D = payload.chart.camera3D;
  if (payload.chart.viewSettings) {
    doc.viewSettings = { ...doc.viewSettings, ...payload.chart.viewSettings };
  }
  if (payload.chart.graphSettings) {
    doc.graphSettings = normalizeBlocGraphSettings(payload.chart.graphSettings);
  }
  doc.assets = Array.from(assetMap.values());

  return {
    ok: true,
    sourceKind,
    title: payload.chart.title,
    description: payload.chart.description || '',
    tags: payload.chart.tags || [],
    document: doc,
    blockCount: doc.blocks.length,
    edgeCount: doc.edges.length,
    groupCount: doc.groups.length,
    warnings,
    errors: [],
  };
}

/**
 * Escapes `<` in JSON strings as `\u003c` so untrusted text can NEVER prematurely close `</script>`.
 */
export function serializeJsonForScriptTag(value: unknown, pretty = true): string {
  const raw = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  return raw
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Minimal known-good portable Bloc JSON payload (generated directly from the contract).
 */
export function getMinimalKnownGoodBlocPayload(): PortableBlocPayload {
  return {
    format: BLOC_PORTABLE_FORMAT,
    schemaVersion: BLOC_PORTABLE_SCHEMA_VERSION,
    chart: {
      title: 'Basic Signal Processing',
      description: 'A simple directed signal chain.',
      tags: ['signal-processing'],
      blocks: [
        {
          id: 'input',
          title: 'Input',
          description: 'Original signal x(t)',
          shape: 'rounded',
          x: 60,
          y: 100,
          width: 160,
          height: 76,
          color: '#2563EB',
        },
        {
          id: 'filter',
          title: 'Filter',
          shape: 'rectangle',
          x: 300,
          y: 100,
          width: 160,
          height: 76,
          color: '#0D9488',
        },
        {
          id: 'output',
          title: 'Output',
          shape: 'rounded',
          x: 540,
          y: 100,
          width: 160,
          height: 76,
          color: '#7C3AED',
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'input',
          target: 'filter',
          label: 'x(t)',
          width: 2,
          line: 'solid',
          route: 'curved',
          arrowhead: 'arrow',
          sourcePort: 'auto',
          targetPort: 'auto',
        },
        {
          id: 'e2',
          source: 'filter',
          target: 'output',
          label: 'y(t)',
          width: 2,
          line: 'solid',
          route: 'curved',
          arrowhead: 'arrow',
          sourcePort: 'auto',
          targetPort: 'auto',
        },
      ],
      groups: [],
      presentationOrder: [],
      assets: [],
    },
  };
}

/**
 * Minimal known-good standalone offline HTML sample that opens cleanly in any browser
 * and imports into Procurator with zero warnings or errors.
 */
export function getMinimalKnownGoodBlocHtml(): string {
  const minimalJson = serializeJsonForScriptTag({
    format: BLOC_PORTABLE_FORMAT,
    schemaVersion: BLOC_PORTABLE_SCHEMA_VERSION,
    chart: {
      title: 'Basic Signal Processing',
      description: 'A simple directed signal chain.',
      blocks: [
        {
          id: 'input',
          title: 'Input',
          description: 'Original signal x(t)',
          shape: 'rounded',
          x: 60,
          y: 100,
          width: 160,
          height: 76,
          color: '#2563EB',
        },
        {
          id: 'filter',
          title: 'Filter',
          shape: 'rectangle',
          x: 300,
          y: 100,
          width: 160,
          height: 76,
          color: '#0D9488',
        },
        {
          id: 'output',
          title: 'Output',
          shape: 'rounded',
          x: 540,
          y: 100,
          width: 160,
          height: 76,
          color: '#7C3AED',
        },
      ],
      edges: [
        { id: 'e1', source: 'input', target: 'filter', label: 'x(t)' },
        { id: 'e2', source: 'filter', target: 'output', label: 'y(t)' },
      ],
    },
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Basic Signal Processing — Procurator Bloc</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; max-width: 820px; width: 100%; }
    h1 { margin: 0 0 6px; font-size: 18px; }
    p { margin: 0 0 16px; color: #94a3b8; font-size: 13px; }
    svg { width: 100%; height: auto; display: block; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Basic Signal Processing</h1>
    <p>A simple directed signal chain.</p>
    <svg viewBox="20 60 720 160" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8" />
        </marker>
      </defs>
      <line x1="220" y1="138" x2="300" y2="138" stroke="#94a3b8" stroke-width="2" marker-end="url(#arr)" />
      <text x="260" y="128" text-anchor="middle" fill="#cbd5e1" font-size="12">x(t)</text>
      <line x1="460" y1="138" x2="540" y2="138" stroke="#94a3b8" stroke-width="2" marker-end="url(#arr)" />
      <text x="500" y="128" text-anchor="middle" fill="#cbd5e1" font-size="12">y(t)</text>
      <rect x="60" y="100" width="160" height="76" rx="12" fill="#2563EB" fill-opacity="0.2" stroke="#2563EB" stroke-width="2" />
      <text x="140" y="143" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="600">Input</text>
      <rect x="300" y="100" width="160" height="76" rx="4" fill="#0D9488" fill-opacity="0.2" stroke="#0D9488" stroke-width="2" />
      <text x="380" y="143" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="600">Filter</text>
      <rect x="540" y="100" width="160" height="76" rx="12" fill="#7C3AED" fill-opacity="0.2" stroke="#7C3AED" stroke-width="2" />
      <text x="620" y="143" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="600">Output</text>
    </svg>
  </div>
  <script id="${BLOC_DATA_SCRIPT_ID}" type="application/json">
${minimalJson}
  </script>
</body>
</html>`;
}

/**
 * Generates the authoritative Portable Bloc Schema Reference directly from the live schema constants.
 */
export function getBlocFormatReferenceText(): string {
  return [
    `PORTABLE PROCURATOR BLOC FORMAT REFERENCE (schemaVersion ${BLOC_PORTABLE_SCHEMA_VERSION}):`,
    `- HTML container: embed the JSON payload inside <script id="${BLOC_DATA_SCRIPT_ID}" type="application/json">...</script> (or import raw JSON directly).`,
    `- Top-level object (required):`,
    `  * "format": "${BLOC_PORTABLE_FORMAT}" (exact string, required)`,
    `  * "schemaVersion": ${BLOC_PORTABLE_SCHEMA_VERSION} (integer, required)`,
    `  * "chart": object (required)`,
    `- chart fields:`,
    `  * "title": nonempty string (required, max ${BLOC_IMPORT_LIMITS.maxTitleLength} chars)`,
    `  * "description": string (optional, max ${BLOC_IMPORT_LIMITS.maxDescriptionLength} chars)`,
    `  * "tags": string[] (optional, max ${BLOC_IMPORT_LIMITS.maxTagsPerItem} tags)`,
    `  * "blocks": array of Block objects (required, up to ${BLOC_IMPORT_LIMITS.maxBlocks} blocks; empty array allowed)`,
    `  * "edges": array of Edge objects (required, up to ${BLOC_IMPORT_LIMITS.maxEdges} edges; empty array allowed)`,
    `  * "groups": array of { id, title, x, y, width, height, color?, collapsed? } (optional, max ${BLOC_IMPORT_LIMITS.maxGroups})`,
    `  * "presentationOrder": string[] of block IDs (optional)`,
    `  * "camera2D": { x, y, zoom } (optional; zoom in 0.1..4)`,
    `  * "camera3D": { position: [x, y, z], target: [x, y, z] } (optional)`,
    `  * "viewSettings": { gridSnap?, gridSize?, showMinimap?, compactMode?, sizeMode3D?, lowDetail3D? } (optional; sizeMode3D: ${BLOC_SIZE_MODES_3D.join(' | ')})`,
    `  * "assets": array of { id, mimeType, dataUrl, width?, height?, alt? } (optional; allowed mimeType: ${ALLOWED_ASSET_MIMES.join(', ')})`,
    `- Block object fields:`,
    `  * "id": unique nonempty string within file (required)`,
    `  * "title": string (required, max ${BLOC_IMPORT_LIMITS.maxTitleLength} chars)`,
    `  * "x", "y": finite 2D CSS-pixel world coordinates of top-left corner (required; negative values allowed)`,
    `  * "width", "height": finite positive numbers (optional; defaults: ${DEFAULT_BLOC_WIDTH} and ${DEFAULT_BLOC_HEIGHT})`,
    `  * "shape": ${BLOC_SHAPES.map((s) => `"${s}"`).join(' | ')} (optional; default: "rounded")`,
    `  * "color", "borderColor": 6-digit hex RGB like "#2563EB" (optional)`,
    `  * "description", "latex", "icon", "tags", "locked", "compact", "groupId", "assetId" (optional)`,
    `  * "sumSigns": { top?, right?, bottom?, left? } with "+", "-", or "" (optional, for "sum" blocks)`,
    `  * "position3D": { x, y, z, pinned? } with finite numbers (optional; omit sphere radius — Procurator derives radius = 6 + 4*sqrt(uniqueNeighbors))`,
    `- Edge object fields (direction is ALWAYS source -> target unless direction="bidirectional" or "none"):`,
    `  * "id": unique nonempty string within file (required)`,
    `  * "source", "target": existing block IDs in chart.blocks (required; reciprocal edges, self-loops, and parallel edges are supported)`,
    `  * "label": string (optional, default: "")`,
    `  * "description": string (optional detailed annotation for inspection/presentation)`,
    `  * "importance": 1 (Supporting, 1.5px) | 2 (Important, 3px, default) | 3 (Primary, 5px)`,
    `  * "direction": ${BLOC_EDGE_DIRECTIONS.map((s) => `"${s}"`).join(' | ')} (optional, default: "forward")`,
    `  * "relationship": ${BLOC_EDGE_RELATIONSHIPS.map((s) => `"${s}"`).join(' | ')} (optional)`,
    `  * "color": 6-digit hex RGB (optional)`,
    `  * "line": ${BLOC_EDGE_LINES.map((s) => `"${s}"`).join(' | ')} (optional, default: "solid")`,
    `  * "dashPatternPreset": "compact" | "wide" | "custom" (optional), plus optional dotSize/dashLength/gapLength`,
    `  * "route": ${BLOC_EDGE_ROUTES.map((s) => `"${s}"`).join(' | ')} (optional, default: "curved")`,
    `  * "arrowhead": ${BLOC_ARROWHEADS.map((s) => `"${s}"`).join(' | ')} (optional, default: "arrow")`,
    `  * "sourcePort", "targetPort": ${BLOC_PORTS.map((s) => `"${s}"`).join(' | ')} (optional, default: "auto")`,
    `  * "bendPoints": array of { x, y } finite pairs (optional, max ${BLOC_IMPORT_LIMITS.maxBendPointsPerEdge})`,
    `- Limits: file <= ${Math.round(BLOC_IMPORT_LIMITS.maxInputBytes / (1024 * 1024))} MB, coordinates within ±${BLOC_IMPORT_LIMITS.maxCoordAbs}.`,
  ].join('\n');
}

export interface BlocPromptBuilderOptions {
  topic?: string;
  detailLevel?: 'overview' | 'standard' | 'detailed';
  diagramType?: string;
  language?: string;
}

/**
 * Generates the exact Section 7A Copy AI Prompt text with the authoritative schema reference
 * and working minimal HTML example automatically injected (never leaving unresolved placeholders
 * and never leaking private workspace data).
 */
export function buildBlocAiPrompt(options?: BlocPromptBuilderOptions): string {
  const topicText = options?.topic?.trim()
    ? options.topic.trim()
    : '[Replace this line with my topic, notes, textbook excerpt, project requirements, or other content.]';

  const extras: string[] = [];
  if (options?.detailLevel) {
    const desc =
      options.detailLevel === 'overview'
        ? 'High-level overview (6–10 core blocks, concise labels)'
        : options.detailLevel === 'detailed'
        ? 'Detailed engineering breakdown (15–30 blocks with rich descriptions, equations, and feedback paths where appropriate)'
        : 'Standard structured diagram (10–18 blocks with clear descriptions and labeled arrows)';
    extras.push(`Detail level: ${desc}`);
  }
  if (options?.diagramType?.trim()) {
    extras.push(`Preferred diagram type: ${options.diagramType.trim()}`);
  }
  if (options?.language?.trim()) {
    extras.push(`Language: ${options.language.trim()}`);
  }

  const topicBlock = extras.length > 0 ? `${topicText}\n${extras.join('\n')}` : topicText;
  const schemaAndExample = `${getBlocFormatReferenceText()}\n\nWORKING MINIMAL HTML EXAMPLE:\n\`\`\`html\n${getMinimalKnownGoodBlocHtml()}\n\`\`\``;

  return `Create an original, editable block diagram for Procurator's Bloc Charts feature.

TOPIC AND REQUIREMENTS:
${topicBlock}

Create a clear, accurate and connected diagram. Use distinct blocks with meaningful short titles, optional detailed descriptions, correctly directed arrows and labels where needed. Distinguish primary flow, branching, dependencies and feedback. Avoid inventing facts. Use enough space between blocks for readable titles and arrows. Preserve meaningful cycles and signal directions. Use the requested language and keep Unicode intact.

Return one complete downloadable HTML file, named descriptively with the .html extension. The file must open offline in an ordinary browser. Include a readable 2D visualization (SVG is fine) and the complete editable graph as valid JSON inside exactly one element with this opening tag:
<script id="procurator-bloc-data" type="application/json">

Close the data element normally. Do not execute the JSON as JavaScript. Escape literal less-than characters in JSON strings as Unicode escape sequences so text cannot prematurely close the script element. Use strict JSON without trailing commas or comments.

Follow the portable Procurator Bloc format and example below exactly. The graph data is the source of truth. Each block must have a unique ID, a title and finite 2D coordinates. Every directional connection must have its own ID and refer to existing block IDs using source and target. Keep block titles, descriptions, labels, arrow directions, colors and positions consistent between the visible diagram and the embedded JSON. Use supported shapes, defaults and styles only. Optional 3D coordinates may be provided. Procurator calculates sphere radii from unique connected neighbors after import, so do not hard-code sphere sizes.

Use no external scripts, remote images, CDN libraries, network calls, embedded executable URLs, hidden tracking, or local system paths. Do not include workspace IDs, credentials or private references. The diagram must remain usable when offline. A static offline SVG preview is sufficient because Procurator will produce its own editable 2D and interactive 3D views using the graph data.

${schemaAndExample}

Before delivering the HTML, verify that the JSON parses, every block and edge ID is unique, every edge endpoint exists, positions and sizes are valid, no required field is missing and the visible diagram matches the graph. If file creation is available, attach the complete HTML file. Otherwise return a single complete HTML code block that I can save as an .html file. Do not return an explanation or a screenshot as the only deliverable.`;
}
