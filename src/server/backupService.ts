import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { APP_VERSION } from '../shared/version';
import { nowIso, type ProcuratorDatabase, resolveSafeManagedPath } from './db';

export interface ManagedFileBackupEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
  dataBase64: string;
}

export interface VaultBlobBackupEntry {
  filename: string;
  sizeBytes: number;
  sha256: string;
  dataBase64: string;
}

export interface BackupManifestV2 {
  format: 'procurator-workspace-backup-v2';
  kind: 'full' | 'data-only' | 'settings-only';
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  databaseChecksumSha256: string;
  filesChecksumSha256: string;
  blobsChecksumSha256: string;
  totalChecksumSha256: string;
  encryptedVaultIncluded: boolean;
  managedFilesIncluded: boolean;
  tableCounts: Record<string, number>;
  fileCounts: {
    managedFiles: number;
    vaultBlobs: number;
  };
  metadata?: {
    platform: string;
    nodeVersion: string;
  };
}

export interface BackupArchiveV2 {
  manifest: BackupManifestV2;
  data: Record<string, Array<Record<string, unknown>>>;
  files: Record<string, ManagedFileBackupEntry>;
  vaultBlobs: Record<string, VaultBlobBackupEntry>;
}

export interface BackupManifestV1 {
  format: 'procurator-workspace-backup-v1';
  kind: 'full' | 'data-only' | 'settings-only';
  schemaVersion?: number;
  createdAt?: string;
  checksumSha256?: string;
  encryptedVaultIncluded?: boolean;
  tableCounts?: Record<string, number>;
}

export interface BackupArchiveV1 {
  manifest: BackupManifestV1;
  data: Record<string, Array<Record<string, unknown>>>;
  vaultBlobs?: Record<string, string>;
}

export type AnyBackupArchive = BackupArchiveV2 | BackupArchiveV1;

export interface BackupListItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  kind: string;
  format: string;
  schemaVersion: number;
  appVersion?: string;
  verified: boolean;
  tableCount: number;
  filesCount: number;
  blobsCount: number;
}

export interface VerificationResult {
  valid: boolean;
  errors: string[];
  format: string;
  kind: string;
  schemaVersion: number;
  appVersion?: string;
  createdAt: string;
  tableCount: number;
  rowCount: number;
  filesCount: number;
  blobsCount: number;
}

const SETTINGS_TABLES = [
  'preferences',
  'themes',
  'favourite_colors',
  'recent_colors',
  'security_config',
];

// Threshold above which disk-backed .procurator archives are parsed/verified via streaming
// rather than fs.readFileSync('utf-8') + JSON.parse (avoids V8 max-string-length ~512 MiB limits).
const STREAM_READ_THRESHOLD_BYTES = 64 * 1024 * 1024;
// 65,532 is a multiple of 3 so sequential Base64 chunks concatenate seamlessly without internal '=' padding.
const BASE64_BINARY_CHUNK_BYTES = 65_532;
const FILE_HASH_CHUNK_BYTES = 1024 * 1024;

class BufferedFileWriter {
  private fd: number;
  private buf = '';
  private readonly flushThreshold = 512 * 1024;

  constructor(private readonly filePath: string) {
    this.fd = fs.openSync(filePath, 'w');
  }

  public write(str: string): void {
    if (!str) return;
    if (str.length >= this.flushThreshold) {
      this.flush();
      fs.writeSync(this.fd, str, null, 'utf-8');
      return;
    }
    this.buf += str;
    if (this.buf.length >= this.flushThreshold) {
      this.flush();
    }
  }

  public flush(): void {
    if (this.buf.length > 0) {
      fs.writeSync(this.fd, this.buf, null, 'utf-8');
      this.buf = '';
    }
  }

  public close(): void {
    try {
      this.flush();
    } finally {
      fs.closeSync(this.fd);
    }
  }
}

function hashFileStreamSync(filePath: string): { sizeBytes: number; sha256: string } {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(FILE_HASH_CHUNK_BYTES);
  const fd = fs.openSync(filePath, 'r');
  let sizeBytes = 0;
  try {
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read <= 0) break;
      const slice = read === buf.length ? buf : buf.subarray(0, read);
      hash.update(slice);
      sizeBytes += read;
    }
  } finally {
    fs.closeSync(fd);
  }
  return { sizeBytes, sha256: hash.digest('hex') };
}

function writeFileBase64ChunksSync(
  writer: BufferedFileWriter,
  sourcePath: string,
  expectedSha256?: string
): { sizeBytes: number; sha256: string } {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(BASE64_BINARY_CHUNK_BYTES);
  const fd = fs.openSync(sourcePath, 'r');
  let sizeBytes = 0;
  try {
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read <= 0) break;
      const slice = read === buf.length ? buf : buf.subarray(0, read);
      hash.update(slice);
      sizeBytes += read;
      writer.write(slice.toString('base64'));
    }
  } finally {
    fs.closeSync(fd);
  }
  const actualSha = hash.digest('hex');
  if (expectedSha256 && actualSha !== expectedSha256) {
    throw new Error(`CRITICAL_MIGRATION_BACKUP_FAILED: Source file mutated during backup (${sourcePath})`);
  }
  return { sizeBytes, sha256: actualSha };
}

function writeStringInChunks(writer: BufferedFileWriter, str: string): void {
  const step = 4 * 1024 * 1024;
  if (str.length <= step) {
    writer.write(str);
    return;
  }
  for (let i = 0; i < str.length; i += step) {
    writer.write(str.slice(i, i + step));
  }
}

function collectFilesRecursive(
  baseDir: string,
  currentDir: string,
  out: Record<string, ManagedFileBackupEntry>
): void {
  if (!fs.existsSync(currentDir)) return;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, full, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      // Verify path containment before reading
      resolveSafeManagedPath(baseDir, rel);
      const buf = fs.readFileSync(full);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      out[rel] = {
        relativePath: rel,
        sizeBytes: buf.length,
        sha256,
        dataBase64: buf.toString('base64'),
      };
    }
  }
}

interface DiskBackupFileMeta {
  relKey: string;
  diskPath: string;
  sizeBytes: number;
  sha256: string;
}

function collectFileMetadataRecursive(
  baseDir: string,
  currentDir: string,
  keyPrefix: string,
  out: DiskBackupFileMeta[],
  onProgress?: (msg: string) => void
): void {
  if (!fs.existsSync(currentDir)) return;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFileMetadataRecursive(baseDir, full, keyPrefix, out, onProgress);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      resolveSafeManagedPath(baseDir, rel);
      const relKey = keyPrefix ? `${keyPrefix}${rel}` : rel;
      const { sizeBytes, sha256 } = hashFileStreamSync(full);
      out.push({ relKey, diskPath: full, sizeBytes, sha256 });
      if (onProgress && out.length % 25 === 0) {
        onProgress(`Verifying backup files (${out.length})...`);
      }
    }
  }
}

function collectDatabaseExport(
  dbStore: ProcuratorDatabase,
  kind: 'full' | 'data-only' | 'settings-only'
): {
  data: Record<string, Array<Record<string, unknown>>>;
  tableCounts: Record<string, number>;
  databaseChecksumSha256: string;
} {
  const allUserTables = dbStore.getAllUserTableNames();
  const tablesToExport =
    kind === 'settings-only'
      ? allUserTables.filter((t) => SETTINGS_TABLES.includes(t))
      : allUserTables;

  const data: Record<string, Array<Record<string, unknown>>> = {};
  const tableCounts: Record<string, number> = {};

  for (const table of tablesToExport) {
    if (!/^[a-zA-Z0-9_]+$/.test(table)) continue;
    const rows = dbStore.db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>;
    data[table] = rows;
    tableCounts[table] = rows.length;
  }

  const databaseChecksumSha256 = hashDatabaseDataIncremental(data);

  return {
    data,
    tableCounts,
    databaseChecksumSha256,
  };
}

function hashDatabaseDataIncremental(data: Record<string, Array<Record<string, unknown>>>): string {
  const dbHash = crypto.createHash('sha256');
  dbHash.update('{');
  const dataEntries = Object.entries(data);
  for (let i = 0; i < dataEntries.length; i += 1) {
    const [tbl, rows] = dataEntries[i];
    if (i > 0) dbHash.update(',');
    dbHash.update(`${JSON.stringify(tbl)}:[`);
    if (Array.isArray(rows)) {
      for (let j = 0; j < rows.length; j += 1) {
        if (j > 0) dbHash.update(',');
        dbHash.update(JSON.stringify(rows[j]));
      }
    }
    dbHash.update(']');
  }
  dbHash.update('}');
  return dbHash.digest('hex');
}

export function buildCompleteBackupArchive(
  dbStore: ProcuratorDatabase,
  kind: 'full' | 'data-only' | 'settings-only' = 'full'
): BackupArchiveV2 {
  const { data, tableCounts, databaseChecksumSha256 } = collectDatabaseExport(dbStore, kind);

  const files: Record<string, ManagedFileBackupEntry> = {};
  if (kind !== 'settings-only') {
    if (fs.existsSync(dbStore.paths.filesDir)) {
      collectFilesRecursive(dbStore.paths.filesDir, dbStore.paths.filesDir, files);
    }
    if (fs.existsSync(dbStore.paths.startupDir)) {
      const startupFiles: Record<string, ManagedFileBackupEntry> = {};
      collectFilesRecursive(dbStore.paths.startupDir, dbStore.paths.startupDir, startupFiles);
      for (const [k, v] of Object.entries(startupFiles)) {
        files[`startup/${k}`] = {
          ...v,
          relativePath: `startup/${k}`,
        };
      }
    }
  }

  const vaultBlobs: Record<string, VaultBlobBackupEntry> = {};
  if (kind !== 'settings-only' && fs.existsSync(dbStore.paths.vaultBlobsDir)) {
    for (const fname of fs.readdirSync(dbStore.paths.vaultBlobsDir)) {
      if (!/^[a-zA-Z0-9_-]+\.enc$/.test(fname)) continue;
      const full = resolveSafeManagedPath(dbStore.paths.vaultBlobsDir, fname);
      if (!fs.statSync(full).isFile()) continue;
      const buf = fs.readFileSync(full);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      vaultBlobs[fname] = {
        filename: fname,
        sizeBytes: buf.length,
        sha256,
        dataBase64: buf.toString('base64'),
      };
    }
  }

  const sortedFileKeys = Object.keys(files).sort();
  const filesChecksumSha256 = crypto
    .createHash('sha256')
    .update(sortedFileKeys.map((k) => `${k}:${files[k].sha256}`).join('|'))
    .digest('hex');

  const sortedBlobKeys = Object.keys(vaultBlobs).sort();
  const blobsChecksumSha256 = crypto
    .createHash('sha256')
    .update(sortedBlobKeys.map((k) => `${k}:${vaultBlobs[k].sha256}`).join('|'))
    .digest('hex');

  const totalChecksumSha256 = crypto
    .createHash('sha256')
    .update(`${databaseChecksumSha256}:${filesChecksumSha256}:${blobsChecksumSha256}`)
    .digest('hex');

  const schemaVersion = dbStore.getSchemaVersion();

  const manifest: BackupManifestV2 = {
    format: 'procurator-workspace-backup-v2',
    kind,
    schemaVersion,
    appVersion: APP_VERSION,
    createdAt: nowIso(),
    databaseChecksumSha256,
    filesChecksumSha256,
    blobsChecksumSha256,
    totalChecksumSha256,
    encryptedVaultIncluded: kind !== 'settings-only',
    managedFilesIncluded: kind !== 'settings-only',
    tableCounts,
    fileCounts: {
      managedFiles: Object.keys(files).length,
      vaultBlobs: Object.keys(vaultBlobs).length,
    },
    metadata: {
      platform: process.platform,
      nodeVersion: process.version,
    },
  };

  return {
    manifest,
    data,
    files,
    vaultBlobs,
  };
}

function writeDataSection(writer: BufferedFileWriter, data: Record<string, Array<Record<string, unknown>>>): void {
  writer.write('"data":{');
  const entries = Object.entries(data || {});
  for (let i = 0; i < entries.length; i += 1) {
    const [table, rows] = entries[i];
    if (i > 0) writer.write(',');
    writer.write(`${JSON.stringify(table)}:[`);
    if (Array.isArray(rows)) {
      for (let j = 0; j < rows.length; j += 1) {
        if (j > 0) writer.write(',');
        writer.write(JSON.stringify(rows[j]));
      }
    }
    writer.write(']');
  }
  writer.write('}');
}

/**
 * Streams an in-memory BackupArchiveV2 directly to disk chunk-by-chunk without calling
 * JSON.stringify(archive) as a single giant string (prevents RangeError: Invalid string length).
 */
export function writeBackupToFile(
  dbStore: ProcuratorDatabase,
  archive: BackupArchiveV2,
  prefix = 'procurator'
): { filename: string; filePath: string; sizeBytes: number } {
  const stamp = nowIso().replace(/[:.]/g, '-');
  const filename = `${prefix}-${archive.manifest.kind}-${stamp}.procurator`;
  const filePath = resolveSafeManagedPath(dbStore.paths.backupsDir, filename);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;

  const writer = new BufferedFileWriter(tmpPath);
  try {
    writer.write('{');
    writer.write(`"manifest":${JSON.stringify(archive.manifest)},`);
    writeDataSection(writer, archive.data);
    writer.write(',"files":{');
    const fileEntries = Object.entries(archive.files || {});
    for (let i = 0; i < fileEntries.length; i += 1) {
      const [key, entry] = fileEntries[i];
      if (i > 0) writer.write(',');
      writer.write(
        `${JSON.stringify(key)}:{"relativePath":${JSON.stringify(entry.relativePath)},"sizeBytes":${Number(entry.sizeBytes || 0)},"sha256":${JSON.stringify(entry.sha256)},"dataBase64":"`
      );
      writeStringInChunks(writer, entry.dataBase64 || '');
      writer.write('"}');
    }
    writer.write('},"vaultBlobs":{');
    const blobEntries = Object.entries(archive.vaultBlobs || {});
    for (let i = 0; i < blobEntries.length; i += 1) {
      const [key, entry] = blobEntries[i];
      if (i > 0) writer.write(',');
      writer.write(
        `${JSON.stringify(key)}:{"filename":${JSON.stringify(entry.filename)},"sizeBytes":${Number(entry.sizeBytes || 0)},"sha256":${JSON.stringify(entry.sha256)},"dataBase64":"`
      );
      writeStringInChunks(writer, entry.dataBase64 || '');
      writer.write('"}');
    }
    writer.write('}}');
    writer.close();
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      writer.close();
    } catch {
      // ignore close error
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore unlink error
    }
    throw err;
  }

  return {
    filename,
    filePath,
    sizeBytes: fs.statSync(filePath).size,
  };
}

/**
 * Creates a verified complete backup directly to disk using O(1) streaming buffers.
 * Never buffers all files' base64 payloads or a monolithic JSON string in RAM, so arbitrarily
 * large user workspaces (hundreds of MB or multi-GB) never throw RangeError: Invalid string length.
 */
export function createVerifiedBackupFile(
  dbStore: ProcuratorDatabase,
  kind: 'full' | 'data-only' | 'settings-only' = 'full',
  prefix = 'procurator',
  onProgress?: (msg: string) => void
): { filename: string; filePath: string; sizeBytes: number; manifest: BackupManifestV2 } {
  onProgress?.('Reading database tables for verified backup...');
  const { data, tableCounts, databaseChecksumSha256 } = collectDatabaseExport(dbStore, kind);

  const diskFiles: DiskBackupFileMeta[] = [];
  if (kind !== 'settings-only') {
    if (fs.existsSync(dbStore.paths.filesDir)) {
      collectFileMetadataRecursive(dbStore.paths.filesDir, dbStore.paths.filesDir, '', diskFiles, onProgress);
    }
    if (fs.existsSync(dbStore.paths.startupDir)) {
      collectFileMetadataRecursive(dbStore.paths.startupDir, dbStore.paths.startupDir, 'startup/', diskFiles, onProgress);
    }
  }
  diskFiles.sort((a, b) => (a.relKey < b.relKey ? -1 : a.relKey > b.relKey ? 1 : 0));

  const diskBlobs: DiskBackupFileMeta[] = [];
  if (kind !== 'settings-only' && fs.existsSync(dbStore.paths.vaultBlobsDir)) {
    for (const fname of fs.readdirSync(dbStore.paths.vaultBlobsDir)) {
      if (!/^[a-zA-Z0-9_-]+\.enc$/.test(fname)) continue;
      const full = resolveSafeManagedPath(dbStore.paths.vaultBlobsDir, fname);
      if (!fs.statSync(full).isFile()) continue;
      const { sizeBytes, sha256 } = hashFileStreamSync(full);
      diskBlobs.push({ relKey: fname, diskPath: full, sizeBytes, sha256 });
    }
  }
  diskBlobs.sort((a, b) => (a.relKey < b.relKey ? -1 : a.relKey > b.relKey ? 1 : 0));

  const filesChecksumSha256 = crypto
    .createHash('sha256')
    .update(diskFiles.map((f) => `${f.relKey}:${f.sha256}`).join('|'))
    .digest('hex');

  const blobsChecksumSha256 = crypto
    .createHash('sha256')
    .update(diskBlobs.map((b) => `${b.relKey}:${b.sha256}`).join('|'))
    .digest('hex');

  const totalChecksumSha256 = crypto
    .createHash('sha256')
    .update(`${databaseChecksumSha256}:${filesChecksumSha256}:${blobsChecksumSha256}`)
    .digest('hex');

  const manifest: BackupManifestV2 = {
    format: 'procurator-workspace-backup-v2',
    kind,
    schemaVersion: dbStore.getSchemaVersion(),
    appVersion: APP_VERSION,
    createdAt: nowIso(),
    databaseChecksumSha256,
    filesChecksumSha256,
    blobsChecksumSha256,
    totalChecksumSha256,
    encryptedVaultIncluded: kind !== 'settings-only',
    managedFilesIncluded: kind !== 'settings-only',
    tableCounts,
    fileCounts: {
      managedFiles: diskFiles.length,
      vaultBlobs: diskBlobs.length,
    },
    metadata: {
      platform: process.platform,
      nodeVersion: process.version,
    },
  };

  const stamp = nowIso().replace(/[:.]/g, '-');
  const filename = `${prefix}-${kind}-${stamp}.procurator`;
  const filePath = resolveSafeManagedPath(dbStore.paths.backupsDir, filename);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;

  const writer = new BufferedFileWriter(tmpPath);
  try {
    writer.write('{');
    writer.write(`"manifest":${JSON.stringify(manifest)},`);
    writeDataSection(writer, data);
    writer.write(',"files":{');
    for (let i = 0; i < diskFiles.length; i += 1) {
      const f = diskFiles[i];
      if (i > 0) writer.write(',');
      writer.write(
        `${JSON.stringify(f.relKey)}:{"relativePath":${JSON.stringify(f.relKey)},"sizeBytes":${f.sizeBytes},"sha256":${JSON.stringify(f.sha256)},"dataBase64":"`
      );
      writeFileBase64ChunksSync(writer, f.diskPath, f.sha256);
      writer.write('"}');
      if (onProgress && (i + 1) % 20 === 0) {
        onProgress(`Writing verified backup (${i + 1}/${diskFiles.length} files)...`);
      }
    }
    writer.write('},"vaultBlobs":{');
    for (let i = 0; i < diskBlobs.length; i += 1) {
      const b = diskBlobs[i];
      if (i > 0) writer.write(',');
      writer.write(
        `${JSON.stringify(b.relKey)}:{"filename":${JSON.stringify(b.relKey)},"sizeBytes":${b.sizeBytes},"sha256":${JSON.stringify(b.sha256)},"dataBase64":"`
      );
      writeFileBase64ChunksSync(writer, b.diskPath, b.sha256);
      writer.write('"}');
    }
    writer.write('}}');
    writer.close();
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      writer.close();
    } catch {
      // ignore close error
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  return {
    filename,
    filePath,
    sizeBytes: fs.statSync(filePath).size,
    manifest,
  };
}

export function verifyBackupArchive(archive: unknown): VerificationResult {
  const errors: string[] = [];
  if (!archive || typeof archive !== 'object') {
    return {
      valid: false,
      errors: ['Backup archive is empty or not an object'],
      format: 'unknown',
      kind: 'unknown',
      schemaVersion: 0,
      createdAt: '',
      tableCount: 0,
      rowCount: 0,
      filesCount: 0,
      blobsCount: 0,
    };
  }

  const parsed = archive as Partial<AnyBackupArchive>;
  const manifest = parsed.manifest;
  if (!manifest || typeof manifest !== 'object') {
    errors.push('Missing backup manifest');
    return {
      valid: false,
      errors,
      format: 'unknown',
      kind: 'unknown',
      schemaVersion: 0,
      createdAt: '',
      tableCount: 0,
      rowCount: 0,
      filesCount: 0,
      blobsCount: 0,
    };
  }

  if (
    manifest.format !== 'procurator-workspace-backup-v2' &&
    manifest.format !== 'procurator-workspace-backup-v1'
  ) {
    errors.push(`Unsupported backup format: ${String((manifest as { format?: unknown }).format)}`);
  }

  if (!parsed.data || typeof parsed.data !== 'object') {
    errors.push('Missing database table payload');
    return {
      valid: false,
      errors,
      format: String(manifest.format || 'unknown'),
      kind: String(manifest.kind || 'unknown'),
      schemaVersion: Number(manifest.schemaVersion || 0),
      createdAt: String(manifest.createdAt || ''),
      tableCount: 0,
      rowCount: 0,
      filesCount: 0,
      blobsCount: 0,
    };
  }

  const tableKeys = Object.keys(parsed.data);
  let totalRows = 0;
  for (const key of tableKeys) {
    if (Array.isArray(parsed.data[key])) {
      totalRows += parsed.data[key].length;
    }
  }

  if (manifest.format === 'procurator-workspace-backup-v2') {
    const v2 = parsed as BackupArchiveV2;
    const m = v2.manifest;

    const dbHash = hashDatabaseDataIncremental(v2.data);
    if (dbHash !== m.databaseChecksumSha256) {
      errors.push('Database payload SHA-256 checksum mismatch');
    }

    const files = v2.files || {};
    const sortedFileKeys = Object.keys(files).sort();
    for (const fk of sortedFileKeys) {
      const entry = files[fk];
      if (!entry || typeof entry.dataBase64 !== 'string' || typeof entry.sha256 !== 'string') {
        errors.push(`Malformed managed file entry: ${fk}`);
        continue;
      }
      const buf = Buffer.from(entry.dataBase64, 'base64');
      const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
      if (actualHash !== entry.sha256) {
        errors.push(`Managed file checksum mismatch: ${fk}`);
      }
    }
    const filesHash = crypto
      .createHash('sha256')
      .update(sortedFileKeys.map((k) => `${k}:${files[k]?.sha256 || ''}`).join('|'))
      .digest('hex');
    if (filesHash !== m.filesChecksumSha256) {
      errors.push('Managed files aggregate SHA-256 checksum mismatch');
    }

    const blobs = v2.vaultBlobs || {};
    const sortedBlobKeys = Object.keys(blobs).sort();
    for (const bk of sortedBlobKeys) {
      const entry = blobs[bk];
      if (!entry || typeof entry.dataBase64 !== 'string' || typeof entry.sha256 !== 'string') {
        errors.push(`Malformed vault blob entry: ${bk}`);
        continue;
      }
      const buf = Buffer.from(entry.dataBase64, 'base64');
      const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
      if (actualHash !== entry.sha256) {
        errors.push(`Vault blob checksum mismatch: ${bk}`);
      }
    }
    const blobsHash = crypto
      .createHash('sha256')
      .update(sortedBlobKeys.map((k) => `${k}:${blobs[k]?.sha256 || ''}`).join('|'))
      .digest('hex');
    if (blobsHash !== m.blobsChecksumSha256) {
      errors.push('Vault blobs aggregate SHA-256 checksum mismatch');
    }

    const totalHash = crypto
      .createHash('sha256')
      .update(`${m.databaseChecksumSha256}:${m.filesChecksumSha256}:${m.blobsChecksumSha256}`)
      .digest('hex');
    if (totalHash !== m.totalChecksumSha256) {
      errors.push('Master archive SHA-256 checksum mismatch');
    }

    return {
      valid: errors.length === 0,
      errors,
      format: m.format,
      kind: m.kind,
      schemaVersion: m.schemaVersion,
      appVersion: m.appVersion,
      createdAt: m.createdAt,
      tableCount: tableKeys.length,
      rowCount: totalRows,
      filesCount: sortedFileKeys.length,
      blobsCount: sortedBlobKeys.length,
    };
  } else {
    // Legacy v1 validation
    const v1 = parsed as BackupArchiveV1;
    const recomputed = hashDatabaseDataIncremental(v1.data);
    if (!v1.manifest.checksumSha256 || recomputed !== v1.manifest.checksumSha256) {
      errors.push('Legacy v1 backup SHA-256 checksum mismatch');
    }
    const blobCount = v1.vaultBlobs ? Object.keys(v1.vaultBlobs).length : 0;
    return {
      valid: errors.length === 0,
      errors,
      format: v1.manifest.format,
      kind: v1.manifest.kind || 'full',
      schemaVersion: v1.manifest.schemaVersion || 7,
      createdAt: v1.manifest.createdAt || '',
      tableCount: tableKeys.length,
      rowCount: totalRows,
      filesCount: 0,
      blobsCount: blobCount,
    };
  }
}

/**
 * Character-buffered synchronous streaming JSON scanner for huge .procurator backup files
 * (> 64 MiB) so verify/list/restore never hit V8's maximum string length (~512 MiB).
 */
class StreamingJsonFileScanner {
  private fd: number;
  private rawBuf = Buffer.allocUnsafe(256 * 1024);
  private decoder = new StringDecoder('utf8');
  private chunk = '';
  private pos = 0;
  private eofReached = false;

  constructor(filePath: string) {
    this.fd = fs.openSync(filePath, 'r');
  }

  public close(): void {
    try {
      fs.closeSync(this.fd);
    } catch {
      // ignore
    }
  }

  private ensureAvailable(): boolean {
    if (this.pos < this.chunk.length) return true;
    if (this.eofReached) return false;
    while (true) {
      const n = fs.readSync(this.fd, this.rawBuf, 0, this.rawBuf.length, null);
      if (n <= 0) {
        this.eofReached = true;
        const tail = this.decoder.end();
        if (tail.length > 0) {
          this.chunk = tail;
          this.pos = 0;
          return true;
        }
        return false;
      }
      const text = this.decoder.write(n === this.rawBuf.length ? this.rawBuf : this.rawBuf.subarray(0, n));
      if (text.length > 0) {
        this.chunk = text;
        this.pos = 0;
        return true;
      }
    }
  }

  public peekChar(): string | null {
    if (!this.ensureAvailable()) return null;
    return this.chunk[this.pos];
  }

  public nextChar(): string | null {
    if (!this.ensureAvailable()) return null;
    return this.chunk[this.pos++];
  }

  public skipWhitespace(): void {
    while (true) {
      const ch = this.peekChar();
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        this.pos++;
      } else {
        break;
      }
    }
  }

  public expectChar(expected: string): void {
    this.skipWhitespace();
    const ch = this.nextChar();
    if (ch !== expected) {
      throw new Error(`Expected '${expected}' in backup JSON, got '${ch ?? 'EOF'}'`);
    }
  }

  public readString(): string {
    this.expectChar('"');
    let out = '';
    let escaping = false;
    while (true) {
      if (!this.ensureAvailable()) throw new Error('Unexpected EOF inside JSON string');
      const len = this.chunk.length;
      if (escaping) {
        const ch = this.chunk[this.pos++];
        escaping = false;
        out += ch === '"' ? '"' : ch === '\\' ? '\\' : ch === '/' ? '/' : ch === 'b' ? '\b' : ch === 'f' ? '\f' : ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : ch === 'u' ? this.readHexEscape() : ch;
        continue;
      }
      const start = this.pos;
      while (this.pos < len) {
        const code = this.chunk.charCodeAt(this.pos);
        if (code === 34 /* " */) {
          out += this.chunk.slice(start, this.pos);
          this.pos++;
          return out;
        }
        if (code === 92 /* \ */) {
          out += this.chunk.slice(start, this.pos);
          this.pos++;
          escaping = true;
          break;
        }
        this.pos++;
      }
      if (!escaping) {
        out += this.chunk.slice(start, this.pos);
      }
    }
  }

  private readHexEscape(): string {
    let hex = '';
    for (let i = 0; i < 4; i += 1) {
      const c = this.nextChar();
      if (!c) throw new Error('Unexpected EOF inside \\u escape');
      hex += c;
    }
    return String.fromCharCode(parseInt(hex, 16));
  }

  public readSmallValueRaw(): string {
    this.skipWhitespace();
    const first = this.peekChar();
    if (!first) throw new Error('Unexpected EOF reading JSON value');

    if (first === '"') {
      return JSON.stringify(this.readString());
    }

    if (first === '{' || first === '[') {
      let out = '';
      let depth = 0;
      let inStr = false;
      let esc = false;
      while (true) {
        if (!this.ensureAvailable()) throw new Error('Unexpected EOF inside JSON compound value');
        const start = this.pos;
        const len = this.chunk.length;
        while (this.pos < len) {
          const ch = this.chunk[this.pos++];
          if (inStr) {
            if (esc) {
              esc = false;
            } else if (ch === '\\') {
              esc = true;
            } else if (ch === '"') {
              inStr = false;
            }
          } else {
            if (ch === '"') {
              inStr = true;
            } else if (ch === '{' || ch === '[') {
              depth++;
            } else if (ch === '}' || ch === ']') {
              depth--;
              if (depth === 0) {
                out += this.chunk.slice(start, this.pos);
                return out;
              }
            }
          }
        }
        out += this.chunk.slice(start, this.pos);
      }
    }

    // Number, boolean, null
    let out = '';
    while (true) {
      const ch = this.peekChar();
      if (!ch || ch === ',' || ch === '}' || ch === ']' || ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        break;
      }
      out += this.nextChar();
    }
    return out;
  }

  public streamStringToBase64Decoder(onDecodedBytes: (buf: Buffer) => void): void {
    this.expectChar('"');
    let carry = '';
    let escaping = false;
    const flushBase64 = (forceFinal: boolean) => {
      if (!carry) return;
      if (forceFinal) {
        onDecodedBytes(Buffer.from(carry, 'base64'));
        carry = '';
      } else {
        const usable = Math.floor(carry.length / 4) * 4;
        if (usable > 0) {
          onDecodedBytes(Buffer.from(carry.slice(0, usable), 'base64'));
          carry = carry.slice(usable);
        }
      }
    };

    while (true) {
      if (!this.ensureAvailable()) throw new Error('Unexpected EOF inside dataBase64 string');
      if (escaping) {
        const ch = this.chunk[this.pos++];
        escaping = false;
        carry += ch === '/' ? '/' : ch;
        continue;
      }
      const start = this.pos;
      const len = this.chunk.length;
      let hitEnd = false;
      while (this.pos < len) {
        const code = this.chunk.charCodeAt(this.pos);
        if (code === 34 /* " */) {
          carry += this.chunk.slice(start, this.pos);
          this.pos++;
          hitEnd = true;
          break;
        }
        if (code === 92 /* \ */) {
          carry += this.chunk.slice(start, this.pos);
          this.pos++;
          escaping = true;
          break;
        }
        this.pos++;
      }
      if (!hitEnd && !escaping) {
        carry += this.chunk.slice(start, this.pos);
      }
      if (carry.length >= 65536) {
        flushBase64(false);
      }
      if (hitEnd) {
        flushBase64(true);
        return;
      }
    }
  }
}

interface StreamingBackupWalkHandlers {
  onManifest?: (manifest: BackupManifestV2 | BackupManifestV1) => void;
  onDataSectionStart?: () => void;
  onDataTableStart?: (tableName: string) => void;
  onDataTableRow?: (tableName: string, row: Record<string, unknown>, rowIndex: number) => void;
  onDataTableEnd?: (tableName: string, rowCount: number) => void;
  onDataSectionEnd?: () => void;
  onBinaryEntry?: (
    section: 'files' | 'vaultBlobs',
    key: string,
    meta: { relativePath?: string; filename?: string; sizeBytes?: number; sha256?: string; hasPayload: boolean },
    streamPayload: (onDecodedBytes: (buf: Buffer) => void) => void
  ) => void;
}

export function walkBackupJsonFileStreaming(filePath: string, handlers: StreamingBackupWalkHandlers): void {
  const scanner = new StreamingJsonFileScanner(filePath);
  try {
    scanner.expectChar('{');
    scanner.skipWhitespace();
    if (scanner.peekChar() === '}') {
      scanner.nextChar();
      return;
    }

    while (true) {
      const topKey = scanner.readString();
      scanner.expectChar(':');

      if (topKey === 'manifest') {
        const m = JSON.parse(scanner.readSmallValueRaw()) as BackupManifestV2 | BackupManifestV1;
        handlers.onManifest?.(m);
      } else if (topKey === 'data') {
        handlers.onDataSectionStart?.();
        scanner.expectChar('{');
        scanner.skipWhitespace();
        if (scanner.peekChar() === '}') {
          scanner.nextChar();
        } else {
          while (true) {
            const tbl = scanner.readString();
            scanner.expectChar(':');
            handlers.onDataTableStart?.(tbl);
            scanner.expectChar('[');
            scanner.skipWhitespace();
            let rowIdx = 0;
            if (scanner.peekChar() === ']') {
              scanner.nextChar();
            } else {
              while (true) {
                const rowObj = JSON.parse(scanner.readSmallValueRaw()) as Record<string, unknown>;
                handlers.onDataTableRow?.(tbl, rowObj, rowIdx);
                rowIdx += 1;
                scanner.skipWhitespace();
                const sepRow = scanner.nextChar();
                if (sepRow === ']') break;
                if (sepRow !== ',') {
                  throw new Error(`Expected ',' or ']' in data.${tbl}, got '${sepRow ?? 'EOF'}'`);
                }
              }
            }
            handlers.onDataTableEnd?.(tbl, rowIdx);
            scanner.skipWhitespace();
            const sep = scanner.nextChar();
            if (sep === '}') break;
            if (sep !== ',') throw new Error(`Expected ',' or '}' in data section, got '${sep ?? 'EOF'}'`);
          }
        }
        handlers.onDataSectionEnd?.();
      } else if (topKey === 'files' || topKey === 'vaultBlobs') {
        scanner.expectChar('{');
        scanner.skipWhitespace();
        if (scanner.peekChar() === '}') {
          scanner.nextChar();
        } else {
          while (true) {
            const entryKey = scanner.readString();
            scanner.expectChar(':');
            scanner.expectChar('{');
            scanner.skipWhitespace();

            const meta: { relativePath?: string; filename?: string; sizeBytes?: number; sha256?: string; hasPayload: boolean } = {
              hasPayload: false,
            };

            if (scanner.peekChar() === '}') {
              scanner.nextChar();
            } else {
              while (true) {
                const fieldKey = scanner.readString();
                scanner.expectChar(':');
                if (fieldKey === 'dataBase64') {
                  meta.hasPayload = true;
                  if (handlers.onBinaryEntry) {
                    handlers.onBinaryEntry(topKey, entryKey, meta, (cb) => {
                      scanner.streamStringToBase64Decoder(cb);
                    });
                  } else {
                    scanner.streamStringToBase64Decoder(() => {});
                  }
                } else {
                  const val = JSON.parse(scanner.readSmallValueRaw()) as unknown;
                  if (fieldKey === 'relativePath') meta.relativePath = String(val);
                  else if (fieldKey === 'filename') meta.filename = String(val);
                  else if (fieldKey === 'sizeBytes') meta.sizeBytes = Number(val);
                  else if (fieldKey === 'sha256') meta.sha256 = String(val);
                }
                scanner.skipWhitespace();
                const sepField = scanner.nextChar();
                if (sepField === '}') break;
                if (sepField !== ',') {
                  throw new Error(`Expected ',' or '}' in ${topKey} entry, got '${sepField ?? 'EOF'}'`);
                }
              }
            }
            if (!meta.hasPayload && handlers.onBinaryEntry) {
              handlers.onBinaryEntry(topKey, entryKey, meta, () => {});
            }
            scanner.skipWhitespace();
            const sepEntry = scanner.nextChar();
            if (sepEntry === '}') break;
            if (sepEntry !== ',') {
              throw new Error(`Expected ',' or '}' in ${topKey}, got '${sepEntry ?? 'EOF'}'`);
            }
          }
        }
      } else {
        scanner.readSmallValueRaw();
      }

      scanner.skipWhitespace();
      const sepTop = scanner.nextChar();
      if (sepTop === '}') break;
      if (sepTop !== ',') throw new Error(`Expected ',' or '}' at backup root, got '${sepTop ?? 'EOF'}'`);
    }
  } finally {
    scanner.close();
  }
}

export function verifyBackupFileStreaming(filePath: string): VerificationResult {
  let manifest: BackupManifestV2 | BackupManifestV1 | null = null;
  let tableCount = 0;
  let totalRows = 0;
  let seenDataSection = false;
  const dbHash = crypto.createHash('sha256');
  const fileHashes: Array<{ key: string; sha256: string }> = [];
  const blobHashes: Array<{ key: string; sha256: string }> = [];
  const errors: string[] = [];

  walkBackupJsonFileStreaming(filePath, {
    onManifest: (m) => {
      manifest = m;
    },
    onDataSectionStart: () => {
      seenDataSection = true;
      dbHash.update('{');
    },
    onDataTableStart: (tbl) => {
      if (tableCount > 0) dbHash.update(',');
      dbHash.update(`${JSON.stringify(tbl)}:[`);
      tableCount += 1;
    },
    onDataTableRow: (_tbl, row, rowIndex) => {
      if (rowIndex > 0) dbHash.update(',');
      dbHash.update(JSON.stringify(row));
      totalRows += 1;
    },
    onDataTableEnd: () => {
      dbHash.update(']');
    },
    onDataSectionEnd: () => {
      dbHash.update('}');
    },
    onBinaryEntry: (section, key, meta, streamPayload) => {
      const h = crypto.createHash('sha256');
      let hasBytes = false;
      streamPayload((buf) => {
        if (buf.length > 0) hasBytes = true;
        h.update(buf);
      });
      const actualHash = h.digest('hex');
      if (!meta.hasPayload || typeof meta.sha256 !== 'string' || (!hasBytes && (meta.sizeBytes ?? 0) > 0)) {
        errors.push(`Malformed ${section === 'files' ? 'managed file' : 'vault blob'} entry: ${key}`);
        return;
      }
      if (actualHash !== meta.sha256) {
        errors.push(`${section === 'files' ? 'Managed file' : 'Vault blob'} checksum mismatch: ${key}`);
      }
      if (section === 'files') {
        fileHashes.push({ key, sha256: meta.sha256 });
      } else {
        blobHashes.push({ key, sha256: meta.sha256 });
      }
    },
  });

  if (!manifest || typeof manifest !== 'object') {
    return {
      valid: false,
      errors: ['Missing backup manifest'],
      format: 'unknown',
      kind: 'unknown',
      schemaVersion: 0,
      createdAt: '',
      tableCount: 0,
      rowCount: 0,
      filesCount: 0,
      blobsCount: 0,
    };
  }

  if (!seenDataSection) {
    errors.push('Missing database table payload');
    const anyM = manifest as Partial<BackupManifestV2>;
    return {
      valid: false,
      errors,
      format: String(anyM.format || 'unknown'),
      kind: String(anyM.kind || 'unknown'),
      schemaVersion: Number(anyM.schemaVersion || 0),
      createdAt: String(anyM.createdAt || ''),
      tableCount: 0,
      rowCount: 0,
      filesCount: 0,
      blobsCount: 0,
    };
  }

  const computedDbHash = dbHash.digest('hex');
  const m = manifest as BackupManifestV2;
  if (m.format !== 'procurator-workspace-backup-v2') {
    const legacy = manifest as BackupManifestV1;
    if (legacy.format === 'procurator-workspace-backup-v1') {
      if (!legacy.checksumSha256 || computedDbHash !== legacy.checksumSha256) {
        errors.push('Legacy v1 backup SHA-256 checksum mismatch');
      }
      return {
        valid: errors.length === 0,
        errors,
        format: legacy.format,
        kind: legacy.kind || 'full',
        schemaVersion: legacy.schemaVersion || 7,
        createdAt: legacy.createdAt || '',
        tableCount,
        rowCount: totalRows,
        filesCount: 0,
        blobsCount: blobHashes.length,
      };
    }
    errors.push(`Unsupported backup format: ${String((manifest as { format?: unknown }).format)}`);
  } else {
    if (computedDbHash !== m.databaseChecksumSha256) {
      errors.push('Database payload SHA-256 checksum mismatch');
    }
    fileHashes.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const filesHash = crypto
      .createHash('sha256')
      .update(fileHashes.map((f) => `${f.key}:${f.sha256}`).join('|'))
      .digest('hex');
    if (filesHash !== m.filesChecksumSha256) {
      errors.push('Managed files aggregate SHA-256 checksum mismatch');
    }
    blobHashes.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const blobsHash = crypto
      .createHash('sha256')
      .update(blobHashes.map((b) => `${b.key}:${b.sha256}`).join('|'))
      .digest('hex');
    if (blobsHash !== m.blobsChecksumSha256) {
      errors.push('Vault blobs aggregate SHA-256 checksum mismatch');
    }
    const totalHash = crypto
      .createHash('sha256')
      .update(`${m.databaseChecksumSha256}:${m.filesChecksumSha256}:${m.blobsChecksumSha256}`)
      .digest('hex');
    if (totalHash !== m.totalChecksumSha256) {
      errors.push('Master archive SHA-256 checksum mismatch');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    format: m.format,
    kind: m.kind,
    schemaVersion: m.schemaVersion,
    appVersion: m.appVersion,
    createdAt: m.createdAt,
    tableCount,
    rowCount: totalRows,
    filesCount: fileHashes.length,
    blobsCount: blobHashes.length,
  };
}

export function verifyBackupFileOnDisk(filePath: string): VerificationResult {
  const stat = fs.statSync(filePath);
  if (stat.size <= STREAM_READ_THRESHOLD_BYTES) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as unknown;
    return verifyBackupArchive(parsed);
  }
  return verifyBackupFileStreaming(filePath);
}

export function restoreBackupArchive(
  dbStore: ProcuratorDatabase,
  archive: AnyBackupArchive
): {
  success: boolean;
  restored: boolean;
  safetyBackupFilename: string;
  restoredTables: string[];
  restoredFilesCount: number;
  restoredBlobsCount: number;
} {
  // 1. Verify archive integrity strictly before touching live workspace
  const verification = verifyBackupArchive(archive);
  if (!verification.valid) {
    throw new Error(`RESTORE_VALIDATION_FAILED: ${verification.errors.join('; ')}`);
  }

  // 2. Mandatory pre-restore safety recovery backup (streaming O(1) RAM)
  const safetyRecord = createVerifiedBackupFile(dbStore, 'full', 'pre-restore-safety');

  // 3. Atomic SQLite restore with rollback protection
  const allUserTables = new Set(dbStore.getAllUserTableNames());
  const restoredTables: string[] = [];

  dbStore.db.exec('PRAGMA foreign_keys = OFF;');
  dbStore.db.exec('BEGIN;');
  try {
    for (const [table, rows] of Object.entries(archive.data)) {
      if (!allUserTables.has(table) || !Array.isArray(rows)) continue;
      if (!/^[a-zA-Z0-9_]+$/.test(table)) continue;
      const existingCols = new Set(
        (dbStore.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
      );
      dbStore.db.prepare(`DELETE FROM ${table}`).run();
      for (const row of rows) {
        const cols = Object.keys(row).filter((c) => /^[a-zA-Z0-9_]+$/.test(c) && existingCols.has(c));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const vals = cols.map((c) => row[c] as string | number | null);
        dbStore.db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
      }
      restoredTables.push(table);
    }
    dbStore.db.exec('COMMIT;');
    dbStore.db.exec('PRAGMA foreign_keys = ON;');
  } catch (err) {
    try {
      dbStore.db.exec('ROLLBACK;');
    } catch {
      // ignore if already rolled back
    }
    dbStore.db.exec('PRAGMA foreign_keys = ON;');
    throw new Error(`Restore failed and rolled back cleanly: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4. Restore managed files safely (v2)
  let restoredFilesCount = 0;
  if (archive.manifest.format === 'procurator-workspace-backup-v2') {
    const archiveFiles = (archive as BackupArchiveV2).files || {};
    for (const [relPath, entry] of Object.entries(archiveFiles)) {
      try {
        if (relPath.startsWith('startup/')) {
          const sub = relPath.replace(/^startup\//, '');
          const dest = resolveSafeManagedPath(dbStore.paths.startupDir, sub);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, Buffer.from(entry.dataBase64, 'base64'));
          restoredFilesCount += 1;
        } else {
          const dest = resolveSafeManagedPath(dbStore.paths.filesDir, relPath);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, Buffer.from(entry.dataBase64, 'base64'));
          restoredFilesCount += 1;
        }
      } catch {
        // skip invalid or escaping paths
      }
    }
  }

  // 5. Restore vault blobs (ciphertext only)
  let restoredBlobsCount = 0;
  if (archive.manifest.format === 'procurator-workspace-backup-v2') {
    const archiveBlobs = (archive as BackupArchiveV2).vaultBlobs || {};
    for (const [blobName, entry] of Object.entries(archiveBlobs)) {
      if (!/^[a-zA-Z0-9_-]+\.enc$/.test(blobName)) continue;
      try {
        const dest = resolveSafeManagedPath(dbStore.paths.vaultBlobsDir, blobName);
        fs.writeFileSync(dest, Buffer.from(entry.dataBase64, 'base64'));
        restoredBlobsCount += 1;
      } catch {
        // skip
      }
    }
  } else if (archive.manifest.format === 'procurator-workspace-backup-v1') {
    const legacyBlobs = (archive as BackupArchiveV1).vaultBlobs || {};
    for (const [blobName, b64] of Object.entries(legacyBlobs)) {
      if (!/^[a-zA-Z0-9_-]+\.enc$/.test(blobName) || typeof b64 !== 'string') continue;
      try {
        const dest = resolveSafeManagedPath(dbStore.paths.vaultBlobsDir, blobName);
        fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
        restoredBlobsCount += 1;
      } catch {
        // skip
      }
    }
  }

  return {
    success: true,
    restored: true,
    safetyBackupFilename: safetyRecord.filename,
    restoredTables,
    restoredFilesCount,
    restoredBlobsCount,
  };
}

export function restoreBackupFileOnDisk(
  dbStore: ProcuratorDatabase,
  filePath: string
): {
  success: boolean;
  restored: boolean;
  safetyBackupFilename: string;
  restoredTables: string[];
  restoredFilesCount: number;
  restoredBlobsCount: number;
} {
  const stat = fs.statSync(filePath);
  if (stat.size <= STREAM_READ_THRESHOLD_BYTES) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as AnyBackupArchive;
    return restoreBackupArchive(dbStore, parsed);
  }
  return restoreBackupFileStreaming(dbStore, filePath);
}

export function restoreBackupFileStreaming(
  dbStore: ProcuratorDatabase,
  filePath: string
): {
  success: boolean;
  restored: boolean;
  safetyBackupFilename: string;
  restoredTables: string[];
  restoredFilesCount: number;
  restoredBlobsCount: number;
} {
  const verification = verifyBackupFileStreaming(filePath);
  if (!verification.valid) {
    throw new Error(`RESTORE_VALIDATION_FAILED: ${verification.errors.join('; ')}`);
  }

  const safetyRecord = createVerifiedBackupFile(dbStore, 'full', 'pre-restore-safety');

  const allUserTables = new Set(dbStore.getAllUserTableNames());
  const restoredTables: string[] = [];
  let restoredFilesCount = 0;
  let restoredBlobsCount = 0;
  let currentExistingCols: Set<string> | null = null;
  let currentTableAllowed = false;

  dbStore.db.exec('PRAGMA foreign_keys = OFF;');
  dbStore.db.exec('BEGIN;');
  try {
    walkBackupJsonFileStreaming(filePath, {
      onDataTableStart: (table) => {
        currentTableAllowed = allUserTables.has(table) && /^[a-zA-Z0-9_]+$/.test(table);
        if (!currentTableAllowed) {
          currentExistingCols = null;
          return;
        }
        currentExistingCols = new Set(
          (dbStore.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
        );
        dbStore.db.prepare(`DELETE FROM ${table}`).run();
      },
      onDataTableRow: (table, row) => {
        if (!currentTableAllowed || !currentExistingCols || !row || typeof row !== 'object') return;
        const existingCols = currentExistingCols;
        const cols = Object.keys(row).filter((c) => /^[a-zA-Z0-9_]+$/.test(c) && existingCols.has(c));
        if (cols.length === 0) return;
        const placeholders = cols.map(() => '?').join(', ');
        const vals = cols.map((c) => row[c] as string | number | null);
        dbStore.db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
      },
      onDataTableEnd: (table) => {
        if (currentTableAllowed) {
          restoredTables.push(table);
        }
        currentTableAllowed = false;
        currentExistingCols = null;
      },
      onBinaryEntry: (section, key, _meta, streamPayload) => {
        try {
          if (section === 'files') {
            let dest: string;
            if (key.startsWith('startup/')) {
              const sub = key.replace(/^startup\//, '');
              dest = resolveSafeManagedPath(dbStore.paths.startupDir, sub);
            } else {
              dest = resolveSafeManagedPath(dbStore.paths.filesDir, key);
            }
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const fd = fs.openSync(dest, 'w');
            try {
              streamPayload((buf) => {
                if (buf.length > 0) fs.writeSync(fd, buf, 0, buf.length);
              });
            } finally {
              fs.closeSync(fd);
            }
            restoredFilesCount += 1;
          } else {
            if (!/^[a-zA-Z0-9_-]+\.enc$/.test(key)) {
              streamPayload(() => {});
              return;
            }
            const dest = resolveSafeManagedPath(dbStore.paths.vaultBlobsDir, key);
            const fd = fs.openSync(dest, 'w');
            try {
              streamPayload((buf) => {
                if (buf.length > 0) fs.writeSync(fd, buf, 0, buf.length);
              });
            } finally {
              fs.closeSync(fd);
            }
            restoredBlobsCount += 1;
          }
        } catch {
          streamPayload(() => {});
        }
      },
    });
    dbStore.db.exec('COMMIT;');
    dbStore.db.exec('PRAGMA foreign_keys = ON;');
  } catch (err) {
    try {
      dbStore.db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    dbStore.db.exec('PRAGMA foreign_keys = ON;');
    throw new Error(`Restore failed and rolled back cleanly: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    success: true,
    restored: true,
    safetyBackupFilename: safetyRecord.filename,
    restoredTables,
    restoredFilesCount,
    restoredBlobsCount,
  };
}

export function listBackupArchives(backupsDir: string): BackupListItem[] {
  const results: BackupListItem[] = [];
  if (!fs.existsSync(backupsDir)) return results;

  const files = fs.readdirSync(backupsDir);
  for (const f of files) {
    if (!f.endsWith('.procurator')) continue;
    const full = path.join(backupsDir, f);
    try {
      const stat = fs.statSync(full);
      const verification = verifyBackupFileOnDisk(full);

      results.push({
        filename: f,
        sizeBytes: stat.size,
        createdAt: verification.createdAt || stat.mtime.toISOString(),
        kind: verification.kind || 'full',
        format: verification.format,
        schemaVersion: verification.schemaVersion,
        appVersion: verification.appVersion,
        verified: verification.valid,
        tableCount: verification.tableCount,
        filesCount: verification.filesCount,
        blobsCount: verification.blobsCount,
      });
    } catch {
      results.push({
        filename: f,
        sizeBytes: 0,
        createdAt: '',
        kind: 'unknown',
        format: 'corrupt',
        schemaVersion: 0,
        verified: false,
        tableCount: 0,
        filesCount: 0,
        blobsCount: 0,
      });
    }
  }

  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
