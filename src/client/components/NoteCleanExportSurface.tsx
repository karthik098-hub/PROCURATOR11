import React, { useMemo } from 'react';
import {
  buildObjectExclusionRects,
  computeRegionExclusionBands,
  computeWrapObjectPlacements,
  NOTE_CANVAS_PADDING,
  NOTE_DEFAULT_CANVAS_WIDTH,
  normalizeImageCrop,
  normalizeNoteDocument,
  resolveNoteContentBounds,
  resolveNoteImageSource,
  resolveObjectDisplayTitle,
  shouldShowSecondaryNoteTitle,
  type ExclusionBand,
} from '../../shared/noteLayout';
import { sanitizeHtmlSafe } from '../../shared/domainLogic';
import type { NoteCanvasObject, NoteDocumentPayload } from '../../shared/types';

export type ExportBackgroundMode = 'theme' | 'white' | 'black' | 'transparent' | 'custom';

export interface NoteCleanExportSurfaceProps {
  noteTitle: string;
  doc: NoteDocumentPayload;
  resolvedImageMap?: Record<string, string>;
  failedImageUrls?: Set<string>;
  includeTitle?: boolean;
  includeBoxHeaders?: boolean;
  preserveSpacing?: boolean;
  autoCropWhitespace?: boolean;
  backgroundMode?: ExportBackgroundMode;
  customBackground?: string;
  selectedObjectIds?: string[];
  clipRect?: { x: number; y: number; width: number; height: number } | null;
  padding?: number;
  themeColors?: {
    appBg?: string;
    canvasBg?: string;
    textPrimary?: string;
    heading?: string;
    border?: string;
    panelBg?: string;
    accent?: string;
  };
  resolveLinkedNote?: (targetNoteId: string) => { title: string; excerpt?: string } | undefined;
  surfaceRef?: React.Ref<HTMLDivElement>;
}

function replaceUrlsWithMap(html: string, resolvedImageMap?: Record<string, string>): string {
  if (!html || !resolvedImageMap) return html;
  let out = html;
  for (const [orig, dataUri] of Object.entries(resolvedImageMap)) {
    if (!orig || !dataUri) continue;
    out = out.split(orig).join(dataUri);
  }
  return out;
}

const ExportSpacers: React.FC<{ bands: ExclusionBand[] }> = ({ bands }) => {
  if (bands.length === 0) return null;
  return (
    <>
      {bands.map((b, idx) => (
        <React.Fragment key={`${b.yStart}-${b.yEnd}-${idx}`}>
          <div
            style={{
              float: 'right',
              clear: 'right',
              width: `${b.rightBlockWidth}px`,
              height: `${b.height}px`,
              pointerEvents: 'none',
            }}
          />
          <div
            style={{
              float: 'left',
              clear: 'left',
              width: `${b.leftBlockWidth}px`,
              height: `${b.height}px`,
              pointerEvents: 'none',
            }}
          />
        </React.Fragment>
      ))}
    </>
  );
};

export const NoteCleanExportSurface: React.FC<NoteCleanExportSurfaceProps> = ({
  noteTitle,
  doc,
  resolvedImageMap,
  failedImageUrls,
  includeTitle = true,
  includeBoxHeaders = true,
  preserveSpacing = true,
  autoCropWhitespace = false,
  backgroundMode = 'white',
  customBackground = '#ffffff',
  selectedObjectIds,
  clipRect,
  padding = NOTE_CANVAS_PADDING,
  themeColors,
  resolveLinkedNote,
  surfaceRef,
}) => {
  const normalized = useMemo(() => normalizeNoteDocument(doc), [doc]);

  const colors = useMemo(() => {
    const tc = themeColors || {};
    if (backgroundMode === 'black') {
      return {
        bg: '#09090b',
        text: '#f8fafc',
        heading: '#ffffff',
        border: '#27272a',
        boxBg: '#18181b',
        boxHeaderBg: '#27272a',
        accent: '#60a5fa',
      };
    }
    if (backgroundMode === 'transparent') {
      return {
        bg: 'transparent',
        text: tc.textPrimary || '#111827',
        heading: tc.heading || '#0f172a',
        border: tc.border || '#cbd5e1',
        boxBg: 'transparent',
        boxHeaderBg: 'rgba(148,163,184,0.12)',
        accent: tc.accent || '#2563eb',
      };
    }
    if (backgroundMode === 'custom') {
      return {
        bg: customBackground || '#ffffff',
        text: tc.textPrimary || '#111827',
        heading: tc.heading || '#0f172a',
        border: tc.border || '#cbd5e1',
        boxBg: customBackground || '#ffffff',
        boxHeaderBg: 'rgba(148,163,184,0.12)',
        accent: tc.accent || '#2563eb',
      };
    }
    if (backgroundMode === 'theme') {
      return {
        bg: tc.canvasBg || '#0f172a',
        text: tc.textPrimary || '#f1f5f9',
        heading: tc.heading || '#ffffff',
        border: tc.border || '#334155',
        boxBg: tc.panelBg || '#1e293b',
        boxHeaderBg: tc.panelBg || '#0f172a',
        accent: tc.accent || '#38bdf8',
      };
    }
    return {
      bg: '#ffffff',
      text: '#111827',
      heading: '#0f172a',
      border: '#cbd5e1',
      boxBg: '#ffffff',
      boxHeaderBg: '#f8fafc',
      accent: '#2563eb',
    };
  }, [backgroundMode, customBackground, themeColors]);

  const selectedSet = useMemo(
    () => (selectedObjectIds && selectedObjectIds.length > 0 ? new Set(selectedObjectIds) : null),
    [selectedObjectIds]
  );

  const activeObjects = useMemo(
    () => (selectedSet ? normalized.objects.filter((o) => selectedSet.has(o.id)) : normalized.objects),
    [normalized.objects, selectedSet]
  );

  const canvasW = useMemo(() => {
    const objRight = activeObjects.reduce((m, o) => Math.max(m, o.x + (o.width || 300) + padding), normalized.canvasWidth);
    const regRight = selectedSet
      ? 0
      : (normalized.writingRegions || []).reduce((m, r) => Math.max(m, r.x + r.width + padding), 0);
    return Math.max(normalized.canvasWidth || NOTE_DEFAULT_CANVAS_WIDTH, objRight, regRight);
  }, [activeObjects, normalized.canvasWidth, normalized.writingRegions, padding, selectedSet]);

  const wrapPlacements = useMemo(
    () => computeWrapObjectPlacements(activeObjects, {}, canvasW, NOTE_CANVAS_PADDING),
    [activeObjects, canvasW]
  );

  const freeAndWrapObstacles = useMemo(
    () =>
      buildObjectExclusionRects(
        activeObjects.filter((o) => o.placement !== 'inline'),
        {},
        wrapPlacements,
        {}
      ),
    [activeObjects, wrapPlacements]
  );

  const flowBands = useMemo(
    () =>
      computeRegionExclusionBands(
        NOTE_CANVAS_PADDING,
        canvasW - NOTE_CANVAS_PADDING,
        NOTE_CANVAS_PADDING,
        Math.max(normalized.canvasHeight, 2400),
        freeAndWrapObstacles
      ),
    [canvasW, normalized.canvasHeight, freeAndWrapObstacles]
  );

  const exportHeight = useMemo(() => {
    const maxObj = activeObjects.reduce(
      (m, o) => Math.max(m, o.y + (o.displayMode === 'collapsed' ? 42 : o.height) + 40),
      selectedSet ? 120 : normalized.canvasHeight
    );
    const maxReg = selectedSet
      ? 0
      : (normalized.writingRegions || []).reduce((m, r) => Math.max(m, r.y + 180), 0);
    return Math.max(selectedSet ? 160 : normalized.canvasHeight, maxObj, maxReg);
  }, [activeObjects, normalized.canvasHeight, normalized.writingRegions, selectedSet]);

  const cropBounds = useMemo(() => {
    if (clipRect) return clipRect;
    if (autoCropWhitespace) {
      const b = resolveNoteContentBounds(normalized);
      return { x: b.minX, y: b.minY, width: b.width, height: b.height };
    }
    return null;
  }, [clipRect, autoCropWhitespace, normalized]);

  const renderObject = (o: NoteCanvasObject, wrapperStyle: React.CSSProperties) => {
    if (o.kind === 'image' || (o.kind === 'embed' && o.embedKind === 'image')) {
      const rawSrc = resolveNoteImageSource(o, resolvedImageMap);
      const isFailed = Boolean(failedImageUrls && (failedImageUrls.has(rawSrc) || failedImageUrls.has(o.imageUrl || '')));
      const crop = normalizeImageCrop(o.crop);
      const rot = Number(o.rotation || 0);
      const alignStyle: React.CSSProperties =
        o.placement === 'inline'
          ? o.align === 'center'
            ? { marginLeft: 'auto', marginRight: 'auto' }
            : o.align === 'right'
            ? { marginLeft: 'auto', marginRight: 0 }
            : {}
          : {};
      return (
        <div
          key={o.id}
          style={{
            position: 'relative',
            overflow: 'hidden',
            borderRadius: '6px',
            transform: rot ? `rotate(${rot}deg)` : undefined,
            transformOrigin: 'center center',
            ...alignStyle,
            ...wrapperStyle,
          }}
        >
          {isFailed ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: `1px dashed ${colors.border}`,
                fontSize: '12px',
                color: colors.text,
                opacity: 0.75,
              }}
            >
              Image placeholder ({o.altText || o.title || 'missing'})
            </div>
          ) : crop ? (
            <img
              src={rawSrc}
              alt={o.altText || o.title || 'Note image'}
              style={{
                position: 'absolute',
                maxWidth: 'none',
                width: `${(100 / crop.width).toFixed(4)}%`,
                height: `${(100 / crop.height).toFixed(4)}%`,
                left: `${(-(crop.x / crop.width) * 100).toFixed(4)}%`,
                top: `${(-(crop.y / crop.height) * 100).toFixed(4)}%`,
                objectFit: 'fill',
                display: 'block',
              }}
            />
          ) : (
            <img
              src={rawSrc}
              alt={o.altText || o.title || 'Note image'}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'fill',
                display: 'block',
              }}
            />
          )}
        </div>
      );
    }

    const linked = o.targetNoteId && resolveLinkedNote ? resolveLinkedNote(o.targetNoteId) : undefined;
    const displayTitle = resolveObjectDisplayTitle(o, linked?.title);
    const bodyHtml = replaceUrlsWithMap(sanitizeHtmlSafe(o.htmlContent || ''), resolvedImageMap);

    return (
      <div
        key={o.id}
        style={{
          border: `1px solid ${o.borderColor || colors.border}`,
          borderRadius: '8px',
          background: o.bgColor || colors.boxBg,
          color: colors.text,
          overflow: 'hidden',
          boxSizing: 'border-box',
          ...wrapperStyle,
        }}
      >
        {includeBoxHeaders && (
          <div
            style={{
              padding: '6px 12px',
              background: colors.boxHeaderBg,
              borderBottom: o.displayMode === 'collapsed' ? 'none' : `1px solid ${colors.border}`,
              fontWeight: 600,
              fontSize: '13px',
              color: colors.heading,
            }}
          >
            {displayTitle}
          </div>
        )}
        {o.displayMode !== 'collapsed' && (
          <>
            {o.kind === 'embed' && o.url ? (
              <div style={{ padding: '10px 12px', fontSize: '13px', wordBreak: 'break-all', color: colors.accent }}>
                {o.url}
              </div>
            ) : o.kind === 'note_link' ? (
              <div style={{ padding: '10px 12px', fontSize: '12px' }}>
                {linked ? (
                  <>
                    {shouldShowSecondaryNoteTitle(displayTitle, linked.title) ? (
                      <div>
                        <strong>Target:</strong> {linked.title}
                      </div>
                    ) : (
                      <div>Internal Note Link</div>
                    )}
                    {o.noteLinkPresentation !== 'inline' && linked.excerpt && (
                      <div style={{ marginTop: '4px', opacity: 0.8 }}>{linked.excerpt}</div>
                    )}
                  </>
                ) : (
                  <em>Linked note unavailable</em>
                )}
              </div>
            ) : (
              <div
                className="pr-note-richtext"
                style={{ padding: '10px 12px', fontSize: '14px', lineHeight: 1.65 }}
                dangerouslySetInnerHTML={{ __html: bodyHtml }}
              />
            )}
          </>
        )}
      </div>
    );
  };

  const titleHeight = includeTitle ? 56 : 0;
  const fullHeight = exportHeight + titleHeight;
  const outerW = cropBounds ? Math.max(80, Math.round(cropBounds.width)) : canvasW;
  const outerH = cropBounds ? Math.max(80, Math.round(cropBounds.height + titleHeight)) : fullHeight;

  const flowHtmlSafe = replaceUrlsWithMap(sanitizeHtmlSafe(normalized.flowHtml), resolvedImageMap);

  return (
    <div
      ref={surfaceRef}
      data-pr-clean-export="1"
      style={{
        position: 'relative',
        width: `${outerW}px`,
        height: `${outerH}px`,
        overflow: 'hidden',
        backgroundColor: colors.bg,
        color: colors.text,
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        lineHeight: preserveSpacing ? 1.65 : 1.45,
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: `${canvasW}px`,
          minHeight: `${exportHeight}px`,
          transform: cropBounds ? `translate(${-cropBounds.x}px, ${-cropBounds.y}px)` : undefined,
          padding: `${padding}px`,
          boxSizing: 'border-box',
        }}
      >
        {includeTitle && (
          <h1
            style={{
              margin: '0 0 16px 0',
              paddingBottom: '8px',
              borderBottom: `1px solid ${colors.border}`,
              fontSize: '24px',
              fontWeight: 700,
              color: colors.heading,
            }}
          >
            {noteTitle}
          </h1>
        )}

        <div style={{ position: 'relative', minHeight: `${exportHeight - padding * 2}px` }}>
          {!selectedSet && (
            <div style={{ display: 'flow-root' }}>
              <ExportSpacers bands={flowBands} />
              <div
                className="pr-note-richtext"
                style={{ fontSize: '14px', lineHeight: preserveSpacing ? 1.65 : 1.45 }}
                dangerouslySetInnerHTML={{ __html: flowHtmlSafe }}
              />
            </div>
          )}

          <div style={{ clear: 'both', paddingTop: '12px' }}>
            {activeObjects
              .filter((o) => o.placement === 'inline')
              .sort((a, b) => a.layer - b.layer)
              .map((o) =>
                renderObject(o, {
                  width: `${o.width}px`,
                  height: o.kind === 'image' ? `${o.height}px` : undefined,
                  marginTop: '12px',
                  marginBottom: '12px',
                })
              )}
          </div>

          {activeObjects
            .filter((o) => o.placement === 'wrap')
            .sort((a, b) => a.layer - b.layer)
            .map((o) => {
              const p = wrapPlacements[o.id];
              return renderObject(o, {
                position: 'absolute',
                left: `${p ? p.left : NOTE_CANVAS_PADDING}px`,
                top: `${p ? p.top : NOTE_CANVAS_PADDING}px`,
                width: `${o.width}px`,
                height: o.kind === 'image' ? `${o.height}px` : undefined,
                minHeight: o.kind === 'image' ? undefined : `${o.displayMode === 'collapsed' ? 38 : o.height}px`,
                zIndex: 10 + o.layer,
              });
            })}

          {activeObjects
            .filter((o) => o.placement === 'free')
            .sort((a, b) => a.layer - b.layer)
            .map((o) =>
              renderObject(o, {
                position: 'absolute',
                left: `${o.x}px`,
                top: `${o.y}px`,
                width: `${o.width}px`,
                height: o.kind === 'image' ? `${o.height}px` : undefined,
                minHeight: o.kind === 'image' ? undefined : `${o.displayMode === 'collapsed' ? 38 : o.height}px`,
                zIndex: 10 + o.layer,
              })
            )}

          {!selectedSet &&
            (normalized.writingRegions || [])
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
                const regHtml = replaceUrlsWithMap(sanitizeHtmlSafe(r.htmlContent), resolvedImageMap);
                return (
                  <div
                    key={r.id}
                    style={{
                      position: 'absolute',
                      left: `${r.x}px`,
                      top: `${r.y}px`,
                      width: `${r.width}px`,
                      zIndex: 5,
                    }}
                  >
                    <ExportSpacers bands={bands} />
                    <div
                      className="pr-note-richtext"
                      style={{ fontSize: '14px', lineHeight: preserveSpacing ? 1.65 : 1.45 }}
                      dangerouslySetInnerHTML={{ __html: regHtml }}
                    />
                  </div>
                );
              })}
        </div>
      </div>
    </div>
  );
};
