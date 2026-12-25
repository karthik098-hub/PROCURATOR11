import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProcuratorDatabase, newId, nowIso } from '../src/server/db';
import { buildCompleteBackupArchive, verifyBackupArchive, restoreBackupArchive } from '../src/server/backupService';
import {
  commitInventoryImport,
  createInventoryItem,
  createToolbox,
  getInventoryItemById,
  listAllInventoryItems,
  searchInventory,
  updateInventoryItemFull,
} from '../src/server/inventoryService';
import {
  allocateStockToProject,
  confirmLegacyResourceLink,
  consumeAllocationStock,
  countActiveProjectAllocations,
  disposeProjectAllocations,
  editAllocationQuantity,
  listProjectAllocations,
  returnAllocationStock,
  reverseConsumeAllocation,
  transferAllocationToProject,
} from '../src/server/inventoryAllocationService';
import { getProjectWorkspaceBundle } from '../src/server/projectService';

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-inv-v3-'));
  const pdb = new ProcuratorDatabase(dir);
  return {
    dir,
    pdb,
    db: pdb.db,
    cleanup: () => {
      try {
        pdb.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function insertProject(db: ProcuratorDatabase['db'], title: string, status = 'In Progress'): string {
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO projects (
      id, title, category, objective, requirements, current_stage, status, priority,
      start_date, target_date, milestones_json, tool_requirements_json, important_links_json,
      logs_json, ideas_problems_json, created_at, deleted_at
    ) VALUES (?, ?, 'Hardware', '', '', 'Planning', ?, 'medium', NULL, NULL, '[]', '[]', '[]', '[]', '[]', ?, NULL)`
  ).run(id, title, status, ts);
  return id;
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function run() {
  // 1. Exact SI-unit stock reconciliation across two toolboxes and two projects
  await test('Exact multi-toolbox allocation, search reconciliation & parent group exclusion', () => {
    const t = createTempDb();
    try {
      const tbA = createToolbox(t.db, { name: 'Room Shelf' });
      const tbB = createToolbox(t.db, { name: 'Lab Box' });
      const capGroup = createInventoryItem(t.db, { itemMode: 'multiple', name: 'Ceramic Capacitors', unit: 'pcs' });
      const v100nF = createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: capGroup.id,
        name: '100 nF',
        modelType: '100 nF',
        quantity: 12,
        unit: 'pcs',
        toolboxId: tbA.id,
        binLabel: 'Drawer A',
        unitPricePaise: 200,
      });
      // Add second stock lot of 8 pcs in Lab Box => 20 total
      const lotBId = newId();
      const ts = nowIso();
      t.db.prepare(
        `INSERT INTO inventory_stock_lots (
          id, item_id, toolbox_id, bin_label, legacy_location_text, quantity, reserved_quantity,
          unit_cost_paise, total_cost_paise, price_basis, currency, supplier, notes, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, 'Bin B', '', 8, 0, 200, NULL, 'unit', 'INR', '', '', ?, ?, NULL)`
      ).run(lotBId, v100nF.id, tbB.id, ts, ts);
      const lotAId = (getInventoryItemById(t.db, v100nF.id)!.stockLots || []).find((l) => l.toolboxId === tbA.id)!.id;

      // Distractor SI-prefix variants that must NOT pollute exact "100 nF" totals
      createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: capGroup.id,
        name: '10 µF',
        modelType: '10 µF',
        quantity: 50,
        unit: 'pcs',
        toolboxId: tbA.id,
      });
      createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: capGroup.id,
        name: '10 mF',
        modelType: '10 mF',
        quantity: 30,
        unit: 'pcs',
        toolboxId: tbA.id,
      });

      const projA = insertProject(t.db, 'Project Alpha');
      const projB = insertProject(t.db, 'Project Beta');

      // Allocate 5 pcs to Project Alpha (3 from tbA, 2 from tbB)
      allocateStockToProject(t.db, {
        projectId: projA,
        operationId: 'op-alpha-5',
        items: [
          {
            itemId: v100nF.id,
            quantity: 5,
            lotAllocations: [
              { lotId: lotAId, quantity: 3 },
              { lotId: lotBId, quantity: 2 },
            ],
          },
        ],
      });

      // Verify idempotent replay does NOT double-deduct!
      const replay = allocateStockToProject(t.db, {
        projectId: projA,
        operationId: 'op-alpha-5',
        items: [
          {
            itemId: v100nF.id,
            quantity: 5,
            lotAllocations: [
              { lotId: lotAId, quantity: 3 },
              { lotId: lotBId, quantity: 2 },
            ],
          },
        ],
      });
      assert.equal(replay.idempotentReplay, true);

      let s1 = searchInventory(t.db, { q: '100 nF' });
      assert.equal(s1.exactCombinedTotalKnown, 15);
      assert.equal(s1.exactCombinedInProjects, 5);
      assert.equal(s1.exactCombinedTotalTracked, 20);
      assert.equal(s1.exactResults.length, 1);
      assert.equal(s1.exactResults[0].itemId, v100nF.id);

      // Allocate 3 pcs to Project Beta (from Lab Box)
      allocateStockToProject(t.db, {
        projectId: projB,
        operationId: 'op-beta-3',
        items: [
          {
            itemId: v100nF.id,
            quantity: 3,
            lotAllocations: [{ lotId: lotBId, quantity: 3 }],
          },
        ],
      });

      s1 = searchInventory(t.db, { q: '100 nF' });
      assert.equal(s1.exactCombinedTotalKnown, 12);
      assert.equal(s1.exactCombinedInProjects, 8);
      assert.equal(s1.exactCombinedTotalTracked, 20);

      // Parent group must be rejected as non-allocatable
      assert.throws(() => {
        allocateStockToProject(t.db, {
          projectId: projA,
          items: [{ itemId: capGroup.id, quantity: 1 }],
        });
      }, /parent group/i);

      // Search filters: in_projects & projectId
      const inProjOnly = searchInventory(t.db, { q: '100 nF', stockFilter: 'in_projects', projectId: projB });
      assert.equal(inProjOnly.exactResults.length, 1);
      assert.equal(inProjOnly.exactResults[0].inProjectsQuantity, 8);

      // Zero accidental Money Manager expenses created!
      const txCount = t.db.prepare('SELECT COUNT(*) AS cnt FROM financial_transactions').get() as { cnt: number };
      assert.equal(txCount.cnt, 0);
    } finally {
      t.cleanup();
    }
  });

  // 2. Edit delta-only, partial return to DIFFERENT toolbox, direct Project A->B transfer
  await test('Delta-only edit, partial return to different toolbox, and direct project-to-project transfer', () => {
    const t = createTempDb();
    try {
      const tbOrig = createToolbox(t.db, { name: 'Origin Box' });
      const tbOther = createToolbox(t.db, { name: 'Bench Bin' });
      const mcu = createInventoryItem(t.db, {
        name: 'ESP32 DevKit',
        quantity: 10,
        unit: 'pcs',
        toolboxId: tbOrig.id,
        binLabel: 'Slot 1',
      });
      const projA = insertProject(t.db, 'Drone FC');
      const projB = insertProject(t.db, 'Weather Node');

      const [allocA] = allocateStockToProject(t.db, {
        projectId: projA,
        items: [{ itemId: mcu.id, quantity: 5 }],
      }).allocations;
      assert.equal(getInventoryItemById(t.db, mcu.id)!.availableQuantity, 5);

      // Edit 5 -> 7: deducts ONLY 2 (avail becomes 3)
      const edited = editAllocationQuantity(t.db, allocA.id, { newQuantity: 7 });
      assert.equal(edited.activeQuantity, 7);
      assert.equal(getInventoryItemById(t.db, mcu.id)!.availableQuantity, 3);
      assert.equal(getInventoryItemById(t.db, mcu.id)!.inProjectsQuantity, 7);

      // Partial return 2 units to a DIFFERENT toolbox
      returnAllocationStock(t.db, allocA.id, {
        quantity: 2,
        targetToolboxId: tbOther.id,
        binLabel: 'Tray 9',
      });
      const afterReturn = getInventoryItemById(t.db, mcu.id)!;
      assert.equal(afterReturn.availableQuantity, 5);
      assert.equal(afterReturn.inProjectsQuantity, 5);
      assert.equal(afterReturn.totalTrackedQuantity, 10);
      assert.ok(afterReturn.stockLots!.some((l) => l.toolboxId === tbOther.id && l.quantity === 2));

      // Direct transfer 1 unit Project A -> Project B NEVER inflates Available!
      const xfer = transferAllocationToProject(t.db, allocA.id, {
        targetProjectId: projB,
        quantity: 1,
      });
      assert.equal(xfer.source.activeQuantity, 4);
      assert.equal(xfer.target.activeQuantity, 1);
      const afterXfer = getInventoryItemById(t.db, mcu.id)!;
      assert.equal(afterXfer.availableQuantity, 5);
      assert.equal(afterXfer.inProjectsQuantity, 5);
      assert.equal(afterXfer.totalTrackedQuantity, 10);
    } finally {
      t.cleanup();
    }
  });

  // 3. Permanent consumption + reverse consumption
  await test('Permanent consumption separates from Total tracked and supports reverse consume', () => {
    const t = createTempDb();
    try {
      const tb = createToolbox(t.db, { name: 'Parts Case' });
      const res = createInventoryItem(t.db, { name: 'MOSFET', modelType: 'IRLZ44N', quantity: 6, toolboxId: tb.id });
      const proj = insertProject(t.db, 'Motor Driver');

      const [alloc] = allocateStockToProject(t.db, {
        projectId: proj,
        items: [{ itemId: res.id, quantity: 4 }],
      }).allocations;

      // Consume 2 permanently => avail=2, inProjects=2, totalTracked=4, consumed=2
      consumeAllocationStock(t.db, alloc.id, { quantity: 2, notes: 'Fried during surge test' });
      let item = getInventoryItemById(t.db, res.id)!;
      assert.equal(item.availableQuantity, 2);
      assert.equal(item.inProjectsQuantity, 2);
      assert.equal(item.totalTrackedQuantity, 4);
      assert.equal(item.consumedQuantity, 2);

      // Reverse 1 unit back to storage => avail=3, inProjects=2, totalTracked=5, consumed=1
      reverseConsumeAllocation(t.db, alloc.id, { quantity: 1, restoreTo: 'storage' });
      item = getInventoryItemById(t.db, res.id)!;
      assert.equal(item.availableQuantity, 3);
      assert.equal(item.inProjectsQuantity, 2);
      assert.equal(item.totalTrackedQuantity, 5);
      assert.equal(item.consumedQuantity, 1);

      // Reverse remaining 1 unit back to active project => avail=3, inProjects=3, totalTracked=6, consumed=0
      reverseConsumeAllocation(t.db, alloc.id, { quantity: 1, restoreTo: 'project' });
      item = getInventoryItemById(t.db, res.id)!;
      assert.equal(item.availableQuantity, 3);
      assert.equal(item.inProjectsQuantity, 3);
      assert.equal(item.totalTrackedQuantity, 6);
      assert.equal(item.consumedQuantity, 0);
    } finally {
      t.cleanup();
    }
  });

  // 4. Over-allocation rejected cleanly leaving zero negative balances
  await test('Over-allocation and fully_allocated filter behave atomically', () => {
    const t = createTempDb();
    try {
      const item = createInventoryItem(t.db, { name: 'OLED 0.96', quantity: 2, unit: 'pcs' });
      const proj = insertProject(t.db, 'Smart Clock');

      assert.throws(() => {
        allocateStockToProject(t.db, {
          projectId: proj,
          items: [{ itemId: item.id, quantity: 3 }],
        });
      }, /Only 2 available/);
      assert.equal(getInventoryItemById(t.db, item.id)!.availableQuantity, 2);
      assert.equal(listProjectAllocations(t.db, { projectId: proj }).length, 0);

      allocateStockToProject(t.db, {
        projectId: proj,
        items: [{ itemId: item.id, quantity: 2 }],
      });
      const fullyAlloc = searchInventory(t.db, { q: 'OLED 0.96', stockFilter: 'fully_allocated' });
      assert.equal(fullyAlloc.exactResults.length, 1);
      assert.equal(fullyAlloc.exactResults[0].availableQuantity, 0);
      assert.equal(fullyAlloc.exactResults[0].inProjectsQuantity, 2);
      const fullyAllocPrefix = searchInventory(t.db, { q: 'OLED', stockFilter: 'fully_allocated' });
      assert.equal(fullyAllocPrefix.exactResults.length + fullyAllocPrefix.relatedResults.length, 1);
    } finally {
      t.cleanup();
    }
  });

  // 5. Completing a project keeps allocations active; delete/archive disposition works explicitly
  await test('Completing preserves allocations; explicit disposition returns, transfers, consumes, or retains archived', () => {
    const t = createTempDb();
    try {
      const tb = createToolbox(t.db, { name: 'Main Box' });
      const sensor = createInventoryItem(t.db, { name: 'BME280', quantity: 10, toolboxId: tb.id });
      const pDone = insertProject(t.db, 'Completed Node', 'Completed');
      const pDrop = insertProject(t.db, 'Dropped Proto', 'Dropped');
      const pKeep = insertProject(t.db, 'Archived Rig', 'On Hold');
      const pDest = insertProject(t.db, 'Active Rig');

      allocateStockToProject(t.db, { projectId: pDone, items: [{ itemId: sensor.id, quantity: 2 }] });
      allocateStockToProject(t.db, { projectId: pDrop, items: [{ itemId: sensor.id, quantity: 3 }] });
      allocateStockToProject(t.db, { projectId: pKeep, items: [{ itemId: sensor.id, quantity: 2 }] });

      // Completing keeps 2 active
      assert.equal(countActiveProjectAllocations(t.db, pDone).totalUnits, 2);

      // Dispose pDrop by returning to storage
      disposeProjectAllocations(t.db, pDrop, { action: 'return' });
      assert.equal(countActiveProjectAllocations(t.db, pDrop).totalUnits, 0);
      assert.equal(getInventoryItemById(t.db, sensor.id)!.availableQuantity, 6);

      // Dispose pKeep as retain_archived (still counted in In Projects!)
      disposeProjectAllocations(t.db, pKeep, { action: 'retain_archived' });
      assert.equal(getInventoryItemById(t.db, sensor.id)!.inProjectsQuantity, 4);

      // Transfer pDone to pDest
      disposeProjectAllocations(t.db, pDone, { action: 'transfer', targetProjectId: pDest });
      assert.equal(countActiveProjectAllocations(t.db, pDest).totalUnits, 2);
      assert.equal(getInventoryItemById(t.db, sensor.id)!.totalTrackedQuantity, 10);
    } finally {
      t.cleanup();
    }
  });

  // 6. Legacy unquantified project_resource_links never auto-decremented; confirmed explicitly
  await test('Legacy unquantified reference links stay untouched until explicit confirmation', () => {
    const t = createTempDb();
    try {
      const item = createInventoryItem(t.db, { name: 'DRV8825', quantity: 5, unit: 'pcs' });
      const proj = insertProject(t.db, 'CNC Axis');
      const resId = newId();
      const ts = nowIso();
      t.db.prepare(
        `INSERT INTO project_resource_links (
          id, project_id, domain, resource_type, name, inventory_item_id,
          required_qty, unit, allocation_status, stock_committed,
          estimated_unit_cost_paise, url, notes, created_at, updated_at
        ) VALUES (?, ?, 'hardware', 'component', 'DRV8825', ?, 2, 'pcs', 'planned', 0, 10000, '', '', ?, ?)`
      ).run(resId, proj, item.id, ts, ts);

      // Confirm stock remained untouched at 5
      assert.equal(getInventoryItemById(t.db, item.id)!.availableQuantity, 5);
      const bundleBefore = getProjectWorkspaceBundle(t.db, proj)!;
      assert.equal(bundleBefore.allocationSummary.unquantifiedLegacyCount, 1);

      // Explicitly confirm allocate 2
      confirmLegacyResourceLink(t.db, proj, resId, { action: 'allocate', quantity: 2 });
      assert.equal(getInventoryItemById(t.db, item.id)!.availableQuantity, 3);
      assert.equal(getInventoryItemById(t.db, item.id)!.inProjectsQuantity, 2);
      const bundleAfter = getProjectWorkspaceBundle(t.db, proj)!;
      assert.equal(bundleAfter.allocationSummary.unquantifiedLegacyCount, 0);
      assert.equal(bundleAfter.allocations.length, 1);
    } finally {
      t.cleanup();
    }
  });

  // 7. Bulk import updates physical counts without erasing active project allocations
  await test('Bulk inventory import preserves active project allocations', () => {
    const t = createTempDb();
    try {
      const tb = createToolbox(t.db, { name: 'Bench' });
      const item = createInventoryItem(t.db, { name: 'STM32 BluePill', quantity: 10, toolboxId: tb.id });
      const proj = insertProject(t.db, 'Synth');
      allocateStockToProject(t.db, { projectId: proj, items: [{ itemId: item.id, quantity: 4 }] });
      assert.equal(getInventoryItemById(t.db, item.id)!.availableQuantity, 6);

      // Import JSON adding +5 more physical units into Bench
      const payload = {
        format: 'procurator-inventory' as const,
        schemaVersion: 1 as const,
        items: [
          {
            mode: 'single' as const,
            name: 'STM32 BluePill',
            model: '',
            unit: 'pcs',
            stock: [{ toolboxPath: ['Bench'], bin: '', quantity: 5, price: null }],
          },
        ],
      };
      commitInventoryImport(t.db, {
        payload,
        quantityMode: 'add_qty',
        filename: 'restock.json',
      });

      const after = getInventoryItemById(t.db, item.id)!;
      assert.equal(after.availableQuantity, 11);
      assert.equal(after.inProjectsQuantity, 4);
      assert.equal(after.totalTrackedQuantity, 15);
    } finally {
      t.cleanup();
    }
  });

  // 8. Backup & restore preserves inventory_project_allocations with SHA-256 verification
  await test('Complete backup and restore preserves inventory_project_allocations', () => {
    const t = createTempDb();
    const t2 = createTempDb();
    try {
      const tb = createToolbox(t.db, { name: 'Storage A' });
      const item = createInventoryItem(t.db, { name: 'INA219', quantity: 8, toolboxId: tb.id });
      const proj = insertProject(t.db, 'Power Monitor');
      allocateStockToProject(t.db, { projectId: proj, items: [{ itemId: item.id, quantity: 3 }] });

      const archive = buildCompleteBackupArchive(t.pdb, 'full');
      const verify = verifyBackupArchive(archive);
      assert.equal(verify.valid, true, verify.errors.join('; '));

      const restored = restoreBackupArchive(t2.pdb, archive);
      assert.equal(restored.restored, true);

      const restoredItem = getInventoryItemById(t2.db, item.id)!;
      assert.equal(restoredItem.availableQuantity, 5);
      assert.equal(restoredItem.inProjectsQuantity, 3);
      assert.equal(restoredItem.totalTrackedQuantity, 8);
      assert.equal(listProjectAllocations(t2.db, { projectId: proj }).length, 1);
    } finally {
      t.cleanup();
      t2.cleanup();
    }
  });

  // 9. Legacy v2.10.8 editing preserves stable ID and does not corrupt allocations
  await test('Editing item metadata preserves stable ID and active project allocations', () => {
    const t = createTempDb();
    try {
      const tb = createToolbox(t.db, { name: 'Shelf 1' });
      const item = createInventoryItem(t.db, {
        name: 'Capacitor',
        modelType: '470uF 25V',
        quantity: 10,
        toolboxId: tb.id,
        binLabel: 'B1',
        unitPricePaise: 500,
      });
      const proj = insertProject(t.db, 'PSU');
      allocateStockToProject(t.db, { projectId: proj, items: [{ itemId: item.id, quantity: 4 }] });

      const updated = updateInventoryItemFull(t.db, item.id, {
        name: 'Electrolytic Cap',
        modelType: '470 µF 25V',
        binLabel: 'B2',
        unitPricePaise: 600,
      });
      assert.equal(updated.id, item.id);
      assert.equal(updated.name, 'Electrolytic Cap');
      assert.equal(updated.binLabel, 'B2');
      assert.equal(updated.inProjectsQuantity, 4);
      assert.equal(updated.availableQuantity, 6);
      assert.equal(updated.totalTrackedQuantity, 10);
      assert.equal(listAllInventoryItems(t.db).length, 1);
    } finally {
      t.cleanup();
    }
  });

  console.log(`\nTotal passed: ${passed}`);
}

void run();
