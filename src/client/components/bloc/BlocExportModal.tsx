import React, { useMemo, useState } from 'react';
import { Box, Check, Download, FileCode2, FileImage, FileJson, FileSpreadsheet, FileText, Globe, Printer, X } from 'lucide-react';
import { exportBlocSvg } from '../../../shared/blocExporters';
import type { BlocChartRecord, BlocImportanceFilter } from '../../../shared/blocTypes';
import { api } from '../../api';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';

type ExportFormatId =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'svg'
  | 'pdf'
  | 'bloc_json'
  | 'csv'
  | 'mermaid'
  | 'dot'
  | 'drawio'
  | 'png_3d'
  | 'html_2d'
  | 'html_3d';

interface BlocExportModalProps {
  open: boolean;
  onClose: () => void;
  chart: BlocChartRecord;
  selectedBlockIds: string[];
  snapshot3DDataUrl?: string | null;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
}

const FORMAT_OPTIONS: Array<{
  id: ExportFormatId;
  label: string;
  ext: string;
  group: 'Portable & Web' | 'Image & Print' | 'Data & Diagrams';
  lossNote: string;
}> = [
  {
    id: 'html_3d',
    label: 'Interactive 3D HTML (Offline)',
    ext: '.html',
    group: 'Portable & Web',
    lossNote: 'Zero-CDN single file with interactive 3D graph, 2D fallback, light/dark toggle, and lossless Bloc round-trip data.',
  },
  {
    id: 'html_2d',
    label: 'Editable HTML (2D)',
    ext: '.html',
    group: 'Portable & Web',
    lossNote: 'Self-contained 2D diagram preview + full lossless Bloc JSON for one-click re-import.',
  },
  {
    id: 'bloc_json',
    label: 'Bloc JSON',
    ext: '.bloc.json',
    group: 'Portable & Web',
    lossNote: 'Lossless authoritative schema v1 (blocks, arrows, 2D/3D positions, cameras, styles, images).',
  },
  {
    id: 'png',
    label: 'PNG Image',
    ext: '.png',
    group: 'Image & Print',
    lossNote: 'Flat high-DPI raster image. Not re-importable as editable blocks.',
  },
  {
    id: 'jpeg',
    label: 'JPEG Image',
    ext: '.jpg',
    group: 'Image & Print',
    lossNote: 'Compressed flat raster image (solid background). Not re-importable.',
  },
  {
    id: 'webp',
    label: 'WebP Image',
    ext: '.webp',
    group: 'Image & Print',
    lossNote: 'Compact modern raster image. Not re-importable.',
  },
  {
    id: 'svg',
    label: 'SVG Vector',
    ext: '.svg',
    group: 'Image & Print',
    lossNote: 'Crisp vector 2D graphic. Omits 3D coordinates and interactive metadata.',
  },
  {
    id: 'pdf',
    label: 'PDF Document',
    ext: '.pdf',
    group: 'Image & Print',
    lossNote: 'Opens clean print-to-PDF layout (A4/A3, portrait/landscape, fit or tiled).',
  },
  {
    id: 'png_3d',
    label: '3D PNG Snapshot',
    ext: '.png',
    group: 'Image & Print',
    lossNote: 'Captures the current 3D Space camera angle as a flat PNG snapshot.',
  },
  {
    id: 'csv',
    label: 'CSV (Blocks & Arrows)',
    ext: '.csv',
    group: 'Data & Diagrams',
    lossNote: 'Formula-safe spreadsheet export (2 files: blocks & arrows). Omits visual styles and bend points.',
  },
  {
    id: 'mermaid',
    label: 'Mermaid Flowchart',
    ext: '.mmd',
    group: 'Data & Diagrams',
    lossNote: 'Text diagram syntax. Omits exact 2D/3D positions, colors, and bend points.',
  },
  {
    id: 'dot',
    label: 'Graphviz DOT',
    ext: '.dot',
    group: 'Data & Diagrams',
    lossNote: 'Directed graph syntax for Graphviz tools. Omits exact coordinates and rich styles.',
  },
  {
    id: 'drawio',
    label: 'draw.io XML',
    ext: '.drawio',
    group: 'Data & Diagrams',
    lossNote: 'Editable 2D diagram compatible with diagrams.net / draw.io. Omits 3D layout.',
  },
];

function triggerBrowserDownload(filename: string, content: string | Blob, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

const MAX_RASTER_DIM = 8192;

async function svgToRasterBlob(
  svgString: string,
  mime: 'image/png' | 'image/jpeg' | 'image/webp',
  scale: number,
  bgColor: string | null
): Promise<{ blob: Blob; clamped: boolean }> {
  const wMatch = svgString.match(/width="(\d+(?:\.\d+)?)"/);
  const hMatch = svgString.match(/height="(\d+(?:\.\d+)?)"/);
  const baseW = Math.max(200, Math.round(Number(wMatch?.[1] || 900)));
  const baseH = Math.max(160, Math.round(Number(hMatch?.[1] || 600)));

  let targetW = Math.round(baseW * scale);
  let targetH = Math.round(baseH * scale);
  let clamped = false;
  if (targetW > MAX_RASTER_DIM || targetH > MAX_RASTER_DIM) {
    const ratio = Math.min(MAX_RASTER_DIM / targetW, MAX_RASTER_DIM / targetH);
    targetW = Math.max(1, Math.floor(targetW * ratio));
    targetH = Math.max(1, Math.floor(targetH * ratio));
    clamped = true;
  }

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not rasterize SVG preview.'));
      i.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    if (bgColor) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image encoding failed.'))),
        mime,
        mime === 'image/png' ? undefined : 0.92
      );
    });
    return { blob, clamped };
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export const BlocExportModal: React.FC<BlocExportModalProps> = ({
  open,
  onClose,
  chart,
  selectedBlockIds,
  snapshot3DDataUrl,
  onToast,
}) => {
  const [format, setFormat] = useState<ExportFormatId>('html_3d');
  const [scope, setScope] = useState<'entire' | 'selection'>('entire');
  const [background, setBackground] = useState<'theme' | 'white' | 'dark' | 'transparent'>('theme');
  const [scale, setScale] = useState<1 | 2 | 4>(2);
  const [margin, setMargin] = useState(48);
  const [includeTitle, setIncludeTitle] = useState(true);
  const [includeLegend, setIncludeLegend] = useState(false);
  const [includeDescriptions, setIncludeDescriptions] = useState(true);
  const [includeImages, setIncludeImages] = useState(true);
  const [includeSpeakerNotes, setIncludeSpeakerNotes] = useState(false);
  const [importanceFilter, setImportanceFilter] = useState<BlocImportanceFilter>('all');
  const [stripWorkspaceLinks, setStripWorkspaceLinks] = useState(true);
  const [pdfPageSize, setPdfPageSize] = useState<'A4' | 'A3'>('A4');
  const [pdfOrientation, setPdfOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [pdfFit, setPdfFit] = useState<'fit' | 'tiled'>('fit');
  const [exporting, setExporting] = useState(false);

  const { containerRef } = useAccessibleDialog({
    open,
    onClose,
    ariaLabel: 'Export Chart',
  });

  const activeMeta = FORMAT_OPTIONS.find((f) => f.id === format) || FORMAT_OPTIONS[0];
  const effectiveSelected = scope === 'selection' && selectedBlockIds.length > 0 ? selectedBlockIds : undefined;

  const previewSvg = useMemo(() => {
    if (!open) return '';
    const bgMode: 'transparent' | 'dark' | 'light' =
      background === 'transparent' ? 'transparent' : background === 'dark' ? 'dark' : 'light';
    return exportBlocSvg(
      { title: chart.title, description: chart.description, tags: chart.tags },
      chart.document,
      {
        background: bgMode,
        margin,
        includeTitle,
        includeLegend,
        importanceFilter,
        onlyBlockIds: effectiveSelected ? new Set(effectiveSelected) : undefined,
      }
    );
  }, [open, chart, background, margin, includeTitle, includeLegend, importanceFilter, effectiveSelected]);

  if (!open) return null;

  const slug =
    (chart.title || 'chart')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64) || 'chart';

  const handleExport = async () => {
    setExporting(true);
    try {
      if (format === 'png_3d') {
        if (!snapshot3DDataUrl) {
          onToast?.('Switch to 3D Space first to capture a live 3D PNG snapshot.', 'warning');
          return;
        }
        const a = document.createElement('a');
        a.href = snapshot3DDataUrl;
        a.download = `${slug}-3d.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        onToast?.(`Exported ${slug}-3d.png`, 'success');
        return;
      }

      if (format === 'png' || format === 'jpeg' || format === 'webp') {
        const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp';
        const bgFallback =
          format === 'jpeg'
            ? background === 'dark'
              ? '#0f172a'
              : '#ffffff'
            : background === 'transparent'
            ? null
            : background === 'dark'
            ? '#0f172a'
            : background === 'white'
            ? '#ffffff'
            : '#0f172a';
        const { blob, clamped } = await svgToRasterBlob(previewSvg, mime, scale, bgFallback);
        const ext = format === 'jpeg' ? 'jpg' : format;
        triggerBrowserDownload(`${slug}.${ext}`, blob, mime);
        onToast?.(
          clamped
            ? `Exported ${slug}.${ext} (capped at ${MAX_RASTER_DIM}px for memory safety)`
            : `Exported ${slug}.${ext}`,
          clamped ? 'warning' : 'success'
        );
        return;
      }

      if (format === 'pdf') {
        const printHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${chart.title.replace(/</g, '&lt;')}</title>
<style>
  @page { size: ${pdfPageSize} ${pdfOrientation}; margin: 12mm; }
  html, body { margin: 0; padding: 0; background: ${background === 'dark' ? '#0f172a' : '#ffffff'}; }
  .wrap { width: 100%; ${pdfFit === 'fit' ? 'display:flex;align-items:center;justify-content:center;' : ''} }
  svg { ${pdfFit === 'fit' ? 'max-width: 100%; max-height: 92vh; height: auto;' : 'width: auto; height: auto;'} display: block; }
</style>
</head>
<body><div class="wrap">${previewSvg}</div></body>
</html>`;
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);
        const doc = iframe.contentWindow?.document;
        if (doc) {
          doc.open();
          doc.write(printHtml);
          doc.close();
          window.setTimeout(() => {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
            window.setTimeout(() => iframe.remove(), 2000);
          }, 180);
          onToast?.('Opened print dialog — choose "Save as PDF".', 'info');
        }
        return;
      }

      // Server-hydrated formats (bloc_json, svg, csv, mermaid, dot, drawio, html_2d, html_3d)
      const res = await api.post<{
        filename: string;
        edgesFilename?: string;
        mimeType: string;
        content?: string;
        blocksCsv?: string;
        edgesCsv?: string;
      }>(`/api/bloc/charts/${encodeURIComponent(chart.id)}/export`, {
        format,
        background,
        margin,
        includeTitle,
        includeLegend,
        selectedBlockIds: effectiveSelected,
        includeDescriptions,
        includeImages,
        includeSpeakerNotes,
        importanceFilter,
        stripWorkspaceLinks,
      });

      if (format === 'csv' && res.blocksCsv !== undefined && res.edgesCsv !== undefined) {
        triggerBrowserDownload(res.filename, res.blocksCsv, 'text/csv;charset=utf-8');
        window.setTimeout(() => {
          triggerBrowserDownload(res.edgesFilename || `${slug}-arrows.csv`, res.edgesCsv!, 'text/csv;charset=utf-8');
        }, 250);
        onToast?.('Exported blocks CSV and arrows CSV.', 'success');
      } else if (res.content !== undefined) {
        triggerBrowserDownload(res.filename, res.content, `${res.mimeType};charset=utf-8`);
        onToast?.(`Exported ${res.filename}`, 'success');
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const formatIcon = (id: ExportFormatId) => {
    if (id === 'html_3d') return <Box className="w-3.5 h-3.5 shrink-0" />;
    if (id === 'html_2d') return <Globe className="w-3.5 h-3.5 shrink-0" />;
    if (id === 'bloc_json') return <FileJson className="w-3.5 h-3.5 shrink-0" />;
    if (id === 'csv') return <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />;
    if (id === 'pdf') return <Printer className="w-3.5 h-3.5 shrink-0" />;
    if (id === 'png' || id === 'jpeg' || id === 'webp' || id === 'svg' || id === 'png_3d') {
      return <FileImage className="w-3.5 h-3.5 shrink-0" />;
    }
    if (id === 'drawio' || id === 'mermaid' || id === 'dot') return <FileCode2 className="w-3.5 h-3.5 shrink-0" />;
    return <FileText className="w-3.5 h-3.5 shrink-0" />;
  };

  const groups: Array<'Portable & Web' | 'Image & Print' | 'Data & Diagrams'> = [
    'Portable & Web',
    'Image & Print',
    'Data & Diagrams',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Export Chart"
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--pr-panel-bg)',
          borderColor: 'var(--pr-border)',
          color: 'var(--pr-text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-3 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Download className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                Export &ldquo;{chart.title}&rdquo;
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                {chart.document.blocks.length} blocks · {chart.document.edges.length} arrows
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="pr-icon-btn" aria-label="Close Export dialog">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* Format Picker */}
          <div
            className="md:col-span-4 border-b md:border-b-0 md:border-r overflow-y-auto p-3 space-y-3"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
          >
            {groups.map((grp) => (
              <div key={grp} className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider px-1.5" style={{ color: 'var(--pr-text-muted)' }}>
                  {grp}
                </div>
                {FORMAT_OPTIONS.filter((f) => f.group === grp).map((opt) => {
                  const selected = format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFormat(opt.id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: selected ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                        color: selected ? 'var(--pr-heading)' : 'var(--pr-text-primary)',
                        border: selected ? '1px solid var(--pr-accent-border)' : '1px solid transparent',
                      }}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span style={{ color: selected ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}>
                          {formatIcon(opt.id)}
                        </span>
                        <span className="truncate font-medium">{opt.label}</span>
                      </span>
                      <span className="text-[10px] font-mono shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
                        {opt.ext}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Preview + Options */}
          <div className="md:col-span-8 overflow-y-auto p-4 space-y-4">
            {/* Preview Box */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                <span className="font-medium">Preview</span>
                <span className="font-mono">
                  {slug}
                  {activeMeta.ext}
                </span>
              </div>
              <div
                className="h-48 rounded-lg border flex items-center justify-center overflow-hidden p-2"
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor:
                    background === 'white'
                      ? '#ffffff'
                      : background === 'dark'
                      ? '#0f172a'
                      : 'var(--pr-panel-alt-bg)',
                }}
              >
                {format === 'png_3d' ? (
                  snapshot3DDataUrl ? (
                    <img src={snapshot3DDataUrl} alt="3D Space snapshot" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <div className="text-xs text-center px-4" style={{ color: 'var(--pr-text-muted)' }}>
                      Open <strong>3D Space</strong> first to capture a live 3D camera snapshot, or choose{' '}
                      <strong>Interactive 3D HTML (Offline)</strong>.
                    </div>
                  )
                ) : (
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSvg)}`}
                    alt="Chart export preview"
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                {activeMeta.lossNote}
              </p>
            </div>

            {/* Format Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Scope
                </label>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'entire' | 'selection')}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="entire">Entire chart ({chart.document.blocks.length} blocks)</option>
                  <option value="selection" disabled={selectedBlockIds.length === 0}>
                    Current selection ({selectedBlockIds.length} selected)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Arrow Importance Filter
                </label>
                <select
                  value={importanceFilter}
                  onChange={(e) => setImportanceFilter(e.target.value as BlocImportanceFilter)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Arrows (Supporting + Important + Primary)</option>
                  <option value="important_plus">Important &amp; Primary Only</option>
                  <option value="primary_only">Primary Only</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Background
                </label>
                <select
                  value={background}
                  onChange={(e) => setBackground(e.target.value as 'theme' | 'white' | 'dark' | 'transparent')}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="theme">Theme canvas</option>
                  <option value="white">Light / White</option>
                  <option value="dark">Dark Slate</option>
                  <option value="transparent">Transparent</option>
                </select>
              </div>

              {(format === 'png' || format === 'jpeg' || format === 'webp') && (
                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Resolution Scale
                  </label>
                  <select
                    value={scale}
                    onChange={(e) => setScale(Number(e.target.value) as 1 | 2 | 4)}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value={1}>1× (Standard)</option>
                    <option value={2}>2× (Crisp HiDPI)</option>
                    <option value={4}>4× (Ultra HiDPI — capped at 8192px)</option>
                  </select>
                </div>
              )}

              {(format === 'svg' || format === 'png' || format === 'jpeg' || format === 'webp' || format === 'pdf') && (
                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Outer Margin ({margin}px)
                  </label>
                  <input
                    type="range"
                    min={16}
                    max={120}
                    step={8}
                    value={margin}
                    onChange={(e) => setMargin(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
              )}

              {format === 'pdf' && (
                <>
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Paper &amp; Orientation
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={pdfPageSize}
                        onChange={(e) => setPdfPageSize(e.target.value as 'A4' | 'A3')}
                        className="pr-input flex-1 px-2 py-1.5 text-xs"
                      >
                        <option value="A4">A4</option>
                        <option value="A3">A3</option>
                      </select>
                      <select
                        value={pdfOrientation}
                        onChange={(e) => setPdfOrientation(e.target.value as 'landscape' | 'portrait')}
                        className="pr-input flex-1 px-2 py-1.5 text-xs"
                      >
                        <option value="landscape">Landscape</option>
                        <option value="portrait">Portrait</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Page Scaling
                    </label>
                    <select
                      value={pdfFit}
                      onChange={(e) => setPdfFit(e.target.value as 'fit' | 'tiled')}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    >
                      <option value="fit">Fit to single page</option>
                      <option value="tiled">Actual size / Tiled</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {/* Overlays & Privacy */}
            <div
              className="rounded-lg border p-3 space-y-2 text-xs"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <div className="text-[11px] font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Details &amp; Privacy
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeTitle} onChange={(e) => setIncludeTitle(e.target.checked)} />
                  <span>Include chart title header</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeLegend} onChange={(e) => setIncludeLegend(e.target.checked)} />
                  <span>Include count legend</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDescriptions}
                    onChange={(e) => setIncludeDescriptions(e.target.checked)}
                  />
                  <span>Include block descriptions</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={includeImages} onChange={(e) => setIncludeImages(e.target.checked)} />
                  <span>Include embedded images</span>
                </label>
                <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSpeakerNotes}
                    onChange={(e) => setIncludeSpeakerNotes(e.target.checked)}
                  />
                  <span>Include private presentation speaker notes</span>
                </label>
                <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stripWorkspaceLinks}
                    onChange={(e) => setStripWorkspaceLinks(e.target.checked)}
                  />
                  <span>Strip private Procurator workspace links (recommended for sharing)</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between gap-2 px-4 py-3 border-t shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <span className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--pr-text-muted)' }}>
            <Check className="w-3.5 h-3.5" style={{ color: 'var(--pr-success)' }} />
            100% offline export — zero external servers or CDNs
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="pr-btn text-xs px-3 py-1.5">
              Cancel
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="pr-btn pr-btn-primary text-xs px-4 py-1.5 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exporting...' : `Export ${activeMeta.label}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
