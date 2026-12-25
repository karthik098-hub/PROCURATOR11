import React, { useEffect, useState } from 'react';
import { AlertTriangle, Archive, ArrowRightLeft, Building2, Info, ShieldAlert, Trash2, X } from 'lucide-react';
import { formatCurrency } from '../../shared/domainLogic';
import type { AccountImpact, AccountReassignPreview, MoneyAccount } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

interface AccountDeleteModalProps {
  account: MoneyAccount | null;
  onClose: () => void;
  onCompleted: () => void;
}

type DeleteMode = 'delete_empty' | 'archive' | 'reassign_and_delete' | 'cascade_delete';

export const AccountDeleteModal: React.FC<AccountDeleteModalProps> = ({
  account,
  onClose,
  onCompleted,
}) => {
  const { toast } = useProcurator();
  const [impact, setImpact] = useState<AccountImpact | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<DeleteMode>('archive');
  const [targetAccountId, setTargetAccountId] = useState('');
  const [preview, setPreview] = useState<AccountReassignPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [nonzeroDecision, setNonzeroDecision] = useState<'transfer_opening_balance' | 'write_off_opening_balance'>(
    'transfer_opening_balance'
  );
  const [confirmNonzero, setConfirmNonzero] = useState(false);
  const [confirmCascade, setConfirmCascade] = useState(false);

  useEffect(() => {
    if (!account) {
      setImpact(null);
      setPreview(null);
      return;
    }
    setLoading(true);
    setPreview(null);
    setPreviewError(null);
    setConfirmNonzero(false);
    setConfirmCascade(false);

    api
      .get<AccountImpact>(`/api/money/accounts/${encodeURIComponent(account.id)}/impact`)
      .then((res) => {
        setImpact(res);
        setMode(res.isEmptyZeroBalance ? 'delete_empty' : 'archive');
        const firstTarget = res.reassignmentTargets[0]?.id || '';
        setTargetAccountId(firstTarget);
      })
      .catch((err) => {
        toast(err instanceof Error ? err.message : 'Failed to inspect account', 'error');
        onClose();
      })
      .finally(() => setLoading(false));
  }, [account, onClose, toast]);

  useEffect(() => {
    if (!account || mode !== 'reassign_and_delete' || !targetAccountId) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let active = true;
    setPreviewLoading(true);
    setPreviewError(null);
    api
      .post<AccountReassignPreview>(`/api/money/accounts/${encodeURIComponent(account.id)}/reassign-preview`, {
        targetAccountId,
      })
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((err) => {
        if (active) {
          setPreview(null);
          setPreviewError(err instanceof Error ? err.message : 'Preview unavailable');
        }
      })
      .finally(() => {
        if (active) setPreviewLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account, mode, targetAccountId]);

  if (!account) return null;

  const canConfirm = (() => {
    if (!impact || submitting) return false;
    if (mode === 'delete_empty') return impact.isEmptyZeroBalance;
    if (mode === 'archive') return true;
    if (mode === 'reassign_and_delete') {
      if (!targetAccountId || !preview || !preview.compatible) return false;
      if (preview.sourceRemainingBalancePaise !== 0 && !confirmNonzero) return false;
      return true;
    }
    if (mode === 'cascade_delete') {
      if (impact.activeLoanCount > 0 || !confirmCascade) return false;
      if (impact.account.currentBalancePaise !== 0 && !confirmNonzero) return false;
      return true;
    }
    return false;
  })();

  const handleSubmit = async () => {
    if (!impact) return;
    setSubmitting(true);
    try {
      const res = await api.del<{
        deleted: boolean;
        action: string;
        batchId: string | null;
        affectedCount: number;
      }>(`/api/money/accounts/${encodeURIComponent(account.id)}`, {
        mode,
        targetAccountId: mode === 'reassign_and_delete' ? targetAccountId : undefined,
        confirmEmpty: mode === 'delete_empty',
        confirmCascade: mode === 'cascade_delete' ? confirmCascade : undefined,
        confirmNonzeroDecision: confirmNonzero,
        nonzeroDecision:
          mode === 'reassign_and_delete'
            ? nonzeroDecision
            : mode === 'cascade_delete'
            ? 'acknowledge_removal'
            : undefined,
      });

      toast(
        res.action === 'archived'
          ? `Archived "${account.name}" (historical reports preserved)`
          : `Moved "${account.name}" to Recycle Bin`,
        'success',
        res.batchId ? { batchId: res.batchId } : undefined
      );
      onCompleted();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Account action failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const curr = impact?.account.currency || account.currency || 'INR';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      data-pr-modal-open="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] overflow-y-auto pr-panel-elevated p-5 space-y-4 text-xs"
        style={{ backgroundColor: 'var(--pr-modal-bg)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <Building2 size={15} style={{ color: 'var(--pr-accent)' }} />
              Remove or Archive Account: {account.name}
            </h2>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              {account.accountType} · Currency: {curr}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:opacity-80" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div
          className="p-2.5 rounded border flex items-start gap-2 text-[11px]"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <Info size={14} className="shrink-0 mt-0.5" style={{ color: 'var(--pr-accent)' }} />
          <span style={{ color: 'var(--pr-text-secondary)' }}>
            Bookkeeping notice: Removing or archiving an account only updates your local ledger in Procurator. It does not close any external bank account or move real money.
          </span>
        </div>

        {loading || !impact ? (
          <div className="py-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
            Inspecting transactions, transfers, loans, subscriptions, and linked modules...
          </div>
        ) : (
          <>
            {/* Impact Summary */}
            <div
              className="p-3 rounded border space-y-2"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Current Balance: </span>
                  <strong className="font-mono text-sm" style={{ color: 'var(--pr-heading)' }}>
                    {formatCurrency(impact.account.currentBalancePaise, curr)}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Opening Balance: </span>
                  <span className="font-mono">{formatCurrency(impact.account.openingBalancePaise, curr)}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                  Transactions: <strong className="font-mono">{impact.transactionsCount}</strong>
                </span>
                <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                  Transfers: <strong className="font-mono">{impact.transferCount}</strong>
                </span>
                <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                  Loans: <strong className="font-mono">{impact.loanCount}</strong> ({impact.activeLoanCount} active)
                </span>
                <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                  Subscriptions: <strong className="font-mono">{impact.subscriptionCount}</strong>
                </span>
                {impact.projectExpenseCount > 0 && (
                  <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                    Project Expenses: <strong className="font-mono">{impact.projectExpenseCount}</strong>
                  </span>
                )}
                {impact.inventoryPurchaseCount > 0 && (
                  <span className="px-2 py-0.5 rounded border" style={{ borderColor: 'var(--pr-border)' }}>
                    Component Purchases: <strong className="font-mono">{impact.inventoryPurchaseCount}</strong>
                  </span>
                )}
              </div>
            </div>

            {impact.isEmptyZeroBalance ? (
              <div
                className="p-3 rounded border space-y-1"
                style={{ borderColor: 'var(--pr-accent)', backgroundColor: 'var(--pr-accent-subtle-bg)' }}
              >
                <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Empty Zero-Balance Account
                </div>
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  This account has zero balance and no linked transactions, loans, or subscriptions. It can be moved safely to the Recycle Bin.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* 1. Archive (Recommended) */}
                <label
                  className="flex items-start gap-2.5 p-3 rounded border cursor-pointer"
                  style={{
                    borderColor: mode === 'archive' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: mode === 'archive' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="acc-delete-mode"
                    checked={mode === 'archive'}
                    onChange={() => setMode('archive')}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <Archive size={13} /> Archive Account (Recommended)
                    </div>
                    <p style={{ color: 'var(--pr-text-secondary)' }}>
                      Keeps all {impact.transactionsCount} transaction(s), historical balances, transfers, and reports completely intact while hiding "{account.name}" from new entry selectors.
                    </p>
                  </div>
                </label>

                {/* 2. Reassign Eligible History & Delete */}
                <label
                  className={`flex items-start gap-2.5 p-3 rounded border ${
                    impact.reassignmentTargets.length === 0 ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                  style={{
                    borderColor: mode === 'reassign_and_delete' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: mode === 'reassign_and_delete' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="acc-delete-mode"
                    disabled={impact.reassignmentTargets.length === 0}
                    checked={mode === 'reassign_and_delete'}
                    onChange={() => setMode('reassign_and_delete')}
                    className="mt-0.5"
                  />
                  <div className="flex-1 space-y-2">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <ArrowRightLeft size={13} /> Reassign Eligible Records to Another {curr} Account &amp; Delete
                    </div>
                    {impact.reassignmentTargets.length === 0 ? (
                      <p style={{ color: 'var(--pr-text-secondary)' }}>
                        No other active {curr} account is available for reassignment. Create another {curr} account first or Archive this account.
                      </p>
                    ) : (
                      <>
                        <select
                          value={targetAccountId}
                          disabled={mode !== 'reassign_and_delete'}
                          onChange={(e) => setTargetAccountId(e.target.value)}
                          className="pr-input w-full text-xs py-1"
                        >
                          {impact.reassignmentTargets.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.accountType} · {formatCurrency(t.currentBalancePaise, t.currency)})
                            </option>
                          ))}
                        </select>

                        {mode === 'reassign_and_delete' && (
                          <div className="space-y-2 pt-1">
                            {previewLoading && (
                              <div style={{ color: 'var(--pr-text-secondary)' }}>Calculating balance preview...</div>
                            )}
                            {previewError && (
                              <div className="p-2 rounded border" style={{ borderColor: 'var(--pr-error)', color: 'var(--pr-error)' }}>
                                {previewError}
                              </div>
                            )}
                            {preview && (
                              <div
                                className="p-2.5 rounded border space-y-1.5 text-[11px]"
                                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                              >
                                {!preview.compatible ? (
                                  <div style={{ color: 'var(--pr-error)' }}>
                                    <strong>Blocked:</strong> {preview.blockReason}
                                  </div>
                                ) : (
                                  <>
                                    <div>
                                      Eligible moves: <strong className="font-mono">{preview.eligibleTransactionCount}</strong> tx,{' '}
                                      <strong className="font-mono">{preview.eligibleTransferCount}</strong> external transfers,{' '}
                                      <strong className="font-mono">{preview.subscriptionCount}</strong> subs,{' '}
                                      <strong className="font-mono">{preview.loanCount}</strong> loans
                                    </div>
                                    <div className="flex flex-wrap gap-3 font-mono">
                                      <span>
                                        Net moved delta: {preview.movedNetDeltaPaise >= 0 ? '+' : ''}
                                        {formatCurrency(preview.movedNetDeltaPaise, curr)}
                                      </span>
                                      <span>
                                        Target projected: <strong>{formatCurrency(preview.targetProjectedBalancePaise, curr)}</strong>
                                      </span>
                                    </div>
                                    {preview.sourceRemainingBalancePaise !== 0 && (
                                      <div className="pt-1.5 border-t space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                                        <div className="font-semibold" style={{ color: 'var(--pr-warning)' }}>
                                          Remaining opening balance: {formatCurrency(preview.sourceRemainingBalancePaise, curr)}
                                        </div>
                                        <label className="flex items-center gap-2">
                                          <input
                                            type="radio"
                                            name="nonzero-decision"
                                            checked={nonzeroDecision === 'transfer_opening_balance'}
                                            onChange={() => setNonzeroDecision('transfer_opening_balance')}
                                          />
                                          Record genuine balance transfer adjustment on target account
                                        </label>
                                        <label className="flex items-center gap-2">
                                          <input
                                            type="radio"
                                            name="nonzero-decision"
                                            checked={nonzeroDecision === 'write_off_opening_balance'}
                                            onChange={() => setNonzeroDecision('write_off_opening_balance')}
                                          />
                                          Remove source opening balance without adjusting target
                                        </label>
                                        <label className="flex items-center gap-2 font-medium pt-0.5">
                                          <input
                                            type="checkbox"
                                            checked={confirmNonzero}
                                            onChange={(e) => setConfirmNonzero(e.target.checked)}
                                          />
                                          Confirm opening balance decision for "{account.name}"
                                        </label>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </label>

                {/* 3. Cascade Soft Delete */}
                <label
                  className={`flex items-start gap-2.5 p-3 rounded border ${
                    impact.activeLoanCount > 0 ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                  style={{
                    borderColor: mode === 'cascade_delete' ? 'var(--pr-error)' : 'var(--pr-border)',
                  }}
                >
                  <input
                    type="radio"
                    name="acc-delete-mode"
                    disabled={impact.activeLoanCount > 0}
                    checked={mode === 'cascade_delete'}
                    onChange={() => setMode('cascade_delete')}
                    className="mt-0.5"
                  />
                  <div className="flex-1 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-error)' }}>
                      <AlertTriangle size={13} /> Delete Account &amp; Linked Transactions Together
                    </div>
                    {impact.activeLoanCount > 0 ? (
                      <p className="flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        <ShieldAlert size={13} /> Blocked while {impact.activeLoanCount} unsettled Borrowed &amp; Lent record(s) reference this account. Settle or reassign loans first.
                      </p>
                    ) : (
                      <>
                        <p style={{ color: 'var(--pr-text-secondary)' }}>
                          Atomically moves this account and all {impact.transactionsCount} linked transaction(s) (including both sides of any transfers) to Recycle Bin, and unlinks/pauses {impact.subscriptionCount} subscription(s).
                        </p>
                        {mode === 'cascade_delete' && (
                          <div className="space-y-1.5 pt-1">
                            {impact.account.currentBalancePaise !== 0 && (
                              <label className="flex items-center gap-2 font-medium" style={{ color: 'var(--pr-warning)' }}>
                                <input
                                  type="checkbox"
                                  checked={confirmNonzero}
                                  onChange={(e) => setConfirmNonzero(e.target.checked)}
                                />
                                Confirm removing active balance ({formatCurrency(impact.account.currentBalancePaise, curr)}) from active total
                              </label>
                            )}
                            <label className="flex items-center gap-2 font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                              <input
                                type="checkbox"
                                checked={confirmCascade}
                                onChange={(e) => setConfirmCascade(e.target.checked)}
                              />
                              Confirm moving account "{account.name}" and {impact.transactionsCount} transaction(s) to Recycle Bin
                            </label>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button onClick={onClose} className="pr-btn text-xs py-1.5 px-3">
                Cancel
              </button>
              <button
                disabled={!canConfirm}
                onClick={handleSubmit}
                className="pr-btn text-xs py-1.5 px-4 font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: mode === 'archive' ? 'var(--pr-button-bg)' : 'var(--pr-error)',
                  color: mode === 'archive' ? 'var(--pr-button-text)' : '#fff',
                  borderColor: mode === 'archive' ? 'var(--pr-border)' : 'var(--pr-error)',
                }}
              >
                <Trash2 size={13} className={mode === 'archive' ? 'hidden' : 'inline mr-1'} />
                {submitting
                  ? 'Processing...'
                  : mode === 'archive'
                  ? 'Archive Account'
                  : mode === 'delete_empty'
                  ? 'Move to Recycle Bin'
                  : mode === 'reassign_and_delete'
                  ? 'Reassign & Move to Bin'
                  : 'Delete Account & History'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
