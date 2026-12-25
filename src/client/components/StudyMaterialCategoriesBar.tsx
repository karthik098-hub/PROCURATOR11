import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  FolderInput,
  Info,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { StudyMaterialCategory } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

function formatBytes(bytes = 0): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ApplyPreviewResult {
  sectionName: string;
  willAddTo: Array<{ ownerType: string; ownerId: string; subjectName: string }>;
  alreadyHas: Array<{ ownerType: string; ownerId: string; subjectName: string }>;
}

interface StudyMaterialCategoriesBarProps {
  ownerType: string;
  ownerId: string;
  templateHint?: string | null;
  sectionId?: string | null;
  sectionName?: string | null;
  allowSectionApply?: boolean;
  selectedCategory: string;
  onSelectCategory: (categoryName: string, categoryId?: string) => void;
}

export const StudyMaterialCategoriesBar: React.FC<StudyMaterialCategoriesBarProps> = ({
  ownerType,
  ownerId,
  templateHint,
  sectionId,
  sectionName,
  allowSectionApply = false,
  selectedCategory,
  onSelectCategory,
}) => {
  const { dataRevision, bumpDataRevision, toast } = useProcurator();
  const [categories, setCategories] = useState<StudyMaterialCategory[]>([]);
  const [showArchived, setShowArchived] = useState(false);

  // Context menu
  const [menu, setMenu] = useState<{ cat: StudyMaterialCategory; x: number; y: number } | null>(null);

  // Add Category Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [applyToSection, setApplyToSection] = useState(false);
  const [applyPreview, setApplyPreview] = useState<ApplyPreviewResult | null>(null);
  const [saving, setSaving] = useState(false);

  // Rename Modal
  const [renameTarget, setRenameTarget] = useState<StudyMaterialCategory | null>(null);
  const [renameVal, setRenameVal] = useState('');

  // Properties Modal
  const [propsTarget, setPropsTarget] = useState<StudyMaterialCategory | null>(null);

  // Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<StudyMaterialCategory | null>(null);
  const [deleteMoveTargetId, setDeleteMoveTargetId] = useState<string>('');

  const loadCategories = useCallback(async () => {
    if (!ownerType || !ownerId) return;
    const qs = new URLSearchParams({
      ownerType,
      ownerId,
      includeArchived: 'true',
    });
    if (templateHint) qs.set('templateHint', templateHint);
    const list = await api.get<StudyMaterialCategory[]>(`/api/study-hub/material-categories?${qs.toString()}`);
    setCategories(list);
    return list;
  }, [ownerType, ownerId, templateHint]);

  useEffect(() => {
    loadCategories()
      .then((list) => {
        if (!list || list.length === 0) return;
        const active = list.filter((c) => !c.archived);
        const pool = active.length > 0 ? active : list;
        if (!pool.some((c) => c.name === selectedCategory)) {
          onSelectCategory(pool[0].name, pool[0].id);
        }
      })
      .catch(() => {});
  }, [loadCategories, dataRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);

  // Live preview when applying a new category to all subjects in a section
  useEffect(() => {
    if (!addOpen || !applyToSection || !sectionId || !newName.trim()) {
      setApplyPreview(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .post<ApplyPreviewResult>('/api/study-hub/material-categories/apply-preview', {
          sectionId,
          name: newName.trim(),
          excludeOwnerId: ownerId,
        })
        .then(setApplyPreview)
        .catch(() => setApplyPreview(null));
    }, 150);
    return () => clearTimeout(timer);
  }, [addOpen, applyToSection, sectionId, newName, ownerId]);

  const activeCategories = categories.filter((c) => !c.archived);
  const archivedCategories = categories.filter((c) => c.archived);
  const visibleCategories = showArchived ? categories : activeCategories;

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || saving) return;
    setSaving(true);
    try {
      const res = await api.post<{
        category: StudyMaterialCategory;
        appliedCount: number;
        skippedDuplicates: string[];
      }>('/api/study-hub/material-categories', {
        ownerType,
        ownerId,
        name: newName.trim(),
        applyToSectionId: allowSectionApply && applyToSection && sectionId ? sectionId : null,
      });
      setAddOpen(false);
      setNewName('');
      setApplyToSection(false);
      setApplyPreview(null);
      await loadCategories();
      onSelectCategory(res.category.name, res.category.id);
      bumpDataRevision();
      toast(
        res.appliedCount > 1
          ? `Added category "${res.category.name}" across ${res.appliedCount} subjects`
          : `Added category "${res.category.name}"`,
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameVal.trim()) return;
    try {
      const updated = await api.put<StudyMaterialCategory>(`/api/study-hub/material-categories/${renameTarget.id}`, {
        name: renameVal.trim(),
      });
      if (selectedCategory === renameTarget.name) {
        onSelectCategory(updated.name, updated.id);
      }
      setRenameTarget(null);
      await loadCategories();
      bumpDataRevision();
      toast(`Renamed category to "${updated.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleReorder = async (cat: StudyMaterialCategory, delta: -1 | 1) => {
    const idx = activeCategories.findIndex((c) => c.id === cat.id);
    if (idx < 0) return;
    const swapIdx = idx + delta;
    if (swapIdx < 0 || swapIdx >= activeCategories.length) return;
    const reordered = [...activeCategories];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);
    const orderedIds = [...reordered.map((c) => c.id), ...archivedCategories.map((c) => c.id)];
    await api.post('/api/study-hub/material-categories/reorder', { ownerType, ownerId, orderedIds });
    await loadCategories();
    bumpDataRevision();
  };

  const handleToggleArchive = async (cat: StudyMaterialCategory) => {
    try {
      await api.put(`/api/study-hub/material-categories/${cat.id}`, { archived: !cat.archived });
      const next = await loadCategories();
      if (!cat.archived && selectedCategory === cat.name && next) {
        const firstActive = next.find((c) => !c.archived && c.id !== cat.id);
        if (firstActive) onSelectCategory(firstActive.name, firstActive.id);
      }
      bumpDataRevision();
      toast(cat.archived ? `Unarchived "${cat.name}"` : `Archived "${cat.name}"`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await api.del<{ deleted: true; batchId: string; movedToCategoryName?: string | null }>(
        `/api/study-hub/material-categories/${deleteTarget.id}`,
        { moveFilesToCategoryId: deleteMoveTargetId || null }
      );
      const deletedName = deleteTarget.name;
      setDeleteTarget(null);
      setDeleteMoveTargetId('');
      const next = await loadCategories();
      if (selectedCategory === deletedName && next && next.length > 0) {
        const fallback = next.find((c) => !c.archived) || next[0];
        onSelectCategory(fallback.name, fallback.id);
      }
      bumpDataRevision();
      toast(
        res.movedToCategoryName
          ? `Deleted "${deletedName}" and moved items to "${res.movedToCategoryName}"`
          : `Moved "${deletedName}" to Recycle Bin`,
        'info',
        { batchId: res.batchId }
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleCategories.map((cat) => {
          const isActive = selectedCategory === cat.name;
          return (
            <div
              key={cat.id}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({
                  cat,
                  x: Math.min(window.innerWidth - 200, Math.max(8, e.clientX)),
                  y: Math.min(window.innerHeight - 240, Math.max(8, e.clientY)),
                });
              }}
              className={`group inline-flex items-center rounded border text-xs font-medium transition-colors ${
                cat.archived ? 'opacity-65' : ''
              }`}
              style={{
                backgroundColor: isActive ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                color: isActive ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                borderColor: isActive ? 'transparent' : 'var(--pr-border)',
              }}
            >
              <button
                type="button"
                onClick={() => onSelectCategory(cat.name, cat.id)}
                className="pl-3 pr-1.5 py-1.5 flex items-center gap-1.5"
              >
                <span>{cat.name}</span>
                {typeof cat.fileCount === 'number' && cat.fileCount > 0 && (
                  <span
                    className="text-[10px] font-mono-tabular opacity-75"
                    title={`${cat.fileCount} file(s)`}
                  >
                    ({cat.fileCount})
                  </span>
                )}
                {cat.archived && <span className="text-[10px] italic">(Archived)</span>}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu({
                    cat,
                    x: Math.min(window.innerWidth - 200, Math.max(8, rect.left)),
                    y: Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 4)),
                  });
                }}
                className="pr-1.5 pl-0.5 py-1.5 opacity-60 group-hover:opacity-100"
                title={`Category options for ${cat.name}`}
                aria-label={`Category options for ${cat.name}`}
              >
                <MoreVertical className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setNewName('');
            setApplyToSection(false);
            setApplyPreview(null);
            setAddOpen(true);
          }}
          className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> Category
        </button>

        {archivedCategories.length > 0 && (
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="text-[11px] px-2 py-1 rounded hover:underline"
            style={{ color: 'var(--pr-text-secondary)' }}
          >
            {showArchived ? 'Hide Archived' : `Show Archived (${archivedCategories.length})`}
          </button>
        )}
      </div>

      {/* Category Context Menu */}
      {menu && (
        <div
          className="fixed z-[80] w-48 pr-panel-elevated py-1 text-xs shadow-xl border rounded-md"
          style={{
            left: menu.x,
            top: menu.y,
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const t = menu.cat;
              setMenu(null);
              setRenameTarget(t);
              setRenameVal(t.name);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil className="w-3.5 h-3.5" /> Rename
          </button>
          {!menu.cat.archived && (
            <>
              <button
                type="button"
                onClick={() => {
                  const t = menu.cat;
                  setMenu(null);
                  void handleReorder(t, -1);
                }}
                disabled={activeCategories.findIndex((c) => c.id === menu.cat.id) <= 0}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Move Left
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = menu.cat;
                  setMenu(null);
                  void handleReorder(t, 1);
                }}
                disabled={activeCategories.findIndex((c) => c.id === menu.cat.id) >= activeCategories.length - 1}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)] disabled:opacity-40"
              >
                <ArrowRight className="w-3.5 h-3.5" /> Move Right
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const t = menu.cat;
              setMenu(null);
              void handleToggleArchive(t);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            {menu.cat.archived ? (
              <>
                <ArchiveRestore className="w-3.5 h-3.5" /> Unarchive
              </>
            ) : (
              <>
                <Archive className="w-3.5 h-3.5" /> Archive
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              const t = menu.cat;
              setMenu(null);
              setPropsTarget(t);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Info className="w-3.5 h-3.5" /> Properties
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-divider)' }} />
          <button
            type="button"
            onClick={() => {
              const t = menu.cat;
              setMenu(null);
              setDeleteTarget(t);
              setDeleteMoveTargetId('');
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete...
          </button>
        </div>
      )}

      {/* Add Category Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAddOpen(false);
          }}
        >
          <form
            onSubmit={handleAddCategory}
            className="w-full max-w-md rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Add Material Category</h4>
              <button type="button" onClick={() => setAddOpen(false)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Lab Records, Assignments, Cheatsheets"
              className="pr-input w-full px-3 py-1.5 text-xs"
            />

            {allowSectionApply && sectionId && (
              <div className="p-2.5 rounded border space-y-2 text-xs" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyToSection}
                    onChange={(e) => setApplyToSection(e.target.checked)}
                    className="mt-0.5 accent-[var(--pr-accent)]"
                  />
                  <span>
                    Also apply to all subjects in <strong>{sectionName || 'this section'}</strong>
                    <span className="block text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      Unchecked adds this category to this workspace only.
                    </span>
                  </span>
                </label>

                {applyToSection && applyPreview && (
                  <div className="text-[11px] pt-1 border-t space-y-1" style={{ borderColor: 'var(--pr-divider)', color: 'var(--pr-text-secondary)' }}>
                    <div>
                      Will add to <strong>{applyPreview.willAddTo.length}</strong> sibling subject(s) in{' '}
                      {applyPreview.sectionName}.
                    </div>
                    {applyPreview.alreadyHas.length > 0 && (
                      <div>
                        Skips {applyPreview.alreadyHas.length} subject(s) that already have &quot;{newName.trim()}&quot;.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={saving || !newName.trim()} className="pr-btn-accent px-4 py-1.5 text-xs">
                {saving ? 'Adding...' : 'Add Category'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Category Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">Rename Category</h4>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              All existing files and folders stay preserved under the updated category name.
            </p>
            <input
              type="text"
              required
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              className="pr-input w-full px-3 py-1.5 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenameTarget(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Properties Modal */}
      {propsTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPropsTarget(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Category Properties</h4>
              <button type="button" onClick={() => setPropsTarget(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Name</span>
                <span className="font-semibold">{propsTarget.name}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Files</span>
                <span className="font-mono-tabular">{propsTarget.fileCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Folders</span>
                <span className="font-mono-tabular">{propsTarget.folderCount ?? 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Total Size</span>
                <span className="font-mono-tabular">{formatBytes(propsTarget.totalBytes ?? 0)}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Status</span>
                <span>{propsTarget.archived ? 'Archived' : 'Active'}</span>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button type="button" onClick={() => setPropsTarget(null)} className="pr-btn px-3 py-1 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Category Modal (Choose Move Files or Send to Recycle Bin) */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-lg border p-4 space-y-3 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Delete Category &quot;{deleteTarget.name}&quot;?</h4>
              <button type="button" onClick={() => setDeleteTarget(null)} className="pr-icon-btn">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Contains <strong>{deleteTarget.fileCount ?? 0}</strong> file(s) and{' '}
              <strong>{deleteTarget.folderCount ?? 0}</strong> folder(s) ({formatBytes(deleteTarget.totalBytes ?? 0)}).
            </p>

            {categories.filter((c) => c.id !== deleteTarget.id && !c.archived).length > 0 && (
              <div className="space-y-1.5">
                <label className="block font-medium flex items-center gap-1.5">
                  <FolderInput className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                  Handling for attached files & folders
                </label>
                <select
                  value={deleteMoveTargetId}
                  onChange={(e) => setDeleteMoveTargetId(e.target.value)}
                  className="pr-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">Send category and attached files to Recycle Bin</option>
                  {categories
                    .filter((c) => c.id !== deleteTarget.id && !c.archived)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        Move all files & folders into &quot;{c.name}&quot; first
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setDeleteTarget(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="pr-btn px-3.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--pr-error)', color: '#fff', borderColor: 'transparent' }}
              >
                {deleteMoveTargetId ? 'Move Files & Delete Category' : 'Move to Recycle Bin'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
