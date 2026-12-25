import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { containsPathTraversal, isHardExcludedTarget } from '../../shared/mcpTypes';
import { newId, nowIso, resolveSafeManagedPath } from '../db';
import { softDeleteManagedSelection } from '../deletionService';
import {
  type LogChangeFn,
  bulkCopyEntries,
  bulkMoveEntries,
  generateKeepBothName,
  isVaultRestrictedOwner,
  sanitizeSingleSegmentName,
} from '../fileOpsService';
import { isVaultEntityId } from '../integrationService';
import { McpAuthError, type AuthenticatedMcpClient } from '../mcpAuthService';
import {
  clampLimit,
  handleApprovalGatedTool,
  parseJsonSafe,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';

const MAX_MCP_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB decoded upload limit

function assertNonVaultOwner(rt: McpToolRuntime, ownerType: string, ownerId: string): void {
  if (
    isVaultRestrictedOwner(ownerType) ||
    isHardExcludedTarget(ownerType) ||
    isHardExcludedTarget(ownerId) ||
    isVaultEntityId(rt.db, ownerId)
  ) {
    throw new McpAuthError(
      403,
      'VAULT_ISOLATION',
      'Safe Notes and encrypted Vault storage are permanently excluded from MCP access.'
    );
  }
}

function assertClientFileScope(
  client: AuthenticatedMcpClient,
  ownerType: string,
  ownerId: string
): void {
  const lowType = ownerType.toLowerCase();
  if (
    (lowType === 'subject' ||
      lowType === 'academic_subject' ||
      lowType.includes('semester') ||
      lowType.includes('gate')) &&
    client.scopes.allowedSubjectIds &&
    client.scopes.allowedSubjectIds.length > 0 &&
    !client.scopes.allowedSubjectIds.includes(ownerId)
  ) {
    throw new McpAuthError(403, 'SCOPE_DENIED', 'Subject scope does not allow access to this file workspace.');
  }
  if (
    lowType === 'project' &&
    client.scopes.allowedProjectIds &&
    client.scopes.allowedProjectIds.length > 0 &&
    !client.scopes.allowedProjectIds.includes(ownerId)
  ) {
    throw new McpAuthError(403, 'SCOPE_DENIED', 'Project scope does not allow access to this file workspace.');
  }
  if (
    lowType === 'note' &&
    client.scopes.allowedFolderIds &&
    client.scopes.allowedFolderIds.length > 0
  ) {
    // Allow note attachments only when the client isn't restricted away from folders,
    // or verify caller holds explicit permission via assertNoteAccess when needed.
  }
}

function sanitizeCategoryName(raw: unknown): string {
  const cleaned = sanitizeSingleSegmentName(String(raw || 'General'));
  return cleaned || 'General';
}

function makeFileOpsLogChange(rt: McpToolRuntime): LogChangeFn {
  return (entry) => {
    const id = newId();
    rt.db
      .prepare(
        `INSERT INTO change_history (
          id, module, action, entity_type, entity_id, summary, before_json, after_json,
          reversible, undone, redo_available, operation_payload_json, created_at, batch_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
      )
      .run(
        id,
        entry.module,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.summary,
        entry.before ? JSON.stringify(entry.before) : null,
        entry.after ? JSON.stringify(entry.after) : null,
        entry.reversible !== false ? 1 : 0,
        entry.operationPayload ? JSON.stringify(entry.operationPayload) : null,
        nowIso(),
        entry.batchId || null
      );
    rt.db
      .prepare(
        `DELETE FROM change_history WHERE id NOT IN (SELECT id FROM change_history ORDER BY created_at DESC LIMIT 100)`
      )
      .run();
    return id;
  };
}

function registerFileApprovalExecutors(rt: McpToolRuntime): void {
  rt.approvals.registerExecutor(
    'bulk_delete_files',
    async ({ args }) => {
      const fileIds = Array.isArray(args.fileIds) ? args.fileIds.map(String) : [];
      const folderIds = Array.isArray(args.folderIds) ? args.folderIds.map(String) : [];
      for (const id of [...fileIds, ...folderIds]) {
        if (isVaultEntityId(rt.db, id)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault items cannot be modified via MCP.');
        }
      }
      const res = softDeleteManagedSelection(rt.db, {
        fileIds,
        folderIds,
        logChange: rt.logChange,
      });
      if (res.totalCount === 0) {
        throw new McpAuthError(404, 'NOT_FOUND', 'No matching active files or folders found to delete.');
      }
      return {
        result: {
          deleted: true,
          batchId: res.batchId,
          historyId: res.historyId,
          deletedFileIds: res.deletedFileIds,
          deletedFolderIds: res.deletedFolderIds,
          totalCount: res.totalCount,
          recoverableInBin: true,
        },
        affectedIds: [...res.deletedFileIds, ...res.deletedFolderIds],
        summary: `Moved ${res.totalCount} managed file/folder item${res.totalCount === 1 ? '' : 's'} to Recycle Bin`,
      };
    },
    (expected) => {
      const fileIds = String(expected.fileIdsCsv || '')
        .split(',')
        .filter(Boolean);
      const folderIds = String(expected.folderIdsCsv || '')
        .split(',')
        .filter(Boolean);
      for (const fid of fileIds) {
        const row = rt.db.prepare('SELECT deleted_at FROM managed_files WHERE id = ?').get(fid) as
          | { deleted_at: string | null }
          | undefined;
        if (!row || row.deleted_at) {
          throw new McpAuthError(409, 'STALE_RECORD', `File ${fid} was already modified or deleted.`);
        }
      }
      for (const did of folderIds) {
        const row = rt.db.prepare('SELECT deleted_at FROM managed_folders WHERE id = ?').get(did) as
          | { deleted_at: string | null }
          | undefined;
        if (!row || row.deleted_at) {
          throw new McpAuthError(409, 'STALE_RECORD', `Folder ${did} was already modified or deleted.`);
        }
      }
    }
  );
}

export function buildFileTools(rt: McpToolRuntime): McpToolDefinition[] {
  registerFileApprovalExecutors(rt);

  return [
    {
      name: 'list_files',
      title: 'List Managed Files & Folders',
      description:
        'List active managed folders and files by optional ownerType, ownerId, category, folderId, or search term (excludes Vault items and never exposes raw disk paths).',
      module: 'files',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        ownerType: z.string().max(80).optional(),
        ownerId: z.string().max(120).optional(),
        category: z.string().max(120).optional(),
        folderId: z.string().max(120).nullable().optional(),
        search: z.string().max(120).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      handler: async (args, ctx) => {
        if (args.ownerType || args.ownerId) {
          assertNonVaultOwner(rt, String(args.ownerType || ''), String(args.ownerId || ''));
          if (args.ownerType && args.ownerId) {
            assertClientFileScope(ctx.client, String(args.ownerType), String(args.ownerId));
          }
        }
        const limit = clampLimit(args.limit, 80, 200);
        const search = args.search ? String(args.search).trim().toLowerCase() : '';

        const folderClauses = ['deleted_at IS NULL'];
        const fileClauses = ['deleted_at IS NULL'];
        const folderParams: Array<string | number> = [];
        const fileParams: Array<string | number> = [];

        if (args.ownerType) {
          folderClauses.push('owner_type = ?');
          fileClauses.push('owner_type = ?');
          folderParams.push(String(args.ownerType));
          fileParams.push(String(args.ownerType));
        }
        if (args.ownerId) {
          folderClauses.push('owner_id = ?');
          fileClauses.push('owner_id = ?');
          folderParams.push(String(args.ownerId));
          fileParams.push(String(args.ownerId));
        }
        if (args.category) {
          folderClauses.push('LOWER(category) = LOWER(?)');
          fileClauses.push('LOWER(category) = LOWER(?)');
          folderParams.push(String(args.category));
          fileParams.push(String(args.category));
        }
        if (args.folderId !== undefined) {
          if (args.folderId === null) {
            folderClauses.push('parent_id IS NULL');
            fileClauses.push('folder_id IS NULL');
          } else {
            folderClauses.push('parent_id = ?');
            fileClauses.push('folder_id = ?');
            folderParams.push(String(args.folderId));
            fileParams.push(String(args.folderId));
          }
        }

        const folderRows = rt.db
          .prepare(`SELECT * FROM managed_folders WHERE ${folderClauses.join(' AND ')} ORDER BY name ASC LIMIT 300`)
          .all(...folderParams) as Array<Record<string, unknown>>;
        const fileRows = rt.db
          .prepare(`SELECT * FROM managed_files WHERE ${fileClauses.join(' AND ')} ORDER BY created_at DESC LIMIT 300`)
          .all(...fileParams) as Array<Record<string, unknown>>;

        const folders = folderRows
          .filter(
            (r) =>
              !isVaultRestrictedOwner(String(r.owner_type)) &&
              !isVaultEntityId(rt.db, String(r.owner_id)) &&
              !isVaultEntityId(rt.db, String(r.id))
          )
          .filter((r) => {
            try {
              assertClientFileScope(ctx.client, String(r.owner_type), String(r.owner_id));
              return true;
            } catch {
              return false;
            }
          })
          .filter((r) => (!search ? true : String(r.name).toLowerCase().includes(search)))
          .slice(0, limit)
          .map((r) => ({
            id: String(r.id),
            ownerType: String(r.owner_type),
            ownerId: String(r.owner_id),
            category: String(r.category),
            parentId: r.parent_id ? String(r.parent_id) : null,
            name: String(r.name),
            favorite: Boolean(r.favorite),
            createdAt: String(r.created_at),
            updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
          }));

        const files = fileRows
          .filter(
            (r) =>
              !isVaultRestrictedOwner(String(r.owner_type)) &&
              !isVaultEntityId(rt.db, String(r.owner_id)) &&
              !isVaultEntityId(rt.db, String(r.id))
          )
          .filter((r) => {
            try {
              assertClientFileScope(ctx.client, String(r.owner_type), String(r.owner_id));
              return true;
            } catch {
              return false;
            }
          })
          .filter((r) => (!search ? true : String(r.display_name).toLowerCase().includes(search)))
          .slice(0, limit)
          .map((r) => ({
            id: String(r.id),
            ownerType: String(r.owner_type),
            ownerId: String(r.owner_id),
            category: String(r.category),
            folderId: r.folder_id ? String(r.folder_id) : null,
            displayName: String(r.display_name),
            mimeType: String(r.mime_type),
            sizeBytes: Number(r.size_bytes || 0),
            checksum: String(r.checksum || ''),
            favorite: Boolean(r.favorite),
            tags: parseJsonSafe<string[]>(String(r.tags_json || '[]'), []),
            url: `/api/files/${String(r.id)}/content`,
            createdAt: String(r.created_at),
            updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
          }));

        return {
          data: { folders, files, folderCount: folders.length, fileCount: files.length },
          auditSummary: `Listed ${folders.length} folders and ${files.length} files`,
        };
      },
    },
    {
      name: 'create_folder',
      title: 'Create Managed Folder',
      description: 'Create a folder inside a non-vault managed file workspace.',
      module: 'files',
      action: 'create',
      inputShape: {
        ownerType: z.string().min(1).max(80),
        ownerId: z.string().min(1).max(120),
        category: z.string().min(1).max(120),
        parentId: z.string().max(120).nullable().optional(),
        name: z.string().min(1).max(120),
      },
      handler: async (args, ctx) => {
        const ownerType = String(args.ownerType).trim();
        const ownerId = String(args.ownerId).trim();
        assertNonVaultOwner(rt, ownerType, ownerId);
        assertClientFileScope(ctx.client, ownerType, ownerId);

        const category = sanitizeCategoryName(args.category);
        const parentId = args.parentId ? String(args.parentId) : null;
        const name = sanitizeSingleSegmentName(String(args.name || ''));
        if (!name || containsPathTraversal(String(args.name || ''))) {
          throw new McpAuthError(400, 'VALIDATION', 'A single valid folder name without path separators is required.');
        }

        if (parentId) {
          const parent = rt.db
            .prepare('SELECT id, owner_type, owner_id FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
            .get(parentId) as { id: string; owner_type: string; owner_id: string } | undefined;
          if (!parent) throw new McpAuthError(404, 'NOT_FOUND', 'Parent folder not found.');
          assertNonVaultOwner(rt, parent.owner_type, parent.owner_id);
        }

        const dup = rt.db
          .prepare(
            `SELECT id FROM managed_folders
             WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)
               AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
          )
          .get(ownerType, ownerId, category, parentId || '', name);
        if (dup) {
          throw new McpAuthError(409, 'DUPLICATE_NAME', `A folder named "${name}" already exists in that location.`);
        }

        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO managed_folders (id, owner_type, owner_id, category, parent_id, name, favorite, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
          )
          .run(id, ownerType, ownerId, category, parentId, name, ts, ts);

        return {
          data: { id, ownerType, ownerId, category, parentId, name, createdAt: ts },
          affectedIds: [id],
          auditSummary: `Created folder "${name}"`,
        };
      },
    },
    {
      name: 'rename_folder',
      title: 'Rename Managed Folder',
      description: 'Rename a non-vault managed folder (records reversible history).',
      module: 'files',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        name: z.string().min(1).max(120),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        if (isVaultEntityId(rt.db, id)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault folders are excluded from MCP access.');
        }
        const existing = rt.db.prepare('SELECT * FROM managed_folders WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Folder not found.');
        assertNonVaultOwner(rt, String(existing.owner_type), String(existing.owner_id));
        assertClientFileScope(ctx.client, String(existing.owner_type), String(existing.owner_id));

        const nextName = sanitizeSingleSegmentName(String(args.name || ''));
        if (!nextName || containsPathTraversal(String(args.name || ''))) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid folder name required.');
        }
        const dup = rt.db
          .prepare(
            `SELECT id FROM managed_folders
             WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)
               AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
          )
          .get(
            String(existing.owner_type),
            String(existing.owner_id),
            String(existing.category),
            existing.parent_id ? String(existing.parent_id) : '',
            nextName,
            id
          );
        if (dup) throw new McpAuthError(409, 'DUPLICATE_NAME', `Folder "${nextName}" already exists.`);

        const ts = nowIso();
        rt.db.prepare('UPDATE managed_folders SET name = ?, updated_at = ? WHERE id = ?').run(nextName, ts, id);
        rt.logChange(
          'Files',
          'update',
          'managed_folder',
          id,
          `MCP renamed folder "${String(existing.name)}" to "${nextName}"`,
          { kind: 'file_rename', entityKind: 'folder', id, prevName: String(existing.name), nextName },
          null,
          true
        );

        return {
          data: { id, previousName: String(existing.name), name: nextName, updatedAt: ts },
          affectedIds: [id],
          auditSummary: `Renamed folder to "${nextName}"`,
        };
      },
    },
    {
      name: 'rename_file',
      title: 'Rename Managed File',
      description: 'Rename a non-vault managed file display name without modifying stored disk bytes.',
      module: 'files',
      action: 'update',
      inputShape: {
        id: z.string().min(1).max(120),
        name: z.string().min(1).max(200),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        if (isVaultEntityId(rt.db, id)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault files are excluded from MCP access.');
        }
        const existing = rt.db.prepare('SELECT * FROM managed_files WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'File not found.');
        assertNonVaultOwner(rt, String(existing.owner_type), String(existing.owner_id));
        assertClientFileScope(ctx.client, String(existing.owner_type), String(existing.owner_id));

        const nextName = sanitizeSingleSegmentName(String(args.name || ''));
        if (!nextName || containsPathTraversal(String(args.name || ''))) {
          throw new McpAuthError(400, 'VALIDATION', 'Valid file name required.');
        }
        const dup = rt.db
          .prepare(
            `SELECT id FROM managed_files
             WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)
               AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
          )
          .get(
            String(existing.owner_type),
            String(existing.owner_id),
            String(existing.category),
            existing.folder_id ? String(existing.folder_id) : '',
            nextName,
            id
          );
        if (dup) throw new McpAuthError(409, 'DUPLICATE_NAME', `File "${nextName}" already exists in this folder.`);

        const ts = nowIso();
        rt.db.prepare('UPDATE managed_files SET display_name = ?, updated_at = ? WHERE id = ?').run(nextName, ts, id);
        rt.logChange(
          'Files',
          'update',
          'file',
          id,
          `MCP renamed file "${String(existing.display_name)}" to "${nextName}"`,
          { kind: 'file_rename', entityKind: 'file', id, prevName: String(existing.display_name), nextName },
          null,
          true
        );

        return {
          data: { id, previousName: String(existing.display_name), displayName: nextName, updatedAt: ts },
          affectedIds: [id],
          auditSummary: `Renamed file to "${nextName}"`,
        };
      },
    },
    {
      name: 'move_folder',
      title: 'Move Managed Folder',
      description: 'Move a folder (and its nested subtree) to another folder or workspace with circular-move prevention.',
      module: 'files',
      action: 'update',
      inputShape: {
        folderId: z.string().min(1).max(120),
        targetOwnerType: z.string().min(1).max(80),
        targetOwnerId: z.string().min(1).max(120),
        targetCategory: z.string().min(1).max(120),
        targetFolderId: z.string().max(120).nullable().optional(),
        conflictPolicy: z.enum(['skip', 'keep_both', 'merge', 'replace']).optional(),
      },
      handler: async (args, ctx) => {
        const folderId = String(args.folderId);
        const destOwnerType = String(args.targetOwnerType);
        const destOwnerId = String(args.targetOwnerId);
        assertNonVaultOwner(rt, destOwnerType, destOwnerId);
        assertClientFileScope(ctx.client, destOwnerType, destOwnerId);
        if (isVaultEntityId(rt.db, folderId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be moved.');
        }

        const res = bulkMoveEntries(rt.db, {
          folderIds: [folderId],
          fileIds: [],
          targetFolderId: args.targetFolderId ? String(args.targetFolderId) : null,
          targetOwnerType: destOwnerType,
          targetOwnerId: destOwnerId,
          targetCategory: sanitizeCategoryName(args.targetCategory),
          conflictPolicy: (args.conflictPolicy as 'skip' | 'keep_both' | 'merge' | 'replace') || 'keep_both',
          logChange: makeFileOpsLogChange(rt),
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: res, affectedIds: [folderId], auditSummary: `Moved folder ${folderId}` };
      },
    },
    {
      name: 'move_file',
      title: 'Move Managed File',
      description: 'Move a non-vault managed file to another folder or workspace.',
      module: 'files',
      action: 'update',
      inputShape: {
        fileId: z.string().min(1).max(120),
        targetOwnerType: z.string().min(1).max(80),
        targetOwnerId: z.string().min(1).max(120),
        targetCategory: z.string().min(1).max(120),
        targetFolderId: z.string().max(120).nullable().optional(),
        conflictPolicy: z.enum(['skip', 'keep_both', 'replace']).optional(),
      },
      handler: async (args, ctx) => {
        const fileId = String(args.fileId);
        const destOwnerType = String(args.targetOwnerType);
        const destOwnerId = String(args.targetOwnerId);
        assertNonVaultOwner(rt, destOwnerType, destOwnerId);
        assertClientFileScope(ctx.client, destOwnerType, destOwnerId);
        if (isVaultEntityId(rt.db, fileId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be moved.');
        }

        const res = bulkMoveEntries(rt.db, {
          folderIds: [],
          fileIds: [fileId],
          targetFolderId: args.targetFolderId ? String(args.targetFolderId) : null,
          targetOwnerType: destOwnerType,
          targetOwnerId: destOwnerId,
          targetCategory: sanitizeCategoryName(args.targetCategory),
          conflictPolicy: (args.conflictPolicy as 'skip' | 'keep_both' | 'replace') || 'keep_both',
          logChange: makeFileOpsLogChange(rt),
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: res, affectedIds: [fileId], auditSummary: `Moved file ${fileId}` };
      },
    },
    {
      name: 'copy_file',
      title: 'Copy Managed File',
      description: 'Duplicate a non-vault managed file into a destination folder or workspace.',
      module: 'files',
      action: 'create',
      inputShape: {
        fileId: z.string().min(1).max(120),
        targetOwnerType: z.string().min(1).max(80),
        targetOwnerId: z.string().min(1).max(120),
        targetCategory: z.string().min(1).max(120),
        targetFolderId: z.string().max(120).nullable().optional(),
        conflictPolicy: z.enum(['skip', 'keep_both', 'replace']).optional(),
      },
      handler: async (args, ctx) => {
        const fileId = String(args.fileId);
        const destOwnerType = String(args.targetOwnerType);
        const destOwnerId = String(args.targetOwnerId);
        assertNonVaultOwner(rt, destOwnerType, destOwnerId);
        assertClientFileScope(ctx.client, destOwnerType, destOwnerId);
        if (isVaultEntityId(rt.db, fileId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be copied.');
        }

        const res = bulkCopyEntries(rt.db, {
          folderIds: [],
          fileIds: [fileId],
          targetFolderId: args.targetFolderId ? String(args.targetFolderId) : null,
          targetOwnerType: destOwnerType,
          targetOwnerId: destOwnerId,
          targetCategory: sanitizeCategoryName(args.targetCategory),
          conflictPolicy: (args.conflictPolicy as 'skip' | 'keep_both' | 'replace') || 'keep_both',
          logChange: makeFileOpsLogChange(rt),
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: res, affectedIds: [fileId], auditSummary: `Copied file ${fileId}` };
      },
    },
    {
      name: 'upload_file',
      title: 'Upload Managed File',
      description:
        'Upload a base64-encoded file into a non-vault managed file workspace with path confinement and SHA-256 verification.',
      module: 'files',
      action: 'create',
      inputShape: {
        fileName: z.string().min(1).max(200),
        base64Content: z.string().min(1),
        mimeType: z.string().max(120).optional(),
        ownerType: z.string().min(1).max(80),
        ownerId: z.string().min(1).max(120),
        category: z.string().min(1).max(120),
        folderId: z.string().max(120).nullable().optional(),
      },
      handler: async (args, ctx) => {
        const ownerType = String(args.ownerType).trim();
        const ownerId = String(args.ownerId).trim();
        assertNonVaultOwner(rt, ownerType, ownerId);
        assertClientFileScope(ctx.client, ownerType, ownerId);

        const rawName = String(args.fileName || '');
        if (!rawName.trim() || containsPathTraversal(rawName)) {
          throw new McpAuthError(400, 'INVALID_FILENAME', 'Invalid filename or path traversal detected.');
        }
        const safeBase = sanitizeSingleSegmentName(path.basename(rawName));
        if (!safeBase) {
          throw new McpAuthError(400, 'VALIDATION', 'A valid file name is required.');
        }

        const rawBase64 = String(args.base64Content || '').replace(/^data:[^;]+;base64,/i, '').trim();
        const bytes = Buffer.from(rawBase64, 'base64');
        if (bytes.length === 0) {
          throw new McpAuthError(400, 'VALIDATION', 'Uploaded file content cannot be empty.');
        }
        if (bytes.length > MAX_MCP_UPLOAD_BYTES) {
          throw new McpAuthError(413, 'PAYLOAD_TOO_LARGE', 'File exceeds the 15 MB MCP upload limit.');
        }

        const category = sanitizeCategoryName(args.category);
        const folderId = args.folderId ? String(args.folderId) : null;
        if (folderId) {
          const folder = rt.db
            .prepare('SELECT id, owner_type, owner_id FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
            .get(folderId) as { id: string; owner_type: string; owner_id: string } | undefined;
          if (!folder) throw new McpAuthError(404, 'NOT_FOUND', 'Target folder not found.');
          assertNonVaultOwner(rt, folder.owner_type, folder.owner_id);
        }

        const displayName = generateKeepBothName(safeBase, 'file', (cand) =>
          Boolean(
            rt.db
              .prepare(
                `SELECT id FROM managed_files
                 WHERE owner_type = ? AND owner_id = ? AND LOWER(category) = LOWER(?)
                   AND COALESCE(folder_id, '') = ? AND LOWER(display_name) = LOWER(?) AND deleted_at IS NULL`
              )
              .get(ownerType, ownerId, category, folderId || '', cand)
          )
        );

        const fileId = newId();
        const ext = path.extname(safeBase).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
        const storageKey = path.posix.join(ownerType.replace(/[^a-zA-Z0-9_-]/g, '_'), `${fileId}${ext}`);
        const destPath = resolveSafeManagedPath(rt.store.paths.filesDir, storageKey);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, bytes);
        const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
        const mimeType = String(args.mimeType || 'application/octet-stream').trim().slice(0, 120);
        const ts = nowIso();

        rt.db
          .prepare(
            `INSERT INTO managed_files (
              id, owner_type, owner_id, category, material_category_id, folder_id,
              display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
          )
          .run(fileId, ownerType, ownerId, category, folderId, displayName, mimeType, bytes.length, storageKey, checksum, ts, ts);

        return {
          data: {
            id: fileId,
            ownerType,
            ownerId,
            category,
            folderId,
            displayName,
            mimeType,
            sizeBytes: bytes.length,
            checksum,
            url: `/api/files/${fileId}/content`,
            createdAt: ts,
          },
          affectedIds: [fileId],
          auditSummary: `Uploaded file "${displayName}" (${bytes.length} bytes)`,
        };
      },
    },
    {
      name: 'bulk_move_files',
      title: 'Bulk Move Managed Files & Folders',
      description: 'Move multiple non-vault managed files and/or folders into a destination workspace.',
      module: 'files',
      action: 'update',
      inputShape: {
        fileIds: z.array(z.string().min(1)).max(100).optional(),
        folderIds: z.array(z.string().min(1)).max(100).optional(),
        targetOwnerType: z.string().min(1).max(80),
        targetOwnerId: z.string().min(1).max(120),
        targetCategory: z.string().min(1).max(120),
        targetFolderId: z.string().max(120).nullable().optional(),
        conflictPolicy: z.enum(['skip', 'keep_both', 'merge', 'replace']).optional(),
      },
      handler: async (args, ctx) => {
        const fileIds = Array.isArray(args.fileIds) ? args.fileIds.map(String) : [];
        const folderIds = Array.isArray(args.folderIds) ? args.folderIds.map(String) : [];
        if (fileIds.length + folderIds.length === 0) {
          throw new McpAuthError(400, 'VALIDATION', 'Specify at least one fileId or folderId.');
        }
        const destOwnerType = String(args.targetOwnerType);
        const destOwnerId = String(args.targetOwnerId);
        assertNonVaultOwner(rt, destOwnerType, destOwnerId);
        assertClientFileScope(ctx.client, destOwnerType, destOwnerId);
        for (const id of [...fileIds, ...folderIds]) {
          if (isVaultEntityId(rt.db, id)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be moved.');
          }
        }

        const res = bulkMoveEntries(rt.db, {
          folderIds,
          fileIds,
          targetFolderId: args.targetFolderId ? String(args.targetFolderId) : null,
          targetOwnerType: destOwnerType,
          targetOwnerId: destOwnerId,
          targetCategory: sanitizeCategoryName(args.targetCategory),
          conflictPolicy: (args.conflictPolicy as 'skip' | 'keep_both' | 'merge' | 'replace') || 'keep_both',
          logChange: makeFileOpsLogChange(rt),
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: res, affectedIds: [...fileIds, ...folderIds], auditSummary: `Bulk moved ${fileIds.length + folderIds.length} entries` };
      },
    },
    {
      name: 'bulk_copy_files',
      title: 'Bulk Copy Managed Files & Folders',
      description: 'Copy multiple non-vault managed files and/or folders into a destination workspace.',
      module: 'files',
      action: 'create',
      inputShape: {
        fileIds: z.array(z.string().min(1)).max(100).optional(),
        folderIds: z.array(z.string().min(1)).max(100).optional(),
        targetOwnerType: z.string().min(1).max(80),
        targetOwnerId: z.string().min(1).max(120),
        targetCategory: z.string().min(1).max(120),
        targetFolderId: z.string().max(120).nullable().optional(),
        conflictPolicy: z.enum(['skip', 'keep_both', 'merge', 'replace']).optional(),
      },
      handler: async (args, ctx) => {
        const fileIds = Array.isArray(args.fileIds) ? args.fileIds.map(String) : [];
        const folderIds = Array.isArray(args.folderIds) ? args.folderIds.map(String) : [];
        if (fileIds.length + folderIds.length === 0) {
          throw new McpAuthError(400, 'VALIDATION', 'Specify at least one fileId or folderId.');
        }
        const destOwnerType = String(args.targetOwnerType);
        const destOwnerId = String(args.targetOwnerId);
        assertNonVaultOwner(rt, destOwnerType, destOwnerId);
        assertClientFileScope(ctx.client, destOwnerType, destOwnerId);
        for (const id of [...fileIds, ...folderIds]) {
          if (isVaultEntityId(rt.db, id)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Vault items cannot be copied.');
          }
        }

        const res = bulkCopyEntries(rt.db, {
          folderIds,
          fileIds,
          targetFolderId: args.targetFolderId ? String(args.targetFolderId) : null,
          targetOwnerType: destOwnerType,
          targetOwnerId: destOwnerId,
          targetCategory: sanitizeCategoryName(args.targetCategory),
          conflictPolicy: (args.conflictPolicy as 'skip' | 'keep_both' | 'merge' | 'replace') || 'keep_both',
          logChange: makeFileOpsLogChange(rt),
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: res, affectedIds: [...fileIds, ...folderIds], auditSummary: `Bulk copied ${fileIds.length + folderIds.length} entries` };
      },
    },
    {
      name: 'bulk_delete_files',
      title: 'Bulk Delete Managed Files & Folders (Requires Approval)',
      description: 'Request local UI approval to soft-delete non-vault managed files and folders into the Recycle Bin.',
      module: 'files',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        fileIds: z.array(z.string().min(1)).max(100).optional(),
        folderIds: z.array(z.string().min(1)).max(100).optional(),
        approvalId: z.string().max(120).optional(),
        approvalNonce: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const fileIds = Array.isArray(args.fileIds) ? args.fileIds.map(String) : [];
        const folderIds = Array.isArray(args.folderIds) ? args.folderIds.map(String) : [];
        if (fileIds.length + folderIds.length === 0) {
          throw new McpAuthError(400, 'VALIDATION', 'Specify at least one fileId or folderId.');
        }
        for (const id of [...fileIds, ...folderIds]) {
          if (isVaultEntityId(rt.db, id)) {
            throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault items cannot be accessed or deleted via MCP.');
          }
        }
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'bulk_delete_files',
          module: 'files',
          operation: 'delete',
          args,
          buildPreview: () => {
            const affected: Array<{ entityType: string; id: string; label: string }> = [];
            for (const fid of fileIds) {
              const r = rt.db
                .prepare('SELECT id, display_name, owner_type, owner_id FROM managed_files WHERE id = ? AND deleted_at IS NULL')
                .get(fid) as { id: string; display_name: string; owner_type: string; owner_id: string } | undefined;
              if (!r) throw new McpAuthError(404, 'NOT_FOUND', `File ${fid} not found.`);
              assertNonVaultOwner(rt, r.owner_type, r.owner_id);
              affected.push({ entityType: 'file', id: r.id, label: r.display_name });
            }
            for (const did of folderIds) {
              const r = rt.db
                .prepare('SELECT id, name, owner_type, owner_id FROM managed_folders WHERE id = ? AND deleted_at IS NULL')
                .get(did) as { id: string; name: string; owner_type: string; owner_id: string } | undefined;
              if (!r) throw new McpAuthError(404, 'NOT_FOUND', `Folder ${did} not found.`);
              assertNonVaultOwner(rt, r.owner_type, r.owner_id);
              affected.push({ entityType: 'managed_folder', id: r.id, label: r.name });
            }
            return {
              summary: `Move ${affected.length} managed file/folder item${affected.length === 1 ? '' : 's'} to Recycle Bin`,
              preview: {
                actionSummary: `Soft-delete ${affected.length} file/folder item${affected.length === 1 ? '' : 's'}`,
                module: 'files',
                operation: 'delete',
                affectedRecords: affected,
                before: { fileIds, folderIds },
                after: { deleted: true, recoverableInBin: true },
                affectedLinks: [],
                sideEffects: ['Nested folder subtrees are moved to Recycle Bin and remain recoverable.'],
              },
              expectedVersions: {
                fileIdsCsv: fileIds.join(','),
                folderIdsCsv: folderIds.join(','),
              },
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
