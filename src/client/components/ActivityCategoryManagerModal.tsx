import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FolderTree,
  GitMerge,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Star,
  X,
} from 'lucide-react';
import {
  ACTIVITY_COLOR_PRESETS,
  ACTIVITY_ICON_OPTIONS,
  type ActivityRelationshipType,
} from '../../shared/activityTypes';
import type { ActivityCategoryRecord } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { ActivityCategoryIcon } from './ActivityCategoryIcon';

const RELATIONSHIP_OPTIONS: { value: ActivityRelationshipType; label: string; hint: string }[] = [
  { value: 'academic', label: 'Academic (Subject / Unit)', hint: 'Links to Study Hub subjects, units, and optional question attempts' },
  { value: 'project', label: 'Project (Project / Milestone)', hint: 'Links directly to Projects and project milestones' },
  { value: 'revision', label: 'Revision (Subject / Plan)', hint: 'Links to Subjects and Revision & Review schedules' },
  { value: 'general', label: 'General / Custom', hint: 'Flexible title, task link, resource link, and notes' },
];

export const ActivityCategoriesPanel: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const {
    activityCategories,
    refreshActivityCategories,
    refreshActiveSession,
    bumpDataRevision,
    confirmAction,
    toast,
  } = useProcurator();

  const [showArchived, setShowArchived] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Create category/subcategory state
  const [createParentId, setCreateParentId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('#3b82f6');
  const [newIcon, setNewIcon] = useState('book-open');
  const [newRelType, setNewRelType] = useState<ActivityRelationshipType>('general');
  const [newAllowQ, setNewAllowQ] = useState(false);
  const [newProductive, setNewProductive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Edit category/subcategory state
  const [editingCat, setEditingCat] = useState<ActivityCategoryRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#3b82f6');
  const [editIcon, setEditIcon] = useState('clock');
  const [editRelType, setEditRelType] = useState<ActivityRelationshipType>('general');
  const [editAllowQ, setEditAllowQ] = useState(false);
  const [editProductive, setEditProductive] = useState(true);
  const [editParentId, setEditParentId] = useState<string | null>(null);

  // Merge state
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeOpen, setMergeOpen] = useState(false);

  const parents = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId && (showArchived || !c.archived))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories, showArchived]
  );

  const activeParents = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories]
  );

  const subByParent = useMemo(() => {
    const map = new Map<string, ActivityCategoryRecord[]>();
    for (const c of activityCategories) {
      if (!c.parentId) continue;
      if (!showArchived && c.archived) continue;
      if (!map.has(c.parentId)) map.set(c.parentId, []);
      map.get(c.parentId)!.push(c);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    }
    return map;
  }, [activityCategories, showArchived]);

  const startEdit = (cat: ActivityCategoryRecord) => {
    setEditingCat(cat);
    setEditName(cat.name);
    setEditColor(cat.color);
    setEditIcon(cat.icon);
    setEditRelType(cat.relationshipType);
    setEditAllowQ(Boolean(cat.relationConfig?.allowQuestionsAttempted));
    setEditProductive(cat.relationConfig?.productive !== false);
    setEditParentId(cat.parentId);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || saving) return;
    setSaving(true);
    try {
      await api.post('/api/activity-categories', {
        parentId: createParentId,
        name: newName.trim(),
        color: newColor,
        icon: newIcon,
        relationshipType: newRelType,
        relationConfig: {
          allowTaskLink: true,
          allowResourceLink: true,
          allowQuestionsAttempted: newAllowQ,
          productive: newProductive,
        },
      });
      setNewName('');
      setCreateParentId(null);
      await refreshActivityCategories();
      bumpDataRevision();
      toast('Activity category created', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat || !editName.trim() || saving) return;
    setSaving(true);
    try {
      await api.put(`/api/activity-categories/${editingCat.id}`, {
        name: editName.trim(),
        color: editColor,
        icon: editIcon,
        parentId: editingCat.parentId ? editParentId : null,
        relationshipType: editRelType,
        relationConfig: {
          ...editingCat.relationConfig,
          allowQuestionsAttempted: editAllowQ,
          productive: editProductive,
        },
      });
      setEditingCat(null);
      await Promise.all([refreshActivityCategories(), refreshActiveSession()]);
      bumpDataRevision();
      toast('Category updated across Activity Log & Analytics', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (cat: ActivityCategoryRecord, dir: -1 | 1, siblings: ActivityCategoryRecord[]) => {
    const idx = siblings.findIndex((c) => c.id === cat.id);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;
    const reordered = [...siblings];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    try {
      await api.post('/api/activity-categories/reorder', {
        orderedIds: reordered.map((c) => c.id),
      });
      await refreshActivityCategories();
      bumpDataRevision();
    } catch (err) {
      toast(String(err), 'warning');
    }
  };

  const handleTogglePin = async (cat: ActivityCategoryRecord) => {
    try {
      await api.put(`/api/activity-categories/${cat.id}`, { pinned: !cat.pinned });
      await refreshActivityCategories();
    } catch (err) {
      toast(String(err), 'warning');
    }
  };

  const handleSetDefault = async (cat: ActivityCategoryRecord) => {
    try {
      await api.put(`/api/activity-categories/${cat.id}`, { isDefault: true });
      await refreshActivityCategories();
      toast(`"${cat.name}" set as default activity category`, 'success');
    } catch (err) {
      toast(String(err), 'warning');
    }
  };

  const handleArchiveToggle = async (cat: ActivityCategoryRecord) => {
    if (!cat.archived) {
      const ok = await confirmAction({
        title: `Archive "${cat.name}"?`,
        message: `Archived categories are hidden from quick selectors, while all ${cat.sessionCount ?? 0} recorded Activity Log sessions and historical analytics remain completely intact. You can restore "${cat.name}" anytime.`,
        confirmLabel: 'Archive Category',
        tone: 'warning',
      });
      if (!ok) return;
    }
    try {
      await api.post(`/api/activity-categories/${cat.id}/${cat.archived ? 'restore' : 'archive'}`);
      await refreshActivityCategories();
      bumpDataRevision();
      toast(cat.archived ? `Restored "${cat.name}"` : `Archived "${cat.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  const handleMerge = async () => {
    if (!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId) return;
    const src = activityCategories.find((c) => c.id === mergeSourceId);
    const tgt = activityCategories.find((c) => c.id === mergeTargetId);
    if (!src || !tgt) return;
    const ok = await confirmAction({
      title: `Merge "${src.name}" into "${tgt.name}"?`,
      message: `All ${src.sessionCount ?? 0} Activity Log sessions, subcategories, planner links, and targets under "${src.name}" will move permanently into "${tgt.name}", and "${src.name}" will be archived.`,
      confirmLabel: 'Confirm Merge',
      tone: 'warning',
    });
    if (!ok) return;
    try {
      const res = await api.post<{ movedSessions: number }>('/api/activity-categories/merge', {
        sourceId: mergeSourceId,
        targetId: mergeTargetId,
        confirmed: true,
      });
      setMergeOpen(false);
      setMergeSourceId('');
      setMergeTargetId('');
      await Promise.all([refreshActivityCategories(), refreshActiveSession()]);
      bumpDataRevision();
      toast(`Merged "${src.name}" -> "${tgt.name}" (${res.movedSessions} sessions updated)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
            Activity Categories & Subcategories
          </h4>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Customize categories for Current Activity, Activity Log, and Progress & Analytics. Archiving never erases logged history.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMergeOpen((v) => !v)}
            className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1"
          >
            <GitMerge className="w-3.5 h-3.5" /> Merge
          </button>
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="pr-btn px-2.5 py-1.5 text-xs"
          >
            {showArchived ? 'Hide Archived' : 'Show Archived'}
          </button>
        </div>
      </div>

      {/* Create form */}
      <form
        onSubmit={handleCreate}
        className="p-3 rounded-lg border space-y-2.5"
        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
            {createParentId
              ? `Add Subcategory under "${activityCategories.find((c) => c.id === createParentId)?.name || 'Category'}"`
              : 'Create Activity Category'}
          </span>
          {createParentId && (
            <button
              type="button"
              onClick={() => setCreateParentId(null)}
              className="text-[11px] underline"
              style={{ color: 'var(--pr-text-secondary)' }}
            >
              Switch to Top-Level Category
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={createParentId ? 'Subcategory name (e.g. Mock Tests)' : 'Category name (e.g. Research)'}
            className="pr-input px-2.5 py-1.5 text-xs sm:col-span-2"
          />
          <select
            value={newRelType}
            onChange={(e) => setNewRelType(e.target.value as ActivityRelationshipType)}
            className="pr-input px-2.5 py-1.5 text-xs"
            disabled={Boolean(createParentId)}
            title="Context links shown when starting or logging this category"
          >
            {RELATIONSHIP_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={newIcon}
            onChange={(e) => setNewIcon(e.target.value)}
            className="pr-input px-2.5 py-1.5 text-xs"
          >
            {ACTIVITY_ICON_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {ACTIVITY_COLOR_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setNewColor(hex)}
                className="w-5 h-5 rounded-full border flex items-center justify-center"
                style={{
                  backgroundColor: hex,
                  borderColor: newColor.toLowerCase() === hex.toLowerCase() ? '#ffffff' : 'transparent',
                  boxShadow: newColor.toLowerCase() === hex.toLowerCase() ? `0 0 0 2px ${hex}` : undefined,
                }}
                aria-label={`Select color ${hex}`}
              />
            ))}
            <input
              type="color"
              value={newColor}
              onChange={(e) => setNewColor(e.target.value)}
              className="w-6 h-6 rounded border bg-transparent cursor-pointer"
              aria-label="Custom category color"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newAllowQ}
                onChange={(e) => setNewAllowQ(e.target.checked)}
              />
              <span style={{ color: 'var(--pr-text-secondary)' }}>Questions attempted</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newProductive}
                onChange={(e) => setNewProductive(e.target.checked)}
              />
              <span style={{ color: 'var(--pr-text-secondary)' }}>Count in Productive Time</span>
            </label>
            <button
              type="submit"
              disabled={saving || !newName.trim()}
              className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> {createParentId ? 'Add Subcategory' : 'Add Category'}
            </button>
          </div>
        </div>
      </form>

      {/* Merge panel */}
      {mergeOpen && (
        <div
          className="p-3 rounded-lg border space-y-2"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Merge Two Categories
            </span>
            <button type="button" onClick={() => setMergeOpen(false)} className="pr-icon-btn" aria-label="Close merge">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
            <select
              value={mergeSourceId}
              onChange={(e) => setMergeSourceId(e.target.value)}
              className="pr-input px-2.5 py-1.5 text-xs"
            >
              <option value="">Source category (to merge away)...</option>
              {activeParents.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.sessionCount ?? 0} sessions)
                </option>
              ))}
            </select>
            <select
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="pr-input px-2.5 py-1.5 text-xs"
            >
              <option value="">Target category (keep)...</option>
              {activeParents
                .filter((c) => c.id !== mergeSourceId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.sessionCount ?? 0} sessions)
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId}
              onClick={handleMerge}
              className="pr-btn-accent px-3 py-1.5 text-xs disabled:opacity-40"
            >
              Merge Categories
            </button>
          </div>
        </div>
      )}

      {/* Edit panel */}
      {editingCat && (
        <form
          onSubmit={handleSaveEdit}
          className="p-3 rounded-lg border space-y-2.5"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-accent)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Editing "{editingCat.name}"
            </span>
            <button type="button" onClick={() => setEditingCat(null)} className="pr-icon-btn" aria-label="Cancel edit">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="pr-input px-2.5 py-1.5 text-xs"
              placeholder="Category name"
            />
            {editingCat.parentId ? (
              <select
                value={editParentId || ''}
                onChange={(e) => setEditParentId(e.target.value || null)}
                className="pr-input px-2.5 py-1.5 text-xs"
              >
                {activeParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    Parent: {p.name}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={editRelType}
                onChange={(e) => setEditRelType(e.target.value as ActivityRelationshipType)}
                className="pr-input px-2.5 py-1.5 text-xs"
              >
                {RELATIONSHIP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
            <select
              value={editIcon}
              onChange={(e) => setEditIcon(e.target.value)}
              className="pr-input px-2.5 py-1.5 text-xs"
            >
              {ACTIVITY_ICON_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {ACTIVITY_COLOR_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setEditColor(hex)}
                  className="w-5 h-5 rounded-full border"
                  style={{
                    backgroundColor: hex,
                    borderColor: editColor.toLowerCase() === hex.toLowerCase() ? '#ffffff' : 'transparent',
                    boxShadow: editColor.toLowerCase() === hex.toLowerCase() ? `0 0 0 2px ${hex}` : undefined,
                  }}
                />
              ))}
              <input
                type="color"
                value={editColor}
                onChange={(e) => setEditColor(e.target.value)}
                className="w-6 h-6 rounded border bg-transparent cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={editAllowQ} onChange={(e) => setEditAllowQ(e.target.checked)} />
                <span>Questions attempted</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={editProductive} onChange={(e) => setEditProductive(e.target.checked)} />
                <span>Productive</span>
              </label>
              <button type="submit" disabled={saving} className="pr-btn-accent px-3 py-1.5 text-xs flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Save Changes
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Categories List */}
      <div className="space-y-2">
        {parents.map((cat, idx) => {
          const subs = subByParent.get(cat.id) || [];
          const expanded = expandedIds.has(cat.id) || subs.length > 0;
          const totalMin = Math.round((cat.totalDurationSec || 0) / 60);
          return (
            <div
              key={cat.id}
              className="rounded-lg border overflow-hidden"
              style={{
                borderColor: 'var(--pr-border)',
                backgroundColor: 'var(--pr-panel-alt-bg)',
                opacity: cat.archived ? 0.72 : 1,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(cat.id)) next.delete(cat.id);
                        else next.add(cat.id);
                        return next;
                      })
                    }
                    className="p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
                    aria-label={expanded ? 'Collapse subcategories' : 'Expand subcategories'}
                  >
                    {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  <span
                    className="w-6 h-6 rounded flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${cat.color}22`, border: `1px solid ${cat.color}55` }}
                  >
                    <ActivityCategoryIcon icon={cat.icon} color={cat.color} className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                        {cat.name}
                      </span>
                      {cat.isDefault && (
                        <span className="text-[10px] font-medium uppercase tracking-wide" style={{ color: 'var(--pr-accent)' }}>
                          Default
                        </span>
                      )}
                      {cat.archived && (
                        <span className="text-[10px] font-medium uppercase tracking-wide" style={{ color: 'var(--pr-warning)' }}>
                          Archived
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      {RELATIONSHIP_OPTIONS.find((r) => r.value === cat.relationshipType)?.label.split(' ')[0] || 'General'} ·{' '}
                      {cat.sessionCount ?? 0} sessions · {totalMin}m logged · {subs.length} subcategories
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {!cat.archived && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setCreateParentId(cat.id);
                          setNewColor(cat.color);
                          setNewIcon(cat.icon);
                          setNewRelType(cat.relationshipType);
                          setExpandedIds((prev) => new Set(prev).add(cat.id));
                        }}
                        className="pr-btn px-2 py-1 text-[11px] flex items-center gap-1"
                        title="Add subcategory"
                      >
                        <FolderTree className="w-3 h-3" /> Sub
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePin(cat)}
                        className="pr-icon-btn p-1"
                        title={cat.pinned ? 'Unpin from quick picks' : 'Pin to quick picks'}
                      >
                        {cat.pinned ? (
                          <Pin className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                        ) : (
                          <PinOff className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetDefault(cat)}
                        className="pr-icon-btn p-1"
                        title="Set as default category"
                      >
                        <Star
                          className="w-3.5 h-3.5"
                          style={{ color: cat.isDefault ? 'var(--pr-warning)' : undefined }}
                        />
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(cat, -1, parents)}
                        className="pr-icon-btn p-1 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === parents.length - 1}
                        onClick={() => handleMove(cat, 1, parents)}
                        className="pr-icon-btn p-1 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button type="button" onClick={() => startEdit(cat)} className="pr-icon-btn p-1" title="Edit category">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleArchiveToggle(cat)}
                    className="pr-icon-btn p-1"
                    title={cat.archived ? 'Restore category' : 'Archive category'}
                  >
                    {cat.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {expanded && subs.length > 0 && (
                <div className="border-t px-4 py-2 space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                  {subs.map((sub, sIdx) => (
                    <div
                      key={sub.id}
                      className="flex items-center justify-between gap-2 py-1 px-2 rounded"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', opacity: sub.archived ? 0.72 : 1 }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: sub.color }} />
                        <span className="text-xs truncate" style={{ color: 'var(--pr-text-primary)' }}>
                          {sub.name}
                        </span>
                        <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                          {sub.sessionCount ?? 0} sessions · {Math.round((sub.totalDurationSec || 0) / 60)}m
                        </span>
                        {sub.archived && (
                          <span className="text-[10px] uppercase" style={{ color: 'var(--pr-warning)' }}>
                            Archived
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        {!sub.archived && (
                          <>
                            <button
                              type="button"
                              disabled={sIdx === 0}
                              onClick={() => handleMove(sub, -1, subs)}
                              className="pr-icon-btn p-0.5 disabled:opacity-30"
                              title="Move subcategory up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={sIdx === subs.length - 1}
                              onClick={() => handleMove(sub, 1, subs)}
                              className="pr-icon-btn p-0.5 disabled:opacity-30"
                              title="Move subcategory down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        <button type="button" onClick={() => startEdit(sub)} className="pr-icon-btn p-0.5" title="Edit subcategory">
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleArchiveToggle(sub)}
                          className="pr-icon-btn p-0.5"
                          title={sub.archived ? 'Restore subcategory' : 'Archive subcategory'}
                        >
                          {sub.archived ? <ArchiveRestore className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ActivityCategoryManagerModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const dialog = useAccessibleDialog({
    open,
    onClose,
    initialFocus: 'auto',
  });
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog.containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Manage Activity Categories"
        tabIndex={-1}
        className="w-full max-w-3xl max-h-[88vh] pr-modal-panel flex flex-col overflow-hidden focus:outline-none"
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <span className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
            Manage Activity Categories
          </span>
          <button type="button" onClick={onClose} className="pr-icon-btn" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">
          <ActivityCategoriesPanel compact />
        </div>
      </div>
    </div>
  );
};
