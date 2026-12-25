import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { buildCompleteBackupArchive, verifyBackupArchive } from '../src/server/backupService';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  BASE_THEME_PRESETS,
  createDefaultAppearanceConfig,
  resolveAppearance,
} from '../src/shared/adaptiveColorEngine';
import { getContrastRatio } from '../src/shared/colors';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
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

async function startTestServer(dataDir: string) {
  const db = new ProcuratorDatabase(dataDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(db));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    db,
    paths: db.paths,
    server,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

async function jsonReq<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<{ status: number; data: T; text: string }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T, text };
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function buildMinimalZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;
    // CRC32
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
      crc ^= data[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

async function uploadMultipartFile(
  baseUrl: string,
  params: {
    ownerType: string;
    ownerId: string;
    category: string;
    filename: string;
    mimeType: string;
    bytes: Buffer;
    folderId?: string;
    headers?: Record<string, string>;
  }
) {
  const form = new FormData();
  form.append('ownerType', params.ownerType);
  form.append('ownerId', params.ownerId);
  form.append('category', params.category);
  if (params.folderId) form.append('folderId', params.folderId);
  const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
  form.append('files', blob, params.filename);

  const res = await fetch(`${baseUrl}/api/files/upload`, {
    method: 'POST',
    headers: params.headers || {},
    body: form,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function run() {
  console.log('\n=== UI Tokens, Subcategory Contrast & File-Handling Regression Suite ===\n');

  await test('1. Zero undefined --pr-* CSS tokens and zero alpha bg-[var(--pr-*)]/NN modifiers across src/', () => {
    const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const defined = new Set([...css.matchAll(/(--pr-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    assert.ok(defined.size >= 80, `Expected >=80 defined CSS tokens, got ${defined.size}`);
    assert.ok(css.includes('.pr-panel-elevated'), '.pr-panel-elevated must be defined in src/index.css');
    assert.ok(css.includes('.pr-dropdown-menu'), '.pr-dropdown-menu must be defined in src/index.css');

    const undefinedRefs: string[] = [];
    const alphaSurfaceRefs: string[] = [];
    for (const file of walkFiles(path.resolve('src'))) {
      const content = fs.readFileSync(file, 'utf8');
      for (const m of content.matchAll(/var\((--pr-[a-z0-9-]+)\)/g)) {
        if (!defined.has(m[1])) {
          undefinedRefs.push(`${path.relative(process.cwd(), file)}: ${m[1]}`);
        }
      }
      for (const m of content.matchAll(/bg-\[var\(--pr-[^\]]+\)\]\/\d+/g)) {
        alphaSurfaceRefs.push(`${path.relative(process.cwd(), file)}: ${m[0]}`);
      }
    }
    assert.deepEqual(undefinedRefs, [], `Found undefined CSS variables:\n${undefinedRefs.join('\n')}`);
    assert.deepEqual(alphaSurfaceRefs, [], `Found alpha functional surface tokens:\n${alphaSurfaceRefs.join('\n')}`);
  });

  await test('2. Money Manager subcategory modal & picker use canonical opaque tokens', () => {
    const modalSrc = fs.readFileSync(
      path.resolve('src/client/components/money/CategoryHierarchyModal.tsx'),
      'utf8'
    );
    const pickerSrc = fs.readFileSync(
      path.resolve('src/client/components/money/CategorySubcategoryPicker.tsx'),
      'utf8'
    );
    for (const bad of [
      '--pr-bg-elevated',
      '--pr-bg-surface',
      '--pr-bg-primary',
      '--pr-bg-surface-hover',
      '--pr-on-accent',
      'pr-btn-secondary',
    ]) {
      assert.equal(modalSrc.includes(bad), false, `CategoryHierarchyModal still references ${bad}`);
      assert.equal(pickerSrc.includes(bad), false, `CategorySubcategoryPicker still references ${bad}`);
    }
    assert.ok(modalSrc.includes('--pr-modal-bg'), 'CategoryHierarchyModal must use opaque --pr-modal-bg');
    assert.ok(modalSrc.includes('--pr-panel-alt-bg'), 'CategoryHierarchyModal must use opaque --pr-panel-alt-bg');
    assert.ok(pickerSrc.includes('--pr-dropdown-bg'), 'CategorySubcategoryPicker must use opaque --pr-dropdown-bg');
  });

  await test('3. All built-in presets and extreme custom accents produce opaque surfaces and WCAG AA contrast', () => {
    const opaqueKeys = [
      'appBg',
      'panelBg',
      'panelAltBg',
      'panelElevatedBg',
      'dropdownBg',
      'modalBg',
      'inputBg',
    ] as const;
    const accents = ['#90B5E8', '#FDE047', '#FFFFFF', '#1E3A8A', '#DC2626', '#22C55E', '#7C3AED'];
    const opaqueHexRe = /^#[0-9a-fA-F]{6}$/;

    for (const preset of BASE_THEME_PRESETS) {
      for (const accentSeed of accents) {
        const cfg = {
          ...createDefaultAppearanceConfig(),
          basePresetId: preset.id,
          baseSeed: preset.baseSeed,
          appearanceMode: preset.mode,
          accentSeed,
        };
        const resolved = resolveAppearance(cfg, { systemPrefersDark: preset.mode === 'dark' });
        const t = resolved.resolvedTokens;

        for (const k of opaqueKeys) {
          assert.match(
            t[k],
            opaqueHexRe,
            `Token ${k} for preset=${preset.id} accent=${accentSeed} must be opaque 6-digit hex, got ${t[k]}`
          );
        }

        // Verify primary text & headings meet >= 4.5:1 across panel, modal, dropdown, and input surfaces
        for (const surfaceKey of ['panelBg', 'panelAltBg', 'modalBg', 'dropdownBg', 'inputBg'] as const) {
          const ratio = getContrastRatio(t.textPrimary, t[surfaceKey]);
          assert.ok(
            ratio >= 4.5,
            `Contrast textPrimary/${surfaceKey} too low (${ratio.toFixed(2)}) for preset=${preset.id} accent=${accentSeed}`
          );
        }
        const accentBtnRatio = getContrastRatio(t.accentForeground, t.accent);
        assert.ok(
          accentBtnRatio >= 4.5,
          `Accent button contrast too low (${accentBtnRatio.toFixed(2)}) for preset=${preset.id} accent=${accentSeed}`
        );
      }
    }
  });

  await test('4. Expense subcategory full lifecycle persists active state & exact integer paise across restart', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-ui-subcat-'));
    try {
      let srv = await startTestServer(tmpDir);
      const acctRes = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/money/accounts', {
        name: 'Primary Bank',
        type: 'bank',
        openingBalancePaise: 500000,
      });
      assert.equal(acctRes.status, 201);

      const parentRes = await jsonReq<{ id: string; name: string; archived: boolean }>(
        srv.baseUrl,
        'POST',
        '/api/categories',
        { scope: 'expense', name: 'Campus Living', parentId: null, color: '#3b82f6' }
      );
      assert.equal(parentRes.status, 201);
      assert.equal(parentRes.data.archived, false);

      const subRes = await jsonReq<{ id: string; name: string; parentId: string; archived: boolean }>(
        srv.baseUrl,
        'POST',
        '/api/categories',
        { scope: 'expense', name: 'Laundry & Ironing', parentId: parentRes.data.id }
      );
      assert.equal(subRes.status, 201);
      assert.equal(subRes.data.parentId, parentRes.data.id);
      assert.equal(subRes.data.archived, false, 'Newly created expense subcategory must be active (not archived)');

      const txRes = await jsonReq<{ id: string; amountPaise: number; subcategoryId: string }>(
        srv.baseUrl,
        'POST',
        '/api/money/transactions',
        {
          txType: 'expense',
          accountId: acctRes.data.id,
          amountPaise: 4275,
          title: 'Hostel Laundry',
          category: 'Campus Living',
          categoryId: parentRes.data.id,
          subcategory: 'Laundry & Ironing',
          subcategoryId: subRes.data.id,
          occurredAt: new Date().toISOString(),
        }
      );
      assert.equal(txRes.status, 201);
      assert.equal(txRes.data.amountPaise, 4275);
      assert.equal(txRes.data.subcategoryId, subRes.data.id);

      // Rename subcategory and verify propagation
      const renRes = await jsonReq<{ id: string; name: string }>(
        srv.baseUrl,
        'PUT',
        `/api/categories/${subRes.data.id}`,
        { name: 'Laundry Service' }
      );
      assert.equal(renRes.status, 200);
      assert.equal(renRes.data.name, 'Laundry Service');

      // Restart server and verify persistence + exact integer paise summary
      await srv.close();
      srv = await startTestServer(tmpDir);

      const listRes = await jsonReq<Array<{ id: string; name: string; archived: boolean; parentId: string | null }>>(
        srv.baseUrl,
        'GET',
        '/api/categories?scope=expense&includeArchived=true'
      );
      assert.equal(listRes.status, 200);
      const foundSub = listRes.data.find((c) => c.id === subRes.data.id);
      assert.ok(foundSub, 'Subcategory must persist across restart');
      assert.equal(foundSub?.name, 'Laundry Service');
      assert.equal(foundSub?.archived, false);

      const accListRes = await jsonReq<Array<{ id: string; currentBalancePaise: number }>>(
        srv.baseUrl,
        'GET',
        '/api/money/accounts'
      );
      assert.equal(accListRes.status, 200);
      const updatedAcc = accListRes.data.find((a) => a.id === acctRes.data.id);
      assert.ok(updatedAcc, 'Account must persist across restart');
      assert.equal(updatedAcc?.currentBalancePaise, 500000 - 4275);

      const txListRes = await jsonReq<Array<{ id: string; amountPaise: number; txType: string }>>(
        srv.baseUrl,
        'GET',
        '/api/money/transactions'
      );
      assert.equal(txListRes.status, 200);
      const savedTx = txListRes.data.find((t) => t.id === txRes.data.id);
      assert.ok(savedTx, 'Expense transaction must persist across restart');
      assert.equal(savedTx?.amountPaise, 4275);
      assert.equal(savedTx?.txType, 'expense');

      await srv.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('5. Multi-format file upload, Range 206, readers, HTML sanitization, corrupted/missing errors, path safety & lifecycle', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-file-repair-'));
    const srv = await startTestServer(tmpDir);
    try {
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n' + 'A'.repeat(2048) + '\n%%EOF\n');
      const pngBytes = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082',
        'hex'
      );
      const htmlBytes = Buffer.from(
        '<html><body><h1>Report</h1><script>alert(1)</script><p onclick="evil()">Safe text</p></body></html>',
        'utf8'
      );
      const zipBytes = buildMinimalZip([
        { name: 'notes/readme.txt', content: Buffer.from('Hello ZIP archive', 'utf8') },
      ]);
      const corruptZipBytes = Buffer.from('NOT_A_VALID_ZIP_HEADER_BYTES', 'utf8');
      const binBytes = Buffer.from([0x00, 0xfe, 0xed, 0xfa, 0xce, 0x01, 0x02, 0x03]);

      // Upload with malicious traversal filename — must stay confined inside filesDir
      const upPdf = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Books',
        filename: '../../escaped/syllabus.pdf',
        mimeType: 'application/pdf',
        bytes: pdfBytes,
      });
      assert.equal(upPdf.status, 201);
      const pdfFile = (upPdf.data as Array<{ id: string; checksum: string; storageKey: string }>)[0];
      assert.equal(pdfFile.checksum, crypto.createHash('sha256').update(pdfBytes).digest('hex'));
      assert.equal(pdfFile.storageKey.includes('..'), false, 'Storage key must never contain path traversal');

      // HTTP Range 206 streaming for PDF
      const rangeRes = await fetch(`${srv.baseUrl}/api/files/${pdfFile.id}/content`, {
        headers: { Range: 'bytes=0-15' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(Buffer.from(await rangeRes.arrayBuffer()).toString('utf8'), pdfBytes.subarray(0, 16).toString('utf8'));

      // /meta endpoint reports accurate mime & existsOnDisk
      const metaRes = await jsonReq<{ mimeType: string; sizeBytes: number; existsOnDisk: boolean }>(
        srv.baseUrl,
        'GET',
        `/api/files/${pdfFile.id}/meta`
      );
      assert.equal(metaRes.status, 200);
      assert.equal(metaRes.data.mimeType, 'application/pdf');
      assert.equal(metaRes.data.sizeBytes, pdfBytes.length);
      assert.equal(metaRes.data.existsOnDisk, true);

      // HTML reader strips scripts and inline event handlers
      const upHtml = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Notes',
        filename: 'page.html',
        mimeType: 'text/html',
        bytes: htmlBytes,
      });
      assert.equal(upHtml.status, 201);
      const htmlFile = (upHtml.data as Array<{ id: string }>)[0];
      const htmlReader = await jsonReq<{ sanitizedSrcDoc: string; blockedScriptsCount: number }>(
        srv.baseUrl,
        'GET',
        `/api/files/${htmlFile.id}/reader/html`
      );
      assert.equal(htmlReader.status, 200);
      assert.equal(htmlReader.data.sanitizedSrcDoc.includes('<script'), false, 'Scripts must be stripped');
      assert.equal(htmlReader.data.sanitizedSrcDoc.includes('onclick'), false, 'Inline handlers must be stripped');
      assert.ok(htmlReader.data.blockedScriptsCount >= 1, 'Blocked scripts should be counted');
      assert.ok(htmlReader.data.sanitizedSrcDoc.includes('Safe text'));

      // Valid ZIP listing vs corrupted ZIP clean 422
      const upZip = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Notes',
        filename: 'bundle.zip',
        mimeType: 'application/zip',
        bytes: zipBytes,
      });
      assert.equal(upZip.status, 201);
      const zipFile = (upZip.data as Array<{ id: string }>)[0];
      const zipEntries = await jsonReq<{ totalEntries: number; entries: Array<{ name: string }> }>(
        srv.baseUrl,
        'GET',
        `/api/files/${zipFile.id}/archive-entries`
      );
      assert.equal(zipEntries.status, 200);
      assert.equal(zipEntries.data.totalEntries, 1);
      assert.equal(zipEntries.data.entries[0].name, 'notes/readme.txt');

      const upCorruptZip = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Notes',
        filename: 'broken.zip',
        mimeType: 'application/zip',
        bytes: corruptZipBytes,
      });
      assert.equal(upCorruptZip.status, 201);
      const corruptZipFile = (upCorruptZip.data as Array<{ id: string }>)[0];
      const corruptRes = await jsonReq<{ error: string }>(
        srv.baseUrl,
        'GET',
        `/api/files/${corruptZipFile.id}/archive-entries`
      );
      assert.equal(corruptRes.status, 422);
      assert.ok(corruptRes.data.error);

      // PNG + unsupported .bin preserve exact bytes on download
      const upPng = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Notes',
        filename: 'diagram.png',
        mimeType: 'image/png',
        bytes: pngBytes,
      });
      assert.equal(upPng.status, 201);
      const pngFile = (upPng.data as Array<{ id: string; storageKey: string }>)[0];

      const upBin = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Notes',
        filename: 'firmware.bin',
        mimeType: 'application/octet-stream',
        bytes: binBytes,
      });
      assert.equal(upBin.status, 201);
      const binFile = (upBin.data as Array<{ id: string }>)[0];
      const binDl = await fetch(`${srv.baseUrl}/api/files/${binFile.id}/content?download=1`);
      assert.equal(binDl.status, 200);
      assert.deepEqual(Buffer.from(await binDl.arrayBuffer()), binBytes);

      // Missing underlying disk bytes -> clean 404 FILE_NOT_FOUND
      const pngOnDisk = path.join(srv.paths.filesDir, pngFile.storageKey);
      fs.unlinkSync(pngOnDisk);
      const missingRes = await jsonReq<{ error: string }>(srv.baseUrl, 'GET', `/api/files/${pngFile.id}/content`);
      assert.equal(missingRes.status, 404);
      assert.equal(missingRes.data.error, 'FILE_NOT_FOUND');

      // Authorize external open confines staged copy inside export-staging/external-open
      const extAuth = await jsonReq<{ stagedPath: string }>(
        srv.baseUrl,
        'POST',
        `/api/files/${pdfFile.id}/authorize-external-open`,
        {}
      );
      assert.equal(extAuth.status, 200);
      const extRoot = path.resolve(path.join(srv.paths.exportStagingDir, 'external-open')) + path.sep;
      assert.ok(path.resolve(extAuth.data.stagedPath).startsWith(extRoot), 'Staged external file must remain confined');
      assert.equal(fs.existsSync(extAuth.data.stagedPath), true);

      // Vault isolation: safe-note IDs rejected with 403 VAULT_ISOLATION on standard endpoints
      const vaultRes = await jsonReq<{ error: string }>(
        srv.baseUrl,
        'GET',
        '/api/files/snote-secret-123/content'
      );
      assert.equal(vaultRes.status, 403);
      assert.equal(vaultRes.data.error, 'VAULT_ISOLATION');

      // Folder create -> rename -> move -> soft-delete -> restore -> verified backup
      const folderCreate = await jsonReq<{ id: string }>(srv.baseUrl, 'POST', '/api/files/folders', {
        ownerType: 'academic_subject',
        ownerId: 'sub-1',
        category: 'Books',
        parentId: null,
        name: 'Unit 1',
      });
      assert.equal(folderCreate.status, 201);

      const moveRes = await jsonReq<{ movedCount: number }>(srv.baseUrl, 'POST', '/api/files/bulk-move', {
        folderIds: [],
        fileIds: [pdfFile.id],
        targetOwnerType: 'academic_subject',
        targetOwnerId: 'sub-1',
        targetCategory: 'Books',
        targetFolderId: folderCreate.data.id,
        conflictPolicy: 'keep_both',
      });
      assert.equal(moveRes.status, 200);
      assert.equal(moveRes.data.movedCount, 1);

      const delRes = await jsonReq<{ batchId: string }>(srv.baseUrl, 'POST', '/api/files/bulk-delete', {
        folderIds: [],
        fileIds: [pdfFile.id],
        permanent: false,
      });
      assert.equal(delRes.status, 200);
      const goneRes = await jsonReq(srv.baseUrl, 'GET', `/api/files/${pdfFile.id}/content`);
      assert.equal(goneRes.status, 404);

      const restoreRes = await jsonReq<{ restoredCount: number }>(
        srv.baseUrl,
        'POST',
        `/api/bin/undo-batch/${delRes.data.batchId}`
      );
      assert.equal(restoreRes.status, 200);
      assert.ok(restoreRes.data.restoredCount >= 1);

      // Remove broken missing-bytes row before verifying backup integrity
      await jsonReq(srv.baseUrl, 'POST', '/api/files/bulk-delete', {
        folderIds: [],
        fileIds: [pngFile.id],
        permanent: true,
      });

      const archive = buildCompleteBackupArchive(srv.db, 'full');
      const verified = verifyBackupArchive(archive);
      assert.equal(verified.valid, true, `Backup verification failed: ${verified.errors.join(', ')}`);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('6. App Lock enforces 423 APP_LOCKED on file content, meta, and external-open endpoints', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-file-lock-'));
    const srv = await startTestServer(tmpDir);
    try {
      const up = await uploadMultipartFile(srv.baseUrl, {
        ownerType: 'academic_subject',
        ownerId: 'sub-lock',
        category: 'Notes',
        filename: 'secret.txt',
        mimeType: 'text/plain',
        bytes: Buffer.from('protected notes content', 'utf8'),
      });
      assert.equal(up.status, 201);
      const fileId = (up.data as Array<{ id: string }>)[0].id;

      // Enable App Lock PIN
      const pinRes = await jsonReq<{ appToken?: string }>(srv.baseUrl, 'POST', '/api/security/app/setup', {
        pin: '246813',
        confirmPin: '246813',
      });
      assert.equal(pinRes.status, 201);

      const lockRes = await jsonReq(srv.baseUrl, 'POST', '/api/security/app/lock', {});
      assert.equal(lockRes.status, 200);

      // Without token -> 423 APP_LOCKED
      const lockedContent = await jsonReq<{ error: string }>(srv.baseUrl, 'GET', `/api/files/${fileId}/content`);
      assert.equal(lockedContent.status, 423);
      assert.equal(lockedContent.data.error, 'APP_LOCKED');

      const lockedMeta = await jsonReq<{ error: string }>(srv.baseUrl, 'GET', `/api/files/${fileId}/meta`);
      assert.equal(lockedMeta.status, 423);

      const lockedExt = await jsonReq<{ error: string }>(
        srv.baseUrl,
        'POST',
        `/api/files/${fileId}/authorize-external-open`,
        {}
      );
      assert.equal(lockedExt.status, 423);

      // Unlock with PIN -> 200 OK with header token (never query token)
      const unlockRes = await jsonReq<{ appToken: string }>(srv.baseUrl, 'POST', '/api/security/app/unlock', {
        pin: '246813',
      });
      assert.equal(unlockRes.status, 200);
      assert.ok(unlockRes.data.appToken);

      const unlockedContent = await fetch(`${srv.baseUrl}/api/files/${fileId}/content`, {
        headers: { 'X-Procurator-App-Token': unlockRes.data.appToken },
      });
      assert.equal(unlockedContent.status, 200);
      assert.equal(await unlockedContent.text(), 'protected notes content');
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('7. Electron main & preload security invariants and file IPC channels are intact', () => {
    const mainSrc = fs.readFileSync(path.resolve('electron/main.cjs'), 'utf8');
    const preloadSrc = fs.readFileSync(path.resolve('electron/preload.cjs'), 'utf8');

    assert.ok(mainSrc.includes('contextIsolation: true'), 'Electron must enforce contextIsolation: true');
    assert.ok(mainSrc.includes('sandbox: true'), 'Electron must enforce sandbox: true');
    assert.ok(mainSrc.includes('nodeIntegration: false'), 'Electron must enforce nodeIntegration: false');
    assert.ok(mainSrc.includes("'procurator:open-external-file'"), 'Electron must handle procurator:open-external-file');
    assert.ok(mainSrc.includes("'procurator:save-file-as'"), 'Electron must handle procurator:save-file-as');
    assert.ok(preloadSrc.includes('saveFileAs:'), 'Preload must expose saveFileAs');
    assert.ok(preloadSrc.includes('openExternalFile:'), 'Preload must expose openExternalFile');
    assert.ok(preloadSrc.includes('cleanupExternalFiles:'), 'Preload must expose cleanupExternalFiles');
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
