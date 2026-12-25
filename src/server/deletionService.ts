import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  RecycleBinDestinationOption,
  RecycleBinItem,
  RecycleBinRestoreConflict,
} from '../shared/types';
import { newId, nowIso, resolveSafeManagedPath } from './db';
import { restoreRemindersForRestoredSource } from './integrationService';

export const BIN_TABLE_MAP: Record<string, string> = {
  task: 'tasks',
  activity: 'planner_activities',
  event: 'calendar_events',
  reminder: 'reminders',
  subject: 'academic_subjects',
  academic_unit: 'academic_units',
  unit: 'academic_units',
  study_section: 'study_sections',
  study_group: 'study_groups',
  study_material_category: 'study_material_categories',
  learning_item: 'learning_items',
  file: 'managed_files',
  managed_folder: 'managed_folders',
  project: 'projects',
  inventory_item: 'inventory_items',
  transaction: 'financial_transactions',
  account: 'money_accounts',
  subscription: 'subscriptions',
  habit: 'habits',
  category: 'categories',
  study_session: 'study_sessions',
  revision_plan: 'revision_plans',
  resource: 'resources',
  note: 'notes',
  note_folder: 'note_folders',
  bloc_chart: 'bloc_charts',
  bloc_folder: 'bloc_folders',
};

export interface BatchLogFn {
  (
    moduleName: string,
    action: string,
    entityType: string,
    entityId: string,
    summary: string,
    beforeObj?: unknown,
    afterObj?: unknown,
    reversible?: boolean,
    batchId?: string | null
  ): string;
}

export function generateUniqueName(baseName: string, existsFn: (candidate: string) => boolean, isFolder = false): string {
  if (!existsFn(baseName)) return baseName;
  const ext = isFolder ? '' : path.extname(baseName);
  const stem = isFolder ? baseName : path.basename(baseName, ext);
  let candidate = `${stem} (Restored)${ext}`;
  let idx = 2;
  while (existsFn(candidate) && idx < 500) {
    candidate = `${stem} (Restored ${idx})${ext}`;
    idx += 1;
  }
  return candidate;
}

export function buildManagedFolderPath(db: DatabaseSync, folderId: string | null, category: string): string {
  if (!folderId) return category;
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !visited.has(cur) && parts.length < 32) {
    visited.add(cur);
    const row = db
      .prepare('SELECT id, name, parent_id FROM managed_folders WHERE id = ?')
      .get(cur) as { id: string; name: string; parent_id: string | null } | undefined;
    if (!row) break;
    parts.unshift(row.name);
    cur = row.parent_id;
  }
  return parts.length > 0 ? `${category} / ${parts.join(' / ')}` : category;
}

export function buildNoteFolderPath(db: DatabaseSync, folderId: string | null): string {
  if (!folderId) return 'General Notes';
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !visited.has(cur) && parts.length < 32) {
    visited.add(cur);
    const row = db
      .prepare('SELECT id, name, parent_id FROM note_folders WHERE id = ?')
      .get(cur) as { id: string; name: string; parent_id: string | null } | undefined;
    if (!row) break;
    parts.unshift(row.name);
    cur = row.parent_id;
  }
  return parts.length > 0 ? `General Notes / ${parts.join(' / ')}` : 'General Notes';
}

export function resolveOwnerModuleLabel(ownerType: string): string {
  if (ownerType.includes('project')) return 'Projects';
  if (ownerType.includes('semester') || ownerType.includes('gate') || ownerType.startsWith('study_')) return 'Study Hub';
  if (ownerType.includes('inventory')) return 'Tools & Components';
  if (ownerType.includes('learning')) return 'Other Skills & Books';
  if (ownerType.includes('note')) return 'General Notes';
  return 'Files';
}

/**
 * Recursively collects active (deleted_at IS NULL) descendant managed folders and active managed files
 * inside rootFolderId. Items previously deleted before this call are intentionally excluded so restoring
 * this folder later will NOT revive unrelated previously deleted files.
 */
export function collectActiveManagedSubtree(
  db: DatabaseSync,
  rootFolderId: string
): { folderIds: string[]; fileIds: string[] } {
  const folderIds: string[] = [];
  const fileIds: string[] = [];
  const queue: string[] = [rootFolderId];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (seen.has(curId)) continue;
    seen.add(curId);
    const folder = db
      .prepare('SELECT id FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
      .get(curId) as { id: string } | undefined;
    if (!folder) continue;
    folderIds.push(curId);

    const children = db
      .prepare('SELECT id FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL')
      .all(curId) as Array<{ id: string }>;
    for (const c of children) {
      if (!seen.has(c.id)) queue.push(c.id);
    }

    const files = db
      .prepare('SELECT id FROM managed_files WHERE folder_id = ? AND deleted_at IS NULL')
      .all(curId) as Array<{ id: string }>;
    for (const f of files) {
      fileIds.push(f.id);
    }
  }

  return { folderIds, fileIds };
}

export function collectActiveNoteSubtree(
  db: DatabaseSync,
  rootFolderId: string
): { folderIds: string[]; noteIds: string[] } {
  const folderIds: string[] = [];
  const noteIds: string[] = [];
  const queue: string[] = [rootFolderId];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (seen.has(curId)) continue;
    seen.add(curId);
    const folder = db
      .prepare('SELECT id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
      .get(curId) as { id: string } | undefined;
    if (!folder) continue;
    folderIds.push(curId);

    const children = db
      .prepare('SELECT id FROM note_folders WHERE parent_id = ? AND deleted_at IS NULL')
      .all(curId) as Array<{ id: string }>;
    for (const c of children) {
      if (!seen.has(c.id)) queue.push(c.id);
    }

    const notes = db
      .prepare('SELECT id FROM notes WHERE folder_id = ? AND deleted_at IS NULL')
      .all(curId) as Array<{ id: string }>;
    for (const n of notes) {
      noteIds.push(n.id);
    }
  }

  return { folderIds, noteIds };
}

export function softDeleteManagedSelection(
  db: DatabaseSync,
  opts: {
    fileIds: string[];
    folderIds: string[];
    logChange: BatchLogFn;
  }
): {
  batchId: string;
  historyId: string | null;
  deletedFolderIds: string[];
  deletedFileIds: string[];
  totalCount: number;
} {
  const allFolderIds = new Set<string>();
  const allFileIds = new Set<string>();

  for (const fid of opts.folderIds) {
    const sub = collectActiveManagedSubtree(db, fid);
    for (const id of sub.folderIds) allFolderIds.add(id);
    for (const id of sub.fileIds) allFileIds.add(id);
  }
  for (const fileId of opts.fileIds) {
    const exists = db
      .prepare('SELECT id FROM managed_files WHERE id = ? AND deleted_at IS NULL')
      .get(fileId) as { id: string } | undefined;
    if (exists) allFileIds.add(fileId);
  }

  const batchId = newId();
  const ts = nowIso();
  const deletedFolderIds = Array.from(allFolderIds);
  const deletedFileIds = Array.from(allFileIds);
  const totalCount = deletedFolderIds.length + deletedFileIds.length;

  if (totalCount === 0) {
    return { batchId, historyId: null, deletedFolderIds: [], deletedFileIds: [], totalCount: 0 };
  }

  let moduleLabel = 'Files';
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];

  db.exec('BEGIN;');
  try {
    for (const fid of deletedFolderIds) {
      const row = db
        .prepare('SELECT id, owner_type, category, parent_id, name FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
        .get(fid) as
        | { id: string; owner_type: string; category: string; parent_id: string | null; name: string }
        | undefined;
      if (!row) continue;
      moduleLabel = resolveOwnerModuleLabel(row.owner_type);
      const origPath = buildManagedFolderPath(db, row.parent_id, row.category);
      db.prepare(
        `UPDATE managed_folders
         SET deleted_at = ?, delete_batch_id = ?, original_parent_id = ?, original_path = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(ts, batchId, row.parent_id, origPath, ts, fid);
      batchItems.push({ entityType: 'managed_folder', id: fid, title: row.name });
    }

    for (const fileId of deletedFileIds) {
      const row = db
        .prepare('SELECT id, owner_type, category, folder_id, display_name FROM managed_files WHERE id = ? AND deleted_at IS NULL')
        .get(fileId) as
        | { id: string; owner_type: string; category: string; folder_id: string | null; display_name: string }
        | undefined;
      if (!row) continue;
      moduleLabel = resolveOwnerModuleLabel(row.owner_type);
      const origPath = buildManagedFolderPath(db, row.folder_id, row.category);
      db.prepare(
        `UPDATE managed_files
         SET deleted_at = ?, delete_batch_id = ?, original_folder_id = ?, original_path = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(ts, batchId, row.folder_id, origPath, ts, fileId);
      batchItems.push({ entityType: 'file', id: fileId, title: row.display_name });
    }

    const summary =
      batchItems.length === 1
        ? `Moved "${batchItems[0].title}" to Recycle Bin`
        : deletedFolderIds.length > 0 && opts.folderIds.length === 1 && opts.fileIds.length === 0
        ? `Moved folder "${batchItems[0].title}" (${deletedFileIds.length} file${deletedFileIds.length === 1 ? '' : 's'}) to Recycle Bin`
        : `Moved ${batchItems.length} items to Recycle Bin`;

    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, ?, ?, ?, ?, NULL)`
    ).run(batchId, moduleLabel, summary, JSON.stringify(batchItems), ts);

    const primary = batchItems[0];
    const historyId = opts.logChange(
      moduleLabel,
      'delete',
      batchItems.length > 1 ? 'batch' : primary.entityType,
      batchItems.length > 1 ? batchId : primary.id,
      summary,
      { batchId, count: batchItems.length },
      null,
      true,
      batchId
    );

    db.exec('COMMIT;');
    return { batchId, historyId, deletedFolderIds, deletedFileIds, totalCount };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function softDeleteNoteFolder(
  db: DatabaseSync,
  folderId: string,
  logChange: BatchLogFn
): { batchId: string; historyId: string | null; deletedFolderIds: string[]; deletedNoteIds: string[] } {
  const sub = collectActiveNoteSubtree(db, folderId);
  const batchId = newId();
  const ts = nowIso();
  if (sub.folderIds.length === 0) {
    return { batchId, historyId: null, deletedFolderIds: [], deletedNoteIds: [] };
  }

  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];

  db.exec('BEGIN;');
  try {
    for (const fid of sub.folderIds) {
      const row = db
        .prepare('SELECT id, name, parent_id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
        .get(fid) as { id: string; name: string; parent_id: string | null } | undefined;
      if (!row) continue;
      const origPath = buildNoteFolderPath(db, row.parent_id);
      db.prepare(
        `UPDATE note_folders
         SET deleted_at = ?, delete_batch_id = ?, original_parent_id = ?, original_path = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(ts, batchId, row.parent_id, origPath, fid);
      batchItems.push({ entityType: 'note_folder', id: fid, title: row.name });
    }

    for (const nid of sub.noteIds) {
      const row = db
        .prepare('SELECT id, title, folder_id FROM notes WHERE id = ? AND deleted_at IS NULL')
        .get(nid) as { id: string; title: string; folder_id: string | null } | undefined;
      if (!row) continue;
      const origPath = buildNoteFolderPath(db, row.folder_id);
      db.prepare(
        `UPDATE notes
         SET deleted_at = ?, delete_batch_id = ?, original_folder_id = ?, original_path = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(ts, batchId, row.folder_id, origPath, nid);
      batchItems.push({ entityType: 'note', id: nid, title: row.title });
    }

    const rootTitle = batchItems[0]?.title || 'Folder';
    const summary =
      sub.noteIds.length > 0
        ? `Moved note folder "${rootTitle}" and ${sub.noteIds.length} note${sub.noteIds.length === 1 ? '' : 's'} to Recycle Bin`
        : `Moved note folder "${rootTitle}" to Recycle Bin`;

    db.prepare(
      `INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at)
       VALUES (?, 'General Notes', ?, ?, ?, NULL)`
    ).run(batchId, summary, JSON.stringify(batchItems), ts);

    const historyId = logChange(
      'Notes',
      'delete',
      batchItems.length > 1 ? 'batch' : 'note_folder',
      batchItems.length > 1 ? batchId : folderId,
      summary,
      { batchId, count: batchItems.length },
      null,
      true,
      batchId
    );

    db.exec('COMMIT;');
    return { batchId, historyId, deletedFolderIds: sub.folderIds, deletedNoteIds: sub.noteIds };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

/**
 * Unlink a physical blob inside managed filesDir ONLY when zero rows in managed_files
 * (active OR soft-deleted in Recycle Bin) still reference that storage_key.
 */
export function cleanupUnreferencedBlobs(db: DatabaseSync, filesDir: string, storageKeys: Iterable<string>): number {
  let unlinked = 0;
  const uniqueKeys = new Set(Array.from(storageKeys).filter(Boolean));
  for (const key of uniqueKeys) {
    const countRow = db
      .prepare('SELECT COUNT(*) as c FROM managed_files WHERE storage_key = ?')
      .get(key) as { c: number };
    if (countRow.c > 0) continue;
    try {
      const fullPath = resolveSafeManagedPath(filesDir, key);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        unlinked += 1;
      }
    } catch {
      // Never throw on post-commit cleanup; path guard blocks escapes
    }
  }
  return unlinked;
}

/**
 * Permanently delete active or soft-deleted managed files/folders (explicit confirmed Shift+Delete).
 * Preserves shared blobs if another active or recoverable managed_files row still references them.
 */
export function permanentlyDeleteManagedSelection(
  db: DatabaseSync,
  filesDir: string,
  opts: { fileIds: string[]; folderIds: string[] }
): { deletedFolders: number; deletedFiles: number; unlinkedBlobs: number } {
  const folderIds = new Set<string>();
  const fileIds = new Set<string>(opts.fileIds);

  // Collect full subtree (active + soft-deleted children inside selected folders)
  const queue = [...opts.folderIds];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (folderIds.has(cur)) continue;
    folderIds.add(cur);
    const children = db
      .prepare('SELECT id FROM managed_folders WHERE parent_id = ?')
      .all(cur) as Array<{ id: string }>;
    for (const c of children) queue.push(c.id);
    const files = db
      .prepare('SELECT id FROM managed_files WHERE folder_id = ?')
      .all(cur) as Array<{ id: string }>;
    for (const f of files) fileIds.add(f.id);
  }

  const candidateBlobs: string[] = [];
  db.exec('BEGIN;');
  try {
    for (const fid of fileIds) {
      const row = db
        .prepare('SELECT storage_key FROM managed_files WHERE id = ?')
        .get(fid) as { storage_key: string } | undefined;
      if (row?.storage_key) candidateBlobs.push(row.storage_key);
      db.prepare('DELETE FROM managed_files WHERE id = ?').run(fid);
    }
    for (const folderId of folderIds) {
      db.prepare('DELETE FROM managed_folders WHERE id = ?').run(folderId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const unlinkedBlobs = cleanupUnreferencedBlobs(db, filesDir, candidateBlobs);
  return { deletedFolders: folderIds.size, deletedFiles: fileIds.size, unlinkedBlobs };
}

export function getRichBinItems(db: DatabaseSync): RecycleBinItem[] {
  const items: RecycleBinItem[] = [];

  // Reference counts for storage_key so UI can show shared-file awareness
  const refCounts = new Map<string, number>();
  const refRows = db
    .prepare('SELECT storage_key, COUNT(*) as c FROM managed_files GROUP BY storage_key')
    .all() as Array<{ storage_key: string; c: number }>;
  for (const r of refRows) {
    refCounts.set(r.storage_key, r.c);
  }

  // Managed folders (recoverable units)
  const mFolders = db
    .prepare('SELECT * FROM managed_folders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all() as Array<Record<string, unknown>>;
  const deletedMFolderMap = new Map<string, Record<string, unknown>>();
  for (const f of mFolders) deletedMFolderMap.set(String(f.id), f);

  for (const f of mFolders) {
    const id = String(f.id);
    const parentId = f.parent_id ? String(f.parent_id) : null;
    const batchId = f.delete_batch_id ? String(f.delete_batch_id) : null;
    const parentRow = parentId
      ? (db.prepare('SELECT id, name, deleted_at FROM managed_folders WHERE id = ?').get(parentId) as
          | { id: string; name: string; deleted_at: string | null }
          | undefined)
      : undefined;
    const descCount = batchId
      ? (
          db
            .prepare(
              'SELECT COUNT(*) as c FROM managed_files WHERE folder_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?'
            )
            .get(id, batchId) as { c: number }
        ).c +
        (
          db
            .prepare(
              'SELECT COUNT(*) as c FROM managed_folders WHERE parent_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?'
            )
            .get(id, batchId) as { c: number }
        ).c
      : 0;

    const mod = resolveOwnerModuleLabel(String(f.owner_type || ''));
    const origPath = f.original_path
      ? `${mod} / ${String(f.original_path)}`
      : `${mod} / ${String(f.category || 'Files')}`;
    items.push({
      entityType: 'managed_folder',
      id,
      title: String(f.name || 'Folder'),
      originalLocation: origPath,
      deletedAt: String(f.deleted_at),
      sourceModule: mod,
      itemKind: 'folder',
      sizeBytes: null,
      mimeType: 'inode/directory',
      parentId,
      parentEntityType: parentId ? 'managed_folder' : null,
      parentTitle: parentRow?.name || null,
      parentDeleted: Boolean(parentRow?.deleted_at),
      deleteBatchId: batchId,
      descendantCount: descCount,
      ownerType: String(f.owner_type || ''),
      ownerId: String(f.owner_id || ''),
      category: String(f.category || ''),
    });
  }

  // Managed files
  const mFiles = db
    .prepare('SELECT * FROM managed_files WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all() as Array<Record<string, unknown>>;
  for (const f of mFiles) {
    const folderId = f.folder_id ? String(f.folder_id) : null;
    const parentRow = folderId
      ? (db.prepare('SELECT id, name, deleted_at FROM managed_folders WHERE id = ?').get(folderId) as
          | { id: string; name: string; deleted_at: string | null }
          | undefined)
      : undefined;
    const mod = resolveOwnerModuleLabel(String(f.owner_type || ''));
    const origPath = f.original_path
      ? `${mod} / ${String(f.original_path)}`
      : `${mod} / ${String(f.category || 'Files')}`;
    const sk = String(f.storage_key || '');
    items.push({
      entityType: 'file',
      id: String(f.id),
      title: String(f.display_name || 'File'),
      originalLocation: origPath,
      deletedAt: String(f.deleted_at),
      sourceModule: mod,
      itemKind: 'file',
      sizeBytes: Number(f.size_bytes || 0),
      mimeType: String(f.mime_type || 'application/octet-stream'),
      parentId: folderId,
      parentEntityType: folderId ? 'managed_folder' : null,
      parentTitle: parentRow?.name || null,
      parentDeleted: Boolean(parentRow?.deleted_at),
      deleteBatchId: f.delete_batch_id ? String(f.delete_batch_id) : null,
      sharedRefCount: refCounts.get(sk) || 1,
      ownerType: String(f.owner_type || ''),
      ownerId: String(f.owner_id || ''),
      category: String(f.category || ''),
    });
  }

  // Note folders
  const nFolders = db
    .prepare('SELECT * FROM note_folders WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all() as Array<Record<string, unknown>>;
  for (const f of nFolders) {
    const id = String(f.id);
    const parentId = f.parent_id ? String(f.parent_id) : null;
    const batchId = f.delete_batch_id ? String(f.delete_batch_id) : null;
    const parentRow = parentId
      ? (db.prepare('SELECT id, name, deleted_at FROM note_folders WHERE id = ?').get(parentId) as
          | { id: string; name: string; deleted_at: string | null }
          | undefined)
      : undefined;
    const descCount = batchId
      ? (
          db
            .prepare('SELECT COUNT(*) as c FROM notes WHERE folder_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
            .get(id, batchId) as { c: number }
        ).c
      : 0;
    items.push({
      entityType: 'note_folder',
      id,
      title: String(f.name || 'Folder'),
      originalLocation: f.original_path ? String(f.original_path) : 'General Notes',
      deletedAt: String(f.deleted_at),
      sourceModule: 'General Notes',
      itemKind: 'folder',
      sizeBytes: null,
      parentId,
      parentEntityType: parentId ? 'note_folder' : null,
      parentTitle: parentRow?.name || null,
      parentDeleted: Boolean(parentRow?.deleted_at),
      deleteBatchId: batchId,
      descendantCount: descCount,
    });
  }

  // Notes (NEVER safe_notes!)
  const deletedNotes = db
    .prepare('SELECT id, title, folder_id, original_path, deleted_at, delete_batch_id FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all() as Array<Record<string, unknown>>;
  for (const n of deletedNotes) {
    const folderId = n.folder_id ? String(n.folder_id) : null;
    const parentRow = folderId
      ? (db.prepare('SELECT id, name, deleted_at FROM note_folders WHERE id = ?').get(folderId) as
          | { id: string; name: string; deleted_at: string | null }
          | undefined)
      : undefined;
    items.push({
      entityType: 'note',
      id: String(n.id),
      title: String(n.title || 'Untitled Note'),
      originalLocation: n.original_path ? String(n.original_path) : 'General Notes',
      deletedAt: String(n.deleted_at),
      sourceModule: 'General Notes',
      itemKind: 'note',
      sizeBytes: null,
      parentId: folderId,
      parentEntityType: folderId ? 'note_folder' : null,
      parentTitle: parentRow?.name || null,
      parentDeleted: Boolean(parentRow?.deleted_at),
      deleteBatchId: n.delete_batch_id ? String(n.delete_batch_id) : null,
    });
  }

  // Other standard recoverable records
  const simpleQueries: Array<{ entityType: string; sql: string; loc: string; mod: string }> = [
    { entityType: 'task', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM tasks WHERE deleted_at IS NOT NULL', loc: 'Tasks', mod: 'Tasks' },
    { entityType: 'activity', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM planner_activities WHERE deleted_at IS NOT NULL', loc: 'Planner', mod: 'Planner' },
    { entityType: 'event', sql: 'SELECT id, name as title, deleted_at, delete_batch_id FROM calendar_events WHERE deleted_at IS NOT NULL', loc: 'Event Calendar', mod: 'Calendar' },
    { entityType: 'reminder', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM reminders WHERE deleted_at IS NOT NULL', loc: 'Reminders', mod: 'Reminders' },
    { entityType: 'study_section', sql: 'SELECT id, name as title, template_type as category, deleted_at, delete_batch_id FROM study_sections WHERE deleted_at IS NOT NULL', loc: 'Study Hub', mod: 'Study Hub' },
    { entityType: 'study_group', sql: 'SELECT id, name as title, deleted_at, delete_batch_id FROM study_groups WHERE deleted_at IS NOT NULL', loc: 'Study Hub / Group', mod: 'Study Hub' },
    { entityType: 'subject', sql: 'SELECT id, name as title, deleted_at, delete_batch_id FROM academic_subjects WHERE deleted_at IS NOT NULL', loc: 'Study Hub / Subject', mod: 'Study Hub' },
    { entityType: 'academic_unit', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM academic_units WHERE deleted_at IS NOT NULL', loc: 'Study Hub / Unit', mod: 'Study Hub' },
    { entityType: 'study_material_category', sql: 'SELECT id, name as title, owner_type as category, deleted_at, delete_batch_id FROM study_material_categories WHERE deleted_at IS NOT NULL', loc: 'Study Hub / Category', mod: 'Study Hub' },
    { entityType: 'learning_item', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM learning_items WHERE deleted_at IS NOT NULL', loc: 'Skills & Books', mod: 'Other Skills & Books' },
    { entityType: 'project', sql: 'SELECT id, title, deleted_at, delete_batch_id FROM projects WHERE deleted_at IS NOT NULL', loc: 'Projects', mod: 'Projects' },
    { entityType: 'inventory_item', sql: 'SELECT id, name as title, category, deleted_at, delete_batch_id FROM inventory_items WHERE deleted_at IS NOT NULL', loc: 'Tools & Components', mod: 'Tools & Components' },
    { entityType: 'transaction', sql: 'SELECT id, description as title, deleted_at, delete_batch_id FROM financial_transactions WHERE deleted_at IS NOT NULL', loc: 'Money Manager', mod: 'Money Manager' },
    { entityType: 'study_session', sql: 'SELECT id, subject_name as title, deleted_at, delete_batch_id FROM study_sessions WHERE deleted_at IS NOT NULL', loc: 'Activity Log', mod: 'Activity Log' },
    { entityType: 'revision_plan', sql: 'SELECT id, topic_name as title, deleted_at, delete_batch_id FROM revision_plans WHERE deleted_at IS NOT NULL', loc: 'Revision & Review', mod: 'Revision & Review' },
    { entityType: 'resource', sql: 'SELECT id, title, category, deleted_at, delete_batch_id FROM resources WHERE deleted_at IS NOT NULL', loc: 'Resources', mod: 'Resources' },
    { entityType: 'account', sql: 'SELECT id, name as title, account_type as category, deleted_at, delete_batch_id FROM money_accounts WHERE deleted_at IS NOT NULL', loc: 'Money Manager / Accounts', mod: 'Money Manager' },
    { entityType: 'subscription', sql: 'SELECT id, name as title, category, deleted_at, delete_batch_id FROM subscriptions WHERE deleted_at IS NOT NULL', loc: 'Money Manager / Subscriptions', mod: 'Money Manager' },
    { entityType: 'habit', sql: 'SELECT id, name as title, category, deleted_at, delete_batch_id FROM habits WHERE deleted_at IS NOT NULL', loc: 'Habit Tracker', mod: 'Habit Tracker' },
    { entityType: 'category', sql: 'SELECT id, name as title, scope as category, deleted_at, delete_batch_id FROM categories WHERE deleted_at IS NOT NULL', loc: 'Categories', mod: 'Categories' },
    { entityType: 'bloc_chart', sql: 'SELECT id, title, deleted_at, NULL as delete_batch_id FROM bloc_charts WHERE deleted_at IS NOT NULL', loc: 'Bloc / Charts', mod: 'Bloc' },
    { entityType: 'bloc_folder', sql: 'SELECT id, name as title, deleted_at, NULL as delete_batch_id FROM bloc_folders WHERE deleted_at IS NOT NULL', loc: 'Bloc / Folders', mod: 'Bloc' },
  ];

  for (const q of simpleQueries) {
    const rows = db.prepare(q.sql).all() as Array<Record<string, unknown>>;
    for (const r of rows) {
      items.push({
        entityType: q.entityType,
        id: String(r.id),
        title: String(r.title || 'Untitled'),
        originalLocation: r.category ? `${q.loc} / ${String(r.category)}` : q.loc,
        deletedAt: String(r.deleted_at),
        sourceModule: q.mod,
        itemKind: 'record',
        sizeBytes: null,
        deleteBatchId: r.delete_batch_id ? String(r.delete_batch_id) : null,
      });
    }
  }

  return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export interface RestoreRequest {
  entityType: string;
  id: string;
  restoreParent?: boolean;
  /** Explicitly pass null to restore to root/uncategorized, or a folder ID to restore elsewhere */
  targetFolderId?: string | null;
  conflictPolicy?: 'keep_both' | 'rename';
  newName?: string;
  journalPolicy?: 'restore_unmodified_only' | 'force_reattach_all' | 'category_only';
}

export type RestoreResult =
  | {
      ok: true;
      restoredCount: number;
      restoredTitle: string;
      restoredFolderId?: string | null;
      alreadyActive?: boolean;
      reattachedCount?: number;
      skippedModifiedCount?: number;
    }
  | {
      ok: false;
      status: 400 | 404 | 409;
      error: string;
      message: string;
      conflict?: RecycleBinRestoreConflict;
    };

function listManagedDestinationFolders(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  category: string,
  excludeFolderId?: string
): RecycleBinDestinationOption[] {
  const rows = db
    .prepare(
      'SELECT id, name FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND category = ? AND deleted_at IS NULL ORDER BY name ASC'
    )
    .all(ownerType, ownerId, category) as Array<{ id: string; name: string }>;
  return [
    { id: null, label: `${category} (Root / Uncategorized)` },
    ...rows.filter((r) => r.id !== excludeFolderId).map((r) => ({ id: r.id, label: r.name })),
  ];
}

function listNoteDestinationFolders(db: DatabaseSync, excludeFolderId?: string): RecycleBinDestinationOption[] {
  const rows = db
    .prepare('SELECT id, name FROM note_folders WHERE deleted_at IS NULL ORDER BY name ASC')
    .all() as Array<{ id: string; name: string }>;
  return [
    { id: null, label: 'General Notes (Root)' },
    ...rows.filter((r) => r.id !== excludeFolderId).map((r) => ({ id: r.id, label: r.name })),
  ];
}

function restoreManagedAncestorChain(db: DatabaseSync, folderId: string | null): void {
  const visited = new Set<string>();
  let cur = folderId;
  const chain: string[] = [];
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const row = db
      .prepare('SELECT id, parent_id, deleted_at FROM managed_folders WHERE id = ?')
      .get(cur) as { id: string; parent_id: string | null; deleted_at: string | null } | undefined;
    if (!row) break;
    if (row.deleted_at) chain.unshift(row.id);
    cur = row.parent_id;
  }
  for (const id of chain) {
    db.prepare('UPDATE managed_folders SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(
      nowIso(),
      id
    );
  }
}

function restoreNoteAncestorChain(db: DatabaseSync, folderId: string | null): void {
  const visited = new Set<string>();
  let cur = folderId;
  const chain: string[] = [];
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const row = db
      .prepare('SELECT id, parent_id, deleted_at FROM note_folders WHERE id = ?')
      .get(cur) as { id: string; parent_id: string | null; deleted_at: string | null } | undefined;
    if (!row) break;
    if (row.deleted_at) chain.unshift(row.id);
    cur = row.parent_id;
  }
  for (const id of chain) {
    db.prepare('UPDATE note_folders SET deleted_at = NULL, delete_batch_id = NULL WHERE id = ?').run(id);
  }
}

export function restoreBinItem(db: DatabaseSync, req: RestoreRequest): RestoreResult {
  const table = BIN_TABLE_MAP[req.entityType];
  if (!table || !req.id) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Valid entityType and id are required.' };
  }

  // Idempotency guard: if the exact record already exists and is active, return idempotent success
  const activeExisting = db
    .prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .get(req.id) as Record<string, unknown> | undefined;
  if (activeExisting) {
    const activeTitle = String(
      activeExisting.title ||
        activeExisting.name ||
        activeExisting.display_name ||
        activeExisting.topic_name ||
        activeExisting.description ||
        'Record'
    );
    return {
      ok: true,
      restoredCount: 0,
      alreadyActive: true,
      restoredTitle: activeTitle,
    };
  }

  // --- 0A. CATEGORY RESTORE WITH CONFLICT-SAFE JOURNAL ---
  if (req.entityType === 'category') {
    const cat = db
      .prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!cat) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted category not found in Recycle Bin.' };
    }
    const scope = String(cat.scope);
    let targetName =
      req.conflictPolicy === 'rename' && req.newName?.trim() ? req.newName.trim() : String(cat.name);

    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare(
            'SELECT id FROM categories WHERE scope = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?'
          )
          .get(scope, candidate, req.id)
      );

    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(cat.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A category named "${targetName}" already exists in this scope.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A category named "${targetName}" already exists in this scope.`,
            entityType: 'category',
            id: req.id,
            title: String(cat.name),
            suggestedName,
          },
        };
      }
    }

    // Inspect un-restored journal entries
    const batchFilter = cat.delete_batch_id ? String(cat.delete_batch_id) : null;
    const journalRows = (
      batchFilter
        ? db
            .prepare(
              'SELECT * FROM category_deletion_journal WHERE category_id = ? AND batch_id = ? AND restored_at IS NULL'
            )
            .all(req.id, batchFilter)
        : db
            .prepare('SELECT * FROM category_deletion_journal WHERE category_id = ? AND restored_at IS NULL')
            .all(req.id)
    ) as Array<{
      id: string;
      target_table: string;
      record_id: string;
      action: string;
      prev_record_updated_at: string | null;
    }>;

    const unmodified: typeof journalRows = [];
    const modified: typeof journalRows = [];

    for (const j of journalRows) {
      const rec = db
        .prepare(`SELECT id, updated_at, deleted_at FROM ${j.target_table} WHERE id = ?`)
        .get(j.record_id) as { id: string; updated_at: string | null; deleted_at: string | null } | undefined;
      if (!rec) continue;
      if (j.action === 'soft_deleted') {
        if (rec.deleted_at && (!j.prev_record_updated_at || rec.updated_at === j.prev_record_updated_at)) {
          unmodified.push(j);
        } else {
          modified.push(j);
        }
      } else {
        if (!rec.deleted_at && j.prev_record_updated_at && rec.updated_at === j.prev_record_updated_at) {
          unmodified.push(j);
        } else {
          modified.push(j);
        }
      }
    }

    if (modified.length > 0 && !req.journalPolicy) {
      return {
        ok: false,
        status: 409,
        error: 'JOURNAL_CONFLICT',
        message: `${modified.length} linked record(s) were edited after "${String(cat.name)}" was deleted. Choose whether to restore unmodified links only, force-reattach all, or restore the category alone.`,
        conflict: {
          error: 'JOURNAL_CONFLICT',
          message: `${modified.length} linked record(s) were modified after category deletion.`,
          entityType: 'category',
          id: req.id,
          title: String(cat.name),
          modifiedDependentCount: modified.length,
          unmodifiedDependentCount: unmodified.length,
        },
      };
    }

    const policy = req.journalPolicy || 'restore_unmodified_only';
    const ts = nowIso();
    let reattachedCount = 0;

    const idCol = scope === 'payment_method' ? 'payment_method_id' : 'category_id';
    const nameCol = scope === 'payment_method' ? 'payment_method' : 'category';

    db.exec('BEGIN;');
    try {
      db.prepare(
        'UPDATE categories SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?'
      ).run(targetName, ts, req.id);
      db.prepare('UPDATE category_seed_registry SET user_deleted = 0 WHERE category_id = ?').run(req.id);

      const toProcess =
        policy === 'category_only'
          ? []
          : policy === 'force_reattach_all'
            ? [...unmodified, ...modified]
            : unmodified;

      for (const j of toProcess) {
        if (j.action === 'soft_deleted') {
          db.prepare(
            `UPDATE ${j.target_table} SET deleted_at = NULL, delete_batch_id = NULL, ${idCol} = ?, ${nameCol} = ?, updated_at = ? WHERE id = ?`
          ).run(req.id, targetName, ts, j.record_id);
        } else {
          db.prepare(
            `UPDATE ${j.target_table} SET ${idCol} = ?, ${nameCol} = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`
          ).run(req.id, targetName, ts, j.record_id);
        }
        db.prepare('UPDATE category_deletion_journal SET restored_at = ? WHERE id = ?').run(ts, j.id);
        reattachedCount += 1;
      }

      if (policy !== 'force_reattach_all') {
        // Close out remaining journal rows for this batch so repeat restores don't keep prompting
        for (const j of journalRows) {
          db.prepare('UPDATE category_deletion_journal SET restored_at = COALESCE(restored_at, ?) WHERE id = ?').run(
            ts,
            j.id
          );
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    return {
      ok: true,
      restoredCount: 1 + reattachedCount,
      restoredTitle: targetName,
      reattachedCount,
      skippedModifiedCount: policy === 'restore_unmodified_only' ? modified.length : 0,
    };
  }

  // --- 0B. FINANCIAL ACCOUNT RESTORE ---
  if (req.entityType === 'account') {
    const acct = db
      .prepare('SELECT * FROM money_accounts WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!acct) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted account not found in Recycle Bin.' };
    }
    let targetName =
      req.conflictPolicy === 'rename' && req.newName?.trim() ? req.newName.trim() : String(acct.name);
    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare('SELECT id FROM money_accounts WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
          .get(candidate, req.id)
      );
    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(acct.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `An account named "${targetName}" already exists.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `An account named "${targetName}" already exists.`,
            entityType: 'account',
            id: req.id,
            title: String(acct.name),
            suggestedName,
          },
        };
      }
    }

    const batchId = acct.delete_batch_id ? String(acct.delete_batch_id) : null;
    const journalRows = (
      batchId
        ? db
            .prepare(
              'SELECT * FROM account_deletion_journal WHERE account_id = ? AND batch_id = ? AND restored_at IS NULL'
            )
            .all(req.id, batchId)
        : []
    ) as Array<{
      id: string;
      target_table: string;
      record_id: string;
      field_name: string;
      action: string;
      prev_account_id: string | null;
      prev_record_updated_at: string | null;
    }>;

    const ts = nowIso();
    let restoredLinked = 0;

    db.exec('BEGIN;');
    try {
      db.prepare(
        'UPDATE money_accounts SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?'
      ).run(targetName, ts, req.id);

      for (const j of journalRows) {
        if (j.action === 'soft_deleted' && j.target_table === 'financial_transactions') {
          const res = db
            .prepare(
              'UPDATE financial_transactions SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL'
            )
            .run(ts, j.record_id);
          restoredLinked += Number(res.changes || 0);
        } else if (j.action === 'unlinked_and_paused' && j.target_table === 'subscriptions') {
          db.prepare(
            'UPDATE subscriptions SET account_id = ?, active = 1, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND account_id IS NULL'
          ).run(req.id, ts, j.record_id);
        } else if (j.action === 'reassigned' && j.prev_account_id) {
          const rec = db
            .prepare(`SELECT updated_at, deleted_at FROM ${j.target_table} WHERE id = ?`)
            .get(j.record_id) as { updated_at: string | null; deleted_at: string | null } | undefined;
          if (rec && !rec.deleted_at && (!j.prev_record_updated_at || rec.updated_at === j.prev_record_updated_at)) {
            db.prepare(`UPDATE ${j.target_table} SET ${j.field_name} = ?, updated_at = ? WHERE id = ?`).run(
              j.prev_account_id,
              ts,
              j.record_id
            );
          }
        }
        db.prepare('UPDATE account_deletion_journal SET restored_at = ? WHERE id = ?').run(ts, j.id);
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    return {
      ok: true,
      restoredCount: 1 + restoredLinked,
      restoredTitle: targetName,
      reattachedCount: restoredLinked,
    };
  }

  // --- 1. MANAGED FILE RESTORE ---
  if (req.entityType === 'file') {
    const file = db
      .prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!file) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted file not found in Recycle Bin.' };
    }

    const ownerType = String(file.owner_type);
    const ownerId = String(file.owner_id);
    const category = String(file.category);
    const origFolderId = file.folder_id ? String(file.folder_id) : null;
    let destFolderId: string | null = req.targetFolderId !== undefined ? req.targetFolderId : origFolderId;

    // Validate destination / parent folder existence
    if (destFolderId) {
      const parent = db
        .prepare('SELECT id, name, deleted_at FROM managed_folders WHERE id = ?')
        .get(destFolderId) as { id: string; name: string; deleted_at: string | null } | undefined;
      if (!parent || parent.deleted_at) {
        if (parent && parent.deleted_at && req.restoreParent) {
          // Will restore parent chain inside transaction below
        } else {
          return {
            ok: false,
            status: 409,
            error: 'PARENT_DELETED',
            message: parent
              ? `Original folder "${parent.name}" is also in the Recycle Bin. Restore the parent folder or choose another destination.`
              : 'Original folder no longer exists. Choose an available destination folder.',
            conflict: {
              error: 'PARENT_DELETED',
              message: parent
                ? `Original folder "${parent.name}" is also in the Recycle Bin.`
                : 'Original folder no longer exists.',
              entityType: 'file',
              id: req.id,
              title: String(file.display_name),
              parentEntityType: parent ? 'managed_folder' : null,
              parentId: parent?.id || null,
              parentTitle: parent?.name || null,
              availableDestinations: listManagedDestinationFolders(db, ownerType, ownerId, category),
            },
          };
        }
      }
    }

    // Check duplicate name collision in target folder (NEVER silently overwrite!)
    let targetName = req.conflictPolicy === 'rename' && req.newName?.trim()
      ? req.newName.trim()
      : String(file.display_name);

    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare(
            `SELECT id FROM managed_files
             WHERE owner_type = ? AND owner_id = ? AND category = ?
               AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?)
               AND deleted_at IS NULL AND id != ?`
          )
          .get(ownerType, ownerId, category, destFolderId || '', candidate, req.id)
      );

    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, false);
      } else {
        const suggestedName = generateUniqueName(String(file.display_name), hasDup, false);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A file named "${targetName}" already exists in this folder.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A file named "${targetName}" already exists in this folder.`,
            entityType: 'file',
            id: req.id,
            title: String(file.display_name),
            suggestedName,
            availableDestinations: listManagedDestinationFolders(db, ownerType, ownerId, category),
          },
        };
      }
    }

    db.exec('BEGIN;');
    try {
      if (destFolderId && req.restoreParent) {
        restoreManagedAncestorChain(db, destFolderId);
      }
      db.prepare(
        `UPDATE managed_files
         SET deleted_at = NULL, delete_batch_id = NULL, folder_id = ?, display_name = ?, updated_at = ?
         WHERE id = ?`
      ).run(destFolderId, targetName, nowIso(), req.id);
      db.exec('COMMIT;');
      return { ok: true, restoredCount: 1, restoredTitle: targetName, restoredFolderId: destFolderId };
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // --- 2. MANAGED FOLDER SUBTREE RESTORE ---
  if (req.entityType === 'managed_folder') {
    const folder = db
      .prepare('SELECT * FROM managed_folders WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!folder) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted folder not found in Recycle Bin.' };
    }

    const ownerType = String(folder.owner_type);
    const ownerId = String(folder.owner_id);
    const category = String(folder.category);
    const batchId = folder.delete_batch_id ? String(folder.delete_batch_id) : null;
    const origParentId = folder.parent_id ? String(folder.parent_id) : null;
    const destParentId: string | null = req.targetFolderId !== undefined ? req.targetFolderId : origParentId;

    if (destParentId) {
      const parent = db
        .prepare('SELECT id, name, deleted_at FROM managed_folders WHERE id = ?')
        .get(destParentId) as { id: string; name: string; deleted_at: string | null } | undefined;
      if (!parent || parent.deleted_at) {
        if (!(parent && parent.deleted_at && req.restoreParent)) {
          return {
            ok: false,
            status: 409,
            error: 'PARENT_DELETED',
            message: parent
              ? `Parent folder "${parent.name}" is also in the Recycle Bin.`
              : 'Original parent folder no longer exists.',
            conflict: {
              error: 'PARENT_DELETED',
              message: parent
                ? `Parent folder "${parent.name}" is also in the Recycle Bin.`
                : 'Original parent folder no longer exists.',
              entityType: 'managed_folder',
              id: req.id,
              title: String(folder.name),
              parentEntityType: parent ? 'managed_folder' : null,
              parentId: parent?.id || null,
              parentTitle: parent?.name || null,
              availableDestinations: listManagedDestinationFolders(db, ownerType, ownerId, category, req.id),
            },
          };
        }
      }
    }

    let targetName = req.conflictPolicy === 'rename' && req.newName?.trim()
      ? req.newName.trim()
      : String(folder.name);

    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare(
            `SELECT id FROM managed_folders
             WHERE owner_type = ? AND owner_id = ? AND category = ?
               AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?)
               AND deleted_at IS NULL AND id != ?`
          )
          .get(ownerType, ownerId, category, destParentId || '', candidate, req.id)
      );

    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(folder.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A folder named "${targetName}" already exists here.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A folder named "${targetName}" already exists here.`,
            entityType: 'managed_folder',
            id: req.id,
            title: String(folder.name),
            suggestedName,
            availableDestinations: listManagedDestinationFolders(db, ownerType, ownerId, category, req.id),
          },
        };
      }
    }

    // Collect ONLY descendants deleted in the same deletion batch (never revive previously deleted items!)
    const subtreeFolderIds = new Set<string>([req.id]);
    const subtreeFileIds: string[] = [];
    if (batchId) {
      const queue = [req.id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const childFolders = db
          .prepare('SELECT id FROM managed_folders WHERE parent_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .all(cur, batchId) as Array<{ id: string }>;
        for (const cf of childFolders) {
          if (!subtreeFolderIds.has(cf.id)) {
            subtreeFolderIds.add(cf.id);
            queue.push(cf.id);
          }
        }
        const childFiles = db
          .prepare('SELECT id FROM managed_files WHERE folder_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .all(cur, batchId) as Array<{ id: string }>;
        for (const f of childFiles) subtreeFileIds.push(f.id);
      }
    }

    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      if (destParentId && req.restoreParent) {
        restoreManagedAncestorChain(db, destParentId);
      }
      db.prepare(
        `UPDATE managed_folders
         SET deleted_at = NULL, delete_batch_id = NULL, parent_id = ?, name = ?, updated_at = ?
         WHERE id = ?`
      ).run(destParentId, targetName, ts, req.id);

      for (const fid of subtreeFolderIds) {
        if (fid === req.id) continue;
        db.prepare('UPDATE managed_folders SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(
          ts,
          fid
        );
      }
      for (const fileId of subtreeFileIds) {
        db.prepare('UPDATE managed_files SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(
          ts,
          fileId
        );
      }
      db.exec('COMMIT;');
      return {
        ok: true,
        restoredCount: subtreeFolderIds.size + subtreeFileIds.length,
        restoredTitle: targetName,
        restoredFolderId: destParentId,
      };
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // --- 3. NOTE RESTORE ---
  if (req.entityType === 'note') {
    const note = db
      .prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!note) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted note not found in Recycle Bin.' };
    }
    const origFolderId = note.folder_id ? String(note.folder_id) : null;
    const destFolderId = req.targetFolderId !== undefined ? req.targetFolderId : origFolderId;

    if (destFolderId) {
      const parent = db
        .prepare('SELECT id, name, deleted_at FROM note_folders WHERE id = ?')
        .get(destFolderId) as { id: string; name: string; deleted_at: string | null } | undefined;
      if (!parent || parent.deleted_at) {
        if (!(parent && parent.deleted_at && req.restoreParent)) {
          return {
            ok: false,
            status: 409,
            error: 'PARENT_DELETED',
            message: parent
              ? `Note folder "${parent.name}" is also in the Recycle Bin.`
              : 'Original note folder no longer exists.',
            conflict: {
              error: 'PARENT_DELETED',
              message: parent
                ? `Note folder "${parent.name}" is also in the Recycle Bin.`
                : 'Original note folder no longer exists.',
              entityType: 'note',
              id: req.id,
              title: String(note.title),
              parentEntityType: parent ? 'note_folder' : null,
              parentId: parent?.id || null,
              parentTitle: parent?.name || null,
              availableDestinations: listNoteDestinationFolders(db),
            },
          };
        }
      }
    }

    let targetTitle = req.conflictPolicy === 'rename' && req.newName?.trim()
      ? req.newName.trim()
      : String(note.title);

    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare(
            `SELECT id FROM notes WHERE COALESCE(folder_id, '') = ? AND LOWER(title) = LOWER(?) AND deleted_at IS NULL AND id != ?`
          )
          .get(destFolderId || '', candidate, req.id)
      );

    if (hasDup(targetTitle)) {
      if (req.conflictPolicy === 'keep_both') {
        targetTitle = generateUniqueName(targetTitle, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(note.title), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A note titled "${targetTitle}" already exists in this folder.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A note titled "${targetTitle}" already exists in this folder.`,
            entityType: 'note',
            id: req.id,
            title: String(note.title),
            suggestedName,
            availableDestinations: listNoteDestinationFolders(db),
          },
        };
      }
    }

    db.exec('BEGIN;');
    try {
      if (destFolderId && req.restoreParent) restoreNoteAncestorChain(db, destFolderId);
      db.prepare('UPDATE notes SET deleted_at = NULL, delete_batch_id = NULL, folder_id = ?, title = ?, updated_at = ? WHERE id = ?').run(
        destFolderId,
        targetTitle,
        nowIso(),
        req.id
      );
      db.exec('COMMIT;');
      return { ok: true, restoredCount: 1, restoredTitle: targetTitle, restoredFolderId: destFolderId };
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // --- 4. NOTE FOLDER SUBTREE RESTORE ---
  if (req.entityType === 'note_folder') {
    const folder = db
      .prepare('SELECT * FROM note_folders WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!folder) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted note folder not found.' };
    }
    const batchId = folder.delete_batch_id ? String(folder.delete_batch_id) : null;
    const origParentId = folder.parent_id ? String(folder.parent_id) : null;
    const destParentId = req.targetFolderId !== undefined ? req.targetFolderId : origParentId;

    if (destParentId) {
      const parent = db
        .prepare('SELECT id, name, deleted_at FROM note_folders WHERE id = ?')
        .get(destParentId) as { id: string; name: string; deleted_at: string | null } | undefined;
      if (!parent || parent.deleted_at) {
        if (!(parent && parent.deleted_at && req.restoreParent)) {
          return {
            ok: false,
            status: 409,
            error: 'PARENT_DELETED',
            message: parent ? `Parent note folder "${parent.name}" is also deleted.` : 'Original parent folder no longer exists.',
            conflict: {
              error: 'PARENT_DELETED',
              message: parent ? `Parent note folder "${parent.name}" is also deleted.` : 'Original parent folder no longer exists.',
              entityType: 'note_folder',
              id: req.id,
              title: String(folder.name),
              parentEntityType: parent ? 'note_folder' : null,
              parentId: parent?.id || null,
              parentTitle: parent?.name || null,
              availableDestinations: listNoteDestinationFolders(db, req.id),
            },
          };
        }
      }
    }

    let targetName = req.conflictPolicy === 'rename' && req.newName?.trim()
      ? req.newName.trim()
      : String(folder.name);

    const hasDup = (candidate: string) =>
      Boolean(
        db
          .prepare(
            `SELECT id FROM note_folders WHERE COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
          )
          .get(destParentId || '', candidate, req.id)
      );

    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(folder.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A note folder named "${targetName}" already exists here.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A note folder named "${targetName}" already exists here.`,
            entityType: 'note_folder',
            id: req.id,
            title: String(folder.name),
            suggestedName,
            availableDestinations: listNoteDestinationFolders(db, req.id),
          },
        };
      }
    }

    const subtreeFolders = new Set<string>([req.id]);
    const subtreeNotes: string[] = [];
    if (batchId) {
      const queue = [req.id];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const cFolders = db
          .prepare('SELECT id FROM note_folders WHERE parent_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .all(cur, batchId) as Array<{ id: string }>;
        for (const cf of cFolders) {
          if (!subtreeFolders.has(cf.id)) {
            subtreeFolders.add(cf.id);
            queue.push(cf.id);
          }
        }
        const cNotes = db
          .prepare('SELECT id FROM notes WHERE folder_id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .all(cur, batchId) as Array<{ id: string }>;
        for (const n of cNotes) subtreeNotes.push(n.id);
      }
    }

    db.exec('BEGIN;');
    try {
      if (destParentId && req.restoreParent) restoreNoteAncestorChain(db, destParentId);
      db.prepare('UPDATE note_folders SET deleted_at = NULL, delete_batch_id = NULL, parent_id = ?, name = ? WHERE id = ?').run(
        destParentId,
        targetName,
        req.id
      );
      for (const fid of subtreeFolders) {
        if (fid === req.id) continue;
        db.prepare('UPDATE note_folders SET deleted_at = NULL, delete_batch_id = NULL WHERE id = ?').run(fid);
      }
      for (const nid of subtreeNotes) {
        db.prepare('UPDATE notes SET deleted_at = NULL, delete_batch_id = NULL WHERE id = ?').run(nid);
      }
      db.exec('COMMIT;');
      return {
        ok: true,
        restoredCount: subtreeFolders.size + subtreeNotes.length,
        restoredTitle: targetName,
        restoredFolderId: destParentId,
      };
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  // --- 4B. STUDY HUB HIERARCHY RESTORES (SECTIONS, GROUPS, SUBJECTS, UNITS, MATERIAL CATEGORIES) ---
  if (req.entityType === 'study_section') {
    const sec = db
      .prepare('SELECT * FROM study_sections WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!sec) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted section not found in Recycle Bin.' };
    }
    let targetName =
      req.conflictPolicy === 'rename' && req.newName?.trim() ? req.newName.trim() : String(sec.name);
    const hasDup = (cand: string) =>
      Boolean(
        db
          .prepare('SELECT id FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
          .get(cand, req.id)
      );
    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(sec.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A Study Hub section named "${targetName}" already exists.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A Study Hub section named "${targetName}" already exists.`,
            entityType: 'study_section',
            id: req.id,
            title: String(sec.name),
            suggestedName,
          },
        };
      }
    }
    const batchId = sec.delete_batch_id ? String(sec.delete_batch_id) : null;
    const ts = nowIso();
    let restoredCount = 1;
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
        targetName,
        ts,
        req.id
      );
      if (batchId) {
        for (const tbl of ['study_groups', 'academic_subjects', 'academic_units', 'study_material_categories', 'managed_folders', 'managed_files']) {
          const cols = new Set(
            (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          const sql = cols.has('updated_at')
            ? `UPDATE ${tbl} SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL`
            : `UPDATE ${tbl} SET deleted_at = NULL, delete_batch_id = NULL WHERE delete_batch_id = ? AND deleted_at IS NOT NULL`;
          const r = cols.has('updated_at') ? db.prepare(sql).run(ts, batchId) : db.prepare(sql).run(batchId);
          restoredCount += Number(r.changes || 0);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    return { ok: true, restoredCount, restoredTitle: targetName };
  }

  if (req.entityType === 'study_group') {
    const grp = db
      .prepare('SELECT * FROM study_groups WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!grp) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted group not found in Recycle Bin.' };
    }
    const secId = String(grp.section_id);
    const parentSec = db.prepare('SELECT id, name, deleted_at FROM study_sections WHERE id = ?').get(secId) as
      | { id: string; name: string; deleted_at: string | null }
      | undefined;
    if (!parentSec || parentSec.deleted_at) {
      if (!(parentSec && parentSec.deleted_at && req.restoreParent)) {
        return {
          ok: false,
          status: 409,
          error: 'PARENT_DELETED',
          message: parentSec
            ? `Section "${parentSec.name}" is also in the Recycle Bin. Restore it first or confirm restoring parent.`
            : 'Parent Study Hub section no longer exists.',
          conflict: {
            error: 'PARENT_DELETED',
            message: parentSec ? `Section "${parentSec.name}" is also in the Recycle Bin.` : 'Parent section missing.',
            entityType: 'study_group',
            id: req.id,
            title: String(grp.name),
            parentEntityType: parentSec ? 'study_section' : null,
            parentId: parentSec?.id || null,
            parentTitle: parentSec?.name || null,
          },
        };
      }
    }
    let targetName =
      req.conflictPolicy === 'rename' && req.newName?.trim() ? req.newName.trim() : String(grp.name);
    const hasDup = (cand: string) =>
      Boolean(
        db
          .prepare('SELECT id FROM study_groups WHERE section_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
          .get(secId, cand, req.id)
      );
    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(String(grp.name), hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `A group named "${targetName}" already exists in this section.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `A group named "${targetName}" already exists in this section.`,
            entityType: 'study_group',
            id: req.id,
            title: String(grp.name),
            suggestedName,
          },
        };
      }
    }
    const batchId = grp.delete_batch_id ? String(grp.delete_batch_id) : null;
    const ts = nowIso();
    let restoredCount = 1;
    db.exec('BEGIN;');
    try {
      if (parentSec?.deleted_at && req.restoreParent) {
        db.prepare('UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, secId);
        restoredCount += 1;
      }
      db.prepare('UPDATE study_groups SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
        targetName,
        ts,
        req.id
      );
      if (batchId) {
        for (const tbl of ['academic_subjects', 'academic_units', 'study_material_categories', 'managed_folders', 'managed_files']) {
          const r = db
            .prepare(`UPDATE ${tbl} SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL`)
            .run(ts, batchId);
          restoredCount += Number(r.changes || 0);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    return { ok: true, restoredCount, restoredTitle: targetName };
  }

  if (req.entityType === 'subject') {
    const subj = db
      .prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!subj) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted subject not found in Recycle Bin.' };
    }
    const secId = subj.section_id ? String(subj.section_id) : null;
    const grpId = subj.group_id ? String(subj.group_id) : null;
    if (secId) {
      const pSec = db.prepare('SELECT id, name, deleted_at FROM study_sections WHERE id = ?').get(secId) as
        | { id: string; name: string; deleted_at: string | null }
        | undefined;
      if (pSec?.deleted_at && !req.restoreParent) {
        return {
          ok: false,
          status: 409,
          error: 'PARENT_DELETED',
          message: `Parent section "${pSec.name}" is in Recycle Bin.`,
          conflict: {
            error: 'PARENT_DELETED',
            message: `Parent section "${pSec.name}" is in Recycle Bin.`,
            entityType: 'subject',
            id: req.id,
            title: String(subj.name),
            parentEntityType: 'study_section',
            parentId: pSec.id,
            parentTitle: pSec.name,
          },
        };
      }
    }
    const batchId = subj.delete_batch_id ? String(subj.delete_batch_id) : null;
    const ts = nowIso();
    let restoredCount = 1;
    db.exec('BEGIN;');
    try {
      if (secId && req.restoreParent) {
        db.prepare('UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, secId);
      }
      if (grpId && req.restoreParent) {
        db.prepare('UPDATE study_groups SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, grpId);
      }
      db.prepare('UPDATE academic_subjects SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(
        ts,
        req.id
      );
      if (batchId) {
        for (const tbl of ['academic_units', 'study_material_categories', 'managed_folders', 'managed_files']) {
          const r = db
            .prepare(`UPDATE ${tbl} SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL`)
            .run(ts, batchId);
          restoredCount += Number(r.changes || 0);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    return { ok: true, restoredCount, restoredTitle: String(subj.name) };
  }

  if (req.entityType === 'academic_unit' || req.entityType === 'unit') {
    const unit = db
      .prepare('SELECT * FROM academic_units WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!unit) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted unit/topic not found in Recycle Bin.' };
    }
    const subj = db
      .prepare('SELECT id, name, section_id, group_id, deleted_at FROM academic_subjects WHERE id = ?')
      .get(String(unit.subject_id)) as
      | { id: string; name: string; section_id: string | null; group_id: string | null; deleted_at: string | null }
      | undefined;
    if (!subj || subj.deleted_at) {
      if (!(subj && subj.deleted_at && req.restoreParent)) {
        return {
          ok: false,
          status: 409,
          error: 'PARENT_DELETED',
          message: subj ? `Subject "${subj.name}" is in Recycle Bin.` : 'Parent subject no longer exists.',
          conflict: {
            error: 'PARENT_DELETED',
            message: subj ? `Subject "${subj.name}" is in Recycle Bin.` : 'Parent subject missing.',
            entityType: 'academic_unit',
            id: req.id,
            title: String(unit.title),
            parentEntityType: subj ? 'subject' : null,
            parentId: subj?.id || null,
            parentTitle: subj?.name || null,
          },
        };
      }
    }
    const batchId = unit.delete_batch_id ? String(unit.delete_batch_id) : null;
    const ts = nowIso();
    let restoredCount = 1;
    db.exec('BEGIN;');
    try {
      if (subj?.deleted_at && req.restoreParent) {
        if (subj.section_id) {
          db.prepare('UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, subj.section_id);
        }
        if (subj.group_id) {
          db.prepare('UPDATE study_groups SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, subj.group_id);
        }
        db.prepare('UPDATE academic_subjects SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(ts, subj.id);
      }
      db.prepare('UPDATE academic_units SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?').run(
        ts,
        req.id
      );
      if (batchId) {
        for (const tbl of ['academic_units', 'study_material_categories', 'managed_folders', 'managed_files']) {
          const r = db
            .prepare(`UPDATE ${tbl} SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL`)
            .run(ts, batchId);
          restoredCount += Number(r.changes || 0);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    return { ok: true, restoredCount, restoredTitle: String(unit.title) };
  }

  if (req.entityType === 'study_material_category') {
    const mc = db
      .prepare('SELECT * FROM study_material_categories WHERE id = ? AND deleted_at IS NOT NULL')
      .get(req.id) as Record<string, unknown> | undefined;
    if (!mc) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted material category not found in Recycle Bin.' };
    }
    const ownerType = String(mc.owner_type);
    const ownerId = String(mc.owner_id);
    const oldName = String(mc.name);
    let targetName =
      req.conflictPolicy === 'rename' && req.newName?.trim() ? req.newName.trim() : oldName;
    const hasDup = (cand: string) =>
      Boolean(
        db
          .prepare(
            'SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?'
          )
          .get(ownerType, ownerId, cand, req.id)
      );
    if (hasDup(targetName)) {
      if (req.conflictPolicy === 'keep_both') {
        targetName = generateUniqueName(targetName, hasDup, true);
      } else {
        const suggestedName = generateUniqueName(oldName, hasDup, true);
        return {
          ok: false,
          status: 409,
          error: 'NAME_CONFLICT',
          message: `Category "${targetName}" already exists in this workspace.`,
          conflict: {
            error: 'NAME_CONFLICT',
            message: `Category "${targetName}" already exists in this workspace.`,
            entityType: 'study_material_category',
            id: req.id,
            title: oldName,
            suggestedName,
          },
        };
      }
    }
    const batchId = mc.delete_batch_id ? String(mc.delete_batch_id) : null;
    const ts = nowIso();
    let restoredCount = 1;
    db.exec('BEGIN;');
    try {
      db.prepare(
        'UPDATE study_material_categories SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?'
      ).run(targetName, ts, req.id);
      if (batchId) {
        const f1 = db
          .prepare(
            'UPDATE managed_folders SET deleted_at = NULL, delete_batch_id = NULL, category = ?, material_category_id = ?, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL'
          )
          .run(targetName, req.id, ts, batchId);
        const f2 = db
          .prepare(
            'UPDATE managed_files SET deleted_at = NULL, delete_batch_id = NULL, category = ?, material_category_id = ?, updated_at = ? WHERE delete_batch_id = ? AND deleted_at IS NOT NULL'
          )
          .run(targetName, req.id, ts, batchId);
        restoredCount += Number(f1.changes || 0) + Number(f2.changes || 0);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    return { ok: true, restoredCount, restoredTitle: targetName };
  }

  // --- 5. ALL OTHER STANDARD RECOVERABLE RECORDS ---
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).get(req.id) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Record not found in Recycle Bin.' };
  }
  const ts = nowIso();
  const cols = new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
  );
  const updateSql = cols.has('updated_at')
    ? `UPDATE ${table} SET deleted_at = NULL, delete_batch_id = NULL, updated_at = ? WHERE id = ?`
    : `UPDATE ${table} SET deleted_at = NULL, delete_batch_id = NULL WHERE id = ?`;

  db.exec('BEGIN;');
  try {
    if (cols.has('updated_at')) {
      db.prepare(updateSql).run(ts, req.id);
    } else {
      db.prepare(updateSql).run(req.id);
    }
    if (req.entityType === 'task' || req.entityType === 'event' || req.entityType === 'activity') {
      restoreRemindersForRestoredSource(db, req.entityType, req.id);
    } else if (req.entityType === 'revision_plan') {
      restoreRemindersForRestoredSource(db, 'revision', req.id);
    } else if (req.entityType === 'resource' && Number(row.show_in_important_links || 0) === 1) {
      const existingLink = db.prepare('SELECT id FROM important_links WHERE resource_id = ?').get(req.id);
      if (!existingLink) {
        db.prepare('INSERT INTO important_links (id, title, url, resource_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
          newId(),
          String(row.title || 'Link'),
          String(row.url || ''),
          req.id,
          ts
        );
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  const title = String(row.title || row.name || row.topic_name || row.description || 'Record');
  return { ok: true, restoredCount: 1, restoredTitle: title };
}

/**
 * Atomically undo a deletion batch (restoring exact files/folders/records deleted in that batch
 * without reviving unrelated items or silently overwriting active name conflicts).
 */
export function undoDeletionBatch(db: DatabaseSync, batchId: string): { restoredCount: number; summary: string } {
  const batch = db
    .prepare('SELECT * FROM deletion_batches WHERE id = ?')
    .get(batchId) as { id: string; summary: string; items_json: string; undone_at: string | null } | undefined;
  if (!batch) {
    throw new Error('Deletion batch not found.');
  }
  if (batch.undone_at) {
    return { restoredCount: 0, summary: batch.summary };
  }

  let items: Array<{ entityType: string; id: string }> = [];
  try {
    items = JSON.parse(batch.items_json) as Array<{ entityType: string; id: string }>;
  } catch {
    items = [];
  }

  // Restore parents/sections/folders before children/files/notes so parents are active first
  const priority = (t: string) =>
    t === 'study_section'
      ? 0
      : t === 'study_group'
      ? 1
      : t === 'subject'
      ? 2
      : t === 'academic_unit'
      ? 3
      : t === 'study_material_category'
      ? 4
      : t === 'managed_folder' || t === 'note_folder'
      ? 5
      : 6;
  items.sort((a, b) => priority(a.entityType) - priority(b.entityType));

  let restoredCount = 0;
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    for (const item of items) {
      const table = BIN_TABLE_MAP[item.entityType];
      if (!table) continue;

      if (item.entityType === 'file') {
        const f = db
          .prepare('SELECT id, owner_type, owner_id, category, folder_id, display_name FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .get(item.id, batchId) as
          | { id: string; owner_type: string; owner_id: string; category: string; folder_id: string | null; display_name: string }
          | undefined;
        if (!f) continue;
        const safeName = generateUniqueName(
          f.display_name,
          (cand) =>
            Boolean(
              db
                .prepare(
                  `SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
                )
                .get(f.owner_type, f.owner_id, f.category, f.folder_id || '', cand, f.id)
            ),
          false
        );
        db.prepare('UPDATE managed_files SET deleted_at = NULL, delete_batch_id = NULL, display_name = ?, updated_at = ? WHERE id = ?').run(
          safeName,
          ts,
          f.id
        );
        restoredCount += 1;
      } else if (item.entityType === 'managed_folder') {
        const f = db
          .prepare('SELECT id, owner_type, owner_id, category, parent_id, name FROM managed_folders WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .get(item.id, batchId) as
          | { id: string; owner_type: string; owner_id: string; category: string; parent_id: string | null; name: string }
          | undefined;
        if (!f) continue;
        const safeName = generateUniqueName(
          f.name,
          (cand) =>
            Boolean(
              db
                .prepare(
                  `SELECT id FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
                )
                .get(f.owner_type, f.owner_id, f.category, f.parent_id || '', cand, f.id)
            ),
          true
        );
        db.prepare('UPDATE managed_folders SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
          safeName,
          ts,
          f.id
        );
        restoredCount += 1;
      } else if (item.entityType === 'study_section') {
        const s = db
          .prepare('SELECT id, name FROM study_sections WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .get(item.id, batchId) as { id: string; name: string } | undefined;
        if (!s) continue;
        const safeName = generateUniqueName(
          s.name,
          (cand) =>
            Boolean(
              db
                .prepare('SELECT id FROM study_sections WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
                .get(cand, s.id)
            ),
          true
        );
        db.prepare('UPDATE study_sections SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
          safeName,
          ts,
          s.id
        );
        restoredCount += 1;
      } else if (item.entityType === 'study_group') {
        const g = db
          .prepare('SELECT id, section_id, name FROM study_groups WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .get(item.id, batchId) as { id: string; section_id: string; name: string } | undefined;
        if (!g) continue;
        const safeName = generateUniqueName(
          g.name,
          (cand) =>
            Boolean(
              db
                .prepare('SELECT id FROM study_groups WHERE section_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
                .get(g.section_id, cand, g.id)
            ),
          true
        );
        db.prepare('UPDATE study_groups SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
          safeName,
          ts,
          g.id
        );
        restoredCount += 1;
      } else if (item.entityType === 'study_material_category') {
        const c = db
          .prepare('SELECT id, owner_type, owner_id, name FROM study_material_categories WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?')
          .get(item.id, batchId) as { id: string; owner_type: string; owner_id: string; name: string } | undefined;
        if (!c) continue;
        const safeName = generateUniqueName(
          c.name,
          (cand) =>
            Boolean(
              db
                .prepare('SELECT id FROM study_material_categories WHERE owner_type = ? AND owner_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
                .get(c.owner_type, c.owner_id, cand, c.id)
            ),
          true
        );
        db.prepare('UPDATE study_material_categories SET deleted_at = NULL, delete_batch_id = NULL, name = ?, updated_at = ? WHERE id = ?').run(
          safeName,
          ts,
          c.id
        );
        restoredCount += 1;
      } else {
        const res = db
          .prepare(`UPDATE ${table} SET deleted_at = NULL, delete_batch_id = NULL WHERE id = ? AND deleted_at IS NOT NULL AND delete_batch_id = ?`)
          .run(item.id, batchId);
        restoredCount += Number(res.changes || 0);
        if (item.entityType === 'category' && Number(res.changes || 0) > 0) {
          db.prepare('UPDATE category_seed_registry SET user_deleted = 0 WHERE category_id = ?').run(item.id);
        }
      }
    }

    // Reattach any unmodified category journal links from this batch
    const catJ = db
      .prepare('SELECT * FROM category_deletion_journal WHERE batch_id = ? AND restored_at IS NULL')
      .all(batchId) as Array<{
      id: string;
      category_id: string;
      category_scope: string;
      category_name: string;
      target_table: string;
      record_id: string;
      prev_record_updated_at: string | null;
    }>;
    for (const j of catJ) {
      const idCol = j.category_scope === 'payment_method' ? 'payment_method_id' : 'category_id';
      const nameCol = j.category_scope === 'payment_method' ? 'payment_method' : 'category';
      const rec = db
        .prepare(`SELECT updated_at, deleted_at FROM ${j.target_table} WHERE id = ?`)
        .get(j.record_id) as { updated_at: string | null; deleted_at: string | null } | undefined;
      if (rec && !rec.deleted_at && j.prev_record_updated_at && rec.updated_at === j.prev_record_updated_at) {
        db.prepare(`UPDATE ${j.target_table} SET ${idCol} = ?, ${nameCol} = ?, updated_at = ? WHERE id = ?`).run(
          j.category_id,
          j.category_name,
          ts,
          j.record_id
        );
      }
      db.prepare('UPDATE category_deletion_journal SET restored_at = ? WHERE id = ?').run(ts, j.id);
    }

    // Reattach any unmodified account journal links from this batch
    const acctJ = db
      .prepare('SELECT * FROM account_deletion_journal WHERE batch_id = ? AND restored_at IS NULL')
      .all(batchId) as Array<{
      id: string;
      account_id: string;
      target_table: string;
      record_id: string;
      field_name: string;
      action: string;
      prev_account_id: string | null;
      prev_record_updated_at: string | null;
    }>;
    for (const j of acctJ) {
      if (j.action === 'unlinked_and_paused' && j.target_table === 'subscriptions') {
        db.prepare('UPDATE subscriptions SET account_id = ?, active = 1, updated_at = ? WHERE id = ? AND account_id IS NULL').run(
          j.account_id,
          ts,
          j.record_id
        );
      } else if (j.action === 'reassigned' && j.prev_account_id) {
        const rec = db
          .prepare(`SELECT updated_at, deleted_at FROM ${j.target_table} WHERE id = ?`)
          .get(j.record_id) as { updated_at: string | null; deleted_at: string | null } | undefined;
        if (rec && !rec.deleted_at && (!j.prev_record_updated_at || rec.updated_at === j.prev_record_updated_at)) {
          db.prepare(`UPDATE ${j.target_table} SET ${j.field_name} = ?, updated_at = ? WHERE id = ?`).run(
            j.prev_account_id,
            ts,
            j.record_id
          );
        }
      }
      db.prepare('UPDATE account_deletion_journal SET restored_at = ? WHERE id = ?').run(ts, j.id);
    }

    db.prepare('UPDATE deletion_batches SET undone_at = ? WHERE id = ?').run(ts, batchId);
    db.prepare('UPDATE change_history SET undone = 1 WHERE batch_id = ?').run(batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { restoredCount, summary: batch.summary };
}

/**
 * Permanently delete specified items from the Recycle Bin ONLY (requires deleted_at IS NOT NULL).
 * Cleans up physical blobs ONLY when zero remaining managed_files rows reference them, and
 * cleans up shared_note_contents ONLY when zero remaining notes rows reference them.
 */
export function permanentlyDeleteBinItems(
  db: DatabaseSync,
  filesDir: string,
  items: Array<{ entityType: string; id: string }>
): { deletedCount: number; unlinkedBlobs: number } {
  const candidateBlobs: string[] = [];
  const candidateSharedContents: string[] = [];
  let deletedCount = 0;

  db.exec('BEGIN;');
  try {
    for (const item of items) {
      const table = BIN_TABLE_MAP[item.entityType];
      if (!table || !item.id) continue;

      if (item.entityType === 'file') {
        const row = db
          .prepare('SELECT storage_key FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { storage_key: string } | undefined;
        if (!row) continue;
        candidateBlobs.push(row.storage_key);
        db.prepare('DELETE FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL').run(item.id);
        deletedCount += 1;
      } else if (item.entityType === 'managed_folder') {
        const folder = db
          .prepare('SELECT id, delete_batch_id FROM managed_folders WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { id: string; delete_batch_id: string | null } | undefined;
        if (!folder) continue;
        // Permanently delete the folder and any deleted descendants inside it
        const queue = [folder.id];
        const delFolderIds = new Set<string>();
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (delFolderIds.has(cur)) continue;
          delFolderIds.add(cur);
          const cf = db
            .prepare('SELECT id FROM managed_folders WHERE parent_id = ? AND deleted_at IS NOT NULL')
            .all(cur) as Array<{ id: string }>;
          for (const c of cf) queue.push(c.id);
          const files = db
            .prepare('SELECT id, storage_key FROM managed_files WHERE folder_id = ? AND deleted_at IS NOT NULL')
            .all(cur) as Array<{ id: string; storage_key: string }>;
          for (const f of files) {
            candidateBlobs.push(f.storage_key);
            db.prepare('DELETE FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL').run(f.id);
            deletedCount += 1;
          }
        }
        for (const fid of delFolderIds) {
          db.prepare('DELETE FROM managed_folders WHERE id = ? AND deleted_at IS NOT NULL').run(fid);
          deletedCount += 1;
        }
      } else if (item.entityType === 'note') {
        const row = db
          .prepare('SELECT shared_content_id FROM notes WHERE id = ? AND deleted_at IS NOT NULL')
          .get(item.id) as { shared_content_id: string | null } | undefined;
        if (!row) continue;
        if (row.shared_content_id) candidateSharedContents.push(row.shared_content_id);
        db.prepare('DELETE FROM component_note_links WHERE note_id = ?').run(item.id);
        db.prepare(
          `DELETE FROM entity_links WHERE (source_type = 'note' AND source_id = ?) OR (target_type = 'note' AND target_id = ?)`
        ).run(item.id, item.id);
        db.prepare('DELETE FROM notes WHERE id = ? AND deleted_at IS NOT NULL').run(item.id);
        deletedCount += 1;
      } else if (item.entityType === 'inventory_item') {
        // Removing an inventory item removes only its associations — linked notes and their attachments survive untouched.
        db.prepare('DELETE FROM component_note_links WHERE component_id = ?').run(item.id);
        db.prepare(
          `DELETE FROM entity_links WHERE (source_type = 'inventory_item' AND source_id = ?) OR (target_type = 'inventory_item' AND target_id = ?)`
        ).run(item.id, item.id);
        const res = db.prepare('DELETE FROM inventory_items WHERE id = ? AND deleted_at IS NOT NULL').run(item.id);
        deletedCount += Number(res.changes || 0);
      } else if (item.entityType === 'category') {
        const res = db.prepare('DELETE FROM categories WHERE id = ? AND deleted_at IS NOT NULL').run(item.id);
        if (Number(res.changes || 0) > 0) {
          db.prepare('UPDATE category_seed_registry SET user_deleted = 1 WHERE category_id = ?').run(item.id);
          db.prepare('DELETE FROM category_deletion_journal WHERE category_id = ?').run(item.id);
          deletedCount += 1;
        }
      } else if (item.entityType === 'account') {
        const res = db.prepare('DELETE FROM money_accounts WHERE id = ? AND deleted_at IS NOT NULL').run(item.id);
        if (Number(res.changes || 0) > 0) {
          db.prepare('DELETE FROM account_deletion_journal WHERE account_id = ?').run(item.id);
          deletedCount += 1;
        }
      } else if (
        item.entityType === 'study_section' ||
        item.entityType === 'study_group' ||
        item.entityType === 'subject' ||
        item.entityType === 'academic_unit' ||
        item.entityType === 'unit' ||
        item.entityType === 'study_material_category'
      ) {
        const targetRow = db
          .prepare(`SELECT id, delete_batch_id FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`)
          .get(item.id) as { id: string; delete_batch_id: string | null } | undefined;
        if (!targetRow) continue;
        if (targetRow.delete_batch_id) {
          const bFiles = db
            .prepare('SELECT id, storage_key FROM managed_files WHERE delete_batch_id = ? AND deleted_at IS NOT NULL')
            .all(targetRow.delete_batch_id) as Array<{ id: string; storage_key: string }>;
          for (const bf of bFiles) {
            candidateBlobs.push(bf.storage_key);
            db.prepare('DELETE FROM managed_files WHERE id = ? AND deleted_at IS NOT NULL').run(bf.id);
            deletedCount += 1;
          }
          db.prepare('DELETE FROM managed_folders WHERE delete_batch_id = ? AND deleted_at IS NOT NULL').run(
            targetRow.delete_batch_id
          );
          db.prepare('DELETE FROM study_material_categories WHERE delete_batch_id = ? AND deleted_at IS NOT NULL').run(
            targetRow.delete_batch_id
          );
          if (item.entityType !== 'study_material_category') {
            db.prepare('DELETE FROM academic_units WHERE delete_batch_id = ? AND deleted_at IS NOT NULL').run(
              targetRow.delete_batch_id
            );
          }
          if (item.entityType === 'study_section' || item.entityType === 'study_group') {
            db.prepare('DELETE FROM academic_subjects WHERE delete_batch_id = ? AND deleted_at IS NOT NULL').run(
              targetRow.delete_batch_id
            );
          }
          if (item.entityType === 'study_section') {
            db.prepare('DELETE FROM study_groups WHERE delete_batch_id = ? AND deleted_at IS NOT NULL').run(
              targetRow.delete_batch_id
            );
          }
        }
        const res = db.prepare(`DELETE FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).run(item.id);
        deletedCount += Number(res.changes || 0);
      } else {
        const res = db.prepare(`DELETE FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).run(item.id);
        deletedCount += Number(res.changes || 0);
      }
    }

    // Safely prune unreferenced shared_note_contents only when count === 0
    for (const scId of new Set(candidateSharedContents)) {
      const refCount = (
        db.prepare('SELECT COUNT(*) as c FROM notes WHERE shared_content_id = ?').get(scId) as { c: number }
      ).c;
      if (refCount === 0) {
        db.prepare('DELETE FROM shared_note_contents WHERE id = ?').run(scId);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const unlinkedBlobs = cleanupUnreferencedBlobs(db, filesDir, candidateBlobs);
  return { deletedCount, unlinkedBlobs };
}

export function emptyRecycleBin(db: DatabaseSync, filesDir: string): { deletedCount: number; unlinkedBlobs: number } {
  const allItems = getRichBinItems(db).map((x) => ({ entityType: x.entityType, id: x.id }));
  return permanentlyDeleteBinItems(db, filesDir, allItems);
}
