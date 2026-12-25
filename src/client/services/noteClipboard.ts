import { sanitizeHtmlSafe } from '../../shared/domainLogic';
import { inspectImageBinary, sha256HexBytes } from '../../shared/imageValidation';
import {
  dehydrateNoteHtmlImages,
  type PasteDebugSummary,
  type PasteImageSlot,
  type SlotResolution,
} from '../../shared/chatgptPasteEngine';
import { normalizeImageCrop } from '../../shared/noteLayout';
import type { NoteImageCrop } from '../../shared/types';
import {
  ApiHttpError,
  apiRequest,
  getInMemoryAppToken,
  subscribeLockSignals,
} from '../api';
import {
  extractManagedFileIdFromUrl,
  fetchProtectedFileObjectUrl,
  revokeTrackedObjectUrl,
} from './authenticatedFiles';

export interface NoteUploadedImageResponse {
  id: string;
  url: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  checksum?: string;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface CopyImageResult {
  ok: boolean;
  errorCode?: string;
  message?: string;
  canSave?: boolean;
}

interface DesktopClipboardBridge {
  isDesktop?: boolean;
  writeClipboardImage?: (payload: {
    fileId: string;
    appToken?: string | null;
    crop?: NoteImageCrop | null;
  }) => Promise<{ ok: boolean; width?: number; height?: number; errorCode?: string; message?: string }>;
}

// Tracked in-memory object URL cache per fileId so editor re-renders keep live authorized URLs cleanly.
const hydratedFileUrlCache = new Map<string, string>();
const inFlightHydrations = new Map<string, Promise<string>>();

export function clearNoteImageHydrationCache(): void {
  const urls = Array.from(hydratedFileUrlCache.values());
  hydratedFileUrlCache.clear();
  inFlightHydrations.clear();
  for (const url of urls) {
    revokeTrackedObjectUrl(url);
  }
}

subscribeLockSignals((kind) => {
  if (kind === 'app') {
    clearNoteImageHydrationCache();
  }
});

/**
 * Normalizes editor DOM HTML back to canonical persisted form:
 * strips temporary blob: URLs on managed inline images, strips transient selection classes
 * and incomplete slot markers, and runs final HTML sanitization.
 */
export function readDehydratedCleanHtml(el: HTMLElement | null | undefined): string {
  if (!el) return '';
  return sanitizeHtmlSafe(dehydrateNoteHtmlImages(el.innerHTML));
}

export async function getOrFetchHydratedFileUrl(
  fileId: string,
  signal?: AbortSignal
): Promise<string> {
  const cleanId = fileId.trim();
  const cached = hydratedFileUrlCache.get(cleanId);
  if (cached) return cached;

  const existingPromise = inFlightHydrations.get(cleanId);
  if (existingPromise) return existingPromise;

  const promise = fetchProtectedFileObjectUrl(`/api/files/${encodeURIComponent(cleanId)}/content`, { signal })
    .then((blobUrl) => {
      hydratedFileUrlCache.set(cleanId, blobUrl);
      return blobUrl;
    })
    .finally(() => {
      inFlightHydrations.delete(cleanId);
    });

  inFlightHydrations.set(cleanId, promise);
  return promise;
}

/**
 * Hydrates `<img data-pr-file-id="...">` inside a mounted DOM container with authorized in-memory blob URLs
 * without mutating draft state or breaking undo/save dirty detection.
 */
export async function hydrateProtectedImagesInContainer(
  container: HTMLElement | null,
  signal?: AbortSignal
): Promise<void> {
  if (!container) return;
  const imgs = Array.from(container.querySelectorAll('img'));
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map(async (img) => {
      const attrId = (img.getAttribute('data-pr-file-id') || '').trim();
      const rawSrc = (img.getAttribute('src') || '').trim();
      const fileId = attrId || extractManagedFileIdFromUrl(rawSrc) || '';
      if (!fileId) return;

      img.classList.add('pr-note-inline-img');
      if (!attrId) img.setAttribute('data-pr-file-id', fileId);

      const currentLiveSrc = img.getAttribute('src') || '';
      const cachedUrl = hydratedFileUrlCache.get(fileId);
      if (cachedUrl) {
        if (currentLiveSrc !== cachedUrl) {
          img.src = cachedUrl;
        }
        return;
      }

      try {
        const blobUrl = await getOrFetchHydratedFileUrl(fileId, signal);
        if (signal?.aborted || !img.isConnected) return;
        if (img.getAttribute('src') !== blobUrl) {
          img.src = blobUrl;
        }
      } catch {
        // Leave canonical reference untouched when locked or unavailable
      }
    })
  );
}

export interface PreparedImageFile {
  file: File;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  byteLength: number;
}

export interface SnapshottedClipboardFile {
  file: File;
  bytesPromise: Promise<Uint8Array>;
}

/**
 * Synchronously captures clipboard DataTransfer items/files and kicks off ArrayBuffer reads
 * BEFORE any async boundary so Edge/Windows clipboard DataTransfer payloads never expire mid-await.
 */
export function snapshotClipboardDataSync(dt: DataTransfer | null | undefined): {
  types: string[];
  html: string;
  text: string;
  files: File[];
  fileBytePromises: Map<File, Promise<Uint8Array>>;
} {
  if (!dt) {
    return { types: [], html: '', text: '', files: [], fileBytePromises: new Map() };
  }
  const types = Array.from(dt.types || []);
  const html = dt.getData('text/html') || '';
  const text = dt.getData('text/plain') || '';
  const files: File[] = [];
  const fileBytePromises = new Map<File, Promise<Uint8Array>>();
  const seen = new Set<string>();

  const registerFile = (f: File | null | undefined) => {
    if (!f) return;
    const key = `${f.name}:${f.size}:${f.type}:${f.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(f);
    // Start reading bytes immediately while the clipboard handle is live
    fileBytePromises.set(
      f,
      f.arrayBuffer().then((buf) => new Uint8Array(buf))
    );
  };

  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        registerFile(item.getAsFile());
      }
    }
  }
  if (dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      registerFile(f);
    }
  }

  return { types, html, text, files, fileBytePromises };
}

/**
 * Unified local image inspector:
 * - Reads actual bytes (handles clipboard blobs with missing filename or missing/generic MIME)
 * - Sniffs real magic bytes & dimensions (PNG, JPEG, WebP, GIF, BMP; blocks SVG/HTML/corrupt)
 * - Verifies browser decode cleanly and revokes any transient preview URLs
 * - Returns a normalized File with verified MIME type and safe filename
 */
export async function prepareValidatedImageFile(
  inputFile: File,
  preloadedBytesPromise?: Promise<Uint8Array>
): Promise<PreparedImageFile> {
  const bytes = preloadedBytesPromise
    ? await preloadedBytesPromise
    : new Uint8Array(await inputFile.arrayBuffer());

  if (bytes.byteLength === 0) {
    throw new Error('The selected or pasted image is empty (0 bytes).');
  }

  // Pass undefined for declaredMime so files/screenshots with missing or generic MIME are sniffed by actual magic bytes
  const inspected = inspectImageBinary(bytes, undefined);
  if (!inspected.ok) {
    throw new Error(inspected.message || 'Unsupported or corrupted image file.');
  }

  const decoded = await verifyBrowserDecodableImage(bytes, inspected.mimeType);
  if (!decoded.ok) {
    throw new Error(decoded.message);
  }

  const rawName = (inputFile.name || '').trim();
  const baseStem = rawName
    .replace(/\.[^./\\]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const finalName = `${baseStem || `image-${Date.now()}`}${inspected.extension}`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const normalizedFile = new File([copy], finalName, { type: inspected.mimeType });

  return {
    file: normalizedFile,
    mimeType: inspected.mimeType,
    naturalWidth: decoded.width || inspected.width,
    naturalHeight: decoded.height || inspected.height,
    byteLength: bytes.byteLength,
  };
}

function validateUploadedImageResponseShape(data: unknown): NoteUploadedImageResponse {
  if (!data || typeof data !== 'object') {
    throw new Error('Image upload returned an invalid response payload.');
  }
  const obj = data as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw new Error('Image upload response is missing a valid attachment ID.');
  }
  return {
    id,
    url: typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : `/api/files/${id}/content`,
    displayName: typeof obj.displayName === 'string' && obj.displayName.trim() ? obj.displayName.trim() : 'image',
    mimeType: typeof obj.mimeType === 'string' && obj.mimeType.trim() ? obj.mimeType.trim() : 'image/png',
    sizeBytes: Number(obj.sizeBytes) || 0,
    checksum: typeof obj.checksum === 'string' ? obj.checksum : undefined,
    naturalWidth: Number(obj.naturalWidth) > 0 ? Number(obj.naturalWidth) : undefined,
    naturalHeight: Number(obj.naturalHeight) > 0 ? Number(obj.naturalHeight) : undefined,
  };
}

export async function uploadSingleNoteImageFile(
  noteId: string,
  file: File,
  signal?: AbortSignal,
  preloadedBytesPromise?: Promise<Uint8Array>
): Promise<NoteUploadedImageResponse> {
  const prepared = await prepareValidatedImageFile(file, preloadedBytesPromise);
  if (signal?.aborted) {
    throw new ApiHttpError(0, 'Image upload cancelled.', 'ABORTED');
  }
  const fd = new FormData();
  fd.append('file', prepared.file);
  const raw = await apiRequest<NoteUploadedImageResponse>(
    `/api/notes/${encodeURIComponent(noteId)}/images`,
    {
      method: 'POST',
      body: fd,
      signal,
    }
  );
  const validated = validateUploadedImageResponseShape(raw);
  return {
    ...validated,
    naturalWidth: validated.naturalWidth || prepared.naturalWidth,
    naturalHeight: validated.naturalHeight || prepared.naturalHeight,
  };
}

/**
 * Explicitly imports a remote http(s) image URL into durable local note storage on user request.
 * Never invoked automatically during paste.
 */
export async function importRemoteNoteImageByUrl(
  noteId: string,
  remoteUrl: string,
  signal?: AbortSignal
): Promise<NoteUploadedImageResponse> {
  const raw = await apiRequest<NoteUploadedImageResponse>(
    `/api/notes/${encodeURIComponent(noteId)}/images/import-url`,
    {
      method: 'POST',
      body: JSON.stringify({ url: remoteUrl }),
      signal,
    }
  );
  return validateUploadedImageResponseShape(raw);
}

async function verifyBrowserDecodableImage(
  bytes: Uint8Array,
  mimeType: string
): Promise<{ ok: true; width?: number; height?: number } | { ok: false; message: string }> {
  if (typeof window === 'undefined') return { ok: true };
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });

  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      const width = bmp.width;
      const height = bmp.height;
      bmp.close?.();
      if (width <= 0 || height <= 0) {
        return { ok: false, message: 'Decoded image has zero dimensions.' };
      }
      return { ok: true, width, height };
    } catch {
      return { ok: false, message: 'Browser failed to decode clipboard image bytes.' };
    }
  }

  return await new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 0;
      const h = img.naturalHeight || 0;
      URL.revokeObjectURL(url);
      if (w <= 0 || h <= 0) {
        resolve({ ok: false, message: 'Decoded image has zero dimensions.' });
      } else {
        resolve({ ok: true, width: w, height: h });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ ok: false, message: 'Browser failed to decode clipboard image bytes.' });
    };
    img.src = url;
  });
}

/**
 * Uploads extracted paste image slots with bounded concurrency (default 3),
 * same-paste SHA-256 deduplication, AbortSignal cancellation support, and strict slot isolation.
 */
export async function uploadNotePasteImages(params: {
  noteId: string;
  slots: PasteImageSlot[];
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
}): Promise<{
  resolutions: Record<string, SlotResolution>;
  importedCount: number;
  failedSlots: PasteImageSlot[];
  cancelled: boolean;
}> {
  const { noteId, slots, concurrency = 3, signal, onProgress } = params;
  const resolutions: Record<string, SlotResolution> = {};
  const failedSlots: PasteImageSlot[] = [];

  // Map non-ready slots immediately
  const readySlots: PasteImageSlot[] = [];
  for (const slot of slots) {
    if (slot.status !== 'ready' || !slot.bytes || !slot.mimeType) {
      resolutions[slot.slotId] = {
        kind: 'placeholder',
        slotId: slot.slotId,
        alt: slot.alt,
        reasonCode: slot.errorCode || 'INVALID_IMAGE',
        message: slot.errorMessage || 'Image could not be imported automatically.',
        retryable: false,
        remoteUrl: slot.remoteUrl,
      };
      failedSlots.push(slot);
    } else {
      readySlots.push(slot);
    }
  }

  const total = readySlots.length;
  let completed = 0;
  let importedCount = 0;
  onProgress?.(0, total);

  if (readySlots.length === 0) {
    return { resolutions, importedCount: 0, failedSlots, cancelled: Boolean(signal?.aborted) };
  }

  // Within the same paste batch only: deduplicate identical byte payloads cleanly
  const sameBatchUploadBySha = new Map<string, Promise<NoteUploadedImageResponse>>();
  let cursor = 0;

  const processOne = async (slot: PasteImageSlot) => {
    if (signal?.aborted) return;

    try {
      const bytes = slot.bytes!;
      const mimeType = slot.mimeType!;
      const decodedCheck = await verifyBrowserDecodableImage(bytes, mimeType);
      if (signal?.aborted) return;
      if (!decodedCheck.ok) {
        resolutions[slot.slotId] = {
          kind: 'placeholder',
          slotId: slot.slotId,
          alt: slot.alt,
          reasonCode: 'CORRUPT_IMAGE',
          message: decodedCheck.message,
          retryable: false,
        };
        failedSlots.push({ ...slot, status: 'invalid', errorCode: 'CORRUPT_IMAGE', errorMessage: decodedCheck.message });
        return;
      }

      const hash = await sha256HexBytes(bytes);
      if (signal?.aborted) return;

      let uploadPromise = sameBatchUploadBySha.get(hash);
      if (!uploadPromise) {
        const ext = slot.extension || '.png';
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const baseLabel = (slot.alt || `pasted-image-${slot.index + 1}`)
          .replace(/[^a-zA-Z0-9._-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || `pasted-image-${slot.index + 1}`;
        const fileName = baseLabel.toLowerCase().endsWith(ext) ? baseLabel : `${baseLabel}${ext}`;
        const file = new File([copy], fileName, { type: mimeType });
        uploadPromise = uploadSingleNoteImageFile(noteId, file, signal);
        sameBatchUploadBySha.set(hash, uploadPromise);
        // Clear memo if that upload fails so retries aren't stuck with rejected promise
        uploadPromise.catch(() => {
          if (sameBatchUploadBySha.get(hash) === uploadPromise) {
            sameBatchUploadBySha.delete(hash);
          }
        });
      }

      const uploaded = await uploadPromise;
      if (signal?.aborted) return;

      importedCount += 1;
      resolutions[slot.slotId] = {
        kind: 'uploaded',
        fileId: uploaded.id,
        url: uploaded.url || `/api/files/${uploaded.id}/content`,
        naturalWidth: uploaded.naturalWidth || decodedCheck.width || slot.naturalWidth || 320,
        naturalHeight: uploaded.naturalHeight || decodedCheck.height || slot.naturalHeight || 220,
        displayWidth: slot.displayWidth,
        alt: slot.alt,
      };
    } catch (err) {
      if (signal?.aborted || (err instanceof ApiHttpError && err.code === 'ABORTED')) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Failed to upload pasted image.';
      const code = err instanceof ApiHttpError && err.code ? err.code : 'UPLOAD_FAILED';
      resolutions[slot.slotId] = {
        kind: 'placeholder',
        slotId: slot.slotId,
        alt: slot.alt,
        reasonCode: code,
        message: msg,
        retryable: code !== 'UNSUPPORTED_IMAGE' && code !== 'CORRUPT_IMAGE' && code !== 'MIME_MISMATCH',
      };
      failedSlots.push({
        ...slot,
        status: 'invalid',
        errorCode: code,
        errorMessage: msg,
      });
    } finally {
      if (!signal?.aborted) {
        completed += 1;
        onProgress?.(completed, total);
      }
    }
  };

  const workerCount = Math.max(1, Math.min(concurrency, readySlots.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!signal?.aborted) {
        const nextIdx = cursor++;
        if (nextIdx >= readySlots.length) break;
        await processOne(readySlots[nextIdx]);
      }
    })
  );

  return {
    resolutions,
    importedCount,
    failedSlots,
    cancelled: Boolean(signal?.aborted),
  };
}

/**
 * Copies an image at full natural pixel resolution (or non-destructive cropped region)
 * as high-fidelity PNG onto the system clipboard.
 * Never falls back to copying URLs or base64 strings as plain text.
 */
export async function copyNoteImageToClipboard(opts: {
  fileId?: string | null;
  fallbackSrc?: string | null;
  crop?: NoteImageCrop | null;
  preserveOriginal?: boolean;
}): Promise<CopyImageResult> {
  const { fileId, fallbackSrc, crop, preserveOriginal = false } = opts;
  const resolvedSrc = fileId ? `/api/files/${encodeURIComponent(fileId)}/content` : (fallbackSrc || '').trim();
  const effectiveCrop = preserveOriginal ? null : normalizeImageCrop(crop);

  if (!resolvedSrc && !fileId) {
    return {
      ok: false,
      errorCode: 'MISSING_IMAGE',
      message: 'No image source is attached to copy.',
      canSave: false,
    };
  }

  let transientUrl: string | null = null;
  try {
    const loadUrl = resolvedSrc.startsWith('/api/')
      ? await (fileId ? getOrFetchHydratedFileUrl(fileId) : (transientUrl = await fetchProtectedFileObjectUrl(resolvedSrc)))
      : resolvedSrc;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image failed to decode for clipboard copy.'));
      img.src = loadUrl;
    });

    const natW = Math.max(1, img.naturalWidth);
    const natH = Math.max(1, img.naturalHeight);
    const sx = effectiveCrop ? Math.max(0, Math.round(effectiveCrop.x * natW)) : 0;
    const sy = effectiveCrop ? Math.max(0, Math.round(effectiveCrop.y * natH)) : 0;
    const sw = effectiveCrop ? Math.max(1, Math.min(natW - sx, Math.round(effectiveCrop.width * natW))) : natW;
    const sh = effectiveCrop ? Math.max(1, Math.min(natH - sy, Math.round(effectiveCrop.height * natH))) : natH;

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D canvas context unavailable.');
    }
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) {
      throw new Error('Failed to encode PNG clipboard payload.');
    }

    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      return { ok: true };
    }
    throw new Error('Web Clipboard image write is unavailable in this environment.');
  } catch (webErr) {
    // Fallback strictly to Electron native clipboard IPC when running in Desktop
    const desktop =
      typeof window !== 'undefined'
        ? (window as unknown as { procuratorDesktop?: DesktopClipboardBridge }).procuratorDesktop
        : undefined;
    if (desktop?.isDesktop && typeof desktop.writeClipboardImage === 'function' && fileId) {
      try {
        const ipcRes = await desktop.writeClipboardImage({
          fileId,
          appToken: getInMemoryAppToken(),
          crop: effectiveCrop,
        });
        if (ipcRes.ok) {
          return { ok: true };
        }
        return {
          ok: false,
          errorCode: ipcRes.errorCode || 'CLIPBOARD_WRITE_FAILED',
          message: ipcRes.message || 'Unable to copy image to clipboard. Use Save Image instead.',
          canSave: Boolean(fileId),
        };
      } catch (ipcErr) {
        return {
          ok: false,
          errorCode: 'CLIPBOARD_WRITE_FAILED',
          message: ipcErr instanceof Error ? ipcErr.message : 'Unable to copy image to clipboard.',
          canSave: Boolean(fileId),
        };
      }
    }

    return {
      ok: false,
      errorCode: 'CLIPBOARD_UNAVAILABLE',
      message:
        webErr instanceof Error
          ? `Could not copy image bitmap to clipboard (${webErr.message}). Use Save Image instead.`
          : 'Could not copy image bitmap to clipboard. Use Save Image instead.',
      canSave: Boolean(fileId),
    };
  } finally {
    if (transientUrl) {
      revokeTrackedObjectUrl(transientUrl);
    }
  }
}

export function logPasteDebug(summary: PasteDebugSummary): void {
  if (!import.meta.env.DEV) return;
  if (typeof window === 'undefined') return;
  const enabled = Boolean((window as unknown as { __PROCURATOR_PASTE_DEBUG__?: boolean }).__PROCURATOR_PASTE_DEBUG__);
  if (!enabled) return;
  // Metadata-only summary: zero HTML, zero URLs, zero extracted text, zero tokens
  console.info('[Procurator][PasteDebug]', summary);
}
