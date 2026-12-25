import type { DatabaseSync } from 'node:sqlite';
import { isValidInternalEntityId } from '../shared/componentNoteIntegration';
import { extractNotePlainText, normalizeNoteDocument } from '../shared/noteLayout';
import type { NoteDocumentPayload } from '../shared/types';
import { newId, nowIso } from './db';
import { isVaultEntityId } from './integrationService';

export interface ComponentNoteLinkSummary {
  linkId: string;
  componentId: string;
  noteId: string;
  linkedAt: string;
  note: {
    id: string;
    title: string;
    folderId: string | null;
    folderName: string | null;
    pinned: boolean;
    parentNoteId: string | null;
    parentBoxId: string | null;
    sharedContentId: string;
    revision: number;
    plainTextExcerpt: string;
    noteType: 'note' | 'shared_child';
    createdAt: string;
    updatedAt: string;
  };
  linkedComponentCount: number;
}

export interface LinkedComponentSummary {
  linkId: string;
  componentId: string;
  name: string;
  category: string;
  modelType: string;
  storageLocation: string;
  quantity: number;
  unit: string;
  linkedAt: string;
}

export type ComponentNotesServiceError = {
  ok: false;
  status: number;
  error: string;
  message: string;
};

function defaultNoteDoc(): NoteDocumentPayload {
  return normalizeNoteDocument({
    flowHtml: '',
    objects: [],
    writingRegions: [],
  });
}

function assertActiveComponent(
  db: DatabaseSync,
  componentId: string
): { id: string; name: string; category: string } | ComponentNotesServiceError {
  if (!isValidInternalEntityId(componentId)) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Invalid component ID.' };
  }
  const row = db
    .prepare('SELECT id, name, category FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(componentId) as { id: string; name: string; category: string } | undefined;
  if (!row) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Tool or component not found.' };
  }
  return row;
}

function assertActiveNote(
  db: DatabaseSync,
  noteId: string
): { id: string; title: string } | ComponentNotesServiceError {
  if (!isValidInternalEntityId(noteId)) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Invalid note ID.' };
  }
  if (isVaultEntityId(db, noteId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes cannot be linked to Tools & Components.',
    };
  }
  const row = db
    .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
    .get(noteId) as { id: string; title: string } | undefined;
  if (!row) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Note not found or is in Recycle Bin.' };
  }
  return row;
}

function mirrorEntityLink(db: DatabaseSync, componentId: string, noteId: string, linkId: string, createdAt: string): void {
  const existing = db
    .prepare(
      `SELECT id FROM entity_links
       WHERE ((source_type = 'inventory_item' AND source_id = ? AND target_type = 'note' AND target_id = ?)
          OR  (source_type = 'note' AND source_id = ? AND target_type = 'inventory_item' AND target_id = ?))`
    )
    .get(componentId, noteId, noteId, componentId);
  if (!existing) {
    db.prepare(
      `INSERT OR IGNORE INTO entity_links (id, source_type, source_id, target_type, target_id, relation, metadata_json, created_at)
       VALUES (?, 'inventory_item', ?, 'note', ?, 'component_note', '{}', ?)`
    ).run(linkId, componentId, noteId, createdAt);
  }
}

function removeMirroredEntityLink(db: DatabaseSync, componentId: string, noteId: string): void {
  db.prepare(
    `DELETE FROM entity_links
     WHERE (source_type = 'inventory_item' AND source_id = ? AND target_type = 'note' AND target_id = ?)
        OR (source_type = 'note' AND source_id = ? AND target_type = 'inventory_item' AND target_id = ?)`
  ).run(componentId, noteId, noteId, componentId);
}

export function listLinkedNotesForComponent(
  db: DatabaseSync,
  componentId: string
): { ok: true; items: ComponentNoteLinkSummary[] } | ComponentNotesServiceError {
  const comp = assertActiveComponent(db, componentId);
  if ('ok' in comp) return comp;

  const rows = db
    .prepare(
      `SELECT
         l.id AS link_id,
         l.component_id,
         l.note_id,
         l.created_at AS linked_at,
         n.id,
         n.title,
         n.folder_id,
         nf.name AS folder_name,
         n.pinned,
         n.parent_note_id,
         n.parent_box_id,
         n.shared_content_id,
         n.created_at,
         n.updated_at,
         snc.plain_text,
         snc.revision,
         snc.updated_at AS content_updated_at,
         (
           SELECT COUNT(*)
           FROM component_note_links cl2
           JOIN inventory_items inv2 ON inv2.id = cl2.component_id AND inv2.deleted_at IS NULL
           WHERE cl2.note_id = n.id
         ) AS linked_component_count
       FROM component_note_links l
       JOIN notes n ON n.id = l.note_id AND n.deleted_at IS NULL
       LEFT JOIN note_folders nf ON nf.id = n.folder_id
       LEFT JOIN shared_note_contents snc ON snc.id = n.shared_content_id
       WHERE l.component_id = ?
       ORDER BY n.pinned DESC, COALESCE(snc.updated_at, n.updated_at) DESC, l.created_at DESC`
    )
    .all(componentId) as Array<Record<string, unknown>>;

  const items: ComponentNoteLinkSummary[] = [];
  for (const r of rows) {
    const noteId = String(r.note_id);
    if (isVaultEntityId(db, noteId)) continue;
    const plain = String(r.plain_text || '').replace(/\s+/g, ' ').trim();
    const updatedAt = String(r.content_updated_at || r.updated_at || r.created_at || '');
    items.push({
      linkId: String(r.link_id),
      componentId: String(r.component_id),
      noteId,
      linkedAt: String(r.linked_at),
      note: {
        id: noteId,
        title: String(r.title || 'Untitled Note'),
        folderId: r.folder_id ? String(r.folder_id) : null,
        folderName: r.folder_name ? String(r.folder_name) : null,
        pinned: Boolean(r.pinned),
        parentNoteId: r.parent_note_id ? String(r.parent_note_id) : null,
        parentBoxId: r.parent_box_id ? String(r.parent_box_id) : null,
        sharedContentId: String(r.shared_content_id || ''),
        revision: Number(r.revision ?? 1),
        plainTextExcerpt: plain.slice(0, 220),
        noteType: r.parent_note_id ? 'shared_child' : 'note',
        createdAt: String(r.created_at || ''),
        updatedAt,
      },
      linkedComponentCount: Number(r.linked_component_count ?? 1),
    });
  }

  return { ok: true, items };
}

export function listLinkedComponentsForNote(
  db: DatabaseSync,
  noteId: string
): { ok: true; items: LinkedComponentSummary[] } | ComponentNotesServiceError {
  if (!isValidInternalEntityId(noteId)) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Invalid note ID.' };
  }
  if (isVaultEntityId(db, noteId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes cannot access component backlinks.',
    };
  }
  const rows = db
    .prepare(
      `SELECT
         l.id AS link_id,
         l.component_id,
         l.created_at AS linked_at,
         i.name,
         i.category,
         i.model_type,
         i.storage_location,
         i.quantity,
         i.unit
       FROM component_note_links l
       JOIN inventory_items i ON i.id = l.component_id AND i.deleted_at IS NULL
       WHERE l.note_id = ?
       ORDER BY i.name ASC`
    )
    .all(noteId) as Array<Record<string, unknown>>;

  return {
    ok: true,
    items: rows.map((r) => ({
      linkId: String(r.link_id),
      componentId: String(r.component_id),
      name: String(r.name || 'Component'),
      category: String(r.category || ''),
      modelType: String(r.model_type || ''),
      storageLocation: String(r.storage_location || ''),
      quantity: Number(r.quantity ?? 0),
      unit: String(r.unit || 'pcs'),
      linkedAt: String(r.linked_at || ''),
    })),
  };
}

export function getComponentNoteCounts(db: DatabaseSync): Record<string, number> {
  const rows = db
    .prepare(
      `SELECT l.component_id, COUNT(*) AS cnt
       FROM component_note_links l
       JOIN inventory_items i ON i.id = l.component_id AND i.deleted_at IS NULL
       JOIN notes n ON n.id = l.note_id AND n.deleted_at IS NULL
       GROUP BY l.component_id`
    )
    .all() as Array<{ component_id: string; cnt: number }>;

  const out: Record<string, number> = {};
  for (const r of rows) {
    out[String(r.component_id)] = Number(r.cnt || 0);
  }
  return out;
}

/**
 * Atomically creates a canonical Procurator note and links it to the component in one transaction.
 * If validation or persistence fails, rolls back completely leaving zero partial records.
 */
export function createAndLinkNoteForComponent(
  db: DatabaseSync,
  componentId: string,
  opts: {
    title?: string;
    folderId?: string | null;
    pinned?: boolean;
    document?: Partial<NoteDocumentPayload> | null;
  }
):
  | { ok: true; noteId: string; linkId: string; createdAt: string }
  | ComponentNotesServiceError {
  const comp = assertActiveComponent(db, componentId);
  if ('ok' in comp) return comp;

  const title = String(opts.title || `${comp.name} Notes`).trim() || `${comp.name} Notes`;
  let folderId: string | null = null;
  if (opts.folderId && typeof opts.folderId === 'string' && opts.folderId.trim()) {
    const cleanFolder = opts.folderId.trim();
    if (isVaultEntityId(db, cleanFolder)) {
      return {
        ok: false,
        status: 403,
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes folders cannot be used for component notes.',
      };
    }
    const fRow = db.prepare('SELECT id FROM note_folders WHERE id = ?').get(cleanFolder);
    if (!fRow) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Selected note folder not found.' };
    }
    folderId = cleanFolder;
  }

  const doc = opts.document ? normalizeNoteDocument(opts.document) : defaultNoteDoc();
  const plainText = extractNotePlainText(doc);
  const noteId = newId();
  const contentId = newId();
  const linkId = newId();
  const ts = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      'INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
    ).run(contentId, JSON.stringify(doc), plainText, ts);

    db.prepare(
      `INSERT INTO notes (id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL)`
    ).run(noteId, title, folderId, opts.pinned ? 1 : 0, contentId, ts, ts);

    db.prepare(
      `INSERT INTO component_note_links (id, component_id, note_id, created_at)
       VALUES (?, ?, ?, ?)`
    ).run(linkId, componentId, noteId, ts);

    mirrorEntityLink(db, componentId, noteId, linkId, ts);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { ok: true, noteId, linkId, createdAt: ts };
}

/**
 * Atomically and idempotently links one or more existing non-private notes to a component.
 * Duplicate links are ignored cleanly without throwing; any Vault ID rejects with 403 VAULT_ISOLATION.
 */
export function linkNotesToComponent(
  db: DatabaseSync,
  componentId: string,
  rawNoteIds: unknown[]
):
  | {
      ok: true;
      linkedNoteIds: string[];
      alreadyLinkedNoteIds: string[];
      totalLinkedCount: number;
    }
  | ComponentNotesServiceError {
  const comp = assertActiveComponent(db, componentId);
  if ('ok' in comp) return comp;

  if (!Array.isArray(rawNoteIds) || rawNoteIds.length === 0) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'At least one noteId is required.' };
  }

  const uniqueNoteIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawNoteIds) {
    if (!isValidInternalEntityId(raw)) {
      return { ok: false, status: 400, error: 'VALIDATION', message: 'One or more note IDs are invalid.' };
    }
    const clean = raw.trim();
    if (!seen.has(clean)) {
      seen.add(clean);
      uniqueNoteIds.push(clean);
    }
  }

  // Validate every note BEFORE writing so partial failures never occur
  for (const noteId of uniqueNoteIds) {
    const check = assertActiveNote(db, noteId);
    if ('ok' in check) return check;
  }

  const linkedNoteIds: string[] = [];
  const alreadyLinkedNoteIds: string[] = [];
  const ts = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    const findExisting = db.prepare(
      'SELECT id FROM component_note_links WHERE component_id = ? AND note_id = ?'
    );
    const insertLink = db.prepare(
      'INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)'
    );

    for (const noteId of uniqueNoteIds) {
      const existing = findExisting.get(componentId, noteId) as { id: string } | undefined;
      if (existing) {
        alreadyLinkedNoteIds.push(noteId);
        mirrorEntityLink(db, componentId, noteId, existing.id, ts);
      } else {
        const linkId = newId();
        insertLink.run(linkId, componentId, noteId, ts);
        mirrorEntityLink(db, componentId, noteId, linkId, ts);
        linkedNoteIds.push(noteId);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const countRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM component_note_links l
       JOIN notes n ON n.id = l.note_id AND n.deleted_at IS NULL
       WHERE l.component_id = ?`
    )
    .get(componentId) as { cnt: number };

  return {
    ok: true,
    linkedNoteIds,
    alreadyLinkedNoteIds,
    totalLinkedCount: Number(countRow?.cnt ?? 0),
  };
}

/**
 * Unlinks a single component-note association without touching the canonical note,
 * its attachments, or any other component/project links.
 */
export function unlinkNoteFromComponent(
  db: DatabaseSync,
  componentId: string,
  noteId: string
): { ok: true; unlinked: boolean } | ComponentNotesServiceError {
  if (!isValidInternalEntityId(componentId) || !isValidInternalEntityId(noteId)) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Invalid componentId or noteId.' };
  }
  if (isVaultEntityId(db, noteId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes cannot be accessed through component links.',
    };
  }

  let removed = 0;
  db.exec('BEGIN IMMEDIATE;');
  try {
    const res = db
      .prepare('DELETE FROM component_note_links WHERE component_id = ? AND note_id = ?')
      .run(componentId, noteId);
    removed = Number(res.changes || 0);
    removeMirroredEntityLink(db, componentId, noteId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { ok: true, unlinked: removed > 0 };
}

/**
 * Removes all associations for a component (used when deleting a component)
 * while leaving every linked note and attachment completely intact.
 */
export function removeAllComponentNoteLinksForComponent(db: DatabaseSync, componentId: string): number {
  const res = db.prepare('DELETE FROM component_note_links WHERE component_id = ?').run(componentId);
  db.prepare(
    `DELETE FROM entity_links
     WHERE (source_type = 'inventory_item' AND source_id = ?)
        OR (target_type = 'inventory_item' AND target_id = ?)`
  ).run(componentId, componentId);
  return Number(res.changes || 0);
}

/**
 * Syncs a generic entity_links insertion into component_note_links when linking note <-> inventory_item.
 */
export function syncEntityLinkToComponentNoteLink(
  db: DatabaseSync,
  sourceType: string,
  sourceId: string,
  targetType: string,
  targetId: string,
  linkId: string,
  createdAt: string
): void {
  if (sourceType === 'inventory_item' && targetType === 'note') {
    db.prepare(
      'INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)'
    ).run(linkId, sourceId, targetId, createdAt);
  } else if (sourceType === 'note' && targetType === 'inventory_item') {
    db.prepare(
      'INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)'
    ).run(linkId, targetId, sourceId, createdAt);
  }
}

/**
 * Syncs a generic entity_links deletion into component_note_links when unlinking note <-> inventory_item.
 */
export function syncEntityLinkRemovalToComponentNoteLink(
  db: DatabaseSync,
  sourceType: string,
  sourceId: string,
  targetType: string,
  targetId: string
): void {
  if (sourceType === 'inventory_item' && targetType === 'note') {
    db.prepare('DELETE FROM component_note_links WHERE component_id = ? AND note_id = ?').run(sourceId, targetId);
  } else if (sourceType === 'note' && targetType === 'inventory_item') {
    db.prepare('DELETE FROM component_note_links WHERE component_id = ? AND note_id = ?').run(targetId, sourceId);
  }
}
