import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCode,
  FileText,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Layers,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatCurrency,
  isSafeHttpUrl,
  multiplyQuantityRatePaise,
  rupeesToPaise,
  todayLocalDate,
} from '../../shared/domainLogic';
import type {
  CategoryRecord,
  FinancialTransaction,
  InventoryItem,
  InventorySearchResult,
  InventoryToolbox,
  MoneyAccount,
  ProjectRecord,
} from '../../shared/types';
import {
  extractDroppedNoteIds,
  hasInternalNoteDragPayload,
} from '../../shared/componentNoteIntegration';
import { api, downloadAuthorizedFile } from '../api';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { ManagedFileManager } from '../components/ManagedFileManager';
import { ComponentNotesSection } from '../components/tools/ComponentNotesSection';
import { InventoryAddModal } from '../components/tools/InventoryAddModal';
import { InventoryImportModal } from '../components/tools/InventoryImportModal';
import { InventoryItemEditModal } from '../components/tools/InventoryItemEditModal';
import { InventoryMultipleGroupView } from '../components/tools/InventoryMultipleGroupView';
import { InventoryPromptModal } from '../components/tools/InventoryPromptModal';
import { InventorySearchBar } from '../components/tools/InventorySearchBar';
import { InventoryStockModal } from '../components/tools/InventoryStockModal';
import { InventoryWhereAreMyPieces } from '../components/tools/InventoryWhereAreMyPieces';
import {
  InventoryToolboxDeleteModal,
  InventoryToolboxModal,
} from '../components/tools/InventoryToolboxModal';
import { ProjectComponentAllocationModal } from '../components/projects/ProjectComponentAllocationModal';
import { useDragDrop } from '../context/DragDropContext';
import { useProcurator } from '../context/ProcuratorContext';

type WorkspaceView = 'toolboxes' | 'all' | 'unassigned' | 'categories' | 'expenses';

type DetailSection =
  | 'specifications'
  | 'notes'
  | 'datasheets'
  | 'links'
  | 'projects'
  | 'purchases'
  | 'files';

export const ToolsComponentsModule: React.FC = () => {
  const {
    activeEntityId,
    currentLocation,
    preferences,
    getCategoriesForScope,
    dataRevision,
    bumpDataRevision,
    confirmDeletion,
    confirmUnsavedChanges,
    toast,
    navigate,
  } = useProcurator();
  const { activeSession, endDragSession } = useDragDrop();

  const [view, setView] = useState<WorkspaceView>('toolboxes');
  const [selectedToolboxId, setSelectedToolboxId] = useState<string | null>(null);
  const [expandedTbIds, setExpandedTbIds] = useState<Set<string>>(new Set());
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('__all__');
  const [stockListFilter, setStockListFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>('all');

  const [toolboxes, setToolboxes] = useState<InventoryToolbox[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [noteCounts, setNoteCounts] = useState<Record<string, number>>({});

  const [selectedId, setSelectedId] = useState<string | null>(activeEntityId);
  const [detailSection, setDetailSection] = useState<DetailSection>('specifications');
  const [notesSectionDirty, setNotesSectionDirty] = useState(false);

  // Drag-and-drop
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null);
  const [dragOverTbId, setDragOverTbId] = useState<string | null>(null);

  // Bulk selection on list view
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMoveTarget, setBulkMoveTarget] = useState('');

  // Modals
  const [manageCatsOpen, setManageCatsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryItem | null>(null);
  const [stockItem, setStockItem] = useState<InventoryItem | null>(null);
  const [allocateToProjectItemId, setAllocateToProjectItemId] = useState<string | null>(null);
  const [tbModalState, setTbModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    toolbox: InventoryToolbox | null;
    defaultParentId: string | null;
  }>({ open: false, mode: 'create', toolbox: null, defaultParentId: null });
  const [tbDeleteTarget, setTbDeleteTarget] = useState<InventoryToolbox | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);

  // Purchase modal (shared exact-paise Money Manager transaction)
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [pItemId, setPItemId] = useState('');
  const [pItemName, setPItemName] = useState('');
  const [pQty, setPQty] = useState('1');
  const [pRate, setPRate] = useState('');
  const [pDate, setPDate] = useState(todayLocalDate());
  const [pAccountId, setPAccountId] = useState('');
  const [pPaymentMethod, setPPaymentMethod] = useState('');
  const [pProjectId, setPProjectId] = useState('');
  const [pAddToStock, setPAddToStock] = useState(true);

  // Detail sub-forms
  const [specKey, setSpecKey] = useState('');
  const [specVal, setSpecVal] = useState('');
  const [specUnit, setSpecUnit] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  const inventoryCategories = useMemo(
    () => getCategoriesForScope('inventory', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );
  const paymentMethods = useMemo(
    () => getCategoriesForScope('payment_method', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );

  const loadData = useCallback(async () => {
    try {
      const [tbs, inv, projs, txs, accs, counts] = await Promise.all([
        api.get<InventoryToolbox[]>('/api/inventory/toolboxes?includeArchived=true'),
        api.get<InventoryItem[]>('/api/inventory'),
        api.get<ProjectRecord[]>('/api/projects'),
        api.get<FinancialTransaction[]>('/api/money/transactions'),
        api.get<MoneyAccount[]>('/api/money/accounts'),
        api.get<Record<string, number>>('/api/inventory/note-counts').catch(() => ({})),
      ]);
      setToolboxes(tbs || []);
      setItems(inv || []);
      setProjects(projs || []);
      setTransactions(txs || []);
      setAccounts((accs || []).filter((a) => !a.archived));
      setNoteCounts(counts || {});
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load inventory', 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  useEffect(() => {
    if (activeEntityId) {
      setSelectedId(activeEntityId);
      const requestedSection = currentLocation.params?.detailSection as DetailSection | undefined;
      if (
        requestedSection &&
        ['specifications', 'notes', 'datasheets', 'links', 'projects', 'purchases', 'files'].includes(
          requestedSection
        )
      ) {
        setDetailSection(requestedSection);
      }
    }
  }, [activeEntityId, currentLocation.params?.detailSection]);

  const refreshAll = useCallback(async () => {
    await loadData();
    bumpDataRevision();
  }, [loadData, bumpDataRevision]);

  // Derived lookups
  const activeToolboxes = useMemo(
    () => toolboxes.filter((t) => !t.archived),
    [toolboxes]
  );

  const toolboxById = useMemo(
    () => new Map(toolboxes.map((t) => [t.id, t])),
    [toolboxes]
  );

  const childToolboxesByParent = useMemo(() => {
    const map = new Map<string | null, InventoryToolbox[]>();
    for (const tb of activeToolboxes) {
      const key = tb.parentId && toolboxById.has(tb.parentId) ? tb.parentId : null;
      const list = map.get(key) || [];
      list.push(tb);
      map.set(key, list);
    }
    return map;
  }, [activeToolboxes, toolboxById]);

  const selectedToolbox = useMemo(
    () => (selectedToolboxId ? toolboxById.get(selectedToolboxId) || null : null),
    [selectedToolboxId, toolboxById]
  );

  const selectedToolboxBreadcrumbs = useMemo(() => {
    const chain: InventoryToolbox[] = [];
    const seen = new Set<string>();
    let cur = selectedToolbox;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? toolboxById.get(cur.parentId) || null : null;
    }
    return chain;
  }, [selectedToolbox, toolboxById]);

  const topLevelItems = useMemo(
    () => items.filter((i) => i.itemMode !== 'variant'),
    [items]
  );

  const variantsByGroupId = useMemo(() => {
    const map = new Map<string, InventoryItem[]>();
    for (const i of items) {
      if (i.itemMode === 'variant' && i.parentGroupId) {
        const list = map.get(i.parentGroupId) || [];
        list.push(i);
        map.set(i.parentGroupId, list);
      }
    }
    return map;
  }, [items]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId]
  );

  const visibleItems = useMemo(() => {
    let base: InventoryItem[] = [];
    if (view === 'toolboxes') {
      if (selectedToolboxId) {
        base = topLevelItems.filter((i) => {
          if (i.toolboxId === selectedToolboxId) return true;
          if (i.stockLots?.some((l) => l.toolboxId === selectedToolboxId)) return true;
          if (i.itemMode === 'multiple') {
            const vs = variantsByGroupId.get(i.id) || [];
            return vs.some((v) => v.toolboxId === selectedToolboxId);
          }
          return false;
        });
      } else {
        // Show unassigned items under root toolbox grid if user has items without toolbox
        base = [];
      }
    } else if (view === 'unassigned') {
      base = topLevelItems.filter((i) => !i.toolboxId);
    } else if (view === 'categories') {
      base = topLevelItems.filter((i) => {
        if (selectedCategoryFilter === '__all__') return true;
        if (selectedCategoryFilter === '__uncategorized__') {
          return !i.category || i.category.toLowerCase() === 'uncategorized';
        }
        return i.categoryId === selectedCategoryFilter || i.category === selectedCategoryFilter;
      });
    } else {
      base = topLevelItems;
    }

    if (stockListFilter === 'in_stock') {
      return base.filter((i) => (i.itemMode === 'multiple' ? (i.derivedPieceCount || 0) > 0 : !i.quantityUnknown && i.quantity > 0));
    }
    if (stockListFilter === 'out_of_stock') {
      return base.filter((i) => (i.itemMode === 'multiple' ? (i.derivedPieceCount || 0) === 0 : !i.quantityUnknown && i.quantity === 0));
    }
    if (stockListFilter === 'low_stock') {
      return base.filter(
        (i) => i.itemMode !== 'multiple' && !i.quantityUnknown && i.lowStockThreshold != null && i.quantity <= i.lowStockThreshold
      );
    }
    return base;
  }, [view, selectedToolboxId, topLevelItems, variantsByGroupId, selectedCategoryFilter, stockListFilter]);

  const unassignedCount = useMemo(
    () => topLevelItems.filter((i) => !i.toolboxId).length,
    [topLevelItems]
  );

  const componentExpenses = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t.txType === 'expense' &&
          (t.inventoryItemId !== null || t.category === 'Components & Tools')
      ),
    [transactions]
  );

  const totalComponentSpendPaise = useMemo(
    () => componentExpenses.reduce((acc, t) => acc + t.amountPaise, 0),
    [componentExpenses]
  );

  // Actions
  const handleBackFromDetail = useCallback(async () => {
    if (notesSectionDirty) {
      const choice = await confirmUnsavedChanges({
        title: 'Unsaved component notes?',
        message: 'You have unsaved changes inside Notes. Leave anyway?',
        discardLabel: 'Leave',
      });
      if (choice === 'cancel') return;
      setNotesSectionDirty(false);
    }
    setSelectedId(null);
    setSpecKey('');
    setSpecVal('');
    setSpecUnit('');
    setLinkTitle('');
    setLinkUrl('');
  }, [notesSectionDirty, confirmUnsavedChanges]);

  const adjustStock = async (itemId: string, delta: number) => {
    try {
      const res = await api.post<{ id: string; quantity: number }>(
        `/api/inventory/${encodeURIComponent(itemId)}/adjust`,
        { delta }
      );
      setItems((prev) =>
        prev.map((i) => (i.id === itemId ? { ...i, quantity: res.quantity, quantityUnknown: false } : i))
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cannot adjust quantity', 'warning');
    }
  };

  const updateSelectedPatch = async (patch: Partial<InventoryItem>) => {
    if (!selectedItem) return;
    try {
      const updated = await api.put<InventoryItem>(
        `/api/inventory/${encodeURIComponent(selectedItem.id)}`,
        patch
      );
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleDeleteItem = async (item: InventoryItem) => {
    const isGroup = item.itemMode === 'multiple';
    const choice = await confirmDeletion({
      title: `Delete "${item.name}"?`,
      items: [{ name: item.name, kind: isGroup ? 'Component Group' : 'Component' }],
      consequences: [
        isGroup
          ? 'Deletes the group and its variants from inventory.'
          : 'Moves this component out of inventory.',
        'Linked Notes, attachments, and Money Manager purchase history remain completely safe.',
      ],
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (choice === 'cancel') return;
    try {
      await api.del(`/api/inventory/${encodeURIComponent(item.id)}`);
      if (selectedId === item.id) setSelectedId(null);
      await refreshAll();
      toast(`Deleted "${item.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleConvertSingleToMultiple = async (item: InventoryItem) => {
    try {
      const res = await api.post<{ group: InventoryItem; variant: InventoryItem }>(
        `/api/inventory/${encodeURIComponent(item.id)}/convert`,
        { target: 'multiple', groupName: item.name }
      );
      await refreshAll();
      setSelectedId(res.group.id);
      toast(`Converted "${item.name}" into a Multiple group`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Conversion failed', 'error');
    }
  };

  const handleConvertMultipleToSingle = async (group: InventoryItem) => {
    const variants = variantsByGroupId.get(group.id) || [];
    if (variants.length > 1) {
      const choice = await confirmDeletion({
        title: `Convert "${group.name}" to Single?`,
        items: [{ name: group.name, kind: 'Component Group' }],
        consequences: [
          `This group has ${variants.length} variants.`,
          `The first variant stays as "${group.name}" and the other ${variants.length - 1} become separate Single items.`,
        ],
        allowSoftDelete: true,
        allowPermanentDelete: false,
        defaultMode: 'soft',
      });
      if (choice === 'cancel') return;
    }
    try {
      const res = await api.post<{ promoted: InventoryItem; detachedCount: number }>(
        `/api/inventory/${encodeURIComponent(group.id)}/convert`,
        { target: 'single', detachOthers: variants.length > 1 }
      );
      await refreshAll();
      setSelectedId(res.promoted.id);
      toast('Converted group back to Single component', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Conversion failed', 'error');
    }
  };

  const handlePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(pQty);
    const ratePaise = rupeesToPaise(pRate);
    if (!qty || qty <= 0 || ratePaise < 0) {
      toast('Enter valid quantity and unit rate', 'warning');
      return;
    }
    try {
      await api.post('/api/inventory/purchase', {
        inventoryItemId: pItemId || null,
        itemName: pItemName.trim() || undefined,
        quantity: qty,
        unitRatePaise: ratePaise,
        date: pDate,
        accountId: pAccountId || null,
        paymentMethod: pPaymentMethod,
        projectId: pProjectId || null,
        addToStock: pAddToStock,
      });
      setPurchaseOpen(false);
      setPItemId('');
      setPItemName('');
      setPQty('1');
      setPRate('');
      await refreshAll();
      toast('Purchase recorded in Money Manager & Inventory', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Purchase failed', 'error');
    }
  };

  const handleBulkMove = async () => {
    if (selectedIds.length === 0) return;
    try {
      await api.post('/api/inventory/bulk-move', {
        itemIds: selectedIds,
        targetToolboxId: bulkMoveTarget || null,
      });
      setSelectedIds([]);
      await refreshAll();
      toast(`Moved ${selectedIds.length} item(s)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Bulk move failed', 'error');
    }
  };

  const handleDropOnToolbox = async (targetTbId: string | null, e: React.DragEvent) => {
    e.preventDefault();
    setDragOverTbId(null);
    const invId = e.dataTransfer.getData('application/x-procurator-inventory-id');
    if (!invId) return;
    try {
      await api.post('/api/inventory/bulk-move', {
        itemIds: [invId],
        targetToolboxId: targetTbId,
      });
      await refreshAll();
      toast('Moved item to toolbox', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Move failed', 'error');
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    try {
      await downloadAuthorizedFile(
        `/api/inventory/export?format=${format}`,
        format === 'csv' ? 'procurator-inventory.csv' : 'procurator-inventory.json'
      );
      toast(`Exported inventory as ${format.toUpperCase()}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  const handleSearchResultSelect = (res: InventorySearchResult) => {
    if (res.itemMode === 'variant' && res.parentGroupId) {
      setSelectedId(res.parentGroupId);
    } else {
      setSelectedId(res.itemId);
    }
  };

  const handleOpenToolboxFromSearch = (tbId: string | null) => {
    setSelectedId(null);
    if (!tbId) {
      setView('unassigned');
      setSelectedToolboxId(null);
      return;
    }
    setView('toolboxes');
    setSelectedToolboxId(tbId);
    const cur = toolboxById.get(tbId);
    if (cur) {
      setExpandedTbIds((prev) => {
        const next = new Set(prev);
        let p = cur.parentId;
        while (p) {
          next.add(p);
          p = toolboxById.get(p)?.parentId || null;
        }
        return next;
      });
    }
  };

  const toggleExpandTb = (tbId: string) => {
    setExpandedTbIds((prev) => {
      const next = new Set(prev);
      if (next.has(tbId)) next.delete(tbId);
      else next.add(tbId);
      return next;
    });
  };

  const renderToolboxTreeNodes = (parentId: string | null, depth = 0): React.ReactNode => {
    const children = childToolboxesByParent.get(parentId) || [];
    if (children.length === 0) return null;
    return children.map((tb) => {
      const hasKids = (childToolboxesByParent.get(tb.id) || []).length > 0;
      const expanded = expandedTbIds.has(tb.id);
      const isSelected = view === 'toolboxes' && selectedToolboxId === tb.id;
      const isDragOver = dragOverTbId === tb.id;
      return (
        <div key={tb.id}>
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('application/x-procurator-inventory-id')) {
                e.preventDefault();
                setDragOverTbId(tb.id);
              }
            }}
            onDragLeave={() => {
              if (dragOverTbId === tb.id) setDragOverTbId(null);
            }}
            onDrop={(e) => void handleDropOnToolbox(tb.id, e)}
            className="group flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors"
            style={{
              paddingLeft: `${depth * 14 + 6}px`,
              backgroundColor: isDragOver
                ? 'var(--pr-accent-subtle-bg)'
                : isSelected
                  ? 'var(--pr-accent-subtle-bg)'
                  : 'transparent',
              color: isSelected ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
            }}
          >
            {hasKids ? (
              <button
                type="button"
                onClick={() => toggleExpandTb(tb.id)}
                className="rounded p-0.5 hover:bg-[var(--pr-button-hover)]"
                aria-label={expanded ? 'Collapse' : 'Expand'}
              >
                {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => {
                setView('toolboxes');
                setSelectedToolboxId(tb.id);
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <FolderOpen
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: tb.color || (isSelected ? 'var(--pr-accent)' : 'var(--pr-text-muted)') }}
              />
              <span className={`truncate ${isSelected ? 'font-semibold' : ''}`}>{tb.name}</span>
            </button>

            <span className="tabular-nums text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
              {tb.recursiveItemCount ?? tb.directItemCount ?? 0}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setTbModalState({ open: true, mode: 'edit', toolbox: tb, defaultParentId: tb.parentId });
              }}
              className="hidden rounded p-0.5 group-hover:inline-flex hover:bg-[var(--pr-button-hover)]"
              style={{ color: 'var(--pr-text-muted)' }}
              title="Edit toolbox"
              aria-label={`Edit ${tb.name}`}
            >
              <Edit3 className="h-3 w-3" />
            </button>
          </div>
          {hasKids && expanded && renderToolboxTreeNodes(tb.id, depth + 1)}
        </div>
      );
    });
  };

  const renderItemCard = (item: InventoryItem) => {
    const isGroup = item.itemMode === 'multiple';
    const groupVariants = isGroup ? variantsByGroupId.get(item.id) || [] : [];
    const noteCount = noteCounts[item.id] || 0;
    const isNoteDragOver = dragOverCardId === item.id;
    const isChecked = selectedIds.includes(item.id);
    const currency = item.currency || preferences.currency || 'INR';

    return (
      <div
        key={item.id}
        draggable={!isGroup}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-procurator-inventory-id', item.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (hasInternalNoteDragPayload(e.dataTransfer)) {
            e.preventDefault();
            setDragOverCardId(item.id);
          }
        }}
        onDragLeave={() => {
          if (dragOverCardId === item.id) setDragOverCardId(null);
        }}
        onDrop={async (e) => {
          const dropped = extractDroppedNoteIds(e.dataTransfer);
          setDragOverCardId(null);
          if (!dropped || dropped.noteIds.length === 0) return;
          e.preventDefault();
          try {
            await api.post(`/api/inventory/${encodeURIComponent(item.id)}/notes/link`, { noteIds: dropped.noteIds });
            endDragSession();
            await refreshAll();
            toast(`Linked ${dropped.noteIds.length} note(s) to "${item.name}"`, 'success');
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Failed to link notes', 'error');
          }
        }}
        className="flex flex-col rounded-lg border p-3.5 transition-colors"
        style={{
          backgroundColor: isNoteDragOver ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
          borderColor: isNoteDragOver ? 'var(--pr-accent)' : 'var(--pr-border)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <input
              type="checkbox"
              checked={isChecked}
              onChange={(e) =>
                setSelectedIds((prev) =>
                  e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                )
              }
              className="mt-1 shrink-0"
              aria-label={`Select ${item.name}`}
            />
            <button
              type="button"
              onClick={() => setSelectedId(item.id)}
              className="min-w-0 flex-1 text-left"
            >
              <div className="flex items-center gap-1.5">
                {isGroup ? (
                  <Layers className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
                ) : (
                  <Package className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
                )}
                <span className="truncate text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {item.name}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                {item.modelType && <span>{item.modelType}</span>}
                {item.category && <span>· {item.category}</span>}
                {isGroup && <span>· Multiple ({groupVariants.length} variants)</span>}
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setEditItem(item)}
            className="shrink-0 rounded p-1 hover:bg-[var(--pr-button-hover)]"
            style={{ color: 'var(--pr-text-secondary)' }}
            title="Edit component"
            aria-label={`Edit ${item.name}`}
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="tabular-nums font-medium" style={{ color: 'var(--pr-text-primary)' }}>
            {isGroup ? (
              <span>
                {item.derivedPieceCount ?? 0} pcs
                {(item.derivedUnknownQtyCount || 0) > 0 ? '+' : ''}
              </span>
            ) : item.quantityUnknown ? (
              <span style={{ color: 'var(--pr-text-muted)' }}>Qty unknown</span>
            ) : (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void adjustStock(item.id, -1)}
                  className="rounded border p-0.5 hover:bg-[var(--pr-panel-alt-bg)]"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  aria-label="Decrease quantity"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[2.2rem] text-center">
                  {item.quantity} {item.unit}
                </span>
                <button
                  type="button"
                  onClick={() => void adjustStock(item.id, 1)}
                  className="rounded border p-0.5 hover:bg-[var(--pr-panel-alt-bg)]"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  aria-label="Increase quantity"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="tabular-nums text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
            {isGroup
              ? formatCurrency(item.derivedKnownValuePaise || 0, currency)
              : item.priceUnknown
                ? 'Price unknown'
                : formatCurrency(item.unitPricePaise, currency)}
          </div>
        </div>

        <div
          className="mt-2.5 flex items-center justify-between border-t pt-2 text-[11px]"
          style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
        >
          <span className="truncate">
            {item.toolboxPathText || item.binLabel || item.storageLocation || 'Unassigned'}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {noteCount > 0 && (
              <span className="inline-flex items-center gap-0.5 tabular-nums">
                <FileText className="h-3 w-3" /> {noteCount}
              </span>
            )}
            {!isGroup && (
              <button
                type="button"
                onClick={() => setStockItem(item)}
                className="hover:underline"
                style={{ color: 'var(--pr-link)' }}
              >
                Stock
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedId(item.id)}
              className="hover:underline"
              style={{ color: 'var(--pr-link)' }}
            >
              Open
            </button>
          </div>
        </div>
      </div>
    );
  };

  // --- Shared Modals (rendered regardless of detail/list view) ---
  const renderModals = () => (
    <>
      <InventoryAddModal
        open={addOpen}
        defaultToolboxId={view === 'toolboxes' ? selectedToolboxId : null}
        defaultCategoryId={
          view === 'categories' &&
          selectedCategoryFilter !== '__all__' &&
          selectedCategoryFilter !== '__uncategorized__'
            ? selectedCategoryFilter
            : null
        }
        toolboxes={toolboxes}
        categories={inventoryCategories}
        onClose={() => setAddOpen(false)}
        onCategoryCreated={() => bumpDataRevision()}
        onCreated={async (created, openImmediately) => {
          await refreshAll();
          if (openImmediately) setSelectedId(created.id);
          toast(
            created.itemMode === 'multiple'
              ? `Created group "${created.name}"`
              : `Added "${created.name}"`,
            'success'
          );
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <InventoryItemEditModal
        open={Boolean(editItem)}
        item={editItem}
        toolboxes={toolboxes}
        categories={inventoryCategories}
        onClose={() => setEditItem(null)}
        onCategoryCreated={() => bumpDataRevision()}
        onSaved={async (updated) => {
          await refreshAll();
          toast(`Saved changes to "${updated.name}"`, 'success');
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <InventoryStockModal
        open={Boolean(stockItem)}
        item={stockItem}
        toolboxes={toolboxes}
        projects={projects}
        onClose={() => setStockItem(null)}
        onUpdated={async () => {
          await refreshAll();
          toast('Stock movement recorded', 'success');
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <ProjectComponentAllocationModal
        open={Boolean(allocateToProjectItemId)}
        onClose={() => setAllocateToProjectItemId(null)}
        projects={projects}
        inventory={items}
        initialItemId={allocateToProjectItemId || undefined}
        onAllocated={refreshAll}
        toast={toast}
      />

      <InventoryToolboxModal
        open={tbModalState.open}
        mode={tbModalState.mode}
        toolbox={tbModalState.toolbox}
        defaultParentId={tbModalState.defaultParentId}
        toolboxes={toolboxes}
        onClose={() => setTbModalState((s) => ({ ...s, open: false }))}
        onSaved={async (saved) => {
          await refreshAll();
          if (tbModalState.mode === 'create') {
            setView('toolboxes');
            setSelectedToolboxId(saved.id);
          }
          toast(`Saved toolbox "${saved.name}"`, 'success');
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <InventoryToolboxDeleteModal
        open={Boolean(tbDeleteTarget)}
        toolbox={tbDeleteTarget}
        toolboxes={toolboxes}
        onClose={() => setTbDeleteTarget(null)}
        onDeleted={async (res) => {
          if (selectedToolboxId === tbDeleteTarget?.id) {
            setSelectedToolboxId(tbDeleteTarget?.parentId || null);
          }
          await refreshAll();
          toast(`Toolbox deleted (${res.movedItems} items safely preserved)`, 'success');
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <InventoryImportModal
        open={importOpen}
        toolboxes={toolboxes}
        onClose={() => setImportOpen(false)}
        onImported={refreshAll}
        toast={toast}
      />

      <InventoryPromptModal
        open={promptOpen}
        toolboxes={toolboxes}
        categories={inventoryCategories}
        onClose={() => setPromptOpen(false)}
        toast={toast}
      />

      <CategoryManagerModal
        open={manageCatsOpen}
        onClose={() => setManageCatsOpen(false)}
        initialScope="inventory"
        onChanged={refreshAll}
      />

      {purchaseOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
          aria-label="Record Purchase"
        >
          <div
            className="w-full max-w-md rounded-lg border p-5 shadow-xl"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Record Component Purchase
              </h3>
              <button
                type="button"
                onClick={() => setPurchaseOpen(false)}
                className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
                style={{ color: 'var(--pr-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePurchase} className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Existing Item (optional)
                </label>
                <select
                  value={pItemId}
                  onChange={(e) => setPItemId(e.target.value)}
                  className="w-full rounded border px-2.5 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="">New / unlisted purchase</option>
                  {items
                    .filter((i) => i.itemMode !== 'multiple')
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.parentGroupName ? `${i.parentGroupName} — ${i.name}` : i.name}
                      </option>
                    ))}
                </select>
              </div>
              {!pItemId && (
                <input
                  type="text"
                  value={pItemName}
                  onChange={(e) => setPItemName(e.target.value)}
                  placeholder="Purchase item description"
                  className="w-full rounded border px-2.5 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>Qty</label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    required
                    value={pQty}
                    onChange={(e) => setPQty(e.target.value)}
                    className="w-full rounded border px-2.5 py-1.5 tabular-nums outline-none"
                    style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>Unit Rate</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={pRate}
                    onChange={(e) => setPRate(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded border px-2.5 py-1.5 tabular-nums outline-none"
                    style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  />
                </div>
              </div>
              <div className="text-[11px] tabular-nums" style={{ color: 'var(--pr-text-muted)' }}>
                Total expense: {formatCurrency(multiplyQuantityRatePaise(Number(pQty || 0), rupeesToPaise(pRate || 0)), preferences.currency)}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  value={pDate}
                  onChange={(e) => setPDate(e.target.value)}
                  className="rounded border px-2.5 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
                <select
                  value={pAccountId}
                  onChange={(e) => setPAccountId(e.target.value)}
                  className="rounded border px-2 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="">Account (optional)</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={pPaymentMethod}
                  onChange={(e) => setPPaymentMethod(e.target.value)}
                  className="rounded border px-2 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="">Payment method</option>
                  {paymentMethods.map((m) => (
                    <option key={m.id} value={m.name}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <select
                  value={pProjectId}
                  onChange={(e) => setPProjectId(e.target.value)}
                  className="rounded border px-2 py-1.5 outline-none"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="">Project (optional)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
              {pItemId && (
                <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                  <input type="checkbox" checked={pAddToStock} onChange={(e) => setPAddToStock(e.target.checked)} />
                  Add purchased quantity to stock
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPurchaseOpen(false)}
                  className="rounded border px-3 py-1.5 font-medium"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded px-3.5 py-1.5 font-medium"
                  style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                >
                  Record Purchase
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );

  // --- DETAIL VIEW: Multiple Group ---
  if (selectedItem && selectedItem.itemMode === 'multiple') {
    const groupVariants = variantsByGroupId.get(selectedItem.id) || [];
    return (
      <div className="space-y-4">
        <InventorySearchBar
          activeGroupId={selectedItem.id}
          activeGroupName={selectedItem.name}
          projects={projects}
          onSelectResult={handleSearchResultSelect}
          onOpenToolbox={handleOpenToolboxFromSearch}
          onOpenProject={(pid) => navigate('projects', { entityId: pid, params: { section: 'resources' } })}
          onAddToProject={(iid) => setAllocateToProjectItemId(iid)}
        />
        <InventoryMultipleGroupView
          group={selectedItem}
          variants={groupVariants}
          toolboxes={toolboxes}
          noteCounts={noteCounts}
          onBack={() => void handleBackFromDetail()}
          onEditGroup={(g) => setEditItem(g)}
          onDeleteGroup={(g) => void handleDeleteItem(g)}
          onConvertToSingle={(g) => void handleConvertMultipleToSingle(g)}
          onEditVariant={(v) => setEditItem(v)}
          onStockVariant={(v) => setStockItem(v)}
          onDeleteVariant={(v) => void handleDeleteItem(v)}
          onOpenToolbox={handleOpenToolboxFromSearch}
          onOpenProject={(pid) => navigate('projects', { entityId: pid, params: { section: 'resources' } })}
          onAddVariantToProject={(iid) => setAllocateToProjectItemId(iid)}
          onRefresh={refreshAll}
          onNotesDirtyChange={setNotesSectionDirty}
          toast={toast}
        />
        {renderModals()}
      </div>
    );
  }

  // --- DETAIL VIEW: Single / Legacy / Variant ---
  if (selectedItem) {
    const itemProjects = projects.filter((p) =>
      p.toolRequirements.some((r) => r.inventoryItemId === selectedItem.id)
    );
    const itemPurchases = transactions.filter((t) => t.inventoryItemId === selectedItem.id);
    const currency = selectedItem.currency || preferences.currency || 'INR';
    const parentGroup = selectedItem.parentGroupId
      ? items.find((i) => i.id === selectedItem.parentGroupId) || null
      : null;

    return (
      <div className="space-y-4">
        <InventorySearchBar
          activeGroupId={parentGroup?.id || null}
          activeGroupName={parentGroup?.name || null}
          projects={projects}
          onSelectResult={handleSearchResultSelect}
          onOpenToolbox={handleOpenToolboxFromSearch}
          onOpenProject={(pid) => navigate('projects', { entityId: pid, params: { section: 'resources' } })}
          onAddToProject={(iid) => setAllocateToProjectItemId(iid)}
        />

        <div
          className="rounded-lg border p-4"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (parentGroup) setSelectedId(parentGroup.id);
                  else void handleBackFromDetail();
                }}
                className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--pr-link)' }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {parentGroup ? `Back to ${parentGroup.name}` : 'Back to Inventory'}
              </button>
              <h1 className="text-xl font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {selectedItem.name}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                {selectedItem.modelType && <span>Model / Type: {selectedItem.modelType}</span>}
                <span>· {selectedItem.category || 'Uncategorized'}</span>
                {selectedItem.toolboxId ? (
                  <button
                    type="button"
                    onClick={() => handleOpenToolboxFromSearch(selectedItem.toolboxId || null)}
                    className="hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    · {selectedItem.toolboxPathText || 'Toolbox'}
                  </button>
                ) : (
                  <span>· Unassigned Storage</span>
                )}
                {(selectedItem.binLabel || selectedItem.storageLocation) && (
                  <span>· Bin: {selectedItem.binLabel || selectedItem.storageLocation}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditItem(selectedItem)}
                className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
                style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-heading)' }}
              >
                <Edit3 className="h-3.5 w-3.5" /> Edit Component
              </button>
              <button
                type="button"
                onClick={() => setStockItem(selectedItem)}
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                <ArrowRightLeft className="h-3.5 w-3.5" /> Stock
              </button>
              {selectedItem.itemMode !== 'variant' && (
                <button
                  type="button"
                  onClick={() => void handleConvertSingleToMultiple(selectedItem)}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  <Layers className="h-3.5 w-3.5" /> Convert to Multiple
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPItemId(selectedItem.id);
                  setPRate(selectedItem.unitPricePaise ? String(selectedItem.unitPricePaise / 100) : '');
                  setPurchaseOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                <ShoppingBag className="h-3.5 w-3.5" /> Purchase
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteItem(selectedItem)}
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-error)' }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </div>

          {/* Summary Strip */}
          <div
            className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-xs sm:grid-cols-4"
            style={{ borderColor: 'var(--pr-border)' }}
          >
            <div>
              <div style={{ color: 'var(--pr-text-muted)' }}>Available / Total</div>
              <div className="mt-0.5 text-base font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
                {selectedItem.quantityUnknown
                  ? 'Unknown'
                  : `${selectedItem.availableQuantity ?? selectedItem.quantity} / ${selectedItem.totalTrackedQuantity ?? selectedItem.quantity} ${selectedItem.unit}`}
              </div>
              {(selectedItem.inProjectsQuantity || 0) > 0 && (
                <div className="text-[11px] tabular-nums" style={{ color: 'var(--pr-accent)' }}>
                  {selectedItem.inProjectsQuantity} in projects
                </div>
              )}
            </div>
            <div>
              <div style={{ color: 'var(--pr-text-muted)' }}>Unit Price</div>
              <div className="mt-0.5 text-base font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
                {selectedItem.priceUnknown ? 'Unknown' : formatCurrency(selectedItem.unitPricePaise, currency)}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--pr-text-muted)' }}>Condition / Supplier</div>
              <div className="mt-0.5 text-sm font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                {[selectedItem.condition, selectedItem.supplier].filter(Boolean).join(' · ') || '—'}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--pr-text-muted)' }}>Stock Locations</div>
              <div className="mt-0.5 text-sm font-medium tabular-nums" style={{ color: 'var(--pr-text-primary)' }}>
                {selectedItem.stockLots?.length || 1} lot(s)
              </div>
            </div>
          </div>
        </div>

        <InventoryWhereAreMyPieces
          item={selectedItem}
          onOpenToolbox={handleOpenToolboxFromSearch}
          onOpenProject={(pid) => navigate('projects', { entityId: pid, params: { section: 'resources' } })}
          onAddToProject={(iid) => setAllocateToProjectItemId(iid)}
        />

        {/* Detail Tabs */}
        <div className="flex flex-wrap gap-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
          {(
            [
              ['specifications', 'Specifications'],
              ['notes', `Notes (${noteCounts[selectedItem.id] || 0})`],
              ['datasheets', 'Datasheets'],
              ['links', 'Links'],
              ['projects', `Projects (${itemProjects.length})`],
              ['purchases', `Purchases (${itemPurchases.length})`],
              ['files', 'Files'],
            ] as Array<[DetailSection, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDetailSection(key)}
              className="border-b-2 px-3 py-2 text-xs font-medium"
              style={{
                borderColor: detailSection === key ? 'var(--pr-accent)' : 'transparent',
                color: detailSection === key ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {detailSection === 'specifications' && (
          <div className="space-y-4">
            {selectedItem.description && (
              <div
                className="rounded-lg border p-3.5 text-sm"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              >
                {selectedItem.description}
              </div>
            )}

            {/* Stock Lots */}
            {selectedItem.stockLots && selectedItem.stockLots.length > 0 && (
              <div
                className="rounded-lg border p-3.5"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <h3 className="mb-2 text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Storage Locations &amp; Stock Lots
                </h3>
                <div className="divide-y text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                  {selectedItem.stockLots.map((lot) => (
                    <div key={lot.id} className="flex items-center justify-between gap-3 py-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => handleOpenToolboxFromSearch(lot.toolboxId)}
                          className="font-medium hover:underline"
                          style={{ color: 'var(--pr-link)' }}
                        >
                          {lot.toolboxPathText || lot.legacyLocationText || 'Unassigned Storage'}
                        </button>
                        {lot.binLabel && (
                          <span style={{ color: 'var(--pr-text-muted)' }}> / {lot.binLabel}</span>
                        )}
                      </div>
                      <span className="tabular-nums font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                        {lot.quantity === null ? 'Unknown' : `${lot.quantity} ${selectedItem.unit}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div
              className="rounded-lg border p-3.5 space-y-3"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
            >
              <h3 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Technical Specifications
              </h3>
              {selectedItem.specifications.length > 0 ? (
                <div className="divide-y text-xs" style={{ borderColor: 'var(--pr-border)' }}>
                  {selectedItem.specifications.map((s, idx) => (
                    <div key={idx} className="flex items-center justify-between py-1.5">
                      <span style={{ color: 'var(--pr-text-secondary)' }}>{s.key}</span>
                      <div className="flex items-center gap-3">
                        <span className="tabular-nums font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                          {s.value} {s.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateSelectedPatch({
                              specifications: selectedItem.specifications.filter((_, i) => i !== idx),
                            })
                          }
                          className="text-[11px] hover:underline"
                          style={{ color: 'var(--pr-error)' }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                  No specifications added yet.
                </p>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!specKey.trim()) return;
                  void updateSelectedPatch({
                    specifications: [
                      ...selectedItem.specifications,
                      { key: specKey.trim(), value: specVal.trim(), unit: specUnit.trim() },
                    ],
                  });
                  setSpecKey('');
                  setSpecVal('');
                  setSpecUnit('');
                }}
                className="flex flex-wrap gap-2 pt-1"
              >
                <input
                  type="text"
                  value={specKey}
                  onChange={(e) => setSpecKey(e.target.value)}
                  placeholder="Property (e.g. Voltage)"
                  className="min-w-[120px] flex-1 rounded border px-2.5 py-1.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--pr-app-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
                <input
                  type="text"
                  value={specVal}
                  onChange={(e) => setSpecVal(e.target.value)}
                  placeholder="Value (e.g. 50)"
                  className="min-w-[100px] flex-1 rounded border px-2.5 py-1.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--pr-app-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
                <input
                  type="text"
                  value={specUnit}
                  onChange={(e) => setSpecUnit(e.target.value)}
                  placeholder="Unit (V)"
                  className="w-24 rounded border px-2.5 py-1.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--pr-app-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
                <button
                  type="submit"
                  className="rounded px-3 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                >
                  Add Spec
                </button>
              </form>
            </div>
          </div>
        )}

        {detailSection === 'notes' && (
          <div className="space-y-4">
            <ComponentNotesSection
              componentId={selectedItem.id}
              componentName={selectedItem.name}
              onDirtyChange={setNotesSectionDirty}
            />
            {parentGroup && (noteCounts[parentGroup.id] || 0) > 0 && (
              <div className="rounded-lg border p-3" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                <div className="mb-2 text-xs font-medium" style={{ color: 'var(--pr-text-muted)' }}>
                  Inherited notes from group &ldquo;{parentGroup.name}&rdquo;:
                </div>
                <ComponentNotesSection componentId={parentGroup.id} componentName={parentGroup.name} />
              </div>
            )}
          </div>
        )}

        {detailSection === 'datasheets' && (
          <ManagedFileManager
            ownerType="inventory_item"
            ownerId={selectedItem.id}
            category="datasheet"
          />
        )}

        {detailSection === 'links' && (
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            {selectedItem.importantLinks.map((lnk) => (
              <div key={lnk.id} className="flex items-center justify-between gap-2 text-xs">
                {isSafeHttpUrl(lnk.url) ? (
                  <a
                    href={lnk.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> {lnk.title || lnk.url}
                  </a>
                ) : (
                  <span style={{ color: 'var(--pr-text-muted)' }}>{lnk.title || lnk.url}</span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void updateSelectedPatch({
                      importantLinks: selectedItem.importantLinks.filter((x) => x.id !== lnk.id),
                    })
                  }
                  className="text-[11px] hover:underline"
                  style={{ color: 'var(--pr-error)' }}
                >
                  Remove
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isSafeHttpUrl(linkUrl.trim())) {
                  toast('Enter a valid http:// or https:// URL', 'warning');
                  return;
                }
                void updateSelectedPatch({
                  importantLinks: [
                    ...selectedItem.importantLinks,
                    { id: crypto.randomUUID(), title: linkTitle.trim() || linkUrl.trim(), url: linkUrl.trim() },
                  ],
                });
                setLinkTitle('');
                setLinkUrl('');
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                type="text"
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
                placeholder="Link title"
                className="min-w-[140px] flex-1 rounded border px-2.5 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--pr-app-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://..."
                className="min-w-[180px] flex-1 rounded border px-2.5 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--pr-app-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
              <button
                type="submit"
                className="rounded px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                Add Link
              </button>
            </form>
          </div>
        )}

        {detailSection === 'projects' && (
          <div className="space-y-2 text-xs">
            {itemProjects.length === 0 ? (
              <p className="py-6 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                Not linked to any projects yet.
              </p>
            ) : (
              itemProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => navigate('projects', { entityId: p.id })}
                  className="flex w-full items-center justify-between rounded-lg border px-3.5 py-2.5 text-left hover:bg-[var(--pr-button-hover)]"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>{p.title}</span>
                  <span style={{ color: 'var(--pr-text-muted)' }}>{p.status}</span>
                </button>
              ))
            )}
          </div>
        )}

        {detailSection === 'purchases' && (
          <div className="space-y-2 text-xs">
            {itemPurchases.length === 0 ? (
              <p className="py-6 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                No recorded purchases for this component.
              </p>
            ) : (
              itemPurchases.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between rounded-lg border px-3.5 py-2.5"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                >
                  <div>
                    <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>{tx.description}</div>
                    <div style={{ color: 'var(--pr-text-muted)' }}>{tx.date}</div>
                  </div>
                  <span className="tabular-nums font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                    {formatCurrency(tx.amountPaise, tx.currency || currency)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {detailSection === 'files' && (
          <ManagedFileManager
            ownerType="inventory_item"
            ownerId={selectedItem.id}
            category="attachment"
          />
        )}

        {renderModals()}
      </div>
    );
  }

  // --- MAIN WORKSPACE VIEW ---
  const visibleChildToolboxes =
    view === 'toolboxes'
      ? childToolboxesByParent.get(selectedToolboxId) || []
      : [];

  return (
    <div className="space-y-4">
      {/* Header & Action Strip */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Tools &amp; Components
          </h1>
          <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
            Storage-first toolboxes, flexible Single &amp; Multiple groups, exact SI-unit search, and shared purchase records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Plus className="h-3.5 w-3.5" /> Add Component
          </button>
          <button
            type="button"
            onClick={() =>
              setTbModalState({
                open: true,
                mode: 'create',
                toolbox: null,
                defaultParentId: view === 'toolboxes' ? selectedToolboxId : null,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
          >
            <FolderPlus className="h-3.5 w-3.5" /> New Toolbox
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            <Upload className="h-3.5 w-3.5" /> Import
          </button>
          <button
            type="button"
            onClick={() => setPromptOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            <FileCode className="h-3.5 w-3.5" /> Copy AI Prompt
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            title="Export JSON"
          >
            <Download className="h-3.5 w-3.5" /> JSON
          </button>
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            title="Export CSV"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setPItemId('');
              setPurchaseOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            <ShoppingBag className="h-3.5 w-3.5" /> Purchase
          </button>
          <button
            type="button"
            onClick={() => setManageCatsOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            <Tag className="h-3.5 w-3.5" /> Categories
          </button>
        </div>
      </div>

      {/* Always-visible Dedicated SI-unit Inventory Search */}
      <InventorySearchBar
        activeToolboxId={view === 'toolboxes' ? selectedToolboxId : null}
        activeToolboxName={selectedToolbox?.name || null}
        projects={projects}
        onSelectResult={handleSearchResultSelect}
        onOpenToolbox={handleOpenToolboxFromSearch}
        onOpenProject={(pid) => navigate('projects', { entityId: pid, params: { section: 'resources' } })}
        onAddToProject={(iid) => setAllocateToProjectItemId(iid)}
      />

      {/* Primary View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b" style={{ borderColor: 'var(--pr-border)' }}>
        <div className="flex shrink-0 gap-1 overflow-x-auto">
          {(
            [
              ['toolboxes', `Toolboxes (${activeToolboxes.length})`],
              ['all', `All Components (${topLevelItems.length})`],
              ['unassigned', `Unassigned (${unassignedCount})`],
              ['categories', 'Categories'],
              ['expenses', `Expenses (${componentExpenses.length})`],
            ] as Array<[WorkspaceView, string]>
          ).map(([vKey, label]) => (
            <button
              key={vKey}
              type="button"
              onClick={() => {
                setView(vKey);
                setSelectedIds([]);
              }}
              className="shrink-0 border-b-2 px-3 py-2 text-xs font-medium"
              style={{
                borderColor: view === vKey ? 'var(--pr-accent)' : 'transparent',
                color: view === vKey ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {view !== 'expenses' && (
          <select
            value={stockListFilter}
            onChange={(e) => setStockListFilter(e.target.value as 'all' | 'in_stock' | 'low_stock' | 'out_of_stock')}
            className="mb-1 rounded border px-2 py-1 text-xs outline-none"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
          >
            <option value="all">All stock levels</option>
            <option value="in_stock">In stock</option>
            <option value="low_stock">Low stock</option>
            <option value="out_of_stock">Out of stock</option>
          </select>
        )}
      </div>

      {/* Bulk Move Toolbar */}
      {selectedIds.length > 0 && view !== 'expenses' && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs"
          style={{ backgroundColor: 'var(--pr-accent-subtle-bg)', borderColor: 'var(--pr-accent)' }}
        >
          <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
            {selectedIds.length} component(s) selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkMoveTarget}
              onChange={(e) => setBulkMoveTarget(e.target.value)}
              className="rounded border px-2 py-1 outline-none"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <option value="">Unassigned Storage</option>
              {activeToolboxes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.pathText || t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleBulkMove()}
              className="rounded px-3 py-1 font-medium"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Move Selected
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="hover:underline"
              style={{ color: 'var(--pr-text-secondary)' }}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* VIEW: Expenses */}
      {view === 'expenses' ? (
        <div className="space-y-3">
          <div
            className="flex items-center justify-between rounded-lg border p-3.5 text-sm"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <span style={{ color: 'var(--pr-text-secondary)' }}>Total Component &amp; Tool Spend</span>
            <span className="text-lg font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
              {formatCurrency(totalComponentSpendPaise, preferences.currency)}
            </span>
          </div>
          {componentExpenses.length === 0 ? (
            <p className="py-10 text-center text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              No component purchases recorded yet.
            </p>
          ) : (
            <div className="divide-y rounded-lg border text-xs" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}>
              {componentExpenses.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div>
                    <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                      {tx.inventoryItemNameSnapshot || tx.description}
                    </div>
                    <div style={{ color: 'var(--pr-text-muted)' }}>{tx.date}</div>
                  </div>
                  <span className="tabular-nums font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                    {formatCurrency(tx.amountPaise, tx.currency || preferences.currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className={view === 'toolboxes' ? 'grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]' : ''}>
          {/* Nested Toolbox Tree Sidebar */}
          {view === 'toolboxes' && (
            <aside
              className="rounded-lg border p-2.5 h-fit"
              style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
            >
              <div className="mb-2 flex items-center justify-between px-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  <FolderTree className="h-3.5 w-3.5" style={{ color: 'var(--pr-accent)' }} /> Storage
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setTbModalState({ open: true, mode: 'create', toolbox: null, defaultParentId: null })
                  }
                  className="rounded p-0.5 hover:bg-[var(--pr-button-hover)]"
                  style={{ color: 'var(--pr-text-secondary)' }}
                  title="New top-level toolbox"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSelectedToolboxId(null)}
                className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-xs"
                style={{
                  backgroundColor: !selectedToolboxId ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                  color: !selectedToolboxId ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                }}
              >
                <span className={!selectedToolboxId ? 'font-semibold' : ''}>All Toolboxes</span>
                <span className="tabular-nums text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  {activeToolboxes.length}
                </span>
              </button>

              <div className="space-y-0.5">{renderToolboxTreeNodes(null, 0)}</div>

              <div
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-procurator-inventory-id')) {
                    e.preventDefault();
                    setDragOverTbId('__unassigned__');
                  }
                }}
                onDragLeave={() => {
                  if (dragOverTbId === '__unassigned__') setDragOverTbId(null);
                }}
                onDrop={(e) => void handleDropOnToolbox(null, e)}
                className="mt-2 border-t pt-2"
                style={{ borderColor: 'var(--pr-border)' }}
              >
                <button
                  type="button"
                  onClick={() => setView('unassigned')}
                  className="flex w-full items-center justify-between rounded-md px-2 py-1 text-xs hover:bg-[var(--pr-button-hover)]"
                  style={{
                    backgroundColor: dragOverTbId === '__unassigned__' ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                    color: 'var(--pr-text-secondary)',
                  }}
                >
                  <span>Unassigned Storage</span>
                  <span className="tabular-nums text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                    {unassignedCount}
                  </span>
                </button>
              </div>
            </aside>
          )}

          {/* Main Content Area */}
          <div className="min-w-0 space-y-4">
            {/* Category Filter Row */}
            {view === 'categories' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryFilter('__all__')}
                  className="rounded-md border px-2.5 py-1"
                  style={{
                    borderColor: selectedCategoryFilter === '__all__' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: selectedCategoryFilter === '__all__' ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCategoryFilter('__uncategorized__')}
                  className="rounded-md border px-2.5 py-1"
                  style={{
                    borderColor: selectedCategoryFilter === '__uncategorized__' ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: selectedCategoryFilter === '__uncategorized__' ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  Uncategorized
                </button>
                {inventoryCategories
                  .filter((c) => !c.isSystemLocked && c.internalKey !== 'uncategorized')
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCategoryFilter(c.id)}
                      className="rounded-md border px-2.5 py-1"
                      style={{
                        borderColor: selectedCategoryFilter === c.id ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: selectedCategoryFilter === c.id ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                        color: 'var(--pr-text-primary)',
                      }}
                    >
                      {c.name}
                    </button>
                  ))}
              </div>
            )}

            {/* Toolbox Breadcrumb & Header */}
            {view === 'toolboxes' && selectedToolbox && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-1 text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                    <button
                      type="button"
                      onClick={() => setSelectedToolboxId(null)}
                      className="hover:underline"
                      style={{ color: 'var(--pr-link)' }}
                    >
                      Toolboxes
                    </button>
                    {selectedToolboxBreadcrumbs.map((bc) => (
                      <React.Fragment key={bc.id}>
                        <span>/</span>
                        <button
                          type="button"
                          onClick={() => setSelectedToolboxId(bc.id)}
                          className="hover:underline"
                          style={{ color: bc.id === selectedToolbox.id ? 'var(--pr-heading)' : 'var(--pr-link)' }}
                        >
                          {bc.name}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    {selectedToolbox.storageType && <span>{selectedToolbox.storageType}</span>}
                    {selectedToolbox.binLabel && <span>· Bin: {selectedToolbox.binLabel}</span>}
                    <span className="tabular-nums">
                      · {selectedToolbox.directItemCount || 0} direct / {selectedToolbox.recursiveItemCount || 0} total items
                    </span>
                    <span className="tabular-nums">
                      · {formatCurrency(selectedToolbox.recursiveValuePaise || 0, preferences.currency)}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setTbModalState({
                        open: true,
                        mode: 'create',
                        toolbox: null,
                        defaultParentId: selectedToolbox.id,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-[var(--pr-button-hover)]"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> Sub-toolbox
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTbModalState({
                        open: true,
                        mode: 'edit',
                        toolbox: selectedToolbox,
                        defaultParentId: selectedToolbox.parentId,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-[var(--pr-button-hover)]"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.post(`/api/inventory/toolboxes/${encodeURIComponent(selectedToolbox.id)}/duplicate`, {});
                        await refreshAll();
                        toast('Duplicated empty toolbox structure', 'success');
                      } catch (err) {
                        toast(err instanceof Error ? err.message : 'Duplicate failed', 'error');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-[var(--pr-button-hover)]"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                    title="Duplicate empty structure"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTbDeleteTarget(selectedToolbox)}
                    className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-[var(--pr-button-hover)]"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-error)' }}
                    title="Delete toolbox safely"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Child / Top-level Toolbox Cards */}
            {view === 'toolboxes' && visibleChildToolboxes.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleChildToolboxes.map((tb) => (
                  <div
                    key={tb.id}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-procurator-inventory-id')) {
                        e.preventDefault();
                        setDragOverTbId(tb.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverTbId === tb.id) setDragOverTbId(null);
                    }}
                    onDrop={(e) => void handleDropOnToolbox(tb.id, e)}
                    className="flex flex-col justify-between rounded-lg border p-3.5 transition-colors"
                    style={{
                      backgroundColor: dragOverTbId === tb.id ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                      borderColor: dragOverTbId === tb.id ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedToolboxId(tb.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <FolderOpen
                            className="h-4 w-4 shrink-0"
                            style={{ color: tb.color || 'var(--pr-accent)' }}
                          />
                          <span className="truncate text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                            {tb.name}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                          {[tb.storageType, tb.binLabel, tb.locationNote].filter(Boolean).join(' · ') || 'Storage container'}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setTbModalState({ open: true, mode: 'edit', toolbox: tb, defaultParentId: tb.parentId })
                        }
                        className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
                        style={{ color: 'var(--pr-text-secondary)' }}
                        title="Edit toolbox"
                        aria-label={`Edit ${tb.name}`}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div
                      className="mt-3 flex items-center justify-between border-t pt-2 text-[11px] tabular-nums"
                      style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                    >
                      <span>
                        {tb.recursiveItemCount ?? tb.directItemCount ?? 0} item(s) · {tb.recursivePieceCount ?? 0} pcs
                      </span>
                      <span>{formatCurrency(tb.recursiveValuePaise || 0, preferences.currency)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Empty Toolbox Prompt */}
            {view === 'toolboxes' && !selectedToolbox && visibleChildToolboxes.length === 0 && (
              <div
                className="rounded-lg border p-8 text-center"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <FolderTree className="mx-auto mb-2 h-8 w-8" style={{ color: 'var(--pr-text-muted)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Organize by Toolbox or go straight to Components
                </h2>
                <p className="mx-auto mt-1 max-w-md text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                  Create drawers, toolboxes, or shelves to mirror your real workspace — or add components right away into Unassigned Storage.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setTbModalState({ open: true, mode: 'create', toolbox: null, defaultParentId: null })
                    }
                    className="rounded-md px-3.5 py-1.5 font-medium"
                    style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                  >
                    + New Toolbox
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddOpen(true)}
                    className="rounded-md border px-3.5 py-1.5 font-medium"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  >
                    + Add Component
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="rounded-md border px-3.5 py-1.5 font-medium"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  >
                    Import Inventory
                  </button>
                </div>
              </div>
            )}

            {/* Components Grid */}
            {visibleItems.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleItems.map(renderItemCard)}
              </div>
            ) : (
              (view !== 'toolboxes' || selectedToolbox) && (
                <div
                  className="rounded-lg border px-4 py-8 text-center text-xs"
                  style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
                >
                  No components in this view yet. Click <strong style={{ color: 'var(--pr-heading)' }}>+ Add Component</strong> or drag an item onto this toolbox.
                </div>
              )
            )}
          </div>
        </div>
      )}

      {renderModals()}
    </div>
  );
};
