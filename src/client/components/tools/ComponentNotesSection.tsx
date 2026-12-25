import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  FilePlus2,
  FileText,
  GripVertical,
  Inbox,
  Link2,
  PanelRight,
  Pencil,
  Search,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import {
  extractDroppedNoteIds,
  hasInternalNoteDragPayload,
  PROCURATOR_NOTE_DRAG_MIME,
  serializeNoteDragPayload,
} from '../../../shared/componentNoteIntegration';
import type { NoteFolder, NoteRecord } from '../../../shared/types';
import { api, apiRequest } from '../../api';
import { useDragDrop } from '../../context/DragDropContext';
import { useProcurator } from '../../context/ProcuratorContext';
import { ComponentInlineNoteEditor } from './ComponentInlineNoteEditor';

export interface ComponentLinkedNoteItem {
  linkId: string;
  componentId: string;
  noteId: string;
  linkedAt: string;
  note: {
    id: string;
    title: string;
    folderId: string | null;
    folderName: string | null;
    pinned: boolean;
    parentNoteId: string | null;
    parentBoxId: string | null;
    sharedContentId: string;
    revision: number;
    plainTextExcerpt: string;
    noteType: 'note' | 'shared_child';
    createdAt: string;
    updatedAt: string;
  };
  linkedComponentCount: number;
}

interface LinkedComponentBacklink {
  componentId: string;
  name: string;
  category: string;
}

export interface ComponentNotesSectionProps {
  componentId: string;
  componentName: string;
  onNoteCountChange?: (count: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const ComponentNotesSection: React.FC<ComponentNotesSectionProps> = ({
  componentId,
  componentName,
  onNoteCountChange,
  onDirtyChange,
}) => {
  const {
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    navigate,
    toast,
  } = useProcurator();
  const { activeSession, startDragSession, endDragSession } = useDragDrop();

  const [linkedNotes, setLinkedNotes] = useState<ComponentLinkedNoteItem[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [filterQuery, setFilterQuery] = useState('');

  // Active inline-edited note (null = quick-capture unbound draft)
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorFocusTick, setEditorFocusTick] = useState(0);

  // Inline rename state for linked note cards
  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Link Existing Note modal (keyboard & mobile friendly multi-select)
  const [pickerOpen, setPickerOpen] = useState(false);
  const [allNotes, setAllNotes] = useState<NoteRecord[]>([]);
  const [allFolders, setAllFolders] = useState<NoteFolder[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerSelectedIds, setPickerSelectedIds] = useState<Set<string>>(new Set());
  const [linkingBusy, setLinkingBusy] = useState(false);

  // Compact searchable Notes Drawer for side-by-side drag-and-drop inside component view
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [drawerSelectedIds, setDrawerSelectedIds] = useState<Set<string>>(new Set());

  // Drop zone state
  const [dropActive, setDropActive] = useState(false);
  const [dropMode, setDropMode] = useState<'none' | 'note' | 'external-file'>('none');

  useEffect(() => {
    onDirtyChange?.(editorDirty);
  }, [editorDirty, onDirtyChange]);

  const loadLinkedNotes = useCallback(async () => {
    setLoadingLinks(true);
    try {
      const items = await api.get<ComponentLinkedNoteItem[]>(
        `/api/inventory/${encodeURIComponent(componentId)}/notes`
      );
      setLinkedNotes(items);
      onNoteCountChange?.(items.length);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load linked notes', 'error');
    } finally {
      setLoadingLinks(false);
    }
  }, [componentId, onNoteCountChange, toast]);

  const loadNotesCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const [notesRes, foldersRes] = await Promise.all([
        api.get<NoteRecord[]>('/api/notes'),
        api.get<NoteFolder[]>('/api/notes/folders'),
      ]);
      setAllNotes(notesRes);
      setAllFolders(foldersRes);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load Notes list', 'error');
    } finally {
      setLoadingCatalog(false);
    }
  }, [toast]);

  useEffect(() => {
    setActiveNoteId(null);
    setFilterQuery('');
    setRenamingNoteId(null);
    void loadLinkedNotes();
  }, [componentId, loadLinkedNotes]);

  useEffect(() => {
    void loadLinkedNotes();
  }, [dataRevision, loadLinkedNotes]);

  useEffect(() => {
    if (pickerOpen || drawerOpen) {
      void loadNotesCatalog();
    }
  }, [pickerOpen, drawerOpen, dataRevision, loadNotesCatalog]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of allFolders) map.set(f.id, f.name);
    return map;
  }, [allFolders]);

  const linkedNoteIdSet = useMemo(
    () => new Set(linkedNotes.map((item) => item.noteId)),
    [linkedNotes]
  );

  const filteredLinkedNotes = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return linkedNotes;
    return linkedNotes.filter(
      (item) =>
        item.note.title.toLowerCase().includes(q) ||
        item.note.plainTextExcerpt.toLowerCase().includes(q) ||
        (item.note.folderName || '').toLowerCase().includes(q)
    );
  }, [linkedNotes, filterQuery]);

  const filterCatalogNotes = useCallback(
    (qRaw: string) => {
      const q = qRaw.trim().toLowerCase();
      return allNotes.filter((n) => {
        if (!q) return true;
        const folderName = n.folderId ? folderNameById.get(n.folderId) || '' : '';
        return (
          n.title.toLowerCase().includes(q) ||
          (n.plainTextExcerpt || '').toLowerCase().includes(q) ||
          folderName.toLowerCase().includes(q)
        );
      });
    },
    [allNotes, folderNameById]
  );

  const pickerCandidates = useMemo(
    () => filterCatalogNotes(pickerQuery),
    [filterCatalogNotes, pickerQuery]
  );

  const drawerCandidates = useMemo(
    () => filterCatalogNotes(drawerQuery),
    [filterCatalogNotes, drawerQuery]
  );

  const guardSwitchActiveNote = useCallback(
    async (nextId: string | null) => {
      if (nextId === activeNoteId) return;
      if (editorDirty) {
        const choice = await confirmUnsavedChanges({
          title: 'Unsaved Changes in Note',
          message: 'You have unsaved edits in the inline note editor.',
          saveLabel: 'Discard & Switch',
        });
        if (choice === 'cancel') return;
      }
      setActiveNoteId(nextId);
    },
    [activeNoteId, confirmUnsavedChanges, editorDirty]
  );

  const linkNoteIds = useCallback(
    async (noteIds: string[]) => {
      if (noteIds.length === 0) return;
      setLinkingBusy(true);
      try {
        const res = await api.post<{
          ok: true;
          linkedNoteIds: string[];
          alreadyLinkedNoteIds: string[];
          totalLinkedCount: number;
        }>(`/api/inventory/${encodeURIComponent(componentId)}/notes/link`, { noteIds });

        await loadLinkedNotes();
        bumpDataRevision();

        if (res.linkedNoteIds.length > 0 && res.alreadyLinkedNoteIds.length > 0) {
          toast(
            `Linked ${res.linkedNoteIds.length} note${res.linkedNoteIds.length === 1 ? '' : 's'} (${res.alreadyLinkedNoteIds.length} already linked)`,
            'success'
          );
        } else if (res.linkedNoteIds.length > 0) {
          toast(
            `Linked ${res.linkedNoteIds.length} note${res.linkedNoteIds.length === 1 ? '' : 's'} to ${componentName}`,
            'success'
          );
        } else {
          toast('Selected note is already linked to this component.', 'info');
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not link note', 'error');
      } finally {
        setLinkingBusy(false);
      }
    },
    [bumpDataRevision, componentId, componentName, loadLinkedNotes, toast]
  );

  const handleUnlinkNote = useCallback(
    async (noteId: string) => {
      try {
        await api.del(`/api/inventory/${encodeURIComponent(componentId)}/notes/${encodeURIComponent(noteId)}`);
        if (activeNoteId === noteId) {
          setActiveNoteId(null);
        }
        await loadLinkedNotes();
        bumpDataRevision();
        toast('Note unlinked from this component (original note kept intact).', 'info');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to unlink note', 'error');
      }
    },
    [activeNoteId, bumpDataRevision, componentId, loadLinkedNotes, toast]
  );

  const handleDeleteNote = useCallback(
    async (noteId: string, noteTitle: string) => {
      let linkedComponents: LinkedComponentBacklink[] = [];
      try {
        linkedComponents = await api.get<LinkedComponentBacklink[]>(
          `/api/notes/${encodeURIComponent(noteId)}/components`
        );
      } catch {
        linkedComponents = [];
      }

      const decision = await confirmDeletion({
        title: `Move "${noteTitle}" to Recycle Bin?`,
        items: [{ name: noteTitle, kind: 'Canonical Note' }],
        linkedRecords:
          linkedComponents.length > 0
            ? linkedComponents.map((c) => `Tool/Component: ${c.name} (${c.category})`)
            : undefined,
        consequences: [
          'This moves the canonical note to the Central Recycle Bin.',
          ...(linkedComponents.length > 0
            ? [
                `This note is linked to ${linkedComponents.length} tool/component${
                  linkedComponents.length === 1 ? '' : 's'
                }. Moving it to Trash hides it from all linked components until restored.`,
              ]
            : []),
          'To remove it only from this component without deleting the note, use Unlink instead.',
        ],
        reversibleNote: 'Restorable from Settings -> Recycle Bin or Notes Trash.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (decision === 'cancel') return;

      try {
        const res = await api.del<{ historyId?: string }>(`/api/notes/${encodeURIComponent(noteId)}`);
        if (activeNoteId === noteId) setActiveNoteId(null);
        await loadLinkedNotes();
        bumpDataRevision();
        toast(
          `Moved "${noteTitle}" to Recycle Bin`,
          'info',
          res?.historyId ? { historyId: res.historyId } : undefined
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not delete note', 'error');
      }
    },
    [activeNoteId, bumpDataRevision, confirmDeletion, loadLinkedNotes, toast]
  );

  const handleRenameSubmit = async (noteId: string) => {
    const clean = renameDraft.trim();
    setRenamingNoteId(null);
    if (!clean) return;
    try {
      await api.put(`/api/notes/${encodeURIComponent(noteId)}`, { title: clean });
      await loadLinkedNotes();
      bumpDataRevision();
      toast('Note renamed everywhere', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to rename note', 'error');
    }
  };

  const handleOpenInNotes = useCallback(
    (noteId: string, noteTitle: string) => {
      navigate('notes', {
        entityId: noteId,
        label: noteTitle,
        params: {
          returnToModule: 'tools-components',
          returnToComponentId: componentId,
          returnToComponentName: componentName,
        },
      });
    },
    [componentId, componentName, navigate]
  );

  // Drop zone handlers: strictly distinguish internal note payloads vs external OS files
  const handleDropZoneDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const isInternalNote =
      hasInternalNoteDragPayload(e.dataTransfer) || activeSession?.itemType === 'note';
    const hasExternalFiles = Array.from(e.dataTransfer.types || []).includes('Files');

    if (isInternalNote) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'link';
      setDropActive(true);
      setDropMode('note');
      return;
    }

    if (hasExternalFiles) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setDropActive(true);
      setDropMode('external-file');
    }
  };

  const handleDropZoneDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropActive(false);
    setDropMode('none');
  };

  const handleDropZoneDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropActive(false);
    setDropMode('none');

    // 1. Validate internal note drag payload first
    const droppedNotes = extractDroppedNoteIds(e.dataTransfer);
    if (droppedNotes && droppedNotes.noteIds.length > 0) {
      endDragSession();
      await linkNoteIds(droppedNotes.noteIds);
      return;
    }

    // Fallback to DragDropContext session ONLY if explicitly kind === 'note'
    if (activeSession?.itemType === 'note' && activeSession.items.length > 0) {
      const ids = activeSession.items.filter((i) => i.kind === 'note').map((i) => i.id);
      endDragSession();
      if (ids.length > 0) {
        await linkNoteIds(ids);
        return;
      }
    }

    // 2. External OS files follow the normal managed file attachment pipeline (never mistaken for notes!)
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) {
      let uploaded = 0;
      for (const f of files) {
        try {
          const fd = new FormData();
          fd.append('file', f);
          fd.append('ownerType', 'inventory_item');
          fd.append('ownerId', componentId);
          fd.append('category', 'Images & Files');
          await apiRequest('/api/files', { method: 'POST', body: fd });
          uploaded += 1;
        } catch (err) {
          toast(err instanceof Error ? err.message : `Failed to upload ${f.name}`, 'warning');
        }
      }
      if (uploaded > 0) {
        bumpDataRevision();
        toast(
          `Uploaded ${uploaded} external file${uploaded === 1 ? '' : 's'} to ${componentName} Images & Files`,
          'success'
        );
      }
      return;
    }

    toast('Unsupported drop item. Drop an existing Procurator note to link it.', 'warning');
  };

  const handleDrawerDragStart = (e: React.DragEvent, note: NoteRecord) => {
    const selectedPool = drawerSelectedIds.has(note.id)
      ? allNotes.filter((n) => drawerSelectedIds.has(n.id))
      : [note];

    const payload = serializeNoteDragPayload(
      selectedPool.map((n) => ({
        id: n.id,
        title: n.title,
        folderName: n.folderId ? folderNameById.get(n.folderId) || null : null,
      }))
    );

    e.dataTransfer.setData(PROCURATOR_NOTE_DRAG_MIME, payload);
    e.dataTransfer.effectAllowed = 'link';

    startDragSession({
      itemType: 'note',
      sourceModule: 'tools-components-drawer',
      operation: 'copy',
      items: selectedPool.map((n) => ({
        id: n.id,
        name: n.title,
        kind: 'note',
        sourceModule: 'notes',
      })),
    });
  };

  return (
    <div className="space-y-4">
      {/* Action Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={async () => {
              await guardSwitchActiveNote(null);
              setEditorFocusTick((t) => t + 1);
            }}
            className="pr-btn pr-btn-primary text-xs whitespace-nowrap shrink-0"
          >
            <FilePlus2 size={13} /> + New Note
          </button>

          <button
            type="button"
            onClick={() => {
              setPickerSelectedIds(new Set());
              setPickerQuery('');
              setPickerOpen(true);
            }}
            className="pr-btn text-xs whitespace-nowrap shrink-0"
          >
            <Link2 size={13} /> Link Existing Note
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="pr-btn text-xs whitespace-nowrap shrink-0"
            style={
              drawerOpen
                ? {
                    borderColor: 'var(--pr-accent)',
                    color: 'var(--pr-accent)',
                    backgroundColor: 'var(--pr-accent-subtle-bg)',
                  }
                : undefined
            }
            title="Open searchable Notes drawer to drag-and-drop or quickly link existing notes"
          >
            <PanelRight size={13} /> {drawerOpen ? 'Hide Notes Drawer' : 'Notes Drawer'}
          </button>
        </div>

        <div className="text-xs font-mono tabular-nums" style={{ color: 'var(--pr-text-secondary)' }}>
          {linkedNotes.length} linked {linkedNotes.length === 1 ? 'note' : 'notes'}
        </div>
      </div>

      {/* Main Split Workspace (Notes Area + Optional Side Drag-and-Drop Drawer) */}
      <div className={`grid gap-4 ${drawerOpen ? 'grid-cols-1 lg:grid-cols-[1fr_300px]' : 'grid-cols-1'}`}>
        <div className="space-y-4 min-w-0">
          {/* Direct Inline Canonical Note Editor & Clipboard Capture */}
          <ComponentInlineNoteEditor
            componentId={componentId}
            componentName={componentName}
            activeNoteId={activeNoteId}
            autoFocusTrigger={editorFocusTick}
            onDirtyChange={setEditorDirty}
            onNoteCreated={(created) => {
              setActiveNoteId(created.id);
              void loadLinkedNotes();
            }}
            onNoteUpdated={() => {
              void loadLinkedNotes();
            }}
            onLinkExistingNote={async (noteId) => {
              await linkNoteIds([noteId]);
              setActiveNoteId(noteId);
            }}
            onUnlinkNote={handleUnlinkNote}
            onDeleteNote={handleDeleteNote}
            onOpenInNotes={handleOpenInNotes}
            onStartNewDraft={() => {
              void guardSwitchActiveNote(null).then(() => setEditorFocusTick((t) => t + 1));
            }}
          />

          {/* Clearly Visible Drop Zone for Internal Notes */}
          <div
            onDragOver={handleDropZoneDragOver}
            onDragLeave={handleDropZoneDragLeave}
            onDrop={(e) => void handleDropZoneDrop(e)}
            role="region"
            aria-label="Drop existing notes here to link"
            data-testid="component-notes-dropzone"
            className="rounded-lg border border-dashed px-4 py-3 flex flex-wrap items-center justify-between gap-2 transition-colors"
            style={{
              borderColor: dropActive ? 'var(--pr-accent)' : 'var(--pr-border)',
              backgroundColor: dropActive ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
            }}
          >
            <div className="flex items-center gap-2 text-xs min-w-0">
              <Inbox size={14} style={{ color: dropActive ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }} />
              <span style={{ color: dropActive ? 'var(--pr-heading)' : 'var(--pr-text-secondary)' }}>
                {dropMode === 'note'
                  ? `Release to link dragged note(s) to ${componentName}`
                  : dropMode === 'external-file'
                  ? `Release to upload external file(s) to ${componentName} Images & Files`
                  : 'Drop existing notes here to link without moving or duplicating them'}
              </span>
            </div>
            {!drawerOpen && (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="text-xs font-medium hover:underline shrink-0"
                style={{ color: 'var(--pr-link)' }}
              >
                Open Notes Drawer →
              </button>
            )}
          </div>

          {/* Linked Notes Search + Compact Grid */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Linked Notes
              </h2>
              {linkedNotes.length > 3 && (
                <div className="relative w-full sm:w-64">
                  <Search
                    size={13}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: 'var(--pr-text-muted)' }}
                  />
                  <input
                    type="text"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    placeholder="Filter linked notes…"
                    className="pr-input text-xs w-full pl-8"
                  />
                </div>
              )}
            </div>

            {loadingLinks ? (
              <div className="pr-panel p-5 text-xs text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                Loading linked notes…
              </div>
            ) : linkedNotes.length === 0 ? (
              <div className="pr-panel p-6 text-center space-y-2">
                <FileText size={22} className="mx-auto opacity-60" style={{ color: 'var(--pr-icon)' }} />
                <div className="text-xs font-medium" style={{ color: 'var(--pr-heading)' }}>
                  No notes linked to {componentName} yet
                </div>
                <p className="text-[11px] max-w-md mx-auto" style={{ color: 'var(--pr-text-secondary)' }}>
                  Paste directly into the editor above, click + New Note, or link existing notes from your library.
                </p>
              </div>
            ) : filteredLinkedNotes.length === 0 ? (
              <div className="pr-panel p-5 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No linked notes match "{filterQuery}".
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {filteredLinkedNotes.map((item) => {
                  const isSelected = activeNoteId === item.noteId;
                  const isRenaming = renamingNoteId === item.noteId;
                  const updatedDate = item.note.updatedAt
                    ? new Date(item.note.updatedAt).toLocaleDateString()
                    : '';

                  return (
                    <div
                      key={item.linkId}
                      className="rounded-lg border p-3 flex flex-col justify-between gap-2 transition-colors"
                      style={{
                        borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: isSelected ? 'var(--pr-panel-elevated-bg)' : 'var(--pr-panel-bg)',
                      }}
                    >
                      <div
                        className="cursor-pointer min-w-0"
                        onClick={() => {
                          if (!isRenaming) void guardSwitchActiveNote(item.noteId);
                        }}
                      >
                        {isRenaming ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleRenameSubmit(item.noteId);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setRenamingNoteId(null);
                              }}
                              className="pr-input text-xs flex-1 py-1"
                            />
                            <button type="submit" className="pr-btn pr-btn-primary text-[11px] py-1 px-2">
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingNoteId(null)}
                              className="pr-btn p-1"
                            >
                              <X size={12} />
                            </button>
                          </form>
                        ) : (
                          <div className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                            {item.note.title}
                          </div>
                        )}

                        <div
                          className="text-[11px] mt-1 flex flex-wrap items-center gap-1.5"
                          style={{ color: 'var(--pr-text-muted)' }}
                        >
                          <span>{item.note.noteType === 'shared_child' ? 'Shared Child Note' : 'Note'}</span>
                          {item.note.folderName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[140px]">{item.note.folderName}</span>
                            </>
                          )}
                          {updatedDate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{updatedDate}</span>
                            </>
                          )}
                          {item.linkedComponentCount > 1 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Shared across {item.linkedComponentCount} components</span>
                            </>
                          )}
                        </div>

                        {item.note.plainTextExcerpt && (
                          <p
                            className="text-[11px] mt-1.5 line-clamp-2 leading-relaxed"
                            style={{ color: 'var(--pr-text-secondary)' }}
                          >
                            {item.note.plainTextExcerpt}
                          </p>
                        )}
                      </div>

                      <div
                        className="flex items-center justify-between gap-2 pt-2 border-t text-[11px]"
                        style={{ borderColor: 'var(--pr-border)' }}
                      >
                        <button
                          type="button"
                          onClick={() => void guardSwitchActiveNote(item.noteId)}
                          className="font-medium hover:underline"
                          style={{ color: 'var(--pr-accent)' }}
                        >
                          {isSelected ? 'Editing above' : 'Edit inline'}
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingNoteId(item.noteId);
                              setRenameDraft(item.note.title);
                            }}
                            className="pr-btn p-1"
                            title="Rename note"
                            aria-label={`Rename ${item.note.title}`}
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenInNotes(item.noteId, item.note.title)}
                            className="pr-btn p-1"
                            title="Open in full Notes workspace"
                            aria-label={`Open ${item.note.title} in Notes`}
                          >
                            <ExternalLink size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleUnlinkNote(item.noteId)}
                            className="pr-btn p-1"
                            title="Unlink from this component (keeps note intact)"
                            aria-label={`Unlink ${item.note.title}`}
                          >
                            <Unlink size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteNote(item.noteId, item.note.title)}
                            className="pr-btn p-1"
                            style={{ color: 'var(--pr-error)' }}
                            title="Move note to Recycle Bin"
                            aria-label={`Delete ${item.note.title}`}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Compact Searchable Notes Drawer for Direct Drag-and-Drop */}
        {drawerOpen && (
          <aside
            className="rounded-lg border flex flex-col overflow-hidden max-h-[680px]"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-panel-bg)',
            }}
            aria-label="Draggable Notes Drawer"
          >
            <div
              className="px-3 py-2 border-b flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Notes Library
                </div>
                <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Drag note cards to drop zone or click Link
                </div>
              </div>
              <button type="button" onClick={() => setDrawerOpen(false)} className="pr-btn p-1">
                <X size={13} />
              </button>
            </div>

            <div className="p-2 border-b space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="relative">
                <Search
                  size={12}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--pr-text-muted)' }}
                />
                <input
                  type="text"
                  value={drawerQuery}
                  onChange={(e) => setDrawerQuery(e.target.value)}
                  placeholder="Search notes…"
                  className="pr-input text-xs w-full pl-7 py-1"
                />
              </div>
              {drawerSelectedIds.size > 0 && (
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>
                    {drawerSelectedIds.size} selected
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={linkingBusy}
                      onClick={async () => {
                        const ids = Array.from(drawerSelectedIds);
                        setDrawerSelectedIds(new Set());
                        await linkNoteIds(ids);
                      }}
                      className="pr-btn pr-btn-primary text-[10px] py-0.5 px-2"
                    >
                      Link Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerSelectedIds(new Set())}
                      className="pr-btn text-[10px] py-0.5 px-1.5"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {loadingCatalog ? (
                <div className="p-4 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  Loading notes…
                </div>
              ) : drawerCandidates.length === 0 ? (
                <div className="p-4 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No non-private notes found.
                </div>
              ) : (
                drawerCandidates.map((n) => {
                  const alreadyLinked = linkedNoteIdSet.has(n.id);
                  const checked = drawerSelectedIds.has(n.id);
                  const folderName = n.folderId ? folderNameById.get(n.folderId) : null;
                  return (
                    <div
                      key={n.id}
                      draggable
                      onDragStart={(e) => handleDrawerDragStart(e, n)}
                      onDragEnd={endDragSession}
                      className="rounded border p-2 flex items-start gap-2 cursor-grab active:cursor-grabbing transition-colors"
                      style={{
                        borderColor: checked ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: checked ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={`Select ${n.title}`}
                        onChange={() =>
                          setDrawerSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(n.id)) next.delete(n.id);
                            else next.add(n.id);
                            return next;
                          })
                        }
                        className="mt-0.5 shrink-0"
                      />
                      <GripVertical
                        size={13}
                        className="mt-0.5 shrink-0 opacity-50"
                        style={{ color: 'var(--pr-text-muted)' }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                          {n.title}
                        </div>
                        <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                          {folderName || 'Uncategorized'}
                          {alreadyLinked ? ' · Linked' : ''}
                        </div>
                      </div>
                      {!alreadyLinked ? (
                        <button
                          type="button"
                          disabled={linkingBusy}
                          onClick={() => void linkNoteIds([n.id])}
                          className="pr-btn text-[10px] py-0.5 px-1.5 shrink-0"
                        >
                          Link
                        </button>
                      ) : (
                        <span className="text-[10px] shrink-0" style={{ color: 'var(--pr-success)' }}>
                          Linked
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Link Existing Note Picker Modal (Keyboard & Mobile Touch Accessible Multi-Select) */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPickerOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Link Existing Notes"
            className="w-full sm:max-w-lg rounded-t-xl sm:rounded-lg border flex flex-col max-h-[85vh] overflow-hidden"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-modal-bg)',
            }}
          >
            <div
              className="px-4 py-3 border-b flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Link Existing Notes to {componentName}
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Select one or more non-private notes. Linking shares the canonical note without moving or copying it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="pr-btn p-1.5"
                aria-label="Close picker"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--pr-text-muted)' }}
                />
                <input
                  type="text"
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search by note title, content, or folder…"
                  className="pr-input text-xs w-full pl-9"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {loadingCatalog ? (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  Loading your notes…
                </div>
              ) : pickerCandidates.length === 0 ? (
                <div className="p-6 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No matching notes found.
                </div>
              ) : (
                pickerCandidates.map((n) => {
                  const alreadyLinked = linkedNoteIdSet.has(n.id);
                  const selected = pickerSelectedIds.has(n.id);
                  const folderName = n.folderId ? folderNameById.get(n.folderId) : null;

                  return (
                    <label
                      key={n.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        alreadyLinked ? 'opacity-65' : ''
                      }`}
                      style={{
                        borderColor: selected ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: selected ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                      }}
                    >
                      <input
                        type="checkbox"
                        disabled={alreadyLinked}
                        checked={alreadyLinked || selected}
                        onChange={() => {
                          if (alreadyLinked) return;
                          setPickerSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(n.id)) next.delete(n.id);
                            else next.add(n.id);
                            return next;
                          });
                        }}
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                            {n.title}
                          </span>
                          {alreadyLinked && (
                            <span className="text-[10px] shrink-0" style={{ color: 'var(--pr-success)' }}>
                              Already linked
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                          {folderName || 'Uncategorized'}
                          {n.parentNoteId ? ' · Shared Child Note' : ''}
                          {' · '}
                          {new Date(n.updatedAt).toLocaleDateString()}
                        </div>
                        {n.plainTextExcerpt && (
                          <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                            {n.plainTextExcerpt}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div
              className="px-4 py-3 border-t flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                {pickerSelectedIds.size} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="pr-btn text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pickerSelectedIds.size === 0 || linkingBusy}
                  onClick={async () => {
                    const ids = Array.from(pickerSelectedIds);
                    setPickerOpen(false);
                    await linkNoteIds(ids);
                  }}
                  className="pr-btn pr-btn-primary text-xs disabled:opacity-45"
                >
                  <Check size={13} /> Link Selected ({pickerSelectedIds.size})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
