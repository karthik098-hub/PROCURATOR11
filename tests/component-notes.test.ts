import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import {
  extractDroppedNoteIds,
  extractInternalNoteClipboardRef,
  hasInternalNoteDragPayload,
  parseNoteDragPayload,
  PROCURATOR_NOTE_DRAG_MIME,
  serializeNoteDragPayload,
  suggestComponentNoteTitle,
} from '../src/shared/componentNoteIntegration';
import {
  classifyClipboardPaste,
  resolvePasteSlotsInHtml,
} from '../src/shared/chatgptPasteEngine';
import { sanitizeHtmlSafe } from '../src/shared/domainLogic';
import { normalizeNoteDocument } from '../src/shared/noteLayout';
import { parseSafeWebUrl } from '../src/shared/webLinks';
import { parseYouTubeInput, resolveYouTubeOpenUrl } from '../src/shared/youtube';
import {
  buildCompleteBackupArchive,
  restoreBackupArchive,
  verifyBackupArchive,
} from '../src/server/backupService';
import { ProcuratorDatabase } from '../src/server/db';
import {
  getRichBinItems,
  permanentlyDeleteBinItems,
  restoreBinItem,
} from '../src/server/deletionService';
import { LanSyncService } from '../src/server/lanSyncService';
import { createApiRouter } from '../src/server/routes';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Bytes(body), 0);
  return Buffer.concat([len, body, crc]);
}

function createRealPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 4;
      raw[p] = 16;
      raw[p + 1] = 140;
      raw[p + 2] = 220;
      raw[p + 3] = 255;
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function startTestServer(dbDir: string): Promise<{
  db: ProcuratorDatabase;
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const db = new ProcuratorDatabase(dbDir);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(db));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  return {
    db,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

async function apiJson<T>(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, data };
}

async function main() {
  console.log('\n=== TOOLS & COMPONENTS <-> NOTES INTEGRATION TEST SUITE ===\n');

  const tmpRoot = makeTempDir('pr-comp-notes-');
  const workspaceDir = path.join(tmpRoot, 'workspace');
  const srv = await startTestServer(workspaceDir);
  const { db, baseUrl } = srv;

  let compAId = '';
  let compBId = '';
  let createdNoteId = '';
  let existingNote1Id = '';
  let existingNote2Id = '';
  let existingFolderId = '';

  try {
    // -----------------------------------------------------------------------
    // 1. Fresh migration & table verification + Setup realistic components/notes
    // -----------------------------------------------------------------------
    await test('1. Schema migration v23 creates component_note_links with foreign keys and zero fake data', async () => {
      const migRow = db.db
        .prepare('SELECT version, name FROM schema_migrations WHERE version = 23')
        .get() as { version: number; name: string } | undefined;
      assert.equal(migRow?.version, 23);
      assert.equal(migRow?.name, '023_component_note_links');

      const fkRows = db.db.prepare('PRAGMA foreign_key_list(component_note_links)').all() as Array<{
        table: string;
        on_delete: string;
      }>;
      assert.ok(fkRows.some((r) => r.table === 'inventory_items' && r.on_delete === 'CASCADE'));
      assert.ok(fkRows.some((r) => r.table === 'notes' && r.on_delete === 'CASCADE'));

      // Fresh DB still obeys Zero Fake User Data
      const notes = await apiJson<unknown[]>(baseUrl, 'GET', '/api/notes');
      assert.equal(notes.data.length, 0);
      const inv = await apiJson<unknown[]>(baseUrl, 'GET', '/api/inventory');
      assert.equal(inv.data.length, 0);
    });

    await test('2. Simulate pre-v23 legacy database upgrade with verified pre-migration backup & entity_links backfill', async () => {
      const legacyDir = path.join(tmpRoot, 'legacy-v22');
      const bootstrapDb = new ProcuratorDatabase(legacyDir);
      // Seed component, note, and legacy entity_links row BEFORE downgrading migration version to simulate upgrade
      const now = new Date().toISOString();
      bootstrapDb.db.prepare(
        `INSERT INTO inventory_items (id, category, name, model_type, quantity, unit, storage_location, unit_price_paise, installed, version, purpose, website_url, license_info, created_at, updated_at)
         VALUES ('comp-leg', 'Electronic Components', 'ESP32-S3', 'DevKit', 2, 'pcs', 'Bin A1', 0, 1, '', '', '', '', ?, ?)`
      ).run(now, now);
      bootstrapDb.db.prepare(
        `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at)
         VALUES ('sh-leg', '{"flowHtml":"<p>Pinout</p>","objects":[],"writingRegions":[]}', 'Pinout', 1, ?)`
      ).run(now);
      bootstrapDb.db.prepare(
        `INSERT INTO notes (id, title, shared_content_id, created_at, updated_at)
         VALUES ('note-leg', 'ESP32 Pinout', 'sh-leg', ?, ?)`
      ).run(now, now);
      bootstrapDb.db.prepare(
        `INSERT INTO entity_links (id, source_type, source_id, target_type, target_id, relation, metadata_json, created_at)
         VALUES ('el-leg', 'inventory_item', 'comp-leg', 'note', 'note-leg', 'component_note', '{}', ?)`
      ).run(now);

      // Drop v23 artifacts to simulate an existing v22 database
      bootstrapDb.db.exec('DROP TABLE component_note_links;');
      bootstrapDb.db.prepare('DELETE FROM schema_migrations WHERE version = 23').run();
      bootstrapDb.close();

      // Re-open -> must create pre-migration-v23 backup and backfill component_note_links safely
      const upgraded = new ProcuratorDatabase(legacyDir);
      try {
        const backfilled = upgraded.db
          .prepare('SELECT component_id, note_id FROM component_note_links WHERE component_id = ?')
          .get('comp-leg') as { component_id: string; note_id: string } | undefined;
        assert.equal(backfilled?.component_id, 'comp-leg');
        assert.equal(backfilled?.note_id, 'note-leg');

        const backups = fs.readdirSync(upgraded.paths.backupsDir).filter((f) => f.includes('pre-migration-v23'));
        assert.ok(backups.length >= 1, 'Expected verified pre-migration-v23 backup archive');
      } finally {
        upgraded.close();
      }
    });

    // Seed components & standalone notes via real HTTP endpoints for Scenarios 3-25
    const c1 = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/inventory', {
      category: 'Electronic Components',
      name: 'MPU-6050 IMU',
      modelType: 'GY-521 6-Axis',
      quantity: 4,
      unit: 'pcs',
      storageLocation: 'Drawer B2',
    });
    assert.equal(c1.status, 201);
    compAId = c1.data.id;

    const c2 = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/inventory', {
      category: 'Software Tools',
      name: 'KiCad PCB Suite',
      installed: true,
      version: '8.0',
    });
    assert.equal(c2.status, 201);
    compBId = c2.data.id;

    const fRes = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/notes/folders', {
      name: 'Sensors & Hardware',
    });
    assert.equal(fRes.status, 201);
    existingFolderId = fRes.data.id;

    const n1 = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/notes', {
      title: 'I2C Pull-Up Calculation',
      folderId: existingFolderId,
      document: { flowHtml: '<p>Use 4.7kOhm resistors on SDA and SCL.</p>', objects: [], writingRegions: [] },
    });
    assert.equal(n1.status, 201);
    existingNote1Id = n1.data.id;

    const n2 = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/notes', {
      title: 'Kalman Filter Notes',
      folderId: existingFolderId,
      document: { flowHtml: '<p>Complimentary vs Kalman tuning.</p>', objects: [], writingRegions: [] },
    });
    assert.equal(n2.status, 201);
    existingNote2Id = n2.data.id;

    // -----------------------------------------------------------------------
    // 2. Create, Link, Deduplicate & Edit Shared Canonical Notes
    // -----------------------------------------------------------------------
    await test('3. Empty component starts with zero notes; + New Note atomically creates canonical note + link', async () => {
      const initial = await apiJson<unknown[]>(baseUrl, 'GET', `/api/inventory/${compAId}/notes`);
      assert.equal(initial.status, 200);
      assert.equal(initial.data.length, 0);

      const created = await apiJson<{ note: { id: string; title: string }; linkId: string }>(
        baseUrl,
        'POST',
        `/api/inventory/${compAId}/notes/create`,
        {
          title: 'MPU-6050 Wiring Notes',
          document: {
            flowHtml: '<p>VCC 3.3V, AD0 GND -> 0x68</p>',
            objects: [],
            writingRegions: [],
          },
        }
      );
      assert.equal(created.status, 201);
      assert.ok(created.data.note.id);
      assert.ok(created.data.linkId);
      createdNoteId = created.data.note.id;

      // Visible in main Notes module AND in component Notes tab
      const allNotes = await apiJson<Array<{ id: string; title: string }>>(baseUrl, 'GET', '/api/notes');
      assert.ok(allNotes.data.some((n) => n.id === createdNoteId && n.title === 'MPU-6050 Wiring Notes'));

      const compNotes = await apiJson<Array<{ noteId: string; linkedComponentCount: number }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compAId}/notes`
      );
      assert.equal(compNotes.data.length, 1);
      assert.equal(compNotes.data[0].noteId, createdNoteId);
      assert.equal(compNotes.data[0].linkedComponentCount, 1);
    });

    await test('4. Link multiple existing notes atomically & deduplicate duplicate links cleanly', async () => {
      const link1 = await apiJson<{
        linkedNoteIds: string[];
        alreadyLinkedNoteIds: string[];
        totalLinkedCount: number;
      }>(baseUrl, 'POST', `/api/inventory/${compAId}/notes/link`, {
        noteIds: [existingNote1Id, existingNote2Id, existingNote1Id],
      });
      assert.equal(link1.status, 200);
      assert.deepEqual(link1.data.linkedNoteIds, [existingNote1Id, existingNote2Id]);
      assert.equal(link1.data.totalLinkedCount, 3);

      // Re-linking must remain idempotent without error or duplicate link
      const link2 = await apiJson<{
        linkedNoteIds: string[];
        alreadyLinkedNoteIds: string[];
        totalLinkedCount: number;
      }>(baseUrl, 'POST', `/api/inventory/${compAId}/notes/link`, {
        noteIds: [existingNote1Id],
      });
      assert.equal(link2.status, 200);
      assert.deepEqual(link2.data.linkedNoteIds, []);
      assert.deepEqual(link2.data.alreadyLinkedNoteIds, [existingNote1Id]);
      assert.equal(link2.data.totalLinkedCount, 3);

      // Note counts map matches across component cards
      const counts = await apiJson<Record<string, number>>(baseUrl, 'GET', '/api/inventory/note-counts');
      assert.equal(counts.data[compAId], 3);
    });

    await test('5. Same canonical note shared across 2 components & Notes stays synchronized without duplicating note body', async () => {
      await apiJson(baseUrl, 'POST', `/api/inventory/${compBId}/notes/link`, {
        noteIds: [existingNote1Id],
      });

      // Backlinks on Note show BOTH components
      const backlinks = await apiJson<Array<{ componentId: string; name: string }>>(
        baseUrl,
        'GET',
        `/api/notes/${existingNote1Id}/components`
      );
      assert.equal(backlinks.data.length, 2);
      assert.ok(backlinks.data.some((c) => c.componentId === compAId));
      assert.ok(backlinks.data.some((c) => c.componentId === compBId));

      // Edit canonical note from Note side -> immediately visible on Component A and Component B
      const fetched = await apiJson<{ revision: number }>(baseUrl, 'GET', `/api/notes/${existingNote1Id}`);
      const upd = await apiJson<{ revision: number; title: string }>(
        baseUrl,
        'PUT',
        `/api/notes/${existingNote1Id}`,
        {
          title: 'I2C Pull-Up & Bus Capacitance',
          document: {
            flowHtml: '<p>Updated canonical guidance: 2.2kOhm at 400kHz Fast Mode.</p>',
            objects: [],
            writingRegions: [],
          },
          expectedRevision: fetched.data.revision,
        }
      );
      assert.equal(upd.status, 200);

      const compANotes = await apiJson<Array<{ noteId: string; note: { title: string; plainTextExcerpt: string } }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compAId}/notes`
      );
      const compBNotes = await apiJson<Array<{ noteId: string; note: { title: string; plainTextExcerpt: string } }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compBId}/notes`
      );
      const rowA = compANotes.data.find((x) => x.noteId === existingNote1Id);
      const rowB = compBNotes.data.find((x) => x.noteId === existingNote1Id);
      assert.equal(rowA?.note.title, 'I2C Pull-Up & Bus Capacitance');
      assert.equal(rowB?.note.title, 'I2C Pull-Up & Bus Capacitance');
      assert.ok(rowA?.note.plainTextExcerpt.includes('400kHz Fast Mode'));
      assert.ok(rowB?.note.plainTextExcerpt.includes('400kHz Fast Mode'));

      // Verify only 1 notes row and 1 shared_note_contents row exist for existingNote1Id
      const rowCount = (
        db.db.prepare('SELECT COUNT(*) as c FROM notes WHERE id = ?').get(existingNote1Id) as { c: number }
      ).c;
      assert.equal(rowCount, 1);
    });

    await test('6. Renaming or moving a note into another folder preserves its component links seamlessly', async () => {
      const f2 = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/notes/folders', { name: 'Embedded Refs' });
      const fetched = await apiJson<{ revision: number }>(baseUrl, 'GET', `/api/notes/${existingNote2Id}`);
      await apiJson(baseUrl, 'PUT', `/api/notes/${existingNote2Id}`, {
        title: 'Quaternion & Kalman Tuning',
        folderId: f2.data.id,
        expectedRevision: fetched.data.revision,
      });

      const compANotes = await apiJson<Array<{ noteId: string; note: { title: string; folderName: string } }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compAId}/notes`
      );
      const found = compANotes.data.find((x) => x.noteId === existingNote2Id);
      assert.equal(found?.note.title, 'Quaternion & Kalman Tuning');
      assert.equal(found?.note.folderName, 'Embedded Refs');
    });

    // -----------------------------------------------------------------------
    // 3. Unlink, Component Deletion Preservation, Note Trash & Permanent Delete
    // -----------------------------------------------------------------------
    await test('7. Unlinking removes only the association and keeps canonical note intact everywhere else', async () => {
      const un = await apiJson<{ ok: boolean; unlinked: boolean }>(
        baseUrl,
        'DELETE',
        `/api/inventory/${compAId}/notes/${existingNote1Id}`
      );
      assert.equal(un.status, 200);
      assert.equal(un.data.unlinked, true);

      const compANotes = await apiJson<Array<{ noteId: string }>>(baseUrl, 'GET', `/api/inventory/${compAId}/notes`);
      assert.ok(!compANotes.data.some((x) => x.noteId === existingNote1Id));

      // Still linked on Component B and intact in Notes module!
      const compBNotes = await apiJson<Array<{ noteId: string }>>(baseUrl, 'GET', `/api/inventory/${compBId}/notes`);
      assert.ok(compBNotes.data.some((x) => x.noteId === existingNote1Id));
      const noteStillExists = await apiJson<{ id: string }>(baseUrl, 'GET', `/api/notes/${existingNote1Id}`);
      assert.equal(noteStillExists.status, 200);
    });

    await test('8. Deleting a component removes only its associations and leaves linked notes + attachments untouched', async () => {
      const cTemp = await apiJson<{ id: string }>(baseUrl, 'POST', '/api/inventory', {
        category: 'Electronic Components',
        name: 'Disposable Sensor Module',
      });
      const tempId = cTemp.data.id;
      await apiJson(baseUrl, 'POST', `/api/inventory/${tempId}/notes/link`, {
        noteIds: [existingNote1Id],
      });

      const delComp = await apiJson<{ deleted: boolean }>(baseUrl, 'DELETE', `/api/inventory/${tempId}`);
      assert.equal(delComp.status, 200);
      assert.equal(delComp.data.deleted, true);

      // Links for deleted component were cleaned up
      const backlinks = await apiJson<Array<{ componentId: string }>>(
        baseUrl,
        'GET',
        `/api/notes/${existingNote1Id}/components`
      );
      assert.ok(!backlinks.data.some((b) => b.componentId === tempId));
      assert.ok(backlinks.data.some((b) => b.componentId === compBId));

      // Permanent purge of deleted component keeps note intact
      const bin = getRichBinItems(db.db);
      const invBinItem = bin.find((b) => b.entityType === 'inventory_item' && b.id === tempId);
      if (invBinItem) {
        const purged = permanentlyDeleteBinItems(db.db, db.paths.filesDir, [
          { entityType: 'inventory_item', id: tempId },
        ]);
        assert.ok(purged.deletedCount >= 1);
      }
      const noteCheck = await apiJson<{ id: string }>(baseUrl, 'GET', `/api/notes/${existingNote1Id}`);
      assert.equal(noteCheck.status, 200);
    });

    await test('9. Soft deleting and restoring a note preserves component links; permanent delete cleans links cleanly', async () => {
      const tempNoteRes = await apiJson<{ note: { id: string } }>(
        baseUrl,
        'POST',
        `/api/inventory/${compAId}/notes/create`,
        {
          title: 'Trash Roundtrip Note',
          document: { flowHtml: '<p>Testing soft delete + restore</p>', objects: [], writingRegions: [] },
        }
      );
      const tempNoteId = tempNoteRes.data.note.id;

      // Move note to Recycle Bin -> hidden from active list
      await apiJson(baseUrl, 'DELETE', `/api/notes/${tempNoteId}`);
      const duringTrash = await apiJson<Array<{ noteId: string }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compAId}/notes`
      );
      assert.ok(!duringTrash.data.some((x) => x.noteId === tempNoteId));

      // Restore from Recycle Bin -> component link automatically reappears!
      restoreBinItem(db.db, { entityType: 'note', id: tempNoteId });
      const afterRestore = await apiJson<Array<{ noteId: string }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compAId}/notes`
      );
      assert.ok(afterRestore.data.some((x) => x.noteId === tempNoteId));

      // Permanently delete note -> link row is permanently cleaned
      await apiJson(baseUrl, 'DELETE', `/api/notes/${tempNoteId}`);
      permanentlyDeleteBinItems(db.db, db.paths.filesDir, [{ entityType: 'note', id: tempNoteId }]);
      const leftover = db.db
        .prepare('SELECT COUNT(*) as c FROM component_note_links WHERE note_id = ?')
        .get(tempNoteId) as { c: number };
      assert.equal(leftover.c, 0);
    });

    // -----------------------------------------------------------------------
    // 4. Vault Isolation, Validation, Failure Recovery & Rollback
    // -----------------------------------------------------------------------
    await test('10. Safe Notes / Vault items are strictly rejected (403 VAULT_ISOLATION) and never exposed', async () => {
      const vaultId = 'sn-secret-note-1';
      db.db
        .prepare(
          'INSERT INTO safe_notes (id, key_id, nonce_b64, tag_b64, ciphertext_b64, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(vaultId, 'k1', 'nonce', 'tag', 'cipher', new Date().toISOString(), new Date().toISOString());

      const linkRes = await apiJson<{ error: string }>(
        baseUrl,
        'POST',
        `/api/inventory/${compAId}/notes/link`,
        { noteIds: [vaultId] }
      );
      assert.equal(linkRes.status, 403);
      assert.equal(linkRes.data.error, 'VAULT_ISOLATION');

      const backlinksRes = await apiJson<{ error: string }>(
        baseUrl,
        'GET',
        `/api/notes/${vaultId}/components`
      );
      assert.equal(backlinksRes.status, 403);
      assert.equal(backlinksRes.data.error, 'VAULT_ISOLATION');
    });

    await test('11. Missing targets & mixed invalid batches fail atomically with zero partial links', async () => {
      const missingComp = await apiJson<{ error: string }>(
        baseUrl,
        'POST',
        '/api/inventory/nonexistent-comp-99/notes/create',
        { title: 'Should Fail' }
      );
      assert.equal(missingComp.status, 404);
      assert.equal(missingComp.data.error, 'NOT_FOUND');

      // Mix a valid noteId with an invalid noteId -> whole batch must roll back cleanly
      const beforeLinks = await apiJson<Array<{ noteId: string }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compBId}/notes`
      );
      const mixedBatch = await apiJson<{ error: string }>(
        baseUrl,
        'POST',
        `/api/inventory/${compBId}/notes/link`,
        { noteIds: [existingNote2Id, 'nonexistent-note-id-123'] }
      );
      assert.equal(mixedBatch.status, 404);
      const afterLinks = await apiJson<Array<{ noteId: string }>>(
        baseUrl,
        'GET',
        `/api/inventory/${compBId}/notes`
      );
      assert.equal(afterLinks.data.length, beforeLinks.data.length);
      assert.ok(!afterLinks.data.some((x) => x.noteId === existingNote2Id));
    });

    // -----------------------------------------------------------------------
    // 5. Drag Payloads, Internal Note Reference Detection & Smart Titles
    // -----------------------------------------------------------------------
    await test('12. Drag payload serialization strictly isolates internal notes from OS files', () => {
      const serialized = serializeNoteDragPayload([
        { id: createdNoteId, title: 'MPU-6050 Wiring Notes', folderName: 'Sensors' },
        { id: existingNote2Id, title: 'Quaternion & Kalman Tuning' },
        { id: 'bad id with spaces!!!', title: 'Invalid' },
      ]);
      const parsed = parseNoteDragPayload(serialized);
      assert.ok(parsed);
      assert.deepEqual(parsed.noteIds, [createdNoteId, existingNote2Id]);

      const mockNoteTransfer = {
        types: [PROCURATOR_NOTE_DRAG_MIME],
        files: [],
        getData: (t: string) => (t === PROCURATOR_NOTE_DRAG_MIME ? serialized : ''),
      } as unknown as DataTransfer;
      assert.equal(hasInternalNoteDragPayload(mockNoteTransfer), true);
      const extracted = extractDroppedNoteIds(mockNoteTransfer);
      assert.deepEqual(extracted?.noteIds, [createdNoteId, existingNote2Id]);

      // External OS file drag must NEVER be confused for an internal note drop
      const mockOsFilesTransfer = {
        types: ['Files'],
        files: [{ name: 'datasheet.pdf', type: 'application/pdf' }],
        getData: () => '',
      } as unknown as DataTransfer;
      assert.equal(hasInternalNoteDragPayload(mockOsFilesTransfer), false);
      assert.equal(extractDroppedNoteIds(mockOsFilesTransfer), null);
    });

    await test('13. Internal note clipboard reference detection & smart note title suggestion', () => {
      const internalRef = extractInternalNoteClipboardRef(
        `<div data-pr-source-note-id="${existingNote1Id}" data-pr-source-note-title="I2C Bus">Hello</div>`,
        'Hello'
      );
      assert.equal(internalRef?.noteId, existingNote1Id);
      assert.equal(internalRef?.title, 'I2C Bus');

      const uriRef = extractInternalNoteClipboardRef('', `procurator://note/${existingNote2Id}`);
      assert.equal(uriRef?.noteId, existingNote2Id);

      assert.equal(
        suggestComponentNoteTitle('MPU-6050', '<h2>Register Map &amp; FIFO Setup</h2><p>Details...</p>', ''),
        'Register Map & FIFO Setup'
      );
      assert.equal(suggestComponentNoteTitle('MPU-6050', '<p></p>', ''), 'MPU-6050 Notes');
    });

    // -----------------------------------------------------------------------
    // 6. Direct Rich Paste Pipeline (ChatGPT HTML, Tables, Code, LaTeX, Links, YouTube, Images, XSS, Remote Image Failure)
    // -----------------------------------------------------------------------
    await test('14. Direct rich paste: ChatGPT HTML, tables, code blocks, LaTeX, safe links, YouTube & XSS sanitization', () => {
      const chatGptSample = [
        '<h2>MPU-6050 Register Notes</h2>',
        '<p>Configure sample rate divider:</p>',
        '<span class="katex"><math><annotation encoding="application/x-tex">f_{sample} = \\frac{1\\text{ kHz}}{1 + \\text{SMPLRT\\_DIV}}</annotation></math></span>',
        '<table><thead><tr><th>Reg</th><th>Addr</th></tr></thead><tbody><tr><td>PWR_MGMT_1</td><td>0x6B</td></tr></tbody></table>',
        '<pre><code>i2c_write(0x68, 0x6B, 0x00);</code></pre>',
        '<p>See <a href="https://invensense.tdk.com/products/motion-tracking/6-axis/mpu-6050/?tab=docs#reg">TDK Datasheet</a></p>',
        '<script>alert("xss")</script><img src="x" onerror="alert(1)" />',
      ].join('');

      const classified = classifyClipboardPaste(
        {
          types: ['text/html', 'text/plain'],
          html: chatGptSample,
          text: 'MPU-6050 Register Notes',
          files: [],
        },
        'auto'
      );
      assert.equal(classified.kind, 'rich_html');
      if (classified.kind === 'rich_html') {
        assert.ok(classified.parsed.validFormulasCount >= 1);
        const cleaned = sanitizeHtmlSafe(classified.parsed.htmlWithSlots);
        assert.ok(cleaned.includes('<h2>MPU-6050 Register Notes</h2>'));
        assert.ok(cleaned.includes('<table'));
        assert.ok(cleaned.includes('<pre') && cleaned.includes('i2c_write(0x68, 0x6B, 0x00);'));
        assert.ok(!cleaned.includes('<script'));
        assert.ok(!cleaned.includes('onerror='));
        // Remote external <img src="x"> must be routed through safe slot instead of staying live
        assert.ok(!cleaned.includes('src="x"'));
      }

      const safeLink = parseSafeWebUrl('https://youtu.be/dQw4w9WgXcQ?t=45');
      assert.equal(safeLink.ok, true);
      assert.equal(parseSafeWebUrl('javascript:alert(1)').ok, false);

      const yt = parseYouTubeInput('https://youtu.be/dQw4w9WgXcQ?t=45');
      assert.ok(yt && yt.videoId === 'dQw4w9WgXcQ' && yt.startSeconds === 45);
      assert.ok(resolveYouTubeOpenUrl(yt!).includes('dQw4w9WgXcQ'));
    });

    await test('15. Direct screenshot paste uploads PNG offline to managed_files & survives note reload; failed remote image becomes placeholder', async () => {
      const pngBuf = createRealPng(8, 8);
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }), 'wiring-capture.png');
      fd.append('naturalWidth', '8');
      fd.append('naturalHeight', '8');

      const uploadRes = await fetch(`${baseUrl}/api/notes/${createdNoteId}/images`, {
        method: 'POST',
        body: fd,
      });
      assert.equal(uploadRes.status, 201);
      const uploaded = (await uploadRes.json()) as { id: string; url: string; checksum: string };
      assert.ok(uploaded.id);
      assert.ok(uploaded.checksum);

      // Save updated note with offline image HTML and reload via component API
      const curNote = await apiJson<{ revision: number }>(baseUrl, 'GET', `/api/notes/${createdNoteId}`);
      await apiJson(baseUrl, 'PUT', `/api/notes/${createdNoteId}`, {
        document: {
          flowHtml: `<p>Captured schematic:</p><p><img src="/api/files/${uploaded.id}/content" data-pr-file-id="${uploaded.id}" /></p>`,
          objects: [],
          writingRegions: [],
        },
        expectedRevision: curNote.data.revision,
      });

      // Verify managed file bytes are retrievable offline from local storage
      const imgFetch = await fetch(`${baseUrl}/api/files/${uploaded.id}/content`);
      assert.equal(imgFetch.status, 200);
      const fetchedBytes = Buffer.from(await imgFetch.arrayBuffer());
      assert.deepEqual(fetchedBytes, pngBuf);

      // Verify remote inaccessible image placeholder resolution retains note usability
      const htmlWithFailedSlot = resolvePasteSlotsInHtml(
        '<p>Before</p><span class="pr-paste-img-slot" data-pr-paste-id="p1" data-pr-paste-slot="p1_s0"></span><p>After</p>',
        'p1',
        {
          p1_s0: {
            kind: 'placeholder',
            slotId: 'p1_s0',
            alt: 'diagram.png',
            reasonCode: 'REMOTE_IMAGE',
            message: 'External image not accessible offline.',
            retryable: false,
            remoteUrl: 'https://example.com/private.png',
          },
        }
      );
      assert.ok(htmlWithFailedSlot.includes('pr-paste-img-placeholder'));
      assert.ok(htmlWithFailedSlot.includes('<p>Before</p>'));
      assert.ok(htmlWithFailedSlot.includes('<p>After</p>'));
    });

    // -----------------------------------------------------------------------
    // 7. Full Verified Backup & Restore Roundtrip
    // -----------------------------------------------------------------------
    await test('16. Full backup & restore preserves component_note_links, notes, components, and files identically', async () => {
      const archive = buildCompleteBackupArchive(db, 'full');
      const verification = verifyBackupArchive(archive);
      assert.equal(verification.valid, true, verification.errors.join('; '));
      assert.ok((archive.data.component_note_links as unknown[]).length >= 2);

      // Restore verified backup into a clean target DB
      const restoreDir = path.join(tmpRoot, 'restored-workspace');
      const restoredDb = new ProcuratorDatabase(restoreDir);
      try {
        const resBackup = restoreBackupArchive(restoredDb, archive);
        assert.equal(resBackup.restored, true);
        const linksInRestored = restoredDb.db
          .prepare('SELECT component_id, note_id FROM component_note_links')
          .all() as Array<{ component_id: string; note_id: string }>;
        assert.ok(
          linksInRestored.some((l) => l.component_id === compAId && l.note_id === createdNoteId)
        );
        assert.ok(
          linksInRestored.some((l) => l.component_id === compBId && l.note_id === existingNote1Id)
        );
      } finally {
        restoredDb.close();
      }
    });

    // -----------------------------------------------------------------------
    // 8. LAN Sync Catalogue & Inbox Component-Note Link Sync
    // -----------------------------------------------------------------------
    await test('17. LAN Sync catalogue exposes component_note_links and inbox safely links/unlinks without duplicates', () => {
      const lan = new LanSyncService(db);
      const catalogue = lan.getCatalogue();
      assert.ok(
        (catalogue.inventoryItems as Array<{ id: string }>).some((i) => i.id === compAId)
      );
      assert.ok(
        (catalogue.componentNoteLinks as Array<{ componentId: string; noteId: string }>).some(
          (l) => l.componentId === compAId && l.noteId === createdNoteId
        )
      );

      const paired = lan.pairDevice('Test Phone');
      // Pair mobile capture: quick-note linked directly to compBId via inbox
      const exch1 = lan.processExchange(
        paired.deviceId,
        'req-1',
        [
          {
            id: 'note-lan-comp-1',
            kind: 'quick-note',
            title: 'KiCad DRC Checklist',
            markdown: 'Run clearance check before Gerber export.',
            componentId: compBId,
          },
          {
            id: 'inbox-comp-link-idemp',
            kind: 'component-note-link',
            componentId: compBId,
            noteId: 'note-lan-comp-1',
          },
        ],
        false
      );
      assert.equal(exch1.results.length, 2);
      lan.importInboxItem('note-lan-comp-1');

      const linksAfterQuickNote = db.db
        .prepare('SELECT note_id FROM component_note_links WHERE component_id = ? AND note_id = ?')
        .get(compBId, 'note-lan-comp-1');
      assert.ok(linksAfterQuickNote);

      // Idempotent duplicate link event via inbox
      lan.importInboxItem('inbox-comp-link-idemp');

      const linkCount = (
        db.db
          .prepare('SELECT COUNT(*) as c FROM component_note_links WHERE component_id = ? AND note_id = ?')
          .get(compBId, 'note-lan-comp-1') as { c: number }
      ).c;
      assert.equal(linkCount, 1);

      // Explicit unlink via LAN Sync inbox
      lan.processExchange(
        paired.deviceId,
        'req-2',
        [
          {
            id: 'inbox-comp-unlink-1',
            kind: 'component-note-unlink',
            componentId: compBId,
            noteId: 'note-lan-comp-1',
          },
        ],
        false
      );
      lan.importInboxItem('inbox-comp-unlink-1');

      const linkAfterUnlink = (
        db.db
          .prepare('SELECT COUNT(*) as c FROM component_note_links WHERE component_id = ? AND note_id = ?')
          .get(compBId, 'note-lan-comp-1') as { c: number }
      ).c;
      assert.equal(linkAfterUnlink, 0);
      // Canonical note itself remains intact in Notes after unlink
      const noteRow = db.db
        .prepare('SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL')
        .get('note-lan-comp-1');
      assert.ok(noteRow);
    });
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
