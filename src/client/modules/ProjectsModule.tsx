import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  GitBranch,
  LineChart,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { formatCurrency } from '../../shared/domainLogic';
import {
  combineDomainLabel,
  COMMON_AI_METHOD_SUGGESTIONS,
  COMMON_DEV_TOOL_SUGGESTIONS,
  computeProjectProgress,
  getAdaptiveProjectSections,
  mergeDomainSpecs,
  mergeOverviewData,
  normalizeProjectSectionId,
  PROJECT_DOMAINS,
  SUGGESTED_DOMAIN_SUBCATEGORIES,
  type ProjectActivityEvent,
  type ProjectDomainId,
  type ProjectExperiment,
  type ProjectFinanceSummary,
  type ProjectJournalEntry,
  type ProjectReportSectionRecord,
  type ProjectReportSnapshot,
  type ProjectResourceLink,
  type ProjectSectionConfig,
  type ProjectSectionId,
  type ProjectTestResult,
  type ProjectTimeSummary,
  type ProjectVersion,
} from '../../shared/projectTypes';
import {
  PROJECT_STATUSES,
  type FinancialTransaction,
  type InventoryAllocationSummary,
  type InventoryItem,
  type InventoryProjectAllocation,
  type InventoryToolbox,
  type MoneyAccount,
  type ProjectRecord,
  type ProjectStatus,
} from '../../shared/types';
import { api } from '../api';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { ProjectDomainWorkspaces } from '../components/projects/ProjectDomainWorkspaces';
import { ProjectFilesLinksSection } from '../components/projects/ProjectFilesLinksSection';
import { ProjectJournalSection } from '../components/projects/ProjectJournalSection';
import { ProjectLibraryView, statusColorVar } from '../components/projects/ProjectLibraryView';
import { ProjectMilestonesSessionsSection } from '../components/projects/ProjectMilestonesSessionsSection';
import { ProjectOverviewSection } from '../components/projects/ProjectOverviewSection';
import { ProjectReportSection } from '../components/projects/ProjectReportSection';
import { ProjectResourcesExpensesSection } from '../components/projects/ProjectResourcesExpensesSection';
import { BlocLinkPickerWidget } from '../components/bloc/BlocLinkPickerWidget';
import { useProcurator } from '../context/ProcuratorContext';

interface WorkspaceBundleResponse {
  project: ProjectRecord;
  journal: ProjectJournalEntry[];
  resources: ProjectResourceLink[];
  allocations?: InventoryProjectAllocation[];
  allocationSummary?: InventoryAllocationSummary;
  experiments: ProjectExperiment[];
  tests: ProjectTestResult[];
  versions: ProjectVersion[];
  reportSections: ProjectReportSectionRecord[];
  reportSnapshots: ProjectReportSnapshot[];
  activityEvents: ProjectActivityEvent[];
  files: Array<{
    id: string;
    displayName: string;
    mimeType: string;
    sizeBytes: number;
    folderId: string | null;
    relativePath?: string;
    createdAt: string;
  }>;
  finance: ProjectFinanceSummary;
  time: ProjectTimeSummary;
  domainDataPresence: Partial<Record<'hardware' | 'software' | 'aiml' | 'simulation', boolean>>;
}

function sectionIcon(id: ProjectSectionId) {
  switch (id) {
    case 'overview':
      return <Target size={14} />;
    case 'journal':
      return <BookOpen size={14} />;
    case 'milestones':
      return <Check size={14} />;
    case 'hardware':
      return <Cpu size={14} />;
    case 'software':
      return <GitBranch size={14} />;
    case 'aiml':
      return <Sparkles size={14} />;
    case 'simulation':
      return <LineChart size={14} />;
    case 'resources':
      return <Wrench size={14} />;
    case 'files':
      return <FolderOpen size={14} />;
    case 'report':
      return <FileText size={14} />;
  }
}

export const ProjectsModule: React.FC = () => {
  const {
    activeEntityId,
    currentLocation,
    navigate,
    updateCurrentLocation,
    preferences,
    getCategoriesForScope,
    dataRevision,
    bumpDataRevision,
    refreshActiveSession,
    confirmDeletion,
    toast,
  } = useProcurator();

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [toolboxes, setToolboxes] = useState<InventoryToolbox[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(activeEntityId);
  const [activeSection, setActiveSection] = useState<ProjectSectionId>(
    normalizeProjectSectionId(currentLocation.params?.section)
  );
  const [bundle, setBundle] = useState<WorkspaceBundleResponse | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [navCollapsed, setNavCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [customizeNavOpen, setCustomizeNavOpen] = useState(false);
  const [manageCatsOpen, setManageCatsOpen] = useState(false);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const [deleteDisposition, setDeleteDisposition] = useState<'return' | 'transfer' | 'retain_archived' | 'consume'>('return');
  const [deleteTargetToolboxId, setDeleteTargetToolboxId] = useState<string>('__original__');
  const [deleteTargetProjectId, setDeleteTargetProjectId] = useState<string>('');

  // Project Settings Modal (status is editable ONLY here)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState<{
    title: string;
    category: string;
    status: ProjectStatus;
    priority: 'low' | 'medium' | 'high';
    currentStage: string;
    startDate: string;
    targetDate: string;
    domains: ProjectDomainId[];
    subcategoryIds: string[];
    customSubNames: string[];
    tagsText: string;
    toolsUsed: string[];
    customTool: string;
    aiMethods: string[];
    archived: boolean;
  } | null>(null);

  const projectCategories = useMemo(
    () => getCategoriesForScope('project', { includeArchived: true }),
    [getCategoriesForScope]
  );

  const loadLibrary = useCallback(async () => {
    try {
      const [projs, inv, tbs, accs] = await Promise.all([
        api.get<ProjectRecord[]>('/api/projects?includeArchived=true'),
        api.get<InventoryItem[]>('/api/inventory'),
        api.get<InventoryToolbox[]>('/api/inventory/toolboxes'),
        api.get<MoneyAccount[]>('/api/money/accounts'),
      ]);
      setProjects(projs);
      setInventory(inv);
      setToolboxes(tbs);
      setAccounts(accs.filter((a) => !a.archived));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load projects', 'error');
    }
  }, [toast]);

  const loadWorkspace = useCallback(
    async (projectId: string) => {
      setLoadingWorkspace(true);
      try {
        const res = await api.get<WorkspaceBundleResponse>(`/api/projects/${projectId}/workspace`);
        setBundle(res);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to load project workspace', 'error');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary, dataRevision]);

  useEffect(() => {
    if (selectedId) {
      void loadWorkspace(selectedId);
    } else {
      setBundle(null);
    }
  }, [selectedId, dataRevision, loadWorkspace]);

  useEffect(() => {
    if (currentLocation.moduleId !== 'projects') return;
    setSelectedId(currentLocation.entityId ?? null);
    setActiveSection(normalizeProjectSectionId(currentLocation.params?.section));
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.entityId, currentLocation.params]);

  const selectedProject = useMemo(() => {
    if (bundle?.project && bundle.project.id === selectedId) return bundle.project;
    return projects.find((p) => p.id === selectedId) || null;
  }, [bundle, projects, selectedId]);

  const adaptiveSections = useMemo(() => {
    if (!selectedProject) return [];
    const specs = mergeDomainSpecs(selectedProject.domainSpecs);
    const aiExpCount = (bundle?.experiments || []).filter((e) => e.domain === 'aiml').length;
    return getAdaptiveProjectSections({
      domains: (selectedProject.domains || []) as ProjectDomainId[],
      subcategories: selectedProject.subcategoryNames || [],
      tags: selectedProject.tags || [],
      aiMethods: selectedProject.aiMethods || [],
      specs,
      sectionConfig: selectedProject.sectionConfig as Partial<ProjectSectionConfig> | undefined,
      domainDataPresence: bundle?.domainDataPresence,
      aimlExperimentCount: aiExpCount,
    });
  }, [selectedProject, bundle]);

  const visibleSections = useMemo(
    () => adaptiveSections.filter((s) => !s.hiddenByUser),
    [adaptiveSections]
  );

  // Ensure activeSection stays valid when adaptive domains change
  useEffect(() => {
    if (!selectedProject || visibleSections.length === 0) return;
    if (!visibleSections.some((s) => s.id === activeSection)) {
      setActiveSection('overview');
    }
  }, [selectedProject, visibleSections, activeSection]);

  // Publish structured location breadcrumbs
  useEffect(() => {
    if (currentLocation.moduleId !== 'projects') return;
    const crumbs: Array<{
      id: string;
      label: string;
      moduleId: 'home' | 'projects';
      entityId?: string | null;
      params?: Record<string, string | null | undefined>;
    }> = [
      { id: 'home', label: 'Home', moduleId: 'home' },
      { id: 'projects', label: 'Projects', moduleId: 'projects' },
    ];
    if (selectedProject) {
      crumbs.push({
        id: `proj-${selectedProject.id}`,
        label: selectedProject.title,
        moduleId: 'projects',
        entityId: selectedProject.id,
        params: { section: 'overview' },
      });
      const secMeta = adaptiveSections.find((s) => s.id === activeSection);
      if (secMeta && activeSection !== 'overview') {
        crumbs.push({
          id: `proj-sec-${activeSection}`,
          label: secMeta.label,
          moduleId: 'projects',
          entityId: selectedProject.id,
          params: { section: activeSection },
        });
      }
    }
    updateCurrentLocation({
      label: selectedProject
        ? activeSection === 'overview'
          ? selectedProject.title
          : `${selectedProject.title} · ${adaptiveSections.find((s) => s.id === activeSection)?.label || activeSection}`
        : 'Projects',
      breadcrumbs: crumbs,
    });
  }, [currentLocation.moduleId, selectedProject, activeSection, adaptiveSections, updateCurrentLocation]);

  const refreshAll = useCallback(async () => {
    await loadLibrary();
    if (selectedId) await loadWorkspace(selectedId);
    bumpDataRevision();
  }, [loadLibrary, loadWorkspace, selectedId, bumpDataRevision]);

  const openProject = (proj: ProjectRecord, section: ProjectSectionId = 'overview') => {
    setSelectedId(proj.id);
    setActiveSection(section);
    navigate('projects', { entityId: proj.id, params: { section } });
  };

  const selectSection = (section: ProjectSectionId) => {
    if (!selectedProject) return;
    setActiveSection(section);
    navigate('projects', { entityId: selectedProject.id, params: { section } });
  };

  const startProjectTimer = async (title: string) => {
    if (!selectedProject) return;
    try {
      await api.post('/api/sessions/start', {
        title,
        subtitle: combineDomainLabel((selectedProject.domains || []) as ProjectDomainId[], selectedProject.category),
        category: 'Project',
        trackedWorkKind: 'project',
        activityCategoryId: 'act-cat-project',
        projectId: selectedProject.id,
      });
      await refreshActiveSession();
      toast('Project timer started', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to start timer', 'error');
    }
  };

  const openSettingsModal = () => {
    if (!selectedProject) return;
    const knownSubIds = new Set(projectCategories.filter((c) => c.parentId).map((c) => c.id));
    const subIds = (selectedProject.subcategoryIds || []).filter((id) => knownSubIds.has(id));
    const customNames = (selectedProject.subcategoryNames || []).filter(
      (name) => !projectCategories.some((c) => subIds.includes(c.id) && c.name.toLowerCase() === name.toLowerCase())
    );
    setSettingsForm({
      title: selectedProject.title,
      category: selectedProject.category,
      status: selectedProject.status,
      priority: selectedProject.priority,
      currentStage: selectedProject.currentStage,
      startDate: selectedProject.startDate || '',
      targetDate: selectedProject.targetDate || '',
      domains: [...(selectedProject.domains || [])] as ProjectDomainId[],
      subcategoryIds: subIds,
      customSubNames: customNames,
      tagsText: (selectedProject.tags || []).join(', '),
      toolsUsed: [...(selectedProject.toolsUsed || [])],
      customTool: '',
      aiMethods: [...(selectedProject.aiMethods || [])],
      archived: Boolean(selectedProject.archived),
    });
    setSettingsOpen(true);
  };

  const saveProjectSettings = async () => {
    if (!selectedProject || !settingsForm) return;
    if (!settingsForm.title.trim()) {
      toast('Project title is required.', 'error');
      return;
    }
    try {
      const catRec = projectCategories.find((c) => !c.parentId && c.name === settingsForm.category && !c.archived);
      await api.put(`/api/projects/${selectedProject.id}`, {
        title: settingsForm.title.trim(),
        category: settingsForm.category,
        categoryId: catRec ? catRec.id : null,
        status: settingsForm.status,
        priority: settingsForm.priority,
        currentStage: settingsForm.currentStage,
        startDate: settingsForm.startDate || null,
        targetDate: settingsForm.targetDate || null,
        domains: settingsForm.domains,
        subcategoryIds: settingsForm.subcategoryIds,
        subcategoryNames: settingsForm.customSubNames,
        tags: settingsForm.tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        toolsUsed: settingsForm.toolsUsed,
        aiMethods: settingsForm.aiMethods,
        archived: settingsForm.archived,
      });
      setSettingsOpen(false);
      await refreshAll();
      toast('Project settings updated', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    }
  };

  const updateSectionConfig = async (nextConfig: Partial<ProjectSectionConfig>) => {
    if (!selectedProject) return;
    const merged: ProjectSectionConfig = {
      order: (selectedProject.sectionConfig?.order as ProjectSectionId[]) || [],
      hidden: (selectedProject.sectionConfig?.hidden as ProjectSectionId[]) || [],
      collapsed: Boolean(selectedProject.sectionConfig?.collapsed),
      showFormerDomains: Boolean(selectedProject.sectionConfig?.showFormerDomains),
      ...nextConfig,
    };
    await api.put(`/api/projects/${selectedProject.id}`, { sectionConfig: merged });
    await refreshAll();
  };

  const handleBulkDelete = async (picked: ProjectRecord[]) => {
    if (picked.length === 0) return;
    const result = await confirmDeletion({
      title: `Move ${picked.length} Project${picked.length === 1 ? '' : 's'} to Recycle Bin?`,
      items: picked.map((p) => ({ name: p.title, kind: p.category || 'Project' })),
      consequences: [
        'Selected projects and their diary/report views move to Settings → Recycle Bin.',
        'Linked financial transactions in Money Manager remain intact.',
      ],
      allowSoftDelete: true,
      allowPermanentDelete: false,
      defaultMode: 'soft',
    });
    if (result === 'cancel') return;
    for (const proj of picked) {
      await api.del(`/api/projects/${proj.id}`);
    }
    await refreshAll();
    toast(`Moved ${picked.length} project(s) to Recycle Bin`, 'info');
  };

  // --- LIBRARY GRID VIEW ---
  if (!selectedProject) {
    return (
      <div className="space-y-4">
        <ProjectLibraryView
          projects={projects}
          projectCategories={projectCategories}
          onOpenProject={(proj) => openProject(proj, 'overview')}
          onRefresh={refreshAll}
          onOpenCategoryManager={() => setManageCatsOpen(true)}
          onConfirmBulkDelete={handleBulkDelete}
          toast={toast}
          initialSearchQuery={
            typeof currentLocation.filterState?.searchQuery === 'string'
              ? currentLocation.filterState.searchQuery
              : ''
          }
          initialCategoryFilter={
            typeof currentLocation.filterState?.categoryFilter === 'string'
              ? currentLocation.filterState.categoryFilter
              : 'all'
          }
          onFiltersChange={(searchQuery, categoryFilter) => {
            if (currentLocation.moduleId === 'projects' && !currentLocation.entityId) {
              updateCurrentLocation({ filterState: { searchQuery, categoryFilter } });
            }
          }}
        />
        <CategoryManagerModal
          open={manageCatsOpen}
          onClose={() => setManageCatsOpen(false)}
          initialScope="project"
          lockScope
        />
      </div>
    );
  }

  // --- ADAPTIVE PROJECT WORKSPACE VIEW ---
  const prog = computeProjectProgress({
    progressMode: selectedProject.progressMode,
    manualProgress: selectedProject.manualProgress,
    milestones: selectedProject.milestones,
  });
  const overview = mergeOverviewData(selectedProject.overview, selectedProject.ideasProblems);
  const nextMilestone = selectedProject.milestones.find((m) => !m.completed);
  const domainText = combineDomainLabel((selectedProject.domains || []) as ProjectDomainId[], selectedProject.category);

  return (
    <div className="space-y-4 w-full">
      {/* Document Header Strip */}
      <div
        className="p-4 rounded-xl border space-y-3"
        style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--pr-text-muted)' }}>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  navigate('projects');
                }}
                className="inline-flex items-center gap-1 hover:underline font-medium"
                style={{ color: 'var(--pr-accent)' }}
              >
                <ArrowLeft size={12} /> All Projects
              </button>
              <span>·</span>
              <span className="font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-accent)' }}>
                {domainText}
              </span>
              {selectedProject.subcategoryNames && selectedProject.subcategoryNames.length > 0 && (
                <>
                  <span>·</span>
                  <span>{selectedProject.subcategoryNames.join(', ')}</span>
                </>
              )}
              <span>·</span>
              <span>Stage: {selectedProject.currentStage}</span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-xl font-bold truncate" style={{ color: 'var(--pr-heading)' }}>
                {selectedProject.title}
              </h1>
              {/* Read-only Status (editable strictly in Project Settings gear) */}
              <span
                className="text-xs font-bold uppercase tracking-wider"
                style={{ color: statusColorVar(selectedProject.status) }}
              >
                {selectedProject.status}
              </span>
              {selectedProject.archived && (
                <span className="text-[11px] font-mono uppercase" style={{ color: 'var(--pr-text-muted)' }}>
                  [Archived]
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono-tabular" style={{ color: 'var(--pr-text-muted)' }}>
              <span>Progress: {prog.percent}%</span>
              <span>Start: {selectedProject.startDate || 'Not set'}</span>
              <span>Target: {selectedProject.targetDate || 'Not set'}</span>
              {(selectedProject.toolsUsed || []).length > 0 && (
                <span>Tools: {selectedProject.toolsUsed!.join(', ')}</span>
              )}
            </div>
          </div>

          {/* Quick Actions & Settings Gear */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => selectSection('journal')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Plus size={12} /> Log
            </button>
            <button
              type="button"
              onClick={() => selectSection('milestones')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Plus size={12} /> Milestone
            </button>
            <button
              type="button"
              onClick={() => selectSection('resources')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <Plus size={12} /> Resource
            </button>
            <button
              type="button"
              onClick={() => void startProjectTimer(`${selectedProject.title} · Engineering`)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
            >
              <Play size={12} /> Start Timer
            </button>
            <button
              type="button"
              onClick={() => selectSection('report')}
              className="px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
            >
              <FileText size={12} /> Report
            </button>
            <button
              type="button"
              onClick={() => setRightPanelOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg text-xs border"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              title="Toggle Right Summary Panel"
            >
              {rightPanelOpen ? 'Hide Summary' : 'Show Summary'}
            </button>
            <button
              type="button"
              onClick={openSettingsModal}
              aria-label="Project Settings"
              className="p-2 rounded-lg border"
              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-heading)' }}
              title="Project Settings (Edit Status, Domains & Metadata)"
            >
              <Settings size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Responsive Document Shell: Section Nav + Workspace + Collapsible Summary Rail */}
      <div className="flex flex-col lg:flex-row gap-4 items-start w-full">
        {/* Adaptive Left Section Sidebar */}
        <aside
          className={`shrink-0 rounded-xl border p-2.5 space-y-1 transition-all ${
            navCollapsed ? 'lg:w-14 w-full' : 'lg:w-56 w-full'
          }`}
          style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
        >
          <div className="flex items-center justify-between px-1.5 pb-1.5 border-b" style={{ borderColor: 'var(--pr-divider)' }}>
            {!navCollapsed && (
              <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                Workspace
              </span>
            )}
            <div className="flex items-center gap-1">
              {!navCollapsed && (
                <button
                  type="button"
                  onClick={() => setCustomizeNavOpen((v) => !v)}
                  className="p-1 rounded hover:bg-black/10"
                  title="Customize Sections"
                  style={{ color: customizeNavOpen ? 'var(--pr-accent)' : 'var(--pr-text-muted)' }}
                >
                  <Sliders size={12} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setNavCollapsed((v) => !v)}
                className="p-1 rounded hover:bg-black/10"
                title={navCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
                style={{ color: 'var(--pr-text-muted)' }}
              >
                {navCollapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
              </button>
            </div>
          </div>

          <nav className="space-y-1">
            {visibleSections.map((sec) => {
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => selectSection(sec.id)}
                  className="w-full px-2.5 py-2 rounded-lg text-xs font-medium flex items-center gap-2 text-left transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                    color: active ? 'var(--pr-accent)' : 'var(--pr-text-primary)',
                  }}
                  title={sec.label}
                >
                  <span className="shrink-0">{sectionIcon(sec.id)}</span>
                  {!navCollapsed && (
                    <span className="truncate flex-1">
                      {sec.label}
                      {sec.formerDomainWithData ? ' (archived)' : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {customizeNavOpen && !navCollapsed && (
            <div className="pt-2 mt-2 border-t space-y-2 text-[11px]" style={{ borderColor: 'var(--pr-divider)' }}>
              <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={Boolean(selectedProject.sectionConfig?.showFormerDomains)}
                  onChange={(e) => void updateSectionConfig({ showFormerDomains: e.target.checked })}
                />
                Show former domain data
              </label>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {adaptiveSections.map((sec, idx) => (
                  <div key={sec.id} className="flex items-center justify-between gap-1">
                    <span className="truncate" style={{ color: sec.hiddenByUser ? 'var(--pr-text-muted)' : 'var(--pr-heading)' }}>
                      {sec.label}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          const ids = adaptiveSections.map((x) => x.id);
                          const tmp = ids[idx - 1];
                          ids[idx - 1] = ids[idx];
                          ids[idx] = tmp;
                          void updateSectionConfig({ order: ids });
                        }}
                        className="p-0.5 disabled:opacity-30"
                      >
                        <ArrowUp size={10} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === adaptiveSections.length - 1}
                        onClick={() => {
                          const ids = adaptiveSections.map((x) => x.id);
                          const tmp = ids[idx + 1];
                          ids[idx + 1] = ids[idx];
                          ids[idx] = tmp;
                          void updateSectionConfig({ order: ids });
                        }}
                        className="p-0.5 disabled:opacity-30"
                      >
                        <ArrowDown size={10} />
                      </button>
                      {sec.id !== 'overview' && (
                        <button
                          type="button"
                          onClick={() => {
                            const curHidden = new Set(
                              (selectedProject.sectionConfig?.hidden || []) as ProjectSectionId[]
                            );
                            if (curHidden.has(sec.id)) curHidden.delete(sec.id);
                            else curHidden.add(sec.id);
                            void updateSectionConfig({ hidden: Array.from(curHidden) });
                          }}
                          className="p-0.5"
                          title={sec.hiddenByUser ? 'Show Section' : 'Hide Section'}
                        >
                          {sec.hiddenByUser ? <EyeOff size={10} /> : <Eye size={10} />}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  void updateSectionConfig({
                    order: [],
                    hidden: [],
                    showFormerDomains: false,
                  })
                }
                className="w-full py-1 rounded border inline-flex items-center justify-center gap-1"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                <RotateCcw size={10} /> Reset Defaults
              </button>
            </div>
          )}
        </aside>

        {/* Central Active Section Content */}
        <main className="flex-1 min-w-0 w-full">
          {loadingWorkspace && !bundle ? (
            <div className="p-6 rounded-xl border text-xs" style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-muted)' }}>
              Loading adaptive workspace…
            </div>
          ) : (
            <>
              {activeSection === 'overview' && (
                <ProjectOverviewSection
                  project={selectedProject}
                  finance={
                    bundle?.finance || {
                      estimatedBudgetPaise: selectedProject.estimatedBudgetPaise || 0,
                      plannedBomPaise: 0,
                      actualSpentPaise: 0,
                      reimbursablePaise: 0,
                      variancePaise: 0,
                      linkedTransactions: [],
                    }
                  }
                  time={
                    bundle?.time || {
                      totalTrackedMinutes: 0,
                      sessionCount: 0,
                      byDomainMinutes: {},
                      recentSessions: [],
                    }
                  }
                  recentJournal={bundle?.journal || []}
                  onRefresh={refreshAll}
                  onJumpSection={(s) => selectSection(normalizeProjectSectionId(s))}
                  toast={toast}
                />
              )}
              {activeSection === 'overview' && (
                <BlocLinkPickerWidget
                  entityType="project"
                  entityId={selectedProject.id}
                  entityLabel={selectedProject.title}
                  compact
                  className="mt-4"
                />
              )}

              {activeSection === 'journal' && (
                <ProjectJournalSection
                  project={selectedProject}
                  entries={bundle?.journal || []}
                  activityEvents={bundle?.activityEvents || []}
                  projectFiles={bundle?.files || []}
                  onRefresh={refreshAll}
                  toast={toast}
                />
              )}

              {activeSection === 'milestones' && (
                <ProjectMilestonesSessionsSection
                  project={selectedProject}
                  time={
                    bundle?.time || {
                      totalTrackedMinutes: 0,
                      sessionCount: 0,
                      byDomainMinutes: {},
                      recentSessions: [],
                    }
                  }
                  onRefresh={refreshAll}
                  onStartTimer={startProjectTimer}
                  toast={toast}
                />
              )}

              {(activeSection === 'hardware' ||
                activeSection === 'software' ||
                activeSection === 'aiml' ||
                activeSection === 'simulation') && (
                <ProjectDomainWorkspaces
                  section={activeSection}
                  project={selectedProject}
                  experiments={bundle?.experiments || []}
                  tests={bundle?.tests || []}
                  versions={bundle?.versions || []}
                  onRefresh={refreshAll}
                  toast={toast}
                />
              )}

              {activeSection === 'resources' && (
                <ProjectResourcesExpensesSection
                  project={selectedProject}
                  projects={projects}
                  resources={bundle?.resources || []}
                  allocations={bundle?.allocations || []}
                  allocationSummary={bundle?.allocationSummary}
                  finance={
                    bundle?.finance || {
                      estimatedBudgetPaise: selectedProject.estimatedBudgetPaise || 0,
                      plannedBomPaise: 0,
                      actualSpentPaise: 0,
                      reimbursablePaise: 0,
                      variancePaise: 0,
                      linkedTransactions: [],
                    }
                  }
                  inventory={inventory}
                  toolboxes={toolboxes}
                  accounts={accounts}
                  onRefresh={refreshAll}
                  toast={toast}
                />
              )}

              {activeSection === 'files' && (
                <div className="space-y-4">
                  <BlocLinkPickerWidget
                    entityType="project"
                    entityId={selectedProject.id}
                    entityLabel={selectedProject.title}
                    compact
                  />
                  <ProjectFilesLinksSection project={selectedProject} onRefresh={refreshAll} toast={toast} />
                </div>
              )}

              {activeSection === 'report' && (
                <ProjectReportSection
                  project={selectedProject}
                  reportSections={bundle?.reportSections || []}
                  snapshots={bundle?.reportSnapshots || []}
                  onRefresh={refreshAll}
                  toast={toast}
                />
              )}
            </>
          )}
        </main>

        {/* Collapsible Right Summary Rail */}
        {rightPanelOpen && (
          <aside
            className="w-full lg:w-64 shrink-0 rounded-xl border p-4 space-y-4"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Current State
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-text-primary)' }}>
                {overview.currentState || 'Not recorded yet.'}
              </p>
            </div>

            <div className="pt-3 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
              <div className="text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Immediate Next Step
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--pr-heading)' }}>
                {overview.nextAction || (nextMilestone ? `Finish milestone: ${nextMilestone.title}` : 'Define next action in Overview.')}
              </p>
            </div>

            <div className="pt-3 border-t space-y-1.5 text-xs font-mono-tabular" style={{ borderColor: 'var(--pr-divider)' }}>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-muted)' }}>Time Logged</span>
                <span style={{ color: 'var(--pr-heading)' }}>
                  {Math.floor((bundle?.time.totalTrackedMinutes || 0) / 60)}h {(bundle?.time.totalTrackedMinutes || 0) % 60}m
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-muted)' }}>Actual Spend</span>
                <span style={{ color: 'var(--pr-heading)' }}>
                  {formatCurrency(bundle?.finance.actualSpentPaise || 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-muted)' }}>Journal Entries</span>
                <span style={{ color: 'var(--pr-heading)' }}>{bundle?.journal.length || 0}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-muted)' }}>Tests / Runs</span>
                <span style={{ color: 'var(--pr-heading)' }}>
                  {(bundle?.tests.length || 0) + (bundle?.experiments.length || 0)}
                </span>
              </div>
            </div>

            {(selectedProject.tags || []).length > 0 && (
              <div className="pt-3 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
                <div className="text-[11px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Tags
                </div>
                <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  {selectedProject.tags!.join(' · ')}
                </p>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Project Settings Modal (ONLY place where ProjectStatus is editable) */}
      {settingsOpen && settingsForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div
            className="w-full max-w-2xl rounded-xl border p-5 space-y-4 my-6"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold" style={{ color: 'var(--pr-heading)' }}>
                Project Settings & Classification
              </h2>
              <button type="button" onClick={() => setSettingsOpen(false)} style={{ color: 'var(--pr-text-muted)' }}>
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Title
                </label>
                <input
                  type="text"
                  value={settingsForm.title}
                  onChange={(e) => setSettingsForm({ ...settingsForm, title: e.target.value })}
                  className="w-full px-3 py-1.5 rounded-lg text-sm border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Official Project Status
                </label>
                <select
                  value={settingsForm.status}
                  onChange={(e) => setSettingsForm({ ...settingsForm, status: e.target.value as ProjectStatus })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {PROJECT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Category
                </label>
                <select
                  value={settingsForm.category}
                  onChange={(e) => setSettingsForm({ ...settingsForm, category: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  {projectCategories
                    .filter((c) => !c.archived && !c.parentId)
                    .map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Priority
                </label>
                <select
                  value={settingsForm.priority}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, priority: e.target.value as 'low' | 'medium' | 'high' })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Current Stage
                </label>
                <input
                  type="text"
                  value={settingsForm.currentStage}
                  onChange={(e) => setSettingsForm({ ...settingsForm, currentStage: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Start Date
                </label>
                <input
                  type="date"
                  value={settingsForm.startDate}
                  onChange={(e) => setSettingsForm({ ...settingsForm, startDate: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Target Date
                </label>
                <input
                  type="date"
                  value={settingsForm.targetDate}
                  onChange={(e) => setSettingsForm({ ...settingsForm, targetDate: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
            </div>

            {/* Domain Switching (zero data deletion!) */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                Active Domains (Disabling a domain hides its tab without deleting any recorded data)
              </label>
              <div className="flex flex-wrap gap-2">
                {PROJECT_DOMAINS.map((d) => {
                  const active = settingsForm.domains.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        setSettingsForm({
                          ...settingsForm,
                          domains: active
                            ? settingsForm.domains.filter((x) => x !== d.id)
                            : [...settingsForm.domains, d.id],
                        })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold border"
                      style={{
                        borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Subcategories for active domains */}
            {settingsForm.domains.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Subcategories
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {settingsForm.domains.flatMap((d) => {
                    const parent = projectCategories.find((c) => !c.parentId && c.internalKey === d && !c.archived);
                    const dbSubs = parent ? projectCategories.filter((c) => c.parentId === parent.id && !c.archived) : [];
                    const seen = new Set(dbSubs.map((s) => s.name.toLowerCase()));
                    const extraSugs = SUGGESTED_DOMAIN_SUBCATEGORIES[d].filter((s) => !seen.has(s.toLowerCase()));
                    return [
                      ...dbSubs.map((s) => {
                        const active = settingsForm.subcategoryIds.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() =>
                              setSettingsForm({
                                ...settingsForm,
                                subcategoryIds: active
                                  ? settingsForm.subcategoryIds.filter((x) => x !== s.id)
                                  : [...settingsForm.subcategoryIds, s.id],
                              })
                            }
                            className="px-2 py-1 rounded text-xs border"
                            style={{
                              borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                              backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                              color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                            }}
                          >
                            {s.name}
                          </button>
                        );
                      }),
                      ...extraSugs.map((name) => {
                        const active = settingsForm.customSubNames.includes(name);
                        return (
                          <button
                            key={`${d}-${name}`}
                            type="button"
                            onClick={() =>
                              setSettingsForm({
                                ...settingsForm,
                                customSubNames: active
                                  ? settingsForm.customSubNames.filter((x) => x !== name)
                                  : [...settingsForm.customSubNames, name],
                              })
                            }
                            className="px-2 py-1 rounded text-xs border"
                            style={{
                              borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                              backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                              color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                            }}
                          >
                            {name}
                          </button>
                        );
                      }),
                    ];
                  })}
                </div>
              </div>
            )}

            {/* Dev Tools, AI Methods, Tags */}
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                Development Tools Used
              </label>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_DEV_TOOL_SUGGESTIONS.map((t) => {
                  const active = settingsForm.toolsUsed.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        setSettingsForm({
                          ...settingsForm,
                          toolsUsed: active
                            ? settingsForm.toolsUsed.filter((x) => x !== t)
                            : [...settingsForm.toolsUsed, t],
                        })
                      }
                      className="px-2 py-1 rounded text-xs border"
                      style={{
                        borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pr-text-muted)' }}>
                AI / Engineering Methods
              </label>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_AI_METHOD_SUGGESTIONS.map((m) => {
                  const active = settingsForm.aiMethods.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        setSettingsForm({
                          ...settingsForm,
                          aiMethods: active
                            ? settingsForm.aiMethods.filter((x) => x !== m)
                            : [...settingsForm.aiMethods, m],
                        })
                      }
                      className="px-2 py-1 rounded text-xs border"
                      style={{
                        borderColor: active ? 'var(--pr-accent)' : 'var(--pr-border)',
                        backgroundColor: active ? 'var(--pr-panel-alt-bg)' : 'transparent',
                        color: active ? 'var(--pr-accent)' : 'var(--pr-text-secondary)',
                      }}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--pr-text-muted)' }}>
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  value={settingsForm.tagsText}
                  onChange={(e) => setSettingsForm({ ...settingsForm, tagsText: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs border"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--pr-text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={settingsForm.archived}
                    onChange={(e) => setSettingsForm({ ...settingsForm, archived: e.target.checked })}
                  />
                  <Archive size={13} /> Archive this project from default view
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t" style={{ borderColor: 'var(--pr-divider)' }}>
              <button
                type="button"
                onClick={() => setConfirmDeleteProject(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white inline-flex items-center gap-1"
                style={{ backgroundColor: 'var(--pr-error)' }}
              >
                <Trash2 size={12} /> Move Project to Bin
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs border"
                  style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void saveProjectSettings()}
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: 'var(--pr-accent)', color: 'var(--pr-accent-fg)' }}
                >
                  Save Settings
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-md rounded-xl border p-5 space-y-3"
            style={{ backgroundColor: 'var(--pr-panel-bg)', borderColor: 'var(--pr-border)' }}
          >
            <h3 className="text-sm font-bold" style={{ color: 'var(--pr-heading)' }}>
              Move &ldquo;{selectedProject.title}&rdquo; to Recycle Bin?
            </h3>
            {(bundle?.allocationSummary?.activeRowCount || 0) > 0 ? (
              <div className="space-y-2.5 text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                <p>
                  This project currently holds{' '}
                  <strong style={{ color: 'var(--pr-heading)' }}>
                    {bundle?.allocationSummary?.totalActiveUnits} unit{bundle?.allocationSummary?.totalActiveUnits === 1 ? '' : 's'}
                  </strong>{' '}
                  across {bundle?.allocationSummary?.activeRowCount} allocated component{bundle?.allocationSummary?.activeRowCount === 1 ? '' : 's'}.
                  Choose what should happen to them:
                </p>
                <select
                  value={deleteDisposition}
                  onChange={(e) => setDeleteDisposition(e.target.value as typeof deleteDisposition)}
                  className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                >
                  <option value="return">Return all components to storage</option>
                  <option value="transfer">Transfer all components to another project</option>
                  <option value="retain_archived">Keep assigned under archived project history</option>
                  <option value="consume">Mark all as permanently consumed / disposed</option>
                </select>
                {deleteDisposition === 'return' && (
                  <select
                    value={deleteTargetToolboxId}
                    onChange={(e) => setDeleteTargetToolboxId(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  >
                    <option value="__original__">Return each to its original toolbox</option>
                    <option value="__unassigned__">Unassigned Storage</option>
                    {toolboxes.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.pathText || tb.name}
                      </option>
                    ))}
                  </select>
                )}
                {deleteDisposition === 'transfer' && (
                  <select
                    value={deleteTargetProjectId}
                    onChange={(e) => setDeleteTargetProjectId(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{ backgroundColor: 'var(--pr-input-bg)', borderColor: 'var(--pr-border)', color: 'var(--pr-text-primary)' }}
                  >
                    <option value="">Select destination project…</option>
                    {projects
                      .filter((p) => p.id !== selectedProject.id && !p.deletedAt)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                  </select>
                )}
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                Linked Money Manager transactions and Tools &amp; Components inventory items are safely preserved.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteProject(false)}
                className="px-3 py-1.5 rounded-lg text-xs border"
                style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const hasActive = (bundle?.allocationSummary?.activeRowCount || 0) > 0;
                  if (hasActive && deleteDisposition === 'transfer' && !deleteTargetProjectId) {
                    toast('Select a destination project for the transferred components.', 'error');
                    return;
                  }
                  const params = new URLSearchParams();
                  if (hasActive) {
                    params.set('disposition', deleteDisposition);
                    if (deleteDisposition === 'return' && deleteTargetToolboxId !== '__original__') {
                      params.set('targetToolboxId', deleteTargetToolboxId === '__unassigned__' ? '' : deleteTargetToolboxId);
                    }
                    if (deleteDisposition === 'transfer' && deleteTargetProjectId) {
                      params.set('targetProjectId', deleteTargetProjectId);
                    }
                  }
                  const qs = params.toString();
                  try {
                    await api.del(`/api/projects/${selectedProject.id}${qs ? `?${qs}` : ''}`);
                    setConfirmDeleteProject(false);
                    setSettingsOpen(false);
                    setSelectedId(null);
                    navigate('projects');
                    await refreshAll();
                    toast('Moved project to Recycle Bin', 'info');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Failed to delete project', 'error');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--pr-error)' }}
              >
                Move to Bin
              </button>
            </div>
          </div>
        </div>
      )}

      <CategoryManagerModal
        open={manageCatsOpen}
        onClose={() => setManageCatsOpen(false)}
        initialScope="project"
        lockScope
      />
    </div>
  );
};
