import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ClipboardPaste,
  Edit3,
  FileText,
  Layers,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { formatCurrency } from '../../../shared/domainLogic';
import {
  formatMinorUnitsDecimal,
  parseDecimalToMinorUnits,
  parseThreeColumnVariantPaste,
  type ParsedVariantPasteRow,
} from '../../../shared/inventoryEngine';
import type {
  InventoryItem,
  InventoryPriceBasis,
  InventoryToolbox,
} from '../../../shared/types';
import { api } from '../../api';
import { ComponentNotesSection } from './ComponentNotesSection';
import { InventoryWhereAreMyPieces } from './InventoryWhereAreMyPieces';

interface InventoryMultipleGroupViewProps {
  group: InventoryItem;
  variants: InventoryItem[];
  toolboxes: InventoryToolbox[];
  noteCounts: Record<string, number>;
  onBack: () => void;
  onEditGroup: (group: InventoryItem) => void;
  onDeleteGroup: (group: InventoryItem) => void;
  onConvertToSingle: (group: InventoryItem) => void;
  onEditVariant: (variant: InventoryItem) => void;
  onStockVariant: (variant: InventoryItem) => void;
  onDeleteVariant: (variant: InventoryItem) => void;
  onOpenToolbox: (toolboxId: string | null) => void;
  onOpenProject?: (projectId: string) => void;
  onAddVariantToProject?: (itemId: string) => void;
  onRefresh: () => Promise<void>;
  onNotesDirtyChange?: (dirty: boolean) => void;
  toast: (msg: string, tone?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const InventoryMultipleGroupView: React.FC<InventoryMultipleGroupViewProps> = ({
  group,
  variants,
  toolboxes,
  noteCounts,
  onBack,
  onEditGroup,
  onDeleteGroup,
  onConvertToSingle,
  onEditVariant,
  onStockVariant,
  onDeleteVariant,
  onOpenToolbox,
  onOpenProject,
  onAddVariantToProject,
  onRefresh,
  onNotesDirtyChange,
  toast,
}) => {
  const [tab, setTab] = useState<'variants' | 'notes'>('variants');
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'qty' | 'price'>('name');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMoveTarget, setBulkMoveTarget] = useState('');
  const [expandedVariantId, setExpandedVariantId] = useState<string | null>(null);

  // Minimal 3-field quick-add row
  const [qModel, setQModel] = useState('');
  const [qQty, setQQty] = useState('');
  const [qPrice, setQPrice] = useState('');
  const [qBasis, setQBasis] = useState<InventoryPriceBasis>('unit');
  const [savingQuick, setSavingQuick] = useState(false);
  const modelInputRef = useRef<HTMLInputElement | null>(null);

  // Duplicate conflict state for quick add
  const [dupConflict, setDupConflict] = useState<{
    existing: InventoryItem;
    model: string;
    qty: number | null;
    priceMinor: number | null;
    basis: InventoryPriceBasis;
  } | null>(null);

  // Inline paste 3 columns modal
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteRows, setPasteRows] = useState<ParsedVariantPasteRow[]>([]);
  const [pasteBasis, setPasteBasis] = useState<InventoryPriceBasis>('unit');
  const [pasteCommitting, setPasteCommitting] = useState(false);

  // Derived totals (always computed authoritatively from variants)
  const totals = useMemo(() => {
    let totalPieces = 0;
    let knownValuePaise = 0;
    let unknownPriceCount = 0;
    let unknownQtyCount = 0;
    for (const v of variants) {
      const qUnknown = Boolean(v.quantityUnknown);
      const pUnknown = Boolean(v.priceUnknown);
      if (qUnknown) {
        unknownQtyCount += 1;
      } else {
        totalPieces += Number(v.quantity || 0);
      }
      if (pUnknown) {
        unknownPriceCount += 1;
      } else if (!qUnknown) {
        if (v.priceBasis === 'total' && v.batchTotalPaise != null) {
          knownValuePaise += v.batchTotalPaise;
        } else {
          knownValuePaise += Math.round(Number(v.quantity || 0) * Number(v.unitPricePaise || 0));
        }
      } else if (v.priceBasis === 'total' && v.batchTotalPaise != null) {
        knownValuePaise += v.batchTotalPaise;
      }
    }
    return {
      variantCount: variants.length,
      totalPieces,
      knownValuePaise,
      unknownPriceCount,
      unknownQtyCount,
    };
  }, [variants]);

  const filteredVariants = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = variants.filter((v) => {
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.modelType.toLowerCase().includes(q) ||
        (v.binLabel || '').toLowerCase().includes(q) ||
        (v.toolboxPathText || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'qty') return (a.quantity || 0) - (b.quantity || 0);
      if (sortBy === 'price') return (a.unitPricePaise || 0) - (b.unitPricePaise || 0);
      return (a.modelType || a.name).localeCompare(b.modelType || b.name, undefined, { numeric: true });
    });
  }, [variants, filterText, sortBy]);

  const currency = group.currency || 'INR';

  const quickLinePreview = useMemo(() => {
    const qtyNum = qQty.trim() ? Number(qQty.trim()) : null;
    const priceMinor = qPrice.trim() ? parseDecimalToMinorUnits(qPrice.trim()) : null;
    if (priceMinor === null || qtyNum === null || !Number.isFinite(qtyNum) || qtyNum < 0) return null;
    if (qBasis === 'total') {
      const unitPaise = qtyNum > 0 ? Math.round(priceMinor / qtyNum) : 0;
      return `${formatCurrency(priceMinor, currency)} total (${formatCurrency(unitPaise, currency)}/pc)`;
    }
    return `${formatCurrency(Math.round(qtyNum * priceMinor), currency)} total`;
  }, [qQty, qPrice, qBasis, currency]);

  const commitQuickAdd = async (
    model: string,
    qty: number | null,
    priceMinor: number | null,
    basis: InventoryPriceBasis,
    keepFocus: boolean
  ) => {
    setSavingQuick(true);
    try {
      await api.post<InventoryItem>('/api/inventory', {
        itemMode: 'variant',
        parentGroupId: group.id,
        name: model,
        modelType: model,
        categoryId: group.categoryId || null,
        category: group.category || '',
        toolboxId: group.toolboxId || null,
        binLabel: group.binLabel || '',
        quantityUnknown: qty === null,
        quantity: qty === null ? 0 : qty,
        unit: group.unit || 'pcs',
        priceBasis: basis,
        priceUnknown: priceMinor === null,
        unitPricePaise: priceMinor === null || basis === 'total' ? 0 : priceMinor,
        batchTotalPaise: priceMinor !== null && basis === 'total' ? priceMinor : null,
        currency,
      });
      setQModel('');
      setQQty('');
      setQPrice('');
      await onRefresh();
      toast(`Added variant "${model}"`, 'success');
      if (keepFocus) window.setTimeout(() => modelInputRef.current?.focus(), 30);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add variant', 'error');
    } finally {
      setSavingQuick(false);
    }
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const model = qModel.trim();
    if (!model) {
      toast('Enter a Type / Model name.', 'warning');
      return;
    }
    const qtyNum = qQty.trim() ? Number(qQty.trim()) : null;
    if (qQty.trim() && (!Number.isFinite(qtyNum) || (qtyNum ?? 0) < 0)) {
      toast('No. of pieces must be non-negative.', 'warning');
      return;
    }
    const priceMinor = qPrice.trim() ? parseDecimalToMinorUnits(qPrice.trim()) : null;
    if (qPrice.trim() && priceMinor === null) {
      toast('Enter a valid non-negative price.', 'warning');
      return;
    }

    const existing = variants.find(
      (v) => (v.modelType || v.name).trim().toLowerCase() === model.toLowerCase()
    );
    if (existing) {
      setDupConflict({ existing, model, qty: qtyNum, priceMinor, basis: qBasis });
      return;
    }
    await commitQuickAdd(model, qtyNum, priceMinor, qBasis, true);
  };

  const handleResolveDuplicate = async (action: 'add_qty' | 'create_new') => {
    if (!dupConflict) return;
    const { existing, model, qty, priceMinor, basis } = dupConflict;
    setDupConflict(null);
    if (action === 'create_new') {
      await commitQuickAdd(model, qty, priceMinor, basis, true);
      return;
    }
    if (qty === null || qty === 0) {
      toast('No quantity entered to add to existing variant.', 'info');
      return;
    }
    try {
      await api.post(`/api/inventory/${encodeURIComponent(existing.id)}/movements`, {
        action: 'receive',
        quantity: qty,
        purpose: 'Added via quick row',
      });
      setQModel('');
      setQQty('');
      setQPrice('');
      await onRefresh();
      toast(`Added ${qty} to existing "${existing.modelType || existing.name}"`, 'success');
      window.setTimeout(() => modelInputRef.current?.focus(), 30);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update existing variant', 'error');
    }
  };

  const handleQuickAdjust = async (variant: InventoryItem, delta: number) => {
    try {
      await api.post(`/api/inventory/${encodeURIComponent(variant.id)}/adjust`, { delta });
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Cannot adjust quantity', 'warning');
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
      await onRefresh();
      toast(`Moved ${selectedIds.length} variant(s)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Bulk move failed', 'error');
    }
  };

  const handleParsePaste = (text: string) => {
    setPasteText(text);
    setPasteRows(parseThreeColumnVariantPaste(text));
  };

  const handleCommitPaste = async () => {
    const valid = pasteRows.filter((r) => !r.error && r.model.trim());
    if (valid.length === 0) {
      toast('No valid rows to add.', 'warning');
      return;
    }
    setPasteCommitting(true);
    let added = 0;
    try {
      for (const row of valid) {
        const priceMinor = row.priceAmount ? parseDecimalToMinorUnits(row.priceAmount) : null;
        await api.post('/api/inventory', {
          itemMode: 'variant',
          parentGroupId: group.id,
          name: row.model.trim(),
          modelType: row.model.trim(),
          categoryId: group.categoryId || null,
          category: group.category || '',
          toolboxId: group.toolboxId || null,
          binLabel: group.binLabel || '',
          quantityUnknown: row.quantity === null,
          quantity: row.quantity === null ? 0 : row.quantity,
          unit: group.unit || 'pcs',
          priceBasis: pasteBasis,
          priceUnknown: priceMinor === null,
          unitPricePaise: priceMinor === null || pasteBasis === 'total' ? 0 : priceMinor,
          batchTotalPaise: priceMinor !== null && pasteBasis === 'total' ? priceMinor : null,
          currency,
        });
        added += 1;
      }
      setPasteOpen(false);
      setPasteText('');
      setPasteRows([]);
      await onRefresh();
      toast(`Added ${added} variant(s) to ${group.name}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : `Added ${added} before error occurred`, 'error');
    } finally {
      setPasteCommitting(false);
    }
  };

  const allSelected = filteredVariants.length > 0 && selectedIds.length === filteredVariants.length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div
        className="rounded-lg border p-4"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: 'var(--pr-link)' }}
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Inventory
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-5 w-5 shrink-0" style={{ color: 'var(--pr-accent)' }} />
              <h1 className="text-xl font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {group.name}
              </h1>
              <span className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                Multiple Group
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              {group.toolboxId ? (
                <button
                  type="button"
                  onClick={() => onOpenToolbox(group.toolboxId || null)}
                  className="hover:underline"
                  style={{ color: 'var(--pr-link)' }}
                >
                  {group.toolboxPathText || 'Toolbox'}
                </button>
              ) : (
                <span>Unassigned Storage</span>
              )}
              {group.category && <span>· {group.category}</span>}
              {group.binLabel && <span>· Bin: {group.binLabel}</span>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onEditGroup(group)}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              <Edit3 className="h-3.5 w-3.5" /> Edit Group
            </button>
            <button
              type="button"
              onClick={() => onConvertToSingle(group)}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              <Package className="h-3.5 w-3.5" /> Convert to Single
            </button>
            <button
              type="button"
              onClick={() => onDeleteGroup(group)}
              className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-error)' }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        </div>

        {/* Derived Totals Strip */}
        <div
          className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-xs sm:grid-cols-4"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div>
            <div style={{ color: 'var(--pr-text-muted)' }}>Variants</div>
            <div className="text-base font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
              {totals.variantCount}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--pr-text-muted)' }}>Total Pieces</div>
            <div className="text-base font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
              {totals.totalPieces}
              {totals.unknownQtyCount > 0 ? `+` : ''}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--pr-text-muted)' }}>Known Value</div>
            <div className="text-base font-semibold tabular-nums" style={{ color: 'var(--pr-heading)' }}>
              {formatCurrency(totals.knownValuePaise, currency)}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--pr-text-muted)' }}>Unknown Entries</div>
            <div className="text-base font-semibold tabular-nums" style={{ color: 'var(--pr-text-secondary)' }}>
              {totals.unknownPriceCount} price · {totals.unknownQtyCount} qty
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b" style={{ borderColor: 'var(--pr-border)' }}>
        <button
          type="button"
          onClick={() => setTab('variants')}
          className="border-b-2 px-3.5 py-2 text-xs font-medium"
          style={{
            borderColor: tab === 'variants' ? 'var(--pr-accent)' : 'transparent',
            color: tab === 'variants' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
          }}
        >
          Variants ({variants.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('notes')}
          className="inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium"
          style={{
            borderColor: tab === 'notes' ? 'var(--pr-accent)' : 'transparent',
            color: tab === 'notes' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
          }}
        >
          <FileText className="h-3.5 w-3.5" /> Group Notes ({noteCounts[group.id] || 0})
        </button>
      </div>

      {tab === 'notes' ? (
        <ComponentNotesSection
          componentId={group.id}
          componentName={group.name}
          onDirtyChange={onNotesDirtyChange}
        />
      ) : (
        <div className="space-y-3">
          {/* Minimal 3-Field Rapid Add Bar */}
          <form
            onSubmit={handleQuickAddSubmit}
            className="rounded-lg border p-3"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Quick Add Variant (3 fields only)
              </span>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--pr-link)' }}
              >
                <ClipboardPaste className="h-3.5 w-3.5" /> Paste 3 columns
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.6fr_0.9fr_1.1fr_auto]">
              <input
                ref={modelInputRef}
                type="text"
                value={qModel}
                onChange={(e) => setQModel(e.target.value)}
                placeholder="Type / Model (e.g. 10 µF, 4.7 µF)"
                className="rounded-md border px-3 py-1.5 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-app-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
              <input
                type="number"
                min={0}
                step="any"
                value={qQty}
                onChange={(e) => setQQty(e.target.value)}
                placeholder="No. of pieces"
                className="rounded-md border px-3 py-1.5 text-sm tabular-nums outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-app-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
              <div className="flex gap-1">
                <input
                  type="text"
                  inputMode="decimal"
                  value={qPrice}
                  onChange={(e) => setQPrice(e.target.value)}
                  placeholder={qBasis === 'total' ? 'Batch total' : 'Price / piece'}
                  className="min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-sm tabular-nums outline-none focus:border-[var(--pr-accent)]"
                  style={{
                    backgroundColor: 'var(--pr-app-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
                <select
                  value={qBasis}
                  onChange={(e) => setQBasis(e.target.value as InventoryPriceBasis)}
                  className="rounded-md border px-1.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-alt-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-secondary)',
                  }}
                  aria-label="Price basis"
                >
                  <option value="unit">/pc</option>
                  <option value="total">total</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={savingQuick}
                className="inline-flex items-center justify-center gap-1 rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
            {quickLinePreview && (
              <div className="mt-1.5 text-[11px] tabular-nums" style={{ color: 'var(--pr-text-muted)' }}>
                Preview: {quickLinePreview}
              </div>
            )}

            {dupConflict && (
              <div
                className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <span style={{ color: 'var(--pr-text-primary)' }}>
                  &ldquo;{dupConflict.model}&rdquo; already exists in this group ({dupConflict.existing.quantityUnknown ? 'unknown' : dupConflict.existing.quantity} pcs).
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleResolveDuplicate('add_qty')}
                    className="rounded px-2.5 py-1 text-[11px] font-medium"
                    style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                  >
                    Add Qty to Existing
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveDuplicate('create_new')}
                    className="rounded border px-2.5 py-1 text-[11px] font-medium"
                    style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                  >
                    Create Separate Row
                  </button>
                  <button
                    type="button"
                    onClick={() => setDupConflict(null)}
                    className="p-0.5"
                    style={{ color: 'var(--pr-text-muted)' }}
                    aria-label="Cancel"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </form>

          {/* Filter / Sort / Bulk Move Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div
                className="flex items-center gap-1.5 rounded-md border px-2.5 py-1"
                style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
              >
                <Search className="h-3.5 w-3.5" style={{ color: 'var(--pr-text-muted)' }} />
                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Filter variants..."
                  className="w-40 bg-transparent text-xs outline-none"
                  style={{ color: 'var(--pr-text-primary)' }}
                />
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'name' | 'qty' | 'price')}
                className="rounded-md border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-secondary)',
                }}
              >
                <option value="name">Sort: Type / Model</option>
                <option value="qty">Sort: Pieces</option>
                <option value="price">Sort: Price</option>
              </select>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: 'var(--pr-text-secondary)' }}>{selectedIds.length} selected</span>
                <select
                  value={bulkMoveTarget}
                  onChange={(e) => setBulkMoveTarget(e.target.value)}
                  className="rounded border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <option value="">Unassigned Storage</option>
                  {toolboxes
                    .filter((t) => !t.archived)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.pathText || t.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={handleBulkMove}
                  className="rounded px-2.5 py-1 text-xs font-medium"
                  style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                >
                  Move
                </button>
              </div>
            )}
          </div>

          {/* Variants Table */}
          <div
            className="overflow-x-auto rounded-lg border"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr
                  className="border-b"
                  style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? filteredVariants.map((v) => v.id) : [])
                      }
                      aria-label="Select all variants"
                    />
                  </th>
                  <th className="px-3 py-2 font-medium">Type / Model</th>
                  <th className="px-3 py-2 font-medium">Pieces</th>
                  <th className="px-3 py-2 font-medium">Price / pc</th>
                  <th className="px-3 py-2 font-medium">Line Total</th>
                  <th className="px-3 py-2 font-medium">Location</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredVariants.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                      No variants yet. Use the 3-field quick-add row above or paste 3 columns from a spreadsheet.
                    </td>
                  </tr>
                ) : (
                  filteredVariants.map((v) => {
                    const isExpanded = expandedVariantId === v.id;
                    const lineTotal =
                      v.priceUnknown
                        ? null
                        : v.priceBasis === 'total' && v.batchTotalPaise != null
                          ? v.batchTotalPaise
                          : v.quantityUnknown
                            ? null
                            : Math.round(Number(v.quantity || 0) * Number(v.unitPricePaise || 0));
                    return (
                      <React.Fragment key={v.id}>
                        <tr
                          className="border-b last:border-b-0 hover:bg-[var(--pr-button-hover)]"
                          style={{ borderColor: 'var(--pr-border)' }}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(v.id)}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)
                                )
                              }
                              aria-label={`Select ${v.modelType || v.name}`}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => setExpandedVariantId(isExpanded ? null : v.id)}
                              className="text-left font-medium hover:underline"
                              style={{ color: 'var(--pr-heading)' }}
                            >
                              {v.modelType || v.name}
                            </button>
                            {(noteCounts[v.id] || 0) > 0 && (
                              <span className="ml-2 text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                                {noteCounts[v.id]} note(s)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {v.quantityUnknown ? (
                              <span style={{ color: 'var(--pr-text-muted)' }}>Unknown</span>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjust(v, -1)}
                                  className="rounded border p-0.5 hover:bg-[var(--pr-panel-alt-bg)]"
                                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                                  aria-label="Decrease quantity"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="min-w-[2.2rem] text-center font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                                  {v.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjust(v, 1)}
                                  className="rounded border p-0.5 hover:bg-[var(--pr-panel-alt-bg)]"
                                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                                  aria-label="Increase quantity"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                            {(v.inProjectsQuantity || 0) > 0 && (
                              <div className="mt-0.5 text-[10px]" style={{ color: 'var(--pr-accent)' }}>
                                {v.inProjectsQuantity} in projects
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 tabular-nums" style={{ color: 'var(--pr-text-primary)' }}>
                            {v.priceUnknown ? (
                              <span style={{ color: 'var(--pr-text-muted)' }}>Unknown</span>
                            ) : (
                              formatCurrency(v.unitPricePaise, v.currency || currency)
                            )}
                          </td>
                          <td className="px-3 py-2 tabular-nums font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                            {lineTotal !== null ? formatCurrency(lineTotal, v.currency || currency) : '—'}
                          </td>
                          <td className="px-3 py-2" style={{ color: 'var(--pr-text-secondary)' }}>
                            {v.toolboxPathText || v.binLabel || 'Unassigned'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setExpandedVariantId(isExpanded ? null : v.id)}
                                className="rounded p-1 hover:bg-[var(--pr-panel-alt-bg)]"
                                style={{ color: 'var(--pr-text-secondary)' }}
                                title="Notes & details"
                                aria-label="Notes and details"
                              >
                                <FileText className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onStockVariant(v)}
                                className="rounded p-1 hover:bg-[var(--pr-panel-alt-bg)]"
                                style={{ color: 'var(--pr-text-secondary)' }}
                                title="Move / adjust stock"
                                aria-label="Move or adjust stock"
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onEditVariant(v)}
                                className="rounded p-1 hover:bg-[var(--pr-panel-alt-bg)]"
                                style={{ color: 'var(--pr-text-primary)' }}
                                title="Edit variant"
                                aria-label={`Edit ${v.modelType || v.name}`}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteVariant(v)}
                                className="rounded p-1 hover:bg-[var(--pr-panel-alt-bg)]"
                                style={{ color: 'var(--pr-error)' }}
                                title="Delete variant"
                                aria-label={`Delete ${v.modelType || v.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr style={{ backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                            <td colSpan={7} className="border-b px-4 py-3" style={{ borderColor: 'var(--pr-border)' }}>
                              <div className="space-y-3">
                                <InventoryWhereAreMyPieces
                                  item={v}
                                  onOpenToolbox={onOpenToolbox}
                                  onOpenProject={(pid) => onOpenProject?.(pid)}
                                  onAddToProject={onAddVariantToProject}
                                  defaultExpanded={(v.inProjectsQuantity || 0) > 0 || (v.consumedQuantity || 0) > 0}
                                />
                                <ComponentNotesSection
                                  componentId={v.id}
                                  componentName={`${group.name} — ${v.modelType || v.name}`}
                                  onDirtyChange={onNotesDirtyChange}
                                />
                                {(noteCounts[group.id] || 0) > 0 && (
                                  <div className="border-t pt-2.5" style={{ borderColor: 'var(--pr-border)' }}>
                                    <div className="mb-1 text-[11px] font-medium" style={{ color: 'var(--pr-text-muted)' }}>
                                      Inherited from parent group &ldquo;{group.name}&rdquo; ({noteCounts[group.id]} note(s)):
                                    </div>
                                    <ComponentNotesSection
                                      componentId={group.id}
                                      componentName={group.name}
                                    />
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Paste 3 Columns Modal */}
      {pasteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          role="dialog"
          aria-modal="true"
          aria-label="Paste 3 Columns"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-lg border p-5 shadow-xl"
            style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Paste 3 Columns into &ldquo;{group.name}&rdquo;
              </h3>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
                style={{ color: 'var(--pr-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-2 text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              Paste tab-separated or comma-separated lines: <code>Type / Model, Pieces, Price</code>. Blank quantity or price is kept as unknown.
            </p>
            <div className="mb-2 flex items-center justify-end gap-2 text-xs">
              <span style={{ color: 'var(--pr-text-secondary)' }}>Price column represents:</span>
              <select
                value={pasteBasis}
                onChange={(e) => setPasteBasis(e.target.value as InventoryPriceBasis)}
                className="rounded border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <option value="unit">Price per piece</option>
                <option value="total">Batch total</option>
              </select>
            </div>
            <textarea
              rows={6}
              value={pasteText}
              onChange={(e) => handleParsePaste(e.target.value)}
              placeholder={'10 µF\t10\t5\n4.7 µF\t20\t3\n100 µF\t5\t4'}
              className="w-full rounded-md border p-2.5 font-mono text-xs outline-none"
              style={{
                backgroundColor: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />

            {pasteRows.length > 0 && (
              <div
                className="mt-3 max-h-48 overflow-y-auto rounded border text-xs"
                style={{ borderColor: 'var(--pr-border)' }}
              >
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}>
                      <th className="px-2.5 py-1.5">Type / Model</th>
                      <th className="px-2.5 py-1.5">Pieces</th>
                      <th className="px-2.5 py-1.5">Price</th>
                      <th className="px-2.5 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pasteRows.map((r, i) => (
                      <tr key={i} className="border-t" style={{ borderColor: 'var(--pr-border)' }}>
                        <td className="px-2.5 py-1">{r.model || '—'}</td>
                        <td className="px-2.5 py-1 tabular-nums">{r.quantity === null ? 'Unknown' : r.quantity}</td>
                        <td className="px-2.5 py-1 tabular-nums">
                          {r.priceAmount === null ? 'Unknown' : formatMinorUnitsDecimal(parseDecimalToMinorUnits(r.priceAmount))}
                        </td>
                        <td className="px-2.5 py-1" style={{ color: r.error ? 'var(--pr-error)' : 'var(--pr-success)' }}>
                          {r.error ? r.error : 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="rounded-md border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pasteCommitting || pasteRows.filter((r) => !r.error).length === 0}
                onClick={handleCommitPaste}
                className="rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {pasteCommitting
                  ? 'Adding...'
                  : `Add ${pasteRows.filter((r) => !r.error).length} Row(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
