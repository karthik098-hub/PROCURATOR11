import { classifyEmbedUrl, escapeHtml, sanitizeHtmlSafe, stripHtmlToPlainText } from './domainLogic';
import type {
  CorruptedNoteBlockRecord,
  NoteCanvasObject,
  NoteDocumentPayload,
  NoteFolder,
  NoteImageCrop,
  NoteObjectKind,
  NoteObjectPlacement,
  NoteRecord,
  NoteWritingRegion,
} from './types';

export const NOTE_CANVAS_PADDING = 32;
export const NOTE_DEFAULT_CANVAS_WIDTH = 1120;
export const NOTE_DEFAULT_CANVAS_HEIGHT = 760;
export const NOTE_OBJECT_CLEARANCE = 10;
export const NOTE_MIN_READABLE_GAP = 180;
export const NOTE_DEFAULT_REGION_WIDTH = 440;
export const NOTE_MIN_REGION_WIDTH = 180;
export const NOTE_FLOW_WRAP_THRESHOLD = 280;

export interface CanvasRectBox {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ExclusionBand {
  yStart: number;
  yEnd: number;
  height: number;
  leftBlockWidth: number;
  rightBlockWidth: number;
  blockedFullWidth: boolean;
}

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface WritingPlacementResult {
  x: number;
  y: number;
  width: number;
  adjusted: boolean;
}

export interface MeasuredDimension {
  width: number;
  height: number;
}

export interface ResolvedWritingRegionLayout {
  region: NoteWritingRegion;
  x: number;
  y: number;
  width: number;
}

export function hasMeaningfulHtmlContent(html: string | null | undefined): boolean {
  if (!html) return false;
  if (/<(img|svg|table|hr)\b/i.test(html) || /pr-math-node|katex/i.test(html)) {
    return true;
  }
  const normalized = html
    .replace(/&nbsp;/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\u200B/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length > 0;
}

export function isSafeNoteImageSrc(src: string | null | undefined): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  return (
    trimmed.startsWith('/api/files/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:') ||
    /^data:image\/(?:png|jpe?g|webp|gif|bmp);base64,/i.test(trimmed)
  );
}

export function normalizeImageCrop(raw: Partial<NoteImageCrop> | null | undefined): NoteImageCrop | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = Math.max(0, Math.min(0.95, Number(raw.x) || 0));
  const y = Math.max(0, Math.min(0.95, Number(raw.y) || 0));
  const width = Math.max(0.05, Math.min(1 - x, Number(raw.width) || 1));
  const height = Math.max(0.05, Math.min(1 - y, Number(raw.height) || 1));
  if (x <= 0.001 && y <= 0.001 && width >= 0.999 && height >= 0.999) return null;
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  };
}

const VALID_OBJECT_KINDS = new Set<NoteObjectKind>(['textbox', 'image', 'embed', 'note_link']);
const VALID_PLACEMENTS = new Set<NoteObjectPlacement>(['inline', 'wrap', 'free']);

function stableFallbackHash(value: unknown, index: number): string {
  let str = '';
  try {
    str = JSON.stringify(value) || '';
  } catch {
    str = String(value);
  }
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `corrupt-${index}-${hash.toString(36)}`;
}

export function normalizeNoteDocument(
  raw: Partial<NoteDocumentPayload> | null | undefined
): NoteDocumentPayload {
  const rawObjects = Array.isArray(raw?.objects) ? raw.objects : [];
  const seenObjectIds = new Set<string>();
  const objects: NoteCanvasObject[] = [];
  const corruptedBlocks: CorruptedNoteBlockRecord[] = [];
  const seenCorruptedIds = new Set<string>();

  if (Array.isArray(raw?.corruptedBlocks)) {
    raw.corruptedBlocks.forEach((cb, idx) => {
      if (!cb || typeof cb !== 'object') return;
      const rec = cb as Partial<CorruptedNoteBlockRecord>;
      const id =
        typeof rec.id === 'string' && rec.id.trim().length > 0
          ? rec.id.trim()
          : stableFallbackHash(rec.rawRecord ?? rec, idx);
      if (seenCorruptedIds.has(id)) return;
      seenCorruptedIds.add(id);
      corruptedBlocks.push({
        id,
        reason: typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim() : 'Unreadable note block.',
        kindHint: typeof rec.kindHint === 'string' ? rec.kindHint : undefined,
        rawRecord: rec.rawRecord !== undefined ? rec.rawRecord : rec,
      });
    });
  }

  rawObjects.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      const cid = stableFallbackHash(entry, idx);
      if (!seenCorruptedIds.has(cid)) {
        seenCorruptedIds.add(cid);
        corruptedBlocks.push({
          id: cid,
          reason: 'Block entry was empty or not a valid object.',
          rawRecord: entry ?? null,
        });
      }
      return;
    }

    const o = entry as Partial<NoteCanvasObject> & Record<string, unknown>;
    const rawId = typeof o.id === 'string' ? o.id.trim() : '';
    const rawKind = typeof o.kind === 'string' ? (o.kind as NoteObjectKind) : null;

    if (!rawId || !rawKind || !VALID_OBJECT_KINDS.has(rawKind)) {
      const cid = rawId ? `corrupt-${rawId}` : stableFallbackHash(entry, idx);
      if (!seenCorruptedIds.has(cid)) {
        seenCorruptedIds.add(cid);
        corruptedBlocks.push({
          id: cid,
          reason: !rawId
            ? 'Block is missing a valid identifier.'
            : `Unsupported or corrupted block type "${String(o.kind ?? 'unknown')}".`,
          kindHint: typeof o.kind === 'string' ? o.kind : undefined,
          rawRecord: entry,
        });
      }
      return;
    }

    // Preserve existing IDs; deterministically disambiguate only genuine duplicate IDs
    let uniqueId = rawId;
    if (seenObjectIds.has(uniqueId)) {
      let suffix = 2;
      while (seenObjectIds.has(`${rawId}-dup${suffix}`)) suffix += 1;
      uniqueId = `${rawId}-dup${suffix}`;
    }
    seenObjectIds.add(uniqueId);

    const placement: NoteObjectPlacement = VALID_PLACEMENTS.has(o.placement as NoteObjectPlacement)
      ? (o.placement as NoteObjectPlacement)
      : 'inline';
    const safeX = Number.isFinite(Number(o.x)) ? Math.round(Number(o.x)) : 48;
    const safeY = Number.isFinite(Number(o.y)) ? Math.round(Number(o.y)) : 80;
    const safeLayer = Number.isFinite(Number(o.layer)) ? Math.max(0, Math.round(Number(o.layer))) : idx + 1;
    const safeDisplayMode =
      o.displayMode === 'collapsed' || o.displayMode === 'compact' || o.displayMode === 'expanded'
        ? o.displayMode
        : 'expanded';
    const safeTitle = typeof o.title === 'string' ? o.title : '';

    if (rawKind !== 'image') {
      const safeWidth = Math.max(120, Math.round(Number(o.width) || (rawKind === 'embed' ? 440 : 340)));
      const safeHeight = Math.max(40, Math.round(Number(o.height) || (rawKind === 'embed' ? 240 : 140)));
      objects.push({
        ...(o as NoteCanvasObject),
        id: uniqueId,
        kind: rawKind,
        placement,
        x: safeX,
        y: safeY,
        width: safeWidth,
        height: safeHeight,
        layer: safeLayer,
        locked: Boolean(o.locked),
        displayMode: safeDisplayMode,
        title: safeTitle,
        ...(o.htmlContent !== undefined ? { htmlContent: sanitizeHtmlSafe(String(o.htmlContent || '')) } : {}),
        autoHeight: rawKind === 'textbox' ? o.autoHeight !== false : o.autoHeight,
      });
      return;
    }

    const rawImageUrl = typeof o.imageUrl === 'string' ? o.imageUrl : '';
    const rawUrl = typeof o.url === 'string' ? o.url : '';
    const cleanSrc =
      rawImageUrl && isSafeNoteImageSrc(rawImageUrl)
        ? rawImageUrl
        : rawUrl && isSafeNoteImageSrc(rawUrl)
        ? rawUrl
        : o.imageFileId && typeof o.imageFileId === 'string' && o.imageFileId.trim()
        ? `/api/files/${encodeURIComponent(o.imageFileId.trim())}/content`
        : '';

    objects.push({
      ...(o as NoteCanvasObject),
      id: uniqueId,
      kind: 'image',
      placement,
      x: safeX,
      y: safeY,
      width: Math.max(24, Math.round(Number(o.width) || 320)),
      height: Math.max(24, Math.round(Number(o.height) || 220)),
      layer: safeLayer,
      locked: Boolean(o.locked),
      displayMode: safeDisplayMode,
      title: safeTitle || (typeof o.originalFileName === 'string' ? o.originalFileName : 'Image'),
      naturalWidth: o.naturalWidth ? Math.max(1, Math.round(Number(o.naturalWidth))) : undefined,
      naturalHeight: o.naturalHeight ? Math.max(1, Math.round(Number(o.naturalHeight))) : undefined,
      aspectLocked: o.aspectLocked !== false,
      rotation: Number.isFinite(Number(o.rotation)) ? Number(o.rotation) % 360 : 0,
      crop: normalizeImageCrop(o.crop),
      wrapMode: o.wrapMode || (placement === 'wrap' ? 'square' : placement === 'inline' ? 'inline' : 'free'),
      align: o.align || 'left',
      imageFileId: typeof o.imageFileId === 'string' && o.imageFileId.trim() ? o.imageFileId.trim() : o.imageFileId ?? null,
      imageUrl: cleanSrc || undefined,
      url: cleanSrc || rawUrl || undefined,
    });
  });

  const seenRegionIds = new Set<string>();
  const writingRegions: NoteWritingRegion[] = [];
  if (Array.isArray(raw?.writingRegions)) {
    raw.writingRegions.forEach((r) => {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id.trim()) return;
      let rid = r.id.trim();
      if (seenRegionIds.has(rid)) {
        let suffix = 2;
        while (seenRegionIds.has(`${rid}-dup${suffix}`)) suffix += 1;
        rid = `${rid}-dup${suffix}`;
      }
      seenRegionIds.add(rid);
      writingRegions.push({
        id: rid,
        x: Math.max(NOTE_CANVAS_PADDING, Math.round(Number(r.x) || NOTE_CANVAS_PADDING)),
        y: Math.max(NOTE_CANVAS_PADDING, Math.round(Number(r.y) || NOTE_CANVAS_PADDING)),
        width: Math.max(NOTE_MIN_REGION_WIDTH, Math.round(Number(r.width) || NOTE_DEFAULT_REGION_WIDTH)),
        htmlContent: sanitizeHtmlSafe(String(r.htmlContent || '')),
        createdAt: r.createdAt ? String(r.createdAt) : undefined,
      });
    });
  }

  return {
    schemaVersion: writingRegions.length > 0 ? Math.max(3, Number(raw?.schemaVersion) || 3) : Number(raw?.schemaVersion) || 2,
    flowHtml: sanitizeHtmlSafe(String(raw?.flowHtml || '')),
    writingRegions,
    objects,
    ...(corruptedBlocks.length > 0 ? { corruptedBlocks } : {}),
    canvasWidth: Math.max(640, Number(raw?.canvasWidth) || NOTE_DEFAULT_CANVAS_WIDTH),
    canvasHeight: Math.max(480, Number(raw?.canvasHeight) || NOTE_DEFAULT_CANVAS_HEIGHT),
  };
}

export function validateNoteRecordBoundary(raw: unknown): NoteRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<NoteRecord>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  return {
    id: r.id.trim(),
    title: typeof r.title === 'string' && r.title.trim() ? r.title : 'Untitled Note',
    folderId: typeof r.folderId === 'string' && r.folderId.trim() ? r.folderId : null,
    pinned: Boolean(r.pinned),
    parentNoteId: typeof r.parentNoteId === 'string' && r.parentNoteId.trim() ? r.parentNoteId : null,
    parentBoxId: typeof r.parentBoxId === 'string' && r.parentBoxId.trim() ? r.parentBoxId : null,
    sharedContentId: typeof r.sharedContentId === 'string' ? r.sharedContentId : '',
    document: normalizeNoteDocument(r.document),
    plainTextExcerpt: typeof r.plainTextExcerpt === 'string' ? r.plainTextExcerpt : '',
    revision: Number.isFinite(Number(r.revision)) ? Math.max(1, Number(r.revision)) : 1,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
    deletedAt: typeof r.deletedAt === 'string' ? r.deletedAt : null,
  };
}

export function validateNoteFolderBoundary(raw: unknown): NoteFolder | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<NoteFolder>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  return {
    id: r.id.trim(),
    name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Folder',
    parentId: typeof r.parentId === 'string' && r.parentId.trim() ? r.parentId : null,
    archived: Boolean(r.archived),
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    deletedAt: typeof r.deletedAt === 'string' ? r.deletedAt : null,
  };
}

/**
 * Converts browser viewport pointer coordinates to logical canvas coordinates,
 * accurately accounting for CSS zoom scale and scroll offsets via canvas.getBoundingClientRect().
 */
export function clientPointToCanvasLogical(
  clientX: number,
  clientY: number,
  canvasRect: Pick<DOMRect, 'left' | 'top'>,
  zoomPercent: number
): LayoutPoint {
  const scale = Math.max(0.25, zoomPercent / 100);
  return {
    x: Math.round((clientX - canvasRect.left) / scale),
    y: Math.round((clientY - canvasRect.top) / scale),
  };
}

/**
 * Computes deterministic non-overlapping canvas placements for `wrap` objects
 * anchored inside the prose area [NOTE_CANVAS_PADDING .. canvasWidth - NOTE_CANVAS_PADDING].
 */
export function computeWrapObjectPlacements(
  objects: NoteCanvasObject[],
  measuredSizes: Record<string, MeasuredDimension>,
  canvasWidth: number,
  startY: number = NOTE_CANVAS_PADDING
): Record<string, CanvasRectBox> {
  const result: Record<string, CanvasRectBox> = {};
  const innerLeft = NOTE_CANVAS_PADDING;
  const innerRight = Math.max(innerLeft + 320, canvasWidth - NOTE_CANVAS_PADDING);
  const gapY = 14;

  let leftCursorY = startY;
  let rightCursorY = startY;

  const wraps = objects
    .filter((o) => o.placement === 'wrap')
    .slice()
    .sort((a, b) => a.layer - b.layer);

  for (const obj of wraps) {
    const measured = measuredSizes[obj.id];
    const width = Math.min(
      Math.max(160, obj.width || 300),
      Math.max(160, innerRight - innerLeft)
    );
    const height = Math.max(
      36,
      measured?.height || (obj.displayMode === 'collapsed' ? 40 : obj.height || 140)
    );
    const side = obj.wrapSide === 'right' ? 'right' : 'left';
    const x = side === 'right' ? innerRight - width : innerLeft;
    const y = side === 'right' ? rightCursorY : leftCursorY;

    if (side === 'right') {
      rightCursorY = y + height + gapY;
    } else {
      leftCursorY = y + height + gapY;
    }

    result[obj.id] = {
      id: obj.id,
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
      width,
      height,
    };
  }

  return result;
}

/**
 * Resolves exclusion rectangles (with uniform clearance) for all visible objects
 * (`inline`, `wrap`, `free`) in canvas logical coordinates.
 */
export function buildObjectExclusionRects(
  objects: NoteCanvasObject[],
  measuredSizes: Record<string, MeasuredDimension>,
  wrapPlacements: Record<string, CanvasRectBox>,
  inlinePositions: Record<string, CanvasRectBox>,
  clearance: number = NOTE_OBJECT_CLEARANCE
): CanvasRectBox[] {
  const rects: CanvasRectBox[] = [];
  for (const obj of objects) {
    const measured = measuredSizes[obj.id];
    const baseHeight = measured?.height || (obj.displayMode === 'collapsed' ? 40 : obj.height || 120);
    const baseWidth = measured?.width || obj.width || 300;

    let left = obj.x;
    let top = obj.y;
    let width = baseWidth;
    let height = baseHeight;

    if (obj.placement === 'wrap' && wrapPlacements[obj.id]) {
      left = wrapPlacements[obj.id].left;
      top = wrapPlacements[obj.id].top;
      width = wrapPlacements[obj.id].width;
      height = wrapPlacements[obj.id].height;
    } else if (obj.placement === 'inline') {
      if (inlinePositions[obj.id]) {
        left = inlinePositions[obj.id].left;
        top = inlinePositions[obj.id].top;
        width = inlinePositions[obj.id].width;
        height = inlinePositions[obj.id].height;
      } else {
        // Inline objects without DOM measurements yet sit below flow text; keep fallback safe
        continue;
      }
    }

    // Top-and-bottom wrap image claims the entire horizontal band width so prose never squeezes beside it
    const isTopBottom = obj.kind === 'image' && obj.wrapMode === 'top_bottom';
    const l = isTopBottom ? 0 : Math.max(0, left - clearance);
    const t = Math.max(0, top - clearance);
    const r = isTopBottom ? 100_000 : left + width + clearance;
    const b = top + height + clearance;
    rects.push({
      id: obj.id,
      left: l,
      top: t,
      right: r,
      bottom: b,
      width: r - l,
      height: b - t,
    });
  }
  return rects;
}

/**
 * Sweep-line collision calculator: divides [regionTop .. maxBottom] into contiguous horizontal
 * bands and returns the widest readable text column per band (or blockedFullWidth if no readable
 * column remains), ensuring normal text never renders behind or squeezes unreadably over objects.
 */
export function computeRegionExclusionBands(
  regionLeft: number,
  regionRight: number,
  regionTop: number,
  maxBottom: number,
  obstacles: CanvasRectBox[],
  minReadableWidth: number = NOTE_MIN_READABLE_GAP
): ExclusionBand[] {
  const regionWidth = Math.max(0, Math.round(regionRight - regionLeft));
  if (regionWidth <= 0) return [];

  const relevant = obstacles.filter(
    (o) => o.bottom > regionTop && o.top < maxBottom && o.right > regionLeft && o.left < regionRight
  );
  if (relevant.length === 0) return [];

  const effectiveMaxBottom = Math.min(
    maxBottom,
    Math.max(...relevant.map((o) => Math.ceil(o.bottom)))
  );
  if (effectiveMaxBottom <= regionTop) return [];

  const yPoints = new Set<number>([Math.round(regionTop), Math.round(effectiveMaxBottom)]);
  for (const obs of relevant) {
    const t = Math.max(Math.round(regionTop), Math.floor(obs.top));
    const b = Math.min(Math.round(effectiveMaxBottom), Math.ceil(obs.bottom));
    if (b > t) {
      yPoints.add(t);
      yPoints.add(b);
    }
  }

  const sortedYs = Array.from(yPoints).sort((a, b) => a - b);
  const rawBands: ExclusionBand[] = [];

  for (let i = 0; i < sortedYs.length - 1; i++) {
    const yStart = sortedYs[i];
    const yEnd = sortedYs[i + 1];
    const height = yEnd - yStart;
    if (height <= 0) continue;

    const active = relevant
      .filter((o) => o.top < yEnd && o.bottom > yStart)
      .map((o) => ({
        start: Math.max(regionLeft, o.left),
        end: Math.min(regionRight, o.right),
      }))
      .filter((iv) => iv.end > iv.start)
      .sort((a, b) => a.start - b.start);

    if (active.length === 0) {
      rawBands.push({
        yStart,
        yEnd,
        height,
        leftBlockWidth: 0,
        rightBlockWidth: 0,
        blockedFullWidth: false,
      });
      continue;
    }

    // Merge overlapping horizontal obstacle segments
    const merged: Array<{ start: number; end: number }> = [active[0]];
    for (let j = 1; j < active.length; j++) {
      const prev = merged[merged.length - 1];
      const curr = active[j];
      if (curr.start <= prev.end) {
        prev.end = Math.max(prev.end, curr.end);
      } else {
        merged.push({ ...curr });
      }
    }

    // Compute remaining free horizontal intervals
    const gaps: Array<{ start: number; end: number; width: number }> = [];
    let cursor = regionLeft;
    for (const block of merged) {
      if (block.start > cursor) {
        gaps.push({ start: cursor, end: block.start, width: block.start - cursor });
      }
      cursor = Math.max(cursor, block.end);
    }
    if (cursor < regionRight) {
      gaps.push({ start: cursor, end: regionRight, width: regionRight - cursor });
    }

    gaps.sort((a, b) => b.width - a.width);
    const bestGap = gaps[0];

    if (!bestGap || bestGap.width < Math.min(minReadableWidth, regionWidth)) {
      rawBands.push({
        yStart,
        yEnd,
        height,
        leftBlockWidth: Math.max(0, regionWidth - 1),
        rightBlockWidth: 0,
        blockedFullWidth: true,
      });
    } else {
      rawBands.push({
        yStart,
        yEnd,
        height,
        leftBlockWidth: Math.max(0, Math.round(bestGap.start - regionLeft)),
        rightBlockWidth: Math.max(0, Math.round(regionRight - bestGap.end)),
        blockedFullWidth: false,
      });
    }
  }

  // Merge adjacent identical bands
  const compacted: ExclusionBand[] = [];
  for (const band of rawBands) {
    const prev = compacted[compacted.length - 1];
    if (
      prev &&
      prev.leftBlockWidth === band.leftBlockWidth &&
      prev.rightBlockWidth === band.rightBlockWidth &&
      prev.blockedFullWidth === band.blockedFullWidth
    ) {
      prev.yEnd = band.yEnd;
      prev.height += band.height;
    } else {
      compacted.push({ ...band });
    }
  }

  return compacted;
}

/**
 * Finds the free horizontal gaps [start, end] within [leftBound, rightBound] across vertical span [yTop, yBottom].
 */
export function findFreeHorizontalGaps(
  leftBound: number,
  rightBound: number,
  yTop: number,
  yBottom: number,
  obstacles: CanvasRectBox[]
): Array<{ start: number; end: number; width: number }> {
  const active = obstacles
    .filter((o) => o.bottom > yTop && o.top < yBottom && o.right > leftBound && o.left < rightBound)
    .map((o) => ({ start: Math.max(leftBound, o.left), end: Math.min(rightBound, o.right) }))
    .filter((iv) => iv.end > iv.start)
    .sort((a, b) => a.start - b.start);

  if (active.length === 0) {
    return [{ start: leftBound, end: rightBound, width: Math.max(0, rightBound - leftBound) }];
  }

  const merged: Array<{ start: number; end: number }> = [active[0]];
  for (let i = 1; i < active.length; i++) {
    const prev = merged[merged.length - 1];
    if (active[i].start <= prev.end) {
      prev.end = Math.max(prev.end, active[i].end);
    } else {
      merged.push({ ...active[i] });
    }
  }

  const gaps: Array<{ start: number; end: number; width: number }> = [];
  let cursor = leftBound;
  for (const m of merged) {
    if (m.start > cursor) {
      gaps.push({ start: cursor, end: m.start, width: m.start - cursor });
    }
    cursor = Math.max(cursor, m.end);
  }
  if (cursor < rightBound) {
    gaps.push({ start: cursor, end: rightBound, width: rightBound - cursor });
  }
  return gaps;
}

/**
 * Given a user click at logical canvas coordinates (clickX, clickY), resolves a readable,
 * non-overlapping writing region placement (x, y, width) or shifts to the nearest valid slot.
 */
export function resolveValidWritingPlacement(
  clickX: number,
  clickY: number,
  canvasWidth: number,
  obstacles: CanvasRectBox[],
  existingRegionRects: CanvasRectBox[] = []
): WritingPlacementResult {
  const innerLeft = NOTE_CANVAS_PADDING;
  const innerRight = Math.max(innerLeft + NOTE_MIN_REGION_WIDTH, canvasWidth - NOTE_CANVAS_PADDING);
  const allAvoid = [...obstacles, ...existingRegionRects];

  const baseY = Math.max(NOTE_CANVAS_PADDING, Math.round(clickY - 10));
  const clampedX = Math.max(innerLeft, Math.min(innerRight - NOTE_MIN_REGION_WIDTH, Math.round(clickX)));
  const rowHeight = 28;

  const tryAtY = (candidateY: number): { x: number; width: number; exactHit: boolean } | null => {
    const gaps = findFreeHorizontalGaps(innerLeft, innerRight, candidateY, candidateY + rowHeight, allAvoid).filter(
      (g) => g.width >= NOTE_MIN_REGION_WIDTH
    );
    if (gaps.length === 0) return null;

    // Prefer gap directly containing clickX
    const containing = gaps.find((g) => clickX >= g.start && clickX <= g.end);
    if (containing) {
      const startX = Math.min(
        Math.max(containing.start, Math.round(clickX)),
        containing.end - NOTE_MIN_REGION_WIDTH
      );
      const width = Math.min(NOTE_DEFAULT_REGION_WIDTH, containing.end - startX);
      return { x: Math.round(startX), width: Math.round(Math.max(NOTE_MIN_REGION_WIDTH, width)), exactHit: true };
    }

    // Pick closest readable gap horizontally
    const sortedByDist = [...gaps].sort((a, b) => {
      const da = clickX < a.start ? a.start - clickX : clickX - a.end;
      const db = clickX < b.start ? b.start - clickX : clickX - b.end;
      return da - db;
    });
    const best = sortedByDist[0];
    const startX = clickX > best.end ? Math.max(best.start, best.end - NOTE_MIN_REGION_WIDTH) : best.start;
    const width = Math.min(NOTE_DEFAULT_REGION_WIDTH, best.end - startX);
    return { x: Math.round(startX), width: Math.round(Math.max(NOTE_MIN_REGION_WIDTH, width)), exactHit: false };
  };

  const atClickedY = tryAtY(baseY);
  if (atClickedY) {
    return {
      x: atClickedY.x,
      y: baseY,
      width: atClickedY.width,
      adjusted: !atClickedY.exactHit || Math.abs(atClickedY.x - clampedX) > 4,
    };
  }

  // Scan downward just below obstructing rectangles
  const candidateYs = Array.from(
    new Set(
      allAvoid
        .filter((o) => o.bottom >= baseY)
        .map((o) => Math.ceil(o.bottom) + 4)
    )
  ).sort((a, b) => a - b);

  for (const cy of candidateYs) {
    const found = tryAtY(cy);
    if (found) {
      return { x: found.x, y: cy, width: found.width, adjusted: true };
    }
  }

  const maxBottom = allAvoid.reduce((m, o) => Math.max(m, Math.ceil(o.bottom) + 8), baseY);
  return {
    x: innerLeft,
    y: maxBottom,
    width: Math.min(NOTE_DEFAULT_REGION_WIDTH, innerRight - innerLeft),
    adjusted: true,
  };
}

/**
 * Resolves writing regions in deterministic reading order (y asc, x asc), ensuring that
 * top flow text and earlier writing regions do not cover lower writing regions when they expand.
 */
export function resolveWritingRegionsFlowLayout(
  regions: NoteWritingRegion[],
  flowBottomY: number,
  measuredRegionHeights: Record<string, number>
): ResolvedWritingRegionLayout[] {
  const sorted = regions.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  const results: ResolvedWritingRegionLayout[] = [];

  for (const region of sorted) {
    let resolvedY = Math.max(NOTE_CANVAS_PADDING, region.y);

    // If region begins near the left flow column (would sit directly under full-width prose)
    // and top flow prose expands past its stored top, push cleanly below prose.
    if (region.x < NOTE_CANVAS_PADDING + NOTE_FLOW_WRAP_THRESHOLD && flowBottomY > resolvedY) {
      resolvedY = Math.ceil(flowBottomY) + 10;
    }

    // Avoid overlapping any earlier writing region whose X-span intersects
    const regionLeft = region.x;
    const regionRight = region.x + region.width;
    for (const prev of placed) {
      const horizOverlap = prev.left < regionRight && prev.right > regionLeft;
      if (horizOverlap && prev.bottom + 8 > resolvedY) {
        resolvedY = Math.ceil(prev.bottom) + 8;
      }
    }

    const h = Math.max(28, measuredRegionHeights[region.id] || 32);
    placed.push({
      left: regionLeft,
      right: regionRight,
      top: resolvedY,
      bottom: resolvedY + h,
    });

    results.push({
      region,
      x: region.x,
      y: resolvedY,
      width: region.width,
    });
  }

  return results;
}

// --- Canonical Box Title Resolution (Single Title Rule) ---

export function resolveObjectDisplayTitle(
  obj: NoteCanvasObject,
  linkedNoteTitle?: string | null
): string {
  const custom = (obj.title || '').trim();
  if (custom) return custom;
  if (obj.kind === 'note_link' && linkedNoteTitle?.trim()) {
    return linkedNoteTitle.trim();
  }
  if (obj.kind === 'embed' && obj.url) {
    return classifyEmbedUrl(obj.url).titleHint;
  }
  if (obj.kind === 'image') return custom || obj.altText?.trim() || 'Image';
  if (obj.kind === 'textbox') return 'Text Box';
  if (obj.kind === 'note_link') return 'Linked Note';
  return 'Untitled Box';
}

export interface NoteOutlineHeading {
  id: string;
  level: number;
  text: string;
  source: 'flow' | 'region' | 'object';
  sourceId?: string;
  yHint?: number;
}

export function extractNoteHeadings(doc: NoteDocumentPayload): NoteOutlineHeading[] {
  const normalized = normalizeNoteDocument(doc);
  const headings: NoteOutlineHeading[] = [];
  let seq = 0;

  const scanHtml = (html: string, source: 'flow' | 'region' | 'object', sourceId?: string, yHint?: number) => {
    if (!html) return;
    const re = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const text = decodeHtmlEntities(stripHtmlToPlainText(m[2])).trim();
      if (text) {
        seq += 1;
        headings.push({
          id: `hd-${seq}`,
          level: Math.max(1, Math.min(6, Number(m[1]) || 2)),
          text,
          source,
          sourceId,
          yHint,
        });
      }
    }
  };

  scanHtml(normalized.flowHtml, 'flow', undefined, NOTE_CANVAS_PADDING);
  for (const r of (normalized.writingRegions || []).slice().sort((a, b) => a.y - b.y)) {
    scanHtml(r.htmlContent, 'region', r.id, r.y);
  }
  for (const o of normalized.objects.slice().sort((a, b) => a.y - b.y)) {
    if (o.kind === 'textbox') {
      if (o.title?.trim()) {
        seq += 1;
        headings.push({ id: `hd-${seq}`, level: 2, text: o.title.trim(), source: 'object', sourceId: o.id, yHint: o.y });
      }
      scanHtml(o.htmlContent || '', 'object', o.id, o.y);
    }
  }
  return headings;
}

export function shouldShowSecondaryNoteTitle(
  headerDisplayTitle: string,
  targetNoteTitle: string
): boolean {
  const normA = headerDisplayTitle.trim().toLowerCase();
  const normB = targetNoteTitle.trim().toLowerCase();
  return Boolean(normB && normA !== normB);
}

// --- Predictable Reading-Order Extraction & Exports ---

export function extractNotePlainText(doc: NoteDocumentPayload): string {
  const normalized = normalizeNoteDocument(doc);
  const parts: string[] = [];

  const flowPlain = stripHtmlToPlainText(normalized.flowHtml);
  if (flowPlain) parts.push(flowPlain);

  const regions = (normalized.writingRegions || [])
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const r of regions) {
    const txt = stripHtmlToPlainText(r.htmlContent);
    if (txt) parts.push(txt);
  }

  const objects = normalized.objects
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const o of objects) {
    const title = resolveObjectDisplayTitle(o);
    const body = stripHtmlToPlainText(o.htmlContent || o.url || o.altText || '');
    const combined = [title, body].filter(Boolean).join(' ').trim();
    if (combined) parts.push(combined);
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function convertHtmlToExportText(html: string, format: 'txt' | 'md'): string {
  if (!html) return '';
  let processed = html;
  if (format === 'md') {
    processed = processed.replace(
      /<div[^>]*\bclass="[^"]*pr-math-node[^"]*"[^>]*data-latex="([^"]*)"[^>]*>[\s\S]*?<\/div>/gi,
      (_match, latex) => `\n\n$$\n${decodeHtmlEntities(latex)}\n$$\n\n`
    );
    processed = processed.replace(
      /<span[^>]*\bclass="[^"]*pr-math-node[^"]*"[^>]*data-latex="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi,
      (_match, latex) => `$${decodeHtmlEntities(latex)}$`
    );
    processed = processed.replace(/<img\b([^>]*)>/gi, (_m, attrs) => {
      const srcM = String(attrs).match(/\bsrc=["']([^"']*)["']/i);
      const altM = String(attrs).match(/\balt=["']([^"']*)["']/i);
      const alt = decodeHtmlEntities(altM?.[1] || 'Image');
      const src = decodeHtmlEntities(srcM?.[1] || '');
      return src ? `\n\n![${alt}](${src})\n\n` : `\n\n[Image: ${alt}]\n\n`;
    });
    processed = processed
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<\/h[1-6]>/gi, '\n\n')
      .replace(/<[^>]+>/g, '');
    return processed.replace(/\n{3,}/g, '\n\n').trim();
  } else {
    processed = processed.replace(
      /<(?:div|span)[^>]*\bclass="[^"]*pr-math-node[^"]*"[^>]*data-latex="([^"]*)"[^>]*>[\s\S]*?<\/(?:div|span)>/gi,
      (_match, latex) => ` ${decodeHtmlEntities(latex)} `
    );
    processed = processed.replace(/<img\b([^>]*)>/gi, (_m, attrs) => {
      const altM = String(attrs).match(/\balt=["']([^"']*)["']/i);
      const alt = decodeHtmlEntities(altM?.[1] || 'Image');
      return ` [Image: ${alt}] `;
    });
    return stripHtmlToPlainText(processed);
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function buildNoteTextExport(
  noteTitle: string,
  doc: NoteDocumentPayload,
  format: 'txt' | 'md',
  resolveLinkedTitle?: (targetNoteId: string) => string | undefined
): string {
  const normalized = normalizeNoteDocument(doc);
  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# ${noteTitle}`, '');
  } else {
    lines.push(noteTitle, '='.repeat(Math.max(4, noteTitle.length)), '');
  }

  const flowText = convertHtmlToExportText(normalized.flowHtml, format);
  if (flowText) {
    lines.push(flowText, '');
  }

  const regions = (normalized.writingRegions || [])
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const r of regions) {
    const t = convertHtmlToExportText(r.htmlContent, format);
    if (t) lines.push(t, '');
  }

  const orderedObjects = normalized.objects
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const o of orderedObjects) {
    const linkedTitle = o.targetNoteId && resolveLinkedTitle ? resolveLinkedTitle(o.targetNoteId) : undefined;
    const title = resolveObjectDisplayTitle(o, linkedTitle);
    if (o.kind === 'image') {
      const src = o.imageUrl || o.url || '';
      if (format === 'md') {
        lines.push(`![${title}](${src})`, '');
      } else {
        lines.push(`[Image: ${title}]`, src, '');
      }
    } else if (o.kind === 'embed' && o.url) {
      if (format === 'md') {
        lines.push(`### ${title}`, `[${o.url}](${o.url})`, '');
      } else {
        lines.push(`[${title}]`, o.url, '');
      }
    } else if (o.kind === 'note_link') {
      const targetInfo =
        linkedTitle && shouldShowSecondaryNoteTitle(title, linkedTitle) ? `Linked Note: ${linkedTitle}` : 'Internal Note Link';
      lines.push(format === 'md' ? `### ${title}` : `[${title}]`, targetInfo, '');
    } else {
      const body = convertHtmlToExportText(o.htmlContent || '', format);
      lines.push(format === 'md' ? `### ${title}` : `[${title}]`, body, '');
    }
  }

  return lines.join('\n').trim() + '\n';
}

export interface NoteExportRenderOptions {
  embeddedKatexCss?: string;
  resolvedImageMap?: Record<string, string>;
  includeTitle?: boolean;
  includeBoxHeaders?: boolean;
  backgroundMode?: 'theme' | 'white' | 'black' | 'transparent' | 'custom';
  customBackground?: string;
  themeColors?: {
    appBg?: string;
    canvasBg?: string;
    textPrimary?: string;
    heading?: string;
    border?: string;
    panelBg?: string;
    accent?: string;
  };
  autoCropWhitespace?: boolean;
  padding?: number;
  selectedObjectIds?: string[];
  clipRect?: { x: number; y: number; width: number; height: number };
}

const FALLBACK_KATEX_EXPORT_CSS = `
.katex{font:normal 1.15em KaTeX_Main,Times New Roman,serif;line-height:1.2;text-indent:0;text-rendering:auto;}
.katex-display{display:block;margin:0.8em 0;text-align:center;}
.katex .katex-mathml{position:absolute;clip:rect(1px,1px,1px,1px);padding:0;border:0;height:1px;width:1px;overflow:hidden;}
.katex .mfrac>span>span{text-align:center;}
.katex .mfrac .frac-line{border-bottom:1px solid currentColor;width:100%;display:inline-block;}
.katex .msqrt,.katex .mord{display:inline-block;}
`;

export function resolveNoteImageSource(
  obj: NoteCanvasObject,
  resolvedImageMap?: Record<string, string>
): string {
  const candidates = [
    obj.imageFileId ? `/api/files/${obj.imageFileId}/content` : '',
    obj.imageUrl || '',
    obj.url || '',
  ].filter(Boolean);
  for (const c of candidates) {
    if (resolvedImageMap && resolvedImageMap[c]) return resolvedImageMap[c];
  }
  if (obj.imageFileId && resolvedImageMap && resolvedImageMap[obj.imageFileId]) {
    return resolvedImageMap[obj.imageFileId];
  }
  return candidates[0] || '';
}

function replaceImageUrlsWithMap(html: string, resolvedImageMap?: Record<string, string>): string {
  if (!html || !resolvedImageMap) return html;
  let out = html;
  for (const [src, dataUri] of Object.entries(resolvedImageMap)) {
    if (!src || !dataUri) continue;
    out = out.split(src).join(dataUri);
  }
  return out;
}

export function renderCleanImageHtml(
  o: NoteCanvasObject,
  styleAttr: string,
  resolvedImageMap?: Record<string, string>
): string {
  const src = resolveNoteImageSource(o, resolvedImageMap);
  const alt = escapeHtml(o.altText || o.title || 'Note image');
  const crop = normalizeImageCrop(o.crop);
  const rot = Number(o.rotation || 0);
  const rotStyle = rot ? `transform:rotate(${rot}deg);transform-origin:center center;` : '';
  const alignMargin =
    o.placement === 'inline'
      ? o.align === 'center'
        ? 'margin-left:auto;margin-right:auto;'
        : o.align === 'right'
        ? 'margin-left:auto;margin-right:0;'
        : ''
      : '';

  if (crop) {
    const imgW = `${(100 / crop.width).toFixed(4)}%`;
    const imgH = `${(100 / crop.height).toFixed(4)}%`;
    const imgL = `${(-(crop.x / crop.width) * 100).toFixed(4)}%`;
    const imgT = `${(-(crop.y / crop.height) * 100).toFixed(4)}%`;
    return `<div style="position:relative;overflow:hidden;border-radius:6px;${alignMargin}${styleAttr}${rotStyle}"><img src="${escapeHtml(
      src
    )}" alt="${alt}" style="position:absolute;max-width:none;width:${imgW};height:${imgH};left:${imgL};top:${imgT};object-fit:fill;display:block;" /></div>`;
  }

  return `<div style="position:relative;overflow:hidden;border-radius:6px;${alignMargin}${styleAttr}${rotStyle}"><img src="${escapeHtml(
    src
  )}" alt="${alt}" style="width:100%;height:100%;object-fit:fill;display:block;" /></div>`;
}

function resolveExportColors(options?: NoteExportRenderOptions) {
  const mode = options?.backgroundMode || 'white';
  const tc = options?.themeColors || {};
  if (mode === 'black') {
    return {
      outerBg: '#09090b',
      canvasBg: '#09090b',
      textColor: '#f8fafc',
      headingColor: '#ffffff',
      borderColor: '#27272a',
      boxBg: '#18181b',
      boxHeaderBg: '#27272a',
      accentColor: '#60a5fa',
    };
  }
  if (mode === 'transparent') {
    return {
      outerBg: 'transparent',
      canvasBg: 'transparent',
      textColor: tc.textPrimary || '#111827',
      headingColor: tc.heading || tc.textPrimary || '#0f172a',
      borderColor: tc.border || '#cbd5e1',
      boxBg: 'transparent',
      boxHeaderBg: 'rgba(148,163,184,0.12)',
      accentColor: tc.accent || '#2563eb',
    };
  }
  if (mode === 'custom') {
    const custom = options?.customBackground || '#ffffff';
    return {
      outerBg: custom,
      canvasBg: custom,
      textColor: tc.textPrimary || '#111827',
      headingColor: tc.heading || tc.textPrimary || '#0f172a',
      borderColor: tc.border || '#cbd5e1',
      boxBg: custom,
      boxHeaderBg: 'rgba(148,163,184,0.14)',
      accentColor: tc.accent || '#2563eb',
    };
  }
  if (mode === 'theme') {
    return {
      outerBg: tc.appBg || '#0f172a',
      canvasBg: tc.canvasBg || '#1e293b',
      textColor: tc.textPrimary || '#f1f5f9',
      headingColor: tc.heading || '#f8fafc',
      borderColor: tc.border || '#334155',
      boxBg: tc.panelBg || '#1e293b',
      boxHeaderBg: tc.panelBg || '#0f172a',
      accentColor: tc.accent || '#38bdf8',
    };
  }
  return {
    outerBg: '#ffffff',
    canvasBg: '#ffffff',
    textColor: '#111827',
    headingColor: '#0f172a',
    borderColor: '#cbd5e1',
    boxBg: '#ffffff',
    boxHeaderBg: '#f8fafc',
    accentColor: '#2563eb',
  };
}

export function resolveNoteContentBounds(
  doc: NoteDocumentPayload,
  measuredSizes: Record<string, MeasuredDimension> = {},
  regionHeights: Record<string, number> = {}
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  const normalized = normalizeNoteDocument(doc);
  let minX = normalized.flowHtml && hasMeaningfulHtmlContent(normalized.flowHtml) ? NOTE_CANVAS_PADDING : Infinity;
  let minY = normalized.flowHtml && hasMeaningfulHtmlContent(normalized.flowHtml) ? NOTE_CANVAS_PADDING : Infinity;
  let maxX = normalized.flowHtml && hasMeaningfulHtmlContent(normalized.flowHtml) ? normalized.canvasWidth - NOTE_CANVAS_PADDING : 0;
  let maxY = normalized.flowHtml && hasMeaningfulHtmlContent(normalized.flowHtml) ? 180 : 0;

  const wrapPlacements = computeWrapObjectPlacements(normalized.objects, measuredSizes, normalized.canvasWidth, NOTE_CANVAS_PADDING);
  for (const o of normalized.objects) {
    const m = measuredSizes[o.id];
    const p = wrapPlacements[o.id];
    const left = p ? p.left : o.x;
    const top = p ? p.top : o.y;
    const w = m?.width || o.width || 300;
    const h = m?.height || (o.displayMode === 'collapsed' ? 40 : o.height || 140);
    minX = Math.min(minX, left);
    minY = Math.min(minY, top);
    maxX = Math.max(maxX, left + w);
    maxY = Math.max(maxY, top + h);
  }
  for (const r of normalized.writingRegions || []) {
    if (!hasMeaningfulHtmlContent(r.htmlContent)) continue;
    const h = Math.max(48, regionHeights[r.id] || 120);
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + h);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return {
      minX: 0,
      minY: 0,
      maxX: normalized.canvasWidth,
      maxY: normalized.canvasHeight,
      width: normalized.canvasWidth,
      height: normalized.canvasHeight,
    };
  }
  const pad = 24;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.max(200, maxX - cx + pad);
  const ch = Math.max(160, maxY - cy + pad);
  return { minX: cx, minY: cy, maxX: cx + cw, maxY: cy + ch, width: cw, height: ch };
}

function buildInnerCleanCanvasMarkup(
  noteTitle: string,
  doc: NoteDocumentPayload,
  resolveLinkedNote?: (targetNoteId: string) => { title: string; excerpt?: string } | undefined,
  options?: NoteExportRenderOptions
): {
  innerHtml: string;
  width: number;
  height: number;
  colors: ReturnType<typeof resolveExportColors>;
} {
  const normalized = normalizeNoteDocument(doc);
  const colors = resolveExportColors(options);
  const includeTitle = options?.includeTitle !== false;
  const includeBoxHeaders = options?.includeBoxHeaders !== false;
  const padding = options?.padding ?? NOTE_CANVAS_PADDING;
  const selectedSet = options?.selectedObjectIds?.length ? new Set(options.selectedObjectIds) : null;

  const activeObjects = selectedSet
    ? normalized.objects.filter((o) => selectedSet.has(o.id))
    : normalized.objects;

  const baseRight = activeObjects.reduce((m, o) => Math.max(m, o.x + (o.width || 300) + padding), normalized.canvasWidth);
  const regionRight = selectedSet
    ? 0
    : (normalized.writingRegions || []).reduce((m, r) => Math.max(m, r.x + r.width + padding), 0);
  const canvasW = Math.max(normalized.canvasWidth || NOTE_DEFAULT_CANVAS_WIDTH, baseRight, regionRight);
  const innerLeft = NOTE_CANVAS_PADDING;
  const innerRight = canvasW - NOTE_CANVAS_PADDING;

  const wrapPlacements = computeWrapObjectPlacements(activeObjects, {}, canvasW, NOTE_CANVAS_PADDING);
  const freeAndWrapObstacles = buildObjectExclusionRects(
    activeObjects.filter((o) => o.placement !== 'inline'),
    {},
    wrapPlacements,
    {}
  );

  const flowBands = computeRegionExclusionBands(
    innerLeft,
    innerRight,
    NOTE_CANVAS_PADDING,
    Math.max(normalized.canvasHeight, 2400),
    freeAndWrapObstacles
  );

  const renderSpacerHtml = (bands: ExclusionBand[]) =>
    bands
      .map((b) => {
        const rightSpan =
          b.rightBlockWidth > 0
            ? `<div style="float:right;clear:right;width:${b.rightBlockWidth}px;height:${b.height}px;pointer-events:none;"></div>`
            : `<div style="float:right;clear:right;width:0;height:${b.height}px;pointer-events:none;"></div>`;
        const leftSpan =
          b.leftBlockWidth > 0
            ? `<div style="float:left;clear:left;width:${b.leftBlockWidth}px;height:${b.height}px;pointer-events:none;"></div>`
            : `<div style="float:left;clear:left;width:0;height:${b.height}px;pointer-events:none;"></div>`;
        return `${rightSpan}${leftSpan}`;
      })
      .join('');

  const renderObjectHtml = (o: NoteCanvasObject, styleAttr: string) => {
    if (o.kind === 'image') {
      return renderCleanImageHtml(o, styleAttr, options?.resolvedImageMap);
    }
    const linked = o.targetNoteId && resolveLinkedNote ? resolveLinkedNote(o.targetNoteId) : undefined;
    const displayTitle = resolveObjectDisplayTitle(o, linked?.title);
    let bodyHtml = '';
    if (o.displayMode !== 'collapsed') {
      if (o.kind === 'embed' && o.url) {
        if (o.embedKind === 'image') {
          return renderCleanImageHtml({ ...o, kind: 'image', imageUrl: o.url }, styleAttr, options?.resolvedImageMap);
        }
        bodyHtml = `<div style="padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;"><a href="${escapeHtml(
          o.url
        )}" target="_blank" rel="noopener noreferrer" style="word-break:break-all;color:${colors.accentColor};">${escapeHtml(
          o.url
        )}</a></div>`;
      } else if (o.kind === 'note_link') {
        const showSecondary = linked && shouldShowSecondaryNoteTitle(displayTitle, linked.title);
        bodyHtml = `<div style="padding:10px 12px;font-size:12px;">${
          linked
            ? `${showSecondary ? `<div><strong>Target:</strong> ${escapeHtml(linked.title)}</div>` : '<div>Internal Note Link</div>'}${
                o.noteLinkPresentation !== 'inline' && linked.excerpt
                  ? `<div style="margin-top:4px;opacity:0.8;">${escapeHtml(linked.excerpt)}</div>`
                  : ''
              }`
            : '<em>Linked note unavailable</em>'
        }</div>`;
      } else {
        const rawBody = replaceImageUrlsWithMap(sanitizeHtmlSafe(o.htmlContent || ''), options?.resolvedImageMap);
        bodyHtml = `<div style="padding:10px 12px;">${rawBody}</div>`;
      }
    }
    const headerHtml = includeBoxHeaders
      ? `<div style="padding:6px 12px;background:${colors.boxHeaderBg};border-bottom:${
          o.displayMode === 'collapsed' ? '0' : `1px solid ${colors.borderColor}`
        };font-weight:600;font-size:13px;color:${colors.headingColor};">${escapeHtml(displayTitle)}</div>`
      : '';
    return `<div style="border:1px solid ${escapeHtml(o.borderColor || colors.borderColor)};border-radius:8px;background:${escapeHtml(
      o.bgColor || colors.boxBg
    )};overflow:hidden;box-sizing:border-box;color:${colors.textColor};${styleAttr}">${headerHtml}${bodyHtml}</div>`;
  };

  const inlineHtml = activeObjects
    .filter((o) => o.placement === 'inline')
    .sort((a, b) => a.layer - b.layer)
    .map((o) => {
      const dims = o.kind === 'image' ? `width:${o.width}px;height:${o.height}px;` : `width:${o.width}px;`;
      return renderObjectHtml(o, `${dims}margin:12px 0;`);
    })
    .join('\n');

  const wrapHtml = activeObjects
    .filter((o) => o.placement === 'wrap')
    .sort((a, b) => a.layer - b.layer)
    .map((o) => {
      const p = wrapPlacements[o.id];
      const left = p ? p.left : innerLeft;
      const top = p ? p.top : NOTE_CANVAS_PADDING;
      const hCss = o.kind === 'image' ? `height:${o.height}px;` : `min-height:${o.displayMode === 'collapsed' ? 38 : o.height}px;`;
      return renderObjectHtml(
        o,
        `position:absolute;left:${left}px;top:${top}px;width:${o.width}px;${hCss}z-index:${10 + o.layer};`
      );
    })
    .join('\n');

  const freeHtml = activeObjects
    .filter((o) => o.placement === 'free')
    .sort((a, b) => a.layer - b.layer)
    .map((o) => {
      const hCss = o.kind === 'image' ? `height:${o.height}px;` : `min-height:${o.displayMode === 'collapsed' ? 38 : o.height}px;`;
      return renderObjectHtml(
        o,
        `position:absolute;left:${o.x}px;top:${o.y}px;width:${o.width}px;${hCss}z-index:${10 + o.layer};`
      );
    })
    .join('\n');

  const regionsHtml = selectedSet
    ? ''
    : (normalized.writingRegions || [])
        .slice()
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((r) => {
          const bands = computeRegionExclusionBands(
            r.x,
            r.x + r.width,
            r.y,
            Math.max(normalized.canvasHeight, r.y + 800),
            freeAndWrapObstacles
          );
          const safeRegion = replaceImageUrlsWithMap(sanitizeHtmlSafe(r.htmlContent), options?.resolvedImageMap);
          return `<div style="position:absolute;left:${r.x}px;top:${r.y}px;width:${r.width}px;z-index:5;">${renderSpacerHtml(
            bands
          )}<div>${safeRegion}</div></div>`;
        })
        .join('\n');

  const maxObjectBottom = activeObjects.reduce(
    (m, o) => Math.max(m, o.y + (o.displayMode === 'collapsed' ? 42 : o.height) + 40),
    selectedSet ? 120 : normalized.canvasHeight
  );
  const maxRegionBottom = selectedSet
    ? 0
    : (normalized.writingRegions || []).reduce((m, r) => Math.max(m, r.y + 180), 0);
  const exportMinHeight = Math.max(selectedSet ? 160 : normalized.canvasHeight, maxObjectBottom, maxRegionBottom);

  const flowBlock = selectedSet
    ? ''
    : `<div class="flow-wrap">${renderSpacerHtml(flowBands)}<div>${replaceImageUrlsWithMap(
        sanitizeHtmlSafe(normalized.flowHtml),
        options?.resolvedImageMap
      )}</div></div>`;

  const titleMarkup = includeTitle
    ? `<h1 class="doc-title">${escapeHtml(noteTitle)}</h1>`
    : '';

  const innerHtml = `${titleMarkup}<div class="canvas" style="width:${canvasW}px;min-height:${exportMinHeight}px;background:${colors.canvasBg};color:${colors.textColor};border:none;">${flowBlock}<div style="clear:both;padding-top:12px;">${inlineHtml}</div>${wrapHtml}${freeHtml}${regionsHtml}</div>`;

  return {
    innerHtml,
    width: canvasW,
    height: exportMinHeight,
    colors,
  };
}

export function buildNoteHtmlExport(
  noteTitle: string,
  doc: NoteDocumentPayload,
  resolveLinkedNote?: (targetNoteId: string) => { title: string; excerpt?: string } | undefined,
  options?: NoteExportRenderOptions
): string {
  const { innerHtml, width: canvasW, colors } = buildInnerCleanCanvasMarkup(
    noteTitle,
    doc,
    resolveLinkedNote,
    options
  );
  const katexStyle = options?.embeddedKatexCss || FALLBACK_KATEX_EXPORT_CSS;
  const padding = options?.padding ?? NOTE_CANVAS_PADDING;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(
    noteTitle
  )}</title><style>${katexStyle}</style><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:${colors.outerBg};color:${colors.textColor};margin:0;padding:24px;line-height:1.6;}h1.doc-title{max-width:${canvasW}px;margin:0 auto 16px;color:${colors.headingColor};border-bottom:1px solid ${colors.borderColor};padding-bottom:8px;font-size:24px;}a{color:${colors.accentColor};}.canvas{position:relative;margin:0 auto;padding:${padding}px;border-radius:10px;box-sizing:border-box;}.flow-wrap{display:flow-root;}.pr-math-node{user-select:all;}.pr-math-block{display:block;margin:12px 0;overflow-x:auto;}.pr-math-inline{display:inline-block;vertical-align:middle;}table{border-collapse:collapse;width:100%;margin:12px 0;}th,td{border:1px solid ${colors.borderColor};padding:6px 10px;}@media print{body{background:#fff;margin:0;padding:0;}.canvas{border:none;width:100%;}}</style></head><body>${innerHtml}</body></html>`;
}

export function buildNoteSvgExport(
  noteTitle: string,
  doc: NoteDocumentPayload,
  resolveLinkedNote?: (targetNoteId: string) => { title: string; excerpt?: string } | undefined,
  options?: NoteExportRenderOptions
): string {
  const normalized = normalizeNoteDocument(doc);
  const bounds = options?.clipRect
    ? {
        minX: options.clipRect.x,
        minY: options.clipRect.y,
        width: Math.max(80, options.clipRect.width),
        height: Math.max(80, options.clipRect.height),
      }
    : options?.autoCropWhitespace
    ? resolveNoteContentBounds(normalized)
    : null;

  const { innerHtml, width, height, colors } = buildInnerCleanCanvasMarkup(
    noteTitle,
    normalized,
    resolveLinkedNote,
    { ...options, padding: options?.padding ?? NOTE_CANVAS_PADDING }
  );

  const svgWidth = Math.ceil(bounds ? bounds.width : width);
  const titleOffset = options?.includeTitle !== false ? 64 : 0;
  const svgHeight = Math.ceil((bounds ? bounds.height : height) + titleOffset);
  const viewBox = bounds
    ? `${Math.floor(bounds.minX)} ${Math.floor(bounds.minY)} ${svgWidth} ${svgHeight}`
    : `0 0 ${svgWidth} ${svgHeight}`;
  const katexStyle = options?.embeddedKatexCss || FALLBACK_KATEX_EXPORT_CSS;
  const bgRect =
    options?.backgroundMode === 'transparent'
      ? ''
      : `<rect x="${bounds ? Math.floor(bounds.minX) : 0}" y="${bounds ? Math.floor(bounds.minY) : 0}" width="${svgWidth}" height="${svgHeight}" fill="${escapeHtml(
          colors.canvasBg
        )}" />`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${svgWidth}" height="${svgHeight}" viewBox="${viewBox}">
  <style>${escapeHtml(katexStyle)}
    .pr-svg-root{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.6;color:${colors.textColor};}
    .pr-svg-root h1.doc-title{margin:0 0 14px 0;font-size:22px;color:${colors.headingColor};border-bottom:1px solid ${colors.borderColor};padding-bottom:6px;}
    .pr-svg-root .canvas{position:relative;padding:${options?.padding ?? NOTE_CANVAS_PADDING}px;box-sizing:border-box;}
    .pr-svg-root .flow-wrap{display:flow-root;}
    .pr-svg-root table{border-collapse:collapse;width:100%;margin:10px 0;}
    .pr-svg-root th,.pr-svg-root td{border:1px solid ${colors.borderColor};padding:6px 10px;}
    .pr-svg-root a{color:${colors.accentColor};}
    .pr-svg-root .pr-math-block{display:block;margin:10px 0;}
    .pr-svg-root .pr-math-inline{display:inline-block;vertical-align:middle;}
  </style>
  ${bgRect}
  <foreignObject x="0" y="0" width="${Math.ceil(width)}" height="${Math.ceil(height + titleOffset)}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="pr-svg-root">${innerHtml}</div>
  </foreignObject>
</svg>`;
}

