import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildInventoryAiPrompt,
  getInventorySamplePayload,
  inventoryCsvSafeCell,
  parseDecimalToMinorUnits,
  parseThreeColumnVariantPaste,
  parseUntrustedInventoryImport,
} from '../src/shared/inventoryEngine';
import { ProcuratorDatabase, newId, nowIso } from '../src/server/db';
import { createCategory, listCategories } from '../src/server/categoryService';
import { createAndLinkNoteForComponent, listLinkedNotesForComponent } from '../src/server/componentNotesService';
import {
  bulkMoveItemsToToolbox,
  commitInventoryImport,
  convertMultipleToSingle,
  convertSingleToMultiple,
  createInventoryItem,
  createToolbox,
  deleteToolboxSafely,
  duplicateToolboxEmptyStructure,
  exportInventoryCsv,
  exportInventoryPortableJson,
  getInventoryItemById,
  listAllInventoryItems,
  listInventoryImportBatches,
  listMovements,
  listToolboxes,
  performStockMovement,
  previewInventoryImport,
  rollbackInventoryImport,
  searchInventory,
  updateInventoryItemFull,
  updateToolbox,
} from '../src/server/inventoryService';

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-inv-test-'));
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
  // 1. Fresh DB has zero preset inventory categories & zero invented toolboxes/items
  await test('Fresh workspace has zero preset inventory categories and zero dummy data', () => {
    const t = createTempDb();
    try {
      const cats = listCategories(t.db, { scope: 'inventory', includeArchived: true });
      const userCats = cats.filter((c) => !c.isSystemLocked && c.internalKey !== 'uncategorized');
      assert.equal(userCats.length, 0, `Expected 0 preset inventory categories, got: ${userCats.map((c) => c.name).join(', ')}`);
      assert.equal(listToolboxes(t.db).length, 0);
      assert.equal(listAllInventoryItems(t.db).length, 0);
    } finally {
      t.cleanup();
    }
  });

  // 2. Legacy v2.10.8 editing bug repair
  await test('Legacy v2.10.8 item can be edited across Type, Bin, Category, Model, Qty, Price, and Unknown flags', () => {
    const t = createTempDb();
    try {
      const id = 'legacy-cap-1';
      const ts = nowIso();
      t.db.prepare(
        `INSERT INTO inventory_items (
          id, category, category_id, name, model_type, quantity, unit,
          storage_location, unit_price_paise, installed, version, purpose,
          website_url, license_info, specifications_json, important_links_json, notes,
          created_at, updated_at, deleted_at
        ) VALUES (?, 'Electronic Components', NULL, 'Electrolytic Cap', 'OldType', 5, 'pcs', 'Old Drawer', 1200, 0, '', '', '', '', '[]', '[]', '', ?, ?, NULL)`
      ).run(id, ts, ts);

      const noteRes = createAndLinkNoteForComponent(t.db, id, { title: 'Cap datasheet note' });
      assert.equal(noteRes.ok, true);

      const noopLog = () => '';
      const customCat = createCategory(t.db, noopLog, { scope: 'inventory', name: 'Passives' });
      const box = createToolbox(t.db, { name: 'Bench Drawer A', storageType: 'Drawer' });

      const updated1 = updateInventoryItemFull(t.db, id, {
        name: 'Power Capacitor',
        modelType: '470 µF / 35V',
        categoryId: customCat.id,
        category: customCat.name,
        toolboxId: box.id,
        binLabel: 'Bin B2',
        quantity: 12,
        unitPricePaise: 2550,
      });
      assert.equal(updated1.id, id);
      assert.equal(updated1.name, 'Power Capacitor');
      assert.equal(updated1.modelType, '470 µF / 35V');
      assert.equal(updated1.category, 'Passives');
      assert.equal(updated1.toolboxId, box.id);
      assert.equal(updated1.binLabel, 'Bin B2');
      assert.equal(updated1.quantity, 12);
      assert.equal(updated1.unitPricePaise, 2550);

      // Clear category back to Uncategorized & mark price/qty unknown
      const updated2 = updateInventoryItemFull(t.db, id, {
        categoryId: null,
        category: '',
        priceUnknown: true,
        quantityUnknown: true,
      });
      assert.equal(updated2.categoryId, null);
      assert.equal(updated2.priceUnknown, true);
      assert.equal(updated2.quantityUnknown, true);

      // Linked note survives edits intact
      const notes = listLinkedNotesForComponent(t.db, id);
      assert.equal(notes.ok, true);
      if (notes.ok && noteRes.ok) {
        assert.equal(notes.items.length, 1);
        assert.equal(notes.items[0].noteId, noteRes.noteId);
      }
    } finally {
      t.cleanup();
    }
  });

  // 3. Storage-first nested Toolboxes, cycle check, duplicate empty, safe delete
  await test('Nested Toolboxes enforce cycle checks, compute recursive counts, and delete safely', () => {
    const t = createTempDb();
    try {
      const rack = createToolbox(t.db, { name: 'Lab Rack', storageType: 'Shelf' });
      const box = createToolbox(t.db, { name: 'Black Toolbox', parentId: rack.id, storageType: 'Toolbox' });
      const tray = createToolbox(t.db, { name: 'Small Tray', parentId: box.id, storageType: 'Tray' });

      // Cycle rejected: moving rack into tray
      assert.throws(() => updateToolbox(t.db, rack.id, { parentId: tray.id }));
      // Self-parent rejected
      assert.throws(() => updateToolbox(t.db, box.id, { parentId: box.id }));

      const item = createInventoryItem(t.db, {
        name: 'ESP32 DevKit',
        toolboxId: tray.id,
        quantity: 4,
        unitPricePaise: 35000,
      });
      assert.equal(item.toolboxPathText, 'Lab Rack / Black Toolbox / Small Tray');

      const allBoxes = listToolboxes(t.db);
      const rackInfo = allBoxes.find((b) => b.id === rack.id)!;
      assert.equal(rackInfo.directItemCount, 0);
      assert.equal(rackInfo.recursiveItemCount, 1);
      assert.equal(rackInfo.recursivePieceCount, 4);
      assert.equal(rackInfo.recursiveValuePaise, 140000);

      // Duplicate empty structure
      const dup = duplicateToolboxEmptyStructure(t.db, rack.id);
      assert.ok(dup.id !== rack.id);
      assert.equal(dup.recursiveItemCount, 0);

      // Safe delete (unassign) preserves item and reparents child tray to rack
      const delRes = deleteToolboxSafely(t.db, box.id, { mode: 'unassign' });
      assert.equal(delRes.deleted, true);
      const survivingTray = listToolboxes(t.db).find((b) => b.id === tray.id)!;
      assert.equal(survivingTray.parentId, rack.id);
      assert.ok(getInventoryItemById(t.db, item.id));

      // Safe delete (move) moves item to rack
      deleteToolboxSafely(t.db, tray.id, { mode: 'move', targetToolboxId: rack.id });
      const movedItem = getInventoryItemById(t.db, item.id)!;
      assert.equal(movedItem.toolboxId, rack.id);
    } finally {
      t.cleanup();
    }
  });

  // 4. Multiple group workflow exact math + Single <-> Multiple conversion
  await test('Multiple group computes exact totals (3 variants, 35 pcs, ₹130.00) and converts Single <-> Multiple', () => {
    const t = createTempDb();
    try {
      const grp = createInventoryItem(t.db, {
        itemMode: 'multiple',
        name: 'Capacitor',
      });
      createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: grp.id,
        name: '10 µF',
        modelType: '10 µF',
        quantity: 10,
        unitPricePaise: 500,
      });
      createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: grp.id,
        name: '4.7 µF',
        modelType: '4.7 µF',
        quantity: 20,
        unitPricePaise: 300,
      });
      createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: grp.id,
        name: '100 µF',
        modelType: '100 µF',
        quantity: 5,
        unitPricePaise: 400,
      });

      const hydrated = getInventoryItemById(t.db, grp.id)!;
      assert.equal(hydrated.variantCount, 3);
      assert.equal(hydrated.derivedPieceCount, 35);
      assert.equal(hydrated.derivedKnownValuePaise, 13000); // ₹130.00 exactly!

      // Batch total pricing test
      const batchItem = createInventoryItem(t.db, {
        itemMode: 'variant',
        parentGroupId: grp.id,
        name: '22 µF',
        modelType: '22 µF',
        quantity: 10,
        priceBasis: 'total',
        batchTotalPaise: 2500,
      });
      assert.equal(batchItem.unitPricePaise, 250);

      // Single -> Multiple -> Single
      const single = createInventoryItem(t.db, { name: 'MOSFET', modelType: 'IRFZ44N', quantity: 6, unitPricePaise: 2000 });
      const convM = convertSingleToMultiple(t.db, single.id, 'MOSFET Family');
      assert.equal(convM.group.itemMode, 'multiple');
      assert.equal(convM.variant.parentGroupId, convM.group.id);
      const convS = convertMultipleToSingle(t.db, convM.group.id, { detachOthers: false });
      assert.equal(convS.promoted.itemMode, 'single');
      assert.equal(convS.promoted.quantity, 6);
    } finally {
      t.cleanup();
    }
  });

  // 5. 3-column paste parser & decimal integer parsing
  await test('3-column paste parser and decimal minor-unit parser handle unknown cells cleanly', () => {
    assert.equal(parseDecimalToMinorUnits('12.50'), 1250);
    assert.equal(parseDecimalToMinorUnits('5'), 500);
    assert.equal(parseDecimalToMinorUnits(''), null);
    const rows = parseThreeColumnVariantPaste('10 µF\t10\t5\n4.7 µF\t20\t\n100 µF\t\t4.25');
    assert.equal(rows.length, 3);
    assert.equal(rows[0].quantity, 10);
    assert.equal(rows[0].priceAmount, '5');
    assert.equal(rows[1].priceAmount, null);
    assert.equal(rows[2].quantity, null);
    assert.equal(rows[2].priceAmount, '4.25');
  });

  // 6. Dedicated SI-unit-aware offline Inventory Search
  await test('SI-unit search distinguishes 10 F from 10 µF, 10 mF, 100 F and normalizes µF/μF/uF', () => {
    const t = createTempDb();
    try {
      const boxA = createToolbox(t.db, { name: 'Supercaps Box' });
      const boxB = createToolbox(t.db, { name: 'Electrolytics Box' });

      createInventoryItem(t.db, { name: 'Supercap', modelType: '10F 2.7V', quantity: 3, toolboxId: boxA.id });
      createInventoryItem(t.db, { name: 'Supercap Bank', modelType: '10 F 5.5V', quantity: 2, toolboxId: boxA.id });
      createInventoryItem(t.db, { name: 'Cap', modelType: '10 µF 50V', quantity: 20, toolboxId: boxB.id });
      createInventoryItem(t.db, { name: 'Cap', modelType: '10 μF 25V', quantity: 10, toolboxId: boxB.id });
      createInventoryItem(t.db, { name: 'Cap', modelType: '10 mF 16V', quantity: 7, toolboxId: boxB.id });
      createInventoryItem(t.db, { name: 'Big Supercap', modelType: '100 F 2.7V', quantity: 1, toolboxId: boxA.id });

      const res10F = searchInventory(t.db, { q: '10 F' });
      assert.equal(res10F.exactResults.length, 2, `Expected 2 exact matches for "10 F", got ${res10F.exactResults.length}`);
      assert.equal(res10F.exactCombinedTotalKnown, 5);
      assert.ok(
        res10F.exactResults.every((r) => !/µF|μF|mF|100/i.test(r.modelType)),
        'Exact 10 F results must never include µF, mF, or 100 F'
      );

      const res10uF = searchInventory(t.db, { q: '10uF' });
      assert.equal(res10uF.exactResults.length, 2, `Expected 2 exact matches for "10uF" (µF + μF), got ${res10uF.exactResults.length}`);
      assert.equal(res10uF.exactCombinedTotalKnown, 30);

      const res10mF = searchInventory(t.db, { q: '10 mF' });
      assert.equal(res10mF.exactResults.length, 1);
      assert.equal(res10mF.exactCombinedTotalKnown, 7);
    } finally {
      t.cleanup();
    }
  });

  // 7. Multi-location stock movements & atomic transfer
  await test('Multi-location stock movements preserve total count and audit trail', () => {
    const t = createTempDb();
    try {
      const box1 = createToolbox(t.db, { name: 'Drawer 1' });
      const box2 = createToolbox(t.db, { name: 'Field Kit' });
      const item = createInventoryItem(t.db, { name: 'LM358 OpAmp', quantity: 10, toolboxId: box1.id });

      const lotId = item.stockLots![0].id;
      const moveRes = performStockMovement(t.db, item.id, {
        action: 'move',
        quantity: 4,
        lotId,
        toToolboxId: box2.id,
        toBinLabel: 'Slot A',
        purpose: 'Field repair kit',
      });
      assert.equal(moveRes.item.quantity, 10);
      assert.equal(moveRes.item.stockLots!.length, 2);

      // Cannot consume more than available
      assert.throws(() => performStockMovement(t.db, item.id, { action: 'consume', quantity: 99 }));

      const moves = listMovements(t.db, item.id);
      assert.ok(moves.length >= 2);
      assert.ok(moves.some((m) => m.movementType === 'move'));

      // Bulk move
      const bulk = bulkMoveItemsToToolbox(t.db, [item.id], box2.id);
      assert.equal(bulk.movedCount, 1);
    } finally {
      t.cleanup();
    }
  });

  // 8. Bulk import security validation, code-fence strip, duplicate fingerprint, 2000+ rows, rollback
  await test('Untrusted import rejects prototype pollution, strips fence, imports 2000+ rows, detects duplicates, and rolls back', () => {
    // Reject __proto__
    const protoRes = parseUntrustedInventoryImport(
      '{"format":"procurator-inventory","schemaVersion":1,"items":[{"name":"Evil","__proto__":{"polluted":true}}]}'
    );
    assert.equal(protoRes.ok, false);

    // Strip single markdown code fence
    const sample = getInventorySamplePayload();
    const fenced = '```json\n' + JSON.stringify(sample, null, 2) + '\n```';
    const parsedFenced = parseUntrustedInventoryImport(fenced);
    assert.equal(parsedFenced.ok, true);
    assert.equal(parsedFenced.sourceKind, 'procurator-inventory-fenced');

    // Zero private data in default AI prompt
    const prompt = buildInventoryAiPrompt({});
    assert.ok(prompt.includes('procurator-inventory'));

    // 2,000+ row transactional commit + duplicate detection + rollback
    const t = createTempDb();
    try {
      const existing = createInventoryItem(t.db, { name: 'Pre-existing Tool', quantity: 2 });
      const bigItems = Array.from({ length: 2005 }, (_, i) => ({
        mode: 'single' as const,
        name: `Bulk Resistor #${i + 1}`,
        model: `${(i % 900) + 100} Ω`,
        unit: 'pcs',
        stock: [
          {
            toolboxPath: i % 2 === 0 ? ['Shelf A', 'Bin 1'] : ['Shelf B', 'Bin 2'],
            quantity: 5,
            price: { amount: '1.50', currency: 'INR', basis: 'unit' as const },
          },
        ],
      }));
      const bigJson = JSON.stringify({
        format: 'procurator-inventory',
        schemaVersion: 1,
        items: bigItems,
      });

      const preview = previewInventoryImport(t.db, { rawText: bigJson });
      assert.equal(preview.parsed.ok, true);
      assert.equal(preview.previewRows.length, 2005);
      assert.equal(preview.duplicateBatch, null);

      const batch = commitInventoryImport(t.db, {
        payload: preview.parsed.payload!,
        filename: 'bulk-2005.json',
      });
      assert.equal(batch.summary.itemsCreated, 2005);
      assert.equal(listAllInventoryItems(t.db).length, 2006);

      // Re-import blocked as duplicate
      assert.throws(() =>
        commitInventoryImport(t.db, { payload: preview.parsed.payload!, filename: 'bulk-2005.json' })
      );

      // Rollback removes all 2005 items and preserves pre-existing tool
      const rb = rollbackInventoryImport(t.db, batch.id);
      assert.equal(rb.rolledBack, true);
      assert.equal(rb.removedItems, 2005);
      assert.equal(listAllInventoryItems(t.db).length, 1);
      assert.equal(listAllInventoryItems(t.db)[0].id, existing.id);
      assert.ok(listInventoryImportBatches(t.db)[0].rolledBackAt);
    } finally {
      t.cleanup();
    }
  });

  // 9. CSV formula injection safety & portable export round-trip
  await test('CSV export neutralizes formula injection and JSON export round-trips', () => {
    assert.equal(inventoryCsvSafeCell('=cmd|"/C calc"!A0'), "\"'=cmd|\"\"/C calc\"\"!A0\"");
    assert.equal(inventoryCsvSafeCell('+1+1'), "'+1+1");
    assert.equal(inventoryCsvSafeCell('-5'), "'-5");
    assert.equal(inventoryCsvSafeCell('@SUM(A1)'), "'@SUM(A1)");

    const t = createTempDb();
    try {
      createInventoryItem(t.db, { name: '=DANGEROUS', quantity: 3, unitPricePaise: 500 });
      const csv = exportInventoryCsv(t.db);
      assert.ok(csv.includes("'=DANGEROUS"), 'CSV must prefix dangerous formulas with single quote');
      const jsonExport = exportInventoryPortableJson(t.db);
      assert.equal(jsonExport.format, 'procurator-inventory');
      assert.equal(jsonExport.schemaVersion, 1);
      assert.equal(jsonExport.items.length, 1);
    } finally {
      t.cleanup();
    }
  });

  console.log(`\nCompleted ${passed} inventory-upgrade tests.`);
}

void run();
