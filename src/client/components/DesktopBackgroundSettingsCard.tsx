import React, { useCallback, useEffect, useState } from 'react';
import { Monitor, Minimize2, Power, ShieldCheck } from 'lucide-react';
import { useProcurator } from '../context/ProcuratorContext';

export interface DesktopBackgroundSettingsState {
  keepRunningInTray: boolean;
  startWithWindows: boolean;
  startHiddenInTray: boolean;
  loginItemSupported: boolean;
  trayActive: boolean;
  backendRunning: boolean;
  port: number;
  platform: string;
}

interface DesktopBridge {
  isDesktop?: boolean;
  getBackgroundSettings?: () => Promise<DesktopBackgroundSettingsState | null>;
  updateBackgroundSettings?: (
    patch: Partial<Pick<DesktopBackgroundSettingsState, 'keepRunningInTray' | 'startWithWindows' | 'startHiddenInTray'>>
  ) => Promise<DesktopBackgroundSettingsState>;
  onBackgroundSettingsChanged?: (cb: (next: DesktopBackgroundSettingsState) => void) => () => void;
  hideToTray?: () => Promise<boolean>;
  quitApp?: () => Promise<boolean>;
}

function getDesktopBridge(): DesktopBridge | undefined {
  return (window as unknown as { procuratorDesktop?: DesktopBridge }).procuratorDesktop;
}

export const DesktopBackgroundSettingsCard: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { toast, confirmAction } = useProcurator();
  const bridge = getDesktopBridge();
  const isDesktop = Boolean(bridge?.isDesktop);

  const [bgSettings, setBgSettings] = useState<DesktopBackgroundSettingsState | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!bridge?.getBackgroundSettings) return;
    try {
      const next = await bridge.getBackgroundSettings();
      if (next) setBgSettings(next);
    } catch {
      // ignore transient IPC error
    }
  }, [bridge]);

  useEffect(() => {
    void loadSettings();
    if (!bridge?.onBackgroundSettingsChanged) return;
    return bridge.onBackgroundSettingsChanged((next) => {
      setBgSettings(next);
    });
  }, [bridge, loadSettings]);

  const handlePatch = async (
    patch: Partial<Pick<DesktopBackgroundSettingsState, 'keepRunningInTray' | 'startWithWindows' | 'startHiddenInTray'>>
  ) => {
    if (!bridge?.updateBackgroundSettings) return;
    setSaving(true);
    try {
      const updated = await bridge.updateBackgroundSettings(patch);
      setBgSettings(updated);
      toast('Desktop background service settings updated', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update desktop background settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleHideToTray = async () => {
    if (!bridge?.hideToTray) return;
    try {
      await bridge.hideToTray();
    } catch {
      toast('Unable to minimize to system tray', 'warning');
    }
  };

  const handleGenuineQuit = async () => {
    if (!bridge?.quitApp) return;
    const confirmed = await confirmAction({
      title: 'Quit Procurator & Stop Background Service?',
      message:
        'This fully terminates Procurator, closes the system tray process, and stops the local backend and MCP server until you launch Procurator again.',
      confirmLabel: 'Quit Procurator',
      cancelLabel: 'Keep Running',
      tone: 'warning',
    });
    if (!confirmed) return;
    try {
      await bridge.quitApp();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to quit application', 'error');
    }
  };

  return (
    <div className="pr-panel p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-sm flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
            <Monitor size={14} style={{ color: 'var(--pr-accent)' }} />
            Desktop Background Service &amp; System Tray
          </div>
          <p className="mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Keep Procurator&apos;s local backend and MCP server reachable in the Windows system tray when the window is closed.
          </p>
        </div>

        {isDesktop && bgSettings && (
          <span
            className="text-[11px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1"
            style={{ color: bgSettings.keepRunningInTray ? 'var(--pr-success)' : 'var(--pr-text-secondary)' }}
          >
            <ShieldCheck size={13} />
            {bgSettings.keepRunningInTray ? 'Tray Keep-Alive Enabled' : 'Exit on Window Close'}
          </span>
        )}
      </div>

      {!isDesktop ? (
        <div
          className="p-3 rounded border"
          style={{
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-text-secondary)',
          }}
        >
          System tray persistence, Windows hidden auto-start, and tray Quit controls apply automatically when running the Procurator Desktop app on Windows.
        </div>
      ) : (
        <>
          <div className="space-y-2.5">
            <label
              className="flex items-start justify-between gap-3 p-2.5 rounded border cursor-pointer"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Keep running in system tray when window closes
                </div>
                <div style={{ color: 'var(--pr-text-secondary)' }}>
                  Closing the main window hides Procurator to the system tray instead of stopping the local MCP backend.
                </div>
              </div>
              <input
                type="checkbox"
                disabled={saving || !bgSettings}
                checked={Boolean(bgSettings?.keepRunningInTray)}
                onChange={(e) => void handlePatch({ keepRunningInTray: e.target.checked })}
                className="mt-0.5 shrink-0"
              />
            </label>

            <label
              className="flex items-start justify-between gap-3 p-2.5 rounded border cursor-pointer"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Start automatically with Windows
                </div>
                <div style={{ color: 'var(--pr-text-secondary)' }}>
                  {bgSettings?.loginItemSupported
                    ? 'Launch Procurator automatically at OS sign-in so local MCP clients can connect immediately.'
                    : 'Automatic OS sign-in startup is managed on Windows and macOS desktop builds.'}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={saving || !bgSettings || !bgSettings.loginItemSupported}
                checked={Boolean(bgSettings?.startWithWindows)}
                onChange={(e) => void handlePatch({ startWithWindows: e.target.checked })}
                className="mt-0.5 shrink-0"
              />
            </label>

            <label
              className="flex items-start justify-between gap-3 p-2.5 rounded border cursor-pointer"
              style={{
                backgroundColor: 'var(--pr-panel-alt-bg)',
                borderColor: 'var(--pr-border)',
                opacity: bgSettings?.startWithWindows ? 1 : 0.65,
              }}
            >
              <div>
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Start hidden in system tray (without opening main window)
                </div>
                <div style={{ color: 'var(--pr-text-secondary)' }}>
                  Passes <code className="font-mono">--background</code> at Windows login so the MCP backend starts silently in the tray.
                </div>
              </div>
              <input
                type="checkbox"
                disabled={saving || !bgSettings || !bgSettings.loginItemSupported || !bgSettings.startWithWindows}
                checked={Boolean(bgSettings?.startHiddenInTray)}
                onChange={(e) => void handlePatch({ startHiddenInTray: e.target.checked })}
                className="mt-0.5 shrink-0"
              />
            </label>
          </div>

          {!compact && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <span style={{ color: 'var(--pr-text-secondary)' }}>
                Close Window hides the UI while keeping Violet&apos;s MCP core active. Exit Completely stops the tray and backend.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleHideToTray()}
                  className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <Minimize2 size={12} /> Close Window (Keep Background Active)
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleGenuineQuit()}
                  className="pr-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                  style={{ color: 'var(--pr-error)' }}
                >
                  <Power size={12} /> Exit Procurator Completely
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
