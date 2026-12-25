import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import type { ConflictAction, FileConflictEntry } from '../shared/types';
import { newId, nowIso, resolveSafeManagedPath } from './db';
import { restoreBinItem, undoDeletionBatch } from './deletionService';

export interface LogChangeFn {
  (entry: {
    module: string;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    before?: unknown;
    after?: unknown;
    reversible?: boolean;
    batchId?: string | null;
    operationPayload?: unknown;
  }): string;
}

const VAULT_OWNER_GUARD = /vault|safe_note/i;

export function isVaultRestrictedOwner(ownerType?: string | null): boolean {
  return Boolean(ownerType && VAULT_OWNER_GUARD.test(ownerType));
}

export function generateKeepBothName(
  desiredName: string,
  kind: 'file' | 'folder',
  existsFn: (candidate: string) => boolean
): string {
  if (!existsFn(desiredName)) return desiredName;
  if (kind === 'folder') {
    let idx = 1;
    let cand = `${desiredName} (${idx})`;
    while (existsFn(cand) && idx < 500) {
      idx += 1;
      cand = `${desiredName} (${idx})`;
    }
    return cand;
  }
  const ext = path.extname(desiredName);
  const base = path.basename(desiredName, ext);
  let idx = 1;
  let cand = `${base} (${idx})${ext}`;
  while (existsFn(cand) && idx < 500) {
    idx += 1;
    cand = `${base} (${idx})${ext}`;
  }
  return cand;
}

export function sanitizeSingleSegmentName(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+$/, '_')
    .trim();
}

export interface ConflictCheckCandidate {
  clientKey: string;
  kind: 'file' | 'folder';
  name: string;
  sizeBytes?: number;
  modifiedAt?: string;
}

export function detectTargetConflicts(
  db: DatabaseSync,
  target: { ownerType: string; ownerId: string; category: string; folderId: string | null },
  candidates: ConflictCheckCandidate[],
  excludeIds?: Set<string>
): FileConflictEntry[] {
  const conflicts: FileConflictEntry[] = [];
  const checkFileStmt = db.prepare(
    `SELECT id, display_name as displayName, size_bytes as sizeBytes, COALESCE(updated_at, created_at) as modifiedAt
     FROM managed_files
     WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
  );
  const checkFolderStmt = db.prepare(
    `SELECT id, name, COALESCE(updated_at, created_at) as modifiedAt
     FROM managed_folders
     WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
  );

  for (const item of candidates) {
    const cleanName = sanitizeSingleSegmentName(item.name);
    if (!cleanName) continue;
    if (item.kind === 'folder') {
      const existing = checkFolderStmt.get(
        target.ownerType,
        target.ownerId,
        target.category,
        target.folderId || '',
        cleanName
      ) as { id: string; name: string; modifiedAt: string } | undefined;
      if (existing && (!excludeIds || !excludeIds.has(existing.id))) {
        const suggestedKeepBothName = generateKeepBothName(cleanName, 'folder', (cand) =>
          Boolean(
            checkFolderStmt.get(target.ownerType, target.ownerId, target.category, target.folderId || '', cand)
          )
        );
        conflicts.push({
          clientKey: item.clientKey,
          kind: 'folder',
          sourceName: cleanName,
          sourceSizeBytes: item.sizeBytes,
          sourceModifiedAt: item.modifiedAt,
          existingId: existing.id,
          existingName: existing.name,
          existingModifiedAt: existing.modifiedAt,
          suggestedKeepBothName,
        });
      }
    } else {
      const existing = checkFileStmt.get(
        target.ownerType,
        target.ownerId,
        target.category,
        target.folderId || '',
        cleanName
      ) as { id: string; displayName: string; sizeBytes: number; modifiedAt: string } | undefined;
      if (existing && (!excludeIds || !excludeIds.has(existing.id))) {
        const suggestedKeepBothName = generateKeepBothName(cleanName, 'file', (cand) =>
          Boolean(checkFileStmt.get(target.ownerType, target.ownerId, target.category, target.folderId || '', cand))
        );
        conflicts.push({
          clientKey: item.clientKey,
          kind: 'file',
          sourceName: cleanName,
          sourceSizeBytes: item.sizeBytes,
          sourceModifiedAt: item.modifiedAt,
          existingId: existing.id,
          existingName: existing.displayName,
          existingSizeBytes: Number(existing.sizeBytes || 0),
          existingModifiedAt: existing.modifiedAt,
          suggestedKeepBothName,
        });
      }
    }
  }
  return conflicts;
}

export function ensureRelativeFolderChain(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  category: string,
  baseFolderId: string | null,
  relativeFolderSegments: string[]
): { folderId: string | null; createdFolderIds: string[] } {
  let currParent = baseFolderId;
  const createdFolderIds: string[] = [];
  const findStmt = db.prepare(
    `SELECT id FROM managed_folders
     WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
  );
  const insertStmt = db.prepare(
    `INSERT INTO managed_folders (id, owner_type, owner_id, category, parent_id, name, favorite, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
  );

  for (const rawSeg of relativeFolderSegments) {
    const seg = sanitizeSingleSegmentName(rawSeg);
    if (!seg || seg === '.' || seg === '..') continue;
    const existing = findStmt.get(ownerType, ownerId, category, currParent || '', seg) as { id: string } | undefined;
    if (existing) {
      currParent = existing.id;
    } else {
      const id = newId();
      const ts = nowIso();
      insertStmt.run(id, ownerType, ownerId, category, currParent, seg, ts, ts);
      createdFolderIds.push(id);
      currParent = id;
    }
  }
  return { folderId: currParent, createdFolderIds };
}

export interface DestinationNode {
  key: string;
  ownerType: string;
  ownerId: string;
  category: string;
  moduleLabel: string;
  ownerLabel: string;
  folders: Array<{ id: string; parentId: string | null; name: string; favorite: boolean }>;
}

export function listCompatibleDestinations(db: DatabaseSync): DestinationNode[] {
  const nodes: DestinationNode[] = [];

  const allFolders = db
    .prepare(
      `SELECT id, owner_type as ownerType, owner_id as ownerId, category, parent_id as parentId, name, COALESCE(favorite, 0) as favorite
       FROM managed_folders
       WHERE deleted_at IS NULL
       ORDER BY name ASC`
    )
    .all() as Array<{
    id: string;
    ownerType: string;
    ownerId: string;
    category: string;
    parentId: string | null;
    name: string;
    favorite: number;
  }>;

  const foldersByContext = new Map<string, Array<{ id: string; parentId: string | null; name: string; favorite: boolean }>>();
  for (const f of allFolders) {
    if (isVaultRestrictedOwner(f.ownerType)) continue;
    const ctxKey = `${f.ownerType}::${f.ownerId}::${f.category}`;
    const list = foldersByContext.get(ctxKey) || [];
    list.push({ id: f.id, parentId: f.parentId, name: f.name, favorite: Boolean(f.favorite) });
    foldersByContext.set(ctxKey, list);
  }

  const pushNode = (ownerType: string, ownerId: string, category: string, moduleLabel: string, ownerLabel: string) => {
    const key = `${ownerType}::${ownerId}::${category}`;
    nodes.push({
      key,
      ownerType,
      ownerId,
      category,
      moduleLabel,
      ownerLabel,
      folders: foldersByContext.get(key) || [],
    });
  };

  // Study Hub sections (dynamic live names & custom sections)
  const sections = db
    .prepare(
      'SELECT id, internal_key, template_type, name FROM study_sections WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order ASC, name ASC'
    )
    .all() as Array<{ id: string; internal_key: string | null; template_type: string; name: string }>;
  const sectionMap = new Map(sections.map((s) => [s.id, s]));

  const groups = db
    .prepare('SELECT id, name FROM study_groups WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; name: string }>;
  const groupNameMap = new Map(groups.map((g) => [g.id, g.name]));

  const matCatsRows = db
    .prepare(
      'SELECT owner_type, owner_id, name FROM study_material_categories WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order ASC, name ASC'
    )
    .all() as Array<{ owner_type: string; owner_id: string; name: string }>;
  const matCatsMap = new Map<string, string[]>();
  for (const mc of matCatsRows) {
    const k = `${mc.owner_type}::${mc.owner_id}`;
    const arr = matCatsMap.get(k) || [];
    arr.push(mc.name);
    matCatsMap.set(k, arr);
  }

  for (const sec of sections) {
    if (sec.template_type === 'files') {
      const cats = matCatsMap.get(`study_section::${sec.id}`) || ['Files', 'Notes', 'Resources'];
      for (const cat of cats) {
        pushNode('study_section', sec.id, cat, `Study Hub (${sec.name})`, `${sec.name} · ${cat}`);
      }
    }
  }

  // Academic subjects (Semester, GATE, and custom Study Hub sections)
  const subjects = db
    .prepare(
      'SELECT id, scope, section_id, group_id, semester_number, name FROM academic_subjects WHERE deleted_at IS NULL ORDER BY scope, semester_number, sort_order, name'
    )
    .all() as Array<{
    id: string;
    scope: string;
    section_id: string | null;
    group_id: string | null;
    semester_number: number | null;
    name: string;
  }>;
  for (const s of subjects) {
    const sec =
      (s.section_id ? sectionMap.get(s.section_id) : undefined) ||
      sections.find((item) => item.internal_key === s.scope);
    const secLabel = sec ? sec.name : s.scope === 'gate' ? 'GATE' : 'Semester';
    const grpLabel = s.group_id ? groupNameMap.get(s.group_id) : s.semester_number ? `Sem ${s.semester_number}` : '';
    const ownerType =
      s.scope === 'gate' ? 'gate_subject' : s.scope === 'semester' ? 'semester_subject' : 'study_subject';
    const fallbackCats = s.scope === 'gate' ? ['GATE Books'] : s.scope === 'semester' ? ['Notes', 'Textbooks', 'PYQs'] : ['Notes', 'Files'];
    const cats = matCatsMap.get(`${ownerType}::${s.id}`) || fallbackCats;
    for (const cat of cats) {
      pushNode(
        ownerType,
        s.id,
        cat,
        `Study Hub (${secLabel})`,
        `${s.name}${grpLabel ? ` (${grpLabel})` : ''} · ${cat}`
      );
    }
  }

  // Academic units/topics (excluding soft-deleted units)
  const units = db
    .prepare(
      `SELECT u.id, u.title, s.name as subjectName, s.scope, s.section_id, s.semester_number
       FROM academic_units u
       JOIN academic_subjects s ON s.id = u.subject_id
       WHERE s.deleted_at IS NULL AND u.deleted_at IS NULL
       ORDER BY s.scope, s.semester_number, s.sort_order, u.sort_order`
    )
    .all() as Array<{
    id: string;
    title: string;
    subjectName: string;
    scope: string;
    section_id: string | null;
    semester_number: number | null;
  }>;
  for (const u of units) {
    const sec =
      (u.section_id ? sectionMap.get(u.section_id) : undefined) ||
      sections.find((item) => item.internal_key === u.scope);
    const secLabel = sec ? sec.name : u.scope === 'gate' ? 'GATE' : 'Study Hub';
    const unitOwnerType = u.scope === 'gate' ? 'gate_topic' : 'study_unit';
    const storedCats = matCatsMap.get(`${unitOwnerType}::${u.id}`);
    if (u.scope === 'gate' || (storedCats && storedCats.length > 0)) {
      const cats =
        storedCats && storedCats.length > 0 ? storedCats : ['Question Bank', 'Formulae', 'My Notes'];
      for (const cat of cats) {
        pushNode(unitOwnerType, u.id, cat, `Study Hub (${secLabel})`, `${u.subjectName} › ${u.title} · ${cat}`);
      }
    }
  }

  // Projects
  const projects = db
    .prepare('SELECT id, title FROM projects WHERE deleted_at IS NULL ORDER BY title ASC')
    .all() as Array<{ id: string; title: string }>;
  for (const p of projects) {
    pushNode('project', p.id, 'Files & Documents', 'Projects', `${p.title} · Files & Documents`);
  }

  // Tools & Components (Inventory)
  const invItems = db
    .prepare('SELECT id, name, category FROM inventory_items WHERE deleted_at IS NULL ORDER BY name ASC')
    .all() as Array<{ id: string; name: string; category: string }>;
  for (const item of invItems) {
    pushNode('inventory_item', item.id, 'Documentation', 'Tools & Components', `${item.name} · Documentation`);
  }

  // Other Skills & Books
  const othersSection = sections.find((s) => s.internal_key === 'others');
  const learning = db
    .prepare('SELECT id, title, type FROM learning_items WHERE deleted_at IS NULL ORDER BY title ASC')
    .all() as Array<{ id: string; title: string; type: string }>;
  for (const l of learning) {
    const cats = matCatsMap.get(`learning_item::${l.id}`) || ['Documents'];
    const modLabel = l.type === 'book' ? 'Books' : othersSection ? `Study Hub (${othersSection.name})` : 'Other Skills';
    for (const cat of cats) {
      pushNode('learning_item', l.id, cat, modLabel, `${l.title} · ${cat}`);
    }
  }

  // Add any orphaned file owner contexts not yet covered (excluding Vault)
  const extraCtxRows = db
    .prepare(
      `SELECT DISTINCT owner_type as ownerType, owner_id as ownerId, category FROM managed_files WHERE deleted_at IS NULL
       UNION
       SELECT DISTINCT owner_type as ownerType, owner_id as ownerId, category FROM managed_folders WHERE deleted_at IS NULL`
    )
    .all() as Array<{ ownerType: string; ownerId: string; category: string }>;
  const knownKeys = new Set(nodes.map((n) => n.key));
  for (const ctx of extraCtxRows) {
    if (isVaultRestrictedOwner(ctx.ownerType)) continue;
    const key = `${ctx.ownerType}::${ctx.ownerId}::${ctx.category}`;
    if (!knownKeys.has(key)) {
      pushNode(ctx.ownerType, ctx.ownerId, ctx.category, ctx.ownerType.replace(/_/g, ' '), `${ctx.ownerId} · ${ctx.category}`);
    }
  }

  return nodes;
}

export interface ConflictResolutionMap {
  [clientKey: string]: ConflictAction | { action: ConflictAction; newName?: string };
}

function getResolutionFor(
  resolutions: ConflictResolutionMap | undefined,
  clientKey: string,
  defaultPolicy?: ConflictAction | 'ask'
): { action: ConflictAction | 'ask'; newName?: string } {
  const specific = resolutions?.[clientKey];
  if (specific) {
    if (typeof specific === 'string') return { action: specific };
    return specific;
  }
  return { action: defaultPolicy || 'ask' };
}

export interface BulkMoveParams {
  folderIds: string[];
  fileIds: string[];
  targetFolderId: string | null;
  targetOwnerType?: string;
  targetOwnerId?: string;
  targetCategory?: string;
  conflictPolicy?: ConflictAction | 'ask';
  resolutions?: ConflictResolutionMap;
  logChange?: LogChangeFn;
}

export type BulkOpResult =
  | { ok: true; movedCount: number; historyId?: string; skippedCount: number; renamedCount: number; replacedCount: number; mergedCount: number }
  | { ok: false; status: number; error: string; message: string; conflicts?: FileConflictEntry[] };

function isDescendantOrSelfFolder(db: DatabaseSync, folderId: string, candidateParentId: string | null): boolean {
  let cur = candidateParentId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (cur === folderId) return true;
    seen.add(cur);
    const p = db.prepare('SELECT parent_id FROM managed_folders WHERE id = ?').get(cur) as { parent_id: string | null } | undefined;
    cur = p?.parent_id ?? null;
  }
  return false;
}

function updateFolderTreeOwnerContext(
  db: DatabaseSync,
  rootFolderId: string,
  ownerType: string,
  ownerId: string,
  category: string,
  ts: string
): void {
  const queue = [rootFolderId];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    db.prepare('UPDATE managed_folders SET owner_type = ?, owner_id = ?, category = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
      ownerType,
      ownerId,
      category,
      ts,
      curr
    );
    db.prepare('UPDATE managed_files SET owner_type = ?, owner_id = ?, category = ?, updated_at = ? WHERE folder_id = ? AND deleted_at IS NULL').run(
      ownerType,
      ownerId,
      category,
      ts,
      curr
    );
    const children = db.prepare('SELECT id FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL').all(curr) as Array<{ id: string }>;
    for (const c of children) queue.push(c.id);
  }
}

export function bulkMoveEntries(db: DatabaseSync, params: BulkMoveParams): BulkOpResult {
  const folderIds = Array.from(new Set(params.folderIds.filter(Boolean)));
  const fileIds = Array.from(new Set(params.fileIds.filter(Boolean)));
  if (folderIds.length === 0 && fileIds.length === 0) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Select at least one file or folder to move.' };
  }

  let targetOwnerType = params.targetOwnerType;
  let targetOwnerId = params.targetOwnerId;
  let targetCategory = params.targetCategory;
  const destFolderId = params.targetFolderId ? String(params.targetFolderId) : null;

  if (destFolderId) {
    const destFolder = db
      .prepare('SELECT id, owner_type, owner_id, category, deleted_at FROM managed_folders WHERE id = ?')
      .get(destFolderId) as { id: string; owner_type: string; owner_id: string; category: string; deleted_at: string | null } | undefined;
    if (!destFolder || destFolder.deleted_at) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Destination folder not found or deleted.' };
    }
    targetOwnerType = targetOwnerType || destFolder.owner_type;
    targetOwnerId = targetOwnerId || destFolder.owner_id;
    targetCategory = targetCategory || destFolder.category;
  }

  if (isVaultRestrictedOwner(targetOwnerType)) {
    return { ok: false, status: 403, error: 'VAULT_ISOLATED', message: 'Safe Notes Vault files cannot be moved via regular file operations.' };
  }

  const folderRows = folderIds
    .map((id) => db.prepare('SELECT * FROM managed_folders WHERE id = ? AND deleted_at IS NULL').get(id) as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => Boolean(r));
  const fileRows = fileIds
    .map((id) => db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(id) as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => Boolean(r));

  if (folderRows.length === 0 && fileRows.length === 0) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Selected items could not be found.' };
  }

  for (const r of [...folderRows, ...fileRows]) {
    if (isVaultRestrictedOwner(String(r.owner_type))) {
      return { ok: false, status: 403, error: 'VAULT_ISOLATED', message: 'Safe Notes Vault files cannot be moved via regular file operations.' };
    }
  }

  const firstRef = folderRows[0] || fileRows[0];
  const resolvedTarget = {
    ownerType: targetOwnerType || String(firstRef.owner_type),
    ownerId: targetOwnerId || String(firstRef.owner_id),
    category: targetCategory || String(firstRef.category),
    folderId: destFolderId,
  };

  for (const fr of folderRows) {
    const fid = String(fr.id);
    if (destFolderId && fid !== destFolderId && isDescendantOrSelfFolder(db, fid, destFolderId)) {
      return {
        ok: false,
        status: 400,
        error: 'CIRCULAR_MOVE',
        message: `Cannot move folder "${String(fr.name)}" into one of its own subfolders.`,
      };
    }
  }

  const movingIdSet = new Set([...folderRows.map((f) => String(f.id)), ...fileRows.map((f) => String(f.id))]);
  const candidates: ConflictCheckCandidate[] = [
    ...folderRows.map((f) => ({
      clientKey: `folder:${String(f.id)}`,
      kind: 'folder' as const,
      name: String(f.name),
      modifiedAt: String(f.updated_at || f.created_at),
    })),
    ...fileRows.map((f) => ({
      clientKey: `file:${String(f.id)}`,
      kind: 'file' as const,
      name: String(f.display_name),
      sizeBytes: Number(f.size_bytes || 0),
      modifiedAt: String(f.updated_at || f.created_at),
    })),
  ];

  // Filter out items already in the exact same folder & context unless another conflict exists
  const actionableCandidates = candidates.filter((c) => {
    const id = c.clientKey.split(':')[1];
    if (c.kind === 'folder') {
      const f = folderRows.find((r) => String(r.id) === id)!;
      if (String(f.id) === resolvedTarget.folderId) return false;
      return !(
        String(f.owner_type) === resolvedTarget.ownerType &&
        String(f.owner_id) === resolvedTarget.ownerId &&
        String(f.category) === resolvedTarget.category &&
        (f.parent_id ? String(f.parent_id) : null) === resolvedTarget.folderId
      );
    } else {
      const f = fileRows.find((r) => String(r.id) === id)!;
      return !(
        String(f.owner_type) === resolvedTarget.ownerType &&
        String(f.owner_id) === resolvedTarget.ownerId &&
        String(f.category) === resolvedTarget.category &&
        (f.folder_id ? String(f.folder_id) : null) === resolvedTarget.folderId
      );
    }
  });

  const conflicts = detectTargetConflicts(db, resolvedTarget, actionableCandidates, movingIdSet);
  const unresolved = conflicts.filter((c) => getResolutionFor(params.resolutions, c.clientKey, params.conflictPolicy).action === 'ask');
  if (unresolved.length > 0) {
    return {
      ok: false,
      status: 409,
      error: 'NAME_CONFLICT',
      message: `${unresolved.length} item${unresolved.length === 1 ? '' : 's'} already exist in the destination.`,
      conflicts,
    };
  }

  const ts = nowIso();
  const conflictMap = new Map(conflicts.map((c) => [c.clientKey, c]));
  const moveUndoSnapshots: Array<{
    kind: 'folder' | 'file';
    id: string;
    prevOwnerType: string;
    prevOwnerId: string;
    prevCategory: string;
    prevParentId: string | null;
    prevName: string;
    newOwnerType: string;
    newOwnerId: string;
    newCategory: string;
    newParentId: string | null;
    newName: string;
  }> = [];
  const replacedIds: Array<{ entityType: 'file' | 'managed_folder'; id: string }> = [];

  let movedCount = 0;
  let skippedCount = 0;
  let renamedCount = 0;
  let replacedCount = 0;
  let mergedCount = 0;

  db.exec('BEGIN;');
  try {
    for (const f of folderRows) {
      const id = String(f.id);
      const clientKey = `folder:${id}`;
      const sameLocation =
        id === resolvedTarget.folderId ||
        (String(f.owner_type) === resolvedTarget.ownerType &&
          String(f.owner_id) === resolvedTarget.ownerId &&
          String(f.category) === resolvedTarget.category &&
          (f.parent_id ? String(f.parent_id) : null) === resolvedTarget.folderId);
      if (sameLocation) {
        skippedCount += 1;
        continue;
      }

      const conflict = conflictMap.get(clientKey);
      let nextName = String(f.name);
      if (conflict) {
        const res = getResolutionFor(params.resolutions, clientKey, params.conflictPolicy);
        if (res.action === 'skip') {
          skippedCount += 1;
          continue;
        } else if (res.action === 'keep_both') {
          nextName = conflict.suggestedKeepBothName;
          renamedCount += 1;
        } else if (res.action === 'rename' && res.newName?.trim()) {
          nextName = sanitizeSingleSegmentName(res.newName.trim());
          renamedCount += 1;
        } else if (res.action === 'merge') {
          // Move all children of source folder into existing destination folder & soft-delete empty source folder
          const childFolders = db
            .prepare('SELECT id FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL')
            .all(id) as Array<{ id: string }>;
          const childFiles = db
            .prepare('SELECT id FROM managed_files WHERE folder_id = ? AND deleted_at IS NULL')
            .all(id) as Array<{ id: string }>;
          if (childFolders.length > 0 || childFiles.length > 0) {
            const subRes = bulkMoveEntries(db, {
              folderIds: childFolders.map((c) => c.id),
              fileIds: childFiles.map((c) => c.id),
              targetFolderId: conflict.existingId,
              targetOwnerType: resolvedTarget.ownerType,
              targetOwnerId: resolvedTarget.ownerId,
              targetCategory: resolvedTarget.category,
              conflictPolicy: params.conflictPolicy === 'replace' ? 'replace' : 'keep_both',
            });
            if (!subRes.ok) throw new Error(subRes.message);
          }
          db.prepare('UPDATE managed_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
          replacedIds.push({ entityType: 'managed_folder', id });
          mergedCount += 1;
          movedCount += 1;
          continue;
        } else if (res.action === 'replace') {
          // Soft-delete existing target folder subtree into Recycle Bin cleanly
          db.prepare('UPDATE managed_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, conflict.existingId);
          replacedIds.push({ entityType: 'managed_folder', id: conflict.existingId });
          replacedCount += 1;
        }
      }

      moveUndoSnapshots.push({
        kind: 'folder',
        id,
        prevOwnerType: String(f.owner_type),
        prevOwnerId: String(f.owner_id),
        prevCategory: String(f.category),
        prevParentId: f.parent_id ? String(f.parent_id) : null,
        prevName: String(f.name),
        newOwnerType: resolvedTarget.ownerType,
        newOwnerId: resolvedTarget.ownerId,
        newCategory: resolvedTarget.category,
        newParentId: resolvedTarget.folderId,
        newName: nextName,
      });

      db.prepare('UPDATE managed_folders SET parent_id = ?, name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
        resolvedTarget.folderId,
        nextName,
        ts,
        id
      );
      if (
        String(f.owner_type) !== resolvedTarget.ownerType ||
        String(f.owner_id) !== resolvedTarget.ownerId ||
        String(f.category) !== resolvedTarget.category
      ) {
        updateFolderTreeOwnerContext(db, id, resolvedTarget.ownerType, resolvedTarget.ownerId, resolvedTarget.category, ts);
      }
      movedCount += 1;
    }

    for (const f of fileRows) {
      const id = String(f.id);
      const clientKey = `file:${id}`;
      const sameLocation =
        String(f.owner_type) === resolvedTarget.ownerType &&
        String(f.owner_id) === resolvedTarget.ownerId &&
        String(f.category) === resolvedTarget.category &&
        (f.folder_id ? String(f.folder_id) : null) === resolvedTarget.folderId;
      if (sameLocation) {
        skippedCount += 1;
        continue;
      }

      const conflict = conflictMap.get(clientKey);
      let nextName = String(f.display_name);
      if (conflict) {
        const res = getResolutionFor(params.resolutions, clientKey, params.conflictPolicy);
        if (res.action === 'skip') {
          skippedCount += 1;
          continue;
        } else if (res.action === 'keep_both') {
          nextName = conflict.suggestedKeepBothName;
          renamedCount += 1;
        } else if (res.action === 'rename' && res.newName?.trim()) {
          nextName = sanitizeSingleSegmentName(res.newName.trim());
          renamedCount += 1;
        } else if (res.action === 'replace') {
          db.prepare('UPDATE managed_files SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, conflict.existingId);
          replacedIds.push({ entityType: 'file', id: conflict.existingId });
          replacedCount += 1;
        }
      }

      moveUndoSnapshots.push({
        kind: 'file',
        id,
        prevOwnerType: String(f.owner_type),
        prevOwnerId: String(f.owner_id),
        prevCategory: String(f.category),
        prevParentId: f.folder_id ? String(f.folder_id) : null,
        prevName: String(f.display_name),
        newOwnerType: resolvedTarget.ownerType,
        newOwnerId: resolvedTarget.ownerId,
        newCategory: resolvedTarget.category,
        newParentId: resolvedTarget.folderId,
        newName: nextName,
      });

      db.prepare(
        'UPDATE managed_files SET owner_type = ?, owner_id = ?, category = ?, folder_id = ?, display_name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
      ).run(
        resolvedTarget.ownerType,
        resolvedTarget.ownerId,
        resolvedTarget.category,
        resolvedTarget.folderId,
        nextName,
        ts,
        id
      );
      movedCount += 1;
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    return {
      ok: false,
      status: 500,
      error: 'MOVE_FAILED',
      message: err instanceof Error ? err.message : String(err),
    };
  }

  let historyId: string | undefined;
  if (params.logChange && moveUndoSnapshots.length > 0) {
    const label =
      moveUndoSnapshots.length === 1
        ? `Moved "${moveUndoSnapshots[0].prevName}"`
        : `Moved ${moveUndoSnapshots.length} items`;
    historyId = params.logChange({
      module: 'files',
      action: 'move',
      entityType: moveUndoSnapshots.length === 1 && moveUndoSnapshots[0].kind === 'folder' ? 'managed_folder' : 'file',
      entityId: moveUndoSnapshots[0].id,
      summary: label,
      reversible: true,
      operationPayload: {
        kind: 'file_move',
        items: moveUndoSnapshots,
        replacedIds,
      },
    });
  }

  return { ok: true, movedCount, historyId, skippedCount, renamedCount, replacedCount, mergedCount };
}

export interface BulkCopyParams {
  folderIds: string[];
  fileIds: string[];
  targetFolderId: string | null;
  targetOwnerType?: string;
  targetOwnerId?: string;
  targetCategory?: string;
  conflictPolicy?: ConflictAction | 'ask';
  resolutions?: ConflictResolutionMap;
  logChange?: LogChangeFn;
}

export function bulkCopyEntries(
  db: DatabaseSync,
  params: BulkCopyParams
):
  | { ok: true; copiedCount: number; copiedFiles: Array<{ id: string; displayName: string }>; copiedFolders: Array<{ id: string; name: string }>; historyId?: string; skippedCount: number }
  | { ok: false; status: number; error: string; message: string; conflicts?: FileConflictEntry[] } {
  const folderIds = Array.from(new Set(params.folderIds.filter(Boolean)));
  const fileIds = Array.from(new Set(params.fileIds.filter(Boolean)));
  if (folderIds.length === 0 && fileIds.length === 0) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Select at least one file or folder to copy.' };
  }

  let targetOwnerType = params.targetOwnerType;
  let targetOwnerId = params.targetOwnerId;
  let targetCategory = params.targetCategory;
  const destFolderId = params.targetFolderId ? String(params.targetFolderId) : null;

  if (destFolderId) {
    const destFolder = db
      .prepare('SELECT id, owner_type, owner_id, category, deleted_at FROM managed_folders WHERE id = ?')
      .get(destFolderId) as { id: string; owner_type: string; owner_id: string; category: string; deleted_at: string | null } | undefined;
    if (!destFolder || destFolder.deleted_at) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Destination folder not found or deleted.' };
    }
    targetOwnerType = targetOwnerType || destFolder.owner_type;
    targetOwnerId = targetOwnerId || destFolder.owner_id;
    targetCategory = targetCategory || destFolder.category;
  }

  if (isVaultRestrictedOwner(targetOwnerType)) {
    return { ok: false, status: 403, error: 'VAULT_ISOLATED', message: 'Safe Notes Vault items cannot be copied into public folders.' };
  }

  const folderRows = folderIds
    .map((id) => db.prepare('SELECT * FROM managed_folders WHERE id = ? AND deleted_at IS NULL').get(id) as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => Boolean(r));
  const fileRows = fileIds
    .map((id) => db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(id) as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => Boolean(r));

  if (folderRows.length === 0 && fileRows.length === 0) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'No active source items found.' };
  }

  for (const r of [...folderRows, ...fileRows]) {
    if (isVaultRestrictedOwner(String(r.owner_type))) {
      return { ok: false, status: 403, error: 'VAULT_ISOLATED', message: 'Safe Notes Vault items cannot be copied here.' };
    }
  }

  const firstRef = folderRows[0] || fileRows[0];
  const resolvedTarget = {
    ownerType: targetOwnerType || String(firstRef.owner_type),
    ownerId: targetOwnerId || String(firstRef.owner_id),
    category: targetCategory || String(firstRef.category),
    folderId: destFolderId,
  };

  for (const fr of folderRows) {
    if (isDescendantOrSelfFolder(db, String(fr.id), destFolderId)) {
      return {
        ok: false,
        status: 400,
        error: 'CIRCULAR_COPY',
        message: `Cannot copy folder "${String(fr.name)}" inside itself or its subfolder.`,
      };
    }
  }

  const candidates: ConflictCheckCandidate[] = [
    ...folderRows.map((f) => ({
      clientKey: `folder:${String(f.id)}`,
      kind: 'folder' as const,
      name: String(f.name),
      modifiedAt: String(f.updated_at || f.created_at),
    })),
    ...fileRows.map((f) => ({
      clientKey: `file:${String(f.id)}`,
      kind: 'file' as const,
      name: String(f.display_name),
      sizeBytes: Number(f.size_bytes || 0),
      modifiedAt: String(f.updated_at || f.created_at),
    })),
  ];

  // If copying into the exact same folder via Ctrl+C/Ctrl+V without a policy, treat as Keep Both (or ask if explicit 'ask')
  const sameFolderShortcut =
    params.conflictPolicy !== 'ask' &&
    folderRows.every(
      (f) =>
        String(f.owner_type) === resolvedTarget.ownerType &&
        String(f.owner_id) === resolvedTarget.ownerId &&
        String(f.category) === resolvedTarget.category &&
        (f.parent_id ? String(f.parent_id) : null) === resolvedTarget.folderId
    ) &&
    fileRows.every(
      (f) =>
        String(f.owner_type) === resolvedTarget.ownerType &&
        String(f.owner_id) === resolvedTarget.ownerId &&
        String(f.category) === resolvedTarget.category &&
        (f.folder_id ? String(f.folder_id) : null) === resolvedTarget.folderId
    );

  const effectivePolicy = params.conflictPolicy || (sameFolderShortcut ? 'keep_both' : 'ask');
  const conflicts = detectTargetConflicts(db, resolvedTarget, candidates);
  const unresolved = conflicts.filter((c) => getResolutionFor(params.resolutions, c.clientKey, effectivePolicy).action === 'ask');

  if (unresolved.length > 0) {
    return {
      ok: false,
      status: 409,
      error: 'NAME_CONFLICT',
      message: `${unresolved.length} item${unresolved.length === 1 ? '' : 's'} already exist in the destination.`,
      conflicts,
    };
  }

  const conflictMap = new Map(conflicts.map((c) => [c.clientKey, c]));
  const ts = nowIso();
  const copiedFiles: Array<{ id: string; displayName: string }> = [];
  const copiedFolders: Array<{ id: string; name: string }> = [];
  const createdFileIds: string[] = [];
  const createdFolderIds: string[] = [];
  const replacedIds: Array<{ entityType: 'file' | 'managed_folder'; id: string }> = [];
  let skippedCount = 0;

  const insertFileStmt = db.prepare(
    `INSERT INTO managed_files (id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`
  );
  const insertFolderStmt = db.prepare(
    `INSERT INTO managed_folders (id, owner_type, owner_id, category, parent_id, name, favorite, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
  );

  const cloneFolderSubtree = (srcFolderId: string, destParentId: string) => {
    const subFiles = db.prepare('SELECT * FROM managed_files WHERE folder_id = ? AND deleted_at IS NULL').all(srcFolderId) as Array<Record<string, unknown>>;
    for (const sf of subFiles) {
      const nid = newId();
      insertFileStmt.run(
        nid,
        resolvedTarget.ownerType,
        resolvedTarget.ownerId,
        resolvedTarget.category,
        destParentId,
        String(sf.display_name),
        String(sf.mime_type),
        Number(sf.size_bytes),
        String(sf.storage_key),
        String(sf.checksum || ''),
        String(sf.tags_json || '[]'),
        ts,
        ts
      );
      createdFileIds.push(nid);
      copiedFiles.push({ id: nid, displayName: String(sf.display_name) });
    }
    const subFolders = db.prepare('SELECT * FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL').all(srcFolderId) as Array<Record<string, unknown>>;
    for (const sub of subFolders) {
      const nfid = newId();
      insertFolderStmt.run(
        nfid,
        resolvedTarget.ownerType,
        resolvedTarget.ownerId,
        resolvedTarget.category,
        destParentId,
        String(sub.name),
        ts,
        ts
      );
      createdFolderIds.push(nfid);
      copiedFolders.push({ id: nfid, name: String(sub.name) });
      cloneFolderSubtree(String(sub.id), nfid);
    }
  };

  db.exec('BEGIN;');
  try {
    for (const f of folderRows) {
      const id = String(f.id);
      const clientKey = `folder:${id}`;
      const conflict = conflictMap.get(clientKey);
      let nextName = String(f.name);
      if (conflict) {
        const res = getResolutionFor(params.resolutions, clientKey, effectivePolicy);
        if (res.action === 'skip') {
          skippedCount += 1;
          continue;
        } else if (res.action === 'keep_both') {
          nextName = conflict.suggestedKeepBothName;
        } else if (res.action === 'rename' && res.newName?.trim()) {
          nextName = sanitizeSingleSegmentName(res.newName.trim());
        } else if (res.action === 'merge') {
          // Clone subtree directly into existing destination folder
          const subFiles = db.prepare('SELECT * FROM managed_files WHERE folder_id = ? AND deleted_at IS NULL').all(id) as Array<Record<string, unknown>>;
          for (const sf of subFiles) {
            const name = generateKeepBothName(String(sf.display_name), 'file', (cand) =>
              Boolean(
                db
                  .prepare('SELECT id FROM managed_files WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(folder_id, \'\') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL')
                  .get(resolvedTarget.ownerType, resolvedTarget.ownerId, resolvedTarget.category, conflict.existingId, cand)
              )
            );
            const nid = newId();
            insertFileStmt.run(
              nid,
              resolvedTarget.ownerType,
              resolvedTarget.ownerId,
              resolvedTarget.category,
              conflict.existingId,
              name,
              String(sf.mime_type),
              Number(sf.size_bytes),
              String(sf.storage_key),
              String(sf.checksum || ''),
              String(sf.tags_json || '[]'),
              ts,
              ts
            );
            createdFileIds.push(nid);
            copiedFiles.push({ id: nid, displayName: name });
          }
          const subFolders = db.prepare('SELECT * FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL').all(id) as Array<Record<string, unknown>>;
          for (const sub of subFolders) {
            const nfId = newId();
            const subName = generateKeepBothName(String(sub.name), 'folder', (cand) =>
              Boolean(
                db
                  .prepare('SELECT id FROM managed_folders WHERE owner_type = ? AND owner_id = ? AND category = ? AND COALESCE(parent_id, \'\') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
                  .get(resolvedTarget.ownerType, resolvedTarget.ownerId, resolvedTarget.category, conflict.existingId, cand)
              )
            );
            insertFolderStmt.run(nfId, resolvedTarget.ownerType, resolvedTarget.ownerId, resolvedTarget.category, conflict.existingId, subName, ts, ts);
            createdFolderIds.push(nfId);
            copiedFolders.push({ id: nfId, name: subName });
            cloneFolderSubtree(String(sub.id), nfId);
          }
          continue;
        } else if (res.action === 'replace') {
          db.prepare('UPDATE managed_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, conflict.existingId);
          replacedIds.push({ entityType: 'managed_folder', id: conflict.existingId });
        }
      }

      const nfid = newId();
      insertFolderStmt.run(
        nfid,
        resolvedTarget.ownerType,
        resolvedTarget.ownerId,
        resolvedTarget.category,
        resolvedTarget.folderId,
        nextName,
        ts,
        ts
      );
      createdFolderIds.push(nfid);
      copiedFolders.push({ id: nfid, name: nextName });
      cloneFolderSubtree(id, nfid);
    }

    for (const f of fileRows) {
      const id = String(f.id);
      const clientKey = `file:${id}`;
      const conflict = conflictMap.get(clientKey);
      let nextName = String(f.display_name);
      if (conflict) {
        const res = getResolutionFor(params.resolutions, clientKey, effectivePolicy);
        if (res.action === 'skip') {
          skippedCount += 1;
          continue;
        } else if (res.action === 'keep_both') {
          nextName = conflict.suggestedKeepBothName;
        } else if (res.action === 'rename' && res.newName?.trim()) {
          nextName = sanitizeSingleSegmentName(res.newName.trim());
        } else if (res.action === 'replace') {
          db.prepare('UPDATE managed_files SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, conflict.existingId);
          replacedIds.push({ entityType: 'file', id: conflict.existingId });
        }
      }

      const nid = newId();
      insertFileStmt.run(
        nid,
        resolvedTarget.ownerType,
        resolvedTarget.ownerId,
        resolvedTarget.category,
        resolvedTarget.folderId,
        nextName,
        String(f.mime_type),
        Number(f.size_bytes),
        String(f.storage_key),
        String(f.checksum || ''),
        String(f.tags_json || '[]'),
        ts,
        ts
      );
      createdFileIds.push(nid);
      copiedFiles.push({ id: nid, displayName: nextName });
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    return {
      ok: false,
      status: 500,
      error: 'COPY_FAILED',
      message: err instanceof Error ? err.message : String(err),
    };
  }

  const copiedCount = copiedFiles.length + copiedFolders.length;
  let historyId: string | undefined;
  if (params.logChange && copiedCount > 0) {
    historyId = params.logChange({
      module: 'files',
      action: 'copy',
      entityType: createdFilesEntityType(createdFileIds, createdFolderIds),
      entityId: createdFileIds[0] || createdFolderIds[0] || '',
      summary: `Copied ${copiedCount} item${copiedCount === 1 ? '' : 's'}`,
      reversible: true,
      operationPayload: {
        kind: 'file_copy',
        createdFileIds,
        createdFolderIds,
        replacedIds,
      },
    });
  }

  return { ok: true, copiedCount, copiedFiles, copiedFolders, historyId, skippedCount };
}

function createdFilesEntityType(fileIds: string[], folderIds: string[]): string {
  if (fileIds.length > 0) return 'file';
  if (folderIds.length > 0) return 'managed_folder';
  return 'file';
}

// Standard CRC32 + STORE/DEFLATE ZIP builder using Node built-in zlib
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBuffer(entries: Array<{ archivePath: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const entry of entries) {
    const cleanPath = entry.archivePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanPath, 'utf-8');
    const uncompressed = entry.data;
    const crc = crc32(uncompressed);
    const compressed = uncompressed.length > 128 ? zlib.deflateRawSync(uncompressed) : uncompressed;
    const method = compressed.length < uncompressed.length ? 8 : 0;
    const payload = method === 8 ? compressed : uncompressed;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, payload);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export function collectArchiveEntriesForSelection(
  db: DatabaseSync,
  filesDir: string,
  fileIds: string[],
  folderIds: string[]
): Array<{ archivePath: string; data: Buffer }> {
  const entries: Array<{ archivePath: string; data: Buffer }> = [];
  const usedPaths = new Set<string>();

  const pushUniqueFile = (relPath: string, storageKey: string) => {
    try {
      const fullPath = resolveSafeManagedPath(filesDir, storageKey);
      if (!fs.existsSync(fullPath)) return;
      const data = fs.readFileSync(fullPath);
      let candidate = relPath.replace(/^\/+/, '');
      if (usedPaths.has(candidate.toLowerCase())) {
        const ext = path.posix.extname(candidate);
        const dir = path.posix.dirname(candidate);
        const base = path.posix.basename(candidate, ext);
        let idx = 1;
        do {
          const nextName = `${base} (${idx})${ext}`;
          candidate = dir === '.' ? nextName : `${dir}/${nextName}`;
          idx += 1;
        } while (usedPaths.has(candidate.toLowerCase()) && idx < 200);
      }
      usedPaths.add(candidate.toLowerCase());
      entries.push({ archivePath: candidate, data });
    } catch {
      // ignore missing/unsafe path
    }
  };

  for (const fid of fileIds) {
    const f = db
      .prepare('SELECT display_name, storage_key FROM managed_files WHERE id = ? AND deleted_at IS NULL')
      .get(fid) as { display_name: string; storage_key: string } | undefined;
    if (f) {
      pushUniqueFile(f.display_name, f.storage_key);
    }
  }

  const walkFolder = (folderId: string, prefix: string) => {
    const subFiles = db
      .prepare('SELECT display_name, storage_key FROM managed_files WHERE folder_id = ? AND deleted_at IS NULL')
      .all(folderId) as Array<{ display_name: string; storage_key: string }>;
    for (const f of subFiles) {
      pushUniqueFile(`${prefix}/${f.display_name}`, f.storage_key);
    }
    const subFolders = db
      .prepare('SELECT id, name FROM managed_folders WHERE parent_id = ? AND deleted_at IS NULL')
      .all(folderId) as Array<{ id: string; name: string }>;
    for (const sf of subFolders) {
      walkFolder(sf.id, `${prefix}/${sanitizeSingleSegmentName(sf.name)}`);
    }
  };

  for (const dirId of folderIds) {
    const folder = db
      .prepare('SELECT id, name FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
      .get(dirId) as { id: string; name: string } | undefined;
    if (folder) {
      walkFolder(folder.id, sanitizeSingleSegmentName(folder.name));
    }
  }

  return entries;
}

// --- UNIFIED UNDO & REDO ENGINE ---

export function executeHistoryUndo(
  db: DatabaseSync,
  historyId: string,
  binTableMap: Record<string, string>
): { ok: true; message: string } | { ok: false; status: number; error: string; message: string } {
  const row = db.prepare('SELECT * FROM change_history WHERE id = ?').get(historyId) as Record<string, unknown> | undefined;
  if (!row || !row.reversible || row.undone) {
    return { ok: false, status: 400, error: 'UNSUPPORTED', message: 'Operation cannot be undone.' };
  }

  const payloadRaw = row.operation_payload_json ? String(row.operation_payload_json) : null;
  if (payloadRaw) {
    try {
      const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
      const ts = nowIso();
      if (payload.kind === 'file_move' && Array.isArray(payload.items)) {
        const items = payload.items as Array<{
          kind: 'folder' | 'file';
          id: string;
          prevOwnerType: string;
          prevOwnerId: string;
          prevCategory: string;
          prevParentId: string | null;
          prevName: string;
        }>;
        db.exec('BEGIN;');
        try {
          for (const it of items) {
            if (it.kind === 'folder') {
              db.prepare(
                'UPDATE managed_folders SET owner_type = ?, owner_id = ?, category = ?, parent_id = ?, name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
              ).run(it.prevOwnerType, it.prevOwnerId, it.prevCategory, it.prevParentId, it.prevName, ts, it.id);
              updateFolderTreeOwnerContext(db, it.id, it.prevOwnerType, it.prevOwnerId, it.prevCategory, ts);
            } else {
              db.prepare(
                'UPDATE managed_files SET owner_type = ?, owner_id = ?, category = ?, folder_id = ?, display_name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
              ).run(it.prevOwnerType, it.prevOwnerId, it.prevCategory, it.prevParentId, it.prevName, ts, it.id);
            }
          }
          db.prepare('UPDATE change_history SET undone = 1, redo_available = 1 WHERE id = ?').run(historyId);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        return { ok: true, message: 'Undid move operation.' };
      }

      if (payload.kind === 'file_copy') {
        const fileIds = Array.isArray(payload.createdFileIds) ? (payload.createdFileIds as string[]) : [];
        const folderIds = Array.isArray(payload.createdFolderIds) ? (payload.createdFolderIds as string[]) : [];
        db.exec('BEGIN;');
        try {
          for (const fid of fileIds) {
            db.prepare('UPDATE managed_files SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, fid);
          }
          for (const dirId of folderIds) {
            db.prepare('UPDATE managed_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, dirId);
          }
          db.prepare('UPDATE change_history SET undone = 1, redo_available = 1 WHERE id = ?').run(historyId);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        return { ok: true, message: 'Undid copy operation.' };
      }

      if (payload.kind === 'file_rename') {
        const entityKind = payload.entityKind as 'file' | 'folder';
        const targetId = String(payload.id);
        const prevName = String(payload.prevName);
        if (entityKind === 'folder') {
          db.prepare('UPDATE managed_folders SET name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(prevName, ts, targetId);
        } else {
          db.prepare('UPDATE managed_files SET display_name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(prevName, ts, targetId);
        }
        db.prepare('UPDATE change_history SET undone = 1, redo_available = 1 WHERE id = ?').run(historyId);
        return { ok: true, message: `Restored name "${prevName}".` };
      }
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: 'UNDO_FAILED',
        message: err instanceof Error ? err.message : 'Undo failed.',
      };
    }
  }

  if (row.batch_id) {
    try {
      const result = undoDeletionBatch(db, String(row.batch_id));
      db.prepare('UPDATE change_history SET undone = 1, redo_available = 1 WHERE id = ?').run(historyId);
      return { ok: true, message: result.summary || 'Restored deleted batch.' };
    } catch (err) {
      return { ok: false, status: 400, error: 'UNDO_FAILED', message: err instanceof Error ? err.message : 'Undo failed' };
    }
  }

  const table = binTableMap[String(row.entity_type)];
  if (!table) {
    return { ok: false, status: 400, error: 'UNSUPPORTED', message: 'Entity type undo not supported' };
  }
  if (row.action === 'delete') {
    const r = restoreBinItem(db, { entityType: String(row.entity_type), id: String(row.entity_id) });
    if (!r.ok) {
      return { ok: false, status: r.status, error: r.error, message: r.message };
    }
  } else if (row.action === 'create') {
    db.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ?`).run(nowIso(), String(row.entity_id));
  }
  db.prepare('UPDATE change_history SET undone = 1, redo_available = 1 WHERE id = ?').run(historyId);
  return { ok: true, message: 'Reverted operation.' };
}

export function executeHistoryRedo(
  db: DatabaseSync,
  historyId: string,
  binTableMap: Record<string, string>
): { ok: true; message: string } | { ok: false; status: number; error: string; message: string } {
  const row = db.prepare('SELECT * FROM change_history WHERE id = ?').get(historyId) as Record<string, unknown> | undefined;
  if (!row || !row.reversible || !row.undone) {
    return { ok: false, status: 400, error: 'UNSUPPORTED', message: 'Only undone reversible actions can be redone.' };
  }

  const ts = nowIso();
  const payloadRaw = row.operation_payload_json ? String(row.operation_payload_json) : null;
  if (payloadRaw) {
    try {
      const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
      if (payload.kind === 'file_move' && Array.isArray(payload.items)) {
        const items = payload.items as Array<{
          kind: 'folder' | 'file';
          id: string;
          newOwnerType: string;
          newOwnerId: string;
          newCategory: string;
          newParentId: string | null;
          newName: string;
        }>;
        db.exec('BEGIN;');
        try {
          for (const it of items) {
            if (it.kind === 'folder') {
              db.prepare(
                'UPDATE managed_folders SET owner_type = ?, owner_id = ?, category = ?, parent_id = ?, name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
              ).run(it.newOwnerType, it.newOwnerId, it.newCategory, it.newParentId, it.newName, ts, it.id);
              updateFolderTreeOwnerContext(db, it.id, it.newOwnerType, it.newOwnerId, it.newCategory, ts);
            } else {
              db.prepare(
                'UPDATE managed_files SET owner_type = ?, owner_id = ?, category = ?, folder_id = ?, display_name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
              ).run(it.newOwnerType, it.newOwnerId, it.newCategory, it.newParentId, it.newName, ts, it.id);
            }
          }
          db.prepare('UPDATE change_history SET undone = 0, redo_available = 0 WHERE id = ?').run(historyId);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        return { ok: true, message: 'Redid move operation.' };
      }

      if (payload.kind === 'file_copy') {
        const fileIds = Array.isArray(payload.createdFileIds) ? (payload.createdFileIds as string[]) : [];
        const folderIds = Array.isArray(payload.createdFolderIds) ? (payload.createdFolderIds as string[]) : [];
        db.exec('BEGIN;');
        try {
          for (const dirId of folderIds) {
            db.prepare('UPDATE managed_folders SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(ts, dirId);
          }
          for (const fid of fileIds) {
            db.prepare('UPDATE managed_files SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(ts, fid);
          }
          db.prepare('UPDATE change_history SET undone = 0, redo_available = 0 WHERE id = ?').run(historyId);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        return { ok: true, message: 'Redid copy operation.' };
      }

      if (payload.kind === 'file_rename') {
        const entityKind = payload.entityKind as 'file' | 'folder';
        const targetId = String(payload.id);
        const newName = String(payload.newName);
        if (entityKind === 'folder') {
          db.prepare('UPDATE managed_folders SET name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(newName, ts, targetId);
        } else {
          db.prepare('UPDATE managed_files SET display_name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(newName, ts, targetId);
        }
        db.prepare('UPDATE change_history SET undone = 0, redo_available = 0 WHERE id = ?').run(historyId);
        return { ok: true, message: `Reapplied rename "${newName}".` };
      }
    } catch (err) {
      return { ok: false, status: 400, error: 'REDO_FAILED', message: err instanceof Error ? err.message : 'Redo failed.' };
    }
  }

  // Soft-delete redo for batch or single delete
  if (row.batch_id) {
    const batchId = String(row.batch_id);
    db.prepare('UPDATE managed_files SET deleted_at = ? WHERE delete_batch_id = ?').run(ts, batchId);
    db.prepare('UPDATE managed_folders SET deleted_at = ? WHERE delete_batch_id = ?').run(ts, batchId);
    db.prepare('UPDATE notes SET deleted_at = ? WHERE delete_batch_id = ?').run(ts, batchId);
    db.prepare('UPDATE note_folders SET deleted_at = ? WHERE delete_batch_id = ?').run(ts, batchId);
    db.prepare('UPDATE change_history SET undone = 0, redo_available = 0 WHERE id = ?').run(historyId);
    return { ok: true, message: 'Redid deletion batch.' };
  }

  const table = binTableMap[String(row.entity_type)];
  if (!table) {
    return { ok: false, status: 400, error: 'UNSUPPORTED', message: 'Entity redo not supported.' };
  }
  if (row.action === 'delete') {
    db.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ?`).run(ts, String(row.entity_id));
  } else if (row.action === 'create') {
    db.prepare(`UPDATE ${table} SET deleted_at = NULL WHERE id = ?`).run(String(row.entity_id));
  }
  db.prepare('UPDATE change_history SET undone = 0, redo_available = 0 WHERE id = ?').run(historyId);
  return { ok: true, message: 'Redid operation.' };
}

export interface ZipArchiveEntryInfo {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  method: number;
  isDirectory: boolean;
}

export function listZipEntriesFromFile(
  filePath: string,
  maxEntries = 1000
): { entries: ZipArchiveEntryInfo[]; totalEntries: number; truncated: boolean } {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  if (fileSize < 22) {
    throw new Error('INVALID_ARCHIVE: File is too small to be a valid ZIP archive.');
  }

  const fd = fs.openSync(filePath, 'r');
  try {
    const tailLen = Math.min(fileSize, 65558);
    const tailOffset = fileSize - tailLen;
    const tailBuf = Buffer.alloc(tailLen);
    fs.readSync(fd, tailBuf, 0, tailLen, tailOffset);

    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        const commentLen = tailBuf.readUInt16LE(i + 20);
        if (i + 22 + commentLen <= tailLen) {
          eocdPos = i;
          break;
        }
      }
    }
    if (eocdPos < 0) {
      throw new Error('INVALID_ARCHIVE: Missing ZIP End-of-Central-Directory record.');
    }

    const totalEntries = tailBuf.readUInt16LE(eocdPos + 10);
    const cdSize = tailBuf.readUInt32LE(eocdPos + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdPos + 16);

    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('UNSUPPORTED_ARCHIVE: ZIP64 central directory listing is not supported.');
    }
    if (cdOffset + cdSize > fileSize) {
      throw new Error('INVALID_ARCHIVE: Corrupted ZIP central directory bounds.');
    }

    const cappedCdSize = Math.min(cdSize, 16 * 1024 * 1024);
    const cdBuf = Buffer.alloc(cappedCdSize);
    fs.readSync(fd, cdBuf, 0, cappedCdSize, cdOffset);

    const entries: ZipArchiveEntryInfo[] = [];
    let cursor = 0;
    while (cursor + 46 <= cdBuf.length && entries.length < maxEntries) {
      if (cdBuf.readUInt32LE(cursor) !== 0x02014b50) {
        break;
      }
      const method = cdBuf.readUInt16LE(cursor + 10);
      const compressedSize = cdBuf.readUInt32LE(cursor + 20);
      const uncompressedSize = cdBuf.readUInt32LE(cursor + 24);
      const nameLen = cdBuf.readUInt16LE(cursor + 28);
      const extraLen = cdBuf.readUInt16LE(cursor + 30);
      const commentLen = cdBuf.readUInt16LE(cursor + 32);
      const nameStart = cursor + 46;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > cdBuf.length) break;
      const name = cdBuf.toString('utf-8', nameStart, nameEnd);
      entries.push({
        name,
        compressedSize,
        uncompressedSize,
        method,
        isDirectory: name.endsWith('/'),
      });
      cursor = nameEnd + extraLen + commentLen;
    }

    return {
      entries,
      totalEntries: Math.max(totalEntries, entries.length),
      truncated: entries.length < totalEntries,
    };
  } finally {
    fs.closeSync(fd);
  }
}

