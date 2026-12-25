import type {
  EpubChapterPayload,
  EpubMetaPayload,
  FileBookmark,
  FileInspectionMeta,
  FileReadingProgress,
  HexChunkPayload,
  PresentationCapabilitiesPayload,
  PresentationSearchPayload,
  PreviewCacheStatsPayload,
  RecentOpenedDocument,
  SandboxedHtmlPayload,
  SanitizedSvgPayload,
  SlideDetailPayload,
  SlidesMetaPayload,
  SpreadsheetMetaPayload,
  SpreadsheetRowsPayload,
  SpreadsheetSearchPayload,
  StorageCapacityInfo,
  TextChunkResponse,
  TextSearchResponse,
  WordDocumentPayload,
} from '../../shared/filePreview';
import {
  ApiHttpError,
  apiAuthorizedFetch,
  apiFetchBlob,
  downloadAuthorizedFile,
  getInMemoryAppToken,
  subscribeLockSignals,
} from '../api';

export type FileLoadErrorKind =
  | 'app_locked'
  | 'vault_locked'
  | 'session_expired'
  | 'not_found'
  | 'permission_denied'
  | 'invalid_password'
  | 'viewer_compat'
  | 'unsupported'
  | 'corrupted'
  | 'network_error'
  | 'aborted'
  | 'unknown';

export interface ClassifiedFileLoadError {
  kind: FileLoadErrorKind;
  title: string;
  message: string;
  canUnlock: boolean;
  canRetry: boolean;
  canDownload: boolean;
  canOpenExternal: boolean;
  technicalDetails?: string;
}

function redactTechnicalMessage(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(/[A-Za-z]:\\[^\s"'<>]+/g, '[local-path]')
    .replace(/\/(?:Users|home|var|tmp|app|mnt|opt|etc)\/[^\s"'<>]+/g, '[local-path]')
    .slice(0, 500);
}

const activeTrackedObjectUrls = new Set<string>();

export function createTrackedObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  activeTrackedObjectUrls.add(url);
  return url;
}

export function revokeTrackedObjectUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore already-revoked object URLs
  }
  activeTrackedObjectUrls.delete(url);
}

export function revokeAllTrackedObjectUrls(): void {
  const snapshot = Array.from(activeTrackedObjectUrls);
  for (const url of snapshot) {
    revokeTrackedObjectUrl(url);
  }
}

// Automatically revoke all protected object URLs on application lock
subscribeLockSignals((kind) => {
  if (kind === 'app') {
    revokeAllTrackedObjectUrls();
  }
});

export function isProtectedApiUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith('/api/');
}

export function extractManagedFileIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/\/api\/files\/([^/?#]+)\/content/i);
  return m ? decodeURIComponent(m[1]) : null;
}

export function classifyFileLoadError(err: unknown): ClassifiedFileLoadError {
  if (err instanceof ApiHttpError) {
    const details = redactTechnicalMessage(`HTTP ${err.status} (${err.code || 'ERROR'}): ${err.message || ''}`);
    if (err.code === 'ABORTED' || err.status === 499) {
      return {
        kind: 'aborted',
        title: 'Cancelled',
        message: 'File loading was cancelled.',
        canUnlock: false,
        canRetry: false,
        canDownload: false,
        canOpenExternal: false,
        technicalDetails: details,
      };
    }
    if (err.status === 423 || err.code === 'APP_LOCKED') {
      if (err.code === 'VAULT_LOCKED') {
        return {
          kind: 'vault_locked',
          title: 'Vault locked',
          message: 'Safe Notes Vault is locked. Unlock Vault to access this file.',
          canUnlock: true,
          canRetry: true,
          canDownload: false,
          canOpenExternal: false,
          technicalDetails: details,
        };
      }
      return {
        kind: 'app_locked',
        title: 'Application locked',
        message: 'Application is locked. Verify your PIN to view this file.',
        canUnlock: true,
        canRetry: true,
        canDownload: false,
        canOpenExternal: false,
        technicalDetails: details,
      };
    }
    if (err.status === 401 || err.code === 'SESSION_EXPIRED' || err.code === 'UNAUTHORIZED') {
      return {
        kind: 'session_expired',
        title: 'Session expired',
        message: 'Your session expired. Unlock or re-authenticate to open this file.',
        canUnlock: true,
        canRetry: true,
        canDownload: false,
        canOpenExternal: false,
        technicalDetails: details,
      };
    }
    if (err.status === 404 || err.code === 'FILE_NOT_FOUND' || err.code === 'NOT_FOUND' || err.code === 'STORAGE_UNAVAILABLE') {
      return {
        kind: 'not_found',
        title: 'File missing or inaccessible',
        message: 'This file is missing or its local storage copy is no longer available.',
        canUnlock: false,
        canRetry: true,
        canDownload: false,
        canOpenExternal: false,
        technicalDetails: details,
      };
    }
    if (err.status === 403 || err.code === 'PERMISSION_DENIED' || err.code === 'VAULT_ISOLATION' || err.code === 'DANGEROUS_EXTERNAL_OPEN_BLOCKED') {
      return {
        kind: 'permission_denied',
        title: err.code === 'DANGEROUS_EXTERNAL_OPEN_BLOCKED' ? 'External launch blocked for safety' : 'Access restricted',
        message: err.message || 'Access to this file is restricted.',
        canUnlock: false,
        canRetry: false,
        canDownload: err.code === 'DANGEROUS_EXTERNAL_OPEN_BLOCKED',
        canOpenExternal: false,
        technicalDetails: details,
      };
    }
    if (err.status === 0 || err.code === 'NETWORK_ERROR' || err.status === 408) {
      return {
        kind: 'network_error',
        title: 'Local server unreachable',
        message: 'Failed to load file from local storage. Check the app service and try again.',
        canUnlock: false,
        canRetry: true,
        canDownload: true,
        canOpenExternal: true,
        technicalDetails: details,
      };
    }
    if (err.code === 'ENCRYPTED_DOCUMENT' || err.code === 'ENCRYPTED_ARCHIVE') {
      return {
        kind: 'invalid_password',
        title: 'Password-protected or encrypted file',
        message: err.message || 'This document is encrypted or password-protected and cannot be previewed inline without decryption.',
        canUnlock: false,
        canRetry: false,
        canDownload: true,
        canOpenExternal: true,
        technicalDetails: details,
      };
    }
    if (err.status === 413 || err.code === 'DOCUMENT_TOO_LARGE' || err.code === 'ARCHIVE_TOO_LARGE') {
      return {
        kind: 'unsupported',
        title: 'File exceeds inline preview size limit',
        message: err.message || 'This file is too large for inline extraction. Save a copy or open it externally.',
        canUnlock: false,
        canRetry: false,
        canDownload: true,
        canOpenExternal: true,
        technicalDetails: details,
      };
    }
    if (err.code === 'UNSUPPORTED_DRM_EPUB' || err.code === 'UNSUPPORTED_FORMAT' || err.code === 'UNSUPPORTED_ARCHIVE') {
      return {
        kind: 'unsupported',
        title: 'Format limitation',
        message: err.message || 'This file format or protection type cannot be rendered inline.',
        canUnlock: false,
        canRetry: false,
        canDownload: true,
        canOpenExternal: true,
        technicalDetails: details,
      };
    }
    if (err.status === 422 || err.code === 'INVALID_DOCUMENT' || err.code === 'INVALID_ARCHIVE' || err.code === 'INVALID_EPUB' || err.code === 'READER_ERROR') {
      return {
        kind: 'corrupted',
        title: 'Corrupted or unreadable file',
        message: err.message || 'The file could not be parsed cleanly for preview.',
        canUnlock: false,
        canRetry: true,
        canDownload: true,
        canOpenExternal: true,
        technicalDetails: details,
      };
    }
    return {
      kind: 'unknown',
      title: 'Unable to open file',
      message: err.message || 'An unexpected error occurred while opening this file.',
      canUnlock: false,
      canRetry: true,
      canDownload: true,
      canOpenExternal: true,
      technicalDetails: details,
    };
  }

  const msg = err instanceof Error ? err.message : String(err || '');
  const details = redactTechnicalMessage(err instanceof Error ? `${err.name}: ${err.message}` : msg);
  if (/abort/i.test(msg)) {
    return {
      kind: 'aborted',
      title: 'Cancelled',
      message: 'File loading was cancelled.',
      canUnlock: false,
      canRetry: false,
      canDownload: false,
      canOpenExternal: false,
      technicalDetails: details,
    };
  }
  if (/password/i.test(msg)) {
    return {
      kind: 'invalid_password',
      title: 'Password required',
      message: msg || 'This document is password-protected.',
      canUnlock: false,
      canRetry: true,
      canDownload: true,
      canOpenExternal: true,
      technicalDetails: details,
    };
  }
  if (/is not a function|getOrInsertComputed|toHex|Failed to fetch dynamically imported module|Setting up fake worker failed|worker/i.test(msg)) {
    return {
      kind: 'viewer_compat',
      title: 'Viewer compatibility issue',
      message: 'The built-in renderer hit a runtime compatibility problem while decoding this file.',
      canUnlock: false,
      canRetry: true,
      canDownload: true,
      canOpenExternal: true,
      technicalDetails: details,
    };
  }
  return {
    kind: 'corrupted',
    title: 'Preview unavailable',
    message: msg || 'The file could not be rendered cleanly.',
    canUnlock: false,
    canRetry: true,
    canDownload: true,
    canOpenExternal: true,
    technicalDetails: details,
  };
}

export async function fetchProtectedFileBlob(
  url: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<Blob> {
  return await apiFetchBlob(url, options);
}

export async function fetchProtectedFileObjectUrl(
  url: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<string> {
  const blob = await fetchProtectedFileBlob(url, options);
  return createTrackedObjectUrl(blob);
}

export async function fetchProtectedFileText(
  url: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<string> {
  const res = await apiAuthorizedFetch(url, {
    method: 'GET',
    isFormData: true,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
  });
  return await res.text();
}

export async function fetchProtectedFileArrayBuffer(
  url: string,
  options?: { signal?: AbortSignal; headers?: Record<string, string>; timeoutMs?: number }
): Promise<ArrayBuffer> {
  const res = await apiAuthorizedFetch(url, {
    method: 'GET',
    isFormData: true,
    signal: options?.signal,
    headers: options?.headers,
    timeoutMs: options?.timeoutMs,
  });
  return await res.arrayBuffer();
}

export async function loadImageNaturalDimsAuthorized(
  src: string,
  signal?: AbortSignal
): Promise<{ w: number; h: number }> {
  let resolvedUrl = src;
  let trackedUrl: string | null = null;
  try {
    if (isProtectedApiUrl(src)) {
      trackedUrl = await fetchProtectedFileObjectUrl(src, { signal });
      resolvedUrl = trackedUrl;
    }
    return await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({
          w: Math.max(32, img.naturalWidth || 320),
          h: Math.max(32, img.naturalHeight || 220),
        });
      img.onerror = () => resolve({ w: 320, h: 220 });
      img.src = resolvedUrl;
    });
  } catch {
    return { w: 320, h: 220 };
  } finally {
    if (trackedUrl) revokeTrackedObjectUrl(trackedUrl);
  }
}

export interface ExternalOpenResult {
  opened: boolean;
  errorCode?: string;
  message?: string;
  notice?: string;
  displayName?: string;
}

export function canOpenFileExternally(): boolean {
  if (typeof window === 'undefined') return false;
  const desktop = (
    window as unknown as {
      procuratorDesktop?: { isDesktop?: boolean; openExternalFile?: unknown };
    }
  ).procuratorDesktop;
  return Boolean(desktop?.isDesktop && typeof desktop?.openExternalFile === 'function');
}

export async function openManagedFileExternally(fileId: string): Promise<ExternalOpenResult> {
  const desktop = (
    window as unknown as {
      procuratorDesktop?: {
        isDesktop?: boolean;
        openExternalFile?: (id: string, token: string | null) => Promise<ExternalOpenResult>;
      };
    }
  ).procuratorDesktop;

  if (!desktop?.isDesktop || typeof desktop.openExternalFile !== 'function') {
    return {
      opened: false,
      errorCode: 'DESKTOP_ONLY',
      message: 'Opening in the default OS application is available in the Procurator desktop app.',
    };
  }
  const appToken = getInMemoryAppToken();
  return await desktop.openExternalFile(fileId, appToken);
}

export interface SaveProtectedFileResult {
  saved: boolean;
  cancelled?: boolean;
  savedPath?: string;
  bytesWritten?: number;
}

export async function downloadProtectedFile(
  fileId: string,
  displayName: string
): Promise<SaveProtectedFileResult> {
  const desktop =
    typeof window !== 'undefined'
      ? (
          window as unknown as {
            procuratorDesktop?: {
              isDesktop?: boolean;
              saveFileAs?: (
                id: string,
                suggestedName: string,
                token: string | null
              ) => Promise<{
                saved: boolean;
                cancelled?: boolean;
                savedPath?: string;
                bytesWritten?: number;
                status?: number;
                errorCode?: string;
                message?: string;
              }>;
            };
          }
        ).procuratorDesktop
      : undefined;

  if (desktop?.isDesktop && typeof desktop.saveFileAs === 'function') {
    const res = await desktop.saveFileAs(fileId, displayName, getInMemoryAppToken());
    if (res.cancelled) {
      return { saved: false, cancelled: true };
    }
    if (!res.saved) {
      throw new ApiHttpError(
        res.status || (res.errorCode === 'APP_LOCKED' ? 423 : res.errorCode === 'VAULT_ISOLATION' ? 403 : 500),
        res.errorCode || 'SAVE_FAILED',
        res.message || 'Unable to save file copy.'
      );
    }
    return { saved: true, savedPath: res.savedPath, bytesWritten: res.bytesWritten };
  }

  await downloadAuthorizedFile(`/api/files/${encodeURIComponent(fileId)}/content?download=1`, displayName);
  return { saved: true };
}

export async function fetchStorageCapacity(signal?: AbortSignal): Promise<StorageCapacityInfo> {
  const res = await apiAuthorizedFetch('/api/files/storage-capacity', { method: 'GET', signal });
  return (await res.json()) as StorageCapacityInfo;
}

export async function fetchRecentOpenedDocuments(limit = 10, signal?: AbortSignal): Promise<RecentOpenedDocument[]> {
  const res = await apiAuthorizedFetch(`/api/reader/recent?limit=${limit}`, { method: 'GET', signal });
  return (await res.json()) as RecentOpenedDocument[];
}

export async function fetchFileReadingProgress(
  fileId: string,
  signal?: AbortSignal
): Promise<FileReadingProgress | null> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reading-progress`, {
    method: 'GET',
    signal,
  });
  return (await res.json()) as FileReadingProgress | null;
}

export async function saveFileReadingProgress(
  fileId: string,
  patch: Partial<Omit<FileReadingProgress, 'fileId' | 'lastOpenedAt' | 'updatedAt'>> & { touchOpenedAt?: boolean }
): Promise<FileReadingProgress> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reading-progress`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  return (await res.json()) as FileReadingProgress;
}

export async function fetchFileBookmarks(fileId: string, signal?: AbortSignal): Promise<FileBookmark[]> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/bookmarks`, {
    method: 'GET',
    signal,
  });
  return (await res.json()) as FileBookmark[];
}

export async function createFileBookmark(
  fileId: string,
  payload: {
    label: string;
    pageNumber?: number | null;
    slideNumber?: number | null;
    sheetName?: string | null;
    rowNumber?: number | null;
    scrollOffset?: number | null;
    excerpt?: string | null;
  }
): Promise<FileBookmark> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/bookmarks`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return (await res.json()) as FileBookmark;
}

export async function deleteFileBookmark(fileId: string, bookmarkId: string): Promise<void> {
  await apiAuthorizedFetch(
    `/api/files/${encodeURIComponent(fileId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
    { method: 'DELETE' }
  );
}

export async function fetchTextChunk(
  fileId: string,
  opts?: { offset?: number; length?: number; encoding?: string; signal?: AbortSignal }
): Promise<TextChunkResponse> {
  const params = new URLSearchParams();
  if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts?.length !== undefined) params.set('length', String(opts.length));
  if (opts?.encoding) params.set('encoding', opts.encoding);
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/text-chunk?${params.toString()}`, {
    method: 'GET',
    signal: opts?.signal,
  });
  return (await res.json()) as TextChunkResponse;
}

export async function searchTextFileRemote(
  fileId: string,
  query: string,
  signal?: AbortSignal
): Promise<TextSearchResponse> {
  const res = await apiAuthorizedFetch(
    `/api/files/${encodeURIComponent(fileId)}/text-search?q=${encodeURIComponent(query)}`,
    { method: 'GET', signal, timeoutMs: 60_000 }
  );
  return (await res.json()) as TextSearchResponse;
}

export async function fetchWordDocument(fileId: string, signal?: AbortSignal): Promise<WordDocumentPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/word`, {
    method: 'GET',
    signal,
    timeoutMs: 60_000,
  });
  return (await res.json()) as WordDocumentPayload;
}

export async function fetchSpreadsheetMeta(fileId: string, signal?: AbortSignal): Promise<SpreadsheetMetaPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/spreadsheet/meta`, {
    method: 'GET',
    signal,
    timeoutMs: 60_000,
  });
  return (await res.json()) as SpreadsheetMetaPayload;
}

export async function fetchSpreadsheetRows(
  fileId: string,
  opts: { sheet?: string; startRow: number; rowCount: number; startCol?: number; colCount?: number; signal?: AbortSignal }
): Promise<SpreadsheetRowsPayload> {
  const params = new URLSearchParams();
  if (opts.sheet) params.set('sheet', opts.sheet);
  params.set('startRow', String(opts.startRow));
  params.set('rowCount', String(opts.rowCount));
  if (opts.startCol !== undefined) params.set('startCol', String(opts.startCol));
  if (opts.colCount !== undefined) params.set('colCount', String(opts.colCount));
  const res = await apiAuthorizedFetch(
    `/api/files/${encodeURIComponent(fileId)}/reader/spreadsheet/rows?${params.toString()}`,
    { method: 'GET', signal: opts.signal, timeoutMs: 60_000 }
  );
  return (await res.json()) as SpreadsheetRowsPayload;
}

export async function searchSpreadsheetRemote(
  fileId: string,
  query: string,
  sheet?: string,
  signal?: AbortSignal
): Promise<SpreadsheetSearchPayload> {
  const params = new URLSearchParams({ q: query });
  if (sheet) params.set('sheet', sheet);
  const res = await apiAuthorizedFetch(
    `/api/files/${encodeURIComponent(fileId)}/reader/spreadsheet/search?${params.toString()}`,
    { method: 'GET', signal, timeoutMs: 60_000 }
  );
  return (await res.json()) as SpreadsheetSearchPayload;
}

export async function fetchSlidesMeta(fileId: string, signal?: AbortSignal): Promise<SlidesMetaPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/slides/meta`, {
    method: 'GET',
    signal,
    timeoutMs: 60_000,
  });
  return (await res.json()) as SlidesMetaPayload;
}

export async function fetchSlideDetail(
  fileId: string,
  index: number,
  signal?: AbortSignal
): Promise<SlideDetailPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/slides/${index}`, {
    method: 'GET',
    signal,
    timeoutMs: 30_000,
  });
  return (await res.json()) as SlideDetailPayload;
}

export async function fetchPresentationCapabilities(
  refresh = false,
  signal?: AbortSignal
): Promise<PresentationCapabilitiesPayload> {
  const res = await apiAuthorizedFetch(
    `/api/reader/presentation/capabilities${refresh ? '?refresh=1' : ''}`,
    { method: 'GET', signal, timeoutMs: 15_000 }
  );
  return (await res.json()) as PresentationCapabilitiesPayload;
}

export async function clearPresentationPreviewCache(): Promise<{
  ok: boolean;
  deletedFiles: number;
  freedBytes: number;
  cache: PreviewCacheStatsPayload;
}> {
  const res = await apiAuthorizedFetch('/api/reader/preview-cache', {
    method: 'DELETE',
    timeoutMs: 15_000,
  });
  return (await res.json()) as {
    ok: boolean;
    deletedFiles: number;
    freedBytes: number;
    cache: PreviewCacheStatsPayload;
  };
}

export async function searchPresentationRemote(
  fileId: string,
  query: string,
  signal?: AbortSignal
): Promise<PresentationSearchPayload> {
  const res = await apiAuthorizedFetch(
    `/api/files/${encodeURIComponent(fileId)}/reader/slides/search?q=${encodeURIComponent(query)}`,
    { method: 'GET', signal, timeoutMs: 60_000 }
  );
  return (await res.json()) as PresentationSearchPayload;
}

export async function tryFetchPresentationPdf(
  fileId: string,
  signal?: AbortSignal
): Promise<
  | { available: true; data: Uint8Array; cacheHit: boolean }
  | { available: false; code: string; message: string; details?: string }
> {
  try {
    const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/slides/pdf`, {
      method: 'GET',
      isFormData: true,
      signal,
      timeoutMs: 65_000,
    });
    const cacheHit = res.headers.get('X-Procurator-Cache-Hit') === '1';
    const buf = await res.arrayBuffer();
    return { available: true, data: new Uint8Array(buf), cacheHit };
  } catch (err) {
    if (err instanceof ApiHttpError) {
      // Lock / Auth errors must propagate cleanly rather than silently downgrading
      if (
        err.status === 423 ||
        err.status === 401 ||
        err.status === 403 ||
        err.status === 404 ||
        err.code === 'ABORTED' ||
        err.status === 499
      ) {
        throw err;
      }
      return {
        available: false,
        code: err.code || 'CONVERSION_FAILED',
        message: err.message || 'Conversion engine unavailable.',
      };
    }
    throw err;
  }
}

export async function fetchSandboxedHtml(fileId: string, signal?: AbortSignal): Promise<SandboxedHtmlPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/html`, {
    method: 'GET',
    signal,
    timeoutMs: 30_000,
  });
  return (await res.json()) as SandboxedHtmlPayload;
}

export async function fetchFileInspectionMeta(fileId: string, signal?: AbortSignal): Promise<FileInspectionMeta> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/meta`, {
    method: 'GET',
    signal,
    timeoutMs: 15_000,
  });
  return (await res.json()) as FileInspectionMeta;
}

export async function fetchSanitizedSvg(fileId: string, signal?: AbortSignal): Promise<SanitizedSvgPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/svg`, {
    method: 'GET',
    signal,
    timeoutMs: 30_000,
  });
  return (await res.json()) as SanitizedSvgPayload;
}

export async function fetchEpubMeta(fileId: string, signal?: AbortSignal): Promise<EpubMetaPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/epub/meta`, {
    method: 'GET',
    signal,
    timeoutMs: 60_000,
  });
  return (await res.json()) as EpubMetaPayload;
}

export async function fetchEpubChapter(
  fileId: string,
  index: number,
  signal?: AbortSignal
): Promise<EpubChapterPayload> {
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/epub/chapter/${index}`, {
    method: 'GET',
    signal,
    timeoutMs: 30_000,
  });
  return (await res.json()) as EpubChapterPayload;
}

export async function fetchHexChunk(
  fileId: string,
  opts?: { offset?: number; length?: number; signal?: AbortSignal }
): Promise<HexChunkPayload> {
  const params = new URLSearchParams();
  if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts?.length !== undefined) params.set('length', String(opts.length));
  const res = await apiAuthorizedFetch(`/api/files/${encodeURIComponent(fileId)}/reader/hex?${params.toString()}`, {
    method: 'GET',
    signal: opts?.signal,
    timeoutMs: 20_000,
  });
  return (await res.json()) as HexChunkPayload;
}

export function buildReaderAssetUrl(fileId: string, assetKey: string): string {
  const encodedPath = assetKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/api/files/${encodeURIComponent(fileId)}/reader/asset/${encodedPath}`;
}

