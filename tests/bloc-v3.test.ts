import assert from 'node:assert/strict';
import {
  BLOC_APPEARANCE_PRESET_SPECS,
  applySmallMatteNodesPreset,
  computeCompactNodeRadius,
  computeEdgeBundles3D,
  computeGroupClustersLayout3D,
  computeHierarchicalLayout3D,
  computeRadialLayout3D,
  getAppearancePresetOverrides,
  resolveArrowColorForScheme,
  traceDirectedPath,
} from '../src/shared/blocGraph';
import {
  DEFAULT_BLOC_NODE_SCALE_3D,
  createDefaultBlocGraphSettings,
  createEmptyBlocDocument,
  normalizeBlocGraphSettings,
  type BlocBlock,
  type BlocDocument,
  type BlocEdge,
} from '../src/shared/blocTypes';
import { exportBlocJson, exportBlocOffline3DHtml } from '../src/shared/blocExporters';
import { parseUntrustedBlocImport } from '../src/shared/blocSchema';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    throw err;
  }
}

function makeDoc(blocks: BlocBlock[], edges: BlocEdge[], groups: BlocDocument['groups'] = []): BlocDocument {
  const doc = createEmptyBlocDocument();
  doc.blocks = blocks;
  doc.edges = edges;
  doc.groups = groups;
  return doc;
}

function makeBlock(id: string, x = 0, y = 0, extra: Partial<BlocBlock> = {}): BlocBlock {
  return { id, title: id, shape: 'rounded', x, y, width: 140, height: 64, ...extra };
}

function makeEdge(id: string, source: string, target: string, extra: Partial<BlocEdge> = {}): BlocEdge {
  return { id, source, target, label: '', route: 'curved', arrowhead: 'arrow', line: 'solid', ...extra };
}

console.log('\n=== Bloc V3 Advanced 3D Space Regression Tests ===');

test('BV3-01: computeCompactNodeRadius defaults to 0.40x compact matte scaling across all modes', () => {
  assert.equal(DEFAULT_BLOC_NODE_SCALE_3D, 0.4);
  const r0 = computeCompactNodeRadius(0);
  const r1 = computeCompactNodeRadius(1);
  const r9 = computeCompactNodeRadius(9);
  assert.ok(Math.abs(r0 - 2.4) < 1e-6, `Expected 0.4*6=2.4, got ${r0}`);
  assert.ok(Math.abs(r1 - 4.0) < 1e-6, `Expected 0.4*10=4.0, got ${r1}`);
  assert.ok(Math.abs(r9 - 7.2) < 1e-6, `Expected 0.4*18=7.2, got ${r9}`);

  // Uniform mode ignores neighbor count
  assert.equal(computeCompactNodeRadius(25, 0.4, 'uniform'), computeCompactNodeRadius(0, 0.4, 'uniform'));
  // Log and capped modes stay strictly bounded and monotonic
  assert.ok(computeCompactNodeRadius(100, 0.4, 'unique_neighbors', 'log') > computeCompactNodeRadius(2, 0.4, 'unique_neighbors', 'log'));
  assert.equal(
    computeCompactNodeRadius(1000, 0.4, 'unique_neighbors', 'capped'),
    computeCompactNodeRadius(500, 0.4, 'unique_neighbors', 'capped')
  );
  // Clamping enforces [0.20, 1.00]
  assert.equal(computeCompactNodeRadius(1, 0.01), computeCompactNodeRadius(1, 0.2));
  assert.equal(computeCompactNodeRadius(1, 5.0), computeCompactNodeRadius(1, 1.0));
});

test('BV3-02: Defaults & legacy normalization use Clean Network flat matte dots with grid/axes OFF', () => {
  const def = createDefaultBlocGraphSettings();
  assert.equal(def.appearancePreset3D, 'clean_network');
  assert.equal(def.nodeMaterialMode3D, 'matte_flat');
  assert.equal(def.nodeScaleFactor3D, 0.4);
  assert.equal(def.gridVisible, false);
  assert.equal(def.axesVisible, false);

  // Legacy settings without V3 fields auto-default to compact matte
  const legacy = normalizeBlocGraphSettings({
    gridVisible: false,
    axesVisible: false,
    nodeSizeMultiplier: 1.0,
  } as Record<string, unknown>);
  assert.equal(legacy.appearancePreset3D, 'clean_network');
  assert.equal(legacy.nodeMaterialMode3D, 'matte_flat');
  assert.equal(legacy.nodeScaleFactor3D, 0.4);
  assert.equal(legacy.hasExplicitNodeSize, false);

  // Explicit custom nodeSizeMultiplier preserved without throwing
  const custom = normalizeBlocGraphSettings({
    nodeSizeMultiplier: 1.4,
    hasExplicitNodeSize: true,
    nodeScaleFactor3D: 0.72,
  });
  assert.equal(custom.nodeSizeMultiplier, 1.4);
  assert.equal(custom.hasExplicitNodeSize, true);
  assert.equal(custom.nodeScaleFactor3D, 0.72);

  // One-click Apply Small Matte Nodes resets scale & material cleanly
  const reset = applySmallMatteNodesPreset({
    ...custom,
    appearancePreset3D: 'presentation',
    nodeMaterialMode3D: 'matte_lit',
    gridVisible: true,
  });
  assert.equal(reset.appearancePreset3D, 'clean_network');
  assert.equal(reset.nodeMaterialMode3D, 'matte_flat');
  assert.equal(reset.nodeScaleFactor3D, 0.4);
  assert.equal(reset.nodeSizeMultiplier, 1);
  assert.equal(reset.gridVisible, false);
  assert.equal(reset.axesVisible, false);
});

test('BV3-03: All 4 appearance presets are defined and visually matte (zero specular/gloss)', () => {
  const keys = Object.keys(BLOC_APPEARANCE_PRESET_SPECS) as Array<keyof typeof BLOC_APPEARANCE_PRESET_SPECS>;
  assert.deepEqual(keys.sort(), ['clean_network', 'dimensional', 'presentation', 'technical']);
  for (const key of keys) {
    const ov = getAppearancePresetOverrides(key);
    assert.ok(ov.nodeMaterialMode3D === 'matte_flat' || ov.nodeMaterialMode3D === 'matte_lit');
    assert.equal(ov.appearancePreset3D, key);
  }
  assert.equal(getAppearancePresetOverrides('clean_network').nodeMaterialMode3D, 'matte_flat');
  assert.equal(getAppearancePresetOverrides('technical').nodeMaterialMode3D, 'matte_flat');
  assert.equal(getAppearancePresetOverrides('dimensional').nodeMaterialMode3D, 'matte_lit');
  assert.equal(getAppearancePresetOverrides('presentation').nodeMaterialMode3D, 'matte_lit');
});

test('BV3-04: resolveArrowColorForScheme supports importance, relationship, source_group, and edge colors', () => {
  const b1 = makeBlock('b1', 0, 0, { groupId: 'g1' });
  const e1 = makeEdge('e1', 'b1', 'b2', { importance: 3, relationship: 'feedback', color: '#ff00aa' });
  const groupColors = new Map([['g1', '#10b981']]);
  assert.equal(resolveArrowColorForScheme(e1, 'edge', b1, groupColors, '#94a3b8'), '#ff00aa');
  assert.equal(resolveArrowColorForScheme(e1, 'importance', b1, groupColors, '#94a3b8'), '#2563eb');
  assert.equal(resolveArrowColorForScheme(e1, 'source_group', b1, groupColors, '#94a3b8'), '#10b981');
  const relColor = resolveArrowColorForScheme(e1, 'relationship', b1, groupColors, '#94a3b8');
  assert.ok(/^#[0-9a-fA-F]{6}$/.test(relColor));
});

test('BV3-05: Radial, Hierarchical (cycle-safe Tarjan SCC), and Group Clusters layouts preserve pinned nodes & never mutate 2D coords', () => {
  const doc = makeDoc(
    [
      makeBlock('a', 10, 20, { groupId: 'g1', position3D: { x: 99, y: 88, z: 77, pinned: true } }),
      makeBlock('b', 30, 40, { groupId: 'g1' }),
      makeBlock('c', 50, 60, { groupId: 'g2' }),
      makeBlock('d', 70, 80, { groupId: 'g2' }),
    ],
    [
      makeEdge('e1', 'a', 'b'),
      makeEdge('e2', 'b', 'c'),
      makeEdge('e3', 'c', 'b'), // feedback cycle b <-> c
      makeEdge('e4', 'c', 'd'),
    ],
    [
      { id: 'g1', title: 'Alpha', x: 0, y: 0, width: 200, height: 150, color: '#2563eb' },
      { id: 'g2', title: 'Beta', x: 250, y: 0, width: 200, height: 150, color: '#0d9488' },
    ]
  );

  const curPos = new Map(doc.blocks.map((b) => [b.id, b.position3D || { x: 0, y: 0, z: 0 }]));

  const rad = computeRadialLayout3D(doc, 'a', { preservePinned: true, currentPositions: curPos });
  assert.equal(rad.anchorId, 'a');
  assert.deepEqual(rad.positions.get('a'), { x: 99, y: 88, z: 77, pinned: true });
  assert.equal(rad.positions.size, 4);

  const hier = computeHierarchicalLayout3D(doc, { preservePinned: true, currentPositions: curPos });
  assert.equal(hier.positions.size, 4);
  assert.ok(hier.cycles.length >= 1, 'Expected Tarjan SCC to report cycle b <-> c');
  assert.deepEqual(hier.positions.get('a'), { x: 99, y: 88, z: 77, pinned: true });

  const clus = computeGroupClustersLayout3D(doc, 'group', { preservePinned: true, currentPositions: curPos });
  assert.equal(clus.positions.size, 4);
  assert.equal(clus.clusters.length, 2);
  assert.deepEqual(clus.positions.get('a'), { x: 99, y: 88, z: 77, pinned: true });

  // 2D positions completely untouched
  assert.equal(doc.blocks[0].x, 10);
  assert.equal(doc.blocks[0].y, 20);
  assert.equal(doc.blocks[1].x, 30);
});

test('BV3-06: traceDirectedPath finds shortest BFS, importance-weighted Dijkstra, alternates, and handles unreachable/cycles', () => {
  const blocks = ['s', 'm1', 'm2', 't', 'iso'].map((id) => makeBlock(id));
  const edges = [
    makeEdge('e1', 's', 'm1', { importance: 1 }),
    makeEdge('e2', 'm1', 't', { importance: 1 }),
    makeEdge('e3', 's', 'm2', { importance: 3 }),
    makeEdge('e4', 'm2', 't', { importance: 3 }),
    makeEdge('e5', 't', 's', { importance: 1 }), // cycle back
  ];

  const shortest = traceDirectedPath(blocks, edges, 's', 't', { preferImportant: false, maxAlternates: 2 });
  assert.equal(shortest.found, true);
  assert.equal(shortest.primary?.hopCount, 2);
  assert.equal(shortest.alternates.length, 1);

  const weighted = traceDirectedPath(blocks, edges, 's', 't', { preferImportant: true, maxAlternates: 2 });
  assert.equal(weighted.found, true);
  assert.deepEqual(weighted.primary?.blockIds, ['s', 'm2', 't']);

  const unreachable = traceDirectedPath(blocks, edges, 's', 'iso');
  assert.equal(unreachable.found, false);
  assert.equal(unreachable.primary, null);
});

test('BV3-07: computeEdgeBundles3D aggregates parallel/bidirectional corridors accurately', () => {
  const edges = [
    makeEdge('e1', 'a', 'b'),
    makeEdge('e2', 'b', 'a'),
    makeEdge('e3', 'a', 'b'),
    makeEdge('e4', 'b', 'c'),
  ];
  const { bundles, edgeToBundleKey } = computeEdgeBundles3D(edges);
  assert.equal(bundles.length, 2);
  const ab = bundles.find((b) => b.key === 'a<->b');
  const bc = bundles.find((b) => b.key === 'b<->c');
  assert.equal(ab?.count, 3);
  assert.equal(bc?.count, 1);
  assert.equal(edgeToBundleKey.get('e1'), edgeToBundleKey.get('e2'));
  assert.equal(edgeToBundleKey.get('e1'), edgeToBundleKey.get('e3'));
  assert.notEqual(edgeToBundleKey.get('e1'), edgeToBundleKey.get('e4'));
});

test('BV3-08: Offline 3D HTML export uses compact matte dots, preset switcher, Full Screen button, zero external URLs/fetch, and round-trips cleanly', () => {
  const doc = makeDoc(
    [makeBlock('b1', 0, 0, { title: 'Hub', color: '#2563eb' }), makeBlock('b2', 200, 0, { title: 'Leaf', color: '#10b981' })],
    [makeEdge('e1', 'b1', 'b2', { label: 'signal', importance: 3 })]
  );
  doc.graphSettings = {
    ...createDefaultBlocGraphSettings(),
    savedLayouts3D: [
      {
        id: 'lay1',
        name: 'Study View',
        layoutType: 'radial',
        positions: { b1: { x: 0, y: 0, z: 0 }, b2: { x: 80, y: 0, z: 0 } },
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    cameraBookmarks3D: [
      { id: 'bm1', name: 'Front Hero', position: [0, 40, 200], target: [0, 0, 0], orthographic: false },
    ],
  };

  const html = exportBlocOffline3DHtml({ title: 'V3 Test Graph' }, doc);
  assert.ok(html.includes('id="presetSelect"'), 'Missing appearance preset selector');
  assert.ok(html.includes('id="fsBtn"'), 'Missing Full Screen button');
  assert.ok(html.includes('id="fsExitBtn"'), 'Missing Exit Full Screen button');
  assert.ok(html.includes('radius = 0.40'), 'Expected compact 0.40x radius legend');
  assert.ok(!html.includes('createRadialGradient'), 'Should not render shiny radial gradient spheres');
  const htmlWithoutSvgNs = html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
  assert.ok(!/https?:\/\//i.test(htmlWithoutSvgNs), 'Offline 3D HTML must contain zero external http/https URLs');
  assert.ok(!/\bfetch\s*\(/i.test(html), 'Offline 3D HTML must contain zero fetch() calls');

  // Round-trip re-import via blocSchema
  const reparsed = parseUntrustedBlocImport(html);
  assert.equal(reparsed.ok, true, `Round-trip failed: ${JSON.stringify(reparsed.errors)}`);
  assert.equal(reparsed.document?.blocks.length, 2);
  assert.equal(reparsed.document?.edges.length, 1);
  assert.equal(reparsed.document?.graphSettings?.appearancePreset3D, 'clean_network');
  assert.equal(reparsed.document?.graphSettings?.savedLayouts3D?.length, 1);
  assert.equal(reparsed.document?.graphSettings?.cameraBookmarks3D?.length, 1);

  // Backward-compatible legacy JSON without V3 graphSettings fields imports cleanly
  const legacyJson = exportBlocJson({ title: 'Legacy Graph' }, makeDoc([makeBlock('x1')], []));
  const legacyObj = JSON.parse(legacyJson);
  delete legacyObj.chart.graphSettings;
  const legacyParsed = parseUntrustedBlocImport(JSON.stringify(legacyObj));
  assert.equal(legacyParsed.ok, true);
  assert.equal(normalizeBlocGraphSettings(legacyParsed.document?.graphSettings).nodeScaleFactor3D, 0.4);
});

test('BV3-09: Benchmark — 500 blocks and 1,000 edges compute layouts & shortest path rapidly', () => {
  const blocks: BlocBlock[] = [];
  const edges: BlocEdge[] = [];
  const groups = Array.from({ length: 10 }, (_, gi) => ({
    id: `g${gi}`,
    title: `Group ${gi}`,
    x: gi * 180,
    y: 0,
    width: 160,
    height: 120,
  }));
  for (let i = 0; i < 500; i++) {
    blocks.push(makeBlock(`n${i}`, (i % 25) * 180, Math.floor(i / 25) * 100, { groupId: `g${i % 10}` }));
  }
  for (let i = 0; i < 1000; i++) {
    const s = i % 500;
    const t = (i * 7 + 3) % 500;
    if (s !== t) edges.push(makeEdge(`e${i}`, `n${s}`, `n${t}`, { importance: ((i % 3) + 1) as 1 | 2 | 3 }));
  }
  const doc = makeDoc(blocks, edges, groups);

  const t0 = performance.now();
  const rad = computeRadialLayout3D(doc);
  const t1 = performance.now();
  const hier = computeHierarchicalLayout3D(doc);
  const t2 = performance.now();
  const clus = computeGroupClustersLayout3D(doc, 'group');
  const t3 = performance.now();
  const path = traceDirectedPath(blocks, edges, 'n0', 'n250', { preferImportant: true, maxAlternates: 2 });
  const t4 = performance.now();

  assert.equal(rad.positions.size, 500);
  assert.equal(hier.positions.size, 500);
  assert.equal(clus.positions.size, 500);
  assert.ok(t4 - t0 < 2000, `500-node V3 algorithms exceeded budget: ${(t4 - t0).toFixed(1)}ms`);

  console.log(
    `        [benchmark 500n/1000e] radial=${(t1 - t0).toFixed(1)}ms | hier=${(t2 - t1).toFixed(1)}ms (cycles=${hier.cycles.length}) | clusters=${(t3 - t2).toFixed(1)}ms | trace=${(t4 - t3).toFixed(1)}ms (found=${path.found})`
  );
});

console.log(`\nALL ${passed} BLOC V3 TESTS PASSED!\n`);
