import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_ACTIVITY_CATEGORIES,
  deriveLegacyKindFromCategory,
  legacyKindToDefaultCategoryId,
  type ActivityCategoryRecord,
  type ActivityCategoryRelationConfig,
  type ActivityRelationshipType,
} from '../shared/activityTypes';
import { csvEscape } from '../shared/analyticsEngine';
import type { ActiveTimeSegment } from '../shared/analyticsTypes';
import type { StudySessionRecord } from '../shared/types';
import { buildCanonicalAcademicMaps } from './integrationService';

export class ActivityCategoryServiceError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const VALID_REL_TYPES = new Set<ActivityRelationshipType>(['academic', 'project', 'revision', 'general']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function newId(): string {
  return crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeColor(color: unknown, fallback = '#3b82f6'): string {
  const s = String(color || '').trim();
  return HEX_COLOR_RE.test(s) ? s.toLowerCase() : fallback;
}

function sanitizeRelationshipType(val: unknown, fallback: ActivityRelationshipType = 'general'): ActivityRelationshipType {
  const s = String(val || '').trim() as ActivityRelationshipType;
  return VALID_REL_TYPES.has(s) ? s : fallback;
}

function defaultRelationConfigFor(
  rel: ActivityRelationshipType,
  internalKey?: string | null
): ActivityCategoryRelationConfig {
  return {
    allowTaskLink: true,
    allowResourceLink: true,
    allowQuestionsAttempted: internalKey === 'problem_solving',
    productive: true,
  };
}

export function mapActivityCategoryRow(
  row: Record<string, unknown>,
  stats?: { sessionCount: number; totalDurationSec: number; lastUsedAt: string | null }
): ActivityCategoryRecord {
  const rel = sanitizeRelationshipType(row.relationship_type, 'general');
  const internalKey = row.internal_key ? String(row.internal_key) : null;
  const parsedConfig = parseJsonSafe<ActivityCategoryRelationConfig>(
    String(row.relation_config_json || '{}'),
    defaultRelationConfigFor(rel, internalKey)
  );
  return {
    id: String(row.id),
    parentId: row.parent_id ? String(row.parent_id) : null,
    internalKey,
    name: String(row.name),
    color: sanitizeColor(row.color, '#3b82f6'),
    icon: String(row.icon || 'clock'),
    relationshipType: rel,
    relationConfig: {
      allowTaskLink: parsedConfig.allowTaskLink !== false,
      allowResourceLink: parsedConfig.allowResourceLink !== false,
      allowQuestionsAttempted: Boolean(parsedConfig.allowQuestionsAttempted),
      productive: parsedConfig.productive !== false,
    },
    sortOrder: Number(row.sort_order || 0),
    isDefault: Boolean(row.is_default),
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at || row.created_at),
    sessionCount: stats?.sessionCount ?? 0,
    totalDurationSec: stats?.totalDurationSec ?? 0,
    lastUsedAt: stats?.lastUsedAt ?? null,
  };
}

export function listActivityCategories(db: DatabaseSync, includeArchived = true): ActivityCategoryRecord[] {
  const where = includeArchived ? '' : 'WHERE archived = 0';
  const rows = db
    .prepare(`SELECT * FROM activity_categories ${where} ORDER BY sort_order ASC, created_at ASC`)
    .all() as Array<Record<string, unknown>>;

  const statsRows = db
    .prepare(
      `SELECT activity_category_id, activity_subcategory_id, COUNT(*) as cnt, COALESCE(SUM(duration_sec), 0) as total_sec, MAX(created_at) as last_used
       FROM study_sessions
       WHERE deleted_at IS NULL
       GROUP BY activity_category_id, activity_subcategory_id`
    )
    .all() as Array<{
    activity_category_id: string | null;
    activity_subcategory_id: string | null;
    cnt: number;
    total_sec: number;
    last_used: string | null;
  }>;

  const statsById = new Map<string, { sessionCount: number; totalDurationSec: number; lastUsedAt: string | null }>();
  const addStats = (id: string | null, cnt: number, sec: number, lastUsed: string | null) => {
    if (!id) return;
    const prev = statsById.get(id) || { sessionCount: 0, totalDurationSec: 0, lastUsedAt: null };
    prev.sessionCount += cnt;
    prev.totalDurationSec += sec;
    if (lastUsed && (!prev.lastUsedAt || lastUsed > prev.lastUsedAt)) {
      prev.lastUsedAt = lastUsed;
    }
    statsById.set(id, prev);
  };

  for (const st of statsRows) {
    addStats(st.activity_category_id, Number(st.cnt || 0), Number(st.total_sec || 0), st.last_used);
    if (st.activity_subcategory_id) {
      addStats(st.activity_subcategory_id, Number(st.cnt || 0), Number(st.total_sec || 0), st.last_used);
    }
  }

  return rows.map((r) => mapActivityCategoryRow(r, statsById.get(String(r.id))));
}

function checkDuplicateSiblingName(db: DatabaseSync, name: string, parentId: string | null, excludeId?: string): void {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new ActivityCategoryServiceError(400, 'VALIDATION', 'Category name is required.');
  }
  const conflict = excludeId
    ? (db
        .prepare(
          `SELECT id FROM activity_categories
           WHERE COALESCE(parent_id, '__root__') = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ?`
        )
        .get(parentId || '__root__', trimmed, excludeId) as { id: string } | undefined)
    : (db
        .prepare(
          `SELECT id FROM activity_categories
           WHERE COALESCE(parent_id, '__root__') = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))`
        )
        .get(parentId || '__root__', trimmed) as { id: string } | undefined);

  if (conflict) {
    throw new ActivityCategoryServiceError(
      409,
      'DUPLICATE_CATEGORY',
      parentId
        ? `A subcategory named "${trimmed}" already exists under this category.`
        : `An activity category named "${trimmed}" already exists.`
    );
  }
}

export function createActivityCategory(
  db: DatabaseSync,
  body: Record<string, unknown>
): ActivityCategoryRecord {
  const name = String(body.name || '').trim();
  const parentId = body.parentId ? String(body.parentId).trim() : null;

  let parentRow: ActivityCategoryRecord | null = null;
  if (parentId) {
    const rawParent = db.prepare('SELECT * FROM activity_categories WHERE id = ?').get(parentId) as
      | Record<string, unknown>
      | undefined;
    if (!rawParent) {
      throw new ActivityCategoryServiceError(404, 'PARENT_NOT_FOUND', 'Parent activity category not found.');
    }
    parentRow = mapActivityCategoryRow(rawParent);
    if (parentRow.parentId) {
      throw new ActivityCategoryServiceError(
        400,
        'MAX_DEPTH_EXCEEDED',
        'Activity categories support at most two hierarchy levels (Category -> Subcategory).'
      );
    }
  }

  checkDuplicateSiblingName(db, name, parentId);

  const relType = parentRow
    ? parentRow.relationshipType
    : sanitizeRelationshipType(body.relationshipType, 'general');
  const color = sanitizeColor(body.color, parentRow?.color || '#3b82f6');
  const icon = String(body.icon || parentRow?.icon || 'clock').trim() || 'clock';
  const relConfigRaw =
    body.relationConfig && typeof body.relationConfig === 'object'
      ? (body.relationConfig as ActivityCategoryRelationConfig)
      : defaultRelationConfigFor(relType, null);
  const relConfig: ActivityCategoryRelationConfig = {
    allowTaskLink: relConfigRaw.allowTaskLink !== false,
    allowResourceLink: relConfigRaw.allowResourceLink !== false,
    allowQuestionsAttempted: Boolean(relConfigRaw.allowQuestionsAttempted),
    productive: relConfigRaw.productive !== false,
  };

  const maxSortRow = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM activity_categories WHERE COALESCE(parent_id, '__root__') = ?`)
    .get(parentId || '__root__') as { max_sort: number };
  const sortOrder =
    body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
      ? Number(body.sortOrder)
      : Number(maxSortRow.max_sort || 0) + 10;

  const isDefault = !parentId && Boolean(body.isDefault);
  const pinned = Boolean(body.pinned);
  const id = newId();
  const ts = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (isDefault) {
      db.prepare('UPDATE activity_categories SET is_default = 0 WHERE parent_id IS NULL').run();
    }
    db.prepare(
      `INSERT INTO activity_categories (
        id, parent_id, internal_key, name, color, icon, relationship_type, relation_config_json,
        sort_order, is_default, pinned, archived, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      parentId,
      name,
      color,
      icon,
      relType,
      JSON.stringify(relConfig),
      sortOrder,
      isDefault ? 1 : 0,
      pinned ? 1 : 0,
      ts,
      ts
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = db.prepare('SELECT * FROM activity_categories WHERE id = ?').get(id) as Record<string, unknown>;
  return mapActivityCategoryRow(created);
}

export function updateActivityCategory(
  db: DatabaseSync,
  id: string,
  body: Record<string, unknown>
): ActivityCategoryRecord {
  const existingRow = db.prepare('SELECT * FROM activity_categories WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existingRow) {
    throw new ActivityCategoryServiceError(404, 'NOT_FOUND', 'Activity category not found.');
  }
  const existing = mapActivityCategoryRow(existingRow);

  const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
  let nextParentId = existing.parentId;
  if (body.parentId !== undefined) {
    const candidate = body.parentId ? String(body.parentId).trim() : null;
    if (candidate === id) {
      throw new ActivityCategoryServiceError(400, 'INVALID_PARENT', 'A category cannot be its own parent.');
    }
    if (candidate) {
      const targetParent = db.prepare('SELECT id, parent_id FROM activity_categories WHERE id = ?').get(candidate) as
        | { id: string; parent_id: string | null }
        | undefined;
      if (!targetParent) {
        throw new ActivityCategoryServiceError(404, 'PARENT_NOT_FOUND', 'Target parent category not found.');
      }
      if (targetParent.parent_id) {
        throw new ActivityCategoryServiceError(400, 'MAX_DEPTH_EXCEEDED', 'Cannot nest deeper than two levels.');
      }
      const hasChildren = db.prepare('SELECT id FROM activity_categories WHERE parent_id = ? LIMIT 1').get(id);
      if (hasChildren) {
        throw new ActivityCategoryServiceError(
          400,
          'HAS_SUBCATEGORIES',
          'Move or remove subcategories before converting this category into a subcategory.'
        );
      }
    }
    nextParentId = candidate;
  }

  checkDuplicateSiblingName(db, nextName, nextParentId, id);

  const nextColor = body.color !== undefined ? sanitizeColor(body.color, existing.color) : existing.color;
  const nextIcon = body.icon !== undefined ? String(body.icon).trim() || existing.icon : existing.icon;
  const nextRel =
    body.relationshipType !== undefined
      ? sanitizeRelationshipType(body.relationshipType, existing.relationshipType)
      : existing.relationshipType;
  const nextRelConfig =
    body.relationConfig && typeof body.relationConfig === 'object'
      ? {
          allowTaskLink: (body.relationConfig as ActivityCategoryRelationConfig).allowTaskLink !== false,
          allowResourceLink: (body.relationConfig as ActivityCategoryRelationConfig).allowResourceLink !== false,
          allowQuestionsAttempted: Boolean(
            (body.relationConfig as ActivityCategoryRelationConfig).allowQuestionsAttempted
          ),
          productive: (body.relationConfig as ActivityCategoryRelationConfig).productive !== false,
        }
      : existing.relationConfig;
  const nextSortOrder =
    body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
      ? Number(body.sortOrder)
      : existing.sortOrder;
  const nextPinned = body.pinned !== undefined ? Boolean(body.pinned) : existing.pinned;
  const nextArchived = body.archived !== undefined ? Boolean(body.archived) : existing.archived;
  let nextIsDefault =
    !nextParentId && body.isDefault !== undefined ? Boolean(body.isDefault) : nextParentId ? false : existing.isDefault;
  if (nextArchived) nextIsDefault = false;

  const ts = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (nextIsDefault && !existing.isDefault) {
      db.prepare('UPDATE activity_categories SET is_default = 0 WHERE parent_id IS NULL').run();
    }
    db.prepare(
      `UPDATE activity_categories
       SET parent_id = ?, name = ?, color = ?, icon = ?, relationship_type = ?, relation_config_json = ?,
           sort_order = ?, is_default = ?, pinned = ?, archived = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextParentId,
      nextName,
      nextColor,
      nextIcon,
      nextRel,
      JSON.stringify(nextRelConfig),
      nextSortOrder,
      nextIsDefault ? 1 : 0,
      nextPinned ? 1 : 0,
      nextArchived ? 1 : 0,
      ts,
      id
    );

    // If renamed or archived changed, update targets scope_label cleanly
    if (nextName !== existing.name) {
      db.prepare(
        `UPDATE analytics_targets SET scope_label = ?, updated_at = ?
         WHERE scope_type = 'activity_category' AND (scope_id = ? OR activity_category_id = ?)`
      ).run(nextName, ts, id, id);
    }

    // If archiving a parent category that used to be default, ensure another active category is default if available
    if (existing.isDefault && !nextIsDefault) {
      const replacement = db
        .prepare(
          'SELECT id FROM activity_categories WHERE parent_id IS NULL AND archived = 0 AND id != ? ORDER BY sort_order ASC, created_at ASC LIMIT 1'
        )
        .get(id) as { id: string } | undefined;
      if (replacement) {
        db.prepare('UPDATE activity_categories SET is_default = 1, updated_at = ? WHERE id = ?').run(ts, replacement.id);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const updated = listActivityCategories(db, true).find((c) => c.id === id);
  if (!updated) throw new ActivityCategoryServiceError(404, 'NOT_FOUND', 'Activity category not found.');
  return updated;
}

export function reorderActivityCategories(db: DatabaseSync, orderedIds: string[]): ActivityCategoryRecord[] {
  const ts = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const stmt = db.prepare('UPDATE activity_categories SET sort_order = ?, updated_at = ? WHERE id = ?');
    orderedIds.forEach((cid, idx) => {
      stmt.run((idx + 1) * 10, ts, String(cid));
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listActivityCategories(db, true);
}

export function mergeActivityCategories(
  db: DatabaseSync,
  sourceId: string,
  targetId: string,
  confirmed: boolean
): { merged: boolean; movedSessions: number; sourceId: string; targetId: string } {
  if (!confirmed) {
    throw new ActivityCategoryServiceError(
      400,
      'CONFIRMATION_REQUIRED',
      'Merging activity categories requires explicit user confirmation.'
    );
  }
  if (!sourceId || !targetId || sourceId === targetId) {
    throw new ActivityCategoryServiceError(400, 'INVALID_MERGE', 'Source and target categories must be distinct.');
  }

  const srcRow = db.prepare('SELECT * FROM activity_categories WHERE id = ?').get(sourceId) as
    | Record<string, unknown>
    | undefined;
  const tgtRow = db.prepare('SELECT * FROM activity_categories WHERE id = ?').get(targetId) as
    | Record<string, unknown>
    | undefined;
  if (!srcRow || !tgtRow) {
    throw new ActivityCategoryServiceError(404, 'NOT_FOUND', 'Source or target activity category not found.');
  }

  const src = mapActivityCategoryRow(srcRow);
  const tgt = mapActivityCategoryRow(tgtRow);

  if (tgt.parentId === src.id) {
    throw new ActivityCategoryServiceError(400, 'INVALID_MERGE', 'Cannot merge a parent category into its own subcategory.');
  }

  const ts = nowIso();
  let movedSessions = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (!src.parentId && !tgt.parentId) {
      // Top-level -> Top-level merge
      const r1 = db
        .prepare('UPDATE study_sessions SET activity_category_id = ?, updated_at = ? WHERE activity_category_id = ?')
        .run(tgt.id, ts, src.id);
      movedSessions += Number(r1.changes || 0);
      db.prepare('UPDATE active_sessions SET activity_category_id = ? WHERE activity_category_id = ?').run(tgt.id, src.id);
      db.prepare('UPDATE planner_activities SET activity_category_id = ? WHERE activity_category_id = ?').run(tgt.id, src.id);
      db.prepare(
        `UPDATE analytics_targets
         SET activity_category_id = ?, scope_id = CASE WHEN scope_type = 'activity_category' THEN ? ELSE scope_id END,
             scope_label = CASE WHEN scope_type = 'activity_category' THEN ? ELSE scope_label END, updated_at = ?
         WHERE activity_category_id = ? OR (scope_type = 'activity_category' AND scope_id = ?)`
      ).run(tgt.id, tgt.id, tgt.name, ts, src.id, src.id);

      // Reassign subcategories of src under tgt (merging if same name already exists under tgt)
      const srcSubs = db.prepare('SELECT * FROM activity_categories WHERE parent_id = ?').all(src.id) as Array<
        Record<string, unknown>
      >;
      for (const rawSub of srcSubs) {
        const subName = String(rawSub.name).trim();
        const subId = String(rawSub.id);
        const dupSub = db
          .prepare('SELECT id FROM activity_categories WHERE parent_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))')
          .get(tgt.id, subName) as { id: string } | undefined;
        if (dupSub) {
          db.prepare('UPDATE study_sessions SET activity_subcategory_id = ?, updated_at = ? WHERE activity_subcategory_id = ?').run(
            dupSub.id,
            ts,
            subId
          );
          db.prepare('UPDATE active_sessions SET activity_subcategory_id = ? WHERE activity_subcategory_id = ?').run(
            dupSub.id,
            subId
          );
          db.prepare('UPDATE planner_activities SET activity_subcategory_id = ? WHERE activity_subcategory_id = ?').run(
            dupSub.id,
            subId
          );
          db.prepare('DELETE FROM activity_categories WHERE id = ?').run(subId);
        } else {
          db.prepare('UPDATE activity_categories SET parent_id = ?, updated_at = ? WHERE id = ?').run(tgt.id, ts, subId);
        }
      }
    } else if (src.parentId && tgt.parentId) {
      // Subcategory -> Subcategory merge
      const r1 = db
        .prepare(
          'UPDATE study_sessions SET activity_category_id = ?, activity_subcategory_id = ?, updated_at = ? WHERE activity_subcategory_id = ?'
        )
        .run(tgt.parentId, tgt.id, ts, src.id);
      movedSessions += Number(r1.changes || 0);
      db.prepare(
        'UPDATE active_sessions SET activity_category_id = ?, activity_subcategory_id = ? WHERE activity_subcategory_id = ?'
      ).run(tgt.parentId, tgt.id, src.id);
      db.prepare(
        'UPDATE planner_activities SET activity_category_id = ?, activity_subcategory_id = ? WHERE activity_subcategory_id = ?'
      ).run(tgt.parentId, tgt.id, src.id);
    } else if (src.parentId && !tgt.parentId) {
      // Subcategory -> Top-level category merge
      const r1 = db
        .prepare(
          'UPDATE study_sessions SET activity_category_id = ?, activity_subcategory_id = NULL, updated_at = ? WHERE activity_subcategory_id = ?'
        )
        .run(tgt.id, ts, src.id);
      movedSessions += Number(r1.changes || 0);
      db.prepare(
        'UPDATE active_sessions SET activity_category_id = ?, activity_subcategory_id = NULL WHERE activity_subcategory_id = ?'
      ).run(tgt.id, src.id);
      db.prepare(
        'UPDATE planner_activities SET activity_category_id = ?, activity_subcategory_id = NULL WHERE activity_subcategory_id = ?'
      ).run(tgt.id, src.id);
    } else {
      // Top-level src merged into subcategory tgt (whose parent is tgt.parentId)
      const r1 = db
        .prepare(
          'UPDATE study_sessions SET activity_category_id = ?, activity_subcategory_id = ?, updated_at = ? WHERE activity_category_id = ?'
        )
        .run(tgt.parentId, tgt.id, ts, src.id);
      movedSessions += Number(r1.changes || 0);
      db.prepare(
        'UPDATE active_sessions SET activity_category_id = ?, activity_subcategory_id = ? WHERE activity_category_id = ?'
      ).run(tgt.parentId, tgt.id, src.id);
      db.prepare(
        'UPDATE planner_activities SET activity_category_id = ?, activity_subcategory_id = ? WHERE activity_category_id = ?'
      ).run(tgt.parentId, tgt.id, src.id);
    }

    if (src.isDefault && !tgt.parentId) {
      db.prepare('UPDATE activity_categories SET is_default = 1, archived = 0, updated_at = ? WHERE id = ?').run(ts, tgt.id);
    }

    db.prepare('DELETE FROM activity_categories WHERE id = ?').run(src.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { merged: true, movedSessions, sourceId: src.id, targetId: tgt.id };
}

export interface ResolvedCategorySelection {
  categoryId: string;
  subcategoryId: string | null;
  category: ActivityCategoryRecord;
  subcategory: ActivityCategoryRecord | null;
  legacyKind: 'study' | 'problem_solving' | 'project' | 'revision' | 'other';
  relationshipType: ActivityRelationshipType;
}

export function resolveActivityCategorySelection(
  db: DatabaseSync,
  opts: {
    activityCategoryId?: string | null;
    activitySubcategoryId?: string | null;
    trackedWorkKind?: string | null;
    kind?: string | null;
    categoryName?: string | null;
  }
): ResolvedCategorySelection {
  const all = listActivityCategories(db, true);
  const byId = new Map(all.map((c) => [c.id, c]));

  let resolvedSub: ActivityCategoryRecord | null = null;
  let resolvedCat: ActivityCategoryRecord | null = null;

  if (opts.activitySubcategoryId) {
    const sub = byId.get(String(opts.activitySubcategoryId));
    if (sub && sub.parentId) {
      resolvedSub = sub;
      resolvedCat = byId.get(sub.parentId) || null;
    } else if (sub) {
      resolvedCat = sub;
    }
  }

  if (!resolvedCat && opts.activityCategoryId) {
    const candidate = byId.get(String(opts.activityCategoryId));
    if (candidate) {
      if (candidate.parentId) {
        resolvedSub = resolvedSub || candidate;
        resolvedCat = byId.get(candidate.parentId) || null;
      } else {
        resolvedCat = candidate;
      }
    }
  }

  const rawKind = opts.trackedWorkKind || opts.kind || null;
  if (!resolvedCat && rawKind) {
    const mappedId = legacyKindToDefaultCategoryId(rawKind);
    resolvedCat =
      byId.get(mappedId) ||
      all.find((c) => !c.parentId && c.internalKey === rawKind) ||
      all.find((c) => !c.parentId && c.name.toLowerCase() === String(rawKind).replace('_', ' ').toLowerCase()) ||
      null;
  }

  if (!resolvedCat && opts.categoryName) {
    const lower = String(opts.categoryName).trim().toLowerCase();
    resolvedCat = all.find((c) => !c.parentId && c.name.toLowerCase() === lower) || null;
  }

  if (!resolvedCat) {
    const def0 = DEFAULT_ACTIVITY_CATEGORIES[0];
    resolvedCat =
      all.find((c) => !c.parentId && c.isDefault && !c.archived) ||
      all.find((c) => !c.parentId && !c.archived) ||
      all.find((c) => !c.parentId) ||
      {
        id: def0.id,
        internalKey: def0.internalKey,
        name: def0.name,
        color: def0.color,
        icon: def0.icon,
        relationshipType: def0.relationshipType,
        relationConfig: def0.relationConfig,
        sortOrder: def0.sortOrder,
        isDefault: def0.isDefault,
        pinned: def0.pinned,
        archived: false,
        parentId: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
  }

  const legacyKind = deriveLegacyKindFromCategory(resolvedCat, rawKind);

  return {
    categoryId: resolvedCat.id,
    subcategoryId: resolvedSub?.id ?? null,
    category: resolvedCat,
    subcategory: resolvedSub,
    legacyKind,
    relationshipType: resolvedCat.relationshipType,
  };
}

export function buildCanonicalActivityLookupMaps(db: DatabaseSync) {
  const categories = listActivityCategories(db, true);
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const projectRows = db
    .prepare('SELECT id, title, milestones_json FROM projects WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; title: string; milestones_json: string }>;
  const projectTitles = new Map<string, string>();
  const milestoneTitles = new Map<string, string>();
  for (const p of projectRows) {
    projectTitles.set(String(p.id), String(p.title));
    const ms = parseJsonSafe<Array<{ id?: string; title?: string }>>(p.milestones_json, []);
    for (const m of ms) {
      if (m.id && m.title) milestoneTitles.set(String(m.id), String(m.title));
    }
  }

  const taskRows = db.prepare('SELECT id, title FROM tasks WHERE deleted_at IS NULL').all() as Array<{
    id: string;
    title: string;
  }>;
  const taskTitles = new Map(taskRows.map((t) => [String(t.id), String(t.title)]));

  const academicMaps = buildCanonicalAcademicMaps(db);

  return {
    categoryById,
    projectTitles,
    milestoneTitles,
    taskTitles,
    academicMaps,
  };
}

export function mapSessionRecord(
  r: Record<string, unknown>,
  lookups?: ReturnType<typeof buildCanonicalActivityLookupMaps>,
  db?: DatabaseSync
): StudySessionRecord {
  const activeLookups = lookups || (db ? buildCanonicalActivityLookupMaps(db) : undefined);
  const kind = String(r.kind || 'study');
  const rawCatId = r.activity_category_id ? String(r.activity_category_id) : legacyKindToDefaultCategoryId(kind);
  const rawSubId = r.activity_subcategory_id ? String(r.activity_subcategory_id) : null;

  const catObj = activeLookups?.categoryById.get(rawCatId);
  const subObj = rawSubId ? activeLookups?.categoryById.get(rawSubId) : undefined;

  const fallbackName =
    kind === 'problem_solving'
      ? 'Problem Solving'
      : kind === 'project'
      ? 'Project'
      : kind === 'revision'
      ? 'Revision'
      : kind === 'other'
      ? 'Other'
      : 'Study';

  const subjectId = r.subject_id ? String(r.subject_id) : null;
  const unitId = r.unit_id ? String(r.unit_id) : null;
  const topicId = r.topic_id ? String(r.topic_id) : null;
  const projectId = r.project_id ? String(r.project_id) : null;
  const milestoneId = r.milestone_id ? String(r.milestone_id) : null;
  const taskId = r.task_id ? String(r.task_id) : null;
  const scope = String(r.scope || 'general');
  const sectionId = r.section_id
    ? String(r.section_id)
    : scope === 'semester'
    ? 'sec-semester'
    : scope === 'gate'
    ? 'sec-gate'
    : scope === 'others'
    ? 'sec-others'
    : null;

  const summary = String(r.summary || '');
  const description = String(r.description || '') || summary;

  return {
    id: String(r.id),
    kind,
    activityCategoryId: catObj?.id || rawCatId,
    activitySubcategoryId: subObj?.id || rawSubId,
    activityCategoryName: catObj?.name || fallbackName,
    activityCategoryColor: catObj?.color || '#3b82f6',
    activityCategoryIcon: catObj?.icon || 'clock',
    activitySubcategoryName: subObj?.name || null,
    relationshipType: catObj?.relationshipType || (kind === 'project' ? 'project' : kind === 'revision' ? 'revision' : kind === 'other' ? 'general' : 'academic'),
    date: String(r.date),
    durationSec: Number(r.duration_sec || 0),
    questionsAttempted:
      r.questions_attempted !== null && r.questions_attempted !== undefined
        ? Number(r.questions_attempted)
        : null,
    scope,
    sectionId,
    sectionName: (sectionId && activeLookups?.academicMaps.sectionNames?.get(sectionId)) || null,
    subjectId,
    subjectName: (subjectId && activeLookups?.academicMaps.subjectNames.get(subjectId)) || String(r.subject_name || ''),
    unitId,
    unitTitle: (unitId && activeLookups?.academicMaps.unitTitles.get(unitId)) || null,
    topicId,
    topicName: (topicId && activeLookups?.academicMaps.unitTitles.get(topicId)) || String(r.topic_name || ''),
    projectId,
    projectTitle: (projectId && activeLookups?.projectTitles.get(projectId)) || null,
    milestoneId,
    milestoneTitle: (milestoneId && activeLookups?.milestoneTitles.get(milestoneId)) || null,
    taskId,
    taskTitle: (taskId && activeLookups?.taskTitles.get(taskId)) || null,
    learningItemId: r.learning_item_id ? String(r.learning_item_id) : null,
    resourceId: r.resource_id ? String(r.resource_id) : null,
    revisionPlanId: r.revision_plan_id ? String(r.revision_plan_id) : null,
    description,
    summary,
    difficulty: String(r.difficulty || ''),
    nextTopic: String(r.next_topic || ''),
    startedAt: r.started_at ? String(r.started_at) : null,
    endedAt: r.ended_at ? String(r.ended_at) : null,
    activeSegments: r.active_segments_json
      ? parseJsonSafe<ActiveTimeSegment[]>(String(r.active_segments_json), [])
      : undefined,
    isManual: Boolean(r.is_manual),
    plannerActivityId: r.planner_activity_id ? String(r.planner_activity_id) : null,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: null,
  };
}

export function serializeActivityLogCsv(sessions: StudySessionRecord[]): string {
  const header = [
    'Session ID',
    'Date',
    'Category',
    'Subcategory',
    'Title / Subject',
    'Topic / Focus',
    'Project',
    'Milestone',
    'Task',
    'Duration (min)',
    'Duration (sec)',
    'Started At',
    'Ended At',
    'Questions Attempted',
    'Manual Entry',
    'Description',
  ];
  const rows: string[][] = [header];
  for (const s of sessions) {
    rows.push([
      s.id,
      s.date,
      s.activityCategoryName || s.kind,
      s.activitySubcategoryName || '',
      s.subjectName,
      s.topicName,
      s.projectTitle || '',
      s.milestoneTitle || '',
      s.taskTitle || '',
      String(Math.round(s.durationSec / 60)),
      String(s.durationSec),
      s.startedAt || '',
      s.endedAt || '',
      s.questionsAttempted !== null && s.questionsAttempted !== undefined ? String(s.questionsAttempted) : '',
      s.isManual ? 'Yes' : 'No',
      s.description || s.summary || '',
    ]);
  }
  return rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
}
