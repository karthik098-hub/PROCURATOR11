import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_ZOOM_DEFAULT,
  APP_ZOOM_MAX,
  APP_ZOOM_MIN,
  APP_ZOOM_STEP,
  NOTES_ZOOM_MAX,
  NOTES_ZOOM_MIN,
  clampZoom,
  computeAnchoredScrollOffset,
  computePinchZoomNext,
  computeWheelScaleFactor,
  computeWheelZoomNext,
  getTouchDistance,
  getTouchMidpoint,
  normalizeWheelDeltaY,
} from '../src/shared/zoomEngine.js';

let passed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    throw err;
  }
}

console.log('Running Zoom Engine & Integration Tests...');

runTest('clamps workspace and notes zoom values safely including NaN/Infinity', () => {
  assert.equal(clampZoom(100, APP_ZOOM_MIN, APP_ZOOM_MAX), 100);
  assert.equal(clampZoom(10, APP_ZOOM_MIN, APP_ZOOM_MAX), 50);
  assert.equal(clampZoom(500, APP_ZOOM_MIN, APP_ZOOM_MAX), 200);
  assert.equal(clampZoom(Number.NaN, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_DEFAULT), 100);
  assert.equal(clampZoom(5, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 10);
  assert.equal(clampZoom(999, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 400);
});

runTest('normalizes pixel, line, and page wheel delta modes', () => {
  assert.equal(normalizeWheelDeltaY(-120, 0), -120);
  assert.equal(normalizeWheelDeltaY(-3, 1), -72);
  assert.equal(normalizeWheelDeltaY(1, 2), 120);
  assert.equal(normalizeWheelDeltaY(0, 0), 0);
});

runTest('discrete mouse Ctrl+Scroll notches step cleanly in 10% increments', () => {
  assert.equal(computeWheelZoomNext(100, -100, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 110);
  assert.equal(computeWheelZoomNext(100, 100, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 90);
  assert.equal(computeWheelZoomNext(103, -120, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 110);
  assert.equal(computeWheelZoomNext(103, 120, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 100);
  assert.equal(computeWheelZoomNext(200, -120, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 200);
  assert.equal(computeWheelZoomNext(50, 120, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP), 50);
});

runTest('precision touchpad pinch produces smooth fine-grained scaling', () => {
  const zIn = computeWheelZoomNext(100, -6, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP);
  assert.ok(zIn > 100 && zIn < 110, `expected smooth pinch-in between 101..109, got ${zIn}`);

  const zOut = computeWheelZoomNext(100, 6, 0, APP_ZOOM_MIN, APP_ZOOM_MAX, APP_ZOOM_STEP);
  assert.ok(zOut < 100 && zOut > 90, `expected smooth pinch-out between 91..99, got ${zOut}`);

  // Micro-pinch still nudges smoothly without deadzone lock
  const micro = computeWheelZoomNext(100, -1.5, 0, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX);
  assert.equal(micro, 101);
});

runTest('Notes zoom supports full 10%-400% range via wheel and pinch', () => {
  assert.equal(computeWheelZoomNext(10, 120, 0, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 10);
  assert.equal(computeWheelZoomNext(400, -120, 0, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 400);
  assert.equal(computePinchZoomNext(100, 3.5, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 350);
  assert.equal(computePinchZoomNext(100, 0.05, NOTES_ZOOM_MIN, NOTES_ZOOM_MAX), 10);
});

runTest('continuous canvas scale factor handles both trackpad pinch and mouse wheel notches', () => {
  const smoothIn = computeWheelScaleFactor(1.0, -5, 0, 0.15, 3.5);
  assert.ok(smoothIn > 1.0 && smoothIn < 1.08, `expected gentle pinch scale, got ${smoothIn}`);

  const notchIn = computeWheelScaleFactor(1.0, -120, 0, 0.15, 3.5);
  assert.ok(Math.abs(notchIn - 1.12) < 0.001, `expected 1.12 notch scale, got ${notchIn}`);

  const notchOut = computeWheelScaleFactor(1.0, 120, 0, 0.15, 3.5);
  assert.ok(Math.abs(notchOut - 1 / 1.12) < 0.001, `expected ~0.893 notch scale, got ${notchOut}`);
});

runTest('pointer-anchored scroll offset keeps logical point under cursor stationary', () => {
  // Logical point at (scrollLeft + pointerX) / prevScale = (200 + 300) / 1.0 = 500
  // At 200% zoom, logical 500 is at 1000px; minus pointerX 300px => scrollLeft = 700
  const anchored = computeAnchoredScrollOffset({
    prevZoom: 100,
    nextZoom: 200,
    scrollLeft: 200,
    scrollTop: 100,
    pointerOffsetX: 300,
    pointerOffsetY: 150,
  });
  assert.equal(anchored.scrollLeft, 700);
  assert.equal(anchored.scrollTop, 350);

  // Never returns negative scroll offsets
  const clamped = computeAnchoredScrollOffset({
    prevZoom: 200,
    nextZoom: 50,
    scrollLeft: 0,
    scrollTop: 0,
    pointerOffsetX: 100,
    pointerOffsetY: 100,
  });
  assert.equal(clamped.scrollLeft, 0);
  assert.equal(clamped.scrollTop, 0);
});

runTest('touch distance and midpoint helpers calculate accurately', () => {
  const p1 = { clientX: 10, clientY: 20 };
  const p2 = { clientX: 13, clientY: 24 };
  assert.equal(getTouchDistance(p1, p2), 5);
  assert.deepEqual(getTouchMidpoint(p1, p2), { x: 11.5, y: 22 });
});

runTest('Electron main & preload expose trusted zoom IPC and disable uncontrolled visual pinch', () => {
  const root = process.cwd();
  const mainSrc = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8');

  assert.ok(mainSrc.includes('setVisualZoomLevelLimits(1, 1)'), 'main.cjs must lock visual zoom limits');
  assert.ok(mainSrc.includes("ipcMain.handle('procurator:set-zoom-factor'"), 'main.cjs must expose set-zoom-factor IPC');
  assert.ok(mainSrc.includes("ipcMain.handle('procurator:get-zoom-factor'"), 'main.cjs must expose get-zoom-factor IPC');
  assert.ok(preloadSrc.includes('setZoomFactor:'), 'preload.cjs must expose setZoomFactor');
  assert.ok(preloadSrc.includes('getZoomFactor:'), 'preload.cjs must expose getZoomFactor');
});

runTest('All specialized local zoom surfaces declare data-zoom-surface="local" to prevent conflicts', () => {
  const root = process.cwd();
  const localSurfaceFiles = [
    'src/client/modules/NotesModule.tsx',
    'src/client/components/SafeNotesWorkspace.tsx',
    'src/client/components/tools/ComponentInlineNoteEditor.tsx',
    'src/client/components/bloc/BlocEditor2D.tsx',
    'src/client/components/bloc/BlocSpace3D.tsx',
    'src/client/components/AuthenticatedPdfViewer.tsx',
    'src/client/components/AuthenticatedFileViewerModal.tsx',
  ];
  for (const rel of localSurfaceFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(
      content.includes('data-zoom-surface="local"'),
      `${rel} must declare data-zoom-surface="local"`,
    );
  }
});

console.log(`\nAll ${passed} zoom tests passed!`);
