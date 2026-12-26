/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AppLockScreen } from './client/components/AppLockScreen';
import { AppShell } from './client/components/AppShell';
import { ModuleErrorBoundary, ModuleLoadingFallback } from './client/components/ModuleLoadGuard';
import { StartupRecoveryScreen } from './client/components/StartupRecoveryScreen';
import { StartupSplashScreen } from './client/components/StartupSplashScreen';
import { DragDropProvider } from './client/context/DragDropContext';
import { ProcuratorProvider, TabScopeProvider, useProcurator } from './client/context/ProcuratorContext';
import { HomeDashboard } from './client/modules/HomeDashboard';
import { moduleLoaderRegistry, type LazyModuleKey } from './client/services/moduleLoader';
import {
  markSkipRestoreLastViewOnce,
  sanitizeDiagnosticText,
  type StartupFailureInfo,
} from './shared/startupStateMachine';
import { parseSafeWebUrl } from './shared/webLinks';
import { openExternalWebUrl } from './client/services/externalLinks';
import { DEFAULT_PREFERENCES } from './shared/themes';

const VALID_LAZY_MODULES = new Set<string>([
  'planner',
  'reminders',
  'notes',
  'bloc',
  'study-hub',
  'projects',
  'future-plans',
  'resources',
  'tools-components',
  'study-log',
  'money-manager',
  'other-skills',
  'revision-review',
  'progress',
  'settings',
]);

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
  const [moduleRetryGen, setModuleRetryGen] = useState<Record<string, number>>({});

  const handleRetryModule = useCallback((modId: string) => {
    if (modId === 'home') return;
    const nextGen = moduleLoaderRegistry.retryModule(modId);
    setModuleRetryGen((prev) => ({ ...prev, [modId]: nextGen }));
  }, []);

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
    if (modId === 'home' || !VALID_LAZY_MODULES.has(modId)) {
      return <HomeDashboard />;
    }
    const gen = moduleRetryGen[modId] ?? 0;
    const LazyComp = moduleLoaderRegistry.getLazyComponent(modId as LazyModuleKey, gen);
    return <LazyComp />;
  };

  const GlobalOverlaysLazy = moduleLoaderRegistry.getLazyComponent(
    'global-overlays',
    moduleRetryGen['global-overlays'] ?? 0
  );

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
              const isTabActive = tab.id === activeTabId;
              const effectiveModuleId = tab.id === activeTabId ? activeModule : tab.moduleId;
              const retryGen = moduleRetryGen[effectiveModuleId] ?? 0;
              const shouldRenderContent = isTabActive || !tab.isSuspended;

              return (
                <TabScopeProvider key={tab.id} tabId={tab.id}>
                  <div
                    data-tab-id={tab.id}
                    data-tab-module={effectiveModuleId}
                    data-tab-active={isTabActive ? 'true' : 'false'}
                    data-tab-suspended={!shouldRenderContent ? 'true' : 'false'}
                    style={{
                      display: isTabActive ? 'flex' : 'none',
                      flexDirection: 'column',
                      flex: 1,
                      height: '100%',
                      overflow: 'hidden',
                    }}
                  >
                    {shouldRenderContent ? (
                      <ModuleErrorBoundary
                        moduleId={effectiveModuleId}
                        tabId={tab.id}
                        retryGeneration={retryGen}
                        onRetryModule={() => handleRetryModule(effectiveModuleId)}
                        onGoSafeHome={() => {
                          markSkipRestoreLastViewOnce();
                          navigate('home', { label: 'Home' });
                        }}
                      >
                        <Suspense
                          fallback={
                            isTabActive ? (
                              <ModuleLoadingFallback
                                key={`${tab.id}-${effectiveModuleId}-${retryGen}`}
                                moduleId={effectiveModuleId}
                                tabId={tab.id}
                                attempt={retryGen + 1}
                                onRetry={() => handleRetryModule(effectiveModuleId)}
                                onReturnHome={() => {
                                  markSkipRestoreLastViewOnce();
                                  navigate('home', { label: 'Home' });
                                }}
                              />
                            ) : null
                          }
                        >
                          {renderModuleForModuleId(effectiveModuleId)}
                        </Suspense>
                      </ModuleErrorBoundary>
                    ) : null}
                  </div>
                </TabScopeProvider>
              );
            })}
            <Suspense fallback={null}>
              <GlobalOverlaysLazy />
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
