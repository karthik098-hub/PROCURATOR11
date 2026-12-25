import React, { useState } from 'react';
import { AlertTriangle, Copy, Check, FileText, FolderOpen, Power, RotateCcw } from 'lucide-react';
import { ProcuratorLogo } from './ProcuratorLogo';
import { PROCURATOR_APP_NAME } from '../../shared/branding';
import {
  sanitizeDiagnosticText,
  type DesktopDiagnosticsPayload,
  type StartupFailureInfo,
} from '../../shared/startupStateMachine';
import { APP_VERSION } from '../../shared/version';

interface StartupRecoveryScreenProps {
  failure: StartupFailureInfo;
  safeMode?: boolean;
  onRetry: () => void;
  onOpenSafeView?: () => void;
}

interface DesktopRecoveryBridge {
  isDesktop?: boolean;
  openDataFolder?: () => Promise<boolean>;
  closeApp?: () => Promise<boolean>;
  retryStartup?: () => Promise<boolean>;
  getDiagnostics?: () => Promise<DesktopDiagnosticsPayload>;
}

export const StartupRecoveryScreen: React.FC<StartupRecoveryScreenProps> = ({
  failure,
  safeMode = false,
  onRetry,
  onOpenSafeView,
}) => {
  const [retrying, setRetrying] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagText, setDiagText] = useState<string | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [copied, setCopied] = useState(false);

  const desktopApi = (typeof window !== 'undefined'
    ? (window as unknown as { procuratorDesktop?: DesktopRecoveryBridge }).procuratorDesktop
    : undefined);

  const elapsedSeconds = Math.max(1, Math.round((failure.elapsedMs || 0) / 1000));

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      onRetry();
    } finally {
      setTimeout(() => setRetrying(false), 600);
    }
  };

  const handleToggleDiagnostics = async () => {
    if (diagOpen) {
      setDiagOpen(false);
      return;
    }
    setDiagOpen(true);
    setLoadingDiag(true);
    try {
      const sections: string[] = [
        `Application: ${PROCURATOR_APP_NAME} v${APP_VERSION}${safeMode ? ' (Safe Mode)' : ''}`,
        `Failed stage: ${failure.failedStageLabel} (${failure.failedStage})`,
        `Error code: ${failure.errorCode}`,
        `Elapsed time: ${elapsedSeconds}s`,
        `Timestamp: ${failure.timestamp}`,
        `Message: ${sanitizeDiagnosticText(failure.message)}`,
      ];
      if (failure.componentName) {
        sections.push(`Component: ${sanitizeDiagnosticText(failure.componentName)}`);
      }
      if (failure.operation) {
        sections.push(`Operation: ${sanitizeDiagnosticText(failure.operation)}`);
      }
      if (failure.details) {
        sections.push(`Details: ${sanitizeDiagnosticText(failure.details)}`);
      }
      if (failure.componentStack) {
        sections.push(`--- Component Trace ---\n${sanitizeDiagnosticText(failure.componentStack)}`);
      }
      if (failure.diagnostics) {
        sections.push(`--- Client Stage Timeline ---\n${sanitizeDiagnosticText(failure.diagnostics)}`);
      }

      if (desktopApi && typeof desktopApi.getDiagnostics === 'function') {
        try {
          const deskDiag = await desktopApi.getDiagnostics();
          sections.push(
            `--- Desktop Shell Diagnostics ---`,
            `Data directory: ${deskDiag.dataDir}`,
            `Startup log: ${deskDiag.logPath}`,
            `Logo asset: ${deskDiag.logoStatus.loaded ? deskDiag.logoStatus.source : `fallback (${deskDiag.logoStatus.error || 'missing'})`}`,
            `--- Recent startup.log ---`,
            sanitizeDiagnosticText(deskDiag.logTail || '(no log entries)')
          );
        } catch (err) {
          sections.push(`Desktop diagnostics error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      setDiagText(sections.join('\n'));
    } finally {
      setLoadingDiag(false);
    }
  };

  const handleCopyDiagnostics = async () => {
    if (!diagText) return;
    try {
      await navigator.clipboard.writeText(diagText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleOpenDataFolder = () => {
    if (desktopApi && typeof desktopApi.openDataFolder === 'function') {
      desktopApi.openDataFolder().catch((err) => {
        console.error('[StartupRecovery] Failed to open data folder:', err);
      });
    }
  };

  const handleCloseApp = () => {
    if (desktopApi && typeof desktopApi.closeApp === 'function') {
      desktopApi.closeApp().catch((err) => {
        console.error('[StartupRecovery] Failed to close app:', err);
      });
      return;
    }
    if (typeof window !== 'undefined') {
      window.close();
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Procurator Startup Recovery"
      className="fixed inset-0 z-[100000] flex flex-col items-center justify-center bg-[#090d16] text-white p-6 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl bg-slate-900/95 border border-rose-500/30 shadow-2xl p-6 space-y-5">
        <div className="flex items-center gap-4">
          <ProcuratorLogo variant="full" className="w-14 h-14 p-1.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold tracking-[0.2em] uppercase text-white">
                {PROCURATOR_APP_NAME}
              </h1>
              {safeMode && (
                <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Safe Mode
                </span>
              )}
            </div>
            <p className="text-sm font-medium text-rose-300 flex items-center gap-1.5 mt-0.5">
              <AlertTriangle size={14} className="shrink-0" />
              Unable to initialize workspace.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-slate-950/90 border border-white/10 p-4 font-mono text-xs space-y-1.5 text-slate-300">
          <div>
            <span className="text-slate-500">Failed stage: </span>
            <span className="text-slate-100">{failure.failedStageLabel}</span>
          </div>
          <div>
            <span className="text-slate-500">Error code: </span>
            <span className="text-rose-300">{failure.errorCode}</span>
          </div>
          {failure.componentName && (
            <div>
              <span className="text-slate-500">Component: </span>
              <span className="text-slate-100">{sanitizeDiagnosticText(failure.componentName)}</span>
            </div>
          )}
          <div>
            <span className="text-slate-500">Elapsed time: </span>
            <span className="text-slate-100">{elapsedSeconds} {elapsedSeconds === 1 ? 'second' : 'seconds'}</span>
          </div>
          <div className="pt-2 mt-2 border-t border-white/10 font-sans text-xs text-slate-200 leading-relaxed select-text">
            {sanitizeDiagnosticText(failure.message)}
          </div>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          Your database, notes, and attachments have not been deleted or reset. You can open a safe workspace view without restoring the last failing screen, retry startup, or inspect sanitized diagnostics.
        </p>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenSafeView && (
            <button
              type="button"
              onClick={onOpenSafeView}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors flex items-center gap-1.5"
            >
              Open Safe Workspace View
            </button>
          )}

          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors flex items-center gap-1.5"
          >
            <RotateCcw size={13} className={retrying ? 'animate-spin' : ''} />
            Retry Startup
          </button>

          <button
            type="button"
            onClick={handleToggleDiagnostics}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 transition-colors flex items-center gap-1.5"
          >
            <FileText size={13} />
            {diagOpen ? 'Hide Diagnostics' : 'View Diagnostics'}
          </button>

          {desktopApi?.isDesktop && (
            <button
              type="button"
              onClick={handleOpenDataFolder}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 transition-colors flex items-center gap-1.5"
            >
              <FolderOpen size={13} />
              Open Data Folder
            </button>
          )}

          <button
            type="button"
            onClick={handleCloseApp}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-200 transition-colors flex items-center gap-1.5 ml-auto"
          >
            <Power size={13} />
            Close Application
          </button>
        </div>

        {diagOpen && (
          <div className="rounded-xl bg-black/80 border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono text-slate-400">Sanitized Startup Diagnostics</span>
              {diagText && (
                <button
                  type="button"
                  onClick={handleCopyDiagnostics}
                  className="text-[11px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 flex items-center gap-1"
                >
                  {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
            <pre className="text-[10.5px] font-mono text-slate-300 max-h-48 overflow-auto whitespace-pre-wrap break-words select-text leading-relaxed">
              {loadingDiag ? 'Collecting diagnostics...' : diagText || 'No diagnostics recorded.'}
            </pre>
          </div>
        )}

        <div className="text-[10px] font-mono text-slate-500 text-right">
          Procurator v{APP_VERSION}
        </div>
      </div>
    </div>
  );
};
