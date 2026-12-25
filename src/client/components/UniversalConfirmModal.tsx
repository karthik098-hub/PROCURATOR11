import React, { useMemo, useRef } from 'react';
import { AlertTriangle, Info, ShieldAlert, X } from 'lucide-react';
import type { ConfirmDialogOptions } from '../../shared/types';
import { useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

/**
 * Accessible, focus-trapped in-app confirmation modal.
 * - Uses the centralized LIFO modal stack so only the topmost dialog handles Enter/Escape.
 * - High-risk / permanent / bulk destructive actions safely default focus to Cancel
 *   and require explicit confirmation (never blind Enter while Cancel is focused).
 * - Routine / reversible confirmations honor Enter once with single-flight lock.
 * - Strictly replaces native window.confirm() across every Procurator module.
 */
export const UniversalConfirmModal: React.FC = () => {
  const { activeUniversalConfirm, resolveUniversalConfirm, preferences } = useProcurator();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  const opts: ConfirmDialogOptions | null = activeUniversalConfirm?.options ?? null;
  const variant = opts?.variant ?? 'warning';

  // Determine whether this confirmation is high-risk (permanent / irreversible / bulk delete)
  const isHighRiskDestructive = useMemo(() => {
    if (!opts || variant !== 'danger') return false;
    const text = `${opts.title} ${opts.message} ${opts.confirmLabel || ''}`.toLowerCase();
    return (
      text.includes('permanent') ||
      text.includes('cannot be undone') ||
      text.includes('irreversible') ||
      text.includes('erase') ||
      text.includes('wipe') ||
      text.includes('empty recycle bin') ||
      text.includes('all ') ||
      (opts.affectedItems !== undefined && opts.affectedItems.length > 1)
    );
  }, [opts, variant]);

  const allowReversibleEnter = preferences.confirmEnterForReversibleDelete !== false;
  const enterConfirmsDialog = Boolean(opts) && !isHighRiskDestructive && (variant !== 'danger' || allowReversibleEnter);

  const dialog = useAccessibleDialog({
    open: Boolean(activeUniversalConfirm),
    onClose: () => resolveUniversalConfirm('cancel'),
    onConfirm: () => resolveUniversalConfirm('confirm'),
    enterConfirms: enterConfirmsDialog,
    allowCtrlEnterSubmit: !isHighRiskDestructive,
    initialFocus: isHighRiskDestructive ? 'cancel' : 'primary',
    cancelRef: cancelBtnRef,
    primaryRef: confirmBtnRef,
  });

  if (!activeUniversalConfirm || !opts) return null;

  const accentColor =
    variant === 'danger' ? 'var(--pr-error)' : variant === 'warning' ? 'var(--pr-warning)' : 'var(--pr-accent)';

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !dialog.submitting) resolveUniversalConfirm('cancel');
      }}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="pr-universal-confirm-title"
      aria-describedby="pr-universal-confirm-desc"
    >
      <div
        ref={dialog.containerRef}
        tabIndex={-1}
        className="w-full max-w-md pr-modal-panel p-5 space-y-4 focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-md flex items-center justify-center shrink-0 border"
              style={{
                backgroundColor: 'var(--pr-panel-alt-bg)',
                borderColor: accentColor,
                color: accentColor,
              }}
            >
              {variant === 'danger' ? (
                <ShieldAlert className="w-4 h-4" />
              ) : variant === 'warning' ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <Info className="w-4 h-4" />
              )}
            </div>
            <h3
              id="pr-universal-confirm-title"
              className="font-display font-semibold text-sm leading-snug"
              style={{ color: 'var(--pr-heading)' }}
            >
              {opts.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => resolveUniversalConfirm('cancel')}
            className="pr-icon-btn shrink-0"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p
          id="pr-universal-confirm-desc"
          className="text-xs leading-relaxed whitespace-pre-line"
          style={{ color: 'var(--pr-text-secondary)' }}
        >
          {opts.message}
        </p>

        {opts.affectedItems && opts.affectedItems.length > 0 && (
          <div
            className="rounded-md border p-2.5 max-h-36 overflow-y-auto space-y-1"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
          >
            {opts.affectedItems.slice(0, 12).map((item, idx) => (
              <div key={`${item}-${idx}`} className="text-xs truncate" style={{ color: 'var(--pr-text-primary)' }}>
                • {item}
              </div>
            ))}
            {opts.affectedItems.length > 12 && (
              <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                +{opts.affectedItems.length - 12} more item(s)
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
            {isHighRiskDestructive ? 'Esc to cancel · Tab to confirm' : 'Enter to confirm · Esc to cancel'}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={() => resolveUniversalConfirm('cancel')}
              disabled={dialog.submitting}
              className="pr-btn px-3 py-1.5 text-xs"
            >
              {opts.cancelLabel || 'Cancel'}
            </button>
            {opts.secondaryLabel && (
              <button
                type="button"
                onClick={() => resolveUniversalConfirm('secondary')}
                disabled={dialog.submitting}
                className="pr-btn px-3 py-1.5 text-xs"
                style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-accent)' }}
              >
                {opts.secondaryLabel}
              </button>
            )}
            <button
              ref={confirmBtnRef}
              type="button"
              onClick={() => void dialog.runConfirm()}
              disabled={dialog.submitting}
              className="px-4 py-1.5 text-xs rounded-md font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: variant === 'danger' ? 'var(--pr-error)' : 'var(--pr-accent)',
                color: variant === 'danger' ? '#FFFFFF' : 'var(--pr-accent-fg)',
              }}
            >
              {opts.confirmLabel || 'Confirm'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
