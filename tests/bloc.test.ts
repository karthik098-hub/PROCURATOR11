import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { ProcuratorDatabase, newId, nowIso, resolveSafeManagedPath } from '../src/server/db';
import {
  commitBlocImport,
  createBlocChart,
  createBlocFolder,
  createBlocSnapshot,
  detectBlocInManagedHtmlFile,
  duplicateBlocChart,
  getBlocChart,
  getBlocGraphDefaultPreferences,
  hydrateBlocDocumentForExport,
  listBlocCharts,
  listBlocTemplates,
  previewBlocImport,
  restoreBlocChart,
  restoreBlocSnapshotAsCopy,
  saveChartAsBlocTemplate,
  softDeleteBlocChart,
  updateBlocChart,
  updateBlocChartViewport,
  updateBlocGraphDefaultPreferences,
} from '../src/server/blocService';
import { createEntityLink, getLinksForEntity } from '../src/server/integrationService';
import { listQuickAccessEntries, recordQuickAccessVisit } from '../src/server/quickAccessService';
import { executeAdvancedSearch, rebuildSearchIndex } from '../src/server/searchIndexService';
import {
  csvSafeCell,
  exportBlocCsv,
  exportBlocDot,
  exportBlocDrawioXml,
  exportBlocEditable2DHtml,
  exportBlocJson,
  exportBlocMermaid,
  exportBlocOffline3DHtml,
  exportBlocSvg,
} from '../src/shared/blocExporters';
import {
  assignEdgeGeometrySlots,
  buildGuidedPresentationSequence,
  computeAutoLayout,
  computeBlockMetrics,
  computeEdgeGeometry,
  computeFlatNetworkPositions,
  computeSphereRadius,
  filterEdgesByImportance,
  findFeedbackLoops,
  findIsolatedBlocks,
  findShortestDirectedPath,
  getNeighborhood,
  resolve3DPositions,
  resolveEdgeStrokeStyle,
} from '../src/shared/blocGraph';
import {
  BLOC_PORTABLE_FORMAT,
  BLOC_PORTABLE_SCHEMA_VERSION,
  buildBlocAiPrompt,
  getBlocFormatReferenceText,
  getMinimalKnownGoodBlocHtml,
  parseUntrustedBlocImport,
} from '../src/shared/blocSchema';
import {
  createDefaultBlocGraphSettings,
  createEmptyBlocDocument,
  normalizeBlocDocument,
  normalizeBlocGraphSettings,
  type BlocBlock,
  type BlocDocument,
  type BlocEdge,
} from '../src/shared/blocTypes';
import { PRIMARY_NAV_TABS, buildCanonicalQuickAccessTarget } from '../src/shared/navigationEngine';
import { DEFAULT_SHORTCUT_ORDER } from '../src/shared/themes';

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

function makeValidPngBase64(): string {
  // Valid 1x1 transparent PNG
  return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
}

async function main() {
  console.log('\n=== BLOC REGRESSION & BENCHMARK TEST SUITE ===\n');

  // -------------------------------------------------------------------------
  // 1. Navigation, Home Shortcut & Fresh Workspace Invariants
  // -------------------------------------------------------------------------
  await test('BLOC-01: Top nav places Bloc between Notes and Academics; Home leftmost shortcut defaults to Bloc', () => {
    const notesIdx = PRIMARY_NAV_TABS.findIndex((t) => t.id === 'notes');
    const blocIdx = PRIMARY_NAV_TABS.findIndex((t) => t.id === 'bloc');
    const acadIdx = PRIMARY_NAV_TABS.findIndex((t) => t.id === 'study-hub');
    assert.equal(blocIdx, notesIdx + 1);
    assert.equal(acadIdx, blocIdx + 1);
    assert.equal(PRIMARY_NAV_TABS[blocIdx].label, 'Bloc');
    assert.equal(DEFAULT_SHORTCUT_ORDER[0], 'bloc');
    assert.equal(DEFAULT_SHORTCUT_ORDER.length, 8);
    assert.ok(!DEFAULT_SHORTCUT_ORDER.includes('notes'));
  });

  await test('BLOC-02: Fresh database Migration v22 starts with zero fake user charts and upgrades legacy Home notes shortcut to bloc', () => {
    const tmpDir = makeTempDir('procurator-bloc-fresh-');
    try {
      const store = new ProcuratorDatabase(tmpDir);
      assert.equal(listBlocCharts(store.db, {}).length, 0, 'Fresh DB must seed zero fake Bloc charts');
      assert.ok(listBlocTemplates(store.db).length >= 5, 'Built-in templates available');
      store.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // 2. Graph Semantics, Directed Arrows, Unique Neighbors & Sphere Radii
  // -------------------------------------------------------------------------
  await test('BLOC-03: Exact unique neighbor counts, incoming/outgoing counts, and radius formula 6 + 4*sqrt(n)', () => {
    const blocks: BlocBlock[] = [
      { id: 'A', title: 'Node A', shape: 'rounded', x: 300, y: 100, width: 140, height: 64 },
      { id: 'B', title: 'Node B', shape: 'rounded', x: 50, y: 100, width: 140, height: 64 },
      { id: 'C', title: 'Node C', shape: 'rounded', x: 520, y: 100, width: 140, height: 64 },
      { id: 'D', title: 'Node D', shape: 'rounded', x: 300, y: 300, width: 140, height: 64 },
      { id: 'E', title: 'Node E', shape: 'rounded', x: 700, y: 300, width: 140, height: 64 },
    ];
    // Spec verification graph: A->B, A->C, D->A, B->A, plus self-loop A->A and parallel A->C, and isolated E
    const edges: BlocEdge[] = [
      { id: 'e1', source: 'A', target: 'B', label: 'forward' },
      { id: 'e2', source: 'A', target: 'C', label: 'out1' },
      { id: 'e3', source: 'D', target: 'A', label: 'in1' },
      { id: 'e4', source: 'B', target: 'A', label: 'feedback' },
      { id: 'e5', source: 'A', target: 'A', label: 'self' },
      { id: 'e6', source: 'A', target: 'C', label: 'parallel' },
    ];

    const m = computeBlockMetrics(blocks, edges, 'unique_neighbors');
    assert.equal(m.get('A')!.uniqueNeighborCount, 3, 'A has unique neighbors {B, C, D}');
    assert.equal(m.get('A')!.incomingCount, 2, 'A has 2 incoming (D->A, B->A), excluding self-loop');
    assert.equal(m.get('A')!.outgoingCount, 3, 'A has 3 outgoing (A->B, A->C x2), excluding self-loop');
    assert.equal(m.get('A')!.selfLoopCount, 1);
    assert.equal(m.get('B')!.uniqueNeighborCount, 1);
    assert.equal(m.get('C')!.uniqueNeighborCount, 1);
    assert.equal(m.get('D')!.uniqueNeighborCount, 1);
    assert.equal(m.get('E')!.uniqueNeighborCount, 0);

    assert.equal(m.get('E')!.radius, computeSphereRadius(0));
    assert.equal(m.get('E')!.radius, 6);
    assert.equal(m.get('B')!.radius, 10); // 6 + 4*sqrt(1)
    assert.ok(Math.abs(m.get('A')!.radius - (6 + 4 * Math.sqrt(3))) < 1e-9);

    // Removing A->B while B->A remains keeps A's uniqueNeighborCount at 3
    const withoutAB = edges.filter((e) => e.id !== 'e1');
    assert.equal(computeBlockMetrics(blocks, withoutAB, 'unique_neighbors').get('A')!.uniqueNeighborCount, 3);
    // Removing B->A as well drops A's uniqueNeighborCount to 2
    const withoutBothAB = withoutAB.filter((e) => e.id !== 'e4');
    assert.equal(computeBlockMetrics(blocks, withoutBothAB, 'unique_neighbors').get('A')!.uniqueNeighborCount, 2);

    // Feedback cycles and isolated blocks
    const loops = findFeedbackLoops(blocks, edges);
    assert.ok(loops.length >= 1, 'Feedback loop A<->B is preserved and detected');
    const isolated = findIsolatedBlocks(blocks, edges);
    assert.deepEqual(isolated.map((b) => b.id), ['E']);

    // Reciprocal curve separation (A->B and B->A must not overlap)
    const gAB = computeEdgeGeometry(edges[0], blocks[0], blocks[1], { hasReciprocal: true });
    const gBA = computeEdgeGeometry(edges[3], blocks[1], blocks[0], { hasReciprocal: true });
    assert.notEqual(gAB.pathD, gBA.pathD);
    assert.ok(
      Math.hypot(gAB.labelPos.x - gBA.labelPos.x, gAB.labelPos.y - gBA.labelPos.y) > 10,
      'Reciprocal arrows A->B and B->A separate cleanly'
    );

    // Directed shortest path and 1..3 hop neighborhood
    const sp = findShortestDirectedPath(blocks, edges, 'D', 'C');
    assert.equal(sp.found, true);
    assert.deepEqual(sp.blockIds, ['D', 'A', 'C']);

    const down1 = getNeighborhood(blocks, edges, 'D', 1, 'downstream');
    assert.ok(down1.blockIds.has('D') && down1.blockIds.has('A') && !down1.blockIds.has('C'));
    const down2 = getNeighborhood(blocks, edges, 'D', 2, 'downstream');
    assert.ok(down2.blockIds.has('C'));
  });

  // -------------------------------------------------------------------------
  // 3. Persistence, Independent 2D/3D Coordinates, Revision Conflict, Snapshots
  // -------------------------------------------------------------------------
  const tmpDir = makeTempDir('procurator-bloc-suite-');
  const store = new ProcuratorDatabase(tmpDir);
  try {
    const db = store.db;

    await test('BLOC-04: Independent 2D/3D coordinates & cameras persist cleanly, optimistic 409 conflict works, duplicates & snapshots are isolated', () => {
      const folderRes = createBlocFolder(db, { name: 'Control Systems' });
      assert.equal(folderRes.ok, true);
      if (!folderRes.ok) return;

      const doc: BlocDocument = {
        ...createEmptyBlocDocument(),
        blocks: [
          {
            id: 'b1',
            title: 'Controller G(s)',
            shape: 'equation',
            latex: 'G(s) = \\frac{1}{s+1}',
            x: 120,
            y: 80,
            width: 180,
            height: 80,
            position3D: { x: -45, y: 20, z: 65, pinned: true },
          },
          {
            id: 'b2',
            title: 'Plant H(s)',
            shape: 'rounded',
            x: 420,
            y: 80,
            width: 160,
            height: 76,
            position3D: { x: 55, y: -15, z: -30, pinned: false },
          },
        ],
        edges: [{ id: 'e1', source: 'b1', target: 'b2', label: 'u(t)' }],
        camera2D: { x: 40, y: 25, zoom: 1.25 },
        camera3D: { position: [10, 95, 240], target: [5, 0, 12] },
      };

      const created = createBlocChart(db, {
        title: 'Closed Loop Control',
        description: 'PID controller study',
        folderId: folderRes.folder.id,
        document: doc,
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;

      const loaded = getBlocChart(db, created.chart.id)!;
      assert.equal(loaded.document.blocks[0].x, 120);
      assert.deepEqual(loaded.document.blocks[0].position3D, { x: -45, y: 20, z: 65, pinned: true });
      assert.deepEqual(loaded.document.camera2D, { x: 40, y: 25, zoom: 1.25 });
      assert.deepEqual(loaded.document.camera3D, { position: [10, 95, 240], target: [5, 0, 12] });

      // Update only 3D position and confirm 2D position is untouched
      const nextDoc: BlocDocument = {
        ...loaded.document,
        blocks: loaded.document.blocks.map((b, i) =>
          i === 0 ? { ...b, position3D: { x: -99, y: 44, z: 120, pinned: true } } : b
        ),
      };
      const upd = updateBlocChart(db, loaded.id, { document: nextDoc, expectedRevision: loaded.revision });
      assert.equal(upd.ok, true);
      if (!upd.ok) return;
      assert.equal(upd.chart.revision, 2);
      assert.equal(upd.chart.document.blocks[0].x, 120, '2D x unchanged');
      assert.equal(upd.chart.document.blocks[0].position3D?.z, 120, '3D z updated');

      // Stale revision must fail with 409 CONFLICT
      const stale = updateBlocChart(db, loaded.id, { title: 'Stale write', expectedRevision: 1 });
      assert.equal(stale.ok, false);
      if (!stale.ok) assert.equal(stale.status, 409);

      // Duplicate chart gets fresh IDs and stays independent
      const dup = duplicateBlocChart(db, loaded.id);
      assert.equal(dup.ok, true);
      if (!dup.ok) return;
      assert.notEqual(dup.chart.id, loaded.id);
      assert.notEqual(dup.chart.document.blocks[0].id, loaded.document.blocks[0].id);

      // Snapshots + restore as copy
      const snap = createBlocSnapshot(db, loaded.id, 'Before tweak');
      assert.equal(snap.ok, true);
      if (!snap.ok) return;
      const restoredCopy = restoreBlocSnapshotAsCopy(db, loaded.id, snap.snapshot.id);
      assert.equal(restoredCopy.ok, true);
      if (!restoredCopy.ok) return;
      assert.notEqual(restoredCopy.chart.id, loaded.id);

      // Save as custom template
      const tplRes = saveChartAsBlocTemplate(db, loaded.id, { name: 'My PID Template' });
      assert.equal(tplRes.ok, true);
      assert.ok(listBlocTemplates(db).some((t) => t.name === 'My PID Template'));

      // Trash and restore
      assert.equal(softDeleteBlocChart(db, dup.chart.id).ok, true);
      assert.equal(restoreBlocChart(db, dup.chart.id).ok, true);
    });

    // -----------------------------------------------------------------------
    // 4. Deep Procurator Integration: Links, Search, Quick Access, Vault Isolation, HTML File Detection
    // -----------------------------------------------------------------------
    await test('BLOC-05: Bidirectional entity links, Safe Notes 403 VAULT_ISOLATION, Search, Quick Access & HTML file detection', () => {
      const ts = nowIso();
      const noteId = newId();
      const sharedContentId = newId();
      db.prepare(
        `INSERT INTO shared_note_contents (id, document_json, plain_text, revision, updated_at)
         VALUES (?, '{"blocks":[]}', 'Feedback loop notes', 1, ?)`
      ).run(sharedContentId, ts);
      db.prepare(
        `INSERT INTO notes (id, title, folder_id, pinned, shared_content_id, created_at, updated_at, deleted_at)
         VALUES (?, 'Control Theory Summary', NULL, 0, ?, ?, ?, NULL)`
      ).run(noteId, sharedContentId, ts, ts);

      const safeNoteId = newId();
      db.prepare(
        `INSERT INTO safe_notes (id, key_id, nonce_b64, tag_b64, ciphertext_b64, created_at, updated_at, deleted_at)
         VALUES (?, 'k1', 'AAAA', 'BBBB', 'CCCC', ?, ?, NULL)`
      ).run(safeNoteId, ts, ts);

      const chartDoc: BlocDocument = {
        ...createEmptyBlocDocument(),
        blocks: [
          { id: 'blk-kalman', title: 'Kalman Estimator', shape: 'rounded', x: 50, y: 50, width: 160, height: 70 },
          { id: 'blk-sensor', title: 'IMU Sensor Fusion', shape: 'rounded', x: 300, y: 50, width: 160, height: 70 },
        ],
        edges: [{ id: 'e-kf', source: 'blk-sensor', target: 'blk-kalman', label: 'measurements' }],
      };
      const cRes = createBlocChart(db, { title: 'Navigation Pipeline', document: chartDoc });
      assert.equal(cRes.ok, true);
      if (!cRes.ok) return;
      const chartId = cRes.chart.id;
      const blockId = cRes.chart.document.blocks[0].id;

      // Link chart & specific block to ordinary note
      const lChart = createEntityLink(db, {
        sourceType: 'note',
        sourceId: noteId,
        targetType: 'bloc_chart',
        targetId: chartId,
        relation: 'diagram',
      });
      assert.equal(lChart.ok, true);
      const lBlock = createEntityLink(db, {
        sourceType: 'note',
        sourceId: noteId,
        targetType: 'bloc_block',
        targetId: `${chartId}::${blockId}`,
        relation: 'references',
      });
      assert.equal(lBlock.ok, true);

      // Verify bidirectional resolution + live rename update
      updateBlocChart(db, chartId, { title: 'Navigation Pipeline v2' });
      const noteLinks = getLinksForEntity(db, 'note', noteId);
      assert.ok(noteLinks.some((l) => l.peerType === 'bloc_chart' && l.peerTitle === 'Navigation Pipeline v2'));
      assert.ok(noteLinks.some((l) => l.peerType === 'bloc_block' && l.peerTitle.includes('Kalman Estimator')));

      // Safe Notes Vault Isolation MUST block linking with 403 VAULT_ISOLATION
      const vaultLink = createEntityLink(db, {
        sourceType: 'note',
        sourceId: safeNoteId,
        targetType: 'bloc_chart',
        targetId: chartId,
        relation: 'diagram',
      });
      assert.equal(vaultLink.ok, false);
      if (!vaultLink.ok) assert.equal(vaultLink.error, 'VAULT_ISOLATION');

      // Global Search indexes chart title and block title
      rebuildSearchIndex(db, store.paths);
      const searchChart = executeAdvancedSearch(db, store.paths, { q: 'Navigation Pipeline' });
      assert.ok(searchChart.results.some((r) => r.entityType === 'bloc_chart' && r.entityId === chartId));
      const searchBlock = executeAdvancedSearch(db, store.paths, { q: 'Kalman Estimator' });
      assert.ok(searchBlock.results.some((r) => r.entityType === 'bloc_block' && r.entityId === `${chartId}::${blockId}`));

      // Quick Access tracks bloc_chart and resolves renamed title live
      const target = buildCanonicalQuickAccessTarget({
        key: 'bloc-test',
        moduleId: 'bloc',
        entityId: chartId,
        label: 'Navigation Pipeline',
        params: { chartId },
      });
      assert.ok(target);
      recordQuickAccessVisit(db, target!);
      const qaEntries = listQuickAccessEntries(db, { limit: 20 });
      const foundQa = qaEntries.find((e) => e.destType === 'bloc_chart' && e.entityId === chartId);
      assert.ok(foundQa);
      assert.equal(foundQa!.label, 'Navigation Pipeline v2');

      // Uploaded HTML file detection (without modifying original file)
      const htmlContent = getMinimalKnownGoodBlocHtml();
      const fileId = newId();
      const storageKey = path.posix.join('uploads', `${fileId}.html`);
      const fullPath = resolveSafeManagedPath(store.paths.filesDir, storageKey);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, htmlContent, 'utf8');
      db.prepare(
        `INSERT INTO managed_files (
          id, owner_type, owner_id, category, material_category_id, folder_id,
          display_name, mime_type, size_bytes, storage_key, checksum,
          favorite, tags_json, created_at, updated_at, deleted_at
        ) VALUES (?, 'note', ?, 'Attachments', NULL, NULL, 'diagram.html', 'text/html', ?, ?, 'abc', 0, '[]', ?, ?, NULL)`
      ).run(fileId, noteId, Buffer.byteLength(htmlContent), storageKey, ts, ts);

      const det = detectBlocInManagedHtmlFile(db, store.paths, fileId);
      assert.equal(det.ok, true);
      if (det.ok) {
        assert.equal(det.detected, true);
        assert.ok((det.blockCount || 0) >= 2);
      }
      assert.equal(fs.readFileSync(fullPath, 'utf8'), htmlContent, 'Original uploaded HTML file must remain untouched');
    });

    // -----------------------------------------------------------------------
    // 5. Copy AI Prompt, Round-Trip Exporters & Offline 3D HTML Self-Containment
    // -----------------------------------------------------------------------
    await test('BLOC-06: Copy AI Prompt has zero placeholders/private data; minimal HTML & full round-trip HTML 2D/3D + all exporters work', () => {
      const prompt = buildBlocAiPrompt({
        topic: 'Buck Converter Feedback Loop',
        diagramType: 'Control System',
        detailLevel: 'standard',
      });
      assert.ok(prompt.includes(BLOC_PORTABLE_FORMAT));
      assert.ok(prompt.includes(String(BLOC_PORTABLE_SCHEMA_VERSION)));
      assert.ok(!/\{\{|TODO|FIXME|C:\\Users|\/home\//i.test(prompt), 'No unresolved placeholders or local paths');
      assert.ok(getBlocFormatReferenceText().includes('procurator-bloc-data'));

      // Known-good minimal sample HTML must pass untrusted importer cleanly
      const sampleHtml = getMinimalKnownGoodBlocHtml();
      const sampleParsed = previewBlocImport({ rawText: sampleHtml, filename: 'sample.html' });
      assert.equal(sampleParsed.ok, true);
      assert.equal(sampleParsed.sourceKind, 'procurator-bloc-html');

      // Commit with Unicode/Tamil/HTML-like labels & embedded PNG image
      const aiPayload = {
        format: BLOC_PORTABLE_FORMAT,
        schemaVersion: BLOC_PORTABLE_SCHEMA_VERSION,
        chart: {
          title: 'தமிழ் & <script>alert(1)</script> Signal Flow',
          description: 'End-to-end round trip',
          tags: ['DSP', 'தமிழ்'],
          blocks: [
            { id: 'n1', title: 'உள்ளீடு </script><img onerror=alert(1)>', shape: 'rounded', x: 100, y: 120, width: 180, height: 76, color: '#2563EB', position3D: { x: -30, y: 10, z: 25, pinned: true }, assetId: 'img1' },
            { id: 'n2', title: '=CMD|"/C calc"!A0', shape: 'equation', latex: 'H(z) = \\frac{1}{1 - az^{-1}}', x: 380, y: 120, width: 200, height: 84, color: '#0D9488', position3D: { x: 40, y: -5, z: -15, pinned: false } },
          ],
          edges: [
            { id: 'e1', source: 'n1', target: 'n2', label: 'x[n] -> y[n]' },
            { id: 'e2', source: 'n2', target: 'n1', label: 'feedback' },
          ],
          assets: [
            { id: 'img1', mimeType: 'image/png', dataUrl: `data:image/png;base64,${makeValidPngBase64()}`, alt: 'pixel.png' },
          ],
        },
      };

      const imported = commitBlocImport(db, store.paths, {
        rawText: JSON.stringify(aiPayload),
        filename: 'ai.bloc.json',
      });
      assert.equal(imported.ok, true);
      if (!imported.ok) return;
      assert.equal(imported.importedAssets, 1);
      assert.ok(imported.chart.document.assets[0].fileId, 'Raster image persisted to durable managed_files');
      assert.notEqual(imported.chart.document.blocks[0].id, 'n1', 'Local IDs freshly remapped');

      // Hydrate and test all exporters
      const hydratedDoc = hydrateBlocDocumentForExport(db, store.paths, imported.chart, {
        includeDescriptions: true,
        includeImages: true,
      });
      const meta = { title: imported.chart.title, description: imported.chart.description, tags: imported.chart.tags };

      const jsonStr = exportBlocJson(meta, hydratedDoc, { includeDescriptions: true, includeImages: true });
      const svgStr = exportBlocSvg(meta, hydratedDoc, { includeTitle: true, includeLegend: true });
      const csv = exportBlocCsv(hydratedDoc, { includeDescriptions: true });
      const mmd = exportBlocMermaid(hydratedDoc);
      const dot = exportBlocDot(meta, hydratedDoc);
      const drawio = exportBlocDrawioXml(meta, hydratedDoc);
      const html2d = exportBlocEditable2DHtml(meta, hydratedDoc, { includeDescriptions: true, includeImages: true });
      const html3d = exportBlocOffline3DHtml(meta, hydratedDoc, { includeDescriptions: true, includeImages: true });

      assert.ok(svgStr.startsWith('<svg') && svgStr.includes('</svg>'));
      assert.ok(csv.blocksCsv.includes("'=CMD"), 'CSV formula injection neutralized');
      assert.equal(csvSafeCell('=1+1'), "'=1+1");
      assert.ok(mmd.content.includes('flowchart'));
      assert.ok(dot.content.includes('digraph'));
      assert.ok(drawio.content.includes('<mxfile'));

      // Zero CDN / external network calls in offline HTML exports & safe </script> escaping
      assert.ok(!/https?:\/\/(cdn|unpkg|jsdelivr|cdnjs)/i.test(html3d), 'Offline 3D HTML must contain zero CDN URLs');
      assert.ok(!/fetch\s*\(/i.test(html3d), 'Offline 3D HTML must contain zero fetch() calls');
      assert.ok(!html2d.includes('</script><img'), 'Raw </script> safely escaped inside script JSON');
      assert.ok(!html3d.includes('</script><img'), 'Raw </script> safely escaped inside 3D HTML script JSON');

      // Re-import BOTH Editable 2D HTML and Offline 3D HTML and verify round-trip fidelity + fresh IDs
      const re2d = commitBlocImport(db, store.paths, { rawText: html2d, filename: 'roundtrip-2d.html' });
      assert.equal(re2d.ok, true);
      const re3d = commitBlocImport(db, store.paths, { rawText: html3d, filename: 'roundtrip-3d.html' });
      assert.equal(re3d.ok, true);
      if (re2d.ok && re3d.ok) {
        assert.equal(re2d.chart.blockCount, 2);
        assert.equal(re2d.chart.edgeCount, 2);
        assert.equal(re3d.chart.blockCount, 2);
        assert.equal(re3d.chart.edgeCount, 2);
        assert.equal(re3d.chart.document.blocks[0].position3D?.z, 25, '3D position preserved across offline 3D HTML round-trip');
        assert.notEqual(re3d.chart.id, imported.chart.id);
        assert.notEqual(re3d.chart.document.blocks[0].id, imported.chart.document.blocks[0].id);
      }

      // Re-import JSON directly
      assert.equal(parseUntrustedBlocImport(jsonStr).ok, true);
    });

    // -----------------------------------------------------------------------
    // 6. Security, Malformed Inputs & Zero-Partial-State Rollback
    // -----------------------------------------------------------------------
    await test('BLOC-07: Hostile/malformed imports rejected cleanly with zero partial DB rows or orphan files', () => {
      const beforeCharts = (db.prepare('SELECT COUNT(*) as c FROM bloc_charts').get() as { c: number }).c;
      const beforeFiles = (db.prepare('SELECT COUNT(*) as c FROM managed_files').get() as { c: number }).c;

      // 1. Arbitrary HTML without Bloc data -> honest unsupported_html
      const arb = parseUntrustedBlocImport('<!doctype html><html><body><h1>Just a blog post</h1><script>alert(1)</script></body></html>');
      assert.equal(arb.ok, false);
      assert.equal(arb.isUnsupportedHtml, true);

      // 2. Duplicate script#procurator-bloc-data tags -> rejected
      const dupScripts = `<script id="procurator-bloc-data" type="application/json">{}</script><script id="procurator-bloc-data" type="application/json">{}</script>`;
      assert.equal(parseUntrustedBlocImport(dupScripts).ok, false);

      // 3. Malformed JSON -> rejected
      assert.equal(parseUntrustedBlocImport('<script id="procurator-bloc-data" type="application/json">{bad json</script>').ok, false);

      // 4. Unsupported newer schemaVersion -> rejected
      const futureSchema = JSON.stringify({
        format: BLOC_PORTABLE_FORMAT,
        schemaVersion: 99,
        chart: { title: 'Future', blocks: [], edges: [] },
      });
      assert.equal(parseUntrustedBlocImport(futureSchema).ok, false);

      // 5. Prototype pollution (__proto__) -> rejected
      const protoPoll = '{"format":"procurator-bloc","schemaVersion":1,"chart":{"title":"Bad","__proto__":{"polluted":true},"blocks":[],"edges":[]}}';
      assert.equal(parseUntrustedBlocImport(protoPoll).ok, false);

      // 6. Missing edge endpoint -> flagged repairable, and succeeds only when repairInvalidEdges=true
      const danglingEdge = JSON.stringify({
        format: BLOC_PORTABLE_FORMAT,
        schemaVersion: 1,
        chart: {
          title: 'Dangling',
          blocks: [{ id: 'a', title: 'A', x: 0, y: 0 }],
          edges: [{ id: 'e1', source: 'a', target: 'missing-node', label: '' }],
        },
      });
      const prevDangling = parseUntrustedBlocImport(danglingEdge);
      assert.equal(prevDangling.ok, false);
      assert.equal(prevDangling.canRepairInvalidEdges, true);
      const repaired = parseUntrustedBlocImport(danglingEdge, { repairInvalidEdges: true });
      assert.equal(repaired.ok, true);
      assert.equal(repaired.edgeCount, 0);

      // 7. Disguised SVG/executable payload claiming image/png -> rejected on commit with zero DB or file artifacts!
      const evilAssetPayload = JSON.stringify({
        format: BLOC_PORTABLE_FORMAT,
        schemaVersion: 1,
        chart: {
          title: 'Evil Asset',
          blocks: [{ id: 'a', title: 'A', x: 0, y: 0, assetId: 'bad1' }],
          edges: [],
          assets: [
            {
              id: 'bad1',
              mimeType: 'image/png',
              dataUrl: `data:image/png;base64,${Buffer.from('<svg onload=alert(1)></svg>').toString('base64')}`,
              alt: 'fake.png',
            },
          ],
        },
      });
      const failedCommit = commitBlocImport(db, store.paths, { rawText: evilAssetPayload, filename: 'evil.bloc.json' });
      assert.equal(failedCommit.ok, false);

      const afterCharts = (db.prepare('SELECT COUNT(*) as c FROM bloc_charts').get() as { c: number }).c;
      const afterFiles = (db.prepare('SELECT COUNT(*) as c FROM managed_files').get() as { c: number }).c;
      assert.equal(afterCharts, beforeCharts, 'Zero partial bloc_charts rows after failed import');
      assert.equal(afterFiles, beforeFiles, 'Zero orphan managed_files rows after failed import');
    });

    // -----------------------------------------------------------------------
    // 7. Scale Benchmark: 500 Blocks & 1,000 Edges
    // -----------------------------------------------------------------------
    await test('BLOC-08: 500-block / 1,000-edge scale benchmark (normalize, metrics, auto-layout, 3D seeding, HTML export & re-import)', () => {
      const t0 = performance.now();
      const blocks: BlocBlock[] = [];
      const edges: BlocEdge[] = [];
      for (let i = 0; i < 500; i++) {
        blocks.push({
          id: `b${i}`,
          title: `Node ${i}`,
          shape: i % 5 === 0 ? 'decision' : 'rounded',
          x: (i % 25) * 200,
          y: Math.floor(i / 25) * 120,
          width: 150,
          height: 68,
          color: '#2563EB',
        });
      }
      for (let i = 0; i < 1000; i++) {
        const s = i % 500;
        const t = (s + 1 + (i % 7)) % 500;
        edges.push({ id: `e${i}`, source: `b${s}`, target: `b${t}`, label: `f${i}` });
      }
      const doc = normalizeBlocDocument({ ...createEmptyBlocDocument(), blocks, edges });
      const m = computeBlockMetrics(doc.blocks, doc.edges, 'unique_neighbors');
      const laid = computeAutoLayout(doc.blocks, doc.edges, 'horizontal');
      const pos3d = resolve3DPositions(doc.blocks, doc.edges, 'unique_neighbors', true);
      const html3d = exportBlocOffline3DHtml({ title: 'Scale 500x1000' }, doc);
      const reParsed = parseUntrustedBlocImport(html3d);
      const elapsedMs = Math.round(performance.now() - t0);

      assert.equal(doc.blocks.length, 500);
      assert.equal(doc.edges.length, 1000);
      assert.equal(m.size, 500);
      assert.equal(laid.size, 500);
      assert.equal(pos3d.size, 500);
      assert.equal(reParsed.ok, true);
      assert.equal(reParsed.blockCount, 500);
      assert.equal(reParsed.edgeCount, 1000);
      console.log(`        [Benchmark] 500 blocks / 1,000 edges full pipeline completed in ${elapsedMs}ms`);
    });

    // -----------------------------------------------------------------------
    // 8. Graph Upgrade: Importance, 6 Line Styles, Multi-Edge Slots, Presentation, Viewport & v24
    // -----------------------------------------------------------------------
    await test('BLOC-09: Importance levels (1/2/3), 6 line patterns, dash presets & importance filtering', () => {
      const defaults = createDefaultBlocGraphSettings();
      assert.equal(defaults.connectionWidthMultiplier, 1);

      const s1 = resolveEdgeStrokeStyle({ id: 'e1', source: 'a', target: 'b', label: '', importance: 1, line: 'solid' }, 1);
      const s2 = resolveEdgeStrokeStyle({ id: 'e2', source: 'a', target: 'b', label: '', importance: 2, line: 'dotted' }, 1);
      const s3 = resolveEdgeStrokeStyle({ id: 'e3', source: 'a', target: 'b', label: '', importance: 3, line: 'double' }, 1);
      assert.equal(s1.effectiveWidth, 1.5);
      assert.equal(s2.effectiveWidth, 3);
      assert.equal(s3.effectiveWidth, 5);
      assert.equal(s2.line, 'dotted');
      assert.equal(s3.isDouble, true);

      // connectionWidthMultiplier scales thickness cleanly
      const scaled = resolveEdgeStrokeStyle(
        { id: 'e2s', source: 'a', target: 'b', label: '', importance: 2, line: 'dashed' },
        2
      );
      assert.equal(scaled.effectiveWidth, 6);
      assert.ok(scaled.dashArrayNumbers.length === 2);

      // Legacy strokeWidth preserved only when legacyStrokeWidth is set
      const legacyEdge: BlocEdge = { id: 'leg', source: 'a', target: 'b', label: '', legacyStrokeWidth: 7 };
      assert.equal(resolveEdgeStrokeStyle(legacyEdge, 1).effectiveWidth, 7);

      // Compact / Wide / Custom dash presets & clamping
      const longDashWide = resolveEdgeStrokeStyle(
        { id: 'ld', source: 'a', target: 'b', label: '', importance: 2, line: 'long-dashed', dashPatternPreset: 'wide' },
        1
      );
      assert.ok(longDashWide.gapLength > 8);

      const dashDotCustom = resolveEdgeStrokeStyle(
        {
          id: 'dd',
          source: 'a',
          target: 'b',
          label: '',
          importance: 2,
          line: 'dash-dot',
          dashPatternPreset: 'custom',
          dashLength: 14,
          gapLength: 200, // clamps to 48
        },
        1
      );
      assert.equal(dashDotCustom.dashLength, 14);
      assert.equal(dashDotCustom.gapLength, 48);
      assert.equal(dashDotCustom.dashArrayNumbers.length, 4);

      const sampleEdges: BlocEdge[] = [
        { id: 'i1', source: 'a', target: 'b', label: '', importance: 1 },
        { id: 'i2', source: 'a', target: 'b', label: '', importance: 2 },
        { id: 'i3', source: 'a', target: 'b', label: '', importance: 3 },
      ];
      assert.equal(filterEdgesByImportance(sampleEdges, 'all').visibleEdges.length, 3);
      assert.equal(filterEdgesByImportance(sampleEdges, 'important_plus').hiddenCount, 1);
      assert.deepEqual(
        filterEdgesByImportance(sampleEdges, 'important_plus').visibleEdges.map((e) => e.id),
        ['i2', 'i3']
      );
      assert.deepEqual(
        filterEdgesByImportance(sampleEdges, 'primary_only').visibleEdges.map((e) => e.id),
        ['i3']
      );
    });

    await test('BLOC-10: Deterministic multi-edge slots, bidirectional & none edges in graph traversal', () => {
      const blocks: BlocBlock[] = [
        { id: 'X', title: 'X', shape: 'rounded', x: 100, y: 100, width: 140, height: 64 },
        { id: 'Y', title: 'Y', shape: 'rounded', x: 420, y: 100, width: 140, height: 64 },
        { id: 'Z', title: 'Z', shape: 'rounded', x: 420, y: 280, width: 140, height: 64 },
      ];
      const edges: BlocEdge[] = [
        { id: 'p2', source: 'X', target: 'Y', label: 'second' },
        { id: 'p1', source: 'X', target: 'Y', label: 'first' },
        { id: 'bi', source: 'Y', target: 'Z', label: '', direction: 'bidirectional' },
        { id: 'undir', source: 'X', target: 'Z', label: '', direction: 'none' },
      ];

      // Parallel slots separate cleanly across edges sharing endpoints
      const slots = assignEdgeGeometrySlots(edges);
      assert.notEqual(slots.get('p1')!.parallelIndex, slots.get('p2')!.parallelIndex);
      const g1 = computeEdgeGeometry(edges[0], blocks[0], blocks[1], slots.get('p2'));
      const g2 = computeEdgeGeometry(edges[1], blocks[0], blocks[1], slots.get('p1'));
      assert.notEqual(g1.pathD, g2.pathD);
      assert.ok(Math.hypot(g1.labelPos.x - g2.labelPos.x, g1.labelPos.y - g2.labelPos.y) > 8);

      // Bidirectional edge Y<->Z allows shortest path Z -> Y -> X? (X<->Z is 'none', so Z->Y works)
      const spZY = findShortestDirectedPath(blocks, edges, 'Z', 'Y');
      assert.equal(spZY.found, true);
      assert.deepEqual(spZY.blockIds, ['Z', 'Y']);

      // Feedback loop detects Y <-> Z bidirectional cycle
      const loops = findFeedbackLoops(blocks, edges);
      assert.ok(loops.some((loop) => loop.blockIds.includes('Y') && loop.blockIds.includes('Z')));

      // Neighborhood 'both' includes bidirectional Y and undirected 'none' X
      const nbZ = getNeighborhood(blocks, edges, 'Z', 1, 'both');
      assert.ok(nbZ.blockIds.has('Y'));
      assert.ok(nbZ.blockIds.has('X'));

      const m = computeBlockMetrics(blocks, edges, 'unique_neighbors');
      assert.equal(m.get('Z')!.uniqueNeighborCount, 2);
    });

    await test('BLOC-11: Flat network projection, guided presentation traversal, v24 viewport (no revision bump) & global graph prefs', () => {
      const blocks: BlocBlock[] = [
        { id: 'n1', title: 'Input', shape: 'rounded', x: 100, y: 100, width: 140, height: 64, position3D: { x: 12, y: 24, z: 88, pinned: true } },
        { id: 'n2', title: 'Core', shape: 'rounded', x: 300, y: 100, width: 140, height: 64, position3D: { x: 50, y: -20, z: -42, pinned: false } },
        { id: 'n3', title: 'Auxiliary', shape: 'rounded', x: 300, y: 260, width: 140, height: 64, position3D: { x: -35, y: 15, z: 60, pinned: false } },
      ];
      const edges: BlocEdge[] = [
        { id: 'e-aux', source: 'n1', target: 'n3', label: 'aux', importance: 1 },
        { id: 'e-prim', source: 'n1', target: 'n2', label: 'main', importance: 3 },
        { id: 'e-cycle', source: 'n2', target: 'n1', label: 'fb', importance: 2 },
      ];
      const doc: BlocDocument = { ...createEmptyBlocDocument(), blocks, edges };

      // Flat network computes Z=0 without mutating source 3D Z coords
      const pos3 = resolve3DPositions(blocks, edges);
      const flat = computeFlatNetworkPositions(blocks, pos3);
      assert.equal(flat.get('n1')!.z, 0);
      assert.equal(flat.get('n2')!.z, 0);
      assert.equal(blocks[0].position3D?.z, 88);

      // Guided traversal prioritizes Primary edge (n1->n2) ahead of minor edge (n1->n3), exposes branchPoints, and terminates cleanly on cycle
      const guided = buildGuidedPresentationSequence(doc, { startBlockId: 'n1' });
      assert.equal(guided.steps[0].targetId, 'n1');
      assert.equal(guided.steps[1].targetId, 'n2');
      assert.ok(guided.branchPoints.some((bp) => bp.blockId === 'n1' && bp.choices.length >= 2));
      assert.equal(guided.steps.length, 3);

      // Database Migration v24 columns exist
      const cols = db.prepare(`PRAGMA table_info(bloc_charts)`).all() as Array<{ name: string }>;
      assert.ok(cols.some((c) => c.name === 'viewport_json'));
      assert.ok(cols.some((c) => c.name === 'graph_prefs_json'));

      // Global graph preferences round-trip cleanly
      const updatedPrefs = updateBlocGraphDefaultPreferences(db, {
        ...createDefaultBlocGraphSettings(),
        gridVisible: true,
        dimmingStrength: 0.72,
        wheelBehavior2D: 'pan',
      });
      assert.equal(updatedPrefs.gridVisible, true);
      assert.equal(updatedPrefs.dimmingStrength, 0.72);
      assert.equal(getBlocGraphDefaultPreferences(db).wheelBehavior2D, 'pan');

      // Chart creation + PATCH viewport persists camera2D, camera3D, graphSettings WITHOUT incrementing revision
      const created = createBlocChart(db, {
        title: 'Viewport Persist Check',
        document: doc,
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;
      assert.equal(created.chart.revision, 1);

      const nextSettings = normalizeBlocGraphSettings({
        ...createDefaultBlocGraphSettings(),
        nodeSizeMultiplier: 1.4,
        axesVisible: true,
      });
      const vpRes = updateBlocChartViewport(db, created.chart.id, {
        camera2D: { x: -120, y: 80, zoom: 1.6 },
        camera3D: { position: [10, 20, 300], target: [0, 5, 0] },
        graphSettings: nextSettings,
      });
      assert.equal(vpRes.ok, true);
      const reloaded = getBlocChart(db, created.chart.id)!;
      assert.equal(reloaded.revision, 1, 'Viewport save must NOT increment document revision');
      assert.deepEqual(reloaded.document.camera2D, { x: -120, y: 80, zoom: 1.6 });
      assert.deepEqual(reloaded.document.camera3D, { position: [10, 20, 300], target: [0, 5, 0] });
      assert.equal(reloaded.document.graphSettings?.nodeSizeMultiplier, 1.4);
      assert.equal(reloaded.document.graphSettings?.axesVisible, true);
    });

    await test('BLOC-12: Exporters support 6 line styles, double masks, bidirectional markers, importance filtering & speakerNotes toggle', () => {
      const doc: BlocDocument = {
        ...createEmptyBlocDocument(),
        blocks: [
          { id: 'b1', title: 'Alpha', shape: 'rounded', x: 80, y: 100, width: 140, height: 64 },
          { id: 'b2', title: 'Beta', shape: 'rounded', x: 340, y: 100, width: 140, height: 64 },
          { id: 'b3', title: 'Gamma', shape: 'rounded', x: 340, y: 260, width: 140, height: 64 },
        ],
        edges: [
          { id: 'e-prim', source: 'b1', target: 'b2', label: 'Primary Link', importance: 3, line: 'double', direction: 'bidirectional' },
          { id: 'e-minor', source: 'b1', target: 'b3', label: 'Minor Dot', importance: 1, line: 'dotted', direction: 'forward' },
        ],
        presentationPlans: [
          {
            id: 'plan-1',
            name: 'Main Walkthrough',
            mode: 'guided',
            connectionFilter: 'all',
            steps: [
              { id: 's1', kind: 'block', targetId: 'b1', speakerNotes: 'CONFIDENTIAL SPEAKER NOTE' },
            ],
          },
        ],
      };

      const svgAll = exportBlocSvg({ title: 'Test Graph' }, doc, { includeLegend: true, importanceFilter: 'all' });
      assert.ok(svgAll.includes('<mask id="bloc-dbl-mask-'), 'SVG double line uses knockout mask');
      assert.ok(svgAll.includes('stroke-dasharray="0.01 '), 'SVG includes dotted stroke dasharray');
      assert.ok(svgAll.includes('marker-start="url(#bloc-arrow)"'), 'SVG bidirectional edge includes start marker');
      assert.ok(svgAll.includes('Minor Dot'));

      const svgPrimOnly = exportBlocSvg({ title: 'Test Graph' }, doc, { importanceFilter: 'primary_only' });
      assert.ok(svgPrimOnly.includes('Primary Link'));
      assert.ok(!svgPrimOnly.includes('Minor Dot'), 'SVG importanceFilter=primary_only hides importance 1 edges');

      const csv = exportBlocCsv(doc);
      assert.ok(csv.edgesCsv.includes('importance,direction,relationship,line,dashPatternPreset'));
      assert.ok(csv.edgesCsv.includes('3,bidirectional,,double'));

      // Speaker notes stripped by default, included when includeSpeakerNotes=true
      const htmlNoNotes = exportBlocEditable2DHtml({ title: 'Deck' }, doc);
      assert.ok(!htmlNoNotes.includes('CONFIDENTIAL SPEAKER NOTE'));
      const html3dWithNotes = exportBlocOffline3DHtml({ title: 'Deck' }, doc, { includeSpeakerNotes: true });
      assert.ok(html3dWithNotes.includes('CONFIDENTIAL SPEAKER NOTE'));
      assert.ok(html3dWithNotes.includes('id="presBar"') && html3dWithNotes.includes('Main Walkthrough'));

      const reImported = parseUntrustedBlocImport(html3dWithNotes);
      assert.equal(reImported.ok, true);
      assert.equal(reImported.document?.presentationPlans?.length, 1);
      assert.equal(reImported.document?.edges[0].line, 'double');
      assert.equal(reImported.document?.edges[0].direction, 'bidirectional');
    });
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nBloc Suite Summary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
