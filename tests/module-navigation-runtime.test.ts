import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ModuleId } from '../src/shared/types';
import {
  createInitialNavState,
  createLocation,
  getCurrentLocation,
  pushNavLocation,
  type NavHistoryState,
} from '../src/shared/navigationEngine';
import {
  applyBackgroundTabSuspension,
  syncTabsWithActiveLocation,
} from '../src/shared/tabNavigationEngine';
import type { TabItem } from '../src/shared/tabTypes';
import {
  MAX_AUTO_TRANSIENT_RETRIES,
  MODULE_LOAD_TIMEOUT_MS,
  ResilientModuleLoaderRegistry,
  type LazyImporter,
} from '../src/client/services/moduleLoader';
import { ModuleErrorBoundary, ModuleLoadingFallback } from '../src/client/components/ModuleLoadGuard';

const ALL_MODULES: ModuleId[] = [
  'home',
  'planner',
  'reminders',
  'notes',
  'bloc',
  'study-hub',
  'projects',
  'future-plans',
  'resources',
  'tools-components',
  'study-log',
  'money-manager',
  'other-skills',
  'revision-review',
  'progress',
  'settings',
];

const LAZY_MODULES: Exclude<ModuleId, 'home'>[] = ALL_MODULES.filter(
  (m): m is Exclude<ModuleId, 'home'> => m !== 'home'
);

const MODULE_LABELS: Record<ModuleId, string> = {
  home: 'Home',
  planner: 'Planner',
  reminders: 'Reminders',
  notes: 'Notes',
  bloc: 'Bloc',
  'study-hub': 'Academics',
  projects: 'Projects',
  'future-plans': 'Future Plans',
  resources: 'Resources',
  'tools-components': 'Tools & Components',
  'study-log': 'Activity Log',
  'money-manager': 'Money Manager',
  'other-skills': 'Other Skills',
  'revision-review': 'Revision & Review',
  progress: 'Progress',
  settings: 'Settings',
};

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    failed += 1;
  }
}

async function resolveLazyPayload(lazyComp: unknown): Promise<{ default: React.ComponentType<Record<string, unknown>> }> {
  // React 19 lazy exotic component stores _init and _payload internally
  const comp = lazyComp as { _init?: (payload: unknown) => unknown; _payload?: unknown };
  assert.equal(typeof comp._init, 'function', 'expected React.lazy exotic component');
  try {
    const resolved = comp._init!(comp._payload);
    return { default: resolved as React.ComponentType<Record<string, unknown>> };
  } catch (thrown) {
    if (thrown && typeof (thrown as Promise<unknown>).then === 'function') {
      const mod = (await thrown) as { default: React.ComponentType<Record<string, unknown>> };
      return mod;
    }
    throw thrown;
  }
}

async function waitForHealth(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; dbConnected?: boolean };
        if (data.ok && data.dbConnected) return;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Production server on port ${port} did not become healthy within ${timeoutMs}ms`);
}

async function main() {
  console.log('=== Procurator Module Navigation, Loading Recovery & Production Runtime Suite ===');

  await test('MOD-01: All 15 lazy modules start unloaded (no eager loading), resolve cleanly, log start/complete/duration, and cache for return visits', async () => {
    const importCalls = new Map<string, number>();
    const fakeImporters: Record<string, LazyImporter> = {};
    for (const mod of LAZY_MODULES) {
      fakeImporters[mod] = async () => {
        importCalls.set(mod, (importCalls.get(mod) || 0) + 1);
        await new Promise((r) => setTimeout(r, 2));
        const Dummy: React.FC = () => React.createElement('div', { 'data-mod': mod }, mod);
        return { default: Dummy };
      };
    }

    const registry = new ResilientModuleLoaderRegistry(fakeImporters);
    for (const mod of LAZY_MODULES) {
      assert.equal(registry.isModuleLoaded(mod), false, `module ${mod} must not be eagerly loaded`);
    }

    for (const mod of LAZY_MODULES) {
      registry.beginNavigation(mod);
      const lazyComp = registry.getLazyComponent(mod);
      const resolved = await resolveLazyPayload(lazyComp);
      assert.equal(typeof resolved.default, 'function');
      assert.equal(registry.isModuleLoaded(mod), true);

      const status = registry.getStatus(mod);
      assert.equal(status.state, 'loaded');
      assert.equal(status.attempt, 1);
      assert.equal(typeof status.lastDurationMs, 'number');
      assert.equal(status.lastError, null);
    }

    // Returning to already-loaded modules hits cache without re-invoking dynamic import
    for (const mod of LAZY_MODULES) {
      registry.beginNavigation(mod);
      const lazyComp = registry.getLazyComponent(mod);
      await resolveLazyPayload(lazyComp);
      assert.equal(importCalls.get(mod), 1, `returning to ${mod} must reuse cached resolved module`);
    }

    const diag = registry.getDiagnostics();
    assert.ok(diag.filter((e) => e.kind === 'load_start').length === LAZY_MODULES.length);
    assert.ok(diag.filter((e) => e.kind === 'load_complete').length === LAZY_MODULES.length);
  });

  await test('MOD-02: 100 consecutive module switches & stale async navigation guard maintain 100% tab/module consistency', async () => {
    const fakeImporters: Record<string, LazyImporter> = {};
    let resolveSlowNotes!: (val: { default: React.ComponentType<Record<string, unknown>> }) => void;

    for (const mod of LAZY_MODULES) {
      if (mod === 'notes') {
        fakeImporters[mod] = () =>
          new Promise((resolve) => {
            resolveSlowNotes = resolve;
          });
      } else {
        fakeImporters[mod] = async () => ({
          default: () => React.createElement('div', null, mod),
        });
      }
    }

    const registry = new ResilientModuleLoaderRegistry(fakeImporters);

    // Trigger slow load of Notes, then immediately switch away to Projects before Notes finishes
    const seq1 = registry.beginNavigation('notes');
    const slowNotesLazy = registry.getLazyComponent('notes');
    const slowPromise = resolveLazyPayload(slowNotesLazy);

    const seq2 = registry.beginNavigation('projects');
    assert.equal(registry.isNavigationCurrent(seq1), false, 'older navigation must be marked stale');
    assert.equal(registry.isNavigationCurrent(seq2), true, 'newer navigation must be current');
    await resolveLazyPayload(registry.getLazyComponent('projects'));

    // Now finish the older Notes import — it must log load_stale_ignored and NOT hijack activeModuleId
    resolveSlowNotes({ default: () => React.createElement('div', null, 'notes') });
    await slowPromise;
    assert.equal(registry.getActiveModuleId(), 'projects', 'stale async load must never override active module');
    assert.ok(
      registry.getDiagnostics('notes').some((e) => e.kind === 'load_stale_ignored'),
      'stale async completion must be logged as load_stale_ignored'
    );

    // Now perform 100 consecutive module switches across all 16 modules on a live tab + history model
    let tabs: TabItem[] = [
      {
        id: 'tab-1',
        title: 'Home',
        moduleId: 'home',
        location: createLocation('home', { label: 'Home' }),
        isPinned: true,
        isSuspended: false,
        lastActiveAt: Date.now(),
      },
    ];
    let history: NavHistoryState = createInitialNavState(tabs[0].location);
    const activeTabId = 'tab-1';

    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
      const targetMod = ALL_MODULES[i % ALL_MODULES.length];
      registry.beginNavigation(targetMod);
      const loc = createLocation(targetMod, { label: MODULE_LABELS[targetMod] });
      history = pushNavLocation(history, loc);
      const current = getCurrentLocation(history);
      tabs = applyBackgroundTabSuspension(
        syncTabsWithActiveLocation(tabs, activeTabId, current, MODULE_LABELS),
        activeTabId
      );

      assert.equal(tabs.length, 1, 'normal module navigation must never spawn extra tabs');
      assert.equal(tabs[0].moduleId, targetMod);
      assert.equal(current.moduleId, targetMod);
      assert.equal(tabs[0].title, MODULE_LABELS[targetMod]);

      if (targetMod !== 'home') {
        const comp = registry.getLazyComponent(targetMod);
        const modRes = await resolveLazyPayload(comp);
        assert.equal(typeof modRes.default, 'function');
      }
    }
    const elapsedMs = Math.round(performance.now() - t0);
    console.log(`    [metric] 100 consecutive in-process module switches completed in ${elapsedMs}ms`);
  });

  await test('MOD-03: Deliberately failed module import stops after bounded retry (no infinite loop) and genuinely recovers on user Retry Loading', async () => {
    let callCount = 0;
    let shouldFail = true;

    const registry = new ResilientModuleLoaderRegistry({
      projects: async () => {
        callCount += 1;
        if (shouldFail) {
          throw new Error('Failed to fetch dynamically imported module: http://127.0.0.1:3000/assets/ProjectsModule-FAIL.js');
        }
        return { default: () => React.createElement('div', null, 'Projects Recovered') };
      },
    });

    registry.beginNavigation('projects');
    const firstLazy = registry.getLazyComponent('projects');

    let caughtError: Error | null = null;
    try {
      await resolveLazyPayload(firstLazy);
    } catch (err) {
      caughtError = err as Error;
    }

    assert.ok(caughtError, 'deliberately failed module must reject');
    assert.equal(
      callCount,
      1 + MAX_AUTO_TRANSIENT_RETRIES,
      'must run at most 1 bounded transient retry and NEVER enter an infinite automatic retry loop'
    );
    const failedStatus = registry.getStatus('projects');
    assert.equal(failedStatus.state, 'failed');
    assert.equal(failedStatus.lastChunkUrl, 'http://127.0.0.1:3000/assets/ProjectsModule-FAIL.js');

    // Now unblock chunk delivery and invoke explicit user Retry Loading
    shouldFail = false;
    const nextGen = registry.retryModule('projects');
    assert.equal(nextGen, 1);

    const freshLazy = registry.getLazyComponent('projects', nextGen);
    assert.notEqual(
      freshLazy,
      firstLazy,
      'Retry Loading MUST create a brand-new React.lazy component instead of reusing the cached rejected wrapper'
    );

    const recovered = await resolveLazyPayload(freshLazy);
    assert.equal(typeof recovered.default, 'function');
    assert.equal(registry.getStatus('projects').state, 'loaded');
    assert.ok(registry.getDiagnostics('projects').some((e) => e.kind === 'load_retry'));
    assert.ok(registry.getDiagnostics('projects').some((e) => e.kind === 'load_complete'));
  });

  await test('MOD-04: 10-second hung module watchdog records timeout, renders recovery actions, and recovers on retry', async () => {
    assert.equal(MODULE_LOAD_TIMEOUT_MS, 10_000, 'default loading recovery watchdog must be 10 seconds');

    let hung = true;
    const registry = new ResilientModuleLoaderRegistry({
      notes: () => {
        if (hung) {
          return new Promise(() => {
            // deliberately never resolves
          });
        }
        return Promise.resolve({ default: () => React.createElement('div', null, 'Notes Loaded') });
      },
    });

    registry.beginNavigation('notes');
    const hungLazy = registry.getLazyComponent('notes');
    // Kick off lazy payload so state enters 'loading'
    const hungComp = hungLazy as unknown as { _init: (p: unknown) => unknown; _payload: unknown };
    try {
      hungComp._init(hungComp._payload);
    } catch {
      // React.lazy throws pending Promise while loading
    }
    assert.equal(registry.getStatus('notes').state, 'loading');

    // Simulate 10-second watchdog firing
    registry.recordTimeout('notes', MODULE_LOAD_TIMEOUT_MS);
    assert.equal(registry.getStatus('notes').state, 'timed_out');
    assert.ok(registry.getDiagnostics('notes').some((e) => e.kind === 'load_timeout'));

    // Verify normal initial fallback markup renders unobtrusive "Loading module..."
    const initialHtml = renderToStaticMarkup(
      React.createElement(ModuleLoadingFallback, {
        moduleId: 'notes',
        tabId: 'tab-1',
        registry,
        onRetry: () => {},
        onReturnHome: () => {},
      })
    );
    assert.ok(initialHtml.includes('Loading module...'));

    // Verify ModuleErrorBoundary renders all 3 required recovery actions when an error is active
    const boundary = new ModuleErrorBoundary({
      moduleId: 'notes',
      tabId: 'tab-1',
      registry,
      onGoSafeHome: () => {},
      children: React.createElement('div', null, 'ok'),
    });
    (boundary as unknown as { state: Record<string, unknown> }).state = {
      error: new Error('Chunk load failed'),
      componentStack: 'at NotesModule',
      showDetails: true,
      retryCount: 1,
    };
    const errorHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
    assert.ok(errorHtml.includes('Retry Loading'), 'recovery UI must include Retry Loading');
    assert.ok(errorHtml.includes('Return to Home'), 'recovery UI must include Return to Home');
    assert.ok(errorHtml.includes('Hide Error Details') || errorHtml.includes('View Error Details'), 'recovery UI must include View Error Details');
    assert.ok(errorHtml.includes('Chunk load failed'), 'details panel must display diagnostic error');

    // Now unblock and verify explicit retry recovers from hung load
    hung = false;
    const gen = registry.retryModule('notes');
    const recovered = await resolveLazyPayload(registry.getLazyComponent('notes', gen));
    assert.equal(typeof recovered.default, 'function');
    assert.equal(registry.getStatus('notes').state, 'loaded');
  });

  await test('MOD-05: Background tab LRU suspension suspends stale clean tabs while preserving unsaved work and restoring cleanly', () => {
    const makeTab = (
      id: string,
      mod: ModuleId,
      lastActiveAt: number,
      hasUnsavedChanges = false
    ): TabItem => ({
      id,
      title: MODULE_LABELS[mod],
      moduleId: mod,
      location: createLocation(mod, { label: MODULE_LABELS[mod] }),
      isPinned: id === 'tab-1',
      isSuspended: false,
      lastActiveAt,
      hasUnsavedChanges,
    });

    const tabs: TabItem[] = [
      makeTab('tab-1', 'home', 100), // oldest clean
      makeTab('tab-2', 'notes', 200, true), // old BUT has unsaved edits -> MUST stay live!
      makeTab('tab-3', 'projects', 300), // 2nd oldest clean -> should suspend
      makeTab('tab-4', 'planner', 400), // top-3 MRU -> stay live
      makeTab('tab-5', 'study-hub', 500), // top-3 MRU -> stay live
      makeTab('tab-6', 'bloc', 600), // top-3 MRU -> stay live
      makeTab('tab-7', 'settings', 700), // active -> MUST stay live
    ];

    const suspended = applyBackgroundTabSuspension(tabs, 'tab-7', 3);
    const byId = new Map(suspended.map((t) => [t.id, t]));

    assert.equal(byId.get('tab-7')!.isSuspended, false, 'active tab must never suspend');
    assert.equal(byId.get('tab-2')!.isSuspended, false, 'tab with unsaved changes must never suspend');
    assert.equal(byId.get('tab-6')!.isSuspended, false, 'MRU #1 background tab stays live');
    assert.equal(byId.get('tab-5')!.isSuspended, false, 'MRU #2 background tab stays live');
    assert.equal(byId.get('tab-4')!.isSuspended, false, 'MRU #3 background tab stays live');
    assert.equal(byId.get('tab-3')!.isSuspended, true, 'older clean background tab suspends to free RAM/CPU');
    assert.equal(byId.get('tab-1')!.isSuspended, true, 'oldest clean background tab suspends to free RAM/CPU');
    assert.equal(byId.get('tab-3')!.location.moduleId, 'projects', 'suspended tab retains full location state');

    // Switching back to suspended tab-3 wakes it immediately
    const woken = applyBackgroundTabSuspension(
      suspended.map((t) => (t.id === 'tab-3' ? { ...t, isSuspended: false, lastActiveAt: 800 } : t)),
      'tab-3',
      3
    );
    assert.equal(woken.find((t) => t.id === 'tab-3')!.isSuspended, false);
  });

  await test('MOD-06: Production dist/server.cjs serves offline assets, consolidated chunks, no-store index.html, and survives 100 consecutive switches + SSE stream', async () => {
    const distDir = path.resolve('dist');
    const serverBundle = path.join(distDir, 'server.cjs');
    const assetsDir = path.join(distDir, 'assets');
    assert.ok(fs.existsSync(serverBundle), 'dist/server.cjs must exist (run npm run build:all first)');
    assert.ok(fs.existsSync(assetsDir), 'dist/assets must exist');

    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    const tinyIconChunksUnder1KB = jsFiles.filter(
      (f) =>
        // React's JSX helper and our custom Bloc SVG are shared separately from Lucide.
        !/^(?:jsx-runtime|BlocIcon)-[\w-]+\.js$/.test(f) &&
        !f.startsWith('__vite-') &&
        !f.startsWith('rolldown-runtime') &&
        fs.statSync(path.join(assetsDir, f)).size < 1024
    );

    // Verify true lazy code-splitting (all major lazy modules are separate chunks, NOT eagerly merged into index)
    const expectedLazyPrefixes = [
      'PlannerModule',
      'RemindersModule',
      'NotesModule',
      'BlocModule',
      'StudyHubModule',
      'ProjectsModule',
      'FuturePlansModule',
      'ResourcesModule',
      'ToolsComponentsModule',
      'StudyLogModule',
      'MoneyManagerModule',
      'OtherSkillsModule',
      'RevisionReviewModule',
      'ProgressAnalyticsModule',
      'SettingsModule',
    ];
    for (const prefix of expectedLazyPrefixes) {
      const found = jsFiles.some((f) => f.startsWith(`${prefix}-`));
      assert.ok(found, `Expected dedicated lazy chunk for ${prefix} in dist/assets/`);
    }
    assert.ok(
      jsFiles.some((f) => f.startsWith('lucide-icons-')),
      'Expected consolidated lucide-icons chunk in dist/assets/'
    );
    assert.equal(
      tinyIconChunksUnder1KB.length,
      0,
      `Expected 0 tiny <1KB icon chunks after consolidation, found: ${tinyIconChunksUnder1KB.join(', ')}`
    );

    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-nav-prod-'));
    const port = 34000 + Math.floor(Math.random() * 5000);
    let proc: ChildProcess | null = null;
    const sseAbort = new AbortController();

    try {
      proc = spawn(process.execPath, [serverBundle], {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: String(port),
          PROCURATOR_HOST: '127.0.0.1',
          PROCURATOR_DATA_DIR: tmpDataDir,
          PROCURATOR_DIST_DIR: distDir,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      await waitForHealth(port);

      // Verify index.html has strict no-store cache headers
      const indexRes = await fetch(`http://127.0.0.1:${port}/`);
      assert.equal(indexRes.status, 200);
      const indexCache = indexRes.headers.get('cache-control') || '';
      assert.ok(indexCache.includes('no-store'), `index.html must send no-store Cache-Control, got: ${indexCache}`);
      const indexHtml = await indexRes.text();
      assert.ok(indexHtml.includes('/assets/index-'), 'index.html must reference root-relative /assets/index-*.js');

      // Open a live persistent SSE stream (simulating live GUI + tray reconnect)
      const sseRes = await fetch(`http://127.0.0.1:${port}/api/events/stream?sinceSeq=0`, {
        headers: { Accept: 'text/event-stream' },
        signal: sseAbort.signal,
      });
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const firstFrame = await reader.read();
      assert.ok(!firstFrame.done && firstFrame.value && firstFrame.value.length > 0, 'SSE must flush initial connected event immediately');

      // Fetch every single lazy module chunk + verify MIME & immutable cache header
      const moduleChunkFiles = expectedLazyPrefixes.map(
        (prefix) => jsFiles.find((f) => f.startsWith(`${prefix}-`))!
      );

      const coldStart = performance.now();
      for (const file of moduleChunkFiles) {
        const res = await fetch(`http://127.0.0.1:${port}/assets/${file}`);
        assert.equal(res.status, 200, `chunk ${file} must return 200`);
        const ct = res.headers.get('content-type') || '';
        assert.ok(ct.includes('javascript'), `chunk ${file} must have JS MIME type, got: ${ct}`);
        const cc = res.headers.get('cache-control') || '';
        assert.ok(cc.includes('immutable'), `chunk ${file} must have immutable cache header, got: ${cc}`);
        await res.text();
      }
      const coldMs = Math.round(performance.now() - coldStart);

      // Perform 100 consecutive module chunk loads while SSE stream is active + simulate tray disconnect/reconnect halfway
      const stressStart = performance.now();
      for (let i = 0; i < 100; i++) {
        if (i === 50) {
          // Simulate tray hide/restore SSE reconnect
          sseAbort.abort();
          const reconnectCtrl = new AbortController();
          const sse2 = await fetch(`http://127.0.0.1:${port}/api/events/stream?sinceSeq=0`, {
            headers: { Accept: 'text/event-stream' },
            signal: reconnectCtrl.signal,
          });
          assert.equal(sse2.status, 200);
          const r2 = sse2.body!.getReader();
          const frame2 = await r2.read();
          assert.ok(!frame2.done);
          reconnectCtrl.abort();
        }
        const chunkFile = moduleChunkFiles[i % moduleChunkFiles.length];
        const res = await fetch(`http://127.0.0.1:${port}/assets/${chunkFile}`);
        assert.equal(res.status, 200);
        await res.arrayBuffer();
      }
      const stressMs = Math.round(performance.now() - stressStart);

      console.log(
        `    [metric] Production bundle: jsChunks=${jsFiles.length}, tinyIconChunksUnder1KB=${tinyIconChunksUnder1KB.length}, coldAll15Ms=${coldMs}ms, 100SwitchesProdMs=${stressMs}ms (avg ${(stressMs / 100).toFixed(2)}ms)`
      );
    } finally {
      sseAbort.abort();
      if (proc && !proc.killed) {
        proc.kill();
      }
      await new Promise((r) => setTimeout(r, 150));
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  console.log(`Module Navigation Runtime Suite Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
