import type {
  ModuleId,
  NotificationSchedulerStatus,
  PublicScheduleCachePayload,
} from '../../shared/types';
import { api } from '../api';

export interface AndroidPermissionState {
  platform: 'android';
  sdkInt: number;
  postNotificationsGranted: boolean;
  notificationsEnabled: boolean;
  canScheduleExactAlarms: boolean;
  requiresExactOptIn: boolean;
}

export interface WindowsTaskSchedulerStatus {
  supported: boolean;
  taskName?: string;
  registered: boolean;
  state: string | null;
  nextRunIso: string | null;
  helperExists?: boolean;
}

export interface PendingNativeAction {
  actionId: string;
  scheduleId: string;
  occurrenceKey: string;
  action: 'snooze_10' | 'mark_done' | 'dismiss';
  triggeredAtUtcMs: number;
}

export interface ProtocolActivationPayload {
  type: 'open' | 'action';
  op: 'open' | 'snooze_10' | 'mark_done';
  sid: string;
  occ?: string;
}

interface AndroidNativeBridge {
  syncSchedules?: (jsonStr: string) => string;
  getPermissionState?: () => string;
  requestPostNotifications?: () => boolean;
  requestExactAlarmAccess?: () => boolean;
  openNotificationSettings?: () => boolean;
  scheduleTestNotification?: (delaySeconds: number) => string;
  cancelTestNotification?: () => boolean;
  consumePendingActions?: () => string;
  consumePendingDeepLink?: () => string;
}

interface DesktopNotificationsBridge {
  isDesktop?: boolean;
  notificationsSyncWindows?: () => Promise<{ ok?: boolean; synced?: boolean; action?: string; nextRunAtUtcMs?: number | null }>;
  notificationsGetWindowsStatus?: () => Promise<WindowsTaskSchedulerStatus>;
  notificationsShowTestToast?: (opts?: { title?: string; body?: string }) => Promise<{ ok?: boolean; error?: string }>;
  notificationsConsumePendingActivation?: () => Promise<ProtocolActivationPayload | null>;
  onNotificationActivated?: (cb: (payload: ProtocolActivationPayload) => void) => () => void;
}

function getAndroidBridge(): AndroidNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ProcuratorNativeNotifications?: AndroidNativeBridge };
  return w.ProcuratorNativeNotifications || null;
}

function getDesktopBridge(): DesktopNotificationsBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { procuratorDesktop?: DesktopNotificationsBridge };
  return w.procuratorDesktop || null;
}

export function isAndroidWrapperPresent(): boolean {
  const b = getAndroidBridge();
  return Boolean(b && typeof b.syncSchedules === 'function');
}

export function isDesktopElectronPresent(): boolean {
  const d = getDesktopBridge();
  return Boolean(d && d.isDesktop && typeof d.notificationsSyncWindows === 'function');
}

export function readAndroidPermissionState(): AndroidPermissionState | null {
  const b = getAndroidBridge();
  if (!b || typeof b.getPermissionState !== 'function') return null;
  try {
    return JSON.parse(b.getPermissionState()) as AndroidPermissionState;
  } catch {
    return null;
  }
}

export function requestAndroidPostNotifications(): boolean {
  const b = getAndroidBridge();
  if (!b || typeof b.requestPostNotifications !== 'function') return false;
  return b.requestPostNotifications();
}

export function requestAndroidExactAlarmAccess(): boolean {
  const b = getAndroidBridge();
  if (!b || typeof b.requestExactAlarmAccess !== 'function') return false;
  return b.requestExactAlarmAccess();
}

export function openAndroidNotificationSettings(): boolean {
  const b = getAndroidBridge();
  if (!b || typeof b.openNotificationSettings !== 'function') return false;
  return b.openNotificationSettings();
}

export async function getWindowsSchedulerStatus(): Promise<WindowsTaskSchedulerStatus | null> {
  const d = getDesktopBridge();
  if (!d || typeof d.notificationsGetWindowsStatus !== 'function') return null;
  try {
    return await d.notificationsGetWindowsStatus();
  } catch {
    return null;
  }
}

export async function triggerDesktopImmediateTestToast(): Promise<{ ok: boolean; error?: string }> {
  const d = getDesktopBridge();
  if (d && typeof d.notificationsShowTestToast === 'function') {
    const res = await d.notificationsShowTestToast({
      title: 'Procurator Test Notification',
      body: 'Native Windows toast notifications are active.',
    });
    return { ok: Boolean(res?.ok), error: res?.error };
  }
  return { ok: false, error: 'Desktop toast bridge unavailable in browser mode.' };
}

export async function getNotificationSchedulerStatus(): Promise<NotificationSchedulerStatus> {
  return await api.get<NotificationSchedulerStatus>('/api/notifications/scheduler/status');
}

export async function syncPayloadWithNativeOS(payload: PublicScheduleCachePayload): Promise<{
  platform: 'android' | 'windows_desktop' | 'web';
  androidSync?: Record<string, unknown> | null;
  windowsSync?: Record<string, unknown> | null;
}> {
  const android = getAndroidBridge();
  if (android && typeof android.syncSchedules === 'function') {
    try {
      const raw = android.syncSchedules(JSON.stringify(payload));
      return {
        platform: 'android',
        androidSync: raw ? (JSON.parse(raw) as Record<string, unknown>) : null,
      };
    } catch {
      return { platform: 'android', androidSync: null };
    }
  }

  const desktop = getDesktopBridge();
  if (desktop && typeof desktop.notificationsSyncWindows === 'function') {
    try {
      const res = await desktop.notificationsSyncWindows();
      return {
        platform: 'windows_desktop',
        windowsSync: (res || null) as Record<string, unknown> | null,
      };
    } catch {
      return { platform: 'windows_desktop', windowsSync: null };
    }
  }

  return { platform: 'web' };
}

export async function reconcileAndSyncOfflineSchedules(): Promise<{
  status: NotificationSchedulerStatus;
  cachePayload: PublicScheduleCachePayload;
  nativePlatform: 'android' | 'windows_desktop' | 'web';
}> {
  const res = await api.post<{
    status: NotificationSchedulerStatus;
    cachePayload: PublicScheduleCachePayload;
  }>('/api/notifications/scheduler/reconcile', {}, { timeoutMs: 10_000 });

  const nativeRes = await syncPayloadWithNativeOS(res.cachePayload);
  return {
    status: res.status,
    cachePayload: res.cachePayload,
    nativePlatform: nativeRes.platform,
  };
}

export async function scheduleTwoMinuteOfflineTest(): Promise<{
  status: NotificationSchedulerStatus;
  testScheduleId: string;
  scheduledAtUtcMs: number;
  nativePlatform: 'android' | 'windows_desktop' | 'web';
}> {
  const res = await api.post<{
    ok: boolean;
    testScheduleId: string;
    scheduledAtUtcMs: number;
    status: NotificationSchedulerStatus;
    cachePayload: PublicScheduleCachePayload;
  }>('/api/notifications/scheduler/test', { delaySeconds: 120 });

  const nativeRes = await syncPayloadWithNativeOS(res.cachePayload);
  return {
    status: res.status,
    testScheduleId: res.testScheduleId,
    scheduledAtUtcMs: res.scheduledAtUtcMs,
    nativePlatform: nativeRes.platform,
  };
}

export async function cancelTwoMinuteOfflineTest(): Promise<NotificationSchedulerStatus> {
  const res = await api.post<{
    ok: boolean;
    status: NotificationSchedulerStatus;
    cachePayload: PublicScheduleCachePayload;
  }>('/api/notifications/scheduler/test/cancel', {});

  const android = getAndroidBridge();
  if (android && typeof android.cancelTestNotification === 'function') {
    try {
      android.cancelTestNotification();
    } catch {
      // ignore
    }
  }
  await syncPayloadWithNativeOS(res.cachePayload);
  return res.status;
}

export function resolveDeepLinkRoute(route: string): {
  moduleId: ModuleId;
  entityId?: string | null;
  params?: Record<string, string>;
} {
  const trimmed = (route || '').trim();
  if (!trimmed || trimmed === 'reminders' || trimmed.startsWith('reminders:')) {
    return { moduleId: 'reminders' };
  }
  if (trimmed === 'planner:tasks' || trimmed.startsWith('planner:task:')) {
    return { moduleId: 'planner', params: { tab: 'tasks' } };
  }
  if (trimmed === 'planner:calendar' || trimmed.startsWith('planner:event:')) {
    return { moduleId: 'planner', params: { tab: 'calendar' } };
  }
  if (trimmed === 'home:habits' || trimmed === 'home:timer' || trimmed.startsWith('home:habit:')) {
    return { moduleId: 'home' };
  }
  if (trimmed === 'revision-review' || trimmed.startsWith('revision-review:')) {
    return { moduleId: 'revision-review', params: { view: 'revision' } };
  }
  if (trimmed === 'settings:notifications') {
    return { moduleId: 'settings', params: { settingsTab: 'notifications' } };
  }
  if (trimmed.startsWith('projects:milestones:')) {
    const projectId = trimmed.slice('projects:milestones:'.length);
    return { moduleId: 'projects', entityId: projectId || null };
  }
  if (trimmed.startsWith('projects:')) {
    const projectId = trimmed.slice('projects:'.length);
    return { moduleId: 'projects', entityId: projectId || null };
  }
  return { moduleId: 'reminders' };
}

export async function executeOfflineNotificationAction(payload: {
  scheduleId: string;
  occurrenceKey?: string;
  action: 'snooze_10' | 'mark_done' | 'dismiss';
}): Promise<{ ok: boolean; error?: string; status?: NotificationSchedulerStatus; cachePayload?: PublicScheduleCachePayload }> {
  const res = await api.post<{
    ok: boolean;
    status: NotificationSchedulerStatus;
    cachePayload: PublicScheduleCachePayload;
  }>('/api/notifications/scheduler/action', payload);
  if (res?.cachePayload) {
    await syncPayloadWithNativeOS(res.cachePayload);
  }
  return res;
}

export async function drainPendingNativeEvents(options: {
  onNavigate: (target: { moduleId: ModuleId; entityId?: string | null; params?: Record<string, string> }) => void;
  onActionApplied?: (action: string) => void;
  onActionRejected?: (message: string) => void;
}): Promise<boolean> {
  let mutated = false;

  // 1. Drain Android pending notification actions & deep links
  const android = getAndroidBridge();
  if (android) {
    if (typeof android.consumePendingActions === 'function') {
      try {
        const raw = android.consumePendingActions();
        const actions = JSON.parse(raw || '[]') as PendingNativeAction[];
        for (const item of actions) {
          if (!item?.scheduleId || !item?.action) continue;
          try {
            await executeOfflineNotificationAction({
              scheduleId: item.scheduleId,
              occurrenceKey: item.occurrenceKey,
              action: item.action,
            });
            mutated = true;
            options.onActionApplied?.(item.action);
          } catch (err) {
            options.onActionRejected?.(err instanceof Error ? err.message : String(err));
          }
        }
      } catch {
        // ignore parse failures
      }
    }

    if (typeof android.consumePendingDeepLink === 'function') {
      try {
        const routeOrSid = (android.consumePendingDeepLink() || '').trim();
        if (routeOrSid) {
          if (routeOrSid.includes(':') || ['reminders', 'revision-review'].includes(routeOrSid)) {
            options.onNavigate(resolveDeepLinkRoute(routeOrSid));
          } else {
            const st = await getNotificationSchedulerStatus().catch(() => null);
            const matched = st?.schedules.find((u) => u.id === routeOrSid);
            options.onNavigate(resolveDeepLinkRoute(matched?.deepLinkRoute || 'reminders'));
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // 2. Drain Electron pending protocol activation
  const desktop = getDesktopBridge();
  if (desktop && typeof desktop.notificationsConsumePendingActivation === 'function') {
    try {
      const act = await desktop.notificationsConsumePendingActivation();
      if (act) {
        await handleProtocolActivation(act, options);
        if (act.op === 'snooze_10' || act.op === 'mark_done') {
          mutated = true;
        }
      }
    } catch {
      // ignore
    }
  }

  return mutated;
}

export async function handleProtocolActivation(
  act: ProtocolActivationPayload,
  options: {
    onNavigate: (target: { moduleId: ModuleId; entityId?: string | null; params?: Record<string, string> }) => void;
    onActionApplied?: (action: string) => void;
    onActionRejected?: (message: string) => void;
  }
): Promise<void> {
  if (!act || !act.sid) return;
  if (act.op === 'snooze_10' || act.op === 'mark_done') {
    try {
      await executeOfflineNotificationAction({
        scheduleId: act.sid,
        occurrenceKey: act.occ,
        action: act.op,
      });
      options.onActionApplied?.(act.op);
    } catch (err) {
      options.onActionRejected?.(err instanceof Error ? err.message : String(err));
    }
    return;
  }

  const st = await getNotificationSchedulerStatus().catch(() => null);
  const matched = st?.schedules.find((u) => u.id === act.sid);
  options.onNavigate(resolveDeepLinkRoute(matched?.deepLinkRoute || 'reminders'));
}

export function subscribeDesktopProtocolActivation(
  cb: (act: ProtocolActivationPayload) => void
): () => void {
  const desktop = getDesktopBridge();
  if (!desktop || typeof desktop.onNotificationActivated !== 'function') {
    return () => {};
  }
  return desktop.onNotificationActivated(cb);
}
