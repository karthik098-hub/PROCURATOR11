import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  createDefaultBlocGraphSettings,
  normalizeBlocGraphSettings,
  type BlocCamera2D,
  type BlocCamera3D,
  type BlocChartRecord,
  type BlocChartSummary,
  type BlocDocument,
  type BlocFolder,
  type BlocGraphSettings,
  type BlocPresentationPlan,
  type BlocTemplateRecord,
  type BlocViewSettings,
} from '../../shared/blocTypes';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { BlocAiPromptModal } from '../components/bloc/BlocAiPromptModal';
import { BlocEditor2D } from '../components/bloc/BlocEditor2D';
import { BlocExportModal } from '../components/bloc/BlocExportModal';
import { BlocImportModal } from '../components/bloc/BlocImportModal';
import { BlocLibraryView } from '../components/bloc/BlocLibraryView';
import { useBlocFullscreen } from '../components/bloc/useBlocFullscreen';

const LazyBlocSpace3D = React.lazy(() =>
  import('../components/bloc/BlocSpace3D').then((m) => ({ default: m.BlocSpace3D }))
);

const MAX_UNDO_STACK = 80;
const AUTOSAVE_DEBOUNCE_MS = 600;

interface PendingSavePayload {
  chartId: string;
  document: BlocDocument;
  title: string;
  description: string;
  tags: string[];
  expectedRevision: number;
}

export const BlocModule: React.FC = () => {
  const {
    currentLocation,
    updateCurrentLocation,
    toast,
    confirmDeletion,
    refreshActiveSession,
    bumpDataRevision,
    dataRevision,
    registerBeforeLockHook,
    activeSession,
  } = useProcurator();

  // Library state
  const [folders, setFolders] = useState<BlocFolder[]>([]);
  const [charts, setCharts] = useState<BlocChartSummary[]>([]);
  const [deletedCharts, setDeletedCharts] = useState<BlocChartSummary[]>([]);
  const [templates, setTemplates] = useState<BlocTemplateRecord[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('__all__');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<
    'updated_desc' | 'updated_asc' | 'title_asc' | 'title_desc' | 'created_desc'
  >('updated_desc');

  // Active chart workspace state
  const [activeChart, setActiveChart] = useState<BlocChartRecord | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartLoadError, setChartLoadError] = useState<string | null>(null);
  const [workspaceView, setWorkspaceView] = useState<'2d' | '3d'>('2d');
  const [preferredReadableMode, setPreferredReadableMode] = useState(false);
  const blocRootRef = useRef<HTMLDivElement | null>(null);
  const sharedFs = useBlocFullscreen({
    targetRef: blocRootRef,
    active: Boolean(activeChart),
  });
  const handleRequestSwitchView = useCallback(
    (nextView: '2d' | '3d', opts?: { readable?: boolean; fullscreen?: boolean }) => {
      if (typeof opts?.readable === 'boolean') {
        setPreferredReadableMode(opts.readable);
      }
      setWorkspaceView(nextView);
      if (opts?.fullscreen && !sharedFs.isFullscreen) {
        void sharedFs.enterFullscreen();
      }
    },
    [sharedFs]
  );
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; title: string }>>([]);
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const selectedEdgeId = selectedEdgeIds[0] || null;
  const setSelectedEdgeId = useCallback((id: string | null) => {
    setSelectedEdgeIds(id ? [id] : []);
  }, []);
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  const [globalGraphSettings, setGlobalGraphSettings] = useState<BlocGraphSettings>(
    createDefaultBlocGraphSettings
  );
  const [activePresentationPlan, setActivePresentationPlan] = useState<BlocPresentationPlan | null>(null);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<BlocDocument[]>([]);
  const [redoStack, setRedoStack] = useState<BlocDocument[]>([]);

  // Autosave state
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error' | 'conflict'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Modals
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importPrefill, setImportPrefill] = useState<{ rawText: string; filename: string } | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [aiPromptModalOpen, setAiPromptModalOpen] = useState(false);
  const [snapshot3DDataUrl, setSnapshot3DDataUrl] = useState<string | null>(null);

  // Refs for serialized autosave
  const activeChartRef = useRef<BlocChartRecord | null>(null);
  activeChartRef.current = activeChart;
  const saveTimerRef = useRef<number | null>(null);
  const pendingPayloadRef = useRef<PendingSavePayload | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const latestRevisionRef = useRef<number>(1);
  const lastConsumedNavKeyRef = useRef<string>('');

  // Load library folders, charts, and templates
  const loadLibrary = useCallback(async () => {
    setLibraryLoading(true);
    try {
      const folderQuery =
        selectedFolderId === '__all__'
          ? ''
          : selectedFolderId === '__favorites__'
          ? 'favorite=true'
          : selectedFolderId === '__archived__'
          ? 'archived=true'
          : selectedFolderId === '__trash__'
          ? 'deleted=true'
          : `folderId=${encodeURIComponent(selectedFolderId)}`;
      const qs = [folderQuery, `sort=${encodeURIComponent(sortBy)}`].filter(Boolean).join('&');

      const [foldersRes, chartsRes, trashRes, templatesRes] = await Promise.all([
        api.get<BlocFolder[]>('/api/bloc/folders'),
        selectedFolderId === '__trash__'
          ? Promise.resolve<BlocChartSummary[]>([])
          : api.get<BlocChartSummary[]>(`/api/bloc/charts?${qs}`),
        api.get<BlocChartSummary[]>('/api/bloc/charts?deleted=true&sort=updated_desc'),
        api.get<BlocTemplateRecord[]>('/api/bloc/templates'),
      ]);
      setFolders(foldersRes);
      if (selectedFolderId !== '__trash__') {
        setCharts(chartsRes);
      }
      setDeletedCharts(trashRes);
      setTemplates(templatesRes);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load Bloc charts.', 'error');
    } finally {
      setLibraryLoading(false);
    }
  }, [selectedFolderId, sortBy, toast]);

  useEffect(() => {
    void loadLibrary();
    void api
      .get<{ graphSettings?: BlocGraphSettings }>('/api/bloc/preferences')
      .then((res) => {
        if (res?.graphSettings) {
          setGlobalGraphSettings(normalizeBlocGraphSettings(res.graphSettings));
        }
      })
      .catch(() => {
        // Default settings remain active cleanly
      });
  }, [loadLibrary, dataRevision]);

  const viewportTimerRef = useRef<number | null>(null);
  const handlePersistViewport = useCallback(
    (patch: {
      camera2D?: BlocCamera2D;
      camera3D?: BlocCamera3D;
      graphSettings?: BlocGraphSettings;
      viewSettings?: BlocViewSettings;
    }) => {
      const curr = activeChartRef.current;
      if (!curr) return;
      setActiveChart((prev) =>
        prev && prev.id === curr.id
          ? {
              ...prev,
              document: {
                ...prev.document,
                ...(patch.camera2D ? { camera2D: patch.camera2D } : {}),
                ...(patch.camera3D ? { camera3D: patch.camera3D } : {}),
                ...(patch.graphSettings ? { graphSettings: patch.graphSettings } : {}),
                ...(patch.viewSettings ? { viewSettings: patch.viewSettings } : {}),
              },
            }
          : prev
      );
      if (viewportTimerRef.current !== null) {
        window.clearTimeout(viewportTimerRef.current);
      }
      viewportTimerRef.current = window.setTimeout(() => {
        viewportTimerRef.current = null;
        void api.patch(`/api/bloc/charts/${curr.id}/viewport`, patch).catch(() => {
          // Non-blocking lightweight viewport sync
        });
      }, 280);
    },
    []
  );

  const handleSaveGlobalGraphSettings = useCallback(
    async (next: BlocGraphSettings) => {
      const normalized = normalizeBlocGraphSettings(next);
      setGlobalGraphSettings(normalized);
      try {
        await api.put('/api/bloc/preferences', { graphSettings: normalized });
        toast('Saved Graph Settings as global default.', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not save default settings.', 'error');
      }
    },
    [toast]
  );

  // Execute one serialized save request (draining any newer pending payload after completion)
  const executePendingSave = useCallback(async (): Promise<void> => {
    if (saveInFlightRef.current) {
      return saveInFlightRef.current;
    }

    const run = async () => {
      while (pendingPayloadRef.current) {
        const payload = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        setSaveState('saving');
        setSaveError(null);
        try {
          const updated = await api.put<BlocChartRecord>(`/api/bloc/charts/${payload.chartId}`, {
            title: payload.title,
            description: payload.description,
            tags: payload.tags,
            document: payload.document,
            expectedRevision: latestRevisionRef.current,
          });
          latestRevisionRef.current = updated.revision;
          setActiveChart((prev) =>
            prev && prev.id === updated.id
              ? {
                  ...prev,
                  revision: updated.revision,
                  updatedAt: updated.updatedAt,
                  blockCount: updated.blockCount,
                  edgeCount: updated.edgeCount,
                  thumbnailSvg: updated.thumbnailSvg,
                }
              : prev
          );
          setCharts((prev) =>
            prev.map((c) =>
              c.id === updated.id
                ? {
                    ...c,
                    title: updated.title,
                    description: updated.description,
                    tags: updated.tags,
                    blockCount: updated.blockCount,
                    edgeCount: updated.edgeCount,
                    revision: updated.revision,
                    updatedAt: updated.updatedAt,
                    thumbnailSvg: updated.thumbnailSvg,
                  }
                : c
            )
          );
          if (!pendingPayloadRef.current) {
            setSaveState('saved');
          }
        } catch (err) {
          const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
          if (status === 409) {
            setSaveState('conflict');
            setSaveError('This chart was modified elsewhere. Reload the latest version to continue.');
            pendingPayloadRef.current = null;
            return;
          }
          setSaveState('error');
          setSaveError(err instanceof Error ? err.message : 'Could not save chart changes.');
          // Re-store payload so Retry can resend it
          pendingPayloadRef.current = payload;
          return;
        }
      }
    };

    const promise = run().finally(() => {
      saveInFlightRef.current = null;
    });
    saveInFlightRef.current = promise;
    return promise;
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (pendingPayloadRef.current) {
      await executePendingSave();
    } else if (saveInFlightRef.current) {
      await saveInFlightRef.current;
    }
  }, [executePendingSave]);

  const scheduleSave = useCallback(
    (chart: BlocChartRecord) => {
      pendingPayloadRef.current = {
        chartId: chart.id,
        document: chart.document,
        title: chart.title,
        description: chart.description,
        tags: chart.tags,
        expectedRevision: latestRevisionRef.current,
      };
      setSaveState('saving');
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void executePendingSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [executePendingSave]
  );

  // Flush pending save before App Lock or unmount
  useEffect(() => {
    const unregister = registerBeforeLockHook(() => flushPendingSave());
    return () => {
      unregister();
      void flushPendingSave();
    };
  }, [registerBeforeLockHook, flushPendingSave]);

  // Open a chart by ID
  const openChart = useCallback(
    async (
      chartId: string,
      opts?: {
        focusBlockId?: string | null;
        viewMode?: '2d' | '3d';
        pushBreadcrumb?: boolean;
        resetBreadcrumbs?: boolean;
        skipLocationSync?: boolean;
      }
    ) => {
      await flushPendingSave();
      setChartLoading(true);
      setChartLoadError(null);
      try {
        const record = await api.get<BlocChartRecord>(`/api/bloc/charts/${chartId}`);
        latestRevisionRef.current = record.revision;
        setActiveChart(record);
        setUndoStack([]);
        setRedoStack([]);
        setSaveState('saved');
        setSaveError(null);
        setSelectedEdgeIds([]);
        setActivePresentationPlan(null);
        setSnapshot3DDataUrl(null);
        if (opts?.viewMode) {
          setWorkspaceView(opts.viewMode);
        } else {
          setWorkspaceView('2d');
        }

        if (opts?.focusBlockId) {
          const exists = record.document.blocks.some((b) => b.id === opts.focusBlockId);
          setSelectedBlockIds(exists ? [opts.focusBlockId] : []);
          setFocusBlockId(exists ? opts.focusBlockId : null);
          if (!exists) {
            toast('Linked block was not found in this chart; opened full chart.', 'warning');
          }
        } else {
          setSelectedBlockIds([]);
          setFocusBlockId(null);
        }

        setBreadcrumbs((prev) => {
          if (opts?.resetBreadcrumbs || prev.length === 0) {
            return [{ id: record.id, title: record.title }];
          }
          const existingIdx = prev.findIndex((b) => b.id === record.id);
          if (existingIdx >= 0) {
            return prev.slice(0, existingIdx + 1).map((b, idx) =>
              idx === existingIdx ? { id: record.id, title: record.title } : b
            );
          }
          if (opts?.pushBreadcrumb) {
            return [...prev, { id: record.id, title: record.title }];
          }
          return [{ id: record.id, title: record.title }];
        });

        if (!opts?.skipLocationSync) {
          const targetBlock =
            opts?.focusBlockId
              ? record.document.blocks.find((b) => b.id === opts.focusBlockId)
              : null;
          updateCurrentLocation({
            entityId: record.id,
            label: targetBlock ? `${record.title} · ${targetBlock.title}` : record.title,
            params: {
              chartId: record.id,
              blockId: targetBlock ? targetBlock.id : null,
            },
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to open chart.';
        setChartLoadError(message);
        toast(message, 'error');
      } finally {
        setChartLoading(false);
      }
    },
    [flushPendingSave, toast, updateCurrentLocation]
  );

  // Consume deep-link navigation from Search, Quick Access, Notes, Academics, Projects, Global Create
  useEffect(() => {
    if (currentLocation.moduleId !== 'bloc') return;
    const navKey = `${currentLocation.key}|${currentLocation.entityId || ''}|${
      currentLocation.params?.chartId || ''
    }|${currentLocation.params?.blockId || ''}|${currentLocation.params?.openImport || ''}|${
      currentLocation.params?.viewMode || ''
    }`;
    if (lastConsumedNavKeyRef.current === navKey) return;
    lastConsumedNavKeyRef.current = navKey;

    if (currentLocation.params?.openImport === '1') {
      setImportPrefill(null);
      setImportModalOpen(true);
      updateCurrentLocation({
        params: { ...currentLocation.params, openImport: null },
      });
      return;
    }

    const targetChartId = currentLocation.params?.chartId || currentLocation.entityId || null;
    const targetBlockId = currentLocation.params?.blockId || null;
    const requestedView = currentLocation.params?.viewMode === '3d' ? '3d' : undefined;

    if (targetChartId) {
      if (activeChartRef.current?.id === targetChartId) {
        if (targetBlockId) {
          const exists = activeChartRef.current.document.blocks.some((b) => b.id === targetBlockId);
          setSelectedBlockIds(exists ? [targetBlockId] : []);
          setFocusBlockId(exists ? targetBlockId : null);
        }
        if (requestedView) {
          setWorkspaceView(requestedView);
        }
      } else {
        void openChart(targetChartId, {
          focusBlockId: targetBlockId,
          viewMode: requestedView,
          resetBreadcrumbs: true,
          skipLocationSync: true,
        });
      }
    }
  }, [currentLocation, openChart, updateCurrentLocation]);

  // Document change handler with Undo/Redo support
  const handleChangeDocument = useCallback(
    (nextDoc: BlocDocument, opts?: { recordUndo?: boolean }) => {
      setActiveChart((prev) => {
        if (!prev) return prev;
        const shouldRecord = opts?.recordUndo !== false;
        if (shouldRecord) {
          setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_STACK - 1)), prev.document]);
          setRedoStack([]);
        }
        const updated: BlocChartRecord = {
          ...prev,
          document: nextDoc,
          blockCount: nextDoc.blocks.length,
          edgeCount: nextDoc.edges.length,
        };
        scheduleSave(updated);
        return updated;
      });
    },
    [scheduleSave]
  );

  const handleChangeMeta = useCallback(
    (patch: { title?: string; description?: string; tags?: string[] }) => {
      setActiveChart((prev) => {
        if (!prev) return prev;
        const nextTitle = patch.title !== undefined ? patch.title : prev.title;
        const updated: BlocChartRecord = {
          ...prev,
          title: nextTitle,
          description: patch.description !== undefined ? patch.description : prev.description,
          tags: patch.tags !== undefined ? patch.tags : prev.tags,
        };
        scheduleSave(updated);
        if (patch.title !== undefined) {
          setBreadcrumbs((bc) =>
            bc.map((item) => (item.id === prev.id ? { ...item, title: nextTitle } : item))
          );
        }
        return updated;
      });
    },
    [scheduleSave]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setActiveChart((curr) => {
        if (!curr) return curr;
        setRedoStack((r) => [...r.slice(-(MAX_UNDO_STACK - 1)), curr.document]);
        const updated: BlocChartRecord = {
          ...curr,
          document: previous,
          blockCount: previous.blocks.length,
          edgeCount: previous.edges.length,
        };
        scheduleSave(updated);
        return updated;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      setActiveChart((curr) => {
        if (!curr) return curr;
        setUndoStack((u) => [...u.slice(-(MAX_UNDO_STACK - 1)), curr.document]);
        const updated: BlocChartRecord = {
          ...curr,
          document: next,
          blockCount: next.blocks.length,
          edgeCount: next.edges.length,
        };
        scheduleSave(updated);
        return updated;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleSave]);

  const handleRetrySave = useCallback(() => {
    if (!activeChartRef.current) return;
    if (!pendingPayloadRef.current) {
      pendingPayloadRef.current = {
        chartId: activeChartRef.current.id,
        document: activeChartRef.current.document,
        title: activeChartRef.current.title,
        description: activeChartRef.current.description,
        tags: activeChartRef.current.tags,
        expectedRevision: latestRevisionRef.current,
      };
    }
    void executePendingSave();
  }, [executePendingSave]);

  const handleReloadConflict = useCallback(async () => {
    const id = activeChartRef.current?.id;
    if (!id) return;
    pendingPayloadRef.current = null;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await openChart(id, { resetBreadcrumbs: false, skipLocationSync: true });
    toast('Reloaded latest chart version.', 'info');
  }, [openChart, toast]);

  const handleBackToLibrary = useCallback(async () => {
    await flushPendingSave();
    setActiveChart(null);
    setBreadcrumbs([]);
    setSelectedBlockIds([]);
    setSelectedEdgeIds([]);
    setActivePresentationPlan(null);
    setFocusBlockId(null);
    setWorkspaceView('2d');
    updateCurrentLocation({
      entityId: null,
      label: 'Bloc',
      params: { chartId: null, blockId: null },
    });
    void loadLibrary();
  }, [flushPendingSave, loadLibrary, updateCurrentLocation]);

  // Library CRUD callbacks
  const handleCreateBlankChart = useCallback(
    async (folderId?: string | null) => {
      try {
        const created = await api.post<BlocChartRecord>('/api/bloc/charts', {
          title: 'Untitled Chart',
          folderId: folderId || null,
        });
        bumpDataRevision();
        await openChart(created.id, { resetBreadcrumbs: true });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not create chart.', 'error');
      }
    },
    [bumpDataRevision, openChart, toast]
  );

  const handleCreateFromTemplate = useCallback(
    async (templateId: string, folderId?: string | null) => {
      try {
        const tpl = templates.find((t) => t.id === templateId);
        const created = await api.post<BlocChartRecord>('/api/bloc/charts', {
          title: tpl ? tpl.name : 'New Chart',
          folderId: folderId || null,
          templateId,
        });
        bumpDataRevision();
        await openChart(created.id, { resetBreadcrumbs: true });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not create chart from template.', 'error');
      }
    },
    [bumpDataRevision, openChart, templates, toast]
  );

  const handleRenameChart = useCallback(
    async (chartId: string, title: string) => {
      try {
        await api.put(`/api/bloc/charts/${chartId}`, { title });
        bumpDataRevision();
        await loadLibrary();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Rename failed.', 'error');
      }
    },
    [bumpDataRevision, loadLibrary, toast]
  );

  const handleMoveChart = useCallback(
    async (chartId: string, folderId: string | null) => {
      try {
        await api.put(`/api/bloc/charts/${chartId}`, { folderId });
        bumpDataRevision();
        await loadLibrary();
        toast('Chart moved.', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Move failed.', 'error');
      }
    },
    [bumpDataRevision, loadLibrary, toast]
  );

  const handleDuplicateChart = useCallback(
    async (chartId: string) => {
      try {
        const copy = await api.post<BlocChartRecord>(`/api/bloc/charts/${chartId}/duplicate`, {});
        bumpDataRevision();
        await loadLibrary();
        toast(`Duplicated "${copy.title}".`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Duplicate failed.', 'error');
      }
    },
    [bumpDataRevision, loadLibrary, toast]
  );

  const handleToggleFavorite = useCallback(
    async (chartId: string, next: boolean) => {
      try {
        await api.put(`/api/bloc/charts/${chartId}`, { isFavorite: next });
        await loadLibrary();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not update favourite.', 'error');
      }
    },
    [loadLibrary, toast]
  );

  const handleToggleArchive = useCallback(
    async (chartId: string, next: boolean) => {
      try {
        await api.put(`/api/bloc/charts/${chartId}`, { isArchived: next });
        await loadLibrary();
        toast(next ? 'Chart archived.' : 'Chart unarchived.', 'info');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not update archive status.', 'error');
      }
    },
    [loadLibrary, toast]
  );

  const handleTrashChart = useCallback(
    async (chartId: string) => {
      const target = charts.find((c) => c.id === chartId);
      const decision = await confirmDeletion({
        title: 'Move chart to Trash?',
        items: [{ name: target?.title || 'Chart', kind: 'Bloc Chart' }],
        allowSoftDelete: true,
        allowPermanentDelete: true,
        defaultMode: 'soft',
        reversibleNote: 'Charts in Trash can be restored anytime from the Trash view or Recycle Bin.',
      });
      if (decision === 'cancel') return;
      try {
        if (decision === 'permanent') {
          await api.del(`/api/bloc/charts/${chartId}?permanent=true`);
          toast('Chart permanently deleted.', 'info');
        } else {
          await api.del(`/api/bloc/charts/${chartId}`);
          toast('Chart moved to Trash.', 'info');
        }
        bumpDataRevision();
        await loadLibrary();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Delete failed.', 'error');
      }
    },
    [bumpDataRevision, charts, confirmDeletion, loadLibrary, toast]
  );

  const handleRestoreChart = useCallback(
    async (chartId: string) => {
      try {
        await api.post(`/api/bloc/charts/${chartId}/restore`, {});
        bumpDataRevision();
        await loadLibrary();
        toast('Chart restored.', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Restore failed.', 'error');
      }
    },
    [bumpDataRevision, loadLibrary, toast]
  );

  const handlePermanentDeleteChart = useCallback(
    async (chartId: string) => {
      const target = deletedCharts.find((c) => c.id === chartId);
      const decision = await confirmDeletion({
        title: 'Permanently delete chart?',
        items: [{ name: target?.title || 'Chart', kind: 'Bloc Chart' }],
        allowSoftDelete: false,
        allowPermanentDelete: true,
        requireStrongConfirmForPermanent: true,
        defaultMode: 'permanent',
        consequences: ['All blocks, arrows, snapshots, and chart metadata will be permanently removed.'],
      });
      if (decision !== 'permanent') return;
      try {
        await api.del(`/api/bloc/charts/${chartId}?permanent=true`);
        bumpDataRevision();
        await loadLibrary();
        toast('Chart permanently deleted.', 'info');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Permanent delete failed.', 'error');
      }
    },
    [bumpDataRevision, confirmDeletion, deletedCharts, loadLibrary, toast]
  );

  const handleCreateFolder = useCallback(
    async (name: string) => {
      try {
        const folder = await api.post<BlocFolder>('/api/bloc/folders', { name });
        await loadLibrary();
        setSelectedFolderId(folder.id);
        toast(`Folder "${folder.name}" created.`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not create folder.', 'error');
      }
    },
    [loadLibrary, toast]
  );

  const handleRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      try {
        await api.put(`/api/bloc/folders/${folderId}`, { name });
        await loadLibrary();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not rename folder.', 'error');
      }
    },
    [loadLibrary, toast]
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      const target = folders.find((f) => f.id === folderId);
      const decision = await confirmDeletion({
        title: 'Delete folder?',
        items: [{ name: target?.name || 'Folder', kind: 'Bloc Folder' }],
        consequences: ['Charts inside this folder will be moved to All Charts (not deleted).'],
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (decision === 'cancel') return;
      try {
        await api.del(`/api/bloc/folders/${folderId}`);
        if (selectedFolderId === folderId) {
          setSelectedFolderId('__all__');
        }
        await loadLibrary();
        toast('Folder removed.', 'info');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not delete folder.', 'error');
      }
    },
    [confirmDeletion, folders, loadLibrary, selectedFolderId, toast]
  );

  // Activity Timer integration
  const handleStartActivityTimer = useCallback(async () => {
    const chart = activeChartRef.current;
    if (!chart) return;
    if (activeSession) {
      toast('An activity timer session is already running.', 'warning');
      return;
    }
    try {
      await api.post('/api/sessions/start', {
        title: `Bloc: ${chart.title}`,
        subtitle: 'Visual Diagramming & Study',
        category: 'Study',
        trackedWorkKind: 'study',
        description: `Working on Bloc chart "${chart.title}"`,
      });
      await refreshActiveSession();
      toast(`Started Activity Timer for "${chart.title}".`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start activity timer.', 'error');
    }
  }, [activeSession, refreshActiveSession, toast]);

  // Subchart navigation with cycle guard
  const handleOpenSubchart = useCallback(
    (subchartId: string) => {
      if (!subchartId) return;
      if (activeChartRef.current?.id === subchartId) {
        toast('This block links to the current chart.', 'info');
        return;
      }
      const alreadyInPath = breadcrumbs.some((b) => b.id === subchartId);
      if (alreadyInPath) {
        toast('Returned to parent chart in breadcrumb chain.', 'info');
      }
      void openChart(subchartId, { pushBreadcrumb: true });
    },
    [breadcrumbs, openChart, toast]
  );

  const handleNavigateBreadcrumb = useCallback(
    (chartId: string) => {
      void openChart(chartId, { pushBreadcrumb: false });
    },
    [openChart]
  );

  // All non-deleted charts for subchart linking
  const allActiveCharts = useMemo(() => {
    if (selectedFolderId === '__all__' || selectedFolderId === '__favorites__' || selectedFolderId === '__archived__') {
      return charts;
    }
    return charts;
  }, [charts, selectedFolderId]);

  return (
    <div
      ref={blocRootRef}
      className={`flex flex-col min-h-0 bg-[var(--pr-app-bg)] text-[var(--pr-text-primary)] ${
        sharedFs.isFullscreen ? 'fixed inset-0 z-[60]' : 'h-full'
      }`}
    >
      {chartLoading ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--pr-accent)]" />
          <p className="text-sm text-[var(--pr-text-secondary)]">Opening chart…</p>
        </div>
      ) : chartLoadError && !activeChart ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangle className="w-8 h-8 text-[var(--pr-error)]" />
          <p className="text-sm font-semibold text-[var(--pr-heading)]">{chartLoadError}</p>
          <button
            type="button"
            onClick={() => {
              setChartLoadError(null);
              void handleBackToLibrary();
            }}
            className="px-3 py-1.5 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer"
          >
            Back to Charts
          </button>
        </div>
      ) : activeChart ? (
        workspaceView === '3d' ? (
          <Suspense
            fallback={
              <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-[var(--pr-app-bg)]">
                <Loader2 className="w-7 h-7 animate-spin text-[var(--pr-accent)]" />
                <p className="text-sm text-[var(--pr-text-secondary)]">Loading 3D Space…</p>
              </div>
            }
          >
            <LazyBlocSpace3D
              chart={activeChart}
              saveState={saveState}
              selectedBlockIds={selectedBlockIds}
              selectedEdgeIds={selectedEdgeIds}
              selectedEdgeId={selectedEdgeId}
              globalGraphSettings={globalGraphSettings}
              activePresentationPlan={activePresentationPlan}
              onSelectBlocks={setSelectedBlockIds}
              onSelectEdges={setSelectedEdgeIds}
              onSelectEdge={setSelectedEdgeId}
              onChangeDocument={handleChangeDocument}
              onPersistViewport={handlePersistViewport}
              onSaveGlobalGraphSettings={handleSaveGlobalGraphSettings}
              onChangePresentationPlan={(nextPlan) => {
                setActivePresentationPlan(nextPlan);
                if (nextPlan && nextPlan.mode !== '3d') {
                  setWorkspaceView('2d');
                }
              }}
              onBackTo2D={() => handleRequestSwitchView('2d', { readable: preferredReadableMode, fullscreen: sharedFs.isFullscreen })}
              onBackToLibrary={() => {
                if (sharedFs.isFullscreen) void sharedFs.exitFullscreen();
                void handleBackToLibrary();
              }}
              onOpenExport={(dataUrl) => {
                setSnapshot3DDataUrl(dataUrl || null);
                setExportModalOpen(true);
              }}
              onToast={toast}
              initialReadableMode={preferredReadableMode}
              fullscreenController={sharedFs}
              onRequestSwitchView={handleRequestSwitchView}
            />
          </Suspense>
        ) : (
          <BlocEditor2D
            chart={activeChart}
            allCharts={allActiveCharts}
            breadcrumbs={breadcrumbs}
            saveState={saveState}
            saveError={saveError}
            selectedBlockIds={selectedBlockIds}
            selectedEdgeIds={selectedEdgeIds}
            selectedEdgeId={selectedEdgeId}
            focusBlockId={focusBlockId}
            globalGraphSettings={globalGraphSettings}
            activePresentationPlan={activePresentationPlan}
            onSelectBlocks={(ids) => {
              setSelectedBlockIds(ids);
              if (ids.length === 1 && activeChart) {
                const blk = activeChart.document.blocks.find((b) => b.id === ids[0]);
                if (blk) {
                  updateCurrentLocation({
                    entityId: activeChart.id,
                    label: `${activeChart.title} · ${blk.title}`,
                    params: { chartId: activeChart.id, blockId: blk.id },
                  });
                }
              }
            }}
            onSelectEdges={setSelectedEdgeIds}
            onSelectEdge={setSelectedEdgeId}
            onChangeDocument={handleChangeDocument}
            onPersistViewport={handlePersistViewport}
            onSaveGlobalGraphSettings={handleSaveGlobalGraphSettings}
            onChangeMeta={handleChangeMeta}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            onRetrySave={handleRetrySave}
            onReloadConflict={() => void handleReloadConflict()}
            onBackToLibrary={() => void handleBackToLibrary()}
            onOpenSubchart={handleOpenSubchart}
            onNavigateBreadcrumb={handleNavigateBreadcrumb}
            onSwitchTo3D={() => handleRequestSwitchView('3d', { readable: preferredReadableMode, fullscreen: sharedFs.isFullscreen })}
            onStartPresentationPlan={(plan) => {
              setActivePresentationPlan(plan);
              if (plan.mode === '3d') {
                setWorkspaceView('3d');
              }
            }}
            onExitPresentation={() => setActivePresentationPlan(null)}
            onOpenExport={() => {
              setSnapshot3DDataUrl(null);
              setExportModalOpen(true);
            }}
            onOpenAiPrompt={() => setAiPromptModalOpen(true)}
            onStartActivityTimer={() => void handleStartActivityTimer()}
            onToast={toast}
            initialReadableMode={preferredReadableMode}
            fullscreenController={sharedFs}
            onRequestSwitchView={handleRequestSwitchView}
          />
        )
      ) : (
        <BlocLibraryView
          charts={charts}
          deletedCharts={deletedCharts}
          folders={folders}
          templates={templates}
          loading={libraryLoading}
          selectedFolderId={selectedFolderId}
          onSelectFolder={setSelectedFolderId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sortBy={sortBy}
          onSortChange={setSortBy}
          onOpenChart={(id) => void openChart(id, { resetBreadcrumbs: true })}
          onCreateBlankChart={(folderId) => void handleCreateBlankChart(folderId)}
          onCreateFromTemplate={(tplId, folderId) => void handleCreateFromTemplate(tplId, folderId)}
          onOpenImport={(prefill) => {
            setImportPrefill(prefill || null);
            setImportModalOpen(true);
          }}
          onOpenAiPrompt={() => setAiPromptModalOpen(true)}
          onRenameChart={(id, title) => void handleRenameChart(id, title)}
          onMoveChart={(id, folderId) => void handleMoveChart(id, folderId)}
          onDuplicateChart={(id) => void handleDuplicateChart(id)}
          onToggleFavorite={(id, next) => void handleToggleFavorite(id, next)}
          onToggleArchive={(id, next) => void handleToggleArchive(id, next)}
          onTrashChart={(id) => void handleTrashChart(id)}
          onRestoreChart={(id) => void handleRestoreChart(id)}
          onPermanentDeleteChart={(id) => void handlePermanentDeleteChart(id)}
          onCreateFolder={(name) => void handleCreateFolder(name)}
          onRenameFolder={(id, name) => void handleRenameFolder(id, name)}
          onDeleteFolder={(id) => void handleDeleteFolder(id)}
        />
      )}

      {/* Import Modal */}
      <BlocImportModal
        open={importModalOpen}
        onClose={() => {
          setImportModalOpen(false);
          setImportPrefill(null);
        }}
        folders={folders}
        defaultFolderId={selectedFolderId.startsWith('__') ? null : selectedFolderId}
        initialRawText={importPrefill?.rawText || ''}
        initialFilename={importPrefill?.filename || ''}
        onImported={(imported) => {
          setImportModalOpen(false);
          setImportPrefill(null);
          bumpDataRevision();
          void openChart(imported.id, { resetBreadcrumbs: true });
        }}
        onOpenAiPrompt={() => {
          setImportModalOpen(false);
          setAiPromptModalOpen(true);
        }}
        onToast={toast}
      />

      {/* Export Modal */}
      {activeChart && (
        <BlocExportModal
          open={exportModalOpen}
          onClose={() => setExportModalOpen(false)}
          chart={activeChart}
          selectedBlockIds={selectedBlockIds}
          snapshot3DDataUrl={snapshot3DDataUrl}
          onToast={toast}
        />
      )}

      {/* Copy AI Prompt Modal */}
      <BlocAiPromptModal
        open={aiPromptModalOpen}
        onClose={() => setAiPromptModalOpen(false)}
        initialTopic={activeChart?.title || ''}
        onToast={toast}
      />
    </div>
  );
};

export default BlocModule;
