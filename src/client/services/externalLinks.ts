import { parseSafeWebUrl } from '../../shared/webLinks';

export interface OpenExternalUrlResult {
  opened: boolean;
  url?: string;
  errorCode?: string;
  message?: string;
}

interface DesktopExternalUrlBridge {
  isDesktop?: boolean;
  openExternalUrl?: (url: string) => Promise<OpenExternalUrlResult>;
}

function getDesktopBridge(): DesktopExternalUrlBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { procuratorDesktop?: DesktopExternalUrlBridge }).procuratorDesktop;
}

/**
 * Opens an external http(s) web destination in the user's default browser (desktop via
 * strictly validated Electron IPC) or a safe new tab (`noopener,noreferrer`) on web.
 * Rejects javascript:, data:, file:, blob:, and arbitrary custom schemes.
 */
export async function openExternalWebUrl(rawUrl: string | null | undefined): Promise<OpenExternalUrlResult> {
  const parsed = parseSafeWebUrl(rawUrl);
  if (!parsed.ok) {
    return {
      opened: false,
      errorCode: parsed.reason,
      message: parsed.message,
    };
  }

  const desktop = getDesktopBridge();
  if (desktop?.isDesktop && typeof desktop.openExternalUrl === 'function') {
    try {
      const res = await desktop.openExternalUrl(parsed.href);
      if (res && res.opened) {
        return { opened: true, url: res.url || parsed.href };
      }
      return {
        opened: false,
        url: parsed.href,
        errorCode: res?.errorCode || 'EXTERNAL_OPEN_FAILED',
        message: res?.message || 'Unable to open link in the default browser. You can copy the URL instead.',
      };
    } catch (err) {
      return {
        opened: false,
        url: parsed.href,
        errorCode: 'IPC_ERROR',
        message:
          err instanceof Error
            ? `Unable to open link in browser (${err.message}). You can copy the URL instead.`
            : 'Unable to open link in browser. You can copy the URL instead.',
      };
    }
  }

  // Web runtime: use an explicit synthetic anchor click with rel="noopener noreferrer"
  // (avoids direct window.open while reliably opening a safe new tab on user gesture)
  try {
    if (typeof document !== 'undefined') {
      const anchor = document.createElement('a');
      anchor.href = parsed.href;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      return { opened: true, url: parsed.href };
    }
    return {
      opened: false,
      url: parsed.href,
      errorCode: 'NO_BROWSER_CONTEXT',
      message: 'Browser window is unavailable to open external links.',
    };
  } catch (err) {
    return {
      opened: false,
      url: parsed.href,
      errorCode: 'OPEN_FAILED',
      message:
        err instanceof Error
          ? `Could not open link (${err.message}). Copy the URL to open it manually.`
          : 'Could not open link. Copy the URL to open it manually.',
    };
  }
}

/**
 * Copies a URL to the clipboard safely with fallback for restricted browser contexts.
 */
export async function copyUrlToClipboard(rawUrl: string): Promise<boolean> {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
