import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, History, RotateCcw, Upload, X } from 'lucide-react';
import type { PortableInventoryPayload } from '../../../shared/inventoryEngine';
import type { InventoryImportBatchRecord, InventoryToolbox } from '../../../shared/types';
import { api } from '../../api';

interface PreviewRow {
  rowKey: string;
  mode: 'single' | 'multiple' | 'variant';
  name: string;
  parentGroupName?: string;
  model: string;
  categoryPath: string[] | null;
  categoryExists: boolean;
  toolboxPaths: Array<{ path: string[] | null; exists: boolean; quantity: number | null; priceDisplay: string }>;
  existingItemId: string | null;
  existingQuantity: number | null;
  suggestedAction: 'create' | 'add_qty' | 'set_qty' | 'skip';
  ambiguous: boolean;
}

interface PreviewResponse {
  parsed: {
    ok: boolean;
    sourceKind: 'procurator-inventory-json' | 'procurator-inventory-fenced' | 'csv' | 'invalid';
    payload: PortableInventoryPayload | null;
    fingerprint: string;
    stats: {
      items: number;
      singleItems: number;
      multipleGroups: number;
      variants: number;
      stockEntries: number;
      unknownQtyCount: number;
      unknownPriceCount: number;
    };
    errors: Array<{ fieldPath: string; message: string }>;
    warnings: string[];
  };
  duplicateBatch: InventoryImportBatchRecord | null;
  previewRows: PreviewRow[];
  newToolboxes: string[];
  newCategories: string[];
}

interface InventoryImportModalProps {
  open: boolean;
  toolboxes: InventoryToolbox[];
  onClose: () => void;
  onImported: () => Promise<void>;
  toast: (msg: string, tone?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const InventoryImportModal: React.FC<InventoryImportModalProps> = ({
  open,
  toolboxes,
  onClose,
  onImported,
  toast,
}) => {
  const [tab, setTab] = useState<'import' | 'history'>('import');
  const [rawText, setRawText] = useState('');
  const [filename, setFilename] = useState('');
  const [format, setFormat] = useState<'auto' | 'json' | 'csv'>('auto');
  const [defaultToolboxId, setDefaultToolboxId] = useState('');
  const [quantityMode, setQuantityMode] = useState<'add_qty' | 'set_qty' | 'create_new' | 'skip_existing'>('add_qty');
  const [allowDuplicateBatch, setAllowDuplicateBatch] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [lastBatch, setLastBatch] = useState<InventoryImportBatchRecord | null>(null);
  const [batches, setBatches] = useState<InventoryImportBatchRecord[]>([]);

  const loadBatches = async () => {
    try {
      const list = await api.get<InventoryImportBatchRecord[]>('/api/inventory/import/batches');
      setBatches(list || []);
    } catch {
      setBatches([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab('import');
    setPreview(null);
    setLastBatch(null);
    setAllowDuplicateBatch(false);
    void loadBatches();
  }, [open]);

  if (!open) return null;

  const handleFilePick = async (file: File | null) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast('Import file exceeds 15 MB limit.', 'error');
      return;
    }
    const text = await file.text();
    setFilename(file.name);
    setRawText(text);
    setFormat(file.name.toLowerCase().endsWith('.csv') ? 'csv' : file.name.toLowerCase().endsWith('.json') ? 'json' : 'auto');
    setPreview(null);
    setLastBatch(null);
  };

  const handlePreview = async () => {
    if (!rawText.trim()) {
      toast('Paste JSON/CSV or choose a file first.', 'warning');
      return;
    }
    setPreviewing(true);
    setLastBatch(null);
    try {
      const res = await api.post<PreviewResponse>('/api/inventory/import/preview', {
        rawText,
        format,
        defaultToolboxId: defaultToolboxId || null,
      });
      setPreview(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Preview failed.', 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const handleCommit = async () => {
    if (!preview?.parsed.ok || !preview.parsed.payload) return;
    if (preview.duplicateBatch && !allowDuplicateBatch) {
      toast('Check "Import again anyway" to re-import a duplicate batch.', 'warning');
      return;
    }
    setCommitting(true);
    try {
      const batch = await api.post<InventoryImportBatchRecord>('/api/inventory/import/commit', {
        payload: preview.parsed.payload,
        filename: filename || 'pasted-import',
        quantityMode,
        defaultToolboxId: defaultToolboxId || null,
        createNotes: true,
        allowDuplicateBatch,
      });
      setLastBatch(batch);
      await loadBatches();
      await onImported();
      toast('Inventory import completed.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed.', 'error');
    } finally {
      setCommitting(false);
    }
  };

  const handleRollback = async (batchId: string) => {
    try {
      const res = await api.post<{ removedItems: number; removedLots: number }>(
        `/api/inventory/import/batches/${encodeURIComponent(batchId)}/rollback`,
        {}
      );
      await loadBatches();
      await onImported();
      toast(`Rolled back import (${res.removedItems} items, ${res.removedLots} lots removed).`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Rollback failed.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Import Inventory"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg border shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4" style={{ color: 'var(--pr-accent)' }} />
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Import Inventory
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
            onClick={() => setTab('import')}
            className="border-b-2 px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: tab === 'import' ? 'var(--pr-accent)' : 'transparent',
              color: tab === 'import' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
            }}
          >
            Import JSON / CSV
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
            <History className="h-3.5 w-3.5" /> History &amp; Rollback ({batches.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {tab === 'history' ? (
            <div className="space-y-2">
              {batches.length === 0 ? (
                <p className="py-8 text-center" style={{ color: 'var(--pr-text-muted)' }}>
                  No import batches recorded yet.
                </p>
              ) : (
                batches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                    style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                  >
                    <div>
                      <div className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                        {b.filename || 'Import Batch'}{' '}
                        <span style={{ color: 'var(--pr-text-muted)' }}>
                          ({b.format.toUpperCase()} · {new Date(b.createdAt).toLocaleString()})
                        </span>
                      </div>
                      <div className="mt-1 tabular-nums" style={{ color: 'var(--pr-text-secondary)' }}>
                        Toolboxes: {b.summary.toolboxesCreated} · Categories: {b.summary.categoriesCreated} · Groups: {b.summary.groupsCreated} · Items: {b.summary.itemsCreated} · Variants: {b.summary.variantsCreated} · Stock added: {b.summary.stockAdded}
                      </div>
                    </div>
                    {b.rolledBackAt ? (
                      <span style={{ color: 'var(--pr-text-muted)' }}>Rolled back</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRollback(b.id)}
                        className="inline-flex items-center gap-1 rounded border px-2.5 py-1 font-medium hover:bg-[var(--pr-button-hover)]"
                        style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-error)' }}
                      >
                        <RotateCcw className="h-3 w-3" /> Rollback
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 font-medium hover:bg-[var(--pr-button-hover)]"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Choose .json or .csv file
                  <input
                    type="file"
                    accept=".json,.csv,application/json,text/csv"
                    className="hidden"
                    onChange={(e) => void handleFilePick(e.target.files?.[0] || null)}
                  />
                </label>
                {filename && (
                  <span style={{ color: 'var(--pr-text-muted)' }}>Loaded: {filename}</span>
                )}
              </div>

              <textarea
                rows={7}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setPreview(null);
                  setLastBatch(null);
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0] || null;
                  if (file) void handleFilePick(file);
                }}
                placeholder='Paste JSON (raw or inside a single ```json code fence) or CSV here...'
                className="w-full rounded-md border p-3 font-mono text-[11px] outline-none"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: 'var(--pr-border)',
                  color: 'var(--pr-text-primary)',
                }}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Format
                  </label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'auto' | 'json' | 'csv')}
                    className="w-full rounded border px-2 py-1.5 outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="json">JSON (procurator-inventory)</option>
                    <option value="csv">CSV</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Default Toolbox (if blank)
                  </label>
                  <select
                    value={defaultToolboxId}
                    onChange={(e) => setDefaultToolboxId(e.target.value)}
                    className="w-full rounded border px-2 py-1.5 outline-none"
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
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    When item already exists
                  </label>
                  <select
                    value={quantityMode}
                    onChange={(e) =>
                      setQuantityMode(e.target.value as 'add_qty' | 'set_qty' | 'create_new' | 'skip_existing')
                    }
                    className="w-full rounded border px-2 py-1.5 outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <option value="add_qty">Add quantity</option>
                    <option value="set_qty">Replace quantity</option>
                    <option value="create_new">Create separate item</option>
                    <option value="skip_existing">Skip existing</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={previewing || !rawText.trim()}
                  onClick={handlePreview}
                  className="rounded-md border px-3.5 py-1.5 font-medium hover:bg-[var(--pr-button-hover)] disabled:opacity-50"
                  style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-accent)' }}
                >
                  {previewing ? 'Validating...' : 'Validate & Preview'}
                </button>
              </div>

              {preview && (
                <div
                  className="space-y-3 rounded-md border p-3.5"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  {!preview.parsed.ok ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-error)' }}>
                        <AlertTriangle className="h-4 w-4" /> Validation failed ({preview.parsed.errors.length} error(s))
                      </div>
                      <ul className="max-h-36 list-disc overflow-y-auto pl-5 space-y-0.5" style={{ color: 'var(--pr-error)' }}>
                        {preview.parsed.errors.slice(0, 30).map((err, i) => (
                          <li key={i}>
                            <span className="font-mono">{err.fieldPath}</span>: {err.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-success)' }}>
                          <CheckCircle2 className="h-4 w-4" /> Ready: {preview.parsed.stats.items} item(s) · {preview.parsed.stats.variants} variant(s) · {preview.parsed.stats.stockEntries} stock row(s)
                        </div>
                        {preview.parsed.sourceKind === 'procurator-inventory-fenced' && (
                          <span style={{ color: 'var(--pr-text-muted)' }}>Code fence stripped automatically</span>
                        )}
                      </div>

                      {(preview.newToolboxes.length > 0 || preview.newCategories.length > 0) && (
                        <div className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {preview.newToolboxes.length > 0 && (
                            <div>New toolboxes: {preview.newToolboxes.join(', ')}</div>
                          )}
                          {preview.newCategories.length > 0 && (
                            <div>New categories: {preview.newCategories.join(', ')}</div>
                          )}
                        </div>
                      )}

                      {preview.duplicateBatch && (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2"
                          style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-bg)' }}
                        >
                          <span style={{ color: 'var(--pr-text-primary)' }}>
                            Exact same payload was already imported on {new Date(preview.duplicateBatch.createdAt).toLocaleString()}.
                          </span>
                          <label className="flex items-center gap-1.5 cursor-pointer font-medium">
                            <input
                              type="checkbox"
                              checked={allowDuplicateBatch}
                              onChange={(e) => setAllowDuplicateBatch(e.target.checked)}
                            />
                            Import again anyway
                          </label>
                        </div>
                      )}

                      <div className="max-h-52 overflow-y-auto rounded border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}>
                        <table className="w-full border-collapse text-left text-[11px]">
                          <thead>
                            <tr className="border-b" style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                              <th className="px-2.5 py-1.5">Item</th>
                              <th className="px-2.5 py-1.5">Mode</th>
                              <th className="px-2.5 py-1.5">Toolbox</th>
                              <th className="px-2.5 py-1.5">Pieces</th>
                              <th className="px-2.5 py-1.5">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.previewRows.slice(0, 150).map((row) => {
                              const firstTb = row.toolboxPaths[0];
                              const tbText = firstTb?.path?.length ? firstTb.path.join(' / ') : 'Unassigned';
                              const totalQty = row.toolboxPaths.reduce((acc, p) => acc + (p.quantity ?? 0), 0);
                              return (
                                <tr key={row.rowKey} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                                  <td className="px-2.5 py-1 font-medium" style={{ color: 'var(--pr-text-primary)' }}>
                                    {row.parentGroupName ? `${row.parentGroupName} — ${row.name}` : row.name}
                                  </td>
                                  <td className="px-2.5 py-1 capitalize">{row.mode}</td>
                                  <td className="px-2.5 py-1">{tbText}</td>
                                  <td className="px-2.5 py-1 tabular-nums">{totalQty}</td>
                                  <td className="px-2.5 py-1 capitalize" style={{ color: row.suggestedAction === 'create' ? 'var(--pr-success)' : 'var(--pr-text-secondary)' }}>
                                    {row.suggestedAction.replace('_', ' ')}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {lastBatch ? (
                        <div
                          className="rounded border px-3 py-2 text-xs"
                          style={{ borderColor: 'var(--pr-success)', backgroundColor: 'var(--pr-panel-bg)', color: 'var(--pr-text-primary)' }}
                        >
                          Imported! Toolboxes: {lastBatch.summary.toolboxesCreated}, Categories: {lastBatch.summary.categoriesCreated}, Groups: {lastBatch.summary.groupsCreated}, Items: {lastBatch.summary.itemsCreated}, Variants: {lastBatch.summary.variantsCreated}, Notes: {lastBatch.summary.notesCreated}.
                        </div>
                      ) : (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={committing || (Boolean(preview.duplicateBatch) && !allowDuplicateBatch)}
                            onClick={handleCommit}
                            className="rounded-md px-4 py-1.5 font-medium disabled:opacity-50"
                            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                          >
                            {committing ? 'Importing...' : `Confirm & Import`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
