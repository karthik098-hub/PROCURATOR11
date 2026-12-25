/**
 * Deterministic Offline-First Smart Link Provider Registry
 *
 * Security invariants:
 * - Parses URLs strictly via `new URL()` and allows ONLY `http:` and `https:` schemes.
 * - Matches ONLY exact hostnames or explicitly permitted subdomains (`host === domain || host.endsWith('.' + domain)`).
 * - NEVER uses naive substring matching (e.g. `drive.google.com.evil.example` will NOT match Google Drive).
 * - Works 100% offline with bundled clean SVG icons (zero third-party favicon tracking requests).
 */

export type LinkProviderId =
  | 'google-drive'
  | 'google-docs'
  | 'google-sheets'
  | 'google-slides'
  | 'google-forms'
  | 'google-calendar'
  | 'gmail'
  | 'youtube'
  | 'github'
  | 'chatgpt'
  | 'gemini'
  | 'google-ai-studio'
  | 'notebooklm'
  | 'claude'
  | 'notion'
  | 'onedrive'
  | 'dropbox'
  | 'wikipedia'
  | 'nptel'
  | 'swayam'
  | 'mathworks'
  | 'stackoverflow'
  | 'generic';

export interface LinkProviderMeta {
  id: LinkProviderId;
  label: string;
  shortLabel: string;
  brandColor: string;
  /** Optional contextual subtype hint (e.g. 'Folder', 'File', 'Video', 'Repository', 'Gist') */
  subHint?: string;
  /** Clean host display (e.g. drive.google.com) */
  hostname?: string;
}

export interface ProviderRegistryEntry {
  id: LinkProviderId;
  label: string;
  shortLabel: string;
  brandColor: string;
}

export const LINK_PROVIDER_CATALOG: readonly ProviderRegistryEntry[] = [
  { id: 'google-drive', label: 'Google Drive', shortLabel: 'Drive', brandColor: '#0F9D58' },
  { id: 'google-docs', label: 'Google Docs', shortLabel: 'Docs', brandColor: '#4285F4' },
  { id: 'google-sheets', label: 'Google Sheets', shortLabel: 'Sheets', brandColor: '#0F9D58' },
  { id: 'google-slides', label: 'Google Slides', shortLabel: 'Slides', brandColor: '#F4B400' },
  { id: 'google-forms', label: 'Google Forms', shortLabel: 'Forms', brandColor: '#7248B9' },
  { id: 'google-calendar', label: 'Google Calendar', shortLabel: 'Calendar', brandColor: '#4285F4' },
  { id: 'gmail', label: 'Gmail', shortLabel: 'Gmail', brandColor: '#EA4335' },
  { id: 'youtube', label: 'YouTube', shortLabel: 'YouTube', brandColor: '#FF0000' },
  { id: 'github', label: 'GitHub', shortLabel: 'GitHub', brandColor: '#6E7681' },
  { id: 'chatgpt', label: 'ChatGPT', shortLabel: 'ChatGPT', brandColor: '#10A37F' },
  { id: 'gemini', label: 'Gemini', shortLabel: 'Gemini', brandColor: '#4E8DF5' },
  { id: 'google-ai-studio', label: 'Google AI Studio', shortLabel: 'AI Studio', brandColor: '#3B82F6' },
  { id: 'notebooklm', label: 'NotebookLM', shortLabel: 'NotebookLM', brandColor: '#6366F1' },
  { id: 'claude', label: 'Claude', shortLabel: 'Claude', brandColor: '#D97757' },
  { id: 'notion', label: 'Notion', shortLabel: 'Notion', brandColor: '#787774' },
  { id: 'onedrive', label: 'OneDrive', shortLabel: 'OneDrive', brandColor: '#0078D4' },
  { id: 'dropbox', label: 'Dropbox', shortLabel: 'Dropbox', brandColor: '#0061FF' },
  { id: 'wikipedia', label: 'Wikipedia', shortLabel: 'Wikipedia', brandColor: '#63666A' },
  { id: 'nptel', label: 'NPTEL', shortLabel: 'NPTEL', brandColor: '#B91C1C' },
  { id: 'swayam', label: 'SWAYAM', shortLabel: 'SWAYAM', brandColor: '#D97706' },
  { id: 'mathworks', label: 'MATLAB / MathWorks', shortLabel: 'MathWorks', brandColor: '#E16737' },
  { id: 'stackoverflow', label: 'Stack Overflow', shortLabel: 'Stack Overflow', brandColor: '#F48024' },
  { id: 'generic', label: 'Web Link', shortLabel: 'Link', brandColor: '#64748B' },
] as const;

const PROVIDER_MAP = new Map<LinkProviderId, ProviderRegistryEntry>(
  LINK_PROVIDER_CATALOG.map((entry) => [entry.id, entry])
);

export function getProviderEntry(id: string | null | undefined): ProviderRegistryEntry {
  if (id && PROVIDER_MAP.has(id as LinkProviderId)) {
    return PROVIDER_MAP.get(id as LinkProviderId)!;
  }
  return PROVIDER_MAP.get('generic')!;
}

/**
 * Exact hostname or dot-bounded subdomain match.
 * Example: hostMatchesDomain('en.wikipedia.org', 'wikipedia.org') => true
 * Example: hostMatchesDomain('wikipedia.org.evil.com', 'wikipedia.org') => false
 * Example: hostMatchesDomain('notwikipedia.org', 'wikipedia.org') => false
 */
export function hostMatchesDomain(hostname: string, allowedDomain: string): boolean {
  const h = hostname.toLowerCase().replace(/\.+$/, '');
  const d = allowedDomain.toLowerCase().replace(/\.+$/, '');
  return h === d || h.endsWith(`.${d}`);
}

/**
 * Safely normalizes a user-entered URL. Returns null if invalid or non-http(s).
 * Rejects javascript:, data:, file:, vbscript:, blob:, ftp:, etc.
 */
export function normalizeSafeHttpUrl(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;
  // Block explicit dangerous schemes before attempting auto-https prefix
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (!parsed.hostname) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  // Allow user typing bare domain like "github.com/org/repo"
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/|$|\?|#)/.test(trimmed)) {
    try {
      const parsed = new URL(`https://${trimmed}`);
      if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Classifies a URL into one of the 22+ known offline providers or 'generic'.
 * Respects an optional user `iconOverride` while keeping detected metadata clean.
 */
export function classifyLinkProvider(rawUrl: string, iconOverride?: string | null): LinkProviderMeta {
  const normalized = normalizeSafeHttpUrl(rawUrl);
  let hostname = '';
  let pathname = '';

  if (normalized) {
    try {
      const parsed = new URL(normalized);
      hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
      pathname = parsed.pathname.toLowerCase();
    } catch {
      hostname = '';
    }
  }

  let detectedId: LinkProviderId = 'generic';
  let subHint: string | undefined;

  if (hostname) {
    // Google Workspace & Google AI services (exact hostnames / explicit subdomains)
    if (hostname === 'drive.google.com') {
      detectedId = 'google-drive';
      if (pathname.includes('/folders/')) subHint = 'Folder';
      else if (pathname.includes('/file/')) subHint = 'File';
    } else if (hostname === 'docs.google.com') {
      if (pathname.startsWith('/spreadsheets') || pathname.includes('/spreadsheets/')) {
        detectedId = 'google-sheets';
      } else if (pathname.startsWith('/presentation') || pathname.includes('/presentation/')) {
        detectedId = 'google-slides';
      } else if (pathname.startsWith('/forms') || pathname.includes('/forms/')) {
        detectedId = 'google-forms';
      } else {
        detectedId = 'google-docs';
      }
    } else if (hostname === 'forms.gle') {
      detectedId = 'google-forms';
    } else if (hostname === 'calendar.google.com') {
      detectedId = 'google-calendar';
    } else if (hostname === 'mail.google.com') {
      detectedId = 'gmail';
    } else if (hostname === 'gemini.google.com') {
      detectedId = 'gemini';
    } else if (hostname === 'aistudio.google.com') {
      detectedId = 'google-ai-studio';
    } else if (hostname === 'notebooklm.google.com') {
      detectedId = 'notebooklm';
    } else if (
      hostname === 'youtu.be' ||
      hostMatchesDomain(hostname, 'youtube.com')
    ) {
      detectedId = 'youtube';
      if (pathname.startsWith('/playlist')) subHint = 'Playlist';
      else if (pathname.startsWith('/watch') || hostname === 'youtu.be' || pathname.startsWith('/shorts/')) {
        subHint = 'Video';
      }
    } else if (hostname === 'gist.github.com' || hostMatchesDomain(hostname, 'github.com')) {
      detectedId = 'github';
      if (hostname === 'gist.github.com') subHint = 'Gist';
      else if (pathname.includes('/issues')) subHint = 'Issues';
      else if (pathname.includes('/pull')) subHint = 'Pull Request';
      else if (pathname.split('/').filter(Boolean).length >= 2) subHint = 'Repository';
    } else if (hostMatchesDomain(hostname, 'chatgpt.com') || hostname === 'chat.openai.com') {
      detectedId = 'chatgpt';
    } else if (hostMatchesDomain(hostname, 'claude.ai')) {
      detectedId = 'claude';
    } else if (hostMatchesDomain(hostname, 'notion.so') || hostMatchesDomain(hostname, 'notion.site')) {
      detectedId = 'notion';
    } else if (hostname === 'onedrive.live.com' || hostname === '1drv.ms') {
      detectedId = 'onedrive';
    } else if (hostMatchesDomain(hostname, 'dropbox.com') || hostname === 'db.tt') {
      detectedId = 'dropbox';
    } else if (hostMatchesDomain(hostname, 'wikipedia.org')) {
      detectedId = 'wikipedia';
      const parts = hostname.split('.');
      if (parts.length >= 3 && parts[0] !== 'www' && parts[0] !== 'm') {
        subHint = parts[0].toUpperCase();
      }
    } else if (hostMatchesDomain(hostname, 'nptel.ac.in')) {
      detectedId = 'nptel';
      if (hostname.startsWith('onlinecourses.')) subHint = 'Course';
    } else if (hostMatchesDomain(hostname, 'swayam.gov.in') || hostMatchesDomain(hostname, 'swayam2.ac.in')) {
      detectedId = 'swayam';
    } else if (hostMatchesDomain(hostname, 'mathworks.com')) {
      detectedId = 'mathworks';
    } else if (hostMatchesDomain(hostname, 'stackoverflow.com')) {
      detectedId = 'stackoverflow';
      if (pathname.startsWith('/questions/')) subHint = 'Question';
    }
  }

  const effectiveId =
    iconOverride && PROVIDER_MAP.has(iconOverride as LinkProviderId)
      ? (iconOverride as LinkProviderId)
      : detectedId;
  const entry = getProviderEntry(effectiveId);

  return {
    id: entry.id,
    label: entry.label,
    shortLabel: entry.shortLabel,
    brandColor: entry.brandColor,
    subHint,
    hostname: hostname || undefined,
  };
}

/**
 * Generates an optional, clean offline title suggestion from a URL without making network calls.
 * Callers must NEVER overwrite a title the user has manually edited.
 */
export function suggestOfflineLinkTitle(rawUrl: string): string {
  const normalized = normalizeSafeHttpUrl(rawUrl);
  if (!normalized) return '';
  try {
    const parsed = new URL(normalized);
    const meta = classifyLinkProvider(normalized);
    const segments = parsed.pathname
      .split('/')
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      })
      .filter(Boolean);

    if (meta.id === 'github' && parsed.hostname.toLowerCase() !== 'gist.github.com' && segments.length >= 2) {
      return `${segments[0]}/${segments[1]}`;
    }
    if (meta.id === 'wikipedia' && segments[0] === 'wiki' && segments[1]) {
      return `${segments[1].replace(/_/g, ' ')} — Wikipedia`;
    }
    if (meta.id === 'stackoverflow' && segments[0] === 'questions' && segments[2]) {
      const slug = segments[2].replace(/-/g, ' ');
      return slug.charAt(0).toUpperCase() + slug.slice(1);
    }
    if (meta.id === 'google-drive') {
      return meta.subHint ? `Google Drive ${meta.subHint}` : 'Google Drive';
    }
    if (meta.id !== 'generic') {
      return meta.label;
    }

    const cleanHost = parsed.hostname.replace(/^www\./i, '');
    const domainBase = cleanHost.split('.')[0] || cleanHost;
    return domainBase.charAt(0).toUpperCase() + domainBase.slice(1);
  } catch {
    return '';
  }
}

export interface DroppedLinkCandidate {
  url: string;
  title: string;
}

/**
 * Extracts safe http/https URLs dropped from browsers or external applications.
 * Supports `text/uri-list` (ignoring `#` comment lines), `text/html` anchors, and `text/plain`.
 * Deduplicates by normalized URL and rejects unsafe protocols.
 */
export function extractDroppedLinks(payload: {
  uriList?: string | null;
  html?: string | null;
  plainText?: string | null;
}): DroppedLinkCandidate[] {
  const seen = new Map<string, DroppedLinkCandidate>();

  const addCandidate = (rawUrl: string, rawTitle?: string) => {
    const normalized = normalizeSafeHttpUrl(rawUrl);
    if (!normalized) return;
    const cleanTitle = (rawTitle || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180);
    if (!seen.has(normalized)) {
      seen.set(normalized, {
        url: normalized,
        title: cleanTitle || suggestOfflineLinkTitle(normalized) || normalized,
      });
    } else if (cleanTitle) {
      const existing = seen.get(normalized)!;
      if (existing.title === normalized || existing.title === suggestOfflineLinkTitle(normalized)) {
        existing.title = cleanTitle;
      }
    }
  };

  // 1. Parse text/html anchors first to capture human-readable anchor text
  if (payload.html) {
    const anchorRegex = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = anchorRegex.exec(payload.html)) !== null) {
      const href = m[1].replace(/&amp;/g, '&').trim();
      const innerText = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      addCandidate(href, innerText);
    }
  }

  // 2. Parse text/uri-list (RFC 2483: ignore empty lines and lines starting with '#')
  if (payload.uriList) {
    for (const line of payload.uriList.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      addCandidate(trimmed);
    }
  }

  // 3. Parse text/plain lines / embedded http(s) URLs
  if (payload.plainText) {
    const lines = payload.plainText.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^https?:\/\/\S+$/i.test(trimmed)) {
        addCandidate(trimmed);
      } else {
        const matches = trimmed.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi);
        if (matches) {
          for (const urlMatch of matches) {
            addCandidate(urlMatch.replace(/[.,);:]+$/, ''));
          }
        }
      }
    }
  }

  return Array.from(seen.values());
}

/**
 * Generates an interoperable Windows `.url` Internet Shortcut file content.
 */
export function buildWindowsUrlShortcut(url: string): string | null {
  const normalized = normalizeSafeHttpUrl(url);
  if (!normalized) return null;
  // Strip any CR/LF characters for strict INI header safety
  const safeUrl = normalized.replace(/[\r\n]/g, '');
  return `[InternetShortcut]\r\nURL=${safeUrl}\r\n`;
}

/**
 * Produces a safe `.url` filename for bookmark download/export.
 */
export function buildSafeUrlShortcutFilename(title: string): string {
  const cleaned = (title || 'bookmark')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'bookmark'}.url`;
}
