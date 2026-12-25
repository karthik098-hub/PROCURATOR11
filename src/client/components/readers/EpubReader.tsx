import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Minus,
  Plus,
} from 'lucide-react';
import type { EpubChapterPayload, EpubMetaPayload } from '../../../shared/filePreview';
import {
  classifyFileLoadError,
  fetchEpubChapter,
  fetchEpubMeta,
  saveFileReadingProgress,
  type ClassifiedFileLoadError,
} from '../../services/authenticatedFiles';

export interface EpubReaderProps {
  fileId: string;
  displayName: string;
  initialChapter?: number;
  onError?: (err: ClassifiedFileLoadError) => void;
  onChapterChange?: (chapterIndex: number, chapterCount: number) => void;
}

export const EpubReader: React.FC<EpubReaderProps> = ({
  fileId,
  displayName,
  initialChapter,
  onError,
  onChapterChange,
}) => {
  const [meta, setMeta] = useState<EpubMetaPayload | null>(null);
  const [chapterIndex, setChapterIndex] = useState<number>(Math.max(0, (initialChapter || 1) - 1));
  const [chapter, setChapter] = useState<EpubChapterPayload | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [error, setError] = useState<ClassifiedFileLoadError | null>(null);
  const [tocOpen, setTocOpen] = useState(true);
  const [fontScale, setFontScale] = useState<number>(100);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadingMeta(true);
    setError(null);
    setMeta(null);
    setChapter(null);

    fetchEpubMeta(fileId, controller.signal)
      .then((m) => {
        if (!active) return;
        setMeta(m);
        const startIdx = Math.max(0, Math.min(Math.max(0, m.chapterCount - 1), (initialChapter || 1) - 1));
        setChapterIndex(startIdx);
        onChapterChange?.(startIdx + 1, m.chapterCount);
      })
      .catch((err) => {
        if (!active) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        setError(classified);
        onError?.(classified);
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [fileId, initialChapter, onChapterChange, onError]);

  useEffect(() => {
    if (!meta || meta.chapterCount === 0) return;
    let active = true;
    const controller = new AbortController();
    setLoadingChapter(true);

    fetchEpubChapter(fileId, chapterIndex, controller.signal)
      .then((payload) => {
        if (!active) return;
        setChapter(payload);
        onChapterChange?.(chapterIndex + 1, meta.chapterCount);
        saveFileReadingProgress(fileId, {
          lastPage: chapterIndex + 1,
          totalPages: meta.chapterCount,
        }).catch(() => {});
      })
      .catch((err) => {
        if (!active) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        setError(classified);
        onError?.(classified);
      })
      .finally(() => {
        if (active) setLoadingChapter(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [fileId, meta, chapterIndex, onChapterChange, onError]);

  const goPrev = useCallback(() => {
    setChapterIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const goNext = useCallback(() => {
    if (!meta) return;
    setChapterIndex((prev) => Math.min(meta.chapterCount - 1, prev + 1));
  }, [meta]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goPrev, goNext]);

  const scaledSrcDoc = chapter
    ? chapter.sanitizedSrcDoc.replace(
        '</style>',
        `html,body{font-size:${Math.round((16 * fontScale) / 100)}px !important;}</style>`
      )
    : '';

  if (loadingMeta) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-8"
        style={{ color: 'var(--pr-text-muted)', backgroundColor: 'var(--pr-app-bg)' }}
      >
        <Loader2 className="h-7 w-7 animate-spin" style={{ color: 'var(--pr-accent)' }} />
        <p className="text-sm font-medium">Opening EPUB book offline…</p>
      </div>
    );
  }

  if (error || !meta) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
        style={{ backgroundColor: 'var(--pr-app-bg)' }}
      >
        <AlertTriangle className="h-8 w-8" style={{ color: 'var(--pr-warning)' }} />
        <div className="text-base font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
          {error?.title || 'Unable to open EPUB'}
        </div>
        <p className="max-w-md text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
          {error?.message || 'This EPUB file could not be parsed cleanly offline.'}
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--pr-app-bg)', color: 'var(--pr-text-primary)' }}
    >
      {/* Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setTocOpen((v) => !v)}
            className={`pr-btn inline-flex items-center gap-1 px-2 py-1 text-xs font-medium ${
              tocOpen ? 'pr-btn-accent' : ''
            }`}
            title="Toggle Table of Contents"
          >
            <List className="h-3.5 w-3.5" /> Contents
          </button>
          <div
            className="min-w-0 truncate text-xs font-semibold"
            style={{ color: 'var(--pr-text-primary)' }}
            title={meta.title || displayName}
          >
            <BookOpen className="mr-1.5 inline h-3.5 w-3.5" style={{ color: 'var(--pr-accent)' }} />
            {meta.title || displayName}
            {meta.author && (
              <span className="ml-2 font-normal" style={{ color: 'var(--pr-text-secondary)' }}>
                — {meta.author}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="inline-flex items-center rounded-md border"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <button
              type="button"
              onClick={() => setFontScale((s) => Math.max(75, s - 10))}
              className="px-2 py-1 text-xs cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
              title="Decrease text size"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="px-1.5 text-[11px] font-medium font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
              {fontScale}%
            </span>
            <button
              type="button"
              onClick={() => setFontScale((s) => Math.min(180, s + 10))}
              className="px-2 py-1 text-xs cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
              title="Increase text size"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={chapterIndex <= 0}
              onClick={goPrev}
              className="pr-btn inline-flex items-center gap-1 px-2 py-1 text-xs disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <span className="px-2 text-xs font-medium font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              Ch. {chapterIndex + 1} / {meta.chapterCount}
            </span>
            <button
              type="button"
              disabled={chapterIndex >= meta.chapterCount - 1}
              onClick={goNext}
              className="pr-btn inline-flex items-center gap-1 px-2 py-1 text-xs disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Notices */}
      {meta.warnings.length > 0 && (
        <div
          className="border-b px-3 py-1.5 text-[11px] shrink-0"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            color: 'var(--pr-text-primary)',
          }}
        >
          {meta.warnings.join(' ')}
        </div>
      )}

      {/* Main Split */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {tocOpen && (
          <aside
            className="w-60 shrink-0 overflow-y-auto border-r p-2"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <div
              className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--pr-text-muted)' }}
            >
              Chapters ({meta.chapterCount})
            </div>
            <div className="space-y-0.5">
              {meta.toc.map((item, idx) => {
                const isActive = item.chapterIndex === chapterIndex;
                return (
                  <button
                    key={`${item.chapterIndex}-${idx}`}
                    type="button"
                    onClick={() => setChapterIndex(item.chapterIndex)}
                    className="block w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs transition cursor-pointer hover:bg-[var(--pr-button-hover)]"
                    style={{
                      backgroundColor: isActive ? 'var(--pr-accent-subtle-bg)' : undefined,
                      color: isActive ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
                      fontWeight: isActive ? 600 : 400,
                    }}
                    title={item.title}
                  >
                    {item.title}
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        <div className="relative flex-1 min-w-0 bg-white">
          {loadingChapter && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/20 backdrop-blur-[1px]">
              <div
                className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-lg"
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor: 'var(--pr-panel-bg)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <Loader2 className="h-4 w-4 animate-spin" style={{ color: 'var(--pr-accent)' }} /> Loading chapter…
              </div>
            </div>
          )}
          {chapter && (
            <iframe
              key={`${fileId}-ch-${chapter.index}-${fontScale}`}
              title={`${meta.title || displayName} — ${chapter.title}`}
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={scaledSrcDoc}
              className="h-full w-full border-0 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default EpubReader;
