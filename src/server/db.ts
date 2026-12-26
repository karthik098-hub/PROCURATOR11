import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deriveAppearanceConfigFromTheme } from '../shared/adaptiveColorEngine';
import { DEFAULT_ACTIVITY_CATEGORIES } from '../shared/activityTypes';
import { DEFAULT_CATEGORY_SPECS } from '../shared/categoryDefaults';
import { BUILTIN_THEMES, DEFAULT_PREFERENCES } from '../shared/themes';
import type { StorageInfo, ThemeRecord } from '../shared/types';
import { APP_VERSION } from '../shared/version';
import { createVerifiedBackupFile } from './backupService';

export interface StoragePaths {
  rootDir: string;
  dbDir: string;
  dbPath: string;
  filesDir: string;
  vaultBlobsDir: string;
  backupsDir: string;
  exportsDir: string;
  updatesDir: string;
  startupDir: string;
  exportStagingDir: string;
  uploadStagingDir: string;
  previewCacheDir: string;
  logsDir: string;
  isPermanentLocation: boolean;
  isMigratedFromLegacy: boolean;
  legacySourceDir?: string;
}

export function resolvePermanentStorageDir(customRoot?: string): { rootDir: string; isPermanentLocation: boolean } {
  if (customRoot && customRoot.trim().length > 0) {
    return { rootDir: path.resolve(customRoot.trim()), isPermanentLocation: true };
  }
  if (process.env.PROCURATOR_DATA_DIR && process.env.PROCURATOR_DATA_DIR.trim().length > 0) {
    return { rootDir: path.resolve(process.env.PROCURATOR_DATA_DIR.trim()), isPermanentLocation: true };
  }
  if (process.env.ELECTRON_USER_DATA && process.env.ELECTRON_USER_DATA.trim().length > 0) {
    return {
      rootDir: path.resolve(path.join(process.env.ELECTRON_USER_DATA.trim(), 'ProcuratorData')),
      isPermanentLocation: true,
    };
  }
  // Windows user-data directory (%APPDATA%\Procurator)
  if (process.platform === 'win32' || process.env.APPDATA) {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return { rootDir: path.resolve(path.join(base, 'Procurator')), isPermanentLocation: true };
  }
  // Default workspace location for local web dev / container environments
  return { rootDir: path.resolve(path.join(process.cwd(), 'procurator-data')), isPermanentLocation: false };
}

export interface LegacyMigrationResult {
  migrated: boolean;
  sourceDir?: string;
  targetDir: string;
  error?: string;
}

function copyDirRecursiveSync(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function detectAndMigrateLegacyWorkspace(
  targetRootDir: string,
  candidateDirOverride?: string
): LegacyMigrationResult {
  const resolvedTarget = path.resolve(targetRootDir);
  const targetDbPath = path.join(resolvedTarget, 'db', 'procurator.sqlite');

  if (fs.existsSync(targetDbPath)) {
    try {
      if (fs.statSync(targetDbPath).size > 0) {
        return { migrated: false, targetDir: resolvedTarget };
      }
    } catch {
      // Check legacy if unreadable
    }
  }

  const candidateDirs: string[] = [];
  if (candidateDirOverride && candidateDirOverride.trim().length > 0) {
    candidateDirs.push(path.resolve(candidateDirOverride.trim()));
  }
  candidateDirs.push(path.resolve(path.join(process.cwd(), 'procurator-data')));

  const procWithResources = process as unknown as { resourcesPath?: string };
  if (procWithResources.resourcesPath) {
    candidateDirs.push(path.resolve(path.join(procWithResources.resourcesPath, 'procurator-data')));
  }
  if (process.execPath) {
    candidateDirs.push(path.resolve(path.join(path.dirname(process.execPath), 'procurator-data')));
  }
  candidateDirs.push(path.resolve(path.join(os.homedir(), '.procurator-data')));

  let foundLegacyDir: string | null = null;
  let sourceDbFile: string | null = null;

  for (const candidate of candidateDirs) {
    if (path.resolve(candidate) === resolvedTarget) continue;
    if (!fs.existsSync(candidate)) continue;

    const nestedDb = path.join(candidate, 'db', 'procurator.sqlite');
    if (fs.existsSync(nestedDb)) {
      try {
        if (fs.statSync(nestedDb).size > 0) {
          foundLegacyDir = candidate;
          sourceDbFile = nestedDb;
          break;
        }
      } catch {
        // continue
      }
    }

    const directDb = path.join(candidate, 'procurator.sqlite');
    if (fs.existsSync(directDb)) {
      try {
        if (fs.statSync(directDb).size > 0) {
          foundLegacyDir = candidate;
          sourceDbFile = directDb;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  if (!foundLegacyDir || !sourceDbFile) {
    return { migrated: false, targetDir: resolvedTarget };
  }

  try {
    const targetDbDir = path.join(resolvedTarget, 'db');
    const targetFilesDir = path.join(resolvedTarget, 'files');
    const targetVaultDir = path.join(resolvedTarget, 'vault-blobs');
    const targetBackupsDir = path.join(resolvedTarget, 'backups');
    const targetExportsDir = path.join(resolvedTarget, 'exports');
    const targetUpdatesDir = path.join(resolvedTarget, 'updates');
    const targetStartupDir = path.join(resolvedTarget, 'startup');

    fs.mkdirSync(targetDbDir, { recursive: true });
    fs.mkdirSync(targetFilesDir, { recursive: true });
    fs.mkdirSync(targetVaultDir, { recursive: true });
    fs.mkdirSync(targetBackupsDir, { recursive: true });
    fs.mkdirSync(targetExportsDir, { recursive: true });
    fs.mkdirSync(targetUpdatesDir, { recursive: true });
    fs.mkdirSync(targetStartupDir, { recursive: true });

    fs.copyFileSync(sourceDbFile, targetDbPath);

    const sourceDbParent = path.dirname(sourceDbFile);
    const walFile = path.join(sourceDbParent, 'procurator.sqlite-wal');
    const shmFile = path.join(sourceDbParent, 'procurator.sqlite-shm');
    if (fs.existsSync(walFile)) {
      fs.copyFileSync(walFile, path.join(targetDbDir, 'procurator.sqlite-wal'));
    }
    if (fs.existsSync(shmFile)) {
      fs.copyFileSync(shmFile, path.join(targetDbDir, 'procurator.sqlite-shm'));
    }

    copyDirRecursiveSync(path.join(foundLegacyDir, 'files'), targetFilesDir);
    copyDirRecursiveSync(path.join(foundLegacyDir, 'vault-blobs'), targetVaultDir);
    copyDirRecursiveSync(path.join(foundLegacyDir, 'backups'), targetBackupsDir);
    copyDirRecursiveSync(path.join(foundLegacyDir, 'exports'), targetExportsDir);
    copyDirRecursiveSync(path.join(foundLegacyDir, 'startup'), targetStartupDir);

    fs.writeFileSync(
      path.join(resolvedTarget, 'migration-source.json'),
      JSON.stringify(
        {
          migratedAt: new Date().toISOString(),
          sourceDir: foundLegacyDir,
          targetDir: resolvedTarget,
          sourceDbFile,
        },
        null,
        2
      ),
      'utf-8'
    );

    try {
      fs.writeFileSync(
        path.join(foundLegacyDir, 'MIGRATED_TO_PERMANENT_STORAGE.txt'),
        `This Procurator workspace was safely copied to permanent storage at:\n${resolvedTarget}\non ${new Date().toISOString()}.\nOriginal files were kept intact as a precaution.\n`,
        'utf-8'
      );
    } catch {
      // Non-fatal if legacy directory is read-only
    }

    return {
      migrated: true,
      sourceDir: foundLegacyDir,
      targetDir: resolvedTarget,
    };
  } catch (err) {
    const errorMsg = `CRITICAL_STORAGE_MIGRATION_ERROR: Detected existing legacy workspace at ${foundLegacyDir} but failed to copy data to ${resolvedTarget}: ${err instanceof Error ? err.message : String(err)}. Aborting startup to prevent data loss or silent reinitialization.`;
    throw new Error(errorMsg);
  }
}

export function initStoragePaths(customRoot?: string, options?: { allowAutoMigrate?: boolean }): StoragePaths {
  const { rootDir, isPermanentLocation } = resolvePermanentStorageDir(customRoot);
  const allowMigrate = options?.allowAutoMigrate ?? (!customRoot && isPermanentLocation);

  const dbDir = path.join(rootDir, 'db');
  const filesDir = path.join(rootDir, 'files');
  const vaultBlobsDir = path.join(rootDir, 'vault-blobs');
  const backupsDir = path.join(rootDir, 'backups');
  const exportsDir = path.join(rootDir, 'exports');
  const updatesDir = path.join(rootDir, 'updates');
  const startupDir = path.join(rootDir, 'startup');
  const exportStagingDir = path.join(rootDir, 'export-staging');
  const uploadStagingDir = path.join(rootDir, 'upload-staging');
  const previewCacheDir = path.join(rootDir, 'preview-cache');
  const logsDir = path.join(rootDir, 'logs');

  let isMigratedFromLegacy = false;
  let legacySourceDir: string | undefined = undefined;

  if (allowMigrate) {
    const migrationResult = detectAndMigrateLegacyWorkspace(rootDir);
    if (migrationResult.migrated) {
      isMigratedFromLegacy = true;
      legacySourceDir = migrationResult.sourceDir;
    }
  } else {
    const markerPath = path.join(rootDir, 'migration-source.json');
    if (fs.existsSync(markerPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf-8')) as { sourceDir?: string };
        if (parsed.sourceDir) {
          isMigratedFromLegacy = true;
          legacySourceDir = parsed.sourceDir;
        }
      } catch {
        // ignore marker read failure
      }
    }
  }

  const subdirs = [
    rootDir,
    dbDir,
    filesDir,
    path.join(filesDir, 'documents'),
    path.join(filesDir, 'images'),
    path.join(filesDir, 'notes-attachments'),
    path.join(filesDir, 'academic'),
    path.join(filesDir, 'projects'),
    vaultBlobsDir,
    backupsDir,
    exportsDir,
    updatesDir,
    startupDir,
    exportStagingDir,
    uploadStagingDir,
    previewCacheDir,
    logsDir,
  ];
  for (const dir of subdirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return {
    rootDir,
    dbDir,
    dbPath: path.join(dbDir, 'procurator.sqlite'),
    filesDir,
    vaultBlobsDir,
    backupsDir,
    exportsDir,
    updatesDir,
    startupDir,
    exportStagingDir,
    uploadStagingDir,
    previewCacheDir,
    logsDir,
    isPermanentLocation,
    isMigratedFromLegacy,
    legacySourceDir,
  };
}

function isInsideManagedDir(resolvedBase: string, resolvedTarget: string): boolean {
  const prefix = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (process.platform === 'win32') {
    return resolvedTarget.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return resolvedTarget.startsWith(prefix);
}

export function resolveSafeManagedPath(baseDir: string, relativeKey: string): string {
  const cleaned = relativeKey.replace(/^[/\\]+/, '');
  if (cleaned.includes('\0')) {
    throw new Error('PERMISSION_DENIED: Invalid null byte in path');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, cleaned);
  if (!isInsideManagedDir(resolvedBase, resolvedTarget)) {
    throw new Error('PERMISSION_DENIED: Path escapes managed storage directory');
  }
  // Reject symlinks/reparse points that exist and escape the managed directory
  try {
    const stat = fs.lstatSync(resolvedTarget);
    if (stat.isSymbolicLink()) {
      const realBase = fs.realpathSync(resolvedBase);
      const realTarget = fs.realpathSync(resolvedTarget);
      if (!isInsideManagedDir(realBase, realTarget)) {
        throw new Error('PERMISSION_DENIED: Symlink escapes managed storage directory');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('PERMISSION_DENIED')) {
      throw err;
    }
    // Non-existent target file is fine for create/write paths
  }
  return resolvedTarget;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

const GATE_INITIAL_SUBJECTS = [
  'Engineering Mathematics',
  'Networks',
  'Signals & Systems',
  'Electronic Devices',
  'Analog Circuits',
  'Digital Circuits',
  'Control Systems',
  'Communications',
  'Electromagnetics',
  'General Aptitude',
];

const INITIAL_FUTURE_PLANS: Array<{
  horizonKey: string;
  title: string;
  yearsOffset: number;
  monthsOffset: number;
}> = [
  { horizonKey: '10-year', title: '10-Year Vision', yearsOffset: 10, monthsOffset: 0 },
  { horizonKey: '3-year', title: '3-Year Plan', yearsOffset: 3, monthsOffset: 0 },
  { horizonKey: '1-year', title: '1-Year Plan', yearsOffset: 1, monthsOffset: 0 },
  { horizonKey: '3-month', title: '3-Month Plan', yearsOffset: 0, monthsOffset: 3 },
  { horizonKey: '1-month', title: '1-Month Plan', yearsOffset: 0, monthsOffset: 1 },
  { horizonKey: 'custom', title: 'Custom Plan', yearsOffset: 0, monthsOffset: 6 },
];

export class ProcuratorDatabase {
  public db: DatabaseSync;
  public paths: StoragePaths;
  public readonly dbInitMs: number;
  private onProgress?: (info: { migrating?: boolean; message: string }) => void;

  constructor(
    customRoot?: string,
    options?: {
      allowAutoMigrate?: boolean;
      onProgress?: (info: { migrating?: boolean; message: string }) => void;
    }
  ) {
    const initStart = Date.now();
    this.onProgress = options?.onProgress;
    this.paths = initStoragePaths(customRoot, options);
    this.db = new DatabaseSync(this.paths.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.runMigrations();
    this.ensureStructuralDefaults();
    this.dbInitMs = Math.max(0, Date.now() - initStart);
  }

  private createPreMigrationBackup(version: number): void {
    const label = `pre-migration-v${version}`;
    this.onProgress?.({
      migrating: true,
      message: `Creating safety backup before database upgrade v${version}...`,
    });
    try {
      createVerifiedBackupFile(this, 'full', label, (msg) => {
        this.onProgress?.({ migrating: true, message: msg });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('CRITICAL_MIGRATION_BACKUP_FAILED:')) {
        throw err;
      }
      throw new Error(
        `CRITICAL_MIGRATION_BACKUP_FAILED: Pre-migration backup verification failed before v${version} (${msg}). Aborting migration to protect workspace data.`
      );
    }
    this.onProgress?.({
      migrating: true,
      message: `Applying database migration v${version}...`,
    });
  }

  public ping(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return Boolean(row && row.ok === 1);
    } catch {
      return false;
    }
  }

  public close(): void {
    this.db.close();
  }

  public getSchemaVersion(): number {
    try {
      const row = this.db.prepare('SELECT COALESCE(MAX(version), 1) as v FROM schema_migrations').get() as
        | { v: number }
        | undefined;
      return row ? Number(row.v) : 1;
    } catch {
      return 1;
    }
  }

  public getAllUserTableNames(): string[] {
    const rows = this.db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type='table'
           AND name NOT LIKE 'sqlite_%'
           AND name != 'schema_migrations'
           AND name != 'search_documents_fts'
           AND name NOT LIKE 'search_documents_fts_%'
         ORDER BY name ASC`
      )
      .all() as Array<{ name: string }>;
    return rows.map((r) => r.name);
  }

  public getStorageInfo(): StorageInfo {
    let dbSizeBytes = 0;
    try {
      if (fs.existsSync(this.paths.dbPath)) {
        dbSizeBytes = fs.statSync(this.paths.dbPath).size;
      }
    } catch {
      // ignore
    }

    let filesCount = 0;
    const countFiles = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) countFiles(path.join(dir, entry.name));
        else if (entry.isFile()) filesCount += 1;
      }
    };
    countFiles(this.paths.filesDir);

    let vaultBlobsCount = 0;
    if (fs.existsSync(this.paths.vaultBlobsDir)) {
      vaultBlobsCount = fs.readdirSync(this.paths.vaultBlobsDir).filter((f) => f.endsWith('.enc')).length;
    }

    return {
      rootDir: this.paths.rootDir,
      dbPath: this.paths.dbPath,
      filesDir: this.paths.filesDir,
      vaultBlobsDir: this.paths.vaultBlobsDir,
      backupsDir: this.paths.backupsDir,
      updatesDir: this.paths.updatesDir,
      startupDir: this.paths.startupDir,
      isPermanent: this.paths.isPermanentLocation,
      isMigratedFromLegacy: this.paths.isMigratedFromLegacy,
      legacySourceDir: this.paths.legacySourceDir,
      dbSizeBytes,
      filesCount,
      vaultBlobsCount,
      schemaVersion: this.getSchemaVersion(),
      appVersion: APP_VERSION,
    };
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const applied = new Set<number>(
      (this.db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
        (r) => r.version
      )
    );

    if (!applied.has(1)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS preferences (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS themes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            mode TEXT NOT NULL,
            is_builtin INTEGER NOT NULL DEFAULT 0,
            tokens_json TEXT NOT NULL,
            module_overrides_json TEXT NOT NULL DEFAULT '{}',
            widget_overrides_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS favourite_colors (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            hex TEXT NOT NULL,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS recent_colors (
            hex TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            used_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS quick_access (
            route TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            module_id TEXT NOT NULL,
            visit_count INTEGER NOT NULL DEFAULT 1,
            last_visited_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS important_links (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            url TEXT NOT NULL,
            resource_id TEXT,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            priority TEXT NOT NULL DEFAULT 'medium',
            due_date TEXT,
            completed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT,
            linked_module TEXT,
            linked_entity_id TEXT,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS planner_activities (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'Personal',
            tracked_work_kind TEXT NOT NULL DEFAULT 'other',
            date TEXT,
            start_time TEXT,
            end_time TEXT,
            planned_duration_min INTEGER NOT NULL DEFAULT 30,
            actual_duration_sec INTEGER NOT NULL DEFAULT 0,
            deadline TEXT,
            priority TEXT NOT NULL DEFAULT 'medium',
            state TEXT NOT NULL DEFAULT 'planned',
            linked_subject_id TEXT,
            linked_topic_id TEXT,
            linked_project_id TEXT,
            linked_task_id TEXT,
            template_id TEXT,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS timetable_templates (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            effective_from TEXT,
            effective_to TEXT,
            entries_json TEXT NOT NULL DEFAULT '[]',
            exceptions_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS active_sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'Personal',
            tracked_work_kind TEXT NOT NULL DEFAULT 'study',
            activity_id TEXT,
            subject_id TEXT,
            topic_id TEXT,
            project_id TEXT,
            learning_item_id TEXT,
            status TEXT NOT NULL DEFAULT 'running',
            accumulated_sec INTEGER NOT NULL DEFAULT 0,
            last_resumed_at TEXT NOT NULL,
            started_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS calendar_events (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            date TEXT NOT NULL,
            start_time TEXT,
            end_time TEXT,
            all_day INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL DEFAULT '',
            link TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            date TEXT NOT NULL,
            time TEXT NOT NULL DEFAULT '09:00',
            recurrence TEXT NOT NULL DEFAULT 'once',
            active_start_hour INTEGER NOT NULL DEFAULT 8,
            active_end_hour INTEGER NOT NULL DEFAULT 22,
            interval_hours INTEGER NOT NULL DEFAULT 1,
            enabled INTEGER NOT NULL DEFAULT 1,
            snoozed_until TEXT,
            last_dismissed_date TEXT,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS habits (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS habit_completions (
            habit_id TEXT NOT NULL,
            date TEXT NOT NULL,
            PRIMARY KEY (habit_id, date),
            FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS academic_subjects (
            id TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            semester_number INTEGER,
            name TEXT NOT NULL,
            code TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS academic_units (
            id TEXT PRIMARY KEY,
            subject_id TEXT NOT NULL,
            title TEXT NOT NULL,
            progress INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (subject_id) REFERENCES academic_subjects(id) ON DELETE CASCADE
          );

          CREATE TABLE IF NOT EXISTS learning_items (
            id TEXT PRIMARY KEY,
            type TEXT NOT NULL,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            author_or_provider TEXT NOT NULL DEFAULT '',
            source_url TEXT NOT NULL DEFAULT '',
            current_topic_or_chapter TEXT NOT NULL DEFAULT '',
            current_page INTEGER NOT NULL DEFAULT 0,
            total_pages INTEGER,
            status TEXT NOT NULL DEFAULT 'Yet to Start',
            show_in_personal_learning INTEGER NOT NULL DEFAULT 1,
            roadmap_json TEXT NOT NULL DEFAULT '[]',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS custom_categories (
            id TEXT PRIMARY KEY,
            module TEXT NOT NULL,
            name TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS managed_folders (
            id TEXT PRIMARY KEY,
            owner_type TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            category TEXT NOT NULL,
            parent_id TEXT,
            name TEXT NOT NULL,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS managed_files (
            id TEXT PRIMARY KEY,
            owner_type TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            category TEXT NOT NULL,
            folder_id TEXT,
            display_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            storage_key TEXT NOT NULL,
            checksum TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'General',
            objective TEXT NOT NULL DEFAULT '',
            requirements TEXT NOT NULL DEFAULT '',
            current_stage TEXT NOT NULL DEFAULT 'Planning',
            status TEXT NOT NULL DEFAULT 'Yet to Start',
            priority TEXT NOT NULL DEFAULT 'medium',
            start_date TEXT,
            target_date TEXT,
            milestones_json TEXT NOT NULL DEFAULT '[]',
            tool_requirements_json TEXT NOT NULL DEFAULT '[]',
            important_links_json TEXT NOT NULL DEFAULT '[]',
            logs_json TEXT NOT NULL DEFAULT '[]',
            ideas_problems_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS future_plans (
            id TEXT PRIMARY KEY,
            horizon_key TEXT NOT NULL,
            title TEXT NOT NULL,
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            objectives_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS inventory_items (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            name TEXT NOT NULL,
            model_type TEXT NOT NULL DEFAULT '',
            quantity REAL NOT NULL DEFAULT 0,
            unit TEXT NOT NULL DEFAULT 'pcs',
            storage_location TEXT NOT NULL DEFAULT '',
            unit_price_paise INTEGER NOT NULL DEFAULT 0,
            installed INTEGER NOT NULL DEFAULT 0,
            version TEXT NOT NULL DEFAULT '',
            purpose TEXT NOT NULL DEFAULT '',
            website_url TEXT NOT NULL DEFAULT '',
            license_info TEXT NOT NULL DEFAULT '',
            specifications_json TEXT NOT NULL DEFAULT '[]',
            important_links_json TEXT NOT NULL DEFAULT '[]',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS money_accounts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            account_type TEXT NOT NULL DEFAULT 'Bank',
            opening_balance_paise INTEGER NOT NULL DEFAULT 0,
            opening_date TEXT NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS financial_transactions (
            id TEXT PRIMARY KEY,
            tx_type TEXT NOT NULL,
            date TEXT NOT NULL,
            amount_paise INTEGER NOT NULL,
            account_id TEXT,
            to_account_id TEXT,
            category TEXT NOT NULL DEFAULT 'General',
            description TEXT NOT NULL DEFAULT '',
            project_id TEXT,
            inventory_item_id TEXT,
            inventory_item_name_snapshot TEXT,
            quantity REAL,
            unit_rate_paise INTEGER,
            loan_id TEXT,
            subscription_id TEXT,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS loans (
            id TEXT PRIMARY KEY,
            person TEXT NOT NULL,
            direction TEXT NOT NULL,
            principal_paise INTEGER NOT NULL,
            date TEXT NOT NULL,
            due_date TEXT,
            account_id TEXT,
            notes TEXT NOT NULL DEFAULT '',
            repayments_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS subscriptions (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            amount_paise INTEGER NOT NULL,
            recurrence TEXT NOT NULL DEFAULT 'monthly',
            next_renewal_date TEXT NOT NULL,
            account_id TEXT,
            category TEXT NOT NULL DEFAULT 'Subscription',
            active INTEGER NOT NULL DEFAULT 1,
            reminder_enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS study_sessions (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            date TEXT NOT NULL,
            duration_sec INTEGER NOT NULL DEFAULT 0,
            questions_attempted INTEGER,
            scope TEXT NOT NULL DEFAULT 'general',
            subject_id TEXT,
            subject_name TEXT NOT NULL DEFAULT '',
            topic_id TEXT,
            topic_name TEXT NOT NULL DEFAULT '',
            project_id TEXT,
            learning_item_id TEXT,
            summary TEXT NOT NULL DEFAULT '',
            difficulty TEXT NOT NULL DEFAULT '',
            next_topic TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS revision_plans (
            id TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            subject_id TEXT,
            subject_name TEXT NOT NULL DEFAULT '',
            topic_id TEXT,
            topic_name TEXT NOT NULL,
            first_studied_date TEXT NOT NULL,
            offsets_json TEXT NOT NULL,
            eligible_days_json TEXT NOT NULL,
            occurrences_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS period_reviews (
            id TEXT PRIMARY KEY,
            period_type TEXT NOT NULL,
            period_key TEXT NOT NULL,
            period_label TEXT NOT NULL,
            what_went_well TEXT NOT NULL DEFAULT '',
            obstacles TEXT NOT NULL DEFAULT '',
            next_improvements TEXT NOT NULL DEFAULT '',
            metrics_snapshot_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(period_type, period_key)
          );

          CREATE TABLE IF NOT EXISTS resources (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            url TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            tags_json TEXT NOT NULL DEFAULT '[]',
            pinned INTEGER NOT NULL DEFAULT 0,
            show_in_important_links INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS note_folders (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS shared_note_contents (
            id TEXT PRIMARY KEY,
            document_json TEXT NOT NULL,
            plain_text TEXT NOT NULL DEFAULT '',
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            folder_id TEXT,
            pinned INTEGER NOT NULL DEFAULT 0,
            parent_note_id TEXT,
            parent_box_id TEXT,
            shared_content_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            FOREIGN KEY (shared_content_id) REFERENCES shared_note_contents(id)
          );

          CREATE TABLE IF NOT EXISTS clipboard_items (
            id TEXT PRIMARY KEY,
            content_type TEXT NOT NULL,
            preview TEXT NOT NULL,
            payload TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            source_module TEXT NOT NULL DEFAULT 'general',
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS notifications (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'system',
            route TEXT,
            read INTEGER NOT NULL DEFAULT 0,
            dismissed INTEGER NOT NULL DEFAULT 0,
            snoozed_until TEXT,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS change_history (
            id TEXT PRIMARY KEY,
            module TEXT NOT NULL,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            summary TEXT NOT NULL,
            before_json TEXT,
            after_json TEXT,
            reversible INTEGER NOT NULL DEFAULT 1,
            undone INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS ai_audit_logs (
            id TEXT PRIMARY KEY,
            client_name TEXT NOT NULL,
            module TEXT NOT NULL,
            action TEXT NOT NULL,
            decision TEXT NOT NULL,
            summary TEXT NOT NULL,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_tasks_deleted ON tasks(deleted_at);
          CREATE INDEX IF NOT EXISTS idx_planner_date ON planner_activities(date, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_study_sessions_date ON study_sessions(date, kind, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_fin_tx_date ON financial_transactions(date, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_files_owner ON managed_files(owner_type, owner_id, category, deleted_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(1, '001_initial_procurator_schema', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(2)) {
      this.db.exec('BEGIN;');
      try {
        const themeCols = new Set(
          (this.db.prepare('PRAGMA table_info(themes)').all() as Array<{ name: string }>).map((c) => c.name)
        );
        if (!themeCols.has('description')) {
          this.db.exec("ALTER TABLE themes ADD COLUMN description TEXT NOT NULL DEFAULT '';");
        }
        if (!themeCols.has('is_favourite')) {
          this.db.exec('ALTER TABLE themes ADD COLUMN is_favourite INTEGER NOT NULL DEFAULT 0;');
        }
        if (!themeCols.has('algorithm_version')) {
          this.db.exec("ALTER TABLE themes ADD COLUMN algorithm_version TEXT NOT NULL DEFAULT 'oklch-v1';");
        }
        if (!themeCols.has('config_json')) {
          this.db.exec('ALTER TABLE themes ADD COLUMN config_json TEXT;');
        }
        if (!themeCols.has('global_overrides_json')) {
          this.db.exec("ALTER TABLE themes ADD COLUMN global_overrides_json TEXT NOT NULL DEFAULT '{}';");
        }

        // Remove superseded v1 built-in placeholders while preserving ALL user custom themes
        this.db.exec("DELETE FROM themes WHERE is_builtin = 1 AND id IN ('builtin-dark', 'builtin-light');");

        // Safely upgrade existing preferences activeThemeId if pointing to legacy built-in IDs
        const prefRow = this.db
          .prepare('SELECT value_json FROM preferences WHERE key = ?')
          .get('app_preferences') as { value_json: string } | undefined;
        if (prefRow) {
          try {
            const parsed = JSON.parse(prefRow.value_json) as Record<string, unknown>;
            let changed = false;
            if (parsed.activeThemeId === 'builtin-dark') {
              parsed.activeThemeId = 'preset-obsidian';
              changed = true;
            } else if (parsed.activeThemeId === 'builtin-light') {
              parsed.activeThemeId = 'preset-porcelain';
              if (!parsed.activeAppearance) {
                const porcelain = BUILTIN_THEMES.find((t) => t.id === 'preset-porcelain');
                if (porcelain?.config) parsed.activeAppearance = porcelain.config;
              }
              changed = true;
            }
            if (!parsed.activeAppearance) {
              const matchedBuiltin =
                typeof parsed.activeThemeId === 'string'
                  ? BUILTIN_THEMES.find((t) => t.id === parsed.activeThemeId)
                  : undefined;
              parsed.activeAppearance = matchedBuiltin
                ? deriveAppearanceConfigFromTheme(matchedBuiltin)
                : DEFAULT_PREFERENCES.activeAppearance;
              changed = true;
            }
            if (changed) {
              this.db
                .prepare('UPDATE preferences SET value_json = ?, updated_at = ? WHERE key = ?')
                .run(JSON.stringify(parsed), nowIso(), 'app_preferences');
            }
          } catch {
            // Preserve existing malformed JSON untouched if unparseable
          }
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(2, '002_adaptive_theme_engine', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(3)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS security_config (
            id TEXT PRIMARY KEY,
            app_lock_enabled INTEGER NOT NULL DEFAULT 0,
            lock_on_startup INTEGER NOT NULL DEFAULT 1,
            app_inactivity_minutes INTEGER NOT NULL DEFAULT 5,
            lock_on_sleep INTEGER NOT NULL DEFAULT 1,
            lock_on_minimize INTEGER NOT NULL DEFAULT 0,
            lock_shortcut TEXT NOT NULL DEFAULT 'Ctrl+Alt+L',
            vault_enabled INTEGER NOT NULL DEFAULT 0,
            vault_uses_separate_pin INTEGER NOT NULL DEFAULT 0,
            vault_has_passphrase INTEGER NOT NULL DEFAULT 0,
            vault_inactivity_minutes INTEGER NOT NULL DEFAULT 2,
            vault_lock_on_leave INTEGER NOT NULL DEFAULT 1,
            vault_lock_on_sleep INTEGER NOT NULL DEFAULT 1,
            app_recovery_enabled INTEGER NOT NULL DEFAULT 0,
            vault_recovery_enabled INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS security_credentials (
            id TEXT PRIMARY KEY,
            kdf_algo TEXT NOT NULL,
            kdf_params_json TEXT NOT NULL,
            salt_b64 TEXT NOT NULL,
            verifier_b64 TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS vault_key_envelopes (
            id TEXT PRIMARY KEY,
            format_version INTEGER NOT NULL DEFAULT 1,
            kdf_algo TEXT NOT NULL,
            kdf_params_json TEXT NOT NULL,
            salt_b64 TEXT NOT NULL,
            cipher_algo TEXT NOT NULL,
            nonce_b64 TEXT NOT NULL,
            tag_b64 TEXT NOT NULL,
            ciphertext_b64 TEXT NOT NULL,
            aad_version INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS security_rate_limits (
            scope TEXT PRIMARY KEY,
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            cooldown_until_ms INTEGER NOT NULL DEFAULT 0,
            cooldown_duration_ms INTEGER NOT NULL DEFAULT 0,
            last_attempt_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS safe_note_folders (
            id TEXT PRIMARY KEY,
            format_version INTEGER NOT NULL DEFAULT 1,
            key_id TEXT NOT NULL,
            nonce_b64 TEXT NOT NULL,
            tag_b64 TEXT NOT NULL,
            ciphertext_b64 TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS safe_shared_contents (
            id TEXT PRIMARY KEY,
            format_version INTEGER NOT NULL DEFAULT 1,
            key_id TEXT NOT NULL,
            nonce_b64 TEXT NOT NULL,
            tag_b64 TEXT NOT NULL,
            ciphertext_b64 TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS safe_notes (
            id TEXT PRIMARY KEY,
            folder_id TEXT,
            parent_note_id TEXT,
            parent_box_id TEXT,
            shared_content_id TEXT,
            format_version INTEGER NOT NULL DEFAULT 1,
            key_id TEXT NOT NULL,
            nonce_b64 TEXT NOT NULL,
            tag_b64 TEXT NOT NULL,
            ciphertext_b64 TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS safe_note_attachments (
            id TEXT PRIMARY KEY,
            safe_note_id TEXT NOT NULL,
            blob_key TEXT NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            format_version INTEGER NOT NULL DEFAULT 1,
            key_id TEXT NOT NULL,
            meta_nonce_b64 TEXT NOT NULL,
            meta_tag_b64 TEXT NOT NULL,
            meta_ciphertext_b64 TEXT NOT NULL,
            blob_nonce_b64 TEXT NOT NULL,
            blob_tag_b64 TEXT NOT NULL,
            created_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_safe_notes_folder ON safe_notes(folder_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_safe_notes_parent ON safe_notes(parent_note_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_safe_notes_shared ON safe_notes(shared_content_id);
          CREATE INDEX IF NOT EXISTS idx_safe_attachments_note ON safe_note_attachments(safe_note_id, deleted_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(3, '003_security_and_safe_notes', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(4)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS analytics_targets (
            id TEXT PRIMARY KEY,
            metric TEXT NOT NULL,
            period TEXT NOT NULL,
            scope_type TEXT NOT NULL DEFAULT 'all',
            scope_id TEXT,
            scope_label TEXT NOT NULL DEFAULT 'All Workspace',
            target_value REAL NOT NULL,
            unit TEXT NOT NULL DEFAULT 'min',
            effective_from TEXT NOT NULL,
            effective_to TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS progress_history_snapshots (
            id TEXT PRIMARY KEY,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            parent_id TEXT,
            entity_label TEXT NOT NULL,
            metric_name TEXT NOT NULL,
            previous_value TEXT,
            new_value TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'user_edit',
            recorded_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_analytics_targets_active ON analytics_targets(enabled, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_progress_snapshots_entity ON progress_history_snapshots(entity_type, entity_id, recorded_at);
          CREATE INDEX IF NOT EXISTS idx_progress_snapshots_recorded ON progress_history_snapshots(recorded_at);
        `);

        const addColumnIfMissing = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        // Additive columns for active-segment midnight splitting, manual flagging, and planned-vs-actual linking
        addColumnIfMissing('study_sessions', 'started_at', 'started_at TEXT');
        addColumnIfMissing('study_sessions', 'ended_at', 'ended_at TEXT');
        addColumnIfMissing('study_sessions', 'active_segments_json', 'active_segments_json TEXT');
        addColumnIfMissing('study_sessions', 'is_manual', 'is_manual INTEGER NOT NULL DEFAULT 0');
        addColumnIfMissing('study_sessions', 'planner_activity_id', 'planner_activity_id TEXT');
        this.db.exec(
          'CREATE INDEX IF NOT EXISTS idx_study_sessions_planner ON study_sessions(planner_activity_id, deleted_at);'
        );

        // Track exact active intervals on running/paused sessions
        addColumnIfMissing('active_sessions', 'segments_json', "segments_json TEXT NOT NULL DEFAULT '[]'");

        // Distinguish explicit 0% assessment from unassessed units ("Not assessed")
        addColumnIfMissing('academic_units', 'assessed', 'assessed INTEGER NOT NULL DEFAULT 0');
        this.db.exec('UPDATE academic_units SET assessed = 1 WHERE progress > 0 OR completed = 1;');

        // Optional habit recurrence & active bounds for strict habit eligibility
        addColumnIfMissing('habits', 'recurrence_days_json', 'recurrence_days_json TEXT');
        addColumnIfMissing('habits', 'start_date', 'start_date TEXT');
        addColumnIfMissing('habits', 'end_date', 'end_date TEXT');
        addColumnIfMissing('habits', 'paused', 'paused INTEGER NOT NULL DEFAULT 0');

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(4, '004_graphical_progress_analytics', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(5)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS deletion_batches (
            id TEXT PRIMARY KEY,
            module TEXT NOT NULL,
            summary TEXT NOT NULL,
            items_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            undone_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_deletion_batches_created ON deletion_batches(created_at DESC);
        `);

        const addCol = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        // Soft-delete batch & original location metadata on folders, files, notes, and recoverable records
        const batchTables = [
          'managed_folders',
          'managed_files',
          'note_folders',
          'notes',
          'tasks',
          'planner_activities',
          'projects',
          'resources',
          'academic_subjects',
          'learning_items',
          'inventory_items',
          'study_sessions',
          'revision_plans',
          'calendar_events',
          'reminders',
          'financial_transactions',
        ];
        for (const t of batchTables) {
          addCol(t, 'delete_batch_id', 'delete_batch_id TEXT');
        }

        // Preserve original parent, original path, and modified timestamps for file/folder/note restoration
        addCol('managed_folders', 'original_parent_id', 'original_parent_id TEXT');
        addCol('managed_folders', 'original_path', 'original_path TEXT');
        addCol('managed_folders', 'updated_at', 'updated_at TEXT');

        addCol('managed_files', 'original_folder_id', 'original_folder_id TEXT');
        addCol('managed_files', 'original_path', 'original_path TEXT');
        addCol('managed_files', 'updated_at', 'updated_at TEXT');

        addCol('note_folders', 'original_parent_id', 'original_parent_id TEXT');
        addCol('note_folders', 'original_path', 'original_path TEXT');

        addCol('notes', 'original_folder_id', 'original_folder_id TEXT');
        addCol('notes', 'original_path', 'original_path TEXT');

        // Link change_history entries to deletion batches for atomic multi-item/subtree Undo
        addCol('change_history', 'batch_id', 'batch_id TEXT');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_managed_files_batch ON managed_files(delete_batch_id);
          CREATE INDEX IF NOT EXISTS idx_managed_folders_batch ON managed_folders(delete_batch_id);
          CREATE INDEX IF NOT EXISTS idx_managed_files_storage_key ON managed_files(storage_key);
          CREATE INDEX IF NOT EXISTS idx_notes_batch ON notes(delete_batch_id);
          CREATE INDEX IF NOT EXISTS idx_note_folders_batch ON note_folders(delete_batch_id);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(5, '005_windows_navigation_and_deletion', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(6)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS entity_links (
            id TEXT PRIMARY KEY,
            source_type TEXT NOT NULL,
            source_id TEXT NOT NULL,
            target_type TEXT NOT NULL,
            target_id TEXT NOT NULL,
            relation TEXT NOT NULL DEFAULT 'reference',
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            UNIQUE(source_type, source_id, target_type, target_id, relation)
          );

          CREATE TABLE IF NOT EXISTS reminder_deliveries (
            id TEXT PRIMARY KEY,
            reminder_id TEXT NOT NULL,
            occurrence_key TEXT NOT NULL,
            status TEXT NOT NULL,
            scheduled_for TEXT NOT NULL,
            delivered_at TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(reminder_id, occurrence_key)
          );

          CREATE TABLE IF NOT EXISTS idempotency_keys (
            key TEXT PRIMARY KEY,
            endpoint TEXT NOT NULL,
            status_code INTEGER NOT NULL,
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_entity_links_source ON entity_links(source_type, source_id);
          CREATE INDEX IF NOT EXISTS idx_entity_links_target ON entity_links(target_type, target_id);
          CREATE INDEX IF NOT EXISTS idx_reminder_deliveries_rem ON reminder_deliveries(reminder_id, scheduled_for);
        `);

        const addCol6 = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        // Linked reminder metadata & lifecycle fields
        addCol6('reminders', 'source_type', 'source_type TEXT');
        addCol6('reminders', 'source_id', 'source_id TEXT');
        addCol6('reminders', 'source_occurrence_id', 'source_occurrence_id TEXT');
        addCol6('reminders', 'timing_mode', "timing_mode TEXT NOT NULL DEFAULT 'fixed'");
        addCol6('reminders', 'offset_minutes', 'offset_minutes INTEGER');
        addCol6('reminders', 'cancel_on_complete', 'cancel_on_complete INTEGER NOT NULL DEFAULT 1');
        addCol6('reminders', 'missed_policy', "missed_policy TEXT NOT NULL DEFAULT 'mark_missed'");
        addCol6('reminders', 'suppressed_reason', 'suppressed_reason TEXT');

        // Recurring timetable single-occurrence identity
        addCol6('planner_activities', 'template_entry_id', 'template_entry_id TEXT');
        addCol6('planner_activities', 'occurrence_key', 'occurrence_key TEXT');

        // Revision session linking
        addCol6('active_sessions', 'revision_plan_id', 'revision_plan_id TEXT');
        addCol6('active_sessions', 'revision_occurrence_index', 'revision_occurrence_index INTEGER');
        addCol6('study_sessions', 'revision_plan_id', 'revision_plan_id TEXT');
        addCol6('study_sessions', 'revision_occurrence_index', 'revision_occurrence_index INTEGER');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_reminders_source ON reminders(source_type, source_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_planner_occurrence ON planner_activities(occurrence_key);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(6, '006_cross_module_integrations', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(7)) {
      // Safe pre-migration snapshot if upgrading an existing database
      if (applied.has(1)) {
        try {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
          const snapPath = path.join(this.paths.backupsDir, 'pre-migration-007.sqlite');
          if (!fs.existsSync(snapPath) && fs.existsSync(this.paths.dbPath)) {
            fs.copyFileSync(this.paths.dbPath, snapPath);
          }
        } catch {
          // Best effort pre-migration backup
        }
      }

      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS categories (
            id TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            name TEXT NOT NULL,
            internal_key TEXT,
            is_default INTEGER NOT NULL DEFAULT 0,
            is_system_locked INTEGER NOT NULL DEFAULT 0,
            system_reason TEXT,
            archived INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            color TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            delete_batch_id TEXT
          );

          CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_scope_name_active
            ON categories(scope, LOWER(name)) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_categories_scope_sort
            ON categories(scope, sort_order, name);
          CREATE INDEX IF NOT EXISTS idx_categories_batch
            ON categories(delete_batch_id);

          CREATE TABLE IF NOT EXISTS category_seed_registry (
            seed_key TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            default_name TEXT NOT NULL,
            internal_key TEXT,
            category_id TEXT NOT NULL,
            seeded_at TEXT NOT NULL,
            user_deleted INTEGER NOT NULL DEFAULT 0
          );

          CREATE TABLE IF NOT EXISTS category_deletion_journal (
            id TEXT PRIMARY KEY,
            batch_id TEXT NOT NULL,
            category_id TEXT NOT NULL,
            category_scope TEXT NOT NULL,
            category_name TEXT NOT NULL,
            target_table TEXT NOT NULL,
            record_id TEXT NOT NULL,
            action TEXT NOT NULL,
            prev_category_id TEXT,
            prev_category_name TEXT,
            new_category_id TEXT,
            new_category_name TEXT,
            prev_record_updated_at TEXT,
            restored_at TEXT,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_cat_journal_batch ON category_deletion_journal(batch_id);
          CREATE INDEX IF NOT EXISTS idx_cat_journal_cat ON category_deletion_journal(category_id);

          CREATE TABLE IF NOT EXISTS account_deletion_journal (
            id TEXT PRIMARY KEY,
            batch_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            target_table TEXT NOT NULL,
            record_id TEXT NOT NULL,
            field_name TEXT NOT NULL,
            action TEXT NOT NULL,
            prev_account_id TEXT,
            new_account_id TEXT,
            prev_record_updated_at TEXT,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            restored_at TEXT,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_acct_journal_batch ON account_deletion_journal(batch_id);
          CREATE INDEX IF NOT EXISTS idx_acct_journal_acct ON account_deletion_journal(account_id);
        `);

        const addCol7 = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        addCol7('money_accounts', 'currency', "currency TEXT NOT NULL DEFAULT 'INR'");
        addCol7('money_accounts', 'notes', "notes TEXT NOT NULL DEFAULT ''");
        addCol7('money_accounts', 'deleted_at', 'deleted_at TEXT');
        addCol7('money_accounts', 'delete_batch_id', 'delete_batch_id TEXT');
        addCol7('money_accounts', 'updated_at', 'updated_at TEXT');

        addCol7('financial_transactions', 'category_id', 'category_id TEXT');
        addCol7('financial_transactions', 'payment_method', "payment_method TEXT NOT NULL DEFAULT ''");
        addCol7('financial_transactions', 'payment_method_id', 'payment_method_id TEXT');
        addCol7('financial_transactions', 'currency', "currency TEXT NOT NULL DEFAULT 'INR'");
        addCol7('financial_transactions', 'converted_amount_paise', 'converted_amount_paise INTEGER');
        addCol7('financial_transactions', 'exchange_rate', 'exchange_rate TEXT');
        addCol7('financial_transactions', 'updated_at', 'updated_at TEXT');

        addCol7('habits', 'category', "category TEXT NOT NULL DEFAULT 'Personal'");
        addCol7('habits', 'category_id', 'category_id TEXT');
        addCol7('habits', 'updated_at', 'updated_at TEXT');
        addCol7('habits', 'deleted_at', 'deleted_at TEXT');
        addCol7('habits', 'delete_batch_id', 'delete_batch_id TEXT');

        addCol7('projects', 'category_id', 'category_id TEXT');
        addCol7('projects', 'updated_at', 'updated_at TEXT');
        addCol7('learning_items', 'category_id', 'category_id TEXT');
        addCol7('learning_items', 'updated_at', 'updated_at TEXT');
        addCol7('resources', 'category_id', 'category_id TEXT');
        addCol7('resources', 'updated_at', 'updated_at TEXT');
        addCol7('inventory_items', 'category_id', 'category_id TEXT');
        addCol7('inventory_items', 'updated_at', 'updated_at TEXT');
        addCol7('subscriptions', 'category_id', 'category_id TEXT');
        addCol7('subscriptions', 'updated_at', 'updated_at TEXT');
        addCol7('subscriptions', 'delete_batch_id', 'delete_batch_id TEXT');
        addCol7('planner_activities', 'category_id', 'category_id TEXT');
        addCol7('planner_activities', 'updated_at', 'updated_at TEXT');

        addCol7('note_folders', 'archived', 'archived INTEGER NOT NULL DEFAULT 0');
        addCol7('note_folders', 'updated_at', 'updated_at TEXT');
        addCol7('loans', 'updated_at', 'updated_at TEXT');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_money_accounts_deleted ON money_accounts(deleted_at);
          CREATE INDEX IF NOT EXISTS idx_habits_deleted ON habits(deleted_at);
          CREATE INDEX IF NOT EXISTS idx_subscriptions_batch ON subscriptions(delete_batch_id);
          CREATE INDEX IF NOT EXISTS idx_tx_account_links ON financial_transactions(account_id, to_account_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_tx_category_id ON financial_transactions(category_id);
        `);

        // Seed initial default categories before migrating custom categories so default specs claim their canonical IDs
        this.seedDefaultCategoriesOnce();

        // Migrate legacy custom_categories rows (other-skills & resources)
        const ts = nowIso();
        const legacyCustom = this.db
          .prepare('SELECT id, module, name, sort_order, created_at FROM custom_categories')
          .all() as Array<{ id: string; module: string; name: string; sort_order: number; created_at: string }>;
        for (const row of legacyCustom) {
          const scope = row.module === 'resources' ? 'resources' : 'other-skills';
          const trimmed = row.name.trim();
          if (!trimmed) continue;
          const existing = this.db
            .prepare('SELECT id FROM categories WHERE scope = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
            .get(scope, trimmed) as { id: string } | undefined;
          if (!existing) {
            this.db
              .prepare(
                `INSERT INTO categories (
                  id, scope, name, internal_key, is_default, is_system_locked, system_reason,
                  archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
                ) VALUES (?, ?, ?, NULL, 0, 0, NULL, 0, ?, '', '', ?, ?, NULL, NULL)`
              )
              .run(row.id, scope, trimmed, row.sort_order ?? 100, row.created_at || ts, row.created_at || ts);
          }
        }

        // Preserve any non-default category labels already in user tables as custom categories
        const ensureCustomCategory = (scope: string, rawName: string | null | undefined): string | null => {
          const name = (rawName || '').trim();
          if (!name) return null;
          const existing = this.db
            .prepare('SELECT id FROM categories WHERE scope = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
            .get(scope, name) as { id: string } | undefined;
          if (existing) return existing.id;
          const id = newId();
          const maxSort = (
            this.db
              .prepare(
                "SELECT COALESCE(MAX(sort_order), 0) as m FROM categories WHERE scope = ? AND COALESCE(internal_key, '') != 'uncategorized'"
              )
              .get(scope) as { m: number }
          ).m;
          this.db
            .prepare(
              `INSERT INTO categories (
                id, scope, name, internal_key, is_default, is_system_locked, system_reason,
                archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
              ) VALUES (?, ?, ?, NULL, 0, 0, NULL, 0, ?, '', '', ?, ?, NULL, NULL)`
            )
            .run(id, scope, name, maxSort + 10, ts, ts);
          return id;
        };

        // Backfill category_id & updated_at across existing tables
        const txRows = this.db
          .prepare('SELECT id, tx_type, category, account_id, payment_method, created_at, updated_at FROM financial_transactions')
          .all() as Array<{
          id: string;
          tx_type: string;
          category: string;
          account_id: string | null;
          payment_method: string;
          created_at: string;
          updated_at: string | null;
        }>;
        for (const tx of txRows) {
          let catId: string | null = null;
          if (tx.tx_type === 'expense') {
            catId = ensureCustomCategory('expense', tx.category);
          } else if (tx.tx_type === 'income') {
            catId = ensureCustomCategory('income', tx.category);
          }
          const pmId = tx.payment_method ? ensureCustomCategory('payment_method', tx.payment_method) : null;
          let acctCurrency = 'INR';
          if (tx.account_id) {
            const acct = this.db
              .prepare('SELECT currency FROM money_accounts WHERE id = ?')
              .get(tx.account_id) as { currency?: string } | undefined;
            if (acct?.currency) acctCurrency = acct.currency;
          }
          this.db
            .prepare(
              `UPDATE financial_transactions
               SET category_id = COALESCE(category_id, ?),
                   payment_method_id = COALESCE(payment_method_id, ?),
                   currency = COALESCE(NULLIF(currency, ''), ?),
                   updated_at = COALESCE(updated_at, created_at, ?)
               WHERE id = ?`
            )
            .run(catId, pmId, acctCurrency, ts, tx.id);
        }

        const backfillTable = (table: string, scope: string) => {
          const rows = this.db
            .prepare(`SELECT id, category, created_at FROM ${table}`)
            .all() as Array<{ id: string; category: string; created_at: string }>;
          for (const r of rows) {
            const catId = ensureCustomCategory(scope, r.category);
            this.db
              .prepare(
                `UPDATE ${table}
                 SET category_id = COALESCE(category_id, ?),
                     updated_at = COALESCE(updated_at, created_at, ?)
                 WHERE id = ?`
              )
              .run(catId, ts, r.id);
          }
        };

        backfillTable('projects', 'project');
        backfillTable('learning_items', 'other-skills');
        backfillTable('resources', 'resources');
        backfillTable('inventory_items', 'inventory');
        backfillTable('subscriptions', 'expense');
        backfillTable('habits', 'habit');
        backfillTable('planner_activities', 'learning');

        this.db.exec(`
          UPDATE money_accounts SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL;
          UPDATE note_folders SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL;
          UPDATE loans SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL;
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(7, '007_categories_accounts_transactions_management', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    // Defensive check for databases migrated to v7 before subscriptions.delete_batch_id was added
    const subCols = new Set(
      (this.db.prepare('PRAGMA table_info(subscriptions)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!subCols.has('delete_batch_id')) {
      this.db.exec('ALTER TABLE subscriptions ADD COLUMN delete_batch_id TEXT;');
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_subscriptions_batch ON subscriptions(delete_batch_id);');
    }

    if (!applied.has(8)) {
      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS mcp_server_config (
            id TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 0,
            http_enabled INTEGER NOT NULL DEFAULT 0,
            http_host TEXT NOT NULL DEFAULT '127.0.0.1',
            http_port INTEGER NOT NULL DEFAULT 3000,
            session_ttl_minutes INTEGER NOT NULL DEFAULT 60,
            max_payload_bytes INTEGER NOT NULL DEFAULT 262144,
            rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
            audit_retention_days INTEGER NOT NULL DEFAULT 90,
            started_at TEXT,
            last_error TEXT,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS mcp_clients (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            client_type TEXT NOT NULL DEFAULT 'custom',
            token_hash TEXT NOT NULL,
            token_salt TEXT NOT NULL,
            token_prefix TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            preset TEXT NOT NULL DEFAULT 'no_access',
            permissions_json TEXT NOT NULL,
            scopes_json TEXT NOT NULL DEFAULT '{}',
            financial_opt_in INTEGER NOT NULL DEFAULT 0,
            last_used_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            revoked_at TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_mcp_clients_status ON mcp_clients(status);

          CREATE TABLE IF NOT EXISTS mcp_sessions (
            id TEXT PRIMARY KEY,
            client_id TEXT NOT NULL,
            transport TEXT NOT NULL,
            remote_info TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            FOREIGN KEY (client_id) REFERENCES mcp_clients(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_mcp_sessions_client ON mcp_sessions(client_id, revoked_at);
          CREATE INDEX IF NOT EXISTS idx_mcp_sessions_expires ON mcp_sessions(expires_at);

          CREATE TABLE IF NOT EXISTS mcp_pending_approvals (
            id TEXT PRIMARY KEY,
            client_id TEXT NOT NULL,
            session_id TEXT,
            tool_name TEXT NOT NULL,
            module TEXT NOT NULL,
            operation TEXT NOT NULL,
            summary TEXT NOT NULL,
            canonical_args_json TEXT NOT NULL,
            args_hash TEXT NOT NULL,
            preview_json TEXT NOT NULL,
            expected_versions_json TEXT NOT NULL,
            nonce TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            resolved_at TEXT,
            result_json TEXT,
            error_message TEXT,
            FOREIGN KEY (client_id) REFERENCES mcp_clients(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_mcp_approvals_status ON mcp_pending_approvals(status, created_at);
          CREATE INDEX IF NOT EXISTS idx_mcp_approvals_client ON mcp_pending_approvals(client_id, status);
        `);

        const addCol8 = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        addCol8('ai_audit_logs', 'request_id', "request_id TEXT NOT NULL DEFAULT ''");
        addCol8('ai_audit_logs', 'client_id', 'client_id TEXT');
        addCol8('ai_audit_logs', 'tool_name', "tool_name TEXT NOT NULL DEFAULT ''");
        addCol8('ai_audit_logs', 'affected_ids_json', "affected_ids_json TEXT NOT NULL DEFAULT '[]'");
        addCol8('ai_audit_logs', 'approval_id', 'approval_id TEXT');
        addCol8('ai_audit_logs', 'approval_state', 'approval_state TEXT');
        addCol8('ai_audit_logs', 'error_category', 'error_category TEXT');
        addCol8('ai_audit_logs', 'transport', "transport TEXT NOT NULL DEFAULT 'http'");
        addCol8('ai_audit_logs', 'duration_ms', 'duration_ms INTEGER');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_ai_audit_created ON ai_audit_logs(created_at);
          CREATE INDEX IF NOT EXISTS idx_ai_audit_client ON ai_audit_logs(client_id, created_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(8, '008_mcp_integration', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(9)) {
      this.db.exec('BEGIN;');
      try {
        const addCol9 = (table: string, col: string, defSql: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${defSql};`);
          }
        };

        addCol9('managed_folders', 'favorite', 'favorite INTEGER NOT NULL DEFAULT 0');
        addCol9('managed_files', 'favorite', 'favorite INTEGER NOT NULL DEFAULT 0');
        addCol9('managed_files', 'tags_json', "tags_json TEXT NOT NULL DEFAULT '[]'");
        addCol9('change_history', 'redo_available', 'redo_available INTEGER NOT NULL DEFAULT 0');
        addCol9('change_history', 'operation_payload_json', 'operation_payload_json TEXT');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_managed_folders_owner ON managed_folders(owner_type, owner_id, category, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_managed_files_owner ON managed_files(owner_type, owner_id, category, deleted_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(9, '009_universal_file_mgmt_undo_redo', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(10)) {
      if (applied.has(1)) {
        try {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
          const snapPath = path.join(this.paths.backupsDir, 'pre-migration-010.sqlite');
          if (!fs.existsSync(snapPath) && fs.existsSync(this.paths.dbPath)) {
            fs.copyFileSync(this.paths.dbPath, snapPath);
          }
        } catch {
          // Best effort pre-migration backup
        }
      }

      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS study_sections (
            id TEXT PRIMARY KEY,
            internal_key TEXT,
            template_type TEXT NOT NULL DEFAULT 'blank',
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT 'layers',
            accent_color TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            delete_batch_id TEXT
          );

          CREATE UNIQUE INDEX IF NOT EXISTS idx_study_sections_name_active
            ON study_sections(LOWER(name)) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_study_sections_sort
            ON study_sections(sort_order, name);
          CREATE INDEX IF NOT EXISTS idx_study_sections_batch
            ON study_sections(delete_batch_id);

          CREATE TABLE IF NOT EXISTS study_groups (
            id TEXT PRIMARY KEY,
            section_id TEXT NOT NULL,
            group_key TEXT,
            semester_number INTEGER,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            delete_batch_id TEXT
          );

          CREATE UNIQUE INDEX IF NOT EXISTS idx_study_groups_name_active
            ON study_groups(section_id, LOWER(name)) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_study_groups_section_sort
            ON study_groups(section_id, sort_order, name);
          CREATE INDEX IF NOT EXISTS idx_study_groups_batch
            ON study_groups(delete_batch_id);

          CREATE TABLE IF NOT EXISTS study_material_categories (
            id TEXT PRIMARY KEY,
            owner_type TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            internal_key TEXT,
            name TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            delete_batch_id TEXT
          );

          CREATE UNIQUE INDEX IF NOT EXISTS idx_study_mat_cats_owner_active
            ON study_material_categories(owner_type, owner_id, LOWER(name)) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_study_mat_cats_owner_sort
            ON study_material_categories(owner_type, owner_id, sort_order, name);
          CREATE INDEX IF NOT EXISTS idx_study_mat_cats_batch
            ON study_material_categories(delete_batch_id);

          CREATE TABLE IF NOT EXISTS study_seed_registry (
            seed_key TEXT PRIMARY KEY,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            seeded_at TEXT NOT NULL
          );
        `);

        const addCol10 = (table: string, col: string, defSql: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${defSql};`);
          }
        };

        addCol10('academic_subjects', 'section_id', 'section_id TEXT');
        addCol10('academic_subjects', 'group_id', 'group_id TEXT');
        addCol10('academic_subjects', 'description', "description TEXT NOT NULL DEFAULT ''");
        addCol10('academic_subjects', 'updated_at', 'updated_at TEXT');

        addCol10('academic_units', 'parent_unit_id', 'parent_unit_id TEXT');
        addCol10('academic_units', 'deleted_at', 'deleted_at TEXT');
        addCol10('academic_units', 'delete_batch_id', 'delete_batch_id TEXT');
        addCol10('academic_units', 'updated_at', 'updated_at TEXT');

        addCol10('learning_items', 'group_id', 'group_id TEXT');

        addCol10('managed_folders', 'material_category_id', 'material_category_id TEXT');
        addCol10('managed_files', 'material_category_id', 'material_category_id TEXT');

        addCol10('study_sessions', 'section_id', 'section_id TEXT');
        addCol10('revision_plans', 'section_id', 'section_id TEXT');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_acad_subj_section ON academic_subjects(section_id, group_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_acad_units_subj ON academic_units(subject_id, parent_unit_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_managed_folders_matcat ON managed_folders(material_category_id);
          CREATE INDEX IF NOT EXISTS idx_managed_files_matcat ON managed_files(material_category_id);
        `);

        this.seedStudyHubDefaultsOnce();

        const ts = nowIso();
        // Backfill existing academic subjects into sec-semester / sec-gate and sem-group-1..8
        const existingSubjects = this.db
          .prepare('SELECT id, scope, semester_number, section_id, group_id, created_at FROM academic_subjects')
          .all() as Array<{
          id: string;
          scope: string;
          semester_number: number | null;
          section_id: string | null;
          group_id: string | null;
          created_at: string;
        }>;

        for (const subj of existingSubjects) {
          const isGate = subj.scope === 'gate';
          const targetSecId = subj.section_id || (isGate ? 'sec-gate' : 'sec-semester');
          let targetGroupId = subj.group_id;
          if (!isGate && !targetGroupId) {
            const semNum = subj.semester_number ?? 1;
            const grpId = `sem-group-${semNum}`;
            const existingGrp = this.db.prepare('SELECT id FROM study_groups WHERE id = ?').get(grpId) as
              | { id: string }
              | undefined;
            if (!existingGrp) {
              this.db
                .prepare(
                  `INSERT INTO study_groups (id, section_id, group_key, semester_number, name, description, sort_order, archived, is_default, created_at, updated_at, deleted_at)
                   VALUES (?, 'sec-semester', ?, ?, ?, '', ?, 0, 0, ?, ?, NULL)`
                )
                .run(grpId, `semester-${semNum}`, semNum, `Semester ${semNum}`, semNum * 10, ts, ts);
            }
            targetGroupId = grpId;
          }
          this.db
            .prepare(
              'UPDATE academic_subjects SET section_id = COALESCE(section_id, ?), group_id = COALESCE(group_id, ?), updated_at = COALESCE(updated_at, created_at, ?) WHERE id = ?'
            )
            .run(targetSecId, targetGroupId, ts, subj.id);
        }

        // Backfill section_id on study_sessions & revision_plans for canonical tracks
        this.db.exec(`
          UPDATE study_sessions SET section_id = 'sec-semester' WHERE section_id IS NULL AND scope = 'semester';
          UPDATE study_sessions SET section_id = 'sec-gate' WHERE section_id IS NULL AND scope = 'gate';
          UPDATE study_sessions SET section_id = 'sec-others' WHERE section_id IS NULL AND scope = 'others';
          UPDATE revision_plans SET section_id = 'sec-semester' WHERE section_id IS NULL AND scope = 'semester';
          UPDATE revision_plans SET section_id = 'sec-gate' WHERE section_id IS NULL AND scope = 'gate';
          UPDATE revision_plans SET section_id = 'sec-others' WHERE section_id IS NULL AND scope = 'others';
        `);

        // Backfill stable material category records for existing Study Hub workspaces & existing managed files/folders
        const ensureMatCat = (ownerType: string, ownerId: string, name: string, internalKey: string | null, sortOrder: number, isDefault: boolean) => {
          const existing = this.db
            .prepare('SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
            .get(ownerType, ownerId, name) as { id: string } | undefined;
          if (existing) return existing.id;
          const id = newId();
          this.db
            .prepare(
              `INSERT INTO study_material_categories (id, owner_type, owner_id, internal_key, name, sort_order, archived, is_default, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`
            )
            .run(id, ownerType, ownerId, internalKey, name, sortOrder, isDefault ? 1 : 0, ts, ts);
          return id;
        };

        const semCats = ['Notes', 'Textbooks', 'PYQs', 'Question Bank'];
        const gateCats = ['Notes', 'PYQs', 'Question Bank', 'GATE Books', 'Formulae', 'My Notes'];
        const courseCats = ['Notes', 'Textbooks', 'Question Bank', 'Formulae', 'My Notes', 'Course Materials'];

        for (const subj of existingSubjects) {
          if (subj.scope === 'gate') {
            ensureMatCat('gate_subject', subj.id, 'GATE Books', 'gate-books', 10, true);
          } else {
            semCats.forEach((c, idx) => ensureMatCat('semester_subject', subj.id, c, c.toLowerCase().replace(/[^a-z0-9]+/g, '-'), (idx + 1) * 10, true));
          }
        }

        const existingUnits = this.db
          .prepare(
            `SELECT u.id, s.scope FROM academic_units u JOIN academic_subjects s ON s.id = u.subject_id`
          )
          .all() as Array<{ id: string; scope: string }>;
        for (const u of existingUnits) {
          if (u.scope === 'gate') {
            gateCats.forEach((c, idx) => ensureMatCat('gate_topic', u.id, c, c.toLowerCase().replace(/[^a-z0-9]+/g, '-'), (idx + 1) * 10, true));
          }
        }

        const existingLearn = this.db
          .prepare('SELECT id FROM learning_items')
          .all() as Array<{ id: string }>;
        for (const l of existingLearn) {
          courseCats.forEach((c, idx) => ensureMatCat('learning_item', l.id, c, c.toLowerCase().replace(/[^a-z0-9]+/g, '-'), (idx + 1) * 10, true));
        }

        // Preserve any additional category strings already present in managed_files / managed_folders
        const studyOwnerTypes = new Set(['semester_subject', 'gate_subject', 'gate_topic', 'learning_item', 'study_section', 'study_subject', 'study_unit']);
        const fileCatPairs = this.db
          .prepare(
            `SELECT DISTINCT owner_type as ownerType, owner_id as ownerId, category FROM managed_files
             UNION
             SELECT DISTINCT owner_type as ownerType, owner_id as ownerId, category FROM managed_folders`
          )
          .all() as Array<{ ownerType: string; ownerId: string; category: string }>;
        for (const pair of fileCatPairs) {
          if (!studyOwnerTypes.has(pair.ownerType) || !pair.category.trim()) continue;
          const catId = ensureMatCat(pair.ownerType, pair.ownerId, pair.category.trim(), null, 200, false);
          this.db
            .prepare(
              'UPDATE managed_files SET material_category_id = COALESCE(material_category_id, ?) WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)'
            )
            .run(catId, pair.ownerType, pair.ownerId, pair.category.trim());
          this.db
            .prepare(
              'UPDATE managed_folders SET material_category_id = COALESCE(material_category_id, ?) WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)'
            )
            .run(catId, pair.ownerType, pair.ownerId, pair.category.trim());
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(10, '010_customizable_study_hub', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(11)) {
      // Safety invariant: before migrating an existing user workspace, create and verify a complete recovery backup.
      if (applied.size > 0) {
        this.createPreMigrationBackup(11);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol11 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        addCol11('quick_access', 'target_key', 'TEXT');
        addCol11('quick_access', 'dest_type', "TEXT NOT NULL DEFAULT 'module'");
        addCol11('quick_access', 'entity_id', 'TEXT');
        addCol11('quick_access', 'params_json', "TEXT NOT NULL DEFAULT '{}'");
        addCol11('quick_access', 'parent_breadcrumb', "TEXT NOT NULL DEFAULT ''");
        addCol11('quick_access', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
        addCol11('quick_access', 'pin_order', 'INTEGER NOT NULL DEFAULT 0');
        addCol11('quick_access', 'hidden', 'INTEGER NOT NULL DEFAULT 0');
        addCol11('quick_access', 'created_at', 'TEXT');
        addCol11('quick_access', 'updated_at', 'TEXT');

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS quick_access_buckets (
            target_key TEXT NOT NULL,
            visit_date TEXT NOT NULL,
            visit_count INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (target_key, visit_date)
          );
          CREATE INDEX IF NOT EXISTS idx_quick_access_target_key ON quick_access(target_key);
          CREATE INDEX IF NOT EXISTS idx_quick_access_entity ON quick_access(entity_id);
          CREATE INDEX IF NOT EXISTS idx_quick_access_buckets_date ON quick_access_buckets(visit_date);
        `);

        // Migrate existing legacy quick_access rows in place without fabricating historical deep visits
        const legacyRows = this.db
          .prepare('SELECT route, label, module_id, visit_count, last_visited_at FROM quick_access')
          .all() as Array<{
          route: string;
          label: string;
          module_id: string;
          visit_count: number;
          last_visited_at: string;
        }>;

        const ts = nowIso();
        const usedTargetKeys = new Set<string>();

        for (const row of legacyRows) {
          const rawRoute = (row.route || '').trim();
          const mod = (row.module_id || '').trim();
          const lowerRoute = rawRoute.toLowerCase();

          // Scrub any accidental home or Safe Notes references
          if (
            !rawRoute ||
            mod === 'home' ||
            lowerRoute === 'home' ||
            lowerRoute.includes('safevault') ||
            lowerRoute.includes('safe_note') ||
            lowerRoute.includes('snote-')
          ) {
            this.db.prepare('DELETE FROM quick_access WHERE route = ?').run(row.route);
            continue;
          }

          let targetKey = `module:${mod || rawRoute}`;
          let destType = 'module';
          let entityId: string | null = null;
          let paramsJson = '{}';
          let parentBreadcrumb = '';

          if (rawRoute.startsWith('notes:') && rawRoute.length > 'notes:'.length) {
            const noteId = rawRoute.slice('notes:'.length);
            targetKey = `note:${noteId}`;
            destType = 'note';
            entityId = noteId;
            parentBreadcrumb = 'Notes';
          } else if (rawRoute.startsWith('projects:') && rawRoute.length > 'projects:'.length) {
            const parts = rawRoute.slice('projects:'.length).split(':');
            const projId = parts[0];
            const sec = parts[1] || 'plan';
            targetKey = `project:${projId}:${sec}`;
            destType = 'project_section';
            entityId = projId;
            paramsJson = JSON.stringify({ section: sec });
            parentBreadcrumb = 'Projects';
          } else if (rawRoute.startsWith('other-skills:') && rawRoute.length > 'other-skills:'.length) {
            const itemId = rawRoute.slice('other-skills:'.length);
            targetKey = `learning:${itemId}`;
            destType = 'learning_item';
            entityId = itemId;
            parentBreadcrumb = 'Other Skills';
          } else if (
            rawRoute.startsWith('module:') ||
            rawRoute.startsWith('folder:') ||
            rawRoute.startsWith('study_') ||
            rawRoute.startsWith('subject:') ||
            rawRoute.startsWith('unit:') ||
            rawRoute.startsWith('note:') ||
            rawRoute.startsWith('project:') ||
            rawRoute.startsWith('planner:') ||
            rawRoute.startsWith('revision:') ||
            rawRoute.startsWith('money:') ||
            rawRoute.startsWith('settings:')
          ) {
            targetKey = rawRoute;
          }

          if (usedTargetKeys.has(targetKey)) {
            // Merge duplicate legacy route counts safely
            this.db
              .prepare(
                `UPDATE quick_access
                 SET visit_count = visit_count + ?,
                     last_visited_at = CASE WHEN ? > last_visited_at THEN ? ELSE last_visited_at END,
                     updated_at = ?
                 WHERE route = ?`
              )
              .run(row.visit_count, row.last_visited_at, row.last_visited_at, ts, targetKey);
            this.db.prepare('DELETE FROM quick_access WHERE route = ?').run(row.route);
          } else {
            usedTargetKeys.add(targetKey);
            this.db
              .prepare(
                `UPDATE quick_access
                 SET route = ?,
                     target_key = ?,
                     dest_type = ?,
                     entity_id = ?,
                     params_json = ?,
                     parent_breadcrumb = ?,
                     created_at = COALESCE(created_at, ?),
                     updated_at = ?
                 WHERE route = ?`
              )
              .run(
                targetKey,
                targetKey,
                destType,
                entityId,
                paramsJson,
                parentBreadcrumb,
                row.last_visited_at || ts,
                ts,
                row.route
              );
          }

          // Seed rolling daily bucket with exact preserved legacy count on its recorded last_visited_at date
          const datePart = (row.last_visited_at || '').slice(0, 10);
          if (row.visit_count > 0 && /^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
            this.db
              .prepare(
                `INSERT INTO quick_access_buckets (target_key, visit_date, visit_count)
                 VALUES (?, ?, ?)
                 ON CONFLICT(target_key, visit_date) DO UPDATE SET
                   visit_count = quick_access_buckets.visit_count + excluded.visit_count`
              )
              .run(targetKey, datePart, row.visit_count);
          }
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(11, '011_intelligent_quick_access', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(12)) {
      // Safety invariant: before migrating an existing user workspace, create and verify a complete recovery backup.
      if (applied.size > 0) {
        this.createPreMigrationBackup(12);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol12 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        // Reminders additive columns
        addCol12('reminders', 'description', "TEXT NOT NULL DEFAULT ''");
        addCol12('reminders', 'category', "TEXT NOT NULL DEFAULT 'Personal'");
        addCol12('reminders', 'color', "TEXT NOT NULL DEFAULT ''");
        addCol12('reminders', 'priority', "TEXT NOT NULL DEFAULT 'normal'");
        addCol12('reminders', 'recurrence_config_json', 'TEXT');
        addCol12('reminders', 'repeat_end_type', "TEXT NOT NULL DEFAULT 'never'");
        addCol12('reminders', 'repeat_end_date', 'TEXT');
        addCol12('reminders', 'repeat_end_count', 'INTEGER');
        addCol12('reminders', 'notification_config_json', 'TEXT');
        addCol12('reminders', 'paused', 'INTEGER NOT NULL DEFAULT 0');
        addCol12('reminders', 'updated_at', 'TEXT');

        // Important Links additive columns
        addCol12('important_links', 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
        addCol12('important_links', 'icon_override', 'TEXT');
        addCol12('important_links', 'provider_hint', 'TEXT');

        // Reminder Occurrences table: per-occurrence state tracking
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS reminder_occurrences (
            reminder_id TEXT NOT NULL,
            occurrence_key TEXT NOT NULL,
            scheduled_date TEXT NOT NULL,
            scheduled_time TEXT NOT NULL,
            scheduled_at TEXT NOT NULL,
            effective_date TEXT NOT NULL,
            effective_time TEXT NOT NULL,
            effective_at TEXT NOT NULL,
            rescheduled_at TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled',
            snoozed_until TEXT,
            delivered_at TEXT,
            advance_delivered_at TEXT,
            completed_at TEXT,
            dismissed_at TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (reminder_id, occurrence_key),
            FOREIGN KEY (reminder_id) REFERENCES reminders(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_reminder_occ_status ON reminder_occurrences(status, scheduled_date);
          CREATE INDEX IF NOT EXISTS idx_reminder_occ_effective ON reminder_occurrences(effective_date, effective_time);
          CREATE INDEX IF NOT EXISTS idx_reminder_occ_rem ON reminder_occurrences(reminder_id);
          CREATE INDEX IF NOT EXISTS idx_important_links_sort ON important_links(sort_order);
        `);

        // Seed initial sort_order on important_links based on creation order
        const links = this.db
          .prepare('SELECT id, sort_order FROM important_links ORDER BY created_at ASC')
          .all() as Array<{ id: string; sort_order: number }>;
        let order = 10;
        for (const l of links) {
          if (!l.sort_order || l.sort_order === 0) {
            this.db.prepare('UPDATE important_links SET sort_order = ? WHERE id = ?').run(order, l.id);
            order += 10;
          }
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(12, '012_advanced_reminders_and_smart_links', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(13)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(13);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol13 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        // Reminder occurrences additive skipped_at column
        addCol13('reminder_occurrences', 'skipped_at', 'TEXT');

        // Recurring tasks additive columns on tasks
        addCol13('tasks', 'due_time', 'TEXT');
        addCol13('tasks', 'recurrence', "TEXT NOT NULL DEFAULT 'once'");
        addCol13('tasks', 'recurrence_config_json', 'TEXT');
        addCol13('tasks', 'repeat_end_type', "TEXT NOT NULL DEFAULT 'never'");
        addCol13('tasks', 'repeat_end_date', 'TEXT');
        addCol13('tasks', 'repeat_end_count', 'INTEGER');
        addCol13('tasks', 'paused', 'INTEGER NOT NULL DEFAULT 0');
        addCol13('tasks', 'target_duration_min', 'INTEGER');
        addCol13('tasks', 'category', "TEXT NOT NULL DEFAULT 'General'");
        addCol13('tasks', 'updated_at', 'TEXT');

        // Task occurrences table for independent per-occurrence tracking of recurring tasks
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS task_occurrences (
            task_id TEXT NOT NULL,
            occurrence_key TEXT NOT NULL,
            scheduled_date TEXT NOT NULL,
            scheduled_time TEXT NOT NULL,
            scheduled_at TEXT NOT NULL,
            effective_date TEXT NOT NULL,
            effective_time TEXT NOT NULL,
            effective_at TEXT NOT NULL,
            rescheduled_at TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled',
            snoozed_until TEXT,
            completed_at TEXT,
            skipped_at TEXT,
            dismissed_at TEXT,
            actual_duration_min INTEGER,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (task_id, occurrence_key),
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_task_occ_status ON task_occurrences(status, scheduled_date);
          CREATE INDEX IF NOT EXISTS idx_task_occ_effective ON task_occurrences(effective_date, effective_time);
          CREATE INDEX IF NOT EXISTS idx_task_occ_task ON task_occurrences(task_id);
          CREATE INDEX IF NOT EXISTS idx_tasks_recurrence ON tasks(recurrence, deleted_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(13, '013_recurring_tasks_and_series_occurrences', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(14)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(14);
      }

      const hasRemCol = (col: string) =>
        (this.db.prepare('PRAGMA table_info(reminders)').all() as Array<{ name: string }>).some((c) => c.name === col);
      const hasRemOccCol = (col: string) =>
        (this.db.prepare('PRAGMA table_info(reminder_occurrences)').all() as Array<{ name: string }>).some(
          (c) => c.name === col
        );

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        if (!hasRemCol('linked_task_id')) {
          this.db.exec(`ALTER TABLE reminders ADD COLUMN linked_task_id TEXT;`);
        }
        if (!hasRemOccCol('delivery_error')) {
          this.db.exec(`ALTER TABLE reminder_occurrences ADD COLUMN delivery_error TEXT;`);
        }
        if (!hasRemOccCol('snoozed_at')) {
          this.db.exec(`ALTER TABLE reminder_occurrences ADD COLUMN snoozed_at TEXT;`);
        }

        // Preserve ONLY explicit pre-existing task links; ordinary reminders remain strictly notification-only
        this.db.exec(`
          UPDATE reminders
          SET linked_task_id = source_id
          WHERE linked_task_id IS NULL
            AND source_type = 'task'
            AND source_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = reminders.source_id AND t.deleted_at IS NULL);

          CREATE INDEX IF NOT EXISTS idx_reminders_linked_task ON reminders(linked_task_id, deleted_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(14, '014_separate_reminders_from_tasks', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(15)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(15);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS file_reading_progress (
            file_id TEXT PRIMARY KEY,
            last_page INTEGER,
            total_pages INTEGER,
            last_slide INTEGER,
            total_slides INTEGER,
            last_sheet TEXT,
            scroll_offset REAL NOT NULL DEFAULT 0,
            zoom REAL NOT NULL DEFAULT 1,
            reading_theme TEXT NOT NULL DEFAULT 'system',
            layout_mode TEXT NOT NULL DEFAULT 'continuous',
            font_size INTEGER NOT NULL DEFAULT 15,
            last_opened_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (file_id) REFERENCES managed_files(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_file_reading_progress_opened
            ON file_reading_progress(last_opened_at DESC);

          CREATE TABLE IF NOT EXISTS file_bookmarks (
            id TEXT PRIMARY KEY,
            file_id TEXT NOT NULL,
            label TEXT NOT NULL,
            page_number INTEGER,
            slide_number INTEGER,
            sheet_name TEXT,
            row_number INTEGER,
            scroll_offset REAL,
            excerpt TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (file_id) REFERENCES managed_files(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_file_bookmarks_file
            ON file_bookmarks(file_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS upload_sessions (
            id TEXT PRIMARY KEY,
            owner_type TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            category TEXT NOT NULL,
            folder_id TEXT,
            relative_path TEXT,
            display_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            total_bytes INTEGER NOT NULL,
            received_bytes INTEGER NOT NULL DEFAULT 0,
            chunk_size INTEGER NOT NULL,
            staging_path TEXT NOT NULL,
            conflict_policy TEXT NOT NULL DEFAULT 'keep_both',
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_upload_sessions_status
            ON upload_sessions(status, updated_at);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(15, '015_universal_reader_progress_and_uploads', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(16)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(16);
      }

      const addCol16 = (table: string, col: string, def: string) => {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === col)) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
        }
      };

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        // Advanced Tasks additive columns
        addCol16('tasks', 'start_date', 'TEXT');
        addCol16('tasks', 'start_time', 'TEXT');
        addCol16('tasks', 'all_day', 'INTEGER NOT NULL DEFAULT 0');
        addCol16('tasks', 'status', "TEXT NOT NULL DEFAULT 'not_started'");
        addCol16('tasks', 'category_id', 'TEXT');
        addCol16('tasks', 'subcategory', "TEXT NOT NULL DEFAULT ''");
        addCol16('tasks', 'notes', "TEXT NOT NULL DEFAULT ''");
        addCol16('tasks', 'important_links_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol16('tasks', 'related_subject_id', 'TEXT');
        addCol16('tasks', 'related_project_id', 'TEXT');
        addCol16('tasks', 'related_event_id', 'TEXT');
        addCol16('tasks', 'auto_complete_on_subtasks', 'INTEGER NOT NULL DEFAULT 0');

        // Backfill status cleanly for existing completed tasks
        this.db.exec(`
          UPDATE tasks
          SET status = 'completed'
          WHERE completed = 1 AND (status IS NULL OR status = 'not_started');
        `);

        // Advanced Event Calendar additive columns
        addCol16('calendar_events', 'end_date', 'TEXT');
        addCol16('calendar_events', 'multi_day', 'INTEGER NOT NULL DEFAULT 0');
        addCol16('calendar_events', 'category', "TEXT NOT NULL DEFAULT 'Other'");
        addCol16('calendar_events', 'category_id', 'TEXT');
        addCol16('calendar_events', 'color', "TEXT NOT NULL DEFAULT ''");
        addCol16('calendar_events', 'location', "TEXT NOT NULL DEFAULT ''");
        addCol16('calendar_events', 'notes', "TEXT NOT NULL DEFAULT ''");
        addCol16('calendar_events', 'related_project_id', 'TEXT');
        addCol16('calendar_events', 'related_subject_id', 'TEXT');
        addCol16('calendar_events', 'recurrence', "TEXT NOT NULL DEFAULT 'once'");
        addCol16('calendar_events', 'recurrence_config_json', 'TEXT');
        addCol16('calendar_events', 'repeat_end_type', "TEXT NOT NULL DEFAULT 'never'");
        addCol16('calendar_events', 'repeat_end_date', 'TEXT');
        addCol16('calendar_events', 'repeat_end_count', 'INTEGER');
        addCol16('calendar_events', 'ics_uid', 'TEXT');
        addCol16('calendar_events', 'updated_at', 'TEXT');

        // Task subtasks table
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS task_subtasks (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            completed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT,
            due_date TEXT,
            priority TEXT NOT NULL DEFAULT 'medium',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_task_subtasks_task
            ON task_subtasks(task_id, sort_order ASC);

          -- Per-occurrence overrides / cancellations for recurring calendar events
          CREATE TABLE IF NOT EXISTS event_occurrences (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL,
            occurrence_key TEXT NOT NULL,
            scheduled_date TEXT NOT NULL,
            effective_date TEXT NOT NULL,
            effective_end_date TEXT,
            effective_start_time TEXT,
            effective_end_time TEXT,
            override_name TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled',
            updated_at TEXT NOT NULL,
            UNIQUE(event_id, occurrence_key),
            FOREIGN KEY (event_id) REFERENCES calendar_events(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_event_occurrences_event
            ON event_occurrences(event_id, effective_date);

          -- Saved search/filter presets for Task Manager & Event Calendar
          CREATE TABLE IF NOT EXISTS saved_planning_filters (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            scope TEXT NOT NULL,
            filter_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_saved_planning_filters_scope
            ON saved_planning_filters(scope, created_at DESC);

          CREATE INDEX IF NOT EXISTS idx_tasks_status_due
            ON tasks(status, due_date, deleted_at);

          CREATE INDEX IF NOT EXISTS idx_events_date_end
            ON calendar_events(date, end_date, deleted_at);

          CREATE INDEX IF NOT EXISTS idx_events_ics_uid
            ON calendar_events(ics_uid);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(16, '016_advanced_tasks_and_event_calendar', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(17)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(17);
      }

      const addCol17 = (table: string, col: string, def: string) => {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === col)) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
        }
      };

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        // 1. Two-level Category -> Subcategory hierarchy
        addCol17('categories', 'parent_id', 'TEXT');
        this.db.exec(`
          DROP INDEX IF EXISTS idx_categories_scope_name_active;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_scope_parent_name_active
            ON categories(scope, COALESCE(parent_id, ''), LOWER(name)) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_categories_parent
            ON categories(scope, parent_id) WHERE deleted_at IS NULL;
        `);

        // 2. Advanced Money Manager fields (title, multiline description preserved, subcategory, expense_nature, tags)
        addCol17('financial_transactions', 'title', "TEXT NOT NULL DEFAULT ''");
        addCol17('financial_transactions', 'subcategory', "TEXT NOT NULL DEFAULT ''");
        addCol17('financial_transactions', 'subcategory_id', 'TEXT');
        addCol17('financial_transactions', 'expense_nature', "TEXT NOT NULL DEFAULT ''");
        addCol17('financial_transactions', 'tags_json', "TEXT NOT NULL DEFAULT '[]'");

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_tx_date_type
            ON financial_transactions(date, tx_type) WHERE deleted_at IS NULL;
          CREATE INDEX IF NOT EXISTS idx_tx_subcategory_id
            ON financial_transactions(subcategory_id) WHERE deleted_at IS NULL;
        `);

        // 3. Local-first SQLite FTS5 Advanced Global Search Index & History/Presets
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS search_documents (
            doc_id TEXT PRIMARY KEY,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            module TEXT NOT NULL,
            route TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            subtitle TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '',
            tags TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT '',
            subcategory TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT '',
            priority TEXT NOT NULL DEFAULT '',
            subject_name TEXT NOT NULL DEFAULT '',
            project_name TEXT NOT NULL DEFAULT '',
            folder_name TEXT NOT NULL DEFAULT '',
            due_date TEXT,
            created_at TEXT,
            updated_at TEXT,
            size_bytes INTEGER,
            amount_paise INTEGER,
            deep_link_json TEXT NOT NULL DEFAULT '{}',
            content_hash TEXT NOT NULL DEFAULT '',
            indexed_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_search_docs_entity
            ON search_documents(entity_type, entity_id);
          CREATE INDEX IF NOT EXISTS idx_search_docs_module
            ON search_documents(module);
          CREATE INDEX IF NOT EXISTS idx_search_docs_updated
            ON search_documents(updated_at DESC);

          CREATE VIRTUAL TABLE IF NOT EXISTS search_documents_fts USING fts5(
            doc_id UNINDEXED,
            title,
            subtitle,
            body,
            tags,
            category,
            subcategory,
            subject_name,
            project_name,
            folder_name,
            tokenize='unicode61 remove_diacritics 2'
          );

          CREATE TABLE IF NOT EXISTS search_index_meta (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS search_history (
            id TEXT PRIMARY KEY,
            query TEXT NOT NULL,
            normalized_query TEXT NOT NULL UNIQUE,
            result_count INTEGER NOT NULL DEFAULT 0,
            use_count INTEGER NOT NULL DEFAULT 1,
            last_used_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_search_history_recent
            ON search_history(last_used_at DESC);

          CREATE TABLE IF NOT EXISTS saved_search_presets (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            query TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);

        // Seed default subcategories introduced in v17 (top-level categories already seeded remain untouched)
        this.seedDefaultCategoriesOnce();

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(17, '017_finance_hierarchy_and_search_fts5', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(18)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(18);
      }

      const addCol18 = (table: string, col: string, def: string) => {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === col)) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
        }
      };

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        addCol18('projects', 'domains_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol18('projects', 'subcategory_ids_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol18('projects', 'tags_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol18('projects', 'tools_used_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol18('projects', 'ai_methods_json', "TEXT NOT NULL DEFAULT '[]'");
        addCol18('projects', 'progress_mode', "TEXT NOT NULL DEFAULT 'manual'");
        addCol18('projects', 'manual_progress', 'INTEGER NOT NULL DEFAULT 0');
        addCol18('projects', 'estimated_budget_paise', 'INTEGER NOT NULL DEFAULT 0');
        addCol18('projects', 'overview_json', "TEXT NOT NULL DEFAULT '{}'");
        addCol18('projects', 'domain_specs_json', "TEXT NOT NULL DEFAULT '{}'");
        addCol18('projects', 'section_config_json', "TEXT NOT NULL DEFAULT '{}'");
        addCol18('projects', 'last_activity_at', 'TEXT');
        addCol18('projects', 'archived', 'INTEGER NOT NULL DEFAULT 0');

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS project_domains (
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            domain_id TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            PRIMARY KEY (project_id, domain_id)
          );

          CREATE TABLE IF NOT EXISTS project_subcategories (
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            category_id TEXT NOT NULL,
            subcategory_name TEXT NOT NULL,
            domain_id TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            PRIMARY KEY (project_id, category_id, subcategory_name)
          );

          CREATE TABLE IF NOT EXISTS project_journal_entries (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            entry_date TEXT NOT NULL,
            entry_time TEXT NOT NULL DEFAULT '09:00',
            title TEXT NOT NULL DEFAULT '',
            content_markdown TEXT NOT NULL DEFAULT '',
            entry_type TEXT NOT NULL DEFAULT 'Work Session',
            duration_minutes INTEGER,
            tags_json TEXT NOT NULL DEFAULT '[]',
            prompts_json TEXT NOT NULL DEFAULT '{}',
            linked_milestone_ids_json TEXT NOT NULL DEFAULT '[]',
            linked_entity_refs_json TEXT NOT NULL DEFAULT '[]',
            attachment_file_ids_json TEXT NOT NULL DEFAULT '[]',
            revision_count INTEGER NOT NULL DEFAULT 1,
            legacy_log_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_proj_journal_date
            ON project_journal_entries(project_id, entry_date DESC, entry_time DESC) WHERE deleted_at IS NULL;

          CREATE TABLE IF NOT EXISTS project_resource_links (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            domain TEXT NOT NULL DEFAULT 'general',
            resource_type TEXT NOT NULL DEFAULT 'component',
            name TEXT NOT NULL,
            inventory_item_id TEXT,
            resource_id TEXT,
            required_qty REAL NOT NULL DEFAULT 1,
            unit TEXT NOT NULL DEFAULT 'pcs',
            allocation_status TEXT NOT NULL DEFAULT 'planned',
            stock_committed INTEGER NOT NULL DEFAULT 0,
            estimated_unit_cost_paise INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            legacy_tool_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_resource_links_project
            ON project_resource_links(project_id);

          CREATE TABLE IF NOT EXISTS project_experiments (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            domain TEXT NOT NULL,
            title TEXT NOT NULL,
            hypothesis TEXT NOT NULL DEFAULT '',
            revision_label TEXT NOT NULL DEFAULT '',
            seed_value TEXT NOT NULL DEFAULT '',
            config_json TEXT NOT NULL DEFAULT '{}',
            metrics_json TEXT NOT NULL DEFAULT '{}',
            status TEXT NOT NULL DEFAULT 'planned',
            outcome_summary TEXT NOT NULL DEFAULT '',
            linked_file_ids_json TEXT NOT NULL DEFAULT '[]',
            linked_journal_id TEXT,
            run_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_experiments_project
            ON project_experiments(project_id, domain);

          CREATE TABLE IF NOT EXISTS project_test_results (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            domain TEXT NOT NULL,
            test_type TEXT NOT NULL DEFAULT 'manual',
            name TEXT NOT NULL,
            condition_label TEXT NOT NULL DEFAULT '',
            expected_value TEXT NOT NULL DEFAULT '',
            theoretical_value TEXT NOT NULL DEFAULT '',
            simulated_value TEXT NOT NULL DEFAULT '',
            measured_value TEXT NOT NULL DEFAULT '',
            unit TEXT NOT NULL DEFAULT '',
            instrument TEXT NOT NULL DEFAULT '',
            uncertainty TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            prototype_revision TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            tested_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_tests_project
            ON project_test_results(project_id, domain);

          CREATE TABLE IF NOT EXISTS project_versions (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            version_tag TEXT NOT NULL,
            domain TEXT NOT NULL DEFAULT 'software',
            title TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            commit_ref TEXT NOT NULL DEFAULT '',
            artifact_file_ids_json TEXT NOT NULL DEFAULT '[]',
            released_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_versions_project
            ON project_versions(project_id, released_at DESC);

          CREATE TABLE IF NOT EXISTS project_report_sections (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            section_key TEXT NOT NULL,
            title TEXT NOT NULL,
            narrative_markdown TEXT NOT NULL DEFAULT '',
            included INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, section_key)
          );

          CREATE TABLE IF NOT EXISTS project_report_snapshots (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            mode TEXT NOT NULL DEFAULT 'detailed',
            included_sections_json TEXT NOT NULL DEFAULT '[]',
            markdown_content TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_report_snapshots
            ON project_report_snapshots(project_id, created_at DESC);

          CREATE TABLE IF NOT EXISTS project_activity_events (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            event_type TEXT NOT NULL,
            summary TEXT NOT NULL,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_proj_activity_events
            ON project_activity_events(project_id, created_at DESC);
        `);

        // Idempotent backfill of existing projects into adaptive structures without altering legacy columns
        const existingProjects = this.db
          .prepare('SELECT id, category, logs_json, tool_requirements_json, ideas_problems_json, created_at, updated_at FROM projects')
          .all() as Array<{
            id: string;
            category: string;
            logs_json: string;
            tool_requirements_json: string;
            ideas_problems_json: string;
            created_at: string;
            updated_at: string | null;
          }>;

        const ts = nowIso();
        const insDomain = this.db.prepare(
          'INSERT OR IGNORE INTO project_domains (project_id, domain_id, sort_order, created_at) VALUES (?, ?, ?, ?)'
        );
        const insJournal = this.db.prepare(
          `INSERT INTO project_journal_entries (
            id, project_id, entry_date, entry_time, title, content_markdown, entry_type,
            duration_minutes, tags_json, prompts_json, linked_milestone_ids_json,
            linked_entity_refs_json, attachment_file_ids_json, revision_count, legacy_log_id,
            created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, '09:00', ?, ?, 'Work Session', NULL, '[]', ?, '[]', '[]', '[]', 1, ?, ?, ?, NULL)`
        );
        const insRes = this.db.prepare(
          `INSERT INTO project_resource_links (
            id, project_id, domain, resource_type, name, inventory_item_id, resource_id,
            required_qty, unit, allocation_status, stock_committed, estimated_unit_cost_paise,
            notes, url, legacy_tool_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'pcs', 'planned', 0, 0, ?, '', ?, ?, ?)`
        );

        for (const p of existingProjects) {
          const catLower = String(p.category || '').toLowerCase();
          const inferredDomains: string[] = [];
          if (catLower.includes('hardware') || catLower.includes('embedded')) inferredDomains.push('hardware');
          if (catLower.includes('software') || catLower.includes('ai')) inferredDomains.push('software');
          if (catLower.includes('simulation')) inferredDomains.push('simulation');
          const lastAct = p.updated_at || p.created_at || ts;

          let overviewObj: Record<string, unknown> = {};
          try {
            const parsedIdeas = JSON.parse(String(p.ideas_problems_json || '[]'));
            if (Array.isArray(parsedIdeas) && parsedIdeas.length > 0) {
              overviewObj = { ideasProblems: parsedIdeas };
            }
          } catch {
            // ignore
          }

          this.db
            .prepare(
              `UPDATE projects
               SET domains_json = ?,
                   overview_json = CASE WHEN overview_json = '{}' THEN ? ELSE overview_json END,
                   last_activity_at = COALESCE(last_activity_at, ?)
               WHERE id = ?`
            )
            .run(JSON.stringify(inferredDomains), JSON.stringify(overviewObj), lastAct, p.id);

          inferredDomains.forEach((d, idx) => insDomain.run(p.id, d, idx, ts));

          try {
            const logs = JSON.parse(String(p.logs_json || '[]')) as Array<Record<string, unknown>>;
            if (Array.isArray(logs)) {
              for (const l of logs) {
                const legacyId = String(l.id || '');
                if (!legacyId) continue;
                const exists = this.db
                  .prepare('SELECT id FROM project_journal_entries WHERE project_id = ? AND legacy_log_id = ?')
                  .get(p.id, legacyId);
                if (exists) continue;
                const dateStr = String(l.date || p.created_at.slice(0, 10)).slice(0, 10);
                const desc = String(l.description || '').trim();
                const title = desc ? desc.slice(0, 90) : 'Work Log';
                const prompts = {
                  executed: desc,
                  learned: String(l.result || ''),
                  nextStep: String(l.nextStep || ''),
                };
                const mdParts = [desc];
                if (l.experiment) mdParts.push(`**Experiment:** ${String(l.experiment)}`);
                if (l.result) mdParts.push(`**Result:** ${String(l.result)}`);
                if (l.nextStep) mdParts.push(`**Next Step:** ${String(l.nextStep)}`);
                insJournal.run(
                  newId(),
                  p.id,
                  dateStr,
                  title,
                  mdParts.filter(Boolean).join('\n\n'),
                  JSON.stringify(prompts),
                  legacyId,
                  p.created_at || ts,
                  p.updated_at || ts
                );
              }
            }
          } catch {
            // ignore
          }

          try {
            const tools = JSON.parse(String(p.tool_requirements_json || '[]')) as Array<Record<string, unknown>>;
            if (Array.isArray(tools)) {
              for (const t of tools) {
                const legacyToolId = String(t.id || '');
                if (!legacyToolId) continue;
                const exists = this.db
                  .prepare('SELECT id FROM project_resource_links WHERE project_id = ? AND legacy_tool_id = ?')
                  .get(p.id, legacyToolId);
                if (exists) continue;
                const isSw = Boolean(t.isSoftware);
                insRes.run(
                  newId(),
                  p.id,
                  isSw ? 'software' : 'hardware',
                  isSw ? 'software_tool' : 'component',
                  String(t.name || 'Unnamed Tool'),
                  t.inventoryItemId ? String(t.inventoryItemId) : null,
                  Number(t.requiredQty || 1),
                  String(t.notes || ''),
                  legacyToolId,
                  p.created_at || ts,
                  p.updated_at || ts
                );
              }
            }
          } catch {
            // ignore
          }
        }

        // Seed Simulation + two-level Project domain subcategories strictly once
        this.seedDefaultCategoriesOnce();

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(18, '018_adaptive_engineering_projects', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(19)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(19);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol19 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS activity_categories (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            internal_key TEXT,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#3b82f6',
            icon TEXT NOT NULL DEFAULT 'clock',
            relationship_type TEXT NOT NULL DEFAULT 'general',
            relation_config_json TEXT NOT NULL DEFAULT '{}',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_default INTEGER NOT NULL DEFAULT 0,
            pinned INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_activity_categories_parent ON activity_categories(parent_id, archived, sort_order);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_categories_unique_name ON activity_categories(COALESCE(parent_id, '__root__'), LOWER(TRIM(name)));
        `);

        addCol19('study_sessions', 'activity_category_id', 'TEXT');
        addCol19('study_sessions', 'activity_subcategory_id', 'TEXT');
        addCol19('study_sessions', 'unit_id', 'TEXT');
        addCol19('study_sessions', 'milestone_id', 'TEXT');
        addCol19('study_sessions', 'task_id', 'TEXT');
        addCol19('study_sessions', 'revision_item_id', 'TEXT');
        addCol19('study_sessions', 'resource_id', 'TEXT');
        addCol19('study_sessions', 'description', "TEXT NOT NULL DEFAULT ''");
        addCol19('study_sessions', 'updated_at', 'TEXT');

        addCol19('active_sessions', 'activity_category_id', 'TEXT');
        addCol19('active_sessions', 'activity_subcategory_id', 'TEXT');
        addCol19('active_sessions', 'unit_id', 'TEXT');
        addCol19('active_sessions', 'milestone_id', 'TEXT');
        addCol19('active_sessions', 'task_id', 'TEXT');
        addCol19('active_sessions', 'revision_item_id', 'TEXT');
        addCol19('active_sessions', 'resource_id', 'TEXT');
        addCol19('active_sessions', 'description', "TEXT NOT NULL DEFAULT ''");

        addCol19('planner_activities', 'activity_category_id', 'TEXT');
        addCol19('planner_activities', 'activity_subcategory_id', 'TEXT');

        addCol19('analytics_targets', 'activity_category_id', 'TEXT');

        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_study_sessions_act_cat ON study_sessions(activity_category_id, date, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_study_sessions_act_subcat ON study_sessions(activity_subcategory_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_study_sessions_task ON study_sessions(task_id, deleted_at);
        `);

        // Seed default activity categories idempotently (and backfill historical sessions cleanly)
        this.seedActivityCategoriesDefaultsOnce();

        this.db.exec(`
          UPDATE study_sessions
          SET activity_category_id = CASE kind
            WHEN 'study' THEN 'act-cat-study'
            WHEN 'problem_solving' THEN 'act-cat-problem-solving'
            WHEN 'project' THEN 'act-cat-project'
            WHEN 'revision' THEN 'act-cat-revision'
            ELSE 'act-cat-other'
          END
          WHERE activity_category_id IS NULL;

          UPDATE study_sessions
          SET description = summary
          WHERE (description IS NULL OR description = '') AND summary IS NOT NULL AND summary != '';

          UPDATE study_sessions
          SET updated_at = created_at
          WHERE updated_at IS NULL;

          UPDATE active_sessions
          SET activity_category_id = CASE tracked_work_kind
            WHEN 'study' THEN 'act-cat-study'
            WHEN 'problem_solving' THEN 'act-cat-problem-solving'
            WHEN 'project' THEN 'act-cat-project'
            WHEN 'revision' THEN 'act-cat-revision'
            ELSE 'act-cat-other'
          END
          WHERE activity_category_id IS NULL;

          UPDATE planner_activities
          SET activity_category_id = CASE tracked_work_kind
            WHEN 'study' THEN 'act-cat-study'
            WHEN 'problem_solving' THEN 'act-cat-problem-solving'
            WHEN 'project' THEN 'act-cat-project'
            WHEN 'revision' THEN 'act-cat-revision'
            ELSE 'act-cat-other'
          END
          WHERE activity_category_id IS NULL;
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(19, '019_dynamic_activity_categories', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(20)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(20);
      }

      this.db.exec('BEGIN;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS lan_sync_config (
            id TEXT PRIMARY KEY DEFAULT 'default',
            listener_enabled INTEGER NOT NULL DEFAULT 0,
            bind_interface TEXT NOT NULL DEFAULT '127.0.0.1',
            port INTEGER NOT NULL DEFAULT 48765,
            auto_import INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS lan_sync_devices (
            device_id TEXT PRIMARY KEY,
            device_name TEXT NOT NULL,
            pairing_key_hex TEXT NOT NULL,
            paired_at TEXT NOT NULL,
            last_exchange_at TEXT,
            revoked INTEGER NOT NULL DEFAULT 0
          );

          CREATE TABLE IF NOT EXISTS lan_sync_inbox (
            id TEXT PRIMARY KEY,
            device_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            received_at TEXT NOT NULL,
            imported_at TEXT,
            error_message TEXT
          );

          CREATE TABLE IF NOT EXISTS lan_sync_tombstones (
            id TEXT PRIMARY KEY,
            device_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            status TEXT NOT NULL,
            processed_at TEXT NOT NULL,
            UNIQUE(device_id, request_id)
          );
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(20, '020_lan_sync', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(21)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(21);
      }

      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol21 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS notification_schedules (
            id TEXT PRIMARY KEY,
            alarm_request_code INTEGER NOT NULL,
            profile_key TEXT NOT NULL DEFAULT 'default',
            module TEXT NOT NULL,
            source_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            occurrence_key TEXT NOT NULL DEFAULT '',
            offset_minutes INTEGER NOT NULL DEFAULT 0,
            revision INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'scheduled',
            scheduled_at_utc_ms INTEGER NOT NULL,
            intended_at_utc_ms INTEGER NOT NULL,
            local_date TEXT NOT NULL,
            local_time TEXT NOT NULL,
            snoozed_until_utc_ms INTEGER,
            precise_timing INTEGER NOT NULL DEFAULT 0,
            is_recurring INTEGER NOT NULL DEFAULT 0,
            recurrence_json TEXT,
            priority TEXT NOT NULL DEFAULT 'normal',
            channel_id TEXT NOT NULL DEFAULT 'procurator_reminders',
            public_title TEXT NOT NULL,
            public_body TEXT NOT NULL,
            deep_link_route TEXT NOT NULL,
            can_mark_done INTEGER NOT NULL DEFAULT 0,
            sound_enabled INTEGER NOT NULL DEFAULT 1,
            quiet_exempt INTEGER NOT NULL DEFAULT 0,
            delivered_occurrence_key TEXT,
            delivered_at TEXT,
            last_error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_notif_sched_status_time
            ON notification_schedules(status, scheduled_at_utc_ms);
          CREATE INDEX IF NOT EXISTS idx_notif_sched_source
            ON notification_schedules(source_type, entity_id);

          CREATE TABLE IF NOT EXISTS notification_scheduler_meta (
            id TEXT PRIMARY KEY DEFAULT 'default',
            last_reconciled_at TEXT,
            last_closed_at TEXT,
            last_app_open_at TEXT,
            test_schedule_id TEXT,
            schedule_epoch INTEGER NOT NULL DEFAULT 1
          );

          CREATE TABLE IF NOT EXISTS notification_pending_actions (
            id TEXT PRIMARY KEY,
            schedule_id TEXT NOT NULL,
            action TEXT NOT NULL,
            occurrence_key TEXT,
            snooze_minutes INTEGER,
            created_at TEXT NOT NULL,
            processed_at TEXT
          );
        `);

        addCol21('habits', 'reminder_enabled', 'INTEGER NOT NULL DEFAULT 0');
        addCol21('habits', 'reminder_time', 'TEXT');
        addCol21('habits', 'precise_timing', 'INTEGER NOT NULL DEFAULT 0');

        addCol21('revision_plans', 'reminder_enabled', 'INTEGER NOT NULL DEFAULT 0');
        addCol21('revision_plans', 'reminder_time', 'TEXT');
        addCol21('revision_plans', 'advance_minutes', 'INTEGER NOT NULL DEFAULT 0');
        addCol21('revision_plans', 'precise_timing', 'INTEGER NOT NULL DEFAULT 0');

        addCol21('active_sessions', 'timer_mode', "TEXT NOT NULL DEFAULT 'stopwatch'");
        addCol21('active_sessions', 'target_duration_sec', 'INTEGER');
        addCol21('active_sessions', 'deadline_at', 'TEXT');
        addCol21('active_sessions', 'alert_enabled', 'INTEGER NOT NULL DEFAULT 1');

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(21, '021_offline_notifications', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(22)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(22);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS bloc_folders (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT,
            color TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE TABLE IF NOT EXISTS bloc_charts (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            folder_id TEXT,
            tags_json TEXT NOT NULL DEFAULT '[]',
            favorite INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            document_json TEXT NOT NULL,
            thumbnail_svg TEXT NOT NULL DEFAULT '',
            block_count INTEGER NOT NULL DEFAULT 0,
            edge_count INTEGER NOT NULL DEFAULT 0,
            revision INTEGER NOT NULL DEFAULT 1,
            last_opened_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            FOREIGN KEY (folder_id) REFERENCES bloc_folders(id) ON DELETE SET NULL
          );

          CREATE INDEX IF NOT EXISTS idx_bloc_charts_folder ON bloc_charts(folder_id);
          CREATE INDEX IF NOT EXISTS idx_bloc_charts_deleted ON bloc_charts(deleted_at, archived, updated_at);

          CREATE TABLE IF NOT EXISTS bloc_snapshots (
            id TEXT PRIMARY KEY,
            chart_id TEXT NOT NULL,
            label TEXT NOT NULL,
            document_json TEXT NOT NULL,
            block_count INTEGER NOT NULL DEFAULT 0,
            edge_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            FOREIGN KEY (chart_id) REFERENCES bloc_charts(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_bloc_snapshots_chart ON bloc_snapshots(chart_id, created_at);

          CREATE TABLE IF NOT EXISTS bloc_templates (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'Custom',
            document_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );
        `);

        // Upgrade legacy default Home bottom shortcut row: replace leftmost 'notes' tile with 'bloc'
        // while preserving all other tiles and leaving existing Notes navigation/data untouched.
        try {
          const prefRow = this.db
            .prepare("SELECT value_json FROM preferences WHERE key = 'app'")
            .get() as { value_json?: string } | undefined;
          if (prefRow?.value_json) {
            const parsed = JSON.parse(prefRow.value_json) as Record<string, unknown>;
            const order = parsed.dashboardShortcutOrder;
            if (Array.isArray(order) && order.length > 0 && order[0] === 'notes' && !order.includes('bloc')) {
              const nextOrder = ['bloc', ...order.slice(1)];
              parsed.dashboardShortcutOrder = nextOrder;
              this.db
                .prepare("UPDATE preferences SET value_json = ? WHERE key = 'app'")
                .run(JSON.stringify(parsed));
            }
          }
        } catch {
          // Non-fatal preference migration guard
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(22, '022_bloc_charts', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(23)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(23);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS component_note_links (
            id TEXT PRIMARY KEY,
            component_id TEXT NOT NULL,
            note_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(component_id, note_id),
            FOREIGN KEY (component_id) REFERENCES inventory_items(id) ON DELETE CASCADE,
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
          );

          CREATE INDEX IF NOT EXISTS idx_component_note_links_component
            ON component_note_links(component_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_component_note_links_note
            ON component_note_links(note_id, created_at DESC);
        `);

        // Backfill any pre-existing entity_links between inventory_item and note safely
        this.db.exec(`
          INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at)
          SELECT el.id,
                 CASE WHEN el.source_type = 'inventory_item' THEN el.source_id ELSE el.target_id END,
                 CASE WHEN el.source_type = 'note' THEN el.source_id ELSE el.target_id END,
                 el.created_at
          FROM entity_links el
          WHERE ((el.source_type = 'inventory_item' AND el.target_type = 'note')
             OR  (el.source_type = 'note' AND el.target_type = 'inventory_item'))
            AND EXISTS (SELECT 1 FROM inventory_items i WHERE i.id = CASE WHEN el.source_type = 'inventory_item' THEN el.source_id ELSE el.target_id END)
            AND EXISTS (SELECT 1 FROM notes n WHERE n.id = CASE WHEN el.source_type = 'note' THEN el.source_id ELSE el.target_id END);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(23, '023_component_note_links', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(24)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(24);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const cols = this.db.prepare('PRAGMA table_info(bloc_charts)').all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === 'viewport_json')) {
          this.db.exec('ALTER TABLE bloc_charts ADD COLUMN viewport_json TEXT;');
        }
        if (!cols.some((c) => c.name === 'graph_prefs_json')) {
          this.db.exec('ALTER TABLE bloc_charts ADD COLUMN graph_prefs_json TEXT;');
        }
        const existingPref = this.db
          .prepare("SELECT key FROM preferences WHERE key = 'bloc_graph_defaults'")
          .get();
        if (!existingPref) {
          this.db
            .prepare("INSERT INTO preferences (key, value_json, updated_at) VALUES ('bloc_graph_defaults', '{}', ?)")
            .run(nowIso());
        }
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(24, '024_bloc_graph_presentation_upgrade', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(25)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(25);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol25 = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
          }
        };

        addCol25('inventory_items', 'item_mode', "item_mode TEXT NOT NULL DEFAULT 'single'");
        addCol25('inventory_items', 'parent_group_id', 'parent_group_id TEXT');
        addCol25('inventory_items', 'toolbox_id', 'toolbox_id TEXT');
        addCol25('inventory_items', 'bin_label', "bin_label TEXT NOT NULL DEFAULT ''");
        addCol25('inventory_items', 'subcategory_id', 'subcategory_id TEXT');
        addCol25('inventory_items', 'subcategory_name', "subcategory_name TEXT NOT NULL DEFAULT ''");
        addCol25('inventory_items', 'description', "description TEXT NOT NULL DEFAULT ''");
        addCol25('inventory_items', 'condition', "condition TEXT NOT NULL DEFAULT ''");
        addCol25('inventory_items', 'supplier', "supplier TEXT NOT NULL DEFAULT ''");
        addCol25('inventory_items', 'low_stock_threshold', 'low_stock_threshold REAL');
        addCol25('inventory_items', 'price_unknown', 'price_unknown INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'quantity_unknown', 'quantity_unknown INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'currency', "currency TEXT NOT NULL DEFAULT 'INR'");
        addCol25('inventory_items', 'price_basis', "price_basis TEXT NOT NULL DEFAULT 'unit'");
        addCol25('inventory_items', 'batch_total_paise', 'batch_total_paise INTEGER');
        addCol25('inventory_items', 'favorite', 'favorite INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'archived', 'archived INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'tags_json', "tags_json TEXT NOT NULL DEFAULT '[]'");
        addCol25('inventory_items', 'image_file_id', 'image_file_id TEXT');
        addCol25('inventory_items', 'sort_order', 'sort_order INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'external_ref', 'external_ref TEXT');
        addCol25('inventory_items', 'is_ai_unverified', 'is_ai_unverified INTEGER NOT NULL DEFAULT 0');
        addCol25('inventory_items', 'delete_batch_id', 'delete_batch_id TEXT');

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS inventory_toolboxes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT,
            storage_type TEXT NOT NULL DEFAULT '',
            location_note TEXT NOT NULL DEFAULT '',
            bin_label TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            image_file_id TEXT,
            favorite INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT,
            delete_batch_id TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_inv_toolboxes_parent ON inventory_toolboxes(parent_id, deleted_at);

          CREATE TABLE IF NOT EXISTS inventory_stock_lots (
            id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL,
            toolbox_id TEXT,
            bin_label TEXT NOT NULL DEFAULT '',
            legacy_location_text TEXT NOT NULL DEFAULT '',
            quantity REAL,
            reserved_quantity REAL NOT NULL DEFAULT 0,
            unit_cost_paise INTEGER,
            total_cost_paise INTEGER,
            price_basis TEXT NOT NULL DEFAULT 'unit',
            currency TEXT NOT NULL DEFAULT 'INR',
            supplier TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_inv_stock_item ON inventory_stock_lots(item_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_inv_stock_toolbox ON inventory_stock_lots(toolbox_id, deleted_at);

          CREATE TABLE IF NOT EXISTS inventory_movements (
            id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL,
            movement_type TEXT NOT NULL,
            delta_quantity REAL,
            before_quantity REAL,
            after_quantity REAL,
            from_toolbox_id TEXT,
            from_path_snapshot TEXT NOT NULL DEFAULT '',
            to_toolbox_id TEXT,
            to_path_snapshot TEXT NOT NULL DEFAULT '',
            date TEXT NOT NULL,
            purpose TEXT NOT NULL DEFAULT '',
            project_id TEXT,
            notes TEXT NOT NULL DEFAULT '',
            batch_id TEXT,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_inv_movements_item ON inventory_movements(item_id, created_at);
          CREATE INDEX IF NOT EXISTS idx_inv_movements_batch ON inventory_movements(batch_id);

          CREATE TABLE IF NOT EXISTS inventory_import_batches (
            id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL,
            filename TEXT NOT NULL DEFAULT '',
            format TEXT NOT NULL DEFAULT 'procurator-inventory',
            summary_json TEXT NOT NULL DEFAULT '{}',
            created_ids_json TEXT NOT NULL DEFAULT '{}',
            previous_states_json TEXT NOT NULL DEFAULT '[]',
            decisions_json TEXT NOT NULL DEFAULT '{}',
            rolled_back_at TEXT,
            created_at TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_inv_import_fingerprint ON inventory_import_batches(fingerprint);
          CREATE INDEX IF NOT EXISTS idx_inv_items_parent_group ON inventory_items(parent_group_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_inv_items_toolbox ON inventory_items(toolbox_id, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_inv_items_mode ON inventory_items(item_mode, deleted_at);
        `);

        // Migrate existing inventory_items rows cleanly: create one compatible stock lot per legacy single item
        // preserving exact ID, quantity, unit_price_paise, and legacy storage_location text without inventing toolboxes or categories!
        const legacyRows = this.db
          .prepare(
            `SELECT id, quantity, storage_location, unit_price_paise, created_at, updated_at
             FROM inventory_items WHERE deleted_at IS NULL`
          )
          .all() as Array<{
          id: string;
          quantity: number;
          storage_location: string;
          unit_price_paise: number;
          created_at: string;
          updated_at: string | null;
        }>;
        const hasLotStmt = this.db.prepare('SELECT id FROM inventory_stock_lots WHERE item_id = ? LIMIT 1');
        const insLotStmt = this.db.prepare(
          `INSERT INTO inventory_stock_lots (
            id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
            unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
          ) VALUES (?, ?, NULL, ?, ?, ?, 0, ?, NULL, 'unit', 'INR', '', '', ?, ?, NULL)`
        );
        for (const row of legacyRows) {
          if (!hasLotStmt.get(row.id)) {
            const loc = String(row.storage_location || '');
            const qty = Number(row.quantity ?? 0);
            const unitCost = Number(row.unit_price_paise ?? 0);
            const ts = row.updated_at || row.created_at || nowIso();
            insLotStmt.run(
              newId(),
              row.id,
              loc,
              loc,
              Number.isFinite(qty) ? qty : 0,
              unitCost > 0 ? unitCost : null,
              row.created_at || ts,
              ts
            );
          }
          // Preserve legacy storage_location inside bin_label if empty so both remain intact during edit
          if (row.storage_location) {
            this.db
              .prepare("UPDATE inventory_items SET bin_label = storage_location WHERE id = ? AND bin_label = ''")
              .run(row.id);
          }
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(25, '025_inventory_toolboxes_groups_search_import', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(26)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(26);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS inventory_project_allocations (
            id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL,
            project_id TEXT NOT NULL,
            project_title_snapshot TEXT NOT NULL DEFAULT '',
            stock_lot_id TEXT,
            toolbox_id TEXT,
            toolbox_path_snapshot TEXT NOT NULL DEFAULT '',
            bin_label_snapshot TEXT NOT NULL DEFAULT '',
            quantity REAL NOT NULL,
            returned_quantity REAL NOT NULL DEFAULT 0,
            consumed_quantity REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            unit_cost_paise INTEGER,
            currency TEXT NOT NULL DEFAULT 'INR',
            operation_id TEXT,
            notes TEXT NOT NULL DEFAULT '',
            allocated_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          );

          CREATE INDEX IF NOT EXISTS idx_inv_proj_alloc_item ON inventory_project_allocations(item_id, status, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_inv_proj_alloc_project ON inventory_project_allocations(project_id, status, deleted_at);
          CREATE INDEX IF NOT EXISTS idx_inv_proj_alloc_lot ON inventory_project_allocations(stock_lot_id);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_inv_proj_alloc_op ON inventory_project_allocations(operation_id) WHERE operation_id IS NOT NULL AND operation_id != '';
        `);

        // Note: We NEVER auto-decrement legacy project_resource_links rows with stock_committed = 0.
        // Only migrate rows that were explicitly committed previously (stock_committed = 1) into the
        // authoritative ledger as historical active allocations so reconciliation stays truthful and repeatable.
        const committedLegacy = this.db
          .prepare(
            `SELECT r.id, r.project_id, r.inventory_item_id, r.required_qty, r.estimated_unit_cost_paise,
                    r.notes, r.created_at, r.updated_at,
                    p.title AS project_title,
                    i.toolbox_id, i.bin_label, i.storage_location, i.unit_price_paise, i.currency
             FROM project_resource_links r
             LEFT JOIN projects p ON p.id = r.project_id
             LEFT JOIN inventory_items i ON i.id = r.inventory_item_id
             WHERE r.stock_committed = 1 AND r.inventory_item_id IS NOT NULL`
          )
          .all() as Array<{
          id: string;
          project_id: string;
          inventory_item_id: string;
          required_qty: number;
          estimated_unit_cost_paise: number | null;
          notes: string | null;
          created_at: string;
          updated_at: string | null;
          project_title: string | null;
          toolbox_id: string | null;
          bin_label: string | null;
          storage_location: string | null;
          unit_price_paise: number | null;
          currency: string | null;
        }>;
        const insAlloc = this.db.prepare(
          `INSERT OR IGNORE INTO inventory_project_allocations (
            id, item_id, project_id, project_title_snapshot, stock_lot_id, toolbox_id,
            toolbox_path_snapshot, bin_label_snapshot, quantity, returned_quantity, consumed_quantity,
            status, unit_cost_paise, currency, operation_id, notes, allocated_at, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)`
        );
        for (const r of committedLegacy) {
          const qty = Math.max(0, Number(r.required_qty || 0));
          if (qty <= 0) continue;
          const opId = `legacy-res-migrate:${r.id}`;
          const ts = r.updated_at || r.created_at || nowIso();
          const unitCost =
            r.unit_price_paise && r.unit_price_paise > 0
              ? Number(r.unit_price_paise)
              : r.estimated_unit_cost_paise && r.estimated_unit_cost_paise > 0
                ? Number(r.estimated_unit_cost_paise)
                : null;
          insAlloc.run(
            newId(),
            r.inventory_item_id,
            r.project_id,
            String(r.project_title || ''),
            r.toolbox_id || null,
            String(r.storage_location || ''),
            String(r.bin_label || r.storage_location || ''),
            qty,
            unitCost,
            String(r.currency || 'INR'),
            opId,
            String(r.notes || 'Migrated from committed BOM allocation'),
            ts,
            r.created_at || ts,
            ts
          );
        }

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(26, '026_inventory_project_allocations', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(27)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(27);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol27 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };
        addCol27('file_reading_progress', 'presentation_view_mode', "TEXT NOT NULL DEFAULT 'slide'");
        addCol27('file_reading_progress', 'presentation_fit_mode', "TEXT NOT NULL DEFAULT 'fit-screen'");
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(27, '027_presentation_viewer_progress', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(28)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(28);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol28 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };
        addCol28('mcp_clients', 'allow_while_locked', 'INTEGER NOT NULL DEFAULT 0');
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(28, '028_mcp_locked_trusted_access', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (!applied.has(29)) {
      if (applied.size > 0) {
        this.createPreMigrationBackup(29);
      }
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        const addCol29 = (table: string, col: string, colType: string) => {
          const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
          if (!cols.some((c) => c.name === col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType};`);
          }
        };

        // 1. Optimistic concurrency revisions & operation origin metadata
        addCol29('tasks', 'revision', 'INTEGER NOT NULL DEFAULT 1');
        addCol29('tasks', 'last_origin', "TEXT NOT NULL DEFAULT 'human_gui'");
        addCol29('tasks', 'last_operation_id', 'TEXT');

        addCol29('projects', 'revision', 'INTEGER NOT NULL DEFAULT 1');
        addCol29('projects', 'last_origin', "TEXT NOT NULL DEFAULT 'human_gui'");
        addCol29('projects', 'last_operation_id', 'TEXT');

        addCol29('notes', 'last_origin', "TEXT NOT NULL DEFAULT 'human_gui'");
        addCol29('notes', 'last_operation_id', 'TEXT');

        addCol29('active_sessions', 'revision', 'INTEGER NOT NULL DEFAULT 1');
        addCol29('active_sessions', 'last_origin', "TEXT NOT NULL DEFAULT 'human_gui'");
        addCol29('active_sessions', 'last_operation_id', 'TEXT');

        addCol29('change_history', 'operation_id', 'TEXT');
        addCol29('change_history', 'origin', "TEXT NOT NULL DEFAULT 'human_gui'");
        addCol29('change_history', 'client_id', 'TEXT');
        addCol29('change_history', 'client_name', 'TEXT');
        addCol29('change_history', 'revision_before', 'INTEGER');
        addCol29('change_history', 'revision_after', 'INTEGER');

        // 2. Bounded MCP idempotency store
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS mcp_idempotency_keys (
            client_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            operation_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            args_hash TEXT NOT NULL,
            result_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (client_id, idempotency_key)
          );
          CREATE INDEX IF NOT EXISTS idx_mcp_idemp_created ON mcp_idempotency_keys(created_at);
        `);

        // 3. Explicit user-managed entity aliases for natural language resolution
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS entity_aliases (
            id TEXT PRIMARY KEY,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            alias TEXT NOT NULL,
            normalized_alias TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_aliases_unique ON entity_aliases(entity_type, normalized_alias);
          CREATE INDEX IF NOT EXISTS idx_entity_aliases_entity ON entity_aliases(entity_type, entity_id);
        `);

        // 4. Human GUI navigation sessions for Last-Session Quick Access
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS gui_navigation_sessions (
            id TEXT PRIMARY KEY,
            started_at TEXT NOT NULL,
            last_activity_at TEXT NOT NULL,
            ended_at TEXT,
            end_reason TEXT,
            inactivity_threshold_min INTEGER NOT NULL DEFAULT 30,
            is_completed INTEGER NOT NULL DEFAULT 0,
            total_visits INTEGER NOT NULL DEFAULT 0,
            total_active_sec INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_gui_nav_sessions_completed ON gui_navigation_sessions(ended_at DESC);

          CREATE TABLE IF NOT EXISTS gui_session_visits (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            target_key TEXT NOT NULL,
            label TEXT NOT NULL,
            module_id TEXT NOT NULL,
            dest_type TEXT NOT NULL DEFAULT 'module',
            entity_id TEXT,
            params_json TEXT NOT NULL DEFAULT '{}',
            parent_breadcrumb TEXT NOT NULL DEFAULT '',
            visit_count INTEGER NOT NULL DEFAULT 1,
            active_engagement_sec INTEGER NOT NULL DEFAULT 0,
            first_visited_at TEXT NOT NULL,
            last_visited_at TEXT NOT NULL,
            hidden INTEGER NOT NULL DEFAULT 0,
            UNIQUE(session_id, target_key),
            FOREIGN KEY (session_id) REFERENCES gui_navigation_sessions(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_gui_session_visits_session ON gui_session_visits(session_id, hidden);
        `);

        // 5. Opt-in proactive assistant notification preferences & queue
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS assistant_notification_prefs (
            id TEXT PRIMARY KEY DEFAULT 'default',
            enabled INTEGER NOT NULL DEFAULT 0,
            dnd INTEGER NOT NULL DEFAULT 0,
            quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
            quiet_start TEXT NOT NULL DEFAULT '22:00',
            quiet_end TEXT NOT NULL DEFAULT '07:00',
            categories_json TEXT NOT NULL DEFAULT '{"events":true,"reminders":true,"focus_finished":true,"overdue_tasks":false,"revisions":true,"milestones":true,"workflow_errors":true}',
            min_priority TEXT NOT NULL DEFAULT 'normal',
            max_per_hour INTEGER NOT NULL DEFAULT 12,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS assistant_notifications (
            id TEXT PRIMARY KEY,
            dedupe_key TEXT,
            category TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'normal',
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            entity_type TEXT,
            entity_id TEXT,
            payload_json TEXT NOT NULL DEFAULT '{}',
            acknowledged INTEGER NOT NULL DEFAULT 0,
            acknowledged_at TEXT,
            created_at TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_notif_dedupe ON assistant_notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_assistant_notif_ack ON assistant_notifications(acknowledged, created_at DESC);
        `);

        // 6. Performance indexes for high-throughput lookup & MCP queries
        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_tasks_active_due ON tasks(deleted_at, completed, due_date);
          CREATE INDEX IF NOT EXISTS idx_notes_active_updated ON notes(deleted_at, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_projects_active_updated ON projects(deleted_at, updated_at DESC);
          CREATE INDEX IF NOT EXISTS idx_ai_audit_client_created ON ai_audit_logs(client_id, created_at DESC);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(29, '029_violet_native_productivity_core', nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  private seedActivityCategoriesDefaultsOnce(): void {
    const ts = nowIso();
    const checkSeed = this.db.prepare('SELECT seed_key FROM study_seed_registry WHERE seed_key = ?');
    const recordSeed = this.db.prepare(
      'INSERT OR IGNORE INTO study_seed_registry (seed_key, entity_type, entity_id, seeded_at) VALUES (?, ?, ?, ?)'
    );

    for (const seed of DEFAULT_ACTIVITY_CATEGORIES) {
      if (checkSeed.get(seed.seedKey)) continue;
      const existing = this.db
        .prepare('SELECT id FROM activity_categories WHERE id = ? OR internal_key = ?')
        .get(seed.id, seed.internalKey) as { id: string } | undefined;
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO activity_categories (
              id, parent_id, internal_key, name, color, icon, relationship_type, relation_config_json,
              sort_order, is_default, pinned, archived, created_at, updated_at
            ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .run(
            seed.id,
            seed.internalKey,
            seed.name,
            seed.color,
            seed.icon,
            seed.relationshipType,
            JSON.stringify(seed.relationConfig),
            seed.sortOrder,
            seed.isDefault ? 1 : 0,
            seed.pinned ? 1 : 0,
            ts,
            ts
          );
      }
      recordSeed.run(seed.seedKey, 'activity_category', existing ? existing.id : seed.id, ts);
    }
  }

  private seedStudyHubDefaultsOnce(): void {
    const ts = nowIso();
    const checkSeed = this.db.prepare('SELECT seed_key FROM study_seed_registry WHERE seed_key = ?');
    const recordSeed = this.db.prepare(
      'INSERT INTO study_seed_registry (seed_key, entity_type, entity_id, seeded_at) VALUES (?, ?, ?, ?)'
    );

    const defaultSections: Array<{
      seedKey: string;
      id: string;
      internalKey: 'semester' | 'gate' | 'others';
      templateType: string;
      name: string;
      description: string;
      icon: string;
      sortOrder: number;
    }> = [
      {
        seedKey: 'study-section-semester',
        id: 'sec-semester',
        internalKey: 'semester',
        templateType: 'semester',
        name: 'Semester',
        description: 'Semesters & terms · Directly clickable subjects · Unit progress sliders · Editable material categories',
        icon: 'graduation-cap',
        sortOrder: 10,
      },
      {
        seedKey: 'study-section-gate',
        id: 'sec-gate',
        internalKey: 'gate',
        templateType: 'exam',
        name: 'GATE',
        description: 'Subject hubs · Editable syllabus topics · Notes, PYQs, Question Bank, Books, Formulae, My Notes',
        icon: 'layers',
        sortOrder: 20,
      },
      {
        seedKey: 'study-section-others',
        id: 'sec-others',
        internalKey: 'others',
        templateType: 'learning',
        name: 'Others',
        description: 'Courses, Skills, and Books · Shared records with Other Skills and Personal Learning',
        icon: 'book-open',
        sortOrder: 30,
      },
    ];

    for (const sec of defaultSections) {
      if (checkSeed.get(sec.seedKey)) continue;
      const existing = this.db
        .prepare('SELECT id FROM study_sections WHERE id = ? OR internal_key = ?')
        .get(sec.id, sec.internalKey) as { id: string } | undefined;
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO study_sections (
              id, internal_key, template_type, name, description, icon, accent_color,
              sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
            ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 0, 1, ?, ?, NULL, NULL)`
          )
          .run(sec.id, sec.internalKey, sec.templateType, sec.name, sec.description, sec.icon, sec.sortOrder, ts, ts);
      }
      recordSeed.run(sec.seedKey, 'study_section', existing ? existing.id : sec.id, ts);
    }

    for (let sem = 1; sem <= 8; sem += 1) {
      const seedKey = `study-group-semester-${sem}`;
      if (checkSeed.get(seedKey)) continue;
      const id = `sem-group-${sem}`;
      const existing = this.db.prepare('SELECT id FROM study_groups WHERE id = ?').get(id) as { id: string } | undefined;
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO study_groups (
              id, section_id, group_key, semester_number, name, description,
              sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
            ) VALUES (?, 'sec-semester', ?, ?, ?, '', ?, 0, 1, ?, ?, NULL, NULL)`
          )
          .run(id, `semester-${sem}`, sem, `Semester ${sem}`, sem * 10, ts, ts);
      }
      recordSeed.run(seedKey, 'study_group', existing ? existing.id : id, ts);
    }

    const othersGroups = [
      { seedKey: 'study-group-others-course', id: 'others-group-course', key: 'course', name: 'Courses', sort: 10 },
      { seedKey: 'study-group-others-skill', id: 'others-group-skill', key: 'skill', name: 'Skills', sort: 20 },
      { seedKey: 'study-group-others-book', id: 'others-group-book', key: 'book', name: 'Books', sort: 30 },
    ];
    for (const og of othersGroups) {
      if (checkSeed.get(og.seedKey)) continue;
      const existing = this.db.prepare('SELECT id FROM study_groups WHERE id = ?').get(og.id) as { id: string } | undefined;
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO study_groups (
              id, section_id, group_key, semester_number, name, description,
              sort_order, archived, is_default, created_at, updated_at, deleted_at, delete_batch_id
            ) VALUES (?, 'sec-others', ?, NULL, ?, '', ?, 0, 1, ?, ?, NULL, NULL)`
          )
          .run(og.id, og.key, og.name, og.sort, ts, ts);
      }
      recordSeed.run(og.seedKey, 'study_group', existing ? existing.id : og.id, ts);
    }
  }

  private seedDefaultCategoriesOnce(): void {
    const ts = nowIso();
    const catCols = this.db.prepare('PRAGMA table_info(categories)').all() as Array<{ name: string }>;
    const hasParentId = catCols.some((c) => c.name === 'parent_id');

    const checkSeedStmt = this.db.prepare('SELECT seed_key, category_id FROM category_seed_registry WHERE seed_key = ?');
    const findActiveByNameStmt = hasParentId
      ? this.db.prepare(
          `SELECT id FROM categories WHERE scope = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
        )
      : this.db.prepare(`SELECT id FROM categories WHERE scope = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`);
    const insertCatStmt = hasParentId
      ? this.db.prepare(
          `INSERT INTO categories (
            id, scope, name, parent_id, internal_key, is_default, is_system_locked, system_reason,
            archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0, ?, ?, '', ?, ?, NULL, NULL)`
        )
      : this.db.prepare(
          `INSERT INTO categories (
            id, scope, name, internal_key, is_default, is_system_locked, system_reason,
            archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
          ) VALUES (?, ?, ?, ?, 1, ?, ?, 0, ?, ?, '', ?, ?, NULL, NULL)`
        );
    const insertRegistryStmt = this.db.prepare(
      `INSERT INTO category_seed_registry (
        seed_key, scope, default_name, internal_key, category_id, seeded_at, user_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 0)`
    );

    const parentIdBySeedKey = new Map<string, string>();
    // Seed top-level categories first, then subcategories referencing their parent (once parent_id column exists)
    const orderedSpecs = hasParentId
      ? [
          ...DEFAULT_CATEGORY_SPECS.filter((s) => !s.parentSeedKey),
          ...DEFAULT_CATEGORY_SPECS.filter((s) => Boolean(s.parentSeedKey)),
        ]
      : DEFAULT_CATEGORY_SPECS.filter((s) => !s.parentSeedKey);

    for (const spec of orderedSpecs) {
      const seen = checkSeedStmt.get(spec.seedKey) as { seed_key: string; category_id: string | null } | undefined;
      if (seen) {
        if (seen.category_id) parentIdBySeedKey.set(spec.seedKey, seen.category_id);
        continue; // Never silently resurrect renamed, hidden, or deleted defaults
      }

      let resolvedParentId: string | null = null;
      if (spec.parentSeedKey) {
        resolvedParentId = parentIdBySeedKey.get(spec.parentSeedKey) ?? null;
        if (!resolvedParentId) {
          const parentReg = checkSeedStmt.get(spec.parentSeedKey) as { category_id: string | null } | undefined;
          resolvedParentId = parentReg?.category_id ?? null;
        }
        if (!resolvedParentId) continue;
        // Skip seeding subcategories if parent was deleted
        const parentAlive = this.db
          .prepare('SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL')
          .get(resolvedParentId) as { id: string } | undefined;
        if (!parentAlive) continue;
      }

      const existing = (hasParentId
        ? findActiveByNameStmt.get(spec.scope, resolvedParentId || '', spec.name)
        : findActiveByNameStmt.get(spec.scope, spec.name)) as { id: string } | undefined;
      if (existing) {
        this.db
          .prepare(
            'UPDATE categories SET is_default = 1, internal_key = COALESCE(internal_key, ?), is_system_locked = ?, system_reason = COALESCE(system_reason, ?) WHERE id = ?'
          )
          .run(spec.internalKey, spec.isSystemLocked ? 1 : 0, spec.systemReason, existing.id);
        insertRegistryStmt.run(spec.seedKey, spec.scope, spec.name, spec.internalKey, existing.id, ts);
        parentIdBySeedKey.set(spec.seedKey, existing.id);
        continue;
      }

      const catId = `cat-${spec.seedKey.replace(/[^a-z0-9]+/gi, '-')}`;
      if (hasParentId) {
        insertCatStmt.run(
          catId,
          spec.scope,
          spec.name,
          resolvedParentId,
          spec.internalKey,
          spec.isSystemLocked ? 1 : 0,
          spec.systemReason,
          spec.sortOrder,
          spec.color || '',
          ts,
          ts
        );
      } else {
        insertCatStmt.run(
          catId,
          spec.scope,
          spec.name,
          spec.internalKey,
          spec.isSystemLocked ? 1 : 0,
          spec.systemReason,
          spec.sortOrder,
          spec.color || '',
          ts,
          ts
        );
      }
      insertRegistryStmt.run(spec.seedKey, spec.scope, spec.name, spec.internalKey, catId, ts);
      parentIdBySeedKey.set(spec.seedKey, catId);
    }
  }

  public restoreBuiltinThemes(): void {
    for (const theme of BUILTIN_THEMES) {
      const existing = this.db
        .prepare('SELECT id, is_favourite FROM themes WHERE id = ?')
        .get(theme.id) as { id: string; is_favourite: number } | undefined;
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO themes (
              id, name, description, mode, is_builtin, is_favourite, algorithm_version,
              config_json, tokens_json, global_overrides_json, module_overrides_json, widget_overrides_json,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            theme.id,
            theme.name,
            theme.description || '',
            theme.mode,
            theme.algorithmVersion || 'oklch-v1',
            theme.config ? JSON.stringify(theme.config) : null,
            JSON.stringify(theme.tokens),
            JSON.stringify(theme.globalOverrides || {}),
            JSON.stringify(theme.moduleOverrides || {}),
            JSON.stringify(theme.widgetOverrides || {}),
            theme.createdAt,
            theme.updatedAt
          );
      } else {
        this.db
          .prepare(
            `UPDATE themes SET
              name = ?, description = ?, mode = ?, is_builtin = 1, algorithm_version = ?,
              config_json = ?, tokens_json = ?, global_overrides_json = '{}',
              module_overrides_json = '{}', widget_overrides_json = '{}', updated_at = ?
             WHERE id = ?`
          )
          .run(
            theme.name,
            theme.description || '',
            theme.mode,
            theme.algorithmVersion || 'oklch-v1',
            theme.config ? JSON.stringify(theme.config) : null,
            JSON.stringify(theme.tokens),
            theme.updatedAt,
            theme.id
          );
      }
    }
  }

  private ensureStructuralDefaults(): void {
    // 1. Built-in preset themes (immutable canonical definitions)
    this.restoreBuiltinThemes();

    // 2. Default preferences (preserve legacy activeThemeId when deriving missing activeAppearance)
    const existingPref = this.db
      .prepare('SELECT value_json FROM preferences WHERE key = ?')
      .get('app_preferences') as { value_json: string } | undefined;
    if (!existingPref) {
      this.db
        .prepare('INSERT INTO preferences (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run('app_preferences', JSON.stringify(DEFAULT_PREFERENCES), nowIso());
    } else {
      try {
        const parsed = JSON.parse(existingPref.value_json) as Record<string, unknown>;
        if (!parsed.activeAppearance) {
          const themeId = typeof parsed.activeThemeId === 'string' ? parsed.activeThemeId : '';
          let derived = DEFAULT_PREFERENCES.activeAppearance;
          if (themeId) {
            const builtin = BUILTIN_THEMES.find((t) => t.id === themeId);
            if (builtin) {
              derived = deriveAppearanceConfigFromTheme(builtin);
            } else {
              const row = this.db
                .prepare('SELECT * FROM themes WHERE id = ?')
                .get(themeId) as Record<string, unknown> | undefined;
              if (row) {
                const legacyRecord: ThemeRecord = {
                  id: String(row.id),
                  name: String(row.name || 'Custom Theme'),
                  description: row.description ? String(row.description) : '',
                  mode: row.mode === 'light' ? 'light' : 'dark',
                  isBuiltin: Boolean(row.is_builtin),
                  isFavourite: Boolean(row.is_favourite),
                  config: row.config_json
                    ? JSON.parse(String(row.config_json))
                    : undefined,
                  tokens: row.tokens_json ? JSON.parse(String(row.tokens_json)) : {},
                  globalOverrides: row.global_overrides_json
                    ? JSON.parse(String(row.global_overrides_json))
                    : {},
                  moduleOverrides: row.module_overrides_json
                    ? JSON.parse(String(row.module_overrides_json))
                    : {},
                  widgetOverrides: row.widget_overrides_json
                    ? JSON.parse(String(row.widget_overrides_json))
                    : {},
                  createdAt: String(row.created_at || nowIso()),
                  updatedAt: String(row.updated_at || nowIso()),
                };
                derived = deriveAppearanceConfigFromTheme(legacyRecord);
              }
            }
          }
          parsed.activeAppearance = derived;
          this.db
            .prepare('UPDATE preferences SET value_json = ?, updated_at = ? WHERE key = ?')
            .run(JSON.stringify(parsed), nowIso(), 'app_preferences');
        }
      } catch {
        // leave untouched
      }
    }

    // 3. Initial GATE 10 subject labels (structural shells only; guarded via study_seed_registry so deleted/renamed defaults never resurrect)
    const gateSeedSeen = this.db
      .prepare('SELECT seed_key FROM study_seed_registry WHERE seed_key = ?')
      .get('gate-initial-subjects-v1') as { seed_key: string } | undefined;
    if (!gateSeedSeen) {
      const gateCount = (
        this.db
          .prepare("SELECT COUNT(*) as c FROM academic_subjects WHERE scope = 'gate' OR section_id = 'sec-gate'")
          .get() as { c: number }
      ).c;
      const ts = nowIso();
      if (gateCount === 0) {
        const stmt = this.db.prepare(
          `INSERT INTO academic_subjects (id, scope, section_id, group_id, semester_number, name, code, description, sort_order, created_at, updated_at, deleted_at)
           VALUES (?, 'gate', 'sec-gate', NULL, NULL, ?, '', '', ?, ?, ?, NULL)`
        );
        GATE_INITIAL_SUBJECTS.forEach((name, idx) => {
          stmt.run(`gate-subj-${idx + 1}`, name, idx, ts, ts);
        });
      }
      this.db
        .prepare('INSERT OR IGNORE INTO study_seed_registry (seed_key, entity_type, entity_id, seeded_at) VALUES (?, ?, ?, ?)')
        .run('gate-initial-subjects-v1', 'academic_subject_batch', 'sec-gate', ts);
    }

    // 4. Initial 6 Future Plan cards (empty shells — no invented objectives)
    const fpCount = (
      this.db.prepare('SELECT COUNT(*) as c FROM future_plans WHERE deleted_at IS NULL').get() as { c: number }
    ).c;
    if (fpCount === 0) {
      const stmt = this.db.prepare(
        `INSERT INTO future_plans (id, horizon_key, title, start_date, end_date, description, objectives_json, created_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, '', '[]', ?, NULL)`
      );
      const today = new Date();
      const startStr = today.toISOString().slice(0, 10);
      const ts = nowIso();
      INITIAL_FUTURE_PLANS.forEach((fp) => {
        const end = new Date(today);
        end.setFullYear(end.getFullYear() + fp.yearsOffset);
        end.setMonth(end.getMonth() + fp.monthsOffset);
        stmt.run(`fp-${fp.horizonKey}`, fp.horizonKey, fp.title, startStr, end.toISOString().slice(0, 10), ts);
      });
    }
    // 5. Security configuration default row
    const existingSec = this.db
      .prepare('SELECT id FROM security_config WHERE id = ?')
      .get('default') as { id: string } | undefined;
    if (!existingSec) {
      this.db
        .prepare(
          `INSERT INTO security_config (
            id, app_lock_enabled, lock_on_startup, app_inactivity_minutes,
            lock_on_sleep, lock_on_minimize, lock_shortcut,
            vault_enabled, vault_uses_separate_pin, vault_has_passphrase,
            vault_inactivity_minutes, vault_lock_on_leave, vault_lock_on_sleep,
            app_recovery_enabled, vault_recovery_enabled, updated_at
          ) VALUES ('default', 0, 1, 5, 1, 0, 'Ctrl+Alt+L', 0, 0, 0, 2, 1, 1, 0, 0, ?)`
        )
        .run(nowIso());
    }

    // 6. Seed default categories & Study Hub & Activity Category defaults strictly if never seeded before (never resurrects deleted/renamed defaults)
    this.seedDefaultCategoriesOnce();
    this.seedStudyHubDefaultsOnce();
    this.seedActivityCategoriesDefaultsOnce();

    // 7. MCP server default configuration (STRICTLY DISABLED BY DEFAULT)
    const existingMcp = this.db
      .prepare('SELECT id FROM mcp_server_config WHERE id = ?')
      .get('default') as { id: string } | undefined;
    if (!existingMcp) {
      this.db
        .prepare(
          `INSERT INTO mcp_server_config (
            id, enabled, http_enabled, http_host, http_port, session_ttl_minutes,
            max_payload_bytes, rate_limit_per_min, audit_retention_days, started_at, last_error, updated_at
          ) VALUES ('default', 0, 0, '127.0.0.1', 3000, 60, 262144, 60, 90, NULL, NULL, ?)`
        )
        .run(nowIso());
    }
  }
}
