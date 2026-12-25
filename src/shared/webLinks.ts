/**
 * Strict, shared external web URL validation, normalization, and text link recognition.
 * Allows ONLY http: and https: destinations and preserves exact query strings, encoded paths,
 * timestamps, and hash fragments without ever auto-launching links.
 */

export interface ParsedSafeWebUrl {
  ok: true;
  href: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  displayDomain: string;
}

export interface RejectedWebUrl {
  ok: false;
  reason: 'EMPTY' | 'INVALID_SYNTAX' | 'BLOCKED_SCHEME';
  scheme?: string;
  message: string;
}

export type SafeWebUrlResult = ParsedSafeWebUrl | RejectedWebUrl;

const EXPLICIT_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const BARE_URL_TOKEN_RE = /(https?:\/\/[^\s<>()[\]"`']+)/gi;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s<>)]+)\)/gi;

function escapeHtmlAttr(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Strictly parses a candidate external web URL using the standard WHATWG URL parser.
 * Allows ONLY http: and https: schemes; rejects javascript:, data:, file:, vbscript:,
 * blob:, about:, and arbitrary custom schemes.
 */
export function parseSafeWebUrl(raw: string | null | undefined): SafeWebUrlResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'EMPTY', message: 'URL is empty.' };
  }

  // Reject control characters or whitespace inside scheme/authority
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, reason: 'INVALID_SYNTAX', message: 'URL contains invalid control characters.' };
  }

  const schemeMatch = trimmed.match(EXPLICIT_SCHEME_RE);
  if (schemeMatch) {
    const scheme = `${schemeMatch[1].toLowerCase()}:`;
    if (scheme !== 'http:' && scheme !== 'https:') {
      return {
        ok: false,
        reason: 'BLOCKED_SCHEME',
        scheme,
        message: `Blocked unsupported URL scheme "${scheme}". Only http:// and https:// links can be opened.`,
      };
    }
  } else {
    return {
      ok: false,
      reason: 'BLOCKED_SCHEME',
      message: 'Web links must start with http:// or https://.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'INVALID_SYNTAX', message: 'URL syntax is not valid.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'BLOCKED_SCHEME',
      scheme: parsed.protocol,
      message: `Blocked unsupported URL scheme "${parsed.protocol}". Only http:// and https:// links can be opened.`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, reason: 'INVALID_SYNTAX', message: 'URL is missing a valid host name.' };
  }

  // Preserve exact href from URL parser (retains query parameters, encoded paths, fragments)
  return {
    ok: true,
    href: parsed.href,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    displayDomain: parsed.hostname.replace(/^www\./i, ''),
  };
}

export function isValidExternalWebUrl(raw: string | null | undefined): boolean {
  return parseSafeWebUrl(raw).ok;
}

export function formatLinkHostLabel(raw: string | null | undefined): string {
  const parsed = parseSafeWebUrl(raw);
  if (!parsed.ok) return String(raw || '').trim();
  return parsed.displayDomain;
}

/**
 * Strips trailing sentence punctuation from a bare URL while keeping balanced
 * closing parentheses intact (e.g. Wikipedia URLs).
 */
export function trimTrailingUrlPunctuation(candidate: string): { url: string; trailing: string } {
  let url = candidate;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const openCount = (url.match(/\(/g) || []).length;
      const closeCount = (url.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, trailing };
}

/**
 * Checks whether a raw plain-text string represents a single clean http(s) URL.
 */
export function extractSingleWebUrl(raw: string | null | undefined): ParsedSafeWebUrl | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const parsed = parseSafeWebUrl(trimmed);
  return parsed.ok ? parsed : null;
}

/**
 * Builds a visibly distinct, accessible inline web link anchor tag for notes and text boxes.
 */
export function buildSafeWebLinkHtml(rawUrl: string, label?: string): string | null {
  const parsed = parseSafeWebUrl(rawUrl);
  if (!parsed.ok) return null;
  const visibleLabel = (label || '').trim() || parsed.href;
  return `<a href="${escapeHtmlAttr(parsed.href)}" class="pr-web-link" data-pr-web-link="1" rel="noopener noreferrer">${escapeHtmlText(visibleLabel)}</a>`;
}

/**
 * Converts plain text containing Markdown links `[label](https://...)` or bare `http(s)://...`
 * URLs into safe HTML paragraphs with clickable `.pr-web-link` anchors, preserving surrounding prose.
 */
export function linkifyPlainTextToSafeHtml(rawText: string): { html: string; linkCount: number } {
  let linkCount = 0;
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const htmlLines = lines.map((line) => {
    if (!line.trim()) return '<p><br></p>';

    // First replace Markdown links with unique tokens so bare-URL matcher doesn't double-link them
    const tokens: string[] = [];
    const withMdTokens = line.replace(MARKDOWN_LINK_RE, (full, label: string, urlRaw: string) => {
      const anchor = buildSafeWebLinkHtml(urlRaw, label);
      if (!anchor) return full;
      linkCount += 1;
      const idx = tokens.length;
      tokens.push(anchor);
      return `\uE000MDLINK_${idx}\uE001`;
    });

    // Escape remaining text and linkify bare http(s) URLs
    const parts = withMdTokens.split(BARE_URL_TOKEN_RE);
    const rebuilt = parts
      .map((part, idx) => {
        if (idx % 2 === 1) {
          const { url, trailing } = trimTrailingUrlPunctuation(part);
          const anchor = buildSafeWebLinkHtml(url, url);
          if (anchor) {
            linkCount += 1;
            return `${anchor}${escapeHtmlText(trailing)}`;
          }
        }
        return escapeHtmlText(part);
      })
      .join('');

    const finalLine = rebuilt.replace(/\uE000MDLINK_(\d+)\uE001/g, (_m, n) => tokens[Number(n)] || '');
    return `<p>${finalLine}</p>`;
  });

  return { html: htmlLines.join(''), linkCount };
}
