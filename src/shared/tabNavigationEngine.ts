import type { AppPreferences, ModuleId } from './types';
import {
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  scrubSensitiveNavHistory,
  type NavHistoryState,
  type NavLocation,
} from './navigationEngine';
import type { ClosedTabItem, TabItem } from './tabTypes';

/**
 * Synchronize the currently selected tab's metadata (`moduleId`, `location`, `title`)
 * against the canonical `currentLocation` from `navHistory`.
 *
 * - Never creates or removes tabs.
 * - Preserves custom user-renamed titles when the destination (`key` and `label`) has not changed.
 * - Updates title, moduleId, and location whenever the active tab navigates, traverses Back/Forward,
 *   restores its startup workspace route, or gets scrubbed on App/Vault Lock.
 */
export function syncTabsWithActiveLocation(
  tabs: TabItem[],
  activeTabId: string,
  currentLocation: NavLocation,
  moduleLabels: Record<ModuleId, string>
): TabItem[] {
  const tab = tabs.find((item) => item.id === activeTabId);
  if (!tab || (tab.location === currentLocation && tab.moduleId === currentLocation.moduleId)) {
    return tabs;
  }
  const destinationChanged =
    tab.location.key !== currentLocation.key || tab.location.label !== currentLocation.label;
  const fallbackTitle = currentLocation.label || moduleLabels[currentLocation.moduleId] || 'Home';
  return tabs.map((item) =>
    item.id === activeTabId
      ? {
          ...item,
          moduleId: currentLocation.moduleId,
          location: currentLocation,
          title: destinationChanged ? fallbackTitle : item.title,
        }
      : item
  );
}

/**
 * Resolve the initial module on startup/workspace restore.
 */
export function resolveStartupWorkspaceModule(
  prefs: Pick<AppPreferences, 'restoreLastWorkspace' | 'lastVisitedRoute' | 'startupPage'> | null | undefined,
  moduleLabels: Record<ModuleId, string>,
  skipRestoreOnce: boolean
): ModuleId {
  if (skipRestoreOnce || !prefs) return 'home';
  if (prefs.restoreLastWorkspace && prefs.lastVisitedRoute && prefs.lastVisitedRoute in moduleLabels) {
    return prefs.lastVisitedRoute as ModuleId;
  }
  if (prefs.startupPage && prefs.startupPage in moduleLabels) {
    return prefs.startupPage;
  }
  return 'home';
}

/**
 * Scrub sensitive (Safe Notes Vault) entries across all tabs and their per-tab histories.
 * Returns updated tab list and a new map of scrubbed histories.
 */
export function scrubAllTabsSensitiveHistory(
  tabs: TabItem[],
  histories: Map<string, NavHistoryState>,
  moduleLabels: Record<ModuleId, string>
): { tabs: TabItem[]; histories: Map<string, NavHistoryState> } {
  const nextHistories = new Map<string, NavHistoryState>();
  for (const [tabId, hist] of histories.entries()) {
    nextHistories.set(tabId, scrubSensitiveNavHistory(hist));
  }

  let changed = false;
  const nextTabs = tabs.map((tab) => {
    const scrubbedHist = nextHistories.get(tab.id);
    if (!scrubbedHist) {
      if (!tab.location.sensitive) return tab;
      const fallback = createLocation('home', { label: moduleLabels.home || 'Home' });
      nextHistories.set(tab.id, createInitialNavState(fallback));
      changed = true;
      return {
        ...tab,
        moduleId: fallback.moduleId,
        location: fallback,
        title: fallback.label || moduleLabels.home || 'Home',
      };
    }
    const scrubbedLoc = getCurrentLocation(scrubbedHist);
    if (!tab.location.sensitive && tab.location.key === scrubbedLoc.key) {
      return tab;
    }
    changed = true;
    return {
      ...tab,
      moduleId: scrubbedLoc.moduleId,
      location: scrubbedLoc,
      title: scrubbedLoc.label || moduleLabels[scrubbedLoc.moduleId] || 'Home',
    };
  });

  return {
    tabs: changed ? nextTabs : tabs,
    histories: nextHistories,
  };
}

/**
 * Build a closed-tab snapshot that retains its independent navigation history
 * so `reopenClosedTab` (Ctrl+Shift+T) restores the tab AND its Back/Forward stack.
 */
export function buildClosedTabSnapshot(
  tab: TabItem,
  history: NavHistoryState | undefined
): ClosedTabItem {
  return {
    ...tab,
    hasUnsavedChanges: false,
    history: history ? { entries: [...history.entries], index: history.index } : createInitialNavState(tab.location),
  };
}

/**
 * Restore a closed tab snapshot into a newly activated TabItem + its preserved NavHistoryState.
 */
export function restoreClosedTabSnapshot(
  snapshot: ClosedTabItem,
  newTabId: string,
  nowMs: number = Date.now()
): { tab: TabItem; history: NavHistoryState } {
  const history =
    snapshot.history && snapshot.history.entries.length > 0
      ? { entries: [...snapshot.history.entries], index: Math.min(Math.max(0, snapshot.history.index), snapshot.history.entries.length - 1) }
      : createInitialNavState(snapshot.location);
  const loc = getCurrentLocation(history);
  const { history: _omit, ...baseTab } = snapshot;
  const tab: TabItem = {
    ...baseTab,
    id: newTabId,
    moduleId: loc.moduleId,
    location: loc,
    isSuspended: false,
    hasUnsavedChanges: false,
    lastActiveAt: nowMs,
  };
  return { tab, history };
}

export const MAX_LIVE_BACKGROUND_TABS = 3;

/**
 * Enforce an LRU live-DOM budget for background tabs so opening many tabs never causes
 * runaway RAM/CPU usage or background network storms:
 * - The active tab is never suspended.
 * - Any tab with unsaved changes (`hasUnsavedChanges === true`) is never suspended.
 * - Up to `maxLiveBackgroundTabs` most-recently-used inactive tabs stay mounted for instant switching.
 * - Older inactive clean tabs are marked `isSuspended: true` while preserving their full
 *   `location`, `title`, `moduleId`, and independent Back/Forward history.
 */
export function applyBackgroundTabSuspension(
  tabs: TabItem[],
  activeTabId: string,
  maxLiveBackgroundTabs: number = MAX_LIVE_BACKGROUND_TABS
): TabItem[] {
  const budget = Math.max(0, maxLiveBackgroundTabs);
  const eligibleBackground = tabs
    .filter((t) => t.id !== activeTabId && !t.hasUnsavedChanges)
    .sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0));

  const keepLiveIds = new Set<string>([activeTabId]);
  for (const t of tabs) {
    if (t.hasUnsavedChanges) {
      keepLiveIds.add(t.id);
    }
  }
  for (let i = 0; i < Math.min(budget, eligibleBackground.length); i++) {
    keepLiveIds.add(eligibleBackground[i].id);
  }

  let changed = false;
  const next = tabs.map((t) => {
    const shouldSuspend = !keepLiveIds.has(t.id);
    if (Boolean(t.isSuspended) === shouldSuspend) return t;
    changed = true;
    return { ...t, isSuspended: shouldSuspend };
  });

  return changed ? next : tabs;
}

