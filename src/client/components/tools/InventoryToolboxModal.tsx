import React, { useEffect, useMemo, useState } from 'react';
import { FolderTree, Trash2, X } from 'lucide-react';
import type { InventoryToolbox } from '../../../shared/types';
import { api } from '../../api';

interface InventoryToolboxModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  toolbox?: InventoryToolbox | null;
  defaultParentId?: string | null;
  toolboxes: InventoryToolbox[];
  onClose: () => void;
  onSaved: (tb: InventoryToolbox) => void;
  onError: (msg: string) => void;
}

const COLOR_PRESETS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#64748b',
];

function collectDescendantIds(toolboxes: InventoryToolbox[], rootId: string): Set<string> {
  const byParent = new Map<string, string[]>();
  for (const t of toolboxes) {
    if (t.parentId) {
      const list = byParent.get(t.parentId) || [];
      list.push(t.id);
      byParent.set(t.parentId, list);
    }
  }
  const out = new Set<string>([rootId]);
  const stack = [...(byParent.get(rootId) || [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const next of byParent.get(cur) || []) stack.push(next);
  }
  return out;
}

export const InventoryToolboxModal: React.FC<InventoryToolboxModalProps> = ({
  open,
  mode,
  toolbox,
  defaultParentId = null,
  toolboxes,
  onClose,
  onSaved,
  onError,
}) => {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [storageType, setStorageType] = useState('');
  const [locationNote, setLocationNote] = useState('');
  const [binLabel, setBinLabel] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [archived, setArchived] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && toolbox) {
      setName(toolbox.name || '');
      setParentId(toolbox.parentId || '');
      setStorageType(toolbox.storageType || '');
      setLocationNote(toolbox.locationNote || '');
      setBinLabel(toolbox.binLabel || '');
      setDescription(toolbox.description || '');
      setColor(toolbox.color || '');
      setFavorite(Boolean(toolbox.favorite));
      setArchived(Boolean(toolbox.archived));
    } else {
      setName('');
      setParentId(defaultParentId || '');
      setStorageType('');
      setLocationNote('');
      setBinLabel('');
      setDescription('');
      setColor('');
      setFavorite(false);
      setArchived(false);
    }
  }, [open, mode, toolbox, defaultParentId]);

  const invalidParentIds = useMemo(() => {
    if (mode === 'edit' && toolbox) {
      return collectDescendantIds(toolboxes, toolbox.id);
    }
    return new Set<string>();
  }, [mode, toolbox, toolboxes]);

  const eligibleParents = useMemo(
    () => toolboxes.filter((t) => !t.archived && !invalidParentIds.has(t.id)),
    [toolboxes, invalidParentIds]
  );

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onError('Toolbox name is required.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        parentId: parentId || null,
        storageType: storageType.trim(),
        locationNote: locationNote.trim(),
        binLabel: binLabel.trim(),
        description: description.trim(),
        color: color.trim(),
        favorite,
        ...(mode === 'edit' ? { archived } : {}),
      };
      const saved =
        mode === 'edit' && toolbox
          ? await api.put<InventoryToolbox>(`/api/inventory/toolboxes/${encodeURIComponent(toolbox.id)}`, payload)
          : await api.post<InventoryToolbox>('/api/inventory/toolboxes', payload);
      onSaved(saved);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save toolbox.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'edit' ? 'Edit Toolbox' : 'Create Toolbox'}
    >
      <div
        className="w-full max-w-lg rounded-lg border p-5 shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FolderTree className="h-4 w-4" style={{ color: 'var(--pr-accent)' }} />
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {mode === 'edit' ? `Edit Toolbox` : 'New Toolbox / Storage'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
            style={{ color: 'var(--pr-text-muted)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
              Name *
            </label>
            <input
              type="text"
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Lab Drawer A, Black Toolbox, Shelf 2"
              className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
              style={{
                backgroundColor: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Parent Toolbox (optional)
              </label>
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="w-full rounded-md border px-2.5 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <option value="">Top-level storage</option>
                {eligibleParents.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.pathText || t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Storage Type (free text)
              </label>
              <input
                type="text"
                value={storageType}
                onChange={(e) => setStorageType(e.target.value)}
                placeholder="Drawer, Box, Case, Shelf, Bag..."
                className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Default Bin / Slot Label
              </label>
              <input
                type="text"
                value={binLabel}
                onChange={(e) => setBinLabel(e.target.value)}
                placeholder="e.g., Row 2, Slot C"
                className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Location Note
              </label>
              <input
                type="text"
                value={locationNote}
                onChange={(e) => setLocationNote(e.target.value)}
                placeholder="e.g., Under workbench"
                className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
              Description
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional notes about what lives here..."
              className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
              style={{
                backgroundColor: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium mr-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Color
              </span>
              <button
                type="button"
                onClick={() => setColor('')}
                className="h-5 rounded border px-1.5 text-[10px]"
                style={{
                  borderColor: !color ? 'var(--pr-accent)' : 'var(--pr-border)',
                  color: 'var(--pr-text-secondary)',
                }}
              >
                None
              </button>
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className="h-5 w-5 rounded border transition-transform"
                  style={{
                    backgroundColor: c,
                    borderColor: color === c ? 'var(--pr-heading)' : 'transparent',
                    transform: color === c ? 'scale(1.12)' : undefined,
                  }}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
            <div className="flex items-center gap-4 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={favorite}
                  onChange={(e) => setFavorite(e.target.checked)}
                />
                Favorite
              </label>
              {mode === 'edit' && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={archived}
                    onChange={(e) => setArchived(e.target.checked)}
                  />
                  Archived
                </label>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t pt-3.5" style={{ borderColor: 'var(--pr-border)' }}>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : 'Create Toolbox'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface InventoryToolboxDeleteModalProps {
  open: boolean;
  toolbox: InventoryToolbox | null;
  toolboxes: InventoryToolbox[];
  onClose: () => void;
  onDeleted: (result: { movedItems: number; movedLots: number }) => void;
  onError: (msg: string) => void;
}

export const InventoryToolboxDeleteModal: React.FC<InventoryToolboxDeleteModalProps> = ({
  open,
  toolbox,
  toolboxes,
  onClose,
  onDeleted,
  onError,
}) => {
  const [mode, setMode] = useState<'unassign' | 'move'>('unassign');
  const [targetId, setTargetId] = useState('');
  const [deleting, setDeleting] = useState(false);

  const candidates = useMemo(() => {
    if (!toolbox) return [];
    const blocked = collectDescendantIds(toolboxes, toolbox.id);
    return toolboxes.filter((t) => !t.archived && !blocked.has(t.id));
  }, [toolbox, toolboxes]);

  useEffect(() => {
    if (open) {
      setMode('unassign');
      setTargetId(toolbox?.parentId || candidates[0]?.id || '');
    }
  }, [open, toolbox, candidates]);

  if (!open || !toolbox) return null;

  const handleConfirm = async () => {
    if (mode === 'move' && !targetId) {
      onError('Select a destination toolbox or choose Unassign.');
      return;
    }
    setDeleting(true);
    try {
      const res = await api.del<{ deleted: true; movedItems: number; movedLots: number }>(
        `/api/inventory/toolboxes/${encodeURIComponent(toolbox.id)}?mode=${mode}${mode === 'move' && targetId ? `&targetToolboxId=${encodeURIComponent(targetId)}` : ''}`
      );
      onDeleted(res);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete toolbox.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Delete Toolbox Safely"
    >
      <div
        className="w-full max-w-md rounded-lg border p-5 shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="mb-3 flex items-center gap-2">
          <Trash2 className="h-4 w-4" style={{ color: 'var(--pr-error)' }} />
          <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Delete &ldquo;{toolbox.name}&rdquo;?
          </h2>
        </div>
        <p className="mb-4 text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
          Components and stock records are never deleted. Child toolboxes are safely moved up to the parent level.
          Choose where to place the {toolbox.directItemCount || 0} direct item(s) inside this toolbox:
        </p>

        <div className="space-y-2.5 text-sm">
          <label
            className="flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5"
            style={{
              borderColor: mode === 'unassign' ? 'var(--pr-accent)' : 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
            }}
          >
            <input
              type="radio"
              name="tb-delete-mode"
              checked={mode === 'unassign'}
              onChange={() => setMode('unassign')}
              className="mt-0.5"
            />
            <div>
              <div className="text-xs font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                Move items to Unassigned Storage
              </div>
              <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                Keep every component, note, and stock lot intact with no toolbox assigned.
              </div>
            </div>
          </label>

          <label
            className={`flex items-start gap-2.5 rounded-md border p-2.5 ${candidates.length === 0 ? 'opacity-50' : 'cursor-pointer'}`}
            style={{
              borderColor: mode === 'move' ? 'var(--pr-accent)' : 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
            }}
          >
            <input
              type="radio"
              name="tb-delete-mode"
              disabled={candidates.length === 0}
              checked={mode === 'move'}
              onChange={() => setMode('move')}
              className="mt-0.5"
            />
            <div className="flex-1">
              <div className="text-xs font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                Move items to another toolbox
              </div>
              {mode === 'move' && candidates.length > 0 && (
                <select
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  className="mt-2 w-full rounded border px-2 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.pathText || c.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </label>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirm}
            className="rounded-md px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--pr-error)' }}
          >
            {deleting ? 'Deleting...' : 'Delete Toolbox'}
          </button>
        </div>
      </div>
    </div>
  );
};
