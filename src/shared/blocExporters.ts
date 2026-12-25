import {
  assignEdgeGeometrySlots,
  computeBlockMetrics,
  computeCompactNodeRadius,
  computeDocumentBounds,
  computeEdgeGeometry,
  filterEdgesByImportance,
  resolve3DPositions,
  resolveEdgeStrokeStyle,
} from './blocGraph';
import {
  BLOC_DATA_SCRIPT_ID,
  BLOC_PORTABLE_FORMAT,
  BLOC_PORTABLE_SCHEMA_VERSION,
  serializeJsonForScriptTag,
} from './blocSchema';
import {
  normalizeBlocGraphSettings,
  type BlocDocument,
  type BlocEmbeddedAsset,
  type BlocImportanceFilter,
  type BlocPresentationPlan,
} from './blocTypes';

export interface BlocExportPrivacyOptions {
  includeDescriptions?: boolean;
  includeImages?: boolean;
  includeSpeakerNotes?: boolean;
  includeTitle?: boolean;
  includeLegend?: boolean;
  importanceFilter?: BlocImportanceFilter;
  background?: 'transparent' | 'dark' | 'light';
  margin?: number;
  onlyBlockIds?: Set<string>;
}

export interface BlocPortableExportMeta {
  title: string;
  description?: string;
  tags?: string[];
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel cells starting with =, +, -, @, tab, CR).
 */
export function csvSafeCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Strips workspace IDs, local paths, subchart internal links, and respects privacy toggles.
 * Remaps local IDs cleanly to portable short IDs (`b1`, `b2`, `e1`, `e2`...) so internal workspace IDs never leak.
 */
export function buildPortableBlocPayload(
  meta: BlocPortableExportMeta,
  doc: BlocDocument,
  opts?: BlocExportPrivacyOptions
): Record<string, unknown> {
  const includeDescriptions = Boolean(opts?.includeDescriptions);
  const includeImages = Boolean(opts?.includeImages);
  const includeSpeakerNotes = Boolean(opts?.includeSpeakerNotes);
  const filterSet = opts?.onlyBlockIds;

  const sourceBlocks = filterSet ? doc.blocks.filter((b) => filterSet.has(b.id)) : doc.blocks;
  const blockIdMap = new Map<string, string>();
  sourceBlocks.forEach((b, i) => blockIdMap.set(b.id, `b${i + 1}`));

  const groupIdMap = new Map<string, string>();
  const sourceGroups = filterSet ? [] : doc.groups;
  sourceGroups.forEach((g, i) => groupIdMap.set(g.id, `g${i + 1}`));

  const assetIdMap = new Map<string, string>();
  const portableAssets: Array<{
    id: string;
    mimeType: BlocEmbeddedAsset['mimeType'];
    dataUrl: string;
    width?: number;
    height?: number;
    alt?: string;
  }> = [];

  if (includeImages) {
    for (const a of doc.assets) {
      if (!a.dataUrl || !a.dataUrl.startsWith(`data:${a.mimeType};base64,`)) continue;
      const newAssetId = `a${portableAssets.length + 1}`;
      assetIdMap.set(a.id, newAssetId);
      portableAssets.push({
        id: newAssetId,
        mimeType: a.mimeType,
        dataUrl: a.dataUrl,
        ...(a.width ? { width: a.width } : {}),
        ...(a.height ? { height: a.height } : {}),
        ...(a.alt ? { alt: a.alt } : {}),
      });
    }
  }

  const portableBlocks = sourceBlocks.map((b) => {
    const out: Record<string, unknown> = {
      id: blockIdMap.get(b.id)!,
      title: b.title,
      shape: b.shape,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
    };
    if (includeDescriptions && b.description) out.description = b.description;
    if (b.color) out.color = b.color;
    if (b.borderColor) out.borderColor = b.borderColor;
    if (b.icon) out.icon = b.icon;
    if (b.tags && b.tags.length > 0) out.tags = [...b.tags];
    if (b.latex) out.latex = b.latex;
    if (includeImages && b.assetId && assetIdMap.has(b.assetId)) {
      out.assetId = assetIdMap.get(b.assetId);
    }
    if (b.locked) out.locked = true;
    if (b.compact) out.compact = true;
    if (b.groupId && groupIdMap.has(b.groupId)) out.groupId = groupIdMap.get(b.groupId);
    if (b.sumSigns) out.sumSigns = { ...b.sumSigns };
    if (b.position3D) {
      out.position3D = {
        x: b.position3D.x,
        y: b.position3D.y,
        z: b.position3D.z,
        ...(b.position3D.pinned ? { pinned: true } : {}),
      };
    }
    return out;
  });

  const edgeIdMap = new Map<string, string>();
  const portableEdges: Array<Record<string, unknown>> = [];
  doc.edges.forEach((e) => {
    const ns = blockIdMap.get(e.source);
    const nt = blockIdMap.get(e.target);
    if (!ns || !nt) return;
    const newEdgeId = `e${portableEdges.length + 1}`;
    edgeIdMap.set(e.id, newEdgeId);
    const out: Record<string, unknown> = {
      id: newEdgeId,
      source: ns,
      target: nt,
      label: e.label || '',
    };
    if (includeDescriptions && e.description) out.description = e.description;
    if (e.color) out.color = e.color;
    if (e.importance && e.importance !== 2) out.importance = e.importance;
    if (typeof e.legacyStrokeWidth === 'number') out.legacyStrokeWidth = e.legacyStrokeWidth;
    if (e.width && e.width !== 2 && e.width !== 3) out.width = e.width;
    if (e.line && e.line !== 'solid') out.line = e.line;
    if (e.dashPatternPreset && e.dashPatternPreset !== 'compact') out.dashPatternPreset = e.dashPatternPreset;
    if (typeof e.dotSize === 'number') out.dotSize = e.dotSize;
    if (typeof e.dashLength === 'number') out.dashLength = e.dashLength;
    if (typeof e.gapLength === 'number') out.gapLength = e.gapLength;
    if (e.route && e.route !== 'curved') out.route = e.route;
    if (e.arrowhead && e.arrowhead !== 'arrow') out.arrowhead = e.arrowhead;
    if (e.direction && e.direction !== 'forward') out.direction = e.direction;
    if (e.relationship) out.relationship = e.relationship;
    if (e.relationshipLabel) out.relationshipLabel = e.relationshipLabel;
    if (e.sourcePort && e.sourcePort !== 'auto') out.sourcePort = e.sourcePort;
    if (e.targetPort && e.targetPort !== 'auto') out.targetPort = e.targetPort;
    if (e.bendPoints && e.bendPoints.length > 0) out.bendPoints = e.bendPoints.map((p) => ({ x: p.x, y: p.y }));
    if (typeof e.curveOffset === 'number' && e.curveOffset !== 0) out.curveOffset = e.curveOffset;
    portableEdges.push(out);
  });

  const portableGroups = sourceGroups.map((g) => ({
    id: groupIdMap.get(g.id)!,
    title: g.title,
    x: g.x,
    y: g.y,
    width: g.width,
    height: g.height,
    ...(g.color ? { color: g.color } : {}),
    ...(g.collapsed ? { collapsed: true } : {}),
  }));

  const presentationOrder = (doc.presentationOrder || [])
    .map((id) => blockIdMap.get(id))
    .filter((id): id is string => Boolean(id));

  const portablePlans: BlocPresentationPlan[] = (doc.presentationPlans || []).map((p, idx) => {
    const mappedSteps = p.steps
      .map((s, sIdx) => {
        const mappedTarget = s.kind === 'block' ? blockIdMap.get(s.targetId) : edgeIdMap.get(s.targetId);
        if (!mappedTarget) return null;
        const { speakerNotes, ...rest } = s;
        return {
          ...rest,
          id: `s${idx + 1}_${sIdx + 1}`,
          targetId: mappedTarget,
          ...(includeSpeakerNotes && speakerNotes ? { speakerNotes } : {}),
        };
      })
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

    const branchChoices: Record<string, string> = {};
    if (p.branchChoices) {
      for (const [k, v] of Object.entries(p.branchChoices)) {
        const mk = blockIdMap.get(k);
        const mv = blockIdMap.get(v);
        if (mk && mv) branchChoices[mk] = mv;
      }
    }

    return {
      ...p,
      id: `plan${idx + 1}`,
      startBlockId: p.startBlockId ? blockIdMap.get(p.startBlockId) || null : null,
      endBlockId: p.endBlockId ? blockIdMap.get(p.endBlockId) || null : null,
      steps: mappedSteps,
      ...(Object.keys(branchChoices).length > 0 ? { branchChoices } : {}),
      ...(p.compareBlockIds
        ? { compareBlockIds: p.compareBlockIds.map((id) => blockIdMap.get(id)).filter((id): id is string => Boolean(id)) }
        : {}),
    };
  });

  return {
    format: BLOC_PORTABLE_FORMAT,
    schemaVersion: BLOC_PORTABLE_SCHEMA_VERSION,
    chart: {
      title: meta.title || 'Untitled Chart',
      ...(includeDescriptions && meta.description ? { description: meta.description } : {}),
      ...(meta.tags && meta.tags.length > 0 ? { tags: [...meta.tags] } : {}),
      blocks: portableBlocks,
      edges: portableEdges,
      ...(portableGroups.length > 0 ? { groups: portableGroups } : {}),
      ...(presentationOrder.length > 0 ? { presentationOrder } : {}),
      ...(portablePlans.length > 0 ? { presentationPlans: portablePlans } : {}),
      camera2D: doc.camera2D,
      camera3D: doc.camera3D,
      viewSettings: doc.viewSettings,
      ...(doc.graphSettings ? { graphSettings: doc.graphSettings } : {}),
      ...(portableAssets.length > 0 ? { assets: portableAssets } : {}),
    },
  };
}

export function exportBlocJson(
  meta: BlocPortableExportMeta,
  doc: BlocDocument,
  opts?: BlocExportPrivacyOptions
): string {
  return JSON.stringify(buildPortableBlocPayload(meta, doc, opts), null, 2);
}

/**
 * Vector SVG export including full bounds, Importance Levels 1/2/3, all 6 line styles (solid, dotted,
 * dashed, long-dashed, dash-dot, double via SVG mask), bidirectional/open/no arrowheads, and optional legend.
 */
export function exportBlocSvg(
  meta: BlocPortableExportMeta,
  doc: BlocDocument,
  opts?: BlocExportPrivacyOptions
): string {
  const margin = opts?.margin ?? 48;
  const bg = opts?.background ?? 'dark';
  const includeTitle = opts?.includeTitle !== false;
  const includeLegend = Boolean(opts?.includeLegend);
  const includeImages = Boolean(opts?.includeImages);
  const filterSet = opts?.onlyBlockIds;
  const widthMult = doc.graphSettings?.connectionWidthMultiplier ?? 1;

  const blocks = filterSet ? doc.blocks.filter((b) => filterSet.has(b.id)) : doc.blocks;
  const scopedEdges = filterSet
    ? doc.edges.filter((e) => filterSet.has(e.source) && filterSet.has(e.target))
    : doc.edges;
  const { visibleEdges: edges, hiddenCount } = filterEdgesByImportance(
    scopedEdges,
    opts?.importanceFilter || 'all'
  );
  const groups = filterSet ? [] : doc.groups;

  const bounds = computeDocumentBounds(doc, filterSet, margin);
  const titleOffset = includeTitle ? 44 : 0;
  const legendOffset = includeLegend ? 36 : 0;
  const minX = bounds.minX;
  const minY = bounds.minY - titleOffset;
  const width = bounds.width;
  const height = bounds.height + titleOffset + legendOffset;

  const isLight = bg === 'light';
  const bgFill = bg === 'transparent' ? 'none' : isLight ? '#f8fafc' : '#0f172a';
  const textColor = isLight ? '#0f172a' : '#f8fafc';
  const mutedColor = isLight ? '#475569' : '#94a3b8';
  const edgeDefault = isLight ? '#475569' : '#94a3b8';
  const labelBg = isLight ? '#ffffff' : '#1e293b';

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const assetMap = new Map(doc.assets.map((a) => [a.id, a]));
  const slots = assignEdgeGeometrySlots(edges);
  const doubleMasks: string[] = [];

  const groupMarkup = groups
    .map((g) => {
      const col = g.color || '#64748b';
      return `<g><rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="12" fill="${escapeXml(col)}" fill-opacity="0.08" stroke="${escapeXml(col)}" stroke-dasharray="6 4" stroke-width="1.5"/><text x="${g.x + 12}" y="${g.y + 20}" fill="${mutedColor}" font-family="system-ui,sans-serif" font-size="12" font-weight="600">${escapeXml(g.title)}</text></g>`;
    })
    .join('');

  const edgeMarkup = edges
    .map((e, idx) => {
      const s = blockMap.get(e.source);
      const t = blockMap.get(e.target);
      if (!s || !t) return '';
      const slot = slots.get(e.id);
      const geom = computeEdgeGeometry(e, s, t, slot);
      const style = resolveEdgeStrokeStyle(e, widthMult);
      const stroke = e.color || edgeDefault;
      const dash =
        !style.isDouble && style.strokeDasharray
          ? ` stroke-dasharray="${style.strokeDasharray}" stroke-linecap="${style.strokeLinecap}"`
          : '';
      const markerId = style.isOpenArrow ? 'bloc-arrow-open' : 'bloc-arrow';
      const markerEnd = style.hasEndArrow ? ` marker-end="url(#${markerId})"` : '';
      const markerStart = style.hasStartArrow ? ` marker-start="url(#${markerId})"` : '';

      let strokeWidth = style.effectiveWidth;
      let maskAttr = '';
      if (style.isDouble) {
        const maskId = `bloc-dbl-mask-${idx}`;
        const outerW = Number((style.effectiveWidth * 2.2).toFixed(2));
        const innerCutW = Number(Math.max(1.4, style.effectiveWidth * 0.78).toFixed(2));
        doubleMasks.push(
          `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${minX}" y="${minY}" width="${width}" height="${height}"><rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="white"/><path d="${geom.pathD}" fill="none" stroke="black" stroke-width="${innerCutW}"/></mask>`
        );
        strokeWidth = outerW;
        maskAttr = ` mask="url(#${maskId})"`;
      }

      let labelEl = '';
      if (e.label.trim()) {
        const w = Math.max(28, e.label.trim().length * 7.2 + 12);
        labelEl = `<g><rect x="${geom.labelPos.x - w / 2}" y="${geom.labelPos.y - 11}" width="${w}" height="22" rx="4" fill="${labelBg}" stroke="${escapeXml(stroke)}" stroke-opacity="0.35"/><text x="${geom.labelPos.x}" y="${geom.labelPos.y + 4}" text-anchor="middle" fill="${textColor}" font-family="system-ui,sans-serif" font-size="11" font-weight="500">${escapeXml(e.label.trim())}</text></g>`;
      }
      return `<g><path d="${geom.pathD}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}"${dash}${maskAttr}${markerStart}${markerEnd}/>${labelEl}</g>`;
    })
    .join('');

  const blockMarkup = blocks
    .map((b) => {
      const col = b.color || '#2563EB';
      const border = b.borderColor || col;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      let shapeEl = '';
      if (b.shape === 'circle' || b.shape === 'sum' || b.shape === 'branch') {
        shapeEl = `<ellipse cx="${cx}" cy="${cy}" rx="${b.width / 2}" ry="${b.height / 2}" fill="${escapeXml(col)}" fill-opacity="0.18" stroke="${escapeXml(border)}" stroke-width="2"/>`;
      } else if (b.shape === 'decision') {
        const pts = `${cx},${b.y} ${b.x + b.width},${cy} ${cx},${b.y + b.height} ${b.x},${cy}`;
        shapeEl = `<polygon points="${pts}" fill="${escapeXml(col)}" fill-opacity="0.18" stroke="${escapeXml(border)}" stroke-width="2"/>`;
      } else if (b.shape === 'text') {
        shapeEl = `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="4" fill="none" stroke="${escapeXml(border)}" stroke-opacity="0.25" stroke-dasharray="4 3"/>`;
      } else {
        const rx = b.shape === 'rounded' ? 12 : 4;
        shapeEl = `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${rx}" fill="${escapeXml(col)}" fill-opacity="0.18" stroke="${escapeXml(border)}" stroke-width="2"/>`;
      }

      let inner = '';
      if (b.shape === 'image' && includeImages && b.assetId && assetMap.get(b.assetId)?.dataUrl) {
        const asset = assetMap.get(b.assetId)!;
        inner = `<image href="${escapeXml(asset.dataUrl!)}" x="${b.x + 4}" y="${b.y + 4}" width="${Math.max(8, b.width - 8)}" height="${Math.max(8, b.height - 24)}" preserveAspectRatio="xMidYMid meet"/><text x="${cx}" y="${b.y + b.height - 7}" text-anchor="middle" fill="${textColor}" font-family="system-ui,sans-serif" font-size="11" font-weight="600">${escapeXml(b.title)}</text>`;
      } else {
        const titleText = b.shape === 'sum' && !b.title ? 'Σ' : b.title;
        const subText = b.latex
          ? b.latex
          : !b.compact && opts?.includeDescriptions && b.description
            ? b.description.slice(0, 48)
            : '';
        inner = `<text x="${cx}" y="${subText ? cy - 5 : cy + 4}" text-anchor="middle" fill="${textColor}" font-family="system-ui,sans-serif" font-size="13" font-weight="600">${escapeXml(titleText)}</text>${
          subText
            ? `<text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="${mutedColor}" font-family="ui-monospace,monospace" font-size="11">${escapeXml(subText)}</text>`
            : ''
        }`;
      }

      let signsEl = '';
      if (b.shape === 'sum' && b.sumSigns) {
        if (b.sumSigns.left) signsEl += `<text x="${b.x - 10}" y="${cy + 4}" text-anchor="end" fill="${textColor}" font-size="13" font-weight="700">${escapeXml(b.sumSigns.left)}</text>`;
        if (b.sumSigns.right) signsEl += `<text x="${b.x + b.width + 10}" y="${cy + 4}" text-anchor="start" fill="${textColor}" font-size="13" font-weight="700">${escapeXml(b.sumSigns.right)}</text>`;
        if (b.sumSigns.top) signsEl += `<text x="${cx}" y="${b.y - 8}" text-anchor="middle" fill="${textColor}" font-size="13" font-weight="700">${escapeXml(b.sumSigns.top)}</text>`;
        if (b.sumSigns.bottom) signsEl += `<text x="${cx}" y="${b.y + b.height + 16}" text-anchor="middle" fill="${textColor}" font-size="13" font-weight="700">${escapeXml(b.sumSigns.bottom)}</text>`;
      }

      return `<g>${shapeEl}${inner}${signsEl}</g>`;
    })
    .join('');

  const titleEl = includeTitle
    ? `<text x="${minX + 20}" y="${minY + 28}" fill="${textColor}" font-family="system-ui,sans-serif" font-size="18" font-weight="700">${escapeXml(meta.title || 'Bloc Chart')}</text>`
    : '';

  const legendY = minY + height - 12;
  const legendEl = includeLegend
    ? `<text x="${minX + 20}" y="${legendY}" fill="${mutedColor}" font-family="system-ui,sans-serif" font-size="11">${blocks.length} blocks · ${edges.length} arrows${hiddenCount > 0 ? ` (+${hiddenCount} hidden by filter)` : ''} · Importance: 1 Supporting (1.5px) / 2 Important (3px) / 3 Primary (5px)</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${Math.round(width)}" height="${Math.round(height)}"><defs><marker id="bloc-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${edgeDefault}"/></marker><marker id="bloc-arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="${edgeDefault}" stroke-width="1.8"/></marker>${doubleMasks.join('')}</defs>${bgFill !== 'none' ? `<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${bgFill}"/>` : ''}${titleEl}${groupMarkup}${edgeMarkup}${blockMarkup}${legendEl}</svg>`;
}

/**
 * CSV adapter (blocks table + edges table) with spreadsheet formula-injection neutralization.
 */
export function exportBlocCsv(doc: BlocDocument, opts?: BlocExportPrivacyOptions): { blocksCsv: string; edgesCsv: string } {
  const includeDesc = Boolean(opts?.includeDescriptions);
  const blockHeaders = ['id', 'title', 'shape', 'x', 'y', 'width', 'height', 'color', 'tags', 'latex', ...(includeDesc ? ['description'] : [])];
  const blockRows = [blockHeaders.map(csvSafeCell).join(',')];
  for (const b of doc.blocks) {
    const row = [
      b.id,
      b.title,
      b.shape,
      b.x,
      b.y,
      b.width,
      b.height,
      b.color || '',
      (b.tags || []).join('; '),
      b.latex || '',
      ...(includeDesc ? [b.description || ''] : []),
    ];
    blockRows.push(row.map(csvSafeCell).join(','));
  }

  const { visibleEdges } = filterEdgesByImportance(doc.edges, opts?.importanceFilter || 'all');
  const edgeHeaders = [
    'id',
    'source',
    'target',
    'label',
    'importance',
    'direction',
    'relationship',
    'line',
    'dashPatternPreset',
    'route',
    'arrowhead',
    'color',
    'width',
  ];
  const edgeRows = [edgeHeaders.map(csvSafeCell).join(',')];
  for (const e of visibleEdges) {
    const st = resolveEdgeStrokeStyle(e);
    edgeRows.push(
      [
        e.id,
        e.source,
        e.target,
        e.label,
        st.importance,
        e.direction || 'forward',
        e.relationship || '',
        st.line,
        st.preset,
        e.route || 'curved',
        e.arrowhead || 'arrow',
        e.color || '',
        st.baseWidth,
      ]
        .map(csvSafeCell)
        .join(',')
    );
  }

  return {
    blocksCsv: blockRows.join('\n'),
    edgesCsv: edgeRows.join('\n'),
  };
}

/**
 * Mermaid flowchart adapter with safe ID sanitization, bidirectional/unheaded & pattern syntax.
 */
export function exportBlocMermaid(doc: BlocDocument): { content: string; lossNotes: string[] } {
  const idMap = new Map<string, string>();
  doc.blocks.forEach((b, i) => idMap.set(b.id, `N${i + 1}`));
  const esc = (s: string) => s.replace(/"/g, '&quot;').replace(/\r?\n/g, ' ');

  const lines: string[] = ['flowchart LR'];
  for (const b of doc.blocks) {
    const mid = idMap.get(b.id)!;
    const lbl = esc(b.title || b.id);
    if (b.shape === 'decision') lines.push(`  ${mid}{"${lbl}"}`);
    else if (b.shape === 'circle' || b.shape === 'sum' || b.shape === 'branch') lines.push(`  ${mid}(("${lbl}"))`);
    else if (b.shape === 'rectangle') lines.push(`  ${mid}["${lbl}"]`);
    else lines.push(`  ${mid}("${lbl}")`);
  }
  for (const e of doc.edges) {
    const s = idMap.get(e.source);
    const t = idMap.get(e.target);
    if (!s || !t) continue;
    const st = resolveEdgeStrokeStyle(e);
    const isPattern = st.line === 'dotted' || st.line === 'dashed' || st.line === 'long-dashed' || st.line === 'dash-dot';
    let arrow = '-->';
    if (!st.hasStartArrow && !st.hasEndArrow) {
      arrow = isPattern ? '-.-' : '---';
    } else if (st.hasStartArrow && st.hasEndArrow) {
      arrow = isPattern ? '<-.->' : '<-->';
    } else if (isPattern) {
      arrow = '-.->';
    } else if (st.importance === 3 || st.isDouble) {
      arrow = '==>';
    }
    const lbl = e.label.trim() ? `|"${esc(e.label.trim())}"|` : '';
    lines.push(`  ${s} ${arrow}${lbl} ${t}`);
  }
  return {
    content: lines.join('\n'),
    lossNotes: [
      'Mermaid flowchart text does not preserve exact 2D coordinates, 3D positions, custom bend points, or embedded images.',
    ],
  };
}

/**
 * Graphviz DOT digraph adapter.
 */
export function exportBlocDot(meta: BlocPortableExportMeta, doc: BlocDocument): { content: string; lossNotes: string[] } {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
  const lines: string[] = [`digraph "${esc(meta.title || 'BlocChart')}" {`, '  rankdir=LR;'];
  for (const b of doc.blocks) {
    const shape =
      b.shape === 'decision'
        ? 'diamond'
        : b.shape === 'circle' || b.shape === 'sum' || b.shape === 'branch'
          ? 'circle'
          : b.shape === 'rounded'
            ? 'box, style="rounded,filled"'
            : 'box, style=filled';
    const fill = b.color || '#2563EB';
    lines.push(`  "${esc(b.id)}" [label="${esc(b.title)}", shape=${shape}, fillcolor="${esc(fill)}22", color="${esc(fill)}"];`);
  }
  for (const e of doc.edges) {
    const st = resolveEdgeStrokeStyle(e);
    const attrs: string[] = [];
    if (e.label.trim()) attrs.push(`label="${esc(e.label.trim())}"`);
    if (st.line === 'dotted') attrs.push('style=dotted');
    else if (st.line === 'dashed' || st.line === 'long-dashed' || st.line === 'dash-dot') attrs.push('style=dashed');
    if (st.hasStartArrow && st.hasEndArrow) attrs.push('dir=both');
    else if (!st.hasStartArrow && !st.hasEndArrow) attrs.push('dir=none');
    attrs.push(`penwidth=${st.effectiveWidth}`);
    if (e.color) attrs.push(`color="${esc(e.color)}"`);
    lines.push(`  "${esc(e.source)}" -> "${esc(e.target)}"${attrs.length ? ` [${attrs.join(', ')}]` : ''};`);
  }
  lines.push('}');
  return {
    content: lines.join('\n'),
    lossNotes: [
      'Graphviz DOT delegates layout to the DOT engine and does not preserve manual 2D/3D positions, bend points, or embedded images.',
    ],
  };
}

/**
 * Editable draw.io / diagrams.net `<mxfile>` XML adapter.
 */
export function exportBlocDrawioXml(meta: BlocPortableExportMeta, doc: BlocDocument): { content: string; lossNotes: string[] } {
  const cells: string[] = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  const idMap = new Map<string, string>();
  let nextId = 2;

  for (const b of doc.blocks) {
    const cid = String(nextId++);
    idMap.set(b.id, cid);
    const fill = b.color || '#2563EB';
    const style =
      b.shape === 'decision'
        ? `rhombus;whiteSpace=wrap;html=0;fillColor=${fill};fillOpacity=20;strokeColor=${fill};`
        : b.shape === 'circle' || b.shape === 'sum' || b.shape === 'branch'
          ? `ellipse;whiteSpace=wrap;html=0;fillColor=${fill};fillOpacity=20;strokeColor=${fill};`
          : b.shape === 'rounded'
            ? `rounded=1;whiteSpace=wrap;html=0;fillColor=${fill};fillOpacity=20;strokeColor=${fill};`
            : `rounded=0;whiteSpace=wrap;html=0;fillColor=${fill};fillOpacity=20;strokeColor=${fill};`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeXml(b.title)}" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(b.x)}" y="${Math.round(b.y)}" width="${Math.round(b.width)}" height="${Math.round(b.height)}" as="geometry"/></mxCell>`
    );
  }
  for (const e of doc.edges) {
    const s = idMap.get(e.source);
    const t = idMap.get(e.target);
    if (!s || !t) continue;
    const cid = String(nextId++);
    const st = resolveEdgeStrokeStyle(e);
    const stroke = e.color || '#64748b';
    const edgeStyle = e.route === 'orthogonal' || e.route === 'smoothstep' ? 'edgeStyle=orthogonalEdgeStyle;' : e.route === 'curved' ? 'curved=1;' : '';
    const dashed =
      st.line === 'dotted'
        ? 'dashed=1;dashPattern=1 4;'
        : st.line === 'dashed' || st.line === 'long-dashed' || st.line === 'dash-dot'
          ? 'dashed=1;'
          : '';
    const startArr = st.hasStartArrow ? 'startArrow=classic;' : '';
    const endArr = st.hasEndArrow ? (st.isOpenArrow ? 'endArrow=open;' : 'endArrow=classic;') : 'endArrow=none;';
    cells.push(
      `<mxCell id="${cid}" value="${escapeXml(e.label)}" style="${edgeStyle}${dashed}${startArr}${endArr}strokeColor=${stroke};strokeWidth=${st.effectiveWidth};" edge="1" parent="1" source="${s}" target="${t}"><mxGeometry relative="1" as="geometry"/></mxCell>`
    );
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="Procurator Bloc" modified="${new Date().toISOString()}"><diagram name="${escapeXml(meta.title || 'Bloc Chart')}"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827"><root>${cells.join('')}</root></mxGraphModel></diagram></mxfile>`;
  return {
    content: xml,
    lossNotes: [
      'draw.io XML preserves 2D blocks, coordinates, labels, importance widths, and arrow styles; 3D coordinates, equations, and workspace links are omitted.',
    ],
  };
}

/**
 * Export -> Editable HTML (2D): Standalone offline 2D HTML with crisp inline SVG,
 * light/dark toggle, zero external requests, and the authoritative `<script id="procurator-bloc-data">` payload.
 */
export function exportBlocEditable2DHtml(
  meta: BlocPortableExportMeta,
  doc: BlocDocument,
  opts?: BlocExportPrivacyOptions
): string {
  const portablePayload = buildPortableBlocPayload(meta, doc, opts);
  const jsonText = serializeJsonForScriptTag(portablePayload, true);
  const svgMarkup = exportBlocSvg(meta, doc, { ...opts, background: 'transparent' });
  const safeTitle = escapeHtml(meta.title || 'Bloc Chart');
  const safeDesc = opts?.includeDescriptions && meta.description ? escapeHtml(meta.description) : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — Procurator Bloc (2D Editable HTML)</title>
  <style>
    :root { --bg: #0f172a; --panel: #1e293b; --border: #334155; --fg: #f8fafc; --muted: #94a3b8; --accent: #3b82f6; }
    body.light { --bg: #f8fafc; --panel: #ffffff; --border: #cbd5e1; --fg: #0f172a; --muted: #475569; --accent: #2563eb; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--fg); min-height: 100vh; display: flex; flex-direction: column; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 18px; background: var(--panel); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
    h1 { margin: 0; font-size: 16px; }
    .meta { font-size: 12px; color: var(--muted); }
    button { background: var(--panel); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 12px; cursor: pointer; }
    button:hover { border-color: var(--accent); }
    main { flex: 1; padding: 16px; overflow: auto; display: grid; place-items: center; }
    .stage { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px; max-width: 100%; overflow: auto; }
    .stage svg { max-width: 100%; height: auto; display: block; }
    footer { padding: 8px 18px; font-size: 11px; color: var(--muted); border-top: 1px solid var(--border); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${safeTitle}</h1>
      ${safeDesc ? `<div class="meta">${safeDesc}</div>` : ''}
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <span class="meta">${doc.blocks.length} blocks · ${doc.edges.length} arrows</span>
      <button type="button" id="themeBtn">Switch Light / Dark</button>
    </div>
  </header>
  <main>
    <div class="stage">${svgMarkup}</div>
  </main>
  <footer>
    <span>Exported from Procurator Bloc · 100% offline standalone file</span>
    <span>Import this .html file back into Procurator Bloc to edit all blocks and arrows natively.</span>
  </footer>
  <script id="${BLOC_DATA_SCRIPT_ID}" type="application/json">
${jsonText}
  </script>
  <script>
    (function(){
      var btn = document.getElementById('themeBtn');
      if (btn) btn.addEventListener('click', function(){ document.body.classList.toggle('light'); });
    })();
  </script>
</body>
</html>`;
}

/**
 * Clean Obsidian-inspired Offline 3D Knowledge Graph & Presentation HTML Export.
 * Zero CDN, zero external requests, strict CSP, preserves Importance 1/2/3 widths, 6 line styles,
 * bidirectional/none arrows, optional grid toggle, and interactive Presentation Walkthrough bar.
 */
export function exportBlocOffline3DHtml(
  meta: BlocPortableExportMeta,
  doc: BlocDocument,
  opts?: BlocExportPrivacyOptions
): string {
  const portablePayload = buildPortableBlocPayload(meta, doc, opts);
  const portableJsonText = serializeJsonForScriptTag(portablePayload, true);

  const filterSet = opts?.onlyBlockIds;
  const sourceBlocks = filterSet ? doc.blocks.filter((b) => filterSet.has(b.id)) : doc.blocks;
  const sourceEdges = filterSet
    ? doc.edges.filter((e) => filterSet.has(e.source) && filterSet.has(e.target))
    : doc.edges;
  const gs = normalizeBlocGraphSettings(doc.graphSettings);
  const sizeMode = doc.viewSettings?.sizeMode3D || 'unique_neighbors';
  const metrics = computeBlockMetrics(sourceBlocks, sourceEdges, sizeMode);
  const pos3Map = resolve3DPositions(sourceBlocks, sourceEdges, sizeMode);
  const widthMult = gs.connectionWidthMultiplier ?? 1;

  const idMap = new Map<string, string>();
  sourceBlocks.forEach((b, i) => idMap.set(b.id, `b${i + 1}`));

  const viewerNodes = sourceBlocks.map((b) => {
    const m = metrics.get(b.id)!;
    const p = pos3Map.get(b.id) || { x: 0, y: 0, z: 0 };
    const count =
      sizeMode === 'incoming'
        ? m.incomingCount
        : sizeMode === 'outgoing'
          ? m.outgoingCount
          : m.uniqueNeighborCount;
    const compactRadius = computeCompactNodeRadius(
      count,
      gs.nodeScaleFactor3D,
      sizeMode,
      gs.scalingMode3D
    );
    return {
      id: idMap.get(b.id)!,
      title: b.title || b.id,
      description: opts?.includeDescriptions ? b.description || '' : '',
      latex: b.latex || '',
      color: b.color || '#3b82f6',
      x: p.x,
      y: p.y,
      z: p.z,
      radius: Number(compactRadius.toFixed(2)),
      uniqueNeighbors: m.uniqueNeighborCount,
      incoming: m.incomingCount,
      outgoing: m.outgoingCount,
    };
  });

  const viewerEdges = sourceEdges
    .map((e, i) => {
      const style = resolveEdgeStrokeStyle(e, widthMult);
      return {
        id: `e${i + 1}`,
        source: idMap.get(e.source) || '',
        target: idMap.get(e.target) || '',
        label: e.label || '',
        notes: opts?.includeDescriptions ? e.description || '' : '',
        color: e.color || '#94a3b8',
        importance: style.importance,
        width: style.effectiveWidth,
        line: style.line,
        dashArray: style.dashArrayNumbers,
        linecap: style.strokeLinecap,
        isDouble: style.isDouble,
        hasStartArrow: style.hasStartArrow,
        hasEndArrow: style.hasEndArrow,
      };
    })
    .filter((e) => e.source && e.target);

  const sanitizedPlans = ((portablePayload.chart as Record<string, unknown>).presentationPlans || []) as Array<{
    name: string;
    steps: Array<{ kind: string; targetId: string; speakerNotes?: string }>;
  }>;

  const viewerPayload = serializeJsonForScriptTag(
    {
      title: meta.title || 'Bloc 3D Chart',
      sizeMode,
      initialFilter: opts?.importanceFilter || 'all',
      initialPreset: gs.appearancePreset3D || 'clean_network',
      nodeScaleFactor3D: gs.nodeScaleFactor3D,
      camera: doc.camera3D || { position: [0, 80, 260], target: [0, 0, 0] },
      nodes: viewerNodes,
      edges: viewerEdges,
      plans: sanitizedPlans,
    },
    false
  );

  const svgFallback = exportBlocSvg(meta, doc, { ...opts, background: 'transparent' });
  const safeTitle = escapeHtml(meta.title || 'Bloc 3D Chart');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;" />
  <title>${safeTitle} — Procurator Bloc 3D Offline Viewer</title>
  <style>
    :root { --bg: #0b1120; --panel: #111827; --panel2: #1e293b; --border: #334155; --fg: #f8fafc; --muted: #94a3b8; --accent: #3b82f6; }
    body.light { --bg: #f1f5f9; --panel: #ffffff; --panel2: #f8fafc; --border: #cbd5e1; --fg: #0f172a; --muted: #475569; --accent: #2563eb; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); color: var(--fg); }
    .app { display: flex; flex-direction: column; width: 100%; height: 100%; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 14px; background: var(--panel); border-bottom: 1px solid var(--border); flex-wrap: wrap; z-index: 5; }
    .title { font-weight: 700; font-size: 14px; }
    .controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    input, select, button { font-family: inherit; font-size: 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--panel2); color: var(--fg); padding: 5px 9px; }
    button { cursor: pointer; }
    button:hover { border-color: var(--accent); }
    button.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
    canvas { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
    canvas:active { cursor: grabbing; }
    .fallback2d { display: none; position: absolute; inset: 0; overflow: auto; padding: 20px; background: var(--bg); }
    .fallback2d.show { display: grid; place-items: center; }
    .fallback2d svg { max-width: 100%; height: auto; }
    .hud-bottom { position: absolute; left: 12px; bottom: 12px; display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; pointer-events: none; max-width: calc(100% - 24px); }
    .card { pointer-events: auto; background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 12px; max-width: 320px; }
    .pres-bar { pointer-events: auto; position: absolute; bottom: 12px; right: 12px; background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 6px 10px; display: flex; align-items: center; gap: 6px; font-size: 12px; }
    .muted { color: var(--muted); font-size: 11px; }
    .tooltip { position: absolute; pointer-events: none; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; font-size: 11px; display: none; z-index: 10; max-width: 260px; }
    .app.theater { position: fixed; inset: 0; z-index: 9999; }
    .app.theater header, .app.theater footer, .app.theater .hud-bottom { display: none; }
    .fs-exit { display: none; position: fixed; top: 12px; right: 12px; z-index: 10000; }
    .app.theater .fs-exit, :fullscreen .fs-exit { display: inline-flex; align-items: center; gap: 6px; }
    footer { padding: 5px 14px; font-size: 11px; color: var(--muted); background: var(--panel); border-top: 1px solid var(--border); display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div>
        <div class="title" id="chartTitle">${safeTitle}</div>
        <div class="muted" id="chartStats"></div>
      </div>
      <div class="controls">
        <input id="searchBox" type="search" placeholder="Search block..." aria-label="Search block" />
        <select id="impSelect" aria-label="Importance filter">
          <option value="all">All Arrows</option>
          <option value="important_plus">Important+</option>
          <option value="primary_only">Primary Only</option>
        </select>
        <select id="hopSelect" aria-label="Neighborhood hops">
          <option value="1">1 hop</option>
          <option value="2">2 hops</option>
          <option value="3">3 hops</option>
        </select>
        <select id="presetSelect" aria-label="Appearance preset">
          <option value="clean_network">Clean Network</option>
          <option value="dimensional">Dimensional</option>
          <option value="technical">Technical</option>
          <option value="presentation">Presentation</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;cursor:pointer;">
          <input type="checkbox" id="gridToggle" /> Grid
        </label>
        <button type="button" id="fitBtn">Fit</button>
        <button type="button" id="resetBtn">Reset Camera</button>
        <button type="button" id="view2dBtn">2D View</button>
        <button type="button" id="themeBtn">Light / Dark</button>
        <button type="button" id="fsBtn">Full Screen</button>
      </div>
    </header>
    <button type="button" id="fsExitBtn" class="fs-exit">Exit Full Screen</button>
    <div class="stage">
      <canvas id="canvas3d"></canvas>
      <div id="fallback2d" class="fallback2d">${svgFallback}</div>
      <div id="tooltip" class="tooltip"></div>
      <div class="hud-bottom">
        <div class="card" id="detailCard">
          <div style="font-weight:600;margin-bottom:3px;" id="detailTitle">Click any sphere to inspect</div>
          <div class="muted" id="detailStats">Drag to orbit · Shift+drag or right-drag to pan · Scroll to zoom</div>
          <div style="margin-top:4px;white-space:pre-wrap;" id="detailDesc"></div>
        </div>
        <div class="card">
          <div style="font-weight:600;margin-bottom:2px;">Compact Matte Dots &amp; Arrows</div>
          <div class="muted">radius = ${gs.nodeScaleFactor3D.toFixed(2)} × (6 + 4 × √neighbors)</div>
          <div class="muted">Arrows: L1 Supporting (1.5px) · L2 Important (3px) · L3 Primary (5px)</div>
        </div>
      </div>
      <div class="pres-bar" id="presBar" style="display:none;">
        <span style="font-weight:600;" id="presLabel">Walkthrough</span>
        <button type="button" id="presPrev">Prev</button>
        <span class="muted" id="presStatus">Overview</span>
        <button type="button" id="presNext">Next</button>
        <button type="button" id="presOverview">Overview</button>
      </div>
    </div>
    <footer>
      <span>Procurator Bloc Offline 3D Viewer · Apache-2.0 · Zero network requests</span>
      <span>Re-import this .html file into Procurator Bloc to restore full native 2D &amp; 3D editing.</span>
    </footer>
  </div>
  <script id="${BLOC_DATA_SCRIPT_ID}" type="application/json">
${portableJsonText}
  </script>
  <script id="procurator-bloc-3d-runtime" type="application/json">
${viewerPayload}
  </script>
  <script>
  (function(){
    var dataEl = document.getElementById('procurator-bloc-3d-runtime');
    var sceneData = JSON.parse(dataEl.textContent || '{}');
    var nodes = sceneData.nodes || [];
    var edges = sceneData.edges || [];
    var plans = sceneData.plans || [];
    var nodeMap = {};
    for (var i = 0; i < nodes.length; i++) nodeMap[nodes[i].id] = nodes[i];

    var impSelect = document.getElementById('impSelect');
    impSelect.value = sceneData.initialFilter || 'all';
    var presetSelect = document.getElementById('presetSelect');
    if (presetSelect) presetSelect.value = sceneData.initialPreset || 'clean_network';
    var gridToggle = document.getElementById('gridToggle');
    var appEl = document.querySelector('.app');
    var fsBtn = document.getElementById('fsBtn');
    var fsExitBtn = document.getElementById('fsExitBtn');
    var statsEl = document.getElementById('chartStats');

    function getVisibleEdges() {
      var mode = impSelect.value || 'all';
      if (mode === 'all') return edges;
      var minImp = mode === 'primary_only' ? 3 : 2;
      return edges.filter(function(e){ return (e.importance || 2) >= minImp; });
    }

    var canvas = document.getElementById('canvas3d');
    var ctx = canvas.getContext('2d');
    var tooltip = document.getElementById('tooltip');
    var detailTitle = document.getElementById('detailTitle');
    var detailStats = document.getElementById('detailStats');
    var detailDesc = document.getElementById('detailDesc');
    var searchBox = document.getElementById('searchBox');
    var hopSelect = document.getElementById('hopSelect');
    var fallback2d = document.getElementById('fallback2d');
    var view2dBtn = document.getElementById('view2dBtn');

    var showing2D = false;
    var selectedId = null;
    var hoveredId = null;
    var projected = [];

    // Built-in presentation walkthrough state
    var presBar = document.getElementById('presBar');
    var presSteps = (plans.length && plans[0].steps && plans[0].steps.length) ? plans[0].steps : nodes.map(function(n){ return { kind: 'block', targetId: n.id }; });
    var presIdx = -1;
    if (nodes.length > 0) {
      presBar.style.display = 'flex';
      document.getElementById('presLabel').textContent = (plans.length && plans[0].name) ? plans[0].name : 'Walkthrough';
    }

    var initPos = (sceneData.camera && sceneData.camera.position) || [0, 80, 260];
    var initTarget = (sceneData.camera && sceneData.camera.target) || [0, 0, 0];
    var camTarget = { x: initTarget[0], y: initTarget[1], z: initTarget[2] };
    var dx0 = initPos[0] - camTarget.x, dy0 = initPos[1] - camTarget.y, dz0 = initPos[2] - camTarget.z;
    var camDist = Math.max(60, Math.sqrt(dx0*dx0 + dy0*dy0 + dz0*dz0) || 260);
    var camYaw = Math.atan2(dx0, dz0);
    var camPitch = Math.asin(Math.max(-0.95, Math.min(0.95, dy0 / camDist)));

    function fitCamera() {
      if (!nodes.length) { camTarget = { x: 0, y: 0, z: 0 }; camDist = 260; camYaw = 0.3; camPitch = 0.28; draw(); return; }
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        minX = Math.min(minX, n.x - n.radius); maxX = Math.max(maxX, n.x + n.radius);
        minY = Math.min(minY, n.y - n.radius); maxY = Math.max(maxY, n.y + n.radius);
        minZ = Math.min(minZ, n.z - n.radius); maxZ = Math.max(maxZ, n.z + n.radius);
      }
      camTarget = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
      var span = Math.max(60, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
      camDist = span * 1.45;
      draw();
    }

    function getHighlightSet(centerId, maxHops, visEdges) {
      if (!centerId) return null;
      var set = {}; set[centerId] = true;
      var frontier = [centerId];
      for (var h = 0; h < maxHops; h++) {
        var next = [];
        for (var i = 0; i < visEdges.length; i++) {
          var e = visEdges[i];
          if (frontier.indexOf(e.source) !== -1 && !set[e.target]) { set[e.target] = true; next.push(e.target); }
          if (frontier.indexOf(e.target) !== -1 && !set[e.source]) { set[e.source] = true; next.push(e.source); }
        }
        frontier = next;
        if (!frontier.length) break;
      }
      return set;
    }

    function projectPoint(x, y, z, w, h) {
      var cosY = Math.cos(-camYaw), sinY = Math.sin(-camYaw);
      var cosP = Math.cos(-camPitch), sinP = Math.sin(-camPitch);
      var rx = x - camTarget.x, ry = y - camTarget.y, rz = z - camTarget.z;
      var x1 = rx * cosY - rz * sinY;
      var z1 = rx * sinY + rz * cosY;
      var y2 = ry * cosP - z1 * sinP;
      var z2 = ry * sinP + z1 * cosP;
      var depth = camDist - z2;
      if (depth < 8) return null;
      var fov = Math.min(w, h) * 0.92;
      var scale = fov / depth;
      return { sx: w / 2 + x1 * scale, sy: h / 2 - y2 * scale, depth: depth, scale: scale };
    }

    function drawArrowHead(ex, ey, ux, uy, ah) {
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * ah - uy * ah * 0.5, ey - uy * ah + ux * ah * 0.5);
      ctx.lineTo(ex - ux * ah + uy * ah * 0.5, ey - uy * ah - ux * ah * 0.5);
      ctx.closePath();
      ctx.fill();
    }

    function draw() {
      var visEdges = getVisibleEdges();
      statsEl.textContent = nodes.length + ' blocks · ' + visEdges.length + (visEdges.length < edges.length ? '/' + edges.length : '') + ' arrows';
      if (showing2D || !ctx) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = canvas.clientWidth || 800, h = canvas.clientHeight || 500;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var isLight = document.body.classList.contains('light');
      ctx.fillStyle = isLight ? '#f1f5f9' : '#0b1120';
      ctx.fillRect(0, 0, w, h);

      if (gridToggle.checked) {
        ctx.save();
        ctx.strokeStyle = isLight ? 'rgba(148,163,184,0.22)' : 'rgba(51,65,85,0.35)';
        ctx.lineWidth = 1;
        for (var g = -240; g <= 240; g += 40) {
          var p1 = projectPoint(g, -90, -240, w, h), p2 = projectPoint(g, -90, 240, w, h);
          if (p1 && p2) { ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke(); }
          var p3 = projectPoint(-240, -90, g, w, h), p4 = projectPoint(240, -90, g, w, h);
          if (p3 && p4) { ctx.beginPath(); ctx.moveTo(p3.sx, p3.sy); ctx.lineTo(p4.sx, p4.sy); ctx.stroke(); }
        }
        ctx.restore();
      }

      var hops = Number(hopSelect.value || 1);
      var highlight = getHighlightSet(selectedId, hops, visEdges);
      var query = (searchBox.value || '').trim().toLowerCase();

      var projMap = {};
      projected = [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var p = projectPoint(n.x, n.y, n.z, w, h);
        if (!p) continue;
        var item = { node: n, sx: p.sx, sy: p.sy, depth: p.depth, sr: Math.max(4, n.radius * p.scale) };
        projMap[n.id] = item;
        projected.push(item);
      }

      for (var j = 0; j < visEdges.length; j++) {
        var e = visEdges[j];
        var ps = projMap[e.source], pt = projMap[e.target];
        if (!ps || !pt) continue;
        var active = !highlight || (highlight[e.source] && highlight[e.target]);
        ctx.save();
        ctx.globalAlpha = active ? 0.88 : 0.28;
        ctx.strokeStyle = e.color || (isLight ? '#475569' : '#94a3b8');
        ctx.lineWidth = e.width || 2;
        if (e.dashArray && e.dashArray.length) {
          ctx.setLineDash(e.dashArray);
          ctx.lineCap = e.linecap || 'round';
        }
        var vx = pt.sx - ps.sx, vy = pt.sy - ps.sy;
        var len = Math.hypot(vx, vy) || 1;
        var ux = vx / len, uy = vy / len;
        var nx = -uy, ny = ux;
        var sx = ps.sx + ux * ps.sr, sy = ps.sy + uy * ps.sr;
        var ex = pt.sx - ux * (pt.sr + 2), ey = pt.sy - uy * (pt.sr + 2);
        if (e.isDouble) {
          var off = Math.max(2, ctx.lineWidth * 0.7);
          ctx.lineWidth = Math.max(1, ctx.lineWidth * 0.65);
          ctx.beginPath(); ctx.moveTo(sx + nx * off, sy + ny * off); ctx.lineTo(ex + nx * off, ey + ny * off); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(sx - nx * off, sy - ny * off); ctx.lineTo(ex - nx * off, ey - ny * off); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        }
        var ah = Math.min(11, Math.max(5.5, 4 + (e.width || 2) * 0.9));
        ctx.setLineDash([]);
        ctx.fillStyle = ctx.strokeStyle;
        if (e.hasEndArrow !== false) drawArrowHead(ex, ey, ux, uy, ah);
        if (e.hasStartArrow) drawArrowHead(sx, sy, -ux, -uy, ah);
        if (e.label && active && len > 42) {
          ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
          ctx.font = '11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(e.label, (sx + ex) / 2, (sy + ey) / 2 - 5);
        }
        ctx.restore();
      }

      var activePreset = (presetSelect && presetSelect.value) || 'clean_network';
      var useFlatMatte = activePreset === 'clean_network' || activePreset === 'technical';
      projected.sort(function(a, b){ return b.depth - a.depth; });
      for (var k = 0; k < projected.length; k++) {
        var it = projected[k];
        var n = it.node;
        var isMatch = query && n.title.toLowerCase().indexOf(query) !== -1;
        var dim = (highlight && !highlight[n.id]) || (query && !isMatch);
        ctx.save();
        ctx.globalAlpha = dim ? 0.42 : 1;
        ctx.beginPath();
        ctx.arc(it.sx, it.sy, Math.max(2.5, it.sr), 0, Math.PI * 2);
        ctx.fillStyle = n.color || '#3b82f6';
        ctx.fill();
        if (!useFlatMatte) {
          // Soft diffuse matte shading overlay (no white specular highlight)
          ctx.save();
          ctx.clip();
          ctx.fillStyle = 'rgba(0,0,0,0.16)';
          ctx.beginPath();
          ctx.arc(it.sx + it.sr * 0.22, it.sy + it.sr * 0.22, Math.max(2, it.sr * 0.92), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        if (n.id === selectedId || n.id === hoveredId || isMatch) {
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2;
          ctx.strokeStyle = isLight ? '#2563eb' : '#60a5fa';
          ctx.beginPath();
          ctx.arc(it.sx, it.sy, Math.max(2.5, it.sr), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      var labelList = projected.slice().sort(function(a, b){
        var pa = (a.node.id === selectedId ? 3 : a.node.id === hoveredId ? 2 : 0);
        var pb = (b.node.id === selectedId ? 3 : b.node.id === hoveredId ? 2 : 0);
        if (pa !== pb) return pb - pa;
        return a.depth - b.depth;
      }).slice(0, 48);
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (var l = 0; l < labelList.length; l++) {
        var li = labelList[l];
        if (highlight && !highlight[li.node.id]) continue;
        ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
        ctx.fillText(li.node.title, li.sx, li.sy - li.sr - 6);
      }
    }

    function pickAt(clientX, clientY) {
      var rect = canvas.getBoundingClientRect();
      var x = clientX - rect.left, y = clientY - rect.top;
      for (var i = projected.length - 1; i >= 0; i--) {
        var it = projected[i];
        if (Math.hypot(x - it.sx, y - it.sy) <= Math.max(it.sr + 6, 10)) return it.node;
      }
      return null;
    }

    function updateDetails(node) {
      if (!node) {
        detailTitle.textContent = 'Click any sphere to inspect';
        detailStats.textContent = 'Drag to orbit · Shift+drag or right-drag to pan · Scroll to zoom';
        detailDesc.textContent = '';
        return;
      }
      detailTitle.textContent = node.title;
      detailStats.textContent = 'Unique neighbors: ' + node.uniqueNeighbors + ' · Incoming: ' + node.incoming + ' · Outgoing: ' + node.outgoing + ' · Radius: ' + node.radius;
      detailDesc.textContent = node.description || (node.latex ? 'Equation: ' + node.latex : '');
    }

    function applyPresStep(idx) {
      presIdx = idx;
      if (presIdx < 0 || presIdx >= presSteps.length) {
        presIdx = -1;
        selectedId = null;
        document.getElementById('presStatus').textContent = 'Overview';
        fitCamera();
        updateDetails(null);
        return;
      }
      var st = presSteps[presIdx];
      var node = st.kind === 'block' ? nodeMap[st.targetId] : null;
      if (node) {
        selectedId = node.id;
        camTarget = { x: node.x, y: node.y, z: node.z };
        camDist = Math.max(80, node.radius * 7);
        updateDetails(node);
      }
      document.getElementById('presStatus').textContent = 'Step ' + (presIdx + 1) + ' / ' + presSteps.length;
      draw();
    }

    document.getElementById('presPrev').addEventListener('click', function(){ applyPresStep(Math.max(0, presIdx - 1)); });
    document.getElementById('presNext').addEventListener('click', function(){ applyPresStep(Math.min(presSteps.length - 1, presIdx + 1)); });
    document.getElementById('presOverview').addEventListener('click', function(){ applyPresStep(-1); });

    var dragging = false, panning = false, lastX = 0, lastY = 0, moved = 0;
    canvas.addEventListener('pointerdown', function(e){
      dragging = true; panning = e.shiftKey || e.button === 2; lastX = e.clientX; lastY = e.clientY; moved = 0;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('contextmenu', function(e){ e.preventDefault(); });
    canvas.addEventListener('pointermove', function(e){
      if (dragging) {
        var dx = e.clientX - lastX, dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY; moved += Math.hypot(dx, dy);
        if (panning) {
          var panScale = camDist * 0.0018;
          camTarget.x -= Math.cos(camYaw) * dx * panScale;
          camTarget.z += Math.sin(camYaw) * dx * panScale;
          camTarget.y += dy * panScale;
        } else {
          camYaw += dx * 0.008;
          camPitch = Math.max(-1.4, Math.min(1.4, camPitch + dy * 0.008));
        }
        draw();
        return;
      }
      var hit = pickAt(e.clientX, e.clientY);
      hoveredId = hit ? hit.id : null;
      if (hit) {
        tooltip.style.display = 'block';
        tooltip.style.left = Math.min(window.innerWidth - 270, e.clientX + 12) + 'px';
        tooltip.style.top = Math.max(54, e.clientY - 12) + 'px';
        tooltip.textContent = hit.title + ' — ' + hit.uniqueNeighbors + ' neighbors (' + hit.incoming + ' in / ' + hit.outgoing + ' out)';
      } else {
        tooltip.style.display = 'none';
      }
      draw();
    });
    canvas.addEventListener('pointerup', function(e){
      if (dragging && moved < 5) {
        var hit = pickAt(e.clientX, e.clientY);
        selectedId = hit ? hit.id : null;
        updateDetails(hit);
        if (hit) { camTarget = { x: hit.x, y: hit.y, z: hit.z }; }
        draw();
      }
      dragging = false; panning = false;
    });
    canvas.addEventListener('wheel', function(e){
      e.preventDefault();
      camDist = Math.max(40, Math.min(2400, camDist * (e.deltaY > 0 ? 1.12 : 0.89)));
      draw();
    }, { passive: false });

    document.getElementById('fitBtn').addEventListener('click', fitCamera);
    document.getElementById('resetBtn').addEventListener('click', function(){
      selectedId = null; updateDetails(null);
      camTarget = { x: initTarget[0], y: initTarget[1], z: initTarget[2] };
      camDist = Math.max(60, Math.hypot(dx0, dy0, dz0) || 260);
      camYaw = Math.atan2(dx0, dz0);
      camPitch = Math.asin(Math.max(-0.95, Math.min(0.95, dy0 / camDist)));
      draw();
    });
    view2dBtn.addEventListener('click', function(){
      showing2D = !showing2D;
      fallback2d.classList.toggle('show', showing2D);
      view2dBtn.classList.toggle('active', showing2D);
      view2dBtn.textContent = showing2D ? '3D View' : '2D View';
      if (!showing2D) draw();
    });
    document.getElementById('themeBtn').addEventListener('click', function(){ document.body.classList.toggle('light'); draw(); });
    searchBox.addEventListener('input', function(){
      var q = searchBox.value.trim().toLowerCase();
      if (q) {
        for (var i = 0; i < nodes.length; i++) {
          if (nodes[i].title.toLowerCase().indexOf(q) !== -1) {
            selectedId = nodes[i].id;
            camTarget = { x: nodes[i].x, y: nodes[i].y, z: nodes[i].z };
            updateDetails(nodes[i]);
            break;
          }
        }
      }
      draw();
    });
    hopSelect.addEventListener('change', draw);
    impSelect.addEventListener('change', draw);
    if (presetSelect) presetSelect.addEventListener('change', draw);
    gridToggle.addEventListener('change', draw);
    function enterFs() {
      if (appEl && appEl.requestFullscreen) {
        appEl.requestFullscreen().catch(function(){ appEl.classList.add('theater'); draw(); });
      } else if (appEl) {
        appEl.classList.add('theater');
        draw();
      }
    }
    function exitFs() {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(function(){});
      }
      if (appEl) appEl.classList.remove('theater');
      draw();
    }
    if (fsBtn) fsBtn.addEventListener('click', function(){
      if (document.fullscreenElement || (appEl && appEl.classList.contains('theater'))) exitFs();
      else enterFs();
    });
    if (fsExitBtn) fsExitBtn.addEventListener('click', exitFs);
    document.addEventListener('fullscreenchange', draw);
    window.addEventListener('keydown', function(e){
      if (e.key === 'Escape' && appEl && appEl.classList.contains('theater')) exitFs();
    });
    window.addEventListener('resize', draw);
    fitCamera();
  })();
  </script>
</body>
</html>`;
}
