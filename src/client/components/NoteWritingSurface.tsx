import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildObjectExclusionRects,
  computeRegionExclusionBands,
  computeWrapObjectPlacements,
  hasMeaningfulHtmlContent,
  NOTE_CANVAS_PADDING,
  NOTE_DEFAULT_CANVAS_HEIGHT,
  NOTE_DEFAULT_CANVAS_WIDTH,
  NOTE_FLOW_WRAP_THRESHOLD,
  resolveWritingRegionsFlowLayout,
  type CanvasRectBox,
  type ExclusionBand,
  type MeasuredDimension,
} from '../../shared/noteLayout';
import type { NoteDocumentPayload, NoteWritingRegion } from '../../shared/types';

export interface PendingWritingRegion {
  id: string;
  x: number;
  y: number;
  width: number;
}

export const ExclusionBandSpacers: React.FC<{ bands: ExclusionBand[] }> = ({ bands }) => {
  if (bands.length === 0) return null;
  return (
    <>
      {bands.map((band, idx) => (
        <React.Fragment key={`${band.yStart}-${band.yEnd}-${idx}`}>
          <div
            aria-hidden="true"
            data-exclusion-spacer="right"
            style={{
              float: 'right',
              clear: 'right',
              width: `${band.rightBlockWidth}px`,
              height: `${band.height}px`,
              pointerEvents: 'none',
            }}
          />
          <div
            aria-hidden="true"
            data-exclusion-spacer="left"
            style={{
              float: 'left',
              clear: 'left',
              width: `${band.leftBlockWidth}px`,
              height: `${band.height}px`,
              pointerEvents: 'none',
            }}
          />
        </React.Fragment>
      ))}
    </>
  );
};

/**
 * Determines whether a pointer click at (clientX, clientY) inside a contentEditable editor
 * targets actual existing text (or the top-left origin of a blank flow surface), as opposed to
 * wide open empty canvas space intended for OneNote-style click-anywhere placement.
 */
export function isPointTargetingExistingText(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  logicalX: number,
  logicalY: number,
  isPrimaryFlowSurface: boolean
): boolean {
  const meaningful = hasMeaningfulHtmlContent(el.innerHTML);
  if (!meaningful) {
    if (!isPrimaryFlowSurface) return true;
    // On a blank note, clicking near the top-left starting line activates the main flow surface;
    // clicking anywhere else (middle, bottom, right) starts a writing region at that position.
    return logicalX <= NOTE_CANVAS_PADDING + 240 && logicalY <= NOTE_CANVAS_PADDING + 56;
  }

  let maxLineBottom = -Infinity;
  let lastLineRight = -Infinity;

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.replace(/\u200B/g, '').trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r.width === 0 && r.height === 0) continue;
      if (r.bottom > maxLineBottom) {
        maxLineBottom = r.bottom;
        lastLineRight = r.right;
      } else if (Math.abs(r.bottom - maxLineBottom) < 4) {
        lastLineRight = Math.max(lastLineRight, r.right);
      }
      if (
        clientY >= r.top - 8 &&
        clientY <= r.bottom + 8 &&
        clientX >= r.left - 18 &&
        clientX <= r.right + 56
      ) {
        return true;
      }
    }
  }

  const embeddedEls = el.querySelectorAll('.pr-math-node, img, pre, table, hr');
  for (let i = 0; i < embeddedEls.length; i++) {
    const r = embeddedEls[i].getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.bottom > maxLineBottom) {
      maxLineBottom = r.bottom;
      lastLineRight = r.right;
    }
    if (
      clientY >= r.top - 8 &&
      clientY <= r.bottom + 8 &&
      clientX >= r.left - 18 &&
      clientX <= r.right + 56
    ) {
      return true;
    }
  }

  // Clicking just below the final line near the left prose column continues existing prose naturally
  if (
    maxLineBottom > -Infinity &&
    clientY >= maxLineBottom &&
    clientY <= maxLineBottom + 18 &&
    clientX <= Math.max(lastLineRight + 56, el.getBoundingClientRect().left + 220)
  ) {
    return true;
  }

  return false;
}

export function placeCaretInsideEditable(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Measures rendered dimensions of canvas objects, flow editor, and writing regions via ResizeObserver
 * with >= 2px threshold filtering so layout updates converge cleanly without infinite loops.
 */
export function useNoteCanvasLayout(
  canvasRef: React.RefObject<HTMLDivElement | null>,
  flowEditorRef: React.RefObject<HTMLDivElement | null>,
  draftDoc: NoteDocumentPayload,
  pendingRegion: PendingWritingRegion | null,
  zoom: number,
  activeNoteKey: string | null
) {
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, MeasuredDimension>>({});
  const [inlinePositions, setInlinePositions] = useState<Record<string, CanvasRectBox>>({});
  const [flowContentBottom, setFlowContentBottom] = useState<number>(NOTE_CANVAS_PADDING + 64);
  const [regionHeights, setRegionHeights] = useState<Record<string, number>>({});

  const objElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const regionElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const measureFlowContentBottom = useCallback(() => {
    const flowEl = flowEditorRef.current;
    const canvasEl = canvasRef.current;
    if (!flowEl || !canvasEl) return;
    const scale = Math.max(0.25, zoomRef.current / 100);
    const canvasTop = canvasEl.getBoundingClientRect().top;

    let maxBottom = flowEl.getBoundingClientRect().top + 36;
    const walker = document.createTreeWalker(flowEl, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    let foundText = false;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.replace(/\u200B/g, '').trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        if (rects[i].height > 0) {
          foundText = true;
          maxBottom = Math.max(maxBottom, rects[i].bottom);
        }
      }
    }
    const blocks = flowEl.querySelectorAll('.pr-math-node, img, pre, table, blockquote, p, div, h1, h2, h3, li');
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i] as HTMLElement;
      if (b.textContent?.trim() || b.querySelector('img, .pr-math-node, br')) {
        const rect = b.getBoundingClientRect();
        if (rect.height > 0) {
          foundText = true;
          maxBottom = Math.max(maxBottom, rect.bottom);
        }
      }
    }

    const logicalBottom = foundText
      ? Math.round((maxBottom - canvasTop) / scale)
      : NOTE_CANVAS_PADDING + 44;

    setFlowContentBottom((prev) => (Math.abs(prev - logicalBottom) >= 2 ? logicalBottom : prev));
  }, [canvasRef, flowEditorRef]);

  const measureAllLayoutBoxes = useCallback(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const scale = Math.max(0.25, zoomRef.current / 100);
    const canvasRect = canvasEl.getBoundingClientRect();

    setMeasuredSizes((prev) => {
      let changed = false;
      const next: Record<string, MeasuredDimension> = {};
      objElementsRef.current.forEach((el, id) => {
        const w = Math.round(el.offsetWidth);
        const h = Math.round(el.offsetHeight);
        next[id] = { width: w, height: h };
        if (!prev[id] || Math.abs(prev[id].width - w) >= 2 || Math.abs(prev[id].height - h) >= 2) {
          changed = true;
        }
      });
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });

    setInlinePositions((prev) => {
      let changed = false;
      const next: Record<string, CanvasRectBox> = {};
      objElementsRef.current.forEach((el, id) => {
        if (el.dataset.placement !== 'inline') return;
        const r = el.getBoundingClientRect();
        const left = Math.round((r.left - canvasRect.left) / scale);
        const top = Math.round((r.top - canvasRect.top) / scale);
        const width = Math.round(el.offsetWidth);
        const height = Math.round(el.offsetHeight);
        next[id] = { id, left, top, right: left + width, bottom: top + height, width, height };
        const p = prev[id];
        if (
          !p ||
          Math.abs(p.left - left) >= 2 ||
          Math.abs(p.top - top) >= 2 ||
          Math.abs(p.width - width) >= 2 ||
          Math.abs(p.height - height) >= 2
        ) {
          changed = true;
        }
      });
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });

    setRegionHeights((prev) => {
      let changed = false;
      const next: Record<string, number> = {};
      regionElementsRef.current.forEach((el, id) => {
        const h = Math.round(el.offsetHeight);
        next[id] = h;
        if (prev[id] === undefined || Math.abs(prev[id] - h) >= 2) {
          changed = true;
        }
      });
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });

    measureFlowContentBottom();
  }, [canvasRef, measureFlowContentBottom]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(measureAllLayoutBoxes);
    });
    resizeObserverRef.current = ro;
    if (flowEditorRef.current) ro.observe(flowEditorRef.current);
    objElementsRef.current.forEach((el) => ro.observe(el));
    regionElementsRef.current.forEach((el) => ro.observe(el));
    return () => {
      ro.disconnect();
      resizeObserverRef.current = null;
    };
  }, [flowEditorRef, measureAllLayoutBoxes, activeNoteKey]);

  useEffect(() => {
    const raf = requestAnimationFrame(measureAllLayoutBoxes);
    return () => cancelAnimationFrame(raf);
  }, [draftDoc.objects, draftDoc.writingRegions, draftDoc.flowHtml, pendingRegion, zoom, measureAllLayoutBoxes]);

  const registerObjectEl = useCallback((id: string, el: HTMLElement | null) => {
    const prev = objElementsRef.current.get(id);
    if (prev && prev !== el) {
      resizeObserverRef.current?.unobserve(prev);
      objElementsRef.current.delete(id);
    }
    if (el) {
      objElementsRef.current.set(id, el);
      resizeObserverRef.current?.observe(el);
    }
  }, []);

  const registerRegionEl = useCallback((id: string, el: HTMLElement | null) => {
    const prev = regionElementsRef.current.get(id);
    if (prev && prev !== el) {
      resizeObserverRef.current?.unobserve(prev);
      regionElementsRef.current.delete(id);
    }
    if (el) {
      regionElementsRef.current.set(id, el);
      resizeObserverRef.current?.observe(el);
    }
  }, []);

  const baseCanvasWidth = draftDoc.canvasWidth || NOTE_DEFAULT_CANVAS_WIDTH;
  const baseCanvasHeight = draftDoc.canvasHeight || NOTE_DEFAULT_CANVAS_HEIGHT;

  const wrapPlacements = useMemo(
    () =>
      computeWrapObjectPlacements(
        draftDoc.objects,
        measuredSizes,
        baseCanvasWidth,
        NOTE_CANVAS_PADDING
      ),
    [draftDoc.objects, measuredSizes, baseCanvasWidth]
  );

  const allObjectExclusionRects = useMemo(
    () =>
      buildObjectExclusionRects(
        draftDoc.objects,
        measuredSizes,
        wrapPlacements,
        inlinePositions
      ),
    [draftDoc.objects, measuredSizes, wrapPlacements, inlinePositions]
  );

  // Obstacles excluding inline objects (which sit naturally below flowEditorRef)
  const flowObjectObstacles = useMemo(
    () =>
      buildObjectExclusionRects(
        draftDoc.objects.filter((o) => o.placement !== 'inline'),
        measuredSizes,
        wrapPlacements,
        {}
      ),
    [draftDoc.objects, measuredSizes, wrapPlacements]
  );

  // Non-empty writing regions placed beside the right side of the flow column also act as soft exclusions
  const committedSideRegionObstacles = useMemo<CanvasRectBox[]>(() => {
    return (draftDoc.writingRegions || [])
      .filter((r) => r.x >= NOTE_CANVAS_PADDING + NOTE_FLOW_WRAP_THRESHOLD && hasMeaningfulHtmlContent(r.htmlContent))
      .map((r) => {
        const h = Math.max(28, regionHeights[r.id] || 36);
        return {
          id: `region-obs-${r.id}`,
          left: Math.max(0, r.x - 10),
          top: Math.max(0, r.y - 6),
          right: r.x + r.width + 10,
          bottom: r.y + h + 6,
          width: r.width + 20,
          height: h + 12,
        };
      });
  }, [draftDoc.writingRegions, regionHeights]);

  const wrapMaxBottom = useMemo(() => {
    return Object.values(wrapPlacements).reduce((m, r) => Math.max(m, r.bottom + 12), 0);
  }, [wrapPlacements]);

  const flowBands = useMemo(() => {
    const innerLeft = NOTE_CANVAS_PADDING;
    const innerRight = Math.max(innerLeft + 240, baseCanvasWidth - NOTE_CANVAS_PADDING);
    const reachBottom = Math.max(flowContentBottom + 64, wrapMaxBottom + 16, NOTE_CANVAS_PADDING + 80);
    return computeRegionExclusionBands(
      innerLeft,
      innerRight,
      NOTE_CANVAS_PADDING,
      reachBottom,
      [...flowObjectObstacles, ...committedSideRegionObstacles]
    );
  }, [baseCanvasWidth, flowContentBottom, wrapMaxBottom, flowObjectObstacles, committedSideRegionObstacles]);

  const allSourceRegions = useMemo<NoteWritingRegion[]>(() => {
    const base = draftDoc.writingRegions || [];
    if (!pendingRegion) return base;
    if (base.some((r) => r.id === pendingRegion.id)) return base;
    return [
      ...base,
      {
        id: pendingRegion.id,
        x: pendingRegion.x,
        y: pendingRegion.y,
        width: pendingRegion.width,
        htmlContent: '',
      },
    ];
  }, [draftDoc.writingRegions, pendingRegion]);

  const resolvedRegions = useMemo(
    () => resolveWritingRegionsFlowLayout(allSourceRegions, flowContentBottom, regionHeights),
    [allSourceRegions, flowContentBottom, regionHeights]
  );

  const effectiveCanvasWidth = useMemo(() => {
    const objRight = allObjectExclusionRects.reduce((m, o) => Math.max(m, o.right + 48), 0);
    const regRight = resolvedRegions.reduce((m, r) => Math.max(m, r.x + r.width + 48), 0);
    return Math.max(baseCanvasWidth, Math.ceil(objRight), Math.ceil(regRight));
  }, [baseCanvasWidth, allObjectExclusionRects, resolvedRegions]);

  const effectiveCanvasHeight = useMemo(() => {
    const objBottom = allObjectExclusionRects.reduce((m, o) => Math.max(m, o.bottom + 80), 0);
    const regBottom = resolvedRegions.reduce(
      (m, r) => Math.max(m, r.y + Math.max(60, regionHeights[r.region.id] || 40) + 120),
      0
    );
    return Math.max(
      baseCanvasHeight,
      Math.ceil(objBottom),
      Math.ceil(regBottom),
      Math.ceil(flowContentBottom + 160)
    );
  }, [baseCanvasHeight, allObjectExclusionRects, resolvedRegions, regionHeights, flowContentBottom]);

  return {
    measuredSizes,
    wrapPlacements,
    inlinePositions,
    allObjectExclusionRects,
    flowObjectObstacles,
    flowBands,
    flowContentBottom,
    regionHeights,
    resolvedRegions,
    effectiveCanvasWidth,
    effectiveCanvasHeight,
    registerObjectEl,
    registerRegionEl,
    measureFlowContentBottom,
    measureAllLayoutBoxes,
  };
}
