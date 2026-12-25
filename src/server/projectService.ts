import fs from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  buildDeterministicMarkdownReport,
  combineDomainLabel,
  computeProjectProgress,
  defaultProjectDomainSpecs,
  defaultProjectOverview,
  detectSensitiveCredentials,
  ENGINEERING_FOLDER_PRESETS,
  mergeDomainSpecs,
  mergeOverviewData,
  normalizeDomainIds,
  PROJECT_JOURNAL_ENTRY_TYPES,
  PROJECT_TEMPLATES,
  type LivingReportAssemblyInput,
  type ProjectActivityEvent,
  type ProjectDomainId,
  type ProjectDomainSpecs,
  type ProjectExperiment,
  type ProjectFinanceSummary,
  type ProjectJournalEntry,
  type ProjectJournalEntryType,
  type ProjectMilestone,
  type ProjectOverviewData,
  type ProjectReportSectionRecord,
  type ProjectReportSnapshot,
  type ProjectResourceLink,
  type ProjectSectionConfig,
  type ProjectTestResult,
  type ProjectTimeSummary,
  type ProjectVersion,
} from '../shared/projectTypes';
import type {
  InventoryAllocationStatus,
  InventoryAllocationSummary,
  InventoryProjectAllocation,
  ProjectRecord,
  ProjectStatus,
} from '../shared/types';
import { buildZipBuffer } from './fileOpsService';
import { newId, nowIso, resolveSafeManagedPath } from './db';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function escapeXml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Strip control chars disallowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

export function mapAdaptiveProjectRow(db: DatabaseSync, r: Record<string, unknown>): ProjectRecord {
  const projectId = String(r.id);
  const domains = normalizeDomainIds(parseJsonSafe<unknown[]>(r.domains_json, []));
  const subcatRows = db
    .prepare('SELECT category_id, subcategory_name FROM project_subcategories WHERE project_id = ?')
    .all(projectId) as Array<{ category_id: string; subcategory_name: string }>;

  const rawSubIds = parseJsonSafe<string[]>(r.subcategory_ids_json, []);
  const subcategoryIds = rawSubIds.length > 0 ? rawSubIds : subcatRows.map((s) => s.category_id);
  const subcategoryNames = subcatRows.map((s) => s.subcategory_name);
  const milestones = parseJsonSafe<ProjectMilestone[]>(r.milestones_json, []);
  const progressMode = String(r.progress_mode || 'manual') === 'milestone_derived' ? 'milestone_derived' : 'manual';
  const manualProgress = Number(r.manual_progress || 0);
  const progress = computeProjectProgress({ progressMode, manualProgress, milestones });
  const ideasProblems = parseJsonSafe<ProjectRecord['ideasProblems']>(r.ideas_problems_json, []);
  const overview = mergeOverviewData(parseJsonSafe(r.overview_json, {}), ideasProblems);
  const domainSpecs = mergeDomainSpecs(parseJsonSafe(r.domain_specs_json, {}));
  const sectionConfig = parseJsonSafe<ProjectSectionConfig>(r.section_config_json, {
    order: [],
    hidden: [],
    collapsed: false,
    showFormerDomains: false,
  });

  return {
    id: projectId,
    title: String(r.title || ''),
    category: String(r.category || 'General'),
    categoryId: r.category_id ? String(r.category_id) : null,
    domains,
    domainLabel: combineDomainLabel(domains, String(r.category || 'General')),
    subcategoryIds,
    subcategoryNames,
    tags: parseJsonSafe<string[]>(r.tags_json, []),
    toolsUsed: parseJsonSafe<string[]>(r.tools_used_json, []),
    aiMethods: parseJsonSafe<string[]>(r.ai_methods_json, []),
    progressMode,
    manualProgress,
    progressPercent: progress.percent,
    estimatedBudgetPaise: Math.round(Number(r.estimated_budget_paise || 0)),
    objective: String(r.objective || ''),
    requirements: String(r.requirements || ''),
    currentStage: String(r.current_stage || 'Planning'),
    status: String(r.status || 'Yet to Start') as ProjectStatus,
    priority: (String(r.priority || 'medium') as 'low' | 'medium' | 'high'),
    startDate: r.start_date ? String(r.start_date) : null,
    targetDate: r.target_date ? String(r.target_date) : null,
    lastActivityAt: r.last_activity_at ? String(r.last_activity_at) : String(r.updated_at || r.created_at),
    archived: Number(r.archived || 0) === 1,
    overview: overview as unknown as Record<string, unknown>,
    domainSpecs: domainSpecs as unknown as Record<string, unknown>,
    sectionConfig,
    milestones,
    toolRequirements: parseJsonSafe(r.tool_requirements_json, []),
    importantLinks: parseJsonSafe(r.important_links_json, []),
    logs: parseJsonSafe(r.logs_json, []),
    ideasProblems,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function recordProjectActivity(
  db: DatabaseSync,
  projectId: string,
  eventType: string,
  summary: string,
  metadata: Record<string, unknown> = {}
): void {
  const ts = nowIso();
  db.prepare(
    `INSERT INTO project_activity_events (id, project_id, event_type, summary, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(newId(), projectId, eventType, summary, JSON.stringify(metadata), ts);
  db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, projectId);
}

export function touchProjectActivityTimestamp(db: DatabaseSync, projectId: string): void {
  const ts = nowIso();
  db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, projectId);
}

export function syncProjectDomains(db: DatabaseSync, projectId: string, domains: ProjectDomainId[]): void {
  const clean = normalizeDomainIds(domains);
  const ts = nowIso();
  db.prepare('UPDATE projects SET domains_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(clean), ts, projectId);
  db.prepare('DELETE FROM project_domains WHERE project_id = ?').run(projectId);
  const ins = db.prepare(
    'INSERT OR IGNORE INTO project_domains (project_id, domain_id, sort_order, created_at) VALUES (?, ?, ?, ?)'
  );
  clean.forEach((d, idx) => ins.run(projectId, d, idx, ts));
}

export function syncProjectSubcategories(
  db: DatabaseSync,
  projectId: string,
  subcategoryIds: string[],
  customNames: string[] = []
): void {
  const ts = nowIso();
  const cleanIds = Array.from(new Set(subcategoryIds.map((x) => String(x).trim()).filter(Boolean)));
  const cleanCustomNames = Array.from(new Set(customNames.map((x) => String(x).trim()).filter(Boolean)));

  db.prepare('UPDATE projects SET subcategory_ids_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(cleanIds),
    ts,
    projectId
  );
  db.prepare('DELETE FROM project_subcategories WHERE project_id = ?').run(projectId);

  const ins = db.prepare(
    `INSERT OR IGNORE INTO project_subcategories (project_id, category_id, subcategory_name, domain_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );

  for (const cid of cleanIds) {
    const cat = db
      .prepare('SELECT id, name, parent_id FROM categories WHERE id = ? AND deleted_at IS NULL')
      .get(cid) as { id: string; name: string; parent_id: string | null } | undefined;
    const name = cat ? cat.name : cid;
    let domainId = '';
    if (cat?.parent_id) {
      const parent = db.prepare('SELECT internal_key FROM categories WHERE id = ?').get(cat.parent_id) as
        | { internal_key: string | null }
        | undefined;
      domainId = parent?.internal_key || '';
    }
    ins.run(projectId, cid, name, domainId, ts);
  }

  for (const cname of cleanCustomNames) {
    ins.run(projectId, `custom:${cname.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, cname, '', ts);
  }
}

export function applyProjectTemplateDefaults(
  db: DatabaseSync,
  projectId: string,
  templateId: string | undefined,
  createFolders = false
): {
  domains: ProjectDomainId[];
  subcategories: string[];
  domainSpecs: ProjectDomainSpecs;
} {
  const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) {
    return { domains: [], subcategories: [], domainSpecs: defaultProjectDomainSpecs() };
  }

  const specs = defaultProjectDomainSpecs();
  if (tpl.enableEmbedded) specs.hardware.enableEmbeddedPanel = true;
  if (tpl.enableDigitalVlsi) specs.hardware.enableDigitalVlsiPanel = true;
  if (tpl.enableAiMl) specs.software.enableAiMlPanel = true;

  if (createFolders && tpl.folderPresets.length > 0) {
    ensureProjectFolderPresets(db, projectId, tpl.folderPresets);
  }

  return {
    domains: tpl.domains,
    subcategories: tpl.suggestedSubcategories,
    domainSpecs: specs,
  };
}

export function ensureProjectFolderPresets(
  db: DatabaseSync,
  projectId: string,
  presets: string[] = ENGINEERING_FOLDER_PRESETS
): Array<{ id: string; name: string }> {
  const ts = nowIso();
  const created: Array<{ id: string; name: string }> = [];
  for (const rawName of presets) {
    const name = String(rawName || '').trim();
    if (!name) continue;
    const existing = db
      .prepare(
        `SELECT id, name FROM managed_folders
         WHERE owner_type = 'project' AND owner_id = ? AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND deleted_at IS NULL`
      )
      .get(projectId, name) as { id: string; name: string } | undefined;
    if (existing) {
      created.push(existing);
      continue;
    }
    const id = newId();
    db.prepare(
      `INSERT INTO managed_folders (
        id, owner_type, owner_id, category, parent_id, name, created_at, updated_at, deleted_at
      ) VALUES (?, 'project', ?, 'Documents', NULL, ?, ?, ?, NULL)`
    ).run(id, projectId, name, ts, ts);
    created.push({ id, name });
  }
  return created;
}

export function listProjectJournalEntries(
  db: DatabaseSync,
  projectId: string,
  opts?: { search?: string; entryType?: string; tag?: string; sort?: 'asc' | 'desc' }
): ProjectJournalEntry[] {
  const dir = opts?.sort === 'asc' ? 'ASC' : 'DESC';
  const rows = db
    .prepare(
      `SELECT * FROM project_journal_entries
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY entry_date ${dir}, entry_time ${dir}, created_at ${dir}`
    )
    .all(projectId) as Array<Record<string, unknown>>;

  let mapped = rows.map(mapJournalRow);
  if (opts?.entryType && opts.entryType !== 'all') {
    mapped = mapped.filter((e) => e.entryType === opts.entryType);
  }
  if (opts?.tag && opts.tag !== 'all') {
    const tLower = opts.tag.toLowerCase();
    mapped = mapped.filter((e) => e.tags.some((t) => t.toLowerCase() === tLower));
  }
  if (opts?.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    mapped = mapped.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.contentMarkdown.toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q)) ||
        Object.values(e.prompts).some((v) => typeof v === 'string' && v.toLowerCase().includes(q))
    );
  }
  return mapped;
}

export function mapJournalRow(r: Record<string, unknown>): ProjectJournalEntry {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    entryDate: String(r.entry_date),
    entryTime: String(r.entry_time || '09:00'),
    title: String(r.title || ''),
    contentMarkdown: String(r.content_markdown || ''),
    entryType: (PROJECT_JOURNAL_ENTRY_TYPES.includes(String(r.entry_type) as ProjectJournalEntryType)
      ? String(r.entry_type)
      : 'Work Session') as ProjectJournalEntryType,
    durationMinutes:
      r.duration_minutes !== null && r.duration_minutes !== undefined ? Number(r.duration_minutes) : null,
    tags: parseJsonSafe<string[]>(r.tags_json, []),
    prompts: parseJsonSafe(r.prompts_json, {}),
    linkedMilestoneIds: parseJsonSafe<string[]>(r.linked_milestone_ids_json, []),
    linkedEntityRefs: parseJsonSafe(r.linked_entity_refs_json, []),
    attachmentFileIds: parseJsonSafe<string[]>(r.attachment_file_ids_json, []),
    revisionCount: Number(r.revision_count || 1),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function syncLegacyLogsSummaryFromJournal(db: DatabaseSync, projectId: string): void {
  const entries = listProjectJournalEntries(db, projectId, { sort: 'desc' }).slice(0, 100);
  const legacyLogs = entries.map((e) => ({
    id: e.id,
    date: e.entryDate,
    description: e.title ? `${e.title}${e.contentMarkdown ? `: ${e.contentMarkdown.slice(0, 240)}` : ''}` : e.contentMarkdown.slice(0, 280),
    experiment: e.entryType === 'Experiment' ? e.title : '',
    result: e.prompts.learned || '',
    nextStep: e.prompts.nextStep || '',
    sessionId: null,
  }));
  db.prepare('UPDATE projects SET logs_json = ? WHERE id = ?').run(JSON.stringify(legacyLogs), projectId);
}

export function mapResourceLinkRow(r: Record<string, unknown>): ProjectResourceLink {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    domain: String(r.domain || 'general') as ProjectResourceLink['domain'],
    resourceType: String(r.resource_type || 'component') as ProjectResourceLink['resourceType'],
    name: String(r.name || ''),
    inventoryItemId: r.inventory_item_id ? String(r.inventory_item_id) : null,
    resourceId: r.resource_id ? String(r.resource_id) : null,
    requiredQty: Number(r.required_qty ?? 1),
    unit: String(r.unit || 'pcs'),
    allocationStatus: String(r.allocation_status || 'planned') as ProjectResourceLink['allocationStatus'],
    stockCommitted: Number(r.stock_committed || 0) === 1,
    estimatedUnitCostPaise: Math.round(Number(r.estimated_unit_cost_paise || 0)),
    notes: String(r.notes || ''),
    url: String(r.url || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  };
}

export function mapExperimentRow(r: Record<string, unknown>): ProjectExperiment {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    domain: String(r.domain || 'aiml') as ProjectExperiment['domain'],
    title: String(r.title || ''),
    hypothesis: String(r.hypothesis || ''),
    revisionLabel: String(r.revision_label || ''),
    seedValue: String(r.seed_value || ''),
    configJson: parseJsonSafe<Record<string, unknown>>(r.config_json, {}),
    metricsJson: parseJsonSafe<Record<string, unknown>>(r.metrics_json, {}),
    status: String(r.status || 'planned') as ProjectExperiment['status'],
    outcomeSummary: String(r.outcome_summary || ''),
    linkedFileIds: parseJsonSafe<string[]>(r.linked_file_ids_json, []),
    linkedJournalId: r.linked_journal_id ? String(r.linked_journal_id) : null,
    runAt: String(r.run_at || r.created_at),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  };
}

export function mapTestResultRow(r: Record<string, unknown>): ProjectTestResult {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    domain: String(r.domain || 'hardware') as ProjectTestResult['domain'],
    testType: String(r.test_type || 'manual') as ProjectTestResult['testType'],
    name: String(r.name || ''),
    conditionLabel: String(r.condition_label || ''),
    expectedValue: String(r.expected_value || ''),
    theoreticalValue: String(r.theoretical_value || ''),
    simulatedValue: String(r.simulated_value || ''),
    measuredValue: String(r.measured_value || ''),
    unit: String(r.unit || ''),
    instrument: String(r.instrument || ''),
    uncertainty: String(r.uncertainty || ''),
    status: String(r.status || 'pending') as ProjectTestResult['status'],
    prototypeRevision: String(r.prototype_revision || ''),
    notes: String(r.notes || ''),
    testedAt: String(r.tested_at || r.created_at),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  };
}

export function mapVersionRow(r: Record<string, unknown>): ProjectVersion {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    versionTag: String(r.version_tag || ''),
    domain: String(r.domain || 'software') as ProjectVersion['domain'],
    title: String(r.title || ''),
    summary: String(r.summary || ''),
    commitRef: String(r.commit_ref || ''),
    artifactFileIds: parseJsonSafe<string[]>(r.artifact_file_ids_json, []),
    releasedAt: String(r.released_at || r.created_at),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at || r.created_at),
  };
}

export function mapReportSectionRow(r: Record<string, unknown>): ProjectReportSectionRecord {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    sectionKey: String(r.section_key),
    title: String(r.title || ''),
    narrativeMarkdown: String(r.narrative_markdown || ''),
    included: Number(r.included ?? 1) === 1,
    sortOrder: Number(r.sort_order || 0),
    updatedAt: String(r.updated_at),
  };
}

export function mapReportSnapshotRow(r: Record<string, unknown>): ProjectReportSnapshot {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    title: String(r.title || ''),
    mode: (String(r.mode || 'detailed') as 'concise' | 'detailed' | 'archival'),
    includedSections: parseJsonSafe<string[]>(r.included_sections_json, []),
    markdownContent: String(r.markdown_content || ''),
    createdAt: String(r.created_at),
  };
}

export function mapActivityEventRow(r: Record<string, unknown>): ProjectActivityEvent {
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    eventType: String(r.event_type || ''),
    summary: String(r.summary || ''),
    metadata: parseJsonSafe<Record<string, unknown>>(r.metadata_json, {}),
    createdAt: String(r.created_at),
  };
}

export function computeProjectFinanceSummary(db: DatabaseSync, projectId: string, estimatedBudgetPaise: number): ProjectFinanceSummary {
  const resources = (
    db
      .prepare('SELECT required_qty, allocation_status, estimated_unit_cost_paise FROM project_resource_links WHERE project_id = ?')
      .all(projectId) as Array<{ required_qty: number; allocation_status: string; estimated_unit_cost_paise: number }>
  );

  let plannedBomPaise = 0;
  for (const res of resources) {
    if (res.allocation_status !== 'purchased') {
      plannedBomPaise += Math.round(Number(res.required_qty || 1) * Number(res.estimated_unit_cost_paise || 0));
    }
  }

  const txRows = db
    .prepare(
      `SELECT ft.*, ma.name as account_name
       FROM financial_transactions ft
       LEFT JOIN money_accounts ma ON ma.id = ft.account_id
       WHERE ft.project_id = ? AND ft.deleted_at IS NULL
       ORDER BY ft.date DESC, ft.created_at DESC`
    )
    .all(projectId) as Array<Record<string, unknown>>;

  let actualSpentPaise = 0;
  let reimbursablePaise = 0;
  const linkedTransactions = txRows.map((t) => {
    const amountPaise = Math.round(Number(t.amount_paise || 0));
    const txType = String(t.tx_type || 'expense');
    const reimbursable =
      Number(t.reimbursable || 0) === 1 || String(t.expense_nature || '').toLowerCase() === 'reimbursable';
    if (txType === 'expense') {
      actualSpentPaise += amountPaise;
      if (reimbursable) reimbursablePaise += amountPaise;
    } else if (txType === 'income') {
      // Refunds/reimbursements reduce net project spend cleanly without double counting
      actualSpentPaise = Math.max(0, actualSpentPaise - amountPaise);
    }
    return {
      id: String(t.id),
      date: String(t.date),
      title: String(t.title || ''),
      description: String(t.description || ''),
      category: String(t.category || 'Uncategorized'),
      amountPaise,
      txType,
      reimbursable,
      accountName: t.account_name ? String(t.account_name) : null,
    };
  });

  const budget = Math.round(Number(estimatedBudgetPaise || 0));
  return {
    estimatedBudgetPaise: budget,
    plannedBomPaise,
    actualSpentPaise,
    reimbursablePaise,
    variancePaise: budget > 0 ? budget - actualSpentPaise : 0,
    linkedTransactions,
  };
}

export function computeProjectTimeSummary(db: DatabaseSync, projectId: string): ProjectTimeSummary {
  const sessionRows = db
    .prepare(
      `SELECT id, kind, date, duration_sec, scope, subject_name, topic_name, summary,
              started_at, ended_at, is_manual, created_at
       FROM study_sessions
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY COALESCE(started_at, created_at) DESC`
    )
    .all(projectId) as Array<Record<string, unknown>>;

  const byDomainMinutes: Record<string, number> = {};
  let totalTrackedMinutes = 0;

  const recentSessions = sessionRows.map((r) => {
    const dur = Math.max(0, Math.round(Number(r.duration_sec || 0) / 60));
    totalTrackedMinutes += dur;
    const cat = String(r.topic_name || 'Project');
    byDomainMinutes[cat] = (byDomainMinutes[cat] || 0) + dur;
    return {
      id: String(r.id),
      title: String(r.subject_name || 'Project Work'),
      category: cat,
      startTime: String(r.started_at || r.date || r.created_at),
      endTime: r.ended_at ? String(r.ended_at) : null,
      durationMinutes: dur,
      summary: String(r.summary || ''),
      isManual: Number(r.is_manual || 0) === 1 || String(r.summary || '').startsWith('[Manual]'),
    };
  });

  return {
    totalTrackedMinutes,
    sessionCount: recentSessions.length,
    byDomainMinutes,
    recentSessions,
  };
}

export function getProjectWorkspaceBundle(db: DatabaseSync, projectId: string) {
  const row = db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const project = mapAdaptiveProjectRow(db, row);
  const journal = listProjectJournalEntries(db, projectId, { sort: 'desc' });
  const resources = (
    db.prepare('SELECT * FROM project_resource_links WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapResourceLinkRow);
  const experiments = (
    db.prepare('SELECT * FROM project_experiments WHERE project_id = ? ORDER BY run_at DESC, created_at DESC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapExperimentRow);
  const tests = (
    db.prepare('SELECT * FROM project_test_results WHERE project_id = ? ORDER BY tested_at DESC, created_at DESC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapTestResultRow);
  const versions = (
    db.prepare('SELECT * FROM project_versions WHERE project_id = ? ORDER BY released_at DESC, created_at DESC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapVersionRow);
  const reportSections = (
    db.prepare('SELECT * FROM project_report_sections WHERE project_id = ? ORDER BY sort_order ASC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapReportSectionRow);
  const reportSnapshots = (
    db.prepare('SELECT * FROM project_report_snapshots WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as Array<
      Record<string, unknown>
    >
  ).map(mapReportSnapshotRow);
  const activityEvents = (
    db
      .prepare('SELECT * FROM project_activity_events WHERE project_id = ? ORDER BY created_at DESC LIMIT 200')
      .all(projectId) as Array<Record<string, unknown>>
  ).map(mapActivityEventRow);

  const files = db
    .prepare(
      `SELECT mf.id, mf.display_name, mf.mime_type, mf.size_bytes, mf.folder_id, mf.created_at,
              COALESCE(fld.name, '') as folder_name
       FROM managed_files mf
       LEFT JOIN managed_folders fld ON fld.id = mf.folder_id
       WHERE mf.owner_type = 'project' AND mf.owner_id = ? AND mf.deleted_at IS NULL
       ORDER BY mf.created_at DESC`
    )
    .all(projectId) as Array<{
    id: string;
    display_name: string;
    mime_type: string;
    size_bytes: number;
    folder_id: string | null;
    folder_name: string;
    created_at: string;
  }>;

  const finance = computeProjectFinanceSummary(db, projectId, project.estimatedBudgetPaise || 0);
  const time = computeProjectTimeSummary(db, projectId);

  const specs = mergeDomainSpecs(project.domainSpecs);
  const domainDataPresence = {
    hardware:
      Boolean(
        specs.hardware.architecture.trim() ||
          specs.hardware.schematicsNotes.trim() ||
          specs.hardware.pinMappings.trim() ||
          specs.hardware.pcbRevisionNotes.trim() ||
          specs.hardware.implementationNotes.trim() ||
          specs.hardware.embedded.microcontroller.trim() ||
          specs.hardware.digitalVlsi.targetDevice.trim()
      ) ||
      experiments.some((e) => e.domain === 'hardware') ||
      tests.some((t) => t.domain === 'hardware') ||
      resources.some((r) => r.domain === 'hardware'),
    software:
      Boolean(
        specs.software.architecture.trim() ||
          specs.software.techStack.trim() ||
          specs.software.repoUrl.trim() ||
          specs.software.aiAssistLogs.length > 0
      ) ||
      versions.length > 0 ||
      tests.some((t) => t.domain === 'software'),
    aiml:
      Boolean(
        specs.aiml.problemFormulation.trim() ||
          specs.aiml.architecture.trim() ||
          specs.aiml.datasetSources.trim() ||
          specs.aiml.targetMetrics.length > 0
      ) ||
      experiments.some((e) => e.domain === 'aiml') ||
      tests.some((t) => t.domain === 'aiml'),
    simulation:
      Boolean(
        specs.simulation.objective.trim() ||
          specs.simulation.mathModels.trim() ||
          specs.simulation.theory.trim() ||
          specs.simulation.parameters.length > 0
      ) ||
      experiments.some((e) => e.domain === 'simulation') ||
      tests.some((t) => t.domain === 'simulation'),
  };

  const allocationRows = db
    .prepare(
      `SELECT a.*,
              p.title AS live_project_title, p.status AS live_project_status, p.deleted_at AS live_project_deleted_at,
              i.name AS item_name, i.model_type AS item_model_type, i.unit AS item_unit,
              i.parent_group_id, pg.name AS parent_group_name
       FROM inventory_project_allocations a
       LEFT JOIN projects p ON p.id = a.project_id
       LEFT JOIN inventory_items i ON i.id = a.item_id
       LEFT JOIN inventory_items pg ON pg.id = i.parent_group_id
       WHERE a.project_id = ? AND a.deleted_at IS NULL
       ORDER BY a.allocated_at DESC, a.created_at DESC`
    )
    .all(projectId) as Array<Record<string, unknown>>;

  const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const allocations: InventoryProjectAllocation[] = allocationRows.map((r) => {
    const qty = Number(r.quantity || 0);
    const ret = Number(r.returned_quantity || 0);
    const con = Number(r.consumed_quantity || 0);
    const status = String(r.status || 'active') as InventoryAllocationStatus;
    const isHeld = status === 'active' || status === 'archived_project';
    return {
      id: String(r.id),
      itemId: String(r.item_id),
      itemName: r.item_name ? String(r.item_name) : undefined,
      itemModelType: r.item_model_type ? String(r.item_model_type) : undefined,
      itemUnit: r.item_unit ? String(r.item_unit) : undefined,
      parentGroupId: r.parent_group_id ? String(r.parent_group_id) : null,
      parentGroupName: r.parent_group_name ? String(r.parent_group_name) : null,
      projectId: String(r.project_id),
      projectTitle: String(r.live_project_title || r.project_title_snapshot || 'Deleted Project'),
      projectTitleSnapshot: String(r.project_title_snapshot || ''),
      projectStatus: r.live_project_status ? String(r.live_project_status) : undefined,
      projectDeleted: Boolean(r.live_project_deleted_at),
      stockLotId: r.stock_lot_id ? String(r.stock_lot_id) : null,
      toolboxId: r.toolbox_id ? String(r.toolbox_id) : null,
      toolboxPathSnapshot: String(r.toolbox_path_snapshot || ''),
      binLabelSnapshot: String(r.bin_label_snapshot || ''),
      quantity: qty,
      returnedQuantity: ret,
      consumedQuantity: con,
      activeQuantity: isHeld ? Math.max(0, round6(qty - ret - con)) : 0,
      status,
      unitCostPaise: r.unit_cost_paise === null || r.unit_cost_paise === undefined ? null : Number(r.unit_cost_paise),
      currency: String(r.currency || 'INR'),
      operationId: r.operation_id ? String(r.operation_id) : null,
      notes: String(r.notes || ''),
      allocatedAt: String(r.allocated_at || r.created_at),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    };
  });

  const allocationSummary: InventoryAllocationSummary = {
    activeRowCount: 0,
    totalActiveUnits: 0,
    totalReturnedUnits: 0,
    totalConsumedUnits: 0,
    totalEstimatedValuePaise: 0,
    unquantifiedLegacyCount: resources.filter((r) => r.inventoryItemId && !r.stockCommitted).length,
  };
  for (const a of allocations) {
    if ((a.status === 'active' || a.status === 'archived_project') && a.activeQuantity > 0) {
      allocationSummary.activeRowCount++;
      allocationSummary.totalActiveUnits = round6(allocationSummary.totalActiveUnits + a.activeQuantity);
      if (a.unitCostPaise !== null && a.unitCostPaise > 0) {
        allocationSummary.totalEstimatedValuePaise += Math.round(a.activeQuantity * a.unitCostPaise);
      }
    }
    allocationSummary.totalReturnedUnits = round6(allocationSummary.totalReturnedUnits + a.returnedQuantity);
    allocationSummary.totalConsumedUnits = round6(allocationSummary.totalConsumedUnits + a.consumedQuantity);
  }

  return {
    project,
    journal,
    resources,
    allocations,
    allocationSummary,
    experiments,
    tests,
    versions,
    reportSections,
    reportSnapshots,
    activityEvents,
    files: files.map((f) => ({
      id: f.id,
      displayName: f.display_name,
      mimeType: f.mime_type,
      sizeBytes: Number(f.size_bytes || 0),
      folderId: f.folder_id,
      relativePath: f.folder_name ? `${f.folder_name}/${f.display_name}` : f.display_name,
      createdAt: f.created_at,
    })),
    finance,
    time,
    domainDataPresence,
  };
}

export function buildLivingReportForProject(
  db: DatabaseSync,
  projectId: string,
  opts?: { mode?: 'concise' | 'detailed' | 'archival'; includedSections?: string[] }
): { markdown: string; input: LivingReportAssemblyInput } | null {
  const bundle = getProjectWorkspaceBundle(db, projectId);
  if (!bundle) return null;
  const p = bundle.project;
  const overview = mergeOverviewData(p.overview, p.ideasProblems);
  const specs = mergeDomainSpecs(p.domainSpecs);
  const input: LivingReportAssemblyInput = {
    mode: opts?.mode || 'detailed',
    includedSections: opts?.includedSections || [],
    project: {
      id: p.id,
      title: p.title,
      status: p.status,
      category: p.category,
      domains: p.domains || [],
      subcategories: p.subcategoryNames || [],
      tags: p.tags || [],
      toolsUsed: p.toolsUsed || [],
      aiMethods: p.aiMethods || [],
      priority: p.priority,
      startDate: p.startDate,
      targetDate: p.targetDate,
      objective: p.objective,
      requirements: p.requirements,
      currentStage: p.currentStage,
      progressPercent: p.progressPercent || 0,
      milestones: p.milestones.map((m) => ({
        ...m,
        status: (m.status || (m.completed ? 'completed' : 'pending')) as
          | 'pending'
          | 'in_progress'
          | 'blocked'
          | 'completed'
          | 'deferred',
      })),
      importantLinks: p.importantLinks,
    },
    overview,
    specs,
    journal: bundle.journal,
    resources: bundle.resources,
    experiments: bundle.experiments,
    tests: bundle.tests,
    versions: bundle.versions,
    finance: bundle.finance,
    time: bundle.time,
    reportSections: bundle.reportSections,
    files: bundle.files,
  };
  return { markdown: buildDeterministicMarkdownReport(input), input };
}

export function buildProjectReportDocxBuffer(title: string, markdown: string): Buffer {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const paragraphs: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      paragraphs.push('<w:p/>');
      continue;
    }
    if (trimmed.startsWith('### ')) {
      paragraphs.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          trimmed.slice(4)
        )}</w:t></w:r></w:p>`
      );
      continue;
    }
    if (trimmed.startsWith('## ')) {
      paragraphs.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          trimmed.slice(3)
        )}</w:t></w:r></w:p>`
      );
      continue;
    }
    if (trimmed.startsWith('# ')) {
      paragraphs.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="34"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          trimmed.slice(2)
        )}</w:t></w:r></w:p>`
      );
      continue;
    }
    if (/^\|[\s\-:|]+\|$/.test(trimmed)) {
      continue;
    }
    const cleanText = trimmed
      .replace(/^\|(.*)\|$/, (_m, inner) => String(inner).split('|').map((s) => s.trim()).join('   |   '))
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1');
    const isBullet = cleanText.startsWith('- ');
    const displayText = isBullet ? `• ${cleanText.slice(2)}` : cleanText;
    paragraphs.push(
      `<w:p>${isBullet ? '<w:pPr><w:ind w:left="360"/></w:pPr>' : ''}<w:r><w:t xml:space="preserve">${escapeXml(
        displayText
      )}</w:t></w:r></w:p>`
    );
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="34"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:rPr><w:sz w:val="18"/><w:color w:val="64748B"/></w:rPr><w:t>${escapeXml(title)} — Procurator Offline Engineering Report</w:t></w:r></w:p>
    ${paragraphs.join('\n    ')}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  return buildZipBuffer([
    { archivePath: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf-8') },
    { archivePath: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf-8') },
    { archivePath: 'word/_rels/document.xml.rels', data: Buffer.from(docRelsXml, 'utf-8') },
    { archivePath: 'word/styles.xml', data: Buffer.from(stylesXml, 'utf-8') },
    { archivePath: 'word/document.xml', data: Buffer.from(documentXml, 'utf-8') },
  ]);
}

export function buildPortableProjectArchiveZip(
  db: DatabaseSync,
  filesDir: string,
  projectId: string,
  opts?: {
    mode?: 'concise' | 'detailed' | 'archival';
    includedSections?: string[];
    includeFileIds?: string[];
    includeAllFiles?: boolean;
  }
): { buffer: Buffer; filename: string; includedFileCount: number; skippedFiles: string[] } {
  const bundle = getProjectWorkspaceBundle(db, projectId);
  if (!bundle) {
    throw new Error('PROJECT_NOT_FOUND');
  }
  const report = buildLivingReportForProject(db, projectId, {
    mode: opts?.mode || 'archival',
    includedSections: opts?.includedSections,
  });

  const slug =
    bundle.project.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project';

  const entries: Array<{ archivePath: string; data: Buffer }> = [];
  const manifest = {
    schema: 'procurator.project.archive.v1',
    exportedAt: nowIso(),
    project: bundle.project,
    journalCount: bundle.journal.length,
    experimentCount: bundle.experiments.length,
    testCount: bundle.tests.length,
    versionCount: bundle.versions.length,
    financeSummary: bundle.finance,
    timeSummary: bundle.time,
  };

  entries.push({
    archivePath: `${slug}/manifest.json`,
    data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
  });
  entries.push({
    archivePath: `${slug}/workspace-data.json`,
    data: Buffer.from(JSON.stringify(bundle, null, 2), 'utf-8'),
  });
  if (report) {
    entries.push({
      archivePath: `${slug}/report.md`,
      data: Buffer.from(report.markdown, 'utf-8'),
    });
    entries.push({
      archivePath: `${slug}/report.docx`,
      data: buildProjectReportDocxBuffer(bundle.project.title, report.markdown),
    });
  }

  const maxArchiveBytes = 250 * 1024 * 1024; // 250 MB safety cap
  let runningBytes = entries.reduce((sum, e) => sum + e.data.length, 0);
  const skippedFiles: string[] = [];
  let includedFileCount = 0;

  const requestedIds = Array.isArray(opts?.includeFileIds) ? new Set(opts!.includeFileIds) : null;
  if (opts?.includeAllFiles !== false || (requestedIds && requestedIds.size > 0)) {
    const fileRows = db
      .prepare(
        `SELECT mf.id, mf.owner_type, mf.display_name, mf.storage_key, mf.size_bytes, COALESCE(fld.name, '') as folder_name
         FROM managed_files mf
         LEFT JOIN managed_folders fld ON fld.id = mf.folder_id
         WHERE mf.owner_type = 'project' AND mf.owner_id = ? AND mf.deleted_at IS NULL`
      )
      .all(projectId) as Array<{
      id: string;
      owner_type: string;
      display_name: string;
      storage_key: string;
      size_bytes: number;
      folder_name: string;
    }>;

    const usedNames = new Set<string>();
    for (const f of fileRows) {
      if (requestedIds && !requestedIds.has(f.id)) continue;
      if (f.owner_type.includes('vault') || f.owner_type.includes('safe')) {
        throw new Error('VAULT_ISOLATION');
      }
      if (runningBytes + Number(f.size_bytes || 0) > maxArchiveBytes) {
        skippedFiles.push(`${f.display_name} (exceeded 250MB archive cap)`);
        continue;
      }
      const absPath = resolveSafeManagedPath(filesDir, f.storage_key);
      if (!fs.existsSync(absPath)) {
        skippedFiles.push(`${f.display_name} (file missing on disk)`);
        continue;
      }
      const bytes = fs.readFileSync(absPath);
      runningBytes += bytes.length;
      const folderPart = f.folder_name ? `${f.folder_name.replace(/[\\/:*?"<>|]/g, '_')}/` : '';
      let archiveName = `${slug}/files/${folderPart}${f.display_name.replace(/[\\/:*?"<>|]/g, '_')}`;
      let suffix = 2;
      while (usedNames.has(archiveName)) {
        archiveName = `${slug}/files/${folderPart}(${suffix++})_${f.display_name.replace(/[\\/:*?"<>|]/g, '_')}`;
      }
      usedNames.add(archiveName);
      entries.push({ archivePath: archiveName, data: bytes });
      includedFileCount += 1;
    }
  }

  return {
    buffer: buildZipBuffer(entries),
    filename: `${slug}-archive.zip`,
    includedFileCount,
    skippedFiles,
  };
}

export function assertNoSecretsInTexts(texts: Array<{ label: string; value: string | undefined | null }>): void {
  for (const item of texts) {
    if (!item.value) continue;
    const check = detectSensitiveCredentials(item.value);
    if (check.hasSensitiveContent) {
      const err = new Error(
        `Sensitive credentials (${check.matches.join(', ')}) detected in "${item.label}". Do not store API keys, tokens, or passwords in project workspaces or reports.`
      ) as Error & { code?: string; status?: number };
      err.code = 'SENSITIVE_CREDENTIAL_DETECTED';
      err.status = 400;
      throw err;
    }
  }
}
