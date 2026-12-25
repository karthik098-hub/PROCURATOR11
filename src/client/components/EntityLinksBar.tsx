import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckSquare,
  Compass,
  Cpu,
  FileText,
  FolderKanban,
  GraduationCap,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Unlink,
  X,
} from 'lucide-react';
import type { EntityLinkRecord, LinkableEntityType, ModuleId } from '../../shared/types';
import { api } from '../api';
import { useProcurator } from '../context/ProcuratorContext';
import { BlocIcon } from './bloc/BlocIcon';

interface SearchCandidate {
  type: string;
  id: string;
  title: string;
  excerpt: string;
  moduleId: ModuleId;
  breadcrumb: string;
}

const SEARCH_TYPE_TO_LINKABLE: Record<string, LinkableEntityType | null> = {
  notes: 'note',
  tasks: 'task',
  events: 'event',
  activities: 'activity',
  projects: 'project',
  subjects: 'subject',
  future_plans: 'future_plan',
  revisions: 'revision',
  skills: 'learning_item',
  inventory: 'inventory_item',
  inventory_item: 'inventory_item',
  files: 'file',
  bloc: 'bloc_chart',
  bloc_chart: 'bloc_chart',
  bloc_block: 'bloc_block',
};

const TYPE_LABELS: Record<LinkableEntityType, string> = {
  note: 'Note',
  task: 'Task',
  event: 'Event',
  activity: 'Activity',
  project: 'Project',
  subject: 'Subject',
  unit: 'Unit',
  future_plan: 'Plan',
  revision: 'Revision',
  learning_item: 'Skill',
  inventory_item: 'Component',
  file: 'File',
  bloc_chart: 'Chart',
  bloc_block: 'Block',
};

function TypeIcon({ type }: { type: LinkableEntityType }) {
  const cls = 'w-3 h-3 shrink-0';
  switch (type) {
    case 'note':
      return <FileText className={cls} />;
    case 'task':
      return <CheckSquare className={cls} />;
    case 'event':
      return <Calendar className={cls} />;
    case 'project':
      return <FolderKanban className={cls} />;
    case 'subject':
    case 'unit':
      return <GraduationCap className={cls} />;
    case 'future_plan':
      return <Compass className={cls} />;
    case 'revision':
      return <RefreshCw className={cls} />;
    case 'learning_item':
      return <Sparkles className={cls} />;
    case 'inventory_item':
      return <Cpu className={cls} />;
    case 'bloc_chart':
    case 'bloc_block':
      return <BlocIcon className={cls} />;
    default:
      return <Link2 className={cls} />;
  }
}

interface EntityLinksBarProps {
  entityType: LinkableEntityType;
  entityId: string;
  compact?: boolean;
  label?: string;
}

export const EntityLinksBar: React.FC<EntityLinksBarProps> = ({
  entityType,
  entityId,
  compact = false,
  label = 'Linked Items',
}) => {
  const { navigate, dataRevision, bumpDataRevision, toast } = useProcurator();
  const [links, setLinks] = useState<EntityLinkRecord[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<SearchCandidate[]>([]);
  const [searching, setSearching] = useState(false);

  const loadLinks = useCallback(async () => {
    if (!entityId) return;
    try {
      const list = await api.get<EntityLinkRecord[]>(
        `/api/links?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`
      );
      setLinks(list);
    } catch {
      setLinks([]);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks, dataRevision]);

  useEffect(() => {
    if (!pickerOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setCandidates([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.get<SearchCandidate[]>(`/api/search?q=${encodeURIComponent(trimmed)}`);
        const filtered = res.filter((r) => {
          const mapped = SEARCH_TYPE_TO_LINKABLE[r.type];
          if (!mapped) return false;
          if (mapped === entityType && r.id === entityId) return false;
          return true;
        });
        setCandidates(filtered.slice(0, 10));
      } catch {
        setCandidates([]);
      } finally {
        setSearching(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [pickerOpen, query, entityType, entityId]);

  const handleCreateLink = async (cand: SearchCandidate) => {
    const rawMapped = SEARCH_TYPE_TO_LINKABLE[cand.type];
    const targetType: LinkableEntityType | null =
      rawMapped === 'bloc_chart' && cand.id.includes('::') ? 'bloc_block' : rawMapped;
    if (!targetType) return;
    try {
      await api.post('/api/links', {
        sourceType: entityType,
        sourceId: entityId,
        targetType,
        targetId: cand.id,
        relation: 'reference',
      });
      setPickerOpen(false);
      setQuery('');
      setCandidates([]);
      bumpDataRevision();
      await loadLinks();
      toast(`Linked to ${cand.title}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link item', 'error');
    }
  };

  const handleUnlink = async (linkId: string) => {
    try {
      await api.del(`/api/links/${linkId}`);
      bumpDataRevision();
      await loadLinks();
      toast('Link removed', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove link', 'error');
    }
  };

  const openLinkedPeer = (link: EntityLinkRecord) => {
    if (link.peerStatus !== 'active') {
      toast('This linked item is in the Recycle Bin or no longer exists.', 'warning');
      return;
    }
    if (link.peerType === 'bloc_block' && link.peerId.includes('::')) {
      const [chartId, blockId] = link.peerId.split('::');
      navigate('bloc', {
        entityId: chartId,
        label: link.peerTitle,
        params: { chartId, blockId },
      });
      return;
    }
    if (link.peerType === 'bloc_chart') {
      navigate('bloc', {
        entityId: link.peerId,
        label: link.peerTitle,
        params: { chartId: link.peerId },
      });
      return;
    }
    navigate(link.peerModuleId, {
      entityId: link.peerId,
      label: link.peerTitle,
    });
  };

  return (
    <div
      className={`${compact ? 'py-1.5 px-2' : 'p-2.5'} rounded-lg border relative`}
      style={{
        borderColor: 'var(--pr-border)',
        backgroundColor: 'var(--pr-panel-alt-bg)',
      }}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--pr-text-secondary)' }}>
          <Link2 className="w-3.5 h-3.5" style={{ color: 'var(--pr-accent)' }} />
          <span>{label}</span>
          {links.length > 0 && (
            <span className="opacity-75">({links.length})</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors hover:opacity-90"
          style={{
            borderColor: 'var(--pr-border)',
            color: 'var(--pr-accent)',
            backgroundColor: 'var(--pr-panel-bg)',
          }}
        >
          <Plus className="w-3 h-3" />
          Link item
        </button>
      </div>

      {links.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {links.map((l) => {
            const unavailable = l.peerStatus !== 'active';
            return (
              <div
                key={l.id}
                className={`inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded border max-w-full ${
                  unavailable ? 'opacity-65' : ''
                }`}
                style={{
                  borderColor: 'var(--pr-border)',
                  backgroundColor: 'var(--pr-panel-bg)',
                  color: unavailable ? 'var(--pr-text-muted)' : 'var(--pr-text-primary)',
                }}
              >
                <button
                  type="button"
                  onClick={() => openLinkedPeer(l)}
                  className="inline-flex items-center gap-1.5 min-w-0 text-left hover:underline"
                  title={
                    unavailable
                      ? `${l.peerTitle} (${l.peerStatus === 'deleted' ? 'In Recycle Bin' : 'Unavailable'})`
                      : `Open ${TYPE_LABELS[l.peerType]}: ${l.peerTitle}`
                  }
                >
                  {unavailable ? (
                    <AlertTriangle className="w-3 h-3 shrink-0 text-amber-500" />
                  ) : (
                    <TypeIcon type={l.peerType} />
                  )}
                  <span className="text-[10px] uppercase tracking-wider opacity-65 shrink-0">
                    {TYPE_LABELS[l.peerType]}
                  </span>
                  <span className={`truncate max-w-[180px] ${unavailable ? 'line-through' : ''}`}>
                    {l.peerTitle}
                  </span>
                  {unavailable && (
                    <span className="text-[10px] italic shrink-0">
                      ({l.peerStatus === 'deleted' ? 'Deleted' : 'Missing'})
                    </span>
                  )}
                  {!unavailable && <ArrowUpRight className="w-3 h-3 shrink-0 opacity-60" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleUnlink(l.id)}
                  className="p-0.5 rounded opacity-50 hover:opacity-100"
                  title="Unlink"
                  aria-label={`Unlink ${l.peerTitle}`}
                >
                  <Unlink className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {pickerOpen && (
        <div
          className="mt-2 p-2 rounded-lg border shadow-lg"
          style={{
            borderColor: 'var(--pr-border)',
            backgroundColor: 'var(--pr-dropdown-bg)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--pr-text-muted)' }} />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes, tasks, projects, subjects, events..."
              className="flex-1 text-xs bg-transparent outline-none"
              style={{ color: 'var(--pr-text-primary)' }}
            />
            <button
              type="button"
              onClick={() => {
                setPickerOpen(false);
                setQuery('');
              }}
              className="p-0.5 opacity-60 hover:opacity-100"
              aria-label="Close link picker"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="mt-1.5 max-h-44 overflow-y-auto space-y-1">
            {searching && (
              <div className="text-[11px] py-1.5 px-1" style={{ color: 'var(--pr-text-muted)' }}>
                Searching...
              </div>
            )}
            {!searching && query.trim() && candidates.length === 0 && (
              <div className="text-[11px] py-1.5 px-1" style={{ color: 'var(--pr-text-muted)' }}>
                No matching items found.
              </div>
            )}
            {!searching &&
              candidates.map((c) => {
                const mapped = SEARCH_TYPE_TO_LINKABLE[c.type];
                return (
                  <button
                    key={`${c.type}:${c.id}`}
                    type="button"
                    onClick={() => void handleCreateLink(c)}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left text-xs transition-colors hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--pr-panel-alt-bg)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{c.title}</div>
                      <div className="text-[10px] truncate" style={{ color: 'var(--pr-text-secondary)' }}>
                        {c.breadcrumb} {c.excerpt ? `· ${c.excerpt}` : ''}
                      </div>
                    </div>
                    {mapped && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                        style={{
                          backgroundColor: 'var(--pr-accent-subtle-bg)',
                          color: 'var(--pr-accent)',
                        }}
                      >
                        {TYPE_LABELS[mapped]}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
