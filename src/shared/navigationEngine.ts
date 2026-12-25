import type { ModuleId, QuickAccessDestType } from './types';

export interface BreadcrumbSegment {
  /** Stable identifier (never rely solely on display title for route identity) */
  id: string;
  label: string;
  moduleId: ModuleId;
  entityId?: string | null;
  params?: Record<string, string | null | undefined>;
}

export interface NavLocation {
  /** Stable unique key for deduplication & restoration (based on IDs, not mutable titles) */
  key: string;
  moduleId: ModuleId;
  entityId?: string | null;
  /** Human-readable label for current leaf (kept sanitized; never holds Safe Notes titles) */
  label?: string;
  /** Structured nested state using stable IDs (e.g. section, semester, subjectId, category, folderId, previewFileId, settingsTab) */
  params?: Record<string, string | null | undefined>;
  /** Saved view filter/sort state restored on Back/Forward */
  filterState?: Record<string, string | number | boolean | null | undefined>;
  /** Saved vertical scroll offset restored on Back/Forward */
  scrollTop?: number;
  /** Optional structural parent location used by the Explorer "Up" button */
  parentLocation?: Omit<NavLocation, 'parentLocation' | 'breadcrumbs'> | null;
  /** Clickable breadcrumb trail from Home down to current view */
  breadcrumbs?: BreadcrumbSegment[];
  /** Indicates arrival from Universal Search so Back can return cleanly to Search context */
  fromSearch?: {
    query: string;
    type: string;
  } | null;
  /** If true, location is transient/sensitive (e.g., Vault view) and scrubbed on lock */
  sensitive?: boolean;
}

export interface NavHistoryState {
  entries: NavLocation[];
  index: number;
}

export const MAX_NAV_HISTORY = 100;

export interface PrimaryNavTab {
  id: ModuleId;
  label: string;
}

/**
 * Complete global primary top navigation bar registry (15 modules in exact canonical order).
 * Single source of truth shared across AppShell, navigation helpers, and regression tests.
 */
export const PRIMARY_NAV_TABS: readonly PrimaryNavTab[] = [
  { id: 'home', label: 'Home' },
  { id: 'planner', label: 'Planner' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'notes', label: 'Notes' },
  { id: 'bloc', label: 'Bloc' },
  { id: 'study-hub', label: 'Academics' },
  { id: 'projects', label: 'Projects' },
  { id: 'future-plans', label: 'Future Plans' },
  { id: 'resources', label: 'Resources' },
  { id: 'tools-components', label: 'Tools & Components' },
  { id: 'study-log', label: 'Activity Log' },
  { id: 'money-manager', label: 'Money Manager' },
  { id: 'other-skills', label: 'Other Skills' },
  { id: 'revision-review', label: 'Revision & Review' },
  { id: 'progress', label: 'Progress' },
  { id: 'settings', label: 'Settings' },
] as const;

export function getPrimaryNavTab(moduleId: ModuleId): PrimaryNavTab | undefined {
  return PRIMARY_NAV_TABS.find((tab) => tab.id === moduleId);
}

export function isPrimaryNavTabActive(tabId: ModuleId, activeModule: ModuleId): boolean {
  return tabId === activeModule;
}

export function buildNavKey(
  moduleId: ModuleId,
  entityId?: string | null,
  params?: Record<string, string | null | undefined>
): string {
  const parts: string[] = [moduleId];
  if (entityId) parts.push(`e:${entityId}`);
  if (params) {
    const keys = Object.keys(params)
      .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
      .sort();
    for (const k of keys) {
      parts.push(`${k}=${String(params[k])}`);
    }
  }
  return parts.join('|');
}

export function createLocation(
  moduleId: ModuleId,
  opts?: {
    entityId?: string | null;
    label?: string;
    params?: Record<string, string | null | undefined>;
    filterState?: Record<string, string | number | boolean | null | undefined>;
    scrollTop?: number;
    parentLocation?: Omit<NavLocation, 'parentLocation' | 'breadcrumbs'> | null;
    breadcrumbs?: BreadcrumbSegment[];
    fromSearch?: { query: string; type: string } | null;
    sensitive?: boolean;
  }
): NavLocation {
  const entityId = opts?.entityId ?? null;
  const params = opts?.params ? { ...opts.params } : undefined;
  return {
    key: buildNavKey(moduleId, entityId, params),
    moduleId,
    entityId,
    label: opts?.label,
    params,
    filterState: opts?.filterState ? { ...opts.filterState } : undefined,
    scrollTop: opts?.scrollTop,
    parentLocation: opts?.parentLocation ?? null,
    breadcrumbs: opts?.breadcrumbs,
    fromSearch: opts?.fromSearch ?? null,
    sensitive: Boolean(opts?.sensitive),
  };
}

export function createInitialNavState(initial?: NavLocation): NavHistoryState {
  const loc = initial || createLocation('home', { label: 'Home' });
  return {
    entries: [loc],
    index: 0,
  };
}

export function getCurrentLocation(state: NavHistoryState): NavLocation {
  return state.entries[state.index] || state.entries[0] || createLocation('home', { label: 'Home' });
}

export function canNavigateBack(state: NavHistoryState): boolean {
  return state.index > 0;
}

export function canNavigateForward(state: NavHistoryState): boolean {
  return state.index < state.entries.length - 1;
}

function navValueEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function navLocationsEqual(a: NavLocation, b: NavLocation): boolean {
  if (Object.is(a, b)) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof NavLocation>;
  for (const k of keys) {
    if (!navValueEqual(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Push a new location onto navigation history:
 * - Clears any obsolete forward branch after current index.
 * - Deduplicates identical consecutive location keys (updating metadata in-place).
 * - Never persists confidential Safe Notes details if sensitive flag is set.
 * - Enforces bounded history size (MAX_NAV_HISTORY).
 */
export function pushNavLocation(state: NavHistoryState, nextRaw: NavLocation): NavHistoryState {
  const next: NavLocation = nextRaw.sensitive
    ? {
        ...nextRaw,
        label: 'Safe Notes',
        entityId: null,
        params: { safeVault: '1' },
        key: buildNavKey(nextRaw.moduleId, null, { safeVault: '1' }),
        breadcrumbs: [
          { id: 'home', label: 'Home', moduleId: 'home' },
          { id: 'notes', label: 'Notes', moduleId: 'notes' },
          { id: 'safe-vault', label: 'Safe Notes', moduleId: 'notes', params: { safeVault: '1' } },
        ],
      }
    : nextRaw;

  const current = getCurrentLocation(state);
  if (current.key === next.key) {
    // Update current entry metadata/breadcrumbs/filters without adding a duplicate entry
    const nextEntry: NavLocation = {
      ...current,
      ...next,
      filterState: next.filterState ?? current.filterState,
      scrollTop: next.scrollTop ?? current.scrollTop,
      fromSearch: next.fromSearch !== undefined ? next.fromSearch : current.fromSearch,
    };
    if (navLocationsEqual(current, nextEntry)) {
      return state;
    }
    const updated = state.entries.slice();
    updated[state.index] = nextEntry;
    return { entries: updated, index: state.index };
  }

  // Drop obsolete forward branch
  const truncated = state.entries.slice(0, state.index + 1);
  truncated.push(next);

  // Enforce bounded history
  if (truncated.length > MAX_NAV_HISTORY) {
    const excess = truncated.length - MAX_NAV_HISTORY;
    return {
      entries: truncated.slice(excess),
      index: truncated.length - 1 - excess,
    };
  }

  return {
    entries: truncated,
    index: truncated.length - 1,
  };
}

/**
 * Update metadata (breadcrumbs, filterState, scrollTop, label, parentLocation) on the current history entry
 * without pushing a new entry or clearing forward history.
 * Returns the exact same state reference when no field effectively changed.
 */
export function updateCurrentNavLocation(
  state: NavHistoryState,
  patch: Partial<Omit<NavLocation, 'key' | 'moduleId'>>
): NavHistoryState {
  const current = getCurrentLocation(state);
  const nextEntry: NavLocation = {
    ...current,
    ...patch,
    // Keep sensitive locations scrubbed
    label: current.sensitive ? 'Safe Notes' : (patch.label ?? current.label),
  };
  if (!current.sensitive && (patch.params !== undefined || patch.entityId !== undefined)) {
    nextEntry.key = buildNavKey(nextEntry.moduleId, nextEntry.entityId, nextEntry.params);
  }
  if (navLocationsEqual(current, nextEntry)) {
    return state;
  }
  const updated = state.entries.slice();
  updated[state.index] = nextEntry;
  return { entries: updated, index: state.index };
}

export function navigateBackState(state: NavHistoryState): NavHistoryState {
  if (!canNavigateBack(state)) return state;
  return {
    entries: state.entries,
    index: state.index - 1,
  };
}

export function navigateForwardState(state: NavHistoryState): NavHistoryState {
  if (!canNavigateForward(state)) return state;
  return {
    entries: state.entries,
    index: state.index + 1,
  };
}

/**
 * Resolve the structural parent of a location for the Windows Explorer "Up" button,
 * strictly independent of browsing history.
 * Returns null at root ('home').
 */
export function resolveStructuralParent(loc: NavLocation): NavLocation | null {
  if (loc.moduleId === 'home' && !loc.entityId && (!loc.params || Object.keys(loc.params).length === 0)) {
    return null;
  }

  // 1. Explicit structural parent supplied by the active module
  if (loc.parentLocation) {
    return createLocation(loc.parentLocation.moduleId, {
      entityId: loc.parentLocation.entityId ?? null,
      label: loc.parentLocation.label,
      params: loc.parentLocation.params,
      filterState: loc.parentLocation.filterState,
    });
  }

  // 2. Second-to-last breadcrumb segment if breadcrumbs are populated
  if (loc.breadcrumbs && loc.breadcrumbs.length >= 2) {
    const parentCrumb = loc.breadcrumbs[loc.breadcrumbs.length - 2];
    return createLocation(parentCrumb.moduleId, {
      entityId: parentCrumb.entityId ?? null,
      label: parentCrumb.label,
      params: parentCrumb.params,
    });
  }

  // 3. Entity inside a module -> module root
  if (loc.entityId || (loc.params && Object.keys(loc.params).length > 0)) {
    return createLocation(loc.moduleId);
  }

  // 4. Module root -> Home
  return createLocation('home', { label: 'Home' });
}

/**
 * Remove any sensitive entries (e.g. Safe Notes vault) from navigation history on lock.
 * Ensures Back/Forward can never revisit or leak a protected vault state.
 */
export function scrubSensitiveNavHistory(state: NavHistoryState): NavHistoryState {
  const clean: NavLocation[] = [];
  let newIndex = 0;

  for (let i = 0; i < state.entries.length; i++) {
    const entry = state.entries[i];
    if (entry.sensitive) continue;
    // Also never leave adjacent duplicates after removing a sensitive entry
    if (clean.length > 0 && clean[clean.length - 1].key === entry.key) {
      if (i <= state.index) newIndex = clean.length - 1;
      continue;
    }
    clean.push(entry);
    if (i <= state.index) {
      newIndex = clean.length - 1;
    }
  }

  if (clean.length === 0) {
    return createInitialNavState();
  }

  return {
    entries: clean,
    index: Math.max(0, Math.min(newIndex, clean.length - 1)),
  };
}

/**
 * Given a destination location and a validator that checks whether the target entity/folder still exists,
 * return either the destination or the nearest valid ancestor (falling back cleanly to module root or Home)
 * so deleted or moved folders never trap the user in a broken route or infinite loop.
 */
export function resolveValidNavLocation(
  target: NavLocation,
  isValid: (loc: NavLocation) => boolean
): { resolved: NavLocation; redirected: boolean; reason?: string } {
  if (isValid(target)) {
    return { resolved: target, redirected: false };
  }

  // Walk up breadcrumbs from deepest ancestor toward root
  if (target.breadcrumbs && target.breadcrumbs.length > 1) {
    for (let i = target.breadcrumbs.length - 2; i >= 0; i--) {
      const crumb = target.breadcrumbs[i];
      const candidate = createLocation(crumb.moduleId, {
        entityId: crumb.entityId ?? null,
        label: crumb.label,
        params: crumb.params,
      });
      if (isValid(candidate)) {
        return {
          resolved: candidate,
          redirected: true,
          reason: `Original location was removed or unavailable; opened ${crumb.label}.`,
        };
      }
    }
  }

  const modRoot = createLocation(target.moduleId);
  if (modRoot.key !== target.key && isValid(modRoot)) {
    return {
      resolved: modRoot,
      redirected: true,
      reason: 'Original item is no longer available; returned to section root.',
    };
  }

  return {
    resolved: createLocation('home', { label: 'Home' }),
    redirected: true,
    reason: 'Destination unavailable; returned to Home.',
  };
}

export interface CanonicalQuickAccessTarget {
  targetKey: string;
  route: string;
  moduleId: ModuleId;
  destType: QuickAccessDestType;
  entityId: string | null;
  params: Record<string, string>;
  label: string;
  parentBreadcrumb: string;
}

const TRANSIENT_QUICK_ACCESS_PARAMS = new Set([
  'search',
  'q',
  'query',
  'scroll',
  'scrollTop',
  'modal',
  'previewFileId',
  'filter',
  'sort',
  'token',
  'pin',
  'passphrase',
  'vaultToken',
  'safeVault',
]);

const MODULE_DISPLAY_LABELS: Record<ModuleId, string> = {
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

const PLANNER_VIEW_LABELS: Record<string, string> = {
  daily: 'Daily Schedule',
  'daily-plan': 'Daily Planning',
  weekly: 'Weekly Planner',
  monthly: 'Monthly Planner',
  timetable: 'Timetable',
  future: 'Future Schedule',
  calendar: 'Event Calendar',
  reminders: 'Reminders',
  tasks: 'Tasks',
};

const REVISION_VIEW_LABELS: Record<string, string> = {
  revision: 'Spaced Revision',
  review: 'Periodic Review',
  today: 'Due Today',
  upcoming: 'Upcoming Revisions',
  all: 'All Revisions',
  calendar: 'Revision Calendar',
};

const MONEY_AREA_LABELS: Record<string, string> = {
  transactions: 'Transactions',
  accounts: 'Accounts',
  loans: 'Borrowed & Lent',
  subscriptions: 'Subscriptions',
  analytics: 'Financial Analytics',
};

const PROJECT_SECTION_LABELS: Record<string, string> = {
  plan: 'Project Plan',
  overview: 'Overview',
  journal: 'Diary & Log',
  milestones: 'Milestones & Time',
  hardware: 'Hardware Engineering',
  software: 'Software Engineering',
  aiml: 'AI / ML Model',
  simulation: 'Simulation & Analysis',
  resources: 'Resources & Costs',
  notes: 'Notes',
  files: 'Files & Assets',
  components: 'Components',
  expenses: 'Expenses',
  links: 'Links',
  logs: 'Work Logs',
  report: 'Living Report',
};

const SETTINGS_TAB_LABELS: Record<string, string> = {
  general: 'General Settings',
  appearance: 'Appearance',
  dashboard: 'Dashboard',
  notifications: 'Notifications',
  notes: 'Notes Settings',
  shortcuts: 'Keyboard Shortcuts',
  categories: 'Categories',
  security: 'Security & Vault',
  backup: 'Backup & Restore',
  storage: 'Storage & Updates',
  ai: 'AI & MCP',
  recycle: 'Recycle Bin',
  about: 'About',
};

export function isSensitiveQuickAccessLocation(loc: {
  moduleId?: string;
  entityId?: string | null;
  params?: Record<string, string | null | undefined>;
  sensitive?: boolean;
  label?: string;
}): boolean {
  if (!loc) return true;
  if (loc.sensitive) return true;
  if (loc.moduleId === 'home') return true;
  const p = loc.params || {};
  const viewLower = (p.view || p.tab || '').toLowerCase();
  if (
    p.safeVault === '1' ||
    p.safeVault === 'true' ||
    p.vault === '1' ||
    p.vault === 'true' ||
    p.scope === 'safe_notes' ||
    p.entityType === 'safe_note' ||
    Boolean(p.safeNoteId) ||
    Boolean(p.safeFolderId) ||
    viewLower === 'safe' ||
    viewLower === 'safe-notes' ||
    viewLower === 'safe_notes' ||
    viewLower === 'vault'
  ) {
    return true;
  }
  const eid = (loc.entityId || '').toLowerCase();
  if (eid.startsWith('snote-') || eid.startsWith('sfolder-') || eid.startsWith('safe-note')) {
    return true;
  }
  const lbl = (loc.label || '').trim().toLowerCase();
  if (lbl === 'safe notes' || lbl === 'safe vault') {
    return true;
  }
  return false;
}

function cleanQuickAccessParams(
  raw?: Record<string, string | null | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (TRANSIENT_QUICK_ACCESS_PARAMS.has(k)) continue;
    if (v === undefined || v === null) continue;
    const trimmed = String(v).trim();
    if (!trimmed) continue;
    out[k] = trimmed;
  }
  return out;
}

function deriveBreadcrumbParent(loc: NavLocation, moduleLabel: string): string {
  if (loc.breadcrumbs && loc.breadcrumbs.length >= 2) {
    const ancestors = loc.breadcrumbs
      .slice(0, -1)
      .filter((b) => b.moduleId !== 'home' && b.label.trim().toLowerCase() !== 'home')
      .map((b) => b.label.trim())
      .filter(Boolean);
    if (ancestors.length > 0) {
      return ancestors.join(' › ');
    }
  }
  return moduleLabel;
}

/**
 * Normalizes any NavLocation into a canonical, stable Quick Access destination.
 *
 * Key invariants:
 * - Safe Notes and transient/vault destinations return null (permanently blocked).
 * - Movable entities (managed folders, subjects, units, notes, projects, study groups/sections)
 *   key strictly by their immutable entity ID rather than mutable parent paths or display titles,
 *   so renaming or moving a folder/subject preserves visit counts seamlessly.
 * - Transient UI params (search, scroll, modal, previewFileId, sort, filter) are stripped.
 */
export function buildCanonicalQuickAccessTarget(
  loc: NavLocation,
  options?: { trackExactPages?: boolean }
): CanonicalQuickAccessTarget | null {
  if (isSensitiveQuickAccessLocation(loc)) return null;
  const moduleId = loc.moduleId;
  const moduleLabel = MODULE_DISPLAY_LABELS[moduleId] || moduleId;
  const cleanParams = cleanQuickAccessParams(loc.params);
  const trackExact = options?.trackExactPages !== false;

  if (!trackExact) {
    return {
      targetKey: `module:${moduleId}`,
      route: moduleId,
      moduleId,
      destType: 'module',
      entityId: null,
      params: {},
      label: moduleLabel,
      parentBreadcrumb: '',
    };
  }

  // 1. Exact Managed Folder (stable folder ID survives moving across categories/subjects/modules!)
  if (cleanParams.folderId) {
    const folderId = cleanParams.folderId;
    return {
      targetKey: `folder:${folderId}`,
      route: `folder:${folderId}`,
      moduleId,
      destType: 'managed_folder',
      entityId: folderId,
      params: { ...cleanParams, folderId },
      label: (loc.label || cleanParams.folderName || 'Folder').trim(),
      parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
    };
  }

  // 2. Study Hub (supports all built-in and custom sections, focused semesters, subjects, units & categories)
  if (moduleId === 'study-hub') {
    const unitId = cleanParams.unitId || cleanParams.topicId || '';
    const subjectId = cleanParams.subjectId || '';
    const groupId = cleanParams.groupId || '';
    const semester = cleanParams.semester || '';
    const section = cleanParams.section || cleanParams.sectionId || '';
    const category = cleanParams.category || '';
    const learningId = cleanParams.learningId || '';
    const categoryKey = cleanParams.categoryKey || category.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    if (learningId) {
      return {
        targetKey: `learning:${learningId}`,
        route: `other-skills:${learningId}`,
        moduleId,
        destType: 'learning_item',
        entityId: learningId,
        params: { ...cleanParams, learningId },
        label: (loc.label || 'Learning Item').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }

    if (unitId && category) {
      return {
        targetKey: `unit_cat:${unitId}:${categoryKey}`,
        route: `unit_cat:${unitId}:${categoryKey}`,
        moduleId,
        destType: 'study_unit_category',
        entityId: unitId,
        params: { ...cleanParams, unitId, topicId: unitId, category, categoryKey },
        label: (loc.label || category).trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (unitId) {
      return {
        targetKey: `unit:${unitId}`,
        route: `unit:${unitId}`,
        moduleId,
        destType: 'study_unit',
        entityId: unitId,
        params: { ...cleanParams, unitId, topicId: unitId },
        label: (loc.label || 'Topic').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (subjectId && category) {
      return {
        targetKey: `subject_cat:${subjectId}:${categoryKey}`,
        route: `subject_cat:${subjectId}:${categoryKey}`,
        moduleId,
        destType: 'study_subject_category',
        entityId: subjectId,
        params: { ...cleanParams, subjectId, category, categoryKey },
        label: (loc.label || category).trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (subjectId) {
      return {
        targetKey: `subject:${subjectId}`,
        route: `subject:${subjectId}`,
        moduleId,
        destType: 'study_subject',
        entityId: subjectId,
        params: { ...cleanParams, subjectId },
        label: (loc.label || 'Subject').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (groupId) {
      return {
        targetKey: `study_group:${groupId}`,
        route: `study_group:${groupId}`,
        moduleId,
        destType: 'study_group',
        entityId: groupId,
        params: { ...cleanParams, groupId },
        label: (loc.label || (semester ? `Semester ${semester}` : 'Group')).trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (semester) {
      const secKey = section || 'sec-semester';
      return {
        targetKey: `study_semester:${secKey}:${semester}`,
        route: `study_semester:${secKey}:${semester}`,
        moduleId,
        destType: 'study_semester',
        entityId: null,
        params: { section: secKey, semester },
        label: (loc.label || `Semester ${semester}`).trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    if (section) {
      return {
        targetKey: `study_section:${section}`,
        route: `study_section:${section}`,
        moduleId,
        destType: 'study_section',
        entityId: section,
        params: { section },
        label: (loc.label || 'Section').trim(),
        parentBreadcrumb: moduleLabel,
      };
    }
    return {
      targetKey: 'module:study-hub',
      route: 'study-hub',
      moduleId,
      destType: 'module',
      entityId: null,
      params: {},
      label: moduleLabel,
      parentBreadcrumb: '',
    };
  }

  // 3. Notes (ordinary notes only — Safe Notes already rejected above)
  if (moduleId === 'notes') {
    const noteId = loc.entityId || cleanParams.noteId || '';
    if (noteId) {
      return {
        targetKey: `note:${noteId}`,
        route: `notes:${noteId}`,
        moduleId,
        destType: 'note',
        entityId: noteId,
        params: { noteId },
        label: (loc.label || 'Note').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    return {
      targetKey: 'module:notes',
      route: 'notes',
      moduleId,
      destType: 'module',
      entityId: null,
      params: {},
      label: moduleLabel,
      parentBreadcrumb: '',
    };
  }

  // 3b. Bloc (Charts library, specific chart, or specific block)
  if (moduleId === 'bloc') {
    const chartId = loc.entityId || cleanParams.chartId || '';
    const blockId = cleanParams.blockId || '';
    if (chartId && blockId) {
      return {
        targetKey: `bloc_block:${chartId}:${blockId}`,
        route: `bloc:${chartId}:${blockId}`,
        moduleId,
        destType: 'bloc_block',
        entityId: chartId,
        params: { chartId, blockId },
        label: (loc.label || 'Block').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, 'Bloc'),
      };
    }
    if (chartId) {
      return {
        targetKey: `bloc_chart:${chartId}`,
        route: `bloc:${chartId}`,
        moduleId,
        destType: 'bloc_chart',
        entityId: chartId,
        params: { chartId },
        label: (loc.label || 'Chart').trim(),
        parentBreadcrumb: deriveBreadcrumbParent(loc, 'Bloc'),
      };
    }
    return {
      targetKey: 'module:bloc',
      route: 'bloc',
      moduleId,
      destType: 'module',
      entityId: null,
      params: {},
      label: 'Bloc',
      parentBreadcrumb: '',
    };
  }

  // 4. Projects & specific project workspace section
  if (moduleId === 'projects') {
    if (loc.entityId) {
      const sec = cleanParams.section || 'plan';
      const secLabel = PROJECT_SECTION_LABELS[sec] || sec;
      return {
        targetKey: `project:${loc.entityId}:${sec}`,
        route: `projects:${loc.entityId}:${sec}`,
        moduleId,
        destType: 'project_section',
        entityId: loc.entityId,
        params: { section: sec },
        label: loc.label ? loc.label.trim() : `Project · ${secLabel}`,
        parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
      };
    }
    return {
      targetKey: 'module:projects',
      route: 'projects',
      moduleId,
      destType: 'module',
      entityId: null,
      params: {},
      label: moduleLabel,
      parentBreadcrumb: '',
    };
  }

  // 5. Other Skills / Personal Learning item
  if (moduleId === 'other-skills' && loc.entityId) {
    return {
      targetKey: `learning:${loc.entityId}`,
      route: `other-skills:${loc.entityId}`,
      moduleId,
      destType: 'learning_item',
      entityId: loc.entityId,
      params: cleanParams,
      label: (loc.label || 'Learning Item').trim(),
      parentBreadcrumb: deriveBreadcrumbParent(loc, moduleLabel),
    };
  }

  // 6. Planner sub-views
  if (moduleId === 'planner' && cleanParams.view) {
    const view = cleanParams.view;
    return {
      targetKey: `planner:${view}`,
      route: `planner:${view}`,
      moduleId,
      destType: 'planner_view',
      entityId: null,
      params: { view },
      label: PLANNER_VIEW_LABELS[view] || loc.label || moduleLabel,
      parentBreadcrumb: moduleLabel,
    };
  }

  // 7. Revision & Review sub-views
  if (moduleId === 'revision-review' && cleanParams.view) {
    const view = cleanParams.view;
    return {
      targetKey: `revision:${view}`,
      route: `revision-review:${view}`,
      moduleId,
      destType: 'revision_view',
      entityId: null,
      params: { view },
      label: REVISION_VIEW_LABELS[view] || loc.label || moduleLabel,
      parentBreadcrumb: moduleLabel,
    };
  }

  // 8. Money Manager specific area (included by default; opt-out in Settings)
  if (moduleId === 'money-manager' && cleanParams.area) {
    const area = cleanParams.area;
    return {
      targetKey: `money:${area}`,
      route: `money-manager:${area}`,
      moduleId,
      destType: 'money_area',
      entityId: null,
      params: { area },
      label: MONEY_AREA_LABELS[area] || loc.label || moduleLabel,
      parentBreadcrumb: moduleLabel,
    };
  }

  // 9. Settings specific tab
  if (moduleId === 'settings' && cleanParams.settingsTab) {
    const settingsTab = cleanParams.settingsTab;
    return {
      targetKey: `settings:${settingsTab}`,
      route: `settings:${settingsTab}`,
      moduleId,
      destType: 'settings_tab',
      entityId: null,
      params: { settingsTab },
      label: SETTINGS_TAB_LABELS[settingsTab] || loc.label || moduleLabel,
      parentBreadcrumb: moduleLabel,
    };
  }

  // 10. Generic entity or module root (works automatically for any future module!)
  if (loc.entityId) {
    return {
      targetKey: `entity:${moduleId}:${loc.entityId}`,
      route: `${moduleId}:${loc.entityId}`,
      moduleId,
      destType: 'module',
      entityId: loc.entityId,
      params: cleanParams,
      label: (loc.label || moduleLabel).trim(),
      parentBreadcrumb: moduleLabel,
    };
  }

  return {
    targetKey: `module:${moduleId}`,
    route: moduleId,
    moduleId,
    destType: 'module',
    entityId: null,
    params: cleanParams,
    label: (loc.label || moduleLabel).trim(),
    parentBreadcrumb: '',
  };
}

