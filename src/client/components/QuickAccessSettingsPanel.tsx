import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Lock,
  Pause,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { PRIMARY_NAV_TABS } from '../../shared/navigationEngine';
import type {
  ModuleId,
  QuickAccessEntry,
  QuickAccessMode,
  QuickAccessPreferences,
  QuickAccessWindow,
} from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

const TRACKABLE_MODULES = PRIMARY_NAV_TABS.filter((t) => t.id !== 'home');

export const QuickAccessSettingsPanel: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    refreshQuickAccess,
    hideQuickAccessEntry,
    removeQuickAccessEntry,
    reorderPinnedQuickAccess,
    resetQuickAccessHistory,
    confirmAction,
    toast,
  } = useProcurator();

  const qaPrefs: QuickAccessPreferences = {
    mode: preferences.quickAccessPreferences?.mode || 'most_used',
    windowDays: preferences.quickAccessPreferences?.windowDays ?? 30,
    trackExactPages: preferences.quickAccessPreferences?.trackExactPages ?? true,
    paused: preferences.quickAccessPreferences?.paused ?? false,
    excludedModules: preferences.quickAccessPreferences?.excludedModules || [],
  };

  const [allEntries, setAllEntries] = useState<QuickAccessEntry[]>([]);
  const [preservePinsOnReset, setPreservePinsOnReset] = useState(true);
  const [loading, setLoading] = useState(false);

  const loadAllEntries = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.get<QuickAccessEntry[]>('/api/quick-access?all=true');
      setAllEntries(list);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllEntries();
  }, [loadAllEntries]);

  const patchQaPrefs = async (patch: Partial<QuickAccessPreferences>) => {
    await updatePreferences({
      quickAccessPreferences: {
        ...qaPrefs,
        ...patch,
      },
    });
    await loadAllEntries();
  };

  const toggleModuleInclusion = async (modId: ModuleId, included: boolean) => {
    const nextExcluded = included
      ? qaPrefs.excludedModules.filter((m) => m !== modId)
      : Array.from(new Set([...qaPrefs.excludedModules, modId]));
    await patchQaPrefs({ excludedModules: nextExcluded });
  };

  const pinnedEntries = allEntries.filter((e) => e.pinned);
  const hiddenEntries = allEntries.filter((e) => e.hidden);

  const movePin = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= pinnedEntries.length) return;
    const keys = pinnedEntries.map((e) => e.targetKey);
    const [moved] = keys.splice(index, 1);
    keys.splice(targetIdx, 0, moved);
    await reorderPinnedQuickAccess(keys);
    await loadAllEntries();
  };

  const handleUnpin = async (entry: QuickAccessEntry) => {
    await api.post<QuickAccessEntry[]>('/api/quick-access/pin', {
      targetKey: entry.targetKey,
      route: entry.route,
      moduleId: entry.moduleId,
      destType: entry.destType,
      entityId: entry.entityId,
      params: entry.params,
      label: entry.label,
      parentBreadcrumb: entry.parentBreadcrumb,
      pinned: false,
    });
    await refreshQuickAccess();
    await loadAllEntries();
    toast(`Unpinned "${entry.label}"`, 'info');
  };

  const handleRestoreHidden = async (entry: QuickAccessEntry) => {
    await hideQuickAccessEntry(entry.targetKey, false);
    await loadAllEntries();
    toast(`Restored "${entry.label}" to Quick Access`, 'info');
  };

  const handleRemoveEntry = async (entry: QuickAccessEntry) => {
    await removeQuickAccessEntry(entry.targetKey);
    await loadAllEntries();
    toast(`Removed "${entry.label}" from Quick Access`, 'info');
  };

  const handleResetHistory = async () => {
    const ok = await confirmAction({
      title: 'Clear Quick Access History?',
      message: preservePinsOnReset
        ? 'This clears visit counters and rolling history while preserving your pinned shortcuts. Your underlying notes, subjects, files, and workspace data are never modified.'
        : 'This clears all Quick Access visit history and unpins all shortcuts. Your underlying notes, subjects, files, and workspace data are never modified.',
      confirmLabel: 'Clear History',
      tone: 'danger',
    });
    if (!ok) return;
    await resetQuickAccessHistory(preservePinsOnReset);
    await loadAllEntries();
    toast(
      preservePinsOnReset ? 'Quick Access history cleared (pins preserved)' : 'Quick Access history and pins cleared',
      'success'
    );
  };

  return (
    <div className="pr-panel p-4 space-y-4 text-xs" data-testid="quick-access-settings-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--pr-border)' }}>
        <div>
          <h2 className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
            Intelligent Quick Access
          </h2>
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Automatically learns your most visited semesters, subjects, folders, notes, and workspace pages.
          </p>
        </div>
        <button
          type="button"
          onClick={() => patchQaPrefs({ paused: !qaPrefs.paused })}
          className={`pr-btn px-2.5 py-1 text-xs flex items-center gap-1.5 ${qaPrefs.paused ? 'pr-btn-accent' : ''}`}
        >
          {qaPrefs.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          {qaPrefs.paused ? 'Resume Tracking' : 'Pause Tracking'}
        </button>
      </div>

      {/* Ranking Mode & Window */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
            Ranking Mode
          </label>
          <select
            value={qaPrefs.mode}
            onChange={(e) => patchQaPrefs({ mode: e.target.value as QuickAccessMode })}
            className="pr-input w-full text-xs"
            data-testid="qa-settings-mode"
          >
            <option value="most_used">Most Used (Frequency + Recency tie-break)</option>
            <option value="recently_used">Recently Used</option>
            <option value="hybrid">Hybrid (Balanced Frequency & Recency)</option>
            <option value="pinned_only">Pinned Shortcuts Only</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
            Ranking Time Window
          </label>
          <select
            value={String(qaPrefs.windowDays)}
            onChange={(e) => {
              const v = e.target.value;
              const next: QuickAccessWindow = v === 'all' ? 'all' : (Number.parseInt(v, 10) as 7 | 30 | 90);
              void patchQaPrefs({ windowDays: next });
            }}
            className="pr-input w-full text-xs"
            data-testid="qa-settings-window"
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days (Default)</option>
            <option value="90">Last 90 days</option>
            <option value="all">All time (Lifetime total)</option>
          </select>
        </div>
      </div>

      {/* Tracking granularity */}
      <label className="flex items-center justify-between gap-3 py-2 px-3 rounded border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
        <div>
          <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
            Track exact pages, semesters, subjects &amp; folders
          </div>
          <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            When off, Quick Access groups visits at the top-level module only.
          </div>
        </div>
        <input
          type="checkbox"
          checked={qaPrefs.trackExactPages}
          onChange={(e) => patchQaPrefs({ trackExactPages: e.target.checked })}
        />
      </label>

      {/* Per-module visibility & permanent Safe Notes lock */}
      <div className="space-y-2">
        <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
          Tracked Modules
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
          {TRACKABLE_MODULES.map((tab) => {
            const included = !qaPrefs.excludedModules.includes(tab.id);
            return (
              <label
                key={tab.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border cursor-pointer"
                style={{ borderColor: 'var(--pr-border)' }}
              >
                <span className="truncate">{tab.label}</span>
                <input
                  type="checkbox"
                  checked={included}
                  onChange={(e) => toggleModuleInclusion(tab.id, e.target.checked)}
                />
              </label>
            );
          })}
          <div
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border opacity-75"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            title="Safe Notes is permanently excluded from Quick Access for vault privacy."
          >
            <span className="flex items-center gap-1.5 truncate">
              <Lock className="w-3 h-3 shrink-0" style={{ color: 'var(--pr-warning)' }} />
              <span>Safe Notes</span>
            </span>
            <span className="text-[10px] font-medium shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
              Always Blocked
            </span>
          </div>
        </div>
      </div>

      {/* Pinned Shortcuts Reorder */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="font-medium flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
            <Pin className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
            Pinned Shortcuts ({pinnedEntries.length})
          </div>
          {loading && (
            <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Refreshing...
            </span>
          )}
        </div>
        {pinnedEntries.length === 0 ? (
          <p className="text-[11px] py-2" style={{ color: 'var(--pr-text-secondary)' }}>
            No pinned shortcuts yet. Use the Pin button in the navigation toolbar or right-click any Quick Access item to pin it.
          </p>
        ) : (
          <div className="space-y-1">
            {pinnedEntries.map((entry, idx) => (
              <div
                key={entry.targetKey}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">
                    {entry.label}
                    {entry.availability !== 'active' && (
                      <span className="ml-1.5 text-[10px] italic" style={{ color: 'var(--pr-warning)' }}>
                        ({entry.availability})
                      </span>
                    )}
                  </div>
                  {entry.parentBreadcrumb && (
                    <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                      {entry.parentBreadcrumb}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => movePin(idx, -1)}
                    disabled={idx === 0}
                    className="pr-icon-btn p-1 disabled:opacity-30"
                    title="Move up"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => movePin(idx, 1)}
                    disabled={idx === pinnedEntries.length - 1}
                    className="pr-icon-btn p-1 disabled:opacity-30"
                    title="Move down"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUnpin(entry)}
                    className="pr-icon-btn p-1"
                    title="Unpin"
                  >
                    <PinOff className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Hidden Items */}
      {hiddenEntries.length > 0 && (
        <div className="space-y-2">
          <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
            Hidden Shortcuts ({hiddenEntries.length})
          </div>
          <div className="space-y-1">
            {hiddenEntries.map((entry) => (
              <div
                key={entry.targetKey}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border"
                style={{ borderColor: 'var(--pr-border)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{entry.label}</div>
                  {entry.parentBreadcrumb && (
                    <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                      {entry.parentBreadcrumb}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRestoreHidden(entry)}
                    className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3" /> Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveEntry(entry)}
                    className="pr-icon-btn p-1"
                    title="Remove permanently from Quick Access history"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clear History */}
      <div
        className="pt-3 border-t flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--pr-border)' }}
      >
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={preservePinsOnReset}
            onChange={(e) => setPreservePinsOnReset(e.target.checked)}
          />
          <span style={{ color: 'var(--pr-text-secondary)' }}>Preserve pinned shortcuts when clearing history</span>
        </label>
        <button
          type="button"
          onClick={handleResetHistory}
          className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
          style={{ color: 'var(--pr-error)' }}
          data-testid="qa-reset-history-btn"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Clear Quick Access History
        </button>
      </div>
    </div>
  );
};
