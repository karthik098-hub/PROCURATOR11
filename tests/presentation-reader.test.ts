import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { ApiHttpError } from '../src/client/api';
import { classifyFileLoadError } from '../src/client/services/authenticatedFiles';
import { ProcuratorDatabase } from '../src/server/db';
import { createApiRouter } from '../src/server/routes';
import { RandomAccessZip } from '../src/server/zipReader';
import { classifyReaderKind } from '../src/shared/filePreview';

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

function buildZipBuffer(
  entries: Array<{ name: string; data: Buffer | string; deflate?: boolean; forceMethod8Empty?: boolean }>
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const item of entries) {
    const raw = typeof item.data === 'string' ? Buffer.from(item.data, 'utf8') : item.data;
    const useDeflate = item.deflate !== false;
    const comp = item.forceMethod8Empty ? Buffer.alloc(0) : useDeflate ? zlib.deflateRawSync(raw) : raw;
    const method = item.forceMethod8Empty || useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(item.name, 'utf8');

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    localParts.push(local, comp);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildOle2Container(streams: Array<{ name: string; data: Buffer }>): Buffer {
  const SECTOR_SIZE = 512;
  const ENDOFCHAIN = 0xfffffffe;
  const FREESECT = 0xffffffff;
  const FATSECT = 0xfffffffd;

  // Layout:
  // Sector 0: FAT sector
  // Sector 1: Directory sector (up to 4 entries of 128 bytes)
  // Sectors 2..N: Stream payloads (each padded to >= 4096 bytes or stored directly in FAT for simplicity)
  const dirEntries = [{ name: 'Root Entry', type: 5, startSect: ENDOFCHAIN, size: 0 }];
  const payloadSectors: Buffer[] = [];
  const fatNext: number[] = [FATSECT, ENDOFCHAIN]; // sector 0 = FAT, sector 1 = Directory (1 sector)

  for (const s of streams) {
    const startSect = 2 + payloadSectors.length;
    // Pad each stream allocation cleanly in FAT sectors (set ulMiniSectorCutoff = 0 so all streams use regular FAT)
    const numSects = Math.max(1, Math.ceil(s.data.length / SECTOR_SIZE));
    for (let i = 0; i < numSects; i += 1) {
      const sec = Buffer.alloc(SECTOR_SIZE);
      s.data.copy(sec, 0, i * SECTOR_SIZE, Math.min(s.data.length, (i + 1) * SECTOR_SIZE));
      payloadSectors.push(sec);
      fatNext.push(i + 1 < numSects ? startSect + i + 1 : ENDOFCHAIN);
    }
    dirEntries.push({
      name: s.name,
      type: 2,
      startSect: s.data.length > 0 ? startSect : ENDOFCHAIN,
      size: s.data.length,
    });
  }

  const header = Buffer.alloc(SECTOR_SIZE);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 0x18); // minor version
  header.writeUInt16LE(0x0003, 0x1a); // major version 3 (512-byte sectors)
  header.writeUInt16LE(0xfffe, 0x1c); // little-endian
  header.writeUInt16LE(9, 0x1e); // uSectorShift = 9 (512)
  header.writeUInt16LE(6, 0x20); // uMiniSectorShift = 6 (64)
  header.writeUInt32LE(1, 0x2c); // csectFat = 1
  header.writeUInt32LE(1, 0x30); // sectDirStart = 1
  header.writeUInt32LE(0, 0x38); // ulMiniSectorCutoff = 0 -> read every stream directly via FAT
  header.writeUInt32LE(ENDOFCHAIN, 0x3c);
  header.writeUInt32LE(0, 0x40);
  header.writeUInt32LE(ENDOFCHAIN, 0x44);
  header.writeUInt32LE(0, 0x48);
  for (let i = 0; i < 109; i += 1) {
    header.writeUInt32LE(i === 0 ? 0 : FREESECT, 0x4c + i * 4);
  }

  const fatSector = Buffer.alloc(SECTOR_SIZE, 0xff);
  for (let i = 0; i < Math.min(128, fatNext.length); i += 1) {
    fatSector.writeUInt32LE(fatNext[i] >>> 0, i * 4);
  }

  const dirSector = Buffer.alloc(SECTOR_SIZE);
  for (let idx = 0; idx < Math.min(4, dirEntries.length); idx += 1) {
    const e = dirEntries[idx];
    const off = idx * 128;
    const nameBuf = Buffer.from(`${e.name}\0`, 'utf16le');
    nameBuf.copy(dirSector, off, 0, Math.min(64, nameBuf.length));
    dirSector.writeUInt16LE(Math.min(64, nameBuf.length), off + 0x40);
    dirSector[off + 0x42] = e.type;
    dirSector.writeUInt32LE(e.startSect >>> 0, off + 0x74);
    dirSector.writeUInt32LE(e.size >>> 0, off + 0x78);
  }

  return Buffer.concat([header, fatSector, dirSector, ...payloadSectors]);
}

function makePptRecord(recVer: number, recInst: number, recType: number, payload: Buffer): Buffer {
  const hdr = Buffer.alloc(8);
  hdr.writeUInt16LE(((recInst & 0x0fff) << 4) | (recVer & 0x0f), 0);
  hdr.writeUInt16LE(recType, 2);
  hdr.writeUInt32LE(payload.length, 4);
  return Buffer.concat([hdr, payload]);
}

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex'
);

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-ppt-fix-'));
  const store = new ProcuratorDatabase(tmpRoot);
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api', createApiRouter(store));

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  let passed = 0;
  let failed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
      passed += 1;
      console.log(`  PASS  ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`  FAIL  ${name}`);
      console.error(err);
    }
  };

  const uploadBuffer = async (displayName: string, buf: Buffer, mimeType = 'application/octet-stream') => {
    const initRes = await fetch(`${baseUrl}/api/files/upload/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerType: 'resource',
        ownerId: 'ppt-test',
        category: 'Slides',
        displayName,
        mimeType,
        totalBytes: buf.length,
      }),
    });
    assert.equal(initRes.status, 201);
    const { sessionId } = (await initRes.json()) as { sessionId: string };

    if (buf.length > 0) {
      const chunkRes = await fetch(`${baseUrl}/api/files/upload/${sessionId}/chunk?offset=0`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(buf),
      });
      assert.equal(chunkRes.status, 200);
    }

    const doneRes = await fetch(`${baseUrl}/api/files/upload/${sessionId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conflictPolicy: 'keep_both' }),
    });
    assert.equal(doneRes.status, 201);
    return (await doneRes.json()) as { id: string; displayName: string };
  };

  console.log('\n=== Presentation & File Opener Corruption Fix Verification ===');

  try {
    await test('PPTX/PPSX/POTX/PPT/ODP extensions classify cleanly as presentation', () => {
      for (const name of ['a.pptx', 'b.ppt', 'c.pptm', 'd.ppsx', 'e.potx', 'f.pps', 'g.pot', 'h.odp']) {
        assert.equal(classifyReaderKind(name, ''), 'presentation', `Expected presentation for ${name}`);
      }
    });

    await test('OOXML PPTX with custom prefixes, URL-encoded image targets, high-compression XML, and empty Deflate entry loads cleanly', async () => {
      const bigRepeatingXml = `<!-- ${'A'.repeat(2_000_000)} -->`;
      const slide1 = `<ns1:sld xmlns:ns1="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:nsr="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <ns1:cSld>
          <ns1:spTree>
            <ns1:sp><ns1:nvSpPr><ns1:nvPr><ns1:ph type="title"/></ns1:nvPr></ns1:nvSpPr><ns1:txBody><a:p><a:t>Signals &amp; Systems</a:t></a:p></ns1:txBody></ns1:sp>
            <ns1:sp><ns1:txBody><a:p><a:t>Fourier Series Review</a:t></a:p></ns1:txBody></ns1:sp>
            <ns1:pic><ns1:nvPicPr><ns1:cNvPr id="3" name="Plot" descr="Spectrum Diagram"/></ns1:nvPicPr><ns1:blipFill><a:blip nsr:embed="rIdImg"/></ns1:blipFill></ns1:pic>
          </ns1:spTree>
        </ns1:cSld>
      </ns1:sld>`;

      const pptxBuf = buildZipBuffer([
        {
          name: '_rels/.rels',
          data: `<Relationships><Relationship Id="rIdPres" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="deck/pres.xml"/></Relationships>`,
        },
        {
          name: 'deck/pres.xml',
          data: `<presentation><sldIdLst><sldId id="256" r:id="rIdS1"/></sldIdLst><sldSz cx="9144000" cy="6858000"/></presentation>`,
        },
        {
          name: 'deck/_rels/pres.xml.rels',
          data: `<Relationships><Relationship Id="rIdS1" Target="slides/slide1.xml"/></Relationships>`,
        },
        { name: 'deck/slides/slide1.xml', data: slide1 },
        {
          name: 'deck/slides/_rels/slide1.xml.rels',
          data: `<Relationships><Relationship Id="rIdImg" Target="../../ppt/media/diagram%201.png"/></Relationships>`,
        },
        { name: 'ppt/media/diagram 1.png', data: TINY_PNG, deflate: false },
        { name: 'ppt/theme/theme1.xml', data: `<a:theme>${bigRepeatingXml}</a:theme>` },
        { name: 'ppt/empty_stub.xml', data: Buffer.alloc(0), forceMethod8Empty: true },
      ]);

      // Verify RandomAccessZip reads both empty method-8 entry and high-ratio theme XML (<4MB threshold)
      const tmpZip = path.join(tmpRoot, 'custom.pptx');
      fs.writeFileSync(tmpZip, pptxBuf);
      const parsedZip = RandomAccessZip.open(tmpZip);
      assert.equal(parsedZip.readEntryBuffer('ppt/empty_stub.xml').length, 0);
      assert.ok(parsedZip.readEntryText('ppt/theme/theme1.xml').includes('AAAA'));

      const uploaded = await uploadBuffer('custom_deck.ppsx', pptxBuf);
      const metaRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/meta`);
      assert.equal(metaRes.status, 200);
      const meta = (await metaRes.json()) as any;
      assert.equal(meta.slideCount, 1);

      const slideRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/0`);
      const slideBody = (await slideRes.json()) as any;
      assert.equal(slideRes.status, 200, `Unexpected status ${slideRes.status}: ${JSON.stringify(slideBody)}`);
      const slide = slideBody;
      assert.equal(slide.title, 'Signals & Systems');
      assert.ok(slide.elements.some((e: any) => e.type === 'image' && e.assetKey === 'ppt/media/diagram 1.png'));
    });

    await test('Legacy binary .ppt (OLE2 PowerPoint Document with TextBytesAtom 8-bit + TextCharsAtom UTF-16LE + Notes) parses cleanly', async () => {
      const slide1Rec = Buffer.concat([
        makePptRecord(0, 0, 0x03f3, Buffer.alloc(20)),
        makePptRecord(0, 0, 0x0fa8, Buffer.from('Lecture 01: Digital Logic\rBoolean algebra basics', 'latin1')),
      ]);
      const slide2Rec = Buffer.concat([
        makePptRecord(0, 0, 0x03f3, Buffer.alloc(20)),
        makePptRecord(0, 0, 0x0fa0, Buffer.from('Karnaugh Maps\rMinimizing SOP expressions', 'utf16le')),
      ]);
      const notesRec = Buffer.concat([
        makePptRecord(0, 0, 0x03f3, Buffer.alloc(20)),
        makePptRecord(0, 0, 0x0fa8, Buffer.from('Discuss De Morgan laws in class.', 'latin1')),
      ]);
      const docStream = Buffer.concat([
        makePptRecord(0x0f, 0, 0x03e8, Buffer.concat([
          makePptRecord(0x0f, 0, 0x0ff0, Buffer.concat([slide1Rec, slide2Rec])),
          makePptRecord(0x0f, 2, 0x0ff0, notesRec),
        ])),
      ]);
      const pptBuf = buildOle2Container([
        { name: 'Current User', data: Buffer.from('Student') },
        { name: 'PowerPoint Document', data: docStream },
      ]);

      const uploaded = await uploadBuffer('digital_logic.ppt', pptBuf);
      const metaRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/meta`);
      assert.equal(metaRes.status, 200);
      const meta = (await metaRes.json()) as any;
      assert.equal(meta.format, 'ppt');
      assert.equal(meta.slideCount, 2);
      assert.equal(meta.slides[0].title, 'Lecture 01: Digital Logic');
      assert.equal(meta.slides[1].title, 'Karnaugh Maps');

      const s0 = (await (await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/0`)).json()) as any;
      assert.equal(s0.notes, 'Discuss De Morgan laws in class.');
    });

    await test('Valid image-only legacy .ppt with zero text runs displays informative slide instead of throwing corrupted error', async () => {
      const pptBuf = buildOle2Container([
        { name: 'Current User', data: Buffer.from('User') },
        { name: 'PowerPoint Document', data: makePptRecord(0x0f, 0, 0x03e8, Buffer.alloc(0)) },
        { name: 'Pictures', data: TINY_PNG },
      ]);
      const uploaded = await uploadBuffer('diagrams_only.ppt', pptBuf);
      const metaRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/meta`);
      assert.equal(metaRes.status, 200);
      const meta = (await metaRes.json()) as any;
      assert.equal(meta.slideCount, 1);
      const s0 = (await (await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/0`)).json()) as any;
      assert.ok(s0.elements.some((e: any) => String(e.text || '').includes('embedded images')));
    });

    await test('Mismatched extensions (.pptx saved as .ppt, and legacy OLE2 .ppt saved as .pptx) open cleanly', async () => {
      const ooXmlBuf = buildZipBuffer([
        {
          name: 'ppt/presentation.xml',
          data: `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
        },
        {
          name: 'ppt/_rels/presentation.xml.rels',
          data: `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>`,
        },
        {
          name: 'ppt/slides/slide1.xml',
          data: `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:t>OOXML Inside Dot PPT</a:t></a:p></ns1></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`.replace('</ns1>', ''),
        },
      ]);
      const pptxAsPpt = await uploadBuffer('renamed_deck.ppt', ooXmlBuf);
      const r1 = await fetch(`${baseUrl}/api/files/${pptxAsPpt.id}/reader/slides/meta`);
      assert.equal(r1.status, 200);
      assert.equal(((await r1.json()) as any).format, 'pptx');

      const oleSlide = makePptRecord(
        0x0f,
        0,
        0x03e8,
        makePptRecord(
          0x0f,
          0,
          0x0ff0,
          Buffer.concat([
            makePptRecord(0, 0, 0x03f3, Buffer.alloc(20)),
            makePptRecord(0, 0, 0x0fa8, Buffer.from('Legacy Binary Inside Dot PPTX', 'latin1')),
          ])
        )
      );
      const legacyBuf = buildOle2Container([
        { name: 'Current User', data: Buffer.from('User') },
        { name: 'PowerPoint Document', data: oleSlide },
      ]);
      const pptAsPptx = await uploadBuffer('legacy_renamed.pptx', legacyBuf);
      const r2 = await fetch(`${baseUrl}/api/files/${pptAsPptx.id}/reader/slides/meta`);
      assert.equal(r2.status, 200);
      assert.equal(((await r2.json()) as any).format, 'ppt');
    });

    await test('Password-protected/encrypted PPTX (OLE2 EncryptedPackage) is classified as invalid_password, NOT corrupted', async () => {
      const encryptedBuf = buildOle2Container([
        { name: 'EncryptionInfo', data: Buffer.from([0x04, 0x00, 0x04, 0x00]) },
        { name: 'EncryptedPackage', data: Buffer.from('ENCRYPTED_BYTES_PAYLOAD') },
      ]);
      const uploaded = await uploadBuffer('secret_slides.pptx', encryptedBuf);
      const res = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/meta`);
      assert.equal(res.status, 422);
      const payload = (await res.json()) as { error: string; message: string };
      assert.equal(payload.error, 'ENCRYPTED_DOCUMENT');

      const classified = classifyFileLoadError(new ApiHttpError(res.status, payload.message, payload.error));
      assert.equal(classified.kind, 'invalid_password');
    });

    await test('HTML page saved with .ppt extension is sniffed as html so viewer avoids false corruption', async () => {
      const htmlBuf = Buffer.from('<!DOCTYPE html><html><head><title>Portal</title></head><body><h1>Notes</h1></body></html>', 'utf8');
      const uploaded = await uploadBuffer('downloaded_page.ppt', htmlBuf);
      const metaRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/meta`);
      assert.equal(metaRes.status, 200);
      const meta = (await metaRes.json()) as { detectedReaderKind: string };
      assert.equal(meta.detectedReaderKind, 'html');

      const slidesRes = await fetch(`${baseUrl}/api/files/${uploaded.id}/reader/slides/meta`);
      assert.equal(slidesRes.status, 422);
      const errJson = (await slidesRes.json()) as { error: string; message: string };
      assert.equal(errJson.error, 'UNSUPPORTED_FORMAT');
      assert.equal(
        classifyFileLoadError(new ApiHttpError(slidesRes.status, errJson.message, errJson.error)).kind,
        'unsupported'
      );
    });
  } finally {
    server.close();
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`\n=== Presentation Fix Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
