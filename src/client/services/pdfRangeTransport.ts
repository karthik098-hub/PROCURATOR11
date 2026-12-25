import { ApiHttpError, apiAuthorizedFetch, parseErrorResponseAndNotifyLock } from '../api';

export const PDF_RANGE_STREAM_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MiB
export const PDF_FULL_FALLBACK_MAX_BYTES = 32 * 1024 * 1024; // 32 MiB bounded fallback cap
export const PDF_RANGE_CHUNK_SIZE = 256 * 1024; // 256 KiB per authenticated Range request
export const PDF_INITIAL_PROBE_BYTES = 65536; // 64 KiB initial probe

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number;
}

export class PdfTransportError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly recoverable: boolean;

  constructor(code: string, message: string, opts?: { status?: number; recoverable?: boolean }) {
    super(message);
    this.name = 'PdfTransportError';
    this.code = code;
    this.status = opts?.status;
    this.recoverable = Boolean(opts?.recoverable);
  }
}

export function parseContentRangeHeader(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const match = header.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(total) ||
    start < 0 ||
    end < start ||
    total <= 0 ||
    end >= total
  ) {
    return null;
  }
  return { start, end, total };
}

function isErrorPayloadContentType(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json') || ct.includes('text/html') || ct.includes('text/plain');
}

export async function throwStructuredHttpError(res: Response, url = '/api/files'): Promise<never> {
  const err = await parseErrorResponseAndNotifyLock(res, url);
  throw err;
}

/**
 * Strictly validates an HTTP 206 partial-content response for a PDF range request.
 * Note: PDF.js `requestDataRange(begin, end)` uses end-EXCLUSIVE `end`, while HTTP `Range` uses end-INCLUSIVE `end - 1`.
 */
export function validateRangeSliceResponse(
  res: Response,
  buf: ArrayBuffer,
  reqBegin: number,
  reqEndExclusive: number,
  expectedTotal?: number
): { bytes: Uint8Array; total: number; start: number; end: number } {
  if (res.status !== 206) {
    throw new PdfTransportError(
      'RANGE_STATUS_MISMATCH',
      `Expected HTTP 206 Partial Content for PDF range request, received HTTP ${res.status}.`,
      { status: res.status, recoverable: res.status === 200 || res.status === 416 || res.status >= 500 }
    );
  }
  if (isErrorPayloadContentType(res)) {
    throw new PdfTransportError(
      'RANGE_INVALID_CONTENT_TYPE',
      'Server returned a non-binary payload for a PDF range request.',
      { status: res.status, recoverable: true }
    );
  }
  const parsedRange = parseContentRangeHeader(res.headers.get('content-range'));
  if (!parsedRange) {
    throw new PdfTransportError(
      'RANGE_HEADER_INVALID',
      'PDF range response is missing a valid Content-Range header.',
      { status: res.status, recoverable: true }
    );
  }
  if (expectedTotal !== undefined && expectedTotal > 0 && parsedRange.total !== expectedTotal) {
    throw new PdfTransportError(
      'RANGE_TOTAL_MISMATCH',
      `PDF byte length changed during streaming (expected ${expectedTotal}, got ${parsedRange.total}).`,
      { status: res.status, recoverable: true }
    );
  }

  const expectedEndInclusive = Math.min(parsedRange.total - 1, Math.max(reqBegin, reqEndExclusive - 1));
  const expectedSliceLen = expectedEndInclusive - reqBegin + 1;
  if (parsedRange.start !== reqBegin || parsedRange.end !== expectedEndInclusive) {
    throw new PdfTransportError(
      'RANGE_BOUNDS_MISMATCH',
      `PDF range bounds mismatch (requested ${reqBegin}-${expectedEndInclusive}, received ${parsedRange.start}-${parsedRange.end}).`,
      { status: res.status, recoverable: true }
    );
  }
  if (buf.byteLength !== expectedSliceLen) {
    throw new PdfTransportError(
      'RANGE_LENGTH_MISMATCH',
      `PDF range byte count mismatch (expected ${expectedSliceLen} bytes, received ${buf.byteLength} bytes).`,
      { status: res.status, recoverable: true }
    );
  }

  return {
    bytes: new Uint8Array(buf),
    total: parsedRange.total,
    start: parsedRange.start,
    end: parsedRange.end,
  };
}

/**
 * Reads an HTTP 200 full-bytes response while strictly enforcing `maxBytes` during streaming.
 */
export async function readStreamBoundedBytes(
  res: Response,
  maxBytes: number,
  opts?: {
    onProgress?: (loadedBytes: number, totalBytes: number | null) => void;
    signal?: AbortSignal;
  }
): Promise<Uint8Array> {
  if (res.status !== 200) {
    if (!res.ok) {
      await throwStructuredHttpError(res);
    }
    throw new PdfTransportError(
      'FULL_FETCH_UNEXPECTED_STATUS',
      `Expected HTTP 200 for complete PDF fetch, received HTTP ${res.status}.`,
      { status: res.status, recoverable: false }
    );
  }
  if (isErrorPayloadContentType(res)) {
    throw new PdfTransportError(
      'FULL_FETCH_INVALID_CONTENT_TYPE',
      'Server returned an error or non-PDF payload instead of PDF bytes.',
      { status: res.status, recoverable: false }
    );
  }

  const contentLengthRaw = res.headers.get('content-length');
  const expectedLength = contentLengthRaw ? Number(contentLengthRaw) : null;
  if (expectedLength !== null && Number.isFinite(expectedLength) && expectedLength > maxBytes) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore cancel error
    }
    throw new PdfTransportError(
      'PDF_FALLBACK_SIZE_CAP_EXCEEDED',
      `Document size (${expectedLength} bytes) exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB full-buffer limit.`,
      { recoverable: false }
    );
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new PdfTransportError(
        'PDF_FALLBACK_SIZE_CAP_EXCEEDED',
        `Document size exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB full-buffer limit.`,
        { recoverable: false }
      );
    }
    if (expectedLength !== null && Number.isFinite(expectedLength) && ab.byteLength !== expectedLength) {
      throw new PdfTransportError(
        'FULL_FETCH_TRUNCATED',
        `PDF stream ended early (${ab.byteLength} of ${expectedLength} bytes received).`,
        { recoverable: false }
      );
    }
    opts?.onProgress?.(ab.byteLength, expectedLength ?? ab.byteLength);
    return new Uint8Array(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  try {
    while (true) {
      if (opts?.signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException('Aborted', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        loaded += value.byteLength;
        if (loaded > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PdfTransportError(
            'PDF_FALLBACK_SIZE_CAP_EXCEEDED',
            `Document stream exceeded the ${Math.round(maxBytes / (1024 * 1024))} MiB full-buffer limit while reading.`,
            { recoverable: false }
          );
        }
        chunks.push(value);
        opts?.onProgress?.(loaded, expectedLength);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (expectedLength !== null && Number.isFinite(expectedLength) && loaded !== expectedLength) {
    throw new PdfTransportError(
      'FULL_FETCH_TRUNCATED',
      `PDF stream ended early (${loaded} of ${expectedLength} bytes received).`,
      { recoverable: false }
    );
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Determines whether a PDF range-transport failure is eligible for a single bounded full-bytes retry.
 * Access denials (401/403/423), missing files (404), cancellation, password errors, and corrupt PDFs are NEVER retried.
 */
export function isRecoverablePdfTransportError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof ApiHttpError) {
    if (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 423) {
      return false;
    }
    if (err.code === 'APP_LOCKED' || err.code === 'SESSION_EXPIRED' || err.code === 'VAULT_ISOLATION') {
      return false;
    }
    return err.status === 416 || err.status >= 500;
  }
  if (err instanceof PdfTransportError) {
    return err.recoverable;
  }
  const obj = err as { name?: string; message?: string; status?: number };
  const name = String(obj.name || '');
  const msg = String(obj.message || '');
  if (
    name === 'AbortError' ||
    name === 'PasswordException' ||
    name === 'InvalidPDFException' ||
    name === 'MissingPDFException' ||
    name === 'RenderingCancelledException'
  ) {
    return false;
  }
  if (obj.status === 401 || obj.status === 403 || obj.status === 404 || obj.status === 423) {
    return false;
  }
  if (/password|401|403|404|423|APP_LOCKED|VAULT_ISOLATION|SESSION_EXPIRED|aborted|cancelled/i.test(msg)) {
    return false;
  }
  if (
    name === 'UnexpectedResponseException' ||
    /range|206|content-range|chunk|transport|network|failed to fetch|stream/i.test(msg)
  ) {
    return true;
  }
  return false;
}

export interface AuthorizedRangeTransportOptions {
  url: string;
  length: number;
  initialData: Uint8Array;
  signal: AbortSignal;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  onTransportError: (err: unknown) => void;
  onRangeChunkLoaded?: (loadedBytes: number, totalBytes: number) => void;
}

export interface PdfDataRangeTransportLike {
  length: number;
  initialData: Uint8Array | null;
  onDataRange(begin: number, chunk: Uint8Array | null): void;
  onDataProgressiveRead?(chunk: Uint8Array): void;
  onDataProgress?(loaded: number, total?: number): void;
  requestDataRange(begin: number, end: number): void;
  abort(): void;
}

export function createAuthorizedPdfRangeTransport(
  PDFDataRangeTransportCtor: new (length: number, initialData: Uint8Array | null) => PdfDataRangeTransportLike,
  opts: AuthorizedRangeTransportOptions
): PdfDataRangeTransportLike {
  const fetchImpl = opts.fetchFn || apiAuthorizedFetch;
  const transport = new PDFDataRangeTransportCtor(opts.length, opts.initialData);
  const controllers = new Set<AbortController>();
  let aborted = false;
  let totalLoaded = opts.initialData.byteLength;

  const abortAll = () => {
    aborted = true;
    for (const c of controllers) {
      c.abort();
    }
    controllers.clear();
  };

  if (opts.signal.aborted) {
    abortAll();
  } else {
    opts.signal.addEventListener('abort', abortAll, { once: true });
  }

  transport.requestDataRange = (begin: number, end: number) => {
    if (aborted || opts.signal.aborted) return;
    const safeBegin = Math.max(0, Math.floor(begin));
    const safeEndExclusive = Math.min(opts.length, Math.max(safeBegin + 1, Math.floor(end)));
    const inclusiveEnd = Math.min(opts.length - 1, safeEndExclusive - 1);
    if (safeBegin >= opts.length || inclusiveEnd < safeBegin) {
      return;
    }

    const ctrl = new AbortController();
    controllers.add(ctrl);

    void fetchImpl(opts.url, {
      method: 'GET',
      headers: {
        Range: `bytes=${safeBegin}-${inclusiveEnd}`,
      },
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (aborted || ctrl.signal.aborted) return;
        if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 423) {
          await throwStructuredHttpError(res);
        }
        if (res.status !== 206) {
          if (!res.ok) {
            await throwStructuredHttpError(res);
          }
          // Strictly refuse HTTP 200 full body inside a range slice call
          try {
            await res.body?.cancel();
          } catch {
            // ignore
          }
          throw new PdfTransportError(
            'RANGE_STATUS_MISMATCH',
            `Expected HTTP 206 Partial Content for range bytes=${safeBegin}-${inclusiveEnd}, received HTTP ${res.status}.`,
            { status: res.status, recoverable: true }
          );
        }

        const buf = await res.arrayBuffer();
        if (aborted || ctrl.signal.aborted) return;

        const validated = validateRangeSliceResponse(res, buf, safeBegin, safeEndExclusive, opts.length);
        totalLoaded = Math.min(opts.length, totalLoaded + validated.bytes.byteLength);
        opts.onRangeChunkLoaded?.(totalLoaded, opts.length);
        transport.onDataRange(safeBegin, validated.bytes);
      })
      .catch((err) => {
        if (aborted || ctrl.signal.aborted) return;
        abortAll();
        opts.onTransportError(err);
      })
      .finally(() => {
        controllers.delete(ctrl);
      });
  };

  const origAbort = transport.abort.bind(transport);
  transport.abort = () => {
    abortAll();
    try {
      origAbort();
    } catch {
      // ignore
    }
  };

  return transport;
}
