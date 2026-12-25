import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Play, RefreshCw, WifiOff } from 'lucide-react';
import {
  classifyYouTubePlayerError,
  parseYouTubeInput,
  resolveYouTubeOpenUrl,
  type YouTubeErrorDiagnostic,
} from '../../shared/youtube';
import { copyUrlToClipboard, openExternalWebUrl } from '../services/externalLinks';

interface YTPlayerInstance {
  destroy?: () => void;
  getIframe?: () => HTMLIFrameElement | null;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      host?: string;
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_API_SCRIPT_SRC = 'https://www.youtube.com/iframe_api';
const YT_API_LOAD_TIMEOUT_MS = 12000;
const YT_PLAYER_READY_TIMEOUT_MS = 12000;

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject('API_BLOCKED');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject('OFFLINE');
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    const finish = (ok: boolean, payload: YTNamespace | 'API_BLOCKED' | 'TIMEOUT' | 'OFFLINE') => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (ok) {
        resolve(payload as YTNamespace);
      } else {
        // Clear cached promise on failure so explicit user Retry can try again cleanly
        ytApiPromise = null;
        reject(payload);
      }
    };

    const timer = window.setTimeout(() => {
      if (window.YT && typeof window.YT.Player === 'function') {
        finish(true, window.YT);
      } else {
        finish(false, 'TIMEOUT');
      }
    }, YT_API_LOAD_TIMEOUT_MS);

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // ignore previous callback error
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        finish(true, window.YT);
      } else {
        finish(false, 'API_BLOCKED');
      }
    };

    const existingScript = document.querySelector(`script[src="${YT_API_SCRIPT_SRC}"]`) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener(
        'error',
        () => finish(false, navigator.onLine === false ? 'OFFLINE' : 'API_BLOCKED'),
        { once: true }
      );
      if (window.YT && typeof window.YT.Player === 'function') {
        finish(true, window.YT);
      }
      return;
    }

    const script = document.createElement('script');
    script.src = YT_API_SCRIPT_SRC;
    script.async = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    script.onerror = () => {
      finish(false, navigator.onLine === false ? 'OFFLINE' : 'API_BLOCKED');
    };
    document.head.appendChild(script);
  });

  return ytApiPromise;
}

export interface YouTubeEmbedPlayerProps {
  url: string;
  originalUrl?: string;
  title?: string;
  height?: number;
  compactHeader?: boolean;
  onOpenError?: (message: string, fallbackUrl: string) => void;
}

export const YouTubeEmbedPlayer: React.FC<YouTubeEmbedPlayerProps> = React.memo(
  ({ url, originalUrl, title, height, compactHeader = false, onOpenError }) => {
    const parsed = useMemo(() => parseYouTubeInput(originalUrl || url) || parseYouTubeInput(url), [originalUrl, url]);
    const openUrl = useMemo(() => (parsed ? resolveYouTubeOpenUrl(parsed) : originalUrl || url), [parsed, originalUrl, url]);

    const reactId = useId();
    const mountRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);

    const [attempt, setAttempt] = useState(0);
    const [playerStatus, setPlayerStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [diagnostic, setDiagnostic] = useState<YouTubeErrorDiagnostic | null>(null);
    const [copied, setCopied] = useState(false);

    const videoId = parsed?.videoId || '';
    const startSeconds = parsed?.startSeconds ?? null;
    const playlistId = parsed?.playlistId ?? null;

    useEffect(() => {
      if (!videoId) {
        setPlayerStatus('error');
        setDiagnostic(classifyYouTubePlayerError(2));
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setPlayerStatus('error');
        setDiagnostic(classifyYouTubePlayerError('OFFLINE'));
        return;
      }

      let cancelled = false;
      let readyTimeoutId: number | null = null;
      setPlayerStatus('loading');
      setDiagnostic(null);

      const teardown = () => {
        if (readyTimeoutId !== null) {
          window.clearTimeout(readyTimeoutId);
          readyTimeoutId = null;
        }
        try {
          playerRef.current?.destroy?.();
        } catch {
          // ignore YT destroy error
        }
        playerRef.current = null;
        if (mountRef.current) {
          mountRef.current.innerHTML = '';
        }
      };

      loadYouTubeIframeApi()
        .then((YT) => {
          if (cancelled || !mountRef.current) return;

          // Create an isolated child target inside mountRef so React never loses track of mountRef
          mountRef.current.innerHTML = '';
          const targetEl = document.createElement('div');
          targetEl.id = `pr-yt-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}-${attempt}`;
          targetEl.style.width = '100%';
          targetEl.style.height = '100%';
          mountRef.current.appendChild(targetEl);

          const playerVars: Record<string, string | number> = {
            enablejsapi: 1,
            rel: 0,
            playsinline: 1,
            modestbranding: 1,
            fs: 1,
          };
          if (startSeconds !== null && startSeconds > 0) {
            playerVars.start = startSeconds;
          }
          if (playlistId) {
            playerVars.list = playlistId;
          }
          if (
            typeof window !== 'undefined' &&
            window.location &&
            (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
            window.location.origin &&
            window.location.origin !== 'null'
          ) {
            playerVars.origin = window.location.origin;
          }

          readyTimeoutId = window.setTimeout(() => {
            if (cancelled) return;
            setPlayerStatus('error');
            setDiagnostic(classifyYouTubePlayerError('TIMEOUT'));
          }, YT_PLAYER_READY_TIMEOUT_MS);

          const instance = new YT.Player(targetEl, {
            host: 'https://www.youtube.com',
            videoId,
            width: '100%',
            height: '100%',
            playerVars,
            events: {
              onReady: (ev) => {
                if (cancelled) return;
                if (readyTimeoutId !== null) {
                  window.clearTimeout(readyTimeoutId);
                  readyTimeoutId = null;
                }
                try {
                  const iframe = ev.target?.getIframe?.() || mountRef.current?.querySelector('iframe');
                  if (iframe) {
                    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                    iframe.setAttribute(
                      'allow',
                      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen'
                    );
                    iframe.setAttribute('allowfullscreen', 'true');
                    iframe.style.width = '100%';
                    iframe.style.height = '100%';
                    iframe.style.border = '0';
                  }
                } catch {
                  // ignore attribute enforcement failure
                }
                setPlayerStatus('ready');
                setDiagnostic(null);
              },
              onError: (ev) => {
                if (cancelled) return;
                if (readyTimeoutId !== null) {
                  window.clearTimeout(readyTimeoutId);
                  readyTimeoutId = null;
                }
                setPlayerStatus('error');
                setDiagnostic(classifyYouTubePlayerError(ev?.data));
              },
            },
          });

          playerRef.current = instance;

          // Immediately apply Referrer-Policy and allow attributes to the newly inserted iframe if present
          const iframeNow = mountRef.current.querySelector('iframe');
          if (iframeNow) {
            iframeNow.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            iframeNow.setAttribute(
              'allow',
              'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen'
            );
            iframeNow.setAttribute('allowfullscreen', 'true');
            iframeNow.style.width = '100%';
            iframeNow.style.height = '100%';
            iframeNow.style.border = '0';
          }
        })
        .catch((errCode) => {
          if (cancelled) return;
          setPlayerStatus('error');
          setDiagnostic(classifyYouTubePlayerError(errCode));
        });

      return () => {
        cancelled = true;
        teardown();
      };
    }, [videoId, startSeconds, playlistId, attempt, reactId]);

    const handleOpenYouTube = useCallback(
      async (e: React.MouseEvent) => {
        e.stopPropagation();
        const res = await openExternalWebUrl(openUrl);
        if (!res.opened && onOpenError) {
          onOpenError(res.message || 'Unable to open YouTube in browser.', openUrl);
        }
      },
      [openUrl, onOpenError]
    );

    const handleCopyLink = useCallback(
      async (e: React.MouseEvent) => {
        e.stopPropagation();
        const ok = await copyUrlToClipboard(openUrl);
        if (ok) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        }
      },
      [openUrl]
    );

    const handleRetry = useCallback((e: React.MouseEvent) => {
      e.stopPropagation();
      setAttempt((prev) => prev + 1);
    }, []);

    const displayTitle = (title || '').trim() || (parsed ? `YouTube Video (${parsed.videoId})` : 'YouTube Video');
    const timeBadge =
      startSeconds !== null && startSeconds > 0
        ? `${Math.floor(startSeconds / 60)}:${String(startSeconds % 60).padStart(2, '0')}`
        : null;

    return (
      <div
        className="w-full h-full flex flex-col overflow-hidden"
        style={{ background: 'var(--pr-panel-bg)', color: 'var(--pr-text-primary)' }}
      >
        {/* Embedded Player Area */}
        <div
          className="relative w-full flex-1 min-h-[160px] overflow-hidden"
          style={{
            background: '#05070c',
            minHeight: height ? Math.max(140, height - (compactHeader ? 36 : 44)) : undefined,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            ref={mountRef}
            className="w-full h-full"
            style={{ display: playerStatus === 'error' ? 'none' : 'block' }}
          />

          {playerStatus === 'loading' && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center pointer-events-none"
              style={{ background: 'rgba(5, 7, 12, 0.72)', color: '#e2e8f0' }}
            >
              <Play size={22} className="opacity-80" />
              <div className="text-xs font-medium">Loading YouTube player…</div>
            </div>
          )}

          {playerStatus === 'error' && diagnostic && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-5 py-4 text-center overflow-auto"
              style={{ background: 'var(--pr-panel-elevated-bg)', color: 'var(--pr-text-primary)' }}
            >
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: 'var(--pr-panel-bg)', color: 'var(--pr-warning)' }}
              >
                {diagnostic.code === 'OFFLINE' ? <WifiOff size={18} /> : <AlertTriangle size={18} />}
              </div>
              <div className="text-xs font-semibold leading-snug">{diagnostic.title}</div>
              <p className="text-[11px] max-w-md leading-relaxed" style={{ color: 'var(--pr-text-muted)' }}>
                {diagnostic.message}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleOpenYouTube}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--pr-accent)', color: 'var(--pr-accent-text)' }}
                >
                  <ExternalLink size={12} /> Open on YouTube
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer"
                  style={{
                    background: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy link'}
                </button>
                {diagnostic.canRetry && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border cursor-pointer"
                    style={{
                      background: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Always-visible External Controls Bar outside the iframe */}
        <div
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-t shrink-0"
          style={{
            background: 'var(--pr-panel-elevated-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={handleOpenYouTube}
            title={`Open on YouTube: ${openUrl}`}
            className="min-w-0 flex-1 text-left flex items-center gap-1.5 hover:underline cursor-pointer"
            style={{ color: 'var(--pr-link)' }}
          >
            <span className="text-[11px] font-medium truncate">{displayTitle}</span>
            <span className="text-[10px] shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
              youtube.com{timeBadge ? ` · ${timeBadge}` : ''}
            </span>
          </button>
          <div className="flex items-center gap-1 shrink-0">
            {playerStatus === 'error' && (
              <button
                type="button"
                onClick={handleRetry}
                className="px-1.5 py-0.5 rounded text-[10px] border inline-flex items-center gap-1 cursor-pointer"
                style={{
                  background: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
                title="Retry loading YouTube player"
              >
                <RefreshCw size={10} /> Retry
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-1.5 py-0.5 rounded text-[10px] border inline-flex items-center gap-1 cursor-pointer"
              style={{
                background: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
              title="Copy YouTube link"
            >
              {copied ? <Check size={10} /> : <Copy size={10} />} {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleOpenYouTube}
              className="px-2 py-0.5 rounded text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--pr-accent)', color: 'var(--pr-accent-text)' }}
              title="Open original video on YouTube"
            >
              <ExternalLink size={10} /> Open on YouTube
            </button>
          </div>
        </div>
      </div>
    );
  }
);

YouTubeEmbedPlayer.displayName = 'YouTubeEmbedPlayer';
