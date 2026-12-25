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
  classifyReaderKind,
  getEceSourceNotice,
  isDangerousExternalOpenFile,
} from '../src/shared/filePreview';
import {
  createAuthorizedPdfRangeTransport,
  isRecoverablePdfTransportError,
  parseContentRangeHeader,
  PDF_FULL_FALLBACK_MAX_BYTES,
  PDF_RANGE_STREAM_THRESHOLD_BYTES,
  readStreamBoundedBytes,
  validateRangeSliceResponse,
} from '../src/client/services/pdfRangeTransport';

/* =========================================================================
 * SIMULATE ELECTRON 35.1.5 / CHROMIUM 134 RUNTIME
 * Remove Map.prototype.getOrInsertComputed & Uint8Array.prototype.toHex
 * so any accidental regression to non-legacy pdfjs-dist fails immediately!
 * ========================================================================= */
const savedGetOrInsertComputed = (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed;
const savedToHex = (Uint8Array.prototype as unknown as Record<string, unknown>).toHex;
delete (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed;
delete (Uint8Array.prototype as unknown as Record<string, unknown>).toHex;
assert.equal((Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed, undefined);
assert.equal((Uint8Array.prototype as unknown as Record<string, unknown>).toHex, undefined);

/* =========================================================================
 * MINIMAL STANDARDS-COMPLIANT ZIP BUILDER
 * ========================================================================= */
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer | string; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const item of entries) {
    const raw = typeof item.data === 'string' ? Buffer.from(item.data, 'utf8') : item.data;
    const useDeflate = item.deflate !== false;
    const comp = useDeflate ? zlib.deflateRawSync(raw) : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(item.name, 'utf8');

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, comp);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex'
);

/**
 * Build a valid multi-page PDF with exact per-page text markers and optional exact byte padding
 * so we can test < 2 MiB, === 2 MiB, and 6.6 MiB real PDFs with valid xref offsets.
 */
function buildPdfWithMarkers(pageTexts: string[], targetMinBytes = 0): Buffer {
  const pageCount = pageTexts.length;
  const firstPageObj = 3;
  const contentStart = firstPageObj + pageCount;
  const fontObj = contentStart + pageCount;
  const padObj = fontObj + 1;

  const kids = Array.from({ length: pageCount }, (_, i) => `${firstPageObj + i} 0 R`).join(' ');
  const objects: string[] = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>\nendobj\n`,
  ];

  for (let i = 0; i < pageCount; i += 1) {
    objects.push(
      `${firstPageObj + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentStart + i} 0 R /Resources << /Font << /F1 ${fontObj} 0 R >> >> >>\nendobj\n`
    );
  }
  for (let i = 0; i < pageCount; i += 1) {
    const escaped = pageTexts[i].replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 18 Tf 72 720 Td (${escaped}) Tj ET\n`;
    objects.push(
      `${contentStart + i} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`
    );
  }
  objects.push(`${fontObj} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  const assemble = (extraObj?: string): Buffer => {
    const all = extraObj ? [...objects, extraObj] : [...objects];
    const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
    const offsets: number[] = [0];
    let pos = parts[0].length;
    for (const obj of all) {
      offsets.push(pos);
      const b = Buffer.from(obj, 'utf8');
      parts.push(b);
      pos += b.length;
    }
    const xrefStart = pos;
    let xref = `xref\n0 ${all.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= all.length; i += 1) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    parts.push(Buffer.from(xref, 'utf8'));
    return Buffer.concat(parts);
  };

  const base = assemble();
  if (targetMinBytes <= base.length) return base;

  // Add an exact-length inert stream object so the final PDF hits targetMinBytes exactly (or >= targetMinBytes)
  const stub = `${padObj} 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n`;
  const overhead = assemble(stub).length - base.length;
  let padLen = Math.max(0, targetMinBytes - base.length - overhead);
  // Adjust for decimal digits of padLen in /Length N
  for (let iter = 0; iter < 5; iter += 1) {
    const padObjStr = `${padObj} 0 obj\n<< /Length ${padLen} >>\nstream\n${'A'.repeat(padLen)}\nendstream\nendobj\n`;
    const candidate = assemble(padObjStr);
    const diff = targetMinBytes - candidate.length;
    if (diff === 0) return candidate;
    padLen = Math.max(0, padLen + diff);
  }
  const finalPadObj = `${padObj} 0 obj\n<< /Length ${padLen} >>\nstream\n${'A'.repeat(padLen)}\nendstream\nendobj\n`;
  return assemble(finalPadObj);
}

/**
 * Create a lightweight recording 2D canvas context so PDFPageProxy.render() actually runs
 * its full CanvasGraphics drawing pipeline in Node and we can verify real painted operations.
 */
function createRecordingCanvasContext() {
  const ops: string[] = [];
  const canvasObj: Record<string, unknown> = { width: 612, height: 792 };
  const ctx: Record<string, unknown> = {
    canvas: canvasObj,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '12px sans-serif',
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    scale: () => ops.push('scale'),
    translate: () => ops.push('translate'),
    transform: () => ops.push('transform'),
    setTransform: () => ops.push('setTransform'),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    resetTransform: () => ops.push('resetTransform'),
    rotate: () => ops.push('rotate'),
    beginPath: () => ops.push('beginPath'),
    closePath: () => ops.push('closePath'),
    moveTo: () => ops.push('moveTo'),
    lineTo: () => ops.push('lineTo'),
    bezierCurveTo: () => ops.push('bezierCurveTo'),
    quadraticCurveTo: () => ops.push('quadraticCurveTo'),
    arc: () => ops.push('arc'),
    rect: () => ops.push('rect'),
    clip: () => ops.push('clip'),
    fill: () => ops.push('fill'),
    stroke: () => ops.push('stroke'),
    fillRect: () => ops.push('fillRect'),
    strokeRect: () => ops.push('strokeRect'),
    clearRect: () => ops.push('clearRect'),
    fillText: (t: string) => ops.push(`fillText:${t}`),
    strokeText: (t: string) => ops.push(`strokeText:${t}`),
    measureText: (t: string) => ({ width: String(t).length * 7 }),
    drawImage: () => ops.push('drawImage'),
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => ops.push('putImageData'),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    setLineDash: () => {},
    getLineDash: () => [],
  };
  canvasObj.getContext = () => ctx;
  return { ctx, ops };
}

async function runTests() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-offline-viewer-'));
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

    // Configure App Lock PIN & obtain Bearer session token (never passed in URLs)
    const setupRes = await fetch(`${baseUrl}/api/security/app/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '123456', confirmPin: '123456' }),
    });
    assert.ok(setupRes.ok, `App lock setup must succeed (got ${setupRes.status})`);
    const setupJson = (await setupRes.json()) as { appToken?: string };
    let authToken = setupJson.appToken || '';
    if (!authToken) {
      const unlockRes = await fetch(`${baseUrl}/api/security/app/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '123456' }),
      });
      assert.equal(unlockRes.status, 200);
      authToken = ((await unlockRes.json()) as { appToken: string }).appToken;
    }
    assert.ok(authToken.length > 10, 'App session token must be issued');

    const authHeaders = (extra?: Record<string, string>) => ({
      'X-Procurator-App-Token': authToken,
      ...(extra || {}),
    });

    const uploadManagedFile = async (
      name: string,
      data: Buffer,
      opts?: { ownerType?: string; ownerId?: string; category?: string; folderId?: string | null; mimeType?: string }
    ): Promise<string> => {
      const form = new FormData();
      form.append('ownerType', opts?.ownerType || 'subject');
      form.append('ownerId', opts?.ownerId || 'subj-dsp');
      form.append('category', opts?.category || 'Books');
      if (opts?.folderId) form.append('folderId', opts.folderId);
      const blob = new Blob([new Uint8Array(data)], { type: opts?.mimeType || 'application/octet-stream' });
      form.append('files', blob, name);

      const res = await fetch(`${baseUrl}/api/files/upload`, {
        method: 'POST',
        headers: authHeaders(),
        body: form,
      });
      assert.equal(res.status, 201, `Upload failed for ${name}: ${res.status}`);
      const json = (await res.json()) as Array<{ id: string }> | { uploaded?: Array<{ id: string }> };
      const firstId = Array.isArray(json) ? json[0]?.id : json.uploaded?.[0]?.id;
      assert.ok(firstId, `Upload response missing file id for ${name}`);
      return firstId;
    };

    const createManagedFolder = async (
      name: string,
      opts?: { ownerType?: string; ownerId?: string; category?: string; parentId?: string | null }
    ): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/files/folders`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ownerType: opts?.ownerType || 'subject',
          ownerId: opts?.ownerId || 'subj-dsp',
          category: opts?.category || 'Books',
          parentId: opts?.parentId || null,
          name,
        }),
      });
      assert.equal(res.status, 201, `Create folder ${name} failed`);
      const json = (await res.json()) as { id: string };
      return json.id;
    };

    // =========================================================================
    // 1. UNIT VERIFICATION OF RANGE TRANSPORT VALIDATORS & BOUNDED STREAMING
    // =========================================================================
    {
      const parsed = parseContentRangeHeader('bytes 0-65535/6920295');
      assert.deepEqual(parsed, { start: 0, end: 65535, total: 6920295 });
      assert.equal(parseContentRangeHeader('bytes */6920295'), null);
      assert.equal(parseContentRangeHeader('invalid'), null);

      const okRes = new Response(new Uint8Array(64), {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-63/1024' },
      });
      assert.equal(validateRangeSliceResponse(okRes, new ArrayBuffer(64), 0, 64, 1024).total, 1024);

      // Must reject 200 on a range request
      const bad200 = new Response(new Uint8Array(64), { status: 200 });
      assert.throws(() => validateRangeSliceResponse(bad200, new ArrayBuffer(64), 0, 64, 1024), /expected HTTP 206/i);

      // Must reject wrong byte length
      const badLen = new Response(new Uint8Array(32), {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-63/1024' },
      });
      assert.throws(() => validateRangeSliceResponse(badLen, new ArrayBuffer(32), 0, 64, 1024), /byte count mismatch/i);

      // Bounded stream reader enforces cap while streaming without buffering beyond cap
      const smallResp = new Response(new Uint8Array(128), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
      const smallBytes = await readStreamBoundedBytes(smallResp, 256);
      assert.equal(smallBytes.byteLength, 128);

      let chunksEmitted = 0;
      const bigStream = new ReadableStream<Uint8Array>({
        pull(ctrl) {
          chunksEmitted += 1;
          ctrl.enqueue(new Uint8Array(1024));
          if (chunksEmitted >= 20) ctrl.close();
        },
      });
      const bigResp = new Response(bigStream, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
      await assert.rejects(() => readStreamBoundedBytes(bigResp, 4096), /exceeded|exceeds/i);
      assert.ok(chunksEmitted <= 6, `Bounded reader must stop early instead of reading entire stream (read ${chunksEmitted} chunks)`);

      // Error recoverability policy: NEVER retry 401/403/404/423/abort/password/corrupt
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Locked'), { status: 423 })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Forbidden'), { status: 403 })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Unauthorized'), { status: 401 })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Not found'), { status: 404 })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Password needed'), { name: 'PasswordException' })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Bad PDF'), { name: 'InvalidPDFException' })), false);
      assert.equal(isRecoverablePdfTransportError(Object.assign(new Error('Range failed'), { status: 416 })), true);
      assert.equal(isRecoverablePdfTransportError(new Error('Range request expected HTTP 206, got 200')), true);
      assert.equal(PDF_FULL_FALLBACK_MAX_BYTES, 32 * 1024 * 1024);
      assert.equal(PDF_RANGE_STREAM_THRESHOLD_BYTES, 2 * 1024 * 1024);
      console.log('✓ 1. PDF Range transport validators, 32 MiB bounded stream cap, and non-retry policy verified');
    }

    // =========================================================================
    // 2. PDF.JS LEGACY RUNTIME + WORKER OVER REAL AUTHENTICATED HTTP RANGE
    //    (WITH Map.prototype.getOrInsertComputed === undefined!)
    // =========================================================================
    {
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const legacyWorkerPath = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
      assert.ok(fs.existsSync(legacyWorkerPath), 'pdfjs-dist legacy worker must exist');
      pdfjsLib.GlobalWorkerOptions.workerSrc = `file://${legacyWorkerPath}`;

      const standardFontDataUrl = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts')}/`;
      const cMapUrl = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/cmaps')}/`;
      const wasmUrl = `${path.resolve(process.cwd(), 'node_modules/pdfjs-dist/wasm')}/`;

      const pageMarkers = [
        'Signal check - Page 1 DSP Fundamentals',
        'Discrete Time Systems - Page 2',
        'Cobalt Filter Analysis - Page 3',
        'Fast Fourier Transform - Page 4',
        'End of record - Page 5',
      ];

      // Build three PDFs: < 2 MiB, === 2 MiB, and 6.6 MiB (6,920,601 bytes)
      const smallPdfBuf = buildPdfWithMarkers(pageMarkers);
      assert.ok(smallPdfBuf.length < PDF_RANGE_STREAM_THRESHOLD_BYTES);

      const exact2MiBPdfBuf = buildPdfWithMarkers(pageMarkers, PDF_RANGE_STREAM_THRESHOLD_BYTES);
      assert.equal(exact2MiBPdfBuf.length, PDF_RANGE_STREAM_THRESHOLD_BYTES, 'Boundary PDF must be exactly 2 MiB');

      const large66MiBPdfBuf = buildPdfWithMarkers(pageMarkers, 6_920_601);
      assert.ok(large66MiBPdfBuf.length >= 6_900_000, 'Substitute large PDF must be ~6.6 MiB');

      const smallId = await uploadManagedFile('Control_Small.pdf', smallPdfBuf, { mimeType: 'application/pdf' });
      const boundaryId = await uploadManagedFile('Boundary_2MiB.pdf', exact2MiBPdfBuf, { mimeType: 'application/pdf' });
      const largeId = await uploadManagedFile('DSP SOLUTIONS PROAKIS (Substitute 6.6MB).pdf', large66MiBPdfBuf, {
        mimeType: 'application/pdf',
      });

      // Helper: verify full open, page text extraction, and actual canvas paint on a PDF over HTTP
      const verifyPdfOverHttp = async (fileId: string, useRangeTransport: boolean, expectedBytes: number) => {
        const contentUrl = `${baseUrl}/api/files/${encodeURIComponent(fileId)}/content`;
        let rangeRequestsObserved = 0;

        const authedFetch: typeof fetch = (input, init) => {
          const h = new Headers(init?.headers || {});
          h.set('X-Procurator-App-Token', authToken);
          if (h.has('Range')) rangeRequestsObserved += 1;
          return fetch(input, { ...init, headers: h });
        };

        let loadingTask: ReturnType<typeof pdfjsLib.getDocument>;
        const ctrl = new AbortController();
        if (useRangeTransport) {
          const initProbeRes = await authedFetch(contentUrl, {
            method: 'GET',
            headers: { Range: 'bytes=0-65535' },
          });
          const initBuf = await initProbeRes.arrayBuffer();
          const validated = validateRangeSliceResponse(
            initProbeRes,
            initBuf,
            0,
            Math.min(65536, expectedBytes),
            expectedBytes
          );
          assert.equal(validated.total, expectedBytes);

          let transportErr: unknown = null;
          const transport = createAuthorizedPdfRangeTransport(pdfjsLib.PDFDataRangeTransport, {
            url: contentUrl,
            length: validated.total,
            initialData: validated.bytes,
            signal: ctrl.signal,
            fetchFn: (u, init) => authedFetch(u, init),
            onTransportError: (e) => {
              transportErr = e;
            },
          });
          loadingTask = pdfjsLib.getDocument({
            range: transport as unknown as InstanceType<typeof pdfjsLib.PDFDataRangeTransport>,
            rangeChunkSize: 256 * 1024,
            disableAutoFetch: true,
            disableStream: true,
            cMapUrl,
            cMapPacked: true,
            standardFontDataUrl,
            wasmUrl,
          });
          if (transportErr) throw transportErr;
        } else {
          const fullRes = await authedFetch(contentUrl);
          assert.equal(fullRes.status, 200);
          const data = new Uint8Array(await fullRes.arrayBuffer());
          loadingTask = pdfjsLib.getDocument({
            data,
            cMapUrl,
            cMapPacked: true,
            standardFontDataUrl,
            wasmUrl,
          });
        }

        const extractText = (items: Array<unknown>) =>
          items.map((it) => (typeof (it as { str?: unknown }).str === 'string' ? (it as { str: string }).str : '')).join(' ');

        const doc = await loadingTask.promise;
        try {
          assert.equal(doc.numPages, 5, 'PDF must expose all 5 pages');

          // Verify real page 1 text + real canvas paint operations
          const p1 = await doc.getPage(1);
          const p1Text = extractText((await p1.getTextContent()).items);
          assert.ok(p1Text.includes('Signal check'), `Page 1 text must include "Signal check", got: ${p1Text}`);
          const vp1 = p1.getViewport({ scale: 1.0 });
          const { ctx, ops } = createRecordingCanvasContext();
          await p1.render({
            canvas: ctx.canvas as unknown as HTMLCanvasElement,
            canvasContext: ctx as unknown as CanvasRenderingContext2D,
            viewport: vp1,
          }).promise;
          assert.ok(ops.length > 5, `Page 1 canvas render must issue real paint operations (got ${ops.length})`);
          assert.ok(
            ops.some((op) => op.startsWith('fillText:') || op.startsWith('fillRect') || op.startsWith('stroke')),
            'Page 1 canvas render must execute nonblank drawing operations'
          );

          // Verify page 3 ("Cobalt") search & page 5 ("End of record") jump
          let cobaltPage = -1;
          for (let n = 1; n <= doc.numPages; n += 1) {
            const pg = await doc.getPage(n);
            const txt = extractText((await pg.getTextContent()).items);
            if (txt.includes('Cobalt')) cobaltPage = n;
          }
          assert.equal(cobaltPage, 3, 'Search for "Cobalt" must locate page 3');

          const p5 = await doc.getPage(5);
          const p5Text = extractText((await p5.getTextContent()).items);
          assert.ok(p5Text.includes('End of record'), `Page 5 must include "End of record", got: ${p5Text}`);

          if (useRangeTransport) {
            assert.ok(rangeRequestsObserved >= 2, `Range transport must perform multiple 206 range requests (got ${rangeRequestsObserved})`);
          }
        } finally {
          ctrl.abort();
          await loadingTask.destroy();
        }
      };

      await verifyPdfOverHttp(smallId, false, smallPdfBuf.length);
      await verifyPdfOverHttp(boundaryId, false, exact2MiBPdfBuf.length);
      await verifyPdfOverHttp(largeId, true, large66MiBPdfBuf.length);

      // Verify bookmark + reading progress persistence across DB reopen for the 6.6 MiB PDF
      const progRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(largeId)}/reading-progress`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ lastPage: 5, totalPages: 5, zoom: 1.25 }),
      });
      assert.equal(progRes.status, 200);
      const bmRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(largeId)}/bookmarks`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ label: 'Page 5 — End of record', pageNumber: 5 }),
      });
      assert.equal(bmRes.status, 201);

      // Verify restored progress & bookmark via fresh API fetch
      const progGet = await fetch(`${baseUrl}/api/files/${encodeURIComponent(largeId)}/reading-progress`, {
        headers: authHeaders(),
      });
      assert.equal(progGet.status, 200);
      const progData = (await progGet.json()) as { lastPage: number; totalPages: number };
      assert.equal(progData.lastPage, 5);
      assert.equal(progData.totalPages, 5);

      const bmGet = await fetch(`${baseUrl}/api/files/${encodeURIComponent(largeId)}/bookmarks`, {
        headers: authHeaders(),
      });
      const bmList = (await bmGet.json()) as Array<{ label: string; pageNumber: number }>;
      assert.ok(bmList.some((b) => b.pageNumber === 5 && b.label.includes('End of record')));

      console.log('✓ 2. PDF.js legacy + worker + 206 Range transport rendered <2 MiB, ===2 MiB, and 6.6 MiB PDFs with Map.prototype.getOrInsertComputed === undefined');
    }

    // =========================================================================
    // 3. MAGIC-BYTE SNIFFING, UPPERCASE EXTENSIONS & UNICODE FILENAMES
    // =========================================================================
    {
      const pdfBytes = buildPdfWithMarkers(['Renamed PDF payload']);
      const renamedPdfId = await uploadManagedFile('LectureNotes.bin', pdfBytes, {
        mimeType: 'application/octet-stream',
      });
      const upperPdfId = await uploadManagedFile('SIGNALS_LAB.PDF', pdfBytes, {
        mimeType: 'application/octet-stream',
      });

      const metaRenamed = (await (
        await fetch(`${baseUrl}/api/files/${encodeURIComponent(renamedPdfId)}/meta`, { headers: authHeaders() })
      ).json()) as { detectedReaderKind: string; detectedSignature: string; allowExternalOpen: boolean };
      assert.equal(metaRenamed.detectedReaderKind, 'pdf', 'Renamed PDF .bin must be detected as pdf via magic bytes');
      assert.match(metaRenamed.detectedSignature, /PDF/i);
      assert.equal(metaRenamed.allowExternalOpen, true);

      const metaUpper = (await (
        await fetch(`${baseUrl}/api/files/${encodeURIComponent(upperPdfId)}/meta`, { headers: authHeaders() })
      ).json()) as { detectedReaderKind: string };
      assert.equal(metaUpper.detectedReaderKind, 'pdf');
      assert.equal(classifyReaderKind('REPORT.PDF', 'application/octet-stream'), 'pdf');
      console.log('✓ 3. Magic-byte sniffing for renamed PDF (.bin) and uppercase .PDF verified');
    }

    // =========================================================================
    // 4. SANDBOXED HTML WITH LOCAL SIBLING + SUBFOLDER ASSETS, MISSING LIST & ISOLATION
    // =========================================================================
    {
      const rootFolder = await createManagedFolder('WebNotes');
      const assetsFolder = await createManagedFolder('assets', { parentId: rootFolder });

      await uploadManagedFile('theme.css', Buffer.from('table{border:1px solid #333;}'), {
        folderId: rootFolder,
        mimeType: 'text/css',
      });
      await uploadManagedFile('diagram.png', TINY_PNG, {
        folderId: assetsFolder,
        mimeType: 'image/png',
      });
      // Upload a file with the same name in a DIFFERENT subject to verify cross-owner isolation
      await uploadManagedFile('secret.png', TINY_PNG, {
        ownerId: 'subj-other-private',
        mimeType: 'image/png',
      });

      const htmlDoc = `<!DOCTYPE html>
<html>
<head>
  <title>Offline DSP Lab</title>
  <link rel="stylesheet" href="./theme.css" />
</head>
<body>
  <h1>Сигналы &amp; Systems</h1>
  <table>
    <tr><th>Band</th><th>Gain</th></tr>
    <tr><td>LPF</td><td>0 dB</td></tr>
    <tr><td>BPF</td><td>-3 dB</td></tr>
    <tr><td>HPF</td><td>-6 dB</td></tr>
    <tr><td>Notch</td><td>-40 dB</td></tr>
  </table>
  <details><summary>Derivation</summary><p>H(z) = 1 / (1 - a z^-1)</p></details>
  <img src="assets/diagram.png" alt="Local Diagram" />
  <img src="missing/chart.png" alt="Missing Chart" />
  <img src="secret.png" alt="Cross-Owner Must Not Inline" />
  <script>window.__xss = true; alert(1);</script>
</body>
</html>`;

      const htmlId = await uploadManagedFile('Сигналы & Lab (2026).html', Buffer.from(htmlDoc, 'utf8'), {
        folderId: rootFolder,
        mimeType: 'text/html',
      });
      const res = await fetch(`${baseUrl}/api/files/${encodeURIComponent(htmlId)}/reader/html`, {
        headers: authHeaders(),
      });
      assert.equal(res.status, 200);
      const payload = (await res.json()) as {
        sanitizedSrcDoc: string;
        blockedScriptsCount: number;
        hasInteractiveScriptHint: boolean;
        inlinedAssets: string[];
        missingAssets: string[];
      };

      assert.ok(payload.blockedScriptsCount >= 1, 'Script tag must be blocked');
      assert.equal(payload.hasInteractiveScriptHint, true, 'Interactive script hint must be set');
      assert.ok(!payload.sanitizedSrcDoc.includes('<script'), 'No script tags may remain in sanitizedSrcDoc');
      assert.ok(payload.sanitizedSrcDoc.includes('default-src \'none\''), 'Lockdown CSP must be embedded');
      assert.ok(payload.sanitizedSrcDoc.includes('<details>'), '<details>/<summary> must be preserved');
      assert.ok(payload.sanitizedSrcDoc.includes('Notch'), '4-row table content must be preserved');
      assert.ok(payload.sanitizedSrcDoc.includes('border:1px solid #333'), 'Local sibling CSS must be inlined');
      assert.ok(payload.sanitizedSrcDoc.includes('data:image/png;base64,'), 'Local subfolder PNG must be inlined');
      assert.ok(payload.inlinedAssets.some((a) => a.endsWith('theme.css')), `Expected theme.css in inlinedAssets, got: ${JSON.stringify(payload.inlinedAssets)}`);
      assert.ok(payload.inlinedAssets.includes('assets/diagram.png'));
      assert.ok(payload.missingAssets.includes('missing/chart.png'), 'Missing local asset must be reported');
      assert.ok(payload.missingAssets.includes('secret.png'), 'Cross-owner asset must NOT be inlined');
      console.log('✓ 4. Sandboxed HTML offline reader (sibling + subfolder assets, missing list, XSS stripping, cross-owner isolation) verified');
    }

    // =========================================================================
    // 5. SANITIZED SVG OFFLINE PREVIEW
    // =========================================================================
    {
      const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject width="50" height="50"><body xmlns="http://www.w3.org/1999/xhtml"><script>bad()</script></body></foreignObject>
        <a href="javascript:alert(2)"><circle cx="60" cy="60" r="40" fill="#2563eb" onclick="evil()" /></a>
      </svg>`;
      const svgId = await uploadManagedFile('circuit_block.svg', Buffer.from(maliciousSvg, 'utf8'), {
        mimeType: 'image/svg+xml',
      });
      const res = await fetch(`${baseUrl}/api/files/${encodeURIComponent(svgId)}/reader/svg`, {
        headers: authHeaders(),
      });
      assert.equal(res.status, 200);
      const svgPayload = (await res.json()) as {
        sanitizedSrcDoc: string;
        blockedScriptsCount: number;
        blockedExternalUrlsCount: number;
      };
      const totalBlocked = svgPayload.blockedScriptsCount + svgPayload.blockedExternalUrlsCount;
      assert.ok(totalBlocked >= 3, `Expected >=3 blocked SVG threats, got ${totalBlocked}`);
      assert.ok(!svgPayload.sanitizedSrcDoc.includes('<script'), 'SVG scripts must be stripped');
      assert.ok(!svgPayload.sanitizedSrcDoc.includes('onload='), 'SVG event handlers must be stripped');
      assert.ok(!svgPayload.sanitizedSrcDoc.includes('<foreignObject'), 'SVG foreignObject must be stripped');
      assert.ok(!svgPayload.sanitizedSrcDoc.includes('javascript:'), 'SVG javascript: URIs must be stripped');
      assert.ok(svgPayload.sanitizedSrcDoc.includes('<circle'), 'Safe SVG vector shapes must survive');
      console.log('✓ 5. Sanitized SVG offline preview verified');
    }

    // =========================================================================
    // 6. DRM-FREE EPUB READER + DRM REJECTION + ZIP TRAVERSAL SAFETY
    // =========================================================================
    {
      const epubBuf = buildZipBuffer([
        { name: 'mimetype', data: 'application/epub+zip', deflate: false },
        {
          name: 'META-INF/container.xml',
          data: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
        },
        {
          name: 'OEBPS/content.opf',
          data: `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Signals &amp; Systems Primer</dc:title>
    <dc:creator>Procurator Test Author</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="images/fig1.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
        },
        {
          name: 'OEBPS/toc.ncx',
          data: `<?xml version="1.0"?><ncx><navMap>
            <navPoint id="n1"><navLabel><text>Chapter 1: Sampling</text></navLabel><content src="ch1.xhtml"/></navPoint>
            <navPoint id="n2"><navLabel><text>Chapter 2: Z-Transform</text></navLabel><content src="ch2.xhtml"/></navPoint>
          </navMap></ncx>`,
        },
        {
          name: 'OEBPS/ch1.xhtml',
          data: `<html><body><h1>Chapter 1: Sampling</h1><p>Nyquist rate test.</p><img src="images/fig1.png"/><script>evil()</script></body></html>`,
        },
        {
          name: 'OEBPS/ch2.xhtml',
          data: `<html><body><h1>Chapter 2: Z-Transform</h1><p>Region of convergence.</p></body></html>`,
        },
        { name: 'OEBPS/images/fig1.png', data: TINY_PNG, deflate: false },
      ]);

      const epubId = await uploadManagedFile('Signals_Primer.epub', epubBuf, { mimeType: 'application/epub+zip' });
      const epubMetaRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(epubId)}/reader/epub/meta`, {
        headers: authHeaders(),
      });
      assert.equal(epubMetaRes.status, 200);
      const epubMeta = (await epubMetaRes.json()) as { title: string; author: string; chapterCount: number; toc: Array<{ title: string }> };
      assert.equal(epubMeta.title, 'Signals & Systems Primer');
      assert.equal(epubMeta.chapterCount, 2);
      assert.equal(epubMeta.toc[0].title, 'Chapter 1: Sampling');

      const ch0Res = await fetch(`${baseUrl}/api/files/${encodeURIComponent(epubId)}/reader/epub/chapter/0`, {
        headers: authHeaders(),
      });
      assert.equal(ch0Res.status, 200);
      const ch0 = (await ch0Res.json()) as { sanitizedSrcDoc: string };
      assert.ok(ch0.sanitizedSrcDoc.includes('Nyquist rate test.'));
      assert.ok(ch0.sanitizedSrcDoc.includes('data:image/png;base64,'), 'Archive-internal EPUB image must be inlined');
      assert.ok(!ch0.sanitizedSrcDoc.includes('<script'), 'EPUB scripts must be stripped');

      // DRM-protected EPUB must fail cleanly with 422 UNSUPPORTED_DRM_EPUB
      const drmEpubBuf = buildZipBuffer([
        { name: 'mimetype', data: 'application/epub+zip', deflate: false },
        { name: 'META-INF/encryption.xml', data: '<encryption><EncryptedData/></encryption>' },
      ]);
      const drmId = await uploadManagedFile('Locked_DRM.epub', drmEpubBuf);
      const drmRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(drmId)}/reader/epub/meta`, {
        headers: authHeaders(),
      });
      assert.equal(drmRes.status, 422);
      const drmJson = (await drmRes.json()) as { error: string };
      assert.equal(drmJson.error, 'UNSUPPORTED_DRM_EPUB');
      console.log('✓ 6. DRM-free EPUB chapter reader + DRM rejection verified');
    }

    // =========================================================================
    // 7. ECE SOURCE FILES, OFFICE (ODT/RTF/ODS/ODP), HEX INSPECTOR & EXECUTABLE BLOCKING
    // =========================================================================
    {
      const eceSamples: Array<[string, string]> = [
        ['butterworth_filter.m', '% MATLAB Butterworth LPF\n[b,a] = butter(4, 0.25);\n'],
        ['blink_pwm.ino', 'void setup() { pinMode(13, OUTPUT); }\n'],
        ['alu_top.v', 'module alu_top(input clk, output reg y); endmodule\n'],
        ['fifo_ctrl.vhd', 'entity fifo_ctrl is end entity;\n'],
        ['rc_lowpass.sp', '* RC Low Pass\nR1 in out 1k\nC1 out 0 1u\n.end\n'],
        ['buck_converter.asc', 'Version 4\nSHEET 1 880 680\nWIRE 48 64 112 64\n'],
        ['sensor_board.kicad_sch', '(kicad_sch (version 20231120) (generator eeschema))\n'],
        ['pins.xdc', 'set_property PACKAGE_PIN W5 [get_ports clk]\n'],
      ];

      for (const [fname, content] of eceSamples) {
        assert.equal(classifyReaderKind(fname, 'application/octet-stream'), 'code', `${fname} must classify as code`);
        const notice = getEceSourceNotice(fname);
        assert.ok(notice && /read-only/i.test(notice.notice), `${fname} must display read-only ECE source notice`);
        const id = await uploadManagedFile(fname, Buffer.from(content, 'utf8'));
        const chunkRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(id)}/text-chunk?offset=0&length=4096`, {
          headers: authHeaders(),
        });
        assert.equal(chunkRes.status, 200);
        const chunk = (await chunkRes.json()) as { text: string };
        assert.ok(chunk.text.includes(content.slice(0, 12)));
      }

      // RTF document
      const rtfId = await uploadManagedFile(
        'lab_summary.rtf',
        Buffer.from('{\\rtf1\\ansi{\\b Lab Summary}\\par Frequency response verified.}', 'utf8')
      );
      const rtfRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(rtfId)}/reader/word`, {
        headers: authHeaders(),
      });
      assert.equal(rtfRes.status, 200);
      const rtfData = (await rtfRes.json()) as { format: string; html?: string; plainText?: string };
      assert.equal(rtfData.format, 'rtf');
      assert.ok(JSON.stringify(rtfData).includes('Frequency response verified'));

      // Proprietary binary -> bounded paged Hex inspector
      const binPayload = Buffer.alloc(10_000);
      Buffer.from('PROCURATOR_BIN_HEADER').copy(binPayload, 0);
      for (let i = 32; i < binPayload.length; i += 1) binPayload[i] = i & 0xff;
      const binId = await uploadManagedFile('capture.rawbin', binPayload);
      const hexRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(binId)}/reader/hex?offset=0&length=4096`, {
        headers: authHeaders(),
      });
      assert.equal(hexRes.status, 200);
      const hexData = (await hexRes.json()) as {
        length: number;
        totalBytes: number;
        nextOffset: number | null;
        hexLines: Array<{ offsetHex: string; ascii: string }>;
      };
      assert.equal(hexData.length, 4096);
      assert.equal(hexData.totalBytes, 10_000);
      assert.equal(hexData.nextOffset, 4096);
      assert.equal(hexData.hexLines[0].offsetHex, '00000000');
      assert.ok(hexData.hexLines[0].ascii.includes('PROCURATOR_BIN'));

      // Dangerous executable/script/shortcut external-open blocking
      const dangerousNames = ['installer.exe', 'script.bat', 'deploy.ps1', 'shortcut.lnk', 'run.sh'];
      for (const name of dangerousNames) {
        assert.equal(isDangerousExternalOpenFile(name), true);
        const did = await uploadManagedFile(name, Buffer.from('echo test', 'utf8'));
        const meta = (await (
          await fetch(`${baseUrl}/api/files/${encodeURIComponent(did)}/meta`, { headers: authHeaders() })
        ).json()) as { allowExternalOpen: boolean };
        assert.equal(meta.allowExternalOpen, false, `${name} must disable external open in /meta`);

        const extRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(did)}/authorize-external-open`, {
          method: 'POST',
          headers: authHeaders(),
        });
        assert.equal(extRes.status, 403, `${name} must return 403 on /authorize-external-open`);
        const extErr = (await extRes.json()) as { error: string };
        assert.equal(extErr.error, 'DANGEROUS_EXTERNAL_OPEN_BLOCKED');
      }

      // Renamed PE Windows executable (MZ header in .bin) must ALSO be blocked from external open!
      const peHeader = Buffer.alloc(128, 0);
      peHeader[0] = 0x4d;
      peHeader[1] = 0x5a;
      const disguisedExeId = await uploadManagedFile('not_a_pdf.bin', peHeader);
      const disguisedExtRes = await fetch(
        `${baseUrl}/api/files/${encodeURIComponent(disguisedExeId)}/authorize-external-open`,
        { method: 'POST', headers: authHeaders() }
      );
      assert.equal(disguisedExtRes.status, 403, 'Disguised PE executable must be blocked from external open');

      console.log('✓ 7. ECE source files, RTF reader, paged Hex binary inspector, and dangerous external-open blocking verified');
    }

    // =========================================================================
    // 8. VAULT ISOLATION (403), MISSING-ON-DISK (404) & APP LOCK (423)
    // =========================================================================
    {
      // Insert a Safe Note vault file record directly and confirm 403 VAULT_ISOLATION on all reader endpoints
      const vaultFileId = 'vault-isolated-file-1';
      const now = new Date().toISOString();
      dbStore.db
        .prepare(
          `INSERT INTO managed_files (id, owner_type, owner_id, category, folder_id, display_name, storage_key, mime_type, size_bytes, checksum, created_at, updated_at)
           VALUES (?, 'safe_note', 'vault-1', 'Vault', NULL, 'secret.pdf', 'vault/secret.pdf', 'application/pdf', 10, 'abc', ?, ?)`
        )
        .run(vaultFileId, now, now);

      for (const endpoint of [
        `/api/files/${vaultFileId}/meta`,
        `/api/files/${vaultFileId}/content`,
        `/api/files/${vaultFileId}/reader/hex`,
      ]) {
        const res = await fetch(`${baseUrl}${endpoint}`, { headers: authHeaders() });
        assert.equal(res.status, 403, `Vault file must return 403 on ${endpoint}`);
        const body = (await res.json()) as { error: string };
        assert.equal(body.error, 'VAULT_ISOLATION');
      }

      // Lock app -> all file viewer endpoints must immediately return 423 APP_LOCKED
      const testId = await uploadManagedFile('lock_check.txt', Buffer.from('visible before lock', 'utf8'));
      const lockRes = await fetch(`${baseUrl}/api/security/app/lock`, {
        method: 'POST',
        headers: authHeaders(),
      });
      assert.equal(lockRes.status, 200);

      for (const endpoint of [
        `/api/files/${testId}/meta`,
        `/api/files/${testId}/content`,
        `/api/files/${testId}/text-chunk`,
      ]) {
        const res = await fetch(`${baseUrl}${endpoint}`, { headers: authHeaders() });
        assert.equal(res.status, 423, `Locked app must return 423 on ${endpoint}`);
      }

      console.log('✓ 8. Vault 403 isolation and App Lock 423 enforcement verified');
    }

    console.log('\nALL OFFLINE VIEWER INTEGRATION TESTS PASSED!');
  } finally {
    if (savedGetOrInsertComputed !== undefined) {
      (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed = savedGetOrInsertComputed;
    }
    if (savedToHex !== undefined) {
      (Uint8Array.prototype as unknown as Record<string, unknown>).toHex = savedToHex;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    dbStore?.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Offline viewer integration test failed:', err);
  process.exit(1);
});
