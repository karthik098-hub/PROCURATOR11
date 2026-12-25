import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  classifyClipboardPaste,
  parseRichPasteHtmlToSlots,
  resolvePasteSlotsInHtml,
  type SlotResolution,
} from '../src/shared/chatgptPasteEngine';
import { inspectImageBinary } from '../src/shared/imageValidation';
import { processPastedClipboard } from '../src/shared/intelligentPaste';
import {
  normalizeNoteDocument,
  validateNoteFolderBoundary,
  validateNoteRecordBoundary,
} from '../src/shared/noteLayout';
import {
  consumeSkipRestoreLastViewOnce,
  markSkipRestoreLastViewOnce,
} from '../src/shared/startupStateMachine';
import {
  buildSafeWebLinkHtml,
  extractSingleWebUrl,
  linkifyPlainTextToSafeHtml,
  parseSafeWebUrl,
} from '../src/shared/webLinks';
import {
  classifyYouTubePlayerError,
  extractVerifiedYouTubeIframeSrc,
  parseYouTubeInput,
  parseYouTubeTimeSeconds,
  resolveYouTubeOpenUrl,
} from '../src/shared/youtube';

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
      raw[p] = 28;
      raw[p + 1] = 110;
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

function createMinimalJpeg(width: number, height: number): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3;
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 1;
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 1;
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app0, sof0, eoi]);
}

function createMinimalWebpVp8x(width: number, height: number): Buffer {
  const vp8xPayload = Buffer.alloc(10);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xPayload[4] = wMinus1 & 0xff;
  vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
  vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
  vp8xPayload[7] = hMinus1 & 0xff;
  vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
  vp8xPayload[9] = (hMinus1 >> 16) & 0xff;
  const vp8xChunk = Buffer.concat([Buffer.from('VP8X', 'ascii'), Buffer.alloc(4), vp8xPayload]);
  vp8xChunk.writeUInt32LE(vp8xPayload.length, 4);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(4 + vp8xChunk.length, 4);
  riffHeader.write('WEBP', 8, 'ascii');
  return Buffer.concat([riffHeader, vp8xChunk]);
}

async function startTestServer(dataDir: string) {
  const db = new ProcuratorDatabase(dataDir);
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', createApiRouter(db));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    db,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function main() {
  console.log('Running Procurator v2.10.8 recovery, image import, external links & YouTube regression suite...');

  // ---------------------------------------------------------------------------
  // 1. Workspace Recovery & Boundary Validation
  // ---------------------------------------------------------------------------
  await test('REC-01: normalizeNoteDocument preserves healthy blocks, keeps corrupted blocks intact, and disambiguates duplicate IDs', () => {
    const legacyDoc = {
      version: 2,
      flowHtml: '<p>Healthy paragraph</p>',
      objects: [
        null,
        undefined,
        'corrupt-string-block',
        { kind: 'image', imageFileId: 'file-missing-id', x: 40, y: 80, width: 320, height: 180 },
        { id: 'dup-id', kind: 'textbox', x: 50, y: 120, width: 260, height: 120, htmlContent: '<p>Box 1</p>' },
        { id: 'dup-id', kind: 'textbox', x: 90, y: 180, width: 260, height: 120, htmlContent: '<p>Box 2</p>' },
        { id: 'img-ok', kind: 'image', imageFileId: 'file-valid-1', x: 120, y: 260, width: 320, height: 180 },
        { id: 'bad-type', kind: 'unknown-legacy-widget', payload: { keep: 123 } },
      ],
      writingRegions: [
        null,
        { id: 'reg-1', x: 20, y: 40, width: 400, html: '<p>Region A</p>' },
      ],
    } as any;

    const normalized = normalizeNoteDocument(legacyDoc);
    // 2 textboxes (dup-id preserved + disambiguated duplicate) + 1 valid image
    assert.equal(normalized.objects.length, 3);
    const ids = normalized.objects.map((o) => o.id);
    assert.equal(new Set(ids).size, 3, 'All recovered object IDs must be unique');
    assert.ok(ids.includes('dup-id'), 'First valid ID must be preserved');
    assert.ok(ids.includes('img-ok'), 'Existing valid image ID must be preserved');
    assert.equal((normalized.writingRegions || []).length, 1);
    assert.equal((normalized.writingRegions || [])[0].id, 'reg-1');

    // Unreadable entries (null, undefined, string, missing-id block, unknown kind) preserved in corruptedBlocks
    assert.ok(Array.isArray(normalized.corruptedBlocks));
    assert.ok(normalized.corruptedBlocks!.length >= 4);
    assert.ok(
      normalized.corruptedBlocks!.some((c) => c.rawRecord && typeof c.rawRecord === 'object' && (c.rawRecord as any).id === 'bad-type'),
      'Unknown legacy block rawRecord must be preserved'
    );
    assert.ok(
      normalized.corruptedBlocks!.some((c) => c.rawRecord && typeof c.rawRecord === 'object' && (c.rawRecord as any).imageFileId === 'file-missing-id'),
      'Block missing id must be preserved cleanly without inventing unstable render IDs'
    );

    // Round-trip save must preserve corruptedBlocks without duplicating them
    const roundTripped = normalizeNoteDocument(normalized);
    assert.equal(roundTripped.objects.length, 3);
    assert.equal(roundTripped.corruptedBlocks!.length, normalized.corruptedBlocks!.length);
    assert.deepEqual(roundTripped.objects.map((o) => o.id), ids, 'IDs must stay stable across re-normalization');
  });

  await test('REC-02: boundary validators reject null/missing-id records without throwing', () => {
    assert.equal(validateNoteRecordBoundary(null), null);
    assert.equal(validateNoteRecordBoundary(undefined), null);
    assert.equal(validateNoteRecordBoundary({ title: 'No ID' }), null);
    assert.equal(validateNoteFolderBoundary({ name: 'No ID' }), null);
    const validNote = validateNoteRecordBoundary({ id: 'n-1', title: 'Valid Note' });
    assert.ok(validNote && validNote.id === 'n-1' && validNote.title === 'Valid Note');
    const validFolder = validateNoteFolderBoundary({ id: 'f-1', name: 'Lectures' });
    assert.ok(validFolder && validFolder.id === 'f-1');
  });

  await test('REC-03: skip-restore-last-view flag consumes exactly once', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    assert.equal(consumeSkipRestoreLastViewOnce(storage), false);
    markSkipRestoreLastViewOnce(storage);
    assert.equal(consumeSkipRestoreLastViewOnce(storage), true);
    assert.equal(consumeSkipRestoreLastViewOnce(storage), false);
  });

  await test('REC-04: legacy workspace with corrupted note JSON & missing shared content recovers transactionally with backup', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-v2108-rec-'));
    const srv = await startTestServer(tmpDir);
    try {
      const now = new Date().toISOString();
      // Disable FK temporarily to simulate legacy corrupted SQLite state (e.g. orphan shared_content_id)
      srv.db.db.exec('PRAGMA foreign_keys = OFF;');

      // 1) A note whose document_json contains null objects, missing IDs, and healthy textbox
      srv.db.db.prepare(
        `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)`
      ).run(
        'sc-legacy-1',
        JSON.stringify({
          version: 2,
          flowHtml: '<p>Before screenshot</p>',
          objects: [
            null,
            { kind: 'image', imageFileId: 'missing-file-id', x: 24, y: 48, width: 420, height: 240 },
            { id: 'txt-keep', kind: 'textbox', x: 60, y: 310, width: 300, height: 120, htmlContent: '<p>Important text</p>' },
          ],
        }),
        'Before screenshot',
        now
      );
      srv.db.db.prepare(
        `INSERT INTO notes (id, title, shared_content_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      ).run('legacy-note-1', 'Legacy Edge Paste Note', 'sc-legacy-1', now, now);

      // 2) A note with completely unparseable document_json
      srv.db.db.prepare(
        `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)`
      ).run('sc-legacy-malformed', '{not valid json', 'Still readable plain text', now);
      srv.db.db.prepare(
        `INSERT INTO notes (id, title, shared_content_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      ).run('legacy-note-malformed', 'Malformed JSON Note', 'sc-legacy-malformed', now, now);

      // 3) A note referencing a missing shared_note_contents record
      srv.db.db.prepare(
        `INSERT INTO notes (id, title, shared_content_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      ).run('legacy-note-shared', 'Orphan Shared Child', 'missing-shared-id-999', now, now);

      srv.db.db.exec('PRAGMA foreign_keys = ON;');

      // GET /api/notes must succeed (never crash with undefined.id) and return all 3 notes
      const listRes = await fetch(`${srv.baseUrl}/api/notes`);
      assert.equal(listRes.status, 200);
      const notes = (await listRes.json()) as any[];
      assert.equal(notes.length, 3);

      const n1 = notes.find((n) => n.id === 'legacy-note-1');
      assert.ok(n1, 'legacy-note-1 must load');
      assert.equal(n1.document.objects.length, 1);
      assert.equal(n1.document.objects[0].id, 'txt-keep');
      assert.equal(n1.document.corruptedBlocks.length, 2);

      // Run transactional repair endpoint
      const repairRes = await fetch(`${srv.baseUrl}/api/workspace/repair-notes`, { method: 'POST' });
      assert.equal(repairRes.status, 200);
      const repairData = (await repairRes.json()) as any;
      assert.equal(repairData.repaired, true);
      assert.ok(repairData.backupFileName, 'Pre-repair backup must be created');
      assert.ok(repairData.repairedNotesCount >= 2, 'Should repair malformed/legacy/orphan notes');

      // Verify pre-repair backup exists on disk
      const backupsDir = path.join(tmpDir, 'backups');
      assert.ok(fs.existsSync(path.join(backupsDir, repairData.backupFileName)));

      // Repeatability / idempotency check: second run repairs 0 rows and preserves everything
      const repairRes2 = await fetch(`${srv.baseUrl}/api/workspace/repair-notes`, { method: 'POST' });
      assert.equal(repairRes2.status, 200);
      const repairData2 = (await repairRes2.json()) as any;
      assert.equal(repairData2.repaired, false);
      assert.equal(repairData2.repairedNotesCount, 0);

      // Verify orphan shared_content_id now exists in shared_note_contents
      const sharedRow = srv.db.db.prepare('SELECT id FROM shared_note_contents WHERE id = ?').get('missing-shared-id-999');
      assert.ok(sharedRow, 'Missing shared_note_contents row should be restored transactionally');
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Unified Image Import Pipeline (Edge, Win+Shift+S, Formats, SSRF, Persistence)
  // ---------------------------------------------------------------------------
  await test('IMG-01: Edge Copy Image (PNG + <img> HTML + URL text) prioritizes real image bytes over HTML/URL', () => {
    const result = classifyClipboardPaste(
      {
        types: ['Files', 'text/html', 'text/plain'],
        html: '<html><body><!--StartFragment--><img src="https://cdn.example.com/photo.png" alt="Diagram"/><!--EndFragment--></body></html>',
        text: 'https://cdn.example.com/photo.png',
        files: [{ name: 'image.png', type: 'image/png', size: 2048 }],
      },
      'auto'
    );
    assert.equal(result.kind, 'single_image_file');
  });

  await test('IMG-02: Windows Win+Shift+S nameless screenshot with missing MIME classifies & sniffs from bytes', () => {
    const pngBytes = createRealPng(64, 36);
    const cls = classifyClipboardPaste(
      {
        types: ['Files'],
        html: '',
        text: '',
        files: [{ name: '', type: '', size: pngBytes.length }],
      },
      'auto'
    );
    assert.equal(cls.kind, 'single_image_file');
    const inspected = inspectImageBinary(pngBytes, undefined);
    assert.equal(inspected.ok, true);
    if (inspected.ok) {
      assert.equal(inspected.mimeType, 'image/png');
      assert.equal(inspected.width, 64);
      assert.equal(inspected.height, 36);
    }
  });

  await test('IMG-03: Mixed paste preserves distinct images, formatted text, hyperlinks, remote URL choices, and blocks Edge blob URLs cleanly', () => {
    const html = `
      <p><strong>Step 1:</strong> Read the <a href="https://example.com/docs?section=2#install">install guide</a>.</p>
      <img src="https://images.example.com/diagram.png" alt="Architecture" />
      <p>Step 2 screenshot:</p>
      <img src="blob:https://edge.local/12345" alt="Edge Blob" />
    `;
    const parsed = parseRichPasteHtmlToSlots(html);
    assert.equal(parsed.slots.length, 2);
    assert.equal(parsed.slots[0].scheme, 'http_url');
    assert.equal(parsed.slots[0].remoteUrl, 'https://images.example.com/diagram.png');
    assert.equal(parsed.slots[1].scheme, 'blob_url');

    const resolutions: Record<string, SlotResolution> = {
      [parsed.slots[0].slotId]: {
        kind: 'placeholder',
        slotId: parsed.slots[0].slotId,
        alt: 'Architecture',
        reasonCode: 'HTTP_URL_REMOTE_ONLY',
        message: 'Remote image not downloaded automatically.',
        remoteUrl: parsed.slots[0].remoteUrl,
      },
      [parsed.slots[1].slotId]: {
        kind: 'placeholder',
        slotId: parsed.slots[1].slotId,
        alt: 'Edge Blob',
        reasonCode: 'BLOB_URL_INACCESSIBLE',
        message: 'Browser temporary image URL cannot be read after copying. Use Copy image or Choose image file.',
      },
    };

    const resolved = resolvePasteSlotsInHtml(parsed.htmlWithSlots, parsed.pasteId, resolutions);

    assert.ok(resolved.includes('pr-web-link'), 'Hyperlink must be marked with pr-web-link');
    assert.ok(resolved.includes('https://example.com/docs?section=2#install'), 'Exact link query and fragment must remain');
    assert.ok(resolved.includes('data-pr-ph-action="import-remote"'), 'Remote URL slot must offer Import image');
    assert.ok(resolved.includes('data-pr-ph-action="keep-link"'), 'Remote URL slot must offer Keep as link');
    assert.ok(!resolved.includes('<img src="blob:'), 'Edge blob URL must never be saved as an <img>');
    assert.ok(resolved.includes('Copy image') || resolved.includes('Choose image file'), 'Inaccessible blob placeholder should give clear recovery instructions');
  });

  await test('IMG-04: PNG, JPEG, WebP uploads (including missing/octet-stream MIME) persist atomically across DB restart with layout', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-v2108-img-'));
    let noteId = '';
    const uploadedIds: string[] = [];

    {
      const srv = await startTestServer(tmpDir);
      try {
        const createRes = await fetch(`${srv.baseUrl}/api/notes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Image Formats Note' }),
        });
        assert.ok(createRes.status === 200 || createRes.status === 201, `Unexpected create status ${createRes.status}`);
        const note = (await createRes.json()) as any;
        noteId = note.id;

        const cases = [
          { name: 'screenshot.png', bytes: createRealPng(80, 40), mime: 'application/octet-stream', expectedMime: 'image/png', w: 80, h: 40 },
          { name: 'photo.jpg', bytes: createMinimalJpeg(120, 90), mime: 'application/octet-stream', expectedMime: 'image/jpeg', w: 120, h: 90 },
          { name: 'diagram.webp', bytes: createMinimalWebpVp8x(200, 100), mime: 'application/octet-stream', expectedMime: 'image/webp', w: 200, h: 100 },
        ];

        for (const c of cases) {
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(c.bytes)], { type: c.mime }), c.name);
          const upRes = await fetch(`${srv.baseUrl}/api/notes/${noteId}/images`, {
            method: 'POST',
            body: form,
          });
          assert.ok(upRes.status === 200 || upRes.status === 201, `Upload failed for ${c.name}: ${upRes.status}`);
          const up = (await upRes.json()) as any;
          assert.ok(typeof up.id === 'string' && up.id.length > 0, 'Upload must return stable file id');
          assert.equal(up.mimeType, c.expectedMime);
          assert.equal(up.naturalWidth, c.w);
          assert.equal(up.naturalHeight, c.h);
          assert.equal(up.url, `/api/files/${up.id}/content`);
          uploadedIds.push(up.id);
        }

        // Save note document referencing these 3 images with exact position, size, and aspect lock
        const docPayload = {
          version: 2,
          flowHtml: '<p>Three images saved</p>',
          objects: uploadedIds.map((fid, idx) => ({
            id: `img-obj-${idx + 1}`,
            kind: 'image',
            placement: 'free',
            x: 40 + idx * 50,
            y: 100 + idx * 60,
            width: 320,
            height: 160,
            layer: idx + 1,
            imageFileId: fid,
            imageUrl: `/api/files/${fid}/content`,
            naturalWidth: idx === 0 ? 80 : idx === 1 ? 120 : 200,
            naturalHeight: idx === 0 ? 40 : idx === 1 ? 90 : 100,
            aspectLocked: true,
          })),
        };
        const saveRes = await fetch(`${srv.baseUrl}/api/notes/${noteId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Image Formats Note', document: docPayload }),
        });
        assert.equal(saveRes.status, 200);

        // Verify SSRF blocking on /images/import-url
        for (const badUrl of [
          'http://127.0.0.1/secret.png',
          'http://localhost:3000/secret.png',
          'http://169.254.169.254/latest/meta-data/',
          'file:///etc/passwd',
          'javascript:alert(1)',
        ]) {
          const ssrfRes = await fetch(`${srv.baseUrl}/api/notes/${noteId}/images/import-url`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: badUrl }),
          });
          assert.ok(
            ssrfRes.status === 400 || ssrfRes.status === 403,
            `SSRF URL should be rejected with 400/403 (got ${ssrfRes.status}): ${badUrl}`
          );
        }
      } finally {
        await srv.close();
      }
    }

    // Reopen database fresh (simulating app restart) and verify layout + bytes persisted
    {
      const srv2 = await startTestServer(tmpDir);
      try {
        const res = await fetch(`${srv2.baseUrl}/api/notes`);
        assert.equal(res.status, 200);
        const notes = (await res.json()) as any[];
        const reloaded = notes.find((n) => n.id === noteId);
        assert.ok(reloaded);
        assert.equal(reloaded.document.objects.length, 3);
        assert.equal(reloaded.document.objects[0].x, 40);
        assert.equal(reloaded.document.objects[0].width, 320);
        assert.equal(reloaded.document.objects[0].height, 160);
        assert.equal(reloaded.document.objects[0].aspectLocked, true);
        for (const fid of uploadedIds) {
          const fileRes = await fetch(`${srv2.baseUrl}/api/files/${fid}/content`);
          assert.equal(fileRes.status, 200);
          const buf = Buffer.from(await fileRes.arrayBuffer());
          assert.ok(buf.length > 16);
        }
      } finally {
        await srv2.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 3. External Web Links & Electron IPC Validation
  // ---------------------------------------------------------------------------
  await test('LNK-01: Safe web URL parsing preserves exact query/encoding/fragments and blocks unsafe schemes', () => {
    const exact = 'https://example.com/guide?unit=4&lang=en%20US#topic';
    const parsed = parseSafeWebUrl(exact);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.href, exact);
      assert.equal(parsed.displayDomain, 'example.com');
    }

    const single = extractSingleWebUrl(`  ${exact}  `);
    assert.ok(single && single.href === exact);

    // Rejects dangerous or non-web schemes
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Windows/win.ini',
      'vbscript:msgbox(1)',
      'customapp://open?id=1',
      '/api/files/123/content',
    ]) {
      assert.equal(parseSafeWebUrl(bad).ok, false, `Must reject ${bad}`);
    }

    const html = buildSafeWebLinkHtml(exact, 'Unit 4 Guide');
    assert.ok(html !== null);
    assert.ok(html!.includes(`href="${exact.replace(/&/g, '&amp;')}"`));
    assert.ok(html!.includes('data-pr-web-link="1"'));
    assert.ok(html!.includes('rel="noopener noreferrer"'));

    const linked = linkifyPlainTextToSafeHtml(`See ${exact}.`);
    assert.equal(linked.linkCount, 1);
    assert.ok(linked.html.includes('data-pr-web-link="1"'));
    assert.ok(linked.html.includes('</a>.'), 'Trailing punctuation must stay outside anchor');

    // Intelligent paste converts Markdown link & bare URL cleanly
    const mdPaste = processPastedClipboard({
      text: 'Read [Guide](https://example.com/guide?unit=4#topic) and https://docs.example.org/ref?a=1#b',
    });
    assert.ok(mdPaste.html.includes('data-pr-web-link="1"'));
    assert.ok(mdPaste.html.includes('https://example.com/guide?unit=4#topic'));
    assert.ok(mdPaste.html.includes('https://docs.example.org/ref?a=1#b'));
  });

  await test('LNK-02: Electron main & preload implement validated external URL IPC and navigation guards', () => {
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron/main.cjs'), 'utf8');
    const preloadSrc = fs.readFileSync(path.join(process.cwd(), 'electron/preload.cjs'), 'utf8');

    assert.ok(mainSrc.includes("ipcMain.handle('procurator:open-external-url'"), 'Must register open-external-url IPC');
    assert.ok(mainSrc.includes('parseAllowedExternalHttpUrl'), 'Main process must re-parse and restrict schemes');
    assert.ok(mainSrc.includes('isTrustedMainWindowIpcEvent'), 'Main process must verify event.sender and senderFrame');
    assert.ok(mainSrc.includes("webContents.on('will-navigate'"), 'Main process must guard will-navigate');
    assert.ok(preloadSrc.includes('openExternalUrl'), 'Preload must expose narrowly scoped openExternalUrl');
    assert.ok(!preloadSrc.includes("require('child_process')"), 'Preload must not expose Node child_process');
  });

  // ---------------------------------------------------------------------------
  // 4. YouTube URL/Iframe Parsing, Error Classification, Referrer-Policy & CSP
  // ---------------------------------------------------------------------------
  await test('YT-01: parseYouTubeInput handles all supported YouTube formats, timestamps, lists, and iframe markup', () => {
    const id = 'dQw4w9WgXcQ';

    const watch = parseYouTubeInput(`https://www.youtube.com/watch?v=${id}&t=1m30s&list=PL12345678`);
    assert.ok(watch && watch.videoId === id);
    assert.equal(watch.startSeconds, 90);
    assert.equal(watch.playlistId, 'PL12345678');
    assert.equal(watch.originalUrl, `https://www.youtube.com/watch?v=${id}&t=1m30s&list=PL12345678`);
    assert.ok(watch.embedUrl.startsWith(`https://www.youtube.com/embed/${id}`));
    assert.equal(resolveYouTubeOpenUrl(watch), watch.originalUrl);

    const shortLink = parseYouTubeInput(`https://youtu.be/${id}?t=45`);
    assert.ok(shortLink && shortLink.videoId === id && shortLink.startSeconds === 45);

    const mobile = parseYouTubeInput(`https://m.youtube.com/watch?v=${id}`);
    assert.ok(mobile && mobile.videoId === id);

    const shorts = parseYouTubeInput(`https://www.youtube.com/shorts/${id}`);
    assert.ok(shorts && shorts.videoId === id && shorts.sourceKind === 'shorts');

    const live = parseYouTubeInput(`https://www.youtube.com/live/${id}?t=2h1m5s`);
    assert.ok(live && live.videoId === id && live.startSeconds === 7265);

    const nocookie = parseYouTubeInput(`https://www.youtube-nocookie.com/embed/${id}?start=60`);
    assert.ok(nocookie && nocookie.videoId === id && nocookie.startSeconds === 60);
    assert.equal(nocookie.watchUrl, `https://www.youtube.com/watch?v=${id}&t=60s`);
    assert.equal(resolveYouTubeOpenUrl(nocookie), `https://www.youtube.com/watch?v=${id}&t=60s`);

    // Pasted iframe HTML extracts verified src only and never returns raw HTML
    const iframeHtml = `<iframe width="560" height="315" src="https://www.youtube.com/embed/${id}?start=75" onload="alert(1)" allowfullscreen></iframe>`;
    assert.equal(extractVerifiedYouTubeIframeSrc(iframeHtml), `https://www.youtube.com/embed/${id}?start=75`);
    const fromIframe = parseYouTubeInput(iframeHtml);
    assert.ok(fromIframe && fromIframe.videoId === id && fromIframe.startSeconds === 75 && fromIframe.sourceKind === 'iframe_html');
    assert.equal(resolveYouTubeOpenUrl(fromIframe), `https://www.youtube.com/watch?v=${id}&t=75s`);

    // Reject untrusted or spoofed domains and bad IDs
    assert.equal(extractVerifiedYouTubeIframeSrc('<iframe src="https://evil.example/embed/dQw4w9WgXcQ"></iframe>'), null);
    assert.equal(parseYouTubeInput('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ'), null);
    assert.equal(parseYouTubeInput('https://www.youtube.com/watch?v=short'), null);
    assert.equal(parseYouTubeTimeSeconds('1h2m3s'), 3723);
  });

  await test('YT-02: classifyYouTubePlayerError maps official player error codes and network states cleanly', () => {
    for (const code of [2, 5, 100, 101, 150, 153, 'OFFLINE', 'API_BLOCKED', 'TIMEOUT'] as const) {
      const info = classifyYouTubePlayerError(code);
      assert.ok(info.title.length > 0 && info.message.length > 0);
    }
    assert.equal(classifyYouTubePlayerError(101).canRetry, false);
    assert.equal(classifyYouTubePlayerError(150).canRetry, false);
    assert.equal(classifyYouTubePlayerError(153).canRetry, true);
    assert.equal(classifyYouTubePlayerError('TIMEOUT').canRetry, true);
  });

  await test('YT-03: index.html and server.ts configure strict-origin-when-cross-origin and YouTube CSP allowlist', () => {
    const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');

    assert.ok(indexHtml.includes('name="referrer" content="strict-origin-when-cross-origin"'));
    assert.ok(serverSrc.includes("'Referrer-Policy', 'strict-origin-when-cross-origin'"));
    assert.ok(serverSrc.includes('https://www.youtube.com'));
    assert.ok(serverSrc.includes('https://www.youtube-nocookie.com'));
    assert.ok(serverSrc.includes('https://s.ytimg.com'));
  });

  console.log(`\nCompleted v2.10.8 regression suite: ${passed} passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
