import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode, X } from 'lucide-react';
import {
  buildInventoryAiPrompt,
  getInventoryFormatReferenceText,
  getInventorySamplePayload,
} from '../../../shared/inventoryEngine';
import type { CategoryRecord, InventoryToolbox } from '../../../shared/types';

interface InventoryPromptModalProps {
  open: boolean;
  toolboxes: InventoryToolbox[];
  categories: CategoryRecord[];
  onClose: () => void;
  toast: (msg: string, tone?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const InventoryPromptModal: React.FC<InventoryPromptModalProps> = ({
  open,
  toolboxes,
  categories,
  onClose,
  toast,
}) => {
  const [tab, setTab] = useState<'prompt' | 'format'>('prompt');
  const [userDescription, setUserDescription] = useState('');
  const [includeExistingPaths, setIncludeExistingPaths] = useState(false);
  const [currency, setCurrency] = useState('INR');
  const [copied, setCopied] = useState(false);

  const promptText = useMemo(() => {
    const includePaths = includeExistingPaths
      ? {
          toolboxPaths: toolboxes
            .filter((t) => !t.archived)
            .map((t) => (t.pathNames && t.pathNames.length > 0 ? t.pathNames : [t.name])),
          categoryPaths: categories
            .filter((c) => !c.isSystemLocked && c.internalKey !== 'uncategorized' && !c.archived)
            .map((c) => [c.name]),
        }
      : null;
    const desc = [
      userDescription.trim(),
      currency.trim() ? `Default currency: ${currency.trim().toUpperCase()}.` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return buildInventoryAiPrompt({
      userInventoryText: desc || undefined,
      includeExistingPaths: includePaths,
    });
  }, [includeExistingPaths, toolboxes, categories, currency, userDescription]);

  const formatRefText = useMemo(() => getInventoryFormatReferenceText(), []);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(tab === 'prompt' ? promptText : formatRefText);
      setCopied(true);
      toast('Copied to clipboard.', 'success');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Clipboard unavailable — select and copy from the box below.', 'warning');
    }
  };

  const handleDownloadSample = () => {
    const sample = JSON.stringify(getInventorySamplePayload(), null, 2);
    const blob = new Blob([sample], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'procurator-inventory-sample.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Copy AI Prompt and Format Guide"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg border shadow-xl"
        style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-2">
            <FileCode className="h-4 w-4" style={{ color: 'var(--pr-accent)' }} />
            <h2 className="text-base font-semibold" style={{ color: 'var(--pr-heading)' }}>
              Copy AI Prompt &amp; Format Guide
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

        <div className="flex items-center justify-between border-b px-5 pt-2" style={{ borderColor: 'var(--pr-border)' }}>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setTab('prompt')}
              className="border-b-2 px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: tab === 'prompt' ? 'var(--pr-accent)' : 'transparent',
                color: tab === 'prompt' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
              }}
            >
              AI Conversion Prompt
            </button>
            <button
              type="button"
              onClick={() => setTab('format')}
              className="border-b-2 px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: tab === 'format' ? 'var(--pr-accent)' : 'transparent',
                color: tab === 'format' ? 'var(--pr-heading)' : 'var(--pr-text-muted)',
              }}
            >
              Format Guide (schema v1)
            </button>
          </div>
          <button
            type="button"
            onClick={handleDownloadSample}
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium hover:underline"
            style={{ color: 'var(--pr-link)' }}
          >
            <Download className="h-3.5 w-3.5" /> Download Sample JSON
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
          {tab === 'prompt' && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_100px]">
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Optional note about your list (for the external AI)
                  </label>
                  <input
                    type="text"
                    value={userDescription}
                    onChange={(e) => setUserDescription(e.target.value)}
                    placeholder="e.g., Prices are INR per piece from my lab notebook"
                    className="w-full rounded border px-2.5 py-1.5 outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
                    Currency
                  </label>
                  <input
                    type="text"
                    maxLength={5}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                    className="w-full rounded border px-2.5 py-1.5 uppercase outline-none"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
              </div>

              <label
                className="flex items-start gap-2 rounded border p-2.5 cursor-pointer"
                style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <input
                  type="checkbox"
                  checked={includeExistingPaths}
                  onChange={(e) => setIncludeExistingPaths(e.target.checked)}
                  className="mt-0.5"
                />
                <span style={{ color: 'var(--pr-text-secondary)' }}>
                  Include my existing toolbox and category names so the AI maps into them.{' '}
                  <span style={{ color: 'var(--pr-text-muted)' }}>
                    (Off by default — no private data, notes, prices, or financial records are ever included.)
                  </span>
                </span>
              </label>
            </>
          )}

          <textarea
            readOnly
            rows={14}
            value={tab === 'prompt' ? promptText : formatRefText}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-md border p-3 font-mono text-[11px] leading-relaxed outline-none"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border px-3 py-1.5 font-medium"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 font-medium"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : tab === 'prompt' ? 'Copy AI Prompt' : 'Copy Format Guide'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
