import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Keyboard, RefreshCw, RotateCcw, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  SHORTCUT_CATEGORY_LABELS,
  detectShortcutConflicts,
  formatShortcutDisplay,
  isSafeShortcutCombo,
  normalizeKeyboardEventCombo,
  resolveShortcuts,
} from '../../shared/shortcuts';
import type { KeyboardShortcutCategory, KeyboardShortcutOverride, SearchPreferences, ShortcutId } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

const CATEGORY_ORDER: KeyboardShortcutCategory[] = ['global', 'navigation', 'explorer', 'editing'];

export const KeyboardShortcutsSettingsPanel: React.FC = () => {
  const { preferences, updatePreferences, confirmAction, toast } = useProcurator();
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | KeyboardShortcutCategory>('all');
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [saving, setSaving] = useState(false);
  const [searchStatus, setSearchStatus] = useState<{ totalDocuments: number; lastRebuild?: { durationMs?: number; rebuiltAt?: string } | null } | null>(null);
  const [rebuildingSearch, setRebuildingSearch] = useState(false);

  const searchPrefs: SearchPreferences = preferences.searchPreferences || {
    clearOnClose: true,
    clearOnNavigation: true,
    historyEnabled: true,
    privateMode: false,
    fuzzyEnabled: true,
    documentContentIndexing: true,
  };

  useEffect(() => {
    api
      .get<{ totalDocuments: number; lastRebuild?: { durationMs?: number; rebuiltAt?: string } | null }>('/api/search/status')
      .then((s) => setSearchStatus(s))
      .catch(() => {});
  }, []);

  const updateSearchPref = (patch: Partial<SearchPreferences>) => {
    void updatePreferences({
      searchPreferences: {
        ...searchPrefs,
        ...patch,
      },
    });
  };

  const masterEnabled = preferences.keyboardShortcutsEnabled !== false;
  const resolved = useMemo(() => resolveShortcuts(preferences), [preferences]);
  const conflicts = useMemo(() => detectShortcutConflicts(resolved), [resolved]);

  const modifiedCount = useMemo(() => resolved.filter((s) => s.isModified).length, [resolved]);

  const patchShortcutOverride = async (id: ShortcutId, patch: Partial<KeyboardShortcutOverride> | null) => {
    setSaving(true);
    try {
      const current = { ...(preferences.keyboardShortcuts || {}) };
      if (patch === null) {
        delete current[id];
      } else {
        current[id] = { ...(current[id] || {}), ...patch };
      }
      await updatePreferences({ keyboardShortcuts: current });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!recordingId) return;

    const handleRecordKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        setRecordingId(null);
        return;
      }

      const combo = normalizeKeyboardEventCombo(e);
      if (!combo) return;

      if (!isSafeShortcutCombo(combo)) {
        toast(
          'Plain Space or single letters cannot be used as shortcuts because they interfere with typing. Combine with Ctrl or Alt (e.g. Ctrl+Shift+Space).',
          'warning'
        );
        return;
      }

      const targetId = recordingId;
      setRecordingId(null);
      void patchShortcutOverride(targetId, { combo, enabled: true }).then(() => {
        toast(`Shortcut updated to ${formatShortcutDisplay(combo)}`, 'success');
      });
    };

    window.addEventListener('keydown', handleRecordKeyDown, true);
    return () => window.removeEventListener('keydown', handleRecordKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingId, preferences.keyboardShortcuts]);

  const handleResetAll = async () => {
    if (modifiedCount === 0 && masterEnabled) return;
    const confirmed = await confirmAction({
      title: 'Reset All Keyboard Shortcuts?',
      message: `Restore all ${resolved.length} keyboard shortcuts (${modifiedCount} customized) back to Procurator defaults and re-enable global shortcuts?`,
      confirmLabel: 'Reset All Defaults',
      cancelLabel: 'Keep Customizations',
      tone: 'warning',
    });
    if (!confirmed) return;
    setSaving(true);
    try {
      await updatePreferences({
        keyboardShortcutsEnabled: true,
        keyboardShortcuts: {},
      });
      toast('All keyboard shortcuts reset to defaults', 'success');
    } finally {
      setSaving(false);
    }
  };

  const filteredByCategory = useMemo(() => {
    const q = search.trim().toLowerCase();
    const groups: Record<KeyboardShortcutCategory, typeof resolved> = {
      global: [],
      navigation: [],
      explorer: [],
      editing: [],
    };
    for (const item of resolved) {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) continue;
      if (q) {
        const hay = `${item.label} ${item.description} ${item.combo} ${formatShortcutDisplay(item.combo)}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      groups[item.category].push(item);
    }
    return groups;
  }, [resolved, search, selectedCategory]);

  const visibleCount = Object.values(filteredByCategory).reduce((sum, list) => sum + list.length, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
            <Keyboard className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
            Keyboard Shortcuts
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Click any key binding to customize it, disable individual shortcuts, or reset to defaults. Changes save automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleResetAll()}
          disabled={saving || (modifiedCount === 0 && masterEnabled)}
          className="pr-btn text-xs flex items-center gap-1.5 disabled:opacity-45"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset All to Defaults
        </button>
      </div>

      {/* Master Enable Switch & Search/Filter Controls */}
      <div className="pr-panel p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Enable Keyboard Shortcuts Workspace-Wide
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              Turn off to suspend custom and global hotkeys while keeping standard text-input editing unaffected.
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={masterEnabled}
              onChange={(e) => void updatePreferences({ keyboardShortcutsEnabled: e.target.checked })}
            />
            <span className="font-medium">{masterEnabled ? 'Enabled' : 'Disabled'}</span>
          </label>
        </div>

        <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--pr-border)' }}>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action or key combination (e.g. Ctrl+K, Delete, Search)..."
              className="pr-input w-full pl-8 pr-7 py-1.5 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 opacity-60 hover:opacity-100 cursor-pointer"
                aria-label="Clear filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer border ${
                selectedCategory === 'all' ? 'font-semibold' : ''
              }`}
              style={{
                borderColor: selectedCategory === 'all' ? 'var(--pr-accent)' : 'var(--pr-border)',
                backgroundColor: selectedCategory === 'all' ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                color: selectedCategory === 'all' ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
              }}
            >
              All ({resolved.length})
            </button>
            {CATEGORY_ORDER.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 rounded text-xs cursor-pointer border ${
                  selectedCategory === cat ? 'font-semibold' : ''
                }`}
                style={{
                  borderColor: selectedCategory === cat ? 'var(--pr-accent)' : 'var(--pr-border)',
                  backgroundColor: selectedCategory === cat ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                  color: selectedCategory === cat ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
                }}
              >
                {SHORTCUT_CATEGORY_LABELS[cat].split(' ')[0]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Conflict Alert Banner */}
      {conflicts.size > 0 && (
        <div
          className="rounded-lg border p-3 text-xs flex items-start gap-2.5"
          style={{
            borderColor: 'var(--pr-warning)',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            color: 'var(--pr-text-primary)',
          }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--pr-warning)' }} />
          <div className="space-y-1">
            <div className="font-semibold" style={{ color: 'var(--pr-warning)' }}>
              {conflicts.size} Duplicate Key Binding Conflict{conflicts.size === 1 ? '' : 's'} Detected
            </div>
            <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              {Array.from(conflicts.entries()).map(([comboKey, ids]) => {
                const labels = ids
                  .map((id) => resolved.find((s) => s.id === id)?.label || id)
                  .join(' & ');
                return (
                  <div key={comboKey}>
                    <strong>{formatShortcutDisplay(comboKey)}</strong> is assigned to both {labels}.
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Hardware Mouse Hint */}
      <div
        className="rounded-lg border px-3.5 py-2.5 text-[11px] flex items-center justify-between gap-2"
        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
      >
        <span>Hardware mouse side buttons (Back / Forward) automatically map to Navigate Back &amp; Forward history.</span>
        <span className="font-mono-tabular shrink-0">{modifiedCount} customized</span>
      </div>

      {/* Categorized Shortcut Tables */}
      {visibleCount === 0 ? (
        <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
          No keyboard shortcuts match your filter.
        </div>
      ) : (
        CATEGORY_ORDER.map((cat) => {
          const items = filteredByCategory[cat];
          if (items.length === 0) return null;
          return (
            <div key={cat} className="pr-panel overflow-hidden text-xs">
              <div
                className="px-4 py-2 border-b font-semibold flex items-center justify-between"
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  color: 'var(--pr-heading)',
                }}
              >
                <span>{SHORTCUT_CATEGORY_LABELS[cat]}</span>
                <span className="text-[10px] font-normal" style={{ color: 'var(--pr-text-secondary)' }}>
                  {items.length} binding{items.length === 1 ? '' : 's'}
                </span>
              </div>

              {items.map((item) => {
                const isRecording = recordingId === item.id;
                const conflictIds = item.enabled ? conflicts.get(item.combo.toLowerCase()) : undefined;
                const hasConflict = Boolean(conflictIds && conflictIds.length > 1);
                const conflictWithNames = hasConflict
                  ? conflictIds!
                      .filter((id) => id !== item.id)
                      .map((id) => resolved.find((s) => s.id === id)?.label || id)
                      .join(', ')
                  : '';

                return (
                  <div
                    key={item.id}
                    className={`px-4 py-3 border-b last:border-b-0 flex flex-wrap items-center justify-between gap-3 transition-opacity ${
                      !masterEnabled || !item.enabled ? 'opacity-60' : ''
                    }`}
                    style={{ borderColor: 'var(--pr-border)' }}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                          {item.label}
                        </span>
                        {item.isModified && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded border"
                            style={{
                              borderColor: 'var(--pr-accent-border)',
                              backgroundColor: 'var(--pr-accent-subtle-bg)',
                              color: 'var(--pr-accent)',
                            }}
                          >
                            Modified
                          </span>
                        )}
                        {hasConflict && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded border flex items-center gap-1"
                            style={{
                              borderColor: 'var(--pr-warning)',
                              color: 'var(--pr-warning)',
                            }}
                            title={`Conflicts with: ${conflictWithNames}`}
                          >
                            <AlertTriangle className="w-3 h-3" />
                            Conflict with {conflictWithNames}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {item.description}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label className="flex items-center gap-1 text-[11px] cursor-pointer select-none" title="Enable/disable this shortcut">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          disabled={!masterEnabled || saving}
                          onChange={(e) => void patchShortcutOverride(item.id, { enabled: e.target.checked })}
                        />
                        <span className="hidden sm:inline" style={{ color: 'var(--pr-text-secondary)' }}>
                          {item.enabled ? 'On' : 'Off'}
                        </span>
                      </label>

                      <button
                        type="button"
                        disabled={!masterEnabled || saving}
                        onClick={() => setRecordingId(isRecording ? null : item.id)}
                        className="px-2.5 py-1 rounded border font-mono text-[11px] min-w-[130px] text-center cursor-pointer transition-colors disabled:opacity-50"
                        style={{
                          borderColor: isRecording
                            ? 'var(--pr-accent)'
                            : hasConflict
                            ? 'var(--pr-warning)'
                            : 'var(--pr-border)',
                          backgroundColor: isRecording ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
                          color: isRecording ? 'var(--pr-accent)' : 'var(--pr-heading)',
                        }}
                        title="Click and press your desired key combination (Esc to cancel)"
                      >
                        {isRecording ? 'Press keys... (Esc)' : formatShortcutDisplay(item.combo)}
                      </button>

                      <button
                        type="button"
                        disabled={!item.isModified || saving}
                        onClick={() => void patchShortcutOverride(item.id, null)}
                        className="p-1.5 rounded border hover:bg-[var(--pr-button-hover)] disabled:opacity-30 cursor-pointer"
                        style={{ borderColor: 'var(--pr-border)' }}
                        title={`Reset "${item.label}" to ${formatShortcutDisplay(item.defaultCombo)}`}
                        aria-label={`Reset ${item.label} to default`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })
      )}

      {/* Keyboard Confirmations & Global Search Preferences */}
      <div className="pr-panel p-4 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--pr-border)' }}>
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <ShieldCheck className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
              Confirmation Safety &amp; Global Search Engine
            </h2>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              Configure Enter-key behavior on delete prompts, search privacy/history, typo tolerance, and FTS5 document indexing.
            </p>
          </div>
          {searchStatus && (
            <span className="text-[11px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
              {searchStatus.totalDocuments} indexed records
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.confirmEnterForReversibleDelete !== false}
              onChange={(e) => void updatePreferences({ confirmEnterForReversibleDelete: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Allow Enter to confirm reversible Recycle Bin moves
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Permanent destructive deletions always focus Cancel by default for safety.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={searchPrefs.clearOnClose !== false}
              onChange={(e) => updateSearchPref({ clearOnClose: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Clear search query when closing Ctrl+K
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Ensures reopening search starts fresh without retaining stale previous terms.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={searchPrefs.clearOnNavigation !== false}
              onChange={(e) => updateSearchPref({ clearOnNavigation: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Clear search query after opening a result
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Keeps explicit Back-to-Search restoration unaffected.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={searchPrefs.fuzzyEnabled !== false}
              onChange={(e) => updateSearchPref({ fuzzyEnabled: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Enable typo-tolerant fuzzy matching
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Matches minor spelling mistakes automatically across workspace items.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={searchPrefs.documentContentIndexing !== false}
              onChange={(e) => updateSearchPref({ documentContentIndexing: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Index uploaded text/markdown/code file contents
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Bounded local text extraction up to 15 MB per file (Safe Notes Vault always excluded).
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={searchPrefs.historyEnabled !== false && !searchPrefs.privateMode}
              disabled={Boolean(searchPrefs.privateMode)}
              onChange={(e) => updateSearchPref({ historyEnabled: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Save recent search queries locally
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Disable or enable Private Search Mode below to stop recording history.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(searchPrefs.privateMode)}
              onChange={(e) => updateSearchPref({ privateMode: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium block" style={{ color: 'var(--pr-text-primary)' }}>
                Private Search Mode (no query history)
              </span>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Hides recent queries and avoids saving any search history entries.
              </span>
            </span>
          </label>
        </div>

        <div className="pt-2 border-t flex flex-wrap items-center gap-2" style={{ borderColor: 'var(--pr-border)' }}>
          <button
            type="button"
            disabled={rebuildingSearch}
            onClick={() => {
              setRebuildingSearch(true);
              api
                .post<{ indexedCount: number; durationMs: number; status: { totalDocuments: number; lastRebuild?: { durationMs?: number; rebuiltAt?: string } | null } }>('/api/search/rebuild', {
                  includeDocumentContent: searchPrefs.documentContentIndexing !== false,
                })
                .then((res) => {
                  setSearchStatus(res.status);
                  toast(`Rebuilt search index (${res.indexedCount} items in ${res.durationMs}ms)`, 'success');
                })
                .catch((err) => toast(err instanceof Error ? err.message : 'Rebuild failed', 'error'))
                .finally(() => setRebuildingSearch(false));
            }}
            className="pr-btn text-xs flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rebuildingSearch ? 'animate-spin' : ''}`} />
            Rebuild Search Index
          </button>

          <button
            type="button"
            onClick={() => {
              api
                .del('/api/search/history')
                .then(() => toast('Search history cleared', 'success'))
                .catch((err) => toast(err instanceof Error ? err.message : 'Failed to clear history', 'error'));
            }}
            className="pr-btn text-xs flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Search History
          </button>
        </div>
      </div>
    </div>
  );
};
