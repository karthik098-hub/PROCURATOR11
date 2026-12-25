import React, { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Binary,
  Bookmark,
  BookOpen,
  Code2,
  Download,
  ExternalLink,
  File as FileIcon,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Globe,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  MoreVertical,
  Presentation,
  RefreshCw,
  RotateCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  classifyReaderKind,
  getLowerExtension,
  isDangerousExternalOpenFile,
  type FileBookmark,
  type FileInspectionMeta,
  type FileReadingProgress,
  type PdfLayoutMode,
  type PresentationFitMode,
  type PresentationViewMode,
  type ReaderThemeMode,
  type SanitizedSvgPayload,
  type UniversalReaderKind,
} from '../../shared/filePreview';
import type { ManagedFile } from '../../shared/types';
import { computeWheelScaleFactor, getTouchDistance } from '../../shared/zoomEngine';
import { api, subscribeLockSignals } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { BlocIcon } from './bloc/BlocIcon';
import {
  canOpenFileExternally,
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  createFileBookmark,
  deleteFileBookmark,
  downloadProtectedFile,
  fetchFileBookmarks,
  fetchFileInspectionMeta,
  fetchFileReadingProgress,
  fetchProtectedFileObjectUrl,
  fetchSanitizedSvg,
  openManagedFileExternally,
  revokeTrackedObjectUrl,
  saveFileReadingProgress,
} from '../services/authenticatedFiles';

const AuthenticatedPdfViewer = React.lazy(() => import('./AuthenticatedPdfViewer'));
const ChunkedTextMarkdownReader = React.lazy(() => import('./readers/ChunkedTextMarkdownReader'));
const PresentationReader = React.lazy(() => import('./readers/PresentationReader'));
const SandboxedHtmlReader = React.lazy(() => import('./readers/SandboxedHtmlReader'));
const SpreadsheetReader = React.lazy(() => import('./readers/SpreadsheetReader'));
const WordDocumentReader = React.lazy(() => import('./readers/WordDocumentReader'));
const EpubReader = React.lazy(() => import('./readers/EpubReader'));
const HexBinaryReader = React.lazy(() => import('./readers/HexBinaryReader'));

const MAX_INLINE_MEDIA_BYTES = 250 * 1024 * 1024; // 250 MB media blob safety cap

interface ReaderErrorBoundaryProps {
  onError: (err: Error) => void;
  children: React.ReactNode;
}

interface ReaderErrorBoundaryState {
  hasError: boolean;
}

class ReaderErrorBoundary extends Component<ReaderErrorBoundaryProps, ReaderErrorBoundaryState> {
  state: ReaderErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ReaderErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

interface ArchiveListing {
  entryCount: number;
  truncated: boolean;
  entries: Array<{
    name: string;
    isDirectory: boolean;
    compressedSize: number;
    uncompressedSize: number;
  }>;
}

export interface AuthenticatedFileViewerFile {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes?: number;
  category?: string;
  ownerType?: string;
  ownerId?: string;
  folderId?: string | null;
}

export interface AuthenticatedFileViewerModalProps {
  file: AuthenticatedFileViewerFile | null;
  onClose: () => void;
  onRequestUnlock?: () => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ReaderKindIcon({ kind }: { kind: UniversalReaderKind }) {
  switch (kind) {
    case 'pdf':
      return <BookOpen className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'word':
      return <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'spreadsheet':
      return <FileSpreadsheet className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'presentation':
      return <Presentation className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'html':
      return <Globe className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'epub':
      return <BookOpen className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'image':
      return <FileImage className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'video':
      return <FileVideo className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'audio':
      return <FileAudio className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'zip':
      return <Archive className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    case 'hex':
      return <Binary className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-text-secondary)' }} />;
    case 'code':
    case 'json':
      return <Code2 className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />;
    default:
      return <FileIcon className="w-4 h-4 shrink-0" style={{ color: 'var(--pr-text-secondary)' }} />;
  }
}

export const AuthenticatedFileViewerModal: React.FC<AuthenticatedFileViewerModalProps> = ({
  file,
  onClose,
  onRequestUnlock,
  onToast,
}) => {
  const [fullscreen, setFullscreen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const enteredNativeFullscreenRef = useRef(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [status, setStatus] = useState<'opening' | 'loading' | 'ready' | 'error'>('opening');
  const [errorInfo, setErrorInfo] = useState<ClassifiedFileLoadError | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Persistent reading progress & bookmarks (keyed by stable file.id)
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [savedProgress, setSavedProgress] = useState<FileReadingProgress | null>(null);
  const [bookmarks, setBookmarks] = useState<FileBookmark[]>([]);
  const [readingTheme, setReadingTheme] = useState<ReaderThemeMode>('system');
  const [pdfLayoutMode, setPdfLayoutMode] = useState<PdfLayoutMode>('continuous');
  const [presentationViewMode, setPresentationViewMode] = useState<PresentationViewMode>('slide');
  const [fontSize, setFontSize] = useState(15);
  const [readerZoom, setReaderZoom] = useState(1);

  // Live position for quick bookmarking
  const livePosRef = useRef<{
    page: number | null;
    totalPages: number | null;
    slide: number | null;
    totalSlides: number | null;
    sheet: string | null;
    scrollOffset: number;
  }>({
    page: null,
    totalPages: null,
    slide: null,
    totalSlides: null,
    sheet: null,
    scrollOffset: 0,
  });

  // Topbar menus
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [externalJumpPage, setExternalJumpPage] = useState<number | null>(null);
  const [externalJumpSlide, setExternalJumpSlide] = useState<number | null>(null);

  // Image / Media / ZIP / SVG / Inspection states
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [imgRotation, setImgRotation] = useState(0);
  const [imgDragging, setImgDragging] = useState(false);
  const [archiveListing, setArchiveListing] = useState<ArchiveListing | null>(null);
  const [svgPayload, setSvgPayload] = useState<SanitizedSvgPayload | null>(null);
  const [svgViewMode, setSvgViewMode] = useState<'rendered' | 'source'>('rendered');
  const [inspectionMeta, setInspectionMeta] = useState<FileInspectionMeta | null>(null);
  const [forceHexMode, setForceHexMode] = useState(false);
  const [loadingProgressLabel, setLoadingProgressLabel] = useState<string | null>(null);

  const imgStageRef = useRef<HTMLDivElement | null>(null);
  const imgDragOriginRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const trackedUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extensionReaderKind = useMemo<UniversalReaderKind>(
    () => (file ? classifyReaderKind(file.displayName, file.mimeType) : 'unsupported'),
    [file]
  );

  const readerKind = useMemo<UniversalReaderKind>(() => {
    if (!file) return 'unsupported';
    if (forceHexMode) return 'hex';
    const detected = inspectionMeta?.detectedReaderKind;
    if (detected && detected !== 'unsupported' && detected !== 'hex') {
      // Honor server magic-byte/container sniffing when filename/MIME was renamed, generic, or unknown
      if (
        extensionReaderKind === 'unsupported' ||
        extensionReaderKind === 'hex' ||
        (extensionReaderKind === 'zip' && (detected === 'epub' || detected === 'word' || detected === 'spreadsheet' || detected === 'presentation')) ||
        (extensionReaderKind === 'text' && (detected === 'pdf' || detected === 'html' || detected === 'image' || detected === 'zip' || detected === 'epub' || detected === 'word')) ||
        ((extensionReaderKind === 'presentation' || extensionReaderKind === 'word' || extensionReaderKind === 'spreadsheet') &&
          (detected === 'pdf' ||
            detected === 'html' ||
            detected === 'word' ||
            detected === 'spreadsheet' ||
            detected === 'presentation' ||
            detected === 'epub' ||
            detected === 'image' ||
            detected === 'video' ||
            detected === 'audio')) ||
        (extensionReaderKind === 'code' && detected === 'pdf')
      ) {
        return detected;
      }
      // Also honor magic-byte override when a file was given a wrong extension (e.g., PDF renamed to .bin or .dat)
      if (detected === 'pdf' && extensionReaderKind !== 'pdf') {
        return 'pdf';
      }
    }
    return extensionReaderKind === 'unsupported' ? 'hex' : extensionReaderKind;
  }, [file, forceHexMode, inspectionMeta?.detectedReaderKind, extensionReaderKind]);

  const isSvgFile = useMemo(() => {
    if (!file) return false;
    const ext = getLowerExtension(file.displayName);
    const mime = (inspectionMeta?.detectedMimeType || file.mimeType || '').toLowerCase();
    return ext === '.svg' || mime === 'image/svg+xml';
  }, [file, inspectionMeta?.detectedMimeType]);

  const allowExternalOpen = useMemo(() => {
    if (!file) return false;
    if (inspectionMeta && inspectionMeta.allowExternalOpen === false) return false;
    return !isDangerousExternalOpenFile(file.displayName, inspectionMeta?.detectedMimeType || file.mimeType);
  }, [file, inspectionMeta]);

  const contentUrl = useMemo(
    () => (file ? `/api/files/${encodeURIComponent(file.id)}/content` : ''),
    [file]
  );

  const desktopExternalAvailable = useMemo(() => canOpenFileExternally(), []);

  const { navigate, bumpDataRevision } = useProcurator();

  // Safe non-executing Bloc detection for uploaded HTML files
  const [blocDetect, setBlocDetect] = useState<{
    detected: boolean;
    format?: string;
    title?: string;
    blockCount?: number;
    edgeCount?: number;
    warnings?: string[];
  } | null>(null);
  const [blocImporting, setBlocImporting] = useState(false);

  useEffect(() => {
    setBlocDetect(null);
    if (!file || readerKind !== 'html') return;
    let cancelled = false;
    api
      .get<{
        detected: boolean;
        format?: string;
        title?: string;
        blockCount?: number;
        edgeCount?: number;
        warnings?: string[];
      }>(`/api/files/${encodeURIComponent(file.id)}/bloc-detect`)
      .then((res) => {
        if (!cancelled && res?.detected) {
          setBlocDetect(res);
        }
      })
      .catch(() => {
        // Non-fatal: normal HTML file or vault-isolated file
      });
    return () => {
      cancelled = true;
    };
  }, [file, readerKind]);

  const handleImportDetectedHtmlToBloc = useCallback(async () => {
    if (!file || blocImporting) return;
    setBlocImporting(true);
    try {
      const linkableOwnerMap: Record<string, string> = {
        note: 'note',
        subject: 'subject',
        academic_subject: 'subject',
        unit: 'unit',
        academic_unit: 'unit',
        project: 'project',
        resource: 'resource',
        task: 'task',
      };
      const mappedType = file.ownerType ? linkableOwnerMap[file.ownerType] : undefined;
      const created = await api.post<{ id: string; title: string }>(
        `/api/files/${encodeURIComponent(file.id)}/import-to-bloc`,
        {
          linkToOwner:
            mappedType && file.ownerId
              ? { entityType: mappedType, entityId: file.ownerId, relation: 'imported_from' }
              : undefined,
        }
      );
      bumpDataRevision();
      onToast?.(`Imported "${created.title}" into Bloc (original HTML file preserved).`, 'success');
      onClose();
      navigate('bloc', {
        entityId: created.id,
        label: created.title,
        params: { chartId: created.id },
      });
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Could not import HTML file into Bloc.',
        'error'
      );
    } finally {
      setBlocImporting(false);
    }
  }, [blocImporting, bumpDataRevision, file, navigate, onClose, onToast]);

  const clearTrackedUrl = useCallback(() => {
    if (trackedUrlRef.current) {
      revokeTrackedObjectUrl(trackedUrlRef.current);
      trackedUrlRef.current = null;
    }
    setBlobUrl(null);
  }, []);

  const scheduleSaveProgress = useCallback(
    (
      fileId: string,
      patch: Partial<Omit<FileReadingProgress, 'fileId' | 'lastOpenedAt' | 'updatedAt'>> & {
        touchOpenedAt?: boolean;
      }
    ) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void saveFileReadingProgress(fileId, patch).catch(() => {});
      }, 450);
    },
    []
  );

  // Immediately abort active reads & revoke object URLs if app locks mid-read
  useEffect(() => {
    if (!file) return;
    return subscribeLockSignals((kind) => {
      if (kind === 'app') {
        abortRef.current?.abort();
        clearTrackedUrl();
        setStatus('error');
        setErrorInfo({
          kind: 'app_locked',
          title: 'Authentication required',
          message: 'Application was locked. Verify your PIN to resume viewing this file.',
          canUnlock: true,
          canRetry: true,
          canDownload: false,
          canOpenExternal: false,
        });
      }
    });
  }, [file, clearTrackedUrl]);

  const toggleFullscreen = useCallback((forced?: boolean) => {
    setFullscreen((prev) => {
      const next = typeof forced === 'boolean' ? forced : !prev;
      const desktopApi = (window as unknown as {
        procuratorDesktop?: { setFullscreen?: (enabled: boolean) => Promise<boolean> };
      }).procuratorDesktop;
      if (desktopApi?.setFullscreen) {
        enteredNativeFullscreenRef.current = next;
        void desktopApi.setFullscreen(next).catch(() => {});
      }
      return next;
    });
  }, []);

  // Restore native Electron windowed mode if modal closes while fullscreen was entered
  useEffect(() => {
    return () => {
      if (enteredNativeFullscreenRef.current) {
        enteredNativeFullscreenRef.current = false;
        const desktopApi = (window as unknown as {
          procuratorDesktop?: { setFullscreen?: (enabled: boolean) => Promise<boolean> };
        }).procuratorDesktop;
        void desktopApi?.setFullscreen?.(false).catch(() => {});
      }
    };
  }, []);

  // Desktop keyboard shortcuts: Ctrl+F, Ctrl+B, Ctrl+=/-/0, F11, and layered Escape
  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (ctrlOrMeta && e.key.toLowerCase() === 'f') {
        if (
          readerKind === 'pdf' ||
          readerKind === 'presentation' ||
          readerKind === 'word' ||
          readerKind === 'spreadsheet' ||
          readerKind === 'html' ||
          readerKind === 'markdown' ||
          readerKind === 'json' ||
          readerKind === 'code' ||
          readerKind === 'text'
        ) {
          e.preventDefault();
          setSearchOpen(true);
          return;
        }
      }

      if (ctrlOrMeta && !inInput && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        void handleQuickBookmark();
        return;
      }

      if (ctrlOrMeta && readerKind !== 'pdf' && readerKind !== 'presentation') {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          handleReaderZoomChange(0.15);
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          handleReaderZoomChange(-0.15);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          setReaderZoom(1);
          if (file) scheduleSaveProgress(file.id, { zoom: 1, touchOpenedAt: false });
          return;
        }
      }

      if (e.key === 'Escape') {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else if (moreMenuOpen) {
          setMoreMenuOpen(false);
        } else if (searchOpen) {
          setSearchOpen(false);
        } else if (chromeHidden) {
          setChromeHidden(false);
        } else if (fullscreen && window.innerWidth >= 768) {
          toggleFullscreen(false);
        } else {
          onClose();
        }
        return;
      }

      if (e.altKey && !ctrlOrMeta && !e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const onMouseUpCapture = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mouseup', onMouseUpCapture, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mouseup', onMouseUpCapture, true);
    };
  }, [file, onClose, settingsOpen, moreMenuOpen, searchOpen, chromeHidden, fullscreen, readerKind, toggleFullscreen, scheduleSaveProgress]);

  // Load saved reading progress, bookmarks & server magic-byte inspection metadata
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setProgressLoaded(false);
    setSavedProgress(null);
    setBookmarks([]);
    setInspectionMeta(null);
    setSvgPayload(null);
    setSvgViewMode('rendered');
    setForceHexMode(false);
    setLoadingProgressLabel('Inspecting file metadata...');
    setSearchOpen(false);
    setSettingsOpen(false);
    setMoreMenuOpen(false);
    setChromeHidden(false);
    setExternalJumpPage(null);
    setExternalJumpSlide(null);
    setImgRotation(0);
    setErrorInfo(null);
    setStatus('opening');
    livePosRef.current = {
      page: null,
      totalPages: null,
      slide: null,
      totalSlides: null,
      sheet: null,
      scrollOffset: 0,
    };

    void Promise.all([
      fetchFileReadingProgress(file.id, ctrl.signal).catch(() => null),
      fetchFileBookmarks(file.id, ctrl.signal).catch(() => []),
      fetchFileInspectionMeta(file.id, ctrl.signal).catch((err) => ({ __metaError: err })),
    ]).then(([prog, bms, metaResult]) => {
      if (cancelled) return;
      if (metaResult && typeof metaResult === 'object' && '__metaError' in metaResult) {
        const classified = classifyFileLoadError((metaResult as { __metaError: unknown }).__metaError);
        if (
          classified.kind === 'app_locked' ||
          classified.kind === 'vault_locked' ||
          classified.kind === 'session_expired' ||
          classified.kind === 'not_found' ||
          classified.kind === 'permission_denied'
        ) {
          setProgressLoaded(true);
          setLoadingProgressLabel(null);
          setStatus('error');
          setErrorInfo(classified);
          return;
        }
      } else if (metaResult) {
        setInspectionMeta(metaResult as FileInspectionMeta);
      }

      setSavedProgress(prog);
      setBookmarks(bms);
      if (prog) {
        setReadingTheme(prog.readingTheme || 'system');
        setPdfLayoutMode(prog.layoutMode || 'continuous');
        setPresentationViewMode((prog.presentationViewMode as PresentationViewMode | undefined) || 'slide');
        setFontSize(prog.fontSize || 15);
        setReaderZoom(prog.zoom || 1);
      } else {
        setReadingTheme('system');
        setPdfLayoutMode('continuous');
        setPresentationViewMode('slide');
        setFontSize(15);
        setReaderZoom(1);
      }
      setProgressLoaded(true);
      setLoadingProgressLabel(null);
      // Record this file in Recently Opened Documents
      void saveFileReadingProgress(file.id, { touchOpenedAt: true }).catch(() => {});
    });

    return () => {
      cancelled = true;
      ctrl.abort();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [file?.id, reloadNonce]);

  // Load content for direct preview kinds (image/svg, video, audio, zip)
  useEffect(() => {
    clearTrackedUrl();
    setArchiveListing(null);
    setSvgPayload(null);

    if (!file || !progressLoaded || status === 'error') return;

    // Specialized offline readers manage their own authenticated streaming/chunked loading
    if (
      readerKind === 'pdf' ||
      readerKind === 'word' ||
      readerKind === 'spreadsheet' ||
      readerKind === 'presentation' ||
      readerKind === 'html' ||
      readerKind === 'epub' ||
      readerKind === 'hex' ||
      readerKind === 'markdown' ||
      readerKind === 'json' ||
      readerKind === 'code' ||
      readerKind === 'text'
    ) {
      setStatus('opening');
      return;
    }

    if (readerKind === 'unsupported') {
      setStatus('ready');
      return;
    }

    const effectiveSize = inspectionMeta?.sizeBytes ?? file.sizeBytes ?? 0;
    if ((readerKind === 'video' || readerKind === 'audio' || (readerKind === 'image' && !isSvgFile)) && effectiveSize > MAX_INLINE_MEDIA_BYTES) {
      setStatus('error');
      setErrorInfo({
        kind: 'unsupported',
        title: 'Large media file',
        message: `This media file is ${formatFileSize(effectiveSize)} (above the ${formatFileSize(MAX_INLINE_MEDIA_BYTES)} in-memory preview cap). Save a copy or open it with your system media player.`,
        canUnlock: false,
        canRetry: false,
        canDownload: true,
        canOpenExternal: allowExternalOpen,
      });
      return;
    }

    let cancelled = false;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStatus('loading');
    setLoadingProgressLabel(
      readerKind === 'zip'
        ? 'Inspecting ZIP archive entries...'
        : isSvgFile
        ? 'Sanitizing SVG vector graphic...'
        : `Loading ${readerKind} securely...`
    );

    const load = async () => {
      try {
        if (readerKind === 'zip') {
          const listing = await api.get<ArchiveListing>(
            `/api/files/${encodeURIComponent(file.id)}/archive-entries`
          );
          if (cancelled) return;
          setArchiveListing(listing);
          setLoadingProgressLabel(null);
          setStatus('ready');
          return;
        }

        if (readerKind === 'image' && isSvgFile) {
          const svgRes = await fetchSanitizedSvg(file.id, ctrl.signal);
          if (cancelled) return;
          setSvgPayload(svgRes);
          setLoadingProgressLabel(null);
          setStatus('ready');
          return;
        }

        // Raster image, video, audio via authenticated blob URL (revoked on unmount & App Lock)
        const objUrl = await fetchProtectedFileObjectUrl(contentUrl, { signal: ctrl.signal });
        if (cancelled) {
          revokeTrackedObjectUrl(objUrl);
          return;
        }
        trackedUrlRef.current = objUrl;
        setBlobUrl(objUrl);
        setLoadingProgressLabel(null);
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        setLoadingProgressLabel(null);
        if (classified.kind === 'aborted') return;
        setStatus('error');
        setErrorInfo(classified);
      }
    };

    void load();

    return () => {
      cancelled = true;
      ctrl.abort();
      clearTrackedUrl();
    };
  }, [file, progressLoaded, readerKind, isSvgFile, allowExternalOpen, inspectionMeta?.sizeBytes, contentUrl, reloadNonce, clearTrackedUrl]);

  const handleDownload = async () => {
    if (!file) return;
    try {
      const result = await downloadProtectedFile(file.id, file.displayName);
      if (result.saved) {
        onToast?.(`Saved copy of "${file.displayName}"`, 'success');
      }
    } catch (err) {
      const classified = classifyFileLoadError(err);
      if (classified.kind === 'app_locked' || classified.kind === 'session_expired') {
        setStatus('error');
        setErrorInfo(classified);
      } else {
        onToast?.(classified.message, 'error');
      }
    }
  };

  const handleOpenExternal = async () => {
    if (!file) return;
    try {
      const res = await openManagedFileExternally(file.id);
      if (res.opened) {
        onToast?.(res.notice || `Opened "${file.displayName}" in default application`, 'info');
      } else {
        onToast?.(res.message || 'Unable to open file in external application.', 'error');
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Unable to open file externally.', 'error');
    }
  };

  const handleQuickBookmark = async (explicitPage?: number) => {
    if (!file) return;
    const pos = livePosRef.current;
    const pageNumber = explicitPage ?? pos.page;
    const slideNumber = pos.slide !== null ? pos.slide + 1 : null;
    const label = pageNumber
      ? `Page ${pageNumber}`
      : slideNumber
      ? `Slide ${slideNumber}`
      : pos.sheet
      ? `Sheet: ${pos.sheet}`
      : `Bookmark (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;

    try {
      const created = await createFileBookmark(file.id, {
        label,
        pageNumber,
        slideNumber,
        sheetName: pos.sheet,
        scrollOffset: pos.scrollOffset || null,
      });
      setBookmarks((prev) => [created, ...prev]);
      onToast?.(`Saved bookmark: ${label}`, 'success');
    } catch (err) {
      onToast?.(classifyFileLoadError(err).message, 'error');
    }
  };

  const handleDeleteBookmark = async (bookmarkId: string) => {
    if (!file) return;
    try {
      await deleteFileBookmark(file.id, bookmarkId);
      setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
    } catch {
      // ignore
    }
  };

  const handleReaderThemeChange = (next: ReaderThemeMode) => {
    setReadingTheme(next);
    if (file) scheduleSaveProgress(file.id, { readingTheme: next, touchOpenedAt: false });
  };

  const handleFontSizeChange = (delta: number) => {
    setFontSize((cur) => {
      const next = Math.max(12, Math.min(26, cur + delta));
      if (file) scheduleSaveProgress(file.id, { fontSize: next, touchOpenedAt: false });
      return next;
    });
  };

  const handleReaderZoomChange = (delta: number) => {
    setReaderZoom((cur) => {
      const next = Math.max(0.5, Math.min(3.0, Number((cur + delta).toFixed(2))));
      if (file) scheduleSaveProgress(file.id, { zoom: next, touchOpenedAt: false });
      return next;
    });
  };

  // Non-passive mouse Ctrl+Scroll & touchpad/touch pinch zoom on the image preview stage
  useEffect(() => {
    const el = imgStageRef.current;
    if (!el || readerKind !== 'image') return;
    let pinchStartDist: number | null = null;
    let pinchStartZoom = 1;

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      setReaderZoom((cur) => {
        const next = Number(computeWheelScaleFactor(cur, e.deltaY, e.deltaMode, 0.5, 3.0).toFixed(2));
        if (file) scheduleSaveProgress(file.id, { zoom: next, touchOpenedAt: false });
        return next;
      });
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinchStartDist = getTouchDistance(e.touches[0], e.touches[1]);
        setReaderZoom((cur) => {
          pinchStartZoom = cur;
          return cur;
        });
      } else {
        pinchStartDist = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinchStartDist || pinchStartDist <= 8) return;
      e.preventDefault();
      e.stopPropagation();
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      if (dist <= 0) return;
      const next = Math.max(0.5, Math.min(3.0, Number((pinchStartZoom * (dist / pinchStartDist)).toFixed(2))));
      setReaderZoom(next);
      if (file) scheduleSaveProgress(file.id, { zoom: next, touchOpenedAt: false });
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [file, readerKind]);

  const supportsSearch =
    readerKind === 'pdf' ||
    readerKind === 'presentation' ||
    readerKind === 'word' ||
    readerKind === 'spreadsheet' ||
    readerKind === 'html' ||
    readerKind === 'markdown' ||
    readerKind === 'json' ||
    readerKind === 'code' ||
    readerKind === 'text';

  if (!file) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/75 ${
        fullscreen ? 'p-0' : 'p-2 sm:p-4 lg:p-6'
      }`}
      onClick={(e) => {
        if (!fullscreen && e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`File viewer: ${file.displayName}`}
    >
      <div
        className={`flex flex-col overflow-hidden border shadow-2xl ${
          fullscreen ? 'w-full h-full rounded-none border-0' : 'w-[96vw] max-w-[1440px] h-[92vh] rounded-xl'
        }`}
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Desktop-Optimized Responsive Reader Toolbar */}
        {!chromeHidden && !(readerKind === 'presentation' && presentationViewMode === 'presentation') ? (
          <header
            className="flex items-center justify-between gap-3 px-3 py-2 border-b shrink-0 relative"
            style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            {/* Left: File Icon + Title & Metadata */}
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                type="button"
                onClick={onClose}
                className="sm:hidden pr-btn min-w-[36px] min-h-[36px] flex items-center justify-center shrink-0"
                title="Close (Esc)"
                aria-label="Close reader"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <ReaderKindIcon kind={readerKind} />
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-semibold truncate">{file.displayName}</h3>
                <div
                  className="text-[10px] sm:text-[11px] font-mono-tabular truncate"
                  style={{ color: 'var(--pr-text-muted)' }}
                >
                  {file.sizeBytes !== undefined ? `${formatFileSize(file.sizeBytes)} · ` : ''}{readerKind.toUpperCase()}
                  {status === 'loading' ? ' · Loading...' : ''}
                </div>
              </div>
            </div>

            {/* Right: Direct Desktop Actions + Responsive Overflow */}
            <div className="flex items-center gap-1.5 shrink-0">
              {supportsSearch && (
                <button
                  type="button"
                  onClick={() => setSearchOpen((v) => !v)}
                  className={`pr-btn min-h-[34px] px-2.5 flex items-center gap-1.5 text-xs ${
                    searchOpen ? 'pr-btn-accent' : ''
                  }`}
                  title="Search document (Ctrl+F)"
                  aria-label="Search document"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Find</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleQuickBookmark()}
                className="pr-btn min-h-[34px] px-2.5 flex items-center gap-1.5 text-xs"
                title="Bookmark current position (Ctrl+B)"
                aria-label="Bookmark current position"
              >
                <Bookmark className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Bookmark</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen((v) => !v);
                  setMoreMenuOpen(false);
                }}
                className={`pr-btn min-h-[34px] px-2.5 flex items-center gap-1.5 text-xs ${
                  settingsOpen ? 'pr-btn-accent' : ''
                }`}
                title="Reader settings (theme, font size, zoom)"
                aria-label="Reader settings"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Display</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDownload()}
                className="hidden md:flex pr-btn min-h-[34px] px-2.5 items-center gap-1.5 text-xs"
                title="Download a local copy"
                aria-label="Download copy"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Download</span>
              </button>

              {desktopExternalAvailable && allowExternalOpen && (
                <button
                  type="button"
                  onClick={() => void handleOpenExternal()}
                  className="hidden md:flex pr-btn min-h-[34px] px-2.5 items-center gap-1.5 text-xs"
                  title="Open in default system application"
                  aria-label="Open in external app"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Open External</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => toggleFullscreen()}
                className="hidden sm:flex pr-btn min-w-[34px] min-h-[34px] px-2 items-center justify-center"
                title={fullscreen ? 'Exit full screen (F11 / Esc)' : 'Full screen (F11)'}
                aria-label={fullscreen ? 'Windowed view' : 'Full screen'}
              >
                {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen((v) => !v);
                  setSettingsOpen(false);
                }}
                className="pr-btn min-w-[34px] min-h-[34px] flex items-center justify-center"
                title="More options & bookmarks"
                aria-label="More options"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="hidden sm:flex pr-btn min-w-[34px] min-h-[34px] items-center justify-center"
                title="Close reader (Esc)"
                aria-label="Close reader"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Reader Settings Popover */}
            {settingsOpen && (
              <div
                className="absolute right-2 top-full mt-1 z-30 w-72 rounded-xl border shadow-2xl p-3 space-y-3 text-xs"
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor: 'var(--pr-dropdown-bg)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{readerKind === 'presentation' ? 'Presentation Display' : 'Reader Settings'}</span>
                  <button type="button" onClick={() => setSettingsOpen(false)} className="pr-btn p-1">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {readerKind === 'presentation' ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      Viewing Mode
                    </div>
                    <div className="space-y-1">
                      {(
                        [
                          { id: 'slide', label: 'Slide Mode', desc: 'One full slide at a time' },
                          { id: 'continuous', label: 'Continuous Mode', desc: 'Vertical layout-preserving scroll' },
                          { id: 'presentation', label: 'Presentation Mode', desc: 'Fullscreen minimal HUD' },
                          { id: 'thumbnail', label: 'Thumbnail Mode', desc: 'Grid overview for rapid navigation' },
                          { id: 'reading', label: 'Reading Mode', desc: 'Extracted text & notes view' },
                        ] as Array<{ id: PresentationViewMode; label: string; desc: string }>
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setPresentationViewMode(m.id);
                            if (m.id === 'presentation') toggleFullscreen(true);
                            setSettingsOpen(false);
                            if (file) {
                              scheduleSaveProgress(file.id, {
                                presentationViewMode: m.id,
                                touchOpenedAt: false,
                              });
                            }
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                            presentationViewMode === m.id ? 'pr-btn-accent' : 'pr-btn'
                          }`}
                        >
                          <div className="text-xs font-medium">{m.label}</div>
                          <div className="text-[10px] opacity-75">{m.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Reading Theme
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {(['system', 'light', 'sepia', 'dark'] as ReaderThemeMode[]).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => handleReaderThemeChange(t)}
                            className={`py-1.5 rounded border text-[11px] capitalize cursor-pointer ${
                              readingTheme === t ? 'pr-btn-accent font-semibold' : 'pr-btn'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Font Size
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleFontSizeChange(-1)}
                          className="pr-btn min-w-[32px] min-h-[32px] font-bold"
                        >
                          A-
                        </button>
                        <span className="font-mono-tabular w-8 text-center">{fontSize}</span>
                        <button
                          type="button"
                          onClick={() => handleFontSizeChange(1)}
                          className="pr-btn min-w-[32px] min-h-[32px] font-bold"
                        >
                          A+
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                        Scale / Zoom
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleReaderZoomChange(-0.15)}
                          className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono-tabular w-10 text-center">{Math.round(readerZoom * 100)}%</span>
                        <button
                          type="button"
                          onClick={() => handleReaderZoomChange(0.15)}
                          className="pr-btn min-w-[32px] min-h-[32px] flex items-center justify-center"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* More Options Popover */}
            {moreMenuOpen && (
              <div
                className="absolute right-2 top-full mt-1 z-30 w-56 rounded-xl border shadow-2xl py-1.5 text-xs"
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor: 'var(--pr-dropdown-bg)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setChromeHidden(true);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" /> Hide Toolbar (Distraction-Free)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    void handleDownload();
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download Copy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setErrorInfo(null);
                    setForceHexMode((v) => !v);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <Binary className="w-3.5 h-3.5" /> {forceHexMode ? 'Exit Hex Inspector' : 'Inspect Raw Hex / Text'}
                </button>
                {desktopExternalAvailable && allowExternalOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void handleOpenExternal();
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-[var(--pr-button-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open in External App
                  </button>
                )}
                {bookmarks.length > 0 && (
                  <>
                    <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
                    <div className="px-3 py-1 text-[10px] font-semibold" style={{ color: 'var(--pr-text-muted)' }}>
                      Saved Bookmarks ({bookmarks.length})
                    </div>
                    {bookmarks.slice(0, 6).map((bm) => (
                      <div key={bm.id} className="flex items-center justify-between px-3 py-1.5 hover:bg-[var(--pr-button-hover)]">
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            if (bm.pageNumber) setExternalJumpPage(bm.pageNumber);
                            if (bm.slideNumber) setExternalJumpSlide(bm.slideNumber - 1);
                          }}
                          className="truncate text-left flex-1 cursor-pointer"
                        >
                          {bm.label}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBookmark(bm.id)}
                          className="p-0.5 opacity-60 hover:opacity-100"
                          aria-label="Delete bookmark"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </header>
        ) : chromeHidden ? (
          <button
            type="button"
            onClick={() => setChromeHidden(false)}
            className="fixed top-3 right-3 z-50 px-3 py-2 rounded-lg bg-black/75 text-white text-xs shadow-lg cursor-pointer"
          >
            Show Controls
          </button>
        ) : null}

        {/* Reader Main Viewport */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {/* Error / App Locked Recoverable View (NEVER displays raw JSON) */}
          {status === 'error' && errorInfo ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center max-w-lg mx-auto overflow-auto">
              <div
                className="w-12 h-12 rounded-full flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                {errorInfo.kind === 'app_locked' || errorInfo.kind === 'vault_locked' || errorInfo.kind === 'session_expired' ? (
                  <Lock className="w-6 h-6" style={{ color: 'var(--pr-accent)' }} />
                ) : (
                  <AlertTriangle className="w-6 h-6 text-amber-500" />
                )}
              </div>
              <div className="space-y-1">
                <h4 className="text-base font-semibold">{errorInfo.title}</h4>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
                  {errorInfo.message}
                </p>
                {errorInfo.kind === 'not_found' && (
                  <p className="text-[11px] pt-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Check Recycle Bin or restore from a backup if this file was removed, or re-import the original file into this folder.
                  </p>
                )}
                {!allowExternalOpen && (errorInfo.kind === 'unsupported' || errorInfo.kind === 'corrupted' || errorInfo.kind === 'permission_denied') && (
                  <p className="text-[11px] pt-1 text-amber-500 inline-flex items-center justify-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    External OS launch is disabled for executable, shortcut, and script files.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {errorInfo.canUnlock && onRequestUnlock && (
                  <button type="button" onClick={onRequestUnlock} className="pr-btn-accent px-4 py-2 text-xs">
                    Unlock Application
                  </button>
                )}
                {errorInfo.canRetry && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorInfo(null);
                      setStatus('opening');
                      setReloadNonce((n) => n + 1);
                    }}
                    className="pr-btn px-3.5 py-2 text-xs flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Retry
                  </button>
                )}
                {(errorInfo.kind === 'corrupted' || errorInfo.kind === 'unsupported' || errorInfo.kind === 'viewer_compat') && !forceHexMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorInfo(null);
                      setForceHexMode(true);
                      setStatus('opening');
                    }}
                    className="pr-btn px-3.5 py-2 text-xs flex items-center gap-1.5"
                  >
                    <Binary className="w-3.5 h-3.5" /> Inspect Hex / Text
                  </button>
                )}
                {errorInfo.canDownload && (
                  <button
                    type="button"
                    onClick={() => void handleDownload()}
                    className="pr-btn px-3.5 py-2 text-xs flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Save a Copy
                  </button>
                )}
                {errorInfo.canOpenExternal && allowExternalOpen && desktopExternalAvailable && (
                  <button
                    type="button"
                    onClick={() => void handleOpenExternal()}
                    className="pr-btn px-3.5 py-2 text-xs flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open Externally
                  </button>
                )}
              </div>
              {errorInfo.technicalDetails && (
                <details
                  className="w-full text-left rounded-lg border px-3 py-2 text-[11px]"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <summary className="cursor-pointer font-medium select-none" style={{ color: 'var(--pr-text-secondary)' }}>
                    Technical Details (Redacted)
                  </summary>
                  <pre className="mt-1.5 whitespace-pre-wrap break-all font-mono text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {errorInfo.technicalDetails}
                  </pre>
                </details>
              )}
            </div>
          ) : !progressLoaded ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--pr-accent)' }} />
              <span>{loadingProgressLabel || `Opening ${file.displayName}...`}</span>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  onClose();
                }}
                className="pr-btn px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
            </div>
          ) : (
            <ReaderErrorBoundary
              key={`eb-${file.id}-${readerKind}-${reloadNonce}`}
              onError={(err) => {
                setStatus('error');
                setErrorInfo(classifyFileLoadError(err));
              }}
            >
              <Suspense
                fallback={
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                    <span>Loading offline {readerKind.toUpperCase()} viewer...</span>
                    <button type="button" onClick={onClose} className="pr-btn px-3 py-1.5 text-xs">
                      Cancel
                    </button>
                  </div>
                }
              >
                {readerKind === 'pdf' && (
                  <AuthenticatedPdfViewer
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    url={contentUrl}
                    displayName={file.displayName}
                    sizeBytes={inspectionMeta?.sizeBytes ?? file.sizeBytes ?? 0}
                    initialPage={savedProgress?.lastPage ?? 1}
                    initialZoom={savedProgress?.zoom ?? null}
                    readingTheme={readingTheme}
                    layoutMode={pdfLayoutMode}
                    searchOpen={searchOpen}
                    onToggleSearch={() => setSearchOpen((v) => !v)}
                    bookmarks={bookmarks}
                    onAddBookmark={(p) => void handleQuickBookmark(p)}
                    onDeleteBookmark={(id) => void handleDeleteBookmark(id)}
                    externalJumpPage={externalJumpPage}
                    onProgressChange={({ page, totalPages, zoom, layoutMode }) => {
                      livePosRef.current.page = page;
                      livePosRef.current.totalPages = totalPages;
                      setPdfLayoutMode(layoutMode);
                      scheduleSaveProgress(file.id, {
                        lastPage: page,
                        totalPages,
                        zoom,
                        layoutMode,
                        touchOpenedAt: false,
                      });
                    }}
                    onStatusChange={(s) => setStatus(s)}
                    onLoadingProgress={(p) => {
                      setLoadingProgressLabel(p.phase);
                    }}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {readerKind === 'word' && (
                  <WordDocumentReader
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    readingTheme={readingTheme}
                    fontSize={fontSize}
                    zoom={readerZoom}
                    initialScrollOffset={savedProgress?.scrollOffset || 0}
                    searchOpen={searchOpen}
                    onCloseSearch={() => setSearchOpen(false)}
                    onScrollProgress={(scrollOffset) => {
                      livePosRef.current.scrollOffset = scrollOffset;
                      scheduleSaveProgress(file.id, { scrollOffset, touchOpenedAt: false });
                    }}
                    onStatusChange={(s) => setStatus(s)}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {readerKind === 'spreadsheet' && (
                  <SpreadsheetReader
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    initialSheet={savedProgress?.lastSheet ?? null}
                    zoom={readerZoom}
                    searchOpen={searchOpen}
                    onCloseSearch={() => setSearchOpen(false)}
                    onSheetChange={(sheetName) => {
                      livePosRef.current.sheet = sheetName;
                      scheduleSaveProgress(file.id, { lastSheet: sheetName, touchOpenedAt: false });
                    }}
                    onStatusChange={(s) => setStatus(s)}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {readerKind === 'presentation' && (
                  <PresentationReader
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    displayName={file.displayName}
                    initialSlide={savedProgress?.lastSlide ?? 0}
                    initialZoom={savedProgress?.zoom ?? null}
                    viewMode={presentationViewMode}
                    onViewModeChange={(m) => setPresentationViewMode(m)}
                    initialViewMode={(savedProgress?.presentationViewMode as PresentationViewMode | undefined) ?? 'slide'}
                    initialFitMode={(savedProgress?.presentationFitMode as PresentationFitMode | undefined) ?? 'fit-screen'}
                    externalJumpSlide={externalJumpSlide}
                    searchOpen={searchOpen}
                    onCloseSearch={() => setSearchOpen(false)}
                    fullscreen={fullscreen}
                    onToggleFullscreen={toggleFullscreen}
                    onBookmarkSlide={(slideIdx) => {
                      livePosRef.current.slide = slideIdx;
                      void handleQuickBookmark();
                    }}
                    onDownload={() => void handleDownload()}
                    onOpenExternal={() => void handleOpenExternal()}
                    allowExternalOpen={allowExternalOpen}
                    canOpenExternally={desktopExternalAvailable}
                    onProgressChange={({ slideIndex, totalSlides, zoom, viewMode, fitMode }) => {
                      livePosRef.current.slide = slideIndex;
                      livePosRef.current.totalSlides = totalSlides;
                      scheduleSaveProgress(file.id, {
                        lastSlide: slideIndex,
                        totalSlides,
                        zoom,
                        presentationViewMode: viewMode,
                        presentationFitMode: fitMode,
                        touchOpenedAt: false,
                      });
                    }}
                    onStatusChange={(s) => setStatus(s)}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {readerKind === 'html' && (
                  <div className="flex flex-col h-full min-h-0">
                    {blocDetect?.detected && (
                      <div
                        className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs"
                        style={{
                          backgroundColor: 'var(--pr-accent-subtle-bg)',
                          borderColor: 'var(--pr-accent-border)',
                          color: 'var(--pr-text-primary)',
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <BlocIcon className="w-4 h-4 shrink-0 text-[var(--pr-accent)]" />
                          <span className="truncate">
                            <strong>Bloc chart detected:</strong>{' '}
                            {blocDetect.title || file.displayName} ({blocDetect.blockCount ?? 0}{' '}
                            blocks, {blocDetect.edgeCount ?? 0} arrows) — original file will stay untouched.
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={blocImporting}
                          onClick={() => void handleImportDetectedHtmlToBloc()}
                          className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          {blocImporting ? 'Importing…' : 'Import as editable Bloc chart'}
                        </button>
                      </div>
                    )}
                    <div className="flex-1 min-h-0">
                      <SandboxedHtmlReader
                        key={`${file.id}-${reloadNonce}`}
                        fileId={file.id}
                        displayName={file.displayName}
                        readingTheme={readingTheme}
                        fontSize={fontSize}
                        zoom={readerZoom}
                        searchOpen={searchOpen}
                        onCloseSearch={() => setSearchOpen(false)}
                        allowExternalOpen={allowExternalOpen}
                        canOpenExternally={desktopExternalAvailable}
                        onOpenExternal={() => void handleOpenExternal()}
                        onStatusChange={(s) => setStatus(s)}
                        onError={(err) => {
                          setStatus('error');
                          setErrorInfo(err);
                        }}
                      />
                    </div>
                  </div>
                )}

                {readerKind === 'epub' && (
                  <EpubReader
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    displayName={file.displayName}
                    initialChapter={savedProgress?.lastPage ?? 1}
                    onChapterChange={(ch, total) => {
                      livePosRef.current.page = ch;
                      livePosRef.current.totalPages = total;
                      setStatus('ready');
                    }}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {(readerKind === 'markdown' ||
                  readerKind === 'json' ||
                  readerKind === 'code' ||
                  readerKind === 'text') && (
                  <ChunkedTextMarkdownReader
                    key={`${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    displayName={file.displayName}
                    isMarkdown={readerKind === 'markdown'}
                    isJson={readerKind === 'json'}
                    readingTheme={readingTheme}
                    fontSize={fontSize}
                    searchOpen={searchOpen}
                    onCloseSearch={() => setSearchOpen(false)}
                    onStatusChange={(s) => setStatus(s)}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}

                {readerKind === 'image' && isSvgFile && (
                  <div className="flex-1 flex flex-col min-h-0">
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSvgViewMode('rendered')}
                          className={`pr-btn min-h-[32px] px-2.5 text-[11px] flex items-center gap-1 ${
                            svgViewMode === 'rendered' ? 'pr-btn-accent' : ''
                          }`}
                        >
                          <FileImage className="w-3.5 h-3.5" /> Safe SVG Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setSvgViewMode('source')}
                          className={`pr-btn min-h-[32px] px-2.5 text-[11px] flex items-center gap-1 ${
                            svgViewMode === 'source' ? 'pr-btn-accent' : ''
                          }`}
                        >
                          <Code2 className="w-3.5 h-3.5" /> SVG Source
                        </button>
                        {svgViewMode === 'rendered' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleReaderZoomChange(-0.2)}
                              className="pr-btn min-h-[32px] px-2 flex items-center gap-1"
                              title="Zoom out"
                            >
                              <ZoomOut className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-mono-tabular min-w-[44px] text-center">{Math.round(readerZoom * 100)}%</span>
                            <button
                              type="button"
                              onClick={() => handleReaderZoomChange(0.2)}
                              className="pr-btn min-h-[32px] px-2 flex items-center gap-1"
                              title="Zoom in"
                            >
                              <ZoomIn className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setImgRotation((r) => (r + 90) % 360)}
                              className="pr-btn min-h-[32px] px-2 flex items-center gap-1"
                              title="Rotate 90°"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                      <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        Sanitized SVG Sandbox
                        {svgPayload && svgPayload.blockedScriptsCount + svgPayload.blockedExternalUrlsCount > 0
                          ? ` (${svgPayload.blockedScriptsCount + svgPayload.blockedExternalUrlsCount} active item${
                              svgPayload.blockedScriptsCount + svgPayload.blockedExternalUrlsCount === 1 ? '' : 's'
                            } blocked)`
                          : ''}
                      </span>
                    </div>
                    {svgViewMode === 'source' ? (
                      <div className="flex-1 min-h-0">
                        <ChunkedTextMarkdownReader
                          fileId={file.id}
                          displayName={file.displayName}
                          readingTheme={readingTheme}
                          fontSize={fontSize}
                          searchOpen={searchOpen}
                          onCloseSearch={() => setSearchOpen(false)}
                          onStatusChange={(s) => setStatus(s)}
                          onError={(err) => {
                            setStatus('error');
                            setErrorInfo(err);
                          }}
                        />
                      </div>
                    ) : (
                      <div
                        className="flex-1 overflow-auto flex items-center justify-center p-4"
                        style={{ backgroundColor: 'var(--pr-app-bg)' }}
                      >
                        {svgPayload ? (
                          <div
                            className="w-full h-full max-w-5xl max-h-full rounded-lg border overflow-hidden bg-white shadow-sm"
                            style={{
                              borderColor: 'var(--pr-border)',
                              transform: `scale(${readerZoom}) rotate(${imgRotation}deg)`,
                              transformOrigin: 'center center',
                            }}
                          >
                            <iframe
                              title={file.displayName}
                              sandbox=""
                              referrerPolicy="no-referrer"
                              srcDoc={svgPayload.sanitizedSrcDoc}
                              className="w-full h-full border-0 bg-white"
                            />
                          </div>
                        ) : (
                          <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                            Sanitizing SVG vector graphic...
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {readerKind === 'image' && !isSvgFile && (
                  <div className="flex-1 flex flex-col min-h-0">
                    <div
                      className="flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 border-b text-xs shrink-0"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                    >
                      <button
                        type="button"
                        onClick={() => handleReaderZoomChange(-0.2)}
                        className="pr-btn min-h-[32px] px-2 flex items-center gap-1"
                        title="Zoom out (Ctrl + -)"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono-tabular min-w-[46px] text-center">
                        {Math.round(readerZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => handleReaderZoomChange(0.2)}
                        className="pr-btn min-h-[32px] px-2 flex items-center gap-1"
                        title="Zoom in (Ctrl + +)"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      {[1, 1.5, 2].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setReaderZoom(preset);
                            scheduleSaveProgress(file.id, { zoom: preset, touchOpenedAt: false });
                          }}
                          className={`hidden sm:inline-flex pr-btn min-h-[32px] px-2 text-[11px] font-mono-tabular ${
                            Math.abs(readerZoom - preset) < 0.05 ? 'pr-btn-accent' : ''
                          }`}
                        >
                          {Math.round(preset * 100)}%
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setImgRotation((r) => (r + 90) % 360)}
                        className="pr-btn min-h-[32px] px-2.5 flex items-center gap-1"
                        title="Rotate 90° clockwise"
                      >
                        <RotateCw className="w-3.5 h-3.5" /> Rotate
                      </button>
                      <span className="hidden lg:inline text-[10px] ml-2" style={{ color: 'var(--pr-text-muted)' }}>
                        Ctrl + Scroll to zoom · Drag to pan
                      </span>
                    </div>
                    <div
                      ref={imgStageRef}
                      data-zoom-surface="local"
                      onMouseDown={(e) => {
                        if (e.button !== 0 || readerZoom <= 1) return;
                        const el = imgStageRef.current;
                        if (!el) return;
                        imgDragOriginRef.current = {
                          x: e.clientX,
                          y: e.clientY,
                          scrollLeft: el.scrollLeft,
                          scrollTop: el.scrollTop,
                        };
                        setImgDragging(true);
                      }}
                      onMouseMove={(e) => {
                        const origin = imgDragOriginRef.current;
                        const el = imgStageRef.current;
                        if (!origin || !el) return;
                        el.scrollLeft = origin.scrollLeft - (e.clientX - origin.x);
                        el.scrollTop = origin.scrollTop - (e.clientY - origin.y);
                      }}
                      onMouseUp={() => {
                        imgDragOriginRef.current = null;
                        setImgDragging(false);
                      }}
                      onMouseLeave={() => {
                        imgDragOriginRef.current = null;
                        setImgDragging(false);
                      }}
                      className={`flex-1 overflow-auto flex items-center justify-center p-4 select-none ${
                        readerZoom > 1 ? (imgDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
                      }`}
                      style={{ backgroundColor: 'var(--pr-app-bg)' }}
                    >
                      {blobUrl ? (
                        <img
                          src={blobUrl}
                          alt={file.displayName}
                          draggable={false}
                          onError={() => {
                            setStatus('error');
                            setErrorInfo({
                              kind: 'unsupported',
                              title: 'Image could not be decoded',
                              message:
                                'This image file appears damaged or uses an unsupported encoding. You can inspect its raw bytes, save a copy, or open it in an external viewer.',
                              canUnlock: false,
                              canRetry: true,
                              canDownload: true,
                              canOpenExternal: allowExternalOpen,
                            });
                          }}
                          className="max-w-full max-h-full object-contain rounded shadow transition-transform"
                          style={{
                            transform: `scale(${readerZoom}) rotate(${imgRotation}deg)`,
                          }}
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                          <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                          <span>Loading image...</span>
                          <button
                            type="button"
                            onClick={() => {
                              abortRef.current?.abort();
                              onClose();
                            }}
                            className="pr-btn px-2.5 py-1 text-[11px]"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {readerKind === 'video' && (
                  <div
                    className="flex-1 flex items-center justify-center p-4"
                    style={{ backgroundColor: '#0A0C10' }}
                  >
                    {blobUrl ? (
                      <video
                        src={blobUrl}
                        controls
                        playsInline
                        onError={() => {
                          setStatus('error');
                          setErrorInfo({
                            kind: 'unsupported',
                            title: 'Video codec unavailable in built-in player',
                            message:
                              'This video file could not be decoded by the built-in player. Try opening it in your default system video player or saving a copy.',
                            canUnlock: false,
                            canRetry: true,
                            canDownload: true,
                            canOpenExternal: allowExternalOpen,
                          });
                        }}
                        className="max-w-full max-h-full rounded shadow-xl"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-xs text-neutral-300">
                        <Loader2 className="w-5 h-5 animate-spin text-white" />
                        <span>Loading video securely...</span>
                        <button
                          type="button"
                          onClick={() => {
                            abortRef.current?.abort();
                            onClose();
                          }}
                          className="pr-btn px-2.5 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {readerKind === 'audio' && (
                  <div
                    className="flex-1 flex flex-col items-center justify-center gap-4 p-6"
                    style={{ backgroundColor: 'var(--pr-app-bg)' }}
                  >
                    <FileAudio className="w-12 h-12 opacity-60" style={{ color: 'var(--pr-accent)' }} />
                    <div className="text-sm font-medium">{file.displayName}</div>
                    {blobUrl ? (
                      <audio
                        src={blobUrl}
                        controls
                        onError={() => {
                          setStatus('error');
                          setErrorInfo({
                            kind: 'unsupported',
                            title: 'Audio file could not be played',
                            message:
                              'This audio file is damaged or uses an unsupported codec. You can save a copy or open it in an external player.',
                            canUnlock: false,
                            canRetry: true,
                            canDownload: true,
                            canOpenExternal: allowExternalOpen,
                          });
                        }}
                        className="w-full max-w-md"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                        <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--pr-accent)' }} />
                        <span>Loading audio securely...</span>
                        <button
                          type="button"
                          onClick={() => {
                            abortRef.current?.abort();
                            onClose();
                          }}
                          className="pr-btn px-2.5 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {readerKind === 'zip' && archiveListing && (
                  <div className="flex-1 overflow-auto p-4 space-y-2" style={{ backgroundColor: 'var(--pr-app-bg)' }}>
                    <div className="text-xs font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      Archive contains {archiveListing.entryCount.toLocaleString()} entries (safe read-only listing, zero extraction)
                      {archiveListing.truncated ? ' (showing first batch)' : ''}
                    </div>
                    <div
                      className="rounded-lg border divide-y overflow-hidden"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                    >
                      {archiveListing.entries.map((entry, idx) => (
                        <div
                          key={`${entry.name}-${idx}`}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                          style={{ borderColor: 'var(--pr-border)' }}
                        >
                          <span className="truncate font-mono">{entry.name}</span>
                          <span className="font-mono-tabular shrink-0" style={{ color: 'var(--pr-text-muted)' }}>
                            {entry.isDirectory ? 'Folder' : formatFileSize(entry.uncompressedSize)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(readerKind === 'hex' || readerKind === 'unsupported') && (
                  <HexBinaryReader
                    key={`hex-${file.id}-${reloadNonce}`}
                    fileId={file.id}
                    displayName={file.displayName}
                    sizeBytes={inspectionMeta?.sizeBytes ?? file.sizeBytes}
                    allowExternalOpen={allowExternalOpen}
                    canOpenExternally={desktopExternalAvailable}
                    onDownload={() => void handleDownload()}
                    onOpenExternal={allowExternalOpen && desktopExternalAvailable ? () => void handleOpenExternal() : undefined}
                    onError={(err) => {
                      setStatus('error');
                      setErrorInfo(err);
                    }}
                  />
                )}
              </Suspense>
            </ReaderErrorBoundary>
          )}
        </div>
      </div>
    </div>
  );
};
