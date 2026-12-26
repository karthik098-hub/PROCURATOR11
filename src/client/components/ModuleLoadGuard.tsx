import React, { useEffect, useState } from 'react';
import {
  MODULE_LOAD_TIMEOUT_MS,
  moduleLoaderRegistry,
  type ModuleLoadDiagnosticEvent,
  type ResilientModuleLoaderRegistry,
} from '../services/moduleLoader';
import { sanitizeDiagnosticText } from '../../shared/startupStateMachine';

export interface ModuleLoadingFallbackProps {
  moduleId: string;
  tabId?: string;
  attempt?: number;
  timeoutMs?: number;
  registry?: ResilientModuleLoaderRegistry;
  onRetry: () => void;
  onReturnHome: () => void;
}

/**
 * Drop-in Suspense fallback for lazy modules:
 * - Renders the minimal "Loading module..." indicator during normal fast loads (< 10 seconds).
 * - Automatically transitions to an actionable, theme-native recovery card if loading exceeds
 *   timeoutMs (default 10,000 ms), preventing permanent loading-screen freezes.
 */
export const ModuleLoadingFallback: React.FC<ModuleLoadingFallbackProps> = ({
  moduleId,
  tabId,
  attempt = 1,
  timeoutMs = MODULE_LOAD_TIMEOUT_MS,
  registry = moduleLoaderRegistry,
  onRetry,
  onReturnHome,
}) => {
  const [timedOut, setTimedOut] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    setTimedOut(false);
    setElapsedMs(0);
    setShowDetails(false);
    const startedAt = Date.now();

    const timer = window.setTimeout(() => {
      const elapsed = Date.now() - startedAt;
      setElapsedMs(elapsed);
      setTimedOut(true);
      registry.recordTimeout(moduleId, elapsed);
    }, timeoutMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [moduleId, attempt, timeoutMs, registry]);

  if (!timedOut) {
    return (
      <div
        className="flex items-center justify-center h-40 text-xs"
        style={{ color: 'var(--pr-text-muted)' }}
        data-testid="module-loading-indicator"
        data-module-id={moduleId}
      >
        Loading module...
      </div>
    );
  }

  const status = registry.getStatus(moduleId);
  const recentEvents: ModuleLoadDiagnosticEvent[] = registry.getDiagnostics(moduleId).slice(-6);

  return (
    <div className="p-6 max-w-2xl mx-auto" data-testid="module-loading-timeout-recovery" data-module-id={moduleId}>
      <div
        role="alert"
        className="rounded-xl border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--pr-panel-bg)',
          borderColor: 'var(--pr-border)',
          color: 'var(--pr-text-primary)',
        }}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
            This module is taking longer than expected to load
          </h2>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
            Your notes, files, and workspace data are intact and untouched. You can retry loading this module, return to Home, or inspect diagnostic details.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRetry}
            className="pr-btn pr-btn-primary text-xs px-3 py-1.5"
            data-testid="module-recovery-retry"
          >
            Retry Loading
          </button>
          <button
            type="button"
            onClick={onReturnHome}
            className="pr-btn text-xs px-3 py-1.5"
            data-testid="module-recovery-home"
          >
            Return to Home
          </button>
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="pr-btn text-xs px-3 py-1.5"
            aria-expanded={showDetails}
            data-testid="module-recovery-details-toggle"
          >
            {showDetails ? 'Hide Error Details' : 'View Error Details'}
          </button>
        </div>

        {showDetails && (
          <div
            className="rounded-lg border p-3 font-mono text-[11px] space-y-1.5 select-text overflow-x-auto"
            style={{
              backgroundColor: 'var(--pr-panel-alt-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            data-testid="module-recovery-details"
          >
            <div>
              Module: {moduleId}
              {tabId ? ` · Tab: ${tabId}` : ''} · Attempt: {Math.max(attempt, status.attempt)} · Elapsed:{' '}
              {Math.max(1, Math.round(elapsedMs / 1000))}s
            </div>
            <div>State: {status.state}</div>
            {status.lastChunkUrl && <div>Chunk: {status.lastChunkUrl}</div>}
            {status.lastError && (
              <div style={{ color: 'var(--pr-error)' }}>{sanitizeDiagnosticText(status.lastError)}</div>
            )}
            {recentEvents.length > 0 && (
              <div className="pt-1 border-t space-y-0.5" style={{ borderColor: 'var(--pr-border)' }}>
                <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Recent Load Events:
                </div>
                {recentEvents.map((ev) => (
                  <div key={ev.id}>
                    [{ev.timestamp}] {ev.kind} (attempt #{ev.attempt}
                    {typeof ev.durationMs === 'number' ? `, ${ev.durationMs}ms` : ''})
                    {ev.errorMessage ? ` — ${ev.errorMessage}` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

function extractFirstComponentName(componentStack?: string): string | undefined {
  if (!componentStack) return undefined;
  const match = componentStack.match(/\bat\s+([A-Za-z0-9_$.]+)/);
  return match ? match[1] : undefined;
}

export interface ModuleErrorBoundaryProps {
  moduleId: string;
  tabId?: string;
  retryGeneration?: number;
  registry?: ResilientModuleLoaderRegistry;
  onRetryModule?: () => void;
  onGoSafeHome: () => void;
  children: React.ReactNode;
}

interface ModuleErrorBoundaryState {
  error: Error | null;
  componentStack?: string;
  showDetails: boolean;
  retryCount: number;
}

export class ModuleErrorBoundary extends React.Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props);
    this.state = {
      error: null,
      componentStack: undefined,
      showDetails: false,
      retryCount: 0,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ModuleErrorBoundaryState> {
    return { error };
  }

  componentDidUpdate(prevProps: ModuleErrorBoundaryProps): void {
    if (
      (prevProps.moduleId !== this.props.moduleId || prevProps.retryGeneration !== this.props.retryGeneration) &&
      this.state.error
    ) {
      this.setState({ error: null, componentStack: undefined, showDetails: false });
    }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    const cleanStack = sanitizeDiagnosticText((errorInfo?.componentStack || '').trim()).slice(0, 1200);
    const componentName = extractFirstComponentName(cleanStack) || this.props.moduleId;
    console.error('[ModuleBoundary] Isolated module load/render failure:', {
      moduleId: this.props.moduleId,
      tabId: this.props.tabId,
      component: componentName,
      operation: 'module_render',
      message: sanitizeDiagnosticText(error.message || 'Unknown render error'),
    });
    this.setState({ componentStack: cleanStack || undefined });
  }

  private handleRetry = () => {
    const registry = this.props.registry || moduleLoaderRegistry;
    if (this.props.onRetryModule) {
      this.props.onRetryModule();
    } else if (this.props.moduleId !== 'home') {
      registry.retryModule(this.props.moduleId);
    }
    this.setState((prev) => ({
      error: null,
      componentStack: undefined,
      showDetails: false,
      retryCount: prev.retryCount + 1,
    }));
  };

  render() {
    if (this.state.error) {
      const registry = this.props.registry || moduleLoaderRegistry;
      const componentName = extractFirstComponentName(this.state.componentStack) || this.props.moduleId;
      const status = registry.getStatus(this.props.moduleId);
      const recentEvents = registry.getDiagnostics(this.props.moduleId).slice(-6);

      return (
        <div
          className="p-6 max-w-2xl mx-auto"
          data-testid="module-error-recovery"
          data-module-id={this.props.moduleId}
        >
          <div
            role="alert"
            className="rounded-xl border p-5 space-y-4"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <div className="space-y-1">
              <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                This module could not be loaded
              </h2>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                Your notes, files, and workspace data are intact and have not been modified or deleted. You can retry loading this module, return to Home, or inspect diagnostic details.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="pr-btn pr-btn-primary text-xs px-3 py-1.5"
                data-testid="module-error-retry"
              >
                Retry Loading
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null, componentStack: undefined, showDetails: false });
                  this.props.onGoSafeHome();
                }}
                className="pr-btn text-xs px-3 py-1.5"
                data-testid="module-error-home"
              >
                Return to Home
              </button>
              <button
                type="button"
                onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                className="pr-btn text-xs px-3 py-1.5"
                aria-expanded={this.state.showDetails}
                data-testid="module-error-details-toggle"
              >
                {this.state.showDetails ? 'Hide Error Details' : 'View Error Details'}
              </button>
            </div>

            {this.state.showDetails && (
              <div
                className="rounded-lg border p-3 font-mono text-[11px] space-y-1.5 select-text overflow-x-auto"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-secondary)',
                }}
                data-testid="module-error-details"
              >
                <div>
                  Module: {this.props.moduleId} · Component: {componentName}
                  {this.props.tabId ? ` · Tab: ${this.props.tabId}` : ''} · Retries: {this.state.retryCount}
                </div>
                <div style={{ color: 'var(--pr-error)' }}>
                  {sanitizeDiagnosticText(this.state.error.message || 'Module load/render error')}
                </div>
                {status.lastChunkUrl && <div>Chunk: {status.lastChunkUrl}</div>}
                {this.state.componentStack && (
                  <pre className="whitespace-pre-wrap text-[10px] opacity-80 pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                    {this.state.componentStack}
                  </pre>
                )}
                {recentEvents.length > 0 && (
                  <div className="pt-1 border-t space-y-0.5" style={{ borderColor: 'var(--pr-border)' }}>
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Recent Load Events:
                    </div>
                    {recentEvents.map((ev) => (
                      <div key={ev.id}>
                        [{ev.timestamp}] {ev.kind} (attempt #{ev.attempt}
                        {typeof ev.durationMs === 'number' ? `, ${ev.durationMs}ms` : ''})
                        {ev.errorMessage ? ` — ${ev.errorMessage}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <React.Fragment key={`${this.props.moduleId}-${this.props.retryGeneration ?? 0}-${this.state.retryCount}`}>
        {this.props.children}
      </React.Fragment>
    );
  }
}
