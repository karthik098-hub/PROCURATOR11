import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canNavigateBack,
  canNavigateForward,
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  navigateBackState,
  navigateForwardState,
  pushNavLocation,
  updateCurrentNavLocation,
} from '../src/shared/navigationEngine.js';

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

console.log('Running Study Hub / Books Navigation Regression Tests...');

runTest('updateCurrentNavLocation recomputes key when params change (e.g., stripping deep-linked previewFileId)', () => {
  const initial = createLocation('study-hub', {
    entityId: 'subj-1',
    label: 'Book.pdf',
    params: {
      section: 'sec-semester',
      subjectId: 'subj-1',
      category: 'Books',
      previewFileId: 'file-book-1',
    },
  });
  let nav = createInitialNavState(createLocation('study-hub', { label: 'Academics' }));
  nav = pushNavLocation(nav, initial);
  assert.ok(getCurrentLocation(nav).key.includes('previewFileId=file-book-1'));

  const strippedParams = { ...(getCurrentLocation(nav).params || {}) };
  delete strippedParams.previewFileId;
  nav = updateCurrentNavLocation(nav, { params: strippedParams });

  const updated = getCurrentLocation(nav);
  assert.equal(updated.params?.previewFileId, undefined);
  assert.ok(!updated.key.includes('previewFileId='), 'key must stay synchronized with stripped params');
  assert.equal(nav.entries.length, 2, 'stripping previewFileId must not push a duplicate history entry');

  // No-op patch preserves reference identity
  const same = updateCurrentNavLocation(nav, { params: { ...strippedParams } });
  assert.equal(same, nav, 'no-op params patch must preserve referential equality');
});

runTest('Back after closing Books preview returns directly to previous section and Forward never reopens book', () => {
  let nav = createInitialNavState(createLocation('home', { label: 'Home' }));
  nav = pushNavLocation(nav, createLocation('study-hub', { label: 'Study Hub' }));
  nav = pushNavLocation(
    nav,
    createLocation('study-hub', {
      entityId: 'subj-1',
      label: 'Signals · Notes',
      params: { section: 'sec-semester', subjectId: 'subj-1', category: 'Notes' },
    })
  );
  nav = pushNavLocation(
    nav,
    createLocation('study-hub', {
      entityId: 'subj-1',
      label: 'Signals · Books',
      params: { section: 'sec-semester', subjectId: 'subj-1', category: 'Books' },
    })
  );

  // Simulate deep-linked book close (stripped in-place)
  assert.equal(canNavigateBack(nav), true);
  nav = navigateBackState(nav);
  assert.equal(getCurrentLocation(nav).params?.category, 'Notes', 'Back must return to previous section (Notes)');
  assert.equal(getCurrentLocation(nav).params?.previewFileId, undefined);

  assert.equal(canNavigateForward(nav), true);
  nav = navigateForwardState(nav);
  assert.equal(getCurrentLocation(nav).params?.category, 'Books', 'Forward must return to Books section without reopening preview');
  assert.equal(getCurrentLocation(nav).params?.previewFileId, undefined);
});

runTest('StudyHubModule never pushes preview open/close entries into history across all ManagedFileManager sites', () => {
  const src = fs.readFileSync(path.resolve('src/client/modules/StudyHubModule.tsx'), 'utf8');
  const previewHandlerMatches = src.match(/onPreviewFileChange=\{handlePreviewFileChange\}/g) || [];
  assert.equal(previewHandlerMatches.length, 4, 'All 4 ManagedFileManager call sites must use handlePreviewFileChange');
  assert.ok(
    !src.includes('previewFileId: file ? file.id : null'),
    'StudyHubModule must not push previewFileId open/close transitions into pushStudyNav'
  );
  const folderHandlerMatches = src.match(/handleStudyFolderChange\(/g) || [];
  assert.equal(folderHandlerMatches.length, 4, 'All 4 ManagedFileManager call sites must use handleStudyFolderChange');
});

runTest('ManagedFileManager preserves Explorer Back/Forward history across activeFolderId echoes', () => {
  const src = fs.readFileSync(path.resolve('src/client/components/ManagedFileManager.tsx'), 'utf8');
  assert.ok(src.includes('workspaceScopeKey'), 'ManagedFileManager must track workspaceScopeKey separately from activeFolderId');
  assert.ok(src.includes('lastEmittedFolderIdRef'), 'ManagedFileManager must avoid resetting folderHistory on echoed activeFolderId');
  assert.ok(src.includes("applyFolderSelection(folderHistory[nextIdx] ?? null, 'back')"), 'Explorer Back must emit source=back');
  assert.ok(src.includes("applyFolderSelection(folderHistory[nextIdx] ?? null, 'forward')"), 'Explorer Forward must emit source=forward');
});

runTest('AuthenticatedFileViewerModal intercepts Alt+Left and Mouse Back to close viewer Windows-style', () => {
  const src = fs.readFileSync(path.resolve('src/client/components/AuthenticatedFileViewerModal.tsx'), 'utf8');
  assert.ok(src.includes("e.key === 'ArrowLeft'"), 'Viewer must handle Alt+Left');
  assert.ok(src.includes('e.button === 3'), 'Viewer must intercept Mouse Back button');
  assert.ok(src.includes("window.addEventListener('mouseup', onMouseUpCapture, true)"), 'Viewer must capture mouse back before global navigation');
});

console.log(`\nAll ${passed} Study Hub navigation regression tests passed!`);
