import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, History, X } from 'lucide-react';
import { todayLocalDate } from '../../../shared/domainLogic';
import type {
  InventoryItem,
  InventoryMovement,
  InventoryToolbox,
  ProjectRecord,
} from '../../../shared/types';
import { api } from '../../api';

type StockAction = 'receive' | 'consume' | 'move' | 'return' | 'adjust';

interface InventoryStockModalProps {
  open: boolean;
  item: InventoryItem | null;
  toolboxes: InventoryToolbox[];
  projects: ProjectRecord[];
  defaultAction?: StockAction;
  onClose: () => void;
  onUpdated: (item: InventoryItem) => void;
  onError: (msg: string) => void;
}

export const InventoryStockModal: React.FC<InventoryStockModalProps> = ({
  open,
  item,
  toolboxes,
  projects,
  defaultAction = 'receive',
  onClose,
  onUpdated,
  onError,
}) => {
  const [tab, setTab] = useState<'action' | 'history'>('action');
  const [action, setAction] = useState<StockAction>(defaultAction);
  const [quantity, setQuantity] = useState('1');
  const [lotId, setLotId] = useState('');
  const [toToolboxId, setToToolboxId] = useState('');
  const [toBinLabel, setToBinLabel] = useState('');
  const [date, setDate] = useState(todayLocalDate());
  const [purpose, setPurpose] = useState('');
  const [projectId, setProjectId] = useState('');
  const [notes, setNotes] = useState('');
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !item) return;
    setTab('action');
    setAction(defaultAction);
    setQuantity('1');
    setLotId(item.stockLots?.[0]?.id || '');
    setToToolboxId(item.toolboxId || '');
    setToBinLabel(item.binLabel || '');
    setDate(todayLocalDate());
    setPurpose('');
    setProjectId('');
    setNotes('');
    api
      .get<InventoryMovement[]>(`/api/inventory/movements?itemId=${encodeURIComponent(item.id)}&limit=40`)
      .then((list) => setMovements(list || []))
      .catch(() => setMovements([]));
  }, [open, item, defaultAction]);

  if (!open || !item) return null;

  const qtyNum = Number(quantity);
  const curQty = item.quantityUnknown ? 0 : item.quantity || 0;
  const previewAfter =
    !Number.isFinite(qtyNum) || qtyNum < 0
      ? null
      : action === 'receive' || action === 'return'
        ? curQty + qtyNum
        : action === 'consume'
          ? curQty - qtyNum
          : action === 'adjust'
            ? qtyNum
            : curQty;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(qtyNum) || qtyNum < 0 || (action !== 'adjust' && qtyNum === 0)) {
      onError('Enter a valid quantity.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<{ item: InventoryItem; movement: InventoryMovement }>(
        `/api/inventory/${encodeURIComponent(item.id)}/movements`,
        {
          action,
          quantity: qtyNum,
          lotId: lotId || null,
          toToolboxId: toToolboxId || null,
          toBinLabel: toBinLabel.trim(),
          date,
          purpose: purpose.trim(),
          projectId: projectId || null,
          notes: notes.trim(),
        }
      );
      onUpdated(res.item);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Stock movement failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Stock Movement"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-lg border shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ArrowRightLeft className="h-4 w-4 shrink-0" style={{ color: 'var(--pr-accent)' }} />
            <h2 className="truncate text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Stock — {item.name}
            </h2>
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

        <div className="flex gap-1 border-b px-5 pt-2" style={{ borderColor: 'var(--pr-border)' }}>
          <button
            type="button"
            onClick={() => setTab('action')}
            className="border-b-2 px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: tab === 'action' ? 'var(--pr-accent)' : 'transparent',
              color: tab === 'action' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
            }}
          >
            Move / Adjust
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className="inline-flex items-center gap-1 border-b-2 px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: tab === 'history' ? 'var(--pr-accent)' : 'transparent',
              color: tab === 'history' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
            }}
          >
            <History className="h-3 w-3" /> History ({movements.length})
          </button>
        </div>

        {tab === 'history' ? (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2 text-xs">
            {movements.length === 0 ? (
              <p className="py-6 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                No stock movements recorded yet.
              </p>
            ) : (
              movements.map((m) => (
                <div
                  key={m.id}
                  className="rounded-md border p-2.5"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium capitalize" style={{ color: 'var(--pr-text-primary)' }}>
                      {m.movementType}
                      {m.purpose ? ` · ${m.purpose}` : ''}
                    </span>
                    <span className="tabular-nums" style={{ color: 'var(--pr-text-muted)' }}>
                      {m.date}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums" style={{ color: 'var(--pr-text-secondary)' }}>
                    {m.beforeQuantity !== null && m.afterQuantity !== null && (
                      <span>
                        {m.beforeQuantity} → {m.afterQuantity} {item.unit}
                      </span>
                    )}
                    {m.fromPathSnapshot && m.toPathSnapshot && m.fromPathSnapshot !== m.toPathSnapshot && (
                      <span>
                        {m.fromPathSnapshot} → {m.toPathSnapshot}
                      </span>
                    )}
                    {m.notes && <span>{m.notes}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {(['receive', 'consume', 'move', 'return', 'adjust'] as StockAction[]).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAction(a)}
                  className="rounded-md border px-2.5 py-1 text-xs font-medium capitalize"
                  style={{
                    borderColor: action === a ? 'var(--pr-accent)' : 'var(--pr-border)',
                    backgroundColor: action === a ? 'var(--pr-accent-subtle-bg)' : 'var(--pr-panel-bg)',
                    color: action === a ? 'var(--pr-heading)' : 'var(--pr-text-secondary)',
                  }}
                >
                  {a === 'consume' ? 'Use / Consume' : a === 'adjust' ? 'Set Count' : a}
                </button>
              ))}
            </div>

            {item.stockLots && item.stockLots.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Stock Lot / Source Location
                </label>
                <select
                  value={lotId}
                  onChange={(e) => setLotId(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  {item.stockLots.map((lot) => (
                    <option key={lot.id} value={lot.id}>
                      {(lot.toolboxPathText || lot.legacyLocationText || 'Unassigned') +
                        (lot.binLabel ? ` / ${lot.binLabel}` : '') +
                        ` — ${lot.quantity === null ? 'Unknown' : lot.quantity} ${item.unit}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  {action === 'adjust' ? 'New Total Count' : 'Quantity'} ({item.unit})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-md border px-3 py-1.5 text-sm tabular-nums outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Date
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-md border px-3 py-1.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>
            </div>

            {previewAfter !== null && (
              <div
                className="rounded-md border px-3 py-2 text-xs tabular-nums"
                style={{
                  borderColor: previewAfter < 0 ? 'var(--pr-error)' : 'var(--pr-border)',
                  backgroundColor: 'var(--pr-panel-alt-bg)',
                  color: previewAfter < 0 ? 'var(--pr-error)' : 'var(--pr-text-secondary)',
                }}
              >
                {action === 'move'
                  ? `Total stays ${curQty} ${item.unit} (transfers ${qtyNum} ${item.unit} to destination below).`
                  : `Total stock: ${item.quantityUnknown ? 'Unknown' : curQty} → ${previewAfter} ${item.unit}`}
              </div>
            )}

            {(action === 'move' || action === 'receive') && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    {action === 'move' ? 'Destination Toolbox' : 'Put Into Toolbox'}
                  </label>
                  <select
                    value={toToolboxId}
                    onChange={(e) => setToToolboxId(e.target.value)}
                    className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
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
                    Bin Label
                  </label>
                  <input
                    type="text"
                    value={toBinLabel}
                    onChange={(e) => setToBinLabel(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Purpose
                </label>
                <input
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Optional reason"
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                  Project (optional)
                </label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--pr-panel-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                >
                  <option value="">None</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional movement note..."
              className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--pr-panel-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />

            <div className="flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--pr-border)' }}>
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
                disabled={submitting || (previewAfter !== null && previewAfter < 0)}
                className="rounded-md px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {submitting ? 'Applying...' : 'Apply Movement'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
