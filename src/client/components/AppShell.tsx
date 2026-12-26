import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Bot,
  ChevronLeft,
  ChevronRight,
  Clipboard as ClipboardIcon,
  History,
  Lock,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  Trash2,
  User,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatStopwatch } from '../../shared/domainLogic';
import { isPrimaryNavTabActive, PRIMARY_NAV_TABS } from '../../shared/navigationEngine';
import { useProcurator } from '../context/ProcuratorContext';
import { useDragDrop } from '../context/DragDropContext';
import { NavigationToolbar } from './NavigationToolbar';
import { ProcuratorLogo } from './ProcuratorLogo';
import { DragTransferTray } from './DragTransferTray';
import { BlocIcon } from './bloc/BlocIcon';
import { TabNavigationBar } from './TabNavigationBar';

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeModule,
    navigate,
    goBack,
    goForward,
    goUp,
    canGoBack,
    canGoForward,
    canGoUp,
    mainScrollContainerRef,
    pendingNavConfirm,
    resolvePendingNavConfirm,
    preferences,
    appZoom,
    zoomHudVisible,
    zoomInApp,
    zoomOutApp,
    resetAppZoom,
    activeSession,
    notifications,
    setSearchOpen,
    setAdvancedSearchOpen,
    openQuickCreate,
    setClipboardOpen,
    setNotificationsOpen,
    setRecycleBinOpen,
    setHistoryOpen,
    hasUnsavedAppearanceDraft,
    previewAppearance,
    commitAppearance,
    cancelAppearancePreview,
    securityStatus,
    vaultLocked,
    mcpPendingApprovalsCount,
    lockApp,
    lockVault,
    toast,
  } = useProcurator();
  const { registerHoverTarget } = useDragDrop();

  const [liveSec, setLiveSec] = useState(0);
  const [navConfirmBusy, setNavConfirmBusy] = useState(false);

  const navStripRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [navOverflow, setNavOverflow] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });

  const updateNavOverflow = useCallback(() => {
    const el = navStripRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setNavOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = navStripRef.current;
    if (!el) return;
    updateNavOverflow();
    const ro = new ResizeObserver(updateNavOverflow);
    ro.observe(el);
    el.addEventListener('scroll', updateNavOverflow, { passive: true });
    window.addEventListener('resize', updateNavOverflow);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', updateNavOverflow);
      window.removeEventListener('resize', updateNavOverflow);
    };
  }, [updateNavOverflow, preferences.density, preferences.fontSize]);

  // Keep the currently active tab scrolled cleanly into view when switching modules
  useEffect(() => {
    const activeBtn = tabRefs.current[activeModule];
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
    const t = window.setTimeout(updateNavOverflow, 180);
    return () => window.clearTimeout(t);
  }, [activeModule, updateNavOverflow]);

  const scrollNavBy = (delta: number) => {
    const el = navStripRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleNavKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = PRIMARY_NAV_TABS[(idx + 1) % PRIMARY_NAV_TABS.length];
      tabRefs.current[next.id]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = PRIMARY_NAV_TABS[(idx - 1 + PRIMARY_NAV_TABS.length) % PRIMARY_NAV_TABS.length];
      tabRefs.current[prev.id]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      tabRefs.current[PRIMARY_NAV_TABS[0].id]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      tabRefs.current[PRIMARY_NAV_TABS[PRIMARY_NAV_TABS.length - 1].id]?.focus();
    }
  };

  useEffect(() => {
    if (!activeSession) {
      setLiveSec(0);
      return;
    }
    const calc = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (activeSession.status === 'paused') {
        setLiveSec(activeSession.accumulatedSec);
      } else {
        const delta = Math.max(0, Math.floor((Date.now() - Date.parse(activeSession.lastResumedAt)) / 1000));
        setLiveSec(activeSession.accumulatedSec + delta);
      }
    };
    calc();
    const iv = setInterval(calc, 1000);
    const onVis = () => {
      if (!document.hidden) calc();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [activeSession]);

  const unreadNotifs = notifications.filter((n) => !n.read && !n.dismissed).length;
  const densityClass = `density-${preferences.density || 'normal'}`;
  const fontScaleClass = `font-scale-${preferences.fontSize || 'normal'}`;

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden ${densityClass} ${fontScaleClass}`}
      style={{ backgroundColor: 'var(--pr-app-bg)', color: 'var(--pr-text-primary)' }}
    >
      {/* Top Application Header */}
      <header
        className="flex items-center justify-between gap-4 px-4 h-12 shrink-0 border-b no-print"
        style={{ backgroundColor: 'var(--pr-header-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2 shrink-0 cursor-pointer group"
          >
            <ProcuratorLogo variant="mark" className="w-7 h-7 transition-transform duration-150 group-hover:scale-105" />
            <span className="font-display font-bold text-sm tracking-tight whitespace-nowrap" style={{ color: 'var(--pr-heading)' }}>
              Procurator
            </span>
          </button>
          <span
            className="hidden sm:inline-block w-px h-3.5 shrink-0"
            style={{ backgroundColor: 'var(--pr-border)' }}
            aria-hidden="true"
          />
          <span className="text-xs hidden sm:inline truncate" style={{ color: 'var(--pr-text-secondary)' }}>
            {preferences.workspaceLabel || 'Personal workspace'}
          </span>
          {activeModule === 'home' && (canGoBack || canGoForward) && (
            <div className="flex items-center gap-0.5 ml-1">
              <button
                type="button"
                onClick={goBack}
                disabled={!canGoBack}
                className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
                style={{ color: 'var(--pr-text-secondary)' }}
                title="Back (Alt+Left)"
                aria-label="Go back"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={goForward}
                disabled={!canGoForward}
                className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
                style={{ color: 'var(--pr-text-secondary)' }}
                title="Forward (Alt+Right)"
                aria-label="Go forward"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={goUp}
                disabled={!canGoUp}
                className="w-6 h-6 rounded flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer hover:bg-[var(--pr-button-hover)]"
                style={{ color: 'var(--pr-text-secondary)' }}
                title="Up one level (Alt+Up)"
                aria-label="Go up one level"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeSession && (() => {
            const isCountdown = activeSession.timerMode === 'countdown' && typeof activeSession.targetDurationSec === 'number';
            const displaySec = isCountdown
              ? Math.max(0, (activeSession.targetDurationSec || 0) - liveSec)
              : liveSec;
            return (
              <button
                type="button"
                onClick={() => navigate('home')}
                className="flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-mono-tabular mr-1 border transition-colors hover:brightness-105 cursor-pointer"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: activeSession.status === 'running' ? 'var(--pr-accent)' : 'var(--pr-warning)',
                  color: 'var(--pr-text-primary)',
                }}
                title={`Active ${isCountdown ? 'countdown' : 'stopwatch'}: ${activeSession.title}`}
              >
                <Timer className="w-3.5 h-3.5 shrink-0" style={{ color: activeSession.status === 'running' ? 'var(--pr-accent)' : 'var(--pr-warning)' }} />
                <span className="max-w-[120px] truncate font-sans font-medium">{activeSession.title}</span>
                <span className="font-semibold" style={{ color: activeSession.status === 'running' ? 'var(--pr-accent)' : 'var(--pr-warning)' }}>
                  {formatStopwatch(displaySec)}
                </span>
                {isCountdown && (
                  <span className="text-[10px] font-sans" style={{ color: 'var(--pr-text-secondary)' }}>
                    left
                  </span>
                )}
                {activeSession.status === 'paused' && (
                  <span className="text-[10px] font-sans font-medium" style={{ color: 'var(--pr-warning)' }}>
                    Paused
                  </span>
                )}
              </button>
            );
          })()}

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs border transition-colors hover:border-[var(--pr-accent)] cursor-pointer"
            style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            title="Universal Search & Command Palette (Ctrl+K)"
            aria-label="Universal Search"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden md:inline pr-2">Search workspace...</span>
            <kbd className="hidden lg:inline pr-kbd">Ctrl K</kbd>
          </button>
          <button
            type="button"
            onClick={() => setAdvancedSearchOpen(true)}
            className="pr-icon-btn"
            title="Full-Screen Advanced Search (Ctrl+Shift+F)"
            aria-label="Advanced Search"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => openQuickCreate()}
            className="pr-btn-accent px-2.5 py-1.5 text-xs whitespace-nowrap"
            title="Quick Create (Ctrl+Shift+Space)"
            aria-label="Quick Create"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Create</span>
          </button>

          <span
            className="hidden sm:inline-block w-px h-4 mx-1 shrink-0"
            style={{ backgroundColor: 'var(--pr-border)' }}
            aria-hidden="true"
          />

          <div
            className="hidden md:flex items-center rounded-md border overflow-hidden shrink-0"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
            }}
            role="group"
            aria-label="Workspace zoom controls"
            data-testid="workspace-zoom-controls"
          >
            <button
              type="button"
              onClick={zoomOutApp}
              disabled={appZoom <= 50}
              className="px-1.5 py-1 hover:bg-[var(--pr-button-hover)] disabled:opacity-35 transition-colors cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
              title="Zoom Out (Ctrl+- or Ctrl+Scroll / Pinch)"
              aria-label="Zoom out workspace"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetAppZoom}
              className="px-1.5 py-1 text-[11px] font-mono-tabular hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer min-w-[42px] text-center border-x"
              style={{
                borderColor: 'var(--pr-border)',
                color: appZoom === 100 ? 'var(--pr-text-secondary)' : 'var(--pr-accent)',
                fontWeight: appZoom === 100 ? 500 : 600,
              }}
              title="Workspace zoom — click to reset to 100% (Ctrl+0). Use Ctrl+Scroll or touchpad pinch anywhere."
              aria-label={`Workspace zoom ${appZoom} percent, click to reset`}
            >
              {appZoom}%
            </button>
            <button
              type="button"
              onClick={zoomInApp}
              disabled={appZoom >= 200}
              className="px-1.5 py-1 hover:bg-[var(--pr-button-hover)] disabled:opacity-35 transition-colors cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
              title="Zoom In (Ctrl++ or Ctrl+Scroll / Pinch)"
              aria-label="Zoom in workspace"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setClipboardOpen(true)}
            className="pr-icon-btn"
            title="Global Clipboard (Ctrl+Shift+V)"
            aria-label="Global Clipboard"
          >
            <ClipboardIcon className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="pr-icon-btn"
            title="Change History & Undo"
            aria-label="Change History"
          >
            <History className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setRecycleBinOpen(true)}
            className="pr-icon-btn"
            title="Recycle Bin"
            aria-label="Recycle Bin"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            className="pr-icon-btn relative"
            title="Notification Centre"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifs > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] rounded-full text-[9px] font-mono-tabular flex items-center justify-center px-1 font-bold shadow-sm"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {unreadNotifs}
              </span>
            )}
          </button>

          {mcpPendingApprovalsCount > 0 && (
            <button
              type="button"
              onClick={() =>
                navigate('settings', {
                  params: { settingsTab: 'ai', mcpTab: 'approvals' },
                  label: 'Settings · AI & Integrations',
                })
              }
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--pr-accent-subtle-bg)',
                borderColor: 'var(--pr-accent-border)',
                color: 'var(--pr-accent)',
              }}
              title="Pending MCP action approvals awaiting your review"
            >
              <Bot className="w-3.5 h-3.5 shrink-0" />
              <span>Approvals</span>
              <span className="font-mono-tabular font-bold">{mcpPendingApprovalsCount}</span>
            </button>
          )}

          {securityStatus?.config.vaultEnabled && !vaultLocked && (
            <button
              type="button"
              onClick={() => {
                lockVault();
                toast('Safe Notes vault locked', 'info');
              }}
              className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors cursor-pointer"
              style={{
                backgroundColor: 'var(--pr-accent-subtle-bg)',
                borderColor: 'var(--pr-accent-border)',
                color: 'var(--pr-accent)',
              }}
              title="Safe Notes vault is currently unlocked — click to lock now"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Lock Vault</span>
            </button>
          )}

          {securityStatus?.config.appLockEnabled && (
            <button
              type="button"
              onClick={() => lockApp()}
              className="pr-icon-btn"
              title={`Lock Application (${securityStatus.config.lockShortcut || 'Ctrl+Alt+L'})`}
              aria-label="Lock Application"
            >
              <Lock className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate('settings')}
            className="pr-icon-btn"
            style={{ color: activeModule === 'settings' ? 'var(--pr-link)' : undefined }}
            title="Settings & Personalization"
            aria-label="Settings"
          >
            <SettingsIcon className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => navigate('settings')}
            className="hidden sm:flex items-center gap-1.5 px-2 py-1 text-xs rounded-md hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Profile Settings"
          >
            <User className="w-3.5 h-3.5" />
            <span className="max-w-[110px] truncate font-medium">{preferences.profileName || 'Profile'}</span>
          </button>
        </div>
      </header>

      {/* Multi-Tab Navigation Bar */}
      <TabNavigationBar />

      {/* Complete Horizontal Global Navigation Bar (All 14 primary modules in canonical order) */}
      <nav
        className="relative flex items-stretch shrink-0 min-h-[38px] border-b overflow-hidden no-print"
        style={{ backgroundColor: 'var(--pr-nav-bg)', borderColor: 'var(--pr-border)' }}
        aria-label="Primary navigation"
        data-testid="primary-nav-bar"
      >
        {navOverflow.left && (
          <button
            type="button"
            onClick={() => scrollNavBy(-220)}
            className="shrink-0 w-7 flex items-center justify-center border-r transition-colors cursor-pointer hover:bg-[var(--pr-button-hover)] z-10"
            style={{
              backgroundColor: 'var(--pr-nav-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            title="Scroll navigation left"
            aria-label="Scroll navigation left"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          ref={navStripRef}
          className="pr-nav-strip flex items-stretch gap-0.5 px-3 flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
        >
          {PRIMARY_NAV_TABS.map((tab, idx) => {
            const isActive = isPrimaryNavTabActive(tab.id, activeModule);
            const hover = registerHoverTarget(tab.id, () => navigate(tab.id), 600);
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                onClick={() => navigate(tab.id)}
                onKeyDown={(e) => handleNavKeyDown(e, idx)}
                onFocus={(e) => e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })}
                onDragEnter={hover.onDragEnter}
                onDragLeave={hover.onDragLeave}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                data-active={isActive}
                data-nav-tab={tab.id}
                aria-current={isActive ? 'page' : undefined}
                className="pr-nav-tab px-2.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 relative flex items-center cursor-pointer rounded-t-sm"
              >
                {tab.id === 'bloc' && <BlocIcon size={13} className="mr-1.5 shrink-0" />}
                <span>{tab.label}</span>
                {isActive && (
                  <span
                    className="absolute bottom-0 left-1.5 right-1.5 h-[2px] rounded-t"
                    style={{ backgroundColor: 'var(--pr-focus-ring)' }}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {navOverflow.right && (
          <button
            type="button"
            onClick={() => scrollNavBy(220)}
            className="shrink-0 w-7 flex items-center justify-center border-l transition-colors cursor-pointer hover:bg-[var(--pr-button-hover)] z-10"
            style={{
              backgroundColor: 'var(--pr-nav-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            title="Scroll navigation right"
            aria-label="Scroll navigation right"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        )}
      </nav>

      {/* Windows Explorer-style Global Navigation Toolbar (shown on module pages; Home stays compact) */}
      {activeModule !== 'home' && <NavigationToolbar />}

      {/* Predictable Live Appearance Preview Draft Banner when exploring other modules */}
      {hasUnsavedAppearanceDraft && activeModule !== 'settings' && previewAppearance && (
        <div
          className="px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 no-print"
          style={{
            backgroundColor: 'var(--pr-accent-subtle-bg)',
            borderColor: 'var(--pr-accent-border)',
            color: 'var(--pr-heading)',
          }}
        >
          <span>Live Appearance Preview active — changes are not saved until applied.</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigate('settings')}
              className="pr-btn text-[11px] py-0.5 px-2"
            >
              Return to Appearance
            </button>
            <button
              type="button"
              onClick={() => {
                cancelAppearancePreview();
                toast('Appearance preview cancelled', 'info');
              }}
              className="pr-btn text-[11px] py-0.5 px-2"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={async () => {
                await commitAppearance(previewAppearance);
                toast('Appearance changes applied and saved', 'success');
              }}
              className="pr-btn-accent text-[11px] py-0.5 px-2.5"
            >
              Apply
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main
        ref={mainScrollContainerRef}
        className={`flex-1 min-h-0 flex flex-col ${
          activeModule === 'home' ? 'p-3 overflow-y-auto' : 'overflow-y-auto'
        }`}
      >
        {children}
      </main>

      {/* Unsaved Changes Guard Modal (triggered when navigating away from dirty editor/form) */}
      {pendingNavConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}
          role="dialog"
          aria-modal="true"
          aria-label={pendingNavConfirm.guard.title || 'Unsaved changes'}
        >
          <div
            className="w-full max-w-md rounded-lg border p-5 shadow-xl space-y-4"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--pr-warning)' }} />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {pendingNavConfirm.guard.title || 'Unsaved Changes'}
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                  {pendingNavConfirm.guard.message || 'You have unsaved changes. What would you like to do?'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                disabled={navConfirmBusy}
                onClick={() => void resolvePendingNavConfirm('cancel')}
                className="pr-btn text-xs"
              >
                Continue Editing
              </button>
              <button
                type="button"
                disabled={navConfirmBusy}
                onClick={async () => {
                  setNavConfirmBusy(true);
                  try {
                    await resolvePendingNavConfirm('discard');
                  } finally {
                    setNavConfirmBusy(false);
                  }
                }}
                className="pr-btn text-xs"
                style={{ color: 'var(--pr-error)' }}
              >
                Discard Changes
              </button>
              <button
                type="button"
                disabled={navConfirmBusy}
                onClick={async () => {
                  setNavConfirmBusy(true);
                  try {
                    await resolvePendingNavConfirm('save');
                  } finally {
                    setNavConfirmBusy(false);
                  }
                }}
                className="pr-btn-accent text-xs"
              >
                {navConfirmBusy ? 'Saving...' : 'Save & Continue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transient floating workspace zoom HUD when zooming via mouse wheel, touchpad pinch, or keyboard */}
      {zoomHudVisible && (
        <div
          className="fixed bottom-4 right-4 z-[90] flex items-center gap-2 px-3 py-1.5 rounded-lg border shadow-lg text-xs no-print"
          style={{
            backgroundColor: 'var(--pr-panel-bg)',
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-heading)',
          }}
          role="status"
          aria-live="polite"
          data-testid="workspace-zoom-hud"
        >
          <span className="font-mono-tabular font-semibold">{appZoom}%</span>
          {appZoom !== 100 && (
            <button
              type="button"
              onClick={resetAppZoom}
              className="px-1.5 py-0.5 rounded text-[11px] font-medium border hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
              style={{
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-accent)',
              }}
            >
              Reset
            </button>
          )}
        </div>
      )}

      {/* Floating Transfer Tray for multi-item drag & drop across modules */}
      <DragTransferTray />
    </div>
  );
};
