import type { DatabaseSync } from 'node:sqlite';
import type {
  InventoryAllocationStatus,
  InventoryAllocationSummary,
  InventoryProjectAllocation,
} from '../shared/types';
import { ServiceError } from './categoryService';
import { newId, nowIso } from './db';
import {
  buildToolboxPathMap,
  recordMovement,
  syncItemTotalsFromLots,
} from './inventoryService';
import { recordProjectActivity } from './projectService';

function roundQty(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

function activeQtyOf(row: {
  quantity: number;
  returned_quantity: number;
  consumed_quantity: number;
}): number {
  return Math.max(0, roundQty(Number(row.quantity || 0) - Number(row.returned_quantity || 0) - Number(row.consumed_quantity || 0)));
}

function isInTransactionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('cannot start a transaction within a transaction');
}

function runImmediate<T>(db: DatabaseSync, fn: () => T): T {
  let started = false;
  try {
    db.exec('BEGIN IMMEDIATE;');
    started = true;
  } catch (err) {
    if (!isInTransactionError(err)) throw err;
  }
  try {
    const result = fn();
    if (started) db.exec('COMMIT;');
    return result;
  } catch (err) {
    if (started) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback error if transaction already rolled back
      }
    }
    throw err;
  }
}

interface RawAllocationRow {
  id: string;
  item_id: string;
  project_id: string;
  project_title_snapshot: string;
  stock_lot_id: string | null;
  toolbox_id: string | null;
  toolbox_path_snapshot: string;
  bin_label_snapshot: string;
  quantity: number;
  returned_quantity: number;
  consumed_quantity: number;
  status: string;
  unit_cost_paise: number | null;
  currency: string;
  operation_id: string | null;
  notes: string;
  allocated_at: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  live_project_title?: string | null;
  live_project_status?: string | null;
  live_project_deleted_at?: string | null;
  item_name?: string | null;
  item_model_type?: string | null;
  item_unit?: string | null;
  parent_group_id?: string | null;
  parent_group_name?: string | null;
}

function mapAllocationRow(r: RawAllocationRow): InventoryProjectAllocation {
  const qty = Number(r.quantity || 0);
  const ret = Number(r.returned_quantity || 0);
  const con = Number(r.consumed_quantity || 0);
  const status = (r.status || 'active') as InventoryAllocationStatus;
  const active = status === 'active' || status === 'archived_project' ? activeQtyOf(r) : 0;
  return {
    id: r.id,
    itemId: r.item_id,
    itemName: r.item_name ?? undefined,
    itemModelType: r.item_model_type ?? undefined,
    itemUnit: r.item_unit ?? undefined,
    parentGroupId: r.parent_group_id ?? null,
    parentGroupName: r.parent_group_name ?? null,
    projectId: r.project_id,
    projectTitle: String(r.live_project_title || r.project_title_snapshot || 'Deleted Project'),
    projectTitleSnapshot: String(r.project_title_snapshot || ''),
    projectStatus: r.live_project_status ? String(r.live_project_status) : undefined,
    projectDeleted: Boolean(r.live_project_deleted_at),
    stockLotId: r.stock_lot_id || null,
    toolboxId: r.toolbox_id || null,
    toolboxPathSnapshot: String(r.toolbox_path_snapshot || ''),
    binLabelSnapshot: String(r.bin_label_snapshot || ''),
    quantity: qty,
    returnedQuantity: ret,
    consumedQuantity: con,
    activeQuantity: active,
    status,
    unitCostPaise: r.unit_cost_paise === null || r.unit_cost_paise === undefined ? null : Number(r.unit_cost_paise),
    currency: String(r.currency || 'INR'),
    operationId: r.operation_id || null,
    notes: String(r.notes || ''),
    allocatedAt: String(r.allocated_at || r.created_at),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    deletedAt: r.deleted_at || null,
  };
}

function getAllocationRowOrThrow(db: DatabaseSync, allocationId: string): RawAllocationRow {
  const row = db
    .prepare(
      `SELECT a.*,
              p.title AS live_project_title, p.status AS live_project_status, p.deleted_at AS live_project_deleted_at,
              i.name AS item_name, i.model_type AS item_model_type, i.unit AS item_unit,
              i.parent_group_id, pg.name AS parent_group_name
       FROM inventory_project_allocations a
       LEFT JOIN projects p ON p.id = a.project_id
       LEFT JOIN inventory_items i ON i.id = a.item_id
       LEFT JOIN inventory_items pg ON pg.id = i.parent_group_id
       WHERE a.id = ? AND a.deleted_at IS NULL`
    )
    .get(allocationId) as unknown as RawAllocationRow | undefined;
  if (!row) {
    throw new ServiceError(404, 'ALLOCATION_NOT_FOUND', 'Component allocation record not found.');
  }
  return row;
}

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
    .all() as unknown as RawAllocationRow[];

  for (const r of rows) {
    const mapped = mapAllocationRow(r);
    const stat = out.get(mapped.itemId) || {
      inProjectsQuantity: 0,
      consumedQuantity: 0,
      allocations: [],
    };
    if (mapped.status === 'active' || mapped.status === 'archived_project') {
      stat.inProjectsQuantity = roundQty(stat.inProjectsQuantity + mapped.activeQuantity);
    }
    stat.consumedQuantity = roundQty(stat.consumedQuantity + mapped.consumedQuantity);
    stat.allocations.push(mapped);
    out.set(mapped.itemId, stat);
  }
  return out;
}

export function listProjectAllocations(
  db: DatabaseSync,
  opts: { projectId?: string; itemId?: string; includeClosed?: boolean } = {}
): InventoryProjectAllocation[] {
  const where: string[] = ['a.deleted_at IS NULL'];
  const params: Array<string> = [];
  if (opts.projectId) {
    where.push('a.project_id = ?');
    params.push(opts.projectId);
  }
  if (opts.itemId) {
    where.push('a.item_id = ?');
    params.push(opts.itemId);
  }
  if (!opts.includeClosed) {
    where.push("a.status IN ('active', 'archived_project')");
  }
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
       WHERE ${where.join(' AND ')}
       ORDER BY a.allocated_at DESC, a.created_at DESC`
    )
    .all(...params) as unknown as RawAllocationRow[];
  return rows.map(mapAllocationRow);
}

export function countActiveProjectAllocations(db: DatabaseSync, projectId: string): {
  rowCount: number;
  totalUnits: number;
} {
  const rows = db
    .prepare(
      `SELECT quantity, returned_quantity, consumed_quantity
       FROM inventory_project_allocations
       WHERE project_id = ? AND status IN ('active', 'archived_project') AND deleted_at IS NULL`
    )
    .all(projectId) as Array<{ quantity: number; returned_quantity: number; consumed_quantity: number }>;
  let rowCount = 0;
  let totalUnits = 0;
  for (const r of rows) {
    const active = activeQtyOf(r);
    if (active > 0) {
      rowCount++;
      totalUnits = roundQty(totalUnits + active);
    }
  }
  return { rowCount, totalUnits };
}

export function computeProjectAllocationSummary(
  db: DatabaseSync,
  projectId: string
): InventoryAllocationSummary {
  const all = listProjectAllocations(db, { projectId, includeClosed: true });
  let activeRowCount = 0;
  let totalActiveUnits = 0;
  let totalReturnedUnits = 0;
  let totalConsumedUnits = 0;
  let totalEstimatedValuePaise = 0;

  for (const a of all) {
    if ((a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0) {
      activeRowCount++;
      totalActiveUnits = roundQty(totalActiveUnits + a.activeQuantity);
      if (a.unitCostPaise !== null && a.unitCostPaise > 0) {
        totalEstimatedValuePaise += Math.round(a.activeQuantity * a.unitCostPaise);
      }
    }
    totalReturnedUnits = roundQty(totalReturnedUnits + a.returnedQuantity);
    totalConsumedUnits = roundQty(totalConsumedUnits + a.consumedQuantity);
  }

  const legacyRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM project_resource_links
       WHERE project_id = ? AND inventory_item_id IS NOT NULL AND stock_committed = 0`
    )
    .get(projectId) as { cnt: number };

  return {
    activeRowCount,
    totalActiveUnits,
    totalReturnedUnits,
    totalConsumedUnits,
    totalEstimatedValuePaise,
    unquantifiedLegacyCount: Number(legacyRow?.cnt || 0),
  };
}

function getOrCreateItemLots(
  db: DatabaseSync,
  itemId: string
): Array<{
  id: string;
  toolbox_id: string | null;
  bin_label: string;
  legacy_location_text: string;
  quantity: number | null;
  unit_cost_paise: number | null;
  currency: string;
}> {
  const existing = db
    .prepare(
      `SELECT id, toolbox_id, bin_label, legacy_location_text, quantity, unit_cost_paise, currency
       FROM inventory_stock_lots
       WHERE item_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC`
    )
    .all(itemId) as Array<{
    id: string;
    toolbox_id: string | null;
    bin_label: string;
    legacy_location_text: string;
    quantity: number | null;
    unit_cost_paise: number | null;
    currency: string;
  }>;
  if (existing.length > 0) return existing;

  // Fallback for legacy single item that somehow lacks a stock lot row
  const item = db
    .prepare('SELECT id, toolbox_id, bin_label, storage_location, quantity, quantity_unknown, unit_price_paise, currency FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
    .get(itemId) as
    | {
        id: string;
        toolbox_id: string | null;
        bin_label: string;
        storage_location: string;
        quantity: number;
        quantity_unknown: number;
        unit_price_paise: number;
        currency: string;
      }
    | undefined;
  if (!item) return [];

  const lotId = newId();
  const ts = nowIso();
  const qty = item.quantity_unknown ? null : Number(item.quantity || 0);
  const unitCost = Number(item.unit_price_paise || 0) > 0 ? Number(item.unit_price_paise) : null;
  db.prepare(
    `INSERT INTO inventory_stock_lots (
      id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
      unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, 'unit', ?, '', '', ?, ?, NULL)`
  ).run(
    lotId,
    item.id,
    item.toolbox_id || null,
    String(item.bin_label || item.storage_location || ''),
    String(item.storage_location || ''),
    qty,
    unitCost,
    String(item.currency || 'INR'),
    ts,
    ts
  );
  return [
    {
      id: lotId,
      toolbox_id: item.toolbox_id || null,
      bin_label: String(item.bin_label || item.storage_location || ''),
      legacy_location_text: String(item.storage_location || ''),
      quantity: qty,
      unit_cost_paise: unitCost,
      currency: String(item.currency || 'INR'),
    },
  ];
}

function incrementDestinationLot(
  db: DatabaseSync,
  itemId: string,
  targetToolboxId: string | null,
  binLabel: string,
  qtyToAdd: number,
  unitCostPaise: number | null,
  currency: string,
  preferredLotId?: string | null
): { lotId: string; beforeQty: number; afterQty: number; pathText: string } {
  const pathMap = buildToolboxPathMap(db);
  const ts = nowIso();
  const normalizedBin = String(binLabel || '').trim();

  if (targetToolboxId) {
    const tb = db
      .prepare('SELECT id FROM inventory_toolboxes WHERE id = ? AND deleted_at IS NULL')
      .get(targetToolboxId);
    if (!tb) {
      throw new ServiceError(404, 'TOOLBOX_NOT_FOUND', 'Destination toolbox does not exist.');
    }
  }

  // If returning to the exact same preferred lot AND matching toolbox (when supplied), increment it directly
  let destLot:
    | { id: string; quantity: number | null; toolbox_id: string | null; bin_label: string }
    | undefined;
  if (preferredLotId) {
    const candidate = db
      .prepare('SELECT id, quantity, toolbox_id, bin_label FROM inventory_stock_lots WHERE id = ? AND item_id = ? AND deleted_at IS NULL')
      .get(preferredLotId, itemId) as
      | { id: string; quantity: number | null; toolbox_id: string | null; bin_label: string }
      | undefined;
    if (
      candidate &&
      (candidate.toolbox_id || null) === (targetToolboxId || null) &&
      (!normalizedBin || candidate.bin_label === normalizedBin)
    ) {
      destLot = candidate;
    }
  }

  if (!destLot) {
    destLot = db
      .prepare(
        `SELECT id, quantity, toolbox_id, bin_label FROM inventory_stock_lots
         WHERE item_id = ? AND ((toolbox_id IS NULL AND ? IS NULL) OR toolbox_id = ?) AND bin_label = ? AND deleted_at IS NULL
         LIMIT 1`
      )
      .get(itemId, targetToolboxId, targetToolboxId, normalizedBin) as
      | { id: string; quantity: number | null; toolbox_id: string | null; bin_label: string }
      | undefined;
  }

  const pathText = targetToolboxId
    ? pathMap.get(targetToolboxId)?.pathText || 'Toolbox'
    : normalizedBin || 'Unassigned Storage';

  if (destLot) {
    const before = Number(destLot.quantity ?? 0);
    const after = roundQty(before + qtyToAdd);
    db.prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ?').run(
      after,
      ts,
      destLot.id
    );
    return { lotId: destLot.id, beforeQty: before, afterQty: after, pathText };
  }

  const newLotId = newId();
  db.prepare(
    `INSERT INTO inventory_stock_lots (
      id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
      unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, '', ?, 0, ?, NULL, 'unit', ?, '', '', ?, ?, NULL)`
  ).run(
    newLotId,
    itemId,
    targetToolboxId,
    normalizedBin,
    roundQty(qtyToAdd),
    unitCostPaise,
    currency || 'INR',
    ts,
    ts
  );
  return { lotId: newLotId, beforeQty: 0, afterQty: roundQty(qtyToAdd), pathText };
}

function deductFromLots(
  db: DatabaseSync,
  itemId: string,
  requiredQty: number,
  explicitAllocations?: Array<{ lotId: string; quantity: number }>
): Array<{
  lotId: string;
  toolboxId: string | null;
  pathText: string;
  binLabel: string;
  quantity: number;
  beforeQty: number;
  afterQty: number;
  unitCostPaise: number | null;
  currency: string;
}> {
  const pathMap = buildToolboxPathMap(db);
  const lots = getOrCreateItemLots(db, itemId);
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const ts = nowIso();

  const plan: Array<{ lot: (typeof lots)[number]; qty: number }> = [];
  if (explicitAllocations && explicitAllocations.length > 0) {
    let totalExplicit = 0;
    const seen = new Map<string, number>();
    for (const a of explicitAllocations) {
      const q = roundQty(Number(a.quantity || 0));
      if (!Number.isFinite(q) || q <= 0) continue;
      seen.set(a.lotId, roundQty((seen.get(a.lotId) || 0) + q));
      totalExplicit = roundQty(totalExplicit + q);
    }
    if (Math.abs(totalExplicit - requiredQty) > 1e-5) {
      throw new ServiceError(
        400,
        'ALLOCATION_SUM_MISMATCH',
        `Lot quantities sum to ${totalExplicit}, which does not match requested quantity ${requiredQty}.`
      );
    }
    for (const [lotId, qty] of seen.entries()) {
      const lot = lotById.get(lotId);
      if (!lot) {
        throw new ServiceError(404, 'LOT_NOT_FOUND', 'One of the selected storage lots does not belong to this item.');
      }
      if (lot.quantity === null) {
        throw new ServiceError(
          400,
          'UNKNOWN_QUANTITY',
          'Cannot allocate from a lot whose quantity is unknown. Enter the known count first.'
        );
      }
      if (Number(lot.quantity) + 1e-6 < qty) {
        throw new ServiceError(
          400,
          'INSUFFICIENT_STOCK',
          `Only ${lot.quantity} available in ${lot.toolbox_id ? pathMap.get(lot.toolbox_id)?.pathText || 'selected toolbox' : lot.bin_label || 'Unassigned'}; requested ${qty}.`
        );
      }
      plan.push({ lot, qty });
    }
  } else {
    // Auto-select deterministically from available known lots
    let remaining = requiredQty;
    for (const lot of lots) {
      if (remaining <= 1e-6) break;
      if (lot.quantity === null || Number(lot.quantity) <= 0) continue;
      const take = roundQty(Math.min(Number(lot.quantity), remaining));
      if (take > 0) {
        plan.push({ lot, qty: take });
        remaining = roundQty(remaining - take);
      }
    }
    if (remaining > 1e-5) {
      const availableTotal = roundQty(
        lots.reduce((acc, l) => acc + (l.quantity !== null ? Math.max(0, Number(l.quantity)) : 0), 0)
      );
      throw new ServiceError(
        400,
        'INSUFFICIENT_STOCK',
        `Only ${availableTotal} available in stock; requested ${requiredQty}.`
      );
    }
  }

  const results: Array<{
    lotId: string;
    toolboxId: string | null;
    pathText: string;
    binLabel: string;
    quantity: number;
    beforeQty: number;
    afterQty: number;
    unitCostPaise: number | null;
    currency: string;
  }> = [];

  for (const { lot, qty } of plan) {
    const before = Number(lot.quantity ?? 0);
    const after = Math.max(0, roundQty(before - qty));
    const upd = db
      .prepare('UPDATE inventory_stock_lots SET quantity = ?, updated_at = ? WHERE id = ? AND quantity >= ?')
      .run(after, ts, lot.id, qty - 1e-6);
    if (!upd.changes) {
      throw new ServiceError(409, 'CONCURRENT_STOCK_CONFLICT', 'Stock changed concurrently. Please retry.');
    }
    const pathText = lot.toolbox_id
      ? pathMap.get(lot.toolbox_id)?.pathText || 'Toolbox'
      : lot.bin_label || lot.legacy_location_text || 'Unassigned Storage';
    results.push({
      lotId: lot.id,
      toolboxId: lot.toolbox_id || null,
      pathText,
      binLabel: lot.bin_label || '',
      quantity: qty,
      beforeQty: before,
      afterQty: after,
      unitCostPaise: lot.unit_cost_paise,
      currency: lot.currency || 'INR',
    });
  }
  return results;
}

export interface AllocateItemInput {
  itemId: string;
  quantity: number;
  lotAllocations?: Array<{ lotId: string; quantity: number }>;
  notes?: string;
}

export interface AllocateStockInput {
  projectId: string;
  items: AllocateItemInput[];
  operationId?: string;
  notes?: string;
}

export function allocateStockToProject(
  db: DatabaseSync,
  input: AllocateStockInput
): {
  allocations: InventoryProjectAllocation[];
  idempotentReplay: boolean;
} {
  if (!input.projectId) {
    throw new ServiceError(400, 'VALIDATION', 'Project ID is required.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'Select at least one component to allocate.');
  }
  const baseOpId = input.operationId ? String(input.operationId).trim() : '';

  return runImmediate(db, () => {
    const project = db
      .prepare('SELECT id, title, deleted_at FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(input.projectId) as { id: string; title: string; deleted_at: string | null } | undefined;
    if (!project) {
      throw new ServiceError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    // Check idempotent replay before modifying stock
    if (baseOpId) {
      const existingReplay = db
        .prepare(
          `SELECT a.*, p.title AS live_project_title, p.status AS live_project_status, p.deleted_at AS live_project_deleted_at,
                  i.name AS item_name, i.model_type AS item_model_type, i.unit AS item_unit,
                  i.parent_group_id, pg.name AS parent_group_name
           FROM inventory_project_allocations a
           LEFT JOIN projects p ON p.id = a.project_id
           LEFT JOIN inventory_items i ON i.id = a.item_id
           LEFT JOIN inventory_items pg ON pg.id = i.parent_group_id
           WHERE (a.operation_id = ? OR a.operation_id LIKE ?) AND a.deleted_at IS NULL`
        )
        .all(baseOpId, `${baseOpId}:%`) as unknown as RawAllocationRow[];
      if (existingReplay.length > 0) {
        return {
          allocations: existingReplay.map(mapAllocationRow),
          idempotentReplay: true,
        };
      }
    }

    const createdIds: string[] = [];
    const ts = nowIso();

    for (let idx = 0; idx < input.items.length; idx++) {
      const reqItem = input.items[idx];
      const qty = roundQty(Number(reqItem.quantity || 0));
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new ServiceError(400, 'VALIDATION', 'Allocation quantity must be greater than zero.');
      }

      const item = db
        .prepare('SELECT id, name, model_type, unit, item_mode, quantity_unknown, unit_price_paise, price_unknown, currency FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
        .get(reqItem.itemId) as
        | {
            id: string;
            name: string;
            model_type: string;
            unit: string;
            item_mode: string;
            quantity_unknown: number;
            unit_price_paise: number;
            price_unknown: number;
            currency: string;
          }
        | undefined;
      if (!item) {
        throw new ServiceError(404, 'ITEM_NOT_FOUND', 'Component not found in Tools & Components.');
      }
      if (item.item_mode === 'multiple') {
        throw new ServiceError(
          400,
          'GROUP_NOT_ALLOCATABLE',
          `"${item.name}" is a parent group. Select one of its specific variants to allocate.`
        );
      }

      const deducted = deductFromLots(db, item.id, qty, reqItem.lotAllocations);

      for (let lIdx = 0; lIdx < deducted.length; lIdx++) {
        const d = deducted[lIdx];
        const allocId = newId();
        const opKey = baseOpId
          ? `${baseOpId}:${idx}:${lIdx}`
          : null;
        const unitCost =
          d.unitCostPaise !== null && d.unitCostPaise > 0
            ? d.unitCostPaise
            : !item.price_unknown && item.unit_price_paise > 0
              ? Number(item.unit_price_paise)
              : null;

        db.prepare(
          `INSERT INTO inventory_project_allocations (
            id, item_id, project_id, project_title_snapshot, stock_lot_id, toolbox_id,
            toolbox_path_snapshot, bin_label_snapshot, quantity, returned_quantity, consumed_quantity,
            status, unit_cost_paise, currency, operation_id, notes, allocated_at, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)`
        ).run(
          allocId,
          item.id,
          project.id,
          project.title,
          d.lotId,
          d.toolboxId,
          d.pathText,
          d.binLabel,
          d.quantity,
          unitCost,
          d.currency || item.currency || 'INR',
          opKey,
          String(reqItem.notes ?? input.notes ?? '').trim(),
          ts,
          ts,
          ts
        );
        createdIds.push(allocId);

        recordMovement(db, {
          itemId: item.id,
          movementType: 'allocate',
          deltaQuantity: -d.quantity,
          beforeQuantity: d.beforeQty,
          afterQuantity: d.afterQty,
          fromToolboxId: d.toolboxId,
          fromPathSnapshot: d.pathText,
          toPathSnapshot: `Project: ${project.title}`,
          purpose: `Allocated to project "${project.title}"`,
          projectId: project.id,
          notes: String(reqItem.notes ?? input.notes ?? '').trim(),
        });
      }

      syncItemTotalsFromLots(db, item.id);
      recordProjectActivity(
        db,
        project.id,
        'stock_allocated',
        `Allocated ${qty} ${item.unit || 'pcs'} × "${item.name}${item.model_type && item.model_type !== item.name ? ` (${item.model_type})` : ''}" from Tools & Components`,
        {
          inventoryItemId: item.id,
          qty,
          sources: deducted.map((d) => ({ lotId: d.lotId, pathText: d.pathText, quantity: d.quantity })),
        }
      );
    }

    return {
      allocations: createdIds.map((id) => mapAllocationRow(getAllocationRowOrThrow(db, id))),
      idempotentReplay: false,
    };
  });
}

export function returnAllocationStock(
  db: DatabaseSync,
  allocationId: string,
  input: {
    quantity?: number;
    targetToolboxId?: string | null;
    binLabel?: string;
    notes?: string;
  }
): InventoryProjectAllocation {
  return runImmediate(db, () => {
    const row = getAllocationRowOrThrow(db, allocationId);
    if (row.status !== 'active' && row.status !== 'archived_project') {
      throw new ServiceError(409, 'ALLOCATION_CLOSED', 'This allocation is no longer active and cannot be returned.');
    }
    const currentActive = activeQtyOf(row);
    const qty = input.quantity !== undefined ? roundQty(Number(input.quantity)) : currentActive;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ServiceError(400, 'VALIDATION', 'Return quantity must be greater than zero.');
    }
    if (qty > currentActive + 1e-6) {
      throw new ServiceError(400, 'EXCEEDS_ALLOCATED', `Cannot return ${qty}; only ${currentActive} currently assigned.`);
    }

    const useOriginal = input.targetToolboxId === undefined;
    const destToolboxId = useOriginal ? row.toolbox_id : input.targetToolboxId || null;
    const destBin = input.binLabel !== undefined ? String(input.binLabel) : useOriginal ? row.bin_label_snapshot : '';

    const dest = incrementDestinationLot(
      db,
      row.item_id,
      destToolboxId,
      destBin,
      qty,
      row.unit_cost_paise,
      row.currency,
      useOriginal ? row.stock_lot_id : null
    );
    syncItemTotalsFromLots(db, row.item_id);

    const nextReturned = roundQty(Number(row.returned_quantity || 0) + qty);
    const remaining = Math.max(0, roundQty(Number(row.quantity) - nextReturned - Number(row.consumed_quantity || 0)));
    const nextStatus: InventoryAllocationStatus =
      remaining <= 1e-6
        ? Number(row.consumed_quantity || 0) > 0
          ? 'consumed'
          : 'returned'
        : (row.status as InventoryAllocationStatus);
    const ts = nowIso();
    const noteAppend = input.notes ? (row.notes ? `${row.notes}\n${input.notes}` : input.notes) : row.notes;

    db.prepare(
      `UPDATE inventory_project_allocations
       SET returned_quantity = ?, status = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextReturned, nextStatus, noteAppend, ts, row.id);

    recordMovement(db, {
      itemId: row.item_id,
      movementType: 'return',
      deltaQuantity: qty,
      beforeQuantity: dest.beforeQty,
      afterQuantity: dest.afterQty,
      fromPathSnapshot: `Project: ${row.live_project_title || row.project_title_snapshot}`,
      toToolboxId: destToolboxId,
      toPathSnapshot: dest.pathText,
      purpose: `Returned from project "${row.live_project_title || row.project_title_snapshot}"`,
      projectId: row.project_id,
      notes: input.notes || '',
    });

    if (!row.live_project_deleted_at) {
      recordProjectActivity(
        db,
        row.project_id,
        'stock_released',
        `Returned ${qty} ${row.item_unit || 'pcs'} × "${row.item_name || 'Component'}" to ${dest.pathText}`,
        { inventoryItemId: row.item_id, allocationId: row.id, qty, destination: dest.pathText }
      );
    }

    return mapAllocationRow(getAllocationRowOrThrow(db, row.id));
  });
}

export function transferAllocationToProject(
  db: DatabaseSync,
  allocationId: string,
  input: {
    targetProjectId: string;
    quantity?: number;
    notes?: string;
    operationId?: string;
  }
): { source: InventoryProjectAllocation; target: InventoryProjectAllocation } {
  if (!input.targetProjectId) {
    throw new ServiceError(400, 'VALIDATION', 'Select a destination project.');
  }
  return runImmediate(db, () => {
    const row = getAllocationRowOrThrow(db, allocationId);
    if (row.status !== 'active' && row.status !== 'archived_project') {
      throw new ServiceError(409, 'ALLOCATION_CLOSED', 'This allocation is no longer active.');
    }
    if (input.targetProjectId === row.project_id) {
      throw new ServiceError(400, 'SAME_PROJECT', 'Choose a different destination project.');
    }
    const targetProject = db
      .prepare('SELECT id, title FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(input.targetProjectId) as { id: string; title: string } | undefined;
    if (!targetProject) {
      throw new ServiceError(404, 'PROJECT_NOT_FOUND', 'Destination project not found.');
    }

    const currentActive = activeQtyOf(row);
    const qty = input.quantity !== undefined ? roundQty(Number(input.quantity)) : currentActive;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ServiceError(400, 'VALIDATION', 'Transfer quantity must be greater than zero.');
    }
    if (qty > currentActive + 1e-6) {
      throw new ServiceError(400, 'EXCEEDS_ALLOCATED', `Cannot transfer ${qty}; only ${currentActive} currently assigned.`);
    }

    // IMPORTANT: Direct project-to-project transfer NEVER modifies inventory_stock_lots / Available stock!
    const ts = nowIso();
    const nextQty = roundQty(Number(row.quantity) - qty);
    const remaining = Math.max(0, roundQty(nextQty - Number(row.returned_quantity || 0) - Number(row.consumed_quantity || 0)));
    const nextStatus: InventoryAllocationStatus =
      remaining <= 1e-6
        ? Number(row.consumed_quantity || 0) > 0
          ? 'consumed'
          : Number(row.returned_quantity || 0) > 0
            ? 'returned'
            : 'transferred'
        : (row.status as InventoryAllocationStatus);

    // Keep source record truthful: reduce quantity for the transferred units (full transfer flips status to 'transferred')
    if (nextQty <= 1e-6 && Number(row.returned_quantity || 0) === 0 && Number(row.consumed_quantity || 0) === 0) {
      db.prepare("UPDATE inventory_project_allocations SET status = 'transferred', notes = ?, updated_at = ? WHERE id = ?").run(
        input.notes ? `${row.notes ? `${row.notes}\n` : ''}Transferred ${qty} to ${targetProject.title}. ${input.notes}`.trim() : `${row.notes ? `${row.notes}\n` : ''}Transferred ${qty} to ${targetProject.title}`.trim(),
        ts,
        row.id
      );
    } else {
      db.prepare(
        'UPDATE inventory_project_allocations SET quantity = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?'
      ).run(
        nextQty,
        nextStatus,
        `${row.notes ? `${row.notes}\n` : ''}Transferred ${qty} to ${targetProject.title}`.trim(),
        ts,
        row.id
      );
    }

    const newAllocId = newId();
    db.prepare(
      `INSERT INTO inventory_project_allocations (
        id, item_id, project_id, project_title_snapshot, stock_lot_id, toolbox_id,
        toolbox_path_snapshot, bin_label_snapshot, quantity, returned_quantity, consumed_quantity,
        status, unit_cost_paise, currency, operation_id, notes, allocated_at, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      newAllocId,
      row.item_id,
      targetProject.id,
      targetProject.title,
      row.stock_lot_id,
      row.toolbox_id,
      row.toolbox_path_snapshot,
      row.bin_label_snapshot,
      qty,
      row.unit_cost_paise,
      row.currency,
      input.operationId || null,
      String(input.notes || `Transferred from "${row.live_project_title || row.project_title_snapshot}"`),
      ts,
      ts,
      ts
    );

    recordMovement(db, {
      itemId: row.item_id,
      movementType: 'transfer',
      deltaQuantity: 0,
      beforeQuantity: null,
      afterQuantity: null,
      fromPathSnapshot: `Project: ${row.live_project_title || row.project_title_snapshot}`,
      toPathSnapshot: `Project: ${targetProject.title}`,
      purpose: `Transferred ${qty} from "${row.live_project_title || row.project_title_snapshot}" to "${targetProject.title}"`,
      projectId: targetProject.id,
      notes: input.notes || '',
    });

    if (!row.live_project_deleted_at) {
      recordProjectActivity(
        db,
        row.project_id,
        'stock_transferred',
        `Transferred ${qty} ${row.item_unit || 'pcs'} × "${row.item_name || 'Component'}" to "${targetProject.title}"`,
        { inventoryItemId: row.item_id, targetProjectId: targetProject.id, qty }
      );
    }
    recordProjectActivity(
      db,
      targetProject.id,
      'stock_allocated',
      `Received ${qty} ${row.item_unit || 'pcs'} × "${row.item_name || 'Component'}" from "${row.live_project_title || row.project_title_snapshot}"`,
      { inventoryItemId: row.item_id, sourceProjectId: row.project_id, qty }
    );

    return {
      source: mapAllocationRow(getAllocationRowOrThrow(db, row.id)),
      target: mapAllocationRow(getAllocationRowOrThrow(db, newAllocId)),
    };
  });
}

export function consumeAllocationStock(
  db: DatabaseSync,
  allocationId: string,
  input: { quantity?: number; notes?: string }
): InventoryProjectAllocation {
  return runImmediate(db, () => {
    const row = getAllocationRowOrThrow(db, allocationId);
    if (row.status !== 'active' && row.status !== 'archived_project') {
      throw new ServiceError(409, 'ALLOCATION_CLOSED', 'This allocation is no longer active.');
    }
    const currentActive = activeQtyOf(row);
    const qty = input.quantity !== undefined ? roundQty(Number(input.quantity)) : currentActive;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ServiceError(400, 'VALIDATION', 'Consumed quantity must be greater than zero.');
    }
    if (qty > currentActive + 1e-6) {
      throw new ServiceError(400, 'EXCEEDS_ALLOCATED', `Cannot consume ${qty}; only ${currentActive} currently assigned.`);
    }

    const nextConsumed = roundQty(Number(row.consumed_quantity || 0) + qty);
    const remaining = Math.max(0, roundQty(Number(row.quantity) - Number(row.returned_quantity || 0) - nextConsumed));
    const nextStatus: InventoryAllocationStatus =
      remaining <= 1e-6 ? 'consumed' : (row.status as InventoryAllocationStatus);
    const ts = nowIso();
    const nextNotes = input.notes ? `${row.notes ? `${row.notes}\n` : ''}Consumed ${qty}: ${input.notes}` : row.notes;

    db.prepare(
      'UPDATE inventory_project_allocations SET consumed_quantity = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?'
    ).run(nextConsumed, nextStatus, nextNotes, ts, row.id);

    recordMovement(db, {
      itemId: row.item_id,
      movementType: 'consume',
      deltaQuantity: -qty,
      beforeQuantity: null,
      afterQuantity: null,
      fromPathSnapshot: `Project: ${row.live_project_title || row.project_title_snapshot}`,
      toPathSnapshot: 'Consumed / Lost / Disposed',
      purpose: `Permanently consumed in "${row.live_project_title || row.project_title_snapshot}"`,
      projectId: row.project_id,
      notes: input.notes || '',
    });

    if (!row.live_project_deleted_at) {
      recordProjectActivity(
        db,
        row.project_id,
        'stock_consumed',
        `Marked ${qty} ${row.item_unit || 'pcs'} × "${row.item_name || 'Component'}" as consumed / disposed`,
        { inventoryItemId: row.item_id, allocationId: row.id, qty }
      );
    }

    return mapAllocationRow(getAllocationRowOrThrow(db, row.id));
  });
}

export function reverseConsumeAllocation(
  db: DatabaseSync,
  allocationId: string,
  input: {
    quantity?: number;
    restoreTo?: 'project' | 'storage';
    targetToolboxId?: string | null;
    binLabel?: string;
    notes?: string;
  }
): InventoryProjectAllocation {
  return runImmediate(db, () => {
    const row = getAllocationRowOrThrow(db, allocationId);
    const consumed = Number(row.consumed_quantity || 0);
    if (consumed <= 1e-6) {
      throw new ServiceError(400, 'NOTHING_TO_REVERSE', 'This allocation has no consumed units to reverse.');
    }
    const qty = input.quantity !== undefined ? roundQty(Number(input.quantity)) : consumed;
    if (!Number.isFinite(qty) || qty <= 0 || qty > consumed + 1e-6) {
      throw new ServiceError(400, 'VALIDATION', `Enter a quantity between 0 and ${consumed}.`);
    }

    const restoreTo = input.restoreTo || (row.live_project_deleted_at ? 'storage' : 'project');
    const nextConsumed = Math.max(0, roundQty(consumed - qty));
    let nextReturned = Number(row.returned_quantity || 0);
    const ts = nowIso();

    if (restoreTo === 'storage') {
      const destToolboxId = input.targetToolboxId !== undefined ? input.targetToolboxId : row.toolbox_id;
      const destBin = input.binLabel !== undefined ? input.binLabel : row.bin_label_snapshot;
      const dest = incrementDestinationLot(
        db,
        row.item_id,
        destToolboxId || null,
        destBin,
        qty,
        row.unit_cost_paise,
        row.currency,
        input.targetToolboxId === undefined ? row.stock_lot_id : null
      );
      syncItemTotalsFromLots(db, row.item_id);
      nextReturned = roundQty(nextReturned + qty);

      recordMovement(db, {
        itemId: row.item_id,
        movementType: 'return',
        deltaQuantity: qty,
        beforeQuantity: dest.beforeQty,
        afterQuantity: dest.afterQty,
        fromPathSnapshot: 'Consumed (Reversed)',
        toToolboxId: destToolboxId || null,
        toPathSnapshot: dest.pathText,
        purpose: `Reversed consumption to ${dest.pathText}`,
        projectId: row.project_id,
        notes: input.notes || '',
      });
    } else {
      recordMovement(db, {
        itemId: row.item_id,
        movementType: 'adjust',
        deltaQuantity: qty,
        beforeQuantity: null,
        afterQuantity: null,
        fromPathSnapshot: 'Consumed (Reversed)',
        toPathSnapshot: `Project: ${row.live_project_title || row.project_title_snapshot}`,
        purpose: `Reversed consumption back into "${row.live_project_title || row.project_title_snapshot}"`,
        projectId: row.project_id,
        notes: input.notes || '',
      });
    }

    const remaining = Math.max(0, roundQty(Number(row.quantity) - nextReturned - nextConsumed));
    const nextStatus: InventoryAllocationStatus =
      remaining > 1e-6
        ? row.live_project_deleted_at
          ? 'archived_project'
          : 'active'
        : nextConsumed > 0
          ? 'consumed'
          : 'returned';

    db.prepare(
      'UPDATE inventory_project_allocations SET consumed_quantity = ?, returned_quantity = ?, status = ?, updated_at = ? WHERE id = ?'
    ).run(nextConsumed, nextReturned, nextStatus, ts, row.id);

    return mapAllocationRow(getAllocationRowOrThrow(db, row.id));
  });
}

export function editAllocationQuantity(
  db: DatabaseSync,
  allocationId: string,
  input: {
    newQuantity: number;
    decreaseAction?: 'return' | 'transfer' | 'consume';
    targetToolboxId?: string | null;
    binLabel?: string;
    targetProjectId?: string;
    lotAllocations?: Array<{ lotId: string; quantity: number }>;
    notes?: string;
  }
): InventoryProjectAllocation {
  const desired = roundQty(Number(input.newQuantity));
  if (!Number.isFinite(desired) || desired < 0) {
    throw new ServiceError(400, 'VALIDATION', 'Quantity cannot be negative.');
  }

  return runImmediate(db, () => {
    const row = getAllocationRowOrThrow(db, allocationId);
    if (row.status !== 'active' && row.status !== 'archived_project') {
      throw new ServiceError(409, 'ALLOCATION_CLOSED', 'Only active allocations can be edited.');
    }
    const currentActive = activeQtyOf(row);
    const delta = roundQty(desired - currentActive);
    if (Math.abs(delta) <= 1e-6) {
      return mapAllocationRow(row);
    }

    if (delta > 0) {
      // Increase: deduct ONLY the delta from stock (prefer same lot if no explicit lots passed)
      const explicit =
        input.lotAllocations && input.lotAllocations.length > 0
          ? input.lotAllocations
          : row.stock_lot_id
            ? [{ lotId: row.stock_lot_id, quantity: delta }]
            : undefined;
      let deducted;
      try {
        deducted = deductFromLots(db, row.item_id, delta, explicit);
      } catch (err) {
        // If the original lot is short and caller didn't explicitly lock lots, fall back to available lots across toolboxes
        if (!input.lotAllocations && err instanceof ServiceError && err.code === 'INSUFFICIENT_STOCK') {
          deducted = deductFromLots(db, row.item_id, delta, undefined);
        } else {
          throw err;
        }
      }
      syncItemTotalsFromLots(db, row.item_id);
      const ts = nowIso();
      db.prepare('UPDATE inventory_project_allocations SET quantity = ?, updated_at = ? WHERE id = ?').run(
        roundQty(Number(row.quantity) + delta),
        ts,
        row.id
      );
      for (const d of deducted) {
        recordMovement(db, {
          itemId: row.item_id,
          movementType: 'allocate',
          deltaQuantity: -d.quantity,
          beforeQuantity: d.beforeQty,
          afterQuantity: d.afterQty,
          fromToolboxId: d.toolboxId,
          fromPathSnapshot: d.pathText,
          toPathSnapshot: `Project: ${row.live_project_title || row.project_title_snapshot}`,
          purpose: `Increased allocation (+${d.quantity}) for "${row.live_project_title || row.project_title_snapshot}"`,
          projectId: row.project_id,
          notes: input.notes || '',
        });
      }
      if (!row.live_project_deleted_at) {
        recordProjectActivity(
          db,
          row.project_id,
          'stock_allocated',
          `Increased "${row.item_name || 'Component'}" allocation by +${delta} (${currentActive} → ${desired})`,
          { inventoryItemId: row.item_id, allocationId: row.id, delta, newQuantity: desired }
        );
      }
      return mapAllocationRow(getAllocationRowOrThrow(db, row.id));
    }

    // Decrease: handle ONLY the delta magnitude via return / transfer / consume
    const dec = roundQty(-delta);
    const action = input.decreaseAction || 'return';
    if (action === 'consume') {
      return consumeAllocationStock(db, row.id, { quantity: dec, notes: input.notes });
    }
    if (action === 'transfer') {
      if (!input.targetProjectId) {
        throw new ServiceError(400, 'VALIDATION', 'Select a destination project for the transferred units.');
      }
      return transferAllocationToProject(db, row.id, {
        quantity: dec,
        targetProjectId: input.targetProjectId,
        notes: input.notes,
      }).source;
    }
    return returnAllocationStock(db, row.id, {
      quantity: dec,
      targetToolboxId: input.targetToolboxId,
      binLabel: input.binLabel,
      notes: input.notes,
    });
  });
}

export function disposeProjectAllocations(
  db: DatabaseSync,
  projectId: string,
  input: {
    action: 'return' | 'transfer' | 'retain_archived' | 'consume';
    targetToolboxId?: string | null;
    targetProjectId?: string;
    binLabel?: string;
    notes?: string;
  }
): { processed: number; totalUnits: number } {
  return runImmediate(db, () => {
    const activeRows = listProjectAllocations(db, { projectId, includeClosed: false }).filter(
      (a) => a.activeQuantity > 0
    );
    let processed = 0;
    let totalUnits = 0;
    const ts = nowIso();

    for (const a of activeRows) {
      processed++;
      totalUnits = roundQty(totalUnits + a.activeQuantity);
      if (input.action === 'return') {
        returnAllocationStock(db, a.id, {
          quantity: a.activeQuantity,
          targetToolboxId: input.targetToolboxId,
          binLabel: input.binLabel,
          notes: input.notes || 'Returned during project disposition',
        });
      } else if (input.action === 'transfer') {
        if (!input.targetProjectId) {
          throw new ServiceError(400, 'VALIDATION', 'Select a destination project for transfer.');
        }
        transferAllocationToProject(db, a.id, {
          quantity: a.activeQuantity,
          targetProjectId: input.targetProjectId,
          notes: input.notes || 'Transferred during project disposition',
        });
      } else if (input.action === 'consume') {
        consumeAllocationStock(db, a.id, {
          quantity: a.activeQuantity,
          notes: input.notes || 'Consumed during project disposition',
        });
      } else {
        db.prepare(
          "UPDATE inventory_project_allocations SET status = 'archived_project', updated_at = ? WHERE id = ?"
        ).run(ts, a.id);
      }
    }

    return { processed, totalUnits };
  });
}

export function confirmLegacyResourceLink(
  db: DatabaseSync,
  projectId: string,
  resourceId: string,
  input: {
    action: 'allocate' | 'keep_reference';
    quantity?: number;
    lotAllocations?: Array<{ lotId: string; quantity: number }>;
    notes?: string;
  }
): { allocation?: InventoryProjectAllocation; keptAsReference?: boolean } {
  return runImmediate(db, () => {
    const link = db
      .prepare('SELECT * FROM project_resource_links WHERE id = ? AND project_id = ?')
      .get(resourceId, projectId) as Record<string, unknown> | undefined;
    if (!link) {
      throw new ServiceError(404, 'NOT_FOUND', 'Legacy resource link not found.');
    }
    const ts = nowIso();
    if (input.action === 'keep_reference') {
      db.prepare(
        "UPDATE project_resource_links SET allocation_status = 'reusable', updated_at = ? WHERE id = ?"
      ).run(ts, resourceId);
      return { keptAsReference: true };
    }
    if (!link.inventory_item_id) {
      throw new ServiceError(400, 'NO_INVENTORY_LINK', 'This row is not linked to an inventory item.');
    }
    const qty = roundQty(Number(input.quantity ?? link.required_qty ?? 1));
    const res = allocateStockToProject(db, {
      projectId,
      items: [
        {
          itemId: String(link.inventory_item_id),
          quantity: qty,
          lotAllocations: input.lotAllocations,
          notes: input.notes || String(link.notes || 'Confirmed from legacy project link'),
        },
      ],
      operationId: `confirm-legacy:${resourceId}`,
    });
    db.prepare(
      "UPDATE project_resource_links SET stock_committed = 1, allocation_status = 'allocated', required_qty = ?, updated_at = ? WHERE id = ?"
    ).run(qty, ts, resourceId);
    return { allocation: res.allocations[0] };
  });
}
