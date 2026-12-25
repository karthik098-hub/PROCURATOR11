import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  ExternalLink,
  FolderOpen,
  Globe,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { ReaderThemeMode, SandboxedHtmlPayload } from '../../../shared/filePreview';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  fetchSandboxedHtml,
} from '../../services/authenticatedFiles';
import { ChunkedTextMarkdownReader } from './ChunkedTextMarkdownReader';

export interface SandboxedHtmlReaderProps {
  fileId: string;
  displayName: string;
  readingTheme: ReaderThemeMode;
  fontSize: number;
  zoom: number;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
  allowExternalOpen?: boolean;
  canOpenExternally?: boolean;
  onOpenExternal?: () => void;
}

export const SandboxedHtmlReader: React.FC<SandboxedHtmlReaderProps> = ({
  fileId,
  displayName,
  readingTheme,
  fontSize,
  zoom,
  searchOpen = false,
  onCloseSearch,
  onError,
  onStatusChange,
  allowExternalOpen = false,
  canOpenExternally = false,
  onOpenExternal,
}) => {
  const [mode, setMode] = useState<'rendered' | 'source'>('rendered');
  const [payload, setPayload] = useState<SandboxedHtmlPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState<ClassifiedFileLoadError | null>(null);
  const [showMissingAssets, setShowMissingAssets] = useState(false);
  const [confirmExternalOpen, setConfirmExternalOpen] = useState(false);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  useEffect(() => {
    setMode('rendered');
    setPayload(null);
    setRenderError(null);
    setShowMissingAssets(false);
    setConfirmExternalOpen(false);
  }, [fileId]);

  useEffect(() => {
    if (mode !== 'rendered') return;
    let cancelled = false;
    const ctrl = new AbortController();
    setLoading(true);
    setRenderError(null);
    onStatusRef.current?.('loading');

    void fetchSandboxedHtml(fileId, ctrl.signal)
      .then((res) => {
        if (cancelled) return;
        setPayload(res);
        onStatusRef.current?.('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        // Propagate lock/auth/not_found errors to modal; keep parse errors recoverable with Source View
        if (
          classified.kind === 'app_locked' ||
          classified.kind === 'vault_locked' ||
          classified.kind === 'session_expired' ||
          classified.kind === 'not_found' ||
          classified.kind === 'permission_denied'
        ) {
          onErrorRef.current(classified);
        } else {
          setRenderError(classified);
          onStatusRef.current?.('ready');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [fileId, mode]);

  const missingAssets = payload?.missingAssets || [];
  const inlinedAssets = payload?.inlinedAssets || [];
  const hasInteractive = Boolean(payload?.hasInteractiveScriptHint || (payload && payload.blockedScriptsCount > 0));

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Mode Switcher & Offline Sandbox Indicator */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setMode('rendered')}
            className={`pr-btn min-h-[34px] px-2.5 text-[11px] flex items-center gap-1 ${
              mode === 'rendered' ? 'pr-btn-accent' : ''
            }`}
          >
            <Globe className="w-3.5 h-3.5" /> Rendered View
          </button>
          <button
            type="button"
            onClick={() => setMode('source')}
            className={`pr-btn min-h-[34px] px-2.5 text-[11px] flex items-center gap-1 ${
              mode === 'source' ? 'pr-btn-accent' : ''
            }`}
          >
            <Code2 className="w-3.5 h-3.5" /> Source View
          </button>
          {allowExternalOpen && canOpenExternally && onOpenExternal && (
            <button
              type="button"
              onClick={() => setConfirmExternalOpen((v) => !v)}
              className="pr-btn min-h-[34px] px-2.5 text-[11px] flex items-center gap-1"
              title="Open in your system browser (scripts may run externally)"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open Externally
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
          <span className="flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            Offline Sandbox (JS &amp; network disabled)
          </span>
          {inlinedAssets.length > 0 && (
            <span className="font-mono-tabular text-emerald-500">
              {inlinedAssets.length} local asset{inlinedAssets.length === 1 ? '' : 's'} linked
            </span>
          )}
          {missingAssets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowMissingAssets((v) => !v)}
              className="font-mono-tabular text-amber-500 underline cursor-pointer"
            >
              {missingAssets.length} missing asset{missingAssets.length === 1 ? '' : 's'}
            </button>
          )}
          {payload && (payload.blockedScriptsCount > 0 || payload.blockedExternalUrlsCount > 0) && (
            <span className="font-mono-tabular text-amber-500">
              {payload.blockedScriptsCount > 0 ? `${payload.blockedScriptsCount} script blocked` : ''}
              {payload.blockedScriptsCount > 0 && payload.blockedExternalUrlsCount > 0 ? ' · ' : ''}
              {payload.blockedExternalUrlsCount > 0 ? `${payload.blockedExternalUrlsCount} external URL blocked` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Warned external-open confirmation strip */}
      {confirmExternalOpen && allowExternalOpen && canOpenExternally && onOpenExternal && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'rgba(245, 158, 11, 0.14)' }}
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              Opening this HTML file in your external browser will allow embedded scripts to run outside Procurator&apos;s sandbox. Only continue if you trust this file.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmExternalOpen(false)}
              className="pr-btn px-2.5 py-1 text-[11px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmExternalOpen(false);
                onOpenExternal();
              }}
              className="pr-btn-accent px-2.5 py-1 text-[11px] flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Proceed to External Browser
            </button>
          </div>
        </div>
      )}

      {/* Interactive JS / chart limitation notice */}
      {mode === 'rendered' && hasInteractive && !renderError && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-[11px] shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}
        >
          <span className="flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            JavaScript, interactive graphs, and simulations are disabled inside Procurator&apos;s safe offline preview. Static content, styles, tables, and local assets still render below.
          </span>
          <button
            type="button"
            onClick={() => setMode('source')}
            className="underline font-medium cursor-pointer"
            style={{ color: 'var(--pr-accent)' }}
          >
            Inspect Source
          </button>
        </div>
      )}

      {/* Missing local assets expandable notice */}
      {mode === 'rendered' && missingAssets.length > 0 && showMissingAssets && (
        <div
          className="px-3 py-2 border-b text-[11px] space-y-1 shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex items-center gap-1.5 font-medium">
            <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            Missing linked local files ({missingAssets.length}) — import these into the same folder or matching subfolder inside Procurator to render them offline:
          </div>
          <ul className="list-disc pl-5 font-mono text-[11px] max-h-24 overflow-auto" style={{ color: 'var(--pr-text-secondary)' }}>
            {missingAssets.map((ref) => (
              <li key={ref}>{ref}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Rendered Sandboxed Iframe OR Chunked Source View */}
      {mode === 'source' ? (
        <div className="flex-1 min-h-0">
          <ChunkedTextMarkdownReader
            fileId={fileId}
            displayName={displayName}
            readingTheme={readingTheme}
            fontSize={fontSize}
            searchOpen={searchOpen}
            onCloseSearch={onCloseSearch}
            onError={onError}
            onStatusChange={onStatusChange}
          />
        </div>
      ) : renderError ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-500" />
          <div className="text-sm font-semibold">{renderError.title}</div>
          <p className="max-w-md text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            {renderError.message} You can still inspect the raw HTML safely in Source View.
          </p>
          <button
            type="button"
            onClick={() => setMode('source')}
            className="pr-btn-accent px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Code2 className="w-3.5 h-3.5" /> Open Source View
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto p-2 sm:p-4" style={{ backgroundColor: 'var(--pr-app-bg)' }}>
          {loading || !payload ? (
            <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Sanitizing HTML document for offline sandbox...
            </div>
          ) : (
            <div
              className="mx-auto h-full w-full rounded-lg border overflow-hidden bg-white shadow-sm"
              style={{
                borderColor: 'var(--pr-border)',
                transform: zoom !== 1 ? `scale(${zoom})` : undefined,
                transformOrigin: 'top center',
              }}
            >
              {/* STRICT empty sandbox="" — zero scripts, zero same-origin, zero forms, zero popups, zero network */}
              <iframe
                title={payload.title || displayName}
                sandbox=""
                referrerPolicy="no-referrer"
                srcDoc={payload.sanitizedSrcDoc}
                className="w-full h-full border-0 bg-white"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SandboxedHtmlReader;
