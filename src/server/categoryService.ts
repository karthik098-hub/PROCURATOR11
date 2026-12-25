import type { DatabaseSync } from 'node:sqlite';
import {
  CATEGORY_SCOPE_META,
  DEFAULT_CATEGORY_SPECS,
  UNCATEGORIZED_SYSTEM_REASON,
} from '../shared/categoryDefaults';
import type {
  CategoryImpact,
  CategoryRecord,
  CategoryScope,
  RestoreDefaultsPreview,
} from '../shared/types';
import { newId, nowIso } from './db';
import type { BatchLogFn } from './deletionService';

export class ServiceError extends Error {
  public status: number;
  public code: string;
  public details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const VALID_CATEGORY_SCOPES = Object.keys(CATEGORY_SCOPE_META) as CategoryScope[];

export function isValidCategoryScope(scope: string): scope is CategoryScope {
  return VALID_CATEGORY_SCOPES.includes(scope as CategoryScope);
}

interface ScopeTargetDef {
  table: string;
  moduleLabel: string;
  extraWhere?: string;
  idColumn: string;
  nameColumn: string;
}

const SCOPE_TARGETS: Record<CategoryScope, ScopeTargetDef[]> = {
  expense: [
    {
      table: 'financial_transactions',
      moduleLabel: 'Money Manager (Expenses)',
      extraWhere: "tx_type = 'expense'",
      idColumn: 'category_id',
      nameColumn: 'category',
    },
    {
      table: 'subscriptions',
      moduleLabel: 'Money Manager (Subscriptions)',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  income: [
    {
      table: 'financial_transactions',
      moduleLabel: 'Money Manager (Income)',
      extraWhere: "tx_type = 'income'",
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  payment_method: [
    {
      table: 'financial_transactions',
      moduleLabel: 'Money Manager (Payment Methods)',
      idColumn: 'payment_method_id',
      nameColumn: 'payment_method',
    },
  ],
  project: [
    {
      table: 'projects',
      moduleLabel: 'Projects',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  'other-skills': [
    {
      table: 'learning_items',
      moduleLabel: 'Other Skills & Books',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  resources: [
    {
      table: 'resources',
      moduleLabel: 'Resources',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  inventory: [
    {
      table: 'inventory_items',
      moduleLabel: 'Tools & Components',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  habit: [
    {
      table: 'habits',
      moduleLabel: 'Habit Tracker',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  learning: [
    {
      table: 'planner_activities',
      moduleLabel: 'Planner & Activities',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  task: [
    {
      table: 'tasks',
      moduleLabel: 'Task Manager',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
  event: [
    {
      table: 'calendar_events',
      moduleLabel: 'Event Calendar',
      idColumn: 'category_id',
      nameColumn: 'category',
    },
  ],
};

function mapCategoryRow(
  row: Record<string, unknown>,
  usageCount = 0,
  extra?: { parentName?: string | null; subcategoryCount?: number }
): CategoryRecord {
  return {
    id: String(row.id),
    scope: String(row.scope) as CategoryScope,
    name: String(row.name),
    parentId: row.parent_id ? String(row.parent_id) : null,
    parentName: extra?.parentName ?? null,
    internalKey: row.internal_key ? String(row.internal_key) : null,
    isDefault: Boolean(Number(row.is_default || 0)),
    isSystemLocked: Boolean(Number(row.is_system_locked || 0)),
    systemReason: row.system_reason ? String(row.system_reason) : null,
    archived: Boolean(Number(row.archived || 0)),
    sortOrder: Number(row.sort_order ?? 0),
    color: String(row.color || ''),
    icon: String(row.icon || ''),
    usageCount,
    subcategoryCount: extra?.subcategoryCount ?? 0,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at || row.created_at),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  };
}

export function computeCategoryUsageCount(
  db: DatabaseSync,
  scope: CategoryScope,
  categoryId: string,
  categoryName: string,
  parentId?: string | null
): number {
  if (parentId && (scope === 'expense' || scope === 'income')) {
    const txType = scope === 'expense' ? 'expense' : 'income';
    const row = db
      .prepare(
        `SELECT COUNT(*) as c FROM financial_transactions
         WHERE deleted_at IS NULL AND tx_type = ?
           AND (subcategory_id = ? OR (subcategory_id IS NULL AND category_id = ? AND LOWER(subcategory) = LOWER(?)))`
      )
      .get(txType, categoryId, parentId, categoryName) as { c: number };
    return Number(row.c || 0);
  }
  const targets = SCOPE_TARGETS[scope] || [];
  let total = 0;
  for (const t of targets) {
    const extra = t.extraWhere ? ` AND ${t.extraWhere}` : '';
    const sql = `SELECT COUNT(*) as c FROM ${t.table}
      WHERE deleted_at IS NULL${extra}
      AND (${t.idColumn} = ? OR (${t.idColumn} IS NULL AND LOWER(${t.nameColumn}) = LOWER(?)))`;
    const row = db.prepare(sql).get(categoryId, categoryName) as { c: number };
    total += Number(row.c || 0);
  }
  return total;
}

export function listCategories(
  db: DatabaseSync,
  opts: { scope?: CategoryScope; includeArchived?: boolean; includeUsage?: boolean; parentId?: string | null; topLevelOnly?: boolean } = {}
): CategoryRecord[] {
  const conditions = ['deleted_at IS NULL'];
  const params: Array<string | number | null> = [];
  if (opts.scope) {
    conditions.push('scope = ?');
    params.push(opts.scope);
  }
  if (!opts.includeArchived) {
    conditions.push('archived = 0');
  }
  if (opts.topLevelOnly) {
    conditions.push('parent_id IS NULL');
  } else if (opts.parentId !== undefined) {
    if (opts.parentId === null) {
      conditions.push('parent_id IS NULL');
    } else {
      conditions.push('parent_id = ?');
      params.push(opts.parentId);
    }
  }
  const rows = db
    .prepare(
      `SELECT * FROM categories WHERE ${conditions.join(' AND ')}
       ORDER BY scope ASC, CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END ASC, sort_order ASC, name ASC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  // Build lookup maps for parent names & subcategory counts
  const allRowsForMeta = opts.scope
    ? (db
        .prepare('SELECT id, name, parent_id FROM categories WHERE scope = ? AND deleted_at IS NULL')
        .all(opts.scope) as Array<{ id: string; name: string; parent_id: string | null }>)
    : (db
        .prepare('SELECT id, name, parent_id FROM categories WHERE deleted_at IS NULL')
        .all() as Array<{ id: string; name: string; parent_id: string | null }>);
  const nameById = new Map<string, string>();
  const childCountById = new Map<string, number>();
  for (const r of allRowsForMeta) {
    nameById.set(r.id, r.name);
    if (r.parent_id) {
      childCountById.set(r.parent_id, (childCountById.get(r.parent_id) || 0) + 1);
    }
  }

  const includeUsage = opts.includeUsage !== false;
  return rows.map((row) => {
    const scope = String(row.scope) as CategoryScope;
    const id = String(row.id);
    const parentId = row.parent_id ? String(row.parent_id) : null;
    const usage = includeUsage
      ? computeCategoryUsageCount(db, scope, id, String(row.name), parentId)
      : 0;
    return mapCategoryRow(row, usage, {
      parentName: parentId ? nameById.get(parentId) || null : null,
      subcategoryCount: childCountById.get(id) || 0,
    });
  });
}

export function resolveActiveCategory(
  db: DatabaseSync,
  scope: CategoryScope,
  opts: { categoryId?: string | null; categoryName?: string | null; allowArchivedForExisting?: boolean }
): CategoryRecord | null {
  if (opts.categoryId) {
    const row = db
      .prepare('SELECT * FROM categories WHERE id = ? AND scope = ? AND deleted_at IS NULL')
      .get(opts.categoryId, scope) as Record<string, unknown> | undefined;
    if (row) {
      if (row.parent_id) {
        throw new ServiceError(400, 'INVALID_CATEGORY', `"${String(row.name)}" is a subcategory and cannot be used as a top-level category.`);
      }
      if (!opts.allowArchivedForExisting && Number(row.archived || 0) === 1) {
        throw new ServiceError(400, 'CATEGORY_ARCHIVED', `Category "${String(row.name)}" is archived.`);
      }
      return mapCategoryRow(row);
    }
    throw new ServiceError(400, 'INVALID_CATEGORY', `Selected category does not exist in scope "${scope}".`);
  }
  const trimmed = (opts.categoryName || '').trim();
  if (!trimmed) return null;
  const row = db
    .prepare('SELECT * FROM categories WHERE scope = ? AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
    .get(scope, trimmed) as Record<string, unknown> | undefined;
  return row ? mapCategoryRow(row) : null;
}

export function resolveActiveSubcategory(
  db: DatabaseSync,
  scope: CategoryScope,
  parentCategoryId: string | null,
  opts: { subcategoryId?: string | null; subcategoryName?: string | null; allowArchivedForExisting?: boolean }
): CategoryRecord | null {
  if (opts.subcategoryId) {
    const row = db
      .prepare('SELECT * FROM categories WHERE id = ? AND scope = ? AND deleted_at IS NULL')
      .get(opts.subcategoryId, scope) as Record<string, unknown> | undefined;
    if (!row) {
      throw new ServiceError(400, 'INVALID_SUBCATEGORY', 'Selected subcategory does not exist.');
    }
    if (!row.parent_id) {
      throw new ServiceError(400, 'INVALID_SUBCATEGORY', `"${String(row.name)}" is a top-level category, not a subcategory.`);
    }
    if (parentCategoryId && String(row.parent_id) !== parentCategoryId) {
      throw new ServiceError(
        400,
        'SUBCATEGORY_PARENT_MISMATCH',
        `Subcategory "${String(row.name)}" does not belong to the selected parent category.`
      );
    }
    if (!opts.allowArchivedForExisting && Number(row.archived || 0) === 1) {
      throw new ServiceError(400, 'CATEGORY_ARCHIVED', `Subcategory "${String(row.name)}" is archived.`);
    }
    return mapCategoryRow(row);
  }
  const trimmed = (opts.subcategoryName || '').trim();
  if (!trimmed) return null;
  if (!parentCategoryId) return null;
  const row = db
    .prepare('SELECT * FROM categories WHERE scope = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
    .get(scope, parentCategoryId, trimmed) as Record<string, unknown> | undefined;
  return row ? mapCategoryRow(row) : null;
}

export function getUncategorizedCategory(db: DatabaseSync, scope: CategoryScope): CategoryRecord {
  const row = db
    .prepare("SELECT * FROM categories WHERE scope = ? AND internal_key = 'uncategorized' AND deleted_at IS NULL")
    .get(scope) as Record<string, unknown> | undefined;
  if (row) return mapCategoryRow(row);

  // Create fallback if missing (e.g., manual DB edit)
  const ts = nowIso();
  const id = `cat-${scope}-uncategorized`;
  db.prepare(
    `INSERT OR IGNORE INTO categories (
      id, scope, name, internal_key, is_default, is_system_locked, system_reason,
      archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
    ) VALUES (?, ?, 'Uncategorized', 'uncategorized', 1, 1, ?, 0, 9999, '', '', ?, ?, NULL, NULL)`
  ).run(id, scope, UNCATEGORIZED_SYSTEM_REASON, ts, ts);
  const created = db
    .prepare("SELECT * FROM categories WHERE scope = ? AND internal_key = 'uncategorized' AND deleted_at IS NULL")
    .get(scope) as Record<string, unknown>;
  return mapCategoryRow(created);
}

export function createCategory(
  db: DatabaseSync,
  logChange: BatchLogFn,
  input: {
    scope: CategoryScope;
    name: string;
    parentId?: string | null;
    color?: string;
    icon?: string;
    sortOrder?: number;
  }
): CategoryRecord {
  if (!isValidCategoryScope(input.scope)) {
    throw new ServiceError(400, 'INVALID_SCOPE', 'Invalid category scope.');
  }
  const name = (input.name || '').trim();
  if (!name || name.length > 80) {
    throw new ServiceError(400, 'INVALID_NAME', 'Category name must be 1 to 80 characters.');
  }

  let parentId: string | null = input.parentId ? String(input.parentId).trim() : null;
  let parentName: string | null = null;
  if (parentId) {
    const parentRow = db
      .prepare('SELECT id, name, scope, parent_id, deleted_at FROM categories WHERE id = ?')
      .get(parentId) as
      | { id: string; name: string; scope: string; parent_id: string | null; deleted_at: string | null }
      | undefined;
    if (!parentRow || parentRow.deleted_at) {
      throw new ServiceError(404, 'NOT_FOUND', 'Parent category does not exist.');
    }
    if (parentRow.scope !== input.scope) {
      throw new ServiceError(400, 'SCOPE_MISMATCH', 'Subcategory must belong to a parent in the same scope.');
    }
    if (parentRow.parent_id) {
      throw new ServiceError(
        400,
        'MAX_DEPTH_EXCEEDED',
        'Only two levels (Category -> Subcategory) are supported. Cannot nest under another subcategory.'
      );
    }
    parentName = parentRow.name;
  } else {
    parentId = null;
  }

  const dup = db
    .prepare(
      `SELECT id FROM categories WHERE scope = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
    )
    .get(input.scope, parentId || '', name) as { id: string } | undefined;
  if (dup) {
    throw new ServiceError(
      409,
      'NAME_CONFLICT',
      parentName
        ? `Subcategory "${name}" already exists under "${parentName}".`
        : `Category "${name}" already exists in ${CATEGORY_SCOPE_META[input.scope].label}.`
    );
  }

  const maxSort = (
    db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), 0) as m FROM categories
         WHERE scope = ? AND COALESCE(parent_id, '') = ? AND deleted_at IS NULL AND COALESCE(internal_key, '') != 'uncategorized'`
      )
      .get(input.scope, parentId || '') as { m: number }
  ).m;

  const id = newId();
  const ts = nowIso();
  const sortOrder = typeof input.sortOrder === 'number' ? input.sortOrder : maxSort + 10;

  db.prepare(
    `INSERT INTO categories (
      id, scope, name, parent_id, internal_key, is_default, is_system_locked, system_reason,
      archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
    ) VALUES (?, ?, ?, ?, NULL, 0, 0, NULL, 0, ?, ?, ?, ?, ?, NULL, NULL)`
  ).run(id, input.scope, name, parentId, sortOrder, (input.color || '').trim(), (input.icon || '').trim(), ts, ts);

  const created = mapCategoryRow(
    db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown>,
    0,
    { parentName, subcategoryCount: 0 }
  );
  logChange(
    CATEGORY_SCOPE_META[input.scope].moduleLabel,
    'create',
    'category',
    id,
    parentName ? `Created subcategory "${parentName} > ${name}"` : `Created category "${name}"`,
    null,
    created,
    false
  );
  return created;
}

export function updateCategory(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  patch: {
    name?: string;
    parentId?: string | null;
    archived?: boolean;
    sortOrder?: number;
    color?: string;
    icon?: string;
  }
): CategoryRecord {
  const existingRow = db
    .prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existingRow) {
    throw new ServiceError(404, 'NOT_FOUND', 'Category not found.');
  }

  const scope = String(existingRow.scope) as CategoryScope;
  const before = mapCategoryRow(existingRow);

  let nextParentId = before.parentId ?? null;
  if (patch.parentId !== undefined) {
    const candidateParent = patch.parentId ? String(patch.parentId).trim() : null;
    if (candidateParent === id) {
      throw new ServiceError(400, 'INVALID_PARENT', 'A category cannot be its own parent.');
    }
    if (candidateParent) {
      const hasChildren = (
        db.prepare('SELECT COUNT(*) as c FROM categories WHERE parent_id = ? AND deleted_at IS NULL').get(id) as { c: number }
      ).c;
      if (hasChildren > 0) {
        throw new ServiceError(400, 'MAX_DEPTH_EXCEEDED', 'Cannot demote a category that already has subcategories.');
      }
      const pRow = db
        .prepare('SELECT id, scope, parent_id, deleted_at FROM categories WHERE id = ?')
        .get(candidateParent) as { id: string; scope: string; parent_id: string | null; deleted_at: string | null } | undefined;
      if (!pRow || pRow.deleted_at || pRow.scope !== scope || pRow.parent_id) {
        throw new ServiceError(400, 'INVALID_PARENT', 'Invalid target parent category.');
      }
      nextParentId = candidateParent;
    } else {
      nextParentId = null;
    }
  }

  let nextName = before.name;
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed || trimmed.length > 80) {
      throw new ServiceError(400, 'INVALID_NAME', 'Category name must be 1 to 80 characters.');
    }
    if (trimmed.toLowerCase() !== before.name.toLowerCase() || nextParentId !== (before.parentId ?? null)) {
      const dup = db
        .prepare(
          `SELECT id FROM categories WHERE scope = ? AND COALESCE(parent_id, '') = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?`
        )
        .get(scope, nextParentId || '', trimmed, id) as { id: string } | undefined;
      if (dup) {
        throw new ServiceError(409, 'NAME_CONFLICT', `Category "${trimmed}" already exists at this level.`);
      }
    }
    nextName = trimmed;
  }

  const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : Number(existingRow.archived || 0);
  const nextSort = patch.sortOrder !== undefined ? patch.sortOrder : Number(existingRow.sort_order ?? 0);
  const nextColor = patch.color !== undefined ? patch.color.trim() : String(existingRow.color || '');
  const nextIcon = patch.icon !== undefined ? patch.icon.trim() : String(existingRow.icon || '');
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE categories
       SET name = ?, parent_id = ?, archived = ?, sort_order = ?, color = ?, icon = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextName, nextParentId, nextArchived, nextSort, nextColor, nextIcon, ts, id);

    // Sync renamed display label across dependent tables (preserving stable IDs)
    if (nextName !== before.name) {
      if (nextParentId && (scope === 'expense' || scope === 'income')) {
        const txType = scope === 'expense' ? 'expense' : 'income';
        db.prepare(
          `UPDATE financial_transactions
           SET subcategory = ?, subcategory_id = ?, updated_at = ?
           WHERE deleted_at IS NULL AND tx_type = ?
             AND (subcategory_id = ? OR (subcategory_id IS NULL AND category_id = ? AND LOWER(subcategory) = LOWER(?)))`
        ).run(nextName, id, ts, txType, id, nextParentId, before.name);
        db.prepare(
          `UPDATE financial_transactions SET subcategory = ? WHERE deleted_at IS NOT NULL AND subcategory_id = ?`
        ).run(nextName, id);
      } else {
        for (const target of SCOPE_TARGETS[scope] || []) {
          const extra = target.extraWhere ? ` AND ${target.extraWhere}` : '';
          db.prepare(
            `UPDATE ${target.table}
             SET ${target.nameColumn} = ?, ${target.idColumn} = ?, updated_at = ?
             WHERE deleted_at IS NULL${extra}
               AND (${target.idColumn} = ? OR (${target.idColumn} IS NULL AND LOWER(${target.nameColumn}) = LOWER(?)))`
          ).run(nextName, id, ts, id, before.name);
          db.prepare(
            `UPDATE ${target.table}
             SET ${target.nameColumn} = ?
             WHERE deleted_at IS NOT NULL${extra} AND ${target.idColumn} = ?`
          ).run(nextName, id);
        }
        if (scope === 'other-skills' || scope === 'resources') {
          db.prepare('UPDATE custom_categories SET name = ? WHERE id = ?').run(nextName, id);
        }
      }
    }

    // If a subcategory was moved to a different parent, update matching transactions' parent category too
    if (nextParentId && before.parentId && nextParentId !== before.parentId && (scope === 'expense' || scope === 'income')) {
      const newParentRow = db.prepare('SELECT name FROM categories WHERE id = ?').get(nextParentId) as { name: string } | undefined;
      if (newParentRow) {
        db.prepare(
          `UPDATE financial_transactions SET category_id = ?, category = ?, updated_at = ? WHERE subcategory_id = ? AND deleted_at IS NULL`
        ).run(nextParentId, newParentRow.name, ts, id);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const afterRow = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown>;
  const after = mapCategoryRow(afterRow, computeCategoryUsageCount(db, scope, id, nextName, nextParentId));

  const actionDesc =
    nextName !== before.name
      ? `Renamed category "${before.name}" -> "${nextName}"`
      : nextArchived !== (before.archived ? 1 : 0)
        ? `${nextArchived ? 'Archived' : 'Unarchived'} category "${nextName}"`
        : `Updated category "${nextName}"`;

  logChange(
    CATEGORY_SCOPE_META[scope].moduleLabel,
    'update',
    'category',
    id,
    actionDesc,
    before,
    after,
    true
  );
  return after;
}

export function previewCategoryMerge(
  db: DatabaseSync,
  sourceId: string,
  targetId: string
): {
  source: CategoryRecord;
  target: CategoryRecord;
  affectedTransactions: number;
  affectedSubcategories: number;
  compatible: boolean;
  reason: string | null;
} {
  if (sourceId === targetId) {
    throw new ServiceError(400, 'VALIDATION', 'Source and target category must be different.');
  }
  const sRow = db.prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL').get(sourceId) as Record<string, unknown> | undefined;
  const tRow = db.prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL').get(targetId) as Record<string, unknown> | undefined;
  if (!sRow || !tRow) throw new ServiceError(404, 'NOT_FOUND', 'Category not found.');

  const source = mapCategoryRow(sRow, computeCategoryUsageCount(db, String(sRow.scope) as CategoryScope, sourceId, String(sRow.name), sRow.parent_id ? String(sRow.parent_id) : null));
  const target = mapCategoryRow(tRow, computeCategoryUsageCount(db, String(tRow.scope) as CategoryScope, targetId, String(tRow.name), tRow.parent_id ? String(tRow.parent_id) : null));

  let reason: string | null = null;
  if (source.scope !== target.scope) reason = 'Categories must be in the same scope to merge.';
  else if (source.isSystemLocked) reason = 'System fallback categories cannot be merged away.';
  else if (Boolean(source.parentId) !== Boolean(target.parentId)) reason = 'Top-level categories can only merge with top-level categories, and subcategories with subcategories.';

  const affectedSubcategories = source.parentId
    ? 0
    : (db.prepare('SELECT COUNT(*) as c FROM categories WHERE parent_id = ? AND deleted_at IS NULL').get(sourceId) as { c: number }).c;

  return {
    source,
    target,
    affectedTransactions: source.usageCount || 0,
    affectedSubcategories,
    compatible: reason === null,
    reason,
  };
}

export function mergeCategory(
  db: DatabaseSync,
  logChange: BatchLogFn,
  sourceId: string,
  targetId: string
): { merged: true; movedTransactions: number; movedSubcategories: number; target: CategoryRecord } {
  const preview = previewCategoryMerge(db, sourceId, targetId);
  if (!preview.compatible) {
    throw new ServiceError(400, 'MERGE_INCOMPATIBLE', preview.reason || 'Categories cannot be merged.');
  }
  const { source, target } = preview;
  const ts = nowIso();
  let movedTransactions = 0;
  let movedSubcategories = 0;

  db.exec('BEGIN;');
  try {
    if (source.parentId && target.parentId) {
      // Subcategory -> Subcategory merge
      const targetParent = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(target.parentId) as { id: string; name: string };
      const res = db
        .prepare(
          `UPDATE financial_transactions
           SET category_id = ?, category = ?, subcategory_id = ?, subcategory = ?, updated_at = ?
           WHERE deleted_at IS NULL
             AND (subcategory_id = ? OR (subcategory_id IS NULL AND category_id = ? AND LOWER(subcategory) = LOWER(?)))`
        )
        .run(targetParent.id, targetParent.name, target.id, target.name, ts, source.id, source.parentId, source.name);
      movedTransactions = Number(res.changes || 0);
    } else {
      // Top-level -> Top-level merge
      for (const t of SCOPE_TARGETS[source.scope] || []) {
        const extra = t.extraWhere ? ` AND ${t.extraWhere}` : '';
        const res = db
          .prepare(
            `UPDATE ${t.table}
             SET ${t.idColumn} = ?, ${t.nameColumn} = ?, updated_at = ?
             WHERE deleted_at IS NULL${extra}
               AND (${t.idColumn} = ? OR (${t.idColumn} IS NULL AND LOWER(${t.nameColumn}) = LOWER(?)))`
          )
          .run(target.id, target.name, ts, source.id, source.name);
        movedTransactions += Number(res.changes || 0);
      }
      // Move child subcategories (avoiding name collisions under target)
      const childRows = db
        .prepare('SELECT id, name FROM categories WHERE parent_id = ? AND deleted_at IS NULL')
        .all(source.id) as Array<{ id: string; name: string }>;
      for (const child of childRows) {
        const collision = db
          .prepare('SELECT id, name FROM categories WHERE scope = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
          .get(source.scope, target.id, child.name) as { id: string; name: string } | undefined;
        if (collision) {
          db.prepare('UPDATE financial_transactions SET subcategory_id = ?, subcategory = ?, updated_at = ? WHERE subcategory_id = ? AND deleted_at IS NULL').run(
            collision.id,
            collision.name,
            ts,
            child.id
          );
          db.prepare('UPDATE categories SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, child.id);
        } else {
          db.prepare('UPDATE categories SET parent_id = ?, updated_at = ? WHERE id = ?').run(target.id, ts, child.id);
        }
        movedSubcategories += 1;
      }
    }

    db.prepare('UPDATE categories SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, source.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    CATEGORY_SCOPE_META[source.scope].moduleLabel,
    'merge',
    'category',
    source.id,
    `Merged "${source.name}" into "${target.name}" (${movedTransactions} record(s) reassigned)`,
    source,
    { targetId: target.id, movedTransactions, movedSubcategories },
    false
  );

  const refreshedTarget = mapCategoryRow(
    db.prepare('SELECT * FROM categories WHERE id = ?').get(target.id) as Record<string, unknown>,
    computeCategoryUsageCount(db, target.scope, target.id, target.name, target.parentId)
  );
  return { merged: true, movedTransactions, movedSubcategories, target: refreshedTarget };
}

export function reorderCategories(
  db: DatabaseSync,
  logChange: BatchLogFn,
  scope: CategoryScope,
  orderedIds: string[]
): CategoryRecord[] {
  if (!isValidCategoryScope(scope)) {
    throw new ServiceError(400, 'INVALID_SCOPE', 'Invalid category scope.');
  }
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'orderedIds must be a non-empty array.');
  }
  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    let idx = 0;
    for (const cid of orderedIds) {
      const row = db
        .prepare('SELECT id FROM categories WHERE id = ? AND scope = ? AND deleted_at IS NULL')
        .get(cid, scope) as { id: string } | undefined;
      if (row) {
        db.prepare('UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ?').run(idx * 10, ts, cid);
        idx += 1;
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  logChange(
    CATEGORY_SCOPE_META[scope].moduleLabel,
    'reorder',
    'category',
    scope,
    `Reordered ${CATEGORY_SCOPE_META[scope].label}`,
    null,
    { scope, orderedIds },
    false
  );
  return listCategories(db, { scope, includeArchived: true });
}

export function getCategoryImpact(db: DatabaseSync, id: string): CategoryImpact {
  const row = db
    .prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Category not found.');
  }

  const scope = String(row.scope) as CategoryScope;
  const cat = mapCategoryRow(row);
  const targets = SCOPE_TARGETS[scope] || [];
  const breakdown: CategoryImpact['affectedBreakdown'] = [];
  let totalDependents = 0;

  for (const t of targets) {
    const extra = t.extraWhere ? ` AND ${t.extraWhere}` : '';
    const count = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM ${t.table}
           WHERE deleted_at IS NULL${extra}
             AND (${t.idColumn} = ? OR (${t.idColumn} IS NULL AND LOWER(${t.nameColumn}) = LOWER(?)))`
        )
        .get(cat.id, cat.name) as { c: number }
    ).c;
    if (count > 0) {
      breakdown.push({
        moduleLabel: t.moduleLabel,
        table: t.table,
        count,
      });
      totalDependents += count;
    }
  }

  const reassignmentOptions = listCategories(db, {
    scope,
    includeArchived: false,
    includeUsage: false,
  }).filter((c) => c.id !== id && c.internalKey !== 'uncategorized');

  return {
    category: cat,
    totalDependents,
    affectedBreakdown: breakdown,
    isSystemLocked: cat.isSystemLocked,
    systemReason: cat.systemReason,
    isFinancialHistoryProtected: CATEGORY_SCOPE_META[scope].isFinancialHistoryProtected,
    reassignmentOptions,
  };
}

export function deleteCategory(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  opts: {
    mode?: 'uncategorized' | 'reassign' | 'archive' | 'delete_dependents';
    targetCategoryId?: string;
    confirmDependents?: boolean;
  } = {}
): {
  ok: true;
  action: string;
  batchId: string | null;
  affectedCount: number;
  category: CategoryRecord;
} {
  const impact = getCategoryImpact(db, id);
  const cat = impact.category;

  if (cat.isSystemLocked) {
    throw new ServiceError(
      409,
      'SYSTEM_LOCKED',
      cat.systemReason || UNCATEGORIZED_SYSTEM_REASON
    );
  }

  const mode = opts.mode || (impact.totalDependents === 0 ? 'uncategorized' : 'uncategorized');

  if (mode === 'archive') {
    const updated = updateCategory(db, logChange, id, { archived: true });
    return { ok: true, action: 'archived', batchId: null, affectedCount: impact.totalDependents, category: updated };
  }

  if (mode === 'delete_dependents') {
    if (!opts.confirmDependents) {
      throw new ServiceError(
        400,
        'CONFIRMATION_REQUIRED',
        'Deleting dependent records requires explicit additional confirmation.'
      );
    }
    if (impact.isFinancialHistoryProtected) {
      const hasTx = impact.affectedBreakdown.some((b) => b.table === 'financial_transactions' && b.count > 0);
      if (hasTx) {
        throw new ServiceError(
          409,
          'FINANCIAL_HISTORY_PROTECTED',
          'Financial transactions cannot be cascade-deleted through category deletion. Reassign them, move them to Uncategorized, or archive this category.'
        );
      }
    }
  }

  let destCategory: CategoryRecord | null = null;
  if (mode === 'reassign') {
    if (!opts.targetCategoryId || opts.targetCategoryId === id) {
      throw new ServiceError(400, 'INVALID_TARGET', 'Choose a different active category in the same scope for reassignment.');
    }
    destCategory = resolveActiveCategory(db, cat.scope, {
      categoryId: opts.targetCategoryId,
      allowArchivedForExisting: false,
    });
    if (!destCategory) {
      throw new ServiceError(400, 'INVALID_TARGET', 'Target category not found.');
    }
  } else if (mode === 'uncategorized') {
    destCategory = getUncategorizedCategory(db, cat.scope);
  }

  const batchId = newId();
  const ts = nowIso();
  const targets = SCOPE_TARGETS[cat.scope] || [];
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [
    { entityType: 'category', id: cat.id, title: cat.name },
  ];
  let affectedCount = 0;

  db.exec('BEGIN;');
  try {
    for (const t of targets) {
      const extra = t.extraWhere ? ` AND ${t.extraWhere}` : '';
      const rows = db
        .prepare(
          `SELECT id, ${t.idColumn} as prev_id, ${t.nameColumn} as prev_name, created_at, updated_at
           FROM ${t.table}
           WHERE deleted_at IS NULL${extra}
             AND (${t.idColumn} = ? OR (${t.idColumn} IS NULL AND LOWER(${t.nameColumn}) = LOWER(?)))`
        )
        .all(cat.id, cat.name) as Array<{
        id: string;
        prev_id: string | null;
        prev_name: string | null;
        created_at: string;
        updated_at: string | null;
      }>;

      for (const r of rows) {
        affectedCount += 1;
        if (mode === 'delete_dependents') {
          db.prepare(
            `UPDATE ${t.table} SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?`
          ).run(ts, batchId, ts, r.id);

          const entityMap: Record<string, string> = {
            projects: 'project',
            learning_items: 'learning_item',
            resources: 'resource',
            inventory_items: 'inventory_item',
            planner_activities: 'activity',
            habits: 'habit',
            subscriptions: 'subscription',
          };
          const et = entityMap[t.table];
          if (et) {
            batchItems.push({ entityType: et, id: r.id, title: r.prev_name || 'Record' });
          }

          db.prepare(
            `INSERT INTO category_deletion_journal (
              id, batch_id, category_id, category_scope, category_name, target_table, record_id,
              action, prev_category_id, prev_category_name, new_category_id, new_category_name,
              prev_record_updated_at, restored_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'soft_deleted', ?, ?, NULL, NULL, ?, NULL, ?)`
          ).run(
            newId(),
            batchId,
            cat.id,
            cat.scope,
            cat.name,
            t.table,
            r.id,
            r.prev_id || cat.id,
            r.prev_name || cat.name,
            ts,
            ts
          );
        } else if (destCategory) {
          db.prepare(
            `UPDATE ${t.table} SET ${t.idColumn} = ?, ${t.nameColumn} = ?, updated_at = ? WHERE id = ?`
          ).run(destCategory.id, destCategory.name, ts, r.id);

          db.prepare(
            `INSERT INTO category_deletion_journal (
              id, batch_id, category_id, category_scope, category_name, target_table, record_id,
              action, prev_category_id, prev_category_name, new_category_id, new_category_name,
              prev_record_updated_at, restored_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
          ).run(
            newId(),
            batchId,
            cat.id,
            cat.scope,
            cat.name,
            t.table,
            r.id,
            mode === 'reassign' ? 'reassigned' : 'uncategorized',
            r.prev_id || cat.id,
            r.prev_name || cat.name,
            destCategory.id,
            destCategory.name,
            ts,
            ts
          );
        }
      }
    }

    // Soft-delete category & record seed registry user_deleted = 1 so it is NEVER resurrected
    db.prepare(
      'UPDATE categories SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    ).run(ts, batchId, ts, cat.id);
    db.prepare('UPDATE category_seed_registry SET user_deleted = 1 WHERE category_id = ?').run(cat.id);
    if (cat.scope === 'other-skills' || cat.scope === 'resources') {
      db.prepare('DELETE FROM custom_categories WHERE id = ?').run(cat.id);
    }

    const summary =
      affectedCount > 0 && mode !== 'delete_dependents' && destCategory
        ? `Moved category "${cat.name}" to Recycle Bin (${affectedCount} item${affectedCount === 1 ? '' : 's'} moved to ${destCategory.name})`
        : affectedCount > 0
          ? `Moved category "${cat.name}" and ${affectedCount} item${affectedCount === 1 ? '' : 's'} to Recycle Bin`
          : `Moved category "${cat.name}" to Recycle Bin`;

    db.prepare(
      'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
    ).run(batchId, CATEGORY_SCOPE_META[cat.scope].moduleLabel, summary, JSON.stringify(batchItems), ts);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    CATEGORY_SCOPE_META[cat.scope].moduleLabel,
    'delete',
    'category',
    cat.id,
    `Moved category "${cat.name}" to Recycle Bin`,
    cat,
    { batchId, mode, targetCategoryId: destCategory?.id || null, affectedCount },
    true,
    batchId
  );

  return {
    ok: true,
    action: mode,
    batchId,
    affectedCount,
    category: { ...cat, deletedAt: ts },
  };
}

export function previewRestoreDefaults(db: DatabaseSync, scope?: CategoryScope): RestoreDefaultsPreview {
  const specs = scope
    ? DEFAULT_CATEGORY_SPECS.filter((s) => s.scope === scope)
    : DEFAULT_CATEGORY_SPECS;

  const toCreate: RestoreDefaultsPreview['toCreate'] = [];
  const toRestore: RestoreDefaultsPreview['toRestore'] = [];
  const skippedDuplicates: RestoreDefaultsPreview['skippedDuplicates'] = [];
  let alreadyPresentCount = 0;

  for (const spec of specs) {
    const reg = db
      .prepare('SELECT category_id FROM category_seed_registry WHERE seed_key = ?')
      .get(spec.seedKey) as { category_id: string } | undefined;

    const catRow = reg
      ? (db.prepare('SELECT id, name, archived, deleted_at FROM categories WHERE id = ?').get(reg.category_id) as
          | { id: string; name: string; archived: number; deleted_at: string | null }
          | undefined)
      : undefined;

    if (catRow && !catRow.deleted_at && !catRow.archived) {
      alreadyPresentCount += 1;
      continue;
    }

    // Check active duplicate by default name (could be a custom category the user created!)
    const activeSameName = db
      .prepare('SELECT id, name FROM categories WHERE scope = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
      .get(spec.scope, spec.name) as { id: string; name: string } | undefined;

    if (catRow && !catRow.deleted_at && catRow.archived) {
      // Archived default: eligible to unarchive without duplicating
      toRestore.push({ id: catRow.id, scope: spec.scope, name: catRow.name });
      continue;
    }

    if (catRow && catRow.deleted_at) {
      if (activeSameName) {
        skippedDuplicates.push({
          scope: spec.scope,
          name: spec.name,
          reason: `Active category "${activeSameName.name}" already uses this name.`,
        });
      } else {
        toRestore.push({ id: catRow.id, scope: spec.scope, name: catRow.name });
      }
      continue;
    }

    // Never created or permanently purged
    if (activeSameName) {
      skippedDuplicates.push({
        scope: spec.scope,
        name: spec.name,
        reason: `Active category "${activeSameName.name}" already uses this name.`,
      });
    } else {
      toCreate.push({ seedKey: spec.seedKey, scope: spec.scope, name: spec.name });
    }
  }

  return {
    scope: scope || 'all',
    toCreate,
    toRestore,
    skippedDuplicates,
    alreadyPresentCount,
  };
}

export function restoreDefaults(
  db: DatabaseSync,
  logChange: BatchLogFn,
  scope?: CategoryScope
): { createdCount: number; restoredCount: number; skippedCount: number } {
  const preview = previewRestoreDefaults(db, scope);
  const ts = nowIso();
  let createdCount = 0;
  let restoredCount = 0;

  db.exec('BEGIN;');
  try {
    for (const item of preview.toRestore) {
      db.prepare(
        'UPDATE categories SET deleted_at = NULL, delete_batch_id = NULL, archived = 0, updated_at = ? WHERE id = ?'
      ).run(ts, item.id);
      db.prepare('UPDATE category_seed_registry SET user_deleted = 0 WHERE category_id = ?').run(item.id);
      restoredCount += 1;
    }

    for (const item of preview.toCreate) {
      const spec = DEFAULT_CATEGORY_SPECS.find((s) => s.seedKey === item.seedKey);
      if (!spec) continue;
      const newCatId = newId();
      db.prepare(
        `INSERT INTO categories (
          id, scope, name, internal_key, is_default, is_system_locked, system_reason,
          archived, sort_order, color, icon, created_at, updated_at, deleted_at, delete_batch_id
        ) VALUES (?, ?, ?, ?, 1, ?, ?, 0, ?, '', '', ?, ?, NULL, NULL)`
      ).run(
        newCatId,
        spec.scope,
        spec.name,
        spec.internalKey,
        spec.isSystemLocked ? 1 : 0,
        spec.systemReason,
        spec.sortOrder,
        ts,
        ts
      );
      db.prepare(
        `INSERT INTO category_seed_registry (seed_key, scope, default_name, internal_key, category_id, seeded_at, user_deleted)
         VALUES (?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT(seed_key) DO UPDATE SET category_id = excluded.category_id, user_deleted = 0, seeded_at = excluded.seeded_at`
      ).run(spec.seedKey, spec.scope, spec.name, spec.internalKey, newCatId, ts);
      createdCount += 1;
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    'Settings',
    'restore_defaults',
    'category',
    scope || 'all',
    `Restored default categories (${createdCount} created, ${restoredCount} restored)`,
    preview,
    { createdCount, restoredCount },
    false
  );

  return {
    createdCount,
    restoredCount,
    skippedCount: preview.skippedDuplicates.length,
  };
}
