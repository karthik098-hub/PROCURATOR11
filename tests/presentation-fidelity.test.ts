import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { ProcuratorDatabase } from '../src/server/db';
import {
  clearDocumentReaderCaches,
  getSlideByIndex,
  getSlidesMeta,
  searchPresentationSlides,
} from '../src/server/documentReaderService';
import {
  buildLibreOfficeConvertArgs,
  clearPreviewCache,
  computePresentationCacheKey,
  detectLibreOfficeExecutable,
  evictPreviewCacheIfNeeded,
  getLibreOfficeCandidatePaths,
  getPreviewCacheStats,
  renderPresentationToCachedPdf,
} from '../src/server/presentationRenderService';
import { createApiRouter } from '../src/server/routes';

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

function buildZipBuffer(entries: Array<{ name: string; data: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const item of entries) {
    const raw = typeof item.data === 'string' ? Buffer.from(item.data, 'utf8') : item.data;
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const nameBuf = Buffer.from(item.name, 'utf8');

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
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
    cd.writeUInt16LE(8, 10);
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

async function startTestApp(store: ProcuratorDatabase): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(store));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function buildRichControlSystemsPpsx(): Buffer {
  // 16:9 widescreen 12192000 x 6858000 EMU => 960 x 540 pt
  const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );

  const themeXml = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="EngineeringTheme">
  <a:themeElements>
    <a:clrScheme name="EngScheme">
      <a:dk1><a:srgbClr val="111827"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E3A8A"/></a:dk2>
      <a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
      <a:accent2><a:srgbClr val="DC2626"/></a:accent2>
      <a:accent3><a:srgbClr val="059669"/></a:accent3>
      <a:accent4><a:srgbClr val="D97706"/></a:accent4>
      <a:accent5><a:srgbClr val="7C3AED"/></a:accent5>
      <a:accent6><a:srgbClr val="0891B2"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="EngFonts">
      <a:majorFont><a:latin typeface="Segoe UI"/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`;

  const masterXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="UniversityBanner"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="457200"/></a:xfrm>
          <a:prstGeom prst="rect"/>
          <a:solidFill><a:schemeClr val="dk2"/></a:solidFill>
        </p:spPr>
        <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1100"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Department of Electrical Engineering</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="SlideNum"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="12"/></p:nvPr></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="11000000" y="6400000"/><a:ext cx="900000" cy="300000"/></a:xfrm>
          <a:prstGeom prst="rect"/>
        </p:spPr>
        <p:txBody><a:bodyPr/><a:p><a:fld id="{1}" type="slidenum"><a:t>‹#›</a:t></a:fld></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:txStyles>
    <p:titleStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="2800" b="1"><a:solidFill><a:schemeClr val="dk2"/></a:solidFill></a:defRPr></a:lvl1pPr>
    </p:titleStyle>
    <p:bodyStyle>
      <a:lvl1pPr marL="228600"><a:buChar char="•"/><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr>
    </p:bodyStyle>
  </p:txStyles>
</p:sldMaster>`;

  const masterRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  const layoutXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="titleAndBody">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="TitlePH"/><p:cNvSpPr/><p:nvPr><p:ph type="title" idx="0"/></p:nvPr></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="635000" y="635000"/><a:ext cx="10922000" cy="762000"/></a:xfrm>
          <a:prstGeom prst="rect"/>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="5" name="LogoMark"/><p:cNvSpPr/><p:nvPr><p:ph type="ftr" idx="11"/></p:nvPr></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="635000" y="6400000"/><a:ext cx="5080000" cy="300000"/></a:xfrm>
        </p:spPr>
        <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1000"/><a:t>EE304 Control Systems Lecture 16</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;

  const layoutRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const slide1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
       xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <!-- Inherits Title placeholder position from Slide Layout -->
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="SlideTitle"/><p:cNvSpPr/><p:nvPr><p:ph type="title" idx="0"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:p><a:r><a:t>State Space &amp; Nyquist Stability</a:t></a:r></a:p></p:txBody>
      </p:sp>

      <!-- Block Diagram inside nested grpSp -->
      <p:grpSp>
        <p:nvGrpSpPr><p:cNvPr id="10" name="FeedbackLoop"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
        <p:grpSpPr>
          <a:xfrm>
            <a:off x="635000" y="1651000"/>
            <a:ext cx="6350000" cy="2540000"/>
            <a:chOff x="0" y="0"/>
            <a:chExt cx="6350000" cy="2540000"/>
          </a:xfrm>
        </p:grpSpPr>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="11" name="PlantBlock"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm rot="0"><a:off x="2540000" y="254000"/><a:ext cx="2540000" cy="1270000"/></a:xfrm>
            <a:prstGeom prst="roundRect"/>
            <a:solidFill><a:schemeClr val="accent1"><a:tint val="25000"/></a:schemeClr></a:solidFill>
            <a:ln w="25400"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln>
          </p:spPr>
          <p:txBody>
            <a:bodyPr anchor="ctr"/>
            <a:p><a:pPr algn="ctr"/><a:r><a:t>G(s) = </a:t></a:r>
              <a:m:oMathPara xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">
                <m:oMath>
                  <m:f>
                    <m:num><m:r><m:t>K</m:t></m:r></m:num>
                    <m:den><m:r><m:t>s(s+a)</m:t></m:r></m:den>
                  </m:f>
                </m:oMath>
              </a:m:oMathPara>
            </a:p>
          </p:txBody>
        </p:sp>
        <p:cxnSp>
          <p:nvCxnSpPr><p:cNvPr id="12" name="SignalArrow"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
          <p:spPr>
            <a:xfrm flipH="0" flipV="0"><a:off x="635000" y="889000"/><a:ext cx="1905000" cy="0"/></a:xfrm>
            <a:prstGeom prst="line"/>
            <a:ln w="25400"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill><a:prstDash val="dash"/><a:tailEnd type="triangle"/></a:ln>
          </p:spPr>
        </p:cxnSp>
      </p:grpSp>

      <!-- Custom geometry badge -->
      <p:sp>
        <p:nvSpPr><p:cNvPr id="20" name="CustomPolygon"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm rot="5400000"><a:off x="762000" y="4445000"/><a:ext cx="1270000" cy="1270000"/></a:xfrm>
          <a:custGeom>
            <a:pathLst>
              <a:path w="100" h="100">
                <a:moveTo><a:pt x="0" y="50"/></a:moveTo>
                <a:lnTo><a:pt x="50" y="0"/></a:lnTo>
                <a:lnTo><a:pt x="100" y="50"/></a:lnTo>
                <a:lnTo><a:pt x="50" y="100"/></a:lnTo>
                <a:close/>
              </a:path>
            </a:pathLst>
          </a:custGeom>
          <a:solidFill><a:schemeClr val="accent3"/></a:solidFill>
        </p:spPr>
      </p:sp>

      <!-- Cropped institutional logo image -->
      <p:pic>
        <p:nvPicPr><p:cNvPr id="21" name="UniLogo" descr="Institution Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill>
          <a:blip r:embed="rIdImg1"/>
          <a:srcRect l="10000" t="5000" r="10000" b="5000"/>
        </p:blipFill>
        <p:spPr>
          <a:xfrm><a:off x="10668000" y="635000"/><a:ext cx="1016000" cy="1016000"/></a:xfrm>
        </p:spPr>
      </p:pic>

      <!-- Table with OMML cell + Chart graphicFrame -->
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="22" name="PolesTable"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="7239000" y="1778000"/><a:ext cx="4445000" cy="1524000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
            <a:tbl>
              <a:tblGrid>
                <a:gridCol w="2222500"/><a:gridCol w="2222500"/>
              </a:tblGrid>
              <a:tr h="762000">
                <a:tc><a:txBody><a:p><a:r><a:t>Parameter</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><a:r><a:t>Value</a:t></a:r></a:p></a:txBody></a:tc>
              </a:tr>
              <a:tr h="762000">
                <a:tc><a:txBody><a:p><a:r><a:t>Damping </a:t></a:r><a:r><a:rPr baseline="30000"/><a:t>n</a:t></a:r></a:p></a:txBody></a:tc>
                <a:tc><a:txBody><a:p><m:oMath><m:sSup><m:e><m:r><m:t>e</m:t></m:r></m:e><m:sup><m:r><m:t>-ζωt</m:t></m:r></m:sup></m:sSup></m:oMath></a:p></a:txBody></a:tc>
              </a:tr>
            </a:tbl>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>

      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="23" name="StepResponseChart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="7239000" y="3429000"/><a:ext cx="4445000" cy="2540000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
            <c:chart r:id="rIdChart1"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`;

  const slide1Rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo1.png"/>
  <Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
  <Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`;

  const chartXml = `<?xml version="1.0" encoding="UTF-8"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>Closed-Loop Gain Margin</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:lineChart>
        <c:ser>
          <c:tx><c:v>Magnitude (dB)</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>0.1</c:v></c:pt><c:pt idx="1"><c:v>1.0</c:v></c:pt><c:pt idx="2"><c:v>10</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>20</c:v></c:pt><c:pt idx="1"><c:v>12</c:v></c:pt><c:pt idx="2"><c:v>-6</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
      </c:lineChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;

  const notesXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Explain Routh-Hurwitz stability criterion and Nyquist encirclements of -1+j0.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`;

  const presentationXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`;

  const presRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`;

  return buildZipBuffer([
    { name: 'ppt/presentation.xml', data: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', data: presRels },
    { name: 'ppt/theme/theme1.xml', data: themeXml },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: masterRels },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layoutXml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: layoutRels },
    { name: 'ppt/slides/slide1.xml', data: slide1Xml },
    { name: 'ppt/slides/_rels/slide1.xml.rels', data: slide1Rels },
    { name: 'ppt/media/logo1.png', data: TINY_PNG },
    { name: 'ppt/charts/chart1.xml', data: chartXml },
    { name: 'ppt/notesSlides/notesSlide1.xml', data: notesXml },
  ]);
}

function buildRichOdpDeck(): Buffer {
  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0">
  <office:automatic-styles>
    <style:page-layout style:name="PM1">
      <style:page-layout-properties fo:page-width="28cm" fo:page-height="21cm"/>
    </style:page-layout>
    <style:style style:name="dp1" style:family="drawing-page">
      <style:drawing-page-properties draw:fill="solid" draw:fill-color="#F8FAFC"/>
    </style:style>
  </office:automatic-styles>
  <office:master-styles>
    <style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="dp1"/>
  </office:master-styles>
</office:document-styles>`;

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0">
  <office:body><office:presentation>
    <draw:page draw:name="Slide 1" draw:master-page-name="Default" draw:style-name="dp1">
      <draw:frame svg:x="2cm" svg:y="1.5cm" svg:width="24cm" svg:height="3cm">
        <draw:text-box><text:p>Bode Plot Asymptotes</text:p></draw:text-box>
      </draw:frame>
      <draw:custom-shape svg:x="4cm" svg:y="6cm" svg:width="8cm" svg:height="4cm">
        <text:p>Phase Margin 45 deg</text:p>
      </draw:custom-shape>
      <draw:connector svg:x1="12cm" svg:y1="8cm" svg:x2="18cm" svg:y2="8cm"/>
      <presentation:notes><draw:frame><draw:text-box><text:p>ODP notes check</text:p></draw:text-box></draw:frame></presentation:notes>
    </draw:page>
  </office:presentation></office:body>
</office:document-content>`;

  return buildZipBuffer([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.presentation' },
    { name: 'styles.xml', data: stylesXml },
    { name: 'content.xml', data: contentXml },
  ]);
}

async function runTests(): Promise<void> {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-pres-fidelity-'));
  try {
    // 1. Positioned OOXML Vector, Master/Layout Inheritance, Theme Colors, OMML Math, Connectors, Custom SVG & Chart
    const ppsxPath = path.join(tempRoot, 'Control_Systems_Lecture_16.ppsx');
    fs.writeFileSync(ppsxPath, buildRichControlSystemsPpsx());

    const meta = getSlidesMeta('file-ppsx-1', ppsxPath, 'Control Systems Engineering Lecture 16.ppsx', false);
    assert.equal(meta.format, 'pptx');
    assert.equal(meta.fidelity, 'high');
    assert.equal(meta.slideCount, 1);
    assert.equal(Math.round(meta.slideWidthPt || 0), 960);
    assert.equal(Math.round(meta.slideHeightPt || 0), 540);
    assert.equal(meta.preferredEngine, 'builtin-vector');

    const slide = getSlideByIndex('file-ppsx-1', ppsxPath, 'Control Systems Engineering Lecture 16.ppsx', 0);
    assert.equal(slide.backgroundColor, '#FFFFFF', 'Omitted slide background must preserve white paper surface even when app uses dark theme');
    assert.equal(slide.background?.color, '#FFFFFF');
    assert.ok(slide.layers && slide.layers.length >= 6, 'Positioned vector layers should include master, layout, and nested group nodes');

    // Verify Master & Layout decorative shapes & placeholder position inheritance
    const masterBanner = slide.layers!.find((l) => l.sourceLayer === 'master' && l.paragraphs?.some((p) => p.runs.some((r) => r.text?.includes('Department of Electrical'))));
    assert.ok(masterBanner, 'Master decorative header shape must render');
    assert.equal(masterBanner!.fill?.color?.toUpperCase(), '#1E3A8A', 'Master shape should resolve schemeClr dk2 from theme');

    const titleLayer = slide.layers!.find((l) => l.sourceLayer === 'slide' && l.paragraphs?.some((p) => p.runs.some((r) => r.text?.includes('State Space'))));
    assert.ok(titleLayer, 'Slide title layer must exist');
    assert.equal(Math.round(titleLayer!.xPt), 50, 'Title without explicit spPr must inherit xPt coordinate from layout placeholder');
    assert.equal(Math.round(titleLayer!.yPt), 50, 'Title without explicit spPr must inherit yPt coordinate from layout placeholder');

    // Verify nested grpSp coordinate transform + OMML KaTeX conversion
    const plantBlock = slide.layers!.find((l) => l.paragraphs?.some((p) => p.runs.some((r) => r.text?.includes('G(s)'))));
    assert.ok(plantBlock, 'Plant block inside nested grpSp must exist');
    assert.equal(Math.round(plantBlock!.xPt), 250, 'Nested group x offset should sum group (50pt) + child (200pt)');
    assert.equal(Math.round(plantBlock!.yPt), 150, 'Nested group y offset should sum group (130pt) + child (20pt)');
    const mathRun = plantBlock!.paragraphs![0].runs.find((r) => r.mathLatex);
    assert.ok(mathRun?.mathLatex?.includes('\\frac{K}{s(s+a)}'), `Expected fraction OMML->LaTeX, got: ${mathRun?.mathLatex}`);
    assert.ok(mathRun?.mathHtml?.includes('katex'), 'OMML math run should carry pre-rendered KaTeX HTML');

    // Verify Connector arrowhead & dashed stroke inside nested group
    const connector = slide.layers!.find((l) => l.kind === 'connector');
    assert.ok(connector, 'Signal arrow connector must render');
    assert.equal(Math.round(connector!.xPt), 100);
    assert.equal(connector!.stroke?.dash, 'dash');
    assert.equal(connector!.stroke?.tailEnd, 'triangle');
    assert.equal(connector!.stroke?.color?.toUpperCase(), '#DC2626');

    // Verify Custom SVG path & rotation
    const customShape = slide.layers!.find((l) => Boolean(l.customSvgPath));
    assert.ok(customShape, 'Custom geometry polygon must preserve SVG path');
    assert.equal(customShape!.rotDeg, 90);
    assert.equal(customShape!.fill?.color?.toUpperCase(), '#059669');

    // Verify Cropped embedded image
    const imgLayer = slide.layers!.find((l) => l.kind === 'image');
    assert.ok(imgLayer && imgLayer.assetKey === 'ppt/media/logo1.png');
    assert.ok(imgLayer!.crop && Math.round(imgLayer!.crop.lPct) === 10 && Math.round(imgLayer!.crop.tPct) === 5);

    // Verify Table + superscript + embedded OMML in cell
    const tblLayer = slide.layers!.find((l) => l.kind === 'table' && l.table);
    assert.ok(tblLayer?.table);
    assert.equal(tblLayer!.table!.rows.length, 2);
    const cellMathRun = tblLayer!.table!.rows[1][1].paragraphs[0].runs.find((r) => r.mathLatex);
    assert.ok(cellMathRun?.mathLatex?.includes('^'), 'Table cell OMML superscript must convert to LaTeX');

    // Verify Chart extraction
    const chartLayer = slide.layers!.find((l) => l.kind === 'chart' && l.chart);
    assert.ok(chartLayer?.chart);
    assert.equal(chartLayer!.chart!.chartType, 'line');
    assert.equal(chartLayer!.chart!.title, 'Closed-Loop Gain Margin');
    assert.deepEqual(chartLayer!.chart!.series[0].values, [20, 12, -6]);

    // Verify full-deck Search across slide body, OMML math & notes
    const searchBody = searchPresentationSlides('file-ppsx-1', ppsxPath, 'Lecture 16.ppsx', 'Nyquist');
    assert.ok(searchBody.matches.some((m) => m.source === 'slide'));
    assert.ok(searchBody.matches.some((m) => m.source === 'notes'));

    // 2. Positioned ODP Parsing
    const odpPath = path.join(tempRoot, 'bode.odp');
    fs.writeFileSync(odpPath, buildRichOdpDeck());
    const odpSlide = getSlideByIndex('file-odp-1', odpPath, 'bode.odp', 0);
    assert.ok(Math.abs((odpSlide.slideWidthPt || 0) - (28 / 2.54) * 72) < 2);
    assert.equal(odpSlide.backgroundColor, '#F8FAFC');
    assert.ok(odpSlide.layers!.length >= 3, 'ODP slide should expose positioned frame, custom-shape, and connector layers');
    assert.equal(odpSlide.notes, 'ODP notes check');

    // 3. LibreOffice detection args & Windows/macOS/Linux candidate verification + Fake executable + Derivative Cache LRU & HTTP Range streaming
    assert.ok(getLibreOfficeCandidatePaths('win32').some((p) => p.path.includes('soffice.exe')));
    const args = buildLibreOfficeConvertArgs({
      userProfileDir: '/tmp/lo prof',
      outDir: '/tmp/lo out',
      inputPath: '/tmp/in.ppsx',
    });
    assert.equal(args[0], '--headless');
    assert.ok(args.includes('--convert-to'));
    assert.ok(args.includes('pdf'));

    // Create a harmless mock executable script that writes a valid PDF file to --outdir
    const mockBinDir = path.join(tempRoot, 'mock-lo');
    fs.mkdirSync(mockBinDir, { recursive: true });
    const mockSoffice = path.join(mockBinDir, 'soffice');
    fs.writeFileSync(
      mockSoffice,
      `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('LibreOffice 24.8.0.0 Mock');
  process.exit(0);
}
const outIdx = args.indexOf('--outdir');
const outDir = outIdx >= 0 ? args[outIdx + 1] : process.cwd();
const inputPath = args[args.length - 1];
const base = path.basename(inputPath, path.extname(inputPath));
const pdfBytes = Buffer.from('%PDF-1.4\\n1 0 obj<</Type/Catalog>>endobj\\n%%EOF\\n');
fs.writeFileSync(path.join(outDir, base + '.pdf'), pdfBytes);
process.exit(0);
`,
      { mode: 0o755 }
    );
    fs.chmodSync(mockSoffice, 0o755);

    const prevEnvPath = process.env.PROCURATOR_LIBREOFFICE_PATH;
    process.env.PROCURATOR_LIBREOFFICE_PATH = mockSoffice;

    const det = await detectLibreOfficeExecutable(true);
    assert.equal(det.available, true);
    assert.equal(det.executablePath, mockSoffice);
    assert.ok(det.version?.includes('LibreOffice 24.8'));

    // Server + DB + Migration v27 + HTTP Range streaming + Vault/Lock isolation
    const dbRoot = path.join(tempRoot, 'workspace-data');
    process.env.PROCURATOR_DATA_DIR = dbRoot;
    const store = new ProcuratorDatabase(path.join(dbRoot, 'procurator.sqlite'));
    assert.ok(store.paths.previewCacheDir.endsWith('preview-cache'));

    // Insert managed ppsx file & vault isolated file
    const storageRel = 'academics/lecture16.ppsx';
    const managedDest = path.join(store.paths.filesDir, storageRel);
    fs.mkdirSync(path.dirname(managedDest), { recursive: true });
    fs.copyFileSync(ppsxPath, managedDest);
    const ts = new Date().toISOString();
    store.db
      .prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 'abc', 0, '[]', ?, ?, NULL)`
      )
      .run('pres-1', 'academic_subject', 'sub-ctrl', 'notes', 'Lecture 16.ppsx', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow', fs.statSync(managedDest).size, storageRel, ts, ts);

    const vaultRel = 'vault/secret.pptx';
    const vaultDest = path.join(store.paths.filesDir, vaultRel);
    fs.mkdirSync(path.dirname(vaultDest), { recursive: true });
    fs.copyFileSync(ppsxPath, vaultDest);
    store.db
      .prepare(
        `INSERT INTO managed_files (id, owner_type, owner_id, category, folder_id, display_name, mime_type, size_bytes, storage_key, checksum, favorite, tags_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 'def', 0, '[]', ?, ?, NULL)`
      )
      .run('snote-vault-1', 'safe_notes', 'vault-1', 'attachments', 'Secret.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', fs.statSync(vaultDest).size, vaultRel, ts, ts);

    const { baseUrl, close } = await startTestApp(store);
    try {
      // Capabilities endpoint
      const capRes = await fetch(`${baseUrl}/api/reader/presentation/capabilities`);
      assert.equal(capRes.status, 200);
      const capJson = (await capRes.json()) as { libreOfficeAvailable: boolean };
      assert.equal(capJson.libreOfficeAvailable, true);

      // Meta advertises libreOfficeAvailable = true
      const metaRes = await fetch(`${baseUrl}/api/files/pres-1/reader/slides/meta`);
      assert.equal(metaRes.status, 200);
      const metaJson = (await metaRes.json()) as { preferredEngine: string; libreOfficeAvailable: boolean };
      assert.equal(metaJson.preferredEngine, 'libreoffice-pdf');
      assert.equal(metaJson.libreOfficeAvailable, true);

      // First PDF conversion -> cache miss, writes derivative into previewCacheDir (NOT managed_files)
      const pdfRes1 = await fetch(`${baseUrl}/api/files/pres-1/reader/slides/pdf`);
      assert.equal(pdfRes1.status, 200);
      assert.equal(pdfRes1.headers.get('content-type'), 'application/pdf');
      assert.equal(pdfRes1.headers.get('x-procurator-cache-hit'), '0');
      const pdfBuf = Buffer.from(await pdfRes1.arrayBuffer());
      assert.equal(pdfBuf.subarray(0, 5).toString('latin1'), '%PDF-');

      // Second request -> cache hit + HTTP Range 206 Partial Content
      const pdfRes2 = await fetch(`${baseUrl}/api/files/pres-1/reader/slides/pdf`, {
        headers: { Range: 'bytes=0-15' },
      });
      assert.equal(pdfRes2.status, 206);
      assert.equal(pdfRes2.headers.get('x-procurator-cache-hit'), '1');
      assert.ok(pdfRes2.headers.get('content-range')?.startsWith('bytes 0-15/'));

      // Corrupt cached PDF self-healing check
      const key = computePresentationCacheKey('pres-1', managedDest);
      const cachedPath = path.join(store.paths.previewCacheDir, `${key}.pdf`);
      fs.writeFileSync(cachedPath, 'corrupt-bytes');
      const healed = await renderPresentationToCachedPdf({
        fileId: 'pres-1',
        sourceFilePath: managedDest,
        displayName: 'Lecture 16.ppsx',
        cacheDir: store.paths.previewCacheDir,
      });
      assert.equal(healed.ok, true);
      if (healed.ok) assert.equal(healed.cacheHit, false);

      // Reading progress persistence for presentationViewMode + presentationFitMode
      const saveProg = await fetch(`${baseUrl}/api/files/pres-1/reading-progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lastSlide: 0,
          totalSlides: 1,
          zoom: 1.5,
          presentationViewMode: 'continuous',
          presentationFitMode: 'fit-width',
        }),
      });
      assert.equal(saveProg.status, 200);
      const progJson = (await saveProg.json()) as { presentationViewMode: string; presentationFitMode: string; zoom: number };
      assert.equal(progJson.presentationViewMode, 'continuous');
      assert.equal(progJson.presentationFitMode, 'fit-width');
      assert.equal(progJson.zoom, 1.5);

      // Vault isolation enforcement on all new endpoints
      const vaultMeta = await fetch(`${baseUrl}/api/files/snote-vault-1/reader/slides/meta`);
      assert.equal(vaultMeta.status, 403);
      const vaultPdf = await fetch(`${baseUrl}/api/files/snote-vault-1/reader/slides/pdf`);
      assert.equal(vaultPdf.status, 403);
      const vaultSearch = await fetch(`${baseUrl}/api/files/snote-vault-1/reader/slides/search?q=Nyquist`);
      assert.equal(vaultSearch.status, 403);

      // LRU eviction + Manual clear cache
      const cacheDirStatsBefore = getPreviewCacheStats(store.paths.previewCacheDir);
      assert.ok(cacheDirStatsBefore.entryCount >= 1);
      evictPreviewCacheIfNeeded(store.paths.previewCacheDir, 1, 'non-existent-keep');
      assert.equal(getPreviewCacheStats(store.paths.previewCacheDir).entryCount, 0);

      // Recreate and verify DELETE /api/reader/preview-cache
      await fetch(`${baseUrl}/api/files/pres-1/reader/slides/pdf`);
      assert.ok(getPreviewCacheStats(store.paths.previewCacheDir).entryCount >= 1);
      const clearRes = await fetch(`${baseUrl}/api/reader/preview-cache`, { method: 'DELETE' });
      assert.equal(clearRes.status, 200);
      const clearJson = (await clearRes.json()) as { ok: boolean; cache: { entryCount: number } };
      assert.equal(clearJson.ok, true);
      assert.equal(clearJson.cache.entryCount, 0);
    } finally {
      await close();
      clearPreviewCache(store.paths.previewCacheDir);
      clearDocumentReaderCaches();
      store.close();
      if (prevEnvPath === undefined) delete process.env.PROCURATOR_LIBREOFFICE_PATH;
      else process.env.PROCURATOR_LIBREOFFICE_PATH = prevEnvPath;
      await detectLibreOfficeExecutable(true);
      delete process.env.PROCURATOR_DATA_DIR;
    }

    console.log('ALL PRESENTATION FIDELITY TESTS PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Presentation fidelity test failed:', err);
  process.exit(1);
});
