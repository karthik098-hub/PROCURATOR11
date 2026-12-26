import { z } from 'zod';
import { computeAccountLedgerStats } from '../financeService';
import { todayLocalDate } from '../../shared/domainLogic';
import { isHardExcludedTarget } from '../../shared/mcpTypes';
import type { AnalyticsQueryFilters } from '../../shared/analyticsTypes';
import { loadAuthoritativeAnalyticsDashboard } from '../analyticsLoader';
import { newId, nowIso } from '../db';
import { BIN_TABLE_MAP, getRichBinItems, restoreBinItem } from '../deletionService';
import { executeHistoryUndo } from '../fileOpsService';
import {
  createTransaction,
  deleteTransaction,
  listAccounts,
  listTransactions,
  mapTransactionRow,
  updateTransaction,
} from '../financeService';
import {
  ALLOWED_LINKABLE_TYPES,
  getLinksForEntity,
  isValidLocalDate,
  isVaultEntityId,
} from '../integrationService';
import { McpAuthError, type AuthenticatedMcpClient } from '../mcpAuthService';
import { OperationConflictError } from '../operationCoordinator';
import { buildFileTools } from './fileTools';
import { buildKnowledgeTools } from './knowledgeTools';
import { buildPlanningTools } from './planningTools';
import {
  clampLimit,
  createLogChangeHelper,
  createProgressSnapshotHelper,
  handleApprovalGatedTool,
  parseJsonSafe,
  type McpToolDefinition,
  type McpToolRuntime,
} from './types';
import { buildWorkspaceTools } from './workspaceTools';
import { buildVioletAssistantTools } from './violetAssistantTools';
import { buildVioletNativeTools } from './violetNativeTools';

const BIN_TO_MCP_MODULE: Record<string, string> = {
  task: 'tasks',
  activity: 'planner',
  event: 'events',
  reminder: 'reminders',
  note: 'notes',
  note_folder: 'notes',
  subject: 'study_hub',
  study_session: 'sessions',
  revision_plan: 'revisions',
  project: 'projects',
  learning_item: 'learning',
  inventory_item: 'inventory',
  resource: 'resources',
  transaction: 'finance',
  account: 'finance',
  subscription: 'finance',
  file: 'study_hub',
  managed_folder: 'study_hub',
  habit: 'tasks',
  important_link: 'global',
  study_section: 'study_hub',
  study_group: 'study_hub',
  study_material_category: 'study_hub',
};

function canClientReadModule(client: AuthenticatedMcpClient, mod: string): boolean {
  if (isHardExcludedTarget(mod)) return false;
  if (mod === 'finance' && !client.financialOptIn) return false;
  const p = client.permissions[mod as keyof typeof client.permissions];
  return Boolean(p && p.read);
}

function registerFinanceAndGlobalExecutors(rt: McpToolRuntime): void {
  // create_transaction
  rt.approvals.registerExecutor('create_transaction', async ({ args }) => {
    const created = createTransaction(rt.db, rt.logChange, args);
    return {
      result: { transaction: created },
      affectedIds: [created.id],
      summary: `Created ${created.txType} (${created.currency} ${(created.amountPaise / 100).toFixed(2)})`,
    };
  });

  // update_transaction
  rt.approvals.registerExecutor(
    'update_transaction',
    async ({ args }) => {
      const updated = updateTransaction(rt.db, rt.logChange, String(args.id), args);
      return {
        result: { transaction: updated },
        affectedIds: [updated.id],
        summary: `Updated transaction "${updated.description || updated.category}"`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT updated_at, deleted_at FROM financial_transactions WHERE id = ?')
        .get(String(expected.transactionId)) as { updated_at: string | null; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Transaction no longer exists.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Transaction was edited after approval preview was created.');
      }
    }
  );

  // delete_transaction
  rt.approvals.registerExecutor(
    'delete_transaction',
    async ({ args }) => {
      const id = String(args.id);
      const res = deleteTransaction(rt.db, rt.logChange, id, { reverseStock: Boolean(args.reverseStock) });
      return {
        result: res,
        affectedIds: [id],
        summary: `Moved transaction ${id} to Recycle Bin`,
      };
    },
    (expected) => {
      const row = rt.db
        .prepare('SELECT updated_at, deleted_at FROM financial_transactions WHERE id = ?')
        .get(String(expected.transactionId)) as { updated_at: string | null; deleted_at: string | null } | undefined;
      if (!row || row.deleted_at) throw new McpAuthError(409, 'STALE_RECORD', 'Transaction already deleted.');
      if (String(row.updated_at || '') !== String(expected.updatedAt || '')) {
        throw new McpAuthError(409, 'STALE_RECORD', 'Transaction changed after approval preview was created.');
      }
    }
  );

  // restore_transaction
  rt.approvals.registerExecutor('restore_transaction', async ({ args }) => {
    const id = String(args.id);
    const result = restoreBinItem(rt.db, { entityType: 'transaction', id });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      throw new McpAuthError(fail.status, fail.error, fail.message);
    }
    return {
      result,
      affectedIds: [id],
      summary: `Restored transaction "${result.restoredTitle}" from Recycle Bin`,
    };
  });

  // restore_record
  rt.approvals.registerExecutor('restore_record', async ({ args }) => {
    const entityType = String(args.entityType);
    const id = String(args.id);
    if (isHardExcludedTarget(entityType) || isVaultEntityId(rt.db, id)) {
      throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes & Vault items cannot be restored via MCP.');
    }
    const result = restoreBinItem(rt.db, {
      entityType,
      id,
      restoreParent: Boolean(args.restoreParent),
      conflictPolicy: args.conflictPolicy as 'keep_both' | 'rename' | undefined,
      newName: args.newName ? String(args.newName) : undefined,
    });
    if (!result.ok) {
      const fail = result as { ok: false; status: number; error: string; message: string };
      throw new McpAuthError(fail.status, fail.error, fail.message);
    }
    return {
      result,
      affectedIds: [id],
      summary: `Restored ${entityType} "${result.restoredTitle}" from Recycle Bin`,
    };
  });
}

function buildAnalyticsFiltersFromArgs(rt: McpToolRuntime, args: Record<string, unknown>): AnalyticsQueryFilters {
  const prefs = rt.getPreferences();
  return {
    range: (args.range as AnalyticsQueryFilters['range']) || 'week',
    from: typeof args.from === 'string' ? args.from : undefined,
    to: typeof args.to === 'string' ? args.to : undefined,
    periodOffset: args.periodOffset !== undefined ? Number(args.periodOffset) : 0,
    granularity: (args.granularity as AnalyticsQueryFilters['granularity']) || 'auto',
    compareMode: (args.compareMode as AnalyticsQueryFilters['compareMode']) || 'elapsed',
    academicScope: (args.academicScope as AnalyticsQueryFilters['academicScope']) || 'all',
    subjectId: typeof args.subjectId === 'string' && args.subjectId ? args.subjectId : null,
    projectId: typeof args.projectId === 'string' && args.projectId ? args.projectId : null,
    category: typeof args.category === 'string' && args.category ? args.category : null,
    includeLive: Boolean(args.includeLive),
    firstDayOfWeek: (prefs.firstDayOfWeek as 'monday' | 'sunday') || 'monday',
  };
}

export function buildFinanceAnalyticsGlobalTools(rt: McpToolRuntime): McpToolDefinition[] {
  registerFinanceAndGlobalExecutors(rt);

  return [
    // =========================================================================
    // MONEY MANAGER (FINANCE — REQUIRES explicit financialOptIn + UI APPROVAL FOR WRITES)
    // =========================================================================
    {
      name: 'list_accounts',
      title: 'List Money Accounts',
      description: 'List Money Manager accounts and current balances (integer paise). Requires Finance opt-in.',
      module: 'finance',
      action: 'read',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: { includeArchived: z.boolean().optional() },
      handler: async (args) => {
        const accounts = listAccounts(rt.db, { includeArchived: args.includeArchived !== false });
        const totalBalancePaise = accounts
          .filter((a) => !a.archived)
          .reduce((s, a) => s + a.currentBalancePaise, 0);
        return {
          data: { accounts, availableBalancePaise: totalBalancePaise },
          auditSummary: `Listed ${accounts.length} Money Manager accounts`,
        };
      },
    },
    {
      name: 'list_transactions',
      title: 'List Financial Transactions',
      description: 'List Money Manager transactions filtered by month, date range, account, or type.',
      module: 'finance',
      action: 'read',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: {
        month: z.string().optional(),
        fromDate: z.string().optional(),
        toDate: z.string().optional(),
        accountId: z.string().optional(),
        txType: z.enum(['all', 'income', 'expense', 'transfer', 'loan_disburse', 'loan_repay']).optional(),
        category: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args) => {
        const txs = listTransactions(rt.db, {
          month: args.month ? String(args.month) : undefined,
          fromDate: args.fromDate ? String(args.fromDate) : undefined,
          toDate: args.toDate ? String(args.toDate) : undefined,
          accountId: args.accountId ? String(args.accountId) : undefined,
          txType: args.txType ? String(args.txType) : undefined,
          category: args.category ? String(args.category) : undefined,
          search: args.search ? String(args.search) : undefined,
        });
        const sliced = txs.slice(0, clampLimit(args.limit, 50, 100));
        return { data: { transactions: sliced, total: txs.length }, auditSummary: `Listed ${sliced.length} financial transactions` };
      },
    },
    {
      name: 'get_expense_summary',
      title: 'Get Money Manager Summary',
      description: 'Return Available Balance, Monthly Income, and Monthly Expenses (internal transfers and loans excluded from income/expense).',
      module: 'finance',
      action: 'read',
      readOnlyHint: true,
      requiresFinanceOptIn: true,
      inputShape: { month: z.string().optional() },
      handler: async (args) => {
        const month = args.month && /^\d{4}-\d{2}$/.test(String(args.month)) ? String(args.month) : todayLocalDate().slice(0, 7);
        const accounts = listAccounts(rt.db, { includeArchived: false });
        const availableBalancePaise = accounts.reduce((s, a) => s + a.currentBalancePaise, 0);
        const txs = listTransactions(rt.db, { month });
        let monthlyIncomePaise = 0;
        let monthlyExpensePaise = 0;
        const categoryBreakdown = new Map<string, number>();

        for (const tx of txs) {
          if (tx.txType === 'income') monthlyIncomePaise += tx.amountPaise;
          else if (tx.txType === 'expense') {
            monthlyExpensePaise += tx.amountPaise;
            categoryBreakdown.set(tx.category, (categoryBreakdown.get(tx.category) || 0) + tx.amountPaise);
          }
          // transfer, loan_disburse, loan_repay NEVER inflate monthly income or monthly expense!
        }

        const { txCounts } = computeAccountLedgerStats(rt.db);
        return {
          data: {
            month,
            availableBalancePaise,
            monthlyIncomePaise,
            monthlyExpensePaise,
            netMonthlyPaise: monthlyIncomePaise - monthlyExpensePaise,
            accountCount: accounts.length,
            totalTrackedTransactions: Array.from(txCounts.values()).reduce((a, b) => a + b, 0),
            expenseByCategory: Array.from(categoryBreakdown.entries()).map(([category, amountPaise]) => ({ category, amountPaise })),
          },
          auditSummary: `Computed Money Manager summary for ${month}`,
        };
      },
    },
    {
      name: 'create_transaction',
      title: 'Create Financial Transaction (Requires Approval)',
      description: 'Request local UI approval to record an income, expense, or internal account transfer in exact integer paise.',
      module: 'finance',
      action: 'create',
      requiresApproval: true,
      requiresFinanceOptIn: true,
      inputShape: {
        txType: z.enum(['income', 'expense', 'transfer']),
        amountPaise: z.number().int().positive(),
        date: z.string().optional(),
        accountId: z.string().nullable().optional(),
        toAccountId: z.string().nullable().optional(),
        category: z.string().max(80).optional(),
        paymentMethod: z.string().max(80).optional(),
        description: z.string().max(500).optional(),
        projectId: z.string().nullable().optional(),
        convertedAmountPaise: z.number().int().positive().nullable().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'create_transaction',
          module: 'finance',
          operation: 'create',
          args,
          buildPreview: () => ({
            summary: `Record ${String(args.txType)} of ${(Number(args.amountPaise) / 100).toFixed(2)} (${String(args.category || 'General')})`,
            preview: {
              actionSummary: `Create ${String(args.txType)} transaction`,
              module: 'finance',
              operation: 'create',
              affectedRecords: [{ entityType: 'transaction', id: 'new', label: String(args.description || args.category || args.txType) }],
              before: null,
              after: {
                txType: args.txType,
                amountPaise: args.amountPaise,
                date: args.date || todayLocalDate(),
                accountId: args.accountId || null,
                toAccountId: args.toAccountId || null,
                category: args.category || 'General',
                description: args.description || '',
              },
              affectedLinks: args.projectId ? [{ relation: 'project_expense', entityType: 'project', entityId: String(args.projectId), label: String(args.projectId) }] : [],
              sideEffects: ['Updates Money Manager account ledger balance immediately after approval.'],
            },
            expectedVersions: {},
          }),
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'update_transaction',
      title: 'Update Financial Transaction (Requires Approval)',
      description: 'Request local UI approval to edit an existing transaction.',
      module: 'finance',
      action: 'update',
      requiresApproval: true,
      requiresFinanceOptIn: true,
      inputShape: {
        id: z.string().min(1),
        amountPaise: z.number().int().positive().optional(),
        date: z.string().optional(),
        accountId: z.string().nullable().optional(),
        category: z.string().max(80).optional(),
        description: z.string().max(500).optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'update_transaction',
          module: 'finance',
          operation: 'update',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Transaction not found.');
            const before = mapTransactionRow(row);
            return {
              summary: `Update ${before.txType} (${before.currency} ${(before.amountPaise / 100).toFixed(2)})`,
              preview: {
                actionSummary: `Edit financial transaction`,
                module: 'finance',
                operation: 'update',
                affectedRecords: [{ entityType: 'transaction', id, label: before.description || before.category }],
                before,
                after: { ...before, ...args },
                affectedLinks: [],
                sideEffects: ['Recalculates affected Money Manager account balance.'],
              },
              expectedVersions: { transactionId: id, updatedAt: before.updatedAt || null },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'delete_transaction',
      title: 'Delete Financial Transaction (Requires Approval)',
      description: 'Request local UI approval to soft-delete a transaction into Recycle Bin.',
      module: 'finance',
      action: 'delete',
      destructiveHint: true,
      requiresApproval: true,
      requiresFinanceOptIn: true,
      inputShape: {
        id: z.string().min(1),
        reverseStock: z.boolean().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const id = String(args.id);
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'delete_transaction',
          module: 'finance',
          operation: 'delete',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Transaction not found.');
            const before = mapTransactionRow(row);
            return {
              summary: `Delete transaction "${before.description || before.category}" (${before.currency} ${(before.amountPaise / 100).toFixed(2)})`,
              preview: {
                actionSummary: `Delete transaction "${before.description || before.category}"`,
                module: 'finance',
                operation: 'delete',
                affectedRecords: [{ entityType: 'transaction', id, label: before.description || before.category }],
                before,
                after: { deleted: true },
                affectedLinks: [],
                sideEffects: [
                  'Reverses balance impact on linked account while remaining recoverable in Recycle Bin.',
                  ...(args.reverseStock ? ['Will also decrement linked inventory item quantity.'] : []),
                ],
              },
              expectedVersions: { transactionId: id, updatedAt: before.updatedAt || null },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'restore_transaction',
      title: 'Restore Deleted Transaction (Requires Approval)',
      description: 'Request local UI approval to restore a soft-deleted transaction from Recycle Bin.',
      module: 'finance',
      action: 'restore',
      requiresApproval: true,
      requiresFinanceOptIn: true,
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
          toolName: 'restore_transaction',
          module: 'finance',
          operation: 'restore',
          args,
          buildPreview: () => {
            const row = rt.db.prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NOT NULL').get(id) as
              | Record<string, unknown>
              | undefined;
            if (!row) throw new McpAuthError(404, 'NOT_FOUND', 'Deleted transaction not found in Recycle Bin.');
            const tx = mapTransactionRow(row);
            return {
              summary: `Restore transaction "${tx.description || tx.category}" (${tx.currency} ${(tx.amountPaise / 100).toFixed(2)})`,
              preview: {
                actionSummary: `Restore deleted transaction`,
                module: 'finance',
                operation: 'restore',
                affectedRecords: [{ entityType: 'transaction', id, label: tx.description || tx.category }],
                before: { deletedAt: tx.deletedAt },
                after: { deletedAt: null, amountPaise: tx.amountPaise, date: tx.date },
                affectedLinks: [],
                sideEffects: ['Restores transaction balance effect into its account.'],
              },
              expectedVersions: { transactionId: id },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },

    // =========================================================================
    // ANALYTICS (AUTHORITATIVE SERVER AGGREGATION — READ ONLY)
    // =========================================================================
    {
      name: 'get_progress_summary',
      title: 'Get Graphical Progress Summary',
      description: 'Return authoritative KPI summary metrics from Procurator Analytics (zero Safe Notes data).',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        academicScope: z.enum(['all', 'semester', 'gate', 'others']).optional(),
        includeLive: z.boolean().optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return {
          data: { window: dash.window, overview: dash.overview, targets: dash.targets },
          auditSummary: 'Read progress KPI summary',
        };
      },
    },
    {
      name: 'get_study_time_series',
      title: 'Get Study & Work Time Series',
      description: 'Return time-bucketed study/work time series from Procurator Analytics.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        granularity: z.enum(['auto', 'hourly', 'daily', 'weekly', 'monthly']).optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return {
          data: { window: dash.window, timeSeries: dash.timeSeries, allocation: dash.allocation },
          auditSummary: 'Read study time series',
        };
      },
    },
    {
      name: 'get_subject_progress',
      title: 'Get Subject Syllabus Progress Analytics',
      description: 'Return subject-by-subject assessed syllabus completion and study time breakdown (kept strictly distinct).',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        academicScope: z.string().optional(),
        subjectId: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const subjects = dash.academics.subjects.filter(
          (s) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(s.id)
        );
        return {
          data: {
            subjects,
            overallProgressPct: dash.academics.overallProgressPct,
            assessedUnitCount: dash.academics.assessedUnitCount,
            totalUnitCount: dash.academics.totalUnitCount,
          },
          auditSummary: `Read analytics for ${subjects.length} subjects`,
        };
      },
    },
    {
      name: 'get_habit_summary',
      title: 'Get Habit Consistency Summary',
      description: 'Return authoritative habit completion rates and streak analytics.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: { range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional() },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return { data: { window: dash.window, habits: dash.habitsTasks.habits }, auditSummary: 'Read habit analytics summary' };
      },
    },
    {
      name: 'get_task_completion',
      title: 'Get Task Completion Analytics',
      description: 'Return task completion rate, priority breakdown, and overdue counts.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: { range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional() },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return {
          data: { window: dash.window, tasks: dash.habitsTasks.tasks, plannedVsActual: dash.plannedVsActual },
          auditSummary: 'Read task completion analytics',
        };
      },
    },
    {
      name: 'get_revision_workload',
      title: 'Get Revision Workload Analytics',
      description: 'Return due, completed, and recall statistics for Revision & Review.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: { range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional() },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return { data: { window: dash.window, revisions: dash.revisionReview }, auditSummary: 'Read revision workload analytics' };
      },
    },
    {
      name: 'get_project_summary',
      title: 'Get Projects Analytics Summary',
      description: 'Return milestone progress and tracked effort across active Projects.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: { range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(), projectId: z.string().optional() },
      handler: async (args, ctx) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        const allowedProjects = ctx.client.scopes.allowedProjectIds;
        const allowId = (pid: string) => !allowedProjects || allowedProjects.length === 0 || allowedProjects.includes(pid);
        const milestones = dash.projects.milestonesByProject.filter((p) => allowId(p.projectId));
        const workTime = dash.projects.workTimeByProject.filter((p) => allowId(p.projectId));
        const expenses = dash.projects.expensesByProject.filter((p) => allowId(p.projectId));
        return {
          data: {
            statusCounts: dash.projects.statusCounts,
            milestonesByProject: milestones,
            workTimeByProject: workTime,
            expensesByProject: expenses,
          },
          auditSummary: `Read summary for ${milestones.length} projects`,
        };
      },
    },
    {
      name: 'get_activity_summary_by_category',
      title: 'Get Activity Summary by Dynamic Category',
      description: 'Return duration, share percentage, session count, average duration, and subcategory breakdown across dynamic activity categories.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        academicScope: z.string().optional(),
        includeLive: z.boolean().optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return {
          data: {
            window: dash.window,
            overview: dash.overview,
            dynamicCategories: dash.dynamicCategories,
            dynamicSlices: dash.allocation.dynamicSlices || [],
          },
          auditSummary: `Read activity summary across ${dash.dynamicCategories.categories.length} categories`,
        };
      },
    },
    {
      name: 'get_activity_history_summary',
      title: 'Get Activity Log History Summary',
      description: 'Return filtered Activity Log session history, totals, and recent logs without double counting.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        category: z.string().optional(),
        subjectId: z.string().optional(),
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        const lim = clampLimit(args.limit, 25, 100);
        const sessions = dash.filteredSessions.slice(0, lim);
        const totalSec = dash.filteredSessions.reduce((s, r) => s + r.durationSec, 0);
        return {
          data: {
            window: dash.window,
            totalSessions: dash.filteredSessions.length,
            totalDurationSec: totalSec,
            avgDurationSec: dash.filteredSessions.length > 0 ? Math.round(totalSec / dash.filteredSessions.length) : 0,
            sessions,
          },
          auditSummary: `Read activity history summary (${dash.filteredSessions.length} sessions)`,
        };
      },
    },
    {
      name: 'get_daily_weekly_activity_summary',
      title: 'Get Daily or Weekly Activity Summary',
      description: 'Return daily or weekly time-bucketed activity totals broken down by dynamic category.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        granularity: z.enum(['daily', 'weekly']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        category: z.string().optional(),
      },
      handler: async (args) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        return {
          data: {
            window: dash.window,
            granularity: dash.resolvedGranularity,
            buckets: dash.timeSeries,
            dynamicCategories: dash.dynamicCategories,
          },
          auditSummary: `Read ${dash.resolvedGranularity} activity summary`,
        };
      },
    },
    {
      name: 'get_linked_activity_time',
      title: 'Get Linked Subject, Project, and Revision Time',
      description: 'Return logged time grouped by subject, project, and revision workload while keeping completion percentages separate.',
      module: 'analytics',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        range: z.enum(['today', 'week', 'month', 'year', 'all', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        subjectId: z.string().optional(),
        projectId: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const prefs = rt.getPreferences();
        const dash = loadAuthoritativeAnalyticsDashboard(rt.db, buildAnalyticsFiltersFromArgs(rt, args), prefs.currency || 'INR');
        const allowedSubjs = ctx.client.scopes.allowedSubjectIds;
        const allowedProjs = ctx.client.scopes.allowedProjectIds;
        return {
          data: {
            window: dash.window,
            subjects: dash.academics.subjects
              .filter((s) => !allowedSubjs || allowedSubjs.length === 0 || allowedSubjs.includes(s.id))
              .map((s) => ({ id: s.id, name: s.name, totalSec: s.totalSec, studySec: s.studySec, practiceSec: s.practiceSec, revisionSec: s.revisionSec })),
            projects: dash.projects.workTimeByProject.filter(
              (p) => !allowedProjs || allowedProjs.length === 0 || allowedProjs.includes(p.projectId)
            ),
            revisionTimeTrend: dash.revisionReview.revisionTimeTrend,
          },
          auditSummary: 'Read linked activity time across subjects, projects, and revisions',
        };
      },
    },

    // =========================================================================
    // GLOBAL SEARCH, LINKS, TRASH & APPROVAL STATUS POLLING
    // =========================================================================
    {
      name: 'search_workspace',
      title: 'Search Workspace (Permission-Filtered)',
      description: 'Search across permitted active workspace modules (permanently excludes Safe Notes, Vault, and deleted records).',
      module: 'global',
      action: 'search',
      readOnlyHint: true,
      inputShape: {
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const q = String(args.query || '').trim().toLowerCase();
        if (/(safe_?note|safe_?folder|safe_?shared|vault|security_config|security_cred|pin_?hash|recovery_?key)/i.test(q)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes & Vault items cannot be searched via MCP.');
        }
        const like = `%${q}%`;
        const results: Array<{ module: string; entityType: string; id: string; title: string; subtitle: string }> = [];
        const c = ctx.client;

        if (canClientReadModule(c, 'tasks')) {
          const rows = rt.db.prepare('SELECT id, title, due_date FROM tasks WHERE deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ?) LIMIT 15').all(like, like) as Array<Record<string, unknown>>;
          for (const r of rows) results.push({ module: 'tasks', entityType: 'task', id: String(r.id), title: String(r.title), subtitle: r.due_date ? `Due ${String(r.due_date)}` : 'Task' });
        }
        if (canClientReadModule(c, 'planner')) {
          const rows = rt.db.prepare('SELECT id, title, date, state FROM planner_activities WHERE deleted_at IS NULL AND LOWER(title) LIKE ? LIMIT 15').all(like) as Array<Record<string, unknown>>;
          for (const r of rows) results.push({ module: 'planner', entityType: 'activity', id: String(r.id), title: String(r.title), subtitle: `${String(r.state)} · ${r.date ? String(r.date) : 'Unscheduled'}` });
        }
        if (canClientReadModule(c, 'notes')) {
          const allowedFolders = c.scopes.allowedFolderIds;
          const rows = rt.db
            .prepare('SELECT n.id, n.title, n.folder_id, c.plain_text FROM notes n JOIN shared_note_contents c ON n.shared_content_id = c.id WHERE n.deleted_at IS NULL AND (LOWER(n.title) LIKE ? OR LOWER(c.plain_text) LIKE ?) LIMIT 25')
            .all(like, like) as Array<Record<string, unknown>>;
          for (const r of rows) {
            if (allowedFolders && allowedFolders.length > 0 && (!r.folder_id || !allowedFolders.includes(String(r.folder_id)))) continue;
            results.push({ module: 'notes', entityType: 'note', id: String(r.id), title: String(r.title), subtitle: String(r.plain_text || '').slice(0, 80) });
          }
        }
        if (canClientReadModule(c, 'projects')) {
          const allowedProjects = c.scopes.allowedProjectIds;
          const rows = rt.db.prepare('SELECT id, title, status FROM projects WHERE deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(objective) LIKE ?) LIMIT 20').all(like, like) as Array<Record<string, unknown>>;
          for (const r of rows) {
            if (allowedProjects && allowedProjects.length > 0 && !allowedProjects.includes(String(r.id))) continue;
            results.push({ module: 'projects', entityType: 'project', id: String(r.id), title: String(r.title), subtitle: String(r.status) });
          }
        }
        if (canClientReadModule(c, 'study_hub')) {
          const allowedSubjs = c.scopes.allowedSubjectIds;
          const rows = rt.db
            .prepare(
              `SELECT a.id, a.name, a.scope, s.name as section_name
               FROM academic_subjects a
               LEFT JOIN study_sections s ON s.id = a.section_id
               WHERE a.deleted_at IS NULL AND LOWER(a.name) LIKE ? LIMIT 20`
            )
            .all(like) as Array<Record<string, unknown>>;
          for (const r of rows) {
            if (allowedSubjs && allowedSubjs.length > 0 && !allowedSubjs.includes(String(r.id))) continue;
            results.push({
              module: 'study_hub',
              entityType: 'subject',
              id: String(r.id),
              title: String(r.name),
              subtitle: r.section_name ? String(r.section_name) : String(r.scope),
            });
          }
        }
        if (canClientReadModule(c, 'resources')) {
          const rows = rt.db.prepare('SELECT id, title, url FROM resources WHERE deleted_at IS NULL AND (LOWER(title) LIKE ? OR LOWER(url) LIKE ?) LIMIT 15').all(like, like) as Array<Record<string, unknown>>;
          for (const r of rows) results.push({ module: 'resources', entityType: 'resource', id: String(r.id), title: String(r.title), subtitle: String(r.url) });
        }
        if (canClientReadModule(c, 'inventory')) {
          const rows = rt.db.prepare('SELECT id, name, quantity, unit FROM inventory_items WHERE deleted_at IS NULL AND LOWER(name) LIKE ? LIMIT 15').all(like) as Array<Record<string, unknown>>;
          for (const r of rows) results.push({ module: 'inventory', entityType: 'inventory_item', id: String(r.id), title: String(r.name), subtitle: `${String(r.quantity)} ${String(r.unit)}` });
        }
        if (canClientReadModule(c, 'events')) {
          const rows = rt.db.prepare('SELECT id, name, date FROM calendar_events WHERE deleted_at IS NULL AND LOWER(name) LIKE ? LIMIT 15').all(like) as Array<Record<string, unknown>>;
          for (const r of rows) results.push({ module: 'events', entityType: 'event', id: String(r.id), title: String(r.name), subtitle: String(r.date) });
        }

        const sliced = results.slice(0, clampLimit(args.limit, 40, 100));
        return { data: { results: sliced, count: sliced.length }, auditSummary: `Workspace search (${sliced.length} hits)` };
      },
    },
    {
      name: 'get_workspace_summary',
      title: 'Get Workspace Overview Summary',
      description: 'Return counts & active snapshots across modules this MCP client has read permission for (Safe Notes excluded).',
      module: 'global',
      action: 'read',
      readOnlyHint: true,
      inputShape: {},
      handler: async (_args, ctx) => {
        const c = ctx.client;
        const summary: Record<string, unknown> = { today: todayLocalDate() };
        if (canClientReadModule(c, 'tasks')) {
          summary.openTasksCount = (rt.db.prepare('SELECT COUNT(*) as c FROM tasks WHERE deleted_at IS NULL AND completed = 0').get() as { c: number }).c;
        }
        if (canClientReadModule(c, 'planner')) {
          summary.todayActivitiesCount = (rt.db.prepare('SELECT COUNT(*) as c FROM planner_activities WHERE deleted_at IS NULL AND date = ?').get(todayLocalDate()) as { c: number }).c;
        }
        if (canClientReadModule(c, 'events')) {
          summary.todayEventsCount = (rt.db.prepare('SELECT COUNT(*) as c FROM calendar_events WHERE deleted_at IS NULL AND date = ?').get(todayLocalDate()) as { c: number }).c;
        }
        if (canClientReadModule(c, 'projects')) {
          summary.activeProjectsCount = (rt.db.prepare("SELECT COUNT(*) as c FROM projects WHERE deleted_at IS NULL AND status = 'In Progress'").get() as { c: number }).c;
        }
        if (canClientReadModule(c, 'notes')) {
          summary.generalNotesCount = (rt.db.prepare('SELECT COUNT(*) as c FROM notes WHERE deleted_at IS NULL').get() as { c: number }).c;
        }
        if (canClientReadModule(c, 'sessions')) {
          const active = rt.db.prepare('SELECT id, title, status FROM active_sessions LIMIT 1').get();
          summary.activeSession = active || null;
        }
        if (canClientReadModule(c, 'finance')) {
          const accounts = listAccounts(rt.db, { includeArchived: false });
          summary.availableBalancePaise = accounts.reduce((s, a) => s + a.currentBalancePaise, 0);
        }
        return { data: summary, auditSummary: 'Read workspace summary' };
      },
    },
    {
      name: 'get_record_relationships',
      title: 'Get Cross-Module Relationships',
      description: 'List typed cross-module links for a workspace entity (excludes Safe Notes and modules the client lacks read permission for).',
      module: 'global',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        entityType: z.string().min(1),
        entityId: z.string().min(1),
      },
      handler: async (args, ctx) => {
        const entityType = String(args.entityType) as Parameters<typeof ALLOWED_LINKABLE_TYPES.has>[0];
        const entityId = String(args.entityId);
        if (!ALLOWED_LINKABLE_TYPES.has(entityType)) throw new McpAuthError(400, 'VALIDATION', 'Unsupported entityType.');
        if (isVaultEntityId(rt.db, entityId) || isHardExcludedTarget(entityType)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes vault items are isolated from entity links.');
        }
        const links = getLinksForEntity(rt.db, entityType, entityId).filter((l) => {
          const peerMod = BIN_TO_MCP_MODULE[l.peerType] || 'global';
          return peerMod === 'global' || canClientReadModule(ctx.client, peerMod);
        });
        return { data: { entityType, entityId, links }, auditSummary: `Read ${links.length} links for ${entityType}:${entityId}` };
      },
    },
    {
      name: 'list_trash',
      title: 'List Recycle Bin Items',
      description: 'List soft-deleted items in the Recycle Bin filtered by the client permissions (Safe Notes excluded).',
      module: 'global',
      action: 'read',
      readOnlyHint: true,
      inputShape: {
        entityType: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      handler: async (args, ctx) => {
        const all = getRichBinItems(rt.db)
          .filter((item) => !isHardExcludedTarget(item.entityType) && !isVaultEntityId(rt.db, item.id))
          .filter((item) => {
            if (args.entityType && item.entityType !== String(args.entityType)) return false;
            const mod = BIN_TO_MCP_MODULE[item.entityType] || 'global';
            return mod === 'global' || canClientReadModule(ctx.client, mod);
          });
        const sliced = all.slice(0, clampLimit(args.limit, 50, 100));
        return { data: { items: sliced, total: all.length }, auditSummary: `Listed ${sliced.length} Recycle Bin items` };
      },
    },
    {
      name: 'restore_record',
      title: 'Restore Record from Recycle Bin (Requires Approval)',
      description: 'Request local UI approval to restore a soft-deleted record from the Recycle Bin.',
      module: 'global',
      action: 'restore',
      requiresApproval: true,
      inputShape: {
        entityType: z.string().min(1),
        id: z.string().min(1),
        restoreParent: z.boolean().optional(),
        conflictPolicy: z.enum(['keep_both', 'rename']).optional(),
        newName: z.string().optional(),
        approvalId: z.string().optional(),
        approvalNonce: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const entityType = String(args.entityType);
        const id = String(args.id);
        if (isHardExcludedTarget(entityType) || isVaultEntityId(rt.db, id)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes vault items cannot be accessed or restored via MCP.');
        }
        const targetMod = BIN_TO_MCP_MODULE[entityType] || 'global';
        if (targetMod === 'finance' && !ctx.client.financialOptIn) {
          throw new McpAuthError(403, 'FINANCE_OPT_IN_REQUIRED', 'Finance opt-in is required to restore Finance records.');
        }
        return handleApprovalGatedTool({
          rt,
          ctx,
          toolName: 'restore_record',
          module: 'global',
          operation: 'restore',
          args,
          buildPreview: () => {
            const match = getRichBinItems(rt.db).find((i) => i.entityType === entityType && i.id === id);
            if (!match) throw new McpAuthError(404, 'NOT_FOUND', 'Deleted record not found in Recycle Bin.');
            return {
              summary: `Restore ${entityType} "${match.title}" from Recycle Bin`,
              preview: {
                actionSummary: `Restore "${match.title}"`,
                module: 'global',
                operation: 'restore',
                affectedRecords: [{ entityType, id, label: match.title }],
                before: { deletedAt: match.deletedAt, originalLocation: match.originalLocation },
                after: { deletedAt: null, restoreParent: Boolean(args.restoreParent) },
                affectedLinks: [],
                sideEffects: ['Re-activates the record in its workspace module.'],
              },
              expectedVersions: { entityType, id, deletedAt: match.deletedAt },
            };
          },
          execute: async () => {
            throw new McpAuthError(500, 'UNEXPECTED', 'Handled via registered executor');
          },
        });
      },
    },
    {
      name: 'check_approval_status',
      title: 'Check Pending Approval Status',
      description: 'Check whether a pending MCP approval request created by this client was approved, executed, rejected, or expired.',
      module: 'global',
      action: 'read',
      readOnlyHint: true,
      anyAuthenticatedClient: true,
      inputShape: { approvalId: z.string().min(1) },
      handler: async (args, ctx) => {
        const approval = rt.approvals.getApprovalStatusForClient(String(args.approvalId), ctx.client.id);
        return {
          data: {
            approvalId: approval.id,
            status: approval.status,
            toolName: approval.toolName,
            summary: approval.summary,
            expiresAt: approval.expiresAt,
            resolvedAt: approval.resolvedAt,
            result: approval.result,
            errorMessage: approval.errorMessage,
          },
          auditSummary: `Checked approval status ${approval.id} (${approval.status})`,
        };
      },
    },
    {
      name: 'cancel_approval',
      title: 'Cancel Pending Approval Request',
      description: 'Cancel a pending approval request created by this MCP client.',
      module: 'global',
      action: 'update',
      anyAuthenticatedClient: true,
      inputShape: { approvalId: z.string().min(1) },
      handler: async (args, ctx) => {
        const cancelled = rt.approvals.cancelApproval(String(args.approvalId), ctx.client.id);
        return {
          data: { approvalId: cancelled.id, status: cancelled.status },
          auditSummary: `Cancelled approval ${cancelled.id}`,
        };
      },
    },
    {
      name: 'undo_mcp_change',
      title: 'Undo Reversible Workspace Change',
      description:
        'Safely revert a reversible change_history record by historyId or operationId. Refuses to overwrite subsequent manual edits made by the user.',
      module: 'global',
      action: 'restore',
      inputShape: {
        historyId: z.string().optional(),
        operationId: z.string().optional(),
      },
      handler: async (args, ctx) => {
        const targetHistoryId = args.historyId ? String(args.historyId) : null;
        const targetOpId = args.operationId ? String(args.operationId) : null;
        const row = targetHistoryId
          ? (rt.db.prepare('SELECT * FROM change_history WHERE id = ?').get(targetHistoryId) as
              | Record<string, unknown>
              | undefined)
          : targetOpId
            ? (rt.db
                .prepare('SELECT * FROM change_history WHERE operation_id = ? ORDER BY created_at DESC LIMIT 1')
                .get(targetOpId) as Record<string, unknown> | undefined)
            : (rt.db
                .prepare('SELECT * FROM change_history WHERE reversible = 1 AND undone = 0 ORDER BY created_at DESC LIMIT 1')
                .get() as Record<string, unknown> | undefined);

        if (!row) {
          throw new McpAuthError(404, 'NOT_FOUND', 'No reversible un-undone change history record found.');
        }

        const entityType = String(row.entity_type || '');
        const entityId = String(row.entity_id || '');
        if (isHardExcludedTarget(entityType) || isVaultEntityId(rt.db, entityId)) {
          throw new McpAuthError(403, 'VAULT_ISOLATION', 'Safe Notes Vault history entries cannot be accessed or undone via MCP.');
        }

        const targetMod = BIN_TO_MCP_MODULE[entityType] || 'global';
        if (targetMod === 'finance' && !ctx.client.financialOptIn) {
          throw new McpAuthError(403, 'FINANCE_OPT_IN_REQUIRED', 'Finance opt-in is required to undo Finance changes.');
        }

        // Refuse to undo if the user manually modified this exact record AFTER the target operation!
        if (entityId && row.created_at) {
          const newerHumanChange = rt.db
            .prepare(
              `SELECT id, summary FROM change_history
               WHERE entity_type = ? AND entity_id = ? AND created_at > ? AND COALESCE(origin, 'human_gui') = 'human_gui'
               LIMIT 1`
            )
            .get(entityType, entityId, String(row.created_at)) as { id: string; summary: string } | undefined;
          if (newerHumanChange) {
            throw new OperationConflictError(
              'The record was modified by the user after this operation and cannot be automatically undone.',
              { status: 409, code: 'RECORD_CONFLICT', retryable: false, currentRevision: 0, lastOrigin: 'human_gui' }
            );
          }

          const entityTableMap: Record<string, string> = { task: 'tasks', project: 'projects', note: 'notes' };
          const tableName = entityTableMap[entityType];
          if (tableName && row.operation_id) {
            const liveRow = rt.db
              .prepare(`SELECT last_origin, last_operation_id, revision FROM ${tableName} WHERE id = ?`)
              .get(entityId) as { last_origin?: string | null; last_operation_id?: string | null; revision?: number } | undefined;
            if (
              liveRow &&
              liveRow.last_origin === 'human_gui' &&
              liveRow.last_operation_id !== String(row.operation_id)
            ) {
              throw new OperationConflictError(
                'The record was modified by the user after this operation and cannot be automatically undone.',
                {
                  status: 409,
                  code: 'RECORD_CONFLICT',
                  retryable: false,
                  currentRevision: Number(liveRow.revision ?? 1),
                  lastOrigin: 'human_gui',
                }
              );
            }
          }
        }

        const res = executeHistoryUndo(rt.db, String(row.id), BIN_TABLE_MAP);
        if (!res.ok) {
          const fail = res as { ok: false; status: number; error: string; message: string };
          throw new McpAuthError(fail.status, fail.error, fail.message);
        }
        return {
          data: { undone: true, historyId: String(row.id), operationId: row.operation_id || null, message: res.message, summary: String(row.summary || '') },
          affectedIds: entityId ? [entityId] : [],
          auditSummary: `Undid change "${String(row.summary || row.id)}": ${res.message}`,
        };
      },
    },
  ];
}

export function createMcpRuntime(params: {
  store: McpToolRuntime['store'];
  auth: McpToolRuntime['auth'];
  approvals: McpToolRuntime['approvals'];
}): McpToolRuntime {
  const db = params.store.db;
  return {
    store: params.store,
    db,
    auth: params.auth,
    approvals: params.approvals,
    logChange: createLogChangeHelper(db),
    recordProgressSnapshot: createProgressSnapshotHelper(db),
    getPreferences: () => {
      const row = db.prepare('SELECT value_json FROM preferences WHERE key = ?').get('app_preferences') as
        | { value_json: string }
        | undefined;
      return parseJsonSafe(row?.value_json, {
        currency: 'INR',
        firstDayOfWeek: 'monday',
        revisionDefaultOffsets: [15, 30, 37, 44, 51, 58],
        revisionEligibleDays: [5, 6, 0],
      });
    },
  };
}

export function createAllMcpTools(rt: McpToolRuntime): McpToolDefinition[] {
  const combined: McpToolDefinition[] = [
    ...buildPlanningTools(rt),
    ...buildKnowledgeTools(rt),
    ...buildFileTools(rt),
    ...buildWorkspaceTools(rt),
    ...buildFinanceAnalyticsGlobalTools(rt),
    ...buildVioletNativeTools(rt),
  ];
  const violetTools = buildVioletAssistantTools(rt, () => combined);
  combined.push(...violetTools);
  return combined;
}
