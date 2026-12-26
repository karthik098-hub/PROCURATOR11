import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ModuleId } from '../src/shared/types';
import {
  canNavigateBack,
  canNavigateForward,
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  navigateBackState,
  navigateForwardState,
  pushNavLocation,
  updateCurrentNavLocation,
  type NavHistoryState,
} from '../src/shared/navigationEngine';
import {
  buildClosedTabSnapshot,
  resolveStartupWorkspaceModule,
  restoreClosedTabSnapshot,
  scrubAllTabsSensitiveHistory,
  syncTabsWithActiveLocation,
} from '../src/shared/tabNavigationEngine';
import type { TabItem } from '../src/shared/tabTypes';

const MODULE_LABELS: Record<ModuleId, string> = {
  home: 'Home',
  planner: 'Planner',
  reminders: 'Reminders',
  notes: 'Notes',
  bloc: 'Bloc',
  'study-hub': 'Academics',
  projects: 'Projects',
  'future-plans': 'Future Plans',
  resources: 'Resources',
  'tools-components': 'Tools & Components',
  'study-log': 'Activity Log',
  'money-manager': 'Money Manager',
  'other-skills': 'Other Skills',
  'revision-review': 'Revision & Review',
  progress: 'Progress',
  settings: 'Settings',
};

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    failed += 1;
  }
}

function makeTab(id: string, moduleId: ModuleId, opts?: { title?: string; isPinned?: boolean }): TabItem {
  const loc = createLocation(moduleId, { label: MODULE_LABELS[moduleId] });
  return {
    id,
    title: opts?.title || MODULE_LABELS[moduleId],
    moduleId,
    location: loc,
    isPinned: Boolean(opts?.isPinned),
    isSuspended: false,
    lastActiveAt: 1000,
  };
}

console.log('=== Procurator Active-Tab Navigation, History & Workspace Restore Suite ===');

test('TAB-01: Single tab navigation Academics -> Projects -> Notes -> Settings keeps 1 tab and updates title + content', () => {
  let tabs: TabItem[] = [makeTab('tab-1', 'home', { isPinned: true })];
  let history: NavHistoryState = createInitialNavState(tabs[0].location);

  const steps: Array<{ mod: ModuleId; expectedTitle: string }> = [
    { mod: 'study-hub', expectedTitle: 'Academics' },
    { mod: 'projects', expectedTitle: 'Projects' },
    { mod: 'notes', expectedTitle: 'Notes' },
    { mod: 'settings', expectedTitle: 'Settings' },
  ];

  for (const step of steps) {
    const loc = createLocation(step.mod, { label: MODULE_LABELS[step.mod] });
    history = pushNavLocation(history, loc);
    tabs = syncTabsWithActiveLocation(tabs, 'tab-1', getCurrentLocation(history), MODULE_LABELS);

    assert.equal(tabs.length, 1, 'normal module navigation must never create another tab');
    assert.equal(tabs[0].moduleId, step.mod);
    assert.equal(tabs[0].title, step.expectedTitle);
    assert.equal(tabs[0].location.key, loc.key);
  }
});

test('TAB-02: Two tabs maintain independent navigation histories and only mutate the selected tab', () => {
  const tab1 = makeTab('tab-1', 'home', { isPinned: true });
  const tab2 = makeTab('tab-2', 'projects');
  let tabs: TabItem[] = [tab1, tab2];

  const histories = new Map<string, NavHistoryState>([
    ['tab-1', createInitialNavState(tab1.location)],
    ['tab-2', createInitialNavState(tab2.location)],
  ]);

  // Navigate Tab 1 -> Academics
  let activeTabId = 'tab-1';
  let navHistory = pushNavLocation(histories.get('tab-1')!, createLocation('study-hub', { label: 'Academics' }));
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);

  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].moduleId, 'study-hub');
  assert.equal(tabs[0].title, 'Academics');
  assert.equal(tabs[1].moduleId, 'projects');
  assert.equal(tabs[1].title, 'Projects');

  // Switch to Tab 2 and navigate Projects -> Notes -> Settings
  activeTabId = 'tab-2';
  navHistory = histories.get('tab-2')!;
  navHistory = pushNavLocation(navHistory, createLocation('notes', { label: 'Notes' }));
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);

  navHistory = pushNavLocation(navHistory, createLocation('settings', { label: 'Settings' }));
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);

  // Tab 1 must still be at Academics with its own 2-entry history [Home, Academics]
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].moduleId, 'study-hub');
  assert.equal(tabs[0].title, 'Academics');
  assert.equal(histories.get('tab-1')!.entries.map((e) => e.moduleId).join(','), 'home,study-hub');

  // Tab 2 must be at Settings with its own 3-entry history [Projects, Notes, Settings]
  assert.equal(tabs[1].moduleId, 'settings');
  assert.equal(tabs[1].title, 'Settings');
  assert.equal(histories.get('tab-2')!.entries.map((e) => e.moduleId).join(','), 'projects,notes,settings');

  // Back/Forward on Tab 2 updates Tab 2 title & module without touching Tab 1
  assert.equal(canNavigateBack(navHistory), true);
  navHistory = navigateBackState(navHistory);
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);
  assert.equal(tabs[1].moduleId, 'notes');
  assert.equal(tabs[1].title, 'Notes');
  assert.equal(tabs[0].moduleId, 'study-hub');

  assert.equal(canNavigateForward(navHistory), true);
  navHistory = navigateForwardState(navHistory);
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);
  assert.equal(tabs[1].moduleId, 'settings');
  assert.equal(tabs[1].title, 'Settings');

  // Switching back to Tab 1 restores Tab 1's Back capability (Academics -> Home)
  activeTabId = 'tab-1';
  navHistory = histories.get('tab-1')!;
  assert.equal(canNavigateBack(navHistory), true);
  assert.equal(canNavigateForward(navHistory), false);
  navHistory = navigateBackState(navHistory);
  histories.set(activeTabId, navHistory);
  tabs = syncTabsWithActiveLocation(tabs, activeTabId, getCurrentLocation(navHistory), MODULE_LABELS);
  assert.equal(tabs[0].moduleId, 'home');
  assert.equal(tabs[0].title, 'Home');
  assert.equal(tabs[1].moduleId, 'settings');
});

test('TAB-03: Custom renamed tab title is preserved on in-place updates and replaced on destination change', () => {
  const tab1 = makeTab('tab-1', 'study-hub', { title: 'Control Systems Desk' });
  let tabs = [tab1];
  let history = createInitialNavState(tab1.location);

  // In-place scroll/breadcrumb patch (same destination key & label) preserves custom title
  history = updateCurrentNavLocation(history, { scrollTop: 320 });
  tabs = syncTabsWithActiveLocation(tabs, 'tab-1', getCurrentLocation(history), MODULE_LABELS);
  assert.equal(tabs[0].title, 'Control Systems Desk');

  // Navigating to a different module updates both moduleId and title
  history = pushNavLocation(history, createLocation('projects', { label: 'Projects' }));
  tabs = syncTabsWithActiveLocation(tabs, 'tab-1', getCurrentLocation(history), MODULE_LABELS);
  assert.equal(tabs[0].moduleId, 'projects');
  assert.equal(tabs[0].title, 'Projects');
});

test('TAB-04: Closing and reopening a tab restores its active location and full Back/Forward history', () => {
  const tab2 = makeTab('tab-2', 'projects');
  let hist2 = createInitialNavState(tab2.location);
  hist2 = pushNavLocation(hist2, createLocation('notes', { label: 'Notes' }));
  hist2 = pushNavLocation(hist2, createLocation('planner', { label: 'Planner' }));
  hist2 = navigateBackState(hist2); // currently at Notes with Back=Projects, Forward=Planner

  const syncedTab2 = syncTabsWithActiveLocation([tab2], 'tab-2', getCurrentLocation(hist2), MODULE_LABELS)[0];
  const snapshot = buildClosedTabSnapshot(syncedTab2, hist2);
  const { tab: reopened, history: reopenedHist } = restoreClosedTabSnapshot(snapshot, 'tab-reopened-1', 2000);

  assert.equal(reopened.id, 'tab-reopened-1');
  assert.equal(reopened.moduleId, 'notes');
  assert.equal(reopened.title, 'Notes');
  assert.equal(canNavigateBack(reopenedHist), true);
  assert.equal(canNavigateForward(reopenedHist), true);
  assert.equal(getCurrentLocation(navigateBackState(reopenedHist)).moduleId, 'projects');
  assert.equal(getCurrentLocation(navigateForwardState(reopenedHist)).moduleId, 'planner');
});

test('TAB-05: Startup workspace restoration resolves lastVisitedRoute, startupPage, and skipRestoreOnce and syncs tab 1', () => {
  assert.equal(
    resolveStartupWorkspaceModule(
      { restoreLastWorkspace: true, lastVisitedRoute: 'projects', startupPage: 'home' },
      MODULE_LABELS,
      false
    ),
    'projects'
  );
  assert.equal(
    resolveStartupWorkspaceModule(
      { restoreLastWorkspace: false, lastVisitedRoute: 'projects', startupPage: 'planner' },
      MODULE_LABELS,
      false
    ),
    'planner'
  );
  assert.equal(
    resolveStartupWorkspaceModule(
      { restoreLastWorkspace: true, lastVisitedRoute: 'projects', startupPage: 'planner' },
      MODULE_LABELS,
      true
    ),
    'home'
  );

  // Syncing startup restored route into initial tab-1 updates both title and module without creating a second tab
  const initialTabs = [makeTab('tab-1', 'home', { isPinned: true })];
  const restoredMod = resolveStartupWorkspaceModule(
    { restoreLastWorkspace: true, lastVisitedRoute: 'projects', startupPage: 'home' },
    MODULE_LABELS,
    false
  );
  const restoredHist = createInitialNavState(createLocation(restoredMod, { label: MODULE_LABELS[restoredMod] }));
  const synced = syncTabsWithActiveLocation(initialTabs, 'tab-1', getCurrentLocation(restoredHist), MODULE_LABELS);

  assert.equal(synced.length, 1);
  assert.equal(synced[0].moduleId, 'projects');
  assert.equal(synced[0].title, 'Projects');
});

test('TAB-06: App Lock / Vault Lock scrubs sensitive Safe Notes routes across active AND background tabs', () => {
  const safeLoc = createLocation('notes', { label: 'Top Secret Note', sensitive: true });
  const tab1: TabItem = {
    id: 'tab-1',
    title: 'Safe Notes',
    moduleId: 'notes',
    location: safeLoc,
    isPinned: false,
    isSuspended: false,
    lastActiveAt: 1000,
  };
  const tab2 = makeTab('tab-2', 'projects');

  let hist1 = createInitialNavState(createLocation('home', { label: 'Home' }));
  hist1 = pushNavLocation(hist1, safeLoc);
  const hist2 = createInitialNavState(tab2.location);

  const histories = new Map<string, NavHistoryState>([
    ['tab-1', hist1],
    ['tab-2', hist2],
  ]);

  const { tabs: scrubbedTabs, histories: scrubbedHistories } = scrubAllTabsSensitiveHistory(
    [tab1, tab2],
    histories,
    MODULE_LABELS
  );

  assert.equal(scrubbedTabs[0].location.sensitive, false);
  assert.equal(scrubbedTabs[0].moduleId, 'home');
  assert.equal(scrubbedTabs[0].title, 'Home');
  assert.equal(
    scrubbedHistories.get('tab-1')!.entries.some((e) => e.sensitive),
    false,
    'background tab history must have zero sensitive entries after lock scrub'
  );
  assert.equal(scrubbedTabs[1].moduleId, 'projects');
});

test('TAB-07: Static architecture verification of PR #1 invariants in App.tsx and ProcuratorContext.tsx', () => {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const ctxSrc = fs.readFileSync(path.resolve('src/client/context/ProcuratorContext.tsx'), 'utf8');

  // ActiveModuleView must call useProcurator() once at the top (never after if (startupFailure))
  const startupFailureIdx = appSrc.indexOf('if (startupFailure)');
  const secondUseProcIdx = appSrc.indexOf('useProcurator()', appSrc.indexOf('const ActiveModuleView'));
  const thirdUseProcIdx = appSrc.indexOf('useProcurator()', secondUseProcIdx + 1);
  assert.ok(startupFailureIdx > 0 && secondUseProcIdx > 0 && secondUseProcIdx < startupFailureIdx);
  assert.equal(thirdUseProcIdx, -1, 'ActiveModuleView must not call useProcurator() conditionally after early returns');

  // Active tab renders from authoritative activeModule and wraps each tab in TabScopeProvider
  assert.ok(appSrc.includes('const effectiveModuleId = tab.id === activeTabId ? activeModule : tab.moduleId;'));
  assert.ok(appSrc.includes('<TabScopeProvider key={tab.id} tabId={tab.id}>'));

  // ProcuratorContext syncs active tab on navHistory/currentLocation changes and wires activeTabId in navigate/goBack/goForward
  assert.ok(ctxSrc.includes('syncTabsWithActiveLocation(prev, activeTabId, currentLocation, MODULE_LABELS)'));
  assert.ok(ctxSrc.includes('[activeTabId, captureCurrentScroll, findBlockingGuard, restoreScrollPosition, trackVisit]'));
  assert.ok(ctxSrc.includes('findBlockingGuard(null, tabId)'));
  assert.ok(ctxSrc.includes('restoreClosedTabSnapshot(lastClosed, tabId)'));
});

console.log(`Tab Navigation Suite Summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
