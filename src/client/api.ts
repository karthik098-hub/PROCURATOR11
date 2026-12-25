// Strictly in-memory session tokens (NEVER stored in localStorage, sessionStorage, or cookies)
let inMemoryAppToken: string | null = null;
let inMemoryVaultToken: string | null = null;

type LockSignalListener = (kind: 'app' | 'vault') => void;
const lockListeners = new Set<LockSignalListener>();

export function setInMemoryAppToken(token: string | null): void {
  inMemoryAppToken = token && token.trim() ? token.trim() : null;
}

export function getInMemoryAppToken(): string | null {
  return inMemoryAppToken;
}

export function setInMemoryVaultToken(token: string | null): void {
  inMemoryVaultToken = token && token.trim() ? token.trim() : null;
}

export function getInMemoryVaultToken(): string | null {
  return inMemoryVaultToken;
}

export function subscribeLockSignals(listener: LockSignalListener): () => void {
  lockListeners.add(listener);
  return () => {
    lockListeners.delete(listener);
  };
}

export class ApiHttpError extends Error {
  public status: number;
  public code?: string;
  public payload?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, payload?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function buildAuthorizedHeaders(extra?: Record<string, string>, isFormData = false): Record<string, string> {
  const headers: Record<string, string> = isFormData ? {} : { 'Content-Type': 'application/json' };
  if (inMemoryAppToken) {
    headers['X-Procurator-App-Token'] = inMemoryAppToken;
  }
  if (inMemoryVaultToken) {
    headers['X-Procurator-Vault-Token'] = inMemoryVaultToken;
  }
  return { ...headers, ...(extra || {}) };
}

function inferLockKindFromUrl(url: string): 'app' | 'vault' {
  return url.includes('/api/vault') ? 'vault' : 'app';
}

export async function parseErrorResponseAndNotifyLock(res: Response, url: string): Promise<ApiHttpError> {
  let errMsg = `Request failed (${res.status})`;
  let code: string | undefined;
  let payload: Record<string, unknown> | undefined;

  try {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as Record<string, unknown>;
      payload = data;
      if (typeof data.error === 'string') code = data.error;
      if (typeof data.message === 'string') errMsg = data.message;
      else if (typeof data.error === 'string') errMsg = data.error;
    } else {
      const text = await res.text();
      if (text && text.trim().startsWith('{')) {
        const data = JSON.parse(text) as Record<string, unknown>;
        payload = data;
        if (typeof data.error === 'string') code = data.error;
        if (typeof data.message === 'string') errMsg = data.message;
        else if (typeof data.error === 'string') errMsg = data.error;
      }
    }
  } catch {
    // ignore body parse failure and preserve HTTP status code
  }

  if (res.status === 423) {
    const lockKind =
      code === 'VAULT_LOCKED' ? 'vault' : code === 'APP_LOCKED' ? 'app' : inferLockKindFromUrl(url);
    if (lockKind === 'app') {
      inMemoryAppToken = null;
      inMemoryVaultToken = null;
      lockListeners.forEach((fn) => fn('app'));
      if (!code) code = 'APP_LOCKED';
      if (errMsg === `Request failed (423)`) {
        errMsg = 'Application is locked. Verify your PIN to access workspace data.';
      }
    } else {
      inMemoryVaultToken = null;
      lockListeners.forEach((fn) => fn('vault'));
      if (!code) code = 'VAULT_LOCKED';
      if (errMsg === `Request failed (423)`) {
        errMsg = 'Safe Notes Vault is locked.';
      }
    }
  } else if (res.status === 401 && (code === 'SESSION_EXPIRED' || code === 'INVALID_TOKEN' || code === 'UNAUTHORIZED')) {
    if (!url.includes('/api/vault')) {
      inMemoryAppToken = null;
      inMemoryVaultToken = null;
      lockListeners.forEach((fn) => fn('app'));
    }
  }

  return new ApiHttpError(res.status, errMsg, code, payload);
}

export async function apiAuthorizedFetch(
  url: string,
  options?: RequestInit & { timeoutMs?: number; isFormData?: boolean }
): Promise<Response> {
  const isFormData = options?.isFormData ?? options?.body instanceof FormData;
  const headers = buildAuthorizedHeaders(
    options?.headers as Record<string, string> | undefined,
    isFormData
  );
  const timeoutMs = options?.timeoutMs;

  let timeoutController: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const externalSignal = options?.signal;
  let effectiveSignal: AbortSignal | undefined = externalSignal ?? undefined;
  let abortForwarder: (() => void) | null = null;

  if (typeof timeoutMs === 'number' && timeoutMs > 0) {
    timeoutController = new AbortController();
    effectiveSignal = timeoutController.signal;
    if (externalSignal) {
      if (externalSignal.aborted) {
        timeoutController.abort();
      } else {
        abortForwarder = () => timeoutController?.abort();
        externalSignal.addEventListener('abort', abortForwarder, { once: true });
      }
    }
    timer = setTimeout(() => {
      if (!externalSignal?.aborted) {
        timedOut = true;
      }
      timeoutController?.abort();
    }, timeoutMs);
  }

  const fetchInit: RequestInit = {
    ...options,
    headers,
    signal: effectiveSignal,
  };

  let res: Response;
  try {
    res = await fetch(url, fetchInit);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (timedOut && timeoutMs) {
        throw new ApiHttpError(408, `Request to ${url} timed out after ${timeoutMs}ms`, 'REQUEST_TIMEOUT');
      }
      throw new ApiHttpError(499, 'Request cancelled.', 'ABORTED');
    }
    throw new ApiHttpError(0, err instanceof Error ? err.message : 'Network error.', 'NETWORK_ERROR');
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal && abortForwarder) {
      externalSignal.removeEventListener('abort', abortForwarder);
    }
  }

  if (!res.ok) {
    throw await parseErrorResponseAndNotifyLock(res, url);
  }
  return res;
}

export async function apiRequest<T>(
  url: string,
  options?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const res = await apiAuthorizedFetch(url, options);
  return (await res.json()) as T;
}

export async function apiFetchBlob(
  url: string,
  options?: { signal?: AbortSignal; headers?: Record<string, string>; timeoutMs?: number }
): Promise<Blob> {
  const res = await apiAuthorizedFetch(url, {
    method: 'GET',
    isFormData: true,
    signal: options?.signal,
    headers: options?.headers,
    timeoutMs: options?.timeoutMs,
  });
  return await res.blob();
}

export const api = {
  get: <T>(url: string, options?: number | { timeoutMs?: number; signal?: AbortSignal }) =>
    apiRequest<T>(url, typeof options === 'number' ? { timeoutMs: options } : options),
  post: <T>(url: string, body?: unknown, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    apiRequest<T>(url, {
      method: 'POST',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
  put: <T>(url: string, body?: unknown, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    apiRequest<T>(url, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
  patch: <T>(url: string, body?: unknown, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    apiRequest<T>(url, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
  del: <T>(url: string, body?: unknown, options?: { timeoutMs?: number; signal?: AbortSignal }) =>
    apiRequest<T>(url, {
      method: 'DELETE',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
    }),
  blob: (url: string, options?: { signal?: AbortSignal; headers?: Record<string, string>; timeoutMs?: number }) =>
    apiFetchBlob(url, options),
};

export async function downloadAuthorizedFile(
  url: string,
  fallbackFilename: string,
  signal?: AbortSignal
): Promise<void> {
  const res = await apiAuthorizedFetch(url, { method: 'GET', isFormData: true, signal });
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
}

export async function downloadPostAuthorizedFile(
  url: string,
  body: unknown,
  fallbackFilename: string,
  signal?: AbortSignal
): Promise<void> {
  const res = await apiAuthorizedFetch(url, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
}

export interface XhrUploadHandle<T> {
  promise: Promise<T>;
  abort: () => void;
}

export function uploadFormWithProgress<T>(
  url: string,
  formData: FormData,
  onProgress?: (loaded: number, total: number) => void
): XhrUploadHandle<T> {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open('POST', url, true);
    const headers = buildAuthorizedHeaders(undefined, true);
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          onProgress(ev.loaded, ev.total);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new ApiHttpError(xhr.status, 'Invalid server JSON response'));
        }
        return;
      }
      let msg = `Request failed (${xhr.status})`;
      let code: string | undefined;
      let payload: Record<string, unknown> | undefined;
      try {
        const parsed = JSON.parse(xhr.responseText) as Record<string, unknown>;
        payload = parsed;
        if (typeof parsed.error === 'string') code = parsed.error;
        if (typeof parsed.message === 'string') msg = parsed.message;
      } catch {
        // ignore
      }
      if (xhr.status === 423) {
        const lockKind = code === 'VAULT_LOCKED' ? 'vault' : code === 'APP_LOCKED' ? 'app' : inferLockKindFromUrl(url);
        if (lockKind === 'app') {
          inMemoryAppToken = null;
          inMemoryVaultToken = null;
          lockListeners.forEach((fn) => fn('app'));
        } else {
          inMemoryVaultToken = null;
          lockListeners.forEach((fn) => fn('vault'));
        }
      }
      reject(new ApiHttpError(xhr.status, msg, code, payload));
    };

    xhr.onerror = () => {
      reject(new ApiHttpError(0, 'Network error while uploading files.', 'NETWORK_ERROR'));
    };
    xhr.onabort = () => {
      reject(new ApiHttpError(499, 'Upload cancelled.', 'ABORTED'));
    };

    xhr.send(formData);
  });

  return {
    promise,
    abort: () => xhr.abort(),
  };
}

export interface ChunkedUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
  phase: 'init' | 'uploading' | 'finalizing';
}

export interface ChunkedUploadParams {
  file: File;
  ownerType: string;
  ownerId: string;
  category: string;
  folderId?: string | null;
  relativePath?: string;
  conflictPolicy?: 'keep_both' | 'replace' | 'skip' | 'rename';
  newName?: string;
  chunkSize?: number;
  onProgress?: (p: ChunkedUploadProgress) => void;
}

export interface ChunkedUploadHandle<T> {
  promise: Promise<T>;
  abort: () => void;
}

/**
 * Streams large files (up to 2 GB) in bounded 4 MB chunks using authenticated
 * resumable sessions, with real-time throughput measurement and automatic cleanup on cancel.
 */
export function uploadFileChunkedResumable<T>(params: ChunkedUploadParams): ChunkedUploadHandle<T> {
  const controller = new AbortController();
  let activeSessionId: string | null = null;
  let aborted = false;

  const abort = () => {
    aborted = true;
    controller.abort();
    if (activeSessionId) {
      const sid = activeSessionId;
      activeSessionId = null;
      void apiAuthorizedFetch(`/api/files/upload/${encodeURIComponent(sid)}`, {
        method: 'DELETE',
        isFormData: true,
      }).catch(() => {});
    }
  };

  const promise = (async (): Promise<T> => {
    const {
      file,
      ownerType,
      ownerId,
      category,
      folderId = null,
      relativePath = '',
      conflictPolicy = 'keep_both',
      newName,
      onProgress,
    } = params;

    onProgress?.({
      loadedBytes: 0,
      totalBytes: file.size,
      percent: 0,
      bytesPerSecond: 0,
      phase: 'init',
    });

    const initRes = await apiAuthorizedFetch('/api/files/upload/init', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        ownerType,
        ownerId,
        category,
        folderId,
        relativePath,
        displayName: file.name,
        mimeType: file.type || 'application/octet-stream',
        totalBytes: file.size,
        chunkSize: params.chunkSize || 4 * 1024 * 1024,
        conflictPolicy,
      }),
    });
    const initData = (await initRes.json()) as {
      sessionId: string;
      chunkSize: number;
      receivedBytes: number;
      totalBytes: number;
    };
    activeSessionId = initData.sessionId;
    const chunkSize = Math.max(256 * 1024, initData.chunkSize || 4 * 1024 * 1024);

    let offset = initData.receivedBytes || 0;
    const startedAt = Date.now();

    while (offset < file.size) {
      if (aborted || controller.signal.aborted) {
        throw new ApiHttpError(499, 'Upload cancelled.', 'ABORTED');
      }

      const end = Math.min(file.size, offset + chunkSize);
      const slice = file.slice(offset, end);

      let attempt = 0;
      let chunkUploaded = false;
      while (!chunkUploaded) {
        try {
          const chunkRes = await apiAuthorizedFetch(
            `/api/files/upload/${encodeURIComponent(activeSessionId)}/chunk?offset=${offset}`,
            {
              method: 'PUT',
              isFormData: true,
              signal: controller.signal,
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Chunk-Offset': String(offset),
              },
              body: slice,
              timeoutMs: 120_000,
            }
          );
          const chunkJson = (await chunkRes.json()) as { receivedBytes: number };
          offset = chunkJson.receivedBytes;
          chunkUploaded = true;
        } catch (err) {
          if (aborted || controller.signal.aborted) {
            throw new ApiHttpError(499, 'Upload cancelled.', 'ABORTED');
          }
          // Stop immediately on auth/lock/storage/size errors
          if (err instanceof ApiHttpError && [401, 403, 413, 423, 507].includes(err.status)) {
            throw err;
          }
          // Sync offset on 409 mismatch
          if (err instanceof ApiHttpError && err.status === 409 && typeof err.payload?.expectedOffset === 'number') {
            offset = err.payload.expectedOffset;
            chunkUploaded = true;
            break;
          }
          attempt += 1;
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }

      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      onProgress?.({
        loadedBytes: offset,
        totalBytes: file.size,
        percent: file.size > 0 ? Math.min(99, Math.round((offset / file.size) * 100)) : 100,
        bytesPerSecond: Math.round(offset / elapsedSec),
        phase: 'uploading',
      });
    }

    onProgress?.({
      loadedBytes: file.size,
      totalBytes: file.size,
      percent: 99,
      bytesPerSecond: 0,
      phase: 'finalizing',
    });

    const completeRes = await apiAuthorizedFetch(
      `/api/files/upload/${encodeURIComponent(activeSessionId)}/complete`,
      {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ conflictPolicy, newName }),
        timeoutMs: 180_000,
      }
    );
    activeSessionId = null;
    const created = (await completeRes.json()) as T;
    onProgress?.({
      loadedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
      bytesPerSecond: 0,
      phase: 'finalizing',
    });
    return created;
  })();

  return { promise, abort };
}


