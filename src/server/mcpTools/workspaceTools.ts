import { z } from 'zod';
import { isSafeHttpUrl, multiplyQuantityRatePaise, todayLocalDate } from '../../shared/domainLogic';
import { classifyLinkProvider, normalizeSafeHttpUrl, suggestOfflineLinkTitle } from '../../shared/linkProviders';
import { PROJECT_STATUSES, type ProjectStatus } from '../../shared/types';
import { resolveActiveCategory } from '../categoryService';
import { newId, nowIso } from '../db';
import { createEntityLink, isValidLocalDate, isVaultEntityId, ALLOWED_LINKABLE_TYPES } from '../integrationService';
import { McpAuthError } from '../mcpAuthService';
import { globalOperationCoordinator } from '../operationCoordinator';
import {
  clampLimit,
  clampOffset,
  handleApprovalGatedTool,
  parseJsonSafe,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';

function mapProjectRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    title: String(r.title),
    category: String(r.category || 'General'),
    categoryId: r.category_id ? String(r.category_id) : null,
    objective: String(r.objective || ''),
    requirements: String(r.requirements || ''),
    currentStage: String(r.current_stage || 'Planning'),
    status: String(r.status || 'Yet to Start') as ProjectStatus,
    priority: String(r.priority || 'medium'),
    startDate: r.start_date ? String(r.start_date) : null,
    targetDate: r.target_date ? String(r.target_date) : null,
    milestones: parseJsonSafe<Array<Record<string, unknown>>>(String(r.milestones_json), []),
    toolRequirements: parseJsonSafe<Array<Record<string, unknown>>>(String(r.tool_requirements_json), []),
    importantLinks: parseJsonSafe<Array<Record<string, unknown>>>(String(r.important_links_json), []),
    logs: parseJsonSafe<Array<Record<string, unknown>>>(String(r.logs_json), []),
    ideasProblems: parseJsonSafe<Array<Record<string, unknown>>>(String(r.ideas_problems_json), []),
    revision: Number(r.revision ?? 1),
    lastOrigin: r.last_origin ? String(r.last_origin) : 'human_gui',
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
  };
}

function registerWorkspaceApprovalExecutors(rt: McpToolRuntime): void {
  // delete_project (preserves historical expenses & notes!)
  rt.approvals.registerExecutor(
    'delete_project',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
      const ts = nowIso();
      rt.db.prepare('UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
      rt.logChange('Projects', 'delete', 'project', id, `MCP moved project "${String(existing.title)}" to Recycle Bin`);
      return {
        result: { deleted: true, id, title: String(existing.title), expensesPreserved: true },
        affectedIds: [id],
        summary: `Moved project "${String(existing.title)}" to Recycle Bin (historical expenses & notes preserved)`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT updated_at, deleted_at FROM projects WHERE id = ?').get(String(expected.projectId)) as
        | { updated_at: string | null; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Project no longer exists.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Project changed after approval preview.');
      }
    }
  );

  // purchase_component (atomic stock update + single authoritative financial_transactions row)
  rt.approvals.registerExecutor(
    'purchase_component',
    async ({ args }) => {
      const quantity = Number(args.quantity || 0);
      const unitRatePaise = Math.round(Number(args.unitRatePaise || 0));
      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitRatePaise) || unitRatePaise < 0) {
        throw new McpAuthError(400, 'VALIDATION', 'Positive quantity and non-negative unitRatePaise required.');
      }
      const txDate = args.date ? String(args.date).trim() : todayLocalDate();
      if (!isValidLocalDate(txDate)) throw new McpAuthError(400, 'VALIDATION', 'Invalid date (YYYY-MM-DD).');
      const accountId = args.accountId ? String(args.accountId) : null;
      let txCurrency = 'INR';
      if (accountId) {
        const acct = rt.db
          .prepare('SELECT id, currency, archived, deleted_at FROM money_accounts WHERE id = ?')
          .get(accountId) as { id: string; currency: string; archived: number; deleted_at: string | null } | undefined;
        if (!acct || acct.deleted_at) throw new McpAuthError(404, 'NOT_FOUND', 'Account not found.');
        if (acct.archived) throw new McpAuthError(400, 'ACCOUNT_ARCHIVED', 'Cannot purchase from archived account.');
        txCurrency = acct.currency || 'INR';
      }
      const itemId = args.inventoryItemId ? String(args.inventoryItemId) : null;
      if (itemId) {
        const inv = rt.db.prepare('SELECT id FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(itemId);
        if (!inv) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
      }
      const projectId = args.projectId ? String(args.projectId) : null;
      if (projectId) {
        const proj = rt.db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
        if (!proj) throw new McpAuthError(404, 'NOT_FOUND', 'Linked project not found.');
      }

      const totalPaise = multiplyQuantityRatePaise(quantity, unitRatePaise);
      const txId = newId();
      const ts = nowIso();
      let itemName = String(args.itemName || 'Component Purchase').trim();

      rt.db.exec('BEGIN;');
      try {
        const catRec = resolveActiveCategory(rt.db, 'expense', {
          categoryName: args.category ? String(args.category) : 'Components & Tools',
        });
        if (itemId) {
          const inv = rt.db.prepare('SELECT name FROM inventory_items WHERE id = ?').get(itemId) as
            | { name: string }
            | undefined;
          if (inv) {
            itemName = inv.name;
            if (args.addToStock !== false) {
              rt.db
                .prepare('UPDATE inventory_items SET quantity = quantity + ?, unit_price_paise = ?, updated_at = ? WHERE id = ?')
                .run(quantity, unitRatePaise, ts, itemId);
            }
          }
        }
        rt.db
          .prepare(
            `INSERT INTO financial_transactions (
              id, tx_type, date, amount_paise, account_id, to_account_id,
              category, category_id, payment_method, payment_method_id, currency,
              description, project_id, inventory_item_id, inventory_item_name_snapshot,
              quantity, unit_rate_paise, loan_id, subscription_id, created_at, updated_at, deleted_at
            ) VALUES (?, 'expense', ?, ?, ?, NULL, ?, ?, '', NULL, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)`
          )
          .run(
            txId,
            txDate,
            totalPaise,
            accountId,
            catRec ? catRec.name : String(args.category || 'Components & Tools'),
            catRec ? catRec.id : null,
            txCurrency,
            String(args.description || `${itemName} (${quantity} × ${(unitRatePaise / 100).toFixed(2)})`),
            projectId,
            itemId,
            itemName,
            quantity,
            unitRatePaise,
            ts,
            ts
          );
        rt.logChange('Money Manager', 'purchase', 'transaction', txId, `MCP inventory purchase "${itemName}"`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }

      return {
        result: { transactionId: txId, amountPaise: totalPaise, currency: txCurrency, itemName, quantity, unitRatePaise },
        affectedIds: [txId, ...(itemId ? [itemId] : []), ...(projectId ? [projectId] : [])],
        summary: `Purchased ${quantity} × "${itemName}" (${txCurrency} ${(totalPaise / 100).toFixed(2)})`,
      };
    },
    (expected) => {
      if (expected.inventoryItemId) {
        const inv = rt.db
          .prepare('SELECT updated_at, deleted_at FROM inventory_items WHERE id = ?')
          .get(String(expected.inventoryItemId)) as { updated_at: string | null; deleted_at: string | null } | undefined;
        if (!inv || inv.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Inventory item no longer exists.');
      }
    }
  );

  // delete_component
  rt.approvals.registerExecutor(
    'delete_component',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT id, name FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id) as
        | { id: string; name: string }
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
      const ts = nowIso();
      rt.db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
      rt.logChange('Tools & Components', 'delete', 'inventory_item', id, `MCP moved "${existing.name}" to Recycle Bin`);
      return {
        result: { deleted: true, id, name: existing.name, recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved inventory item "${existing.name}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT updated_at, deleted_at FROM inventory_items WHERE id = ?').get(String(expected.componentId)) as
        | { updated_at: string | null; deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Inventory item no longer exists.');
    }
  );

  // delete_resource
  rt.approvals.registerExecutor(
    'delete_resource',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT id, title FROM resources WHERE id = ? AND deleted_at IS NULL').get(id) as
        | { id: string; title: string }
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Resource not found.');
      const ts = nowIso();
      rt.db.exec('BEGIN;');
      try {
        rt.db.prepare('UPDATE resources SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, id);
        rt.db.prepare('DELETE FROM important_links WHERE resource_id = ?').run(id);
        rt.logChange('Resources', 'delete', 'resource', id, `MCP moved resource "${existing.title}" to Recycle Bin`);
        rt.db.exec('COMMIT;');
      } catch (err) {
        rt.db.exec('ROLLBACK;');
        throw err;
      }
      return {
        result: { deleted: true, id, title: existing.title, recoverableInBin: true },
        affectedIds: [id],
        summary: `Moved resource "${existing.title}" to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT deleted_at FROM resources WHERE id = ?').get(String(expected.resourceId)) as
        | { deleted_at: string | null }
        | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Resource no longer exists.');
    }
  );

  // delete_important_link
  rt.approvals.registerExecutor(
    'delete_important_link',
    async ({ args }) => {
      const id = String(args.id);
      const existing = rt.db.prepare('SELECT id, title FROM important_links WHERE id = ?').get(id) as
        | { id: string; title: string }
        | undefined;
      if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Important link not found.');
      rt.db.prepare('DELETE FROM important_links WHERE id = ?').run(id);
      return {
        result: { deleted: true, id, title: existing.title },
        affectedIds: [id],
        summary: `Removed Important Link "${existing.title}"`,
      };
    },
    (expected) => {
      const row = rt.db.prepare('SELECT id FROM important_links WHERE id = ?').get(String(expected.linkId));
      if (!row) throw new McpAuthError(409, 'STALE_RECORD', 'Important link was already removed.');
    }
  );
}

export function buildWorkspaceTools(rt: McpToolRuntime): McpToolDefinition[] {
  registerWorkspaceApprovalExecutors(rt);

  return [
    // =========================================================================
    // PROJECTS (5 OFFICIAL STATUSES, 7 WORKSPACE SECTIONS, NO TASKS SECTION)
    // =========================================================================
    {
      name: 'list_projects',
      title: 'List Projects',
      description: 'List active Projects (single card model; 5 official statuses). Respects client allowedProjectIds scope.',
      module: 'projects',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        status: z.enum(['all', 'Yet to Start', 'In Progress', 'On Hold', 'Completed', 'Dropped']).optional(),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      handler: async (args, ctx) => {
        const allowedProjects = ctx.client.scopes.allowedProjectIds;
        const rows = rt.db
          .prepare('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>;
        const filtered = rows
          .filter((r) => !allowedProjects || allowedProjects.length === 0 || allowedProjects.includes(String(r.id)))
          .filter((r) => (!args.status || args.status === 'all' ? true : String(r.status) === args.status))
          .filter((r) => (!args.category ? true : String(r.category).toLowerCase() === String(args.category).toLowerCase()));
        const page = filtered.slice(clampOffset(args.offset), clampOffset(args.offset) + clampLimit(args.limit, 50, 100)).map(mapProjectRow);
        return { data: { projects: page, total: filtered.length }, auditSummary: `Listed ${page.length} projects` };
      },
    },
    {
      name: 'get_project',
      title: 'Get Project Details',
      description: 'Read a Project by ID including milestones, toolRequirements, logs, ideasProblems, and linked notes.',
      module: 'projects',
      action: 'read',
      readOnlyHint: true,
      inputShape: { id: z.string().min(1) },
      handler: async (args, ctx) => {
        const id = String(args.id);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'read', { projectId: id });
        const row = rt.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        return { data: { project: mapProjectRow(row) }, affectedIds: [id], auditSummary: `Read project "${String(row.title)}"` };
      },
    },
    {
      name: 'create_project',
      title: 'Create Project',
      description: 'Create a new Project using one of the 5 official statuses.',
      module: 'projects',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(200),
        category: z.string().max(80).optional(),
        objective: z.string().max(2000).optional(),
        requirements: z.string().max(2000).optional(),
        currentStage: z.string().max(120).optional(),
        status: z.enum(['Yet to Start', 'In Progress', 'On Hold', 'Completed', 'Dropped']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        startDate: z.string().optional(),
        targetDate: z.string().optional(),
      },
      handler: async (args) => {
        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Project title is required.');
        const status = (args.status || 'Yet to Start') as ProjectStatus;
        if (!PROJECT_STATUSES.includes(status)) throw new McpAuthError(400, 'VALIDATION', 'Invalid project status.');
        const catRec = resolveActiveCategory(rt.db, 'project', {
          categoryName: args.category ? String(args.category) : 'General',
        });
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO projects (
              id, title, category, category_id, objective, requirements, current_stage, status, priority,
              start_date, target_date, milestones_json, tool_requirements_json, important_links_json, logs_json, ideas_problems_json,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', '[]', '[]', '[]', ?, ?, NULL)`
          )
          .run(
            id,
            title,
            catRec ? catRec.name : String(args.category || 'General'),
            catRec ? catRec.id : null,
            String(args.objective || ''),
            String(args.requirements || ''),
            String(args.currentStage || 'Planning'),
            status,
            String(args.priority || 'medium'),
            args.startDate && isValidLocalDate(args.startDate) ? String(args.startDate) : null,
            args.targetDate && isValidLocalDate(args.targetDate) ? String(args.targetDate) : null,
            ts,
            ts
          );
        const created = mapProjectRow(rt.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>);
        rt.logChange('Projects', 'create', 'project', id, `MCP created project "${title}"`);
        return { data: { project: created }, affectedIds: [id], auditSummary: `Created project "${title}"` };
      },
    },
    {
      name: 'update_project',
      title: 'Update Project',
      description: 'Update Project metadata, stage, or official status (Yet to Start, In Progress, On Hold, Completed, Dropped).',
      module: 'projects',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        title: z.string().min(1).max(200).optional(),
        category: z.string().max(80).optional(),
        objective: z.string().max(2000).optional(),
        requirements: z.string().max(2000).optional(),
        currentStage: z.string().max(120).optional(),
        status: z.enum(['Yet to Start', 'In Progress', 'On Hold', 'Completed', 'Dropped']).optional(),
        priority: z.enum(['low', 'medium', 'high']).optional(),
        startDate: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId: id });
        const existing = rt.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        if (args.expectedRevision !== undefined) {
          globalOperationCoordinator.assertRevision({
            module: 'projects',
            entityType: 'project',
            entityId: id,
            expectedRevision: Number(args.expectedRevision),
            currentRevision: Number(existing.revision ?? 1),
            lastOrigin: (existing.last_origin ? String(existing.last_origin) : 'human_gui') as
              | 'human_gui'
              | 'violet_mcp'
              | 'other_mcp_client'
              | 'scheduled_system'
              | 'internal_system',
            origin: ctx.origin || 'violet_mcp',
            operationId: ctx.operationId || newId(),
          });
        }
        const newStatus = args.status ? String(args.status) : String(existing.status);
        if (!PROJECT_STATUSES.includes(newStatus as ProjectStatus)) {
          throw new McpAuthError(400, 'VALIDATION', 'Invalid project status.');
        }
        const nextTitle = args.title !== undefined ? String(args.title).trim() : String(existing.title);
        const ts = nowIso();
        rt.db
          .prepare(
            `UPDATE projects SET title = ?, category = ?, objective = ?, requirements = ?, current_stage = ?, status = ?, priority = ?, start_date = ?, target_date = ?, revision = COALESCE(revision, 1) + 1, last_origin = ?, last_operation_id = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nextTitle,
            args.category !== undefined ? String(args.category) : String(existing.category),
            args.objective !== undefined ? String(args.objective) : String(existing.objective),
            args.requirements !== undefined ? String(args.requirements) : String(existing.requirements),
            args.currentStage !== undefined ? String(args.currentStage) : String(existing.current_stage),
            newStatus,
            args.priority !== undefined ? String(args.priority) : String(existing.priority),
            args.startDate !== undefined ? (args.startDate ? String(args.startDate) : null) : (existing.start_date ? String(existing.start_date) : null),
            args.targetDate !== undefined ? (args.targetDate ? String(args.targetDate) : null) : (existing.target_date ? String(existing.target_date) : null),
            ctx.origin || 'violet_mcp',
            ctx.operationId || null,
            ts,
            id
          );
        if (newStatus !== String(existing.status)) {
          rt.recordProgressSnapshot('project', id, null, nextTitle, 'status', String(existing.status), newStatus, 'mcp');
        }
        const updated = mapProjectRow(rt.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>);
        return { data: { project: updated }, affectedIds: [id], auditSummary: `Updated project "${nextTitle}"` };
      },
    },
    {
      name: 'list_milestones',
      title: 'List Project Milestones',
      description: 'List milestones for a Project.',
      module: 'projects',
      action: 'read',
      readOnlyHint: true,
      inputShape: { projectId: z.string().min(1) },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'read', { projectId });
        const row = rt.db.prepare('SELECT title, milestones_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
          | { title: string; milestones_json: string }
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const milestones = parseJsonSafe<Array<Record<string, unknown>>>(row.milestones_json, []);
        return {
          data: { projectId, projectTitle: row.title, milestones },
          auditSummary: `Listed ${milestones.length} milestones for "${row.title}"`,
        };
      },
    },
    {
      name: 'update_milestone',
      title: 'Add or Update Project Milestone',
      description: 'Add a new milestone or update status/title/dueDate on an existing Project milestone.',
      module: 'projects',
      action: 'update',
      inputShape: {
        projectId: z.string().min(1),
        milestoneId: z.string().optional(),
        title: z.string().min(1).max(200).optional(),
        completed: z.boolean().optional(),
        dueDate: z.string().nullable().optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const row = rt.db.prepare('SELECT title, milestones_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
          | { title: string; milestones_json: string }
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const milestones = parseJsonSafe<Array<Record<string, unknown>>>(row.milestones_json, []);
        let targetId = args.milestoneId ? String(args.milestoneId) : '';
        let updated: Array<Record<string, unknown>>;
        if (targetId) {
          const idx = milestones.findIndex((m) => String(m.id) === targetId);
          if (idx === -1) throw new McpAuthError(404, 'NOT_FOUND', 'Milestone not found.');
          updated = milestones.map((m, i) =>
            i === idx
              ? {
                  ...m,
                  title: args.title !== undefined ? String(args.title).trim() : m.title,
                  completed: args.completed !== undefined ? Boolean(args.completed) : m.completed,
                  dueDate: args.dueDate !== undefined ? args.dueDate : m.dueDate,
                }
              : m
          );
        } else {
          if (!args.title) throw new McpAuthError(400, 'VALIDATION', 'title is required when adding a new milestone.');
          targetId = newId();
          updated = [
            ...milestones,
            {
              id: targetId,
              title: String(args.title).trim(),
              completed: Boolean(args.completed),
              dueDate: args.dueDate || null,
            },
          ];
        }
        rt.db.prepare('UPDATE projects SET milestones_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(updated), nowIso(), projectId);
        return {
          data: { projectId, milestoneId: targetId, milestones: updated },
          affectedIds: [projectId],
          auditSummary: `Updated milestone on project "${row.title}"`,
        };
      },
    },
    {
      name: 'link_project_note',
      title: 'Link General Note to Project',
      description: 'Link a non-vault General Note to a Project via authoritative entity_links.',
      module: 'projects',
      action: 'link',
      inputShape: {
        projectId: z.string().min(1),
        noteId: z.string().min(1),
        relation: z.string().max(40).optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        const noteId = String(args.noteId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        if (isVaultEntityId(rt.db, noteId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes vault items cannot be linked to projects.');
        }
        const res = createEntityLink(rt.db, {
          sourceType: 'project',
          sourceId: projectId,
          targetType: 'note',
          targetId: noteId,
          relation: args.relation ? String(args.relation) : 'project_note',
        });
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return {
          data: { link: res.link, created: res.created },
          affectedIds: [projectId, noteId],
          auditSummary: `Linked note ${noteId} to project ${projectId}`,
        };
      },
    },
    {
      name: 'link_component',
      title: 'Add Tool/Component Requirement to Project',
      description: 'Add or update a required tool/component entry on a Project referencing a Tools & Components inventory item.',
      module: 'projects',
      action: 'link',
      inputShape: {
        projectId: z.string().min(1),
        inventoryItemId: z.string().optional(),
        name: z.string().min(1).max(200),
        quantityNeeded: z.number().min(0).optional(),
        notes: z.string().max(500).optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const row = rt.db.prepare('SELECT title, tool_requirements_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
          | { title: string; tool_requirements_json: string }
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const reqs = parseJsonSafe<Array<Record<string, unknown>>>(row.tool_requirements_json, []);
        const entry = {
          id: newId(),
          inventoryItemId: args.inventoryItemId ? String(args.inventoryItemId) : null,
          name: String(args.name).trim(),
          quantityNeeded: args.quantityNeeded ?? 1,
          acquired: false,
          notes: String(args.notes || ''),
        };
        const updated = [...reqs, entry];
        rt.db.prepare('UPDATE projects SET tool_requirements_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(updated), nowIso(), projectId);
        return {
          data: { projectId, requirement: entry, totalRequirements: updated.length },
          affectedIds: [projectId],
          auditSummary: `Linked component "${entry.name}" to project "${row.title}"`,
        };
      },
    },
    {
      name: 'list_project_logs',
      title: 'List Project Progress Logs',
      description: 'List progress/work logs recorded on a Project.',
      module: 'projects',
      action: 'read',
      readOnlyHint: true,
      inputShape: { projectId: z.string().min(1) },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'read', { projectId });
        const row = rt.db.prepare('SELECT title, logs_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
          | { title: string; logs_json: string }
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const logs = parseJsonSafe<Array<Record<string, unknown>>>(row.logs_json, []);
        return { data: { projectId, projectTitle: row.title, logs }, auditSummary: `Listed ${logs.length} project logs` };
      },
    },
    {
      name: 'create_project_log',
      title: 'Add Project Progress Log',
      description: 'Append a timestamped progress log entry to a Project.',
      module: 'projects',
      action: 'update',
      inputShape: {
        projectId: z.string().min(1),
        summary: z.string().min(1).max(2000),
        date: z.string().optional(),
        stage: z.string().max(120).optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const row = rt.db.prepare('SELECT title, current_stage, logs_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId) as
          | { title: string; current_stage: string; logs_json: string }
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const logs = parseJsonSafe<Array<Record<string, unknown>>>(row.logs_json, []);
        const ts = nowIso();
        const entryDate = args.date && isValidLocalDate(args.date) ? String(args.date) : todayLocalDate();
        const entry = {
          id: newId(),
          date: entryDate,
          stage: args.stage ? String(args.stage) : row.current_stage,
          summary: String(args.summary).trim(),
          createdAt: ts,
        };
        const updated = [entry, ...logs];
        rt.db
          .prepare('UPDATE projects SET logs_json = ?, last_activity_at = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(updated), ts, ts, projectId);
        rt.db
          .prepare(
            `INSERT INTO project_journal_entries (
              id, project_id, entry_date, entry_time, title, content_markdown, entry_type,
              duration_minutes, tags_json, prompts_json, linked_milestone_ids_json,
              linked_entity_refs_json, attachment_file_ids_json, revision_count, legacy_log_id,
              created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'Work Session', NULL, '[]', '{}', '[]', '[]', '[]', 1, ?, ?, ?, NULL)`
          )
          .run(
            newId(),
            projectId,
            entryDate,
            ts.slice(11, 16),
            entry.summary.slice(0, 90),
            entry.summary,
            entry.id,
            ts,
            ts
          );
        return { data: { projectId, log: entry }, affectedIds: [projectId], auditSummary: `Added log to project "${row.title}"` };
      },
    },
    {
      name: 'update_project_ideas',
      title: 'Update Project Ideas & Problems',
      description: 'Append or replace entries in a Project Ideas & Problems workspace section.',
      module: 'projects',
      action: 'update',
      inputShape: {
        projectId: z.string().min(1),
        mode: z.enum(['append', 'replace']).optional(),
        title: z.string().max(240).optional(),
        details: z.string().max(2000).optional(),
        kind: z.enum(['idea', 'problem', 'note']).optional(),
        resolved: z.boolean().optional(),
        items: z.array(z.record(z.string(), z.unknown())).optional(),
      },
      handler: async (args, ctx) => {
        const projectId = String(args.projectId);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'update', { projectId });
        const row = rt.db
          .prepare('SELECT title, ideas_problems_json FROM projects WHERE id = ? AND deleted_at IS NULL')
          .get(projectId) as { title: string; ideas_problems_json: string } | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
        const current = parseJsonSafe<Array<Record<string, unknown>>>(row.ideas_problems_json, []);

        let nextItems: Array<Record<string, unknown>>;
        if (Array.isArray(args.items)) {
          nextItems = args.mode === 'replace' ? args.items : [...current, ...args.items];
        } else if (args.title) {
          const entry = {
            id: newId(),
            title: String(args.title).trim(),
            details: String(args.details || '').trim(),
            kind: args.kind || 'idea',
            resolved: Boolean(args.resolved),
            createdAt: nowIso(),
          };
          nextItems = args.mode === 'replace' ? [entry] : [...current, entry];
        } else {
          throw new McpAuthError(400, 'VALIDATION', 'Provide items or title to update project ideas/problems.');
        }

        rt.db
          .prepare('UPDATE projects SET ideas_problems_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(nextItems), nowIso(), projectId);
        return {
          data: { projectId, ideasProblems: nextItems, count: nextItems.length },
          affectedIds: [projectId],
          auditSummary: `Updated ideas & problems on project "${row.title}"`,
        };
      },
    },
    {
      name: 'delete_project',
      title: 'Delete Project (Requires Approval)',
      description: 'Request local user approval to move a Project to Recycle Bin (historical expenses & notes remain preserved).',
      module: 'projects',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        rt.auth.assertAuthorized(ctx.client, 'projects', 'delete', { projectId: id });
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_project',
          module: 'projects',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
            return {
              summary: `Move project "${String(row.title)}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete project "${String(row.title)}"`,
                module: 'projects',
                operation: 'delete',
                affectedRecords: [{ entityType: 'project', id, label: String(row.title) }],
                before: { title: row.title, status: row.status, category: row.category },
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Historical Money Manager expenses and linked notes are preserved.'],
              },
              expectedVersions: { projectId: id, updatedAt: row.updated_at ? String(row.updated_at) : null },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },

    // =========================================================================
    // SKILLS & BOOKS (LEARNING)
    // =========================================================================
    {
      name: 'list_skills',
      title: 'List Skills & Courses',
      description: 'List active non-book learning items (technical skills, courses, certifications).',
      module: 'learning',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        status: z.string().optional(),
      },
      handler: async (args) => {
        const rows = rt.db
          .prepare("SELECT * FROM learning_items WHERE deleted_at IS NULL AND type != 'book' ORDER BY created_at DESC")
          .all() as Array<Record<string, unknown>>;
        const items = rows
          .filter((r) => (!args.status ? true : String(r.status) === String(args.status)))
          .map((r) => ({
            id: String(r.id),
            type: String(r.type),
            category: String(r.category),
            title: String(r.title),
            authorOrProvider: String(r.author_or_provider || ''),
            currentTopicOrChapter: String(r.current_topic_or_chapter || ''),
            status: String(r.status || 'Yet to Start'),
            roadmap: parseJsonSafe(String(r.roadmap_json), []),
            notes: String(r.notes || ''),
          }));
        return { data: { skills: items, count: items.length }, auditSummary: `Listed ${items.length} skills` };
      },
    },
    {
      name: 'list_books',
      title: 'List Books & Reading Tracker',
      description: 'List active books with currentPage, totalPages (null if unset), and reading status.',
      module: 'learning',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        status: z.string().optional(),
      },
      handler: async (args) => {
        const rows = rt.db
          .prepare("SELECT * FROM learning_items WHERE deleted_at IS NULL AND type = 'book' ORDER BY created_at DESC")
          .all() as Array<Record<string, unknown>>;
        const items = rows
          .filter((r) => (!args.status ? true : String(r.status) === String(args.status)))
          .map((r) => ({
            id: String(r.id),
            category: String(r.category),
            title: String(r.title),
            authorOrProvider: String(r.author_or_provider || ''),
            currentTopicOrChapter: String(r.current_topic_or_chapter || ''),
            currentPage: Number(r.current_page || 0),
            totalPages: r.total_pages !== null ? Number(r.total_pages) : null,
            status: String(r.status || 'Yet to Start'),
            notes: String(r.notes || ''),
          }));
        return { data: { books: items, count: items.length }, auditSummary: `Listed ${items.length} books` };
      },
    },
    {
      name: 'update_skill_progress',
      title: 'Update Skill Status & Topic',
      description: 'Update status, current topic/chapter, or notes on a skill/course.',
      module: 'learning',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        status: z.enum(['Yet to Start', 'In Progress', 'Completed', 'Paused']).optional(),
        currentTopicOrChapter: z.string().max(200).optional(),
        notes: z.string().max(2000).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM learning_items WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Learning item not found.');
        const ts = nowIso();
        rt.db
          .prepare('UPDATE learning_items SET status = ?, current_topic_or_chapter = ?, notes = ?, updated_at = ? WHERE id = ?')
          .run(
            args.status !== undefined ? String(args.status) : String(existing.status),
            args.currentTopicOrChapter !== undefined ? String(args.currentTopicOrChapter) : String(existing.current_topic_or_chapter || ''),
            args.notes !== undefined ? String(args.notes) : String(existing.notes || ''),
            ts,
            id
          );
        return { data: { id, updated: true }, affectedIds: [id], auditSummary: `Updated skill "${String(existing.title)}"` };
      },
    },
    {
      name: 'update_reading_progress',
      title: 'Update Book Reading Progress',
      description: 'Update currentPage/chapter/status on a book (enforces currentPage <= totalPages; never invents missing totalPages).',
      module: 'learning',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        currentPage: z.number().int().min(0),
        currentTopicOrChapter: z.string().max(200).optional(),
        status: z.enum(['Yet to Start', 'In Progress', 'Completed', 'Paused']).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM learning_items WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Book not found.');
        const currentPage = Math.max(0, Math.floor(Number(args.currentPage)));
        const totalPages = existing.total_pages !== null ? Number(existing.total_pages) : null;
        if (totalPages !== null && currentPage > totalPages) {
          throw new McpAuthError(400, 'VALIDATION', `currentPage (${currentPage}) cannot exceed totalPages (${totalPages}).`);
        }
        const ts = nowIso();
        rt.db
          .prepare('UPDATE learning_items SET current_page = ?, current_topic_or_chapter = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(
            currentPage,
            args.currentTopicOrChapter !== undefined ? String(args.currentTopicOrChapter) : String(existing.current_topic_or_chapter || ''),
            args.status !== undefined ? String(args.status) : String(existing.status),
            ts,
            id
          );
        if (currentPage !== Number(existing.current_page || 0)) {
          rt.recordProgressSnapshot(
            'learning_item',
            id,
            null,
            String(existing.title),
            'current_page',
            String(Number(existing.current_page || 0)),
            String(currentPage),
            'mcp'
          );
        }
        return {
          data: { id, currentPage, totalPages, title: String(existing.title) },
          affectedIds: [id],
          auditSummary: `Updated reading progress on "${String(existing.title)}" to p.${currentPage}`,
        };
      },
    },
    {
      name: 'create_learning_log',
      title: 'Create Learning Study Log',
      description: 'Log study time spent on a skill or book into Study Log.',
      module: 'learning',
      action: 'create',
      inputShape: {
        learningItemId: z.string().min(1),
        durationMinutes: z.number().min(1).max(1440),
        date: z.string().optional(),
        summary: z.string().max(1000).optional(),
      },
      handler: async (args) => {
        const itemId = String(args.learningItemId);
        const item = rt.db.prepare('SELECT id, title FROM learning_items WHERE id = ? AND deleted_at IS NULL').get(itemId) as
          | { id: string; title: string }
          | undefined;
        if (!item) throw new McpAuthError(404, 'NOT_FOUND', 'Learning item not found.');
        const date = args.date && isValidLocalDate(args.date) ? String(args.date) : todayLocalDate();
        const durationSec = Math.round(Number(args.durationMinutes) * 60);
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO study_sessions (
              id, kind, activity_category_id, date, duration_sec, questions_attempted, scope, subject_id, subject_name,
              topic_id, topic_name, learning_item_id, summary, difficulty, next_topic, is_manual, created_at, updated_at, deleted_at
            ) VALUES (?, 'study', 'act-cat-study', ?, ?, NULL, 'others', NULL, ?, NULL, '', ?, ?, '', '', 1, ?, ?, NULL)`
          )
          .run(id, date, durationSec, item.title, itemId, String(args.summary || ''), ts, ts);
        return {
          data: { id, learningItemId: itemId, title: item.title, durationSec, date },
          affectedIds: [id, itemId],
          auditSummary: `Logged ${args.durationMinutes}m learning session on "${item.title}"`,
        };
      },
    },
    {
      name: 'create_skill_or_book',
      title: 'Create Skill, Course, or Book',
      description: 'Add a new skill, course, or reading book entry inside Other Skills & Books.',
      module: 'learning',
      action: 'create',
      inputShape: {
        type: z.enum(['skill', 'course', 'book', 'other']).optional(),
        title: z.string().min(1).max(200),
        category: z.string().max(80).optional(),
        authorOrProvider: z.string().max(160).optional(),
        sourceUrl: z.string().max(1000).optional(),
        totalPages: z.number().int().min(1).max(50000).nullable().optional(),
        status: z.enum(['Yet to Start', 'In Progress', 'Completed', 'Paused']).optional(),
        notes: z.string().max(2000).optional(),
      },
      handler: async (args) => {
        const title = String(args.title || '').trim();
        if (!title) throw new McpAuthError(400, 'VALIDATION', 'Title is required.');
        const itemType = String(args.type || 'skill');
        const sourceUrl = args.sourceUrl ? String(args.sourceUrl).trim() : '';
        if (sourceUrl && !isSafeHttpUrl(sourceUrl)) {
          throw new McpAuthError(400, 'INVALID_URL', 'sourceUrl must be http:// or https://.');
        }
        const totalPagesVal =
          args.totalPages !== undefined && args.totalPages !== null ? Number(args.totalPages) : null;
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO learning_items (
              id, type, category, title, author_or_provider, source_url,
              current_topic_or_chapter, current_page, total_pages, status,
              show_in_personal_learning, roadmap_json, notes, created_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, '', 0, ?, ?, 1, '[]', ?, ?, NULL)`
          )
          .run(
            id,
            itemType,
            String(args.category || (itemType === 'book' ? 'Reading' : 'Technical Skills')),
            title,
            String(args.authorOrProvider || '').trim(),
            sourceUrl,
            totalPagesVal,
            String(args.status || 'Yet to Start'),
            String(args.notes || ''),
            ts
          );
        return {
          data: { id, type: itemType, title, category: String(args.category || (itemType === 'book' ? 'Reading' : 'Technical Skills')) },
          affectedIds: [id],
          auditSummary: `Created ${itemType} "${title}"`,
        };
      },
    },

    // =========================================================================
    // FUTURE PLANS
    // =========================================================================
    {
      name: 'list_goals',
      title: 'List Future Plans & Horizons',
      description: 'List the 6 Future Plans horizons and their objectives/milestones.',
      module: 'future_plans',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        horizonKey: z.string().optional(),
      },
      handler: async (args) => {
        const rows = rt.db
          .prepare('SELECT * FROM future_plans WHERE deleted_at IS NULL ORDER BY created_at ASC')
          .all() as Array<Record<string, unknown>>;
        const plans = rows
          .filter((r) => (!args.horizonKey ? true : String(r.horizon_key) === String(args.horizonKey)))
          .map((r) => ({
            id: String(r.id),
            horizonKey: String(r.horizon_key),
            title: String(r.title),
            startDate: String(r.start_date),
            endDate: String(r.end_date),
            description: String(r.description || ''),
            objectives: parseJsonSafe<Array<Record<string, unknown>>>(String(r.objectives_json), []),
          }));
        return { data: { plans, count: plans.length }, auditSummary: `Listed ${plans.length} Future Plans` };
      },
    },
    {
      name: 'create_goal',
      title: 'Add Objective to Future Plan Horizon',
      description: 'Add a new objective/milestone to one of the Future Plan horizons.',
      module: 'future_plans',
      action: 'create',
      inputShape: {
        planId: z.string().min(1),
        title: z.string().min(1).max(300),
        targetDate: z.string().optional(),
      },
      handler: async (args) => {
        const planId = String(args.planId);
        const existing = rt.db.prepare('SELECT * FROM future_plans WHERE id = ? AND deleted_at IS NULL').get(planId) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Future plan horizon not found.');
        const objectives = parseJsonSafe<Array<{ id: string; title: string; completed: boolean; targetDate?: string | null }>>(
          String(existing.objectives_json),
          []
        );
        const newObj = {
          id: newId(),
          title: String(args.title).trim(),
          completed: false,
          targetDate: args.targetDate && isValidLocalDate(args.targetDate) ? String(args.targetDate) : null,
        };
        const updated = [...objectives, newObj];
        rt.db.prepare('UPDATE future_plans SET objectives_json = ? WHERE id = ?').run(JSON.stringify(updated), planId);
        return {
          data: { planId, objective: newObj, totalObjectives: updated.length },
          affectedIds: [planId],
          auditSummary: `Added objective "${newObj.title}" to "${String(existing.title)}"`,
        };
      },
    },
    {
      name: 'update_goal',
      title: 'Update Future Plan or Objective',
      description: 'Update a Future Plan description/dates or toggle/rename an objective inside it.',
      module: 'future_plans',
      action: 'update',
      inputShape: {
        planId: z.string().min(1),
        description: z.string().max(4000).optional(),
        objectiveId: z.string().optional(),
        objectiveTitle: z.string().max(300).optional(),
        completed: z.boolean().optional(),
      },
      handler: async (args) => {
        const planId = String(args.planId);
        const existing = rt.db.prepare('SELECT * FROM future_plans WHERE id = ? AND deleted_at IS NULL').get(planId) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Future plan not found.');
        const objectives = parseJsonSafe<Array<Record<string, unknown>>>(String(existing.objectives_json), []);
        const prevDone = objectives.filter((o) => o.completed).length;

        let nextObjectives = objectives;
        if (args.objectiveId) {
          const idx = objectives.findIndex((o) => String(o.id) === String(args.objectiveId));
          if (idx === -1) throw new McpAuthError(404, 'NOT_FOUND', 'Objective not found.');
          nextObjectives = objectives.map((o, i) =>
            i === idx
              ? {
                  ...o,
                  title: args.objectiveTitle !== undefined ? String(args.objectiveTitle).trim() : o.title,
                  completed: args.completed !== undefined ? Boolean(args.completed) : o.completed,
                }
              : o
          );
        }
        rt.db
          .prepare('UPDATE future_plans SET description = ?, objectives_json = ? WHERE id = ?')
          .run(
            args.description !== undefined ? String(args.description) : String(existing.description || ''),
            JSON.stringify(nextObjectives),
            planId
          );
        const newDone = nextObjectives.filter((o) => o.completed).length;
        if (newDone !== prevDone) {
          rt.recordProgressSnapshot(
            'future_plan',
            planId,
            null,
            String(existing.title),
            'objectives_completed',
            `${prevDone}/${objectives.length}`,
            `${newDone}/${nextObjectives.length}`,
            'mcp'
          );
        }
        return { data: { planId, objectives: nextObjectives }, affectedIds: [planId], auditSummary: `Updated Future Plan "${String(existing.title)}"` };
      },
    },
    {
      name: 'list_goal_milestones',
      title: 'List Future Plan Objectives',
      description: 'List objectives/milestones inside a specific Future Plan horizon.',
      module: 'future_plans',
      action: 'read',
      readOnlyHint: true,
      inputShape: { planId: z.string().min(1) },
      handler: async (args) => {
        const plan = rt.db
          .prepare('SELECT id, title, objectives_json FROM future_plans WHERE id = ? AND deleted_at IS NULL')
          .get(String(args.planId)) as { id: string; title: string; objectives_json: string } | undefined;
        if (!plan) throw new McpAuthError(404, 'NOT_FOUND', 'Future plan not found.');
        const objectives = parseJsonSafe<Array<Record<string, unknown>>>(plan.objectives_json, []);
        return { data: { planId: plan.id, title: plan.title, objectives }, auditSummary: `Listed ${objectives.length} objectives` };
      },
    },
    {
      name: 'create_goal_activity',
      title: 'Create Planner Activity Linked to Future Plan',
      description: 'Create a planned activity and link it to a Future Plan horizon.',
      module: 'future_plans',
      action: 'create',
      inputShape: {
        planId: z.string().min(1),
        title: z.string().min(1).max(200),
        date: z.string().optional(),
        plannedDurationMin: z.number().int().min(5).max(720).optional(),
      },
      handler: async (args) => {
        const planId = String(args.planId);
        const plan = rt.db.prepare('SELECT id, title FROM future_plans WHERE id = ? AND deleted_at IS NULL').get(planId) as
          | { id: string; title: string }
          | undefined;
        if (!plan) throw new McpAuthError(404, 'NOT_FOUND', 'Future plan not found.');
        const actId = newId();
        const ts = nowIso();
        const date = args.date && isValidLocalDate(args.date) ? String(args.date) : null;
        rt.db
          .prepare(
            `INSERT INTO planner_activities (
              id, title, description, category, tracked_work_kind, date, planned_duration_min, actual_duration_sec,
              priority, state, notes, created_at, updated_at, deleted_at
            ) VALUES (?, ?, ?, 'Personal', 'other', ?, ?, 0, 'medium', 'planned', ?, ?, ?, NULL)`
          )
          .run(actId, String(args.title).trim(), `For plan: ${plan.title}`, date, args.plannedDurationMin !== undefined ? Number(args.plannedDurationMin) : 45, '', ts, ts);
        createEntityLink(rt.db, {
          sourceType: 'future_plan',
          sourceId: planId,
          targetType: 'activity',
          targetId: actId,
          relation: 'goal_activity',
        });
        return {
          data: { activityId: actId, planId, title: String(args.title).trim(), date },
          affectedIds: [actId, planId],
          auditSummary: `Created planner activity for "${plan.title}"`,
        };
      },
    },

    // =========================================================================
    // INVENTORY (TOOLS & COMPONENTS) & RESOURCES
    // =========================================================================
    {
      name: 'list_components',
      title: 'List Tools & Components',
      description: 'List active tools, electronic components, and software items in inventory.',
      module: 'inventory',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        category: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args) => {
        const rows = rt.db
          .prepare('SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY created_at DESC')
          .all() as Array<Record<string, unknown>>;
        const q = args.search ? String(args.search).trim().toLowerCase() : '';
        const filtered = rows
          .filter((r) => (!args.category ? true : String(r.category).toLowerCase() === String(args.category).toLowerCase()))
          .filter((r) => (!q ? true : String(r.name).toLowerCase().includes(q) || String(r.model_type).toLowerCase().includes(q)))
          .slice(0, clampLimit(args.limit, 50, 100))
          .map((r) => ({
            id: String(r.id),
            category: String(r.category),
            name: String(r.name),
            modelType: String(r.model_type || ''),
            quantity: Number(r.quantity || 0),
            unit: String(r.unit || 'pcs'),
            storageLocation: String(r.storage_location || ''),
            unitPricePaise: Number(r.unit_price_paise || 0),
            notes: String(r.notes || ''),
          }));
        return { data: { components: filtered, count: filtered.length }, auditSummary: `Listed ${filtered.length} inventory items` };
      },
    },
    {
      name: 'get_component',
      title: 'Get Component Details',
      description: 'Read a Tools & Components item by ID.',
      module: 'inventory',
      action: 'read',
      readOnlyHint: true,
      inputShape: { id: z.string().min(1) },
      handler: async (args) => {
        const row = rt.db.prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(String(args.id)) as
          | Record<string, unknown>
          | undefined;
        if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
        return {
          data: {
            component: {
              id: String(row.id),
              category: String(row.category),
              name: String(row.name),
              modelType: String(row.model_type || ''),
              quantity: Number(row.quantity || 0),
              unit: String(row.unit || 'pcs'),
              storageLocation: String(row.storage_location || ''),
              unitPricePaise: Number(row.unit_price_paise || 0),
              specifications: parseJsonSafe(String(row.specifications_json), []),
              importantLinks: parseJsonSafe(String(row.important_links_json), []),
              notes: String(row.notes || ''),
            },
          },
          affectedIds: [String(row.id)],
          auditSummary: `Read component "${String(row.name)}"`,
        };
      },
    },
    {
      name: 'create_component',
      title: 'Create Tool / Component',
      description: 'Add a new item to Tools & Components inventory (stock only; use purchase_component to record a financial purchase).',
      module: 'inventory',
      action: 'create',
      inputShape: {
        name: z.string().min(1).max(200),
        category: z.string().max(80).optional(),
        modelType: z.string().max(120).optional(),
        quantity: z.number().min(0).optional(),
        unit: z.string().max(30).optional(),
        storageLocation: z.string().max(120).optional(),
        unitPricePaise: z.number().int().min(0).optional(),
        notes: z.string().max(1000).optional(),
      },
      handler: async (args) => {
        const name = String(args.name || '').trim();
        const catRec = resolveActiveCategory(rt.db, 'inventory', {
          categoryName: args.category ? String(args.category) : 'Electronic Components',
        });
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO inventory_items (id, category, category_id, name, model_type, quantity, unit, storage_location, unit_price_paise, notes, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(
            id,
            catRec ? catRec.name : String(args.category || 'Electronic Components'),
            catRec ? catRec.id : null,
            name,
            String(args.modelType || ''),
            Math.max(0, Number(args.quantity || 0)),
            String(args.unit || 'pcs'),
            String(args.storageLocation || ''),
            Math.max(0, Math.round(Number(args.unitPricePaise || 0))),
            String(args.notes || ''),
            ts,
            ts
          );
        return { data: { id, name }, affectedIds: [id], auditSummary: `Created component "${name}"` };
      },
    },
    {
      name: 'update_component_quantity',
      title: 'Adjust Component Quantity',
      description: 'Adjust quantity (delta or exact value) on an inventory item without creating a financial transaction.',
      module: 'inventory',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        quantity: z.number().min(0).optional(),
        delta: z.number().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT id, name, quantity FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id) as
          | { id: string; name: string; quantity: number }
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
        const nextQty =
          args.quantity !== undefined ? Number(args.quantity) : Number(existing.quantity) + Number(args.delta || 0);
        if (!Number.isFinite(nextQty) || nextQty < 0) {
          throw new McpAuthError(400, 'VALIDATION', 'Quantity cannot be negative.');
        }
        rt.db.prepare('UPDATE inventory_items SET quantity = ?, updated_at = ? WHERE id = ?').run(nextQty, nowIso(), id);
        return {
          data: { id, name: existing.name, previousQuantity: existing.quantity, quantity: nextQty },
          affectedIds: [id],
          auditSummary: `Updated "${existing.name}" quantity to ${nextQty}`,
        };
      },
    },
    {
      name: 'update_component',
      title: 'Update Tool / Component Details',
      description: 'Update metadata, storage location, model/type, unit price, or notes on a Tools & Components inventory item.',
      module: 'inventory',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        name: z.string().min(1).max(200).optional(),
        category: z.string().max(80).optional(),
        modelType: z.string().max(120).optional(),
        storageLocation: z.string().max(120).optional(),
        unitPricePaise: z.number().int().min(0).optional(),
        notes: z.string().max(2000).optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
        const nextName = args.name !== undefined ? String(args.name).trim() : String(existing.name);
        if (!nextName) throw new McpAuthError(400, 'VALIDATION', 'Component name cannot be empty.');
        const ts = nowIso();
        rt.db
          .prepare(
            'UPDATE inventory_items SET name = ?, category = ?, model_type = ?, storage_location = ?, unit_price_paise = ?, notes = ?, updated_at = ? WHERE id = ?'
          )
          .run(
            nextName,
            args.category !== undefined ? String(args.category).trim() : String(existing.category),
            args.modelType !== undefined ? String(args.modelType).trim() : String(existing.model_type || ''),
            args.storageLocation !== undefined ? String(args.storageLocation).trim() : String(existing.storage_location || ''),
            args.unitPricePaise !== undefined ? Math.max(0, Math.round(Number(args.unitPricePaise))) : Number(existing.unit_price_paise || 0),
            args.notes !== undefined ? String(args.notes) : String(existing.notes || ''),
            ts,
            id
          );
        return { data: { id, name: nextName, updated: true }, affectedIds: [id], auditSummary: `Updated component "${nextName}"` };
      },
    },
    {
      name: 'delete_component',
      title: 'Delete Tool / Component (Requires Approval)',
      description: 'Request local UI approval to move an inventory item to the Recycle Bin.',
      module: 'inventory',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_component',
          module: 'inventory',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT id, name, category, quantity, updated_at FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id) as
              | { id: string; name: string; category: string; quantity: number; updated_at: string | null }
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Inventory item not found.');
            return {
              summary: `Move inventory item "${row.name}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete component "${row.name}"`,
                module: 'inventory',
                operation: 'delete',
                affectedRecords: [{ entityType: 'inventory_item', id, label: row.name }],
                before: { name: row.name, category: row.category, quantity: row.quantity },
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Recoverable via Recycle Bin'],
              },
              expectedVersions: { componentId: id, updatedAt: row.updated_at || null },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'purchase_component',
      title: 'Purchase Component (Requires Approval + Finance Opt-In)',
      description: 'Request local approval to atomically record a component purchase (updates stock and writes ONE authoritative Money Manager transaction).',
      module: 'inventory',
      action: 'create',
      requiresApproval: true,
      requiresFinanceOptIn: true,
      extraRequirements: [{ module: 'finance', action: 'create' }],
      inputShape: {
        inventoryItemId: z.string().optional(),
        itemName: z.string().max(200).optional(),
        quantity: z.number().positive(),
        unitRatePaise: z.number().int().min(0),
        accountId: z.string().optional(),
        projectId: z.string().optional(),
        category: z.string().max(80).optional(),
        description: z.string().max(400).optional(),
        date: z.string().optional(),
        addToStock: z.boolean().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        rt.auth.assertAuthorized(ctx.client, 'finance', 'create');
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'purchase_component',
          module: 'inventory',
          operation: 'purchase',
          args,
          buildPreview: () => {
            const quantity = Number(args.quantity || 0);
            const unitRatePaise = Math.round(Number(args.unitRatePaise || 0));
            const totalPaise = multiplyQuantityRatePaise(quantity, unitRatePaise);
            let itemName = String(args.itemName || 'Component Purchase').trim();
            let invUpdatedAt: string | null = null;
            if (args.inventoryItemId) {
              const inv = rt.db
                .prepare('SELECT id, name, quantity, updated_at FROM inventory_items WHERE id = ? AND deleted_at IS NULL')
                .get(String(args.inventoryItemId)) as
                | { id: string; name: string; quantity: number; updated_at: string | null }
                | undefined;
              if (!inv) throw new McpAuthError(404, 'NOT_FOUND', 'Selected inventory item not found.');
              itemName = inv.name;
              invUpdatedAt = inv.updated_at;
            }
            return {
              summary: `Purchase ${quantity} × "${itemName}" (${(totalPaise / 100).toFixed(2)})`,
              preview: {
                actionSummary: `Purchase component "${itemName}"`,
                module: 'finance',
                operation: 'purchase',
                affectedRecords: [{ entityType: 'inventory_item', id: String(args.inventoryItemId || 'new'), label: itemName }],
                before: null,
                after: { itemName, quantity, unitRatePaise, totalPaise, accountId: args.accountId || null },
                affectedLinks: args.projectId ? [{ relation: 'project_expense', entityType: 'project', entityId: String(args.projectId), label: String(args.projectId) }] : [],
                sideEffects: ['Writes one authoritative expense row in Money Manager and updates inventory stock.'],
              },
              expectedVersions: {
                inventoryItemId: args.inventoryItemId ? String(args.inventoryItemId) : null,
                updatedAt: invUpdatedAt,
              },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'list_resources',
      title: 'List Resources',
      description: 'List active Resource library URLs and bookmarks.',
      module: 'resources',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args) => {
        const rows = rt.db
          .prepare('SELECT * FROM resources WHERE deleted_at IS NULL ORDER BY pinned DESC, created_at DESC')
          .all() as Array<Record<string, unknown>>;
        const items = rows
          .filter((r) => (!args.category ? true : String(r.category).toLowerCase() === String(args.category).toLowerCase()))
          .slice(0, clampLimit(args.limit, 50, 100))
          .map((r) => ({
            id: String(r.id),
            category: String(r.category),
            title: String(r.title),
            url: String(r.url),
            description: String(r.description || ''),
            tags: parseJsonSafe<string[]>(String(r.tags_json), []),
            pinned: Boolean(r.pinned),
          }));
        return { data: { resources: items, count: items.length }, auditSummary: `Listed ${items.length} resources` };
      },
    },
    {
      name: 'create_resource',
      title: 'Create Resource Link',
      description: 'Add a validated http/https URL resource to the Resources library.',
      module: 'resources',
      action: 'create',
      inputShape: {
        title: z.string().min(1).max(200),
        url: z.string().min(1).max(2000),
        category: z.string().max(80).optional(),
        description: z.string().max(1000).optional(),
        tags: z.array(z.string().max(40)).optional(),
        pinned: z.boolean().optional(),
      },
      handler: async (args) => {
        const url = String(args.url || '').trim();
        if (!isSafeHttpUrl(url)) {
          throw new McpAuthError(400, 'INVALID_URL', 'Only valid http:// and https:// URLs are allowed.');
        }
        const catRec = resolveActiveCategory(rt.db, 'resources', {
          categoryName: args.category ? String(args.category) : 'Websites',
        });
        const id = newId();
        const ts = nowIso();
        rt.db
          .prepare(
            `INSERT INTO resources (id, category, category_id, title, url, description, tags_json, pinned, show_in_important_links, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`
          )
          .run(
            id,
            catRec ? catRec.name : String(args.category || 'Websites'),
            catRec ? catRec.id : null,
            String(args.title).trim(),
            url,
            String(args.description || ''),
            JSON.stringify(args.tags || []),
            args.pinned ? 1 : 0,
            ts,
            ts
          );
        return {
          data: { id, title: String(args.title).trim(), url },
          affectedIds: [id],
          auditSummary: `Created resource "${String(args.title).trim()}"`,
        };
      },
    },
    {
      name: 'link_resource',
      title: 'Link Resource URL to Note or Project',
      description: 'Attach a validated http/https Resource link to a Project importantLinks or link an existing note/project via entity_links.',
      module: 'resources',
      action: 'link',
      inputShape: {
        resourceId: z.string().min(1),
        targetType: z.enum(['project', 'note', 'subject', 'unit', 'learning_item']),
        targetId: z.string().min(1),
      },
      handler: async (args) => {
        const resourceId = String(args.resourceId);
        const resRow = rt.db.prepare('SELECT id, title, url FROM resources WHERE id = ? AND deleted_at IS NULL').get(resourceId) as
          | { id: string; title: string; url: string }
          | undefined;
        if (!resRow) throw new McpAuthError(404, 'NOT_FOUND', 'Resource not found.');
        const targetId = String(args.targetId);
        if (isVaultEntityId(rt.db, targetId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes vault items cannot be linked.');
        }
        if (args.targetType === 'project') {
          const proj = rt.db.prepare('SELECT id, title, important_links_json FROM projects WHERE id = ? AND deleted_at IS NULL').get(targetId) as
            | { id: string; title: string; important_links_json: string }
            | undefined;
          if (!proj) throw new McpAuthError(404, 'NOT_FOUND', 'Project not found.');
          const links = parseJsonSafe<Array<{ id: string; label: string; url: string }>>(proj.important_links_json, []);
          const nextLinks = [...links.filter((l) => l.url !== resRow.url), { id: newId(), label: resRow.title, url: resRow.url }];
          rt.db.prepare('UPDATE projects SET important_links_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(nextLinks), nowIso(), targetId);
          return { data: { linked: true, projectId: targetId, resourceId }, affectedIds: [targetId, resourceId], auditSummary: `Linked resource "${resRow.title}" to project "${proj.title}"` };
        }
        if (!ALLOWED_LINKABLE_TYPES.has(args.targetType as Parameters<typeof ALLOWED_LINKABLE_TYPES.has>[0])) {
          throw new McpAuthError(400, 'VALIDATION', 'Unsupported targetType.');
        }
        const linked = createEntityLink(rt.db, {
          sourceType: 'note',
          sourceId: args.targetType === 'note' ? targetId : resourceId,
          targetType: args.targetType as Parameters<typeof createEntityLink>[1]['targetType'],
          targetId,
          relation: 'resource_reference',
          metadata: { resourceId, title: resRow.title, url: resRow.url },
        });
        if (!linked.ok) {
          const fail = linked as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return { data: { link: linked.link }, affectedIds: [resourceId, targetId], auditSummary: `Linked resource "${resRow.title}"` };
      },
    },
    {
      name: 'update_resource',
      title: 'Update Resource Link',
      description: 'Update title, validated http/https URL, category, description, or pinned status on a Resources item.',
      module: 'resources',
      action: 'update',
      inputShape: {
        id: z.string().min(1),
        title: z.string().min(1).max(200).optional(),
        url: z.string().min(1).max(2000).optional(),
        category: z.string().max(80).optional(),
        description: z.string().max(1000).optional(),
        pinned: z.boolean().optional(),
      },
      handler: async (args) => {
        const id = String(args.id);
        const existing = rt.db.prepare('SELECT * FROM resources WHERE id = ? AND deleted_at IS NULL').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) throw new McpAuthError(404, 'NOT_FOUND', 'Resource not found.');
        const nextUrl = args.url !== undefined ? normalizeSafeHttpUrl(String(args.url)) : String(existing.url);
        if (!nextUrl) throw new McpAuthError(400, 'INVALID_URL', 'Only valid http:// and https:// URLs are allowed.');
        const nextTitle = args.title !== undefined ? String(args.title).trim() : String(existing.title);
        if (!nextTitle) throw new McpAuthError(400, 'VALIDATION', 'Title cannot be empty.');
        const ts = nowIso();
        rt.db
          .prepare('UPDATE resources SET title = ?, url = ?, category = ?, description = ?, pinned = ?, updated_at = ? WHERE id = ?')
          .run(
            nextTitle,
            nextUrl,
            args.category !== undefined ? String(args.category).trim() : String(existing.category),
            args.description !== undefined ? String(args.description) : String(existing.description || ''),
            args.pinned !== undefined ? (args.pinned ? 1 : 0) : Number(existing.pinned || 0),
            ts,
            id
          );
        return { data: { id, title: nextTitle, url: nextUrl, updated: true }, affectedIds: [id], auditSummary: `Updated resource "${nextTitle}"` };
      },
    },
    {
      name: 'delete_resource',
      title: 'Delete Resource Link (Requires Approval)',
      description: 'Request local UI approval to move a Resource item to the Recycle Bin.',
      module: 'resources',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_resource',
          module: 'resources',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT id, title, url, category FROM resources WHERE id = ? AND deleted_at IS NULL').get(id) as
              | { id: string; title: string; url: string; category: string }
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Resource not found.');
            return {
              summary: `Move resource "${row.title}" to Recycle Bin`,
              preview: {
                actionSummary: `Delete resource "${row.title}"`,
                module: 'resources',
                operation: 'delete',
                affectedRecords: [{ entityType: 'resource', id, label: row.title }],
                before: row,
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Recoverable via Recycle Bin'],
              },
              expectedVersions: { resourceId: id },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'create_important_link',
      title: 'Add Dashboard Important Link',
      description: 'Create a validated http/https shortcut inside Home Dashboard Important Links with automatic offline provider detection.',
      module: 'resources',
      action: 'create',
      inputShape: {
        url: z.string().min(1).max(2000),
        title: z.string().max(180).optional(),
        resourceId: z.string().optional(),
        iconOverride: z.string().max(60).optional(),
      },
      handler: async (args) => {
        const cleanUrl = normalizeSafeHttpUrl(String(args.url || ''));
        if (!cleanUrl) {
          throw new McpAuthError(400, 'INVALID_URL', 'Only valid http:// and https:// URLs are allowed.');
        }
        const title = args.title && String(args.title).trim() ? String(args.title).trim() : suggestOfflineLinkTitle(cleanUrl) || cleanUrl;
        const maxOrder = (
          rt.db.prepare('SELECT COALESCE(MAX(sort_order), -10) as m FROM important_links').get() as { m: number }
        ).m;
        const id = newId();
        const ts = nowIso();
        const iconOverride = args.iconOverride ? String(args.iconOverride).trim() : null;
        const meta = classifyLinkProvider(cleanUrl, iconOverride);
        rt.db
          .prepare(
            `INSERT INTO important_links (id, title, url, resource_id, sort_order, icon_override, provider_hint, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, title, cleanUrl, args.resourceId ? String(args.resourceId) : null, maxOrder + 10, iconOverride, meta.id, ts);
        return {
          data: { id, title, url: cleanUrl, provider: meta.id, brandColor: meta.brandColor, shortLabel: meta.shortLabel },
          affectedIds: [id],
          auditSummary: `Added Important Link "${title}"`,
        };
      },
    },
    {
      name: 'delete_important_link',
      title: 'Delete Important Link (Requires Approval)',
      description: 'Request local UI approval to remove an Important Link shortcut without deleting any linked Resource.',
      module: 'resources',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      inputShape: {
        id: z.string().min(1),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_important_link',
          module: 'resources',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT id, title, url FROM important_links WHERE id = ?').get(id) as
              | { id: string; title: string; url: string }
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Important link not found.');
            return {
              summary: `Remove Important Link "${row.title}"`,
              preview: {
                actionSummary: `Delete Important Link "${row.title}"`,
                module: 'resources',
                operation: 'delete',
                affectedRecords: [{ entityType: 'important_link', id, label: row.title }],
                before: row,
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: ['Linked Resources remain untouched.'],
              },
              expectedVersions: { linkId: id },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
  ];
}
