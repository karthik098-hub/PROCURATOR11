/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AppLockScreen } from './client/components/AppLockScreen';
import { AppShell } from './client/components/AppShell';
import { StartupRecoveryScreen } from './client/components/StartupRecoveryScreen';
import { StartupSplashScreen } from './client/components/StartupSplashScreen';
import { DragDropProvider } from './client/context/DragDropContext';
import { ProcuratorProvider, TabScopeProvider, useProcurator } from './client/context/ProcuratorContext';
import { HomeDashboard } from './client/modules/HomeDashboard';
import {
  markSkipRestoreLastViewOnce,
  sanitizeDiagnosticText,
  type StartupFailureInfo,
} from './shared/startupStateMachine';
import { parseSafeWebUrl } from './shared/webLinks';
import { openExternalWebUrl } from './client/services/externalLinks';
import { DEFAULT_PREFERENCES } from './shared/themes';

const GlobalOverlays = lazy(() =>
  import('./client/components/GlobalOverlays').then((m) => ({ default: m.GlobalOverlays }))
);
const PlannerModule = lazy(() =>
  import('./client/modules/PlannerModule').then((m) => ({ default: m.PlannerModule }))
);
const RemindersModule = lazy(() =>
  import('./client/modules/RemindersModule').then((m) => ({ default: m.RemindersModule }))
);
const NotesModule = lazy(() =>
  import('./client/modules/NotesModule').then((m) => ({ default: m.NotesModule }))
);
const BlocModule = lazy(() =>
  import('./client/modules/BlocModule').then((m) => ({ default: m.BlocModule }))
);
const StudyHubModule = lazy(() =>
  import('./client/modules/StudyHubModule').then((m) => ({ default: m.StudyHubModule }))
);
const ProjectsModule = lazy(() =>
  import('./client/modules/ProjectsModule').then((m) => ({ default: m.ProjectsModule }))
);
const FuturePlansModule = lazy(() =>
  import('./client/modules/FuturePlansModule').then((m) => ({ default: m.FuturePlansModule }))
);
const ResourcesModule = lazy(() =>
  import('./client/modules/ResourcesModule').then((m) => ({ default: m.ResourcesModule }))
);
const ToolsComponentsModule = lazy(() =>
  import('./client/modules/ToolsComponentsModule').then((m) => ({ default: m.ToolsComponentsModule }))
);
const StudyLogModule = lazy(() =>
  import('./client/modules/StudyLogModule').then((m) => ({ default: m.StudyLogModule }))
);
const MoneyManagerModule = lazy(() =>
  import('./client/modules/MoneyManagerModule').then((m) => ({ default: m.MoneyManagerModule }))
);
const OtherSkillsModule = lazy(() =>
  import('./client/modules/OtherSkillsModule').then((m) => ({ default: m.OtherSkillsModule }))
);
const RevisionReviewModule = lazy(() =>
  import('./client/modules/RevisionReviewModule').then((m) => ({ default: m.RevisionReviewModule }))
);
const ProgressAnalyticsModule = lazy(() =>
  import('./client/modules/ProgressAnalyticsModule').then((m) => ({ default: m.ProgressAnalyticsModule }))
);
const SettingsModule = lazy(() =>
  import('./client/modules/SettingsModule').then((m) => ({ default: m.SettingsModule }))
);

interface DesktopBridge {
  isDesktop?: boolean;
  signalReady?: (opts?: { phase?: string }) => Promise<boolean>;
  reportStartupFailed?: (failure: StartupFailureInfo) => Promise<boolean>;
}

function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { procuratorDesktop?: DesktopBridge }).procuratorDesktop;
}

function extractFirstComponentName(componentStack?: string): string | undefined {
  if (!componentStack) return undefined;
  const match = componentStack.match(/\bat\s+([A-Za-z0-9_$.]+)/);
  return match ? match[1] : undefined;
}

interface StartupErrorBoundaryState {
  error: Error | null;
  componentStack?: string;
  recoveryKey: number;
}

class StartupErrorBoundary extends React.Component<
  { children: React.ReactNode },
  StartupErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null, componentStack: undefined, recoveryKey: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<StartupErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    const cleanStack = sanitizeDiagnosticText((errorInfo?.componentStack || '').trim()).slice(0, 1800);
    const componentName = extractFirstComponentName(cleanStack) || 'AppRoot';
    console.error('[Startup] Caught unhandled UI render error:', {
      component: componentName,
      operation: 'render',
      message: sanitizeDiagnosticText(error.message || 'Unknown UI render error'),
    });
    this.setState({ componentStack: cleanStack || undefined });
    const failure: StartupFailureInfo = {
      failedStage: 'RENDERER_READY',
      failedStageLabel: 'Initializing user interface',
      errorCode: 'STARTUP_RENDER_ERROR',
      message: sanitizeDiagnosticText(error.message || 'An unexpected interface error occurred during startup.'),
      elapsedMs: 1000,
      timestamp: new Date().toISOString(),
      componentName,
      operation: 'render',
      componentStack: cleanStack || undefined,
    };
    const desktop = getDesktopBridge();
    if (desktop && typeof desktop.reportStartupFailed === 'function') {
      desktop.reportStartupFailed(failure).catch((ipcErr) => {
        console.error('[Startup] Failed to report render error via IPC:', ipcErr);
      });
    }
  }

  render() {
    if (this.state.error) {
      const componentName = extractFirstComponentName(this.state.componentStack) || 'AppRoot';
      return (
        <StartupRecoveryScreen
          failure={{
            failedStage: 'RENDERER_READY',
            failedStageLabel: 'Initializing user interface',
            errorCode: 'STARTUP_RENDER_ERROR',
            message: sanitizeDiagnosticText(
              this.state.error.message || 'An unexpected interface error occurred during startup.'
            ),
            elapsedMs: 1000,
            timestamp: new Date().toISOString(),
            componentName,
            operation: 'render',
            componentStack: this.state.componentStack,
          }}
          onOpenSafeView={() => {
            markSkipRestoreLastViewOnce();
            this.setState((prev) => ({
              error: null,
              componentStack: undefined,
              recoveryKey: prev.recoveryKey + 1,
            }));
          }}
          onRetry={() => {
            this.setState((prev) => ({
              error: null,
              componentStack: undefined,
              recoveryKey: prev.recoveryKey + 1,
            }));
          }}
        />
      );
    }
    return <React.Fragment key={this.state.recoveryKey}>{this.props.children}</React.Fragment>;
  }
}

interface ModuleErrorBoundaryProps {
  moduleId: string;
  onGoSafeHome: () => void;
  children: React.ReactNode;
}

interface ModuleErrorBoundaryState {
  error: Error | null;
  componentStack?: string;
  retryCount: number;
}

class ModuleErrorBoundary extends React.Component<ModuleErrorBoundaryProps, ModuleErrorBoundaryState> {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props);
    this.state = { error: null, componentStack: undefined, retryCount: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ModuleErrorBoundaryState> {
    return { error };
  }

  componentDidUpdate(prevProps: ModuleErrorBoundaryProps): void {
    if (prevProps.moduleId !== this.props.moduleId && this.state.error) {
      this.setState({ error: null, componentStack: undefined });
    }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    const cleanStack = sanitizeDiagnosticText((errorInfo?.componentStack || '').trim()).slice(0, 1200);
    const componentName = extractFirstComponentName(cleanStack) || this.props.moduleId;
    console.error('[ModuleBoundary] Isolated module render failure:', {
      moduleId: this.props.moduleId,
      component: componentName,
      operation: 'module_render',
      message: sanitizeDiagnosticText(error.message || 'Unknown render error'),
    });
    this.setState({ componentStack: cleanStack || undefined });
  }

  render() {
    if (this.state.error) {
      const componentName = extractFirstComponentName(this.state.componentStack) || this.props.moduleId;
      return (
        <div className="p-6 max-w-2xl mx-auto">
          <div
            role="alert"
            className="rounded-xl border p-5 space-y-4"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <div className="space-y-1">
              <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                This view ran into a rendering issue
              </h2>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                Your notes, files, and workspace data are intact and have not been modified or deleted. You can retry this view or open a safe workspace view without restoring the failing screen.
              </p>
            </div>
            <div
              className="rounded-lg border p-3 font-mono text-[11px] space-y-1 select-text"
              style={{
                backgroundColor: 'var(--pr-panel-alt-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-secondary)',
              }}
            >
              <div>Module: {this.props.moduleId} · Component: {componentName}</div>
              <div style={{ color: 'var(--pr-error)' }}>
                {sanitizeDiagnosticText(this.state.error.message || 'Render error')}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  this.setState((prev) => ({
                    error: null,
                    componentStack: undefined,
                    retryCount: prev.retryCount + 1,
                  }))
                }
                className="pr-btn pr-btn-primary text-xs px-3 py-1.5"
              >
                Retry View
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null, componentStack: undefined });
                  this.props.onGoSafeHome();
                }}
                className="pr-btn text-xs px-3 py-1.5"
              >
                Open Safe Workspace View (Home)
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <React.Fragment key={`${this.props.moduleId}-${this.state.retryCount}`}>{this.props.children}</React.Fragment>;
  }
}

const ActiveModuleView: React.FC = () => {
  const {
    activeModule,
    tabs,
    activeTabId,
    navigate,
    loaded,
    appLocked,
    preferences,
    startupStatusMessage,
    startupFailure,
    safeMode,
    retryStartup,
    toast,
  } = useProcurator();

  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);
  const ipcReadySentRef = useRef(false);

  // Unified external web-link delegate for any target="_blank" web anchor across all modules
  // (keeps internal app navigation and local /api/files/ attachment actions completely separate)
  useEffect(() => {
    const onDocumentClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a[target="_blank"][href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const rawHref = (anchor.getAttribute('href') || '').trim();
      if (!rawHref || rawHref === '#' || rawHref.startsWith('/') || rawHref.startsWith('procurator://')) return;
      // Ignore synthetic programmatic clicks dispatched by openExternalWebUrl itself (isTrusted === false)
      if (!e.isTrusted) return;
      e.preventDefault();
      const parsed = parseSafeWebUrl(rawHref);
      if (!parsed.ok) {
        toast(parsed.message, 'warning');
        return;
      }
      void openExternalWebUrl(parsed.href).then((res) => {
        if (!res.opened) {
          toast(res.message || 'Unable to open link in default browser.', 'error');
        }
      });
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [toast]);

  const [startupDismissed, setStartupDismissed] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem('procurator_startup_completed') === 'true';
    }
    return false;
  });

  const notifyDesktopReadyOnce = useCallback((phase: string) => {
    const desktopApi = getDesktopBridge();
    if (!desktopApi || typeof desktopApi.signalReady !== 'function') return;
    if (ipcReadySentRef.current) return;
    ipcReadySentRef.current = true;
    desktopApi.signalReady({ phase }).catch((err) => {
      ipcReadySentRef.current = false;
      console.error(`[Startup] Failed to signal desktop readiness (${phase}):`, err);
    });
  }, []);

  const handleStartupFinished = useCallback(() => {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem('procurator_startup_completed', 'true');
    }
    setStartupDismissed(true);
    notifyDesktopReadyOnce('ready');
  }, [notifyDesktopReadyOnce]);

  // Coordinate native Electron splash with React startup screen to prevent duplicate logo splashes:
  // - If startup was already completed in this session (e.g., renderer reload), signal ready immediately.
  // - In Desktop mode, if NOT playing a startup video (or locked / safe mode / disabled), the native
  //   Electron splash already displayed the official logo during startup, so hand off directly once loaded.
  const startupPrefs = preferences?.startup || DEFAULT_PREFERENCES.startup;
  const shouldPlayDesktopVideo =
    isDesktop &&
    !safeMode &&
    !appLocked &&
    startupPrefs.enabled &&
    startupPrefs.style === 'video';

  useEffect(() => {
    if (!loaded || startupFailure) return;
    if (startupDismissed) {
      notifyDesktopReadyOnce('session-ready');
      return;
    }
    if (isDesktop && !shouldPlayDesktopVideo) {
      handleStartupFinished();
    }
  }, [
    loaded,
    startupFailure,
    startupDismissed,
    isDesktop,
    shouldPlayDesktopVideo,
    notifyDesktopReadyOnce,
    handleStartupFinished,
  ]);

  const handleVideoVisible = useCallback(() => {
    // Reveal mainWindow cleanly the moment video frames are ready so native splash hands off seamlessly
    if (isDesktop) {
      notifyDesktopReadyOnce('video');
    }
  }, [isDesktop, notifyDesktopReadyOnce]);

  if (startupFailure) {
    return (
      <StartupRecoveryScreen
        failure={startupFailure}
        safeMode={safeMode}
        onOpenSafeView={() => {
          markSkipRestoreLastViewOnce();
          ipcReadySentRef.current = false;
          retryStartup();
        }}
        onRetry={() => {
          ipcReadySentRef.current = false;
          retryStartup();
        }}
      />
    );
  }

  const renderModuleForModuleId = (modId: string) => {
    switch (modId) {
      case 'home':
        return <HomeDashboard />;
      case 'planner':
        return <PlannerModule />;
      case 'reminders':
        return <RemindersModule />;
      case 'notes':
        return <NotesModule />;
      case 'bloc':
        return <BlocModule />;
      case 'study-hub':
        return <StudyHubModule />;
      case 'projects':
        return <ProjectsModule />;
      case 'future-plans':
        return <FuturePlansModule />;
      case 'resources':
        return <ResourcesModule />;
      case 'progress':
        return <ProgressAnalyticsModule />;
      case 'tools-components':
        return <ToolsComponentsModule />;
      case 'money-manager':
        return <MoneyManagerModule />;
      case 'study-log':
        return <StudyLogModule />;
      case 'revision-review':
        return <RevisionReviewModule />;
      case 'other-skills':
        return <OtherSkillsModule />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <HomeDashboard />;
    }
  };

  // Show React splash when:
  // - Running in Web browser mode (no native Electron splash) until dismissed
  // - OR running in Desktop mode with custom/default video enabled (single coordinated handoff)
  const showReactSplash = !startupDismissed && (!isDesktop || shouldPlayDesktopVideo);

  return (
    <>
      {showReactSplash && (
        <StartupSplashScreen
          isAppReady={loaded}
          statusMessage={startupStatusMessage}
          preferences={startupPrefs}
          safeMode={safeMode}
          onVideoVisible={handleVideoVisible}
          onFinished={handleStartupFinished}
        />
      )}

      {loaded &&
        (appLocked ? (
          <AppLockScreen />
        ) : (
          <AppShell>
            {tabs.map((tab) => {
              const effectiveModuleId = tab.id === activeTabId ? activeModule : tab.moduleId;
              return (
                <TabScopeProvider key={tab.id} tabId={tab.id}>
                  <div
                    data-tab-id={tab.id}
                    data-tab-module={effectiveModuleId}
                    data-tab-active={tab.id === activeTabId ? 'true' : 'false'}
                    style={{
                      display: tab.id === activeTabId ? 'flex' : 'none',
                      flexDirection: 'column',
                      flex: 1,
                      height: '100%',
                      overflow: 'hidden',
                    }}
                  >
                    <ModuleErrorBoundary
                      moduleId={effectiveModuleId}
                      onGoSafeHome={() => {
                        markSkipRestoreLastViewOnce();
                        navigate('home', { label: 'Home' });
                      }}
                    >
                      <Suspense
                        fallback={
                          <div className="flex items-center justify-center h-40 text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                            Loading module...
                          </div>
                        }
                      >
                        {renderModuleForModuleId(effectiveModuleId)}
                      </Suspense>
                    </ModuleErrorBoundary>
                  </div>
                </TabScopeProvider>
              );
            })}
            <Suspense fallback={null}>
              <GlobalOverlays />
            </Suspense>
          </AppShell>
        ))}
    </>
  );
};

export default function App() {
  return (
    <StartupErrorBoundary>
      <ProcuratorProvider>
        <DragDropProvider>
          <ActiveModuleView />
        </DragDropProvider>
      </ProcuratorProvider>
    </StartupErrorBoundary>
  );
}
