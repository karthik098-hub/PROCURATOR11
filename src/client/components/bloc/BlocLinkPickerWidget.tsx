import React, { useCallback, useEffect, useState } from 'react';
import {
  ExternalLink,
  Focus,
  LayoutTemplate,
  Link2,
  Plus,
  Search,
  Sparkles,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import type {
  BlocChartRecord,
  BlocChartSummary,
  BlocFolderRecord,
  BlocTemplateRecord,
} from '../../../shared/blocTypes';
import type { EntityLinkRecord as EntityLink, LinkableEntityType } from '../../../shared/types';
import { api } from '../../api';
import { useProcurator } from '../../context/ProcuratorContext';
import { BlocAiPromptModal } from './BlocAiPromptModal';
import { BlocIcon } from './BlocIcon';
import { BlocImportModal } from './BlocImportModal';

interface BlocLinkPickerWidgetProps {
  entityType: LinkableEntityType;
  entityId: string;
  entityLabel: string;
  /** Render inline 2D SVG preview cards (for ordinary Notes — never 3D, never Safe Notes) */
  showInlineSvgPreview?: boolean;
  /** Compact inline strip layout vs panel card */
  compact?: boolean;
  className?: string;
}

interface ResolvedLinkedBloc {
  link: EntityLink;
  isBlock: boolean;
  chartId: string;
  blockId: string | null;
  title: string;
  subtitle: string;
  missing: boolean;
  thumbnailSvg?: string;
}

export const BlocLinkPickerWidget: React.FC<BlocLinkPickerWidgetProps> = ({
  entityType,
  entityId,
  entityLabel,
  showInlineSvgPreview = false,
  compact = false,
  className = '',
}) => {
  const { navigate, toast, bumpDataRevision, dataRevision } = useProcurator();

  const [linkedItems, setLinkedItems] = useState<ResolvedLinkedBloc[]>([]);
  const [loading, setLoading] = useState(false);

  // Picker modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<'existing' | 'template'>('existing');
  const [charts, setCharts] = useState<BlocChartSummary[]>([]);
  const [folders, setFolders] = useState<BlocFolderRecord[]>([]);
  const [templates, setTemplates] = useState<BlocTemplateRecord[]>([]);
  const [selectedChartForBlock, setSelectedChartForBlock] = useState<BlocChartRecord | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);

  // Import & AI Prompt modals
  const [importOpen, setImportOpen] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);

  const loadLinkedBlocs = useCallback(async () => {
    if (!entityId) return;
    setLoading(true);
    try {
      const links = await api.get<EntityLink[]>(
        `/api/links?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`
      );
      const blocLinks = links.filter(
        (l) =>
          (l.sourceType === 'bloc_chart' ||
            l.sourceType === 'bloc_block' ||
            l.targetType === 'bloc_chart' ||
            l.targetType === 'bloc_block')
      );

      const resolved: ResolvedLinkedBloc[] = [];
      const chartCache = new Map<string, BlocChartSummary | null>();

      if (blocLinks.length > 0) {
        const allCharts = await api.get<BlocChartSummary[]>('/api/bloc/charts?sort=updated_desc').catch(() => []);
        for (const c of allCharts) chartCache.set(c.id, c);
      }

      for (const link of blocLinks) {
        const isSourceBloc = link.sourceType === 'bloc_chart' || link.sourceType === 'bloc_block';
        const otherType = isSourceBloc ? link.sourceType : link.targetType;
        const otherId = isSourceBloc ? link.sourceId : link.targetId;
        const isBlock = otherType === 'bloc_block';

        let chartId = otherId;
        let blockId: string | null = null;
        if (isBlock && otherId.includes('::')) {
          const [cid, bid] = otherId.split('::');
          chartId = cid;
          blockId = bid;
        }

        const chartSummary = chartCache.get(chartId) || null;
        const missing = !chartSummary;
        const label = link.peerTitle || chartSummary?.title || 'Bloc Chart';

        resolved.push({
          link,
          isBlock,
          chartId,
          blockId,
          title: label,
          subtitle: missing
            ? 'Chart unavailable or in Trash'
            : isBlock
            ? `Block in ${chartSummary.title}`
            : `${chartSummary.blockCount} blocks · ${chartSummary.edgeCount} arrows`,
          missing,
          thumbnailSvg: showInlineSvgPreview && chartSummary?.thumbnailSvg ? chartSummary.thumbnailSvg : undefined,
        });
      }

      setLinkedItems(resolved);
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType, showInlineSvgPreview]);

  useEffect(() => {
    void loadLinkedBlocs();
  }, [loadLinkedBlocs, dataRevision]);

  const openPicker = async (mode: 'existing' | 'template') => {
    setPickerMode(mode);
    setPickerOpen(true);
    setSelectedChartForBlock(null);
    setSearchQuery('');
    try {
      const [cList, fList, tList] = await Promise.all([
        api.get<BlocChartSummary[]>('/api/bloc/charts?sort=updated_desc'),
        api.get<BlocFolderRecord[]>('/api/bloc/folders'),
        api.get<BlocTemplateRecord[]>('/api/bloc/templates'),
      ]);
      setCharts(cList);
      setFolders(fList);
      setTemplates(tList);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load Bloc charts.', 'error');
    }
  };

  const handleLinkTarget = async (targetType: 'bloc_chart' | 'bloc_block', targetId: string, label: string) => {
    setBusy(true);
    try {
      await api.post('/api/links', {
        sourceType: entityType,
        sourceId: entityId,
        targetType,
        targetId,
        relation: 'references',
      });
      setPickerOpen(false);
      bumpDataRevision();
      await loadLinkedBlocs();
      toast(`Linked "${label}".`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link chart.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLinkedChart = async (templateId?: string) => {
    setBusy(true);
    try {
      const tpl = templateId ? templates.find((t) => t.id === templateId) : null;
      const created = await api.post<BlocChartRecord>('/api/bloc/charts', {
        title: tpl ? `${entityLabel} — ${tpl.name}` : `${entityLabel} Chart`,
        templateId,
      });
      await api.post('/api/links', {
        sourceType: entityType,
        sourceId: entityId,
        targetType: 'bloc_chart',
        targetId: created.id,
        relation: 'diagram',
      });
      setPickerOpen(false);
      bumpDataRevision();
      await loadLinkedBlocs();
      toast(`Created & linked "${created.title}".`, 'success');
      navigate('bloc', {
        entityId: created.id,
        label: created.title,
        params: { chartId: created.id },
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create linked chart.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async (linkId: string) => {
    try {
      await api.del(`/api/links/${linkId}`);
      bumpDataRevision();
      await loadLinkedBlocs();
      toast('Unlinked Bloc chart.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not unlink.', 'error');
    }
  };

  const handleInspectChartBlocks = async (chartId: string) => {
    try {
      const full = await api.get<BlocChartRecord>(`/api/bloc/charts/${chartId}`);
      setSelectedChartForBlock(full);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load blocks.', 'error');
    }
  };

  const filteredCharts = charts.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q);
  });

  return (
    <div
      className={`rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] ${
        compact ? 'p-2.5' : 'p-3.5'
      } ${className}`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pr-heading)]">
          <BlocIcon className="w-4 h-4 text-[var(--pr-accent)]" />
          <span>Bloc Charts</span>
          {linkedItems.length > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--pr-panel-alt-bg)] border border-[var(--pr-border)] text-[10px] text-[var(--pr-text-secondary)]">
              {linkedItems.length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => void openPicker('existing')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] font-medium text-[var(--pr-text-primary)] cursor-pointer"
          >
            <Link2 className="w-3 h-3" />
            Link Chart
          </button>
          <button
            type="button"
            onClick={() => void handleCreateLinkedChart()}
            disabled={busy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3 h-3" />
            New Chart
          </button>
          <button
            type="button"
            onClick={() => void openPicker('template')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] text-[var(--pr-text-secondary)] cursor-pointer"
            title="Create linked chart from template"
          >
            <LayoutTemplate className="w-3 h-3" />
            Template
          </button>
          <button
            type="button"
            onClick={() => {
              api.get<BlocFolderRecord[]>('/api/bloc/folders').then(setFolders).catch(() => {});
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] text-[var(--pr-text-secondary)] cursor-pointer"
            title="Import Bloc chart and link here"
          >
            <Upload className="w-3 h-3" />
            Import
          </button>
          <button
            type="button"
            onClick={() => setAiPromptOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] text-[var(--pr-text-secondary)] cursor-pointer"
            title="Copy AI Prompt for creating a compatible Bloc diagram"
          >
            <Sparkles className="w-3 h-3 text-[var(--pr-accent)]" />
            Copy AI Prompt
          </button>
        </div>
      </div>

      {/* Linked Charts / Blocks List */}
      {loading && linkedItems.length === 0 ? (
        <p className="text-[11px] text-[var(--pr-text-muted)] mt-2">Loading linked charts…</p>
      ) : linkedItems.length === 0 ? (
        <p className="text-[11px] text-[var(--pr-text-muted)] mt-2">
          No Bloc charts linked yet. Link an existing chart/block, create one, or import a diagram.
        </p>
      ) : (
        <div
          className={`mt-2.5 grid gap-2 ${
            showInlineSvgPreview ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {linkedItems.map((item) => (
            <div
              key={item.link.id}
              className="rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] overflow-hidden flex flex-col"
            >
              {/* Inline 2D SVG Preview Card (Notes only — zero 3D inside notes) */}
              {showInlineSvgPreview && item.thumbnailSvg && !item.missing && (
                <div
                  className="h-28 w-full border-b border-[var(--pr-border)] bg-[var(--pr-app-bg)] p-1.5 flex items-center justify-center overflow-hidden text-[var(--pr-text-primary)]"
                  // Safe server-generated pure vector SVG from renderBlocThumbnailSvg (no scripts/foreignObject)
                  dangerouslySetInnerHTML={{ __html: item.thumbnailSvg }}
                />
              )}
              <div className="p-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--pr-heading)] truncate">
                    {item.title}
                  </div>
                  <div className="text-[10px] text-[var(--pr-text-muted)] truncate">
                    {item.subtitle}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!item.missing && (
                    <button
                      type="button"
                      onClick={() =>
                        navigate('bloc', {
                          entityId: item.chartId,
                          label: item.title,
                          params: {
                            chartId: item.chartId,
                            blockId: item.blockId || null,
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--pr-accent-border)] bg-[var(--pr-accent-subtle-bg)] text-[11px] font-medium text-[var(--pr-accent)] cursor-pointer"
                    >
                      {item.isBlock ? (
                        <>
                          <Focus className="w-3 h-3" />
                          Focus Block
                        </>
                      ) : (
                        <>
                          <ExternalLink className="w-3 h-3" />
                          Open Chart
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleUnlink(item.link.id)}
                    className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-muted)] hover:text-[var(--pr-error)] cursor-pointer"
                    title="Unlink"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Existing Chart / Block or Template Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[var(--pr-border)] bg-[var(--pr-panel-elevated-bg)] shadow-xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--pr-border)]">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--pr-heading)]">
                <BlocIcon className="w-4 h-4 text-[var(--pr-accent)]" />
                {pickerMode === 'existing'
                  ? selectedChartForBlock
                    ? `Pick Block in "${selectedChartForBlock.title}"`
                    : 'Link Existing Chart or Block'
                  : 'Create Linked Chart from Template'}
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1 rounded hover:bg-[var(--pr-button-hover)] text-[var(--pr-text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pickerMode === 'existing' ? (
              selectedChartForBlock ? (
                <div className="p-4 overflow-y-auto space-y-2">
                  <button
                    type="button"
                    onClick={() => setSelectedChartForBlock(null)}
                    className="text-xs text-[var(--pr-link)] hover:underline cursor-pointer"
                  >
                    ← Back to Charts
                  </button>
                  {selectedChartForBlock.document.blocks.length === 0 ? (
                    <p className="text-xs text-[var(--pr-text-muted)]">This chart has no blocks yet.</p>
                  ) : (
                    selectedChartForBlock.document.blocks.map((blk) => (
                      <div
                        key={blk.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--pr-heading)] truncate">
                            {blk.title || 'Untitled Block'}
                          </div>
                          <div className="text-[10px] text-[var(--pr-text-muted)] capitalize">
                            {blk.shape}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleLinkTarget(
                              'bloc_block',
                              `${selectedChartForBlock.id}::${blk.id}`,
                              `${selectedChartForBlock.title} · ${blk.title || 'Block'}`
                            )
                          }
                          className="px-2.5 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-xs font-medium cursor-pointer"
                        >
                          Link Block
                        </button>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="p-4 flex flex-col gap-3 min-h-0 overflow-hidden">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--pr-text-muted)] absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter charts by title…"
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-app-bg)] text-xs text-[var(--pr-text-primary)]"
                    />
                  </div>
                  <div className="overflow-y-auto space-y-1.5 max-h-72">
                    {filteredCharts.length === 0 ? (
                      <p className="text-xs text-[var(--pr-text-muted)] text-center py-6">
                        No charts found.
                      </p>
                    ) : (
                      filteredCharts.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)]"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--pr-heading)] truncate">
                              {c.title}
                            </div>
                            <div className="text-[10px] text-[var(--pr-text-muted)]">
                              {c.blockCount} blocks · {c.edgeCount} arrows
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.blockCount > 0 && (
                              <button
                                type="button"
                                onClick={() => void handleInspectChartBlocks(c.id)}
                                className="px-2 py-1 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-bg)] hover:bg-[var(--pr-button-hover)] text-[11px] cursor-pointer"
                              >
                                Pick Block
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleLinkTarget('bloc_chart', c.id, c.title)}
                              className="px-2.5 py-1 rounded bg-[var(--pr-accent)] text-[var(--pr-accent-fg)] text-[11px] font-medium cursor-pointer"
                            >
                              Link Chart
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )
            ) : (
              <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateLinkedChart(tpl.id)}
                    className="p-3 rounded-lg border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] hover:border-[var(--pr-accent-border)] text-left cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-[var(--pr-heading)]">{tpl.name}</div>
                    <div className="text-[11px] text-[var(--pr-text-secondary)] mt-0.5 line-clamp-2">
                      {tpl.description}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Import & Link Modal */}
      <BlocImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        folders={folders}
        parentLink={{
          entityType,
          entityId,
          label: entityLabel,
          relation: 'diagram',
        }}
        onImported={(created) => {
          setImportOpen(false);
          bumpDataRevision();
          void loadLinkedBlocs();
          navigate('bloc', {
            entityId: created.id,
            label: created.title,
            params: { chartId: created.id },
          });
        }}
        onOpenAiPrompt={() => {
          setImportOpen(false);
          setAiPromptOpen(true);
        }}
        onToast={toast}
      />

      {/* Copy AI Prompt Modal */}
      <BlocAiPromptModal
        open={aiPromptOpen}
        onClose={() => setAiPromptOpen(false)}
        initialTopic={entityLabel}
        onToast={toast}
      />
    </div>
  );
};
