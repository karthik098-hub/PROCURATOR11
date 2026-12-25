import type { DatabaseSync } from 'node:sqlite';
import {
  computeUnitAndTotalPaise,
  inventoryCsvSafeCell,
  parseDecimalToMinorUnits,
  parseInventoryCsvToPayload,
  parseUntrustedInventoryImport,
  scoreInventoryItemMatch,
  type InventoryImportParseResult,
  type PortableInventoryItem,
  type PortableInventoryPayload,
  type PortableStockEntry,
  INVENTORY_PORTABLE_FORMAT,
  INVENTORY_PORTABLE_SCHEMA_VERSION,
} from '../shared/inventoryEngine';
import { normalizeNoteDocument } from '../shared/noteLayout';
import type {
  InventoryAllocationStatus,
  InventoryImportBatchRecord,
  InventoryItem,
  InventoryItemMode,
  InventoryMovement,
  InventoryMovementType,
  InventoryPriceBasis,
  InventoryProjectAllocation,
  InventorySearchResult,
  InventoryStockLot,
  InventoryToolbox,
} from '../shared/types';
import { resolveActiveCategory, ServiceError } from './categoryService';
import { removeAllComponentNoteLinksForComponent } from './componentNotesService';
import { newId, nowIso } from './db';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function specsObjectToArray(obj: Record<string, string> | undefined): Array<{ key: string; value: string; unit: string }> {
  if (!obj) return [];
  return Object.entries(obj).map(([key, value]) => ({ key, value: String(value), unit: '' }));
}

function specsArrayToObject(arr: Array<{ key: string; value: string; unit?: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of arr || []) {
    if (!s || !s.key) continue;
    out[s.key] = s.unit ? `${s.value} ${s.unit}`.trim() : String(s.value ?? '');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Toolbox Tree Resolution & Cycle Safety
// ---------------------------------------------------------------------------

interface ToolboxRow {
  id: string;
  name: string;
  parent_id: string | null;
  storage_type: string;
  location_note: string;
  bin_label: string;
  description: string;
  color: string;
  icon: string;
  image_file_id: string | null;
  favorite: number;
  archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export function buildToolboxPathMap(db: DatabaseSync): Map<string, { pathNames: string[]; pathText: string; row: ToolboxRow }> {
  const rows = db
    .prepare('SELECT * FROM inventory_toolboxes WHERE deleted_at IS NULL ORDER BY sort_order ASC, name ASC')
    .all() as unknown as ToolboxRow[];
  const byId = new Map<string, ToolboxRow>();
  for (const r of rows) byId.set(r.id, r);

  const out = new Map<string, { pathNames: string[]; pathText: string; row: ToolboxRow }>();
  const resolvePath = (id: string): string[] => {
    const names: string[] = [];
    const seen = new Set<string>();
    let cur: string | null = id;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const r = byId.get(cur);
      if (!r) break;
      names.unshift(r.name);
      cur = r.parent_id;
    }
    return names;
  };

  for (const r of rows) {
    const pathNames = resolvePath(r.id);
    out.set(r.id, { pathNames, pathText: pathNames.join(' / '), row: r });
  }
  return out;
}

function getDescendantToolboxIds(db: DatabaseSync, rootId: string): Set<string> {
  const rows = db
    .prepare('SELECT id, parent_id FROM inventory_toolboxes WHERE deleted_at IS NULL')
    .all() as Array<{ id: string; parent_id: string | null }>;
  const childrenMap = new Map<string, string[]>();
  for (const r of rows) {
    if (r.parent_id) {
      const list = childrenMap.get(r.parent_id) || [];
      list.push(r.id);
      childrenMap.set(r.parent_id, list);
    }
  }
  const visited = new Set<string>();
  const stack = [...(childrenMap.get(rootId) || [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const kids = childrenMap.get(cur) || [];
    for (const k of kids) stack.push(k);
  }
  return visited;
}

function assertValidToolboxParent(db: DatabaseSync, toolboxId: string | null, parentId: string | null): void {
  if (!parentId) return;
  if (toolboxId && parentId === toolboxId) {
    throw new ServiceError(400, 'TOOLBOX_CYCLE', 'A toolbox cannot be its own parent.');
  }
  const target = db
    .prepare('SELECT id FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
    .get(parentId) as { id: string } | undefined;
  if (!target) {
    throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Parent toolbox does not exist.');
  }
  if (toolboxId) {
    const descendants = getDescendantToolboxIds(db, toolboxId);
    if (descendants.has(parentId)) {
      throw new ServiceError(400, 'TOOLBOX_CYCLE', 'Cannot move a toolbox inside one of its own descendants.');
    }
  }
}

export function listToolboxes(
  db: DatabaseSync,
  opts: { includeArchived?: boolean } = {}
): InventoryToolbox[] {
  const pathMap = buildToolboxPathMap(db);
  const rows = Array.from(pathMap.values())
    .map((x) => x.row)
    .filter((r) => opts.includeArchived || !r.archived);

  // Aggregate direct counts & values from physical stock lots (never counting parent Multiple groups!)
  const lotRows = db
    .prepare(
      `SELECT l.*, i.item_mode, i.quantity_unknown, i.price_unknown, i.unit_price_paise
       FROM inventory_stock_lots l
       JOIN inventory_items i ON i.id = l.item_id AND i.deleted_at IS NULL
       WHERE l.deleted_at IS NULL AND i.item_mode != 'multiple'`
    )
    .all() as Array<{
    item_id: string;
    toolbox_id: string | null;
    quantity: number | null;
    unit_cost_paise: number | null;
    total_cost_paise: number | null;
    quantity_unknown: number;
    price_unknown: number;
    unit_price_paise: number;
  }>;

  const itemDirectBoxMap = db
    .prepare(`SELECT id, toolbox_id, item_mode FROM inventory_items WHERE deleted_at IS NULL AND item_mode != 'multiple'`)
    .all() as Array<{ id: string; toolbox_id: string | null; item_mode: string }>;

  const directItemsByBox = new Map<string, Set<string>>();
  const directPiecesByBox = new Map<string, number>();
  const directValueByBox = new Map<string, number>();
  const directUnknownPriceByBox = new Map<string, number>();
  const directUnknownQtyByBox = new Map<string, number>();

  for (const it of itemDirectBoxMap) {
    if (!it.toolbox_id) continue;
    const s = directItemsByBox.get(it.toolbox_id) || new Set<string>();
    s.add(it.id);
    directItemsByBox.set(it.toolbox_id, s);
  }

  for (const l of lotRows) {
    if (!l.toolbox_id) continue;
    const s = directItemsByBox.get(l.toolbox_id) || new Set<string>();
    s.add(l.item_id);
    directItemsByBox.set(l.toolbox_id, s);

    if (l.quantity === null || l.quantity === undefined) {
      directUnknownQtyByBox.set(l.toolbox_id, (directUnknownQtyByBox.get(l.toolbox_id) || 0) + 1);
    } else {
      const q = Math.max(0, Number(l.quantity));
      directPiecesByBox.set(l.toolbox_id, (directPiecesByBox.get(l.toolbox_id) || 0) + q);
      if (l.total_cost_paise !== null && l.total_cost_paise !== undefined) {
        directValueByBox.set(l.toolbox_id, (directValueByBox.get(l.toolbox_id) || 0) + Number(l.total_cost_paise));
      } else if (l.unit_cost_paise !== null && l.unit_cost_paise !== undefined) {
        directValueByBox.set(l.toolbox_id, (directValueByBox.get(l.toolbox_id) || 0) + Math.round(q * Number(l.unit_cost_paise)));
      } else if (l.price_unknown) {
        directUnknownPriceByBox.set(l.toolbox_id, (directUnknownPriceByBox.get(l.toolbox_id) || 0) + 1);
      }
    }
  }

  const childrenCountByBox = new Map<string, number>();
  for (const r of rows) {
    if (r.parent_id) {
      childrenCountByBox.set(r.parent_id, (childrenCountByBox.get(r.parent_id) || 0) + 1);
    }
  }

  return rows.map((r) => {
    const desc = getDescendantToolboxIds(db, r.id);
    const scopeIds = [r.id, ...Array.from(desc)];
    const recItemSet = new Set<string>();
    let recPieces = 0;
    let recValue = 0;
    let recUnknownPrice = 0;
    let recUnknownQty = 0;

    for (const tid of scopeIds) {
      const ds = directItemsByBox.get(tid);
      if (ds) ds.forEach((id) => recItemSet.add(id));
      recPieces += directPiecesByBox.get(tid) || 0;
      recValue += directValueByBox.get(tid) || 0;
      recUnknownPrice += directUnknownPriceByBox.get(tid) || 0;
      recUnknownQty += directUnknownQtyByBox.get(tid) || 0;
    }

    const pInfo = pathMap.get(r.id)!;
    return {
      id: r.id,
      name: r.name,
      parentId: r.parent_id,
      storageType: r.storage_type || '',
      locationNote: r.location_note || '',
      binLabel: r.bin_label || '',
      description: r.description || '',
      color: r.color || '',
      icon: r.icon || '',
      imageFileId: r.image_file_id || null,
      favorite: Boolean(r.favorite),
      archived: Boolean(r.archived),
      sortOrder: Number(r.sort_order || 0),
      pathNames: pInfo.pathNames,
      pathText: pInfo.pathText,
      directItemCount: directItemsByBox.get(r.id)?.size || 0,
      recursiveItemCount: recItemSet.size,
      directPieceCount: directPiecesByBox.get(r.id) || 0,
      recursivePieceCount: recPieces,
      directValuePaise: directValueByBox.get(r.id) || 0,
      recursiveValuePaise: recValue,
      unknownPriceCount: recUnknownPrice,
      unknownQtyCount: recUnknownQty,
      childCount: childrenCountByBox.get(r.id) || 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    };
  });
}

export function createToolbox(
  db: DatabaseSync,
  input: {
    name: string;
    parentId?: string | null;
    storageType?: string;
    locationNote?: string;
    binLabel?: string;
    description?: string;
    color?: string;
    icon?: string;
    imageFileId?: string | null;
    favorite?: boolean;
  }
): InventoryToolbox {
  const name = String(input.name || '').trim();
  if (!name) {
    throw new ServiceError(400, 'VALIDATION', 'Toolbox name is required.');
  }
  const parentId = input.parentId ? String(input.parentId) : null;
  assertValidToolboxParent(db, null, parentId);
  const id = newId();
  const ts = nowIso();
  const maxSort = (
    db.prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM inventory_toolboxes WHERE deleted_at IS NULL').get() as {
      m: number;
    }
  ).m;
  db.prepare(
    `INSERT INTO inventory_toolboxes (
      id, name, parent_id, storage_type, location_note, bin_label, description,
      color, icon, image_file_id, favorite, archived, sort_order, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`
  ).run(
    id,
    name,
    parentId,
    String(input.storageType || '').trim(),
    String(input.locationNote || '').trim(),
    String(input.binLabel || '').trim(),
    String(input.description || '').trim(),
    String(input.color || '').trim(),
    String(input.icon || '').trim(),
    input.imageFileId ? String(input.imageFileId) : null,
    input.favorite ? 1 : 0,
    maxSort + 1,
    ts,
    ts
  );
  return listToolboxes(db, { includeArchived: true }).find((t) => t.id === id)!;
}

export function updateToolbox(
  db: DatabaseSync,
  id: string,
  patch: Partial<{
    name: string;
    parentId: string | null;
    storageType: string;
    locationNote: string;
    binLabel: string;
    description: string;
    color: string;
    icon: string;
    imageFileId: string | null;
    favorite: boolean;
    archived: boolean;
    sortOrder: number;
  }>
): InventoryToolbox {
  const existing = db
    .prepare('SELECT * FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
    .get(id) as unknown as ToolboxRow | undefined;
  if (!existing) {
    throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Toolbox not found.');
  }
  const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name;
  if (!nextName) {
    throw new ServiceError(400, 'VALIDATION', 'Toolbox name cannot be empty.');
  }
  const nextParentId =
    patch.parentId !== undefined ? (patch.parentId ? String(patch.parentId) : null) : existing.parent_id;
  if (nextParentId !== existing.parent_id) {
    assertValidToolboxParent(db, id, nextParentId);
  }
  const ts = nowIso();
  db.prepare(
    `UPDATE inventory_toolboxes SET
      name = ?, parent_id = ?, storage_type = ?, location_note = ?, bin_label = ?,
      description = ?, color = ?, icon = ?, image_file_id = ?, favorite = ?,
      archived = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextParentId,
    patch.storageType !== undefined ? String(patch.storageType).trim() : existing.storage_type,
    patch.locationNote !== undefined ? String(patch.locationNote).trim() : existing.location_note,
    patch.binLabel !== undefined ? String(patch.binLabel).trim() : existing.bin_label,
    patch.description !== undefined ? String(patch.description).trim() : existing.description,
    patch.color !== undefined ? String(patch.color).trim() : existing.color,
    patch.icon !== undefined ? String(patch.icon).trim() : existing.icon,
    patch.imageFileId !== undefined ? (patch.imageFileId ? String(patch.imageFileId) : null) : existing.image_file_id,
    patch.favorite !== undefined ? (patch.favorite ? 1 : 0) : existing.favorite,
    patch.archived !== undefined ? (patch.archived ? 1 : 0) : existing.archived,
    patch.sortOrder !== undefined ? Number(patch.sortOrder) : existing.sort_order,
    ts,
    id
  );
  return listToolboxes(db, { includeArchived: true }).find((t) => t.id === id)!;
}

export function duplicateToolboxEmptyStructure(db: DatabaseSync, rootId: string): InventoryToolbox {
  const all = db
    .prepare('SELECT * FROM inventory_toolboxes WHERE deleted_at IS NULL')
    .all() as unknown as ToolboxRow[];
  const byId = new Map(all.map((r) => [r.id, r]));
  const root = byId.get(rootId);
  if (!root) throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Toolbox not found.');

  let createdRootId = '';
  const ts = nowIso();
  const cloneNode = (node: ToolboxRow, newParentId: string | null, isRoot: boolean) => {
    const newTid = newId();
    if (isRoot) createdRootId = newTid;
    db.prepare(
      `INSERT INTO inventory_toolboxes (
        id, name, parent_id, storage_type, location_note, bin_label, description,
        color, icon, image_file_id, favorite, archived, sort_order, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?, ?, ?, NULL)`
    ).run(
      newTid,
      isRoot ? `${node.name} (Copy)` : node.name,
      newParentId,
      node.storage_type,
      node.location_note,
      node.bin_label,
      node.description,
      node.color,
      node.icon,
      node.sort_order,
      ts,
      ts
    );
    for (const child of all.filter((r) => r.parent_id === node.id)) {
      cloneNode(child, newTid, false);
    }
  };
  db.exec('BEGIN IMMEDIATE;');
  try {
    cloneNode(root, root.parent_id, true);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listToolboxes(db, { includeArchived: true }).find((t) => t.id === createdRootId)!;
}

export function deleteToolboxSafely(
  db: DatabaseSync,
  id: string,
  opts: { mode: 'move' | 'unassign'; targetToolboxId?: string | null }
): { deleted: true; movedItems: number; movedLots: number } {
  const existing = db
    .prepare('SELECT * FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
    .get(id) as unknown as ToolboxRow | undefined;
  if (!existing) throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Toolbox not found.');

  const destId = opts.mode === 'move' && opts.targetToolboxId ? String(opts.targetToolboxId) : null;
  if (destId) {
    assertValidToolboxParent(db, id, destId);
  }
  const ts = nowIso();
  let movedItems = 0;
  let movedLots = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    // Reparent direct child toolboxes to deleted toolbox's parent (never orphan descendants!)
    db.prepare('UPDATE inventory_toolboxes SET parent_id = ?, updated_at = ? WHERE parent_id = ? AND deleted_at IS NULL').run(
      existing.parent_id,
      ts,
      id
    );
    const resLots = db
      .prepare('UPDATE inventory_stock_lots SET toolbox_id = ?, updated_at = ? WHERE toolbox_id = ? AND deleted_at IS NULL')
      .run(destId, ts, id);
    movedLots = Number(resLots.changes || 0);
    const resItems = db
      .prepare('UPDATE inventory_items SET toolbox_id = ?, updated_at = ? WHERE toolbox_id = ? AND deleted_at IS NULL')
      .run(destId, ts, id);
    movedItems = Number(resItems.changes || 0);

    db.prepare('UPDATE inventory_toolboxes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { deleted: true, movedItems, movedLots };
}

// ---------------------------------------------------------------------------
// Stock Lots, Syncing Derived Item Totals & Movements Audit Trail
// ---------------------------------------------------------------------------

function mapStockLot(r: Record<string, unknown>, pathMap: Map<string, { pathNames: string[]; pathText: string }>): InventoryStockLot {
  const tid = r.toolbox_id ? String(r.toolbox_id) : null;
  const pInfo = tid ? pathMap.get(tid) : undefined;
  return {
    id: String(r.id),
    itemId: String(r.item_id),
    toolboxId: tid,
    toolboxPath: pInfo?.pathNames || [],
    toolboxPathText: pInfo?.pathText || '',
    binLabel: String(r.bin_label || ''),
    legacyLocationText: String(r.legacy_location_text || ''),
    quantity: r.quantity === null || r.quantity === undefined ? null : Number(r.quantity),
    reservedQuantity: Number(r.reserved_quantity || 0),
    unitCostPaise: r.unit_cost_paise === null || r.unit_cost_paise === undefined ? null : Number(r.unit_cost_paise),
    totalCostPaise: r.total_cost_paise === null || r.total_cost_paise === undefined ? null : Number(r.total_cost_paise),
    priceBasis: r.price_basis === 'total' ? 'total' : 'unit',
    currency: String(r.currency || 'INR'),
    supplier: String(r.supplier || ''),
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function syncItemTotalsFromLots(db: DatabaseSync, itemId: string): void {
  const lots = db
    .prepare('SELECT quantity, unit_cost_paise, toolbox_id, bin_label FROM inventory_stock_lots WHERE item_id = ? AND deleted_at IS NULL')
    .all(itemId) as Array<{
    quantity: number | null;
    unit_cost_paise: number | null;
    toolbox_id: string | null;
    bin_label: string;
  }>;
  if (lots.length === 0) return;
  let knownSum = 0;
  let anyKnown = false;
  let allUnknown = true;
  for (const l of lots) {
    if (l.quantity !== null && l.quantity !== undefined) {
      knownSum += Number(l.quantity);
      anyKnown = true;
      allUnknown = false;
    }
  }
  db.prepare('UPDATE inventory_items SET quantity = ?, quantity_unknown = ?, updated_at = ? WHERE id = ?').run(
    anyKnown ? Math.max(0, knownSum) : 0,
    allUnknown ? 1 : 0,
    nowIso(),
    itemId
  );
}

export function recordMovement(
  db: DatabaseSync,
  params: {
    itemId: string;
    movementType: InventoryMovementType;
    deltaQuantity: number | null;
    beforeQuantity: number | null;
    afterQuantity: number | null;
    fromToolboxId?: string | null;
    fromPathSnapshot?: string;
    toToolboxId?: string | null;
    toPathSnapshot?: string;
    date?: string;
    purpose?: string;
    projectId?: string | null;
    notes?: string;
    batchId?: string | null;
  }
): InventoryMovement {
  const id = newId();
  const ts = nowIso();
  const dStr = params.date || ts.slice(0, 10);
  db.prepare(
    `INSERT INTO inventory_movements (
      id, item_id, movement_type, delta_quantity, before_quantity, after_quantity,
      from_toolbox_id, from_path_snapshot, to_toolbox_id, to_path_snapshot,
      date, purpose, project_id, notes, batch_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.itemId,
    params.movementType,
    params.deltaQuantity,
    params.beforeQuantity,
    params.afterQuantity,
    params.fromToolboxId || null,
    params.fromPathSnapshot || '',
    params.toToolboxId || null,
    params.toPathSnapshot || '',
    dStr,
    params.purpose || '',
    params.projectId || null,
    params.notes || '',
    params.batchId || null,
    ts
  );
  return {
    id,
    itemId: params.itemId,
    movementType: params.movementType,
    deltaQuantity: params.deltaQuantity,
    beforeQuantity: params.beforeQuantity,
    afterQuantity: params.afterQuantity,
    fromToolboxId: params.fromToolboxId || null,
    fromPathSnapshot: params.fromPathSnapshot || '',
    toToolboxId: params.toToolboxId || null,
    toPathSnapshot: params.toPathSnapshot || '',
    date: dStr,
    purpose: params.purpose || '',
    projectId: params.projectId || null,
    notes: params.notes || '',
    batchId: params.batchId || null,
    createdAt: ts,
  };
}

export function listMovements(db: DatabaseSync, itemId?: string, limit = 100): InventoryMovement[] {
  const rows = itemId
    ? (db
        .prepare(
          `SELECT m.*, i.name AS item_name FROM inventory_movements m
           LEFT JOIN inventory_items i ON i.id = m.item_id
           WHERE m.item_id = ? ORDER BY m.created_at DESC LIMIT ?`
        )
        .all(itemId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT m.*, i.name AS item_name FROM inventory_movements m
           LEFT JOIN inventory_items i ON i.id = m.item_id
           ORDER BY m.created_at DESC LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    itemId: String(r.item_id),
    itemName: r.item_name ? String(r.item_name) : undefined,
    movementType: String(r.movement_type) as InventoryMovementType,
    deltaQuantity: r.delta_quantity === null || r.delta_quantity === undefined ? null : Number(r.delta_quantity),
    beforeQuantity: r.before_quantity === null || r.before_quantity === undefined ? null : Number(r.before_quantity),
    afterQuantity: r.after_quantity === null || r.after_quantity === undefined ? null : Number(r.after_quantity),
    fromToolboxId: r.from_toolbox_id ? String(r.from_toolbox_id) : null,
    fromPathSnapshot: String(r.from_path_snapshot || ''),
    toToolboxId: r.to_toolbox_id ? String(r.to_toolbox_id) : null,
    toPathSnapshot: String(r.to_path_snapshot || ''),
    date: String(r.date),
    purpose: String(r.purpose || ''),
    projectId: r.project_id ? String(r.project_id) : null,
    notes: String(r.notes || ''),
    batchId: r.batch_id ? String(r.batch_id) : null,
    createdAt: String(r.created_at),
  }));
}

// ---------------------------------------------------------------------------
// Full Inventory Item Mapping, CRUD, Groups, Variants & Editing Fix
// ---------------------------------------------------------------------------

export interface ItemAllocationStats {
  inProjectsQuantity: number;
  consumedQuantity: number;
  allocations: InventoryProjectAllocation[];
}

export function getAllocationStatsByItem(db: DatabaseSync): Map<string, ItemAllocationStats> {
  const out = new Map<string, ItemAllocationStats>();
  const rows = db
    .prepare(
      `SELECT a.*,
              p.title AS live_project_title, p.status AS live_project_status, p.deleted_at AS live_project_deleted_at,
              i.name AS item_name, i.model_type AS item_model_type, i.unit AS item_unit,
              i.parent_group_id, pg.name AS parent_group_name
       FROM inventory_project_allocations a
       LEFT JOIN projects p ON p.id = a.project_id
       LEFT JOIN inventory_items i ON i.id = a.item_id
       LEFT JOIN inventory_items pg ON pg.id = i.parent_group_id
       WHERE a.deleted_at IS NULL
       ORDER BY a.allocated_at DESC, a.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
  for (const r of rows) {
    const qty = Number(r.quantity || 0);
    const ret = Number(r.returned_quantity || 0);
    const con = Number(r.consumed_quantity || 0);
    const status = String(r.status || 'active') as InventoryAllocationStatus;
    const isHeld = status === 'active' || status === 'archived_project';
    const active = isHeld ? Math.max(0, round6(qty - ret - con)) : 0;
    const mapped: InventoryProjectAllocation = {
      id: String(r.id),
      itemId: String(r.item_id),
      itemName: r.item_name ? String(r.item_name) : undefined,
      itemModelType: r.item_model_type ? String(r.item_model_type) : undefined,
      itemUnit: r.item_unit ? String(r.item_unit) : undefined,
      parentGroupId: r.parent_group_id ? String(r.parent_group_id) : null,
      parentGroupName: r.parent_group_name ? String(r.parent_group_name) : null,
      projectId: String(r.project_id),
      projectTitle: String(r.live_project_title || r.project_title_snapshot || 'Deleted Project'),
      projectTitleSnapshot: String(r.project_title_snapshot || ''),
      projectStatus: r.live_project_status ? String(r.live_project_status) : undefined,
      projectDeleted: Boolean(r.live_project_deleted_at),
      stockLotId: r.stock_lot_id ? String(r.stock_lot_id) : null,
      toolboxId: r.toolbox_id ? String(r.toolbox_id) : null,
      toolboxPathSnapshot: String(r.toolbox_path_snapshot || ''),
      binLabelSnapshot: String(r.bin_label_snapshot || ''),
      quantity: qty,
      returnedQuantity: ret,
      consumedQuantity: con,
      activeQuantity: active,
      status,
      unitCostPaise: r.unit_cost_paise === null || r.unit_cost_paise === undefined ? null : Number(r.unit_cost_paise),
      currency: String(r.currency || 'INR'),
      operationId: r.operation_id ? String(r.operation_id) : null,
      notes: String(r.notes || ''),
      allocatedAt: String(r.allocated_at || r.created_at),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    };
    const stat = out.get(mapped.itemId) || {
      inProjectsQuantity: 0,
      consumedQuantity: 0,
      allocations: [],
    };
    if (isHeld) {
      stat.inProjectsQuantity = round6(stat.inProjectsQuantity + mapped.activeQuantity);
    }
    stat.consumedQuantity = round6(stat.consumedQuantity + mapped.consumedQuantity);
    stat.allocations.push(mapped);
    out.set(mapped.itemId, stat);
  }
  return out;
}

export function mapEnrichedInventoryItems(db: DatabaseSync, rows: Array<Record<string, unknown>>): InventoryItem[] {
  const pathMap = buildToolboxPathMap(db);
  const allocStatsByItem = getAllocationStatsByItem(db);
  const allLots = db
    .prepare('SELECT * FROM inventory_stock_lots WHERE deleted_at IS NULL')
    .all() as Array<Record<string, unknown>>;
  const lotsByItem = new Map<string, InventoryStockLot[]>();
  for (const lr of allLots) {
    const iid = String(lr.item_id);
    const list = lotsByItem.get(iid) || [];
    list.push(mapStockLot(lr, pathMap));
    lotsByItem.set(iid, list);
  }

  const groupNameById = new Map<string, string>();
  const variantStatsByGroup = new Map<
    string,
    { count: number; pieces: number; inProjects: number; consumed: number; anyKnownQty: boolean; unknownQty: number; knownValue: number; unknownPrice: number }
  >();

  for (const r of rows) {
    if (String(r.item_mode || 'single') === 'multiple') {
      groupNameById.set(String(r.id), String(r.name || ''));
    }
  }
  for (const r of rows) {
    const gid = r.parent_group_id ? String(r.parent_group_id) : null;
    if (!gid) continue;
    const st = variantStatsByGroup.get(gid) || {
      count: 0,
      pieces: 0,
      inProjects: 0,
      consumed: 0,
      anyKnownQty: false,
      unknownQty: 0,
      knownValue: 0,
      unknownPrice: 0,
    };
    st.count += 1;
    const varAlloc = allocStatsByItem.get(String(r.id));
    if (varAlloc) {
      st.inProjects = Math.round((st.inProjects + varAlloc.inProjectsQuantity) * 1e6) / 1e6;
      st.consumed = Math.round((st.consumed + varAlloc.consumedQuantity) * 1e6) / 1e6;
    }
    const qUnk = Boolean(Number(r.quantity_unknown || 0));
    const pUnk = Boolean(Number(r.price_unknown || 0));
    const lots = lotsByItem.get(String(r.id)) || [];
    if (lots.length > 0) {
      let itemKnownQty = 0;
      let itemHasKnownQty = false;
      for (const l of lots) {
        if (l.quantity === null) {
          st.unknownQty += 1;
        } else {
          itemHasKnownQty = true;
          itemKnownQty += l.quantity;
          if (l.totalCostPaise !== null) {
            st.knownValue += l.totalCostPaise;
          } else if (l.unitCostPaise !== null) {
            st.knownValue += Math.round(l.quantity * l.unitCostPaise);
          } else {
            const fallbackUnit = !pUnk && Number(r.unit_price_paise || 0) > 0 ? Number(r.unit_price_paise) : null;
            if (fallbackUnit !== null) {
              st.knownValue += Math.round(l.quantity * fallbackUnit);
            } else if (l.quantity > 0) {
              st.unknownPrice += 1;
            }
          }
        }
      }
      if (itemHasKnownQty) {
        st.anyKnownQty = true;
        st.pieces += itemKnownQty;
      }
    } else if (qUnk) {
      st.unknownQty += 1;
    } else {
      const q = Number(r.quantity || 0);
      st.anyKnownQty = true;
      st.pieces += q;
      if (r.batch_total_paise !== null && r.batch_total_paise !== undefined) {
        st.knownValue += Number(r.batch_total_paise);
      } else if (!pUnk && Number(r.unit_price_paise || 0) > 0) {
        st.knownValue += Math.round(q * Number(r.unit_price_paise));
      } else if (q > 0) {
        st.unknownPrice += 1;
      }
    }
    variantStatsByGroup.set(gid, st);
  }

  return rows.map((r) => {
    const id = String(r.id);
    const mode = (String(r.item_mode || 'single') as InventoryItemMode) || 'single';
    const tid = r.toolbox_id ? String(r.toolbox_id) : null;
    const pInfo = tid ? pathMap.get(tid) : undefined;
    const gid = r.parent_group_id ? String(r.parent_group_id) : null;
    const gStat = mode === 'multiple' ? variantStatsByGroup.get(id) : undefined;
    const lots = lotsByItem.get(id) || [];

    return {
      id,
      category: String(r.category || ''),
      categoryId: r.category_id ? String(r.category_id) : null,
      subcategoryId: r.subcategory_id ? String(r.subcategory_id) : null,
      subcategoryName: String(r.subcategory_name || ''),
      name: String(r.name),
      modelType: String(r.model_type || ''),
      quantity: Number(r.quantity || 0),
      quantityUnknown: Boolean(Number(r.quantity_unknown || 0)),
      unit: String(r.unit || 'pcs'),
      storageLocation: String(r.storage_location || ''),
      toolboxId: tid,
      toolboxPath: pInfo?.pathNames || [],
      toolboxPathText: pInfo?.pathText || '',
      binLabel: String(r.bin_label || ''),
      unitPricePaise: Number(r.unit_price_paise || 0),
      priceUnknown: Boolean(Number(r.price_unknown || 0)),
      priceBasis: r.price_basis === 'total' ? 'total' : 'unit',
      batchTotalPaise: r.batch_total_paise === null || r.batch_total_paise === undefined ? null : Number(r.batch_total_paise),
      currency: String(r.currency || 'INR'),
      itemMode: mode,
      parentGroupId: gid,
      parentGroupName: gid ? groupNameById.get(gid) || null : null,
      description: String(r.description || ''),
      condition: String(r.condition || ''),
      supplier: String(r.supplier || ''),
      lowStockThreshold: r.low_stock_threshold === null || r.low_stock_threshold === undefined ? null : Number(r.low_stock_threshold),
      favorite: Boolean(Number(r.favorite || 0)),
      archived: Boolean(Number(r.archived || 0)),
      tags: parseJsonSafe<string[]>(r.tags_json, []),
      imageFileId: r.image_file_id ? String(r.image_file_id) : null,
      sortOrder: Number(r.sort_order || 0),
      isAiUnverified: Boolean(Number(r.is_ai_unverified || 0)),
      externalRef: r.external_ref ? String(r.external_ref) : null,
      installed: Boolean(r.installed),
      version: String(r.version || ''),
      purpose: String(r.purpose || ''),
      websiteUrl: String(r.website_url || ''),
      licenseInfo: String(r.license_info || ''),
      specifications: parseJsonSafe(String(r.specifications_json), []),
      importantLinks: parseJsonSafe(String(r.important_links_json), []),
      notes: String(r.notes || ''),
      stockLots: lots,
      availableQuantity:
        mode === 'multiple'
          ? gStat?.anyKnownQty
            ? gStat.pieces
            : 0
          : lots.length > 0
            ? Math.round(lots.reduce((acc, l) => acc + (l.quantity !== null ? l.quantity : 0), 0) * 1e6) / 1e6
            : Boolean(Number(r.quantity_unknown || 0))
              ? 0
              : Number(r.quantity || 0),
      inProjectsQuantity:
        mode === 'multiple'
          ? gStat?.inProjects || 0
          : allocStatsByItem.get(id)?.inProjectsQuantity || 0,
      consumedQuantity:
        mode === 'multiple'
          ? gStat?.consumed || 0
          : allocStatsByItem.get(id)?.consumedQuantity || 0,
      totalTrackedQuantity:
        mode === 'multiple'
          ? Math.round(((gStat?.anyKnownQty ? gStat.pieces : 0) + (gStat?.inProjects || 0)) * 1e6) / 1e6
          : Math.round(
              ((lots.length > 0
                ? lots.reduce((acc, l) => acc + (l.quantity !== null ? l.quantity : 0), 0)
                : Boolean(Number(r.quantity_unknown || 0))
                  ? 0
                  : Number(r.quantity || 0)) +
                (allocStatsByItem.get(id)?.inProjectsQuantity || 0)) *
                1e6
            ) / 1e6,
      projectAllocations: mode === 'multiple' ? [] : allocStatsByItem.get(id)?.allocations || [],
      variantCount: gStat?.count ?? (mode === 'multiple' ? 0 : undefined),
      derivedPieceCount: mode === 'multiple' ? (gStat?.anyKnownQty ? gStat.pieces : gStat && gStat.count > 0 ? null : 0) : undefined,
      derivedKnownValuePaise: mode === 'multiple' ? (gStat?.knownValue || 0) : undefined,
      derivedUnknownPriceCount: mode === 'multiple' ? (gStat?.unknownPrice || 0) : undefined,
      derivedUnknownQtyCount: mode === 'multiple' ? (gStat?.unknownQty || 0) : undefined,
      createdAt: String(r.created_at),
      updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
      deletedAt: null,
    };
  });
}

export function listAllInventoryItems(db: DatabaseSync): InventoryItem[] {
  const rows = db
    .prepare('SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return mapEnrichedInventoryItems(db, rows);
}

export function getInventoryItemById(db: DatabaseSync, id: string): InventoryItem | null {
  const all = listAllInventoryItems(db);
  return all.find((x) => x.id === id) || null;
}

export function createInventoryItem(
  db: DatabaseSync,
  b: Record<string, unknown>
): InventoryItem {
  const mode: InventoryItemMode =
    b.itemMode === 'multiple' ? 'multiple' : b.itemMode === 'variant' ? 'variant' : 'single';
  const name = String(b.name || (mode === 'variant' ? b.modelType || '' : '')).trim();
  if (!name) {
    throw new ServiceError(400, 'VALIDATION', mode === 'multiple' ? 'Group name is required.' : 'Item name is required.');
  }

  // Optional category resolution — NEVER force a default category!
  let catName = '';
  let catId: string | null = null;
  if (b.categoryId || (b.category && String(b.category).trim())) {
    const rawCatName = b.category ? String(b.category).trim() : null;
    if (b.categoryId) {
      const catRec = resolveActiveCategory(db, 'inventory', {
        categoryId: String(b.categoryId),
        allowArchivedForExisting: true,
      });
      if (catRec) {
        catName = catRec.name;
        catId = catRec.id;
      }
    } else if (rawCatName && rawCatName.toLowerCase() !== 'uncategorized') {
      const catRec = resolveActiveCategory(db, 'inventory', { categoryName: rawCatName });
      catName = catRec ? catRec.name : rawCatName;
      catId = catRec ? catRec.id : null;
    }
  }

  const parentGroupId = b.parentGroupId ? String(b.parentGroupId) : null;
  let toolboxId = b.toolboxId ? String(b.toolboxId) : null;
  if (mode === 'variant' && parentGroupId) {
    const grp = db
      .prepare('SELECT id, category, category_id, toolbox_id FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
      .get(parentGroupId) as { id: string; category: string; category_id: string | null; toolbox_id: string | null } | undefined;
    if (!grp) throw new ServiceError(404, 'NOT_FOUND', 'Parent component group not found.');
    if (!catId && !catName && grp.category) {
      catName = grp.category;
      catId = grp.category_id;
    }
    if (b.toolboxId === undefined && grp.toolbox_id) {
      toolboxId = grp.toolbox_id;
    }
  }

  const qtyUnknown = b.quantity === null || Boolean(b.quantityUnknown);
  const rawQty = qtyUnknown ? 0 : Math.max(0, Number(b.quantity ?? 0));
  if (!qtyUnknown && (!Number.isFinite(rawQty) || rawQty < 0)) {
    throw new ServiceError(400, 'VALIDATION', 'Quantity cannot be negative.');
  }

  const priceBasis: InventoryPriceBasis = b.priceBasis === 'total' ? 'total' : 'unit';
  const priceUnknown = b.unitPricePaise === null && b.batchTotalPaise === null ? true : Boolean(b.priceUnknown);
  const rawUnitPaise =
    b.unitPricePaise !== undefined && b.unitPricePaise !== null
      ? Math.max(0, Math.round(Number(b.unitPricePaise)))
      : 0;
  const rawBatchTotal =
    b.batchTotalPaise !== undefined && b.batchTotalPaise !== null
      ? Math.max(0, Math.round(Number(b.batchTotalPaise)))
      : null;

  const computed = computeUnitAndTotalPaise(
    priceUnknown ? null : priceBasis === 'total' ? rawBatchTotal : rawUnitPaise,
    priceBasis,
    qtyUnknown ? null : rawQty
  );

  const id = newId();
  const ts = nowIso();
  const binLabel = b.binLabel !== undefined ? String(b.binLabel) : String(b.storageLocation || '');
  const storageLoc = b.storageLocation !== undefined ? String(b.storageLocation) : binLabel;
  const currency = String(b.currency || 'INR').trim().toUpperCase() || 'INR';

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO inventory_items (
        id, category, category_id, subcategory_id, subcategory_name, name, model_type,
        quantity, quantity_unknown, unit, storage_location, toolbox_id, bin_label,
        unit_price_paise, price_unknown, price_basis, batch_total_paise, currency,
        item_mode, parent_group_id, description, condition, supplier, low_stock_threshold,
        favorite, archived, tags_json, image_file_id, sort_order, external_ref, is_ai_unverified,
        installed, version, purpose, website_url, license_info, specifications_json, important_links_json, notes,
        created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      catName,
      catId,
      b.subcategoryId ? String(b.subcategoryId) : null,
      String(b.subcategoryName || ''),
      name,
      String(b.modelType || ''),
      mode === 'multiple' ? 0 : rawQty,
      mode === 'multiple' ? 0 : qtyUnknown ? 1 : 0,
      String(b.unit || 'pcs'),
      storageLoc,
      toolboxId,
      binLabel,
      computed.unitPaise ?? (priceUnknown ? 0 : rawUnitPaise),
      priceUnknown ? 1 : 0,
      priceBasis,
      priceBasis === 'total' ? rawBatchTotal : computed.totalPaise,
      currency,
      mode,
      parentGroupId,
      String(b.description || ''),
      String(b.condition || ''),
      String(b.supplier || ''),
      b.lowStockThreshold === null || b.lowStockThreshold === undefined || b.lowStockThreshold === ''
        ? null
        : Math.max(0, Number(b.lowStockThreshold)),
      b.favorite ? 1 : 0,
      b.archived ? 1 : 0,
      JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
      b.imageFileId ? String(b.imageFileId) : null,
      Number(b.sortOrder || 0),
      b.externalRef ? String(b.externalRef) : null,
      b.isAiUnverified ? 1 : 0,
      b.installed ? 1 : 0,
      String(b.version || ''),
      String(b.purpose || ''),
      String(b.websiteUrl || ''),
      String(b.licenseInfo || ''),
      JSON.stringify(b.specifications || []),
      JSON.stringify(b.importantLinks || []),
      String(b.notes || ''),
      ts,
      ts
    );

    // Create initial stock lot for Single or Variant (NEVER on parent Multiple group!)
    if (mode !== 'multiple') {
      const pathMap = buildToolboxPathMap(db);
      db.prepare(
        `INSERT INTO inventory_stock_lots (
          id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
          unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, '', ?, ?, NULL)`
      ).run(
        newId(),
        id,
        toolboxId,
        binLabel,
        storageLoc,
        qtyUnknown ? null : rawQty,
        priceUnknown ? null : computed.unitPaise,
        priceUnknown ? null : priceBasis === 'total' ? rawBatchTotal : null,
        priceBasis,
        currency,
        String(b.supplier || ''),
        ts,
        ts
      );
      if (!qtyUnknown && rawQty > 0) {
        recordMovement(db, {
          itemId: id,
          movementType: 'receive',
          deltaQuantity: rawQty,
          beforeQuantity: 0,
          afterQuantity: rawQty,
          toToolboxId: toolboxId,
          toPathSnapshot: toolboxId ? pathMap.get(toolboxId)?.pathText || '' : storageLoc || binLabel,
          purpose: 'Initial stock',
        });
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return getInventoryItemById(db, id)!;
}

/**
 * Authoritative edit pipeline for ALL inventory records (v2.10.8 legacy items, Single, Multiple groups, Variants).
 * Deliberately distinguishes omitted (preserve), null (clear/unknown), empty string (explicit blank), and 0 (zero stock/free).
 */
export function updateInventoryItemFull(
  db: DatabaseSync,
  id: string,
  b: Record<string, unknown>
): InventoryItem {
  const existing = db
    .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Inventory item not found.');
  }

  const nextName = b.name !== undefined ? String(b.name).trim() : String(existing.name);
  if (!nextName) {
    throw new ServiceError(400, 'VALIDATION', 'Name cannot be empty.');
  }

  // Category clearing/updating without forcing a default
  let nextCat = String(existing.category || '');
  let nextCatId = existing.category_id ? String(existing.category_id) : null;
  if (b.categoryId !== undefined || b.category !== undefined) {
    if (b.categoryId === null || (b.category === '' && !b.categoryId)) {
      nextCat = '';
      nextCatId = null;
    } else if (b.categoryId) {
      const catRec = resolveActiveCategory(db, 'inventory', {
        categoryId: String(b.categoryId),
        allowArchivedForExisting: true,
      });
      if (catRec) {
        nextCat = catRec.name;
        nextCatId = catRec.id;
      }
    } else if (b.category !== undefined) {
      const trimmed = String(b.category).trim();
      if (!trimmed || trimmed.toLowerCase() === 'uncategorized') {
        nextCat = '';
        nextCatId = null;
      } else {
        const catRec = resolveActiveCategory(db, 'inventory', {
          categoryName: trimmed,
          allowArchivedForExisting: true,
        });
        nextCat = catRec ? catRec.name : trimmed;
        nextCatId = catRec ? catRec.id : null;
      }
    }
  }

  const nextQtyUnknown =
    b.quantityUnknown !== undefined
      ? Boolean(b.quantityUnknown)
      : b.quantity === null
        ? true
        : b.quantity !== undefined
          ? false
          : Boolean(Number(existing.quantity_unknown || 0));
  const nextQty =
    b.quantity === null
      ? 0
      : b.quantity !== undefined
        ? Number(b.quantity)
        : Number(existing.quantity || 0);
  if (!nextQtyUnknown && (!Number.isFinite(nextQty) || nextQty < 0)) {
    throw new ServiceError(400, 'VALIDATION', 'Quantity cannot be negative.');
  }

  const nextPriceBasis: InventoryPriceBasis =
    b.priceBasis === 'total' || b.priceBasis === 'unit'
      ? b.priceBasis
      : existing.price_basis === 'total'
        ? 'total'
        : 'unit';

  const nextPriceUnknown =
    b.priceUnknown !== undefined
      ? Boolean(b.priceUnknown)
      : b.unitPricePaise === null && b.batchTotalPaise !== undefined
        ? b.batchTotalPaise === null
        : b.unitPricePaise === null
          ? true
          : b.unitPricePaise !== undefined || (b.batchTotalPaise !== undefined && b.batchTotalPaise !== null)
            ? false
            : Boolean(Number(existing.price_unknown || 0));

  let nextUnitPaise = Number(existing.unit_price_paise || 0);
  let nextBatchTotal: number | null =
    existing.batch_total_paise === null || existing.batch_total_paise === undefined
      ? null
      : Number(existing.batch_total_paise);

  if (nextPriceUnknown) {
    nextUnitPaise = 0;
    nextBatchTotal = null;
  } else {
    if (b.batchTotalPaise !== undefined) {
      nextBatchTotal = b.batchTotalPaise === null ? null : Math.max(0, Math.round(Number(b.batchTotalPaise)));
    }
    if (b.unitPricePaise !== undefined && b.unitPricePaise !== null) {
      nextUnitPaise = Math.max(0, Math.round(Number(b.unitPricePaise)));
    }
    if (nextPriceBasis === 'total' && b.batchTotalPaise !== undefined && nextBatchTotal !== null) {
      const calc = computeUnitAndTotalPaise(nextBatchTotal, 'total', nextQtyUnknown ? null : nextQty);
      if (calc.unitPaise !== null) nextUnitPaise = calc.unitPaise;
    } else if (nextPriceBasis === 'unit' && b.unitPricePaise !== undefined && b.unitPricePaise !== null) {
      nextBatchTotal = nextQtyUnknown ? null : Math.round(nextUnitPaise * nextQty);
    }
  }

  const nextToolboxId =
    b.toolboxId !== undefined ? (b.toolboxId ? String(b.toolboxId) : null) : existing.toolbox_id ? String(existing.toolbox_id) : null;
  if (nextToolboxId) {
    const tbExists = db
      .prepare('SELECT id FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
      .get(nextToolboxId);
    if (!tbExists) throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Selected toolbox does not exist.');
  }

  const nextBinLabel = b.binLabel !== undefined ? String(b.binLabel) : String(existing.bin_label || '');
  const nextStorageLoc =
    b.storageLocation !== undefined ? String(b.storageLocation) : String(existing.storage_location || '');
  const ts = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE inventory_items SET
        category = ?, category_id = ?, subcategory_id = ?, subcategory_name = ?,
        name = ?, model_type = ?, quantity = ?, quantity_unknown = ?, unit = ?,
        storage_location = ?, toolbox_id = ?, bin_label = ?,
        unit_price_paise = ?, price_unknown = ?, price_basis = ?, batch_total_paise = ?, currency = ?,
        description = ?, condition = ?, supplier = ?, low_stock_threshold = ?,
        favorite = ?, archived = ?, tags_json = ?, image_file_id = ?, is_ai_unverified = ?,
        installed = ?, version = ?, purpose = ?, website_url = ?, license_info = ?,
        specifications_json = ?, important_links_json = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextCat,
      nextCatId,
      b.subcategoryId !== undefined ? (b.subcategoryId ? String(b.subcategoryId) : null) : ((existing.subcategory_id as string | null) ?? null),
      b.subcategoryName !== undefined ? String(b.subcategoryName) : String(existing.subcategory_name || ''),
      nextName,
      b.modelType !== undefined ? String(b.modelType) : String(existing.model_type || ''),
      nextQty,
      nextQtyUnknown ? 1 : 0,
      b.unit !== undefined ? String(b.unit) : String(existing.unit || 'pcs'),
      nextStorageLoc,
      nextToolboxId,
      nextBinLabel,
      nextUnitPaise,
      nextPriceUnknown ? 1 : 0,
      nextPriceBasis,
      nextBatchTotal,
      b.currency !== undefined ? String(b.currency).trim().toUpperCase() || 'INR' : String(existing.currency || 'INR'),
      b.description !== undefined ? String(b.description) : String(existing.description || ''),
      b.condition !== undefined ? String(b.condition) : String(existing.condition || ''),
      b.supplier !== undefined ? String(b.supplier) : String(existing.supplier || ''),
      b.lowStockThreshold !== undefined
        ? b.lowStockThreshold === null || b.lowStockThreshold === ''
          ? null
          : Math.max(0, Number(b.lowStockThreshold))
        : ((existing.low_stock_threshold as number | null) ?? null),
      b.favorite !== undefined ? (b.favorite ? 1 : 0) : Number(existing.favorite || 0),
      b.archived !== undefined ? (b.archived ? 1 : 0) : Number(existing.archived || 0),
      b.tags !== undefined ? JSON.stringify(b.tags) : String(existing.tags_json || '[]'),
      b.imageFileId !== undefined ? (b.imageFileId ? String(b.imageFileId) : null) : ((existing.image_file_id as string | null) ?? null),
      b.isAiUnverified !== undefined ? (b.isAiUnverified ? 1 : 0) : Number(existing.is_ai_unverified || 0),
      b.installed !== undefined ? (b.installed ? 1 : 0) : Number(existing.installed || 0),
      b.version !== undefined ? String(b.version) : String(existing.version || ''),
      b.purpose !== undefined ? String(b.purpose) : String(existing.purpose || ''),
      b.websiteUrl !== undefined ? String(b.websiteUrl) : String(existing.website_url || ''),
      b.licenseInfo !== undefined ? String(b.licenseInfo) : String(existing.license_info || ''),
      b.specifications !== undefined ? JSON.stringify(b.specifications) : String(existing.specifications_json || '[]'),
      b.importantLinks !== undefined ? JSON.stringify(b.importantLinks) : String(existing.important_links_json || '[]'),
      b.notes !== undefined ? String(b.notes) : String(existing.notes || ''),
      ts,
      id
    );

    // Keep single primary stock lot synced when editing a single/variant item's location, quantity, or price directly
    const itemMode = String(existing.item_mode || 'single');
    if (itemMode !== 'multiple') {
      const lots = db
        .prepare('SELECT * FROM inventory_stock_lots WHERE item_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
        .all(id) as Array<Record<string, unknown>>;
      if (lots.length === 1) {
        const lot = lots[0];
        const prevLotQty = lot.quantity === null ? null : Number(lot.quantity);
        const lotNextQty =
          b.quantity !== undefined || b.quantityUnknown !== undefined ? (nextQtyUnknown ? null : nextQty) : prevLotQty;
        db.prepare(
          `UPDATE inventory_stock_lots SET
            toolbox_id = ?, bin_label = ?, legacy_location_text = ?,
            quantity = ?, unit_cost_paise = ?, total_cost_paise = ?, price_basis = ?,
            currency = ?, supplier = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          nextToolboxId,
          nextBinLabel,
          nextStorageLoc,
          lotNextQty,
          nextPriceUnknown ? null : nextUnitPaise,
          nextPriceUnknown ? null : nextPriceBasis === 'total' ? nextBatchTotal : null,
          nextPriceBasis,
          b.currency !== undefined ? String(b.currency).trim().toUpperCase() || 'INR' : String(lot.currency || 'INR'),
          b.supplier !== undefined ? String(b.supplier) : String(lot.supplier || ''),
          ts,
          String(lot.id)
        );
        if (b.quantity !== undefined && prevLotQty !== lotNextQty) {
          recordMovement(db, {
            itemId: id,
            movementType: 'adjust',
            deltaQuantity: prevLotQty !== null && lotNextQty !== null ? lotNextQty - prevLotQty : null,
            beforeQuantity: prevLotQty,
            afterQuantity: lotNextQty,
            toToolboxId: nextToolboxId,
            purpose: 'Edited in item details',
          });
        }
      } else if (lots.length === 0 && (b.toolboxId !== undefined || b.binLabel !== undefined || b.quantity !== undefined)) {
        db.prepare(
          `INSERT INTO inventory_stock_lots (
            id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
            unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, '', ?, ?, NULL)`
        ).run(
          newId(),
          id,
          nextToolboxId,
          nextBinLabel,
          nextStorageLoc,
          nextQtyUnknown ? null : nextQty,
          nextPriceUnknown ? null : nextUnitPaise,
          nextPriceUnknown ? null : nextPriceBasis === 'total' ? nextBatchTotal : null,
          nextPriceBasis,
          b.currency !== undefined ? String(b.currency).trim().toUpperCase() || 'INR' : String(existing.currency || 'INR'),
          b.supplier !== undefined ? String(b.supplier) : String(existing.supplier || ''),
          ts,
          ts
        );
      }
    } else if (b.applyToVariants === true) {
      // Explicit opt-in apply-to-all when editing a Multiple group's category/toolbox
      if (b.categoryId !== undefined || b.category !== undefined) {
        db.prepare('UPDATE inventory_items SET category = ?, category_id = ?, updated_at = ? WHERE parent_group_id = ? AND deleted_at IS NULL').run(
          nextCat,
          nextCatId,
          ts,
          id
        );
      }
      if (b.toolboxId !== undefined) {
        db.prepare('UPDATE inventory_items SET toolbox_id = ?, updated_at = ? WHERE parent_group_id = ? AND deleted_at IS NULL').run(
          nextToolboxId,
          ts,
          id
        );
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return getInventoryItemById(db, id)!;
}

// ---------------------------------------------------------------------------
// Conversion: Single -> Multiple & Multiple -> Single
// ---------------------------------------------------------------------------

export function convertSingleToMultiple(db: DatabaseSync, itemId: string, groupName?: string): { group: InventoryItem; variant: InventoryItem } {
  const existing = db
    .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(itemId) as Record<string, unknown> | undefined;
  if (!existing) throw new ServiceError(404, 'NOT_FOUND', 'Component not found.');
  if (String(existing.item_mode || 'single') !== 'single') {
    throw new ServiceError(400, 'INVALID_MODE', 'Only Single items can be converted to a Multiple group.');
  }

  const groupId = newId();
  const ts = nowIso();
  const resolvedGroupName = String(groupName || existing.name || 'Component Group').trim();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO inventory_items (
        id, category, category_id, name, model_type, quantity, quantity_unknown, unit,
        storage_location, toolbox_id, bin_label, unit_price_paise, price_unknown, price_basis, currency,
        item_mode, parent_group_id, description, installed, version, purpose, website_url, license_info,
        specifications_json, important_links_json, notes, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, '', 0, 0, ?, ?, ?, ?, 0, 1, 'unit', ?, 'multiple', NULL, ?, 0, '', '', '', '', '[]', '[]', '', ?, ?, NULL)`
    ).run(
      groupId,
      String(existing.category || ''),
      (existing.category_id as string | null) ?? null,
      resolvedGroupName,
      String(existing.unit || 'pcs'),
      String(existing.storage_location || ''),
      (existing.toolbox_id as string | null) ?? null,
      String(existing.bin_label || ''),
      String(existing.currency || 'INR'),
      '',
      ts,
      ts
    );

    // Keep original item's stable ID, notes, files, links, purchases, and stock lots intact as a variant!
    db.prepare(
      `UPDATE inventory_items SET item_mode = 'variant', parent_group_id = ?, model_type = ?, updated_at = ? WHERE id = ?`
    ).run(
      groupId,
      String(existing.model_type || existing.name || 'Default'),
      ts,
      itemId
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    group: getInventoryItemById(db, groupId)!,
    variant: getInventoryItemById(db, itemId)!,
  };
}

export function convertMultipleToSingle(
  db: DatabaseSync,
  groupId: string,
  opts: { keepVariantId?: string | null; detachOthers?: boolean } = {}
): { promoted: InventoryItem; detachedCount: number } {
  const grp = db
    .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(groupId) as Record<string, unknown> | undefined;
  if (!grp || String(grp.item_mode || 'single') !== 'multiple') {
    throw new ServiceError(400, 'INVALID_MODE', 'Only Multiple groups can be converted to Single.');
  }
  const variants = db
    .prepare('SELECT * FROM inventory_items WHERE parent_group_id = ? AND deleted_at IS NULL')
    .all(groupId) as Array<Record<string, unknown>>;

  const ts = nowIso();
  if (variants.length > 1 && !opts.detachOthers) {
    throw new ServiceError(
      409,
      'MULTIPLE_VARIANTS',
      'Group has multiple variants. Choose detachOthers to promote one variant and keep the remaining variants as separate Single items.'
    );
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    let targetId = opts.keepVariantId ? String(opts.keepVariantId) : variants[0]?.id ? String(variants[0].id) : '';
    let detachedCount = 0;

    if (variants.length === 0) {
      db.prepare("UPDATE inventory_items SET item_mode = 'single', updated_at = ? WHERE id = ?").run(ts, groupId);
      db.exec('COMMIT;');
      return { promoted: getInventoryItemById(db, groupId)!, detachedCount: 0 };
    }

    if (!targetId || !variants.some((v) => String(v.id) === targetId)) {
      targetId = String(variants[0].id);
    }

    for (const v of variants) {
      const vid = String(v.id);
      db.prepare("UPDATE inventory_items SET item_mode = 'single', parent_group_id = NULL, updated_at = ? WHERE id = ?").run(
        ts,
        vid
      );
      if (vid !== targetId) detachedCount++;
    }

    // Soft-delete empty group shell without touching any variant or linked note
    removeAllComponentNoteLinksForComponent(db, groupId);
    db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, groupId);
    db.exec('COMMIT;');
    return { promoted: getInventoryItemById(db, targetId)!, detachedCount };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Stock Movement Operations: Receive / Consume / Move / Return / Adjust
// ---------------------------------------------------------------------------

export function performStockMovement(
  db: DatabaseSync,
  itemId: string,
  params: {
    action: 'receive' | 'consume' | 'move' | 'return' | 'adjust';
    quantity: number;
    lotId?: string | null;
    fromToolboxId?: string | null;
    toToolboxId?: string | null;
    toBinLabel?: string;
    date?: string;
    purpose?: string;
    projectId?: string | null;
    notes?: string;
    allowNegative?: boolean;
  }
): { item: InventoryItem; movement: InventoryMovement } {
  const item = db
    .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(itemId) as Record<string, unknown> | undefined;
  if (!item) throw new ServiceError(404, 'NOT_FOUND', 'Component not found.');
  if (String(item.item_mode || 'single') === 'multiple') {
    throw new ServiceError(400, 'INVALID_MODE', 'Stock movements apply to Single items or individual variants, not parent groups.');
  }

  const qty = Number(params.quantity);
  if (!Number.isFinite(qty) || (params.action !== 'adjust' && qty <= 0) || (params.action === 'adjust' && qty < 0)) {
    throw new ServiceError(400, 'VALIDATION', 'Provide a valid quantity.');
  }

  const pathMap = buildToolboxPathMap(db);
  const ts = nowIso();
  let movement!: InventoryMovement;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const lots = db
      .prepare('SELECT * FROM inventory_stock_lots WHERE item_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
      .all(itemId) as Array<Record<string, unknown>>;

    const findSourceLot = () => {
      if (params.lotId) {
        return lots.find((l) => String(l.id) === params.lotId);
      }
      if (params.fromToolboxId !== undefined) {
        return lots.find((l) => (l.toolbox_id || null) === (params.fromToolboxId || null));
      }
      return lots[0];
    };

    if (params.action === 'move') {
      const srcLot = findSourceLot();
      if (!srcLot) throw new ServiceError(404, 'LOT_NOT_FOUND', 'Source stock location not found.');
      const srcQty = srcLot.quantity === null ? 0 : Number(srcLot.quantity);
      if (!params.allowNegative && srcQty < qty) {
        throw new ServiceError(400, 'INSUFFICIENT_STOCK', `Only ${srcQty} available at source location; cannot move ${qty}.`);
      }
      const destTid = params.toToolboxId ? String(params.toToolboxId) : null;
      if (destTid && !pathMap.has(destTid)) {
        throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Destination toolbox not found.');
      }
      const destBin = params.toBinLabel !== undefined ? String(params.toBinLabel) : '';
      const fromPath = srcLot.toolbox_id
        ? pathMap.get(String(srcLot.toolbox_id))?.pathText || ''
        : String(srcLot.legacy_location_text || srcLot.bin_label || 'Unassigned');
      const toPath = destTid ? pathMap.get(destTid)?.pathText || '' : destBin || 'Unassigned';

      // Decrement source lot
      const nextSrcQty = srcQty - qty;
      db.prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ?').run(
        nextSrcQty,
        ts,
        String(srcLot.id)
      );

      // Find or create matching destination lot (exact toolbox + binLabel match)
      const destLot = lots.find(
        (l) =>
          String(l.id) !== String(srcLot.id) &&
          (l.toolbox_id || null) === destTid &&
          String(l.bin_label || '') === destBin
      );
      if (destLot) {
        const curDest = destLot.quantity === null ? 0 : Number(destLot.quantity);
        db.prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ?').run(
          curDest + qty,
          ts,
          String(destLot.id)
        );
      } else {
        db.prepare(
          `INSERT INTO inventory_stock_lots (
            id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
            unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, '', ?, 0, ?, NULL, 'unit', ?, ?, '', ?, ?, NULL)`
        ).run(
          newId(),
          itemId,
          destTid,
          destBin,
          qty,
          (srcLot.unit_cost_paise as number | null) ?? null,
          String(srcLot.currency || 'INR'),
          String(srcLot.supplier || ''),
          ts,
          ts
        );
      }

      // Clean up empty source lot when zero remaining and there are other active lots
      if (nextSrcQty === 0 && lots.length >= 1) {
        db.prepare('UPDATE inventory_stock_lots SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, String(srcLot.id));
      }

      // Update item primary toolbox_id if all remaining stock moved
      const remaining = db
        .prepare('SELECT toolbox_id, quantity FROM inventory_stock_lots WHERE item_id = ? AND deleted_at IS NULL AND quantity > 0')
        .all(itemId) as Array<{ toolbox_id: string | null; quantity: number }>;
      if (remaining.length === 1) {
        db.prepare('UPDATE inventory_items SET toolbox_id = ?, updated_at = ? WHERE id = ?').run(remaining[0].toolbox_id, ts, itemId);
      }

      syncItemTotalsFromLots(db, itemId);
      movement = recordMovement(db, {
        itemId,
        movementType: 'move',
        deltaQuantity: 0,
        beforeQuantity: Number(item.quantity || 0),
        afterQuantity: Number(item.quantity || 0),
        fromToolboxId: srcLot.toolbox_id ? String(srcLot.toolbox_id) : null,
        fromPathSnapshot: fromPath,
        toToolboxId: destTid,
        toPathSnapshot: toPath,
        date: params.date,
        purpose: params.purpose || `Transferred ${qty}`,
        projectId: params.projectId,
        notes: params.notes,
      });
    } else {
      const targetLot = findSourceLot();
      const beforeTotal = Number(item.quantity || 0);
      let afterLotQty = 0;

      if (targetLot) {
        const curQty = targetLot.quantity === null ? 0 : Number(targetLot.quantity);
        if (params.action === 'receive' || params.action === 'return') {
          afterLotQty = curQty + qty;
        } else if (params.action === 'consume') {
          if (!params.allowNegative && curQty < qty) {
            throw new ServiceError(400, 'INSUFFICIENT_STOCK', `Only ${curQty} available; cannot consume ${qty}.`);
          }
          afterLotQty = curQty - qty;
        } else {
          afterLotQty = qty;
        }
        db.prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ?').run(
          afterLotQty,
          ts,
          String(targetLot.id)
        );
      } else {
        const destTid = params.toToolboxId ? String(params.toToolboxId) : item.toolbox_id ? String(item.toolbox_id) : null;
        afterLotQty = params.action === 'consume' ? 0 : qty;
        db.prepare(
          `INSERT INTO inventory_stock_lots (
            id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
            unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, '', ?, 0, ?, NULL, 'unit', ?, '', '', ?, ?, NULL)`
        ).run(
          newId(),
          itemId,
          destTid,
          params.toBinLabel || String(item.bin_label || ''),
          afterLotQty,
          Boolean(Number(item.price_unknown || 0)) ? null : Number(item.unit_price_paise || 0) || null,
          String(item.currency || 'INR'),
          ts,
          ts
        );
      }

      syncItemTotalsFromLots(db, itemId);
      const afterTotal = Number(
        (db.prepare('SELECT quantity FROM inventory_items WHERE id = ?').get(itemId) as { quantity: number }).quantity || 0
      );
      const locPath = targetLot?.toolbox_id
        ? pathMap.get(String(targetLot.toolbox_id))?.pathText || ''
        : String(targetLot?.legacy_location_text || item.storage_location || 'Unassigned');

      movement = recordMovement(db, {
        itemId,
        movementType: params.action,
        deltaQuantity: afterTotal - beforeTotal,
        beforeQuantity: beforeTotal,
        afterQuantity: afterTotal,
        toToolboxId: params.toToolboxId ?? (targetLot?.toolbox_id ? String(targetLot.toolbox_id) : null),
        toPathSnapshot: locPath,
        date: params.date,
        purpose: params.purpose || params.action,
        projectId: params.projectId,
        notes: params.notes,
      });
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { item: getInventoryItemById(db, itemId)!, movement };
}

export function bulkMoveItemsToToolbox(
  db: DatabaseSync,
  itemIds: string[],
  targetToolboxId: string | null
): { movedCount: number } {
  if (targetToolboxId) {
    const exists = db
      .prepare('SELECT id FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
      .get(targetToolboxId);
    if (!exists) throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Target toolbox does not exist.');
  }
  const pathMap = buildToolboxPathMap(db);
  const toPath = targetToolboxId ? pathMap.get(targetToolboxId)?.pathText || '' : 'Unassigned';
  const ts = nowIso();
  let movedCount = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const rawId of itemIds) {
      const id = String(rawId);
      const item = db
        .prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
        .get(id) as Record<string, unknown> | undefined;
      if (!item) continue;
      const fromTid = item.toolbox_id ? String(item.toolbox_id) : null;
      const fromPath = fromTid ? pathMap.get(fromTid)?.pathText || '' : String(item.storage_location || 'Unassigned');

      db.prepare('UPDATE inventory_items SET toolbox_id = ?, updated_at = ? WHERE id = ?').run(targetToolboxId, ts, id);
      if (String(item.item_mode || 'single') === 'multiple') {
        // Also move variants inside the group when moving the whole group
        const vars = db
          .prepare('SELECT id, toolbox_id FROM inventory_items WHERE parent_group_id = ? AND deleted_at IS NULL')
          .all(id) as Array<{ id: string; toolbox_id: string | null }>;
        for (const v of vars) {
          db.prepare('UPDATE inventory_items SET toolbox_id = ?, updated_at = ? WHERE id = ?').run(targetToolboxId, ts, v.id);
          db.prepare('UPDATE inventory_stock_lots SET toolbox_id = ?, updated_at = ? WHERE item_id = ? AND deleted_at IS NULL').run(
            targetToolboxId,
            ts,
            v.id
          );
        }
      } else {
        db.prepare('UPDATE inventory_stock_lots SET toolbox_id = ?, updated_at = ? WHERE item_id = ? AND deleted_at IS NULL').run(
          targetToolboxId,
          ts,
          id
        );
        recordMovement(db, {
          itemId: id,
          movementType: 'move',
          deltaQuantity: 0,
          beforeQuantity: Number(item.quantity || 0),
          afterQuantity: Number(item.quantity || 0),
          fromToolboxId: fromTid,
          fromPathSnapshot: fromPath,
          toToolboxId: targetToolboxId,
          toPathSnapshot: toPath,
          purpose: 'Bulk move',
        });
      }
      movedCount++;
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { movedCount };
}

// ---------------------------------------------------------------------------
// Dedicated SI-Unit-Aware Inventory Search
// ---------------------------------------------------------------------------

export function searchInventory(
  db: DatabaseSync,
  opts: {
    q: string;
    toolboxId?: string | null;
    groupId?: string | null;
    categoryId?: string | null;
    projectId?: string | null;
    stockFilter?: 'all' | 'in_stock' | 'out_of_stock' | 'low_stock' | 'unassigned' | 'fully_allocated' | 'in_projects';
    sort?: 'relevance' | 'name' | 'location' | 'stock';
  }
): {
  query: string;
  exactResults: InventorySearchResult[];
  relatedResults: InventorySearchResult[];
  exactCombinedTotalKnown: number;
  exactCombinedInProjects: number;
  exactCombinedConsumed: number;
  exactCombinedTotalTracked: number;
  exactHasUnknownQty: boolean;
} {
  const q = String(opts.q || '').trim();
  const items = listAllInventoryItems(db);
  const pathMap = buildToolboxPathMap(db);
  const scopeBoxIds = opts.toolboxId
    ? new Set<string>([opts.toolboxId, ...Array.from(getDescendantToolboxIds(db, opts.toolboxId))])
    : null;
  const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

  const exactResults: InventorySearchResult[] = [];
  const relatedResults: InventorySearchResult[] = [];

  for (const item of items) {
    if (opts.groupId && item.parentGroupId !== opts.groupId && item.id !== opts.groupId) continue;
    if (opts.categoryId && item.categoryId !== opts.categoryId) continue;
    const lots = item.stockLots || [];
    const allocs = item.projectAllocations || [];
    const inProjectsQty = item.inProjectsQuantity || 0;
    const consumedQty = item.consumedQuantity || 0;

    if (opts.projectId) {
      const assignedToProj = allocs.some(
        (a) =>
          a.projectId === opts.projectId &&
          (a.status === 'active' || a.status === 'archived_project') &&
          a.activeQuantity > 0
      );
      if (!assignedToProj) continue;
    }

    if (scopeBoxIds) {
      const inBox =
        (item.toolboxId && scopeBoxIds.has(item.toolboxId)) ||
        lots.some((l) => l.toolboxId && scopeBoxIds.has(l.toolboxId));
      if (!inBox) continue;
    }

    const totalKnown =
      item.itemMode === 'multiple'
        ? item.derivedPieceCount ?? 0
        : lots.length > 0
          ? round6(lots.reduce((acc, l) => acc + (l.quantity !== null ? l.quantity : 0), 0))
          : item.quantityUnknown
            ? 0
            : item.quantity;
    const hasUnknownQty =
      item.itemMode === 'multiple'
        ? (item.derivedUnknownQtyCount || 0) > 0
        : lots.length > 0
          ? lots.some((l) => l.quantity === null)
          : Boolean(item.quantityUnknown);
    const reserved = lots.reduce((acc, l) => acc + (l.reservedQuantity || 0), 0);
    const availQty = Math.max(0, round6(totalKnown - reserved));
    const totalTracked = round6(totalKnown + inProjectsQty);

    if (opts.stockFilter === 'in_stock' && totalKnown <= 0) continue;
    if (opts.stockFilter === 'out_of_stock' && (totalKnown > 0 || inProjectsQty > 0 || hasUnknownQty)) continue;
    if (opts.stockFilter === 'fully_allocated' && !(totalKnown <= 0 && inProjectsQty > 0)) continue;
    if (opts.stockFilter === 'in_projects' && inProjectsQty <= 0) continue;
    if (
      opts.stockFilter === 'low_stock' &&
      (item.lowStockThreshold === null || item.lowStockThreshold === undefined || totalKnown > item.lowStockThreshold)
    ) {
      continue;
    }
    if (
      opts.stockFilter === 'unassigned' &&
      (item.toolboxId !== null || lots.some((l) => l.toolboxId !== null))
    ) {
      continue;
    }

    const locTextParts = lots.flatMap((l) => [l.toolboxPathText, l.binLabel, l.legacyLocationText]).filter(Boolean);
    const projTextParts = allocs
      .filter((a) => (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0)
      .map((a) => a.projectTitle)
      .filter(Boolean);
    const specsText = (item.specifications || []).map((s) => `${s.key} ${s.value} ${s.unit}`).join(' ');

    const rank = q
      ? scoreInventoryItemMatch(q, {
          name: item.name,
          modelType: item.modelType,
          parentGroupName: item.parentGroupName,
          category: item.category,
          binLabel: item.binLabel,
          storageLocation: item.storageLocation,
          toolboxPathText: [item.toolboxPathText, ...locTextParts, ...projTextParts].filter(Boolean).join(' '),
          description: item.description,
          notes: item.notes,
          specsText,
        })
      : { tier: 'partial' as const, score: 100, reason: 'Browse' };

    if (!rank) continue;

    // Exclude Multiple parent group headers from exact quantity summation to prevent double-counting variants!
    const activeProjSummary = allocs
      .filter((a) => (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0)
      .map((a) => ({
        allocationId: a.id,
        projectId: a.projectId,
        projectTitle: a.projectTitle,
        projectStatus: a.projectStatus || 'In Progress',
        projectDeleted: Boolean(a.projectDeleted),
        activeQuantity: a.activeQuantity,
        consumedQuantity: a.consumedQuantity,
        toolboxPathSnapshot: a.toolboxPathSnapshot,
        binLabelSnapshot: a.binLabelSnapshot,
        status: a.status,
        allocatedAt: a.allocatedAt,
      }));

    const result: InventorySearchResult = {
      itemId: item.id,
      itemMode: item.itemMode || 'single',
      name: item.name,
      modelType: item.modelType,
      parentGroupId: item.parentGroupId || null,
      parentGroupName: item.parentGroupName || null,
      category: item.category,
      categoryId: item.categoryId || null,
      matchTier: rank.tier,
      matchReason: rank.reason,
      score: rank.score,
      totalKnownQuantity: totalKnown,
      hasUnknownQuantity: hasUnknownQty,
      reservedQuantity: reserved,
      availableQuantity: availQty,
      inProjectsQuantity: inProjectsQty,
      consumedQuantity: consumedQty,
      totalTrackedQuantity: totalTracked,
      unit: item.unit,
      unitPricePaise: item.priceUnknown ? null : item.unitPricePaise,
      currency: item.currency || 'INR',
      locations: lots.map((l) => ({
        lotId: l.id,
        toolboxId: l.toolboxId,
        pathNames: l.toolboxId ? pathMap.get(l.toolboxId)?.pathNames || [] : [],
        pathText: l.toolboxId ? pathMap.get(l.toolboxId)?.pathText || '' : '',
        binLabel: l.binLabel,
        legacyLocationText: l.legacyLocationText,
        quantity: l.quantity,
        reservedQuantity: l.reservedQuantity,
        unitCostPaise: l.unitCostPaise,
        currency: l.currency,
      })),
      projectAllocations: activeProjSummary,
    };

    if (rank.tier === 'exact' || rank.tier === 'prefix' || (rank.tier === 'partial' && !q.includes(' '))) {
      if (rank.tier === 'exact') {
        exactResults.push(result);
      } else {
        relatedResults.push(result);
      }
    } else if (rank.tier === 'partial') {
      exactResults.push(result);
    } else {
      relatedResults.push(result);
    }
  }

  const sortFn = (a: InventorySearchResult, b: InventorySearchResult) => {
    if (opts.sort === 'name') return a.name.localeCompare(b.name);
    if (opts.sort === 'stock') return b.totalTrackedQuantity - a.totalTrackedQuantity;
    if (opts.sort === 'location') {
      const la = a.locations[0]?.pathText || a.locations[0]?.legacyLocationText || 'zzz';
      const lb = b.locations[0]?.pathText || b.locations[0]?.legacyLocationText || 'zzz';
      return la.localeCompare(lb);
    }
    return b.score - a.score || a.name.localeCompare(b.name);
  };
  exactResults.sort(sortFn);
  relatedResults.sort(sortFn);

  // Sum ONLY physical Single/Variant exact matches (never parent groups, never related SI-prefix mismatches!)
  let exactCombinedTotalKnown = 0;
  let exactCombinedInProjects = 0;
  let exactCombinedConsumed = 0;
  let exactHasUnknownQty = false;
  for (const r of exactResults) {
    if (r.itemMode === 'multiple') continue;
    exactCombinedTotalKnown = round6(exactCombinedTotalKnown + r.totalKnownQuantity);
    exactCombinedInProjects = round6(exactCombinedInProjects + r.inProjectsQuantity);
    exactCombinedConsumed = round6(exactCombinedConsumed + r.consumedQuantity);
    if (r.hasUnknownQuantity) exactHasUnknownQty = true;
  }

  return {
    query: q,
    exactResults,
    relatedResults,
    exactCombinedTotalKnown,
    exactCombinedInProjects,
    exactCombinedConsumed,
    exactCombinedTotalTracked: round6(exactCombinedTotalKnown + exactCombinedInProjects),
    exactHasUnknownQty,
  };
}

// ---------------------------------------------------------------------------
// Bulk Import Preview, Transactional Commit & Journaled Rollback
// ---------------------------------------------------------------------------

export interface ImportPreviewItemRow {
  rowKey: string;
  mode: 'single' | 'multiple' | 'variant';
  name: string;
  parentGroupName?: string;
  model: string;
  categoryPath: string[] | null;
  categoryExists: boolean;
  toolboxPaths: Array<{ path: string[] | null; exists: boolean; quantity: number | null; priceDisplay: string }>;
  existingItemId: string | null;
  existingQuantity: number | null;
  suggestedAction: 'create' | 'add_qty' | 'set_qty' | 'skip';
  ambiguous: boolean;
}

export function previewInventoryImport(
  db: DatabaseSync,
  input: {
    rawText: string;
    format?: 'auto' | 'json' | 'csv';
    defaultToolboxId?: string | null;
    defaultGroupId?: string | null;
    currency?: string;
  }
): {
  parsed: InventoryImportParseResult;
  duplicateBatch: InventoryImportBatchRecord | null;
  previewRows: ImportPreviewItemRow[];
  newToolboxes: string[];
  newCategories: string[];
} {
  const raw = String(input.rawText || '').trim();
  const isCsv =
    input.format === 'csv' ||
    (input.format !== 'json' && !raw.startsWith('{') && !raw.startsWith('```') && raw.includes(',') && raw.includes('\n'));

  const parsed = isCsv ? parseInventoryCsvToPayload(raw, input.currency || 'INR') : parseUntrustedInventoryImport(raw);
  if (!parsed.ok || !parsed.payload) {
    return { parsed, duplicateBatch: null, previewRows: [], newToolboxes: [], newCategories: [] };
  }

  const dupRow = db
    .prepare('SELECT * FROM inventory_import_batches WHERE fingerprint = ? AND rolled_back_at IS NULL ORDER BY created_at DESC LIMIT 1')
    .get(parsed.fingerprint) as Record<string, unknown> | undefined;
  const duplicateBatch: InventoryImportBatchRecord | null = dupRow
    ? {
        id: String(dupRow.id),
        fingerprint: String(dupRow.fingerprint),
        filename: String(dupRow.filename || ''),
        format: String(dupRow.format || 'procurator-inventory'),
        summary: parseJsonSafe(dupRow.summary_json, {
          toolboxesCreated: 0,
          categoriesCreated: 0,
          groupsCreated: 0,
          itemsCreated: 0,
          variantsCreated: 0,
          stockAdded: 0,
          stockUpdated: 0,
          rowsSkipped: 0,
          unresolvedCount: 0,
          notesCreated: 0,
        }),
        rolledBackAt: null,
        createdAt: String(dupRow.created_at),
      }
    : null;

  const existingBoxes = buildToolboxPathMap(db);
  const existingBoxPathKeys = new Set(
    Array.from(existingBoxes.values()).map((v) => v.pathNames.map((n) => n.toLowerCase()).join('::'))
  );
  const existingCats = db
    .prepare("SELECT id, name, parent_id FROM categories WHERE scope = 'inventory' AND deleted_at IS NULL")
    .all() as Array<{ id: string; name: string; parent_id: string | null }>;
  const existingTopCatKeys = new Set(
    existingCats.filter((c) => !c.parent_id).map((c) => c.name.toLowerCase())
  );
  const existingItems = db
    .prepare('SELECT id, name, model_type, item_mode, parent_group_id, quantity FROM inventory_items WHERE deleted_at IS NULL')
    .all() as Array<{
    id: string;
    name: string;
    model_type: string;
    item_mode: string;
    parent_group_id: string | null;
    quantity: number;
  }>;

  const newBoxSet = new Set<string>();
  const newCatSet = new Set<string>();
  const previewRows: ImportPreviewItemRow[] = [];

  const registerBoxPath = (p: string[] | null): boolean => {
    if (!p || p.length === 0) return true;
    const key = p.map((s) => s.toLowerCase()).join('::');
    if (existingBoxPathKeys.has(key)) return true;
    newBoxSet.add(p.join(' / '));
    return false;
  };
  const registerCatPath = (p: string[] | null): boolean => {
    if (!p || p.length === 0) return true;
    if (existingTopCatKeys.has(p[0].toLowerCase())) return true;
    newCatSet.add(p.join(' / '));
    return false;
  };
  const fmtPrice = (s: PortableStockEntry) => {
    if (!s.price) return 'Unknown';
    return `${s.price.currency} ${s.price.amount} (${s.price.basis})`;
  };

  parsed.payload.items.forEach((it, i) => {
    const catExists = registerCatPath(it.categoryPath || null);
    if (it.mode === 'single') {
      const matches = existingItems.filter(
        (ex) =>
          ex.item_mode === 'single' &&
          ex.name.toLowerCase() === it.name.toLowerCase() &&
          (ex.model_type || '').toLowerCase() === (it.model || '').toLowerCase()
      );
      const stockPreview = (it.stock || []).map((s) => ({
        path: s.toolboxPath,
        exists: registerBoxPath(s.toolboxPath),
        quantity: s.quantity,
        priceDisplay: fmtPrice(s),
      }));
      previewRows.push({
        rowKey: `i-${i}`,
        mode: 'single',
        name: it.name,
        model: it.model || '',
        categoryPath: it.categoryPath || null,
        categoryExists: catExists,
        toolboxPaths: stockPreview,
        existingItemId: matches.length === 1 ? matches[0].id : null,
        existingQuantity: matches.length === 1 ? matches[0].quantity : null,
        suggestedAction: duplicateBatch ? 'skip' : matches.length === 1 ? 'add_qty' : 'create',
        ambiguous: matches.length > 1,
      });
    } else {
      const grpMatches = existingItems.filter(
        (ex) => ex.item_mode === 'multiple' && ex.name.toLowerCase() === it.name.toLowerCase()
      );
      const grpId = grpMatches.length === 1 ? grpMatches[0].id : null;
      previewRows.push({
        rowKey: `g-${i}`,
        mode: 'multiple',
        name: it.name,
        model: '',
        categoryPath: it.categoryPath || null,
        categoryExists: catExists,
        toolboxPaths: [],
        existingItemId: grpId,
        existingQuantity: null,
        suggestedAction: grpId ? 'skip' : 'create',
        ambiguous: grpMatches.length > 1,
      });
      (it.variants || []).forEach((v, vi) => {
        const vCatExists = registerCatPath(v.categoryPath || it.categoryPath || null);
        const vMatches = grpId
          ? existingItems.filter(
              (ex) =>
                ex.parent_group_id === grpId &&
                ex.model_type.toLowerCase() === v.model.toLowerCase()
            )
          : [];
        const stockPreview = (v.stock || []).map((s) => ({
          path: s.toolboxPath,
          exists: registerBoxPath(s.toolboxPath),
          quantity: s.quantity,
          priceDisplay: fmtPrice(s),
        }));
        previewRows.push({
          rowKey: `g-${i}-v-${vi}`,
          mode: 'variant',
          name: it.name,
          parentGroupName: it.name,
          model: v.model,
          categoryPath: v.categoryPath || it.categoryPath || null,
          categoryExists: vCatExists,
          toolboxPaths: stockPreview,
          existingItemId: vMatches.length === 1 ? vMatches[0].id : null,
          existingQuantity: vMatches.length === 1 ? vMatches[0].quantity : null,
          suggestedAction: duplicateBatch ? 'skip' : vMatches.length === 1 ? 'add_qty' : 'create',
          ambiguous: vMatches.length > 1,
        });
      });
    }
  });

  return {
    parsed,
    duplicateBatch,
    previewRows,
    newToolboxes: Array.from(newBoxSet),
    newCategories: Array.from(newCatSet),
  };
}

export function commitInventoryImport(
  db: DatabaseSync,
  input: {
    payload: PortableInventoryPayload;
    filename?: string;
    quantityMode?: 'add_qty' | 'set_qty' | 'create_new' | 'skip_existing';
    defaultToolboxId?: string | null;
    createNotes?: boolean;
    allowDuplicateBatch?: boolean;
  }
): InventoryImportBatchRecord {
  const revalidated = parseUntrustedInventoryImport(JSON.stringify(input.payload));
  if (!revalidated.ok || !revalidated.payload) {
    throw new ServiceError(400, 'INVALID_IMPORT', revalidated.errors[0]?.message || 'Invalid import payload.');
  }
  const payload = revalidated.payload;
  const fingerprint = revalidated.fingerprint;

  if (!input.allowDuplicateBatch) {
    const dup = db
      .prepare('SELECT id FROM inventory_import_batches WHERE fingerprint = ? AND rolled_back_at IS NULL LIMIT 1')
      .get(fingerprint);
    if (dup) {
      throw new ServiceError(409, 'DUPLICATE_BATCH', 'This exact inventory batch was already imported. Confirm re-import to proceed.');
    }
  }

  const batchId = newId();
  const ts = nowIso();
  const qtyMode = input.quantityMode || 'add_qty';
  const summary = {
    toolboxesCreated: 0,
    categoriesCreated: 0,
    groupsCreated: 0,
    itemsCreated: 0,
    variantsCreated: 0,
    stockAdded: 0,
    stockUpdated: 0,
    rowsSkipped: 0,
    unresolvedCount: 0,
    notesCreated: 0,
  };
  const createdIds = {
    toolboxIds: [] as string[],
    categoryIds: [] as string[],
    itemIds: [] as string[],
    lotIds: [] as string[],
    noteIds: [] as string[],
  };
  const previousStates: Array<{ table: string; id: string; prevQty?: number; prevUnitPaise?: number }> = [];

  const ensureToolboxPath = (pathArr: string[] | null): string | null => {
    if (!pathArr || pathArr.length === 0) return input.defaultToolboxId || null;
    let parentId: string | null = null;
    for (const segRaw of pathArr) {
      const seg = segRaw.trim();
      if (!seg) continue;
      const existing = (
        parentId
          ? db
              .prepare('SELECT id FROM inventory_toolboxes WHERE parent_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
              .get(parentId, seg)
          : db
              .prepare('SELECT id FROM inventory_toolboxes WHERE parent_id IS NULL AND LOWER(name) = LOWER(?) AND deleted_at IS NULL')
              .get(seg)
      ) as { id: string } | undefined;
      if (existing) {
        parentId = existing.id;
      } else {
        const nid = newId();
        db.prepare(
          `INSERT INTO inventory_toolboxes (
            id, name, parent_id, storage_type, location_note, bin_label, description,
            color, icon, image_file_id, favorite, archived, sort_order, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, '', '', '', '', '', '', NULL, 0, 0, 0, ?, ?, NULL)`
        ).run(nid, seg, parentId, ts, ts);
        createdIds.toolboxIds.push(nid);
        summary.toolboxesCreated++;
        parentId = nid;
      }
    }
    return parentId;
  };

  const ensureCategoryPath = (pathArr: string[] | null): { id: string | null; name: string; subId: string | null; subName: string } => {
    if (!pathArr || pathArr.length === 0) return { id: null, name: '', subId: null, subName: '' };
    const topName = pathArr[0].trim();
    if (!topName) return { id: null, name: '', subId: null, subName: '' };
    let topRow = db
      .prepare("SELECT id, name FROM categories WHERE scope = 'inventory' AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND deleted_at IS NULL")
      .get(topName) as { id: string; name: string } | undefined;
    if (!topRow) {
      const cid = newId();
      db.prepare(
        `INSERT INTO categories (
          id, scope, name, parent_id, internal_key, is_default, is_system_locked,
          archived, sort_order, color, icon, created_at, updated_at, deleted_at
        ) VALUES (?, 'inventory', ?, NULL, NULL, 0, 0, 0, 0, '', '', ?, ?, NULL)`
      ).run(cid, topName, ts, ts);
      createdIds.categoryIds.push(cid);
      summary.categoriesCreated++;
      topRow = { id: cid, name: topName };
    }
    let subId: string | null = null;
    let subName = '';
    if (pathArr.length > 1) {
      const sName = pathArr[1].trim();
      if (sName) {
        let sRow = db
          .prepare("SELECT id, name FROM categories WHERE scope = 'inventory' AND parent_id = ? AND LOWER(name) = LOWER(?) AND deleted_at IS NULL")
          .get(topRow.id, sName) as { id: string; name: string } | undefined;
        if (!sRow) {
          const sid = newId();
          db.prepare(
            `INSERT INTO categories (
              id, scope, name, parent_id, internal_key, is_default, is_system_locked,
              archived, sort_order, color, icon, created_at, updated_at, deleted_at
            ) VALUES (?, 'inventory', ?, ?, NULL, 0, 0, 0, 0, '', '', ?, ?, NULL)`
          ).run(sid, sName, topRow.id, ts, ts);
          createdIds.categoryIds.push(sid);
          summary.categoriesCreated++;
          sRow = { id: sid, name: sName };
        }
        subId = sRow.id;
        subName = sRow.name;
      }
    }
    return { id: topRow.id, name: topRow.name, subId, subName };
  };

  const attachPlainNoteIfApproved = (componentId: string, title: string, text: string | null | undefined) => {
    if (!input.createNotes || !text || !text.trim()) return;
    const noteId = newId();
    const sharedId = newId();
    const doc = normalizeNoteDocument({
      flowHtml: `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>')}</p>`,
      objects: [],
      writingRegions: [],
    });
    db.prepare(
      `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)`
    ).run(sharedId, JSON.stringify(doc), text, ts);
    db.prepare(
      `INSERT INTO notes (id, title, folder_id, pinned, shared_content_id, created_at, updated_at, deleted_at)
       VALUES (?, ?, NULL, 0, ?, ?, ?, NULL)`
    ).run(noteId, title, sharedId, ts, ts);
    db.prepare(
      `INSERT OR IGNORE INTO component_note_links (id, component_id, note_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(newId(), componentId, noteId, ts);
    createdIds.noteIds.push(noteId);
    summary.notesCreated++;
  };

  const applyStockLots = (itemId: string, entries: PortableStockEntry[], mode: 'new' | 'add' | 'set') => {
    const pathMap = buildToolboxPathMap(db);
    let totalAdded = 0;
    let firstToolboxId: string | null = null;
    let firstBin = '';
    let firstUnitPaise = 0;
    let anyKnownPrice = false;
    let anyKnownQty = false;
    let totalKnownQty = 0;

    for (const s of entries) {
      const tid = ensureToolboxPath(s.toolboxPath);
      const bin = s.binLabel || '';
      if (firstToolboxId === null && tid) firstToolboxId = tid;
      if (!firstBin && bin) firstBin = bin;

      const amtMinor = s.price ? parseDecimalToMinorUnits(s.price.amount) : null;
      const calc = computeUnitAndTotalPaise(amtMinor, s.price?.basis || 'unit', s.quantity);
      if (calc.unitPaise !== null) {
        if (!anyKnownPrice) firstUnitPaise = calc.unitPaise;
        anyKnownPrice = true;
      }

      if (s.quantity !== null) {
        anyKnownQty = true;
        totalKnownQty += s.quantity;
      }

      const existingLot = db
        .prepare(
          `SELECT * FROM inventory_stock_lots
           WHERE item_id = ? AND ((toolbox_id IS NULL AND ? IS NULL) OR toolbox_id = ?) AND bin_label = ? AND deleted_at IS NULL LIMIT 1`
        )
        .get(itemId, tid, tid, bin) as Record<string, unknown> | undefined;

      if (existingLot && mode !== 'new') {
        const prevQty = existingLot.quantity === null ? null : Number(existingLot.quantity);
        previousStates.push({ table: 'inventory_stock_lots', id: String(existingLot.id), prevQty: prevQty ?? undefined });
        const nextQty =
          s.quantity === null
            ? prevQty
            : mode === 'set'
              ? s.quantity
              : (prevQty || 0) + s.quantity;
        db.prepare(
          `UPDATE inventory_stock_lots SET quantity = ?, unit_cost_paise = COALESCE(?, unit_cost_paise), total_cost_paise = COALESCE(?, total_cost_paise), updated_at = ? WHERE id = ?`
        ).run(nextQty, calc.unitPaise, calc.totalPaise, ts, String(existingLot.id));
        summary.stockUpdated++;
        recordMovement(db, {
          itemId,
          movementType: 'import',
          deltaQuantity: prevQty !== null && nextQty !== null ? nextQty - prevQty : null,
          beforeQuantity: prevQty,
          afterQuantity: nextQty,
          toToolboxId: tid,
          toPathSnapshot: tid ? pathMap.get(tid)?.pathText || '' : bin || 'Unassigned',
          purpose: `Bulk import (${mode})`,
          batchId,
        });
      } else {
        const lotId = newId();
        db.prepare(
          `INSERT INTO inventory_stock_lots (
            id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
            unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, '', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        ).run(
          lotId,
          itemId,
          tid,
          bin,
          s.quantity,
          calc.unitPaise,
          s.price?.basis === 'total' ? calc.totalPaise : null,
          s.price?.basis || 'unit',
          s.price?.currency || 'INR',
          s.supplier || '',
          s.notes || '',
          ts,
          ts
        );
        createdIds.lotIds.push(lotId);
        summary.stockAdded++;
        if (s.quantity !== null && s.quantity > 0) totalAdded += s.quantity;
        recordMovement(db, {
          itemId,
          movementType: 'import',
          deltaQuantity: s.quantity,
          beforeQuantity: 0,
          afterQuantity: s.quantity,
          toToolboxId: tid,
          toPathSnapshot: tid ? pathMap.get(tid)?.pathText || '' : bin || 'Unassigned',
          purpose: `Bulk import (${input.filename || 'JSON'})`,
          batchId,
        });
      }
    }

    syncItemTotalsFromLots(db, itemId);
    if (firstToolboxId || firstBin || anyKnownPrice || !anyKnownQty) {
      db.prepare(
        `UPDATE inventory_items SET
          toolbox_id = COALESCE(toolbox_id, ?),
          bin_label = CASE WHEN bin_label = '' THEN ? ELSE bin_label END,
          unit_price_paise = CASE WHEN ? = 1 THEN ? ELSE unit_price_paise END,
          price_unknown = CASE WHEN ? = 1 THEN 0 ELSE price_unknown END,
          updated_at = ?
         WHERE id = ?`
      ).run(firstToolboxId, firstBin, anyKnownPrice ? 1 : 0, firstUnitPaise, anyKnownPrice ? 1 : 0, ts, itemId);
    }
    return { totalAdded, totalKnownQty };
  };

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const it of payload.items) {
      const cat = ensureCategoryPath(it.categoryPath || null);
      if (it.mode === 'single') {
        const matches = db
          .prepare(
            `SELECT id, quantity, unit_price_paise FROM inventory_items
             WHERE item_mode = 'single' AND LOWER(name) = LOWER(?) AND LOWER(model_type) = LOWER(?) AND deleted_at IS NULL`
          )
          .all(it.name, it.model || '') as Array<{ id: string; quantity: number; unit_price_paise: number }>;

        if (matches.length === 1 && qtyMode !== 'create_new') {
          if (qtyMode === 'skip_existing') {
            summary.rowsSkipped++;
            continue;
          }
          const m = matches[0];
          previousStates.push({ table: 'inventory_items', id: m.id, prevQty: m.quantity, prevUnitPaise: m.unit_price_paise });
          applyStockLots(m.id, it.stock || [], qtyMode === 'set_qty' ? 'set' : 'add');
          attachPlainNoteIfApproved(m.id, `${it.name} Notes`, it.notes);
        } else {
          const itemId = newId();
          const firstBox = (it.stock || [])[0]?.toolboxPath || null;
          const tid = ensureToolboxPath(firstBox);
          db.prepare(
            `INSERT INTO inventory_items (
              id, category, category_id, subcategory_id, subcategory_name, name, model_type,
              quantity, quantity_unknown, unit, storage_location, toolbox_id, bin_label,
              unit_price_paise, price_unknown, price_basis, currency,
              item_mode, parent_group_id, description, condition, supplier,
              external_ref, is_ai_unverified, specifications_json, important_links_json, notes,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, '', ?, '', 0, 1, 'unit', ?, 'single', NULL, ?, ?, ?, ?, ?, ?, '[]', '', ?, ?, NULL)`
          ).run(
            itemId,
            cat.name,
            cat.id,
            cat.subId,
            cat.subName,
            it.name,
            it.model || '',
            it.unit || 'pcs',
            tid,
            (it.stock || [])[0]?.price?.currency || 'INR',
            it.description || '',
            it.condition || '',
            it.supplier || '',
            it.externalRef || null,
            it.isAiUnverified ? 1 : 0,
            JSON.stringify(specsObjectToArray(it.specifications)),
            ts,
            ts
          );
          createdIds.itemIds.push(itemId);
          summary.itemsCreated++;
          applyStockLots(itemId, it.stock || [], 'new');
          attachPlainNoteIfApproved(itemId, `${it.name} Notes`, it.notes);
        }
      } else {
        // Multiple group
        let grpRow = db
          .prepare(
            `SELECT id FROM inventory_items WHERE item_mode = 'multiple' AND LOWER(name) = LOWER(?) AND deleted_at IS NULL LIMIT 1`
          )
          .get(it.name) as { id: string } | undefined;
        if (!grpRow) {
          const gid = newId();
          db.prepare(
            `INSERT INTO inventory_items (
              id, category, category_id, subcategory_id, subcategory_name, name, model_type,
              quantity, quantity_unknown, unit, storage_location, toolbox_id, bin_label,
              unit_price_paise, price_unknown, price_basis, currency,
              item_mode, parent_group_id, description, condition, supplier,
              external_ref, is_ai_unverified, specifications_json, important_links_json, notes,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, '', 0, 0, ?, '', ?, '', 0, 1, 'unit', 'INR', 'multiple', NULL, ?, ?, ?, ?, ?, ?, '[]', '', ?, ?, NULL)`
          ).run(
            gid,
            cat.name,
            cat.id,
            cat.subId,
            cat.subName,
            it.name,
            it.unit || 'pcs',
            input.defaultToolboxId || null,
            it.description || '',
            it.condition || '',
            it.supplier || '',
            it.externalRef || null,
            it.isAiUnverified ? 1 : 0,
            JSON.stringify(specsObjectToArray(it.specifications)),
            ts,
            ts
          );
          createdIds.itemIds.push(gid);
          summary.groupsCreated++;
          grpRow = { id: gid };
          attachPlainNoteIfApproved(gid, `${it.name} Notes`, it.notes);
        }

        for (const v of it.variants || []) {
          const vCat = v.categoryPath ? ensureCategoryPath(v.categoryPath) : cat;
          const vMatch = db
            .prepare(
              `SELECT id, quantity, unit_price_paise FROM inventory_items
               WHERE parent_group_id = ? AND LOWER(model_type) = LOWER(?) AND deleted_at IS NULL LIMIT 1`
            )
            .get(grpRow.id, v.model) as { id: string; quantity: number; unit_price_paise: number } | undefined;

          if (vMatch && qtyMode !== 'create_new') {
            if (qtyMode === 'skip_existing') {
              summary.rowsSkipped++;
              continue;
            }
            previousStates.push({ table: 'inventory_items', id: vMatch.id, prevQty: vMatch.quantity, prevUnitPaise: vMatch.unit_price_paise });
            applyStockLots(vMatch.id, v.stock || [], qtyMode === 'set_qty' ? 'set' : 'add');
            attachPlainNoteIfApproved(vMatch.id, `${it.name} — ${v.model}`, v.notes);
          } else {
            const vid = newId();
            const firstBox = (v.stock || [])[0]?.toolboxPath || null;
            const tid = ensureToolboxPath(firstBox);
            db.prepare(
              `INSERT INTO inventory_items (
                id, category, category_id, subcategory_id, subcategory_name, name, model_type,
                quantity, quantity_unknown, unit, storage_location, toolbox_id, bin_label,
                unit_price_paise, price_unknown, price_basis, currency,
                item_mode, parent_group_id, description, condition, supplier,
                external_ref, is_ai_unverified, specifications_json, important_links_json, notes,
                created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, '', ?, '', 0, 1, 'unit', ?, 'variant', ?, ?, ?, ?, ?, ?, ?, '[]', '', ?, ?, NULL)`
            ).run(
              vid,
              vCat.name,
              vCat.id,
              vCat.subId,
              vCat.subName,
              `${it.name} — ${v.model}`,
              v.model,
              it.unit || 'pcs',
              tid,
              (v.stock || [])[0]?.price?.currency || 'INR',
              grpRow.id,
              v.description || '',
              v.condition || '',
              v.supplier || '',
              v.externalRef || null,
              v.isAiUnverified ? 1 : 0,
              JSON.stringify(specsObjectToArray(v.specifications)),
              ts,
              ts
            );
            createdIds.itemIds.push(vid);
            summary.variantsCreated++;
            applyStockLots(vid, v.stock || [], 'new');
            attachPlainNoteIfApproved(vid, `${it.name} — ${v.model}`, v.notes);
          }
        }
      }
    }

    db.prepare(
      `INSERT INTO inventory_import_batches (
        id, fingerprint, filename, format, summary_json, created_ids_json, previous_states_json, decisions_json, rolled_back_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    ).run(
      batchId,
      fingerprint,
      String(input.filename || ''),
      INVENTORY_PORTABLE_FORMAT,
      JSON.stringify(summary),
      JSON.stringify(createdIds),
      JSON.stringify(previousStates),
      JSON.stringify({ quantityMode: qtyMode }),
      ts
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    id: batchId,
    fingerprint,
    filename: String(input.filename || ''),
    format: INVENTORY_PORTABLE_FORMAT,
    summary,
    rolledBackAt: null,
    createdAt: ts,
  };
}

export function listInventoryImportBatches(db: DatabaseSync): InventoryImportBatchRecord[] {
  const rows = db
    .prepare('SELECT * FROM inventory_import_batches ORDER BY created_at DESC LIMIT 50')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    fingerprint: String(r.fingerprint),
    filename: String(r.filename || ''),
    format: String(r.format || 'procurator-inventory'),
    summary: parseJsonSafe(r.summary_json, {
      toolboxesCreated: 0,
      categoriesCreated: 0,
      groupsCreated: 0,
      itemsCreated: 0,
      variantsCreated: 0,
      stockAdded: 0,
      stockUpdated: 0,
      rowsSkipped: 0,
      unresolvedCount: 0,
      notesCreated: 0,
    }),
    rolledBackAt: r.rolled_back_at ? String(r.rolled_back_at) : null,
    createdAt: String(r.created_at),
  }));
}

export function rollbackInventoryImport(db: DatabaseSync, batchId: string): { rolledBack: true; removedItems: number; removedLots: number } {
  const batch = db
    .prepare('SELECT * FROM inventory_import_batches WHERE id = ?')
    .get(batchId) as Record<string, unknown> | undefined;
  if (!batch) throw new ServiceError(404, 'NOT_FOUND', 'Import batch not found.');
  if (batch.rolled_back_at) throw new ServiceError(409, 'ALREADY_ROLLED_BACK', 'Import batch already rolled back.');

  const createdIds = parseJsonSafe<{
    toolboxIds?: string[];
    categoryIds?: string[];
    itemIds?: string[];
    lotIds?: string[];
  }>(batch.created_ids_json, {});
  const previousStates = parseJsonSafe<Array<{ table: string; id: string; prevQty?: number; prevUnitPaise?: number }>>(
    batch.previous_states_json,
    []
  );
  const ts = nowIso();
  let removedItems = 0;
  let removedLots = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const lid of createdIds.lotIds || []) {
      const r = db.prepare('UPDATE inventory_stock_lots SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(ts, ts, lid);
      removedLots += Number(r.changes || 0);
    }
    for (const iid of createdIds.itemIds || []) {
      removeAllComponentNoteLinksForComponent(db, iid);
      const r = db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(ts, ts, iid);
      removedItems += Number(r.changes || 0);
    }
    for (const prev of previousStates) {
      if (prev.table === 'inventory_stock_lots' && prev.prevQty !== undefined) {
        db.prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ?').run(prev.prevQty, ts, prev.id);
      } else if (prev.table === 'inventory_items' && prev.prevQty !== undefined) {
        db.prepare('UPDATE inventory_items SET quantity = ?, unit_price_paise = COALESCE(?, unit_price_paise), updated_at = ? WHERE id = ?').run(
          prev.prevQty,
          prev.prevUnitPaise ?? null,
          ts,
          prev.id
        );
      }
    }
    // Clean up empty created toolboxes only if no items/lots remain
    for (const tid of (createdIds.toolboxIds || []).slice().reverse()) {
      const usedLots = (db.prepare('SELECT COUNT(*) as c FROM inventory_stock_lots WHERE toolbox_id = ? AND deleted_at IS NULL').get(tid) as { c: number }).c;
      const usedKids = (db.prepare('SELECT COUNT(*) as c FROM inventory_toolboxes WHERE parent_id = ? AND deleted_at IS NULL').get(tid) as { c: number }).c;
      if (usedLots === 0 && usedKids === 0) {
        db.prepare('UPDATE inventory_toolboxes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, tid);
      }
    }
    // Clean up empty created categories
    for (const cid of (createdIds.categoryIds || []).slice().reverse()) {
      const used = (db.prepare('SELECT COUNT(*) as c FROM inventory_items WHERE (category_id = ? OR subcategory_id = ?) AND deleted_at IS NULL').get(cid, cid) as { c: number }).c;
      if (used === 0) {
        db.prepare('UPDATE categories SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, cid);
      }
    }
    db.prepare('UPDATE inventory_import_batches SET rolled_back_at = ? WHERE id = ?').run(ts, batchId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return { rolledBack: true, removedItems, removedLots };
}

// ---------------------------------------------------------------------------
// Export Filtered Inventory (Portable JSON v1 & Formula-Safe CSV)
// ---------------------------------------------------------------------------

export function exportInventoryPortableJson(db: DatabaseSync, itemIds?: string[]): PortableInventoryPayload {
  const all = listAllInventoryItems(db);
  const idFilter = itemIds && itemIds.length > 0 ? new Set(itemIds) : null;
  const pathMap = buildToolboxPathMap(db);
  const items: PortableInventoryItem[] = [];

  for (const it of all) {
    if (it.itemMode === 'variant') continue;
    if (idFilter && !idFilter.has(it.id)) continue;
    const catPath = it.category
      ? it.subcategoryName
        ? [it.category, it.subcategoryName]
        : [it.category]
      : null;

    if (it.itemMode === 'multiple') {
      const variants = all.filter((v) => v.parentGroupId === it.id);
      items.push({
        mode: 'multiple',
        name: it.name,
        categoryPath: catPath,
        description: it.description || null,
        unit: it.unit || 'pcs',
        variants: variants.map((v) => ({
          model: v.modelType || v.name,
          description: v.description || null,
          specifications: specsArrayToObject(v.specifications),
          stock: (v.stockLots || []).map((l) => ({
            toolboxPath: l.toolboxId ? pathMap.get(l.toolboxId)?.pathNames || null : null,
            binLabel: l.binLabel || null,
            quantity: l.quantity,
            price:
              l.unitCostPaise !== null
                ? {
                    amount: (l.unitCostPaise / 100).toFixed(2),
                    currency: l.currency || 'INR',
                    basis: l.priceBasis || 'unit',
                  }
                : null,
          })),
        })),
      });
    } else {
      items.push({
        mode: 'single',
        name: it.name,
        model: it.modelType || null,
        categoryPath: catPath,
        description: it.description || null,
        unit: it.unit || 'pcs',
        specifications: specsArrayToObject(it.specifications),
        stock: (it.stockLots || []).map((l) => ({
          toolboxPath: l.toolboxId ? pathMap.get(l.toolboxId)?.pathNames || null : null,
          binLabel: l.binLabel || null,
          quantity: l.quantity,
          price:
            l.unitCostPaise !== null
              ? {
                  amount: (l.unitCostPaise / 100).toFixed(2),
                  currency: l.currency || 'INR',
                  basis: l.priceBasis || 'unit',
                }
              : null,
        })),
      });
    }
  }
  return {
    format: INVENTORY_PORTABLE_FORMAT,
    schemaVersion: INVENTORY_PORTABLE_SCHEMA_VERSION,
    items,
  };
}

export function exportInventoryCsv(db: DatabaseSync, itemIds?: string[]): string {
  const payload = exportInventoryPortableJson(db, itemIds);
  const headers = ['mode', 'name', 'model', 'categoryPath', 'toolboxPath', 'binLabel', 'quantity', 'price', 'currency', 'basis', 'description'];
  const rows = [headers.join(',')];
  for (const it of payload.items) {
    if (it.mode === 'single') {
      const lots = it.stock && it.stock.length > 0 ? it.stock : [{ toolboxPath: null, quantity: null, price: null }];
      for (const l of lots) {
        rows.push(
          [
            'single',
            it.name,
            it.model || '',
            (it.categoryPath || []).join(' > '),
            (l.toolboxPath || []).join(' > '),
            l.binLabel || '',
            l.quantity ?? '',
            l.price?.amount ?? '',
            l.price?.currency ?? '',
            l.price?.basis ?? '',
            it.description || '',
          ]
            .map(inventoryCsvSafeCell)
            .join(',')
        );
      }
    } else {
      for (const v of it.variants || []) {
        const lots = v.stock && v.stock.length > 0 ? v.stock : [{ toolboxPath: null, quantity: null, price: null }];
        for (const l of lots) {
          rows.push(
            [
              'multiple',
              it.name,
              v.model,
              (v.categoryPath || it.categoryPath || []).join(' > '),
              (l.toolboxPath || []).join(' > '),
              l.binLabel || '',
              l.quantity ?? '',
              l.price?.amount ?? '',
              l.price?.currency ?? '',
              l.price?.basis ?? '',
              v.description || it.description || '',
            ]
              .map(inventoryCsvSafeCell)
              .join(',')
          );
        }
      }
    }
  }
  return rows.join('\n');
}
