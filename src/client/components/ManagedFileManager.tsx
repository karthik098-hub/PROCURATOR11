import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Download,
  Eye,
  File as FileIcon,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Info,
  Layers,
  LayoutGrid,
  Link2,
  List,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Square,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { classifyReaderKind } from '../../shared/filePreview';
import { formatShortcutDisplay, getShortcutCombo, isTextEditingElement, matchesShortcut } from '../../shared/shortcuts';
import type {
  ConflictAction,
  FileConflictEntry,
  ManagedFile,
  ManagedFolder,
  OperationProgressItem,
  UniversalFileClipboard,
} from '../../shared/types';
import { ExternalLink, } from 'lucide-react';
import {
  ApiHttpError,
  api,
  downloadPostAuthorizedFile,
  uploadFileChunkedResumable,
  uploadFormWithProgress,
} from '../api';
import {
  canOpenFileExternally,
  classifyFileLoadError,
  downloadProtectedFile,
  fetchStorageCapacity,
  openManagedFileExternally,
} from '../services/authenticatedFiles';
import { AuthenticatedFileViewerModal } from './AuthenticatedFileViewerModal';
import { AuthenticatedImg } from './AuthenticatedMedia';
import { useDragDrop, type DragItemPayload } from '../context/DragDropContext';
import { useProcurator } from '../context/ProcuratorContext';
import { ConflictResolutionModal } from './ConflictResolutionModal';
import { DestinationSelectorModal, type DestinationSelection } from './DestinationSelectorModal';

export interface ManagedFileManagerProps {
  ownerType: string;
  ownerId: string;
  category: string;
  defaultFolderPresets?: string[];
  /** Optional externally synced current folder id (for Explorer Back/Forward/Up history) */
  activeFolderId?: string | null;
  /** Optional externally synced preview file id */
  activePreviewFileId?: string | null;
  /** Called whenever user opens a folder, navigates explorer back/forward, or moves up */
  onFolderChange?: (
    folderId: string | null,
    trail: Array<{ id: string; name: string }>,
    source?: 'navigate' | 'back' | 'forward' | 'fallback'
  ) => void;
  /** Called whenever user opens or closes a file preview */
  onPreviewFileChange?: (file: ManagedFile | null) => void;
}

type EntryItem =
  | { kind: 'folder'; key: string; id: string; name: string; folder: ManagedFolder; sortSize: number; sortDate: string; typeLabel: string }
  | { kind: 'file'; key: string; id: string; name: string; file: ManagedFile; sortSize: number; sortDate: string; typeLabel: string };

interface QueuedUploadItem {
  id: string;
  file: File;
  relativePath: string;
}

interface InternalDragPayload {
  ownerType: string;
  ownerId: string;
  category: string;
  folderIds: string[];
  fileIds: string[];
  labels: string[];
}

interface PendingConflictJob {
  operationLabel: string;
  conflicts: FileConflictEntry[];
  onResolved: (resolutions: Record<string, { action: ConflictAction; newName?: string }>) => void;
  onAbort: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getFileTypeLabel(mimeType: string, name: string): string {
  if (mimeType === 'application/pdf') return 'PDF Document';
  if (mimeType.startsWith('image/')) return 'Image';
  if (mimeType.startsWith('video/')) return 'Video';
  if (mimeType.startsWith('audio/')) return 'Audio';
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toUpperCase() : '';
  if (ext && ext.length <= 6) return `${ext} File`;
  return 'File';
}

function getEntryFromWebkitRead(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
}

async function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  while (true) {
    const batch = await getEntryFromWebkitRead(reader);
    if (!batch || batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

function fileFromFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function walkFileSystemEntry(entry: FileSystemEntry, prefix = ''): Promise<QueuedUploadItem[]> {
  if (entry.isFile) {
    const file = await fileFromFileEntry(entry as FileSystemFileEntry);
    const relativePath = prefix ? `${prefix}/${file.name}` : file.name;
    return [{ id: `${relativePath}-${file.size}-${Math.random().toString(36).slice(2, 7)}`, file, relativePath }];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const results: QueuedUploadItem[] = [];
    for (const child of children) {
      const sub = await walkFileSystemEntry(child, nextPrefix);
      results.push(...sub);
    }
    return results;
  }
  return [];
}

async function extractDroppedUploadItems(dataTransfer: DataTransfer): Promise<QueuedUploadItem[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((it) => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null))
    .filter((ent): ent is FileSystemEntry => Boolean(ent));

  if (entries.length > 0) {
    const out: QueuedUploadItem[] = [];
    for (const ent of entries) {
      const nested = await walkFileSystemEntry(ent, '');
      out.push(...nested);
    }
    return out;
  }

  return Array.from(dataTransfer.files || []).map((file, idx) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return { id: `${rel}-${file.size}-${idx}-${Date.now()}`, file, relativePath: rel };
  });
}

function filesToUploadItems(files: FileList | File[]): QueuedUploadItem[] {
  return Array.from(files).map((file, idx) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    return {
      id: `${rel}-${file.size}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      relativePath: rel,
    };
  });
}

const INTERNAL_DRAG_MIME = 'application/x-procurator-entries';

export const ManagedFileManager: React.FC<ManagedFileManagerProps> = ({
  ownerType,
  ownerId,
  category,
  defaultFolderPresets,
  activeFolderId,
  activePreviewFileId,
  onFolderChange,
  onPreviewFileChange,
}) => {
  const {
    toast,
    dataRevision,
    bumpDataRevision,
    setRecycleBinOpen,
    preferences,
    fileClipboard,
    setFileClipboard,
    upsertOperation,
    confirmDeletion,
    confirmUnsavedChanges,
    confirmCancelOperation,
    pushClipboard,
    lockApp,
  } = useProcurator();
  const {
    activeSession,
    startDragSession,
    endDragSession,
    addToTransferTray,
    removeFromTransferTray,
  } = useDragDrop();

  const [folders, setFolders] = useState<ManagedFolder[]>([]);
  const [files, setFiles] = useState<ManagedFile[]>([]);
  // null = root folder view, '__all__' = flat All Files view, or a folder.id
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(activeFolderId ?? null);
  const [folderHistory, setFolderHistory] = useState<Array<string | null>>([activeFolderId ?? null]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const workspaceScopeKey = `${ownerType}::${ownerId}::${category}`;
  const prevScopeKeyRef = useRef<string>(workspaceScopeKey);
  const lastLoadedScopeRef = useRef<string | null>(null);
  const lastEmittedFolderIdRef = useRef<string | null | undefined>(activeFolderId);
  const [showFolderTree, setShowFolderTree] = useState(true);
  const [search, setSearch] = useState('');
  const [searchScope, setSearchScope] = useState<'recursive' | 'current'>('recursive');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<'name' | 'type' | 'size' | 'date'>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [loading, setLoading] = useState(true);
  const [expandedSidebarFolders, setExpandedSidebarFolders] = useState<Set<string>>(new Set());

  // Selection state
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [anchorIndex, setAnchorIndex] = useState<number | null>(null);

  // Context menu, Add menu & More menu
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry: EntryItem | null } | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  // Create Folder modal / sidebar inline
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Upload queue modal
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [queuedItems, setQueuedItems] = useState<QueuedUploadItem[]>([]);
  const [uploadDestFolderId, setUploadDestFolderId] = useState<string>('');
  const [modalDragActive, setModalDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const directFileInputRef = useRef<HTMLInputElement | null>(null);

  // Direct Drag-and-Drop states (OS external + Internal Drag Move/Copy)
  const [dropHighlightTarget, setDropHighlightTarget] = useState<{
    kind: 'pane' | 'folder' | 'root';
    folderId: string | null;
    label: string;
    isInternal: boolean;
    mode: 'upload' | 'move' | 'copy';
  } | null>(null);
  const internalDragRef = useRef<InternalDragPayload | null>(null);
  const hoverExpandTimerRef = useRef<{ folderId: string; timer: number } | null>(null);
  const preStagedPathsRef = useRef<Array<{ fileId: string; name: string; fullPath: string }>>([]);
  const [stagedNativePath, setStagedNativePath] = useState<string | null>(null);

  // Destination selector modal (Move To / Copy To across modules)
  const [destModalState, setDestModalState] = useState<{
    open: boolean;
    mode: 'move' | 'copy';
    entries: EntryItem[];
  } | null>(null);

  // Conflict resolution modal state
  const [pendingConflictJob, setPendingConflictJob] = useState<PendingConflictJob | null>(null);

  // Preview, Rename, Tagging, Properties
  const [previewFile, setPreviewFile] = useState<ManagedFile | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ kind: 'file' | 'folder'; id: string; name: string } | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [tagModalState, setTagModalState] = useState<{
    fileIds: string[];
    fileCount: number;
    tagsText: string;
    mode: 'add' | 'replace' | 'remove';
  } | null>(null);
  const [propertiesEntry, setPropertiesEntry] = useState<EntryItem | null>(null);

  const explorerRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  const folderMap = useMemo(() => {
    const m = new Map<string, ManagedFolder>();
    for (const f of folders) m.set(f.id, f);
    return m;
  }, [folders]);

  const computeFolderTrail = useCallback(
    (targetId: string | null, allFolders: ManagedFolder[]): Array<{ id: string; name: string }> => {
      if (!targetId || targetId === '__all__') return [];
      const map = new Map(allFolders.map((f) => [f.id, f]));
      const trail: Array<{ id: string; name: string }> = [];
      let curr: string | null = targetId;
      let guard = 0;
      while (curr && guard < 20) {
        const f = map.get(curr);
        if (!f) break;
        trail.unshift({ id: f.id, name: f.name });
        curr = f.parentId;
        guard += 1;
      }
      return trail;
    },
    []
  );

  const loadFiles = useCallback(async () => {
    const scopeKeyAtStart = workspaceScopeKey;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ ownerType, ownerId, category });
      const data = await api.get<{ folders: ManagedFolder[]; files: ManagedFile[] }>(`/api/files?${qs}`);
      if (prevScopeKeyRef.current === scopeKeyAtStart) {
        setFolders(data.folders);
        setFiles(data.files);
        lastLoadedScopeRef.current = scopeKeyAtStart;
      }
      return data;
    } catch {
      toast('Failed to load managed files', 'error');
      return null;
    } finally {
      setLoading(false);
    }
  }, [ownerType, ownerId, category, workspaceScopeKey, toast]);

  useEffect(() => {
    setSelectedKeys(new Set());
    setAnchorIndex(null);
    void loadFiles();
  }, [loadFiles, dataRevision]);

  // Reset Explorer folder history ONLY when the workspace scope changes (ownerType/ownerId/category),
  // NOT on every activeFolderId echo caused by navigating inside the same Explorer.
  useEffect(() => {
    if (prevScopeKeyRef.current !== workspaceScopeKey) {
      prevScopeKeyRef.current = workspaceScopeKey;
      lastLoadedScopeRef.current = null;
      lastEmittedFolderIdRef.current = activeFolderId;
      const initialFolder = activeFolderId ?? null;
      setFolderHistory([initialFolder]);
      setHistoryIndex(0);
      setCurrentFolderId(initialFolder);
      return;
    }
    if (activeFolderId === undefined) return;
    if (activeFolderId === lastEmittedFolderIdRef.current) return;
    // External navigation (global Back/Forward/Up/Breadcrumb)
    lastEmittedFolderIdRef.current = activeFolderId;
    setCurrentFolderId(activeFolderId);
    setSelectedKeys(new Set());
    setAnchorIndex(null);
    setFolderHistory((prev) => {
      const idx = prev.lastIndexOf(activeFolderId);
      if (idx !== -1) {
        setHistoryIndex(idx);
        return prev;
      }
      const next = [...prev, activeFolderId];
      setHistoryIndex(next.length - 1);
      return next;
    });
  }, [workspaceScopeKey, activeFolderId]);

  // Expand ancestors of current folder in sidebar tree
  useEffect(() => {
    if (!currentFolderId || currentFolderId === '__all__') return;
    const trail = computeFolderTrail(currentFolderId, folders);
    if (trail.length > 0) {
      setExpandedSidebarFolders((prev) => {
        const next = new Set(prev);
        for (const t of trail) next.add(t.id);
        return next;
      });
    }
  }, [currentFolderId, folders, computeFolderTrail]);

  // Fallback if current folder vanished (only once files for the CURRENT scope finished loading)
  useEffect(() => {
    if (
      !loading &&
      lastLoadedScopeRef.current === workspaceScopeKey &&
      currentFolderId &&
      currentFolderId !== '__all__' &&
      !folderMap.has(currentFolderId)
    ) {
      setCurrentFolderId(null);
      lastEmittedFolderIdRef.current = null;
      onFolderChange?.(null, [], 'fallback');
    }
  }, [loading, workspaceScopeKey, currentFolderId, folderMap, onFolderChange]);

  // Sync external preview file id (with /meta fallback for deep-linked files)
  useEffect(() => {
    if (activePreviewFileId === undefined) return;
    if (!activePreviewFileId) {
      setPreviewFile(null);
      return;
    }
    const found = files.find((f) => f.id === activePreviewFileId);
    if (found) {
      if (previewFile?.id !== found.id) {
        void openPreview(found, false);
      }
      return;
    }
    if (loading || previewFile?.id === activePreviewFileId) return;
    let cancelled = false;
    void api
      .get<{
        id: string;
        displayName: string;
        mimeType: string;
        sizeBytes: number;
        ownerType: string;
        ownerId: string;
        category: string;
        updatedAt: string;
      }>(`/api/files/${encodeURIComponent(activePreviewFileId)}/meta`)
      .then((meta) => {
        if (cancelled) return;
        const synthetic: ManagedFile = {
          id: meta.id,
          ownerType: meta.ownerType || ownerType,
          ownerId: meta.ownerId || ownerId,
          category: meta.category || category,
          folderId: null,
          displayName: meta.displayName,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          storageKey: '',
          checksum: '',
          favorite: false,
          tags: [],
          createdAt: meta.updatedAt,
          updatedAt: meta.updatedAt,
          deletedAt: null,
        };
        openPreview(synthetic, false);
      })
      .catch(() => {
        // file may not exist or belongs to another vault
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreviewFileId, files, loading]);

  // Close menus on outside mousedown
  useEffect(() => {
    const closeMenus = (e: MouseEvent) => {
      if (contextMenu) setContextMenu(null);
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
      if (sortMenuOpen && sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', closeMenus);
    return () => document.removeEventListener('mousedown', closeMenus);
  }, [contextMenu, moreMenuOpen, addMenuOpen, sortMenuOpen]);

  const applyFolderSelection = useCallback(
    (nextId: string | null, source: 'navigate' | 'back' | 'forward' = 'navigate') => {
      setCurrentFolderId(nextId);
      setSelectedKeys(new Set());
      setAnchorIndex(null);
      setContextMenu(null);
      const emittedId = nextId === '__all__' ? null : nextId;
      lastEmittedFolderIdRef.current = emittedId;
      const trail = nextId && nextId !== '__all__' ? computeFolderTrail(nextId, folders) : [];
      onFolderChange?.(emittedId, trail, source);
    },
    [computeFolderTrail, folders, onFolderChange]
  );

  const navigateToFolder = useCallback(
    (nextId: string | null) => {
      if (nextId !== currentFolderId) {
        setFolderHistory((prev) => [...prev.slice(0, historyIndex + 1), nextId]);
        setHistoryIndex((idx) => idx + 1);
      }
      applyFolderSelection(nextId, 'navigate');
    },
    [applyFolderSelection, currentFolderId, historyIndex]
  );

  const canExplorerBack = historyIndex > 0;
  const canExplorerForward = historyIndex < folderHistory.length - 1;

  const handleExplorerBack = useCallback(() => {
    if (!canExplorerBack) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    applyFolderSelection(folderHistory[nextIdx] ?? null, 'back');
  }, [canExplorerBack, historyIndex, folderHistory, applyFolderSelection]);

  const handleExplorerForward = useCallback(() => {
    if (!canExplorerForward) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    applyFolderSelection(folderHistory[nextIdx] ?? null, 'forward');
  }, [canExplorerForward, historyIndex, folderHistory, applyFolderSelection]);

  const navigateUpFolder = useCallback(() => {
    if (!currentFolderId || currentFolderId === '__all__') return;
    const curr = folderMap.get(currentFolderId);
    navigateToFolder(curr?.parentId ?? null);
  }, [currentFolderId, folderMap, navigateToFolder]);

  const folderTrail = useMemo(
    () => (currentFolderId && currentFolderId !== '__all__' ? computeFolderTrail(currentFolderId, folders) : []),
    [currentFolderId, folders, computeFolderTrail]
  );

  const visibleEntries = useMemo<EntryItem[]>(() => {
    const q = search.trim().toLowerCase();
    const isFlatAll = currentFolderId === '__all__';
    const recursiveSearch = q.length > 0 && (searchScope === 'recursive' || isFlatAll);
    const childFolders = isFlatAll
      ? q
        ? folders.filter((f) => f.name.toLowerCase().includes(q))
        : []
      : folders.filter((f) => {
          const inCurrent = (f.parentId ?? null) === currentFolderId;
          if (!q) return inCurrent;
          if (!recursiveSearch && !inCurrent) return false;
          return f.name.toLowerCase().includes(q);
        });

    const childFiles = files.filter((f) => {
      const inCurrent = isFlatAll || (f.folderId ?? null) === currentFolderId;
      if (q) {
        if (!recursiveSearch && !inCurrent) return false;
        const tagHit = (f.tags || []).some((t) => t.toLowerCase().includes(q));
        return f.displayName.toLowerCase().includes(q) || tagHit;
      }
      return inCurrent;
    });

    const folderItems: EntryItem[] = childFolders.map((folder) => ({
      kind: 'folder',
      key: `folder:${folder.id}`,
      id: folder.id,
      name: folder.name,
      folder,
      sortSize: -1,
      sortDate: folder.updatedAt || folder.createdAt,
      typeLabel: 'Folder',
    }));

    const fileItems: EntryItem[] = childFiles.map((file) => ({
      kind: 'file',
      key: `file:${file.id}`,
      id: file.id,
      name: file.displayName,
      file,
      sortSize: file.sizeBytes,
      sortDate: file.updatedAt || file.createdAt,
      typeLabel: getFileTypeLabel(file.mimeType, file.displayName),
    }));

    const cmp = (a: EntryItem, b: EntryItem) => {
      let d = 0;
      if (sortBy === 'name') d = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      else if (sortBy === 'type') d = a.typeLabel.localeCompare(b.typeLabel);
      else if (sortBy === 'size') d = a.sortSize - b.sortSize;
      else d = a.sortDate.localeCompare(b.sortDate);
      return sortAsc ? d : -d;
    };

    folderItems.sort(cmp);
    fileItems.sort(cmp);
    return [...folderItems, ...fileItems];
  }, [folders, files, currentFolderId, search, sortBy, sortAsc]);

  const selectedEntries = useMemo(
    () => visibleEntries.filter((e) => selectedKeys.has(e.key)),
    [visibleEntries, selectedKeys]
  );

  // Count subtree items AND exact byte total for selection summary & deletion preview
  const countSubtreeItems = useCallback(
    (rootFolderIds: string[]) => {
      const seenFolders = new Set<string>(rootFolderIds);
      const queue = [...rootFolderIds];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        for (const f of folders) {
          if (f.parentId === curr && !seenFolders.has(f.id)) {
            seenFolders.add(f.id);
            queue.push(f.id);
          }
        }
      }
      const containedFiles = files.filter((f) => f.folderId && seenFolders.has(f.folderId));
      const totalBytes = containedFiles.reduce((acc, f) => acc + Number(f.sizeBytes || 0), 0);
      return {
        folderCount: seenFolders.size,
        descendantFolderCount: Math.max(0, seenFolders.size - rootFolderIds.length),
        fileCount: containedFiles.length,
        totalBytes,
        associatedFolderNames: Array.from(seenFolders)
          .map((id) => folderMap.get(id)?.name)
          .filter((n): n is string => Boolean(n)),
      };
    },
    [folders, files, folderMap]
  );

  const selectedSummaryStats = useMemo(() => {
    const selFolderIds = selectedEntries.filter((e) => e.kind === 'folder').map((e) => e.id);
    const selFiles = selectedEntries.filter((e) => e.kind === 'file');
    const sub = selFolderIds.length > 0 ? countSubtreeItems(selFolderIds) : { totalBytes: 0, fileCount: 0, folderCount: 0 };
    const directFileBytes = selFiles.reduce((acc, e) => acc + (e.kind === 'file' ? e.file.sizeBytes : 0), 0);
    return {
      count: selectedEntries.length,
      totalBytes: directFileBytes + sub.totalBytes,
      folderCount: selFolderIds.length,
      fileCount: selFiles.length,
    };
  }, [selectedEntries, countSubtreeItems]);

  const desktopBridge = (
    window as unknown as {
      procuratorDesktop?: {
        isDesktop?: boolean;
        startNativeFileDrag?: (stagedFilePath: string) => Promise<boolean>;
      };
    }
  ).procuratorDesktop;
  const isElectronDesktop = Boolean(desktopBridge?.isDesktop && typeof desktopBridge?.startNativeFileDrag === 'function');

  // Pre-stage selected files/folders for synchronous Electron OS native drag-out
  useEffect(() => {
    if (!isElectronDesktop) return;
    if (selectedEntries.length === 0) {
      preStagedPathsRef.current = [];
      setStagedNativePath(null);
      return;
    }
    const fileIds = selectedEntries.filter((e) => e.kind === 'file').map((e) => e.id);
    const folderIds = selectedEntries.filter((e) => e.kind === 'folder').map((e) => e.id);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .post<{ stagedFiles: Array<{ fileId: string; name: string; fullPath: string }> }>('/api/files/stage-export', {
          fileIds,
          folderIds,
        })
        .then((res) => {
          if (cancelled) return;
          const staged = Array.isArray(res?.stagedFiles) ? res.stagedFiles : [];
          preStagedPathsRef.current = staged;
          setStagedNativePath(staged[0]?.fullPath || null);
        })
        .catch(() => {
          if (!cancelled) {
            preStagedPathsRef.current = [];
            setStagedNativePath(null);
          }
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isElectronDesktop, selectedEntries]);

  const isDescendantOrSelfLocal = useCallback(
    (draggedFolderIds: string[], targetFolderId: string | null): boolean => {
      if (!targetFolderId) return false;
      const draggedSet = new Set(draggedFolderIds);
      let curr: string | null = targetFolderId;
      let guard = 0;
      while (curr && guard < 40) {
        if (draggedSet.has(curr)) return true;
        curr = folderMap.get(curr)?.parentId ?? null;
        guard += 1;
      }
      return false;
    },
    [folderMap]
  );

  const explorerScrollRef = useRef<HTMLDivElement | null>(null);
  const savedExplorerScrollTopRef = useRef<number>(0);

  const openPreview = (f: ManagedFile, notifyHost = true) => {
    if (explorerScrollRef.current) {
      savedExplorerScrollTopRef.current = explorerScrollRef.current.scrollTop;
    }
    setPreviewFile(f);
    if (notifyHost) onPreviewFileChange?.(f);
  };

  const closePreview = () => {
    setPreviewFile(null);
    onPreviewFileChange?.(null);
    const restoreTop = savedExplorerScrollTopRef.current;
    requestAnimationFrame(() => {
      if (explorerScrollRef.current) {
        explorerScrollRef.current.scrollTop = restoreTop;
      }
    });
  };

  const handleEntryClick = (entry: EntryItem, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setContextMenu(null);
    const isCoarseTouch =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    if (e.shiftKey && anchorIndex !== null) {
      const start = Math.min(anchorIndex, idx);
      const end = Math.max(anchorIndex, idx);
      const next = new Set(e.ctrlKey || e.metaKey ? selectedKeys : []);
      for (let i = start; i <= end; i += 1) {
        if (visibleEntries[i]) next.add(visibleEntries[i].key);
      }
      setSelectedKeys(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedKeys);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      setSelectedKeys(next);
      setAnchorIndex(idx);
    } else if (isCoarseTouch && selectedKeys.size === 0) {
      // Single tap opens directly on touch screens when not in multi-select mode
      setSelectedKeys(new Set([entry.key]));
      setAnchorIndex(idx);
      handleEntryDoubleClick(entry);
    } else {
      setSelectedKeys(new Set([entry.key]));
      setAnchorIndex(idx);
    }
  };

  const toggleCheckboxSelection = (entry: EntryItem, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = new Set(selectedKeys);
    if (next.has(entry.key)) next.delete(entry.key);
    else next.add(entry.key);
    setSelectedKeys(next);
    setAnchorIndex(idx);
  };

  const handleEntryDoubleClick = (entry: EntryItem) => {
    if (entry.kind === 'folder') {
      navigateToFolder(entry.id);
    } else {
      void openPreview(entry.file);
    }
  };

  const handleEntryContextMenu = (entry: EntryItem, idx: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedKeys.has(entry.key)) {
      setSelectedKeys(new Set([entry.key]));
      setAnchorIndex(idx);
    }
    const clampedX = Math.min(e.clientX, window.innerWidth - 240);
    const clampedY = Math.min(e.clientY, window.innerHeight - 380);
    setContextMenu({ x: Math.max(8, clampedX), y: Math.max(8, clampedY), entry });
  };

  const handleBackgroundContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const clampedX = Math.min(e.clientX, window.innerWidth - 240);
    const clampedY = Math.min(e.clientY, window.innerHeight - 240);
    setContextMenu({ x: Math.max(8, clampedX), y: Math.max(8, clampedY), entry: null });
  };

  // --- Conflict-Aware Upload Queue Runner with Live Progress Tray + Retry + Cancel Confirm ---
  const uploadItemsWithTracking = useCallback(
    async (items: QueuedUploadItem[], targetFolderId: string | null) => {
      if (items.length === 0) return;
      const opId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const totalBytes = items.reduce((acc, it) => acc + it.file.size, 0);
      const startedAt = Date.now();
      const targetName = targetFolderId ? folderMap.get(targetFolderId)?.name || 'Folder' : `${category} Root`;
      let cancelled = false;
      let paused = false;
      let activeAbort: (() => void) | null = null;
      const CHUNK_SIZE = 25;

      const makeOp = (patch: Partial<OperationProgressItem>): OperationProgressItem => ({
        id: opId,
        kind: 'upload',
        title: `Uploading ${items.length} file${items.length === 1 ? '' : 's'}`,
        subtitle: `Destination: ${targetName}`,
        status: 'running',
        completedItems: 0,
        totalItems: items.length,
        loadedBytes: 0,
        totalBytes,
        startedAt,
        cancellable: true,
        pausable: true,
        onPause: () => {
          paused = true;
          upsertOperation(makeOp({ ...patch, status: 'paused' }));
        },
        onResume: () => {
          paused = false;
        },
        onCancel: async () => {
          const decision = await confirmCancelOperation({
            title: 'Cancel File Upload?',
            message: `Uploading ${items.length} file${items.length === 1 ? '' : 's'} into "${targetName}".`,
            impact: 'Stopping now leaves previously uploaded batches in the folder and aborts remaining queued files.',
            continueLabel: 'Continue Upload',
            cancelLabel: 'Stop Upload',
          });
          if (decision === 'cancel_op') {
            cancelled = true;
            paused = false;
            activeAbort?.();
            upsertOperation(makeOp({ ...patch, status: 'cancelled', cancellable: false, pausable: false }));
          }
        },
        ...patch,
      });

      const LARGE_FILE_CHUNK_THRESHOLD = 8 * 1024 * 1024; // Stream files >= 8 MB in resumable 4 MB chunks
      let freeBytesHint = '';
      try {
        const cap = await fetchStorageCapacity();
        if (cap.freeBytes > 0) {
          const freeGb = (cap.freeBytes / (1024 * 1024 * 1024)).toFixed(1);
          freeBytesHint = ` · ${freeGb} GB free`;
          if (cap.freeBytes < totalBytes + 32 * 1024 * 1024) {
            toast('Not enough available storage to save the selected files.', 'error');
            return;
          }
        }
      } catch {
        // continue; server also validates storage capacity authoritatively
      }

      const runFromIndex = async (startIdx: number, priorLoadedBytes: number) => {
        let completed = startIdx;
        let uploadedBytesBeforeBatch = priorLoadedBytes;

        let i = startIdx;
        while (i < items.length) {
          while (paused && !cancelled) {
            await new Promise((r) => setTimeout(r, 200));
          }
          if (cancelled) return;

          // Large files (>= 8 MB) stream strictly one at a time in 4 MB resumable chunks
          if (items[i].file.size >= LARGE_FILE_CHUNK_THRESHOLD) {
            const largeItem = items[i];
            try {
              upsertOperation(
                makeOp({
                  status: 'running',
                  completedItems: completed,
                  loadedBytes: uploadedBytesBeforeBatch,
                  currentItemName: `${largeItem.file.name}${freeBytesHint}`,
                })
              );
              const handle = uploadFileChunkedResumable<ManagedFile>({
                file: largeItem.file,
                ownerType,
                ownerId,
                category,
                folderId: targetFolderId,
                relativePath: largeItem.relativePath,
                conflictPolicy: 'keep_both',
                onProgress: (p) => {
                  const speedMb = p.bytesPerSecond > 0 ? ` · ${(p.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s` : '';
                  const phaseNote = p.phase === 'finalizing' ? ' · Verifying checksum...' : '';
                  upsertOperation(
                    makeOp({
                      status: paused ? 'paused' : 'running',
                      completedItems: completed,
                      loadedBytes: uploadedBytesBeforeBatch + p.loadedBytes,
                      currentItemName: `${largeItem.file.name}${speedMb}${phaseNote}${freeBytesHint}`,
                    })
                  );
                },
              });
              activeAbort = handle.abort;
              await handle.promise;
              activeAbort = null;
              completed += 1;
              uploadedBytesBeforeBatch += largeItem.file.size;
              upsertOperation(
                makeOp({
                  status: completed >= items.length ? 'completed' : 'running',
                  completedItems: completed,
                  loadedBytes: uploadedBytesBeforeBatch,
                  cancellable: completed < items.length,
                  pausable: completed < items.length,
                })
              );
              i += 1;
              continue;
            } catch (err) {
              activeAbort = null;
              if (err instanceof ApiHttpError && err.code === 'ABORTED') {
                upsertOperation(makeOp({ status: 'cancelled', completedItems: completed, cancellable: false, pausable: false }));
                return;
              }
              const errMsg = err instanceof Error ? err.message : String(err);
              upsertOperation(
                makeOp({
                  status: 'failed',
                  completedItems: completed,
                  loadedBytes: uploadedBytesBeforeBatch,
                  errorMessage: errMsg,
                  cancellable: false,
                  pausable: false,
                  onRetry: () => {
                    void runFromIndex(i, uploadedBytesBeforeBatch);
                  },
                })
              );
              toast(`Upload failed: ${errMsg}`, 'error');
              return;
            }
          }

          // Small files (< 8 MB): batch up to CHUNK_SIZE contiguous small files
          const chunk: typeof items = [];
          while (
            i + chunk.length < items.length &&
            chunk.length < CHUNK_SIZE &&
            items[i + chunk.length].file.size < LARGE_FILE_CHUNK_THRESHOLD
          ) {
            chunk.push(items[i + chunk.length]);
          }
          const chunkBytes = chunk.reduce((acc, it) => acc + it.file.size, 0);

          const performChunkUpload = async (
            policy: ConflictAction | 'ask',
            resolutions?: Record<string, { action: ConflictAction; newName?: string }>
          ): Promise<boolean> => {
            const fd = new FormData();
            fd.append('ownerType', ownerType);
            fd.append('ownerId', ownerId);
            fd.append('category', category);
            if (targetFolderId) fd.append('folderId', targetFolderId);
            fd.append('relativePaths', JSON.stringify(chunk.map((c) => c.relativePath)));
            fd.append('conflictPolicy', policy);
            if (resolutions) fd.append('resolutions', JSON.stringify(resolutions));
            for (const c of chunk) fd.append('files', c.file);

            const handle = uploadFormWithProgress<ManagedFile[]>('/api/files/upload', fd, (loaded, total) => {
              const clamped = Math.min(chunkBytes, Math.round((loaded / Math.max(1, total)) * chunkBytes));
              upsertOperation(
                makeOp({
                  status: paused ? 'paused' : 'running',
                  completedItems: completed,
                  loadedBytes: uploadedBytesBeforeBatch + clamped,
                  currentItemName: `${chunk[0]?.file.name || ''}${freeBytesHint}`,
                })
              );
            });
            activeAbort = handle.abort;

            try {
              await handle.promise;
              activeAbort = null;
              return true;
            } catch (err) {
              activeAbort = null;
              if (err instanceof ApiHttpError && err.status === 409 && err.code === 'NAME_CONFLICT') {
                const conflicts = Array.isArray(err.payload?.conflicts)
                  ? (err.payload.conflicts as FileConflictEntry[])
                  : [];
                if (conflicts.length > 0) {
                  const decision = await new Promise<Record<string, { action: ConflictAction; newName?: string }> | null>(
                    (resolve) => {
                      setPendingConflictJob({
                        operationLabel: 'Upload',
                        conflicts,
                        onResolved: (resMap) => {
                          setPendingConflictJob(null);
                          resolve(resMap);
                        },
                        onAbort: () => {
                          setPendingConflictJob(null);
                          resolve(null);
                        },
                      });
                    }
                  );
                  if (!decision) {
                    cancelled = true;
                    upsertOperation(makeOp({ status: 'cancelled', completedItems: completed, cancellable: false, pausable: false }));
                    return false;
                  }
                  return await performChunkUpload('keep_both', decision);
                }
              }
              throw err;
            }
          };

          try {
            upsertOperation(
              makeOp({
                status: 'running',
                completedItems: completed,
                loadedBytes: uploadedBytesBeforeBatch,
                currentItemName: `${chunk[0]?.file.name || ''}${freeBytesHint}`,
              })
            );
            const ok = await performChunkUpload('ask');
            if (!ok) return;
            completed += chunk.length;
            uploadedBytesBeforeBatch += chunkBytes;
            upsertOperation(
              makeOp({
                status: completed >= items.length ? 'completed' : 'running',
                completedItems: completed,
                loadedBytes: uploadedBytesBeforeBatch,
                cancellable: completed < items.length,
                pausable: completed < items.length,
              })
            );
            i += chunk.length;
          } catch (err) {
            if (err instanceof ApiHttpError && err.code === 'ABORTED') {
              upsertOperation(makeOp({ status: 'cancelled', completedItems: completed, cancellable: false, pausable: false }));
              return;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            upsertOperation(
              makeOp({
                status: 'failed',
                completedItems: completed,
                loadedBytes: uploadedBytesBeforeBatch,
                errorMessage: errMsg,
                cancellable: false,
                pausable: false,
                onRetry: () => {
                  void runFromIndex(i, uploadedBytesBeforeBatch);
                },
              })
            );
            toast(`Upload failed: ${errMsg}`, 'error');
            return;
          }
        }

        await loadFiles();
        bumpDataRevision();
        toast(`Uploaded ${items.length} file${items.length === 1 ? '' : 's'} into ${targetName}`, 'success');
      };

      await runFromIndex(0, 0);
    },
    [ownerType, ownerId, category, folderMap, upsertOperation, confirmCancelOperation, loadFiles, bumpDataRevision, toast]
  );

  // --- Move & Copy Executors with Interactive Conflict Resolution & Progress ---
  const executeBulkMove = useCallback(
    async (
      params: {
        folderIds: string[];
        fileIds: string[];
        targetOwnerType: string;
        targetOwnerId: string;
        targetCategory: string;
        targetFolderId: string | null;
        destLabel: string;
      },
      conflictPolicy: ConflictAction | 'ask' = 'ask',
      resolutions?: Record<string, { action: ConflictAction; newName?: string }>
    ): Promise<boolean> => {
      try {
        const res = await api.post<{
          movedCount: number;
          skippedCount: number;
          renamedCount: number;
          replacedCount: number;
          mergedCount: number;
          historyId?: string;
        }>('/api/files/bulk-move', {
          folderIds: params.folderIds,
          fileIds: params.fileIds,
          targetFolderId: params.targetFolderId,
          targetOwnerType: params.targetOwnerType,
          targetOwnerId: params.targetOwnerId,
          targetCategory: params.targetCategory,
          conflictPolicy,
          resolutions,
        });

        await loadFiles();
        bumpDataRevision();
        if (currentFolderId && params.folderIds.includes(currentFolderId) && params.targetFolderId !== currentFolderId) {
          navigateToFolder(null);
        }
        setSelectedKeys(new Set());
        toast(
          res.movedCount > 0
            ? `Moved ${res.movedCount} item${res.movedCount === 1 ? '' : 's'} to ${params.destLabel}`
            : `Move skipped (${res.skippedCount} skipped)`,
          'success',
          res.historyId ? { historyId: res.historyId } : undefined
        );
        return true;
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 409 && err.code === 'NAME_CONFLICT') {
          const conflicts = Array.isArray(err.payload?.conflicts) ? (err.payload.conflicts as FileConflictEntry[]) : [];
          if (conflicts.length > 0) {
            return await new Promise<boolean>((resolve) => {
              setPendingConflictJob({
                operationLabel: 'Move',
                conflicts,
                onResolved: async (resMap) => {
                  setPendingConflictJob(null);
                  const ok = await executeBulkMove(params, 'keep_both', resMap);
                  resolve(ok);
                },
                onAbort: () => {
                  setPendingConflictJob(null);
                  resolve(false);
                },
              });
            });
          }
        }
        toast(err instanceof Error ? err.message : String(err), 'error');
        return false;
      }
    },
    [loadFiles, bumpDataRevision, currentFolderId, navigateToFolder, toast]
  );

  const executeBulkCopy = useCallback(
    async (
      params: {
        folderIds: string[];
        fileIds: string[];
        targetOwnerType: string;
        targetOwnerId: string;
        targetCategory: string;
        targetFolderId: string | null;
        destLabel: string;
      },
      conflictPolicy: ConflictAction | 'ask' = 'ask',
      resolutions?: Record<string, { action: ConflictAction; newName?: string }>
    ): Promise<boolean> => {
      try {
        const res = await api.post<{
          copiedCount: number;
          skippedCount: number;
          historyId?: string;
        }>('/api/files/bulk-copy', {
          folderIds: params.folderIds,
          fileIds: params.fileIds,
          targetFolderId: params.targetFolderId,
          targetOwnerType: params.targetOwnerType,
          targetOwnerId: params.targetOwnerId,
          targetCategory: params.targetCategory,
          conflictPolicy,
          resolutions,
        });
        await loadFiles();
        bumpDataRevision();
        toast(
          `Copied ${res.copiedCount} item${res.copiedCount === 1 ? '' : 's'} to ${params.destLabel}`,
          'success',
          res.historyId ? { historyId: res.historyId } : undefined
        );
        return true;
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 409 && err.code === 'NAME_CONFLICT') {
          const conflicts = Array.isArray(err.payload?.conflicts) ? (err.payload.conflicts as FileConflictEntry[]) : [];
          if (conflicts.length > 0) {
            return await new Promise<boolean>((resolve) => {
              setPendingConflictJob({
                operationLabel: 'Copy',
                conflicts,
                onResolved: async (resMap) => {
                  setPendingConflictJob(null);
                  const ok = await executeBulkCopy(params, 'keep_both', resMap);
                  resolve(ok);
                },
                onAbort: () => {
                  setPendingConflictJob(null);
                  resolve(false);
                },
              });
            });
          }
        }
        toast(err instanceof Error ? err.message : String(err), 'error');
        return false;
      }
    },
    [loadFiles, bumpDataRevision, toast]
  );

  // --- CRUD Actions ---
  const closeNewFolderPrompt = async () => {
    if (newFolderName.trim()) {
      const choice = await confirmUnsavedChanges({
        title: 'Discard New Folder Name?',
        message: `You typed "${newFolderName.trim()}" without creating the folder.`,
        saveLabel: 'Create Folder',
        discardLabel: 'Discard',
        continueLabel: 'Keep Typing',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const parentId = currentFolderId && currentFolderId !== '__all__' ? currentFolderId : null;
        await api.post('/api/files/folders', { ownerType, ownerId, category, parentId, name: newFolderName.trim() });
        setNewFolderName('');
        setNewFolderOpen(false);
        await loadFiles();
        toast('Folder created', 'success');
        return;
      }
    }
    setNewFolderName('');
    setNewFolderOpen(false);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const parentId = currentFolderId && currentFolderId !== '__all__' ? currentFolderId : null;
      await api.post('/api/files/folders', {
        ownerType,
        ownerId,
        category,
        parentId,
        name: newFolderName.trim(),
      });
      setNewFolderName('');
      setNewFolderOpen(false);
      await loadFiles();
      toast('Folder created', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCreatePresetFolders = async () => {
    if (!defaultFolderPresets || defaultFolderPresets.length === 0) return;
    const existing = new Set(folders.filter((f) => !f.parentId).map((f) => f.name.toLowerCase()));
    for (const name of defaultFolderPresets) {
      if (!existing.has(name.toLowerCase())) {
        await api.post('/api/files/folders', { ownerType, ownerId, category, parentId: null, name });
      }
    }
    await loadFiles();
    toast('Standard unit folders created', 'success');
  };

  const handleUploadQueueModalClose = async () => {
    if (queuedItems.length > 0) {
      const choice = await confirmUnsavedChanges({
        title: 'Discard Staged Upload Queue?',
        message: `You have ${queuedItems.length} file${queuedItems.length === 1 ? '' : 's'} queued for upload.`,
        saveLabel: 'Start Upload Now',
        discardLabel: 'Discard Queue',
        continueLabel: 'Continue Staging',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const toUpload = [...queuedItems];
        const dest = uploadDestFolderId || null;
        setQueuedItems([]);
        setUploadModalOpen(false);
        void uploadItemsWithTracking(toUpload, dest);
        return;
      }
    }
    setQueuedItems([]);
    setUploadModalOpen(false);
  };

  const handleUploadModalSubmit = () => {
    if (queuedItems.length === 0) return;
    const toUpload = [...queuedItems];
    const dest = uploadDestFolderId || null;
    setQueuedItems([]);
    setUploadModalOpen(false);
    void uploadItemsWithTracking(toUpload, dest);
  };

  const startRenameForSelection = useCallback(
    (override?: EntryItem) => {
      const target = override || (selectedEntries.length === 1 ? selectedEntries[0] : null);
      if (!target) return;
      setRenameTarget({ kind: target.kind, id: target.id, name: target.name });
      setRenameVal(target.name);
      setContextMenu(null);
      setMoreMenuOpen(false);
    },
    [selectedEntries]
  );

  const closeRenameModal = async () => {
    if (renameTarget && renameVal.trim() && renameVal.trim() !== renameTarget.name) {
      const choice = await confirmUnsavedChanges({
        title: 'Save Renamed Name?',
        message: `Rename "${renameTarget.name}" to "${renameVal.trim()}"?`,
        saveLabel: 'Save Name',
        discardLabel: 'Discard Rename',
        continueLabel: 'Continue Editing',
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        await performRenameSave();
        return;
      }
    }
    setRenameTarget(null);
  };

  const performRenameSave = async () => {
    if (!renameTarget || !renameVal.trim()) return;
    try {
      if (renameTarget.kind === 'folder') {
        const res = await api.put<{ historyId?: string }>(`/api/files/folders/${renameTarget.id}`, { name: renameVal.trim() });
        toast('Folder renamed', 'success', res.historyId ? { historyId: res.historyId } : undefined);
      } else {
        const res = await api.put<{ historyId?: string }>(`/api/files/${renameTarget.id}`, { displayName: renameVal.trim() });
        toast('File renamed', 'success', res.historyId ? { historyId: res.historyId } : undefined);
      }
      setRenameTarget(null);
      await loadFiles();
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRenameSave = (e: React.FormEvent) => {
    e.preventDefault();
    void performRenameSave();
  };

  // --- Universal Clipboard Cut / Copy / Paste ---
  const handleCut = useCallback(
    (entries?: EntryItem[]) => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      const clip: UniversalFileClipboard = {
        mode: 'cut',
        sourceOwnerType: ownerType,
        sourceOwnerId: ownerId,
        sourceCategory: category,
        sourceLabel: currentFolderId && currentFolderId !== '__all__' ? folderMap.get(currentFolderId)?.name || category : category,
        folderIds: list.filter((e) => e.kind === 'folder').map((e) => e.id),
        fileIds: list.filter((e) => e.kind === 'file').map((e) => e.id),
        itemNames: list.map((e) => e.name),
        copiedAt: new Date().toISOString(),
      };
      setFileClipboard(clip);
      setContextMenu(null);
      toast(`Cut ${list.length} item${list.length > 1 ? 's' : ''} — navigate to any destination and Paste`, 'info');
    },
    [selectedEntries, ownerType, ownerId, category, currentFolderId, folderMap, setFileClipboard, toast]
  );

  const handleCopy = useCallback(
    (entries?: EntryItem[]) => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      const clip: UniversalFileClipboard = {
        mode: 'copy',
        sourceOwnerType: ownerType,
        sourceOwnerId: ownerId,
        sourceCategory: category,
        sourceLabel: currentFolderId && currentFolderId !== '__all__' ? folderMap.get(currentFolderId)?.name || category : category,
        folderIds: list.filter((e) => e.kind === 'folder').map((e) => e.id),
        fileIds: list.filter((e) => e.kind === 'file').map((e) => e.id),
        itemNames: list.map((e) => e.name),
        copiedAt: new Date().toISOString(),
      };
      setFileClipboard(clip);
      setContextMenu(null);
      toast(`Copied ${list.length} item${list.length > 1 ? 's' : ''} — Paste in any folder across modules`, 'info');
    },
    [selectedEntries, ownerType, ownerId, category, currentFolderId, folderMap, setFileClipboard, toast]
  );

  const handlePaste = useCallback(async () => {
    if (!fileClipboard) return;
    const targetFolderId = currentFolderId && currentFolderId !== '__all__' ? currentFolderId : null;
    const destLabel = targetFolderId ? folderMap.get(targetFolderId)?.name || category : `${category} Root`;
    setContextMenu(null);

    if (fileClipboard.mode === 'cut') {
      const ok = await executeBulkMove({
        folderIds: fileClipboard.folderIds,
        fileIds: fileClipboard.fileIds,
        targetOwnerType: ownerType,
        targetOwnerId: ownerId,
        targetCategory: category,
        targetFolderId,
        destLabel,
      });
      if (ok) setFileClipboard(null);
    } else {
      await executeBulkCopy({
        folderIds: fileClipboard.folderIds,
        fileIds: fileClipboard.fileIds,
        targetOwnerType: ownerType,
        targetOwnerId: ownerId,
        targetCategory: category,
        targetFolderId,
        destLabel,
      });
    }
  }, [fileClipboard, currentFolderId, folderMap, category, ownerType, ownerId, executeBulkMove, executeBulkCopy, setFileClipboard]);

  // --- Download Single File OR ZIP Archive ---
  const handleDownloadEntries = useCallback(
    async (entries?: EntryItem[]) => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      setContextMenu(null);
      setMoreMenuOpen(false);

      if (list.length === 1 && list[0].kind === 'file') {
        try {
          const saved = await downloadProtectedFile(list[0].id, list[0].name);
          if (saved.saved) {
            toast(`Saved copy of "${list[0].name}"`, 'success');
          }
        } catch (err) {
          toast(classifyFileLoadError(err).message, 'error');
        }
        return;
      }

      const folderIds = list.filter((e) => e.kind === 'folder').map((e) => e.id);
      const fileIds = list.filter((e) => e.kind === 'file').map((e) => e.id);
      const opId = `zip-${Date.now()}`;
      const archiveName = list.length === 1 ? list[0].name : `${category}-Files`;
      upsertOperation({
        id: opId,
        kind: 'download',
        title: `Preparing ZIP (${list.length} items)`,
        subtitle: `${archiveName}.zip`,
        status: 'running',
        completedItems: 0,
        totalItems: list.length,
        loadedBytes: 0,
        totalBytes: selectedSummaryStats.totalBytes || 1,
        startedAt: Date.now(),
        cancellable: false,
      });
      try {
        await downloadPostAuthorizedFile('/api/files/bulk-download', { fileIds, folderIds, archiveName }, `${archiveName}.zip`);
        upsertOperation({
          id: opId,
          kind: 'download',
          title: `ZIP Downloaded (${archiveName}.zip)`,
          status: 'completed',
          completedItems: list.length,
          totalItems: list.length,
          loadedBytes: selectedSummaryStats.totalBytes || 1,
          totalBytes: selectedSummaryStats.totalBytes || 1,
          startedAt: Date.now(),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        upsertOperation({
          id: opId,
          kind: 'download',
          title: `ZIP Download Failed`,
          status: 'failed',
          completedItems: 0,
          totalItems: list.length,
          loadedBytes: 0,
          totalBytes: 1,
          startedAt: Date.now(),
          errorMessage: msg,
        });
        toast(msg, 'error');
      }
    },
    [selectedEntries, category, selectedSummaryStats.totalBytes, upsertOperation, toast]
  );

  // --- Favorites & Bulk Tagging ---
  const handleToggleFavorite = useCallback(
    async (entries?: EntryItem[]) => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      setContextMenu(null);
      try {
        for (const ent of list) {
          const currFav = ent.kind === 'folder' ? Boolean(ent.folder.favorite) : Boolean(ent.file.favorite);
          if (ent.kind === 'folder') {
            await api.post(`/api/files/folders/${ent.id}/favorite`, { favorite: !currFav });
          } else {
            await api.post(`/api/files/${ent.id}/favorite`, { favorite: !currFav });
          }
        }
        await loadFiles();
        toast(list.length === 1 ? 'Updated favorite status' : `Toggled favorite on ${list.length} items`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [selectedEntries, loadFiles, toast]
  );

  const openTagModal = useCallback(
    (entries?: EntryItem[]) => {
      const list = (entries && entries.length > 0 ? entries : selectedEntries).filter((e) => e.kind === 'file');
      if (list.length === 0) {
        toast('Select one or more files to manage tags', 'info');
        return;
      }
      setContextMenu(null);
      setMoreMenuOpen(false);
      setTagModalState({
        fileIds: list.map((e) => e.id),
        fileCount: list.length,
        tagsText: list.length === 1 && list[0].kind === 'file' ? (list[0].file.tags || []).join(', ') : '',
        mode: list.length === 1 ? 'replace' : 'add',
      });
    },
    [selectedEntries, toast]
  );

  const handleBulkTagSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagModalState) return;
    const tags = tagModalState.tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await api.post('/api/files/bulk-tag', {
        fileIds: tagModalState.fileIds,
        tags,
        mode: tagModalState.mode,
      });
      setTagModalState(null);
      await loadFiles();
      toast('Updated file tags', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // --- Rich Universal Deletion Confirmation (Soft Bin + 2-Step Permanent) ---
  const requestDeletionFlow = useCallback(
    async (entries: EntryItem[] | undefined, mode: 'soft' | 'permanent') => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      setContextMenu(null);
      setMoreMenuOpen(false);

      const folderIds = list.filter((e) => e.kind === 'folder').map((e) => e.id);
      const fileIds = list.filter((e) => e.kind === 'file').map((e) => e.id);
      const sub = countSubtreeItems(folderIds);
      const totalFilesCount = fileIds.length + sub.fileCount;

      const decision = await confirmDeletion({
        title: mode === 'permanent' ? 'Permanently Delete Selected Items?' : `Delete ${list.length} ${list.length === 1 ? 'Item' : 'Items'}?`,
        items: list.map((e) => ({
          name: e.name,
          kind: e.kind === 'folder' ? 'Folder (with contents)' : e.typeLabel,
          sizeBytes: e.kind === 'file' ? e.file.sizeBytes : null,
        })),
        folderCount: sub.folderCount,
        associatedFolders: sub.associatedFolderNames,
        consequences: [
          sub.folderCount > 0
            ? `Includes ${sub.folderCount} folder${sub.folderCount === 1 ? '' : 's'} containing ${sub.fileCount} nested file${sub.fileCount === 1 ? '' : 's'} (${formatBytes(sub.totalBytes)}).`
            : `${totalFilesCount} file${totalFilesCount === 1 ? '' : 's'} affected.`,
          'Affects only Procurator managed local copies; original files outside Procurator are untouched.',
        ],
        reversibleNote:
          'Move to Recycle Bin is fully reversible via Undo or Central Recycle Bin. Permanent deletion cannot be undone.',
        allowSoftDelete: true,
        allowPermanentDelete: true,
        requireStrongConfirmForPermanent: true,
        defaultMode: mode,
      });

      if (decision === 'cancel') return;

      const opId = `del-${Date.now()}`;
      try {
        if (decision === 'permanent') {
          await api.post('/api/files/bulk-delete', { folderIds, fileIds, permanent: true });
          if (currentFolderId && folderIds.includes(currentFolderId)) navigateToFolder(null);
          if (previewFile && fileIds.includes(previewFile.id)) closePreview();
          setSelectedKeys(new Set());
          await loadFiles();
          bumpDataRevision();
          toast(`Permanently deleted ${list.length} item${list.length === 1 ? '' : 's'}`, 'warning');
        } else {
          upsertOperation({
            id: opId,
            kind: 'delete',
            title: `Moving ${list.length} item${list.length === 1 ? '' : 's'} to Recycle Bin`,
            status: 'running',
            completedItems: 0,
            totalItems: list.length,
            loadedBytes: 0,
            totalBytes: Math.max(1, selectedSummaryStats.totalBytes),
            startedAt: Date.now(),
          });
          const res = await api.post<{
            batchId: string;
            historyId?: string;
            summary: string;
          }>('/api/files/bulk-delete', { folderIds, fileIds, permanent: false });
          upsertOperation({
            id: opId,
            kind: 'delete',
            title: res.summary || 'Moved to Recycle Bin',
            status: 'completed',
            completedItems: list.length,
            totalItems: list.length,
            loadedBytes: Math.max(1, selectedSummaryStats.totalBytes),
            totalBytes: Math.max(1, selectedSummaryStats.totalBytes),
            startedAt: Date.now(),
          });
          if (currentFolderId && folderIds.includes(currentFolderId)) navigateToFolder(null);
          if (previewFile && fileIds.includes(previewFile.id)) closePreview();
          setSelectedKeys(new Set());
          await loadFiles();
          bumpDataRevision();
          toast(res.summary || 'Moved to Recycle Bin', 'info', {
            historyId: res.historyId,
            batchId: res.batchId,
          });
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [
      selectedEntries,
      countSubtreeItems,
      confirmDeletion,
      currentFolderId,
      navigateToFolder,
      previewFile,
      loadFiles,
      bumpDataRevision,
      toast,
      upsertOperation,
      selectedSummaryStats.totalBytes,
    ]
  );

  // --- Internal + External Drop Handling ---
  const clearHoverExpandTimer = () => {
    if (hoverExpandTimerRef.current) {
      window.clearTimeout(hoverExpandTimerRef.current.timer);
      hoverExpandTimerRef.current = null;
    }
  };

  const entriesToDragPayloads = useCallback(
    (list: EntryItem[]): DragItemPayload[] =>
      list.map((e) => ({
        id: e.id,
        name: e.name,
        kind: e.kind === 'folder' ? 'folder' : 'file',
        sourceModule: 'files',
        data: {
          ownerType,
          ownerId,
          category,
          folderId: e.kind === 'folder' ? e.folder.parentId : e.file.folderId,
          mimeType: e.kind === 'file' ? e.file.mimeType : undefined,
        },
      })),
    [ownerType, ownerId, category]
  );

  const handleAddToTransferTray = useCallback(
    (entries?: EntryItem[]) => {
      const list = entries && entries.length > 0 ? entries : selectedEntries;
      if (list.length === 0) return;
      addToTransferTray(entriesToDragPayloads(list));
      setContextMenu(null);
      setMoreMenuOpen(false);
      toast(`Added ${list.length} item${list.length === 1 ? '' : 's'} to Transfer Tray`, 'info');
    },
    [selectedEntries, addToTransferTray, entriesToDragPayloads, toast]
  );

  const handleEntryDragStart = (entry: EntryItem, e: React.DragEvent) => {
    const dragEntries = selectedKeys.has(entry.key) ? selectedEntries : [entry];
    if (!selectedKeys.has(entry.key)) {
      setSelectedKeys(new Set([entry.key]));
    }

    // Synchronous Electron OS native drag when Alt is held and pre-staged path is ready
    if (e.altKey && isElectronDesktop && desktopBridge?.startNativeFileDrag) {
      const match =
        preStagedPathsRef.current.find((s) => s.fileId === entry.id) || preStagedPathsRef.current[0];
      if (match?.fullPath) {
        e.preventDefault();
        void desktopBridge.startNativeFileDrag(match.fullPath);
        return;
      }
    }

    const payload: InternalDragPayload = {
      ownerType,
      ownerId,
      category,
      folderIds: dragEntries.filter((x) => x.kind === 'folder').map((x) => x.id),
      fileIds: dragEntries.filter((x) => x.kind === 'file').map((x) => x.id),
      labels: dragEntries.map((x) => x.name),
    };
    internalDragRef.current = payload;
    startDragSession({
      itemType:
        payload.folderIds.length > 0 && payload.fileIds.length === 0
          ? 'folder'
          : payload.fileIds.length > 0 && payload.folderIds.length === 0
          ? 'file'
          : 'mixed',
      sourceModule: 'files',
      items: entriesToDragPayloads(dragEntries),
      operation: e.ctrlKey ? 'copy' : 'move',
    });
    try {
      e.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'copyMove';
    } catch {
      // fallback ref handles drag state
    }
  };

  const handleDragEnd = () => {
    internalDragRef.current = null;
    setDropHighlightTarget(null);
    clearHoverExpandTimer();
    endDragSession();
  };

  const evaluateDropHighlight = (
    e: React.DragEvent,
    targetKind: 'pane' | 'folder' | 'root',
    targetFolderId: string | null,
    targetLabel: string
  ) => {
    const hasSessionDrag = Boolean(
      activeSession && activeSession.items.some((it) => it.kind === 'file' || it.kind === 'folder')
    );
    const hasInternal =
      e.dataTransfer.types.includes(INTERNAL_DRAG_MIME) || Boolean(internalDragRef.current) || hasSessionDrag;
    const hasFiles = e.dataTransfer.types.includes('Files');
    if (!hasInternal && !hasFiles) return false;

    e.preventDefault();
    e.stopPropagation();

    if (hasInternal) {
      const mode: 'move' | 'copy' = e.ctrlKey ? 'copy' : 'move';
      e.dataTransfer.dropEffect = mode;
      setDropHighlightTarget({
        kind: targetKind,
        folderId: targetFolderId,
        label: targetLabel,
        isInternal: true,
        mode,
      });

      // Auto-expand sidebar folder after 550ms hover
      if (targetKind === 'folder' && targetFolderId && !expandedSidebarFolders.has(targetFolderId)) {
        if (hoverExpandTimerRef.current?.folderId !== targetFolderId) {
          clearHoverExpandTimer();
          const tid = window.setTimeout(() => {
            setExpandedSidebarFolders((prev) => new Set(prev).add(targetFolderId));
          }, 550);
          hoverExpandTimerRef.current = { folderId: targetFolderId, timer: tid };
        }
      }
      return true;
    }

    e.dataTransfer.dropEffect = 'copy';
    setDropHighlightTarget({
      kind: targetKind,
      folderId: targetFolderId,
      label: targetLabel,
      isInternal: false,
      mode: 'upload',
    });
    return true;
  };

  const handleTargetDrop = async (e: React.DragEvent, targetFolderId: string | null, targetLabel: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHighlightTarget(null);
    clearHoverExpandTimer();

    const rawInternal = e.dataTransfer.getData(INTERNAL_DRAG_MIME);
    const sessionSnapshot = activeSession;
    let internalPayload: InternalDragPayload | null = rawInternal
      ? (JSON.parse(rawInternal) as InternalDragPayload)
      : internalDragRef.current;
    internalDragRef.current = null;

    if (
      (!internalPayload || (internalPayload.folderIds.length === 0 && internalPayload.fileIds.length === 0)) &&
      sessionSnapshot &&
      sessionSnapshot.items.some((it) => it.kind === 'file' || it.kind === 'folder')
    ) {
      const transferItems = sessionSnapshot.items.filter((it) => it.kind === 'file' || it.kind === 'folder');
      internalPayload = {
        ownerType: String(transferItems[0]?.data?.ownerType || ownerType),
        ownerId: String(transferItems[0]?.data?.ownerId || ownerId),
        category: String(transferItems[0]?.data?.category || category),
        folderIds: transferItems.filter((it) => it.kind === 'folder').map((it) => it.id),
        fileIds: transferItems.filter((it) => it.kind === 'file').map((it) => it.id),
        labels: transferItems.map((it) => it.name),
      };
    }

    if (internalPayload && (internalPayload.folderIds.length > 0 || internalPayload.fileIds.length > 0)) {
      const isCopy = e.ctrlKey;
      if (!isCopy && isDescendantOrSelfLocal(internalPayload.folderIds, targetFolderId)) {
        endDragSession();
        toast('Cannot move a folder into itself or one of its own subfolders.', 'error');
        return;
      }
      if (isCopy) {
        await executeBulkCopy({
          folderIds: internalPayload.folderIds,
          fileIds: internalPayload.fileIds,
          targetOwnerType: ownerType,
          targetOwnerId: ownerId,
          targetCategory: category,
          targetFolderId,
          destLabel: targetLabel,
        });
      } else {
        const moved = await executeBulkMove({
          folderIds: internalPayload.folderIds,
          fileIds: internalPayload.fileIds,
          targetOwnerType: ownerType,
          targetOwnerId: ownerId,
          targetCategory: category,
          targetFolderId,
          destLabel: targetLabel,
        });
        if (moved && sessionSnapshot?.sourceModule === 'transfer-tray') {
          for (const id of [...internalPayload.folderIds, ...internalPayload.fileIds]) {
            removeFromTransferTray(id);
          }
        }
      }
      endDragSession();
      return;
    }

    endDragSession();

    // External OS File / Folder Drop
    if ((e.dataTransfer.files && e.dataTransfer.files.length > 0) || e.dataTransfer.items?.length > 0) {
      const droppedItems = await extractDroppedUploadItems(e.dataTransfer);
      if (droppedItems.length > 0) {
        await uploadItemsWithTracking(droppedItems, targetFolderId);
      }
    }
  };

  // --- OS Clipboard Paste (Ctrl+V with OS file or screenshot) ---
  const handleExplorerPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (isTextEditingElement(e.target)) return;
    const osFiles = Array.from(e.clipboardData?.files || []);
    if (osFiles.length > 0) {
      e.preventDefault();
      const targetFolderId = currentFolderId && currentFolderId !== '__all__' ? currentFolderId : null;
      void uploadItemsWithTracking(filesToUploadItems(osFiles), targetFolderId);
    }
  };

  // --- Configurable Keyboard Shortcuts Handler ---
  const handleExplorerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.nativeEvent.isComposing ||
      isTextEditingElement(e.target, e.nativeEvent) ||
      isTextEditingElement(document.activeElement)
    ) {
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'editing.escape', preferences)) {
      if (contextMenu) setContextMenu(null);
      else if (moreMenuOpen) setMoreMenuOpen(false);
      else if (selectedKeys.size > 0) setSelectedKeys(new Set());
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.selectAll', preferences)) {
      e.preventDefault();
      setSelectedKeys(new Set(visibleEntries.map((x) => x.key)));
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.cut', preferences)) {
      if (selectedEntries.length > 0) {
        e.preventDefault();
        handleCut();
      }
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.copy', preferences)) {
      if (selectedEntries.length > 0) {
        e.preventDefault();
        handleCopy();
      }
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.paste', preferences)) {
      if (fileClipboard) {
        e.preventDefault();
        void handlePaste();
      }
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.rename', preferences) && selectedEntries.length === 1) {
      e.preventDefault();
      startRenameForSelection();
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.newFolder', preferences)) {
      e.preventDefault();
      setNewFolderOpen(true);
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.refresh', preferences)) {
      e.preventDefault();
      void loadFiles();
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.permanentDelete', preferences) && selectedEntries.length > 0) {
      e.preventDefault();
      void requestDeletionFlow(selectedEntries, 'permanent');
      return;
    }

    if (matchesShortcut(e.nativeEvent, 'explorer.delete', preferences) && selectedEntries.length > 0) {
      e.preventDefault();
      void requestDeletionFlow(selectedEntries, 'soft');
      return;
    }

    if (e.key === 'Enter' && selectedEntries.length === 1) {
      e.preventDefault();
      handleEntryDoubleClick(selectedEntries[0]);
    }
  };

  // --- Recursive Left Sidebar Tree with Drop Target Support & Expand-on-Hover ---
  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const children = folders
      .filter((f) => (f.parentId ?? null) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (children.length === 0) return null;

    return children.map((folder) => {
      const isSelected = currentFolderId === folder.id;
      const directCount = files.filter((f) => f.folderId === folder.id).length;
      const hasSubfolders = folders.some((f) => f.parentId === folder.id);
      const isExpanded = expandedSidebarFolders.has(folder.id);
      const isDropTarget = dropHighlightTarget?.kind === 'folder' && dropHighlightTarget.folderId === folder.id;

      return (
        <React.Fragment key={folder.id}>
          <div
            onDragOver={(e) => evaluateDropHighlight(e, 'folder', folder.id, folder.name)}
            onDrop={(e) => void handleTargetDrop(e, folder.id, folder.name)}
            className={`flex items-center justify-between group rounded px-1.5 py-1 text-xs transition-colors border ${
              isDropTarget ? 'border-dashed' : 'border-transparent'
            }`}
            style={{
              paddingLeft: `${6 + depth * 12}px`,
              backgroundColor: isDropTarget
                ? 'var(--pr-accent-subtle-bg)'
                : isSelected
                ? 'var(--pr-panel-alt-bg)'
                : 'transparent',
              borderColor: isDropTarget ? 'var(--pr-accent)' : 'transparent',
            }}
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              {hasSubfolders ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedSidebarFolders((prev) => {
                      const next = new Set(prev);
                      if (next.has(folder.id)) next.delete(folder.id);
                      else next.add(folder.id);
                      return next;
                    });
                  }}
                  className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] shrink-0 cursor-pointer"
                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
                >
                  {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <button
                type="button"
                onClick={() => navigateToFolder(folder.id)}
                className="flex items-center gap-1.5 truncate flex-1 text-left cursor-pointer"
                style={{ color: isSelected ? 'var(--pr-accent)' : 'var(--pr-text-primary)' }}
              >
                {isSelected ? <FolderOpen className="w-3.5 h-3.5 shrink-0" /> : <Folder className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{folder.name}</span>
              </button>
            </div>
            <span className="text-[10px] font-mono-tabular mr-1" style={{ color: 'var(--pr-text-secondary)' }}>
              {directCount}
            </span>
          </div>
          {isExpanded && renderFolderTree(folder.id, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const singleSelected = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const allVisibleSelected = visibleEntries.length > 0 && selectedEntries.length === visibleEntries.length;
  const currentPaneFolderId = currentFolderId && currentFolderId !== '__all__' ? currentFolderId : null;
  const currentPaneLabel = currentPaneFolderId ? folderMap.get(currentPaneFolderId)?.name || category : `${category} Root`;

  const shortcutHint = (id: Parameters<typeof getShortcutCombo>[0], fallback: string) => {
    const combo = getShortcutCombo(id, preferences);
    return combo ? formatShortcutDisplay(combo) : fallback;
  };

  const toggleSort = (col: 'name' | 'type' | 'size' | 'date') => {
    if (sortBy === col) setSortAsc((v) => !v);
    else {
      setSortBy(col);
      setSortAsc(true);
    }
  };

  const isPaneDropHighlighted =
    dropHighlightTarget?.kind === 'pane' ||
    (dropHighlightTarget?.kind === 'root' && currentPaneFolderId === null);

  return (
    <div
      ref={explorerRef}
      tabIndex={0}
      onKeyDown={handleExplorerKeyDown}
      onPaste={handleExplorerPaste}
      onDragEnd={handleDragEnd}
      className="flex flex-col md:flex-row gap-3 min-h-[420px] outline-none relative"
      aria-label={`${category} file explorer`}
    >
      {/* Hidden Direct Inputs (Quick Pick Files / Pick Folder Tree) */}
      <input
        ref={directFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? filesToUploadItems(e.target.files) : [];
          e.target.value = '';
          if (picked.length > 0) void uploadItemsWithTracking(picked, currentPaneFolderId);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        {...({ webkitdirectory: '', directory: '' } as any)}
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? filesToUploadItems(e.target.files) : [];
          e.target.value = '';
          if (picked.length > 0) void uploadItemsWithTracking(picked, currentPaneFolderId);
        }}
      />

      {/* Left Local Folder Tree */}
      {showFolderTree && (
      <aside
        className="w-full md:w-56 shrink-0 rounded-lg border p-2.5 flex flex-col gap-1"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-center justify-between px-1.5 pb-1.5 mb-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
          <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Folders
          </span>
          <button
            type="button"
            onClick={() => setNewFolderOpen(true)}
            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
            title={`New Folder (${shortcutHint('explorer.newFolder', 'Ctrl+Shift+N')})`}
            aria-label="New Folder"
          >
            <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => navigateToFolder(null)}
          onDragOver={(e) => evaluateDropHighlight(e, 'root', null, `${category} Root`)}
          onDrop={(e) => void handleTargetDrop(e, null, `${category} Root`)}
          className={`flex items-center justify-between px-2 py-1.5 rounded text-xs text-left cursor-pointer border ${
            dropHighlightTarget?.kind === 'root' ? 'border-dashed' : 'border-transparent'
          }`}
          style={{
            backgroundColor:
              dropHighlightTarget?.kind === 'root'
                ? 'var(--pr-accent-subtle-bg)'
                : currentFolderId === null
                ? 'var(--pr-panel-alt-bg)'
                : 'transparent',
            borderColor: dropHighlightTarget?.kind === 'root' ? 'var(--pr-accent)' : 'transparent',
            color: currentFolderId === null ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <Folder className="w-3.5 h-3.5 shrink-0" /> Root ({category})
          </span>
          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            {files.filter((f) => !f.folderId).length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigateToFolder('__all__')}
          className="flex items-center justify-between px-2 py-1.5 rounded text-xs text-left cursor-pointer"
          style={{
            backgroundColor: currentFolderId === '__all__' ? 'var(--pr-panel-alt-bg)' : 'transparent',
            color: currentFolderId === '__all__' ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <FileIcon className="w-3.5 h-3.5 shrink-0" /> All Files
          </span>
          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            {files.length}
          </span>
        </button>

        <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />

        <div className="flex-1 overflow-y-auto space-y-0.5 max-h-[320px]">{renderFolderTree(null, 0)}</div>

        {defaultFolderPresets && defaultFolderPresets.length > 0 && folders.length === 0 && (
          <button type="button" onClick={handleCreatePresetFolders} className="pr-btn mt-2 px-2 py-1 text-[11px] text-center">
            + Add Unit I–V Folders
          </button>
        )}

        {newFolderOpen && (
          <form onSubmit={handleCreateFolder} className="mt-2 space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder name"
              className="pr-input w-full px-2 py-1 text-xs"
              autoFocus
            />
            <div className="flex gap-1">
              <button type="submit" className="pr-btn-accent flex-1 py-1 text-xs">
                Create
              </button>
              <button type="button" onClick={() => void closeNewFolderPrompt()} className="pr-btn px-2 py-1 text-xs">
                Cancel
              </button>
            </div>
          </form>
        )}
      </aside>
      )}

      {/* Main Windows-Explorer Pane */}
      <div
        className="flex-1 rounded-lg border flex flex-col min-w-0 overflow-hidden"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        {/* Row 1: Windows-Style Full Command Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setShowFolderTree((v) => !v)}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
              title={showFolderTree ? 'Hide folder tree sidebar' : 'Show folder tree sidebar'}
              aria-label="Toggle folder tree"
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setNewFolderOpen(true)}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
              title={`Create new folder (${shortcutHint('explorer.newFolder', 'Ctrl+Shift+N')})`}
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>New Folder</span>
            </button>

            {/* Primary + Add Files direct picker + split upload dropdown */}
            <div className="relative flex items-center" ref={addMenuRef}>
              <button
                type="button"
                onClick={() => directFileInputRef.current?.click()}
                className="pr-btn-accent px-2.5 py-1 text-xs flex items-center gap-1 rounded-r-none border-r border-black/20"
                title="Choose files from your computer to add immediately"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Files</span>
              </button>
              <button
                type="button"
                onClick={() => setAddMenuOpen((v) => !v)}
                className="pr-btn-accent px-1.5 py-1 text-xs flex items-center rounded-l-none"
                title="More add options (Upload folder, Paste, Queue)"
                aria-label="More add file options"
                aria-expanded={addMenuOpen}
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {addMenuOpen && (
                <div
                  className="absolute left-0 top-full mt-1 z-40 w-60 rounded-md border shadow-xl py-1 text-xs"
                  style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      directFileInputRef.current?.click();
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Files from Device...
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      folderInputRef.current?.click();
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <FolderUp className="w-3.5 h-3.5" /> Upload Folder Tree...
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setAddMenuOpen(false);
                      if (fileClipboard) {
                        await handlePaste();
                        return;
                      }
                      try {
                        if (navigator.clipboard && 'read' in navigator.clipboard) {
                          const clipItems = await navigator.clipboard.read();
                          const extracted: File[] = [];
                          for (const item of clipItems) {
                            for (const t of item.types) {
                              if (t.startsWith('image/') || t === 'application/pdf') {
                                const blob = await item.getType(t);
                                const ext = t.split('/')[1]?.split(';')[0] || 'bin';
                                extracted.push(new File([blob], `pasted-${Date.now()}.${ext}`, { type: t }));
                              }
                            }
                          }
                          if (extracted.length > 0) {
                            await uploadItemsWithTracking(filesToUploadItems(extracted), currentPaneFolderId);
                            return;
                          }
                        }
                      } catch {
                        // Browser denied direct clipboard read; guide user to Ctrl+V
                      }
                      toast(`Press ${shortcutHint('explorer.paste', 'Ctrl+V')} inside the Explorer to paste files or screenshots.`, 'info');
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" /> Paste Files / Screenshot
                  </button>
                  <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setUploadDestFolderId(currentPaneFolderId || '');
                      setQueuedItems([]);
                      setUploadModalOpen(true);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" /> Open Drag-Drop Upload Queue
                  </button>
                </div>
              )}
            </div>

            <span className="w-px h-4 mx-0.5" style={{ backgroundColor: 'var(--pr-border)' }} aria-hidden="true" />

            <button
              type="button"
              disabled={!singleSelected}
              onClick={() => singleSelected && handleEntryDoubleClick(singleSelected)}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={
                singleSelected?.kind === 'folder'
                  ? 'Open selected folder (Enter)'
                  : 'Open / Preview selected file (Enter)'
              }
            >
              {singleSelected?.kind === 'folder' ? (
                <FolderOpen className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span className="hidden lg:inline">Open</span>
            </button>

            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => handleCut()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={`Cut selected (${shortcutHint('explorer.cut', 'Ctrl+X')})`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Cut</span>
            </button>
            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => handleCopy()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={`Copy selected (${shortcutHint('explorer.copy', 'Ctrl+C')})`}
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Copy</span>
            </button>
            <button
              type="button"
              disabled={!fileClipboard}
              onClick={() => void handlePaste()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={
                fileClipboard
                  ? `Paste ${fileClipboard.folderIds.length + fileClipboard.fileIds.length} item(s) from ${fileClipboard.sourceLabel} (${shortcutHint('explorer.paste', 'Ctrl+V')})`
                  : `Paste (${shortcutHint('explorer.paste', 'Ctrl+V')})`
              }
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">
                Paste{fileClipboard ? ` (${fileClipboard.folderIds.length + fileClipboard.fileIds.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => setDestModalState({ open: true, mode: 'move', entries: selectedEntries })}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title="Move selected items across folders or modules"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Move To</span>
            </button>
            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => setDestModalState({ open: true, mode: 'copy', entries: selectedEntries })}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title="Copy selected items across folders or modules"
            >
              <CopyPlus className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Copy To</span>
            </button>
            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => void handleDownloadEntries()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={selectedEntries.length === 1 && selectedEntries[0].kind === 'file' ? 'Download file' : 'Download selected as ZIP'}
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!singleSelected}
              onClick={() => startRenameForSelection()}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              title={`Rename selected (${shortcutHint('explorer.rename', 'F2')})`}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => void requestDeletionFlow(selectedEntries, 'soft')}
              className="pr-btn px-2 py-1 text-xs flex items-center gap-1 disabled:opacity-40"
              style={{ color: selectedEntries.length > 0 ? 'var(--pr-error)' : undefined }}
              title={`Delete selected (${shortcutHint('explorer.delete', 'Delete')})`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            {/* Accessible More Menu */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
                title="More actions"
                aria-label="More file actions"
                aria-expanded={moreMenuOpen}
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
              {moreMenuOpen && (
                <div
                  className="absolute left-0 top-full mt-1 z-40 w-56 rounded-md border shadow-xl py-1 text-xs"
                  style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => handleAddToTransferTray()}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" /> Add to Transfer Tray
                  </button>
                  {isElectronDesktop && stagedNativePath && (
                    <div
                      draggable
                      onDragStart={(e) => {
                        e.preventDefault();
                        void desktopBridge?.startNativeFileDrag?.(stagedNativePath);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-grab active:cursor-grabbing"
                      title="Drag onto Desktop or Windows Explorer to export file directly"
                    >
                      <Upload className="w-3.5 h-3.5" /> Drag to Desktop (OS)
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setDestModalState({ open: true, mode: 'move', entries: selectedEntries });
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <FolderInput className="w-3.5 h-3.5" /> Move To Destination...
                  </button>
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setDestModalState({ open: true, mode: 'copy', entries: selectedEntries });
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <CopyPlus className="w-3.5 h-3.5" /> Copy To Destination...
                  </button>
                  <button
                    type="button"
                    disabled={selectedEntries.filter((e) => e.kind === 'file').length === 0}
                    onClick={() => openTagModal()}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" /> Tag Selected Files...
                  </button>
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleToggleFavorite();
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5" /> Toggle Favorite
                  </button>
                  <button
                    type="button"
                    disabled={!singleSelected}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (singleSelected) setPropertiesEntry(singleSelected);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5" /> Properties
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSelectedKeys(new Set(visibleEntries.map((x) => x.key)));
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <CheckSquare className="w-3.5 h-3.5" /> Select All ({shortcutHint('explorer.selectAll', 'Ctrl+A')})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void loadFiles();
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh ({shortcutHint('explorer.refresh', 'F5')})
                  </button>
                  <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                  <button
                    type="button"
                    disabled={selectedEntries.length === 0}
                    onClick={() => void requestDeletionFlow(selectedEntries, 'permanent')}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center gap-2 cursor-pointer"
                    style={{ color: 'var(--pr-error)' }}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> Delete Permanently ({shortcutHint('explorer.permanentDelete', 'Shift+Del')})
                  </button>
                  <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setRecycleBinOpen(true);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Open Recycle Bin
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2" style={{ color: 'var(--pr-placeholder)' }} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={searchScope === 'recursive' ? 'Search all folders...' : 'Filter this folder...'}
                  className="pr-input pl-7 pr-2 py-1 text-xs w-36 sm:w-44 rounded-r-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setSearchScope((s) => (s === 'recursive' ? 'current' : 'recursive'))}
                className="pr-btn px-2 py-1 text-[11px] rounded-l-none border-l-0"
                title={
                  searchScope === 'recursive'
                    ? 'Searching across all subfolders — click to restrict to current folder'
                    : 'Filtering current folder only — click to search all subfolders'
                }
              >
                {searchScope === 'recursive' ? 'All' : 'Folder'}
              </button>
            </div>

            {/* Sort dropdown */}
            <div className="relative" ref={sortMenuRef}>
              <button
                type="button"
                onClick={() => setSortMenuOpen((v) => !v)}
                className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
                title="Sort files & folders"
                aria-label="Sort"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                <span className="hidden sm:inline capitalize">{sortBy}</span>
              </button>
              {sortMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-1 z-40 w-44 rounded-md border shadow-xl py-1 text-xs"
                  style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
                >
                  {(
                    [
                      ['name', 'Name'],
                      ['type', 'Type'],
                      ['size', 'Size'],
                      ['date', 'Modified'],
                    ] as const
                  ).map(([col, label]) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => {
                        toggleSort(col);
                        setSortMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
                    >
                      <span>{label}</span>
                      {sortBy === col && <span className="text-[11px]">{sortAsc ? '↑ Asc' : '↓ Desc'}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void loadFiles()}
              className="pr-btn p-1.5"
              title={`Refresh (${shortcutHint('explorer.refresh', 'F5')})`}
              aria-label="Refresh files"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <div className="flex items-center rounded border overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className="p-1.5 cursor-pointer"
                style={{
                  backgroundColor: viewMode === 'list' ? 'var(--pr-accent)' : 'transparent',
                  color: viewMode === 'list' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                }}
                title="Details / List view"
                aria-label="List view"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className="p-1.5 cursor-pointer"
                style={{
                  backgroundColor: viewMode === 'grid' ? 'var(--pr-accent)' : 'transparent',
                  color: viewMode === 'grid' ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                }}
                title="Grid view"
                aria-label="Grid view"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Explorer Back/Forward/Up + Breadcrumb Trail (Also Drop Targets!) + Selection Summary Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-1 min-w-0 overflow-hidden">
            <button
              type="button"
              disabled={!canExplorerBack}
              onClick={handleExplorerBack}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-35 cursor-pointer shrink-0"
              title="Back in folder history"
              aria-label="Back folder"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canExplorerForward}
              onClick={handleExplorerForward}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-35 cursor-pointer shrink-0"
              title="Forward in folder history"
              aria-label="Forward folder"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!currentFolderId || currentFolderId === '__all__'}
              onClick={navigateUpFolder}
              className="p-1 rounded hover:bg-[var(--pr-button-hover)] disabled:opacity-35 cursor-pointer shrink-0"
              title="Up to parent folder"
              aria-label="Up to parent folder"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <span className="w-px h-3.5 mx-0.5 shrink-0" style={{ backgroundColor: 'var(--pr-border)' }} aria-hidden="true" />
            <button
              type="button"
              onClick={() => navigateToFolder(null)}
              onDragOver={(e) => evaluateDropHighlight(e, 'root', null, `${category} Root`)}
              onDrop={(e) => void handleTargetDrop(e, null, `${category} Root`)}
              className="hover:underline truncate cursor-pointer px-1 rounded"
              style={{
                color: folderTrail.length === 0 ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                backgroundColor: dropHighlightTarget?.kind === 'root' ? 'var(--pr-accent-subtle-bg)' : undefined,
              }}
            >
              {currentFolderId === '__all__' ? `${category} · All Files` : category}
            </button>
            {folderTrail.map((seg, i) => {
              const isLast = i === folderTrail.length - 1;
              const isHover = dropHighlightTarget?.kind === 'folder' && dropHighlightTarget.folderId === seg.id;
              return (
                <React.Fragment key={seg.id}>
                  <ChevronRight className="w-3 h-3 shrink-0 opacity-50" />
                  <button
                    type="button"
                    onClick={() => navigateToFolder(seg.id)}
                    onDragOver={(e) => evaluateDropHighlight(e, 'folder', seg.id, seg.name)}
                    onDrop={(e) => void handleTargetDrop(e, seg.id, seg.name)}
                    className={`truncate cursor-pointer px-1 rounded ${isLast ? 'font-medium' : 'hover:underline'}`}
                    style={{
                      color: isLast ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                      backgroundColor: isHover ? 'var(--pr-accent-subtle-bg)' : undefined,
                    }}
                  >
                    {seg.name}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
          <div className="text-[11px] font-mono-tabular flex items-center gap-2 shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
            {selectedSummaryStats.count > 0 ? (
              <>
                <span className="font-semibold" style={{ color: 'var(--pr-accent)' }}>
                  {selectedSummaryStats.count} item{selectedSummaryStats.count === 1 ? '' : 's'} selected — {formatBytes(selectedSummaryStats.totalBytes)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedKeys(new Set())}
                  className="underline hover:opacity-80 cursor-pointer"
                >
                  Clear
                </button>
              </>
            ) : (
              <span>
                {visibleEntries.length} item{visibleEntries.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
        </div>

        {/* Active Direct Drop Banner */}
        {dropHighlightTarget && (
          <div
            className="px-3 py-1.5 text-xs font-medium flex items-center justify-between border-b"
            style={{
              backgroundColor: 'var(--pr-accent-subtle-bg)',
              borderColor: 'var(--pr-accent-border)',
              color: 'var(--pr-heading)',
            }}
          >
            <span>
              {dropHighlightTarget.isInternal
                ? dropHighlightTarget.mode === 'copy'
                  ? `Ctrl held — Copy dragged items into "${dropHighlightTarget.label}"`
                  : `Move dragged items into "${dropHighlightTarget.label}" (hold Ctrl to Copy)`
                : `Drop files or folders here to upload directly into "${dropHighlightTarget.label}"`}
            </span>
          </div>
        )}

        {/* Main Content Area (Direct Drag-and-Drop Drop Target!) */}
        <div
          ref={explorerScrollRef}
          className={`flex-1 overflow-y-auto p-2 select-none transition-colors ${
            isPaneDropHighlighted ? 'ring-2 ring-inset' : ''
          }`}
          style={{
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--tw-ring-color' as any]: isPaneDropHighlighted ? 'var(--pr-accent)' : undefined,
            backgroundColor: isPaneDropHighlighted ? 'var(--pr-accent-subtle-bg)' : undefined,
          }}
          onDragOver={(e) => evaluateDropHighlight(e, 'pane', currentPaneFolderId, currentPaneLabel)}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDropHighlightTarget(null);
          }}
          onDrop={(e) => void handleTargetDrop(e, currentPaneFolderId, currentPaneLabel)}
          onClick={() => {
            setSelectedKeys(new Set());
            setContextMenu(null);
          }}
          onContextMenu={handleBackgroundContextMenu}
        >
          {loading ? (
            <p className="text-xs py-10 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
              Loading files...
            </p>
          ) : visibleEntries.length === 0 ? (
            <div className="py-10 text-center space-y-2.5 border-2 border-dashed rounded-lg mx-2 my-2" style={{ borderColor: 'var(--pr-border)' }}>
              <Upload className="w-7 h-7 mx-auto opacity-65" style={{ color: 'var(--pr-accent)' }} />
              <p className="text-xs font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                {search.trim()
                  ? `No items matching "${search}".`
                  : 'Drag and drop files or entire folders right here to upload'}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                You can also drag items onto specific folders in the sidebar, paste screenshots ({shortcutHint('explorer.paste', 'Ctrl+V')}), or browse below.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    directFileInputRef.current?.click();
                  }}
                  className="pr-btn-accent px-3 py-1.5 text-xs"
                >
                  Select Files
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    folderInputRef.current?.click();
                  }}
                  className="pr-btn px-3 py-1.5 text-xs"
                >
                  Select Folder Tree
                </button>
              </div>
            </div>
          ) : viewMode === 'list' ? (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                  <th className="py-1.5 px-2 w-7">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (allVisibleSelected) setSelectedKeys(new Set());
                        else setSelectedKeys(new Set(visibleEntries.map((x) => x.key)));
                      }}
                      className="p-0.5 cursor-pointer"
                      aria-label={allVisibleSelected ? 'Deselect all' : 'Select all'}
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                      ) : (
                        <Square className="w-3.5 h-3.5 opacity-55" />
                      )}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium">
                    <button type="button" onClick={(e) => { e.stopPropagation(); toggleSort('name'); }} className="hover:underline cursor-pointer">
                      Name {sortBy === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium hidden sm:table-cell">
                    <button type="button" onClick={(e) => { e.stopPropagation(); toggleSort('type'); }} className="hover:underline cursor-pointer">
                      Type {sortBy === 'type' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium">
                    <button type="button" onClick={(e) => { e.stopPropagation(); toggleSort('size'); }} className="hover:underline cursor-pointer">
                      Size {sortBy === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium hidden md:table-cell">
                    <button type="button" onClick={(e) => { e.stopPropagation(); toggleSort('date'); }} className="hover:underline cursor-pointer">
                      Modified {sortBy === 'date' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="py-1.5 px-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map((entry, idx) => {
                  const isSelected = selectedKeys.has(entry.key);
                  const isCut =
                    fileClipboard?.mode === 'cut' &&
                    ((entry.kind === 'folder' && fileClipboard.folderIds.includes(entry.id)) ||
                      (entry.kind === 'file' && fileClipboard.fileIds.includes(entry.id)));
                  const entryKind = entry.kind === 'file' ? classifyReaderKind(entry.file.displayName, entry.file.mimeType) : null;
                  const isImg = entryKind === 'image';
                  const isPdf = entryKind === 'pdf';
                  const isFav = entry.kind === 'folder' ? Boolean(entry.folder.favorite) : Boolean(entry.file.favorite);
                  const isFolderDropTarget =
                    entry.kind === 'folder' &&
                    dropHighlightTarget?.kind === 'folder' &&
                    dropHighlightTarget.folderId === entry.id;

                  return (
                    <tr
                      key={entry.key}
                      draggable
                      onDragStart={(e) => handleEntryDragStart(entry, e)}
                      onDragEnd={handleDragEnd}
                      onDragOver={
                        entry.kind === 'folder'
                          ? (e) => evaluateDropHighlight(e, 'folder', entry.id, entry.name)
                          : undefined
                      }
                      onDrop={
                        entry.kind === 'folder'
                          ? (e) => void handleTargetDrop(e, entry.id, entry.name)
                          : undefined
                      }
                      onClick={(e) => handleEntryClick(entry, idx, e)}
                      onDoubleClick={() => handleEntryDoubleClick(entry)}
                      onContextMenu={(e) => handleEntryContextMenu(entry, idx, e)}
                      className={`border-b transition-colors cursor-pointer ${isCut ? 'opacity-50' : ''} ${
                        isFolderDropTarget ? 'outline outline-2 -outline-offset-2' : ''
                      }`}
                      style={{
                        borderColor: 'var(--pr-border)',
                        outlineColor: isFolderDropTarget ? 'var(--pr-accent)' : undefined,
                        backgroundColor: isFolderDropTarget
                          ? 'var(--pr-accent-subtle-bg)'
                          : isSelected
                          ? 'var(--pr-accent-subtle-bg)'
                          : undefined,
                      }}
                    >
                      <td className="py-1.5 px-2" onClick={(e) => toggleCheckboxSelection(entry, idx, e)}>
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                        ) : (
                          <Square className="w-3.5 h-3.5 opacity-40" />
                        )}
                      </td>
                      <td className="py-1.5 px-2">
                        <div className="flex items-center gap-2 min-w-0 max-w-[360px]">
                          {entry.kind === 'folder' ? (
                            <Folder className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                          ) : isImg ? (
                            <FileImage className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                          ) : isPdf ? (
                            <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-warning)' }} />
                          ) : (
                            <FileIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-icon)' }} />
                          )}
                          <span className="truncate font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                            {entry.name}
                          </span>
                          {isFav && (
                            <Star className="w-3 h-3 shrink-0" style={{ color: 'var(--pr-warning)' }} fill="currentColor" />
                          )}
                          {entry.kind === 'file' && entry.file.tags && entry.file.tags.length > 0 && (
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded truncate max-w-[90px]"
                              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}
                              title={entry.file.tags.join(', ')}
                            >
                              {entry.file.tags[0]}
                              {entry.file.tags.length > 1 ? ` +${entry.file.tags.length - 1}` : ''}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 hidden sm:table-cell" style={{ color: 'var(--pr-text-secondary)' }}>
                        {entry.typeLabel}
                      </td>
                      <td className="py-1.5 px-2 font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                        {entry.kind === 'file' ? formatBytes(entry.file.sizeBytes) : '—'}
                      </td>
                      <td className="py-1.5 px-2 font-mono-tabular hidden md:table-cell" style={{ color: 'var(--pr-text-secondary)' }}>
                        {entry.sortDate.slice(0, 10)}
                      </td>
                      <td className="py-1.5 px-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleFavorite([entry])}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title={isFav ? 'Remove favorite' : 'Favorite'}
                          >
                            <Star
                              className="w-3.5 h-3.5"
                              style={{ color: isFav ? 'var(--pr-warning)' : 'var(--pr-text-secondary)' }}
                              fill={isFav ? 'currentColor' : 'none'}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEntryDoubleClick(entry)}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title={entry.kind === 'folder' ? 'Open folder' : 'Preview'}
                          >
                            {entry.kind === 'folder' ? <FolderOpen className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadEntries([entry])}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title={entry.kind === 'folder' ? 'Download folder ZIP' : 'Download / Export'}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startRenameForSelection(entry)}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title={`Rename (${shortcutHint('explorer.rename', 'F2')})`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void requestDeletionFlow([entry], 'soft')}
                            className="p-1 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                            title={`Move to Recycle Bin (${shortcutHint('explorer.delete', 'Delete')})`}
                          >
                            <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            /* Grid View */
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 p-1">
              {visibleEntries.map((entry, idx) => {
                const isSelected = selectedKeys.has(entry.key);
                const isCut =
                  fileClipboard?.mode === 'cut' &&
                  ((entry.kind === 'folder' && fileClipboard.folderIds.includes(entry.id)) ||
                    (entry.kind === 'file' && fileClipboard.fileIds.includes(entry.id)));
                const entryKind = entry.kind === 'file' ? classifyReaderKind(entry.file.displayName, entry.file.mimeType) : null;
                const isImg = entryKind === 'image';
                const isPdf = entryKind === 'pdf';
                const isFav = entry.kind === 'folder' ? Boolean(entry.folder.favorite) : Boolean(entry.file.favorite);
                const isFolderDropTarget =
                  entry.kind === 'folder' &&
                  dropHighlightTarget?.kind === 'folder' &&
                  dropHighlightTarget.folderId === entry.id;

                return (
                  <div
                    key={entry.key}
                    draggable
                    onDragStart={(e) => handleEntryDragStart(entry, e)}
                    onDragEnd={handleDragEnd}
                    onDragOver={
                      entry.kind === 'folder'
                        ? (e) => evaluateDropHighlight(e, 'folder', entry.id, entry.name)
                        : undefined
                    }
                    onDrop={
                      entry.kind === 'folder'
                        ? (e) => void handleTargetDrop(e, entry.id, entry.name)
                        : undefined
                    }
                    onClick={(e) => handleEntryClick(entry, idx, e)}
                    onDoubleClick={() => handleEntryDoubleClick(entry)}
                    onContextMenu={(e) => handleEntryContextMenu(entry, idx, e)}
                    className={`rounded-lg border p-2.5 flex flex-col gap-2 cursor-pointer transition-colors relative ${
                      isCut ? 'opacity-50' : ''
                    }`}
                    style={{
                      backgroundColor: isFolderDropTarget || isSelected ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
                      borderColor: isFolderDropTarget || isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={(e) => toggleCheckboxSelection(entry, idx, e)}
                        className="p-0.5 cursor-pointer"
                        aria-label={`Select ${entry.name}`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                        ) : (
                          <Square className="w-3.5 h-3.5 opacity-45" />
                        )}
                      </button>
                      <div className="flex items-center gap-0.5">
                        {isFav && <Star className="w-3 h-3" style={{ color: 'var(--pr-warning)' }} fill="currentColor" />}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEntryDoubleClick(entry);
                          }}
                          className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          title={entry.kind === 'folder' ? 'Open folder' : 'Open / Preview'}
                          aria-label={entry.kind === 'folder' ? `Open folder ${entry.name}` : `Open ${entry.name}`}
                        >
                          {entry.kind === 'folder' ? <FolderOpen className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleEntryContextMenu(entry, idx, e)}
                          className="p-0.5 rounded hover:bg-[var(--pr-button-hover)] cursor-pointer"
                          aria-label="Item menu"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="h-16 rounded flex items-center justify-center overflow-hidden" style={{ backgroundColor: 'var(--pr-panel-bg)' }}>
                      {entry.kind === 'folder' ? (
                        <Folder className="w-9 h-9" style={{ color: 'var(--pr-accent)' }} />
                      ) : isImg ? (
                        <AuthenticatedImg
                          src={`/api/files/${entry.id}/content`}
                          alt={entry.name}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : isPdf ? (
                        <FileText className="w-8 h-8" style={{ color: 'var(--pr-warning)' }} />
                      ) : (
                        <FileIcon className="w-8 h-8" style={{ color: 'var(--pr-icon)' }} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate" title={entry.name}>
                        {entry.name}
                      </div>
                      <div className="text-[10px] font-mono-tabular flex items-center justify-between mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        <span>{entry.typeLabel}</span>
                        <span>{entry.kind === 'file' ? formatBytes(entry.file.sizeBytes) : ''}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 w-56 rounded-md border shadow-2xl py-1 text-xs"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            backgroundColor: 'var(--pr-modal-bg)',
            borderColor: 'var(--pr-border)',
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {contextMenu.entry ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const ent = contextMenu.entry!;
                  setContextMenu(null);
                  handleEntryDoubleClick(ent);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 font-medium cursor-pointer"
              >
                {contextMenu.entry.kind === 'folder' ? <FolderOpen className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {contextMenu.entry.kind === 'folder' ? 'Open Folder' : 'Open / Preview'}
              </button>
              {contextMenu.entry.kind === 'file' && canOpenFileExternally() && (
                <button
                  type="button"
                  onClick={() => {
                    const fileId = contextMenu.entry!.id;
                    const displayName = contextMenu.entry!.name;
                    setContextMenu(null);
                    void openManagedFileExternally(fileId)
                      .then((res) => {
                        if (res.opened) {
                          toast(res.notice || `Opened "${displayName}" in default application.`, 'warning');
                        } else {
                          toast(res.message || 'Unable to open file in default application.', 'error');
                        }
                      })
                      .catch((err) => {
                        toast(classifyFileLoadError(err).message, 'error');
                      });
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open in Default App
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleDownloadEntries()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {selectedEntries.length === 1 && selectedEntries[0].kind === 'file' ? 'Download / Export' : 'Download as ZIP'}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleFavorite()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Star className="w-3.5 h-3.5" /> Toggle Favorite
              </button>
              {selectedEntries.some((e) => e.kind === 'file') && (
                <button
                  type="button"
                  onClick={() => openTagModal()}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5" /> Edit Tags...
                </button>
              )}
              {singleSelected && singleSelected.kind === 'file' && (
                <button
                  type="button"
                  onClick={() => {
                    const linkRef = `[${singleSelected.name}](procurator://file/${singleSelected.id})`;
                    setContextMenu(null);
                    void pushClipboard(linkRef, 'file_ref', category);
                    toast(`Copied internal link for "${singleSelected.name}" to Global Clipboard`, 'info');
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" /> Copy Internal Link
                </button>
              )}
              <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
              <button
                type="button"
                onClick={() => handleCut()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Scissors className="w-3.5 h-3.5" /> Cut</span>
                <span className="text-[10px] opacity-60">{shortcutHint('explorer.cut', 'Ctrl+X')}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Copy className="w-3.5 h-3.5" /> Copy</span>
                <span className="text-[10px] opacity-60">{shortcutHint('explorer.copy', 'Ctrl+C')}</span>
              </button>
              {fileClipboard && (
                <button
                  type="button"
                  onClick={() => void handlePaste()}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2"><ClipboardPaste className="w-3.5 h-3.5" /> Paste Here</span>
                  <span className="text-[10px] opacity-60">{shortcutHint('explorer.paste', 'Ctrl+V')}</span>
                </button>
              )}
              <button
                type="button"
                disabled={selectedEntries.length !== 1}
                onClick={() => startRenameForSelection()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] disabled:opacity-40 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Pencil className="w-3.5 h-3.5" /> Rename</span>
                <span className="text-[10px] opacity-60">{shortcutHint('explorer.rename', 'F2')}</span>
              </button>
              <button
                type="button"
                onClick={() => handleAddToTransferTray()}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" /> Add to Transfer Tray
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setDestModalState({ open: true, mode: 'move', entries: selectedEntries });
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5" /> Move To...
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setDestModalState({ open: true, mode: 'copy', entries: selectedEntries });
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5" /> Copy To...
              </button>
              <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
              <button
                type="button"
                onClick={() => void requestDeletionFlow(selectedEntries, 'soft')}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
                style={{ color: 'var(--pr-error)' }}
              >
                <span className="flex items-center gap-2"><Trash2 className="w-3.5 h-3.5" /> Delete</span>
                <span className="text-[10px] opacity-70">{shortcutHint('explorer.delete', 'Del')}</span>
              </button>
              <button
                type="button"
                onClick={() => void requestDeletionFlow(selectedEntries, 'permanent')}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
                style={{ color: 'var(--pr-error)' }}
              >
                <span className="flex items-center gap-2"><AlertTriangle className="w-3.5 h-3.5" /> Delete Permanently</span>
                <span className="text-[10px] opacity-70">{shortcutHint('explorer.permanentDelete', 'Shift+Del')}</span>
              </button>
              {selectedEntries.length === 1 && (
                <>
                  <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedEntries[0];
                      setContextMenu(null);
                      setPropertiesEntry(target);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5" /> Properties
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setNewFolderOpen(true);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" /> New Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  directFileInputRef.current?.click();
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Files...
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  folderInputRef.current?.click();
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <FolderUp className="w-3.5 h-3.5" /> Upload Folder...
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setUploadDestFolderId(currentPaneFolderId || '');
                  setQueuedItems([]);
                  setUploadModalOpen(true);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" /> Open Upload Queue...
              </button>
              {fileClipboard && (
                <button
                  type="button"
                  onClick={() => void handlePaste()}
                  className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2"><ClipboardPaste className="w-3.5 h-3.5" /> Paste Here</span>
                  <span className="text-[10px] opacity-60">{shortcutHint('explorer.paste', 'Ctrl+V')}</span>
                </button>
              )}
              <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  setRecycleBinOpen(true);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Open Recycle Bin
              </button>
            </>
          )}
        </div>
      )}

      {/* Multi-File / Folder Upload Queue Staging Modal */}
      {uploadModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) void handleUploadQueueModalClose();
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-semibold text-sm">Upload Queue — {category}</h4>
              <button type="button" onClick={() => void handleUploadQueueModalClose()} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Destination Folder
              </label>
              <select
                value={uploadDestFolderId}
                onChange={(e) => setUploadDestFolderId(e.target.value)}
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value="">Root ({category})</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {computeFolderTrail(f.id, folders).map((x) => x.name).join(' / ')}
                  </option>
                ))}
              </select>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setModalDragActive(true);
              }}
              onDragLeave={() => setModalDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setModalDragActive(false);
                void extractDroppedUploadItems(e.dataTransfer).then((added) => {
                  if (added.length > 0) setQueuedItems((prev) => [...prev, ...added]);
                });
              }}
              className="rounded-lg border-2 border-dashed p-5 text-center space-y-2 transition-colors"
              style={{
                borderColor: modalDragActive ? 'var(--pr-accent)' : 'var(--pr-border)',
                backgroundColor: 'var(--pr-panel-bg)',
              }}
            >
              <Upload className="w-6 h-6 mx-auto" style={{ color: 'var(--pr-accent)' }} />
              <p className="text-xs">Drag files or folders here to add to queue, or browse from disk</p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files ? filesToUploadItems(e.target.files) : [];
                  e.target.value = '';
                  if (chosen.length > 0) setQueuedItems((prev) => [...prev, ...chosen]);
                }}
              />
              <div className="flex items-center justify-center gap-2">
                <button type="button" onClick={() => fileInputRef.current?.click()} className="pr-btn px-3 py-1.5 text-xs">
                  Add Files
                </button>
                <button type="button" onClick={() => folderInputRef.current?.click()} className="pr-btn px-3 py-1.5 text-xs">
                  Upload Entire Folder
                </button>
              </div>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Folder structure is preserved automatically · Stored locally inside Procurator
              </p>
            </div>

            {queuedItems.length > 0 && (
              <div className="max-h-40 overflow-y-auto space-y-1">
                {queuedItems.map((qf) => (
                  <div
                    key={qf.id}
                    className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded border"
                    style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <span className="truncate pr-2" title={qf.relativePath}>
                      {qf.relativePath}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        {formatBytes(qf.file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setQueuedItems((prev) => prev.filter((item) => item.id !== qf.id))}
                        className="cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => void handleUploadQueueModalClose()} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={queuedItems.length === 0}
                onClick={handleUploadModalSubmit}
                className="pr-btn-accent px-4 py-1.5 text-xs disabled:opacity-50"
              >
                Start Upload ({queuedItems.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Integrated Authenticated File Viewer Modal */}
      <AuthenticatedFileViewerModal
        file={previewFile}
        onClose={closePreview}
        onRequestUnlock={() => void lockApp()}
        onToast={toast}
      />

      {/* Rename Modal (File or Folder) with Unsaved Guard */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) void closeRenameModal();
          }}
        >
          <form
            onSubmit={handleRenameSave}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              Rename {renameTarget.kind === 'folder' ? 'Folder' : 'File'}
            </h4>
            <input
              type="text"
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              className="pr-input w-full px-2.5 py-1.5 text-xs"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => void closeRenameModal()} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-3 py-1.5 text-xs">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tag Selected Files Modal */}
      {tagModalState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setTagModalState(null);
          }}
        >
          <form
            onSubmit={handleBulkTagSave}
            className="w-full max-w-sm rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm">
              Manage Tags ({tagModalState.fileCount} file{tagModalState.fileCount === 1 ? '' : 's'})
            </h4>
            <div className="space-y-1">
              <label className="block text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Operation Mode
              </label>
              <select
                value={tagModalState.mode}
                onChange={(e) =>
                  setTagModalState((prev) =>
                    prev ? { ...prev, mode: e.target.value as 'add' | 'replace' | 'remove' } : null
                  )
                }
                className="pr-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value="add">Add tags to existing</option>
                <option value="replace">Replace existing tags</option>
                <option value="remove">Remove listed tags</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Comma-separated tags
              </label>
              <input
                type="text"
                value={tagModalState.tagsText}
                onChange={(e) =>
                  setTagModalState((prev) => (prev ? { ...prev, tagsText: e.target.value } : null))
                }
                placeholder="important, exam, unit-2"
                className="pr-input w-full px-2.5 py-1.5 text-xs"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTagModalState(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent px-3 py-1.5 text-xs">
                Apply Tags
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cross-Module Destination Selector Modal (Move To / Copy To) */}
      <DestinationSelectorModal
        open={Boolean(destModalState?.open)}
        mode={destModalState?.mode || 'move'}
        itemCount={destModalState?.entries.length || 0}
        currentOwnerType={ownerType}
        currentOwnerId={ownerId}
        currentCategory={category}
        currentFolderId={currentPaneFolderId}
        excludedFolderIds={(destModalState?.entries || []).filter((e) => e.kind === 'folder').map((e) => e.id)}
        onCancel={() => setDestModalState(null)}
        onConfirm={(sel: DestinationSelection) => {
          if (!destModalState) return;
          const entries = destModalState.entries;
          const mode = destModalState.mode;
          setDestModalState(null);
          const folderIds = entries.filter((e) => e.kind === 'folder').map((e) => e.id);
          const fileIds = entries.filter((e) => e.kind === 'file').map((e) => e.id);
          const payload = {
            folderIds,
            fileIds,
            targetOwnerType: sel.ownerType,
            targetOwnerId: sel.ownerId,
            targetCategory: sel.category,
            targetFolderId: sel.folderId,
            destLabel: sel.summary.trailLabel,
          };
          if (mode === 'move') void executeBulkMove(payload);
          else void executeBulkCopy(payload);
        }}
      />

      {/* Interactive Windows-Style Conflict Resolution Modal */}
      <ConflictResolutionModal
        open={Boolean(pendingConflictJob)}
        operationLabel={pendingConflictJob?.operationLabel || 'Operation'}
        conflicts={pendingConflictJob?.conflicts || []}
        onResolve={(res) => pendingConflictJob?.onResolved(res)}
        onCancel={() => pendingConflictJob?.onAbort()}
      />

      {/* Properties Modal */}
      {propertiesEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPropertiesEntry(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-lg border p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--pr-border)' }}>
              <h4 className="font-display font-semibold text-sm flex items-center gap-1.5">
                <Info className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Properties
              </h4>
              <button type="button" onClick={() => setPropertiesEntry(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <dl className="grid grid-cols-3 gap-y-2 text-xs">
              <dt style={{ color: 'var(--pr-text-secondary)' }}>Name</dt>
              <dd className="col-span-2 font-medium break-all">{propertiesEntry.name}</dd>
              <dt style={{ color: 'var(--pr-text-secondary)' }}>Type</dt>
              <dd className="col-span-2">{propertiesEntry.typeLabel}</dd>
              {propertiesEntry.kind === 'file' ? (
                <>
                  <dt style={{ color: 'var(--pr-text-secondary)' }}>MIME</dt>
                  <dd className="col-span-2 font-mono-tabular">{propertiesEntry.file.mimeType}</dd>
                  <dt style={{ color: 'var(--pr-text-secondary)' }}>Size</dt>
                  <dd className="col-span-2 font-mono-tabular">{formatBytes(propertiesEntry.file.sizeBytes)}</dd>
                  {propertiesEntry.file.tags && propertiesEntry.file.tags.length > 0 && (
                    <>
                      <dt style={{ color: 'var(--pr-text-secondary)' }}>Tags</dt>
                      <dd className="col-span-2">{propertiesEntry.file.tags.join(', ')}</dd>
                    </>
                  )}
                </>
              ) : (
                (() => {
                  const sub = countSubtreeItems([propertiesEntry.id]);
                  return (
                    <>
                      <dt style={{ color: 'var(--pr-text-secondary)' }}>Contains</dt>
                      <dd className="col-span-2 font-mono-tabular">
                        {sub.fileCount} files, {sub.descendantFolderCount} subfolders ({formatBytes(sub.totalBytes)})
                      </dd>
                    </>
                  );
                })()
              )}
              <dt style={{ color: 'var(--pr-text-secondary)' }}>Location</dt>
              <dd className="col-span-2">{[category, ...folderTrail.map((x) => x.name)].join(' / ')}</dd>
              <dt style={{ color: 'var(--pr-text-secondary)' }}>Created</dt>
              <dd className="col-span-2 font-mono-tabular">
                {propertiesEntry.kind === 'file'
                  ? propertiesEntry.file.createdAt.slice(0, 19).replace('T', ' ')
                  : propertiesEntry.folder.createdAt.slice(0, 19).replace('T', ' ')}
              </dd>
              <dt style={{ color: 'var(--pr-text-secondary)' }}>Storage</dt>
              <dd className="col-span-2 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Managed local copy inside Procurator. Deleting affects only Procurator&apos;s copy, never external files on your computer.
              </dd>
            </dl>
            <div className="flex justify-end pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button type="button" onClick={() => setPropertiesEntry(null)} className="pr-btn px-3 py-1.5 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
