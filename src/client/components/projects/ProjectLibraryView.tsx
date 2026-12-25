import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  FolderKanban,
  LayoutGrid,
  List,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { todayLocalDate } from '../../../shared/domainLogic';
import {
  combineDomainLabel,
  COMMON_AI_METHOD_SUGGESTIONS,
  COMMON_DEV_TOOL_SUGGESTIONS,
  computeProjectProgress,
  PROJECT_DOMAINS,
  PROJECT_TEMPLATES,
  SUGGESTED_DOMAIN_SUBCATEGORIES,
  type ProjectDomainId,
} from '../../../shared/projectTypes';
import {
  PROJECT_STATUSES,
  type CategoryRecord,
  type ProjectRecord,
  type ProjectStatus,
} from '../../../shared/types';
import { api } from '../../api';

export function statusColorVar(status: ProjectStatus): string {
  switch (status) {
    case 'In Progress':
      return 'var(--pr-status-progress)';
    case 'On Hold':
      return 'var(--pr-status-hold)';
    case 'Completed':
      return 'var(--pr-status-completed)';
    case 'Dropped':
      return 'var(--pr-status-dropped)';
    default:
      return 'var(--pr-status-yet)';
  }
}

interface ProjectLibraryViewProps {
  projects: ProjectRecord[];
  projectCategories: CategoryRecord[];
  onOpenProject: (project: ProjectRecord) => void;
  onRefresh: () => Promise<void>;
  onOpenCategoryManager: () => void;
  onConfirmBulkDelete: (selected: ProjectRecord[]) => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  initialSearchQuery?: string;
  initialCategoryFilter?: string;
  onFiltersChange?: (search: string, category: string) => void;
}

export const ProjectLibraryView: React.FC<ProjectLibraryViewProps> = ({
  projects,
  projectCategories,
  onOpenProject,
  onRefresh,
  onOpenCategoryManager,
  onConfirmBulkDelete,
  toast,
  initialSearchQuery = '',
  initialCategoryFilter = 'all',
  onFiltersChange,
}) => {
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState(initialCategoryFilter);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [subcategoryFilter, setSubcategoryFilter] = useState<string>('all');
  const [toolFilter, setToolFilter] = useState<string>('all');
  const [aiMethodFilter, setAiMethodFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'last_activity' | 'title' | 'target_date' | 'priority' | 'progress'>('last_activity');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showArchived, setShowArchived] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Lightweight creation modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [templateId, setTemplateId] = useState<string>('blank');
  const [newDomains, setNewDomains] = useState<ProjectDomainId[]>([]);
  const [newSubcategoryIds, setNewSubcategoryIds] = useState<string[]>([]);
  const [newCustomSubs, setNewCustomSubs] = useState<string[]>([]);
  const [customSubInput, setCustomSubInput] = useState('');
  const [newCategory, setNewCategory] = useState('Engineering');
  const [newObjective, setNewObjective] = useState('');
  const [newStatus, setNewStatus] = useState<ProjectStatus>('Yet to Start');
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [newTargetDate, setNewTargetDate] = useState('');
  const [createFolders, setCreateFolders] = useState(true);
  const [creating, setCreating] = useState(false);

  const topLevelCategories = useMemo(
    () => projectCategories.filter((c) => !c.archived && !c.parentId),
    [projectCategories]
  );

  const subcategoriesByParentId = useMemo(() => {
    const map = new Map<string, CategoryRecord[]>();
    for (const c of projectCategories) {
      if (c.archived || !c.parentId) continue;
      const list = map.get(c.parentId) || [];
      list.push(c);
      map.set(c.parentId, list);
    }
    return map;
  }, [projectCategories]);

  const availableSubcategoryFilters = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const s of p.subcategoryNames || []) set.add(s);
    }
    return Array.from(set).sort();
  }, [projects]);

  const availableToolFilters = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const t of p.toolsUsed || []) set.add(t);
    }
    return Array.from(set).sort();
  }, [projects]);

  const availableAiFilters = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const m of p.aiMethods || []) set.add(m);
    }
    return Array.from(set).sort();
  }, [projects]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (!showArchived && p.archived) return false;
      if (domainFilter === 'general') {
        if ((p.domains || []).length > 0) return false;
      } else if (domainFilter === 'multi') {
        if ((p.domains || []).length < 2) return false;
      } else if (domainFilter !== 'all') {
        if (!(p.domains || []).includes(domainFilter as ProjectDomainId)) return false;
      }

      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (subcategoryFilter !== 'all' && !(p.subcategoryNames || []).includes(subcategoryFilter)) return false;
      if (toolFilter !== 'all' && !(p.toolsUsed || []).includes(toolFilter)) return false;
      if (aiMethodFilter !== 'all' && !(p.aiMethods || []).includes(aiMethodFilter)) return false;

      if (q) {
        const hay = [
          p.title,
          p.objective,
          p.category,
          p.domainLabel || '',
          ...(p.subcategoryNames || []),
          ...(p.tags || []),
          ...(p.toolsUsed || []),
          ...(p.aiMethods || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const priRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'target_date') {
        return (a.targetDate || '9999-12-31').localeCompare(b.targetDate || '9999-12-31');
      }
      if (sortBy === 'priority') return (priRank[b.priority] || 0) - (priRank[a.priority] || 0);
      if (sortBy === 'progress') return (b.progressPercent || 0) - (a.progressPercent || 0);
      return (b.lastActivityAt || b.updatedAt || b.createdAt).localeCompare(a.lastActivityAt || a.updatedAt || a.createdAt);
    });
  }, [projects, showArchived, domainFilter, categoryFilter, statusFilter, subcategoryFilter, toolFilter, aiMethodFilter, searchQuery, sortBy]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      domainFilter !== 'all' ||
      categoryFilter !== 'all' ||
      statusFilter !== 'all' ||
      subcategoryFilter !== 'all' ||
      toolFilter !== 'all' ||
      aiMethodFilter !== 'all'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setDomainFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setSubcategoryFilter('all');
    setToolFilter('all');
    setAiMethodFilter('all');
    onFiltersChange?.('', 'all');
  };

  const applyTemplateSelection = (tplId: string) => {
    setTemplateId(tplId);
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setNewDomains(tpl.domains);
    // Pre-select matching default category records if present
    const matchedIds: string[] = [];
    const unmatchedNames: string[] = [];
    for (const subName of tpl.suggestedSubcategories) {
      const found = projectCategories.find((c) => c.parentId && c.name.toLowerCase() === subName.toLowerCase() && !c.archived);
      if (found) matchedIds.push(found.id);
      else unmatchedNames.push(subName);
    }
    setNewSubcategoryIds(matchedIds);
    setNewCustomSubs(unmatchedNames);
    if (tpl.domains.length === 1) {
      setNewCategory(
        tpl.domains[0] === 'hardware' ? 'Hardware' : tpl.domains[0] === 'software' ? 'Software' : 'Simulation'
      );
    } else if (tpl.domains.length > 1) {
      setNewCategory('Engineering');
    } else {
      setNewCategory('General');
    }
  };

  const toggleDomain = (d: ProjectDomainId) => {
    setNewDomains((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const handleCreateProject = async () => {
    if (!newTitle.trim()) {
      toast('Project name is required.', 'error');
      return;
    }
    setCreating(true);
    try {
      const catRec = projectCategories.find((c) => !c.parentId && c.name === newCategory && !c.archived);
      const created = await api.post<ProjectRecord>('/api/projects', {
        title: newTitle.trim(),
        templateId,
        domains: newDomains,
        subcategoryIds: newSubcategoryIds,
        subcategoryNames: newCustomSubs,
        category: catRec ? catRec.name : newCategory,
        categoryId: catRec ? catRec.id : null,
        objective: newObjective.trim(),
        status: newStatus,
        priority: newPriority,
        startDate: todayLocalDate(),
        targetDate: newTargetDate || null,
        createPresetFolders: createFolders,
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewObjective('');
      setNewDomains([]);
      setNewSubcategoryIds([]);
      setNewCustomSubs([]);
      setTemplateId('blank');
      await onRefresh();
      onOpenProject(created);
      toast('Project created', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create project', 'error');
    } finally {
      setCreating(false);
    }
  };

  const availableDomainSubcats = useMemo(() => {
    const items: Array<{ id: string | null; name: string; domain: ProjectDomainId }> = [];
    for (const d of newDomains) {
      const parentCat = projectCategories.find(
        (c) => !c.parentId && c.internalKey === d && !c.archived
      );
      const dbSubs = parentCat ? subcategoriesByParentId.get(parentCat.id) || [] : [];
      const seen = new Set<string>();
      for (const s of dbSubs) {
        items.push({ id: s.id, name: s.name, domain: d });
        seen.add(s.name.toLowerCase());
      }
      for (const sug of SUGGESTED_DOMAIN_SUBCATEGORIES[d]) {
        if (!seen.has(sug.toLowerCase())) {
          items.push({ id: null, name: sug, domain: d });
        }
      }
    }
    return items;
  }, [newDomains, projectCategories, subcategoriesByParentId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--pr-heading)' }}>
            Projects
          </h1>
          <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
            Adaptive engineering workspaces combining Hardware, Software, Simulation, diary logs & living reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-2.5" style={{ color: 'var(--pr-text-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                onFiltersChange?.(e.target.value, categoryFilter);
              }}
              placeholder="Search title, tag, tool..."
              className="pl-8 pr-3 py-1.5 rounded-lg text-xs border w-48"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            />
          </div>

          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            aria-label="Filter by domain"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <option value="all">All Domains</option>
            <option value="hardware">Hardware</option>
            <option value="software">Software</option>
            <option value="simulation">Simulation</option>
            <option value="multi">Multi-Domain</option>
            <option value="general">General / Unclassified</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              onFiltersChange?.(searchQuery, e.target.value);
            }}
            aria-label="Filter by category"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <option value="all">All Categories</option>
            {topLevelCategories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <option value="all">All Statuses</option>
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {availableSubcategoryFilters.length > 0 && (
            <select
              value={subcategoryFilter}
              onChange={(e) => setSubcategoryFilter(e.target.value)}
              aria-label="Filter by subcategory"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            >
              <option value="all">All Subcategories</option>
              {availableSubcategoryFilters.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
          )}

          {availableToolFilters.length > 0 && (
            <select
              value={toolFilter}
              onChange={(e) => setToolFilter(e.target.value)}
              aria-label="Filter by tool"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            >
              <option value="all">All Tools</option>
              {availableToolFilters.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}

          {availableAiFilters.length > 0 && (
            <select
              value={aiMethodFilter}
              onChange={(e) => setAiMethodFilter(e.target.value)}
              aria-label="Filter by AI method"
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{
                backgroundColor: 'var(--pr-input-bg)',
                borderColor: 'var(--pr-border)',
                color: 'var(--pr-text-primary)',
              }}
            >
              <option value="all">All AI Methods</option>
              {availableAiFilters.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort projects"
            className="px-2.5 py-1.5 rounded-lg text-xs border"
            style={{
              backgroundColor: 'var(--pr-input-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <option value="last_activity">Sort: Recent Activity</option>
            <option value="title">Sort: Title</option>
            <option value="target_date">Sort: Target Date</option>
            <option value="priority">Sort: Priority</option>
            <option value="progress">Sort: Progress</option>
          </select>

          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-secondary)',
            }}
            title={viewMode === 'grid' ? 'Switch to List View' : 'Switch to Grid View'}
          >
            {viewMode === 'grid' ? <List size={13} /> : <LayoutGrid size={13} />}
          </button>

          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
            style={{
              backgroundColor: showArchived ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
              borderColor: showArchived ? 'var(--pr-accent)' : 'var(--pr-border)',
              color: showArchived ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
            }}
          >
            <Archive size={13} /> Archived
          </button>

          <button
            type="button"
            onClick={onOpenCategoryManager}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1"
            style={{
              backgroundColor: 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            <Tag size={13} /> Categories
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds(new Set());
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1"
            style={{
              backgroundColor: selectMode ? 'var(--pr-panel-alt-bg)' : 'var(--pr-panel-bg)',
              borderColor: 'var(--pr-border)',
              color: 'var(--pr-text-primary)',
            }}
          >
            {selectMode ? 'Cancel Select' : 'Select'}
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Plus size={14} /> New Project
          </button>
        </div>
      </div>

      {selectMode && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl border"
          style={{ backgroundColor: 'var(--pr-panel-alt-bg)', borderColor: 'var(--pr-border)' }}
        >
          <span className="text-xs font-medium" style={{ color: 'var(--pr-heading)' }}>
            {selectedIds.size} project{selectedIds.size === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(filtered.map((p) => p.id)))}
              className="px-2.5 py-1 rounded-md text-xs border"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
            >
              Select All ({filtered.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2.5 py-1 rounded-md text-xs border"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
            >
              Clear
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => {
                const picked = projects.filter((p) => selectedIds.has(p.id));
                onConfirmBulkDelete(picked);
              }}
              className="px-3 py-1 rounded-md text-xs font-semibold text-white inline-flex items-center gap-1 disabled:opacity-40"
              style={{ backgroundColor: 'var(--pr-error)' }}
            >
              <Trash2 size={12} /> Move to Bin
            </button>
          </div>
        </div>
      )}

      {projects.length === 0 ? (
        <div
          className="p-6 rounded-xl border flex flex-wrap items-center justify-between gap-4"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center gap-3">
            <FolderKanban size={22} style={{ color: 'var(--pr-accent)' }} />
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                No projects yet
              </p>
              <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
                Start an engineering workspace with Hardware, Software, Simulation, or Blank templates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
          >
            <Plus size={14} /> Create First Project
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="p-5 rounded-xl border flex flex-wrap items-center justify-between gap-3"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
              No matching projects
            </p>
            <p className="text-xs" style={{ color: 'var(--pr-text-muted)' }}>
              {hasActiveFilters
                ? 'Adjust or clear active filters to view your projects.'
                : 'Only archived projects exist; enable Archived to inspect them.'}
            </p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <div
          className="rounded-xl border divide-y overflow-hidden"
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          {filtered.map((p) => {
            const prog = computeProjectProgress({
              progressMode: p.progressMode,
              manualProgress: p.manualProgress,
              milestones: p.milestones,
            });
            const nextMs = p.milestones.find((m) => !m.completed);
            const domainText = combineDomainLabel((p.domains || []) as ProjectDomainId[], p.category);
            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                style={{ borderColor: 'var(--pr-divider)' }}
                onClick={() => onOpenProject(p)}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold truncate" style={{ color: 'var(--pr-heading)' }}>
                      {p.title}
                    </span>
                    <span
                      className="text-[11px] font-semibold"
                      style={{ color: statusColorVar(p.status) }}
                    >
                      {p.status}
                    </span>
                  </div>
                  <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                    {domainText}
                    {p.subcategoryNames && p.subcategoryNames.length > 0 ? ` · ${p.subcategoryNames.join(', ')}` : ''}
                    {nextMs ? ` · Next: ${nextMs.title}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-secondary)' }}>
                  <span>{prog.percent}%</span>
                  <span>{(p.lastActivityAt || p.updatedAt || p.createdAt).slice(0, 10)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const prog = computeProjectProgress({
              progressMode: p.progressMode,
              manualProgress: p.manualProgress,
              milestones: p.milestones,
            });
            const nextMs = p.milestones.find((m) => !m.completed);
            const isSelected = selectedIds.has(p.id);
            const domainText = combineDomainLabel((p.domains || []) as ProjectDomainId[], p.category);

            return (
              <div
                key={p.id}
                onClick={() => {
                  if (selectMode) {
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(p.id)) next.delete(p.id);
                      else next.add(p.id);
                      return next;
                    });
                    return;
                  }
                  onOpenProject(p);
                }}
                className="p-4 rounded-xl border text-left transition-all cursor-pointer relative flex flex-col justify-between gap-3"
                style={{
                  backgroundColor: 'var(--pr-panel-bg)',
                  borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                }}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--pr-accent)' }}>
                        {domainText}
                      </span>
                      <h3 className="text-sm font-bold leading-snug mt-0.5 truncate" style={{ color: 'var(--pr-heading)' }}>
                        {p.title}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {selectMode && (
                        <span
                          className="w-4 h-4 rounded border flex items-center justify-center"
                          style={{
                            borderColor: isSelected ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: isSelected ? 'var(--pr-accent)' : 'transparent',
                            color: 'var(--pr-accent-fg)',
                          }}
                        >
                          {isSelected && <Check size={11} />}
                        </span>
                      )}
                      {/* Read-only status indicator */}
                      <span
                        className="text-[11px] font-semibold"
                        style={{ color: statusColorVar(p.status) }}
                      >
                        {p.status}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs line-clamp-2 min-h-[2rem]" style={{ color: 'var(--pr-text-secondary)' }}>
                    {p.objective || 'No objective recorded yet.'}
                  </p>
                </div>

                <div className="pt-2 border-t space-y-1 text-[11px]" style={{ borderColor: 'var(--pr-divider)', color: 'var(--pr-text-muted)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {p.category}
                      {p.subcategoryNames && p.subcategoryNames.length > 0 ? ` · ${p.subcategoryNames.slice(0, 2).join(', ')}` : ''}
                    </span>
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--pr-text-primary)' }}>
                      {prog.percent}% ({prog.completedCount}/{prog.totalCount} ms)
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{nextMs ? `Next: ${nextMs.title}` : p.currentStage}</span>
                    <span className="font-mono-tabular shrink-0">
                      {(p.lastActivityAt || p.updatedAt || p.createdAt).slice(0, 10)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lightweight Adaptive Creation Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div
            className="w-full max-w-2xl rounded-xl border p-5 space-y-4 my-6"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
                  New Adaptive Project
                </h2>
                <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                  Start lightweight — switch or add engineering domains anytime without losing data.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded hover:bg-black/10"
                style={{ color: 'var(--pr-text-muted)' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Starter Template
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PROJECT_TEMPLATES.map((tpl) => {
                    const active = templateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyTemplateSelection(tpl.id)}
                        className="p-2.5 rounded-lg border text-left"
                        style={{
                          borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                          backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        }}
                      >
                        <div className="text-xs font-semibold" style={{ color: active ? 'var(--pr-accent)' : 'var(--pr-heading)' }}>
                          {tpl.name}
                        </div>
                        <div className="text-[10px] line-clamp-2 mt-0.5" style={{ color: 'var(--pr-text-muted)' }}>
                          {tpl.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Project Name *
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Custom Voice Wake-Word Assistant or BLDC Motor Controller"
                  className="w-full px-3 py-2 rounded-lg text-sm border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Engineering Domains (Optional · Combine Any)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {PROJECT_DOMAINS.map((dom) => {
                    const checked = newDomains.includes(dom.id);
                    return (
                      <button
                        key={dom.id}
                        type="button"
                        onClick={() => toggleDomain(dom.id)}
                        className="p-2.5 rounded-lg border text-left flex items-start gap-2"
                        style={{
                          borderColor: checked ? 'var(--pr-accent)' : 'var(--pr-border)',
                          backgroundColor: checked ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        }}
                      >
                        <span
                          className="mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0"
                          style={{
                            borderColor: checked ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: checked ? 'var(--pr-accent)' : 'transparent',
                            color: 'var(--pr-accent-fg)',
                          }}
                        >
                          {checked && <Check size={11} />}
                        </span>
                        <div>
                          <div className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                            {dom.label}
                          </div>
                          <div className="text-[10px]" style={{ color: 'var(--pr-text-muted)' }}>
                            {dom.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] mt-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Active classification: <strong style={{ color: 'var(--pr-heading)' }}>{combineDomainLabel(newDomains, newCategory)}</strong>
                </p>
              </div>

              {availableDomainSubcats.length > 0 && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Subcategories (Multi-Select)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {availableDomainSubcats.map((sub) => {
                      const active = sub.id
                        ? newSubcategoryIds.includes(sub.id)
                        : newCustomSubs.includes(sub.name);
                      return (
                        <button
                          key={`${sub.domain}-${sub.name}`}
                          type="button"
                          onClick={() => {
                            if (sub.id) {
                              setNewSubcategoryIds((prev) =>
                                prev.includes(sub.id!) ? prev.filter((x) => x !== sub.id) : [...prev, sub.id!]
                              );
                            } else {
                              setNewCustomSubs((prev) =>
                                prev.includes(sub.name) ? prev.filter((x) => x !== sub.name) : [...prev, sub.name]
                              );
                            }
                          }}
                          className="px-2.5 py-1 rounded-md text-xs border"
                          style={{
                            borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                            backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                            color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                          }}
                        >
                          {sub.name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2 mt-2">
                    <input
                      type="text"
                      value={customSubInput}
                      onChange={(e) => setCustomSubInput(e.target.value)}
                      placeholder="Add custom subcategory..."
                      className="flex-1 px-2.5 py-1 rounded-md text-xs border"
                      style={{
                        backgroundColor: 'var(--pr-input-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = customSubInput.trim();
                        if (!v) return;
                        if (!newCustomSubs.includes(v)) setNewCustomSubs((p) => [...p, v]);
                        setCustomSubInput('');
                      }}
                      className="px-2.5 py-1 rounded-md text-xs border"
                      style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                    style={{
                      backgroundColor: 'var(--pr-input-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    {topLevelCategories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Status
                  </label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as ProjectStatus)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                    style={{
                      backgroundColor: 'var(--pr-input-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    {PROJECT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Priority
                  </label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as 'low' | 'medium' | 'high')}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                    style={{
                      backgroundColor: 'var(--pr-input-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={newTargetDate}
                    onChange={(e) => setNewTargetDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                    style={{
                      backgroundColor: 'var(--pr-input-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Short Objective (Optional)
                </label>
                <textarea
                  value={newObjective}
                  onChange={(e) => setNewObjective(e.target.value)}
                  rows={2}
                  placeholder="What are you building, proving, or investigating?"
                  className="w-full px-3 py-2 rounded-lg text-xs border"
                  style={{
                    backgroundColor: 'var(--pr-input-bg)',
                    borderColor: 'var(--pr-border)',
                    color: 'var(--pr-text-primary)',
                  }}
                />
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={createFolders}
                  onChange={(e) => setCreateFolders(e.target.checked)}
                />
                Initialize recommended engineering folders inside project files (e.g. Design, Code, Datasets, Test Results)
              </label>

              <p className="text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
                Dev tools ({COMMON_DEV_TOOL_SUGGESTIONS.slice(0, 4).join(', ')}…) and AI methods ({COMMON_AI_METHOD_SUGGESTIONS.slice(0, 3).join(', ')}…) can be tagged anytime inside Project Settings.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creating || !newTitle.trim()}
                onClick={handleCreateProject}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
              >
                {creating ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
