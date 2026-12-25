import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpRight,
  ArrowUpToLine,
  Bold,
  Code,
  Copy,
  Crop,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Folder,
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
  Maximize2,
  Minimize2,
  Move,
  Palette,
  Paperclip,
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
  parseMathSegments,
  sanitizeHtmlSafe,
  stripHtmlToPlainText,
} from '../../shared/domainLogic';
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
  NOTE_CANVAS_PADDING,
  normalizeImageCrop,
  normalizeNoteDocument,
  resolveNoteContentBounds,
  resolveObjectDisplayTitle,
  resolveValidWritingPlacement,
  shouldShowSecondaryNoteTitle,
  type CanvasRectBox,
} from '../../shared/noteLayout';
import { validatePinPair } from '../../shared/pinValidation';
import { isTextEditingElement, matchesShortcut } from '../../shared/shortcuts';
import {
  NOTES_ZOOM_DEFAULT,
  NOTES_ZOOM_MAX,
  NOTES_ZOOM_MIN,
  NOTES_ZOOM_STEP,
} from '../../shared/zoomEngine';
import { useLocalSurfaceZoom } from '../hooks/useLocalSurfaceZoom';
import { parseSafeWebUrl } from '../../shared/webLinks';
import { openExternalWebUrl } from '../services/externalLinks';
import type {
  EncryptedSafeExportBundle,
  SafeNoteAttachment,
  SafeNoteFolder,
  SafeNoteRecord,
  SecurityStatus,
} from '../../shared/securityTypes';
import type {
  NoteBoxDisplayMode,
  NoteCanvasObject,
  NoteDocumentPayload,
  NoteImageAlign,
  NoteImageWrapMode,
  NoteLinkPresentation,
  NoteObjectPlacement,
  NoteWritingRegion,
} from '../../shared/types';
import { api, ApiHttpError } from '../api';
import { HexColorPickerModal } from './HexColorPickerModal';
import { NoteExportDialog } from './NoteExportDialog';
import { NoteImageCropModal } from './NoteImageCropModal';
import {
  ExclusionBandSpacers,
  isPointTargetingExistingText,
  placeCaretInsideEditable,
  useNoteCanvasLayout,
  type PendingWritingRegion,
} from './NoteWritingSurface';
import { useProcurator } from '../context/ProcuratorContext';

type VaultFilter = 'all' | 'pinned' | 'recent' | 'trash' | string;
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

interface SafeNotesWorkspaceProps {
  onBackToGeneral: () => void;
  onMovedToGeneral: (ordinaryNoteId: string) => void;
}

export const SafeNotesWorkspace: React.FC<SafeNotesWorkspaceProps> = ({
  onBackToGeneral,
  onMovedToGeneral,
}) => {
  const {
    securityStatus,
    vaultLocked,
    vaultSessionEpoch,
    unlockVault,
    lockVault,
    applySecurityUpdate,
    registerBeforeLockHook,
    navigate,
    preferences,
    toast,
    confirmDeletion,
  } = useProcurator();

  const cfg = securityStatus?.config;

  // --- UNLOCK / SETUP VIEW STATE ---
  const [unlockMode, setUnlockMode] = useState<'pin' | 'recovery'>('pin');
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [revealPin, setRevealPin] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(securityStatus?.vaultRateLimit.cooldownRemainingSec || 0);

  // Recovery inside locked Safe Notes view
  const [recKey, setRecKey] = useState('');
  const [recNewPin, setRecNewPin] = useState('');
  const [recConfirmPin, setRecConfirmPin] = useState('');
  const [recNewPass, setRecNewPass] = useState('');

  // --- UNLOCKED VAULT DATA STATE (strictly cleared on lock!) ---
  const [safeNotes, setSafeNotes] = useState<SafeNoteRecord[]>([]);
  const [trashNotes, setTrashNotes] = useState<SafeNoteRecord[]>([]);
  const [safeFolders, setSafeFolders] = useState<SafeNoteFolder[]>([]);
  const [vaultFilter, setVaultFilter] = useState<VaultFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSafeId, setActiveSafeId] = useState<string | null>(null);

  // Editor draft state
  const [draftTitle, setDraftTitle] = useState('');
  const [draftTagsText, setDraftTagsText] = useState('');
  const [draftDoc, setDraftDoc] = useState<NoteDocumentPayload>(() => normalizeNoteDocument(null));
  const [pendingWritingRegion, setPendingWritingRegion] = useState<PendingWritingRegion | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving'>('saved');
  const [selectedObjId, setSelectedObjId] = useState<string | null>(null);
  const [boxSettingsObjId, setBoxSettingsObjId] = useState<string | null>(null);
  const [editedBoxIds, setEditedBoxIds] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState<number>(preferences.notesDefaultZoom || 100);
  const [showGrid, setShowGrid] = useState<boolean>(preferences.notesShowGrid);
  const [isFullscreenSafe, setIsFullscreenSafe] = useState<boolean>(false);
  const [isDistractionFree, setIsDistractionFree] = useState<boolean>(false);
  const [activeResizeDims, setActiveResizeDims] = useState<{ id: string; w: number; h: number } | null>(null);
  const [cropTargetObjId, setCropTargetObjId] = useState<string | null>(null);
  const [previewImageObj, setPreviewImageObj] = useState<NoteCanvasObject | null>(null);
  const [safeImageBlobMap, setSafeImageBlobMap] = useState<Record<string, string>>({});
  const safeImageBlobMapRef = useRef<Record<string, string>>({});
  const [authorizedExportNote, setAuthorizedExportNote] = useState<SafeNoteRecord | null>(null);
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

  const toggleFullscreenSafe = useCallback((forceState?: boolean) => {
    setIsFullscreenSafe((prev) => {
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
  } | null>(null);
  const plainPasteNextRef = useRef(false);
  const savedSelectionRef = useRef<Range | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkPresentation, setLinkPresentation] = useState<NoteLinkPresentation>('card');
  const [colorPickerTarget, setColorPickerTarget] = useState<{
    objId: string;
    field: 'bgColor' | 'borderColor';
    current: string;
  } | null>(null);
  const [deleteGuardNote, setDeleteGuardNote] = useState<{ id: string; message: string } | null>(null);

  // Authorized Plaintext Export / Move to General / Encrypted Import modals
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [plaintextVerifyPin, setPlaintextVerifyPin] = useState('');
  const [plaintextVerifyPass, setPlaintextVerifyPass] = useState('');
  const [plaintextExportError, setPlaintextExportError] = useState<string | null>(null);

  const [moveToGeneralOpen, setMoveToGeneralOpen] = useState(false);
  const [moveVerifyPin, setMoveVerifyPin] = useState('');
  const [moveVerifyPass, setMoveVerifyPass] = useState('');
  const [moveVerifyError, setMoveVerifyError] = useState<string | null>(null);

  const [importBundleModal, setImportBundleModal] = useState<EncryptedSafeExportBundle | null>(null);
  const [importMode, setImportMode] = useState<'pin' | 'recovery'>('pin');
  const [importSecret, setImportSecret] = useState('');
  const [importPass, setImportPass] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  // Fresh Vault PIN confirmation for permanent Safe Note deletion
  const [permDeleteTarget, setPermDeleteTarget] = useState<SafeNoteRecord | null>(null);
  const [permDeletePin, setPermDeletePin] = useState('');
  const [permDeletePass, setPermDeletePass] = useState('');
  const [permDeleteError, setPermDeleteError] = useState<string | null>(null);
  const [permDeleteBusy, setPermDeleteBusy] = useState(false);

  // Protected Attachment Viewer (in-memory Object URL revoked on close or lock!)
  const [previewAttachment, setPreviewAttachment] = useState<{
    att: SafeNoteAttachment;
    objectUrl: string;
  } | null>(null);

  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  useLocalSurfaceZoom({
    containerRef: canvasScrollRef,
    zoom,
    setZoom,
    min: NOTES_ZOOM_MIN,
    max: NOTES_ZOOM_MAX,
    defaultZoom: NOTES_ZOOM_DEFAULT,
    step: NOTES_ZOOM_STEP,
    mountKey: activeSafeId || 'none',
    anchorScroll: true,
    enableKeyboard: true,
  });
  const flowEditorRef = useRef<HTMLDivElement | null>(null);
  const activeEditorElRef = useRef<HTMLElement | null>(null);
  const regionEditorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hydratedRegionTokensRef = useRef<Map<string, string>>(new Map());
  const pendingFocusRegionIdRef = useRef<string | null>(null);
  const activeHydrationKeyRef = useRef<string | null>(null);
  const attInputRef = useRef<HTMLInputElement | null>(null);
  const safeImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceSafeImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceSafeTargetObjIdRef = useRef<string | null>(null);
  const importBundleRef = useRef<HTMLInputElement | null>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const noteUndoStackRef = useRef<NoteDocumentPayload[]>([]);
  const noteRedoStackRef = useRef<NoteDocumentPayload[]>([]);
  const marqueeDragRef = useRef<{ startX: number; startY: number } | null>(null);
  const epochRef = useRef(vaultSessionEpoch);
  epochRef.current = vaultSessionEpoch;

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
    isImage?: boolean;
    aspectLocked?: boolean;
  } | null>(null);

  const revokeAttachmentPreview = useCallback(() => {
    setPreviewAttachment((curr) => {
      if (curr?.objectUrl) URL.revokeObjectURL(curr.objectUrl);
      return null;
    });
  }, []);

  const revokeAllSafeImageBlobs = useCallback(() => {
    const curr = safeImageBlobMapRef.current;
    for (const url of Object.values(curr)) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    safeImageBlobMapRef.current = {};
    setSafeImageBlobMap({});
  }, []);

  // Wipe ALL decrypted React state & revoke attachment URLs immediately whenever vault locks!
  useEffect(() => {
    if (vaultLocked) {
      setSafeNotes([]);
      setTrashNotes([]);
      setSafeFolders([]);
      setActiveSafeId(null);
      setDraftTitle('');
      setDraftTagsText('');
      setDraftDoc(normalizeNoteDocument(null));
      setPendingWritingRegion(null);
      setSearchQuery('');
      setSaveState('saved');
      setSelectedObjId(null);
      setBoxSettingsObjId(null);
      setPreviewImageObj(null);
      setCropTargetObjId(null);
      setAuthorizedExportNote(null);
      setIsFullscreenSafe(false);
      setIsDistractionFree(false);
      noteUndoStackRef.current = [];
      noteRedoStackRef.current = [];
      setCanUndo(false);
      setCanRedo(false);
      loadedKeyRef.current = null;
      activeHydrationKeyRef.current = null;
      activeEditorElRef.current = null;
      hydratedRegionTokensRef.current.clear();
      regionEditorRefs.current.clear();
      setExportModalOpen(false);
      setMoveToGeneralOpen(false);
      if (flowEditorRef.current) flowEditorRef.current.innerHTML = '';
      revokeAttachmentPreview();
      revokeAllSafeImageBlobs();
    }
  }, [vaultLocked, revokeAttachmentPreview, revokeAllSafeImageBlobs]);

  useEffect(() => {
    return () => {
      revokeAttachmentPreview();
      revokeAllSafeImageBlobs();
    };
  }, [revokeAttachmentPreview, revokeAllSafeImageBlobs]);

  // Decrypt inline image attachments into ephemeral in-memory Blob URLs only while unlocked
  useEffect(() => {
    if (vaultLocked || !activeSafeId) return;
    const reqEpoch = epochRef.current;
    const neededPaths = new Set<string>();
    for (const o of draftDoc.objects) {
      if (o.kind === 'image' && o.imageUrl && o.imageUrl.startsWith('/api/vault/attachments/')) {
        neededPaths.add(o.imageUrl);
      }
    }
    const missing = Array.from(neededPaths).filter((p) => !safeImageBlobMapRef.current[p]);
    if (missing.length === 0) return;
    let cancelled = false;
    void (async () => {
      const additions: Record<string, string> = {};
      for (const path of missing) {
        if (cancelled || epochRef.current !== reqEpoch) return;
        try {
          const blob = await api.blob(path);
          if (cancelled || epochRef.current !== reqEpoch) return;
          additions[path] = URL.createObjectURL(blob);
        } catch {
          // ignore missing/revoked attachment
        }
      }
      if (!cancelled && epochRef.current === reqEpoch && Object.keys(additions).length > 0) {
        safeImageBlobMapRef.current = { ...safeImageBlobMapRef.current, ...additions };
        setSafeImageBlobMap({ ...safeImageBlobMapRef.current });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [vaultLocked, activeSafeId, draftDoc.objects]);

  useEffect(() => {
    setCooldownSec(securityStatus?.vaultRateLimit.cooldownRemainingSec || 0);
  }, [securityStatus]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const iv = setInterval(() => setCooldownSec((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(iv);
  }, [cooldownSec > 0]);

  const loadVaultData = useCallback(async () => {
    if (vaultLocked || !cfg?.vaultEnabled) return;
    const reqEpoch = epochRef.current;
    try {
      const [activeList, trashList, folderList] = await Promise.all([
        api.get<SafeNoteRecord[]>('/api/vault/notes'),
        api.get<SafeNoteRecord[]>('/api/vault/notes?trash=1'),
        api.get<SafeNoteFolder[]>('/api/vault/folders'),
      ]);
      // Discard stale responses if vault was locked or rotated mid-flight!
      if (epochRef.current !== reqEpoch) return;
      setSafeNotes(activeList);
      setTrashNotes(trashList);
      setSafeFolders(folderList);
      setActiveSafeId((curr) => {
        if (curr && activeList.some((n) => n.id === curr)) return curr;
        return activeList[0]?.id || null;
      });
    } catch (err) {
      if (epochRef.current !== reqEpoch) return;
      if (err instanceof ApiHttpError && err.status === 423) return;
      toast(err instanceof Error ? err.message : 'Failed to load Safe Notes', 'error');
    }
  }, [vaultLocked, cfg?.vaultEnabled, toast]);

  useEffect(() => {
    if (!vaultLocked && cfg?.vaultEnabled) {
      void loadVaultData();
    }
  }, [vaultLocked, cfg?.vaultEnabled, loadVaultData]);

  const activeNote = useMemo(
    () => safeNotes.find((n) => n.id === activeSafeId) || null,
    [safeNotes, activeSafeId]
  );

  useEffect(() => {
    if (!activeNote) {
      loadedKeyRef.current = null;
      activeHydrationKeyRef.current = null;
      setPendingWritingRegion(null);
      hydratedRegionTokensRef.current.clear();
      return;
    }
    const key = `${activeNote.id}:${activeNote.revision}`;
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key;
      const normalized = normalizeNoteDocument(activeNote.document);
      setDraftTitle(activeNote.title);
      setDraftTagsText(activeNote.tags.join(', '));
      setDraftDoc(normalized);
      setPendingWritingRegion(null);
      setSaveState('saved');
      setSelectedObjId(null);
      setBoxSettingsObjId(null);
      setCropTargetObjId(null);
      setPreviewImageObj(null);
      setEditedBoxIds(new Set());
      noteUndoStackRef.current = [];
      noteRedoStackRef.current = [];
      setCanUndo(false);
      setCanRedo(false);
      if (activeHydrationKeyRef.current !== key) {
        activeHydrationKeyRef.current = key;
        hydratedRegionTokensRef.current.clear();
        if (flowEditorRef.current) {
          flowEditorRef.current.innerHTML = sanitizeHtmlSafe(normalized.flowHtml || '');
        }
      }
    }
  }, [activeNote]);

  const syncActiveEditableRegion = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const regionId = el.dataset.regionId || el.getAttribute('data-region-id');
      if (regionId) {
        const clean = sanitizeHtmlSafe(el.innerHTML);
        const meaningful = hasMeaningfulHtmlContent(clean);
        setDraftDoc((prev) => {
          const list = prev.writingRegions || [];
          const existingIdx = list.findIndex((r) => r.id === regionId);
          if (existingIdx >= 0) {
            const updated = list.map((r) => (r.id === regionId ? { ...r, htmlContent: clean } : r));
            return { ...prev, writingRegions: updated };
          }
          if (pendingWritingRegion && pendingWritingRegion.id === regionId && meaningful) {
            const newRegion: NoteWritingRegion = {
              id: pendingWritingRegion.id,
              x: pendingWritingRegion.x,
              y: pendingWritingRegion.y,
              width: pendingWritingRegion.width,
              htmlContent: clean,
              createdAt: new Date().toISOString(),
            };
            return {
              ...prev,
              schemaVersion: Math.max(3, prev.schemaVersion || 3),
              writingRegions: [...list, newRegion],
            };
          }
          return prev;
        });
        if (pendingWritingRegion?.id === regionId && meaningful) {
          setPendingWritingRegion(null);
        }
        if (meaningful) {
          setSaveState('dirty');
        }
        return;
      }
      const boxObjId = el.getAttribute('data-textbox-id');
      if (boxObjId) {
        const clean = sanitizeHtmlSafe(el.innerHTML);
        setDraftDoc((prev) => ({
          ...prev,
          objects: prev.objects.map((o) => (o.id === boxObjId ? { ...o, htmlContent: clean } : o)),
        }));
        setEditedBoxIds((prev) => new Set(prev).add(boxObjId));
        setSaveState('dirty');
        return;
      }
      setSaveState('dirty');
    },
    [pendingWritingRegion]
  );

  const collectCommittedWritingRegions = useCallback((docSnapshot: NoteDocumentPayload): NoteWritingRegion[] => {
    const regions = docSnapshot.writingRegions || [];
    const collected: NoteWritingRegion[] = [];
    for (const r of regions) {
      const domEl = regionEditorRefs.current.get(r.id);
      const html = domEl ? sanitizeHtmlSafe(domEl.innerHTML) : sanitizeHtmlSafe(r.htmlContent || '');
      if (hasMeaningfulHtmlContent(html)) {
        collected.push({ ...r, htmlContent: html });
      }
    }
    return collected;
  }, []);

  const saveCurrentSafeNote = useCallback(
    async (silent = false) => {
      if (vaultLocked || !activeNote) return;
      const reqEpoch = epochRef.current;
      setSaveState('saving');
      try {
        const flowHtml = flowEditorRef.current
          ? sanitizeHtmlSafe(flowEditorRef.current.innerHTML)
          : draftDoc.flowHtml;
        const writingRegions = collectCommittedWritingRegions(draftDoc);
        const payloadDoc: NoteDocumentPayload = normalizeNoteDocument({
          ...draftDoc,
          flowHtml,
          writingRegions,
        });
        const tags = draftTagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const updated = await api.put<SafeNoteRecord>(`/api/vault/notes/${activeNote.id}`, {
          title: draftTitle.trim() || 'Untitled Safe Note',
          tags,
          document: payloadDoc,
          editedBoxIds: Array.from(editedBoxIds),
          expectedRevision: activeNote.revision,
        });
        if (epochRef.current !== reqEpoch) return;
        loadedKeyRef.current = `${updated.id}:${updated.revision}`;
        activeHydrationKeyRef.current = `${updated.id}:${updated.revision}`;
        setSafeNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        setEditedBoxIds(new Set());
        setSaveState('saved');
        if (!silent) toast('Encrypted safe note saved', 'success');
      } catch (err) {
        if (epochRef.current !== reqEpoch) return;
        setSaveState('dirty');
        if (!silent) toast(err instanceof Error ? err.message : 'Failed to save safe note', 'error');
      }
    },
    [vaultLocked, activeNote, draftTitle, draftTagsText, draftDoc, editedBoxIds, collectCommittedWritingRegions, toast]
  );

  // Flush dirty safe note safely before lock!
  useEffect(() => {
    if (vaultLocked) return;
    return registerBeforeLockHook(async () => {
      if (saveState === 'dirty' && activeNote) {
        await saveCurrentSafeNote(true);
      }
    });
  }, [vaultLocked, saveState, activeNote, saveCurrentSafeNote, registerBeforeLockHook]);

  // Debounced autosave while unlocked
  useEffect(() => {
    if (vaultLocked || saveState !== 'dirty' || !activeNote) return;
    const t = setTimeout(() => {
      void saveCurrentSafeNote(true);
    }, 1100);
    return () => clearTimeout(t);
  }, [vaultLocked, saveState, activeNote, saveCurrentSafeNote]);

  // Drag / resize pointer handlers for spatial canvas objects inside Safe Notes
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (marqueeDragRef.current && canvasRef.current) {
        const pt = clientPointToCanvasLogical(
          e.clientX,
          e.clientY,
          canvasRef.current.getBoundingClientRect(),
          zoom
        );
        const sx = marqueeDragRef.current.startX;
        const sy = marqueeDragRef.current.startY;
        setMarqueeRect({
          x: Math.min(sx, pt.x),
          y: Math.min(sy, pt.y),
          width: Math.max(12, Math.abs(pt.x - sx)),
          height: Math.max(12, Math.abs(pt.y - sy)),
        });
        return;
      }

      const inter = interactionRef.current;
      if (!inter) return;
      const scale = zoom / 100;
      const dx = (e.clientX - inter.startX) / scale;
      const dy = (e.clientY - inter.startY) / scale;
      let nextDims: { id: string; w: number; h: number } | null = null;
      setDraftDoc((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => {
          if (o.id !== inter.objId || o.locked) return o;
          if (inter.type === 'drag') {
            return {
              ...o,
              placement: 'free',
              x: Math.max(0, Math.round(inter.origX + dx)),
              y: Math.max(0, Math.round(inter.origY + dy)),
            };
          }
          const dir = inter.dir || 'se';
          const minW = inter.isImage ? 32 : 180;
          const minH = inter.isImage ? 32 : 90;
          const isCorner = dir.length === 2;
          const aspect = inter.origH > 0 ? inter.origW / inter.origH : 1;
          let x = inter.origX;
          let y = inter.origY;
          let w = inter.origW;
          let h = inter.origH;
          if (dir.includes('e')) w = Math.max(minW, inter.origW + dx);
          if (dir.includes('s')) h = Math.max(minH, inter.origH + dy);
          if (dir.includes('w')) {
            const nw = Math.max(minW, inter.origW - dx);
            x = Math.max(0, inter.origX + (inter.origW - nw));
            w = nw;
          }
          if (dir.includes('n')) {
            const nh = Math.max(minH, inter.origH - dy);
            y = Math.max(0, inter.origY + (inter.origH - nh));
            h = nh;
          }
          if (inter.isImage && inter.aspectLocked !== false && isCorner) {
            if (Math.abs(dx) >= Math.abs(dy)) {
              const adjH = Math.max(minH, Math.round(w / aspect));
              if (dir.includes('n')) y = Math.max(0, inter.origY + (inter.origH - adjH));
              h = adjH;
            } else {
              const adjW = Math.max(minW, Math.round(h * aspect));
              if (dir.includes('w')) x = Math.max(0, inter.origX + (inter.origW - adjW));
              w = adjW;
            }
          }
          const rw = Math.round(w);
          const rh = Math.round(h);
          nextDims = { id: o.id, w: rw, h: rh };
          return { ...o, x: Math.round(x), y: Math.round(y), width: rw, height: rh };
        }),
      }));
      if (nextDims) setActiveResizeDims(nextDims);
      setSaveState('dirty');
    };
    const onUp = () => {
      if (marqueeDragRef.current) {
        marqueeDragRef.current = null;
        setMarqueeSelectMode(false);
        setMarqueeRect((curr) => {
          if (curr && curr.width >= 20 && curr.height >= 20) {
            setSelectedAreaRect(curr);
            setPlaintextVerifyPin('');
            setPlaintextVerifyPass('');
            setPlaintextExportError(null);
            setExportModalOpen(true);
          }
          return null;
        });
      }
      interactionRef.current = null;
      setActiveResizeDims(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'notes.fullscreen', preferences)) {
        e.preventDefault();
        toggleFullscreenSafe();
        return;
      }
      if (e.key === 'Escape') {
        if (previewImageObj) {
          setPreviewImageObj(null);
          return;
        }
        if (cropTargetObjId) {
          setCropTargetObjId(null);
          return;
        }
        if (authorizedExportNote) {
          setAuthorizedExportNote(null);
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
          linkModalOpen ||
          folderModalOpen ||
          moveToGeneralOpen ||
          Boolean(mathSuggestion) ||
          Boolean(colorPickerTarget) ||
          Boolean(previewAttachment)
        ) {
          return;
        }
        if (isDistractionFree) {
          setIsDistractionFree(false);
          return;
        }
        if (isFullscreenSafe) {
          toggleFullscreenSafe(false);
          return;
        }
        setSelectedObjId(null);
        setBoxSettingsObjId(null);
        setPendingWritingRegion(null);
        return;
      }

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
              if (flowEditorRef.current) flowEditorRef.current.innerHTML = sanitizeHtmlSafe(nextDoc.flowHtml || '');
              hydratedRegionTokensRef.current.clear();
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
              if (flowEditorRef.current) flowEditorRef.current.innerHTML = sanitizeHtmlSafe(prevDoc.flowHtml || '');
              hydratedRegionTokensRef.current.clear();
              setCanUndo(noteUndoStackRef.current.length > 0);
              setCanRedo(noteRedoStackRef.current.length > 0);
              setSaveState('dirty');
            }
          }
        }
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    zoom,
    preferences,
    toggleFullscreenSafe,
    previewImageObj,
    cropTargetObjId,
    authorizedExportNote,
    exportModalOpen,
    outlineOpen,
    findOpen,
    marqueeSelectMode,
    mathModalOpen,
    linkModalOpen,
    folderModalOpen,
    moveToGeneralOpen,
    mathSuggestion,
    colorPickerTarget,
    previewAttachment,
    isDistractionFree,
    isFullscreenSafe,
    draftDoc,
  ]);

  const handleUnlockVaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlockBusy || cooldownSec > 0) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await unlockVault(unlockPin, cfg?.vaultHasPassphrase ? unlockPassphrase : undefined);
      setUnlockPin('');
      setUnlockPassphrase('');
    } catch (err) {
      setUnlockPin('');
      if (err instanceof ApiHttpError && typeof err.payload?.cooldownRemainingSec === 'number') {
        setCooldownSec(err.payload.cooldownRemainingSec);
      }
      setUnlockError(err instanceof Error ? err.message : 'Incorrect vault credentials.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleVaultRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePinPair(recNewPin, recConfirmPin);
    if (!check.valid) {
      setUnlockError(check.error || 'Invalid new PIN.');
      return;
    }
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const res = await api.post<{ vaultToken: string; status: SecurityStatus }>('/api/security/vault/recover', {
        recoveryKey: recKey.trim(),
        newPin: recNewPin,
        confirmNewPin: recConfirmPin,
        newPassphrase: recNewPass.trim() || undefined,
      });
      applySecurityUpdate(res.status, { vaultToken: res.vaultToken });
      setRecKey('');
      setRecNewPin('');
      setRecConfirmPin('');
      setRecNewPass('');
      toast('Safe Notes vault recovered & unlocked', 'success');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Recovery key verification failed.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const createSafeNote = async () => {
    try {
      const folderId =
        vaultFilter !== 'all' && vaultFilter !== 'pinned' && vaultFilter !== 'recent' && vaultFilter !== 'trash'
          ? vaultFilter
          : null;
      const created = await api.post<SafeNoteRecord>('/api/vault/notes', {
        title: 'Untitled Safe Note',
        folderId,
      });
      if (vaultFilter === 'trash') setVaultFilter('all');
      await loadVaultData();
      setActiveSafeId(created.id);
      toast('Created encrypted Safe Note', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create safe note', 'error');
    }
  };

  const createSafeFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.post<SafeNoteFolder>('/api/vault/folders', { name: newFolderName.trim() });
      setNewFolderName('');
      setFolderModalOpen(false);
      await loadVaultData();
      toast('Encrypted folder created', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create folder', 'error');
    }
  };

  const getCurrentFlowAndRegionsDoc = useCallback((): NoteDocumentPayload => {
    const flowHtml = flowEditorRef.current
      ? sanitizeHtmlSafe(flowEditorRef.current.innerHTML)
      : draftDoc.flowHtml;
    const writingRegions = collectCommittedWritingRegions(draftDoc);
    return normalizeNoteDocument({
      ...draftDoc,
      flowHtml,
      writingRegions,
    });
  }, [draftDoc, collectCommittedWritingRegions]);

  const pushNoteUndoSnapshot = useCallback(
    (snapshotDoc?: NoteDocumentPayload) => {
      const snap = normalizeNoteDocument(snapshotDoc || getCurrentFlowAndRegionsDoc());
      noteUndoStackRef.current = [...noteUndoStackRef.current.slice(-59), snap];
      noteRedoStackRef.current = [];
      setCanUndo(true);
      setCanRedo(false);
    },
    [getCurrentFlowAndRegionsDoc]
  );

  const undoNoteEdit = useCallback(() => {
    const list = noteUndoStackRef.current;
    if (list.length === 0) return;
    const prevDoc = list[list.length - 1];
    noteUndoStackRef.current = list.slice(0, -1);
    noteRedoStackRef.current = [...noteRedoStackRef.current.slice(-59), getCurrentFlowAndRegionsDoc()];
    setDraftDoc(prevDoc);
    if (flowEditorRef.current) {
      flowEditorRef.current.innerHTML = sanitizeHtmlSafe(prevDoc.flowHtml || '');
    }
    hydratedRegionTokensRef.current.clear();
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
    }
    hydratedRegionTokensRef.current.clear();
    setCanUndo(noteUndoStackRef.current.length > 0);
    setCanRedo(noteRedoStackRef.current.length > 0);
    setSaveState('dirty');
  }, [getCurrentFlowAndRegionsDoc]);

  const ensureCaretInView = useCallback(() => {
    const container = canvasScrollRef.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && rect.top === 0) return;
    const cRect = container.getBoundingClientRect();
    const pad = 48;
    if (rect.bottom > cRect.bottom - pad) {
      container.scrollTop += rect.bottom - (cRect.bottom - pad);
    } else if (rect.top < cRect.top + pad) {
      container.scrollTop -= cRect.top + pad - rect.top;
    }
  }, []);

  const readImageDimensionsFromFile = (file: File): Promise<{ w: number; h: number }> =>
    new Promise((resolve) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 480;
        const h = img.naturalHeight || 320;
        URL.revokeObjectURL(objUrl);
        resolve({ w, h });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve({ w: 480, h: 320 });
      };
      img.src = objUrl;
    });

  const uploadAndInsertSafeImage = useCallback(
    async (file: File, coords?: { x: number; y: number } | null) => {
      if (!activeNote || vaultLocked) return;
      if (!file.type.startsWith('image/')) {
        toast('Select a valid image file (PNG, JPEG, WebP, GIF).', 'warning');
        return;
      }
      try {
        const { w: natW, h: natH } = await readImageDimensionsFromFile(file);
        const fd = new FormData();
        fd.append('file', file);
        const att = await api.post<SafeNoteAttachment>(`/api/vault/notes/${activeNote.id}/attachments`, fd);
        const contentPath = `/api/vault/attachments/${att.id}/content`;
        const blob = await api.blob(contentPath);
        const blobUrl = URL.createObjectURL(blob);
        safeImageBlobMapRef.current = { ...safeImageBlobMapRef.current, [contentPath]: blobUrl };
        setSafeImageBlobMap({ ...safeImageBlobMapRef.current });

        const maxInitW = 540;
        const scaleDown = natW > maxInitW ? maxInitW / natW : 1;
        const dispW = Math.max(64, Math.round(natW * scaleDown));
        const dispH = Math.max(48, Math.round(natH * scaleDown));

        pushNoteUndoSnapshot();
        const nextLayer = draftDoc.objects.reduce((m, o) => Math.max(m, o.layer), 0) + 1;
        const imgObj: NoteCanvasObject = {
          id: `simg-${crypto.randomUUID()}`,
          kind: 'image',
          placement: coords ? 'free' : 'inline',
          wrapMode: coords ? 'free' : 'inline',
          align: 'left',
          x: coords ? Math.max(24, Math.round(coords.x)) : 48,
          y: coords ? Math.max(24, Math.round(coords.y)) : 80 + draftDoc.objects.length * 24,
          width: dispW,
          height: dispH,
          naturalWidth: natW,
          naturalHeight: natH,
          aspectLocked: true,
          rotation: 0,
          crop: null,
          layer: nextLayer,
          locked: false,
          displayMode: 'expanded',
          title: att.originalName || file.name,
          originalFileName: att.originalName || file.name,
          mimeType: att.mimeType,
          fileSizeBytes: att.sizeBytes,
          imageUrl: contentPath,
          vaultAttachmentId: att.id,
          altText: att.originalName || file.name,
        };
        setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, imgObj] }));
        setSelectedObjId(imgObj.id);
        setSaveState('dirty');
        await loadVaultData();
        toast(`Encrypted image "${file.name}" inserted`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to upload encrypted image', 'error');
      }
    },
    [activeNote, vaultLocked, draftDoc.objects, pushNoteUndoSnapshot, loadVaultData, toast]
  );

  const replaceSafeImage = useCallback(
    async (objId: string, file: File) => {
      if (!activeNote || vaultLocked) return;
      try {
        const { w: natW, h: natH } = await readImageDimensionsFromFile(file);
        const fd = new FormData();
        fd.append('file', file);
        const att = await api.post<SafeNoteAttachment>(`/api/vault/notes/${activeNote.id}/attachments`, fd);
        const contentPath = `/api/vault/attachments/${att.id}/content`;
        const blob = await api.blob(contentPath);
        const blobUrl = URL.createObjectURL(blob);
        safeImageBlobMapRef.current = { ...safeImageBlobMapRef.current, [contentPath]: blobUrl };
        setSafeImageBlobMap({ ...safeImageBlobMapRef.current });

        pushNoteUndoSnapshot();
        setDraftDoc((prev) => ({
          ...prev,
          objects: prev.objects.map((o) => {
            if (o.id !== objId) return o;
            const newH = o.aspectLocked !== false ? Math.max(32, Math.round(o.width * (natH / Math.max(1, natW)))) : o.height;
            return {
              ...o,
              height: newH,
              naturalWidth: natW,
              naturalHeight: natH,
              crop: null,
              title: att.originalName || file.name,
              originalFileName: att.originalName || file.name,
              mimeType: att.mimeType,
              fileSizeBytes: att.sizeBytes,
              imageUrl: contentPath,
              vaultAttachmentId: att.id,
            };
          }),
        }));
        setSaveState('dirty');
        await loadVaultData();
        toast(`Replaced encrypted image with "${file.name}"`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to replace encrypted image', 'error');
      }
    },
    [activeNote, vaultLocked, pushNoteUndoSnapshot, loadVaultData, toast]
  );

  const deleteImageWithConfirm = useCallback(
    async (obj: NoteCanvasObject) => {
      const choice = await confirmDeletion({
        title: 'Remove Encrypted Image from Note?',
        items: [{ name: obj.originalFileName || obj.title || 'Encrypted Image', kind: 'Safe Image Object' }],
        consequences: [
          'Removes this image from the Safe Note layout. You can still Undo immediately after.',
        ],
        reversibleNote: 'Reversible via Note Undo; encrypted attachment remains in Vault Attachments unless removed separately.',
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (choice === 'cancel') return;
      pushNoteUndoSnapshot();
      setDraftDoc((prev) => ({ ...prev, objects: prev.objects.filter((o) => o.id !== obj.id) }));
      if (selectedObjId === obj.id) setSelectedObjId(null);
      setBoxSettingsObjId(null);
      setSaveState('dirty');
    },
    [confirmDeletion, pushNoteUndoSnapshot, selectedObjId]
  );

  const updateObject = (objId: string, patch: Partial<NoteCanvasObject>, markBoxEdited = false) => {
    setDraftDoc((prev) => ({
      ...prev,
      objects: prev.objects.map((o) => (o.id === objId ? { ...o, ...patch } : o)),
    }));
    if (markBoxEdited) {
      setEditedBoxIds((prev) => new Set(prev).add(objId));
    }
    setSaveState('dirty');
  };

  const addTextBox = () => {
    pushNoteUndoSnapshot();
    const newObj: NoteCanvasObject = {
      id: `sbox-${Date.now().toString(36)}`,
      kind: 'textbox',
      placement: 'inline',
      x: 48,
      y: 64 + draftDoc.objects.length * 24,
      width: 360,
      height: 170,
      autoHeight: true,
      layer: draftDoc.objects.length + 1,
      locked: false,
      displayMode: 'expanded',
      title: 'Encrypted Text Box',
      htmlContent: '<p>Confidential box content...</p>',
    };
    setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, newObj] }));
    setSelectedObjId(newObj.id);
    setSaveState('dirty');
  };

  const addSafeNoteLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkTargetId) return;
    const target = safeNotes.find((n) => n.id === linkTargetId);
    if (!target) return;
    const newObj: NoteCanvasObject = {
      id: `slink-${Date.now().toString(36)}`,
      kind: 'note_link',
      placement: 'inline',
      x: 56,
      y: 72,
      width: 340,
      height: 120,
      layer: draftDoc.objects.length + 1,
      locked: false,
      displayMode: 'expanded',
      title: target.title,
      targetNoteId: target.id,
      noteLinkPresentation: linkPresentation,
    };
    setDraftDoc((prev) => ({ ...prev, objects: [...prev.objects, newObj] }));
    setLinkModalOpen(false);
    setLinkTargetId('');
    setSaveState('dirty');
  };

  const promoteBoxToSafeChild = async (obj: NoteCanvasObject) => {
    if (!activeNote) return;
    await saveCurrentSafeNote(true);
    try {
      const res = await api.post<{ alreadyExisted: boolean; childNote: SafeNoteRecord; parentNote: SafeNoteRecord }>(
        `/api/vault/notes/${activeNote.id}/promote-box`,
        { boxId: obj.id }
      );
      await loadVaultData();
      setActiveSafeId(res.childNote.id);
      toast(res.alreadyExisted ? 'Opened linked encrypted child note' : 'Promoted box to encrypted synced child note', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not promote box', 'error');
    }
  };

  const detachSafeChild = async () => {
    if (!activeNote) return;
    try {
      await api.post(`/api/vault/notes/${activeNote.id}/detach-child`, {});
      await loadVaultData();
      toast('Detached encrypted child note as independent copy', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not detach child note', 'error');
    }
  };

  const deleteSafeNote = async (id: string, force = false) => {
    try {
      await api.del(`/api/vault/notes/${id}${force ? '?force=1' : ''}`);
      setDeleteGuardNote(null);
      await loadVaultData();
      toast('Moved safe note to Encrypted Vault Trash', 'info');
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 409) {
        setDeleteGuardNote({ id, message: err.message });
      } else {
        toast(err instanceof Error ? err.message : 'Delete failed', 'error');
      }
    }
  };

  const handleUploadSafeAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeNote) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api.post<SafeNoteAttachment>(`/api/vault/notes/${activeNote.id}/attachments`, fd);
      await loadVaultData();
      toast(`Encrypted attachment "${file.name}" saved`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Encrypted upload failed', 'error');
    }
  };

  const openSafeAttachment = async (att: SafeNoteAttachment) => {
    revokeAttachmentPreview();
    try {
      const blob = await api.blob(`/api/vault/attachments/${att.id}/content`);
      const url = URL.createObjectURL(blob);
      setPreviewAttachment({ att, objectUrl: url });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not decrypt attachment', 'error');
    }
  };

  const handleEncryptedExport = async (singleNoteOnly: boolean) => {
    try {
      const bundle = await api.post<EncryptedSafeExportBundle>('/api/vault/export-encrypted', {
        noteId: singleNoteOnly && activeNote ? activeNote.id : undefined,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      const fname = singleNoteOnly
        ? `safe-note-encrypted-${stamp}.procurator-safe`
        : `procurator-safe-vault-${stamp}.procurator-safe`;
      downloadBlob(JSON.stringify(bundle, null, 2), fname, 'application/json');
      toast('Encrypted Safe Notes bundle exported (zero plaintext)', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Encrypted export failed', 'error');
    }
  };

  const handlePlaintextExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote) return;
    setPlaintextExportError(null);
    try {
      await saveCurrentSafeNote(true);
      const res = await api.post<{ authorized: boolean; note: SafeNoteRecord }>(
        `/api/vault/notes/${activeNote.id}/authorize-plaintext-export`,
        {
          currentPin: plaintextVerifyPin,
          passphrase: cfg?.vaultHasPassphrase ? plaintextVerifyPass : undefined,
        }
      );
      setPlaintextVerifyPin('');
      setPlaintextVerifyPass('');
      setExportModalOpen(false);
      const sc = canvasScrollRef.current;
      if (sc) {
        const scale = Math.max(0.25, zoom / 100);
        setVisibleViewportRect({
          x: Math.max(0, Math.round(sc.scrollLeft / scale)),
          y: Math.max(0, Math.round(sc.scrollTop / scale)),
          width: Math.max(120, Math.round(sc.clientWidth / scale)),
          height: Math.max(120, Math.round(sc.clientHeight / scale)),
        });
      }
      setAuthorizedExportNote(res.note);
    } catch (err) {
      setPlaintextExportError(err instanceof Error ? err.message : 'PIN verification failed.');
    }
  };

  const handleMoveToGeneralSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote) return;
    setMoveVerifyError(null);
    try {
      await saveCurrentSafeNote(true);
      const res = await api.post<{ ordinaryNoteId: string }>(`/api/vault/move-to-general/${activeNote.id}`, {
        currentPin: moveVerifyPin,
        passphrase: cfg?.vaultHasPassphrase ? moveVerifyPass : undefined,
      });
      setMoveVerifyPin('');
      setMoveVerifyPass('');
      setMoveToGeneralOpen(false);
      await loadVaultData();
      toast('Note decrypted and moved to General Notes', 'info');
      onMovedToGeneral(res.ordinaryNoteId);
    } catch (err) {
      setMoveVerifyError(err instanceof Error ? err.message : 'PIN verification failed.');
    }
  };

  const handleSelectImportBundle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedSafeExportBundle;
        if (parsed.format !== 'procurator-safe-export-v1') {
          toast('Selected file is not a valid .procurator-safe encrypted bundle', 'error');
          return;
        }
        setImportBundleModal(parsed);
        setImportSecret('');
        setImportPass('');
        setImportError(null);
      } catch {
        toast('Could not parse encrypted bundle JSON', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleImportBundleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importBundleModal) return;
    setImportError(null);
    try {
      const res = await api.post<{ importedNotes: number }>('/api/vault/import-encrypted', {
        bundle: importBundleModal,
        mode: importMode,
        secret: importSecret,
        passphrase: importPass.trim() || undefined,
      });
      setImportBundleModal(null);
      await loadVaultData();
      toast(`Imported ${res.importedNotes} encrypted note(s) into Safe Notes`, 'success');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import decryption failed.');
    }
  };

  const safeCopySelectionWithAutoClear = async () => {
    const sel = window.getSelection()?.toString() || stripHtmlToPlainText(draftDoc.flowHtml || '');
    if (!sel.trim()) return;
    try {
      await navigator.clipboard.writeText(sel);
      toast('Copied to OS clipboard (excluded from Procurator Clipboard History; auto-clears in 30s if unchanged)', 'info');
      const copiedSnapshot = sel;
      setTimeout(async () => {
        try {
          const currentClip = await navigator.clipboard.readText();
          if (currentClip === copiedSnapshot) {
            await navigator.clipboard.writeText('');
          }
        } catch {
          // Browser may require focus for clipboard read; never erase blindly!
        }
      }, 30_000);
    } catch {
      toast('Could not access OS clipboard', 'error');
    }
  };

  const execFmt = (cmd: string, value?: string) => {
    const target = activeEditorElRef.current || flowEditorRef.current;
    if (!target) return;
    target.focus();
    document.execCommand(cmd, false, value);
    syncActiveEditableRegion(target);
    setSaveState('dirty');
  };

  const filteredSafeNotes = useMemo(() => {
    const source = vaultFilter === 'trash' ? trashNotes : safeNotes;
    const q = searchQuery.trim().toLowerCase();
    return source.filter((n) => {
      if (vaultFilter === 'pinned' && !n.pinned) return false;
      if (
        vaultFilter !== 'all' &&
        vaultFilter !== 'pinned' &&
        vaultFilter !== 'recent' &&
        vaultFilter !== 'trash' &&
        n.folderId !== vaultFilter
      ) {
        return false;
      }
      if (!q) return true;
      const regionText = (n.document.writingRegions || [])
        .map((r) => stripHtmlToPlainText(r.htmlContent || ''))
        .join(' ');
      const boxText = n.document.objects.map((o) => `${o.title} ${stripHtmlToPlainText(o.htmlContent || '')}`).join(' ');
      return `${n.title} ${n.plainTextExcerpt} ${regionText} ${n.tags.join(' ')} ${boxText}`.toLowerCase().includes(q);
    });
  }, [safeNotes, trashNotes, vaultFilter, searchQuery]);

  // ===========================================================================
  // VIEW 1: VAULT NOT YET CONFIGURED
  // ===========================================================================
  if (!cfg?.vaultEnabled) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <div
          className="max-w-md w-full rounded-xl border p-6 space-y-4 text-xs"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div
            className="w-12 h-12 mx-auto rounded-xl flex items-center justify-center border"
            style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', borderColor: 'var(--pr-accent-border)' }}
          >
            <Shield className="w-6 h-6" style={{ color: 'var(--pr-accent)' }} />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Safe Notes Encrypted Vault
            </h2>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Create an AES-256-GCM encrypted section inside General Notes for sensitive documents, equations, and encrypted attachments. Safe Notes stay completely isolated from universal search, clipboard history, previews, and AI integrations.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button onClick={onBackToGeneral} className="pr-btn text-xs">
              Back to General Notes
            </button>
            <button onClick={() => navigate('settings')} className="pr-btn-accent text-xs">
              <KeyRound className="w-3.5 h-3.5" /> Set Up Vault in Settings → Privacy & Security
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // VIEW 2: VAULT LOCKED — DEDICATED UNLOCK SCREEN (ZERO CONFIDENTIAL DATA!)
  // ===========================================================================
  if (vaultLocked) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8">
        <div
          className="w-full max-w-md rounded-xl border p-6 shadow-lg space-y-5 text-xs"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-col items-center text-center space-y-2">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center border"
              style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', borderColor: 'var(--pr-accent-border)' }}
            >
              <Lock className="w-6 h-6" style={{ color: 'var(--pr-accent)' }} />
            </div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Safe Notes Locked
            </h2>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              Verify your {cfg.vaultUsesSeparatePin ? 'Safe Notes PIN' : 'PIN'}
              {cfg.vaultHasPassphrase ? ' and Vault Passphrase' : ''} to decrypt your private vault session.
            </p>
          </div>

          {unlockMode === 'pin' ? (
            <form onSubmit={handleUnlockVaultSubmit} className="space-y-3">
              <div className="relative">
                <input
                  type={revealPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  disabled={unlockBusy || cooldownSec > 0}
                  value={unlockPin}
                  onChange={(e) => {
                    setUnlockPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                    if (unlockError) setUnlockError(null);
                  }}
                  placeholder={cfg.vaultUsesSeparatePin ? 'Safe Notes PIN (6–12 digits)' : 'Enter PIN (6–12 digits)'}
                  className="pr-input w-full pr-10 text-center font-mono text-sm tracking-[0.22em] py-2"
                />
                <button
                  type="button"
                  onClick={() => setRevealPin((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="Toggle PIN visibility"
                >
                  {revealPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {cfg.vaultHasPassphrase && (
                <input
                  type="password"
                  autoComplete="off"
                  disabled={unlockBusy || cooldownSec > 0}
                  value={unlockPassphrase}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                  placeholder="Vault Passphrase"
                  className="pr-input w-full"
                />
              )}

              {unlockError && (
                <div className="p-2 rounded border flex items-start gap-1.5" style={{ borderColor: 'var(--pr-error)', color: 'var(--pr-error)' }}>
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{unlockError}</span>
                </div>
              )}

              {cooldownSec > 0 && (
                <div className="text-center font-mono text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                  Too many failed attempts — wait {cooldownSec}s
                </div>
              )}

              <button
                type="submit"
                disabled={unlockBusy || cooldownSec > 0 || unlockPin.length < 6}
                className="pr-btn-accent w-full justify-center py-2 text-xs font-semibold"
              >
                <ShieldCheck className="w-4 h-4" />
                {unlockBusy ? 'Decrypting Vault...' : 'Unlock Safe Notes'}
              </button>

              <div className="flex items-center justify-between pt-1 text-[11px]">
                <button type="button" onClick={onBackToGeneral} className="hover:underline" style={{ color: 'var(--pr-text-secondary)' }}>
                  ← Return to General Notes
                </button>
                {cfg.vaultRecoveryEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockMode('recovery');
                      setUnlockError(null);
                    }}
                    className="hover:underline flex items-center gap-1"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    <KeyRound className="w-3 h-3" /> Use Vault Recovery Key
                  </button>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={handleVaultRecoverySubmit} className="space-y-2.5">
              <input
                value={recKey}
                onChange={(e) => setRecKey(e.target.value)}
                placeholder="Vault Recovery Key (XXXX-XXXX-...)"
                className="pr-input w-full font-mono text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  value={recNewPin}
                  onChange={(e) => setRecNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="New Vault PIN"
                  className="pr-input font-mono text-xs"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  value={recConfirmPin}
                  onChange={(e) => setRecConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Confirm PIN"
                  className="pr-input font-mono text-xs"
                />
              </div>
              <input
                type="password"
                value={recNewPass}
                onChange={(e) => setRecNewPass(e.target.value)}
                placeholder="Optional New Passphrase"
                className="pr-input w-full text-xs"
              />
              {unlockError && <div style={{ color: 'var(--pr-error)' }}>{unlockError}</div>}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setUnlockMode('pin')} className="pr-btn flex-1 justify-center">
                  Back
                </button>
                <button type="submit" disabled={unlockBusy} className="pr-btn-accent flex-1 justify-center">
                  {unlockBusy ? 'Recovering...' : 'Recover & Unlock'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ===========================================================================
  // VIEW 3: UNLOCKED SAFE NOTES LIBRARY + FULL ENCRYPTED EDITOR
  // ===========================================================================
  const inlineObjects = draftDoc.objects.filter((o) => o.placement === 'inline').sort((a, b) => a.layer - b.layer);
  const wrapObjects = draftDoc.objects.filter((o) => o.placement === 'wrap').sort((a, b) => a.layer - b.layer);
  const freeObjects = draftDoc.objects.filter((o) => o.placement === 'free').sort((a, b) => a.layer - b.layer);
  const parentSafeNote = activeNote?.parentNoteId
    ? safeNotes.find((n) => n.id === activeNote.parentNoteId) || null
    : null;

  const layout = useNoteCanvasLayout(
    canvasRef,
    flowEditorRef,
    draftDoc,
    pendingWritingRegion,
    zoom,
    activeNote ? `${activeNote.id}:${activeNote.revision}` : null
  );

  const safeOutlineHeadings = useMemo(
    () => extractNoteHeadings(getCurrentFlowAndRegionsDoc()),
    [getCurrentFlowAndRegionsDoc]
  );

  useEffect(() => {
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) {
      setFindMatches([]);
      setFindCursor(0);
      return;
    }
    const hits: Array<{ label: string; y: number; objId?: string; el?: HTMLElement }> = [];
    if (flowEditorRef.current) {
      const blocks = Array.from(flowEditorRef.current.querySelectorAll('p, h1, h2, h3, li, pre, div')) as HTMLElement[];
      for (const blk of blocks) {
        const txt = (blk.innerText || blk.textContent || '').trim();
        if (txt && txt.toLowerCase().includes(q) && blk.children.length === 0) {
          hits.push({ label: txt.slice(0, 60), y: blk.offsetTop, el: blk });
        }
      }
    }
    for (const rl of layout.resolvedRegions) {
      const txt = stripHtmlToPlainText(rl.region.htmlContent || '');
      if (txt.toLowerCase().includes(q)) {
        hits.push({ label: txt.slice(0, 60), y: rl.y });
      }
    }
    for (const o of draftDoc.objects) {
      const txt = `${o.title || ''} ${stripHtmlToPlainText(o.htmlContent || '')}`;
      if (txt.toLowerCase().includes(q)) {
        hits.push({ label: o.title || txt.slice(0, 60), y: o.y, objId: o.id });
      }
    }
    setFindMatches(hits);
    setFindCursor(0);
  }, [findOpen, findQuery, draftDoc.objects, layout.resolvedRegions]);

  const jumpToFindMatch = (idx: number) => {
    if (findMatches.length === 0) return;
    const wrapped = ((idx % findMatches.length) + findMatches.length) % findMatches.length;
    setFindCursor(wrapped);
    const hit = findMatches[wrapped];
    if (hit.objId) setSelectedObjId(hit.objId);
    if (canvasScrollRef.current) {
      const top = hit.el ? hit.el.offsetTop : Math.max(0, Math.round(hit.y * (zoom / 100)) - 48);
      canvasScrollRef.current.scrollTo({ top, behavior: 'smooth' });
    }
  };

  const fitCanvasToWidth = () => {
    const container = canvasScrollRef.current;
    if (!container) return;
    const avail = Math.max(320, container.clientWidth - 64);
    const nextZoom = Math.max(NOTES_ZOOM_MIN, Math.min(NOTES_ZOOM_MAX, Math.floor((avail / layout.effectiveCanvasWidth) * 100)));
    setZoom(nextZoom);
  };

  const fitCanvasToNote = () => {
    const container = canvasScrollRef.current;
    if (!container) return;
    const bounds = resolveNoteContentBounds(getCurrentFlowAndRegionsDoc());
    const availW = Math.max(320, container.clientWidth - 64);
    const availH = Math.max(280, container.clientHeight - 64);
    const zx = availW / Math.max(400, bounds.width);
    const zy = availH / Math.max(400, bounds.maxY + 40);
    const nextZoom = Math.max(NOTES_ZOOM_MIN, Math.min(NOTES_ZOOM_MAX, Math.floor(Math.min(zx, zy) * 100)));
    setZoom(nextZoom);
    container.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  const spawnWritingRegionAtLogical = (logicalX: number, logicalY: number) => {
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
    const id = `swreg-${crypto.randomUUID()}`;
    pendingFocusRegionIdRef.current = id;
    setPendingWritingRegion({
      id,
      x: placement.x,
      y: placement.y,
      width: placement.width,
    });
  };

  const insertSanitizedHtmlIntoSafeEditor = useCallback(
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
          // Ignore detached range
        }
      }
      const cleanHtml = sanitizeHtmlSafe(html);
      document.execCommand('insertHTML', false, cleanHtml);
      syncActiveEditableRegion(target);
      layout.measureFlowContentBottom();
      layout.measureAllLayoutBoxes();
      setSaveState('dirty');
      requestAnimationFrame(() => ensureCaretInView());
    },
    [syncActiveEditableRegion, layout, ensureCaretInView]
  );

  const handleSafeEditorKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
      plainPasteNextRef.current = true;
      e.stopPropagation();
      window.setTimeout(() => {
        plainPasteNextRef.current = false;
      }, 400);
    }
  }, []);

  const handlePasteUniversal = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      // Strictly local clipboard processing inside Safe Notes — zero network, logs, analytics, or MCP calls
      const pastedFiles = Array.from(e.clipboardData?.files || []);
      const imgFile = pastedFiles.find((f) => f.type.startsWith('image/'));
      if (imgFile) {
        e.preventDefault();
        void uploadAndInsertSafeImage(imgFile);
        return;
      }
      const htmlData = e.clipboardData.getData('text/html');
      const textData = e.clipboardData.getData('text/plain');
      if (!htmlData && !textData) return;

      const forcePlain = plainPasteNextRef.current;
      plainPasteNextRef.current = false;
      const mode = forcePlain ? 'preserve' : (preferences.mathPasteMode || 'auto');
      const result = processPastedClipboard({ html: htmlData, text: textData }, mode);

      if (mode === 'preserve') {
        e.preventDefault();
        insertSanitizedHtmlIntoSafeEditor(e.currentTarget, result.plainTextHtml);
        return;
      }

      if (result.isMediumConfidence && (result.hasMath || result.hasRichMarkdown)) {
        e.preventDefault();
        const sel = window.getSelection();
        let savedRange: Range | null = null;
        if (sel && sel.rangeCount > 0) {
          const currentRange = sel.getRangeAt(0);
          if (e.currentTarget.contains(currentRange.commonAncestorContainer)) {
            savedRange = currentRange.cloneRange();
          }
        }
        setMathSuggestion({
          formattedHtml: result.html,
          plainTextHtml: result.plainTextHtml,
          rawText: result.rawText,
          targetEl: e.currentTarget,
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
        (result.html && /<(?:p|table|pre|h[1-6]|hr|ul|ol|img|blockquote)\b/i.test(result.html))
      ) {
        e.preventDefault();
        insertSanitizedHtmlIntoSafeEditor(e.currentTarget, result.html);
        if (result.validFormulasCount > 0) {
          const invalidNote =
            result.invalidFormulasCount > 0
              ? ` (${result.invalidFormulasCount} kept as editable source)`
              : '';
          toast(
            `Formatted ${result.validFormulasCount} mathematical expression${result.validFormulasCount === 1 ? '' : 's'} locally${invalidNote}`,
            'info'
          );
        } else if (result.invalidFormulasCount > 0) {
          toast(
            `Kept ${result.invalidFormulasCount} mathematical expression${result.invalidFormulasCount === 1 ? '' : 's'} as editable source locally`,
            'info'
          );
        }
      }
    },
    [preferences.mathPasteMode, insertSanitizedHtmlIntoSafeEditor, toast]
  );

  const applyMathSuggestion = useCallback(
    (choice: 'formatted' | 'plain' | 'cancel') => {
      if (!mathSuggestion) return;
      if (choice === 'formatted') {
        insertSanitizedHtmlIntoSafeEditor(
          mathSuggestion.targetEl,
          mathSuggestion.formattedHtml,
          mathSuggestion.savedRange
        );
      } else if (choice === 'plain') {
        insertSanitizedHtmlIntoSafeEditor(
          mathSuggestion.targetEl,
          mathSuggestion.plainTextHtml,
          mathSuggestion.savedRange
        );
      }
      setMathSuggestion(null);
    },
    [mathSuggestion, insertSanitizedHtmlIntoSafeEditor]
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
      const target = (e.target as HTMLElement).closest('.pr-math-node') as HTMLElement | null;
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

      const invalidTarget = (e.target as HTMLElement).closest('.pr-math-invalid') as HTMLElement | null;
      if (invalidTarget) {
        e.stopPropagation();
        e.preventDefault();
        const raw = (invalidTarget.innerText || invalidTarget.textContent || '').trim();
        if (raw && !isStandaloneMathExpression(raw).isStandalone) {
          // Strictly local reformatting inside Safe Notes — zero network, logs, analytics, or MCP calls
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
            toast('Reformatted pasted explanation locally', 'success');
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

      const anchor = (e.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
      if (anchor) {
        const rawHref = (anchor.getAttribute('href') || '').trim();
        const checked = parseSafeWebUrl(rawHref);
        e.preventDefault();
        e.stopPropagation();
        if (checked.ok) {
          if (e.detail <= 1) {
            void openExternalWebUrl(checked.href).then((res) => {
              if (!res.opened) {
                toast(res.message || 'Unable to open link in browser.', 'error');
              }
            });
          }
        } else {
          toast(checked.message, 'warning');
        }
        return;
      }

      setSelectedObjId(null);
      setBoxSettingsObjId(null);
    },
    [syncActiveEditableRegion, layout, toast]
  );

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

  const handleSafeCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canvasRef.current) return;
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
  };

  const renderSafeCanvasObject = (obj: NoteCanvasObject, wrapRect?: CanvasRectBox) => {
    const selected = selectedObjId === obj.id;
    const isSettingsOpen = boxSettingsObjId === obj.id;
    const isFree = obj.placement === 'free';
    const isWrap = obj.placement === 'wrap';

    const linkedTarget = obj.targetNoteId ? safeNotes.find((n) => n.id === obj.targetNoteId) : null;
    const displayTitle = resolveObjectDisplayTitle(obj, linkedTarget?.title);
    const inlineRect = obj.placement === 'inline' ? layout.inlinePositions[obj.id] : undefined;

    const startSafeDrag = (e: React.MouseEvent) => {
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

    const startSafeResize = (dir: ResizeDir, e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      pushNoteUndoSnapshot();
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
        isImage: obj.kind === 'image',
        aspectLocked: obj.aspectLocked !== false,
      };
    };

    // Dedicated Frameless Encrypted Image Object System
    if (obj.kind === 'image') {
      const vaultSrc = obj.imageUrl ? safeImageBlobMap[obj.imageUrl] || '' : '';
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
            setSelectedObjId(obj.id);
            if (!obj.locked) startSafeDrag(e);
          }}
          className="group select-none"
        >
          {selected && (
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute left-0 ${showToolbarBelow ? 'top-full mt-2' : 'bottom-full mb-2'} z-50 flex flex-wrap items-center gap-1 p-1.5 rounded-lg border shadow-xl text-[11px] min-w-[440px] max-w-[640px]`}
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
                title="Restore original dimensions & clear crop/rotation"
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
                title="Custom rotation angle"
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
                    >
                      {al === 'left' ? <AlignLeft size={10} /> : al === 'center' ? <AlignCenter size={10} /> : <AlignRight size={10} />}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  replaceSafeTargetObjIdRef.current = obj.id;
                  replaceSafeImageInputRef.current?.click();
                }}
                className="pr-btn p-1"
                title="Replace encrypted image"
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
                    id: `simg-${crypto.randomUUID()}`,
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
                onClick={() => setPreviewImageObj(obj)}
                className="pr-btn p-1"
                title="Preview decrypted original in memory"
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
                title={obj.locked ? 'Unlock position' : 'Lock position'}
              >
                {obj.locked ? <Unlock size={11} /> : <Lock size={11} />}
              </button>
              <button
                type="button"
                onClick={() => void deleteImageWithConfirm(obj)}
                className="pr-btn p-1"
                style={{ color: 'var(--pr-error)' }}
                title="Remove image"
              >
                <Trash2 size={11} />
              </button>
            </div>
          )}

          <div
            className="relative w-full h-full overflow-hidden rounded"
            style={{
              outline: selected ? '2px solid var(--pr-notes-handle)' : undefined,
              cursor: obj.locked ? 'default' : 'move',
              transform: obj.rotation ? `rotate(${obj.rotation}deg)` : undefined,
              transformOrigin: 'center center',
            }}
          >
            {vaultSrc ? (
              crop ? (
                <img
                  src={vaultSrc}
                  alt={obj.altText || obj.title || 'Encrypted image'}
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
                <img
                  src={vaultSrc}
                  alt={obj.altText || obj.title || 'Encrypted image'}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  style={{ width: '100%', height: '100%', objectFit: 'fill', display: 'block', pointerEvents: 'none' }}
                />
              )
            ) : (
              <div className="w-full h-full flex items-center justify-center border rounded text-xs opacity-60">
                Decrypting image...
              </div>
            )}
          </div>

          {activeDims && (
            <div
              className="absolute -bottom-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow z-50"
              style={{ backgroundColor: 'var(--pr-modal-bg)', border: '1px solid var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              {activeDims.w} × {activeDims.h} px
            </div>
          )}

          {selected &&
            !obj.locked &&
            HANDLES.map((h) => (
              <div
                key={h.dir}
                onMouseDown={(e) => startSafeResize(h.dir, e)}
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
        <div
          onMouseDown={(e) => {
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
          }}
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
              onChange={(e) => updateObject(obj.id, { title: e.target.value })}
              className="bg-transparent font-medium text-xs outline-none truncate flex-1"
              style={{ color: 'var(--pr-heading)' }}
            />
            {obj.childNoteId && (
              <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0" style={{ backgroundColor: 'var(--pr-button-bg)', color: 'var(--pr-accent)' }}>
                Synced Safe Child
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0" onMouseDown={(e) => e.stopPropagation()}>
            <button
              onClick={() => updateObject(obj.id, { displayMode: obj.displayMode === 'collapsed' ? 'expanded' : 'collapsed' })}
              className="p-0.5 opacity-70 hover:opacity-100"
            >
              {obj.displayMode === 'collapsed' ? <Maximize2 size={11} /> : <Minimize2 size={11} />}
            </button>
            <button onClick={() => setBoxSettingsObjId(isSettingsOpen ? null : obj.id)} className="p-0.5 opacity-70 hover:opacity-100">
              <Settings size={11} />
            </button>
          </div>
        </div>

        {isSettingsOpen && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="p-2 border-b text-[11px] space-y-1.5"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex flex-wrap items-center gap-1">
              {(['inline', 'wrap', 'free'] as NoteObjectPlacement[]).map((pl) => (
                <button
                  key={pl}
                  onClick={() => updateObject(obj.id, { placement: pl, wrapSide: pl === 'wrap' ? (obj.wrapSide || 'left') : undefined })}
                  className="px-1.5 py-0.5 rounded border capitalize"
                  style={{ borderColor: obj.placement === pl ? 'var(--pr-accent)' : 'var(--pr-border)' }}
                >
                  {pl}
                </button>
              ))}
              {obj.placement === 'wrap' && (
                <button
                  onClick={() => updateObject(obj.id, { wrapSide: obj.wrapSide === 'right' ? 'left' : 'right' })}
                  className="px-1.5 py-0.5 rounded border"
                  style={{ borderColor: 'var(--pr-border)' }}
                >
                  Float: {obj.wrapSide || 'left'}
                </button>
              )}
              {(['expanded', 'compact', 'collapsed'] as NoteBoxDisplayMode[]).map((dm) => (
                <button
                  key={dm}
                  onClick={() => updateObject(obj.id, { displayMode: dm })}
                  className="px-1.5 py-0.5 rounded border capitalize"
                  style={{ borderColor: obj.displayMode === dm ? 'var(--pr-accent)' : 'var(--pr-border)' }}
                >
                  {dm}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                onClick={() => setColorPickerTarget({ objId: obj.id, field: 'bgColor', current: obj.bgColor || '#1D222D' })}
                className="pr-btn py-0.5 px-1.5 text-[11px]"
              >
                <Palette size={11} /> Fill
              </button>
              <button
                onClick={() => setColorPickerTarget({ objId: obj.id, field: 'borderColor', current: obj.borderColor || '#353E4F' })}
                className="pr-btn py-0.5 px-1.5 text-[11px]"
              >
                Border
              </button>
              <button onClick={() => updateObject(obj.id, { locked: !obj.locked })} className="pr-btn py-0.5 px-1.5 text-[11px]">
                {obj.locked ? <Unlock size={11} /> : <Lock size={11} />}
              </button>
              <button
                onClick={() => {
                  setDraftDoc((prev) => ({ ...prev, objects: prev.objects.filter((o) => o.id !== obj.id) }));
                  setSelectedObjId(null);
                  setBoxSettingsObjId(null);
                  setSaveState('dirty');
                }}
                className="pr-btn py-0.5 px-1.5 text-[11px]"
                style={{ color: 'var(--pr-error)' }}
              >
                <Trash2 size={11} /> Remove
              </button>
            </div>
            {obj.kind === 'textbox' && (
              <button
                onClick={() => promoteBoxToSafeChild(obj)}
                className="pr-btn-accent py-1 px-2 text-[11px] w-full justify-center"
              >
                <ExternalLink size={11} />
                {obj.childNoteId ? 'Open Synced Safe Child' : 'Promote to Synced Safe Child Note'}
              </button>
            )}
          </div>
        )}

        {obj.displayMode !== 'collapsed' && (
          <div className={`p-3 flex-1 text-xs ${obj.displayMode === 'compact' ? 'overflow-y-auto' : ''}`} style={{ color: 'var(--pr-text-primary)' }}>
            {obj.kind === 'textbox' && (
              <div
                contentEditable={!obj.locked}
                suppressContentEditableWarning
                data-textbox-id={obj.id}
                onFocus={(e) => {
                  activeEditorElRef.current = e.currentTarget;
                }}
                onBlur={(e) => {
                  const clean = sanitizeHtmlSafe(e.currentTarget.innerHTML);
                  if (clean !== (obj.htmlContent || '')) updateObject(obj.id, { htmlContent: clean }, true);
                }}
                onPaste={handlePasteUniversal}
                onKeyDown={handleSafeEditorKeyDown}
                onClick={handleMathNodeClick}
                onDoubleClick={handleMathNodeClick}
                onKeyUp={handleEditorKeyUp}
                dangerouslySetInnerHTML={{ __html: sanitizeHtmlSafe(obj.htmlContent || '') }}
                className="outline-none min-h-[60px] leading-relaxed notes-prose"
              />
            )}
            {obj.kind === 'note_link' && (
              <div className="space-y-1">
                {linkedTarget ? (
                  <>
                    <button
                      onClick={() => setActiveSafeId(linkedTarget.id)}
                      className="font-semibold hover:underline flex items-center gap-1 min-w-0 truncate"
                      style={{ color: 'var(--pr-link)' }}
                    >
                      <Lock size={11} className="shrink-0" />
                      <span className="truncate">
                        {shouldShowSecondaryNoteTitle(displayTitle, linkedTarget.title)
                          ? `Open: ${linkedTarget.title}`
                          : 'Open Linked Safe Note'}
                      </span>
                    </button>
                    {obj.noteLinkPresentation !== 'inline' && linkedTarget.plainTextExcerpt && (
                      <p className="text-[11px] line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                        {linkedTarget.plainTextExcerpt}
                      </p>
                    )}
                  </>
                ) : (
                  <span className="text-[11px]" style={{ color: 'var(--pr-warning)' }}>
                    Linked safe note not found in active vault.
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {selected &&
          !obj.locked &&
          HANDLES.map((h) => (
            <div
              key={h.dir}
              onMouseDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                const origX = isWrap && wrapRect ? wrapRect.left : inlineRect ? inlineRect.left : obj.x;
                const origY = isWrap && wrapRect ? wrapRect.top : inlineRect ? inlineRect.top : obj.y;
                interactionRef.current = {
                  type: 'resize',
                  objId: obj.id,
                  dir: h.dir,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX,
                  origY,
                  origW: obj.width,
                  origH: obj.height,
                };
              }}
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
    <div
      className={
        isFullscreenSafe
          ? 'fixed inset-0 z-[60] flex overflow-hidden'
          : 'flex-1 flex overflow-hidden'
      }
      style={{ backgroundColor: 'var(--pr-app-bg)' }}
    >
      {/* Safe Notes Explorer Column (hidden in distraction-free full screen) */}
      {!(isFullscreenSafe && isDistractionFree) && (
      <div
        className="w-64 shrink-0 border-r flex flex-col"
        style={{ backgroundColor: 'var(--pr-sidebar-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="p-3 border-b space-y-2"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-accent-subtle-bg)' }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
              <ShieldCheck size={14} style={{ color: 'var(--pr-accent)' }} />
              Safe Notes Vault
            </div>
            <button
              onClick={() => {
                void lockVault();
                toast('Safe Notes vault locked', 'info');
              }}
              className="pr-btn py-0.5 px-2 text-[11px]"
              title="Lock Safe Notes Vault"
            >
              <Lock size={11} /> Lock
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={createSafeNote} className="pr-btn-accent text-xs flex-1 justify-center py-1">
              <FilePlus2 size={13} /> New Safe Note
            </button>
            <button onClick={() => setFolderModalOpen(true)} title="New Safe Folder" className="pr-btn p-1.5">
              <FolderPlus size={13} />
            </button>
            <button
              onClick={() => importBundleRef.current?.click()}
              title="Import Encrypted .procurator-safe Bundle"
              className="pr-btn p-1.5"
            >
              <Upload size={13} />
            </button>
            <input
              ref={importBundleRef}
              type="file"
              accept=".procurator-safe,.json"
              className="hidden"
              onChange={handleSelectImportBundle}
            />
          </div>
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search inside Safe Notes..."
            className="pr-input w-full text-xs"
          />
        </div>

        {/* Vault Filters & Encrypted Folders */}
        <div className="p-2 border-b space-y-0.5 text-xs" style={{ borderColor: 'var(--pr-border)' }}>
          {(
            [
              ['all', 'All Safe Notes', safeNotes.length],
              ['pinned', 'Pinned Safe', safeNotes.filter((n) => n.pinned).length],
              ['recent', 'Recently Edited', safeNotes.length],
              ['trash', 'Vault Trash', trashNotes.length],
            ] as Array<[VaultFilter, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              onClick={() => setVaultFilter(id)}
              className="w-full text-left px-2 py-1.5 rounded flex items-center justify-between"
              style={{
                backgroundColor: vaultFilter === id ? 'var(--pr-button-bg)' : 'transparent',
                color: vaultFilter === id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <span>{label}</span>
              <span className="text-[10px] font-mono opacity-70">{count}</span>
            </button>
          ))}

          {safeFolders.map((f) => (
            <div
              key={f.id}
              className="flex items-center justify-between px-2 py-1.5 rounded group"
              style={{
                backgroundColor: vaultFilter === f.id ? 'var(--pr-button-bg)' : 'transparent',
                color: vaultFilter === f.id ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
              }}
            >
              <button onClick={() => setVaultFilter(f.id)} className="flex items-center gap-1.5 truncate flex-1 text-left">
                <Folder size={12} />
                <span className="truncate">{f.name}</span>
              </button>
              <button
                onClick={async () => {
                  await api.del(`/api/vault/folders/${f.id}`);
                  if (vaultFilter === f.id) setVaultFilter('all');
                  await loadVaultData();
                }}
                className="opacity-0 group-hover:opacity-100"
                style={{ color: 'var(--pr-error)' }}
                title="Delete safe folder"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>

        {/* Safe Notes List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredSafeNotes.length === 0 ? (
            <div className="p-4 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              {vaultFilter === 'trash' ? 'Vault Trash is empty.' : 'No encrypted notes yet.'}
            </div>
          ) : (
            filteredSafeNotes.map((n) => {
              const active = n.id === activeSafeId && vaultFilter !== 'trash';
              return (
                <div
                  key={n.id}
                  className="p-2.5 rounded border transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--pr-panel-bg)' : 'transparent',
                    borderColor: active ? 'var(--pr-accent)' : 'transparent',
                  }}
                >
                  <button
                    onClick={() => {
                      if (vaultFilter !== 'trash') setActiveSafeId(n.id);
                    }}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold truncate flex items-center gap-1" style={{ color: 'var(--pr-heading)' }}>
                        <Lock size={10} style={{ color: 'var(--pr-accent)' }} />
                        {n.title}
                      </span>
                      {n.pinned && <Pin size={11} style={{ color: 'var(--pr-accent)' }} />}
                    </div>
                    {n.parentNoteId && (
                      <div className="text-[10px] mt-0.5" style={{ color: 'var(--pr-accent)' }}>
                        ↳ Synced Safe Child
                      </div>
                    )}
                    <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                      {n.plainTextExcerpt || 'Empty encrypted note'}
                    </div>
                  </button>

                  {vaultFilter === 'trash' && (
                    <div className="flex items-center gap-1.5 mt-2 pt-1.5 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                      <button
                        onClick={async () => {
                          await api.post(`/api/vault/notes/${n.id}/restore`, {});
                          await loadVaultData();
                          toast('Restored encrypted note', 'success');
                        }}
                        className="pr-btn text-[10px] py-0.5 px-2"
                      >
                        <RotateCcw size={10} /> Restore
                      </button>
                      <button
                        onClick={() => {
                          setPermDeleteTarget(n);
                          setPermDeletePin('');
                          setPermDeletePass('');
                          setPermDeleteError(null);
                        }}
                        className="pr-btn text-[10px] py-0.5 px-2"
                        style={{ color: 'var(--pr-error)' }}
                      >
                        Delete Permanently
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="p-2 border-t flex items-center gap-1.5" style={{ borderColor: 'var(--pr-border)' }}>
          <button onClick={() => handleEncryptedExport(false)} className="pr-btn text-[11px] flex-1 justify-center">
            <Download size={11} /> Backup Vault (.procurator-safe)
          </button>
        </div>
      </div>
      )}

      {/* Main Safe Note Editor */}
      {!activeNote ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <ShieldCheck size={32} className="mb-3" style={{ color: 'var(--pr-accent)' }} />
          <div className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Safe Notes Vault Unlocked
          </div>
          <p className="text-xs mt-1 mb-4 max-w-md" style={{ color: 'var(--pr-text-secondary)' }}>
            Every new Safe Note is encrypted with AES-256-GCM before hitting disk and never appears in Universal Search, Home previews, Clipboard History, or AI integrations.
          </p>
          <button onClick={createSafeNote} className="pr-btn-accent text-xs">
            <Plus size={14} /> Create Encrypted Safe Note
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          {activeNote.parentNoteId && (
            <div
              className="px-4 py-1.5 border-b flex items-center justify-between text-xs"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="flex items-center gap-2">
                <span style={{ color: 'var(--pr-accent)' }}>Synced Encrypted Child Note</span>
                {parentSafeNote && (
                  <button onClick={() => setActiveSafeId(parentSafeNote.id)} className="underline font-medium" style={{ color: 'var(--pr-heading)' }}>
                    ← Return to &ldquo;{parentSafeNote.title}&rdquo;
                  </button>
                )}
              </div>
              <button onClick={detachSafeChild} className="pr-btn py-0.5 text-[11px]">
                <Unlink size={11} /> Detach as Independent Copy
              </button>
            </div>
          )}

          {/* Editor Header (hidden in distraction-free full screen) */}
          {!(isFullscreenSafe && isDistractionFree) && (
          <div
            className="px-4 py-2 border-b space-y-2"
            style={{ backgroundColor: 'var(--pr-header-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border shrink-0"
                  style={{
                    backgroundColor: 'var(--pr-accent-subtle-bg)',
                    borderColor: 'var(--pr-accent-border)',
                    color: 'var(--pr-accent)',
                  }}
                >
                  <Lock size={10} /> ENCRYPTED
                </span>
                <input
                  value={draftTitle}
                  onChange={(e) => {
                    setDraftTitle(e.target.value);
                    setSaveState('dirty');
                  }}
                  placeholder="Safe note title..."
                  className="font-display text-base font-semibold tracking-tight bg-transparent outline-none flex-1 min-w-0"
                  style={{ color: 'var(--pr-heading)' }}
                />
              </div>

              <div className="flex items-center gap-1.5 text-xs shrink-0 flex-wrap">
                <select
                  value={activeNote.folderId || ''}
                  onChange={async (e) => {
                    await api.put(`/api/vault/notes/${activeNote.id}`, { folderId: e.target.value || null });
                    await loadVaultData();
                  }}
                  className="pr-input text-[11px] py-1"
                >
                  <option value="">No Safe Folder</option>
                  {safeFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <span
                  className="text-[11px] font-mono px-1.5"
                  style={{
                    color:
                      saveState === 'saved'
                        ? 'var(--pr-success)'
                        : saveState === 'saving'
                        ? 'var(--pr-accent)'
                        : 'var(--pr-warning)',
                  }}
                >
                  {saveState === 'saved' ? 'Encrypted & Saved' : saveState === 'saving' ? 'Encrypting...' : 'Unsaved'}
                </span>
                <button onClick={() => saveCurrentSafeNote()} className="pr-btn py-1" title="Encrypt & Save now">
                  <Save size={13} />
                </button>
                <button
                  onClick={async () => {
                    await api.put(`/api/vault/notes/${activeNote.id}`, { pinned: !activeNote.pinned });
                    await loadVaultData();
                  }}
                  className="pr-btn py-1"
                  style={{ color: activeNote.pinned ? 'var(--pr-accent)' : undefined }}
                  title="Pin inside Safe Notes"
                >
                  <Pin size={13} />
                </button>
                <button
                  onClick={() => {
                    setMoveVerifyPin('');
                    setMoveVerifyPass('');
                    setMoveVerifyError(null);
                    setMoveToGeneralOpen(true);
                  }}
                  className="pr-btn py-1 text-[11px]"
                  title="Move back to ordinary General Notes (requires PIN)"
                >
                  <ArrowUpRight size={12} /> Move to General
                </button>
                {isFullscreenSafe && (
                  <button
                    onClick={() => setIsDistractionFree(true)}
                    className="pr-btn py-1 text-[11px]"
                    title="Hide toolbars for distraction-free writing"
                  >
                    <Scan size={12} /> Focus
                  </button>
                )}
                <button
                  onClick={() => toggleFullscreenSafe()}
                  className="pr-btn py-1 text-[11px]"
                  title={isFullscreenSafe ? 'Exit Full Screen (Esc / Ctrl+Alt+F)' : 'Enter Full Screen (Ctrl+Alt+F)'}
                >
                  {isFullscreenSafe ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  <span className="hidden sm:inline">{isFullscreenSafe ? 'Exit Full' : 'Full Screen'}</span>
                </button>
                <button
                  onClick={() => {
                    setPlaintextVerifyPin('');
                    setPlaintextVerifyPass('');
                    setPlaintextExportError(null);
                    setExportModalOpen(true);
                  }}
                  className="pr-btn py-1 text-[11px]"
                >
                  <Download size={12} /> Export
                </button>
                <button
                  onClick={() => deleteSafeNote(activeNote.id)}
                  className="pr-btn py-1"
                  style={{ color: 'var(--pr-error)' }}
                  title="Move to Vault Trash"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            {/* Formatting, Spatial & Encrypted Attachment Toolbar */}
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <button type="button" disabled={!canUndo} onClick={undoNoteEdit} className="pr-btn p-1 disabled:opacity-40" title="Undo edit">
                <Undo2 size={13} />
              </button>
              <button type="button" disabled={!canRedo} onClick={redoNoteEdit} className="pr-btn p-1 disabled:opacity-40" title="Redo edit">
                <Redo2 size={13} />
              </button>
              <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'H1')} className="pr-btn p-1" title="Heading 1"><Heading1 size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'H2')} className="pr-btn p-1" title="Heading 2"><Heading2 size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('bold')} className="pr-btn p-1" title="Bold"><Bold size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('italic')} className="pr-btn p-1" title="Italic"><Italic size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('underline')} className="pr-btn p-1" title="Underline"><Underline size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('insertUnorderedList')} className="pr-btn p-1" title="Bullet list"><List size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('insertOrderedList')} className="pr-btn p-1" title="Numbered list"><ListOrdered size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'PRE')} className="pr-btn p-1" title="Code block"><Code size={13} /></button>
              <button onMouseDown={(e) => e.preventDefault()} onClick={() => execFmt('formatBlock', 'P')} className="pr-btn p-1" title="Paragraph"><AlignLeft size={13} /></button>

              <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />

              <button onClick={() => safeImageInputRef.current?.click()} className="pr-btn py-0.5 px-2 text-[11px]" title="Insert encrypted inline image">
                <ImageIcon size={12} /> + Safe Image
              </button>
              <input
                ref={safeImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadAndInsertSafeImage(file);
                }}
              />
              <input
                ref={replaceSafeImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  const tid = replaceSafeTargetObjIdRef.current;
                  e.target.value = '';
                  replaceSafeTargetObjIdRef.current = null;
                  if (file && tid) void replaceSafeImage(tid, file);
                }}
              />
              <button onClick={addTextBox} className="pr-btn py-0.5 px-2 text-[11px]">
                <Square size={12} /> Text Box
              </button>
              <button onClick={() => setLinkModalOpen(true)} className="pr-btn py-0.5 px-2 text-[11px]">
                <Link2 size={12} /> Link Safe Note
              </button>
              <button onClick={() => attInputRef.current?.click()} className="pr-btn py-0.5 px-2 text-[11px]">
                <Paperclip size={12} /> Encrypt Attachment
              </button>
              <input ref={attInputRef} type="file" className="hidden" onChange={handleUploadSafeAttachment} />

              <button onClick={safeCopySelectionWithAutoClear} className="pr-btn py-0.5 px-2 text-[11px]" title="Copy text without adding to Global Clipboard History (auto-clears after 30s)">
                <Copy size={12} /> Safe Copy
              </button>

              <div className="ml-auto flex items-center gap-1 flex-wrap relative">
                <input
                  value={draftTagsText}
                  onChange={(e) => {
                    setDraftTagsText(e.target.value);
                    setSaveState('dirty');
                  }}
                  placeholder="Encrypted tags..."
                  className="pr-input text-[11px] py-0.5 w-32"
                />
                <button onClick={() => canvasScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} className="pr-btn p-1" title="Jump to Top">
                  <ArrowUpToLine size={12} />
                </button>
                <button
                  onClick={() => canvasScrollRef.current?.scrollTo({ top: canvasScrollRef.current.scrollHeight, behavior: 'smooth' })}
                  className="pr-btn p-1"
                  title="Jump to Bottom"
                >
                  <ArrowDownToLine size={12} />
                </button>
                <button onClick={() => setFindOpen((v) => !v)} className="pr-btn p-1" style={{ color: findOpen ? 'var(--pr-accent)' : undefined }} title="Find in note">
                  <Search size={12} />
                </button>
                <button onClick={() => setOutlineOpen((v) => !v)} className="pr-btn py-0.5 px-1.5 text-[11px]" style={{ color: outlineOpen ? 'var(--pr-accent)' : undefined }}>
                  Outline
                </button>
                <button onClick={fitCanvasToWidth} className="pr-btn py-0.5 px-1.5 text-[11px]">
                  Fit W
                </button>
                <button onClick={fitCanvasToNote} className="pr-btn py-0.5 px-1.5 text-[11px]">
                  Fit Note
                </button>
                <button onClick={() => setMinimapOpen((v) => !v)} className="pr-btn p-1" style={{ color: minimapOpen ? 'var(--pr-accent)' : undefined }} title="Toggle Minimap">
                  <MapIcon size={12} />
                </button>
                <button
                  onClick={() => {
                    setMarqueeSelectMode((v) => !v);
                    setMarqueeRect(null);
                  }}
                  className="pr-btn py-0.5 px-1.5 text-[11px]"
                  style={{ color: marqueeSelectMode ? 'var(--pr-accent)' : undefined }}
                  title="Select rectangular area for PIN-verified export"
                >
                  Select Area
                </button>
                <button onClick={() => setShowGrid((v) => !v)} className="pr-btn p-1" title="Toggle canvas grid">
                  <Grid size={12} />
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
                  className="text-[10px] font-mono w-10 text-center rounded px-1 py-0.5 hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer"
                  style={{ color: zoom === NOTES_ZOOM_DEFAULT ? undefined : 'var(--pr-accent)' }}
                  title="Reset zoom to 100% (Ctrl+0 · Ctrl+Scroll or Pinch to zoom)"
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
                      <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>Safe Note Outline</span>
                      <button onClick={() => setOutlineOpen(false)} className="pr-btn p-0.5"><X size={11} /></button>
                    </div>
                    {safeOutlineHeadings.length === 0 ? (
                      <div className="py-3 text-center opacity-70 text-[11px]">Add H1–H3 headings to see outline</div>
                    ) : (
                      safeOutlineHeadings.map((hd) => (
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
              <div className="flex items-center gap-2 pt-1 text-xs" style={{ borderTop: '1px solid var(--pr-border)' }}>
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
                  placeholder="Find inside decrypted Safe Note..."
                  className="pr-input text-xs py-1 flex-1 max-w-sm"
                />
                <span className="text-[11px] font-mono opacity-80">
                  {findMatches.length > 0 ? `${findCursor + 1} / ${findMatches.length}` : '0 matches'}
                </span>
                <button type="button" onClick={() => jumpToFindMatch(findCursor - 1)} className="pr-btn py-0.5 px-2 text-[11px]">Prev</button>
                <button type="button" onClick={() => jumpToFindMatch(findCursor + 1)} className="pr-btn py-0.5 px-2 text-[11px]">Next</button>
                <button type="button" onClick={() => setFindOpen(false)} className="pr-btn p-1"><X size={12} /></button>
              </div>
            )}
          </div>
          )}

          {/* Encrypted Attachments Strip */}
          {activeNote.attachments.length > 0 && (
            <div
              className="px-4 py-1.5 border-b flex flex-wrap items-center gap-2 text-[11px]"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
            >
              <span className="font-medium flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                <Paperclip size={11} /> Encrypted Attachments:
              </span>
              {activeNote.attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <button
                    onClick={() => openSafeAttachment(att)}
                    className="hover:underline font-medium"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    {att.originalName}
                  </button>
                  <span className="text-[10px] font-mono opacity-60">
                    ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                  </span>
                  <button
                    onClick={async () => {
                      await api.del(`/api/vault/attachments/${att.id}`);
                      await loadVaultData();
                    }}
                    style={{ color: 'var(--pr-error)' }}
                    title="Delete encrypted attachment"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Continuous + Click-Anywhere Spatial Canvas Editor */}
          <div
            ref={canvasScrollRef}
            data-zoom-surface="local"
            className="flex-1 overflow-auto p-6 relative"
            style={{ backgroundColor: 'var(--pr-notes-canvas)' }}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
            }}
            onDrop={async (e) => {
              const dropped = e.dataTransfer?.files;
              if (!dropped || dropped.length === 0) return;
              const imgFile = Array.from(dropped).find((f) => f.type.startsWith('image/'));
              if (imgFile) {
                e.preventDefault();
                const rect = canvasRef.current?.getBoundingClientRect();
                const pt = rect ? clientPointToCanvasLogical(e.clientX, e.clientY, rect, zoom) : null;
                await uploadAndInsertSafeImage(imgFile, pt);
              }
            }}
            onMouseDown={() => {
              setSelectedObjId(null);
              setBoxSettingsObjId(null);
            }}
          >
            {isFullscreenSafe && isDistractionFree && (
              <div className="fixed top-4 right-6 z-40 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsDistractionFree(false)}
                  className="pr-btn text-xs px-2.5 py-1 shadow-lg"
                >
                  Show Toolbars
                </button>
                <button
                  type="button"
                  onClick={() => toggleFullscreenSafe(false)}
                  className="pr-btn text-xs px-2.5 py-1 shadow-lg"
                >
                  <Minimize2 size={12} /> Exit Full Screen
                </button>
              </div>
            )}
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
                onMouseDown={(e) => {
                  if (marqueeSelectMode && e.button === 0 && canvasRef.current) {
                    e.preventDefault();
                    e.stopPropagation();
                    const pt = clientPointToCanvasLogical(
                      e.clientX,
                      e.clientY,
                      canvasRef.current.getBoundingClientRect(),
                      zoom
                    );
                    marqueeDragRef.current = { startX: pt.x, startY: pt.y };
                    setMarqueeRect({ x: pt.x, y: pt.y, width: 4, height: 4 });
                    return;
                  }
                  handleSafeCanvasMouseDown(e);
                }}
                className="rounded-xl border p-8 relative shadow-sm"
                style={{
                  width: `${layout.effectiveCanvasWidth}px`,
                  minHeight: `${layout.effectiveCanvasHeight}px`,
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: 'top left',
                  cursor: 'text',
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  backgroundImage: showGrid
                    ? `radial-gradient(var(--pr-notes-grid-line) 1px, transparent 1px)`
                    : undefined,
                  backgroundSize: showGrid ? '24px 24px' : undefined,
                }}
              >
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
                      layout.measureFlowContentBottom();
                      setSaveState('dirty');
                    }}
                    onPaste={handlePasteUniversal}
                    onKeyDown={handleSafeEditorKeyDown}
                    onClick={handleMathNodeClick}
                    onDoubleClick={handleMathNodeClick}
                    onKeyUp={handleEditorKeyUp}
                    data-placeholder="Click anywhere on the canvas to write confidential notes, paste LaTeX, or add boxes..."
                    className="outline-none min-h-[38px] text-sm leading-relaxed space-y-2 pr-flow-editor notes-prose"
                    style={{ color: 'var(--pr-text-primary)' }}
                  />
                </div>

                {inlineObjects.length > 0 && (
                  <div className="clear-both pt-4 space-y-3 relative" style={{ zIndex: 10 }}>
                    {inlineObjects.map((obj) => renderSafeCanvasObject(obj))}
                  </div>
                )}

                {wrapObjects.map((obj) => renderSafeCanvasObject(obj, layout.wrapPlacements[obj.id]))}
                {freeObjects.map((obj) => renderSafeCanvasObject(obj))}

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
                          if (el) {
                            regionEditorRefs.current.set(region.id, el);
                            const token = `${activeNote.id}:${region.id}`;
                            if (hydratedRegionTokensRef.current.get(region.id) !== token) {
                              hydratedRegionTokensRef.current.set(region.id, token);
                              const safe = sanitizeHtmlSafe(region.htmlContent || '');
                              if (el.innerHTML !== safe) {
                                el.innerHTML = safe;
                              }
                            }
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
                        onMouseDown={(e) => e.stopPropagation()}
                        onFocus={(e) => {
                          activeEditorElRef.current = e.currentTarget;
                          setSelectedObjId(null);
                          setBoxSettingsObjId(null);
                        }}
                        onInput={(e) => {
                          syncActiveEditableRegion(e.currentTarget);
                          layout.measureAllLayoutBoxes();
                        }}
                        onBlur={(e) => {
                          const clean = sanitizeHtmlSafe(e.currentTarget.innerHTML);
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
                        onKeyDown={handleSafeEditorKeyDown}
                        onClick={handleMathNodeClick}
                        onDoubleClick={handleMathNodeClick}
                        onKeyUp={handleEditorKeyUp}
                        className="outline-none text-sm leading-relaxed pr-writing-region notes-prose"
                        style={{ color: 'var(--pr-text-primary)', backgroundColor: 'transparent' }}
                      />
                    </div>
                  );
                })}
                {marqueeRect && (
                  <div
                    className="pointer-events-none absolute border-2 border-dashed rounded"
                    style={{
                      left: `${marqueeRect.x}px`,
                      top: `${marqueeRect.y}px`,
                      width: `${marqueeRect.width}px`,
                      height: `${marqueeRect.height}px`,
                      borderColor: 'var(--pr-accent)',
                      backgroundColor: 'rgba(99, 102, 241, 0.14)',
                      zIndex: 80,
                    }}
                  />
                )}
              </div>
            </div>
            {minimapOpen && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  const relY = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
                  if (canvasScrollRef.current) {
                    canvasScrollRef.current.scrollTo({
                      top: Math.round(relY * canvasScrollRef.current.scrollHeight - canvasScrollRef.current.clientHeight / 2),
                      behavior: 'smooth',
                    });
                  }
                }}
                className="fixed bottom-6 right-8 w-36 h-48 rounded-lg border shadow-xl cursor-pointer overflow-hidden p-1.5 z-30"
                style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border-strong)' }}
                title="Safe Canvas Minimap (click to scroll)"
              >
                <div className="text-[9px] font-semibold uppercase tracking-wider mb-1 opacity-75">Minimap</div>
                <div className="relative w-full h-[160px] rounded border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-app-bg)' }}>
                  {draftDoc.objects.map((o) => {
                    const topPct = Math.min(94, (o.y / Math.max(800, layout.effectiveCanvasHeight)) * 100);
                    const leftPct = Math.min(88, (o.x / Math.max(600, layout.effectiveCanvasWidth)) * 100);
                    const wPct = Math.max(8, Math.min(90 - leftPct, (o.width / Math.max(600, layout.effectiveCanvasWidth)) * 100));
                    return (
                      <div
                        key={o.id}
                        style={{
                          position: 'absolute',
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${wPct}%`,
                          height: '7px',
                          backgroundColor: o.id === selectedObjId ? 'var(--pr-accent)' : 'var(--pr-border-strong)',
                          borderRadius: '2px',
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODALS */}
      {folderModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form onSubmit={createSafeFolder} className="w-full max-w-sm rounded-xl border p-4 space-y-3 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>New Encrypted Safe Folder</h3>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name (encrypted at rest)..."
              className="pr-input w-full"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFolderModalOpen(false)} className="pr-btn">Cancel</button>
              <button type="submit" className="pr-btn-accent">Create Folder</button>
            </div>
          </form>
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
                  {editingMathEl ? 'Edit Mathematical Equation (Encrypted)' : 'Mathematical Equation (Encrypted)'}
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

      {linkModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form onSubmit={addSafeNoteLink} className="w-full max-w-sm rounded-xl border p-4 space-y-3 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Link Another Safe Note</h3>
            <select value={linkTargetId} onChange={(e) => setLinkTargetId(e.target.value)} className="pr-input w-full">
              <option value="">Select target Safe Note...</option>
              {safeNotes
                .filter((n) => n.id !== activeNote?.id)
                .map((n) => (
                  <option key={n.id} value={n.id}>{n.title}</option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLinkModalOpen(false)} className="pr-btn">Cancel</button>
              <button type="submit" className="pr-btn-accent">Insert Link</button>
            </div>
          </form>
        </div>
      )}

      {deleteGuardNote && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="w-full max-w-md rounded-xl border p-4 space-y-3 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-warning)' }}>Linked Synced Safe Child Note</h3>
            <p style={{ color: 'var(--pr-text-secondary)' }}>{deleteGuardNote.message}</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeleteGuardNote(null)} className="pr-btn">Cancel</button>
              <button
                onClick={() => deleteSafeNote(deleteGuardNote.id, true)}
                className="pr-btn"
                style={{ color: 'var(--pr-error)', borderColor: 'var(--pr-error)' }}
              >
                Force Move to Vault Trash
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPORT MODAL: Encrypted Default vs PIN-Verified Plaintext */}
      {exportModalOpen && activeNote && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="w-full max-w-md rounded-xl border p-5 space-y-4 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>Export Safe Note</h3>
              <button onClick={() => setExportModalOpen(false)} className="pr-icon-btn"><X size={14} /></button>
            </div>

            <div className="p-3 rounded-lg border space-y-2" style={{ borderColor: 'var(--pr-accent-border)', backgroundColor: 'var(--pr-accent-subtle-bg)' }}>
              <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Lock size={12} style={{ color: 'var(--pr-accent)' }} /> Recommended: Encrypted Native Export (.procurator-safe)
              </div>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Exports AES-256-GCM ciphertext, encrypted attachments, and wrapped key envelopes. Contains zero plaintext and zero raw keys.
              </p>
              <div className="flex gap-2">
                <button onClick={() => handleEncryptedExport(true)} className="pr-btn-accent text-xs py-1">
                  <Download size={12} /> Export This Note (Encrypted)
                </button>
                <button onClick={() => handleEncryptedExport(false)} className="pr-btn text-xs py-1">
                  Export Full Vault
                </button>
              </div>
            </div>

            <form onSubmit={handlePlaintextExport} className="p-3 rounded-lg border space-y-2.5" style={{ borderColor: 'var(--pr-warning)' }}>
              <div className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-warning)' }}>
                <AlertTriangle size={12} /> High-Fidelity Unencrypted Export (Requires Fresh PIN)
              </div>
              <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                Warning: Exported files (PNG, JPEG, WebP, SVG, PDF, Offline HTML, Markdown, or Text) are stored unencrypted and leave vault protection. Fresh PIN verification unlocks the export studio.
              </p>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={plaintextVerifyPin}
                onChange={(e) => setPlaintextVerifyPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                placeholder="Verify Vault PIN"
                className="pr-input w-full font-mono"
              />
              {cfg.vaultHasPassphrase && (
                <input
                  type="password"
                  autoComplete="off"
                  value={plaintextVerifyPass}
                  onChange={(e) => setPlaintextVerifyPass(e.target.value)}
                  placeholder="Verify Vault Passphrase"
                  className="pr-input w-full"
                />
              )}
              {plaintextExportError && <div style={{ color: 'var(--pr-error)' }}>{plaintextExportError}</div>}
              <button type="submit" disabled={plaintextVerifyPin.length < 6} className="pr-btn w-full justify-center" style={{ color: 'var(--pr-warning)', borderColor: 'var(--pr-warning)' }}>
                Verify PIN & Open Export Studio
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MOVE SAFE NOTE -> GENERAL NOTES MODAL (Fresh PIN + Explicit Confirmation) */}
      {moveToGeneralOpen && activeNote && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form onSubmit={handleMoveToGeneralSubmit} className="w-full max-w-md rounded-xl border p-5 space-y-3 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-warning)' }}>
              <AlertTriangle size={14} /> Move &ldquo;{activeNote.title}&rdquo; to General Notes?
            </h3>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              This will decrypt the note and move it into ordinary General Notes where it is no longer encrypted at rest and becomes searchable in Universal Search. Verify your current PIN to continue.
            </p>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={moveVerifyPin}
              onChange={(e) => setMoveVerifyPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
              placeholder="Verify Vault PIN"
              className="pr-input w-full font-mono"
            />
            {cfg.vaultHasPassphrase && (
              <input
                type="password"
                autoComplete="off"
                value={moveVerifyPass}
                onChange={(e) => setMoveVerifyPass(e.target.value)}
                placeholder="Verify Vault Passphrase"
                className="pr-input w-full"
              />
            )}
            {moveVerifyError && <div style={{ color: 'var(--pr-error)' }}>{moveVerifyError}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMoveToGeneralOpen(false)} className="pr-btn">Cancel</button>
              <button type="submit" disabled={moveVerifyPin.length < 6} className="pr-btn" style={{ color: 'var(--pr-warning)', borderColor: 'var(--pr-warning)' }}>
                Verify & Decrypt to General Notes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* IMPORT ENCRYPTED BUNDLE MODAL */}
      {importBundleModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <form onSubmit={handleImportBundleSubmit} className="w-full max-w-md rounded-xl border p-5 space-y-3 text-xs" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Import Encrypted Bundle ({importBundleModal.noteCount} note(s))
            </h3>
            <div className="flex gap-2">
              <button type="button" onClick={() => setImportMode('pin')} className="pr-btn flex-1 justify-center" style={{ borderColor: importMode === 'pin' ? 'var(--pr-accent)' : undefined }}>
                Unlock with Source PIN
              </button>
              <button type="button" onClick={() => setImportMode('recovery')} className="pr-btn flex-1 justify-center" style={{ borderColor: importMode === 'recovery' ? 'var(--pr-accent)' : undefined }}>
                Unlock with Recovery Key
              </button>
            </div>
            <input
              type={importMode === 'pin' ? 'password' : 'text'}
              value={importSecret}
              onChange={(e) => setImportSecret(e.target.value)}
              placeholder={importMode === 'pin' ? 'Source Vault PIN' : 'Source Vault Recovery Key (XXXX-XXXX-...)'}
              className="pr-input w-full font-mono"
            />
            {importMode === 'pin' && (
              <input
                type="password"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
                placeholder="Optional Source Passphrase (if used)"
                className="pr-input w-full"
              />
            )}
            {importError && <div style={{ color: 'var(--pr-error)' }}>{importError}</div>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setImportBundleModal(null)} className="pr-btn">Cancel</button>
              <button type="submit" className="pr-btn-accent">Decrypt & Re-Encrypt into Vault</button>
            </div>
          </form>
        </div>
      )}

      {/* PROTECTED IN-MEMORY ATTACHMENT VIEWER (revokes Object URL on close/lock!) */}
      {previewAttachment && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-6" style={{ backgroundColor: 'var(--pr-overlay-bg)' }}>
          <div className="w-full max-w-3xl max-h-[85vh] rounded-xl border flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}>
            <div className="px-4 py-2.5 border-b flex items-center justify-between text-xs" style={{ borderColor: 'var(--pr-border)' }}>
              <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Lock size={12} style={{ color: 'var(--pr-accent)' }} />
                {previewAttachment.att.originalName} (Decrypted in memory only)
              </span>
              <button onClick={revokeAttachmentPreview} className="pr-icon-btn"><X size={14} /></button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center">
              {previewAttachment.att.mimeType.startsWith('image/') ? (
                <img src={previewAttachment.objectUrl} alt={previewAttachment.att.originalName} className="max-w-full max-h-[70vh] rounded" />
              ) : previewAttachment.att.mimeType === 'application/pdf' ? (
                <iframe src={previewAttachment.objectUrl} title={previewAttachment.att.originalName} className="w-full h-[70vh] rounded border-0" />
              ) : (
                <div className="text-center space-y-3 text-xs">
                  <FileText size={32} className="mx-auto opacity-60" />
                  <p style={{ color: 'var(--pr-text-secondary)' }}>
                    Inline protected preview is supported for images and PDFs. You can inspect this file type securely after explicit download.
                  </p>
                  <a
                    href={previewAttachment.objectUrl}
                    download={previewAttachment.att.originalName}
                    className="pr-btn-accent inline-flex items-center gap-1.5"
                  >
                    <Download size={12} /> Save Unencrypted Copy
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {permDeleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!permDeletePin.trim()) {
                setPermDeleteError('Enter your Safe Notes PIN to confirm permanent deletion.');
                return;
              }
              setPermDeleteBusy(true);
              setPermDeleteError(null);
              try {
                await api.del(`/api/vault/notes/${permDeleteTarget.id}/permanent`, {
                  currentPin: permDeletePin.trim(),
                  passphrase: permDeletePass.trim() || undefined,
                });
                setPermDeleteTarget(null);
                setPermDeletePin('');
                setPermDeletePass('');
                await loadVaultData();
                toast('Permanently deleted Safe Note from encrypted vault', 'warning');
              } catch (err) {
                setPermDeleteError(err instanceof Error ? err.message : 'Verification failed');
              } finally {
                setPermDeleteBusy(false);
              }
            }}
            className="w-full max-w-md rounded-xl border p-5 space-y-3 shadow-xl"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h4 className="font-display font-semibold text-sm flex items-center gap-2" style={{ color: 'var(--pr-error)' }}>
              <AlertTriangle size={16} /> Permanently Delete Safe Note
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              Permanently destroy <strong>&ldquo;{permDeleteTarget.title}&rdquo;</strong> and its encrypted attachments? This cannot be undone and requires fresh Safe Notes PIN verification.
            </p>
            <div className="space-y-2">
              <input
                type="password"
                inputMode="numeric"
                value={permDeletePin}
                onChange={(e) => setPermDeletePin(e.target.value)}
                placeholder="Enter Safe Notes PIN"
                className="pr-input w-full text-xs"
                autoFocus
              />
              {cfg?.vaultHasPassphrase && (
                <input
                  type="password"
                  value={permDeletePass}
                  onChange={(e) => setPermDeletePass(e.target.value)}
                  placeholder="Enter Vault Passphrase"
                  className="pr-input w-full text-xs"
                />
              )}
              {permDeleteError && (
                <div className="text-xs" style={{ color: 'var(--pr-error)' }}>
                  {permDeleteError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={permDeleteBusy}
                onClick={() => setPermDeleteTarget(null)}
                className="pr-btn text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={permDeleteBusy}
                className="px-3.5 py-1.5 rounded-md text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--pr-error)' }}
              >
                {permDeleteBusy ? 'Deleting...' : 'Verify & Delete Forever'}
              </button>
            </div>
          </form>
        </div>
      )}

      {colorPickerTarget && (
        <HexColorPickerModal
          open
          title={colorPickerTarget.field === 'bgColor' ? 'Encrypted Box Fill' : 'Encrypted Box Border'}
          currentColor={colorPickerTarget.current || '#1D222D'}
          onCancel={() => setColorPickerTarget(null)}
          onReset={() => {
            updateObject(colorPickerTarget.objId, { [colorPickerTarget.field]: undefined });
            setColorPickerTarget(null);
          }}
          onApply={(hex: string) => {
            updateObject(colorPickerTarget.objId, { [colorPickerTarget.field]: hex });
            setColorPickerTarget(null);
          }}
        />
      )}

      {/* Isolated Local Paste Formatting Preview Modal for Safe Notes */}
      {mathSuggestion && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="safe-notes-paste-preview-title"
          data-testid="safe-notes-paste-preview-modal"
        >
          <div
            className="pr-panel w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border-strong)' }}
          >
            <div className="px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="min-w-0">
                <h2 id="safe-notes-paste-preview-title" className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Preview Local Safe Paste
                </h2>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                  Processed strictly offline inside Safe Notes.{' '}
                  {mathSuggestion.count > 0
                    ? `Detected ${mathSuggestion.count} equation${mathSuggestion.count === 1 ? '' : 's'}.`
                    : 'Detected structured Markdown formatting.'}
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
                  dangerouslySetInnerHTML={{ __html: sanitizeHtmlSafe(mathSuggestion.formattedHtml) }}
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
                Processed locally inside Safe Vault. Ctrl+Shift+V pastes plain text.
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
      {/* PIN-Verified High-Fidelity Export Dialog for Safe Notes */}
      {authorizedExportNote && (
        <NoteExportDialog
          open
          isSafeVault
          safeImageBlobMap={safeImageBlobMap}
          noteId={authorizedExportNote.id}
          noteTitle={authorizedExportNote.title}
          doc={normalizeNoteDocument(authorizedExportNote.document)}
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
            const target = safeNotes.find((n) => n.id === targetId);
            return target ? { title: target.title, excerpt: target.plainTextExcerpt } : undefined;
          }}
          onClose={() => setAuthorizedExportNote(null)}
          onExported={(msg) => {
            setAuthorizedExportNote(null);
            toast(`${msg} (unencrypted copy outside Safe Vault)`, 'warning');
          }}
        />
      )}

      {/* Non-Destructive Image Crop Modal inside Safe Notes */}
      {(() => {
        const cropTarget = cropTargetObjId ? draftDoc.objects.find((o) => o.id === cropTargetObjId) : null;
        if (!cropTarget || !cropTarget.imageUrl) return null;
        const blobUrl = safeImageBlobMap[cropTarget.imageUrl];
        if (!blobUrl) return null;
        return (
          <NoteImageCropModal
            open
            imageUrl={blobUrl}
            initialCrop={cropTarget.crop || null}
            naturalWidth={cropTarget.naturalWidth}
            naturalHeight={cropTarget.naturalHeight}
            onApply={(crop) => {
              pushNoteUndoSnapshot();
              updateObject(cropTarget.id, { crop: crop || undefined });
              setCropTargetObjId(null);
              toast(crop ? 'Applied non-destructive crop inside Safe Note' : 'Reset crop to full encrypted image', 'success');
            }}
            onClose={() => setCropTargetObjId(null)}
          />
        );
      })()}

      {/* Decrypted In-Memory Original Safe Image Preview Modal */}
      {previewImageObj && previewImageObj.imageUrl && safeImageBlobMap[previewImageObj.imageUrl] && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-6 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewImageObj(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="pr-modal-panel max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b flex items-center justify-between gap-3 text-xs" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex items-center gap-2 min-w-0">
                <Lock size={12} style={{ color: 'var(--pr-accent)' }} />
                <span className="font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                  {previewImageObj.originalFileName || previewImageObj.title || 'Encrypted Image'} (Decrypted in memory only)
                </span>
                {previewImageObj.naturalWidth && previewImageObj.naturalHeight && (
                  <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {previewImageObj.naturalWidth} × {previewImageObj.naturalHeight} px
                  </span>
                )}
              </div>
              <button type="button" onClick={() => setPreviewImageObj(null)} className="pr-btn p-1">
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center" style={{ backgroundColor: 'var(--pr-app-bg)' }}>
              <img
                src={safeImageBlobMap[previewImageObj.imageUrl]}
                alt={previewImageObj.originalFileName || 'Encrypted original image preview'}
                className="max-w-full max-h-[76vh] object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
