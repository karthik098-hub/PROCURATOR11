import React, { useEffect, useState } from 'react';
import { AlertTriangle, Archive, FolderInput, Lock, Pencil, ShieldAlert, Trash2, X } from 'lucide-react';
import { CATEGORY_SCOPE_META } from '../../shared/categoryDefaults';
import type { CategoryImpact, CategoryRecord } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

interface CategoryDeleteModalProps {
  category: CategoryRecord | null;
  onClose: () => void;
  onCompleted?: () => void;
}

type DeleteActionChoice = 'uncategorized' | 'reassign' | 'archive' | 'delete_dependents';

export const CategoryDeleteModal: React.FC<CategoryDeleteModalProps> = ({
  category,
  onClose,
  onCompleted,
}) => {
  const { refreshCategories, bumpDataRevision, toast } = useProcurator();
  const [impact, setImpact] = useState<CategoryImpact | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [action, setAction] = useState<DeleteActionChoice>('uncategorized');
  const [targetCategoryId, setTargetCategoryId] = useState<string>('');
  const [confirmDependents, setConfirmDependents] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [showSystemRename, setShowSystemRename] = useState(false);

  useEffect(() => {
    if (!category) {
      setImpact(null);
      return;
    }
    setLoading(true);
    setAction('uncategorized');
    setConfirmDependents(false);
    setRenameDraft(category.name);
    setShowSystemRename(false);

    api
      .get<CategoryImpact>(`/api/categories/${encodeURIComponent(category.id)}/impact`)
      .then((res) => {
        setImpact(res);
        setTargetCategoryId(res.reassignmentOptions[0]?.id || '');
      })
      .catch((err) => {
        toast(err instanceof Error ? err.message : 'Failed to inspect category usage', 'error');
        onClose();
      })
      .finally(() => setLoading(false));
  }, [category, onClose, toast]);

  if (!category) return null;

  const scopeMeta = CATEGORY_SCOPE_META[category.scope];

  const handleRenameLocked = async () => {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      toast('Display name cannot be empty', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      await api.put(`/api/categories/${encodeURIComponent(category.id)}`, { name: trimmed });
      await refreshCategories();
      bumpDataRevision();
      toast(`Renamed fallback category to "${trimmed}"`, 'success');
      onCompleted?.();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Rename failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchiveLocked = async () => {
    setSubmitting(true);
    try {
      await api.put(`/api/categories/${encodeURIComponent(category.id)}`, {
        archived: !category.archived,
      });
      await refreshCategories();
      bumpDataRevision();
      toast(
        category.archived
          ? `"${category.name}" restored to pickers`
          : `"${category.name}" hidden from optional pickers`,
        'success'
      );
      onCompleted?.();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async () => {
    if (!impact) return;
    if (action === 'archive') {
      setSubmitting(true);
      try {
        await api.put(`/api/categories/${encodeURIComponent(category.id)}`, { archived: true });
        await refreshCategories();
        bumpDataRevision();
        toast(`Archived "${category.name}" (history preserved)`, 'success');
        onCompleted?.();
        onClose();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to archive category', 'error');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (action === 'reassign' && !targetCategoryId) {
      toast('Select a compatible target category first', 'warning');
      return;
    }

    if (action === 'delete_dependents' && !confirmDependents) {
      toast('Confirm moving dependent records to Recycle Bin first', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.del<{
        deleted: boolean;
        batchId: string;
        affectedCount: number;
      }>(`/api/categories/${encodeURIComponent(category.id)}`, {
        mode: action,
        targetCategoryId: action === 'reassign' ? targetCategoryId : undefined,
        confirmDependents: action === 'delete_dependents',
      });
      await refreshCategories();
      bumpDataRevision();
      toast(
        res.affectedCount > 0
          ? `Moved "${category.name}" to Recycle Bin (${res.affectedCount} record(s) updated)`
          : `Moved "${category.name}" to Recycle Bin`,
        'success',
        res.batchId ? { batchId: res.batchId } : undefined
      );
      onCompleted?.();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete category', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      data-pr-modal-open="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg pr-panel-elevated p-5 space-y-4"
        style={{ backgroundColor: 'var(--pr-modal-bg)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              {category.isSystemLocked ? (
                <Lock size={16} style={{ color: 'var(--pr-warning)' }} />
              ) : (
                <Trash2 size={16} style={{ color: 'var(--pr-error)' }} />
              )}
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {category.isSystemLocked
                  ? `System Fallback Category: ${category.name}`
                  : `Delete "${category.name}"`}
              </h2>
            </div>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
              {scopeMeta.label} · {scopeMeta.moduleLabel}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:opacity-80" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {loading || !impact ? (
          <div className="py-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            Inspecting linked records across modules...
          </div>
        ) : category.isSystemLocked ? (
          <div className="space-y-3 text-xs">
            <div
              className="p-3 rounded border space-y-1.5"
              style={{
                borderColor: 'var(--pr-warning)',
                backgroundColor: 'var(--pr-panel-alt-bg)',
              }}
            >
              <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-warning)' }}>
                <ShieldAlert size={14} /> Why this category cannot be permanently deleted
              </div>
              <p style={{ color: 'var(--pr-text-primary)' }}>
                {category.systemReason ||
                  'This essential system fallback category preserves historical records when another category is deleted.'}
              </p>
              <p style={{ color: 'var(--pr-text-secondary)' }}>
                Currently assigned records: <span className="font-mono font-semibold">{impact.totalDependents}</span>
              </p>
            </div>

            {showSystemRename ? (
              <div className="flex items-center gap-2">
                <input
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="pr-input flex-1 text-xs"
                  placeholder="Display label..."
                  autoFocus
                />
                <button
                  disabled={submitting}
                  onClick={handleRenameLocked}
                  className="pr-btn pr-btn-primary text-xs py-1.5 px-3"
                >
                  Save Label
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setShowSystemRename(true)}
                  className="pr-btn text-xs py-1.5 px-3"
                >
                  <Pencil size={13} /> Rename Display Label
                </button>
                <button
                  disabled={submitting}
                  onClick={handleToggleArchiveLocked}
                  className="pr-btn text-xs py-1.5 px-3"
                >
                  <Archive size={13} />{' '}
                  {category.archived ? 'Show in Optional Pickers' : 'Hide from Optional Pickers'}
                </button>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button onClick={onClose} className="pr-btn text-xs py-1.5 px-4">
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Impact Summary */}
            <div
              className="p-3 rounded border space-y-1.5"
              style={{
                borderColor: 'var(--pr-border)',
                backgroundColor: 'var(--pr-panel-alt-bg)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Impact Assessment
                </span>
                <span className="font-mono font-semibold">
                  {impact.totalDependents} dependent record(s)
                </span>
              </div>
              {impact.affectedBreakdown.length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  {impact.affectedBreakdown.map((m) => (
                    <span
                      key={`${m.moduleLabel}-${m.table}`}
                      className="px-2 py-0.5 rounded border text-[11px]"
                      style={{
                        borderColor: 'var(--pr-border)',
                        backgroundColor: 'var(--pr-panel-bg)',
                      }}
                    >
                      {m.moduleLabel}: <strong className="font-mono">{m.count}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <p style={{ color: 'var(--pr-text-secondary)' }}>
                  No active records currently use this category. It will be moved safely to the Recycle Bin.
                </p>
              )}
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Independent linked Notes, Files, and Projects remain preserved unless explicitly chosen below.
              </p>
            </div>

            {/* Action Choices when populated */}
            {impact.totalDependents > 0 && (
              <div className="space-y-2">
                <label
                  className="flex items-start gap-2.5 p-2.5 rounded border cursor-pointer"
                  style={{
                    borderColor: action === 'uncategorized' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: action === 'uncategorized' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="cat-delete-action"
                    checked={action === 'uncategorized'}
                    onChange={() => setAction('uncategorized')}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Move records to Uncategorized &amp; delete category (Recommended safe default)
                    </div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>
                      Reassigns {impact.totalDependents} record(s) to Uncategorized, logs a deletion journal for conflict-safe restore, and moves "{category.name}" to Recycle Bin.
                    </div>
                  </div>
                </label>

                <label
                  className="flex items-start gap-2.5 p-2.5 rounded border cursor-pointer"
                  style={{
                    borderColor: action === 'reassign' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: action === 'reassign' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="cat-delete-action"
                    checked={action === 'reassign'}
                    disabled={impact.reassignmentOptions.length === 0}
                    onChange={() => setAction('reassign')}
                    className="mt-0.5"
                  />
                  <div className="flex-1 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <FolderInput size={13} /> Reassign records to another {scopeMeta.label.toLowerCase()} entry
                    </div>
                    {impact.reassignmentOptions.length > 0 ? (
                      <select
                        value={targetCategoryId}
                        disabled={action !== 'reassign'}
                        onChange={(e) => setTargetCategoryId(e.target.value)}
                        className="pr-input w-full text-xs py-1"
                      >
                        {impact.reassignmentOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div style={{ color: 'var(--pr-text-secondary)' }}>
                        No other active categories in this scope.
                      </div>
                    )}
                  </div>
                </label>

                <label
                  className="flex items-start gap-2.5 p-2.5 rounded border cursor-pointer"
                  style={{
                    borderColor: action === 'archive' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: action === 'archive' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="cat-delete-action"
                    checked={action === 'archive'}
                    onChange={() => setAction('archive')}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                      <Archive size={13} /> Archive / Hide instead
                    </div>
                    <div style={{ color: 'var(--pr-text-secondary)' }}>
                      Keeps all {impact.totalDependents} historical record(s) and charts intact while hiding "{category.name}" from new selectors.
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2.5 p-2.5 rounded border ${
                    impact.isFinancialHistoryProtected ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                  style={{
                    borderColor: action === 'delete_dependents' ? 'var(--pr-error)' : 'var(--pr-border)',
                  }}
                >
                  <input
                    type="radio"
                    name="cat-delete-action"
                    checked={action === 'delete_dependents'}
                    disabled={impact.isFinancialHistoryProtected}
                    onChange={() => setAction('delete_dependents')}
                    className="mt-0.5"
                  />
                  <div className="space-y-1">
                    <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-error)' }}>
                      <AlertTriangle size={13} /> Also move dependent records to Recycle Bin
                    </div>
                    {impact.isFinancialHistoryProtected ? (
                      <div style={{ color: 'var(--pr-text-secondary)' }}>
                        Blocked for financial scopes so transaction ledger history is never cascade-deleted silently. Reassign, move to Uncategorized, or Archive instead.
                      </div>
                    ) : (
                      <>
                        <div style={{ color: 'var(--pr-text-secondary)' }}>
                          Soft-deletes all {impact.totalDependents} dependent record(s) together in one atomic Recycle Bin batch.
                        </div>
                        {action === 'delete_dependents' && (
                          <label className="flex items-center gap-2 pt-1 font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                            <input
                              type="checkbox"
                              checked={confirmDependents}
                              onChange={(e) => setConfirmDependents(e.target.checked)}
                            />
                            Confirm moving {impact.totalDependents} dependent record(s) to Recycle Bin
                          </label>
                        )}
                      </>
                    )}
                  </div>
                </label>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button onClick={onClose} className="pr-btn text-xs py-1.5 px-3">
                Cancel
              </button>
              <button
                disabled={submitting || (action === 'delete_dependents' && !confirmDependents)}
                onClick={handleConfirm}
                className="pr-btn text-xs py-1.5 px-4 font-semibold"
                style={{
                  backgroundColor: action === 'archive' ? 'var(--pr-button-bg)' : 'var(--pr-error)',
                  color: action === 'archive' ? 'var(--pr-button-text)' : '#fff',
                  borderColor: action === 'archive' ? 'var(--pr-border)' : 'var(--pr-error)',
                }}
              >
                {submitting
                  ? 'Applying...'
                  : action === 'archive'
                  ? 'Archive Category'
                  : impact.totalDependents === 0
                  ? 'Move to Recycle Bin'
                  : action === 'delete_dependents'
                  ? 'Delete Category & Dependents'
                  : 'Confirm Delete'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
