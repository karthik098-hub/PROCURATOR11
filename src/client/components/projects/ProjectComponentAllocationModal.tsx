import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Layers, MapPin, PackagePlus, Search, Trash2, X } from 'lucide-react';
import { formatCurrency } from '../../../shared/domainLogic';
import type { InventoryItem, InventorySearchResult, ProjectRecord } from '../../../shared/types';
import { api } from '../../api';

interface BatchEntry {
  item: InventoryItem;
  lotInputs: Record<string, string>;
  notes: string;
}

interface ProjectComponentAllocationModalProps {
  open: boolean;
  onClose: () => void;
  projects: ProjectRecord[];
  inventory: InventoryItem[];
  lockedProjectId?: string;
  initialItemId?: string;
  onAllocated: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function makeOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `alloc-${crypto.randomUUID()}`;
  }
  return `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function roundQty(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

export const ProjectComponentAllocationModal: React.FC<ProjectComponentAllocationModalProps> = ({
  open,
  onClose,
  projects,
  inventory,
  lockedProjectId,
  initialItemId,
  onAllocated,
  toast,
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState(lockedProjectId || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<InventorySearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [batch, setBatch] = useState<BatchEntry[]>([]);
  const [batchNotes, setBatchNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const opIdRef = useRef<string>(makeOperationId());

  const itemById = useMemo(() => new Map(inventory.map((i) => [i.id, i])), [inventory]);

  useEffect(() => {
    if (!open) return;
    opIdRef.current = makeOperationId();
    setSelectedProjectId(lockedProjectId || projects[0]?.id || '');
    setSearchQuery('');
    setSearchResults(null);
    setBatchNotes('');
    if (initialItemId) {
      const it = inventory.find((x) => x.id === initialItemId && x.itemMode !== 'multiple');
      if (it) {
        const defaultLots: Record<string, string> = {};
        const knownLots = (it.stockLots || []).filter((l) => l.quantity !== null && Number(l.quantity) > 0);
        if (knownLots.length === 1) {
          defaultLots[knownLots[0].id] = '1';
        }
        setBatch([{ item: it, lotInputs: defaultLots, notes: '' }]);
        return;
      }
    }
    setBatch([]);
  }, [open, lockedProjectId, initialItemId, projects, inventory]);

  useEffect(() => {
    if (!open) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.get<{
          exactResults: InventorySearchResult[];
          relatedResults: InventorySearchResult[];
        }>(`/api/inventory/search?q=${encodeURIComponent(trimmed)}`);
        setSearchResults([...res.exactResults, ...res.relatedResults]);
      } catch {
        setSearchResults(null);
      } finally {
        setSearching(false);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [open, searchQuery]);

  if (!open) return null;

  const allocatableList = (() => {
    if (searchResults !== null) {
      return searchResults
        .map((r) => itemById.get(r.itemId))
        .filter((it): it is InventoryItem => Boolean(it));
    }
    return inventory.filter((i) => !i.archived).slice(0, 60);
  })();

  const addItemToBatch = (item: InventoryItem) => {
    if (item.itemMode === 'multiple') {
      toast('Select a specific variant inside this group to allocate stock.', 'info');
      return;
    }
    if (batch.some((b) => b.item.id === item.id)) return;
    const knownLots = (item.stockLots || []).filter((l) => l.quantity !== null && Number(l.quantity) > 0);
    const defaultLots: Record<string, string> = {};
    if (knownLots.length === 1) {
      defaultLots[knownLots[0].id] = '1';
    }
    setBatch((prev) => [...prev, { item, lotInputs: defaultLots, notes: '' }]);
  };

  const updateLotQty = (itemId: string, lotId: string, value: string) => {
    setBatch((prev) =>
      prev.map((entry) =>
        entry.item.id === itemId
          ? { ...entry, lotInputs: { ...entry.lotInputs, [lotId]: value } }
          : entry
      )
    );
  };

  const removeFromBatch = (itemId: string) => {
    setBatch((prev) => prev.filter((e) => e.item.id !== itemId));
  };

  const computeEntryTotal = (entry: BatchEntry) => {
    const lots = entry.item.stockLots || [];
    let total = 0;
    const lotAllocations: Array<{ lotId: string; quantity: number; max: number }> = [];
    for (const lot of lots) {
      const raw = entry.lotInputs[lot.id];
      const val = raw !== undefined && raw.trim() !== '' ? Number(raw) : 0;
      if (Number.isFinite(val) && val > 0) {
        total = roundQty(total + val);
        lotAllocations.push({ lotId: lot.id, quantity: roundQty(val), max: Number(lot.quantity ?? 0) });
      }
    }
    return { total, lotAllocations };
  };

  const handleSubmit = async () => {
    if (!selectedProjectId) {
      toast('Choose a destination project.', 'error');
      return;
    }
    if (batch.length === 0) {
      toast('Add at least one component to allocate.', 'error');
      return;
    }

    const payloadItems: Array<{
      itemId: string;
      quantity: number;
      lotAllocations?: Array<{ lotId: string; quantity: number }>;
      notes?: string;
    }> = [];

    for (const entry of batch) {
      const lots = entry.item.stockLots || [];
      if (lots.length === 0) {
        toast(`"${entry.item.name}" has no known storage lot with stock.`, 'error');
        return;
      }
      const { total, lotAllocations } = computeEntryTotal(entry);
      if (total <= 0) {
        toast(`Enter a positive quantity to allocate for "${entry.item.name}".`, 'error');
        return;
      }
      for (const la of lotAllocations) {
        if (la.quantity > la.max + 1e-6) {
          toast(`Requested ${la.quantity} exceeds available stock (${la.max}) for "${entry.item.name}".`, 'error');
          return;
        }
      }
      payloadItems.push({
        itemId: entry.item.id,
        quantity: total,
        lotAllocations: lotAllocations.map((la) => ({ lotId: la.lotId, quantity: la.quantity })),
        notes: entry.notes.trim(),
      });
    }

    setSubmitting(true);
    try {
      await api.post('/api/inventory/allocations', {
        projectId: selectedProjectId,
        items: payloadItems,
        operationId: opIdRef.current,
        notes: batchNotes.trim(),
      });
      toast(`Allocated ${payloadItems.length} component${payloadItems.length === 1 ? '' : 's'} to project`, 'success');
      await onAllocated();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Allocation failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              <PackagePlus size={16} style={{ color: 'var(--pr-accent)' }} />
              Allocate Components from Inventory
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              Moves exact quantities from Available storage into this project. Never creates duplicate Money Manager expenses.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
            style={{ color: 'var(--pr-text-muted)' }}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y overflow-y-auto md:grid-cols-2 md:divide-x md:divide-y-0" style={{ borderColor: 'var(--pr-border)' }}>
          {/* Left: Picker */}
          <div className="flex min-h-0 flex-col gap-3 p-4">
            {!lockedProjectId && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                  Target Project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {projects.length === 0 && <option value="">No active projects</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.status})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div
              className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)' }}
            >
              <Search size={14} style={{ color: 'var(--pr-text-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search components (e.g. 100 nF, ESP32, Resistor)..."
                className="flex-1 bg-transparent text-xs outline-none"
                style={{ color: 'var(--pr-text-primary)' }}
              />
              {searching && (
                <span className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                  ...
                </span>
              )}
            </div>

            <div className="max-h-[380px] flex-1 space-y-1.5 overflow-y-auto pr-1">
              {allocatableList.length === 0 && (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                  No matching components found.
                </div>
              )}
              {allocatableList.map((item) => {
                const isGroup = item.itemMode === 'multiple';
                const alreadyAdded = batch.some((b) => b.item.id === item.id);
                const avail = item.availableQuantity ?? item.quantity ?? 0;
                const inProj = item.inProjectsQuantity ?? 0;
                const total = item.totalTrackedQuantity ?? roundQty(avail + inProj);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isGroup || alreadyAdded}
                    onClick={() => addItemToBatch(item)}
                    className="w-full rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60 hover:bg-[var(--pr-button-hover)]"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          {isGroup && <Layers size={12} style={{ color: 'var(--pr-text-muted)' }} />}
                          <span className="truncate">
                            {item.parentGroupName ? `${item.parentGroupName} — ${item.name}` : item.name}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                          {isGroup
                            ? 'Group header — pick a variant below to allocate'
                            : [item.modelType && item.modelType !== item.name ? item.modelType : '', item.category]
                                .filter(Boolean)
                                .join(' · ') || 'Single item'}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono-tabular text-[10px]">
                        {isGroup ? (
                          <span style={{ color: 'var(--pr-text-muted)' }}>{item.variantCount || 0} variants</span>
                        ) : (
                          <>
                            <div className="font-semibold" style={{ color: avail > 0 ? 'var(--pr-success)' : 'var(--pr-text-muted)' }}>
                              {avail} {item.unit} avail
                            </div>
                            <div style={{ color: 'var(--pr-text-muted)' }}>
                              {inProj > 0 ? `${inProj} in proj · ` : ''}{total} total
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Batch lot allocation editor */}
          <div className="flex min-h-0 flex-col gap-3 p-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold" style={{ color: 'var(--pr-heading)' }}>
                Selected Components ({batch.length})
              </div>
              {batch.length > 0 && (
                <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Specify exact qty per storage lot
                </span>
              )}
            </div>

            <div className="max-h-[340px] flex-1 space-y-3 overflow-y-auto pr-1">
              {batch.length === 0 && (
                <div
                  className="rounded-lg border border-dashed px-4 py-10 text-center text-xs"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}
                >
                  Select one or more components from the left to choose storage locations and quantities.
                </div>
              )}

              {batch.map((entry) => {
                const item = entry.item;
                const lots = item.stockLots || [];
                const availNow = item.availableQuantity ?? item.quantity ?? 0;
                const inProjNow = item.inProjectsQuantity ?? 0;
                const totalNow = item.totalTrackedQuantity ?? roundQty(availNow + inProjNow);
                const { total: allocQty } = computeEntryTotal(entry);
                const availAfter = Math.max(0, roundQty(availNow - allocQty));
                const inProjAfter = roundQty(inProjNow + allocQty);
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-lg border p-3"
                    style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          {item.parentGroupName ? `${item.parentGroupName} — ${item.name}` : item.name}
                        </div>
                        <div className="mt-0.5 text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                          Total: {totalNow} {item.unit} · Avail: {availNow} → <strong style={{ color: 'var(--pr-heading)' }}>{availAfter}</strong> · In Projects: {inProjNow} → <strong style={{ color: 'var(--pr-accent)' }}>{inProjAfter}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFromBatch(item.id)}
                        className="rounded p-1 hover:bg-[var(--pr-button-hover)]"
                        style={{ color: 'var(--pr-error)' }}
                        aria-label="Remove from batch"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {lots.length === 0 ? (
                        <div className="text-[11px]" style={{ color: 'var(--pr-error)' }}>
                          No stock lots recorded for this item.
                        </div>
                      ) : (
                        lots.map((lot) => {
                          const maxQty = lot.quantity ?? 0;
                          const locLabel =
                            lot.toolboxPathText || lot.legacyLocationText || 'Unassigned Storage';
                          return (
                            <div
                              key={lot.id}
                              className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-[11px]"
                              style={{ borderColor: 'var(--pr-divider)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1 truncate font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                                  <MapPin size={11} className="shrink-0" style={{ color: 'var(--pr-accent)' }} />
                                  <span className="truncate">
                                    {locLabel}
                                    {lot.binLabel ? ` / ${lot.binLabel}` : ''}
                                  </span>
                                </div>
                                <div className="text-[10px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
                                  {lot.quantity === null
                                    ? 'Qty unknown'
                                    : `${maxQty} ${item.unit} available`}
                                  {lot.unitCostPaise ? ` · ${formatCurrency(lot.unitCostPaise, lot.currency)}/pc` : ''}
                                </div>
                              </div>
                              <input
                                type="number"
                                min={0}
                                max={lot.quantity === null ? undefined : maxQty}
                                step="any"
                                disabled={lot.quantity === null || maxQty <= 0}
                                value={entry.lotInputs[lot.id] || ''}
                                onChange={(e) => updateLotQty(item.id, lot.id, e.target.value)}
                                placeholder="0"
                                className="w-20 rounded border px-2 py-1 text-right font-mono-tabular text-xs outline-none disabled:opacity-50"
                                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                              />
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--pr-text-secondary)' }}>
                Allocation Note (optional)
              </label>
              <input
                type="text"
                value={batchNotes}
                onChange={(e) => setBatchNotes(e.target.value)}
                placeholder="e.g. Rev A bench build, bypass caps"
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
              />
            </div>
          </div>
        </div>

        <div
          className="flex items-center justify-between border-t px-5 py-3"
          style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
            Allocating updates Tools &amp; Components counts atomically.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-3 py-1.5 text-xs"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || batch.length === 0}
              onClick={() => void handleSubmit()}
              className="rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              {submitting ? 'Allocating...' : 'Confirm Allocation'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
