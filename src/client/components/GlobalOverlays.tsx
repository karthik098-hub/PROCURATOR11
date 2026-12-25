import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  CheckSquare,
  Clipboard as ClipboardIcon,
  Clock,
  Copy,
  File as FileIcon,
  FileText,
  Folder,
  FolderInput,
  History,
  Info,
  Landmark,
  Pin,
  Plus,
  Receipt,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Tag,
  Trash2,
  Undo2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { rupeesToPaise, todayLocalDate } from '../../shared/domainLogic';
import type {
  CategoryScope,
  ChangeHistoryItem,
  ModuleId,
  MoneyAccount,
  RecycleBinDestinationOption,
  RecycleBinItem,
  RecycleBinRestoreConflict,
} from '../../shared/types';
import { api, ApiHttpError } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { AdvancedSearchModal } from './AdvancedSearchModal';
import { GlobalSearchPalette } from './GlobalSearchPalette';

const LazyAuthenticatedFileViewerModal = lazy(() =>
  import('./AuthenticatedFileViewerModal').then((m) => ({ default: m.AuthenticatedFileViewerModal }))
);
import { OperationProgressTray } from './OperationProgressTray';
import { UniversalConfirmModal } from './UniversalConfirmModal';

const QUICK_CREATE_TYPES = [
  'Task',
  'Activity',
  'Note',
  'Chart',
  'Import Chart',
  'Reminder',
  'Event',
  'Project',
  'Expense',
  'Resource',
  'Activity Log',
  'Component',
  'Skill/Book',
  'Revision',
] as const;

function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GlobalOverlays: React.FC = () => {
  const {
    navigate,
    bumpDataRevision,
    preferences,
    toast,
    toasts,
    dismissToast,
    searchPreviewFile,
    setSearchPreviewFile,
    lockApp,
    quickCreateOpen,
    setQuickCreateOpen,
    quickCreateInitialType,
    clipboardOpen,
    setClipboardOpen,
    clipboard,
    pushClipboard,
    refreshClipboard,
    notificationsOpen,
    setNotificationsOpen,
    notifications,
    refreshNotifications,
    recycleBinOpen,
    setRecycleBinOpen,
    historyOpen,
    setHistoryOpen,
    getCategoriesForScope,
    refreshCategories,
    studySections,
    activityCategories,
    confirmUnsavedChanges,
    activeUniversalConfirm,
  } = useProcurator();

  // --- Quick Create state ---
  const [qcType, setQcType] = useState<string>('Task');
  const [qcTitle, setQcTitle] = useState('');
  const [qcExtra, setQcExtra] = useState('');
  const [qcDate, setQcDate] = useState(todayLocalDate());
  const [qcTime, setQcTime] = useState('09:00');
  const [qcNumber, setQcNumber] = useState('');
  const [qcCategory, setQcCategory] = useState('');
  const [qcActCatId, setQcActCatId] = useState('act-cat-study');
  const [qcActSubId, setQcActSubId] = useState('');
  const [qcAccountId, setQcAccountId] = useState('');
  const [qcPaymentMethod, setQcPaymentMethod] = useState('');
  const [qcSectionId, setQcSectionId] = useState('');
  const [qcAccounts, setQcAccounts] = useState<MoneyAccount[]>([]);
  const [qcSaving, setQcSaving] = useState(false);

  const qcActiveActivityParents = useMemo(
    () =>
      activityCategories
        .filter((c) => !c.parentId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories]
  );

  const qcActivitySubcategories = useMemo(
    () =>
      activityCategories
        .filter((c) => c.parentId === qcActCatId && !c.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [activityCategories, qcActCatId]
  );

  const qcScopeForType = (t: string): CategoryScope | null => {
    switch (t) {
      case 'Activity':
        return 'learning';
      case 'Project':
        return 'project';
      case 'Expense':
        return 'expense';
      case 'Resource':
        return 'resources';
      case 'Component':
        return 'inventory';
      case 'Skill/Book':
        return 'other-skills';
      default:
        return null;
    }
  };

  const qcScopedCategories = useMemo(() => {
    const scope = qcScopeForType(qcType);
    return scope ? getCategoriesForScope(scope) : [];
  }, [qcType, getCategoriesForScope]);

  const qcPaymentMethods = useMemo(
    () => getCategoriesForScope('payment_method'),
    [getCategoriesForScope]
  );

  useEffect(() => {
    if (quickCreateOpen) {
      const normalizedInit = quickCreateInitialType === 'Study Log' ? 'Activity Log' : quickCreateInitialType || 'Task';
      setQcType(normalizedInit);
      setQcTitle('');
      setQcExtra('');
      setQcDate(todayLocalDate());
      setQcNumber('');
      setQcActCatId(qcActiveActivityParents[0]?.id || 'act-cat-study');
      setQcActSubId('');
      const firstActiveSec = studySections.find((s) => !s.archived);
      setQcSectionId(firstActiveSec?.id || '');
      api
        .get<MoneyAccount[]>('/api/money/accounts?includeArchived=false')
        .then((accs) => {
          setQcAccounts(accs);
          setQcAccountId(accs[0]?.id || '');
        })
        .catch(() => {});
    }
  }, [quickCreateOpen, quickCreateInitialType, studySections, qcActiveActivityParents]);

  useEffect(() => {
    if (qcScopedCategories.length > 0) {
      if (!qcScopedCategories.some((c) => c.name === qcCategory)) {
        setQcCategory(qcScopedCategories[0].name);
      }
    } else {
      setQcCategory('');
    }
  }, [qcType, qcScopedCategories, qcCategory]);

  useEffect(() => {
    if (qcPaymentMethods.length > 0 && !qcPaymentMethods.some((c) => c.name === qcPaymentMethod)) {
      setQcPaymentMethod(qcPaymentMethods[0].name);
    }
  }, [qcPaymentMethods, qcPaymentMethod]);

  const qcHasUnsavedInput = Boolean(qcTitle.trim() || qcExtra.trim() || qcNumber.trim());

  const submitQuickCreateData = async (): Promise<boolean> => {
    if (!qcTitle.trim()) return false;
    setQcSaving(true);
    try {
      let createdId: string | null = null;
      let destModule: ModuleId | null = null;
      const selectedCatRec = qcScopedCategories.find((c) => c.name === qcCategory) || qcScopedCategories[0];
      const resolvedCatName = selectedCatRec?.name || qcCategory || 'Uncategorized';
      const resolvedCatId = selectedCatRec?.id || null;

      if (qcType === 'Task') {
        const res = await api.post<{ id: string }>('/api/tasks', { title: qcTitle, dueDate: qcDate || null });
        createdId = res.id;
        destModule = 'home';
      } else if (qcType === 'Activity') {
        const res = await api.post<{ id: string }>('/api/planner/activities', {
          title: qcTitle,
          date: qcDate || null,
          startTime: qcTime || null,
          plannedDurationMin: Number(qcNumber || 45),
          category: resolvedCatName,
          activityCategoryId: qcActCatId || null,
          activitySubcategoryId: qcActSubId || null,
        });
        createdId = res.id;
        destModule = 'planner';
      } else if (qcType === 'Note') {
        const res = await api.post<{ id: string }>('/api/notes', { title: qcTitle });
        createdId = res.id;
        destModule = 'notes';
      } else if (qcType === 'Chart') {
        const res = await api.post<{ id: string }>('/api/bloc/charts', {
          title: qcTitle,
          description: qcExtra || '',
        });
        createdId = res.id;
        destModule = 'bloc';
      } else if (qcType === 'Import Chart') {
        setQuickCreateOpen(false);
        navigate('bloc', { label: 'Bloc', params: { openImport: '1' } });
        return true;
      } else if (qcType === 'Reminder') {
        await api.post('/api/reminders', { title: qcTitle, date: qcDate, time: qcTime, recurrence: 'once' });
        destModule = 'home';
      } else if (qcType === 'Event') {
        await api.post('/api/events', { name: qcTitle, date: qcDate, startTime: qcTime, description: qcExtra });
        destModule = 'home';
      } else if (qcType === 'Project') {
        const res = await api.post<{ id: string }>('/api/projects', {
          title: qcTitle,
          objective: qcExtra,
          category: resolvedCatName,
          categoryId: resolvedCatId,
        });
        createdId = res.id;
        destModule = 'projects';
      } else if (qcType === 'Expense') {
        await api.post('/api/money/transactions', {
          txType: 'expense',
          description: qcTitle,
          amountPaise: rupeesToPaise(qcNumber || '0'),
          date: qcDate,
          category: resolvedCatName,
          categoryId: resolvedCatId,
          accountId: qcAccountId || null,
          paymentMethod: qcPaymentMethod || qcPaymentMethods[0]?.name || 'Other',
        });
        destModule = 'money-manager';
      } else if (qcType === 'Resource') {
        await api.post('/api/resources', {
          title: qcTitle,
          url: qcExtra || 'https://example.com',
          category: resolvedCatName,
          categoryId: resolvedCatId,
        });
        destModule = 'resources';
      } else if (qcType === 'Activity Log' || qcType === 'Study Log') {
        const sec = studySections.find((s) => s.id === qcSectionId);
        const chosenActCat = activityCategories.find((c) => c.id === qcActCatId);
        await api.post('/api/study-sessions', {
          activityCategoryId: qcActCatId || 'act-cat-study',
          activitySubcategoryId: qcActSubId || null,
          subjectName: qcTitle,
          topicName: qcExtra,
          description: qcExtra,
          date: qcDate,
          durationSec: Math.max(60, Number(qcNumber || 30) * 60),
          sectionId: sec?.id || null,
          scope:
            chosenActCat?.relationshipType === 'project'
              ? 'project'
              : sec?.internalKey || sec?.id || 'semester',
        });
        destModule = 'study-log';
      } else if (qcType === 'Component') {
        await api.post('/api/inventory', {
          name: qcTitle,
          category: resolvedCatName,
          categoryId: resolvedCatId,
          quantity: Number(qcNumber || 1),
          storageLocation: qcExtra,
        });
        destModule = 'tools-components';
      } else if (qcType === 'Skill/Book') {
        const isBook = selectedCatRec?.internalKey === 'books' || /book/i.test(resolvedCatName);
        await api.post('/api/learning-items', {
          title: qcTitle,
          type: isBook ? 'book' : 'skill',
          category: resolvedCatName,
          categoryId: resolvedCatId,
          currentTopicOrChapter: qcExtra,
        });
        destModule = 'other-skills';
      } else if (qcType === 'Revision') {
        const sec = studySections.find((s) => s.id === qcSectionId);
        await api.post('/api/revisions', {
          topicName: qcTitle,
          subjectName: qcExtra,
          firstStudiedDate: qcDate,
          sectionId: sec?.id || null,
          scope: sec?.internalKey || sec?.id || 'semester',
        });
        destModule = 'revision-review';
      }

      bumpDataRevision();
      setQuickCreateOpen(false);
      toast(`Created ${qcType}: "${qcTitle}"`, 'success');
      if ((qcType === 'Note' || qcType === 'Chart') && createdId && destModule) {
        navigate(destModule, {
          entityId: createdId,
          label: qcTitle,
          params: qcType === 'Chart' ? { chartId: createdId } : undefined,
        });
      }
      return true;
    } catch (err) {
      toast(String(err), 'error');
      return false;
    } finally {
      setQcSaving(false);
    }
  };

  const handleQuickCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitQuickCreateData();
  };

  const handleCloseQuickCreate = useCallback(async () => {
    if (!qcHasUnsavedInput) {
      setQuickCreateOpen(false);
      return;
    }
    const decision = await confirmUnsavedChanges({
      title: `Discard unsaved ${qcType}?`,
      message: 'You have unsaved fields in Quick Create. What would you like to do?',
      saveLabel: qcTitle.trim() ? 'Save & Continue' : undefined,
    });
    if (decision === 'discard') {
      setQuickCreateOpen(false);
    } else if (decision === 'save') {
      if (!qcTitle.trim()) {
        toast('Please enter a title before saving.', 'warning');
        return;
      }
      await submitQuickCreateData();
    }
  }, [qcHasUnsavedInput, qcType, qcTitle, confirmUnsavedChanges, setQuickCreateOpen, toast]);

  // --- Clipboard local state ---
  const [clipSearch, setClipSearch] = useState('');
  const [clipNewText, setClipNewText] = useState('');

  // --- Notification filter ---
  const [notifTab, setNotifTab] = useState<'all' | 'unread' | 'snoozed'>('all');

  // --- Central Recycle Bin state ---
  const [binItems, setBinItems] = useState<RecycleBinItem[]>([]);
  const [binSearch, setBinSearch] = useState('');
  const [binModuleFilter, setBinModuleFilter] = useState('all');
  const [binKindFilter, setBinKindFilter] = useState<'all' | 'file' | 'folder' | 'note' | 'record'>('all');
  const [binSort, setBinSort] = useState<'newest' | 'oldest' | 'title' | 'size' | 'module'>('newest');
  const [selectedBinKeys, setSelectedBinKeys] = useState<Set<string>>(new Set());
  const [confirmPermDeleteItems, setConfirmPermDeleteItems] = useState<RecycleBinItem[] | null>(null);
  const [confirmEmptyBin, setConfirmEmptyBin] = useState(false);

  // Restore conflict & custom destination modals
  const [restoreConflict, setRestoreConflict] = useState<{
    item: RecycleBinItem;
    conflict: RecycleBinRestoreConflict;
    targetFolderId?: string | null;
    restoreParent?: boolean;
  } | null>(null);
  const [customRenameVal, setCustomRenameVal] = useState('');
  const [chooseDestModal, setChooseDestModal] = useState<{
    item: RecycleBinItem;
    destinations: RecycleBinDestinationOption[];
    selectedDestId: string;
  } | null>(null);

  const loadBinItems = useCallback(async () => {
    try {
      const items = await api.get<RecycleBinItem[]>('/api/bin');
      setBinItems(items);
      setSelectedBinKeys(new Set());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (recycleBinOpen) {
      void loadBinItems();
    }
  }, [recycleBinOpen, loadBinItems]);

  const binModules = useMemo(() => {
    const set = new Set<string>();
    for (const item of binItems) {
      set.add(item.sourceModule || item.originalLocation.split(' / ')[0] || 'Workspace');
    }
    return Array.from(set).sort();
  }, [binItems]);

  const filteredBinItems = useMemo(() => {
    const q = binSearch.trim().toLowerCase();
    const list = binItems.filter((item) => {
      if (binModuleFilter !== 'all') {
        const mod = item.sourceModule || item.originalLocation.split(' / ')[0] || 'Workspace';
        if (mod !== binModuleFilter) return false;
      }
      if (binKindFilter !== 'all' && (item.itemKind || 'record') !== binKindFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.originalLocation} ${item.sourceModule || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (binSort === 'newest') return b.deletedAt.localeCompare(a.deletedAt);
      if (binSort === 'oldest') return a.deletedAt.localeCompare(b.deletedAt);
      if (binSort === 'title') return a.title.localeCompare(b.title);
      if (binSort === 'size') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      return (a.sourceModule || a.originalLocation).localeCompare(b.sourceModule || b.originalLocation);
    });
    return list;
  }, [binItems, binSearch, binModuleFilter, binKindFilter, binSort]);

  const binKey = (item: RecycleBinItem) => `${item.entityType}:${item.id}`;
  const selectedBinItems = useMemo(
    () => filteredBinItems.filter((i) => selectedBinKeys.has(binKey(i))),
    [filteredBinItems, selectedBinKeys]
  );
  const selectedBinBytes = useMemo(
    () => selectedBinItems.reduce((acc, it) => acc + (typeof it.sizeBytes === 'number' && it.sizeBytes > 0 ? it.sizeBytes : 0), 0),
    [selectedBinItems]
  );

  const attemptRestoreItem = async (
    item: RecycleBinItem,
    opts?: {
      targetFolderId?: string | null;
      restoreParent?: boolean;
      conflictPolicy?: 'keep_both' | 'rename';
      journalPolicy?: 'restore_unmodified_only' | 'force_reattach_all' | 'category_only';
      newName?: string;
    }
  ) => {
    try {
      const res = await api.post<{ restored: boolean; restoredTitle?: string; restoredCount?: number }>('/api/bin/restore', {
        entityType: item.entityType,
        id: item.id,
        ...opts,
      });
      setRestoreConflict(null);
      setChooseDestModal(null);
      await loadBinItems();
      await refreshCategories();
      bumpDataRevision();
      const restoredName = res.restoredTitle || item.title;
      toast(
        res.restoredCount && res.restoredCount > 1
          ? `Restored "${restoredName}" and ${res.restoredCount - 1} related item${res.restoredCount - 1 === 1 ? '' : 's'}`
          : `Restored "${restoredName}"`,
        'success'
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 409 && err.payload) {
        const conflict = err.payload as unknown as RecycleBinRestoreConflict;
        if (
          conflict.error === 'PARENT_DELETED' ||
          conflict.error === 'NAME_CONFLICT' ||
          conflict.error === 'JOURNAL_CONFLICT'
        ) {
          setCustomRenameVal(conflict.suggestedName || `${item.title} (Restored)`);
          setRestoreConflict({
            item,
            conflict,
            targetFolderId: opts?.targetFolderId,
            restoreParent: opts?.restoreParent,
          });
          return;
        }
      }
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const openChooseDestinationForItem = async (item: RecycleBinItem) => {
    const destinations: RecycleBinDestinationOption[] = [{ id: null, label: 'Root (Top Level)' }];
    try {
      if (item.entityType === 'note' || item.entityType === 'note_folder') {
        const folders = await api.get<Array<{ id: string; name: string }>>('/api/notes/folders');
        for (const f of folders) {
          if (f.id !== item.id) destinations.push({ id: f.id, label: f.name });
        }
      } else if (
        (item.entityType === 'file' || item.entityType === 'managed_folder') &&
        item.ownerType &&
        item.ownerId &&
        item.category
      ) {
        const qs = new URLSearchParams({ ownerType: item.ownerType, ownerId: item.ownerId, category: item.category });
        const data = await api.get<{ folders: Array<{ id: string; name: string }> }>(`/api/files?${qs}`);
        for (const f of data.folders) {
          if (f.id !== item.id) destinations.push({ id: f.id, label: f.name });
        }
      }
    } catch {
      // Fallback to root destination only
    }
    setChooseDestModal({ item, destinations, selectedDestId: '' });
  };

  const handleBulkRestoreSelected = async () => {
    if (selectedBinItems.length === 0) return;
    let restored = 0;
    let firstConflictItem: RecycleBinItem | null = null;
    for (const item of selectedBinItems) {
      try {
        await api.post('/api/bin/restore', { entityType: item.entityType, id: item.id });
        restored += 1;
      } catch (err) {
        if (!firstConflictItem && err instanceof ApiHttpError && err.status === 409) {
          firstConflictItem = item;
        }
      }
    }
    await loadBinItems();
    await refreshCategories();
    bumpDataRevision();
    if (restored > 0) {
      toast(`Restored ${restored} item${restored === 1 ? '' : 's'}`, 'success');
    }
    if (firstConflictItem) {
      void attemptRestoreItem(firstConflictItem);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!confirmPermDeleteItems || confirmPermDeleteItems.length === 0) return;
    try {
      await api.post('/api/bin/permanent-delete', {
        items: confirmPermDeleteItems.map((i) => ({ entityType: i.entityType, id: i.id })),
      });
      const count = confirmPermDeleteItems.length;
      setConfirmPermDeleteItems(null);
      await loadBinItems();
      await refreshCategories();
      bumpDataRevision();
      toast(`Permanently deleted ${count} item${count === 1 ? '' : 's'}`, 'warning');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleConfirmEmptyBin = async () => {
    try {
      const res = await api.post<{ deletedCount: number }>('/api/bin/empty', { confirm: true });
      setConfirmEmptyBin(false);
      await loadBinItems();
      await refreshCategories();
      bumpDataRevision();
      toast(`Emptied Recycle Bin (${res.deletedCount} items removed)`, 'warning');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // --- Change History state ---
  const [historyItems, setHistoryItems] = useState<ChangeHistoryItem[]>([]);
  useEffect(() => {
    if (historyOpen) {
      api.get<ChangeHistoryItem[]>('/api/history').then(setHistoryItems).catch(() => {});
    }
  }, [historyOpen]);

  const handleUndo = async (historyId: string) => {
    try {
      const res = await api.post<{ message?: string }>(`/api/history/${historyId}/undo`);
      await refreshCategories();
      bumpDataRevision();
      toast(res.message || 'Reverted operation', 'info', { redoHistoryId: historyId });
      if (historyOpen) {
        api.get<ChangeHistoryItem[]>('/api/history').then(setHistoryItems).catch(() => {});
      }
      if (recycleBinOpen) {
        void loadBinItems();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  const handleRedo = async (historyId: string) => {
    try {
      const res = await api.post<{ message?: string }>(`/api/history/${historyId}/redo`);
      await refreshCategories();
      bumpDataRevision();
      toast(res.message || 'Redid operation', 'success', { historyId });
      if (historyOpen) {
        api.get<ChangeHistoryItem[]>('/api/history').then(setHistoryItems).catch(() => {});
      }
      if (recycleBinOpen) {
        void loadBinItems();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  const handleUndoBatch = async (batchId: string) => {
    try {
      const res = await api.post<{ restoredCount: number; summary: string }>(`/api/bin/undo-batch/${batchId}`);
      await refreshCategories();
      bumpDataRevision();
      toast(res.summary || `Restored ${res.restoredCount} item(s)`, 'success');
      if (recycleBinOpen) {
        void loadBinItems();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  // Close topmost overlay on Escape (defer if UniversalConfirmModal is currently handling Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || activeUniversalConfirm) return;
      if (restoreConflict) setRestoreConflict(null);
      else if (chooseDestModal) setChooseDestModal(null);
      else if (confirmPermDeleteItems) setConfirmPermDeleteItems(null);
      else if (confirmEmptyBin) setConfirmEmptyBin(false);
      else if (quickCreateOpen) void handleCloseQuickCreate();
      else if (clipboardOpen) setClipboardOpen(false);
      else if (notificationsOpen) setNotificationsOpen(false);
      else if (recycleBinOpen) setRecycleBinOpen(false);
      else if (historyOpen) setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    activeUniversalConfirm,
    restoreConflict,
    chooseDestModal,
    confirmPermDeleteItems,
    confirmEmptyBin,
    quickCreateOpen,
    handleCloseQuickCreate,
    clipboardOpen,
    notificationsOpen,
    recycleBinOpen,
    historyOpen,
    setClipboardOpen,
    setNotificationsOpen,
    setRecycleBinOpen,
    setHistoryOpen,
  ]);

  const allBinVisibleSelected =
    filteredBinItems.length > 0 && selectedBinItems.length === filteredBinItems.length;

  return (
    <>
      {/* 1. UNIVERSAL SEARCH PALETTE (Ctrl+K), ADVANCED SEARCH (Ctrl+Shift+F) & FILE VIEWER */}
      <GlobalSearchPalette />
      <AdvancedSearchModal />
      {searchPreviewFile && (
        <Suspense fallback={null}>
          <LazyAuthenticatedFileViewerModal
            file={searchPreviewFile}
            onClose={() => setSearchPreviewFile(null)}
            onRequestUnlock={() => void lockApp()}
            onToast={toast}
          />
        </Suspense>
      )}

      {/* 2. QUICK CREATE (+) */}
      {quickCreateOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) void handleCloseQuickCreate();
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Quick Create"
        >
          <div className="w-full max-w-xl pr-modal-panel overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <h3 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Plus className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Quick Create
              </h3>
              <button type="button" onClick={() => void handleCloseQuickCreate()} className="pr-icon-btn" aria-label="Close Quick Create">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 p-3 border-b" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              {QUICK_CREATE_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    if (t === 'Import Chart') {
                      setQuickCreateOpen(false);
                      navigate('bloc', { label: 'Bloc', params: { openImport: '1' } });
                      return;
                    }
                    setQcType(t);
                  }}
                  className="px-2 py-1.5 rounded text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: qcType === t ? 'var(--pr-accent)' : 'var(--pr-panel-alt-bg)',
                    color: qcType === t ? 'var(--pr-accent-fg)' : 'var(--pr-text-primary)',
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <form onSubmit={handleQuickCreateSubmit} className="p-4 space-y-3">
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  {qcType === 'Activity Log' || qcType === 'Study Log'
                    ? 'Activity Title / Subject'
                    : qcType === 'Revision'
                    ? 'Topic Name'
                    : `${qcType} Title`}
                </label>
                <input
                  type="text"
                  required
                  value={qcTitle}
                  onChange={(e) => setQcTitle(e.target.value)}
                  placeholder={`Enter ${qcType.toLowerCase()}...`}
                  className="pr-input w-full px-3 py-2 text-xs"
                  autoFocus
                />
              </div>

              {(qcType === 'Activity Log' || qcType === 'Study Log' || qcType === 'Activity') &&
                qcActiveActivityParents.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Activity Category
                      </label>
                      <select
                        value={qcActCatId}
                        onChange={(e) => {
                          setQcActCatId(e.target.value);
                          setQcActSubId('');
                        }}
                        className="pr-input w-full px-2.5 py-1.5 text-xs"
                      >
                        {qcActiveActivityParents.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                        Subcategory (optional)
                      </label>
                      <select
                        value={qcActSubId}
                        onChange={(e) => setQcActSubId(e.target.value)}
                        disabled={qcActivitySubcategories.length === 0}
                        className="pr-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                      >
                        <option value="">{qcActivitySubcategories.length === 0 ? 'None' : 'Optional'}</option>
                        {qcActivitySubcategories.map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {sub.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

              {(qcType === 'Activity Log' || qcType === 'Study Log' || qcType === 'Revision') &&
                studySections.filter((s) => !s.archived).length > 0 && (
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Study Hub Section
                    </label>
                    <select
                      value={qcSectionId}
                      onChange={(e) => setQcSectionId(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    >
                      {studySections
                        .filter((s) => !s.archived)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

              {qcScopedCategories.length > 0 && (
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Category
                  </label>
                  <select
                    value={qcCategory}
                    onChange={(e) => setQcCategory(e.target.value)}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  >
                    {qcScopedCategories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {qcType === 'Expense' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Account
                    </label>
                    <select
                      value={qcAccountId}
                      onChange={(e) => setQcAccountId(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    >
                      {qcAccounts.length === 0 && <option value="">No Account</option>}
                      {qcAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Payment Method
                    </label>
                    <select
                      value={qcPaymentMethod}
                      onChange={(e) => setQcPaymentMethod(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    >
                      {qcPaymentMethods.map((m) => (
                        <option key={m.id} value={m.name}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {qcType !== 'Task' && qcType !== 'Note' && qcType !== 'Reminder' && qcType !== 'Expense' && (
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    {qcType === 'Resource'
                      ? 'URL (https://...)'
                      : qcType === 'Component'
                      ? 'Storage Location'
                      : qcType === 'Revision'
                      ? 'Subject Name'
                      : qcType === 'Project'
                      ? 'Objective'
                      : 'Details / Topic'}
                  </label>
                  <input
                    type="text"
                    value={qcExtra}
                    onChange={(e) => setQcExtra(e.target.value)}
                    className="pr-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                {['Task', 'Activity', 'Reminder', 'Event', 'Expense', 'Activity Log', 'Study Log', 'Revision'].includes(qcType) && (
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Date
                    </label>
                    <input
                      type="date"
                      value={qcDate}
                      onChange={(e) => setQcDate(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
                {['Activity', 'Reminder', 'Event'].includes(qcType) && (
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Time
                    </label>
                    <input
                      type="time"
                      value={qcTime}
                      onChange={(e) => setQcTime(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
                {['Activity', 'Expense', 'Activity Log', 'Study Log', 'Component'].includes(qcType) && (
                  <div>
                    <label className="block text-xs mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      {qcType === 'Expense'
                        ? 'Amount (₹)'
                        : qcType === 'Component'
                        ? 'Quantity'
                        : 'Duration (minutes)'}
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={qcNumber}
                      onChange={(e) => setQcNumber(e.target.value)}
                      className="pr-input w-full px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => void handleCloseQuickCreate()} className="pr-btn px-3 py-1.5 text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={qcSaving} className="pr-btn-accent px-4 py-1.5 text-xs">
                  {qcSaving ? 'Saving...' : `Create ${qcType}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. GLOBAL CLIPBOARD */}
      {clipboardOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setClipboardOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl pr-modal-panel flex flex-col max-h-[82vh] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <div>
                <h3 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <ClipboardIcon className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Global Clipboard
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Internal history (100 items, pinned exempt) · External system capture OFF by default
                </p>
              </div>
              <button type="button" onClick={() => setClipboardOpen(false)} className="pr-icon-btn" aria-label="Close clipboard">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b space-y-2" style={{ borderColor: 'var(--pr-border)' }}>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={clipNewText}
                  onChange={(e) => setClipNewText(e.target.value)}
                  placeholder="Save text, formula, URL, or code snippet to internal clipboard..."
                  className="pr-input flex-1 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!clipNewText.trim()) return;
                    await pushClipboard(clipNewText, clipNewText.includes('$') ? 'math' : 'text', 'clipboard');
                    setClipNewText('');
                  }}
                  className="pr-btn-accent px-3 py-1.5 text-xs"
                >
                  Save
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={clipSearch}
                  onChange={(e) => setClipSearch(e.target.value)}
                  placeholder="Filter history..."
                  className="pr-input px-2.5 py-1 text-xs w-56"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await api.del('/api/clipboard/clear-unpinned');
                    await refreshClipboard();
                    toast('Cleared unpinned clipboard items', 'info');
                  }}
                  className="pr-btn px-2.5 py-1 text-xs"
                >
                  Clear Unpinned
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {clipboard.filter((c) => !clipSearch.trim() || c.preview.toLowerCase().includes(clipSearch.toLowerCase())).length === 0 ? (
                <p className="text-xs text-center py-8" style={{ color: 'var(--pr-text-secondary)' }}>
                  No saved clipboard entries yet.
                </p>
              ) : (
                clipboard
                  .filter((c) => !clipSearch.trim() || c.preview.toLowerCase().includes(clipSearch.toLowerCase()))
                  .map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded border flex items-start justify-between gap-2"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] mb-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                          {item.contentType} · {item.sourceModule} · {item.createdAt.slice(0, 10)}
                        </div>
                        <div className="text-xs break-words">{item.preview}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(item.payload).catch(() => {});
                            toast('Copied to clipboard', 'success');
                          }}
                          className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                          title="Copy"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.put(`/api/clipboard/${item.id}/pin`, { pinned: !item.pinned });
                            await refreshClipboard();
                          }}
                          className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                          title={item.pinned ? 'Unpin' : 'Pin'}
                        >
                          <Pin className="w-3.5 h-3.5" style={{ color: item.pinned ? 'var(--pr-accent)' : 'var(--pr-icon)' }} />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.del(`/api/clipboard/${item.id}`);
                            await refreshClipboard();
                          }}
                          className="p-1 rounded hover:bg-[var(--pr-button-hover)]"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-error)' }} />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4. NOTIFICATION CENTRE */}
      {notificationsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end p-4 pt-14 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNotificationsOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md pr-modal-panel flex flex-col max-h-[82vh] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <h3 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <Bell className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Notification Centre
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await api.put('/api/notifications/read-all');
                    await refreshNotifications();
                  }}
                  className="text-xs hover:underline cursor-pointer"
                  style={{ color: 'var(--pr-link)' }}
                >
                  Read all
                </button>
                <button type="button" onClick={() => setNotificationsOpen(false)} className="pr-icon-btn" aria-label="Close notifications">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex gap-1 px-3 py-2 border-b text-xs" style={{ borderColor: 'var(--pr-border)' }}>
              {(['all', 'unread', 'snoozed'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setNotifTab(t)}
                  className="px-2.5 py-1 rounded capitalize"
                  style={{
                    backgroundColor: notifTab === t ? 'var(--pr-accent)' : 'transparent',
                    color: notifTab === t ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {(() => {
                const nowMs = Date.now();
                const isActivelySnoozed = (snoozedUntil?: string | null) =>
                  Boolean(snoozedUntil && Date.parse(snoozedUntil) > nowMs);
                const filteredNotifications = notifications.filter((n) => {
                  if (notifTab === 'unread') return !n.read && !isActivelySnoozed(n.snoozedUntil);
                  if (notifTab === 'snoozed') return Boolean(n.snoozedUntil);
                  return true;
                });
                if (filteredNotifications.length === 0) {
                  return (
                    <p className="text-xs text-center py-8" style={{ color: 'var(--pr-text-secondary)' }}>
                      {notifTab === 'unread'
                        ? 'No unread notifications.'
                        : notifTab === 'snoozed'
                        ? 'No snoozed notifications.'
                        : 'No notifications. Dismissing notices never deletes underlying reminders or tasks.'}
                    </p>
                  );
                }
                return filteredNotifications.map((n) => {
                  const activeSnooze = isActivelySnoozed(n.snoozedUntil);
                  const snoozeLabel = n.snoozedUntil
                    ? new Date(n.snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '';
                  return (
                    <div
                      key={n.id}
                      className="p-2.5 rounded border space-y-1.5"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">{n.title}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {activeSnooze && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-500 font-medium">
                              Snoozed until {snoozeLabel}
                            </span>
                          )}
                          <span className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            {n.category}
                          </span>
                        </div>
                      </div>
                      {n.message && (
                        <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                          {n.message}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {n.category === 'mcp_approval' && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!n.read) {
                                await api.put(`/api/notifications/${n.id}`, { read: true }).catch(() => {});
                                await refreshNotifications().catch(() => {});
                              }
                              setNotificationsOpen(false);
                              navigate('settings', {
                                params: { settingsTab: 'ai', mcpTab: 'approvals' },
                                label: 'Settings · AI & Integrations',
                              });
                            }}
                            className="pr-btn-accent px-2 py-0.5 text-[11px] flex items-center gap-1"
                          >
                            Review Approval
                          </button>
                        )}
                        {!n.read && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.put(`/api/notifications/${n.id}`, { read: true });
                              await refreshNotifications();
                            }}
                            className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Read
                          </button>
                        )}
                        {[10, 30, 60].map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={async () => {
                              const until = new Date(Date.now() + mins * 60000).toISOString();
                              await api.put(`/api/notifications/${n.id}`, { snoozedUntil: until });
                              await refreshNotifications();
                              toast(`Snoozed for ${mins}m`, 'info');
                            }}
                            className="pr-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                          >
                            <Clock className="w-3 h-3" /> {mins}m
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={async () => {
                            await api.put(`/api/notifications/${n.id}`, { dismissed: true });
                            await refreshNotifications();
                          }}
                          className="pr-btn px-2 py-0.5 text-[11px]"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 5. CENTRAL RECYCLE BIN (Full Windows Explorer Recovery Workbench) */}
      {recycleBinOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRecycleBinOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Central Recycle Bin"
        >
          <div className="w-full max-w-4xl pr-modal-panel flex flex-col max-h-[86vh] overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <div>
                <h3 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                  <Trash2 className="w-4 h-4" style={{ color: 'var(--pr-error)' }} /> Central Recycle Bin
                  <span className="font-mono-tabular text-xs font-normal ml-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    ({binItems.length} item{binItems.length === 1 ? '' : 's'})
                  </span>
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  Restore soft-deleted files, folders, notes, and records to their original or chosen location. Safe Notes stay isolated in the encrypted vault trash.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={binItems.length === 0}
                  onClick={() => setConfirmEmptyBin(true)}
                  className="pr-btn px-2.5 py-1 text-xs disabled:opacity-40"
                  style={{ color: binItems.length > 0 ? 'var(--pr-error)' : undefined }}
                >
                  Empty Recycle Bin
                </button>
                <button type="button" onClick={() => setRecycleBinOpen(false)} className="pr-icon-btn" aria-label="Close recycle bin">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filter & Bulk Action Toolbar */}
            <div className="p-3 border-b space-y-2" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--pr-placeholder)' }} />
                  <input
                    type="text"
                    value={binSearch}
                    onChange={(e) => setBinSearch(e.target.value)}
                    placeholder="Search deleted items or original paths..."
                    className="pr-input w-full pl-8 pr-2.5 py-1.5 text-xs"
                  />
                </div>
                <select
                  value={binModuleFilter}
                  onChange={(e) => setBinModuleFilter(e.target.value)}
                  className="pr-input px-2.5 py-1.5 text-xs"
                  aria-label="Filter by module"
                >
                  <option value="all">All Modules</option>
                  {binModules.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={binSort}
                  onChange={(e) => setBinSort(e.target.value as typeof binSort)}
                  className="pr-input px-2.5 py-1.5 text-xs"
                  aria-label="Sort deleted items"
                >
                  <option value="newest">Newest Deleted</option>
                  <option value="oldest">Oldest Deleted</option>
                  <option value="title">Name (A–Z)</option>
                  <option value="size">Largest Size</option>
                  <option value="module">Module</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-xs">
                  {(['all', 'file', 'folder', 'note', 'record'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setBinKindFilter(k)}
                      className="px-2.5 py-1 rounded capitalize font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor: binKindFilter === k ? 'var(--pr-accent)' : 'transparent',
                        color: binKindFilter === k ? 'var(--pr-accent-fg)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {k === 'all' ? 'All' : `${k}s`}
                    </button>
                  ))}
                </div>

                {selectedBinItems.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                      {selectedBinItems.length} selected{selectedBinBytes > 0 ? ` — ${formatBytes(selectedBinBytes)}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleBulkRestoreSelected()}
                      className="pr-btn-accent px-2.5 py-1 text-xs flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" /> Restore Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPermDeleteItems(selectedBinItems)}
                      className="pr-btn px-2.5 py-1 text-xs"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      Delete Permanently
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Item List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {filteredBinItems.length > 0 && (
                <div className="flex items-center gap-2 px-2 pb-1 text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (allBinVisibleSelected) setSelectedBinKeys(new Set());
                      else setSelectedBinKeys(new Set(filteredBinItems.map(binKey)));
                    }}
                    className="flex items-center gap-1.5 hover:underline cursor-pointer"
                  >
                    {allBinVisibleSelected ? (
                      <CheckSquare className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
                    ) : (
                      <Square className="w-3.5 h-3.5" />
                    )}
                    <span>{allBinVisibleSelected ? 'Deselect all visible' : `Select all visible (${filteredBinItems.length})`}</span>
                  </button>
                </div>
              )}

              {filteredBinItems.length === 0 ? (
                <p className="text-xs text-center py-10" style={{ color: 'var(--pr-text-secondary)' }}>
                  {binItems.length === 0 ? 'Recycle Bin is empty.' : 'No deleted items match the active filters.'}
                </p>
              ) : (
                filteredBinItems.map((item) => {
                  const key = binKey(item);
                  const isSel = selectedBinKeys.has(key);
                  const canChooseDest =
                    item.entityType === 'file' ||
                    item.entityType === 'managed_folder' ||
                    item.entityType === 'note' ||
                    item.entityType === 'note_folder';

                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-lg border transition-colors"
                      style={{
                        backgroundColor: isSel ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                        borderColor: isSel ? 'var(--pr-accent)' : 'var(--pr-border)',
                      }}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => {
                            const next = new Set(selectedBinKeys);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            setSelectedBinKeys(next);
                          }}
                          className="mt-0.5 cursor-pointer shrink-0"
                          aria-label={`Select ${item.title}`}
                        >
                          {isSel ? (
                            <CheckSquare className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : (
                            <Square className="w-4 h-4 opacity-45" />
                          )}
                        </button>
                        <div className="mt-0.5 shrink-0">
                          {item.itemKind === 'folder' ? (
                            <Folder className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : item.itemKind === 'file' ? (
                            <FileIcon className="w-4 h-4" style={{ color: 'var(--pr-warning)' }} />
                          ) : item.itemKind === 'note' ? (
                            <FileText className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : item.entityType === 'category' ? (
                            <Tag className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : item.entityType === 'account' ? (
                            <Landmark className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : item.entityType === 'financial_transaction' ? (
                            <Receipt className="w-4 h-4" style={{ color: 'var(--pr-warning)' }} />
                          ) : item.entityType === 'subscription' ? (
                            <RefreshCw className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                          ) : item.entityType === 'habit' ? (
                            <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--pr-success)' }} />
                          ) : (
                            <Trash2 className="w-4 h-4" style={{ color: 'var(--pr-text-secondary)' }} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                              {item.title}
                            </span>
                            <span
                              className="text-[10px] uppercase tracking-wider shrink-0 opacity-75"
                              style={{ color: 'var(--pr-text-secondary)' }}
                            >
                              {item.entityType.replace(/_/g, ' ')}
                            </span>
                            {item.sizeBytes !== undefined && item.sizeBytes !== null && (
                              <span className="text-[10px] font-mono-tabular shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                                {formatBytes(item.sizeBytes)}
                              </span>
                            )}
                            {item.descendantCount && item.descendantCount > 0 ? (
                              <span className="text-[10px] font-mono-tabular shrink-0" style={{ color: 'var(--pr-accent)' }}>
                                +{item.descendantCount} inside
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                            {item.originalLocation} · Deleted {item.deletedAt.replace('T', ' ').slice(0, 16)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void attemptRestoreItem(item)}
                          className="pr-btn px-2.5 py-1 text-xs flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        {canChooseDest && (
                          <button
                            type="button"
                            onClick={() => void openChooseDestinationForItem(item)}
                            className="pr-btn px-2 py-1 text-xs flex items-center gap-1"
                            title="Restore to another folder"
                          >
                            <FolderInput className="w-3 h-3" />
                            <span className="hidden sm:inline">Restore To...</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmPermDeleteItems([item])}
                          className="pr-btn px-2 py-1 text-xs"
                          style={{ color: 'var(--pr-error)' }}
                          title="Delete permanently"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer with Retention Policy */}
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t text-[11px]"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-secondary)' }}
            >
              <span>
                {preferences.binAutoPurgeEnabled
                  ? `Auto-purge enabled: items older than ${preferences.binRetentionDays || 30} days may be purged.`
                  : 'Auto-purge is OFF by default — deleted items remain here until you restore or permanently delete them.'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRecycleBinOpen(false);
                  navigate('settings', { params: { settingsTab: 'data' }, label: 'Settings · Data Management' });
                }}
                className="hover:underline cursor-pointer"
                style={{ color: 'var(--pr-link)' }}
              >
                Retention Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Conflict Resolution Modal (409 PARENT_DELETED, NAME_CONFLICT, or JOURNAL_CONFLICT) */}
      {restoreConflict && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4 pr-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md pr-modal-panel p-5 space-y-3">
            <h4 className="font-display font-semibold text-sm flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
              <AlertTriangle className="w-4 h-4" style={{ color: 'var(--pr-warning)' }} />
              {restoreConflict.conflict.error === 'PARENT_DELETED'
                ? 'Original Parent Folder Missing'
                : restoreConflict.conflict.error === 'JOURNAL_CONFLICT'
                ? 'Category Links Changed Since Deletion'
                : 'Name Already Exists at Destination'}
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              {restoreConflict.conflict.message}
            </p>

            {restoreConflict.conflict.error === 'JOURNAL_CONFLICT' ? (
              <div className="flex flex-col gap-2 pt-1">
                <div
                  className="p-2.5 rounded border text-[11px] space-y-1"
                  style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  <div>
                    Modified after deletion: <strong className="font-mono-tabular">{restoreConflict.conflict.modifiedDependentCount || 0}</strong> record(s)
                  </div>
                  <div>
                    Unmodified links: <strong className="font-mono-tabular">{restoreConflict.conflict.unmodifiedDependentCount || 0}</strong> record(s)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void attemptRestoreItem(restoreConflict.item, {
                      journalPolicy: 'restore_unmodified_only',
                    })
                  }
                  className="pr-btn-accent py-2 px-3 text-xs text-left"
                >
                  Restore Unmodified Links Only
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void attemptRestoreItem(restoreConflict.item, {
                      journalPolicy: 'force_reattach_all',
                    })
                  }
                  className="pr-btn py-2 px-3 text-xs text-left"
                >
                  Force Reattach All Original Records
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void attemptRestoreItem(restoreConflict.item, {
                      journalPolicy: 'category_only',
                    })
                  }
                  className="pr-btn py-2 px-3 text-xs text-left"
                >
                  Restore Category Alone (Keep Reassigned Records)
                </button>
                <div className="flex justify-end pt-1">
                  <button type="button" onClick={() => setRestoreConflict(null)} className="pr-btn px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                </div>
              </div>
            ) : restoreConflict.conflict.error === 'PARENT_DELETED' ? (
              <div className="flex flex-col gap-2 pt-1">
                {restoreConflict.conflict.parentId && (
                  <button
                    type="button"
                    onClick={() =>
                      void attemptRestoreItem(restoreConflict.item, {
                        restoreParent: true,
                      })
                    }
                    className="pr-btn-accent py-2 px-3 text-xs text-left"
                  >
                    Restore parent folder{restoreConflict.conflict.parentTitle ? ` ("${restoreConflict.conflict.parentTitle}")` : ''} and restore item inside it
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const destinations = restoreConflict.conflict.availableDestinations || [
                      { id: null, label: 'Root (Top Level)' },
                    ];
                    const item = restoreConflict.item;
                    setRestoreConflict(null);
                    setChooseDestModal({ item, destinations, selectedDestId: '' });
                  }}
                  className="pr-btn py-2 px-3 text-xs text-left"
                >
                  Choose another destination folder...
                </button>
                <div className="flex justify-end pt-1">
                  <button type="button" onClick={() => setRestoreConflict(null)} className="pr-btn px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Or enter a new name before restoring (existing item will NOT be overwritten):
                  </label>
                  <input
                    type="text"
                    value={customRenameVal}
                    onChange={(e) => setCustomRenameVal(e.target.value)}
                    className="pr-input w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => setRestoreConflict(null)} className="pr-btn px-3 py-1.5 text-xs">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void attemptRestoreItem(restoreConflict.item, {
                        targetFolderId: restoreConflict.targetFolderId,
                        restoreParent: restoreConflict.restoreParent,
                        conflictPolicy: 'keep_both',
                      })
                    }
                    className="pr-btn px-3 py-1.5 text-xs"
                  >
                    Keep Both
                  </button>
                  <button
                    type="button"
                    disabled={!customRenameVal.trim()}
                    onClick={() =>
                      void attemptRestoreItem(restoreConflict.item, {
                        targetFolderId: restoreConflict.targetFolderId,
                        restoreParent: restoreConflict.restoreParent,
                        conflictPolicy: 'rename',
                        newName: customRenameVal.trim(),
                      })
                    }
                    className="pr-btn-accent px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    Rename &amp; Restore
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Restore to Another Location Modal */}
      {chooseDestModal && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4 pr-modal-backdrop"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm pr-modal-panel p-5 space-y-3">
            <h4 className="font-display font-semibold text-sm flex items-center gap-1.5">
              <FolderInput className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Restore to Location
            </h4>
            <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              Choose a destination folder for <strong>{chooseDestModal.item.title}</strong>:
            </p>
            <select
              value={chooseDestModal.selectedDestId}
              onChange={(e) => setChooseDestModal({ ...chooseDestModal, selectedDestId: e.target.value })}
              className="pr-input w-full px-2.5 py-1.5 text-xs"
            >
              {chooseDestModal.destinations.map((d) => (
                <option key={d.id ?? '__root__'} value={d.id ?? ''}>
                  {d.label}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setChooseDestModal(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  void attemptRestoreItem(chooseDestModal.item, {
                    targetFolderId: chooseDestModal.selectedDestId || null,
                  })
                }
                className="pr-btn-accent px-3.5 py-1.5 text-xs"
              >
                Restore Here
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Explicit Confirmation (Single or Bulk) */}
      {confirmPermDeleteItems && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmPermDeleteItems(null);
          }}
        >
          <div className="w-full max-w-md pr-modal-panel p-5 space-y-3">
            <h4 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-error)' }}>
              <AlertTriangle className="w-4 h-4" /> Confirm Permanent Deletion
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              {confirmPermDeleteItems.length === 1
                ? `Permanently delete "${confirmPermDeleteItems[0].title}" from ${confirmPermDeleteItems[0].originalLocation}?`
                : `Permanently delete ${confirmPermDeleteItems.length} selected items from the Recycle Bin?`}{' '}
              <strong>This action cannot be undone.</strong>
            </p>
            <p
              className="text-[11px] leading-relaxed p-2.5 rounded border"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Unreferenced managed files inside Procurator storage will be removed. Separate manual backups/exports and underlying SSD flash storage wear-leveling are outside the app&apos;s control.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setConfirmPermDeleteItems(null)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPermanentDelete()}
                className="px-3.5 py-1.5 rounded-md text-xs font-semibold text-white cursor-pointer hover:brightness-110 transition"
                style={{ backgroundColor: 'var(--pr-error)' }}
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Empty Recycle Bin Confirmation */}
      {confirmEmptyBin && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmEmptyBin(false);
          }}
        >
          <div className="w-full max-w-md pr-modal-panel p-5 space-y-3">
            <h4 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-error)' }}>
              <AlertTriangle className="w-4 h-4" /> Empty Recycle Bin?
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-secondary)' }}>
              Permanently remove all <strong>{binItems.length}</strong> items in the Central Recycle Bin?{' '}
              <strong>This cannot be undone.</strong> Safe Notes protected trash is separate and will not be touched.
            </p>
            <p
              className="text-[11px] leading-relaxed p-2.5 rounded border"
              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Unreferenced managed files will be deleted from Procurator storage. Separate manual backups/exports and underlying SSD flash wear-leveling remain outside the app&apos;s control.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setConfirmEmptyBin(false)} className="pr-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmEmptyBin()}
                className="px-3.5 py-1.5 rounded-md text-xs font-semibold text-white cursor-pointer hover:brightness-110 transition"
                style={{ backgroundColor: 'var(--pr-error)' }}
              >
                Empty Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. CHANGE HISTORY & UNDO */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pr-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHistoryOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl pr-modal-panel flex flex-col max-h-[80vh] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--pr-border)' }}>
              <h3 className="font-display font-semibold text-sm flex items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                <History className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} /> Change History &amp; Undo
              </h3>
              <button type="button" onClick={() => setHistoryOpen(false)} className="pr-icon-btn" aria-label="Close history">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {historyItems.length === 0 ? (
                <p className="text-xs text-center py-8" style={{ color: 'var(--pr-text-secondary)' }}>
                  No recorded actions yet.
                </p>
              ) : (
                historyItems.map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs transition-colors hover:bg-[var(--pr-panel-alt-bg)]"
                    style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{h.summary}</div>
                      <div className="text-[11px] font-mono-tabular mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        {h.module} · {h.action} · {h.createdAt.replace('T', ' ').slice(0, 16)}
                      </div>
                    </div>
                    {h.reversible && !h.undone ? (
                      <button
                        type="button"
                        onClick={() => handleUndo(h.id)}
                        className="pr-btn px-2.5 py-1 text-xs shrink-0"
                      >
                        <Undo2 className="w-3 h-3" /> Undo
                      </button>
                    ) : h.reversible && h.undone ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          Undone
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRedo(h.id)}
                          className="pr-btn px-2.5 py-1 text-xs shrink-0"
                        >
                          <Redo2 className="w-3 h-3" /> Redo
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] shrink-0" style={{ color: 'var(--pr-text-secondary)' }}>
                        Fixed
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 7. NON-BLOCKING BOTTOM-RIGHT TOAST STACK (Supports 10s Undo for History & Deletion Batches) */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 max-w-sm no-print">
          {toasts.map((t) => {
            const toneColor =
              t.tone === 'error'
                ? 'var(--pr-error)'
                : t.tone === 'warning'
                ? 'var(--pr-warning)'
                : t.tone === 'success'
                ? 'var(--pr-success)'
                : 'var(--pr-accent)';
            return (
              <div
                key={t.id}
                className="pr-toast-item px-3.5 py-2.5 rounded-lg border shadow-xl flex items-center justify-between gap-3 text-xs"
                style={{
                  backgroundColor: 'var(--pr-notification-bg)',
                  borderColor: toneColor,
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {t.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: toneColor }} />
                  ) : t.tone === 'error' ? (
                    <XCircle className="w-4 h-4 shrink-0" style={{ color: toneColor }} />
                  ) : t.tone === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: toneColor }} />
                  ) : (
                    <Info className="w-4 h-4 shrink-0" style={{ color: toneColor }} />
                  )}
                  <span className="leading-snug">{t.message}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {t.undoBatchId ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleUndoBatch(t.undoBatchId!);
                        dismissToast(t.id);
                      }}
                      className="px-2 py-0.5 rounded font-semibold cursor-pointer hover:underline"
                      style={{ color: 'var(--pr-accent)' }}
                    >
                      Undo
                    </button>
                  ) : t.undoHistoryId ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleUndo(t.undoHistoryId!);
                        dismissToast(t.id);
                      }}
                      className="px-2 py-0.5 rounded font-semibold cursor-pointer hover:underline"
                      style={{ color: 'var(--pr-accent)' }}
                    >
                      Undo
                    </button>
                  ) : t.redoHistoryId ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleRedo(t.redoHistoryId!);
                        dismissToast(t.id);
                      }}
                      className="px-2 py-0.5 rounded font-semibold cursor-pointer hover:underline"
                      style={{ color: 'var(--pr-accent)' }}
                    >
                      Redo
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => dismissToast(t.id)}
                    className="opacity-65 hover:opacity-100 cursor-pointer"
                    aria-label="Dismiss notification"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 8. UNIFIED OPERATION PROGRESS TRAY & UNIVERSAL CONFIRMATION MODALS */}
      <OperationProgressTray />
      <UniversalConfirmModal />
    </>
  );
};
