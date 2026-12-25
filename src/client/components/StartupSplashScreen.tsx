import React, { useEffect, useRef, useState, useCallback } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { ProcuratorLogo } from './ProcuratorLogo';
import { PROCURATOR_APP_NAME, PROCURATOR_TAGLINE } from '../../shared/branding';
import { isTextEditingElement } from '../../shared/shortcuts';
import {
  createSplashCompletionController,
  STARTUP_TIMEOUT_DEFAULTS,
  type SplashCompletionController,
} from '../../shared/startupStateMachine';
import type { StartupPreferences } from '../../shared/types';
import { APP_VERSION } from '../../shared/version';
import { useAuthenticatedObjectUrl } from './AuthenticatedMedia';

export interface StartupSplashScreenProps {
  /** True when database and essential workspace bootstrap services are loaded */
  isAppReady: boolean;
  /** Current initialization status message from context or server */
  statusMessage?: string;
  /** Preferences configured for startup experience */
  preferences: StartupPreferences;
  /** Callback fired once when splash fade-out completes and main app should be revealed */
  onFinished: () => void;
  /** Safe mode disables optional startup videos and animations */
  safeMode?: boolean;
  /** Optional callback fired as soon as a custom video begins displaying (used to hand off from native Electron splash cleanly) */
  onVideoVisible?: () => void;
  /** If true, runs in isolated preview mode inside Settings without affecting app session */
  isPreview?: boolean;
  /** Callback when preview is closed */
  onClosePreview?: () => void;
}

export const StartupSplashScreen: React.FC<StartupSplashScreenProps> = ({
  isAppReady,
  statusMessage = 'Starting Procurator...',
  preferences,
  onFinished,
  safeMode = false,
  onVideoVisible,
  isPreview = false,
  onClosePreview,
}) => {
  const [fadingOut, setFadingOut] = useState(false);
  const [animationCompleted, setAnimationCompleted] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [timelineStep, setTimelineStep] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoLoadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoMaxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVideoTimeRef = useRef<number>(0);

  // Keep stable refs to callbacks so parent rerenders NEVER cancel completion timers
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const onVideoVisibleRef = useRef(onVideoVisible);
  onVideoVisibleRef.current = onVideoVisible;

  const cleanupVideoElement = useCallback(() => {
    if (videoLoadTimerRef.current) {
      clearTimeout(videoLoadTimerRef.current);
      videoLoadTimerRef.current = null;
    }
    if (videoStallTimerRef.current) {
      clearTimeout(videoStallTimerRef.current);
      videoStallTimerRef.current = null;
    }
    if (videoMaxTimerRef.current) {
      clearTimeout(videoMaxTimerRef.current);
      videoMaxTimerRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      } catch {
        // ignore video teardown error
      }
    }
  }, []);

  // Dedicated React-Strict-Mode-safe completion controller (NEVER cancelled by setFadingOut(true))
  const completionControllerRef = useRef<SplashCompletionController | null>(null);
  if (!completionControllerRef.current) {
    completionControllerRef.current = createSplashCompletionController({
      fadeDurationMs: 320,
      onStartFade: () => setFadingOut(true),
      onComplete: () => {
        cleanupVideoElement();
        onFinishedRef.current();
      },
    });
  }

  // Dispose timers strictly on true unmount; reset safely across React Strict Mode remounts
  useEffect(() => {
    const controller = completionControllerRef.current;
    return () => {
      controller?.dispose();
      cleanupVideoElement();
    };
  }, [cleanupVideoElement]);

  // Check OS reduced motion preference
  const systemReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isReducedMotion = preferences.respectReducedMotion && systemReducedMotion;

  // Determine effective startup style (Safe Mode always disables video and optional animations)
  const effectiveStyle =
    safeMode && !isPreview
      ? 'disabled'
      : isReducedMotion
      ? 'static-logo'
      : !preferences.enabled
      ? 'disabled'
      : videoError
      ? 'animated-logo'
      : preferences.style;

  const { resolvedUrl: authorizedVideoUrl, error: authorizedVideoError } = useAuthenticatedObjectUrl(
    effectiveStyle === 'video' ? '/api/startup/video' : null,
    { enabled: effectiveStyle === 'video' && !skipped }
  );

  // Handle immediate skip of visual animation (never bypasses essential initialization!)
  const handleSkip = useCallback(() => {
    setSkipped(true);
    setAnimationCompleted(true);
    cleanupVideoElement();
    if (isPreview && onClosePreview) {
      onClosePreview();
    }
  }, [cleanupVideoElement, isPreview, onClosePreview]);

  // Keyboard navigation: Escape or Space to skip (never intercept when typing or fading out)
  useEffect(() => {
    if (skipped || fadingOut) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || isTextEditingElement(e.target, e) || isTextEditingElement(document.activeElement)) {
        return;
      }
      if (e.key === 'Escape' || e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        handleSkip();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSkip, skipped, fadingOut]);

  // Mode B Animated Logo Timeline (bounded within 3 seconds max)
  useEffect(() => {
    if (effectiveStyle !== 'animated-logo' || skipped) return;

    setTimelineStep(1);
    const t1 = setTimeout(() => setTimelineStep(2), 350);
    const t2 = setTimeout(() => setTimelineStep(3), 900);
    const t3 = setTimeout(() => setTimelineStep(4), 1450);
    const t4 = setTimeout(() => {
      setTimelineStep(5);
      setAnimationCompleted(true);
    }, Math.min(2000, STARTUP_TIMEOUT_DEFAULTS.logoAnimationMs));

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [effectiveStyle, skipped]);

  // Mode C (Static) or Mode D (Disabled): animation condition immediately satisfied
  useEffect(() => {
    if (effectiveStyle === 'static-logo' || effectiveStyle === 'disabled') {
      setAnimationCompleted(true);
    }
  }, [effectiveStyle]);

  // Video load watchdog (5s) + hard max duration cap so missing/stalled/corrupt videos NEVER block startup
  useEffect(() => {
    if (effectiveStyle !== 'video' || skipped) return;

    videoLoadTimerRef.current = setTimeout(() => {
      if (!videoLoaded) {
        console.warn('[Startup] Video load watchdog timeout (5s); falling back to official animated logo.');
        setVideoError(true);
      }
    }, STARTUP_TIMEOUT_DEFAULTS.videoLoadMs);

    videoMaxTimerRef.current = setTimeout(() => {
      console.warn('[Startup] Video max playback duration cap reached; completing optional animation.');
      setAnimationCompleted(true);
    }, STARTUP_TIMEOUT_DEFAULTS.videoMaxDurationMs);

    return () => {
      if (videoLoadTimerRef.current) {
        clearTimeout(videoLoadTimerRef.current);
        videoLoadTimerRef.current = null;
      }
      if (videoMaxTimerRef.current) {
        clearTimeout(videoMaxTimerRef.current);
        videoMaxTimerRef.current = null;
      }
    };
  }, [effectiveStyle, skipped, videoLoaded]);

  // Trigger exactly-once completion when both animation condition and real app readiness are met.
  // CRITICAL: fadingOut is NOT a dependency and timer cleanup is NOT coupled to this effect.
  useEffect(() => {
    const isReadyConditionMet = isPreview ? animationCompleted : animationCompleted && isAppReady;
    completionControllerRef.current?.triggerIfReady(isReadyConditionMet);
  }, [animationCompleted, isAppReady, isPreview]);

  const armVideoStallTimer = useCallback(() => {
    if (videoStallTimerRef.current) clearTimeout(videoStallTimerRef.current);
    videoStallTimerRef.current = setTimeout(() => {
      console.warn('[Startup] Video playback stalled; falling back to official animated logo.');
      setVideoError(true);
    }, STARTUP_TIMEOUT_DEFAULTS.videoStallMs);
  }, []);

  // In preview mode, allow replaying cleanly
  const handleReplayPreview = () => {
    completionControllerRef.current?.reset();
    setFadingOut(false);
    setSkipped(false);
    setVideoError(false);
    setVideoLoaded(false);
    setAnimationCompleted(false);
    setTimelineStep(1);
    if (videoRef.current && authorizedVideoUrl) {
      try {
        videoRef.current.src = authorizedVideoUrl;
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {
          setVideoError(true);
        });
      } catch {
        setVideoError(true);
      }
    }
  };

  // Determine whether branding overlay should show (never duplicate branding over video when auto)
  const showBranding =
    effectiveStyle === 'animated-logo' ||
    effectiveStyle === 'static-logo' ||
    effectiveStyle === 'disabled' ||
    skipped ||
    preferences.brandingOverlay === 'show' ||
    (preferences.brandingOverlay === 'auto' && effectiveStyle !== 'video') ||
    videoError;

  const showVideoOverlay =
    effectiveStyle === 'video' && !videoError && !authorizedVideoError && !skipped && Boolean(authorizedVideoUrl);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Procurator Startup Experience"
      className={`fixed inset-0 z-[99999] flex flex-col items-center justify-center select-none bg-[#090d16] text-white transition-opacity duration-300 ease-out ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Background ambient subtle glow */}
      <div
        className="absolute inset-0 pointer-events-none overflow-hidden"
        style={{
          background: 'radial-gradient(circle at 50% 45%, rgba(59, 130, 246, 0.08) 0%, rgba(9, 13, 22, 0) 70%)',
        }}
      />

      {/* Mode A: Cinematic Video Layer */}
      {showVideoOverlay && authorizedVideoUrl && (
        <div className="absolute inset-0 w-full h-full overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            src={authorizedVideoUrl}
            autoPlay
            playsInline
            muted={!preferences.audioEnabled}
            className={`w-full h-full transition-opacity duration-300 ${
              preferences.videoScaling === 'fill' ? 'object-cover' : 'object-contain'
            } ${videoLoaded ? 'opacity-100' : 'opacity-0'}`}
            onLoadedData={() => {
              setVideoLoaded(true);
              if (videoLoadTimerRef.current) {
                clearTimeout(videoLoadTimerRef.current);
                videoLoadTimerRef.current = null;
              }
              onVideoVisibleRef.current?.();
              // Guard against autoplay restrictions
              if (videoRef.current) {
                const playPromise = videoRef.current.play();
                if (playPromise && typeof playPromise.catch === 'function') {
                  playPromise.catch((err) => {
                    console.warn('[Startup] Video autoplay blocked; falling back to animated logo.', err);
                    setVideoError(true);
                  });
                }
              }
            }}
            onTimeUpdate={() => {
              const t = videoRef.current?.currentTime ?? 0;
              if (t > lastVideoTimeRef.current) {
                lastVideoTimeRef.current = t;
                if (videoStallTimerRef.current) {
                  clearTimeout(videoStallTimerRef.current);
                  videoStallTimerRef.current = null;
                }
              }
            }}
            onWaiting={armVideoStallTimer}
            onStalled={armVideoStallTimer}
            onEnded={() => {
              if (videoStallTimerRef.current) clearTimeout(videoStallTimerRef.current);
              setAnimationCompleted(true);
            }}
            onError={() => {
              console.warn('[Startup] Video playback error; falling back to official animated logo.');
              setVideoError(true);
            }}
          />
        </div>
      )}

      {/* Mode B & C: Official Procurator Logo & Branding */}
      {showBranding && (
        <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-md">
          <div
            className={`relative transition-all duration-500 ease-out ${
              effectiveStyle === 'animated-logo' && !skipped
                ? timelineStep >= 2
                  ? 'opacity-100 scale-100 translate-y-0'
                  : 'opacity-0 scale-95 translate-y-2'
                : 'opacity-100 scale-100'
            }`}
          >
            <div className="absolute -inset-2 bg-blue-500/20 rounded-3xl blur-xl pointer-events-none" />
            <ProcuratorLogo
              variant="full"
              className="relative w-24 h-24 sm:w-28 sm:h-28 p-2 border-white/10 shadow-2xl"
            />
          </div>

          <h1
            className={`mt-6 text-2xl sm:text-3xl font-extrabold tracking-[0.22em] uppercase text-white transition-all duration-500 ease-out ${
              effectiveStyle === 'animated-logo' && !skipped
                ? timelineStep >= 3
                  ? 'opacity-100 translate-y-0'
                  : 'opacity-0 translate-y-2'
                : 'opacity-100'
            }`}
          >
            {PROCURATOR_APP_NAME}
          </h1>

          <p
            className={`mt-2 text-xs sm:text-sm font-medium tracking-[0.08em] text-slate-300 transition-all duration-500 ease-out ${
              effectiveStyle === 'animated-logo' && !skipped
                ? timelineStep >= 4
                  ? 'opacity-100 translate-y-0'
                  : 'opacity-0 translate-y-2'
                : 'opacity-100'
            }`}
          >
            {PROCURATOR_TAGLINE}
          </p>

          {/* Indeterminate Progress Bar & Real Initialization Status */}
          <div
            className={`mt-8 w-64 flex flex-col items-center gap-2 transition-opacity duration-300 ${
              effectiveStyle === 'animated-logo' && !skipped
                ? timelineStep >= 4
                  ? 'opacity-100'
                  : 'opacity-0'
                : 'opacity-100'
            }`}
          >
            <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden relative">
              <div
                className="absolute inset-y-0 bg-blue-500 rounded-full"
                style={{
                  width: '45%',
                  animation: 'pr-splash-shimmer 1.6s infinite ease-in-out',
                }}
              />
            </div>

            <p className="text-[11px] font-mono tracking-wide text-slate-400 mt-1 truncate max-w-full">
              {skipped && !isAppReady ? `${statusMessage}` : statusMessage}
            </p>
          </div>
        </div>
      )}

      {/* Video Buffering Indicator */}
      {showVideoOverlay && !videoLoaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10 pointer-events-none">
          <ProcuratorLogo variant="full" className="w-14 h-14 p-1.5 border-white/10" />
          <p className="text-[11px] font-mono text-slate-400">{statusMessage}</p>
        </div>
      )}

      {/* Bottom Version Display */}
      {preferences.showVersion && (
        <div className="absolute bottom-4 left-6 z-20 text-[10px] font-mono tracking-wider text-slate-400">
          v{APP_VERSION}
        </div>
      )}

      {/* Always-accessible Skip Animation Button (never bypasses essential initialization) */}
      {!fadingOut && (
        <div className="absolute bottom-4 right-6 z-20 flex items-center gap-2">
          {isPreview && (
            <button
              type="button"
              onClick={handleReplayPreview}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15 transition-colors flex items-center gap-1.5"
              title="Replay from start"
            >
              <RotateCcw size={12} />
              Replay
            </button>
          )}

          {(!skipped || isPreview) && (
            <button
              type="button"
              onClick={handleSkip}
              className="px-3 py-1 text-[11px] font-medium rounded-md bg-white/10 hover:bg-white/20 text-slate-200 border border-white/15 transition-colors flex items-center gap-1.5"
              title="Skip startup animation [Esc / Space]"
            >
              {isPreview ? 'Close Preview' : 'Skip Animation'}
              <kbd className="hidden sm:inline-block px-1 py-0.2 text-[9px] bg-black/40 rounded border border-white/20 text-slate-300">
                Esc
              </kbd>
            </button>
          )}
        </div>
      )}

      {/* Preview Mode Close Button */}
      {isPreview && onClosePreview && (
        <div className="absolute top-4 right-6 z-30">
          <button
            type="button"
            onClick={onClosePreview}
            className="p-1.5 rounded-lg bg-black/60 hover:bg-black/90 text-slate-300 hover:text-white border border-white/20 transition-all flex items-center gap-1 text-xs"
            title="Exit Preview"
          >
            <X size={16} />
            <span className="pr-1">Exit Preview</span>
          </button>
        </div>
      )}

      <style>{`
        @keyframes pr-splash-shimmer {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(120%); }
          100% { transform: translateX(-100%); }
        }
      `}</style>
    </div>
  );
};
