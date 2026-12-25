import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderPlus,
  Search,
  Star,
  X,
} from 'lucide-react';
import type { FileDestinationSummary } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';

interface DestinationFolderRow {
  id: string;
  parentId: string | null;
  name: string;
  favorite: boolean;
}

interface DestinationNode {
  key: string;
  ownerType: string;
  ownerId: string;
  category: string;
  moduleLabel: string;
  ownerLabel: string;
  folders: DestinationFolderRow[];
}

export interface DestinationSelection {
  ownerType: string;
  ownerId: string;
  category: string;
  folderId: string | null;
  summary: FileDestinationSummary;
}

export interface DestinationSelectorModalProps {
  open: boolean;
  mode: 'move' | 'copy';
  itemCount: number;
  currentOwnerType: string;
  currentOwnerId: string;
  currentCategory: string;
  currentFolderId: string | null;
  excludedFolderIds?: string[];
  onConfirm: (selection: DestinationSelection) => void;
  onCancel: () => void;
}

export const DestinationSelectorModal: React.FC<DestinationSelectorModalProps> = ({
  open,
  mode,
  itemCount,
  currentOwnerType,
  currentOwnerId,
  currentCategory,
  currentFolderId,
  excludedFolderIds = [],
  onConfirm,
  onCancel,
}) => {
  const { preferences, updatePreferences, toast } = useProcurator();
  const [nodes, setNodes] = useState<DestinationNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<{
    ownerType: string;
    ownerId: string;
    category: string;
    folderId: string | null;
  }>({
    ownerType: currentOwnerType,
    ownerId: currentOwnerId,
    category: currentCategory,
    folderId: currentFolderId,
  });

  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const loadDestinations = async () => {
    setLoading(true);
    try {
      const res = await api.get<{ destinations: DestinationNode[] }>('/api/files/destinations');
      setNodes(res.destinations || []);
      const curKey = `${currentOwnerType}::${currentOwnerId}::${currentCategory}`;
      setExpandedKeys(new Set([curKey]));
    } catch {
      toast('Could not load destination folders', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setSearch('');
      setSelected({
        ownerType: currentOwnerType,
        ownerId: currentOwnerId,
        category: currentCategory,
        folderId: currentFolderId,
      });
      void loadDestinations();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentOwnerType, currentOwnerId, currentCategory, currentFolderId]);

  const excludedSet = useMemo(() => new Set(excludedFolderIds), [excludedFolderIds]);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter((n) => {
      if (n.ownerLabel.toLowerCase().includes(q) || n.moduleLabel.toLowerCase().includes(q)) return true;
      return n.folders.some((f) => f.name.toLowerCase().includes(q));
    });
  }, [nodes, search]);

  const selectedSummary = useMemo((): FileDestinationSummary => {
    const node = nodes.find(
      (n) =>
        n.ownerType === selected.ownerType &&
        n.ownerId === selected.ownerId &&
        n.category === selected.category
    );
    const moduleLabel = node?.moduleLabel || selected.ownerType.replace(/_/g, ' ');
    const ownerLabel = node?.ownerLabel || `${selected.ownerId} · ${selected.category}`;
    let folderTrail = '';
    if (selected.folderId && node) {
      const map = new Map(node.folders.map((f) => [f.id, f]));
      const names: string[] = [];
      let cur: string | null = selected.folderId;
      let guard = 0;
      while (cur && guard < 20) {
        const f = map.get(cur);
        if (!f) break;
        names.unshift(f.name);
        cur = f.parentId;
        guard += 1;
      }
      if (names.length > 0) folderTrail = ` / ${names.join(' / ')}`;
    }
    const label = selected.folderId && folderTrail ? folderTrail.split(' / ').slice(-1)[0] : ownerLabel;
    return {
      key: `${selected.ownerType}::${selected.ownerId}::${selected.category}::${selected.folderId || 'root'}`,
      ownerType: selected.ownerType,
      ownerId: selected.ownerId,
      category: selected.category,
      folderId: selected.folderId,
      label,
      moduleLabel,
      trailLabel: `${moduleLabel} › ${ownerLabel}${folderTrail}`,
    };
  }, [nodes, selected]);

  const favoriteDestinations = preferences.favoriteFileDestinations || [];
  const recentDestinations = preferences.recentFileDestinations || [];

  const isCurrentFavorite = favoriteDestinations.some((f) => f.key === selectedSummary.key);

  const toggleFavoriteDest = async () => {
    const next = isCurrentFavorite
      ? favoriteDestinations.filter((f) => f.key !== selectedSummary.key)
      : [selectedSummary, ...favoriteDestinations.filter((f) => f.key !== selectedSummary.key)].slice(0, 12);
    await updatePreferences({ favoriteFileDestinations: next });
  };

  const handleCreateSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const created = await api.post<DestinationFolderRow>('/api/files/folders', {
        ownerType: selected.ownerType,
        ownerId: selected.ownerId,
        category: selected.category,
        parentId: selected.folderId,
        name: newFolderName.trim(),
      });
      setNewFolderName('');
      await loadDestinations();
      setSelected((prev) => ({ ...prev, folderId: created.id }));
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        next.add(`${selected.ownerType}::${selected.ownerId}::${selected.category}`);
        return next;
      });
      toast('Destination folder created', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleConfirm = async () => {
    const nextRecent = [
      selectedSummary,
      ...recentDestinations.filter((r) => r.key !== selectedSummary.key),
    ].slice(0, 6);
    void updatePreferences({ recentFileDestinations: nextRecent });
    onConfirm({
      ownerType: selected.ownerType,
      ownerId: selected.ownerId,
      category: selected.category,
      folderId: selected.folderId,
      summary: selectedSummary,
    });
  };

  if (!open) return null;

  const renderFolderBranch = (
    node: DestinationNode,
    parentId: string | null,
    depth: number
  ): React.ReactNode => {
    const children = node.folders.filter((f) => (f.parentId ?? null) === parentId);
    if (children.length === 0) return null;
    return children.map((folder) => {
      const isExcluded = excludedSet.has(folder.id);
      const isSel =
        selected.ownerType === node.ownerType &&
        selected.ownerId === node.ownerId &&
        selected.category === node.category &&
        selected.folderId === folder.id;
      const folderKey = `f:${folder.id}`;
      const hasKids = node.folders.some((c) => c.parentId === folder.id);
      const isExpanded = expandedKeys.has(folderKey) || Boolean(search.trim());
      return (
        <div key={folder.id}>
          <div
            onClick={() => {
              if (isExcluded) return;
              setSelected({
                ownerType: node.ownerType,
                ownerId: node.ownerId,
                category: node.category,
                folderId: folder.id,
              });
            }}
            className={`flex items-center gap-1.5 py-1.5 pr-2 rounded text-xs cursor-pointer transition-colors ${
              isExcluded ? 'opacity-40 cursor-not-allowed' : ''
            }`}
            style={{
              paddingLeft: `${depth * 14 + 12}px`,
              backgroundColor: isSel ? 'var(--pr-accent-selected-bg)' : 'transparent',
              color: isSel ? 'var(--pr-heading)' : 'var(--pr-text-primary)',
            }}
          >
            {hasKids ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedKeys((prev) => {
                    const next = new Set(prev);
                    if (next.has(folderKey)) next.delete(folderKey);
                    else next.add(folderKey);
                    return next;
                  });
                }}
                className="p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
              >
                {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}
            <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
            <span className="truncate">{folder.name}</span>
          </div>
          {isExpanded && renderFolderBranch(node, folder.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 pr-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'move' ? 'Move Items To Destination' : 'Copy Items To Destination'}
    >
      <div className="w-full max-w-2xl pr-modal-panel flex flex-col max-h-[85vh] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              {mode === 'move' ? 'Move' : 'Copy'} {itemCount} {itemCount === 1 ? 'Item' : 'Items'} To...
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
              Choose any folder or compatible module destination across Procurator
            </p>
          </div>
          <button type="button" onClick={onCancel} className="pr-icon-btn" aria-label="Close destination selector">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search + Recent & Favorites Quick Bar */}
        <div className="p-3 border-b space-y-2.5" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subjects, projects, skills, or folder names..."
              className="pr-input w-full pl-8 pr-3 py-1.5 text-xs"
              autoFocus
            />
          </div>

          {(favoriteDestinations.length > 0 || recentDestinations.length > 0) && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {favoriteDestinations.map((fav) => (
                <button
                  key={`fav:${fav.key}`}
                  type="button"
                  onClick={() =>
                    setSelected({
                      ownerType: fav.ownerType,
                      ownerId: fav.ownerId,
                      category: fav.category,
                      folderId: fav.folderId,
                    })
                  }
                  className="px-2 py-1 rounded border flex items-center gap-1 hover:border-[var(--pr-accent)]"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  title={fav.trailLabel}
                >
                  <Star className="w-3 h-3" style={{ color: 'var(--pr-warning)' }} />
                  <span className="truncate max-w-[140px]">{fav.label}</span>
                </button>
              ))}
              {recentDestinations.slice(0, 4).map((rec) => (
                <button
                  key={`rec:${rec.key}`}
                  type="button"
                  onClick={() =>
                    setSelected({
                      ownerType: rec.ownerType,
                      ownerId: rec.ownerId,
                      category: rec.category,
                      folderId: rec.folderId,
                    })
                  }
                  className="px-2 py-1 rounded border flex items-center gap-1 hover:border-[var(--pr-accent)]"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                  title={rec.trailLabel}
                >
                  <Clock className="w-3 h-3 opacity-70" />
                  <span className="truncate max-w-[140px]">{rec.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Hierarchical Tree */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {loading ? (
            <div className="text-xs text-center py-8" style={{ color: 'var(--pr-text-secondary)' }}>
              Loading folder hierarchy...
            </div>
          ) : filteredNodes.length === 0 ? (
            <div className="text-xs text-center py-8" style={{ color: 'var(--pr-text-secondary)' }}>
              No matching destinations found.
            </div>
          ) : (
            filteredNodes.map((node) => {
              const isRootSelected =
                selected.ownerType === node.ownerType &&
                selected.ownerId === node.ownerId &&
                selected.category === node.category &&
                selected.folderId === null;
              const isExpanded = expandedKeys.has(node.key) || Boolean(search.trim());
              return (
                <div key={node.key} className="rounded-md border overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
                  <div
                    onClick={() =>
                      setSelected({
                        ownerType: node.ownerType,
                        ownerId: node.ownerId,
                        category: node.category,
                        folderId: null,
                      })
                    }
                    className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs cursor-pointer"
                    style={{
                      backgroundColor: isRootSelected ? 'var(--pr-accent-selected-bg)' : 'var(--pr-panel-bg)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(node.key)) next.delete(node.key);
                            else next.add(node.key);
                            return next;
                          });
                        }}
                        className="p-0.5 rounded hover:bg-[var(--pr-button-hover)]"
                      >
                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </button>
                      <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                      <span className="font-medium truncate">{node.ownerLabel}</span>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}>
                      {node.moduleLabel}
                    </span>
                  </div>
                  {isExpanded && node.folders.length > 0 && (
                    <div className="py-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                      {renderFolderBranch(node, null, 1)}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Create New Destination Folder + Selected Breadcrumb Preview */}
        <div className="px-4 py-3 border-t space-y-2.5" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
          <form onSubmit={handleCreateSubfolder} className="flex items-center gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder inside selected destination..."
              className="pr-input flex-1 px-2.5 py-1 text-xs"
            />
            <button
              type="submit"
              disabled={!newFolderName.trim() || creatingFolder}
              className="pr-btn text-xs flex items-center gap-1 disabled:opacity-50"
            >
              <FolderPlus className="w-3.5 h-3.5" /> Create Folder
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[11px] min-w-0 flex-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void toggleFavoriteDest()}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] shrink-0"
                title={isCurrentFavorite ? 'Remove destination from favorites' : 'Pin destination as favorite'}
              >
                <Star
                  className="w-3.5 h-3.5"
                  style={{ color: isCurrentFavorite ? 'var(--pr-warning)' : 'var(--pr-text-secondary)' }}
                  fill={isCurrentFavorite ? 'currentColor' : 'none'}
                />
              </button>
              <div className="truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                Destination: <strong style={{ color: 'var(--pr-heading)' }}>{selectedSummary.trailLabel}</strong>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={onCancel} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="button" onClick={() => void handleConfirm()} className="pr-btn-accent px-4 py-1.5 text-xs">
                {mode === 'move' ? 'Move Here' : 'Copy Here'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
