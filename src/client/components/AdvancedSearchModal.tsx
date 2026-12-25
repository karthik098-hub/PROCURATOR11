import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  FolderOpen,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { SavedSearchPreset, SearchHistoryEntry, SearchResponseV2, SearchResultItem } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  EntityTypeIcon,
  formatEntityTypeLabel,
  formatSearchBytes,
  formatSearchMoneyPaise,
  HighlightText,
  openSearchResult,
  type SearchCommandContext,
} from './search/searchHelpers';

export const AdvancedSearchModal: React.FC = () => {
  const ctx = useProcurator();
  const {
    advancedSearchOpen,
    setAdvancedSearchOpen,
    setSearchOpen,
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
  const [fuzzyEnabled, setFuzzyEnabled] = useState(preferences.searchPreferences?.fuzzyEnabled !== false);
  const [response, setResponse] = useState<SearchResponseV2 | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedResultIdx, setSelectedResultIdx] = useState(0);
  const [presets, setPresets] = useState<SavedSearchPreset[]>([]);
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  // Visual filter builder helpers
  const [filterPriority, setFilterPriority] = useState('');
  const [filterDue, setFilterDue] = useState('');
  const [filterAmountMin, setFilterAmountMin] = useState('');
  const [filterAmountMax, setFilterAmountMax] = useState('');
  const [filterSize, setFilterSize] = useState('');
  const [rebuilding, setRebuilding] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const wasOpenRef = useRef(false);

  const searchPrefs = preferences.searchPreferences;
  const clearOnClose = searchPrefs?.clearOnClose !== false;
  const clearOnNav = searchPrefs?.clearOnNavigation !== false;
  const historyAllowed = searchPrefs?.historyEnabled !== false && !searchPrefs?.privateMode;

  const resetState = useCallback(() => {
    reqSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setQuery('');
    setSelectedType('all');
    setResponse(null);
    setLoading(false);
    setSelectedResultIdx(0);
    setFilterPriority('');
    setFilterDue('');
    setFilterAmountMin('');
    setFilterAmountMax('');
    setFilterSize('');
    setSavingPreset(false);
    setPresetName('');
  }, []);

  const closeModal = useCallback(() => {
    setAdvancedSearchOpen(false);
    if (clearOnClose) {
      resetState();
    }
  }, [setAdvancedSearchOpen, clearOnClose, resetState]);

  const { containerRef } = useAccessibleDialog({
    open: advancedSearchOpen,
    onClose: closeModal,
    primaryRef: inputRef,
    initialFocus: 'primary',
    ariaLabel: 'Advanced Workspace Search',
  });

  const loadSidebars = useCallback(() => {
    api
      .get<SavedSearchPreset[]>('/api/search/presets')
      .then((list) => setPresets(Array.isArray(list) ? list : []))
      .catch(() => {});
    if (historyAllowed) {
      api
        .get<SearchHistoryEntry[]>('/api/search/history?limit=12')
        .then((list) => setHistory(Array.isArray(list) ? list : []))
        .catch(() => {});
    } else {
      setHistory([]);
    }
  }, [historyAllowed]);

  useEffect(() => {
    if (advancedSearchOpen && !wasOpenRef.current) {
      setFuzzyEnabled(preferences.searchPreferences?.fuzzyEnabled !== false);
      if (searchRestoreContext) {
        setQuery(searchRestoreContext.query);
        setSelectedType(searchRestoreContext.type || 'all');
        setSearchRestoreContext(null);
      } else if (clearOnClose) {
        resetState();
      }
      loadSidebars();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!advancedSearchOpen && wasOpenRef.current) {
      if (clearOnClose) resetState();
    }
    wasOpenRef.current = advancedSearchOpen;
  }, [
    advancedSearchOpen,
    preferences.searchPreferences?.fuzzyEnabled,
    searchRestoreContext,
    setSearchRestoreContext,
    clearOnClose,
    resetState,
    loadSidebars,
  ]);

  // Build effective query combining visual filter controls + user search text
  const effectiveQuery = useMemo(() => {
    const parts: string[] = [];
    const raw = query.trim();
    if (raw) parts.push(raw);
    if (filterPriority && !raw.includes('priority:')) parts.push(`priority:${filterPriority}`);
    if (filterDue && !raw.includes('due:')) parts.push(`due:${filterDue}`);
    if (filterAmountMin || filterAmountMax) {
      if (!raw.includes('amount:')) {
        if (filterAmountMin && filterAmountMax) {
          parts.push(`amount:${filterAmountMin}..${filterAmountMax}`);
        } else if (filterAmountMin) {
          parts.push(`amount:>=${filterAmountMin}`);
        } else if (filterAmountMax) {
          parts.push(`amount:<=${filterAmountMax}`);
        }
      }
    }
    if (filterSize && !raw.includes('size:')) parts.push(`size:${filterSize}`);
    return parts.join(' ').trim();
  }, [query, filterPriority, filterDue, filterAmountMin, filterAmountMax, filterSize]);

  useEffect(() => {
    if (!advancedSearchOpen) return;
    if (!effectiveQuery) {
      if (abortRef.current) abortRef.current.abort();
      setResponse(null);
      setLoading(false);
      setSelectedResultIdx(0);
      return;
    }

    const seq = ++reqSeqRef.current;
    setLoading(true);
    const timer = setTimeout(() => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const params = new URLSearchParams({
        q: effectiveQuery,
        type: selectedType,
        format: 'v2',
        limit: '100',
        fuzzy: fuzzyEnabled ? '1' : '0',
      });
      api
        .get<SearchResponseV2>(`/api/search?${params.toString()}`, { signal: ctrl.signal })
        .then((res) => {
          if (reqSeqRef.current !== seq) return;
          setResponse(res);
          setSelectedResultIdx(0);
          setLoading(false);
        })
        .catch((err) => {
          if ((err as Error)?.name === 'AbortError' || reqSeqRef.current !== seq) return;
          setLoading(false);
        });
    }, 100);

    return () => clearTimeout(timer);
  }, [advancedSearchOpen, effectiveQuery, selectedType, fuzzyEnabled]);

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

  const results = response?.results || [];
  const selectedItem: SearchResultItem | null = results[selectedResultIdx] || null;

  const handleOpenResult = useCallback(
    async (item: SearchResultItem, openFileDirectly = true) => {
      if (historyAllowed && effectiveQuery) {
        api.post('/api/search/history', { query: effectiveQuery, resultCount: response?.total || results.length }).catch(() => {});
      }
      setAdvancedSearchOpen(false);
      if (clearOnNav) resetState();
      await openSearchResult(item, commandCtx, {
        query: effectiveQuery,
        type: selectedType,
        openFileDirectly,
      });
    },
    [
      historyAllowed,
      effectiveQuery,
      response?.total,
      results.length,
      setAdvancedSearchOpen,
      clearOnNav,
      resetState,
      commandCtx,
      selectedType,
    ]
  );

  const handleCreatePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = presetName.trim();
    const qVal = effectiveQuery;
    if (!name || !qVal) return;
    try {
      const created = await api.post<SavedSearchPreset>('/api/search/presets', {
        name,
        query: qVal,
        pinned: true,
      });
      setPresets((prev) => [created, ...prev]);
      setSavingPreset(false);
      setPresetName('');
      toast(`Saved search preset "${created.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save preset', 'error');
    }
  };

  const handleTogglePin = async (p: SavedSearchPreset) => {
    try {
      const updated = await api.put<SavedSearchPreset>(`/api/search/presets/${encodeURIComponent(p.id)}`, {
        pinned: !p.pinned,
      });
      setPresets((prev) => prev.map((x) => (x.id === p.id ? updated : x)));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update preset', 'error');
    }
  };

  const handleDeletePreset = async (p: SavedSearchPreset) => {
    try {
      await api.del(`/api/search/presets/${encodeURIComponent(p.id)}`);
      setPresets((prev) => prev.filter((x) => x.id !== p.id));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete preset', 'error');
    }
  };

  const handleRebuildIndex = async () => {
    setRebuilding(true);
    try {
      const res = await api.post<{ indexedCount: number; durationMs: number }>('/api/search/rebuild', {});
      toast(`Search index rebuilt (${res.indexedCount} documents in ${res.durationMs}ms)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Rebuild failed', 'error');
    } finally {
      setRebuilding(false);
    }
  };

  if (!advancedSearchOpen) return null;

  const categories = [
    'all',
    'file',
    'note',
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 lg:p-6 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Advanced Workspace Search"
        className="w-full max-w-6xl h-[88vh] pr-modal-panel overflow-hidden flex flex-col border shadow-2xl"
        style={{ borderColor: 'var(--pr-border)' }}
      >
        {/* Top Query Header */}
        <div
          className="px-4 py-3 border-b flex flex-wrap items-center gap-2.5 shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'ArrowDown' && results.length > 0) {
                e.preventDefault();
                setSelectedResultIdx((i) => (i + 1) % results.length);
              } else if (e.key === 'ArrowUp' && results.length > 0) {
                e.preventDefault();
                setSelectedResultIdx((i) => (i - 1 + results.length) % results.length);
              } else if (e.key === 'Enter' && selectedItem) {
                e.preventDefault();
                void handleOpenResult(selectedItem, true);
              }
            }}
            placeholder='Search query (supports "exact phrase", -exclude, type:file, amount:>500, due:today, priority:high, subject:DSA)...'
            className="bg-transparent border-0 outline-none flex-1 min-w-[240px] text-sm"
            style={{ color: 'var(--pr-text-primary)' }}
          />
          {loading && (
            <span className="text-[11px] font-mono animate-pulse" style={{ color: 'var(--pr-text-secondary)' }}>
              Searching…
            </span>
          )}
          <button
            type="button"
            onClick={() => setSavingPreset((v) => !v)}
            disabled={!effectiveQuery}
            className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
            title="Save current query as preset"
          >
            <BookmarkPlus className="w-3.5 h-3.5" /> Save Preset
          </button>
          <button
            type="button"
            onClick={() => void handleRebuildIndex()}
            disabled={rebuilding}
            className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
            title="Rebuild SQLite FTS5 Search Index"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rebuilding ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Rebuild Index</span>
          </button>
          <button
            type="button"
            onClick={closeModal}
            className="pr-icon-btn"
            aria-label="Close Advanced Search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save Preset Form Bar */}
        {savingPreset && (
          <form
            onSubmit={(e) => void handleCreatePreset(e)}
            className="px-4 py-2 border-b flex flex-wrap items-center gap-2 text-xs shrink-0"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
          >
            <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
              Preset Name:
            </span>
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="e.g. Unpaid High-Priority Expenses"
              className="pr-input px-2.5 py-1 text-xs w-64"
              autoFocus
            />
            <span className="font-mono text-[11px] truncate max-w-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Query: {effectiveQuery}
            </span>
            <button type="submit" className="pr-btn-accent px-3 py-1 text-xs">
              Save Preset
            </button>
            <button type="button" onClick={() => setSavingPreset(false)} className="pr-btn px-2.5 py-1 text-xs">
              Cancel
            </button>
          </form>
        )}

        {/* Visual Filter Builder Bar */}
        <div
          className="px-4 py-2 border-b flex flex-wrap items-center gap-2 text-xs shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <span className="flex items-center gap-1 font-medium text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            <Filter className="w-3.5 h-3.5" /> Filters:
          </span>
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="pr-input py-1 px-2 text-xs"
            aria-label="Filter by entity type"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {formatEntityTypeLabel(c)}
                {response?.categoryCounts && c !== 'all' && response.categoryCounts[c]
                  ? ` (${response.categoryCounts[c]})`
                  : ''}
              </option>
            ))}
          </select>

          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="pr-input py-1 px-2 text-xs"
            aria-label="Filter by priority"
          >
            <option value="">Any Priority</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={filterDue}
            onChange={(e) => setFilterDue(e.target.value)}
            className="pr-input py-1 px-2 text-xs"
            aria-label="Filter by date"
          >
            <option value="">Any Due/Date</option>
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
            <option value="this_week">This Week</option>
            <option value="this_month">This Month</option>
            <option value="overdue">Overdue</option>
          </select>

          <div className="flex items-center gap-1">
            <input
              type="number"
              min="0"
              value={filterAmountMin}
              onChange={(e) => setFilterAmountMin(e.target.value)}
              placeholder="Min ₹"
              className="pr-input py-1 px-2 text-xs w-20 font-mono"
            />
            <span style={{ color: 'var(--pr-text-secondary)' }}>–</span>
            <input
              type="number"
              min="0"
              value={filterAmountMax}
              onChange={(e) => setFilterAmountMax(e.target.value)}
              placeholder="Max ₹"
              className="pr-input py-1 px-2 text-xs w-20 font-mono"
            />
          </div>

          <select
            value={filterSize}
            onChange={(e) => setFilterSize(e.target.value)}
            className="pr-input py-1 px-2 text-xs"
            aria-label="Filter by file size"
          >
            <option value="">Any Size</option>
            <option value=">1MB">&gt; 1 MB</option>
            <option value=">5MB">&gt; 5 MB</option>
            <option value="<500KB">&lt; 500 KB</option>
          </select>

          <label className="flex items-center gap-1.5 cursor-pointer ml-auto text-[11px]">
            <input
              type="checkbox"
              checked={fuzzyEnabled}
              onChange={(e) => setFuzzyEnabled(e.target.checked)}
            />
            <Sparkles className="w-3 h-3" style={{ color: 'var(--pr-accent)' }} />
            <span>Typo-tolerant fuzzy</span>
          </label>
        </div>

        {/* Syntax warnings banner */}
        {response && response.syntaxWarnings.length > 0 && (
          <div
            className="px-4 py-1.5 border-b text-[11px] shrink-0"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            {response.syntaxWarnings.join(' · ')}
          </div>
        )}

        {/* 3-Pane Body: Sidebar (Presets + History) | Results List | Preview Pane */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Sidebar: Saved Presets & History */}
          <aside
            className="hidden lg:flex lg:col-span-3 flex-col border-r overflow-y-auto p-3 space-y-5 text-xs"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <div className="space-y-2">
              <div className="font-semibold uppercase tracking-wide text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Saved Presets
              </div>
              {presets.length === 0 ? (
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  No saved search presets yet. Build a filter query and click Save Preset.
                </p>
              ) : (
                <div className="space-y-1">
                  {presets.map((p) => (
                    <div
                      key={p.id}
                      className="p-2 rounded border flex items-start justify-between gap-2 hover:border-[var(--pr-accent)]"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setQuery(p.query)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                          {p.name}
                        </div>
                        <div className="font-mono text-[10px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                          {p.query}
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(p)}
                          className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                          title={p.pinned ? 'Unpin from Ctrl+K' : 'Pin to Ctrl+K'}
                        >
                          {p.pinned ? <Pin className="w-3 h-3" style={{ color: 'var(--pr-accent)' }} /> : <PinOff className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePreset(p)}
                          className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                          title="Delete preset"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {historyAllowed && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold uppercase tracking-wide text-[11px] flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Clock className="w-3 h-3" /> Recent Queries
                  </span>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={() => api.del('/api/search/history').then(() => setHistory([])).catch(() => {})}
                      className="text-[11px] hover:underline cursor-pointer"
                      style={{ color: 'var(--pr-text-secondary)' }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="space-y-1">
                  {history.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setQuery(h.query)}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--pr-panel-alt-bg)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="truncate font-mono text-[11px]">{h.query}</span>
                      <span className="text-[10px] opacity-60 shrink-0">{h.resultCount}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Center Results List */}
          <div className="lg:col-span-5 overflow-y-auto p-3 space-y-1.5 border-r" style={{ borderColor: 'var(--pr-border)' }}>
            {!effectiveQuery ? (
              <div className="py-16 text-center space-y-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                <Search className="w-6 h-6 mx-auto opacity-45" />
                <p>Enter keywords, quotes, exclusions, or filter operators to search across your entire Procurator workspace.</p>
                <p className="font-mono text-[11px] opacity-80">
                  Examples: &quot;signal processing&quot; type:pdf · type:transaction amount:&gt;500 · type:task priority:high -archived
                </p>
              </div>
            ) : results.length === 0 ? (
              <div className="py-16 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No matches found for <span className="font-mono">{effectiveQuery}</span>.
              </div>
            ) : (
              results.map((r, idx) => {
                const active = idx === selectedResultIdx;
                return (
                  <button
                    key={`${r.entityType}-${r.entityId}`}
                    type="button"
                    onClick={() => setSelectedResultIdx(idx)}
                    onDoubleClick={() => void handleOpenResult(r, true)}
                    className="w-full text-left px-3 py-2.5 rounded-md border transition-colors cursor-pointer space-y-1"
                    style={{
                      backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                      borderColor: active ? 'var(--pr-accent-border)' : 'var(--pr-border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span style={{ color: 'var(--pr-accent)' }}>
                          <EntityTypeIcon entityType={r.entityType} className="w-4 h-4 shrink-0" />
                        </span>
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          <HighlightText text={r.title} query={effectiveQuery} />
                        </span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0" style={{ backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}>
                        {formatEntityTypeLabel(r.entityType)}
                      </span>
                    </div>
                    {(r.snippet || r.subtitle) && (
                      <div className="text-[11px] line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                        <HighlightText text={r.snippet || r.subtitle} query={effectiveQuery} />
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right Live Preview Pane */}
          <div className="lg:col-span-4 overflow-y-auto p-4 text-xs" style={{ backgroundColor: 'var(--pr-panel-bg)' }}>
            {!selectedItem ? (
              <div className="py-16 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Select a result to inspect its metadata, matched snippet, and direct actions.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span style={{ color: 'var(--pr-accent)' }}>
                      <EntityTypeIcon entityType={selectedItem.entityType} className="w-5 h-5" />
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-accent)' }}>
                      {formatEntityTypeLabel(selectedItem.entityType)} · {selectedItem.matchType} match
                    </span>
                  </div>
                  <h2 className="text-base font-semibold leading-snug" style={{ color: 'var(--pr-heading)' }}>
                    <HighlightText text={selectedItem.title} query={effectiveQuery} />
                  </h2>
                  <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    {selectedItem.subtitle}
                  </div>
                </div>

                {/* Metadata Grid */}
                <div
                  className="p-3 rounded-lg border grid grid-cols-2 gap-2.5 text-[11px]"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>Module</div>
                    <div className="font-medium capitalize">{selectedItem.module.replace(/-/g, ' ')}</div>
                  </div>
                  {selectedItem.category && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Category</div>
                      <div className="font-medium">
                        {selectedItem.category}
                        {selectedItem.subcategory ? ` › ${selectedItem.subcategory}` : ''}
                      </div>
                    </div>
                  )}
                  {selectedItem.status && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Status</div>
                      <div className="font-medium capitalize">{selectedItem.status}</div>
                    </div>
                  )}
                  {selectedItem.priority && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Priority</div>
                      <div className="font-medium capitalize">{selectedItem.priority}</div>
                    </div>
                  )}
                  {selectedItem.dueDate && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Date / Due</div>
                      <div className="font-mono">{selectedItem.dueDate}</div>
                    </div>
                  )}
                  {selectedItem.amountPaise !== null && selectedItem.amountPaise !== undefined && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Amount</div>
                      <div className="font-mono font-semibold">{formatSearchMoneyPaise(selectedItem.amountPaise, preferences.currency)}</div>
                    </div>
                  )}
                  {selectedItem.sizeBytes !== null && selectedItem.sizeBytes !== undefined && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>File Size</div>
                      <div className="font-mono">{formatSearchBytes(selectedItem.sizeBytes)}</div>
                    </div>
                  )}
                  {selectedItem.deepLink?.line && (
                    <div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>Matched Line</div>
                      <div className="font-mono">Line {selectedItem.deepLink.line}</div>
                    </div>
                  )}
                </div>

                {/* Snippet Excerpt */}
                {selectedItem.snippet && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-secondary)' }}>
                      Content Excerpt
                    </div>
                    <div
                      className="p-3 rounded-lg border text-xs whitespace-pre-wrap leading-relaxed"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-app-bg)' }}
                    >
                      <HighlightText text={selectedItem.snippet} query={effectiveQuery} />
                    </div>
                  </div>
                )}

                {/* Direct Actions */}
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenResult(selectedItem, true)}
                    className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5"
                  >
                    {selectedItem.entityType === 'file' ? <FileText className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
                    {selectedItem.entityType === 'file' ? 'Open File in Built-in Reader' : 'Open Item'}
                  </button>
                  {selectedItem.entityType === 'file' && (
                    <button
                      type="button"
                      onClick={() => void handleOpenResult(selectedItem, false)}
                      className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> Open Folder
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const link = `procurator://open/${selectedItem.module}/${selectedItem.entityType}/${selectedItem.entityId}`;
                      void navigator.clipboard?.writeText(link);
                      toast('Internal link copied', 'success');
                    }}
                    className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Link
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2 border-t flex items-center justify-between text-[11px] shrink-0"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}
        >
          <span>
            Supports <code className="font-mono">type:</code>, <code className="font-mono">priority:</code>,{' '}
            <code className="font-mono">status:</code>, <code className="font-mono">due:</code>,{' '}
            <code className="font-mono">amount:&gt;500</code>, <code className="font-mono">size:&gt;5MB</code>,{' '}
            <code className="font-mono">&quot;exact phrase&quot;</code>, <code className="font-mono">-exclude</code>
          </span>
          {response && (
            <span className="font-mono-tabular">
              {response.total} matches · {response.latencyMs}ms
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
