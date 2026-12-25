import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Grid,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Play,
  Printer,
  RotateCcw,
  Rows3,
  Search,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  PresentationCapabilitiesPayload,
  PresentationEngineMode,
  PresentationFitMode,
  PresentationSearchMatch,
  PresentationViewMode,
  SlideDetailPayload,
  SlidesMetaPayload,
} from '../../../shared/filePreview';
import { computeWheelScaleFactor, getTouchDistance } from '../../../shared/zoomEngine';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  clearPresentationPreviewCache,
  fetchPresentationCapabilities,
  fetchSlideDetail,
  fetchSlidesMeta,
  searchPresentationRemote,
  tryFetchPresentationPdf,
} from '../../services/authenticatedFiles';
import { SlideCanvasStage } from './SlideCanvasStage';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDFJS_OFFLINE_OPTIONS = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  isEvalSupported: false,
  useSystemFonts: true,
} as const;

const PT_TO_PX_96DPI = 96 / 72; // 1.333333... CSS px per typographic point at 100% actual size
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4.0;

export interface PresentationReaderProps {
  fileId: string;
  displayName?: string;
  initialSlide?: number | null;
  initialZoom?: number | null;
  viewMode?: PresentationViewMode;
  onViewModeChange?: (mode: PresentationViewMode) => void;
  initialViewMode?: PresentationViewMode | null;
  initialFitMode?: PresentationFitMode | null;
  externalJumpSlide?: number | null;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  fullscreen?: boolean;
  onToggleFullscreen?: (forced?: boolean) => void;
  onBookmarkSlide?: (slideIndex: number) => void;
  onDownload?: () => void;
  onOpenExternal?: () => void;
  allowExternalOpen?: boolean;
  canOpenExternally?: boolean;
  onProgressChange?: (update: {
    slideIndex: number;
    totalSlides: number;
    zoom: number;
    viewMode: PresentationViewMode;
    fitMode: PresentationFitMode;
  }) => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
}

function clampZoomMultiplier(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(v.toFixed(2))));
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* =========================================================================
 * LIBREOFFICE PDF-BACKED SLIDE CANVAS + TEXT LAYER
 * ========================================================================= */

const PdfSlideCanvas: React.FC<{
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  targetWidthPx: number;
  targetHeightPx: number;
  searchQuery?: string;
  interactive?: boolean;
  showShadow?: boolean;
}> = React.memo(
  ({ pdfDoc, pageNumber, targetWidthPx, targetHeightPx, searchQuery = '', interactive = true, showShadow = true }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const [renderError, setRenderError] = useState<string | null>(null);

    useEffect(() => {
      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;
      let textLayer: pdfjsLib.TextLayer | null = null;

      const render = async () => {
        setRenderError(null);
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;
          const baseVp = page.getViewport({ scale: 1 });
          const scale = targetWidthPx / Math.max(1, baseVp.width);
          const viewport = page.getViewport({ scale });
          const w = Math.max(1, Math.floor(viewport.width));
          const h = Math.max(1, Math.floor(viewport.height));

          const canvas = canvasRef.current;
          if (!canvas) return;
          const dpr = Math.min(window.devicePixelRatio || 1, interactive ? 2.0 : 1.5);
          canvas.width = Math.max(1, Math.floor(w * dpr));
          canvas.height = Math.max(1, Math.floor(h * dpr));
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          renderTask = page.render({
            canvasContext: ctx,
            canvas,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            viewport,
          });
          await renderTask.promise;
          if (cancelled) return;

          const textTarget = textLayerRef.current;
          if (interactive && textTarget) {
            try {
              textTarget.replaceChildren();
              textTarget.style.width = `${w}px`;
              textTarget.style.height = `${h}px`;
              textTarget.style.setProperty('--total-scale-factor', String(viewport.scale));
              textLayer = new pdfjsLib.TextLayer({
                textContentSource: page.streamTextContent(),
                container: textTarget,
                viewport,
              });
              await textLayer.render();
              if (cancelled) return;
              const q = searchQuery.trim().toLowerCase();
              if (q) {
                for (const sp of Array.from(textTarget.querySelectorAll('span'))) {
                  if ((sp.textContent || '').toLowerCase().includes(q)) {
                    sp.classList.add('pr-pdf-match');
                  }
                }
              }
            } catch {
              textTarget.replaceChildren();
            }
          }
        } catch (err) {
          if (cancelled) return;
          const name = (err as Error)?.name || '';
          if (name === 'RenderingCancelledException' || name === 'AbortException') return;
          setRenderError(err instanceof Error ? err.message : 'Unable to render slide page.');
        }
      };

      void render();
      return () => {
        cancelled = true;
        try {
          renderTask?.cancel();
        } catch {
          // ignore
        }
        try {
          textLayer?.cancel();
        } catch {
          // ignore
        }
      };
    }, [pdfDoc, pageNumber, targetWidthPx, searchQuery, interactive]);

    return (
      <div
        className="pr-pdf-page pr-slide-stage relative shrink-0 overflow-hidden bg-white"
        style={{
          width: `${Math.max(1, Math.round(targetWidthPx))}px`,
          height: `${Math.max(1, Math.round(targetHeightPx))}px`,
          borderRadius: targetWidthPx >= 360 ? '6px' : '3px',
          boxShadow: showShadow
            ? '0 14px 36px -10px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(15, 23, 42, 0.14)'
            : '0 0 0 1px rgba(15, 23, 42, 0.15)',
          colorScheme: 'light',
          pointerEvents: interactive ? 'auto' : 'none',
        }}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />
        {interactive && <div ref={textLayerRef} className="textLayer" />}
        {renderError && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/90 text-xs text-red-600 p-3 text-center">
            {renderError}
          </div>
        )}
      </div>
    );
  }
);
PdfSlideCanvas.displayName = 'PdfSlideCanvas';

/* =========================================================================
 * LAZY RENDERED SLIDE SLOT (SIDEBAR THUMBNAILS / CONTINUOUS / GRID)
 * ========================================================================= */

const LazySlidePreviewCard: React.FC<{
  fileId: string;
  slideIndex: number;
  title: string;
  totalSlides: number;
  aspectRatio: number;
  widthPx: number;
  active?: boolean;
  pdfDoc: pdfjsLib.PDFDocumentProxy | null;
  getCachedSlide: (idx: number) => SlideDetailPayload | undefined;
  requestSlide: (idx: number) => Promise<SlideDetailPayload | null>;
  onSelect: (idx: number) => void;
  variant: 'sidebar' | 'grid';
}> = React.memo(
  ({
    fileId,
    slideIndex,
    title,
    aspectRatio,
    widthPx,
    active = false,
    pdfDoc,
    getCachedSlide,
    requestSlide,
    onSelect,
    variant,
  }) => {
    const holderRef = useRef<HTMLButtonElement | null>(null);
    const [visible, setVisible] = useState(false);
    const [detail, setDetail] = useState<SlideDetailPayload | undefined>(() => getCachedSlide(slideIndex));

    useEffect(() => {
      const cached = getCachedSlide(slideIndex);
      if (cached) setDetail(cached);
    }, [getCachedSlide, slideIndex]);

    useEffect(() => {
      const el = holderRef.current;
      if (!el) return;
      const obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setVisible(true);
            obs.disconnect();
          }
        },
        { rootMargin: '200px' }
      );
      obs.observe(el);
      return () => obs.disconnect();
    }, []);

    useEffect(() => {
      if (!visible || pdfDoc || detail) return;
      let cancelled = false;
      void requestSlide(slideIndex).then((res) => {
        if (!cancelled && res) setDetail(res);
      });
      return () => {
        cancelled = true;
      };
    }, [visible, pdfDoc, detail, requestSlide, slideIndex]);

    const heightPx = Math.max(40, Math.round(widthPx / Math.max(0.5, aspectRatio)));
    const scale = detail ? widthPx / Math.max(120, detail.slideWidthPt || 960) : widthPx / 960;

    return (
      <button
        ref={holderRef}
        type="button"
        onClick={() => onSelect(slideIndex)}
        className={`group text-left rounded-lg border transition-colors cursor-pointer shrink-0 ${
          variant === 'sidebar' ? 'p-1.5 w-full' : 'p-2 flex flex-col gap-1.5'
        }`}
        style={{
          borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
          backgroundColor: active ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
        }}
      >
        <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono-tabular mb-1 w-full">
          <span style={{ color: active ? 'var(--pr-accent)' : 'var(--pr-text-muted)', fontWeight: active ? 700 : 500 }}>
            {slideIndex + 1}
          </span>
          <span className="truncate text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
            {title}
          </span>
        </div>

        <div
          className="relative flex items-center justify-center overflow-hidden rounded bg-white mx-auto"
          style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
        >
          {visible && pdfDoc ? (
            <PdfSlideCanvas
              pdfDoc={pdfDoc}
              pageNumber={slideIndex + 1}
              targetWidthPx={widthPx}
              targetHeightPx={heightPx}
              interactive={false}
              showShadow={false}
            />
          ) : detail ? (
            <SlideCanvasStage
              fileId={fileId}
              slide={detail}
              scale={scale}
              interactive={false}
              idPrefix={`thumb-${slideIndex}`}
              showShadow={false}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400 bg-white">
              {visible ? '…' : `Slide ${slideIndex + 1}`}
            </div>
          )}
        </div>
      </button>
    );
  }
);
LazySlidePreviewCard.displayName = 'LazySlidePreviewCard';

/* =========================================================================
 * CONTINUOUS MODE SLIDE SLOT (VIRTUALIZED LAYOUT-PRESERVING SLIDE FLOW)
 * ========================================================================= */

const ContinuousSlideRow: React.FC<{
  fileId: string;
  slideIndex: number;
  title: string;
  aspectRatio: number;
  slideWidthPt: number;
  slideHeightPt: number;
  scale: number;
  shouldRender: boolean;
  searchQuery: string;
  pdfDoc: pdfjsLib.PDFDocumentProxy | null;
  getCachedSlide: (idx: number) => SlideDetailPayload | undefined;
  requestSlide: (idx: number) => Promise<SlideDetailPayload | null>;
  onBecomeVisible: (idx: number) => void;
}> = React.memo(
  ({
    fileId,
    slideIndex,
    aspectRatio,
    slideWidthPt,
    slideHeightPt,
    scale,
    shouldRender,
    searchQuery,
    pdfDoc,
    getCachedSlide,
    requestSlide,
    onBecomeVisible,
  }) => {
    const rowRef = useRef<HTMLDivElement | null>(null);
    const [detail, setDetail] = useState<SlideDetailPayload | undefined>(() => getCachedSlide(slideIndex));

    useEffect(() => {
      const el = rowRef.current;
      if (!el) return;
      const obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
              onBecomeVisible(slideIndex);
            }
          }
        },
        { threshold: [0.35, 0.6] }
      );
      obs.observe(el);
      return () => obs.disconnect();
    }, [slideIndex, onBecomeVisible]);

    useEffect(() => {
      if (!shouldRender || pdfDoc) return;
      const cached = getCachedSlide(slideIndex);
      if (cached) {
        setDetail(cached);
        return;
      }
      let cancelled = false;
      void requestSlide(slideIndex).then((res) => {
        if (!cancelled && res) setDetail(res);
      });
      return () => {
        cancelled = true;
      };
    }, [shouldRender, pdfDoc, getCachedSlide, requestSlide, slideIndex]);

    const displayW = Math.max(160, Math.round(slideWidthPt * scale));
    const displayH = Math.max(100, Math.round((slideHeightPt || slideWidthPt / Math.max(0.5, aspectRatio)) * scale));

    return (
      <div
        ref={rowRef}
        id={`pr-cont-slide-${slideIndex}`}
        className="flex flex-col items-center gap-1.5 shrink-0"
      >
        <div className="flex items-center justify-between w-full text-[11px] font-mono-tabular px-1" style={{ maxWidth: `${displayW}px`, color: 'var(--pr-text-muted)' }}>
          <span>Slide {slideIndex + 1}</span>
        </div>
        {shouldRender ? (
          pdfDoc ? (
            <PdfSlideCanvas
              pdfDoc={pdfDoc}
              pageNumber={slideIndex + 1}
              targetWidthPx={displayW}
              targetHeightPx={displayH}
              searchQuery={searchQuery}
              interactive={true}
            />
          ) : detail ? (
            <SlideCanvasStage
              fileId={fileId}
              slide={detail}
              scale={scale}
              searchQuery={searchQuery}
              interactive={true}
              idPrefix={`cont-${slideIndex}`}
            />
          ) : (
            <div
              className="rounded-md bg-white/95 border flex items-center justify-center text-xs text-slate-500"
              style={{ width: `${displayW}px`, height: `${displayH}px`, borderColor: 'rgba(15,23,42,0.12)' }}
            >
              Loading slide {slideIndex + 1}...
            </div>
          )
        ) : (
          <div
            className="rounded-md bg-white/20 border flex items-center justify-center text-xs"
            style={{ width: `${displayW}px`, height: `${displayH}px`, borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
          >
            Slide {slideIndex + 1}
          </div>
        )}
      </div>
    );
  }
);
ContinuousSlideRow.displayName = 'ContinuousSlideRow';

/* =========================================================================
 * MAIN PRESENTATION READER
 * ========================================================================= */

export const PresentationReader: React.FC<PresentationReaderProps> = ({
  fileId,
  displayName = 'Presentation',
  initialSlide = 0,
  initialZoom = null,
  viewMode: controlledViewMode,
  onViewModeChange,
  initialViewMode = null,
  initialFitMode = null,
  externalJumpSlide = null,
  searchOpen = false,
  onCloseSearch,
  fullscreen = false,
  onToggleFullscreen,
  onBookmarkSlide,
  onDownload,
  onOpenExternal,
  allowExternalOpen = false,
  canOpenExternally = false,
  onProgressChange,
  onError,
  onStatusChange,
}) => {
  const [meta, setMeta] = useState<SlidesMetaPayload | null>(null);
  const [capabilities, setCapabilities] = useState<PresentationCapabilitiesPayload | null>(null);
  const [activeIndex, setActiveIndex] = useState(Math.max(0, initialSlide || 0));
  const [slideInputVal, setSlideInputVal] = useState(String(Math.max(1, (initialSlide || 0) + 1)));

  const [internalViewMode, setInternalViewMode] = useState<PresentationViewMode>(initialViewMode || 'slide');
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = useCallback(
    (next: PresentationViewMode) => {
      setInternalViewMode(next);
      onViewModeChange?.(next);
    },
    [onViewModeChange]
  );
  const [fitMode, setFitMode] = useState<PresentationFitMode>(initialFitMode || 'fit-screen');
  const [zoomMultiplier, setZoomMultiplier] = useState<number>(() => clampZoomMultiplier(initialZoom || 1));

  // Active engine state
  const [enginePreference, setEnginePreference] = useState<'auto' | 'builtin'>('auto');
  const [activeEngine, setActiveEngine] = useState<PresentationEngineMode>('builtin-vector');
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfConverting, setPdfConverting] = useState(false);
  const [pdfFallbackReason, setPdfFallbackReason] = useState<string | null>(null);

  // Slide cache map for vector / reading modes
  const slideCacheRef = useRef<Map<number, SlideDetailPayload>>(new Map());
  const inFlightSlideRef = useRef<Map<number, Promise<SlideDetailPayload | null>>>(new Map());
  const [activeSlideDetail, setActiveSlideDetail] = useState<SlideDetailPayload | null>(null);
  const [loadingSlide, setLoadingSlide] = useState(false);

  // Drawers & menus
  const [thumbsOpen, setThumbsOpen] = useState(true);
  const [notesOpen, setNotesOpen] = useState(false);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [enginePopoverOpen, setEnginePopoverOpen] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [prePresentationView, setPrePresentationView] = useState<PresentationViewMode>('slide');

  // Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchMatches, setSearchMatches] = useState<PresentationSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Viewport geometry & drag-to-pan
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 });
  const [panning, setPanning] = useState(false);
  const panOriginRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Reading mode & Print states
  const [readingSlides, setReadingSlides] = useState<SlideDetailPayload[]>([]);
  const [loadingReadingSlides, setLoadingReadingSlides] = useState(false);
  const [printSlides, setPrintSlides] = useState<SlideDetailPayload[] | null>(null);
  const [preparingPrint, setPreparingPrint] = useState(false);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;
  const onProgressRef = useRef(onProgressChange);
  onProgressRef.current = onProgressChange;

  const isPresentationMode = viewMode === 'presentation';

  useEffect(() => {
    setSlideInputVal(String(activeIndex + 1));
  }, [activeIndex]);

  useEffect(() => {
    if (externalJumpSlide !== null && externalJumpSlide !== undefined && meta) {
      const clamped = Math.max(0, Math.min(Math.max(0, meta.slideCount - 1), externalJumpSlide));
      setActiveIndex(clamped);
    }
  }, [externalJumpSlide, meta]);

  // Measure viewport dimensions accurately via ResizeObserver
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      setStageSize({
        w: Math.max(240, el.clientWidth),
        h: Math.max(180, el.clientHeight),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [thumbsOpen, notesOpen, viewMode, searchOpen]);

  // Fetch capabilities non-blockingly
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    void fetchPresentationCapabilities(false, ctrl.signal)
      .then((cap) => {
        if (!cancelled) setCapabilities(cap);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [fileId]);

  // Load slide deck metadata
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    slideCacheRef.current.clear();
    inFlightSlideRef.current.clear();
    setMeta(null);
    setActiveSlideDetail(null);
    setReadingSlides([]);
    setPdfFallbackReason(null);
    onStatusRef.current?.('loading');

    void fetchSlidesMeta(fileId, ctrl.signal)
      .then((m) => {
        if (cancelled) return;
        setMeta(m);
        const clamped = Math.max(0, Math.min(Math.max(0, m.slideCount - 1), initialSlide || 0));
        setActiveIndex(clamped);
        setActiveEngine(
          m.libreOfficeAvailable && enginePreference !== 'builtin'
            ? 'libreoffice-pdf'
            : m.fidelity === 'simplified'
            ? 'simplified-legacy'
            : 'builtin-vector'
        );
        onStatusRef.current?.('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind !== 'aborted') onErrorRef.current(classified);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [fileId, initialSlide]);

  // Attempt LibreOffice PDF conversion when available & desired
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setPdfDoc((prev) => {
      if (prev) void prev.cleanup().catch(() => {});
      return null;
    });

    if (!meta || meta.slideCount === 0 || !meta.libreOfficeAvailable || enginePreference === 'builtin') {
      setPdfConverting(false);
      if (meta) {
        setActiveEngine(meta.fidelity === 'simplified' ? 'simplified-legacy' : 'builtin-vector');
      }
      return;
    }

    setPdfConverting(true);
    setPdfFallbackReason(null);

    void tryFetchPresentationPdf(fileId, ctrl.signal)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.available) {
          setPdfFallbackReason(res.message);
          setActiveEngine(meta.fidelity === 'simplified' ? 'simplified-legacy' : 'builtin-vector');
          return;
        }
        loadingTask = pdfjsLib.getDocument({
          data: res.data,
          ...PDFJS_OFFLINE_OPTIONS,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setActiveEngine('libreoffice-pdf');
        // Refresh cache stats after potential new conversion
        void fetchPresentationCapabilities(false).then((cap) => {
          if (!cancelled) setCapabilities(cap);
        }).catch(() => {});
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        if (
          classified.kind === 'app_locked' ||
          classified.kind === 'vault_locked' ||
          classified.kind === 'session_expired' ||
          classified.kind === 'not_found' ||
          classified.kind === 'permission_denied'
        ) {
          onErrorRef.current(classified);
          return;
        }
        setPdfFallbackReason(classified.message);
        setActiveEngine(meta.fidelity === 'simplified' ? 'simplified-legacy' : 'builtin-vector');
      })
      .finally(() => {
        if (!cancelled) setPdfConverting(false);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      } else if (loadedDoc) {
        void loadedDoc.cleanup().catch(() => {});
      }
    };
  }, [fileId, meta, enginePreference]);

  const getCachedSlide = useCallback((idx: number) => slideCacheRef.current.get(idx), []);

  const requestSlide = useCallback(
    async (idx: number): Promise<SlideDetailPayload | null> => {
      const existing = slideCacheRef.current.get(idx);
      if (existing) return existing;
      const inflight = inFlightSlideRef.current.get(idx);
      if (inflight) return inflight;

      const prom = fetchSlideDetail(fileId, idx)
        .then((detail) => {
          slideCacheRef.current.set(idx, detail);
          return detail;
        })
        .catch(() => null)
        .finally(() => {
          inFlightSlideRef.current.delete(idx);
        });
      inFlightSlideRef.current.set(idx, prom);
      return prom;
    },
    [fileId]
  );

  // Load active slide detail (always fetched for Speaker Notes + built-in Vector fallback)
  useEffect(() => {
    if (!meta || meta.slideCount <= 0) return;
    let cancelled = false;
    const cached = slideCacheRef.current.get(activeIndex);
    if (cached) {
      setActiveSlideDetail(cached);
      setLoadingSlide(false);
      return;
    }
    setLoadingSlide(true);
    void requestSlide(activeIndex)
      .then((detail) => {
        if (!cancelled && detail) {
          setActiveSlideDetail(detail);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlide(false);
      });
    return () => {
      cancelled = true;
    };
  }, [meta, activeIndex, requestSlide]);

  // Persist reading progress changes cleanly
  useEffect(() => {
    if (!meta || meta.slideCount <= 0) return;
    onProgressRef.current?.({
      slideIndex: activeIndex,
      totalSlides: meta.slideCount,
      zoom: zoomMultiplier,
      viewMode,
      fitMode,
    });
  }, [meta, activeIndex, zoomMultiplier, viewMode, fitMode]);

  // Load slides for Reading Mode
  useEffect(() => {
    if (viewMode !== 'reading' || !meta || meta.slideCount <= 0) return;
    let cancelled = false;
    setLoadingReadingSlides(true);
    const loadAll = async () => {
      const results: SlideDetailPayload[] = [];
      for (let i = 0; i < meta.slideCount; i += 1) {
        if (cancelled) return;
        const s = await requestSlide(i);
        if (s) results.push(s);
      }
      if (!cancelled) {
        setReadingSlides(results);
        setLoadingReadingSlides(false);
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [viewMode, meta, requestSlide]);

  const slideWidthPt = activeSlideDetail?.slideWidthPt || meta?.slideWidthPt || 960;
  const slideHeightPt = activeSlideDetail?.slideHeightPt || meta?.slideHeightPt || 540;
  const aspectRatio = meta?.aspectRatio || slideWidthPt / Math.max(1, slideHeightPt);

  // Compute active render scale (CSS pixels per slide point `pt`)
  const activeStageScale = useMemo(() => {
    const padX = isPresentationMode ? 24 : 40;
    const padY = isPresentationMode ? 24 : 40;
    const availW = Math.max(180, stageSize.w - padX);
    const availH = Math.max(140, stageSize.h - padY);

    if (fitMode === 'fit-screen') {
      return Math.max(0.15, Math.min(availW / slideWidthPt, availH / slideHeightPt));
    }
    if (fitMode === 'fit-width') {
      return Math.max(0.15, availW / slideWidthPt);
    }
    if (fitMode === 'fit-height') {
      return Math.max(0.15, availH / slideHeightPt);
    }
    if (fitMode === 'actual') {
      return PT_TO_PX_96DPI;
    }
    return clampZoomMultiplier(zoomMultiplier) * PT_TO_PX_96DPI;
  }, [fitMode, zoomMultiplier, stageSize, slideWidthPt, slideHeightPt, isPresentationMode]);

  const displayedZoomPct = Math.round((activeStageScale / PT_TO_PX_96DPI) * 100);

  const goToSlide = useCallback(
    (next: number) => {
      if (!meta || meta.slideCount <= 0) return;
      const clamped = Math.max(0, Math.min(meta.slideCount - 1, next));
      setActiveIndex(clamped);
      if (viewMode === 'continuous') {
        const target = document.getElementById(`pr-cont-slide-${clamped}`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    [meta, viewMode]
  );

  const switchViewMode = useCallback(
    (next: PresentationViewMode) => {
      setDisplayMenuOpen(false);
      if (next === 'presentation' && viewMode !== 'presentation') {
        setPrePresentationView(viewMode);
        setFitMode('fit-screen');
        onToggleFullscreen?.(true);
      } else if (next !== 'presentation' && viewMode === 'presentation') {
        onToggleFullscreen?.(false);
      }
      setViewMode(next);
    },
    [viewMode, onToggleFullscreen]
  );

  const exitPresentationMode = useCallback(() => {
    setViewMode(prePresentationView === 'presentation' ? 'slide' : prePresentationView);
    onToggleFullscreen?.(false);
  }, [prePresentationView, onToggleFullscreen]);

  const applyZoomDelta = useCallback(
    (delta: number) => {
      const currentRatio = activeStageScale / PT_TO_PX_96DPI;
      const next = clampZoomMultiplier(currentRatio + delta);
      setZoomMultiplier(next);
      setFitMode('custom');
    },
    [activeStageScale]
  );

  const resetZoom = useCallback(() => {
    setZoomMultiplier(1);
    setFitMode('fit-screen');
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (ctrlOrMeta) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          e.stopPropagation();
          applyZoomDelta(0.15);
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          e.stopPropagation();
          applyZoomDelta(-0.15);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          e.stopPropagation();
          resetZoom();
          return;
        }
      }

      if (inInput) return;

      if (e.key === 'Escape') {
        if (displayMenuOpen) {
          e.stopPropagation();
          setDisplayMenuOpen(false);
        } else if (enginePopoverOpen) {
          e.stopPropagation();
          setEnginePopoverOpen(false);
        } else if (isPresentationMode) {
          e.stopPropagation();
          exitPresentationMode();
        }
        return;
      }

      if (e.key === 'F5') {
        e.preventDefault();
        if (isPresentationMode) exitPresentationMode();
        else switchViewMode('presentation');
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && (viewMode === 'slide' || isPresentationMode))) {
        e.preventDefault();
        goToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToSlide(activeIndex - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToSlide(0);
      } else if (e.key === 'End' && meta && meta.slideCount > 0) {
        e.preventDefault();
        goToSlide(meta.slideCount - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    activeIndex,
    applyZoomDelta,
    displayMenuOpen,
    enginePopoverOpen,
    exitPresentationMode,
    goToSlide,
    isPresentationMode,
    meta,
    resetZoom,
    switchViewMode,
    viewMode,
  ]);

  // Mouse Ctrl+Wheel & Trackpad / Touch Pinch Zoom on stage
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let pinchStartDist: number | null = null;
    let pinchStartScale = activeStageScale / PT_TO_PX_96DPI;

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const current = activeStageScale / PT_TO_PX_96DPI;
      const next = Number(computeWheelScaleFactor(current, e.deltaY, e.deltaMode, MIN_ZOOM, MAX_ZOOM).toFixed(2));
      setZoomMultiplier(next);
      setFitMode('custom');
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchStartDist = getTouchDistance(e.touches[0], e.touches[1]);
        pinchStartScale = activeStageScale / PT_TO_PX_96DPI;
      } else {
        pinchStartDist = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinchStartDist || pinchStartDist <= 8) return;
      e.preventDefault();
      e.stopPropagation();
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist <= 0) return;
      const next = clampZoomMultiplier(pinchStartScale * (dist / pinchStartDist));
      setZoomMultiplier(next);
      setFitMode('custom');
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [activeStageScale]);

  // Execute search across presentation text, equations & speaker notes
  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    setSearchLoading(true);

    const timer = setTimeout(() => {
      void searchPresentationRemote(fileId, q, ctrl.signal)
        .then((res) => {
          if (cancelled) return;
          setSearchMatches(res.matches);
          setActiveMatchIdx(0);
          if (res.matches.length > 0) {
            goToSlide(res.matches[0].slideIndex);
          }
        })
        .catch(() => {
          // ignore abort
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [fileId, searchOpen, searchQuery]);

  // Clean Print Slides handler
  const handlePrintSlides = async () => {
    if (!meta || meta.slideCount === 0 || preparingPrint) return;
    setPreparingPrint(true);
    try {
      const slides: SlideDetailPayload[] = [];
      for (let i = 0; i < meta.slideCount; i += 1) {
        const s = await requestSlide(i);
        if (s) slides.push(s);
      }
      setPrintSlides(slides);
      await new Promise((r) => setTimeout(r, 250));
      document.body.classList.add('pr-printing-slides');
      const cleanup = () => {
        document.body.classList.remove('pr-printing-slides');
        setPrintSlides(null);
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
      // Fallback cleanup in environments where afterprint doesn't fire synchronously
      setTimeout(cleanup, 1500);
    } finally {
      setPreparingPrint(false);
    }
  };

  const handleClearCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      const res = await clearPresentationPreviewCache();
      setCapabilities((prev) => (prev ? { ...prev, cache: res.cache } : prev));
    } finally {
      setClearingCache(false);
    }
  };

  const totalSlides = meta?.slideCount ?? 0;
  const effectiveDisplayW = Math.max(160, Math.round(slideWidthPt * activeStageScale));
  const effectiveDisplayH = Math.max(100, Math.round(slideHeightPt * activeStageScale));
  const stageNeedsScroll =
    viewMode === 'continuous' ||
    effectiveDisplayW > stageSize.w - 16 ||
    effectiveDisplayH > stageSize.h - 16;

  const displayModes: Array<{ id: PresentationViewMode; label: string; icon: React.ReactNode; desc: string }> = [
    { id: 'slide', label: 'Slide Mode', icon: <MonitorPlay className="w-3.5 h-3.5" />, desc: 'One full slide at a time' },
    { id: 'continuous', label: 'Continuous Mode', icon: <Rows3 className="w-3.5 h-3.5" />, desc: 'Scroll all slides with layout' },
    { id: 'presentation', label: 'Presentation Mode', icon: <Play className="w-3.5 h-3.5" />, desc: 'Fullscreen minimal HUD' },
    { id: 'thumbnail', label: 'Thumbnail Mode', icon: <Grid className="w-3.5 h-3.5" />, desc: 'Overview grid of all slides' },
    { id: 'reading', label: 'Reading Mode', icon: <FileText className="w-3.5 h-3.5" />, desc: 'Extracted text & notes outline' },
  ];

  return (
    <div className="flex flex-col h-full w-full min-h-0 select-none">
      {/* Presentation Sub-Toolbar */}
      {!isPresentationMode && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0 relative z-20"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          {/* Left: Sidebar toggles, Display Mode Menu, Engine & Cache Status */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {viewMode === 'slide' && (
              <button
                type="button"
                onClick={() => setThumbsOpen((v) => !v)}
                className={`pr-btn min-h-[34px] px-2 flex items-center gap-1 text-[11px] ${
                  thumbsOpen ? 'pr-btn-accent' : ''
                }`}
                title="Toggle slide thumbnail sidebar"
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Slides</span>
                <span className="font-mono-tabular">({totalSlides})</span>
              </button>
            )}

            {/* Display Mode Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setDisplayMenuOpen((v) => !v);
                  setEnginePopoverOpen(false);
                }}
                className={`pr-btn min-h-[34px] px-2.5 flex items-center gap-1.5 text-[11px] ${
                  displayMenuOpen ? 'pr-btn-accent' : ''
                }`}
                title="Switch viewing mode"
              >
                {displayModes.find((m) => m.id === viewMode)?.icon}
                <span>Display: {displayModes.find((m) => m.id === viewMode)?.label.replace(' Mode', '')}</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {displayMenuOpen && (
                <div
                  className="absolute left-0 top-full mt-1 w-64 rounded-xl border shadow-2xl py-1.5 z-40"
                  style={{
                    borderColor: 'var(--pr-border)',
                    backgroundColor: 'var(--pr-dropdown-bg)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  {displayModes.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => switchViewMode(m.id)}
                      className="w-full text-left px-3 py-2 hover:bg-[var(--pr-button-hover)] flex items-start justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="mt-0.5 shrink-0" style={{ color: viewMode === m.id ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}>
                          {m.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-medium">{m.label}</div>
                          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {m.desc}
                          </div>
                        </div>
                      </div>
                      {viewMode === m.id && <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--pr-accent)' }} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setNotesOpen((v) => !v)}
              className={`pr-btn min-h-[34px] px-2 flex items-center gap-1 text-[11px] ${
                notesOpen ? 'pr-btn-accent' : ''
              }`}
              title="Toggle speaker notes"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Notes</span>
            </button>

            {/* Render Engine & Derivative Cache Status Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setEnginePopoverOpen((v) => !v);
                  setDisplayMenuOpen(false);
                }}
                className="pr-btn min-h-[34px] px-2 flex items-center gap-1 text-[11px]"
                title="Presentation rendering engine & cache"
              >
                {pdfConverting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                ) : activeEngine === 'libreoffice-pdf' ? (
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                )}
                <span className="hidden lg:inline">
                  {pdfConverting
                    ? 'Rendering PDF…'
                    : activeEngine === 'libreoffice-pdf'
                    ? 'Impress PDF'
                    : activeEngine === 'simplified-legacy'
                    ? 'Legacy .PPT'
                    : 'Vector Engine'}
                </span>
              </button>

              {enginePopoverOpen && (
                <div
                  className="absolute left-0 top-full mt-1 w-80 rounded-xl border shadow-2xl p-3 space-y-2.5 z-40 text-xs"
                  style={{
                    borderColor: 'var(--pr-border)',
                    backgroundColor: 'var(--pr-dropdown-bg)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>Rendering Architecture</span>
                    <button type="button" onClick={() => setEnginePopoverOpen(false)} className="pr-btn p-1">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div
                    className="rounded-lg border p-2 space-y-1 text-[11px]"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--pr-text-secondary)' }}>Active Engine:</span>
                      <span className="font-semibold">
                        {activeEngine === 'libreoffice-pdf'
                          ? 'LibreOffice Impress + PDF.js'
                          : activeEngine === 'simplified-legacy'
                          ? 'Legacy OLE2 .PPT Extractor'
                          : 'Built-in OOXML/ODP Vector'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--pr-text-secondary)' }}>LibreOffice Desktop:</span>
                      <span className={capabilities?.libreOfficeAvailable ? 'text-emerald-400 font-medium' : 'text-amber-400'}>
                        {capabilities?.libreOfficeAvailable ? 'Detected' : 'Not Detected'}
                      </span>
                    </div>
                    {capabilities?.libreOfficeVersion && (
                      <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                        {capabilities.libreOfficeVersion}
                      </div>
                    )}
                    {!capabilities?.libreOfficeAvailable && (
                      <p className="text-[10px] leading-snug pt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                        Built-in positioned vector + OMML math engine is active offline. Install LibreOffice (free open-source) or bundle it alongside Procurator on Windows for pixel-exact PDF slide conversion including binary .PPT/.PPS decks.
                      </p>
                    )}
                    {pdfFallbackReason && (
                      <p className="text-[10px] text-amber-400 leading-snug">{pdfFallbackReason}</p>
                    )}
                  </div>

                  {meta?.libreOfficeAvailable && (
                    <div className="space-y-1">
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Engine Preference
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => setEnginePreference('auto')}
                          className={`py-1.5 rounded border text-[11px] cursor-pointer ${
                            enginePreference === 'auto' ? 'pr-btn-accent font-semibold' : 'pr-btn'
                          }`}
                        >
                          LibreOffice PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => setEnginePreference('builtin')}
                          className={`py-1.5 rounded border text-[11px] cursor-pointer ${
                            enginePreference === 'builtin' ? 'pr-btn-accent font-semibold' : 'pr-btn'
                          }`}
                        >
                          Built-in Vector
                        </button>
                      </div>
                    </div>
                  )}

                  {capabilities && (
                    <div className="pt-1 border-t space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                      <div className="flex items-center justify-between text-[11px]">
                        <span style={{ color: 'var(--pr-text-secondary)' }}>Preview Derivative Cache</span>
                        <span className="font-mono-tabular">
                          {capabilities.cache.entryCount} · {formatBytes(capabilities.cache.totalBytes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={clearingCache || capabilities.cache.entryCount === 0}
                        onClick={() => void handleClearCache()}
                        className="w-full pr-btn py-1.5 text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {clearingCache ? 'Clearing Cache…' : 'Clear Derivative Cache'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Center: Navigation + Editable Direct Slide Jump */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => goToSlide(activeIndex - 1)}
              className="pr-btn min-w-[32px] min-h-[34px] px-1.5 flex items-center justify-center disabled:opacity-40"
              title="Previous slide (Left Arrow / Page Up)"
              aria-label="Previous slide"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number.parseInt(slideInputVal, 10);
                if (Number.isFinite(parsed)) goToSlide(parsed - 1);
                else setSlideInputVal(String(activeIndex + 1));
              }}
              className="flex items-center gap-1 text-xs font-mono-tabular"
            >
              <input
                type="text"
                inputMode="numeric"
                value={slideInputVal}
                onChange={(e) => setSlideInputVal(e.target.value)}
                onBlur={() => {
                  const parsed = Number.parseInt(slideInputVal, 10);
                  if (Number.isFinite(parsed)) goToSlide(parsed - 1);
                  else setSlideInputVal(String(activeIndex + 1));
                }}
                className="pr-input w-11 text-center py-1 px-1 text-xs font-mono-tabular"
                aria-label="Current slide number"
              />
              <span style={{ color: 'var(--pr-text-muted)' }}>/ {totalSlides || '—'}</span>
            </form>
            <button
              type="button"
              disabled={activeIndex >= totalSlides - 1}
              onClick={() => goToSlide(activeIndex + 1)}
              className="pr-btn min-w-[32px] min-h-[34px] px-1.5 flex items-center justify-center disabled:opacity-40"
              title="Next slide (Right Arrow / Page Down)"
              aria-label="Next slide"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Right: Fit Modes, Zoom 25-400%, Actions (Print, Bookmark, Download, Present) */}
          <div className="flex items-center gap-1 flex-wrap">
            <select
              value={fitMode}
              onChange={(e) => setFitMode(e.target.value as PresentationFitMode)}
              className="pr-input py-1 px-2 text-[11px] min-h-[34px]"
              aria-label="Slide fit mode"
              title="Slide fit mode"
            >
              <option value="fit-screen">Fit Screen</option>
              <option value="fit-width">Fit Width</option>
              <option value="fit-height">Fit Height</option>
              <option value="actual">Actual Size</option>
              {fitMode === 'custom' && <option value="custom">Custom ({displayedZoomPct}%)</option>}
            </select>

            <button
              type="button"
              onClick={() => applyZoomDelta(-0.15)}
              disabled={displayedZoomPct <= 25}
              className="pr-btn min-w-[30px] min-h-[34px] px-1.5 flex items-center justify-center disabled:opacity-40"
              title="Zoom out (Ctrl + -)"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono-tabular text-[11px] min-w-[42px] text-center" title="Current zoom">
              {displayedZoomPct}%
            </span>
            <button
              type="button"
              onClick={() => applyZoomDelta(0.15)}
              disabled={displayedZoomPct >= 400}
              className="pr-btn min-w-[30px] min-h-[34px] px-1.5 flex items-center justify-center disabled:opacity-40"
              title="Zoom in (Ctrl + +)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetZoom}
              className="pr-btn min-h-[34px] px-2 text-[11px] hidden lg:flex items-center gap-1"
              title="Reset zoom to Fit Screen (Ctrl + 0)"
            >
              <RotateCcw className="w-3 h-3" />
            </button>

            {onBookmarkSlide && (
              <button
                type="button"
                onClick={() => onBookmarkSlide(activeIndex)}
                className="pr-btn min-h-[34px] px-2 text-[11px] hidden md:flex items-center gap-1"
                title="Bookmark current slide"
              >
                <Bookmark className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              disabled={preparingPrint || totalSlides === 0}
              onClick={() => void handlePrintSlides()}
              className="pr-btn min-h-[34px] px-2 text-[11px] hidden sm:flex items-center gap-1 disabled:opacity-40"
              title="Print slides"
              aria-label="Print slides"
            >
              {preparingPrint ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
            </button>

            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="pr-btn min-h-[34px] px-2 text-[11px] hidden xl:flex items-center gap-1"
                title="Download original file"
                aria-label="Download original file"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            )}

            {canOpenExternally && allowExternalOpen && onOpenExternal && (
              <button
                type="button"
                onClick={onOpenExternal}
                className="pr-btn min-h-[34px] px-2 text-[11px] hidden xl:flex items-center gap-1"
                title="Open with external PowerPoint application"
                aria-label="Open externally"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={() => onToggleFullscreen()}
                className="pr-btn min-h-[34px] px-2 text-[11px] hidden md:flex items-center gap-1"
                title="Toggle viewer fullscreen (F11)"
                aria-label="Toggle viewer fullscreen"
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => switchViewMode('presentation')}
              className="pr-btn-accent min-h-[34px] px-2.5 text-[11px] flex items-center gap-1 ml-0.5"
              title="Start presentation mode (F5)"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Present</span>
            </button>
          </div>
        </div>
      )}

      {/* Search Bar */}
      {!isPresentationMode && searchOpen && (
        <div
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search slides, equations & speaker notes in ${displayName}...`}
            className="pr-input flex-1 min-w-[180px] py-1 px-2 text-xs"
          />
          {searchLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--pr-accent)' }} />}
          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            {searchQuery.trim()
              ? searchMatches.length > 0
                ? `${activeMatchIdx + 1} / ${searchMatches.length} matches`
                : searchLoading
                ? 'Searching…'
                : '0 matches'
              : ''}
          </span>
          {searchMatches.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = (activeMatchIdx - 1 + searchMatches.length) % searchMatches.length;
                  setActiveMatchIdx(next);
                  goToSlide(searchMatches[next].slideIndex);
                }}
                className="pr-btn px-2 py-1 text-[11px]"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = (activeMatchIdx + 1) % searchMatches.length;
                  setActiveMatchIdx(next);
                  goToSlide(searchMatches[next].slideIndex);
                }}
                className="pr-btn px-2 py-1 text-[11px]"
              >
                Next
              </button>
            </div>
          )}
          {onCloseSearch && (
            <button type="button" onClick={onCloseSearch} className="pr-btn p-1" aria-label="Close search">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Simplified Legacy .PPT Explicit Notice */}
      {!isPresentationMode && meta?.fidelity === 'simplified' && activeEngine === 'simplified-legacy' && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'color-mix(in srgb, var(--pr-warning) 10%, var(--pr-panel-bg))' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="truncate">
              Legacy binary <code>.ppt</code>/<code>.pps</code> detected. Install LibreOffice Impress on Windows for full original slide layout, or open in PowerPoint.
            </span>
          </div>
          {canOpenExternally && allowExternalOpen && onOpenExternal && (
            <button type="button" onClick={onOpenExternal} className="pr-btn py-0.5 px-2 text-[11px] shrink-0">
              Open in PowerPoint
            </button>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Rendered Slide Thumbnails Sidebar */}
        {!isPresentationMode && viewMode === 'slide' && thumbsOpen && meta && meta.slideCount > 0 && (
          <aside
            className="hidden sm:flex flex-col w-52 border-r overflow-y-auto p-2 gap-2 shrink-0"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            {meta.slides.map((s) => (
              <LazySlidePreviewCard
                key={s.index}
                fileId={fileId}
                slideIndex={s.index}
                title={s.title}
                totalSlides={meta.slideCount}
                aspectRatio={aspectRatio}
                widthPx={172}
                active={s.index === activeIndex}
                pdfDoc={pdfDoc}
                getCachedSlide={getCachedSlide}
                requestSlide={requestSlide}
                onSelect={(idx) => goToSlide(idx)}
                variant="sidebar"
              />
            ))}
          </aside>
        )}

        {/* Viewport Container */}
        <div
          className="flex-1 flex flex-col xl:flex-row min-w-0 min-h-0 relative"
          style={{ backgroundColor: isPresentationMode ? '#05070B' : 'var(--pr-app-bg)' }}
        >
          {/* Presentation Mode Minimal Floating HUD */}
          {isPresentationMode && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-white text-xs shadow-xl backdrop-blur">
              <button
                type="button"
                disabled={activeIndex <= 0}
                onClick={() => goToSlide(activeIndex - 1)}
                className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                aria-label="Previous slide"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono-tabular px-1.5">
                {activeIndex + 1} / {totalSlides}
              </span>
              <button
                type="button"
                disabled={activeIndex >= totalSlides - 1}
                onClick={() => goToSlide(activeIndex + 1)}
                className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                aria-label="Next slide"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <div className="w-px h-4 bg-white/20 mx-0.5" />
              <button
                type="button"
                onClick={exitPresentationMode}
                className="px-2 py-1 rounded-full hover:bg-white/15 flex items-center gap-1 text-[11px] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Exit
              </button>
            </div>
          )}

          {/* Stage Area */}
          <div
            ref={stageRef}
            data-zoom-surface="local"
            onMouseDown={(e) => {
              if (e.button !== 0 || !stageNeedsScroll || viewMode === 'thumbnail' || viewMode === 'reading') return;
              // Allow text selection inside text layers when Alt is not held unless user grabs outside/with middle or left drag when zoomed
              const target = e.target as HTMLElement | null;
              if (target?.closest('.textLayer') || target?.closest('.pr-slide-katex')) return;
              const el = stageRef.current;
              if (!el) return;
              panOriginRef.current = {
                x: e.clientX,
                y: e.clientY,
                scrollLeft: el.scrollLeft,
                scrollTop: el.scrollTop,
              };
              setPanning(true);
            }}
            onMouseMove={(e) => {
              const orig = panOriginRef.current;
              const el = stageRef.current;
              if (!orig || !el) return;
              el.scrollLeft = orig.scrollLeft - (e.clientX - orig.x);
              el.scrollTop = orig.scrollTop - (e.clientY - orig.y);
            }}
            onMouseUp={() => {
              panOriginRef.current = null;
              setPanning(false);
            }}
            onMouseLeave={() => {
              panOriginRef.current = null;
              setPanning(false);
            }}
            onWheel={(e) => {
              if (!isPresentationMode || e.ctrlKey || e.metaKey) return;
              if (Math.abs(e.deltaY) >= 24) {
                if (e.deltaY > 0) goToSlide(activeIndex + 1);
                else goToSlide(activeIndex - 1);
              }
            }}
            onTouchStart={(e) => {
              if (e.touches.length === 1 && !stageNeedsScroll) {
                touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
              }
            }}
            onTouchEnd={(e) => {
              if (e.changedTouches.length === 1 && touchStartRef.current && !stageNeedsScroll) {
                const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
                const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
                touchStartRef.current = null;
                if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                  if (dx < 0) goToSlide(activeIndex + 1);
                  else goToSlide(activeIndex - 1);
                }
              }
            }}
            className={`flex-1 min-w-0 min-h-0 ${
              viewMode === 'thumbnail' || viewMode === 'reading'
                ? 'overflow-y-auto p-4 sm:p-6'
                : viewMode === 'continuous'
                ? 'overflow-auto p-4 sm:p-6'
                : stageNeedsScroll
                ? `overflow-auto p-4 ${panning ? 'cursor-grabbing' : 'cursor-grab'}`
                : 'overflow-hidden p-3 sm:p-5 flex items-center justify-center'
            }`}
          >
            {meta && meta.slideCount === 0 ? (
              <div
                className="rounded-xl border px-6 py-8 text-center max-w-md mx-auto my-auto space-y-2"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
              >
                <div className="text-sm font-medium">This presentation contains 0 slides</div>
                <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No slides were found inside this deck.
                </p>
              </div>
            ) : !meta ? (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                <span>Inspecting presentation structure…</span>
              </div>
            ) : viewMode === 'thumbnail' ? (
              /* THUMBNAIL OVERVIEW MODE */
              <div className="max-w-7xl mx-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {meta.slides.map((s) => (
                  <LazySlidePreviewCard
                    key={s.index}
                    fileId={fileId}
                    slideIndex={s.index}
                    title={s.title}
                    totalSlides={meta.slideCount}
                    aspectRatio={aspectRatio}
                    widthPx={240}
                    active={s.index === activeIndex}
                    pdfDoc={pdfDoc}
                    getCachedSlide={getCachedSlide}
                    requestSlide={requestSlide}
                    onSelect={(idx) => {
                      goToSlide(idx);
                      setViewMode('slide');
                    }}
                    variant="grid"
                  />
                ))}
              </div>
            ) : viewMode === 'reading' ? (
              /* READING MODE (ACCESSIBLE EXTRACTED TEXT & NOTES) */
              <div className="max-w-4xl mx-auto space-y-4">
                {loadingReadingSlides && readingSlides.length === 0 ? (
                  <div className="flex items-center justify-center py-12 gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Loader2 className="w-4 h-4 animate-spin" /> Extracting slide reading view…
                  </div>
                ) : (
                  readingSlides.map((s) => (
                    <article
                      key={s.index}
                      className="rounded-xl border p-5 space-y-3 select-text"
                      style={{
                        borderColor: s.index === activeIndex ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: 'var(--pr-panel-bg)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 border-b pb-2" style={{ borderColor: 'var(--pr-border)' }}>
                        <h3 className="text-sm font-semibold">
                          Slide {s.index + 1}: {s.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            goToSlide(s.index);
                            setViewMode('slide');
                          }}
                          className="pr-btn px-2 py-1 text-[11px]"
                        >
                          Open Slide
                        </button>
                      </div>
                      <div className="space-y-2 text-sm leading-relaxed">
                        {s.elements.map((el, eIdx) => {
                          if (el.type === 'heading') {
                            return (
                              <div key={eIdx} className="font-semibold text-base">
                                {el.text}
                              </div>
                            );
                          }
                          if (el.type === 'text') {
                            return <p key={eIdx}>{el.text}</p>;
                          }
                          if (el.type === 'list' && el.items) {
                            return (
                              <ul key={eIdx} className="list-disc pl-5 space-y-1">
                                {el.items.map((it, i) => (
                                  <li key={i}>{it}</li>
                                ))}
                              </ul>
                            );
                          }
                          if (el.type === 'table' && el.rows) {
                            return (
                              <div key={eIdx} className="overflow-x-auto">
                                <table className="w-full border-collapse text-xs">
                                  <tbody>
                                    {el.rows.map((row, rIdx) => (
                                      <tr key={rIdx}>
                                        {row.map((cell, cIdx) => (
                                          <td key={cIdx} className="border px-2 py-1" style={{ borderColor: 'var(--pr-border)' }}>
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          }
                          return null;
                        })}
                      </div>
                      {s.notes && (
                        <div className="pt-2 border-t text-xs" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                          <strong>Speaker Notes:</strong> {s.notes}
                        </div>
                      )}
                    </article>
                  ))
                )}
              </div>
            ) : viewMode === 'continuous' ? (
              /* CONTINUOUS LAYOUT-PRESERVING MODE */
              <div className="flex flex-col items-center gap-6 min-w-max mx-auto">
                {meta.slides.map((s) => (
                  <ContinuousSlideRow
                    key={s.index}
                    fileId={fileId}
                    slideIndex={s.index}
                    title={s.title}
                    aspectRatio={aspectRatio}
                    slideWidthPt={slideWidthPt}
                    slideHeightPt={slideHeightPt}
                    scale={activeStageScale}
                    shouldRender={Math.abs(s.index - activeIndex) <= 3}
                    searchQuery={searchQuery}
                    pdfDoc={pdfDoc}
                    getCachedSlide={getCachedSlide}
                    requestSlide={requestSlide}
                    onBecomeVisible={(idx) => setActiveIndex(idx)}
                  />
                ))}
              </div>
            ) : (
              /* SINGLE SLIDE MODE & PRESENTATION MODE */
              <div className="min-w-full min-h-full flex items-center justify-center">
                {activeEngine === 'libreoffice-pdf' && pdfDoc ? (
                  <PdfSlideCanvas
                    pdfDoc={pdfDoc}
                    pageNumber={activeIndex + 1}
                    targetWidthPx={effectiveDisplayW}
                    targetHeightPx={effectiveDisplayH}
                    searchQuery={searchQuery}
                    interactive={!isPresentationMode}
                  />
                ) : activeSlideDetail ? (
                  <SlideCanvasStage
                    fileId={fileId}
                    slide={activeSlideDetail}
                    scale={activeStageScale}
                    searchQuery={searchQuery}
                    interactive={!isPresentationMode}
                    idPrefix={`stage-${activeIndex}`}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                    <span>{loadingSlide ? `Loading slide ${activeIndex + 1}…` : 'Preparing slide…'}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Speaker Notes Drawer */}
          {!isPresentationMode && notesOpen && (
            <div
              className="border-t xl:border-t-0 xl:border-l px-4 py-3 max-h-44 xl:max-h-none xl:w-80 overflow-auto text-xs shrink-0 select-text"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
            >
              <div className="font-semibold mb-1.5 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Speaker Notes — Slide {activeIndex + 1}
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">
                {activeSlideDetail?.notes ? activeSlideDetail.notes : 'No speaker notes for this slide.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Dedicated Clean Print Portal (Hides UI chrome, preserves exact slide aspect ratios & light theme) */}
      {printSlides &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="pr-slide-print-portal">
            {printSlides.map((s) => {
              const sW = s.slideWidthPt || 960;
              const sH = s.slideHeightPt || 540;
              const printScale = Math.min(920 / sW, 640 / sH);
              return (
                <div key={s.index} className="pr-slide-print-sheet">
                  {pdfDoc ? (
                    <PdfSlideCanvas
                      pdfDoc={pdfDoc}
                      pageNumber={s.index + 1}
                      targetWidthPx={Math.round(sW * printScale)}
                      targetHeightPx={Math.round(sH * printScale)}
                      interactive={false}
                      showShadow={false}
                    />
                  ) : (
                    <SlideCanvasStage
                      fileId={fileId}
                      slide={s}
                      scale={printScale}
                      interactive={false}
                      idPrefix={`print-${s.index}`}
                      showShadow={false}
                    />
                  )}
                </div>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
};

export default PresentationReader;
