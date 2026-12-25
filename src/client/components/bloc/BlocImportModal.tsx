import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  FileCode2,
  Folder,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { BlocImportParseResult } from '../../../shared/blocSchema';
import type { BlocChartRecord, BlocFolder } from '../../../shared/blocTypes';
import type { LinkableEntityType } from '../../../shared/types';
import { api } from '../../api';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';

export interface BlocImportParentLink {
  entityType: LinkableEntityType;
  entityId: string;
  label: string;
  relation?: string;
}

interface BlocImportModalProps {
  open: boolean;
  onClose: () => void;
  folders: BlocFolder[];
  defaultFolderId?: string | null;
  initialRawText?: string;
  initialFilename?: string;
  parentLink?: BlocImportParentLink | null;
  onImported: (chart: BlocChartRecord) => void;
  onOpenAiPrompt?: () => void;
  onAttachAsReferenceFile?: (file: { filename: string; rawText: string }) => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'error' | 'warning') => void;
}

export const BlocImportModal: React.FC<BlocImportModalProps> = ({
  open,
  onClose,
  folders,
  defaultFolderId = null,
  initialRawText = '',
  initialFilename = '',
  parentLink = null,
  onImported,
  onOpenAiPrompt,
  onAttachAsReferenceFile,
  onToast,
}) => {
  const [inputMode, setInputMode] = useState<'file' | 'paste'>(initialRawText ? 'paste' : 'file');
  const [rawText, setRawText] = useState(initialRawText);
  const [filename, setFilename] = useState(initialFilename);
  const [preview, setPreview] = useState<BlocImportParseResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [titleOverride, setTitleOverride] = useState('');
  const [folderId, setFolderId] = useState<string>(defaultFolderId || '');
  const [linkToParent, setLinkToParent] = useState(Boolean(parentLink));
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { containerRef } = useAccessibleDialog({
    open,
    onClose,
    ariaLabel: 'Import Chart into Bloc',
  });

  const runPreview = useCallback(
    async (text: string, fname: string, allowRepair = false) => {
      if (!text.trim()) {
        setPreview(null);
        return;
      }
      setPreviewLoading(true);
      try {
        const res = await api.post<BlocImportParseResult>('/api/bloc/import/preview', {
          rawText: text,
          filename: fname || undefined,
          allowRepairInvalidEdges: allowRepair,
        });
        setPreview(res);
        setTitleOverride((prev) => (prev.trim() ? prev : res.title || 'Imported Chart'));
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : 'Could not validate import payload.', 'error');
      } finally {
        setPreviewLoading(false);
      }
    },
    [onToast]
  );

  useEffect(() => {
    if (!open) return;
    setFolderId(defaultFolderId || '');
    setLinkToParent(Boolean(parentLink));
    if (initialRawText) {
      setInputMode('paste');
      setRawText(initialRawText);
      setFilename(initialFilename || 'uploaded-chart.html');
      setTitleOverride('');
      void runPreview(initialRawText, initialFilename || 'uploaded-chart.html');
    } else {
      setInputMode('file');
      setRawText('');
      setFilename('');
      setPreview(null);
      setTitleOverride('');
    }
  }, [open, initialRawText, initialFilename, defaultFolderId, parentLink, runPreview]);

  if (!open) return null;

  const handleFileLoad = async (file: File) => {
    try {
      const text = await file.text();
      setFilename(file.name);
      setRawText(text);
      setTitleOverride('');
      await runPreview(text, file.name);
    } catch {
      onToast?.('Could not read the selected file.', 'error');
    }
  };

  const handleCommit = async (allowRepairInvalidEdges = false) => {
    if (!rawText.trim()) return;
    setCommitting(true);
    try {
      const res = await api.post<{
        ok: true;
        chart: BlocChartRecord;
        warnings: string[];
        importedAssets: number;
      }>('/api/bloc/import/commit', {
        rawText,
        filename: filename || undefined,
        titleOverride: titleOverride.trim() || undefined,
        folderId: folderId || null,
        allowRepairInvalidEdges,
        parentLink:
          parentLink && linkToParent
            ? {
                entityType: parentLink.entityType,
                entityId: parentLink.entityId,
                relation: parentLink.relation || 'diagram',
              }
            : null,
      });
      onToast?.(`Imported "${res.chart.title}" (${res.chart.blockCount} blocks, ${res.chart.edgeCount} arrows)`, 'success');
      onImported(res.chart);
      onClose();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Import failed — no workspace data was changed.', 'error');
    } finally {
      setCommitting(false);
    }
  };

  const sourceLabel = (kind: BlocImportParseResult['sourceKind']) => {
    switch (kind) {
      case 'procurator-bloc-html':
        return 'Bloc Editable HTML';
      case 'procurator-bloc-json':
        return 'Bloc Portable JSON (.bloc.json)';
      case 'mermaid-fallback':
        return 'Mermaid Diagram (Converted)';
      case 'structured-svg-fallback':
        return 'Structured SVG (Converted)';
      default:
        return 'Unsupported Format';
    }
  };

  const previewStatus: 'ready' | 'repairable' | 'unsupported_html' | 'invalid' = !preview
    ? 'invalid'
    : preview.ok
    ? 'ready'
    : preview.canRepairInvalidEdges
    ? 'repairable'
    : preview.isUnsupportedHtml || preview.sourceKind === 'unsupported_html'
    ? 'unsupported_html'
    : 'invalid';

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
        aria-label="Import Chart into Bloc"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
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
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Import Chart
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Import editable Bloc HTML, Offline 3D HTML, or .bloc.json without executing scripts
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="pr-icon-btn" aria-label="Close Import dialog">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Input Mode Tabs */}
        <div
          className="flex items-center justify-between gap-2 px-4 pt-2 border-b shrink-0"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className="px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5"
              style={{
                borderColor: inputMode === 'file' ? 'var(--pr-accent)' : 'transparent',
                color: inputMode === 'file' ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Choose File
            </button>
            <button
              type="button"
              onClick={() => setInputMode('paste')}
              className="px-3 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5"
              style={{
                borderColor: inputMode === 'paste' ? 'var(--pr-accent)' : 'transparent',
                color: inputMode === 'paste' ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste Chart HTML / JSON
            </button>
          </div>
          {onOpenAiPrompt && (
            <button
              type="button"
              onClick={onOpenAiPrompt}
              className="text-[11px] font-medium inline-flex items-center gap-1 pb-1.5 hover:underline cursor-pointer"
              style={{ color: 'var(--pr-link)' }}
            >
              <Sparkles className="w-3 h-3" />
              Copy AI Prompt
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {inputMode === 'file' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFileLoad(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors"
              style={{
                borderColor: dragOver ? 'var(--pr-accent)' : 'var(--pr-border)',
                backgroundColor: dragOver ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".html,.htm,.json,.bloc.json,.mmd,.svg,text/html,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileLoad(f);
                  e.target.value = '';
                }}
              />
              <Upload className="w-7 h-7 mx-auto mb-2" style={{ color: 'var(--pr-accent)' }} />
              <div className="text-xs font-medium" style={{ color: 'var(--pr-heading)' }}>
                {filename ? `Selected: ${filename}` : 'Drop a Bloc HTML or .bloc.json file here, or click to browse'}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
                Supports Editable HTML, Offline 3D HTML, .bloc.json, and Mermaid/SVG diagram fallback
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Paste complete HTML or .bloc.json content from an AI tool or exported file
              </label>
              <textarea
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                rows={7}
                placeholder="Paste <!DOCTYPE html>... containing <script id='procurator-bloc-data' type='application/json'>...</script> or raw .bloc.json"
                className="pr-input w-full p-2.5 font-mono text-[11px] resize-y"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void runPreview(rawText, filename || 'pasted-chart.html')}
                  disabled={!rawText.trim() || previewLoading}
                  className="pr-btn text-xs px-3 py-1.5"
                >
                  {previewLoading ? 'Validating...' : 'Validate & Preview'}
                </button>
              </div>
            </div>
          )}

          {/* Validation & Preview Card */}
          {previewLoading && (
            <div className="text-xs py-2" style={{ color: 'var(--pr-text-secondary)' }}>
              Safely parsing and validating structure...
            </div>
          )}

          {preview && !previewLoading && (
            <div
              className="rounded-lg border p-3.5 space-y-3"
              style={{
                backgroundColor: 'var(--pr-panel-alt-bg)',
                borderColor:
                  previewStatus === 'ready'
                    ? 'var(--pr-accent-border)'
                    : previewStatus === 'repairable'
                    ? 'var(--pr-warning)'
                    : 'var(--pr-error)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {previewStatus === 'ready' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-success)' }} />
                  ) : (
                    <AlertTriangle
                      className="w-4 h-4 shrink-0"
                      style={{ color: previewStatus === 'repairable' ? 'var(--pr-warning)' : 'var(--pr-error)' }}
                    />
                  )}
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {previewStatus === 'ready'
                        ? 'Ready to import'
                        : previewStatus === 'repairable'
                        ? 'Repairable issues detected'
                        : previewStatus === 'unsupported_html'
                        ? 'This HTML file is not a Bloc editable chart'
                        : 'Validation failed'}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      Detected: {sourceLabel(preview.sourceKind)}
                    </div>
                  </div>
                </div>
                {(previewStatus === 'ready' || previewStatus === 'repairable') && (
                  <div className="flex items-center gap-2 text-[11px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                    <span>{preview.blockCount} blocks</span>
                    <span>·</span>
                    <span>{preview.edgeCount} arrows</span>
                    {(preview.document?.assets.length || 0) > 0 && (
                      <>
                        <span>·</span>
                        <span>{preview.document?.assets.length} images</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Warnings */}
              {preview.warnings.length > 0 && (
                <ul className="space-y-1 text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                  {preview.warnings.map((w, i) => (
                    <li key={i}>• {w}</li>
                  ))}
                </ul>
              )}

              {/* Errors with exact field paths */}
              {preview.errors.length > 0 && (
                <ul className="space-y-1 text-[11px]" style={{ color: 'var(--pr-error)' }}>
                  {preview.errors.map((e, i) => (
                    <li key={i} className="font-mono">
                      [{e.fieldPath}] {e.message}
                    </li>
                  ))}
                </ul>
              )}

              {/* Honest Unsupported HTML Actions */}
              {previewStatus === 'unsupported_html' && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {onAttachAsReferenceFile && rawText && (
                    <button
                      type="button"
                      onClick={() => onAttachAsReferenceFile({ filename: filename || 'page.html', rawText })}
                      className="pr-btn text-xs px-3 py-1.5"
                    >
                      Attach as Reference File
                    </button>
                  )}
                  {onOpenAiPrompt && (
                    <button
                      type="button"
                      onClick={onOpenAiPrompt}
                      className="pr-btn pr-btn-primary text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Copy AI Prompt
                    </button>
                  )}
                </div>
              )}

              {/* Editable Title & Folder Destination */}
              {(previewStatus === 'ready' || previewStatus === 'repairable') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Chart Title
                    </label>
                    <input
                      type="text"
                      value={titleOverride}
                      onChange={(e) => setTitleOverride(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Destination Folder
                    </label>
                    <div className="flex items-center gap-1.5">
                      <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
                      <select
                        value={folderId}
                        onChange={(e) => setFolderId(e.target.value)}
                        className="pr-input w-full px-2.5 py-1.5 text-xs"
                      >
                        <option value="">Charts (Root)</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {parentLink && (
                    <label className="sm:col-span-2 flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={linkToParent}
                        onChange={(e) => setLinkToParent(e.target.checked)}
                      />
                      <span>
                        Link imported chart back to <strong style={{ color: 'var(--pr-heading)' }}>{parentLink.label}</strong>
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 px-4 py-3 border-t shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <button type="button" onClick={onClose} className="pr-btn text-xs px-3 py-1.5">
            Cancel
          </button>
          {previewStatus === 'repairable' && (
            <button
              type="button"
              disabled={committing}
              onClick={() => void handleCommit(true)}
              className="pr-btn pr-btn-primary text-xs px-4 py-1.5"
            >
              {committing
                ? 'Importing...'
                : `Import & Drop ${preview?.invalidEdgeIds?.length ?? 0} Invalid Arrow${
                    (preview?.invalidEdgeIds?.length ?? 0) === 1 ? '' : 's'
                  }`}
            </button>
          )}
          {previewStatus === 'ready' && (
            <button
              type="button"
              disabled={committing}
              onClick={() => void handleCommit(false)}
              className="pr-btn pr-btn-primary text-xs px-4 py-1.5"
            >
              {committing ? 'Importing...' : 'Import Chart'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
