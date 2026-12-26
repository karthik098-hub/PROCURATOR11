import {
  BASE_THEME_PRESETS,
  COLOR_ENGINE_ALGORITHM_VERSION,
  createDefaultAppearanceConfig,
  DEFAULT_INTENSITY_CONTROLS,
  resolveAppearance,
} from './adaptiveColorEngine';
import type { AppPreferences, AppearanceConfig, ModuleId, ThemeRecord, ThemeTokenKey, ThemeTokenMap } from './types';

export interface ThemeTokenMeta {
  key: ThemeTokenKey;
  cssVar: string;
  label: string;
  category:
    | 'Surfaces'
    | 'Typography & Icons'
    | 'Accent System'
    | 'Controls & Inputs'
    | 'Semantic & States'
    | 'Modules & Charts'
    | 'Notes Canvas';
  contrastAgainst?: ThemeTokenKey;
  minContrast?: number;
}

export const THEME_TOKEN_CATALOG: ThemeTokenMeta[] = [
  // Surfaces
  { key: 'appBg', cssVar: '--pr-app-bg', label: 'Application Background', category: 'Surfaces' },
  { key: 'headerBg', cssVar: '--pr-header-bg', label: 'Header Background', category: 'Surfaces' },
  { key: 'navBg', cssVar: '--pr-nav-bg', label: 'Navigation Bar', category: 'Surfaces' },
  { key: 'navTabActiveBg', cssVar: '--pr-nav-tab-active-bg', label: 'Active Navigation Tab', category: 'Surfaces' },
  { key: 'sidebarBg', cssVar: '--pr-sidebar-bg', label: 'Local Sidebar', category: 'Surfaces' },
  { key: 'panelBg', cssVar: '--pr-panel-bg', label: 'Panel / Widget Background', category: 'Surfaces' },
  { key: 'panelAltBg', cssVar: '--pr-panel-alt-bg', label: 'Secondary Panel Surface', category: 'Surfaces' },
  { key: 'panelElevatedBg', cssVar: '--pr-panel-elevated-bg', label: 'Elevated Surface', category: 'Surfaces' },
  { key: 'dropdownBg', cssVar: '--pr-dropdown-bg', label: 'Dropdown / Popover Surface', category: 'Surfaces' },
  { key: 'border', cssVar: '--pr-border', label: 'Borders', category: 'Surfaces' },
  { key: 'divider', cssVar: '--pr-divider', label: 'Hairline Dividers', category: 'Surfaces' },
  { key: 'modalBg', cssVar: '--pr-modal-bg', label: 'Modal / Pop-up Surface', category: 'Surfaces' },
  { key: 'overlayBg', cssVar: '--pr-overlay-bg', label: 'Dialog Overlay Backdrop', category: 'Surfaces' },
  { key: 'notificationBg', cssVar: '--pr-notification-bg', label: 'Notification Toast', category: 'Surfaces' },
  { key: 'scrollbarTrack', cssVar: '--pr-scrollbar-track', label: 'Scrollbar Track', category: 'Surfaces' },
  { key: 'scrollbarThumb', cssVar: '--pr-scrollbar-thumb', label: 'Scrollbar Thumb', category: 'Surfaces' },

  // Typography & Icons
  { key: 'heading', cssVar: '--pr-heading', label: 'Headings', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'textPrimary', cssVar: '--pr-text-primary', label: 'Primary Text', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'textSecondary', cssVar: '--pr-text-secondary', label: 'Secondary Text', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'textMuted', cssVar: '--pr-text-muted', label: 'Muted Text', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 3.0 },
  { key: 'navTabInactiveText', cssVar: '--pr-nav-tab-inactive-text', label: 'Inactive Navigation Tab', category: 'Typography & Icons', contrastAgainst: 'navBg', minContrast: 4.5 },
  { key: 'icon', cssVar: '--pr-icon', label: 'Icons', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 3.0 },
  { key: 'link', cssVar: '--pr-link', label: 'Hyperlinks', category: 'Typography & Icons', contrastAgainst: 'panelBg', minContrast: 4.5 },

  // Accent System
  { key: 'accent', cssVar: '--pr-accent', label: 'Primary Accent', category: 'Accent System', contrastAgainst: 'panelBg', minContrast: 3.0 },
  { key: 'accentForeground', cssVar: '--pr-accent-fg', label: 'Accent Button Foreground', category: 'Accent System', contrastAgainst: 'accent', minContrast: 4.5 },
  { key: 'accentHover', cssVar: '--pr-accent-hover', label: 'Accent Hover', category: 'Accent System', contrastAgainst: 'accentForeground', minContrast: 4.5 },
  { key: 'accentActive', cssVar: '--pr-accent-active', label: 'Accent Pressed', category: 'Accent System', contrastAgainst: 'accentForeground', minContrast: 4.5 },
  { key: 'accentSubtleBg', cssVar: '--pr-accent-subtle-bg', label: 'Accent Subtle Tint', category: 'Accent System' },
  { key: 'accentSelectedBg', cssVar: '--pr-accent-selected-bg', label: 'Accent Selected Background', category: 'Accent System' },
  { key: 'accentBorder', cssVar: '--pr-accent-border', label: 'Accent Border', category: 'Accent System' },

  // Controls & Inputs
  { key: 'buttonBg', cssVar: '--pr-button-bg', label: 'Secondary Button Background', category: 'Controls & Inputs' },
  { key: 'buttonText', cssVar: '--pr-button-text', label: 'Secondary Button Text', category: 'Controls & Inputs', contrastAgainst: 'buttonBg', minContrast: 4.5 },
  { key: 'buttonHover', cssVar: '--pr-button-hover', label: 'Button Hover', category: 'Controls & Inputs' },
  { key: 'buttonActive', cssVar: '--pr-button-active', label: 'Button Pressed', category: 'Controls & Inputs' },
  { key: 'disabledBg', cssVar: '--pr-disabled-bg', label: 'Disabled Surface', category: 'Controls & Inputs' },
  { key: 'disabledText', cssVar: '--pr-disabled-text', label: 'Disabled Text', category: 'Controls & Inputs' },
  { key: 'inputBg', cssVar: '--pr-input-bg', label: 'Input Background', category: 'Controls & Inputs' },
  { key: 'inputBorder', cssVar: '--pr-input-border', label: 'Input Border', category: 'Controls & Inputs' },
  { key: 'placeholder', cssVar: '--pr-placeholder', label: 'Placeholder Text', category: 'Controls & Inputs', contrastAgainst: 'inputBg', minContrast: 3.0 },
  { key: 'focusRing', cssVar: '--pr-focus-ring', label: 'Focus Ring', category: 'Controls & Inputs', contrastAgainst: 'panelBg', minContrast: 3.0 },
  { key: 'selectionBg', cssVar: '--pr-selection-bg', label: 'Text Selection', category: 'Controls & Inputs' },

  // Semantic & States
  { key: 'success', cssVar: '--pr-success', label: 'Success', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'warning', cssVar: '--pr-warning', label: 'Warning', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'error', cssVar: '--pr-error', label: 'Error / Destructive', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'info', cssVar: '--pr-info', label: 'Information', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'overdue', cssVar: '--pr-overdue', label: 'Overdue Alert', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'taskCompleted', cssVar: '--pr-task-completed', label: 'Task Completed', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'statusYetToStart', cssVar: '--pr-status-yet', label: 'Project: Yet to Start', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'statusInProgress', cssVar: '--pr-status-progress', label: 'Project: In Progress', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'statusOnHold', cssVar: '--pr-status-hold', label: 'Project: On Hold', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'statusCompleted', cssVar: '--pr-status-completed', label: 'Project: Completed', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'statusDropped', cssVar: '--pr-status-dropped', label: 'Project: Dropped', category: 'Semantic & States', contrastAgainst: 'panelBg', minContrast: 4.5 },

  // Modules & Charts
  { key: 'calendarAccent', cssVar: '--pr-calendar-accent', label: 'Calendar Date Accent', category: 'Modules & Charts', contrastAgainst: 'panelBg', minContrast: 4.5 },
  { key: 'habitComplete', cssVar: '--pr-habit-complete', label: 'Habit Completed Cell', category: 'Modules & Charts' },
  { key: 'habitEmpty', cssVar: '--pr-habit-empty', label: 'Habit Unchecked Cell', category: 'Modules & Charts' },
  { key: 'progressTrack', cssVar: '--pr-progress-track', label: 'Progress Track', category: 'Modules & Charts' },
  { key: 'progressFill', cssVar: '--pr-progress-fill', label: 'Progress Fill', category: 'Modules & Charts' },
  { key: 'chartSeries1', cssVar: '--pr-chart-1', label: 'Chart Series 1 (Study)', category: 'Modules & Charts' },
  { key: 'chartSeries2', cssVar: '--pr-chart-2', label: 'Chart Series 2 (Practice)', category: 'Modules & Charts' },
  { key: 'chartSeries3', cssVar: '--pr-chart-3', label: 'Chart Series 3 (Projects)', category: 'Modules & Charts' },
  { key: 'chartSeries4', cssVar: '--pr-chart-4', label: 'Chart Series 4 (Revision)', category: 'Modules & Charts' },

  // Notes Canvas
  { key: 'notesCanvasBg', cssVar: '--pr-notes-canvas', label: 'Notes Canvas Surface', category: 'Notes Canvas' },
  { key: 'notesBoxBg', cssVar: '--pr-notes-box-bg', label: 'Text Box Background', category: 'Notes Canvas' },
  { key: 'notesBoxBorder', cssVar: '--pr-notes-box-border', label: 'Text Box Border', category: 'Notes Canvas' },
  { key: 'notesEquationBg', cssVar: '--pr-notes-equation-bg', label: 'Equation Container', category: 'Notes Canvas' },
  { key: 'notesGridLine', cssVar: '--pr-notes-grid-line', label: 'Canvas Grid Lines', category: 'Notes Canvas' },
  { key: 'notesGuideLine', cssVar: '--pr-notes-guide-line', label: 'Alignment Guides', category: 'Notes Canvas' },
  { key: 'notesHandle', cssVar: '--pr-notes-handle', label: 'Selection Handles', category: 'Notes Canvas' },
];

export const ALLOWED_THEME_TOKEN_KEYS = new Set<string>(THEME_TOKEN_CATALOG.map((m) => m.key));

/**
 * Six immutable built-in themes generated deterministically from exact specification palettes.
 */
export const BUILTIN_THEMES: ThemeRecord[] = BASE_THEME_PRESETS.map((preset) => {
  const cfg: AppearanceConfig = {
    algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
    basePresetId: preset.id,
    baseSeed: preset.baseSeed,
    accentPresetId: preset.recommendedAccentId,
    accentSeed: preset.recommendedAccentHex,
    appearanceMode: preset.mode,
    generationMode: 'automatic',
    intensity: { ...DEFAULT_INTENSITY_CONTROLS },
    globalOverrides: {},
    moduleOverrides: {},
    widgetOverrides: {},
  };
  const resolved = resolveAppearance(cfg, { systemPrefersDark: preset.mode === 'dark' });
  return {
    id: preset.id,
    name: preset.name,
    description: preset.tagline,
    mode: preset.mode,
    isBuiltin: true,
    isFavourite: false,
    algorithmVersion: COLOR_ENGINE_ALGORITHM_VERSION,
    config: { ...cfg, savedTokens: resolved.resolvedTokens },
    tokens: resolved.resolvedTokens,
    globalOverrides: {},
    moduleOverrides: {},
    widgetOverrides: {},
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
});

export const DEFAULT_DARK_TOKENS: ThemeTokenMap = { ...BUILTIN_THEMES[0].tokens };
export const DEFAULT_LIGHT_TOKENS: ThemeTokenMap = { ...BUILTIN_THEMES[5].tokens };

export const DEFAULT_SHORTCUT_ORDER: ModuleId[] = [
  'bloc',
  'tools-components',
  'study-hub',
  'study-log',
  'progress',
  'money-manager',
  'other-skills',
  'revision-review',
];

export const HOME_WIDGET_IDS = [
  'quick-access',
  'important-links',
  'current-activity',
  'personal-learning',
  'habit-tracker',
  'projects',
  'event-calendar',
  'reminders',
  'tasks',
] as const;

export const HOME_WIDGET_LABELS: Record<string, string> = {
  'quick-access': 'Quick Access',
  'current-activity': 'Current Activity',
  'habit-tracker': 'Habit Tracker',
  'important-links': 'Important Links',
  'personal-learning': 'Personal Learning',
  projects: 'Projects',
  'event-calendar': 'Event Calendar',
  reminders: 'Reminders',
  tasks: 'Tasks',
};

export const DEFAULT_PREFERENCES: AppPreferences = {
  profileName: 'Personal Workspace',
  workspaceLabel: 'Personal workspace',
  language: 'English (en-IN)',
  timeFormat: '12h',
  firstDayOfWeek: 'monday',
  startupPage: 'home',
  restoreLastWorkspace: true,
  lastVisitedRoute: 'home',
  activeThemeId: 'preset-obsidian',
  activeAppearance: createDefaultAppearanceConfig(),
  fontSize: 'normal',
  density: 'normal',
  appZoom: 100,
  currency: 'INR',
  dashboardHiddenWidgets: [],
  dashboardShortcutOrder: [...DEFAULT_SHORTCUT_ORDER],
  activityTimerMode: 'stopwatch',
  pomodoroMinutes: 25,
  notificationSound: false,
  notificationQuietStart: '23:00',
  notificationQuietEnd: '07:00',
  notificationLeadMinutes: 10,
  notesShowGrid: false,
  notesSnapToGrid: false,
  notesDefaultZoom: 100,
  mathPasteMode: 'auto',
  mathTypingConversion: true,
  clipboardExternalCapture: false,
  binRetentionDays: 30,
  syncMode: 'local-only',
  syncEndpoint: '',
  syncLastSyncedAt: null,
  aiMcpEnabled: false,
  aiModulePermissions: {
    planner: { read: false, create: false, edit: false, delete: false },
    notes: { read: false, create: false, edit: false, delete: false },
    studyHub: { read: false, create: false, edit: false, delete: false },
    projects: { read: false, create: false, edit: false, delete: false },
    moneyManager: { read: false, create: false, edit: false, delete: false },
    settings: { read: false, create: false, edit: false, delete: false },
  },
  quickCreateOrder: [
    'Task',
    'Activity',
    'Note',
    'Reminder',
    'Event',
    'Project',
    'Expense',
    'Resource',
    'Activity Log',
    'Component',
    'Skill/Book',
    'Revision',
  ],
  revisionDefaultOffsets: [15, 30, 37, 44, 51, 58],
  revisionEligibleDays: [5, 6, 0], // Friday, Saturday, Sunday
  revisionRemindersEnabled: true,
  revisionReminderTime: '09:00',
  revisionAdaptiveEnabled: false,
  autoCheckUpdates: false,
  updateChannel: 'stable',
  keyboardShortcutsEnabled: true,
  keyboardShortcuts: {},
  recentFileDestinations: [],
  favoriteFileDestinations: [],
  quickAccessPreferences: {
    mode: 'most_used',
    windowDays: 30,
    trackExactPages: true,
    paused: false,
    excludedModules: [],
    maxShortcuts: 8,
    sessionInactivityMinutes: 30,
  },
  startup: {
    enabled: true,
    style: 'animated-logo',
    customVideoFile: null,
    customVideoMetadata: null,
    audioEnabled: false,
    skipEnabled: true,
    respectReducedMotion: true,
    videoScaling: 'fit',
    brandingOverlay: 'auto',
    showVersion: true,
  },
  confirmEnterForReversibleDelete: true,
  searchPreferences: {
    clearOnClose: true,
    clearOnNavigation: true,
    historyEnabled: true,
    privateMode: false,
    fuzzyEnabled: true,
    documentContentIndexing: true,
  },
  offlineNotifications: {
    masterEnabled: true,
    modules: {
      reminders: true,
      tasks: true,
      calendar: true,
      habits: true,
      revisions: true,
      milestones: true,
      timers: true,
    },
    hideSensitivePreviews: true,
    preferExactTiming: false,
    soundEnabled: true,
    defaultSnoozeMinutes: 10,
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    quietHoursUrgentBypass: true,
    missedPolicy: 'summarize',
  },
};

/**
 * Four-level inheritance resolver (backward-compatible with ThemeRecord callers):
 * Widget Override -> Module Override -> Global Override -> Theme Base/Generated Tokens -> Mode Fallback
 */
export function resolveThemeTokens(
  theme: ThemeRecord,
  moduleId?: string,
  widgetId?: string
): ThemeTokenMap {
  const base = theme.mode === 'light' ? DEFAULT_LIGHT_TOKENS : DEFAULT_DARK_TOKENS;
  const globalOverride = theme.globalOverrides ?? {};
  const modOverride = moduleId ? theme.moduleOverrides[moduleId] ?? {} : {};
  const widOverride = widgetId ? theme.widgetOverrides[widgetId] ?? {} : {};
  return {
    ...base,
    ...theme.tokens,
    ...globalOverride,
    ...modOverride,
    ...widOverride,
  };
}

export function tokensToCssVars(tokens: Partial<ThemeTokenMap>): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const meta of THEME_TOKEN_CATALOG) {
    const val = tokens[meta.key];
    if (val) {
      vars[meta.cssVar] = val;
    }
  }
  return vars;
}
