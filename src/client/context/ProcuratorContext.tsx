import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  COLOR_ENGINE_ALGORITHM_VERSION,
  createDefaultAppearanceConfig,
  resolveAppearance,
  resolveCanonicalActiveThemeId,
  type AdaptiveThemeResult,
} from '../../shared/adaptiveColorEngine';
import {
  buildCanonicalQuickAccessTarget,
  type BreadcrumbSegment,
  type CanonicalQuickAccessTarget,
  canNavigateBack,
  canNavigateForward,
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  navigateBackState,
  navigateForwardState,
  type NavHistoryState,
  type NavLocation,
  pushNavLocation,
  resolveStructuralParent,
  scrubSensitiveNavHistory,
  updateCurrentNavLocation,
} from '../../shared/navigationEngine';
import type { LockScreenAppearance, SecurityStatus } from '../../shared/securityTypes';
import type { ClosedTabItem, TabItem, TabOperatingMode, WindowClosePreference } from '../../shared/tabTypes';
import {
  applyBackgroundTabSuspension,
  buildClosedTabSnapshot,
  resolveStartupWorkspaceModule,
  restoreClosedTabSnapshot,
  scrubAllTabsSensitiveHistory,
  syncTabsWithActiveLocation,
} from '../../shared/tabNavigationEngine';
import {
  consumeSkipRestoreLastViewOnce,
  executeWithStartupRetry,
  sanitizeDiagnosticText,
  STARTUP_STAGE_DISPLAY_NAMES,
  STARTUP_TIMEOUT_DEFAULTS,
  type DesktopStartupInfo,
  type HealthCheckPayload,
  type StartupFailureInfo,
  type StartupStage,
} from '../../shared/startupStateMachine';
import { BUILTIN_THEMES, DEFAULT_PREFERENCES, tokensToCssVars } from '../../shared/themes';
import { isTextEditingElement, isUnmodifiedTypingKey, matchesShortcut } from '../../shared/shortcuts';
import {
  APP_ZOOM_DEFAULT,
  APP_ZOOM_MAX,
  APP_ZOOM_MIN,
  APP_ZOOM_STEP,
  APP_ZOOM_STORAGE_KEY,
  clampZoom,
  computePinchZoomNext,
  computeWheelZoomNext,
  getTouchDistance,
  isInsideLocalZoomSurface,
} from '../../shared/zoomEngine';
import type {
  ActiveSession,
  ActivityCategoryRecord,
  AppearanceConfig,
  AppPreferences,
  CategoryRecord,
  CategoryScope,
  ClipboardItem,
  ConfirmDialogOptions,
  FavouriteColor,
  ImportantLink,
  ModuleId,
  NotificationItem,
  OperationProgressItem,
  OverdueAlertSummary,
  QuickAccessEntry,
  RecentColor,
  SessionQuickAccessResponse,
  StorageStats,
  StudySection,
  ThemeRecord,
  ThemeTokenMap,
  UniversalFileClipboard,
} from '../../shared/types';
import {
  api,
  buildAuthorizedHeaders,
  setInMemoryAppToken,
  setInMemoryVaultToken,
  subscribeLockSignals,
} from '../api';
import { revokeAllTrackedObjectUrls } from '../services/authenticatedFiles';
import { moduleLoaderRegistry } from '../services/moduleLoader';
import {
  drainPendingNativeEvents,
  handleProtocolActivation,
  reconcileAndSyncOfflineSchedules,
  subscribeDesktopProtocolActivation,
  type ProtocolActivationPayload,
} from '../services/offlineNotificationsClient';

export interface ToastNotice {
  id: string;
  message: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
  undoHistoryId?: string;
  redoHistoryId?: string;
  undoBatchId?: string;
}

export interface DeletionConfirmItemSummary {
  name: string;
  kind?: string;
  sizeBytes?: number | null;
}

export interface DeletionConfirmSpec {
  title?: string;
  items: DeletionConfirmItemSummary[];
  folderCount?: number;
  associatedFolders?: string[];
  linkedRecords?: string[];
  consequences?: string[];
  reversibleNote?: string;
  allowSoftDelete?: boolean;
  allowPermanentDelete?: boolean;
  requireStrongConfirmForPermanent?: boolean;
  defaultMode?: 'soft' | 'permanent';
}

export type DeletionConfirmResult = 'soft' | 'permanent' | 'cancel';

export interface UnsavedConfirmSpec {
  title?: string;
  message?: string;
  saveLabel?: string;
  discardLabel?: string;
  continueLabel?: string;
}

export interface CancelOperationConfirmSpec {
  title?: string;
  message?: string;
  impact?: string;
  continueLabel?: string;
  cancelLabel?: string;
}

export interface SimpleConfirmSpec {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'warning' | 'danger' | 'info';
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
  initialLine?: number;
}

export type ActiveUniversalConfirm =
  | {
      kind: 'unsaved';
      spec: UnsavedConfirmSpec;
      options: ConfirmDialogOptions;
      errorMessage?: string | null;
      resolve: (res: 'save' | 'discard' | 'cancel') => void;
    }
  | {
      kind: 'cancel_op';
      spec: CancelOperationConfirmSpec;
      options: ConfirmDialogOptions;
      resolve: (res: 'cancel_op' | 'continue_op') => void;
    }
  | {
      kind: 'delete';
      spec: DeletionConfirmSpec;
      options: ConfirmDialogOptions;
      resolve: (res: DeletionConfirmResult) => void;
    }
  | {
      kind: 'simple';
      spec: SimpleConfirmSpec;
      options: ConfirmDialogOptions;
      resolve: (res: boolean) => void;
    };

export interface NavigateOptions {
  entityId?: string | null;
  label?: string;
  params?: Record<string, string | null | undefined>;
  filterState?: Record<string, string | number | boolean | null | undefined>;
  parentLocation?: Omit<NavLocation, 'parentLocation' | 'breadcrumbs'> | null;
  breadcrumbs?: BreadcrumbSegment[];
  fromSearch?: { query: string; type: string } | null;
  sensitive?: boolean;
  skipTrack?: boolean;
  /** If true, bypasses unsaved-changes confirmation (used internally after user confirms) */
  force?: boolean;
}

export interface UnsavedChangesGuard {
  id: string;
  /** Optional owning tab ID so hidden background tabs do not falsely block navigation in other tabs */
  tabId?: string | null;
  title?: string;
  message: string;
  /** Return false if the destination stays within the guarded item and should not trigger a prompt */
  shouldBlock?: (next: NavLocation | null) => boolean;
  onSave: () => Promise<void> | void;
  onDiscard: () => Promise<void> | void;
}

export interface PendingNavConfirm {
  guard: UnsavedChangesGuard;
  proceed: () => void;
}

interface ProcuratorContextValue {
  loaded: boolean;
  startupStage: StartupStage;
  startupStatusMessage: string;
  startupFailure: StartupFailureInfo | null;
  safeMode: boolean;
  retryStartup: () => void;
  activeModule: ModuleId;
  activeEntityId: string | null;
  currentLocation: NavLocation;
  navHistory: NavHistoryState;
  navigate: (moduleId: ModuleId, opts?: NavigateOptions) => void;
  updateCurrentLocation: (patch: Partial<Omit<NavLocation, 'key' | 'moduleId'>>) => void;
  goBack: () => void;
  goForward: () => void;
  goUp: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoUp: boolean;
  mainScrollContainerRef: React.RefObject<HTMLElement | null>;
  registerUnsavedGuard: (guard: UnsavedChangesGuard) => () => void;
  pendingNavConfirm: PendingNavConfirm | null;
  resolvePendingNavConfirm: (action: 'save' | 'discard' | 'cancel') => Promise<void>;
  searchRestoreContext: { query: string; type: string } | null;
  setSearchRestoreContext: (ctx: { query: string; type: string } | null) => void;
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  appZoom: number;
  zoomHudVisible: boolean;
  setAppZoom: (zoom: number, showHud?: boolean) => void;
  zoomInApp: () => void;
  zoomOutApp: () => void;
  resetAppZoom: () => void;
  themes: ThemeRecord[];
  activeTheme: ThemeRecord;
  // Adaptive Appearance Engine & live preview state
  systemPrefersDark: boolean;
  committedAppearance: AppearanceConfig;
  previewAppearance: AppearanceConfig | null;
  effectiveAppearance: AppearanceConfig;
  resolvedAppearance: AdaptiveThemeResult;
  hasUnsavedAppearanceDraft: boolean;
  setPreviewAppearance: React.Dispatch<React.SetStateAction<AppearanceConfig | null>>;
  commitAppearance: (config: AppearanceConfig, activeThemeId?: string) => Promise<void>;
  cancelAppearancePreview: () => void;
  getWidgetThemeVars: (widgetId: string) => Record<string, string>;
  // Theme library operations
  saveTheme: (theme: ThemeRecord) => Promise<void>;
  createTheme: (theme: Partial<ThemeRecord>) => Promise<ThemeRecord>;
  duplicateTheme: (theme: ThemeRecord, name?: string) => Promise<ThemeRecord>;
  toggleFavouriteTheme: (theme: ThemeRecord) => Promise<void>;
  importTheme: (rawPayload: unknown) => Promise<ThemeRecord>;
  restoreBuiltinThemes: () => Promise<void>;
  deleteTheme: (id: string) => Promise<void>;
  favouriteColors: FavouriteColor[];
  addFavouriteColor: (name: string, hex: string) => Promise<void>;
  removeFavouriteColor: (id: string) => Promise<void>;
  recentColors: RecentColor[];
  recordRecentColor: (name: string, hex: string) => Promise<void>;
  quickAccess: QuickAccessEntry[];
  refreshQuickAccess: () => Promise<QuickAccessEntry[]>;
  activeGuiSessionId: string | null;
  sessionQuickAccess: SessionQuickAccessResponse | null;
  refreshSessionQuickAccess: (view?: 'last_session' | 'current_session') => Promise<SessionQuickAccessResponse | null>;
  pinQuickAccessTarget: (target: CanonicalQuickAccessTarget, pinned: boolean) => Promise<void>;
  togglePinCurrentLocation: () => Promise<void>;
  hideQuickAccessEntry: (targetKey: string, hidden: boolean) => Promise<void>;
  removeQuickAccessEntry: (targetKey: string) => Promise<void>;
  reorderPinnedQuickAccess: (orderedTargetKeys: string[]) => Promise<void>;
  resetQuickAccessHistory: (preservePins?: boolean) => Promise<void>;
  currentQuickAccessTarget: CanonicalQuickAccessTarget | null;
  isCurrentLocationPinned: boolean;
  importantLinks: ImportantLink[];
  refreshImportantLinks: () => Promise<void>;
  activeSession: ActiveSession | null;
  refreshActiveSession: () => Promise<void>;
  notifications: NotificationItem[];
  refreshNotifications: () => Promise<void>;
  clipboard: ClipboardItem[];
  pushClipboard: (payload: string, contentType?: ClipboardItem['contentType'], sourceModule?: string) => Promise<void>;
  refreshClipboard: () => Promise<void>;
  storageStats: StorageStats | null;
  refreshStorageStats: () => Promise<void>;
  categories: CategoryRecord[];
  refreshCategories: () => Promise<CategoryRecord[]>;
  getCategoriesForScope: (
    scope: CategoryScope,
    opts?: { includeArchived?: boolean; includeUncategorized?: boolean }
  ) => CategoryRecord[];
  activityCategories: ActivityCategoryRecord[];
  refreshActivityCategories: () => Promise<ActivityCategoryRecord[]>;
  studySections: StudySection[];
  refreshStudySections: () => Promise<StudySection[]>;
  dataRevision: number;
  bumpDataRevision: () => void;
  toast: (
    message: string,
    tone?: ToastNotice['tone'],
    undoRef?: string | { historyId?: string; redoHistoryId?: string; batchId?: string }
  ) => void;
  toasts: ToastNotice[];
  dismissToast: (id: string) => void;
  // Universal File Clipboard & Operation Progress
  fileClipboard: UniversalFileClipboard | null;
  setFileClipboard: React.Dispatch<React.SetStateAction<UniversalFileClipboard | null>>;
  operations: OperationProgressItem[];
  upsertOperation: (op: OperationProgressItem) => void;
  removeOperation: (id: string) => void;
  // Universal Confirmations
  activeUniversalConfirm: ActiveUniversalConfirm | null;
  setActiveUniversalConfirm: React.Dispatch<React.SetStateAction<ActiveUniversalConfirm | null>>;
  resolveUniversalConfirm: (outcome: 'confirm' | 'secondary' | 'cancel') => void;
  confirmUnsavedChanges: (spec?: UnsavedConfirmSpec) => Promise<'save' | 'discard' | 'cancel'>;
  confirmCancelOperation: (spec?: CancelOperationConfirmSpec) => Promise<'cancel_op' | 'continue_op'>;
  confirmDeletion: (spec: DeletionConfirmSpec) => Promise<DeletionConfirmResult>;
  confirmAction: (spec: SimpleConfirmSpec) => Promise<boolean>;
  undoHistoryById: (historyId: string) => Promise<void>;
  redoHistoryById: (historyId: string) => Promise<void>;
  // Global modals
  searchOpen: boolean;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  advancedSearchOpen: boolean;
  setAdvancedSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  searchPreviewFile: SearchPreviewFile | null;
  setSearchPreviewFile: React.Dispatch<React.SetStateAction<SearchPreviewFile | null>>;
  quickCreateOpen: boolean;
  setQuickCreateOpen: (open: boolean) => void;
  quickCreateInitialType: string | null;
  openQuickCreate: (initialType?: string | null) => void;
  clipboardOpen: boolean;
  setClipboardOpen: (open: boolean) => void;
  notificationsOpen: boolean;
  setNotificationsOpen: (open: boolean) => void;
  recycleBinOpen: boolean;
  setRecycleBinOpen: (open: boolean) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  // Security & Safe Notes Vault state
  securityStatus: SecurityStatus | null;
  lockAppearance: LockScreenAppearance | null;
  appLocked: boolean;
  vaultLocked: boolean;
  vaultSessionEpoch: number;
  mcpPendingApprovalsCount: number;
  mcpRevision: number;
  refreshMcpRevision: () => Promise<void>;
  refreshSecurityStatus: () => Promise<SecurityStatus | null>;
  applySecurityUpdate: (status: SecurityStatus, tokens?: { appToken?: string | null; vaultToken?: string | null }) => void;
  unlockApp: (pin: string) => Promise<void>;
  lockApp: () => Promise<void>;
  recoverAppWithKey: (payload: {
    recoveryKey: string;
    newPin?: string;
    confirmNewPin?: string;
    disableLock?: boolean;
  }) => Promise<void>;
  unlockVault: (pin: string, passphrase?: string) => Promise<void>;
  lockVault: () => Promise<void>;
  registerBeforeLockHook: (fn: () => Promise<void> | void) => () => void;
  tabs: TabItem[];
  activeTabId: string;
  recentlyClosedTabs: ClosedTabItem[];
  openNewTab: (moduleId?: ModuleId, opts?: NavigateOptions & { title?: string; pin?: boolean }) => string;
  closeTab: (tabId: string) => void;
  switchTab: (tabId: string) => void;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  pinTab: (tabId: string) => void;
  unpinTab: (tabId: string) => void;
  duplicateTab: (tabId: string) => void;
  renameTab: (tabId: string, title: string) => void;
  reopenClosedTab: () => void;
  closeOtherTabs: (tabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  operatingMode: TabOperatingMode;
  setOperatingMode: (mode: TabOperatingMode) => void;
  windowClosePreference: WindowClosePreference;
  setWindowClosePreference: (pref: WindowClosePreference) => void;
}

const ProcuratorContext = createContext<ProcuratorContextValue | null>(null);
const TabScopeContext = createContext<string | null>(null);

export const TabScopeProvider: React.FC<{ tabId: string; children: React.ReactNode }> = ({
  tabId,
  children,
}) => <TabScopeContext.Provider value={tabId}>{children}</TabScopeContext.Provider>;

/**
 * Returns true when the calling component is inside the currently active tab
 * (or outside any TabScopeProvider, such as global overlays/header).
 * Hidden background tabs receive `false` so they can pause non-essential timers,
 * animations, and background data refetches until reactivated.
 */
export function useIsTabActive(): boolean {
  const ctx = useContext(ProcuratorContext);
  const scopeTabId = useContext(TabScopeContext);
  if (!scopeTabId || !ctx) return true;
  return ctx.activeTabId === scopeTabId;
}

export const MODULE_LABELS: Record<ModuleId, string> = {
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

function deriveAppearanceFromTheme(theme: ThemeRecord): AppearanceConfig {
  if (theme.config) {
    return {
      ...createDefaultAppearanceConfig(),
      ...theme.config,
      intensity: {
        ...createDefaultAppearanceConfig().intensity,
        ...(theme.config.intensity || {}),
      },
      globalOverrides: { ...(theme.config.globalOverrides || theme.globalOverrides || {}) },
      moduleOverrides: { ...(theme.config.moduleOverrides || theme.moduleOverrides || {}) },
      widgetOverrides: { ...(theme.config.widgetOverrides || theme.widgetOverrides || {}) },
    };
  }
  const base = createDefaultAppearanceConfig();
  return {
    ...base,
    algorithmVersion: theme.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
    basePresetId: 'custom',
    baseSeed: theme.tokens.panelBg || theme.tokens.appBg,
    accentPresetId: 'custom',
    accentSeed: theme.tokens.accent,
    appearanceMode: theme.mode,
    generationMode: 'manual',
    savedTokens: { ...theme.tokens },
    globalOverrides: { ...(theme.globalOverrides || {}) },
    moduleOverrides: { ...(theme.moduleOverrides || {}) },
    widgetOverrides: { ...(theme.widgetOverrides || {}) },
  };
}

export const ProcuratorProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loaded, setLoaded] = useState(false);
  const [startupStage, setStartupStage] = useState<StartupStage>('STARTING');
  const [startupStatusMessage, setStartupStatusMessage] = useState('Starting Procurator...');
  const [startupFailure, setStartupFailure] = useState<StartupFailureInfo | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [safeMode, setSafeMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);
      return qs.get('safeMode') === '1' || qs.get('safe') === '1';
    }
    return false;
  });
  const [navHistory, setNavHistory] = useState<NavHistoryState>(() => createInitialNavState());
  const navHistoryRef = useRef<NavHistoryState>(navHistory);
  navHistoryRef.current = navHistory;

  const [tabs, setTabs] = useState<TabItem[]>(() => [
    {
      id: 'tab-1',
      title: 'Home',
      moduleId: 'home',
      location: createLocation('home', { label: 'Home' }),
      isPinned: true,
      isSuspended: false,
      lastActiveAt: Date.now(),
    },
  ]);
  const tabsRef = useRef<TabItem[]>(tabs);
  tabsRef.current = tabs;
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');
  const activeTabIdRef = useRef<string>(activeTabId);
  activeTabIdRef.current = activeTabId;
  const [recentlyClosedTabs, setRecentlyClosedTabs] = useState<ClosedTabItem[]>([]);
  const tabHistoriesRef = useRef<Map<string, NavHistoryState>>(new Map([['tab-1', createInitialNavState()]]));

  const [operatingMode, setOperatingMode] = useState<TabOperatingMode>('active-desktop');
  const [windowClosePreference, setWindowClosePreference] = useState<WindowClosePreference>('minimize-to-tray');

  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [appZoom, setAppZoomState] = useState<number>(() => {
    if (typeof window === 'undefined') return APP_ZOOM_DEFAULT;
    try {
      const raw = window.localStorage.getItem(APP_ZOOM_STORAGE_KEY);
      if (raw !== null) {
        return clampZoom(Number(raw), APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_DEFAULT);
      }
    } catch {
      // ignore storage errors
    }
    return APP_ZOOM_DEFAULT;
  });
  const appZoomRef = useRef<number>(appZoom);
  appZoomRef.current = appZoom;
  const [zoomHudVisible, setZoomHudVisible] = useState(false);
  const zoomHudTimerRef = useRef<number | null>(null);
  const zoomPersistTimerRef = useRef<number | null>(null);
  const zoomSyncedFromPrefsRef = useRef(false);
  const [themes, setThemes] = useState<ThemeRecord[]>(BUILTIN_THEMES);
  const [previewAppearance, setPreviewAppearance] = useState<AppearanceConfig | null>(null);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [favouriteColors, setFavouriteColors] = useState<FavouriteColor[]>([]);
  const [recentColors, setRecentColors] = useState<RecentColor[]>([]);
  const [quickAccess, setQuickAccess] = useState<QuickAccessEntry[]>([]);
  const [importantLinks, setImportantLinks] = useState<ImportantLink[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [clipboard, setClipboard] = useState<ClipboardItem[]>([]);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [activityCategories, setActivityCategories] = useState<ActivityCategoryRecord[]>([]);
  const [studySections, setStudySections] = useState<StudySection[]>([]);
  const [dataRevision, setDataRevision] = useState(0);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [advancedSearchOpen, setAdvancedSearchOpen] = useState(false);
  const [searchPreviewFile, setSearchPreviewFile] = useState<SearchPreviewFile | null>(null);
  const [searchRestoreContext, setSearchRestoreContext] = useState<{ query: string; type: string } | null>(null);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateInitialType, setQuickCreateInitialType] = useState<string | null>(null);
  const [clipboardOpen, setClipboardOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [recycleBinOpen, setRecycleBinOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fileClipboard, setFileClipboard] = useState<UniversalFileClipboard | null>(null);
  const [operations, setOperations] = useState<OperationProgressItem[]>([]);
  const [activeUniversalConfirm, setActiveUniversalConfirm] = useState<ActiveUniversalConfirm | null>(null);
  const activeUniversalConfirmRef = useRef<ActiveUniversalConfirm | null>(null);
  activeUniversalConfirmRef.current = activeUniversalConfirm;

  // Unsaved-changes guard registry + modal state
  const unsavedGuardsRef = useRef<Map<string, UnsavedChangesGuard>>(new Map());
  const [pendingNavConfirm, setPendingNavConfirm] = useState<PendingNavConfirm | null>(null);
  const mainScrollContainerRef = useRef<HTMLElement | null>(null);

  // Security & Vault states (strictly synchronized with server-authoritative status)
  const [securityStatus, setSecurityStatus] = useState<SecurityStatus | null>(null);
  const [lockAppearance, setLockAppearance] = useState<LockScreenAppearance | null>(null);
  const [appLocked, setAppLocked] = useState(false);
  const [vaultLocked, setVaultLocked] = useState(true);
  const [vaultSessionEpoch, setVaultSessionEpoch] = useState(0);
  const [mcpPendingApprovalsCount, setMcpPendingApprovalsCount] = useState(0);
  const [mcpRevision, setMcpRevision] = useState(0);
  const lastMcpRevisionRef = useRef<number | null>(null);

  const beforeLockHooksRef = useRef<Set<() => Promise<void> | void>>(new Set());
  const lastUserActivityMonoRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);
  const lastTickWallRef = useRef<number>(Date.now());
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const syncBroadcastRef = useRef<BroadcastChannel | null>(null);
  const workspaceLoadedRef = useRef(false);
  const mcpRevisionInFlightRef = useRef(false);
  const sseConnectedRef = useRef(false);
  const sseSeqRef = useRef(0);
  const [activeGuiSessionId, setActiveGuiSessionId] = useState<string | null>(null);
  const activeGuiSessionIdRef = useRef<string | null>(null);
  activeGuiSessionIdRef.current = activeGuiSessionId;
  const [sessionQuickAccess, setSessionQuickAccess] = useState<SessionQuickAccessResponse | null>(null);
  const pendingProtocolActivationRef = useRef<ProtocolActivationPayload | null>(null);
  const offlineReconcileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navSeqRef = useRef<number>(0);
  const visitTrackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRoutePrefTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appLockedRef = useRef(appLocked);
  appLockedRef.current = appLocked;
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;

  useEffect(() => {
    return () => {
      if (visitTrackTimerRef.current) clearTimeout(visitTrackTimerRef.current);
      if (lastRoutePrefTimerRef.current) clearTimeout(lastRoutePrefTimerRef.current);
      if (offlineReconcileTimerRef.current) clearTimeout(offlineReconcileTimerRef.current);
    };
  }, []);

  const currentLocation = useMemo(() => getCurrentLocation(navHistory), [navHistory]);
  const activeModule = currentLocation.moduleId;
  // Navigation history is canonical for the selected tab. Synchronize tab metadata
  // for every route change, including Back/Forward, startup restore and lock scrubs,
  // and enforce LRU background tab suspension without touching dirty tabs.
  useEffect(() => {
    tabHistoriesRef.current.set(activeTabId, navHistory);
    setTabs((prev) => {
      const synced = syncTabsWithActiveLocation(prev, activeTabId, currentLocation, MODULE_LABELS);
      return applyBackgroundTabSuspension(synced, activeTabId);
    });
  }, [activeTabId, navHistory, currentLocation]);
  const activeEntityId = currentLocation.entityId ?? null;
  const canGoBack = canNavigateBack(navHistory);
  const canGoForward = canNavigateForward(navHistory);
  const canGoUp = useMemo(() => resolveStructuralParent(currentLocation) !== null, [currentLocation]);

  // Listen to OS system dark/light preference changes dynamically
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  const toast = useCallback(
    (
      message: string,
      tone: ToastNotice['tone'] = 'info',
      undoRef?: string | { historyId?: string; redoHistoryId?: string; batchId?: string }
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const undoHistoryId = typeof undoRef === 'string' ? undoRef : undoRef?.historyId;
      const redoHistoryId = typeof undoRef === 'object' && undoRef ? undoRef.redoHistoryId : undefined;
      const undoBatchId = typeof undoRef === 'object' && undoRef ? undoRef.batchId : undefined;
      const hasUndo = Boolean(undoHistoryId || redoHistoryId || undoBatchId);
      setToasts((prev) => [...prev.slice(-3), { id, message, tone, undoHistoryId, redoHistoryId, undoBatchId }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, hasUndo ? 10000 : 4000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const bumpDataRevision = useCallback(() => {
    setDataRevision((n) => n + 1);
    api.get<QuickAccessEntry[]>('/api/quick-access').then(setQuickAccess).catch(() => {});
    try {
      syncBroadcastRef.current?.postMessage({ type: 'data-mutated', ts: Date.now() });
    } catch {
      // ignore broadcast errors in restricted environments
    }
    if (!appLockedRef.current && loadedRef.current) {
      if (offlineReconcileTimerRef.current) clearTimeout(offlineReconcileTimerRef.current);
      offlineReconcileTimerRef.current = setTimeout(() => {
        void reconcileAndSyncOfflineSchedules().catch(() => {});
      }, 300);
    }
  }, []);

  const upsertOperation = useCallback((op: OperationProgressItem) => {
    setOperations((prev) => {
      const exists = prev.some((x) => x.id === op.id);
      if (exists) return prev.map((x) => (x.id === op.id ? op : x));
      return [...prev, op];
    });
  }, []);

  const removeOperation = useCallback((id: string) => {
    setOperations((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const resolveUniversalConfirm = useCallback((outcome: 'confirm' | 'secondary' | 'cancel') => {
    const current = activeUniversalConfirmRef.current;
    if (!current) return;
    setActiveUniversalConfirm(null);
    if (current.kind === 'unsaved') {
      if (outcome === 'confirm') current.resolve('save');
      else if (outcome === 'secondary') current.resolve('discard');
      else current.resolve('cancel');
      return;
    }
    if (current.kind === 'cancel_op') {
      current.resolve(outcome === 'confirm' ? 'cancel_op' : 'continue_op');
      return;
    }
    if (current.kind === 'delete') {
      const allowSoft = current.spec.allowSoftDelete !== false;
      const allowPerm = current.spec.allowPermanentDelete !== false;
      const preferPerm = !allowSoft || (allowPerm && current.spec.defaultMode === 'permanent');
      if (outcome === 'confirm') {
        current.resolve(preferPerm ? 'permanent' : 'soft');
      } else if (outcome === 'secondary' && allowSoft && allowPerm) {
        current.resolve(preferPerm ? 'soft' : 'permanent');
      } else {
        current.resolve('cancel');
      }
      return;
    }
    current.resolve(outcome === 'confirm');
  }, []);

  const confirmUnsavedChanges = useCallback(
    (spec: UnsavedConfirmSpec = {}) =>
      new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
        const options: ConfirmDialogOptions = {
          title: spec.title || 'Unsaved Changes',
          message: spec.message || 'Save your changes before leaving, or discard them?',
          variant: 'warning',
          confirmLabel: spec.saveLabel || 'Save Changes',
          secondaryLabel: spec.discardLabel || 'Discard',
          cancelLabel: spec.continueLabel || 'Keep Editing',
        };
        setActiveUniversalConfirm({ kind: 'unsaved', spec, options, resolve });
      }),
    []
  );

  const confirmCancelOperation = useCallback(
    (spec: CancelOperationConfirmSpec = {}) =>
      new Promise<'cancel_op' | 'continue_op'>((resolve) => {
        const options: ConfirmDialogOptions = {
          title: spec.title || 'Cancel Active Operation?',
          message: [spec.message || 'An operation is currently running.', spec.impact].filter(Boolean).join('\n\n'),
          variant: 'warning',
          confirmLabel: spec.cancelLabel || 'Cancel Operation',
          cancelLabel: spec.continueLabel || 'Continue',
        };
        setActiveUniversalConfirm({ kind: 'cancel_op', spec, options, resolve });
      }),
    []
  );

  const confirmDeletion = useCallback(
    (spec: DeletionConfirmSpec) =>
      new Promise<DeletionConfirmResult>((resolve) => {
        const allowSoft = spec.allowSoftDelete !== false;
        const allowPerm = spec.allowPermanentDelete !== false;
        const preferPerm = !allowSoft || (allowPerm && spec.defaultMode === 'permanent');
        const names = (spec.items || []).map((it) => (it.kind ? `${it.name} (${it.kind})` : it.name));
        const extraDetails = [
          spec.reversibleNote,
          ...(spec.consequences || []),
          ...(spec.linkedRecords || []).map((r) => `Linked: ${r}`),
        ]
          .filter(Boolean)
          .join('\n');
        const message =
          extraDetails ||
          (preferPerm
            ? `Permanently delete ${names.length === 1 ? `"${names[0]}"` : `${names.length} items`}? This action cannot be undone.`
            : `Move ${names.length === 1 ? `"${names[0]}"` : `${names.length} items`} to the Recycle Bin?`);
        const options: ConfirmDialogOptions = {
          title: spec.title || (preferPerm ? 'Confirm Permanent Deletion' : 'Move to Recycle Bin?'),
          message,
          variant: 'danger',
          confirmLabel: preferPerm ? 'Delete Permanently' : 'Move to Recycle Bin',
          secondaryLabel: allowSoft && allowPerm ? (preferPerm ? 'Move to Recycle Bin' : 'Delete Permanently') : undefined,
          cancelLabel: 'Cancel',
          affectedItems: names,
        };
        setActiveUniversalConfirm({ kind: 'delete', spec, options, resolve });
      }),
    []
  );

  const confirmAction = useCallback(
    (spec: SimpleConfirmSpec) =>
      new Promise<boolean>((resolve) => {
        const options: ConfirmDialogOptions = {
          title: spec.title,
          message: spec.message,
          variant: spec.tone || 'warning',
          confirmLabel: spec.confirmLabel || 'Confirm',
          cancelLabel: spec.cancelLabel || 'Cancel',
        };
        setActiveUniversalConfirm({ kind: 'simple', spec, options, resolve });
      }),
    []
  );

  const openQuickCreate = useCallback((initialType?: string | null) => {
    setQuickCreateInitialType(initialType || null);
    setQuickCreateOpen(true);
  }, []);

  const registerBeforeLockHook = useCallback((fn: () => Promise<void> | void) => {
    beforeLockHooksRef.current.add(fn);
    return () => {
      beforeLockHooksRef.current.delete(fn);
    };
  }, []);

  const syncTabsUnsavedFlags = useCallback(() => {
    const dirtyTabs = new Set<string>();
    for (const guard of unsavedGuardsRef.current.values()) {
      if (guard.tabId) dirtyTabs.add(guard.tabId);
    }
    setTabs((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        const dirty = dirtyTabs.has(t.id);
        if (Boolean(t.hasUnsavedChanges) === dirty) return t;
        changed = true;
        return { ...t, hasUnsavedChanges: dirty };
      });
      return changed ? next : prev;
    });
  }, []);

  const registerUnsavedGuard = useCallback(
    (guard: UnsavedChangesGuard) => {
      const storageKey = `${guard.tabId || 'global'}::${guard.id}`;
      unsavedGuardsRef.current.set(storageKey, guard);
      syncTabsUnsavedFlags();
      return () => {
        unsavedGuardsRef.current.delete(storageKey);
        syncTabsUnsavedFlags();
      };
    },
    [syncTabsUnsavedFlags]
  );

  const findBlockingGuard = useCallback(
    (target: NavLocation | null, forTabId?: string | null): UnsavedChangesGuard | null => {
      const targetTab = forTabId ?? activeTabIdRef.current;
      for (const guard of unsavedGuardsRef.current.values()) {
        if (guard.tabId && targetTab && guard.tabId !== targetTab) {
          continue;
        }
        if (!guard.shouldBlock || guard.shouldBlock(target)) {
          return guard;
        }
      }
      return null;
    },
    []
  );

  const resolvePendingNavConfirm = useCallback(
    async (action: 'save' | 'discard' | 'cancel') => {
      const pending = pendingNavConfirm;
      if (!pending) return;
      if (action === 'cancel') {
        setPendingNavConfirm(null);
        return;
      }
      if (action === 'save') {
        try {
          await pending.guard.onSave();
          setPendingNavConfirm(null);
          pending.proceed();
        } catch (err) {
          toast(err instanceof Error ? err.message : 'Save failed — remaining on current page so changes are not lost.', 'error');
        }
        return;
      }
      if (action === 'discard') {
        await pending.guard.onDiscard();
        setPendingNavConfirm(null);
        pending.proceed();
      }
    },
    [pendingNavConfirm, toast]
  );

  // Protect browser/Electron window close if any unsaved changes or active file/backup operation exists
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasDirty = unsavedGuardsRef.current.size > 0;
      const hasRunningOp = operations.some((op) => op.status === 'running' || op.status === 'paused');
      if (hasDirty || hasRunningOp) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [operations]);

  const restoreScrollPosition = useCallback((scrollTop?: number) => {
    if (typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      if (mainScrollContainerRef.current) {
        mainScrollContainerRef.current.scrollTop = typeof scrollTop === 'number' ? scrollTop : 0;
      }
    });
  }, []);

  const captureCurrentScroll = useCallback(() => {
    const scrollTop = mainScrollContainerRef.current?.scrollTop ?? 0;
    setNavHistory((prev) => updateCurrentNavLocation(prev, { scrollTop }));
  }, []);

  const scrubSensitiveAcrossAllTabs = useCallback(() => {
    const scrubbedActive = scrubSensitiveNavHistory(navHistoryRef.current);
    tabHistoriesRef.current.set(activeTabIdRef.current, scrubbedActive);
    const { tabs: scrubbedTabs, histories: scrubbedHistories } = scrubAllTabsSensitiveHistory(
      tabsRef.current,
      tabHistoriesRef.current,
      MODULE_LABELS
    );
    tabHistoriesRef.current = scrubbedHistories;
    setTabs(scrubbedTabs);
    setNavHistory(scrubbedHistories.get(activeTabIdRef.current) || scrubbedActive);
  }, []);

  const clearProtectedWorkspaceState = useCallback(() => {
    setQuickAccess([]);
    setImportantLinks([]);
    setActiveSession(null);
    setNotifications([]);
    setClipboard([]);
    setStorageStats(null);
    setCategories([]);
    setStudySections([]);
    setSearchOpen(false);
    setAdvancedSearchOpen(false);
    setSearchPreviewFile(null);
    setSearchRestoreContext(null);
    setQuickCreateOpen(false);
    setClipboardOpen(false);
    setNotificationsOpen(false);
    setRecycleBinOpen(false);
    setHistoryOpen(false);
    setPendingNavConfirm(null);
    setPreviewAppearance(null);
    setMcpPendingApprovalsCount(0);
    setMcpRevision(0);
    lastMcpRevisionRef.current = null;
    // Revoke all temporary protected file object URLs immediately on workspace lock/clear
    revokeAllTrackedObjectUrls();
    // Scrub any sensitive navigation entries (e.g., Safe Notes) across all tabs on lock
    scrubSensitiveAcrossAllTabs();
    workspaceLoadedRef.current = false;
  }, [scrubSensitiveAcrossAllTabs]);

  const applySecurityUpdate = useCallback(
    (status: SecurityStatus, tokens?: { appToken?: string | null; vaultToken?: string | null }) => {
      if (tokens && 'appToken' in tokens) {
        setInMemoryAppToken(tokens.appToken ?? null);
      }
      if (tokens && 'vaultToken' in tokens) {
        setInMemoryVaultToken(tokens.vaultToken ?? null);
      }
      setSecurityStatus(status);
      setAppLocked(status.appLocked);
      setVaultLocked(status.vaultLocked);
      setVaultSessionEpoch(status.vaultSessionEpoch);
    },
    []
  );

  const loadWorkspaceBootstrap = useCallback(
    async (restoreRoute = true, opts?: { signal?: AbortSignal; timeoutMs?: number }) => {
      const bootNavSeq = navSeqRef.current;
      const reqOpts = { signal: opts?.signal, timeoutMs: opts?.timeoutMs ?? 15_000 };
      const [data, catList] = await Promise.all([
        api.get<{
          preferences: AppPreferences;
          themes: ThemeRecord[];
          favouriteColors: FavouriteColor[];
          recentColors: RecentColor[];
          quickAccess: QuickAccessEntry[];
          importantLinks: ImportantLink[];
          activeSession: ActiveSession | null;
          notifications: NotificationItem[];
          clipboard: ClipboardItem[];
          activityCategories?: ActivityCategoryRecord[];
          studySections?: StudySection[];
          storageStats: StorageStats;
        }>('/api/bootstrap', reqOpts),
        api.get<CategoryRecord[]>('/api/categories?includeArchived=true', reqOpts).catch(() => [] as CategoryRecord[]),
      ]);

      const actCatList = Array.isArray(data.activityCategories)
        ? data.activityCategories
        : await api
            .get<ActivityCategoryRecord[]>('/api/activity-categories?includeArchived=true', reqOpts)
            .catch(() => [] as ActivityCategoryRecord[]);
      const sectionList = Array.isArray(data.studySections)
        ? data.studySections
        : await api
            .get<StudySection[]>('/api/study-hub/sections?includeArchived=true', reqOpts)
            .catch(() => null);

      const withValidId = <T extends { id?: unknown }>(list: unknown): T[] =>
        Array.isArray(list)
          ? list.filter((item): item is T => Boolean(item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' && String((item as { id?: unknown }).id).trim().length > 0))
          : [];

      const validThemes = withValidId<ThemeRecord>(data.themes);
      const validFavColors = withValidId<FavouriteColor>(data.favouriteColors);
      const validRecentColors = Array.isArray(data.recentColors)
        ? data.recentColors.filter((item): item is RecentColor => Boolean(item && typeof item === 'object' && typeof item.hex === 'string'))
        : [];
      const validQuickAccess = Array.isArray(data.quickAccess)
        ? data.quickAccess.filter((item): item is QuickAccessEntry => Boolean(item && typeof item === 'object' && typeof item.targetKey === 'string'))
        : [];
      const validImportantLinks = withValidId<ImportantLink>(data.importantLinks);
      const validNotifications = withValidId<NotificationItem>(data.notifications);
      const validClipboard = withValidId<ClipboardItem>(data.clipboard);
      const validCategories = withValidId<CategoryRecord>(catList);
      const validActCategories = withValidId<ActivityCategoryRecord>(actCatList);
      const validSections = withValidId<StudySection>(sectionList || []);

    if (data.preferences && typeof data.preferences === 'object') {
      setPreferences({ ...DEFAULT_PREFERENCES, ...data.preferences });
    }
    setThemes(validThemes.length > 0 ? validThemes : BUILTIN_THEMES);
    setFavouriteColors(validFavColors);
    setRecentColors(validRecentColors);
    setQuickAccess(validQuickAccess);
    setImportantLinks(validImportantLinks);
    setActiveSession(
      data.activeSession && typeof data.activeSession === 'object' && typeof data.activeSession.id === 'string'
        ? data.activeSession
        : null
    );
    setNotifications(validNotifications);
    setClipboard(validClipboard);
    setStorageStats(data.storageStats || null);
    setCategories(validCategories);
    setActivityCategories(validActCategories);
    setStudySections(validSections);
    workspaceLoadedRef.current = true;

    if (restoreRoute && navSeqRef.current === bootNavSeq) {
      const skipRestoreOnce = consumeSkipRestoreLastViewOnce();
      const prefs = data.preferences || DEFAULT_PREFERENCES;
      const initialMod = resolveStartupWorkspaceModule(prefs, MODULE_LABELS, skipRestoreOnce);
      const initialHist = createInitialNavState(
        createLocation(initialMod, {
          label: MODULE_LABELS[initialMod] || 'Home',
        })
      );
      navSeqRef.current += 1;
      moduleLoaderRegistry.beginNavigation(initialMod);
      tabHistoriesRef.current.set(activeTabIdRef.current, initialHist);
      setNavHistory(initialHist);
    }
  }, []);

  const refreshSecurityStatus = useCallback(async (): Promise<SecurityStatus | null> => {
    try {
      const status = await api.get<SecurityStatus & { appToken?: string }>('/api/security/status');
      if (status.appToken) {
        setInMemoryAppToken(status.appToken);
      }
      applySecurityUpdate(status);
      return status;
    } catch {
      return null;
    }
  }, [applySecurityUpdate]);

  const retryStartup = useCallback(() => {
    setStartupFailure(null);
    setLoaded(false);
    setStartupStage('STARTING');
    setStartupStatusMessage('Starting Procurator...');
    setStartupAttempt((n) => n + 1);
  }, []);

  // Security-first, fail-closed startup state machine:
  // CHECKING_DATABASE (/api/health) -> INITIALIZING_SECURITY (/api/security/status) -> LOADING_WORKSPACE (/api/bootstrap if unlocked) -> RENDERER_READY -> READY | FAILED
  useEffect(() => {
    let active = true;
    const startupAbort = new AbortController();
    const startedAt = Date.now();
    const timeline: string[] = [];

    const desktopApi = (typeof window !== 'undefined'
      ? (window as unknown as {
          procuratorDesktop?: {
            isDesktop?: boolean;
            getInfo?: () => Promise<DesktopStartupInfo>;
            reportStartupProgress?: (stage: StartupStage, message: string) => Promise<boolean>;
            reportStartupFailed?: (failure: StartupFailureInfo) => Promise<boolean>;
          };
        }).procuratorDesktop
      : undefined);

    let currentStage: StartupStage = 'CHECKING_DATABASE';

    const setStage = (stage: StartupStage, message: string) => {
      currentStage = stage;
      timeline.push(`[+${Date.now() - startedAt}ms] ${stage}: ${message}`);
      if (!active) return;
      setStartupStage(stage);
      setStartupStatusMessage(message);
      if (desktopApi && typeof desktopApi.reportStartupProgress === 'function') {
        desktopApi.reportStartupProgress(stage, message).catch((err) => {
          console.warn('[Startup] Failed to report startup progress via IPC:', err);
        });
      }
    };

    const rendererWatchdog = setTimeout(() => {
      if (!active) return;
      const failure: StartupFailureInfo = {
        failedStage: currentStage,
        failedStageLabel: STARTUP_STAGE_DISPLAY_NAMES[currentStage] || currentStage,
        errorCode: 'STARTUP_RENDERER_TIMEOUT',
        message: `Workspace initialization timed out while in stage ${STARTUP_STAGE_DISPLAY_NAMES[currentStage] || currentStage}.`,
        elapsedMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
        diagnostics: timeline.join('\n'),
      };
      active = false;
      startupAbort.abort();
      setStartupStage('FAILED');
      setStartupStatusMessage('Unable to initialize workspace.');
      setStartupFailure(failure);
      if (desktopApi && typeof desktopApi.reportStartupFailed === 'function') {
        desktopApi.reportStartupFailed(failure).catch((err) => {
          console.error('[Startup] Failed to report startup timeout via IPC:', err);
        });
      }
    }, STARTUP_TIMEOUT_DEFAULTS.rendererInitMs);

    (async () => {
      try {
        // Detect desktop safe mode flag if available
        if (desktopApi && typeof desktopApi.getInfo === 'function') {
          try {
            const info = await desktopApi.getInfo();
            if (active && info && typeof info.safeMode === 'boolean' && info.safeMode) {
              setSafeMode(true);
            }
          } catch (err) {
            console.warn('[Startup] Unable to query desktop shell info:', err);
          }
        }

        // Stage 1: Verify backend + database connectivity with bounded retry on cold-start stalls
        setStage('CHECKING_DATABASE', 'Connecting to database...');
        const health = await executeWithStartupRetry<HealthCheckPayload>(
          ({ timeoutMs, signal }) =>
            api.get<HealthCheckPayload>('/api/health', { timeoutMs, signal }),
          {
            totalBudgetMs: STARTUP_TIMEOUT_DEFAULTS.rendererStageBudgetMs,
            attemptTimeoutsMs: [10000, 12000, 12000],
            retryDelayMs: 350,
            signal: startupAbort.signal,
            isResultReady: (payload) => Boolean(payload && payload.ok && payload.dbConnected),
            onRetry: ({ attempt, maxAttempts }) => {
              if (!active) return;
              const msg = `Connecting to database (retry ${attempt + 1}/${maxAttempts})...`;
              timeline.push(`[+${Date.now() - startedAt}ms] CHECKING_DATABASE: ${msg}`);
              setStartupStatusMessage(msg);
            },
          }
        );
        if (!active) return;
        if (!health || !health.ok || !health.dbConnected) {
          throw new Error('Local database reported unhealthy status.');
        }
        if (health.safeMode) {
          setSafeMode(true);
        }

        // Stage 2: Security & database compatibility check BEFORE fetching any private workspace data
        setStage('INITIALIZING_SECURITY', 'Checking database compatibility...');
        const secStatus = await executeWithStartupRetry<SecurityStatus & { appToken?: string }>(
          ({ timeoutMs, signal }) =>
            api.get<SecurityStatus & { appToken?: string }>('/api/security/status', { timeoutMs, signal }),
          {
            totalBudgetMs: STARTUP_TIMEOUT_DEFAULTS.rendererStageBudgetMs,
            attemptTimeoutsMs: [10000, 12000, 12000],
            retryDelayMs: 350,
            signal: startupAbort.signal,
            onRetry: ({ attempt, maxAttempts }) => {
              if (!active) return;
              const msg = `Checking security status (retry ${attempt + 1}/${maxAttempts})...`;
              timeline.push(`[+${Date.now() - startedAt}ms] INITIALIZING_SECURITY: ${msg}`);
              setStartupStatusMessage(msg);
            },
          }
        );
        if (!active) return;

        // Only fetch non-sensitive lock screen appearance during boot when App Lock is actually active
        if (secStatus.appLocked) {
          const lockAppStyle = await api
            .get<LockScreenAppearance>('/api/security/lock-appearance', {
              timeoutMs: 8000,
              signal: startupAbort.signal,
            })
            .catch(() => null);
          if (!active) return;
          if (lockAppStyle) setLockAppearance(lockAppStyle);
        }

        if (secStatus.appToken) {
          setInMemoryAppToken(secStatus.appToken);
        }
        applySecurityUpdate(secStatus);

        // Stage 3: Load workspace preferences & data ONLY if unlocked (never bypass App Lock!)
        if (!secStatus.appLocked) {
          setStage('LOADING_WORKSPACE', 'Loading preferences...');
          await executeWithStartupRetry<void>(
            ({ timeoutMs, signal }) => loadWorkspaceBootstrap(true, { timeoutMs, signal }),
            {
              totalBudgetMs: STARTUP_TIMEOUT_DEFAULTS.rendererStageBudgetMs,
              attemptTimeoutsMs: [12000, 14000, 14000],
              retryDelayMs: 350,
              signal: startupAbort.signal,
              onRetry: ({ attempt, maxAttempts }) => {
                if (!active) return;
                const msg = `Loading workspace data (retry ${attempt + 1}/${maxAttempts})...`;
                timeline.push(`[+${Date.now() - startedAt}ms] LOADING_WORKSPACE: ${msg}`);
                setStartupStatusMessage(msg);
              },
            }
          );
          if (!active) return;
        }

        // Stage 4: Renderer ready -> Ready (never declared on error!)
        setStage('RENDERER_READY', 'Preparing workspace...');
        clearTimeout(rendererWatchdog);
        if (!active) return;
        setStartupFailure(null);
        setStartupStage('READY');
        setStartupStatusMessage('Workspace ready.');
        setLoaded(true);
      } catch (err) {
        clearTimeout(rendererWatchdog);
        if (!active) return;
        const errMessage = sanitizeDiagnosticText(
          err instanceof Error ? err.message : String(err || 'Unknown initialization error')
        );
        const errorCode =
          currentStage === 'CHECKING_DATABASE'
            ? 'STARTUP_DATABASE_UNREACHABLE'
            : currentStage === 'INITIALIZING_SECURITY'
            ? 'STARTUP_SECURITY_INIT_FAILED'
            : currentStage === 'LOADING_WORKSPACE'
            ? 'STARTUP_WORKSPACE_LOAD_FAILED'
            : 'STARTUP_BOOTSTRAP_FAILED';

        const failure: StartupFailureInfo = {
          failedStage: currentStage,
          failedStageLabel: STARTUP_STAGE_DISPLAY_NAMES[currentStage] || currentStage,
          errorCode,
          message: errMessage,
          elapsedMs: Date.now() - startedAt,
          timestamp: new Date().toISOString(),
          diagnostics: timeline.join('\n'),
        };

        console.error('[Startup] Bootstrap failed (fail-closed):', failure);
        setLoaded(false);
        setStartupStage('FAILED');
        setStartupStatusMessage('Unable to initialize workspace.');
        setStartupFailure(failure);

        if (desktopApi && typeof desktopApi.reportStartupFailed === 'function') {
          desktopApi.reportStartupFailed(failure).catch((ipcErr) => {
            console.error('[Startup] Failed to report startup failure via IPC:', ipcErr);
          });
        }
      }
    })();

    return () => {
      active = false;
      startupAbort.abort();
      clearTimeout(rendererWatchdog);
    };
  }, [applySecurityUpdate, loadWorkspaceBootstrap, startupAttempt]);

  // Apply lock-screen appearance CSS variables immediately when locked (so lock screen matches user's theme!)
  useLayoutEffect(() => {
    if (!appLocked || !lockAppearance?.tokens) return;
    const vars = tokensToCssVars(lockAppearance.tokens as unknown as ThemeTokenMap);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    if (lockAppearance.resolvedMode === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [appLocked, lockAppearance]);

  const flushBeforeLockHooks = useCallback(async () => {
    const hooks = Array.from(beforeLockHooksRef.current);
    for (const fn of hooks) {
      try {
        await fn();
      } catch {
        // Never block locking if a hook fails
      }
    }
  }, []);

  const lockVault = useCallback(async () => {
    await flushBeforeLockHooks();
    setInMemoryVaultToken(null);
    setVaultLocked(true);
    setVaultSessionEpoch((n) => n + 1);
    // Remove Safe Notes entries from all tabs' histories immediately on vault lock
    scrubSensitiveAcrossAllTabs();
    try {
      const res = await api.post<{ status: SecurityStatus }>('/api/security/vault/lock', {});
      applySecurityUpdate(res.status, { vaultToken: null });
    } catch {
      // keep locked locally
    }
    try {
      broadcastRef.current?.postMessage({ type: 'vault-locked' });
    } catch {
      // ignore broadcast errors
    }
  }, [applySecurityUpdate, flushBeforeLockHooks, scrubSensitiveAcrossAllTabs]);

  const lockApp = useCallback(async () => {
    await flushBeforeLockHooks();
    try {
      const style = await api.get<LockScreenAppearance>('/api/security/lock-appearance');
      setLockAppearance(style);
    } catch {
      // non-fatal
    }
    try {
      const res = await api.post<{ status: SecurityStatus }>('/api/security/app/lock', {});
      applySecurityUpdate(res.status, { appToken: null, vaultToken: null });
    } catch {
      setInMemoryAppToken(null);
      setInMemoryVaultToken(null);
      setAppLocked(true);
      setVaultLocked(true);
    }
    clearProtectedWorkspaceState();
    revokeAllTrackedObjectUrls();
    const desktopApi = (typeof window !== 'undefined'
      ? (window as unknown as {
          procuratorDesktop?: {
            cleanupExternalFiles?: () => Promise<boolean>;
          };
        }).procuratorDesktop
      : undefined);
    if (desktopApi && typeof desktopApi.cleanupExternalFiles === 'function') {
      void desktopApi.cleanupExternalFiles().catch(() => {});
    }
    try {
      broadcastRef.current?.postMessage({ type: 'app-locked' });
    } catch {
      // ignore
    }
  }, [applySecurityUpdate, clearProtectedWorkspaceState, flushBeforeLockHooks]);

  const unlockApp = useCallback(
    async (pin: string) => {
      const res = await api.post<{ appToken: string; status: SecurityStatus }>('/api/security/app/unlock', { pin });
      applySecurityUpdate(res.status, { appToken: res.appToken, vaultToken: null });
      lastUserActivityMonoRef.current = performance.now();
      await loadWorkspaceBootstrap(!workspaceLoadedRef.current);
    },
    [applySecurityUpdate, loadWorkspaceBootstrap]
  );

  const recoverAppWithKey = useCallback(
    async (payload: {
      recoveryKey: string;
      newPin?: string;
      confirmNewPin?: string;
      disableLock?: boolean;
    }) => {
      const res = await api.post<{ appToken: string; status: SecurityStatus }>('/api/security/app/recover', payload);
      applySecurityUpdate(res.status, { appToken: res.appToken || null, vaultToken: null });
      lastUserActivityMonoRef.current = performance.now();
      await loadWorkspaceBootstrap(true);
    },
    [applySecurityUpdate, loadWorkspaceBootstrap]
  );

  const unlockVault = useCallback(
    async (pin: string, passphrase?: string) => {
      const res = await api.post<{ vaultToken: string; status: SecurityStatus }>('/api/security/vault/unlock', {
        pin,
        passphrase,
      });
      applySecurityUpdate(res.status, { vaultToken: res.vaultToken });
      lastUserActivityMonoRef.current = performance.now();
    },
    [applySecurityUpdate]
  );

  // Subscribe to 423 server lock signals & cross-tab BroadcastChannel synchronization
  useEffect(() => {
    const unsub = subscribeLockSignals((kind) => {
      if (kind === 'app') {
        setAppLocked(true);
        setVaultLocked(true);
        clearProtectedWorkspaceState();
      } else if (kind === 'vault') {
        setVaultLocked(true);
        setVaultSessionEpoch((n) => n + 1);
        scrubSensitiveAcrossAllTabs();
      }
    });

    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('procurator-security');
      broadcastRef.current = ch;
      ch.onmessage = (ev) => {
        if (ev.data?.type === 'app-locked') {
          setInMemoryAppToken(null);
          setInMemoryVaultToken(null);
          setAppLocked(true);
          setVaultLocked(true);
          clearProtectedWorkspaceState();
        } else if (ev.data?.type === 'vault-locked') {
          setInMemoryVaultToken(null);
          setVaultLocked(true);
          setVaultSessionEpoch((n) => n + 1);
          scrubSensitiveAcrossAllTabs();
        }
      };

      const syncCh = new BroadcastChannel('procurator-sync');
      syncBroadcastRef.current = syncCh;
      syncCh.onmessage = (ev) => {
        if (ev.data?.type === 'data-mutated') {
          setDataRevision((n) => n + 1);
          api.get<ActiveSession | null>('/api/sessions/active', { timeoutMs: 10_000 }).then(setActiveSession).catch(() => {});
          api.get<ImportantLink[]>('/api/important-links', { timeoutMs: 10_000 }).then(setImportantLinks).catch(() => {});
          api.get<NotificationItem[]>('/api/notifications', { timeoutMs: 10_000 }).then(setNotifications).catch(() => {});
        }
      };

      return () => {
        unsub();
        ch.close();
        syncCh.close();
        broadcastRef.current = null;
        syncBroadcastRef.current = null;
      };
    }

    return unsub;
  }, [clearProtectedWorkspaceState, scrubSensitiveAcrossAllTabs]);

  const refreshMcpRevision = useCallback(async () => {
    if (appLocked || safeMode || mcpRevisionInFlightRef.current) return;
    mcpRevisionInFlightRef.current = true;
    try {
      const res = await api.get<{
        revision: number;
        pendingApprovalsCount: number;
        appLocked: boolean;
      }>('/api/mcp/revision', { timeoutMs: 5_000 });
      setMcpPendingApprovalsCount(res.pendingApprovalsCount || 0);
      setMcpRevision(res.revision || 0);
      if (lastMcpRevisionRef.current !== null && res.revision > lastMcpRevisionRef.current) {
        setDataRevision((n) => n + 1);
        api.get<ActiveSession | null>('/api/sessions/active', { timeoutMs: 10_000 }).then(setActiveSession).catch(() => {});
        api.get<ImportantLink[]>('/api/important-links', { timeoutMs: 10_000 }).then(setImportantLinks).catch(() => {});
        api.get<NotificationItem[]>('/api/notifications', { timeoutMs: 10_000 }).then(setNotifications).catch(() => {});
      }
      lastMcpRevisionRef.current = res.revision;
    } catch {
      // ignore transient poll errors
    } finally {
      mcpRevisionInFlightRef.current = false;
    }
  }, [appLocked, safeMode]);

  // Lightweight fallback MCP revision poll (runs only as a 15s safety net when SSE is disconnected)
  useEffect(() => {
    if (!loaded || appLocked || safeMode) return;
    void refreshMcpRevision();
    const timer = setInterval(() => {
      if (sseConnectedRef.current && document.visibilityState === 'visible') return;
      void refreshMcpRevision();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loaded, appLocked, safeMode, refreshMcpRevision]);

  // Real user-interaction monotonic inactivity monitor + sleep-gap detection + visibility lock
  useEffect(() => {
    const cfg = securityStatus?.config;
    if (!cfg || (!cfg.appLockEnabled && !cfg.vaultEnabled)) return;

    let lastMouseMark = 0;
    const markActivity = (e?: Event) => {
      const nowMono = performance.now();
      if (e?.type === 'mousemove') {
        if (nowMono - lastMouseMark < 1000) return;
        lastMouseMark = nowMono;
      }
      lastUserActivityMonoRef.current = nowMono;
    };

    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    for (const ev of events) {
      window.addEventListener(ev, markActivity, { passive: true });
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (cfg.appLockEnabled && !appLocked && (cfg.appInactivityMinutes === 0 || cfg.lockOnMinimize)) {
          void lockApp();
        }
      } else {
        const nowWall = Date.now();
        if (nowWall - lastTickWallRef.current > 60_000) {
          if (cfg.vaultEnabled && !vaultLocked) void lockVault();
          if (cfg.appLockEnabled && cfg.lockOnSleep && !appLocked) void lockApp();
        }
        lastTickWallRef.current = nowWall;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    lastTickWallRef.current = Date.now();
    const interval = setInterval(() => {
      const nowWall = Date.now();
      const wallJumpMs = nowWall - lastTickWallRef.current;
      lastTickWallRef.current = nowWall;

      if (wallJumpMs > 60_000) {
        if (cfg.vaultEnabled && !vaultLocked) {
          void lockVault();
        }
        if (cfg.appLockEnabled && cfg.lockOnSleep && !appLocked) {
          void lockApp();
          return;
        }
      }

      const idleMs = performance.now() - lastUserActivityMonoRef.current;

      if (cfg.vaultEnabled && !vaultLocked && cfg.vaultInactivityMinutes > 0) {
        if (idleMs >= cfg.vaultInactivityMinutes * 60_000) {
          void lockVault();
        }
      }

      if (cfg.appLockEnabled && !appLocked && cfg.appInactivityMinutes > 0) {
        if (idleMs >= cfg.appInactivityMinutes * 60_000) {
          void lockApp();
        }
      }
    }, 5_000);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const ev of events) {
        window.removeEventListener(ev, markActivity);
      }
    };
  }, [securityStatus?.config, appLocked, vaultLocked, lockApp, lockVault]);

  const activeTheme = useMemo<ThemeRecord>(() => {
    const matched = themes.find((t) => t.id === preferences.activeThemeId);
    if (matched) return matched;
    if (
      preferences.activeThemeId === 'custom' ||
      preferences.activeAppearance?.basePresetId === 'custom' ||
      preferences.activeAppearance?.accentPresetId === 'custom'
    ) {
      const cfg = preferences.activeAppearance || createDefaultAppearanceConfig();
      const resolved = resolveAppearance(cfg, { systemPrefersDark });
      const customHex =
        cfg.accentPresetId === 'custom'
          ? cfg.accentSeed
          : cfg.basePresetId === 'custom'
          ? cfg.baseSeed
          : cfg.accentSeed;
      return {
        id: 'custom',
        name: `Custom (${customHex})`,
        description: 'Custom adaptive colour theme',
        mode: resolved.resolvedMode,
        isBuiltin: false,
        algorithmVersion: cfg.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
        config: cfg,
        tokens: resolved.resolvedTokens,
        globalOverrides: cfg.globalOverrides || {},
        moduleOverrides: cfg.moduleOverrides || {},
        widgetOverrides: cfg.widgetOverrides || {},
        createdAt: '',
        updatedAt: '',
      };
    }
    return themes[0] || BUILTIN_THEMES[0];
  }, [themes, preferences.activeThemeId, preferences.activeAppearance, systemPrefersDark]);

  const activeThemeIdRef = useRef<string>(preferences.activeThemeId);
  activeThemeIdRef.current = preferences.activeThemeId;

  const committedAppearance = useMemo<AppearanceConfig>(() => {
    if (preferences.activeAppearance) {
      const saved = preferences.activeAppearance;
      const merged: AppearanceConfig = {
        ...createDefaultAppearanceConfig(),
        ...saved,
        intensity: {
          ...createDefaultAppearanceConfig().intensity,
          ...(saved.intensity || {}),
        },
        globalOverrides: saved.globalOverrides || {},
        moduleOverrides: saved.moduleOverrides || {},
        widgetOverrides: saved.widgetOverrides || {},
      };
      if (!merged.lastCustomBaseSeed && merged.basePresetId === 'custom' && merged.baseSeed) {
        merged.lastCustomBaseSeed = merged.baseSeed.slice(0, 7).toUpperCase();
      }
      if (!merged.lastCustomAccentSeed && merged.accentPresetId === 'custom' && merged.accentSeed) {
        merged.lastCustomAccentSeed = merged.accentSeed.slice(0, 7).toUpperCase();
      }
      return merged;
    }
    return deriveAppearanceFromTheme(activeTheme);
  }, [preferences.activeAppearance, activeTheme]);

  const effectiveAppearance = previewAppearance ?? committedAppearance;

  const resolvedAppearance = useMemo(
    () =>
      resolveAppearance(effectiveAppearance, {
        systemPrefersDark,
        moduleId: activeModule,
      }),
    [effectiveAppearance, systemPrefersDark, activeModule]
  );

  // Apply resolved 4-level CSS custom properties & mode to document root synchronously before paint
  useLayoutEffect(() => {
    const vars = tokensToCssVars(resolvedAppearance.resolvedTokens);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    if (resolvedAppearance.resolvedMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.dataset.fontScale = preferences.fontSize || 'normal';
    root.dataset.density = preferences.density || 'normal';
  }, [resolvedAppearance, preferences.fontSize, preferences.density]);

  const getWidgetThemeVars = useCallback(
    (widgetId: string): Record<string, string> => {
      const widgetResolved = resolveAppearance(effectiveAppearance, {
        systemPrefersDark,
        moduleId: 'home',
        widgetId,
      });
      return tokensToCssVars(widgetResolved.resolvedTokens);
    },
    [effectiveAppearance, systemPrefersDark]
  );

  const lastTrackedTargetRef = useRef<{ key: string; at: number } | null>(null);
  const prefSeqRef = useRef<number>(0);

  const refreshQuickAccess = useCallback(async (): Promise<QuickAccessEntry[]> => {
    try {
      const qa = await api.get<QuickAccessEntry[]>('/api/quick-access');
      setQuickAccess(qa);
      return qa;
    } catch {
      return [];
    }
  }, []);

  const currentQuickAccessTarget = useMemo(
    () =>
      buildCanonicalQuickAccessTarget(currentLocation, {
        trackExactPages: preferences.quickAccessPreferences?.trackExactPages !== false,
      }),
    [currentLocation, preferences.quickAccessPreferences?.trackExactPages]
  );

  const isCurrentLocationPinned = useMemo(() => {
    if (!currentQuickAccessTarget) return false;
    return quickAccess.some(
      (q) => q.pinned && (q.targetKey === currentQuickAccessTarget.targetKey || q.route === currentQuickAccessTarget.route)
    );
  }, [currentQuickAccessTarget, quickAccess]);

  const refreshSessionQuickAccess = useCallback(
    async (viewOverride?: 'last_session' | 'current_session'): Promise<SessionQuickAccessResponse | null> => {
      try {
        const prefMode = preferences.quickAccessPreferences?.mode;
        const view = viewOverride || (prefMode === 'current_session' ? 'current_session' : 'last_session');
        const limit = preferences.quickAccessPreferences?.maxShortcuts ?? 8;
        const qs = new URLSearchParams({ view, limit: String(limit) });
        if (activeGuiSessionIdRef.current) {
          qs.set('activeSessionId', activeGuiSessionIdRef.current);
        }
        const data = await api.get<SessionQuickAccessResponse>(`/api/quick-access/sessions?${qs.toString()}`);
        setSessionQuickAccess(data);
        return data;
      } catch {
        return null;
      }
    },
    [preferences.quickAccessPreferences?.mode, preferences.quickAccessPreferences?.maxShortcuts]
  );

  const trackVisit = useCallback(
    (loc: NavLocation, skipTrack?: boolean) => {
      // NEVER record Safe Notes / sensitive views in quick access or persistent lastVisitedRoute
      if (loc.sensitive) return;
      const capturedSeq = navSeqRef.current;

      if (!skipTrack && loc.moduleId !== 'home') {
        const canonical = buildCanonicalQuickAccessTarget(loc, {
          trackExactPages: preferences.quickAccessPreferences?.trackExactPages !== false,
        });
        if (canonical) {
          const nowMs = Date.now();
          const last = lastTrackedTargetRef.current;
          // Deduplicate consecutive identical visits within a short burst (prevents double counting on quick updates)
          if (!last || last.key !== canonical.targetKey || nowMs - last.at > 1500) {
            lastTrackedTargetRef.current = { key: canonical.targetKey, at: nowMs };
            const visitPayload = {
              targetKey: canonical.targetKey,
              route: canonical.route,
              moduleId: canonical.moduleId,
              destType: canonical.destType,
              entityId: canonical.entityId,
              params: canonical.params,
              label: canonical.label,
              parentBreadcrumb: canonical.parentBreadcrumb,
            };
            // Coalesce rapid navigation bursts (180ms) so fast module switching never saturates
            // the local HTTP/1.1 connection pool while lazy JS chunks are loading.
            if (visitTrackTimerRef.current) clearTimeout(visitTrackTimerRef.current);
            visitTrackTimerRef.current = setTimeout(() => {
              visitTrackTimerRef.current = null;
              if (appLockedRef.current || navSeqRef.current !== capturedSeq) return;
              api
                .post<QuickAccessEntry[]>('/api/quick-access/visit', visitPayload, { timeoutMs: 8_000 })
                .then((qa) => {
                  if (!appLockedRef.current) setQuickAccess(qa);
                })
                .catch(() => {});
              api
                .post<{ sessionId: string }>(
                  '/api/quick-access/session/visit',
                  {
                    ...visitPayload,
                    sessionId: activeGuiSessionIdRef.current,
                    origin: 'human_gui',
                  },
                  { timeoutMs: 8_000 }
                )
                .then((res) => {
                  if (!appLockedRef.current && res?.sessionId && res.sessionId !== activeGuiSessionIdRef.current) {
                    activeGuiSessionIdRef.current = res.sessionId;
                    setActiveGuiSessionId(res.sessionId);
                  }
                })
                .catch(() => {});
            }, 180);
          }
        }
      }

      // Debounce lastVisitedRoute persistence so rapid module switching doesn't fire N concurrent
      // PUT /api/preferences requests or trigger redundant full-context preference re-renders.
      if (lastRoutePrefTimerRef.current) clearTimeout(lastRoutePrefTimerRef.current);
      lastRoutePrefTimerRef.current = setTimeout(() => {
        lastRoutePrefTimerRef.current = null;
        if (appLockedRef.current || navSeqRef.current !== capturedSeq) return;
        api
          .put<AppPreferences>('/api/preferences', { lastVisitedRoute: loc.moduleId }, { timeoutMs: 8_000 })
          .then(() => {
            if (navSeqRef.current !== capturedSeq) return;
            setPreferences((prev) =>
              prev.lastVisitedRoute === loc.moduleId ? prev : { ...prev, lastVisitedRoute: loc.moduleId }
            );
          })
          .catch(() => {});
      }, 450);
    },
    [preferences.quickAccessPreferences?.trackExactPages]
  );

  const pinQuickAccessTarget = useCallback(async (target: CanonicalQuickAccessTarget, pinned: boolean) => {
    const qa = await api.post<QuickAccessEntry[]>('/api/quick-access/pin', {
      targetKey: target.targetKey,
      route: target.route,
      moduleId: target.moduleId,
      destType: target.destType,
      entityId: target.entityId,
      params: target.params,
      label: target.label,
      parentBreadcrumb: target.parentBreadcrumb,
      pinned,
    });
    setQuickAccess(qa);
  }, []);

  const togglePinCurrentLocation = useCallback(async () => {
    if (!currentQuickAccessTarget) return;
    const nextPinned = !isCurrentLocationPinned;
    await pinQuickAccessTarget(currentQuickAccessTarget, nextPinned);
  }, [currentQuickAccessTarget, isCurrentLocationPinned, pinQuickAccessTarget]);

  const hideQuickAccessEntry = useCallback(async (targetKey: string, hidden: boolean) => {
    const qa = await api.put<QuickAccessEntry[]>('/api/quick-access/visibility', { targetKey, hidden });
    setQuickAccess(qa);
  }, []);

  const removeQuickAccessEntry = useCallback(async (targetKey: string) => {
    const qa = await api.del<QuickAccessEntry[]>(
      `/api/quick-access/entry?targetKey=${encodeURIComponent(targetKey)}`
    );
    setQuickAccess(qa);
  }, []);

  const reorderPinnedQuickAccess = useCallback(async (orderedTargetKeys: string[]) => {
    const qa = await api.post<QuickAccessEntry[]>('/api/quick-access/reorder', { orderedTargetKeys });
    setQuickAccess(qa);
  }, []);

  const resetQuickAccessHistory = useCallback(async (preservePins = true) => {
    const qa = await api.post<QuickAccessEntry[]>('/api/quick-access/reset', { preservePins });
    setQuickAccess(qa);
  }, []);

  const updateCurrentLocation = useCallback((patch: Partial<Omit<NavLocation, 'key' | 'moduleId'>>) => {
    const currentTabId = activeTabIdRef.current;
    setNavHistory((prev) => {
      const nextHist = updateCurrentNavLocation(prev, patch);
      tabHistoriesRef.current.set(currentTabId, nextHist);
      return nextHist;
    });
    // Committed history is synchronized to the selected tab by the effect above.
  }, []);

  const openNewTab = useCallback((moduleId: ModuleId = 'home', opts?: NavigateOptions & { title?: string; pin?: boolean }) => {
    tabHistoriesRef.current.set(activeTabIdRef.current, navHistoryRef.current);
    const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const loc = createLocation(moduleId, {
      entityId: opts?.entityId ?? null,
      label: opts?.label || MODULE_LABELS[moduleId],
      params: opts?.params,
      filterState: opts?.filterState,
    });
    const title = opts?.title || loc.label || MODULE_LABELS[moduleId];
    const newTab: TabItem = {
      id: tabId,
      title,
      moduleId,
      location: loc,
      isPinned: Boolean(opts?.pin),
      isSuspended: false,
      lastActiveAt: Date.now(),
    };
    const initialHist = createInitialNavState(loc);
    navSeqRef.current += 1;
    moduleLoaderRegistry.beginNavigation(moduleId);
    tabHistoriesRef.current.set(tabId, initialHist);
    activeTabIdRef.current = tabId;
    navHistoryRef.current = initialHist;
    setTabs((prev) => applyBackgroundTabSuspension([...prev, newTab], tabId));
    setActiveTabId(tabId);
    setNavHistory(initialHist);
    return tabId;
  }, []);

  const switchTab = useCallback((tabId: string) => {
    const currentActiveId = activeTabIdRef.current;
    if (tabId === currentActiveId) return;
    tabHistoriesRef.current.set(currentActiveId, navHistoryRef.current);
    const targetTab = tabsRef.current.find((t) => t.id === tabId);
    if (!targetTab) return;
    const hist = tabHistoriesRef.current.get(tabId) || createInitialNavState(targetTab.location);
    const targetLoc = getCurrentLocation(hist);
    navSeqRef.current += 1;
    moduleLoaderRegistry.beginNavigation(targetLoc.moduleId);
    tabHistoriesRef.current.set(tabId, hist);
    activeTabIdRef.current = tabId;
    navHistoryRef.current = hist;
    setActiveTabId(tabId);
    setNavHistory(hist);
    setTabs((prev) =>
      applyBackgroundTabSuspension(
        prev.map((t) => (t.id === tabId ? { ...t, isSuspended: false, lastActiveAt: Date.now() } : t)),
        tabId
      )
    );
  }, []);

  const performCloseTab = useCallback((tabId: string) => {
    const currentTabs = tabsRef.current;
    if (currentTabs.length <= 1) return;
    const idx = currentTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const closingTab = currentTabs[idx];
    const currentActiveId = activeTabIdRef.current;
    if (tabId === currentActiveId) {
      tabHistoriesRef.current.set(tabId, navHistoryRef.current);
    }
    const closingSnapshot = buildClosedTabSnapshot(closingTab, tabHistoriesRef.current.get(tabId));
    const newTabs = currentTabs.filter((t) => t.id !== tabId);
    setRecentlyClosedTabs((prev) => [closingSnapshot, ...prev].slice(0, 20));
    tabHistoriesRef.current.delete(tabId);

    if (tabId === currentActiveId) {
      const nextTab = newTabs[Math.max(0, idx - 1)];
      if (nextTab) {
        const hist = tabHistoriesRef.current.get(nextTab.id) || createInitialNavState(nextTab.location);
        const nextLoc = getCurrentLocation(hist);
        navSeqRef.current += 1;
        moduleLoaderRegistry.beginNavigation(nextLoc.moduleId);
        tabHistoriesRef.current.set(nextTab.id, hist);
        activeTabIdRef.current = nextTab.id;
        navHistoryRef.current = hist;
        setActiveTabId(nextTab.id);
        setNavHistory(hist);
        setTabs(
          applyBackgroundTabSuspension(
            newTabs.map((t) => (t.id === nextTab.id ? { ...t, isSuspended: false, lastActiveAt: Date.now() } : t)),
            nextTab.id
          )
        );
        return;
      }
    }
    setTabs(applyBackgroundTabSuspension(newTabs, currentActiveId));
  }, []);

  const closeTab = useCallback(
    (tabId: string) => {
      const currentTabs = tabsRef.current;
      if (currentTabs.length <= 1) return;
      if (!currentTabs.some((t) => t.id === tabId)) return;
      const guard = findBlockingGuard(null, tabId);
      if (guard) {
        setPendingNavConfirm({
          guard,
          proceed: () => performCloseTab(tabId),
        });
        return;
      }
      performCloseTab(tabId);
    },
    [findBlockingGuard, performCloseTab]
  );

  const reorderTabs = useCallback((fromIndex: number, toIndex: number) => {
    setTabs((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, removed);
      return copy;
    });
  }, []);

  const pinTab = useCallback((tabId: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, isPinned: true } : t)));
  }, []);

  const unpinTab = useCallback((tabId: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, isPinned: false } : t)));
  }, []);

  const duplicateTab = useCallback((tabId: string) => {
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (!tab) return;
    openNewTab(tab.moduleId, {
      entityId: tab.location.entityId,
      label: tab.location.label || MODULE_LABELS[tab.moduleId],
      params: tab.location.params,
      filterState: tab.location.filterState,
      title: `${tab.title} (Copy)`,
    });
  }, [openNewTab]);

  const renameTab = useCallback((tabId: string, title: string) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, title } : t)));
  }, []);

  const reopenClosedTab = useCallback(() => {
    if (recentlyClosedTabs.length === 0) return;
    const [lastClosed, ...rest] = recentlyClosedTabs;
    setRecentlyClosedTabs(rest);
    tabHistoriesRef.current.set(activeTabIdRef.current, navHistoryRef.current);
    const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const { tab: restoredTab, history: restoredHist } = restoreClosedTabSnapshot(lastClosed, tabId);
    navSeqRef.current += 1;
    moduleLoaderRegistry.beginNavigation(restoredTab.moduleId);
    tabHistoriesRef.current.set(tabId, restoredHist);
    activeTabIdRef.current = tabId;
    navHistoryRef.current = restoredHist;
    setTabs((prev) => applyBackgroundTabSuspension([...prev, restoredTab], tabId));
    setActiveTabId(tabId);
    setNavHistory(restoredHist);
  }, [recentlyClosedTabs]);

  const closeOtherTabs = useCallback(
    (tabId: string) => {
      const currentTabs = tabsRef.current;
      const currentActiveId = activeTabIdRef.current;
      tabHistoriesRef.current.set(currentActiveId, navHistoryRef.current);
      const removed: TabItem[] = [];
      let skippedDirtyCount = 0;
      const kept = currentTabs.filter((t) => {
        if (t.id === tabId || t.isPinned) return true;
        if (findBlockingGuard(null, t.id)) {
          skippedDirtyCount += 1;
          return true;
        }
        removed.push(t);
        return false;
      });
      if (removed.length > 0) {
        const snapshots = removed
          .slice()
          .reverse()
          .map((r) => buildClosedTabSnapshot(r, tabHistoriesRef.current.get(r.id)));
        setRecentlyClosedTabs((prev) => [...snapshots, ...prev].slice(0, 20));
        for (const r of removed) {
          tabHistoriesRef.current.delete(r.id);
        }
        setTabs(kept);
      }
      if (skippedDirtyCount > 0) {
        toast(`Kept ${skippedDirtyCount} tab${skippedDirtyCount === 1 ? '' : 's'} with unsaved changes open`, 'info');
      }
      if (currentActiveId !== tabId) {
        switchTab(tabId);
      }
    },
    [findBlockingGuard, switchTab, toast]
  );

  const closeTabsToRight = useCallback(
    (tabId: string) => {
      const currentTabs = tabsRef.current;
      const idx = currentTabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const currentActiveId = activeTabIdRef.current;
      tabHistoriesRef.current.set(currentActiveId, navHistoryRef.current);
      const removed: TabItem[] = [];
      let skippedDirtyCount = 0;
      const kept = currentTabs.filter((t, i) => {
        if (i <= idx || t.isPinned) return true;
        if (findBlockingGuard(null, t.id)) {
          skippedDirtyCount += 1;
          return true;
        }
        removed.push(t);
        return false;
      });
      if (removed.length > 0) {
        const snapshots = removed
          .slice()
          .reverse()
          .map((r) => buildClosedTabSnapshot(r, tabHistoriesRef.current.get(r.id)));
        setRecentlyClosedTabs((prev) => [...snapshots, ...prev].slice(0, 20));
        for (const r of removed) {
          tabHistoriesRef.current.delete(r.id);
        }
        setTabs(kept);
      }
      if (skippedDirtyCount > 0) {
        toast(`Kept ${skippedDirtyCount} tab${skippedDirtyCount === 1 ? '' : 's'} with unsaved changes open`, 'info');
      }
      if (!kept.some((t) => t.id === currentActiveId)) {
        switchTab(tabId);
      }
    },
    [findBlockingGuard, switchTab, toast]
  );

  const navigate = useCallback(
    (moduleId: ModuleId, opts?: NavigateOptions) => {
      const nextLoc = createLocation(moduleId, {
        entityId: opts?.entityId ?? null,
        label: opts?.label || MODULE_LABELS[moduleId],
        params: opts?.params,
        filterState: opts?.filterState,
        parentLocation: opts?.parentLocation,
        breadcrumbs: opts?.breadcrumbs,
        fromSearch: opts?.fromSearch ?? null,
        sensitive: opts?.sensitive,
      });

      const current = getCurrentLocation(navHistoryRef.current);
      const execute = () => {
        const currentTabId = activeTabIdRef.current;
        if (current.key !== nextLoc.key) {
          captureCurrentScroll();
        }
        navSeqRef.current += 1;
        moduleLoaderRegistry.beginNavigation(moduleId);
        setNavHistory((prev) => {
          const nextHist = pushNavLocation(prev, nextLoc);
          tabHistoriesRef.current.set(currentTabId, nextHist);
          navHistoryRef.current = nextHist;
          return nextHist;
        });
        setTabs((prev) =>
          applyBackgroundTabSuspension(
            prev.map((t) =>
              t.id === currentTabId
                ? {
                    ...t,
                    moduleId,
                    location: nextLoc,
                    title: nextLoc.label || MODULE_LABELS[moduleId],
                    isSuspended: false,
                    lastActiveAt: Date.now(),
                  }
                : t
            ),
            currentTabId
          )
        );
        if (current.key !== nextLoc.key) {
          restoreScrollPosition(0);
          trackVisit(nextLoc, opts?.skipTrack);
        }
      };

      const guardTabId = activeTabIdRef.current;
      if (!opts?.force && current.key !== nextLoc.key) {
        const guard = findBlockingGuard(nextLoc, guardTabId);
        if (guard) {
          setPendingNavConfirm({ guard, proceed: execute });
          return;
        }
      }

      execute();
    },
    [activeTabId, captureCurrentScroll, findBlockingGuard, restoreScrollPosition, trackVisit]
  );

  const runOfflineNotificationLifecycleSync = useCallback(async () => {
    if (!loaded || appLocked || safeMode) return;
    try {
      const summary = await api
        .post<OverdueAlertSummary>('/api/notifications/scheduler/overdue-summary', {})
        .catch(() => null);
      if (summary && summary.totalMissed > 0) {
        api.get<NotificationItem[]>('/api/notifications').then(setNotifications).catch(() => {});
        toast(
          `${summary.totalMissed} scheduled alert${summary.totalMissed === 1 ? '' : 's'} occurred while Procurator was closed`,
          'info'
        );
      }

      const navOpts = {
        onNavigate: (target: { moduleId: ModuleId; entityId?: string | null; params?: Record<string, string> }) => {
          navigate(target.moduleId, {
            entityId: target.entityId ?? null,
            params: target.params,
          });
        },
        onActionApplied: (act: string) => {
          setDataRevision((n) => n + 1);
          api.get<NotificationItem[]>('/api/notifications').then(setNotifications).catch(() => {});
          if (act === 'snooze_10') toast('Snoozed notification for 10 minutes', 'info');
          else if (act === 'mark_done') toast('Marked item done from notification', 'success');
        },
        onActionRejected: (msg: string) => {
          toast(msg, 'warning');
        },
      };

      const mutated = await drainPendingNativeEvents(navOpts);
      if (pendingProtocolActivationRef.current) {
        const queued = pendingProtocolActivationRef.current;
        pendingProtocolActivationRef.current = null;
        await handleProtocolActivation(queued, navOpts);
      }

      const syncRes = await reconcileAndSyncOfflineSchedules();
      if (mutated && syncRes) {
        api.get<NotificationItem[]>('/api/notifications').then(setNotifications).catch(() => {});
      }
    } catch {
      // ignore non-fatal sync error during lifecycle resume
    }
  }, [loaded, appLocked, safeMode, navigate, toast]);

  useEffect(() => {
    const unsub = subscribeDesktopProtocolActivation((act) => {
      if (appLockedRef.current || !loadedRef.current) {
        pendingProtocolActivationRef.current = act;
        return;
      }
      void handleProtocolActivation(act, {
        onNavigate: (target) => {
          navigate(target.moduleId, {
            entityId: target.entityId ?? null,
            params: target.params,
          });
        },
        onActionApplied: (actionName) => {
          setDataRevision((n) => n + 1);
          api.get<NotificationItem[]>('/api/notifications').then(setNotifications).catch(() => {});
          if (actionName === 'snooze_10') toast('Snoozed notification for 10 minutes', 'info');
          else if (actionName === 'mark_done') toast('Marked item done from notification', 'success');
        },
        onActionRejected: (msg) => {
          toast(msg, 'warning');
        },
      });
    });

    const onNativeOpened = () => {
      if (!appLockedRef.current && loadedRef.current) {
        void runOfflineNotificationLifecycleSync();
      }
    };
    window.addEventListener('procurator:native-notification-opened', onNativeOpened);
    return () => {
      unsub();
      window.removeEventListener('procurator:native-notification-opened', onNativeOpened);
    };
  }, [navigate, toast, runOfflineNotificationLifecycleSync]);

  useEffect(() => {
    if (!loaded || appLocked || safeMode) return;
    void runOfflineNotificationLifecycleSync();

    const onVisibility = () => {
      if (!document.hidden) {
        void runOfflineNotificationLifecycleSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loaded, appLocked, safeMode, runOfflineNotificationLifecycleSync]);

  const goBack = useCallback(() => {
    const state = navHistoryRef.current;
    if (!canNavigateBack(state)) return;
    const current = getCurrentLocation(state);
    const target = state.entries[state.index - 1];

    const execute = () => {
      const currentTabId = activeTabIdRef.current;
      const fromSearch = current.fromSearch;
      const scrollTop = mainScrollContainerRef.current?.scrollTop ?? 0;
      navSeqRef.current += 1;
      if (target) moduleLoaderRegistry.beginNavigation(target.moduleId);
      setNavHistory((prev) => {
        const withScroll = updateCurrentNavLocation(prev, { scrollTop });
        const nextHist = navigateBackState(withScroll);
        tabHistoriesRef.current.set(currentTabId, nextHist);
        navHistoryRef.current = nextHist;
        return nextHist;
      });
      restoreScrollPosition(target?.scrollTop);
      if (fromSearch) {
        setSearchRestoreContext(fromSearch);
        setSearchOpen(true);
      } else if (target && !target.sensitive && target.moduleId !== 'home') {
        trackVisit(target, false);
      }
    };

    const guard = findBlockingGuard(target || null, activeTabIdRef.current);
    if (guard) {
      setPendingNavConfirm({ guard, proceed: execute });
      return;
    }
    execute();
  }, [activeTabId, findBlockingGuard, restoreScrollPosition, trackVisit]);

  const goForward = useCallback(() => {
    const state = navHistoryRef.current;
    if (!canNavigateForward(state)) return;
    const target = state.entries[state.index + 1];

    const execute = () => {
      const currentTabId = activeTabIdRef.current;
      const scrollTop = mainScrollContainerRef.current?.scrollTop ?? 0;
      navSeqRef.current += 1;
      if (target) moduleLoaderRegistry.beginNavigation(target.moduleId);
      setNavHistory((prev) => {
        const withScroll = updateCurrentNavLocation(prev, { scrollTop });
        const nextHist = navigateForwardState(withScroll);
        tabHistoriesRef.current.set(currentTabId, nextHist);
        navHistoryRef.current = nextHist;
        return nextHist;
      });
      restoreScrollPosition(target?.scrollTop);
      if (target && !target.sensitive && target.moduleId !== 'home') {
        trackVisit(target, false);
      }
    };

    const guard = findBlockingGuard(target || null, activeTabIdRef.current);
    if (guard) {
      setPendingNavConfirm({ guard, proceed: execute });
      return;
    }
    execute();
  }, [activeTabId, findBlockingGuard, restoreScrollPosition, trackVisit]);

  const goUp = useCallback(() => {
    const current = getCurrentLocation(navHistoryRef.current);
    const parent = resolveStructuralParent(current);
    if (!parent) return;

    navigate(parent.moduleId, {
      entityId: parent.entityId ?? null,
      label: parent.label,
      params: parent.params,
      filterState: parent.filterState,
      skipTrack: true,
    });
  }, [navigate]);

  const updatePreferences = useCallback(async (patch: Partial<AppPreferences>) => {
    const seq = ++prefSeqRef.current;
    const updated = await api.put<AppPreferences>('/api/preferences', patch);
    if (seq === prefSeqRef.current) {
      setPreferences(updated);
    } else {
      setPreferences((prev) => ({ ...prev, ...patch }));
    }
    if (patch.quickAccessPreferences !== undefined) {
      api.get<QuickAccessEntry[]>('/api/quick-access').then(setQuickAccess).catch(() => {});
    }
    if (patch.activeAppearance !== undefined || patch.activeThemeId !== undefined) {
      api.get<LockScreenAppearance>('/api/security/lock-appearance').then(setLockAppearance).catch(() => {});
    }
  }, []);

  const commitAppearance = useCallback(
    async (config: AppearanceConfig, activeThemeId?: string) => {
      const seq = ++prefSeqRef.current;
      const resolvedThemeId =
        activeThemeId !== undefined
          ? activeThemeId
          : resolveCanonicalActiveThemeId(config, activeThemeIdRef.current);
      const patch: Partial<AppPreferences> = {
        activeAppearance: config,
        activeThemeId: resolvedThemeId,
      };
      const updated = await api.put<AppPreferences>('/api/preferences', patch);
      if (seq === prefSeqRef.current) {
        setPreferences(updated);
        setPreviewAppearance(null);
      }
      api.get<LockScreenAppearance>('/api/security/lock-appearance').then(setLockAppearance).catch(() => {});
    },
    []
  );

  const cancelAppearancePreview = useCallback(() => {
    setPreviewAppearance(null);
  }, []);

  const saveTheme = useCallback(async (theme: ThemeRecord) => {
    const saved = await api.put<ThemeRecord>(`/api/themes/${theme.id}`, theme);
    setThemes((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
  }, []);

  const createTheme = useCallback(async (theme: Partial<ThemeRecord>) => {
    const created = await api.post<ThemeRecord>('/api/themes', {
      ...theme,
      algorithmVersion: theme.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
    });
    setThemes((prev) => [...prev, created]);
    return created;
  }, []);

  const duplicateTheme = useCallback(
    async (theme: ThemeRecord, customName?: string) => {
      const created = await createTheme({
        name: customName?.trim() || `${theme.name} Copy`,
        description: theme.description || `Duplicated from ${theme.name}`,
        mode: theme.mode,
        isFavourite: false,
        algorithmVersion: theme.algorithmVersion || COLOR_ENGINE_ALGORITHM_VERSION,
        config: theme.config ? JSON.parse(JSON.stringify(theme.config)) : deriveAppearanceFromTheme(theme),
        tokens: { ...theme.tokens },
        globalOverrides: { ...(theme.globalOverrides || {}) },
        moduleOverrides: JSON.parse(JSON.stringify(theme.moduleOverrides || {})),
        widgetOverrides: JSON.parse(JSON.stringify(theme.widgetOverrides || {})),
      });
      return created;
    },
    [createTheme]
  );

  const toggleFavouriteTheme = useCallback(async (theme: ThemeRecord) => {
    const saved = await api.put<ThemeRecord>(`/api/themes/${theme.id}`, {
      isFavourite: !theme.isFavourite,
    });
    setThemes((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
  }, []);

  const importTheme = useCallback(async (rawPayload: unknown) => {
    const created = await api.post<ThemeRecord>('/api/themes/import', rawPayload);
    setThemes((prev) => [...prev, created]);
    return created;
  }, []);

  const restoreBuiltinThemes = useCallback(async () => {
    const res = await api.post<{ themes: ThemeRecord[] }>('/api/themes/restore-builtins', {});
    setThemes(res.themes);
  }, []);

  const deleteTheme = useCallback(async (id: string) => {
    await api.del(`/api/themes/${id}`);
    setThemes((prev) => prev.filter((t) => t.id !== id));
    setPreferences((prev) =>
      prev.activeThemeId === id
        ? {
            ...prev,
            activeThemeId: 'preset-obsidian',
            activeAppearance: DEFAULT_PREFERENCES.activeAppearance,
          }
        : prev
    );
  }, []);

  const addFavouriteColor = useCallback(async (name: string, hex: string) => {
    const created = await api.post<FavouriteColor>('/api/colors/favourites', { name, hex });
    setFavouriteColors((prev) => [created, ...prev]);
  }, []);

  const removeFavouriteColor = useCallback(async (id: string) => {
    await api.del(`/api/colors/favourites/${id}`);
    setFavouriteColors((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const recordRecentColor = useCallback(async (name: string, hex: string) => {
    const recent = await api.post<RecentColor[]>('/api/colors/recent', { name, hex });
    setRecentColors(recent);
  }, []);

  const refreshImportantLinks = useCallback(async () => {
    const links = await api.get<ImportantLink[]>('/api/important-links');
    setImportantLinks(links);
  }, []);

  const refreshActiveSession = useCallback(async () => {
    const sess = await api.get<ActiveSession | null>('/api/sessions/active');
    setActiveSession(sess);
  }, []);

  const refreshNotifications = useCallback(async () => {
    const list = await api.get<NotificationItem[]>('/api/notifications');
    setNotifications(list);
  }, []);

  const refreshClipboard = useCallback(async () => {
    const list = await api.get<ClipboardItem[]>('/api/clipboard');
    setClipboard(list);
  }, []);

  const pushClipboard = useCallback(
    async (payload: string, contentType: ClipboardItem['contentType'] = 'text', sourceModule = 'general') => {
      if (!payload.trim()) return;
      await api.post('/api/clipboard', { payload, contentType, sourceModule });
      await refreshClipboard();
      toast('Saved to Global Clipboard', 'info');
    },
    [refreshClipboard, toast]
  );

  const refreshStorageStats = useCallback(async () => {
    const stats = await api.get<StorageStats>('/api/storage/stats');
    setStorageStats(stats);
  }, []);

  const refreshCategories = useCallback(async (): Promise<CategoryRecord[]> => {
    try {
      const list = await api.get<CategoryRecord[]>('/api/categories?includeArchived=true');
      setCategories(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshActivityCategories = useCallback(async (): Promise<ActivityCategoryRecord[]> => {
    try {
      const list = await api.get<ActivityCategoryRecord[]>('/api/activity-categories?includeArchived=true');
      setActivityCategories(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshStudySections = useCallback(async (): Promise<StudySection[]> => {
    try {
      const list = await api.get<StudySection[]>('/api/study-hub/sections?includeArchived=true');
      setStudySections(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    if (!loaded || appLocked || dataRevision === 0) return;
    void refreshCategories();
    void refreshActivityCategories();
    void refreshStudySections();
  }, [loaded, appLocked, dataRevision, refreshCategories, refreshActivityCategories, refreshStudySections]);

  const getCategoriesForScope = useCallback(
    (
      scope: CategoryScope,
      opts?: { includeArchived?: boolean; includeUncategorized?: boolean }
    ): CategoryRecord[] => {
      const includeArchived = Boolean(opts?.includeArchived);
      const includeUncategorized = opts?.includeUncategorized !== false;
      return categories
        .filter((c) => {
          if (c.scope !== scope) return false;
          if (!includeArchived && c.archived) return false;
          if (!includeUncategorized && c.internalKey === 'uncategorized') return false;
          return true;
        })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    },
    [categories]
  );

  const undoHistoryById = useCallback(
    async (historyId: string) => {
      try {
        const res = await api.post<{ message?: string }>(`/api/history/${historyId}/undo`);
        await refreshCategories();
        bumpDataRevision();
        toast(res.message || 'Reverted operation', 'info', { redoHistoryId: historyId });
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'warning');
      }
    },
    [refreshCategories, bumpDataRevision, toast]
  );

  const redoHistoryById = useCallback(
    async (historyId: string) => {
      try {
        const res = await api.post<{ message?: string }>(`/api/history/${historyId}/redo`);
        await refreshCategories();
        bumpDataRevision();
        toast(res.message || 'Redid operation', 'success', { historyId });
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'warning');
      }
    },
    [refreshCategories, bumpDataRevision, toast]
  );

  // Sync appZoom from persisted SQLite preferences once loaded
  useEffect(() => {
    if (!loaded || zoomSyncedFromPrefsRef.current) return;
    zoomSyncedFromPrefsRef.current = true;
    if (typeof preferences.appZoom === 'number' && Number.isFinite(preferences.appZoom)) {
      const clamped = clampZoom(preferences.appZoom, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_DEFAULT);
      setAppZoomState(clamped);
      appZoomRef.current = clamped;
    }
  }, [loaded, preferences.appZoom]);

  // Apply workspace zoom cleanly via Electron webContents.setZoomFactor (desktop) or CSS zoom (browser)
  useLayoutEffect(() => {
    const factor = appZoom / 100;
    try {
      window.localStorage.setItem(APP_ZOOM_STORAGE_KEY, String(appZoom));
    } catch {
      // ignore storage errors
    }
    const root = document.documentElement;
    root.dataset.appZoom = String(appZoom);

    const desktop = (
      window as unknown as {
        procuratorDesktop?: { isDesktop?: boolean; setZoomFactor?: (f: number) => Promise<number> };
      }
    ).procuratorDesktop;

    if (desktop?.isDesktop && typeof desktop.setZoomFactor === 'function') {
      root.style.zoom = '';
      root.style.fontSize = '';
      void desktop.setZoomFactor(factor).catch(() => {});
      return;
    }

    const supportsCssZoom =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('zoom', '1.1');
    if (supportsCssZoom) {
      root.style.zoom = appZoom === APP_ZOOM_DEFAULT ? '' : String(factor);
      root.style.fontSize = '';
    } else {
      root.style.zoom = '';
      root.style.fontSize = appZoom === APP_ZOOM_DEFAULT ? '' : `${appZoom}%`;
    }
  }, [appZoom]);

  const setAppZoom = useCallback(
    (nextRaw: number, showHud: boolean = true) => {
      const clamped = clampZoom(nextRaw, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_DEFAULT);
      appZoomRef.current = clamped;
      setAppZoomState(clamped);

      if (showHud) {
        setZoomHudVisible(true);
        if (zoomHudTimerRef.current !== null) {
          window.clearTimeout(zoomHudTimerRef.current);
        }
        zoomHudTimerRef.current = window.setTimeout(() => {
          setZoomHudVisible(false);
          zoomHudTimerRef.current = null;
        }, 1500);
      }

      if (loadedRef.current && !appLockedRef.current) {
        if (zoomPersistTimerRef.current !== null) {
          window.clearTimeout(zoomPersistTimerRef.current);
        }
        zoomPersistTimerRef.current = window.setTimeout(() => {
          zoomPersistTimerRef.current = null;
          void updatePreferences({ appZoom: clamped }).catch(() => {});
        }, 450);
      }
    },
    [updatePreferences]
  );

  const zoomInApp = useCallback(() => {
    const next = Math.floor(appZoomRef.current / APP_ZOOM_STEP) * APP_ZOOM_STEP + APP_ZOOM_STEP;
    setAppZoom(next, true);
  }, [setAppZoom]);

  const zoomOutApp = useCallback(() => {
    const next = Math.ceil(appZoomRef.current / APP_ZOOM_STEP) * APP_ZOOM_STEP - APP_ZOOM_STEP;
    setAppZoom(next, true);
  }, [setAppZoom]);

  const resetAppZoom = useCallback(() => {
    setAppZoom(APP_ZOOM_DEFAULT, true);
  }, [setAppZoom]);

  useEffect(() => {
    return () => {
      if (zoomHudTimerRef.current !== null) window.clearTimeout(zoomHudTimerRef.current);
      if (zoomPersistTimerRef.current !== null) window.clearTimeout(zoomPersistTimerRef.current);
    };
  }, []);

  // Global mouse (Ctrl/Cmd+Wheel), touchpad pinch, 2-finger touch pinch, and keyboard (Ctrl +/-/0) zoom
  // Automatically yields to specialized local zoom surfaces ([data-zoom-surface="local"]) such as Notes & Bloc.
  useEffect(() => {
    let gestureStartZoom: number | null = null;
    let touchPinchStartDist: number | null = null;
    let touchPinchStartZoom: number = APP_ZOOM_DEFAULT;

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (isInsideLocalZoomSurface(e.target)) return;
      e.preventDefault();
      const next = computeWheelZoomNext(
        appZoomRef.current,
        e.deltaY,
        e.deltaMode,
        APP_ZOOM_MIN,
        APP_ZOOM_MAX,
        APP_ZOOM_STEP
      );
      setAppZoom(next, true);
    };

    const handleGestureStart = (e: Event) => {
      if (isInsideLocalZoomSurface(e.target)) return;
      e.preventDefault();
      gestureStartZoom = appZoomRef.current;
    };

    const handleGestureChange = (e: Event) => {
      if (gestureStartZoom === null) return;
      if (isInsideLocalZoomSurface(e.target)) {
        gestureStartZoom = null;
        return;
      }
      e.preventDefault();
      const scale = (e as Event & { scale?: number }).scale ?? 1;
      const next = computePinchZoomNext(gestureStartZoom, scale, APP_ZOOM_MIN, APP_ZOOM_MAX);
      setAppZoom(next, true);
    };

    const handleGestureEnd = () => {
      gestureStartZoom = null;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        touchPinchStartDist = null;
        return;
      }
      if (isInsideLocalZoomSurface(e.target)) {
        touchPinchStartDist = null;
        return;
      }
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist > 8) {
        touchPinchStartDist = dist;
        touchPinchStartZoom = appZoomRef.current;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || touchPinchStartDist === null) return;
      if (isInsideLocalZoomSurface(e.target)) {
        touchPinchStartDist = null;
        return;
      }
      e.preventDefault();
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist <= 0) return;
      const next = computePinchZoomNext(
        touchPinchStartZoom,
        dist / touchPinchStartDist,
        APP_ZOOM_MIN,
        APP_ZOOM_MAX
      );
      setAppZoom(next, true);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        touchPinchStartDist = null;
      }
    };

    const handleZoomKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (isInsideLocalZoomSurface(e.target) || isInsideLocalZoomSurface(document.activeElement)) {
        return;
      }
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomInApp();
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomOutApp();
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        resetAppZoom();
      }
    };

    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('gesturestart', handleGestureStart, { passive: false } as AddEventListenerOptions);
    window.addEventListener('gesturechange', handleGestureChange, { passive: false } as AddEventListenerOptions);
    window.addEventListener('gestureend', handleGestureEnd);
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchEnd);
    window.addEventListener('keydown', handleZoomKeyDown);

    return () => {
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('gesturestart', handleGestureStart);
      window.removeEventListener('gesturechange', handleGestureChange);
      window.removeEventListener('gestureend', handleGestureEnd);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
      window.removeEventListener('keydown', handleZoomKeyDown);
    };
  }, [setAppZoom, zoomInApp, zoomOutApp, resetAppZoom]);

  // --- AUTHENTICATED SSE COORDINATION STREAM (NO TOKENS IN URL) ---
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const openNewTabRef = useRef(openNewTab);
  openNewTabRef.current = openNewTab;
  const switchTabRef = useRef(switchTab);
  switchTabRef.current = switchTab;

  useEffect(() => {
    if (!loaded || appLocked || safeMode) {
      sseConnectedRef.current = false;
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let coalesceTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingDataRefresh = false;
    let pendingSessionRefresh = false;
    let pendingMcpRefresh = false;
    let controller: AbortController | null = null;
    let retryDelayMs = 1500;

    const flushCoalescedEvents = () => {
      coalesceTimer = null;
      if (cancelled || appLockedRef.current) return;
      if (pendingSessionRefresh) {
        pendingSessionRefresh = false;
        api.get<ActiveSession | null>('/api/sessions/active', { timeoutMs: 8_000 }).then(setActiveSession).catch(() => {});
      }
      if (pendingMcpRefresh) {
        pendingMcpRefresh = false;
        void refreshMcpRevision();
        api.get<NotificationItem[]>('/api/notifications', { timeoutMs: 8_000 }).then(setNotifications).catch(() => {});
      }
      if (pendingDataRefresh) {
        pendingDataRefresh = false;
        setDataRevision((n) => n + 1);
      }
    };

    const handleSsePayload = (rawData: string) => {
      try {
        const parsed = JSON.parse(rawData) as {
          seq?: number;
          latestSeq?: number;
          eventType?: string;
          module?: string;
          origin?: string;
          payload?: Record<string, unknown>;
        };
        if (typeof parsed.latestSeq === 'number' && parsed.latestSeq > sseSeqRef.current) {
          sseSeqRef.current = parsed.latestSeq;
        }
        if (typeof parsed.seq === 'number' && parsed.seq > sseSeqRef.current) {
          sseSeqRef.current = parsed.seq;
        }
        const evType = parsed.eventType;
        if (!evType) return;

        // Handle explicit Violet navigation commands when unlocked
        if (evType === 'navigation.requested' && parsed.payload && !appLockedRef.current) {
          const action = String(parsed.payload.action || '');
          const mod = parsed.payload.moduleId as ModuleId | undefined;
          const entityId = (parsed.payload.entityId as string | null | undefined) ?? null;
          const params = (parsed.payload.params as Record<string, string> | undefined) || undefined;
          const label = typeof parsed.payload.label === 'string' ? parsed.payload.label : undefined;
          const targetTabId = typeof parsed.payload.tabId === 'string' ? parsed.payload.tabId : null;
          if (action === 'focus_tab' && targetTabId) {
            switchTabRef.current(targetTabId);
          } else if (action === 'open_new_tab' && mod) {
            openNewTabRef.current(mod, { entityId, params, label, skipTrack: true });
          } else if (action === 'navigate_active_tab' && mod) {
            navigateRef.current(mod, { entityId, params, label, skipTrack: true });
          }
          return;
        }

        // Ignore echo of our own human GUI writes where local UI already updated
        if (parsed.origin === 'human_gui') {
          if (evType.startsWith('activity.')) {
            pendingSessionRefresh = true;
          } else {
            return;
          }
        } else {
          if (evType.startsWith('activity.')) {
            pendingSessionRefresh = true;
          }
          if (evType.startsWith('mcp.') || evType.startsWith('approval.')) {
            pendingMcpRefresh = true;
          }
          pendingDataRefresh = true;
          pendingMcpRefresh = true;
        }

        if (!coalesceTimer) {
          coalesceTimer = setTimeout(flushCoalescedEvents, 150);
        }
      } catch {
        // ignore malformed SSE frame
      }
    };

    const connect = async () => {
      if (cancelled || appLockedRef.current) return;
      controller = new AbortController();
      try {
        const res = await fetch(`/api/events/stream?sinceSeq=${sseSeqRef.current}`, {
          method: 'GET',
          headers: buildAuthorizedHeaders({ Accept: 'text/event-stream' }, true),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`SSE stream status ${res.status}`);
        }
        sseConnectedRef.current = true;
        retryDelayMs = 1500;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLines = frame
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());
            if (dataLines.length > 0) {
              handleSsePayload(dataLines.join('\n'));
            }
          }
        }
      } catch {
        // Reconnect with bounded backoff unless cancelled or locked
      } finally {
        sseConnectedRef.current = false;
        if (!cancelled && !appLockedRef.current) {
          reconnectTimer = setTimeout(() => {
            retryDelayMs = Math.min(15_000, retryDelayMs * 2);
            void connect();
          }, retryDelayMs);
        }
      }
    };

    const onVisibilityResume = () => {
      if (cancelled || appLockedRef.current) return;
      if (document.visibilityState === 'visible' && !sseConnectedRef.current) {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        retryDelayMs = 1500;
        void connect();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityResume);
    }
    void connect();

    return () => {
      cancelled = true;
      sseConnectedRef.current = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityResume);
      }
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (coalesceTimer) clearTimeout(coalesceTimer);
      controller?.abort();
    };
  }, [loaded, appLocked, safeMode, refreshMcpRevision]);

  // --- REPORT LIVE GUI VIEW STATE FOR VIOLET COORDINATION ---
  useEffect(() => {
    if (!loaded || safeMode) return;
    if (appLocked) {
      api.post('/api/gui/state', { connected: false }).catch(() => {});
      return;
    }
    const timer = setTimeout(() => {
      const sanitizedTabs = tabs.map((t) => {
        const isVaultTab = String(t.moduleId) === 'safe_notes' || String(t.moduleId) === 'safe-notes';
        return {
          id: t.id,
          module: t.moduleId,
          title: isVaultTab ? 'Protected View' : t.title,
          pinned: Boolean(t.isPinned),
          hasUnsavedChanges: Boolean(t.hasUnsavedChanges),
          location: isVaultTab
            ? null
            : {
                moduleId: t.location.moduleId,
                entityId: t.location.entityId ?? null,
                label: t.location.label,
                params: t.location.params || {},
              },
        };
      });
      const activeIsVault =
        String(currentLocation.moduleId) === 'safe_notes' || String(currentLocation.moduleId) === 'safe-notes';
      api
        .post('/api/gui/state', {
          connected: true,
          activeTabId,
          activeModule: currentLocation.moduleId,
          activeTitle: activeIsVault ? 'Protected View' : currentLocation.label,
          activeLocation: activeIsVault
            ? null
            : {
                moduleId: currentLocation.moduleId,
                entityId: currentLocation.entityId ?? null,
                label: currentLocation.label,
                params: currentLocation.params || {},
              },
          tabs: sanitizedTabs,
        })
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [loaded, appLocked, safeMode, activeTabId, currentLocation, tabs]);

  // --- HUMAN GUI SESSION LIFECYCLE FOR LAST-SESSION QUICK ACCESS ---
  useEffect(() => {
    if (!loaded || safeMode) return;
    if (appLocked) {
      if (activeGuiSessionIdRef.current) {
        const sid = activeGuiSessionIdRef.current;
        activeGuiSessionIdRef.current = null;
        setActiveGuiSessionId(null);
        api.post('/api/quick-access/session/end', { sessionId: sid, reason: 'app_locked' }).catch(() => {});
      }
      return;
    }
    let cancelled = false;
    const inactivityMinutes = preferences.quickAccessPreferences?.sessionInactivityMinutes ?? 30;
    api
      .post<{ sessionId: string }>('/api/quick-access/session/start', {
        sessionId: activeGuiSessionIdRef.current,
        inactivityMinutes,
      })
      .then((res) => {
        if (cancelled || !res?.sessionId) return;
        activeGuiSessionIdRef.current = res.sessionId;
        setActiveGuiSessionId(res.sessionId);
        void refreshSessionQuickAccess();
      })
      .catch(() => {});

    const handleBeforeUnload = () => {
      const sid = activeGuiSessionIdRef.current;
      if (!sid) return;
      try {
        void fetch('/api/quick-access/session/end', {
          method: 'POST',
          headers: buildAuthorizedHeaders(),
          body: JSON.stringify({ sessionId: sid, reason: 'window_closed' }),
          keepalive: true,
        });
      } catch {
        // ignore during unload
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      cancelled = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [loaded, appLocked, safeMode, preferences.quickAccessPreferences?.sessionInactivityMinutes, refreshSessionQuickAccess]);

  // Focused active engagement heartbeat (15s) — never counts idle, hidden, or Vault views
  useEffect(() => {
    if (!loaded || appLocked || safeMode || !activeGuiSessionId || !currentQuickAccessTarget) return;
    if (currentLocation.sensitive || currentLocation.moduleId === 'home') return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const idleMs = performance.now() - lastUserActivityMonoRef.current;
      if (idleMs > 60_000) return;
      api
        .post('/api/quick-access/session/engagement', {
          sessionId: activeGuiSessionId,
          targetKey: currentQuickAccessTarget.targetKey,
          deltaSeconds: 15,
          windowFocused: true,
          isIdle: false,
        })
        .catch(() => {});
    }, 15_000);
    return () => clearInterval(timer);
  }, [loaded, appLocked, safeMode, activeGuiSessionId, currentQuickAccessTarget, currentLocation.sensitive, currentLocation.moduleId]);

  // Global keyboard & mouse Back/Forward/Up shortcuts driven by customizable shortcut settings
  useEffect(() => {
    const hasGlobalModalOpen =
      searchOpen ||
      advancedSearchOpen ||
      quickCreateOpen ||
      clipboardOpen ||
      notificationsOpen ||
      recycleBinOpen ||
      historyOpen ||
      pendingNavConfirm !== null ||
      activeUniversalConfirm !== null;

    const handler = (e: KeyboardEvent) => {
      if (appLocked || e.isComposing) return; // Strict lock-screen & IME isolation

      const typing = isTextEditingElement(e.target, e) || isTextEditingElement(document.activeElement);
      // Never intercept Spacebar or unmodified single-character typing inside any editable input/heading
      if (typing && isUnmodifiedTypingKey(e)) return;

      if (securityStatus?.config.appLockEnabled && matchesShortcut(e, 'global.lockApp', preferences)) {
        e.preventDefault();
        void lockApp();
        return;
      }

      if (matchesShortcut(e, 'global.advancedSearch', preferences)) {
        e.preventDefault();
        setSearchOpen(false);
        setAdvancedSearchOpen((v) => !v);
        return;
      }

      if (matchesShortcut(e, 'global.search', preferences)) {
        e.preventDefault();
        setAdvancedSearchOpen(false);
        setSearchOpen((v) => !v);
        return;
      }

      if (matchesShortcut(e, 'global.quickCreate', preferences)) {
        e.preventDefault();
        setQuickCreateOpen((v) => !v);
        return;
      }

      if (matchesShortcut(e, 'global.clipboard', preferences)) {
        if (typing) return;
        e.preventDefault();
        setClipboardOpen((v) => !v);
        return;
      }

      if (!hasGlobalModalOpen && !typing) {
        if (matchesShortcut(e, 'global.undo', preferences)) {
          e.preventDefault();
          api
            .get<Array<{ id: string; reversible: boolean; undone: boolean }>>('/api/history')
            .then((items) => {
              const target = items.find((it) => it.reversible && !it.undone);
              if (target) void undoHistoryById(target.id);
            })
            .catch(() => {});
          return;
        }
        if (matchesShortcut(e, 'global.redo', preferences)) {
          e.preventDefault();
          api
            .get<Array<{ id: string; reversible: boolean; undone: boolean; redoAvailable?: boolean }>>('/api/history')
            .then((items) => {
              const target = items.find((it) => it.reversible && it.undone);
              if (target) void redoHistoryById(target.id);
            })
            .catch(() => {});
          return;
        }
      }

      // Tab Management Shortcuts
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key.toLowerCase() === 't' && !e.shiftKey) {
          e.preventDefault();
          openNewTab('home');
          return;
        }
        if (e.key.toLowerCase() === 't' && e.shiftKey) {
          e.preventDefault();
          reopenClosedTab();
          return;
        }
        if (e.key.toLowerCase() === 'w') {
          e.preventDefault();
          closeTab(activeTabId);
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          const currIdx = tabs.findIndex((t) => t.id === activeTabId);
          if (e.shiftKey) {
            const prevIdx = (currIdx - 1 + tabs.length) % tabs.length;
            switchTab(tabs[prevIdx].id);
          } else {
            const nextIdx = (currIdx + 1) % tabs.length;
            switchTab(tabs[nextIdx].id);
          }
          return;
        }
        if (/^[1-9]$/.test(e.key)) {
          const num = parseInt(e.key, 10);
          const targetTab = num === 9 ? tabs[tabs.length - 1] : tabs[num - 1];
          if (targetTab) {
            e.preventDefault();
            switchTab(targetTab.id);
            return;
          }
        }
      }

      // Explorer Navigation shortcuts: Alt+Left (Back), Alt+Right (Forward), Alt+Up (Up)
      if (!hasGlobalModalOpen && !typing) {
        if (matchesShortcut(e, 'nav.back', preferences)) {
          e.preventDefault();
          goBack();
          return;
        }
        if (matchesShortcut(e, 'nav.forward', preferences)) {
          e.preventDefault();
          goForward();
          return;
        }
        if (matchesShortcut(e, 'nav.up', preferences)) {
          e.preventDefault();
          goUp();
          return;
        }
      }
    };

    const mouseHandler = (e: MouseEvent) => {
      if (appLocked || hasGlobalModalOpen) return;
      if (e.button === 3) {
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        goForward();
      }
    };

    window.addEventListener('keydown', handler);
    window.addEventListener('mouseup', mouseHandler);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('mouseup', mouseHandler);
    };
  }, [
    appLocked,
    securityStatus?.config.appLockEnabled,
    preferences,
    lockApp,
    goBack,
    goForward,
    goUp,
    undoHistoryById,
    redoHistoryById,
    tabs,
    activeTabId,
    openNewTab,
    reopenClosedTab,
    closeTab,
    switchTab,
    searchOpen,
    advancedSearchOpen,
    quickCreateOpen,
    clipboardOpen,
    notificationsOpen,
    recycleBinOpen,
    historyOpen,
    pendingNavConfirm,
    activeUniversalConfirm,
  ]);

  return (
    <ProcuratorContext.Provider
      value={{
        loaded,
        startupStage,
        startupStatusMessage,
        startupFailure,
        safeMode,
        retryStartup,
        activeModule,
        activeEntityId,
        currentLocation,
        navHistory,
        navigate,
        updateCurrentLocation,
        goBack,
        goForward,
        goUp,
        canGoBack,
        canGoForward,
        canGoUp,
        mainScrollContainerRef,
        registerUnsavedGuard,
        pendingNavConfirm,
        resolvePendingNavConfirm,
        searchRestoreContext,
        setSearchRestoreContext,
        preferences,
        updatePreferences,
        appZoom,
        zoomHudVisible,
        setAppZoom,
        zoomInApp,
        zoomOutApp,
        resetAppZoom,
        themes,
        activeTheme,
        systemPrefersDark,
        committedAppearance,
        previewAppearance,
        effectiveAppearance,
        resolvedAppearance,
        hasUnsavedAppearanceDraft: previewAppearance !== null,
        setPreviewAppearance,
        commitAppearance,
        cancelAppearancePreview,
        getWidgetThemeVars,
        saveTheme,
        createTheme,
        duplicateTheme,
        toggleFavouriteTheme,
        importTheme,
        restoreBuiltinThemes,
        deleteTheme,
        favouriteColors,
        addFavouriteColor,
        removeFavouriteColor,
        recentColors,
        recordRecentColor,
        quickAccess,
        refreshQuickAccess,
        activeGuiSessionId,
        sessionQuickAccess,
        refreshSessionQuickAccess,
        pinQuickAccessTarget,
        togglePinCurrentLocation,
        hideQuickAccessEntry,
        removeQuickAccessEntry,
        reorderPinnedQuickAccess,
        resetQuickAccessHistory,
        currentQuickAccessTarget,
        isCurrentLocationPinned,
        importantLinks,
        refreshImportantLinks,
        activeSession,
        refreshActiveSession,
        notifications,
        refreshNotifications,
        clipboard,
        pushClipboard,
        refreshClipboard,
        storageStats,
        refreshStorageStats,
        categories,
        refreshCategories,
        getCategoriesForScope,
        activityCategories,
        refreshActivityCategories,
        studySections,
        refreshStudySections,
        dataRevision,
        bumpDataRevision,
        toast,
        toasts,
        dismissToast,
        fileClipboard,
        setFileClipboard,
        operations,
        upsertOperation,
        removeOperation,
        activeUniversalConfirm,
        setActiveUniversalConfirm,
        resolveUniversalConfirm,
        confirmUnsavedChanges,
        confirmCancelOperation,
        confirmDeletion,
        confirmAction,
        undoHistoryById,
        redoHistoryById,
        searchOpen,
        setSearchOpen,
        advancedSearchOpen,
        setAdvancedSearchOpen,
        searchPreviewFile,
        setSearchPreviewFile,
        quickCreateOpen,
        setQuickCreateOpen,
        quickCreateInitialType,
        openQuickCreate,
        clipboardOpen,
        setClipboardOpen,
        notificationsOpen,
        setNotificationsOpen,
        recycleBinOpen,
        setRecycleBinOpen,
        historyOpen,
        setHistoryOpen,
        securityStatus,
        lockAppearance,
        appLocked,
        vaultLocked,
        vaultSessionEpoch,
        mcpPendingApprovalsCount,
        mcpRevision,
        refreshMcpRevision,
        refreshSecurityStatus,
        applySecurityUpdate,
        unlockApp,
        lockApp,
        recoverAppWithKey,
        unlockVault,
        lockVault,
        registerBeforeLockHook,
        tabs,
        activeTabId,
        recentlyClosedTabs,
        openNewTab,
        closeTab,
        switchTab,
        reorderTabs,
        pinTab,
        unpinTab,
        duplicateTab,
        renameTab,
        reopenClosedTab,
        closeOtherTabs,
        closeTabsToRight,
        operatingMode,
        setOperatingMode,
        windowClosePreference,
        setWindowClosePreference,
      }}
    >
      {children}
    </ProcuratorContext.Provider>
  );
};

export function useProcurator(): ProcuratorContextValue {
  const ctx = useContext(ProcuratorContext);
  const scopeTabId = useContext(TabScopeContext);
  const baseRegisterUnsavedGuard = ctx?.registerUnsavedGuard;
  const baseUpdateCurrentLocation = ctx?.updateCurrentLocation;
  const isInactiveTab = Boolean(scopeTabId && ctx && scopeTabId !== ctx.activeTabId);

  const scopedRegisterUnsavedGuard = useCallback(
    (guard: UnsavedChangesGuard) => {
      if (!baseRegisterUnsavedGuard) return () => {};
      return baseRegisterUnsavedGuard(
        scopeTabId && guard.tabId === undefined ? { ...guard, tabId: scopeTabId } : guard
      );
    },
    [baseRegisterUnsavedGuard, scopeTabId]
  );

  // Prevent hidden background tabs from clobbering the active tab's breadcrumbs/title/params
  const scopedUpdateCurrentLocation = useCallback(
    (patch: Partial<Omit<NavLocation, 'key' | 'moduleId'>>) => {
      if (!baseUpdateCurrentLocation) return;
      if (isInactiveTab) return;
      baseUpdateCurrentLocation(patch);
    },
    [baseUpdateCurrentLocation, isInactiveTab]
  );

  const scopedTab = useMemo(() => {
    if (!ctx || !scopeTabId || !isInactiveTab) return null;
    return ctx.tabs.find((t) => t.id === scopeTabId) || null;
  }, [ctx, scopeTabId, isInactiveTab]);

  const scopedCtx = useMemo(() => {
    if (!ctx) return null;
    if (!scopeTabId) return ctx;
    if (isInactiveTab && scopedTab) {
      return {
        ...ctx,
        activeModule: scopedTab.moduleId,
        activeEntityId: scopedTab.location.entityId ?? null,
        currentLocation: scopedTab.location,
        updateCurrentLocation: scopedUpdateCurrentLocation,
        registerUnsavedGuard: scopedRegisterUnsavedGuard,
      };
    }
    return {
      ...ctx,
      updateCurrentLocation: scopedUpdateCurrentLocation,
      registerUnsavedGuard: scopedRegisterUnsavedGuard,
    };
  }, [ctx, scopeTabId, isInactiveTab, scopedTab, scopedUpdateCurrentLocation, scopedRegisterUnsavedGuard]);

  if (!scopedCtx) throw new Error('useProcurator must be used inside ProcuratorProvider');
  return scopedCtx;
}
