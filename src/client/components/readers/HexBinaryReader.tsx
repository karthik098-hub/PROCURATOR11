import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Binary,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { HexChunkPayload } from '../../../shared/filePreview';
import {
  classifyFileLoadError,
  fetchHexChunk,
  type ClassifiedFileLoadError,
} from '../../services/authenticatedFiles';

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface HexBinaryReaderProps {
  fileId: string;
  displayName: string;
  sizeBytes?: number;
  allowExternalOpen: boolean;
  canOpenExternally: boolean;
  onDownload: () => void;
  onOpenExternal?: () => void;
  onError?: (err: ClassifiedFileLoadError) => void;
  reasonNotice?: string;
}

const PAGE_BYTES = 4096;

export const HexBinaryReader: React.FC<HexBinaryReaderProps> = ({
  fileId,
  displayName,
  sizeBytes,
  allowExternalOpen,
  canOpenExternally,
  onDownload,
  onOpenExternal,
  onError,
  reasonNotice,
}) => {
  const [offset, setOffset] = useState(0);
  const [jumpInput, setJumpInput] = useState('0');
  const [mode, setMode] = useState<'hex' | 'text'>('hex');
  const [chunk, setChunk] = useState<HexChunkPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ClassifiedFileLoadError | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setOffset(0);
    setJumpInput('0');
  }, [fileId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchHexChunk(fileId, { offset, length: PAGE_BYTES, signal: controller.signal })
      .then((res) => {
        if (!active) return;
        setChunk(res);
      })
      .catch((err) => {
        if (!active) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        setError(classified);
        onError?.(classified);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [fileId, offset, onError]);

  const handleJump = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const raw = jumpInput.trim().toLowerCase();
      const parsed = raw.startsWith('0x') ? parseInt(raw.slice(2), 16) : parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed < 0) return;
      const total = chunk?.totalBytes ?? sizeBytes ?? 0;
      const aligned = Math.floor(Math.min(parsed, Math.max(0, total - 1)) / 16) * 16;
      setOffset(Math.max(0, aligned));
    },
    [jumpInput, chunk?.totalBytes, sizeBytes]
  );

  const handleCopyVisible = useCallback(() => {
    if (!chunk) return;
    const content =
      mode === 'text'
        ? chunk.asciiPreview
        : chunk.hexLines.map((r) => `${r.offsetHex}  ${r.hexBytes.padEnd(47, ' ')}  |${r.ascii}|`).join('\n');
    navigator.clipboard
      ?.writeText(content)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  }, [chunk, mode]);

  const totalBytes = chunk?.totalBytes ?? sizeBytes ?? 0;
  const endOffset = chunk ? chunk.offset + chunk.length : 0;

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--pr-app-bg)', color: 'var(--pr-text-primary)' }}
    >
      {/* Header / info */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setMode('hex')}
              className={`pr-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium ${
                mode === 'hex' ? 'pr-btn-accent' : ''
              }`}
            >
              <Binary className="h-3.5 w-3.5" /> Hex View
            </button>
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`pr-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium ${
                mode === 'text' ? 'pr-btn-accent' : ''
              }`}
            >
              <FileText className="h-3.5 w-3.5" /> Safe Plain Text
            </button>
          </div>

          {chunk && (
            <span
              className="rounded px-2 py-0.5 text-[11px] font-mono-tabular border"
              style={{
                borderColor: 'var(--pr-border)',
                backgroundColor: 'var(--pr-panel-bg)',
                color: 'var(--pr-text-secondary)',
              }}
            >
              {chunk.detectedSignature} · {formatByteSize(totalBytes)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyVisible}
            disabled={!chunk}
            className="pr-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs disabled:opacity-40"
          >
            <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy Page'}
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="pr-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs"
          >
            <Download className="h-3.5 w-3.5" /> Save a Copy
          </button>
          {allowExternalOpen && canOpenExternally && onOpenExternal && (
            <button
              type="button"
              onClick={onOpenExternal}
              className="pr-btn-accent inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open Externally
            </button>
          )}
        </div>
      </div>

      {/* Notices */}
      <div
        className="border-b px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 shrink-0"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-bg)',
          color: 'var(--pr-text-secondary)',
        }}
      >
        <span>
          {reasonNotice ||
            `Read-only bounded offline inspector for "${displayName}". Showing safe paged bytes without executing or launching the file.`}
        </span>
        {!allowExternalOpen && (
          <span className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--pr-warning)' }}>
            <ShieldAlert className="h-3.5 w-3.5" /> External OS launch blocked for executable/script safety.
          </span>
        )}
      </div>

      {/* Pagination Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={chunk?.prevOffset === null || offset <= 0 || loading}
            onClick={() => setOffset((o) => Math.max(0, o - PAGE_BYTES))}
            className="pr-btn inline-flex items-center gap-1 px-2 py-0.5 text-xs disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Prev 4 KiB
          </button>
          <button
            type="button"
            disabled={chunk?.nextOffset === null || loading}
            onClick={() => setOffset((o) => o + PAGE_BYTES)}
            className="pr-btn inline-flex items-center gap-1 px-2 py-0.5 text-xs disabled:opacity-40"
          >
            Next 4 KiB <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <span className="ml-2 font-mono text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Bytes {offset.toLocaleString()}–{endOffset.toLocaleString()} of {totalBytes.toLocaleString()}
          </span>
        </div>

        <form onSubmit={handleJump} className="flex items-center gap-1">
          <label className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }} htmlFor="hex-jump-input">
            Offset:
          </label>
          <input
            id="hex-jump-input"
            type="text"
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            placeholder="0 or 0x1000"
            className="pr-input w-24 px-2 py-0.5 font-mono text-[11px]"
          />
          <button type="submit" className="pr-btn px-2 py-0.5 text-[11px]">
            Go
          </button>
        </form>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-auto p-3 font-mono text-xs" style={{ color: 'var(--pr-text-primary)' }}>
        {loading && !chunk ? (
          <div className="flex h-full items-center justify-center gap-2" style={{ color: 'var(--pr-text-muted)' }}>
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--pr-accent)' }} /> Reading byte window…
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <AlertTriangle className="h-7 w-7" style={{ color: 'var(--pr-warning)' }} />
            <div className="font-sans text-sm font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
              {error.title}
            </div>
            <div className="font-sans text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              {error.message}
            </div>
          </div>
        ) : chunk && chunk.length === 0 ? (
          <div className="flex h-full items-center justify-center font-sans text-xs" style={{ color: 'var(--pr-text-muted)' }}>
            This file is empty (0 bytes).
          </div>
        ) : mode === 'hex' && chunk ? (
          <div
            className="overflow-x-auto rounded-lg border p-2"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <table className="w-full border-collapse text-[11px] leading-5">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
                  <th className="py-1 pr-4 font-semibold">Offset</th>
                  <th className="py-1 pr-4 font-semibold">Hex Bytes (16 / row)</th>
                  <th className="py-1 font-semibold">ASCII</th>
                </tr>
              </thead>
              <tbody>
                {chunk.hexLines.map((row) => (
                  <tr key={row.offsetHex} className="hover:bg-[var(--pr-button-hover)]">
                    <td className="whitespace-nowrap py-0.5 pr-4 select-all" style={{ color: 'var(--pr-accent)' }}>
                      {row.offsetHex}
                    </td>
                    <td className="whitespace-pre py-0.5 pr-4" style={{ color: 'var(--pr-text-primary)' }}>
                      {row.hexBytes}
                    </td>
                    <td className="whitespace-pre py-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                      {row.ascii}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <pre
            className="whitespace-pre-wrap break-words rounded-lg border p-3 text-xs leading-relaxed"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
              color: 'var(--pr-text-primary)',
            }}
          >
            {chunk?.asciiPreview || ''}
          </pre>
        )}
      </div>
    </div>
  );
};

export default HexBinaryReader;
