export type ModuleId =
  | 'home'
  | 'planner'
  | 'reminders'
  | 'notes'
  | 'bloc'
  | 'study-hub'
  | 'projects'
  | 'future-plans'
  | 'resources'
  | 'tools-components'
  | 'study-log'
  | 'money-manager'
  | 'other-skills'
  | 'revision-review'
  | 'progress'
  | 'settings';

export type ProjectStatus =
  | 'Yet to Start'
  | 'In Progress'
  | 'On Hold'
  | 'Completed'
  | 'Dropped';

export const PROJECT_STATUSES: ProjectStatus[] = [
  'Yet to Start',
  'In Progress',
  'On Hold',
  'Completed',
  'Dropped',
];

import type { ActivityCategoryRecord, ActivityRelationshipType } from './activityTypes';
export type { ActivityCategoryRecord, ActivityRelationshipType };

export type TrackedWorkKind = 'study' | 'problem_solving' | 'project' | 'revision' | 'other' | (string & {});

export type ActivityCategory =
  | 'Semester'
  | 'GATE'
  | 'Skill'
  | 'Book'
  | 'Project'
  | 'Revision'
  | 'Personal'
  | 'Other'
  | (string & {});

export type CategoryScope =
  | 'expense'
  | 'income'
  | 'payment_method'
  | 'project'
  | 'other-skills'
  | 'resources'
  | 'inventory'
  | 'habit'
  | 'learning'
  | 'task'
  | 'event';

export interface CategoryRecord {
  id: string;
  scope: CategoryScope;
  name: string;
  parentId?: string | null;
  parentName?: string | null;
  internalKey: string | null;
  isDefault: boolean;
  isSystemLocked: boolean;
  systemReason: string | null;
  archived: boolean;
  sortOrder: number;
  color?: string;
  icon?: string;
  usageCount?: number;
  subcategoryCount?: number;
  subcategories?: CategoryRecord[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CategoryImpact {
  category: CategoryRecord;
  totalDependents: number;
  affectedBreakdown: Array<{ moduleLabel: string; table: string; count: number }>;
  isSystemLocked: boolean;
  systemReason: string | null;
  isFinancialHistoryProtected: boolean;
  reassignmentOptions: CategoryRecord[];
}

export interface RestoreDefaultsPreview {
  scope: CategoryScope | 'all';
  toCreate: Array<{ seedKey: string; scope: CategoryScope; name: string }>;
  toRestore: Array<{ id: string; scope: CategoryScope; name: string }>;
  skippedDuplicates: Array<{ scope: CategoryScope; name: string; reason: string }>;
  alreadyPresentCount: number;
}

export type LearningType = 'course' | 'skill' | 'book';

export type BookStatus = 'Yet to Start' | 'Reading' | 'On Hold' | 'Completed';

export type ThemeTokenKey =
  | 'appBg'
  | 'headerBg'
  | 'navBg'
  | 'navTabActiveBg'
  | 'navTabInactiveText'
  | 'sidebarBg'
  | 'panelBg'
  | 'panelAltBg'
  | 'panelElevatedBg'
  | 'dropdownBg'
  | 'border'
  | 'divider'
  | 'textPrimary'
  | 'textSecondary'
  | 'textMuted'
  | 'heading'
  | 'icon'
  | 'link'
  | 'accent'
  | 'accentForeground'
  | 'accentHover'
  | 'accentActive'
  | 'accentSubtleBg'
  | 'accentSelectedBg'
  | 'accentBorder'
  | 'buttonBg'
  | 'buttonText'
  | 'buttonHover'
  | 'buttonActive'
  | 'disabledBg'
  | 'disabledText'
  | 'inputBg'
  | 'inputBorder'
  | 'placeholder'
  | 'focusRing'
  | 'selectionBg'
  | 'scrollbarTrack'
  | 'scrollbarThumb'
  | 'modalBg'
  | 'overlayBg'
  | 'notificationBg'
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'overdue'
  | 'taskCompleted'
  | 'calendarAccent'
  | 'habitComplete'
  | 'habitEmpty'
  | 'statusYetToStart'
  | 'statusInProgress'
  | 'statusOnHold'
  | 'statusCompleted'
  | 'statusDropped'
  | 'progressTrack'
  | 'progressFill'
  | 'chartSeries1'
  | 'chartSeries2'
  | 'chartSeries3'
  | 'chartSeries4'
  | 'notesCanvasBg'
  | 'notesBoxBg'
  | 'notesBoxBorder'
  | 'notesEquationBg'
  | 'notesGridLine'
  | 'notesGuideLine'
  | 'notesHandle';

export type ThemeTokenMap = Record<ThemeTokenKey, string>;

export type BasePresetId =
  | 'preset-obsidian'
  | 'preset-midnight-blue'
  | 'preset-graphite'
  | 'preset-deep-forest'
  | 'preset-royal-purple'
  | 'preset-porcelain';

export type AccentPresetId =
  | 'accent-ice-blue'
  | 'accent-electric-blue'
  | 'accent-violet'
  | 'accent-emerald'
  | 'accent-cyan'
  | 'accent-amber'
  | 'accent-crimson'
  | 'accent-silver';

export type AppearanceMode = 'dark' | 'light' | 'system' | 'auto';
export type GenerationMode = 'automatic' | 'automatic-with-overrides' | 'manual';
export type ThemeCustomizationScope = 'adaptive-full' | 'accent-only' | 'manual';

export interface IntensityControls {
  themeColorIntensity: number; // 0..100
  accentIntensity: number; // 0..100
  surfaceContrast: number; // 0..100
  neutralization: number; // 0..100
}

export type TonalStep = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950;

export interface TonalSwatch {
  step: TonalStep;
  hex: string;
  name: string;
  oklchL: number;
  oklchC: number;
  oklchH: number;
}

export interface AppearanceConfig {
  algorithmVersion: string;
  basePresetId: BasePresetId | 'custom';
  baseSeed: string; // Exact preserved user-selected base seed (#RRGGBB)
  accentPresetId: AccentPresetId | 'custom';
  accentSeed: string; // Exact preserved user-selected accent seed (#RRGGBB)
  /** Last valid user-selected custom base/theme seed (#RRGGBB), preserved across preset switches */
  lastCustomBaseSeed?: string;
  /** Last valid user-selected custom accent seed (#RRGGBB), preserved across preset switches */
  lastCustomAccentSeed?: string;
  appearanceMode: AppearanceMode;
  generationMode: GenerationMode;
  customizationScope?: ThemeCustomizationScope;
  highContrast?: boolean;
  intensity: IntensityControls;
  globalOverrides: Partial<ThemeTokenMap>;
  moduleOverrides: Record<string, Partial<ThemeTokenMap>>;
  widgetOverrides: Record<string, Partial<ThemeTokenMap>>;
  /** Optional snapshot of resolved tokens persisted when saved so algorithm updates never silently alter saved themes */
  savedTokens?: Partial<ThemeTokenMap>;
}

export type TokenOrigin =
  | 'widget-override'
  | 'module-override'
  | 'global-override'
  | 'manual'
  | 'generated'
  | 'preset';

export interface ThemeRecord {
  id: string;
  name: string;
  description?: string;
  mode: 'dark' | 'light';
  isBuiltin: boolean;
  isFavourite?: boolean;
  algorithmVersion?: string;
  config?: AppearanceConfig;
  tokens: ThemeTokenMap;
  globalOverrides?: Partial<ThemeTokenMap>;
  moduleOverrides: Record<string, Partial<ThemeTokenMap>>;
  widgetOverrides: Record<string, Partial<ThemeTokenMap>>;
  createdAt: string;
  updatedAt: string;
}

export interface AppPreferences {
  profileName: string;
  workspaceLabel: string;
  language: string;
  timeFormat: '12h' | '24h';
  firstDayOfWeek: 'monday' | 'sunday';
  startupPage: ModuleId;
  restoreLastWorkspace: boolean;
  lastVisitedRoute: string;
  activeThemeId: string;
  activeAppearance?: AppearanceConfig;
  fontSize: 'compact' | 'normal' | 'comfortable';
  density: 'compact' | 'normal' | 'comfortable';
  appZoom?: number;
  currency: string;
  dashboardHiddenWidgets: string[];
  dashboardShortcutOrder: ModuleId[];
  activityTimerMode: 'stopwatch' | 'timer' | 'pomodoro';
  pomodoroMinutes: number;
  notificationSound: boolean;
  notificationQuietStart: string;
  notificationQuietEnd: string;
  notificationLeadMinutes: number;
  notesShowGrid: boolean;
  notesSnapToGrid: boolean;
  notesDefaultZoom: number;
  mathPasteMode?: 'auto' | 'ask' | 'preserve';
  mathTypingConversion?: boolean;
  clipboardExternalCapture: boolean;
  binRetentionDays: number;
  binAutoPurgeEnabled?: boolean;
  syncMode: 'local-only' | 'manual' | 'automatic';
  syncEndpoint: string;
  syncLastSyncedAt: string | null;
  aiMcpEnabled: boolean;
  aiModulePermissions: Record<string, { read: boolean; create: boolean; edit: boolean; delete: boolean }>;
  quickCreateOrder: string[];
  revisionDefaultOffsets: number[];
  revisionEligibleDays: number[]; // 0=Sun..6=Sat
  revisionRemindersEnabled: boolean;
  revisionReminderTime?: string;
  revisionAdaptiveEnabled: boolean;
  analyticsPreferences?: {
    lastRange?: 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';
    compareMode?: 'elapsed' | 'full' | 'none';
    hiddenWidgets?: string[];
    widgetOrder?: string[];
    streakThresholdMin?: number;
  };
  autoCheckUpdates?: boolean;
  updateChannel?: 'stable' | 'beta';
  githubRepoOwner?: string;
  githubRepoName?: string;
  keyboardShortcutsEnabled?: boolean;
  keyboardShortcuts?: Record<string, KeyboardShortcutOverride>;
  recentFileDestinations?: FileDestinationSummary[];
  favoriteFileDestinations?: FileDestinationSummary[];
  quickAccessPreferences?: QuickAccessPreferences;
  reminderPreferences?: ReminderPreferences;
  reminders?: ReminderPreferences;
  autoCompleteTaskOnSubtasks?: boolean;
  showTaskDeadlinesInDashboardCalendar?: boolean;
  showDailyPlanningView?: boolean;
  confirmEnterForReversibleDelete?: boolean;
  moneyPreferences?: {
    defaultView?: 'day' | 'week' | 'month' | 'all' | 'range';
    weekStart?: number;
    showTransfersInTotals?: boolean;
  };
  searchPreferences?: SearchPreferences;
  startup: StartupPreferences;
  offlineNotifications?: OfflineNotificationSettings;
}

export type NotificationModuleKey =
  | 'reminders'
  | 'tasks'
  | 'calendar'
  | 'habits'
  | 'revisions'
  | 'milestones'
  | 'timers';

export interface OfflineNotificationSettings {
  masterEnabled: boolean;
  modules: Record<NotificationModuleKey, boolean>;
  hideSensitivePreviews: boolean;
  preferExactTiming: boolean;
  soundEnabled: boolean;
  defaultSnoozeMinutes: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  quietHoursUrgentBypass: boolean;
  missedPolicy: 'skip' | 'deliver_most_recent' | 'summarize' | 'deliver_once';
}

export type NotificationScheduleSourceType =
  | 'reminder'
  | 'task'
  | 'event'
  | 'habit'
  | 'revision'
  | 'milestone'
  | 'timer'
  | 'test';

export interface ScheduledAlertDescriptor {
  id: string;
  alarmRequestCode: number;
  profileKey: string;
  module: NotificationModuleKey | 'test';
  sourceType: NotificationScheduleSourceType;
  entityId: string;
  occurrenceKey: string;
  offsetMinutes: number;
  revision: number;
  status: 'scheduled' | 'snoozed' | 'delivered' | 'cancelled' | 'suppressed';
  scheduledAtUtcMs: number;
  intendedAtUtcMs: number;
  localDate: string;
  localTime: string;
  snoozedUntilUtcMs: number | null;
  preciseTiming: boolean;
  isRecurring: boolean;
  recurrenceSpec: Record<string, unknown> | null;
  priority: ReminderPriority;
  channelId: string;
  publicTitle: string;
  publicBody: string;
  deepLinkRoute: string;
  canMarkDone: boolean;
  soundEnabled: boolean;
  quietExempt: boolean;
  updatedAt: string;
}

export interface PublicScheduleCachePayload {
  schemaVersion: number;
  scheduleEpoch: number;
  masterEnabled: boolean;
  hideSensitivePreviews: boolean;
  timezone: string;
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
    urgentBypass: boolean;
  };
  missedPolicy: 'skip' | 'deliver_most_recent' | 'summarize' | 'deliver_once';
  updatedAt: string;
  schedules: ScheduledAlertDescriptor[];
}

export interface NotificationSchedulerStatus {
  masterEnabled: boolean;
  modules: Record<NotificationModuleKey, boolean>;
  hideSensitivePreviews: boolean;
  preferExactTiming: boolean;
  activeCount: number;
  nextScheduledAtUtcMs: number | null;
  nextScheduledTitle: string | null;
  nextScheduledLocalLabel: string | null;
  hasActiveTest: boolean;
  testScheduledAtUtcMs: number | null;
  scheduleEpoch: number;
  lastReconciledAt: string | null;
  schedules: ScheduledAlertDescriptor[];
}

export interface OverdueAlertSummary {
  totalMissed: number;
  generatedAt: string;
  items: Array<{
    scheduleId: string;
    module: string;
    occurrenceKey: string;
    localDate: string;
    localTime: string;
    title: string;
    deepLinkRoute: string;
  }>;
}

export interface SearchPreferences {
  clearOnClose?: boolean;
  clearOnNavigation?: boolean;
  historyEnabled?: boolean;
  privateMode?: boolean;
  fuzzyEnabled?: boolean;
  documentContentIndexing?: boolean;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  variant?: 'info' | 'warning' | 'danger';
  confirmLabel?: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  affectedItems?: string[];
}

export interface ReminderPreferences {
  defaultSnoozeMinutes: number;
  defaultPriority: ReminderPriority;
  defaultCategory: string;
  soundEnabled: boolean;
  desktopNotificationsEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM
  quietHoursEnd: string; // HH:MM
  quietHoursUrgentBypass: boolean;
  missedPolicyDefault: 'mark_missed' | 'deliver_once' | 'summarize';
  showCompletedOnDashboard: boolean;
  minimizeToTray: boolean;
  runInBackgroundForReminders: boolean;
  startWithWindows: boolean;
}

export type KeyboardShortcutCategory = 'global' | 'navigation' | 'explorer' | 'editing';

export type ShortcutId =
  | 'global.search'
  | 'global.advancedSearch'
  | 'global.quickCreate'
  | 'global.clipboard'
  | 'global.lockApp'
  | 'global.undo'
  | 'global.redo'
  | 'nav.back'
  | 'nav.forward'
  | 'nav.up'
  | 'explorer.selectAll'
  | 'explorer.cut'
  | 'explorer.copy'
  | 'explorer.paste'
  | 'explorer.rename'
  | 'explorer.newFolder'
  | 'explorer.delete'
  | 'explorer.permanentDelete'
  | 'explorer.refresh'
  | 'editing.save'
  | 'editing.escape'
  | 'notes.fullscreen';

export interface KeyboardShortcutDefinition {
  id: ShortcutId;
  label: string;
  description: string;
  category: KeyboardShortcutCategory;
  defaultCombo: string;
}

export interface KeyboardShortcutOverride {
  combo?: string;
  enabled?: boolean;
}

export interface FileDestinationSummary {
  key: string;
  ownerType: string;
  ownerId: string;
  category: string;
  folderId: string | null;
  label: string;
  moduleLabel: string;
  trailLabel: string;
}

export type ConflictAction = 'replace' | 'skip' | 'keep_both' | 'merge' | 'rename';

export interface FileConflictEntry {
  clientKey: string;
  kind: 'file' | 'folder';
  sourceName: string;
  sourceSizeBytes?: number;
  sourceModifiedAt?: string;
  existingId: string;
  existingName: string;
  existingSizeBytes?: number;
  existingModifiedAt?: string;
  suggestedKeepBothName: string;
}

export interface UniversalFileClipboard {
  mode: 'cut' | 'copy';
  sourceOwnerType: string;
  sourceOwnerId: string;
  sourceCategory: string;
  sourceLabel: string;
  folderIds: string[];
  fileIds: string[];
  itemNames: string[];
  copiedAt: string;
}

export interface OperationProgressItem {
  id: string;
  kind: 'upload' | 'download' | 'move' | 'copy' | 'delete' | 'export' | 'backup' | 'restore';
  title: string;
  subtitle?: string;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  completedItems: number;
  totalItems: number;
  loadedBytes: number;
  totalBytes: number;
  startedAt: number;
  currentItemName?: string;
  errorMessage?: string;
  failedItems?: Array<{ name: string; error: string }>;
  cancellable?: boolean;
  pausable?: boolean;
  onCancel?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onRetry?: () => void;
}

export type StartupStyle = 'video' | 'animated-logo' | 'static-logo';
export type VideoScaling = 'fit' | 'fill';
export type BrandingOverlayMode = 'auto' | 'show' | 'hide';

export interface StartupVideoMetadata {
  filename: string;
  format: 'mp4' | 'webm' | string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  resolution?: string;
  isCustom: boolean;
  relativePath?: string;
  updatedAt: string;
}

export interface StartupPreferences {
  enabled: boolean;
  style: StartupStyle;
  customVideoFile: string | null;
  customVideoMetadata?: StartupVideoMetadata | null;
  audioEnabled: boolean;
  skipEnabled: boolean;
  respectReducedMotion: boolean;
  videoScaling: VideoScaling;
  brandingOverlay: BrandingOverlayMode;
  showVersion: boolean;
}


export interface StagedUpdatePackage {
  filename: string;
  sizeBytes: number;
  sha256: string;
  version?: string;
  createdAt: string;
  filePath: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  updateAvailable?: boolean;
  releaseDate?: string;
  releaseNotes?: string;
  downloadUrl?: string;
  installerFilename?: string;
  assetApiUrl?: string;
  sha256?: string;
  isPrivateRepo?: boolean;
  requiresAuth?: boolean;
  hasTokenConfigured?: boolean;
  channel: 'stable' | 'beta';
  checkedAt: string;
}

export interface StorageInfo {
  rootDir: string;
  dbPath: string;
  filesDir: string;
  vaultBlobsDir: string;
  backupsDir: string;
  updatesDir: string;
  startupDir?: string;
  isPermanent: boolean;
  isMigratedFromLegacy: boolean;
  legacySourceDir?: string;
  dbSizeBytes?: number;
  filesCount?: number;
  vaultBlobsCount?: number;
  schemaVersion: number;
  appVersion: string;
}

export interface FavouriteColor {
  id: string;
  name: string;
  hex: string;
  createdAt: string;
}

export interface RecentColor {
  hex: string;
  name: string;
  usedAt: string;
}

export type QuickAccessMode =
  | 'last_session'
  | 'current_session'
  | 'most_used'
  | 'recently_used'
  | 'pinned_only'
  | 'hybrid';

export type QuickAccessWindow = 7 | 30 | 90 | 'all';

export type QuickAccessDestType =
  | 'module'
  | 'study_section'
  | 'study_group'
  | 'study_semester'
  | 'study_subject'
  | 'study_subject_category'
  | 'study_unit'
  | 'study_unit_category'
  | 'managed_folder'
  | 'note'
  | 'project_section'
  | 'learning_item'
  | 'planner_view'
  | 'reminder_view'
  | 'revision_view'
  | 'money_area'
  | 'settings_tab'
  | 'bloc_chart'
  | 'bloc_block';

export interface QuickAccessPreferences {
  mode: QuickAccessMode;
  windowDays: QuickAccessWindow;
  trackExactPages: boolean;
  paused: boolean;
  excludedModules: ModuleId[];
  maxShortcuts?: number;
  sessionInactivityMinutes?: number;
}

export interface SessionQuickAccessResponse {
  view: 'last_session' | 'current_session';
  maxShortcuts: number;
  sessionInactivityMinutes: number;
  activeSessionId: string | null;
  sourceSessionId: string | null;
  sourceSessionStartedAt: string | null;
  sourceSessionEndedAt: string | null;
  pinned: QuickAccessEntry[];
  recommendations: Array<QuickAccessEntry & { activeEngagementSec?: number; sessionScore?: number }>;
}

export interface QuickAccessFallbackTarget {
  moduleId: ModuleId;
  label: string;
  entityId?: string | null;
  params?: Record<string, string>;
}

export interface QuickAccessEntry {
  targetKey: string;
  route: string;
  label: string;
  parentBreadcrumb?: string;
  moduleId: ModuleId;
  destType: QuickAccessDestType;
  entityId?: string | null;
  params?: Record<string, string>;
  visitCount: number;
  windowVisitCount: number;
  lastVisitedAt: string;
  pinned: boolean;
  pinOrder: number;
  hidden: boolean;
  availability: 'active' | 'archived' | 'deleted';
  fallbackTarget?: QuickAccessFallbackTarget | null;
}

export interface ImportantLink {
  id: string;
  title: string;
  url: string;
  resourceId?: string | null;
  sortOrder?: number;
  iconOverride?: string | null;
  providerHint?: string | null;
  createdAt: string;
}

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low' | 'optional';
export type TaskStatus = 'not_started' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled';

export interface TaskLinkItem {
  label: string;
  url: string;
}

export interface TaskSubtask {
  id: string;
  taskId: string;
  title: string;
  description: string;
  completed: boolean;
  completedAt: string | null;
  dueDate: string | null;
  priority: TaskPriority;
  sortOrder: number;
  createdAt: string;
  updatedAt?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status?: TaskStatus;
  startDate?: string | null;
  startTime?: string | null;
  dueDate: string | null;
  dueTime?: string | null;
  allDay?: boolean;
  completed: boolean;
  completedAt: string | null;
  linkedModule: string | null;
  linkedEntityId: string | null;
  relatedSubjectId?: string | null;
  relatedProjectId?: string | null;
  relatedEventId?: string | null;
  recurrence?: ReminderRecurrenceMode;
  recurrenceConfig?: ReminderRecurrenceConfig | null;
  repeatEndType?: ReminderRepeatEndType;
  repeatEndDate?: string | null;
  repeatEndCount?: number | null;
  paused?: boolean;
  targetDurationMin?: number | null;
  category?: string;
  categoryId?: string | null;
  subcategory?: string;
  notes?: string;
  importantLinks?: TaskLinkItem[];
  autoCompleteOnSubtasks?: boolean;
  subtasks?: TaskSubtask[];
  subtaskCount?: number;
  subtaskCompletedCount?: number;
  reminderCount?: number;
  attachmentCount?: number;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface SavedPlanningFilter {
  id: string;
  name: string;
  scope: 'tasks' | 'events';
  filter: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface PlannerActivity {
  id: string;
  title: string;
  description: string;
  category: ActivityCategory;
  trackedWorkKind: TrackedWorkKind;
  activityCategoryId?: string | null;
  activitySubcategoryId?: string | null;
  activityCategoryName?: string | null;
  activityCategoryColor?: string | null;
  date: string | null; // YYYY-MM-DD local date, null if unscheduled backlog
  startTime: string | null; // HH:MM
  endTime: string | null; // HH:MM
  plannedDurationMin: number;
  actualDurationSec: number;
  deadline: string | null;
  priority: 'low' | 'medium' | 'high';
  state: 'planned' | 'in_progress' | 'completed' | 'skipped' | 'postponed';
  linkedSubjectId: string | null;
  linkedTopicId: string | null;
  linkedProjectId: string | null;
  linkedTaskId: string | null;
  templateId: string | null;
  templateEntryId?: string | null;
  occurrenceKey?: string | null;
  notes: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface TimetableTemplate {
  id: string;
  title: string;
  active: boolean;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  entries: TimetableEntry[];
  exceptions: TimetableException[];
  createdAt: string;
}

export interface TimetableEntry {
  id: string;
  weekday: number; // 0=Sun..6=Sat
  startTime: string;
  endTime: string;
  title: string;
  category: ActivityCategory;
  trackedWorkKind: TrackedWorkKind;
}

export interface TimetableException {
  entryId: string;
  date: string;
  action: 'skip' | 'override';
  overrideTitle?: string;
  overrideStartTime?: string;
  overrideEndTime?: string;
}

export interface ActiveSession {
  id: string;
  title: string;
  subtitle: string;
  category: ActivityCategory;
  trackedWorkKind: TrackedWorkKind;
  activityCategoryId?: string | null;
  activitySubcategoryId?: string | null;
  activityCategoryName?: string | null;
  activityCategoryColor?: string | null;
  activityCategoryIcon?: string | null;
  activitySubcategoryName?: string | null;
  relationshipType?: ActivityRelationshipType;
  activityId: string | null;
  subjectId: string | null;
  unitId?: string | null;
  topicId: string | null;
  projectId: string | null;
  milestoneId?: string | null;
  taskId?: string | null;
  learningItemId: string | null;
  revisionPlanId?: string | null;
  revisionOccurrenceIndex?: number | null;
  resourceId?: string | null;
  description?: string;
  status: 'running' | 'paused';
  accumulatedSec: number;
  lastResumedAt: string;
  startedAt: string;
  segments?: { startIso: string; endIso: string }[];
  timerMode?: 'stopwatch' | 'countdown';
  targetDurationSec?: number | null;
  deadlineAt?: string | null;
  alertEnabled?: boolean;
}

export interface CalendarEvent {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  endDate?: string | null;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  multiDay?: boolean;
  category?: string;
  categoryId?: string | null;
  color?: string;
  location?: string;
  description: string;
  notes?: string;
  link: string;
  relatedProjectId?: string | null;
  relatedSubjectId?: string | null;
  recurrence?: ReminderRecurrenceMode;
  recurrenceConfig?: ReminderRecurrenceConfig | null;
  repeatEndType?: ReminderRepeatEndType;
  repeatEndDate?: string | null;
  repeatEndCount?: number | null;
  icsUid?: string | null;
  reminderCount?: number;
  linkedTaskCount?: number;
  attachmentCount?: number;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface EventConflictItem {
  eventId: string;
  eventName: string;
  date: string;
  startTime: string;
  endTime: string;
  overlapMinutes: number;
}

export interface EventConflictAlternative {
  date: string;
  startTime: string;
  endTime: string;
  label: string;
}

export interface EventConflictCheckResult {
  hasConflicts: boolean;
  conflicts: EventConflictItem[];
  alternatives: EventConflictAlternative[];
}

export interface CalendarOccurrenceProjection {
  occurrenceId: string;
  sourceType: 'event' | 'task' | 'milestone' | 'revision' | 'activity';
  sourceId: string;
  occurrenceKey?: string;
  title: string;
  date: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  multiDay: boolean;
  category: string;
  color: string;
  description: string;
  location?: string;
  link?: string;
  priority?: TaskPriority;
  status?: string;
  completed?: boolean;
  isRecurring?: boolean;
  isOverdue?: boolean;
  event?: CalendarEvent;
  task?: TaskItem;
}

export type ReminderPriority = 'low' | 'normal' | 'medium' | 'high' | 'urgent';

export type ReminderRecurrenceMode =
  | 'once'
  | 'daily'
  | 'hourly_daily'
  | 'weekdays'
  | 'weekends'
  | 'selected_weekdays'
  | 'every_n_days'
  | 'every_n_weeks'
  | 'every_n_months'
  | 'every_n_years'
  | 'multiple_daily_times'
  | 'interval_minutes'
  | 'interval_hours';

export type ReminderRepeatEndType = 'never' | 'on_date' | 'after_count';

export type ReminderOccurrenceStatus =
  | 'scheduled'
  | 'delivered'
  | 'snoozed'
  | 'completed'
  | 'dismissed'
  | 'skipped'
  | 'rescheduled'
  | 'missed'
  | 'delivery_failed'
  | 'cancelled';

export type TaskOccurrenceStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'overdue'
  | 'skipped'
  | 'cancelled';

export type ReminderMissedPolicy =
  | 'skip'
  | 'deliver_most_recent'
  | 'summarize'
  | 'deliver_once'
  | 'deliver_all'
  | 'mark_missed';

export interface ReminderRecurrenceConfig {
  mode: ReminderRecurrenceMode;
  intervalValue?: number; // N for every_n_days/weeks/months/years/interval_minutes/interval_hours
  intervalMinutes?: number;
  weekdays?: number[]; // 0=Sun..6=Sat
  selectedWeekdays?: number[];
  monthMode?: 'day_of_month' | 'nth_weekday';
  dayOfMonth?: number; // 1..31
  nthWeekday?: number; // 1..4 or -1 for last
  weekdayForMonth?: number; // 0..6
  missingDatePolicy?: 'skip' | 'last_day';
  dailyTimes?: string[]; // ['09:00', '14:00', '20:00']
  timesPerDay?: string[];
  windowStartTime?: string; // '08:00'
  windowEndTime?: string; // '22:00' (supports overnight e.g. 22:00 -> 06:00)
  activeDays?: number[]; // optional subset of weekdays for interval modes
  excludedOccurrenceKeys?: string[]; // cancelled/deleted single occurrences
}

export interface ReminderNotificationConfig {
  inApp?: boolean;
  desktop?: boolean;
  sound?: boolean;
  soundEnabled?: boolean;
  persistentNotification?: boolean;
  preciseTiming?: boolean;
  advanceMinutes?: number[] | number; // e.g. [15, 60] or 15
  respectQuietHours?: boolean;
  urgentBypassQuietHours?: boolean;
  snoozePresetsMinutes?: number[]; // e.g. [5, 10, 15, 30, 60]
}

export interface ReminderItem {
  id: string;
  title: string;
  description?: string;
  category?: string;
  color?: string;
  priority?: ReminderPriority;
  date: string; // start date YYYY-MM-DD
  time: string; // HH:MM
  recurrence: ReminderRecurrenceMode;
  recurrenceConfig?: ReminderRecurrenceConfig | null;
  repeatEndType?: ReminderRepeatEndType;
  repeatEndDate?: string | null;
  repeatEndCount?: number | null;
  notificationConfig?: ReminderNotificationConfig | null;
  activeStartHour: number; // 0-23 inclusive
  activeEndHour: number; // 1-24 exclusive
  intervalHours: number;
  enabled: boolean;
  paused?: boolean;
  snoozedUntil: string | null;
  lastDismissedDate: string | null;
  linkedTaskId?: string | null;
  isTaskLinked?: boolean;
  sourceType?:
    | 'task'
    | 'event'
    | 'activity'
    | 'revision'
    | 'timetable_occurrence'
    | 'project'
    | 'subject'
    | 'note'
    | null;
  sourceId?: string | null;
  sourceOccurrenceId?: string | null;
  timingMode?: 'relative' | 'fixed';
  offsetMinutes?: number | null;
  cancelOnComplete?: boolean;
  missedPolicy?: ReminderMissedPolicy;
  suppressedReason?: string | null;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface ReminderOccurrenceItem {
  occurrenceKey: string; // e.g. 2026-12-15T10:00
  reminderId: string;
  title: string;
  description: string;
  category: string;
  color: string;
  priority: ReminderPriority;
  recurrence: ReminderRecurrenceMode;
  recurrenceSummary: string;
  isRecurring: boolean;
  isTaskLinked?: boolean;
  linkedTaskId?: string | null;
  linkedTaskStatus?: TaskOccurrenceStatus | null;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:MM
  scheduledAt: string; // YYYY-MM-DDTHH:MM:00
  effectiveDate: string; // rescheduled or snoozed or scheduled date
  effectiveTime: string; // rescheduled or snoozed or scheduled time
  effectiveAt: string; // ISO or local datetime string
  rescheduledAt: string | null;
  status: ReminderOccurrenceStatus;
  snoozedUntil: string | null;
  snoozedAt?: string | null;
  deliveredAt: string | null;
  deliveryError?: string | null;
  completedAt: string | null;
  skippedAt?: string | null;
  dismissedAt: string | null;
  enabled: boolean;
  paused: boolean;
  sourceType?: ReminderItem['sourceType'];
  sourceId?: string | null;
  sourceLabel?: string | null;
  isOverdue?: boolean;
  reminder: ReminderItem;
}

export interface SeriesProgressStats {
  todayCompleted: number;
  todayScheduled: number;
  todayPending: number;
  todayOverdue: number;
  todayDelivered?: number;
  totalDelivered?: number;
  deliveryFailedCount?: number;
  upcomingCount: number;
  snoozedCount: number;
  weeklyCompleted: number;
  weeklyScheduled: number;
  weeklyPct: number;
  monthlyCompleted: number;
  monthlyScheduled: number;
  monthlyPct: number;
  currentStreak: number;
  longestStreak: number;
  totalCompleted: number;
  missedCount: number;
  skippedCount: number;
  dismissedCount: number;
}

export interface ReminderSeriesSummary {
  id: string;
  seriesType: 'reminder';
  reminder: ReminderItem;
  title: string;
  description: string;
  category: string;
  color: string;
  priority: ReminderPriority;
  recurrence: ReminderRecurrenceMode;
  recurrenceLabel: string;
  isRecurring: boolean;
  isTaskLinked: boolean;
  linkedTaskId: string | null;
  linkedTaskTitle?: string | null;
  seriesStatus: 'active' | 'paused' | 'snoozed' | 'completed';
  paused: boolean;
  enabled: boolean;
  nextOccurrence: ReminderOccurrenceItem | null;
  actionableOccurrence: ReminderOccurrenceItem | null;
  latestCompletedOccurrence: ReminderOccurrenceItem | null;
  lastDeliveredAt?: string | null;
  stats: SeriesProgressStats;
  hasOverdue: boolean;
  hasSnoozed: boolean;
  hasToday: boolean;
  hasUpcoming: boolean;
  hasCompleted: boolean;
  hasMissed: boolean;
  hasNotificationHistory: boolean;
  sourceType?: ReminderItem['sourceType'];
  sourceId?: string | null;
  sourceLabel?: string | null;
}

export interface TaskOccurrenceItem {
  occurrenceKey: string;
  taskId: string;
  title: string;
  description: string;
  category: string;
  priority: TaskPriority;
  recurrence: ReminderRecurrenceMode;
  recurrenceSummary: string;
  isRecurring: boolean;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt: string;
  effectiveDate: string;
  effectiveTime: string;
  effectiveAt: string;
  rescheduledAt: string | null;
  status: ReminderOccurrenceStatus;
  snoozedUntil: string | null;
  completedAt: string | null;
  skippedAt: string | null;
  dismissedAt: string | null;
  actualDurationMin: number | null;
  targetDurationMin: number | null;
  isOverdue?: boolean;
  task: TaskItem;
}

export interface TaskSeriesSummary {
  id: string;
  seriesType: 'task';
  task: TaskItem;
  title: string;
  description: string;
  category: string;
  priority: TaskPriority;
  recurrence: ReminderRecurrenceMode;
  recurrenceLabel: string;
  isRecurring: boolean;
  seriesStatus: 'active' | 'paused' | 'snoozed' | 'completed';
  paused: boolean;
  targetDurationMin: number | null;
  nextOccurrence: TaskOccurrenceItem | null;
  actionableOccurrence: TaskOccurrenceItem | null;
  stats: SeriesProgressStats;
  hasOverdue: boolean;
  hasSnoozed: boolean;
  hasToday: boolean;
  hasUpcoming: boolean;
  hasCompleted: boolean;
}

export interface HabitItem {
  id: string;
  name: string;
  category?: string;
  categoryId?: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string | null;
  completions: string[]; // YYYY-MM-DD dates
  recurrenceDays?: number[] | null; // 0=Sun..6=Sat; null/empty = daily
  startDate?: string | null;
  endDate?: string | null;
  paused?: boolean;
  reminderEnabled?: boolean;
  reminderTime?: string | null;
  preciseTiming?: boolean;
}

export type StudySectionTemplate = 'semester' | 'exam' | 'learning' | 'files' | 'blank';

export interface StudySectionStats {
  groupCount: number;
  subjectCount: number;
  unitCount: number;
  learningItemCount: number;
  categoryCount: number;
  fileCount: number;
  folderCount: number;
  totalBytes: number;
}

export interface StudySection {
  id: string;
  internalKey: 'semester' | 'gate' | 'others' | null;
  templateType: StudySectionTemplate;
  name: string;
  description: string;
  icon: string;
  accentColor: string;
  sortOrder: number;
  archived: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  deleteBatchId?: string | null;
  stats?: StudySectionStats;
}

export interface StudyGroup {
  id: string;
  sectionId: string;
  groupKey: string | null;
  semesterNumber: number | null;
  name: string;
  description: string;
  sortOrder: number;
  archived: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  subjectCount?: number;
}

export interface StudyMaterialCategory {
  id: string;
  ownerType: string;
  ownerId: string;
  internalKey: string | null;
  name: string;
  sortOrder: number;
  archived: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  fileCount?: number;
  folderCount?: number;
  totalBytes?: number;
}

export interface StudyRestoreDefaultsPreview {
  sectionsToCreate: Array<{ seedKey: string; name: string; templateType: StudySectionTemplate }>;
  sectionsToRestore: Array<{ id: string; name: string }>;
  groupsToCreate: Array<{ seedKey: string; name: string; sectionName: string }>;
  groupsToRestore: Array<{ id: string; name: string }>;
  skippedConflicts: Array<{ kind: 'section' | 'group'; name: string; reason: string }>;
}

export interface AcademicSubject {
  id: string;
  scope: 'semester' | 'gate' | (string & {});
  sectionId?: string | null;
  groupId?: string | null;
  semesterNumber: number | null; // 1..8+
  name: string;
  code: string;
  description?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface AcademicUnit {
  id: string;
  subjectId: string;
  parentUnitId?: string | null;
  title: string;
  progress: number; // 0..100 manual only
  assessed?: boolean; // false => Not assessed (never substituted with 0%)
  completed: boolean;
  sortOrder: number;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface LearningItem {
  id: string;
  type: LearningType;
  category: string; // For Other Skills category or 'Course'/'Book'
  groupId?: string | null;
  title: string;
  authorOrProvider: string;
  sourceUrl: string;
  currentTopicOrChapter: string;
  currentPage: number;
  totalPages: number | null;
  status: BookStatus;
  showInPersonalLearning: boolean;
  roadmap: { id: string; title: string; progress: number; completed: boolean }[];
  notes: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface ManagedFolder {
  id: string;
  ownerType: string; // 'semester_subject' | 'gate_topic' | 'gate_subject' | 'learning_item' | 'project' | 'inventory_item'
  ownerId: string;
  category: string; // e.g., 'Notes', 'Textbooks', 'PYQs', 'Question Bank', 'GATE Books', 'Formulae', 'My Notes', 'Files & Documents'
  parentId: string | null;
  name: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface ManagedFile {
  id: string;
  ownerType: string;
  ownerId: string;
  category: string;
  folderId: string | null;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  checksum: string;
  favorite?: boolean;
  tags?: string[];
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
  sharedRefCount?: number;
}

export type ManagedFileRecord = ManagedFile;

export interface ProjectRecord {
  id: string;
  title: string;
  category: string;
  categoryId?: string | null;
  domains?: ('hardware' | 'software' | 'simulation')[];
  domainLabel?: string;
  subcategoryIds?: string[];
  subcategoryNames?: string[];
  tags?: string[];
  toolsUsed?: string[];
  aiMethods?: string[];
  progressMode?: 'manual' | 'milestone_derived';
  manualProgress?: number;
  progressPercent?: number;
  estimatedBudgetPaise?: number;
  objective: string;
  requirements: string;
  currentStage: string;
  status: ProjectStatus;
  priority: 'low' | 'medium' | 'high';
  startDate: string | null;
  targetDate: string | null;
  lastActivityAt?: string | null;
  archived?: boolean;
  overview?: Record<string, unknown>;
  domainSpecs?: Record<string, unknown>;
  sectionConfig?: {
    order?: string[];
    hidden?: string[];
    collapsed?: boolean;
    showFormerDomains?: boolean;
  };
  milestones: {
    id: string;
    title: string;
    description?: string;
    dueDate: string | null;
    completedDate?: string | null;
    completed: boolean;
    status?: string;
    weight?: number;
    prerequisites?: string;
    deliverables?: string;
    evidenceSummary?: string;
    linkedJournalIds?: string[];
    sortOrder: number;
  }[];
  toolRequirements: { id: string; name: string; requiredQty: number; inventoryItemId: string | null; notes: string; isSoftware?: boolean }[];
  importantLinks: {
    id: string;
    title: string;
    url: string;
    linkType: string;
    resourceId?: string | null;
    description?: string;
    accessedAt?: string;
  }[];
  logs: { id: string; date: string; description: string; experiment: string; result: string; nextStep: string; sessionId?: string | null }[];
  ideasProblems: { id: string; kind: 'Idea' | 'Problem'; description: string; severity: string; status: string; solution: string; date: string }[];
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface FuturePlanRecord {
  id: string;
  horizonKey: '10-year' | '3-year' | '1-year' | '3-month' | '1-month' | 'custom';
  title: string;
  startDate: string;
  endDate: string;
  description: string;
  objectives: {
    id: string;
    title: string;
    category: string;
    priority: 'low' | 'medium' | 'high';
    targetDate: string | null;
    description: string;
    completed: boolean;
    milestones: { id: string; title: string; completed: boolean }[];
  }[];
  createdAt: string;
  deletedAt: string | null;
}

export type InventoryItemMode = 'single' | 'multiple' | 'variant';
export type InventoryPriceBasis = 'unit' | 'total';
export type InventoryMovementType = 'receive' | 'consume' | 'move' | 'return' | 'adjust' | 'purchase' | 'import' | 'allocate' | 'release' | 'transfer';

export type InventoryAllocationStatus = 'active' | 'returned' | 'transferred' | 'consumed' | 'archived_project';

export interface InventoryProjectAllocation {
  id: string;
  itemId: string;
  itemName?: string;
  itemModelType?: string;
  itemUnit?: string;
  parentGroupId?: string | null;
  parentGroupName?: string | null;
  projectId: string;
  projectTitle: string;
  projectTitleSnapshot: string;
  projectStatus?: string;
  projectDeleted?: boolean;
  stockLotId: string | null;
  toolboxId: string | null;
  toolboxPathSnapshot: string;
  binLabelSnapshot: string;
  quantity: number;
  returnedQuantity: number;
  consumedQuantity: number;
  activeQuantity: number;
  status: InventoryAllocationStatus;
  unitCostPaise: number | null;
  currency: string;
  operationId: string | null;
  notes: string;
  allocatedAt: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface InventoryAllocationSummary {
  activeRowCount: number;
  totalActiveUnits: number;
  totalReturnedUnits: number;
  totalConsumedUnits: number;
  totalEstimatedValuePaise: number;
  unquantifiedLegacyCount: number;
}

export interface InventoryToolbox {
  id: string;
  name: string;
  parentId: string | null;
  storageType: string;
  locationNote: string;
  binLabel: string;
  description: string;
  color: string;
  icon: string;
  imageFileId: string | null;
  favorite: boolean;
  archived: boolean;
  sortOrder: number;
  /** Live resolved path names from root to this toolbox */
  pathNames?: string[];
  pathText?: string;
  directItemCount?: number;
  recursiveItemCount?: number;
  directPieceCount?: number;
  recursivePieceCount?: number;
  directValuePaise?: number;
  recursiveValuePaise?: number;
  unknownPriceCount?: number;
  unknownQtyCount?: number;
  childCount?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface InventoryStockLot {
  id: string;
  itemId: string;
  toolboxId: string | null;
  toolboxPath?: string[];
  toolboxPathText?: string;
  binLabel: string;
  legacyLocationText: string;
  quantity: number | null;
  reservedQuantity: number;
  unitCostPaise: number | null;
  totalCostPaise: number | null;
  priceBasis: InventoryPriceBasis;
  currency: string;
  supplier: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface InventoryMovement {
  id: string;
  itemId: string;
  itemName?: string;
  movementType: InventoryMovementType;
  deltaQuantity: number | null;
  beforeQuantity: number | null;
  afterQuantity: number | null;
  fromToolboxId: string | null;
  fromPathSnapshot: string;
  toToolboxId: string | null;
  toPathSnapshot: string;
  date: string;
  purpose: string;
  projectId: string | null;
  notes: string;
  batchId: string | null;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  category: string;
  categoryId?: string | null;
  subcategoryId?: string | null;
  subcategoryName?: string;
  name: string;
  modelType: string;
  quantity: number;
  quantityUnknown?: boolean;
  unit: string;
  storageLocation: string;
  toolboxId?: string | null;
  toolboxPath?: string[];
  toolboxPathText?: string;
  binLabel?: string;
  unitPricePaise: number;
  priceUnknown?: boolean;
  priceBasis?: InventoryPriceBasis;
  batchTotalPaise?: number | null;
  currency?: string;
  itemMode?: InventoryItemMode;
  parentGroupId?: string | null;
  parentGroupName?: string | null;
  description?: string;
  condition?: string;
  supplier?: string;
  lowStockThreshold?: number | null;
  favorite?: boolean;
  archived?: boolean;
  tags?: string[];
  imageFileId?: string | null;
  sortOrder?: number;
  isAiUnverified?: boolean;
  externalRef?: string | null;
  installed: boolean;
  version: string;
  purpose: string;
  websiteUrl: string;
  licenseInfo: string;
  specifications: { key: string; value: string; unit: string }[];
  importantLinks: { id: string; title: string; url: string }[];
  notes: string;
  stockLots?: InventoryStockLot[];
  /** Live reconciliation across Available + In Projects + Consumed (v3 Section 6C) */
  availableQuantity?: number;
  inProjectsQuantity?: number;
  consumedQuantity?: number;
  totalTrackedQuantity?: number;
  projectAllocations?: InventoryProjectAllocation[];
  /** Derived summaries for Multiple groups */
  variantCount?: number;
  derivedPieceCount?: number | null;
  derivedKnownValuePaise?: number;
  derivedUnknownPriceCount?: number;
  derivedUnknownQtyCount?: number;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface InventoryImportBatchRecord {
  id: string;
  fingerprint: string;
  filename: string;
  format: string;
  summary: {
    toolboxesCreated: number;
    categoriesCreated: number;
    groupsCreated: number;
    itemsCreated: number;
    variantsCreated: number;
    stockAdded: number;
    stockUpdated: number;
    rowsSkipped: number;
    unresolvedCount: number;
    notesCreated: number;
  };
  rolledBackAt: string | null;
  createdAt: string;
}

export interface InventorySearchResult {
  itemId: string;
  itemMode: InventoryItemMode;
  name: string;
  modelType: string;
  parentGroupId: string | null;
  parentGroupName: string | null;
  category: string;
  categoryId: string | null;
  matchTier: 'exact' | 'prefix' | 'partial' | 'description' | 'related';
  matchReason: string;
  score: number;
  totalKnownQuantity: number;
  hasUnknownQuantity: boolean;
  reservedQuantity: number;
  availableQuantity: number;
  inProjectsQuantity: number;
  consumedQuantity: number;
  totalTrackedQuantity: number;
  unit: string;
  unitPricePaise: number | null;
  currency: string;
  locations: Array<{
    lotId: string;
    toolboxId: string | null;
    pathNames: string[];
    pathText: string;
    binLabel: string;
    legacyLocationText: string;
    quantity: number | null;
    reservedQuantity: number;
    unitCostPaise: number | null;
    currency: string;
  }>;
  projectAllocations: Array<{
    allocationId: string;
    projectId: string;
    projectTitle: string;
    projectStatus: string;
    projectDeleted: boolean;
    activeQuantity: number;
    consumedQuantity: number;
    toolboxPathSnapshot: string;
    binLabelSnapshot: string;
    status: InventoryAllocationStatus;
    allocatedAt: string;
  }>;
}

export interface MoneyAccount {
  id: string;
  name: string;
  accountType: 'Cash' | 'Bank' | 'Wallet' | 'Custom';
  openingBalancePaise: number;
  currentBalancePaise?: number;
  openingDate: string;
  currency: string;
  notes: string;
  archived: boolean;
  transactionCount?: number;
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

export interface AccountImpact {
  account: MoneyAccount & { currentBalancePaise: number };
  transactionsCount: number;
  transferCount: number;
  loanCount: number;
  activeLoanCount: number;
  subscriptionCount: number;
  projectExpenseCount: number;
  inventoryPurchaseCount: number;
  isEmptyZeroBalance: boolean;
  recommendArchive: boolean;
  reassignmentTargets: Array<{
    id: string;
    name: string;
    accountType: MoneyAccount['accountType'];
    currency: string;
    currentBalancePaise: number;
  }>;
}

export interface AccountReassignPreview {
  sourceAccount: MoneyAccount & { currentBalancePaise: number };
  targetAccount: MoneyAccount & { currentBalancePaise: number };
  eligibleTransactionCount: number;
  eligibleTransferCount: number;
  selfLoopTransferCount: number;
  subscriptionCount: number;
  loanCount: number;
  movedNetDeltaPaise: number;
  sourceRemainingBalancePaise: number;
  targetProjectedBalancePaise: number;
  compatible: boolean;
  blockReason: string | null;
}

export interface FinancialTransaction {
  id: string;
  txType: 'income' | 'expense' | 'transfer' | 'loan_disburse' | 'loan_repay';
  date: string; // YYYY-MM-DD
  amountPaise: number; // integer minor units (e.g. ₹12.50 = 1250)
  accountId: string | null;
  toAccountId: string | null;
  category: string;
  categoryId?: string | null;
  subcategory?: string;
  subcategoryId?: string | null;
  expenseNature?: string;
  tags?: string[];
  paymentMethod?: string;
  paymentMethodId?: string | null;
  title?: string;
  description: string;
  projectId: string | null;
  inventoryItemId: string | null;
  inventoryItemNameSnapshot: string | null;
  quantity: number | null;
  unitRatePaise: number | null;
  loanId: string | null;
  subscriptionId: string | null;
  currency?: string;
  convertedAmountPaise?: number | null;
  exchangeRate?: string | null;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface TransactionImpact {
  transaction: FinancialTransaction;
  accountName: string | null;
  toAccountName: string | null;
  isTransfer: boolean;
  linkedProject: { id: string; title: string } | null;
  linkedInventory: {
    id: string;
    name: string;
    currentQuantity: number;
    purchasedQuantity: number;
    unit: string;
  } | null;
  linkedLoan: { id: string; person: string; direction: string } | null;
  linkedSubscription: { id: string; name: string } | null;
  auditHistory: Array<{
    id: string;
    action: string;
    summary: string;
    beforeJson: string | null;
    afterJson: string | null;
    createdAt: string;
  }>;
}

export interface LoanRecord {
  id: string;
  person: string;
  direction: 'borrowed' | 'lent';
  principalPaise: number;
  date: string;
  dueDate: string | null;
  accountId: string | null;
  notes: string;
  repayments: { id: string; date: string; amountPaise: number; accountId: string | null; note: string; transactionId: string | null }[];
  createdAt: string;
  deletedAt: string | null;
}

export interface SubscriptionRecord {
  id: string;
  name: string;
  amountPaise: number;
  recurrence: 'monthly' | 'quarterly' | 'yearly' | 'weekly';
  nextRenewalDate: string;
  accountId: string | null;
  category: string;
  active: boolean;
  reminderEnabled: boolean;
  createdAt: string;
  deletedAt: string | null;
}

export interface StudySessionRecord {
  id: string;
  kind: TrackedWorkKind; // Legacy classification preserved for backward compatibility
  activityCategoryId?: string | null;
  activitySubcategoryId?: string | null;
  activityCategoryName?: string;
  activityCategoryColor?: string;
  activityCategoryIcon?: string;
  activitySubcategoryName?: string | null;
  relationshipType?: ActivityRelationshipType;
  date: string; // YYYY-MM-DD
  durationSec: number;
  questionsAttempted: number | null; // ONLY nonnegative int for problem_solving/practice, NO accuracy
  scope: 'semester' | 'gate' | 'others' | 'project' | 'general' | (string & {});
  sectionId?: string | null;
  sectionName?: string | null;
  subjectId: string | null;
  subjectName: string;
  unitId?: string | null;
  unitTitle?: string | null;
  topicId: string | null;
  topicName: string;
  projectId: string | null;
  projectTitle?: string | null;
  milestoneId?: string | null;
  milestoneTitle?: string | null;
  taskId?: string | null;
  taskTitle?: string | null;
  learningItemId: string | null;
  resourceId?: string | null;
  revisionPlanId?: string | null;
  description?: string;
  summary: string;
  difficulty: string;
  nextTopic: string;
  startedAt?: string | null;
  endedAt?: string | null;
  activeSegments?: { startIso: string; endIso: string }[];
  isManual?: boolean;
  plannerActivityId?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  deletedAt: string | null;
}

export interface RevisionPlan {
  id: string;
  scope: 'semester' | 'gate' | 'others' | (string & {});
  sectionId?: string | null;
  subjectId: string | null;
  subjectName: string;
  topicId: string | null;
  topicName: string;
  firstStudiedDate: string; // YYYY-MM-DD
  offsets: number[];
  eligibleDays: number[]; // 0=Sun..6=Sat
  occurrences: {
    index: number;
    offsetDays: number;
    nominalDate: string;
    scheduledDate: string | null; // null if schedule paused (0 eligible days)
    completed: boolean;
    completedAt: string | null;
    recallRating: number | null; // optional 1-5
    durationMin: number | null;
  }[];
  reminderEnabled?: boolean;
  reminderTime?: string | null;
  advanceMinutes?: number;
  preciseTiming?: boolean;
  createdAt: string;
  deletedAt: string | null;
}

export interface PeriodReview {
  id: string;
  periodType: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  periodKey: string; // e.g. 2026-12-13, 2026-W50, 2026-12
  periodLabel: string;
  whatWentWell: string;
  obstacles: string;
  nextImprovements: string;
  metricsSnapshot: Record<string, number | string> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceRecord {
  id: string;
  category: string;
  title: string;
  url: string;
  description: string;
  tags: string[];
  pinned: boolean;
  showInImportantLinks: boolean;
  createdAt: string;
  deletedAt: string | null;
}

export type NoteObjectPlacement = 'inline' | 'wrap' | 'free';
export type NoteBoxDisplayMode = 'expanded' | 'compact' | 'collapsed';
export type NoteObjectKind = 'textbox' | 'embed' | 'note_link' | 'image';
export type EmbedPresentation = 'link' | 'bookmark' | 'embed';
export type NoteLinkPresentation = 'inline' | 'card' | 'preview';
export type NoteImageWrapMode = 'inline' | 'square' | 'top_bottom' | 'free';
export type NoteImageAlign = 'left' | 'center' | 'right';

export interface NoteImageCrop {
  x: number; // normalized 0..1 left offset
  y: number; // normalized 0..1 top offset
  width: number; // normalized >0..1 crop width
  height: number; // normalized >0..1 crop height
}

export interface NoteCanvasObject {
  id: string;
  kind: NoteObjectKind;
  placement: NoteObjectPlacement;
  wrapSide?: 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
  layer: number;
  locked: boolean;
  displayMode: NoteBoxDisplayMode;
  title: string;
  bgColor?: string;
  borderColor?: string;
  // textbox fields
  htmlContent?: string;
  autoHeight?: boolean;
  sharedContentId?: string | null;
  childNoteId?: string | null;
  // embed fields
  url?: string;
  originalUrl?: string;
  embedKind?: 'youtube' | 'image' | 'pdf' | 'github' | 'drive' | 'web';
  embedPresentation?: EmbedPresentation;
  // dedicated image object fields
  imageFileId?: string | null;
  vaultAttachmentId?: string | null;
  imageUrl?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  aspectLocked?: boolean;
  rotation?: number;
  crop?: NoteImageCrop | null;
  wrapMode?: NoteImageWrapMode;
  align?: NoteImageAlign;
  altText?: string;
  originalFileName?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  // note_link fields
  targetNoteId?: string;
  noteLinkPresentation?: NoteLinkPresentation;
}

export interface CorruptedNoteBlockRecord {
  /** Stable deterministic recovery identifier (never generated randomly during render) */
  id: string;
  /** Human-readable reason why the block could not be rendered normally */
  reason: string;
  /** Best-effort original block kind if readable */
  kindHint?: string;
  /** Unmodified raw record preserved across subsequent saves so user data is never lost */
  rawRecord: unknown;
}

export interface NoteWritingRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  htmlContent: string;
  createdAt?: string;
}

export interface NoteDocumentPayload {
  schemaVersion: number;
  flowHtml: string;
  writingRegions?: NoteWritingRegion[];
  objects: NoteCanvasObject[];
  /** Preserved raw records for any unreadable/corrupted blocks so saves never lose user data */
  corruptedBlocks?: CorruptedNoteBlockRecord[];
  canvasWidth: number;
  canvasHeight: number;
}

export interface NoteFolder {
  id: string;
  name: string;
  parentId: string | null;
  archived?: boolean;
  createdAt: string;
  updatedAt?: string;
  deletedAt: string | null;
}

export interface NoteRecord {
  id: string;
  title: string;
  folderId: string | null;
  pinned: boolean;
  parentNoteId: string | null;
  parentBoxId: string | null;
  sharedContentId: string;
  document: NoteDocumentPayload;
  plainTextExcerpt: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ClipboardItem {
  id: string;
  contentType: 'text' | 'html' | 'math' | 'code' | 'url' | 'file_ref' | 'record_ref';
  preview: string;
  payload: string;
  pinned: boolean;
  sourceModule: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  category: 'reminder' | 'activity' | 'revision' | 'subscription' | 'system' | 'mcp_approval';
  route: string | null;
  read: boolean;
  dismissed: boolean;
  snoozedUntil: string | null;
  createdAt: string;
}

export interface ChangeHistoryItem {
  id: string;
  module: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  reversible: boolean;
  undone: boolean;
  redoAvailable?: boolean;
  batchId?: string | null;
  createdAt: string;
}

export interface RecycleBinItem {
  entityType: string;
  id: string;
  title: string;
  originalLocation: string;
  deletedAt: string;
  sourceModule?: string;
  itemKind?: 'file' | 'folder' | 'note' | 'record';
  sizeBytes?: number | null;
  mimeType?: string | null;
  parentId?: string | null;
  parentEntityType?: string | null;
  parentTitle?: string | null;
  parentDeleted?: boolean;
  deleteBatchId?: string | null;
  descendantCount?: number;
  sharedRefCount?: number;
  ownerType?: string | null;
  ownerId?: string | null;
  category?: string | null;
}

export interface RecycleBinDestinationOption {
  id: string | null;
  label: string;
}

export interface RecycleBinRestoreConflict {
  error: 'PARENT_DELETED' | 'NAME_CONFLICT' | 'JOURNAL_CONFLICT';
  message: string;
  entityType: string;
  id: string;
  title: string;
  parentEntityType?: string | null;
  parentId?: string | null;
  parentTitle?: string | null;
  suggestedName?: string;
  availableDestinations?: RecycleBinDestinationOption[];
  modifiedDependentCount?: number;
  unmodifiedDependentCount?: number;
}

export interface StorageStats {
  dataDirectory: string;
  databasePath: string;
  databaseSizeBytes: number;
  managedFilesSizeBytes: number;
  managedFilesCount: number;
  backupsSizeBytes: number;
  backupsCount: number;
  binItemCount: number;
}

export type LinkableEntityType =
  | 'note'
  | 'task'
  | 'event'
  | 'activity'
  | 'project'
  | 'subject'
  | 'unit'
  | 'future_plan'
  | 'revision'
  | 'learning_item'
  | 'inventory_item'
  | 'file'
  | 'bloc_chart'
  | 'bloc_block';

export interface EntityLinkRecord {
  id: string;
  sourceType: LinkableEntityType;
  sourceId: string;
  targetType: LinkableEntityType;
  targetId: string;
  relation: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  // Resolved live peer metadata (canonical title by ID, never stale snapshot)
  peerType: LinkableEntityType;
  peerId: string;
  peerTitle: string;
  peerSubtitle?: string;
  peerModuleId: ModuleId;
  peerStatus: 'active' | 'deleted' | 'missing';
  direction: 'outgoing' | 'incoming';
}

export interface ReminderDeliveryRecord {
  id: string;
  reminderId: string;
  occurrenceKey: string;
  status: 'delivered' | 'dismissed' | 'snoozed' | 'missed' | 'cancelled';
  scheduledFor: string;
  deliveredAt: string | null;
  createdAt: string;
}

export interface SearchResultDeepLink {
  module: string;
  entityType: string;
  entityId: string;
  section?: string;
  tab?: string;
  line?: number;
  params?: Record<string, string>;
  [key: string]: unknown;
}

export interface SearchResultItem {
  id: string;
  entityType: string;
  entityId: string;
  type: string;
  title: string;
  subtitle: string;
  snippet: string;
  route: string;
  module: string;
  category?: string;
  subcategory?: string;
  status?: string;
  priority?: string;
  dueDate?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  sizeBytes?: number | null;
  amountPaise?: number | null;
  score: number;
  matchType: 'exact' | 'prefix' | 'phrase' | 'fts' | 'fuzzy';
  matchedFields: string[];
  deepLink: SearchResultDeepLink;
}

export interface SearchResponseV2 {
  query: string;
  total: number;
  latencyMs: number;
  categoryCounts: Record<string, number>;
  results: SearchResultItem[];
  syntaxWarnings: string[];
  parsedOperators: Record<string, string[]>;
  fuzzyApplied: boolean;
}

export interface SearchHistoryEntry {
  id: string;
  query: string;
  resultCount: number;
  useCount: number;
  lastUsedAt: string;
}

export interface SavedSearchPreset {
  id: string;
  name: string;
  query: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SearchPreviewFile {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes?: number;
  category?: string;
  ownerType?: string;
  ownerId?: string;
  folderId?: string | null;
}
