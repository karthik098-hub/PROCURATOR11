import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ListTree, Search, X } from 'lucide-react';
import type { ReaderThemeMode, WordDocumentPayload } from '../../../shared/filePreview';
import {
  buildReaderAssetUrl,
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  fetchProtectedFileObjectUrl,
  fetchWordDocument,
  revokeTrackedObjectUrl,
} from '../../services/authenticatedFiles';

export interface WordDocumentReaderProps {
  fileId: string;
  readingTheme: ReaderThemeMode;
  fontSize: number;
  zoom: number;
  initialScrollOffset?: number;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onScrollProgress?: (scrollOffset: number) => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
}

export const WordDocumentReader: React.FC<WordDocumentReaderProps> = ({
  fileId,
  readingTheme,
  fontSize,
  zoom,
  initialScrollOffset = 0,
  searchOpen = false,
  onCloseSearch,
  onScrollProgress,
  onError,
  onStatusChange,
}) => {
  const [doc, setDoc] = useState<WordDocumentPayload | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setDoc(null);
    onStatusRef.current?.('loading');

    void fetchWordDocument(fileId, ctrl.signal)
      .then((payload) => {
        if (cancelled) return;
        setDoc(payload);
        if (payload.headings.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 1100) {
          setOutlineOpen(true);
        }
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
  }, [fileId]);

  // Restore scroll offset once document renders
  useEffect(() => {
    if (doc && initialScrollOffset > 0 && scrollRef.current) {
      scrollRef.current.scrollTop = initialScrollOffset;
    }
  }, [doc, initialScrollOffset]);

  // Hydrate embedded DOCX/ODT images via authenticated fetch -> tracked blob: URLs
  useEffect(() => {
    const root = contentRef.current;
    if (!doc || !root) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const createdUrls: string[] = [];

    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-reader-asset]'));
    for (const img of imgs) {
      const assetKey = img.getAttribute('data-reader-asset');
      if (!assetKey) continue;
      void fetchProtectedFileObjectUrl(buildReaderAssetUrl(fileId, assetKey), { signal: ctrl.signal })
        .then((objUrl) => {
          if (cancelled) {
            revokeTrackedObjectUrl(objUrl);
            return;
          }
          createdUrls.push(objUrl);
          img.src = objUrl;
        })
        .catch(() => {
          img.alt = `${img.alt || 'Image'} (unavailable)`;
        });
    }

    return () => {
      cancelled = true;
      ctrl.abort();
      for (const u of createdUrls) revokeTrackedObjectUrl(u);
    };
  }, [doc, fileId]);

  // Compute match count for search query
  const highlightedHtml = useMemo(() => {
    if (!doc) return '';
    const q = query.trim();
    if (!q) {
      setMatchCount(0);
      return doc.html;
    }
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escaped})`, 'gi');
    let count = 0;
    // Highlight only text nodes outside HTML tags
    const out = doc.html
      .split(/(<[^>]+>)/g)
      .map((part) => {
        if (part.startsWith('<')) return part;
        return part.replace(re, (m) => {
          count += 1;
          return `<mark class="bg-amber-300/80 text-black rounded px-0.5">${m}</mark>`;
        });
      })
      .join('');
    setMatchCount(count);
    return out;
  }, [doc, query]);

  const themeSurface =
    readingTheme === 'dark'
      ? { outer: '#0F1117', paper: '#181B24', text: '#E6E9F0', muted: '#9BA3B4', border: '#2B3040' }
      : readingTheme === 'sepia'
      ? { outer: '#E8DFCF', paper: '#FBF5E9', text: '#3A2E20', muted: '#7A6852', border: '#DDD0BA' }
      : readingTheme === 'light'
      ? { outer: '#EEF0F4', paper: '#FFFFFF', text: '#16181D', muted: '#5C6474', border: '#DDE1E9' }
      : {
          outer: 'var(--pr-app-bg)',
          paper: 'var(--pr-panel-bg)',
          text: 'var(--pr-text-primary)',
          muted: 'var(--pr-text-secondary)',
          border: 'var(--pr-border)',
        };

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Compact Sub-bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {doc && doc.headings.length > 0 && (
            <button
              type="button"
              onClick={() => setOutlineOpen((v) => !v)}
              className={`pr-btn min-h-[36px] px-2 flex items-center gap-1 text-[11px] ${
                outlineOpen ? 'pr-btn-accent' : ''
              }`}
            >
              <ListTree className="w-3.5 h-3.5" /> Outline ({doc.headings.length})
            </button>
          )}
          {doc && (
            <span className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--pr-text-secondary)' }}>
              {doc.format.toUpperCase()} · {doc.wordCount.toLocaleString()} words
              {doc.fidelity === 'simplified' ? ' · Simplified Extraction' : ''}
            </span>
          )}
        </div>
        {doc && doc.fidelity === 'simplified' && (
          <span className="text-[11px] font-medium text-amber-500 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> Simplified Legacy Mode
          </span>
        )}
      </div>

      {/* Search bar */}
      {searchOpen && (
        <div
          className="flex items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find in document..."
            className="pr-input flex-1 max-w-md px-2.5 py-1.5 text-xs"
            autoFocus
          />
          {query.trim() && (
            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              {matchCount} match{matchCount === 1 ? '' : 'es'}
            </span>
          )}
          {onCloseSearch && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                onCloseSearch();
              }}
              className="ml-auto pr-btn p-1"
              aria-label="Close search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Content + Optional Outline Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {outlineOpen && doc && doc.headings.length > 0 && (
          <aside
            className="w-64 max-w-[75vw] border-r overflow-auto p-2 space-y-1 shrink-0"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold">
              <span>Headings</span>
              <button type="button" onClick={() => setOutlineOpen(false)} className="pr-btn p-1">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {doc.headings.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  const target = contentRef.current?.querySelector(`#${CSS.escape(h.id)}`);
                  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  if (window.innerWidth < 768) setOutlineOpen(false);
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs hover:bg-[var(--pr-button-hover)] truncate cursor-pointer"
                style={{ paddingLeft: `${8 + Math.max(0, h.level - 1) * 10}px` }}
              >
                {h.text}
              </button>
            ))}
          </aside>
        )}

        <div
          ref={scrollRef}
          onScroll={(e) => onScrollProgress?.(e.currentTarget.scrollTop)}
          className="flex-1 overflow-auto p-3 sm:p-6"
          style={{ backgroundColor: themeSurface.outer }}
        >
          {!doc ? (
            <div className="h-full flex items-center justify-center text-xs" style={{ color: themeSurface.muted }}>
              Parsing Word document offline...
            </div>
          ) : (
            <article
              className="mx-auto rounded-lg border shadow-sm px-6 py-7 sm:px-12 sm:py-10 space-y-4 select-text"
              style={{
                maxWidth: `${Math.round(860 * Math.max(0.85, Math.min(1.45, zoom)))}px`,
                backgroundColor: themeSurface.paper,
                color: themeSurface.text,
                borderColor: themeSurface.border,
                fontSize: `${Math.round(fontSize * Math.max(0.8, Math.min(1.8, zoom)))}px`,
                lineHeight: 1.68,
              }}
            >
              {(doc.fidelity === 'simplified' || doc.warnings.length > 0) && (
                <div
                  className="rounded-lg border px-3 py-2 text-xs space-y-1"
                  style={{
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    backgroundColor: 'rgba(245, 158, 11, 0.1)',
                  }}
                >
                  <div className="font-semibold">{doc.fidelityNote}</div>
                  {doc.warnings.map((w, i) => (
                    <div key={i} className="opacity-90">
                      {w}
                    </div>
                  ))}
                </div>
              )}

              {doc.headers.length > 0 && (
                <div
                  className="text-xs pb-2 border-b flex flex-wrap gap-3"
                  style={{ borderColor: themeSurface.border, color: themeSurface.muted }}
                >
                  {doc.headers.map((h, i) => (
                    <span key={i}>{h}</span>
                  ))}
                </div>
              )}

              <div
                ref={contentRef}
                className="pr-word-reader-content space-y-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-3 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:px-2.5 [&_td]:py-1.5 [&_img]:max-w-full [&_img]:rounded [&_img]:my-3 [&_.pr-doc-pagebreak]:my-6 [&_.pr-doc-pagebreak]:border-dashed [&_.pr-doc-list-item]:flex [&_.pr-doc-list-item]:gap-2 [&_.pr-doc-list-item]:pl-3 [&_.pr-doc-table-wrap]:overflow-x-auto [&_.pr-doc-math-block]:my-3 [&_.pr-doc-math-block]:overflow-x-auto"
                dangerouslySetInnerHTML={{ __html: highlightedHtml }}
              />

              {doc.footers.length > 0 && (
                <div
                  className="text-xs pt-3 mt-6 border-t flex flex-wrap gap-3"
                  style={{ borderColor: themeSurface.border, color: themeSurface.muted }}
                >
                  {doc.footers.map((f, i) => (
                    <span key={i}>{f}</span>
                  ))}
                </div>
              )}
            </article>
          )}
        </div>
      </div>
    </div>
  );
};

export default WordDocumentReader;
