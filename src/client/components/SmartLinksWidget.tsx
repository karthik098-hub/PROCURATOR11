import React, { useState, useRef, useCallback } from 'react';
import {
  Plus,
  ExternalLink,
  MoreVertical,
  GripVertical,
  Copy,
  Download,
  Pencil,
  Trash2,
  Loader2,
  Globe,
  X,
  Link as LinkIcon,
  Sparkles,
} from 'lucide-react';
import { useProcurator } from '../context/ProcuratorContext';
import { ProviderIcon } from './ProviderIcon';
import {
  classifyLinkProvider,
  suggestOfflineLinkTitle,
  normalizeSafeHttpUrl,
  extractDroppedLinks,
  buildWindowsUrlShortcut,
  buildSafeUrlShortcutFilename,
  LINK_PROVIDER_CATALOG,
  type LinkProviderId,
} from '../../shared/linkProviders';
import type { ImportantLink } from '../../shared/types';
import { api } from '../api';
import { openExternalWebUrl } from '../services/externalLinks';

interface SmartLinksWidgetProps {
  style?: React.CSSProperties;
}

export const SmartLinksWidget: React.FC<SmartLinksWidgetProps> = ({ style }) => {
  const { importantLinks, refreshImportantLinks, confirmDeletion, toast, bumpDataRevision } = useProcurator();

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<ImportantLink | null>(null);
  const [inputUrl, setInputUrl] = useState('');
  const [inputTitle, setInputTitle] = useState('');
  const [iconOverride, setIconOverride] = useState<string>('');
  const [fetchingMeta, setFetchingMeta] = useState(false);

  // Drag reorder state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [isExternalDragOver, setIsExternalDragOver] = useState(false);

  // Row menu state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Live provider detection based on inputUrl
  const liveProvider = inputUrl.trim()
    ? classifyLinkProvider(inputUrl.trim(), iconOverride || undefined)
    : null;

  // Close overflow menu on outside click
  React.useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [openMenuId]);

  const openAddModal = (initialUrl?: string, initialTitle?: string) => {
    setEditingLink(null);
    const url = initialUrl || '';
    setInputUrl(url);
    setInputTitle(initialTitle || (url ? suggestOfflineLinkTitle(url) : ''));
    setIconOverride('');
    setModalOpen(true);
  };

  const openEditModal = (link: ImportantLink) => {
    setEditingLink(link);
    setInputUrl(link.url);
    setInputTitle(link.title);
    setIconOverride(link.iconOverride || '');
    setModalOpen(true);
    setOpenMenuId(null);
  };

  const handleUrlChange = (val: string) => {
    setInputUrl(val);
    if (!editingLink && (!inputTitle || inputTitle.trim() === '')) {
      const suggested = suggestOfflineLinkTitle(val);
      if (suggested && suggested !== 'Web Link') {
        setInputTitle(suggested);
      }
    }
  };

  const handleFetchMetadata = async () => {
    const clean = normalizeSafeHttpUrl(inputUrl);
    if (!clean) {
      toast('Please enter a valid https:// URL first', 'warning');
      return;
    }
    setFetchingMeta(true);
    try {
      const data = await api.post<{
        url: string;
        title: string;
        provider: string;
        brandColor?: string;
        shortLabel?: string;
        fetched?: boolean;
      }>('/api/important-links/fetch-metadata', { url: clean });
      if (data.title) {
        setInputTitle(data.title);
      }
      if (data.fetched) {
        toast('Page title fetched successfully', 'success');
      } else {
        toast('Suggested title from link address', 'info');
      }
    } catch {
      toast('Could not fetch title; offline title applied', 'info');
    } finally {
      setFetchingMeta(false);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = normalizeSafeHttpUrl(inputUrl);
    if (!cleanUrl) {
      toast('Valid http or https URL is required', 'warning');
      return;
    }
    const title = inputTitle.trim() || suggestOfflineLinkTitle(cleanUrl);

    try {
      if (editingLink) {
        await api.put(`/api/important-links/${editingLink.id}`, {
          title,
          url: cleanUrl,
          iconOverride: iconOverride.trim() || null,
        });
        toast('Bookmark updated', 'success');
      } else {
        await api.post('/api/important-links', {
          title,
          url: cleanUrl,
          iconOverride: iconOverride.trim() || null,
        });
        toast('Bookmark saved to Important Links', 'success');
      }
      await refreshImportantLinks();
      bumpDataRevision();
      setModalOpen(false);
    } catch (err: any) {
      toast(err?.message || 'Failed to save bookmark', 'error');
    }
  };

  const handleDelete = async (link: ImportantLink) => {
    setOpenMenuId(null);
    const decision = await confirmDeletion({
      title: 'Remove Quick Link Shortcut?',
      items: [{ name: link.title, kind: 'URL Shortcut' }],
      consequences: ['Removes this bookmark from Important Links. External websites are not affected.'],
      allowSoftDelete: false,
      allowPermanentDelete: true,
      requireStrongConfirmForPermanent: false,
      defaultMode: 'permanent',
    });
    if (decision === 'cancel') return;
    try {
      await api.del(`/api/important-links/${link.id}`);
      await refreshImportantLinks();
      bumpDataRevision();
      toast('Shortcut removed', 'info');
    } catch {
      toast('Failed to remove shortcut', 'error');
    }
  };

  const handleCopy = async (link: ImportantLink) => {
    setOpenMenuId(null);
    try {
      await navigator.clipboard.writeText(link.url);
      toast('Link copied to clipboard', 'success');
    } catch {
      toast('Failed to copy link', 'error');
    }
  };

  const handleDownloadUrlShortcut = (link: ImportantLink) => {
    setOpenMenuId(null);
    const shortcutContent = buildWindowsUrlShortcut(link.url);
    if (!shortcutContent) return;
    const blob = new Blob([shortcutContent], { type: 'application/internet-shortcut' });
    const filename = buildSafeUrlShortcutFilename(link.title);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast(`Exported ${filename}`, 'success');
  };

  // Reorder drag-and-drop
  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('application/procurator-link-id', id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedId(id);
  };

  const handleDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverId !== id) {
      setDragOverId(id);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const sourceId = e.dataTransfer.getData('application/procurator-link-id') || draggedId;
    setDraggedId(null);
    setDragOverId(null);

    if (!sourceId || sourceId === targetId) return;

    const currentList = [...importantLinks];
    const sourceIdx = currentList.findIndex((l) => l.id === sourceId);
    const targetIdx = currentList.findIndex((l) => l.id === targetId);
    if (sourceIdx < 0 || targetIdx < 0) return;

    const [moved] = currentList.splice(sourceIdx, 1);
    currentList.splice(targetIdx, 0, moved);

    try {
      await api.put('/api/important-links/reorder', {
        orderedIds: currentList.map((l) => l.id),
      });
      await refreshImportantLinks();
      bumpDataRevision();
    } catch {
      toast('Failed to save link order', 'error');
    }
  };

  // External URL drag-and-drop onto the entire widget
  const handleWidgetDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/procurator-link-id')) {
      return; // Internal reorder, don't trigger external drop styling
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsExternalDragOver(true);
  };

  const handleWidgetDragLeave = (e: React.DragEvent) => {
    // Only turn off if leaving widget bounds
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsExternalDragOver(false);
  };

  const handleWidgetDrop = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/procurator-link-id')) {
      return; // Handled by row drop
    }
    e.preventDefault();
    setIsExternalDragOver(false);

    const uriList = e.dataTransfer.getData('text/uri-list');
    const html = e.dataTransfer.getData('text/html');
    const text = e.dataTransfer.getData('text/plain');

    const candidates = extractDroppedLinks({ uriList, html, plainText: text });
    if (candidates.length > 0) {
      const first = candidates[0];
      openAddModal(first.url, first.title);
      toast(`Captured link: ${first.url}`, 'info');
    }
  };

  return (
    <>
      <section
        className={`home-widget transition-all relative ${
          isExternalDragOver ? 'ring-2 ring-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]' : ''
        }`}
        style={{ gridArea: 'links', ...style }}
        data-widget="important-links"
        onDragOver={handleWidgetDragOver}
        onDragLeave={handleWidgetDragLeave}
        onDrop={handleWidgetDrop}
      >
        <div className="home-widget-header">
          <div className="flex items-center gap-2">
            <h2 className="font-display font-semibold text-[13px] truncate" style={{ color: 'var(--pr-heading)' }}>
              Important Links
            </h2>
            {importantLinks.length > 0 && (
              <span
                className="text-[10px] font-mono px-1.5 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}
              >
                {importantLinks.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="p-1 rounded hover:bg-[var(--pr-button-hover)] transition-colors"
            title="Add Important Link"
          >
            <Plus className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          </button>
        </div>

        <div className="home-widget-body space-y-1">
          {isExternalDragOver && (
            <div
              className="p-2.5 mb-1.5 rounded-md border border-dashed text-center text-xs flex items-center justify-center gap-1.5"
              style={{
                borderColor: 'var(--pr-accent)',
                backgroundColor: 'var(--pr-panel-alt-bg)',
                color: 'var(--pr-accent)',
              }}
            >
              <LinkIcon className="w-3.5 h-3.5 animate-bounce" />
              <span>Drop URL to save bookmark</span>
            </div>
          )}

          {importantLinks.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Save frequently used external links, docs, and tools here.
              </p>
              <button
                type="button"
                onClick={() => openAddModal()}
                className="pr-btn-accent px-3 py-1 text-xs inline-flex items-center gap-1.5"
              >
                <Plus className="w-3 h-3" />
                <span>Add first bookmark</span>
              </button>
            </div>
          ) : (
            importantLinks.map((lnk) => {
              const meta = classifyLinkProvider(lnk.url, lnk.iconOverride);
              const isDragging = draggedId === lnk.id;
              const isDropTarget = dragOverId === lnk.id;

              return (
                <div
                  key={lnk.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, lnk.id)}
                  onDragOver={(e) => handleDragOver(e, lnk.id)}
                  onDrop={(e) => handleDrop(e, lnk.id)}
                  className={`group relative flex items-center justify-between gap-1.5 px-2 py-1.5 rounded transition-all text-xs border ${
                    isDropTarget
                      ? 'border-[var(--pr-accent)] bg-[var(--pr-accent-subtle-bg)]'
                      : 'border-transparent hover:border-[var(--pr-border)] hover:bg-[var(--pr-panel-alt-bg)]'
                  } ${isDragging ? 'opacity-40' : ''}`}
                >
                  {/* Drag Grip Handle */}
                  <div
                    className="opacity-0 group-hover:opacity-60 hover:!opacity-100 cursor-grab active:cursor-grabbing p-0.5 -ml-1 text-[var(--pr-text-secondary)]"
                    title="Drag to reorder"
                  >
                    <GripVertical className="w-3 h-3 shrink-0" />
                  </div>

                  {/* Provider Icon */}
                  <div className="shrink-0 p-0.5 rounded flex items-center justify-center">
                    <ProviderIcon
                      provider={meta.id}
                      brandColor={meta.brandColor}
                      size={15}
                      ariaLabel={meta.label}
                    />
                  </div>

                  {/* Title & Host Link */}
                  <a
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      void openExternalWebUrl(lnk.url).then((r) => {
                        if (!r.opened) toast(r.message || 'Unable to open link.', 'error');
                      });
                    }}
                    className="min-w-0 flex-1 flex items-baseline gap-1.5 hover:underline truncate"
                    style={{ color: 'var(--pr-link)' }}
                    title={`${lnk.title} (${lnk.url})`}
                  >
                    <span className="font-medium truncate">{lnk.title}</span>
                    {meta.subHint && (
                      <span
                        className="text-[10px] uppercase font-mono px-1 py-0.2 rounded shrink-0 opacity-70"
                        style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}
                      >
                        {meta.subHint}
                      </span>
                    )}
                  </a>

                  {/* Action Overflow Menu */}
                  <div className="relative shrink-0 flex items-center">
                    <button
                      type="button"
                      onClick={() => setOpenMenuId((cur) => (cur === lnk.id ? null : lnk.id))}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[var(--pr-button-hover)] transition-opacity"
                      title="Link options"
                    >
                      <MoreVertical className="w-3.5 h-3.5" style={{ color: 'var(--pr-text-secondary)' }} />
                    </button>

                    {openMenuId === lnk.id && (
                      <div
                        ref={menuRef}
                        className="absolute right-0 top-full mt-1 w-44 rounded-md shadow-lg border z-50 py-1 text-xs"
                        style={{
                          backgroundColor: 'var(--pr-dropdown-bg)',
                          borderColor: 'var(--pr-border)',
                        }}
                      >
                        <a
                          href={lnk.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            e.preventDefault();
                            setOpenMenuId(null);
                            void openExternalWebUrl(lnk.url).then((r) => {
                              if (!r.opened) toast(r.message || 'Unable to open link.', 'error');
                            });
                          }}
                          className="flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors"
                          style={{ color: 'var(--pr-text-primary)' }}
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>Open in browser</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => handleCopy(lnk)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors text-left"
                          style={{ color: 'var(--pr-text-primary)' }}
                        >
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          <span>Copy link</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadUrlShortcut(lnk)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors text-left"
                          style={{ color: 'var(--pr-text-primary)' }}
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>Download .url shortcut</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(lnk)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors text-left"
                          style={{ color: 'var(--pr-text-primary)' }}
                        >
                          <Pencil className="w-3.5 h-3.5 shrink-0" />
                          <span>Edit bookmark</span>
                        </button>

                        <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />

                        <button
                          type="button"
                          onClick={() => handleDelete(lnk)}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--pr-panel-alt-bg)] transition-colors text-left text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* URL-First Add / Edit Bookmark Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-md rounded-lg shadow-xl border overflow-hidden"
            style={{
              backgroundColor: 'var(--pr-modal-bg)',
              borderColor: 'var(--pr-border)',
            }}
          >
            <div
              className="flex items-center justify-between px-4 py-3 border-b"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <div className="flex items-center gap-2">
                <ProviderIcon
                  provider={liveProvider ? liveProvider.id : 'generic'}
                  brandColor={liveProvider?.brandColor}
                  size={18}
                />
                <h3 className="font-display font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                  {editingLink ? 'Edit Important Link' : 'Add Important Link'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="p-4 space-y-3.5">
              {/* URL Input */}
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-text-primary)' }}>
                  Web Address (URL)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={inputUrl}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    placeholder="https://drive.google.com/..."
                    required
                    autoFocus
                    className="pr-input flex-1 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleFetchMetadata}
                    disabled={fetchingMeta || !inputUrl.trim()}
                    className="pr-btn px-2.5 py-1.5 text-xs flex items-center gap-1 shrink-0 disabled:opacity-50"
                    title="Fetch page title automatically"
                  >
                    {fetchingMeta ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                    )}
                    <span>Fetch</span>
                  </button>
                </div>
              </div>

              {/* Title Input */}
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: 'var(--pr-text-primary)' }}>
                  Bookmark Title
                </label>
                <input
                  type="text"
                  value={inputTitle}
                  onChange={(e) => setInputTitle(e.target.value)}
                  placeholder="e.g. DSP Lecture Notes, Project Specs"
                  required
                  className="pr-input w-full px-3 py-1.5 text-xs"
                />
              </div>

              {/* Provider Detection & Icon Override */}
              <div
                className="p-2.5 rounded-md border text-xs space-y-2"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Detected Provider:
                  </span>
                  <div className="flex items-center gap-1.5">
                    <ProviderIcon
                      provider={liveProvider ? liveProvider.id : 'generic'}
                      brandColor={liveProvider?.brandColor}
                      size={14}
                    />
                    <span className="font-semibold" style={{ color: liveProvider?.brandColor || 'var(--pr-text-primary)' }}>
                      {liveProvider?.label || 'Generic Web Link'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Icon Override (optional):
                  </label>
                  <select
                    value={iconOverride}
                    onChange={(e) => setIconOverride(e.target.value)}
                    className="pr-input w-full px-2 py-1 text-xs"
                  >
                    <option value="">Auto-detect from URL</option>
                    {LINK_PROVIDER_CATALOG.filter((p) => p.id !== 'generic').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Modal Buttons */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="pr-btn px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button type="submit" className="pr-btn-accent px-4 py-1.5 text-xs">
                  {editingLink ? 'Save Changes' : 'Add Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
