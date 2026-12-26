import React, { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ModuleId } from '../../shared/types';
import { sanitizeDiagnosticText } from '../../shared/startupStateMachine';

export type LazyModuleKey = Exclude<ModuleId, 'home'> | 'global-overlays';

export type ModuleLoadEventKind =
  | 'load_start'
  | 'load_complete'
  | 'load_failed'
  | 'load_timeout'
  | 'load_retry'
  | 'load_stale_ignored';

export interface ModuleLoadDiagnosticEvent {
  id: number;
  timestamp: string;
  kind: ModuleLoadEventKind;
  moduleId: string;
  attempt: number;
  navSeq: number;
  durationMs?: number;
  errorMessage?: string;
  chunkUrl?: string;
}

export interface ModuleLoadStatusSnapshot {
  moduleId: string;
  state: 'idle' | 'loading' | 'loaded' | 'failed' | 'timed_out';
  attempt: number;
  startedAt: number | null;
  completedAt: number | null;
  lastDurationMs: number | null;
  lastError: string | null;
  lastChunkUrl: string | null;
  generation: number;
}

export const MODULE_LOAD_TIMEOUT_MS = 10_000;
export const MAX_AUTO_TRANSIENT_RETRIES = 1;
const MAX_DIAGNOSTIC_EVENTS = 120;

export type LazyImporter<P = Record<string, unknown>> = () => Promise<{ default: ComponentType<P> }>;

const DEFAULT_MODULE_IMPORTERS: Record<LazyModuleKey, LazyImporter> = {
  'global-overlays': () =>
    import('../components/GlobalOverlays').then((m) => ({ default: m.GlobalOverlays as ComponentType<Record<string, unknown>> })),
  planner: () =>
    import('../modules/PlannerModule').then((m) => ({ default: m.PlannerModule as ComponentType<Record<string, unknown>> })),
  reminders: () =>
    import('../modules/RemindersModule').then((m) => ({ default: m.RemindersModule as ComponentType<Record<string, unknown>> })),
  notes: () =>
    import('../modules/NotesModule').then((m) => ({ default: m.NotesModule as ComponentType<Record<string, unknown>> })),
  bloc: () =>
    import('../modules/BlocModule').then((m) => ({ default: m.BlocModule as ComponentType<Record<string, unknown>> })),
  'study-hub': () =>
    import('../modules/StudyHubModule').then((m) => ({ default: m.StudyHubModule as ComponentType<Record<string, unknown>> })),
  projects: () =>
    import('../modules/ProjectsModule').then((m) => ({ default: m.ProjectsModule as ComponentType<Record<string, unknown>> })),
  'future-plans': () =>
    import('../modules/FuturePlansModule').then((m) => ({ default: m.FuturePlansModule as ComponentType<Record<string, unknown>> })),
  resources: () =>
    import('../modules/ResourcesModule').then((m) => ({ default: m.ResourcesModule as ComponentType<Record<string, unknown>> })),
  'tools-components': () =>
    import('../modules/ToolsComponentsModule').then((m) => ({ default: m.ToolsComponentsModule as ComponentType<Record<string, unknown>> })),
  'study-log': () =>
    import('../modules/StudyLogModule').then((m) => ({ default: m.StudyLogModule as ComponentType<Record<string, unknown>> })),
  'money-manager': () =>
    import('../modules/MoneyManagerModule').then((m) => ({ default: m.MoneyManagerModule as ComponentType<Record<string, unknown>> })),
  'other-skills': () =>
    import('../modules/OtherSkillsModule').then((m) => ({ default: m.OtherSkillsModule as ComponentType<Record<string, unknown>> })),
  'revision-review': () =>
    import('../modules/RevisionReviewModule').then((m) => ({ default: m.RevisionReviewModule as ComponentType<Record<string, unknown>> })),
  progress: () =>
    import('../modules/ProgressAnalyticsModule').then((m) => ({ default: m.ProgressAnalyticsModule as ComponentType<Record<string, unknown>> })),
  settings: () =>
    import('../modules/SettingsModule').then((m) => ({ default: m.SettingsModule as ComponentType<Record<string, unknown>> })),
};

function extractChunkUrlFromError(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/https?:\/\/[^\s'")]+\.(?:m?js|css)(?:\?[^\s'")]*)?/i) ||
    msg.match(/\/assets\/[^\s'")]+\.(?:m?js|css)(?:\?[^\s'")]*)?/i);
  return match ? match[0] : null;
}

function isLikelyTransientChunkError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('timed out')
  );
}

interface DesktopLoggerBridge {
  logModuleEvent?: (event: {
    kind: string;
    moduleId: string;
    attempt: number;
    durationMs?: number;
    errorMessage?: string;
    chunkUrl?: string | null;
  }) => Promise<boolean>;
}

function forwardDiagnosticToDesktop(event: ModuleLoadDiagnosticEvent): void {
  if (typeof window === 'undefined') return;
  const bridge = (window as unknown as { procuratorDesktop?: DesktopLoggerBridge }).procuratorDesktop;
  if (!bridge || typeof bridge.logModuleEvent !== 'function') return;
  if (event.kind === 'load_failed' || event.kind === 'load_timeout' || event.kind === 'load_retry') {
    void bridge
      .logModuleEvent({
        kind: event.kind,
        moduleId: event.moduleId,
        attempt: event.attempt,
        durationMs: event.durationMs,
        errorMessage: event.errorMessage,
        chunkUrl: event.chunkUrl ?? null,
      })
      .catch(() => {});
  }
}

export class ResilientModuleLoaderRegistry {
  private importers: Map<string, LazyImporter>;
  private lazyCache = new Map<string, { generation: number; component: LazyExoticComponent<ComponentType<Record<string, unknown>>> }>();
  private resolvedModules = new Map<string, { default: ComponentType<Record<string, unknown>> }>();
  private statuses = new Map<string, ModuleLoadStatusSnapshot>();
  private diagnostics: ModuleLoadDiagnosticEvent[] = [];
  private listeners = new Set<() => void>();
  private nextEventId = 1;
  private navSeq = 0;
  private activeModuleId: string = 'home';

  constructor(initialImporters: Record<string, LazyImporter> = DEFAULT_MODULE_IMPORTERS) {
    this.importers = new Map(Object.entries(initialImporters));
  }

  public setImporterForTest(moduleId: string, importer: LazyImporter): void {
    this.importers.set(moduleId, importer);
    this.lazyCache.delete(moduleId);
    this.resolvedModules.delete(moduleId);
    this.statuses.delete(moduleId);
    this.notify();
  }

  public resetForTest(importers: Record<string, LazyImporter> = DEFAULT_MODULE_IMPORTERS): void {
    this.importers = new Map(Object.entries(importers));
    this.lazyCache.clear();
    this.resolvedModules.clear();
    this.statuses.clear();
    this.diagnostics = [];
    this.nextEventId = 1;
    this.navSeq = 0;
    this.activeModuleId = 'home';
    this.notify();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  public beginNavigation(moduleId: string): number {
    this.navSeq += 1;
    this.activeModuleId = moduleId;
    return this.navSeq;
  }

  public getCurrentNavSeq(): number {
    return this.navSeq;
  }

  public getActiveModuleId(): string {
    return this.activeModuleId;
  }

  public isNavigationCurrent(seq: number): boolean {
    return seq === this.navSeq;
  }

  private getOrInitStatus(moduleId: string): ModuleLoadStatusSnapshot {
    let st = this.statuses.get(moduleId);
    if (!st) {
      st = {
        moduleId,
        state: 'idle',
        attempt: 0,
        startedAt: null,
        completedAt: null,
        lastDurationMs: null,
        lastError: null,
        lastChunkUrl: null,
        generation: 0,
      };
      this.statuses.set(moduleId, st);
    }
    return st;
  }

  private recordEvent(
    kind: ModuleLoadEventKind,
    moduleId: string,
    attempt: number,
    navSeq: number,
    extra?: { durationMs?: number; errorMessage?: string; chunkUrl?: string | null }
  ): ModuleLoadDiagnosticEvent {
    const cleanErr = extra?.errorMessage ? sanitizeDiagnosticText(extra.errorMessage) : undefined;
    const ev: ModuleLoadDiagnosticEvent = {
      id: this.nextEventId++,
      timestamp: new Date().toISOString(),
      kind,
      moduleId,
      attempt,
      navSeq,
      durationMs: extra?.durationMs,
      errorMessage: cleanErr,
      chunkUrl: extra?.chunkUrl || undefined,
    };
    this.diagnostics.push(ev);
    if (this.diagnostics.length > MAX_DIAGNOSTIC_EVENTS) {
      this.diagnostics.splice(0, this.diagnostics.length - MAX_DIAGNOSTIC_EVENTS);
    }

    if (kind === 'load_failed' || kind === 'load_timeout') {
      console.error(`[ModuleLoader] ${kind}`, {
        moduleId,
        attempt,
        durationMs: ev.durationMs,
        error: cleanErr,
        chunkUrl: ev.chunkUrl,
      });
    } else if (kind === 'load_retry') {
      console.warn(`[ModuleLoader] ${kind}`, { moduleId, attempt });
    } else if (kind === 'load_complete') {
      console.info(`[ModuleLoader] ${kind}`, { moduleId, attempt, durationMs: ev.durationMs });
    } else if (kind === 'load_start') {
      console.info(`[ModuleLoader] ${kind}`, { moduleId, attempt });
    }

    forwardDiagnosticToDesktop(ev);
    this.notify();
    return ev;
  }

  public recordTimeout(moduleId: string, elapsedMs: number): void {
    const st = this.getOrInitStatus(moduleId);
    if (st.state === 'loaded') return;
    st.state = 'timed_out';
    st.lastDurationMs = Math.round(elapsedMs);
    st.lastError =
      st.lastError ||
      `Module "${moduleId}" did not finish loading within ${Math.round(elapsedMs / 1000)}s. A dynamic chunk request may have stalled or failed.`;
    this.recordEvent('load_timeout', moduleId, Math.max(1, st.attempt), this.navSeq, {
      durationMs: Math.round(elapsedMs),
      errorMessage: st.lastError,
      chunkUrl: st.lastChunkUrl,
    });
  }

  /**
   * Explicitly invalidate a failed or stalled module's React.lazy wrapper so the next render
   * creates a brand-new React.lazy component and invokes a fresh dynamic import().
   * Never loops automatically — only invoked by explicit user retry.
   */
  public retryModule(moduleId: string): number {
    const st = this.getOrInitStatus(moduleId);
    st.generation += 1;
    st.state = 'idle';
    st.lastError = null;
    st.startedAt = null;
    this.lazyCache.delete(moduleId);
    this.resolvedModules.delete(moduleId);
    this.recordEvent('load_retry', moduleId, st.attempt + 1, this.navSeq);
    return st.generation;
  }

  public getStatus(moduleId: string): ModuleLoadStatusSnapshot {
    return { ...this.getOrInitStatus(moduleId) };
  }

  public getDiagnostics(moduleId?: string): ModuleLoadDiagnosticEvent[] {
    if (!moduleId) return [...this.diagnostics];
    return this.diagnostics.filter((e) => e.moduleId === moduleId);
  }

  public isModuleLoaded(moduleId: string): boolean {
    return this.resolvedModules.has(moduleId);
  }

  public getLazyComponent(
    moduleId: string,
    generation?: number
  ): LazyExoticComponent<ComponentType<Record<string, unknown>>> {
    const st = this.getOrInitStatus(moduleId);
    const effectiveGen = typeof generation === 'number' ? generation : st.generation;
    const cached = this.lazyCache.get(moduleId);
    if (cached && cached.generation === effectiveGen) {
      return cached.component;
    }

    const importer = this.importers.get(moduleId);
    if (!importer) {
      const missingErr = new Error(`Unknown lazy module "${moduleId}".`);
      const missingComp = lazy(() => Promise.reject(missingErr));
      return missingComp;
    }

    const component = lazy(async () => {
      const preResolved = this.resolvedModules.get(moduleId);
      if (preResolved) {
        return preResolved;
      }

      const loadStartNavSeq = this.navSeq;
      const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      st.attempt += 1;
      const currentAttempt = st.attempt;
      st.state = 'loading';
      st.startedAt = startTime;
      st.lastError = null;
      this.recordEvent('load_start', moduleId, currentAttempt, loadStartNavSeq);

      let lastErr: unknown = null;
      const maxInternalAttempts = 1 + MAX_AUTO_TRANSIENT_RETRIES;

      for (let subAttempt = 1; subAttempt <= maxInternalAttempts; subAttempt++) {
        try {
          const loadedMod = await importer();
          if (!loadedMod || typeof loadedMod.default !== 'function') {
            throw new Error(`Module "${moduleId}" resolved without a valid default React component export.`);
          }

          const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const durationMs = Math.max(0, Math.round(endTime - startTime));

          // Always cache a successfully loaded module chunk so returning to it is instant
          this.resolvedModules.set(moduleId, loadedMod);
          st.state = 'loaded';
          st.completedAt = endTime;
          st.lastDurationMs = durationMs;
          st.lastError = null;

          if (loadStartNavSeq !== this.navSeq && this.activeModuleId !== moduleId) {
            this.recordEvent('load_stale_ignored', moduleId, currentAttempt, loadStartNavSeq, { durationMs });
          } else {
            this.recordEvent('load_complete', moduleId, currentAttempt, loadStartNavSeq, { durationMs });
          }
          return loadedMod;
        } catch (err) {
          lastErr = err;
          const chunkUrl = extractChunkUrlFromError(err);
          const errMessage = err instanceof Error ? err.message : String(err || 'Module load failed');
          st.lastChunkUrl = chunkUrl;
          st.lastError = sanitizeDiagnosticText(errMessage);

          // Perform at most ONE bounded transient retry (350ms backoff) only for transient chunk/network errors,
          // and ONLY if this module has not been superseded by a newer generation.
          const canBoundedRetry =
            subAttempt < maxInternalAttempts &&
            isLikelyTransientChunkError(err) &&
            st.generation === effectiveGen;

          if (canBoundedRetry) {
            await new Promise((r) => setTimeout(r, 350));
            // If a failed chunk URL was detected in production, try a cache-revalidated HEAD/GET warm probe
            // before re-invoking the importer so Chromium refreshes a failed response.
            if (chunkUrl && typeof fetch === 'function') {
              try {
                await fetch(chunkUrl, { cache: 'reload', credentials: 'same-origin' });
              } catch {
                // ignore probe failure; importer retry will surface final error cleanly
              }
            }
            continue;
          }

          const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const durationMs = Math.max(0, Math.round(endTime - startTime));
          st.state = 'failed';
          st.completedAt = endTime;
          st.lastDurationMs = durationMs;

          // Evict rejected lazy wrapper so a future user retry or revisit does NOT stay stuck on cached rejection
          if (this.lazyCache.get(moduleId)?.generation === effectiveGen) {
            this.lazyCache.delete(moduleId);
          }

          this.recordEvent('load_failed', moduleId, currentAttempt, loadStartNavSeq, {
            durationMs,
            errorMessage: errMessage,
            chunkUrl,
          });
          throw err instanceof Error ? err : new Error(errMessage);
        }
      }

      throw lastErr instanceof Error ? lastErr : new Error(`Failed to load module "${moduleId}".`);
    });

    this.lazyCache.set(moduleId, { generation: effectiveGen, component });
    return component;
  }
}

export const moduleLoaderRegistry = new ResilientModuleLoaderRegistry();
