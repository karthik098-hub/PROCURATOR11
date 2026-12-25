import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeWheelScaleFactor } from '../../shared/zoomEngine';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Grid,
  ListTree,
  Lock,
  Printer,
  RefreshCw,
  Rows3,
  Search,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react';
import type { FileBookmark, PdfLayoutMode, ReaderThemeMode } from '../../shared/filePreview';
import { apiAuthorizedFetch } from '../api';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  createTrackedObjectUrl,
  fetchProtectedFileBlob,
  revokeTrackedObjectUrl,
} from '../services/authenticatedFiles';
import {
  createAuthorizedPdfRangeTransport,
  isRecoverablePdfTransportError,
  PDF_FULL_FALLBACK_MAX_BYTES,
  PDF_INITIAL_PROBE_BYTES,
  PDF_RANGE_CHUNK_SIZE,
  PDF_RANGE_STREAM_THRESHOLD_BYTES,
  PdfTransportError,
  type PdfDataRangeTransportLike,
  readStreamBoundedBytes,
  throwStructuredHttpError,
  validateRangeSliceResponse,
} from '../services/pdfRangeTransport';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PDFJS_OFFLINE_OPTIONS = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  isEvalSupported: false,
  useSystemFonts: true,
} as const;

const VIRTUAL_WINDOW_BUFFER = 2; // Render current page ±2 canvases, unload everything else to bound GPU/RAM

interface PdfSearchHit {
  page: number;
  snippet: string;
}

interface PdfOutlineItem {
  title: string;
  pageNumber: number | null;
  level: number;
}

/* =========================================================================
 * VIRTUALIZED PDF PAGE CANVAS (RELEASES BACKING MEMORY WHEN OFF-SCREEN)
 * ========================================================================= */

interface PdfPageSlotProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  shouldRender: boolean;
  estimatedWidth: number;
  estimatedHeight: number;
  searchQuery: string;
  readingTheme: ReaderThemeMode;
  onBecomeVisible?: (pageNumber: number) => void;
  onPagePainted?: (pageNumber: number) => void;
  onPageRenderError?: (pageNumber: number, err: unknown) => void;
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    shouldRender,
    estimatedWidth,
    estimatedHeight,
    searchQuery,
    readingTheme,
    onBecomeVisible,
    onPagePainted,
    onPageRenderError,
  }) => {
    const slotRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const [renderedSize, setRenderedSize] = useState<{ w: number; h: number } | null>(null);
    const [rendering, setRendering] = useState(false);
    const [canvasError, setCanvasError] = useState<string | null>(null);
    const [textLayerFailed, setTextLayerFailed] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);

    const onPagePaintedRef = useRef(onPagePainted);
    onPagePaintedRef.current = onPagePainted;
    const onPageRenderErrorRef = useRef(onPageRenderError);
    onPageRenderErrorRef.current = onPageRenderError;

    // Report visibility to parent for virtualized active-page tracking
    useEffect(() => {
      const el = slotRef.current;
      if (!el || !onBecomeVisible) return;
      const obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
              onBecomeVisible(pageNumber);
            }
          }
        },
        { threshold: [0.35, 0.6] }
      );
      obs.observe(el);
      return () => obs.disconnect();
    }, [pageNumber, onBecomeVisible]);

    useEffect(() => {
      const canvas = canvasRef.current;
      const textLayerDiv = textLayerRef.current;

      if (!shouldRender) {
        // Release GPU/RAM canvas backing buffer immediately when scrolled out of window
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (textLayerDiv) {
          textLayerDiv.replaceChildren();
        }
        return;
      }

      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;
      let textLayer: pdfjsLib.TextLayer | null = null;

      const render = async () => {
        setRendering(true);
        setCanvasError(null);
        setTextLayerFailed(false);
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;
          const viewport = page.getViewport({ scale });
          const w = Math.floor(viewport.width);
          const h = Math.floor(viewport.height);
          setRenderedSize({ w, h });

          const targetCanvas = canvasRef.current;
          const targetText = textLayerRef.current;
          if (!targetCanvas || !targetText) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
          targetCanvas.width = Math.max(1, Math.floor(w * dpr));
          targetCanvas.height = Math.max(1, Math.floor(h * dpr));
          targetCanvas.style.width = `${w}px`;
          targetCanvas.style.height = `${h}px`;

          const ctx = targetCanvas.getContext('2d');
          if (!ctx) {
            throw new Error('Unable to acquire 2D canvas context for PDF page rendering.');
          }

          renderTask = page.render({
            canvasContext: ctx,
            canvas: targetCanvas,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            viewport,
          });
          await renderTask.promise;
          if (cancelled) return;

          // Mark page painted as soon as the canvas finishes drawing
          onPagePaintedRef.current?.(pageNumber);

          // Isolate text layer extraction so failures keep the painted page visible
          try {
            targetText.replaceChildren();
            targetText.style.width = `${w}px`;
            targetText.style.height = `${h}px`;
            targetText.style.setProperty('--total-scale-factor', String(viewport.scale));

            textLayer = new pdfjsLib.TextLayer({
              textContentSource: page.streamTextContent(),
              container: targetText,
              viewport,
            });
            await textLayer.render();
            if (cancelled) return;

            const q = searchQuery.trim().toLowerCase();
            if (q) {
              for (const sp of Array.from(targetText.querySelectorAll('span'))) {
                if ((sp.textContent || '').toLowerCase().includes(q)) {
                  sp.classList.add('pr-pdf-match');
                }
              }
            }
          } catch (textErr) {
            if (cancelled) return;
            const tName = (textErr as Error)?.name || '';
            if (tName !== 'RenderingCancelledException' && tName !== 'AbortException') {
              targetText.replaceChildren();
              setTextLayerFailed(true);
            }
          }
        } catch (err) {
          if (cancelled) return;
          const name = (err as Error)?.name || '';
          if (name === 'RenderingCancelledException' || name === 'AbortException') return;
          const message = err instanceof Error ? err.message : 'Unable to render this PDF page.';
          setCanvasError(message);
          onPageRenderErrorRef.current?.(pageNumber, err);
        } finally {
          if (!cancelled) setRendering(false);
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
    }, [pdfDoc, pageNumber, scale, shouldRender, searchQuery, retryNonce]);

    const w = renderedSize?.w ?? Math.max(200, Math.floor(estimatedWidth * scale));
    const h = renderedSize?.h ?? Math.max(260, Math.floor(estimatedHeight * scale));

    const canvasFilter =
      readingTheme === 'dark'
        ? 'invert(0.88) hue-rotate(180deg) contrast(0.95)'
        : readingTheme === 'sepia'
        ? 'sepia(0.28) contrast(0.96)'
        : 'none';

    return (
      <div
        ref={slotRef}
        data-pdf-page={pageNumber}
        className="pr-pdf-page shadow-md rounded overflow-hidden bg-white relative shrink-0 select-text"
        style={{ width: `${w}px`, height: `${h}px`, minHeight: `${h}px` }}
      >
        {shouldRender ? (
          <>
            <canvas ref={canvasRef} className="block" style={{ filter: canvasFilter }} />
            <div ref={textLayerRef} className="textLayer" />
            {rendering && (
              <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-mono-tabular">
                Page {pageNumber}...
              </div>
            )}
            {textLayerFailed && !canvasError && (
              <div
                className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px]"
                title="Page rendered as image; text selection layer could not be extracted."
              >
                Image-only page
              </div>
            )}
            {canvasError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-neutral-900/90 text-white">
                <AlertTriangle className="w-6 h-6 text-amber-400" />
                <div className="text-xs font-semibold">Page {pageNumber} failed to render</div>
                <p className="text-[11px] opacity-80 max-w-xs">{canvasError}</p>
                <button
                  type="button"
                  onClick={() => setRetryNonce((n) => n + 1)}
                  className="mt-1 px-3 py-1.5 rounded bg-white/15 hover:bg-white/25 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Page
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-neutral-400 font-mono-tabular bg-neutral-100">
            Page {pageNumber}
          </div>
        )}
      </div>
    );
  }
);

/* =========================================================================
 * LAZY PDF THUMBNAIL ITEM
 * ========================================================================= */

const PdfThumbnailItem: React.FC<{
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: (p: number) => void;
}> = React.memo(({ pdfDoc, pageNumber, active, onSelect }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const thumbScale = 110 / Math.max(1, base.width);
        const vp = page.getViewport({ scale: thumbScale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        task = page.render({ canvasContext: ctx, canvas, viewport: vp });
        await task.promise;
      } catch {
        // ignore thumbnail render errors
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // ignore
      }
    };
  }, [visible, pdfDoc, pageNumber]);

  return (
    <button
      ref={wrapRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      className="flex flex-col items-center gap-1 p-1.5 rounded border text-center cursor-pointer transition-colors"
      style={{
        borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
        backgroundColor: active ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
      }}
    >
      <div className="w-[110px] min-h-[140px] bg-white rounded overflow-hidden flex items-center justify-center shadow-sm">
        <canvas ref={canvasRef} className="block max-w-full" />
      </div>
      <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
        {pageNumber}
      </span>
    </button>
  );
});

/* =========================================================================
 * MAIN AUTHENTICATED PDF VIEWER
 * ========================================================================= */

export interface AuthenticatedPdfViewerProps {
  fileId: string;
  url: string;
  displayName: string;
  sizeBytes?: number;
  initialPage?: number | null;
  initialZoom?: number | null;
  readingTheme?: ReaderThemeMode;
  layoutMode?: PdfLayoutMode;
  searchOpen?: boolean;
  onToggleSearch?: () => void;
  bookmarks?: FileBookmark[];
  onAddBookmark?: (pageNumber: number) => void;
  onDeleteBookmark?: (bookmarkId: string) => void;
  onProgressChange?: (info: { page: number; totalPages: number; zoom: number; layoutMode: PdfLayoutMode }) => void;
  onStageTap?: () => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
  onLoadingProgress?: (info: { phase: string; loadedBytes?: number; totalBytes?: number | null }) => void;
  externalJumpPage?: number | null;
}

export const AuthenticatedPdfViewer: React.FC<AuthenticatedPdfViewerProps> = ({
  fileId,
  url,
  sizeBytes,
  initialPage = 1,
  initialZoom = null,
  readingTheme = 'system',
  layoutMode: layoutModeProp = 'continuous',
  searchOpen: searchOpenProp = false,
  onToggleSearch,
  bookmarks = [],
  onAddBookmark,
  onDeleteBookmark,
  onProgressChange,
  onStageTap,
  onError,
  onStatusChange,
  onLoadingProgress,
  externalJumpPage,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(Math.max(1, initialPage || 1));
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage || 1)));
  const [layoutMode, setLayoutMode] = useState<PdfLayoutMode>(layoutModeProp);
  const [zoom, setZoom] = useState<number>(initialZoom && initialZoom >= 0.35 ? initialZoom : 1.0);
  const [fitMode, setFitMode] = useState<'custom' | 'fit-width' | 'fit-page'>(initialZoom ? 'custom' : 'fit-width');
  const [basePageSize, setBasePageSize] = useState<{ w: number; h: number }>({ w: 612, h: 792 });
  const [rangeStreamActive, setRangeStreamActive] = useState(false);

  // Password-protected PDF prompt state
  const [passwordRequest, setPasswordRequest] = useState<{
    reason: number;
    updatePassword: (pw: string) => void;
  } | null>(null);
  const [passwordInput, setPasswordInput] = useState('');

  // Side drawer: outline, thumbnails, bookmarks
  const [sidePanel, setSidePanel] = useState<'none' | 'outline' | 'thumbnails' | 'bookmarks'>('none');
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);

  // Search state
  const [localSearchOpen, setLocalSearchOpen] = useState(false);
  const searchOpen = onToggleSearch ? searchOpenProp : localSearchOpen;
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [activeHitIdx, setActiveHitIdx] = useState(0);
  const [printing, setPrinting] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const activePdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const openSeqRef = useRef(0);
  const firstPagePaintedRef = useRef(false);
  const requestedInitialPageRef = useRef(Math.max(1, initialPage || 1));
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastTapRef = useRef<number>(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const onProgressRef = useRef(onProgressChange);
  onProgressRef.current = onProgressChange;
  const onLoadingProgressRef = useRef(onLoadingProgress);
  onLoadingProgressRef.current = onLoadingProgress;

  useEffect(() => {
    setLayoutMode(layoutModeProp);
  }, [layoutModeProp]);

  const handlePagePainted = useCallback((paintedPage: number) => {
    if (!firstPagePaintedRef.current) {
      firstPagePaintedRef.current = true;
      onStatusChangeRef.current?.('ready');
      onLoadingProgressRef.current?.({ phase: `Rendered page ${paintedPage}` });
    }
  }, []);

  const handlePageRenderError = useCallback((failedPage: number, err: unknown) => {
    if (!firstPagePaintedRef.current && failedPage === requestedInitialPageRef.current) {
      const classified = classifyFileLoadError(err);
      if (classified.kind !== 'aborted') {
        onErrorRef.current(classified);
      }
    }
  }, []);

  // Load PDF document via authenticated fetch or strictly validated authenticated HTTP Range transport
  useEffect(() => {
    const reqId = ++openSeqRef.current;
    let cancelled = false;
    const isStale = () => cancelled || openSeqRef.current !== reqId;
    const ctrl = new AbortController();
    let activeLoadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let activeTransport: PdfDataRangeTransportLike | null = null;
    let activeTransportAbort: AbortController | null = null;

    const cleanupTaskAndTransport = async () => {
      try {
        activeTransportAbort?.abort();
      } catch {
        // ignore
      }
      activeTransportAbort = null;
      try {
        activeTransport?.abort();
      } catch {
        // ignore
      }
      activeTransport = null;
      if (activeLoadingTask) {
        const toDestroy = activeLoadingTask;
        activeLoadingTask = null;
        try {
          await toDestroy.destroy();
        } catch {
          // ignore
        }
      }
    };

    firstPagePaintedRef.current = false;
    requestedInitialPageRef.current = Math.max(1, initialPage || 1);
    setPdfDoc(null);
    setNumPages(0);
    setOutline([]);
    setSearchHits([]);
    setSearchQuery('');
    setPasswordRequest(null);
    setPasswordInput('');
    setRangeStreamActive(false);
    onStatusChangeRef.current?.('opening');
    onLoadingProgressRef.current?.({ phase: 'Opening PDF...', loadedBytes: 0, totalBytes: sizeBytes ?? null });

    const attachPasswordHandler = (task: pdfjsLib.PDFDocumentLoadingTask) => {
      task.onPassword = (updatePassword: (password: string) => void, reason: number) => {
        if (isStale()) return;
        setPasswordRequest({ reason, updatePassword });
        onLoadingProgressRef.current?.({ phase: 'Waiting for PDF password...' });
      };
    };

    const loadFullBytesBounded = async (maxBytes: number): Promise<pdfjsLib.PDFDocumentProxy> => {
      onStatusChangeRef.current?.('loading');
      onLoadingProgressRef.current?.({ phase: 'Downloading PDF bytes...', loadedBytes: 0, totalBytes: sizeBytes ?? null });
      const res = await apiAuthorizedFetch(url, {
        method: 'GET',
        isFormData: true,
        signal: ctrl.signal,
      });
      if (isStale()) throw new DOMException('Aborted', 'AbortError');
      const bytes = await readStreamBoundedBytes(res, maxBytes, {
        signal: ctrl.signal,
        onProgress: (loadedBytes, totalBytes) => {
          if (!isStale()) {
            onLoadingProgressRef.current?.({ phase: 'Loading PDF...', loadedBytes, totalBytes });
          }
        },
      });
      if (isStale()) throw new DOMException('Aborted', 'AbortError');
      const task = pdfjsLib.getDocument({
        data: bytes,
        ...PDFJS_OFFLINE_OPTIONS,
      });
      activeLoadingTask = task;
      attachPasswordHandler(task);
      return await task.promise;
    };

    const loadDocument = async () => {
      try {
        let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
        const knownSize = typeof sizeBytes === 'number' && sizeBytes > 0 ? sizeBytes : null;
        const shouldTryRange = knownSize !== null && knownSize > PDF_RANGE_STREAM_THRESHOLD_BYTES;

        if (shouldTryRange) {
          let transportFatalError: unknown = null;
          let usedRangeTransport = false;

          try {
            const probeEndInclusive = Math.min(knownSize - 1, PDF_INITIAL_PROBE_BYTES - 1);
            const probeRes = await apiAuthorizedFetch(url, {
              method: 'GET',
              isFormData: true,
              signal: ctrl.signal,
              headers: {
                Range: `bytes=0-${probeEndInclusive}`,
              },
            });
            if (isStale()) return;
            onStatusChangeRef.current?.('loading');

            if (probeRes.status === 401 || probeRes.status === 403 || probeRes.status === 404 || probeRes.status === 423) {
              await throwStructuredHttpError(probeRes);
            }

            if (probeRes.status === 206) {
              const probeAb = await probeRes.arrayBuffer();
              if (isStale()) return;
              const validatedProbe = validateRangeSliceResponse(
                probeRes,
                probeAb,
                0,
                probeEndInclusive + 1
              );
              const totalLen = validatedProbe.total;
              setRangeStreamActive(true);
              usedRangeTransport = true;

              const tAbort = new AbortController();
              activeTransportAbort = tAbort;
              const onParentAbort = () => tAbort.abort();
              ctrl.signal.addEventListener('abort', onParentAbort, { once: true });

              let rejectTransportPromise: ((reason: unknown) => void) | null = null;
              const transportErrorPromise = new Promise<never>((_resolve, reject) => {
                rejectTransportPromise = reject;
              });

              const transport = createAuthorizedPdfRangeTransport(
                pdfjsLib.PDFDataRangeTransport as unknown as new (
                  length: number,
                  initialData: Uint8Array | null
                ) => PdfDataRangeTransportLike,
                {
                  url,
                  length: totalLen,
                  initialData: validatedProbe.bytes,
                  signal: tAbort.signal,
                  onRangeChunkLoaded: (loadedBytes, totalBytes) => {
                    if (!isStale()) {
                      onLoadingProgressRef.current?.({
                        phase: 'Streaming PDF ranges...',
                        loadedBytes,
                        totalBytes,
                      });
                    }
                  },
                  onTransportError: (err) => {
                    transportFatalError = err;
                    rejectTransportPromise?.(err);
                  },
                }
              );
              activeTransport = transport;

              const task = pdfjsLib.getDocument({
                range: transport as unknown as pdfjsLib.PDFDataRangeTransport,
                rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
                disableStream: true,
                disableAutoFetch: true,
                ...PDFJS_OFFLINE_OPTIONS,
              });
              activeLoadingTask = task;
              attachPasswordHandler(task);

              loadedDoc = await Promise.race([task.promise, transportErrorPromise]);
            } else if (probeRes.status === 200) {
              // Server ignored Range and returned 200: validate complete response strictly under 32 MiB cap
              const fullBytes = await readStreamBoundedBytes(probeRes, PDF_FULL_FALLBACK_MAX_BYTES, {
                signal: ctrl.signal,
                onProgress: (loadedBytes, totalBytes) => {
                  if (!isStale()) {
                    onLoadingProgressRef.current?.({ phase: 'Loading PDF...', loadedBytes, totalBytes });
                  }
                },
              });
              if (isStale()) return;
              const task = pdfjsLib.getDocument({
                data: fullBytes,
                ...PDFJS_OFFLINE_OPTIONS,
              });
              activeLoadingTask = task;
              attachPasswordHandler(task);
              loadedDoc = await task.promise;
            } else if (!probeRes.ok) {
              await throwStructuredHttpError(probeRes);
            } else {
              throw new PdfTransportError(
                'RANGE_STATUS_MISMATCH',
                `Unexpected HTTP ${probeRes.status} while probing PDF byte ranges.`,
                { status: probeRes.status, recoverable: true }
              );
            }
          } catch (rangeErr) {
            if (isStale()) return;
            const effectiveErr = transportFatalError ?? rangeErr;
            await cleanupTaskAndTransport();
            setRangeStreamActive(false);

            const canRetryBoundedFull =
              usedRangeTransport &&
              isRecoverablePdfTransportError(effectiveErr) &&
              knownSize !== null &&
              knownSize <= PDF_FULL_FALLBACK_MAX_BYTES;

            if (!canRetryBoundedFull) {
              throw effectiveErr;
            }
            // Single bounded full-bytes fallback for recoverable range transport failure <= 32 MiB
            onLoadingProgressRef.current?.({
              phase: 'Retrying PDF via direct local read...',
              loadedBytes: 0,
              totalBytes: knownSize,
            });
            loadedDoc = await loadFullBytesBounded(PDF_FULL_FALLBACK_MAX_BYTES);
          }
        } else {
          loadedDoc = await loadFullBytesBounded(PDF_FULL_FALLBACK_MAX_BYTES);
        }

        if (!loadedDoc || isStale()) {
          await cleanupTaskAndTransport();
          return;
        }

        setPasswordRequest(null);
        activePdfRef.current = loadedDoc;
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);

        // Determine page 1 baseline size for virtualization placeholders
        try {
          const firstPage = await loadedDoc.getPage(1);
          if (!isStale()) {
            const vp = firstPage.getViewport({ scale: 1 });
            setBasePageSize({ w: vp.width, h: vp.height });
          }
        } catch {
          // keep default letter ratio
        }

        // Extract outline / Table of Contents asynchronously
        void (async () => {
          try {
            const rawOutline = await loadedDoc.getOutline();
            if (!rawOutline || isStale()) return;
            const flat: PdfOutlineItem[] = [];
            const walk = async (items: typeof rawOutline, level: number) => {
              for (const item of items) {
                if (flat.length >= 300) break;
                let pageNumber: number | null = null;
                try {
                  const dest =
                    typeof item.dest === 'string' ? await loadedDoc.getDestination(item.dest) : item.dest;
                  if (Array.isArray(dest) && dest[0]) {
                    const idx = await loadedDoc.getPageIndex(dest[0] as Parameters<typeof loadedDoc.getPageIndex>[0]);
                    pageNumber = idx + 1;
                  }
                } catch {
                  pageNumber = null;
                }
                flat.push({ title: item.title || 'Untitled section', pageNumber, level });
                if (item.items && item.items.length > 0) {
                  await walk(item.items, Math.min(4, level + 1));
                }
              }
            };
            await walk(rawOutline, 0);
            if (!isStale()) setOutline(flat);
          } catch {
            // outline optional
          }
        })();

        const startPage = Math.max(1, Math.min(loadedDoc.numPages, initialPage || 1));
        requestedInitialPageRef.current = startPage;
        setPageNum(startPage);
        setPageInput(String(startPage));
        onLoadingProgressRef.current?.({ phase: `Rendering page ${startPage} of ${loadedDoc.numPages}...` });
        // Note: status transitions to 'ready' in handlePagePainted once the first requested page actually paints
      } catch (err) {
        if (isStale()) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        onErrorRef.current(classified);
      }
    };

    void loadDocument();

    return () => {
      cancelled = true;
      ctrl.abort();
      void cleanupTaskAndTransport();
      if (activePdfRef.current) {
        void activePdfRef.current.cleanup().catch(() => {});
        activePdfRef.current = null;
      }
    };
  }, [fileId, url, sizeBytes]);

  // Track live viewport size so Fit Width / Fit Page recomputes smoothly on desktop window resize or sidebar toggle
  const [stageDims, setStageDims] = useState<{ w: number; h: number }>({ w: 900, h: 700 });
  const [isDraggingStage, setIsDraggingStage] = useState(false);
  const dragPanRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      setStageDims((prev) =>
        prev.w === el.clientWidth && prev.h === el.clientHeight
          ? prev
          : { w: el.clientWidth, h: el.clientHeight }
      );
    };
    sync();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [pdfDoc, sidePanel]);

  // Compute responsive Fit-Width / Fit-Page scale
  const effectiveScale = useMemo(() => {
    if (fitMode === 'custom') return zoom;
    const availW = Math.max(240, stageDims.w - 48);
    const availH = Math.max(240, stageDims.h - 48);
    if (fitMode === 'fit-width') {
      return Math.max(0.4, Math.min(3.0, Number((availW / basePageSize.w).toFixed(2))));
    }
    const wScale = availW / basePageSize.w;
    const hScale = availH / basePageSize.h;
    return Math.max(0.4, Math.min(3.0, Number(Math.min(wScale, hScale).toFixed(2))));
  }, [fitMode, zoom, basePageSize, stageDims]);

  // Report reading progress when page/zoom/layout changes
  useEffect(() => {
    if (!pdfDoc || numPages <= 0) return;
    onProgressRef.current?.({
      page: pageNum,
      totalPages: numPages,
      zoom: effectiveScale,
      layoutMode,
    });
  }, [pdfDoc, pageNum, numPages, effectiveScale, layoutMode]);

  const goToPage = useCallback(
    (next: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, next));
      setPageNum(clamped);
      setPageInput(String(clamped));
      if (layoutMode === 'continuous' && stageRef.current) {
        const targetEl = stageRef.current.querySelector(`[data-pdf-page="${clamped}"]`) as HTMLElement | null;
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }
    },
    [numPages, layoutMode]
  );

  // External jump (from bookmark drawer in parent modal)
  useEffect(() => {
    if (externalJumpPage && externalJumpPage >= 1 && numPages > 0) {
      goToPage(externalJumpPage);
    }
  }, [externalJumpPage, numPages, goToPage]);

  // Scroll to initialPage once continuous slots mount
  useEffect(() => {
    if (pdfDoc && initialPage && initialPage > 1 && layoutMode === 'continuous') {
      const t = setTimeout(() => goToPage(initialPage), 80);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [pdfDoc, initialPage, layoutMode, goToPage]);

  // Desktop Ctrl+Wheel smooth zoom (non-passive so Electron window zoom does not hijack)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      setFitMode('custom');
      setZoom((prev) => {
        const base = fitMode === 'custom' ? prev : effectiveScale;
        const next = computeWheelScaleFactor(base, e.deltaY, e.deltaMode, 0.4, 3.5);
        return Number(next.toFixed(2));
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fitMode, effectiveScale, pdfDoc]);

  // Desktop keyboard navigation & zoom shortcuts
  useEffect(() => {
    if (!pdfDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (inInput) return;

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          setFitMode('custom');
          setZoom(Math.min(3.5, Number((effectiveScale + 0.15).toFixed(2))));
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          setFitMode('custom');
          setZoom(Math.max(0.4, Number((effectiveScale - 0.15).toFixed(2))));
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          setFitMode('fit-width');
          return;
        }
      }

      if (e.key === 'PageDown' || (layoutMode === 'single' && e.key === 'ArrowRight')) {
        if (pageNum < numPages) {
          e.preventDefault();
          goToPage(pageNum + 1);
        }
      } else if (e.key === 'PageUp' || (layoutMode === 'single' && e.key === 'ArrowLeft')) {
        if (pageNum > 1) {
          e.preventDefault();
          goToPage(pageNum - 1);
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToPage(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        goToPage(numPages);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pdfDoc, pageNum, numPages, layoutMode, effectiveScale, goToPage]);

  const handleVisiblePageChange = useCallback((visiblePage: number) => {
    setPageNum(visiblePage);
    setPageInput(String(visiblePage));
  }, []);

  // Multi-page PDF search
  const runPdfSearch = useCallback(
    async (query: string) => {
      if (!pdfDoc) return;
      const clean = query.trim().toLowerCase();
      if (!clean) {
        setSearchHits([]);
        setActiveHitIdx(0);
        return;
      }
      setSearching(true);
      try {
        const hits: PdfSearchHit[] = [];
        const maxScan = Math.min(pdfDoc.numPages, 1500);
        for (let p = 1; p <= maxScan; p += 1) {
          const page = await pdfDoc.getPage(p);
          const tc = await page.getTextContent();
          const joined = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ');
          const idx = joined.toLowerCase().indexOf(clean);
          if (idx >= 0) {
            const start = Math.max(0, idx - 24);
            const end = Math.min(joined.length, idx + clean.length + 40);
            hits.push({ page: p, snippet: joined.slice(start, end).trim() });
            if (hits.length >= 200) break;
          }
        }
        setSearchHits(hits);
        setActiveHitIdx(0);
        if (hits.length > 0) goToPage(hits[0].page);
      } finally {
        setSearching(false);
      }
    },
    [pdfDoc, goToPage]
  );

  const stepSearchHit = (delta: number) => {
    if (searchHits.length === 0) return;
    const nextIdx = (activeHitIdx + delta + searchHits.length) % searchHits.length;
    setActiveHitIdx(nextIdx);
    goToPage(searchHits[nextIdx].page);
  };

  const handlePrintPdf = async () => {
    setPrinting(true);
    let objUrl: string | null = null;
    try {
      const blob = await fetchProtectedFileBlob(url);
      objUrl = createTrackedObjectUrl(blob);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.src = objUrl;
      document.body.appendChild(iframe);
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          // ignore
        }
        setTimeout(() => {
          iframe.remove();
          if (objUrl) revokeTrackedObjectUrl(objUrl);
        }, 60_000);
      };
    } catch (err) {
      if (objUrl) revokeTrackedObjectUrl(objUrl);
      onErrorRef.current(classifyFileLoadError(err));
    } finally {
      setPrinting(false);
    }
  };

  // Pinch-to-zoom, double-tap zoom, and swipe page turning for touch screens
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom: effectiveScale };
    } else if (e.touches.length === 1) {
      swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const ratio = Math.hypot(dx, dy) / Math.max(10, pinchStartRef.current.dist);
      const nextZoom = Math.max(0.4, Math.min(3.5, Number((pinchStartRef.current.zoom * ratio).toFixed(2))));
      setFitMode('custom');
      setZoom(nextZoom);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) pinchStartRef.current = null;
    if (e.changedTouches.length === 1 && swipeStartRef.current) {
      const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
      const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
      swipeStartRef.current = null;

      if (layoutMode === 'single' && Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0 && pageNum < numPages) goToPage(pageNum + 1);
        else if (dx > 0 && pageNum > 1) goToPage(pageNum - 1);
        return;
      }

      // Double-tap zoom toggle
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
        const now = Date.now();
        if (now - lastTapRef.current < 280) {
          lastTapRef.current = 0;
          if (fitMode === 'fit-width') {
            setFitMode('custom');
            setZoom(Math.min(3.0, Number((effectiveScale * 1.65).toFixed(2))));
          } else {
            setFitMode('fit-width');
          }
        } else {
          lastTapRef.current = now;
        }
      }
    }
  };

  const pageNumbers = useMemo(() => {
    if (numPages <= 0) return [];
    if (layoutMode === 'single') return [pageNum];
    const arr: number[] = [];
    for (let i = 1; i <= numPages; i += 1) arr.push(i);
    return arr;
  }, [numPages, layoutMode, pageNum]);

  const progressPct = numPages > 0 ? Math.round((pageNum / numPages) * 100) : 0;

  const stageBg =
    readingTheme === 'dark'
      ? '#111318'
      : readingTheme === 'sepia'
      ? '#EFE6D5'
      : readingTheme === 'light'
      ? '#F1F3F5'
      : 'var(--pr-app-bg)';

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Compact Sub-Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        {/* Left: Layout & Drawers */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'outline' ? 'none' : 'outline'))}
            className={`pr-btn min-h-[36px] px-2 flex items-center gap-1 text-[11px] ${
              sidePanel === 'outline' ? 'pr-btn-accent' : ''
            }`}
            title="Document outline"
          >
            <ListTree className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Outline</span>
          </button>
          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'thumbnails' ? 'none' : 'thumbnails'))}
            className={`pr-btn min-h-[36px] px-2 flex items-center gap-1 text-[11px] ${
              sidePanel === 'thumbnails' ? 'pr-btn-accent' : ''
            }`}
            title="Page thumbnails"
          >
            <Grid className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Pages</span>
          </button>
          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'bookmarks' ? 'none' : 'bookmarks'))}
            className={`pr-btn min-h-[36px] px-2 flex items-center gap-1 text-[11px] ${
              sidePanel === 'bookmarks' ? 'pr-btn-accent' : ''
            }`}
            title="Bookmarks"
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Bookmarks ({bookmarks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setLayoutMode((m) => (m === 'continuous' ? 'single' : 'continuous'))}
            className="pr-btn min-h-[36px] px-2 flex items-center gap-1 text-[11px]"
            title={layoutMode === 'continuous' ? 'Switch to single-page mode' : 'Switch to continuous scroll'}
          >
            {layoutMode === 'continuous' ? <Rows3 className="w-3.5 h-3.5" /> : <Columns2 className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">{layoutMode === 'continuous' ? 'Continuous' : 'Single Page'}</span>
          </button>
        </div>

        {/* Center: Page Jump */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!pdfDoc || pageNum <= 1}
            onClick={() => goToPage(pageNum - 1)}
            className="pr-btn min-w-[36px] min-h-[36px] flex items-center justify-center disabled:opacity-40"
            aria-label="Previous page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) goToPage(parsed);
            }}
            className="flex items-center gap-1"
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
              onBlur={() => {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) goToPage(parsed);
                else setPageInput(String(pageNum));
              }}
              className="pr-input w-12 text-center py-1 text-xs font-mono-tabular"
              aria-label="Current page number"
            />
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              / {numPages || '—'}
            </span>
          </form>
          <button
            type="button"
            disabled={!pdfDoc || pageNum >= numPages}
            onClick={() => goToPage(pageNum + 1)}
            className="pr-btn min-w-[36px] min-h-[36px] flex items-center justify-center disabled:opacity-40"
            aria-label="Next page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {rangeStreamActive && (
            <span
              className="hidden sm:inline ml-1 text-[10px] font-mono-tabular"
              style={{ color: 'var(--pr-accent)' }}
              title="Streamed via authenticated HTTP Range requests"
            >
              Streamed
            </span>
          )}
        </div>

        {/* Right: Zoom Presets, Fit, Find, Print */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setFitMode('custom');
              setZoom(Math.max(0.4, Number((effectiveScale - 0.15).toFixed(2))));
            }}
            className="pr-btn min-w-[34px] min-h-[34px] flex items-center justify-center"
            title="Zoom out (Ctrl + -)"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <select
            value={fitMode === 'fit-width' ? 'fit-width' : fitMode === 'fit-page' ? 'fit-page' : String(Math.round(effectiveScale * 100))}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'fit-width' || v === 'fit-page') {
                setFitMode(v);
              } else {
                const pct = Number.parseInt(v, 10);
                if (Number.isFinite(pct) && pct >= 40 && pct <= 350) {
                  setFitMode('custom');
                  setZoom(Number((pct / 100).toFixed(2)));
                }
              }
            }}
            aria-label="Zoom level"
            title="Zoom level (Ctrl + Scroll)"
            className="pr-input py-1 px-1.5 text-[11px] font-mono-tabular cursor-pointer"
          >
            <option value="fit-width">Fit Width ({Math.round(effectiveScale * 100)}%)</option>
            <option value="fit-page">Fit Page</option>
            {[75, 100, 125, 150, 200, 250].map((pct) => (
              <option key={pct} value={String(pct)}>
                {pct}%
              </option>
            ))}
            {fitMode === 'custom' && ![75, 100, 125, 150, 200, 250].includes(Math.round(effectiveScale * 100)) && (
              <option value={String(Math.round(effectiveScale * 100))}>{Math.round(effectiveScale * 100)}%</option>
            )}
          </select>
          <button
            type="button"
            onClick={() => {
              setFitMode('custom');
              setZoom(Math.min(3.5, Number((effectiveScale + 0.15).toFixed(2))));
            }}
            className="pr-btn min-w-[34px] min-h-[34px] flex items-center justify-center"
            title="Zoom in (Ctrl + +)"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {!onToggleSearch && (
            <button
              type="button"
              onClick={() => setLocalSearchOpen((v) => !v)}
              className={`pr-btn min-h-[34px] px-2 flex items-center gap-1 text-[11px] ${
                searchOpen ? 'pr-btn-accent' : ''
              }`}
              title="Search document (Ctrl+F)"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={!pdfDoc || printing}
            onClick={() => void handlePrintPdf()}
            className="hidden sm:flex pr-btn min-h-[34px] px-2.5 items-center gap-1 text-[11px] disabled:opacity-40"
            title="Print PDF"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Print</span>
          </button>
        </div>
      </div>

      {/* In-PDF Search Bar */}
      {searchOpen && (
        <div
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runPdfSearch(searchQuery);
            }}
            className="flex items-center gap-1.5 flex-1 max-w-md"
          >
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search text across pages..."
              className="pr-input flex-1 px-2.5 py-1.5 text-xs"
              autoFocus
            />
            <button type="submit" disabled={searching || !pdfDoc} className="pr-btn-accent px-3 py-1.5 text-xs">
              {searching ? 'Searching...' : 'Find'}
            </button>
          </form>
          {searchHits.length > 0 && (
            <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              <span className="font-mono-tabular">
                {activeHitIdx + 1} / {searchHits.length} (p.{searchHits[activeHitIdx]?.page})
              </span>
              <button type="button" onClick={() => stepSearchHit(-1)} className="pr-btn p-1" aria-label="Previous match">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => stepSearchHit(1)} className="pr-btn p-1" aria-label="Next match">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (onToggleSearch) onToggleSearch();
              else setLocalSearchOpen(false);
              setSearchQuery('');
              setSearchHits([]);
            }}
            className="ml-auto pr-btn p-1"
            aria-label="Close search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area: Optional Drawer + Virtualized PDF Stage */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {sidePanel !== 'none' && pdfDoc && (
          <aside
            className="w-64 max-w-[78vw] border-r flex flex-col shrink-0 overflow-hidden z-10"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <div
              className="flex items-center justify-between px-3 py-2 border-b text-xs font-semibold shrink-0"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <span>
                {sidePanel === 'outline'
                  ? 'Document Outline'
                  : sidePanel === 'thumbnails'
                  ? `Pages (${numPages})`
                  : `Bookmarks (${bookmarks.length})`}
              </span>
              <button type="button" onClick={() => setSidePanel('none')} className="pr-btn p-1" aria-label="Close panel">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-2 space-y-1">
              {sidePanel === 'outline' &&
                (outline.length === 0 ? (
                  <p className="text-xs p-2" style={{ color: 'var(--pr-text-muted)' }}>
                    This PDF does not include an embedded table of contents.
                  </p>
                ) : (
                  outline.map((item, idx) => (
                    <button
                      key={`${item.title}-${idx}`}
                      type="button"
                      disabled={!item.pageNumber}
                      onClick={() => {
                        if (item.pageNumber) goToPage(item.pageNumber);
                      }}
                      className="w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between gap-2 hover:bg-black/5 cursor-pointer disabled:opacity-50"
                      style={{ paddingLeft: `${8 + item.level * 12}px` }}
                    >
                      <span className="truncate">{item.title}</span>
                      {item.pageNumber && (
                        <span className="font-mono-tabular text-[10px] shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
                          {item.pageNumber}
                        </span>
                      )}
                    </button>
                  ))
                ))}

              {sidePanel === 'thumbnails' && (
                <div className="grid grid-cols-2 gap-2">
                  {Array.from({ length: numPages }, (_, i) => i + 1).map((p) => (
                    <PdfThumbnailItem
                      key={p}
                      pdfDoc={pdfDoc}
                      pageNumber={p}
                      active={p === pageNum}
                      onSelect={(target) => {
                        goToPage(target);
                        if (window.innerWidth < 768) setSidePanel('none');
                      }}
                    />
                  ))}
                </div>
              )}

              {sidePanel === 'bookmarks' && (
                <div className="space-y-1.5">
                  {onAddBookmark && (
                    <button
                      type="button"
                      onClick={() => onAddBookmark(pageNum)}
                      className="pr-btn-accent w-full py-1.5 text-xs flex items-center justify-center gap-1.5"
                    >
                      <Bookmark className="w-3.5 h-3.5" /> Bookmark Page {pageNum}
                    </button>
                  )}
                  {bookmarks.length === 0 ? (
                    <p className="text-xs p-2" style={{ color: 'var(--pr-text-muted)' }}>
                      No bookmarks saved for this document yet.
                    </p>
                  ) : (
                    bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-center justify-between gap-1 px-2 py-1.5 rounded border text-xs"
                        style={{ borderColor: 'var(--pr-border)' }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (bm.pageNumber) goToPage(bm.pageNumber);
                          }}
                          className="text-left flex-1 min-w-0 truncate cursor-pointer"
                        >
                          <div className="font-medium truncate">{bm.label}</div>
                          {bm.pageNumber && (
                            <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                              Page {bm.pageNumber}
                            </div>
                          )}
                        </button>
                        {onDeleteBookmark && (
                          <button
                            type="button"
                            onClick={() => onDeleteBookmark(bm.id)}
                            className="pr-btn p-1"
                            aria-label="Remove bookmark"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Password Prompt Overlay for Encrypted PDFs */}
        {passwordRequest ? (
          <div className="flex-1 flex items-center justify-center p-6" style={{ backgroundColor: stageBg }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!passwordInput.trim()) return;
                passwordRequest.updatePassword(passwordInput);
                setPasswordInput('');
              }}
              className="w-full max-w-sm rounded-xl border p-5 space-y-3"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
            >
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                <h4 className="text-sm font-semibold">Password-Protected PDF</h4>
              </div>
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                {passwordRequest.reason === 2
                  ? 'Incorrect password. Please try again.'
                  : 'Enter the document password to unlock and read this PDF offline.'}
              </p>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Document password"
                className="pr-input w-full px-3 py-2 text-sm"
                autoFocus
              />
              <button type="submit" className="pr-btn-accent w-full py-2 text-xs font-medium">
                Unlock PDF
              </button>
            </form>
          </div>
        ) : (
          <div
            ref={stageRef}
            data-zoom-surface="local"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onMouseDown={(e) => {
              const el = stageRef.current;
              if (!el || e.button !== 0) return;
              // Enable desktop click-and-drag panning when zoomed horizontally past viewport or middle-clicking
              if (el.scrollWidth > el.clientWidth + 8 && e.target === el) {
                dragPanRef.current = {
                  x: e.clientX,
                  y: e.clientY,
                  scrollLeft: el.scrollLeft,
                  scrollTop: el.scrollTop,
                };
                setIsDraggingStage(true);
              }
            }}
            onMouseMove={(e) => {
              const origin = dragPanRef.current;
              const el = stageRef.current;
              if (!origin || !el) return;
              el.scrollLeft = origin.scrollLeft - (e.clientX - origin.x);
              el.scrollTop = origin.scrollTop - (e.clientY - origin.y);
            }}
            onMouseUp={() => {
              dragPanRef.current = null;
              setIsDraggingStage(false);
            }}
            onMouseLeave={() => {
              dragPanRef.current = null;
              setIsDraggingStage(false);
            }}
            className={`flex-1 overflow-auto p-4 sm:p-6 flex flex-col items-center gap-5 relative ${
              isDraggingStage ? 'cursor-grabbing select-none' : ''
            }`}
            style={{ backgroundColor: stageBg }}
          >
            {!pdfDoc ? (
              <div className="my-auto flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                <BookOpen className="w-5 h-5 opacity-60" />
                <span>Preparing PDF pages...</span>
              </div>
            ) : (
              pageNumbers.map((p) => (
                <PdfPageSlot
                  key={p}
                  pdfDoc={pdfDoc}
                  pageNumber={p}
                  scale={effectiveScale}
                  shouldRender={Math.abs(p - pageNum) <= VIRTUAL_WINDOW_BUFFER}
                  estimatedWidth={basePageSize.w}
                  estimatedHeight={basePageSize.h}
                  searchQuery={searchQuery}
                  readingTheme={readingTheme}
                  onBecomeVisible={layoutMode === 'continuous' ? handleVisiblePageChange : undefined}
                  onPagePainted={handlePagePainted}
                  onPageRenderError={handlePageRenderError}
                />
              ))
            )}
          </div>
        )}
      </div>

      {/* Thin Reading Progress Strip */}
      {numPages > 0 && (
        <div
          className="h-1 w-full shrink-0"
          style={{ backgroundColor: 'var(--pr-border)' }}
          title={`Reading progress: ${progressPct}% (Page ${pageNum} of ${numPages})`}
        >
          <div
            className="h-full transition-all duration-150"
            style={{ width: `${progressPct}%`, backgroundColor: 'var(--pr-accent)' }}
          />
        </div>
      )}
    </div>
  );
};

export default AuthenticatedPdfViewer;
