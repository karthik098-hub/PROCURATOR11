import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Copy,
  FileText,
  FolderOpen,
  History,
  Pin,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { SavedSearchPreset, SearchHistoryEntry, SearchResponseV2, SearchResultItem } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  buildPaletteCommands,
  EntityTypeIcon,
  formatEntityTypeLabel,
  formatSearchBytes,
  formatSearchMoneyPaise,
  HighlightText,
  openSearchResult,
  type SearchCommandContext,
} from './search/searchHelpers';

const OPERATOR_HINTS = [
  { label: 'type:file', desc: 'Files & PDFs' },
  { label: 'type:transaction amount:>500', desc: 'Expenses > 500' },
  { label: 'type:task priority:high', desc: 'High priority tasks' },
  { label: 'due:today', desc: 'Due today' },
  { label: 'type:note', desc: 'General Notes' },
  { label: '> ', desc: 'Commands' },
];

export const GlobalSearchPalette: React.FC = () => {
  const ctx = useProcurator();
  const {
    searchOpen,
    setSearchOpen,
    setAdvancedSearchOpen,
    searchRestoreContext,
    setSearchRestoreContext,
    navigate,
    openQuickCreate,
    setRecycleBinOpen,
    setHistoryOpen,
    setSearchPreviewFile,
    lockApp,
    securityStatus,
    preferences,
    toast,
  } = ctx;

  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [response, setResponse] = useState<SearchResponseV2 | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [recentHistory, setRecentHistory] = useState<SearchHistoryEntry[]>([]);
  const [presets, setPresets] = useState<SavedSearchPreset[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const wasOpenRef = useRef(false);

  const searchPrefs = preferences.searchPreferences;
  const clearOnClose = searchPrefs?.clearOnClose !== false;
  const clearOnNav = searchPrefs?.clearOnNavigation !== false;
  const historyAllowed = searchPrefs?.historyEnabled !== false && !searchPrefs?.privateMode;

  const resetPaletteState = useCallback(() => {
    reqSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setQuery('');
    setSelectedType('all');
    setResponse(null);
    setLoading(false);
    setActiveIdx(0);
  }, []);

  const closePalette = useCallback(() => {
    setSearchOpen(false);
    if (clearOnClose) {
      resetPaletteState();
    }
  }, [setSearchOpen, clearOnClose, resetPaletteState]);

  const { containerRef } = useAccessibleDialog({
    open: searchOpen,
    onClose: closePalette,
    primaryRef: inputRef,
    initialFocus: 'primary',
    ariaLabel: 'Universal Search and Command Palette',
  });

  // Restore explicit Explorer-back search context ONLY if supplied, otherwise ensure clean fresh state
  useEffect(() => {
    if (searchOpen && !wasOpenRef.current) {
      if (searchRestoreContext) {
        setQuery(searchRestoreContext.query);
        setSelectedType(searchRestoreContext.type || 'all');
        setSearchRestoreContext(null);
      } else if (clearOnClose) {
        resetPaletteState();
      }
      // Load recent history and pinned presets
      if (historyAllowed) {
        api
          .get<SearchHistoryEntry[]>('/api/search/history?limit=8')
          .then((list) => setRecentHistory(Array.isArray(list) ? list : []))
          .catch(() => {});
      } else {
        setRecentHistory([]);
      }
      api
        .get<SavedSearchPreset[]>('/api/search/presets')
        .then((list) => setPresets(Array.isArray(list) ? list : []))
        .catch(() => {});

      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!searchOpen && wasOpenRef.current) {
      if (clearOnClose) {
        resetPaletteState();
      }
    }
    wasOpenRef.current = searchOpen;
  }, [searchOpen, searchRestoreContext, setSearchRestoreContext, clearOnClose, historyAllowed, resetPaletteState]);

  const commandCtx: SearchCommandContext = useMemo(
    () => ({
      navigate,
      openQuickCreate,
      setSearchOpen,
      setAdvancedSearchOpen,
      setRecycleBinOpen,
      setHistoryOpen,
      setSearchPreviewFile,
      setSearchRestoreContext,
      lockApp,
      appLockEnabled: Boolean(securityStatus?.config?.appLockEnabled),
      toast,
    }),
    [
      navigate,
      openQuickCreate,
      setSearchOpen,
      setAdvancedSearchOpen,
      setRecycleBinOpen,
      setHistoryOpen,
      setSearchPreviewFile,
      setSearchRestoreContext,
      lockApp,
      securityStatus?.config?.appLockEnabled,
      toast,
    ]
  );

  const isCommandMode = query.trimStart().startsWith('>');
  const allCommands = useMemo(() => buildPaletteCommands(commandCtx), [commandCtx]);
  const filteredCommands = useMemo(() => {
    if (!isCommandMode) return [];
    const cmdQ = query.trimStart().slice(1).trim().toLowerCase();
    if (!cmdQ) return allCommands;
    return allCommands.filter(
      (c) =>
        c.label.toLowerCase().includes(cmdQ) ||
        c.subtitle.toLowerCase().includes(cmdQ) ||
        c.keywords.toLowerCase().includes(cmdQ)
    );
  }, [isCommandMode, query, allCommands]);

  // Execute live debounced search with AbortController & monotonic sequence tracking
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    if (!trimmed || isCommandMode) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      setResponse(null);
      setLoading(false);
      setActiveIdx(0);
      return;
    }

    const seq = ++reqSeqRef.current;
    setLoading(true);
    const timer = setTimeout(() => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const params = new URLSearchParams({
        q: trimmed,
        type: selectedType,
        format: 'v2',
        limit: '50',
      });

      api
        .get<SearchResponseV2>(`/api/search?${params.toString()}`, { signal: ctrl.signal })
        .then((res) => {
          if (reqSeqRef.current !== seq) return;
          setResponse(res);
          setActiveIdx(0);
          setLoading(false);
        })
        .catch((err) => {
          if ((err as Error)?.name === 'AbortError' || reqSeqRef.current !== seq) return;
          setLoading(false);
        });
    }, 90);

    return () => {
      clearTimeout(timer);
    };
  }, [searchOpen, query, selectedType, isCommandMode]);

  const results: SearchResultItem[] = response?.results || [];

  const categoryTabs = useMemo(() => {
    const counts = response?.categoryCounts || {};
    const orderedKeys = [
      'all',
      'file',
      'note',
      'bloc_chart',
      'bloc_block',
      'task',
      'event',
      'reminder',
      'transaction',
      'project',
      'subject',
      'unit',
      'resource',
      'inventory',
      'learning_item',
      'future_plan',
      'revision',
    ];
    const active = orderedKeys.filter((k) => k === 'all' || (counts[k] || 0) > 0);
    // Always keep core quick tabs visible alongside counts
    const minTabs = ['all', 'file', 'note', 'task', 'transaction', 'project', 'subject'];
    const merged = Array.from(new Set([...minTabs, ...active]));
    return merged.map((id) => ({
      id,
      label: formatEntityTypeLabel(id),
      count: id === 'all' ? response?.total || 0 : counts[id] || 0,
    }));
  }, [response]);

  const recordChosenQuery = useCallback(
    (qText: string, totalCount: number) => {
      if (!historyAllowed || !qText.trim() || qText.trim().startsWith('>')) return;
      api.post('/api/search/history', { query: qText.trim(), resultCount: totalCount }).catch(() => {});
    },
    [historyAllowed]
  );

  const handleOpenItem = useCallback(
    async (item: SearchResultItem, openFileDirectly = true) => {
      recordChosenQuery(query, response?.total || results.length);
      if (clearOnNav) resetPaletteState();
      await openSearchResult(item, commandCtx, {
        query,
        type: selectedType,
        openFileDirectly,
      });
    },
    [recordChosenQuery, query, response?.total, results.length, clearOnNav, resetPaletteState, commandCtx, selectedType]
  );

  const handleRunCommand = useCallback(
    async (idx: number) => {
      const cmd = filteredCommands[idx];
      if (!cmd) return;
      setSearchOpen(false);
      if (clearOnNav) resetPaletteState();
      await cmd.run();
    },
    [filteredCommands, setSearchOpen, clearOnNav, resetPaletteState]
  );

  const handleOpenAdvancedSearch = useCallback(() => {
    const curQuery = query.trim();
    const curType = selectedType;
    setSearchOpen(false);
    setSearchRestoreContext(curQuery ? { query: curQuery, type: curType } : null);
    if (clearOnClose) resetPaletteState();
    setAdvancedSearchOpen(true);
  }, [query, selectedType, setSearchOpen, setSearchRestoreContext, clearOnClose, resetPaletteState, setAdvancedSearchOpen]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const totalCount = isCommandMode ? filteredCommands.length : results.length;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalCount > 0) setActiveIdx((prev) => (prev + 1) % totalCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalCount > 0) setActiveIdx((prev) => (prev - 1 + totalCount) % totalCount);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isCommandMode) {
        void handleRunCommand(activeIdx);
      } else if (results[activeIdx]) {
        void handleOpenItem(results[activeIdx], true);
      }
    }
  };

  if (!searchOpen) return null;

  const pinnedPresets = presets.filter((p) => p.pinned);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-14 p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePalette();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Universal Search and Command Palette"
        className="w-full max-w-3xl pr-modal-panel overflow-hidden shadow-2xl border"
        style={{ borderColor: 'var(--pr-border)' }}
      >
        {/* Top Input Bar */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
          {isCommandMode ? (
            <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
          ) : (
            <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder='Search files, notes, tasks, transactions, subjects... (use type:, amount:>500, or > for commands)'
            className="bg-transparent border-0 outline-none flex-1 text-sm"
            style={{ color: 'var(--pr-text-primary)' }}
          />
          {loading && (
            <span className="text-[11px] font-mono animate-pulse" style={{ color: 'var(--pr-text-secondary)' }}>
              Searching…
            </span>
          )}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResponse(null);
                setActiveIdx(0);
                inputRef.current?.focus();
              }}
              className="text-[11px] px-2 py-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenAdvancedSearch}
            className="pr-btn px-2 py-1 text-[11px] flex items-center gap-1"
            title="Open Full-Screen Advanced Search (Ctrl+Shift+F)"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Advanced</span>
          </button>
          <button
            type="button"
            onClick={closePalette}
            className="pr-icon-btn"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Filter Tabs (Search mode) */}
        {!isCommandMode && (
          <div
            className="flex flex-wrap items-center gap-1 px-3 py-2 border-b text-xs"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            {categoryTabs.map((tab) => {
              const active = selectedType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedType(tab.id)}
                  className="px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-1"
                  style={{
                    backgroundColor: active ? 'var(--pr-accent)' : 'transparent',
                    color: active ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                  }}
                >
                  <span>{tab.label}</span>
                  {response && tab.count > 0 && (
                    <span className="text-[10px] opacity-80 font-mono-tabular">({tab.count})</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Syntax Warnings / Fuzzy Badge */}
        {!isCommandMode && response && (response.syntaxWarnings.length > 0 || response.fuzzyApplied) && (
          <div
            className="px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px]"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
          >
            <div className="space-y-0.5" style={{ color: 'var(--pr-warning)' }}>
              {response.syntaxWarnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
            {response.fuzzyApplied && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium" style={{ color: 'var(--pr-accent)' }}>
                <Sparkles className="w-3 h-3" /> Including close spelling matches
              </span>
            )}
          </div>
        )}

        {/* Results / Command / Empty State Body */}
        <div className="max-h-[420px] overflow-y-auto p-2 space-y-1">
          {isCommandMode ? (
            filteredCommands.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No matching commands for &quot;{query}&quot;. Try &gt; new task, &gt; theme, or &gt; lock.
              </div>
            ) : (
              filteredCommands.map((cmd, idx) => {
                const highlighted = idx === activeIdx;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => void handleRunCommand(idx)}
                    className="w-full text-left px-3 py-2.5 rounded-md flex items-center justify-between gap-3 transition-colors cursor-pointer border"
                    style={{
                      backgroundColor: highlighted ? 'var(--pr-panel-alt-bg)' : 'transparent',
                      borderColor: highlighted ? 'var(--pr-accent-border)' : 'transparent',
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span style={{ color: 'var(--pr-accent)' }}>{cmd.icon}</span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          {cmd.label}
                        </div>
                        <div className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                          {cmd.subtitle}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {cmd.shortcut && <kbd className="pr-kbd text-[10px]">{cmd.shortcut}</kbd>}
                      <ArrowRight className="w-3.5 h-3.5 opacity-60" />
                    </div>
                  </button>
                );
              })
            )
          ) : !query.trim() ? (
            <div className="p-3 space-y-4 text-xs">
              {/* Pinned Presets */}
              {pinnedPresets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Pin className="w-3 h-3" /> Pinned Search Presets
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {pinnedPresets.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setQuery(p.query)}
                        className="px-2.5 py-1 rounded border text-xs cursor-pointer hover:border-[var(--pr-accent)]"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Searches */}
              {historyAllowed && recentHistory.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--pr-text-secondary)' }}>
                      <Clock className="w-3 h-3" /> Recent Searches
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        api.del('/api/search/history').then(() => setRecentHistory([])).catch(() => {});
                      }}
                      className="text-[11px] hover:underline cursor-pointer"
                      style={{ color: 'var(--pr-text-secondary)' }}
                    >
                      Clear recent
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    {recentHistory.map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded hover:bg-[var(--pr-panel-alt-bg)]"
                      >
                        <button
                          type="button"
                          onClick={() => setQuery(h.query)}
                          className="flex-1 text-left truncate cursor-pointer flex items-center gap-2"
                          style={{ color: 'var(--pr-text-primary)' }}
                        >
                          <History className="w-3.5 h-3.5 opacity-60 shrink-0" />
                          <span className="truncate font-mono text-[11px]">{h.query}</span>
                          <span className="text-[10px] opacity-60">({h.resultCount})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            api
                              .del(`/api/search/history/${encodeURIComponent(h.id)}`)
                              .then(() => setRecentHistory((prev) => prev.filter((x) => x.id !== h.id)))
                              .catch(() => {});
                          }}
                          className="p-1 opacity-55 hover:opacity-100 cursor-pointer"
                          aria-label="Remove history entry"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search Operators & Quick Tips */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-secondary)' }}>
                  Operators &amp; Command Mode
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {OPERATOR_HINTS.map((hint) => (
                    <button
                      key={hint.label}
                      type="button"
                      onClick={() => {
                        setQuery(hint.label);
                        inputRef.current?.focus();
                      }}
                      className="px-2 py-1 rounded border text-[11px] cursor-pointer flex items-center gap-1.5 hover:border-[var(--pr-accent)]"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    >
                      <code className="font-mono" style={{ color: 'var(--pr-accent)' }}>{hint.label}</code>
                      <span style={{ color: 'var(--pr-text-secondary)' }}>{hint.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-1 flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                <span>Deleted items &amp; Safe Notes Vault remain strictly excluded.</span>
                <button
                  type="button"
                  onClick={() => {
                    closePalette();
                    setRecycleBinOpen(true);
                  }}
                  className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                  style={{ color: 'var(--pr-link)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Open Recycle Bin
                </button>
              </div>
            </div>
          ) : results.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <Search className="w-5 h-5 mx-auto opacity-45" style={{ color: 'var(--pr-text-secondary)' }} />
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No matching records found for &quot;{query}&quot;.
              </p>
              <button
                type="button"
                onClick={handleOpenAdvancedSearch}
                className="pr-btn text-xs inline-flex items-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> Refine in Advanced Search
              </button>
            </div>
          ) : (
            results.map((r, idx) => {
              const highlighted = idx === activeIdx;
              const isFile = r.entityType === 'file';
              return (
                <div
                  key={`${r.entityType}-${r.entityId}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => void handleOpenItem(r, true)}
                  className="w-full text-left px-3 py-2 rounded-md flex items-center justify-between gap-3 transition-colors cursor-pointer border"
                  style={{
                    backgroundColor: highlighted ? 'var(--pr-panel-alt-bg)' : 'transparent',
                    borderColor: highlighted ? 'var(--pr-accent-border)' : 'transparent',
                  }}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className="mt-0.5 shrink-0" style={{ color: 'var(--pr-accent)' }}>
                      <EntityTypeIcon entityType={r.entityType} className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          <HighlightText text={r.title} query={query} />
                        </span>
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                          style={{ backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}
                        >
                          {formatEntityTypeLabel(r.entityType)}
                        </span>
                        {r.matchType === 'fuzzy' && (
                          <span className="text-[10px]" style={{ color: 'var(--pr-accent)' }}>
                            fuzzy
                          </span>
                        )}
                      </div>
                      {(r.snippet || r.subtitle) && (
                        <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                          <HighlightText text={r.snippet || r.subtitle} query={query} />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {r.amountPaise !== null && r.amountPaise !== undefined && (
                      <span className="text-[11px] font-mono font-semibold" style={{ color: 'var(--pr-heading)' }}>
                        {formatSearchMoneyPaise(r.amountPaise, preferences.currency)}
                      </span>
                    )}
                    {r.sizeBytes !== null && r.sizeBytes !== undefined && (
                      <span className="text-[10px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                        {formatSearchBytes(r.sizeBytes)}
                      </span>
                    )}
                    {isFile && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpenItem(r, false);
                        }}
                        className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                        title="Open containing folder"
                        aria-label="Open containing folder"
                      >
                        <FolderOpen className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-secondary)' }} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const link = `procurator://open/${r.module}/${r.entityType}/${r.entityId}`;
                        void navigator.clipboard?.writeText(link);
                        toast('Internal link copied', 'success');
                      }}
                      className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                      title="Copy internal link"
                      aria-label="Copy internal link"
                    >
                      <Copy className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-secondary)' }} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t text-[11px]"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}
        >
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd className="pr-kbd">↑↓</kbd> Navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="pr-kbd">↵</kbd> {isCommandMode ? 'Execute' : 'Open'}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="pr-kbd">Esc</kbd> Close
            </span>
            <span className="hidden sm:flex items-center gap-1">
              <kbd className="pr-kbd">Ctrl+Shift+F</kbd> Full Search
            </span>
          </div>
          <div className="flex items-center gap-3">
            {response && !isCommandMode && (
              <span className="font-mono-tabular">
                {response.total} result{response.total === 1 ? '' : 's'} · {response.latencyMs}ms
              </span>
            )}
            <button
              type="button"
              onClick={handleOpenAdvancedSearch}
              className="hover:underline cursor-pointer flex items-center gap-1"
              style={{ color: 'var(--pr-link)' }}
            >
              <FileText className="w-3 h-3" /> Advanced Search
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
