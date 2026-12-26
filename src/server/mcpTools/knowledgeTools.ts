import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import { z } from 'zod';
import {
  buildRevisionOccurrences,
  escapeHtml,
  todayLocalDate,
} from '../../shared/domainLogic';
import {
  buildNoteHtmlExport,
  buildNoteSvgExport,
  buildNoteTextExport,
  extractNotePlainText,
  normalizeImageCrop,
  normalizeNoteDocument,
} from '../../shared/noteLayout';
import type { ActiveTimeSegment } from '../../shared/analyticsTypes';
import { containsPathTraversal, isHardExcludedTarget, sanitizeNoteHtml } from '../../shared/mcpTypes';
import type {
  NoteBoxDisplayMode,
  NoteCanvasObject,
  NoteDocumentPayload,
  NoteImageAlign,
  NoteImageWrapMode,
  NoteObjectPlacement,
  NoteWritingRegion,
} from '../../shared/types';
import { newId, nowIso, resolveSafeManagedPath } from '../db';
import { buildNoteFolderPath } from '../deletionService';
import { generateKeepBothName, sanitizeSingleSegmentName } from '../fileOpsService';
import {
  buildCanonicalAcademicMaps,
  createEntityLink,
  isValidLocalDate,
  isVaultEntityId,
  ALLOWED_LINKABLE_TYPES,
} from '../integrationService';
import { McpAuthError } from '../mcpAuthService';
import { ServiceError } from '../categoryService';
import {
  buildCanonicalActivityLookupMaps,
  listActivityCategories,
  mapSessionRecord,
  resolveActivityCategorySelection,
} from '../activityCategoryService';
import {
  createStudyGroup,
  createStudySection,
  ensureMaterialCategoriesForWorkspace,
  updateMaterialCategory,
} from '../studyHubService';
import {
  clampLimit,
  clampOffset,
  handleApprovalGatedTool,
  parseJsonSafe,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';
import { OperationConflictError } from '../operationCoordinator';

function detectNoteImageMime(buf: Buffer, fallbackMime?: string): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF87a') return 'image/gif';
  if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  const low = (fallbackMime || '').toLowerCase();
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(low)) return low;
  return null;
}

function saveNoteDocumentMutation(
  rt: McpToolRuntime,
  noteRow: Record<string, unknown>,
  nextDoc: NoteDocumentPayload,
  expectedRevision?: number
) {
  const noteId = String(noteRow.id);
  const contentId = String(noteRow.shared_content_id);
  const contentRow = rt.db
    .prepare('SELECT revision FROM shared_note_contents WHERE id = ?')
    .get(contentId) as { revision: number } | undefined;
  if (!contentRow) throw new McpAuthError(404, 'NOT_FOUND', 'Note content record missing.');
  if (expectedRevision !== undefined && Number(expectedRevision) !== contentRow.revision) {
    throw new McpAuthError(
      409,
      'REVISION_CONFLICT',
      `Expected revision ${expectedRevision} does not match current revision ${contentRow.revision}. Fetch get_note and retry.`
    );
  }
  const normalized = normalizeNoteDocument(nextDoc);
  const resolvedObjects = (normalized.objects || []).map((obj) => {
    if (obj.kind === 'textbox' && obj.sharedContentId) {
      const childRow = rt.db
        .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
        .get(obj.sharedContentId) as { document_json: string } | undefined;
      if (childRow) {
        const childDoc = parseJsonSafe<NoteDocumentPayload>(childRow.document_json, defaultNoteDoc());
        return { ...obj, htmlContent: childDoc.flowHtml };
      }
    }
    return obj;
  });
  const storedObjects = (normalized.objects || []).map((obj) =>
    obj.kind === 'textbox' && obj.sharedContentId ? { ...obj, htmlContent: '' } : obj
  );
  const storedDoc: NoteDocumentPayload = { ...normalized, objects: storedObjects };
  const plainText = extractNotePlainText({ ...normalized, objects: resolvedObjects });
  const ts = nowIso();
  rt.db.exec('BEGIN;');
  try {
    rt.db
      .prepare('UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(storedDoc), plainText, ts, contentId);
    rt.db.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(ts, noteId);
    rt.db.exec('COMMIT;');
  } catch (err) {
    rt.db.exec('ROLLBACK;');
    throw err;
  }
  return hydrateNoteRow(rt.db, rt.db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown>);
}

function defaultNoteDoc(): NoteDocumentPayload {
  return {
    schemaVersion: 3,
    flowHtml: '',
    writingRegions: [],
    objects: [],
    canvasWidth: 1120,
    canvasHeight: 760,
  };
}

function hydrateNoteRow(db: McpToolRuntime['db'], r: Record<string, unknown>) {
  const contentRow = db
    .prepare('SELECT document_json, plain_text, revision, updated_at FROM shared_note_contents WHERE id = ?')
    .get(String(r.shared_content_id)) as
    | { document_json: string; plain_text: string; revision: number; updated_at: string }
    | undefined;

  const doc = normalizeNoteDocument(parseJsonSafe<NoteDocumentPayload>(contentRow?.document_json, defaultNoteDoc()));
  const resolvedObjects: NoteCanvasObject[] = (doc.objects || []).map((obj) => {
    if (obj.kind === 'textbox' && obj.sharedContentId) {
      const sharedChild = db
        .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
        .get(obj.sharedContentId) as { document_json: string } | undefined;
      if (sharedChild) {
        const childDoc = parseJsonSafe<NoteDocumentPayload>(sharedChild.document_json, defaultNoteDoc());
        return { ...obj, htmlContent: childDoc.flowHtml };
      }
    }
    return obj;
  });

  return {
    id: String(r.id),
    title: String(r.title),
    folderId: r.folder_id ? String(r.folder_id) : null,
    pinned: Boolean(r.pinned),
    parentNoteId: r.parent_note_id ? String(r.parent_note_id) : null,
    parentBoxId: r.parent_box_id ? String(r.parent_box_id) : null,
    sharedContentId: String(r.shared_content_id),
    document: { ...doc, objects: resolvedObjects },
    plainText: String(contentRow?.plain_text || ''),
    plainTextExcerpt: String(contentRow?.plain_text || '').slice(0, 220),
    revision: Number(contentRow?.revision || 1),
    createdAt: String(r.created_at),
    updatedAt: String(contentRow?.updated_at || r.updated_at),
  };
}

function assertNoteAccess(rt: McpToolRuntime, client: McpToolRuntime['auth'] extends never ? never : Parameters<McpToolRuntime['auth']['assertAuthorized']>[0], noteId: string, action: 'read' | 'create' | 'update' | 'delete') {
  if (isHardExcludedTarget(noteId) || isVaultEntityId(rt.db, noteId)) {
    throw new McpAuthError(
      403,
      'VAULT_ISOLATION',
      'Safe Notes and Vault items are permanently excluded from MCP access.'
    );
  }
  const row = rt.db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Note not found.');
  const folderId = row.folder_id ? String(row.folder_id) : null;
  rt.auth.assertAuthorized(client, 'notes', action, { folderId });
  return row;
}

function registerKnowledgeApprovalExecutors(rt: McpToolRuntime): void {
  // delete_note
  rt.approvals.registerExecutor(
    'delete_note',
    async ({ args }) => {
      const id = String(args.id);
      const force = Boolean(args.force);
      const existing = rt.db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Note not found.');
      if (existing.parent_note_id && !force) {
        const parentAlive = rt.db
          .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
          .get(String(existing.parent_note_id)) as { id: string; title: string } | undefined;
        if (parentAlive) {
          throw new McpAuthError(
            409,
            'SHARED_CHILD_PROTECTED',
            `Shared child note is still linked from "${parentAlive.title}". Detach it first or set force: true.`
          );
        }
      }
      const origPath = buildNoteFolderPath(rt.db, existing.folder_id ? String(existing.folder_id) : null);
      const ts = nowIso();
      rt.db.exec('BEGIN;');
      try {
        rt.db
          .prepare('UPDATE notes SET deleted_at = ?, original_folder_id = ?, original_path = ? WHERE id = ?')
          .run(ts, existing.folder_id ? String(existing.folder_id) : null, origPath, id);
        rt.logChange('Notes', 'delete', 'note', id, `MCP moved note "${String(existing.title)}" to Recycle Bin`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, title: String(existing.title), recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved note "${String(existing.title)}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT shared_content_id, deleted_at FROM notes WHERE id = ?').get(String(expected.noteId)) as
        | { shared_content_id: string; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Note no longer exists.');
      const revRow = rt.db
        .prepare('SELECT revision FROM shared_note_contents WHERE id = ?')
        .get(row.shared_content_id) as { revision: number } | undefined;
      if (Number(revRow?.revision || 0) !== Number(expected.revision)) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Note content was edited after approval preview was created.');
      }
    }
  );

  // reschedule_revision
  rt.approvals.registerExecutor(
    'reschedule_revision',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT * FROM revision_plans WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Revision plan not found.');
      const maps = buildCanonicalAcademicMaps(rt.db);
      const existingOccs = parseJsonSafe<Array<Record<string, unknown>>>(String(existing.occurrences_json), []);
      const offsets = Array.isArray(args.offsets)
        ? (args.offsets as number[])
        : parseJsonSafe<number[]>(String(existing.offsets_json), [15, 30, 37, 44, 51, 58]);
      const eligibleDays = Array.isArray(args.eligibleDays)
        ? (args.eligibleDays as number[])
        : parseJsonSafe<number[]>(String(existing.eligible_days_json), [5, 6, 0]);
      const firstDate = args.firstStudiedDate && isValidLocalDate(args.firstStudiedDate)
        ? String(args.firstStudiedDate)
        : String(existing.first_studied_date);

      const updatedOccs = buildRevisionOccurrences(
        firstDate,
        offsets,
        eligibleDays,
        existingOccs as unknown as Parameters<typeof buildRevisionOccurrences>[3]
      );
      rt.db
        .prepare(
          'UPDATE revision_plans SET first_studied_date = ?, offsets_json = ?, eligible_days_json = ?, occurrences_json = ? WHERE id = ?'
        )
        .run(firstDate, JSON.stringify(offsets), JSON.stringify(eligibleDays), JSON.stringify(updatedOccs), id);

      const topicName =
        (existing.topic_id && maps.unitTitles.get(String(existing.topic_id))) || String(existing.topic_name);
      return {
        result: { id, topicName, firstStudiedDate: firstDate, offsets, eligibleDays, occurrences: updatedOccs },
        affectedIds: [id],
        summary: `Rescheduled revision cadence for "${topicName}"`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT occurrences_json, deleted_at FROM revision_plans WHERE id = ?')
        .get(String(expected.revisionId)) as { occurrences_json: string; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Revision plan no longer exists.');
      if (row.occurrences_json !== String(expected.occurrencesJson)) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Revision plan changed after approval preview was created.');
      }
    }
  );
}

export function buildKnowledgeTools(rt: McpToolRuntime): McpToolDefinition[] {
  registerKnowledgeApprovalExecutors(rt);

  return [
    // =========================================================================
    // NOTES (GENERAL NOTES ONLY — SAFE NOTES PERMANENTLY ISOLATED)
    // =========================================================================
    {
      name: 'search_notes',
      title: 'Search General Notes',
      description: 'Search General Notes by title or plain text content (Safe Notes vault is permanently excluded).',
      module: 'notes',
      action: 'search',
      readOnlyHint: true,
      inputShape: {
        query: z.string().min(1).max(200),
        folderId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const query = String(args.query || '').trim().toLowerCase();
        if (/(safe_?note|safe_?folder|safe_?shared|vault|security_config|security_cred|pin_?hash|recovery_?key)/i.test(query)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes / Vault terms cannot be queried via MCP.');
        }
        const folderId = args.folderId ? String(args.folderId) : null;
        if (folderId) {
          rt.auth.assertAuthorized(ctx.client, 'notes', 'read', { folderId });
        }
        const allowedFolders = ctx.client.scopes.allowedFolderIds;
        const like = `%${query}%`;
        const rows = rt.db
          .prepare(
            `SELECT n.*, c.plain_text, c.revision FROM notes n
             JOIN shared_note_contents c ON n.shared_content_id = c.id
             WHERE n.deleted_at IS NULL AND (LOWER(n.title) LIKE ? OR LOWER(c.plain_text) LIKE ?)
             ORDER BY n.pinned DESC, n.updated_at DESC
             LIMIT 100`
          )
          .all(like, like) as Array<Record<string, unknown>>;

        const filtered = rows
          .filter((r) => {
            if (folderId && String(r.folder_id || '') !== folderId) return false;
            if (allowedFolders && allowedFolders.length > 0) {
              return Boolean(r.folder_id && allowedFolders.includes(String(r.folder_id)));
            }
            return true;
          })
          .slice(0, clampLimit(args.limit, 25, 100))
          .map((r) => ({
            id: String(r.id),
            title: String(r.title),
            folderId: r.folder_id ? String(r.folder_id) : null,
            pinned: Boolean(r.pinned),
            revision: Number(r.revision || 1),
            excerpt: String(r.plain_text || '').slice(0, 220),
            updatedAt: String(r.updated_at),
          }));

        return { data: { notes: filtered, count: filtered.length }, auditSummary: `Searched notes (${filtered.length} hits)` };
      },
    },
    {
      name: 'list_notes',
      title: 'List General Notes',
      description: 'List active General Notes and folders (scoped if folder restrictions apply).',
      module: 'notes',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        folderId: z.string().nullable().optional(),
        includeFolders: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args, ctx) => {
        const folderId = args.folderId !== undefined ? (args.folderId ? String(args.folderId) : null) : undefined;
        if (folderId) rt.auth.assertAuthorized(ctx.client, 'notes', 'read', { folderId });
        const allowedFolders = ctx.client.scopes.allowedFolderIds;
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);

        const rows = rt.db
          .prepare(
            `SELECT n.*, c.plain_text, c.revision FROM notes n
             JOIN shared_note_contents c ON n.shared_content_id = c.id
             WHERE n.deleted_at IS NULL
             ORDER BY n.pinned DESC, n.updated_at DESC`
          )
          .all() as Array<Record<string, unknown>>;

        const scoped = rows.filter((r) => {
          const rf = r.folder_id ? String(r.folder_id) : null;
          if (folderId !== undefined && rf !== folderId) return false;
          if (allowedFolders && allowedFolders.length > 0) {
            return Boolean(rf && allowedFolders.includes(rf));
          }
          return true;
        });

        const page = scoped.slice(offset, offset + limit).map((r) => ({
          id: String(r.id),
          title: String(r.title),
          folderId: r.folder_id ? String(r.folder_id) : null,
          pinned: Boolean(r.pinned),
          parentNoteId: r.parent_note_id ? String(r.parent_note_id) : null,
          revision: Number(r.revision || 1),
          plainTextExcerpt: String(r.plain_text || '').slice(0, 220),
          updatedAt: String(r.updated_at),
        }));

        const folders = args.includeFolders !== false
          ? (
              rt.db
                .prepare('SELECT id, name, parent_id as parentId, COALESCE(archived,0) as archived FROM note_folders WHERE deleted_at IS NULL ORDER BY name ASC')
                .all() as Array<Record<string, unknown>>
            ).filter((f) => !allowedFolders || allowedFolders.length === 0 || allowedFolders.includes(String(f.id)))
          : undefined;

        return {
          data: { notes: page, total: scoped.length, folders },
          auditSummary: `Listed ${page.length} General Notes`,
        };
      },
    },
    {
      name: 'get_note',
      title: 'Get General Note',
      description: 'Read a General Note by ID including revision number, plain text, sanitized HTML, and canvas objects.',
      module: 'notes',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        id: z.string().min(1),
      },
      handler: async (args, ctx) => {
        const row = assertNoteAccess(rt, ctx.client, String(args.id), 'read');
        const hydrated = hydrateNoteRow(rt.db, row);
        return {
          data: { note: hydrated },
          affectedIds: [hydrated.id],
          auditSummary: `Read General Note "${hydrated.title}" (rev ${hydrated.revision})`,
        };
      },
    },
    {
      name: 'create_note',
      title: 'Create General Note',
      description: 'Create a new General Note with HTML sanitization and safe folder scoping.',
      module: 'notes',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(200),
        folderId: z.string().nullable().optional(),
        htmlContent: z.string().optional(),
        plainText: z.string().optional(),
        content: z.string().optional(),
        pinned: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const title = String(args.title || 'Untitled Note').trim() || 'Untitled Note';
        const folderId = args.folderId ? String(args.folderId) : null;
        if (folderId) {
          if (isVaultEntityId(rt.db, folderId)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot create notes inside Vault folders.');
          }
          const fRow = rt.db
            .prepare('SELECT id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
            .get(folderId);
          if (!fRow) throw new McpAuthError(404, 'NOT_FOUND', 'Target note folder not found.');
        }
        rt.auth.assertAuthorized(ctx.client, 'notes', 'create', { folderId });

        const textFallback = args.plainText ?? args.content;
        const rawHtml =
          args.htmlContent !== undefined
            ? sanitizeNoteHtml(String(args.htmlContent))
            : textFallback
            ? `<p>${String(textFallback).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '</p><p>')}</p>`
            : '';
        const doc: NoteDocumentPayload = normalizeNoteDocument({ ...defaultNoteDoc(), flowHtml: rawHtml });
        const plainText = extractNotePlainText(doc);
        const noteId = newId();
        const contentId = newId();
        const ts = nowIso();

        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare('INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)')
            .run(contentId, JSON.stringify(doc), plainText, ts);
          rt.db
            .prepare(
              `INSERT INTO notes (id, title, folder_id, pinned, parent_note_id, parent_box_id, shared_content_id, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL)`
            )
            .run(noteId, title, folderId, args.pinned ? 1 : 0, contentId, ts, ts);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        const created = hydrateNoteRow(rt.db, rt.db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown>);
        return {
          data: { note: created },
          affectedIds: [noteId],
          auditSummary: `Created General Note "${created.title}"`,
        };
      },
    },
    {
      name: 'append_note',
      title: 'Append Content to Note',
      description: 'Safely append sanitized text/HTML to an existing General Note while preserving canvas objects and optional expectedRevision.',
      module: 'notes',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        htmlContent: z.string().optional(),
        text: z.string().optional(),
        expectedRevision: z.number().int().min(1).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.id), 'update');
        const contentId = String(existing.shared_content_id);
        const contentRow = rt.db
          .prepare('SELECT document_json, revision FROM shared_note_contents WHERE id = ?')
          .get(contentId) as { document_json: string; revision: number };
        if (args.expectedRevision !== undefined && Number(args.expectedRevision) < contentRow.revision) {
          throw new McpAuthError(
            409,
            'REVISION_CONFLICT',
            `Note revision is ${contentRow.revision}, newer than expectedRevision ${args.expectedRevision}. Reload with get_note first.`
          );
        }

        const addition = args.htmlContent !== undefined
          ? sanitizeNoteHtml(String(args.htmlContent))
          : args.text
          ? `<p>${String(args.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`
          : '';
        if (!addition.trim()) throw new McpAuthError(400, 'VALIDATION', 'Provide text or htmlContent to append.');

        const doc = normalizeNoteDocument(parseJsonSafe<NoteDocumentPayload>(contentRow.document_json, defaultNoteDoc()));
        const nextFlow = doc.flowHtml ? `${doc.flowHtml}\n${addition}` : addition;
        const updatedDoc: NoteDocumentPayload = { ...doc, flowHtml: nextFlow };
        const ts = nowIso();
        rt.db
          .prepare('UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(updatedDoc), extractNotePlainText(updatedDoc), ts, contentId);
        rt.db.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(ts, String(existing.id));

        const updated = hydrateNoteRow(rt.db, rt.db.prepare('SELECT * FROM notes WHERE id = ?').get(String(existing.id)) as Record<string, unknown>);
        return {
          data: { note: updated },
          affectedIds: [updated.id],
          auditSummary: `Appended content to note "${updated.title}" (rev ${updated.revision})`,
        };
      },
    },
    {
      name: 'update_note',
      title: 'Update General Note',
      description: 'Update note title, pinned status, or sanitized flowHtml with optimistic expectedRevision check while preserving canvas objects and promoted child notes.',
      module: 'notes',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        expectedRevision: z.number().int().min(1),
        title: z.string().min(1).max(200).optional(),
        flowHtml: z.string().optional(),
        pinned: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.id), 'update');
        const contentId = String(existing.shared_content_id);
        const contentRow = rt.db
          .prepare('SELECT document_json, revision FROM shared_note_contents WHERE id = ?')
          .get(contentId) as { document_json: string; revision: number };

        if (Number(args.expectedRevision) !== contentRow.revision) {
          throw new McpAuthError(
            409,
            'REVISION_CONFLICT',
            `Expected revision ${args.expectedRevision} does not match current revision ${contentRow.revision}. Fetch get_note and retry.`
          );
        }

        const ts = nowIso();
        const nextTitle = args.title !== undefined ? String(args.title).trim() || 'Untitled Note' : String(existing.title);
        const nextPinned = args.pinned !== undefined ? (args.pinned ? 1 : 0) : Number(existing.pinned);
        const doc = normalizeNoteDocument(parseJsonSafe<NoteDocumentPayload>(contentRow.document_json, defaultNoteDoc()));
        const nextFlow = args.flowHtml !== undefined ? sanitizeNoteHtml(String(args.flowHtml)) : doc.flowHtml;
        // Preserve existing objects (and never overwrite promoted child boxes from parent body)
        const preservedObjects = (doc.objects || []).map((obj) =>
          obj.kind === 'textbox' && obj.sharedContentId ? { ...obj, htmlContent: '' } : obj
        );
        const nextDoc: NoteDocumentPayload = { ...doc, flowHtml: nextFlow, objects: preservedObjects };
        const plainText = extractNotePlainText({ ...nextDoc, objects: doc.objects });

        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;
        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare('UPDATE notes SET title = ?, pinned = ?, last_origin = ?, last_operation_id = ?, updated_at = ? WHERE id = ?')
            .run(nextTitle, nextPinned, origin, operationId, ts, String(args.id));
          rt.db
            .prepare('UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(nextDoc), plainText, ts, contentId);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }

        const updated = hydrateNoteRow(rt.db, rt.db.prepare('SELECT * FROM notes WHERE id = ?').get(String(args.id)) as Record<string, unknown>);
        rt.logChange('Notes', 'update', 'note', updated.id, `MCP updated note "${updated.title}"`, existing, updated);
        return {
          data: { note: updated },
          affectedIds: [updated.id],
          auditSummary: `Updated General Note "${updated.title}" (rev ${updated.revision})`,
        };
      },
    },
    {
      name: 'link_note',
      title: 'Link Note to Workspace Record',
      description: 'Create a typed cross-module relationship between a General Note and another non-vault workspace record.',
      module: 'notes',
      action: 'link',
      inputShape: {
        noteId: z.string().min(1),
        targetType: z.string().min(1),
        targetId: z.string().min(1),
        relation: z.string().max(40).optional(),
      },
      handler: async (args, ctx) => {
        assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const targetType = String(args.targetType) as Parameters<typeof ALLOWED_LINKABLE_TYPES.has>[0];
        if (!ALLOWED_LINKABLE_TYPES.has(targetType)) {
          throw new McpAuthError(400, 'VALIDATION', 'Unsupported targetType for entity link.');
        }
        const res = createEntityLink(rt.db, {
          sourceType: 'note',
          sourceId: String(args.noteId),
          targetType,
          targetId: String(args.targetId),
          relation: args.relation ? String(args.relation) : 'reference',
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return {
          data: { link: res.link, created: res.created },
          affectedIds: [String(args.noteId), String(args.targetId)],
          auditSummary: `Linked note ${String(args.noteId)} -> ${targetType}:${String(args.targetId)}`,
        };
      },
    },
    {
      name: 'move_note',
      title: 'Move Note to Folder',
      description: 'Move a General Note to another non-vault note folder (or root when folderId is null).',
      module: 'notes',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        folderId: z.string().nullable(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.id), 'update');
        const destFolderId = args.folderId ? String(args.folderId) : null;
        if (destFolderId) {
          if (isVaultEntityId(rt.db, destFolderId)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot move notes into Safe Notes vault folders.');
          }
          const fRow = rt.db
            .prepare('SELECT id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
            .get(destFolderId);
          if (!fRow) throw new McpAuthError(404, 'NOT_FOUND', 'Destination folder not found.');
        }
        rt.auth.assertAuthorized(ctx.client, 'notes', 'update', { folderId: destFolderId });
        const ts = nowIso();
        rt.db.prepare('UPDATE notes SET folder_id = ?, updated_at = ? WHERE id = ?').run(destFolderId, ts, String(existing.id));
        const updated = hydrateNoteRow(rt.db, rt.db.prepare('SELECT * FROM notes WHERE id = ?').get(String(existing.id)) as Record<string, unknown>);
        return {
          data: { note: updated },
          affectedIds: [updated.id],
          auditSummary: `Moved note "${updated.title}"`,
        };
      },
    },
    {
      name: 'delete_note',
      title: 'Delete General Note (Requires Approval)',
      description: 'Request local user approval to move a General Note to the Recycle Bin. Respects shared child note protection.',
      module: 'notes',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        force: z.boolean().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        const existing = assertNoteAccess(rt, ctx.client, id, 'delete');
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_note',
          module: 'notes',
          operation: 'delete',
          args,
          buildPreview: () => {
            if (existing.parent_note_id && !args.force) {
              const parentAlive = rt.db
                .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
                .get(String(existing.parent_note_id)) as { id: string; title: string } | undefined;
              if (parentAlive) {
                throw new McpAuthError(
                  409,
                  'SHARED_CHILD_PROTECTED',
                  `Shared child note is linked from "${parentAlive.title}". Detach first or pass force: true.`
                );
              }
            }
            const hydrated = hydrateNoteRow(rt.db, existing);
            return {
              summary: `Move General Note "${hydrated.title}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete General Note "${hydrated.title}"`,
                module: 'notes',
                operation: 'delete',
                affectedRecords: [{ entityType: 'note', id, label: hydrated.title }],
                before: { title: hydrated.title, folderId: hydrated.folderId, revision: hydrated.revision },
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Recoverable via Recycle Bin'],
              },
              expectedVersions: { noteId: id, revision: hydrated.revision },
            };
          },
          execute: async () => {
            const origPath = buildNoteFolderPath(rt.db, existing.folder_id ? String(existing.folder_id) : null);
            rt.db
              .prepare('UPDATE notes SET deleted_at = ?, original_folder_id = ?, original_path = ? WHERE id = ?')
              .run(nowIso(), existing.folder_id ? String(existing.folder_id) : null, origPath, id);
            return { result: { deleted: true, id }, affectedIds: [id], summary: `Deleted note "${String(existing.title)}"` };
          },
        });
      },
    },
    {
      name: 'edit_note_section',
      title: 'Edit Note Flow Section or Writing Region',
      description: 'Replace or append sanitized HTML inside the main note flow or a specific free writing region without losing canvas objects.',
      module: 'notes',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        regionId: z.string().optional(),
        htmlContent: z.string(),
        mode: z.enum(['replace', 'append']).optional(),
        expectedRevision: z.number().int().min(1).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.id), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const cleanHtml = sanitizeNoteHtml(String(args.htmlContent || ''));
        const isAppend = args.mode === 'append';

        if (args.regionId) {
          const regionId = String(args.regionId);
          const idx = (doc.writingRegions || []).findIndex((r) => r.id === regionId);
          if (idx === -1) throw new McpAuthError(404, 'NOT_FOUND', 'Writing region not found.');
          const nextRegions: NoteWritingRegion[] = (doc.writingRegions || []).map((r, i) =>
            i === idx
              ? { ...r, htmlContent: isAppend && r.htmlContent ? `${r.htmlContent}\n${cleanHtml}` : cleanHtml }
              : r
          );
          const expectedRev = args.expectedRevision !== undefined ? Number(args.expectedRevision) : undefined;
          const updated = saveNoteDocumentMutation(rt, existing, { ...doc, writingRegions: nextRegions }, expectedRev);
          return {
            data: { note: updated, regionId },
            affectedIds: [updated.id],
            auditSummary: `Edited writing region ${regionId} on note "${updated.title}"`,
          };
        }

        const nextFlow = isAppend && doc.flowHtml ? `${doc.flowHtml}\n${cleanHtml}` : cleanHtml;
        const expectedRev = args.expectedRevision !== undefined ? Number(args.expectedRevision) : undefined;
        const updated = saveNoteDocumentMutation(rt, existing, { ...doc, flowHtml: nextFlow }, expectedRev);
        return {
          data: { note: updated },
          affectedIds: [updated.id],
          auditSummary: `Edited main flow section on note "${updated.title}"`,
        };
      },
    },
    {
      name: 'create_textbox',
      title: 'Create Canvas Text Box',
      description: 'Add a floating or wrapped text box object to an existing General Note canvas.',
      module: 'notes',
      action: 'create',
      inputShape: {
        noteId: z.string().min(1),
        title: z.string().max(160).optional(),
        htmlContent: z.string().optional(),
        x: z.number().min(0).max(20000).optional(),
        y: z.number().min(0).max(50000).optional(),
        width: z.number().min(120).max(2400).optional(),
        height: z.number().min(48).max(2400).optional(),
        placement: z.enum(['free', 'wrap', 'inline']).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const maxLayer = doc.objects.reduce((m, o) => Math.max(m, o.layer || 0), 0);
        const boxId = newId();
        const box: NoteCanvasObject = {
          id: boxId,
          kind: 'textbox',
          placement: (args.placement ? String(args.placement) : 'free') as NoteObjectPlacement,
          x: Math.round(Number(args.x ?? 48)),
          y: Math.round(Number(args.y ?? 140)),
          width: Math.round(Number(args.width ?? 340)),
          height: Math.round(Number(args.height ?? 160)),
          layer: maxLayer + 1,
          locked: false,
          displayMode: 'expanded',
          title: String(args.title || 'Text Box').trim(),
          htmlContent: sanitizeNoteHtml(String(args.htmlContent || '<p></p>')),
          autoHeight: true,
        };
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: [...doc.objects, box],
        });
        return {
          data: { textbox: box, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, boxId],
          auditSummary: `Created textbox "${box.title}" in note "${updated.title}"`,
        };
      },
    },
    {
      name: 'update_textbox',
      title: 'Update Canvas Text Box',
      description: 'Update title, sanitized HTML content, position, dimensions, or lock state of a textbox in a General Note.',
      module: 'notes',
      action: 'update',
      inputShape: {
        noteId: z.string().min(1),
        textboxId: z.string().min(1),
        title: z.string().max(160).optional(),
        htmlContent: z.string().optional(),
        x: z.number().min(0).max(20000).optional(),
        y: z.number().min(0).max(50000).optional(),
        width: z.number().min(120).max(2400).optional(),
        height: z.number().min(48).max(2400).optional(),
        locked: z.boolean().optional(),
        displayMode: z.enum(['expanded', 'collapsed']).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const boxId = String(args.textboxId);
        const target = doc.objects.find((o) => o.id === boxId && o.kind === 'textbox');
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', 'Textbox not found on note.');

        const nextHtml = args.htmlContent !== undefined ? sanitizeNoteHtml(String(args.htmlContent)) : target.htmlContent || '';
        if (target.sharedContentId && args.htmlContent !== undefined) {
          const childRow = rt.db
            .prepare('SELECT document_json FROM shared_note_contents WHERE id = ?')
            .get(target.sharedContentId) as { document_json: string } | undefined;
          if (childRow) {
            const childDoc = normalizeNoteDocument(parseJsonSafe<NoteDocumentPayload>(childRow.document_json, defaultNoteDoc()));
            const updatedChildDoc: NoteDocumentPayload = { ...childDoc, flowHtml: nextHtml };
            rt.db
              .prepare('UPDATE shared_note_contents SET document_json = ?, plain_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(updatedChildDoc), extractNotePlainText(updatedChildDoc), nowIso(), target.sharedContentId);
          }
        }

        const updatedObj: NoteCanvasObject = {
          ...target,
          title: args.title !== undefined ? String(args.title).trim() : target.title,
          htmlContent: nextHtml,
          x: args.x !== undefined ? Math.round(Number(args.x)) : target.x,
          y: args.y !== undefined ? Math.round(Number(args.y)) : target.y,
          width: args.width !== undefined ? Math.round(Number(args.width)) : target.width,
          height: args.height !== undefined ? Math.round(Number(args.height)) : target.height,
          locked: args.locked !== undefined ? Boolean(args.locked) : target.locked,
          displayMode: (args.displayMode ? String(args.displayMode) : target.displayMode) as NoteBoxDisplayMode,
        };
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: doc.objects.map((o) => (o.id === boxId ? updatedObj : o)),
        });
        return {
          data: { textbox: updatedObj, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, boxId],
          auditSummary: `Updated textbox "${updatedObj.title}"`,
        };
      },
    },
    {
      name: 'delete_textbox',
      title: 'Delete Canvas Text Box',
      description: 'Remove a non-promoted textbox from a General Note canvas (protects shared child notes unless force: true).',
      module: 'notes',
      action: 'delete',
      inputShape: {
        noteId: z.string().min(1),
        textboxId: z.string().min(1),
        force: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'delete');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const boxId = String(args.textboxId);
        const target = doc.objects.find((o) => o.id === boxId && o.kind === 'textbox');
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', 'Textbox not found on note.');

        if (target.childNoteId && !args.force) {
          const childAlive = rt.db
            .prepare('SELECT id, title FROM notes WHERE id = ? AND deleted_at IS NULL')
            .get(target.childNoteId) as { id: string; title: string } | undefined;
          if (childAlive) {
            throw new McpAuthError(
              409,
              'SHARED_CHILD_PROTECTED',
              `Textbox is linked to shared child note "${childAlive.title}". Detach it first or pass force: true.`
            );
          }
        }
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: doc.objects.filter((o) => o.id !== boxId),
        });
        return {
          data: { deleted: true, textboxId: boxId, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, boxId],
          auditSummary: `Removed textbox "${target.title}" from note "${updated.title}"`,
        };
      },
    },
    {
      name: 'insert_note_image',
      title: 'Insert Managed Image Object into Note',
      description: 'Attach an unmodified image (from managedFileId or base64Data) as a manipulable image object on a General Note canvas.',
      module: 'notes',
      action: 'create',
      inputShape: {
        noteId: z.string().min(1),
        managedFileId: z.string().optional(),
        base64Data: z.string().optional(),
        fileName: z.string().max(180).optional(),
        mimeType: z.string().max(80).optional(),
        title: z.string().max(160).optional(),
        altText: z.string().max(240).optional(),
        x: z.number().min(0).max(20000).optional(),
        y: z.number().min(0).max(50000).optional(),
        width: z.number().min(24).max(4000).optional(),
        height: z.number().min(24).max(4000).optional(),
        naturalWidth: z.number().int().min(1).max(20000).optional(),
        naturalHeight: z.number().int().min(1).max(20000).optional(),
        wrapMode: z.enum(['free', 'square', 'top_bottom', 'inline']).optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const noteId = String(existing.id);
        let fileId: string;
        let displayTitle = String(args.title || '').trim();

        if (args.managedFileId) {
          const mid = String(args.managedFileId);
          if (isVaultEntityId(rt.db, mid)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault attachments cannot be inserted into General Notes via MCP.');
          }
          const mf = rt.db
            .prepare('SELECT id, display_name, mime_type, owner_type FROM managed_files WHERE id = ? AND deleted_at IS NULL')
            .get(mid) as { id: string; display_name: string; mime_type: string; owner_type: string } | undefined;
          if (!mf) throw new McpAuthError(404, 'NOT_FOUND', 'Managed file not found.');
          if (isHardExcludedTarget(mf.owner_type)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault attachments are isolated.');
          }
          if (!String(mf.mime_type).toLowerCase().startsWith('image/')) {
            throw new McpAuthError(400, 'UNSUPPORTED_IMAGE', 'Referenced managedFileId is not an image.');
          }
          fileId = mf.id;
          if (!displayTitle) displayTitle = mf.display_name;
        } else if (args.base64Data) {
          const rawB64 = String(args.base64Data).replace(/^data:[^;]+;base64,/i, '').trim();
          const bytes = Buffer.from(rawB64, 'base64');
          if (bytes.length === 0) throw new McpAuthError(400, 'VALIDATION', 'Image bytes cannot be empty.');
          if (bytes.length > 15 * 1024 * 1024) throw new McpAuthError(413, 'PAYLOAD_TOO_LARGE', 'Image exceeds 15 MB limit.');
          const mime = detectNoteImageMime(bytes, args.mimeType !== undefined ? String(args.mimeType) : undefined);
          if (!mime) {
            throw new McpAuthError(400, 'UNSUPPORTED_IMAGE', 'Only PNG, JPEG, WebP, GIF, and BMP images are supported.');
          }
          const rawName = String(args.fileName || 'note-image.png');
          if (containsPathTraversal(rawName)) {
            throw new McpAuthError(400, 'INVALID_FILENAME', 'Invalid fileName.');
          }
          const extMap: Record<string, string> = {
            'image/png': '.png',
            'image/jpeg': '.jpg',
            'image/webp': '.webp',
            'image/gif': '.gif',
            'image/bmp': '.bmp',
          };
          fileId = newId();
          const origBase = sanitizeSingleSegmentName(path.basename(rawName)) || `image${extMap[mime] || '.png'}`;
          const displayName = generateKeepBothName(origBase, 'file', (cand) =>
            Boolean(
              rt.db
                .prepare(
                  `SELECT id FROM managed_files WHERE owner_type = 'note' AND owner_id = ? AND category = 'images' AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
                )
                .get(noteId, cand)
            )
          );
          const safeExt = path.extname(origBase).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || extMap[mime] || '.png';
          const storageKey = path.posix.join('notes-attachments', `${fileId}${safeExt}`);
          const destPath = resolveSafeManagedPath(rt.store.paths.filesDir, storageKey);
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, bytes);
          const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
          const ts = nowIso();
          rt.db
            .prepare(
              `INSERT INTO managed_files (id, owner_type, owner_id, category, material_category_id, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
               VALUES (?, 'note', ?, 'images', NULL, NULL, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
            )
            .run(fileId, noteId, displayName, mime, bytes.length, storageKey, checksum, ts, ts);
          if (!displayTitle) displayTitle = displayName;
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide managedFileId or base64Data.');
        }

        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const maxLayer = doc.objects.reduce((m, o) => Math.max(m, o.layer || 0), 0);
        const wrapMode = (args.wrapMode ? String(args.wrapMode) : 'free') as NoteImageWrapMode;
        const placement: NoteObjectPlacement =
          wrapMode === 'inline' ? 'inline' : wrapMode === 'square' || wrapMode === 'top_bottom' ? 'wrap' : 'free';
        const width = Math.round(Number(args.width ?? 360));
        const height = Math.round(Number(args.height ?? 240));
        const imgId = newId();
        const imgObj: NoteCanvasObject = {
          id: imgId,
          kind: 'image',
          placement,
          x: Math.round(Number(args.x ?? 64)),
          y: Math.round(Number(args.y ?? 160)),
          width,
          height,
          layer: maxLayer + 1,
          locked: false,
          displayMode: 'expanded',
          title: displayTitle || 'Image',
          altText: String(args.altText || displayTitle || 'Image'),
          imageFileId: fileId,
          imageUrl: `/api/files/${fileId}/content`,
          naturalWidth: args.naturalWidth !== undefined ? Math.round(Number(args.naturalWidth)) : width,
          naturalHeight: args.naturalHeight !== undefined ? Math.round(Number(args.naturalHeight)) : height,
          aspectLocked: true,
          rotation: 0,
          crop: null,
          wrapMode,
          align: (args.align ? String(args.align) : 'left') as NoteImageAlign,
        };

        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: [...doc.objects, imgObj],
        });
        return {
          data: { image: imgObj, managedFileId: fileId, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, imgId, fileId],
          auditSummary: `Inserted image "${imgObj.title}" into note "${updated.title}"`,
        };
      },
    },
    {
      name: 'resize_note_image',
      title: 'Resize or Crop Note Image Object',
      description: 'Resize, toggle aspect ratio lock, or apply non-destructive crop bounds on a note image object.',
      module: 'notes',
      action: 'update',
      inputShape: {
        noteId: z.string().min(1),
        objectId: z.string().min(1),
        width: z.number().min(24).max(8000).optional(),
        height: z.number().min(24).max(8000).optional(),
        aspectLocked: z.boolean().optional(),
        crop: z
          .object({
            x: z.number().min(0).max(0.95),
            y: z.number().min(0).max(0.95),
            width: z.number().min(0.05).max(1),
            height: z.number().min(0.05).max(1),
          })
          .nullable()
          .optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const objId = String(args.objectId);
        const target = doc.objects.find((o) => o.id === objId && o.kind === 'image');
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', 'Image object not found on note.');

        const aspectLocked = args.aspectLocked !== undefined ? Boolean(args.aspectLocked) : target.aspectLocked !== false;
        let nextW = args.width !== undefined ? Math.round(Number(args.width)) : target.width;
        let nextH = args.height !== undefined ? Math.round(Number(args.height)) : target.height;
        if (aspectLocked && args.width !== undefined && args.height === undefined && target.width > 0) {
          nextH = Math.max(24, Math.round((nextW / target.width) * target.height));
        } else if (aspectLocked && args.height !== undefined && args.width === undefined && target.height > 0) {
          nextW = Math.max(24, Math.round((nextH / target.height) * target.width));
        }
        const nextCrop = args.crop !== undefined ? (args.crop ? normalizeImageCrop(args.crop) : null) : target.crop ?? null;
        const updatedObj: NoteCanvasObject = {
          ...target,
          width: nextW,
          height: nextH,
          aspectLocked,
          crop: nextCrop,
        };
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: doc.objects.map((o) => (o.id === objId ? updatedObj : o)),
        });
        return {
          data: { image: updatedObj, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, objId],
          auditSummary: `Resized image ${objId} to ${nextW}×${nextH}px`,
        };
      },
    },
    {
      name: 'move_note_object',
      title: 'Move, Layer, or Lock Note Canvas Object',
      description: 'Update x, y coordinates, layer z-order, lock status, or wrap mode for any object on a General Note canvas.',
      module: 'notes',
      action: 'update',
      inputShape: {
        noteId: z.string().min(1),
        objectId: z.string().min(1),
        x: z.number().min(0).max(50000).optional(),
        y: z.number().min(0).max(100000).optional(),
        layer: z.number().int().min(0).max(10000).optional(),
        locked: z.boolean().optional(),
        wrapMode: z.enum(['free', 'square', 'top_bottom', 'inline']).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const objId = String(args.objectId);
        const target = doc.objects.find((o) => o.id === objId);
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', 'Canvas object not found on note.');

        const wrapMode = (args.wrapMode ? String(args.wrapMode) : target.wrapMode) as NoteImageWrapMode | undefined;
        const placement: NoteObjectPlacement =
          wrapMode === 'inline'
            ? 'inline'
            : wrapMode === 'square' || wrapMode === 'top_bottom'
            ? 'wrap'
            : wrapMode === 'free'
            ? 'free'
            : target.placement;
        const updatedObj: NoteCanvasObject = {
          ...target,
          x: args.x !== undefined ? Math.round(Number(args.x)) : target.x,
          y: args.y !== undefined ? Math.round(Number(args.y)) : target.y,
          layer: args.layer !== undefined ? Math.round(Number(args.layer)) : target.layer,
          locked: args.locked !== undefined ? Boolean(args.locked) : target.locked,
          wrapMode,
          placement,
        };
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: doc.objects.map((o) => (o.id === objId ? updatedObj : o)),
        });
        return {
          data: { object: updatedObj, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, objId],
          auditSummary: `Moved note object ${objId} to (${updatedObj.x}, ${updatedObj.y})`,
        };
      },
    },
    {
      name: 'rotate_note_image',
      title: 'Rotate Note Image Object',
      description: 'Set or adjust rotation angle in degrees on a General Note image object (non-destructive).',
      module: 'notes',
      action: 'update',
      inputShape: {
        noteId: z.string().min(1),
        objectId: z.string().min(1),
        angle: z.number().min(-360).max(360).optional(),
        deltaDegrees: z.number().min(-360).max(360).optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const objId = String(args.objectId);
        const target = doc.objects.find((o) => o.id === objId && o.kind === 'image');
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', 'Image object not found on note.');

        const cur = Number(target.rotation || 0);
        const nextRaw = args.angle !== undefined ? Number(args.angle) : cur + Number(args.deltaDegrees ?? 90);
        const rotation = ((nextRaw % 360) + 360) % 360;
        const updatedObj: NoteCanvasObject = { ...target, rotation };
        const updated = saveNoteDocumentMutation(rt, existing, {
          ...doc,
          objects: doc.objects.map((o) => (o.id === objId ? updatedObj : o)),
        });
        return {
          data: { image: updatedObj, noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id, objId],
          auditSummary: `Rotated image ${objId} to ${rotation}°`,
        };
      },
    },
    {
      name: 'insert_equation',
      title: 'Insert KaTeX Equation into Note',
      description: 'Render and insert an inline or display LaTeX/KaTeX equation into the note flow or a target textbox.',
      module: 'notes',
      action: 'create',
      inputShape: {
        noteId: z.string().min(1),
        latex: z.string().min(1).max(4000),
        displayMode: z.boolean().optional(),
        textboxId: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const latex = String(args.latex || '').trim();
        const displayMode = args.displayMode !== false;

        let rendered: string;
        try {
          rendered = katex.renderToString(latex, {
            displayMode,
            throwOnError: true,
            trust: false,
            output: 'html',
          });
        } catch {
          rendered = `<code class="pr-math-invalid">${escapeHtml(latex)}</code>`;
        }
        const safeLatexAttr = escapeHtml(latex);
        const eqMarkup = displayMode
          ? `<div class="pr-math-node pr-math-block" contenteditable="false" data-latex="${safeLatexAttr}">${rendered}</div>`
          : `<span class="pr-math-node pr-math-inline" contenteditable="false" data-latex="${safeLatexAttr}">${rendered}</span>`;

        if (args.textboxId) {
          const boxId = String(args.textboxId);
          const box = doc.objects.find((o) => o.id === boxId && o.kind === 'textbox');
          if (!box) throw new McpAuthError(404, 'NOT_FOUND', 'Target textbox not found.');
          const nextHtml = sanitizeNoteHtml(`${box.htmlContent || ''}${box.htmlContent ? '\n' : ''}${eqMarkup}`);
          const updated = saveNoteDocumentMutation(rt, existing, {
            ...doc,
            objects: doc.objects.map((o) => (o.id === boxId ? { ...o, htmlContent: nextHtml } : o)),
          });
          return {
            data: { noteId: updated.id, textboxId: boxId, revision: updated.revision },
            affectedIds: [updated.id, boxId],
            auditSummary: `Inserted equation into textbox "${box.title}"`,
          };
        }

        const nextFlow = sanitizeNoteHtml(`${doc.flowHtml || ''}${doc.flowHtml ? '\n' : ''}${eqMarkup}`);
        const updated = saveNoteDocumentMutation(rt, existing, { ...doc, flowHtml: nextFlow });
        return {
          data: { noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id],
          auditSummary: `Inserted equation into note "${updated.title}"`,
        };
      },
    },
    {
      name: 'insert_table',
      title: 'Insert Structured Table into Note',
      description: 'Insert a clean HTML table with headers and rows into the note flow or a target textbox.',
      module: 'notes',
      action: 'create',
      inputShape: {
        noteId: z.string().min(1),
        headers: z.array(z.string().max(400)).min(1).max(30),
        rows: z.array(z.array(z.string().max(1000))).max(200),
        textboxId: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.noteId), 'update');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const doc = normalizeNoteDocument(hydrated.document);
        const headers = (args.headers as string[]).map((h) => `<th>${escapeHtml(String(h))}</th>`).join('');
        const bodyRows = (args.rows as string[][])
          .map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(String(c))}</td>`).join('')}</tr>`)
          .join('');
        const tableHtml = sanitizeNoteHtml(
          `<table><thead><tr>${headers}</tr></thead><tbody>${bodyRows}</tbody></table>`
        );

        if (args.textboxId) {
          const boxId = String(args.textboxId);
          const box = doc.objects.find((o) => o.id === boxId && o.kind === 'textbox');
          if (!box) throw new McpAuthError(404, 'NOT_FOUND', 'Target textbox not found.');
          const nextHtml = `${box.htmlContent || ''}${box.htmlContent ? '\n' : ''}${tableHtml}`;
          const updated = saveNoteDocumentMutation(rt, existing, {
            ...doc,
            objects: doc.objects.map((o) => (o.id === boxId ? { ...o, htmlContent: nextHtml } : o)),
          });
          return {
            data: { noteId: updated.id, textboxId: boxId, revision: updated.revision },
            affectedIds: [updated.id, boxId],
            auditSummary: `Inserted table into textbox "${box.title}"`,
          };
        }

        const nextFlow = `${doc.flowHtml || ''}${doc.flowHtml ? '\n' : ''}${tableHtml}`;
        const updated = saveNoteDocumentMutation(rt, existing, { ...doc, flowHtml: nextFlow });
        return {
          data: { noteId: updated.id, revision: updated.revision },
          affectedIds: [updated.id],
          auditSummary: `Inserted table into note "${updated.title}"`,
        };
      },
    },
    {
      name: 'export_note',
      title: 'Export General Note via Shared Renderer',
      description: 'Render and export a non-vault General Note in Markdown, Plain Text, standalone HTML, full SVG, or Procurator JSON.',
      module: 'notes',
      action: 'export',
      readOnlyHint: true,
      inputShape: {
        id: z.string().min(1),
        format: z.enum(['md', 'txt', 'html', 'svg', 'procurator']),
        backgroundMode: z.enum(['white', 'black', 'transparent', 'theme']).optional(),
        includeTitle: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const existing = assertNoteAccess(rt, ctx.client, String(args.id), 'read');
        const hydrated = hydrateNoteRow(rt.db, existing);
        const fmt = args.format as 'md' | 'txt' | 'html' | 'svg' | 'procurator';
        const resolver = (targetId: string) => {
          if (isVaultEntityId(rt.db, targetId)) return undefined;
          const r = rt.db
            .prepare('SELECT n.title, s.plain_text FROM notes n LEFT JOIN shared_note_contents s ON s.id = n.shared_content_id WHERE n.id = ? AND n.deleted_at IS NULL')
            .get(targetId) as { title: string; plain_text?: string } | undefined;
          return r ? { title: r.title, excerpt: (r.plain_text || '').slice(0, 140) } : undefined;
        };

        let content: string;
        let mimeType = 'text/plain; charset=utf-8';
        if (fmt === 'md' || fmt === 'txt') {
          content = buildNoteTextExport(hydrated.title, hydrated.document, fmt);
          mimeType = fmt === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8';
        } else if (fmt === 'html') {
          content = buildNoteHtmlExport(hydrated.title, hydrated.document, resolver, {
            backgroundMode: (args.backgroundMode as 'white' | 'black' | 'transparent' | 'theme') || 'white',
            includeTitle: args.includeTitle !== false,
          });
          mimeType = 'text/html; charset=utf-8';
        } else if (fmt === 'svg') {
          content = buildNoteSvgExport(hydrated.title, hydrated.document, resolver, {
            backgroundMode: (args.backgroundMode as 'white' | 'black' | 'transparent' | 'theme') || 'white',
            includeTitle: args.includeTitle !== false,
          });
          mimeType = 'image/svg+xml; charset=utf-8';
        } else {
          content = JSON.stringify(
            {
              format: 'procurator-note-document/v1',
              note: { id: hydrated.id, title: hydrated.title, revision: hydrated.revision },
              document: hydrated.document,
            },
            null,
            2
          );
          mimeType = 'application/json; charset=utf-8';
        }

        return {
          data: { id: hydrated.id, title: hydrated.title, format: fmt, mimeType, content },
          affectedIds: [hydrated.id],
          auditSummary: `Exported note "${hydrated.title}" as ${fmt}`,
        };
      },
    },

    // =========================================================================
    // STUDY HUB
    // =========================================================================
    {
      name: 'list_semesters',
      title: 'List Study Hub Sections & Academic Scopes',
      description: 'List active Study Hub sections, groups/semesters, and subject counts.',
      module: 'study_hub',
      action: 'read',
      readOnlyHint: true,
      inputShape: {},
      handler: async (_args, ctx) => {
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const rows = rt.db
          .prepare('SELECT id, scope, section_id, semester_number FROM academic_subjects WHERE deleted_at IS NULL')
          .all() as Array<{ id: string; scope: string; section_id: string | null; semester_number: number | null }>;
        const filtered = rows.filter((r) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(r.id));
        const sections = rt.db
          .prepare(
            'SELECT id, internal_key, template_type, name FROM study_sections WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order ASC, name ASC'
          )
          .all() as Array<{ id: string; internal_key: string | null; template_type: string; name: string }>;
        const semesters = new Map<number, number>();
        let gateCount = 0;
        for (const r of filtered) {
          if (r.scope === 'gate') gateCount += 1;
          else if (r.semester_number !== null) semesters.set(r.semester_number, (semesters.get(r.semester_number) || 0) + 1);
        }
        return {
          data: {
            sections: sections.map((s) => ({
              id: s.id,
              name: s.name,
              internalKey: s.internal_key,
              templateType: s.template_type,
              subjectCount: filtered.filter((r) => r.section_id === s.id).length,
            })),
            semesters: Array.from(semesters.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([semesterNumber, subjectCount]) => ({ semesterNumber, subjectCount })),
            gateSubjectCount: gateCount,
          },
          auditSummary: `Listed Study Hub scopes (${filtered.length} subjects)`,
        };
      },
    },
    {
      name: 'list_subjects',
      title: 'List Study Hub Subjects',
      description: 'List Study Hub subjects across Semester, GATE, and custom sections with assessed syllabus completion averages.',
      module: 'study_hub',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        scope: z.string().optional(),
        sectionId: z.string().optional(),
        semesterNumber: z.number().int().min(1).max(20).optional(),
      },
      handler: async (args, ctx) => {
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const rows = rt.db
          .prepare('SELECT * FROM academic_subjects WHERE deleted_at IS NULL ORDER BY semester_number ASC, sort_order ASC, name ASC')
          .all() as Array<Record<string, unknown>>;
        const units = rt.db
          .prepare('SELECT * FROM academic_units WHERE deleted_at IS NULL')
          .all() as Array<Record<string, unknown>>;
        const unitMap = new Map<string, Array<{ progress: number; assessed: boolean; completed: boolean }>>();
        for (const u of units) {
          const sid = String(u.subject_id);
          if (!unitMap.has(sid)) unitMap.set(sid, []);
          unitMap.get(sid)!.push({
            progress: Number(u.progress || 0),
            assessed: Boolean(u.assessed || Number(u.progress || 0) > 0 || Boolean(u.completed)),
            completed: Boolean(u.completed),
          });
        }
        const filtered = rows
          .filter((s) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(String(s.id)))
          .filter((s) => (!args.scope || args.scope === 'all' ? true : String(s.scope) === args.scope || String(s.section_id || '') === args.scope))
          .filter((s) => (!args.sectionId ? true : String(s.section_id || '') === args.sectionId))
          .filter((s) => (args.semesterNumber === undefined ? true : Number(s.semester_number) === args.semesterNumber))
          .map((s) => {
            const us = unitMap.get(String(s.id)) || [];
            const assessedUnits = us.filter((u) => u.assessed);
            const avgProgress =
              assessedUnits.length > 0
                ? Math.round(assessedUnits.reduce((sum, u) => sum + u.progress, 0) / assessedUnits.length)
                : null;
            return {
              id: String(s.id),
              scope: String(s.scope),
              sectionId: s.section_id ? String(s.section_id) : null,
              groupId: s.group_id ? String(s.group_id) : null,
              semesterNumber: s.semester_number !== null ? Number(s.semester_number) : null,
              name: String(s.name),
              code: String(s.code || ''),
              unitCount: us.length,
              assessedUnitCount: assessedUnits.length,
              completedUnitCount: us.filter((u) => u.completed).length,
              assessedProgressPct: avgProgress,
            };
          });
        return { data: { subjects: filtered, count: filtered.length }, auditSummary: `Listed ${filtered.length} subjects` };
      },
    },
    {
      name: 'list_topics',
      title: 'List Subject Units / Topics',
      description: 'List active syllabus units/topics for a subject (never mixes study time into syllabus percentage).',
      module: 'study_hub',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        subjectId: z.string().min(1),
      },
      handler: async (args, ctx) => {
        const subjectId = String(args.subjectId);
        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'read', { subjectId });
        const subj = rt.db.prepare('SELECT id, name, scope FROM academic_subjects WHERE id = ? AND deleted_at IS NULL').get(subjectId) as
          | { id: string; name: string; scope: string }
          | undefined;
        if (!subj) throw new McpAuthError(404, 'NOT_FOUND', 'Subject not found.');
        const units = rt.db
          .prepare('SELECT * FROM academic_units WHERE subject_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC')
          .all(subjectId) as Array<Record<string, unknown>>;
        return {
          data: {
            subject: subj,
            topics: units.map((u) => ({
              id: String(u.id),
              subjectId,
              parentUnitId: u.parent_unit_id ? String(u.parent_unit_id) : null,
              title: String(u.title),
              progress: Number(u.progress || 0),
              assessed: Boolean(u.assessed || Number(u.progress || 0) > 0 || Boolean(u.completed)),
              completed: Boolean(u.completed),
              sortOrder: Number(u.sort_order || 0),
            })),
          },
          auditSummary: `Listed ${units.length} topics for "${subj.name}"`,
        };
      },
    },
    {
      name: 'get_topic_progress',
      title: 'Get Topic Syllabus Progress & Study Totals',
      description: 'Read a topic syllabus completion percentage separately from Study Log time and attempted questions.',
      module: 'study_hub',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        topicId: z.string().min(1),
      },
      handler: async (args, ctx) => {
        const topicId = String(args.topicId);
        const unit = rt.db.prepare('SELECT * FROM academic_units WHERE id = ? AND deleted_at IS NULL').get(topicId) as
          | Record<string, unknown>
          | undefined;
        if (!unit) throw new McpAuthError(404, 'NOT_FOUND', 'Topic/unit not found.');
        const subjectId = String(unit.subject_id);
        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'read', { subjectId });
        const stats = rt.db
          .prepare(
            `SELECT COUNT(*) as sessionCount, COALESCE(SUM(duration_sec), 0) as totalSec,
                    COALESCE(SUM(questions_attempted), 0) as totalQuestionsAttempted
             FROM study_sessions WHERE topic_id = ? AND deleted_at IS NULL`
          )
          .get(topicId) as { sessionCount: number; totalSec: number; totalQuestionsAttempted: number };

        return {
          data: {
            topic: {
              id: topicId,
              subjectId,
              title: String(unit.title),
              syllabusProgressPct: Number(unit.progress || 0),
              assessed: Boolean(unit.assessed || Number(unit.progress || 0) > 0 || Boolean(unit.completed)),
              completed: Boolean(unit.completed),
            },
            studyLogTotals: {
              sessionCount: Number(stats.sessionCount || 0),
              totalDurationSec: Number(stats.totalSec || 0),
              totalMinutes: Math.round(Number(stats.totalSec || 0) / 60),
              questionsAttempted: Number(stats.totalQuestionsAttempted || 0),
            },
          },
          affectedIds: [topicId],
          auditSummary: `Read topic progress for "${String(unit.title)}"`,
        };
      },
    },
    {
      name: 'update_topic_progress',
      title: 'Update Topic Syllabus Progress',
      description: 'Update syllabus completion/progress percentage on a Study Hub topic and record a progress history snapshot.',
      module: 'study_hub',
      action: 'update',
      inputShape: {
        topicId: z.string().min(1),
        progress: z.number().min(0).max(100).optional(),
        completed: z.boolean().optional(),
        title: z.string().min(1).max(200).optional(),
      },
      handler: async (args, ctx) => {
        const topicId = String(args.topicId);
        const existing = rt.db.prepare('SELECT * FROM academic_units WHERE id = ? AND deleted_at IS NULL').get(topicId) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Topic/unit not found.');
        const subjectId = String(existing.subject_id);
        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'update', { subjectId });

        const nextTitle = args.title !== undefined ? String(args.title).trim() : String(existing.title);
        const hasProgress = args.progress !== undefined;
        const hasCompleted = args.completed !== undefined;
        const progress = hasProgress
          ? Math.max(0, Math.min(100, Math.round(Number(args.progress))))
          : Number(existing.progress);
        const completed = hasCompleted
          ? args.completed
            ? 1
            : 0
          : progress === 100
          ? 1
          : Number(existing.completed);
        const assessed =
          hasProgress || hasCompleted || Number(existing.assessed || 0) === 1 || progress > 0 || completed === 1
            ? 1
            : 0;

        rt.db
          .prepare('UPDATE academic_units SET title = ?, progress = ?, completed = ?, assessed = ?, updated_at = ? WHERE id = ?')
          .run(nextTitle, progress, completed, assessed, nowIso(), topicId);

        if (hasProgress || (hasCompleted && completed !== Number(existing.completed))) {
          const prevAssessed = Boolean(existing.assessed || Number(existing.progress || 0) > 0 || Number(existing.completed) === 1);
          rt.recordProgressSnapshot(
            'academic_unit',
            topicId,
            subjectId,
            nextTitle,
            'progress_pct',
            prevAssessed ? String(Number(existing.progress || 0)) : null,
            String(progress),
            'mcp'
          );
        }

        return {
          data: { id: topicId, subjectId, title: nextTitle, progress, assessed: Boolean(assessed), completed: Boolean(completed) },
          affectedIds: [topicId],
          auditSummary: `Updated syllabus progress on "${nextTitle}" to ${progress}%`,
        };
      },
    },
    {
      name: 'list_study_files',
      title: 'List Study Hub Managed Files Metadata',
      description: 'List non-deleted Study Hub file IDs and safe metadata (never returns vault attachments or raw filesystem paths).',
      module: 'study_hub',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        subjectId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const subjectId = args.subjectId ? String(args.subjectId) : undefined;
        if (subjectId) rt.auth.assertAuthorized(ctx.client, 'study_hub', 'read', { subjectId });
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const rows = rt.db
          .prepare(
            `SELECT id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes, created_at
             FROM managed_files
             WHERE deleted_at IS NULL AND (owner_type LIKE '%semester%' OR owner_type LIKE '%gate%' OR owner_type LIKE '%subject%' OR owner_type LIKE '%academic%' OR owner_type LIKE 'study_%')
             ORDER BY created_at DESC LIMIT 200`
          )
          .all() as Array<Record<string, unknown>>;

        const filtered = rows
          .filter((r) => !subjectId || String(r.owner_id) === subjectId)
          .filter((r) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(String(r.owner_id)))
          .slice(0, clampLimit(args.limit, 50, 100))
          .map((r) => ({
            id: String(r.id),
            ownerType: String(r.owner_type),
            ownerId: String(r.owner_id),
            category: String(r.category),
            folderId: r.folder_id ? String(r.folder_id) : null,
            displayName: String(r.display_name),
            mimeType: String(r.mime_type),
            sizeBytes: Number(r.size_bytes || 0),
            createdAt: String(r.created_at),
          }));

        return { data: { files: filtered, count: filtered.length }, auditSummary: `Listed ${filtered.length} Study Hub files` };
      },
    },
    {
      name: 'link_study_material',
      title: 'Link Material to Subject or Topic',
      description: 'Link a note, file, learning item, or project to a Study Hub subject or topic.',
      module: 'study_hub',
      action: 'link',
      inputShape: {
        studyEntityType: z.enum(['subject', 'unit']),
        studyEntityId: z.string().min(1),
        targetType: z.enum(['note', 'file', 'task', 'activity', 'project', 'learning_item', 'revision']),
        targetId: z.string().min(1),
        relation: z.string().max(40).optional(),
      },
      handler: async (args, ctx) => {
        const studyType = args.studyEntityType === 'unit' ? 'unit' : 'subject';
        const studyId = String(args.studyEntityId);
        let subjectId = studyId;
        if (studyType === 'unit') {
          const u = rt.db.prepare('SELECT subject_id FROM academic_units WHERE id = ? AND deleted_at IS NULL').get(studyId) as
            | { subject_id: string }
            | undefined;
          if (!u) throw new McpAuthError(404, 'NOT_FOUND', 'Study unit not found.');
          subjectId = u.subject_id;
        }
        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'update', { subjectId });

        const res = createEntityLink(rt.db, {
          sourceType: studyType,
          sourceId: studyId,
          targetType: args.targetType as Parameters<typeof createEntityLink>[1]['targetType'],
          targetId: String(args.targetId),
          relation: args.relation ? String(args.relation) : 'study_material',
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return {
          data: { link: res.link, created: res.created },
          affectedIds: [studyId, String(args.targetId)],
          auditSummary: `Linked ${args.targetType}:${String(args.targetId)} to ${studyType}:${studyId}`,
        };
      },
    },
    {
      name: 'create_study_section',
      title: 'Create Study Hub Section',
      description: 'Create a new custom Study Hub top-level section (blank, subjects, groups/semesters, exam, or files).',
      module: 'study_hub',
      action: 'create',
      inputShape: {
        name: z.string().min(1).max(120),
        description: z.string().max(400).optional(),
        templateType: z.enum(['blank', 'subjects', 'semester', 'exam', 'files']).optional(),
        icon: z.string().max(40).optional(),
        accentColor: z.string().max(40).optional(),
      },
      handler: async (args) => {
        try {
          const section = createStudySection(
            rt.db,
            {
              name: String(args.name),
              description: args.description ? String(args.description) : undefined,
              templateType: args.templateType as Parameters<typeof createStudySection>[1]['templateType'],
              icon: args.icon ? String(args.icon) : undefined,
              accentColor: args.accentColor ? String(args.accentColor) : undefined,
            },
            rt.logChange
          );
          return {
            data: { section },
            affectedIds: [section.id],
            auditSummary: `Created Study Hub section "${section.name}"`,
          };
        } catch (err) {
          if (err instanceof ServiceError) throw new McpAuthError(err.status, err.code, err.message);
          throw err;
        }
      },
    },
    {
      name: 'create_study_group',
      title: 'Create Study Hub Group / Semester',
      description: 'Create a group or semester container inside a Study Hub section.',
      module: 'study_hub',
      action: 'create',
      inputShape: {
        sectionId: z.string().min(1),
        name: z.string().min(1).max(120),
        description: z.string().max(400).optional(),
        semesterNumber: z.number().int().min(1).max(20).nullable().optional(),
      },
      handler: async (args) => {
        try {
          const group = createStudyGroup(
            rt.db,
            {
              sectionId: String(args.sectionId),
              name: String(args.name),
              description: args.description ? String(args.description) : undefined,
              semesterNumber:
                args.semesterNumber === undefined
                  ? undefined
                  : args.semesterNumber === null
                  ? null
                  : Number(args.semesterNumber),
            },
            rt.logChange
          );
          return {
            data: { group },
            affectedIds: [group.id, group.sectionId],
            auditSummary: `Created Study Hub group "${group.name}"`,
          };
        } catch (err) {
          if (err instanceof ServiceError) throw new McpAuthError(err.status, err.code, err.message);
          throw err;
        }
      },
    },
    {
      name: 'create_subject',
      title: 'Create Study Hub Subject',
      description: 'Create a new subject inside a Study Hub section (and optional group/semester).',
      module: 'study_hub',
      action: 'create',
      inputShape: {
        name: z.string().min(1).max(160),
        code: z.string().max(40).optional(),
        description: z.string().max(2000).optional(),
        sectionId: z.string().optional(),
        groupId: z.string().optional(),
        scope: z.string().max(40).optional(),
        semesterNumber: z.number().int().min(1).max(20).nullable().optional(),
      },
      handler: async (args) => {
        const name = String(args.name || '').trim();
        if (!name) throw new McpAuthError(400, 'VALIDATION', 'Subject name is required.');
        let sectionId = args.sectionId ? String(args.sectionId) : null;
        let groupId = args.groupId ? String(args.groupId) : null;
        let scope = String(args.scope || 'semester');
        let semNum: number | null =
          args.semesterNumber !== undefined && args.semesterNumber !== null ? Number(args.semesterNumber) : null;

        if (groupId) {
          const grp = rt.db
            .prepare('SELECT id, section_id, semester_number FROM study_groups WHERE id = ? AND deleted_at IS NULL')
            .get(groupId) as { id: string; section_id: string; semester_number: number | null } | undefined;
          if (!grp) throw new McpAuthError(404, 'NOT_FOUND', 'Study group not found.');
          sectionId = grp.section_id;
          if (semNum === null) semNum = grp.semester_number;
        }
        if (sectionId) {
          const sec = rt.db
            .prepare('SELECT id, internal_key, template_type FROM study_sections WHERE id = ? AND deleted_at IS NULL')
            .get(sectionId) as { id: string; internal_key: string | null; template_type: string } | undefined;
          if (!sec) throw new McpAuthError(404, 'NOT_FOUND', 'Study section not found.');
          scope = sec.internal_key || (sec.template_type === 'exam' ? 'gate' : sec.template_type === 'semester' ? 'semester' : sec.id);
        }

        const id = newId();
        const ts = nowIso();
        const maxSort = (
          rt.db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM academic_subjects WHERE deleted_at IS NULL').get() as { m: number }
        ).m;

        rt.db.exec('BEGIN;');
        try {
          rt.db
            .prepare(
              `INSERT INTO academic_subjects (
                id, scope, section_id, group_id, semester_number, name, code, description, sort_order, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
            )
            .run(
              id,
              scope,
              sectionId,
              groupId,
              semNum,
              name,
              String(args.code || '').trim(),
              String(args.description || '').trim(),
              maxSort + 10,
              ts,
              ts
            );
          ensureMaterialCategoriesForWorkspace(rt.db, 'subject', id, scope === 'gate' ? 'exam' : 'semester');
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }

        return {
          data: {
            id,
            name,
            code: String(args.code || '').trim(),
            description: String(args.description || '').trim(),
            scope,
            sectionId,
            groupId,
            semesterNumber: semNum,
          },
          affectedIds: [id],
          auditSummary: `Created subject "${name}"`,
        };
      },
    },
    {
      name: 'update_subject',
      title: 'Update Study Hub Subject',
      description: 'Update subject metadata (name, code, or description).',
      module: 'study_hub',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        name: z.string().min(1).max(160).optional(),
        code: z.string().max(40).optional(),
        description: z.string().max(2000).optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        rt.auth.assertAuthorized(ctx.client, 'study_hub', 'update', { subjectId: id });
        const existing = rt.db.prepare('SELECT * FROM academic_subjects WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Subject not found.');
        const nextName = args.name !== undefined ? String(args.name).trim() : String(existing.name);
        if (!nextName) throw new McpAuthError(400, 'VALIDATION', 'Subject name cannot be empty.');
        const nextCode = args.code !== undefined ? String(args.code).trim() : String(existing.code || '');
        const nextDesc = args.description !== undefined ? String(args.description).trim() : String(existing.description || '');
        const ts = nowIso();
        rt.db
          .prepare('UPDATE academic_subjects SET name = ?, code = ?, description = ?, updated_at = ? WHERE id = ?')
          .run(nextName, nextCode, nextDesc, ts, id);
        return {
          data: { id, name: nextName, code: nextCode, description: nextDesc, updated: true },
          affectedIds: [id],
          auditSummary: `Updated subject "${nextName}"`,
        };
      },
    },
    {
      name: 'rename_study_category',
      title: 'Rename Study Hub Material Category',
      description: 'Rename a Study Hub material category tab while preserving storage_key and all managed files on disk.',
      module: 'study_hub',
      action: 'update',
      inputShape: {
        categoryId: z.string().min(1),
        name: z.string().min(1).max(100),
      },
      handler: async (args) => {
        try {
          const updated = updateMaterialCategory(
            rt.db,
            String(args.categoryId),
            { name: String(args.name) },
            rt.logChange
          );
          return {
            data: { category: updated },
            affectedIds: [updated.id],
            auditSummary: `Renamed Study Hub material category to "${updated.name}"`,
          };
        } catch (err) {
          if (err instanceof ServiceError) throw new McpAuthError(err.status, err.code, err.message);
          throw err;
        }
      },
    },

    // =========================================================================
    // ACTIVE TIMER & ACTIVITY LOGS
    // =========================================================================
    {
      name: 'list_activity_categories',
      title: 'List Activity Categories & Subcategories',
      description: 'Read all custom/default activity categories, nested subcategories, colors, icons, relationship types, and session counts.',
      module: 'sessions',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        includeArchived: z.boolean().optional(),
      },
      handler: async (args) => {
        const categories = listActivityCategories(rt.db, args.includeArchived !== false);
        const parents = categories.filter((c) => !c.parentId);
        const byParent = new Map<string, typeof categories>();
        for (const c of categories) {
          if (c.parentId) {
            if (!byParent.has(c.parentId)) byParent.set(c.parentId, []);
            byParent.get(c.parentId)!.push(c);
          }
        }
        const tree = parents.map((p) => ({
          ...p,
          subcategories: byParent.get(p.id) || [],
        }));
        return {
          data: { categories: tree, flat: categories, count: parents.length },
          auditSummary: `Listed ${parents.length} activity categories`,
        };
      },
    },
    {
      name: 'get_current_activity',
      title: 'Get Active Focus Timer Session',
      description: 'Inspect the currently running or paused focus stopwatch session.',
      module: 'sessions',
      action: 'read',
      readOnlyHint: true,
      inputShape: {},
      handler: async () => {
        const row = rt.db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
        if (!row) return { data: { activeSession: null }, auditSummary: 'Checked active session (none)' };
        const lookups = buildCanonicalActivityLookupMaps(rt.db);
        const catId = row.activity_category_id ? String(row.activity_category_id) : null;
        const subId = row.activity_subcategory_id ? String(row.activity_subcategory_id) : null;
        const catObj = catId ? lookups.categoryById.get(catId) : undefined;
        const subObj = subId ? lookups.categoryById.get(subId) : undefined;
        const segments = parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []);
        const runningExtra =
          row.status === 'running'
            ? Math.max(0, Math.floor((Date.now() - Date.parse(String(row.last_resumed_at))) / 1000))
            : 0;
        return {
          data: {
            activeSession: {
              id: String(row.id),
              title: String(row.title),
              subtitle: String(row.subtitle || ''),
              category: String(row.category || catObj?.name || 'Personal'),
              trackedWorkKind: String(row.tracked_work_kind || 'study'),
              activityCategoryId: catId,
              activitySubcategoryId: subId,
              activityCategoryName: catObj?.name || String(row.category || 'Study'),
              activityCategoryColor: catObj?.color || '#3b82f6',
              activitySubcategoryName: subObj?.name || null,
              activityId: row.activity_id ? String(row.activity_id) : null,
              subjectId: row.subject_id ? String(row.subject_id) : null,
              unitId: row.unit_id ? String(row.unit_id) : null,
              topicId: row.topic_id ? String(row.topic_id) : null,
              projectId: row.project_id ? String(row.project_id) : null,
              milestoneId: row.milestone_id ? String(row.milestone_id) : null,
              taskId: row.task_id ? String(row.task_id) : null,
              learningItemId: row.learning_item_id ? String(row.learning_item_id) : null,
              resourceId: row.resource_id ? String(row.resource_id) : null,
              revisionPlanId: row.revision_plan_id ? String(row.revision_plan_id) : null,
              description: String(row.description || ''),
              status: row.status === 'paused' ? 'paused' : 'running',
              accumulatedSec: Number(row.accumulated_sec || 0),
              currentElapsedSec: Number(row.accumulated_sec || 0) + runningExtra,
              startedAt: String(row.started_at),
              segments,
            },
          },
          auditSummary: `Read active session "${String(row.title)}"`,
        };
      },
    },
    {
      name: 'start_activity',
      title: 'Start Active Focus Timer',
      description: 'Start a live focus timer session (requires explicit userIntent: true; rejects if a session is already running).',
      module: 'sessions',
      action: 'start',
      inputShape: {
        userIntent: z.boolean(),
        title: z.string().min(1).max(200),
        subtitle: z.string().max(200).optional(),
        category: z.enum(['Semester', 'GATE', 'Skill', 'Book', 'Project', 'Revision', 'Personal']).optional(),
        trackedWorkKind: z.enum(['study', 'problem_solving', 'project', 'revision', 'other']).optional(),
        activityCategoryId: z.string().optional(),
        activitySubcategoryId: z.string().optional(),
        categoryName: z.string().max(120).optional(),
        description: z.string().max(2000).optional(),
        activityId: z.string().optional(),
        subjectId: z.string().optional(),
        unitId: z.string().optional(),
        topicId: z.string().optional(),
        projectId: z.string().optional(),
        milestoneId: z.string().optional(),
        taskId: z.string().optional(),
        learningItemId: z.string().optional(),
        resourceId: z.string().optional(),
        revisionPlanId: z.string().optional(),
        revisionOccurrenceIndex: z.number().int().optional(),
      },
      handler: async (args, ctx) => {
        if (args.userIntent !== true) {
          throw new McpAuthError(400, 'USER_INTENT_REQUIRED', 'start_activity requires explicit userIntent: true.');
        }
        const existing = rt.db.prepare('SELECT id, title FROM active_sessions LIMIT 1').get() as
          | { id: string; title: string }
          | undefined;
        if (existing) {
          throw new McpAuthError(
            409,
            'CONFLICT',
            `Active session "${existing.title}" is already active. Finish or pause it before starting another.`
          );
        }
        const resolved = resolveActivityCategorySelection(rt.db, {
          activityCategoryId: args.activityCategoryId ? String(args.activityCategoryId) : null,
          activitySubcategoryId: args.activitySubcategoryId ? String(args.activitySubcategoryId) : null,
          trackedWorkKind: args.trackedWorkKind ? String(args.trackedWorkKind) : null,
          categoryName: args.categoryName ? String(args.categoryName) : null,
        });
        const id = newId();
        const ts = nowIso();
        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;
        rt.db
          .prepare(
            `INSERT INTO active_sessions (
              id, title, subtitle, category, tracked_work_kind, activity_category_id, activity_subcategory_id,
              activity_id, subject_id, unit_id, topic_id, project_id, milestone_id, task_id, learning_item_id, resource_id,
              revision_plan_id, revision_occurrence_index, description, status, accumulated_sec, last_resumed_at, started_at, segments_json,
              revision, last_origin, last_operation_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, ?, ?, '[]', 1, ?, ?)`
          )
          .run(
            id,
            String(args.title).trim(),
            String(args.subtitle || ''),
            String(args.category || resolved.category.name || 'Personal'),
            String(args.trackedWorkKind || resolved.legacyKind || 'study'),
            resolved.categoryId,
            resolved.subcategoryId,
            args.activityId ? String(args.activityId) : null,
            args.subjectId ? String(args.subjectId) : null,
            args.unitId ? String(args.unitId) : null,
            args.topicId ? String(args.topicId) : null,
            args.projectId ? String(args.projectId) : null,
            args.milestoneId ? String(args.milestoneId) : null,
            args.taskId ? String(args.taskId) : null,
            args.learningItemId ? String(args.learningItemId) : null,
            args.resourceId ? String(args.resourceId) : null,
            args.revisionPlanId ? String(args.revisionPlanId) : null,
            args.revisionOccurrenceIndex !== undefined && args.revisionOccurrenceIndex !== null
              ? Number(args.revisionOccurrenceIndex)
              : null,
            String(args.description || ''),
            ts,
            ts,
            origin,
            operationId
          );
        if (args.activityId) {
          rt.db.prepare("UPDATE planner_activities SET state = 'in_progress' WHERE id = ?").run(String(args.activityId));
        }
        return {
          data: {
            id,
            title: String(args.title).trim(),
            status: 'running',
            startedAt: ts,
            revision: 1,
            activityCategoryId: resolved.categoryId,
            activitySubcategoryId: resolved.subcategoryId,
          },
          affectedIds: [id],
          auditSummary: `Started focus session "${String(args.title).trim()}"`,
        };
      },
    },
    {
      name: 'pause_activity',
      title: 'Pause Active Focus Timer',
      description: 'Idempotently pause the current active session and accumulate active elapsed seconds.',
      module: 'sessions',
      action: 'stop',
      inputShape: {},
      handler: async (_args, ctx) => {
        const row = rt.db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'No active session.');
        const segments = parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []);
        if (row.status === 'paused') {
          return {
            data: { id: String(row.id), status: 'paused', accumulatedSec: Number(row.accumulated_sec || 0), revision: Number(row.revision ?? 1), alreadyPaused: true },
            affectedIds: [String(row.id)],
            auditSummary: 'Pause requested (session already paused)',
          };
        }
        const pauseIso = nowIso();
        const nowMs = Date.parse(pauseIso);
        const lastMs = Date.parse(String(row.last_resumed_at));
        const totalSec = Number(row.accumulated_sec || 0) + Math.max(0, Math.floor((nowMs - lastMs) / 1000));
        if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs > lastMs) {
          segments.push({ startIso: String(row.last_resumed_at), endIso: pauseIso });
        }
        const nextRev = Number(row.revision ?? 1) + 1;
        rt.db
          .prepare("UPDATE active_sessions SET status = 'paused', accumulated_sec = ?, segments_json = ?, revision = ?, last_origin = ?, last_operation_id = ? WHERE id = ?")
          .run(totalSec, JSON.stringify(segments), nextRev, ctx.origin || 'violet_mcp', ctx.operationId || null, String(row.id));
        return {
          data: { id: String(row.id), status: 'paused', accumulatedSec: totalSec, revision: nextRev, segments },
          affectedIds: [String(row.id)],
          auditSummary: `Paused active session "${String(row.title)}" (${totalSec}s)`,
        };
      },
    },
    {
      name: 'resume_activity',
      title: 'Resume Active Focus Timer',
      description: 'Resume a paused focus timer session without counting paused time. Respects manual user pause override unless forceOverrideHuman is explicitly set.',
      module: 'sessions',
      action: 'start',
      inputShape: {
        forceOverrideHuman: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const row = rt.db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'No active session.');
        if (row.status === 'running') {
          return {
            data: { id: String(row.id), status: 'running', accumulatedSec: Number(row.accumulated_sec || 0), revision: Number(row.revision ?? 1), alreadyRunning: true },
            affectedIds: [String(row.id)],
            auditSummary: 'Resume requested (session already running)',
          };
        }
        if (String(row.last_origin || '') === 'human_gui' && args.forceOverrideHuman !== true) {
          throw new OperationConflictError(
            'The active session was manually paused by the user. Pass forceOverrideHuman: true only if the user explicitly asked to resume it.',
            {
              status: 409,
              code: 'RECORD_CONFLICT',
              retryable: false,
              currentRevision: Number(row.revision ?? 1),
              lastOrigin: 'human_gui',
            }
          );
        }
        const ts = nowIso();
        const nextRev = Number(row.revision ?? 1) + 1;
        rt.db
          .prepare("UPDATE active_sessions SET status = 'running', last_resumed_at = ?, revision = ?, last_origin = ?, last_operation_id = ? WHERE id = ?")
          .run(ts, nextRev, ctx.origin || 'violet_mcp', ctx.operationId || null, String(row.id));
        return {
          data: { id: String(row.id), status: 'running', accumulatedSec: Number(row.accumulated_sec || 0), revision: nextRev, lastResumedAt: ts },
          affectedIds: [String(row.id)],
          auditSummary: `Resumed active session "${String(row.title)}"`,
        };
      },
    },
    {
      name: 'finish_activity',
      title: 'Finish Active Focus Timer',
      description: 'Finish the active session atomically, excluding paused intervals, logging Activity Log and marking linked revision occurrence.',
      module: 'sessions',
      action: 'stop',
      inputShape: {
        summary: z.string().max(1000).optional(),
        description: z.string().max(2000).optional(),
        questionsAttempted: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const row = rt.db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as Record<string, unknown> | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'No active session to finish.');
        const finishIso = nowIso();
        const nowMs = Date.parse(finishIso);
        const segments = parseJsonSafe<ActiveTimeSegment[]>(String(row.segments_json || '[]'), []);
        let totalSec = Number(row.accumulated_sec || 0);
        if (row.status === 'running') {
          const lastMs = Date.parse(String(row.last_resumed_at));
          totalSec += Math.max(0, Math.floor((nowMs - lastMs) / 1000));
          if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs > lastMs) {
            segments.push({ startIso: String(row.last_resumed_at), endIso: finishIso });
          }
        }
        const resolved = resolveActivityCategorySelection(rt.db, {
          activityCategoryId: row.activity_category_id ? String(row.activity_category_id) : null,
          activitySubcategoryId: row.activity_subcategory_id ? String(row.activity_subcategory_id) : null,
          trackedWorkKind: String(row.tracked_work_kind || 'study'),
          categoryName: String(row.category || ''),
        });
        const kind = resolved.legacyKind;
        const allowQ = Boolean(resolved.category.relationConfig?.allowQuestionsAttempted || kind === 'problem_solving');
        const questionsAttempted = allowQ
          ? args.questionsAttempted !== undefined
            ? Math.max(0, Math.floor(Number(args.questionsAttempted)))
            : 0
          : null;
        const startDateObj = new Date(Date.parse(String(row.started_at)));
        const dateStr = Number.isNaN(startDateObj.getTime())
          ? todayLocalDate()
          : `${startDateObj.getFullYear()}-${String(startDateObj.getMonth() + 1).padStart(2, '0')}-${String(startDateObj.getDate()).padStart(2, '0')}`;
        const sessionId = newId();
        const revisionPlanId = row.revision_plan_id ? String(row.revision_plan_id) : null;
        const revisionOccIdx =
          row.revision_occurrence_index !== null && row.revision_occurrence_index !== undefined
            ? Number(row.revision_occurrence_index)
            : null;
        const scope =
          row.category === 'Semester'
            ? 'semester'
            : row.category === 'GATE'
            ? 'gate'
            : row.category === 'Project'
            ? 'project'
            : row.category === 'Skill' || row.category === 'Book'
            ? 'others'
            : 'general';
        const summaryText = String(args.summary ?? args.description ?? row.description ?? '');
        const descText = String(args.description ?? row.description ?? args.summary ?? '');

        rt.db.exec('BEGIN;');
        try {
          rt.db.prepare('DELETE FROM active_sessions WHERE id = ?').run(String(row.id));
          rt.db
            .prepare(
              `INSERT INTO study_sessions (
                id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted, scope,
                subject_id, subject_name, unit_id, topic_id, topic_name, project_id, milestone_id, task_id, learning_item_id, resource_id,
                description, summary, difficulty, next_topic, started_at, ended_at, active_segments_json, is_manual,
                planner_activity_id, revision_plan_id, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, 0, ?, ?, ?, ?, NULL)`
            )
            .run(
              sessionId,
              kind,
              resolved.categoryId,
              resolved.subcategoryId,
              dateStr,
              totalSec,
              questionsAttempted,
              scope,
              row.subject_id ? String(row.subject_id) : null,
              String(row.title),
              row.unit_id ? String(row.unit_id) : null,
              row.topic_id ? String(row.topic_id) : null,
              String(row.subtitle || ''),
              row.project_id ? String(row.project_id) : null,
              row.milestone_id ? String(row.milestone_id) : null,
              row.task_id ? String(row.task_id) : null,
              row.learning_item_id ? String(row.learning_item_id) : null,
              row.resource_id ? String(row.resource_id) : null,
              descText,
              summaryText,
              String(row.started_at),
              finishIso,
              JSON.stringify(segments),
              row.activity_id ? String(row.activity_id) : null,
              revisionPlanId,
              finishIso,
              finishIso
            );

          if (row.activity_id) {
            rt.db
              .prepare("UPDATE planner_activities SET actual_duration_sec = actual_duration_sec + ?, state = 'completed' WHERE id = ?")
              .run(totalSec, String(row.activity_id));
          }
          if (revisionPlanId && revisionOccIdx !== null) {
            const revRow = rt.db
              .prepare('SELECT occurrences_json FROM revision_plans WHERE id = ? AND deleted_at IS NULL')
              .get(revisionPlanId) as { occurrences_json: string } | undefined;
            if (revRow) {
              const occs = parseJsonSafe<Array<Record<string, unknown>>>(revRow.occurrences_json, []);
              const updatedOccs = occs.map((occ) =>
                Number(occ.index) === revisionOccIdx && !occ.completed
                  ? { ...occ, completed: true, completedAt: finishIso, durationMin: Math.max(1, Math.round(totalSec / 60)) }
                  : occ
              );
              rt.db.prepare('UPDATE revision_plans SET occurrences_json = ? WHERE id = ?').run(JSON.stringify(updatedOccs), revisionPlanId);
            }
          }
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }

        return {
          data: {
            sessionId,
            durationSec: totalSec,
            questionsAttempted,
            title: String(row.title),
            revisionPlanId,
            activityCategoryId: resolved.categoryId,
            activitySubcategoryId: resolved.subcategoryId,
          },
          affectedIds: [sessionId],
          auditSummary: `Finished focus session "${String(row.title)}" (${totalSec}s)`,
        };
      },
    },
    {
      name: 'list_study_logs',
      title: 'List Activity Logs',
      description: 'List recorded Activity Log sessions filtered by dynamic activity category, subcategory, date range, subject, or project.',
      module: 'sessions',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        kind: z.enum(['all', 'study', 'problem_solving', 'project', 'revision', 'other']).optional(),
        activityCategoryId: z.string().optional(),
        activitySubcategoryId: z.string().optional(),
        fromDate: z.string().optional(),
        toDate: z.string().optional(),
        subjectId: z.string().optional(),
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args) => {
        const lookups = buildCanonicalActivityLookupMaps(rt.db);
        const clauses = ['deleted_at IS NULL'];
        const params: Array<string | number> = [];
        if (args.kind && args.kind !== 'all') {
          clauses.push('kind = ?');
          params.push(String(args.kind));
        }
        if (args.activityCategoryId) {
          clauses.push('(activity_category_id = ? OR activity_subcategory_id = ?)');
          params.push(String(args.activityCategoryId), String(args.activityCategoryId));
        }
        if (args.activitySubcategoryId) {
          clauses.push('activity_subcategory_id = ?');
          params.push(String(args.activitySubcategoryId));
        }
        if (args.fromDate && isValidLocalDate(args.fromDate)) {
          clauses.push('date >= ?');
          params.push(String(args.fromDate));
        }
        if (args.toDate && isValidLocalDate(args.toDate)) {
          clauses.push('date <= ?');
          params.push(String(args.toDate));
        }
        if (args.subjectId) {
          clauses.push('subject_id = ?');
          params.push(String(args.subjectId));
        }
        if (args.projectId) {
          clauses.push('project_id = ?');
          params.push(String(args.projectId));
        }
        const limit = clampLimit(args.limit, 50, 100);
        const offset = clampOffset(args.offset);
        const rows = rt.db
          .prepare(`SELECT * FROM study_sessions WHERE ${clauses.join(' AND ')} ORDER BY date DESC, created_at DESC LIMIT ? OFFSET ?`)
          .all(...params, limit, offset) as Array<Record<string, unknown>>;

        const items = rows.map((r) => mapSessionRecord(r, lookups));
        return {
          data: { studyLogs: items, activityLogs: items, count: items.length },
          auditSummary: `Listed ${items.length} activity logs`,
        };
      },
    },
    {
      name: 'create_study_log',
      title: 'Create Activity Log',
      description: 'Manually record an Activity Log session under any custom or default activity category.',
      module: 'sessions',
      action: 'create',
      inputShape: {
        kind: z.enum(['study', 'problem_solving', 'project', 'revision', 'other']).optional(),
        activityCategoryId: z.string().optional(),
        activitySubcategoryId: z.string().optional(),
        categoryName: z.string().max(120).optional(),
        date: z.string().optional(),
        durationMinutes: z.number().min(0).optional(),
        durationSec: z.number().int().min(0).optional(),
        questionsAttempted: z.number().int().min(0).optional(),
        scope: z.enum(['general', 'semester', 'gate', 'project', 'others']).optional(),
        subjectId: z.string().optional(),
        subjectName: z.string().optional(),
        unitId: z.string().optional(),
        topicId: z.string().optional(),
        topicName: z.string().optional(),
        projectId: z.string().optional(),
        milestoneId: z.string().optional(),
        taskId: z.string().optional(),
        learningItemId: z.string().optional(),
        resourceId: z.string().optional(),
        description: z.string().max(2000).optional(),
        summary: z.string().max(1000).optional(),
        difficulty: z.string().max(40).optional(),
        nextTopic: z.string().max(200).optional(),
        allowDuplicate: z.boolean().optional(),
      },
      handler: async (args) => {
        const resolved = resolveActivityCategorySelection(rt.db, {
          activityCategoryId: args.activityCategoryId ? String(args.activityCategoryId) : null,
          activitySubcategoryId: args.activitySubcategoryId ? String(args.activitySubcategoryId) : null,
          kind: args.kind ? String(args.kind) : null,
          categoryName: args.categoryName ? String(args.categoryName) : null,
        });
        const kind = resolved.legacyKind;
        const date = args.date ? String(args.date).trim() : todayLocalDate();
        if (!isValidLocalDate(date)) throw new McpAuthError(400, 'VALIDATION', 'Invalid date (YYYY-MM-DD).');
        const durationSec =
          args.durationSec !== undefined
            ? Math.max(0, Math.round(Number(args.durationSec)))
            : Math.max(0, Math.round(Number(args.durationMinutes || 0) * 60));
        const allowQ = Boolean(resolved.category.relationConfig?.allowQuestionsAttempted || kind === 'problem_solving');
        const questionsAttempted = allowQ
          ? Math.max(0, Math.floor(Number(args.questionsAttempted || 0)))
          : null;
        const id = newId();
        const ts = nowIso();
        const descText = String(args.description ?? args.summary ?? '');
        const summaryText = String(args.summary ?? args.description ?? '');

        if (args.allowDuplicate !== true) {
          const subjectNameTrim = String(args.subjectName || '').trim().toLowerCase();
          const topicNameTrim = String(args.topicName || '').trim().toLowerCase();
          const summaryTrim = summaryText.trim().toLowerCase();
          const recentCutoffIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
          const existingDup = rt.db
            .prepare(
              `SELECT id, created_at, subject_name, topic_name, summary FROM study_sessions
               WHERE deleted_at IS NULL AND date = ? AND duration_sec = ?
                 AND LOWER(TRIM(COALESCE(subject_name, ''))) = ?
                 AND LOWER(TRIM(COALESCE(topic_name, ''))) = ?
                 AND LOWER(TRIM(COALESCE(summary, ''))) = ?
                 AND COALESCE(activity_category_id, '') = COALESCE(?, '')
                 AND created_at >= ?
               ORDER BY created_at DESC LIMIT 1`
            )
            .get(
              date,
              durationSec,
              subjectNameTrim,
              topicNameTrim,
              summaryTrim,
              resolved.categoryId || '',
              recentCutoffIso
            ) as { id: string; created_at: string } | undefined;
          if (existingDup) {
            throw new McpAuthError(
              409,
              'DUPLICATE_LOG_GUARD',
              `An identical ${resolved.category.name} activity log (${existingDup.id}) was already created recently. Set allowDuplicate: true to log another copy.`,
              { duplicateOfId: existingDup.id, allowDuplicateHint: true }
            );
          }
        }

        rt.db
          .prepare(
            `INSERT INTO study_sessions (
              id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted, scope,
              subject_id, subject_name, unit_id, topic_id, topic_name, project_id, milestone_id, task_id,
              learning_item_id, resource_id, description, summary, difficulty, next_topic,
              is_manual, created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`
          )
          .run(
            id,
            kind,
            resolved.categoryId,
            resolved.subcategoryId,
            date,
            durationSec,
            questionsAttempted,
            String(args.scope || 'general'),
            args.subjectId ? String(args.subjectId) : null,
            String(args.subjectName || ''),
            args.unitId ? String(args.unitId) : null,
            args.topicId ? String(args.topicId) : null,
            String(args.topicName || ''),
            args.projectId ? String(args.projectId) : null,
            args.milestoneId ? String(args.milestoneId) : null,
            args.taskId ? String(args.taskId) : null,
            args.learningItemId ? String(args.learningItemId) : null,
            args.resourceId ? String(args.resourceId) : null,
            descText,
            summaryText,
            String(args.difficulty || ''),
            String(args.nextTopic || ''),
            ts,
            ts
          );
        return {
          data: {
            id,
            kind,
            activityCategoryId: resolved.categoryId,
            activitySubcategoryId: resolved.subcategoryId,
            date,
            durationSec,
            questionsAttempted,
          },
          affectedIds: [id],
          auditSummary: `Created manual ${resolved.category.name} log (${Math.round(durationSec / 60)}m)`,
        };
      },
    },
    {
      name: 'update_study_log',
      title: 'Update Activity Log',
      description: 'Update category, subcategory, description, summary, duration, or questionsAttempted on an existing Activity Log.',
      module: 'sessions',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        activityCategoryId: z.string().optional(),
        activitySubcategoryId: z.string().nullable().optional(),
        date: z.string().optional(),
        durationSec: z.number().int().min(0).optional(),
        questionsAttempted: z.number().int().min(0).optional(),
        description: z.string().max(2000).optional(),
        summary: z.string().max(1000).optional(),
        difficulty: z.string().max(40).optional(),
        nextTopic: z.string().max(200).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM study_sessions WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Activity log session not found.');
        const resolved = resolveActivityCategorySelection(rt.db, {
          activityCategoryId: args.activityCategoryId
            ? String(args.activityCategoryId)
            : existing.activity_category_id
            ? String(existing.activity_category_id)
            : null,
          activitySubcategoryId:
            args.activitySubcategoryId !== undefined
              ? args.activitySubcategoryId
                ? String(args.activitySubcategoryId)
                : null
              : existing.activity_subcategory_id
              ? String(existing.activity_subcategory_id)
              : null,
          kind: String(existing.kind),
        });
        const kind = resolved.legacyKind;
        const durationSec = args.durationSec !== undefined ? Math.max(0, Math.round(Number(args.durationSec))) : Number(existing.duration_sec || 0);
        const allowQ = Boolean(resolved.category.relationConfig?.allowQuestionsAttempted || kind === 'problem_solving');
        const questionsAttempted = allowQ
          ? args.questionsAttempted !== undefined
            ? Math.max(0, Math.floor(Number(args.questionsAttempted)))
            : existing.questions_attempted !== null
            ? Number(existing.questions_attempted)
            : 0
          : null;
        const ts = nowIso();
        rt.db
          .prepare(
            'UPDATE study_sessions SET kind = ?, activity_category_id = ?, activity_subcategory_id = ?, date = ?, duration_sec = ?, questions_attempted = ?, description = ?, summary = ?, difficulty = ?, next_topic = ?, updated_at = ? WHERE id = ?'
          )
          .run(
            kind,
            resolved.categoryId,
            resolved.subcategoryId,
            args.date && isValidLocalDate(args.date) ? String(args.date) : String(existing.date),
            durationSec,
            questionsAttempted,
            args.description !== undefined ? String(args.description) : String(existing.description || existing.summary || ''),
            args.summary !== undefined ? String(args.summary) : String(existing.summary || ''),
            args.difficulty !== undefined ? String(args.difficulty) : String(existing.difficulty || ''),
            args.nextTopic !== undefined ? String(args.nextTopic) : String(existing.next_topic || ''),
            ts,
            id
          );
        return {
          data: {
            id,
            updated: true,
            durationSec,
            questionsAttempted,
            activityCategoryId: resolved.categoryId,
            activitySubcategoryId: resolved.subcategoryId,
          },
          affectedIds: [id],
          auditSummary: `Updated activity log ${id}`,
        };
      },
    },

    // =========================================================================
    // REVISIONS
    // =========================================================================
    {
      name: 'list_due_revisions',
      title: 'List Due & Overdue Revisions',
      description: 'List revision occurrences due on or before the target date.',
      module: 'revisions',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        date: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const targetDate = args.date && isValidLocalDate(args.date) ? String(args.date) : todayLocalDate();
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const maps = buildCanonicalAcademicMaps(rt.db);
        const rows = rt.db
          .prepare('SELECT * FROM revision_plans WHERE deleted_at IS NULL ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>;

        const dueItems: unknown[] = [];
        for (const r of rows) {
          const sid = r.subject_id ? String(r.subject_id) : null;
          if (allowedSubjs && allowedSubjs.length > 0 && (!sid || !allowedSubjs.includes(sid))) continue;
          const occs = parseJsonSafe<Array<{ index: number; scheduledDate: string | null; completed: boolean }>>(
            String(r.occurrences_json),
            []
          );
          const dueOccs = occs.filter((o) => !o.completed && o.scheduledDate && o.scheduledDate <= targetDate);
          if (dueOccs.length > 0) {
            dueItems.push({
              revisionPlanId: String(r.id),
              scope: String(r.scope),
              subjectId: sid,
              subjectName: (sid && maps.subjectNames.get(sid)) || String(r.subject_name || ''),
              topicId: r.topic_id ? String(r.topic_id) : null,
              topicName: (r.topic_id && maps.unitTitles.get(String(r.topic_id))) || String(r.topic_name || ''),
              dueOccurrences: dueOccs,
            });
          }
        }
        return { data: { date: targetDate, dueRevisions: dueItems, count: dueItems.length }, auditSummary: `Listed ${dueItems.length} due revisions` };
      },
    },
    {
      name: 'list_upcoming_revisions',
      title: 'List Upcoming Revisions',
      description: 'List scheduled upcoming revision occurrences after today.',
      module: 'revisions',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        fromDate: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const fromDate = args.fromDate && isValidLocalDate(args.fromDate) ? String(args.fromDate) : todayLocalDate();
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const maps = buildCanonicalAcademicMaps(rt.db);
        const rows = rt.db
          .prepare('SELECT * FROM revision_plans WHERE deleted_at IS NULL ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>;
        const upcoming: unknown[] = [];
        for (const r of rows) {
          const sid = r.subject_id ? String(r.subject_id) : null;
          if (allowedSubjs && allowedSubjs.length > 0 && (!sid || !allowedSubjs.includes(sid))) continue;
          const occs = parseJsonSafe<Array<{ index: number; scheduledDate: string | null; completed: boolean }>>(
            String(r.occurrences_json),
            []
          );
          const upOccs = occs.filter((o) => !o.completed && o.scheduledDate && o.scheduledDate >= fromDate);
          if (upOccs.length > 0) {
            upcoming.push({
              revisionPlanId: String(r.id),
              subjectName: (sid && maps.subjectNames.get(sid)) || String(r.subject_name || ''),
              topicName: (r.topic_id && maps.unitTitles.get(String(r.topic_id))) || String(r.topic_name || ''),
              upcomingOccurrences: upOccs,
            });
          }
        }
        return { data: { fromDate, upcomingRevisions: upcoming, count: upcoming.length }, auditSummary: `Listed ${upcoming.length} upcoming revisions` };
      },
    },
    {
      name: 'schedule_revision',
      title: 'Schedule Spaced Repetition Revision Plan',
      description: 'Create a spaced repetition revision plan with duplicate-cycle guard unless allowNewCycle: true.',
      module: 'revisions',
      action: 'create',
      inputShape: {
        topicName: z.string().min(1).max(200),
        scope: z.enum(['semester', 'gate', 'others', 'general']).optional(),
        subjectId: z.string().optional(),
        subjectName: z.string().optional(),
        topicId: z.string().optional(),
        firstStudiedDate: z.string().optional(),
        offsets: z.array(z.number().int().positive()).optional(),
        eligibleDays: z.array(z.number().int().min(0).max(6)).optional(),
        allowNewCycle: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const subjectId = args.subjectId ? String(args.subjectId) : null;
        if (subjectId) rt.auth.assertAuthorized(ctx.client, 'revisions', 'create', { subjectId });
        const topicId = args.topicId ? String(args.topicId) : null;
        const topicName = String(args.topicName).trim();
        const firstStudiedDate = args.firstStudiedDate ? String(args.firstStudiedDate).trim() : todayLocalDate();
        if (!isValidLocalDate(firstStudiedDate)) throw new McpAuthError(400, 'VALIDATION', 'Invalid firstStudiedDate.');

        if (!args.allowNewCycle) {
          const existingPlans = topicId
            ? (rt.db.prepare('SELECT id, occurrences_json FROM revision_plans WHERE topic_id = ? AND deleted_at IS NULL').all(topicId) as Array<{ id: string; occurrences_json: string }>)
            : subjectId
            ? (rt.db.prepare('SELECT id, occurrences_json FROM revision_plans WHERE subject_id = ? AND LOWER(topic_name) = LOWER(?) AND deleted_at IS NULL').all(subjectId, topicName) as Array<{ id: string; occurrences_json: string }>)
            : [];
          const activeCycle = existingPlans.find((p) =>
            parseJsonSafe<Array<{ completed?: boolean }>>(p.occurrences_json, []).some((o) => !o.completed)
          );
          if (activeCycle) {
            throw new McpAuthError(
              409,
              'DUPLICATE_REVISION_CYCLE',
              `Active revision cycle (${activeCycle.id}) already exists. Set allowNewCycle: true to create another.`
            );
          }
        }

        const prefs = rt.getPreferences();
        const offsets = Array.isArray(args.offsets) ? (args.offsets as number[]) : prefs.revisionDefaultOffsets || [15, 30, 37, 44, 51, 58];
        const eligibleDays = Array.isArray(args.eligibleDays) ? (args.eligibleDays as number[]) : prefs.revisionEligibleDays || [5, 6, 0];
        const occurrences = buildRevisionOccurrences(firstStudiedDate, offsets, eligibleDays);
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO revision_plans (id, scope, subject_id, subject_name, topic_id, topic_name, first_studied_date, offsets_json, eligible_days_json, occurrences_json, created_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(id, String(args.scope || 'semester'), subjectId, String(args.subjectName || ''), topicId, topicName, firstStudiedDate, JSON.stringify(offsets), JSON.stringify(eligibleDays), JSON.stringify(occurrences), ts);
        return {
          data: { id, topicName, firstStudiedDate, offsets, eligibleDays, occurrences },
          affectedIds: [id],
          auditSummary: `Scheduled revision plan "${topicName}" (${occurrences.length} sessions)`,
        };
      },
    },
    {
      name: 'complete_revision',
      title: 'Complete Revision Occurrence',
      description: 'Idempotently mark a revision occurrence complete and optionally log revision duration.',
      module: 'revisions',
      action: 'complete',
      inputShape: {
        revisionPlanId: z.string().min(1),
        occurrenceIndex: z.number().int().min(1),
        recallRating: z.number().int().min(1).max(5).optional(),
        durationMin: z.number().int().min(0).optional(),
        date: z.string().optional(),
      },
      handler: async (args) => {
        const planId = String(args.revisionPlanId);
        const existing = rt.db.prepare('SELECT * FROM revision_plans WHERE id = ? AND deleted_at IS NULL').get(planId) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Revision plan not found.');
        const occs = parseJsonSafe<Array<Record<string, unknown>>>(String(existing.occurrences_json), []);
        const idx = Number(args.occurrenceIndex);
        const target = occs.find((o) => Number(o.index) === idx);
        if (!target) throw new McpAuthError(404, 'NOT_FOUND', `Revision occurrence #${idx} not found.`);
        if (Boolean(target.completed)) {
          return {
            data: { id: planId, occurrenceIndex: idx, alreadyCompleted: true, occurrences: occs },
            affectedIds: [planId],
            auditSummary: `Revision #${idx} already completed (idempotent)`,
          };
        }

        const ts = nowIso();
        const durationMin = args.durationMin ? Math.max(0, Number(args.durationMin)) : null;
        const completedDate = args.date && isValidLocalDate(args.date) ? String(args.date) : todayLocalDate();
        const updatedOccs = occs.map((o) =>
          Number(o.index) === idx
            ? { ...o, completed: true, completedAt: ts, recallRating: args.recallRating ?? null, durationMin }
            : o
        );

        rt.db.exec('BEGIN;');
        try {
          rt.db.prepare('UPDATE revision_plans SET occurrences_json = ? WHERE id = ?').run(JSON.stringify(updatedOccs), planId);
          if (durationMin && durationMin > 0) {
            rt.db
              .prepare(
                `INSERT INTO study_sessions (
                  id, kind, activity_category_id, date, duration_sec, questions_attempted, scope, subject_id, subject_name,
                  topic_id, topic_name, summary, difficulty, next_topic, is_manual, revision_plan_id, created_at, updated_at, deleted_at
                ) VALUES (?, 'revision', 'act-cat-revision', ?, ?, NULL, ?, ?, ?, ?, ?, ?, '', '', 1, ?, ?, ?, NULL)`
              )
              .run(
                newId(),
                completedDate,
                durationMin * 60,
                String(existing.scope || 'semester'),
                existing.subject_id ? String(existing.subject_id) : null,
                String(existing.subject_name || ''),
                existing.topic_id ? String(existing.topic_id) : null,
                String(existing.topic_name || ''),
                `Revision #${idx}`,
                planId,
                ts,
                ts
              );
          }
          rt.db
            .prepare(
              `UPDATE reminders SET enabled = 0, suppressed_reason = 'source_completed'
               WHERE source_type = 'revision' AND source_id = ? AND source_occurrence_id = ? AND deleted_at IS NULL`
            )
            .run(planId, `rev:${idx}`);
          rt.db.exec('COMMIT;');
        } catch (err) {
          rt.db.exec('ROLLBACK;');
          throw err;
        }
        return {
          data: { id: planId, occurrenceIndex: idx, completed: true, occurrences: updatedOccs },
          affectedIds: [planId],
          auditSummary: `Completed revision "${String(existing.topic_name)}" #${idx}`,
        };
      },
    },
    {
      name: 'reschedule_revision',
      title: 'Reschedule Revision Cadence (Requires Approval)',
      description: 'Request local user approval to update spaced-repetition offsets, eligible days, or first studied date.',
      module: 'revisions',
      action: 'update',
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        firstStudiedDate: z.string().optional(),
        offsets: z.array(z.number().int().positive()).optional(),
        eligibleDays: z.array(z.number().int().min(0).max(6)).optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'reschedule_revision',
          module: 'revisions',
          operation: 'reschedule',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM revision_plans WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Revision plan not found.');
            const sid = row.subject_id ? String(row.subject_id) : null;
            if (sid) rt.auth.assertAuthorized(ctx.client, 'revisions', 'update', { subjectId: sid });
            const oldOffsets = parseJsonSafe<number[]>(String(row.offsets_json), []);
            const oldDays = parseJsonSafe<number[]>(String(row.eligible_days_json), []);
            const firstDate = args.firstStudiedDate ? String(args.firstStudiedDate) : String(row.first_studied_date);
            if (!isValidLocalDate(firstDate)) throw new McpAuthError(400, 'VALIDATION', 'Invalid firstStudiedDate.');
            return {
              summary: `Reschedule revision cadence for "${String(row.topic_name)}"`,
              preview: {
                actionSummary: `Reschedule revision "${String(row.topic_name)}"`,
                module: 'revisions',
                operation: 'reschedule',
                affectedRecords: [{ entityType: 'revision', id, label: String(row.topic_name) }],
                before: { firstStudiedDate: row.first_studied_date, offsets: oldOffsets, eligibleDays: oldDays },
                after: {
                  firstStudiedDate: firstDate,
                  offsets: args.offsets ?? oldOffsets,
                  eligibleDays: args.eligibleDays ?? oldDays,
                },
                affectedLinks: [],
                sideEffects: ['Uncompleted revision dates will be recalculated; completed occurrences remain preserved.'],
              },
              expectedVersions: { revisionId: id, occurrencesJson: String(row.occurrences_json) },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
  ];
}
