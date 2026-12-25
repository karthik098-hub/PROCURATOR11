import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { CATEGORY_SCOPE_META } from '../../shared/categoryDefaults';
import type { CategoryRecord, CategoryScope, RestoreDefaultsPreview } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { useSelectionDeleteShortcut } from '../hooks/useSelectionDeleteShortcut';
import { CategoryDeleteModal } from './CategoryDeleteModal';

const ALL_SCOPES = Object.keys(CATEGORY_SCOPE_META) as CategoryScope[];

interface CategoryManagerPanelProps {
  initialScope?: CategoryScope;
  lockScope?: boolean;
  onChanged?: () => void;
}

export const CategoryManagerPanel: React.FC<CategoryManagerPanelProps> = ({
  initialScope = 'expense',
  lockScope = false,
  onChanged,
}) => {
  const { categories, refreshCategories, bumpDataRevision, toast } = useProcurator();
  const [activeScope, setActiveScope] = useState<CategoryScope>(initialScope);
  const [newName, setNewName] = useState('');
  const [showArchived, setShowArchived] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CategoryRecord | null>(null);
  const [menuState, setMenuState] = useState<{ cat: CategoryRecord; x: number; y: number } | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    scope?: CategoryScope;
    preview: RestoreDefaultsPreview;
  } | null>(null);
  const [restoringDefaults, setRestoringDefaults] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveScope(initialScope);
  }, [initialScope]);

  useEffect(() => {
    void refreshCategories();
  }, [refreshCategories]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!menuState) return;
    const close = () => setMenuState(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuState]);

  const scopedCategories = useMemo(() => {
    return categories
      .filter((c) => c.scope === activeScope && (showArchived || !c.archived))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [categories, activeScope, showArchived]);

  const selectedCategory = useMemo(
    () => scopedCategories.find((c) => c.id === selectedId) || null,
    [scopedCategories, selectedId]
  );

  useSelectionDeleteShortcut({
    enabled: !deleteTarget && !restorePreview && !editingId,
    hasSelection: Boolean(selectedCategory),
    containerRef: listRef,
    onDelete: () => {
      if (selectedCategory) setDeleteTarget(selectedCategory);
    },
  });

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      toast('Enter a category name first', 'warning');
      return;
    }
    try {
      const created = await api.post<CategoryRecord>('/api/categories', {
        scope: activeScope,
        name: trimmed,
      });
      setNewName('');
      await refreshCategories();
      bumpDataRevision();
      onChanged?.();
      setSelectedId(created.id);
      toast(`Created "${created.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create category', 'error');
    }
  };

  const handleSaveRename = async (cat: CategoryRecord) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      toast('Name cannot be empty', 'warning');
      return;
    }
    if (trimmed === cat.name) {
      setEditingId(null);
      return;
    }
    try {
      await api.put(`/api/categories/${encodeURIComponent(cat.id)}`, { name: trimmed });
      setEditingId(null);
      await refreshCategories();
      bumpDataRevision();
      onChanged?.();
      toast(`Renamed to "${trimmed}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to rename category', 'error');
    }
  };

  const handleToggleArchive = async (cat: CategoryRecord) => {
    try {
      await api.put(`/api/categories/${encodeURIComponent(cat.id)}`, { archived: !cat.archived });
      await refreshCategories();
      bumpDataRevision();
      onChanged?.();
      toast(cat.archived ? `Unarchived "${cat.name}"` : `Archived "${cat.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update archive status', 'error');
    }
  };

  const handleMove = async (cat: CategoryRecord, dir: -1 | 1) => {
    const idx = scopedCategories.findIndex((c) => c.id === cat.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= scopedCategories.length) return;
    const reordered = [...scopedCategories];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);
    try {
      await api.post('/api/categories/reorder', {
        scope: activeScope,
        orderedIds: reordered.map((c) => c.id),
      });
      await refreshCategories();
      bumpDataRevision();
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to reorder categories', 'error');
    }
  };

  const handleOpenRestoreDefaults = async (allScopes: boolean) => {
    try {
      const url = allScopes
        ? '/api/categories/defaults/preview'
        : `/api/categories/defaults/preview?scope=${encodeURIComponent(activeScope)}`;
      const preview = await api.get<RestoreDefaultsPreview>(url);
      setRestorePreview({
        scope: allScopes ? undefined : activeScope,
        preview,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load defaults preview', 'error');
    }
  };

  const handleConfirmRestoreDefaults = async () => {
    if (!restorePreview) return;
    setRestoringDefaults(true);
    try {
      const res = await api.post<{ createdCount: number; restoredCount: number; skippedCount: number }>(
        '/api/categories/defaults/restore',
        { scope: restorePreview.scope, confirm: true }
      );
      setRestorePreview(null);
      await refreshCategories();
      bumpDataRevision();
      onChanged?.();
      toast(
        `Restored ${res.createdCount + res.restoredCount} default category entry(s)`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restore failed', 'error');
    } finally {
      setRestoringDefaults(false);
    }
  };

  const openContextMenu = useCallback((e: React.MouseEvent, cat: CategoryRecord) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(cat.id);
    const x = Math.min(window.innerWidth - 200, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - 220, Math.max(8, e.clientY));
    setMenuState({ cat, x, y });
  }, []);

  const meta = CATEGORY_SCOPE_META[activeScope];

  return (
    <div className="space-y-4">
      {!lockScope && (
        <div className="flex flex-wrap gap-1.5">
          {ALL_SCOPES.map((sc) => {
            const active = sc === activeScope;
            return (
              <button
                key={sc}
                onClick={() => {
                  setActiveScope(sc);
                  setSelectedId(null);
                  setEditingId(null);
                }}
                className="px-2.5 py-1.5 rounded text-xs font-medium border transition-colors"
                style={{
                  backgroundColor: active ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-bg)',
                  borderColor: active ? 'var(--pr-accent-border)' : 'var(--pr-border)',
                  color: active ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                }}
              >
                {CATEGORY_SCOPE_META[sc].label}
              </button>
            );
          })}
        </div>
      )}

      <div className="pr-panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <Tag size={14} style={{ color: 'var(--pr-accent)' }} />
              {meta.label}
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Used in {meta.moduleLabel}. Default and custom categories support rename, archive, reorder, and Recycle Bin deletion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowArchived((v) => !v)}
              className="pr-btn text-xs py-1 px-2.5"
              title="Toggle archived categories"
            >
              {showArchived ? <Eye size={13} /> : <EyeOff size={13} />}
              {showArchived ? 'Showing Archived' : 'Active Only'}
            </button>
            <button
              onClick={() => handleOpenRestoreDefaults(false)}
              className="pr-btn text-xs py-1 px-2.5"
            >
              <RotateCcw size={13} /> Restore {meta.label} Defaults
            </button>
            {!lockScope && (
              <button
                onClick={() => handleOpenRestoreDefaults(true)}
                className="pr-btn text-xs py-1 px-2.5"
              >
                <RotateCcw size={13} /> Restore All Scopes
              </button>
            )}
          </div>
        </div>

        {/* Add New Category Bar */}
        <div className="flex items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate();
            }}
            placeholder={`Add new ${meta.label.toLowerCase()} entry...`}
            className="pr-input flex-1 text-xs"
          />
          <button onClick={handleCreate} className="pr-btn pr-btn-primary text-xs py-1.5 px-3">
            <Plus size={14} /> Add
          </button>
        </div>

        {/* Focused Selection Toolbar */}
        {selectedCategory && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border text-xs"
            style={{
              backgroundColor: 'var(--pr-accent-subtle-bg)',
              borderColor: 'var(--pr-accent-border)',
            }}
          >
            <div>
              Selected: <strong style={{ color: 'var(--pr-heading)' }}>{selectedCategory.name}</strong>
              <span className="ml-2 font-mono text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                ({selectedCategory.usageCount ?? 0} linked)
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setEditingId(selectedCategory.id);
                  setEditingName(selectedCategory.name);
                }}
                className="pr-btn text-[11px] py-1 px-2"
              >
                <Pencil size={12} /> Rename
              </button>
              <button
                onClick={() => handleToggleArchive(selectedCategory)}
                className="pr-btn text-[11px] py-1 px-2"
              >
                <Archive size={12} /> {selectedCategory.archived ? 'Restore' : 'Archive'}
              </button>
              <button
                onClick={() => setDeleteTarget(selectedCategory)}
                className="pr-btn text-[11px] py-1 px-2"
                style={{ color: 'var(--pr-error)' }}
              >
                <Trash2 size={12} /> Delete
              </button>
            </div>
          </div>
        )}

        {/* Categories List */}
        <div
          ref={listRef}
          tabIndex={0}
          className="divide-y border rounded overflow-hidden outline-none"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          {scopedCategories.length === 0 ? (
            <div className="p-6 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No categories in this view. Add one above or use Restore Defaults.
            </div>
          ) : (
            scopedCategories.map((cat, idx) => {
              const isSelected = selectedId === cat.id;
              const isEditing = editingId === cat.id;
              return (
                <div
                  key={cat.id}
                  onClick={() => setSelectedId(cat.id)}
                  onContextMenu={(e) => openContextMenu(e, cat)}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors cursor-pointer"
                  style={{
                    backgroundColor: isSelected ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveRename(cat);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="pr-input py-1 px-2 text-xs flex-1"
                          autoFocus
                        />
                        <button
                          onClick={() => handleSaveRename(cat)}
                          className="pr-btn pr-btn-primary py-1 px-2 text-[11px]"
                        >
                          <Check size={12} />
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="pr-btn py-1 px-2 text-[11px]"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <>
                        {cat.isSystemLocked && (
                          <span title={cat.systemReason || 'System fallback'} className="inline-flex">
                            <Lock size={12} style={{ color: 'var(--pr-warning)' }} />
                          </span>
                        )}
                        <span
                          className={`font-medium truncate ${cat.archived ? 'line-through opacity-70' : ''}`}
                          style={{ color: 'var(--pr-heading)' }}
                        >
                          {cat.name}
                        </span>
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'var(--pr-border)',
                            color: 'var(--pr-text-secondary)',
                          }}
                        >
                          {cat.isSystemLocked ? 'System Fallback' : cat.isDefault ? 'Default' : 'Custom'}
                        </span>
                        {cat.archived && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded border"
                            style={{
                              borderColor: 'var(--pr-warning)',
                              color: 'var(--pr-warning)',
                            }}
                          >
                            Archived
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <span className="font-mono text-[11px] px-2" style={{ color: 'var(--pr-text-secondary)' }}>
                      {cat.usageCount ?? 0} used
                    </span>
                    <button
                      disabled={idx === 0}
                      onClick={() => handleMove(cat, -1)}
                      className="p-1 rounded hover:opacity-80 disabled:opacity-30"
                      title="Move Up"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      disabled={idx === scopedCategories.length - 1}
                      onClick={() => handleMove(cat, 1)}
                      className="p-1 rounded hover:opacity-80 disabled:opacity-30"
                      title="Move Down"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setSelectedId(cat.id);
                        setMenuState({
                          cat,
                          x: Math.min(window.innerWidth - 190, Math.max(8, rect.right - 180)),
                          y: Math.min(window.innerHeight - 210, Math.max(8, rect.bottom + 4)),
                        });
                      }}
                      className="p-1 rounded hover:opacity-80"
                      aria-label={`Actions for ${cat.name}`}
                      title="Actions"
                    >
                      <MoreVertical size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Three-dot & Right-Click Context Menu */}
      {menuState && (
        <div
          className="fixed z-[75] w-48 pr-panel-elevated py-1 text-xs shadow-lg"
          style={{
            left: menuState.x,
            top: menuState.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setEditingId(menuState.cat.id);
              setEditingName(menuState.cat.name);
              setMenuState(null);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Pencil size={13} /> Rename
          </button>
          <button
            onClick={() => {
              const target = menuState.cat;
              setMenuState(null);
              void handleToggleArchive(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Archive size={13} /> {menuState.cat.archived ? 'Restore (Unarchive)' : 'Archive / Hide'}
          </button>
          <button
            onClick={() => {
              const target = menuState.cat;
              setMenuState(null);
              void handleMove(target, -1);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <ArrowUp size={13} /> Move Up
          </button>
          <button
            onClick={() => {
              const target = menuState.cat;
              setMenuState(null);
              void handleMove(target, 1);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <ArrowDown size={13} /> Move Down
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
          <button
            onClick={() => {
              setDeleteTarget(menuState.cat);
              setMenuState(null);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
            style={{ color: menuState.cat.isSystemLocked ? 'var(--pr-warning)' : 'var(--pr-error)' }}
          >
            {menuState.cat.isSystemLocked ? <Lock size={13} /> : <Trash2 size={13} />}
            {menuState.cat.isSystemLocked ? 'System Protection Info...' : 'Delete...'}
          </button>
        </div>
      )}

      {/* Restore Defaults Confirmation Preview Modal */}
      {restorePreview && (
        <div
          className="fixed inset-0 z-[72] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setRestorePreview(null)}
        >
          <div
            className="w-full max-w-md pr-panel-elevated p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Restore Default Categories Preview
              </h3>
              <button onClick={() => setRestorePreview(null)} className="p-1">
                <X size={16} />
              </button>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Active existing categories (including custom categories and renamed defaults) will be preserved without duplicates. Currently active entries:{' '}
              <strong className="font-mono">{restorePreview.preview.alreadyPresentCount}</strong>.
            </p>
            {restorePreview.preview.toCreate.length + restorePreview.preview.toRestore.length === 0 ? (
              <div
                className="p-3 rounded border"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                All default categories in this scope are already present. Nothing needs to be added.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto border rounded divide-y" style={{ borderColor: 'var(--pr-border)' }}>
                {restorePreview.preview.toRestore.map((item) => (
                  <div key={`restore-${item.id}`} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        {item.name}
                      </span>
                      <span className="ml-2 text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        ({CATEGORY_SCOPE_META[item.scope].label})
                      </span>
                    </div>
                    <span className="text-[10px] font-mono" style={{ color: 'var(--pr-accent)' }}>
                      Restore from Bin / Archive
                    </span>
                  </div>
                ))}
                {restorePreview.preview.toCreate.map((item) => (
                  <div key={item.seedKey} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        {item.name}
                      </span>
                      <span className="ml-2 text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        ({CATEGORY_SCOPE_META[item.scope].label})
                      </span>
                    </div>
                    <span className="text-[10px] font-mono" style={{ color: 'var(--pr-accent)' }}>
                      Create
                    </span>
                  </div>
                ))}
              </div>
            )}
            {restorePreview.preview.skippedDuplicates.length > 0 && (
              <div className="p-2 rounded border text-[11px]" style={{ borderColor: 'var(--pr-warning)', color: 'var(--pr-text-secondary)' }}>
                Skipped {restorePreview.preview.skippedDuplicates.length} duplicate(s):{' '}
                {restorePreview.preview.skippedDuplicates.map((d) => d.name).join(', ')}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button onClick={() => setRestorePreview(null)} className="pr-btn text-xs py-1.5 px-3">
                Cancel
              </button>
              <button
                disabled={
                  restoringDefaults ||
                  restorePreview.preview.toCreate.length + restorePreview.preview.toRestore.length === 0
                }
                onClick={handleConfirmRestoreDefaults}
                className="pr-btn pr-btn-primary text-xs py-1.5 px-4 disabled:opacity-40"
              >
                {restoringDefaults
                  ? 'Restoring...'
                  : `Confirm Restore (${restorePreview.preview.toCreate.length + restorePreview.preview.toRestore.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / Protection Info Modal */}
      <CategoryDeleteModal
        category={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onCompleted={() => {
          setSelectedId(null);
          onChanged?.();
        }}
      />
    </div>
  );
};

interface CategoryManagerModalProps {
  open: boolean;
  initialScope?: CategoryScope;
  lockScope?: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export const CategoryManagerModal: React.FC<CategoryManagerModalProps> = ({
  open,
  initialScope = 'expense',
  lockScope = false,
  onClose,
  onChanged,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      data-pr-modal-open="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] overflow-y-auto pr-panel-elevated p-5 space-y-4"
        style={{ backgroundColor: 'var(--pr-modal-bg)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--pr-border)' }}>
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Manage Categories &amp; Labels
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Create, rename, archive, reorder, or safely delete categories across modules.
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:opacity-80" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <CategoryManagerPanel initialScope={initialScope} lockScope={lockScope} onChanged={onChanged} />
      </div>
    </div>
  );
};
