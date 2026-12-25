import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import {
  buildPasteDebugSummary,
  classifyClipboardPaste,
  dehydrateNoteHtmlImages,
  parseRichPasteHtmlToSlots,
  resolvePasteSlotsInHtml,
  type SlotResolution,
} from '../src/shared/chatgptPasteEngine';
import { sanitizeHtmlSafe } from '../src/shared/domainLogic';
import {
  decodeBase64DataUrlSafely,
  inspectImageBinary,
  NOTE_IMAGE_MAX_BYTES,
  sha256HexBytes,
} from '../src/shared/imageValidation';
import { convertHtmlToExportText, normalizeNoteDocument } from '../src/shared/noteLayout';

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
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

function createRealRgbaPng(width: number, height: number, r: number, g: number, b: number, a = 255): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = a;
    }
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createValidHeaderJpeg(width: number, height: number): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0; // SOF0
  sof0.writeUInt16BE(17, 2); // length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // components
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 1;
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 1;
  const sosAndEoi = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0xff, 0xd9]);
  return Buffer.concat([soi, sof0, sosAndEoi]);
}

async function runTests() {
  const redPng = createRealRgbaPng(12, 8, 220, 40, 40, 255);
  const bluePng = createRealRgbaPng(16, 10, 40, 90, 230, 180);
  const greenJpeg = createValidHeaderJpeg(64, 48);

  // 1. Strict image binary validation & dimension checks
  const redCheck = inspectImageBinary(redPng, 'image/png');
  assert.equal(redCheck.ok, true);
  if (redCheck.ok) {
    assert.equal(redCheck.mimeType, 'image/png');
    assert.equal(redCheck.width, 12);
    assert.equal(redCheck.height, 8);
    assert.equal(redCheck.byteLength, redPng.length);
  }

  const jpgCheck = inspectImageBinary(greenJpeg, 'image/jpeg');
  assert.equal(jpgCheck.ok, true);
  if (jpgCheck.ok) {
    assert.equal(jpgCheck.mimeType, 'image/jpeg');
    assert.equal(jpgCheck.width, 64);
    assert.equal(jpgCheck.height, 48);
  }

  assert.equal(inspectImageBinary(redPng, 'image/jpeg').ok, false, 'MIME mismatch must fail');
  assert.equal(inspectImageBinary(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml').ok, false, 'SVG must be rejected');
  assert.equal(inspectImageBinary(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png').ok, false, 'HTML payload masquerading as PNG must fail');
  assert.equal(inspectImageBinary(redPng.subarray(0, 12), 'image/png').ok, false, 'Truncated PNG must fail');

  const bogusDataUrl = decodeBase64DataUrlSafely('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==');
  assert.equal(bogusDataUrl.ok, false);

  const validDataUrl = `data:image/png;base64,${redPng.toString('base64')}`;
  const decoded = decodeBase64DataUrlSafely(validDataUrl);
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(await sha256HexBytes(decoded.bytes), await sha256HexBytes(redPng));
  }

  // 2. Mixed ChatGPT HTML paste ordering, math, code-block preservation, and out-of-order upload resolution
  const blueDataUrl = `data:image/png;base64,${bluePng.toString('base64')}`;
  const chatGptMixedHtml = [
    '<div>',
    '<h2>Derivation Summary</h2>',
    '<p>Before first image with <strong>bold</strong> and inline math $E = mc^2$.</p>',
    `<img src="${validDataUrl}" alt="Red Square" width="320" />`,
    '<p>Between images: <span class="katex"><span class="katex-mathml"><math><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">\\\\int_0^1 x^2 \\\\, dx = \\\\frac{1}{3}</annotation></semantics></math></span><span class="katex-html">x^2</span></span></p>',
    '<pre><code>&lt;img src="https://example.test/literal-code.png"&gt;</code></pre>',
    `<img src="${blueDataUrl}" alt="Blue Diagram" width="480" />`,
    '<p>After second image.</p>',
    '</div>',
  ].join('');

  const parsedMixed = parseRichPasteHtmlToSlots(chatGptMixedHtml, { detectMath: true });
  assert.equal(parsedMixed.slots.length, 2, 'Exactly 2 image slots (code literal excluded)');
  assert.equal(parsedMixed.slots[0].status, 'ready');
  assert.equal(parsedMixed.slots[1].status, 'ready');
  assert.equal(parsedMixed.slots[0].alt, 'Red Square');
  assert.equal(parsedMixed.slots[1].alt, 'Blue Diagram');
  assert.ok(parsedMixed.validFormulasCount >= 2, 'Both inline $...$ and KaTeX annotation equations rendered');
  assert.ok(
    parsedMixed.htmlWithSlots.includes('&lt;img src="https://example.test/literal-code.png"&gt;') ||
      parsedMixed.htmlWithSlots.includes('&lt;img src=&quot;https://example.test/literal-code.png&quot;&gt;'),
    'Literal code text inside <pre><code> must stay literal and not turn into an image slot'
  );

  // Simulate async out-of-order uploads resolving slot 1 before slot 0: DOM order must remain Red -> Between -> Blue!
  const resolutions: Record<string, SlotResolution> = {
    [parsedMixed.slots[1].slotId]: {
      kind: 'uploaded',
      fileId: 'file-blue-2',
      url: '/api/files/file-blue-2/content',
      naturalWidth: 16,
      naturalHeight: 10,
      displayWidth: 480,
      alt: 'Blue Diagram',
    },
    [parsedMixed.slots[0].slotId]: {
      kind: 'uploaded',
      fileId: 'file-red-1',
      url: '/api/files/file-red-1/content',
      naturalWidth: 12,
      naturalHeight: 8,
      displayWidth: 320,
      alt: 'Red Square',
    },
  };
  const resolvedMixed = resolvePasteSlotsInHtml(parsedMixed.htmlWithSlots, parsedMixed.pasteId, resolutions);
  const idxBefore = resolvedMixed.indexOf('Derivation Summary');
  const idxRed = resolvedMixed.indexOf('data-pr-file-id="file-red-1"');
  const idxBetween = resolvedMixed.indexOf('Between images:');
  const idxBlue = resolvedMixed.indexOf('data-pr-file-id="file-blue-2"');
  const idxAfter = resolvedMixed.indexOf('After second image.');
  assert.ok(idxBefore !== -1 && idxRed !== -1 && idxBetween !== -1 && idxBlue !== -1 && idxAfter !== -1);
  assert.ok(idxBefore < idxRed && idxRed < idxBetween && idxBetween < idxBlue && idxBlue < idxAfter, 'Exact document order must hold');

  // Verify foreign pasteId slots are stripped safely
  const forgedHtml = `${parsedMixed.htmlWithSlots}<span class="pr-paste-img-slot" data-pr-paste-id="forged_id" data-pr-paste-slot="${parsedMixed.slots[0].slotId}"></span>`;
  const cleanForged = resolvePasteSlotsInHtml(forgedHtml, parsedMixed.pasteId, resolutions);
  assert.equal((cleanForged.match(/data-pr-file-id="file-red-1"/g) || []).length, 1, 'Forged foreign pasteId slot must not resolve');

  // 3. Repeated identical image within a single paste keeps both occurrences
  const repeatedHtml = `<p>A</p><img src="${validDataUrl}" alt="First" /><p>B</p><img src="${validDataUrl}" alt="Second" />`;
  const parsedRepeat = parseRichPasteHtmlToSlots(repeatedHtml, { detectMath: true });
  assert.equal(parsedRepeat.slots.length, 2, 'Duplicate data URL images create distinct ordered slots');

  // 4. Chrome fallback PNG + rich HTML deduplication & Ctrl+Shift+V plain text override
  const mockFile = { name: 'clipboard.png', type: 'image/png', size: redPng.length };
  const richPlusFallbackClass = classifyClipboardPaste(
    { types: ['text/html', 'text/plain', 'Files'], html: chatGptMixedHtml, text: 'Derivation Summary', files: [mockFile] },
    'auto'
  );
  assert.equal(richPlusFallbackClass.kind, 'rich_html', 'Rich HTML with images + fallback PNG chooses rich_html');
  if (richPlusFallbackClass.kind === 'rich_html') {
    assert.equal(richPlusFallbackClass.unmatchedFiles.length, 0, 'Must not double-insert fallback PNG');
  }

  const singleImgWrapperClass = classifyClipboardPaste(
    { types: ['text/html', 'Files'], html: '<img src="blob:https://chatgpt.com/abc-123" alt="Image">', text: '', files: [mockFile] },
    'auto'
  );
  assert.equal(singleImgWrapperClass.kind, 'single_image_file', 'Pure Chrome Copy-Image wrapper + 1 PNG uses single_image_file');

  const multiFilesClass = classifyClipboardPaste(
    { types: ['Files'], html: '', text: '', files: [mockFile, { name: 'b.jpg', type: 'image/jpeg', size: greenJpeg.length }] },
    'auto'
  );
  assert.equal(multiFilesClass.kind, 'multi_image_files');
  if (multiFilesClass.kind === 'multi_image_files') {
    assert.equal(multiFilesClass.files.length, 2);
  }

  const plainOverrideClass = classifyClipboardPaste(
    { types: ['text/html', 'text/plain', 'Files'], html: chatGptMixedHtml, text: 'Line 1\nLine 2', files: [mockFile] },
    'preserve'
  );
  assert.equal(plainOverrideClass.kind, 'plain_text', 'Ctrl+Shift+V / preserve mode bypasses HTML and image upload');

  // 5. Broken / blob: / https: / file: / svg / corrupt image sources yield recoverable placeholders without auto-fetching
  const brokenHtml = [
    '<p>Intro</p>',
    '<img src="blob:https://chatgpt.com/expired-1" alt="Expired Blob" />',
    '<img src="https://oaidalleapiprodscus.blob.core.windows.net/secret.png" alt="Remote Signed" />',
    '<img src="file:///C:/Users/secret.png" alt="Local File" />',
    '<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Blocked SVG" />',
    '<img src="data:image/png;base64,not!!valid" alt="Corrupt Data" />',
    '<p>Outro</p>',
  ].join('');
  const parsedBroken = parseRichPasteHtmlToSlots(brokenHtml, { detectMath: true });
  assert.equal(parsedBroken.slots.length, 5);
  assert.ok(parsedBroken.slots.every((s) => s.status !== 'ready'));
  const resolvedBroken = resolvePasteSlotsInHtml(
    parsedBroken.htmlWithSlots,
    parsedBroken.pasteId,
    Object.fromEntries(
      parsedBroken.slots.map((s) => [
        s.slotId,
        {
          kind: 'placeholder',
          slotId: s.slotId,
          alt: s.alt,
          reasonCode: s.errorCode || 'IMAGE_UNAVAILABLE',
          message: s.errorMessage || 'Unavailable',
          retryable: true,
        } satisfies SlotResolution,
      ])
    )
  );
  assert.equal((resolvedBroken.match(/pr-paste-img-placeholder/g) || []).length, 5);
  assert.ok(!resolvedBroken.includes('blob:'));
  assert.ok(!resolvedBroken.includes('file:///'));
  const summary = buildPasteDebugSummary({
    types: ['text/html'],
    htmlLength: brokenHtml.length,
    fileCount: 0,
    slots: parsedBroken.slots,
    importedCount: 0,
  });
  assert.equal(summary.schemeCounts.blob_url, 1);
  assert.equal(summary.schemeCounts.http_url, 1);
  assert.equal(summary.schemeCounts.file_url, 1);
  assert.equal(summary.schemeCounts.data_url, 2);

  // 6. XSS Sanitization & Canvas Normalization Safety
  const xssHtml = [
    '<script>window.pwned=1;</script>',
    '<p onmouseover=alert(1) onclick="evil()">Safe <a href="javascript:alert(2)">BadLink</a></p>',
    '<img src="/api/files/f-ok/content" onerror="alert(3)" srcset="https://evil.test/x.png 2x" />',
    '<img src="data:image/png;base64,' + redPng.toString('base64') + '" />',
    '<iframe src="https://evil.test"></iframe>',
  ].join('');
  const sanitized = sanitizeHtmlSafe(xssHtml);
  assert.ok(!/script/i.test(sanitized));
  assert.ok(!/onmouseover|onclick|onerror/i.test(sanitized));
  assert.ok(!/javascript:/i.test(sanitized));
  assert.ok(!/srcset=/i.test(sanitized));
  assert.ok(!/data:image\/png/i.test(sanitized), 'Raw arbitrary data:image URIs must be blocked by sanitizeHtmlSafe');
  assert.ok(sanitized.includes('/api/files/f-ok/content'), 'Authorized local managed image path preserved');

  const normDoc = normalizeNoteDocument({
    flowHtml: resolvedMixed,
    objects: [
      {
        id: 'tb-1',
        kind: 'textbox',
        placement: 'free',
        x: 40,
        y: 80,
        width: 240,
        height: 120,
        layer: 1,
        locked: false,
        displayMode: 'expanded',
        title: 'Test Box',
        htmlContent: '<p>Hello</p><script>alert(1)</script><img src="data:image/png;base64,AAAA" />',
      },
    ],
  });
  assert.ok(!normDoc.objects[0].htmlContent?.includes('script'));
  assert.ok(!normDoc.objects[0].htmlContent?.includes('data:image'));

  // 7. Dehydration & Clean Export Text/Markdown conversion
  const liveDomSim = [
    '<p>Notes</p>',
    '<img src="blob:http://127.0.0.1:3000/live-uuid" data-pr-file-id="file-red-1" data-pr-natural-w="12" data-pr-natural-h="8" width="320" alt="Red Diagram" class="pr-note-inline-img pr-inline-img-selected" />',
    '<span class="pr-paste-img-slot" data-pr-paste-id="p1" data-pr-paste-slot="s1"></span>',
  ].join('');
  const dehydrated = dehydrateNoteHtmlImages(liveDomSim);
  assert.ok(!dehydrated.includes('blob:'));
  assert.ok(!dehydrated.includes('pr-inline-img-selected'));
  assert.ok(!dehydrated.includes('pr-paste-img-slot'));
  assert.ok(dehydrated.includes('src="/api/files/file-red-1/content"'));

  const mdExport = convertHtmlToExportText(dehydrated, 'md');
  assert.ok(mdExport.includes('![Red Diagram](/api/files/file-red-1/content)'));
  const txtExport = convertHtmlToExportText(dehydrated, 'txt');
  assert.ok(txtExport.includes('[Image: Red Diagram]'));

  // 8. End-to-End Express + SQLite HTTP Integration Test
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-chatgpt-paste-'));
  let server: http.Server | null = null;
  let dbStore: ProcuratorDatabase | null = null;

  try {
    dbStore = new ProcuratorDatabase(tempRoot);
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api', createApiRouter(dbStore));

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const setupRes = await fetch(`${baseUrl}/api/security/app/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '654321', confirmPin: '654321' }),
    });
    assert.ok(setupRes.ok);
    const setupJson = (await setupRes.json()) as { appToken?: string };
    const appToken = setupJson.appToken || '';
    assert.ok(appToken.length > 10);

    const authHeaders = (extra?: Record<string, string>) => ({
      'X-Procurator-App-Token': appToken,
      ...(extra || {}),
    });

    // Create a note
    const createNoteRes = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ title: 'ChatGPT Physics Notes' }),
    });
    assert.equal(createNoteRes.status, 201);
    const note1 = (await createNoteRes.json()) as { id: string; title: string };

    // Upload Red PNG and Blue JPEG cleanly
    const uploadImg = async (noteId: string, filename: string, mime: string, bytes: Buffer) => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), filename);
      return await fetch(`${baseUrl}/api/notes/${noteId}/images`, {
        method: 'POST',
        headers: authHeaders(),
        body: fd,
      });
    };

    const upRed = await uploadImg(note1.id, 'red.png', 'image/png', redPng);
    assert.equal(upRed.status, 201);
    const redMeta = (await upRed.json()) as {
      id: string;
      url: string;
      checksum: string;
      sizeBytes: number;
      naturalWidth?: number;
      naturalHeight?: number;
    };
    assert.equal(redMeta.checksum, crypto.createHash('sha256').update(redPng).digest('hex'));
    assert.equal(redMeta.naturalWidth, 12);
    assert.equal(redMeta.naturalHeight, 8);
    assert.equal(redMeta.sizeBytes, redPng.length);

    const upJpg = await uploadImg(note1.id, 'green.jpg', 'image/jpeg', greenJpeg);
    assert.equal(upJpg.status, 201);
    const jpgMeta = (await upJpg.json()) as { id: string; url: string; naturalWidth?: number; naturalHeight?: number };
    assert.equal(jpgMeta.naturalWidth, 64);
    assert.equal(jpgMeta.naturalHeight, 48);

    // Server upload validation rejections
    const badSvg = await uploadImg(note1.id, 'xss.svg', 'image/svg+xml', Buffer.from('<svg onload="alert(1)"/>'));
    assert.equal(badSvg.status, 400);

    const badMismatch = await uploadImg(note1.id, 'spoof.jpg', 'image/jpeg', redPng);
    assert.equal(badMismatch.status, 400);

    const badTrunc = await uploadImg(note1.id, 'corrupt.png', 'image/png', redPng.subarray(0, 10));
    assert.equal(badTrunc.status, 400);

    // Save note1 with resolved mixed HTML (using real uploaded file IDs)
    const savedFlowHtml = resolvePasteSlotsInHtml(parsedMixed.htmlWithSlots, parsedMixed.pasteId, {
      [parsedMixed.slots[0].slotId]: {
        kind: 'uploaded',
        fileId: redMeta.id,
        url: redMeta.url,
        naturalWidth: 12,
        naturalHeight: 8,
        displayWidth: 320,
        alt: 'Red Square',
      },
      [parsedMixed.slots[1].slotId]: {
        kind: 'uploaded',
        fileId: jpgMeta.id,
        url: jpgMeta.url,
        naturalWidth: 64,
        naturalHeight: 48,
        displayWidth: 480,
        alt: 'Green Diagram',
      },
    });

    const putRes = await fetch(`${baseUrl}/api/notes/${note1.id}`, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        title: note1.title,
        document: {
          version: 1,
          flowHtml: savedFlowHtml,
          objects: [],
        },
      }),
    });
    assert.equal(putRes.status, 200);

    // Reopen offline: fetch notes and verify stored image bytes remain identical bit-for-bit
    const listRes = await fetch(`${baseUrl}/api/notes`, { headers: authHeaders() });
    assert.equal(listRes.status, 200);
    const notesList = (await listRes.json()) as Array<{ id: string; document?: { flowHtml?: string }; content?: string }>;
    const reopened = notesList.find((n) => n.id === note1.id);
    assert.ok(reopened);
    const reopenedHtml = reopened?.document?.flowHtml || '';
    assert.ok(!reopenedHtml.includes('data:image'), 'Reopened note must never store base64 data URLs');
    assert.ok(!reopenedHtml.includes('blob:'), 'Reopened note must never store stale blob URLs');
    assert.ok(reopenedHtml.indexOf(redMeta.url) < reopenedHtml.indexOf(jpgMeta.url), 'Saved HTML preserves exact image order');

    const imgBytesRes = await fetch(`${baseUrl}${redMeta.url}`, { headers: authHeaders() });
    assert.equal(imgBytesRes.status, 200);
    const downloadedBuf = Buffer.from(await imgBytesRes.arrayBuffer());
    assert.equal(Buffer.compare(downloadedBuf, redPng), 0, 'Original image bytes returned without recompression');

    // Export .procurator package and import into independent second note
    const pkgRes = await fetch(`${baseUrl}/api/notes/${note1.id}/export-package`, { headers: authHeaders() });
    assert.equal(pkgRes.status, 200);
    const pkgJson = (await pkgRes.json()) as {
      title: string;
      assets?: Array<{ mimeType: string; base64: string; originalFileId: string }>;
    };
    assert.ok((pkgJson.assets || []).length >= 2, 'Exported .procurator embeds inline note images offline');

    const impRes = await fetch(`${baseUrl}/api/notes/import-package`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(pkgJson),
    });
    assert.equal(impRes.status, 201);
    const importedNote = (await impRes.json()) as { id: string; document?: { flowHtml?: string } };
    assert.notEqual(importedNote.id, note1.id);
    assert.ok(importedNote.document?.flowHtml && !importedNote.document.flowHtml.includes(redMeta.id), 'Imported note gets independent managed image IDs');

    // Reject tampered .procurator containing SVG asset
    const tamperedPkg = {
      ...pkgJson,
      assets: [
        {
          originalFileId: redMeta.id,
          name: 'xss.svg',
          mimeType: 'image/svg+xml',
          base64: Buffer.from('<svg onload="alert(1)"/>').toString('base64'),
        },
      ],
    };
    const tamperedRes = await fetch(`${baseUrl}/api/notes/import-package`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(tamperedPkg),
    });
    assert.equal(tamperedRes.status, 400, 'Tampered .procurator with SVG asset must fail validation');

    // Deleting note1 leaves importedNote's images working intact
    const delRes = await fetch(`${baseUrl}/api/notes/${note1.id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    assert.equal(delRes.status, 200);
    const importedFileIdMatch = (importedNote.document?.flowHtml || '').match(/\/api\/files\/([a-zA-Z0-9._-]+)\/content/);
    assert.ok(importedFileIdMatch?.[1]);
    const checkImportedImg = await fetch(`${baseUrl}/api/files/${importedFileIdMatch[1]}/content`, {
      headers: authHeaders(),
    });
    assert.equal(checkImportedImg.status, 200, 'Independent note image remains intact after deleting source note');

    // Lock fail-closed behavior (423)
    const lockRes = await fetch(`${baseUrl}/api/security/app/lock`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({}),
    });
    assert.equal(lockRes.status, 200);
    const lockedImgGet = await fetch(`${baseUrl}/api/files/${importedFileIdMatch[1]}/content`, {
      headers: authHeaders(),
    });
    assert.equal(lockedImgGet.status, 423, 'App lock must fail-close protected note image content');

    assert.ok(NOTE_IMAGE_MAX_BYTES === 25 * 1024 * 1024);
    console.log('ALL CHATGPT IMAGES & RICH CLIPBOARD PASTE TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    dbStore?.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
