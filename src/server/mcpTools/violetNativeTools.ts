import { z } from 'zod';
import { todayLocalDate } from '../../shared/domainLogic';
import { isHardExcludedTarget, type McpModuleId } from '../../shared/mcpTypes';
import type { ActiveTimeSegment } from '../../shared/analyticsTypes';
import { resolveActivityCategorySelection } from '../activityCategoryService';
import { newId, nowIso } from '../db';
import {
  getReminderSeriesSummaries,
  isValidHHMM,
  isValidLocalDate,
  isVaultEntityId,
  mapTaskRow,
} from '../integrationService';
import { McpAuthError, type AuthenticatedMcpClient } from '../mcpAuthService';
import { globalOperationCoordinator, OperationConflictError } from '../operationCoordinator';
import { listQuickAccessEntries } from '../quickAccessService';
import { clampLimit, parseJsonSafe, type McpToolDefinition, type McpToolRuntime } from './types';

function canReadMod(client: AuthenticatedMcpClient, mod: McpModuleId): boolean {
  if (isHardExcludedTarget(mod)) return false;
  if (mod === 'finance' && !client.financialOptIn) return false;
  return Boolean(client.permissions[mod]?.read);
}

function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function computeFuzzySimilarity(queryRaw: string, candidateRaw: string): number {
  const q = normalizeSearchText(queryRaw);
  const c = normalizeSearchText(candidateRaw);
  if (!q || !c) return 0;
  if (q === c) return 1.0;

  // Acronym match (e.g., "DSP" -> "Digital Signal Processing")
  const cTokens = c.split(' ').filter(Boolean);
  const acronym = cTokens.map((t) => t[0]).join('');
  if (q.length >= 2 && q === acronym) return 0.94;

  if (c.startsWith(q)) {
    const ratio = q.length / Math.max(c.length, 1);
    return Number((0.86 + 0.12 * ratio).toFixed(4));
  }
  if (c.includes(q)) {
    const ratio = q.length / Math.max(c.length, 1);
    return Number((0.78 + 0.14 * ratio).toFixed(4));
  }

  // Whole-string Levenshtein similarity
  const maxLen = Math.max(q.length, c.length);
  const wholeLev = 1 - levenshteinDistance(q, c) / Math.max(maxLen, 1);

  // Token-level best similarity (handles typos like "AI assisstant" -> "AI ASSISSTENT")
  const qTokens = q.split(' ').filter(Boolean);
  let tokenSum = 0;
  for (const qt of qTokens) {
    let bestToken = 0;
    for (const ct of cTokens) {
      if (qt === ct) {
        bestToken = 1;
        break;
      }
      if (ct.startsWith(qt) || qt.startsWith(ct)) {
        bestToken = Math.max(bestToken, 0.85);
      }
      const d = levenshteinDistance(qt, ct);
      const sim = 1 - d / Math.max(qt.length, ct.length, 1);
      if (sim > bestToken) bestToken = sim;
    }
    tokenSum += bestToken;
  }
  const tokenScore = qTokens.length > 0 ? tokenSum / qTokens.length : 0;

  // Length penalty when candidate has many extra unmatched tokens
  const extraTokenPenalty = cTokens.length > qTokens.length ? Math.min(0.12, (cTokens.length - qTokens.length) * 0.03) : 0;
  const blended = Math.max(wholeLev, tokenScore - extraTokenPenalty);
  return Number(Math.max(0, Math.min(0.99, blended)).toFixed(4));
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

type VioletNavModule =
  | 'home'
  | 'planner'
  | 'reminders'
  | 'notes'
  | 'study-hub'
  | 'projects'
  | 'future-plans'
  | 'resources'
  | 'tools-components'
  | 'study-log'
  | 'money-manager'
  | 'other-skills'
  | 'revision-review'
  | 'progress'
  | 'settings';

interface VioletNavLocation {
  module: VioletNavModule;
  subView?: string;
  settingsTab?: string;
  studySectionId?: string | null;
  studyGroupId?: string | null;
  subjectId?: string | null;
  projectId?: string | null;
  projectSection?: 'overview' | 'milestones' | 'requirements' | 'notes' | 'logs' | 'ideas' | 'settings';
  noteId?: string | null;
  folderId?: string | null;
}

interface ResolvedEntityCandidate {
  id: string;
  title: string;
  type: string;
  module: string;
  matchConfidence: number;
  subtitle?: string;
  matchedVia?: 'alias' | 'title';
  location?: VioletNavLocation;
}

const STATIC_NAVIGATION_MODULES: Array<{ id: string; title: string; aliases: string[]; module: VioletNavModule; settingsTab?: string }> = [
  { id: 'home', title: 'Home Dashboard', aliases: ['home', 'dashboard', 'overview'], module: 'home' },
  { id: 'planner', title: 'Planner', aliases: ['planner', 'schedule', 'tasks', 'calendar'], module: 'planner' },
  { id: 'reminders', title: 'Reminders', aliases: ['reminders', 'alerts', 'notifications'], module: 'reminders' },
  { id: 'notes', title: 'Notes', aliases: ['notes', 'general notes', 'notebook'], module: 'notes' },
  { id: 'study-hub', title: 'Study Hub', aliases: ['study hub', 'academics', 'subjects', 'semester', 'gate'], module: 'study-hub' },
  { id: 'projects', title: 'Projects', aliases: ['projects', 'project workspace'], module: 'projects' },
  { id: 'future-plans', title: 'Future Plans', aliases: ['future plans', 'goals', 'roadmap'], module: 'future-plans' },
  { id: 'resources', title: 'Resources', aliases: ['resources', 'bookmarks', 'links'], module: 'resources' },
  { id: 'tools-components', title: 'Tools & Components', aliases: ['tools', 'components', 'inventory', 'hardware'], module: 'tools-components' },
  { id: 'study-log', title: 'Activity Log', aliases: ['study log', 'activity log', 'timer', 'focus'], module: 'study-log' },
  { id: 'money-manager', title: 'Money Manager', aliases: ['money', 'finance', 'expenses', 'transactions', 'money manager'], module: 'money-manager' },
  { id: 'other-skills', title: 'Other Skills & Books', aliases: ['skills', 'books', 'reading', 'other skills'], module: 'other-skills' },
  { id: 'revision-review', title: 'Revision & Review', aliases: ['revision', 'review', 'spaced repetition'], module: 'revision-review' },
  { id: 'progress', title: 'Progress Analytics', aliases: ['progress', 'analytics', 'stats', 'charts'], module: 'progress' },
  { id: 'settings', title: 'Settings', aliases: ['settings', 'preferences'], module: 'settings' },
  { id: 'settings:ai-integrations', title: 'Settings → AI & Integrations', aliases: ['ai settings', 'mcp settings', 'ai integrations', 'violet settings'], module: 'settings', settingsTab: 'ai-integrations' },
  { id: 'settings:appearance', title: 'Settings → Appearance', aliases: ['appearance', 'theme settings', 'themes'], module: 'settings', settingsTab: 'appearance' },
  { id: 'settings:security', title: 'Settings → Security & App Lock', aliases: ['security settings', 'app lock'], module: 'settings', settingsTab: 'security' },
  { id: 'settings:backup', title: 'Settings → Backups & Storage', aliases: ['backup settings', 'backups'], module: 'settings', settingsTab: 'backup' },
  { id: 'settings:shortcuts', title: 'Settings → Keyboard Shortcuts', aliases: ['shortcuts', 'keyboard shortcuts'], module: 'settings', settingsTab: 'shortcuts' },
];

export function buildVioletNativeTools(rt: McpToolRuntime): McpToolDefinition[] {
  return [
    // =========================================================================
    // 1. FAST FUZZY ENTITY RESOLUTION & ALIASES
    // =========================================================================
    {
      name: 'resolve_entity',
      title: 'Resolve Workspace Entity by Name or Alias',
      description:
        'Fast typo-tolerant fuzzy and alias lookup across projects, subjects, semesters, notes, tasks, components, reminders, resources, books, skills, and activity categories. Returns exact match or structured disambiguation candidates.',
      module: 'global',
      action: 'search',
      category: 'discovery',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        query: z.string().min(1).max(200),
        types: z
          .array(
            z.enum([
              'project',
              'subject',
              'semester',
              'study_group',
              'study_section',
              'note',
              'task',
              'component',
              'reminder',
              'resource',
              'book',
              'skill',
              'activity_category',
            ])
          )
          .max(13)
          .optional(),
        minConfidence: z.number().min(0.3).max(1).optional(),
        limit: z.number().int().min(1).max(15).optional(),
      },
      handler: async (args, ctx) => {
        const query = String(args.query || '').trim();
        if (/(safe_?note|safe_?folder|safe_?shared|vault|security_cred|pin_?hash|recovery_?key)/i.test(query)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes & Vault entities cannot be resolved via MCP.');
        }

        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const requestedTypes = new Set(
          Array.isArray(args.types) && args.types.length > 0
            ? (args.types as string[])
            : [
                'project',
                'subject',
                'semester',
                'study_group',
                'study_section',
                'note',
                'task',
                'component',
                'reminder',
                'resource',
                'book',
                'skill',
                'activity_category',
              ]
        );
        const minConfidence = Number(args.minConfidence ?? 0.55);
        const limit = clampLimit(args.limit, 6, 15);
        const candidates: ResolvedEntityCandidate[] = [];
        const seen = new Set<string>();

        const pushCandidate = (cand: ResolvedEntityCandidate) => {
          if (cand.matchConfidence < minConfidence) return;
          const key = `${cand.type}:${cand.id}`;
          const prevIdx = candidates.findIndex((c) => `${c.type}:${c.id}` === key);
          if (prevIdx >= 0) {
            if (cand.matchConfidence > candidates[prevIdx].matchConfidence) {
              candidates[prevIdx] = cand;
            }
            return;
          }
          seen.add(key);
          candidates.push(cand);
        };

        // 1. Check custom entity_aliases first (boosted confidence)
        const aliasRows = rt.db
          .prepare('SELECT entity_type, entity_id, alias FROM entity_aliases')
          .all() as Array<{ entity_type: string; entity_id: string; alias: string }>;
        const aliasBoostMap = new Map<string, number>();
        for (const a of aliasRows) {
          if (!requestedTypes.has(a.entity_type)) continue;
          if (isVaultEntityId(rt.db, a.entity_id) || isHardExcludedTarget(a.entity_type)) continue;
          const sim = computeFuzzySimilarity(query, a.alias);
          if (sim >= 0.72) {
            const key = `${a.entity_type}:${a.entity_id}`;
            const boosted = sim >= 0.99 ? 1.0 : Number(Math.min(0.98, sim + 0.08).toFixed(4));
            if ((aliasBoostMap.get(key) || 0) < boosted) {
              aliasBoostMap.set(key, boosted);
            }
          }
        }

        const scoreWithAlias = (type: string, id: string, title: string): { score: number; matchedVia: 'alias' | 'title' } => {
          const titleScore = computeFuzzySimilarity(query, title);
          const aliasScore = aliasBoostMap.get(`${type}:${id}`) || 0;
          if (aliasScore > titleScore) return { score: aliasScore, matchedVia: 'alias' };
          return { score: titleScore, matchedVia: 'title' };
        };

        if (requestedTypes.has('project') && canReadMod(freshClient, 'projects')) {
          const allowed = freshClient.scopes.allowedProjectIds;
          const rows = rt.db
            .prepare('SELECT id, title, status, category FROM projects WHERE deleted_at IS NULL')
            .all() as Array<{ id: string; title: string; status: string; category: string }>;
          for (const r of rows) {
            if (allowed && allowed.length > 0 && !allowed.includes(r.id)) continue;
            const { score, matchedVia } = scoreWithAlias('project', r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: 'project',
              module: 'projects',
              matchConfidence: score,
              subtitle: r.status,
              matchedVia,
              location: { module: 'projects', projectId: r.id, projectSection: 'overview' },
            });
          }
        }

        if (requestedTypes.has('subject') && canReadMod(freshClient, 'study_hub')) {
          const allowed = freshClient.scopes.allowedSubjectIds;
          const rows = rt.db
            .prepare(
              `SELECT a.id, a.name, a.code, a.section_id, a.group_id, a.semester_number
               FROM academic_subjects a WHERE a.deleted_at IS NULL`
            )
            .all() as Array<{
            id: string;
            name: string;
            code: string | null;
            section_id: string | null;
            group_id: string | null;
            semester_number: number | null;
          }>;
          for (const r of rows) {
            if (allowed && allowed.length > 0 && !allowed.includes(r.id)) continue;
            const nameMatch = scoreWithAlias('subject', r.id, r.name);
            const codeSim = r.code ? computeFuzzySimilarity(query, r.code) : 0;
            const bestScore = Math.max(nameMatch.score, codeSim);
            pushCandidate({
              id: r.id,
              title: r.name,
              type: 'subject',
              module: 'study-hub',
              matchConfidence: bestScore,
              subtitle: r.code || (r.semester_number ? `Semester ${r.semester_number}` : 'Subject'),
              matchedVia: nameMatch.matchedVia,
              location: {
                module: 'study-hub',
                studySectionId: r.section_id,
                studyGroupId: r.group_id,
                subjectId: r.id,
              },
            });
          }
        }

        if ((requestedTypes.has('semester') || requestedTypes.has('study_group')) && canReadMod(freshClient, 'study_hub')) {
          const rows = rt.db
            .prepare('SELECT id, name, section_id FROM study_groups WHERE deleted_at IS NULL')
            .all() as Array<{ id: string; name: string; section_id: string }>;
          for (const r of rows) {
            const type = /semester/i.test(r.name) && requestedTypes.has('semester') ? 'semester' : 'study_group';
            if (!requestedTypes.has(type)) continue;
            const { score, matchedVia } = scoreWithAlias(type, r.id, r.name);
            pushCandidate({
              id: r.id,
              title: r.name,
              type,
              module: 'study-hub',
              matchConfidence: score,
              matchedVia,
              location: { module: 'study-hub', studySectionId: r.section_id, studyGroupId: r.id },
            });
          }
        }

        if (requestedTypes.has('study_section') && canReadMod(freshClient, 'study_hub')) {
          const rows = rt.db
            .prepare('SELECT id, name FROM study_sections WHERE deleted_at IS NULL')
            .all() as Array<{ id: string; name: string }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('study_section', r.id, r.name);
            pushCandidate({
              id: r.id,
              title: r.name,
              type: 'study_section',
              module: 'study-hub',
              matchConfidence: score,
              matchedVia,
              location: { module: 'study-hub', studySectionId: r.id },
            });
          }
        }

        if (requestedTypes.has('note') && canReadMod(freshClient, 'notes')) {
          const allowed = freshClient.scopes.allowedFolderIds;
          const rows = rt.db
            .prepare('SELECT id, title, folder_id FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200')
            .all() as Array<{ id: string; title: string; folder_id: string | null }>;
          for (const r of rows) {
            if (allowed && allowed.length > 0 && (!r.folder_id || !allowed.includes(r.folder_id))) continue;
            const { score, matchedVia } = scoreWithAlias('note', r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: 'note',
              module: 'notes',
              matchConfidence: score,
              matchedVia,
              location: { module: 'notes', noteId: r.id, folderId: r.folder_id },
            });
          }
        }

        if (requestedTypes.has('task') && canReadMod(freshClient, 'tasks')) {
          const rows = rt.db
            .prepare('SELECT id, title, completed, due_date FROM tasks WHERE deleted_at IS NULL ORDER BY completed ASC, updated_at DESC LIMIT 200')
            .all() as Array<{ id: string; title: string; completed: number; due_date: string | null }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('task', r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: 'task',
              module: 'planner',
              matchConfidence: score,
              subtitle: r.completed ? 'Completed' : r.due_date ? `Due ${r.due_date}` : 'Open Task',
              matchedVia,
              location: { module: 'planner', subView: 'tasks' },
            });
          }
        }

        if (requestedTypes.has('component') && canReadMod(freshClient, 'inventory')) {
          const rows = rt.db
            .prepare('SELECT id, name, quantity, unit FROM inventory_items WHERE deleted_at IS NULL LIMIT 200')
            .all() as Array<{ id: string; name: string; quantity: number; unit: string }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('component', r.id, r.name);
            pushCandidate({
              id: r.id,
              title: r.name,
              type: 'component',
              module: 'tools-components',
              matchConfidence: score,
              subtitle: `${r.quantity} ${r.unit}`,
              matchedVia,
              location: { module: 'tools-components' },
            });
          }
        }

        if (requestedTypes.has('reminder') && canReadMod(freshClient, 'reminders')) {
          const rows = rt.db
            .prepare('SELECT id, title, date, time FROM reminders WHERE deleted_at IS NULL LIMIT 150')
            .all() as Array<{ id: string; title: string; date: string; time: string }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('reminder', r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: 'reminder',
              module: 'reminders',
              matchConfidence: score,
              subtitle: `${r.date} ${r.time}`,
              matchedVia,
              location: { module: 'reminders' },
            });
          }
        }

        if (requestedTypes.has('resource') && canReadMod(freshClient, 'resources')) {
          const rows = rt.db
            .prepare('SELECT id, title, url FROM resources WHERE deleted_at IS NULL LIMIT 150')
            .all() as Array<{ id: string; title: string; url: string }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('resource', r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: 'resource',
              module: 'resources',
              matchConfidence: score,
              subtitle: r.url,
              matchedVia,
              location: { module: 'resources' },
            });
          }
        }

        if ((requestedTypes.has('book') || requestedTypes.has('skill')) && canReadMod(freshClient, 'learning')) {
          const rows = rt.db
            .prepare('SELECT id, title, type, status FROM learning_items WHERE deleted_at IS NULL LIMIT 150')
            .all() as Array<{ id: string; title: string; type: string; status: string }>;
          for (const r of rows) {
            const entType = r.type === 'book' ? 'book' : 'skill';
            if (!requestedTypes.has(entType)) continue;
            const { score, matchedVia } = scoreWithAlias(entType, r.id, r.title);
            pushCandidate({
              id: r.id,
              title: r.title,
              type: entType,
              module: 'other-skills',
              matchConfidence: score,
              subtitle: r.status,
              matchedVia,
              location: { module: 'other-skills' },
            });
          }
        }

        if (requestedTypes.has('activity_category') && canReadMod(freshClient, 'sessions')) {
          const rows = rt.db
            .prepare('SELECT id, name FROM activity_categories WHERE deleted_at IS NULL')
            .all() as Array<{ id: string; name: string }>;
          for (const r of rows) {
            const { score, matchedVia } = scoreWithAlias('activity_category', r.id, r.name);
            pushCandidate({
              id: r.id,
              title: r.name,
              type: 'activity_category',
              module: 'study-log',
              matchConfidence: score,
              matchedVia,
              location: { module: 'study-log' },
            });
          }
        }

        candidates.sort((a, b) => b.matchConfidence - a.matchConfidence);
        const top = candidates.slice(0, limit);
        const best = top[0] || null;
        const second = top[1] || null;
        const isUnambiguous = Boolean(
          best && (best.matchConfidence >= 0.85 || !second || best.matchConfidence - second.matchConfidence >= 0.12)
        );

        return {
          data: {
            query,
            resolved: isUnambiguous && best !== null,
            ambiguous: !isUnambiguous && top.length > 1,
            bestMatch: best,
            entity: isUnambiguous && best ? best : null,
            candidates: top,
            count: top.length,
          },
          auditSummary: `Resolved entity "${query}" (${top.length} candidate${top.length === 1 ? '' : 's'})`,
        };
      },
    },
    {
      name: 'manage_entity_alias',
      title: 'Manage Custom Entity Aliases',
      description: 'Add, list, or remove custom spoken aliases for projects, subjects, notes, tasks, or activity categories.',
      module: 'global',
      action: 'update',
      category: 'discovery',
      inputShape: {
        operation: z.enum(['add', 'list', 'remove']).optional(),
        action: z.enum(['add', 'list', 'remove']).optional(),
        entityType: z.string().max(40).optional(),
        entityId: z.string().max(120).optional(),
        alias: z.string().max(120).optional(),
        aliasId: z.string().max(120).optional(),
      },
      handler: async (args) => {
        const op = String(args.operation || args.action || '').trim();
        if (!op || !['add', 'list', 'remove'].includes(op)) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'operation (add, list, or remove) is required.');
        }
        if (op === 'list') {
          const rows = rt.db
            .prepare('SELECT id, entity_type as entityType, entity_id as entityId, alias, created_at as createdAt FROM entity_aliases ORDER BY created_at DESC LIMIT 100')
            .all();
          return { data: { aliases: rows, count: rows.length }, auditSummary: `Listed ${rows.length} entity aliases` };
        }
        if (op === 'remove') {
          if (!args.aliasId) throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'aliasId is required to remove an alias.');
          rt.db.prepare('DELETE FROM entity_aliases WHERE id = ?').run(String(args.aliasId));
          return { data: { removed: true, aliasId: String(args.aliasId) }, auditSummary: `Removed entity alias ${String(args.aliasId)}` };
        }
        const entityType = String(args.entityType || '').trim();
        const entityId = String(args.entityId || '').trim();
        const alias = String(args.alias || '').trim();
        if (!entityType || !entityId || !alias) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'entityType, entityId, and alias are required.');
        }
        if (isHardExcludedTarget(entityType) || isVaultEntityId(rt.db, entityId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot create aliases for Vault entities.');
        }
        const normalizedAlias = normalizeSearchText(alias);
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO entity_aliases (id, entity_type, entity_id, alias, normalized_alias, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(entity_type, normalized_alias) DO UPDATE SET entity_id = excluded.entity_id, alias = excluded.alias`
          )
          .run(id, entityType, entityId, alias, normalizedAlias, ts);
        return {
          data: { id, entityType, entityId, alias },
          affectedIds: [entityId],
          auditSummary: `Saved alias "${alias}" for ${entityType}:${entityId}`,
        };
      },
    },

    // =========================================================================
    // 2. COMPACT ASSISTANT CONTEXT SNAPSHOT (4096-TOKEN OPTIMIZED)
    // =========================================================================
    {
      name: 'get_assistant_context',
      title: 'Get Compact Assistant Context Snapshot',
      description:
        'Return a fast, selective, token-budgeted workspace context snapshot (active activity, today tasks, upcoming reminders, recent notes, active projects, current GUI view, Quick Access) filtered by client permissions and permanently excluding Safe Notes Vault.',
      module: 'global',
      action: 'read',
      category: 'discovery',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        fields: z
          .array(
            z.enum([
              'active_activity',
              'today_tasks',
              'tasks_today',
              'upcoming_reminders',
              'recent_notes',
              'active_projects',
              'current_view',
              'recent_quick_access',
              'study_summary',
            ])
          )
          .optional(),
        include: z
          .array(
            z.enum([
              'active_activity',
              'today_tasks',
              'tasks_today',
              'upcoming_reminders',
              'recent_notes',
              'active_projects',
              'current_view',
              'recent_quick_access',
              'study_summary',
            ])
          )
          .optional(),
        limitPerSection: z.number().int().min(1).max(15).optional(),
      },
      handler: async (args, ctx) => {
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const rawFields = Array.isArray(args.fields) && args.fields.length > 0
          ? (args.fields as string[])
          : Array.isArray(args.include) && args.include.length > 0
            ? (args.include as string[])
            : ['active_activity', 'today_tasks', 'upcoming_reminders', 'active_projects', 'current_view'];
        const fields = new Set(rawFields.map((f) => (f === 'tasks_today' ? 'today_tasks' : f)));
        const lim = clampLimit(args.limitPerSection, 6, 15);
        const today = todayLocalDate();
        const snapshot: Record<string, unknown> = {
          today,
          freshness: {
            generatedAt: nowIso(),
            dataRevision: rt.auth.getRevision(),
            guiConnected: globalOperationCoordinator.getGuiViewState().guiConnected,
          },
        };

        if (fields.has('active_activity') && canReadMod(freshClient, 'sessions')) {
          const row = rt.db
            .prepare('SELECT id, title, category, status, accumulated_sec, started_at, last_resumed_at, revision, last_origin FROM active_sessions LIMIT 1')
            .get() as Record<string, unknown> | undefined;
          if (row) {
            const runningExtra =
              row.status === 'running'
                ? Math.max(0, Math.floor((Date.now() - Date.parse(String(row.last_resumed_at))) / 1000))
                : 0;
            snapshot.activeActivity = {
              id: String(row.id),
              title: String(row.title),
              category: String(row.category || 'Personal'),
              status: String(row.status),
              elapsedSec: Number(row.accumulated_sec || 0) + runningExtra,
              revision: Number(row.revision ?? 1),
              lastOrigin: String(row.last_origin || 'human_gui'),
            };
          } else {
            snapshot.activeActivity = null;
          }
        }

        if (fields.has('today_tasks') && canReadMod(freshClient, 'tasks')) {
          const rows = rt.db
            .prepare(
              `SELECT * FROM tasks WHERE deleted_at IS NULL AND completed = 0
               ORDER BY (due_date IS NULL) ASC, due_date ASC, priority DESC LIMIT ?`
            )
            .all(lim) as Array<Record<string, unknown>>;
          snapshot.todayTasks = rows.map((r) => {
            const t = mapTaskRow(r);
            return {
              id: t.id,
              title: t.title,
              priority: t.priority,
              dueDate: t.dueDate,
              dueTime: t.dueTime,
              targetDurationMin: t.targetDurationMin,
              revision: Number(r.revision ?? 1),
            };
          });
        }

        if (fields.has('upcoming_reminders') && canReadMod(freshClient, 'reminders')) {
          const series = getReminderSeriesSummaries(rt.db, { view: 'all' })
            .series.filter((s) => s.enabled && !s.paused && (s.hasToday || s.nextOccurrence))
            .slice(0, lim);
          snapshot.upcomingReminders = series.map((s) => ({
            id: s.id,
            title: s.title,
            date: s.nextOccurrence?.effectiveDate || s.reminder.date,
            time: s.nextOccurrence?.effectiveTime || s.reminder.time,
            isTaskLinked: s.isTaskLinked,
          }));
        }

        if (fields.has('recent_notes') && canReadMod(freshClient, 'notes')) {
          const allowed = freshClient.scopes.allowedFolderIds;
          const rows = rt.db
            .prepare(
              `SELECT n.id, n.title, n.folder_id, c.revision, n.updated_at
               FROM notes n JOIN shared_note_contents c ON c.id = n.shared_content_id
               WHERE n.deleted_at IS NULL ORDER BY n.updated_at DESC LIMIT 30`
            )
            .all() as Array<{ id: string; title: string; folder_id: string | null; revision: number; updated_at: string }>;
          snapshot.recentNotes = rows
            .filter((r) => !allowed || allowed.length === 0 || (r.folder_id && allowed.includes(r.folder_id)))
            .slice(0, lim)
            .map((r) => ({ id: r.id, title: r.title, revision: r.revision, updatedAt: r.updated_at }));
        }

        if (fields.has('active_projects') && canReadMod(freshClient, 'projects')) {
          const allowed = freshClient.scopes.allowedProjectIds;
          const rows = rt.db
            .prepare("SELECT id, title, status, current_stage, revision FROM projects WHERE deleted_at IS NULL AND status IN ('In Progress', 'Yet to Start') ORDER BY updated_at DESC LIMIT 30")
            .all() as Array<{ id: string; title: string; status: string; current_stage: string; revision: number }>;
          snapshot.activeProjects = rows
            .filter((r) => !allowed || allowed.length === 0 || allowed.includes(r.id))
            .slice(0, lim)
            .map((r) => ({ id: r.id, title: r.title, status: r.status, stage: r.current_stage, revision: r.revision }));
        }

        if (fields.has('current_view')) {
          const view = globalOperationCoordinator.getGuiViewState();
          const activeMod = view.activeLocation?.moduleId || null;
          const isVault = activeMod === 'safe_notes' || activeMod === 'safe-notes';
          snapshot.currentView = {
            connected: view.guiConnected,
            locked: rt.auth.isAppLocked(),
            activeTabId: view.activeTabId,
            activeModule: isVault ? 'home' : activeMod,
            activeLocation: isVault ? { moduleId: 'home' } : view.activeLocation,
            openTabCount: view.openTabs.filter((t) => t.moduleId !== 'safe_notes' && t.moduleId !== 'safe-notes').length,
          };
        }

        if (fields.has('recent_quick_access')) {
          const qa = listQuickAccessEntries(rt.db, { limit: lim });
          snapshot.recentQuickAccess = qa.map((e) => ({
            targetKey: e.targetKey,
            label: e.label,
            moduleId: e.moduleId,
            pinned: e.pinned,
          }));
        }

        if (fields.has('study_summary') && canReadMod(freshClient, 'sessions')) {
          const row = rt.db
            .prepare('SELECT COUNT(*) as sessions, COALESCE(SUM(duration_sec), 0) as totalSec FROM study_sessions WHERE deleted_at IS NULL AND date = ?')
            .get(today) as { sessions: number; totalSec: number };
          snapshot.studySummary = {
            todaySessions: row.sessions,
            todayDurationMinutes: Math.round(row.totalSec / 60),
          };
        }

        return {
          data: snapshot,
          auditSummary: `Read compact assistant context (${Array.from(fields).join(', ')})`,
        };
      },
    },

    // =========================================================================
    // 3. DEEP NAVIGATION & TAB CONTROL TOOLS
    // =========================================================================
    {
      name: 'navigate_to',
      title: 'Navigate Procurator GUI to Exact Destination',
      description:
        'Navigate the active Procurator GUI tab (or open a new tab) to a specific module, subject, semester, project section (e.g. logs), note, Settings subsection, or natural-language target. Never unlocks a locked GUI.',
      module: 'global',
      action: 'update',
      category: 'system',
      inputShape: {
        module: z
          .enum([
            'home',
            'planner',
            'reminders',
            'notes',
            'study-hub',
            'projects',
            'future-plans',
            'resources',
            'tools-components',
            'study-log',
            'money-manager',
            'other-skills',
            'revision-review',
            'progress',
            'settings',
          ])
          .optional(),
        target: z.string().min(1).max(200).optional(),
        subView: z.string().max(60).optional(),
        settingsTab: z.string().max(60).optional(),
        studySectionId: z.string().max(120).optional(),
        studyGroupId: z.string().max(120).optional(),
        subjectId: z.string().max(120).optional(),
        projectId: z.string().max(120).optional(),
        projectSection: z
          .enum(['overview', 'milestones', 'requirements', 'notes', 'logs', 'ideas', 'settings'])
          .optional(),
        noteId: z.string().max(120).optional(),
        folderId: z.string().max(120).optional(),
        openInNewTab: z.boolean().optional(),
        focusWindow: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        if (rt.auth.isAppLocked()) {
          throw new McpAuthError(
            423,
            'APP_LOCKED',
            'Procurator GUI is currently locked. Navigation cannot unlock the app automatically.'
          );
        }
        const targetText = typeof args.target === 'string' ? args.target.trim() : '';
        if (targetText && /\b(safe\s*notes?|vault)\b/i.test(targetText)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot navigate to Safe Notes Vault.');
        }
        if (args.noteId && isVaultEntityId(rt.db, String(args.noteId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot navigate to Safe Notes Vault.');
        }
        if (args.folderId && isVaultEntityId(rt.db, String(args.folderId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Cannot navigate to Safe Notes Vault folders.');
        }

        let targetModule = (args.module ? String(args.module) : '') as VioletNavModule | '';
        let resolvedProjectId = args.projectId ? String(args.projectId) : undefined;
        let resolvedSettingsTab = args.settingsTab ? String(args.settingsTab) : undefined;
        let resolvedLabel: string | undefined;

        if (!targetModule && targetText) {
          const staticMatch = STATIC_NAVIGATION_MODULES.find(
            (m) =>
              m.title.toLowerCase() === targetText.toLowerCase() ||
              m.aliases.some((a) => a.toLowerCase() === targetText.toLowerCase() || targetText.toLowerCase().includes(a.toLowerCase()))
          );
          if (staticMatch) {
            targetModule = staticMatch.module;
            resolvedSettingsTab = resolvedSettingsTab || staticMatch.settingsTab;
            resolvedLabel = staticMatch.title;
          } else {
            const projects = rt.db
              .prepare('SELECT id, title FROM projects WHERE deleted_at IS NULL')
              .all() as Array<{ id: string; title: string }>;
            let bestProj: { id: string; title: string; score: number } | null = null;
            for (const p of projects) {
              const s = computeFuzzySimilarity(targetText, p.title);
              if (s >= 0.45 && (!bestProj || s > bestProj.score)) {
                bestProj = { id: p.id, title: p.title, score: s };
              }
            }
            if (bestProj) {
              targetModule = 'projects';
              resolvedProjectId = bestProj.id;
              resolvedLabel = bestProj.title;
            } else {
              throw new McpAuthError(404, 'NOT_FOUND', `Navigation destination "${targetText}" not found.`);
            }
          }
        }
        if (!targetModule) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Either module or target is required.');
        }

        const location: VioletNavLocation = {
          module: targetModule,
          ...(args.subView ? { subView: String(args.subView) } : {}),
          ...(resolvedSettingsTab ? { settingsTab: resolvedSettingsTab } : {}),
          ...(args.studySectionId ? { studySectionId: String(args.studySectionId) } : {}),
          ...(args.studyGroupId ? { studyGroupId: String(args.studyGroupId) } : {}),
          ...(args.subjectId ? { subjectId: String(args.subjectId) } : {}),
          ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
          ...(args.projectSection
            ? { projectSection: String(args.projectSection) as VioletNavLocation['projectSection'] }
            : {}),
          ...(args.noteId ? { noteId: String(args.noteId) } : {}),
          ...(args.folderId ? { folderId: String(args.folderId) } : {}),
        };

        const openInNewTab = Boolean(args.openInNewTab);
        const cmd = openInNewTab ? 'open_new_tab' : 'navigate_active_tab';
        const guiMod =
          targetModule === 'study-hub'
            ? 'academics'
            : targetModule === 'study-log'
              ? 'study_log'
              : targetModule === 'money-manager'
                ? 'money'
                : targetModule === 'tools-components'
                  ? 'inventory'
                  : targetModule === 'future-plans'
                    ? 'future_plans'
                    : targetModule === 'other-skills'
                      ? 'skills'
                      : targetModule === 'revision-review'
                        ? 'revision'
                        : targetModule;

        const ev = globalOperationCoordinator.emit({
          type: 'navigation.requested',
          module: 'global',
          origin: ctx.origin || 'violet_mcp',
          operationId: ctx.operationId || newId(),
          summary: `Navigate to ${resolvedLabel || targetModule}`,
          payload: {
            command: cmd,
            action: cmd,
            moduleId: guiMod,
            entityId: resolvedProjectId || (args.noteId ? String(args.noteId) : null) || (args.subjectId ? String(args.subjectId) : null),
            label: resolvedLabel,
            params: {
              ...(resolvedSettingsTab ? { settingsTab: resolvedSettingsTab } : {}),
              ...(args.projectSection ? { projectTab: String(args.projectSection) } : {}),
              ...(args.subView ? { subView: String(args.subView) } : {}),
            },
            location,
            focusWindow: Boolean(args.focusWindow),
          },
        });

        const guiState = globalOperationCoordinator.getGuiViewState();
        return {
          data: {
            navigated: true,
            guiConnected: guiState.guiConnected,
            openInNewTab,
            location,
            eventSeq: ev.seq,
          },
          auditSummary: `Requested GUI navigation to ${resolvedLabel || targetModule}${openInNewTab ? ' (new tab)' : ''}`,
        };
      },
    },
    {
      name: 'get_current_view',
      title: 'Get Current GUI View',
      description: 'Inspect the currently active GUI module, tab, and connection/lock state (Safe Notes details hidden).',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {},
      handler: async () => {
        const view = globalOperationCoordinator.getGuiViewState();
        const activeMod = view.activeLocation?.moduleId || null;
        const isVault = activeMod === 'safe_notes' || activeMod === 'safe-notes';
        return {
          data: {
            connected: view.guiConnected,
            locked: rt.auth.isAppLocked(),
            activeTabId: view.activeTabId,
            activeModule: isVault ? 'home' : activeMod,
            activeLocation: isVault ? { moduleId: 'home', vaultHidden: true } : view.activeLocation,
            openTabCount: view.openTabs.filter((t) => t.moduleId !== 'safe_notes' && t.moduleId !== 'safe-notes').length,
            updatedAt: view.updatedAt,
          },
          auditSummary: 'Read current Procurator GUI view state',
        };
      },
    },
    {
      name: 'list_open_tabs',
      title: 'List Open GUI Tabs',
      description: 'List currently open non-vault tabs in the Procurator GUI.',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {},
      handler: async () => {
        const view = globalOperationCoordinator.getGuiViewState();
        const safeTabs = view.openTabs.filter((t) => t.moduleId !== 'safe_notes' && t.moduleId !== 'safe-notes');
        return {
          data: {
            connected: view.guiConnected,
            activeTabId: safeTabs.some((t) => t.id === view.activeTabId) ? view.activeTabId : null,
            tabs: safeTabs,
            count: safeTabs.length,
          },
          auditSummary: `Listed ${safeTabs.length} open GUI tabs`,
        };
      },
    },
    {
      name: 'open_new_tab',
      title: 'Open Destination in New GUI Tab',
      description: 'Open an authorized Procurator destination in a new workspace tab.',
      module: 'global',
      action: 'update',
      category: 'system',
      inputShape: {
        module: z
          .enum([
            'home',
            'planner',
            'reminders',
            'notes',
            'study-hub',
            'projects',
            'future-plans',
            'resources',
            'tools-components',
            'study-log',
            'money-manager',
            'other-skills',
            'revision-review',
            'progress',
            'settings',
          ])
          .optional(),
        target: z.string().min(1).max(200).optional(),
        title: z.string().max(120).optional(),
        projectId: z.string().max(120).optional(),
        projectSection: z
          .enum(['overview', 'milestones', 'requirements', 'notes', 'logs', 'ideas', 'settings'])
          .optional(),
        subjectId: z.string().max(120).optional(),
        noteId: z.string().max(120).optional(),
        settingsTab: z.string().max(60).optional(),
      },
      handler: async (args, ctx) => {
        if (rt.auth.isAppLocked()) {
          throw new McpAuthError(423, 'APP_LOCKED', 'Procurator GUI is locked; cannot open GUI tabs.');
        }
        const targetText = typeof args.target === 'string' ? args.target.trim() : '';
        if (targetText && /\b(safe\s*notes?|vault)\b/i.test(targetText)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault cannot be opened via MCP.');
        }
        if (args.noteId && isVaultEntityId(rt.db, String(args.noteId))) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault cannot be opened via MCP.');
        }
        let targetMod = args.module ? (String(args.module) as VioletNavModule) : null;
        if (!targetMod && targetText) {
          const staticMatch = STATIC_NAVIGATION_MODULES.find(
            (m) =>
              m.title.toLowerCase() === targetText.toLowerCase() ||
              m.aliases.some((a) => a.toLowerCase() === targetText.toLowerCase())
          );
          if (staticMatch) {
            targetMod = staticMatch.module;
          }
        }
        if (!targetMod) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Valid module or target is required to open a new tab.');
        }
        const location: VioletNavLocation = {
          module: targetMod,
          ...(args.projectId ? { projectId: String(args.projectId) } : {}),
          ...(args.projectSection
            ? { projectSection: String(args.projectSection) as VioletNavLocation['projectSection'] }
            : {}),
          ...(args.subjectId ? { subjectId: String(args.subjectId) } : {}),
          ...(args.noteId ? { noteId: String(args.noteId) } : {}),
          ...(args.settingsTab ? { settingsTab: String(args.settingsTab) } : {}),
        };
        const ev = globalOperationCoordinator.emit({
          type: 'navigation.requested',
          module: 'global',
          origin: ctx.origin || 'violet_mcp',
          operationId: ctx.operationId || newId(),
          summary: `Open new tab (${location.module})`,
          payload: {
            command: 'open_new_tab',
            action: 'open_new_tab',
            moduleId: targetMod,
            location,
            label: args.title ? String(args.title) : targetText || undefined,
            title: args.title ? String(args.title) : undefined,
          },
        });
        return {
          data: { requested: true, location, eventSeq: ev.seq },
          auditSummary: `Requested new GUI tab for ${location.module}`,
        };
      },
    },
    {
      name: 'focus_tab',
      title: 'Focus Existing GUI Tab',
      description: 'Focus an already open non-vault GUI tab by tabId.',
      module: 'global',
      action: 'update',
      category: 'system',
      inputShape: {
        tabId: z.string().min(1).max(120),
      },
      handler: async (args, ctx) => {
        if (rt.auth.isAppLocked()) {
          throw new McpAuthError(423, 'APP_LOCKED', 'Procurator GUI is locked.');
        }
        const tabId = String(args.tabId);
        const view = globalOperationCoordinator.getGuiViewState();
        const found = view.openTabs.find((t) => t.id === tabId && t.moduleId !== 'safe_notes' && t.moduleId !== 'safe-notes');
        if (view.guiConnected && !found) {
          throw new McpAuthError(404, 'NOT_FOUND', `Open tab "${tabId}" not found.`);
        }
        const ev = globalOperationCoordinator.emit({
          type: 'navigation.requested',
          module: 'global',
          origin: ctx.origin || 'violet_mcp',
          operationId: ctx.operationId || newId(),
          summary: `Focus tab ${tabId}`,
          payload: { command: 'focus_tab', action: 'focus_tab', tabId },
        });
        return {
          data: { focused: true, tabId, eventSeq: ev.seq },
          auditSummary: `Requested focus on tab ${tabId}`,
        };
      },
    },
    {
      name: 'search_navigation_destinations',
      title: 'Search Navigation Destinations',
      description: 'Search authorized modules, Settings subsections, semesters, subjects, projects, and notes that can be passed to navigate_to.',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        query: z.string().min(1).max(160),
        limit: z.number().int().min(1).max(20).optional(),
      },
      handler: async (args, ctx) => {
        const q = String(args.query || '').trim();
        if (/(safe_?note|vault)/i.test(q)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault is permanently excluded.');
        }
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const results: Array<{ title: string; type: string; score: number; location: VioletNavLocation }> = [];

        for (const item of STATIC_NAVIGATION_MODULES) {
          if (item.module === 'money-manager' && !freshClient.financialOptIn) continue;
          const scores = [item.title, ...item.aliases].map((s) => computeFuzzySimilarity(q, s));
          const best = Math.max(...scores);
          if (best >= 0.52) {
            results.push({
              title: item.title,
              type: item.settingsTab ? 'settings_section' : 'module',
              score: best,
              location: item.settingsTab ? { module: 'settings', settingsTab: item.settingsTab } : { module: item.module },
            });
          }
        }

        if (canReadMod(freshClient, 'study_hub')) {
          const groups = rt.db
            .prepare('SELECT id, name, section_id FROM study_groups WHERE deleted_at IS NULL')
            .all() as Array<{ id: string; name: string; section_id: string }>;
          for (const g of groups) {
            const score = computeFuzzySimilarity(q, g.name);
            if (score >= 0.55) {
              results.push({
                title: g.name,
                type: 'study_group',
                score,
                location: { module: 'study-hub', studySectionId: g.section_id, studyGroupId: g.id },
              });
            }
          }
        }

        if (canReadMod(freshClient, 'projects')) {
          const projs = rt.db
            .prepare('SELECT id, title FROM projects WHERE deleted_at IS NULL LIMIT 80')
            .all() as Array<{ id: string; title: string }>;
          for (const p of projs) {
            const score = computeFuzzySimilarity(q, p.title);
            if (score >= 0.55) {
              results.push({
                title: `Project: ${p.title}`,
                type: 'project',
                score,
                location: { module: 'projects', projectId: p.id, projectSection: 'overview' },
              });
            }
          }
        }

        results.sort((a, b) => b.score - a.score);
        const top = results.slice(0, clampLimit(args.limit, 10, 20));
        return {
          data: { destinations: top, count: top.length },
          auditSummary: `Found ${top.length} navigation destination(s) for "${q}"`,
        };
      },
    },

    // =========================================================================
    // 4. HISTORICAL ACTIVITY LOGGING & SAFE ACTIVITY SWITCHING
    // =========================================================================
    {
      name: 'log_historical_activity',
      title: 'Log Completed Historical Activity',
      description:
        'Record a completed past activity session by date + startTime/endTime (HH:MM) or durationMinutes into Activity Log without starting or altering any live timer. Checks for overlapping intervals on that date.',
      module: 'sessions',
      action: 'create',
      category: 'sessions',
      inputShape: {
        title: z.string().min(1).max(200),
        date: z.string().max(20).optional(),
        startTime: z.string().max(10).optional(),
        endTime: z.string().max(10).optional(),
        durationMinutes: z.number().min(1).max(1440).optional(),
        categoryName: z.string().max(120).optional(),
        activityCategoryId: z.string().max(120).optional(),
        activitySubcategoryId: z.string().max(120).optional(),
        category: z.string().max(120).optional(),
        startIso: z.string().max(40).optional(),
        endIso: z.string().max(40).optional(),
        trackedWorkKind: z.enum(['study', 'problem_solving', 'project', 'revision', 'other']).optional(),
        subjectId: z.string().max(120).optional(),
        projectId: z.string().max(120).optional(),
        taskId: z.string().max(120).optional(),
        summary: z.string().max(2000).optional(),
        questionsAttempted: z.number().int().min(0).optional(),
        allowOverlap: z.boolean().optional(),
      },
      handler: async (args) => {
        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Activity title is required.');

        const parsedStartIso = args.startIso ? Date.parse(String(args.startIso)) : NaN;
        const parsedEndIso = args.endIso ? Date.parse(String(args.endIso)) : NaN;
        const date = args.date
          ? String(args.date).trim()
          : Number.isFinite(parsedStartIso)
            ? String(args.startIso).slice(0, 10)
            : todayLocalDate();
        if (!isValidLocalDate(date)) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'date must be YYYY-MM-DD.');
        }

        let startIso: string | null = null;
        let endIso: string | null = null;
        let durationSec = 0;

        if (args.startIso && args.endIso) {
          if (!Number.isFinite(parsedStartIso) || !Number.isFinite(parsedEndIso) || parsedEndIso <= parsedStartIso) {
            throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Valid ISO timestamps with endIso > startIso are required.');
          }
          startIso = new Date(parsedStartIso).toISOString();
          endIso = new Date(parsedEndIso).toISOString();
          durationSec = Math.round((parsedEndIso - parsedStartIso) / 1000);
        } else if (args.startTime && args.endTime) {
          const st = String(args.startTime).trim();
          const et = String(args.endTime).trim();
          if (!isValidHHMM(st) || !isValidHHMM(et)) {
            throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'startTime and endTime must be HH:MM (24-hour).');
          }
          const startMin = hhmmToMinutes(st);
          const endMin = hhmmToMinutes(et);
          if (endMin <= startMin) {
            throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'endTime must be strictly after startTime on the same date.');
          }
          durationSec = (endMin - startMin) * 60;
          startIso = `${date}T${st}:00.000Z`;
          endIso = `${date}T${et}:00.000Z`;
        } else if (args.durationMinutes !== undefined) {
          durationSec = Math.round(Number(args.durationMinutes) * 60);
          if (durationSec <= 0) {
            throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'durationMinutes must be positive.');
          }
        } else {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'Provide startTime + endTime, startIso + endIso, or durationMinutes.');
        }

        // Overlap check against existing timed sessions on the same date
        const overlapping: Array<{ id: string; title: string; startedAt: string; endedAt: string }> = [];
        if (startIso && endIso) {
          const existingSameDay = rt.db
            .prepare(
              `SELECT id, subject_name, started_at, ended_at FROM study_sessions
               WHERE deleted_at IS NULL AND date = ? AND started_at IS NOT NULL AND ended_at IS NOT NULL`
            )
            .all(date) as Array<{ id: string; subject_name: string; started_at: string; ended_at: string }>;
          for (const row of existingSameDay) {
            if (row.started_at < endIso && row.ended_at > startIso) {
              overlapping.push({
                id: row.id,
                title: row.subject_name,
                startedAt: row.started_at,
                endedAt: row.ended_at,
              });
            }
          }
          if (overlapping.length > 0 && args.allowOverlap === false) {
            throw new McpAuthError(
              409,
              'RECORD_CONFLICT',
              `Time interval ${String(args.startTime)}-${String(args.endTime)} overlaps ${overlapping.length} existing session(s).`,
              { overlappingSessions: overlapping }
            );
          }
        }

        const resolved = resolveActivityCategorySelection(rt.db, {
          activityCategoryId: args.activityCategoryId ? String(args.activityCategoryId) : null,
          activitySubcategoryId: args.activitySubcategoryId ? String(args.activitySubcategoryId) : null,
          trackedWorkKind: args.trackedWorkKind ? String(args.trackedWorkKind) : null,
          categoryName: args.categoryName ? String(args.categoryName) : args.category ? String(args.category) : null,
        });
        const id = newId();
        const ts = nowIso();
        const activeSegments = startIso && endIso ? JSON.stringify([{ startIso, endIso }]) : '[]';
        const scope = args.projectId ? 'project' : args.subjectId ? 'semester' : 'general';

        rt.db
          .prepare(
            `INSERT INTO study_sessions (
              id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, questions_attempted, scope,
              subject_id, subject_name, project_id, task_id, description, summary, difficulty, next_topic,
              started_at, ended_at, active_segments_json, is_manual, created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, 1, ?, ?, NULL)`
          )
          .run(
            id,
            resolved.legacyKind,
            resolved.categoryId,
            resolved.subcategoryId,
            date,
            durationSec,
            args.questionsAttempted !== undefined ? Number(args.questionsAttempted) : null,
            scope,
            args.subjectId ? String(args.subjectId) : null,
            title,
            args.projectId ? String(args.projectId) : null,
            args.taskId ? String(args.taskId) : null,
            String(args.summary || ''),
            String(args.summary || ''),
            startIso,
            endIso,
            activeSegments,
            ts,
            ts
          );

        rt.logChange(
          'Activity Log',
          'create',
          'study_session',
          id,
          `MCP logged historical activity "${title}" (${Math.round(durationSec / 60)}m on ${date})`,
          null,
          { id, title, date, durationSec, startIso, endIso }
        );

        return {
          data: {
            id,
            title,
            date,
            durationSec,
            durationMinutes: Math.round(durationSec / 60),
            startTime: args.startTime || null,
            endTime: args.endTime || null,
            activityCategoryId: resolved.categoryId,
            overlapWarnings: overlapping,
            liveTimerAffected: false,
            activeTimerUnchanged: true,
          },
          affectedIds: [id],
          auditSummary: `Logged historical activity "${title}" (${Math.round(durationSec / 60)} min on ${date})`,
        };
      },
    },
    {
      name: 'switch_activity',
      title: 'Switch Active Focus Activity',
      description:
        'Cleanly switch from the currently active session to a new activity by explicitly pausing or finishing the current session first. Respects human manual pause overrides.',
      module: 'sessions',
      action: 'start',
      category: 'sessions',
      inputShape: {
        userIntent: z.boolean(),
        title: z.string().min(1).max(200),
        currentAction: z.enum(['finish', 'pause']).optional(),
        forceOverrideHuman: z.boolean().optional(),
        categoryName: z.string().max(120).optional(),
        category: z.string().max(120).optional(),
        subjectId: z.string().max(120).optional(),
        projectId: z.string().max(120).optional(),
        summary: z.string().max(1000).optional(),
      },
      handler: async (args, ctx) => {
        if (args.userIntent !== true) {
          throw new McpAuthError(400, 'USER_INTENT_REQUIRED', 'switch_activity requires explicit userIntent: true.');
        }
        const existing = rt.db.prepare('SELECT * FROM active_sessions LIMIT 1').get() as
          | Record<string, unknown>
          | undefined;
        let previousSessionSummary: Record<string, unknown> | null = null;
        const ts = nowIso();
        const origin = ctx.origin || 'violet_mcp';
        const operationId = ctx.operationId || null;

        if (existing) {
          if (
            String(existing.last_origin || '') === 'human_gui' &&
            existing.status === 'paused' &&
            args.forceOverrideHuman !== true
          ) {
            throw new OperationConflictError(
              'The current session was manually paused by the user. Confirm with the user or pass forceOverrideHuman: true before switching.',
              {
                status: 409,
                code: 'RECORD_CONFLICT',
                retryable: false,
                currentRevision: Number(existing.revision ?? 1),
                lastOrigin: 'human_gui',
              }
            );
          }

          const nowMs = Date.parse(ts);
          const segments = parseJsonSafe<ActiveTimeSegment[]>(String(existing.segments_json || '[]'), []);
          let totalSec = Number(existing.accumulated_sec || 0);
          if (existing.status === 'running') {
            const lastMs = Date.parse(String(existing.last_resumed_at));
            totalSec += Math.max(0, Math.floor((nowMs - lastMs) / 1000));
            if (Number.isFinite(lastMs) && nowMs > lastMs) {
              segments.push({ startIso: String(existing.last_resumed_at), endIso: ts });
            }
          }

          // Finish previous into study_sessions so no tracked time is ever lost
          const prevLogId = newId();
          rt.db.exec('BEGIN;');
          try {
            rt.db.prepare('DELETE FROM active_sessions WHERE id = ?').run(String(existing.id));
            rt.db
              .prepare(
                `INSERT INTO study_sessions (
                  id, kind, activity_category_id, activity_subcategory_id, date, duration_sec, scope,
                  subject_id, subject_name, project_id, description, summary, difficulty, next_topic,
                  started_at, ended_at, active_segments_json, is_manual, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'general', ?, ?, ?, ?, ?, '', '', ?, ?, ?, 0, ?, ?, NULL)`
              )
              .run(
                prevLogId,
                String(existing.tracked_work_kind || 'study'),
                existing.activity_category_id ? String(existing.activity_category_id) : 'act-cat-study',
                existing.activity_subcategory_id ? String(existing.activity_subcategory_id) : null,
                todayLocalDate(),
                totalSec,
                existing.subject_id ? String(existing.subject_id) : null,
                String(existing.title),
                existing.project_id ? String(existing.project_id) : null,
                String(args.summary || existing.description || ''),
                String(args.summary || existing.description || ''),
                String(existing.started_at),
                ts,
                JSON.stringify(segments),
                ts,
                ts
              );
            rt.db.exec('COMMIT;');
          } catch (err) {
            rt.db.exec('ROLLBACK;');
            throw err;
          }
          previousSessionSummary = {
            loggedSessionId: prevLogId,
            title: String(existing.title),
            durationSec: totalSec,
            actionTaken: args.currentAction || 'finish',
          };
        }

        const resolved = resolveActivityCategorySelection(rt.db, {
          categoryName: args.categoryName ? String(args.categoryName) : args.category ? String(args.category) : null,
        });
        const nextId = newId();
        rt.db
          .prepare(
            `INSERT INTO active_sessions (
              id, title, subtitle, category, tracked_work_kind, activity_category_id, activity_subcategory_id,
              subject_id, project_id, description, status, accumulated_sec, last_resumed_at, started_at, segments_json,
              revision, last_origin, last_operation_id
            ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, '', 'running', 0, ?, ?, '[]', 1, ?, ?)`
          )
          .run(
            nextId,
            String(args.title).trim(),
            resolved.category.name || 'Personal',
            resolved.legacyKind || 'study',
            resolved.categoryId,
            resolved.subcategoryId,
            args.subjectId ? String(args.subjectId) : null,
            args.projectId ? String(args.projectId) : null,
            ts,
            ts,
            origin,
            operationId
          );

        return {
          data: {
            activeSession: { id: nextId, title: String(args.title).trim(), status: 'running', startedAt: ts, revision: 1 },
            previousSession: previousSessionSummary,
            previousFinished: Boolean(previousSessionSummary),
          },
          affectedIds: [nextId],
          auditSummary: `Switched active activity to "${String(args.title).trim()}"`,
        };
      },
    },

    // =========================================================================
    // 5. CHANGE FEED & OPERATION HISTORY
    // =========================================================================
    {
      name: 'get_change_feed',
      title: 'Get Incremental Workspace Change Feed',
      description: 'Fetch incremental structured workspace change events since a sequence number (Vault permanently excluded).',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        sinceSeq: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const freshClient = rt.auth.getAuthenticatedClientById(ctx.client.id) || ctx.client;
        const sinceSeq = Number(args.sinceSeq ?? 0);
        const limit = clampLimit(args.limit, 40, 100);
        const feed = globalOperationCoordinator.getEventsSince(sinceSeq, limit);
        const events = feed.events
          .filter((ev) => !isHardExcludedTarget(ev.module))
          .filter((ev) => ev.module !== 'finance' || freshClient.financialOptIn);
        return {
          data: {
            latestSeq: feed.latestSeq,
            events,
            count: events.length,
          },
          auditSummary: `Read ${events.length} incremental change event(s)`,
        };
      },
    },
    {
      name: 'list_operation_history',
      title: 'List Recent Tracked Operations',
      description: 'List recent reversible/tracked workspace operations with operationId, origin, and client attribution (Vault excluded).',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        limit: z.number().int().min(1).max(50).optional(),
        onlyMine: z.boolean().optional(),
      },
      handler: async (args, ctx) => {
        const limit = clampLimit(args.limit, 20, 50);
        const rows = (
          args.onlyMine
            ? rt.db
                .prepare(
                  `SELECT id, operation_id, origin, client_id, client_name, module, action, entity_type, entity_id, summary, reversible, undone, created_at
                   FROM change_history WHERE client_id = ? ORDER BY created_at DESC LIMIT ?`
                )
                .all(ctx.client.id, limit)
            : rt.db
                .prepare(
                  `SELECT id, operation_id, origin, client_id, client_name, module, action, entity_type, entity_id, summary, reversible, undone, created_at
                   FROM change_history ORDER BY created_at DESC LIMIT ?`
                )
                .all(limit)
        ) as Array<Record<string, unknown>>;

        const safe = rows
          .filter((r) => !isHardExcludedTarget(String(r.entity_type || '')) && !isVaultEntityId(rt.db, String(r.entity_id || '')))
          .map((r) => ({
            historyId: String(r.id),
            operationId: r.operation_id ? String(r.operation_id) : null,
            origin: r.origin ? String(r.origin) : 'human_gui',
            clientName: r.client_name ? String(r.client_name) : null,
            module: String(r.module),
            action: String(r.action),
            entityType: String(r.entity_type),
            entityId: String(r.entity_id),
            summary: String(r.summary),
            reversible: Boolean(r.reversible),
            undone: Boolean(r.undone),
            createdAt: String(r.created_at),
          }));

        return {
          data: { operations: safe, count: safe.length },
          auditSummary: `Listed ${safe.length} tracked workspace operations`,
        };
      },
    },

    // =========================================================================
    // 6. OPT-IN PROACTIVE ASSISTANT NOTIFICATIONS
    // =========================================================================
    {
      name: 'get_assistant_notifications',
      title: 'Get Proactive Assistant Notifications',
      description: 'Read opt-in proactive assistant notifications (quiet-hours, DND, and category filtered). Disabled by default.',
      module: 'global',
      action: 'read',
      category: 'system',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: {
        includeAcknowledged: z.boolean().optional(),
        limit: z.number().int().min(1).max(30).optional(),
      },
      handler: async (args, ctx) => {
        const prefRow = rt.db
          .prepare('SELECT * FROM assistant_notification_prefs WHERE client_id = ?')
          .get(ctx.client.id) as Record<string, unknown> | undefined;

        const enabled = Boolean(prefRow?.enabled);
        const dnd = Boolean(prefRow?.do_not_disturb);
        if (!enabled || dnd) {
          return {
            data: { enabled, doNotDisturb: dnd, notifications: [], count: 0 },
            auditSummary: enabled ? 'Notifications suppressed (Do Not Disturb)' : 'Proactive notifications disabled',
          };
        }

        const quietStart = prefRow?.quiet_hours_start ? String(prefRow.quiet_hours_start) : null;
        const quietEnd = prefRow?.quiet_hours_end ? String(prefRow.quiet_hours_end) : null;
        if (quietStart && quietEnd && isValidHHMM(quietStart) && isValidHHMM(quietEnd)) {
          const now = new Date();
          const nowMin = now.getHours() * 60 + now.getMinutes();
          const qStart = hhmmToMinutes(quietStart);
          const qEnd = hhmmToMinutes(quietEnd);
          const inQuiet = qStart <= qEnd ? nowMin >= qStart && nowMin < qEnd : nowMin >= qStart || nowMin < qEnd;
          if (inQuiet) {
            return {
              data: { enabled: true, quietHoursActive: true, notifications: [], count: 0 },
              auditSummary: 'Notifications suppressed (Quiet Hours)',
            };
          }
        }

        const categories = parseJsonSafe<string[]>(String(prefRow?.categories_json || '[]'), []);
        const maxPerHour = Number(prefRow?.max_per_hour ?? 6);
        const lim = Math.min(clampLimit(args.limit, 10, 30), maxPerHour);
        const rows = rt.db
          .prepare(
            `SELECT * FROM assistant_notifications
             WHERE client_id = ? ${args.includeAcknowledged ? '' : 'AND acknowledged_at IS NULL'}
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(ctx.client.id, lim) as Array<Record<string, unknown>>;

        const filtered = rows
          .filter((r) => categories.length === 0 || categories.includes(String(r.category)))
          .map((r) => ({
            id: String(r.id),
            category: String(r.category),
            priority: String(r.priority),
            title: String(r.title),
            message: String(r.message),
            entityType: r.entity_type ? String(r.entity_type) : null,
            entityId: r.entity_id ? String(r.entity_id) : null,
            createdAt: String(r.created_at),
            acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
          }));

        return {
          data: { enabled: true, notifications: filtered, count: filtered.length },
          auditSummary: `Read ${filtered.length} assistant notification(s)`,
        };
      },
    },
    {
      name: 'acknowledge_assistant_notification',
      title: 'Acknowledge Assistant Notification',
      description: 'Mark a proactive assistant notification as acknowledged so it is not repeated.',
      module: 'global',
      action: 'update',
      category: 'system',
      anyAuthenticatedClient: true,
      inputShape: {
        notificationId: z.string().min(1).max(120),
      },
      handler: async (args, ctx) => {
        const ts = nowIso();
        rt.db
          .prepare('UPDATE assistant_notifications SET acknowledged_at = ? WHERE id = ? AND client_id = ?')
          .run(ts, String(args.notificationId), ctx.client.id);
        return {
          data: { acknowledged: true, notificationId: String(args.notificationId), acknowledgedAt: ts },
          auditSummary: `Acknowledged notification ${String(args.notificationId)}`,
        };
      },
    },
    {
      name: 'configure_assistant_notifications',
      title: 'Configure Proactive Assistant Notifications',
      description: 'Configure opt-in proactive notifications (enabled, categories, quiet hours, Do Not Disturb, hourly cap).',
      module: 'global',
      action: 'update',
      category: 'system',
      anyAuthenticatedClient: true,
      inputShape: {
        enabled: z.boolean().optional(),
        doNotDisturb: z.boolean().optional(),
        categories: z
          .array(z.enum(['reminder_due', 'task_deadline', 'overdue_revision', 'long_focus_session', 'study_summary']))
          .optional(),
        quietHoursStart: z.string().max(10).nullable().optional(),
        quietHoursEnd: z.string().max(10).nullable().optional(),
        maxPerHour: z.number().int().min(1).max(60).optional(),
      },
      handler: async (args, ctx) => {
        if (args.quietHoursStart && !isValidHHMM(String(args.quietHoursStart))) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'quietHoursStart must be HH:MM.');
        }
        if (args.quietHoursEnd && !isValidHHMM(String(args.quietHoursEnd))) {
          throw new McpAuthError(400, 'INVALID_ARGUMENTS', 'quietHoursEnd must be HH:MM.');
        }
        const existing = rt.db
          .prepare('SELECT * FROM assistant_notification_prefs WHERE client_id = ?')
          .get(ctx.client.id) as Record<string, unknown> | undefined;

        const enabled = args.enabled !== undefined ? (args.enabled ? 1 : 0) : Number(existing?.enabled ?? 0);
        const dnd = args.doNotDisturb !== undefined ? (args.doNotDisturb ? 1 : 0) : Number(existing?.do_not_disturb ?? 0);
        const categoriesJson =
          args.categories !== undefined
            ? JSON.stringify(args.categories)
            : String(existing?.categories_json || '["reminder_due","task_deadline"]');
        const quietStart =
          args.quietHoursStart !== undefined
            ? args.quietHoursStart
              ? String(args.quietHoursStart)
              : null
            : (existing?.quiet_hours_start as string | null) ?? null;
        const quietEnd =
          args.quietHoursEnd !== undefined
            ? args.quietHoursEnd
              ? String(args.quietHoursEnd)
              : null
            : (existing?.quiet_hours_end as string | null) ?? null;
        const maxPerHour = args.maxPerHour !== undefined ? Number(args.maxPerHour) : Number(existing?.max_per_hour ?? 6);
        const ts = nowIso();

        rt.db
          .prepare(
            `INSERT INTO assistant_notification_prefs (client_id, enabled, categories_json, quiet_hours_start, quiet_hours_end, do_not_disturb, max_per_hour, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(client_id) DO UPDATE SET
               enabled = excluded.enabled,
               categories_json = excluded.categories_json,
               quiet_hours_start = excluded.quiet_hours_start,
               quiet_hours_end = excluded.quiet_hours_end,
               do_not_disturb = excluded.do_not_disturb,
               max_per_hour = excluded.max_per_hour,
               updated_at = excluded.updated_at`
          )
          .run(ctx.client.id, enabled, categoriesJson, quietStart, quietEnd, dnd, maxPerHour, ts);

        return {
          data: {
            enabled: Boolean(enabled),
            doNotDisturb: Boolean(dnd),
            categories: parseJsonSafe<string[]>(categoriesJson, []),
            quietHoursStart: quietStart,
            quietHoursEnd: quietEnd,
            maxPerHour,
          },
          auditSummary: `Updated assistant notification preferences (enabled=${Boolean(enabled)})`,
        };
      },
    },
  ];
}
