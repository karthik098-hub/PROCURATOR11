import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bold,
  Check,
  ClipboardPaste,
  Code,
  Copy,
  ExternalLink,
  FileUp,
  Heading1,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Sigma,
  Trash2,
  Underline,
  Undo2,
  Unlink,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  classifyClipboardPaste,
  resolvePasteSlotsInHtml,
  type PasteImageSlot,
  type RichHtmlParseResult,
} from '../../../shared/chatgptPasteEngine';
import {
  extractInternalNoteClipboardRef,
  suggestComponentNoteTitle,
  type InternalNoteClipboardRef,
} from '../../../shared/componentNoteIntegration';
import { escapeHtml, sanitizeHtmlSafe } from '../../../shared/domainLogic';
import { renderLatexToHtml, validateLatex } from '../../../shared/intelligentPaste';
import { hasMeaningfulHtmlContent, normalizeNoteDocument } from '../../../shared/noteLayout';
import type { NoteCanvasObject, NoteDocumentPayload, NoteRecord } from '../../../shared/types';
import { buildSafeWebLinkHtml, parseSafeWebUrl } from '../../../shared/webLinks';
import { parseYouTubeInput, resolveYouTubeOpenUrl } from '../../../shared/youtube';
import {
  INLINE_NOTE_ZOOM_DEFAULT,
  INLINE_NOTE_ZOOM_MAX,
  INLINE_NOTE_ZOOM_MIN,
  INLINE_NOTE_ZOOM_STEP,
} from '../../../shared/zoomEngine';
import { api, apiRequest } from '../../api';
import { useLocalSurfaceZoom } from '../../hooks/useLocalSurfaceZoom';
import { useProcurator } from '../../context/ProcuratorContext';
import { openExternalWebUrl } from '../../services/externalLinks';
import {
  hydrateProtectedImagesInContainer,
  importRemoteNoteImageByUrl,
  readDehydratedCleanHtml,
  snapshotClipboardDataSync,
  uploadNotePasteImages,
  uploadSingleNoteImageFile,
} from '../../services/noteClipboard';
import { YouTubeEmbedPlayer } from '../YouTubeEmbedPlayer';

export interface ComponentInlineNoteEditorProps {
  componentId: string;
  componentName: string;
  activeNoteId: string | null;
  onNoteCreated: (note: NoteRecord) => void;
  onNoteUpdated: (note: NoteRecord) => void;
  onLinkExistingNote: (noteId: string) => Promise<void>;
  onUnlinkNote?: (noteId: string) => Promise<void>;
  onDeleteNote?: (noteId: string, title: string) => Promise<void>;
  onOpenInNotes?: (noteId: string, noteTitle: string) => void;
  onStartNewDraft: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  autoFocusTrigger?: number;
}

type EditorSaveState = 'idle' | 'draft' | 'dirty' | 'saving' | 'saved' | 'error';

const EMPTY_DOC: NoteDocumentPayload = normalizeNoteDocument({
  flowHtml: '',
  objects: [],
  writingRegions: [],
});

export const ComponentInlineNoteEditor: React.FC<ComponentInlineNoteEditorProps> = ({
  componentId,
  componentName,
  activeNoteId,
  onNoteCreated,
  onNoteUpdated,
  onLinkExistingNote,
  onUnlinkNote,
  onDeleteNote,
  onOpenInNotes,
  onStartNewDraft,
  onDirtyChange,
  autoFocusTrigger = 0,
}) => {
  const { preferences, toast, bumpDataRevision } = useProcurator();

  const [loadedNote, setLoadedNote] = useState<NoteRecord | null>(null);
  const [loadingNote, setLoadingNote] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [doc, setDoc] = useState<NoteDocumentPayload>(EMPTY_DOC);
  const [saveState, setSaveState] = useState<EditorSaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [editorZoom, setEditorZoom] = useState<number>(INLINE_NOTE_ZOOM_DEFAULT);

  // Undo / Redo stack on flowHtml
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);

  // Paste & clipboard UX states
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [pasteWarning, setPasteWarning] = useState<string | null>(null);
  const [pasteProgress, setPasteProgress] = useState<{
    completed: number;
    total: number;
    controller: AbortController;
  } | null>(null);
  const [internalRefOffer, setInternalRefOffer] = useState<InternalNoteClipboardRef | null>(null);

  // Inline popovers for link, YouTube, LaTeX
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkLabelInput, setLinkLabelInput] = useState('');

  const [youtubeDialogOpen, setYoutubeDialogOpen] = useState(false);
  const [youtubeInput, setYoutubeInput] = useState('');

  const [latexDialogOpen, setLatexDialogOpen] = useState(false);
  const [latexInput, setLatexInput] = useState('');

  const editorScrollRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const failedSlotsRef = useRef<Map<string, PasteImageSlot>>(new Map());
  const pendingReplaceSlotRef = useRef<string | null>(null);
  const plainPasteNextRef = useRef(false);
  const activeNoteRef = useRef<NoteRecord | null>(null);
  const componentIdRef = useRef(componentId);
  const docRef = useRef<NoteDocumentPayload>(doc);
  const titleRef = useRef(title);
  const creatingNotePromiseRef = useRef<Promise<NoteRecord | null> | null>(null);

  activeNoteRef.current = loadedNote;
  componentIdRef.current = componentId;
  docRef.current = doc;
  titleRef.current = title;

  const isDirty = saveState === 'dirty' || saveState === 'draft' || saveState === 'error';
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useLocalSurfaceZoom({
    containerRef: editorScrollRef,
    zoom: editorZoom,
    setZoom: setEditorZoom,
    min: INLINE_NOTE_ZOOM_MIN,
    max: INLINE_NOTE_ZOOM_MAX,
    defaultZoom: INLINE_NOTE_ZOOM_DEFAULT,
    step: INLINE_NOTE_ZOOM_STEP,
    mountKey: `${componentId}:${activeNoteId || 'draft'}:${loadingNote ? '1' : '0'}`,
    anchorScroll: false,
    enableKeyboard: true,
  });

  // Load canonical note whenever activeNoteId changes
  const fetchCanonicalNote = useCallback(async (noteId: string) => {
    setLoadingNote(true);
    setLoadError(null);
    setSaveError(null);
    setPasteHint(null);
    setPasteWarning(null);
    setInternalRefOffer(null);
    try {
      const fetched = await api.get<NoteRecord>(`/api/notes/${encodeURIComponent(noteId)}`);
      if (componentIdRef.current !== componentId) return;
      const normalized = normalizeNoteDocument(fetched.document);
      setLoadedNote(fetched);
      setTitle(fetched.title || 'Untitled Note');
      setTitleManuallyEdited(true);
      setDoc(normalized);
      setUndoStack([]);
      setRedoStack([]);
      setSaveState('saved');
      requestAnimationFrame(() => {
        if (editorRef.current) {
          editorRef.current.innerHTML = sanitizeHtmlSafe(normalized.flowHtml || '');
          void hydrateProtectedImagesInContainer(editorRef.current);
        }
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load note.');
    } finally {
      setLoadingNote(false);
    }
  }, [componentId]);

  useEffect(() => {
    pasteProgress?.controller.abort();
    setPasteProgress(null);
    failedSlotsRef.current.clear();

    if (!activeNoteId) {
      setLoadedNote(null);
      setLoadError(null);
      setTitle('');
      setTitleManuallyEdited(false);
      setDoc(EMPTY_DOC);
      setUndoStack([]);
      setRedoStack([]);
      setSaveState('idle');
      setSaveError(null);
      setPasteHint(null);
      setPasteWarning(null);
      setInternalRefOffer(null);
      if (editorRef.current) {
        editorRef.current.innerHTML = '';
      }
      return;
    }

    // If we just created/saved this exact note locally, avoid clobbering active DOM cursor
    if (activeNoteRef.current && activeNoteRef.current.id === activeNoteId) {
      return;
    }
    void fetchCanonicalNote(activeNoteId);
  }, [activeNoteId, componentId, fetchCanonicalNote]);

  // Focus editor when requested (e.g. clicking + New Note)
  useEffect(() => {
    if (autoFocusTrigger > 0) {
      requestAnimationFrame(() => {
        editorRef.current?.focus();
      });
    }
  }, [autoFocusTrigger]);

  const captureCurrentRange = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (el.contains(r.commonAncestorContainer)) {
        savedRangeRef.current = r.cloneRange();
      }
    }
  }, []);

  const pushUndoSnapshot = useCallback((htmlBefore?: string) => {
    const snap = htmlBefore !== undefined ? htmlBefore : readDehydratedCleanHtml(editorRef.current);
    setUndoStack((prev) => {
      if (prev.length > 0 && prev[prev.length - 1] === snap) return prev;
      return [...prev.slice(-39), snap];
    });
    setRedoStack([]);
  }, []);

  const syncDomToDraft = useCallback(
    (suggestedTitleSource?: { html?: string; text?: string }) => {
      const el = editorRef.current;
      if (!el) return '';
      const cleanHtml = readDehydratedCleanHtml(el);
      const nextDoc: NoteDocumentPayload = {
        ...docRef.current,
        flowHtml: cleanHtml,
      };
      setDoc(nextDoc);
      docRef.current = nextDoc;

      const meaningful = hasMeaningfulHtmlContent(cleanHtml) || (nextDoc.objects?.length || 0) > 0;
      if (!activeNoteRef.current) {
        if (meaningful) {
          if (!titleManuallyEdited && !titleRef.current.trim()) {
            const suggested = suggestComponentNoteTitle(
              componentName,
              suggestedTitleSource?.html || cleanHtml,
              suggestedTitleSource?.text || el.innerText || ''
            );
            setTitle(suggested);
            titleRef.current = suggested;
          }
          setSaveState('draft');
        } else {
          setSaveState('idle');
        }
      } else {
        setSaveState('dirty');
      }
      setSaveError(null);
      return cleanHtml;
    },
    [componentName, titleManuallyEdited]
  );

  /**
   * Ensures a canonical note exists in SQLite linked to this component (atomically via POST /api/inventory/:id/notes/create)
   * when uploading images or saving a new draft. Never creates blank notes for empty drafts.
   */
  const ensureCanonicalNoteForUpload = useCallback(
    async (suggestedTitle?: string): Promise<NoteRecord | null> => {
      if (activeNoteRef.current) return activeNoteRef.current;
      if (creatingNotePromiseRef.current) return creatingNotePromiseRef.current;

      const resolvedTitle =
        titleRef.current.trim() || suggestedTitle?.trim() || `${componentName} Notes`;

      const promise = (async () => {
        try {
          const currentHtml = readDehydratedCleanHtml(editorRef.current);
          const initialDoc: NoteDocumentPayload = {
            ...docRef.current,
            flowHtml: currentHtml,
          };
          const res = await api.post<{ note: NoteRecord; linkId: string }>(
            `/api/inventory/${encodeURIComponent(componentId)}/notes/create`,
            {
              title: resolvedTitle,
              document: initialDoc,
            }
          );
          activeNoteRef.current = res.note;
          setLoadedNote(res.note);
          setTitle(res.note.title);
          titleRef.current = res.note.title;
          setSaveState('dirty');
          bumpDataRevision();
          onNoteCreated(res.note);
          return res.note;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not create linked note.';
          setSaveError(msg);
          setSaveState('error');
          toast(msg, 'error');
          return null;
        } finally {
          creatingNotePromiseRef.current = null;
        }
      })();

      creatingNotePromiseRef.current = promise;
      return promise;
    },
    [bumpDataRevision, componentId, componentName, onNoteCreated, toast]
  );

  const saveNoteNow = useCallback(async (): Promise<NoteRecord | null> => {
    const el = editorRef.current;
    const cleanHtml = el ? readDehydratedCleanHtml(el) : docRef.current.flowHtml || '';
    const nextDoc: NoteDocumentPayload = {
      ...docRef.current,
      flowHtml: cleanHtml,
    };
    const hasContent =
      hasMeaningfulHtmlContent(cleanHtml) ||
      (nextDoc.objects && nextDoc.objects.length > 0) ||
      (nextDoc.writingRegions && nextDoc.writingRegions.length > 0);

    // Never persist empty unbound drafts
    if (!activeNoteRef.current && !hasContent && !titleRef.current.trim()) {
      setSaveState('idle');
      return null;
    }

    const finalTitle =
      titleRef.current.trim() ||
      suggestComponentNoteTitle(componentName, cleanHtml, el?.innerText || '');

    setSaveState('saving');
    setSaveError(null);

    try {
      if (!activeNoteRef.current) {
        const res = await api.post<{ note: NoteRecord; linkId: string }>(
          `/api/inventory/${encodeURIComponent(componentId)}/notes/create`,
          {
            title: finalTitle,
            document: nextDoc,
          }
        );
        activeNoteRef.current = res.note;
        setLoadedNote(res.note);
        setTitle(res.note.title);
        titleRef.current = res.note.title;
        setDoc(normalizeNoteDocument(res.note.document));
        setSaveState('saved');
        bumpDataRevision();
        onNoteCreated(res.note);
        return res.note;
      }

      const existing = activeNoteRef.current;
      const updated = await api.put<NoteRecord>(`/api/notes/${encodeURIComponent(existing.id)}`, {
        title: finalTitle,
        folderId: existing.folderId,
        pinned: existing.pinned,
        document: nextDoc,
        expectedRevision: existing.revision,
      });
      activeNoteRef.current = updated;
      setLoadedNote(updated);
      setTitle(updated.title);
      titleRef.current = updated.title;
      setDoc(normalizeNoteDocument(updated.document));
      setSaveState('saved');
      bumpDataRevision();
      onNoteUpdated(updated);
      return updated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save note. Your draft is preserved.';
      setSaveError(msg);
      setSaveState('error');
      toast(msg, 'error');
      return null;
    }
  }, [bumpDataRevision, componentId, componentName, onNoteCreated, onNoteUpdated, toast]);

  // Debounced autosave (respects ongoing multi-image paste import and never saves empty unbound drafts)
  useEffect(() => {
    if (pasteProgress) return;
    if (saveState !== 'dirty' && saveState !== 'draft') return;
    const timer = window.setTimeout(() => {
      void saveNoteNow();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [saveState, pasteProgress, saveNoteNow, title, doc]);

  const insertHtmlAtCursor = useCallback(
    (html: string, explicitRange?: Range | null, titleHint?: { html?: string; text?: string }) => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();

      const sel = window.getSelection();
      const targetRange = explicitRange || savedRangeRef.current;
      if (sel && targetRange) {
        try {
          if (el.contains(targetRange.commonAncestorContainer)) {
            sel.removeAllRanges();
            sel.addRange(targetRange);
          }
        } catch {
          // Keep current focus caret if savedRange was detached
        }
      } else if (sel && sel.rangeCount === 0) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }

      const clean = sanitizeHtmlSafe(html);
      document.execCommand('insertHTML', false, clean);
      void hydrateProtectedImagesInContainer(el);
      syncDomToDraft(titleHint || { html: clean });
      captureCurrentRange();
    },
    [captureCurrentRange, syncDomToDraft]
  );

  // Attach non-image files cleanly via Procurator's real managed file upload endpoint
  const attachNonImageFiles = useCallback(
    async (files: File[], targetRange: Range | null) => {
      if (files.length === 0) return;
      const chunks: string[] = [];
      let uploadedCount = 0;
      for (const f of files) {
        try {
          const fd = new FormData();
          fd.append('file', f);
          fd.append('ownerType', 'inventory_item');
          fd.append('ownerId', componentId);
          fd.append('category', 'Images & Files');
          const res = await apiRequest<{ id: string; displayName: string; sizeBytes: number }>(
            '/api/files',
            { method: 'POST', body: fd }
          );
          if (res?.id) {
            uploadedCount += 1;
            const label = escapeHtml(res.displayName || f.name || 'Attachment');
            chunks.push(
              `<p>Attached file: <strong>${label}</strong> <span style="opacity:0.75">(saved to component Images &amp; Files)</span></p>`
            );
          }
        } catch (err) {
          toast(
            err instanceof Error ? err.message : `Could not attach "${f.name}"`,
            'warning'
          );
        }
      }
      if (chunks.length > 0) {
        pushUndoSnapshot();
        insertHtmlAtCursor(chunks.join(''), targetRange);
        bumpDataRevision();
        toast(
          `Attached ${uploadedCount} file${uploadedCount === 1 ? '' : 's'} to ${componentName}`,
          'success'
        );
      }
    },
    [bumpDataRevision, componentId, componentName, insertHtmlAtCursor, pushUndoSnapshot, toast]
  );

  // Commit rich HTML paste (ChatGPT, Edge, PDFs, tables, math, mixed images)
  const commitRichHtmlPaste = useCallback(
    async (
      parsed: RichHtmlParseResult,
      targetRange: Range | null,
      unmatchedFiles: File[]
    ) => {
      const preHtml = readDehydratedCleanHtml(editorRef.current);
      const readyCount = parsed.slots.filter((s) => s.status === 'ready').length;

      let targetNoteId = activeNoteRef.current?.id || null;
      if (readyCount > 0 && !targetNoteId) {
        const suggested = suggestComponentNoteTitle(
          componentName,
          parsed.htmlWithSlots,
          parsed.rawText
        );
        const created = await ensureCanonicalNoteForUpload(suggested);
        if (!created) return;
        targetNoteId = created.id;
      }

      const controller = new AbortController();
      if (readyCount > 0) {
        setPasteProgress({ completed: 0, total: readyCount, controller });
      }

      try {
        let finalHtml = parsed.htmlWithSlots;
        let importedCount = 0;
        let failedCount = 0;

        if (parsed.slots.length > 0 && targetNoteId) {
          const uploadRes = await uploadNotePasteImages({
            noteId: targetNoteId,
            slots: parsed.slots,
            concurrency: 3,
            signal: controller.signal,
            onProgress: (completed, total) => {
              setPasteProgress((curr) =>
                curr && curr.controller === controller ? { ...curr, completed, total } : curr
              );
            },
          });
          setPasteProgress((curr) => (curr && curr.controller === controller ? null : curr));
          if (uploadRes.cancelled) return;

          for (const fs of uploadRes.failedSlots) {
            failedSlotsRef.current.set(fs.slotId, fs);
          }
          importedCount = uploadRes.importedCount;
          failedCount = uploadRes.failedSlots.length;
          finalHtml = resolvePasteSlotsInHtml(
            parsed.htmlWithSlots,
            parsed.pasteId,
            uploadRes.resolutions
          );
        } else if (parsed.slots.length > 0) {
          // Only unrecoverable/remote image slots (no ready binary bytes) — resolve to safe placeholders without creating a note prematurely
          const placeholderResolutions: Record<
            string,
            {
              kind: 'placeholder';
              slotId: string;
              alt: string;
              reasonCode: string;
              message: string;
              retryable: boolean;
              remoteUrl?: string;
            }
          > = {};
          for (const s of parsed.slots) {
            failedSlotsRef.current.set(s.slotId, s);
            placeholderResolutions[s.slotId] = {
              kind: 'placeholder',
              slotId: s.slotId,
              alt: s.alt,
              reasonCode: s.errorCode || 'REMOTE_IMAGE',
              message: s.errorMessage || 'External image was not downloaded automatically.',
              retryable: false,
              remoteUrl: s.remoteUrl,
            };
          }
          failedCount = parsed.slots.length;
          finalHtml = resolvePasteSlotsInHtml(
            parsed.htmlWithSlots,
            parsed.pasteId,
            placeholderResolutions
          );
        }

        pushUndoSnapshot(preHtml);
        insertHtmlAtCursor(finalHtml, targetRange, {
          html: finalHtml,
          text: parsed.rawText,
        });

        if (parsed.truncatedHtml) {
          setPasteWarning(
            'Large clipboard payload was trimmed to safe limits while preserving readable content.'
          );
        } else if (failedCount > 0) {
          setPasteWarning(
            `${failedCount} external or inaccessible image${failedCount === 1 ? '' : 's'} kept as safe placeholder${failedCount === 1 ? '' : 's'} — click Import or Attach on any placeholder.`
          );
        }

        if (importedCount > 0 || parsed.validFormulasCount > 0) {
          const parts: string[] = [];
          if (importedCount > 0) parts.push(`Imported ${importedCount} image${importedCount === 1 ? '' : 's'}`);
          if (parsed.validFormulasCount > 0)
            parts.push(`${parsed.validFormulasCount} formula${parsed.validFormulasCount === 1 ? '' : 's'}`);
          toast(parts.join(' · '), failedCount > 0 ? 'warning' : 'success');
        }

        if (unmatchedFiles.length > 0) {
          const nonImgFiles = unmatchedFiles.filter((f) => !f.type.startsWith('image/'));
          if (nonImgFiles.length > 0) {
            await attachNonImageFiles(nonImgFiles, null);
          }
        }
      } catch (err) {
        setPasteProgress((curr) => (curr && curr.controller === controller ? null : curr));
        toast(err instanceof Error ? err.message : 'Failed to process pasted content.', 'error');
      }
    },
    [
      attachNonImageFiles,
      componentName,
      ensureCanonicalNoteForUpload,
      insertHtmlAtCursor,
      pushUndoSnapshot,
      toast,
    ]
  );

  const commitImageFilesPaste = useCallback(
    async (
      imageFiles: File[],
      targetRange: Range | null,
      fileBytePromises?: Map<File, Promise<Uint8Array>>
    ) => {
      if (imageFiles.length === 0) return;
      const preHtml = readDehydratedCleanHtml(editorRef.current);

      const note = await ensureCanonicalNoteForUpload(`${componentName} Diagram`);
      if (!note) return;

      const controller = new AbortController();
      setPasteProgress({ completed: 0, total: imageFiles.length, controller });

      try {
        const htmlChunks: string[] = [];
        let imported = 0;
        let failed = 0;
        const pasteId = `cimg_${Date.now().toString(36)}`;

        for (let i = 0; i < imageFiles.length; i++) {
          if (controller.signal.aborted) break;
          const f = imageFiles[i];
          try {
            const uploaded = await uploadSingleNoteImageFile(
              note.id,
              f,
              controller.signal,
              fileBytePromises?.get(f)
            );
            const w = uploaded.naturalWidth || 320;
            const h = uploaded.naturalHeight || 220;
            const safeAlt = (f.name || uploaded.displayName || `Image ${i + 1}`)
              .replace(/["<>&]/g, ' ')
              .trim();
            htmlChunks.push(
              `<p><img src="/api/files/${uploaded.id}/content" data-pr-file-id="${uploaded.id}" data-pr-natural-w="${w}" data-pr-natural-h="${h}" alt="${safeAlt}" class="pr-note-inline-img" /></p>`
            );
            imported += 1;
          } catch (err) {
            failed += 1;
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
                    message: err instanceof Error ? err.message : 'Image upload failed.',
                    retryable: false,
                  },
                }
              )
            );
          }
          setPasteProgress((curr) =>
            curr && curr.controller === controller ? { ...curr, completed: i + 1 } : curr
          );
        }

        setPasteProgress((curr) => (curr && curr.controller === controller ? null : curr));
        if (controller.signal.aborted) return;

        if (htmlChunks.length > 0) {
          pushUndoSnapshot(preHtml);
          insertHtmlAtCursor(htmlChunks.join(''), targetRange);
        }
        toast(
          `Saved ${imported} pasted image${imported === 1 ? '' : 's'} offline${failed > 0 ? ` (${failed} failed)` : ''}`,
          failed > 0 ? 'warning' : 'success'
        );
      } catch (err) {
        setPasteProgress((curr) => (curr && curr.controller === controller ? null : curr));
        toast(err instanceof Error ? err.message : 'Failed to save pasted image.', 'error');
      }
    },
    [componentName, ensureCanonicalNoteForUpload, insertHtmlAtCursor, pushUndoSnapshot, toast]
  );

  // Unified clipboard payload processor shared by onPaste and explicit Paste button
  const processClipboardPayload = useCallback(
    async (payload: {
      types: string[];
      html: string;
      text: string;
      files: File[];
      fileBytePromises?: Map<File, Promise<Uint8Array>>;
      targetRange: Range | null;
      forcePlain?: boolean;
    }) => {
      setPasteHint(null);
      setPasteWarning(null);
      setInternalRefOffer(null);

      // 1. Detect validated internal Procurator note reference -> offer Link Original instead of duplicating
      const internalRef = extractInternalNoteClipboardRef(payload.html, payload.text);
      if (internalRef && internalRef.noteId !== activeNoteRef.current?.id) {
        setInternalRefOffer(internalRef);
      }

      // 2. Separate non-image files (e.g. copied PDF / datasheet / .ino) from image files
      const nonImageFiles = payload.files.filter(
        (f) => f.type && !f.type.startsWith('image/') && f.type !== 'application/octet-stream'
      );
      const candidateImageFiles = payload.files.filter(
        (f) => !f.type || f.type.startsWith('image/') || f.type === 'application/octet-stream'
      );

      const mode = payload.forcePlain ? 'preserve' : preferences.mathPasteMode || 'auto';
      const classification = classifyClipboardPaste(
        {
          types: payload.types,
          html: payload.html,
          text: payload.text,
          files: candidateImageFiles,
        },
        mode
      );

      if (classification.kind === 'empty') {
        if (nonImageFiles.length > 0) {
          await attachNonImageFiles(nonImageFiles, payload.targetRange);
          return;
        }
        setPasteWarning('Clipboard does not contain supported text, images, or files.');
        return;
      }

      if (classification.kind === 'plain_text') {
        pushUndoSnapshot();
        insertHtmlAtCursor(classification.plainTextHtml, payload.targetRange, {
          text: payload.text,
        });
        if (nonImageFiles.length > 0) {
          await attachNonImageFiles(nonImageFiles, null);
        }
        return;
      }

      if (classification.kind === 'single_image_file') {
        await commitImageFilesPaste(
          [classification.file],
          payload.targetRange,
          payload.fileBytePromises
        );
        return;
      }

      if (classification.kind === 'multi_image_files') {
        await commitImageFilesPaste(
          classification.files,
          payload.targetRange,
          payload.fileBytePromises
        );
        return;
      }

      if (classification.kind === 'rich_html') {
        await commitRichHtmlPaste(
          classification.parsed,
          payload.targetRange,
          [...classification.unmatchedFiles, ...nonImageFiles]
        );
      }
    },
    [
      attachNonImageFiles,
      commitImageFilesPaste,
      commitRichHtmlPaste,
      insertHtmlAtCursor,
      preferences.mathPasteMode,
      pushUndoSnapshot,
    ]
  );

  // Scoped native onPaste handler — ONLY fires inside this editable note surface
  const handleNativePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (e.defaultPrevented) return;
      const snapshot = snapshotClipboardDataSync(e.clipboardData);
      const sel = window.getSelection();
      let range: Range | null = null;
      if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        range = sel.getRangeAt(0).cloneRange();
      }
      const forcePlain = plainPasteNextRef.current;
      plainPasteNextRef.current = false;

      e.preventDefault();
      e.stopPropagation();

      void processClipboardPayload({
        types: snapshot.types,
        html: snapshot.html,
        text: snapshot.text,
        files: snapshot.files,
        fileBytePromises: snapshot.fileBytePromises,
        targetRange: range,
        forcePlain,
      });
    },
    [processClipboardPayload]
  );

  // Visible Paste button (explicit user click -> tries Async Clipboard API with clean fallback instruction)
  const handleExplicitPasteClick = useCallback(async () => {
    setPasteHint(null);
    setPasteWarning(null);
    const targetRange = savedRangeRef.current;

    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      editorRef.current?.focus();
      setPasteHint(
        'Direct clipboard read is unavailable in this browser context. Click inside the editor and press Ctrl+V (or long-press Paste on mobile).'
      );
      return;
    }

    try {
      let html = '';
      let text = '';
      const types: string[] = [];
      const files: File[] = [];

      if (typeof navigator.clipboard.read === 'function') {
        const clipItems = await navigator.clipboard.read();
        for (const item of clipItems) {
          for (const type of item.types) {
            if (!types.includes(type)) types.push(type);
            if (type === 'text/html' && !html) {
              const blob = await item.getType(type);
              html = await blob.text();
            } else if (type === 'text/plain' && !text) {
              const blob = await item.getType(type);
              text = await blob.text();
            } else if (type.startsWith('image/')) {
              const blob = await item.getType(type);
              const ext = type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
              files.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type }));
            }
          }
        }
      } else if (typeof navigator.clipboard.readText === 'function') {
        text = await navigator.clipboard.readText();
        if (text) types.push('text/plain');
      } else {
        editorRef.current?.focus();
        setPasteHint(
          'Press Ctrl+V (or long-press Paste on touch devices) inside the editor area below, or use Attach Image / Attach File.'
        );
        return;
      }

      if (!html && !text && files.length === 0) {
        setPasteWarning('Clipboard appears empty or contains an unsupported format.');
        return;
      }

      await processClipboardPayload({
        types,
        html,
        text,
        files,
        targetRange,
      });
    } catch {
      editorRef.current?.focus();
      setPasteHint(
        'Clipboard access was blocked by the browser or OS permission. Focus the editor below and press Ctrl+V (or long-press Paste on mobile), or attach an image/file.'
      );
    }
  }, [processClipboardPayload]);

  // Handle clicks inside editable area (links, remote image import placeholders, attach-replacement buttons)
  const handleEditorClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // 1. Placeholder button actions (Import Remote Image / Attach Image File / Dismiss)
      const phBtn = target.closest('[data-pr-ph-action]') as HTMLElement | null;
      if (phBtn) {
        e.preventDefault();
        e.stopPropagation();
        const action = phBtn.getAttribute('data-pr-ph-action');
        const placeholderEl = phBtn.closest('.pr-paste-img-placeholder') as HTMLElement | null;
        const slotId = placeholderEl?.getAttribute('data-pr-paste-slot') || '';
        const remoteUrl = placeholderEl?.getAttribute('data-pr-remote-url') || '';

        if (action === 'dismiss' && placeholderEl) {
          pushUndoSnapshot();
          placeholderEl.remove();
          syncDomToDraft();
          return;
        }

        if (action === 'import-url' && remoteUrl && placeholderEl) {
          const note = await ensureCanonicalNoteForUpload();
          if (!note) return;
          try {
            phBtn.textContent = 'Importing…';
            const uploaded = await importRemoteNoteImageByUrl(note.id, remoteUrl);
            const img = document.createElement('img');
            img.src = `/api/files/${uploaded.id}/content`;
            img.setAttribute('data-pr-file-id', uploaded.id);
            img.setAttribute('data-pr-natural-w', String(uploaded.naturalWidth || 320));
            img.setAttribute('data-pr-natural-h', String(uploaded.naturalHeight || 220));
            img.alt = uploaded.displayName || 'Imported image';
            img.className = 'pr-note-inline-img';
            pushUndoSnapshot();
            placeholderEl.replaceWith(img);
            if (editorRef.current) {
              void hydrateProtectedImagesInContainer(editorRef.current);
            }
            syncDomToDraft();
            toast('Remote image saved offline to this note', 'success');
          } catch (err) {
            phBtn.textContent = 'Import locally';
            toast(
              err instanceof Error ? err.message : 'Remote image could not be imported; use Attach Image instead.',
              'warning'
            );
          }
          return;
        }

        if (action === 'attach' || action === 'retry') {
          pendingReplaceSlotRef.current = slotId;
          imageInputRef.current?.click();
          return;
        }
      }

      // 2. Single-click safe external link navigation (no auto-launch on paste/save)
      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      if (anchor) {
        const rawHref = (anchor.getAttribute('href') || '').trim();
        const parsed = parseSafeWebUrl(rawHref);
        if (parsed.ok) {
          e.preventDefault();
          e.stopPropagation();
          await openExternalWebUrl(parsed.href);
        }
      }
    },
    [ensureCanonicalNoteForUpload, pushUndoSnapshot, syncDomToDraft, toast]
  );

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        plainPasteNextRef.current = true;
        window.setTimeout(() => {
          plainPasteNextRef.current = false;
        }, 400);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveNoteNow();
        return;
      }

      // Enter key when caret is inside a safe web link opens it
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const sel = window.getSelection();
        const node = sel?.anchorNode;
        const anchor =
          node instanceof HTMLElement
            ? (node.closest('a[href]') as HTMLAnchorElement | null)
            : (node?.parentElement?.closest('a[href]') as HTMLAnchorElement | null);
        if (anchor) {
          const parsed = parseSafeWebUrl((anchor.getAttribute('href') || '').trim());
          if (parsed.ok) {
            e.preventDefault();
            void openExternalWebUrl(parsed.href);
          }
        }
      }
    },
    [saveNoteNow]
  );

  const execFmt = (cmd: string, val?: string) => {
    editorRef.current?.focus();
    pushUndoSnapshot();
    document.execCommand(cmd, false, val);
    syncDomToDraft();
  };

  const handleUndo = () => {
    if (undoStack.length === 0 || !editorRef.current) return;
    const current = readDehydratedCleanHtml(editorRef.current);
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-39), current]);
    editorRef.current.innerHTML = sanitizeHtmlSafe(prev);
    void hydrateProtectedImagesInContainer(editorRef.current);
    syncDomToDraft();
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !editorRef.current) return;
    const current = readDehydratedCleanHtml(editorRef.current);
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-39), current]);
    editorRef.current.innerHTML = sanitizeHtmlSafe(next);
    void hydrateProtectedImagesInContainer(editorRef.current);
    syncDomToDraft();
  };

  const handleInsertCodeBlock = () => {
    pushUndoSnapshot();
    insertHtmlAtCursor('<pre><code>// code snippet\n</code></pre><p><br></p>');
  };

  const handleInsertLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSafeWebUrl(linkUrlInput);
    if (!parsed.ok) {
      toast('Enter a valid http:// or https:// URL.', 'warning');
      return;
    }
    const html = buildSafeWebLinkHtml(parsed.href, linkLabelInput.trim() || parsed.href);
    pushUndoSnapshot();
    insertHtmlAtCursor(`${html}&nbsp;`);
    setLinkUrlInput('');
    setLinkLabelInput('');
    setLinkDialogOpen(false);
  };

  const handleInsertYoutubeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseYouTubeInput(youtubeInput);
    if (!parsed) {
      toast('Enter a valid YouTube URL or embed link.', 'warning');
      return;
    }
    const nextLayer = (docRef.current.objects || []).reduce((m, o) => Math.max(m, o.layer || 0), 0) + 1;
    const newObj: NoteCanvasObject = {
      id: `yt-${crypto.randomUUID()}`,
      kind: 'embed',
      placement: 'inline',
      x: 24,
      y: 24,
      width: 440,
      height: 270,
      layer: nextLayer,
      locked: false,
      displayMode: 'expanded',
      title: `YouTube Video (${parsed.videoId})`,
      url: parsed.watchUrl,
      originalUrl: parsed.originalUrl,
      embedKind: 'youtube',
      embedPresentation: 'embed',
    };
    const nextDoc: NoteDocumentPayload = {
      ...docRef.current,
      objects: [...(docRef.current.objects || []), newObj],
    };
    setDoc(nextDoc);
    docRef.current = nextDoc;
    if (!activeNoteRef.current && !titleRef.current.trim()) {
      const suggested = `${componentName} Notes`;
      setTitle(suggested);
      titleRef.current = suggested;
      setSaveState('draft');
    } else {
      setSaveState('dirty');
    }
    setYoutubeInput('');
    setYoutubeDialogOpen(false);
    toast('YouTube embed added with clickable fallback link', 'success');
  };

  const handleInsertLatexSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = latexInput.trim();
    if (!trimmed) return;
    const valid = validateLatex(trimmed, false);
    const html = valid.valid
      ? renderLatexToHtml(trimmed, false)
      : `<code class="pr-math-invalid">${escapeHtml(trimmed)}</code>`;
    pushUndoSnapshot();
    insertHtmlAtCursor(`${html}&nbsp;`);
    setLatexInput('');
    setLatexDialogOpen(false);
  };

  const handleManualImageSelected = async (file: File | null) => {
    if (!file) return;
    const replaceSlotId = pendingReplaceSlotRef.current;
    pendingReplaceSlotRef.current = null;

    if (replaceSlotId && editorRef.current) {
      const placeholderEl = editorRef.current.querySelector(
        `.pr-paste-img-placeholder[data-pr-paste-slot="${CSS.escape(replaceSlotId)}"]`
      );
      if (placeholderEl) {
        const note = await ensureCanonicalNoteForUpload();
        if (!note) return;
        try {
          const uploaded = await uploadSingleNoteImageFile(note.id, file);
          const img = document.createElement('img');
          img.src = `/api/files/${uploaded.id}/content`;
          img.setAttribute('data-pr-file-id', uploaded.id);
          img.setAttribute('data-pr-natural-w', String(uploaded.naturalWidth || 320));
          img.setAttribute('data-pr-natural-h', String(uploaded.naturalHeight || 220));
          img.alt = file.name || 'Image';
          img.className = 'pr-note-inline-img';
          pushUndoSnapshot();
          placeholderEl.replaceWith(img);
          void hydrateProtectedImagesInContainer(editorRef.current);
          syncDomToDraft();
          toast('Image attached and saved offline', 'success');
        } catch (err) {
          toast(err instanceof Error ? err.message : 'Failed to attach image', 'error');
        }
        return;
      }
    }

    await commitImageFilesPaste([file], savedRangeRef.current);
  };

  const handleCopyContentOut = async () => {
    const el = editorRef.current;
    if (!el) return;
    const plain = el.innerText.trim();
    const cleanHtml = readDehydratedCleanHtml(el);
    if (!plain && !cleanHtml) {
      toast('Nothing to copy yet.', 'info');
      return;
    }
    try {
      const wrappedHtml = loadedNote
        ? `<div data-pr-source-note-id="${escapeHtml(loadedNote.id)}" data-pr-source-note-title="${escapeHtml(loadedNote.title)}">${cleanHtml}</div>`
        : cleanHtml;
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([wrappedHtml], { type: 'text/html' }),
            'text/plain': new Blob([plain || title], { type: 'text/plain' }),
          }),
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plain || title);
      }
      toast('Copied note content to clipboard', 'success');
    } catch {
      toast('Could not write to clipboard; select text and press Ctrl+C.', 'warning');
    }
  };

  const youtubeEmbeds = useMemo(
    () =>
      (doc.objects || []).filter(
        (o) => o.kind === 'embed' && o.embedKind === 'youtube' && Boolean(o.url || o.originalUrl)
      ),
    [doc.objects]
  );

  const removeEmbedObject = (objId: string) => {
    const nextDoc: NoteDocumentPayload = {
      ...docRef.current,
      objects: (docRef.current.objects || []).filter((o) => o.id !== objId),
    };
    setDoc(nextDoc);
    docRef.current = nextDoc;
    setSaveState('dirty');
  };

  const saveStatusText = useMemo(() => {
    switch (saveState) {
      case 'saving':
        return 'Saving…';
      case 'saved':
        return 'Saved';
      case 'dirty':
        return 'Unsaved changes';
      case 'draft':
        return 'Draft (unsaved)';
      case 'error':
        return 'Save failed';
      default:
        return loadedNote ? 'Saved' : 'Ready to paste or type';
    }
  }, [saveState, loadedNote]);

  if (loadingNote) {
    return (
      <div
        className="rounded-lg border p-4 text-xs"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-bg)',
          color: 'var(--pr-text-secondary)',
        }}
      >
        Loading canonical note…
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        className="rounded-lg border p-4 flex items-center justify-between gap-3 text-xs"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-bg)',
        }}
      >
        <div className="flex items-center gap-2" style={{ color: 'var(--pr-error)' }}>
          <AlertTriangle size={14} />
          <span>{loadError}</span>
        </div>
        {activeNoteId && (
          <button
            type="button"
            onClick={() => void fetchCanonicalNote(activeNoteId)}
            className="pr-btn text-xs"
          >
            <RefreshCw size={12} /> Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="rounded-lg border flex flex-col overflow-hidden"
      style={{
        borderColor: 'var(--pr-border)',
        backgroundColor: 'var(--pr-panel-bg)',
      }}
      data-testid="component-inline-note-editor"
    >
      {/* Hidden pickers for manual image/file attach */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] || null;
          e.target.value = '';
          void handleManualImageSelected(f);
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const fl = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (fl.length > 0) void attachNonImageFiles(fl, savedRangeRef.current);
        }}
      />

      {/* Top Header: Title + Status + Canonical Actions */}
      <div
        className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-alt-bg)',
        }}
      >
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              titleRef.current = e.target.value;
              setTitleManuallyEdited(true);
              if (loadedNote) setSaveState('dirty');
              else if (e.target.value.trim() || hasMeaningfulHtmlContent(doc.flowHtml)) setSaveState('draft');
            }}
            placeholder={loadedNote ? 'Note title' : `${componentName} Notes (auto-titled on paste)`}
            aria-label="Note title"
            className="flex-1 bg-transparent text-sm font-semibold outline-none min-w-0"
            style={{ color: 'var(--pr-heading)' }}
          />
          <span
            className="text-[11px] shrink-0 whitespace-nowrap"
            style={{
              color:
                saveState === 'error'
                  ? 'var(--pr-error)'
                  : saveState === 'saved'
                  ? 'var(--pr-success)'
                  : 'var(--pr-text-secondary)',
            }}
          >
            {saveStatusText}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => void handleExplicitPasteClick()}
            className="pr-btn text-xs py-1 px-2.5 whitespace-nowrap shrink-0"
            title="Paste text, ChatGPT replies, tables, LaTeX, code, or screenshots directly"
          >
            <ClipboardPaste size={13} /> Paste
          </button>

          <button
            type="button"
            onClick={() => void saveNoteNow()}
            disabled={saveState === 'saving' || saveState === 'idle'}
            className="pr-btn pr-btn-primary text-xs py-1 px-2.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            title="Save note (Ctrl+S)"
          >
            <Save size={13} /> Save
          </button>

          {loadedNote && (
            <>
              <button
                type="button"
                onClick={onStartNewDraft}
                className="pr-btn text-xs py-1 px-2 whitespace-nowrap shrink-0"
                title="Start a separate quick note draft"
              >
                <Plus size={12} /> New
              </button>
              {onOpenInNotes && (
                <button
                  type="button"
                  onClick={() => onOpenInNotes(loadedNote.id, loadedNote.title)}
                  className="pr-btn text-xs py-1 px-2 whitespace-nowrap shrink-0"
                  title="Open this canonical note in the full Notes workspace"
                >
                  <ExternalLink size={12} /> Open in Notes
                </button>
              )}
              {onUnlinkNote && (
                <button
                  type="button"
                  onClick={() => void onUnlinkNote(loadedNote.id)}
                  className="pr-btn text-xs py-1 px-2 whitespace-nowrap shrink-0"
                  title="Unlink from this component (keeps the note intact)"
                >
                  <Unlink size={12} /> Unlink
                </button>
              )}
              {onDeleteNote && (
                <button
                  type="button"
                  onClick={() => void onDeleteNote(loadedNote.id, loadedNote.title)}
                  className="pr-btn text-xs py-1 px-1.5 shrink-0"
                  style={{ color: 'var(--pr-error)' }}
                  title="Move note to Recycle Bin"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="pr-btn text-xs py-1 px-1.5 shrink-0"
            title={expanded ? 'Compact editor height' : 'Expand editor height'}
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>
      </div>

      {/* Formatting & Insert Toolbar */}
      <div
        className="px-2.5 py-1.5 border-b flex flex-wrap items-center gap-1"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-bg)',
        }}
      >
        <button
          type="button"
          disabled={undoStack.length === 0}
          onClick={handleUndo}
          className="pr-btn p-1 disabled:opacity-40"
          title="Undo"
          aria-label="Undo"
        >
          <Undo2 size={13} />
        </button>
        <button
          type="button"
          disabled={redoStack.length === 0}
          onClick={handleRedo}
          className="pr-btn p-1 disabled:opacity-40"
          title="Redo"
          aria-label="Redo"
        >
          <Redo2 size={13} />
        </button>
        <span className="w-px h-4 mx-0.5" style={{ backgroundColor: 'var(--pr-border)' }} />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('formatBlock', 'H1')}
          className="pr-btn p-1"
          title="Heading 1"
        >
          <Heading1 size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('formatBlock', 'H2')}
          className="pr-btn p-1"
          title="Heading 2"
        >
          <Heading2 size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('bold')}
          className="pr-btn p-1"
          title="Bold"
        >
          <Bold size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('italic')}
          className="pr-btn p-1"
          title="Italic"
        >
          <Italic size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('underline')}
          className="pr-btn p-1"
          title="Underline"
        >
          <Underline size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('insertUnorderedList')}
          className="pr-btn p-1"
          title="Bulleted list"
        >
          <List size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => execFmt('insertOrderedList')}
          className="pr-btn p-1"
          title="Numbered list"
        >
          <ListOrdered size={13} />
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleInsertCodeBlock}
          className="pr-btn p-1"
          title="Insert code block"
        >
          <Code size={13} />
        </button>
        <span className="w-px h-4 mx-0.5" style={{ backgroundColor: 'var(--pr-border)' }} />
        <button
          type="button"
          onClick={() => {
            captureCurrentRange();
            setLatexDialogOpen((v) => !v);
            setLinkDialogOpen(false);
            setYoutubeDialogOpen(false);
          }}
          className="pr-btn px-1.5 py-1 text-[11px]"
          title="Insert LaTeX formula"
        >
          <Sigma size={12} /> Math
        </button>
        <button
          type="button"
          onClick={() => {
            captureCurrentRange();
            setLinkDialogOpen((v) => !v);
            setLatexDialogOpen(false);
            setYoutubeDialogOpen(false);
          }}
          className="pr-btn px-1.5 py-1 text-[11px]"
          title="Insert hyperlink"
        >
          <Link2 size={12} /> Link
        </button>
        <button
          type="button"
          onClick={() => {
            captureCurrentRange();
            setYoutubeDialogOpen((v) => !v);
            setLinkDialogOpen(false);
            setLatexDialogOpen(false);
          }}
          className="pr-btn px-1.5 py-1 text-[11px]"
          title="Embed YouTube video"
        >
          <Video size={12} /> YouTube
        </button>
        <button
          type="button"
          onClick={() => {
            captureCurrentRange();
            pendingReplaceSlotRef.current = null;
            imageInputRef.current?.click();
          }}
          className="pr-btn px-1.5 py-1 text-[11px]"
          title="Attach image (stored offline in managed local storage)"
        >
          <ImageIcon size={12} /> Image
        </button>
        <button
          type="button"
          onClick={() => {
            captureCurrentRange();
            fileInputRef.current?.click();
          }}
          className="pr-btn px-1.5 py-1 text-[11px]"
          title="Attach file to component"
        >
          <FileUp size={12} /> File
        </button>
        <div className="flex items-center gap-0.5 ml-auto">
          <button
            type="button"
            onClick={() => setEditorZoom((z) => Math.max(INLINE_NOTE_ZOOM_MIN, z - INLINE_NOTE_ZOOM_STEP))}
            className="pr-btn p-1"
            title="Zoom out note (Ctrl+- or Ctrl+Scroll / Pinch)"
            aria-label="Zoom out note"
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            onClick={() => setEditorZoom(INLINE_NOTE_ZOOM_DEFAULT)}
            className="px-1.5 py-0.5 text-[11px] font-mono rounded hover:bg-[var(--pr-button-hover)] transition-colors cursor-pointer min-w-[40px] text-center"
            style={{ color: editorZoom === INLINE_NOTE_ZOOM_DEFAULT ? 'var(--pr-text-secondary)' : 'var(--pr-accent)' }}
            title="Reset note zoom to 100% (Ctrl+0 · Ctrl+Scroll or Pinch to zoom)"
          >
            {editorZoom}%
          </button>
          <button
            type="button"
            onClick={() => setEditorZoom((z) => Math.min(INLINE_NOTE_ZOOM_MAX, z + INLINE_NOTE_ZOOM_STEP))}
            className="pr-btn p-1"
            title="Zoom in note (Ctrl++ or Ctrl+Scroll / Pinch)"
            aria-label="Zoom in note"
          >
            <ZoomIn size={12} />
          </button>
          <span className="w-px h-4 mx-1" style={{ backgroundColor: 'var(--pr-border)' }} />
          <button
            type="button"
            onClick={() => void handleCopyContentOut()}
            className="pr-btn px-1.5 py-1 text-[11px]"
            title="Copy formatted note content to clipboard"
          >
            <Copy size={12} /> Copy
          </button>
        </div>
      </div>

      {/* Inline Insert Bars (Link / YouTube / LaTeX) */}
      {linkDialogOpen && (
        <form
          onSubmit={handleInsertLinkSubmit}
          className="px-3 py-2 border-b flex flex-wrap items-center gap-2 text-xs"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <input
            type="url"
            required
            value={linkUrlInput}
            onChange={(e) => setLinkUrlInput(e.target.value)}
            placeholder="https://datasheet.example.com/mpu6050.pdf"
            className="pr-input text-xs flex-1 min-w-[200px]"
          />
          <input
            type="text"
            value={linkLabelInput}
            onChange={(e) => setLinkLabelInput(e.target.value)}
            placeholder="Label (optional)"
            className="pr-input text-xs w-44"
          />
          <button type="submit" className="pr-btn pr-btn-primary text-xs py-1">
            Insert Link
          </button>
          <button type="button" onClick={() => setLinkDialogOpen(false)} className="pr-btn p-1">
            <X size={13} />
          </button>
        </form>
      )}

      {youtubeDialogOpen && (
        <form
          onSubmit={handleInsertYoutubeSubmit}
          className="px-3 py-2 border-b flex flex-wrap items-center gap-2 text-xs"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <input
            type="text"
            required
            value={youtubeInput}
            onChange={(e) => setYoutubeInput(e.target.value)}
            placeholder="Paste YouTube URL (e.g. https://youtu.be/...)"
            className="pr-input text-xs flex-1 min-w-[220px]"
          />
          <button type="submit" className="pr-btn pr-btn-primary text-xs py-1">
            Embed Video
          </button>
          <button type="button" onClick={() => setYoutubeDialogOpen(false)} className="pr-btn p-1">
            <X size={13} />
          </button>
        </form>
      )}

      {latexDialogOpen && (
        <form
          onSubmit={handleInsertLatexSubmit}
          className="px-3 py-2 border-b flex flex-wrap items-center gap-2 text-xs"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
        >
          <input
            type="text"
            required
            value={latexInput}
            onChange={(e) => setLatexInput(e.target.value)}
            placeholder="LaTeX expression, e.g. V_{out} = V_{in} \\frac{R_2}{R_1 + R_2}"
            className="pr-input text-xs font-mono flex-1 min-w-[240px]"
          />
          <button type="submit" className="pr-btn pr-btn-primary text-xs py-1">
            Insert Math
          </button>
          <button type="button" onClick={() => setLatexDialogOpen(false)} className="pr-btn p-1">
            <X size={13} />
          </button>
        </form>
      )}

      {/* Status / Warning / Internal-Link Banners */}
      {saveError && (
        <div
          className="px-3 py-2 border-b flex items-center justify-between gap-2 text-xs"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            color: 'var(--pr-error)',
          }}
        >
          <span className="flex items-center gap-1.5">
            <AlertTriangle size={13} />
            {saveError}
          </span>
          <button type="button" onClick={() => void saveNoteNow()} className="pr-btn text-xs py-0.5">
            <RefreshCw size={12} /> Retry Save
          </button>
        </div>
      )}

      {pasteProgress && (
        <div
          className="px-3 py-2 border-b flex items-center justify-between gap-2 text-xs"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-accent-subtle-bg)',
            color: 'var(--pr-heading)',
          }}
        >
          <span>
            Importing pasted images ({pasteProgress.completed} / {pasteProgress.total})…
          </span>
          <button
            type="button"
            onClick={() => {
              pasteProgress.controller.abort();
              setPasteProgress(null);
            }}
            className="pr-btn text-[11px] py-0.5"
          >
            Cancel
          </button>
        </div>
      )}

      {internalRefOffer && (
        <div
          className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-accent-subtle-bg)',
            color: 'var(--pr-heading)',
          }}
        >
          <span>
            Copied from existing Procurator note{' '}
            <strong>{internalRefOffer.title || internalRefOffer.noteId}</strong>. Link the original note
            instead of duplicating it?
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                const targetId = internalRefOffer.noteId;
                setInternalRefOffer(null);
                // If this was an unsaved fresh draft created strictly from that paste, clear draft without saving a duplicate
                if (!loadedNote && editorRef.current) {
                  editorRef.current.innerHTML = '';
                  setTitle('');
                  setDoc(EMPTY_DOC);
                  setSaveState('idle');
                }
                await onLinkExistingNote(targetId);
              }}
              className="pr-btn pr-btn-primary text-[11px] py-0.5"
            >
              <Check size={12} /> Link Original Note
            </button>
            <button
              type="button"
              onClick={() => setInternalRefOffer(null)}
              className="pr-btn text-[11px] py-0.5"
            >
              Keep Pasted Copy
            </button>
          </div>
        </div>
      )}

      {pasteHint && (
        <div
          className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            color: 'var(--pr-text-secondary)',
          }}
        >
          <span>{pasteHint}</span>
          <button type="button" onClick={() => setPasteHint(null)} className="p-0.5 opacity-70 hover:opacity-100">
            <X size={12} />
          </button>
        </div>
      )}

      {pasteWarning && (
        <div
          className="px-3 py-1.5 border-b flex items-center justify-between gap-2 text-[11px]"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            color: 'var(--pr-warning)',
          }}
        >
          <span className="flex items-center gap-1.5">
            <AlertTriangle size={12} />
            {pasteWarning}
          </span>
          <button type="button" onClick={() => setPasteWarning(null)} className="p-0.5 opacity-70 hover:opacity-100">
            <X size={12} />
          </button>
        </div>
      )}

      {/* Editable Surface */}
      <div
        ref={editorScrollRef}
        data-zoom-surface="local"
        className={`relative overflow-auto px-4 py-3 ${expanded ? 'min-h-[420px] max-h-[70vh]' : 'min-h-[190px] max-h-[420px]'}`}
        style={{ backgroundColor: 'var(--pr-panel-bg)' }}
      >
        <div
          style={{
            zoom: editorZoom === INLINE_NOTE_ZOOM_DEFAULT ? undefined : editorZoom / 100,
          }}
        >
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label={loadedNote ? `Edit note ${loadedNote.title}` : `Quick note for ${componentName}`}
            data-placeholder="Type or paste content here"
            onInput={() => syncDomToDraft()}
            onPaste={handleNativePaste}
            onClick={(e) => void handleEditorClick(e)}
            onKeyDown={handleEditorKeyDown}
            onKeyUp={captureCurrentRange}
            onMouseUp={captureCurrentRange}
            onBlur={captureCurrentRange}
            className="pr-note-editor-surface min-h-[150px] outline-none text-sm leading-relaxed break-words"
            style={{ color: 'var(--pr-text-primary)' }}
          />
        </div>

        {/* Embedded YouTube Cards (safe player with clickable fallback) */}
        {youtubeEmbeds.length > 0 && (
          <div className="mt-4 space-y-3 pt-3 border-t" style={{ borderColor: 'var(--pr-border)' }}>
            {youtubeEmbeds.map((obj) => {
              const parsedYt = parseYouTubeInput(obj.originalUrl || obj.url || '');
              const watchUrl = parsedYt
                ? resolveYouTubeOpenUrl(parsedYt)
                : obj.originalUrl || obj.url || '';
              return (
                <div
                  key={obj.id}
                  className="rounded-lg border overflow-hidden"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div
                    className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs border-b"
                    style={{ borderColor: 'var(--pr-border)' }}
                  >
                    <span className="font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                      {obj.title || 'YouTube Video'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {watchUrl && (
                        <button
                          type="button"
                          onClick={() => void openExternalWebUrl(watchUrl)}
                          className="text-[11px] hover:underline inline-flex items-center gap-1"
                          style={{ color: 'var(--pr-link)' }}
                        >
                          <ExternalLink size={11} /> Watch on YouTube
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeEmbedObject(obj.id)}
                        className="p-0.5 opacity-60 hover:opacity-100"
                        style={{ color: 'var(--pr-error)' }}
                        title="Remove embed"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="h-[240px]">
                    <YouTubeEmbedPlayer
                      url={obj.url || watchUrl}
                      originalUrl={obj.originalUrl || obj.url}
                      title={obj.title || 'YouTube Video'}
                      height={240}
                      onOpenError={(msg, fallbackUrl) => {
                        toast(`${msg} — ${fallbackUrl}`, 'warning');
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer note */}
      <div
        className="px-3 py-1.5 border-t flex flex-wrap items-center justify-between gap-2 text-[11px]"
        style={{
          borderColor: 'var(--pr-border)',
          backgroundColor: 'var(--pr-panel-alt-bg)',
          color: 'var(--pr-text-muted)',
        }}
      >
        <span>
          {loadedNote
            ? 'Shared canonical note — edits sync immediately with the Notes module and all linked components.'
            : 'Paste directly from ChatGPT, Edge, PDFs, or screenshots (Ctrl+V) to capture and link automatically.'}
        </span>
        {loadedNote && (
          <span className="font-mono tabular-nums">
            Rev {loadedNote.revision} · {new Date(loadedNote.updatedAt).toLocaleDateString()}
          </span>
        )}
      </div>
    </div>
  );
};
