import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpCircle,
  Bell,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  Database,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Info,
  KeyRound,
  Keyboard,
  LayoutDashboard,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Tag,
  Upload,
} from 'lucide-react';
import { DEFAULT_PREFERENCES, HOME_WIDGET_IDS } from '../../shared/themes';
import type {
  AppPreferences,
  AppUpdateInfo,
  ModuleId,
  NotificationModuleKey,
  NotificationSchedulerStatus,
  StagedUpdatePackage,
  StorageInfo,
} from '../../shared/types';
import { APP_BUILD_DATE, APP_VERSION } from '../../shared/version';
import { DEFAULT_REMINDER_PREFERENCES } from '../../shared/reminderEngine';
import { normalizeOfflineNotificationSettings } from '../../shared/notificationScheduleEngine';
import { api, downloadAuthorizedFile } from '../api';
import {
  cancelTwoMinuteOfflineTest,
  getNotificationSchedulerStatus,
  getWindowsSchedulerStatus,
  isAndroidWrapperPresent,
  isDesktopElectronPresent,
  openAndroidNotificationSettings,
  readAndroidPermissionState,
  reconcileAndSyncOfflineSchedules,
  requestAndroidExactAlarmAccess,
  requestAndroidPostNotifications,
  scheduleTwoMinuteOfflineTest,
  triggerDesktopImmediateTestToast,
  type AndroidPermissionState,
  type WindowsTaskSchedulerStatus,
} from '../services/offlineNotificationsClient';
import { AppearanceSettingsPanel } from '../components/AppearanceSettingsPanel';
import { ActivityCategoriesPanel } from '../components/ActivityCategoryManagerModal';
import { CategoryManagerPanel } from '../components/CategoryManagerModal';
import { McpSettingsPanel } from '../components/McpSettingsPanel';
import { DesktopBackgroundSettingsCard } from '../components/DesktopBackgroundSettingsCard';
import { PrivacySecurityPanel } from '../components/PrivacySecurityPanel';
import { LanSyncSettingsPanel } from '../components/LanSyncSettingsPanel';
import { StartupSettingsPanel } from '../components/StartupSettingsPanel';
import { KeyboardShortcutsSettingsPanel } from '../components/KeyboardShortcutsSettingsPanel';
import { QuickAccessSettingsPanel } from '../components/QuickAccessSettingsPanel';
import { MODULE_LABELS, useProcurator } from '../context/ProcuratorContext';
import { ProcuratorLogo } from '../components/ProcuratorLogo';

type SettingsCategoryId =
  | 'general'
  | 'appearance'
  | 'dashboard'
  | 'planner'
  | 'notifications'
  | 'notes'
  | 'categories'
  | 'storage'
  | 'ai'
  | 'privacy'
  | 'data'
  | 'updates'
  | 'shortcuts'
  | 'about';

const SETTINGS_CATEGORIES: Array<{
  id: SettingsCategoryId;
  label: string;
  desc: string;
  icon: React.FC<{ size?: number }>;
}> = [
  { id: 'general', label: 'General', desc: 'Profile, language, clock & startup', icon: Sliders },
  { id: 'appearance', label: 'Appearance', desc: 'Adaptive colour engine & 4-level themes', icon: Palette },
  { id: 'dashboard', label: 'Dashboard', desc: 'Home widgets & shortcut layout', icon: LayoutDashboard },
  { id: 'planner', label: 'Planner & Activity', desc: 'Timers, pomodoro & revision rules', icon: CalendarClock },
  { id: 'notifications', label: 'Notifications', desc: 'Quiet hours, lead time & sound', icon: Bell },
  { id: 'notes', label: 'Notes & Editor', desc: 'Default zoom, grid & snap behavior', icon: FileText },
  { id: 'categories', label: 'Categories & Labels', desc: 'Manage module categories & defaults', icon: Tag },
  { id: 'storage', label: 'Storage & Sync', desc: 'Permanent storage path & diagnostics', icon: HardDrive },
  { id: 'ai', label: 'AI & Integrations', desc: 'Local MCP permission matrix & audit', icon: Bot },
  { id: 'privacy', label: 'Privacy & Security', desc: 'Local-only guardrails & retention', icon: Shield },
  { id: 'data', label: 'Data Management', desc: 'SHA-256 backups & verified restore', icon: Database },
  { id: 'updates', label: 'Application Updates', desc: 'Version check, recovery & upgrades', icon: ArrowUpCircle },
  { id: 'shortcuts', label: 'Keyboard & Search', desc: 'Hotkeys, confirmations & FTS5 search', icon: Keyboard },
  { id: 'about', label: 'About Procurator', desc: 'Architecture & build information', icon: Info },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsModule: React.FC = () => {
  const {
    currentLocation,
    navigate,
    updateCurrentLocation,
    registerUnsavedGuard,
    preferences,
    updatePreferences,
    hasUnsavedAppearanceDraft,
    previewAppearance,
    commitAppearance,
    cancelAppearancePreview,
    storageStats,
    refreshStorageStats,
    setRecycleBinOpen,
    setHistoryOpen,
    confirmAction,
    toast,
  } = useProcurator();

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    (currentLocation.params?.settingsTab as SettingsCategoryId) || 'appearance'
  );

  // Sync category with Explorer Back/Forward/Breadcrumb navigation
  useEffect(() => {
    if (currentLocation.moduleId !== 'settings') return;
    const tab = currentLocation.params?.settingsTab as SettingsCategoryId | undefined;
    if (tab && SETTINGS_CATEGORIES.some((c) => c.id === tab)) {
      setActiveCategory(tab);
    }
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.params]);

  // Publish dynamic Settings breadcrumbs
  useEffect(() => {
    if (currentLocation.moduleId !== 'settings') return;
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === activeCategory);
    updateCurrentLocation({
      breadcrumbs: [
        { id: 'home', label: 'Home', moduleId: 'home' },
        { id: 'settings', label: 'Settings', moduleId: 'settings' },
        ...(cat
          ? [{ id: `settings-${cat.id}`, label: cat.label, moduleId: 'settings' as const, params: { settingsTab: cat.id } }]
          : []),
      ],
    });
  }, [currentLocation.moduleId, activeCategory, updateCurrentLocation]);

  // Protect uncommitted Appearance preview changes when navigating away from Settings
  useEffect(() => {
    if (!hasUnsavedAppearanceDraft || !previewAppearance) return;
    return registerUnsavedGuard({
      id: 'settings-appearance-draft',
      title: 'Uncommitted Appearance Changes',
      message: 'You have an active live Appearance preview that has not been saved yet. Save it before leaving, or discard it to revert?',
      shouldBlock: (next) => Boolean(next && next.moduleId !== 'settings'),
      onSave: async () => {
        await commitAppearance(previewAppearance);
        toast('Appearance changes saved', 'success');
      },
      onDiscard: () => {
        cancelAppearancePreview();
        toast('Appearance preview discarded', 'info');
      },
    });
  }, [hasUnsavedAppearanceDraft, previewAppearance, registerUnsavedGuard, commitAppearance, cancelAppearancePreview, toast]);

  // Backups & permanent storage diagnostics state
  const [backups, setBackups] = useState<
    Array<{
      filename: string;
      sizeBytes: number;
      createdAt: string;
      kind: string;
      format?: string;
      schemaVersion?: number;
      verified: boolean;
      filesCount?: number;
      blobsCount?: number;
    }>
  >([]);
  const [schedulerStatus, setSchedulerStatus] = useState<NotificationSchedulerStatus | null>(null);
  const [windowsTaskStatus, setWindowsTaskStatus] = useState<WindowsTaskSchedulerStatus | null>(null);
  const [androidPerms, setAndroidPerms] = useState<AndroidPermissionState | null>(null);
  const [schedBusy, setSchedBusy] = useState(false);

  const refreshNotificationStatus = useCallback(async () => {
    try {
      const [st, winSt] = await Promise.all([
        getNotificationSchedulerStatus(),
        isDesktopElectronPresent() ? getWindowsSchedulerStatus() : Promise.resolve(null),
      ]);
      setSchedulerStatus(st);
      setWindowsTaskStatus(winSt);
      setAndroidPerms(readAndroidPermissionState());
    } catch {
      // ignore transient fetch failure
    }
  }, []);

  useEffect(() => {
    if (activeCategory === 'notifications') {
      void refreshNotificationStatus();
      const onPermChanged = () => setAndroidPerms(readAndroidPermissionState());
      window.addEventListener('procurator:native-permissions-changed', onPermChanged);
      return () => window.removeEventListener('procurator:native-permissions-changed', onPermChanged);
    }
    return undefined;
  }, [activeCategory, refreshNotificationStatus]);
  const restoreUploadRef = useRef<HTMLInputElement | null>(null);
  const updateUploadRef = useRef<HTMLInputElement | null>(null);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [stagedPackages, setStagedPackages] = useState<StagedUpdatePackage[]>([]);
  const [hasTokenConfigured, setHasTokenConfigured] = useState(false);
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [creatingSafetyBackup, setCreatingSafetyBackup] = useState(false);
  const [lastSafetyBackup, setLastSafetyBackup] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{
    status: 'idle' | 'downloading' | 'verifying' | 'completed' | 'error';
    percent: number;
    bytesReceived: number;
    totalBytes: number;
    filename?: string;
    error?: string;
  }>({ status: 'idle', percent: 0, bytesReceived: 0, totalBytes: 0 });

  const loadBackups = useCallback(async () => {
    try {
      const list = await api.get<typeof backups>('/api/backups');
      setBackups(list);
    } catch {
      // ignore
    }
  }, []);

  const loadStorageAndUpdateStatus = useCallback(async () => {
    try {
      const [info, status] = await Promise.all([
        api.get<StorageInfo>('/api/storage/info'),
        api.get<{
          hasTokenConfigured: boolean;
          stagedPackages: StagedUpdatePackage[];
          downloadProgress: typeof downloadProgress;
        }>('/api/updates/status'),
      ]);
      setStorageInfo(info);
      setHasTokenConfigured(Boolean(status.hasTokenConfigured));
      setStagedPackages(status.stagedPackages || []);
      if (status.downloadProgress) {
        setDownloadProgress(status.downloadProgress);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshStorageStats();
    loadBackups();
    loadStorageAndUpdateStatus();
  }, [refreshStorageStats, loadBackups, loadStorageAndUpdateStatus]);

  const checkForUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await api.post<AppUpdateInfo>('/api/updates/check', {});
      setUpdateInfo(res);
      setHasTokenConfigured(Boolean(res.hasTokenConfigured));
      if (res.hasUpdate) {
        toast(`Update v${res.latestVersion} available!`, 'success');
      } else if (res.requiresAuth) {
        toast('Private repository token required for automated release checks', 'info');
      } else {
        toast(`Procurator is up to date (v${res.currentVersion})`, 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to check for updates', 'error');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const saveGithubToken = async () => {
    try {
      const res = await api.post<{ hasTokenConfigured: boolean }>('/api/updates/token', {
        token: githubTokenInput,
      });
      setHasTokenConfigured(res.hasTokenConfigured);
      setGithubTokenInput('');
      toast(res.hasTokenConfigured ? 'GitHub token saved on local server' : 'GitHub token cleared', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save GitHub token', 'error');
    }
  };

  const clearGithubToken = async () => {
    try {
      await api.del('/api/updates/token');
      setHasTokenConfigured(false);
      setGithubTokenInput('');
      toast('GitHub token removed from local configuration', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to clear token', 'error');
    }
  };

  const handleDownloadUpdate = async () => {
    const url = updateInfo?.assetApiUrl || updateInfo?.downloadUrl;
    const filename = updateInfo?.installerFilename;
    if (!url || !filename) {
      toast('No downloadable Windows installer found in release', 'error');
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const prog = await api.get<typeof downloadProgress>('/api/updates/download/progress');
        setDownloadProgress(prog);
      } catch {
        // ignore poll failure
      }
    }, 300);

    try {
      const res = await api.post<{ downloaded: boolean; package: StagedUpdatePackage }>('/api/updates/download', {
        downloadUrl: url,
        filename,
        sha256: updateInfo?.sha256,
      });
      toast(`Downloaded & verified ${res.package.filename}`, 'success');
      await loadStorageAndUpdateStatus();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Download failed', 'error');
    } finally {
      window.clearInterval(timer);
      try {
        const finalProg = await api.get<typeof downloadProgress>('/api/updates/download/progress');
        setDownloadProgress(finalProg);
      } catch {
        // ignore
      }
    }
  };

  const handleUploadUpdatePackage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post<{ filename: string }>('/api/updates/upload', fd);
      await loadStorageAndUpdateStatus();
      toast(`Staged update package: ${res.filename}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to stage installer package', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const createSafetyUpdateBackup = async () => {
    setCreatingSafetyBackup(true);
    try {
      const res = await api.post<{ success: boolean; backupFilename: string }>('/api/updates/create-safety-backup');
      setLastSafetyBackup(res.backupFilename);
      await loadBackups();
      toast(`Pre-update safety backup verified: ${res.backupFilename}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Safety backup failed', 'error');
    } finally {
      setCreatingSafetyBackup(false);
    }
  };

  const applyUpdateAndRestart = async (filename?: string) => {
    setCreatingSafetyBackup(true);
    try {
      const res = await api.post<{
        success: boolean;
        safetyBackupFilename: string;
        installerPath?: string;
        message: string;
      }>('/api/updates/apply', { filename });
      setLastSafetyBackup(res.safetyBackupFilename);
      await loadBackups();
      toast(res.message, 'success');

      const desktopBridge = (
        window as unknown as {
          procuratorDesktop?: {
            isDesktop?: boolean;
            launchInstallerAndQuit?: (p: string) => Promise<unknown>;
            restartApp?: () => Promise<void>;
          };
        }
      ).procuratorDesktop;

      if (desktopBridge?.isDesktop && res.installerPath && desktopBridge.launchInstallerAndQuit) {
        await desktopBridge.launchInstallerAndQuit(res.installerPath);
      } else if (desktopBridge?.isDesktop && desktopBridge.restartApp) {
        await desktopBridge.restartApp();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to prepare update installation', 'error');
    } finally {
      setCreatingSafetyBackup(false);
    }
  };

  const createBackup = async (kind: 'full' | 'data-only' | 'settings-only') => {
    try {
      const res = await api.post<{ filename: string }>('/api/backups/create', { kind });
      await loadBackups();
      await refreshStorageStats();
      toast(`Created verified backup: ${res.filename}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Backup failed', 'error');
    }
  };

  const restoreBackupByName = async (filename: string) => {
    const ok = await confirmAction({
      title: 'Restore Workspace from Backup?',
      message: `Restore Procurator workspace from "${filename}"? A pre-restore safety backup will be created automatically before applying changes.`,
      confirmLabel: 'Create Safety Backup & Restore',
      cancelLabel: 'Cancel',
      tone: 'warning',
    });
    if (!ok) return;
    try {
      const res = await api.post<{ restored: boolean; safetyBackupFilename: string }>('/api/backups/restore', {
        filename,
      });
      await loadBackups();
      toast(`Restored successfully! Pre-restore safety backup: ${res.safetyBackupFilename}`, 'success');
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restore failed', 'error');
    }
  };

  const handleRestoreUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const archive = JSON.parse(await file.text());
      const ok = await confirmAction({
        title: 'Restore from Uploaded Backup Archive?',
        message: `Restore Procurator workspace from "${file.name}"? A pre-restore safety backup will be created first.`,
        confirmLabel: 'Create Safety Backup & Restore',
        cancelLabel: 'Cancel',
        tone: 'warning',
      });
      if (!ok) return;
      const res = await api.post<{ restored: boolean; safetyBackupFilename: string }>('/api/backups/restore', {
        archive,
      });
      await loadBackups();
      toast(`Restored from file! Safety backup saved as ${res.safetyBackupFilename}`, 'success');
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Corrupted or invalid backup archive', 'error');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Left Sidebar: Settings Sections */}
      <aside
        className="w-60 lg:w-64 shrink-0 border-r p-3 overflow-y-auto space-y-1"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
          Settings ({SETTINGS_CATEGORIES.length} Sections)
        </div>
        {SETTINGS_CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const active = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              onClick={() => {
                setActiveCategory(cat.id);
                navigate('settings', {
                  params: { settingsTab: cat.id },
                  label: `Settings · ${cat.label}`,
                });
              }}
              className="w-full text-left px-2.5 py-2 rounded transition-colors flex items-start gap-2.5"
              style={{
                backgroundColor: active ? 'var(--pr-button-bg)' : 'transparent',
                color: active ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <Icon size={15} />
              <div className="min-w-0">
                <div className="text-xs font-medium leading-tight">{cat.label}</div>
                <div className="text-[10px] truncate opacity-75 mt-0.5">{cat.desc}</div>
              </div>
            </button>
          );
        })}
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 overflow-y-auto p-5 lg:p-6">
        <div
          className={
            activeCategory === 'appearance'
              ? 'w-full max-w-[1360px] space-y-5'
              : activeCategory === 'categories'
              ? 'w-full max-w-5xl space-y-5'
              : 'w-full max-w-4xl space-y-5'
          }
        >
          {hasUnsavedAppearanceDraft && activeCategory !== 'appearance' && previewAppearance && (
            <div
              className="px-4 py-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{
                backgroundColor: 'var(--pr-accent-subtle-bg)',
                borderColor: 'var(--pr-accent-border)',
              }}
            >
              <span style={{ color: 'var(--pr-heading)' }}>
                You have an unapplied live appearance preview active.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveCategory('appearance')}
                  className="pr-btn text-xs py-1"
                >
                  Back to Appearance
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cancelAppearancePreview();
                    toast('Appearance preview discarded', 'info');
                  }}
                  className="pr-btn text-xs py-1"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await commitAppearance(previewAppearance);
                    toast('Appearance changes applied', 'success');
                  }}
                  className="pr-btn-accent text-xs py-1"
                >
                  <Check size={12} /> Apply Now
                </button>
              </div>
            </div>
          )}
          {/* 1. GENERAL */}
          {activeCategory === 'general' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                General Preferences
              </h1>
              <div className="pr-panel p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Profile Name
                  </label>
                  <input
                    defaultValue={preferences.profileName}
                    onBlur={(e) => updatePreferences({ profileName: e.target.value })}
                    className="pr-input w-full"
                  />
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Workspace Subtitle
                  </label>
                  <input
                    defaultValue={preferences.workspaceLabel}
                    onBlur={(e) => updatePreferences({ workspaceLabel: e.target.value })}
                    className="pr-input w-full"
                  />
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Time Format
                  </label>
                  <select
                    value={preferences.timeFormat}
                    onChange={(e) => updatePreferences({ timeFormat: e.target.value as '12h' | '24h' })}
                    className="pr-input w-full"
                  >
                    <option value="12h">12-hour (AM/PM)</option>
                    <option value="24h">24-hour (HH:MM)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    First Day of Week
                  </label>
                  <select
                    value={preferences.firstDayOfWeek}
                    onChange={(e) => updatePreferences({ firstDayOfWeek: e.target.value as 'monday' | 'sunday' })}
                    className="pr-input w-full"
                  >
                    <option value="monday">Monday</option>
                    <option value="sunday">Sunday</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Currency
                  </label>
                  <select
                    value={preferences.currency}
                    onChange={(e) => updatePreferences({ currency: e.target.value })}
                    className="pr-input w-full"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Default Startup Page
                  </label>
                  <select
                    value={preferences.startupPage}
                    onChange={(e) => updatePreferences({ startupPage: e.target.value as ModuleId })}
                    className="pr-input w-full"
                  >
                    {Object.entries(MODULE_LABELS).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 md:col-span-2">
                  <input
                    type="checkbox"
                    checked={preferences.restoreLastWorkspace}
                    onChange={(e) => updatePreferences({ restoreLastWorkspace: e.target.checked })}
                  />
                  Restore last visited module on startup
                </label>
              </div>

              {/* Startup Experience Section */}
              <StartupSettingsPanel preferences={preferences} updatePreferences={updatePreferences} />

              {/* Desktop System Tray & Background Service */}
              <DesktopBackgroundSettingsCard />
            </div>
          )}

          {/* 2. APPEARANCE & ADAPTIVE COLOUR ENGINE */}
          {activeCategory === 'appearance' && <AppearanceSettingsPanel />}

          {/* 3. DASHBOARD */}
          {activeCategory === 'dashboard' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Dashboard Widgets & Shortcuts
                </h1>
                <button
                  onClick={() =>
                    updatePreferences({
                      dashboardHiddenWidgets: [],
                      dashboardShortcutOrder: [...DEFAULT_PREFERENCES.dashboardShortcutOrder],
                    })
                  }
                  className="pr-btn text-xs"
                >
                  <RotateCcw size={12} /> Reset Layout
                </button>
              </div>
              <div className="pr-panel p-4 space-y-2 text-xs">
                <div className="font-medium mb-2" style={{ color: 'var(--pr-heading)' }}>
                  Home Dashboard Widget Visibility
                </div>
                {HOME_WIDGET_IDS.map((wid) => {
                  const hidden = preferences.dashboardHiddenWidgets.includes(wid);
                  return (
                    <label key={wid} className="flex items-center justify-between py-1.5 border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                      <span className="capitalize">{wid.replace(/-/g, ' ')}</span>
                      <input
                        type="checkbox"
                        checked={!hidden}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? preferences.dashboardHiddenWidgets.filter((x) => x !== wid)
                            : [...preferences.dashboardHiddenWidgets, wid];
                          updatePreferences({ dashboardHiddenWidgets: next });
                        }}
                      />
                    </label>
                  );
                })}
              </div>
              <QuickAccessSettingsPanel />
            </div>
          )}

          {/* 4. PLANNER & ACTIVITY */}
          {activeCategory === 'planner' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Planner, Timers & Revision Rules
              </h1>
              <div className="pr-panel p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Default Session Timer Mode
                  </label>
                  <select
                    value={preferences.activityTimerMode}
                    onChange={(e) =>
                      updatePreferences({ activityTimerMode: e.target.value as AppPreferences['activityTimerMode'] })
                    }
                    className="pr-input w-full"
                  >
                    <option value="stopwatch">Stopwatch (Count Up)</option>
                    <option value="timer">Countdown Timer</option>
                    <option value="pomodoro">Pomodoro</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Pomodoro Interval (Minutes)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    defaultValue={preferences.pomodoroMinutes}
                    onBlur={(e) => updatePreferences({ pomodoroMinutes: Math.max(5, Number(e.target.value) || 25) })}
                    className="pr-input w-full font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Default Revision Offsets (Days after first study, comma-separated)
                  </label>
                  <input
                    defaultValue={preferences.revisionDefaultOffsets.join(', ')}
                    onBlur={(e) => {
                      const nums = e.target.value
                        .split(',')
                        .map((x) => Math.floor(Number(x.trim())))
                        .filter((n) => Number.isInteger(n) && n > 0);
                      if (nums.length > 0) updatePreferences({ revisionDefaultOffsets: nums });
                    }}
                    className="pr-input w-full font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 5. NOTIFICATIONS */}
          {activeCategory === 'notifications' && (() => {
            const offlineCfg = normalizeOfflineNotificationSettings(preferences);
            const moduleMeta: Array<{ key: NotificationModuleKey; label: string; desc: string }> = [
              { key: 'reminders', label: 'Reminders', desc: 'All recurring modes, intervals, advance lead offsets & end dates' },
              { key: 'tasks', label: 'Tasks (Opt-In)', desc: 'Scheduled tasks synced cleanly without creating duplicate bars' },
              { key: 'calendar', label: 'Calendar Events', desc: 'Scheduled calendar events & time-blocked study sessions' },
              { key: 'habits', label: 'Habits (Opt-In)', desc: 'Per-habit daily check-in reminders (only when enabled per habit)' },
              { key: 'revisions', label: 'Revision & Review (Opt-In)', desc: 'Spaced review alerts for plans with reminders enabled' },
              { key: 'milestones', label: 'Project Milestones (Opt-In)', desc: 'Milestone due-date notifications when enabled per milestone' },
              { key: 'timers', label: 'Countdown Timers', desc: 'Completion alert for running countdowns only (stopwatch never alerts)' },
            ];
            const nextAlert = schedulerStatus?.schedules?.[0] || null;
            const isAndroid = isAndroidWrapperPresent();
            const isDesktop = isDesktopElectronPresent();

            const updateOfflineCfg = async (patch: Partial<typeof offlineCfg>, alsoTopLevel?: Partial<typeof preferences>) => {
              await updatePreferences({
                ...(alsoTopLevel || {}),
                offlineNotifications: {
                  ...offlineCfg,
                  ...patch,
                },
              });
              await reconcileAndSyncOfflineSchedules().catch(() => {});
              await refreshNotificationStatus();
            };

            return (
              <div className="space-y-4">
                <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Offline Notifications & Scheduling
                </h1>

                {/* Master Switch & OS Delivery Health */}
                <div className="pr-panel p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-xl">
                      <h2 className="font-semibold text-xs flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                        <Bell size={14} />
                        <span>OS-Native Scheduled Notifications (While Closed)</span>
                      </h2>
                      <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {isAndroid
                          ? 'Uses Android AlarmManager receivers so scheduled alerts wake up reliably without background polling or keeping the app open.'
                          : isDesktop
                          ? 'Registers a single per-user Windows Task Scheduler trigger for the next due alert and executes a tiny headless notifier helper with zero background Electron loop.'
                          : 'Maintains a unified OS-ready notification schedule in local storage. Desktop Electron and native Android wrappers register these alerts with the OS automatically.'}
                      </p>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold shrink-0">
                      <input
                        type="checkbox"
                        checked={offlineCfg.masterEnabled}
                        onChange={async (e) => {
                          await updateOfflineCfg({ masterEnabled: e.target.checked });
                          toast(
                            e.target.checked
                              ? 'Offline scheduled notifications enabled'
                              : 'All OS-scheduled offline notifications cancelled',
                            'info'
                          );
                        }}
                      />
                      <span>{offlineCfg.masterEnabled ? 'Enabled' : 'Disabled'}</span>
                    </label>
                  </div>

                  {/* Status Readout Grid */}
                  <div
                    className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3 rounded-md border"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                        Platform Scheduler
                      </div>
                      <div className="font-semibold mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                        {isAndroid
                          ? androidPerms?.postNotificationsGranted
                            ? androidPerms.canScheduleExactAlarms
                              ? 'Android Exact Alarms Active'
                              : 'Android Inexact Alarms Active'
                            : 'Android Permission Needed'
                          : isDesktop
                          ? windowsTaskStatus?.registered
                            ? 'Windows Task Registered'
                            : offlineCfg.masterEnabled && (schedulerStatus?.activeCount || 0) === 0
                            ? 'Idle (No Upcoming Alerts)'
                            : 'Windows Task Standby'
                          : 'Browser Local Schedule'}
                      </div>
                      <div className="text-[11px] mt-0.5 font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                        {schedulerStatus ? `${schedulerStatus.activeCount} active alert${schedulerStatus.activeCount === 1 ? '' : 's'}` : 'Loading...'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                        Next Scheduled Trigger
                      </div>
                      <div className="font-semibold mt-0.5 truncate" style={{ color: 'var(--pr-heading)' }}>
                        {nextAlert ? nextAlert.publicTitle : 'No future alerts scheduled'}
                      </div>
                      <div className="text-[11px] mt-0.5 font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                        {nextAlert
                          ? schedulerStatus?.nextScheduledLocalLabel ||
                            `${nextAlert.localDate || ''} ${nextAlert.localTime || ''}`.trim() ||
                            new Date(nextAlert.scheduledAtUtcMs).toLocaleTimeString()
                          : windowsTaskStatus?.nextRunIso
                          ? new Date(windowsTaskStatus.nextRunIso).toLocaleString()
                          : '—'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                        Timing Mode
                      </div>
                      <label className="flex items-center gap-2 mt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={offlineCfg.preferExactTiming}
                          onChange={async (e) => {
                            await updateOfflineCfg({ preferExactTiming: e.target.checked });
                          }}
                        />
                        <span>Prefer exact OS alarm timing</span>
                      </label>
                      <div className="text-[10px] mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                        Countdowns automatically request exact timing when permitted.
                      </div>
                    </div>
                  </div>

                  {/* Android & Windows Permission / Test Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {isAndroid && (
                      <>
                        {!androidPerms?.postNotificationsGranted && (
                          <button
                            type="button"
                            onClick={() => {
                              requestAndroidPostNotifications();
                              setTimeout(() => setAndroidPerms(readAndroidPermissionState()), 500);
                            }}
                            className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5"
                          >
                            <Bell size={13} /> Allow Notifications
                          </button>
                        )}
                        {androidPerms?.requiresExactOptIn && !androidPerms.canScheduleExactAlarms && (
                          <button
                            type="button"
                            onClick={() => {
                              requestAndroidExactAlarmAccess();
                            }}
                            className="pr-btn px-3 py-1.5 text-xs"
                          >
                            Allow Exact Timing (Android 12+)
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openAndroidNotificationSettings()}
                          className="pr-btn px-3 py-1.5 text-xs"
                        >
                          OS Notification Settings
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={schedBusy || !offlineCfg.masterEnabled}
                      onClick={async () => {
                        setSchedBusy(true);
                        try {
                          const res = await scheduleTwoMinuteOfflineTest();
                          setSchedulerStatus(res.status);
                          await refreshNotificationStatus();
                          toast(
                            `2-minute offline test scheduled for ${new Date(res.scheduledAtUtcMs).toLocaleTimeString()}`,
                            'success'
                          );
                        } catch (err) {
                          toast(err instanceof Error ? err.message : 'Failed to schedule offline test', 'error');
                        } finally {
                          setSchedBusy(false);
                        }
                      }}
                      className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <CalendarClock size={13} />
                      <span>Schedule 2-Min Offline Test</span>
                    </button>

                    {schedulerStatus?.hasActiveTest && (
                      <button
                        type="button"
                        disabled={schedBusy}
                        onClick={async () => {
                          setSchedBusy(true);
                          try {
                            const st = await cancelTwoMinuteOfflineTest();
                            setSchedulerStatus(st);
                            await refreshNotificationStatus();
                            toast('Cancelled scheduled test notification', 'info');
                          } finally {
                            setSchedBusy(false);
                          }
                        }}
                        className="pr-btn px-3 py-1.5 text-xs"
                      >
                        Cancel Test Alert
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={schedBusy}
                      onClick={async () => {
                        setSchedBusy(true);
                        try {
                          await reconcileAndSyncOfflineSchedules();
                          await refreshNotificationStatus();
                          toast('Schedules reconciled and synced with OS scheduler', 'success');
                        } catch (err) {
                          toast(err instanceof Error ? err.message : 'Reconciliation failed', 'error');
                        } finally {
                          setSchedBusy(false);
                        }
                      }}
                      className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <RefreshCw size={13} />
                      <span>Repair / Reconcile Schedules</span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        if (isDesktop) {
                          const res = await triggerDesktopImmediateTestToast();
                          if (res.ok) toast('Sent immediate Windows toast notification', 'success');
                          else toast(res.error || 'Failed sending Windows test toast', 'warning');
                          return;
                        }
                        if (typeof Notification !== 'undefined') {
                          if (Notification.permission !== 'granted') {
                            await Notification.requestPermission();
                          }
                          if (Notification.permission === 'granted') {
                            new Notification('Procurator Notification Test', {
                              body: 'Foreground desktop notification verified.',
                              icon: '/favicon.ico',
                            });
                            toast('Test notification sent', 'success');
                          } else {
                            toast('Notification permission was not granted by browser or OS', 'warning');
                          }
                        } else {
                          toast('Use Schedule 2-Min Offline Test above on Android or headless hosts', 'info');
                        }
                      }}
                      className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <Bell size={13} />
                      <span>Send Immediate Test</span>
                    </button>
                  </div>

                  {/* Honest OS Guarantees & Limitations */}
                  <div
                    className="p-3 rounded-md border text-[11px] space-y-1"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-secondary)',
                    }}
                  >
                    <p className="font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                      OS Delivery Guarantees & Disclosures
                    </p>
                    <p>
                      <strong>Windows:</strong> Closing Procurator leaves a single lightweight Windows Task Scheduler trigger for your next due alert (with StartWhenAvailable catch-up after sleep/shutdown). Notifications work completely offline with Procurator closed.
                    </p>
                    <p>
                      <strong>Android:</strong> Alerts fire via native AlarmManager when swiped from Recents and automatically re-register after device reboot. Force-stopping the app manually in Android App Settings cancels pending OS alarms until you reopen Procurator, and aggressive OEM battery savers may delay inexact alarms unless exact timing or standard battery allowance is granted.
                    </p>
                  </div>
                </div>

                {/* Connected Modules & Privacy */}
                <div className="pr-panel p-4 space-y-3 text-xs">
                  <h2 className="font-semibold text-xs flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                    <Lock size={14} />
                    <span>Privacy & Connected Modules</span>
                  </h2>

                  <label
                    className="flex items-start gap-2.5 p-3 rounded-md border cursor-pointer"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <input
                      type="checkbox"
                      checked={offlineCfg.hideSensitivePreviews}
                      onChange={async (e) => {
                        await updateOfflineCfg({ hideSensitivePreviews: e.target.checked });
                      }}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block" style={{ color: 'var(--pr-heading)' }}>
                        Hide sensitive previews on lock screen & OS toasts (Recommended)
                      </strong>
                      <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Masks titles into generic reminders on OS notifications while closed or locked. Safe Notes, Vault files, journal content, PINs, and tokens never enter OS notification payloads.
                      </span>
                    </span>
                  </label>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    {moduleMeta.map((m) => (
                      <label
                        key={m.key}
                        className="flex items-start gap-2 p-2.5 rounded-md border cursor-pointer"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                      >
                        <input
                          type="checkbox"
                          checked={offlineCfg.modules[m.key]}
                          onChange={async (e) => {
                            await updateOfflineCfg({
                              modules: {
                                ...offlineCfg.modules,
                                [m.key]: e.target.checked,
                              },
                            });
                          }}
                          className="mt-0.5"
                        />
                        <span>
                          <span className="font-semibold block" style={{ color: 'var(--pr-heading)' }}>{m.label}</span>
                          <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>{m.desc}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Quiet Hours Configuration */}
                <div className="pr-panel p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-semibold text-xs" style={{ color: 'var(--pr-heading)' }}>
                      Quiet Hours
                    </h2>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={offlineCfg.quietHoursEnabled}
                        onChange={(e) => {
                          void updateOfflineCfg(
                            { quietHoursEnabled: e.target.checked },
                            {
                              reminderPreferences: {
                                ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                                quietHoursEnabled: e.target.checked,
                              },
                            }
                          );
                        }}
                      />
                      <span>{offlineCfg.quietHoursEnabled ? 'Enabled' : 'Disabled'}</span>
                    </label>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    During quiet hours, routine notification chimes and banners are silenced so you can study or rest without interruption.
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Quiet Hours Start
                      </label>
                      <input
                        type="time"
                        value={offlineCfg.quietHoursStart || '22:00'}
                        onChange={(e) => {
                          void updateOfflineCfg(
                            { quietHoursStart: e.target.value },
                            {
                              notificationQuietStart: e.target.value,
                              reminderPreferences: {
                                ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                                quietHoursStart: e.target.value,
                              },
                            }
                          );
                        }}
                        className="pr-input w-full font-mono"
                      />
                    </div>
                    <div>
                      <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Quiet Hours End
                      </label>
                      <input
                        type="time"
                        value={offlineCfg.quietHoursEnd || '07:00'}
                        onChange={(e) => {
                          void updateOfflineCfg(
                            { quietHoursEnd: e.target.value },
                            {
                              notificationQuietEnd: e.target.value,
                              reminderPreferences: {
                                ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                                quietHoursEnd: e.target.value,
                              },
                            }
                          );
                        }}
                        className="pr-input w-full font-mono"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={offlineCfg.quietHoursUrgentBypass}
                      onChange={(e) => {
                        void updateOfflineCfg(
                          { quietHoursUrgentBypass: e.target.checked },
                          {
                            reminderPreferences: {
                              ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                              quietHoursUrgentBypass: e.target.checked,
                            },
                          }
                        );
                      }}
                    />
                    <span>Always allow <strong style={{ color: 'var(--pr-error)' }} className="font-semibold">Urgent</strong> reminders and active countdowns to bypass quiet hours</span>
                  </label>
                </div>

                {/* Reminders Defaults */}
                <div className="pr-panel p-4 space-y-3 text-xs">
                  <h2 className="font-semibold text-xs" style={{ color: 'var(--pr-heading)' }}>
                    Alert Behavior & Defaults
                  </h2>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Default Snooze Time
                      </label>
                      <select
                        value={offlineCfg.defaultSnoozeMinutes || 10}
                        onChange={(e) => {
                          const mins = Number(e.target.value);
                          void updateOfflineCfg(
                            { defaultSnoozeMinutes: mins },
                            {
                              reminderPreferences: {
                                ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                                defaultSnoozeMinutes: mins,
                              },
                            }
                          );
                        }}
                        className="pr-input w-full"
                      >
                        <option value={5}>5 minutes</option>
                        <option value={10}>10 minutes</option>
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                        <option value={60}>1 hour</option>
                      </select>
                    </div>

                    <div>
                      <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Default Priority
                      </label>
                      <select
                        value={(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES).defaultPriority || 'normal'}
                        onChange={(e) =>
                          updatePreferences({
                            reminderPreferences: {
                              ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                              defaultPriority: e.target.value as 'low' | 'normal' | 'high' | 'urgent',
                            },
                          })
                        }
                        className="pr-input w-full"
                      >
                        <option value="low">Low</option>
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>

                    <div>
                      <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Missed Alerts Policy
                      </label>
                      <select
                        value={offlineCfg.missedPolicy}
                        onChange={(e) => {
                          const nextPolicy = e.target.value as 'skip' | 'deliver_most_recent' | 'summarize' | 'deliver_once';
                          const legacyMapped: 'mark_missed' | 'deliver_once' | 'summarize' =
                            nextPolicy === 'deliver_once'
                              ? 'deliver_once'
                              : nextPolicy === 'skip'
                              ? 'mark_missed'
                              : 'summarize';
                          void updateOfflineCfg(
                            { missedPolicy: nextPolicy },
                            {
                              reminderPreferences: {
                                ...(preferences.reminderPreferences || DEFAULT_REMINDER_PREFERENCES),
                                missedPolicyDefault: legacyMapped,
                              },
                            }
                          );
                        }}
                        className="pr-input w-full"
                      >
                        <option value="summarize">Single summary on next open (no burst)</option>
                        <option value="deliver_once">Deliver once on next launch</option>
                        <option value="deliver_most_recent">Deliver most recent missed only</option>
                        <option value="skip">Skip missed alerts silently</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={offlineCfg.soundEnabled}
                        onChange={(e) => {
                          void updateOfflineCfg(
                            { soundEnabled: e.target.checked },
                            { notificationSound: e.target.checked }
                          );
                        }}
                      />
                      <span>Play subtle audio chime when alerts trigger</span>
                    </label>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 6. NOTES & EDITOR */}
          {activeCategory === 'notes' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Notes & Editor Defaults
              </h1>
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Default Canvas Zoom ({preferences.notesDefaultZoom}%)
                  </label>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    step={5}
                    value={preferences.notesDefaultZoom}
                    onChange={(e) => updatePreferences({ notesDefaultZoom: Number(e.target.value) })}
                    className="w-64 accent-[var(--pr-accent)]"
                  />
                </div>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={preferences.notesShowGrid}
                    onChange={(e) => updatePreferences({ notesShowGrid: e.target.checked })}
                  />
                  Show background alignment grid by default
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={preferences.notesSnapToGrid}
                    onChange={(e) => updatePreferences({ notesSnapToGrid: e.target.checked })}
                  />
                  Snap moved/resized boxes to 20px grid
                </label>
              </div>

              <div className="pr-panel p-4 space-y-3 text-xs">
                <div>
                  <h2 className="text-xs font-semibold mb-1" style={{ color: 'var(--pr-heading)' }}>
                    Intelligent Paste & Mathematical Formatting
                  </h2>
                  <p className="text-[11px] mb-2" style={{ color: 'var(--pr-text-secondary)' }}>
                    Control how mathematical expressions from ChatGPT, websites, textbooks, and documents are detected and rendered on paste.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="mathPasteMode"
                      checked={(preferences.mathPasteMode || 'auto') === 'auto'}
                      onChange={() => updatePreferences({ mathPasteMode: 'auto' })}
                      className="mt-0.5 accent-[var(--pr-accent)]"
                    />
                    <div>
                      <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        Automatic (Recommended Default)
                      </span>
                      <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Convert clearly recognized mathematical expressions automatically. Shows non-blocking suggestions only for ambiguous text.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="mathPasteMode"
                      checked={preferences.mathPasteMode === 'ask'}
                      onChange={() => updatePreferences({ mathPasteMode: 'ask' })}
                      className="mt-0.5 accent-[var(--pr-accent)]"
                    />
                    <div>
                      <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        Ask before converting
                      </span>
                      <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Display a compact conversion suggestion whenever mathematical content is detected.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="mathPasteMode"
                      checked={preferences.mathPasteMode === 'preserve'}
                      onChange={() => updatePreferences({ mathPasteMode: 'preserve' })}
                      className="mt-0.5 accent-[var(--pr-accent)]"
                    />
                    <div>
                      <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        Preserve original
                      </span>
                      <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Paste content as raw text without automatic conversion.
                      </p>
                    </div>
                  </label>
                </div>

                <div className="pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferences.mathTypingConversion !== false}
                      onChange={(e) => updatePreferences({ mathTypingConversion: e.target.checked })}
                      className="accent-[var(--pr-accent)]"
                    />
                    <span>Auto-convert completed math while typing (e.g. $...$, \(...\), \[...\])</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* CATEGORIES & LABELS */}
          {activeCategory === 'categories' && (
            <div className="space-y-4">
              <div>
                <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Categories &amp; Labels
                </h1>
                <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                  Manage, rename, reorder, archive, delete, or restore default categories across every workspace module.
                </p>
              </div>
              <div className="pr-panel p-4">
                <ActivityCategoriesPanel />
              </div>
              <div className="pr-panel p-4">
                <CategoryManagerPanel />
              </div>
            </div>
          )}

          {/* 7. STORAGE & SYNC */}
          {activeCategory === 'storage' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Storage & Offline-First Sync
                </h1>
                <button
                  onClick={() => {
                    refreshStorageStats();
                    loadStorageAndUpdateStatus();
                  }}
                  className="pr-btn text-xs"
                >
                  <RefreshCw size={12} /> Refresh Stats
                </button>
              </div>

              {storageInfo?.isMigratedFromLegacy && (
                <div
                  className="pr-panel p-4 border text-xs space-y-1"
                  style={{ borderColor: 'var(--pr-accent-border)', backgroundColor: 'var(--pr-accent-subtle-bg)' }}
                >
                  <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                    <CheckCircle2 size={14} style={{ color: 'var(--pr-success)' }} />
                    Legacy Workspace Migrated Safely
                  </div>
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    Your existing workspace data was copied safely from{' '}
                    <span className="font-mono">{storageInfo.legacySourceDir}</span> to your permanent storage directory.
                  </p>
                </div>
              )}

              {storageStats && (
                <div className="pr-panel p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between pb-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                    <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Permanent Storage Diagnostics
                    </span>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded"
                      style={{
                        backgroundColor: 'var(--pr-panel-alt-bg)',
                        color: storageInfo?.isPermanent ? 'var(--pr-success)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {storageInfo?.isPermanent ? 'Permanent User-Data Storage' : 'Workspace Relative Storage'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Root Data Directory</span>
                    <span className="font-mono text-right break-all">{storageInfo?.rootDir || storageStats.dataDirectory}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>SQLite Database (Schema v{storageInfo?.schemaVersion ?? 8})</span>
                    <span className="font-mono">{formatBytes(storageStats.databaseSizeBytes)}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Managed Local Files ({storageStats.managedFilesCount})</span>
                    <span className="font-mono">{formatBytes(storageStats.managedFilesSizeBytes)}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Encrypted Safe Notes Blobs</span>
                    <span className="font-mono">{storageInfo?.vaultBlobsCount ?? 0}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Backup Archives ({storageStats.backupsCount})</span>
                    <span className="font-mono">{formatBytes(storageStats.backupsSizeBytes)}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Staged Updates Directory</span>
                    <span className="font-mono text-right break-all">{storageInfo?.updatesDir || `${storageStats.dataDirectory}/updates`}</span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Items in Recycle Bin</span>
                    <span className="font-mono">{storageStats.binItemCount}</span>
                  </div>
                </div>
              )}

              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Opt-In Sync Configuration (Offline-Only by Default)
                </div>
                <select
                  value={preferences.syncMode}
                  onChange={(e) => updatePreferences({ syncMode: e.target.value as AppPreferences['syncMode'] })}
                  className="pr-input w-full"
                >
                  <option value="local-only">Local-Only (100% Offline, No Network Sync)</option>
                  <option value="manual">Manual Sync (User-Triggered)</option>
                  <option value="automatic">Automatic Background Sync</option>
                </select>
                {preferences.syncMode !== 'local-only' && (
                  <input
                    defaultValue={preferences.syncEndpoint}
                    onBlur={(e) => updatePreferences({ syncEndpoint: e.target.value })}
                    placeholder="Self-hosted or WebDAV sync endpoint URL..."
                    className="pr-input w-full"
                  />
                )}
              </div>

              <LanSyncSettingsPanel toast={toast} />
            </div>
          )}

          {/* 8. AI & INTEGRATIONS (LOCAL MCP SERVER & CONTROL CONSOLE) */}
          {activeCategory === 'ai' && <McpSettingsPanel />}

          {/* 9. PRIVACY & SECURITY */}
          {activeCategory === 'privacy' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Privacy & Security
              </h1>

              <PrivacySecurityPanel />

              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Workspace Privacy & Retention
                </div>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Procurator runs strictly local-first with zero telemetry, zero mandatory cloud accounts, strict local path confinement for managed files, and parameterized SQLite persistence.
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={preferences.clipboardExternalCapture}
                    onChange={(e) => updatePreferences({ clipboardExternalCapture: e.target.checked })}
                  />
                  Allow opt-in external clipboard capture when pasting into workspace (Safe Notes are always excluded)
                </label>
                <div>
                  <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Recycle Bin Retention Policy (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    defaultValue={preferences.binRetentionDays}
                    onBlur={(e) => updatePreferences({ binRetentionDays: Math.max(1, Number(e.target.value) || 30) })}
                    className="pr-input w-32 font-mono"
                  />
                </div>
                <div className="flex gap-2 pt-2">
                  <button onClick={() => setRecycleBinOpen(true)} className="pr-btn text-xs">
                    Open Central Recycle Bin
                  </button>
                  <button onClick={() => setHistoryOpen(true)} className="pr-btn text-xs">
                    Open Change History
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 10. DATA MANAGEMENT (SHA-256 BACKUP & RESTORE) */}
          {activeCategory === 'data' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Data Management — Backup & Restore
              </h1>
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Central Recycle Bin &amp; Retention
                    </div>
                    <p style={{ color: 'var(--pr-text-secondary)' }}>
                      Deleted files, folders, notes, and module records stay recoverable here. Auto-purge is OFF by default.
                    </p>
                  </div>
                  <button onClick={() => setRecycleBinOpen(true)} className="pr-btn-accent text-xs px-3 py-1.5">
                    Open Central Recycle Bin
                  </button>
                </div>
                <label className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(preferences.binAutoPurgeEnabled)}
                    onChange={(e) => updatePreferences({ binAutoPurgeEnabled: e.target.checked })}
                  />
                  Enable automatic Recycle Bin purging after retention period (default: disabled)
                </label>
                {preferences.binAutoPurgeEnabled && (
                  <div className="flex items-center gap-2">
                    <span style={{ color: 'var(--pr-text-secondary)' }}>Retention period (days):</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      defaultValue={preferences.binRetentionDays || 30}
                      onBlur={(e) => updatePreferences({ binRetentionDays: Math.max(1, Number(e.target.value) || 30) })}
                      className="pr-input w-24 font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="pr-panel p-4 space-y-3 text-xs">
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Every `.procurator` archive includes a SHA-256 integrity checksum. Restoring any archive automatically saves a pre-restore safety backup first.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => createBackup('full')} className="pr-btn pr-btn-primary text-xs">
                    <Archive size={13} /> Create Full Backup
                  </button>
                  <button onClick={() => createBackup('data-only')} className="pr-btn text-xs">
                    <Plus size={13} /> Data-Only Backup
                  </button>
                  <button onClick={() => createBackup('settings-only')} className="pr-btn text-xs">
                    <Plus size={13} /> Settings & Themes Backup
                  </button>
                  <button onClick={() => restoreUploadRef.current?.click()} className="pr-btn text-xs ml-auto">
                    <Upload size={13} /> Restore from .procurator File
                  </button>
                  <input
                    ref={restoreUploadRef}
                    type="file"
                    accept=".procurator,.json"
                    className="hidden"
                    onChange={handleRestoreUpload}
                  />
                </div>
              </div>

              <div className="pr-panel overflow-hidden">
                {backups.length === 0 ? (
                  <div className="p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    No local backup archives created yet.
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                        <th className="p-3">Archive</th>
                        <th className="p-3">Kind</th>
                        <th className="p-3">Schema</th>
                        <th className="p-3">Files / Vault</th>
                        <th className="p-3">Size</th>
                        <th className="p-3">Integrity</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {backups.map((b) => (
                        <tr key={b.filename} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                          <td className="p-3 font-mono text-[11px]">{b.filename}</td>
                          <td className="p-3 capitalize">{b.kind}</td>
                          <td className="p-3 font-mono text-[11px]">
                            v{b.schemaVersion ?? 8}
                          </td>
                          <td className="p-3 font-mono text-[11px]">
                            {b.filesCount ?? 0} files / {b.blobsCount ?? 0} vault
                          </td>
                          <td className="p-3 font-mono">{formatBytes(b.sizeBytes)}</td>
                          <td className="p-3">
                            <span style={{ color: b.verified ? 'var(--pr-success)' : 'var(--pr-error)' }}>
                              {b.verified ? 'Verified' : 'Corrupted'}
                            </span>
                          </td>
                          <td className="p-3 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() =>
                                void downloadAuthorizedFile(
                                  `/api/backups/${encodeURIComponent(b.filename)}/download`,
                                  b.filename
                                ).catch((err) => toast(err instanceof Error ? err.message : 'Download failed', 'error'))
                              }
                              className="pr-btn py-1 px-2 text-[11px] inline-flex cursor-pointer"
                            >
                              Download
                            </button>
                            <button
                              disabled={!b.verified}
                              onClick={() => restoreBackupByName(b.filename)}
                              className="pr-btn py-1 px-2 text-[11px]"
                            >
                              Restore
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* 11. APPLICATION UPDATES */}
          {activeCategory === 'updates' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    Application Updates & Recovery
                  </h1>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                    Upgrade safely across releases while preserving your SQLite database, files, themes, and Safe Notes Vault.
                  </p>
                </div>
                <button
                  onClick={checkForUpdates}
                  disabled={checkingUpdates}
                  className="pr-btn-accent text-xs px-3 py-1.5"
                >
                  <RefreshCw size={13} className={checkingUpdates ? 'animate-spin' : ''} />
                  {checkingUpdates ? 'Checking...' : 'Check for Updates'}
                </button>
              </div>

              {/* Current Version & Status */}
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>Installed Version</div>
                    <div className="text-sm font-semibold font-mono mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                      v{APP_VERSION}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>Latest Available Version</div>
                    <div className="text-sm font-semibold font-mono mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                      {updateInfo?.latestVersion ? `v${updateInfo.latestVersion}` : 'Not checked yet'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>Schema & Build Date</div>
                    <div className="text-sm font-mono mt-0.5" style={{ color: 'var(--pr-heading)' }}>
                      v{storageInfo?.schemaVersion ?? 8} · {APP_BUILD_DATE}
                    </div>
                  </div>
                </div>

                {updateInfo && (
                  <div
                    className="p-3 rounded border space-y-2"
                    style={{
                      borderColor: updateInfo.hasUpdate ? 'var(--pr-accent-border)' : 'var(--pr-border)',
                      backgroundColor: updateInfo.hasUpdate ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                        {updateInfo.hasUpdate ? (
                          <ArrowUpCircle size={14} style={{ color: 'var(--pr-accent)' }} />
                        ) : updateInfo.requiresAuth ? (
                          <Lock size={14} style={{ color: 'var(--pr-warning)' }} />
                        ) : (
                          <CheckCircle2 size={14} style={{ color: 'var(--pr-success)' }} />
                        )}
                        {updateInfo.hasUpdate
                          ? `Update Available: Procurator v${updateInfo.latestVersion}`
                          : updateInfo.requiresAuth
                          ? 'Private GitHub Repository — Authentication or Manual Package Needed'
                          : `Up to Date (v${updateInfo.currentVersion})`}
                      </span>
                      {updateInfo.releaseDate && (
                        <span className="text-[11px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                          {updateInfo.releaseDate.slice(0, 10)}
                        </span>
                      )}
                    </div>
                    {updateInfo.releaseNotes && (
                      <pre
                        className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed"
                        style={{ color: 'var(--pr-text-secondary)' }}
                      >
                        {updateInfo.releaseNotes}
                      </pre>
                    )}

                    {updateInfo.hasUpdate && updateInfo.installerFilename && (
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        <button onClick={handleDownloadUpdate} className="pr-btn pr-btn-primary text-xs">
                          <Download size={13} /> Download {updateInfo.installerFilename}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {(downloadProgress.status === 'downloading' ||
                  downloadProgress.status === 'verifying' ||
                  downloadProgress.status === 'completed' ||
                  downloadProgress.status === 'error') && (
                  <div className="p-3 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                    <div className="flex justify-between text-[11px]">
                      <span style={{ color: 'var(--pr-heading)' }}>
                        {downloadProgress.status === 'downloading'
                          ? `Downloading ${downloadProgress.filename}...`
                          : downloadProgress.status === 'verifying'
                          ? `Verifying SHA-256 integrity of ${downloadProgress.filename}...`
                          : downloadProgress.status === 'completed'
                          ? `Ready to install: ${downloadProgress.filename}`
                          : `Download error: ${downloadProgress.error}`}
                      </span>
                      <span className="font-mono">{downloadProgress.percent}%</span>
                    </div>
                    <div className="w-full h-2 rounded overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${downloadProgress.percent}%`,
                          backgroundColor:
                            downloadProgress.status === 'error' ? 'var(--pr-error)' : 'var(--pr-progress-fill)',
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Pre-Update Recovery & Installation */}
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <Shield size={14} /> Pre-Update Recovery & Safe Upgrade
                </div>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  Installing a newer version automatically preserves your data folder ({storageInfo?.rootDir || '%APPDATA%\\Procurator'}). Before applying any update, create or verify a complete pre-update recovery backup.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={createSafetyUpdateBackup}
                    disabled={creatingSafetyBackup}
                    className="pr-btn text-xs"
                  >
                    <Archive size={13} />
                    {creatingSafetyBackup ? 'Creating & Verifying...' : 'Create & Verify Pre-Update Safety Backup'}
                  </button>
                  <button
                    onClick={() => applyUpdateAndRestart(stagedPackages[0]?.filename)}
                    disabled={creatingSafetyBackup}
                    className="pr-btn pr-btn-primary text-xs"
                  >
                    <ArrowUpCircle size={13} />
                    {stagedPackages.length > 0
                      ? 'Backup, Install Update & Restart'
                      : 'Create Safety Backup & Prepare Restart'}
                  </button>
                </div>
                {lastSafetyBackup && (
                  <div className="text-[11px] font-mono" style={{ color: 'var(--pr-success)' }}>
                    Verified pre-update safety backup ready: {lastSafetyBackup}
                  </div>
                )}
              </div>

              {/* Private Repository Authentication (Zero Embedded Secrets) */}
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <KeyRound size={14} /> Private GitHub Repository Access (Optional)
                </div>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  This repository is private, so no personal tokens are embedded in the application. Provide a read-only GitHub PAT locally on your machine to check releases directly, or upload an installer downloaded from GitHub Actions below.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      GitHub Repository Owner
                    </label>
                    <input
                      defaultValue={preferences.githubRepoOwner || ''}
                      onBlur={(e) => updatePreferences({ githubRepoOwner: e.target.value.trim() })}
                      placeholder="your-github-username"
                      className="pr-input w-full font-mono"
                    />
                  </div>
                  <div>
                    <label className="block mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      GitHub Repository Name
                    </label>
                    <input
                      defaultValue={preferences.githubRepoName || 'Overall-dashboard-for-college-students-'}
                      onBlur={(e) => updatePreferences({ githubRepoName: e.target.value.trim() })}
                      placeholder="Overall-dashboard-for-college-students-"
                      className="pr-input w-full font-mono"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={githubTokenInput}
                    onChange={(e) => setGithubTokenInput(e.target.value)}
                    placeholder={hasTokenConfigured ? 'Token stored locally (enter new token to replace)' : 'Paste GitHub PAT (ghp_... / github_pat_...)'}
                    className="pr-input flex-1 min-w-[220px] font-mono"
                  />
                  <button onClick={saveGithubToken} className="pr-btn text-xs">
                    Save Token Locally
                  </button>
                  {hasTokenConfigured && (
                    <button onClick={clearGithubToken} className="pr-btn text-xs">
                      Clear Token
                    </button>
                  )}
                </div>
              </div>

              {/* Manual Update Packages */}
              <div className="pr-panel p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <FolderOpen size={14} /> Manual Update Installer Staging
                    </div>
                    <p style={{ color: 'var(--pr-text-secondary)' }}>
                      Download <span className="font-mono">Procurator-*-Setup.exe</span> or portable packages from GitHub Actions artifacts and stage them here for SHA-256 verification and backup-guarded installation.
                    </p>
                  </div>
                  <button onClick={() => updateUploadRef.current?.click()} className="pr-btn text-xs">
                    <Upload size={13} /> Stage .exe / .zip Installer
                  </button>
                  <input
                    ref={updateUploadRef}
                    type="file"
                    accept=".exe,.msi,.zip"
                    className="hidden"
                    onChange={handleUploadUpdatePackage}
                  />
                </div>
                {stagedPackages.length === 0 ? (
                  <div className="text-[11px] py-3 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                    No staged Windows installer packages in {storageInfo?.updatesDir || 'updates folder'}.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {stagedPackages.map((pkg) => (
                      <div
                        key={pkg.filename}
                        className="p-2.5 rounded border flex flex-wrap items-center justify-between gap-2"
                        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                      >
                        <div>
                          <div className="font-mono font-medium" style={{ color: 'var(--pr-heading)' }}>
                            {pkg.filename}
                          </div>
                          <div className="text-[10px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                            {formatBytes(pkg.sizeBytes)} · SHA-256: {pkg.sha256.slice(0, 16)}...
                          </div>
                        </div>
                        <button
                          onClick={() => applyUpdateAndRestart(pkg.filename)}
                          className="pr-btn-accent text-xs px-2.5 py-1"
                        >
                          Backup & Install
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 12. KEYBOARD SHORTCUTS */}
          {activeCategory === 'shortcuts' && <KeyboardShortcutsSettingsPanel />}

          {/* 13. ABOUT PROCURATOR */}
          {activeCategory === 'about' && (
            <div className="space-y-4">
              <h1 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                About Procurator
              </h1>
              <div className="pr-panel p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4 text-xs">
                <ProcuratorLogo variant="full" className="w-20 h-20 p-1" />
                <div className="space-y-2">
                  <div className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    Procurator — Personal Workspace & Academic Command Center (v{APP_VERSION})
                  </div>
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    Local-first unified workspace combining 15 integrated modules (Home, Planner, Reminders, General Notes, Academics, Projects, Future Plans, Resources, Tools &amp; Components, Activity Log, Money Manager, Other Skills, Revision &amp; Review, Progress &amp; Analytics, and Settings) backed by local SQLite and permanent managed file storage.
                  </p>
                  <div className="pt-1 text-[11px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                    Version: v{APP_VERSION} ({APP_BUILD_DATE}) · Schema v{storageInfo?.schemaVersion ?? 9} · React 19 + Express + Node.js SQLite
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
