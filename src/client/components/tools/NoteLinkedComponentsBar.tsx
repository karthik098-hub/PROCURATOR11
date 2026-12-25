import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cpu, Plus, Search, Unlink, X } from 'lucide-react';
import type { InventoryItem } from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';

interface LinkedComponentBacklink {
  linkId: string;
  componentId: string;
  name: string;
  category: string;
  modelType: string;
  storageLocation: string;
  quantity: number;
  unit: string;
  linkedAt: string;
}

export interface NoteLinkedComponentsBarProps {
  noteId: string;
}

export const NoteLinkedComponentsBar: React.FC<NoteLinkedComponentsBarProps> = ({ noteId }) => {
  const { dataRevision, bumpDataRevision, navigate, toast } = useProcurator();
  const [linkedComponents, setLinkedComponents] = useState<LinkedComponentBacklink[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [allComponents, setAllComponents] = useState<InventoryItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadLinked = useCallback(async () => {
    try {
      const rows = await api.get<LinkedComponentBacklink[]>(
        `/api/notes/${encodeURIComponent(noteId)}/components`
      );
      setLinkedComponents(rows);
    } catch {
      setLinkedComponents([]);
    }
  }, [noteId]);

  useEffect(() => {
    void loadLinked();
  }, [loadLinked, dataRevision]);

  useEffect(() => {
    if (!pickerOpen) return;
    api
      .get<InventoryItem[]>('/api/inventory')
      .then((rows) => setAllComponents(rows))
      .catch(() => setAllComponents([]));
  }, [pickerOpen, dataRevision]);

  const linkedIds = useMemo(
    () => new Set(linkedComponents.map((c) => c.componentId)),
    [linkedComponents]
  );

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allComponents.filter((item) => {
      if (linkedIds.has(item.id)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.modelType || '').toLowerCase().includes(q)
      );
    });
  }, [allComponents, linkedIds, searchQuery]);

  const handleLinkComponent = async (item: InventoryItem) => {
    setBusyId(item.id);
    try {
      await api.post(`/api/inventory/${encodeURIComponent(item.id)}/notes/link`, {
        noteIds: [noteId],
      });
      await loadLinked();
      bumpDataRevision();
      toast(`Linked to ${item.name}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link component', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnlinkComponent = async (componentId: string, name: string) => {
    setBusyId(componentId);
    try {
      await api.del(`/api/inventory/${encodeURIComponent(componentId)}/notes/${encodeURIComponent(noteId)}`);
      await loadLinked();
      bumpDataRevision();
      toast(`Unlinked from ${name}`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not unlink component', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 text-[11px] py-1"
      data-testid="note-linked-components-bar"
    >
      <span
        className="inline-flex items-center gap-1 font-medium shrink-0"
        style={{ color: 'var(--pr-text-secondary)' }}
      >
        <Cpu size={12} style={{ color: 'var(--pr-accent)' }} />
        Linked Tools &amp; Components:
      </span>

      {linkedComponents.map((comp) => (
        <span
          key={comp.linkId}
          className="inline-flex items-center gap-1 rounded border px-2 py-0.5 max-w-[260px]"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-panel-alt-bg)',
            color: 'var(--pr-heading)',
          }}
        >
          <button
            type="button"
            onClick={() =>
              navigate('tools-components', {
                entityId: comp.componentId,
                label: comp.name,
                params: { detailSection: 'notes' },
              })
            }
            className="truncate font-medium hover:underline text-left"
            title={`Open ${comp.name} (${comp.category}) -> Notes`}
          >
            {comp.name}
          </button>
          <button
            type="button"
            disabled={busyId === comp.componentId}
            onClick={() => void handleUnlinkComponent(comp.componentId, comp.name)}
            className="opacity-65 hover:opacity-100 shrink-0"
            style={{ color: 'var(--pr-text-muted)' }}
            title={`Unlink from ${comp.name}`}
            aria-label={`Unlink from ${comp.name}`}
          >
            <Unlink size={10} />
          </button>
        </span>
      ))}

      {linkedComponents.length === 0 && (
        <span style={{ color: 'var(--pr-text-muted)' }}>None</span>
      )}

      <div className="relative">
        <button
          type="button"
          onClick={() => {
            setSearchQuery('');
            setPickerOpen((v) => !v);
          }}
          className="pr-btn py-0.5 px-2 text-[10px]"
          title="Link a Tool or Component to this note"
        >
          <Plus size={11} /> Link Component
        </button>

        {pickerOpen && (
          <div
            className="absolute left-0 top-full mt-1 z-40 w-72 rounded-lg border shadow-xl overflow-hidden"
            style={{
              borderColor: 'var(--pr-border)',
              backgroundColor: 'var(--pr-modal-bg)',
            }}
          >
            <div
              className="px-2.5 py-2 border-b flex items-center gap-1.5"
              style={{ borderColor: 'var(--pr-border)' }}
            >
              <Search size={12} style={{ color: 'var(--pr-text-muted)' }} />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tools or components…"
                className="flex-1 bg-transparent text-xs outline-none"
                style={{ color: 'var(--pr-text-primary)' }}
              />
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-0.5 opacity-70 hover:opacity-100"
              >
                <X size={12} />
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto p-1.5 space-y-1">
              {filteredCandidates.length === 0 ? (
                <div className="p-3 text-center text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  No unlinked tools or components found.
                </div>
              ) : (
                filteredCandidates.slice(0, 40).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleLinkComponent(item)}
                    className="w-full text-left px-2 py-1.5 rounded hover:opacity-90 flex items-center justify-between gap-2 transition-colors"
                    style={{
                      backgroundColor: 'var(--pr-panel-bg)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate" style={{ color: 'var(--pr-heading)' }}>
                        {item.name}
                      </div>
                      <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-muted)' }}>
                        {item.category}
                        {item.modelType ? ` · ${item.modelType}` : ''}
                      </div>
                    </div>
                    <Plus size={12} style={{ color: 'var(--pr-accent)' }} />
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
