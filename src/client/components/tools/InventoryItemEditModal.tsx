import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Save, X } from 'lucide-react';
import { formatMinorUnitsDecimal, parseDecimalToMinorUnits } from '../../../shared/inventoryEngine';
import type {
  CategoryRecord,
  InventoryItem,
  InventoryPriceBasis,
  InventoryToolbox,
} from '../../../shared/types';
import { api } from '../../api';

interface InventoryItemEditModalProps {
  open: boolean;
  item: InventoryItem | null;
  toolboxes: InventoryToolbox[];
  categories: CategoryRecord[];
  onClose: () => void;
  onSaved: (updated: InventoryItem) => void;
  onCategoryCreated: (cat: CategoryRecord) => void;
  onError: (msg: string) => void;
}

export const InventoryItemEditModal: React.FC<InventoryItemEditModalProps> = ({
  open,
  item,
  toolboxes,
  categories,
  onClose,
  onSaved,
  onCategoryCreated,
  onError,
}) => {
  const [name, setName] = useState('');
  const [modelType, setModelType] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryName, setSubcategoryName] = useState('');
  const [toolboxId, setToolboxId] = useState('');
  const [binLabel, setBinLabel] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [quantityStr, setQuantityStr] = useState('');
  const [quantityUnknown, setQuantityUnknown] = useState(false);
  const [unit, setUnit] = useState('pcs');
  const [priceStr, setPriceStr] = useState('');
  const [priceUnknown, setPriceUnknown] = useState(false);
  const [priceBasis, setPriceBasis] = useState<InventoryPriceBasis>('unit');
  const [currency, setCurrency] = useState('INR');
  const [description, setDescription] = useState('');
  const [purpose, setPurpose] = useState('');
  const [condition, setCondition] = useState('');
  const [supplier, setSupplier] = useState('');
  const [lowStockStr, setLowStockStr] = useState('');
  const [tagsStr, setTagsStr] = useState('');
  const [version, setVersion] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [licenseInfo, setLicenseInfo] = useState('');
  const [installed, setInstalled] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [archived, setArchived] = useState(false);
  const [applyToVariants, setApplyToVariants] = useState(false);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [saving, setSaving] = useState(false);

  const isGroup = item?.itemMode === 'multiple';

  const selectableCategories = useMemo(
    () => categories.filter((c) => !c.isSystemLocked && c.internalKey !== 'uncategorized' && !c.archived),
    [categories]
  );

  useEffect(() => {
    if (!open || !item) return;
    setName(item.name || '');
    setModelType(item.modelType || '');
    const matchedCat =
      (item.categoryId && categories.find((c) => c.id === item.categoryId)) ||
      (item.category && categories.find((c) => c.name === item.category && !c.isSystemLocked)) ||
      null;
    setCategoryId(matchedCat ? matchedCat.id : '');
    setSubcategoryName(item.subcategoryName || '');
    setToolboxId(item.toolboxId || '');
    setBinLabel(item.binLabel || '');
    setStorageLocation(item.storageLocation || '');
    setQuantityUnknown(Boolean(item.quantityUnknown));
    setQuantityStr(item.quantityUnknown ? '' : String(item.quantity ?? 0));
    setUnit(item.unit || 'pcs');
    setPriceUnknown(Boolean(item.priceUnknown));
    const basis: InventoryPriceBasis = item.priceBasis === 'total' ? 'total' : 'unit';
    setPriceBasis(basis);
    if (item.priceUnknown) {
      setPriceStr('');
    } else if (basis === 'total' && item.batchTotalPaise != null) {
      setPriceStr(formatMinorUnitsDecimal(item.batchTotalPaise));
    } else {
      setPriceStr(formatMinorUnitsDecimal(item.unitPricePaise));
    }
    setCurrency(item.currency || 'INR');
    setDescription(item.description || '');
    setPurpose(item.purpose || '');
    setCondition(item.condition || '');
    setSupplier(item.supplier || '');
    setLowStockStr(item.lowStockThreshold != null ? String(item.lowStockThreshold) : '');
    setTagsStr(Array.isArray(item.tags) ? item.tags.join(', ') : '');
    setVersion(item.version || '');
    setWebsiteUrl(item.websiteUrl || '');
    setLicenseInfo(item.licenseInfo || '');
    setInstalled(Boolean(item.installed));
    setFavorite(Boolean(item.favorite));
    setArchived(Boolean(item.archived));
    setApplyToVariants(false);
    setNewCatOpen(false);
    setNewCatName('');
  }, [open, item, categories]);

  if (!open || !item) return null;

  const isLegacyUnmatchedCategory =
    !categoryId && Boolean(item.category && item.category.toLowerCase() !== 'uncategorized');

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
      onError('Name is required.');
      return;
    }
    const parsedPriceMinor = priceUnknown || !priceStr.trim() ? null : parseDecimalToMinorUnits(priceStr.trim());
    if (!priceUnknown && priceStr.trim() && parsedPriceMinor === null) {
      onError('Enter a valid non-negative price.');
      return;
    }
    const qtyNum = quantityUnknown || !quantityStr.trim() ? null : Number(quantityStr.trim());
    if (!quantityUnknown && quantityStr.trim() && (!Number.isFinite(qtyNum) || (qtyNum ?? 0) < 0)) {
      onError('Quantity must be a non-negative number.');
      return;
    }
    const lowStockNum = lowStockStr.trim() ? Number(lowStockStr.trim()) : null;
    if (lowStockStr.trim() && (!Number.isFinite(lowStockNum) || (lowStockNum ?? 0) < 0)) {
      onError('Low-stock threshold must be a non-negative number.');
      return;
    }

    const selectedCat = categories.find((c) => c.id === categoryId) || null;
    const categoryPayload = selectedCat
      ? { categoryId: selectedCat.id, category: selectedCat.name }
      : isLegacyUnmatchedCategory && !categoryId
        ? { categoryId: null, category: '' }
        : { categoryId: null, category: '' };

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        modelType: modelType.trim(),
        ...categoryPayload,
        subcategoryName: subcategoryName.trim(),
        toolboxId: toolboxId || null,
        binLabel: binLabel.trim(),
        storageLocation: storageLocation.trim() || binLabel.trim(),
        description: description.trim(),
        purpose: purpose.trim(),
        condition: condition.trim(),
        supplier: supplier.trim(),
        lowStockThreshold: lowStockNum,
        tags: tagsStr
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        version: version.trim(),
        websiteUrl: websiteUrl.trim(),
        licenseInfo: licenseInfo.trim(),
        installed,
        favorite,
        archived,
        currency: (currency || 'INR').trim().toUpperCase(),
      };

      if (!isGroup) {
        payload.quantityUnknown = quantityUnknown || qtyNum === null;
        payload.quantity = quantityUnknown || qtyNum === null ? 0 : qtyNum;
        payload.unit = unit.trim() || 'pcs';
        payload.priceBasis = priceBasis;
        payload.priceUnknown = priceUnknown || parsedPriceMinor === null;
        if (priceUnknown || parsedPriceMinor === null) {
          payload.unitPricePaise = 0;
          payload.batchTotalPaise = null;
        } else if (priceBasis === 'total') {
          payload.batchTotalPaise = parsedPriceMinor;
        } else {
          payload.unitPricePaise = parsedPriceMinor;
          payload.batchTotalPaise = null;
        }
      } else {
        payload.applyToVariants = applyToVariants;
      }

      const updated = await api.put<InventoryItem>(`/api/inventory/${encodeURIComponent(item.id)}`, payload);
      onSaved(updated);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update item.');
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
      aria-label="Edit Component"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg border shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Edit {isGroup ? 'Component Group' : item.itemMode === 'variant' ? 'Variant' : 'Component'}
            </h2>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              All fields are editable — IDs, linked Notes, attachments, and purchase history are preserved.
            </p>
          </div>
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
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
                Type / Model (free text)
              </label>
              <input
                type="text"
                value={modelType}
                onChange={(e) => setModelType(e.target.value)}
                placeholder="e.g., 10 µF / 50V, TO-220, M3×10"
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
                className="w-full rounded-md border px-2.5 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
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
              {isLegacyUnmatchedCategory && (
                <p className="mt-1 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Current value &ldquo;{item.category}&rdquo; will be cleared to Uncategorized unless you pick or add a category.
                </p>
              )}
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

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Subcategory (free text)
              </label>
              <input
                type="text"
                value={subcategoryName}
                onChange={(e) => setSubcategoryName(e.target.value)}
                placeholder="Optional subcategory"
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
                className="w-full rounded-md border px-2.5 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              >
                <option value="">Unassigned Storage</option>
                {toolboxes
                  .filter((t) => !t.archived || t.id === toolboxId)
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
                placeholder="e.g., Bin A3, Slot 4"
                className="w-full rounded-md border px-3 py-2 text-sm outline-none focus:border-[var(--pr-accent)]"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
          </div>

          {!isGroup && (
            <div
              className="grid grid-cols-1 gap-3 rounded-md border p-3 sm:grid-cols-3"
              style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
            >
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Quantity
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
                <input
                  type="number"
                  min={0}
                  step="any"
                  disabled={quantityUnknown}
                  value={quantityUnknown ? '' : quantityStr}
                  onChange={(e) => setQuantityStr(e.target.value)}
                  placeholder={quantityUnknown ? 'Unknown' : '0'}
                  className="w-full rounded border px-2.5 py-1.5 text-sm tabular-nums outline-none disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Unit
                </label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="pcs"
                  className="w-full rounded border px-2.5 py-1.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    {priceBasis === 'total' ? 'Batch Total' : 'Price / Piece'}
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
                <div className="flex gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={priceUnknown}
                    value={priceUnknown ? '' : priceStr}
                    onChange={(e) => setPriceStr(e.target.value)}
                    placeholder={priceUnknown ? 'Unknown' : '0.00'}
                    className="min-w-0 flex-1 rounded border px-2 py-1.5 text-sm tabular-nums outline-none disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                  <select
                    value={priceBasis}
                    onChange={(e) => setPriceBasis(e.target.value as InventoryPriceBasis)}
                    className="rounded border px-1.5 py-1.5 text-[11px] outline-none"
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
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Supplier
              </label>
              <input
                type="text"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Condition
              </label>
              <input
                type="text"
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                placeholder="New, Used, Salvaged..."
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Low-Stock Alert Threshold
              </label>
              <input
                type="number"
                min={0}
                value={lowStockStr}
                onChange={(e) => setLowStockStr(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-md border px-3 py-1.5 text-sm tabular-nums outline-none"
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
                Tags (comma-separated)
              </label>
              <input
                type="text"
                value={tagsStr}
                onChange={(e) => setTagsStr(e.target.value)}
                placeholder="e.g., SMD, electrolytic, high-voltage"
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Currency
              </label>
              <input
                type="text"
                maxLength={5}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="w-full rounded-md border px-3 py-1.5 text-sm uppercase outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
              Description / Notes Summary
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Version (Software)
              </label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                Website URL
              </label>
              <input
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                License Info
              </label>
              <input
                type="text"
                value={licenseInfo}
                onChange={(e) => setLicenseInfo(e.target.value)}
                className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={installed} onChange={(e) => setInstalled(e.target.checked)} />
              Installed (software)
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
              Favorite
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
              Archived
            </label>
            {isGroup && (
              <label className="flex items-center gap-1.5 cursor-pointer font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                <input
                  type="checkbox"
                  checked={applyToVariants}
                  onChange={(e) => setApplyToVariants(e.target.checked)}
                />
                Apply category / toolbox / supplier changes to all variants
              </label>
            )}
          </div>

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
              className="inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
