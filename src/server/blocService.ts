import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { type BlocExportPrivacyOptions } from '../shared/blocExporters';
import { renderBlocThumbnailSvg } from '../shared/blocGraph';
import {
  BLOC_IMPORT_LIMITS,
  parseUntrustedBlocImport,
  type BlocImportParseResult,
} from '../shared/blocSchema';
import { BUILTIN_BLOC_TEMPLATES, getBuiltinBlocTemplate } from '../shared/blocTemplates';
import {
  createEmptyBlocDocument,
  normalizeBlocDocument,
  normalizeBlocGraphSettings,
  type BlocBlock,
  type BlocCamera2D,
  type BlocCamera3D,
  type BlocChartRecord,
  type BlocChartSummary,
  type BlocDocument,
  type BlocEdge,
  type BlocEmbeddedAsset,
  type BlocFolder,
  type BlocGraphSettings,
  type BlocGroup,
  type BlocSnapshotRecord,
  type BlocTemplateRecord,
  type BlocViewSettings,
} from '../shared/blocTypes';
import type { LinkableEntityType } from '../shared/types';
import { newId, nowIso, resolveSafeManagedPath, type StoragePaths } from './db';
import { createEntityLink, isVaultEntityId } from './integrationService';

// ---------------------------------------------------------------------------
// Helpers & Image Magic-Byte Verification
// ---------------------------------------------------------------------------

function parseTagsJson(raw: unknown): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 32);
  } catch {
    return [];
  }
}

function parseDocumentJson(raw: unknown): BlocDocument {
  if (!raw) return createEmptyBlocDocument();
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return normalizeBlocDocument(parsed);
  } catch {
    return createEmptyBlocDocument();
  }
}

function detectSafeRasterMime(buf: Buffer): { mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function mapFolderRow(r: Record<string, unknown>): BlocFolder {
  return {
    id: String(r.id),
    parentId: r.parent_id ? String(r.parent_id) : null,
    name: String(r.name || 'Folder'),
    color: r.color ? String(r.color) : null,
    sortOrder: Number(r.sort_order || 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

function mapChartSummaryRow(r: Record<string, unknown>): BlocChartSummary {
  return {
    id: String(r.id),
    folderId: r.folder_id ? String(r.folder_id) : null,
    title: String(r.title || 'Untitled Chart'),
    description: String(r.description || ''),
    tags: parseTagsJson(r.tags_json),
    favorite: Boolean(r.favorite),
    archived: Boolean(r.archived),
    blockCount: Number(r.block_count || 0),
    edgeCount: Number(r.edge_count || 0),
    thumbnailSvg: String(r.thumbnail_svg || ''),
    revision: Number(r.revision || 1),
    lastOpenedAt: r.last_opened_at ? String(r.last_opened_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

function mapChartFullRow(r: Record<string, unknown>): BlocChartRecord {
  const doc = parseDocumentJson(r.document_json);
  try {
    if (r.viewport_json && typeof r.viewport_json === 'string') {
      const vp = JSON.parse(r.viewport_json) as { camera2D?: Partial<BlocCamera2D>; camera3D?: Partial<BlocCamera3D> };
      if (
        vp.camera2D &&
        Number.isFinite(Number(vp.camera2D.x)) &&
        Number.isFinite(Number(vp.camera2D.y)) &&
        Number.isFinite(Number(vp.camera2D.zoom))
      ) {
        doc.camera2D = {
          x: Number(vp.camera2D.x),
          y: Number(vp.camera2D.y),
          zoom: Math.max(0.1, Math.min(4, Number(vp.camera2D.zoom))),
        };
      }
      if (
        vp.camera3D &&
        Array.isArray(vp.camera3D.position) &&
        vp.camera3D.position.length === 3 &&
        Array.isArray(vp.camera3D.target) &&
        vp.camera3D.target.length === 3
      ) {
        doc.camera3D = {
          position: [
            Number(vp.camera3D.position[0]),
            Number(vp.camera3D.position[1]),
            Number(vp.camera3D.position[2]),
          ],
          target: [Number(vp.camera3D.target[0]), Number(vp.camera3D.target[1]), Number(vp.camera3D.target[2])],
        };
      }
    }
  } catch {
    // Ignore malformed viewport cache
  }
  try {
    if (r.graph_prefs_json && typeof r.graph_prefs_json === 'string') {
      const gp = JSON.parse(r.graph_prefs_json) as {
        graphSettings?: unknown;
        viewSettings?: Partial<BlocViewSettings>;
      };
      if (gp.graphSettings) {
        doc.graphSettings = normalizeBlocGraphSettings(gp.graphSettings);
      }
      if (gp.viewSettings && typeof gp.viewSettings === 'object') {
        doc.viewSettings = { ...doc.viewSettings, ...gp.viewSettings };
      }
    }
  } catch {
    // Ignore malformed graph prefs cache
  }
  return {
    ...mapChartSummaryRow(r),
    document: doc,
  };
}

/**
 * Remaps every internal block, edge, group, and asset ID to brand-new unique IDs
 * so duplicated or imported charts never collide with existing records or share mutable IDs.
 */
export function remapDocumentIds(
  doc: BlocDocument,
  options?: { stripWorkspaceLinks?: boolean }
): { document: BlocDocument; blockIdMap: Map<string, string>; assetIdMap: Map<string, string> } {
  const normalized = normalizeBlocDocument(doc);
  const blockIdMap = new Map<string, string>();
  const edgeIdMap = new Map<string, string>();
  const groupIdMap = new Map<string, string>();
  const assetIdMap = new Map<string, string>();

  for (const g of normalized.groups) {
    groupIdMap.set(g.id, `grp-${newId()}`);
  }
  for (const a of normalized.assets) {
    assetIdMap.set(a.id, `ast-${newId()}`);
  }
  for (const b of normalized.blocks) {
    blockIdMap.set(b.id, `blk-${newId()}`);
  }

  const groups: BlocGroup[] = normalized.groups.map((g) => ({
    ...g,
    id: groupIdMap.get(g.id)!,
  }));

  const assets: BlocEmbeddedAsset[] = normalized.assets.map((a) => ({
    ...a,
    id: assetIdMap.get(a.id)!,
  }));

  const blocks: BlocBlock[] = normalized.blocks.map((b) => ({
    ...b,
    id: blockIdMap.get(b.id)!,
    groupId: b.groupId ? groupIdMap.get(b.groupId) || null : null,
    assetId: b.assetId ? assetIdMap.get(b.assetId) : undefined,
    subchartId: options?.stripWorkspaceLinks ? null : b.subchartId || null,
    position3D: b.position3D ? { ...b.position3D } : undefined,
    sumSigns: b.sumSigns ? { ...b.sumSigns } : undefined,
    tags: b.tags ? [...b.tags] : undefined,
  }));

  const edges: BlocEdge[] = normalized.edges
    .filter((e) => blockIdMap.has(e.source) && blockIdMap.has(e.target))
    .map((e) => {
      const nextEdgeId = `edg-${newId()}`;
      edgeIdMap.set(e.id, nextEdgeId);
      return {
        ...e,
        id: nextEdgeId,
        source: blockIdMap.get(e.source)!,
        target: blockIdMap.get(e.target)!,
        bendPoints: e.bendPoints ? e.bendPoints.map((pt) => ({ ...pt })) : undefined,
      };
    });

  const presentationOrder = normalized.presentationOrder
    .map((id) => blockIdMap.get(id))
    .filter((id): id is string => Boolean(id));

  const presentationPlans = (normalized.presentationPlans || []).map((plan) => {
    const remappedBranches: Record<string, string> = {};
    if (plan.branchChoices) {
      for (const [k, v] of Object.entries(plan.branchChoices)) {
        const nk = blockIdMap.get(k);
        const nv = blockIdMap.get(v);
        if (nk && nv) remappedBranches[nk] = nv;
      }
    }
    return {
      ...plan,
      startBlockId: plan.startBlockId ? blockIdMap.get(plan.startBlockId) || null : null,
      endBlockId: plan.endBlockId ? blockIdMap.get(plan.endBlockId) || null : null,
      compareBlockIds: plan.compareBlockIds
        ? plan.compareBlockIds.map((id) => blockIdMap.get(id)).filter((id): id is string => Boolean(id))
        : undefined,
      ...(Object.keys(remappedBranches).length > 0 ? { branchChoices: remappedBranches } : {}),
      steps: plan.steps
        .map((s) => {
          const targetId = s.kind === 'edge' ? edgeIdMap.get(s.targetId) : blockIdMap.get(s.targetId);
          if (!targetId) return null;
          return {
            ...s,
            targetId,
            ...(options?.stripWorkspaceLinks ? { speakerNotes: undefined } : {}),
          };
        })
        .filter((s): s is NonNullable<typeof s> => Boolean(s)),
    };
  });

  return {
    document: {
      ...normalized,
      blocks,
      edges,
      groups,
      assets,
      presentationOrder,
      presentationPlans,
    },
    blockIdMap,
    assetIdMap,
  };
}

// ---------------------------------------------------------------------------
// Folders CRUD
// ---------------------------------------------------------------------------

export function listBlocFolders(db: DatabaseSync): BlocFolder[] {
  const rows = db
    .prepare('SELECT * FROM bloc_folders WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapFolderRow);
}

export function createBlocFolder(
  db: DatabaseSync,
  opts: { name: string; parentId?: string | null }
): { ok: true; folder: BlocFolder } | { ok: false; status: number; error: string; message: string } {
  const name = String(opts.name || '').trim();
  if (!name) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Folder name is required.' };
  }
  const parentId = opts.parentId ? String(opts.parentId).trim() : null;
  if (parentId) {
    const parent = db
      .prepare('SELECT id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL')
      .get(parentId);
    if (!parent) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Parent folder not found.' };
    }
  }
  const id = `bfld-${newId()}`;
  const ts = nowIso();
  const maxOrder = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM bloc_folders WHERE deleted_at IS NULL')
    .get() as { m: number };
  db.prepare(
    `INSERT INTO bloc_folders (id, parent_id, name, sort_order, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, parentId, name.slice(0, 120), Number(maxOrder.m || 0) + 1, ts, ts);
  const row = db.prepare('SELECT * FROM bloc_folders WHERE id = ?').get(id) as Record<string, unknown>;
  return { ok: true, folder: mapFolderRow(row) };
}

export function updateBlocFolder(
  db: DatabaseSync,
  id: string,
  patch: { name?: string; parentId?: string | null; sortOrder?: number }
): { ok: true; folder: BlocFolder } | { ok: false; status: number; error: string; message: string } {
  const existing = db
    .prepare('SELECT * FROM bloc_folders WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Folder not found.' };
  }

  let nextParentId = patch.parentId !== undefined ? patch.parentId : (existing.parent_id ? String(existing.parent_id) : null);
  if (nextParentId) {
    if (nextParentId === id) {
      return { ok: false, status: 400, error: 'CIRCULAR_MOVE', message: 'Cannot move a folder inside itself.' };
    }
    // Check ancestor cycle
    let cur: string | null = nextParentId;
    const seen = new Set<string>([id]);
    while (cur) {
      if (seen.has(cur)) {
        return { ok: false, status: 400, error: 'CIRCULAR_MOVE', message: 'Cannot move a folder inside its own descendant.' };
      }
      seen.add(cur);
      const p = db
        .prepare('SELECT parent_id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL')
        .get(cur) as { parent_id: string | null } | undefined;
      cur = p?.parent_id || null;
    }
  } else {
    nextParentId = null;
  }

  const nextName = patch.name !== undefined ? String(patch.name).trim().slice(0, 120) : String(existing.name);
  if (!nextName) {
    return { ok: false, status: 400, error: 'VALIDATION', message: 'Folder name cannot be empty.' };
  }
  const nextSort = patch.sortOrder !== undefined ? Number(patch.sortOrder) : Number(existing.sort_order || 0);
  const ts = nowIso();
  db.prepare('UPDATE bloc_folders SET name = ?, parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?').run(
    nextName,
    nextParentId,
    nextSort,
    ts,
    id
  );
  const updated = db.prepare('SELECT * FROM bloc_folders WHERE id = ?').get(id) as Record<string, unknown>;
  return { ok: true, folder: mapFolderRow(updated) };
}

export function softDeleteBlocFolder(
  db: DatabaseSync,
  id: string
): { ok: true; deletedFolders: number; movedChartsToRoot: number } | { ok: false; status: number; error: string; message: string } {
  const existing = db
    .prepare('SELECT id, name FROM bloc_folders WHERE id = ? AND deleted_at IS NULL')
    .get(id) as { id: string; name: string } | undefined;
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Folder not found.' };
  }

  // Collect folder subtree
  const folderIds: string[] = [];
  const queue = [id];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    folderIds.push(cur);
    const children = db
      .prepare('SELECT id FROM bloc_folders WHERE parent_id = ? AND deleted_at IS NULL')
      .all(cur) as Array<{ id: string }>;
    for (const c of children) queue.push(c.id);
  }

  const ts = nowIso();
  let movedChartsToRoot = 0;
  db.exec('BEGIN;');
  try {
    for (const fid of folderIds) {
      const moved = db
        .prepare('UPDATE bloc_charts SET folder_id = NULL, updated_at = ? WHERE folder_id = ? AND deleted_at IS NULL')
        .run(ts, fid);
      movedChartsToRoot += Number(moved.changes || 0);
      db.prepare('UPDATE bloc_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, fid);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { ok: true, deletedFolders: folderIds.length, movedChartsToRoot };
}

// ---------------------------------------------------------------------------
// Charts CRUD
// ---------------------------------------------------------------------------

export interface ListBlocChartsOptions {
  folderId?: string | null;
  search?: string;
  archived?: 'active' | 'archived' | 'all';
  favoritesOnly?: boolean;
  includeDeleted?: boolean;
  sort?: 'updated_desc' | 'updated_asc' | 'title_asc' | 'title_desc' | 'created_desc';
}

export function listBlocCharts(db: DatabaseSync, opts: ListBlocChartsOptions = {}): BlocChartSummary[] {
  const where: string[] = [];
  const params: unknown[] = [];

  if (opts.includeDeleted) {
    where.push('deleted_at IS NOT NULL');
  } else {
    where.push('deleted_at IS NULL');
  }

  if (opts.folderId !== undefined) {
    if (opts.folderId === null || opts.folderId === '__root__') {
      where.push('folder_id IS NULL');
    } else if (opts.folderId !== '__all__') {
      where.push('folder_id = ?');
      params.push(opts.folderId);
    }
  }

  if (opts.archived === 'archived') {
    where.push('archived = 1');
  } else if (opts.archived !== 'all' && !opts.includeDeleted) {
    where.push('archived = 0');
  }

  if (opts.favoritesOnly) {
    where.push('favorite = 1');
  }

  if (opts.search && opts.search.trim()) {
    const q = `%${opts.search.trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)');
    params.push(q, q, q);
  }

  let orderBy = 'favorite DESC, updated_at DESC';
  switch (opts.sort) {
    case 'updated_asc':
      orderBy = 'updated_at ASC';
      break;
    case 'title_asc':
      orderBy = 'LOWER(title) ASC';
      break;
    case 'title_desc':
      orderBy = 'LOWER(title) DESC';
      break;
    case 'created_desc':
      orderBy = 'created_at DESC';
      break;
    case 'updated_desc':
    default:
      orderBy = 'favorite DESC, updated_at DESC';
      break;
  }

  const sql = `
    SELECT id, folder_id, title, description, tags_json, favorite, archived,
           block_count, edge_count, thumbnail_svg, revision, created_at, updated_at, deleted_at
    FROM bloc_charts
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
  `;
  const rows = (db.prepare(sql).all as (...args: unknown[]) => Array<Record<string, unknown>>)(...params);
  return rows.map(mapChartSummaryRow);
}

export function getBlocChart(db: DatabaseSync, id: string, includeDeleted = false): BlocChartRecord | null {
  const sql = includeDeleted
    ? 'SELECT * FROM bloc_charts WHERE id = ?'
    : 'SELECT * FROM bloc_charts WHERE id = ? AND deleted_at IS NULL';
  const row = db.prepare(sql).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapChartFullRow(row);
}

export interface CreateBlocChartInput {
  title?: string;
  description?: string;
  folderId?: string | null;
  tags?: string[];
  templateId?: string | null;
  document?: BlocDocument | null;
  parentLink?: {
    entityType: LinkableEntityType;
    entityId: string;
    relation?: string;
  } | null;
}

export function createBlocChart(
  db: DatabaseSync,
  input: CreateBlocChartInput = {}
): { ok: true; chart: BlocChartRecord } | { ok: false; status: number; error: string; message: string } {
  // Enforce Safe Notes vault isolation on parentLink
  if (input.parentLink) {
    if (isVaultEntityId(db, input.parentLink.entityId)) {
      return {
        ok: false,
        status: 403,
        error: 'VAULT_ISOLATION',
        message: 'Safe Notes vault items cannot be linked to Bloc charts.',
      };
    }
  }

  const folderId = input.folderId ? String(input.folderId).trim() : null;
  if (folderId) {
    const f = db.prepare('SELECT id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL').get(folderId);
    if (!f) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Destination folder not found.' };
    }
  }

  let baseDoc: BlocDocument = createEmptyBlocDocument();
  let defaultTitle = 'Untitled Chart';
  let defaultDescription = '';

  if (input.document) {
    baseDoc = remapDocumentIds(input.document).document;
  } else if (input.templateId) {
    const builtin = getBuiltinBlocTemplate(input.templateId);
    if (builtin) {
      baseDoc = remapDocumentIds(builtin.document, { stripWorkspaceLinks: true }).document;
      defaultTitle = builtin.name;
      defaultDescription = builtin.description;
    } else {
      const userTpl = db
        .prepare('SELECT name, description, document_json FROM bloc_templates WHERE id = ? AND deleted_at IS NULL')
        .get(input.templateId) as { name: string; description: string; document_json: string } | undefined;
      if (!userTpl) {
        return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Template not found.' };
      }
      baseDoc = remapDocumentIds(parseDocumentJson(userTpl.document_json), { stripWorkspaceLinks: true }).document;
      defaultTitle = userTpl.name;
      defaultDescription = userTpl.description || '';
    }
  }

  const title = (input.title !== undefined && String(input.title).trim()) ? String(input.title).trim().slice(0, 180) : defaultTitle;
  const description = input.description !== undefined ? String(input.description).slice(0, 4000) : defaultDescription;
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 32)
    : [];

  const chartId = `bcht-${newId()}`;
  const ts = nowIso();
  const thumbnailSvg = renderBlocThumbnailSvg(baseDoc);

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO bloc_charts (
        id, folder_id, title, description, tags_json, favorite, archived,
        document_json, thumbnail_svg, block_count, edge_count, revision,
        created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, 1, ?, ?, NULL)`
    ).run(
      chartId,
      folderId,
      title,
      description,
      JSON.stringify(tags),
      JSON.stringify(baseDoc),
      thumbnailSvg,
      baseDoc.blocks.length,
      baseDoc.edges.length,
      ts,
      ts
    );

    if (input.parentLink) {
      const linkRes = createEntityLink(db, {
        sourceType: input.parentLink.entityType,
        sourceId: input.parentLink.entityId,
        targetType: 'bloc_chart',
        targetId: chartId,
        relation: input.parentLink.relation || 'diagram',
      });
      if (!linkRes.ok) {
        db.exec('ROLLBACK;');
        return linkRes;
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = getBlocChart(db, chartId)!;
  return { ok: true, chart: created };
}

export interface UpdateBlocChartInput {
  title?: string;
  description?: string;
  folderId?: string | null;
  tags?: string[];
  favorite?: boolean;
  archived?: boolean;
  document?: BlocDocument;
  expectedRevision?: number;
}

export function updateBlocChart(
  db: DatabaseSync,
  id: string,
  patch: UpdateBlocChartInput
):
  | { ok: true; chart: BlocChartRecord }
  | { ok: false; status: number; error: string; message: string; currentChart?: BlocChartRecord } {
  const existing = db
    .prepare('SELECT * FROM bloc_charts WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }

  const currentRevision = Number(existing.revision || 1);
  if (
    patch.expectedRevision !== undefined &&
    Number.isFinite(patch.expectedRevision) &&
    Number(patch.expectedRevision) !== currentRevision
  ) {
    return {
      ok: false,
      status: 409,
      error: 'REVISION_CONFLICT',
      message: 'This chart was updated in another view. Reload the latest version before saving.',
      currentChart: mapChartFullRow(existing),
    };
  }

  let nextFolderId =
    patch.folderId !== undefined ? (patch.folderId ? String(patch.folderId).trim() : null) : (existing.folder_id ? String(existing.folder_id) : null);
  if (nextFolderId) {
    const f = db.prepare('SELECT id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL').get(nextFolderId);
    if (!f) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Destination folder not found.' };
    }
  } else {
    nextFolderId = null;
  }

  const nextTitle =
    patch.title !== undefined ? String(patch.title).trim().slice(0, 180) || 'Untitled Chart' : String(existing.title);
  const nextDescription =
    patch.description !== undefined ? String(patch.description).slice(0, 4000) : String(existing.description || '');
  const nextTags =
    patch.tags !== undefined
      ? patch.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 32)
      : parseTagsJson(existing.tags_json);
  const nextFavorite = patch.favorite !== undefined ? (patch.favorite ? 1 : 0) : Number(existing.favorite || 0);
  const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : Number(existing.archived || 0);

  const nextDoc =
    patch.document !== undefined ? normalizeBlocDocument(patch.document) : parseDocumentJson(existing.document_json);
  const nextThumb =
    patch.document !== undefined
      ? renderBlocThumbnailSvg(nextDoc)
      : String(existing.thumbnail_svg || renderBlocThumbnailSvg(nextDoc));
  const nextRevision = currentRevision + 1;
  const ts = nowIso();

  db.prepare(
    `UPDATE bloc_charts
     SET folder_id = ?, title = ?, description = ?, tags_json = ?,
         favorite = ?, archived = ?, document_json = ?, thumbnail_svg = ?,
         block_count = ?, edge_count = ?, revision = ?, updated_at = ?,
         viewport_json = COALESCE(?, viewport_json),
         graph_prefs_json = COALESCE(?, graph_prefs_json)
     WHERE id = ? AND deleted_at IS NULL`
  ).run(
    nextFolderId,
    nextTitle,
    nextDescription,
    JSON.stringify(nextTags),
    nextFavorite,
    nextArchived,
    JSON.stringify(nextDoc),
    nextThumb,
    nextDoc.blocks.length,
    nextDoc.edges.length,
    nextRevision,
    ts,
    patch.document
      ? JSON.stringify({ camera2D: nextDoc.camera2D, camera3D: nextDoc.camera3D })
      : null,
    patch.document
      ? JSON.stringify({ viewSettings: nextDoc.viewSettings, graphSettings: nextDoc.graphSettings })
      : null,
    id
  );

  const updated = getBlocChart(db, id)!;
  return { ok: true, chart: updated };
}

/**
 * Persists viewport (2D pan/zoom, 3D camera) and/or per-chart graph preferences
 * cleanly without incrementing chart revision or polluting undo history.
 */
export function updateBlocChartViewport(
  db: DatabaseSync,
  id: string,
  patch: {
    camera2D?: Partial<BlocCamera2D>;
    camera3D?: Partial<BlocCamera3D>;
    graphSettings?: Partial<BlocGraphSettings>;
    viewSettings?: Partial<BlocViewSettings>;
  }
): { ok: true; revision: number } | { ok: false; status: number; error: string; message: string } {
  const existing = db
    .prepare('SELECT id, revision, viewport_json, graph_prefs_json FROM bloc_charts WHERE id = ? AND deleted_at IS NULL')
    .get(id) as { id: string; revision: number; viewport_json: string | null; graph_prefs_json: string | null } | undefined;
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }

  let nextViewportJson = existing.viewport_json;
  if (patch.camera2D || patch.camera3D) {
    let curVp: Record<string, unknown> = {};
    try {
      if (existing.viewport_json) curVp = JSON.parse(existing.viewport_json) as Record<string, unknown>;
    } catch {
      curVp = {};
    }
    if (patch.camera2D) curVp.camera2D = patch.camera2D;
    if (patch.camera3D) curVp.camera3D = patch.camera3D;
    nextViewportJson = JSON.stringify(curVp);
  }

  let nextGraphPrefsJson = existing.graph_prefs_json;
  if (patch.graphSettings || patch.viewSettings) {
    let curGp: Record<string, unknown> = {};
    try {
      if (existing.graph_prefs_json) curGp = JSON.parse(existing.graph_prefs_json) as Record<string, unknown>;
    } catch {
      curGp = {};
    }
    if (patch.graphSettings) {
      curGp.graphSettings = normalizeBlocGraphSettings({
        ...(curGp.graphSettings && typeof curGp.graphSettings === 'object' ? curGp.graphSettings : {}),
        ...patch.graphSettings,
      });
    }
    if (patch.viewSettings) {
      curGp.viewSettings = {
        ...(curGp.viewSettings && typeof curGp.viewSettings === 'object' ? curGp.viewSettings : {}),
        ...patch.viewSettings,
      };
    }
    nextGraphPrefsJson = JSON.stringify(curGp);
  }

  db.prepare('UPDATE bloc_charts SET viewport_json = ?, graph_prefs_json = ? WHERE id = ?').run(
    nextViewportJson,
    nextGraphPrefsJson,
    id
  );
  return { ok: true, revision: Number(existing.revision || 1) };
}

export function getBlocGraphDefaultPreferences(db: DatabaseSync): BlocGraphSettings {
  try {
    const row = db
      .prepare("SELECT value_json FROM preferences WHERE key = 'bloc_graph_defaults'")
      .get() as { value_json?: string } | undefined;
    if (row?.value_json) {
      return normalizeBlocGraphSettings(JSON.parse(row.value_json));
    }
  } catch {
    // Fallback to defaults
  }
  return normalizeBlocGraphSettings(undefined);
}

export function updateBlocGraphDefaultPreferences(
  db: DatabaseSync,
  patch: Partial<BlocGraphSettings>
): BlocGraphSettings {
  const current = getBlocGraphDefaultPreferences(db);
  const merged = normalizeBlocGraphSettings({
    ...current,
    ...patch,
    forceParams: {
      ...current.forceParams,
      ...(patch.forceParams || {}),
    },
  });
  db.prepare(
    `INSERT INTO preferences (key, value_json, updated_at) VALUES ('bloc_graph_defaults', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(JSON.stringify(merged), nowIso());
  return merged;
}

export function duplicateBlocChart(
  db: DatabaseSync,
  id: string,
  opts?: { title?: string; folderId?: string | null }
): { ok: true; chart: BlocChartRecord } | { ok: false; status: number; error: string; message: string } {
  const source = getBlocChart(db, id);
  if (!source) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }
  const remapped = remapDocumentIds(source.document).document;
  const nextTitle = opts?.title?.trim() || `${source.title} (Copy)`;
  return createBlocChart(db, {
    title: nextTitle,
    description: source.description,
    folderId: opts?.folderId !== undefined ? opts.folderId : source.folderId,
    tags: [...source.tags],
    document: remapped,
  });
}

export function softDeleteBlocChart(
  db: DatabaseSync,
  id: string
): { ok: true; deleted: true } | { ok: false; status: number; error: string; message: string } {
  const existing = db
    .prepare('SELECT id FROM bloc_charts WHERE id = ? AND deleted_at IS NULL')
    .get(id);
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }
  const ts = nowIso();
  db.prepare('UPDATE bloc_charts SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
  return { ok: true, deleted: true };
}

export function restoreBlocChart(
  db: DatabaseSync,
  id: string
): { ok: true; chart: BlocChartRecord } | { ok: false; status: number; error: string; message: string } {
  const existing = db
    .prepare('SELECT id, folder_id FROM bloc_charts WHERE id = ? AND deleted_at IS NOT NULL')
    .get(id) as { id: string; folder_id: string | null } | undefined;
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Deleted chart not found.' };
  }
  let targetFolderId = existing.folder_id;
  if (targetFolderId) {
    const folder = db
      .prepare('SELECT id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL')
      .get(targetFolderId);
    if (!folder) targetFolderId = null;
  }
  const ts = nowIso();
  db.prepare('UPDATE bloc_charts SET deleted_at = NULL, folder_id = ?, updated_at = ? WHERE id = ?').run(
    targetFolderId,
    ts,
    id
  );
  return { ok: true, chart: getBlocChart(db, id)! };
}

export function permanentDeleteBlocChart(
  db: DatabaseSync,
  id: string
): { ok: true; deleted: true } | { ok: false; status: number; error: string; message: string } {
  const existing = db.prepare('SELECT id FROM bloc_charts WHERE id = ?').get(id);
  if (!existing) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }
  db.exec('BEGIN;');
  try {
    db.prepare('DELETE FROM bloc_snapshots WHERE chart_id = ?').run(id);
    db.prepare(
      `DELETE FROM entity_links
       WHERE (source_type = 'bloc_chart' AND source_id = ?)
          OR (target_type = 'bloc_chart' AND target_id = ?)
          OR (source_type = 'bloc_block' AND source_id LIKE ?)
          OR (target_type = 'bloc_block' AND target_id LIKE ?)`
    ).run(id, id, `${id}::%`, `${id}::%`);
    db.prepare('DELETE FROM bloc_charts WHERE id = ?').run(id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { ok: true, deleted: true };
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export function listBlocSnapshots(db: DatabaseSync, chartId: string): BlocSnapshotRecord[] {
  const rows = db
    .prepare('SELECT * FROM bloc_snapshots WHERE chart_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(chartId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    chartId: String(r.chart_id),
    label: String(r.label || 'Snapshot'),
    blockCount: Number(r.block_count || 0),
    edgeCount: Number(r.edge_count || 0),
    createdAt: String(r.created_at),
  }));
}

export function createBlocSnapshot(
  db: DatabaseSync,
  chartId: string,
  label?: string
): { ok: true; snapshot: BlocSnapshotRecord } | { ok: false; status: number; error: string; message: string } {
  const chart = getBlocChart(db, chartId);
  if (!chart) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }
  const snapId = `bsnp-${newId()}`;
  const ts = nowIso();
  const cleanLabel = (label || '').trim().slice(0, 120) || `Snapshot (${new Date().toLocaleTimeString()})`;
  db.prepare(
    `INSERT INTO bloc_snapshots (id, chart_id, label, document_json, block_count, edge_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    snapId,
    chartId,
    cleanLabel,
    JSON.stringify(chart.document),
    chart.document.blocks.length,
    chart.document.edges.length,
    ts
  );
  return {
    ok: true,
    snapshot: {
      id: snapId,
      chartId,
      label: cleanLabel,
      blockCount: chart.document.blocks.length,
      edgeCount: chart.document.edges.length,
      createdAt: ts,
    },
  };
}

export function restoreBlocSnapshotAsCopy(
  db: DatabaseSync,
  chartId: string,
  snapshotId: string
): { ok: true; chart: BlocChartRecord } | { ok: false; status: number; error: string; message: string } {
  const chart = getBlocChart(db, chartId, true);
  const snap = db
    .prepare('SELECT * FROM bloc_snapshots WHERE id = ? AND chart_id = ?')
    .get(snapshotId, chartId) as Record<string, unknown> | undefined;
  if (!snap) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Snapshot not found.' };
  }
  const snapDoc = remapDocumentIds(parseDocumentJson(snap.document_json)).document;
  const baseTitle = chart?.title || 'Restored Chart';
  return createBlocChart(db, {
    title: `${baseTitle} — ${String(snap.label || 'Snapshot')}`,
    description: chart?.description || '',
    folderId: chart?.deletedAt ? null : chart?.folderId || null,
    tags: chart?.tags || [],
    document: snapDoc,
  });
}

// ---------------------------------------------------------------------------
// Templates (Built-in + User-Saved)
// ---------------------------------------------------------------------------

export function listBlocTemplates(db: DatabaseSync): BlocTemplateRecord[] {
  const rows = db
    .prepare('SELECT * FROM bloc_templates WHERE deleted_at IS NULL ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  const custom: BlocTemplateRecord[] = rows.map((r) => ({
    id: String(r.id),
    name: String(r.name || 'Custom Template'),
    category: String(r.category || 'Custom'),
    description: String(r.description || ''),
    isBuiltin: false,
    document: parseDocumentJson(r.document_json),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  }));
  return [...BUILTIN_BLOC_TEMPLATES, ...custom];
}

export function saveChartAsBlocTemplate(
  db: DatabaseSync,
  chartId: string,
  opts: { name?: string; category?: string; description?: string }
): { ok: true; template: BlocTemplateRecord } | { ok: false; status: number; error: string; message: string } {
  const chart = getBlocChart(db, chartId);
  if (!chart) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Chart not found.' };
  }
  const cleanDoc = remapDocumentIds(chart.document, { stripWorkspaceLinks: true }).document;
  const id = `btpl-${newId()}`;
  const ts = nowIso();
  const name = (opts.name || chart.title).trim().slice(0, 120) || 'Custom Template';
  const category = (opts.category || 'Custom').trim().slice(0, 60) || 'Custom';
  const description = (opts.description ?? chart.description).trim().slice(0, 400);

  db.prepare(
    `INSERT INTO bloc_templates (id, name, category, description, document_json, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, name, category, description, JSON.stringify(cleanDoc), ts, ts);

  return {
    ok: true,
    template: {
      id,
      name,
      category,
      description,
      isBuiltin: false,
      document: cleanDoc,
      createdAt: ts,
      updatedAt: ts,
    },
  };
}

export function deleteBlocTemplate(
  db: DatabaseSync,
  id: string
): { ok: true; deleted: true } | { ok: false; status: number; error: string; message: string } {
  if (getBuiltinBlocTemplate(id)) {
    return { ok: false, status: 400, error: 'BUILTIN_IMMUTABLE', message: 'Built-in templates cannot be deleted.' };
  }
  const res = db
    .prepare('UPDATE bloc_templates SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(nowIso(), nowIso(), id);
  if (!res.changes) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Template not found.' };
  }
  return { ok: true, deleted: true };
}

// ---------------------------------------------------------------------------
// Safe Non-Executing Import Preview & Transactional Commit
// ---------------------------------------------------------------------------

export function previewBlocImport(input: {
  rawText: string;
  filename?: string;
  allowRepairInvalidEdges?: boolean;
}): BlocImportParseResult {
  return parseUntrustedBlocImport(input.rawText, {
    repairInvalidEdges: Boolean(input.allowRepairInvalidEdges),
  });
}

export interface CommitBlocImportInput {
  rawText: string;
  filename?: string;
  titleOverride?: string;
  folderId?: string | null;
  tags?: string[];
  allowRepairInvalidEdges?: boolean;
  parentLink?: {
    entityType: LinkableEntityType;
    entityId: string;
    relation?: string;
  } | null;
}

const MAX_TOTAL_ASSETS_BYTES = 24 * 1024 * 1024;

export function commitBlocImport(
  db: DatabaseSync,
  paths: StoragePaths,
  input: CommitBlocImportInput
):
  | { ok: true; chart: BlocChartRecord; warnings: string[]; importedAssets: number }
  | { ok: false; status: number; error: string; message: string; parseResult?: BlocImportParseResult } {
  if (input.parentLink && isVaultEntityId(db, input.parentLink.entityId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes vault items cannot be linked to Bloc charts.',
    };
  }

  const parsed = parseUntrustedBlocImport(input.rawText, {
    repairInvalidEdges: Boolean(input.allowRepairInvalidEdges),
  });

  if (!parsed.ok || !parsed.document) {
    const firstErr =
      parsed.errors[0]?.message ||
      parsed.unsupportedReason ||
      'Import could not be validated as a Bloc chart.';
    return {
      ok: false,
      status: 400,
      error: parsed.isUnsupportedHtml ? 'UNSUPPORTED_HTML' : 'INVALID_BLOC_IMPORT',
      message: firstErr,
      parseResult: parsed,
    };
  }

  const folderId = input.folderId ? String(input.folderId).trim() : null;
  if (folderId) {
    const f = db.prepare('SELECT id FROM bloc_folders WHERE id = ? AND deleted_at IS NULL').get(folderId);
    if (!f) {
      return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Destination folder not found.' };
    }
  }

  // Remap all internal IDs fresh
  const { document: remappedDoc } = remapDocumentIds(parsed.document, { stripWorkspaceLinks: true });
  const chartId = `bcht-${newId()}`;
  const ts = nowIso();
  const title = (input.titleOverride?.trim() || parsed.title || 'Imported Chart').slice(0, 180);
  const description = (parsed.description || '').slice(0, 4000);
  const tags = Array.isArray(input.tags) && input.tags.length > 0 ? input.tags : parsed.tags;

  // Validate and stage any embedded base64 raster assets BEFORE DB commit, tracking files for rollback
  const writtenFiles: string[] = [];
  const managedFileInserts: Array<{
    fileId: string;
    displayName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    checksum: string;
  }> = [];

  let totalAssetBytes = 0;
  try {
    for (const asset of remappedDoc.assets) {
      if (!asset.dataUrl) continue;
      const b64Clean = asset.dataUrl.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      const buf = Buffer.from(b64Clean, 'base64');
      if (buf.length === 0) {
        asset.dataUrl = undefined;
        continue;
      }
      if (buf.length > BLOC_IMPORT_LIMITS.maxAssetBytes) {
        throw new Error(
          `Embedded image "${asset.alt || asset.id}" exceeds the ${Math.round(
            BLOC_IMPORT_LIMITS.maxAssetBytes / (1024 * 1024)
          )} MB per-image limit.`
        );
      }
      totalAssetBytes += buf.length;
      if (totalAssetBytes > MAX_TOTAL_ASSETS_BYTES) {
        throw new Error(
          `Total embedded images exceed the ${Math.round(MAX_TOTAL_ASSETS_BYTES / (1024 * 1024))} MB limit.`
        );
      }
      const detected = detectSafeRasterMime(buf);
      if (!detected) {
        throw new Error(
          `Embedded asset "${asset.alt || asset.id}" is not a valid PNG, JPEG, or WebP raster image.`
        );
      }

      const fileId = newId();
      const rawName = asset.alt || asset.id || 'image';
      const safeStem =
        path
          .basename(rawName, path.extname(rawName))
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 60) || 'image';
      const displayName = `${safeStem}${detected.ext}`;
      const storageKey = path.posix.join('bloc-assets', chartId, `${fileId}${detected.ext}`);
      const destPath = resolveSafeManagedPath(paths.filesDir, storageKey);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, buf);
      writtenFiles.push(destPath);

      const checksum = crypto.createHash('sha256').update(buf).digest('hex');
      managedFileInserts.push({
        fileId,
        displayName,
        mimeType: detected.mime,
        sizeBytes: buf.length,
        storageKey,
        checksum,
      });

      asset.fileId = fileId;
      asset.mimeType = detected.mime;
      asset.alt = asset.alt || displayName;
      asset.dataUrl = undefined; // Store durable managed_files reference instead of bloating JSON
    }
  } catch (err) {
    for (const fp of writtenFiles) {
      try {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        // ignore cleanup errors
      }
    }
    return {
      ok: false,
      status: 400,
      error: 'INVALID_ASSET',
      message: err instanceof Error ? err.message : 'Embedded image validation failed.',
    };
  }

  const thumbnailSvg = renderBlocThumbnailSvg(remappedDoc);

  db.exec('BEGIN;');
  try {
    for (const mf of managedFileInserts) {
      db.prepare(
        `INSERT INTO managed_files (
          id, owner_type, owner_id, category, material_category_id, folder_id,
          display_name, mime_type, size_bytes, storage_key, checksum,
          favorite, tags_json, created_at, updated_at, deleted_at
        ) VALUES (?, 'bloc_chart', ?, 'Bloc Assets', NULL, NULL, ?, ?, ?, ?, ?, 0, '[]', ?, ?, NULL)`
      ).run(
        mf.fileId,
        chartId,
        mf.displayName,
        mf.mimeType,
        mf.sizeBytes,
        mf.storageKey,
        mf.checksum,
        ts,
        ts
      );
    }

    db.prepare(
      `INSERT INTO bloc_charts (
        id, folder_id, title, description, tags_json, favorite, archived,
        document_json, thumbnail_svg, block_count, edge_count, revision,
        created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, 1, ?, ?, NULL)`
    ).run(
      chartId,
      folderId,
      title,
      description,
      JSON.stringify(tags),
      JSON.stringify(remappedDoc),
      thumbnailSvg,
      remappedDoc.blocks.length,
      remappedDoc.edges.length,
      ts,
      ts
    );

    if (input.parentLink) {
      const linkRes = createEntityLink(db, {
        sourceType: input.parentLink.entityType,
        sourceId: input.parentLink.entityId,
        targetType: 'bloc_chart',
        targetId: chartId,
        relation: input.parentLink.relation || 'diagram',
      });
      if (!linkRes.ok) {
        throw new Error(linkRes.message);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    for (const fp of writtenFiles) {
      try {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        // ignore cleanup errors
      }
    }
    return {
      ok: false,
      status: 400,
      error: 'IMPORT_COMMIT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to commit imported chart.',
    };
  }

  return {
    ok: true,
    chart: getBlocChart(db, chartId)!,
    warnings: parsed.warnings,
    importedAssets: managedFileInserts.length,
  };
}

// ---------------------------------------------------------------------------
// Safe Uploaded HTML Detection (Never Executes or Modifies Original File)
// ---------------------------------------------------------------------------

export function detectBlocInManagedHtmlFile(
  db: DatabaseSync,
  paths: StoragePaths,
  fileId: string
):
  | {
      ok: true;
      detected: boolean;
      fileId: string;
      displayName: string;
      ownerType: string;
      ownerId: string;
      title?: string;
      blockCount?: number;
      edgeCount?: number;
      format?: string;
      warnings?: string[];
      parseResult: BlocImportParseResult;
    }
  | { ok: false; status: number; error: string; message: string } {
  if (isVaultEntityId(db, fileId)) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes vault files cannot be inspected for Bloc import.',
    };
  }
  const row = db
    .prepare(
      'SELECT id, owner_type, owner_id, display_name, mime_type, size_bytes, storage_key FROM managed_files WHERE id = ? AND deleted_at IS NULL'
    )
    .get(fileId) as
    | {
        id: string;
        owner_type: string;
        owner_id: string;
        display_name: string;
        mime_type: string;
        size_bytes: number;
        storage_key: string;
      }
    | undefined;
  if (!row) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'File not found.' };
  }
  if (
    String(row.owner_type || '').toLowerCase().includes('safe') ||
    String(row.owner_type || '').toLowerCase().includes('vault')
  ) {
    return {
      ok: false,
      status: 403,
      error: 'VAULT_ISOLATION',
      message: 'Safe Notes vault files cannot be inspected for Bloc import.',
    };
  }

  const ext = path.extname(row.display_name || '').toLowerCase();
  const isHtmlOrBloc =
    ext === '.html' ||
    ext === '.htm' ||
    row.display_name.toLowerCase().endsWith('.bloc.json') ||
    row.mime_type === 'text/html';

  if (!isHtmlOrBloc) {
    return {
      ok: true,
      detected: false,
      fileId: row.id,
      displayName: row.display_name,
      ownerType: row.owner_type,
      ownerId: row.owner_id,
      parseResult: {
        ok: false,
        sourceKind: 'unsupported_html',
        title: row.display_name,
        description: '',
        tags: [],
        document: null,
        blockCount: 0,
        edgeCount: 0,
        groupCount: 0,
        warnings: [],
        errors: [],
        isUnsupportedHtml: true,
      },
    };
  }

  const fullPath = resolveSafeManagedPath(paths.filesDir, row.storage_key);
  if (!fs.existsSync(fullPath)) {
    return { ok: false, status: 404, error: 'FILE_MISSING', message: 'Managed file missing on disk.' };
  }
  const stat = fs.statSync(fullPath);
  if (stat.size > BLOC_IMPORT_LIMITS.maxInputBytes) {
    return {
      ok: true,
      detected: false,
      fileId: row.id,
      displayName: row.display_name,
      ownerType: row.owner_type,
      ownerId: row.owner_id,
      parseResult: {
        ok: false,
        sourceKind: 'invalid',
        title: row.display_name,
        description: '',
        tags: [],
        document: null,
        blockCount: 0,
        edgeCount: 0,
        groupCount: 0,
        warnings: [],
        errors: [{ fieldPath: 'file', message: 'File exceeds maximum Bloc import size.' }],
      },
    };
  }

  const rawText = fs.readFileSync(fullPath, 'utf8');
  const parseResult = parseUntrustedBlocImport(rawText);

  const detected =
    (parseResult.ok || Boolean(parseResult.canRepairInvalidEdges)) &&
    (parseResult.sourceKind === 'procurator-bloc-html' ||
      parseResult.sourceKind === 'procurator-bloc-json' ||
      parseResult.sourceKind === 'mermaid-fallback' ||
      parseResult.sourceKind === 'structured-svg-fallback');

  return {
    ok: true,
    detected,
    fileId: row.id,
    displayName: row.display_name,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    title: parseResult.title || row.display_name,
    blockCount: parseResult.blockCount,
    edgeCount: parseResult.edgeCount,
    format: parseResult.sourceKind,
    warnings: parseResult.warnings,
    parseResult,
  };
}

// ---------------------------------------------------------------------------
// Hydrate Document with Managed Image Data URLs for Offline Export
// ---------------------------------------------------------------------------

export function hydrateBlocDocumentForExport(
  db: DatabaseSync,
  paths: StoragePaths,
  chart: BlocChartRecord,
  privacy: BlocExportPrivacyOptions = {}
): BlocDocument {
  const docCopy = normalizeBlocDocument(JSON.parse(JSON.stringify(chart.document)));
  if (privacy.includeImages !== false) {
    for (const asset of docCopy.assets) {
      if (asset.fileId && !asset.dataUrl) {
        const mf = db
          .prepare('SELECT storage_key, mime_type FROM managed_files WHERE id = ? AND deleted_at IS NULL')
          .get(asset.fileId) as { storage_key: string; mime_type: string } | undefined;
        if (mf?.storage_key) {
          try {
            const fullPath = resolveSafeManagedPath(paths.filesDir, mf.storage_key);
            if (fs.existsSync(fullPath)) {
              const stat = fs.statSync(fullPath);
              if (stat.size <= BLOC_IMPORT_LIMITS.maxAssetBytes) {
                const buf = fs.readFileSync(fullPath);
                const detected = detectSafeRasterMime(buf);
                if (detected) {
                  asset.mimeType = detected.mime;
                  asset.dataUrl = `data:${detected.mime};base64,${buf.toString('base64')}`;
                }
              }
            }
          } catch {
            // Skip unreadable asset without failing export
          }
        }
      }
    }
  }
  return docCopy;
}
