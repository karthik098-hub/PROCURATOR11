/**
 * Strict, non-recompressing raster image binary validation for Notes paste and managed uploads.
 * Inspects magic bytes, declared MIME consistency, and actual header pixel dimensions
 * before decoding or persisting exact original bytes.
 */

export const NOTE_IMAGE_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB per image (handles 16 MiB extension budget + overhead)
export const NOTE_PASTE_MAX_IMAGES = 60; // Maximum images accepted in one paste batch
export const NOTE_PASTE_MAX_TOTAL_BYTES = 48 * 1024 * 1024; // 48 MiB total binary image bytes per paste
export const NOTE_IMAGE_MAX_DIMENSION = 16384; // 16K px max width or height
export const NOTE_IMAGE_MAX_PIXELS = 64_000_000; // 64 megapixels per image
export const NOTE_PASTE_MAX_TOTAL_PIXELS = 250_000_000; // 250 megapixels total per paste
export const NOTE_PASTE_MAX_HTML_CHARS = 32 * 1024 * 1024; // 32M chars HTML limit (fits 16 MiB base64 + markup)

export type AllowedRasterImageMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/gif'
  | 'image/bmp';

export type ImageValidationErrorCode =
  | 'EMPTY_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'UNSUPPORTED_IMAGE'
  | 'MIME_MISMATCH'
  | 'CORRUPT_IMAGE'
  | 'INVALID_IMAGE_DIMENSIONS'
  | 'INVALID_BASE64';

export interface ValidatedImageInfo {
  ok: true;
  mimeType: AllowedRasterImageMime;
  width: number;
  height: number;
  byteLength: number;
  extension: string;
}

export interface InvalidImageInfo {
  ok: false;
  code: ImageValidationErrorCode;
  message: string;
}

export type ImageInspectionResult = ValidatedImageInfo | InvalidImageInfo;

const ALLOWED_MIMES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);

export function normalizeRasterMime(rawMime: string | null | undefined): AllowedRasterImageMime | null {
  const low = String(rawMime || '')
    .trim()
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (!low) return null;
  if (low === 'image/jpg' || low === 'image/pjpeg') return 'image/jpeg';
  if (low === 'image/x-png') return 'image/png';
  if (low === 'image/x-ms-bmp') return 'image/bmp';
  return ALLOWED_MIMES.has(low) ? (low as AllowedRasterImageMime) : null;
}

export function extensionForRasterMime(mime: AllowedRasterImageMime): string {
  switch (mime) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    case 'image/bmp':
      return '.bmp';
  }
}

function readUint16BE(b: Uint8Array, off: number): number {
  return ((b[off] << 8) | b[off + 1]) >>> 0;
}

function readUint16LE(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8)) >>> 0;
}

function readUint24LE(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16)) >>> 0;
}

function readUint32BE(b: Uint8Array, off: number): number {
  return (((b[off] << 24) >>> 0) + ((b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3])) >>> 0;
}

function readInt32LE(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) | 0;
}

function asciiAt(b: Uint8Array, off: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && off + i < b.length; i++) {
    out += String.fromCharCode(b[off + i]);
  }
  return out;
}

function parsePngDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  if (
    b[0] !== 0x89 ||
    b[1] !== 0x50 ||
    b[2] !== 0x4e ||
    b[3] !== 0x47 ||
    b[4] !== 0x0d ||
    b[5] !== 0x0a ||
    b[6] !== 0x1a ||
    b[7] !== 0x0a
  ) {
    return null;
  }
  if (asciiAt(b, 12, 4) !== 'IHDR') return null;
  const ihdrLen = readUint32BE(b, 8);
  if (ihdrLen < 13) return null;
  const width = readUint32BE(b, 16);
  const height = readUint32BE(b, 20);
  if (width === 0 || height === 0) return null;
  return { width, height };
}

function parseJpegDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 1 < b.length) {
    if (b[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < b.length && b[offset] === 0xff) offset++;
    if (offset >= b.length) break;
    const marker = b[offset];
    offset++;

    // Standalone markers without length field (RSTn, TEM, SOI, EOI)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break; // EOI
      continue;
    }
    if (marker === 0xda) {
      // Start of Scan: dimensions should appear before SOS
      break;
    }
    if (offset + 1 >= b.length) break;
    const segLen = readUint16BE(b, offset);
    if (segLen < 2 || offset + segLen > b.length) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segLen < 7 || offset + 6 >= b.length) return null;
      const height = readUint16BE(b, offset + 3);
      const width = readUint16BE(b, offset + 5);
      if (width === 0 || height === 0) return null;
      return { width, height };
    }
    offset += segLen;
  }
  return null;
}

function parseWebpDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  if (asciiAt(b, 0, 4) !== 'RIFF' || asciiAt(b, 8, 4) !== 'WEBP') return null;
  const chunkId = asciiAt(b, 12, 4);
  if (chunkId === 'VP8X' && b.length >= 30) {
    const width = readUint24LE(b, 24) + 1;
    const height = readUint24LE(b, 27) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkId === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
    const b1 = b[21];
    const b2 = b[22];
    const b3 = b[23];
    const b4 = b[24];
    const width = 1 + (((b2 & 0x3f) << 8) | b1);
    const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkId === 'VP8 ' && b.length >= 30) {
    if (b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      const width = readUint16LE(b, 26) & 0x3fff;
      const height = readUint16LE(b, 28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  return null;
}

function parseGifDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 10) return null;
  const sig = asciiAt(b, 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const width = readUint16LE(b, 6);
  const height = readUint16LE(b, 8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseBmpDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 26 || b[0] !== 0x42 || b[1] !== 0x4d) return null;
  const dibSize = readInt32LE(b, 14);
  if (dibSize === 12 && b.length >= 22) {
    const width = readUint16LE(b, 18);
    const height = readUint16LE(b, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (dibSize >= 40) {
    const width = Math.abs(readInt32LE(b, 18));
    const height = Math.abs(readInt32LE(b, 22));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

/**
 * Validates raster magic bytes, MIME consistency, byte size, and header pixel dimensions.
 * Never infers image validity from declared MIME alone and never accepts SVG or active content.
 */
export function inspectImageBinary(
  bytes: Uint8Array,
  declaredMime?: string | null
): ImageInspectionResult {
  if (!bytes || bytes.length === 0) {
    return { ok: false, code: 'EMPTY_IMAGE', message: 'Image payload is empty.' };
  }
  if (bytes.length > NOTE_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      code: 'IMAGE_TOO_LARGE',
      message: `Image exceeds the ${Math.round(NOTE_IMAGE_MAX_BYTES / (1024 * 1024))} MiB per-image limit.`,
    };
  }

  let detectedMime: AllowedRasterImageMime | null = null;
  let dims: { width: number; height: number } | null = null;

  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    detectedMime = 'image/png';
    dims = parsePngDimensions(bytes);
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detectedMime = 'image/jpeg';
    dims = parseJpegDimensions(bytes);
  } else if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
    detectedMime = 'image/webp';
    dims = parseWebpDimensions(bytes);
  } else if (bytes.length >= 6 && (asciiAt(bytes, 0, 6) === 'GIF87a' || asciiAt(bytes, 0, 6) === 'GIF89a')) {
    detectedMime = 'image/gif';
    dims = parseGifDimensions(bytes);
  } else if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    detectedMime = 'image/bmp';
    dims = parseBmpDimensions(bytes);
  }

  if (!detectedMime) {
    return {
      ok: false,
      code: 'UNSUPPORTED_IMAGE',
      message: 'Only valid PNG, JPEG, WebP, GIF, and BMP raster images are supported.',
    };
  }

  const trimmedDeclared = String(declaredMime || '')
    .trim()
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (trimmedDeclared && trimmedDeclared !== 'application/octet-stream') {
    const normalizedDeclared = normalizeRasterMime(trimmedDeclared);
    if (!normalizedDeclared) {
      return {
        ok: false,
        code: 'UNSUPPORTED_IMAGE',
        message: `Declared image MIME "${trimmedDeclared}" is not supported.`,
      };
    }
    if (normalizedDeclared !== detectedMime) {
      return {
        ok: false,
        code: 'MIME_MISMATCH',
        message: `Image bytes (${detectedMime}) do not match declared type (${normalizedDeclared}).`,
      };
    }
  }

  if (!dims || dims.width <= 0 || dims.height <= 0) {
    return {
      ok: false,
      code: 'CORRUPT_IMAGE',
      message: `Image header is incomplete or corrupted for ${detectedMime}.`,
    };
  }

  if (
    dims.width > NOTE_IMAGE_MAX_DIMENSION ||
    dims.height > NOTE_IMAGE_MAX_DIMENSION ||
    dims.width * dims.height > NOTE_IMAGE_MAX_PIXELS
  ) {
    return {
      ok: false,
      code: 'INVALID_IMAGE_DIMENSIONS',
      message: `Image dimensions (${dims.width}x${dims.height}) exceed safety limits.`,
    };
  }

  return {
    ok: true,
    mimeType: detectedMime,
    width: dims.width,
    height: dims.height,
    byteLength: bytes.length,
    extension: extensionForRasterMime(detectedMime),
  };
}

function decodeBase64ToBytes(b64Clean: string): Uint8Array | null {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64Clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
    const bin = atob(b64Clean);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      arr[i] = bin.charCodeAt(i);
    }
    return arr;
  }
  return null;
}

export type Base64ImageDecodeResult =
  | {
      ok: true;
      bytes: Uint8Array;
      mimeType: AllowedRasterImageMime;
      width: number;
      height: number;
      extension: string;
    }
  | InvalidImageInfo;

/**
 * Validates encoded base64 length BEFORE decoding, verifies base64 alphabet,
 * decodes unmodified binary bytes, and verifies magic bytes, MIME, and pixel dimensions.
 */
export function decodeBase64DataUrlSafely(src: string): Base64ImageDecodeResult {
  const trimmed = String(src || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) {
    return { ok: false, code: 'INVALID_BASE64', message: 'Malformed image data URL.' };
  }

  const header = trimmed.slice(0, commaIdx);
  const metaMatch = header.match(/^data:([^;,]+);base64$/i);
  if (!metaMatch) {
    return {
      ok: false,
      code: 'UNSUPPORTED_IMAGE',
      message: 'Only base64-encoded PNG, JPEG, WebP, GIF, or BMP data URLs are supported.',
    };
  }

  const declaredMime = normalizeRasterMime(metaMatch[1]);
  if (!declaredMime) {
    return {
      ok: false,
      code: 'UNSUPPORTED_IMAGE',
      message: `Unsupported embedded image format: ${metaMatch[1]}.`,
    };
  }

  const rawPayload = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!rawPayload) {
    return { ok: false, code: 'EMPTY_IMAGE', message: 'Embedded image payload is empty.' };
  }

  const maxEncodedLen = Math.ceil(NOTE_IMAGE_MAX_BYTES / 3) * 4 + 4;
  if (rawPayload.length > maxEncodedLen) {
    return {
      ok: false,
      code: 'IMAGE_TOO_LARGE',
      message: `Embedded image exceeds the ${Math.round(NOTE_IMAGE_MAX_BYTES / (1024 * 1024))} MiB per-image limit.`,
    };
  }

  if (rawPayload.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(rawPayload)) {
    return {
      ok: false,
      code: 'INVALID_BASE64',
      message: 'Embedded image contains invalid base64 characters.',
    };
  }

  let bytes: Uint8Array | null = null;
  try {
    bytes = decodeBase64ToBytes(rawPayload);
  } catch {
    return { ok: false, code: 'INVALID_BASE64', message: 'Failed to decode base64 image data.' };
  }
  if (!bytes) {
    return { ok: false, code: 'INVALID_BASE64', message: 'Base64 decoder is unavailable.' };
  }

  const inspected = inspectImageBinary(bytes, declaredMime);
  if (!inspected.ok) {
    return inspected;
  }

  return {
    ok: true,
    bytes,
    mimeType: inspected.mimeType,
    width: inspected.width,
    height: inspected.height,
    extension: inspected.extension,
  };
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}
