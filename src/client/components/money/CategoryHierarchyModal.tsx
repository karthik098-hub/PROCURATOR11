import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  FolderTree,
  GitMerge,
  Pencil,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type { CategoryRecord } from '../../../shared/types';
import { api } from '../../api';
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog';

interface MergePreviewData {
  source: CategoryRecord;
  target: CategoryRecord;
  affectedTransactions: number;
  affectedSubcategories: number;
  conflictingSubcategoryNames: string[];
}

interface CategoryHierarchyModalProps {
  open: boolean;
  initialScope?: 'expense' | 'income';
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const SWATCHES = ['#38BDF8', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#EC4899', '#14B8A6', '#6366F1'];

export const CategoryHierarchyModal: React.FC<CategoryHierarchyModalProps> = ({
  open,
  initialScope = 'expense',
  onClose,
  onChanged,
  toast,
}) => {
  const [scope, setScope] = useState<'expense' | 'income'>(initialScope);
  const [items, setItems] = useState<CategoryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});

  // Create new parent category
  const [newParentName, setNewParentName] = useState('');
  const [newParentColor, setNewParentColor] = useState('#38BDF8');

  // Create new subcategory under parent
  const [addingSubFor, setAddingSubFor] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState('');

  // Inline rename
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  // Merge state
  const [mergeSource, setMergeSource] = useState<CategoryRecord | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergePreview, setMergePreview] = useState<MergePreviewData | null>(null);
  const [merging, setMerging] = useState(false);

  const { containerRef } = useAccessibleDialog({
    open,
    onCancel: onClose,
    enterConfirms: false,
    initialFocus: 'auto',
    ariaLabel: 'Manage Categories & Subcategories',
  });

  useEffect(() => {
    if (open) setScope(initialScope);
  }, [open, initialScope]);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.get<CategoryRecord[]>(
        `/api/categories?scope=${scope}&includeArchived=true&includeUsage=true`
      );
      setItems(list);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load categories', 'error');
    } finally {
      setLoading(false);
    }
  }, [scope, toast]);

  useEffect(() => {
    if (open) {
      void loadCategories();
    }
  }, [open, loadCategories]);

  const topLevel = useMemo(
    () =>
      items
        .filter((c) => !c.parentId && (showArchived || !c.archived))
        .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [items, showArchived]
  );

  const subsByParent = useMemo(() => {
    const map = new Map<string, CategoryRecord[]>();
    for (const c of items) {
      if (!c.parentId) continue;
      if (!showArchived && c.archived) continue;
      const list = map.get(c.parentId) || [];
      list.push(c);
      map.set(c.parentId, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => Number(a.archived) - Number(b.archived) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      map.set(k, list);
    }
    return map;
  }, [items, showArchived]);

  const mergeTargets = useMemo(() => {
    if (!mergeSource) return [];
    return items.filter(
      (c) =>
        c.id !== mergeSource.id &&
        !c.archived &&
        Boolean(c.parentId) === Boolean(mergeSource.parentId) &&
        (!mergeSource.parentId || c.parentId === mergeSource.parentId)
    );
  }, [items, mergeSource]);

  useEffect(() => {
    if (!mergeSource || !mergeTargetId) {
      setMergePreview(null);
      return;
    }
    let cancelled = false;
    void api
      .get<MergePreviewData>(
        `/api/categories/${mergeSource.id}/merge-preview?targetId=${encodeURIComponent(mergeTargetId)}`
      )
      .then((res) => {
        if (!cancelled) setMergePreview(res);
      })
      .catch(() => {
        if (!cancelled) setMergePreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mergeSource, mergeTargetId]);

  if (!open) return null;

  const handleCreateParent = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newParentName.trim();
    if (!name) return;
    try {
      await api.post('/api/categories', { scope, name, color: newParentColor, parentId: null });
      setNewParentName('');
      await loadCategories();
      await onChanged();
      toast(`Created category "${name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create category', 'error');
    }
  };

  const handleCreateSub = async (parentId: string) => {
    const name = newSubName.trim();
    if (!name) return;
    try {
      await api.post('/api/categories', { scope, name, parentId });
      setNewSubName('');
      setAddingSubFor(null);
      setExpandedParents((prev) => ({ ...prev, [parentId]: true }));
      await loadCategories();
      await onChanged();
      toast(`Created subcategory "${name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create subcategory', 'error');
    }
  };

  const handleRename = async (id: string) => {
    const name = editingName.trim();
    if (!name) return;
    try {
      await api.put(`/api/categories/${id}`, { name });
      setEditingId(null);
      await loadCategories();
      await onChanged();
      toast('Renamed category and updated linked transactions', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to rename', 'error');
    }
  };

  const handleToggleArchive = async (cat: CategoryRecord) => {
    try {
      await api.put(`/api/categories/${cat.id}`, { archived: !cat.archived });
      await loadCategories();
      await onChanged();
      toast(cat.archived ? `Restored "${cat.name}"` : `Archived "${cat.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update archive state', 'error');
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergeSource || !mergeTargetId || merging) return;
    setMerging(true);
    try {
      const res = await api.post<{ reassignedTransactions: number }>(
        `/api/categories/${mergeSource.id}/merge`,
        { targetId: mergeTargetId }
      );
      toast(
        `Merged "${mergeSource.name}" (${res.reassignedTransactions} transaction(s) updated)`,
        'success'
      );
      setMergeSource(null);
      setMergeTargetId('');
      setMergePreview(null);
      await loadCategories();
      await onChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to merge category', 'error');
    } finally {
      setMerging(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      onClick={onClose}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Manage Categories and Subcategories"
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl border border-[var(--pr-border)] bg-[var(--pr-modal-bg)] text-[var(--pr-text-primary)] shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--pr-modal-bg)', color: 'var(--pr-text-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--pr-border)]"
          style={{ backgroundColor: 'var(--pr-modal-bg)' }}
        >
          <div className="flex items-center gap-2">
            <FolderTree size={18} className="text-[var(--pr-accent)]" />
            <div>
              <h2 className="text-base font-semibold text-[var(--pr-heading)]">
                Categories & Subcategories
              </h2>
              <p className="text-xs text-[var(--pr-text-secondary)]">
                Organize two-level categories, rename safely, archive, or merge duplicates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className="px-5 py-3 border-b border-[var(--pr-border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--pr-panel-bg)]"
          style={{ backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div className="flex items-center gap-1.5">
            {(['expense', 'income'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setScope(s);
                  setMergeSource(null);
                  setMergeTargetId('');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  scope === s
                    ? 'bg-[var(--pr-accent)] text-[var(--pr-accent-fg)]'
                    : 'text-[var(--pr-text-secondary)] hover:bg-[var(--pr-button-hover)] hover:text-[var(--pr-text-primary)]'
                }`}
              >
                {s === 'expense' ? 'Expense Categories' : 'Income Categories'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs text-[var(--pr-text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
        </div>

        {/* Create parent category form */}
        <form onSubmit={handleCreateParent} className="px-5 py-3 border-b border-[var(--pr-border)] flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newParentName}
            onChange={(e) => setNewParentName(e.target.value)}
            placeholder={`New ${scope} category name...`}
            className="pr-input flex-1 min-w-[180px] text-sm"
          />
          <div className="flex items-center gap-1">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNewParentColor(c)}
                className={`w-5 h-5 rounded-full border-2 ${
                  newParentColor === c ? 'border-[var(--pr-text-primary)] scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
          <button type="submit" disabled={!newParentName.trim()} className="pr-btn-primary text-xs px-3 py-1.5">
            <Plus size={14} className="inline mr-1" />
            Add Category
          </button>
        </form>

        {/* Merge panel */}
        {mergeSource && (
          <div
            className="px-5 py-3 border-b border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] space-y-2"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[var(--pr-text-primary)] flex items-center gap-1.5">
                <GitMerge size={14} className="text-[var(--pr-accent)]" />
                Merge "{mergeSource.name}" into:
              </div>
              <button
                type="button"
                onClick={() => {
                  setMergeSource(null);
                  setMergeTargetId('');
                  setMergePreview(null);
                }}
                className="text-xs text-[var(--pr-text-muted)] hover:text-[var(--pr-text-primary)]"
              >
                Cancel merge
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="pr-input text-xs flex-1 min-w-[200px]"
              >
                <option value="">Select destination {mergeSource.parentId ? 'subcategory' : 'category'}...</option>
                {mergeTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!mergeTargetId || merging}
                onClick={() => void handleConfirmMerge()}
                className="pr-btn-primary text-xs px-3 py-1.5"
              >
                {merging ? 'Merging...' : 'Confirm Merge'}
              </button>
            </div>
            {mergePreview && (
              <div className="text-xs text-[var(--pr-text-secondary)]">
                Will reassign <strong>{mergePreview.affectedTransactions}</strong> transaction(s)
                {mergePreview.affectedSubcategories > 0 && (
                  <> and move/merge <strong>{mergePreview.affectedSubcategories}</strong> subcategory(s)</>
                )}
                . "{mergeSource.name}" will be archived safely.
              </div>
            )}
          </div>
        )}

        {/* Tree list */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
          {loading ? (
            <div className="text-sm text-[var(--pr-text-muted)] py-8 text-center">Loading categories...</div>
          ) : topLevel.length === 0 ? (
            <div className="text-sm text-[var(--pr-text-muted)] py-8 text-center">
              No {scope} categories found. Add one above.
            </div>
          ) : (
            topLevel.map((parent) => {
              const children = subsByParent.get(parent.id) || [];
              const expanded = expandedParents[parent.id] ?? children.length > 0;
              return (
                <div
                  key={parent.id}
                  data-category-row={parent.id}
                  data-archived={parent.archived ? 'true' : 'false'}
                  className={`rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] overflow-hidden ${
                    parent.archived ? 'opacity-75' : 'opacity-100'
                  }`}
                  style={{ backgroundColor: 'var(--pr-panel-bg)' }}
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedParents((prev) => ({ ...prev, [parent.id]: !expanded }))
                        }
                        className="p-0.5 text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] cursor-pointer"
                        aria-label={expanded ? 'Collapse' : 'Expand'}
                      >
                        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: parent.color || 'var(--pr-accent)' }}
                      />
                      {editingId === parent.id ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleRename(parent.id);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                            className="pr-input py-0.5 text-xs flex-1"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRename(parent.id)}
                            className="p-1 text-[var(--pr-success)] cursor-pointer"
                            title="Save rename"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1 text-[var(--pr-text-secondary)] cursor-pointer"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-sm font-medium text-[var(--pr-text-primary)] truncate">
                            {parent.name}
                          </span>
                          <span className="text-[11px] text-[var(--pr-text-secondary)]">
                            ({parent.usageCount || 0} tx · {children.length} sub)
                          </span>
                          {parent.archived && (
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-elevated-bg)] text-[var(--pr-text-secondary)] font-medium"
                              style={{ backgroundColor: 'var(--pr-panel-elevated-bg)' }}
                            >
                              Archived
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!parent.archived && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingSubFor(addingSubFor === parent.id ? null : parent.id);
                            setNewSubName('');
                            setExpandedParents((prev) => ({ ...prev, [parent.id]: true }));
                          }}
                          className="px-2 py-1 rounded text-[11px] font-medium text-[var(--pr-link)] hover:bg-[var(--pr-accent-subtle-bg)] cursor-pointer"
                          title="Add subcategory"
                        >
                          + Sub
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(parent.id);
                          setEditingName(parent.name);
                        }}
                        className="p-1.5 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                        title="Rename"
                      >
                        <Pencil size={13} />
                      </button>
                      {!parent.archived && (
                        <button
                          type="button"
                          onClick={() => {
                            setMergeSource(parent);
                            setMergeTargetId('');
                          }}
                          className="p-1.5 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          title="Merge into another category"
                        >
                          <GitMerge size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleArchive(parent)}
                        className="p-1.5 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                        title={parent.archived ? 'Restore category' : 'Archive category'}
                      >
                        {parent.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div
                      className="border-t border-[var(--pr-border)] pl-9 pr-3 py-2 space-y-1.5 bg-[var(--pr-panel-alt-bg)]"
                      style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      {addingSubFor === parent.id && (
                        <div className="flex items-center gap-2 pb-1">
                          <input
                            type="text"
                            autoFocus
                            value={newSubName}
                            onChange={(e) => setNewSubName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCreateSub(parent.id);
                              } else if (e.key === 'Escape') {
                                setAddingSubFor(null);
                              }
                            }}
                            placeholder={`New subcategory under ${parent.name}...`}
                            className="pr-input py-1 text-xs flex-1"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCreateSub(parent.id)}
                            disabled={!newSubName.trim()}
                            className="pr-btn-primary text-xs px-2.5 py-1"
                          >
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddingSubFor(null)}
                            className="pr-btn text-xs px-2 py-1"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {children.length === 0 ? (
                        <div className="text-[11px] text-[var(--pr-text-secondary)] italic">
                          No subcategories yet
                        </div>
                      ) : (
                        children.map((sub) => (
                          <div
                            key={sub.id}
                            data-subcategory-row={sub.id}
                            data-archived={sub.archived ? 'true' : 'false'}
                            className={`flex items-center justify-between gap-2 py-1.5 px-2.5 rounded border border-transparent bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] transition-colors ${
                              sub.archived ? 'opacity-75' : 'opacity-100'
                            }`}
                            style={{ backgroundColor: 'var(--pr-panel-bg)' }}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {editingId === sub.id ? (
                                <div className="flex items-center gap-1.5 flex-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void handleRename(sub.id);
                                      } else if (e.key === 'Escape') {
                                        setEditingId(null);
                                      }
                                    }}
                                    className="pr-input py-0.5 text-xs flex-1"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void handleRename(sub.id)}
                                    className="p-1 text-[var(--pr-success)] cursor-pointer"
                                  >
                                    <Check size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                    className="p-1 text-[var(--pr-text-secondary)] cursor-pointer"
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: sub.color || parent.color || 'var(--pr-accent)' }}
                                  />
                                  <span className="text-xs font-medium text-[var(--pr-text-primary)] truncate">
                                    {sub.name}
                                  </span>
                                  <span className="text-[11px] text-[var(--pr-text-secondary)]">
                                    ({sub.usageCount || 0})
                                  </span>
                                  {sub.archived && (
                                    <span
                                      className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-elevated-bg)] text-[var(--pr-text-secondary)] font-medium"
                                      style={{ backgroundColor: 'var(--pr-panel-elevated-bg)' }}
                                    >
                                      Archived
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(sub.id);
                                  setEditingName(sub.name);
                                }}
                                className="p-1 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                                title="Rename subcategory"
                              >
                                <Pencil size={12} />
                              </button>
                              {!sub.archived && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMergeSource(sub);
                                    setMergeTargetId('');
                                  }}
                                  className="p-1 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                                  title="Merge subcategory"
                                >
                                  <GitMerge size={12} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleToggleArchive(sub)}
                                className="p-1 rounded text-[var(--pr-text-secondary)] hover:text-[var(--pr-text-primary)] hover:bg-[var(--pr-button-hover)] cursor-pointer"
                                title={sub.archived ? 'Restore subcategory' : 'Archive subcategory'}
                              >
                                {sub.archived ? <RotateCcw size={12} /> : <Archive size={12} />}
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
