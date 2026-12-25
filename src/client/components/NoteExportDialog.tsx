import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import katexCssRaw from 'katex/dist/katex.min.css?raw';
import {
  AlertTriangle,
  Download,
  FileImage,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  buildNoteHtmlExport,
  buildNoteSvgExport,
  buildNoteTextExport,
  NOTE_CANVAS_PADDING,
  resolveNoteContentBounds,
} from '../../shared/noteLayout';
import type { NoteDocumentPayload } from '../../shared/types';
import { apiAuthorizedFetch, buildAuthorizedHeaders, downloadAuthorizedFile } from '../api';
import { NoteCleanExportSurface, type ExportBackgroundMode } from './NoteCleanExportSurface';

export type NoteExportFormat =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'svg'
  | 'pdf'
  | 'html'
  | 'md'
  | 'txt'
  | 'procurator';

export type NoteExportArea = 'entire' | 'visible' | 'selected_area' | 'selected_objects';

export interface NoteExportDialogProps {
  open: boolean;
  noteId: string | null;
  noteTitle: string;
  doc: NoteDocumentPayload;
  visibleViewportRect?: { x: number; y: number; width: number; height: number } | null;
  selectedAreaRect?: { x: number; y: number; width: number; height: number } | null;
  selectedObjectIds?: string[];
  themeColors?: {
    appBg?: string;
    canvasBg?: string;
    textPrimary?: string;
    heading?: string;
    border?: string;
    panelBg?: string;
    accent?: string;
  };
  isSafeVault?: boolean;
  safeImageBlobMap?: Record<string, string>;
  resolveLinkedNote?: (targetNoteId: string) => { title: string; excerpt?: string } | undefined;
  onExportNotePackage?: () => Promise<void>;
  onClose: () => void;
  onExported?: (message: string) => void;
}

const SINGLE_CANVAS_MAX_DIM = 8192;
const SINGLE_CANVAS_MAX_PIXELS = 48_000_000;

function collectAllImageUrls(doc: NoteDocumentPayload): string[] {
  const urls = new Set<string>();
  const scanHtml = (html?: string) => {
    if (!html) return;
    const re = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      if (m[1]) urls.add(m[1]);
    }
  };
  scanHtml(doc.flowHtml);
  for (const r of doc.writingRegions || []) scanHtml(r.htmlContent);
  for (const o of doc.objects || []) {
    if (o.kind === 'image' || (o.kind === 'embed' && o.embedKind === 'image')) {
      const s = o.imageFileId ? `/api/files/${o.imageFileId}/content` : o.imageUrl || o.url;
      if (s) urls.add(s);
      if (o.imageUrl && o.imageUrl !== s) urls.add(o.imageUrl);
    }
    scanHtml(o.htmlContent);
  }
  return Array.from(urls);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed reading image blob'));
    reader.readAsDataURL(blob);
  });
}

function getInlineOfflineKatexCss(): string {
  // Strip external woff2/woff/ttf url(...) rules so offline exported HTML never logs broken relative font 404s
  return katexCssRaw.replace(/@font-face\s*\{[^}]*\}/gi, '');
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const NoteExportDialog: React.FC<NoteExportDialogProps> = ({
  open,
  noteId,
  noteTitle,
  doc,
  visibleViewportRect,
  selectedAreaRect,
  selectedObjectIds = [],
  themeColors,
  isSafeVault = false,
  safeImageBlobMap,
  resolveLinkedNote,
  onExportNotePackage,
  onClose,
  onExported,
}) => {
  const [format, setFormat] = useState<NoteExportFormat>('png');
  const [area, setArea] = useState<NoteExportArea>('entire');
  const [scaleMode, setScaleMode] = useState<'1' | '2' | '4' | 'custom'>('2');
  const [customScale, setCustomScale] = useState<number>(3);
  const [bgMode, setBgMode] = useState<ExportBackgroundMode>('white');
  const [customBg, setCustomBg] = useState<string>('#ffffff');
  const [includeTitle, setIncludeTitle] = useState<boolean>(true);
  const [includeBoxHeaders, setIncludeBoxHeaders] = useState<boolean>(true);
  const [autoCropWhitespace, setAutoCropWhitespace] = useState<boolean>(false);
  const [preserveSpacing, setPreserveSpacing] = useState<boolean>(true);
  const [pdfContinuous, setPdfContinuous] = useState<boolean>(false);
  const [pdfPageNumbers, setPdfPageNumbers] = useState<boolean>(true);
  const [pdfMargins, setPdfMargins] = useState<boolean>(true);
  const [filename, setFilename] = useState<string>(() => noteTitle || 'note');

  const [resolvedImageMap, setResolvedImageMap] = useState<Record<string, string>>({});
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const [allowPlaceholders, setAllowPlaceholders] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [progressMsg, setProgressMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const captureRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setFilename((noteTitle || 'note').replace(/[^\w\-. ]+/g, '_'));
      setErrorMsg(null);
      setAllowPlaceholders(false);
      setFailedImages([]);
      if (selectedAreaRect && selectedAreaRect.width > 16 && selectedAreaRect.height > 16) {
        setArea('selected_area');
      } else if (selectedObjectIds.length > 0) {
        setArea('selected_objects');
      } else {
        setArea('entire');
      }
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [open, noteTitle, selectedAreaRect, selectedObjectIds.length]);

  // JPEG cannot hold transparency
  useEffect(() => {
    if (format === 'jpeg' && bgMode === 'transparent') {
      setBgMode('white');
    }
  }, [format, bgMode]);

  const effectiveScale = scaleMode === 'custom' ? Math.max(0.5, Math.min(8, Number(customScale) || 2)) : Number(scaleMode);

  const activeClipRect = useMemo(() => {
    if (area === 'visible' && visibleViewportRect) return visibleViewportRect;
    if (area === 'selected_area' && selectedAreaRect) return selectedAreaRect;
    return null;
  }, [area, visibleViewportRect, selectedAreaRect]);

  const estimatedDims = useMemo(() => {
    const contentBounds = resolveNoteContentBounds(doc);
    let w = doc.canvasWidth || 1120;
    let h = Math.max(doc.canvasHeight || 760, contentBounds.maxY + 40);
    if (activeClipRect) {
      w = activeClipRect.width;
      h = activeClipRect.height;
    } else if (autoCropWhitespace) {
      w = contentBounds.width;
      h = contentBounds.height;
    }
    if (includeTitle) h += 56;
    const isRaster = format === 'png' || format === 'jpeg' || format === 'webp';
    const pxW = Math.round(w * (isRaster ? effectiveScale : 1));
    const pxH = Math.round(h * (isRaster ? effectiveScale : 1));
    const needsTiling =
      isRaster && (pxW > SINGLE_CANVAS_MAX_DIM || pxH > SINGLE_CANVAS_MAX_DIM || pxW * pxH > SINGLE_CANVAS_MAX_PIXELS);
    return { logicalW: Math.round(w), logicalH: Math.round(h), pxW, pxH, needsTiling };
  }, [doc, activeClipRect, autoCropWhitespace, includeTitle, format, effectiveScale]);

  const resolveAllAssets = useCallback(
    async (signal?: AbortSignal): Promise<{ map: Record<string, string>; failed: string[] }> => {
      const urls = collectAllImageUrls(doc);
      const nextMap: Record<string, string> = {};
      const nextFailed: string[] = [];
      for (const u of urls) {
        if (signal?.aborted) throw new Error('EXPORT_CANCELLED');
        if (u.startsWith('data:image/')) {
          nextMap[u] = u;
          continue;
        }
        const candidateFetchUrl = safeImageBlobMap?.[u] || u;
        try {
          const resp = await fetch(candidateFetchUrl, {
            signal,
            credentials: 'same-origin',
            headers: candidateFetchUrl.startsWith('/api/') ? buildAuthorizedHeaders({}, true) : undefined,
          });
          if (!resp.ok) {
            nextFailed.push(u);
            continue;
          }
          const blob = await resp.blob();
          const dataUri = await blobToDataUrl(blob);
          // Pre-decode image to guarantee crisp pixels
          const img = new Image();
          img.src = dataUri;
          if (typeof img.decode === 'function') {
            await img.decode();
          }
          nextMap[u] = dataUri;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw new Error('EXPORT_CANCELLED');
          nextFailed.push(u);
        }
      }
      setResolvedImageMap(nextMap);
      setFailedImages(nextFailed);
      return { map: nextMap, failed: nextFailed };
    },
    [doc, safeImageBlobMap]
  );

  // Pre-resolve preview images when dialog opens
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    void resolveAllAssets(ctrl.signal).catch(() => {});
    return () => ctrl.abort();
  }, [open, resolveAllAssets]);

  const waitCaptureDomReady = async (rootEl: HTMLElement) => {
    if (document.fonts?.ready) await document.fonts.ready;
    const imgs = Array.from(rootEl.querySelectorAll('img'));
    await Promise.all(
      imgs.map(
        (img) =>
          img.decode?.().catch(() => undefined) ||
          new Promise<void>((resolve) => {
            if (img.complete) return resolve();
            img.onload = () => resolve();
            img.onerror = () => resolve();
          })
      )
    );
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  };

  const runExport = async () => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExporting(true);
    setErrorMsg(null);
    setProgressMsg('Preparing embedded images & fonts...');

    try {
      const { map, failed } = await resolveAllAssets(ctrl.signal);
      if (failed.length > 0 && !allowPlaceholders) {
        setExporting(false);
        setProgressMsg('');
        setErrorMsg(`${failed.length} image asset(s) failed to load. Retry loading or confirm continuing with placeholders.`);
        return;
      }

      const cleanBaseName = (filename.trim() || noteTitle || 'note').replace(/[<>:"/\\|?*]+/g, '_');

      if (format === 'procurator') {
        setProgressMsg('Building portable note package...');
        if (onExportNotePackage) {
          await onExportNotePackage();
        } else if (noteId && !isSafeVault) {
          const resp = await apiAuthorizedFetch(`/api/notes/${noteId}/export-package`, { signal: ctrl.signal });
          const pkg = await resp.json();
          downloadBlob(`${cleanBaseName}.procurator`, new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }));
        }
        onExported?.(`Exported "${cleanBaseName}.procurator"`);
        onClose();
        return;
      }

      if (format === 'md' || format === 'txt') {
        const text = buildNoteTextExport(
          noteTitle,
          doc,
          format,
          resolveLinkedNote ? (id) => resolveLinkedNote(id)?.title : undefined
        );
        downloadBlob(`${cleanBaseName}.${format}`, new Blob([text], { type: 'text/plain;charset=utf-8' }));
        onExported?.(`Exported "${cleanBaseName}.${format}"`);
        onClose();
        return;
      }

      const embeddedKatexCss = getInlineOfflineKatexCss();
      const renderOpts = {
        embeddedKatexCss,
        resolvedImageMap: map,
        includeTitle,
        includeBoxHeaders,
        backgroundMode: bgMode,
        customBackground: customBg,
        themeColors,
        autoCropWhitespace,
        padding: NOTE_CANVAS_PADDING,
        selectedObjectIds: area === 'selected_objects' ? selectedObjectIds : undefined,
        clipRect: activeClipRect || undefined,
      };

      if (format === 'html') {
        setProgressMsg('Generating self-contained offline HTML...');
        const html = buildNoteHtmlExport(noteTitle, doc, resolveLinkedNote, renderOpts);
        downloadBlob(`${cleanBaseName}.html`, new Blob([html], { type: 'text/html;charset=utf-8' }));
        onExported?.(`Exported offline HTML "${cleanBaseName}.html"`);
        onClose();
        return;
      }

      if (format === 'svg') {
        setProgressMsg('Generating vector/FO SVG...');
        const svg = buildNoteSvgExport(noteTitle, doc, resolveLinkedNote, renderOpts);
        downloadBlob(`${cleanBaseName}.svg`, new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
        onExported?.(`Exported SVG "${cleanBaseName}.svg"`);
        onClose();
        return;
      }

      if (format === 'pdf') {
        setProgressMsg('Preparing PDF print surface...');
        const html = buildNoteHtmlExport(noteTitle, doc, resolveLinkedNote, renderOpts);
        const desktopApi = (
          window as unknown as {
            procuratorDesktop?: {
              isDesktop?: boolean;
              exportPdf?: (opts: Record<string, unknown>) => Promise<string>;
            };
          }
        ).procuratorDesktop;

        if (desktopApi?.isDesktop && typeof desktopApi.exportPdf === 'function') {
          const base64 = await desktopApi.exportPdf({
            html,
            continuous: pdfContinuous,
            pageWidthMicrons: Math.round((estimatedDims.logicalW + 64) * 264.583),
            pageHeightMicrons: Math.round((estimatedDims.logicalH + 64) * 264.583),
            printBackground: true,
            marginsType: pdfMargins ? 'default' : 'none',
            showPageNumbers: pdfPageNumbers && !pdfContinuous,
          });
          const bin = atob(base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          downloadBlob(`${cleanBaseName}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
          onExported?.(`Exported PDF "${cleanBaseName}.pdf"`);
          onClose();
          return;
        }

        // Browser fallback: hidden iframe print after image/font readiness
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '1px';
        iframe.style.height = '1px';
        iframe.style.opacity = '0';
        document.body.appendChild(iframe);
        const idoc = iframe.contentDocument;
        if (idoc) {
          idoc.open();
          idoc.write(html);
          idoc.close();
          await waitCaptureDomReady(idoc.body);
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        }
        setTimeout(() => iframe.remove(), 4000);
        onExported?.(`Opened print dialog for "${cleanBaseName}.pdf"`);
        onClose();
        return;
      }

      // Raster capture: PNG / JPEG / WebP using clean offscreen surface
      const surface = captureRef.current;
      if (!surface) throw new Error('Clean export capture surface not mounted.');
      await waitCaptureDomReady(surface);
      if (ctrl.signal.aborted) throw new Error('EXPORT_CANCELLED');

      const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      const canvasBg = bgMode === 'transparent' && format !== 'jpeg' ? null : bgMode === 'black' ? '#09090b' : bgMode === 'custom' ? customBg : bgMode === 'theme' ? themeColors?.canvasBg || '#0f172a' : '#ffffff';

      if (!estimatedDims.needsTiling) {
        setProgressMsg(`Rendering ${estimatedDims.pxW} × ${estimatedDims.pxH} ${format.toUpperCase()}...`);
        const canvas = await html2canvas(surface, {
          backgroundColor: canvasBg,
          scale: effectiveScale,
          useCORS: true,
          logging: false,
          width: surface.scrollWidth,
          height: surface.scrollHeight,
          windowWidth: surface.scrollWidth,
          windowHeight: surface.scrollHeight,
        });
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, 0.94));
        if (!blob) throw new Error('Canvas rasterization returned empty output.');
        downloadBlob(`${cleanBaseName}.${format}`, blob);
        onExported?.(`Exported "${cleanBaseName}.${format}" (${canvas.width}×${canvas.height}px)`);
        onClose();
      } else {
        // Tiled export for huge notes that exceed single-canvas limits
        const tileLogicalH = 2400;
        const totalH = surface.scrollHeight;
        const totalW = surface.scrollWidth;
        const numTiles = Math.ceil(totalH / tileLogicalH);
        const tileBlobs: Blob[] = [];
        for (let t = 0; t < numTiles; t += 1) {
          if (ctrl.signal.aborted) throw new Error('EXPORT_CANCELLED');
          const yStart = t * tileLogicalH;
          const hSlice = Math.min(tileLogicalH, totalH - yStart);
          setProgressMsg(`Rendering high-res tile ${t + 1}/${numTiles}...`);
          const tileCanvas = await html2canvas(surface, {
            backgroundColor: canvasBg,
            scale: effectiveScale,
            useCORS: true,
            logging: false,
            y: yStart,
            height: hSlice,
            width: totalW,
            windowWidth: totalW,
            windowHeight: hSlice,
          });
          const tb = await new Promise<Blob | null>((resolve) => tileCanvas.toBlob(resolve, mimeType, 0.94));
          if (tb) tileBlobs.push(tb);
        }
        // If composite fits safely below 16384px, stitch; otherwise download numbered tiles cleanly
        const stitchedH = tileBlobs.length > 0 ? Math.round(totalH * effectiveScale) : 0;
        if (stitchedH <= 16000 && Math.round(totalW * effectiveScale) <= 16000 && tileBlobs.length === 1) {
          downloadBlob(`${cleanBaseName}.${format}`, tileBlobs[0]);
        } else {
          tileBlobs.forEach((tb, idx) => {
            downloadBlob(`${cleanBaseName}-tile-${idx + 1}.${format}`, tb);
          });
        }
        onExported?.(`Exported ${tileBlobs.length} high-resolution tile(s) for "${cleanBaseName}"`);
        onClose();
      }
    } catch (err) {
      if ((err as Error)?.message !== 'EXPORT_CANCELLED') {
        setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setExporting(false);
      setProgressMsg('');
      abortRef.current = null;
    }
  };

  if (!open) return null;

  const previewScale = Math.min(0.42, 340 / Math.max(400, estimatedDims.logicalW));

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
    >
      <div className="pr-modal-panel w-full max-w-4xl max-h-[92vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileImage size={17} style={{ color: 'var(--pr-accent)' }} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Export Note — High-Fidelity Renderer
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {noteId && !isSafeVault && (
              <button
                type="button"
                onClick={() =>
                  void downloadAuthorizedFile(
                    `/api/notes/${noteId}/images/download-zip`,
                    `${(noteTitle || 'note').replace(/[<>:"/\\|?*]+/g, '_')}-images.zip`
                  )
                }
                className="pr-btn text-[11px] flex items-center gap-1"
                title="Download original unmodified images inside a ZIP archive"
              >
                <Download size={12} /> Original Images (ZIP)
              </button>
            )}
            <button type="button" disabled={exporting} onClick={onClose} className="pr-btn px-2 py-1 text-xs">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Controls Column */}
          <div className="lg:col-span-6 space-y-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Export Filename
              </label>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="pr-input w-full text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Format
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['png', 'PNG'],
                    ['jpeg', 'JPEG'],
                    ['webp', 'WebP'],
                    ['svg', 'SVG (Full)'],
                    ['pdf', 'PDF'],
                    ['html', 'Offline HTML'],
                    ['md', 'Markdown'],
                    ['txt', 'Plain Text'],
                    ['procurator', '.procurator'],
                  ] as Array<[NoteExportFormat, string]>
                ).map(([fKey, label]) => (
                  <button
                    key={fKey}
                    type="button"
                    onClick={() => setFormat(fKey)}
                    className={`px-2 py-1.5 rounded border text-[11px] font-medium ${
                      format === fKey ? 'pr-btn-accent' : 'pr-btn'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Export Area
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['entire', 'Entire Note Canvas', true],
                    ['visible', 'Visible Viewport', Boolean(visibleViewportRect)],
                    ['selected_area', 'Selected Area Marquee', Boolean(selectedAreaRect)],
                    ['selected_objects', `Selected Objects (${selectedObjectIds.length})`, selectedObjectIds.length > 0],
                  ] as Array<[NoteExportArea, string, boolean]>
                ).map(([aKey, label, enabled]) => (
                  <button
                    key={aKey}
                    type="button"
                    disabled={!enabled}
                    onClick={() => setArea(aKey)}
                    className={`px-2 py-1.5 rounded border text-[11px] text-left disabled:opacity-45 ${
                      area === aKey ? 'pr-btn-accent' : 'pr-btn'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {(format === 'png' || format === 'jpeg' || format === 'webp') && (
              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Resolution Scale
                </label>
                <div className="flex items-center gap-1.5">
                  {(['1', '2', '4', 'custom'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScaleMode(s)}
                      className={`px-2.5 py-1 rounded border text-[11px] ${
                        scaleMode === s ? 'pr-btn-accent' : 'pr-btn'
                      }`}
                    >
                      {s === 'custom' ? 'Custom' : `${s}x`}
                    </button>
                  ))}
                  {scaleMode === 'custom' && (
                    <input
                      type="number"
                      min={0.5}
                      max={8}
                      step={0.5}
                      value={customScale}
                      onChange={(e) => setCustomScale(Number(e.target.value) || 2)}
                      className="pr-input w-20 text-xs"
                    />
                  )}
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Estimated Output: <strong>{estimatedDims.pxW} × {estimatedDims.pxH} px</strong>
                  {estimatedDims.needsTiling && ' • Automatic Tiled Rasterization active'}
                </div>
              </div>
            )}

            {format === 'pdf' && (
              <div className="p-2.5 rounded border space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
                <div className="font-medium text-[11px]" style={{ color: 'var(--pr-heading)' }}>
                  PDF Layout
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" checked={!pdfContinuous} onChange={() => setPdfContinuous(false)} />
                    Paginated A4
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="radio" checked={pdfContinuous} onChange={() => setPdfContinuous(true)} />
                    Continuous Canvas Page
                  </label>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={pdfMargins} onChange={(e) => setPdfMargins(e.target.checked)} />
                    Margins
                  </label>
                  {!pdfContinuous && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={pdfPageNumbers} onChange={(e) => setPdfPageNumbers(e.target.checked)} />
                      Page Numbers
                    </label>
                  )}
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Background
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['theme', 'Theme'],
                    ['white', 'White'],
                    ['black', 'Black'],
                    ['transparent', 'Transparent'],
                    ['custom', 'Custom'],
                  ] as Array<[ExportBackgroundMode, string]>
                ).map(([bKey, label]) => (
                  <button
                    key={bKey}
                    type="button"
                    disabled={format === 'jpeg' && bKey === 'transparent'}
                    onClick={() => setBgMode(bKey)}
                    className={`px-2 py-1 rounded border text-[11px] disabled:opacity-45 ${
                      bgMode === bKey ? 'pr-btn-accent' : 'pr-btn'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                {bgMode === 'custom' && (
                  <input
                    type="color"
                    value={customBg}
                    onChange={(e) => setCustomBg(e.target.value)}
                    className="h-7 w-9 rounded border cursor-pointer"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeTitle} onChange={(e) => setIncludeTitle(e.target.checked)} />
                Include Note Title
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeBoxHeaders} onChange={(e) => setIncludeBoxHeaders(e.target.checked)} />
                Include Box Headers
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={autoCropWhitespace} onChange={(e) => setAutoCropWhitespace(e.target.checked)} />
                Auto-Crop Whitespace
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={preserveSpacing} onChange={(e) => setPreserveSpacing(e.target.checked)} />
                Preserve Line Spacing
              </label>
            </div>
          </div>

          {/* Live Clean Preview Column */}
          <div className="lg:col-span-6 space-y-2">
            <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              <span>Live Clean Export Preview</span>
              <span>
                {estimatedDims.logicalW} × {estimatedDims.logicalH} logical px
              </span>
            </div>
            <div
              className="rounded-lg border overflow-auto p-3"
              style={{
                borderColor: 'var(--pr-border)',
                backgroundColor: 'var(--pr-app-bg)',
                maxHeight: '420px',
              }}
            >
              <div
                style={{
                  transform: `scale(${previewScale})`,
                  transformOrigin: 'top left',
                  width: `${estimatedDims.logicalW * previewScale}px`,
                  height: `${Math.min(480, estimatedDims.logicalH * previewScale)}px`,
                }}
              >
                <NoteCleanExportSurface
                  noteTitle={noteTitle}
                  doc={doc}
                  resolvedImageMap={resolvedImageMap}
                  failedImageUrls={allowPlaceholders ? new Set(failedImages) : undefined}
                  includeTitle={includeTitle}
                  includeBoxHeaders={includeBoxHeaders}
                  preserveSpacing={preserveSpacing}
                  autoCropWhitespace={autoCropWhitespace}
                  backgroundMode={bgMode}
                  customBackground={customBg}
                  selectedObjectIds={area === 'selected_objects' ? selectedObjectIds : undefined}
                  clipRect={activeClipRect}
                  themeColors={themeColors}
                  resolveLinkedNote={resolveLinkedNote}
                />
              </div>
            </div>
          </div>
        </div>

        {(errorMsg || failedImages.length > 0) && (
          <div
            className="p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2"
            style={{
              borderColor: 'var(--pr-warning)',
              backgroundColor: 'var(--pr-panel-alt-bg)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle size={14} style={{ color: 'var(--pr-warning)' }} />
              <span>
                {errorMsg || `${failedImages.length} image(s) did not decode yet.`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void resolveAllAssets()}
                className="pr-btn text-[11px] flex items-center gap-1"
              >
                <RefreshCw size={12} /> Retry Images
              </button>
              {failedImages.length > 0 && !allowPlaceholders && (
                <button
                  type="button"
                  onClick={() => {
                    setAllowPlaceholders(true);
                    setErrorMsg(null);
                  }}
                  className="pr-btn text-[11px]"
                >
                  Continue with Placeholders
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
          <div className="text-xs flex items-center gap-2" style={{ color: 'var(--pr-text-muted)' }}>
            {exporting && <Loader2 size={14} className="animate-spin" style={{ color: 'var(--pr-accent)' }} />}
            <span>{progressMsg || 'Ready to export clean layout with zero editor chrome.'}</span>
          </div>
          <div className="flex items-center gap-2">
            {exporting ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="pr-btn text-xs"
              >
                Cancel Export
              </button>
            ) : (
              <button type="button" onClick={onClose} className="pr-btn text-xs">
                Close
              </button>
            )}
            <button
              type="button"
              disabled={exporting}
              onClick={() => void runExport()}
              className="pr-btn-accent text-xs px-4 py-1.5 flex items-center gap-1.5"
            >
              <Download size={13} /> {exporting ? 'Exporting...' : `Export ${format.toUpperCase()}`}
            </button>
          </div>
        </div>
      </div>

      {/* Offscreen full-scale capture mount (1:1 DOM geometry, zero editor chrome) */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-200000px',
          top: '0',
          pointerEvents: 'none',
          opacity: 1,
          zIndex: -1,
        }}
      >
        <NoteCleanExportSurface
          surfaceRef={captureRef}
          noteTitle={noteTitle}
          doc={doc}
          resolvedImageMap={resolvedImageMap}
          failedImageUrls={allowPlaceholders ? new Set(failedImages) : undefined}
          includeTitle={includeTitle}
          includeBoxHeaders={includeBoxHeaders}
          preserveSpacing={preserveSpacing}
          autoCropWhitespace={autoCropWhitespace}
          backgroundMode={bgMode}
          customBackground={customBg}
          selectedObjectIds={area === 'selected_objects' ? selectedObjectIds : undefined}
          clipRect={activeClipRect}
          themeColors={themeColors}
          resolveLinkedNote={resolveLinkedNote}
        />
      </div>
    </div>
  );
};
