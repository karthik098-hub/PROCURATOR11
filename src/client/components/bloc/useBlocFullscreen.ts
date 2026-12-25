import { useCallback, useEffect, useRef, useState } from 'react';

export type BlocFullscreenKind = 'none' | 'electron' | 'browser' | 'theater';

interface DesktopFullscreenBridge {
  isDesktop?: boolean;
  setFullscreen?: (enabled: boolean) => Promise<boolean>;
  getFullscreen?: () => Promise<boolean>;
  onFullscreenChange?: (cb: (payload: { isFullscreen: boolean }) => void) => () => void;
}

function getDesktopBridge(): DesktopFullscreenBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { procuratorDesktop?: DesktopFullscreenBridge }).procuratorDesktop;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

export interface UseBlocFullscreenResult {
  isFullscreen: boolean;
  kind: BlocFullscreenKind;
  isTheaterFallback: boolean;
  enterFullscreen: () => Promise<BlocFullscreenKind>;
  exitFullscreen: () => Promise<void>;
  toggleFullscreen: () => Promise<void>;
}

/**
 * Unified true full-display controller for Bloc 2D and 3D (Readable & Presentation modes).
 * Uses OS-level Electron fullscreen when running inside desktop Procurator, browser Fullscreen API
 * on web/preview contexts, and falls back honestly to labeled in-app Theater Mode if unavailable/denied.
 * Never swallows external OS/browser exits and never mutates running timers or saves.
 */
export function useBlocFullscreen(
  opts?: {
    targetRef?: React.RefObject<HTMLElement | null>;
    active?: boolean;
    onExternalExit?: () => void;
    onEnter?: (kind: BlocFullscreenKind) => void;
    onExit?: () => void;
  }
): UseBlocFullscreenResult {
  const [kind, setKind] = useState<BlocFullscreenKind>('none');
  const kindRef = useRef<BlocFullscreenKind>('none');
  const ownedElectronFsRef = useRef(false);
  const ownedBrowserFsRef = useRef(false);
  const priorElectronFsRef = useRef(false);
  const onExternalExitRef = useRef(opts?.onExternalExit);
  const onEnterRef = useRef(opts?.onEnter);
  const onExitRef = useRef(opts?.onExit);

  onExternalExitRef.current = opts?.onExternalExit;
  onEnterRef.current = opts?.onEnter;
  onExitRef.current = opts?.onExit;

  const setKindSync = useCallback((next: BlocFullscreenKind) => {
    kindRef.current = next;
    setKind(next);
  }, []);

  const enterFullscreen = useCallback(async (): Promise<BlocFullscreenKind> => {
    const bridge = getDesktopBridge();
    if (bridge?.isDesktop && typeof bridge.setFullscreen === 'function') {
      try {
        if (typeof bridge.getFullscreen === 'function') {
          priorElectronFsRef.current = Boolean(await bridge.getFullscreen());
        }
        const ok = await bridge.setFullscreen(true);
        if (ok) {
          ownedElectronFsRef.current = true;
          setKindSync('electron');
          onEnterRef.current?.('electron');
          return 'electron';
        }
      } catch {
        // fall through to browser API / theater fallback
      }
    }

    const el = opts?.targetRef?.current || (typeof document !== 'undefined' ? document.documentElement : null);
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        ownedBrowserFsRef.current = true;
        setKindSync('browser');
        onEnterRef.current?.('browser');
        return 'browser';
      } catch {
        // browser preview or iframe may reject fullscreen; use honest theater fallback
      }
    }

    setKindSync('theater');
    onEnterRef.current?.('theater');
    return 'theater';
  }, [opts?.targetRef, setKindSync]);

  const exitFullscreen = useCallback(async (): Promise<void> => {
    const prevKind = kindRef.current;
    const bridge = getDesktopBridge();

    if (ownedElectronFsRef.current && bridge?.isDesktop && typeof bridge.setFullscreen === 'function') {
      ownedElectronFsRef.current = false;
      try {
        if (!priorElectronFsRef.current) {
          await bridge.setFullscreen(false);
        }
      } catch {
        // ignore IPC teardown failure
      }
    }

    if (ownedBrowserFsRef.current && typeof document !== 'undefined' && document.fullscreenElement) {
      ownedBrowserFsRef.current = false;
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }

    if (prevKind !== 'none') {
      setKindSync('none');
      onExitRef.current?.();
    }
  }, [setKindSync]);

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    if (kindRef.current !== 'none') {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen]);

  // Sync external browser fullscreen exits (e.g. Esc handled natively by browser)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => {
      if (!document.fullscreenElement && kindRef.current === 'browser') {
        ownedBrowserFsRef.current = false;
        setKindSync('none');
        onExternalExitRef.current?.();
        onExitRef.current?.();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [setKindSync]);

  // Sync external Electron OS fullscreen exits
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onFullscreenChange) return;
    const off = bridge.onFullscreenChange((payload) => {
      if (!payload?.isFullscreen && kindRef.current === 'electron') {
        ownedElectronFsRef.current = false;
        setKindSync('none');
        onExternalExitRef.current?.();
        onExitRef.current?.();
      }
    });
    return () => {
      try {
        off?.();
      } catch {
        // ignore
      }
    };
  }, [setKindSync]);

  // Cleanup on unmount: restore OS/browser window state cleanly
  useEffect(() => {
    return () => {
      const bridge = getDesktopBridge();
      if (ownedElectronFsRef.current && bridge?.isDesktop && typeof bridge.setFullscreen === 'function' && !priorElectronFsRef.current) {
        void bridge.setFullscreen(false).catch(() => {});
      }
      if (ownedBrowserFsRef.current && typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // Optional F11 toggle when active prop is enabled (default true)
  useEffect(() => {
    if (opts?.active === false) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opts?.active, toggleFullscreen]);

  return {
    isFullscreen: kind !== 'none',
    kind,
    isTheaterFallback: kind === 'theater',
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
