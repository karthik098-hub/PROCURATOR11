import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Archive,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpToLine,
  Bold,
  CheckSquare,
  Code,
  Copy,
  Crop,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Grid,
  Heading1,
  Heading2,
  Image as ImageIcon,
  Italic,
  KeyRound,
  Layers,
  Link2,
  List,
  ListOrdered,
  Lock,
  Map as MapIcon,
  Maximize,
  Maximize2,
  Minimize2,
  MoreVertical,
  Move,
  Palette,
  Pencil,
  Pin,
  Plus,
  Redo2,
  Replace,
  RotateCcw,
  RotateCw,
  Save,
  Scan,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Sigma,
  Square,
  Trash2,
  Underline,
  Undo2,
  Unlink,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  classifyEmbedUrl,
  extractYouTubeId,
  isSafeHttpUrl,
  sanitizeHtmlSafe,
} from '../../shared/domainLogic';
import { isTextEditingElement, matchesShortcut } from '../../shared/shortcuts';
import {
  NOTES_ZOOM_DEFAULT,
  NOTES_ZOOM_MAX,
  NOTES_ZOOM_MIN,
  NOTES_ZOOM_STEP,
} from '../../shared/zoomEngine';
import { useLocalSurfaceZoom } from '../hooks/useLocalSurfaceZoom';
import {
  classifyClipboardPaste,
  resolvePasteSlotsInHtml,
  buildPasteDebugSummary,
  type PasteImageSlot,
  type RichHtmlParseResult,
  type SlotResolution,
} from '../../shared/chatgptPasteEngine';
import {
  detectCompletedMathAtCursor,
  formatLatexWithDelimiters,
  isStandaloneMathExpression,
  normalizeLatexSource,
  processPastedClipboard,
  renderLatexToHtml,
  validateLatex,
} from '../../shared/intelligentPaste';
import {
  clientPointToCanvasLogical,
  computeRegionExclusionBands,
  extractNoteHeadings,
  hasMeaningfulHtmlContent,
  normalizeImageCrop,
  normalizeNoteDocument,
  NOTE_CANVAS_PADDING,
  resolveNoteContentBounds,
  resolveNoteImageSource,
  resolveObjectDisplayTitle,
  resolveValidWritingPlacement,
  shouldShowSecondaryNoteTitle,
  validateNoteFolderBoundary,
  validateNoteRecordBoundary,
  type CanvasRectBox,
} from '../../shared/noteLayout';
import {
  buildSafeWebLinkHtml,
  formatLinkHostLabel,
  parseSafeWebUrl,
} from '../../shared/webLinks';
import { parseYouTubeInput, resolveYouTubeOpenUrl } from '../../shared/youtube';
import type { MoveToSafeAnalysis } from '../../shared/securityTypes';
import type {
  EmbedPresentation,
  ManagedFileRecord,
  NoteBoxDisplayMode,
  NoteCanvasObject,
  NoteDocumentPayload,
  NoteFolder,
  NoteImageAlign,
  NoteImageWrapMode,
  NoteLinkPresentation,
  NoteObjectPlacement,
  NoteRecord,
  NoteWritingRegion,
} from '../../shared/types';
import { api } from '../api';
import { AuthenticatedFileViewerModal, type AuthenticatedFileViewerFile } from '../components/AuthenticatedFileViewerModal';
import { AuthenticatedImg } from '../components/AuthenticatedMedia';
import {
  PROCURATOR_NOTE_DRAG_MIME,
  serializeNoteDragPayload,
} from '../../shared/componentNoteIntegration';
import { EntityLinksBar } from '../components/EntityLinksBar';
import { BlocLinkPickerWidget } from '../components/bloc/BlocLinkPickerWidget';
import { NoteLinkedComponentsBar } from '../components/tools/NoteLinkedComponentsBar';
import { HexColorPickerModal } from '../components/HexColorPickerModal';
import { NoteExportDialog } from '../components/NoteExportDialog';
import { NoteImageCropModal } from '../components/NoteImageCropModal';
import {
  ExclusionBandSpacers,
  isPointTargetingExistingText,
  placeCaretInsideEditable,
  useNoteCanvasLayout,
  type PendingWritingRegion,
} from '../components/NoteWritingSurface';
import { SafeNotesWorkspace } from '../components/SafeNotesWorkspace';
import { YouTubeEmbedPlayer } from '../components/YouTubeEmbedPlayer';
import { useDragDrop } from '../context/DragDropContext';
import { useProcurator } from '../context/ProcuratorContext';
import {
  classifyFileLoadError,
  downloadProtectedFile,
  loadImageNaturalDimsAuthorized,
} from '../services/authenticatedFiles';
import { copyUrlToClipboard, openExternalWebUrl } from '../services/externalLinks';
import {
  clearNoteImageHydrationCache,
  copyNoteImageToClipboard,
  hydrateProtectedImagesInContainer,
  importRemoteNoteImageByUrl,
  logPasteDebug,
  readDehydratedCleanHtml,
  snapshotClipboardDataSync,
  uploadNotePasteImages,
  uploadSingleNoteImageFile,
} from '../services/noteClipboard';

type SidebarFilter = 'all' | 'pinned' | 'recent' | 'uncategorized' | string;

type ResizeDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: Array<{ dir: ResizeDir; className: string; cursor: string }> = [
  { dir: 'nw', className: '-top-1.5 -left-1.5', cursor: 'nwse-resize' },
  { dir: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { dir: 'ne', className: '-top-1.5 -right-1.5', cursor: 'nesw-resize' },
  { dir: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2', cursor: 'ew-resize' },
  { dir: 'se', className: '-bottom-1.5 -right-1.5', cursor: 'nwse-resize' },
  { dir: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2', cursor: 'ns-resize' },
  { dir: 'sw', className: '-bottom-1.5 -left-1.5', cursor: 'nesw-resize' },
  { dir: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2', cursor: 'ew-resize' },
];

function downloadBlob(content: string | Blob, filename: string, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

class NoteBlockErrorBoundary extends React.Component<
  {
    blockId: string;
    blockKind: string;
    onRelinkImage?: () => void;
    children: React.ReactNode;
  },
  { hasError: boolean; message: string; retryKey: number }
> {
  constructor(props: {
    blockId: string;
    blockKind: string;
    onRelinkImage?: () => void;
    children: React.ReactNode;
  }) {
    super(props);
    this.state = { hasError: false, message: '', retryKey: 0 };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || 'Block failed to render cleanly.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('[NotesModule][BlockErrorBoundary]', {
      component: 'NoteBlockErrorBoundary',
      operation: `render:${this.props.blockKind}`,
      blockId: this.props.blockId,
      message: error?.message || 'Unknown block render error',
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="rounded-lg border p-3 text-xs space-y-2 my-2"
          style={{
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderColor: 'var(--pr-warning)',
            color: 'var(--pr-text-primary)',
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-heading)' }}>
            <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
            Block could not be displayed ({this.props.blockKind})
          </div>
          <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            {this.state.message} Its saved data has been preserved so the rest of your note stays usable.
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => this.setState((s) => ({ hasError: false, message: '', retryKey: s.retryKey + 1 }))}
              className="pr-btn py-1 px-2.5 text-[11px]"
            >
              Retry
            </button>
            {this.props.onRelinkImage && (
              <button
                type="button"
                onClick={this.props.onRelinkImage}
                className="pr-btn pr-btn-primary py-1 px-2.5 text-[11px]"
              >
                Relink Image
              </button>
            )}
          </div>
        </div>
      );
    }
    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
  }
}

export const NotesModule: React.FC = () => {
  const {
    activeEntityId,
    currentLocation,
    navigate,
    updateCurrentLocation,
    registerUnsavedGuard,
    preferences,
    updatePreferences,
    dataRevision,
    bumpDataRevision,
    setRecycleBinOpen,
    securityStatus,
    vaultLocked,
    unlockVault,
    lockVault,
    lockApp,
    registerBeforeLockHook,
    confirmDeletion,
    toast,
  } = useProcurator();
  const { activeSession, startDragSession, endDragSession } = useDragDrop();

  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [notesLoadStatus, setNotesLoadStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null);
  const [staleSelectionNotice, setStaleSelectionNotice] = useState<string | null>(null);
  const [embedInsertAsInlineLink, setEmbedInsertAsInlineLink] = useState(false);
  const [embedPreviewFailedIds, setEmbedPreviewFailedIds] = useState<Record<string, boolean>>({});
  const [failedExternalLinkBanner, setFailedExternalLinkBanner] = useState<{ url: string; message: string } | null>(null);
  const [hoveredWebLink, setHoveredWebLink] = useState<{
    anchorEl: HTMLAnchorElement;
    editorEl: HTMLElement | null;
    href: string;
    label: string;
    left: number;
    top: number;
  } | null>(null);
  const [editingWebLink, setEditingWebLink] = useState<{
    anchorEl: HTMLAnchorElement;
    editorEl: HTMLElement | null;
    url: string;
    label: string;
  } | null>(null);
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>(
    currentLocation.params?.folder || 'all'
  );
  const [safeNotesViewOpen, setSafeNotesViewOpen] = useState(
    currentLocation.params?.safeVault === '1'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [activeNoteId, setActiveNoteId] = useState<string | null>(activeEntityId);
  const [renameFolderTarget, setRenameFolderTarget] = useState<NoteFolder | null>(null);
  const [renameFolderVal, setRenameFolderVal] = useState('');
  const [moveFolderTarget, setMoveFolderTarget] = useState<NoteFolder | null>(null);
  const [moveFolderParentId, setMoveFolderParentId] = useState<string>('');
  const [folderMenuState, setFolderMenuState] = useState<{ folder: NoteFolder; x: number; y: number } | null>(null);
  const [showArchivedFolders, setShowArchivedFolders] = useState(false);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<{ folder: NoteFolder; noteCount: number } | null>(null);

  // Move to Safe Notes state
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [moveAnalysis, setMoveAnalysis] = useState<MoveToSafeAnalysis | null>(null);
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveStrategy, setMoveStrategy] = useState<'move_closure' | 'detach_copy'>('move_closure');
  const [movePin, setMovePin] = useState('');
  const [movePassphrase, setMovePassphrase] = useState('');
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);

  // Local editor draft state
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDoc, setDraftDoc] = useState<NoteDocumentPayload>({
    schemaVersion: 2,
    flowHtml: '',
    writingRegions: [],
    objects: [],
    canvasWidth: 1120,
    canvasHeight: 760,
  });
  const [pendingWritingRegion, setPendingWritingRegion] = useState<PendingWritingRegion | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving'>('saved');
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;
  const [externalConflictNote, setExternalConflictNote] = useState<NoteRecord | null>(null);
  const [selectedObjId, setSelectedObjId] = useState<string | null>(null);
  const [boxSettingsObjId, setBoxSettingsObjId] = useState<string | null>(null);
  const [editedBoxIds, setEditedBoxIds] = useState<Set<string>>(new Set());

  const [zoom, setZoom] = useState<number>(preferences.notesDefaultZoom || 100);
  const [showGrid, setShowGrid] = useState<boolean>(preferences.notesShowGrid);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(preferences.notesSnapToGrid);
  const [isFullscreenNotes, setIsFullscreenNotes] = useState<boolean>(false);
  const [isDistractionFree, setIsDistractionFree] = useState<boolean>(false);

  // Image manipulation, Undo/Redo, Canvas Navigation & Export controls
  const [activeResizeDims, setActiveResizeDims] = useState<{ id: string; w: number; h: number } | null>(null);
  const [cropTargetObjId, setCropTargetObjId] = useState<string | null>(null);
  const [previewImageObj, setPreviewImageObj] = useState<NoteCanvasObject | null>(null);
  const [linkedFileViewerTarget, setLinkedFileViewerTarget] = useState<AuthenticatedFileViewerFile | null>(null);
  const [dropHighlight, setDropHighlight] = useState(false);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findMatches, setFindMatches] = useState<Array<{ label: string; y: number; objId?: string; el?: HTMLElement }>>([]);
  const [findCursor, setFindCursor] = useState(0);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [marqueeSelectMode, setMarqueeSelectMode] = useState(false);
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [selectedAreaRect, setSelectedAreaRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [visibleViewportRect, setVisibleViewportRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const toggleFullscreenNotes = useCallback((forceState?: boolean) => {
    setIsFullscreenNotes((prev) => {
      const next = typeof forceState === 'boolean' ? forceState : !prev;
      if (!next) setIsDistractionFree(false);
      const desktop = (window as unknown as { procuratorDesktop?: { isDesktop?: boolean; setFullscreen?: (v: boolean) => Promise<void> } }).procuratorDesktop;
      if (desktop?.isDesktop && typeof desktop.setFullscreen === 'function') {
        void desktop.setFullscreen(next).catch(() => {});
      }
      return next;
    });
  }, []);

  // Modals
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');

  const [mathModalOpen, setMathModalOpen] = useState(false);
  const [mathLatex, setMathLatex] = useState('');
  const [mathDisplayMode, setMathDisplayMode] = useState(false);
  const [mathAlign, setMathAlign] = useState<'left' | 'center' | 'right'>('center');
  const [editingMathEl, setEditingMathEl] = useState<HTMLElement | null>(null);
  const [mathSuggestion, setMathSuggestion] = useState<{
    formattedHtml: string;
    plainTextHtml: string;
    rawText: string;
    targetEl: HTMLDivElement;
    savedRange: Range | null;
    count: number;
    invalidCount: number;
    hasRichMarkdown: boolean;
    previewMode: 'formatted' | 'raw';
    pasteContext?: {
      parsed: RichHtmlParseResult;
      previewUrls: string[];
      unmatchedFiles: File[];
      types: string[];
      htmlLength: number;
      fileCount: number;
    };
  } | null>(null);
  const plainPasteNextRef = useRef(false);

  const [selectedInlineImage, setSelectedInlineImage] = useState<{
    fileId: string;
    alt: string;
    naturalWidth?: number;
    naturalHeight?: number;
    el: HTMLImageElement;
    rect: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const [imageMenuState, setImageMenuState] = useState<
    | {
        kind: 'inline';
        fileId: string;
        alt: string;
        naturalWidth?: number;
        naturalHeight?: number;
        el: HTMLImageElement;
        x: number;
        y: number;
      }
    | { kind: 'canvas'; obj: NoteCanvasObject; x: number; y: number }
    | null
  >(null);
  const [clipboardErrorBanner, setClipboardErrorBanner] = useState<{
    message: string;
    fileId?: string | null;
    fileName?: string;
  } | null>(null);
  const [pasteImportState, setPasteImportState] = useState<{
    pasteId: string;
    noteId: string;
    completed: number;
    total: number;
    controller: AbortController;
  } | null>(null);
  const [unmatchedFilesPrompt, setUnmatchedFilesPrompt] = useState<{
    noteId: string;
    files: File[];
    targetEl: HTMLElement | null;
  } | null>(null);

  const [embedModalOpen, setEmbedModalOpen] = useState(false);
  const [embedUrl, setEmbedUrl] = useState('');
  const [embedTitle, setEmbedTitle] = useState('');
  const [embedPresentation, setEmbedPresentation] = useState<EmbedPresentation>('embed');

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkPresentation, setLinkPresentation] = useState<NoteLinkPresentation>('card');

  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportSnapshotDoc, setExportSnapshotDoc] = useState<NoteDocumentPayload | null>(null);
  const [colorPickerTarget, setColorPickerTarget] = useState<{
    objId: string;
    field: 'bgColor' | 'borderColor';
    current: string;
  } | null>(null);

  const [deleteGuardNote, setDeleteGuardNote] = useState<{ id: string; message: string } | null>(null);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [noteBulkMode, setNoteBulkMode] = useState(false);
  const [bulkNoteFolderOpen, setBulkNoteFolderOpen] = useState(false);
  const [bulkNoteTargetFolderId, setBulkNoteTargetFolderId] = useState('');

  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const flowEditorRef = useRef<HTMLDivElement | null>(null);
  const activeEditorElRef = useRef<HTMLElement | null>(null);
  const savedSelectionRef = useRef<Range | null>(null);
  const regionEditorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hydratedRegionTokensRef = useRef<Map<string, string>>(new Map());
  const pendingFocusRegionIdRef = useRef<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const slotAttachInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetObjIdRef = useRef<string | null>(null);
  const loadedNoteIdRef = useRef<string | null>(null);
  const activeHydrationKeyRef = useRef<string>('none');
  const activeNoteIdRef = useRef<string | null>(activeNoteId);

  useLocalSurfaceZoom({
    containerRef: canvasScrollRef,
    zoom,
    setZoom,
    min: NOTES_ZOOM_MIN,
    max: NOTES_ZOOM_MAX,
    defaultZoom: NOTES_ZOOM_DEFAULT,
    step: NOTES_ZOOM_STEP,
    mountKey: `${activeNoteId || 'none'}:${safeNotesViewOpen ? 'safe' : 'gen'}`,
    anchorScroll: true,
    enableKeyboard: true,
  });
  const pasteImportRef = useRef(pasteImportState);
  const failedPasteSlotsRef = useRef<Map<string, { slot: PasteImageSlot; editorEl: HTMLElement }>>(new Map());
  const pendingAttachPlaceholderRef = useRef<{
    placeholderEl: HTMLElement;
    slotId: string;
    editorEl: HTMLElement | null;
  } | null>(null);
  const noteUndoStackRef = useRef<NoteDocumentPayload[]>([]);
  const noteRedoStackRef = useRef<NoteDocumentPayload[]>([]);
  const lastUndoTextAtRef = useRef<number>(0);
  const marqueeDragRef = useRef<{ x: number; y: number } | null>(null);
  const pendingScrollRestoreRef = useRef<{ noteId: string; scrollTop: number; scrollLeft: number } | null>(null);

  // Drag/resize interaction ref
  const interactionRef = useRef<{
    type: 'drag' | 'resize';
    objId: string;
    dir?: ResizeDir;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    pushedUndo?: boolean;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setNotesLoadError(null);
    try {
      const [rawNoteList, rawFolderList] = await Promise.all([
        api.get<NoteRecord[]>('/api/notes'),
        api.get<NoteFolder[]>('/api/notes/folders'),
      ]);
      const validNotes = Array.isArray(rawNoteList)
        ? rawNoteList
            .map((item) => validateNoteRecordBoundary(item))
            .filter((item): item is NoteRecord => item !== null)
        : [];
      const validFolders = Array.isArray(rawFolderList)
        ? rawFolderList
            .map((item) => validateNoteFolderBoundary(item))
            .filter((item): item is NoteFolder => item !== null)
        : [];

      setNotes(validNotes);
      setFolders(validFolders);
      setNotesLoadStatus('ready');
      setActiveNoteId((curr) => {
        if (curr && validNotes.some((n) => n.id === curr)) {
          setStaleSelectionNotice(null);
          return curr;
        }
        if (curr && validNotes.length > 0) {
          setStaleSelectionNotice('The previously selected note is no longer available. Opened another note safely.');
        }
        return validNotes[0]?.id || null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load notes';
      setNotesLoadError(msg);
      // Never overwrite an already-loaded workspace with empty defaults when a refresh fails
      setNotesLoadStatus((prev) => (prev === 'ready' ? 'ready' : 'failed'));
      toast(msg, 'error');
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll, dataRevision]);

  useEffect(() => {
    if (!folderMenuState) return;
    const close = () => setFolderMenuState(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFolderMenuState(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [folderMenuState]);

  useEffect(() => {
    if (currentLocation.moduleId !== 'notes') return;
    if (currentLocation.params?.safeVault === '1') {
      setSafeNotesViewOpen(true);
      return;
    }
    setSafeNotesViewOpen(false);
    if (currentLocation.params?.folder) {
      setSidebarFilter(currentLocation.params.folder);
    } else if (!currentLocation.entityId) {
      setSidebarFilter('all');
    }
    const targetNoteId = currentLocation.entityId || currentLocation.params?.noteId || null;
    if (targetNoteId) {
      setActiveNoteId(targetNoteId);
    }
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.entityId, currentLocation.params]);

  // Enforce vaultLockOnLeave when navigating away from NotesModule entirely
  const vaultLockOnLeaveRef = useRef(false);
  const vaultLockedRef = useRef(true);
  useEffect(() => {
    vaultLockOnLeaveRef.current = Boolean(securityStatus?.config.vaultLockOnLeave);
    vaultLockedRef.current = vaultLocked;
  }, [securityStatus?.config.vaultLockOnLeave, vaultLocked]);

  useEffect(() => {
    return () => {
      if (vaultLockOnLeaveRef.current && !vaultLockedRef.current) {
        lockVault().catch(() => {});
      }
    };
  }, [lockVault]);

  const exitSafeNotesView = useCallback(() => {
    setSafeNotesViewOpen(false);
    if (securityStatus?.config.vaultLockOnLeave && !vaultLocked) {
      lockVault().catch(() => {});
    }
  }, [lockVault, securityStatus?.config.vaultLockOnLeave, vaultLocked]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || null,
    [notes, activeNoteId]
  );

  useEffect(() => {
    activeNoteIdRef.current = activeNoteId;
  }, [activeNoteId]);

  useEffect(() => {
    pasteImportRef.current = pasteImportState;
  }, [pasteImportState]);

  useEffect(() => {
    if (!imageMenuState) return;
    const close = () => setImageMenuState(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setImageMenuState(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [imageMenuState]);

  useEffect(() => {
    return () => {
      pasteImportRef.current?.controller.abort();
      clearNoteImageHydrationCache();
    };
  }, []);

  // Hydrate editor whenever activeNote switches or refreshes from server
  useEffect(() => {
    if (!activeNote) {
      loadedNoteIdRef.current = null;
      return;
    }
    const nextKey = `${activeNote.id}:${activeNote.revision}`;
    if (loadedNoteIdRef.current !== nextKey) {
      const switchedNote = activeHydrationKeyRef.current !== activeNote.id;
      // Never overwrite active unsaved human typing when an external update (e.g. Violet MCP) arrives!
      if (!switchedNote && saveStateRef.current === 'dirty') {
        setExternalConflictNote(activeNote);
        return;
      }
      setExternalConflictNote(null);
      loadedNoteIdRef.current = nextKey;
      activeHydrationKeyRef.current = activeNote.id;
      const normalized = normalizeNoteDocument(activeNote.document);
      setDraftTitle(activeNote.title);
      setDraftDoc(normalized);
      setSaveState('saved');
      setSelectedObjId(null);
      setBoxSettingsObjId(null);
      setEditedBoxIds(new Set());
      if (switchedNote) {
        if (pasteImportRef.current && pasteImportRef.current.noteId !== activeNote.id) {
          pasteImportRef.current.controller.abort();
          setPasteImportState(null);
        }
        setSelectedInlineImage(null);
        setImageMenuState(null);
        setClipboardErrorBanner(null);
        setUnmatchedFilesPrompt(null);
        failedPasteSlotsRef.current.clear();
        setPendingWritingRegion(null);
        hydratedRegionTokensRef.current.clear();
        activeEditorElRef.current = null;
        noteUndoStackRef.current = [];
        noteRedoStackRef.current = [];
        setCanUndo(false);
        setCanRedo(false);
        setFindOpen(false);
        setOutlineOpen(false);
        setSelectedAreaRect(null);
        // Restore per-note zoom & scroll offset (General Notes only)
        try {
          const savedView = localStorage.getItem(`pr_note_view_${activeNote.id}`);
          if (savedView) {
            const parsed = JSON.parse(savedView) as { zoom?: number; scrollTop?: number; scrollLeft?: number };
            if (typeof parsed.zoom === 'number' && parsed.zoom >= NOTES_ZOOM_MIN && parsed.zoom <= NOTES_ZOOM_MAX) {
              setZoom(parsed.zoom);
            }
            if (typeof parsed.scrollTop === 'number' || typeof parsed.scrollLeft === 'number') {
              pendingScrollRestoreRef.current = {
                noteId: activeNote.id,
                scrollTop: Math.max(0, Number(parsed.scrollTop) || 0),
                scrollLeft: Math.max(0, Number(parsed.scrollLeft) || 0),
              };
            }
          }
        } catch {
          // Ignore malformed local view cache
        }
      }
      if (flowEditorRef.current) {
        const clean = sanitizeHtmlSafe(normalized.flowHtml || '');
        const existingDehydrated = readDehydratedCleanHtml(flowEditorRef.current);
        if (switchedNote || existingDehydrated !== clean) {
          flowEditorRef.current.innerHTML = clean;
        }
        void hydrateProtectedImagesInContainer(flowEditorRef.current);
      }
      if (pendingScrollRestoreRef.current?.noteId === activeNote.id) {
        const pending = pendingScrollRestoreRef.current;
        pendingScrollRestoreRef.current = null;
        requestAnimationFrame(() => {
          if (canvasScrollRef.current) {
            canvasScrollRef.current.scrollTop = pending.scrollTop;
            canvasScrollRef.current.scrollLeft = pending.scrollLeft;
          }
        });
      }
    }
  }, [activeNote]);

  // Re-hydrate authorized inline images across mounted editors whenever regions/objects re-render
  useEffect(() => {
    if (!activeNote || safeNotesViewOpen) return;
    if (flowEditorRef.current) {
      void hydrateProtectedImagesInContainer(flowEditorRef.current);
    }
    regionEditorRefs.current.forEach((el) => {
      void hydrateProtectedImagesInContainer(el);
    });
    if (canvasRef.current) {
      canvasRef.current.querySelectorAll('[data-textbox-id]').forEach((boxEl) => {
        void hydrateProtectedImagesInContainer(boxEl as HTMLElement);
      });
    }
  }, [activeNote, safeNotesViewOpen, draftDoc.writingRegions, draftDoc.objects]);

  // Keep `.pr-inline-img-selected` highlight synchronized solely in live DOM (stripped on dehydrate/save)
  useEffect(() => {
    const imgEl = selectedInlineImage?.el;
    if (!imgEl || !imgEl.isConnected) return;
    imgEl.classList.add('pr-inline-img-selected');
    return () => {
      imgEl.classList.remove('pr-inline-img-selected');
    };
  }, [selectedInlineImage]);

  // Persist General Note zoom/scroll locally per note (never triggered when Safe Vault is active)
  useEffect(() => {
    if (!activeNote || safeNotesViewOpen) return;
    try {
      const el = canvasScrollRef.current;
      localStorage.setItem(
        `pr_note_view_${activeNote.id}`,
        JSON.stringify({
          zoom,
          scrollTop: el ? el.scrollTop : 0,
          scrollLeft: el ? el.scrollLeft : 0,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [activeNote, safeNotesViewOpen, zoom]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (sidebarFilter === 'pinned' && !n.pinned) return false;
      if (sidebarFilter === 'uncategorized' && n.folderId !== null) return false;
      if (
        sidebarFilter !== 'all' &&
        sidebarFilter !== 'pinned' &&
        sidebarFilter !== 'recent' &&
        sidebarFilter !== 'uncategorized' &&
        n.folderId !== sidebarFilter
      ) {
        return false;
      }
      if (
        q &&
        !n.title.toLowerCase().includes(q) &&
        !n.plainTextExcerpt.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [notes, sidebarFilter, searchQuery]);

  const collectCommittedWritingRegions = useCallback(
    (sourceDoc: NoteDocumentPayload): NoteWritingRegion[] => {
      const committed = (sourceDoc.writingRegions || []).map((r) => {
        const el = regionEditorRefs.current.get(r.id);
        const htmlContent = el ? readDehydratedCleanHtml(el) : sanitizeHtmlSafe(r.htmlContent || '');
        return { ...r, htmlContent };
      });
      if (pendingWritingRegion && !committed.some((r) => r.id === pendingWritingRegion.id)) {
        const el = regionEditorRefs.current.get(pendingWritingRegion.id);
        const htmlContent = el ? readDehydratedCleanHtml(el) : '';
        if (hasMeaningfulHtmlContent(htmlContent)) {
          committed.push({
            id: pendingWritingRegion.id,
            x: pendingWritingRegion.x,
            y: pendingWritingRegion.y,
            width: pendingWritingRegion.width,
            htmlContent,
            createdAt: new Date().toISOString(),
          });
        }
      }
      return committed.filter((r) => hasMeaningfulHtmlContent(r.htmlContent));
    },
    [pendingWritingRegion]
  );

  const saveCurrentNote = useCallback(
    async (overrideTitle?: string, overrideDoc?: NoteDocumentPayload, forceOverwrite = false) => {
      if (!activeNote) return;
      setSaveState('saving');
      const flowHtml = flowEditorRef.current
        ? readDehydratedCleanHtml(flowEditorRef.current)
        : draftDoc.flowHtml;
      const baseDoc = overrideDoc || draftDoc;
      const writingRegions = overrideDoc
        ? overrideDoc.writingRegions || []
        : collectCommittedWritingRegions(baseDoc);
      const docToSave: NoteDocumentPayload = normalizeNoteDocument({
        ...baseDoc,
        flowHtml: overrideDoc ? overrideDoc.flowHtml : flowHtml,
        writingRegions,
      });
      try {
        const payload: Record<string, unknown> = {
          title: overrideTitle !== undefined ? overrideTitle : draftTitle,
          document: docToSave,
          editedBoxIds: Array.from(editedBoxIds),
        };
        if (!forceOverwrite) {
          payload.expectedRevision = activeNote.revision;
        }
        const updatedRaw = await api.put<NoteRecord>(`/api/notes/${activeNote.id}`, payload);
        const updated = validateNoteRecordBoundary(updatedRaw);
        if (!updated) {
          throw new Error('Server returned an unexpected note response while saving.');
        }
        loadedNoteIdRef.current = `${updated.id}:${updated.revision}`;
        setExternalConflictNote(null);
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        setDraftDoc(normalizeNoteDocument(updated.document));
        setEditedBoxIds(new Set());
        setSaveState('saved');
      } catch (err) {
        setSaveState('dirty');
        const httpErr = err as { status?: number; payload?: { latest?: NoteRecord } };
        if (httpErr?.status === 409) {
          const latestCandidate = httpErr.payload?.latest ? validateNoteRecordBoundary(httpErr.payload.latest) : null;
          setExternalConflictNote(latestCandidate || activeNote);
          toast('This note was updated elsewhere. Your edits are preserved — choose Keep My Edits or Reload Latest.', 'warning');
          return;
        }
        toast(err instanceof Error ? err.message : 'Save failed', 'error');
      }
    },
    [activeNote, draftDoc, draftTitle, editedBoxIds, collectCommittedWritingRegions, toast]
  );

  // Debounced autosave (pauses cleanly while multi-image paste import or external conflict is active)
  useEffect(() => {
    if (saveState !== 'dirty' || !activeNote || pasteImportState || externalConflictNote) return;
    const timer = setTimeout(() => {
      saveCurrentNote();
    }, 900);
    return () => clearTimeout(timer);
  }, [saveState, activeNote, pasteImportState, externalConflictNote, saveCurrentNote]);

  // Flush unsaved ordinary note draft cleanly before Application Lock engages
  useEffect(() => {
    return registerBeforeLockHook(async () => {
      if (saveState === 'dirty' && activeNote) {
        await saveCurrentNote();
      }
    });
  }, [activeNote, registerBeforeLockHook, saveCurrentNote, saveState]);

  // Register Unsaved Changes Guard so Explorer Back/Forward/Up never silently discards edits
  useEffect(() => {
    if (saveState !== 'dirty' || !activeNote || safeNotesViewOpen) return;
    return registerUnsavedGuard({
      id: `note-unsaved-${activeNote.id}`,
      title: 'Unsaved Note Edits',
      message: `Save your latest changes to "${draftTitle || activeNote.title}" before leaving this note?`,
      shouldBlock: (next) => !(next && next.moduleId === 'notes' && next.entityId === activeNote.id),
      onSave: async () => {
        await saveCurrentNote();
      },
      onDiscard: () => {
        setSaveState('saved');
      },
    });
  }, [saveState, activeNote, safeNotesViewOpen, draftTitle, registerUnsavedGuard, saveCurrentNote]);

  // Publish dynamic ID-backed breadcrumbs for Notes (never exposes Safe Notes titles!)
  useEffect(() => {
    if (currentLocation.moduleId !== 'notes') return;
    if (safeNotesViewOpen) {
      updateCurrentLocation({
        breadcrumbs: [
          { id: 'home', label: 'Home', moduleId: 'home' },
          { id: 'notes', label: 'Notes', moduleId: 'notes' },
          { id: 'safe-vault', label: 'Safe Notes', moduleId: 'notes', params: { safeVault: '1' } },
        ],
      });
      return;
    }

    const crumbs: Array<{
      id: string;
      label: string;
      moduleId: 'home' | 'notes';
      entityId?: string | null;
      params?: Record<string, string | null | undefined>;
    }> = [
      { id: 'home', label: 'Home', moduleId: 'home' },
      { id: 'notes', label: 'Notes', moduleId: 'notes' },
    ];

    const folderObj = activeNote?.folderId
      ? folders.find((f) => f.id === activeNote.folderId)
      : sidebarFilter !== 'all' &&
        sidebarFilter !== 'pinned' &&
        sidebarFilter !== 'recent' &&
        sidebarFilter !== 'uncategorized'
      ? folders.find((f) => f.id === sidebarFilter)
      : null;

    if (folderObj) {
      crumbs.push({
        id: `nfolder-${folderObj.id}`,
        label: folderObj.name,
        moduleId: 'notes',
        params: { folder: folderObj.id },
      });
    }

    if (activeNote) {
      if (activeNote.parentNoteId) {
        const parent = notes.find((n) => n.id === activeNote.parentNoteId);
        if (parent) {
          crumbs.push({
            id: `note-${parent.id}`,
            label: parent.title,
            moduleId: 'notes',
            entityId: parent.id,
            params: parent.folderId ? { folder: parent.folderId } : undefined,
          });
        }
      }
      crumbs.push({
        id: `note-${activeNote.id}`,
        label: draftTitle || activeNote.title,
        moduleId: 'notes',
        entityId: activeNote.id,
        params: activeNote.folderId ? { folder: activeNote.folderId } : undefined,
      });
    }

    updateCurrentLocation({ breadcrumbs: crumbs });
  }, [currentLocation.moduleId, safeNotesViewOpen, activeNote, draftTitle, folders, notes, sidebarFilter, updateCurrentLocation]);

  const openMoveToSafeModal = async () => {
    if (!activeNote) return;
    if (saveState === 'dirty') {
      await saveCurrentNote();
    }
    setMoveModalOpen(true);
    setMoveAnalysis(null);
    setMoveStrategy('move_closure');
    setMovePin('');
    setMovePassphrase('');
    setMoveError(null);
    setMoveLoading(true);
    try {
      const analysis = await api.get<MoveToSafeAnalysis>(`/api/vault/analyze-move/${activeNote.id}`);
      setMoveAnalysis(analysis);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Failed to inspect note dependencies');
    } finally {
      setMoveLoading(false);
    }
  };

  const executeMoveToSafe = async () => {
    if (!activeNote) return;
    setMoveError(null);
    setMoveBusy(true);
    try {
      if (vaultLocked) {
        if (!movePin.trim()) {
          setMoveError('Enter your Safe Notes PIN to unlock the vault before moving this note.');
          setMoveBusy(false);
          return;
        }
        await unlockVault(movePin.trim(), movePassphrase || undefined);
      }
      await api.post(`/api/vault/move-from-general/${activeNote.id}`, {
        strategy: moveStrategy,
      });
      setMoveModalOpen(false);
      setMovePin('');
      setMovePassphrase('');
      setMoveAnalysis(null);
      await loadAll();
      bumpDataRevision();
      toast('Note encrypted and moved into Safe Notes.', 'success');
      setSafeNotesViewOpen(true);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Could not move note into Safe Notes');
    } finally {
      setMoveBusy(false);
    }
  };

  const copyImageToClipboard = useCallback(
    async (obj: NoteCanvasObject, preserveOriginal = false) => {
      const res = await copyNoteImageToClipboard({
        fileId: obj.imageFileId || null,
        fallbackSrc: resolveNoteImageSource(obj),
        crop: obj.crop || null,
        preserveOriginal,
      });
      if (res.ok) {
        setClipboardErrorBanner(null);
        toast(
          preserveOriginal
            ? 'Copied original uncropped image to clipboard'
            : obj.crop
            ? 'Copied cropped image to clipboard'
            : 'Copied image to clipboard',
          'success'
        );
      } else {
        const msg = res.message || 'Could not copy image to clipboard.';
        setClipboardErrorBanner({
          message: msg,
          fileId: obj.imageFileId || null,
          fileName: obj.originalFileName || obj.title || 'image',
        });
        toast(msg, 'error');
      }
    },
    [toast]
  );

  const handleCopyInlineImage = useCallback(
    async (fileId: string, fallbackSrc?: string | null, alt?: string) => {
      const res = await copyNoteImageToClipboard({
        fileId,
        fallbackSrc,
      });
      if (res.ok) {
        setClipboardErrorBanner(null);
        toast('Copied image to clipboard', 'success');
      } else {
        const msg = res.message || 'Could not copy image to clipboard.';
        setClipboardErrorBanner({
          message: msg,
          fileId,
          fileName: alt || 'image',
        });
        toast(msg, 'error');
      }
    },
    [toast]
  );

  // Direct mouse drag & 8-handle resize listeners (zoom-accurate + aspect-ratio aware)
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (marqueeDragRef.current && canvasRef.current) {
        const cur = clientPointToCanvasLogical(
          e.clientX,
          e.clientY,
          canvasRef.current.getBoundingClientRect(),
          zoom
        );
        const start = marqueeDragRef.current;
        setMarqueeRect({
          x: Math.min(start.x, cur.x),
          y: Math.min(start.y, cur.y),
          width: Math.max(8, Math.abs(cur.x - start.x)),
          height: Math.max(8, Math.abs(cur.y - start.y)),
        });
        return;
      }

      const act = interactionRef.current;
      if (!act) return;
      const scale = zoom / 100;
      const dx = (e.clientX - act.startX) / scale;
      const dy = (e.clientY - act.startY) / scale;
      const snap = (v: number) => (snapToGrid ? Math.round(v / 20) * 20 : Math.round(v));

      setDraftDoc((prev) => {
        if (!act.pushedUndo) {
          act.pushedUndo = true;
          noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), normalizeNoteDocument(prev)];
          noteRedoStackRef.current = [];
          setCanUndo(true);
          setCanRedo(false);
        }
        return {
          ...prev,
          objects: prev.objects.map((o) => {
            if (o.id !== act.objId || o.locked) return o;
            if (act.type === 'drag') {
              return {
                ...o,
                placement: 'free',
                wrapMode: o.kind === 'image' ? 'free' : o.wrapMode,
                x: Math.max(0, snap(act.origX + dx)),
                y: Math.max(0, snap(act.origY + dy)),
              };
            }
            const isImg = o.kind === 'image';
            const minW = isImg ? 32 : 180;
            const minH = isImg ? 32 : 88;
            const dir = act.dir || 'se';
            const isCorner = dir === 'nw' || dir === 'ne' || dir === 'sw' || dir === 'se';
            const keepAspect = isImg && ((o.aspectLocked !== false) !== e.shiftKey) && isCorner;
            const ratio = act.origH > 0 ? act.origW / act.origH : 1;

            let x = act.origX;
            let y = act.origY;
            let w = act.origW;
            let h = act.origH;

            if (keepAspect) {
              const rawW = dir.includes('e') ? act.origW + dx : act.origW - dx;
              const rawH = dir.includes('s') ? act.origH + dy : act.origH - dy;
              const byWidth = Math.abs(rawW - act.origW) >= Math.abs(rawH * ratio - act.origW);
              if (byWidth) {
                w = Math.max(minW, snap(rawW));
                h = Math.max(minH, Math.round(w / ratio));
              } else {
                h = Math.max(minH, snap(rawH));
                w = Math.max(minW, Math.round(h * ratio));
              }
              if (dir.includes('w')) x = Math.max(0, act.origX + (act.origW - w));
              if (dir.includes('n')) y = Math.max(0, act.origY + (act.origH - h));
            } else {
              if (dir.includes('e')) w = Math.max(minW, snap(act.origW + dx));
              if (dir.includes('s')) h = Math.max(minH, snap(act.origH + dy));
              if (dir.includes('w')) {
                const nextW = Math.max(minW, snap(act.origW - dx));
                x = Math.max(0, act.origX + (act.origW - nextW));
                w = nextW;
              }
              if (dir.includes('n')) {
                const nextH = Math.max(minH, snap(act.origH - dy));
                y = Math.max(0, act.origY + (act.origH - nextH));
                h = nextH;
              }
            }
            setActiveResizeDims({ id: o.id, w: Math.round(w), h: Math.round(h) });
            return { ...o, x, y, width: Math.round(w), height: Math.round(h) };
          }),
        };
      });
      setSaveState('dirty');
    };

    const onMouseUp = () => {
      if (marqueeDragRef.current) {
        marqueeDragRef.current = null;
        setMarqueeSelectMode(false);
        setMarqueeRect((curr) => {
          if (curr && curr.width >= 20 && curr.height >= 20) {
            setSelectedAreaRect(curr);
            setExportModalOpen(true);
          }
          return null;
        });
      }
      if (interactionRef.current) {
        interactionRef.current = null;
        setActiveResizeDims(null);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'notes.fullscreen', preferences)) {
        e.preventDefault();
        toggleFullscreenNotes();
        return;
      }

      // Copy currently selected inline image or canvas image object with Ctrl+C / Cmd+C
      // only when no non-collapsed text/input selection is active
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        const activeEl = document.activeElement as HTMLElement | null;
        const isInputTextSelected =
          (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement) &&
          typeof activeEl.selectionStart === 'number' &&
          typeof activeEl.selectionEnd === 'number' &&
          activeEl.selectionEnd > activeEl.selectionStart;
        const domSelection = window.getSelection();
        const hasNonCollapsedText = Boolean(
          domSelection && !domSelection.isCollapsed && domSelection.toString().length > 0
        );

        if (!isInputTextSelected && !hasNonCollapsedText) {
          if (selectedInlineImage && selectedInlineImage.el.isConnected) {
            e.preventDefault();
            void handleCopyInlineImage(
              selectedInlineImage.fileId,
              selectedInlineImage.el.getAttribute('src'),
              selectedInlineImage.alt
            );
            return;
          }
          if (selectedObjId) {
            const targetObj = draftDoc.objects.find((o) => o.id === selectedObjId);
            if (targetObj?.kind === 'image') {
              e.preventDefault();
              void copyImageToClipboard(targetObj, false);
              return;
            }
          }
        }
      }

      if (e.key === 'Escape') {
        if (imageMenuState) {
          setImageMenuState(null);
          return;
        }
        if (previewImageObj) {
          setPreviewImageObj(null);
          return;
        }
        if (cropTargetObjId) {
          setCropTargetObjId(null);
          return;
        }
        if (exportModalOpen) {
          setExportModalOpen(false);
          return;
        }
        if (outlineOpen) {
          setOutlineOpen(false);
          return;
        }
        if (findOpen) {
          setFindOpen(false);
          return;
        }
        if (marqueeSelectMode) {
          marqueeDragRef.current = null;
          setMarqueeRect(null);
          setMarqueeSelectMode(false);
          return;
        }
        if (
          mathModalOpen ||
          embedModalOpen ||
          linkModalOpen ||
          folderModalOpen ||
          moveModalOpen ||
          Boolean(mathSuggestion) ||
          Boolean(colorPickerTarget)
        ) {
          return;
        }
        if (selectedInlineImage) {
          setSelectedInlineImage(null);
          return;
        }
        if (isDistractionFree) {
          setIsDistractionFree(false);
          return;
        }
        if (isFullscreenNotes) {
          toggleFullscreenNotes(false);
          return;
        }
        setSelectedObjId(null);
        setBoxSettingsObjId(null);
        setPendingWritingRegion(null);
        return;
      }

      // Note-level Undo/Redo when focused on canvas / non-text objects
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        if (!isTextEditingElement(e.target, e) && !isTextEditingElement(document.activeElement)) {
          e.preventDefault();
          if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
            const redoList = noteRedoStackRef.current;
            if (redoList.length > 0) {
              const nextDoc = redoList[redoList.length - 1];
              noteRedoStackRef.current = redoList.slice(0, -1);
              noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), normalizeNoteDocument(draftDoc)];
              setDraftDoc(nextDoc);
              if (flowEditorRef.current) {
                flowEditorRef.current.innerHTML = sanitizeHtmlSafe(nextDoc.flowHtml || '');
                void hydrateProtectedImagesInContainer(flowEditorRef.current);
              }
              hydratedRegionTokensRef.current.clear();
              setSelectedInlineImage(null);
              setCanUndo(noteUndoStackRef.current.length > 0);
              setCanRedo(noteRedoStackRef.current.length > 0);
              setSaveState('dirty');
            }
          } else {
            const undoList = noteUndoStackRef.current;
            if (undoList.length > 0) {
              const prevDoc = undoList[undoList.length - 1];
              noteUndoStackRef.current = undoList.slice(0, -1);
              noteRedoStackRef.current = [...noteRedoStackRef.current.slice(-59), normalizeNoteDocument(draftDoc)];
              setDraftDoc(prevDoc);
              if (flowEditorRef.current) {
                flowEditorRef.current.innerHTML = sanitizeHtmlSafe(prevDoc.flowHtml || '');
                void hydrateProtectedImagesInContainer(flowEditorRef.current);
              }
              hydratedRegionTokensRef.current.clear();
              setSelectedInlineImage(null);
              setCanUndo(noteUndoStackRef.current.length > 0);
              setCanRedo(noteRedoStackRef.current.length > 0);
              setSaveState('dirty');
            }
          }
          return;
        }
      }

      // Delete key removes a selected canvas box ONLY when NOT actively editing text inside an input/textarea/contentEditable
      if (e.key === 'Delete' && selectedObjId) {
        if (e.isComposing || isTextEditingElement(e.target, e) || isTextEditingElement(document.activeElement)) {
          return;
        }
        e.preventDefault();
        const target = draftDoc.objects.find((o) => o.id === selectedObjId);
        if (target?.kind === 'image') {
          void (async () => {
            const choice = await confirmDeletion({
              title: 'Delete Image from Note?',
              items: [{ name: target.title || target.altText || 'Note Image', kind: 'Image Object' }],
              consequences: ['Removes this image from the note canvas. You can still Undo immediately after.'],
              reversibleNote: 'Reversible via Undo in Notes.',
              allowSoftDelete: true,
              allowPermanentDelete: false,
              defaultMode: 'soft',
            });
            if (choice === 'cancel') return;
            noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), normalizeNoteDocument(draftDoc)];
            noteRedoStackRef.current = [];
            setCanUndo(true);
            setCanRedo(false);
            setDraftDoc((prev) => ({
              ...prev,
              objects: prev.objects.filter((o) => o.id !== selectedObjId),
            }));
            setSelectedObjId(null);
            setBoxSettingsObjId(null);
            setSaveState('dirty');
          })();
          return;
        }
        noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), normalizeNoteDocument(draftDoc)];
        noteRedoStackRef.current = [];
        setCanUndo(true);
        setCanRedo(false);
        setDraftDoc((prev) => ({
          ...prev,
          objects: prev.objects.filter((o) => o.id !== selectedObjId),
        }));
        setSelectedObjId(null);
        setBoxSettingsObjId(null);
        setSaveState('dirty');
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    zoom,
    snapToGrid,
    selectedObjId,
    selectedInlineImage,
    imageMenuState,
    handleCopyInlineImage,
    copyImageToClipboard,
    preferences,
    toggleFullscreenNotes,
    previewImageObj,
    cropTargetObjId,
    exportModalOpen,
    outlineOpen,
    findOpen,
    marqueeSelectMode,
    mathModalOpen,
    embedModalOpen,
    linkModalOpen,
    folderModalOpen,
    moveModalOpen,
    mathSuggestion,
    colorPickerTarget,
    isDistractionFree,
    isFullscreenNotes,
    draftDoc,
    confirmDeletion,
  ]);

  const createNote = async (folderId: string | null = null) => {
    try {
      const created = await api.post<NoteRecord>('/api/notes', {
        title: 'Untitled Note',
        folderId:
          folderId ??
          (sidebarFilter !== 'all' &&
          sidebarFilter !== 'pinned' &&
          sidebarFilter !== 'recent' &&
          sidebarFilter !== 'uncategorized'
            ? sidebarFilter
            : null),
      });
      setNotes((prev) => [created, ...prev]);
      setActiveNoteId(created.id);
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create note', 'error');
    }
  };

  const deleteNote = async (noteId: string, force = false) => {
    const targetNote = notes.find((n) => n.id === noteId);
    const targetTitle = targetNote?.title || 'Note';
    if (!force) {
      const folderName = targetNote?.folderId
        ? folders.find((f) => f.id === targetNote.folderId)?.name
        : 'Uncategorized';
      let linkedComponents: Array<{ componentId: string; name: string; category: string }> = [];
      try {
        linkedComponents = await api.get<Array<{ componentId: string; name: string; category: string }>>(
          `/api/notes/${encodeURIComponent(noteId)}/components`
        );
      } catch {
        linkedComponents = [];
      }
      const decision = await confirmDeletion({
        title: `Move "${targetTitle}" to Recycle Bin?`,
        items: [{ name: targetTitle, kind: targetNote?.parentNoteId ? 'Shared Child Note' : 'Note' }],
        associatedFolders: folderName ? [folderName] : [],
        linkedRecords:
          linkedComponents.length > 0
            ? linkedComponents.map((c) => `Tool/Component: ${c.name} (${c.category})`)
            : undefined,
        consequences: [
          'This note and its canvas layout/math objects will move to the Central Recycle Bin.',
          ...(linkedComponents.length > 0
            ? [
                `This note is linked to ${linkedComponents.length} tool/component${
                  linkedComponents.length === 1 ? '' : 's'
                }. Moving it to Trash hides it from those components until restored.`,
              ]
            : []),
          ...(targetNote?.parentNoteId
            ? ['This note is synced with a parent note box; shared references are checked safely before removal.']
            : []),
        ],
        reversibleNote: 'Reversible via Undo or Central Recycle Bin.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (decision === 'cancel') return;
    }
    try {
      const res = await api.del<{ historyId?: string }>(`/api/notes/${noteId}${force ? '?force=1' : ''}`);
      setDeleteGuardNote(null);
      setSelectedNoteIds((prev) => {
        const next = new Set(prev);
        next.delete(noteId);
        return next;
      });
      await loadAll();
      bumpDataRevision();
      toast(
        `Moved "${targetTitle}" to Recycle Bin`,
        'info',
        res?.historyId ? { historyId: res.historyId } : undefined
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete blocked';
      if (msg.includes('still linked from')) {
        setDeleteGuardNote({ id: noteId, message: msg });
      } else {
        toast(msg, 'error');
      }
    }
  };

  const handleBulkDeleteNotes = async () => {
    const targets = notes.filter((n) => selectedNoteIds.has(n.id));
    if (targets.length === 0) return;
    const decision = await confirmDeletion({
      title: `Move ${targets.length} Note${targets.length === 1 ? '' : 's'} to Recycle Bin?`,
      items: targets.map((n) => ({
        name: n.title,
        kind: n.parentNoteId ? 'Shared Child Note' : 'Note',
      })),
      consequences: [
        'Each note is safely checked for linked parent note references before moving to Recycle Bin.',
      ],
      reversibleNote: 'Reversible from the Central Recycle Bin.',
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (decision === 'cancel') return;
    let moved = 0;
    let blocked = 0;
    for (const t of targets) {
      try {
        await api.del(`/api/notes/${t.id}`);
        moved += 1;
      } catch {
        blocked += 1;
      }
    }
    setSelectedNoteIds(new Set());
    setNoteBulkMode(false);
    await loadAll();
    bumpDataRevision();
    toast(
      blocked > 0
        ? `Moved ${moved} note(s) to Recycle Bin; ${blocked} linked child note(s) require explicit detachment.`
        : `Moved ${moved} note(s) to Recycle Bin`,
      blocked > 0 ? 'warning' : 'info'
    );
  };

  const handleBulkMoveNotesFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const ids = Array.from(selectedNoteIds);
    if (ids.length === 0) return;
    for (const id of ids) {
      await api.put(`/api/notes/${id}`, { folderId: bulkNoteTargetFolderId || null });
    }
    setBulkNoteFolderOpen(false);
    setSelectedNoteIds(new Set());
    setNoteBulkMode(false);
    await loadAll();
    bumpDataRevision();
    toast(`Moved ${ids.length} note${ids.length === 1 ? '' : 's'}`, 'success');
  };

  const executeDeleteFolder = async (folder: NoteFolder) => {
    try {
      const res = await api.del<{ batchId?: string; summary?: string }>(`/api/notes/folders/${folder.id}`);
      if (sidebarFilter === folder.id) setSidebarFilter('all');
      setConfirmDeleteFolder(null);
      await loadAll();
      bumpDataRevision();
      toast(
        res?.summary || `Moved folder "${folder.name}" to Recycle Bin`,
        'info',
        res?.batchId ? { batchId: res.batchId } : undefined
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete folder', 'error');
    }
  };

  const handleRenameFolderSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFolderTarget || !renameFolderVal.trim()) return;
    try {
      await api.put(`/api/notes/folders/${renameFolderTarget.id}`, { name: renameFolderVal.trim() });
      setRenameFolderTarget(null);
      await loadAll();
      bumpDataRevision();
      toast('Folder renamed', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Rename failed', 'error');
    }
  };

  const handleMoveFolderSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveFolderTarget) return;
    try {
      await api.put(`/api/notes/folders/${moveFolderTarget.id}`, {
        parentId: moveFolderParentId || null,
      });
      setMoveFolderTarget(null);
      await loadAll();
      bumpDataRevision();
      toast('Folder moved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not move folder', 'error');
    }
  };

  const handleToggleFolderArchive = async (folder: NoteFolder) => {
    try {
      const next = !folder.archived;
      await api.put(`/api/notes/folders/${folder.id}`, { archived: next });
      await loadAll();
      bumpDataRevision();
      toast(next ? `Archived folder "${folder.name}"` : `Restored folder "${folder.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update folder', 'error');
    }
  };

  const isDescendantFolder = useCallback(
    (candidateId: string, rootId: string): boolean => {
      let cur: string | null | undefined = candidateId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        if (cur === rootId) return true;
        seen.add(cur);
        cur = folders.find((x) => x.id === cur)?.parentId ?? null;
      }
      return false;
    },
    [folders]
  );

  const syncActiveEditableRegion = (targetEl: HTMLElement | null) => {
    if (!targetEl) return;
    const regionId = targetEl.getAttribute('data-region-id');
    if (regionId) {
      const clean = readDehydratedCleanHtml(targetEl);
      if (pendingWritingRegion?.id === regionId) {
        if (hasMeaningfulHtmlContent(clean)) {
          const promoted: NoteWritingRegion = {
            id: pendingWritingRegion.id,
            x: pendingWritingRegion.x,
            y: pendingWritingRegion.y,
            width: pendingWritingRegion.width,
            htmlContent: clean,
            createdAt: new Date().toISOString(),
          };
          setPendingWritingRegion(null);
          setDraftDoc((prev) => ({
            ...prev,
            writingRegions: [...(prev.writingRegions || []), promoted],
          }));
          setSaveState('dirty');
        }
      } else {
        setDraftDoc((prev) => ({
          ...prev,
          writingRegions: (prev.writingRegions || []).map((r) =>
            r.id === regionId ? { ...r, htmlContent: clean } : r
          ),
        }));
        setSaveState('dirty');
      }
      return;
    }
    const boxObjId = targetEl.getAttribute('data-textbox-id');
    if (boxObjId) {
      const clean = readDehydratedCleanHtml(targetEl);
      updateObject(boxObjId, { htmlContent: clean }, true);
      return;
    }
    setSaveState('dirty');
  };

  const execFmt = (cmd: string, value?: string) => {
    const target = activeEditorElRef.current || flowEditorRef.current;
    if (target) {
      target.focus();
      document.execCommand(cmd, false, value);
      syncActiveEditableRegion(target);
      setSaveState('dirty');
    }
  };

  const getCurrentFlowAndRegionsDoc = useCallback((): NoteDocumentPayload => {
    const flowHtml = flowEditorRef.current
      ? readDehydratedCleanHtml(flowEditorRef.current)
      : draftDoc.flowHtml;
    const currentRegions = collectCommittedWritingRegions(draftDoc);
    return normalizeNoteDocument({
      ...draftDoc,
      flowHtml,
      writingRegions: currentRegions,
    });
  }, [draftDoc, collectCommittedWritingRegions]);

  const pushNoteUndoSnapshot = useCallback((snapshotDoc?: NoteDocumentPayload) => {
    const snap = normalizeNoteDocument(snapshotDoc || getCurrentFlowAndRegionsDoc());
    noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), snap];
    noteRedoStackRef.current = [];
    setCanUndo(true);
    setCanRedo(false);
  }, [getCurrentFlowAndRegionsDoc]);

  const undoNoteEdit = useCallback(() => {
    const list = noteUndoStackRef.current;
    if (list.length === 0) return;
    const prevDoc = list[list.length - 1];
    noteUndoStackRef.current = list.slice(0, -1);
    noteRedoStackRef.current = [...noteRedoStackRef.current.slice(-59), getCurrentFlowAndRegionsDoc()];
    setDraftDoc(prevDoc);
    if (flowEditorRef.current) {
      flowEditorRef.current.innerHTML = sanitizeHtmlSafe(prevDoc.flowHtml || '');
      void hydrateProtectedImagesInContainer(flowEditorRef.current);
    }
    hydratedRegionTokensRef.current.clear();
    setSelectedInlineImage(null);
    setCanUndo(noteUndoStackRef.current.length > 0);
    setCanRedo(noteRedoStackRef.current.length > 0);
    setSaveState('dirty');
  }, [getCurrentFlowAndRegionsDoc]);

  const redoNoteEdit = useCallback(() => {
    const list = noteRedoStackRef.current;
    if (list.length === 0) return;
    const nextDoc = list[list.length - 1];
    noteRedoStackRef.current = list.slice(0, -1);
    noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), getCurrentFlowAndRegionsDoc()];
    setDraftDoc(nextDoc);
    if (flowEditorRef.current) {
      flowEditorRef.current.innerHTML = sanitizeHtmlSafe(nextDoc.flowHtml || '');
      void hydrateProtectedImagesInContainer(flowEditorRef.current);
    }
    hydratedRegionTokensRef.current.clear();
    setSelectedInlineImage(null);
    setCanUndo(noteUndoStackRef.current.length > 0);
    setCanRedo(noteRedoStackRef.current.length > 0);
    setSaveState('dirty');
  }, [getCurrentFlowAndRegionsDoc]);

  const updateObject = (objId: string, patch: Partial<NoteCanvasObject>, markBodyEdited = false) => {
    setDraftDoc((prev) => ({
      ...prev,
      objects: prev.objects.map((o) => (o.id === objId ? { ...o, ...patch } : o)),
    }));
    if (markBodyEdited) {
      setEditedBoxIds((prev) => new Set(prev).add(objId));
    }
    setSaveState('dirty');
  };

  const addTextBox = () => {
    pushNoteUndoSnapshot();
    const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
    const obj: NoteCanvasObject = {
      id: crypto.randomUUID(),
      kind: 'textbox',
      placement: 'inline',
      x: 48 + (draftDoc.objects.length % 4) * 24,
      y: 80 + (draftDoc.objects.length % 4) * 24,
      width: 340,
      height: 170,
      autoHeight: true,
      layer: nextLayer,
      locked: false,
      displayMode: 'expanded',
      title: `Text Box ${draftDoc.objects.length + 1}`,
      htmlContent: '',
      sharedContentId: null,
      childNoteId: null,
    };
    setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, obj] }));
    setSelectedObjId(obj.id);
    setSaveState('dirty');
  };

  const measureImageNaturalDims = (src: string): Promise<{ w: number; h: number }> =>
    loadImageNaturalDimsAuthorized(src);

  const uploadAndInsertNoteImage = useCallback(
    async (
      file: File,
      dropPoint?: { x: number; y: number } | null,
      preloadedBytesPromise?: Promise<Uint8Array>
    ) => {
      if (!activeNote) return;
      const targetNoteId = activeNote.id;
      try {
        const res = await uploadSingleNoteImageFile(targetNoteId, file, undefined, preloadedBytesPromise);
        if (activeNoteIdRef.current !== targetNoteId) return;
        const dims =
          res.naturalWidth && res.naturalHeight
            ? { w: res.naturalWidth, h: res.naturalHeight }
            : await measureImageNaturalDims(res.url);
        if (activeNoteIdRef.current !== targetNoteId) return;
        const maxDisplayW = 540;
        const initW = dims.w > maxDisplayW ? maxDisplayW : dims.w;
        const initH = Math.max(32, Math.round((initW / dims.w) * dims.h));

        const stableId = crypto.randomUUID();
        pushNoteUndoSnapshot();
        setDraftDoc((prev) => {
          const nextLayer = prev.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
          const imgObj: NoteCanvasObject = {
            id: stableId,
            kind: 'image',
            placement: dropPoint ? 'free' : 'inline',
            wrapMode: dropPoint ? 'free' : 'inline',
            align: 'left',
            x: dropPoint ? Math.max(NOTE_CANVAS_PADDING, Math.round(dropPoint.x)) : 48,
            y: dropPoint ? Math.max(NOTE_CANVAS_PADDING, Math.round(dropPoint.y)) : 80,
            width: initW,
            height: initH,
            naturalWidth: dims.w,
            naturalHeight: dims.h,
            aspectLocked: true,
            rotation: 0,
            crop: null,
            layer: nextLayer,
            locked: false,
            displayMode: 'expanded',
            title: file.name || res.displayName || 'Image',
            altText: file.name || res.displayName || 'Note image',
            imageFileId: res.id,
            imageUrl: res.url,
            url: res.url,
            originalFileName: file.name || res.displayName,
            fileSizeBytes: res.sizeBytes,
          };
          return { ...prev, objects: [...prev.objects, imgObj] };
        });
        setSaveState('dirty');
        toast(`Inserted image "${file.name || res.displayName || 'Image'}"`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to upload image', 'error');
      }
    },
    [activeNote, pushNoteUndoSnapshot, toast]
  );

  const replaceNoteImage = useCallback(
    async (objId: string, file: File) => {
      if (!activeNote) return;
      const targetNoteId = activeNote.id;
      try {
        const res = await uploadSingleNoteImageFile(targetNoteId, file);
        if (activeNoteIdRef.current !== targetNoteId) return;
        const dims =
          res.naturalWidth && res.naturalHeight
            ? { w: res.naturalWidth, h: res.naturalHeight }
            : await measureImageNaturalDims(res.url);
        if (activeNoteIdRef.current !== targetNoteId) return;
        pushNoteUndoSnapshot();
        setDraftDoc((prev) => ({
          ...prev,
          objects: prev.objects.map((o) => {
            if (o.id !== objId) return o;
            const nextH = Math.max(32, Math.round((o.width / dims.w) * dims.h));
            return {
              ...o,
              title: file.name || res.displayName || o.title,
              altText: file.name || res.displayName || o.altText,
              imageFileId: res.id,
              imageUrl: res.url,
              url: res.url,
              originalFileName: file.name || res.displayName,
              fileSizeBytes: res.sizeBytes,
              naturalWidth: dims.w,
              naturalHeight: dims.h,
              height: nextH,
              crop: null,
            };
          }),
        }));
        setSaveState('dirty');
        toast('Replaced image cleanly', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Image replacement failed', 'error');
      }
    },
    [activeNote, pushNoteUndoSnapshot, toast]
  );

  const insertManagedImageObject = useCallback(
    async (fileId: string, filename: string, dropPoint?: { x: number; y: number } | null) => {
      const imageUrl = `/api/files/${fileId}/content`;
      const dims = await measureImageNaturalDims(imageUrl);
      const maxDisplayW = 540;
      const initW = dims.w > maxDisplayW ? maxDisplayW : dims.w;
      const initH = Math.max(32, Math.round((initW / dims.w) * dims.h));
      pushNoteUndoSnapshot();
      setDraftDoc((prev) => {
        const nextLayer = prev.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
        const imgObj: NoteCanvasObject = {
          id: crypto.randomUUID(),
          kind: 'image',
          placement: dropPoint ? 'free' : 'inline',
          wrapMode: dropPoint ? 'free' : 'inline',
          align: 'left',
          x: dropPoint ? Math.max(NOTE_CANVAS_PADDING, Math.round(dropPoint.x)) : 48,
          y: dropPoint ? Math.max(NOTE_CANVAS_PADDING, Math.round(dropPoint.y)) : 80,
          width: initW,
          height: initH,
          naturalWidth: dims.w,
          naturalHeight: dims.h,
          aspectLocked: true,
          rotation: 0,
          crop: null,
          layer: nextLayer,
          locked: false,
          displayMode: 'expanded',
          title: filename,
          altText: filename,
          imageFileId: fileId,
          imageUrl,
          url: imageUrl,
        };
        return { ...prev, objects: [...prev.objects, imgObj] };
      });
      setSaveState('dirty');
      toast(`Inserted "${filename}" onto note`, 'success');
    },
    [pushNoteUndoSnapshot, toast]
  );

  const deleteImageWithConfirm = useCallback(
    async (obj: NoteCanvasObject) => {
      const choice = await confirmDeletion({
        title: 'Delete Image from Note?',
        items: [{ name: obj.title || obj.altText || 'Image Object', kind: 'Image' }],
        consequences: ['Removes this image object from the note canvas.'],
        reversibleNote: 'Reversible via Notes Undo.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (choice === 'cancel') return;
      pushNoteUndoSnapshot();
      setDraftDoc((prev) => ({
        ...prev,
        objects: prev.objects.filter((o) => o.id !== obj.id),
      }));
      if (selectedObjId === obj.id) setSelectedObjId(null);
      setSaveState('dirty');
    },
    [confirmDeletion, pushNoteUndoSnapshot, selectedObjId]
  );

  const handleOpenExternalLink = useCallback(
    async (rawUrl: string) => {
      const res = await openExternalWebUrl(rawUrl);
      if (!res.opened) {
        const msg = res.message || 'Could not open external web link.';
        setFailedExternalLinkBanner({ url: res.url || rawUrl, message: msg });
        toast(msg, 'error');
      } else {
        setFailedExternalLinkBanner(null);
      }
    },
    [toast]
  );

  const addEmbedObject = (e: React.FormEvent) => {
    e.preventDefault();
    const rawInput = embedUrl.trim();
    const ytParsed = parseYouTubeInput(rawInput);
    const resolvedInputUrl = ytParsed ? resolveYouTubeOpenUrl(ytParsed) : rawInput;
    const checked = parseSafeWebUrl(resolvedInputUrl);
    if (!checked.ok) {
      toast(checked.message || 'Enter a valid http:// or https:// URL', 'warning');
      return;
    }

    if (embedInsertAsInlineLink) {
      const targetEl = activeEditorElRef.current || flowEditorRef.current;
      const anchorHtml = buildSafeWebLinkHtml(checked.href, embedTitle.trim() || checked.href);
      if (targetEl && anchorHtml) {
        pushNoteUndoSnapshot();
        targetEl.focus();
        document.execCommand('insertHTML', false, `${anchorHtml}&nbsp;`);
        syncActiveEditableRegion(targetEl);
        setSaveState('dirty');
        setEmbedModalOpen(false);
        setEmbedUrl('');
        setEmbedTitle('');
        setEmbedInsertAsInlineLink(false);
        toast('Inserted clickable web link', 'success');
        return;
      }
    }

    pushNoteUndoSnapshot();
    const info = classifyEmbedUrl(ytParsed ? ytParsed.originalUrl : checked.href);
    const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
    const stableId = crypto.randomUUID();
    const obj: NoteCanvasObject = {
      id: stableId,
      kind: 'embed',
      placement: 'inline',
      x: 60,
      y: 120,
      width: 480,
      height: embedPresentation === 'embed' ? (info.embedKind === 'youtube' ? 320 : 280) : 124,
      layer: nextLayer,
      locked: false,
      displayMode: 'expanded',
      title: embedTitle.trim() || info.titleHint,
      url: checked.href,
      originalUrl: ytParsed ? ytParsed.originalUrl : checked.href,
      embedKind: info.embedKind,
      embedPresentation,
    };
    setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, obj] }));
    setSelectedObjId(obj.id);
    setEmbedModalOpen(false);
    setEmbedUrl('');
    setEmbedTitle('');
    setEmbedInsertAsInlineLink(false);
    setSaveState('dirty');
  };

  const addNoteLinkObject = (e: React.FormEvent) => {
    e.preventDefault();
    const target = notes.find((n) => n.id === linkTargetId);
    if (!target) return;
    pushNoteUndoSnapshot();
    const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
    const obj: NoteCanvasObject = {
      id: crypto.randomUUID(),
      kind: 'note_link',
      placement: 'inline',
      x: 60,
      y: 120,
      width: 320,
      height: linkPresentation === 'preview' ? 160 : 88,
      layer: nextLayer,
      locked: false,
      displayMode: 'expanded',
      title: target.title,
      targetNoteId: target.id,
      noteLinkPresentation: linkPresentation,
    };
    setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, obj] }));
    setSelectedObjId(obj.id);
    setLinkModalOpen(false);
    setLinkTargetId('');
    setSaveState('dirty');
  };

  // PART V.10: Promote Text Box -> Shared Child Note (idempotent)
  const promoteBoxToSeparateNote = async (obj: NoteCanvasObject) => {
    if (!activeNote) return;
    // Save latest changes first so server sees current box content
    await saveCurrentNote();
    try {
      const res = await api.post<{
        childNote: NoteRecord;
        parentNote: NoteRecord;
        alreadyExisted: boolean;
      }>(`/api/notes/${activeNote.id}/promote-box`, { boxId: obj.id });
      await loadAll();
      setActiveNoteId(res.childNote.id);
      toast(
        res.alreadyExisted
          ? 'Opened linked shared child note'
          : 'Promoted box into a shared child note (edits stay in sync)',
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Promotion failed', 'error');
    }
  };

  const detachChildNote = async () => {
    if (!activeNote) return;
    try {
      await api.post(`/api/notes/${activeNote.id}/detach-child`, {});
      await loadAll();
      toast('Detached into an independent note copy', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Detach failed', 'error');
    }
  };

  const openExportDialogWithState = () => {
    if (!activeNote) return;
    const snapshot = getCurrentFlowAndRegionsDoc();
    setExportSnapshotDoc(snapshot);
    const sc = canvasScrollRef.current;
    if (sc) {
      const scale = Math.max(NOTES_ZOOM_MIN / 100, zoom / 100);
      setVisibleViewportRect({
        x: Math.max(0, Math.round(sc.scrollLeft / scale)),
        y: Math.max(0, Math.round(sc.scrollTop / scale)),
        width: Math.max(120, Math.round(sc.clientWidth / scale)),
        height: Math.max(120, Math.round(sc.clientHeight / scale)),
      });
    } else {
      setVisibleViewportRect(null);
    }
    setExportModalOpen(true);
  };

  const handleExportNativePackage = async () => {
    if (!activeNote) return;
    if (saveState === 'dirty') {
      await saveCurrentNote();
    }
    const pkg = await api.get<Record<string, unknown>>(`/api/notes/${activeNote.id}/export-package`);
    const safeName = (draftTitle || 'note').replace(/[^a-zA-Z0-9_-]+/g, '_');
    downloadBlob(JSON.stringify(pkg, null, 2), `${safeName}.procurator`, 'application/json');
  };

  const handleImportPackage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = await api.post<NoteRecord>('/api/notes/import-package', parsed);
      await loadAll();
      setActiveNoteId(imported.id);
      toast(`Imported "${imported.title}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invalid .procurator note file', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const parentNoteInfo = useMemo(() => {
    if (!activeNote?.parentNoteId) return null;
    return notes.find((n) => n.id === activeNote.parentNoteId) || null;
  }, [activeNote, notes]);

  const inlineObjects = useMemo(
    () => draftDoc.objects.filter((o) => o.placement === 'inline').sort((a, b) => a.layer - b.layer),
    [draftDoc.objects]
  );
  const wrapObjects = useMemo(
    () => draftDoc.objects.filter((o) => o.placement === 'wrap').sort((a, b) => a.layer - b.layer),
    [draftDoc.objects]
  );
  const freeObjects = useMemo(
    () => draftDoc.objects.filter((o) => o.placement === 'free').sort((a, b) => a.layer - b.layer),
    [draftDoc.objects]
  );

  const layout = useNoteCanvasLayout(
    canvasRef,
    flowEditorRef,
    draftDoc,
    pendingWritingRegion,
    zoom,
    activeNote ? `${activeNote.id}:${activeNote.revision}` : null
  );

  const deleteInlineImageEl = useCallback(
    async (imgEl: HTMLImageElement, altLabel?: string) => {
      const choice = await confirmDeletion({
        title: 'Remove Image from Note?',
        items: [{ name: altLabel || 'Inline Note Image', kind: 'Inline Image' }],
        consequences: ['Removes this image from the note flow. You can still Undo immediately after.'],
        reversibleNote: 'Reversible via Undo in Notes.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (choice === 'cancel') return;
      const parentEditable = imgEl.closest('[contenteditable="true"]') as HTMLElement | null;
      pushNoteUndoSnapshot();
      imgEl.remove();
      setSelectedInlineImage(null);
      setImageMenuState(null);
      syncActiveEditableRegion(parentEditable);
      layout.measureFlowContentBottom();
      layout.measureAllLayoutBoxes();
      setSaveState('dirty');
    },
    [confirmDeletion, pushNoteUndoSnapshot, layout]
  );

  const spawnWritingRegionAtLogical = useCallback(
    (logicalX: number, logicalY: number) => {
      const existingRects: CanvasRectBox[] = layout.resolvedRegions
        .filter((r) => hasMeaningfulHtmlContent(r.region.htmlContent))
        .map((r) => {
          const h = Math.max(28, layout.regionHeights[r.region.id] || 36);
          return {
            id: r.region.id,
            left: r.x - 4,
            top: r.y - 4,
            right: r.x + r.width + 4,
            bottom: r.y + h + 4,
            width: r.width + 8,
            height: h + 8,
          };
        });

      const placement = resolveValidWritingPlacement(
        logicalX,
        logicalY,
        layout.effectiveCanvasWidth,
        layout.allObjectExclusionRects,
        existingRects
      );
      const id = `wreg-${crypto.randomUUID()}`;
      pendingFocusRegionIdRef.current = id;
      setPendingWritingRegion({
        id,
        x: placement.x,
        y: placement.y,
        width: placement.width,
      });
    },
    [layout.allObjectExclusionRects, layout.effectiveCanvasWidth, layout.regionHeights, layout.resolvedRegions]
  );

  const insertSanitizedHtmlIntoEditor = useCallback(
    (target: HTMLDivElement, html: string, savedRange?: Range | null) => {
      target.focus();
      const sel = window.getSelection();
      if (sel && savedRange) {
        try {
          if (target.contains(savedRange.commonAncestorContainer)) {
            sel.removeAllRanges();
            sel.addRange(savedRange);
          }
        } catch {
          // Keep current focus caret if savedRange was detached
        }
      }
      const cleanHtml = sanitizeHtmlSafe(html);
      document.execCommand('insertHTML', false, cleanHtml);
      void hydrateProtectedImagesInContainer(target);
      syncActiveEditableRegion(target);
      layout.measureFlowContentBottom();
      layout.measureAllLayoutBoxes();
      setSaveState('dirty');
    },
    [syncActiveEditableRegion, layout]
  );

  const ensureCaretInView = useCallback(() => {
    const sc = canvasScrollRef.current;
    if (!sc) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0)) return;
    const scRect = sc.getBoundingClientRect();
    if (rect.bottom > scRect.bottom - 36) {
      sc.scrollTop += rect.bottom - scRect.bottom + 72;
    } else if (rect.top < scRect.top + 16) {
      sc.scrollTop -= scRect.top - rect.top + 36;
    }
    if (rect.right > scRect.right - 24) {
      sc.scrollLeft += rect.right - scRect.right + 48;
    }
  }, []);

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        plainPasteNextRef.current = true;
        e.stopPropagation();
        window.setTimeout(() => {
          plainPasteNextRef.current = false;
        }, 400);
        return;
      }

      // Keyboard Enter support when focused/caret is inside an external web link
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const sel = window.getSelection();
        const anchorNode = sel?.anchorNode || (e.target as Node | null);
        const anchorEl =
          anchorNode instanceof HTMLElement
            ? (anchorNode.closest('a[href]') as HTMLAnchorElement | null)
            : (anchorNode?.parentElement?.closest('a[href]') as HTMLAnchorElement | null);
        if (anchorEl) {
          const rawHref = (anchorEl.getAttribute('href') || '').trim();
          const parsed = parseSafeWebUrl(rawHref);
          if (parsed.ok) {
            e.preventDefault();
            e.stopPropagation();
            void handleOpenExternalLink(parsed.href);
          }
        }
      }
    },
    [handleOpenExternalLink]
  );

  const handleEditorLinkHover = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = (anchor.getAttribute('href') || '').trim();
    const parsed = parseSafeWebUrl(rawHref);
    if (!parsed.ok) return;
    const rect = anchor.getBoundingClientRect();
    const editorEl = anchor.closest('[contenteditable="true"]') as HTMLElement | null;
    setHoveredWebLink({
      anchorEl: anchor,
      editorEl,
      href: parsed.href,
      label: (anchor.textContent || '').trim() || parsed.href,
      left: Math.max(12, Math.min(window.innerWidth - 280, rect.left)),
      top: Math.max(12, rect.bottom + 6),
    });
  }, []);

  const commitRichHtmlPaste = useCallback(
    async (
      parsed: RichHtmlParseResult,
      targetEl: HTMLDivElement,
      savedRange: Range | null,
      unmatchedFiles: File[],
      debugMeta?: { types: string[]; htmlLength: number; fileCount: number }
    ) => {
      if (!activeNote) return;
      const targetNoteId = activeNote.id;
      const prePasteDoc = getCurrentFlowAndRegionsDoc();

      const readyCount = parsed.slots.filter((s) => s.status === 'ready').length;
      const controller = new AbortController();
      if (readyCount > 0) {
        setPasteImportState({
          pasteId: parsed.pasteId,
          noteId: targetNoteId,
          completed: 0,
          total: readyCount,
          controller,
        });
      }

      try {
        const uploadRes = await uploadNotePasteImages({
          noteId: targetNoteId,
          slots: parsed.slots,
          concurrency: 3,
          signal: controller.signal,
          onProgress: (completed, total) => {
            setPasteImportState((curr) =>
              curr && curr.pasteId === parsed.pasteId ? { ...curr, completed, total } : curr
            );
          },
        });

        setPasteImportState((curr) => (curr && curr.pasteId === parsed.pasteId ? null : curr));

        if (uploadRes.cancelled || activeNoteIdRef.current !== targetNoteId || !targetEl.isConnected) {
          return;
        }

        for (const failedSlot of uploadRes.failedSlots) {
          failedPasteSlotsRef.current.set(failedSlot.slotId, {
            slot: failedSlot,
            editorEl: targetEl,
          });
        }

        const finalHtml = resolvePasteSlotsInHtml(
          parsed.htmlWithSlots,
          parsed.pasteId,
          uploadRes.resolutions
        );

        pushNoteUndoSnapshot(prePasteDoc);
        insertSanitizedHtmlIntoEditor(targetEl, finalHtml, savedRange);
        void hydrateProtectedImagesInContainer(targetEl);

        if (debugMeta) {
          logPasteDebug(
            buildPasteDebugSummary({
              types: debugMeta.types,
              htmlLength: debugMeta.htmlLength,
              fileCount: debugMeta.fileCount,
              slots: parsed.slots,
              importedCount: uploadRes.importedCount,
            })
          );
        }

        if (uploadRes.importedCount > 0 || parsed.validFormulasCount > 0 || uploadRes.failedSlots.length > 0) {
          const parts: string[] = [];
          if (uploadRes.importedCount > 0) {
            parts.push(
              `Imported ${uploadRes.importedCount} image${uploadRes.importedCount === 1 ? '' : 's'}`
            );
          }
          if (parsed.validFormulasCount > 0) {
            parts.push(
              `${parsed.validFormulasCount} equation${parsed.validFormulasCount === 1 ? '' : 's'}`
            );
          }
          if (uploadRes.failedSlots.length > 0) {
            parts.push(
              `${uploadRes.failedSlots.length} image placeholder${uploadRes.failedSlots.length === 1 ? '' : 's'} to attach`
            );
          }
          toast(parts.join(' • '), uploadRes.failedSlots.length > 0 ? 'warning' : 'success');
        }

        if (unmatchedFiles.length > 0) {
          setUnmatchedFilesPrompt({
            noteId: targetNoteId,
            files: unmatchedFiles,
            targetEl,
          });
        }
      } catch (err) {
        setPasteImportState((curr) => (curr && curr.pasteId === parsed.pasteId ? null : curr));
        toast(err instanceof Error ? err.message : 'Failed to import pasted content', 'error');
      }
    },
    [activeNote, getCurrentFlowAndRegionsDoc, insertSanitizedHtmlIntoEditor, pushNoteUndoSnapshot, toast]
  );

  const commitMultiImageFilesPaste = useCallback(
    async (
      imageFiles: File[],
      targetEl: HTMLDivElement,
      savedRange: Range | null,
      fileBytePromises?: Map<File, Promise<Uint8Array>>
    ) => {
      if (!activeNote || imageFiles.length === 0) return;
      const targetNoteId = activeNote.id;
      const prePasteDoc = getCurrentFlowAndRegionsDoc();
      const pasteId = `primg_${Date.now().toString(36)}`;
      const controller = new AbortController();
      setPasteImportState({
        pasteId,
        noteId: targetNoteId,
        completed: 0,
        total: imageFiles.length,
        controller,
      });

      try {
        const htmlChunks: string[] = [];
        let importedCount = 0;
        let failedCount = 0;
        for (let i = 0; i < imageFiles.length; i++) {
          if (controller.signal.aborted || activeNoteIdRef.current !== targetNoteId) {
            setPasteImportState(null);
            return;
          }
          const f = imageFiles[i];
          try {
            const uploaded = await uploadSingleNoteImageFile(
              targetNoteId,
              f,
              controller.signal,
              fileBytePromises?.get(f)
            );
            const w = uploaded.naturalWidth || 320;
            const h = uploaded.naturalHeight || 220;
            const safeAlt = (f.name || uploaded.displayName || `Image ${i + 1}`).replace(/["<>&]/g, ' ').trim();
            htmlChunks.push(
              `<p><img src="/api/files/${uploaded.id}/content" data-pr-file-id="${uploaded.id}" data-pr-natural-w="${w}" data-pr-natural-h="${h}" alt="${safeAlt}" class="pr-note-inline-img" /></p>`
            );
            importedCount += 1;
          } catch (err) {
            if (controller.signal.aborted) {
              setPasteImportState(null);
              return;
            }
            failedCount += 1;
            const msg = err instanceof Error ? err.message : 'Image upload failed.';
            const slotId = `${pasteId}_s${i}`;
            htmlChunks.push(
              resolvePasteSlotsInHtml(
                `<span class="pr-paste-img-slot" data-pr-paste-id="${pasteId}" data-pr-paste-slot="${slotId}"></span>`,
                pasteId,
                {
                  [slotId]: {
                    kind: 'placeholder',
                    slotId,
                    alt: f.name || `Image ${i + 1}`,
                    reasonCode: 'UPLOAD_FAILED',
                    message: msg,
                    retryable: false,
                  },
                }
              )
            );
          }
          setPasteImportState((curr) =>
            curr && curr.pasteId === pasteId ? { ...curr, completed: i + 1 } : curr
          );
        }

        setPasteImportState((curr) => (curr && curr.pasteId === pasteId ? null : curr));
        if (controller.signal.aborted || activeNoteIdRef.current !== targetNoteId || !targetEl.isConnected) {
          return;
        }
        pushNoteUndoSnapshot(prePasteDoc);
        insertSanitizedHtmlIntoEditor(targetEl, htmlChunks.join(''), savedRange);
        void hydrateProtectedImagesInContainer(targetEl);
        toast(
          `Inserted ${importedCount} clipboard image${importedCount === 1 ? '' : 's'}${
            failedCount > 0 ? ` (${failedCount} failed)` : ''
          }`,
          failedCount > 0 ? 'warning' : 'success'
        );
      } catch (err) {
        setPasteImportState((curr) => (curr && curr.pasteId === pasteId ? null : curr));
        toast(err instanceof Error ? err.message : 'Failed to insert clipboard images', 'error');
      }
    },
    [activeNote, getCurrentFlowAndRegionsDoc, insertSanitizedHtmlIntoEditor, pushNoteUndoSnapshot, toast]
  );

  const handlePasteUniversal = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      // Prevent duplicate insertion if an inner editor already handled this paste event
      if (e.defaultPrevented) return;
      const targetEl = e.currentTarget;
      // Synchronously snapshot clipboard text, HTML, and binary File handles BEFORE any async boundary
      const snapshot = snapshotClipboardDataSync(e.clipboardData);
      const { types, html: htmlData, text: textData, files: itemFiles, fileBytePromises } = snapshot;

      const sel = window.getSelection();
      let savedRange: Range | null = null;
      if (sel && sel.rangeCount > 0) {
        const currentRange = sel.getRangeAt(0);
        if (targetEl.contains(currentRange.commonAncestorContainer)) {
          savedRange = currentRange.cloneRange();
        }
      }

      const forcePlain = plainPasteNextRef.current;
      plainPasteNextRef.current = false;
      const mode = forcePlain ? 'preserve' : (preferences.mathPasteMode || 'auto');

      const classification = classifyClipboardPaste(
        {
          types,
          html: htmlData,
          text: textData,
          files: itemFiles,
        },
        mode
      );

      if (classification.kind === 'empty') return;

      if (classification.kind === 'plain_text') {
        e.preventDefault();
        e.stopPropagation();
        pushNoteUndoSnapshot();
        insertSanitizedHtmlIntoEditor(targetEl, classification.plainTextHtml, savedRange);
        logPasteDebug({
          types,
          htmlLength: htmlData.length,
          fileCount: itemFiles.length,
          imgCount: 0,
          schemeCounts: { data_url: 0, blob_url: 0, http_url: 0, file_url: 0, invalid: 0 },
          importedCount: 0,
          failureCategories: {},
        });
        return;
      }

      if (classification.kind === 'single_image_file') {
        e.preventDefault();
        e.stopPropagation();
        logPasteDebug({
          types,
          htmlLength: htmlData.length,
          fileCount: itemFiles.length,
          imgCount: 1,
          schemeCounts: { data_url: 0, blob_url: 0, http_url: 0, file_url: 0, invalid: 0 },
          importedCount: 1,
          failureCategories: {},
        });
        void uploadAndInsertNoteImage(
          classification.file,
          null,
          fileBytePromises.get(classification.file)
        );
        return;
      }

      if (classification.kind === 'multi_image_files') {
        e.preventDefault();
        e.stopPropagation();
        logPasteDebug({
          types,
          htmlLength: htmlData.length,
          fileCount: itemFiles.length,
          imgCount: classification.files.length,
          schemeCounts: { data_url: 0, blob_url: 0, http_url: 0, file_url: 0, invalid: 0 },
          importedCount: classification.files.length,
          failureCategories: {},
        });
        void commitMultiImageFilesPaste(classification.files, targetEl, savedRange, fileBytePromises);
        return;
      }

      if (classification.kind === 'rich_html') {
        e.preventDefault();
        e.stopPropagation();
        const { parsed, askPreview, unmatchedFiles } = classification;
        if (askPreview) {
          const previewUrls: string[] = [];
          const useTemporaryPreviewSrcs: Record<string, string> = {};
          const previewResolutions: Record<string, SlotResolution> = {};
          for (const slot of parsed.slots) {
            if (slot.status === 'ready' && slot.bytes && slot.mimeType) {
              const copy = new Uint8Array(slot.bytes.byteLength);
              copy.set(slot.bytes);
              const blobUrl = URL.createObjectURL(new Blob([copy], { type: slot.mimeType }));
              previewUrls.push(blobUrl);
              useTemporaryPreviewSrcs[slot.slotId] = blobUrl;
              previewResolutions[slot.slotId] = {
                kind: 'uploaded',
                fileId: `preview_${slot.slotId}`,
                url: blobUrl,
                naturalWidth: slot.naturalWidth || 320,
                naturalHeight: slot.naturalHeight || 220,
                displayWidth: slot.displayWidth,
                alt: slot.alt,
              };
            } else {
              previewResolutions[slot.slotId] = {
                kind: 'placeholder',
                slotId: slot.slotId,
                alt: slot.alt,
                reasonCode: slot.errorCode || 'UNRECOVERABLE',
                message: slot.errorMessage || 'Image unavailable.',
                retryable: false,
              };
            }
          }
          const previewHtml = resolvePasteSlotsInHtml(parsed.htmlWithSlots, parsed.pasteId, previewResolutions, {
            useTemporaryPreviewSrcs,
          });
          setMathSuggestion({
            formattedHtml: previewHtml,
            plainTextHtml: parsed.plainTextHtml,
            rawText: parsed.rawText,
            targetEl,
            savedRange,
            count: parsed.validFormulasCount + parsed.invalidFormulasCount,
            invalidCount: parsed.invalidFormulasCount,
            hasRichMarkdown: parsed.hasRichStructure,
            previewMode: 'formatted',
            pasteContext: {
              parsed,
              previewUrls,
              unmatchedFiles,
              types,
              htmlLength: htmlData.length,
              fileCount: itemFiles.length,
            },
          });
          return;
        }
        void commitRichHtmlPaste(parsed, targetEl, savedRange, unmatchedFiles, {
          types,
          htmlLength: htmlData.length,
          fileCount: itemFiles.length,
        });
        return;
      }

      // markdown_or_text branch
      const result = classification.result;
      if (result.isMediumConfidence && (result.hasMath || result.hasRichMarkdown)) {
        e.preventDefault();
        e.stopPropagation();
        setMathSuggestion({
          formattedHtml: result.html,
          plainTextHtml: result.plainTextHtml,
          rawText: result.rawText,
          targetEl,
          savedRange,
          count: result.formulasCount,
          invalidCount: result.invalidFormulasCount,
          hasRichMarkdown: result.hasRichMarkdown,
          previewMode: 'formatted',
        });
        return;
      }

      if (
        (result.hasMath && result.isHighConfidence) ||
        result.hasRichMarkdown ||
        (result.html && /<(?:p|table|pre|h[1-6]|hr|ul|ol|img|blockquote|a)\b/i.test(result.html))
      ) {
        e.preventDefault();
        e.stopPropagation();
        pushNoteUndoSnapshot();
        insertSanitizedHtmlIntoEditor(targetEl, result.html, savedRange);
        if (result.validFormulasCount > 0) {
          const invalidNote =
            result.invalidFormulasCount > 0
              ? ` (${result.invalidFormulasCount} kept as editable source)`
              : '';
          toast(
            `Formatted ${result.validFormulasCount} mathematical expression${result.validFormulasCount === 1 ? '' : 's'}${invalidNote}`,
            'info'
          );
        } else if (result.invalidFormulasCount > 0) {
          toast(
            `Kept ${result.invalidFormulasCount} mathematical expression${result.invalidFormulasCount === 1 ? '' : 's'} as editable source`,
            'info'
          );
        }
        if (classification.unmatchedFiles.length > 0 && activeNote) {
          setUnmatchedFilesPrompt({
            noteId: activeNote.id,
            files: classification.unmatchedFiles,
            targetEl,
          });
        }
      }
    },
    [
      activeNote,
      preferences.mathPasteMode,
      pushNoteUndoSnapshot,
      insertSanitizedHtmlIntoEditor,
      uploadAndInsertNoteImage,
      commitMultiImageFilesPaste,
      commitRichHtmlPaste,
      toast,
    ]
  );

  const applyMathSuggestion = useCallback(
    (choice: 'formatted' | 'plain' | 'cancel') => {
      if (!mathSuggestion) return;
      const ctx = mathSuggestion.pasteContext;
      if (ctx?.previewUrls?.length) {
        for (const u of ctx.previewUrls) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            // ignore
          }
        }
      }
      if (choice === 'formatted') {
        if (ctx) {
          const snap = mathSuggestion;
          setMathSuggestion(null);
          void commitRichHtmlPaste(ctx.parsed, snap.targetEl, snap.savedRange, ctx.unmatchedFiles, {
            types: ctx.types,
            htmlLength: ctx.htmlLength,
            fileCount: ctx.fileCount,
          });
          return;
        }
        pushNoteUndoSnapshot();
        insertSanitizedHtmlIntoEditor(
          mathSuggestion.targetEl,
          mathSuggestion.formattedHtml,
          mathSuggestion.savedRange
        );
        if (mathSuggestion.count > 0) {
          toast(`Inserted formatted content with ${mathSuggestion.count} equation${mathSuggestion.count === 1 ? '' : 's'}`, 'success');
        } else {
          toast('Inserted formatted content', 'success');
        }
      } else if (choice === 'plain') {
        pushNoteUndoSnapshot();
        insertSanitizedHtmlIntoEditor(
          mathSuggestion.targetEl,
          mathSuggestion.plainTextHtml,
          mathSuggestion.savedRange
        );
      }
      setMathSuggestion(null);
    },
    [mathSuggestion, commitRichHtmlPaste, pushNoteUndoSnapshot, insertSanitizedHtmlIntoEditor, toast]
  );

  const handleEditorKeyUp = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (preferences.mathTypingConversion === false) return;
      if (e.key === '$' || e.key === ')' || e.key === ']' || e.key === ' ') {
        const sel = window.getSelection();
        if (!sel || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE) return;
        const textNode = sel.anchorNode as Text;
        const offset = sel.anchorOffset;
        const match = detectCompletedMathAtCursor(textNode, offset);
        if (match) {
          const val = validateLatex(match.rawLatex, match.displayMode);
          if (val.valid) {
            const range = document.createRange();
            range.setStart(textNode, match.startOffset);
            range.setEnd(textNode, match.endOffset);
            range.deleteContents();
            const mathHtml = renderLatexToHtml(match.rawLatex, match.displayMode);
            const temp = document.createElement('div');
            temp.innerHTML = mathHtml;
            const node = temp.firstElementChild;
            if (node) {
              range.insertNode(node);
              const nextRange = document.createRange();
              nextRange.setStartAfter(node);
              nextRange.collapse(true);
              sel.removeAllRanges();
              sel.addRange(nextRange);
              syncActiveEditableRegion(e.currentTarget);
              layout.measureFlowContentBottom();
              layout.measureAllLayoutBoxes();
              setSaveState('dirty');
            }
          }
        }
      }
    },
    [preferences.mathTypingConversion, syncActiveEditableRegion, layout]
  );

  const handleMathNodeClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const targetEl = e.target as HTMLElement;

      // Placeholder Retry / Attach image button actions
      const phBtn = targetEl.closest('[data-pr-ph-action]') as HTMLElement | null;
      if (phBtn) {
        e.preventDefault();
        e.stopPropagation();
        const action = phBtn.getAttribute('data-pr-ph-action');
        const slotId = phBtn.getAttribute('data-pr-slot-id') || '';
        const placeholderEl = phBtn.closest('.pr-paste-img-placeholder') as HTMLElement | null;
        const parentEditable = (phBtn.closest('[contenteditable="true"]') as HTMLElement | null) || flowEditorRef.current;
        if (!placeholderEl) return;

        if (action === 'retry' && slotId && activeNote) {
          const stored = failedPasteSlotsRef.current.get(slotId);
          if (stored?.slot.bytes && stored.slot.mimeType) {
            const ext = stored.slot.extension || '.png';
            const copy = new Uint8Array(stored.slot.bytes.byteLength);
            copy.set(stored.slot.bytes);
            const file = new File([copy], `${slotId}${ext}`, { type: stored.slot.mimeType });
            void uploadSingleNoteImageFile(activeNote.id, file)
              .then((uploaded) => {
                if (!placeholderEl.isConnected) return;
                pushNoteUndoSnapshot();
                const img = document.createElement('img');
                img.className = 'pr-note-inline-img';
                img.setAttribute('data-pr-file-id', uploaded.id);
                img.setAttribute('src', `/api/files/${uploaded.id}/content`);
                img.setAttribute('data-pr-natural-w', String(uploaded.naturalWidth || stored.slot.naturalWidth || 320));
                img.setAttribute('data-pr-natural-h', String(uploaded.naturalHeight || stored.slot.naturalHeight || 220));
                img.setAttribute('alt', stored.slot.alt || 'Pasted image');
                placeholderEl.replaceWith(img);
                failedPasteSlotsRef.current.delete(slotId);
                void hydrateProtectedImagesInContainer(parentEditable);
                syncActiveEditableRegion(parentEditable);
                layout.measureFlowContentBottom();
                layout.measureAllLayoutBoxes();
                setSaveState('dirty');
                toast('Image imported successfully', 'success');
              })
              .catch((err) => {
                toast(err instanceof Error ? err.message : 'Retry upload failed', 'error');
              });
            return;
          }
        }

        if (action === 'import-remote' && activeNote) {
          const remoteUrl = (
            phBtn.getAttribute('data-pr-remote-url') ||
            placeholderEl.getAttribute('data-pr-remote-url') ||
            ''
          ).trim();
          const targetNoteId = activeNote.id;
          if (remoteUrl) {
            phBtn.setAttribute('disabled', 'true');
            phBtn.textContent = 'Importing…';
            void importRemoteNoteImageByUrl(targetNoteId, remoteUrl)
              .then((uploaded) => {
                if (activeNoteIdRef.current !== targetNoteId || !placeholderEl.isConnected) return;
                pushNoteUndoSnapshot();
                const img = document.createElement('img');
                img.className = 'pr-note-inline-img';
                img.setAttribute('data-pr-file-id', uploaded.id);
                img.setAttribute('src', `/api/files/${uploaded.id}/content`);
                if (uploaded.naturalWidth) img.setAttribute('data-pr-natural-w', String(uploaded.naturalWidth));
                if (uploaded.naturalHeight) img.setAttribute('data-pr-natural-h', String(uploaded.naturalHeight));
                img.setAttribute(
                  'alt',
                  placeholderEl.getAttribute('data-pr-placeholder-alt') || uploaded.displayName || 'Imported image'
                );
                placeholderEl.replaceWith(img);
                if (slotId) failedPasteSlotsRef.current.delete(slotId);
                void hydrateProtectedImagesInContainer(parentEditable);
                syncActiveEditableRegion(parentEditable);
                layout.measureFlowContentBottom();
                layout.measureAllLayoutBoxes();
                setSaveState('dirty');
                toast('Remote image saved locally', 'success');
              })
              .catch((err) => {
                phBtn.removeAttribute('disabled');
                phBtn.textContent = 'Import image';
                toast(
                  err instanceof Error
                    ? err.message
                    : 'Remote image could not be imported. Use Copy image → Ctrl+V or Attach image from your device.',
                  'error'
                );
              });
            return;
          }
        }

        if (action === 'keep-link') {
          const remoteUrl = (
            phBtn.getAttribute('data-pr-remote-url') ||
            placeholderEl.getAttribute('data-pr-remote-url') ||
            ''
          ).trim();
          const altLabel = (placeholderEl.getAttribute('data-pr-placeholder-alt') || '').trim();
          const parsedUrl = parseSafeWebUrl(remoteUrl);
          if (parsedUrl.ok) {
            pushNoteUndoSnapshot();
            const a = document.createElement('a');
            a.href = parsedUrl.href;
            a.className = 'pr-web-link';
            a.setAttribute('data-pr-web-link', '1');
            a.setAttribute('rel', 'noopener noreferrer');
            a.textContent = altLabel && altLabel !== 'Missing image' ? altLabel : parsedUrl.href;
            placeholderEl.replaceWith(a);
            if (slotId) failedPasteSlotsRef.current.delete(slotId);
            syncActiveEditableRegion(parentEditable);
            layout.measureFlowContentBottom();
            layout.measureAllLayoutBoxes();
            setSaveState('dirty');
            toast('Kept image URL as clickable link', 'info');
            return;
          }
        }

        pendingAttachPlaceholderRef.current = {
          placeholderEl,
          slotId,
          editorEl: parentEditable,
        };
        slotAttachInputRef.current?.click();
        return;
      }

      // Click on inline pasted/managed image -> select for floating actions & Ctrl+C copy
      const inlineImg = targetEl.closest('img.pr-note-inline-img') as HTMLImageElement | null;
      if (inlineImg) {
        const fileId = (inlineImg.getAttribute('data-pr-file-id') || '').trim();
        if (fileId) {
          e.stopPropagation();
          const rect = inlineImg.getBoundingClientRect();
          setSelectedObjId(null);
          setBoxSettingsObjId(null);
          setImageMenuState(null);
          setSelectedInlineImage({
            fileId,
            alt: inlineImg.getAttribute('alt') || 'Image',
            naturalWidth: Number(inlineImg.getAttribute('data-pr-natural-w')) || inlineImg.naturalWidth || undefined,
            naturalHeight: Number(inlineImg.getAttribute('data-pr-natural-h')) || inlineImg.naturalHeight || undefined,
            el: inlineImg,
            rect: {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
          });
          return;
        }
      }

      setSelectedInlineImage(null);
      setImageMenuState(null);

      const target = targetEl.closest('.pr-math-node') as HTMLElement | null;
      if (target) {
        e.stopPropagation();
        e.preventDefault();
        setEditingMathEl(target);
        const raw = target.getAttribute('data-latex') || '';
        const norm = normalizeLatexSource(raw);
        setMathLatex(norm.latex);
        setMathDisplayMode(target.getAttribute('data-display') === '1');
        setMathAlign((target.getAttribute('data-align') as 'left' | 'center' | 'right') || 'center');
        setMathModalOpen(true);
        return;
      }

      const invalidTarget = targetEl.closest('.pr-math-invalid') as HTMLElement | null;
      if (invalidTarget) {
        e.stopPropagation();
        e.preventDefault();
        const raw = (invalidTarget.innerText || invalidTarget.textContent || '').trim();
        if (raw && !isStandaloneMathExpression(raw).isStandalone) {
          const reformatted = processPastedClipboard({ text: raw }, 'auto');
          const cleanHtml = sanitizeHtmlSafe(reformatted.html);
          if (cleanHtml) {
            const parentEditable = invalidTarget.closest('[contenteditable="true"]') as HTMLElement | null;
            const wrapper = document.createElement('div');
            wrapper.innerHTML = cleanHtml;
            const frag = document.createDocumentFragment();
            while (wrapper.firstChild) {
              frag.appendChild(wrapper.firstChild);
            }
            invalidTarget.replaceWith(frag);
            syncActiveEditableRegion(parentEditable);
            layout.measureFlowContentBottom();
            layout.measureAllLayoutBoxes();
            setSaveState('dirty');
            toast('Reformatted pasted explanation cleanly', 'success');
            return;
          }
        }
        setEditingMathEl(invalidTarget);
        const norm = normalizeLatexSource(raw);
        setMathLatex(norm.latex);
        setMathDisplayMode(norm.displayMode);
        setMathAlign('center');
        setMathModalOpen(true);
        return;
      }

      const fileAnchor = targetEl.closest('a') as HTMLAnchorElement | null;
      if (fileAnchor) {
        const rawHref = (fileAnchor.getAttribute('href') || '').trim();
        const apiMatch = rawHref.match(/^\/api\/files\/([^/?#]+)\/content/i);
        const internalMatch = rawHref.match(/^procurator:\/\/file\/([^/?#]+)/i);
        const matchedId = apiMatch?.[1] || internalMatch?.[1];
        if (matchedId) {
          e.preventDefault();
          e.stopPropagation();
          const fileId = decodeURIComponent(matchedId);
          void api
            .get<ManagedFileRecord>(`/api/files/${encodeURIComponent(fileId)}/meta`)
            .then((meta) => {
              setLinkedFileViewerTarget({
                id: meta.id,
                displayName: meta.displayName,
                mimeType: meta.mimeType,
                sizeBytes: meta.sizeBytes,
              });
            })
            .catch((err) => {
              const classified = classifyFileLoadError(err);
              if (classified.kind === 'not_found' || classified.kind === 'permission_denied') {
                toast(classified.message, 'error');
                return;
              }
              setLinkedFileViewerTarget({
                id: fileId,
                displayName: fileAnchor.textContent?.trim() || 'Attached file',
                mimeType: 'application/octet-stream',
              });
            });
          return;
        }

        // External web links: Shift+Click edits link; single normal click opens exact destination in default browser
        const checkedWeb = parseSafeWebUrl(rawHref);
        e.preventDefault();
        e.stopPropagation();
        if (checkedWeb.ok) {
          if (e.shiftKey || e.detail > 1) {
            // Double-click does not open twice; Shift+Click opens inline Edit Link dialog
            if (e.shiftKey) {
              const editorEl = fileAnchor.closest('[contenteditable="true"]') as HTMLElement | null;
              setEditingWebLink({
                anchorEl: fileAnchor,
                editorEl,
                url: checkedWeb.href,
                label: (fileAnchor.textContent || '').trim() || checkedWeb.href,
              });
            }
            return;
          }
          void handleOpenExternalLink(checkedWeb.href);
        } else {
          toast(checkedWeb.message, 'warning');
        }
        return;
      }

      setHoveredWebLink(null);
      setSelectedObjId(null);
      setBoxSettingsObjId(null);
    },
    [activeNote, handleOpenExternalLink, pushNoteUndoSnapshot, syncActiveEditableRegion, layout, toast]
  );

  const handleEditorImageContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const img = (e.target as HTMLElement).closest('img.pr-note-inline-img') as HTMLImageElement | null;
    if (!img) return;
    const fileId = (img.getAttribute('data-pr-file-id') || '').trim();
    if (!fileId) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = img.getBoundingClientRect();
    setSelectedObjId(null);
    setBoxSettingsObjId(null);
    setSelectedInlineImage({
      fileId,
      alt: img.getAttribute('alt') || 'Image',
      naturalWidth: Number(img.getAttribute('data-pr-natural-w')) || img.naturalWidth || undefined,
      naturalHeight: Number(img.getAttribute('data-pr-natural-h')) || img.naturalHeight || undefined,
      el: img,
      rect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      },
    });
    setImageMenuState({
      kind: 'inline',
      fileId,
      alt: img.getAttribute('alt') || 'Image',
      naturalWidth: Number(img.getAttribute('data-pr-natural-w')) || img.naturalWidth || undefined,
      naturalHeight: Number(img.getAttribute('data-pr-natural-h')) || img.naturalHeight || undefined,
      el: img,
      x: e.clientX,
      y: e.clientY,
    });
  }, []);

  const commitMathInsert = () => {
    if (!mathLatex.trim()) {
      setMathModalOpen(false);
      return;
    }
    const html = renderLatexToHtml(mathLatex.trim(), mathDisplayMode, mathAlign);
    if (editingMathEl) {
      const parentEditable = editingMathEl.closest('[contenteditable="true"]') as HTMLElement | null;
      const wrapper = document.createElement('div');
      wrapper.innerHTML = html;
      const newNode = wrapper.firstElementChild;
      if (newNode) editingMathEl.replaceWith(newNode);
      syncActiveEditableRegion(parentEditable);
      setEditingMathEl(null);
    } else {
      const target = activeEditorElRef.current || flowEditorRef.current;
      if (target) {
        target.focus();
        if (savedSelectionRef.current && target.contains(savedSelectionRef.current.commonAncestorContainer)) {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(savedSelectionRef.current);
          }
        }
        document.execCommand('insertHTML', false, `${html}&nbsp;`);
        syncActiveEditableRegion(target);
      }
    }
    savedSelectionRef.current = null;
    setSaveState('dirty');
    setMathModalOpen(false);
    setMathLatex('');
  };

  const handleCanvasMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !canvasRef.current) return;
      if (marqueeSelectMode) {
        e.preventDefault();
        e.stopPropagation();
        const pt = clientPointToCanvasLogical(
          e.clientX,
          e.clientY,
          canvasRef.current.getBoundingClientRect(),
          zoom
        );
        marqueeDragRef.current = pt;
        setMarqueeRect({ x: pt.x, y: pt.y, width: 1, height: 1 });
        return;
      }
      const target = e.target as HTMLElement;
      if (
        target.closest(
          '[data-canvas-object="true"], [data-writing-region="true"], [data-flow-editor="true"], a, button, input, textarea, select, .pr-math-node, .pr-math-invalid'
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setSelectedObjId(null);
      setBoxSettingsObjId(null);

      const logical = clientPointToCanvasLogical(
        e.clientX,
        e.clientY,
        canvasRef.current.getBoundingClientRect(),
        zoom
      );
      if (
        flowEditorRef.current &&
        !hasMeaningfulHtmlContent(flowEditorRef.current.innerHTML) &&
        logical.x <= NOTE_CANVAS_PADDING + 240 &&
        logical.y <= NOTE_CANVAS_PADDING + 56
      ) {
        placeCaretInsideEditable(flowEditorRef.current);
        return;
      }
      spawnWritingRegionAtLogical(logical.x, logical.y);
    },
    [marqueeSelectMode, spawnWritingRegionAtLogical, zoom]
  );

  // Canvas Find search across flow, writing regions, and objects
  useEffect(() => {
    if (!findOpen) {
      setFindMatches([]);
      return;
    }
    const q = findQuery.trim().toLowerCase();
    if (!q) {
      setFindMatches([]);
      setFindCursor(0);
      return;
    }
    const found: Array<{ label: string; y: number; objId?: string; el?: HTMLElement }> = [];
    if (flowEditorRef.current && (flowEditorRef.current.textContent || '').toLowerCase().includes(q)) {
      found.push({ label: 'Main Flow', y: NOTE_CANVAS_PADDING, el: flowEditorRef.current });
    }
    for (const rl of layout.resolvedRegions) {
      const regEl = regionEditorRefs.current.get(rl.region.id);
      if ((regEl?.textContent || '').toLowerCase().includes(q)) {
        found.push({ label: 'Writing Region', y: rl.y, el: regEl });
      }
    }
    for (const o of draftDoc.objects) {
      const txt = `${o.title || ''} ${o.altText || ''} ${o.htmlContent || ''} ${o.url || ''}`.toLowerCase();
      if (txt.includes(q)) {
        const y = o.placement === 'wrap' && layout.wrapPlacements[o.id] ? layout.wrapPlacements[o.id].top : o.y;
        found.push({ label: resolveObjectDisplayTitle(o), y, objId: o.id });
      }
    }
    setFindMatches(found);
    setFindCursor(0);
  }, [findOpen, findQuery, draftDoc.objects, layout.resolvedRegions, layout.wrapPlacements]);

  const jumpToFindMatch = (idx: number) => {
    if (findMatches.length === 0) return;
    const wrapped = ((idx % findMatches.length) + findMatches.length) % findMatches.length;
    setFindCursor(wrapped);
    const match = findMatches[wrapped];
    if (match.objId) setSelectedObjId(match.objId);
    if (canvasScrollRef.current) {
      const scale = Math.max(NOTES_ZOOM_MIN / 100, zoom / 100);
      canvasScrollRef.current.scrollTo({
        top: Math.max(0, Math.round(match.y * scale) - 80),
        behavior: 'smooth',
      });
    }
  };

  const outlineHeadings = useMemo(() => extractNoteHeadings(draftDoc), [draftDoc]);

  const fitCanvasToWidth = () => {
    const sc = canvasScrollRef.current;
    if (!sc) return;
    const availW = Math.max(320, sc.clientWidth - 48);
    const nextZoom = Math.max(NOTES_ZOOM_MIN, Math.min(NOTES_ZOOM_MAX, Math.floor((availW / layout.effectiveCanvasWidth) * 100)));
    setZoom(nextZoom);
  };

  const fitCanvasToNote = () => {
    const sc = canvasScrollRef.current;
    if (!sc) return;
    const bounds = resolveNoteContentBounds(draftDoc, layout.measuredSizes, layout.regionHeights);
    const availW = Math.max(320, sc.clientWidth - 48);
    const availH = Math.max(240, sc.clientHeight - 48);
    const zx = (availW / Math.max(200, bounds.width)) * 100;
    const zy = (availH / Math.max(160, bounds.height)) * 100;
    const nextZoom = Math.max(NOTES_ZOOM_MIN, Math.min(NOTES_ZOOM_MAX, Math.floor(Math.min(zx, zy))));
    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (canvasScrollRef.current) {
        const s = nextZoom / 100;
        canvasScrollRef.current.scrollTo({
          left: Math.max(0, Math.round(bounds.minX * s) - 16),
          top: Math.max(0, Math.round(bounds.minY * s) - 16),
        });
      }
    });
  };

  const renderCanvasObject = (obj: NoteCanvasObject, wrapRect?: CanvasRectBox) => {
    const selected = selectedObjId === obj.id;
    const isSettingsOpen = boxSettingsObjId === obj.id;
    const isFree = obj.placement === 'free';
    const isWrap = obj.placement === 'wrap';
    const inlineRect = obj.placement === 'inline' ? layout.inlinePositions[obj.id] : undefined;

    const startDrag = (e: React.MouseEvent) => {
      if (obj.locked) return;
      e.stopPropagation();
      setSelectedObjId(obj.id);
      const origX = isWrap && wrapRect ? wrapRect.left : inlineRect ? inlineRect.left : obj.x;
      const origY = isWrap && wrapRect ? wrapRect.top : inlineRect ? inlineRect.top : obj.y;
      interactionRef.current = {
        type: 'drag',
        objId: obj.id,
        startX: e.clientX,
        startY: e.clientY,
        origX,
        origY,
        origW: obj.width,
        origH: obj.height,
      };
    };

    const startResize = (dir: ResizeDir, e: React.MouseEvent) => {
      if (obj.locked) return;
      e.stopPropagation();
      e.preventDefault();
      const origX = isWrap && wrapRect ? wrapRect.left : inlineRect ? inlineRect.left : obj.x;
      const origY = isWrap && wrapRect ? wrapRect.top : inlineRect ? inlineRect.top : obj.y;
      interactionRef.current = {
        type: 'resize',
        objId: obj.id,
        dir,
        startX: e.clientX,
        startY: e.clientY,
        origX,
        origY,
        origW: obj.width,
        origH: obj.height,
      };
    };

    // Dedicated Frameless Image Object System
    if (obj.kind === 'image') {
      const imgSrc = resolveNoteImageSource(obj);
      const crop = normalizeImageCrop(obj.crop);
      const alignStyle: React.CSSProperties =
        obj.placement === 'inline'
          ? obj.align === 'center'
            ? { marginLeft: 'auto', marginRight: 'auto' }
            : obj.align === 'right'
            ? { marginLeft: 'auto', marginRight: '0' }
            : { marginLeft: '0', marginRight: 'auto' }
          : {};
      const imgWrapperStyle: React.CSSProperties = {
        width: `${obj.width}px`,
        height: `${obj.height}px`,
        zIndex: selected ? 40 + obj.layer : 10 + obj.layer,
        ...(isFree
          ? { position: 'absolute', left: `${obj.x}px`, top: `${obj.y}px` }
          : isWrap
          ? {
              position: 'absolute',
              left: `${wrapRect ? wrapRect.left : NOTE_CANVAS_PADDING}px`,
              top: `${wrapRect ? wrapRect.top : NOTE_CANVAS_PADDING}px`,
            }
          : { position: 'relative', ...alignStyle }),
      };
      const showToolbarBelow = isFree && obj.y < 72;
      const activeDims = activeResizeDims?.id === obj.id ? activeResizeDims : null;

      return (
        <div
          key={obj.id}
          ref={(el) => layout.registerObjectEl(obj.id, el)}
          data-canvas-object="true"
          data-object-kind="image"
          data-object-id={obj.id}
          data-placement={obj.placement}
          style={imgWrapperStyle}
          onMouseDown={(e) => {
            e.stopPropagation();
            setSelectedInlineImage(null);
            setSelectedObjId(obj.id);
            if (!obj.locked) startDrag(e);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setSelectedInlineImage(null);
            setSelectedObjId(obj.id);
            setImageMenuState({
              kind: 'canvas',
              obj,
              x: e.clientX,
              y: e.clientY,
            });
          }}
          className="group select-none"
        >
          {/* Floating Contextual Image Toolbar (shown ONLY when selected) */}
          {selected && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute left-0 ${showToolbarBelow ? 'top-full mt-2' : 'bottom-full mb-2'} z-50 flex flex-wrap items-center gap-1 p-1.5 rounded-lg border shadow-xl text-[11px] min-w-[460px] max-w-[660px]`}
              style={{
                backgroundColor: 'var(--pr-modal-bg)',
                borderColor: 'var(--pr-border-strong)',
                color: 'var(--pr-text-primary)',
              }}
            >
              <label className="flex items-center gap-1">
                <span className="opacity-70">W</span>
                <input
                  type="number"
                  min={32}
                  max={6000}
                  value={obj.width}
                  onChange={(e) => {
                    const nextW = Math.max(32, Math.round(Number(e.target.value) || 32));
                    const aspect = obj.height > 0 ? obj.width / obj.height : 1;
                    const nextH = obj.aspectLocked !== false ? Math.max(32, Math.round(nextW / aspect)) : obj.height;
                    pushNoteUndoSnapshot();
                    updateObject(obj.id, { width: nextW, height: nextH });
                  }}
                  className="pr-input w-14 py-0.5 px-1 text-[11px] font-mono"
                />
              </label>
              <label className="flex items-center gap-1">
                <span className="opacity-70">H</span>
                <input
                  type="number"
                  min={32}
                  max={6000}
                  value={obj.height}
                  onChange={(e) => {
                    const nextH = Math.max(32, Math.round(Number(e.target.value) || 32));
                    const aspect = obj.height > 0 ? obj.width / obj.height : 1;
                    const nextW = obj.aspectLocked !== false ? Math.max(32, Math.round(nextH * aspect)) : obj.width;
                    pushNoteUndoSnapshot();
                    updateObject(obj.id, { width: nextW, height: nextH });
                  }}
                  className="pr-input w-14 py-0.5 px-1 text-[11px] font-mono"
                />
              </label>

              <button
                type="button"
                onClick={() => updateObject(obj.id, { aspectLocked: obj.aspectLocked === false })}
                className="pr-btn py-0.5 px-1.5 text-[10px]"
                style={{ color: obj.aspectLocked !== false ? 'var(--pr-accent)' : undefined }}
                title={obj.aspectLocked !== false ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}
              >
                {obj.aspectLocked !== false ? <Lock size={11} /> : <Unlock size={11} />} Ratio
              </button>

              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, {
                    width: obj.naturalWidth || obj.width,
                    height: obj.naturalHeight || obj.height,
                    crop: null,
                    rotation: 0,
                  });
                }}
                className="pr-btn py-0.5 px-1.5 text-[10px]"
                title="Restore original image dimensions & clear crop/rotation"
              >
                1:1
              </button>

              <button
                type="button"
                onClick={() => {
                  const targetW = Math.max(120, layout.effectiveCanvasWidth - NOTE_CANVAS_PADDING * 2);
                  const ratio = obj.height > 0 ? obj.width / obj.height : 1;
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, { width: targetW, height: Math.max(32, Math.round(targetW / ratio)) });
                }}
                className="pr-btn py-0.5 px-1.5 text-[10px]"
                title="Fit image width to canvas"
              >
                Fit
              </button>

              <button
                type="button"
                onClick={() => setCropTargetObjId(obj.id)}
                className="pr-btn py-0.5 px-1.5 text-[10px]"
                title="Non-destructive crop"
              >
                <Crop size={11} /> Crop
              </button>

              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, { rotation: ((obj.rotation || 0) - 90 + 360) % 360 });
                }}
                className="pr-btn p-1"
                title="Rotate 90° anticlockwise"
              >
                <RotateCcw size={11} />
              </button>
              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, { rotation: ((obj.rotation || 0) + 90) % 360 });
                }}
                className="pr-btn p-1"
                title="Rotate 90° clockwise"
              >
                <RotateCw size={11} />
              </button>
              <input
                type="number"
                min={-360}
                max={360}
                value={Math.round(obj.rotation || 0)}
                onChange={(e) => updateObject(obj.id, { rotation: Number(e.target.value) || 0 })}
                title="Custom rotation angle (degrees)"
                className="pr-input w-12 py-0.5 px-1 text-[10px] font-mono"
              />

              <select
                value={obj.wrapMode || (obj.placement === 'wrap' ? 'square' : obj.placement === 'inline' ? 'inline' : 'free')}
                onChange={(e) => {
                  const wm = e.target.value as NoteImageWrapMode;
                  pushNoteUndoSnapshot();
                  const placement: NoteObjectPlacement = wm === 'square' ? 'wrap' : wm === 'inline' ? 'inline' : 'free';
                  updateObject(obj.id, {
                    wrapMode: wm,
                    placement,
                    wrapSide: placement === 'wrap' ? obj.wrapSide || 'left' : undefined,
                  });
                }}
                className="pr-input py-0.5 px-1 text-[10px]"
                title="Image placement & text wrap mode"
              >
                <option value="inline">Inline</option>
                <option value="square">Square Wrap</option>
                <option value="top_bottom">Top &amp; Bottom</option>
                <option value="free">Free Float</option>
              </select>

              {obj.placement === 'inline' && (
                <div className="flex items-center gap-0.5">
                  {(['left', 'center', 'right'] as NoteImageAlign[]).map((al) => (
                    <button
                      key={al}
                      type="button"
                      onClick={() => updateObject(obj.id, { align: al })}
                      className="pr-btn p-1"
                      style={{ color: (obj.align || 'left') === al ? 'var(--pr-accent)' : undefined }}
                      title={`Align ${al}`}
                    >
                      {al === 'left' ? <AlignLeft size={10} /> : al === 'center' ? <AlignCenter size={10} /> : <AlignRight size={10} />}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  replaceTargetObjIdRef.current = obj.id;
                  replaceImageInputRef.current?.click();
                }}
                className="pr-btn p-1"
                title="Replace image"
              >
                <Replace size={11} />
              </button>
              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
                  const dup: NoteCanvasObject = {
                    ...obj,
                    id: crypto.randomUUID(),
                    x: obj.x + 24,
                    y: obj.y + 24,
                    layer: nextLayer,
                    locked: false,
                  };
                  setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, dup] }));
                  setSelectedObjId(dup.id);
                  setSaveState('dirty');
                }}
                className="pr-btn p-1"
                title="Duplicate image"
              >
                <Copy size={11} />
              </button>
              <button
                type="button"
                onClick={() => void copyImageToClipboard(obj)}
                className="pr-btn py-0.5 px-1.5 text-[10px]"
                title="Copy image to clipboard"
              >
                Copy Img
              </button>
              {obj.imageFileId && (
                <button
                  type="button"
                  onClick={() =>
                    void downloadProtectedFile(obj.imageFileId!, obj.originalFileName || obj.title || 'image')
                  }
                  className="pr-btn p-1"
                  title="Download unmodified original image"
                >
                  <Download size={11} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setPreviewImageObj(obj)}
                className="pr-btn p-1"
                title="Preview original unmodified image"
              >
                <Eye size={11} />
              </button>
              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, { layer: obj.layer + 1 });
                }}
                className="pr-btn py-0.5 px-1 text-[10px]"
                title="Bring forward"
              >
                <Layers size={10} />+
              </button>
              <button
                type="button"
                onClick={() => {
                  pushNoteUndoSnapshot();
                  updateObject(obj.id, { layer: Math.max(0, obj.layer - 1) });
                }}
                className="pr-btn py-0.5 px-1 text-[10px]"
                title="Send backward"
              >
                <Layers size={10} />-
              </button>
              <button
                type="button"
                onClick={() => updateObject(obj.id, { locked: !obj.locked })}
                className="pr-btn p-1"
                title={obj.locked ? 'Unlock image position' : 'Lock image position'}
              >
                {obj.locked ? <Unlock size={11} /> : <Lock size={11} />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setImageMenuState({
                    kind: 'canvas',
                    obj,
                    x: rect.left,
                    y: rect.bottom + 4,
                  });
                }}
                className="pr-btn p-1"
                title="Image actions menu"
                aria-label="Image actions menu"
              >
                <MoreVertical size={11} />
              </button>
              <button
                type="button"
                onClick={() => void deleteImageWithConfirm(obj)}
                className="pr-btn p-1"
                style={{ color: 'var(--pr-error)' }}
                title="Delete image"
              >
                <Trash2 size={11} />
              </button>
            </div>
          )}

          {/* Frameless Image Viewport with Non-Destructive Crop & Rotation */}
          <div
            className="relative w-full h-full overflow-hidden rounded"
            style={{
              outline: selected ? '2px solid var(--pr-notes-handle)' : undefined,
              cursor: obj.locked ? 'default' : 'move',
              transform: obj.rotation ? `rotate(${obj.rotation}deg)` : undefined,
              transformOrigin: 'center center',
            }}
          >
            {imgSrc ? (
              crop ? (
                <AuthenticatedImg
                  src={imgSrc}
                  alt={obj.altText || obj.title || 'Note image'}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  style={{
                    position: 'absolute',
                    maxWidth: 'none',
                    width: `${(100 / crop.width).toFixed(4)}%`,
                    height: `${(100 / crop.height).toFixed(4)}%`,
                    left: `${(-(crop.x / crop.width) * 100).toFixed(4)}%`,
                    top: `${(-(crop.y / crop.height) * 100).toFixed(4)}%`,
                    objectFit: 'fill',
                    pointerEvents: 'none',
                  }}
                />
              ) : (
                <AuthenticatedImg
                  src={imgSrc}
                  alt={obj.altText || obj.title || 'Note image'}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  style={{ width: '100%', height: '100%', objectFit: 'fill', display: 'block', pointerEvents: 'none' }}
                />
              )
            ) : (
              <div
                className="w-full h-full flex flex-col items-center justify-center gap-2 border rounded p-3 text-center text-xs"
                style={{
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  borderColor: 'var(--pr-warning)',
                  color: 'var(--pr-text-secondary)',
                }}
              >
                <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                  Image attachment missing
                </div>
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    replaceTargetObjIdRef.current = obj.id;
                    replaceImageInputRef.current?.click();
                  }}
                  className="pr-btn pr-btn-primary py-1 px-2.5 text-[11px]"
                >
                  Relink Image
                </button>
              </div>
            )}
          </div>

          {/* Live W × H dimensions pill during resize */}
          {activeDims && (
            <div
              className="absolute -bottom-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow z-50"
              style={{ backgroundColor: 'var(--pr-modal-bg)', border: '1px solid var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              {activeDims.w} × {activeDims.h} px
            </div>
          )}

          {/* 8 Zoom-Accurate Image Resize Handles */}
          {selected &&
            !obj.locked &&
            HANDLES.map((h) => (
              <div
                key={h.dir}
                onMouseDown={(e) => startResize(h.dir, e)}
                style={{
                  cursor: h.cursor,
                  backgroundColor: 'var(--pr-notes-handle)',
                  borderColor: 'var(--pr-app-bg)',
                }}
                className={`absolute w-3 h-3 rounded-full border z-30 ${h.className}`}
              />
            ))}
        </div>
      );
    }

    const style: React.CSSProperties = {
      width: `${obj.width}px`,
      minHeight: obj.displayMode === 'collapsed' ? '40px' : `${obj.height}px`,
      maxHeight: obj.displayMode === 'compact' ? `${obj.height}px` : undefined,
      backgroundColor: obj.bgColor || 'var(--pr-notes-box-bg)',
      borderColor: selected ? 'var(--pr-notes-handle)' : obj.borderColor || 'var(--pr-notes-box-border)',
      zIndex: 10 + obj.layer,
      ...(isFree
        ? { position: 'absolute', left: `${obj.x}px`, top: `${obj.y}px` }
        : isWrap
        ? {
            position: 'absolute',
            left: `${wrapRect ? wrapRect.left : NOTE_CANVAS_PADDING}px`,
            top: `${wrapRect ? wrapRect.top : NOTE_CANVAS_PADDING}px`,
          }
        : { position: 'relative', margin: '0' }),
    };

    const linkedTargetNote = obj.targetNoteId ? notes.find((n) => n.id === obj.targetNoteId) : null;
    const displayTitle = resolveObjectDisplayTitle(obj, linkedTargetNote?.title);

    return (
      <div
        key={obj.id}
        ref={(el) => layout.registerObjectEl(obj.id, el)}
        data-canvas-object="true"
        data-object-id={obj.id}
        data-placement={obj.placement}
        style={style}
        onMouseDown={(e) => {
          e.stopPropagation();
          setSelectedObjId(obj.id);
        }}
        className="rounded-lg border shadow-sm flex flex-col select-text"
      >
        {/* Object Header Bar — Single canonical display location for box title */}
        <div
          onMouseDown={startDrag}
          className="px-2.5 py-1.5 border-b flex items-center justify-between gap-2 text-xs select-none"
          style={{
            borderColor: 'var(--pr-border)',
            cursor: obj.locked ? 'default' : 'grab',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderTopLeftRadius: '7px',
            borderTopRightRadius: '7px',
          }}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <Move size={11} className="opacity-50 shrink-0" />
            <input
              value={obj.title}
              placeholder={displayTitle}
              aria-label={`Box title: ${displayTitle}`}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === ' ') e.stopPropagation();
              }}
              onChange={(e) => updateObject(obj.id, { title: e.target.value })}
              className="bg-transparent font-medium text-xs outline-none truncate flex-1 select-text"
              style={{ color: 'var(--pr-heading)' }}
            />
            {obj.childNoteId && (
              <span
                className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                style={{ backgroundColor: 'var(--pr-button-bg)', color: 'var(--pr-accent)' }}
              >
                Synced Child
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0" onMouseDown={(e) => e.stopPropagation()}>
            <button
              onClick={() =>
                updateObject(obj.id, {
                  displayMode: obj.displayMode === 'collapsed' ? 'expanded' : 'collapsed',
                })
              }
              title={obj.displayMode === 'collapsed' ? 'Expand box' : 'Collapse box'}
              className="p-0.5 opacity-70 hover:opacity-100"
            >
              {obj.displayMode === 'collapsed' ? <Maximize2 size={11} /> : <Minimize2 size={11} />}
            </button>
            <button
              onClick={() => setBoxSettingsObjId(isSettingsOpen ? null : obj.id)}
              title="Box settings"
              className="p-0.5 opacity-70 hover:opacity-100"
            >
              <Settings size={11} />
            </button>
          </div>
        </div>

        {/* Box Settings Popover */}
        {isSettingsOpen && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="p-2.5 border-b text-[11px] space-y-2"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Placement:</span>
              {(['inline', 'wrap', 'free'] as NoteObjectPlacement[]).map((pl) => (
                <button
                  key={pl}
                  onClick={() => updateObject(obj.id, { placement: pl, wrapSide: pl === 'wrap' ? (obj.wrapSide || 'left') : undefined })}
                  className="px-2 py-0.5 rounded border capitalize"
                  style={{
                    borderColor: obj.placement === pl ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: obj.placement === pl ? 'var(--pr-button-bg)' : 'transparent',
                  }}
                >
                  {pl}
                </button>
              ))}
              {obj.placement === 'wrap' && (
                <button
                  onClick={() =>
                    updateObject(obj.id, { wrapSide: obj.wrapSide === 'right' ? 'left' : 'right' })
                  }
                  className="px-2 py-0.5 rounded border"
                  style={{ borderColor: 'var(--pr-border)' }}
                >
                  Float: {obj.wrapSide || 'left'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Display:</span>
              {(['expanded', 'compact', 'collapsed'] as NoteBoxDisplayMode[]).map((dm) => (
                <button
                  key={dm}
                  onClick={() => updateObject(obj.id, { displayMode: dm })}
                  className="px-2 py-0.5 rounded border capitalize"
                  style={{
                    borderColor: obj.displayMode === dm ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: obj.displayMode === dm ? 'var(--pr-button-bg)' : 'transparent',
                  }}
                >
                  {dm}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() =>
                  setColorPickerTarget({
                    objId: obj.id,
                    field: 'bgColor',
                    current: obj.bgColor || '#1D222D',
                  })
                }
                className="pr-btn py-0.5 px-2 text-[11px]"
              >
                <Palette size={11} /> Fill
              </button>
              <button
                onClick={() =>
                  setColorPickerTarget({
                    objId: obj.id,
                    field: 'borderColor',
                    current: obj.borderColor || '#353E4F',
                  })
                }
                className="pr-btn py-0.5 px-2 text-[11px]"
              >
                Border
              </button>
              <button
                onClick={() => updateObject(obj.id, { layer: obj.layer + 1 })}
                className="pr-btn py-0.5 px-2 text-[11px]"
              >
                Front
              </button>
              <button
                onClick={() => updateObject(obj.id, { layer: Math.max(0, obj.layer - 1) })}
                className="pr-btn py-0.5 px-2 text-[11px]"
              >
                Back
              </button>
              <button
                onClick={() => updateObject(obj.id, { locked: !obj.locked })}
                className="pr-btn py-0.5 px-2 text-[11px]"
              >
                {obj.locked ? <Unlock size={11} /> : <Lock size={11} />}
                {obj.locked ? 'Unlock' : 'Lock'}
              </button>
              <button
                onClick={() => {
                  pushNoteUndoSnapshot();
                  setDraftDoc((prev) => ({
                    ...prev,
                    objects: prev.objects.filter((o) => o.id !== obj.id),
                  }));
                  setSelectedObjId(null);
                  setBoxSettingsObjId(null);
                  setSaveState('dirty');
                }}
                className="pr-btn py-0.5 px-2 text-[11px]"
                style={{ color: 'var(--pr-error)' }}
              >
                <Trash2 size={11} /> Remove
              </button>
            </div>

            {obj.kind === 'embed' && (
              <div className="pt-1 border-t space-y-1.5" style={{ borderColor: 'var(--pr-border)' }}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Link Style:</span>
                  {(['embed', 'bookmark', 'link'] as EmbedPresentation[]).map((modeOpt) => (
                    <button
                      key={modeOpt}
                      type="button"
                      onClick={() =>
                        updateObject(obj.id, {
                          embedPresentation: modeOpt,
                          originalUrl: obj.originalUrl || obj.url,
                          height: modeOpt === 'embed' ? Math.max(obj.height, 280) : Math.min(obj.height, 130),
                        })
                      }
                      className="px-2 py-0.5 rounded border capitalize"
                      style={{
                        borderColor: obj.embedPresentation === modeOpt ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: obj.embedPresentation === modeOpt ? 'var(--pr-button-bg)' : 'transparent',
                      }}
                    >
                      {modeOpt}
                    </button>
                  ))}
                </div>
                {(obj.originalUrl || obj.url) && (
                  <button
                    type="button"
                    onClick={() => {
                      const dest = obj.originalUrl || obj.url || '';
                      const yt = parseYouTubeInput(dest);
                      const openDest = yt ? resolveYouTubeOpenUrl(yt) : dest;
                      const anchorHtml = buildSafeWebLinkHtml(openDest, obj.title || displayTitle || openDest);
                      const targetEl = flowEditorRef.current;
                      if (!anchorHtml || !targetEl) return;
                      pushNoteUndoSnapshot();
                      targetEl.focus();
                      document.execCommand('insertHTML', false, `<p>${anchorHtml}</p>`);
                      syncActiveEditableRegion(targetEl);
                      setDraftDoc((prev) => ({
                        ...prev,
                        objects: prev.objects.filter((o) => o.id !== obj.id),
                      }));
                      setSelectedObjId(null);
                      setBoxSettingsObjId(null);
                      setSaveState('dirty');
                      toast('Converted embed to normal inline link', 'success');
                    }}
                    className="pr-btn py-1 px-2 text-[11px] w-full justify-center"
                  >
                    <Link2 size={11} /> Convert to Normal Inline Link
                  </button>
                )}
              </div>
            )}

            {obj.kind === 'textbox' && (
              <div className="pt-1 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                <button
                  onClick={() => promoteBoxToSeparateNote(obj)}
                  className="pr-btn pr-btn-primary py-1 px-2.5 text-[11px] w-full justify-center"
                >
                  <ExternalLink size={11} />
                  {obj.childNoteId ? 'Open Linked Separate Note' : 'Open as Separate Note (Synced Child)'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Object Body */}
        {obj.displayMode !== 'collapsed' && (
          <div
            className={`p-3 flex-1 text-xs ${obj.displayMode === 'compact' ? 'overflow-y-auto' : ''}`}
            style={{ color: 'var(--pr-text-primary)' }}
          >
            {obj.kind === 'textbox' && (
              <div
                ref={(el) => {
                  if (el) void hydrateProtectedImagesInContainer(el);
                }}
                contentEditable={!obj.locked}
                suppressContentEditableWarning
                data-textbox-id={obj.id}
                onFocus={(e) => {
                  activeEditorElRef.current = e.currentTarget;
                }}
                onBlur={(e) => {
                  const clean = readDehydratedCleanHtml(e.currentTarget);
                  if (clean !== (obj.htmlContent || '')) {
                    updateObject(obj.id, { htmlContent: clean }, true);
                  }
                }}
                onPaste={handlePasteUniversal}
                onKeyDown={handleEditorKeyDown}
                onMouseOver={handleEditorLinkHover}
                onClick={handleMathNodeClick}
                onDoubleClick={handleMathNodeClick}
                onContextMenu={handleEditorImageContextMenu}
                onKeyUp={handleEditorKeyUp}
                dangerouslySetInnerHTML={{ __html: sanitizeHtmlSafe(obj.htmlContent || '') }}
                className="outline-none min-h-[70px] leading-relaxed notes-prose"
              />
            )}

            {obj.kind === 'embed' && (obj.originalUrl || obj.url) && (() => {
              const rawSourceUrl = (obj.originalUrl || obj.url || '').trim();
              const ytParsed = parseYouTubeInput(rawSourceUrl) || parseYouTubeInput(obj.url || '');
              const openDestUrl = ytParsed ? resolveYouTubeOpenUrl(ytParsed) : (obj.url || rawSourceUrl);
              const safeDest = parseSafeWebUrl(openDestUrl);
              const domainLabel = safeDest.ok ? safeDest.displayDomain : formatLinkHostLabel(openDestUrl);
              const previewFailed = Boolean(embedPreviewFailedIds[obj.id]);

              if (obj.embedPresentation === 'embed' && ytParsed) {
                return (
                  <div className="w-full rounded-md overflow-hidden border" style={{ borderColor: 'var(--pr-border)', height: Math.max(220, obj.height - 56) }}>
                    <YouTubeEmbedPlayer
                      url={obj.url || ytParsed.watchUrl}
                      originalUrl={obj.originalUrl || ytParsed.originalUrl}
                      title={displayTitle}
                      height={Math.max(220, obj.height - 56)}
                      onOpenError={(msg, fallbackUrl) => {
                        setFailedExternalLinkBanner({ url: fallbackUrl, message: msg });
                        toast(msg, 'error');
                      }}
                    />
                  </div>
                );
              }

              const renderFallbackCard = (subtitle?: string) => (
                <div
                  role="button"
                  tabIndex={0}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (safeDest.ok) void handleOpenExternalLink(safeDest.href);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      if (safeDest.ok) void handleOpenExternalLink(safeDest.href);
                    }
                  }}
                  className="p-2.5 rounded border flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  style={{
                    borderColor: 'var(--pr-border)',
                    backgroundColor: 'var(--pr-panel-bg)',
                  }}
                  title={safeDest.ok ? `Open ${safeDest.href}` : openDestUrl}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-medium truncate hover:underline" style={{ color: 'var(--pr-link)' }}>
                      {displayTitle || domainLabel}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                      {subtitle ? `${subtitle} · ` : ''}{openDestUrl}
                    </div>
                  </div>
                  {safeDest.ok && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void copyUrlToClipboard(safeDest.href).then((ok) => {
                            if (ok) toast('Copied URL to clipboard', 'success');
                          });
                        }}
                        className="pr-btn py-1 px-2 text-[11px]"
                        title="Copy URL"
                      >
                        <Copy size={11} /> Copy
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpenExternalLink(safeDest.href);
                        }}
                        className="pr-btn pr-btn-primary py-1 px-2 text-[11px]"
                        title="Open original page in browser"
                      >
                        <ExternalLink size={11} /> Open
                      </button>
                    </div>
                  )}
                </div>
              );

              if (obj.embedPresentation === 'embed' && obj.embedKind === 'image' && safeDest.ok && !previewFailed) {
                return (
                  <div className="space-y-1.5">
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleOpenExternalLink(safeDest.href);
                      }}
                      className="cursor-pointer rounded overflow-hidden border"
                      style={{ borderColor: 'var(--pr-border)' }}
                      title={`Click to open ${safeDest.href}`}
                    >
                      <img
                        src={safeDest.href}
                        alt={displayTitle}
                        loading="lazy"
                        decoding="async"
                        onError={() => setEmbedPreviewFailedIds((prev) => ({ ...prev, [obj.id]: true }))}
                        className="w-full h-auto rounded mx-auto"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpenExternalLink(safeDest.href);
                        }}
                        className="truncate hover:underline text-left"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        {displayTitle} · {domainLabel}
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyUrlToClipboard(safeDest.href).then((ok) => {
                              if (ok) toast('Copied URL', 'success');
                            });
                          }}
                          className="pr-btn py-0.5 px-1.5 text-[10px]"
                        >
                          <Copy size={10} /> Copy
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleOpenExternalLink(safeDest.href);
                          }}
                          className="pr-btn py-0.5 px-2 text-[10px]"
                        >
                          <ExternalLink size={10} /> Open original
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              if (obj.embedPresentation === 'embed' && obj.embedKind === 'pdf' && safeDest.ok && !previewFailed) {
                return (
                  <div className="space-y-1.5">
                    <iframe
                      src={safeDest.href}
                      title={displayTitle}
                      referrerPolicy="strict-origin-when-cross-origin"
                      onError={() => setEmbedPreviewFailedIds((prev) => ({ ...prev, [obj.id]: true }))}
                      className="w-full h-52 rounded border"
                      style={{ borderColor: 'var(--pr-border)' }}
                    />
                    {renderFallbackCard('PDF embed')}
                  </div>
                );
              }

              return renderFallbackCard(
                previewFailed
                  ? 'Preview unavailable'
                  : obj.embedPresentation === 'link'
                  ? domainLabel
                  : `${domainLabel} · Bookmark`
              );
            })()}

            {obj.kind === 'note_link' && (
              <div className="space-y-1.5">
                {linkedTargetNote ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => setActiveNoteId(linkedTargetNote.id)}
                        className="font-semibold hover:underline flex items-center gap-1.5 min-w-0 truncate"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        <FileText size={12} className="shrink-0" />
                        <span className="truncate">
                          {shouldShowSecondaryNoteTitle(displayTitle, linkedTargetNote.title)
                            ? `Open: ${linkedTargetNote.title}`
                            : 'Open Linked Note'}
                        </span>
                      </button>
                      <span className="text-[10px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                        Internal Note
                      </span>
                    </div>
                    {obj.noteLinkPresentation !== 'inline' && (
                      <p className="text-[11px] line-clamp-3" style={{ color: 'var(--pr-text-secondary)' }}>
                        {linkedTargetNote.plainTextExcerpt || 'Empty note'}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                    Linked note was moved to Recycle Bin or deleted.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Live W × H dimensions pill during resize */}
        {activeResizeDims?.id === obj.id && (
          <div
            className="absolute -bottom-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow z-50"
            style={{ backgroundColor: 'var(--pr-modal-bg)', border: '1px solid var(--pr-border)', color: 'var(--pr-heading)' }}
          >
            {activeResizeDims.w} × {activeResizeDims.h} px
          </div>
        )}

        {/* 8 Direct Mouse Resize Handles (strictly visible ONLY when selected & unlocked) */}
        {selected &&
          !obj.locked &&
          HANDLES.map((h) => (
            <div
              key={h.dir}
              onMouseDown={(e) => startResize(h.dir, e)}
              style={{
                cursor: h.cursor,
                backgroundColor: 'var(--pr-notes-handle)',
                borderColor: 'var(--pr-app-bg)',
              }}
              className={`absolute w-2.5 h-2.5 rounded-full border ${h.className}`}
            />
          ))}
      </div>
    );
  };

  return (
    <div className="flex h-[calc(100vh-100px)] overflow-hidden">
      {/* Local Left Sidebar: Folder & Notes Explorer */}
      <aside
        className="w-64 shrink-0 border-r flex flex-col"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="p-3 border-b space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
          <div className="flex items-center gap-1.5">
            <button onClick={() => createNote()} className="pr-btn pr-btn-primary text-xs flex-1 justify-center">
              <FilePlus2 size={13} /> New Note
            </button>
            <button
              onClick={() => setFolderModalOpen(true)}
              title="New Folder"
              className="pr-btn p-1.5"
            >
              <FolderPlus size={14} />
            </button>
            <button
              onClick={() => importInputRef.current?.click()}
              title="Import .procurator Note Package"
              className="pr-btn p-1.5"
            >
              <Upload size={14} />
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".procurator,.json"
              className="hidden"
              onChange={handleImportPackage}
            />
          </div>
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes..."
            className="pr-input w-full text-xs"
          />
        </div>

        {/* Folder & Smart Views */}
        <div className="p-2 border-b space-y-0.5 text-xs" style={{ borderColor: 'var(--pr-border)' }}>
          {(
            [
              ['all', 'All Notes', notes.length],
              ['pinned', 'Pinned', notes.filter((n) => n.pinned).length],
              ['uncategorized', 'Uncategorized', notes.filter((n) => !n.folderId).length],
            ] as Array<[SidebarFilter, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              onClick={() => {
                if (safeNotesViewOpen) exitSafeNotesView();
                setSidebarFilter(id);
              }}
              className="w-full text-left px-2 py-1.5 rounded flex items-center justify-between"
              style={{
                backgroundColor: !safeNotesViewOpen && sidebarFilter === id ? 'var(--pr-button-bg)' : 'transparent',
                color: !safeNotesViewOpen && sidebarFilter === id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <span>{label}</span>
              <span className="text-[10px] font-mono opacity-70">{count}</span>
            </button>
          ))}

          {/* Dedicated Encrypted Safe Notes Section */}
          <div className="pt-1.5 mt-1.5 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            <button
              onClick={() => {
                setSafeNotesViewOpen(true);
                navigate('notes', { params: { safeVault: '1' }, label: 'Safe Notes', sensitive: true, skipTrack: true });
              }}
              className="w-full text-left px-2.5 py-2 rounded-md border flex items-center justify-between transition-colors"
              style={{
                backgroundColor: safeNotesViewOpen ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-alt-bg)',
                borderColor: safeNotesViewOpen ? 'var(--pr-accent)' : 'var(--pr-border)',
                color: safeNotesViewOpen ? 'var(--pr-heading)' : 'var(--pr-text-primary)',
              }}
              title="Open encrypted Safe Notes vault"
            >
              <span className="flex items-center gap-2 font-medium">
                {securityStatus?.config.vaultEnabled && !vaultLocked ? (
                  <ShieldCheck size={13} style={{ color: 'var(--pr-success)' }} />
                ) : (
                  <Lock size={13} style={{ color: 'var(--pr-accent)' }} />
                )}
                Safe Notes
              </span>
              <span
                className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  color:
                    securityStatus?.config.vaultEnabled && !vaultLocked
                      ? 'var(--pr-success)'
                      : 'var(--pr-text-secondary)',
                }}
              >
                {!securityStatus?.config.vaultEnabled
                  ? 'Off'
                  : vaultLocked
                  ? 'Locked'
                  : 'Open'}
              </span>
            </button>
          </div>

          {folders
            .filter((f) => showArchivedFolders || !f.archived || sidebarFilter === f.id)
            .map((f) => {
              const folderNoteCount = notes.filter((n) => n.folderId === f.id).length;
              const parentName = f.parentId ? folders.find((p) => p.id === f.parentId)?.name : null;
              return (
                <div
                  key={f.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setFolderMenuState({ folder: f, x: e.clientX, y: e.clientY });
                  }}
                  className="flex items-center justify-between px-2 py-1.5 rounded group"
                  style={{
                    backgroundColor: !safeNotesViewOpen && sidebarFilter === f.id ? 'var(--pr-button-bg)' : 'transparent',
                    color: !safeNotesViewOpen && sidebarFilter === f.id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                    opacity: f.archived ? 0.65 : 1,
                  }}
                >
                  <button
                    onClick={() => {
                      if (safeNotesViewOpen) exitSafeNotesView();
                      setSidebarFilter(f.id);
                      navigate('notes', { params: { folder: f.id }, label: f.name });
                    }}
                    className="flex items-center gap-1.5 truncate flex-1 text-left min-w-0"
                    title={parentName ? `${parentName} / ${f.name}` : f.name}
                  >
                    <Folder size={12} className="shrink-0" />
                    <span className="truncate">{f.name}</span>
                    {f.archived && (
                      <span className="text-[10px] shrink-0 opacity-75">(Archived)</span>
                    )}
                  </button>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setFolderMenuState({ folder: f, x: rect.right, y: rect.bottom + 4 });
                      }}
                      title="Folder actions"
                    >
                      <MoreVertical size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          {folders.some((f) => f.archived) && (
            <button
              type="button"
              onClick={() => setShowArchivedFolders((v) => !v)}
              className="w-full text-left px-2 py-1 text-[10px] hover:underline"
              style={{ color: 'var(--pr-text-secondary)' }}
            >
              {showArchivedFolders
                ? 'Hide archived folders'
                : `Show archived folders (${folders.filter((f) => f.archived).length})`}
            </button>
          )}
        </div>

        {/* Notes List */}
        <div className="px-2.5 pt-2 pb-1 flex items-center justify-between text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
          <span>Notes ({filteredNotes.length})</span>
          {filteredNotes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setNoteBulkMode((v) => !v);
                setSelectedNoteIds(new Set());
              }}
              className="hover:underline cursor-pointer"
              style={{ color: noteBulkMode ? 'var(--pr-accent)' : 'var(--pr-text-secondary)' }}
            >
              {noteBulkMode ? 'Done' : 'Select'}
            </button>
          )}
        </div>
        {(noteBulkMode || selectedNoteIds.size > 0) && (
          <div
            className="mx-2 mb-1 p-1.5 rounded border flex flex-wrap items-center justify-between gap-1 text-[11px]"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
          >
            <span className="font-mono-tabular">{selectedNoteIds.size} sel</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setSelectedNoteIds(
                    selectedNoteIds.size === filteredNotes.length
                      ? new Set()
                      : new Set(filteredNotes.map((x) => x.id))
                  )
                }
                className="underline cursor-pointer"
              >
                {selectedNoteIds.size === filteredNotes.length ? 'None' : 'All'}
              </button>
              <button
                type="button"
                disabled={selectedNoteIds.size === 0}
                onClick={() => {
                  setBulkNoteTargetFolderId('');
                  setBulkNoteFolderOpen(true);
                }}
                className="pr-btn px-1.5 py-0.5 text-[10px] disabled:opacity-40"
              >
                Move
              </button>
              <button
                type="button"
                disabled={selectedNoteIds.size === 0}
                onClick={() => void handleBulkDeleteNotes()}
                className="pr-btn px-1.5 py-0.5 text-[10px] disabled:opacity-40"
                style={{ color: 'var(--pr-error)' }}
              >
                Delete
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredNotes.length === 0 ? (
            <div className="p-4 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No notes here yet.
            </div>
          ) : (
            filteredNotes.map((n) => {
              const active = !safeNotesViewOpen && n.id === activeNoteId;
              const isBulkSel = selectedNoteIds.has(n.id);
              const handleSelectCard = (e: React.MouseEvent | React.KeyboardEvent) => {
                if ('ctrlKey' in e && (e.ctrlKey || e.metaKey || noteBulkMode)) {
                  e.preventDefault();
                  setSelectedNoteIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(n.id)) next.delete(n.id);
                    else next.add(n.id);
                    return next;
                  });
                  return;
                }
                if (safeNotesViewOpen) exitSafeNotesView();
                setActiveNoteId(n.id);
                navigate('notes', {
                  entityId: n.id,
                  params: n.folderId ? { folder: n.folderId } : undefined,
                  label: n.title,
                });
              };
              return (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  draggable
                  onDragStart={(e) => {
                    const dragNotes =
                      selectedNoteIds.has(n.id) && selectedNoteIds.size > 1
                        ? notes.filter((item) => selectedNoteIds.has(item.id))
                        : [n];
                    const payload = serializeNoteDragPayload(
                      dragNotes.map((item) => ({
                        id: item.id,
                        title: item.title,
                        folderName: item.folderId
                          ? folders.find((f) => f.id === item.folderId)?.name || null
                          : null,
                      }))
                    );
                    e.dataTransfer.setData(PROCURATOR_NOTE_DRAG_MIME, payload);
                    e.dataTransfer.effectAllowed = 'link';
                    startDragSession({
                      itemType: 'note',
                      sourceModule: 'notes',
                      operation: 'copy',
                      items: dragNotes.map((item) => ({
                        id: item.id,
                        name: item.title,
                        kind: 'note',
                        sourceModule: 'notes',
                      })),
                    });
                  }}
                  onDragEnd={endDragSession}
                  onClick={handleSelectCard}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectCard(e);
                    }
                  }}
                  className="w-full text-left p-2.5 rounded border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: isBulkSel
                      ? 'var(--pr-accent-subtle-bg)'
                      : active
                      ? 'var(--pr-panel-bg)'
                      : 'transparent',
                    borderColor: isBulkSel || active ? 'var(--pr-accent)' : 'transparent',
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                      {(noteBulkMode || isBulkSel) && (
                        <input
                          type="checkbox"
                          checked={isBulkSel}
                          onChange={() =>
                            setSelectedNoteIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(n.id)) next.delete(n.id);
                              else next.add(n.id);
                              return next;
                            })
                          }
                          onClick={(e) => e.stopPropagation()}
                        />
                      )}
                      <span className="text-xs font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                        {n.title}
                      </span>
                    </span>
                    {n.pinned && <Pin size={11} style={{ color: 'var(--pr-accent)' }} />}
                  </div>
                  {n.parentNoteId && (
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--pr-accent)' }}>
                      ↳ Shared Child Note
                    </div>
                  )}
                  <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                    {n.plainTextExcerpt || 'Empty document'}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="p-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
          <button
            onClick={() => setRecycleBinOpen(true)}
            className="pr-btn text-xs w-full justify-start"
          >
            <Trash2 size={13} /> Trash / Recycle Bin
          </button>
        </div>
      </aside>

      {/* Main Unified Editor Workspace or Encrypted Safe Notes Vault */}
      {safeNotesViewOpen ? (
        <SafeNotesWorkspace
          onBackToGeneral={exitSafeNotesView}
          onMovedToGeneral={async (ordinaryNoteId) => {
            exitSafeNotesView();
            await loadAll();
            setActiveNoteId(ordinaryNoteId);
          }}
        />
      ) : !activeNote ? (
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          {notesLoadStatus === 'loading' ? (
            <>
              <FileText size={30} className="mb-3 opacity-50 animate-pulse" style={{ color: 'var(--pr-icon)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Loading Notes…
              </div>
              <p className="text-xs mt-1 max-w-sm" style={{ color: 'var(--pr-text-secondary)' }}>
                Checking your local notes library and attachments.
              </p>
            </>
          ) : notesLoadStatus === 'failed' ? (
            <>
              <AlertTriangle size={30} className="mb-3" style={{ color: 'var(--pr-warning)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Unable to load notes right now
              </div>
              <p className="text-xs mt-1 mb-4 max-w-md" style={{ color: 'var(--pr-text-secondary)' }}>
                {notesLoadError || 'A local error interrupted loading notes. Your saved notes and attachments were not deleted.'}
              </p>
              <button type="button" onClick={() => void loadAll()} className="pr-btn pr-btn-primary text-xs">
                Retry Loading Notes
              </button>
            </>
          ) : (
            <>
              <FileText size={32} className="mb-3 opacity-50" style={{ color: 'var(--pr-icon)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                General Notes Workspace
              </div>
              <p className="text-xs mt-1 mb-4 max-w-md" style={{ color: 'var(--pr-text-secondary)' }}>
                Type naturally on a continuous document canvas, render KaTeX equations, and drop in movable/resizable text boxes, URL embeds, or synced child notes whenever you need spatial structure.
              </p>
              <button onClick={() => createNote()} className="pr-btn pr-btn-primary text-xs">
                <Plus size={14} /> Create First Note
              </button>
            </>
          )}
        </main>
      ) : (
        <main
          className={
            isFullscreenNotes
              ? 'fixed inset-0 z-50 flex flex-col shadow-2xl'
              : 'flex-1 flex flex-col overflow-hidden relative'
          }
          style={{ backgroundColor: 'var(--pr-app-bg)' }}
        >
          {/* Hidden image pickers */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void uploadAndInsertNoteImage(f);
            }}
          />
          <input
            ref={replaceImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              const targetId = replaceTargetObjIdRef.current;
              replaceTargetObjIdRef.current = null;
              if (f && targetId) void replaceNoteImage(targetId, f);
            }}
          />
          <input
            ref={slotAttachInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              const target = pendingAttachPlaceholderRef.current;
              pendingAttachPlaceholderRef.current = null;
              if (!f || !target || !activeNote) return;
              const targetNoteId = activeNote.id;
              void uploadSingleNoteImageFile(targetNoteId, f)
                .then((uploaded) => {
                  if (activeNoteIdRef.current !== targetNoteId || !target.placeholderEl.isConnected) return;
                  pushNoteUndoSnapshot();
                  const img = document.createElement('img');
                  img.className = 'pr-note-inline-img';
                  img.setAttribute('data-pr-file-id', uploaded.id);
                  img.setAttribute('src', `/api/files/${uploaded.id}/content`);
                  if (uploaded.naturalWidth) img.setAttribute('data-pr-natural-w', String(uploaded.naturalWidth));
                  if (uploaded.naturalHeight) img.setAttribute('data-pr-natural-h', String(uploaded.naturalHeight));
                  img.setAttribute('alt', f.name || target.placeholderEl.getAttribute('data-pr-placeholder-alt') || 'Image');
                  target.placeholderEl.replaceWith(img);
                  if (target.slotId) failedPasteSlotsRef.current.delete(target.slotId);
                  void hydrateProtectedImagesInContainer(target.editorEl || flowEditorRef.current);
                  syncActiveEditableRegion(target.editorEl || flowEditorRef.current);
                  layout.measureFlowContentBottom();
                  layout.measureAllLayoutBoxes();
                  setSaveState('dirty');
                  toast(`Attached "${f.name}" cleanly`, 'success');
                })
                .catch((err) => {
                  toast(err instanceof Error ? err.message : 'Could not attach image', 'error');
                });
            }}
          />

          {/* Distraction-free floating exit pill */}
          {isFullscreenNotes && isDistractionFree && (
            <div className="fixed top-3 right-4 z-[60] flex items-center gap-1.5">
              <button
                onClick={() => setIsDistractionFree(false)}
                className="pr-btn py-1 px-2.5 text-[11px] shadow-lg"
                title="Show note toolbars (Esc)"
              >
                <Maximize size={12} /> Show Toolbars
              </button>
              <button
                onClick={() => toggleFullscreenNotes(false)}
                className="pr-btn py-1 px-2.5 text-[11px] shadow-lg"
                title="Exit Full Screen"
              >
                <Minimize2 size={12} /> Exit Full
              </button>
            </div>
          )}

          {/* Return to Tools & Components Banner when opened from a component */}
          {currentLocation.params?.returnToComponentId && !(isFullscreenNotes && isDistractionFree) && (
            <div
              className="px-4 py-1.5 border-b flex items-center justify-between gap-2 text-xs"
              style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', borderColor: 'var(--pr-border)' }}
            >
              <button
                type="button"
                onClick={() =>
                  navigate('tools-components', {
                    entityId: currentLocation.params?.returnToComponentId,
                    label: currentLocation.params?.returnToComponentName || 'Component',
                    params: { detailSection: 'notes' },
                  })
                }
                className="inline-flex items-center gap-1.5 font-medium hover:underline"
                style={{ color: 'var(--pr-accent)' }}
              >
                <ArrowLeft size={13} /> Back to{' '}
                {currentLocation.params?.returnToComponentName || 'Component'}
              </button>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Edits here sync immediately with the component
              </span>
            </div>
          )}

          {/* Shared Child Note Parent Breadcrumb Banner */}
          {activeNote.parentNoteId && !(isFullscreenNotes && isDistractionFree) && (
            <div
              className="px-4 py-1.5 border-b flex items-center justify-between text-xs"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="flex items-center gap-2">
                <span style={{ color: 'var(--pr-accent)' }}>Linked Shared Child Note</span>
                {parentNoteInfo && (
                  <button
                    onClick={() => setActiveNoteId(parentNoteInfo.id)}
                    className="underline font-medium"
                    style={{ color: 'var(--pr-heading)' }}
                  >
                    ← Return to &ldquo;{parentNoteInfo.title}&rdquo;
                  </button>
                )}
              </div>
              <button onClick={detachChildNote} className="pr-btn py-0.5 text-[11px]">
                <Unlink size={11} /> Detach as Independent Copy
              </button>
            </div>
          )}

          {/* Note Header & Formatting Toolbar */}
          {!(isFullscreenNotes && isDistractionFree) && (
            <div
              className="px-4 py-2 border-b space-y-2"
              style={{ backgroundColor: 'var(--pr-header-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="flex items-center justify-between gap-3">
                <input
                  value={draftTitle}
                  onChange={(e) => {
                    setDraftTitle(e.target.value);
                    setSaveState('dirty');
                  }}
                  placeholder="Note title..."
                  className="font-display text-base font-semibold tracking-tight bg-transparent outline-none flex-1"
                  style={{ color: 'var(--pr-heading)' }}
                />
                <div className="flex items-center gap-1.5 text-xs shrink-0 flex-wrap justify-end">
                  <select
                    value={activeNote.folderId || ''}
                    onChange={async (e) => {
                      const folderId = e.target.value || null;
                      await api.put(`/api/notes/${activeNote.id}`, { folderId });
                      await loadAll();
                    }}
                    className="pr-input text-[11px] py-1"
                  >
                    <option value="">Uncategorized</option>
                    {folders
                      .filter((f) => !f.archived || f.id === activeNote.folderId)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}{f.archived ? ' (Archived)' : ''}
                        </option>
                      ))}
                  </select>
                  <span
                    className="text-[11px] font-mono px-2 py-0.5 rounded"
                    style={{
                      color:
                        saveState === 'saved'
                          ? 'var(--pr-success)'
                          : saveState === 'saving'
                          ? 'var(--pr-accent)'
                          : 'var(--pr-warning)',
                    }}
                  >
                    {saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving...' : 'Unsaved'}
                  </span>
                  <button
                    onClick={() => saveCurrentNote()}
                    className="pr-btn py-1 text-xs"
                    title="Save now"
                  >
                    <Save size={13} />
                  </button>
                  <button
                    onClick={async () => {
                      await api.put(`/api/notes/${activeNote.id}`, { pinned: !activeNote.pinned });
                      await loadAll();
                    }}
                    className="pr-btn py-1"
                    style={{ color: activeNote.pinned ? 'var(--pr-accent)' : undefined }}
                    title="Pin note"
                  >
                    <Pin size={13} />
                  </button>
                  <button
                    onClick={async () => {
                      const selText = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
                      const itemText = selText || draftTitle || activeNote.title;
                      try {
                        const res = await api.post<{ task: { title: string }; created: boolean }>(
                          `/api/notes/${activeNote.id}/convert-task`,
                          { itemText }
                        );
                        bumpDataRevision();
                        toast(
                          res.created
                            ? `Converted "${res.task.title}" to a linked Task`
                            : `Task "${res.task.title}" is already linked to this note`,
                          res.created ? 'success' : 'info'
                        );
                      } catch (err) {
                        toast(err instanceof Error ? err.message : 'Could not convert to task', 'error');
                      }
                    }}
                    className="pr-btn py-1 text-xs"
                    title="Convert selected text (or note title) into an idempotent linked Task"
                  >
                    <CheckSquare size={13} /> To Task
                  </button>
                  <button
                    onClick={openMoveToSafeModal}
                    className="pr-btn py-1 text-xs"
                    title="Encrypt and move this note into Safe Notes"
                  >
                    <Shield size={13} /> Move to Safe
                  </button>
                  {isFullscreenNotes && (
                    <button
                      onClick={() => setIsDistractionFree(true)}
                      className="pr-btn py-1 text-xs"
                      title="Hide toolbars for distraction-free writing"
                    >
                      <Scan size={13} /> Focus
                    </button>
                  )}
                  <button
                    onClick={() => toggleFullscreenNotes()}
                    className="pr-btn py-1 text-xs flex items-center gap-1"
                    title={isFullscreenNotes ? 'Exit Full Screen (Esc / Ctrl+Alt+F)' : 'Enter Full Screen (Ctrl+Alt+F)'}
                  >
                    {isFullscreenNotes ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    <span className="hidden sm:inline">{isFullscreenNotes ? 'Exit Full' : 'Full Screen'}</span>
                  </button>
                  <button onClick={openExportDialogWithState} className="pr-btn py-1 text-xs">
                    <Download size={13} /> Export
                  </button>
                  <button
                    onClick={() => deleteNote(activeNote.id)}
                    className="pr-btn py-1"
                    style={{ color: 'var(--pr-error)' }}
                    title="Move note to Recycle Bin"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {externalConflictNote && (
                <div
                  className="mx-3 mt-2 px-3 py-2 rounded border flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-warning)',
                    color: 'var(--pr-text-primary)',
                  }}
                  role="alert"
                  data-testid="note-external-conflict-banner"
                >
                  <span>
                    This note was updated externally (rev {externalConflictNote.revision}). Your local edits are untouched.
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void saveCurrentNote(undefined, undefined, true)}
                      className="pr-btn-accent px-2.5 py-1 text-xs"
                    >
                      Keep My Edits &amp; Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const latest = externalConflictNote;
                        const normalized = normalizeNoteDocument(latest.document);
                        loadedNoteIdRef.current = `${latest.id}:${latest.revision}`;
                        setExternalConflictNote(null);
                        setNotes((prev) => prev.map((n) => (n.id === latest.id ? latest : n)));
                        setDraftTitle(latest.title);
                        setDraftDoc(normalized);
                        setEditedBoxIds(new Set());
                        setSaveState('saved');
                        if (flowEditorRef.current) {
                          flowEditorRef.current.innerHTML = sanitizeHtmlSafe(normalized.flowHtml || '');
                          void hydrateProtectedImagesInContainer(flowEditorRef.current);
                        }
                      }}
                      className="pr-btn px-2.5 py-1 text-xs"
                    >
                      Reload Latest
                    </button>
                  </div>
                </div>
              )}

              <EntityLinksBar entityType="note" entityId={activeNote.id} compact label="Linked Items & Backlinks" />
              <NoteLinkedComponentsBar noteId={activeNote.id} />
              <BlocLinkPickerWidget
                entityType="note"
                entityId={activeNote.id}
                entityLabel={draftTitle || activeNote.title || 'Untitled Note'}
                showInlineSvgPreview
                compact
              />

              {/* Formatting & Spatial Tools Strip */}
              <div className="flex flex-wrap items-center gap-1 text-xs">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={undoNoteEdit}
                  className="pr-btn p-1 disabled:opacity-40"
                  title="Undo canvas/note edit"
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={redoNoteEdit}
                  className="pr-btn p-1 disabled:opacity-40"
                  title="Redo canvas/note edit"
                >
                  <Redo2 size={13} />
                </button>
                <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'H1')} className="pr-btn p-1" title="Heading 1">
                  <Heading1 size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'H2')} className="pr-btn p-1" title="Heading 2">
                  <Heading2 size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'P')} className="pr-btn p-1" title="Paragraph">
                  <AlignLeft size={13} />
                </button>
                <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('bold')} className="pr-btn p-1" title="Bold">
                  <Bold size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('italic')} className="pr-btn p-1" title="Italic">
                  <Italic size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('underline')} className="pr-btn p-1" title="Underline">
                  <Underline size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('insertUnorderedList')} className="pr-btn p-1" title="Bullet list">
                  <List size={13} />
                </button>
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('insertOrderedList')} className="pr-btn p-1" title="Numbered list">
                  <ListOrdered size={13} />
                </button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => execFmt('insertHTML', '<pre class="p-2 rounded font-mono text-xs bg-black/25">code</pre>')}
                  className="pr-btn p-1"
                  title="Code block"
                >
                  <Code size={13} />
                </button>
                <button
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const sel = window.getSelection();
                    if (sel && sel.rangeCount > 0) savedSelectionRef.current = sel.getRangeAt(0).cloneRange();
                  }}
                  onClick={() => {
                    setEditingMathEl(null);
                    setMathLatex('');
                    setMathDisplayMode(false);
                    setMathModalOpen(true);
                  }}
                  className="pr-btn p-1"
                  title="Insert KaTeX equation"
                >
                  <Sigma size={13} />
                </button>
                <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />
                <button onClick={() => imageInputRef.current?.click()} className="pr-btn py-1 px-2 text-[11px]">
                  <ImageIcon size={12} /> + Image
                </button>
                <button onClick={addTextBox} className="pr-btn py-1 px-2 text-[11px]">
                  <Square size={12} /> + Text Box
                </button>
                <button onClick={() => setEmbedModalOpen(true)} className="pr-btn py-1 px-2 text-[11px]">
                  <Link2 size={12} /> + Embed URL
                </button>
                <button onClick={() => setLinkModalOpen(true)} className="pr-btn py-1 px-2 text-[11px]">
                  <FileText size={12} /> + Note Link
                </button>

                {/* Canvas Navigation & View Strip */}
                <div className="ml-auto flex items-center gap-1 flex-wrap relative">
                  <button
                    onClick={() => canvasScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                    className="pr-btn p-1"
                    title="Jump to Top"
                  >
                    <ArrowUpToLine size={12} />
                  </button>
                  <button
                    onClick={() =>
                      canvasScrollRef.current?.scrollTo({
                        top: canvasScrollRef.current.scrollHeight,
                        behavior: 'smooth',
                      })
                    }
                    className="pr-btn p-1"
                    title="Jump to Bottom"
                  >
                    <ArrowDownToLine size={12} />
                  </button>
                  <button
                    onClick={() => setFindOpen((v) => !v)}
                    className="pr-btn p-1"
                    style={{ color: findOpen ? 'var(--pr-accent)' : undefined }}
                    title="Find inside note"
                  >
                    <Search size={12} />
                  </button>
                  <button
                    onClick={() => setOutlineOpen((v) => !v)}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    style={{ color: outlineOpen ? 'var(--pr-accent)' : undefined }}
                    title="Headings Outline"
                  >
                    Outline
                  </button>
                  <button
                    onClick={fitCanvasToWidth}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    title="Fit Canvas Width"
                  >
                    Fit W
                  </button>
                  <button
                    onClick={fitCanvasToNote}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    title="Fit Whole Note"
                  >
                    Fit Note
                  </button>
                  <button
                    onClick={() => setMinimapOpen((v) => !v)}
                    className="pr-btn p-1"
                    style={{ color: minimapOpen ? 'var(--pr-accent)' : undefined }}
                    title="Toggle Canvas Minimap"
                  >
                    <MapIcon size={12} />
                  </button>
                  <button
                    onClick={() => {
                      setMarqueeSelectMode((v) => !v);
                      setMarqueeRect(null);
                    }}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    style={{
                      color: marqueeSelectMode ? 'var(--pr-accent)' : undefined,
                      borderColor: marqueeSelectMode ? 'var(--pr-accent)' : undefined,
                    }}
                    title="Select rectangular canvas area to export"
                  >
                    Select Area
                  </button>
                  <span className="w-px h-4 mx-0.5" style={{ backgroundColor: 'var(--pr-border)' }} />
                  <button
                    onClick={() => {
                      const next = !showGrid;
                      setShowGrid(next);
                      updatePreferences({ notesShowGrid: next }).catch(() => {});
                    }}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    style={{ color: showGrid ? 'var(--pr-accent)' : undefined }}
                    title="Toggle canvas grid"
                  >
                    <Grid size={12} />
                  </button>
                  <button
                    onClick={() => {
                      const next = !snapToGrid;
                      setSnapToGrid(next);
                      updatePreferences({ notesSnapToGrid: next }).catch(() => {});
                    }}
                    className="pr-btn py-1 px-1.5 text-[11px]"
                    style={{ color: snapToGrid ? 'var(--pr-accent)' : undefined }}
                  >
                    Snap
                  </button>
                  <button
                    onClick={() => setZoom((z) => Math.max(NOTES_ZOOM_MIN, z - NOTES_ZOOM_STEP))}
                    className="pr-btn p-1"
                    title="Zoom out (Ctrl+- or Ctrl+Scroll / Pinch)"
                  >
                    <ZoomOut size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(NOTES_ZOOM_DEFAULT)}
                    className="text-[11px] font-mono w-11 text-center rounded px-1 py-0.5 hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
                    style={{ color: zoom === NOTES_ZOOM_DEFAULT ? undefined : 'var(--pr-accent)' }}
                    title="Reset note zoom to 100% (Ctrl+0 · Ctrl+Scroll or Pinch to zoom)"
                  >
                    {zoom}%
                  </button>
                  <button
                    onClick={() => setZoom((z) => Math.min(NOTES_ZOOM_MAX, z + NOTES_ZOOM_STEP))}
                    className="pr-btn p-1"
                    title="Zoom in (Ctrl++ or Ctrl+Scroll / Pinch)"
                  >
                    <ZoomIn size={12} />
                  </button>

                  {outlineOpen && (
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      className="absolute right-0 top-full mt-2 w-64 max-h-72 overflow-y-auto rounded-lg border shadow-xl p-2 z-50 space-y-1 text-xs"
                      style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border-strong)' }}
                    >
                      <div className="flex items-center justify-between pb-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
                        <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>Note Outline</span>
                        <button onClick={() => setOutlineOpen(false)} className="pr-btn p-0.5"><X size={11} /></button>
                      </div>
                      {outlineHeadings.length === 0 ? (
                        <div className="py-3 text-center opacity-70 text-[11px]">Add H1–H3 headings to see outline</div>
                      ) : (
                        outlineHeadings.map((hd) => (
                          <button
                            key={hd.id}
                            onClick={() => {
                              if (hd.sourceId && hd.source === 'object') setSelectedObjId(hd.sourceId);
                              if (canvasScrollRef.current && typeof hd.yHint === 'number') {
                                canvasScrollRef.current.scrollTo({
                                  top: Math.max(0, Math.round(hd.yHint * (zoom / 100)) - 32),
                                  behavior: 'smooth',
                                });
                              }
                              setOutlineOpen(false);
                            }}
                            className="w-full text-left px-2 py-1 rounded hover:bg-[var(--pr-panel-alt-bg)] truncate"
                            style={{ paddingLeft: `${Math.min(3, hd.level - 1) * 10 + 8}px` }}
                          >
                            {hd.text}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              {findOpen && (
                <div
                  className="flex items-center gap-2 pt-1 text-xs"
                  style={{ borderTop: '1px solid var(--pr-border)' }}
                >
                  <Search size={12} className="opacity-70" />
                  <input
                    autoFocus
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        jumpToFindMatch(findCursor + (e.shiftKey ? -1 : 1));
                      }
                    }}
                    placeholder="Find text inside flow prose, regions, boxes, or objects..."
                    className="pr-input text-xs py-1 flex-1 max-w-sm"
                  />
                  <span className="text-[11px] font-mono opacity-80">
                    {findMatches.length > 0 ? `${findCursor + 1} / ${findMatches.length}` : '0 matches'}
                  </span>
                  <button type="button" onClick={() => jumpToFindMatch(findCursor - 1)} className="pr-btn py-0.5 px-2 text-[11px]">
                    Prev
                  </button>
                  <button type="button" onClick={() => jumpToFindMatch(findCursor + 1)} className="pr-btn py-0.5 px-2 text-[11px]">
                    Next
                  </button>
                  <button type="button" onClick={() => setFindOpen(false)} className="pr-btn p-1">
                    <X size={12} />
                  </button>
                </div>
              )}

              {pasteImportState && (
                <div
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-accent)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <span>
                    Importing pasted images ({pasteImportState.completed} / {pasteImportState.total})…
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      pasteImportState.controller.abort();
                      setPasteImportState(null);
                      toast('Cancelled multi-image paste import', 'info');
                    }}
                    className="pr-btn py-0.5 px-2 text-[11px]"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {staleSelectionNotice && (
                <div
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-border-strong)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <span>{staleSelectionNotice}</span>
                  <button
                    type="button"
                    onClick={() => setStaleSelectionNotice(null)}
                    className="pr-btn p-1 shrink-0"
                    aria-label="Dismiss notice"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}

              {failedExternalLinkBanner && (
                <div
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-warning)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <span className="truncate">{failedExternalLinkBanner.message}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void copyUrlToClipboard(failedExternalLinkBanner.url).then((ok) => {
                          if (ok) toast('Copied URL to clipboard', 'success');
                        })
                      }
                      className="pr-btn pr-btn-primary py-0.5 px-2 text-[11px]"
                    >
                      <Copy size={11} /> Copy URL
                    </button>
                    <button
                      type="button"
                      onClick={() => setFailedExternalLinkBanner(null)}
                      className="pr-btn p-1"
                      aria-label="Dismiss link error"
                    >
                      <X size={11} />
                    </button>
                  </div>
                </div>
              )}

              {clipboardErrorBanner && (
                <div
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-warning)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <span>{clipboardErrorBanner.message}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {clipboardErrorBanner.fileId && (
                      <button
                        type="button"
                        onClick={() =>
                          void downloadProtectedFile(
                            clipboardErrorBanner.fileId!,
                            clipboardErrorBanner.fileName || 'image'
                          )
                        }
                        className="pr-btn pr-btn-primary py-0.5 px-2 text-[11px]"
                      >
                        <Download size={11} /> Save Image
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setClipboardErrorBanner(null)}
                      className="pr-btn p-1"
                      aria-label="Dismiss"
                    >
                      <X size={11} />
                    </button>
                  </div>
                </div>
              )}

              {unmatchedFilesPrompt && unmatchedFilesPrompt.noteId === activeNote.id && (
                <div
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-border-strong)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <span>
                    {unmatchedFilesPrompt.files.length} unmatched clipboard image file
                    {unmatchedFilesPrompt.files.length === 1 ? '' : 's'} detected alongside HTML.
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const targetEl =
                          (unmatchedFilesPrompt.targetEl as HTMLDivElement | null) || flowEditorRef.current;
                        const filesToAppend = unmatchedFilesPrompt.files;
                        setUnmatchedFilesPrompt(null);
                        if (targetEl) {
                          void commitMultiImageFilesPaste(filesToAppend, targetEl, null);
                        }
                      }}
                      className="pr-btn pr-btn-primary py-0.5 px-2 text-[11px]"
                    >
                      Append in Clipboard Order
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnmatchedFilesPrompt(null)}
                      className="pr-btn py-0.5 px-2 text-[11px]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Unified Infinite Scrollable Document + Spatial Canvas */}
          <div
            ref={canvasScrollRef}
            data-zoom-surface="local"
            className="flex-1 overflow-auto p-6 relative"
            style={{
              backgroundColor: 'var(--pr-app-bg)',
              outline: dropHighlight ? '2px dashed var(--pr-accent)' : undefined,
            }}
            onScroll={() => {
              if (!activeNote || safeNotesViewOpen) return;
              const el = canvasScrollRef.current;
              if (!el) return;
              try {
                localStorage.setItem(
                  `pr_note_view_${activeNote.id}`,
                  JSON.stringify({ zoom, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft })
                );
              } catch {
                // ignore
              }
            }}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files') || activeSession?.items.length) {
                e.preventDefault();
                setDropHighlight(true);
              }
            }}
            onDragLeave={() => setDropHighlight(false)}
            onDrop={async (e) => {
              setDropHighlight(false);
              const rect = canvasRef.current?.getBoundingClientRect();
              const pt = rect ? clientPointToCanvasLogical(e.clientX, e.clientY, rect, zoom) : null;

              const droppedFiles = e.dataTransfer?.files;
              if (droppedFiles && droppedFiles.length > 0) {
                e.preventDefault();
                // Snapshot bytes synchronously before awaiting uploads; support missing MIME via magic-byte sniffing
                const filesArr = Array.from(droppedFiles);
                const bytePromises = filesArr.map((f) => f.arrayBuffer().then((b) => new Uint8Array(b)));
                for (let idx = 0; idx < filesArr.length; idx++) {
                  const file = filesArr[idx];
                  const offsetPt = pt ? { x: pt.x + idx * 24, y: pt.y + idx * 24 } : null;
                  await uploadAndInsertNoteImage(file, offsetPt, bytePromises[idx]);
                }
                return;
              }

              if (activeSession?.items?.length) {
                e.preventDefault();
                for (const item of activeSession.items) {
                  if (item.kind === 'file') {
                    const mime = String(item.data?.mimeType || '');
                    const isImg =
                      mime.startsWith('image/') ||
                      /\.(png|jpe?g|webp|gif|bmp)$/i.test(item.name);
                    if (isImg) {
                      await insertManagedImageObject(item.id, item.name, pt);
                    } else {
                      pushNoteUndoSnapshot();
                      const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
                      const url = `/api/files/${item.id}/content`;
                      setDraftDoc((prev) => ({
                        ...prev,
                        objects: [
                          ...prev.objects,
                          {
                            id: crypto.randomUUID(),
                            kind: 'textbox',
                            placement: pt ? 'free' : 'inline',
                            x: pt ? pt.x : 60,
                            y: pt ? pt.y : 120,
                            width: 320,
                            height: 110,
                            autoHeight: true,
                            layer: nextLayer,
                            locked: false,
                            displayMode: 'expanded',
                            title: item.name,
                            htmlContent: `<p><a href="${url}">${item.name}</a></p>`,
                          },
                        ],
                      }));
                      setSaveState('dirty');
                      toast(`Inserted reference to "${item.name}"`, 'success');
                    }
                  }
                }
                endDragSession();
              }
            }}
            onMouseDown={() => {
              setSelectedObjId(null);
              setBoxSettingsObjId(null);
            }}
          >
            <div
              style={{
                width: `${Math.round(layout.effectiveCanvasWidth * (zoom / 100))}px`,
                height: `${Math.round(layout.effectiveCanvasHeight * (zoom / 100))}px`,
                margin: '0 auto',
                position: 'relative',
              }}
            >
              <div
                ref={canvasRef}
                onMouseDown={handleCanvasMouseDown}
                style={{
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: 'top left',
                  width: `${layout.effectiveCanvasWidth}px`,
                  minHeight: `${layout.effectiveCanvasHeight}px`,
                  backgroundColor: 'var(--pr-notes-canvas)',
                  borderColor: 'var(--pr-border)',
                  cursor: marqueeSelectMode ? 'crosshair' : 'text',
                  backgroundImage: showGrid
                    ? 'linear-gradient(to right, var(--pr-notes-grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--pr-notes-grid-line) 1px, transparent 1px)'
                    : undefined,
                  backgroundSize: showGrid ? '20px 20px' : undefined,
                }}
                className="relative rounded-lg border p-8 shadow-sm"
              >
                {/* Continuous Flow Prose Surface with Collision-Aware Exclusion Spacers */}
                <div className="flow-root relative" style={{ zIndex: 2 }}>
                  <ExclusionBandSpacers bands={layout.flowBands} />
                  <div
                    ref={flowEditorRef}
                    data-flow-editor="true"
                    contentEditable
                    suppressContentEditableWarning
                    onFocus={(e) => {
                      activeEditorElRef.current = e.currentTarget;
                    }}
                    onMouseDown={(e) => {
                      if (marqueeSelectMode) return;
                      if (e.button !== 0 || !canvasRef.current || !flowEditorRef.current) return;
                      const target = e.target as HTMLElement;
                      if (target.closest('.pr-math-node, .pr-math-invalid, a, button')) return;
                      const logical = clientPointToCanvasLogical(
                        e.clientX,
                        e.clientY,
                        canvasRef.current.getBoundingClientRect(),
                        zoom
                      );
                      if (
                        !isPointTargetingExistingText(
                          flowEditorRef.current,
                          e.clientX,
                          e.clientY,
                          logical.x,
                          logical.y,
                          true
                        )
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedObjId(null);
                        setBoxSettingsObjId(null);
                        spawnWritingRegionAtLogical(logical.x, logical.y);
                      }
                    }}
                    onInput={() => {
                      const now = Date.now();
                      if (now - lastUndoTextAtRef.current > 1800) {
                        lastUndoTextAtRef.current = now;
                        noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), normalizeNoteDocument(draftDoc)];
                        noteRedoStackRef.current = [];
                        setCanUndo(true);
                        setCanRedo(false);
                      }
                      layout.measureFlowContentBottom();
                      ensureCaretInView();
                      setSaveState('dirty');
                    }}
                    onPaste={handlePasteUniversal}
                    onKeyDown={handleEditorKeyDown}
                    onMouseOver={handleEditorLinkHover}
                    onClick={handleMathNodeClick}
                    onDoubleClick={handleMathNodeClick}
                    onContextMenu={handleEditorImageContextMenu}
                    onKeyUp={(e) => {
                      handleEditorKeyUp(e);
                      ensureCaretInView();
                    }}
                    data-placeholder="Click anywhere on the canvas to write, paste LaTeX equations, drop images, or add boxes..."
                    className="outline-none min-h-[38px] text-sm leading-relaxed space-y-2 pr-flow-editor notes-prose"
                    style={{ color: 'var(--pr-text-primary)' }}
                  />
                </div>

                {/* Inline Objects (normal document flow below continuous prose) */}
                {inlineObjects.length > 0 && (
                  <div className="clear-both pt-4 space-y-3 relative" style={{ zIndex: 10 }}>
                    {inlineObjects.map((obj) => (
                      <NoteBlockErrorBoundary
                        key={obj.id}
                        blockId={obj.id}
                        blockKind={obj.kind}
                        onRelinkImage={
                          obj.kind === 'image'
                            ? () => {
                                replaceTargetObjIdRef.current = obj.id;
                                replaceImageInputRef.current?.click();
                              }
                            : undefined
                        }
                      >
                        {renderCanvasObject(obj)}
                      </NoteBlockErrorBoundary>
                    ))}
                  </div>
                )}

                {/* Wrap-Positioned Objects (docked to left/right prose column, surrounded by text) */}
                {wrapObjects.map((obj) => (
                  <NoteBlockErrorBoundary
                    key={obj.id}
                    blockId={obj.id}
                    blockKind={obj.kind}
                    onRelinkImage={
                      obj.kind === 'image'
                        ? () => {
                            replaceTargetObjIdRef.current = obj.id;
                            replaceImageInputRef.current?.click();
                          }
                        : undefined
                    }
                  >
                    {renderCanvasObject(obj, layout.wrapPlacements[obj.id])}
                  </NoteBlockErrorBoundary>
                ))}

                {/* Free-Positioned Movable/Resizable Objects (text flows around their exclusion rects) */}
                {freeObjects.map((obj) => (
                  <NoteBlockErrorBoundary
                    key={obj.id}
                    blockId={obj.id}
                    blockKind={obj.kind}
                    onRelinkImage={
                      obj.kind === 'image'
                        ? () => {
                            replaceTargetObjIdRef.current = obj.id;
                            replaceImageInputRef.current?.click();
                          }
                        : undefined
                    }
                  >
                    {renderCanvasObject(obj)}
                  </NoteBlockErrorBoundary>
                ))}

                {/* Preserved Unreadable Legacy/Corrupted Blocks (never discarded on save) */}
                {draftDoc.corruptedBlocks && draftDoc.corruptedBlocks.length > 0 && (
                  <div className="clear-both pt-4 space-y-2 relative" style={{ zIndex: 9 }}>
                    {draftDoc.corruptedBlocks.map((cb) => (
                      <div
                        key={cb.id}
                        className="rounded-lg border p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                          borderColor: 'var(--pr-warning)',
                          color: 'var(--pr-text-primary)',
                        }}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                            <AlertTriangle size={13} style={{ color: 'var(--pr-warning)' }} />
                            Unreadable block preserved safely ({cb.kindHint || 'block'})
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            {cb.reason} Raw block data is preserved automatically across saves.
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void loadAll()}
                            className="pr-btn py-1 px-2.5 text-[11px]"
                          >
                            Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => imageInputRef.current?.click()}
                            className="pr-btn pr-btn-primary py-1 px-2.5 text-[11px]"
                          >
                            Relink Image
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* OneNote-style Spatial Writing Regions (borderless, zero chrome, collision-aware) */}
                {layout.resolvedRegions.map((rl) => {
                  const region = rl.region;
                  const isPending = pendingWritingRegion?.id === region.id;
                  const maxRegionReach = Math.max(
                    rl.y + (layout.regionHeights[region.id] || 60) + 64,
                    rl.y + 120
                  );
                  const regionBands = computeRegionExclusionBands(
                    rl.x,
                    rl.x + rl.width,
                    rl.y,
                    maxRegionReach,
                    layout.allObjectExclusionRects
                  );
                  return (
                    <div
                      key={region.id}
                      ref={(wrapperEl) => layout.registerRegionEl(region.id, wrapperEl)}
                      data-writing-region-wrapper={region.id}
                      style={{
                        position: 'absolute',
                        left: `${rl.x}px`,
                        top: `${rl.y}px`,
                        width: `${rl.width}px`,
                        zIndex: 4,
                      }}
                      className="flow-root"
                    >
                      <ExclusionBandSpacers bands={regionBands} />
                      <div
                        ref={(el) => {
                          if (el && activeNote) {
                            regionEditorRefs.current.set(region.id, el);
                            const token = `${activeNote.id}:${region.id}`;
                            if (hydratedRegionTokensRef.current.get(region.id) !== token) {
                              hydratedRegionTokensRef.current.set(region.id, token);
                              const safe = sanitizeHtmlSafe(region.htmlContent || '');
                              if (el.innerHTML !== safe) {
                                el.innerHTML = safe;
                              }
                            }
                            void hydrateProtectedImagesInContainer(el);
                            if (pendingFocusRegionIdRef.current === region.id) {
                              pendingFocusRegionIdRef.current = null;
                              requestAnimationFrame(() => placeCaretInsideEditable(el));
                            }
                          } else {
                            regionEditorRefs.current.delete(region.id);
                          }
                        }}
                        data-writing-region="true"
                        data-region-id={region.id}
                        contentEditable
                        suppressContentEditableWarning
                        onMouseDown={(e) => {
                          if (!marqueeSelectMode) e.stopPropagation();
                        }}
                        onFocus={(e) => {
                          activeEditorElRef.current = e.currentTarget;
                          setSelectedObjId(null);
                          setBoxSettingsObjId(null);
                        }}
                        onInput={(e) => {
                          syncActiveEditableRegion(e.currentTarget);
                          layout.measureAllLayoutBoxes();
                          ensureCaretInView();
                        }}
                        onBlur={(e) => {
                          const clean = readDehydratedCleanHtml(e.currentTarget);
                          if (isPending) {
                            if (hasMeaningfulHtmlContent(clean)) {
                              syncActiveEditableRegion(e.currentTarget);
                            } else {
                              setPendingWritingRegion((curr) => (curr?.id === region.id ? null : curr));
                            }
                          } else if (!hasMeaningfulHtmlContent(clean)) {
                            setDraftDoc((prev) => ({
                              ...prev,
                              writingRegions: (prev.writingRegions || []).filter((r) => r.id !== region.id),
                            }));
                            setSaveState('dirty');
                          } else {
                            syncActiveEditableRegion(e.currentTarget);
                          }
                        }}
                        onPaste={handlePasteUniversal}
                        onKeyDown={handleEditorKeyDown}
                        onMouseOver={handleEditorLinkHover}
                        onClick={handleMathNodeClick}
                        onDoubleClick={handleMathNodeClick}
                        onContextMenu={handleEditorImageContextMenu}
                        onKeyUp={(e) => {
                          handleEditorKeyUp(e);
                          ensureCaretInView();
                        }}
                        className="outline-none text-sm leading-relaxed pr-writing-region notes-prose"
                        style={{ color: 'var(--pr-text-primary)', backgroundColor: 'transparent' }}
                      />
                    </div>
                  );
                })}

                {/* Export Area Marquee Selection Overlay */}
                {marqueeRect && (
                  <div
                    className="pointer-events-none absolute border-2 border-dashed z-50"
                    style={{
                      left: `${marqueeRect.x}px`,
                      top: `${marqueeRect.y}px`,
                      width: `${marqueeRect.width}px`,
                      height: `${marqueeRect.height}px`,
                      borderColor: 'var(--pr-accent)',
                      backgroundColor: 'rgba(99, 102, 241, 0.12)',
                    }}
                  />
                )}
              </div>
            </div>

            {/* Interactive Canvas Minimap */}
            {minimapOpen && (
              <div
                onMouseDown={(e) => {
                  e.stopPropagation();
                  const box = e.currentTarget.getBoundingClientRect();
                  const relX = (e.clientX - box.left) / box.width;
                  const relY = (e.clientY - box.top) / box.height;
                  if (canvasScrollRef.current) {
                    canvasScrollRef.current.scrollTo({
                      left: Math.max(0, relX * layout.effectiveCanvasWidth * (zoom / 100) - canvasScrollRef.current.clientWidth / 2),
                      top: Math.max(0, relY * layout.effectiveCanvasHeight * (zoom / 100) - canvasScrollRef.current.clientHeight / 2),
                      behavior: 'smooth',
                    });
                  }
                }}
                className="fixed bottom-6 right-6 w-48 h-32 rounded-lg border shadow-2xl overflow-hidden cursor-pointer z-40"
                style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border-strong)' }}
                title="Canvas Minimap — Click to jump"
              >
                <div className="relative w-full h-full opacity-85">
                  {draftDoc.objects.map((o) => (
                    <div
                      key={o.id}
                      style={{
                        position: 'absolute',
                        left: `${(o.x / layout.effectiveCanvasWidth) * 100}%`,
                        top: `${(o.y / layout.effectiveCanvasHeight) * 100}%`,
                        width: `${Math.max(4, (o.width / layout.effectiveCanvasWidth) * 100)}%`,
                        height: `${Math.max(4, (o.height / layout.effectiveCanvasHeight) * 100)}%`,
                        backgroundColor: o.kind === 'image' ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                        opacity: 0.45,
                        borderRadius: '2px',
                      }}
                    />
                  ))}
                  {layout.resolvedRegions.map((rl) => (
                    <div
                      key={rl.region.id}
                      style={{
                        position: 'absolute',
                        left: `${(rl.x / layout.effectiveCanvasWidth) * 100}%`,
                        top: `${(rl.y / layout.effectiveCanvasHeight) * 100}%`,
                        width: `${Math.max(6, (rl.width / layout.effectiveCanvasWidth) * 100)}%`,
                        height: '6%',
                        backgroundColor: 'var(--pr-text-primary)',
                        opacity: 0.25,
                      }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </main>
      )}

      {/* Create Folder Modal */}
      {folderModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFolderModalOpen(false);
          }}
        >
          <div className="pr-modal-panel w-full max-w-sm p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              New Note Folder
            </h2>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              className="pr-input w-full text-xs"
            />
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Parent Folder (optional)
              </label>
              <select
                value={newFolderParentId}
                onChange={(e) => setNewFolderParentId(e.target.value)}
                className="pr-input w-full text-xs"
              >
                <option value="">Root (Top Level)</option>
                {folders
                  .filter((f) => !f.archived)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setFolderModalOpen(false)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                onClick={async () => {
                  if (!newFolderName.trim()) return;
                  try {
                    await api.post('/api/notes/folders', {
                      name: newFolderName.trim(),
                      parentId: newFolderParentId || null,
                    });
                    setNewFolderName('');
                    setNewFolderParentId('');
                    setFolderModalOpen(false);
                    await loadAll();
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not create folder', 'error');
                  }
                }}
                className="pr-btn pr-btn-primary text-xs"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Contextual Mathematical Equation Editor Modal */}
      {mathModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMathModalOpen(false);
          }}
        >
          <div className="pr-modal-panel w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {editingMathEl ? 'Edit Mathematical Equation' : 'Mathematical Equation'}
                </h2>
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                  style={{
                    backgroundColor: mathDisplayMode ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-button-bg)',
                    color: mathDisplayMode ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                  }}
                >
                  {mathDisplayMode ? 'Display Block' : 'Inline Math'}
                </span>
              </div>
              <button type="button" onClick={() => setMathModalOpen(false)} className="pr-icon-btn" aria-label="Close">
                <X size={14} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                LaTeX Mathematical Expression
              </label>
              <textarea
                rows={3}
                value={mathLatex}
                onChange={(e) => {
                  const val = e.target.value;
                  const norm = normalizeLatexSource(val, mathDisplayMode);
                  setMathLatex(norm.latex);
                  if (norm.recognizedDelimiter && (norm.recognizedDelimiter === '$$' || norm.recognizedDelimiter === '\\[')) {
                    setMathDisplayMode(true);
                  } else if (norm.recognizedDelimiter && (norm.recognizedDelimiter === '$' || norm.recognizedDelimiter === '\\(')) {
                    setMathDisplayMode(false);
                  }
                }}
                placeholder="e.g. \int_{0}^{\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}"
                className="pr-input w-full text-xs font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Mode:</span>
                <button
                  type="button"
                  onClick={() => setMathDisplayMode(false)}
                  className="px-2 py-0.5 rounded border capitalize text-[11px]"
                  style={{
                    borderColor: !mathDisplayMode ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: !mathDisplayMode ? 'var(--pr-button-bg)' : 'transparent',
                    color: !mathDisplayMode ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                  }}
                >
                  Inline
                </button>
                <button
                  type="button"
                  onClick={() => setMathDisplayMode(true)}
                  className="px-2 py-0.5 rounded border capitalize text-[11px]"
                  style={{
                    borderColor: mathDisplayMode ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: mathDisplayMode ? 'var(--pr-button-bg)' : 'transparent',
                    color: mathDisplayMode ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                  }}
                >
                  Display Block
                </button>
              </div>

              {mathDisplayMode && (
                <div className="flex items-center gap-1.5">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Align:</span>
                  {(['left', 'center', 'right'] as const).map((al) => (
                    <button
                      key={al}
                      type="button"
                      onClick={() => setMathAlign(al)}
                      className="px-2 py-0.5 rounded border capitalize text-[11px]"
                      style={{
                        borderColor: mathAlign === al ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: mathAlign === al ? 'var(--pr-button-bg)' : 'transparent',
                      }}
                    >
                      {al}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Live KaTeX Preview
              </span>
              <div
                className="pr-panel p-3 min-h-[56px] flex items-center justify-center overflow-x-auto rounded border"
                dangerouslySetInnerHTML={{
                  __html: mathLatex.trim()
                    ? renderLatexToHtml(mathLatex.trim(), mathDisplayMode, mathAlign)
                    : '<span style="opacity:0.5;font-size:12px;">Live KaTeX Preview</span>',
                }}
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(mathLatex);
                    toast('Copied LaTeX source', 'success');
                  }}
                  className="pr-btn text-xs py-1 px-2"
                  title="Copy LaTeX source to clipboard"
                >
                  <Copy size={12} /> Copy
                </button>
                {editingMathEl && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingMathEl) {
                          const parentEditable = editingMathEl.closest('[contenteditable="true"]') as HTMLElement | null;
                          const raw = formatLatexWithDelimiters(mathLatex, mathDisplayMode);
                          const textNode = document.createTextNode(raw);
                          editingMathEl.replaceWith(textNode);
                          syncActiveEditableRegion(parentEditable);
                          setEditingMathEl(null);
                          setMathModalOpen(false);
                          setSaveState('dirty');
                          toast('Restored raw equation text', 'info');
                        }
                      }}
                      className="pr-btn text-xs py-1 px-2"
                      title="Replace with raw LaTeX delimiter text"
                    >
                      <RotateCcw size={12} /> Restore Raw
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingMathEl) {
                          const parentEditable = editingMathEl.closest('[contenteditable="true"]') as HTMLElement | null;
                          editingMathEl.remove();
                          syncActiveEditableRegion(parentEditable);
                          setEditingMathEl(null);
                          setMathModalOpen(false);
                          setSaveState('dirty');
                          toast('Equation deleted', 'info');
                        }
                      }}
                      className="pr-btn text-xs py-1 px-2"
                      style={{ color: 'var(--pr-error)' }}
                      title="Delete equation"
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setMathModalOpen(false)} className="pr-btn text-xs py-1 px-2.5">
                  Cancel
                </button>
                <button onClick={commitMathInsert} className="pr-btn pr-btn-primary text-xs py-1 px-3">
                  {editingMathEl ? 'Save Changes' : 'Insert'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Paste Formatting Preview Modal for Ask mode or medium-confidence math */}
      {mathSuggestion && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="notes-paste-preview-title"
          data-testid="notes-paste-preview-modal"
        >
          <div
            className="pr-panel w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border-strong)' }}
          >
            <div className="px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="min-w-0">
                <h2 id="notes-paste-preview-title" className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Preview Formatted Paste
                </h2>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                  {mathSuggestion.count > 0
                    ? `Detected ${mathSuggestion.count} equation${mathSuggestion.count === 1 ? '' : 's'}${mathSuggestion.hasRichMarkdown ? ' and rich Markdown structure' : ''}.`
                    : 'Detected structured Markdown formatting.'}
                  {mathSuggestion.invalidCount > 0
                    ? ` ${mathSuggestion.invalidCount} expression${mathSuggestion.invalidCount === 1 ? '' : 's'} kept as editable source.`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="pr-segmented">
                  <button
                    type="button"
                    onClick={() => setMathSuggestion((prev) => (prev ? { ...prev, previewMode: 'formatted' } : null))}
                    className={`pr-segmented-btn ${mathSuggestion.previewMode === 'formatted' ? 'active' : ''}`}
                  >
                    Formatted
                  </button>
                  <button
                    type="button"
                    onClick={() => setMathSuggestion((prev) => (prev ? { ...prev, previewMode: 'raw' } : null))}
                    className={`pr-segmented-btn ${mathSuggestion.previewMode === 'raw' ? 'active' : ''}`}
                  >
                    Raw Text
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => applyMathSuggestion('cancel')}
                  className="pr-icon-btn p-1"
                  aria-label="Cancel paste"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto flex-1 min-h-0" style={{ backgroundColor: 'var(--pr-app-bg)' }}>
              {mathSuggestion.previewMode === 'formatted' ? (
                <div
                  className="notes-prose text-sm leading-relaxed"
                  style={{ color: 'var(--pr-text-primary)' }}
                  dangerouslySetInnerHTML={{
                    __html: mathSuggestion.pasteContext
                      ? mathSuggestion.formattedHtml
                      : sanitizeHtmlSafe(mathSuggestion.formattedHtml),
                  }}
                />
              ) : (
                <pre
                  className="text-xs whitespace-pre-wrap break-words font-mono p-3 rounded border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  {mathSuggestion.rawText}
                </pre>
              )}
            </div>

            <div className="px-5 py-3 border-t flex items-center justify-between gap-2 flex-wrap shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
              <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                Tip: Use Ctrl+Shift+V inside a note to paste plain text directly.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => applyMathSuggestion('cancel')}
                  className="pr-btn py-1.5 px-3 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => applyMathSuggestion('plain')}
                  className="pr-btn py-1.5 px-3 text-xs"
                >
                  Insert Plain Text
                </button>
                <button
                  type="button"
                  onClick={() => applyMathSuggestion('formatted')}
                  className="pr-btn pr-btn-primary py-1.5 px-3 text-xs"
                >
                  Insert Formatted
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Hover Action Pill for Inline Web Links (Edit / Convert to Embed / Copy URL) */}
      {hoveredWebLink && !editingWebLink && (
        <div
          className="fixed z-[65] flex items-center gap-1 px-2 py-1 rounded-lg border shadow-lg text-[11px]"
          style={{
            left: `${hoveredWebLink.left}px`,
            top: `${hoveredWebLink.top}px`,
            backgroundColor: 'var(--pr-modal-bg)',
            borderColor: 'var(--pr-border-strong)',
            color: 'var(--pr-text-primary)',
          }}
          onMouseLeave={() => setHoveredWebLink(null)}
        >
          <span className="max-w-[160px] truncate" style={{ color: 'var(--pr-text-muted)' }} title={hoveredWebLink.href}>
            {formatLinkHostLabel(hoveredWebLink.href)}
          </span>
          <button
            type="button"
            onClick={() => {
              const target = hoveredWebLink;
              setHoveredWebLink(null);
              void handleOpenExternalLink(target.href);
            }}
            className="pr-btn py-0.5 px-1.5 text-[10px]"
            title="Open link in default browser"
          >
            <ExternalLink size={10} /> Open
          </button>
          <button
            type="button"
            onClick={() => {
              const target = hoveredWebLink;
              setHoveredWebLink(null);
              setEditingWebLink({
                anchorEl: target.anchorEl,
                editorEl: target.editorEl,
                url: target.href,
                label: target.label,
              });
            }}
            className="pr-btn py-0.5 px-1.5 text-[10px]"
            title="Edit link URL or label"
          >
            <Pencil size={10} /> Edit
          </button>
          <button
            type="button"
            onClick={() => {
              const target = hoveredWebLink;
              setHoveredWebLink(null);
              const yt = parseYouTubeInput(target.href);
              const info = classifyEmbedUrl(target.href);
              pushNoteUndoSnapshot();
              const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
              const obj: NoteCanvasObject = {
                id: crypto.randomUUID(),
                kind: 'embed',
                placement: 'inline',
                x: 60,
                y: 120,
                width: 480,
                height: info.embedKind === 'youtube' ? 320 : 124,
                layer: nextLayer,
                locked: false,
                displayMode: 'expanded',
                title: target.label && target.label !== target.href ? target.label : info.titleHint,
                url: yt ? resolveYouTubeOpenUrl(yt) : target.href,
                originalUrl: yt ? yt.originalUrl : target.href,
                embedKind: info.embedKind,
                embedPresentation: info.defaultPresentation,
              };
              setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, obj] }));
              setSelectedObjId(obj.id);
              setSaveState('dirty');
              toast('Created embed card from link', 'success');
            }}
            className="pr-btn py-0.5 px-1.5 text-[10px]"
            title="Create an embed/bookmark card from this link"
          >
            Embed
          </button>
          <button
            type="button"
            onClick={() => {
              const href = hoveredWebLink.href;
              setHoveredWebLink(null);
              void copyUrlToClipboard(href).then((ok) => {
                if (ok) toast('Copied URL', 'success');
              });
            }}
            className="pr-btn py-0.5 px-1.5 text-[10px]"
            title="Copy URL"
          >
            <Copy size={10} />
          </button>
        </div>
      )}

      {/* Edit Inline Web Link Modal */}
      {editingWebLink && (
        <div
          className="fixed inset-0 z-[72] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
        >
          <div className="pr-panel w-full max-w-md p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Edit Web Link
              </h2>
              <button type="button" onClick={() => setEditingWebLink(null)} className="pr-btn p-1">
                <X size={14} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const checked = parseSafeWebUrl(editingWebLink.url);
                if (!checked.ok) {
                  toast(checked.message, 'warning');
                  return;
                }
                if (editingWebLink.anchorEl.isConnected) {
                  pushNoteUndoSnapshot();
                  editingWebLink.anchorEl.setAttribute('href', checked.href);
                  editingWebLink.anchorEl.setAttribute('class', 'pr-web-link');
                  editingWebLink.anchorEl.setAttribute('data-pr-web-link', '1');
                  editingWebLink.anchorEl.setAttribute('rel', 'noopener noreferrer');
                  editingWebLink.anchorEl.textContent = editingWebLink.label.trim() || checked.href;
                  syncActiveEditableRegion(editingWebLink.editorEl || flowEditorRef.current);
                  setSaveState('dirty');
                  toast('Updated web link', 'success');
                }
                setEditingWebLink(null);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  URL (http:// or https://)
                </label>
                <input
                  required
                  value={editingWebLink.url}
                  onChange={(e) => setEditingWebLink((curr) => (curr ? { ...curr, url: e.target.value } : null))}
                  className="pr-input w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Display label
                </label>
                <input
                  value={editingWebLink.label}
                  onChange={(e) => setEditingWebLink((curr) => (curr ? { ...curr, label: e.target.value } : null))}
                  className="pr-input w-full text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingWebLink(null)} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Save Link
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Insert URL / Link / Embed Modal */}
      {embedModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-md p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Insert Web Link or Embed
              </h2>
              <button onClick={() => setEmbedModalOpen(false)} className="pr-btn p-1">
                <X size={14} />
              </button>
            </div>
            <form onSubmit={addEmbedObject} className="space-y-3">
              <input
                required
                value={embedUrl}
                onChange={(e) => setEmbedUrl(e.target.value)}
                placeholder="https://example.com/... or YouTube URL / embed code"
                className="pr-input w-full text-xs"
              />
              <input
                value={embedTitle}
                onChange={(e) => setEmbedTitle(e.target.value)}
                placeholder="Display label / custom title (optional)"
                className="pr-input w-full text-xs"
              />
              <select
                value={embedInsertAsInlineLink ? 'inline_link' : embedPresentation}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'inline_link') {
                    setEmbedInsertAsInlineLink(true);
                  } else {
                    setEmbedInsertAsInlineLink(false);
                    setEmbedPresentation(val as EmbedPresentation);
                  }
                }}
                className="pr-input w-full text-xs"
              >
                <option value="inline_link">Normal Inline Link (clickable text)</option>
                <option value="embed">Live Embed (YouTube / Image / PDF)</option>
                <option value="bookmark">Bookmark Card</option>
                <option value="link">Compact Link Card</option>
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEmbedModalOpen(false)} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Insert
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Insert Internal Note Link Modal */}
      {linkModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-md p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Insert Internal Note Link
              </h2>
              <button onClick={() => setLinkModalOpen(false)} className="pr-btn p-1">
                <X size={14} />
              </button>
            </div>
            <form onSubmit={addNoteLinkObject} className="space-y-3">
              <select
                required
                value={linkTargetId}
                onChange={(e) => setLinkTargetId(e.target.value)}
                className="pr-input w-full text-xs"
              >
                <option value="">Select target note...</option>
                {notes
                  .filter((n) => n.id !== activeNote?.id)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
              </select>
              <select
                value={linkPresentation}
                onChange={(e) => setLinkPresentation(e.target.value as NoteLinkPresentation)}
                className="pr-input w-full text-xs"
              >
                <option value="inline">Inline Link</option>
                <option value="card">Summary Card</option>
                <option value="preview">Expanded Preview</option>
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setLinkModalOpen(false)} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Insert Link
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* High-Fidelity Notes Export Dialog */}
      {exportModalOpen && activeNote && (
        <NoteExportDialog
          open={exportModalOpen}
          noteId={activeNote.id}
          noteTitle={draftTitle}
          doc={exportSnapshotDoc || draftDoc}
          visibleViewportRect={visibleViewportRect}
          selectedAreaRect={selectedAreaRect}
          selectedObjectIds={selectedObjId ? [selectedObjId] : []}
          themeColors={(() => {
            const cs = typeof window !== 'undefined' ? getComputedStyle(document.documentElement) : null;
            return cs
              ? {
                  appBg: cs.getPropertyValue('--pr-app-bg').trim() || undefined,
                  canvasBg: cs.getPropertyValue('--pr-notes-canvas').trim() || undefined,
                  textPrimary: cs.getPropertyValue('--pr-text-primary').trim() || undefined,
                  heading: cs.getPropertyValue('--pr-heading').trim() || undefined,
                  border: cs.getPropertyValue('--pr-border').trim() || undefined,
                  panelBg: cs.getPropertyValue('--pr-panel-bg').trim() || undefined,
                  accent: cs.getPropertyValue('--pr-accent').trim() || undefined,
                }
              : undefined;
          })()}
          resolveLinkedNote={(targetId) => {
            const target = notes.find((n) => n.id === targetId);
            return target ? { title: target.title, excerpt: target.plainTextExcerpt } : undefined;
          }}
          onExportNotePackage={handleExportNativePackage}
          onClose={() => {
            setExportModalOpen(false);
            setExportSnapshotDoc(null);
          }}
          onExported={(msg) => toast(msg, 'success')}
        />
      )}

      {/* Non-Destructive Image Crop Modal */}
      {(() => {
        const cropTarget = cropTargetObjId ? draftDoc.objects.find((o) => o.id === cropTargetObjId) : null;
        if (!cropTarget) return null;
        const src = resolveNoteImageSource(cropTarget);
        if (!src) return null;
        return (
          <NoteImageCropModal
            open
            imageUrl={src}
            initialCrop={cropTarget.crop || null}
            naturalWidth={cropTarget.naturalWidth}
            naturalHeight={cropTarget.naturalHeight}
            onApply={(crop) => {
              pushNoteUndoSnapshot();
              updateObject(cropTarget.id, { crop: crop || undefined });
              setCropTargetObjId(null);
              toast(crop ? 'Applied non-destructive image crop' : 'Reset crop to full original image', 'success');
            }}
            onClose={() => setCropTargetObjId(null)}
          />
        );
      })()}

      {/* Original Image Preview Modal */}
      {previewImageObj && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-6 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewImageObj(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="pr-modal-panel max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div
              className="px-4 py-2.5 border-b flex items-center justify-between gap-3 text-xs"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <div className="min-w-0">
                <div className="font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                  {previewImageObj.originalFileName || previewImageObj.title || 'Original Image'}
                </div>
                {previewImageObj.naturalWidth && previewImageObj.naturalHeight && (
                  <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    Original Natural Size: {previewImageObj.naturalWidth} × {previewImageObj.naturalHeight} px
                    {previewImageObj.fileSizeBytes
                      ? ` • ${Math.max(1, Math.round(previewImageObj.fileSizeBytes / 1024))} KB`
                      : ''}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {previewImageObj.imageFileId && (
                  <button
                    type="button"
                    onClick={() =>
                      void downloadProtectedFile(
                        previewImageObj.imageFileId!,
                        previewImageObj.originalFileName || previewImageObj.title || 'image'
                      )
                    }
                    className="pr-btn text-xs py-1 px-2.5 flex items-center gap-1"
                  >
                    <Download size={12} /> Download Original
                  </button>
                )}
                <button type="button" onClick={() => setPreviewImageObj(null)} className="pr-btn p-1">
                  <X size={14} />
                </button>
              </div>
            </div>
            <div
              className="flex-1 overflow-auto p-4 flex items-center justify-center"
              style={{ backgroundColor: 'var(--pr-app-bg)' }}
            >
              <AuthenticatedImg
                src={resolveNoteImageSource(previewImageObj) || ''}
                alt={previewImageObj.originalFileName || 'Original image preview'}
                className="max-w-full max-h-[76vh] object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}

      {/* Linked Child Note Deletion Guard Modal */}
      {deleteGuardNote && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-md p-5 space-y-3" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-warning)' }}>
              Shared Child Note Protection
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-primary)' }}>
              {deleteGuardNote.message}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeleteGuardNote(null)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                onClick={async () => {
                  await detachChildNote();
                  setDeleteGuardNote(null);
                }}
                className="pr-btn text-xs"
              >
                Detach Copy Instead
              </button>
              <button
                onClick={() => deleteNote(deleteGuardNote.id, true)}
                className="pr-btn text-xs"
                style={{ color: 'var(--pr-error)' }}
              >
                Delete Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Move Notes Folder Modal */}
      {bulkNoteFolderOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form
            onSubmit={handleBulkMoveNotesFolder}
            className="pr-panel w-full max-w-sm p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Move {selectedNoteIds.size} Selected Note{selectedNoteIds.size === 1 ? '' : 's'}
            </h3>
            <select
              value={bulkNoteTargetFolderId}
              onChange={(e) => setBulkNoteTargetFolderId(e.target.value)}
              className="pr-input w-full text-xs"
            >
              <option value="">Uncategorized (Root)</option>
              {folders
                .filter((f) => !f.archived)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBulkNoteFolderOpen(false)} className="pr-btn text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent text-xs">
                Move Notes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Note Folder Modal */}
      {renameFolderTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form
            onSubmit={handleRenameFolderSave}
            className="pr-panel w-full max-w-sm p-4 space-y-3"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Rename Note Folder
            </h3>
            <input
              type="text"
              value={renameFolderVal}
              onChange={(e) => setRenameFolderVal(e.target.value)}
              className="pr-input w-full text-xs"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenameFolderTarget(null)} className="pr-btn text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent text-xs">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Non-Empty Note Folder Subtree Delete Modal */}
      {confirmDeleteFolder && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="pr-panel w-full max-w-md p-5 space-y-3" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Move Folder &ldquo;{confirmDeleteFolder.folder.name}&rdquo; to Recycle Bin?
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              This folder contains <strong>{confirmDeleteFolder.noteCount}</strong> note{confirmDeleteFolder.noteCount === 1 ? '' : 's'}. Moving it to the Central Recycle Bin will move the folder and its active notes together so you can restore them as one batch via Undo or the Recycle Bin.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteFolder(null)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteFolder(confirmDeleteFolder.folder)}
                className="pr-btn-accent text-xs"
              >
                Move Folder &amp; Notes to Bin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Box Colour Picker Modal */}
      <HexColorPickerModal
        open={Boolean(colorPickerTarget)}
        title={colorPickerTarget?.field === 'bgColor' ? 'Text Box Background' : 'Text Box Border'}
        currentColor={colorPickerTarget?.current || '#1D222D'}
        onCancel={() => setColorPickerTarget(null)}
        onReset={() => {
          if (!colorPickerTarget) return;
          updateObject(colorPickerTarget.objId, { [colorPickerTarget.field]: undefined });
          setColorPickerTarget(null);
        }}
        onApply={(hex) => {
          if (!colorPickerTarget) return;
          updateObject(colorPickerTarget.objId, { [colorPickerTarget.field]: hex });
          setColorPickerTarget(null);
        }}
      />

      {/* Move Ordinary Note to Encrypted Safe Notes Modal */}
      {moveModalOpen && activeNote && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
        >
          <div
            className="pr-panel w-full max-w-lg p-5 space-y-4 max-h-[88vh] overflow-y-auto"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Shield size={16} style={{ color: 'var(--pr-accent)' }} />
                <div>
                  <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                    Move Note to Safe Notes
                  </h2>
                  <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    "{activeNote.title}"
                  </p>
                </div>
              </div>
              <button
                onClick={() => setMoveModalOpen(false)}
                className="pr-btn p-1"
                aria-label="Close"
              >
                <X size={14} />
              </button>
            </div>

            {!securityStatus?.config.vaultEnabled ? (
              <div className="space-y-3">
                <p className="text-xs" style={{ color: 'var(--pr-text-primary)' }}>
                  Safe Notes encryption is not set up yet. Enable the Safe Notes Vault first to encrypt and store private notes with AES-256-GCM.
                </p>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setMoveModalOpen(false)} className="pr-btn text-xs">
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      setMoveModalOpen(false);
                      navigate('settings');
                    }}
                    className="pr-btn pr-btn-primary text-xs"
                  >
                    Open Privacy &amp; Security Settings
                  </button>
                </div>
              </div>
            ) : moveLoading ? (
              <div className="py-6 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Inspecting linked child notes and inbound references…
              </div>
            ) : (
              <div className="space-y-3.5 text-xs">
                <p style={{ color: 'var(--pr-text-primary)' }}>
                  Moving this note encrypts its content, equations, and canvas boxes inside Safe Notes, removes it from General Notes and universal search, and scrubs inbound links.
                </p>

                {moveAnalysis && moveAnalysis.warnings.length > 0 && (
                  <div
                    className="p-3 rounded border space-y-1.5"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: 'var(--pr-warning)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-warning)' }}>
                      <AlertTriangle size={13} /> Important Migration Notices
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-[11px]" style={{ color: 'var(--pr-text-primary)' }}>
                      {moveAnalysis.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {moveAnalysis && moveAnalysis.linkedChildNotes.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Synced Child Notes ({moveAnalysis.linkedChildNotes.length})
                    </div>
                    <div className="space-y-1.5">
                      <label
                        className="flex items-start gap-2 p-2 rounded border cursor-pointer"
                        style={{
                          borderColor:
                            moveStrategy === 'move_closure' ? 'var(--pr-accent)' : 'var(--pr-border)',
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                        }}
                      >
                        <input
                          type="radio"
                          name="moveStrategy"
                          checked={moveStrategy === 'move_closure'}
                          onChange={() => setMoveStrategy('move_closure')}
                          className="mt-0.5"
                        />
                        <span>
                          <strong style={{ color: 'var(--pr-heading)' }}>
                            Move parent &amp; synced child notes together (Recommended)
                          </strong>
                          <span className="block text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            Encrypts all linked child notes inside Safe Notes so no shared copy remains in plaintext.
                          </span>
                        </span>
                      </label>
                      <label
                        className="flex items-start gap-2 p-2 rounded border cursor-pointer"
                        style={{
                          borderColor:
                            moveStrategy === 'detach_copy' ? 'var(--pr-accent)' : 'var(--pr-border)',
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                        }}
                      >
                        <input
                          type="radio"
                          name="moveStrategy"
                          checked={moveStrategy === 'detach_copy'}
                          onChange={() => setMoveStrategy('detach_copy')}
                          className="mt-0.5"
                        />
                        <span>
                          <strong style={{ color: 'var(--pr-heading)' }}>
                            Detach child notes in General Notes &amp; move only this note
                          </strong>
                          <span className="block text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            Breaks sync links; child notes stay unencrypted in General Notes.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {vaultLocked && (
                  <div
                    className="p-3 rounded border space-y-2"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      borderColor: 'var(--pr-border)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      <KeyRound size={13} style={{ color: 'var(--pr-accent)' }} /> Unlock Safe Notes Vault
                    </div>
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={movePin}
                      onChange={(e) => setMovePin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder={
                        securityStatus.config.vaultUsesSeparatePin
                          ? 'Enter Safe Notes PIN (6–12 digits)'
                          : 'Enter PIN (6–12 digits)'
                      }
                      className="pr-input w-full text-xs font-mono"
                    />
                    {securityStatus.config.vaultHasPassphrase && (
                      <input
                        type="password"
                        autoComplete="off"
                        value={movePassphrase}
                        onChange={(e) => setMovePassphrase(e.target.value)}
                        placeholder="Optional Vault Passphrase"
                        className="pr-input w-full text-xs"
                      />
                    )}
                  </div>
                )}

                {moveError && (
                  <div
                    className="p-2.5 rounded border text-xs"
                    style={{
                      borderColor: 'var(--pr-error)',
                      color: 'var(--pr-error)',
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                    }}
                  >
                    {moveError}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    onClick={() => setMoveModalOpen(false)}
                    disabled={moveBusy}
                    className="pr-btn text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={executeMoveToSafe}
                    disabled={moveBusy}
                    className="pr-btn pr-btn-primary text-xs"
                  >
                    <Lock size={13} /> {moveBusy ? 'Encrypting & Moving…' : 'Encrypt & Move to Safe Notes'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Folder Context Menu */}
      {folderMenuState && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[80] min-w-[175px] py-1 rounded-lg border shadow-xl text-xs"
          style={{
            left: Math.min(folderMenuState.x, window.innerWidth - 190),
            top: Math.min(folderMenuState.y, window.innerHeight - 170),
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              const target = folderMenuState.folder;
              setFolderMenuState(null);
              setRenameFolderTarget(target);
              setRenameFolderVal(target.name);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Pencil size={12} /> Rename
          </button>
          <button
            type="button"
            onClick={() => {
              const target = folderMenuState.folder;
              setFolderMenuState(null);
              setMoveFolderTarget(target);
              setMoveFolderParentId(target.parentId || '');
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <FolderInput size={12} /> Move to Parent...
          </button>
          <button
            type="button"
            onClick={() => {
              const target = folderMenuState.folder;
              setFolderMenuState(null);
              void handleToggleFolderArchive(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
          >
            <Archive size={12} /> {folderMenuState.folder.archived ? 'Unarchive' : 'Archive'}
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
          <button
            type="button"
            onClick={() => {
              const target = folderMenuState.folder;
              setFolderMenuState(null);
              const folderNoteCount = notes.filter((n) => n.folderId === target.id).length;
              if (folderNoteCount > 0) {
                setConfirmDeleteFolder({ folder: target, noteCount: folderNoteCount });
              } else {
                void executeDeleteFolder(target);
              }
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 size={12} /> Move to Recycle Bin
          </button>
        </div>
      )}

      {/* Move Note Folder Modal */}
      {moveFolderTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoveFolderTarget(null);
          }}
        >
          <form
            onSubmit={handleMoveFolderSave}
            className="pr-modal-panel w-full max-w-sm p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Move Folder &ldquo;{moveFolderTarget.name}&rdquo;
            </h3>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                Destination Parent Folder
              </label>
              <select
                value={moveFolderParentId}
                onChange={(e) => setMoveFolderParentId(e.target.value)}
                className="pr-input w-full text-xs"
              >
                <option value="">Root (Top Level)</option>
                {folders
                  .filter((f) => f.id !== moveFolderTarget.id && !isDescendantFolder(f.id, moveFolderTarget.id))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMoveFolderTarget(null)} className="pr-btn text-xs">
                Cancel
              </button>
              <button type="submit" className="pr-btn-accent text-xs px-3 py-1.5">
                Move Folder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Floating Inline Image Action Bar (appears when an inline pasted/managed image is clicked) */}
      {selectedInlineImage && selectedInlineImage.el.isConnected && !imageMenuState && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[75] flex items-center gap-1 px-2 py-1 rounded-lg border shadow-xl text-[11px]"
          style={{
            left: Math.max(12, Math.min(selectedInlineImage.rect.left, window.innerWidth - 300)),
            top: Math.max(12, selectedInlineImage.rect.top - 42),
            backgroundColor: 'var(--pr-modal-bg)',
            borderColor: 'var(--pr-border-strong)',
            color: 'var(--pr-text-primary)',
          }}
        >
          <button
            type="button"
            onClick={() =>
              void handleCopyInlineImage(
                selectedInlineImage.fileId,
                selectedInlineImage.el.getAttribute('src'),
                selectedInlineImage.alt
              )
            }
            className="pr-btn pr-btn-primary py-0.5 px-2 text-[11px]"
            title="Copy full resolution image bitmap to clipboard (Ctrl+C)"
          >
            <Copy size={11} /> Copy Image
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadProtectedFile(selectedInlineImage.fileId, selectedInlineImage.alt || 'image')
            }
            className="pr-btn py-0.5 px-1.5 text-[11px]"
            title="Save original unmodified image"
          >
            <Download size={11} />
          </button>
          <button
            type="button"
            onClick={() =>
              setPreviewImageObj({
                id: 'inline-preview',
                kind: 'image',
                placement: 'inline',
                x: 0,
                y: 0,
                width: selectedInlineImage.naturalWidth || 320,
                height: selectedInlineImage.naturalHeight || 220,
                naturalWidth: selectedInlineImage.naturalWidth,
                naturalHeight: selectedInlineImage.naturalHeight,
                layer: 1,
                locked: false,
                displayMode: 'expanded',
                title: selectedInlineImage.alt || 'Note image',
                altText: selectedInlineImage.alt || 'Note image',
                originalFileName: selectedInlineImage.alt || 'image',
                imageFileId: selectedInlineImage.fileId,
                imageUrl: `/api/files/${selectedInlineImage.fileId}/content`,
              })
            }
            className="pr-btn py-0.5 px-1.5 text-[11px]"
            title="Preview full image"
          >
            <Eye size={11} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setImageMenuState({
                kind: 'inline',
                fileId: selectedInlineImage.fileId,
                alt: selectedInlineImage.alt,
                naturalWidth: selectedInlineImage.naturalWidth,
                naturalHeight: selectedInlineImage.naturalHeight,
                el: selectedInlineImage.el,
                x: rect.left,
                y: rect.bottom + 4,
              });
            }}
            className="pr-btn py-0.5 px-1.5 text-[11px]"
            aria-label="Inline image actions menu"
          >
            <MoreVertical size={11} />
          </button>
          <button
            type="button"
            onClick={() => void deleteInlineImageEl(selectedInlineImage.el, selectedInlineImage.alt)}
            className="pr-btn py-0.5 px-1.5 text-[11px]"
            style={{ color: 'var(--pr-error)' }}
            title="Remove image"
          >
            <Trash2 size={11} />
          </button>
        </div>
      )}

      {/* Accessible Image Context Menu (Right-click & Menu button for both inline & canvas images) */}
      {imageMenuState && (
        <div
          role="menu"
          aria-label="Image actions"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[85] min-w-[205px] py-1 rounded-lg border shadow-xl text-xs"
          style={{
            left: Math.min(imageMenuState.x, window.innerWidth - 220),
            top: Math.min(imageMenuState.y, window.innerHeight - 230),
            backgroundColor: 'var(--pr-dropdown-bg)',
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-text-primary)',
          }}
        >
          {imageMenuState.kind === 'inline' ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = imageMenuState;
                  setImageMenuState(null);
                  void handleCopyInlineImage(
                    target.fileId,
                    target.el.getAttribute('src'),
                    target.alt
                  );
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Copy size={12} /> Copy Image
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = imageMenuState;
                  setImageMenuState(null);
                  void downloadProtectedFile(target.fileId, target.alt || 'image');
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Download size={12} /> Save Image
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = imageMenuState;
                  setImageMenuState(null);
                  setPreviewImageObj({
                    id: 'inline-preview',
                    kind: 'image',
                    placement: 'inline',
                    x: 0,
                    y: 0,
                    width: target.naturalWidth || 320,
                    height: target.naturalHeight || 220,
                    naturalWidth: target.naturalWidth,
                    naturalHeight: target.naturalHeight,
                    layer: 1,
                    locked: false,
                    displayMode: 'expanded',
                    title: target.alt || 'Note image',
                    altText: target.alt || 'Note image',
                    originalFileName: target.alt || 'image',
                    imageFileId: target.fileId,
                    imageUrl: `/api/files/${target.fileId}/content`,
                  });
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Eye size={12} /> Preview Full Image
              </button>
              <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = imageMenuState;
                  setImageMenuState(null);
                  void deleteInlineImageEl(target.el, target.alt);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
                style={{ color: 'var(--pr-error)' }}
              >
                <Trash2 size={12} /> Delete Image
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const obj = imageMenuState.obj;
                  setImageMenuState(null);
                  void copyImageToClipboard(obj, false);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Copy size={12} /> {imageMenuState.obj.crop ? 'Copy Cropped Image' : 'Copy Image'}
              </button>
              {imageMenuState.obj.crop && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const obj = imageMenuState.obj;
                    setImageMenuState(null);
                    void copyImageToClipboard(obj, true);
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
                >
                  <Copy size={12} /> Copy Original Uncropped
                </button>
              )}
              {imageMenuState.obj.imageFileId && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const obj = imageMenuState.obj;
                    setImageMenuState(null);
                    void downloadProtectedFile(
                      obj.imageFileId!,
                      obj.originalFileName || obj.title || 'image'
                    );
                  }}
                  className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
                >
                  <Download size={12} /> Save Image
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const obj = imageMenuState.obj;
                  setImageMenuState(null);
                  setCropTargetObjId(obj.id);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Crop size={12} /> Crop
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const obj = imageMenuState.obj;
                  setImageMenuState(null);
                  setPreviewImageObj(obj);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
              >
                <Eye size={12} /> Preview Full Image
              </button>
              <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const obj = imageMenuState.obj;
                  setImageMenuState(null);
                  void deleteImageWithConfirm(obj);
                }}
                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--pr-panel-alt-bg)]"
                style={{ color: 'var(--pr-error)' }}
              >
                <Trash2 size={12} /> Delete Image
              </button>
            </>
          )}
        </div>
      )}

      <AuthenticatedFileViewerModal
        file={linkedFileViewerTarget}
        onClose={() => setLinkedFileViewerTarget(null)}
        onRequestUnlock={() => void lockApp()}
        onToast={toast}
      />
    </div>
  );
};
