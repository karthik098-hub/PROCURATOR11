import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Folder,
  FolderPlus,
  Grid,
  LayoutTemplate,
  List,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BlocChartSummary, BlocFolder, BlocTemplateRecord } from '../../../shared/blocTypes';
import { BlocIcon } from './BlocIcon';

interface BlocLibraryViewProps {
  charts: BlocChartSummary[];
  deletedCharts: BlocChartSummary[];
  folders: BlocFolder[];
  templates: BlocTemplateRecord[];
  loading: boolean;
  selectedFolderId: string; // '__all__' | '__favorites__' | '__archived__' | '__trash__' | folderId
  onSelectFolder: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  sortBy: 'updated_desc' | 'updated_asc' | 'title_asc' | 'title_desc' | 'created_desc';
  onSortChange: (s: 'updated_desc' | 'updated_asc' | 'title_asc' | 'title_desc' | 'created_desc') => void;
  onOpenChart: (chartId: string) => void;
  onCreateBlankChart: (folderId?: string | null) => void;
  onCreateFromTemplate: (templateId: string, folderId?: string | null) => void;
  onOpenImport: (prefill?: { rawText: string; filename: string }) => void;
  onOpenAiPrompt: () => void;
  onRenameChart: (chartId: string, title: string) => void;
  onMoveChart: (chartId: string, folderId: string | null) => void;
  onDuplicateChart: (chartId: string) => void;
  onToggleFavorite: (chartId: string, next: boolean) => void;
  onToggleArchive: (chartId: string, next: boolean) => void;
  onTrashChart: (chartId: string) => void;
  onRestoreChart: (chartId: string) => void;
  onPermanentDeleteChart: (chartId: string) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

export const BlocLibraryView: React.FC<BlocLibraryViewProps> = ({
  charts,
  deletedCharts,
  folders,
  templates,
  loading,
  selectedFolderId,
  onSelectFolder,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  onOpenChart,
  onCreateBlankChart,
  onCreateFromTemplate,
  onOpenImport,
  onOpenAiPrompt,
  onRenameChart,
  onMoveChart,
  onDuplicateChart,
  onToggleFavorite,
  onToggleArchive,
  onTrashChart,
  onRestoreChart,
  onPermanentDeleteChart,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [templateDrawerOpen, setTemplateDrawerOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderName, setRenamingFolderName] = useState('');
  const [renamingChartId, setRenamingChartId] = useState<string | null>(null);
  const [renamingChartTitle, setRenamingChartTitle] = useState('');
  const [menuChartId, setMenuChartId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragImportActive, setDragImportActive] = useState(false);

  const isTrash = selectedFolderId === '__trash__';
  const activeFolderIdForCreate =
    selectedFolderId.startsWith('__') ? null : selectedFolderId;

  const displayedCharts = useMemo(() => {
    const base = isTrash ? deletedCharts : charts;
    if (!searchQuery.trim()) return base;
    const q = searchQuery.trim().toLowerCase();
    return base.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [isTrash, deletedCharts, charts, searchQuery]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDropImport = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragImportActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.json') || lower.endsWith('.mmd') || lower.endsWith('.svg')) {
      const text = await file.text();
      onOpenImport({ rawText: text, filename: file.name });
    }
  };

  return (
    <div
      className="h-full flex flex-col overflow-hidden relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragImportActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragImportActive(false);
      }}
      onDrop={(e) => void handleDropImport(e)}
    >
      {/* Drag-and-drop import overlay */}
      {dragImportActive && (
        <div
          className="absolute inset-0 z-40 flex items-center justify-center p-6 pointer-events-none"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.72)' }}
        >
          <div
            className="rounded-xl border-2 border-dashed px-8 py-6 text-center"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-accent)',
              color: 'var(--pr-heading)',
            }}
          >
            <Upload className="w-8 h-8 mx-auto mb-2" style={{ color: 'var(--pr-accent)' }} />
            <div className="text-sm font-semibold">Drop HTML or .bloc.json file to import into Charts</div>
          </div>
        </div>
      )}

      {/* Top Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b shrink-0"
        style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', color: 'var(--pr-accent)' }}
          >
            <BlocIcon size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold tracking-tight" style={{ color: 'var(--pr-heading)' }}>
              Charts
            </h1>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Visual block diagrams &amp; interactive 3D graph workspace
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenAiPrompt}
            className="pr-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
            title="Copy AI prompt for generating Bloc-compatible HTML charts"
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
            Copy AI Prompt
          </button>
          <button
            type="button"
            onClick={() => onOpenImport()}
            className="pr-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            Import Chart
          </button>
          <button
            type="button"
            onClick={() => setTemplateDrawerOpen((v) => !v)}
            className="pr-btn text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
          >
            <LayoutTemplate className="w-3.5 h-3.5" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => onCreateBlankChart(activeFolderIdForCreate)}
            className="pr-btn pr-btn-primary text-xs px-3.5 py-1.5 inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            New Chart
          </button>
        </div>
      </div>

      {/* Template Picker Strip */}
      {templateDrawerOpen && (
        <div
          className="px-5 py-3 border-b shrink-0 space-y-2"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Start from a Template
            </span>
            <button
              type="button"
              onClick={() => setTemplateDrawerOpen(false)}
              className="text-[11px] hover:underline cursor-pointer"
              style={{ color: 'var(--pr-text-secondary)' }}
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setTemplateDrawerOpen(false);
                  onCreateFromTemplate(tpl.id, activeFolderIdForCreate);
                }}
                className="text-left p-2.5 rounded-lg border transition-colors cursor-pointer hover:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                }}
              >
                <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-accent)' }}>
                  {tpl.category}
                </div>
                <div className="text-xs font-semibold mt-0.5 truncate" style={{ color: 'var(--pr-heading)' }}>
                  {tpl.name}
                </div>
                <div className="text-[11px] mt-0.5 line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                  {tpl.description}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split: Folders Sidebar + Charts Content */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Folders Sidebar */}
        <aside
          className="w-56 shrink-0 border-r overflow-y-auto p-3 space-y-3 hidden md:flex md:flex-col"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="space-y-0.5">
            {[
              { id: '__all__', label: 'All Charts', icon: BlocIcon },
              { id: '__favorites__', label: 'Favorites', icon: Star },
              { id: '__archived__', label: 'Archived', icon: Archive },
              { id: '__trash__', label: `Trash${deletedCharts.length ? ` (${deletedCharts.length})` : ''}`, icon: Trash2 },
            ].map((item) => {
              const Icon = item.icon;
              const active = selectedFolderId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    onSelectFolder(item.id);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                    color: active ? 'var(--pr-heading)' : 'var(--pr-text-primary)',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                Folders
              </span>
              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                title="New folder"
                aria-label="New folder"
              >
                <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-secondary)' }} />
              </button>
            </div>

            {newFolderOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newFolderName.trim()) return;
                  onCreateFolder(newFolderName.trim());
                  setNewFolderName('');
                  setNewFolderOpen(false);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name..."
                  className="pr-input flex-1 px-2 py-1 text-xs"
                  autoFocus
                />
                <button type="submit" className="pr-btn pr-btn-primary px-2 py-1 text-xs">
                  Add
                </button>
              </form>
            )}

            {folders.length === 0 ? (
              <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                No folders yet
              </div>
            ) : (
              folders.map((folder) => {
                const active = selectedFolderId === folder.id;
                return (
                  <div
                    key={folder.id}
                    className="group flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                      color: active ? 'var(--pr-heading)' : 'var(--pr-text-primary)',
                    }}
                  >
                    {renamingFolderId === folder.id ? (
                      <form
                        className="flex-1 flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (renamingFolderName.trim()) {
                            onRenameFolder(folder.id, renamingFolderName.trim());
                          }
                          setRenamingFolderId(null);
                        }}
                      >
                        <input
                          type="text"
                          value={renamingFolderName}
                          onChange={(e) => setRenamingFolderName(e.target.value)}
                          className="pr-input flex-1 px-1.5 py-0.5 text-xs"
                          autoFocus
                          onBlur={() => setRenamingFolderId(null)}
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectFolder(folder.id)}
                          className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                        >
                          <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                          <span className="truncate font-medium">{folder.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingFolderId(folder.id);
                            setRenamingFolderName(folder.name);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          title="Rename folder"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteFolder(folder.id)}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          title="Delete folder"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Charts Pane */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Toolbar: Search, Sort, View Toggle, Multi-Select Bulk Actions */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b shrink-0"
            style={{ borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-md relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 pointer-events-none" style={{ color: 'var(--pr-text-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search charts by title, tag, or description..."
                className="pr-input w-full pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex items-center gap-2">
              {selectedIds.size > 0 && !isTrash && (
                <div className="flex items-center gap-1.5 mr-2 text-xs">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>{selectedIds.size} selected</span>
                  <button
                    type="button"
                    onClick={() => {
                      for (const id of selectedIds) onTrashChart(id);
                      setSelectedIds(new Set());
                    }}
                    className="pr-btn text-xs px-2 py-1"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    Move to Trash
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-xs underline cursor-pointer"
                    style={{ color: 'var(--pr-text-secondary)' }}
                  >
                    Clear
                  </button>
                </div>
              )}

              <select
                value={sortBy}
                onChange={(e) => onSortChange(e.target.value as typeof sortBy)}
                className="pr-input px-2.5 py-1.5 text-xs"
                aria-label="Sort charts"
              >
                <option value="updated_desc">Recently modified</option>
                <option value="updated_asc">Oldest modified</option>
                <option value="title_asc">Title (A–Z)</option>
                <option value="title_desc">Title (Z–A)</option>
                <option value="created_desc">Newest created</option>
              </select>

              <div
                className="flex items-center rounded-lg border p-0.5"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className="p-1 rounded cursor-pointer"
                  style={{
                    backgroundColor: viewMode === 'grid' ? 'var(--pr-panel-bg)' : 'transparent',
                    color: viewMode === 'grid' ? 'var(--pr-accent)' : 'var(--pr-text-muted)',
                  }}
                  title="Grid view"
                  aria-label="Grid view"
                >
                  <Grid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className="p-1 rounded cursor-pointer"
                  style={{
                    backgroundColor: viewMode === 'list' ? 'var(--pr-panel-bg)' : 'transparent',
                    color: viewMode === 'list' ? 'var(--pr-accent)' : 'var(--pr-text-muted)',
                  }}
                  title="List view"
                  aria-label="List view"
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Content Grid / List / Empty State */}
          <div className="flex-1 overflow-y-auto p-5" onClick={() => setMenuChartId(null)}>
            {loading ? (
              <div className="text-xs py-12 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                Loading charts...
              </div>
            ) : displayedCharts.length === 0 ? (
              <div
                className="max-w-xl mx-auto mt-8 rounded-2xl border p-8 text-center space-y-4"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                }}
              >
                <div
                  className="w-12 h-12 rounded-xl mx-auto flex items-center justify-center"
                  style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', color: 'var(--pr-accent)' }}
                >
                  <BlocIcon size={24} />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    {isTrash
                      ? 'Trash is empty'
                      : searchQuery.trim()
                      ? 'No charts match your search'
                      : 'No charts yet'}
                  </h2>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                    {isTrash
                      ? 'Deleted charts appear here so you can restore or permanently delete them.'
                      : searchQuery.trim()
                      ? 'Try a different keyword or clear the search filter.'
                      : 'Build clear 2D block diagrams, inspect every chart as an interactive 3D graph, or import editable HTML generated with any AI tool.'}
                  </p>
                </div>
                {!isTrash && !searchQuery.trim() && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => onCreateBlankChart(activeFolderIdForCreate)}
                      className="pr-btn pr-btn-primary text-xs px-4 py-2 inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Create your first chart
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateDrawerOpen(true)}
                      className="pr-btn text-xs px-3.5 py-2 inline-flex items-center gap-1.5"
                    >
                      <LayoutTemplate className="w-3.5 h-3.5" />
                      Choose template
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenImport()}
                      className="pr-btn text-xs px-3.5 py-2 inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import Chart
                    </button>
                    <button
                      type="button"
                      onClick={onOpenAiPrompt}
                      className="pr-btn text-xs px-3.5 py-2 inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Copy AI Prompt
                    </button>
                  </div>
                )}
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {displayedCharts.map((c) => {
                  const isSel = selectedIds.has(c.id);
                  const menuOpen = menuChartId === c.id;
                  return (
                    <div
                      key={c.id}
                      className="group rounded-xl border flex flex-col overflow-hidden transition-all relative"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: isSel ? 'var(--pr-accent)' : 'var(--pr-border)',
                      }}
                    >
                      {/* Thumbnail */}
                      <div
                        onClick={() => (!isTrash ? onOpenChart(c.id) : undefined)}
                        className={`h-32 border-b flex items-center justify-center overflow-hidden p-2 relative ${
                          isTrash ? '' : 'cursor-pointer'
                        }`}
                        style={{
                          borderColor: 'var(--pr-border)',
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                        }}
                      >
                        {c.thumbnailSvg ? (
                          <img
                            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(c.thumbnailSvg)}`}
                            alt={c.title}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <BlocIcon size={28} style={{ color: 'var(--pr-text-muted)' }} />
                        )}

                        {!isTrash && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelect(c.id);
                            }}
                            className={`absolute top-2 left-2 w-5 h-5 rounded border flex items-center justify-center transition-opacity cursor-pointer ${
                              isSel ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                            style={{
                              backgroundColor: isSel ? 'var(--pr-accent)' : 'var(--pr-panel-bg)',
                              borderColor: isSel ? 'var(--pr-accent)' : 'var(--pr-border)',
                              color: isSel ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                            }}
                            aria-label={`Select ${c.title}`}
                          >
                            {isSel && <Check className="w-3 h-3" />}
                          </button>
                        )}

                        {!isTrash && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(c.id, !c.favorite);
                            }}
                            className={`absolute top-2 right-2 p-1 rounded-md transition-opacity cursor-pointer ${
                              c.favorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                            style={{
                              backgroundColor: 'var(--pr-panel-bg)',
                              color: c.favorite ? 'var(--pr-warning)' : 'var(--pr-text-muted)',
                            }}
                            title={c.favorite ? 'Remove favorite' : 'Favorite chart'}
                          >
                            <Star className="w-3.5 h-3.5" fill={c.favorite ? 'currentColor' : 'none'} />
                          </button>
                        )}
                      </div>

                      {/* Card Meta */}
                      <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                        <div className="flex items-start justify-between gap-2">
                          {renamingChartId === c.id ? (
                            <form
                              className="flex-1"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (renamingChartTitle.trim()) {
                                  onRenameChart(c.id, renamingChartTitle.trim());
                                }
                                setRenamingChartId(null);
                              }}
                            >
                              <input
                                type="text"
                                value={renamingChartTitle}
                                onChange={(e) => setRenamingChartTitle(e.target.value)}
                                className="pr-input w-full px-2 py-0.5 text-xs"
                                autoFocus
                                onBlur={() => setRenamingChartId(null)}
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => (!isTrash ? onOpenChart(c.id) : undefined)}
                              className="text-xs font-semibold text-left truncate hover:underline cursor-pointer"
                              style={{ color: 'var(--pr-heading)' }}
                            >
                              {c.title}
                            </button>
                          )}

                          {!isTrash && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuChartId(menuOpen ? null : c.id);
                              }}
                              className="p-1 rounded hover:bg-[var(--pr-button-hover)] shrink-0 cursor-pointer"
                              aria-label="Chart actions"
                            >
                              <MoreVertical className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-muted)' }} />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          <span>
                            {c.blockCount} block{c.blockCount === 1 ? '' : 's'} · {c.edgeCount} arrow
                            {c.edgeCount === 1 ? '' : 's'}
                          </span>
                          <span style={{ color: 'var(--pr-text-muted)' }}>{formatRelativeTime(c.updatedAt)}</span>
                        </div>

                        {c.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {c.tags.slice(0, 3).map((t) => (
                              <span
                                key={t}
                                className="px-1.5 py-0.5 rounded text-[10px]"
                                style={{
                                  backgroundColor: 'var(--pr-panel-alt-bg)',
                                  color: 'var(--pr-text-secondary)',
                                }}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}

                        {isTrash && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => onRestoreChart(c.id)}
                              className="pr-btn text-[11px] px-2 py-1 flex-1 inline-flex items-center justify-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => onPermanentDeleteChart(c.id)}
                              className="pr-btn text-[11px] px-2 py-1 inline-flex items-center justify-center gap-1"
                              style={{ color: 'var(--pr-error)' }}
                            >
                              <Trash2 className="w-3 h-3" />
                              Purge
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Context Menu */}
                      {menuOpen && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-2 top-36 z-30 w-44 rounded-lg border shadow-xl py-1 text-xs"
                          style={{
                            backgroundColor: 'var(--pr-panel-elevated-bg)',
                            borderColor: 'var(--pr-border)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMenuChartId(null);
                              setRenamingChartId(c.id);
                              setRenamingChartTitle(c.title);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuChartId(null);
                              onDuplicateChart(c.id);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" /> Duplicate
                          </button>
                          {folders.length > 0 && (
                            <div className="px-3 py-1 border-y my-1" style={{ borderColor: 'var(--pr-border)' }}>
                              <div className="text-[10px] mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                                Move to folder
                              </div>
                              <select
                                value={c.folderId || ''}
                                onChange={(e) => {
                                  onMoveChart(c.id, e.target.value || null);
                                  setMenuChartId(null);
                                }}
                                className="pr-input w-full px-1.5 py-1 text-[11px]"
                              >
                                <option value="">Charts (Root)</option>
                                {folders.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    {f.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setMenuChartId(null);
                              onToggleArchive(c.id, !c.archived);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" /> {c.archived ? 'Unarchive' : 'Archive'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuChartId(null);
                              onTrashChart(c.id);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            style={{ color: 'var(--pr-error)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Move to Trash
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* List View */
              <div
                className="rounded-xl border divide-y overflow-hidden"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
              >
                {displayedCharts.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {!isTrash && (
                        <input
                          type="checkbox"
                          checked={selectedIds.has(c.id)}
                          onChange={() => toggleSelect(c.id)}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => (!isTrash ? onOpenChart(c.id) : undefined)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <BlocIcon size={15} style={{ color: 'var(--pr-accent)' }} />
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                          {c.title}
                        </span>
                      </button>
                    </div>
                    <div className="flex items-center gap-4 text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                      <span>
                        {c.blockCount} blocks · {c.edgeCount} arrows
                      </span>
                      <span className="w-20 text-right" style={{ color: 'var(--pr-text-muted)' }}>
                        {formatRelativeTime(c.updatedAt)}
                      </span>
                      {isTrash ? (
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => onRestoreChart(c.id)} className="pr-btn text-[11px] px-2 py-0.5">
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={() => onPermanentDeleteChart(c.id)}
                            className="pr-btn text-[11px] px-2 py-0.5"
                            style={{ color: 'var(--pr-error)' }}
                          >
                            Purge
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onDuplicateChart(c.id)}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title="Duplicate"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onTrashChart(c.id)}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title="Move to Trash"
                            style={{ color: 'var(--pr-error)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
