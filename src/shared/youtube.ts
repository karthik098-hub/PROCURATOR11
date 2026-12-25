/**
 * Strict YouTube URL / embed HTML parser and official IFrame Player API error classifier.
 * Reference: https://developers.google.com/youtube/iframe_api_reference
 */

export const YOUTUBE_TRUSTED_HOSTS = new Set<string>([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

export interface ParsedYouTubeVideo {
  videoId: string;
  /** Exact user-provided URL (or extracted verified iframe src if input was embed HTML) */
  originalUrl: string;
  /** Canonical watch URL with same videoId, start timestamp, and playlist (always opens cleanly in browser) */
  watchUrl: string;
  /** Canonical embed URL for standard YouTube host (used with IFrame Player API / fallback) */
  embedUrl: string;
  /** Non-negative integer start offset in seconds (from t= or start=) */
  startSeconds: number | null;
  /** Optional validated playlist ID (from list=) */
  playlistId: string | null;
  /** Source input format detected */
  sourceKind: 'watch' | 'short_url' | 'shorts' | 'live' | 'embed' | 'iframe_html';
}

export type YouTubePlayerFailureCode =
  | 2
  | 5
  | 100
  | 101
  | 150
  | 153
  | 'OFFLINE'
  | 'API_BLOCKED'
  | 'TIMEOUT'
  | 'UNKNOWN';

export interface YouTubeErrorDiagnostic {
  code: YouTubePlayerFailureCode;
  title: string;
  message: string;
  canRetry: boolean;
}

/**
 * Parses YouTube timestamp strings such as:
 * - "90", "90s"
 * - "1m30s", "2m", "1h2m3s"
 * Returns a non-negative integer number of seconds or null if invalid.
 */
export function parseYouTubeTimeSeconds(raw: string | null | undefined): number | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const val = Number.parseInt(s, 10);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }
  const match = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match || (!match[1] && !match[2] && !match[3])) return null;
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const mins = match[2] ? Number.parseInt(match[2], 10) : 0;
  const secs = match[3] ? Number.parseInt(match[3], 10) : 0;
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total >= 0 ? total : null;
}

/**
 * If the user pasted raw YouTube iframe embed HTML, extracts ONLY the verified iframe `src`
 * attribute and discards all surrounding markup. Never executes or retains pasted HTML.
 */
export function extractVerifiedYouTubeIframeSrc(rawInput: string): string | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed.includes('<iframe')) return null;
  const srcMatch = trimmed.match(/<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const rawSrc = (srcMatch?.[1] || srcMatch?.[2] || '').replace(/&amp;/g, '&').trim();
  if (!rawSrc) return null;
  try {
    const u = new URL(rawSrc);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!YOUTUBE_TRUSTED_HOSTS.has(u.hostname.toLowerCase())) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Parses any supported YouTube URL or pasted YouTube embed HTML with exact trusted host checks.
 * Preserves exact 11-character case-sensitive video ID, playlist ID, and start timestamp.
 */
export function parseYouTubeInput(rawInput: string | null | undefined): ParsedYouTubeVideo | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  let candidateUrl = trimmed;
  let fromIframeHtml = false;
  if (trimmed.startsWith('<') || trimmed.includes('<iframe')) {
    const extracted = extractVerifiedYouTubeIframeSrc(trimmed);
    if (!extracted) return null;
    candidateUrl = extracted;
    fromIframeHtml = true;
  }

  let u: URL;
  try {
    u = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!YOUTUBE_TRUSTED_HOSTS.has(host)) return null;

  const pathSegments = u.pathname.split('/').filter(Boolean);
  let videoId: string | null = null;
  let sourceKind: ParsedYouTubeVideo['sourceKind'] = fromIframeHtml ? 'iframe_html' : 'watch';

  if (host === 'youtu.be') {
    videoId = pathSegments[0] || null;
    if (!fromIframeHtml) sourceKind = 'short_url';
  } else if (pathSegments[0] === 'watch') {
    videoId = u.searchParams.get('v');
    if (!fromIframeHtml) sourceKind = 'watch';
  } else if (pathSegments[0] === 'embed' && pathSegments[1]) {
    videoId = pathSegments[1];
    if (!fromIframeHtml) sourceKind = 'embed';
  } else if (pathSegments[0] === 'shorts' && pathSegments[1]) {
    videoId = pathSegments[1];
    if (!fromIframeHtml) sourceKind = 'shorts';
  } else if (pathSegments[0] === 'live' && pathSegments[1]) {
    videoId = pathSegments[1];
    if (!fromIframeHtml) sourceKind = 'live';
  } else if (pathSegments[0] === 'v' && pathSegments[1]) {
    videoId = pathSegments[1];
    if (!fromIframeHtml) sourceKind = 'embed';
  }

  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;

  // Parse start time from query (?t=, ?start=) or hash (#t=)
  let startSeconds =
    parseYouTubeTimeSeconds(u.searchParams.get('start')) ??
    parseYouTubeTimeSeconds(u.searchParams.get('t'));
  if (startSeconds === null && u.hash) {
    const hashParams = new URLSearchParams(u.hash.replace(/^#/, ''));
    startSeconds =
      parseYouTubeTimeSeconds(hashParams.get('t')) ??
      parseYouTubeTimeSeconds(hashParams.get('start'));
  }

  const rawList = (u.searchParams.get('list') || '').trim();
  const playlistId = rawList && PLAYLIST_ID_RE.test(rawList) ? rawList : null;

  // Synthesize canonical watch URL (ensures embed-only input still has a usable watch link with same video & timestamp!)
  const watchParams = new URLSearchParams();
  watchParams.set('v', videoId);
  if (playlistId) watchParams.set('list', playlistId);
  if (startSeconds !== null && startSeconds > 0) watchParams.set('t', `${startSeconds}s`);
  const watchUrl = `https://www.youtube.com/watch?${watchParams.toString()}`;

  const embedParams = new URLSearchParams();
  embedParams.set('enablejsapi', '1');
  embedParams.set('rel', '0');
  embedParams.set('playsinline', '1');
  if (startSeconds !== null && startSeconds > 0) embedParams.set('start', String(startSeconds));
  if (playlistId) embedParams.set('list', playlistId);
  const embedUrl = `https://www.youtube.com/embed/${videoId}?${embedParams.toString()}`;

  return {
    videoId,
    originalUrl: u.href,
    watchUrl,
    embedUrl,
    startSeconds,
    playlistId,
    sourceKind,
  };
}

/**
 * Returns the canonical browser destination for a YouTube embed/link:
 * - For watch/short/shorts/live URLs, preserves the exact user URL.
 * - For embed-only or pasted iframe HTML inputs, returns the synthesized watch URL with same video & timestamp.
 */
export function resolveYouTubeOpenUrl(parsed: ParsedYouTubeVideo): string {
  if (parsed.sourceKind === 'embed' || parsed.sourceKind === 'iframe_html') {
    return parsed.watchUrl;
  }
  return parsed.originalUrl;
}

/**
 * Classifies YouTube IFrame Player API error codes and network/loader failures
 * into clear, actionable messages without infinite retry loops.
 */
export function classifyYouTubePlayerError(code: unknown): YouTubeErrorDiagnostic {
  if (code === 'OFFLINE') {
    return {
      code: 'OFFLINE',
      title: 'Offline — YouTube playback unavailable',
      message: 'You appear to be offline. Reconnect to play this video inline, or copy the link for later.',
      canRetry: true,
    };
  }
  if (code === 'API_BLOCKED') {
    return {
      code: 'API_BLOCKED',
      title: 'YouTube Player API could not load',
      message: 'The YouTube IFrame Player API script was blocked or unreachable on this network. You can open the video directly on YouTube.',
      canRetry: true,
    };
  }
  if (code === 'TIMEOUT') {
    return {
      code: 'TIMEOUT',
      title: 'YouTube player timed out',
      message: 'The YouTube player did not finish loading in time. Retry or open the video directly on YouTube.',
      canRetry: true,
    };
  }

  const num = Number(code);
  switch (num) {
    case 2:
      return {
        code: 2,
        title: 'Invalid YouTube video parameter (Error 2)',
        message: 'The video ID or link parameters appear invalid. Check the link or open it directly on YouTube.',
        canRetry: false,
      };
    case 5:
      return {
        code: 5,
        title: 'HTML5 playback failure (Error 5)',
        message: 'The embedded HTML5 player encountered a playback error. Try retrying or opening the video on YouTube.',
        canRetry: true,
      };
    case 100:
      return {
        code: 100,
        title: 'Video unavailable or private (Error 100)',
        message: 'This video was removed, marked private, or cannot be found.',
        canRetry: false,
      };
    case 101:
    case 150:
      return {
        code: num as 101 | 150,
        title: `Embedding disabled by video owner (Error ${num})`,
        message: 'The video owner does not allow inline playback in embedded players. Open the video directly on YouTube to watch it.',
        canRetry: false,
      };
    case 153:
      return {
        code: 153,
        title: 'YouTube player client identity rejected (Error 153)',
        message: 'YouTube rejected the embedded player request because referrer or origin identification was missing or blocked. Open on YouTube or retry.',
        canRetry: true,
      };
    default:
      return {
        code: 'UNKNOWN',
        title: 'Unable to play YouTube video inline',
        message: 'The embedded player could not load this video. You can retry or open the exact video on YouTube.',
        canRetry: true,
      };
  }
}
