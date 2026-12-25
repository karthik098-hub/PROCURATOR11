import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bookmark, ExternalLink, Grid, List, MoreVertical, Pencil, Pin, Plus, Star, Tag, Trash2, X } from 'lucide-react';
import { isSafeHttpUrl } from '../../shared/domainLogic';
import type { CategoryRecord, ResourceRecord } from '../../shared/types';
import { api } from '../api';
import { CategoryDeleteModal } from '../components/CategoryDeleteModal';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { useProcurator } from '../context/ProcuratorContext';
import { openExternalWebUrl } from '../services/externalLinks';

export const ResourcesModule: React.FC = () => {
  const {
    getCategoriesForScope,
    refreshCategories,
    dataRevision,
    bumpDataRevision,
    refreshImportantLinks,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
  } = useProcurator();

  const [resources, setResources] = useState<ResourceRecord[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedResourceIds, setSelectedResourceIds] = useState<string[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');

  // Add resource modal
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [category, setCategory] = useState('Websites');
  const [description, setDescription] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [pinned, setPinned] = useState(false);
  const [showInImportantLinks, setShowInImportantLinks] = useState(false);

  // Category management
  const [manageCatsOpen, setManageCatsOpen] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<CategoryRecord | null>(null);
  const [catMenu, setCatMenu] = useState<{ cat: CategoryRecord; x: number; y: number } | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');

  const loadData = useCallback(async () => {
    try {
      const resList = await api.get<ResourceRecord[]>('/api/resources');
      setResources(resList);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load resources', 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  useEffect(() => {
    if (!catMenu) return;
    const close = () => setCatMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [catMenu]);

  const resourceCategories = useMemo(
    () => getCategoriesForScope('resources', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );

  useEffect(() => {
    if (
      activeCategory !== 'all' &&
      resourceCategories.length > 0 &&
      !resourceCategories.some((c) => c.name === activeCategory)
    ) {
      setActiveCategory('all');
    }
  }, [activeCategory, resourceCategories]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resources.filter((r) => {
      if (activeCategory !== 'all' && r.category !== activeCategory) return false;
      if (
        q &&
        !r.title.toLowerCase().includes(q) &&
        !r.url.toLowerCase().includes(q) &&
        !r.description.toLowerCase().includes(q) &&
        !r.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [resources, activeCategory, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !isSafeHttpUrl(url)) {
      toast('Enter a title and valid http/https URL', 'warning');
      return;
    }
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await api.post<ResourceRecord>('/api/resources', {
        title: title.trim(),
        url: url.trim(),
        category,
        description: description.trim(),
        tags,
        pinned,
        showInImportantLinks,
      });
      setResources((prev) => [created, ...prev]);
      setAddOpen(false);
      setTitle('');
      setUrl('');
      setDescription('');
      setTagsInput('');
      setPinned(false);
      setShowInImportantLinks(false);
      await refreshImportantLinks();
      bumpDataRevision();
      toast('Resource saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save resource', 'error');
    }
  };

  const toggleField = async (res: ResourceRecord, patch: Partial<ResourceRecord>) => {
    try {
      const updated = await api.put<ResourceRecord>(`/api/resources/${res.id}`, patch);
      setResources((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if ('showInImportantLinks' in patch) {
        await refreshImportantLinks();
      }
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const confirmAndDeleteResource = async (res: ResourceRecord) => {
    const mode = await confirmDeletion({
      title: `Move "${res.title}" to Recycle Bin?`,
      items: [{ name: res.title, kind: `Resource (${res.category})` }],
      consequences: res.showInImportantLinks
        ? ['Removes this link from Home Important Links until restored.']
        : undefined,
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    await api.del(`/api/resources/${res.id}`);
    await loadData();
    await refreshImportantLinks();
    bumpDataRevision();
    toast('Resource moved to Recycle Bin', 'info');
  };

  const handleBulkDeleteResources = async () => {
    const targets = filtered.filter((r) => selectedResourceIds.includes(r.id));
    if (targets.length === 0) return;
    const mode = await confirmDeletion({
      title: `Move ${targets.length} resource(s) to Recycle Bin?`,
      items: targets.map((r) => ({ name: r.title, kind: `Resource (${r.category})` })),
      consequences: ['Any starred items will also leave Home Important Links while in Recycle Bin.'],
      reversibleNote: 'Restorable from Settings -> Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
    });
    if (mode === 'cancel') return;
    await Promise.all(targets.map((r) => api.del(`/api/resources/${r.id}`)));
    setSelectedResourceIds([]);
    setSelectMode(false);
    await loadData();
    await refreshImportantLinks();
    bumpDataRevision();
    toast(`Moved ${targets.length} resource(s) to Recycle Bin`, 'info');
  };

  const handleBulkRecategorize = async (targetCat: string) => {
    if (!targetCat || selectedResourceIds.length === 0) return;
    await Promise.all(
      selectedResourceIds.map((id) => api.put(`/api/resources/${id}`, { category: targetCat }))
    );
    setSelectedResourceIds([]);
    await loadData();
    bumpDataRevision();
    toast(`Moved selected resources to ${targetCat}`, 'success');
  };

  const closeAddResourceSafely = async () => {
    const isDirty = Boolean(title.trim() || url.trim() || description.trim() || tagsInput.trim());
    if (isDirty) {
      const choice = await confirmUnsavedChanges({
        title: 'Discard New Resource?',
        message: 'You have unsaved fields in this resource form.',
        saveLabel: 'Save Resource',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        await handleCreate({ preventDefault: () => {} } as React.FormEvent);
        return;
      }
    }
    setAddOpen(false);
  };

  return (
    <div className="flex h-full min-h-[calc(100vh-100px)]">
      <aside
        className="w-60 shrink-0 border-r p-3 space-y-1"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <button
          onClick={() => setActiveCategory('all')}
          className="w-full text-left px-2.5 py-2 rounded text-xs flex items-center justify-between"
          style={{
            backgroundColor: activeCategory === 'all' ? 'var(--pr-button-bg)' : 'transparent',
            color: activeCategory === 'all' ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
            fontWeight: activeCategory === 'all' ? 600 : 400,
          }}
        >
          <span>All Resources</span>
          <span className="text-[10px] font-mono opacity-70">{resources.length}</span>
        </button>

        <div className="pt-2 px-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
          <span>Collections</span>
          <button
            onClick={() => setManageCatsOpen(true)}
            className="text-[10px] hover:underline capitalize"
            style={{ color: 'var(--pr-link)' }}
          >
            Manage
          </button>
        </div>
        {resourceCategories.map((cat) => {
          const active = activeCategory === cat.name;
          const count = resources.filter((r) => r.category === cat.name).length;
          return (
            <div
              key={cat.id}
              onContextMenu={(e) => {
                e.preventDefault();
                setCatMenu({
                  cat,
                  x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                  y: Math.min(window.innerHeight - 190, Math.max(8, e.clientY)),
                });
              }}
              className="group flex items-center gap-1 rounded px-1"
              style={{ backgroundColor: active ? 'var(--pr-button-bg)' : 'transparent' }}
            >
              <button
                onClick={() => setActiveCategory(cat.name)}
                className="flex-1 text-left px-1.5 py-1.5 text-xs flex items-center justify-between min-w-0"
                style={{
                  color: active ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                <span className="truncate">{cat.name}</span>
                <span className="text-[10px] font-mono opacity-70 ml-1">{count}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setCatMenu({
                    cat,
                    x: Math.min(window.innerWidth - 190, Math.max(8, rect.right - 180)),
                    y: Math.min(window.innerHeight - 190, Math.max(8, rect.bottom + 4)),
                  });
                }}
                className="p-1 opacity-60 group-hover:opacity-100 rounded"
                aria-label={`Collection actions for ${cat.name}`}
              >
                <MoreVertical size={12} />
              </button>
            </div>
          );
        })}

        <button onClick={() => setCatModalOpen(true)} className="pr-btn text-xs w-full mt-2 justify-start">
          <Plus size={13} /> Add Collection
        </button>
        <button onClick={() => setManageCatsOpen(true)} className="pr-btn text-xs w-full justify-start">
          <Tag size={13} /> Manage Collections
        </button>
      </aside>

      <main className="flex-1 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {activeCategory === 'all' ? 'Resources Library' : activeCategory}
            </h1>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Curated external links, courses, repositories, and papers. Star any resource to display it in Home Important Links.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, URL, tags..."
              className="pr-input text-xs w-52"
            />
            <div className="flex rounded border overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                onClick={() => setViewMode('grid')}
                className="p-1.5"
                style={{ backgroundColor: viewMode === 'grid' ? 'var(--pr-button-bg)' : 'transparent' }}
                title="Grid view"
              >
                <Grid size={14} />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className="p-1.5"
                style={{ backgroundColor: viewMode === 'list' ? 'var(--pr-button-bg)' : 'transparent' }}
                title="List view"
              >
                <List size={14} />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedResourceIds([]);
              }}
              className="pr-btn text-xs"
            >
              {selectMode ? 'Done Selecting' : 'Select'}
            </button>
            <button
              onClick={() => {
                setCategory(
                  activeCategory === 'all' ? resourceCategories[0]?.name || 'Uncategorized' : activeCategory
                );
                setAddOpen(true);
              }}
              className="pr-btn pr-btn-primary text-xs"
            >
              <Plus size={14} /> Add Resource
            </button>
          </div>
        </div>

        {selectMode && filtered.length > 0 && (
          <div className="pr-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedResourceIds(
                    selectedResourceIds.length === filtered.length ? [] : filtered.map((r) => r.id)
                  )
                }
                className="pr-btn px-2 py-1 text-[11px]"
              >
                {selectedResourceIds.length === filtered.length ? 'Clear All' : 'Select All'}
              </button>
              <span style={{ color: 'var(--pr-text-secondary)' }}>{selectedResourceIds.length} selected</span>
            </div>
            {selectedResourceIds.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={bulkCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    setBulkCategory(nextCat);
                    if (nextCat) void handleBulkRecategorize(nextCat);
                    setBulkCategory('');
                  }}
                  className="pr-input px-2 py-1 text-[11px]"
                >
                  <option value="">Move to Collection...</option>
                  {resourceCategories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleBulkDeleteResources}
                  className="pr-btn px-2.5 py-1 text-[11px]"
                  style={{ color: 'var(--pr-error)' }}
                >
                  <Trash2 size={12} className="inline mr-1" /> Delete Selected
                </button>
              </div>
            )}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="pr-panel p-10 text-center">
            <Bookmark size={26} className="mx-auto mb-2 opacity-60" />
            <div className="text-sm font-medium" style={{ color: 'var(--pr-heading)' }}>
              No resources saved here yet
            </div>
            <p className="text-xs mt-1 mb-4" style={{ color: 'var(--pr-text-secondary)' }}>
              Save documentation, YouTube playlists, GitHub repositories, or papers for instant offline-indexed search.
            </p>
            <button onClick={() => setAddOpen(true)} className="pr-btn pr-btn-primary text-xs">
              <Plus size={14} /> Add Resource
            </button>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map((res) => {
              const checked = selectedResourceIds.includes(res.id);
              return (
              <div
                key={res.id}
                className="pr-panel p-4 flex flex-col justify-between gap-3"
                style={{ borderColor: checked ? 'var(--pr-accent)' : undefined }}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {selectMode && (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedResourceIds((prev) =>
                              prev.includes(res.id) ? prev.filter((id) => id !== res.id) : [...prev, res.id]
                            )
                          }
                          className="accent-[var(--pr-accent)] shrink-0"
                        />
                      )}
                      <a
                        href={isSafeHttpUrl(res.url) ? res.url : '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalWebUrl(res.url).then((r) => {
                            if (!r.opened) toast(r.message || 'Unable to open resource link.', 'error');
                          });
                        }}
                        className="font-semibold text-sm hover:underline flex items-center gap-1.5 min-w-0"
                        style={{ color: 'var(--pr-heading)' }}
                      >
                        <span className="line-clamp-1">{res.title}</span>
                        <ExternalLink size={12} style={{ color: 'var(--pr-link)' }} />
                      </a>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => toggleField(res, { pinned: !res.pinned })}
                        title={res.pinned ? 'Unpin' : 'Pin'}
                        style={{ color: res.pinned ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
                      >
                        <Pin size={13} />
                      </button>
                      <button
                        onClick={() =>
                          toggleField(res, { showInImportantLinks: !res.showInImportantLinks })
                        }
                        title="Also display in Home Important Links"
                        style={{
                          color: res.showInImportantLinks ? 'var(--pr-warning)' : 'var(--pr-text-secondary)',
                        }}
                      >
                        <Star size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] truncate mt-1" style={{ color: 'var(--pr-link)' }}>
                    {res.url}
                  </div>
                  {res.description && (
                    <p className="text-xs mt-2 line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                      {res.description}
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                  <div className="flex flex-wrap gap-1">
                    <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}>
                      {res.category}
                    </span>
                    {res.tags.slice(0, 2).map((tag) => (
                      <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-accent)' }}>
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <button
                    onClick={() => void confirmAndDeleteResource(res)}
                    style={{ color: 'var(--pr-error)' }}
                    title="Move to Recycle Bin"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
            })}
          </div>
        ) : (
          <div className="pr-panel overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                  <th className="p-3">Title</th>
                  <th className="p-3">Category</th>
                  <th className="p-3">Tags</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((res) => (
                  <tr key={res.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                    <td className="p-3">
                      <a
                        href={isSafeHttpUrl(res.url) ? res.url : '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalWebUrl(res.url).then((r) => {
                            if (!r.opened) toast(r.message || 'Unable to open resource link.', 'error');
                          });
                        }}
                        className="font-medium hover:underline"
                        style={{ color: 'var(--pr-heading)' }}
                      >
                        {res.title}
                      </a>
                      <div className="text-[11px] truncate max-w-md" style={{ color: 'var(--pr-link)' }}>
                        {res.url}
                      </div>
                    </td>
                    <td className="p-3" style={{ color: 'var(--pr-text-secondary)' }}>
                      {res.category}
                    </td>
                    <td className="p-3" style={{ color: 'var(--pr-text-secondary)' }}>
                      {res.tags.join(', ') || '—'}
                    </td>
                    <td className="p-3 text-right space-x-2">
                      <button
                        onClick={() =>
                          toggleField(res, { showInImportantLinks: !res.showInImportantLinks })
                        }
                        style={{
                          color: res.showInImportantLinks ? 'var(--pr-warning)' : 'var(--pr-text-secondary)',
                        }}
                      >
                        <Star size={13} className="inline" />
                      </button>
                      <button
                        onClick={() => void confirmAndDeleteResource(res)}
                        style={{ color: 'var(--pr-error)' }}
                        title="Move to Recycle Bin"
                      >
                        <Trash2 size={13} className="inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeAddResourceSafely();
          }}
        >
          <div className="pr-panel w-full max-w-md p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Add Resource
              </h2>
              <button onClick={() => void closeAddResourceSafely()} className="pr-btn p-1">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Resource title *"
                className="pr-input w-full text-xs"
              />
              <input
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://... *"
                className="pr-input w-full text-xs"
              />
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="pr-input w-full text-xs">
                {resourceCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description (optional)"
                className="pr-input w-full text-xs"
              />
              <input
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Tags (comma-separated, e.g. gate, dsp, notes)"
                className="pr-input w-full text-xs"
              />
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
                  Pin to top of Resources
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={showInImportantLinks}
                    onChange={(e) => setShowInImportantLinks(e.target.checked)}
                  />
                  Also display in Home Important Links
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => void closeAddResourceSafely()} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Save Resource
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {catMenu && (
        <div
          className="fixed z-[75] w-44 pr-panel-elevated py-1 text-xs shadow-lg"
          style={{ left: catMenu.x, top: catMenu.y, backgroundColor: 'var(--pr-dropdown-bg)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setCatMenu(null);
              setManageCatsOpen(true);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Pencil size={12} /> Rename / Edit...
          </button>
          <button
            onClick={() => {
              const target = catMenu.cat;
              setCatMenu(null);
              setDeleteCatTarget(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 size={12} /> Delete...
          </button>
        </div>
      )}

      {catModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-sm p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--pr-heading)' }}>
              Add Resource Collection
            </h2>
            <input
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Collection name"
              className="pr-input w-full text-xs mb-3"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setCatModalOpen(false)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                onClick={async () => {
                  if (!catName.trim()) return;
                  try {
                    const created = await api.post<CategoryRecord>('/api/categories', {
                      scope: 'resources',
                      name: catName.trim(),
                    });
                    setActiveCategory(created.name);
                    setCatName('');
                    setCatModalOpen(false);
                    await refreshCategories();
                    bumpDataRevision();
                    toast(`Created collection "${created.name}"`, 'success');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Failed to add collection', 'error');
                  }
                }}
                className="pr-btn pr-btn-primary text-xs"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}

      <CategoryManagerModal
        open={manageCatsOpen}
        initialScope="resources"
        lockScope
        onClose={() => setManageCatsOpen(false)}
        onChanged={() => void loadData()}
      />

      <CategoryDeleteModal
        category={deleteCatTarget}
        onClose={() => setDeleteCatTarget(null)}
        onCompleted={() => void loadData()}
      />
    </div>
  );
};
