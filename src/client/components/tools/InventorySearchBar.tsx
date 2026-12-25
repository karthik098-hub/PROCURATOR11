import React, { useEffect, useState } from 'react';
import { ArrowRight, FolderKanban, MapPin, PackagePlus, Search, X } from 'lucide-react';
import { formatCurrency } from '../../../shared/domainLogic';
import type { InventorySearchResult, ProjectRecord } from '../../../shared/types';
import { api } from '../../api';

interface SearchResponse {
  query: string;
  exactResults: InventorySearchResult[];
  relatedResults: InventorySearchResult[];
  exactCombinedTotalKnown: number;
  exactCombinedInProjects?: number;
  exactCombinedConsumed?: number;
  exactCombinedTotalTracked?: number;
  exactHasUnknownQty: boolean;
}

type StockFilterValue =
  | 'all'
  | 'in_stock'
  | 'out_of_stock'
  | 'low_stock'
  | 'unassigned'
  | 'fully_allocated'
  | 'in_projects';

interface InventorySearchBarProps {
  activeToolboxId?: string | null;
  activeToolboxName?: string | null;
  activeGroupId?: string | null;
  activeGroupName?: string | null;
  projects?: ProjectRecord[];
  onSelectResult: (result: InventorySearchResult) => void;
  onOpenToolbox: (toolboxId: string | null) => void;
  onOpenProject?: (projectId: string) => void;
  onAddToProject?: (itemId: string) => void;
}

export const InventorySearchBar: React.FC<InventorySearchBarProps> = ({
  activeToolboxId,
  activeToolboxName,
  activeGroupId,
  activeGroupName,
  projects = [],
  onSelectResult,
  onOpenToolbox,
  onOpenProject,
  onAddToProject,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'all' | 'toolbox' | 'group'>('all');
  const [stockFilter, setStockFilter] = useState<StockFilterValue>('all');
  const [projectFilterId, setProjectFilterId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (scope === 'toolbox' && !activeToolboxId) setScope('all');
    if (scope === 'group' && !activeGroupId) setScope('all');
  }, [scope, activeToolboxId, activeGroupId]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed && stockFilter === 'all' && !projectFilterId) {
      setData(null);
      setOpen(false);
      return;
    }
    const handle = window.setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (trimmed) params.set('q', trimmed);
        if (scope === 'toolbox' && activeToolboxId) params.set('toolboxId', activeToolboxId);
        if (scope === 'group' && activeGroupId) params.set('groupId', activeGroupId);
        if (stockFilter !== 'all') params.set('stockFilter', stockFilter);
        if (projectFilterId) params.set('projectId', projectFilterId);
        const res = await api.get<SearchResponse>(`/api/inventory/search?${params.toString()}`);
        setData(res);
        setOpen(true);
      } catch {
        setData(null);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(handle);
  }, [query, scope, stockFilter, projectFilterId, activeToolboxId, activeGroupId]);

  const clearSearch = () => {
    setQuery('');
    setStockFilter('all');
    setProjectFilterId('');
    setData(null);
    setOpen(false);
  };

  const renderRow = (r: InventorySearchResult) => {
    const inProj = r.inProjectsQuantity || 0;
    const consumed = r.consumedQuantity || 0;
    const totalTracked = r.totalTrackedQuantity ?? r.totalKnownQuantity + inProj;
    return (
      <div
        key={r.itemId}
        className="flex flex-col gap-1.5 border-b px-3.5 py-2.5 last:border-b-0 hover:bg-[var(--pr-button-hover)]"
        style={{ borderColor: 'var(--pr-border)' }}
      >
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onSelectResult(r);
              setOpen(false);
            }}
            className="min-w-0 flex-1 text-left"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-medium" style={{ color: 'var(--pr-heading)' }}>
                {r.parentGroupName ? `${r.parentGroupName} — ${r.name}` : r.name}
              </span>
              {r.modelType && r.modelType !== r.name && (
                <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  {r.modelType}
                </span>
              )}
              <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                {r.itemMode === 'multiple' ? 'Group' : r.itemMode === 'variant' ? 'Variant' : 'Single'}
              </span>
              {r.category && (
                <span className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  · {r.category}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              {r.matchReason}
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2.5">
            {onAddToProject && r.itemMode !== 'multiple' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddToProject(r.itemId);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium hover:bg-[var(--pr-button-hover)]"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
                title="Allocate to project"
              >
                <PackagePlus className="h-3 w-3" style={{ color: 'var(--pr-accent)' }} /> Project
              </button>
            )}
            <div className="text-right tabular-nums">
              <div className="text-xs font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                {r.hasUnknownQuantity && totalTracked === 0
                  ? 'Qty unknown'
                  : `${totalTracked}${r.hasUnknownQuantity ? '+' : ''} ${r.unit} total`}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                <span style={{ color: r.availableQuantity > 0 ? 'var(--pr-success)' : 'var(--pr-text-muted)' }}>
                  {r.availableQuantity} avail
                </span>
                {inProj > 0 && (
                  <span style={{ color: 'var(--pr-accent)' }}> · {inProj} in proj</span>
                )}
                {consumed > 0 && <span> · {consumed} used</span>}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                {r.unitPricePaise !== null ? `${formatCurrency(r.unitPricePaise, r.currency)}/pc` : 'Price unknown'}
              </div>
            </div>
          </div>
        </div>

        {(r.locations.length > 0 || (r.projectAllocations && r.projectAllocations.length > 0)) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            {r.locations.map((loc) => (
              <button
                key={loc.lotId}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenToolbox(loc.toolboxId);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 hover:underline"
                style={{ color: 'var(--pr-link)' }}
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span>
                  {loc.pathText || loc.legacyLocationText || 'Unassigned Storage'}
                  {loc.binLabel ? ` / ${loc.binLabel}` : ''}
                </span>
                <span className="tabular-nums" style={{ color: 'var(--pr-text-muted)' }}>
                  ({loc.quantity === null ? '?' : loc.quantity} {r.unit})
                </span>
              </button>
            ))}

            {(r.projectAllocations || []).map((alloc) => (
              <button
                key={alloc.allocationId}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onOpenProject) onOpenProject(alloc.projectId);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 hover:underline"
                style={{ color: 'var(--pr-accent)' }}
              >
                <FolderKanban className="h-3 w-3 shrink-0" />
                <span>{alloc.projectTitle}</span>
                <span className="tabular-nums" style={{ color: 'var(--pr-text-muted)' }}>
                  ({alloc.activeQuantity} {r.unit})
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative w-full">
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (data) setOpen(true);
          }}
          placeholder="Search inventory — exact SI units (e.g. 10 F, 10µF, 10kΩ, ESP32, toolbox, project)..."
          className="min-w-[180px] flex-1 bg-transparent py-0.5 text-sm outline-none"
          style={{ color: 'var(--pr-text-primary)' }}
          aria-label="Search Inventory"
        />

        {(activeToolboxId || activeGroupId) && (
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as 'all' | 'toolbox' | 'group')}
            className="rounded border px-2 py-0.5 text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--pr-panel-alt-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            aria-label="Search scope"
          >
            <option value="all">All Inventory</option>
            {activeToolboxId && (
              <option value="toolbox">In: {activeToolboxName || 'This Toolbox'}</option>
            )}
            {activeGroupId && (
              <option value="group">In: {activeGroupName || 'This Group'}</option>
            )}
          </select>
        )}

        <select
          value={stockFilter}
          onChange={(e) => setStockFilter(e.target.value as StockFilterValue)}
          className="rounded border px-2 py-0.5 text-[11px] outline-none"
          style={{
            backgroundColor: 'var(--pr-panel-alt-bg)',
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-text-secondary)',
          }}
          aria-label="Stock filter"
        >
          <option value="all">All stock</option>
          <option value="in_stock">In stock</option>
          <option value="fully_allocated">Fully allocated</option>
          <option value="in_projects">In projects</option>
          <option value="out_of_stock">Out of stock</option>
          <option value="low_stock">Low stock</option>
          <option value="unassigned">Unassigned</option>
        </select>

        {projects.length > 0 && (
          <select
            value={projectFilterId}
            onChange={(e) => setProjectFilterId(e.target.value)}
            className="max-w-[160px] rounded border px-2 py-0.5 text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--pr-panel-alt-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            aria-label="Filter by project"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        )}

        {(query || stockFilter !== 'all' || projectFilterId) && (
          <button
            type="button"
            onClick={clearSearch}
            className="rounded p-0.5 hover:bg-[var(--pr-button-hover)]"
            style={{ color: 'var(--pr-text-muted)' }}
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && data && (
        <div
          className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-[65vh] overflow-y-auto rounded-lg border shadow-xl"
          style={{ backgroundColor: 'var(--pr-modal-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div
            className="sticky top-0 flex items-center justify-between border-b px-3.5 py-2 text-[11px]"
            style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                {loading
                  ? 'Searching...'
                  : `${data.exactResults.length} exact match${data.exactResults.length === 1 ? '' : 'es'}`}
              </span>
              {data.exactResults.length > 0 && (
                <span className="tabular-nums" style={{ color: 'var(--pr-text-secondary)' }}>
                  Total: <strong>{data.exactCombinedTotalTracked ?? data.exactCombinedTotalKnown}</strong>
                  {' · '}
                  <span style={{ color: 'var(--pr-success)' }}>{data.exactCombinedTotalKnown} avail</span>
                  {(data.exactCombinedInProjects || 0) > 0 && (
                    <>
                      {' · '}
                      <span style={{ color: 'var(--pr-accent)' }}>{data.exactCombinedInProjects} in proj</span>
                    </>
                  )}
                  {(data.exactCombinedConsumed || 0) > 0 && (
                    <> · {data.exactCombinedConsumed} used</>
                  )}
                  {data.exactHasUnknownQty ? ' (+ some unknown)' : ''}
                </span>
              )}
              {data.relatedResults.length > 0 && (
                <span style={{ color: 'var(--pr-text-muted)' }}>
                  {data.relatedResults.length} related
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 hover:underline"
              style={{ color: 'var(--pr-text-muted)' }}
            >
              Close <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {data.exactResults.length === 0 && data.relatedResults.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              No matching components found for &ldquo;{data.query}&rdquo;. SI prefixes are case-sensitive (e.g., 10 F differs from 10 mF and 10 µF).
            </div>
          ) : (
            <>
              {data.exactResults.length > 0 && (
                <div>
                  <div
                    className="border-b px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wide"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-accent)',
                    }}
                  >
                    Exact Matches
                  </div>
                  {data.exactResults.map(renderRow)}
                </div>
              )}

              {data.relatedResults.length > 0 && (
                <div>
                  <div
                    className="border-b border-t px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wide"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-muted)',
                    }}
                  >
                    Related Matches
                  </div>
                  {data.relatedResults.map(renderRow)}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
