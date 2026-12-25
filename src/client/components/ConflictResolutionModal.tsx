import React, { useEffect, useState } from 'react';
import { AlertTriangle, File as FileIcon, Folder, FolderGit2, Replace, SkipForward, CopyPlus, Pencil, X } from 'lucide-react';
import type { ConflictAction, FileConflictEntry } from '../../shared/types';

export interface ConflictResolutionModalProps {
  open: boolean;
  operationLabel: string; // e.g. 'Upload', 'Move', 'Copy'
  conflicts: FileConflictEntry[];
  onResolve: (resolutions: Record<string, { action: ConflictAction; newName?: string }>) => void;
  onCancel: () => void;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ConflictResolutionModal: React.FC<ConflictResolutionModalProps> = ({
  open,
  operationLabel,
  conflicts,
  onResolve,
  onCancel,
}) => {
  const [idx, setIdx] = useState(0);
  const [applyAll, setApplyAll] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const [collected, setCollected] = useState<Record<string, { action: ConflictAction; newName?: string }>>({});

  useEffect(() => {
    if (open) {
      setIdx(0);
      setApplyAll(false);
      setRenaming(false);
      setRenameVal(conflicts[0]?.suggestedKeepBothName || '');
      setCollected({});
    }
  }, [open, conflicts]);

  const current = conflicts[idx];
  useEffect(() => {
    if (current) {
      setRenaming(false);
      setRenameVal(current.suggestedKeepBothName || current.sourceName);
    }
  }, [current]);

  if (!open || !current) return null;

  const choose = (action: ConflictAction, newName?: string) => {
    const nextMap = { ...collected };
    if (applyAll) {
      for (let i = idx; i < conflicts.length; i += 1) {
        const c = conflicts[i];
        // Folder merge doesn't apply cleanly to files; fallback to keep_both on kind mismatch
        const resolvedAction: ConflictAction =
          action === 'merge' && c.kind !== 'folder' ? 'keep_both' : action;
        nextMap[c.clientKey] = {
          action: resolvedAction,
          newName: i === idx ? newName : undefined,
        };
      }
      onResolve(nextMap);
      return;
    }

    nextMap[current.clientKey] = { action, newName };
    if (idx + 1 >= conflicts.length) {
      onResolve(nextMap);
    } else {
      setCollected(nextMap);
      setIdx(idx + 1);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 pr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Resolve Naming Conflicts"
    >
      <div className="w-full max-w-lg pr-modal-panel p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--pr-warning)' }} />
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                {operationLabel} Conflict ({idx + 1} of {conflicts.length})
              </h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                A {current.kind} named <strong style={{ color: 'var(--pr-text-primary)' }}>&quot;{current.sourceName}&quot;</strong> already exists in the destination.
              </p>
            </div>
          </div>
          <button type="button" onClick={onCancel} className="pr-icon-btn" aria-label="Cancel operation">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Comparison Card */}
        <div
          className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg border text-xs"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-accent)' }}>
              Incoming ({operationLabel})
            </div>
            <div className="flex items-center gap-1.5 font-medium truncate">
              {current.kind === 'folder' ? <Folder className="w-3.5 h-3.5 shrink-0" /> : <FileIcon className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{current.sourceName}</span>
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              Size: {formatBytes(current.sourceSizeBytes)}
            </div>
            {current.sourceModifiedAt && (
              <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                Modified: {current.sourceModifiedAt.replace('T', ' ').slice(0, 16)}
              </div>
            )}
          </div>
          <div className="space-y-1 sm:border-l sm:pl-3" style={{ borderColor: 'var(--pr-border)' }}>
            <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-secondary)' }}>
              Existing in Destination
            </div>
            <div className="flex items-center gap-1.5 font-medium truncate">
              {current.kind === 'folder' ? <Folder className="w-3.5 h-3.5 shrink-0" /> : <FileIcon className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{current.existingName}</span>
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
              Size: {formatBytes(current.existingSizeBytes)}
            </div>
            {current.existingModifiedAt && (
              <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                Modified: {current.existingModifiedAt.replace('T', ' ').slice(0, 16)}
              </div>
            )}
          </div>
        </div>

        {/* Inline Rename Subform */}
        {renaming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameVal.trim()) return;
              choose('rename', renameVal.trim());
            }}
            className="space-y-2 p-3 rounded-lg border"
            style={{ borderColor: 'var(--pr-accent-border)', backgroundColor: 'var(--pr-panel-bg)' }}
          >
            <label className="block text-xs font-medium">Enter new name for incoming {current.kind}:</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                className="pr-input flex-1 px-2.5 py-1.5 text-xs"
                autoFocus
              />
              <button type="button" onClick={() => setRenaming(false)} className="pr-btn text-xs">
                Back
              </button>
              <button type="submit" disabled={!renameVal.trim()} className="pr-btn-accent text-xs px-3">
                Confirm Name
              </button>
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 gap-2 text-xs">
            <button
              type="button"
              onClick={() => choose('keep_both')}
              className="pr-btn-accent py-2 px-3 flex items-center justify-between text-left"
            >
              <span className="flex items-center gap-2 font-medium">
                <CopyPlus className="w-4 h-4" /> Keep Both (Rename incoming to &quot;{current.suggestedKeepBothName}&quot;)
              </span>
              <span className="text-[10px] opacity-85">Safest</span>
            </button>

            {current.kind === 'folder' && (
              <button
                type="button"
                onClick={() => choose('merge')}
                className="pr-btn py-2 px-3 flex items-center justify-between text-left"
              >
                <span className="flex items-center gap-2 font-medium">
                  <FolderGit2 className="w-4 h-4" style={{ color: 'var(--pr-accent)' }} />
                  Merge Folders (Combine contents safely)
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => choose('replace')}
              className="pr-btn py-2 px-3 flex items-center justify-between text-left"
            >
              <span className="flex items-center gap-2 font-medium">
                <Replace className="w-4 h-4" style={{ color: 'var(--pr-warning)' }} />
                Replace Existing (Moves replaced item to Recycle Bin)
              </span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRenaming(true)}
                className="pr-btn py-2 px-3 flex items-center gap-2"
              >
                <Pencil className="w-3.5 h-3.5" /> Custom Rename...
              </button>
              <button
                type="button"
                onClick={() => choose('skip')}
                className="pr-btn py-2 px-3 flex items-center gap-2"
              >
                <SkipForward className="w-3.5 h-3.5" /> Skip This Item
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t text-xs" style={{ borderColor: 'var(--pr-border)' }}>
          {conflicts.length > 1 ? (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyAll}
                onChange={(e) => setApplyAll(e.target.checked)}
              />
              <span>Apply this decision to all {conflicts.length - idx} remaining conflicts</span>
            </label>
          ) : (
            <span />
          )}
          <button type="button" onClick={onCancel} className="pr-btn text-xs">
            Cancel {operationLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
