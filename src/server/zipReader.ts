import fs from 'node:fs';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

export interface ZipEntryMeta {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  isEncrypted: boolean;
}

export class ZipReaderError extends Error {
  code: 'INVALID_ARCHIVE' | 'UNSUPPORTED_ARCHIVE' | 'ENCRYPTED_ARCHIVE' | 'ARCHIVE_TOO_LARGE' | 'ENTRY_NOT_FOUND';
  constructor(
    code: 'INVALID_ARCHIVE' | 'UNSUPPORTED_ARCHIVE' | 'ENCRYPTED_ARCHIVE' | 'ARCHIVE_TOO_LARGE' | 'ENTRY_NOT_FOUND',
    message: string
  ) {
    super(message);
    this.code = code;
    this.name = 'ZipReaderError';
  }
}

const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

const MAX_CENTRAL_DIR_BYTES = 32 * 1024 * 1024; // 32 MB central directory cap
const MAX_ENTRIES = 50_000;
const DEFAULT_MAX_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB per decompressed XML/media entry
const MAX_COMPRESSION_RATIO = 1000; // ZIP-bomb guard for extreme inflation (>4 MB entries)

export function normalizeZipEntryName(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/');
  const normalized: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') return null; // Reject path traversal entries
    normalized.push(part);
  }
  if (normalized.length === 0) return null;
  return normalized.join('/') + (cleaned.endsWith('/') ? '/' : '');
}

/**
 * Bounded, random-access ZIP reader operating directly on a file descriptor
 * without loading the archive into RAM. Protects against path traversal and ZIP bombs.
 */
export class RandomAccessZip {
  readonly filePath: string;
  readonly fileSize: number;
  readonly entries: ZipEntryMeta[];
  private readonly entryMap: Map<string, ZipEntryMeta>;
  private readonly lowerMap: Map<string, ZipEntryMeta>;

  private constructor(filePath: string, fileSize: number, entries: ZipEntryMeta[]) {
    this.filePath = filePath;
    this.fileSize = fileSize;
    this.entries = entries;
    this.entryMap = new Map();
    this.lowerMap = new Map();
    for (const entry of entries) {
      this.entryMap.set(entry.name, entry);
      this.lowerMap.set(entry.name.toLowerCase(), entry);
    }
  }

  static open(filePath: string): RandomAccessZip {
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    if (fileSize < 22) {
      throw new ZipReaderError('INVALID_ARCHIVE', 'File is too small to be a valid ZIP archive.');
    }

    const fd = fs.openSync(filePath, 'r');
    try {
      const searchWindow = Math.min(fileSize, 65557);
      const tailOffset = fileSize - searchWindow;
      const tailBuf = Buffer.allocUnsafe(searchWindow);
      fs.readSync(fd, tailBuf, 0, searchWindow, tailOffset);

      let eocdPos = -1;
      for (let i = searchWindow - 22; i >= 0; i -= 1) {
        if (tailBuf.readUInt32LE(i) === EOCD_SIG) {
          const commentLen = tailBuf.readUInt16LE(i + 20);
          if (i + 22 + commentLen === searchWindow) {
            eocdPos = i;
            break;
          }
          if (eocdPos === -1 && i + 22 + commentLen <= searchWindow) {
            eocdPos = i;
          }
        }
      }
      if (eocdPos === -1) {
        throw new ZipReaderError('INVALID_ARCHIVE', 'ZIP End of Central Directory record not found.');
      }

      let cdSize = tailBuf.readUInt32LE(eocdPos + 12);
      let cdOffset = tailBuf.readUInt32LE(eocdPos + 16);
      let entryCount = tailBuf.readUInt16LE(eocdPos + 10);

      // Check ZIP64 EOCD locator right before EOCD
      if (eocdPos >= 20 && tailBuf.readUInt32LE(eocdPos - 20) === ZIP64_EOCD_LOCATOR_SIG) {
        const z64EocdOffset = Number(tailBuf.readBigUInt64LE(eocdPos - 12));
        if (z64EocdOffset >= 0 && z64EocdOffset + 56 <= fileSize) {
          const z64Buf = Buffer.allocUnsafe(56);
          fs.readSync(fd, z64Buf, 0, 56, z64EocdOffset);
          if (z64Buf.readUInt32LE(0) === ZIP64_EOCD_SIG) {
            entryCount = Number(z64Buf.readBigUInt64LE(32));
            cdSize = Number(z64Buf.readBigUInt64LE(40));
            cdOffset = Number(z64Buf.readBigUInt64LE(48));
          }
        }
      }

      if (cdSize > MAX_CENTRAL_DIR_BYTES || cdOffset < 0 || cdOffset + cdSize > fileSize) {
        throw new ZipReaderError('INVALID_ARCHIVE', 'ZIP Central Directory bounds are invalid or exceed safety limits.');
      }

      const cdBuf = Buffer.allocUnsafe(cdSize);
      fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

      const entries: ZipEntryMeta[] = [];
      let ptr = 0;
      while (ptr + 46 <= cdBuf.length && entries.length < MAX_ENTRIES) {
        if (cdBuf.readUInt32LE(ptr) !== CD_SIG) break;
        const flags = cdBuf.readUInt16LE(ptr + 8);
        const method = cdBuf.readUInt16LE(ptr + 10);
        let compressedSize = cdBuf.readUInt32LE(ptr + 20);
        let uncompressedSize = cdBuf.readUInt32LE(ptr + 24);
        const nameLen = cdBuf.readUInt16LE(ptr + 28);
        const extraLen = cdBuf.readUInt16LE(ptr + 30);
        const commentLen = cdBuf.readUInt16LE(ptr + 32);
        let localHeaderOffset = cdBuf.readUInt32LE(ptr + 42);

        const nameEnd = ptr + 46 + nameLen;
        const extraEnd = nameEnd + extraLen;
        const nextPtr = extraEnd + commentLen;
        if (nextPtr > cdBuf.length) break;

        const nameSlice = cdBuf.subarray(ptr + 46, nameEnd);
        let rawName = nameSlice.toString('utf8');
        if (!(flags & 0x0800) && rawName.includes('\uFFFD')) {
          rawName = nameSlice.toString('latin1');
        }

        // Parse ZIP64 extra field (header ID 0x0001) if needed
        if (
          compressedSize === 0xffffffff ||
          uncompressedSize === 0xffffffff ||
          localHeaderOffset === 0xffffffff
        ) {
          let ex = nameEnd;
          while (ex + 4 <= extraEnd) {
            const headerId = cdBuf.readUInt16LE(ex);
            const dataSize = cdBuf.readUInt16LE(ex + 2);
            const dataStart = ex + 4;
            if (headerId === 0x0001 && dataStart + dataSize <= extraEnd) {
              let fieldPos = dataStart;
              if (uncompressedSize === 0xffffffff && fieldPos + 8 <= dataStart + dataSize) {
                uncompressedSize = Number(cdBuf.readBigUInt64LE(fieldPos));
                fieldPos += 8;
              }
              if (compressedSize === 0xffffffff && fieldPos + 8 <= dataStart + dataSize) {
                compressedSize = Number(cdBuf.readBigUInt64LE(fieldPos));
                fieldPos += 8;
              }
              if (localHeaderOffset === 0xffffffff && fieldPos + 8 <= dataStart + dataSize) {
                localHeaderOffset = Number(cdBuf.readBigUInt64LE(fieldPos));
              }
              break;
            }
            ex = dataStart + dataSize;
          }
        }

        const safeName = normalizeZipEntryName(rawName);
        if (safeName) {
          entries.push({
            name: safeName,
            method,
            flags,
            compressedSize,
            uncompressedSize,
            localHeaderOffset,
            isDirectory: safeName.endsWith('/'),
            isEncrypted: Boolean(flags & 0x01),
          });
        }

        ptr = nextPtr;
      }

      if (entries.length === 0 && entryCount > 0) {
        throw new ZipReaderError('INVALID_ARCHIVE', 'Archive contains no valid safe entries.');
      }

      return new RandomAccessZip(filePath, fileSize, entries);
    } finally {
      fs.closeSync(fd);
    }
  }

  getEntry(name: string): ZipEntryMeta | undefined {
    const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
    return this.entryMap.get(clean) || this.lowerMap.get(clean.toLowerCase());
  }

  hasEntry(name: string): boolean {
    return Boolean(this.getEntry(name));
  }

  listEntries(prefix?: string): ZipEntryMeta[] {
    if (!prefix) return this.entries;
    const norm = prefix.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    return this.entries.filter((e) => e.name.toLowerCase().startsWith(norm));
  }

  private resolveEntryDataRange(entry: ZipEntryMeta): { dataOffset: number; compressedSize: number } {
    if (entry.isEncrypted) {
      throw new ZipReaderError('ENCRYPTED_ARCHIVE', `Archive entry "${entry.name}" is password-protected or encrypted.`);
    }
    if (entry.method !== 0 && entry.method !== 8) {
      throw new ZipReaderError(
        'UNSUPPORTED_ARCHIVE',
        `Unsupported ZIP compression method (${entry.method}) for "${entry.name}". Re-save with standard Deflate ZIP compression.`
      );
    }
    if (entry.localHeaderOffset < 0 || entry.localHeaderOffset + 30 > this.fileSize) {
      throw new ZipReaderError('INVALID_ARCHIVE', `Corrupted local file header offset for "${entry.name}".`);
    }

    const fd = fs.openSync(this.filePath, 'r');
    try {
      const localHdr = Buffer.allocUnsafe(30);
      fs.readSync(fd, localHdr, 0, 30, entry.localHeaderOffset);
      if (localHdr.readUInt32LE(0) !== LOCAL_SIG) {
        throw new ZipReaderError('INVALID_ARCHIVE', `Invalid ZIP local header signature for "${entry.name}".`);
      }
      const fnameLen = localHdr.readUInt16LE(26);
      const extraLen = localHdr.readUInt16LE(28);
      const dataOffset = entry.localHeaderOffset + 30 + fnameLen + extraLen;
      if (dataOffset + entry.compressedSize > this.fileSize) {
        throw new ZipReaderError('INVALID_ARCHIVE', `Compressed entry "${entry.name}" exceeds archive bounds.`);
      }
      return { dataOffset, compressedSize: entry.compressedSize };
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Read an archive entry into memory with strict ZIP-bomb size and compression-ratio protection.
   */
  readEntryBuffer(name: string, maxBytes = DEFAULT_MAX_ENTRY_BYTES): Buffer {
    const entry = this.getEntry(name);
    if (!entry) {
      throw new ZipReaderError('ENTRY_NOT_FOUND', `Entry not found in archive: ${name}`);
    }
    if (entry.uncompressedSize > maxBytes) {
      throw new ZipReaderError(
        'ARCHIVE_TOO_LARGE',
        `Archive entry "${entry.name}" (${entry.uncompressedSize} bytes) exceeds safe reader limit (${maxBytes} bytes).`
      );
    }
    if (
      entry.compressedSize > 0 &&
      entry.uncompressedSize > 4 * 1024 * 1024 &&
      entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO
    ) {
      throw new ZipReaderError(
        'ARCHIVE_TOO_LARGE',
        `Archive entry "${entry.name}" rejected due to unsafe compression ratio (possible ZIP bomb).`
      );
    }

    const { dataOffset, compressedSize } = this.resolveEntryDataRange(entry);
    if (compressedSize === 0 && entry.uncompressedSize === 0) {
      return Buffer.alloc(0);
    }
    const fd = fs.openSync(this.filePath, 'r');
    let compressedBuf: Buffer;
    try {
      compressedBuf = Buffer.allocUnsafe(compressedSize);
      if (compressedSize > 0) {
        fs.readSync(fd, compressedBuf, 0, compressedSize, dataOffset);
      }
    } finally {
      fs.closeSync(fd);
    }

    if (entry.method === 0) {
      if (compressedBuf.length > maxBytes) {
        throw new ZipReaderError('ARCHIVE_TOO_LARGE', `Entry "${entry.name}" exceeds maximum readable size.`);
      }
      return compressedBuf;
    }

    try {
      const inflated = zlib.inflateRawSync(compressedBuf, { maxOutputLength: maxBytes });
      if (
        compressedSize > 0 &&
        inflated.length > 4 * 1024 * 1024 &&
        inflated.length / compressedSize > MAX_COMPRESSION_RATIO
      ) {
        throw new ZipReaderError(
          'ARCHIVE_TOO_LARGE',
          `Archive entry "${entry.name}" exceeded safe decompression ratio.`
        );
      }
      return inflated;
    } catch (err) {
      if (err instanceof ZipReaderError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/maxOutputLength|output length/i.test(msg)) {
        throw new ZipReaderError('ARCHIVE_TOO_LARGE', `Entry "${entry.name}" exceeds safe uncompressed size limit.`);
      }
      throw new ZipReaderError('INVALID_ARCHIVE', `Failed to decompress "${entry.name}": ${msg}`);
    }
  }

  readEntryText(name: string, maxBytes = DEFAULT_MAX_ENTRY_BYTES): string {
    return this.readEntryBuffer(name, maxBytes).toString('utf8');
  }

  /**
   * Stream-decompress a potentially very large archive entry (e.g. 100,000-row worksheet XML)
   * with strict byte-limit enforcement and bounded RAM.
   */
  createEntryReadStream(name: string, maxUncompressedBytes = 256 * 1024 * 1024): Readable {
    const entry = this.getEntry(name);
    if (!entry) {
      throw new ZipReaderError('ENTRY_NOT_FOUND', `Entry not found in archive: ${name}`);
    }
    const { dataOffset, compressedSize } = this.resolveEntryDataRange(entry);
    if (compressedSize === 0) {
      return Readable.from(Buffer.alloc(0));
    }
    const fileStream = fs.createReadStream(this.filePath, {
      start: dataOffset,
      end: dataOffset + compressedSize - 1,
      highWaterMark: 64 * 1024,
    });

    if (entry.method === 0) {
      return fileStream;
    }

    const inflater = zlib.createInflateRaw({ chunkSize: 64 * 1024 });
    let bytesOut = 0;
    const output = new Readable({ read() {} });

    inflater.on('data', (chunk: Buffer) => {
      bytesOut += chunk.length;
      if (
        bytesOut > maxUncompressedBytes ||
        (compressedSize > 0 && bytesOut > 4 * 1024 * 1024 && bytesOut / compressedSize > MAX_COMPRESSION_RATIO)
      ) {
        fileStream.destroy();
        inflater.destroy();
        output.destroy(
          new ZipReaderError('ARCHIVE_TOO_LARGE', `Decompression stream for "${entry.name}" exceeded safety limit.`)
        );
        return;
      }
      output.push(chunk);
    });
    inflater.on('end', () => output.push(null));
    inflater.on('error', (err) => output.destroy(new ZipReaderError('INVALID_ARCHIVE', err.message)));
    fileStream.on('error', (err) => output.destroy(err));

    fileStream.pipe(inflater);
    return output;
  }
}
