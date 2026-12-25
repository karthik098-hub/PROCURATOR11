import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  ListTree,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import {
  getEceSourceNotice,
  getLowerExtension,
  type ReaderThemeMode,
  type TextChunkResponse,
  type TextSearchMatch,
  tokenizeCodeLine,
} from '../../../shared/filePreview';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  fetchTextChunk,
  searchTextFileRemote,
} from '../../services/authenticatedFiles';

const DEFAULT_CHUNK_BYTES = 256 * 1024; // 256 KB per window

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderKatexInlineSafe(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
  } catch {
    return `<code>${escapeHtml(expr)}</code>`;
  }
}

interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
}

function renderMarkdownOffline(src: string): { html: string; headings: MarkdownHeading[] } {
  const headings: MarkdownHeading[] = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const formatInline = (raw: string): string => {
    // Extract inline code and inline math before escaping
    const placeholders: string[] = [];
    const stash = (html: string) => {
      const idx = placeholders.length;
      placeholders.push(html);
      return `\u0000PH${idx}\u0000`;
    };

    let text = raw.replace(/`([^`]+)`/g, (_m, code) =>
      stash(`<code class="px-1 py-0.5 rounded bg-black/10 font-mono text-[0.9em]">${escapeHtml(code)}</code>`)
    );
    text = text.replace(/\$([^$\n]+?)\$/g, (_m, expr) => stash(renderKatexInlineSafe(expr, false)));
    text = escapeHtml(text);

    // Bold, italic, strikethrough, safe links
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    text = text.replace(/~~([^~]+)~~/g, '<s>$1</s>');
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label, url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="underline text-blue-500">${label}</a>`;
    });

    return text.replace(/\u0000PH(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] || '');
  };

  while (i < lines.length) {
    const line = lines[i];

    // Display math block $$...$$
    if (line.trim().startsWith('$$')) {
      const body: string[] = [];
      const singleLine = line.trim();
      if (singleLine.length > 4 && singleLine.endsWith('$$')) {
        out.push(`<div class="my-3 overflow-x-auto">${renderKatexInlineSafe(singleLine.slice(2, -2), true)}</div>`);
        i += 1;
        continue;
      }
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('$$')) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(`<div class="my-3 overflow-x-auto">${renderKatexInlineSafe(body.join('\n'), true)}</div>`);
      continue;
    }

    // Fenced code block ```
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      out.push(
        `<pre class="my-3 p-3 rounded-lg border overflow-x-auto text-xs font-mono bg-black/5" data-lang="${escapeHtml(lang)}"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`
      );
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      const id = `md-h-${headings.length + 1}`;
      headings.push({ id, level, text });
      const sizeClass =
        level === 1
          ? 'text-2xl font-bold mt-5 mb-2'
          : level === 2
          ? 'text-xl font-semibold mt-4 mb-2'
          : level === 3
          ? 'text-lg font-semibold mt-3 mb-1.5'
          : 'text-base font-semibold mt-3 mb-1';
      out.push(`<h${level} id="${id}" class="${sizeClass}">${formatInline(text)}</h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      out.push('<hr class="my-4 opacity-30" />');
      i += 1;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headCells = parseCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const th = headCells.map((c) => `<th class="border px-2.5 py-1.5 text-left font-semibold">${formatInline(c)}</th>`).join('');
      const trs = bodyRows
        .map(
          (r) =>
            `<tr>${r.map((c) => `<td class="border px-2.5 py-1.5">${formatInline(c)}</td>`).join('')}</tr>`
        )
        .join('');
      out.push(`<div class="my-3 overflow-x-auto"><table class="w-full border-collapse text-sm"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(
        `<blockquote class="my-3 pl-3 border-l-4 opacity-85 italic">${formatInline(qLines.join(' '))}</blockquote>`
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ul class="my-2 pl-6 list-disc space-y-1">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ol class="my-2 pl-6 list-decimal space-y-1">${items.join('')}</ol>`);
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,6}\s|```|\$\$|>|\s*[-*+]\s|\s*\d+\.\s)/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    out.push(`<p class="my-2 leading-relaxed">${formatInline(pLines.join(' '))}</p>`);
  }

  return { html: out.join('\n'), headings };
}

export interface ChunkedTextMarkdownReaderProps {
  fileId: string;
  displayName: string;
  isMarkdown?: boolean;
  isJson?: boolean;
  readingTheme: ReaderThemeMode;
  fontSize: number;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  onError: (err: ClassifiedFileLoadError) => void;
  onStatusChange?: (status: 'opening' | 'loading' | 'ready') => void;
}

export const ChunkedTextMarkdownReader: React.FC<ChunkedTextMarkdownReaderProps> = ({
  fileId,
  displayName,
  isMarkdown = false,
  isJson = false,
  readingTheme,
  fontSize,
  searchOpen = false,
  onCloseSearch,
  onError,
  onStatusChange,
}) => {
  const ext = useMemo(() => getLowerExtension(displayName), [displayName]);
  const eceNotice = useMemo(() => getEceSourceNotice(displayName), [displayName]);
  const [chunk, setChunk] = useState<TextChunkResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [encoding, setEncoding] = useState<string>('');
  const [mode, setMode] = useState<'rendered' | 'source'>(isMarkdown ? 'rendered' : 'source');
  const [wordWrap, setWordWrap] = useState(true);
  const [showLineNumbers, setShowLineNumbers] = useState(!isMarkdown);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Streaming server-side search across arbitrarily large files
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<TextSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const mdContainerRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  useEffect(() => {
    setOffset(0);
    setEncoding('');
    setMode(isMarkdown ? 'rendered' : 'source');
    setMatches([]);
    setQuery('');
  }, [fileId, isMarkdown]);

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    onStatusRef.current?.('loading');

    void fetchTextChunk(fileId, {
      offset,
      length: DEFAULT_CHUNK_BYTES,
      encoding: encoding || undefined,
      signal: ctrl.signal,
    })
      .then((res) => {
        if (cancelled) return;
        setChunk(res);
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
  }, [fileId, offset, encoding]);

  const displayLines = useMemo(() => {
    if (!chunk) return [];
    let raw = chunk.text;
    if (isJson && !chunk.truncated && offset === 0) {
      try {
        raw = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // show raw JSON when invalid or partial
      }
    }
    return raw.split(/\r?\n/);
  }, [chunk, isJson, offset]);

  const renderedMd = useMemo(() => {
    if (!isMarkdown || mode !== 'rendered' || !chunk) return null;
    return renderMarkdownOffline(chunk.text);
  }, [isMarkdown, mode, chunk]);

  useEffect(() => {
    if (
      isMarkdown &&
      mode === 'rendered' &&
      renderedMd &&
      renderedMd.headings.length > 0 &&
      typeof window !== 'undefined' &&
      window.innerWidth >= 1100
    ) {
      setOutlineOpen(true);
    }
  }, [fileId, isMarkdown, mode, renderedMd]);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) {
      setMatches([]);
      setActiveMatchIdx(0);
      return;
    }
    setSearching(true);
    try {
      const res = await searchTextFileRemote(fileId, q);
      setMatches(res.matches);
      setActiveMatchIdx(0);
      if (res.matches.length > 0) {
        setOffset(Math.max(0, res.matches[0].byteOffset - 4096));
      }
    } finally {
      setSearching(false);
    }
  }, [fileId, query]);

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const next = (activeMatchIdx + delta + matches.length) % matches.length;
    setActiveMatchIdx(next);
    setOffset(Math.max(0, matches[next].byteOffset - 4096));
  };

  const handleCopyChunk = () => {
    if (!chunk?.text) return;
    void navigator.clipboard?.writeText(chunk.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const themeColors =
    readingTheme === 'dark'
      ? { bg: '#0F1117', panel: '#161922', text: '#E6E9F0', muted: '#8E97AB', border: '#2A3040' }
      : readingTheme === 'sepia'
      ? { bg: '#EFE6D5', panel: '#FBF5E9', text: '#3A2E20', muted: '#7A6852', border: '#DDD0BA' }
      : readingTheme === 'light'
      ? { bg: '#F4F5F8', panel: '#FFFFFF', text: '#16181D', muted: '#5C6474', border: '#DDE1E9' }
      : {
          bg: 'var(--pr-app-bg)',
          panel: 'var(--pr-panel-bg)',
          text: 'var(--pr-text-primary)',
          muted: 'var(--pr-text-secondary)',
          border: 'var(--pr-border)',
        };

  const tokenColor = (type: string): string => {
    if (type === 'keyword') return readingTheme === 'light' || readingTheme === 'sepia' ? '#7C3AED' : '#C084FC';
    if (type === 'string') return readingTheme === 'light' || readingTheme === 'sepia' ? '#047857' : '#34D399';
    if (type === 'comment') return themeColors.muted;
    if (type === 'number') return readingTheme === 'light' || readingTheme === 'sepia' ? '#B45309' : '#FBBF24';
    if (type === 'tag') return readingTheme === 'light' || readingTheme === 'sepia' ? '#1D4ED8' : '#60A5FA';
    return themeColors.text;
  };

  const chunkIndex = Math.floor(offset / DEFAULT_CHUNK_BYTES) + 1;
  const totalChunks = chunk ? Math.max(1, Math.ceil(chunk.totalBytes / DEFAULT_CHUNK_BYTES)) : 1;
  const activeMatchLine = matches[activeMatchIdx]?.lineNumber;

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Sub-toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
          {isMarkdown && (
            <>
              <button
                type="button"
                onClick={() => setMode('rendered')}
                className={`pr-btn min-h-[34px] px-2.5 text-[11px] flex items-center gap-1 ${
                  mode === 'rendered' ? 'pr-btn-accent' : ''
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" /> Rendered
              </button>
              <button
                type="button"
                onClick={() => setMode('source')}
                className={`pr-btn min-h-[34px] px-2.5 text-[11px] flex items-center gap-1 ${
                  mode === 'source' ? 'pr-btn-accent' : ''
                }`}
              >
                <Code2 className="w-3.5 h-3.5" /> Source
              </button>
              {mode === 'rendered' && renderedMd && renderedMd.headings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setOutlineOpen((v) => !v)}
                  className={`pr-btn min-h-[34px] px-2 text-[11px] flex items-center gap-1 ${
                    outlineOpen ? 'pr-btn-accent' : ''
                  }`}
                >
                  <ListTree className="w-3.5 h-3.5" /> Outline ({renderedMd.headings.length})
                </button>
              )}
            </>
          )}

          {mode === 'source' && (
            <>
              <button
                type="button"
                onClick={() => setWordWrap((w) => !w)}
                className={`pr-btn min-h-[34px] px-2 text-[11px] flex items-center gap-1 ${
                  wordWrap ? 'pr-btn-accent' : ''
                }`}
                title="Toggle word wrap"
              >
                <WrapText className="w-3.5 h-3.5" /> Wrap
              </button>
              <button
                type="button"
                onClick={() => setShowLineNumbers((n) => !n)}
                className={`pr-btn min-h-[34px] px-2 text-[11px] ${showLineNumbers ? 'pr-btn-accent' : ''}`}
              >
                Lines
              </button>
            </>
          )}

          <select
            value={encoding || chunk?.encoding || 'utf-8'}
            onChange={(e) => setEncoding(e.target.value)}
            className="pr-input py-1 px-1.5 text-[11px]"
            aria-label="Text encoding"
          >
            <option value="utf-8">UTF-8</option>
            <option value="utf-16le">UTF-16 LE</option>
            <option value="utf-16be">UTF-16 BE</option>
            <option value="latin1">Latin-1</option>
          </select>

          <button
            type="button"
            onClick={handleCopyChunk}
            className="pr-btn min-h-[34px] px-2 text-[11px] flex items-center gap-1"
          >
            <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        {/* Chunked Streaming Pagination for Large Files */}
        {chunk && totalChunks > 1 && (
          <div className="flex items-center gap-1 font-mono-tabular text-[11px]">
            <button
              type="button"
              disabled={chunk.prevOffset === null}
              onClick={() => {
                if (chunk.prevOffset !== null) setOffset(chunk.prevOffset);
              }}
              className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center disabled:opacity-40"
              aria-label="Previous chunk"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span>
              Chunk {chunkIndex} / {totalChunks} (L{chunk.startLineNumber.toLocaleString()}+)
            </span>
            <button
              type="button"
              disabled={chunk.nextOffset === null}
              onClick={() => {
                if (chunk.nextOffset !== null) setOffset(chunk.nextOffset);
              }}
              className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center disabled:opacity-40"
              aria-label="Next chunk"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* ECE / Engineering Read-Only Source Notice */}
      {eceNotice && (
        <div
          className="flex items-center gap-2 px-3 py-1.5 border-b text-[11px] shrink-0"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-panel-bg)',
            color: 'var(--pr-text-secondary)',
          }}
        >
          <Cpu className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
          <span>
            <strong>{eceNotice.languageLabel}:</strong> {eceNotice.notice}
          </span>
        </div>
      )}

      {/* Streaming Search Bar */}
      {searchOpen && (
        <div
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
            className="flex items-center gap-1.5 flex-1 max-w-md"
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search entire file (streaming)..."
              className="pr-input flex-1 px-2.5 py-1.5 text-xs"
              autoFocus
            />
            <button type="submit" disabled={searching} className="pr-btn-accent px-3 py-1.5 text-xs">
              {searching ? 'Searching...' : 'Find'}
            </button>
          </form>
          {matches.length > 0 && (
            <div className="flex items-center gap-1.5 font-mono-tabular text-[11px]">
              <span>
                {activeMatchIdx + 1} / {matches.length} (Line {matches[activeMatchIdx]?.lineNumber.toLocaleString()})
              </span>
              <button type="button" onClick={() => stepMatch(-1)} className="pr-btn p-1">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => stepMatch(1)} className="pr-btn p-1">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {onCloseSearch && (
            <button type="button" onClick={onCloseSearch} className="ml-auto pr-btn p-1">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden" style={{ backgroundColor: themeColors.bg }}>
        {isMarkdown && mode === 'rendered' && outlineOpen && renderedMd && renderedMd.headings.length > 0 && (
          <aside
            className="w-60 max-w-[75vw] border-r overflow-auto p-2 space-y-1 shrink-0"
            style={{ borderColor: themeColors.border, backgroundColor: themeColors.panel, color: themeColors.text }}
          >
            <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold">
              <span>Outline</span>
              <button type="button" onClick={() => setOutlineOpen(false)} className="pr-btn p-1">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {renderedMd.headings.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  const target = mdContainerRef.current?.querySelector(`#${CSS.escape(h.id)}`);
                  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="w-full text-left px-2 py-1.5 rounded text-xs hover:bg-[var(--pr-button-hover)] truncate cursor-pointer"
                style={{ paddingLeft: `${8 + Math.max(0, h.level - 1) * 10}px` }}
              >
                {h.text}
              </button>
            ))}
          </aside>
        )}

        <div className="flex-1 overflow-auto min-h-0 p-3 sm:p-5">
          {!chunk ? (
            <div className="h-full flex items-center justify-center text-xs" style={{ color: themeColors.muted }}>
              Loading file content...
            </div>
          ) : isMarkdown && mode === 'rendered' && renderedMd ? (
            <article
              ref={mdContainerRef}
              className="mx-auto max-w-3xl rounded-lg border p-5 sm:p-8 select-text"
              style={{
                backgroundColor: themeColors.panel,
                color: themeColors.text,
                borderColor: themeColors.border,
                fontSize: `${fontSize}px`,
              }}
              dangerouslySetInnerHTML={{ __html: renderedMd.html }}
            />
          ) : (
            <div
              className="rounded-lg border overflow-x-auto font-mono select-text"
              style={{
                backgroundColor: themeColors.panel,
                color: themeColors.text,
                borderColor: themeColors.border,
                fontSize: `${Math.max(11, fontSize - 2)}px`,
                lineHeight: 1.55,
              }}
            >
              <div className="p-3">
                {displayLines.map((line, i) => {
                  const absLine = chunk.startLineNumber + i;
                  const isHighlighted = activeMatchLine === absLine;
                  const tokens = tokenizeCodeLine(line, ext);
                  return (
                    <div
                      key={absLine}
                      className={`flex ${wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'}`}
                      style={{
                        backgroundColor: isHighlighted ? 'rgba(245, 158, 11, 0.24)' : undefined,
                      }}
                    >
                      {showLineNumbers && (
                        <span
                          className="select-none text-right pr-3 mr-3 border-r font-mono-tabular shrink-0"
                          style={{
                            minWidth: '48px',
                            color: themeColors.muted,
                            borderColor: themeColors.border,
                          }}
                        >
                          {absLine}
                        </span>
                      )}
                      <span className="flex-1 min-w-0">
                        {tokens.length === 0 ? (
                          '\u00A0'
                        ) : (
                          tokens.map((tok, tIdx) => (
                            <span key={tIdx} style={{ color: tokenColor(tok.type) }}>
                              {tok.text}
                            </span>
                          ))
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChunkedTextMarkdownReader;
