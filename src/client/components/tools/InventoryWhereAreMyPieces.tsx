import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Flame, FolderKanban, MapPin, PackagePlus } from 'lucide-react';
import type { InventoryItem } from '../../../shared/types';

interface InventoryWhereAreMyPiecesProps {
  item: InventoryItem;
  onOpenToolbox: (toolboxId: string | null) => void;
  onOpenProject: (projectId: string) => void;
  onAddToProject?: (itemId: string) => void;
  defaultExpanded?: boolean;
}

export const InventoryWhereAreMyPieces: React.FC<InventoryWhereAreMyPiecesProps> = ({
  item,
  onOpenToolbox,
  onOpenProject,
  onAddToProject,
  defaultExpanded = true,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const avail = item.availableQuantity ?? item.quantity ?? 0;
  const inProjects = item.inProjectsQuantity ?? 0;
  const consumed = item.consumedQuantity ?? 0;
  const totalTracked = item.totalTrackedQuantity ?? Math.round((avail + inProjects) * 1e6) / 1e6;
  const unit = item.unit || 'pcs';
  const lots = item.stockLots || [];
  const activeAllocs = (item.projectAllocations || []).filter(
    (a) => (a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0
  );
  const consumedAllocs = (item.projectAllocations || []).filter((a) => a.consumedQuantity > 0);

  return (
    <div
      className="rounded-lg border"
      style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-left text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--pr-heading)' }}>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Where are my pieces?
          </span>
          <span className="font-mono-tabular" style={{ color: 'var(--pr-text-primary)' }}>
            <strong>{totalTracked}</strong> {unit} total
          </span>
          <span className="font-mono-tabular" style={{ color: 'var(--pr-success)' }}>
            {avail} available
          </span>
          <span className="font-mono-tabular" style={{ color: inProjects > 0 ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}>
            {inProjects} in projects
          </span>
          {consumed > 0 && (
            <span className="font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
              {consumed} consumed (history)
            </span>
          )}
        </button>

        {onAddToProject && item.itemMode !== 'multiple' && (
          <button
            type="button"
            onClick={() => onAddToProject(item.id)}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--pr-button-hover)]"
            style={{ borderColor: 'var(--pr-accent)', color: 'var(--pr-heading)' }}
          >
            <PackagePlus size={12} style={{ color: 'var(--pr-accent)' }} /> Add to Project
          </button>
        )}
      </div>

      {expanded && (
        <div
          className="grid grid-cols-1 gap-3 border-t px-3.5 py-3 text-xs md:grid-cols-3"
          style={{ borderColor: 'var(--pr-divider)' }}
        >
          {/* Available in Storage */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
              <MapPin size={11} style={{ color: 'var(--pr-success)' }} /> Available in Storage ({avail} {unit})
            </div>
            {lots.length === 0 ? (
              <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                No storage lots recorded.
              </div>
            ) : (
              lots.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => onOpenToolbox(l.toolboxId)}
                  className="flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[11px] hover:bg-[var(--pr-button-hover)]"
                  style={{ borderColor: 'var(--pr-divider)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <span className="truncate hover:underline" style={{ color: 'var(--pr-link)' }}>
                    {l.toolboxPathText || l.legacyLocationText || 'Unassigned Storage'}
                    {l.binLabel ? ` / ${l.binLabel}` : ''}
                  </span>
                  <span className="shrink-0 font-mono-tabular font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                    {l.quantity === null ? '?' : `${l.quantity} ${unit}`}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Assigned to Projects */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
              <FolderKanban size={11} style={{ color: 'var(--pr-accent)' }} /> In Projects ({inProjects} {unit})
            </div>
            {activeAllocs.length === 0 ? (
              <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                None currently assigned to projects.
              </div>
            ) : (
              activeAllocs.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenProject(a.projectId)}
                  className="flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[11px] hover:bg-[var(--pr-button-hover)]"
                  style={{ borderColor: 'var(--pr-divider)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium hover:underline" style={{ color: 'var(--pr-link)' }}>
                      {a.projectTitle}
                    </div>
                    <div className="truncate text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                      {a.status === 'archived_project' ? 'Archived · ' : ''}
                      from {a.toolboxPathSnapshot || 'Unassigned'} · {a.allocatedAt.slice(0, 10)}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono-tabular font-semibold" style={{ color: 'var(--pr-accent)' }}>
                    {a.activeQuantity} {unit}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Consumed / Lost History */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pr-text-muted)' }}>
              <Flame size={11} style={{ color: 'var(--pr-error)' }} /> Consumed History ({consumed} {unit})
            </div>
            {consumedAllocs.length === 0 ? (
              <div className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                No permanently consumed units recorded.
              </div>
            ) : (
              consumedAllocs.map((a) => (
                <div
                  key={`c-${a.id}`}
                  className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-[11px]"
                  style={{ borderColor: 'var(--pr-divider)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div className="min-w-0">
                    <div className="truncate" style={{ color: 'var(--pr-text-primary)' }}>
                      {a.projectTitle}
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                      {a.updatedAt.slice(0, 10)}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                    {a.consumedQuantity} {unit}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
