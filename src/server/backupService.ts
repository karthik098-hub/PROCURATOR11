import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

export function buildCompleteBackupArchive(
  dbStore: ProcuratorDatabase,
  kind: 'full' | 'data-only' | 'settings-only' = 'full'
): BackupArchiveV2 {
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

  const databaseChecksumSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');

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

export function writeBackupToFile(
  dbStore: ProcuratorDatabase,
  archive: BackupArchiveV2,
  prefix = 'procurator'
): { filename: string; filePath: string; sizeBytes: number } {
  const stamp = nowIso().replace(/[:.]/g, '-');
  const filename = `${prefix}-${archive.manifest.kind}-${stamp}.procurator`;
  const filePath = resolveSafeManagedPath(dbStore.paths.backupsDir, filename);

  const serialized = JSON.stringify(archive, null, 2);
  fs.writeFileSync(filePath, serialized, 'utf-8');

  return {
    filename,
    filePath,
    sizeBytes: fs.statSync(filePath).size,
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

    const dbHash = crypto.createHash('sha256').update(JSON.stringify(v2.data)).digest('hex');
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
    const recomputed = crypto.createHash('sha256').update(JSON.stringify(v1.data)).digest('hex');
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

  // 2. Mandatory pre-restore safety recovery backup
  const safetyArchive = buildCompleteBackupArchive(dbStore, 'full');
  const safetyRecord = writeBackupToFile(dbStore, safetyArchive, 'pre-restore-safety');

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

export function listBackupArchives(backupsDir: string): BackupListItem[] {
  const results: BackupListItem[] = [];
  if (!fs.existsSync(backupsDir)) return results;

  const files = fs.readdirSync(backupsDir);
  for (const f of files) {
    if (!f.endsWith('.procurator')) continue;
    const full = path.join(backupsDir, f);
    try {
      const stat = fs.statSync(full);
      const parsed = JSON.parse(fs.readFileSync(full, 'utf-8')) as AnyBackupArchive;
      const verification = verifyBackupArchive(parsed);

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
