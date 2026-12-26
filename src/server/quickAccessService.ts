import type { DatabaseSync } from 'node:sqlite';
import {
  buildCanonicalQuickAccessTarget,
  isSensitiveQuickAccessLocation,
  type CanonicalQuickAccessTarget,
} from '../shared/navigationEngine';
import { DEFAULT_PREFERENCES } from '../shared/themes';
import type {
  ModuleId,
  QuickAccessDestType,
  QuickAccessEntry,
  QuickAccessFallbackTarget,
  QuickAccessMode,
  QuickAccessPreferences,
  QuickAccessWindow,
  SessionQuickAccessResponse,
} from '../shared/types';
import { newId, nowIso } from './db';

const RETENTION_DAYS = 365;
const DEFAULT_WIDGET_LIMIT = 7;

const PROJECT_SECTION_LABELS: Record<string, string> = {
  overview: 'Overview',
  plan: 'Project Plan',
  journal: 'Project Diary',
  milestones: 'Milestones & Time',
  hardware: 'Hardware',
  software: 'Software',
  aiml: 'AI / ML Model',
  simulation: 'Simulation',
  resources: 'Tools & BOM',
  report: 'Living Report',
  notes: 'Notes',
  files: 'Files & Assets',
  components: 'Components',
  expenses: 'Expenses',
  links: 'Links',
  logs: 'Work Logs',
};

const MODULE_LABELS: Record<string, string> = {
  home: 'Home',
  planner: 'Planner',
  reminders: 'Reminders',
  notes: 'Notes',
  bloc: 'Bloc',
  'study-hub': 'Academics',
  projects: 'Projects',
  'future-plans': 'Future Plans',
  resources: 'Resources',
  'tools-components': 'Tools & Components',
  'study-log': 'Activity Log',
  'money-manager': 'Money Manager',
  'other-skills': 'Other Skills',
  'revision-review': 'Revision & Review',
  progress: 'Progress',
  settings: 'Settings',
};

export interface QuickAccessVisitInput {
  targetKey?: string;
  route?: string;
  moduleId: ModuleId;
  destType?: QuickAccessDestType;
  entityId?: string | null;
  params?: Record<string, string | null | undefined>;
  label?: string;
  parentBreadcrumb?: string;
  sensitive?: boolean;
  /** Optional YYYY-MM-DD override for deterministic testing */
  visitDate?: string;
  /** Optional ISO timestamp override for deterministic testing */
  visitedAt?: string;
}

export interface QuickAccessPinInput extends QuickAccessVisitInput {
  pinned: boolean;
}

interface QuickAccessRow {
  route: string;
  target_key: string | null;
  label: string;
  module_id: string;
  dest_type: string | null;
  entity_id: string | null;
  params_json: string | null;
  parent_breadcrumb: string | null;
  visit_count: number;
  last_visited_at: string;
  pinned: number;
  pin_order: number;
  hidden: number;
}

function toDateOnlyIso(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function shiftDateDays(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-').map((n) => Number.parseInt(n, 10));
  const base =
    parts.length === 3 && parts.every((n) => Number.isFinite(n))
      ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
      : new Date();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  const yyyy = base.getUTCFullYear();
  const mm = String(base.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(base.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function safeParseParams(jsonStr: string | null | undefined): Record<string, string> {
  if (!jsonStr) return {};
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (v !== undefined && v !== null && String(v).trim()) {
          out[k] = String(v).trim();
        }
      }
      return out;
    }
  } catch {
    // ignore malformed params JSON
  }
  return {};
}

export function getQuickAccessPreferences(db: DatabaseSync): QuickAccessPreferences {
  const defaults: QuickAccessPreferences = {
    mode: DEFAULT_PREFERENCES.quickAccessPreferences?.mode || 'most_used',
    windowDays: DEFAULT_PREFERENCES.quickAccessPreferences?.windowDays || 30,
    trackExactPages: DEFAULT_PREFERENCES.quickAccessPreferences?.trackExactPages ?? true,
    paused: DEFAULT_PREFERENCES.quickAccessPreferences?.paused ?? false,
    excludedModules: [...(DEFAULT_PREFERENCES.quickAccessPreferences?.excludedModules || [])],
  };

  try {
    const row = db.prepare('SELECT value_json FROM preferences WHERE key = ?').get('app_preferences') as
      | { value_json: string }
      | undefined;
    if (!row?.value_json) return defaults;
    const parsed = JSON.parse(row.value_json) as { quickAccessPreferences?: Partial<QuickAccessPreferences> };
    const qa = parsed.quickAccessPreferences;
    if (!qa || typeof qa !== 'object') return defaults;

    const validModes: QuickAccessMode[] = [
      'last_session',
      'current_session',
      'most_used',
      'recently_used',
      'pinned_only',
      'hybrid',
    ];
    const validWindows: QuickAccessWindow[] = [7, 30, 90, 'all'];
    const rawMax = Number(qa.maxShortcuts);
    const rawInactivity = Number(qa.sessionInactivityMinutes);

    return {
      mode: validModes.includes(qa.mode as QuickAccessMode) ? (qa.mode as QuickAccessMode) : defaults.mode,
      windowDays: validWindows.includes(qa.windowDays as QuickAccessWindow)
        ? (qa.windowDays as QuickAccessWindow)
        : defaults.windowDays,
      trackExactPages: typeof qa.trackExactPages === 'boolean' ? qa.trackExactPages : defaults.trackExactPages,
      paused: typeof qa.paused === 'boolean' ? qa.paused : defaults.paused,
      excludedModules: Array.isArray(qa.excludedModules)
        ? (qa.excludedModules.filter((m): m is ModuleId => typeof m === 'string') as ModuleId[])
        : defaults.excludedModules,
      maxShortcuts: Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : 8,
      sessionInactivityMinutes: Number.isFinite(rawInactivity)
        ? Math.max(5, Math.min(240, Math.round(rawInactivity)))
        : 30,
    };
  } catch {
    return { ...defaults, maxShortcuts: 8, sessionInactivityMinutes: 30 };
  }
}

function isVaultEntityInDb(db: DatabaseSync, entityId?: string | null): boolean {
  if (!entityId) return false;
  try {
    const sn = db.prepare('SELECT 1 FROM safe_notes WHERE id = ? LIMIT 1').get(entityId);
    if (sn) return true;
  } catch {
    // table may not exist in minimal unit contexts
  }
  try {
    const sf = db.prepare('SELECT 1 FROM safe_note_folders WHERE id = ? LIMIT 1').get(entityId);
    if (sf) return true;
  } catch {
    // ignore
  }
  return false;
}

export function isBlockedQuickAccessInput(db: DatabaseSync, input: QuickAccessVisitInput): boolean {
  if (!input || !input.moduleId) return true;
  if (isSensitiveQuickAccessLocation(input)) return true;
  const keyCheck = `${input.targetKey || ''} ${input.route || ''}`.toLowerCase();
  if (
    keyCheck.includes('safevault') ||
    keyCheck.includes('safe_note') ||
    keyCheck.includes('safe-note') ||
    keyCheck.includes('snote-') ||
    keyCheck.includes('sfolder-')
  ) {
    return true;
  }
  if (input.entityId && isVaultEntityInDb(db, input.entityId)) return true;
  const paramEntityId = input.params?.noteId || input.params?.safeNoteId || input.params?.folderId;
  if (paramEntityId && isVaultEntityInDb(db, paramEntityId)) return true;
  return false;
}

function normalizeInputToCanonical(
  input: QuickAccessVisitInput,
  trackExactPages: boolean
): CanonicalQuickAccessTarget | null {
  if (isSensitiveQuickAccessLocation(input)) return null;

  const moduleId = input.moduleId;
  const cleanParams: Record<string, string> = {};
  if (input.params) {
    for (const [k, v] of Object.entries(input.params)) {
      if (v !== undefined && v !== null && String(v).trim()) {
        cleanParams[k] = String(v).trim();
      }
    }
  }

  // If caller provided a structured legacy route like "notes:<id>" or "projects:<id>", decode cleanly
  let entityId = input.entityId ?? null;
  if (!entityId && input.route && input.route.includes(':')) {
    const [prefix, rest] = input.route.split(':');
    if (prefix === moduleId && rest) {
      entityId = rest;
    }
  }

  // If caller already sent an explicit canonical targetKey & destType, verify and respect it when trackExactPages is enabled
  if (trackExactPages && input.targetKey && input.destType) {
    return {
      targetKey: input.targetKey,
      route: input.targetKey,
      moduleId,
      destType: input.destType,
      entityId,
      params: cleanParams,
      label: (input.label || MODULE_LABELS[moduleId] || moduleId).trim(),
      parentBreadcrumb: (input.parentBreadcrumb || '').trim(),
    };
  }

  return buildCanonicalQuickAccessTarget(
    {
      key: input.targetKey || input.route || moduleId,
      moduleId,
      entityId,
      label: input.label,
      params: cleanParams,
      sensitive: input.sensitive,
    },
    { trackExactPages }
  );
}

function buildFolderPathChain(
  db: DatabaseSync,
  folderRow: { id: string; parent_id: string | null; name: string; deleted_at: string | null }
): { ancestorNames: string[]; nearestActiveParentId: string | null; nearestActiveParentName: string | null } {
  const ancestorNames: string[] = [];
  let nearestActiveParentId: string | null = null;
  let nearestActiveParentName: string | null = null;
  const visited = new Set<string>([folderRow.id]);
  let currParentId = folderRow.parent_id;

  while (currParentId && !visited.has(currParentId)) {
    visited.add(currParentId);
    const parent = db
      .prepare('SELECT id, parent_id, name, deleted_at FROM managed_folders WHERE id = ?')
      .get(currParentId) as { id: string; parent_id: string | null; name: string; deleted_at: string | null } | undefined;
    if (!parent) break;
    if (!parent.deleted_at) {
      if (!nearestActiveParentId) {
        nearestActiveParentId = parent.id;
        nearestActiveParentName = parent.name;
      }
      ancestorNames.unshift(parent.name);
    }
    currParentId = parent.parent_id;
  }

  return { ancestorNames, nearestActiveParentId, nearestActiveParentName };
}

function resolveCategoryDisplayName(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  storedKeyOrName: string
): { displayName: string; storageKey: string } {
  if (!storedKeyOrName) return { displayName: '', storageKey: '' };
  try {
    const row = db
      .prepare(
        `SELECT name, internal_key as storageKey FROM study_material_categories
         WHERE owner_type = ? AND owner_id = ? AND deleted_at IS NULL
           AND (LOWER(COALESCE(internal_key, '')) = LOWER(?) OR LOWER(name) = LOWER(?) OR LOWER(id) = LOWER(?))
         LIMIT 1`
      )
      .get(ownerType, ownerId, storedKeyOrName, storedKeyOrName, storedKeyOrName) as
      | { name: string; storageKey: string | null }
      | undefined;
    if (row) {
      return { displayName: row.name, storageKey: row.storageKey || row.name };
    }
  } catch {
    // ignore
  }
  return { displayName: storedKeyOrName, storageKey: storedKeyOrName };
}

interface LiveResolution {
  label: string;
  parentBreadcrumb: string;
  moduleId: ModuleId;
  params: Record<string, string>;
  availability: 'active' | 'archived' | 'deleted';
  fallbackTarget: QuickAccessFallbackTarget | null;
  /** True if item moved into Safe Notes vault and must be completely hidden/scrubbed */
  vaultBlocked?: boolean;
}

function resolveStudyOwnerContext(
  db: DatabaseSync,
  ownerType: string,
  ownerId: string,
  category: string
): {
  moduleId: ModuleId;
  params: Record<string, string>;
  breadcrumbParts: string[];
  ownerActive: boolean;
  ownerArchived: boolean;
  fallbackTarget: QuickAccessFallbackTarget;
} {
  // Handle subject owners (semester_subject, gate_subject, study_subject, academic_subject)
  if (
    ownerType === 'semester_subject' ||
    ownerType === 'gate_subject' ||
    ownerType === 'study_subject' ||
    ownerType === 'academic_subject'
  ) {
    const subj = db
      .prepare(
        `SELECT s.id, s.name, s.section_id, s.group_id, s.semester_number, s.deleted_at,
                g.name as group_name, g.archived as group_archived, g.deleted_at as group_deleted_at,
                sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
         FROM academic_subjects s
         LEFT JOIN study_groups g ON g.id = s.group_id
         LEFT JOIN study_sections sec ON sec.id = s.section_id
         WHERE s.id = ?`
      )
      .get(ownerId) as
      | {
          id: string;
          name: string;
          section_id: string | null;
          group_id: string | null;
          semester_number: number | null;
          deleted_at: string | null;
          group_name: string | null;
          group_archived: number | null;
          group_deleted_at: string | null;
          section_name: string | null;
          section_archived: number | null;
          section_deleted_at: string | null;
        }
      | undefined;

    if (!subj || subj.deleted_at || subj.section_deleted_at) {
      return {
        moduleId: 'study-hub',
        params: {},
        breadcrumbParts: ['Study Hub'],
        ownerActive: false,
        ownerArchived: false,
        fallbackTarget: { moduleId: 'study-hub', label: 'Study Hub' },
      };
    }

    const catInfo = resolveCategoryDisplayName(db, ownerType, ownerId, category);
    const parts: string[] = ['Study Hub'];
    if (subj.section_name) parts.push(subj.section_name);
    if (subj.group_name && !subj.group_deleted_at) parts.push(subj.group_name);
    parts.push(subj.name);
    if (catInfo.displayName) parts.push(catInfo.displayName);

    const params: Record<string, string> = {
      subjectId: subj.id,
    };
    if (subj.section_id) params.section = subj.section_id;
    if (subj.group_id && !subj.group_deleted_at) params.groupId = subj.group_id;
    if (subj.semester_number) params.semester = String(subj.semester_number);
    if (catInfo.storageKey) params.category = catInfo.storageKey;

    return {
      moduleId: 'study-hub',
      params,
      breadcrumbParts: parts,
      ownerActive: true,
      ownerArchived: Boolean(subj.group_archived || subj.section_archived),
      fallbackTarget: {
        moduleId: 'study-hub',
        label: subj.name,
        entityId: subj.id,
        params,
      },
    };
  }

  // Handle unit/topic owners (gate_topic, study_unit)
  if (ownerType === 'gate_topic' || ownerType === 'study_unit') {
    const unit = db
      .prepare(
        `SELECT u.id, u.title, u.subject_id, u.deleted_at,
                s.name as subject_name, s.section_id, s.group_id, s.semester_number, s.deleted_at as subject_deleted_at,
                g.name as group_name, g.archived as group_archived, g.deleted_at as group_deleted_at,
                sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
         FROM academic_units u
         LEFT JOIN academic_subjects s ON s.id = u.subject_id
         LEFT JOIN study_groups g ON g.id = s.group_id
         LEFT JOIN study_sections sec ON sec.id = s.section_id
         WHERE u.id = ?`
      )
      .get(ownerId) as
      | {
          id: string;
          title: string;
          subject_id: string;
          deleted_at: string | null;
          subject_name: string | null;
          section_id: string | null;
          group_id: string | null;
          semester_number: number | null;
          subject_deleted_at: string | null;
          group_name: string | null;
          group_archived: number | null;
          group_deleted_at: string | null;
          section_name: string | null;
          section_archived: number | null;
          section_deleted_at: string | null;
        }
      | undefined;

    if (!unit || unit.deleted_at || unit.subject_deleted_at || unit.section_deleted_at) {
      const fb: QuickAccessFallbackTarget =
        unit && !unit.subject_deleted_at && unit.subject_id
          ? {
              moduleId: 'study-hub',
              label: unit.subject_name || 'Subject',
              entityId: unit.subject_id,
              params: {
                ...(unit.section_id ? { section: unit.section_id } : {}),
                ...(unit.group_id ? { groupId: unit.group_id } : {}),
                subjectId: unit.subject_id,
              },
            }
          : { moduleId: 'study-hub', label: 'Study Hub' };
      return {
        moduleId: 'study-hub',
        params: {},
        breadcrumbParts: ['Study Hub'],
        ownerActive: false,
        ownerArchived: false,
        fallbackTarget: fb,
      };
    }

    const catInfo = resolveCategoryDisplayName(db, ownerType, ownerId, category);
    const parts: string[] = ['Study Hub'];
    if (unit.section_name) parts.push(unit.section_name);
    if (unit.group_name && !unit.group_deleted_at) parts.push(unit.group_name);
    if (unit.subject_name) parts.push(unit.subject_name);
    parts.push(unit.title);
    if (catInfo.displayName) parts.push(catInfo.displayName);

    const params: Record<string, string> = {
      subjectId: unit.subject_id,
      unitId: unit.id,
      topicId: unit.id,
    };
    if (unit.section_id) params.section = unit.section_id;
    if (unit.group_id && !unit.group_deleted_at) params.groupId = unit.group_id;
    if (unit.semester_number) params.semester = String(unit.semester_number);
    if (catInfo.storageKey) params.category = catInfo.storageKey;

    return {
      moduleId: 'study-hub',
      params,
      breadcrumbParts: parts,
      ownerActive: true,
      ownerArchived: Boolean(unit.group_archived || unit.section_archived),
      fallbackTarget: {
        moduleId: 'study-hub',
        label: unit.title,
        entityId: unit.id,
        params,
      },
    };
  }

  // Project files owner
  if (ownerType === 'project') {
    const proj = db.prepare('SELECT id, title, deleted_at FROM projects WHERE id = ?').get(ownerId) as
      | { id: string; title: string; deleted_at: string | null }
      | undefined;
    if (!proj || proj.deleted_at) {
      return {
        moduleId: 'projects',
        params: {},
        breadcrumbParts: ['Projects'],
        ownerActive: false,
        ownerArchived: false,
        fallbackTarget: { moduleId: 'projects', label: 'Projects' },
      };
    }
    return {
      moduleId: 'projects',
      params: { projectId: proj.id, section: 'files' },
      breadcrumbParts: ['Projects', proj.title, 'Files & Assets'],
      ownerActive: true,
      ownerArchived: false,
      fallbackTarget: {
        moduleId: 'projects',
        label: proj.title,
        entityId: proj.id,
        params: { section: 'files' },
      },
    };
  }

  // Learning item owner
  if (ownerType === 'learning_item') {
    const item = db.prepare('SELECT id, title, deleted_at FROM learning_items WHERE id = ?').get(ownerId) as
      | { id: string; title: string; deleted_at: string | null }
      | undefined;
    if (!item || item.deleted_at) {
      return {
        moduleId: 'other-skills',
        params: {},
        breadcrumbParts: ['Other Skills'],
        ownerActive: false,
        ownerArchived: false,
        fallbackTarget: { moduleId: 'other-skills', label: 'Other Skills' },
      };
    }
    return {
      moduleId: 'other-skills',
      params: { learningId: item.id, ...(category ? { category } : {}) },
      breadcrumbParts: ['Other Skills', item.title, ...(category ? [category] : [])],
      ownerActive: true,
      ownerArchived: false,
      fallbackTarget: {
        moduleId: 'other-skills',
        label: item.title,
        entityId: item.id,
      },
    };
  }

  return {
    moduleId: 'study-hub',
    params: {},
    breadcrumbParts: ['Study Hub'],
    ownerActive: true,
    ownerArchived: false,
    fallbackTarget: { moduleId: 'study-hub', label: 'Study Hub' },
  };
}

function resolveLiveDestination(db: DatabaseSync, row: QuickAccessRow): LiveResolution {
  const storedParams = safeParseParams(row.params_json);
  const moduleId = row.module_id as ModuleId;
  const destType = (row.dest_type || 'module') as QuickAccessDestType;
  const entityId = row.entity_id || null;
  const defaultRes: LiveResolution = {
    label: row.label,
    parentBreadcrumb: row.parent_breadcrumb || '',
    moduleId,
    params: storedParams,
    availability: 'active',
    fallbackTarget: null,
  };

  if (destType === 'managed_folder' && entityId) {
    const folder = db
      .prepare(
        'SELECT id, owner_type, owner_id, category, parent_id, name, deleted_at FROM managed_folders WHERE id = ?'
      )
      .get(entityId) as
      | {
          id: string;
          owner_type: string;
          owner_id: string;
          category: string;
          parent_id: string | null;
          name: string;
          deleted_at: string | null;
        }
      | undefined;

    if (!folder) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId, label: MODULE_LABELS[moduleId] || moduleId },
      };
    }

    const ownerCtx = resolveStudyOwnerContext(db, folder.owner_type, folder.owner_id, folder.category);
    const chain = buildFolderPathChain(db, folder);
    const allAncestors = [...ownerCtx.breadcrumbParts, ...chain.ancestorNames];

    if (folder.deleted_at || !ownerCtx.ownerActive) {
      const fb: QuickAccessFallbackTarget =
        chain.nearestActiveParentId && ownerCtx.ownerActive
          ? {
              moduleId: ownerCtx.moduleId,
              label: chain.nearestActiveParentName || 'Parent Folder',
              entityId: ownerCtx.params.projectId || ownerCtx.params.learningId || ownerCtx.params.subjectId || null,
              params: { ...ownerCtx.params, folderId: chain.nearestActiveParentId },
            }
          : ownerCtx.fallbackTarget;
      return {
        label: folder.name,
        parentBreadcrumb: allAncestors.join(' › '),
        moduleId: ownerCtx.moduleId,
        params: { ...ownerCtx.params, folderId: folder.id },
        availability: 'deleted',
        fallbackTarget: fb,
      };
    }

    return {
      label: folder.name,
      parentBreadcrumb: allAncestors.join(' › '),
      moduleId: ownerCtx.moduleId,
      params: { ...ownerCtx.params, folderId: folder.id },
      availability: ownerCtx.ownerArchived ? 'archived' : 'active',
      fallbackTarget: ownerCtx.fallbackTarget,
    };
  }

  if ((destType === 'study_unit' || destType === 'study_unit_category') && entityId) {
    const unit = db
      .prepare(
        `SELECT u.id, u.title, u.subject_id, u.deleted_at,
                s.name as subject_name, s.scope, s.section_id, s.group_id, s.semester_number, s.deleted_at as subject_deleted_at,
                g.name as group_name, g.archived as group_archived, g.deleted_at as group_deleted_at,
                sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
         FROM academic_units u
         LEFT JOIN academic_subjects s ON s.id = u.subject_id
         LEFT JOIN study_groups g ON g.id = s.group_id
         LEFT JOIN study_sections sec ON sec.id = s.section_id
         WHERE u.id = ?`
      )
      .get(entityId) as
      | {
          id: string;
          title: string;
          subject_id: string;
          deleted_at: string | null;
          subject_name: string | null;
          scope: string | null;
          section_id: string | null;
          group_id: string | null;
          semester_number: number | null;
          subject_deleted_at: string | null;
          group_name: string | null;
          group_archived: number | null;
          group_deleted_at: string | null;
          section_name: string | null;
          section_archived: number | null;
          section_deleted_at: string | null;
        }
      | undefined;

    if (!unit || unit.deleted_at || unit.subject_deleted_at || unit.section_deleted_at) {
      const fb: QuickAccessFallbackTarget =
        unit && !unit.subject_deleted_at && unit.subject_id
          ? {
              moduleId: 'study-hub',
              label: unit.subject_name || 'Subject',
              entityId: unit.subject_id,
              params: {
                ...(unit.section_id ? { section: unit.section_id } : {}),
                ...(unit.group_id ? { groupId: unit.group_id } : {}),
                subjectId: unit.subject_id,
              },
            }
          : { moduleId: 'study-hub', label: 'Study Hub' };
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: fb,
      };
    }

    const parts: string[] = ['Study Hub'];
    if (unit.section_name) parts.push(unit.section_name);
    if (unit.group_name && !unit.group_deleted_at) parts.push(unit.group_name);
    if (unit.subject_name) parts.push(unit.subject_name);

    const params: Record<string, string> = {
      subjectId: unit.subject_id,
      unitId: unit.id,
      topicId: unit.id,
    };
    if (unit.section_id) params.section = unit.section_id;
    if (unit.group_id && !unit.group_deleted_at) params.groupId = unit.group_id;
    if (unit.semester_number) params.semester = String(unit.semester_number);

    let label = unit.title;
    if (destType === 'study_unit_category' && storedParams.category) {
      const ownerType = unit.scope === 'gate' ? 'gate_topic' : 'study_unit';
      const cat = resolveCategoryDisplayName(db, ownerType, unit.id, storedParams.category);
      parts.push(unit.title);
      label = cat.displayName || storedParams.category;
      params.category = cat.storageKey;
      if (storedParams.categoryKey) params.categoryKey = storedParams.categoryKey;
    }

    return {
      label,
      parentBreadcrumb: parts.join(' › '),
      moduleId: 'study-hub',
      params,
      availability: unit.group_archived || unit.section_archived ? 'archived' : 'active',
      fallbackTarget: {
        moduleId: 'study-hub',
        label: unit.subject_name || 'Study Hub',
        entityId: unit.subject_id,
        params: {
          ...(unit.section_id ? { section: unit.section_id } : {}),
          subjectId: unit.subject_id,
        },
      },
    };
  }

  if ((destType === 'study_subject' || destType === 'study_subject_category') && entityId) {
    const subj = db
      .prepare(
        `SELECT s.id, s.name, s.scope, s.section_id, s.group_id, s.semester_number, s.deleted_at,
                g.name as group_name, g.archived as group_archived, g.deleted_at as group_deleted_at,
                sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
         FROM academic_subjects s
         LEFT JOIN study_groups g ON g.id = s.group_id
         LEFT JOIN study_sections sec ON sec.id = s.section_id
         WHERE s.id = ?`
      )
      .get(entityId) as
      | {
          id: string;
          name: string;
          scope: string;
          section_id: string | null;
          group_id: string | null;
          semester_number: number | null;
          deleted_at: string | null;
          group_name: string | null;
          group_archived: number | null;
          group_deleted_at: string | null;
          section_name: string | null;
          section_archived: number | null;
          section_deleted_at: string | null;
        }
      | undefined;

    if (!subj || subj.deleted_at || subj.section_deleted_at) {
      const fb: QuickAccessFallbackTarget =
        subj && subj.group_id && !subj.group_deleted_at && !subj.section_deleted_at
          ? {
              moduleId: 'study-hub',
              label: subj.group_name || 'Group',
              entityId: subj.group_id,
              params: {
                ...(subj.section_id ? { section: subj.section_id } : {}),
                groupId: subj.group_id,
              },
            }
          : subj && subj.section_id && !subj.section_deleted_at
            ? {
                moduleId: 'study-hub',
                label: subj.section_name || 'Section',
                entityId: subj.section_id,
                params: { section: subj.section_id },
              }
            : { moduleId: 'study-hub', label: 'Study Hub' };
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: fb,
      };
    }

    const parts: string[] = ['Study Hub'];
    if (subj.section_name) parts.push(subj.section_name);
    if (subj.group_name && !subj.group_deleted_at) parts.push(subj.group_name);

    const params: Record<string, string> = { subjectId: subj.id };
    if (subj.section_id) params.section = subj.section_id;
    if (subj.group_id && !subj.group_deleted_at) params.groupId = subj.group_id;
    if (subj.semester_number) params.semester = String(subj.semester_number);

    let label = subj.name;
    if (destType === 'study_subject_category' && storedParams.category) {
      const ownerType = subj.scope === 'gate' ? 'gate_subject' : 'semester_subject';
      const cat = resolveCategoryDisplayName(db, ownerType, subj.id, storedParams.category);
      parts.push(subj.name);
      label = cat.displayName || storedParams.category;
      params.category = cat.storageKey;
      if (storedParams.categoryKey) params.categoryKey = storedParams.categoryKey;
    }

    return {
      label,
      parentBreadcrumb: parts.join(' › '),
      moduleId: 'study-hub',
      params,
      availability: subj.group_archived || subj.section_archived ? 'archived' : 'active',
      fallbackTarget: subj.group_id && !subj.group_deleted_at
        ? {
            moduleId: 'study-hub',
            label: subj.group_name || 'Group',
            entityId: subj.group_id,
            params: { ...(subj.section_id ? { section: subj.section_id } : {}), groupId: subj.group_id },
          }
        : { moduleId: 'study-hub', label: subj.section_name || 'Study Hub', params: subj.section_id ? { section: subj.section_id } : {} },
    };
  }

  if (destType === 'study_group' && entityId) {
    const grp = db
      .prepare(
        `SELECT g.id, g.section_id, g.name, g.semester_number, g.archived, g.deleted_at,
                sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
         FROM study_groups g
         LEFT JOIN study_sections sec ON sec.id = g.section_id
         WHERE g.id = ?`
      )
      .get(entityId) as
      | {
          id: string;
          section_id: string;
          name: string;
          semester_number: number | null;
          archived: number;
          deleted_at: string | null;
          section_name: string | null;
          section_archived: number | null;
          section_deleted_at: string | null;
        }
      | undefined;

    if (!grp || grp.deleted_at || grp.section_deleted_at) {
      const fb: QuickAccessFallbackTarget =
        grp && !grp.section_deleted_at
          ? {
              moduleId: 'study-hub',
              label: grp.section_name || 'Study Hub',
              entityId: grp.section_id,
              params: { section: grp.section_id },
            }
          : { moduleId: 'study-hub', label: 'Study Hub' };
      return { ...defaultRes, availability: 'deleted', fallbackTarget: fb };
    }

    const params: Record<string, string> = {
      section: grp.section_id,
      groupId: grp.id,
    };
    if (grp.semester_number) params.semester = String(grp.semester_number);

    return {
      label: grp.name,
      parentBreadcrumb: ['Study Hub', grp.section_name].filter(Boolean).join(' › '),
      moduleId: 'study-hub',
      params,
      availability: grp.archived || grp.section_archived ? 'archived' : 'active',
      fallbackTarget: {
        moduleId: 'study-hub',
        label: grp.section_name || 'Study Hub',
        entityId: grp.section_id,
        params: { section: grp.section_id },
      },
    };
  }

  if (destType === 'study_semester') {
    const secId = storedParams.section || 'sec-semester';
    const semNum = Number.parseInt(storedParams.semester || '', 10);
    if (Number.isFinite(semNum)) {
      const grp = db
        .prepare(
          `SELECT g.id, g.section_id, g.name, g.semester_number, g.archived, g.deleted_at,
                  sec.name as section_name, sec.archived as section_archived, sec.deleted_at as section_deleted_at
           FROM study_groups g
           LEFT JOIN study_sections sec ON sec.id = g.section_id
           WHERE g.section_id = ? AND g.semester_number = ?
           ORDER BY g.deleted_at IS NULL DESC
           LIMIT 1`
        )
        .get(secId, semNum) as
        | {
            id: string;
            section_id: string;
            name: string;
            semester_number: number | null;
            archived: number;
            deleted_at: string | null;
            section_name: string | null;
            section_archived: number | null;
            section_deleted_at: string | null;
          }
        | undefined;
      if (grp) {
        if (grp.deleted_at || grp.section_deleted_at) {
          return {
            ...defaultRes,
            label: grp.name,
            availability: 'deleted',
            fallbackTarget: { moduleId: 'study-hub', label: 'Study Hub' },
          };
        }
        return {
          label: grp.name,
          parentBreadcrumb: ['Study Hub', grp.section_name].filter(Boolean).join(' › '),
          moduleId: 'study-hub',
          params: { section: grp.section_id, groupId: grp.id, semester: String(semNum) },
          availability: grp.archived || grp.section_archived ? 'archived' : 'active',
          fallbackTarget: {
            moduleId: 'study-hub',
            label: grp.section_name || 'Study Hub',
            params: { section: grp.section_id },
          },
        };
      }
    }
    return defaultRes;
  }

  if (destType === 'study_section' && entityId) {
    const sec = db
      .prepare('SELECT id, name, archived, deleted_at FROM study_sections WHERE id = ?')
      .get(entityId) as { id: string; name: string; archived: number; deleted_at: string | null } | undefined;
    if (!sec || sec.deleted_at) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId: 'study-hub', label: 'Study Hub' },
      };
    }
    return {
      label: sec.name,
      parentBreadcrumb: 'Study Hub',
      moduleId: 'study-hub',
      params: { section: sec.id },
      availability: sec.archived ? 'archived' : 'active',
      fallbackTarget: { moduleId: 'study-hub', label: 'Study Hub' },
    };
  }

  if (destType === 'note' && entityId) {
    if (isVaultEntityInDb(db, entityId)) {
      return { ...defaultRes, availability: 'deleted', vaultBlocked: true };
    }
    const note = db
      .prepare(
        `SELECT n.id, n.title, n.folder_id, n.deleted_at, f.name as folder_name
         FROM notes n
         LEFT JOIN note_folders f ON f.id = n.folder_id AND f.deleted_at IS NULL
         WHERE n.id = ?`
      )
      .get(entityId) as
      | { id: string; title: string; folder_id: string | null; deleted_at: string | null; folder_name: string | null }
      | undefined;

    if (!note || note.deleted_at) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId: 'notes', label: 'Notes' },
      };
    }

    return {
      label: note.title || 'Untitled Note',
      parentBreadcrumb: note.folder_name ? `Notes › ${note.folder_name}` : 'Notes',
      moduleId: 'notes',
      params: { noteId: note.id },
      availability: 'active',
      fallbackTarget: { moduleId: 'notes', label: 'Notes' },
    };
  }

  if ((destType === 'bloc_chart' || destType === 'bloc_block') && entityId) {
    const chartId = storedParams.chartId || (entityId.includes('::') ? entityId.split('::')[0] : entityId);
    const blockId =
      destType === 'bloc_block'
        ? storedParams.blockId || (entityId.includes('::') ? entityId.split('::')[1] : '')
        : '';
    const chart = db
      .prepare(
        `SELECT c.id, c.title, c.folder_id, c.document_json, c.deleted_at, f.name as folder_name
         FROM bloc_charts c
         LEFT JOIN bloc_folders f ON f.id = c.folder_id AND f.deleted_at IS NULL
         WHERE c.id = ?`
      )
      .get(chartId) as
      | {
          id: string;
          title: string;
          folder_id: string | null;
          document_json: string;
          deleted_at: string | null;
          folder_name: string | null;
        }
      | undefined;

    if (!chart || chart.deleted_at) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId: 'bloc', label: 'Bloc' },
      };
    }

    if (destType === 'bloc_block' && blockId) {
      let blockTitle = defaultRes.label || 'Block';
      let found = false;
      try {
        const doc = JSON.parse(chart.document_json || '{}') as { blocks?: Array<{ id: string; title?: string }> };
        const blk = Array.isArray(doc.blocks) ? doc.blocks.find((b) => b.id === blockId) : undefined;
        if (blk) {
          blockTitle = String(blk.title || 'Untitled Block');
          found = true;
        }
      } catch {
        found = false;
      }
      if (!found) {
        return {
          ...defaultRes,
          availability: 'deleted',
          fallbackTarget: {
            moduleId: 'bloc',
            label: chart.title || 'Untitled Chart',
            entityId: chart.id,
            params: { chartId: chart.id },
          },
        };
      }
      return {
        label: blockTitle,
        parentBreadcrumb: chart.folder_name
          ? `Bloc › ${chart.folder_name} › ${chart.title}`
          : `Bloc › ${chart.title}`,
        moduleId: 'bloc',
        params: { chartId: chart.id, blockId },
        availability: 'active',
        fallbackTarget: {
          moduleId: 'bloc',
          label: chart.title || 'Untitled Chart',
          entityId: chart.id,
          params: { chartId: chart.id },
        },
      };
    }

    return {
      label: chart.title || 'Untitled Chart',
      parentBreadcrumb: chart.folder_name ? `Bloc › ${chart.folder_name}` : 'Bloc',
      moduleId: 'bloc',
      params: { chartId: chart.id },
      availability: 'active',
      fallbackTarget: { moduleId: 'bloc', label: 'Bloc' },
    };
  }

  if (destType === 'project_section' && entityId) {
    const proj = db.prepare('SELECT id, title, deleted_at FROM projects WHERE id = ?').get(entityId) as
      | { id: string; title: string; deleted_at: string | null }
      | undefined;
    const sec = storedParams.section || 'overview';
    const secLabel = PROJECT_SECTION_LABELS[sec] || sec;
    if (!proj || proj.deleted_at) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId: 'projects', label: 'Projects' },
      };
    }
    const isRootSection = sec === 'plan' || sec === 'overview';
    return {
      label: isRootSection ? proj.title : `${proj.title} · ${secLabel}`,
      parentBreadcrumb: isRootSection ? 'Projects' : `Projects › ${proj.title}`,
      moduleId: 'projects',
      params: { section: sec },
      availability: 'active',
      fallbackTarget: { moduleId: 'projects', label: 'Projects' },
    };
  }

  if (destType === 'learning_item' && entityId) {
    const item = db.prepare('SELECT id, title, deleted_at FROM learning_items WHERE id = ?').get(entityId) as
      | { id: string; title: string; deleted_at: string | null }
      | undefined;
    if (!item || item.deleted_at) {
      return {
        ...defaultRes,
        availability: 'deleted',
        fallbackTarget: { moduleId: 'other-skills', label: 'Other Skills' },
      };
    }
    return {
      label: item.title,
      parentBreadcrumb: 'Other Skills',
      moduleId: 'other-skills',
      params: storedParams,
      availability: 'active',
      fallbackTarget: { moduleId: 'other-skills', label: 'Other Skills' },
    };
  }

  if (destType === 'module' && !entityId) {
    return {
      label: MODULE_LABELS[moduleId] || defaultRes.label,
      parentBreadcrumb: '',
      moduleId,
      params: {},
      availability: 'active',
      fallbackTarget: null,
    };
  }

  return defaultRes;
}

export function listQuickAccessEntries(
  db: DatabaseSync,
  options?: {
    includeAll?: boolean;
    limit?: number;
    modeOverride?: QuickAccessMode;
    windowOverride?: QuickAccessWindow;
    nowDate?: string;
  }
): QuickAccessEntry[] {
  const prefs = getQuickAccessPreferences(db);
  const mode = options?.modeOverride || prefs.mode;
  const windowDays = options?.windowOverride ?? prefs.windowDays;
  const includeAll = Boolean(options?.includeAll);
  const limit = options?.limit ?? DEFAULT_WIDGET_LIMIT;
  const todayStr = options?.nowDate || toDateOnlyIso(new Date());
  const excludedSet = new Set<string>(prefs.excludedModules);

  // Load bucket totals for the selected rolling window
  const bucketTotals = new Map<string, number>();
  if (windowDays !== 'all') {
    const cutoff = shiftDateDays(todayStr, -(windowDays - 1));
    const bucketRows = db
      .prepare(
        `SELECT target_key as targetKey, SUM(visit_count) as total
         FROM quick_access_buckets
         WHERE visit_date >= ?
         GROUP BY target_key`
      )
      .all(cutoff) as Array<{ targetKey: string; total: number }>;
    for (const b of bucketRows) {
      bucketTotals.set(b.targetKey, Number(b.total) || 0);
    }
  }

  const rows = db
    .prepare(
      `SELECT route, COALESCE(target_key, route) as target_key, label, module_id,
              COALESCE(dest_type, 'module') as dest_type, entity_id, params_json,
              parent_breadcrumb, visit_count, last_visited_at,
              COALESCE(pinned, 0) as pinned, COALESCE(pin_order, 0) as pin_order,
              COALESCE(hidden, 0) as hidden
       FROM quick_access`
    )
    .all() as unknown as QuickAccessRow[];

  const entries: QuickAccessEntry[] = [];
  for (const row of rows) {
    const targetKey = row.target_key || row.route;
    // Hard server-side Vault exclusion even on read
    if (
      isBlockedQuickAccessInput(db, {
        targetKey,
        route: row.route,
        moduleId: row.module_id as ModuleId,
        entityId: row.entity_id,
        label: row.label,
      })
    ) {
      continue;
    }

    const live = resolveLiveDestination(db, row);
    if (live.vaultBlocked) continue;

    const lifetimeCount = Number(row.visit_count) || 0;
    const windowCount =
      windowDays === 'all' ? lifetimeCount : bucketTotals.get(targetKey) ?? 0;

    const entry: QuickAccessEntry = {
      targetKey,
      route: row.route,
      label: live.label,
      parentBreadcrumb: live.parentBreadcrumb,
      moduleId: live.moduleId,
      destType: (row.dest_type || 'module') as QuickAccessDestType,
      entityId: row.entity_id || null,
      params: live.params,
      visitCount: lifetimeCount,
      windowVisitCount: windowCount,
      lastVisitedAt: row.last_visited_at,
      pinned: Boolean(row.pinned),
      pinOrder: Number(row.pin_order) || 0,
      hidden: Boolean(row.hidden),
      availability: live.availability,
      fallbackTarget: live.fallbackTarget,
    };

    if (!includeAll) {
      if (entry.hidden) continue;
      if (excludedSet.has(entry.moduleId)) continue;
      if (!entry.pinned && entry.availability !== 'active') continue;
    }

    entries.push(entry);
  }

  const nowMs = Date.parse(`${todayStr}T23:59:59.999Z`) || Date.now();
  const hybridScore = (e: QuickAccessEntry): number => {
    const lastMs = Date.parse(e.lastVisitedAt) || 0;
    const daysSince = Math.max(0, (nowMs - lastMs) / (1000 * 60 * 60 * 24));
    const recencyBonus = 3 / (1 + daysSince * 0.25);
    return e.windowVisitCount + recencyBonus;
  };

  if (includeAll) {
    return entries.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned && b.pinned && a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;
      if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;
      if (b.windowVisitCount !== a.windowVisitCount) return b.windowVisitCount - a.windowVisitCount;
      if (b.visitCount !== a.visitCount) return b.visitCount - a.visitCount;
      return b.lastVisitedAt.localeCompare(a.lastVisitedAt);
    });
  }

  const pinned = entries
    .filter((e) => e.pinned)
    .sort((a, b) => {
      if (a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;
      return b.lastVisitedAt.localeCompare(a.lastVisitedAt);
    });

  if (mode === 'pinned_only') {
    return pinned.slice(0, limit);
  }

  let unpinned = entries.filter((e) => !e.pinned);
  if (mode === 'most_used') {
    unpinned = unpinned
      .filter((e) => e.windowVisitCount > 0)
      .sort((a, b) => {
        if (b.windowVisitCount !== a.windowVisitCount) return b.windowVisitCount - a.windowVisitCount;
        const timeCmp = b.lastVisitedAt.localeCompare(a.lastVisitedAt);
        if (timeCmp !== 0) return timeCmp;
        if (b.visitCount !== a.visitCount) return b.visitCount - a.visitCount;
        return a.targetKey.localeCompare(b.targetKey);
      });
  } else if (mode === 'recently_used') {
    unpinned = unpinned
      .filter((e) => e.visitCount > 0)
      .sort((a, b) => {
        const timeCmp = b.lastVisitedAt.localeCompare(a.lastVisitedAt);
        if (timeCmp !== 0) return timeCmp;
        if (b.windowVisitCount !== a.windowVisitCount) return b.windowVisitCount - a.windowVisitCount;
        return a.targetKey.localeCompare(b.targetKey);
      });
  } else {
    // hybrid
    unpinned = unpinned
      .filter((e) => e.windowVisitCount > 0)
      .sort((a, b) => {
        const diff = hybridScore(b) - hybridScore(a);
        if (Math.abs(diff) > 1e-6) return diff;
        const timeCmp = b.lastVisitedAt.localeCompare(a.lastVisitedAt);
        if (timeCmp !== 0) return timeCmp;
        return a.targetKey.localeCompare(b.targetKey);
      });
  }

  return [...pinned, ...unpinned].slice(0, limit);
}

export function recordQuickAccessVisit(
  db: DatabaseSync,
  input: QuickAccessVisitInput
): { recorded: boolean; blocked?: boolean; entries: QuickAccessEntry[] } {
  if (isBlockedQuickAccessInput(db, input)) {
    const isSafeVaultAttempt =
      Boolean(input.sensitive) ||
      `${input.targetKey || ''} ${input.route || ''} ${input.entityId || ''} ${input.label || ''}`
        .toLowerCase()
        .includes('safe');
    return {
      recorded: false,
      blocked: isSafeVaultAttempt,
      entries: listQuickAccessEntries(db),
    };
  }

  const prefs = getQuickAccessPreferences(db);
  if (prefs.paused || prefs.excludedModules.includes(input.moduleId)) {
    return { recorded: false, entries: listQuickAccessEntries(db) };
  }

  const canonical = normalizeInputToCanonical(input, prefs.trackExactPages);
  if (!canonical) {
    return { recorded: false, entries: listQuickAccessEntries(db) };
  }

  const ts = input.visitedAt || nowIso();
  const visitDate = input.visitDate || toDateOnlyIso(new Date(ts));
  const retentionCutoff = shiftDateDays(toDateOnlyIso(new Date()), -(RETENTION_DAYS - 1));

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO quick_access (
         route, target_key, label, module_id, dest_type, entity_id, params_json,
         parent_breadcrumb, visit_count, last_visited_at, pinned, pin_order, hidden, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 0, 0, ?, ?)
       ON CONFLICT(route) DO UPDATE SET
         target_key = excluded.target_key,
         label = excluded.label,
         module_id = excluded.module_id,
         dest_type = excluded.dest_type,
         entity_id = COALESCE(excluded.entity_id, quick_access.entity_id),
         params_json = excluded.params_json,
         parent_breadcrumb = CASE
           WHEN excluded.parent_breadcrumb <> '' THEN excluded.parent_breadcrumb
           ELSE quick_access.parent_breadcrumb
         END,
         visit_count = quick_access.visit_count + 1,
         last_visited_at = CASE
           WHEN excluded.last_visited_at > quick_access.last_visited_at THEN excluded.last_visited_at
           ELSE quick_access.last_visited_at
         END,
         updated_at = excluded.updated_at`
    ).run(
      canonical.targetKey,
      canonical.targetKey,
      canonical.label,
      canonical.moduleId,
      canonical.destType,
      canonical.entityId,
      JSON.stringify(canonical.params),
      canonical.parentBreadcrumb,
      ts,
      ts,
      ts
    );

    db.prepare(
      `INSERT INTO quick_access_buckets (target_key, visit_date, visit_count)
       VALUES (?, ?, 1)
       ON CONFLICT(target_key, visit_date) DO UPDATE SET
         visit_count = quick_access_buckets.visit_count + 1`
    ).run(canonical.targetKey, visitDate);

    // Prune rolling daily buckets older than 365 days WITHOUT reducing lifetime quick_access.visit_count
    db.prepare('DELETE FROM quick_access_buckets WHERE visit_date < ?').run(retentionCutoff);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { recorded: true, entries: listQuickAccessEntries(db) };
}

export function setQuickAccessPinned(
  db: DatabaseSync,
  input: QuickAccessPinInput
): { ok: boolean; blocked?: boolean; entries: QuickAccessEntry[] } {
  if (isBlockedQuickAccessInput(db, input)) {
    return { ok: false, blocked: true, entries: listQuickAccessEntries(db) };
  }

  const canonical = normalizeInputToCanonical(input, true);
  if (!canonical) {
    return { ok: false, blocked: true, entries: listQuickAccessEntries(db) };
  }

  const ts = nowIso();
  const existing = db
    .prepare('SELECT route, pinned FROM quick_access WHERE target_key = ? OR route = ? LIMIT 1')
    .get(canonical.targetKey, canonical.targetKey) as { route: string; pinned: number } | undefined;

  if (input.pinned) {
    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(pin_order), 0) as m FROM quick_access WHERE pinned = 1')
      .get() as { m: number };
    const nextOrder = (Number(maxOrderRow?.m) || 0) + 10;

    if (existing) {
      db.prepare(
        `UPDATE quick_access
         SET pinned = 1,
             pin_order = CASE WHEN pinned = 1 THEN pin_order ELSE ? END,
             hidden = 0,
             updated_at = ?
         WHERE route = ?`
      ).run(nextOrder, ts, existing.route);
    } else {
      db.prepare(
        `INSERT INTO quick_access (
           route, target_key, label, module_id, dest_type, entity_id, params_json,
           parent_breadcrumb, visit_count, last_visited_at, pinned, pin_order, hidden, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, 0, ?, ?)`
      ).run(
        canonical.targetKey,
        canonical.targetKey,
        canonical.label,
        canonical.moduleId,
        canonical.destType,
        canonical.entityId,
        JSON.stringify(canonical.params),
        canonical.parentBreadcrumb,
        ts,
        nextOrder,
        ts,
        ts
      );
    }
  } else if (existing) {
    db.prepare('UPDATE quick_access SET pinned = 0, pin_order = 0, updated_at = ? WHERE route = ?').run(
      ts,
      existing.route
    );
  }

  return { ok: true, entries: listQuickAccessEntries(db) };
}

export function reorderPinnedQuickAccess(
  db: DatabaseSync,
  orderedTargetKeys: string[]
): QuickAccessEntry[] {
  const ts = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const stmt = db.prepare(
      'UPDATE quick_access SET pin_order = ?, updated_at = ? WHERE (target_key = ? OR route = ?) AND pinned = 1'
    );
    orderedTargetKeys.forEach((key, idx) => {
      if (typeof key === 'string' && key.trim()) {
        stmt.run((idx + 1) * 10, ts, key.trim(), key.trim());
      }
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listQuickAccessEntries(db);
}

export function setQuickAccessHidden(
  db: DatabaseSync,
  targetKey: string,
  hidden: boolean
): QuickAccessEntry[] {
  const ts = nowIso();
  db.prepare(
    `UPDATE quick_access
     SET hidden = ?, pinned = CASE WHEN ? = 1 THEN 0 ELSE pinned END, updated_at = ?
     WHERE target_key = ? OR route = ?`
  ).run(hidden ? 1 : 0, hidden ? 1 : 0, ts, targetKey, targetKey);
  return listQuickAccessEntries(db);
}

export function removeQuickAccessEntry(db: DatabaseSync, targetKey: string): QuickAccessEntry[] {
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM quick_access WHERE target_key = ? OR route = ?').run(targetKey, targetKey);
    db.prepare('DELETE FROM quick_access_buckets WHERE target_key = ?').run(targetKey);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listQuickAccessEntries(db);
}

export function resetQuickAccessHistory(
  db: DatabaseSync,
  preservePins = true
): QuickAccessEntry[] {
  const ts = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM quick_access_buckets').run();
    if (preservePins) {
      db.prepare('DELETE FROM quick_access WHERE pinned = 0').run();
      db.prepare('UPDATE quick_access SET visit_count = 0, updated_at = ? WHERE pinned = 1').run(ts);
    } else {
      db.prepare('DELETE FROM quick_access').run();
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return listQuickAccessEntries(db);
}

export function scrubQuickAccessForEntity(db: DatabaseSync, entityId: string): void {
  if (!entityId) return;
  const rows = db
    .prepare(
      'SELECT route, COALESCE(target_key, route) as tk FROM quick_access WHERE entity_id = ? OR route = ? OR target_key = ?'
    )
    .all(entityId, `notes:${entityId}`, `note:${entityId}`) as Array<{ route: string; tk: string }>;
  for (const r of rows) {
    db.prepare('DELETE FROM quick_access WHERE route = ?').run(r.route);
    db.prepare('DELETE FROM quick_access_buckets WHERE target_key = ?').run(r.tk);
  }
  try {
    db.prepare('DELETE FROM gui_session_visits WHERE entity_id = ? OR target_key = ? OR target_key = ?').run(
      entityId,
      `notes:${entityId}`,
      `note:${entityId}`
    );
  } catch {
    // Table may not exist in older fixtures
  }
}

// =============================================================================
// INTELLIGENT LAST-SESSION QUICK ACCESS ENGINE (HUMAN GUI SESSIONS ONLY)
// =============================================================================

export interface GuiSessionStartOptions {
  reason?: 'launch' | 'unlock' | 'restore' | 'activity';
  nowIsoOverride?: string;
  inactivityMinutesOverride?: number;
  rapidRestoreGraceSec?: number;
  forceNew?: boolean;
}

export interface GuiSessionVisitInput extends QuickAccessVisitInput {
  sessionId?: string | null;
  origin?: string;
  debounceMs?: number;
}

export function startOrResumeGuiSession(
  db: DatabaseSync,
  options?: GuiSessionStartOptions
): { sessionId: string; resumed: boolean; startedAt: string; previousCompletedSessionId: string | null } {
  const prefs = getQuickAccessPreferences(db);
  const inactivityMin = options?.inactivityMinutesOverride ?? prefs.sessionInactivityMinutes ?? 30;
  const rapidRestoreGraceMs = (options?.rapidRestoreGraceSec ?? 12) * 1000;
  const nowStr = options?.nowIsoOverride || nowIso();
  const nowMs = Date.parse(nowStr) || Date.now();

  const openSession = db
    .prepare(
      'SELECT id, started_at, last_activity_at FROM gui_navigation_sessions WHERE ended_at IS NULL ORDER BY last_activity_at DESC LIMIT 1'
    )
    .get() as { id: string; started_at: string; last_activity_at: string } | undefined;

  if (openSession) {
    const lastMs = Date.parse(openSession.last_activity_at) || 0;
    const elapsedMs = Math.max(0, nowMs - lastMs);
    if (!options?.forceNew && elapsedMs < inactivityMin * 60 * 1000) {
      db.prepare('UPDATE gui_navigation_sessions SET last_activity_at = ? WHERE id = ?').run(nowStr, openSession.id);
      const prevCompleted = db
        .prepare('SELECT id FROM gui_navigation_sessions WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1')
        .get() as { id: string } | undefined;
      return {
        sessionId: openSession.id,
        resumed: true,
        startedAt: openSession.started_at,
        previousCompletedSessionId: prevCompleted?.id || null,
      };
    }
    // Stale or explicitly replaced open session -> finalize it!
    db.prepare("UPDATE gui_navigation_sessions SET ended_at = last_activity_at, end_reason = ? WHERE id = ?").run(
      options?.forceNew ? 'replaced' : 'inactivity',
      openSession.id
    );
  }

  // Rapid minimize/restore grace: if user minimized and restored within 12s, continue same session!
  if (options?.reason === 'restore') {
    const recentlyClosed = db
      .prepare(
        "SELECT id, started_at, ended_at FROM gui_navigation_sessions WHERE ended_at IS NOT NULL AND end_reason = 'minimized' ORDER BY ended_at DESC LIMIT 1"
      )
      .get() as { id: string; started_at: string; ended_at: string } | undefined;
    if (recentlyClosed) {
      const closedMs = Date.parse(recentlyClosed.ended_at) || 0;
      if (nowMs - closedMs <= rapidRestoreGraceMs) {
        db.prepare('UPDATE gui_navigation_sessions SET ended_at = NULL, end_reason = NULL, last_activity_at = ? WHERE id = ?').run(
          nowStr,
          recentlyClosed.id
        );
        const prevCompleted = db
          .prepare('SELECT id FROM gui_navigation_sessions WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1')
          .get() as { id: string } | undefined;
        return {
          sessionId: recentlyClosed.id,
          resumed: true,
          startedAt: recentlyClosed.started_at,
          previousCompletedSessionId: prevCompleted?.id || null,
        };
      }
    }
  }

  const newSessionId = newId();
  db.prepare(
    'INSERT INTO gui_navigation_sessions (id, started_at, ended_at, last_activity_at, end_reason, inactivity_threshold_min) VALUES (?, ?, NULL, ?, NULL, ?)'
  ).run(newSessionId, nowStr, nowStr, inactivityMin);

  const prevCompleted = db
    .prepare('SELECT id FROM gui_navigation_sessions WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1')
    .get() as { id: string } | undefined;

  return {
    sessionId: newSessionId,
    resumed: false,
    startedAt: nowStr,
    previousCompletedSessionId: prevCompleted?.id || null,
  };
}

export function endGuiSession(
  db: DatabaseSync,
  options?: { sessionId?: string | null; reason?: string; nowIsoOverride?: string }
): { ended: boolean; sessionId: string | null } {
  const nowStr = options?.nowIsoOverride || nowIso();
  const reason = options?.reason || 'window_closed';
  const target = options?.sessionId
    ? (db
        .prepare('SELECT id FROM gui_navigation_sessions WHERE id = ? AND ended_at IS NULL')
        .get(options.sessionId) as { id: string } | undefined)
    : (db
        .prepare('SELECT id FROM gui_navigation_sessions WHERE ended_at IS NULL ORDER BY last_activity_at DESC LIMIT 1')
        .get() as { id: string } | undefined);

  if (!target) return { ended: false, sessionId: null };
  db.prepare('UPDATE gui_navigation_sessions SET ended_at = ?, last_activity_at = ?, end_reason = ? WHERE id = ?').run(
    nowStr,
    nowStr,
    reason,
    target.id
  );
  return { ended: true, sessionId: target.id };
}

export function recordGuiSessionVisit(
  db: DatabaseSync,
  input: GuiSessionVisitInput
): { recorded: boolean; debounced?: boolean; blocked?: boolean; sessionId: string | null; targetKey?: string } {
  // Never track Violet, background API, or automated navigation
  if (input.origin && input.origin !== 'human_gui') {
    return { recorded: false, sessionId: input.sessionId || null };
  }
  if (isBlockedQuickAccessInput(db, input)) {
    return { recorded: false, blocked: true, sessionId: input.sessionId || null };
  }
  const prefs = getQuickAccessPreferences(db);
  if (prefs.paused || prefs.excludedModules.includes(input.moduleId)) {
    return { recorded: false, sessionId: input.sessionId || null };
  }

  const canonical = normalizeInputToCanonical(input, true);
  if (!canonical) return { recorded: false, sessionId: input.sessionId || null };

  const nowStr = input.visitedAt || nowIso();
  const nowMs = Date.parse(nowStr) || Date.now();
  const debounceMs = input.debounceMs ?? 2000;

  let sessionId = input.sessionId || null;
  if (sessionId) {
    const sRow = db
      .prepare('SELECT id, ended_at FROM gui_navigation_sessions WHERE id = ?')
      .get(sessionId) as { id: string; ended_at: string | null } | undefined;
    if (!sRow || sRow.ended_at) {
      sessionId = startOrResumeGuiSession(db, { reason: 'activity', nowIsoOverride: nowStr }).sessionId;
    }
  } else {
    sessionId = startOrResumeGuiSession(db, { reason: 'activity', nowIsoOverride: nowStr }).sessionId;
  }

  const existingVisit = db
    .prepare('SELECT id, last_visited_at FROM gui_session_visits WHERE session_id = ? AND target_key = ?')
    .get(sessionId, canonical.targetKey) as { id: string; last_visited_at: string } | undefined;

  if (existingVisit && debounceMs > 0) {
    const prevMs = Date.parse(existingVisit.last_visited_at) || 0;
    if (nowMs >= prevMs && nowMs - prevMs < debounceMs) {
      db.prepare('UPDATE gui_navigation_sessions SET last_activity_at = ? WHERE id = ?').run(nowStr, sessionId);
      return { recorded: false, debounced: true, sessionId, targetKey: canonical.targetKey };
    }
  }

  const id = existingVisit?.id || newId();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO gui_session_visits (
         id, session_id, target_key, module_id, dest_type, entity_id, params_json, label,
         parent_breadcrumb, visit_count, active_engagement_sec, first_visited_at, last_visited_at, hidden
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, 0)
       ON CONFLICT(session_id, target_key) DO UPDATE SET
         label = excluded.label,
         params_json = excluded.params_json,
         parent_breadcrumb = CASE WHEN excluded.parent_breadcrumb <> '' THEN excluded.parent_breadcrumb ELSE gui_session_visits.parent_breadcrumb END,
         visit_count = gui_session_visits.visit_count + 1,
         last_visited_at = CASE WHEN excluded.last_visited_at > gui_session_visits.last_visited_at THEN excluded.last_visited_at ELSE gui_session_visits.last_visited_at END,
         hidden = 0`
    ).run(
      id,
      sessionId,
      canonical.targetKey,
      canonical.moduleId,
      canonical.destType,
      canonical.entityId,
      JSON.stringify(canonical.params),
      canonical.label,
      canonical.parentBreadcrumb,
      nowStr,
      nowStr
    );
    db.prepare('UPDATE gui_navigation_sessions SET last_activity_at = ? WHERE id = ?').run(nowStr, sessionId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { recorded: true, sessionId, targetKey: canonical.targetKey };
}

export function recordGuiSessionEngagement(
  db: DatabaseSync,
  params: {
    sessionId: string;
    targetKey: string;
    activeSeconds: number;
    isFocused?: boolean;
    isIdle?: boolean;
    nowIsoOverride?: string;
  }
): { updated: boolean } {
  if (params.isFocused === false || params.isIdle === true) return { updated: false };
  const sec = Math.min(300, Math.max(0, Math.round(Number(params.activeSeconds || 0))));
  if (!params.sessionId || !params.targetKey || sec <= 0) return { updated: false };
  const nowStr = params.nowIsoOverride || nowIso();

  const res = db
    .prepare(
      `UPDATE gui_session_visits
       SET active_engagement_sec = active_engagement_sec + ?, last_visited_at = CASE WHEN ? > last_visited_at THEN ? ELSE last_visited_at END
       WHERE session_id = ? AND target_key = ?`
    )
    .run(sec, nowStr, nowStr, params.sessionId, params.targetKey);

  if (Number(res.changes || 0) > 0) {
    db.prepare('UPDATE gui_navigation_sessions SET last_activity_at = ? WHERE id = ? AND ended_at IS NULL').run(
      nowStr,
      params.sessionId
    );
    return { updated: true };
  }
  return { updated: false };
}

export function listSessionQuickAccess(
  db: DatabaseSync,
  options?: {
    view?: 'last_session' | 'current_session';
    limit?: number;
    activeSessionId?: string | null;
  }
): SessionQuickAccessResponse {
  const prefs = getQuickAccessPreferences(db);
  const view = options?.view === 'current_session' ? 'current_session' : 'last_session';
  const maxShortcuts = Math.max(1, Math.min(20, options?.limit ?? prefs.maxShortcuts ?? 8));
  const sessionInactivityMinutes = prefs.sessionInactivityMinutes ?? 30;
  const excludedSet = new Set<string>(prefs.excludedModules);

  // Pinned shortcuts are stored independently and preserved across sessions
  const pinned = listQuickAccessEntries(db, { modeOverride: 'pinned_only', limit: 30 });
  const pinnedKeys = new Set(pinned.map((p) => p.targetKey));

  const activeSession = db
    .prepare('SELECT id, started_at FROM gui_navigation_sessions WHERE ended_at IS NULL ORDER BY last_activity_at DESC LIMIT 1')
    .get() as { id: string; started_at: string } | undefined;

  const activeId = options?.activeSessionId || activeSession?.id || null;

  const sourceSession =
    view === 'current_session'
      ? (activeId
          ? (db
              .prepare('SELECT id, started_at, ended_at FROM gui_navigation_sessions WHERE id = ?')
              .get(activeId) as { id: string; started_at: string; ended_at: string | null } | undefined)
          : undefined)
      : (db
          .prepare(
            `SELECT id, started_at, ended_at FROM gui_navigation_sessions
             WHERE ended_at IS NOT NULL ${activeId ? 'AND id != ?' : ''}
             ORDER BY ended_at DESC LIMIT 1`
          )
          .get(...(activeId ? [activeId] : [])) as
          | { id: string; started_at: string; ended_at: string | null }
          | undefined);

  if (!sourceSession) {
    return {
      view,
      maxShortcuts,
      sessionInactivityMinutes,
      activeSessionId: activeId,
      sourceSessionId: null,
      sourceSessionStartedAt: null,
      sourceSessionEndedAt: null,
      pinned,
      recommendations: [],
    };
  }

  const visitRows = db
    .prepare(
      `SELECT target_key, module_id, dest_type, entity_id, params_json, label, parent_breadcrumb,
              visit_count, active_engagement_sec, first_visited_at, last_visited_at
       FROM gui_session_visits
       WHERE session_id = ? AND hidden = 0`
    )
    .all(sourceSession.id) as Array<{
    target_key: string;
    module_id: string;
    dest_type: string;
    entity_id: string | null;
    params_json: string | null;
    label: string;
    parent_breadcrumb: string | null;
    visit_count: number;
    active_engagement_sec: number;
    first_visited_at: string;
    last_visited_at: string;
  }>;

  type CandidateItem = {
    entry: QuickAccessEntry;
    visits: number;
    lastMs: number;
    engagementSec: number;
  };

  const candidates: CandidateItem[] = [];
  for (const r of visitRows) {
    if (pinnedKeys.has(r.target_key)) continue;
    if (excludedSet.has(r.module_id)) continue;
    if (
      isBlockedQuickAccessInput(db, {
        targetKey: r.target_key,
        route: r.target_key,
        moduleId: r.module_id as ModuleId,
        entityId: r.entity_id,
        label: r.label,
      })
    ) {
      continue;
    }

    const syntheticRow: QuickAccessRow = {
      route: r.target_key,
      target_key: r.target_key,
      label: r.label,
      module_id: r.module_id,
      dest_type: r.dest_type,
      entity_id: r.entity_id,
      params_json: r.params_json,
      parent_breadcrumb: r.parent_breadcrumb,
      visit_count: r.visit_count,
      last_visited_at: r.last_visited_at,
      pinned: 0,
      pin_order: 0,
      hidden: 0,
    };
    const live = resolveLiveDestination(db, syntheticRow);
    if (live.vaultBlocked || live.availability === 'deleted') continue;

    candidates.push({
      entry: {
        targetKey: r.target_key,
        route: r.target_key,
        label: live.label,
        parentBreadcrumb: live.parentBreadcrumb,
        moduleId: live.moduleId,
        destType: r.dest_type as QuickAccessDestType,
        entityId: r.entity_id,
        params: live.params,
        visitCount: Number(r.visit_count || 0),
        windowVisitCount: Number(r.visit_count || 0),
        lastVisitedAt: r.last_visited_at,
        pinned: false,
        pinOrder: 0,
        hidden: false,
        availability: live.availability,
        fallbackTarget: live.fallbackTarget,
      },
      visits: Math.max(1, Number(r.visit_count || 1)),
      lastMs: Date.parse(r.last_visited_at) || 0,
      engagementSec: Math.max(0, Number(r.active_engagement_sec || 0)),
    });
  }

  const maxVisits = candidates.reduce((m, c) => Math.max(m, c.visits), 1);
  const maxEngagement = candidates.reduce((m, c) => Math.max(m, c.engagementSec), 0);
  const minMs = candidates.reduce((m, c) => Math.min(m, c.lastMs), Number.POSITIVE_INFINITY);
  const maxMs = candidates.reduce((m, c) => Math.max(m, c.lastMs), 0);
  const msSpan = maxMs > minMs ? maxMs - minMs : 0;

  const scored = candidates
    .map((c) => {
      const freqNorm = c.visits / maxVisits;
      const recencyNorm = msSpan > 0 ? (c.lastMs - minMs) / msSpan : 1;
      const engageNorm = maxEngagement > 0 ? c.engagementSec / maxEngagement : 0;
      const score = Number((0.55 * freqNorm + 0.30 * recencyNorm + 0.15 * engageNorm).toFixed(6));
      return {
        ...c.entry,
        activeEngagementSec: c.engagementSec,
        sessionScore: score,
      };
    })
    .sort((a, b) => {
      if (Math.abs((b.sessionScore || 0) - (a.sessionScore || 0)) > 1e-6) {
        return (b.sessionScore || 0) - (a.sessionScore || 0);
      }
      if (b.visitCount !== a.visitCount) return b.visitCount - a.visitCount;
      return b.lastVisitedAt.localeCompare(a.lastVisitedAt);
    })
    .slice(0, maxShortcuts);

  return {
    view,
    maxShortcuts,
    sessionInactivityMinutes,
    activeSessionId: activeId,
    sourceSessionId: sourceSession.id,
    sourceSessionStartedAt: sourceSession.started_at,
    sourceSessionEndedAt: sourceSession.ended_at,
    pinned,
    recommendations: scored,
  };
}

export function removeSessionRecommendation(
  db: DatabaseSync,
  targetKey: string,
  sessionId?: string | null
): void {
  if (!targetKey) return;
  if (sessionId) {
    db.prepare('UPDATE gui_session_visits SET hidden = 1 WHERE session_id = ? AND target_key = ?').run(
      sessionId,
      targetKey
    );
  } else {
    db.prepare('UPDATE gui_session_visits SET hidden = 1 WHERE target_key = ?').run(targetKey);
  }
}

export function resetLastSessionRecommendations(db: DatabaseSync, sessionId?: string | null): void {
  if (sessionId) {
    db.prepare('DELETE FROM gui_session_visits WHERE session_id = ?').run(sessionId);
    return;
  }
  const latestCompleted = db
    .prepare('SELECT id FROM gui_navigation_sessions WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1')
    .get() as { id: string } | undefined;
  if (latestCompleted) {
    db.prepare('DELETE FROM gui_session_visits WHERE session_id = ?').run(latestCompleted.id);
  }
}

