import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { useProcurator } from '../context/ProcuratorContext';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatEta(loaded: number, total: number, startedAt: number): string {
  if (loaded <= 0 || total <= loaded) return '';
  const elapsedSec = (Date.now() - startedAt) / 1000;
  if (elapsedSec < 1) return '';
  const rate = loaded / elapsedSec;
  if (rate <= 0) return '';
  const remSec = Math.round((total - loaded) / rate);
  if (remSec < 60) return `~${remSec}s left`;
  return `~${Math.ceil(remSec / 60)}m left`;
}

export const OperationProgressTray: React.FC = () => {
  const { operations, removeOperation, confirmCancelOperation } = useProcurator();
  const [collapsed, setCollapsed] = useState(false);

  if (operations.length === 0) return null;

  const activeCount = operations.filter((o) => o.status === 'running' || o.status === 'paused' || o.status === 'queued').length;

  return (
    <div
      className="fixed bottom-4 left-4 z-[65] w-80 sm:w-96 rounded-lg border shadow-2xl overflow-hidden no-print"
      style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      aria-label="Active operations progress"
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2 border-b text-xs cursor-pointer"
        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
        onClick={() => setCollapsed((v) => !v)}
      >
        <div className="font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
          {activeCount > 0 ? (
            <span className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--pr-accent)' }} />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-success)' }} />
          )}
          <span>
            {activeCount > 0 ? `${activeCount} Active Operation${activeCount === 1 ? '' : 's'}` : 'Completed Operations'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </div>
      </div>

      {!collapsed && (
        <div className="max-h-72 overflow-y-auto divide-y text-xs" style={{ borderColor: 'var(--pr-border)' }}>
          {operations.map((op) => {
            const pct =
              op.totalBytes > 0
                ? Math.min(100, Math.round((op.loadedBytes / op.totalBytes) * 100))
                : op.totalItems > 0
                ? Math.min(100, Math.round((op.completedItems / op.totalItems) * 100))
                : op.status === 'completed'
                ? 100
                : 0;
            const eta = op.status === 'running' ? formatEta(op.loadedBytes, op.totalBytes, op.startedAt) : '';

            return (
              <div key={op.id} className="p-3 space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                      {op.title}
                    </div>
                    {(op.currentItemName || op.subtitle) && (
                      <div className="text-[11px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        {op.currentItemName || op.subtitle}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {op.pausable && op.status === 'running' && op.onPause && (
                      <button type="button" onClick={op.onPause} className="pr-icon-btn" title="Pause">
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {op.pausable && op.status === 'paused' && op.onResume && (
                      <button type="button" onClick={op.onResume} className="pr-icon-btn" title="Resume">
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(op.status === 'running' || op.status === 'paused' || op.status === 'queued') &&
                    op.cancellable &&
                    op.onCancel ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const dec = await confirmCancelOperation({
                            title: `Cancel "${op.title}"?`,
                            message: 'Are you sure you want to cancel this operation?',
                            impact: 'Items already finished remain safe; remaining queued items will be stopped.',
                          });
                          if (dec === 'cancel_op') {
                            op.onCancel?.();
                          }
                        }}
                        className="pr-icon-btn"
                        title="Cancel operation"
                      >
                        <XCircle className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => removeOperation(op.id)}
                        className="pr-icon-btn"
                        title="Dismiss"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                  <div
                    className="h-full transition-all duration-150"
                    style={{
                      width: `${pct}%`,
                      backgroundColor:
                        op.status === 'failed'
                          ? 'var(--pr-error)'
                          : op.status === 'completed'
                          ? 'var(--pr-success)'
                          : 'var(--pr-progress-fill)',
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                  <span>
                    {op.completedItems}/{op.totalItems} item{op.totalItems === 1 ? '' : 's'}
                    {op.totalBytes > 0 ? ` · ${formatBytes(op.loadedBytes)} / ${formatBytes(op.totalBytes)}` : ''}
                  </span>
                  <span>
                    {op.status === 'completed'
                      ? 'Done'
                      : op.status === 'cancelled'
                      ? 'Cancelled'
                      : op.status === 'failed'
                      ? 'Failed'
                      : op.status === 'paused'
                      ? 'Paused'
                      : `${pct}%${eta ? ` · ${eta}` : ''}`}
                  </span>
                </div>

                {op.errorMessage && (
                  <div className="text-[11px] flex items-center justify-between gap-2 pt-0.5" style={{ color: 'var(--pr-error)' }}>
                    <span className="flex items-center gap-1 truncate">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span className="truncate">{op.errorMessage}</span>
                    </span>
                    {op.onRetry && (
                      <button
                        type="button"
                        onClick={op.onRetry}
                        className="px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1 shrink-0"
                        style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                      >
                        <RefreshCw className="w-2.5 h-2.5" /> Retry
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
