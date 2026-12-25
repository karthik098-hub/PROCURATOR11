import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Layers, Package, Plus, X } from 'lucide-react';
import { parseDecimalToMinorUnits } from '../../../shared/inventoryEngine';
import type {
  CategoryRecord,
  InventoryItem,
  InventoryPriceBasis,
  InventoryToolbox,
} from '../../../shared/types';
import { api } from '../../api';

interface InventoryAddModalProps {
  open: boolean;
  defaultToolboxId?: string | null;
  defaultCategoryId?: string | null;
  toolboxes: InventoryToolbox[];
  categories: CategoryRecord[];
  onClose: () => void;
  onCreated: (item: InventoryItem, openImmediately: boolean) => void;
  onCategoryCreated: (cat: CategoryRecord) => void;
  onError: (msg: string) => void;
}

export const InventoryAddModal: React.FC<InventoryAddModalProps> = ({
  open,
  defaultToolboxId = null,
  defaultCategoryId = null,
  toolboxes,
  categories,
  onClose,
  onCreated,
  onCategoryCreated,
  onError,
}) => {
  const [mode, setMode] = useState<'single' | 'multiple'>('single');
  const [name, setName] = useState('');
  const [modelType, setModelType] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [toolboxId, setToolboxId] = useState('');
  const [binLabel, setBinLabel] = useState('');
  const [quantityStr, setQuantityStr] = useState('');
  const [quantityUnknown, setQuantityUnknown] = useState(false);
  const [unit, setUnit] = useState('pcs');
  const [priceStr, setPriceStr] = useState('');
  const [priceUnknown, setPriceUnknown] = useState(false);
  const [priceBasis, setPriceBasis] = useState<InventoryPriceBasis>('unit');
  const [moreOpen, setMoreOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [supplier, setSupplier] = useState('');
  const [condition, setCondition] = useState('');
  const [lowStockStr, setLowStockStr] = useState('');
  const [tagsStr, setTagsStr] = useState('');
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [saving, setSaving] = useState(false);

  const selectableCategories = useMemo(
    () => categories.filter((c) => !c.isSystemLocked && c.internalKey !== 'uncategorized' && !c.archived),
    [categories]
  );

  useEffect(() => {
    if (!open) return;
    setMode('single');
    setName('');
    setModelType('');
    setCategoryId(defaultCategoryId || '');
    setToolboxId(defaultToolboxId || '');
    setBinLabel('');
    setQuantityStr('');
    setQuantityUnknown(false);
    setUnit('pcs');
    setPriceStr('');
    setPriceUnknown(false);
    setPriceBasis('unit');
    setMoreOpen(false);
    setDescription('');
    setSupplier('');
    setCondition('');
    setLowStockStr('');
    setTagsStr('');
    setNewCatOpen(false);
    setNewCatName('');
  }, [open, defaultToolboxId, defaultCategoryId]);

  if (!open) return null;

  const handleQuickAddCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    try {
      const created = await api.post<CategoryRecord>('/api/categories', {
        scope: 'inventory',
        name: trimmed,
      });
      onCategoryCreated(created);
      setCategoryId(created.id);
      setNewCatName('');
      setNewCatOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to add category.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onError(mode === 'multiple' ? 'Enter a group name.' : 'Component name is required.');
      return;
    }

    const selectedCat = categories.find((c) => c.id === categoryId) || null;
    setSaving(true);
    try {
      if (mode === 'multiple') {
        const created = await api.post<InventoryItem>('/api/inventory', {
          itemMode: 'multiple',
          name: name.trim(),
          categoryId: selectedCat ? selectedCat.id : null,
          category: selectedCat ? selectedCat.name : '',
          toolboxId: toolboxId || null,
          binLabel: binLabel.trim(),
          description: description.trim(),
        });
        onCreated(created, true);
        onClose();
        return;
      }

      const parsedPriceMinor =
        priceUnknown || !priceStr.trim() ? null : parseDecimalToMinorUnits(priceStr.trim());
      if (!priceUnknown && priceStr.trim() && parsedPriceMinor === null) {
        onError('Enter a valid non-negative price.');
        setSaving(false);
        return;
      }
      const qtyNum = quantityUnknown || !quantityStr.trim() ? null : Number(quantityStr.trim());
      if (!quantityUnknown && quantityStr.trim() && (!Number.isFinite(qtyNum) || (qtyNum ?? 0) < 0)) {
        onError('Quantity must be a non-negative number.');
        setSaving(false);
        return;
      }
      const created = await api.post<InventoryItem>('/api/inventory', {
        itemMode: 'single',
        name: name.trim(),
        modelType: modelType.trim(),
        categoryId: selectedCat ? selectedCat.id : null,
        category: selectedCat ? selectedCat.name : '',
        toolboxId: toolboxId || null,
        binLabel: binLabel.trim(),
        storageLocation: binLabel.trim(),
        quantityUnknown: quantityUnknown || qtyNum === null,
        quantity: quantityUnknown || qtyNum === null ? 0 : qtyNum,
        unit: unit.trim() || 'pcs',
        priceBasis,
        priceUnknown: priceUnknown || parsedPriceMinor === null,
        unitPricePaise:
          priceUnknown || parsedPriceMinor === null || priceBasis === 'total' ? 0 : parsedPriceMinor,
        batchTotalPaise:
          !priceUnknown && parsedPriceMinor !== null && priceBasis === 'total' ? parsedPriceMinor : null,
        description: description.trim(),
        supplier: supplier.trim(),
        condition: condition.trim(),
        lowStockThreshold: lowStockStr.trim() ? Number(lowStockStr.trim()) : null,
        tags: tagsStr
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      onCreated(created, false);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create component.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Add Component"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-lg border shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
            Add Component
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
            style={{ color: 'var(--pr-text-muted)' }}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-sm">
          {/* Single vs Multiple chooser */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('single')}
              className="flex items-center gap-2.5 rounded-md border p-3 text-left transition-colors"
              style={{
                borderColor: mode === 'single' ? 'var(--pr-accent)' : 'var(--pr-border)',
                backgroundColor: mode === 'single' ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
              }}
            >
              <Package className="h-4 w-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Single
                </div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  One standalone item
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setMode('multiple')}
              className="flex items-center gap-2.5 rounded-md border p-3 text-left transition-colors"
              style={{
                borderColor: mode === 'multiple' ? 'var(--pr-accent)' : 'var(--pr-border)',
                backgroundColor: mode === 'multiple' ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
              }}
            >
              <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Multiple
                </div>
                <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Family with variants table
                </div>
              </div>
            </button>
          </div>

          {mode === 'multiple' ? (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Component Group Name *
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Capacitor, Resistor, Bolt, Jumper Wire"
                  className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
                <p className="mt-1.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  You&rsquo;ll open the group page right away to add variants with just Type / Model, Pieces, and Price.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium"
                style={{ color: 'var(--pr-text-secondary)' }}
              >
                {moreOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Optional location &amp; category
              </button>

              {moreOpen && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                      Default Toolbox
                    </label>
                    <select
                      value={toolboxId}
                      onChange={(e) => setToolboxId(e.target.value)}
                      className="w-full rounded-md border px-2.5 py-1.5 text-sm outline-none"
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
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                      Category (optional)
                    </label>
                    <select
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="w-full rounded-md border px-2.5 py-1.5 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    >
                      <option value="">Uncategorized</option>
                      {selectableCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Component Name *
                  </label>
                  <input
                    type="text"
                    autoFocus
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., ESP32 DevKit, Soldering Iron"
                    className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Type / Model
                  </label>
                  <input
                    type="text"
                    value={modelType}
                    onChange={(e) => setModelType(e.target.value)}
                    placeholder="Optional (e.g., 10 µF 50V)"
                    className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Toolbox / Storage
                  </label>
                  <select
                    value={toolboxId}
                    onChange={(e) => setToolboxId(e.target.value)}
                    className="w-full rounded-md border px-2.5 py-2 text-sm outline-none"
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
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Bin / Drawer Label
                  </label>
                  <input
                    type="text"
                    value={binLabel}
                    onChange={(e) => setBinLabel(e.target.value)}
                    placeholder="Optional (e.g., Drawer 2)"
                    className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                      Quantity (blank = unknown)
                    </label>
                    <label className="flex items-center gap-1 text-[11px] cursor-pointer" style={{ color: 'var(--pr-text-muted)' }}>
                      <input
                        type="checkbox"
                        checked={quantityUnknown}
                        onChange={(e) => setQuantityUnknown(e.target.checked)}
                      />
                      Unknown
                    </label>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      disabled={quantityUnknown}
                      value={quantityUnknown ? '' : quantityStr}
                      onChange={(e) => setQuantityStr(e.target.value)}
                      placeholder="Unknown"
                      className="min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-sm tabular-nums outline-none disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                    <input
                      type="text"
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      placeholder="pcs"
                      className="w-16 rounded-md border px-2 py-1.5 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                      Price (blank = unknown)
                    </label>
                    <label className="flex items-center gap-1 text-[11px] cursor-pointer" style={{ color: 'var(--pr-text-muted)' }}>
                      <input
                        type="checkbox"
                        checked={priceUnknown}
                        onChange={(e) => setPriceUnknown(e.target.checked)}
                      />
                      Unknown
                    </label>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={priceUnknown}
                      value={priceUnknown ? '' : priceStr}
                      onChange={(e) => setPriceStr(e.target.value)}
                      placeholder="Unknown"
                      className="min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-sm tabular-nums outline-none disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                    <select
                      value={priceBasis}
                      onChange={(e) => setPriceBasis(e.target.value as InventoryPriceBasis)}
                      className="rounded-md border px-1.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-secondary)',
                      }}
                    >
                      <option value="unit">/pc</option>
                      <option value="total">total</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Category (optional)
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewCatOpen((v) => !v)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--pr-link)' }}
                  >
                    <Plus className="h-3 w-3" /> Add Category
                  </button>
                </div>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <option value="">Uncategorized</option>
                  {selectableCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {newCatOpen && (
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      type="text"
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="New category name"
                      className="flex-1 rounded border px-2 py-1 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--pr-panel-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleQuickAddCategory}
                      className="rounded px-2.5 py-1 text-xs font-medium"
                      style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium"
                style={{ color: 'var(--pr-text-secondary)' }}
              >
                {moreOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                More optional details
              </button>

              {moreOpen && (
                <div className="space-y-3 rounded-md border p-3" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={supplier}
                      onChange={(e) => setSupplier(e.target.value)}
                      placeholder="Supplier"
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                    <input
                      type="text"
                      value={condition}
                      onChange={(e) => setCondition(e.target.value)}
                      placeholder="Condition (New, Used...)"
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="number"
                      min={0}
                      value={lowStockStr}
                      onChange={(e) => setLowStockStr(e.target.value)}
                      placeholder="Low-stock alert threshold"
                      className="rounded border px-2.5 py-1.5 text-xs tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                    <input
                      type="text"
                      value={tagsStr}
                      onChange={(e) => setTagsStr(e.target.value)}
                      placeholder="Tags (comma-separated)"
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Description"
                    className="w-full rounded border px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  />
                </div>
              )}
            </div>
          )}

          <div
            className="flex items-center justify-end gap-2 border-t pt-3.5"
            style={{ borderColor: 'var(--pr-border)' }}
          >
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-[var(--pr-button-hover)]"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              {saving ? 'Creating...' : mode === 'multiple' ? 'Create Group & Open' : 'Add Component'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
