import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import katex from 'katex';
import {
  classifyReaderKind,
  columnIndexToLetter,
  type EpubChapterPayload,
  type EpubMetaPayload,
  type EpubTocItem,
  getLowerExtension,
  type HexChunkPayload,
  type HexLineRow,
  type PresentationSearchMatch,
  type PresentationSearchPayload,
  type SandboxedHtmlPayload,
  type SanitizedSvgPayload,
  type SlideDetailPayload,
  type SlideElementBlock,
  type SlidesMetaPayload,
  type SlideSummaryItem,
  type SpreadsheetCellValue,
  type SpreadsheetMetaPayload,
  type SpreadsheetRowsPayload,
  type SpreadsheetSearchMatch,
  type SpreadsheetSearchPayload,
  type SpreadsheetSheetMeta,
  type TextChunkResponse,
  type TextSearchMatch,
  type TextSearchResponse,
  type UniversalReaderKind,
  type WordDocumentPayload,
  type WordHeadingItem,
} from '../shared/filePreview';
import { resolveSafeManagedPath } from './db';
import { cancelAllPresentationConversions } from './presentationRenderService';
import { ommlToLatexEnhanced, parseOdpDeckDetailed, parseOoxmlSlideDetailed, type RelMap } from './slideVectorEngine';
import { RandomAccessZip, ZipReaderError } from './zipReader';

export const MAX_UPLOAD_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const RECOMMENDED_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB
export const MIN_FREE_STORAGE_BUFFER_BYTES = 32 * 1024 * 1024; // Keep 32 MB safety headroom

export type DocumentReaderErrorCode =
  | 'INVALID_DOCUMENT'
  | 'ENCRYPTED_DOCUMENT'
  | 'UNSUPPORTED_DRM_EPUB'
  | 'UNSUPPORTED_FORMAT'
  | 'DOCUMENT_TOO_LARGE'
  | 'ASSET_NOT_FOUND';

export class DocumentReaderError extends Error {
  code: DocumentReaderErrorCode;
  status: number;
  constructor(
    code: DocumentReaderErrorCode,
    message: string,
    status = 422
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.name = 'DocumentReaderError';
  }
}

/* =========================================================================
 * 1. STREAMING FILE HASHING, COPYING & DISK CAPACITY
 * ========================================================================= */

export async function hashFileStreaming(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.length;
      hash.update(buf);
    });
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), sizeBytes }));
    stream.on('error', reject);
  });
}

function safeUnlinkBestEffort(targetPath: string): void {
  try {
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
  } catch {
    // On Windows, antivirus or indexer may briefly hold a handle; ignore non-fatal cleanup failure
  }
}

export async function copyFileStreamingWithHash(
  srcPath: string,
  destPath: string
): Promise<{ sha256: string; sizeBytes: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    let settled = false;
    let writeFinished = false;
    const rs = fs.createReadStream(srcPath, { highWaterMark: 256 * 1024 });
    const ws = fs.createWriteStream(destPath, { highWaterMark: 256 * 1024, autoClose: true });

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      rs.destroy();
      const cleanupAndReject = () => {
        safeUnlinkBestEffort(destPath);
        reject(err);
      };
      if (ws.closed || ws.destroyed) {
        cleanupAndReject();
      } else {
        ws.once('close', cleanupAndReject);
        ws.destroy();
      }
    };

    rs.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.length;
      hash.update(buf);
    });
    rs.on('error', fail);
    ws.on('error', fail);
    ws.on('finish', () => {
      writeFinished = true;
    });
    // Wait for 'close' so the OS file descriptor is completely released on Windows
    ws.on('close', () => {
      if (settled) return;
      if (!writeFinished) {
        fail(new Error('File copy stream closed before finishing.'));
        return;
      }
      settled = true;
      resolve({ sha256: hash.digest('hex'), sizeBytes });
    });

    rs.pipe(ws);
  });
}

export async function finalizeStagedFileToManaged(
  stagedPath: string,
  destPath: string
): Promise<{ sha256: string; sizeBytes: number }> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const hashed = await hashFileStreaming(stagedPath);

  // Retry brief Windows transient locks (EBUSY / EPERM from AV/indexer) before falling back to stream copy
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      fs.renameSync(stagedPath, destPath);
      return hashed;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < 3) {
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  // Cross-device (EXDEV) or locked-rename fallback: stream copy without RAM spike
  const copied = await copyFileStreamingWithHash(stagedPath, destPath);
  safeUnlinkBestEffort(stagedPath);
  return copied;
}

export function getAvailableStorageBytes(dirPath: string): { freeBytes: number; totalBytes: number } {
  try {
    let target = path.resolve(dirPath);
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    const stats = fs.statfsSync(target);
    const bsize = Number(stats.bsize || 4096);
    const bavail = Number(stats.bavail ?? stats.bfree ?? 0);
    const blocks = Number(stats.blocks || 0);
    return {
      freeBytes: Math.max(0, bavail * bsize),
      totalBytes: Math.max(0, blocks * bsize),
    };
  } catch {
    return { freeBytes: 0, totalBytes: 0 };
  }
}

export function cleanupAbandonedUploadSessions(
  db: DatabaseSync,
  uploadStagingDir: string,
  maxAgeMs = 12 * 60 * 60 * 1000
): number {
  let cleaned = 0;
  const cutoffIso = new Date(Date.now() - maxAgeMs).toISOString();
  try {
    const stale = db
      .prepare(
        `SELECT id, staging_path FROM upload_sessions
         WHERE status IN ('active', 'aborted') AND updated_at < ?`
      )
      .all(cutoffIso) as Array<{ id: string; staging_path: string }>;
    for (const row of stale) {
      try {
        const resolved = resolveSafeManagedPath(uploadStagingDir, row.staging_path);
        if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
      } catch {
        // ignore missing or already removed staging files
      }
      db.prepare(`DELETE FROM upload_sessions WHERE id = ?`).run(row.id);
      cleaned += 1;
    }

    // Remove orphan files in uploadStagingDir not referenced by an active session
    if (fs.existsSync(uploadStagingDir)) {
      const activeSet = new Set(
        (
          db
            .prepare(`SELECT staging_path FROM upload_sessions WHERE status = 'active'`)
            .all() as Array<{ staging_path: string }>
        ).map((r) => path.basename(r.staging_path))
      );
      for (const entry of fs.readdirSync(uploadStagingDir)) {
        if (activeSet.has(entry)) continue;
        const full = path.join(uploadStagingDir, entry);
        try {
          const st = fs.statSync(full);
          if (st.isFile() && Date.now() - st.mtimeMs > 60 * 60 * 1000) {
            fs.unlinkSync(full);
            cleaned += 1;
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // non-fatal cleanup sweep
  }
  return cleaned;
}

/* =========================================================================
 * 2. BOUNDED LRU CACHES (CLEARED IMMEDIATELY ON APP LOCK)
 * ========================================================================= */

class BoundedCache<V> {
  private map = new Map<string, V>();
  private readonly maxEntries: number;
  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }
  get(key: string): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }
  set(key: string, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const firstKey = this.map.keys().next().value;
      if (firstKey === undefined) break;
      this.map.delete(firstKey);
    }
  }
  clear(): void {
    this.map.clear();
  }
}

interface CsvIndexCacheEntry {
  delimiter: string;
  encoding: BufferEncoding;
  bomBytes: number;
  totalRows: number;
  maxCols: number;
  headers: string[];
  checkpointStride: number;
  checkpoints: number[]; // byte offset for row (i * checkpointStride)
}

interface ParsedSpreadsheetSheet {
  meta: SpreadsheetSheetMeta;
  rows: SpreadsheetCellValue[][];
}

interface ParsedSpreadsheetCacheEntry {
  format: 'xlsx' | 'ods' | 'xls';
  fidelity: 'high' | 'simplified';
  fidelityNote: string;
  hasMacrosIgnored: boolean;
  warnings: string[];
  sheets: ParsedSpreadsheetSheet[];
}

interface ParsedPptxMetaCacheEntry {
  format: 'pptx' | 'odp' | 'ppt';
  fidelity: 'high' | 'simplified';
  fidelityNote: string;
  aspectRatio: number;
  slideWidthPt: number;
  slideHeightPt: number;
  presDir: string;
  presRels: RelMap;
  slidePaths: string[];
  summaries: SlideSummaryItem[];
  odpSlides?: SlideDetailPayload[];
  legacySlides?: SlideDetailPayload[];
  warnings: string[];
}

interface ParsedEpubCacheEntry {
  title: string;
  author: string;
  language: string;
  opfDir: string;
  chapters: Array<{ index: number; title: string; href: string; zipPath: string }>;
  toc: EpubTocItem[];
  warnings: string[];
}

const csvIndexCache = new BoundedCache<CsvIndexCacheEntry>(6);
const spreadsheetCache = new BoundedCache<ParsedSpreadsheetCacheEntry>(4);
const slidesMetaCache = new BoundedCache<ParsedPptxMetaCacheEntry>(6);
const epubMetaCache = new BoundedCache<ParsedEpubCacheEntry>(6);

export function clearDocumentReaderCaches(): void {
  csvIndexCache.clear();
  spreadsheetCache.clear();
  slidesMetaCache.clear();
  epubMetaCache.clear();
  cancelAllPresentationConversions();
}

function fileCacheKey(fileId: string, filePath: string): string {
  const st = fs.statSync(filePath);
  return `${fileId}:${st.size}:${Math.floor(st.mtimeMs)}`;
}

/* =========================================================================
 * 3. CHUNKED BYTE-RANGE TEXT / CODE READER & STREAMING SEARCH
 * ========================================================================= */

export type DetectedTextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'latin1';

function detectFileEncoding(fd: number, totalBytes: number): { encoding: DetectedTextEncoding; bomBytes: number } {
  if (totalBytes < 2) return { encoding: 'utf-8', bomBytes: 0 };
  const probe = Buffer.allocUnsafe(Math.min(4, totalBytes));
  fs.readSync(fd, probe, 0, probe.length, 0);
  if (probe.length >= 3 && probe[0] === 0xef && probe[1] === 0xbb && probe[2] === 0xbf) {
    return { encoding: 'utf-8', bomBytes: 3 };
  }
  if (probe[0] === 0xff && probe[1] === 0xfe) {
    return { encoding: 'utf-16le', bomBytes: 2 };
  }
  if (probe[0] === 0xfe && probe[1] === 0xff) {
    return { encoding: 'utf-16be', bomBytes: 2 };
  }
  return { encoding: 'utf-8', bomBytes: 0 };
}

function decodeBufferWithEncoding(buf: Buffer, encoding: DetectedTextEncoding): string {
  if (encoding === 'utf-16le') return buf.toString('utf16le');
  if (encoding === 'utf-16be') {
    const swapped = Buffer.allocUnsafe(buf.length - (buf.length % 2));
    for (let i = 0; i + 1 < buf.length; i += 2) {
      swapped[i] = buf[i + 1];
      swapped[i + 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (encoding === 'latin1') return buf.toString('latin1');
  return buf.toString('utf8');
}

/**
 * Aligns UTF-8 or UTF-16 byte boundaries so multi-byte characters are NEVER split across chunks.
 */
function alignChunkBoundaries(
  fd: number,
  totalBytes: number,
  rawStart: number,
  rawEnd: number,
  encoding: DetectedTextEncoding,
  bomBytes: number
): { start: number; end: number } {
  let start = Math.max(bomBytes, Math.min(rawStart, totalBytes));
  let end = Math.max(start, Math.min(rawEnd, totalBytes));

  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    if ((start - bomBytes) % 2 !== 0) start = Math.max(bomBytes, start - 1);
    if ((end - bomBytes) % 2 !== 0) end = Math.min(totalBytes, end + 1);
    return { start, end };
  }

  if (encoding === 'utf-8') {
    // Advance start past any UTF-8 continuation bytes (10xxxxxx = 0x80..0xBF)
    if (start > bomBytes && start < totalBytes) {
      const tiny = Buffer.allocUnsafe(Math.min(4, totalBytes - start));
      fs.readSync(fd, tiny, 0, tiny.length, start);
      let skip = 0;
      while (skip < tiny.length && (tiny[skip] & 0xc0) === 0x80) {
        skip += 1;
      }
      start += skip;
    }

    // Adjust end so we do not cut inside a multi-byte UTF-8 sequence
    if (end > start && end < totalBytes) {
      const lookback = Math.min(4, end - start);
      const tail = Buffer.allocUnsafe(lookback);
      fs.readSync(fd, tail, 0, lookback, end - lookback);
      // Scan backwards to find leading byte of last codepoint
      let leadIdx = lookback - 1;
      while (leadIdx > 0 && (tail[leadIdx] & 0xc0) === 0x80) {
        leadIdx -= 1;
      }
      const leadByte = tail[leadIdx];
      let expectedLen = 1;
      if ((leadByte & 0xe0) === 0xc0) expectedLen = 2;
      else if ((leadByte & 0xf0) === 0xe0) expectedLen = 3;
      else if ((leadByte & 0xf8) === 0xf0) expectedLen = 4;

      const availableLen = lookback - leadIdx;
      if (availableLen < expectedLen) {
        const missing = expectedLen - availableLen;
        if (end + missing <= totalBytes) {
          end += missing;
        } else {
          end -= availableLen;
        }
      }
    }
  }

  return { start, end };
}

function countNewlinesBeforeOffset(fd: number, targetOffset: number): number {
  if (targetOffset <= 0) return 0;
  // For very large offsets (> 20 MB), sample proportionally to keep response instant (< 5ms)
  if (targetOffset > 20 * 1024 * 1024) {
    const sampleSize = 256 * 1024;
    const buf = Buffer.allocUnsafe(sampleSize);
    const readBytes = fs.readSync(fd, buf, 0, sampleSize, 0);
    let nl = 0;
    for (let i = 0; i < readBytes; i += 1) {
      if (buf[i] === 0x0a) nl += 1;
    }
    const avgBytesPerLine = nl > 0 ? readBytes / nl : 80;
    return Math.max(0, Math.round(targetOffset / avgBytesPerLine));
  }

  const buf = Buffer.allocUnsafe(256 * 1024);
  let pos = 0;
  let nl = 0;
  while (pos < targetOffset) {
    const toRead = Math.min(buf.length, targetOffset - pos);
    const n = fs.readSync(fd, buf, 0, toRead, pos);
    if (n <= 0) break;
    for (let i = 0; i < n; i += 1) {
      if (buf[i] === 0x0a) nl += 1;
    }
    pos += n;
  }
  return nl;
}

export function readTextChunk(
  fileId: string,
  filePath: string,
  options?: { offset?: number; length?: number; encoding?: string }
): TextChunkResponse {
  const stat = fs.statSync(filePath);
  const totalBytes = stat.size;
  const requestedLen = Math.max(4096, Math.min(Number(options?.length) || 256 * 1024, 1024 * 1024));
  const rawOffset = Math.max(0, Number(options?.offset) || 0);

  const fd = fs.openSync(filePath, 'r');
  try {
    const detected = detectFileEncoding(fd, totalBytes);
    const encoding: DetectedTextEncoding =
      options?.encoding === 'utf-16le' ||
      options?.encoding === 'utf-16be' ||
      options?.encoding === 'latin1' ||
      options?.encoding === 'utf-8'
        ? options.encoding
        : detected.encoding;
    const bomBytes = rawOffset === 0 ? detected.bomBytes : 0;

    if (totalBytes === 0 || rawOffset >= totalBytes) {
      return {
        fileId,
        encoding,
        totalBytes,
        chunkStartByte: totalBytes,
        chunkEndByte: totalBytes,
        nextOffset: null,
        prevOffset: totalBytes > 0 ? Math.max(0, totalBytes - requestedLen) : null,
        startLineNumber: 1,
        lineCount: 0,
        estimatedTotalLines: 0,
        truncated: false,
        text: '',
      };
    }

    const { start, end } = alignChunkBoundaries(
      fd,
      totalBytes,
      rawOffset === 0 ? bomBytes : rawOffset,
      Math.min(totalBytes, rawOffset + requestedLen),
      encoding,
      detected.bomBytes
    );

    const byteLen = Math.max(0, end - start);
    const buf = Buffer.allocUnsafe(byteLen);
    if (byteLen > 0) {
      fs.readSync(fd, buf, 0, byteLen, start);
    }

    const text = decodeBufferWithEncoding(buf, encoding);
    const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length;
    const priorNewlines = start > detected.bomBytes ? countNewlinesBeforeOffset(fd, start) : 0;
    const startLineNumber = priorNewlines + 1;
    const avgBytesPerLine = lines > 1 ? byteLen / lines : 64;
    const estimatedTotalLines = Math.max(
      startLineNumber + lines - 1,
      Math.ceil(totalBytes / Math.max(16, avgBytesPerLine))
    );

    return {
      fileId,
      encoding,
      totalBytes,
      chunkStartByte: start,
      chunkEndByte: end,
      nextOffset: end < totalBytes ? end : null,
      prevOffset: start > detected.bomBytes ? Math.max(0, start - requestedLen) : null,
      startLineNumber,
      lineCount: lines,
      estimatedTotalLines,
      truncated: end < totalBytes,
      text,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export async function searchTextFileStreaming(
  fileId: string,
  filePath: string,
  query: string,
  maxMatches = 150
): Promise<TextSearchResponse> {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return { fileId, query, totalMatches: 0, capped: false, matches: [] };
  }

  const matches: TextSearchMatch[] = [];
  let capped = false;
  let lineNumber = 1;
  let lineStartByte = 0;
  let carry = '';
  let totalMatches = 0;

  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      const text = carry + buf.toString('utf8');
      const parts = text.split('\n');
      carry = parts.pop() || '';

      for (const rawLine of parts) {
        const lineByteLen = Buffer.byteLength(rawLine, 'utf8') + 1;
        const lower = rawLine.toLowerCase();
        const col = lower.indexOf(needle);
        if (col !== -1) {
          totalMatches += 1;
          if (matches.length < maxMatches) {
            const excerptStart = Math.max(0, col - 48);
            const excerptEnd = Math.min(rawLine.length, col + needle.length + 72);
            matches.push({
              lineNumber,
              byteOffset: lineStartByte,
              column: col + 1,
              excerpt: rawLine.slice(excerptStart, excerptEnd).replace(/\r$/, ''),
            });
          } else {
            capped = true;
          }
        }
        lineStartByte += lineByteLen;
        lineNumber += 1;
      }
    });
    stream.on('end', () => {
      if (carry) {
        const lower = carry.toLowerCase();
        const col = lower.indexOf(needle);
        if (col !== -1) {
          totalMatches += 1;
          if (matches.length < maxMatches) {
            const excerptStart = Math.max(0, col - 48);
            const excerptEnd = Math.min(carry.length, col + needle.length + 72);
            matches.push({
              lineNumber,
              byteOffset: lineStartByte,
              column: col + 1,
              excerpt: carry.slice(excerptStart, excerptEnd).replace(/\r$/, ''),
            });
          } else {
            capped = true;
          }
        }
      }
      resolve();
    });
    stream.on('error', reject);
  });

  return { fileId, query, totalMatches, capped, matches };
}

/* =========================================================================
 * 4. XML & ESCAPING HELPERS
 * ========================================================================= */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function getXmlAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? '');
}

function getXmlRelAttr(attrs: string, localName: string): string | null {
  const exact = getXmlAttr(attrs, `r:${localName}`);
  if (exact) return exact;
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixed = attrs.match(new RegExp(`(?:^|\\s)[a-z0-9_-]+:${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  if (prefixed) return decodeXmlEntities(prefixed[1] ?? prefixed[2] ?? '');
  return null;
}

function parseRelationshipsXml(xml: string): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  const re = /<(?:[a-z0-9_-]+:)?Relationship\b([^>]*?)\/?\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const id = getXmlAttr(attrs, 'Id');
    const target = getXmlAttr(attrs, 'Target');
    const type = getXmlAttr(attrs, 'Type') || '';
    if (id && target) {
      map.set(id, { target, type });
    }
  }
  return map;
}

function resolveZipRelativePath(baseDir: string, target: string): string {
  const stripped = target.split('#')[0].split('?')[0].trim();
  const cleanTarget = stripped.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
  const parts = `${baseDir}/${cleanTarget}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') {
      out.pop();
    } else {
      out.push(p);
    }
  }
  return out.join('/');
}

function resolveExistingZipTarget(zip: RandomAccessZip, baseDir: string, target: string): string | null {
  const candidates: string[] = [];
  try {
    const decoded = decodeURIComponent(target);
    if (decoded !== target) {
      candidates.push(resolveZipRelativePath(baseDir, decoded));
    }
  } catch {
    // ignore malformed URI sequence
  }
  candidates.push(resolveZipRelativePath(baseDir, target));
  for (const cand of candidates) {
    const entry = zip.getEntry(cand);
    if (entry) return entry.name;
  }
  return null;
}

function mimeFromExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'bmp':
      return 'image/bmp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

/* =========================================================================
 * 5. OMML MATH (WORD EQUATIONS) -> LATEX -> KATEX
 * ========================================================================= */

function ommlToLatex(xml: string): string {
  return ommlToLatexEnhanced(xml);
}

function renderLatexOfflineSafe(latex: string, displayMode: boolean): string {
  const clean = latex.trim();
  if (!clean) return '';
  try {
    return katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'html',
    });
  } catch {
    return `<code class="pr-doc-math-fallback">${escapeHtml(clean)}</code>`;
  }
}

/* =========================================================================
 * 6. OLE2 / COMPOUND FILE BINARY (CFB) SAFE TEXT EXTRACTOR (LEGACY .DOC/.XLS/.PPT)
 * ========================================================================= */

const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

function isOle2File(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.allocUnsafe(8);
    const n = fs.readSync(fd, header, 0, 8, 0);
    return n === 8 && header.equals(OLE2_MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

interface Ole2DirEntry {
  name: string;
  type: number; // 1=storage, 2=stream, 5=root
  startSect: number;
  size: number;
}

interface ParsedOle2Container {
  entries: Ole2DirEntry[];
  readStream: (name: string, maxBytes?: number) => Buffer | null;
  hasStream: (name: string) => boolean;
}

function parseOle2Container(filePath: string): ParsedOle2Container | null {
  const stat = fs.statSync(filePath);
  if (stat.size < 512) return null;

  const fd = fs.openSync(filePath, 'r');
  try {
    const hdr = Buffer.allocUnsafe(512);
    if (fs.readSync(fd, hdr, 0, 512, 0) < 512) return null;
    if (!hdr.subarray(0, 8).equals(OLE2_MAGIC)) return null;

    const uSectorShift = hdr.readUInt16LE(0x1e);
    const sectorSize = 1 << uSectorShift;
    if (sectorSize !== 512 && sectorSize !== 4096) return null;

    const uMiniSectorShift = hdr.readUInt16LE(0x20);
    const miniSectorSize = 1 << uMiniSectorShift;
    if (miniSectorSize !== 64 && miniSectorSize !== 128 && miniSectorSize !== 256) return null;

    const csectFat = hdr.readUInt32LE(0x2c);
    const sectDirStart = hdr.readUInt32LE(0x30);
    const ulMiniSectorCutoff = hdr.readUInt32LE(0x38);
    const sectMiniFatStart = hdr.readUInt32LE(0x3c);
    const csectMiniFat = hdr.readUInt32LE(0x40);
    let sectDifStart = hdr.readUInt32LE(0x44);
    const csectDif = hdr.readUInt32LE(0x48);

    const ENDOFCHAIN = 0xfffffffe;
    const FREESECT = 0xffffffff;
    const SPECIAL_CUTOFF = 0xfffffffc;
    const maxDiskSector = Math.floor((stat.size - 512) / sectorSize);

    const readSectorInto = (sect: number, out: Buffer, offset: number): boolean => {
      if (sect >= SPECIAL_CUTOFF || sect > maxDiskSector) return false;
      const diskOff = 512 + sect * sectorSize;
      if (diskOff < 512 || diskOff >= stat.size) return false;
      const avail = Math.min(sectorSize, stat.size - diskOff);
      out.fill(0, offset, offset + sectorSize);
      fs.readSync(fd, out, offset, avail, diskOff);
      return true;
    };

    // 1. Gather FAT sector indices from header DIFAT[0..108] + optional DIFAT chain
    const fatSectorIds: number[] = [];
    const maxFatCap = Math.min(csectFat || 109, 65536);
    for (let i = 0; i < 109 && fatSectorIds.length < maxFatCap; i += 1) {
      const s = hdr.readUInt32LE(0x4c + i * 4);
      if (s === FREESECT || s >= SPECIAL_CUTOFF) continue;
      fatSectorIds.push(s);
    }

    const difVisited = new Set<number>();
    const difBuf = Buffer.allocUnsafe(sectorSize);
    const entriesPerDif = Math.floor(sectorSize / 4) - 1;
    let difSteps = 0;
    while (
      sectDifStart !== ENDOFCHAIN &&
      sectDifStart < SPECIAL_CUTOFF &&
      fatSectorIds.length < maxFatCap &&
      difSteps < Math.min(csectDif + 2, 1024) &&
      !difVisited.has(sectDifStart)
    ) {
      difVisited.add(sectDifStart);
      difSteps += 1;
      if (!readSectorInto(sectDifStart, difBuf, 0)) break;
      for (let i = 0; i < entriesPerDif && fatSectorIds.length < maxFatCap; i += 1) {
        const s = difBuf.readUInt32LE(i * 4);
        if (s !== FREESECT && s < SPECIAL_CUTOFF) fatSectorIds.push(s);
      }
      sectDifStart = difBuf.readUInt32LE(entriesPerDif * 4);
    }

    // 2. Build bounded FAT table
    const entriesPerFatSect = Math.floor(sectorSize / 4);
    const fat = new Uint32Array(fatSectorIds.length * entriesPerFatSect);
    const fatBuf = Buffer.allocUnsafe(sectorSize);
    for (let fi = 0; fi < fatSectorIds.length; fi += 1) {
      if (!readSectorInto(fatSectorIds[fi], fatBuf, 0)) continue;
      const base = fi * entriesPerFatSect;
      for (let j = 0; j < entriesPerFatSect; j += 1) {
        fat[base + j] = fatBuf.readUInt32LE(j * 4);
      }
    }

    const readFatChain = (startSect: number, maxBytes: number): Buffer => {
      if (startSect >= SPECIAL_CUTOFF || startSect >= fat.length) return Buffer.alloc(0);
      const maxSects = Math.ceil(maxBytes / sectorSize) + 2;
      const chain: number[] = [];
      const seen = new Set<number>();
      let cur = startSect;
      while (cur < SPECIAL_CUTOFF && cur < fat.length && chain.length < maxSects && !seen.has(cur)) {
        seen.add(cur);
        chain.push(cur);
        cur = fat[cur];
      }
      const out = Buffer.allocUnsafe(chain.length * sectorSize);
      for (let i = 0; i < chain.length; i += 1) {
        if (!readSectorInto(chain[i], out, i * sectorSize)) {
          return out.subarray(0, i * sectorSize);
        }
      }
      return out.length > maxBytes ? out.subarray(0, maxBytes) : out;
    };

    // 3. Read Directory Stream
    const dirBuf = readFatChain(sectDirStart, 4 * 1024 * 1024);
    const entries: Ole2DirEntry[] = [];
    for (let off = 0; off + 128 <= dirBuf.length && entries.length < 4096; off += 128) {
      const type = dirBuf[off + 0x42];
      if (type !== 1 && type !== 2 && type !== 5) continue;
      const cb = Math.min(64, dirBuf.readUInt16LE(off + 0x40));
      const rawName = cb >= 2 ? dirBuf.subarray(off, off + cb - 2).toString('utf16le') : '';
      const name = rawName.replace(/\0+$/, '').trim();
      if (!name) continue;
      const startSect = dirBuf.readUInt32LE(off + 0x74);
      const sizeLow = dirBuf.readUInt32LE(off + 0x78);
      const sizeHigh = sectorSize === 4096 ? dirBuf.readUInt32LE(off + 0x7c) : 0;
      const size = sizeHigh > 0 ? Math.min(64 * 1024 * 1024, sizeHigh * 0x100000000 + sizeLow) : sizeLow;
      entries.push({ name, type, startSect, size });
    }

    const byLower = new Map<string, Ole2DirEntry>();
    let rootEntry: Ole2DirEntry | undefined;
    for (const e of entries) {
      if (e.type === 5 && !rootEntry) rootEntry = e;
      if (e.type === 2 && !byLower.has(e.name.toLowerCase())) {
        byLower.set(e.name.toLowerCase(), e);
      }
    }

    // 4. Lazy MiniFAT + MiniStream loaders (only read when a small stream is requested)
    let miniStreamCache: Buffer | null = null;
    let miniFatCache: Uint32Array | null = null;

    const ensureMiniStorage = () => {
      if (miniStreamCache && miniFatCache) return;
      const rootCap = Math.min(rootEntry?.size || 4 * 1024 * 1024, 16 * 1024 * 1024);
      miniStreamCache =
        rootEntry && rootEntry.startSect < SPECIAL_CUTOFF
          ? readFatChain(rootEntry.startSect, rootCap)
          : Buffer.alloc(0);
      const mfBuf =
        sectMiniFatStart < SPECIAL_CUTOFF && csectMiniFat > 0
          ? readFatChain(sectMiniFatStart, Math.min(csectMiniFat * sectorSize, 2 * 1024 * 1024))
          : Buffer.alloc(0);
      const count = Math.floor(mfBuf.length / 4);
      miniFatCache = new Uint32Array(count);
      for (let i = 0; i < count; i += 1) {
        miniFatCache[i] = mfBuf.readUInt32LE(i * 4);
      }
    };

    const readStream = (name: string, maxBytes = 32 * 1024 * 1024): Buffer | null => {
      const entry = byLower.get(name.toLowerCase());
      if (!entry) return null;
      const targetLen = Math.min(entry.size, maxBytes);
      if (targetLen === 0) return Buffer.alloc(0);
      if (entry.size < ulMiniSectorCutoff) {
        ensureMiniStorage();
        const ms = miniStreamCache!;
        const mf = miniFatCache!;
        if (ms.length === 0 || mf.length === 0) {
          return readFatChain(entry.startSect, targetLen).subarray(0, targetLen);
        }
        const chunks: Buffer[] = [];
        const seen = new Set<number>();
        let cur = entry.startSect;
        let collected = 0;
        const maxMiniSects = Math.ceil(targetLen / miniSectorSize) + 2;
        while (
          cur < SPECIAL_CUTOFF &&
          cur < mf.length &&
          chunks.length < maxMiniSects &&
          !seen.has(cur) &&
          collected < targetLen
        ) {
          seen.add(cur);
          const off = cur * miniSectorSize;
          if (off >= ms.length) break;
          const sliceEnd = Math.min(ms.length, off + miniSectorSize);
          chunks.push(ms.subarray(off, sliceEnd));
          collected += sliceEnd - off;
          cur = mf[cur];
        }
        const joined = Buffer.concat(chunks);
        return joined.length > targetLen ? joined.subarray(0, targetLen) : joined;
      }
      const data = readFatChain(entry.startSect, targetLen);
      return data.length > targetLen ? data.subarray(0, targetLen) : data;
    };

    const hasStream = (name: string): boolean => byLower.has(name.toLowerCase());

    // Eagerly materialize any requested stream inside the caller? Wait — fd closes in finally!
    // Read directory & needed structures while fd is open, OR expose snapshot streams via eager cache!
    const materialized = new Map<string, Buffer>();
    const importantNames = [
      'EncryptionInfo',
      'EncryptedPackage',
      'PowerPoint Document',
      'WordDocument',
      'Workbook',
      'Book',
      'Current User',
    ];
    for (const n of importantNames) {
      if (hasStream(n)) {
        const buf = readStream(n, 32 * 1024 * 1024);
        if (buf) materialized.set(n.toLowerCase(), buf);
      }
    }

    return {
      entries,
      hasStream,
      readStream: (name: string) => materialized.get(name.toLowerCase()) ?? null,
    };
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

interface LegacyPptSlideExtracted {
  lines: string[];
  notes: string[];
}

function cleanLegacyPptTextLines(raw: string): string[] {
  return raw
    .split(/[\r\n\u000b]+/)
    .map((line) => line.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !/^Click to edit Master (?:title|subtitle|text|footer|date|slide number) style$/i.test(line) &&
        !isOleMetadataNoise(line)
    );
}

function extractSlidesFromPowerPointDocumentStream(pptStream: Buffer): LegacyPptSlideExtracted[] {
  const slides: LegacyPptSlideExtracted[] = [];
  const standaloneLines: string[] = [];
  const notesList: string[][] = [];

  const REC_MAIN_MASTER = 0x03f0;
  const REC_SLIDE_LIST_WITH_TEXT = 0x0ff0;
  const REC_SLIDE_PERSIST_ATOM = 0x03f3;
  const REC_TEXT_CHARS_ATOM = 0x0fa0;
  const REC_TEXT_BYTES_ATOM = 0x0fa8;
  const REC_CSTRING = 0x0fba;

  const walk = (
    start: number,
    end: number,
    depth: number,
    mode: 'root' | 'slides' | 'notes' | 'master',
    activeBucket: { lines: string[] } | null
  ) => {
    if (depth > 24) return;
    let pos = start;
    let currentBucket = activeBucket;

    while (pos + 8 <= end) {
      const verAndInst = pptStream.readUInt16LE(pos);
      const recVer = verAndInst & 0x0f;
      const recInst = verAndInst >> 4;
      const recType = pptStream.readUInt16LE(pos + 2);
      const recLen = pptStream.readUInt32LE(pos + 4);
      const payloadStart = pos + 8;
      const payloadEnd = payloadStart + recLen;
      if (recLen > end - payloadStart || payloadEnd > end) break;

      if (recVer === 0x0f) {
        if (recType === REC_MAIN_MASTER) {
          // Skip master template placeholders
          pos = payloadEnd;
          continue;
        }
        if (recType === REC_SLIDE_LIST_WITH_TEXT) {
          const listMode = recInst === 0 ? 'slides' : recInst === 2 ? 'notes' : mode;
          walk(payloadStart, payloadEnd, depth + 1, listMode, null);
        } else {
          walk(payloadStart, payloadEnd, depth + 1, mode, currentBucket);
        }
      } else if (recType === REC_SLIDE_PERSIST_ATOM) {
        if (mode === 'slides') {
          const slideBucket: LegacyPptSlideExtracted = { lines: [], notes: [] };
          slides.push(slideBucket);
          currentBucket = slideBucket;
        } else if (mode === 'notes') {
          const nb: string[] = [];
          notesList.push(nb);
          currentBucket = { lines: nb };
        }
      } else if (recType === REC_TEXT_CHARS_ATOM || recType === REC_CSTRING) {
        const text = pptStream.subarray(payloadStart, payloadEnd).toString('utf16le');
        const cleaned = cleanLegacyPptTextLines(text);
        if (cleaned.length > 0) {
          if (currentBucket) {
            currentBucket.lines.push(...cleaned);
          } else if (mode !== 'master') {
            standaloneLines.push(...cleaned);
          }
        }
      } else if (recType === REC_TEXT_BYTES_ATOM) {
        const text = pptStream.subarray(payloadStart, payloadEnd).toString('latin1');
        const cleaned = cleanLegacyPptTextLines(text);
        if (cleaned.length > 0) {
          if (currentBucket) {
            currentBucket.lines.push(...cleaned);
          } else if (mode !== 'master') {
            standaloneLines.push(...cleaned);
          }
        }
      }

      pos = payloadEnd;
    }
  };

  walk(0, pptStream.length, 0, 'root', null);

  // Pair extracted notes sequentially with slides if both exist
  for (let i = 0; i < Math.min(slides.length, notesList.length); i += 1) {
    slides[i].notes.push(...notesList[i]);
  }

  const nonEmptySlides = slides.filter((s) => s.lines.length > 0 || s.notes.length > 0);
  if (nonEmptySlides.length > 0) {
    return nonEmptySlides;
  }

  if (standaloneLines.length > 0) {
    const dedup = Array.from(new Set(standaloneLines));
    const chunked: LegacyPptSlideExtracted[] = [];
    for (let i = 0; i < dedup.length; i += 8) {
      chunked.push({ lines: dedup.slice(i, i + 8), notes: [] });
    }
    return chunked;
  }

  return [];
}

function extractReadableRunsFromLegacyBuffer(buf: Buffer, seen: Set<string>): string[] {
  const paragraphs: string[] = [];

  // Extract UTF-16LE runs (used by Word 97-2003, Excel BIFF8, PowerPoint 97-2003)
  let current = '';
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const code = buf.readUInt16LE(i);
    if ((code >= 0x20 && code <= 0x7e) || code === 0x09 || (code >= 0x00a0 && code <= 0x024f)) {
      current += String.fromCharCode(code);
    } else if (code === 0x0d || code === 0x0a) {
      const trimmed = current.trim();
      if (trimmed.length >= 3 && /[A-Za-z0-9]/.test(trimmed) && !isOleMetadataNoise(trimmed)) {
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          paragraphs.push(trimmed);
        }
      }
      current = '';
    } else {
      const trimmed = current.trim();
      if (trimmed.length >= 4 && /[A-Za-z0-9]{2,}/.test(trimmed) && !isOleMetadataNoise(trimmed)) {
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          paragraphs.push(trimmed);
        }
      }
      current = '';
    }
    if (paragraphs.length >= 4000) break;
  }

  // Fallback ASCII runs if UTF-16LE yielded little (e.g. TextBytesAtom / legacy 8-bit docs)
  if (paragraphs.length < 10) {
    let ascii = '';
    for (let i = 0; i < buf.length; i += 1) {
      const b = buf[i];
      if ((b >= 0x20 && b <= 0x7e) || b === 0x09) {
        ascii += String.fromCharCode(b);
      } else {
        const trimmed = ascii.trim();
        if (trimmed.length >= 6 && /[A-Za-z]{3,}/.test(trimmed) && !isOleMetadataNoise(trimmed)) {
          if (!seen.has(trimmed)) {
            seen.add(trimmed);
            paragraphs.push(trimmed);
          }
        }
        ascii = '';
      }
      if (paragraphs.length >= 2000) break;
    }
  }

  return paragraphs;
}

function extractReadableRunsFromLegacyBinary(filePath: string, maxBytes = 12 * 1024 * 1024): string[] {
  const stat = fs.statSync(filePath);
  const readLen = Math.min(stat.size, maxBytes);
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(readLen);
  try {
    fs.readSync(fd, buf, 0, readLen, 0);
  } finally {
    fs.closeSync(fd);
  }

  // Detect encrypted Office document markers (EncryptedPackage / EncryptionInfo)
  const asciiProbe = buf.subarray(0, Math.min(buf.length, 65536)).toString('latin1');
  if (
    asciiProbe.includes('E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e') ||
    asciiProbe.includes('E\0n\0c\0r\0y\0p\0t\0i\0o\0n\0I\0n\0f\0o')
  ) {
    throw new DocumentReaderError(
      'ENCRYPTED_DOCUMENT',
      'This document is password-protected or encrypted and cannot be decrypted without the document password.',
      422
    );
  }

  return extractReadableRunsFromLegacyBuffer(buf, new Set<string>());
}

function isOleMetadataNoise(s: string): boolean {
  return /^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|CompObj|Data|Workbook|Book|PowerPoint Document|Current User|Pictures|EncryptedPackage|EncryptionInfo|Microsoft Office|Normal\.dotm?|Calibri|Cambria|Times New Roman|Arial|MSWordDoc|bjbj)$/i.test(
    s
  );
}

/* =========================================================================
 * 7. WORD DOCUMENT READER (.DOCX, .ODT, .RTF, .DOC)
 * ========================================================================= */

function parseDocxDocument(fileId: string, filePath: string, displayName: string): WordDocumentPayload {
  const zip = RandomAccessZip.open(filePath);
  if (!zip.hasEntry('word/document.xml')) {
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      'This DOCX file is missing word/document.xml or is corrupted.'
    );
  }

  const docXml = zip.readEntryText('word/document.xml');
  const relsXml = zip.hasEntry('word/_rels/document.xml.rels')
    ? zip.readEntryText('word/_rels/document.xml.rels')
    : '';
  const rels = parseRelationshipsXml(relsXml);

  const warnings: string[] = [];
  const headings: WordHeadingItem[] = [];
  const embeddedAssets: Array<{ assetKey: string; mimeType: string; name: string }> = [];
  const seenAssets = new Set<string>();
  let wordCount = 0;
  let pageBreakCount = 0;

  const extractPlainTextFromXml = (xml: string): string => {
    const chunks: string[] = [];
    const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      chunks.push(decodeXmlEntities(m[1]));
    }
    return chunks.join('').replace(/\s+/g, ' ').trim();
  };

  // Extract headers and footers
  const headers: string[] = [];
  const footers: string[] = [];
  for (const entry of zip.listEntries('word/header')) {
    if (entry.name.endsWith('.xml')) {
      const txt = extractPlainTextFromXml(zip.readEntryText(entry.name));
      if (txt) headers.push(txt);
    }
  }
  for (const entry of zip.listEntries('word/footer')) {
    if (entry.name.endsWith('.xml')) {
      const txt = extractPlainTextFromXml(zip.readEntryText(entry.name));
      if (txt) footers.push(txt);
    }
  }

  const renderRunContent = (runXml: string): string => {
    // Check for page break inside run
    if (/<w:br\b[^>]*w:type="page"/i.test(runXml)) {
      pageBreakCount += 1;
      return `<hr class="pr-doc-pagebreak" data-page-break="true" />`;
    }

    // Check for embedded drawing image
    const blipMatch = runXml.match(/<a:blip\b[^>]*r:embed="([^"]+)"/i);
    if (blipMatch) {
      const rel = rels.get(blipMatch[1]);
      if (rel) {
        const assetKey = resolveZipRelativePath('word', rel.target);
        if (zip.hasEntry(assetKey)) {
          const ext = getLowerExtension(assetKey);
          const mimeType = mimeFromExtension(ext);
          if (!seenAssets.has(assetKey)) {
            seenAssets.add(assetKey);
            embeddedAssets.push({ assetKey, mimeType, name: path.basename(assetKey) });
          }
          const altMatch = runXml.match(/<wp:docPr\b[^>]*descr="([^"]*)"/i) || runXml.match(/<wp:docPr\b[^>]*name="([^"]*)"/i);
          const alt = escapeHtml(decodeXmlEntities(altMatch?.[1] || path.basename(assetKey)));
          return `<figure class="pr-doc-figure"><img data-reader-asset="${escapeHtml(assetKey)}" alt="${alt}" class="pr-doc-img" /></figure>`;
        }
      }
    }

    const rPrMatch = runXml.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/i);
    const rPr = rPrMatch ? rPrMatch[1] : '';
    const isBold = /<w:b(?:\s*\/>|\s+w:val="(?:1|true)"|\s*>)/i.test(rPr) && !/<w:b\s+w:val="(?:0|false)"/i.test(rPr);
    const isItalic = /<w:i(?:\s*\/>|\s+w:val="(?:1|true)"|\s*>)/i.test(rPr) && !/<w:i\s+w:val="(?:0|false)"/i.test(rPr);
    const isUnderline = /<w:u\b(?![^>]*w:val="none")/i.test(rPr);
    const isStrike = /<w:strike(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(rPr);
    const isSup = /<w:vertAlign\b[^>]*w:val="superscript"/i.test(rPr);
    const isSub = /<w:vertAlign\b[^>]*w:val="subscript"/i.test(rPr);

    let text = '';
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s*\/>|\s+w:type="textWrapping"\s*\/>)/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tokenRe.exec(runXml)) !== null) {
      if (tm[1] !== undefined) {
        text += escapeHtml(decodeXmlEntities(tm[1]));
      } else if (/^<w:tab/i.test(tm[0])) {
        text += '&emsp;';
      } else {
        text += '<br />';
      }
    }
    if (!text) return '';

    const plainWords = text.replace(/<[^>]+>/g, ' ').trim();
    if (plainWords) wordCount += plainWords.split(/\s+/).filter(Boolean).length;

    let wrapped = text;
    if (isSup) wrapped = `<sup>${wrapped}</sup>`;
    if (isSub) wrapped = `<sub>${wrapped}</sub>`;
    if (isStrike) wrapped = `<s>${wrapped}</s>`;
    if (isUnderline) wrapped = `<u>${wrapped}</u>`;
    if (isItalic) wrapped = `<em>${wrapped}</em>`;
    if (isBold) wrapped = `<strong>${wrapped}</strong>`;
    return wrapped;
  };

  const renderParagraph = (pXml: string): string => {
    const pPrMatch = pXml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/i);
    const pPr = pPrMatch ? pPrMatch[1] : '';
    const styleMatch = pPr.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
    const styleVal = styleMatch ? styleMatch[1] : '';
    const hasPageBreakBefore = /<w:pageBreakBefore(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(pPr);
    const isList = /<w:numPr>/i.test(pPr);

    let headingLevel = 0;
    const hMatch = styleVal.match(/^Heading([1-6])$/i);
    if (hMatch) headingLevel = Number(hMatch[1]);
    else if (/^Title$/i.test(styleVal)) headingLevel = 1;
    else if (/^Subtitle$/i.test(styleVal)) headingLevel = 2;

    // Extract inline runs, hyperlinks, OMML math, and page breaks in document order
    const innerPieces: string[] = [];
    const childRe =
      /<m:oMathPara\b[^>]*>[\s\S]*?<\/m:oMathPara>|<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath>|<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>[\s\S]*?<\/w:r>|<w:lastRenderedPageBreak\s*\/>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = childRe.exec(pXml)) !== null) {
      const full = cm[0];
      if (/^<m:oMathPara/i.test(full)) {
        const latex = ommlToLatex(full);
        innerPieces.push(`<div class="pr-doc-math-block">${renderLatexOfflineSafe(latex, true)}</div>`);
      } else if (/^<m:oMath/i.test(full)) {
        const latex = ommlToLatex(full);
        innerPieces.push(`<span class="pr-doc-math-inline">${renderLatexOfflineSafe(latex, false)}</span>`);
      } else if (/^<w:hyperlink/i.test(full)) {
        const rId = getXmlAttr(cm[1] || '', 'r:id');
        const linkRuns = cm[2] || '';
        let linkContent = '';
        const runRe = /<w:r\b[^>]*>[\s\S]*?<\/w:r>/gi;
        let rm: RegExpExecArray | null;
        while ((rm = runRe.exec(linkRuns)) !== null) {
          linkContent += renderRunContent(rm[0]);
        }
        const rel = rId ? rels.get(rId) : undefined;
        const href = rel && /^https?:\/\//i.test(rel.target) ? rel.target : '';
        if (href) {
          innerPieces.push(
            `<a href="${escapeHtml(href)}" rel="noopener noreferrer" target="_blank" class="pr-doc-link">${linkContent}</a>`
          );
        } else {
          innerPieces.push(linkContent);
        }
      } else if (/^<w:lastRenderedPageBreak/i.test(full)) {
        pageBreakCount += 1;
        innerPieces.push(`<hr class="pr-doc-pagebreak" data-page-break="true" />`);
      } else {
        innerPieces.push(renderRunContent(full));
      }
    }

    const contentHtml = innerPieces.join('');
    if (!contentHtml.trim()) return '';

    const pageBreakPrefix = hasPageBreakBefore ? `<hr class="pr-doc-pagebreak" data-page-break="true" />` : '';

    if (headingLevel > 0) {
      const id = `doc-heading-${headings.length + 1}`;
      const plain = contentHtml.replace(/<[^>]+>/g, '').trim();
      if (plain) {
        headings.push({ id, level: headingLevel, text: plain });
      }
      return `${pageBreakPrefix}<h${headingLevel} id="${id}" class="pr-doc-h${headingLevel}">${contentHtml}</h${headingLevel}>`;
    }

    if (isList) {
      return `${pageBreakPrefix}<div class="pr-doc-list-item"><span class="pr-doc-bullet">&bull;</span><span>${contentHtml}</span></div>`;
    }

    return `${pageBreakPrefix}<p class="pr-doc-p">${contentHtml}</p>`;
  };

  const renderTable = (tblXml: string): string => {
    const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi;
    const rowsHtml: string[] = [];
    let rm: RegExpExecArray | null;
    let isFirstRow = true;
    while ((rm = rowRe.exec(tblXml)) !== null) {
      const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi;
      const cellsHtml: string[] = [];
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi;
        const cellParts: string[] = [];
        let pm: RegExpExecArray | null;
        while ((pm = pRe.exec(cm[1])) !== null) {
          const rendered = renderParagraph(pm[0]);
          if (rendered) cellParts.push(rendered);
        }
        const tag = isFirstRow ? 'th' : 'td';
        cellsHtml.push(`<${tag}>${cellParts.join('') || '&nbsp;'}</${tag}>`);
      }
      rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
      isFirstRow = false;
    }
    return `<div class="pr-doc-table-wrap"><table class="pr-doc-table"><tbody>${rowsHtml.join('')}</tbody></table></div>`;
  };

  const bodyMatch = docXml.match(/<w:body>([\s\S]*?)<\/w:body>/i);
  const bodyXml = bodyMatch ? bodyMatch[1] : docXml;

  // Walk top-level <w:p> and <w:tbl> blocks without nesting conflict
  const htmlBlocks: string[] = [];
  let cursor = 0;
  while (cursor < bodyXml.length) {
    const nextP = bodyXml.indexOf('<w:p', cursor);
    const nextTbl = bodyXml.indexOf('<w:tbl', cursor);
    if (nextP === -1 && nextTbl === -1) break;

    if (nextTbl !== -1 && (nextP === -1 || nextTbl < nextP)) {
      // Find matching </w:tbl> with depth tracking
      const endTbl = findMatchingCloseTag(bodyXml, nextTbl, 'w:tbl');
      if (endTbl === -1) break;
      htmlBlocks.push(renderTable(bodyXml.slice(nextTbl, endTbl)));
      cursor = endTbl;
    } else {
      // Ensure tag boundary (<w:p> or <w:p ...>, not <w:pPr> or <w:pStyle>)
      const nextChar = bodyXml[nextP + 4];
      if (nextChar !== '>' && nextChar !== ' ' && nextChar !== '/') {
        cursor = nextP + 4;
        continue;
      }
      const endP = findMatchingCloseTag(bodyXml, nextP, 'w:p');
      if (endP === -1) break;
      const rendered = renderParagraph(bodyXml.slice(nextP, endP));
      if (rendered) htmlBlocks.push(rendered);
      cursor = endP;
    }
  }

  return {
    fileId,
    format: 'docx',
    fidelity: 'high',
    fidelityNote: 'Offline OOXML DOCX reader (headings, tables, lists, images, equations, headers & footers).',
    title: headings[0]?.text || displayName,
    headings,
    headers,
    footers,
    html: htmlBlocks.join('\n') || '<p class="pr-doc-empty">This document contains no visible text.</p>',
    wordCount,
    pageBreakCount,
    embeddedAssets,
    warnings,
  };
}

function findMatchingCloseTag(xml: string, startIndex: number, tagName: string): number {
  // Handle self-closing tag at startIndex
  const firstGt = xml.indexOf('>', startIndex);
  if (firstGt === -1) return -1;
  if (xml[firstGt - 1] === '/') return firstGt + 1;

  const openPrefix = `<${tagName}`;
  const closeTag = `</${tagName}>`;
  let depth = 1;
  let pos = firstGt + 1;

  while (pos < xml.length && depth > 0) {
    const nextOpen = xml.indexOf(openPrefix, pos);
    const nextClose = xml.indexOf(closeTag, pos);
    if (nextClose === -1) return -1;

    if (nextOpen !== -1 && nextOpen < nextClose) {
      const after = xml[nextOpen + openPrefix.length];
      if (after === '>' || after === ' ' || after === '/') {
        const openGt = xml.indexOf('>', nextOpen);
        if (openGt === -1) return -1;
        if (xml[openGt - 1] !== '/') {
          depth += 1;
        }
        pos = openGt + 1;
      } else {
        pos = nextOpen + openPrefix.length;
      }
    } else {
      depth -= 1;
      pos = nextClose + closeTag.length;
    }
  }
  return depth === 0 ? pos : -1;
}

function parseOdtDocument(fileId: string, filePath: string, displayName: string): WordDocumentPayload {
  const zip = RandomAccessZip.open(filePath);
  if (!zip.hasEntry('content.xml')) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This ODT file is missing content.xml or is corrupted.');
  }
  const xml = zip.readEntryText('content.xml');
  const headings: WordHeadingItem[] = [];
  const embeddedAssets: Array<{ assetKey: string; mimeType: string; name: string }> = [];
  const seenAssets = new Set<string>();
  let wordCount = 0;

  const bodyMatch = xml.match(/<office:text\b[^>]*>([\s\S]*?)<\/office:text>/i);
  const body = bodyMatch ? bodyMatch[1] : xml;

  const extractInlineText = (chunk: string): string => {
    // Handle embedded <draw:image xlink:href="Pictures/..."/>
    let out = chunk.replace(/<draw:image\b[^>]*xlink:href="([^"]+)"[^>]*\/?>/gi, (_, href) => {
      const key = href.replace(/^\/+/, '');
      if (zip.hasEntry(key)) {
        if (!seenAssets.has(key)) {
          seenAssets.add(key);
          embeddedAssets.push({ assetKey: key, mimeType: mimeFromExtension(getLowerExtension(key)), name: path.basename(key) });
        }
        return `<figure class="pr-doc-figure"><img data-reader-asset="${escapeHtml(key)}" alt="${escapeHtml(path.basename(key))}" class="pr-doc-img" /></figure>`;
      }
      return '';
    });
    // Keep image tags while escaping plain text
    const parts = out.split(/(<figure class="pr-doc-figure">[\s\S]*?<\/figure>)/gi);
    return parts
      .map((part) => {
        if (part.startsWith('<figure class="pr-doc-figure">')) return part;
        const plain = decodeXmlEntities(part.replace(/<text:line-break\s*\/>/gi, '\n').replace(/<[^>]+>/g, ''));
        if (plain.trim()) wordCount += plain.trim().split(/\s+/).length;
        return escapeHtml(plain).replace(/\n/g, '<br />');
      })
      .join('');
  };

  const blocks: string[] = [];
  const blockRe =
    /<text:h\b([^>]*)>([\s\S]*?)<\/text:h>|<text:p\b[^>]*>([\s\S]*?)<\/text:p>|<table:table\b[^>]*>([\s\S]*?)<\/table:table>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(body)) !== null) {
    if (m[1] !== undefined && m[2] !== undefined) {
      const level = Math.max(1, Math.min(6, Number(getXmlAttr(m[1], 'text:outline-level')) || 2));
      const inner = extractInlineText(m[2]);
      const plain = inner.replace(/<[^>]+>/g, '').trim();
      if (plain) {
        const id = `doc-heading-${headings.length + 1}`;
        headings.push({ id, level, text: plain });
        blocks.push(`<h${level} id="${id}" class="pr-doc-h${level}">${inner}</h${level}>`);
      }
    } else if (m[3] !== undefined) {
      const inner = extractInlineText(m[3]);
      if (inner.trim()) blocks.push(`<p class="pr-doc-p">${inner}</p>`);
    } else if (m[4] !== undefined) {
      const rows: string[] = [];
      const rowRe = /<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/gi;
      let rm: RegExpExecArray | null;
      let first = true;
      while ((rm = rowRe.exec(m[4])) !== null) {
        const cells: string[] = [];
        const cellRe = /<table:table-cell\b[^>]*>([\s\S]*?)<\/table:table-cell>/gi;
        let cm: RegExpExecArray | null;
        while ((cm = cellRe.exec(rm[1])) !== null) {
          const tag = first ? 'th' : 'td';
          cells.push(`<${tag}>${extractInlineText(cm[1]) || '&nbsp;'}</${tag}>`);
        }
        rows.push(`<tr>${cells.join('')}</tr>`);
        first = false;
      }
      blocks.push(`<div class="pr-doc-table-wrap"><table class="pr-doc-table"><tbody>${rows.join('')}</tbody></table></div>`);
    }
  }

  return {
    fileId,
    format: 'odt',
    fidelity: 'high',
    fidelityNote: 'Offline OpenDocument Text (ODT) reader.',
    title: headings[0]?.text || displayName,
    headings,
    headers: [],
    footers: [],
    html: blocks.join('\n') || '<p class="pr-doc-empty">This ODT document contains no visible text.</p>',
    wordCount,
    pageBreakCount: 0,
    embeddedAssets,
    warnings: [],
  };
}

function parseRtfDocument(fileId: string, filePath: string, displayName: string): WordDocumentPayload {
  const stat = fs.statSync(filePath);
  if (stat.size > 32 * 1024 * 1024) {
    throw new DocumentReaderError('DOCUMENT_TOO_LARGE', 'RTF document exceeds 32 MB structured preview cap.');
  }
  const raw = fs.readFileSync(filePath, 'latin1');
  if (!raw.trimStart().startsWith('{\\rtf')) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This file does not start with a valid RTF header.');
  }

  const skipGroups = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'listtable',
    'listoverridetable',
    'rsidtbl',
    'themedata',
    'colorschememapping',
    'datastore',
  ]);

  interface RtfState {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    skip: boolean;
    uc: number;
  }

  const stack: RtfState[] = [{ bold: false, italic: false, underline: false, skip: false, uc: 1 }];
  let current = stack[0];
  let out = '';
  let plainTextAccum = '';
  let i = 0;

  const appendChar = (ch: string) => {
    if (current.skip) return;
    plainTextAccum += ch;
    let html = escapeHtml(ch);
    if (current.underline) html = `<u>${html}</u>`;
    if (current.italic) html = `<em>${html}</em>`;
    if (current.bold) html = `<strong>${html}</strong>`;
    out += html;
  };

  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '{') {
      const nextState: RtfState = { ...current };
      stack.push(nextState);
      current = nextState;
      i += 1;
      // Check ignorable destination \*
      if (raw[i] === '\\' && raw[i + 1] === '*') {
        current.skip = true;
        i += 2;
      }
      continue;
    }
    if (ch === '}') {
      stack.pop();
      current = stack[stack.length - 1] || { bold: false, italic: false, underline: false, skip: false, uc: 1 };
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const next = raw[i + 1];
      if (next === '\\' || next === '{' || next === '}') {
        appendChar(next);
        i += 2;
        continue;
      }
      if (next === '~') {
        appendChar('\u00A0');
        i += 2;
        continue;
      }
      if (next === '\'') {
        const hex = raw.slice(i + 2, i + 4);
        const code = parseInt(hex, 16);
        if (Number.isFinite(code)) appendChar(String.fromCharCode(code));
        i += 4;
        continue;
      }
      // Read control word + optional signed numeric parameter
      let j = i + 1;
      while (j < raw.length && /[A-Za-z]/.test(raw[j])) j += 1;
      const word = raw.slice(i + 1, j);
      let numStart = j;
      if (raw[j] === '-') j += 1;
      while (j < raw.length && /[0-9]/.test(raw[j])) j += 1;
      const paramStr = raw.slice(numStart, j);
      const param = paramStr.length > 0 ? Number(paramStr) : null;
      if (raw[j] === ' ') j += 1;
      i = j;

      if (skipGroups.has(word)) {
        current.skip = true;
      } else if (word === 'uc' && param !== null) {
        current.uc = Math.max(0, param);
      } else if (word === 'u' && param !== null) {
        const code = param < 0 ? param + 65536 : param;
        appendChar(String.fromCodePoint(code));
        // Skip replacement characters according to \ucN
        let skipped = 0;
        while (skipped < current.uc && i < raw.length) {
          if (raw[i] === '\\' && raw[i + 1] === '\'') i += 4;
          else i += 1;
          skipped += 1;
        }
      } else if (word === 'b') {
        current.bold = param !== 0;
      } else if (word === 'i') {
        current.italic = param !== 0;
      } else if (word === 'ul') {
        current.underline = param !== 0;
      } else if (word === 'ulnone') {
        current.underline = false;
      } else if (word === 'par' || word === 'line' || word === 'row') {
        if (!current.skip) {
          out += '</p><p class="pr-doc-p">';
          plainTextAccum += ' ';
        }
      } else if (word === 'tab' || word === 'cell') {
        if (!current.skip) {
          out += '&emsp;';
          plainTextAccum += ' ';
        }
      }
      continue;
    }

    appendChar(ch);
    i += 1;
  }

  const wordCount = plainTextAccum.trim() ? plainTextAccum.trim().split(/\s+/).length : 0;
  return {
    fileId,
    format: 'rtf',
    fidelity: 'high',
    fidelityNote: 'Offline Rich Text Format (RTF) reader.',
    title: displayName,
    headings: [],
    headers: [],
    footers: [],
    html: `<p class="pr-doc-p">${out}</p>`,
    wordCount,
    pageBreakCount: 0,
    embeddedAssets: [],
    warnings: [],
  };
}

function parseLegacyDocDocument(fileId: string, filePath: string, displayName: string): WordDocumentPayload {
  // Some .doc files are actually RTF or DOCX renamed; detect gracefully
  const fd = fs.openSync(filePath, 'r');
  const head = Buffer.allocUnsafe(8);
  try {
    fs.readSync(fd, head, 0, 8, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (head.subarray(0, 5).toString('latin1') === '{\\rtf') {
    return parseRtfDocument(fileId, filePath, displayName);
  }
  if (head[0] === 0x50 && head[1] === 0x4b) {
    return parseDocxDocument(fileId, filePath, displayName);
  }
  if (!isOle2File(filePath)) {
    throw new DocumentReaderError(
      'UNSUPPORTED_FORMAT',
      'This legacy .doc file is not a recognized Word 97-2003 binary container or is corrupted.'
    );
  }

  const paragraphs = extractReadableRunsFromLegacyBinary(filePath);
  if (paragraphs.length === 0) {
    throw new DocumentReaderError(
      'UNSUPPORTED_FORMAT',
      'Unable to extract readable text from this legacy binary .doc file. Convert to DOCX or PDF for full layout rendering.'
    );
  }

  const wordCount = paragraphs.reduce((acc, p) => acc + p.split(/\s+/).filter(Boolean).length, 0);
  return {
    fileId,
    format: 'doc',
    fidelity: 'simplified',
    fidelityNote:
      'Simplified Document Content Extraction (legacy binary Word 97-2003 .doc). Convert to DOCX or PDF for exact visual formatting.',
    title: displayName,
    headings: [],
    headers: [],
    footers: [],
    html: paragraphs.map((p) => `<p class="pr-doc-p">${escapeHtml(p)}</p>`).join('\n'),
    wordCount,
    pageBreakCount: 0,
    embeddedAssets: [],
    warnings: [
      'Legacy binary .doc formatting, layout grids, and embedded images are omitted in simplified extraction mode.',
    ],
  };
}

export function parseWordDocument(
  fileId: string,
  filePath: string,
  displayName: string
): WordDocumentPayload {
  let ext = getLowerExtension(displayName);
  if (ext !== 'docx' && ext !== 'odt' && ext !== 'rtf' && ext !== 'doc') {
    const sniffed = sniffFileSignatureAndKind(filePath, displayName);
    if (sniffed.detectedMimeType === 'application/rtf') ext = 'rtf';
    else if (sniffed.detectedMimeType === 'application/vnd.oasis.opendocument.text') ext = 'odt';
    else if (sniffed.detectedMimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') ext = 'docx';
    else if (sniffed.detectedMimeType === 'application/msword') ext = 'doc';
  }
  try {
    if (ext === 'docx') return parseDocxDocument(fileId, filePath, displayName);
    if (ext === 'odt') return parseOdtDocument(fileId, filePath, displayName);
    if (ext === 'rtf') return parseRtfDocument(fileId, filePath, displayName);
    if (ext === 'doc') return parseLegacyDocDocument(fileId, filePath, displayName);
    throw new DocumentReaderError('UNSUPPORTED_FORMAT', `Unsupported Word document format ".${ext}".`);
  } catch (err) {
    if (err instanceof DocumentReaderError) throw err;
    if (err instanceof ZipReaderError) {
      if (err.code === 'ENCRYPTED_ARCHIVE') {
        throw new DocumentReaderError('ENCRYPTED_DOCUMENT', err.message, 422);
      }
      if (err.code === 'ARCHIVE_TOO_LARGE') {
        throw new DocumentReaderError('DOCUMENT_TOO_LARGE', err.message, 413);
      }
      throw new DocumentReaderError('INVALID_DOCUMENT', err.message, 422);
    }
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      err instanceof Error ? err.message : 'Unable to parse document.'
    );
  }
}

/* =========================================================================
 * 8. SPREADSHEET READER (.XLSX, .XLSM, .ODS, .CSV, .TSV, .XLS) — 100,000+ ROWS
 * ========================================================================= */

function parseCsvLineFast(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

async function getOrBuildCsvIndex(fileId: string, filePath: string, ext: string): Promise<CsvIndexCacheEntry> {
  const key = fileCacheKey(fileId, filePath);
  const cached = csvIndexCache.get(key);
  if (cached) return cached;

  const delimiter = ext === 'tsv' ? '\t' : ',';
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const detected = detectFileEncoding(fd, stat.size);
  fs.closeSync(fd);

  const encoding: BufferEncoding =
    detected.encoding === 'utf-16le' ? 'utf16le' : detected.encoding === 'latin1' ? 'latin1' : 'utf8';
  const checkpointStride = 256;
  const checkpoints: number[] = [detected.bomBytes];
  let totalRows = 0;
  let maxCols = 0;
  let headers: string[] = [];

  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { start: detected.bomBytes, highWaterMark: 256 * 1024 });
    let bytePos = detected.bomBytes;
    let inQuotes = false;
    let firstLineBuf = '';
    let firstLineDone = false;
    let colsInRow = 1;
    let lastByte = -1;

    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      const delimByte = delimiter.charCodeAt(0);
      for (let i = 0; i < buf.length; i += 1) {
        const b = buf[i];
        lastByte = b;
        if (!firstLineDone && firstLineBuf.length < 32768 && b !== 0x0d && b !== 0x0a) {
          firstLineBuf += String.fromCharCode(b);
        }
        if (b === 0x22) {
          // quote
          inQuotes = !inQuotes;
        } else if (!inQuotes && b === delimByte) {
          colsInRow += 1;
        } else if (!inQuotes && b === 0x0a) {
          if (!firstLineDone) {
            firstLineDone = true;
            headers = parseCsvLineFast(firstLineBuf, delimiter);
          }
          if (colsInRow > maxCols) maxCols = colsInRow;
          colsInRow = 1;
          totalRows += 1;
          const nextOffset = bytePos + i + 1;
          if (totalRows % checkpointStride === 0) {
            checkpoints.push(nextOffset);
          }
        }
      }
      bytePos += buf.length;
    });

    stream.on('end', () => {
      if (lastByte !== -1 && lastByte !== 0x0a) {
        if (!firstLineDone && firstLineBuf.length > 0) {
          headers = parseCsvLineFast(firstLineBuf, delimiter);
        }
        if (colsInRow > maxCols) maxCols = colsInRow;
        if (stat.size > detected.bomBytes) totalRows += 1;
      }
      resolve();
    });
    stream.on('error', reject);
  });

  const entry: CsvIndexCacheEntry = {
    delimiter,
    encoding,
    bomBytes: detected.bomBytes,
    totalRows,
    maxCols: Math.max(maxCols, headers.length, 1),
    headers,
    checkpointStride,
    checkpoints,
  };
  csvIndexCache.set(key, entry);
  return entry;
}

function readCsvWindowFromDisk(
  filePath: string,
  idx: CsvIndexCacheEntry,
  startRow: number,
  rowCount: number,
  startCol: number,
  colCount: number
): Array<{ rowIndex: number; cells: SpreadsheetCellValue[] }> {
  const safeStart = Math.max(0, Math.min(startRow, idx.totalRows));
  const safeEnd = Math.min(idx.totalRows, safeStart + rowCount);
  if (safeStart >= safeEnd) return [];

  const cpStartIndex = Math.floor(safeStart / idx.checkpointStride);
  const cpEndIndex = Math.min(
    idx.checkpoints.length - 1,
    Math.floor(safeEnd / idx.checkpointStride) + 1
  );

  const byteStart = idx.checkpoints[cpStartIndex] ?? idx.bomBytes;
  const stat = fs.statSync(filePath);
  const hasEndCp = cpEndIndex < idx.checkpoints.length && cpEndIndex * idx.checkpointStride >= safeEnd;
  const byteEnd = hasEndCp
    ? idx.checkpoints[cpEndIndex]
    : Math.min(stat.size, byteStart + Math.max(2 * 1024 * 1024, rowCount * 4096));

  const readLen = Math.max(0, byteEnd - byteStart);
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(readLen);
  try {
    if (readLen > 0) fs.readSync(fd, buf, 0, readLen, byteStart);
  } finally {
    fs.closeSync(fd);
  }

  const text = buf.toString(idx.encoding);
  const rows: Array<{ rowIndex: number; cells: SpreadsheetCellValue[] }> = [];
  let currentRowIndex = cpStartIndex * idx.checkpointStride;

  let line = '';
  let inQuotes = false;
  const flushLine = () => {
    if (currentRowIndex >= safeStart && currentRowIndex < safeEnd) {
      const parsed = parseCsvLineFast(line.replace(/\r$/, ''), idx.delimiter);
      const sliced = parsed.slice(startCol, startCol + colCount).map((val) => ({ v: val }));
      rows.push({ rowIndex: currentRowIndex, cells: sliced });
    }
    currentRowIndex += 1;
    line = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      line += ch;
    } else if (!inQuotes && ch === '\n') {
      flushLine();
      if (currentRowIndex >= safeEnd) break;
    } else {
      line += ch;
    }
  }
  if (line.length > 0 && currentRowIndex < safeEnd) {
    flushLine();
  }

  return rows;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9$]/g, '').toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i += 1) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, n - 1);
}

async function parseXlsxWorkbook(filePath: string): Promise<ParsedSpreadsheetCacheEntry> {
  const zip = RandomAccessZip.open(filePath);
  const hasMacrosIgnored = zip.entries.some((e) => /vbaProject\.bin$/i.test(e.name));
  const warnings: string[] = [];
  if (hasMacrosIgnored) {
    warnings.push('VBA macros (vbaProject.bin) were detected and permanently ignored for offline security.');
  }

  if (!zip.hasEntry('xl/workbook.xml')) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This Excel file is missing xl/workbook.xml or is corrupted.');
  }

  // 1. Parse Shared Strings Table (streaming-friendly regex over xl/sharedStrings.xml)
  const sharedStrings: string[] = [];
  if (zip.hasEntry('xl/sharedStrings.xml')) {
    const sstStream = zip.createEntryReadStream('xl/sharedStrings.xml', 128 * 1024 * 1024);
    let carry = '';
    await new Promise<void>((resolve, reject) => {
      sstStream.on('data', (chunk: Buffer | string) => {
        const str = carry + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
        const parts = str.split('</si>');
        carry = parts.pop() || '';
        for (const si of parts) {
          const tParts: string[] = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
          let tm: RegExpExecArray | null;
          while ((tm = tRe.exec(si)) !== null) {
            tParts.push(decodeXmlEntities(tm[1]));
          }
          sharedStrings.push(tParts.join(''));
        }
      });
      sstStream.on('end', resolve);
      sstStream.on('error', reject);
    });
  }

  // 2. Parse workbook sheets & rels
  const wbXml = zip.readEntryText('xl/workbook.xml');
  const relsXml = zip.hasEntry('xl/_rels/workbook.xml.rels')
    ? zip.readEntryText('xl/_rels/workbook.xml.rels')
    : '';
  const rels = parseRelationshipsXml(relsXml);

  const sheetDefs: Array<{ name: string; targetPath: string }> = [];
  const sheetRe = /<sheet\b([^>]*?)\/?\s*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    const name = getXmlAttr(sm[1], 'name') || `Sheet ${sheetDefs.length + 1}`;
    const rId = getXmlAttr(sm[1], 'r:id');
    const rel = rId ? rels.get(rId) : undefined;
    if (rel) {
      sheetDefs.push({ name, targetPath: resolveZipRelativePath('xl', rel.target) });
    }
  }

  if (sheetDefs.length === 0) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'No worksheets found inside this Excel workbook.');
  }

  const sheets: ParsedSpreadsheetSheet[] = [];
  const MAX_ROWS_PER_SHEET = 250_000;

  for (let sIdx = 0; sIdx < sheetDefs.length; sIdx += 1) {
    const def = sheetDefs[sIdx];
    if (!zip.hasEntry(def.targetPath)) continue;

    const rows: SpreadsheetCellValue[][] = [];
    let maxCols = 0;
    let frozenRows = 0;
    let frozenCols = 0;

    // Stream-parse worksheet XML row-by-row so 100,000+ rows stay fast and memory-bounded
    const wsStream = zip.createEntryReadStream(def.targetPath, 256 * 1024 * 1024);
    let carry = '';
    let checkedPane = false;

    await new Promise<void>((resolve, reject) => {
      wsStream.on('data', (chunk: Buffer | string) => {
        const text = carry + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
        if (!checkedPane) {
          const paneMatch = text.match(/<pane\b([^>]*?)\/?>/i);
          if (paneMatch) {
            frozenRows = Math.max(0, Math.min(20, Number(getXmlAttr(paneMatch[1], 'ySplit')) || 0));
            frozenCols = Math.max(0, Math.min(10, Number(getXmlAttr(paneMatch[1], 'xSplit')) || 0));
            checkedPane = true;
          } else if (text.includes('<sheetData')) {
            checkedPane = true;
          }
        }

        const parts = text.split('</row>');
        carry = parts.pop() || '';

        for (const rowChunk of parts) {
          if (rows.length >= MAX_ROWS_PER_SHEET) continue;
          const rowStart = rowChunk.lastIndexOf('<row');
          if (rowStart === -1) continue;
          const rowXml = rowChunk.slice(rowStart);
          const rowCells: SpreadsheetCellValue[] = [];
          let colCursor = 0;

          const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
          let cm: RegExpExecArray | null;
          while ((cm = cellRe.exec(rowXml)) !== null) {
            const attrs = cm[1];
            const inner = cm[2] || '';
            const ref = getXmlAttr(attrs, 'r');
            const cType = getXmlAttr(attrs, 't') || '';
            const targetCol = ref ? colRefToIndex(ref) : colCursor;
            colCursor = targetCol + 1;

            if (targetCol > 500) continue; // Cap sparse runaway column refs

            let formula: string | undefined;
            const fMatch = inner.match(/<f\b[^>]*>([\s\S]*?)<\/f>/i);
            if (fMatch) {
              const rawF = decodeXmlEntities(fMatch[1]).trim();
              if (rawF) formula = rawF.startsWith('=') ? rawF : `=${rawF}`;
            }

            let val = '';
            if (cType === 'inlineStr') {
              const tParts: string[] = [];
              const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
              let tm: RegExpExecArray | null;
              while ((tm = tRe.exec(inner)) !== null) {
                tParts.push(decodeXmlEntities(tm[1]));
              }
              val = tParts.join('');
            } else {
              const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
              if (vMatch) {
                const rawV = decodeXmlEntities(vMatch[1]);
                if (cType === 's') {
                  const sIndex = Number(rawV);
                  val = sharedStrings[sIndex] ?? '';
                } else if (cType === 'b') {
                  val = rawV === '1' ? 'TRUE' : 'FALSE';
                } else {
                  val = rawV;
                }
              }
            }

            while (rowCells.length < targetCol) {
              rowCells.push({ v: '' });
            }
            const cellObj: SpreadsheetCellValue = { v: val };
            if (formula) cellObj.f = formula;
            if (cType === 'b') cellObj.t = 'b';
            else if (cType === 'e') cellObj.t = 'e';
            else if (cType === 's' || cType === 'inlineStr' || cType === 'str') cellObj.t = 's';
            else if (val !== '' && Number.isFinite(Number(val))) cellObj.t = 'n';
            rowCells[targetCol] = cellObj;
          }

          if (rowCells.length > maxCols) maxCols = rowCells.length;
          rows.push(rowCells);
        }
      });
      wsStream.on('end', resolve);
      wsStream.on('error', reject);
    });

    sheets.push({
      meta: {
        index: sIdx,
        name: def.name,
        rowCount: rows.length,
        colCount: Math.max(1, maxCols),
        frozenRows: frozenRows || (rows.length > 1 ? 1 : 0),
        frozenCols,
      },
      rows,
    });
  }

  return {
    format: 'xlsx',
    fidelity: 'high',
    fidelityNote:
      'Offline OOXML Excel reader (multi-sheet, stored values & raw formulas; macros & external links disabled).',
    hasMacrosIgnored,
    warnings,
    sheets,
  };
}

function parseOdsWorkbook(filePath: string): ParsedSpreadsheetCacheEntry {
  const zip = RandomAccessZip.open(filePath);
  if (!zip.hasEntry('content.xml')) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This ODS file is missing content.xml.');
  }
  const xml = zip.readEntryText('content.xml');
  const sheets: ParsedSpreadsheetSheet[] = [];
  const tableRe = /<table:table\b([^>]*)>([\s\S]*?)<\/table:table>/gi;
  let tm: RegExpExecArray | null;
  let sIdx = 0;

  while ((tm = tableRe.exec(xml)) !== null) {
    const name = getXmlAttr(tm[1], 'table:name') || `Sheet ${sIdx + 1}`;
    const body = tm[2];
    const rows: SpreadsheetCellValue[][] = [];
    let maxCols = 0;

    const rowRe = /<table:table-row\b([^>]*)>([\s\S]*?)<\/table:table-row>/gi;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(body)) !== null && rows.length < 50_000) {
      const rowRepeat = Math.min(50, Math.max(1, Number(getXmlAttr(rm[1], 'table:number-rows-repeated')) || 1));
      const rowCells: SpreadsheetCellValue[] = [];
      const cellRe = /<table:table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/gi;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rm[2])) !== null && rowCells.length < 256) {
        const attrs = cm[1];
        const inner = cm[2] || '';
        const colRepeat = Math.min(64, Math.max(1, Number(getXmlAttr(attrs, 'table:number-columns-repeated')) || 1));
        const formulaAttr = getXmlAttr(attrs, 'table:formula');
        const text = decodeXmlEntities(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
        const cell: SpreadsheetCellValue = { v: text };
        if (formulaAttr) cell.f = formulaAttr.replace(/^of:/i, '');
        if (!text && !formulaAttr && colRepeat > 16) {
          // Skip trailing empty sparse repeated cells
          continue;
        }
        for (let r = 0; r < colRepeat && rowCells.length < 256; r += 1) {
          rowCells.push({ ...cell });
        }
      }
      if (rowCells.some((c) => c.v || c.f)) {
        if (rowCells.length > maxCols) maxCols = rowCells.length;
        for (let r = 0; r < rowRepeat && rows.length < 50_000; r += 1) {
          rows.push(rowCells);
        }
      }
    }

    sheets.push({
      meta: {
        index: sIdx,
        name,
        rowCount: rows.length,
        colCount: Math.max(1, maxCols),
        frozenRows: rows.length > 1 ? 1 : 0,
        frozenCols: 0,
      },
      rows,
    });
    sIdx += 1;
  }

  return {
    format: 'ods',
    fidelity: 'high',
    fidelityNote: 'Offline OpenDocument Spreadsheet (ODS) reader.',
    hasMacrosIgnored: false,
    warnings: [],
    sheets,
  };
}

function parseLegacyXlsWorkbook(filePath: string): ParsedSpreadsheetCacheEntry {
  if (!isOle2File(filePath)) {
    throw new DocumentReaderError(
      'UNSUPPORTED_FORMAT',
      'This legacy .xls file is not a valid Excel 97-2003 binary workbook or is corrupted.'
    );
  }
  const strings = extractReadableRunsFromLegacyBinary(filePath);
  if (strings.length === 0) {
    throw new DocumentReaderError(
      'UNSUPPORTED_FORMAT',
      'Unable to extract readable cell values from this legacy .xls workbook. Convert to XLSX or CSV for full spreadsheet viewing.'
    );
  }
  const rows: SpreadsheetCellValue[][] = strings.map((val, idx) => [{ v: String(idx + 1), t: 'n' }, { v: val, t: 's' }]);
  return {
    format: 'xls',
    fidelity: 'simplified',
    fidelityNote:
      'Simplified Spreadsheet Content Extraction (legacy binary Excel 97-2003 .xls). Convert to XLSX or CSV for full grid and formula fidelity.',
    hasMacrosIgnored: true,
    warnings: [
      'Legacy binary .xls cell coordinates and formulas cannot be reconstructed reliably without full BIFF decoding; extracted text strings are listed sequentially.',
    ],
    sheets: [
      {
        meta: {
          index: 0,
          name: 'Extracted Values',
          rowCount: rows.length,
          colCount: 2,
          frozenRows: 0,
          frozenCols: 0,
        },
        rows,
      },
    ],
  };
}

async function getOrParseWorkbook(
  fileId: string,
  filePath: string,
  ext: string
): Promise<ParsedSpreadsheetCacheEntry> {
  const key = fileCacheKey(fileId, filePath);
  const cached = spreadsheetCache.get(key);
  if (cached) return cached;

  let parsed: ParsedSpreadsheetCacheEntry;
  if (ext === 'xlsx' || ext === 'xlsm') {
    parsed = await parseXlsxWorkbook(filePath);
  } else if (ext === 'ods') {
    parsed = parseOdsWorkbook(filePath);
  } else if (ext === 'xls') {
    parsed = parseLegacyXlsWorkbook(filePath);
  } else {
    throw new DocumentReaderError('UNSUPPORTED_FORMAT', `Unsupported spreadsheet format ".${ext}".`);
  }
  spreadsheetCache.set(key, parsed);
  return parsed;
}

function resolveSpreadsheetExt(filePath: string, displayName: string): string {
  const ext = getLowerExtension(displayName);
  if (ext === 'xlsx' || ext === 'xlsm' || ext === 'ods' || ext === 'csv' || ext === 'tsv' || ext === 'xls') {
    return ext;
  }
  const sniffed = sniffFileSignatureAndKind(filePath, displayName);
  if (sniffed.detectedMimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  if (sniffed.detectedMimeType === 'application/vnd.oasis.opendocument.spreadsheet') return 'ods';
  if (sniffed.detectedMimeType === 'application/vnd.ms-excel') return 'xls';
  if (sniffed.detectedMimeType === 'text/tab-separated-values') return 'tsv';
  if (sniffed.detectedMimeType === 'text/csv') return 'csv';
  return ext;
}

export async function getSpreadsheetMeta(
  fileId: string,
  filePath: string,
  displayName: string
): Promise<SpreadsheetMetaPayload> {
  const ext = resolveSpreadsheetExt(filePath, displayName);
  try {
    if (ext === 'csv' || ext === 'tsv') {
      const idx = await getOrBuildCsvIndex(fileId, filePath, ext);
      return {
        fileId,
        format: ext === 'tsv' ? 'tsv' : 'csv',
        fidelity: 'high',
        fidelityNote: `Offline streaming ${ext.toUpperCase()} reader with disk-offset pagination (supports 100,000+ rows).`,
        sheets: [
          {
            index: 0,
            name: path.basename(displayName),
            rowCount: idx.totalRows,
            colCount: idx.maxCols,
            frozenRows: idx.totalRows > 1 ? 1 : 0,
            frozenCols: 0,
          },
        ],
        hasMacrosIgnored: false,
        warnings: [],
      };
    }
    const wb = await getOrParseWorkbook(fileId, filePath, ext);
    return {
      fileId,
      format: wb.format,
      fidelity: wb.fidelity,
      fidelityNote: wb.fidelityNote,
      sheets: wb.sheets.map((s) => s.meta),
      hasMacrosIgnored: wb.hasMacrosIgnored,
      warnings: wb.warnings,
    };
  } catch (err) {
    if (err instanceof DocumentReaderError) throw err;
    if (err instanceof ZipReaderError) {
      throw new DocumentReaderError(
        err.code === 'ENCRYPTED_ARCHIVE' ? 'ENCRYPTED_DOCUMENT' : 'INVALID_DOCUMENT',
        err.message,
        err.code === 'ARCHIVE_TOO_LARGE' ? 413 : 422
      );
    }
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      err instanceof Error ? err.message : 'Unable to parse spreadsheet.'
    );
  }
}

export async function getSpreadsheetRows(
  fileId: string,
  filePath: string,
  displayName: string,
  options: { sheet?: string; startRow?: number; rowCount?: number; startCol?: number; colCount?: number }
): Promise<SpreadsheetRowsPayload> {
  const ext = resolveSpreadsheetExt(filePath, displayName);
  const startRow = Math.max(0, Number(options.startRow) || 0);
  const rowCount = Math.max(1, Math.min(500, Number(options.rowCount) || 100));
  const startCol = Math.max(0, Number(options.startCol) || 0);
  const colCount = Math.max(1, Math.min(100, Number(options.colCount) || 40));

  if (ext === 'csv' || ext === 'tsv') {
    const idx = await getOrBuildCsvIndex(fileId, filePath, ext);
    const rows = readCsvWindowFromDisk(filePath, idx, startRow, rowCount, startCol, colCount);
    const headers: string[] = [];
    for (let c = startCol; c < Math.min(idx.maxCols, startCol + colCount); c += 1) {
      headers.push(columnIndexToLetter(c));
    }
    return {
      fileId,
      sheetName: path.basename(displayName),
      startRow,
      rowCount: rows.length,
      totalRows: idx.totalRows,
      startCol,
      colCount: headers.length,
      totalCols: idx.maxCols,
      headers,
      rows,
    };
  }

  const wb = await getOrParseWorkbook(fileId, filePath, ext);
  const sheet =
    (options.sheet ? wb.sheets.find((s) => s.meta.name === options.sheet) : undefined) || wb.sheets[0];
  if (!sheet) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'Requested worksheet not found.');
  }

  const sliceEnd = Math.min(sheet.rows.length, startRow + rowCount);
  const rows: Array<{ rowIndex: number; cells: SpreadsheetCellValue[] }> = [];
  for (let r = startRow; r < sliceEnd; r += 1) {
    const rawRow = sheet.rows[r] || [];
    rows.push({
      rowIndex: r,
      cells: rawRow.slice(startCol, startCol + colCount),
    });
  }
  const headers: string[] = [];
  for (let c = startCol; c < Math.min(sheet.meta.colCount, startCol + colCount); c += 1) {
    headers.push(columnIndexToLetter(c));
  }

  return {
    fileId,
    sheetName: sheet.meta.name,
    startRow,
    rowCount: rows.length,
    totalRows: sheet.meta.rowCount,
    startCol,
    colCount: headers.length,
    totalCols: sheet.meta.colCount,
    headers,
    rows,
  };
}

export async function searchSpreadsheet(
  fileId: string,
  filePath: string,
  displayName: string,
  query: string,
  sheetFilter?: string,
  maxMatches = 100
): Promise<SpreadsheetSearchPayload> {
  const needle = query.trim().toLowerCase();
  if (!needle) return { fileId, query, matches: [], capped: false };

  const ext = resolveSpreadsheetExt(filePath, displayName);
  const matches: SpreadsheetSearchMatch[] = [];
  let capped = false;

  if (ext === 'csv' || ext === 'tsv') {
    const idx = await getOrBuildCsvIndex(fileId, filePath, ext);
    const sheetName = path.basename(displayName);
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createReadStream(filePath, { start: idx.bomBytes, highWaterMark: 256 * 1024 });
      let carry = '';
      let rowIndex = 0;
      stream.on('data', (chunk: Buffer | string) => {
        if (capped) return;
        const text = carry + (typeof chunk === 'string' ? chunk : chunk.toString(idx.encoding));
        const lines = text.split('\n');
        carry = lines.pop() || '';
        for (const rawLine of lines) {
          if (rawLine.toLowerCase().includes(needle)) {
            const cells = parseCsvLineFast(rawLine.replace(/\r$/, ''), idx.delimiter);
            for (let c = 0; c < cells.length; c += 1) {
              if (cells[c].toLowerCase().includes(needle)) {
                if (matches.length < maxMatches) {
                  matches.push({
                    sheetName,
                    rowIndex,
                    colIndex: c,
                    cellRef: `${columnIndexToLetter(c)}${rowIndex + 1}`,
                    value: cells[c],
                  });
                } else {
                  capped = true;
                  stream.destroy();
                  break;
                }
              }
            }
          }
          rowIndex += 1;
        }
      });
      stream.on('end', () => resolve());
      stream.on('close', () => resolve());
      stream.on('error', reject);
    });
    return { fileId, query, matches, capped };
  }

  const wb = await getOrParseWorkbook(fileId, filePath, ext);
  const targetSheets = sheetFilter ? wb.sheets.filter((s) => s.meta.name === sheetFilter) : wb.sheets;
  outer: for (const sheet of targetSheets) {
    for (let r = 0; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r];
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (
          cell &&
          (cell.v.toLowerCase().includes(needle) || (cell.f && cell.f.toLowerCase().includes(needle)))
        ) {
          if (matches.length >= maxMatches) {
            capped = true;
            break outer;
          }
          matches.push({
            sheetName: sheet.meta.name,
            rowIndex: r,
            colIndex: c,
            cellRef: `${columnIndexToLetter(c)}${r + 1}`,
            value: cell.v,
            formula: cell.f,
          });
        }
      }
    }
  }
  return { fileId, query, matches, capped };
}

/* =========================================================================
 * 9. POWERPOINT / PRESENTATION READER (.PPTX, .PPTM, .ODP, .PPT) — LAZY PER-SLIDE
 * ========================================================================= */

function extractSlideTextSnippets(slideXml: string): { title: string; snippet: string; imageCount: number } {
  const paragraphs: string[] = [];
  const pRe = /<(?:[a-z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?p>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(slideXml)) !== null) {
    const texts: string[] = [];
    const tRe = /<(?:[a-z0-9_-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?t>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(pm[1])) !== null) {
      texts.push(decodeXmlEntities(tm[1]));
    }
    const line = texts.join('').trim();
    if (line) paragraphs.push(line);
  }
  const imageCount = (slideXml.match(/<(?:[a-z0-9_-]+:)?blip\b/gi) || []).length;
  return {
    title: paragraphs[0]?.slice(0, 120) || '',
    snippet: paragraphs.slice(1, 3).join(' · ').slice(0, 160),
    imageCount,
  };
}

function resolvePptxPresentationXmlPath(zip: RandomAccessZip): string | null {
  const standard = zip.getEntry('ppt/presentation.xml');
  if (standard) return standard.name;
  const rootRelsEntry = zip.getEntry('_rels/.rels');
  if (rootRelsEntry) {
    try {
      const rootRels = parseRelationshipsXml(zip.readEntryText(rootRelsEntry.name, 512 * 1024));
      for (const rel of rootRels.values()) {
        if (/officeDocument/i.test(rel.type) || /presentation[^/]*\.xml$/i.test(rel.target)) {
          const resolved = resolveExistingZipTarget(zip, '', rel.target);
          if (!resolved || /^(word|xl)\//i.test(resolved)) continue;
          if (/presentation/i.test(resolved)) return resolved;
          try {
            const headXml = zip.readEntryText(resolved, 32 * 1024);
            if (/<(?:[a-z0-9_-]+:)?presentation\b/i.test(headXml)) return resolved;
          } catch {
            // ignore non-text/unreadable target
          }
        }
      }
    } catch {
      // ignore fallback errors
    }
  }
  const match = zip.entries.find((e) => /(?:^|\/)presentation\.xml$/i.test(e.name));
  return match ? match.name : null;
}

function isOdpArchive(zip: RandomAccessZip): boolean {
  if (zip.hasEntry('mimetype')) {
    try {
      const mime = zip.readEntryText('mimetype', 256).trim().toLowerCase();
      if (mime === 'application/vnd.oasis.opendocument.presentation') return true;
    } catch {
      // ignore
    }
  }
  if (zip.hasEntry('content.xml')) {
    try {
      const head = zip.readEntryText('content.xml', 64 * 1024);
      if (/<(?:[a-z0-9_-]+:)?presentation\b/i.test(head)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function toSlideRelsPath(slidePath: string): string {
  const dir = path.posix.dirname(slidePath);
  const base = path.posix.basename(slidePath);
  return dir && dir !== '.' ? `${dir}/_rels/${base}.rels` : `_rels/${base}.rels`;
}

function getOrLoadSlidesMeta(
  fileId: string,
  filePath: string,
  displayName: string
): ParsedPptxMetaCacheEntry {
  const key = fileCacheKey(fileId, filePath);
  const cached = slidesMetaCache.get(key);
  if (cached) return cached;

  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This presentation file is empty (0 bytes).');
  }

  let ext = getLowerExtension(displayName);
  const fd = fs.openSync(filePath, 'r');
  const head = Buffer.allocUnsafe(Math.min(512, stat.size));
  try {
    fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }

  const isZipHeader = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05);
  const isOleHeader = head.length >= 8 && head.subarray(0, 8).equals(OLE2_MAGIC);
  const headAscii = head.toString('latin1').replace(/^\uFEFF/, '').trimStart();

  // Always detect actual container format rather than blindly trusting filename extension
  if (isZipHeader) {
    const zip = RandomAccessZip.open(filePath);
    if (resolvePptxPresentationXmlPath(zip)) {
      ext = 'pptx';
    } else if (isOdpArchive(zip)) {
      ext = 'odp';
    } else if (zip.hasEntry('word/document.xml')) {
      throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This file is actually a Word (.docx) document saved with a presentation extension.');
    } else if (zip.hasEntry('xl/workbook.xml')) {
      throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This file is actually an Excel (.xlsx) workbook saved with a presentation extension.');
    } else if (ext === 'pptx' || ext === 'pptm' || ext === 'ppsx' || ext === 'potx' || ext === 'ppsm' || ext === 'potm') {
      throw new DocumentReaderError('INVALID_DOCUMENT', 'This PowerPoint archive is missing ppt/presentation.xml.');
    } else if (ext === 'odp') {
      throw new DocumentReaderError('INVALID_DOCUMENT', 'This ODP file is missing content.xml.');
    } else {
      throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This ZIP archive does not contain a PowerPoint presentation.');
    }
  } else if (isOleHeader) {
    ext = 'ppt';
  } else if (headAscii.startsWith('%PDF-')) {
    throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This file is actually a PDF document saved with a presentation filename.');
  } else if (/^(?:<!doctype\s+html\b|<html\b|MIME-Version:)/i.test(headAscii)) {
    throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This file contains HTML/Web Page content rather than binary PowerPoint data.');
  } else if (ext === 'pptx' || ext === 'pptm' || ext === 'ppsx' || ext === 'potx' || ext === 'ppsm' || ext === 'potm' || ext === 'odp') {
    throw new DocumentReaderError('INVALID_DOCUMENT', `This .${ext} presentation is not a valid ZIP archive.`);
  } else {
    const sniffed = sniffFileSignatureAndKind(filePath, displayName);
    if (sniffed.detectedMimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') ext = 'pptx';
    else if (sniffed.detectedMimeType === 'application/vnd.oasis.opendocument.presentation') ext = 'odp';
    else if (sniffed.detectedMimeType === 'application/vnd.ms-powerpoint') ext = 'ppt';
  }

  if (ext === 'pptx' || ext === 'pptm' || ext === 'ppsx' || ext === 'potx' || ext === 'ppsm' || ext === 'potm') {
    const zip = RandomAccessZip.open(filePath);
    const presPath = resolvePptxPresentationXmlPath(zip);
    if (!presPath) {
      throw new DocumentReaderError('INVALID_DOCUMENT', 'This PPTX file is missing ppt/presentation.xml.');
    }

    const presDir = path.posix.dirname(presPath) === '.' ? '' : path.posix.dirname(presPath);
    const presRelsPath = presDir
      ? `${presDir}/_rels/${path.posix.basename(presPath)}.rels`
      : `_rels/${path.posix.basename(presPath)}.rels`;

    const presXml = zip.readEntryText(presPath);
    const relsXml = zip.hasEntry(presRelsPath)
      ? zip.readEntryText(presRelsPath)
      : '';
    const rels = parseRelationshipsXml(relsXml);

    let aspectRatio = 16 / 9;
    let slideWidthPt = 960;
    let slideHeightPt = 540;
    const szMatch = presXml.match(/<(?:[a-z0-9_-]+:)?sldSz\b([^>]*?)\/?>/i);
    if (szMatch) {
      const cx = Number(getXmlAttr(szMatch[1], 'cx'));
      const cy = Number(getXmlAttr(szMatch[1], 'cy'));
      if (cx > 0 && cy > 0) {
        aspectRatio = cx / cy;
        slideWidthPt = cx / 12700;
        slideHeightPt = cy / 12700;
      }
    }

    const slidePaths: string[] = [];
    const seenSlidePaths = new Set<string>();
    const sldIdRe = /<(?:[a-z0-9_-]+:)?sldId\b([^>]*?)\/?\s*>/gi;
    let m: RegExpExecArray | null;
    while ((m = sldIdRe.exec(presXml)) !== null) {
      const rId = getXmlRelAttr(m[1], 'id');
      const rel = rId ? rels.get(rId) : undefined;
      if (rel) {
        const target = resolveExistingZipTarget(zip, presDir, rel.target);
        if (target && !seenSlidePaths.has(target.toLowerCase())) {
          seenSlidePaths.add(target.toLowerCase());
          slidePaths.push(target);
        }
      }
    }

    // Fallback 1: check slide relationships directly from presentation.xml.rels
    if (slidePaths.length === 0) {
      for (const rel of rels.values()) {
        if (/\/slide$/i.test(rel.type) || /slides\/slide\d+\.xml$/i.test(rel.target)) {
          const target = resolveExistingZipTarget(zip, presDir, rel.target);
          if (target && !seenSlidePaths.has(target.toLowerCase())) {
            seenSlidePaths.add(target.toLowerCase());
            slidePaths.push(target);
          }
        }
      }
    }

    // Fallback 2: enumerate slide XML files numerically if sldIdLst empty
    if (slidePaths.length === 0) {
      const entries = zip
        .listEntries(presDir ? `${presDir}/slides/` : 'slides/')
        .filter((e) => /\.xml$/i.test(e.name) && !e.name.includes('/_rels/'))
        .sort((a, b) => {
          const na = Number(a.name.match(/(\d+)\.xml$/i)?.[1] || 0);
          const nb = Number(b.name.match(/(\d+)\.xml$/i)?.[1] || 0);
          return na !== nb ? na - nb : a.name.localeCompare(b.name);
        });
      for (const e of entries) slidePaths.push(e.name);
    }

    const summaries: SlideSummaryItem[] = slidePaths.map((slidePath, idx) => {
      // Lightweight summary scan: for decks <= 80 slides read snippet; for 200+ slides keep metadata instant and lazy
      let title = `Slide ${idx + 1}`;
      let snippet = '';
      let imageCount = 0;
      if (slidePaths.length <= 80) {
        try {
          const xml = zip.readEntryText(slidePath, 4 * 1024 * 1024);
          const info = extractSlideTextSnippets(xml);
          if (info.title) title = info.title;
          snippet = info.snippet;
          imageCount = info.imageCount;
        } catch {
          // ignore individual summary errors
        }
      }
      const notesRelName = toSlideRelsPath(slidePath);
      const hasNotes = zip.hasEntry(notesRelName);
      return { index: idx, title, snippet, hasNotes, imageCount };
    });

    const warnings: string[] = [];
    if (zip.entries.some((e) => /vbaProject\.bin$/i.test(e.name))) {
      warnings.push('Presentation macros were detected and ignored for offline security.');
    }

    const result: ParsedPptxMetaCacheEntry = {
      format: 'pptx',
      fidelity: 'high',
      fidelityNote: 'Offline positioned slide renderer with theme, master/layout, vector shapes, and OMML math.',
      aspectRatio,
      slideWidthPt,
      slideHeightPt,
      presDir,
      presRels: rels,
      slidePaths,
      summaries,
      warnings,
    };
    slidesMetaCache.set(key, result);
    return result;
  }

  if (ext === 'odp') {
    const zip = RandomAccessZip.open(filePath);
    if (!zip.hasEntry('content.xml')) {
      throw new DocumentReaderError('INVALID_DOCUMENT', 'This ODP file is missing content.xml.');
    }
    const odpDeck = parseOdpDeckDetailed(fileId, zip);
    const result: ParsedPptxMetaCacheEntry = {
      format: 'odp',
      fidelity: 'high',
      fidelityNote: 'Offline OpenDocument Presentation (ODP) positioned slide reader.',
      aspectRatio: odpDeck.slideWidthPt / Math.max(1, odpDeck.slideHeightPt),
      slideWidthPt: odpDeck.slideWidthPt,
      slideHeightPt: odpDeck.slideHeightPt,
      presDir: '',
      presRels: new Map(),
      slidePaths: [],
      summaries: odpDeck.summaries,
      odpSlides: odpDeck.slides,
      warnings: [],
    };
    slidesMetaCache.set(key, result);
    return result;
  }

  if (ext === 'ppt' || ext === 'pps' || ext === 'pot') {
    if (!isOleHeader) {
      throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'Legacy .ppt file is not a valid PowerPoint 97-2003 OLE2 binary file.');
    }

    const ole = parseOle2Container(filePath);
    if (ole) {
      if (ole.hasStream('EncryptionInfo') || ole.hasStream('EncryptedPackage')) {
        throw new DocumentReaderError(
          'ENCRYPTED_DOCUMENT',
          'This presentation is password-protected or encrypted and cannot be opened without its password.',
          422
        );
      }
      if (!ole.hasStream('PowerPoint Document') && !ole.hasStream('Current User')) {
        if (ole.hasStream('WordDocument')) {
          throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This OLE2 file is a Microsoft Word (.doc) document saved with a presentation extension.');
        }
        if (ole.hasStream('Workbook') || ole.hasStream('Book')) {
          throw new DocumentReaderError('UNSUPPORTED_FORMAT', 'This OLE2 file is a Microsoft Excel (.xls) workbook saved with a presentation extension.');
        }
      }
    }

    const pptStream = ole?.readStream('PowerPoint Document') ?? null;
    const structuredSlides = pptStream ? extractSlidesFromPowerPointDocumentStream(pptStream) : [];

    let legacySlides: SlideDetailPayload[] = [];
    let summaries: SlideSummaryItem[] = [];

    if (structuredSlides.length > 0) {
      legacySlides = structuredSlides.map((s, idx) => {
        const title = s.lines[0] || `Slide ${idx + 1}`;
        return {
          fileId,
          index: idx,
          slideCount: structuredSlides.length,
          title,
          notes: s.notes.join('\n'),
          slideWidthPt: 960,
          slideHeightPt: 540,
          backgroundColor: '#FFFFFF',
          background: { color: '#FFFFFF' },
          elements: [
            ...(s.lines.length > 0 ? [{ type: 'heading' as const, text: title }] : []),
            ...(s.lines.length > 1 ? [{ type: 'list' as const, items: s.lines.slice(1) }] : []),
          ],
        };
      });
      summaries = structuredSlides.map((s, idx) => ({
        index: idx,
        title: s.lines[0] || `Slide ${idx + 1}`,
        snippet: s.lines.slice(1, 3).join(' · ').slice(0, 140),
        hasNotes: s.notes.length > 0,
        imageCount: 0,
      }));
    } else {
      // Fallback: scan PowerPoint stream (even if beyond first 12MB of file) or raw file binary
      const seen = new Set<string>();
      const runs = pptStream
        ? extractReadableRunsFromLegacyBuffer(pptStream, seen)
        : extractReadableRunsFromLegacyBinary(filePath, 32 * 1024 * 1024);

      if (runs.length === 0) {
        if (ole?.hasStream('PowerPoint Document') || ole?.hasStream('Current User')) {
          // Valid legacy .ppt deck containing only images, charts, or empty slides — display cleanly rather than erroring as corrupted
          const hasPictures = Boolean(ole?.hasStream('Pictures'));
          const fallbackMsg = hasPictures
            ? 'This legacy PowerPoint 97-2003 (.ppt) deck contains embedded images or visual slides without extractable text. Install LibreOffice for full visual conversion, or use Open Externally.'
            : 'This legacy PowerPoint 97-2003 (.ppt) presentation contains no extractable slide text.';
          legacySlides = [
            {
              fileId,
              index: 0,
              slideCount: 1,
              title: displayName,
              notes: '',
              slideWidthPt: 960,
              slideHeightPt: 540,
              backgroundColor: '#FFFFFF',
              background: { color: '#FFFFFF' },
              elements: [
                { type: 'heading', text: displayName },
                { type: 'text', text: fallbackMsg },
              ],
            },
          ];
          summaries = [
            {
              index: 0,
              title: displayName,
              snippet: fallbackMsg.slice(0, 140),
              hasNotes: false,
              imageCount: 0,
            },
          ];
        } else {
          throw new DocumentReaderError(
            'UNSUPPORTED_FORMAT',
            'Unable to extract slide content from this legacy .ppt presentation. Convert to PPTX/PDF or install LibreOffice for full slide rendering.'
          );
        }
      } else {
        const chunkSize = 8;
        for (let i = 0; i < runs.length; i += chunkSize) {
          const idx = legacySlides.length;
          const chunk = runs.slice(i, i + chunkSize);
          const title = chunk[0] || `Slide ${idx + 1}`;
          legacySlides.push({
            fileId,
            index: idx,
            slideCount: 0,
            title,
            notes: '',
            slideWidthPt: 960,
            slideHeightPt: 540,
            backgroundColor: '#FFFFFF',
            background: { color: '#FFFFFF' },
            elements: [
              { type: 'heading', text: title },
              ...(chunk.length > 1 ? [{ type: 'list' as const, items: chunk.slice(1) }] : []),
            ],
          });
          summaries.push({
            index: idx,
            title,
            snippet: chunk.slice(1, 3).join(' · ').slice(0, 140),
            hasNotes: false,
            imageCount: 0,
          });
        }
        for (const s of legacySlides) s.slideCount = legacySlides.length;
      }
    }

    const result: ParsedPptxMetaCacheEntry = {
      format: 'ppt',
      fidelity: 'simplified',
      fidelityNote:
        'Simplified Slide Content Extraction (legacy binary PowerPoint 97-2003 .ppt). Install LibreOffice or convert to PPTX/PDF for full visual slides.',
      aspectRatio: 16 / 9,
      slideWidthPt: 960,
      slideHeightPt: 540,
      presDir: '',
      presRels: new Map(),
      slidePaths: [],
      summaries,
      legacySlides,
      warnings: ['Legacy binary .ppt layouts, animations, and vector graphics require LibreOffice for full pixel-exact rendering.'],
    };
    slidesMetaCache.set(key, result);
    return result;
  }

  throw new DocumentReaderError('UNSUPPORTED_FORMAT', `Unsupported presentation format ".${ext}".`);
}

export function getSlidesMeta(
  fileId: string,
  filePath: string,
  displayName: string,
  libreOfficeAvailable?: boolean
): SlidesMetaPayload {
  try {
    const meta = getOrLoadSlidesMeta(fileId, filePath, displayName);
    const preferredEngine = libreOfficeAvailable
      ? 'libreoffice-pdf'
      : meta.fidelity === 'simplified'
      ? 'simplified-legacy'
      : 'builtin-vector';
    return {
      fileId,
      format: meta.format,
      fidelity: meta.fidelity,
      fidelityNote: meta.fidelityNote,
      slideCount: meta.summaries.length,
      aspectRatio: meta.aspectRatio,
      slideWidthPt: meta.slideWidthPt,
      slideHeightPt: meta.slideHeightPt,
      preferredEngine,
      libreOfficeAvailable,
      slides: meta.summaries,
      warnings: meta.warnings,
    };
  } catch (err) {
    if (err instanceof DocumentReaderError) throw err;
    if (err instanceof ZipReaderError) {
      throw new DocumentReaderError(
        err.code === 'ENCRYPTED_ARCHIVE'
          ? 'ENCRYPTED_DOCUMENT'
          : err.code === 'UNSUPPORTED_ARCHIVE'
          ? 'UNSUPPORTED_FORMAT'
          : err.code === 'ARCHIVE_TOO_LARGE'
          ? 'DOCUMENT_TOO_LARGE'
          : 'INVALID_DOCUMENT',
        err.message,
        err.code === 'ARCHIVE_TOO_LARGE' ? 413 : 422
      );
    }
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      err instanceof Error ? err.message : 'Unable to parse presentation.'
    );
  }
}

export function getSlideByIndex(
  fileId: string,
  filePath: string,
  displayName: string,
  slideIndex: number
): SlideDetailPayload {
  try {
    const meta = getOrLoadSlidesMeta(fileId, filePath, displayName);
    const total = meta.summaries.length;
    if (slideIndex < 0 || slideIndex >= total) {
      throw new DocumentReaderError('INVALID_DOCUMENT', `Slide index ${slideIndex + 1} is out of range (1–${total}).`, 404);
    }

    if (meta.odpSlides) return meta.odpSlides[slideIndex];
    if (meta.legacySlides) return meta.legacySlides[slideIndex];

    const zip = RandomAccessZip.open(filePath);
    const slidePath = meta.slidePaths[slideIndex];
    return parseOoxmlSlideDetailed({
      fileId,
      zip,
      slidePath,
      slideIndex,
      slideCount: total,
      presDir: meta.presDir,
      presRels: meta.presRels,
      slideWidthPt: meta.slideWidthPt || 960,
      slideHeightPt: meta.slideHeightPt || 540,
    });
  } catch (err) {
    if (err instanceof DocumentReaderError) throw err;
    if (err instanceof ZipReaderError) {
      throw new DocumentReaderError(
        err.code === 'ENCRYPTED_ARCHIVE'
          ? 'ENCRYPTED_DOCUMENT'
          : err.code === 'UNSUPPORTED_ARCHIVE'
          ? 'UNSUPPORTED_FORMAT'
          : err.code === 'ARCHIVE_TOO_LARGE'
          ? 'DOCUMENT_TOO_LARGE'
          : 'INVALID_DOCUMENT',
        err.message,
        err.code === 'ARCHIVE_TOO_LARGE' ? 413 : 422
      );
    }
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      err instanceof Error ? err.message : 'Unable to load slide content.'
    );
  }
}

export function searchPresentationSlides(
  fileId: string,
  filePath: string,
  displayName: string,
  query: string,
  maxMatches = 120
): PresentationSearchPayload {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return { fileId, query, matches: [], capped: false };
  }
  const meta = getOrLoadSlidesMeta(fileId, filePath, displayName);
  const total = meta.summaries.length;
  const matches: PresentationSearchMatch[] = [];
  let capped = false;
  let zip: RandomAccessZip | null = null;
  if (!meta.odpSlides && !meta.legacySlides) {
    zip = RandomAccessZip.open(filePath);
  }

  for (let idx = 0; idx < total; idx += 1) {
    let slide: SlideDetailPayload;
    if (meta.odpSlides) {
      slide = meta.odpSlides[idx];
    } else if (meta.legacySlides) {
      slide = meta.legacySlides[idx];
    } else if (zip) {
      slide = parseOoxmlSlideDetailed({
        fileId,
        zip,
        slidePath: meta.slidePaths[idx],
        slideIndex: idx,
        slideCount: total,
        presDir: meta.presDir,
        presRels: meta.presRels,
        slideWidthPt: meta.slideWidthPt || 960,
        slideHeightPt: meta.slideHeightPt || 540,
      });
    } else {
      continue;
    }

    const bodyParts: string[] = [];
    for (const el of slide.elements) {
      if (el.text) bodyParts.push(el.text);
      if (el.items) bodyParts.push(...el.items);
      if (el.rows) bodyParts.push(...el.rows.map((r) => r.join(' ')));
    }
    for (const layer of slide.layers || []) {
      for (const p of layer.paragraphs || []) {
        bodyParts.push(p.runs.map((r) => r.text || r.mathLatex || '').join(''));
      }
    }

    const slideText = bodyParts.join(' · ').replace(/\s+/g, ' ').trim();
    const pos = slideText.toLowerCase().indexOf(needle);
    if (pos !== -1) {
      const start = Math.max(0, pos - 40);
      const end = Math.min(slideText.length, pos + needle.length + 70);
      if (matches.length < maxMatches) {
        matches.push({
          slideIndex: idx,
          title: slide.title,
          snippet: slideText.slice(start, end),
          source: 'slide',
        });
      } else {
        capped = true;
        break;
      }
    }

    if (slide.notes) {
      const nPos = slide.notes.toLowerCase().indexOf(needle);
      if (nPos !== -1) {
        const start = Math.max(0, nPos - 35);
        const end = Math.min(slide.notes.length, nPos + needle.length + 65);
        if (matches.length < maxMatches) {
          matches.push({
            slideIndex: idx,
            title: slide.title,
            snippet: slide.notes.slice(start, end).replace(/\s+/g, ' '),
            source: 'notes',
          });
        } else {
          capped = true;
          break;
        }
      }
    }
  }

  return { fileId, query, matches, capped };
}

/* =========================================================================
 * 10. EMBEDDED ARCHIVE MEDIA ASSET STREAMING (AUTHENTICATED & STRICTLY CONFINED)
 * ========================================================================= */

const SAFE_MEDIA_PREFIXES = ['word/media/', 'ppt/media/', 'xl/media/', 'pictures/'];
const SAFE_MEDIA_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

export function readDocumentEmbeddedAsset(
  filePath: string,
  rawAssetKey: string
): { buffer: Buffer; mimeType: string; fileName: string } {
  const clean = rawAssetKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    throw new DocumentReaderError('ASSET_NOT_FOUND', 'Invalid embedded asset path.', 400);
  }
  const lower = clean.toLowerCase();
  if (!SAFE_MEDIA_PREFIXES.some((p) => lower.startsWith(p))) {
    throw new DocumentReaderError('ASSET_NOT_FOUND', 'Asset path is outside allowed document media directories.', 403);
  }
  const ext = getLowerExtension(clean);
  if (!SAFE_MEDIA_EXTS.has(ext)) {
    throw new DocumentReaderError('ASSET_NOT_FOUND', `Embedded asset type ".${ext}" is not permitted for inline rendering.`, 403);
  }

  const zip = RandomAccessZip.open(filePath);
  if (!zip.hasEntry(clean)) {
    throw new DocumentReaderError('ASSET_NOT_FOUND', 'Embedded document image not found.', 404);
  }
  const buffer = zip.readEntryBuffer(clean, 16 * 1024 * 1024);
  return {
    buffer,
    mimeType: mimeFromExtension(ext),
    fileName: path.basename(clean),
  };
}

/* =========================================================================
 * 11. BUILT-IN SANDBOXED HTML READER (ZERO JS, ZERO NETWORK, SAFE LOCAL ASSETS)
 * ========================================================================= */

const LOCKDOWN_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none';";

function sanitizeCssOffline(
  rawCss: string,
  resolveLocalAssetDataUri?: (ref: string) => string | null
): { css: string; blockedUrls: number } {
  let blockedUrls = 0;
  let css = rawCss
    .replace(/@import\b[^;]*;?/gi, () => {
      blockedUrls += 1;
      return '/* @import blocked offline */';
    })
    .replace(/expression\s*\([^)]*\)/gi, 'none')
    .replace(/behavior\s*:[^;"]*;?/gi, '');

  css = css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (_m, _q, target) => {
    const trimmed = String(target || '').trim();
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(trimmed)) {
      return `url("${trimmed}")`;
    }
    if (resolveLocalAssetDataUri && !/^(?:https?:|\/\/|javascript:|vbscript:|data:|file:)/i.test(trimmed)) {
      const inlined = resolveLocalAssetDataUri(trimmed);
      if (inlined) {
        return `url("${inlined}")`;
      }
    }
    blockedUrls += 1;
    return 'none';
  });

  return { css, blockedUrls };
}

export function buildSandboxedHtmlDocument(
  db: DatabaseSync,
  fileRow: {
    id: string;
    display_name: string;
    owner_type: string;
    owner_id: string;
    category: string;
    folder_id: string | null;
  },
  filePath: string,
  filesDir: string
): SandboxedHtmlPayload {
  const stat = fs.statSync(filePath);
  if (stat.size > 16 * 1024 * 1024) {
    throw new DocumentReaderError(
      'DOCUMENT_TOO_LARGE',
      'HTML rendered preview is capped at 16 MB. Switch to Source View to inspect arbitrarily large HTML files.',
      413
    );
  }

  let html = fs.readFileSync(filePath, 'utf8');
  let blockedScriptsCount = 0;
  let blockedExternalUrlsCount = 0;
  let inlinedLocalAssetsCount = 0;
  const inlinedAssetsSet = new Set<string>();
  const missingAssetsSet = new Set<string>();
  const warnings: string[] = [];

  // Detect whether the page looks like an interactive JS simulation/chart/graph before stripping
  const hasInteractiveScriptHint =
    /<script\b/i.test(html) ||
    /<canvas\b/i.test(html) ||
    /\b(?:plotly|chart\.js|echarts|d3\.js|three\.js|mathjax|desmos|geogebra)\b/i.test(html);

  // Extract document <title>
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : fileRow.display_name;

  // 1. Strip dangerous tags entirely (scripts, iframes, objects, embeds, frames)
  const dangerousBlockTags = ['script', 'iframe', 'object', 'embed', 'applet', 'frame', 'frameset'];
  for (const tag of dangerousBlockTags) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(re, () => {
      blockedScriptsCount += 1;
      return '';
    });
  }

  // Strip <base>, <meta http-equiv="refresh"> and existing CSP metas
  html = html.replace(/<base\b[^>]*\/?>/gi, () => {
    blockedExternalUrlsCount += 1;
    return '';
  });
  html = html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:refresh|content-security-policy)["']?[^>]*\/?>/gi, () => {
    blockedScriptsCount += 1;
    return '';
  });

  // Neutralize <form> tags so no form submission can occur
  html = html.replace(/<form\b[^>]*>/gi, () => {
    blockedScriptsCount += 1;
    return '<div data-sandboxed-form="true">';
  });
  html = html.replace(/<\/form>/gi, '</div>');

  // 2. Strip all inline event handlers (onclick=, onerror=, onload=, etc.)
  html = html.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    blockedScriptsCount += 1;
    return '';
  });

  // Load authorized managed files in the SAME owner/category (current folder + descendant subfolders, NEVER Vault, NEVER parent traversal)
  const ownerFolders = db
    .prepare(
      `SELECT id, parent_id, name
       FROM managed_folders
       WHERE deleted_at IS NULL
         AND owner_type = ?
         AND owner_id = ?
         AND category = ?`
    )
    .all(fileRow.owner_type, fileRow.owner_id, fileRow.category) as Array<{
    id: string;
    parent_id: string | null;
    name: string;
  }>;

  const folderRelPathById = new Map<string, string>();
  const baseFolderKey = fileRow.folder_id || '';
  folderRelPathById.set(baseFolderKey, '');
  const childrenByParent = new Map<string, Array<{ id: string; name: string }>>();
  for (const f of ownerFolders) {
    const pKey = f.parent_id || '';
    const arr = childrenByParent.get(pKey) || [];
    arr.push({ id: f.id, name: f.name });
    childrenByParent.set(pKey, arr);
  }
  const queue: Array<{ id: string; relPath: string; depth: number }> = [
    { id: baseFolderKey, relPath: '', depth: 0 },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= 6) continue;
    const kids = childrenByParent.get(cur.id) || [];
    for (const kid of kids) {
      if (folderRelPathById.has(kid.id)) continue;
      const nextRel = cur.relPath ? `${cur.relPath}/${kid.name}` : kid.name;
      folderRelPathById.set(kid.id, nextRel);
      queue.push({ id: kid.id, relPath: nextRel, depth: cur.depth + 1 });
    }
  }

  const candidateRows = db
    .prepare(
      `SELECT id, display_name, storage_key, mime_type, size_bytes, folder_id
       FROM managed_files
       WHERE deleted_at IS NULL
         AND owner_type = ?
         AND owner_id = ?
         AND category = ?
         AND owner_type NOT IN ('vault', 'safe_note', 'safe_notes')`
    )
    .all(fileRow.owner_type, fileRow.owner_id, fileRow.category) as Array<{
    id: string;
    display_name: string;
    storage_key: string;
    mime_type: string;
    size_bytes: number;
    folder_id: string | null;
  }>;

  const authorizedByRelPath = new Map<string, (typeof candidateRows)[number]>();
  for (const row of candidateRows) {
    const fKey = row.folder_id || '';
    if (!folderRelPathById.has(fKey)) continue;
    const prefix = folderRelPathById.get(fKey) || '';
    const rel = (prefix ? `${prefix}/${row.display_name}` : row.display_name).toLowerCase();
    authorizedByRelPath.set(rel, row);
  }

  let totalInlinedBytes = 0;
  const MAX_INLINED_TOTAL = 8 * 1024 * 1024;

  const normalizeLocalRef = (ref: string): string | null => {
    const stripped = ref.split('?')[0].split('#')[0].trim().replace(/\\/g, '/');
    let decoded = stripped;
    try {
      decoded = decodeURIComponent(stripped);
    } catch {
      decoded = stripped;
    }
    const clean = decoded.replace(/^\.\//, '');
    if (!clean || clean.startsWith('/') || clean.includes('..') || clean.includes('\0')) return null;
    const segments = clean.split('/').filter(Boolean);
    if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) return null;
    return segments.join('/');
  };

  const resolveAuthorizedLocalAsset = (ref: string): { row: (typeof candidateRows)[number] | null; cleanRef: string | null } => {
    const cleanRef = normalizeLocalRef(ref);
    if (!cleanRef) return { row: null, cleanRef: null };
    return { row: authorizedByRelPath.get(cleanRef.toLowerCase()) || null, cleanRef };
  };

  const inlineImageRefToDataUri = (ref: string): string | null => {
    const { row, cleanRef } = resolveAuthorizedLocalAsset(ref);
    if (!row) {
      if (cleanRef && missingAssetsSet.size < 30) missingAssetsSet.add(cleanRef);
      return null;
    }
    const ext = getLowerExtension(row.display_name);
    if (
      SAFE_MEDIA_EXTS.has(ext) &&
      row.size_bytes <= 2 * 1024 * 1024 &&
      totalInlinedBytes + row.size_bytes <= MAX_INLINED_TOTAL
    ) {
      try {
        const full = resolveSafeManagedPath(filesDir, row.storage_key);
        const b64 = fs.readFileSync(full).toString('base64');
        totalInlinedBytes += row.size_bytes;
        inlinedLocalAssetsCount += 1;
        inlinedAssetsSet.add(cleanRef || row.display_name);
        return `data:${mimeFromExtension(ext)};base64,${b64}`;
      } catch {
        if (cleanRef && missingAssetsSet.size < 30) missingAssetsSet.add(cleanRef);
        return null;
      }
    }
    return null;
  };

  // 3. Sanitize <style> blocks (allowing authorized local images via data URI)
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, cssBody) => {
    const cleaned = sanitizeCssOffline(cssBody, inlineImageRefToDataUri);
    blockedExternalUrlsCount += cleaned.blockedUrls;
    return `<style>${cleaned.css}</style>`;
  });

  // 4. Inline local <link rel="stylesheet" href="..."/> and strip external stylesheets
  html = html.replace(/<link\b([^>]*?)\/?>/gi, (_m, attrs) => {
    const rel = (getXmlAttr(attrs, 'rel') || '').toLowerCase();
    const href = (getXmlAttr(attrs, 'href') || '').trim();
    if (!href) return '';
    if (rel.includes('stylesheet')) {
      if (/^(?:https?:|\/\/|javascript:|data:|file:)/i.test(href)) {
        blockedExternalUrlsCount += 1;
        return '';
      }
      const { row: sibling, cleanRef } = resolveAuthorizedLocalAsset(href);
      if (sibling && sibling.size_bytes <= 512 * 1024 && totalInlinedBytes + sibling.size_bytes <= MAX_INLINED_TOTAL) {
        try {
          const full = resolveSafeManagedPath(filesDir, sibling.storage_key);
          const rawCss = fs.readFileSync(full, 'utf8');
          const cleaned = sanitizeCssOffline(rawCss, inlineImageRefToDataUri);
          blockedExternalUrlsCount += cleaned.blockedUrls;
          totalInlinedBytes += sibling.size_bytes;
          inlinedLocalAssetsCount += 1;
          inlinedAssetsSet.add(cleanRef || sibling.display_name);
          return `<style data-inlined-asset="${escapeHtml(sibling.display_name)}">${cleaned.css}</style>`;
        } catch {
          if (cleanRef && missingAssetsSet.size < 30) missingAssetsSet.add(cleanRef);
          return '';
        }
      } else if (cleanRef && missingAssetsSet.size < 30) {
        missingAssetsSet.add(cleanRef);
      }
    }
    blockedExternalUrlsCount += 1;
    return '';
  });

  // 5. Sanitize src / href / poster / action / formaction / xlink:href attributes
  html = html.replace(
    /\b(src|href|poster|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_m, attrName: string, dq: string | undefined, sq: string | undefined) => {
      const attr = attrName.toLowerCase();
      const val = (dq ?? sq ?? '').trim();
      if (!val) return `${attr}=""`;

      // Block dangerous protocols unconditionally
      if (/^(?:javascript|vbscript|file):/i.test(val) || /^data:\s*(?:text\/html|application\/|image\/svg\+xml)/i.test(val)) {
        blockedScriptsCount += 1;
        return `${attr}=""`;
      }

      // Allow safe inline anchor fragments
      if (attr === 'href' && val.startsWith('#')) {
        return `href="${escapeHtml(val)}"`;
      }

      // Allow safe raster data URIs on images
      if (attr === 'src' && /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(val)) {
        return `src="${val}"`;
      }

      // Block all external network loads for offline isolation
      if (/^(?:https?:|\/\/)/i.test(val)) {
        if (attr === 'href') {
          blockedExternalUrlsCount += 1;
          return `data-blocked-href="${escapeHtml(val)}" title="External links are disabled in offline sandbox mode"`;
        }
        blockedExternalUrlsCount += 1;
        return `${attr}=""`;
      }

      // Resolve relative local raster image assets inside the same authorized folder/subfolders
      if (attr === 'src') {
        const dataUri = inlineImageRefToDataUri(val);
        if (dataUri) {
          return `src="${dataUri}"`;
        }
      }

      blockedExternalUrlsCount += 1;
      return `${attr}=""`;
    }
  );

  // Strip srcset so external responsive images can't leak
  html = html.replace(/\bsrcset\s*=\s*(?:"[^"]*"|'[^']*')/gi, () => {
    blockedExternalUrlsCount += 1;
    return '';
  });

  // Sanitize inline style="..." attributes
  html = html.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dq, sq) => {
    const cleaned = sanitizeCssOffline(dq ?? sq ?? '', inlineImageRefToDataUri);
    blockedExternalUrlsCount += cleaned.blockedUrls;
    return `style="${escapeHtml(cleaned.css)}"`;
  });

  // Inject strict CSP + readable responsive baseline styling inside <head>
  const cspHeader = `<meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${LOCKDOWN_HTML_CSP}" /><style>html,body{max-width:100%;overflow-x:auto;box-sizing:border-box;word-wrap:break-word;}img,table{max-width:100%;height:auto;}table{border-collapse:collapse;}th,td{border:1px solid rgba(128,128,128,0.28);padding:6px 10px;}details summary{cursor:pointer;font-weight:600;}</style>`;

  let sanitizedSrcDoc: string;
  if (/<head\b[^>]*>/i.test(html)) {
    sanitizedSrcDoc = html.replace(/<head\b[^>]*>/i, (match) => `${match}${cspHeader}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    sanitizedSrcDoc = html.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${cspHeader}</head>`);
  } else {
    sanitizedSrcDoc = `<!DOCTYPE html><html><head>${cspHeader}</head><body>${html}</body></html>`;
  }

  const inlinedAssets = Array.from(inlinedAssetsSet);
  const missingAssets = Array.from(missingAssetsSet);

  if (blockedScriptsCount > 0) {
    warnings.push(
      `Blocked ${blockedScriptsCount} active script, handler, frame, redirect, or form element${blockedScriptsCount === 1 ? '' : 's'} for offline sandbox security.`
    );
  }
  if (blockedExternalUrlsCount > 0) {
    warnings.push(
      `Blocked ${blockedExternalUrlsCount} external resource or unresolved reference${blockedExternalUrlsCount === 1 ? '' : 's'} (100% offline sandbox).`
    );
  }
  if (missingAssets.length > 0) {
    warnings.push(
      `${missingAssets.length} linked local asset${missingAssets.length === 1 ? '' : 's'} not found in this folder.`
    );
  }

  const ext = getLowerExtension(fileRow.display_name);
  return {
    fileId: fileRow.id,
    format: ext === 'xhtml' ? 'xhtml' : ext === 'htm' ? 'htm' : 'html',
    title,
    sanitizedSrcDoc,
    blockedScriptsCount,
    blockedExternalUrlsCount,
    inlinedLocalAssetsCount,
    inlinedAssets,
    missingAssets,
    hasInteractiveScriptHint: hasInteractiveScriptHint && blockedScriptsCount > 0,
    warnings,
  };
}

/* =========================================================================
 * 12. SAFE SANITIZED SVG VIEWER (STRIPS SCRIPTS, HANDLERS & EXTERNAL REFS)
 * ========================================================================= */

export function buildSanitizedSvgDocument(fileId: string, filePath: string): SanitizedSvgPayload {
  const stat = fs.statSync(filePath);
  if (stat.size > 8 * 1024 * 1024) {
    throw new DocumentReaderError('DOCUMENT_TOO_LARGE', 'SVG preview is capped at 8 MB. Switch to Source View to inspect.', 413);
  }
  let svg = fs.readFileSync(filePath, 'utf8');
  let blockedScriptsCount = 0;
  let blockedExternalUrlsCount = 0;

  for (const tag of ['script', 'foreignObject', 'iframe', 'object', 'embed', 'animate', 'set']) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/?>`, 'gi');
    svg = svg.replace(re, () => {
      blockedScriptsCount += 1;
      return '';
    });
  }
  svg = svg.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    blockedScriptsCount += 1;
    return '';
  });
  svg = svg.replace(/\b(href|xlink:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, attr, dq, sq) => {
    const val = String(dq ?? sq ?? '').trim();
    if (!val || val.startsWith('#')) return `${attr}="${escapeHtml(val)}"`;
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(val)) return `${attr}="${val}"`;
    if (/^(?:javascript|vbscript|file|data):/i.test(val)) {
      blockedScriptsCount += 1;
      return `${attr}=""`;
    }
    blockedExternalUrlsCount += 1;
    return `${attr}=""`;
  });
  svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, cssBody) => {
    const cleaned = sanitizeCssOffline(cssBody);
    blockedExternalUrlsCount += cleaned.blockedUrls;
    return `<style>${cleaned.css}</style>`;
  });

  const warnings: string[] = [];
  if (blockedScriptsCount > 0) {
    warnings.push(`Blocked ${blockedScriptsCount} active SVG script, handler, or foreignObject element${blockedScriptsCount === 1 ? '' : 's'}.`);
  }
  if (blockedExternalUrlsCount > 0) {
    warnings.push(`Blocked ${blockedExternalUrlsCount} external SVG reference${blockedExternalUrlsCount === 1 ? '' : 's'}.`);
  }

  const sanitizedSrcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${LOCKDOWN_HTML_CSP}" /><style>html,body{margin:0;padding:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden;}svg{max-width:100%;max-height:100%;width:auto;height:auto;display:block;}</style></head><body>${svg}</body></html>`;
  return {
    fileId,
    sanitizedSrcDoc,
    blockedScriptsCount,
    blockedExternalUrlsCount,
    warnings,
  };
}

/* =========================================================================
 * 13. OFFLINE DRM-FREE EPUB READER (STRICT ZIP BOUNDS + SANITIZED CHAPTERS)
 * ========================================================================= */

const EPUB_MAX_ENTRIES = 4000;
const EPUB_MAX_CHAPTER_BYTES = 8 * 1024 * 1024;
const EPUB_MAX_INLINED_ASSETS_BYTES = 6 * 1024 * 1024;

function getOrLoadEpubMeta(fileId: string, filePath: string, displayName: string): ParsedEpubCacheEntry {
  const key = fileCacheKey(fileId, filePath);
  const cached = epubMetaCache.get(key);
  if (cached) return cached;

  const zip = RandomAccessZip.open(filePath);
  if (zip.entries.length > EPUB_MAX_ENTRIES) {
    throw new DocumentReaderError('DOCUMENT_TOO_LARGE', `EPUB exceeds the ${EPUB_MAX_ENTRIES}-entry safety limit.`, 413);
  }
  for (const e of zip.entries) {
    if (e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\0')) {
      throw new DocumentReaderError('INVALID_DOCUMENT', 'EPUB archive contains unsafe path traversal entries.', 422);
    }
  }

  // Detect DRM-encrypted EPUBs (Adobe ADEPT / LCP / FairPlay / XML-Enc)
  if (zip.hasEntry('META-INF/encryption.xml')) {
    const encXml = zip.readEntryText('META-INF/encryption.xml', 256 * 1024);
    const hasNonFontEncryption =
      /<(?:[a-z0-9_-]+:)?EncryptedData\b/i.test(encXml) &&
      !/http:\/\/www\.idpf\.org\/2008\/embedding|http:\/\/ns\.adobe\.com\/pdf\/enc#RC/i.test(encXml);
    if (hasNonFontEncryption || /lcp|adept|rights\.xml/i.test(encXml)) {
      throw new DocumentReaderError(
        'UNSUPPORTED_DRM_EPUB',
        'This EPUB appears to be DRM-protected. Procurator can only open DRM-free EPUB books offline.',
        422
      );
    }
  }

  if (!zip.hasEntry('META-INF/container.xml')) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'This EPUB is missing META-INF/container.xml.');
  }
  const containerXml = zip.readEntryText('META-INF/container.xml', 256 * 1024);
  const rootfileMatch = containerXml.match(/<rootfile\b([^>]*?)\/?>/i);
  const opfPathRaw = rootfileMatch ? getXmlAttr(rootfileMatch[1], 'full-path') : '';
  const opfPath = opfPathRaw ? opfPathRaw.replace(/^\/+/, '') : '';
  if (!opfPath || !zip.hasEntry(opfPath)) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'EPUB package OPF manifest could not be located.');
  }

  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const opfXml = zip.readEntryText(opfPath, 2 * 1024 * 1024);

  const titleMatch = opfXml.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i);
  const authorMatch = opfXml.match(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i);
  const langMatch = opfXml.match(/<dc:language\b[^>]*>([\s\S]*?)<\/dc:language>/i);

  const title = titleMatch ? decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').trim()) : displayName;
  const author = authorMatch ? decodeXmlEntities(authorMatch[1].replace(/<[^>]+>/g, '').trim()) : '';
  const language = langMatch ? decodeXmlEntities(langMatch[1].trim()) : '';

  // Parse <manifest> items
  const manifestById = new Map<string, { href: string; mediaType: string; properties: string; zipPath: string }>();
  let navZipPath = '';
  let ncxZipPath = '';
  const itemRe = /<item\b([^>]*?)\/?>/gi;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(opfXml)) !== null) {
    const attrs = im[1];
    const id = getXmlAttr(attrs, 'id');
    const hrefRaw = getXmlAttr(attrs, 'href');
    const mediaType = getXmlAttr(attrs, 'media-type') || '';
    const properties = getXmlAttr(attrs, 'properties') || '';
    if (!id || !hrefRaw) continue;
    let decodedHref = hrefRaw;
    try {
      decodedHref = decodeURIComponent(hrefRaw);
    } catch {
      decodedHref = hrefRaw;
    }
    const zipPath = resolveZipRelativePath(opfDir, decodedHref);
    manifestById.set(id, { href: decodedHref, mediaType, properties, zipPath });
    if (/\bnav\b/i.test(properties)) navZipPath = zipPath;
    if (mediaType.toLowerCase() === 'application/x-dtbncx+xml') ncxZipPath = zipPath;
  }

  // Parse <spine>
  const chapters: Array<{ index: number; title: string; href: string; zipPath: string }> = [];
  const chapterIndexByZipPath = new Map<string, number>();
  const itemrefRe = /<itemref\b([^>]*?)\/?>/gi;
  let irm: RegExpExecArray | null;
  while ((irm = itemrefRe.exec(opfXml)) !== null) {
    const idref = getXmlAttr(irm[1], 'idref');
    if (!idref) continue;
    const item = manifestById.get(idref);
    if (!item || !zip.hasEntry(item.zipPath)) continue;
    const idx = chapters.length;
    chapters.push({
      index: idx,
      title: `Chapter ${idx + 1}`,
      href: item.href,
      zipPath: item.zipPath,
    });
    chapterIndexByZipPath.set(item.zipPath.toLowerCase(), idx);
  }

  if (chapters.length === 0) {
    throw new DocumentReaderError('INVALID_DOCUMENT', 'No readable spine chapters were found inside this EPUB.');
  }

  // Parse TOC (EPUB 3 nav document or EPUB 2 NCX)
  const toc: EpubTocItem[] = [];
  if (navZipPath && zip.hasEntry(navZipPath)) {
    const navXml = zip.readEntryText(navZipPath, 1024 * 1024);
    const navDir = path.posix.dirname(navZipPath) === '.' ? '' : path.posix.dirname(navZipPath);
    const tocBlock = navXml.match(/<nav\b[^>]*epub:type\s*=\s*["']toc["'][^>]*>([\s\S]*?)<\/nav>/i)?.[1] || navXml;
    const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = linkRe.exec(tocBlock)) !== null && toc.length < 300) {
      const hrefRaw = (getXmlAttr(lm[1], 'href') || '').split('#')[0];
      const label = decodeXmlEntities(lm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (!hrefRaw || !label) continue;
      let decodedHref = hrefRaw;
      try {
        decodedHref = decodeURIComponent(hrefRaw);
      } catch {
        decodedHref = hrefRaw;
      }
      const targetZip = resolveZipRelativePath(navDir, decodedHref).toLowerCase();
      const chIdx = chapterIndexByZipPath.get(targetZip);
      if (chIdx !== undefined) {
        toc.push({ title: label, chapterIndex: chIdx, href: decodedHref, level: 0 });
        if (chapters[chIdx].title === `Chapter ${chIdx + 1}`) {
          chapters[chIdx].title = label;
        }
      }
    }
  } else if (ncxZipPath && zip.hasEntry(ncxZipPath)) {
    const ncxXml = zip.readEntryText(ncxZipPath, 1024 * 1024);
    const ncxDir = path.posix.dirname(ncxZipPath) === '.' ? '' : path.posix.dirname(ncxZipPath);
    const navPointRe = /<navPoint\b[^>]*>[\s\S]*?<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>[\s\S]*?<content\b([^>]*?)\/?>/gi;
    let npm: RegExpExecArray | null;
    while ((npm = navPointRe.exec(ncxXml)) !== null && toc.length < 300) {
      const label = decodeXmlEntities(npm[1].replace(/<[^>]+>/g, '').trim());
      const srcRaw = (getXmlAttr(npm[2], 'src') || '').split('#')[0];
      if (!label || !srcRaw) continue;
      let decodedSrc = srcRaw;
      try {
        decodedSrc = decodeURIComponent(srcRaw);
      } catch {
        decodedSrc = srcRaw;
      }
      const targetZip = resolveZipRelativePath(ncxDir, decodedSrc).toLowerCase();
      const chIdx = chapterIndexByZipPath.get(targetZip);
      if (chIdx !== undefined) {
        toc.push({ title: label, chapterIndex: chIdx, href: decodedSrc, level: 0 });
        if (chapters[chIdx].title === `Chapter ${chIdx + 1}`) {
          chapters[chIdx].title = label;
        }
      }
    }
  }

  const entry: ParsedEpubCacheEntry = {
    title: title || displayName,
    author,
    language,
    opfDir,
    chapters,
    toc: toc.length > 0 ? toc : chapters.map((c) => ({ title: c.title, chapterIndex: c.index, href: c.href, level: 0 })),
    warnings: [],
  };
  epubMetaCache.set(key, entry);
  return entry;
}

export function getEpubMeta(fileId: string, filePath: string, displayName: string): EpubMetaPayload {
  try {
    const meta = getOrLoadEpubMeta(fileId, filePath, displayName);
    return {
      fileId,
      title: meta.title,
      author: meta.author,
      language: meta.language,
      chapterCount: meta.chapters.length,
      chapters: meta.chapters.map((c) => ({ index: c.index, title: c.title, href: c.href })),
      toc: meta.toc,
      warnings: meta.warnings,
    };
  } catch (err) {
    if (err instanceof DocumentReaderError) throw err;
    if (err instanceof ZipReaderError) {
      throw new DocumentReaderError(
        err.code === 'ENCRYPTED_ARCHIVE' ? 'ENCRYPTED_DOCUMENT' : 'INVALID_DOCUMENT',
        err.message,
        err.code === 'ARCHIVE_TOO_LARGE' ? 413 : 422
      );
    }
    throw new DocumentReaderError('INVALID_DOCUMENT', err instanceof Error ? err.message : 'Unable to parse EPUB.');
  }
}

export function getEpubChapter(
  fileId: string,
  filePath: string,
  displayName: string,
  chapterIndex: number
): EpubChapterPayload {
  const meta = getOrLoadEpubMeta(fileId, filePath, displayName);
  if (chapterIndex < 0 || chapterIndex >= meta.chapters.length) {
    throw new DocumentReaderError(
      'INVALID_DOCUMENT',
      `Chapter ${chapterIndex + 1} is out of range (1–${meta.chapters.length}).`,
      404
    );
  }
  const chapter = meta.chapters[chapterIndex];
  const zip = RandomAccessZip.open(filePath);
  let html = zip.readEntryText(chapter.zipPath, EPUB_MAX_CHAPTER_BYTES);
  const chapterDir = path.posix.dirname(chapter.zipPath) === '.' ? '' : path.posix.dirname(chapter.zipPath);

  let blockedScriptsCount = 0;
  let blockedExternalUrlsCount = 0;
  let inlinedAssetsCount = 0;
  let totalInlinedBytes = 0;

  // Strip dangerous tags & event handlers
  for (const tag of ['script', 'iframe', 'object', 'embed', 'applet', 'frame', 'frameset']) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(re, () => {
      blockedScriptsCount += 1;
      return '';
    });
  }
  html = html.replace(/<base\b[^>]*\/?>/gi, () => {
    blockedExternalUrlsCount += 1;
    return '';
  });
  html = html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:refresh|content-security-policy)["']?[^>]*\/?>/gi, () => {
    blockedScriptsCount += 1;
    return '';
  });
  html = html.replace(/<form\b[^>]*>/gi, () => {
    blockedScriptsCount += 1;
    return '<div>';
  });
  html = html.replace(/<\/form>/gi, '</div>');
  html = html.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => {
    blockedScriptsCount += 1;
    return '';
  });

  const resolveEpubImageDataUri = (ref: string): string | null => {
    const clean = ref.split('?')[0].split('#')[0].trim();
    if (!clean || /^(?:https?:|\/\/|javascript:|vbscript:|data:|file:)/i.test(clean)) return null;
    let decoded = clean;
    try {
      decoded = decodeURIComponent(clean);
    } catch {
      decoded = clean;
    }
    const zipTarget = resolveZipRelativePath(chapterDir, decoded);
    if (!zipTarget || zipTarget.includes('..') || !zip.hasEntry(zipTarget)) return null;
    const ext = getLowerExtension(zipTarget);
    if (!SAFE_MEDIA_EXTS.has(ext)) return null;
    try {
      const buf = zip.readEntryBuffer(zipTarget, 2 * 1024 * 1024);
      if (totalInlinedBytes + buf.length > EPUB_MAX_INLINED_ASSETS_BYTES) return null;
      totalInlinedBytes += buf.length;
      inlinedAssetsCount += 1;
      return `data:${mimeFromExtension(ext)};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  };

  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, cssBody) => {
    const cleaned = sanitizeCssOffline(cssBody, resolveEpubImageDataUri);
    blockedExternalUrlsCount += cleaned.blockedUrls;
    return `<style>${cleaned.css}</style>`;
  });

  html = html.replace(/<link\b([^>]*?)\/?>/gi, (_m, attrs) => {
    const rel = (getXmlAttr(attrs, 'rel') || '').toLowerCase();
    const href = (getXmlAttr(attrs, 'href') || '').trim();
    if (!rel.includes('stylesheet') || !href || /^(?:https?:|\/\/|javascript:|data:|file:)/i.test(href)) {
      blockedExternalUrlsCount += 1;
      return '';
    }
    let decoded = href.split('?')[0].split('#')[0];
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw
    }
    const zipTarget = resolveZipRelativePath(chapterDir, decoded);
    if (zipTarget && !zipTarget.includes('..') && zip.hasEntry(zipTarget)) {
      try {
        const cssRaw = zip.readEntryText(zipTarget, 512 * 1024);
        if (totalInlinedBytes + cssRaw.length <= EPUB_MAX_INLINED_ASSETS_BYTES) {
          const cleaned = sanitizeCssOffline(cssRaw, resolveEpubImageDataUri);
          blockedExternalUrlsCount += cleaned.blockedUrls;
          totalInlinedBytes += cssRaw.length;
          inlinedAssetsCount += 1;
          return `<style>${cleaned.css}</style>`;
        }
      } catch {
        return '';
      }
    }
    return '';
  });

  html = html.replace(
    /\b(src|href|poster|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_m, attrName: string, dq: string | undefined, sq: string | undefined) => {
      const attr = attrName.toLowerCase();
      const val = (dq ?? sq ?? '').trim();
      if (!val) return `${attr}=""`;
      if (/^(?:javascript|vbscript|file):/i.test(val) || /^data:\s*(?:text\/html|application\/|image\/svg\+xml)/i.test(val)) {
        blockedScriptsCount += 1;
        return `${attr}=""`;
      }
      if (attr === 'href' && val.startsWith('#')) return `href="${escapeHtml(val)}"`;
      if (attr === 'src' && /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(val)) return `src="${val}"`;
      if (attr === 'src' || attr === 'xlink:href') {
        const inlined = resolveEpubImageDataUri(val);
        if (inlined) return `src="${inlined}"`;
      }
      blockedExternalUrlsCount += 1;
      return `${attr}=""`;
    }
  );

  const cspHeader = `<meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${LOCKDOWN_HTML_CSP}" /><style>html,body{max-width:740px;margin:0 auto;padding:24px 28px;line-height:1.72;font-family:Georgia,'Times New Roman',serif;box-sizing:border-box;word-wrap:break-word;}img,svg,table{max-width:100%;height:auto;}table{border-collapse:collapse;}th,td{border:1px solid rgba(128,128,128,0.28);padding:6px 10px;}</style>`;
  let sanitizedSrcDoc: string;
  if (/<head\b[^>]*>/i.test(html)) {
    sanitizedSrcDoc = html.replace(/<head\b[^>]*>/i, (m) => `${m}${cspHeader}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    sanitizedSrcDoc = html.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${cspHeader}</head>`);
  } else {
    sanitizedSrcDoc = `<!DOCTYPE html><html><head>${cspHeader}</head><body>${html}</body></html>`;
  }

  return {
    fileId,
    index: chapterIndex,
    chapterCount: meta.chapters.length,
    title: chapter.title,
    sanitizedSrcDoc,
    blockedScriptsCount,
    blockedExternalUrlsCount,
    inlinedAssetsCount,
  };
}

/* =========================================================================
 * 14. MAGIC-BYTE & CONTAINER SNIFFING + BOUNDED PAGED HEX/BINARY INSPECTOR
 * ========================================================================= */

export interface SniffedFileClassification {
  detectedReaderKind: UniversalReaderKind;
  detectedMimeType: string;
  detectedSignature: string;
  isLikelyText: boolean;
}

export function sniffFileSignatureAndKind(
  filePath: string,
  displayName: string,
  declaredMime = ''
): SniffedFileClassification {
  const byNameKind = classifyReaderKind(displayName, declaredMime);
  let head = Buffer.alloc(0);
  let size = 0;
  try {
    const stat = fs.statSync(filePath);
    size = stat.size;
    const readLen = Math.min(4096, size);
    if (readLen > 0) {
      const fd = fs.openSync(filePath, 'r');
      head = Buffer.allocUnsafe(readLen);
      try {
        fs.readSync(fd, head, 0, readLen, 0);
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    return {
      detectedReaderKind: byNameKind === 'unsupported' ? 'hex' : byNameKind,
      detectedMimeType: declaredMime || 'application/octet-stream',
      detectedSignature: 'Unreadable file',
      isLikelyText: false,
    };
  }

  const headAscii = head.subarray(0, Math.min(512, head.length)).toString('latin1');
  const trimmedHead = headAscii.replace(/^\uFEFF/, '').trimStart();

  // 1. PDF magic bytes (%PDF-)
  if (head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-') {
    return {
      detectedReaderKind: 'pdf',
      detectedMimeType: 'application/pdf',
      detectedSignature: 'PDF Document (%PDF-)',
      isLikelyText: false,
    };
  }

  // 2. RTF magic bytes ({\rtf)
  if (trimmedHead.startsWith('{\\rtf')) {
    return {
      detectedReaderKind: 'word',
      detectedMimeType: 'application/rtf',
      detectedSignature: 'Rich Text Format (RTF)',
      isLikelyText: true,
    };
  }

  // 3. ZIP-based containers (DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, ZIP)
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05)) {
    try {
      const zip = RandomAccessZip.open(filePath);
      if (zip.hasEntry('META-INF/container.xml')) {
        const mimeEntry = zip.hasEntry('mimetype') ? zip.readEntryText('mimetype', 256).trim() : '';
        if (mimeEntry.includes('epub') || getLowerExtension(displayName) === 'epub') {
          return {
            detectedReaderKind: 'epub',
            detectedMimeType: 'application/epub+zip',
            detectedSignature: 'EPUB E-Book Archive',
            isLikelyText: false,
          };
        }
      }
      if (zip.hasEntry('word/document.xml')) {
        return {
          detectedReaderKind: 'word',
          detectedMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          detectedSignature: 'Word OOXML Document (DOCX)',
          isLikelyText: false,
        };
      }
      if (zip.hasEntry('xl/workbook.xml')) {
        return {
          detectedReaderKind: 'spreadsheet',
          detectedMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          detectedSignature: 'Excel OOXML Workbook (XLSX)',
          isLikelyText: false,
        };
      }
      if (resolvePptxPresentationXmlPath(zip)) {
        return {
          detectedReaderKind: 'presentation',
          detectedMimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          detectedSignature: 'PowerPoint OOXML Presentation (PPTX)',
          isLikelyText: false,
        };
      }
      if (isOdpArchive(zip)) {
        return {
          detectedReaderKind: 'presentation',
          detectedMimeType: 'application/vnd.oasis.opendocument.presentation',
          detectedSignature: 'OpenDocument Presentation (ODP)',
          isLikelyText: false,
        };
      }
      if (zip.hasEntry('mimetype')) {
        const odfMime = zip.readEntryText('mimetype', 256).trim();
        if (odfMime === 'application/vnd.oasis.opendocument.text') {
          return { detectedReaderKind: 'word', detectedMimeType: odfMime, detectedSignature: 'OpenDocument Text (ODT)', isLikelyText: false };
        }
        if (odfMime === 'application/vnd.oasis.opendocument.spreadsheet') {
          return { detectedReaderKind: 'spreadsheet', detectedMimeType: odfMime, detectedSignature: 'OpenDocument Spreadsheet (ODS)', isLikelyText: false };
        }
        if (odfMime === 'application/vnd.oasis.opendocument.presentation') {
          return { detectedReaderKind: 'presentation', detectedMimeType: odfMime, detectedSignature: 'OpenDocument Presentation (ODP)', isLikelyText: false };
        }
      }
    } catch {
      // fall through to generic ZIP
    }
    return {
      detectedReaderKind: 'zip',
      detectedMimeType: 'application/zip',
      detectedSignature: 'ZIP Archive (PK)',
      isLikelyText: false,
    };
  }

  // 4. OLE2 Compound Binary (.doc, .xls, .ppt, encrypted OOXML, or generic OLE2)
  if (
    head.length >= 8 &&
    head[0] === 0xd0 &&
    head[1] === 0xcf &&
    head[2] === 0x11 &&
    head[3] === 0xe0 &&
    head[4] === 0xa1 &&
    head[5] === 0xb1 &&
    head[6] === 0x1a &&
    head[7] === 0xe1
  ) {
    const ole = parseOle2Container(filePath);
    if (ole) {
      if (ole.hasStream('PowerPoint Document') || ole.hasStream('Current User')) {
        return {
          detectedReaderKind: 'presentation',
          detectedMimeType: 'application/vnd.ms-powerpoint',
          detectedSignature: 'PowerPoint 97-2003 Presentation (PPT)',
          isLikelyText: false,
        };
      }
      if (ole.hasStream('WordDocument')) {
        return {
          detectedReaderKind: 'word',
          detectedMimeType: 'application/msword',
          detectedSignature: 'Word 97-2003 Document (DOC)',
          isLikelyText: false,
        };
      }
      if (ole.hasStream('Workbook') || ole.hasStream('Book')) {
        return {
          detectedReaderKind: 'spreadsheet',
          detectedMimeType: 'application/vnd.ms-excel',
          detectedSignature: 'Excel 97-2003 Workbook (XLS)',
          isLikelyText: false,
        };
      }
      if (ole.hasStream('EncryptionInfo') || ole.hasStream('EncryptedPackage')) {
        return {
          detectedReaderKind: byNameKind !== 'unsupported' ? byNameKind : 'hex',
          detectedMimeType: declaredMime || 'application/x-ole-storage',
          detectedSignature: 'Encrypted Microsoft Office Container',
          isLikelyText: false,
        };
      }
    }
    if (byNameKind === 'word' || byNameKind === 'spreadsheet' || byNameKind === 'presentation') {
      return {
        detectedReaderKind: byNameKind,
        detectedMimeType: declaredMime || 'application/octet-stream',
        detectedSignature: 'Microsoft OLE2 Compound Binary',
        isLikelyText: false,
      };
    }
    return {
      detectedReaderKind: 'hex',
      detectedMimeType: 'application/x-ole-storage',
      detectedSignature: 'OLE2 Compound Binary Container',
      isLikelyText: false,
    };
  }

  // 5. Image signatures
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    return { detectedReaderKind: 'image', detectedMimeType: 'image/png', detectedSignature: 'PNG Image', isLikelyText: false };
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { detectedReaderKind: 'image', detectedMimeType: 'image/jpeg', detectedSignature: 'JPEG Image', isLikelyText: false };
  }
  if (head.length >= 6 && (headAscii.startsWith('GIF87a') || headAscii.startsWith('GIF89a'))) {
    return { detectedReaderKind: 'image', detectedMimeType: 'image/gif', detectedSignature: 'GIF Image', isLikelyText: false };
  }
  if (head.length >= 12 && headAscii.startsWith('RIFF') && headAscii.slice(8, 12) === 'WEBP') {
    return { detectedReaderKind: 'image', detectedMimeType: 'image/webp', detectedSignature: 'WebP Image', isLikelyText: false };
  }
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) {
    return { detectedReaderKind: 'image', detectedMimeType: 'image/bmp', detectedSignature: 'BMP Bitmap Image', isLikelyText: false };
  }

  // 6. Media signatures (MP4/M4A, WebM, MP3, WAV, OGG, FLAC)
  if (head.length >= 12 && headAscii.slice(4, 8) === 'ftyp') {
    const isAudio = byNameKind === 'audio' || /^M4A /i.test(headAscii.slice(8, 12));
    return {
      detectedReaderKind: isAudio ? 'audio' : 'video',
      detectedMimeType: isAudio ? 'audio/mp4' : 'video/mp4',
      detectedSignature: isAudio ? 'M4A Audio (ISO BMFF)' : 'MP4 Video (ISO BMFF)',
      isLikelyText: false,
    };
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return { detectedReaderKind: 'video', detectedMimeType: 'video/webm', detectedSignature: 'WebM / Matroska Media', isLikelyText: false };
  }
  if (head.length >= 4 && (headAscii.startsWith('ID3') || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0))) {
    return { detectedReaderKind: 'audio', detectedMimeType: 'audio/mpeg', detectedSignature: 'MP3 Audio', isLikelyText: false };
  }
  if (head.length >= 12 && headAscii.startsWith('RIFF') && headAscii.slice(8, 12) === 'WAVE') {
    return { detectedReaderKind: 'audio', detectedMimeType: 'audio/wav', detectedSignature: 'WAV Audio', isLikelyText: false };
  }
  if (head.length >= 4 && headAscii.startsWith('fLaC')) {
    return { detectedReaderKind: 'audio', detectedMimeType: 'audio/flac', detectedSignature: 'FLAC Lossless Audio', isLikelyText: false };
  }
  if (head.length >= 4 && headAscii.startsWith('OggS')) {
    return {
      detectedReaderKind: byNameKind === 'video' ? 'video' : 'audio',
      detectedMimeType: byNameKind === 'video' ? 'video/ogg' : 'audio/ogg',
      detectedSignature: 'Ogg Media Container',
      isLikelyText: false,
    };
  }

  // 7. Executables / Known binary formats
  if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) {
    return { detectedReaderKind: 'hex', detectedMimeType: 'application/x-msdownload', detectedSignature: 'Windows PE Executable (MZ)', isLikelyText: false };
  }
  if (head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) {
    return { detectedReaderKind: 'hex', detectedMimeType: 'application/x-elf', detectedSignature: 'Linux ELF Binary', isLikelyText: false };
  }
  if (head.length >= 16 && headAscii.startsWith('SQLite format 3')) {
    return { detectedReaderKind: 'hex', detectedMimeType: 'application/vnd.sqlite3', detectedSignature: 'SQLite 3 Database', isLikelyText: false };
  }

  // 8. Text / Markup heuristics
  let nulCount = 0;
  let ctrlCount = 0;
  for (let i = 0; i < head.length; i += 1) {
    const b = head[i];
    if (b === 0) nulCount += 1;
    else if (b < 0x09 || (b > 0x0d && b < 0x20)) ctrlCount += 1;
  }
  const isLikelyText = head.length === 0 || (nulCount === 0 && ctrlCount / Math.max(1, head.length) < 0.05);

  if (isLikelyText) {
    if (/^<svg\b/i.test(trimmedHead) || (trimmedHead.startsWith('<?xml') && /<svg\b/i.test(headAscii))) {
      return { detectedReaderKind: 'image', detectedMimeType: 'image/svg+xml', detectedSignature: 'SVG Vector Graphic', isLikelyText: true };
    }
    if (/^<!doctype\s+html\b|^<html\b/i.test(trimmedHead)) {
      return { detectedReaderKind: 'html', detectedMimeType: 'text/html; charset=utf-8', detectedSignature: 'HTML Document', isLikelyText: true };
    }
    if (byNameKind !== 'unsupported') {
      return {
        detectedReaderKind: byNameKind,
        detectedMimeType: declaredMime || 'text/plain; charset=utf-8',
        detectedSignature: byNameKind === 'html' ? 'HTML Document' : 'Text / Source File',
        isLikelyText: true,
      };
    }
    return {
      detectedReaderKind: 'text',
      detectedMimeType: 'text/plain; charset=utf-8',
      detectedSignature: 'UTF-8 Plain Text',
      isLikelyText: true,
    };
  }

  return {
    detectedReaderKind: byNameKind === 'unsupported' ? 'hex' : byNameKind,
    detectedMimeType: declaredMime || 'application/octet-stream',
    detectedSignature: size === 0 ? 'Empty File (0 bytes)' : 'Binary Data',
    isLikelyText: false,
  };
}

export function readHexChunk(
  fileId: string,
  filePath: string,
  displayName: string,
  declaredMime: string,
  opts?: { offset?: number; length?: number }
): HexChunkPayload {
  const stat = fs.statSync(filePath);
  const totalBytes = stat.size;
  const reqLength = Math.max(256, Math.min(16384, Number(opts?.length) || 4096));
  const safeOffset = Math.max(0, Math.min(Math.max(0, totalBytes - 1), Math.floor(Number(opts?.offset) || 0)));
  const alignedOffset = Math.floor(safeOffset / 16) * 16;
  const readLen = totalBytes === 0 ? 0 : Math.min(reqLength, totalBytes - alignedOffset);

  const buf = Buffer.allocUnsafe(readLen);
  if (readLen > 0) {
    const fd = fs.openSync(filePath, 'r');
    try {
      fs.readSync(fd, buf, 0, readLen, alignedOffset);
    } finally {
      fs.closeSync(fd);
    }
  }

  const hexLines: HexLineRow[] = [];
  let asciiPreview = '';
  for (let i = 0; i < buf.length; i += 16) {
    const slice = buf.subarray(i, Math.min(buf.length, i + 16));
    const offsetHex = (alignedOffset + i).toString(16).toUpperCase().padStart(8, '0');
    const hexParts: string[] = [];
    let ascii = '';
    for (let j = 0; j < 16; j += 1) {
      if (j < slice.length) {
        const b = slice[j];
        hexParts.push(b.toString(16).toUpperCase().padStart(2, '0'));
        const ch = b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
        ascii += ch;
        asciiPreview += b === 0x0a || b === 0x0d || b === 0x09 || (b >= 0x20 && b <= 0x7e) ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
      }
      if (j === 7) hexParts.push('');
    }
    hexLines.push({
      offsetHex,
      hexBytes: hexParts.join(' '),
      ascii,
    });
  }

  const sniffed = sniffFileSignatureAndKind(filePath, displayName, declaredMime);
  const prevOffset = alignedOffset > 0 ? Math.max(0, alignedOffset - reqLength) : null;
  const nextOffset = alignedOffset + readLen < totalBytes ? alignedOffset + readLen : null;

  return {
    fileId,
    offset: alignedOffset,
    length: readLen,
    totalBytes,
    hexLines,
    asciiPreview,
    detectedSignature: sniffed.detectedSignature,
    detectedMime: sniffed.detectedMimeType,
    isLikelyText: sniffed.isLikelyText,
    prevOffset,
    nextOffset,
  };
}
