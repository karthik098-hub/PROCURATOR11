import type { DatabaseSync } from 'node:sqlite';
import { multiplyQuantityRatePaise, todayLocalDate } from '../shared/domainLogic';
import type {
  AccountImpact,
  FinancialTransaction,
  MoneyAccount,
  TransactionImpact,
} from '../shared/types';
import { resolveActiveCategory, resolveActiveSubcategory, ServiceError } from './categoryService';
import { newId, nowIso } from './db';
import type { BatchLogFn } from './deletionService';
import { isValidLocalDate } from './integrationService';

const CURRENCY_RE = /^[A-Z]{3}$/;

export function normalizeCurrency(raw: unknown, fallback = 'INR'): string {
  const code = String(raw || fallback).trim().toUpperCase();
  if (!CURRENCY_RE.test(code)) {
    throw new ServiceError(400, 'INVALID_CURRENCY', 'Currency must be a valid 3-letter code (e.g. INR, USD, EUR).');
  }
  return code;
}

export function normalizeMultilineDescription(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n') : '';
  if (s.length > 20000) {
    throw new ServiceError(400, 'VALIDATION', 'Description cannot exceed 20,000 characters.');
  }
  return s;
}

function parseTagsJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
    } catch {
      return raw.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20);
    }
  }
  return [];
}

export function mapTransactionRow(r: Record<string, unknown>): FinancialTransaction {
  return {
    id: String(r.id),
    txType: String(r.tx_type) as FinancialTransaction['txType'],
    date: String(r.date),
    amountPaise: Number(r.amount_paise),
    accountId: r.account_id ? String(r.account_id) : null,
    toAccountId: r.to_account_id ? String(r.to_account_id) : null,
    category: String(r.category || 'General'),
    categoryId: r.category_id ? String(r.category_id) : null,
    subcategory: String(r.subcategory || ''),
    subcategoryId: r.subcategory_id ? String(r.subcategory_id) : null,
    expenseNature: String(r.expense_nature || ''),
    tags: parseTagsJson(r.tags_json),
    paymentMethod: String(r.payment_method || ''),
    paymentMethodId: r.payment_method_id ? String(r.payment_method_id) : null,
    currency: String(r.currency || 'INR'),
    convertedAmountPaise:
      r.converted_amount_paise !== null && r.converted_amount_paise !== undefined
        ? Number(r.converted_amount_paise)
        : null,
    exchangeRate: r.exchange_rate ? String(r.exchange_rate) : null,
    title: String(r.title || ''),
    description: String(r.description || ''),
    projectId: r.project_id ? String(r.project_id) : null,
    inventoryItemId: r.inventory_item_id ? String(r.inventory_item_id) : null,
    inventoryItemNameSnapshot: r.inventory_item_name_snapshot ? String(r.inventory_item_name_snapshot) : null,
    quantity: r.quantity !== null && r.quantity !== undefined ? Number(r.quantity) : null,
    unitRatePaise: r.unit_rate_paise !== null && r.unit_rate_paise !== undefined ? Number(r.unit_rate_paise) : null,
    loanId: r.loan_id ? String(r.loan_id) : null,
    subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
    createdAt: String(r.created_at),
    updatedAt: r.updated_at ? String(r.updated_at) : String(r.created_at),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
  };
}

export function computeAccountLedgerStats(db: DatabaseSync): {
  deltas: Map<string, number>;
  txCounts: Map<string, number>;
} {
  const txs = db
    .prepare(
      `SELECT tx_type, amount_paise, converted_amount_paise, account_id, to_account_id
       FROM financial_transactions WHERE deleted_at IS NULL`
    )
    .all() as Array<{
    tx_type: string;
    amount_paise: number;
    converted_amount_paise: number | null;
    account_id: string | null;
    to_account_id: string | null;
  }>;

  const deltas = new Map<string, number>();
  const txCounts = new Map<string, number>();

  const bumpCount = (acctId: string | null) => {
    if (!acctId) return;
    txCounts.set(acctId, (txCounts.get(acctId) || 0) + 1);
  };

  for (const tx of txs) {
    const amt = Number(tx.amount_paise || 0);
    if (tx.tx_type === 'income' && tx.account_id) {
      deltas.set(tx.account_id, (deltas.get(tx.account_id) || 0) + amt);
      bumpCount(tx.account_id);
    } else if (tx.tx_type === 'expense' && tx.account_id) {
      deltas.set(tx.account_id, (deltas.get(tx.account_id) || 0) - amt);
      bumpCount(tx.account_id);
    } else if (tx.tx_type === 'transfer') {
      if (tx.account_id) {
        deltas.set(tx.account_id, (deltas.get(tx.account_id) || 0) - amt);
        bumpCount(tx.account_id);
      }
      if (tx.to_account_id) {
        const creditAmt =
          tx.converted_amount_paise !== null && tx.converted_amount_paise !== undefined
            ? Number(tx.converted_amount_paise)
            : amt;
        deltas.set(tx.to_account_id, (deltas.get(tx.to_account_id) || 0) + creditAmt);
        if (tx.to_account_id !== tx.account_id) {
          bumpCount(tx.to_account_id);
        }
      }
    } else if ((tx.tx_type === 'loan_disburse' || tx.tx_type === 'loan_repay') && tx.account_id) {
      deltas.set(tx.account_id, (deltas.get(tx.account_id) || 0) + amt);
      bumpCount(tx.account_id);
    }
  }

  return { deltas, txCounts };
}

type HydratedMoneyAccount = MoneyAccount & {
  currentBalancePaise: number;
  transactionCount: number;
};

function mapAccountRow(
  a: Record<string, unknown>,
  deltas: Map<string, number>,
  txCounts: Map<string, number>
): HydratedMoneyAccount {
  const id = String(a.id);
  const opening = Number(a.opening_balance_paise || 0);
  const rawType = String(a.account_type || 'Bank');
  const accountType: MoneyAccount['accountType'] =
    rawType === 'Cash' || rawType === 'Bank' || rawType === 'Wallet' || rawType === 'Custom'
      ? rawType
      : 'Custom';
  return {
    id,
    name: String(a.name),
    accountType,
    currency: String(a.currency || 'INR'),
    openingBalancePaise: opening,
    currentBalancePaise: opening + (deltas.get(id) || 0),
    openingDate: String(a.opening_date),
    archived: Boolean(a.archived),
    notes: String(a.notes || ''),
    transactionCount: txCounts.get(id) || 0,
    createdAt: String(a.created_at),
    updatedAt: a.updated_at ? String(a.updated_at) : String(a.created_at),
    deletedAt: a.deleted_at ? String(a.deleted_at) : null,
  };
}

export function listAccounts(
  db: DatabaseSync,
  opts: { includeArchived?: boolean } = {}
): HydratedMoneyAccount[] {
  const where = opts.includeArchived === false ? 'deleted_at IS NULL AND archived = 0' : 'deleted_at IS NULL';
  const rows = db
    .prepare(`SELECT * FROM money_accounts WHERE ${where} ORDER BY archived ASC, created_at ASC`)
    .all() as Array<Record<string, unknown>>;
  const { deltas, txCounts } = computeAccountLedgerStats(db);
  return rows.map((r) => mapAccountRow(r, deltas, txCounts));
}

export function getAccountById(db: DatabaseSync, id: string): HydratedMoneyAccount {
  const row = db
    .prepare('SELECT * FROM money_accounts WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Financial account not found.');
  }
  const { deltas, txCounts } = computeAccountLedgerStats(db);
  return mapAccountRow(row, deltas, txCounts);
}

export function createAccount(
  db: DatabaseSync,
  logChange: BatchLogFn,
  body: Record<string, unknown>
): MoneyAccount {
  const name = String(body.name || '').trim();
  if (!name || name.length > 80) {
    throw new ServiceError(400, 'VALIDATION', 'Account name must be 1 to 80 characters.');
  }
  const dup = db
    .prepare('SELECT id FROM money_accounts WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL')
    .get(name) as { id: string } | undefined;
  if (dup) {
    throw new ServiceError(409, 'NAME_CONFLICT', `An account named "${name}" already exists.`);
  }

  const openingBalancePaise = Math.round(Number(body.openingBalancePaise || 0));
  if (!Number.isFinite(openingBalancePaise)) {
    throw new ServiceError(400, 'VALIDATION', 'Opening balance must be a valid number.');
  }
  const openingDate = String(body.openingDate || todayLocalDate()).trim();
  if (!isValidLocalDate(openingDate)) {
    throw new ServiceError(400, 'VALIDATION', 'Invalid opening date (expected YYYY-MM-DD).');
  }
  const accountType = String(body.accountType || 'Bank').trim() || 'Bank';
  const currency = normalizeCurrency(body.currency, 'INR');
  const notes = String(body.notes || '').trim();
  const id = newId();
  const ts = nowIso();

  db.prepare(
    `INSERT INTO money_accounts (
      id, name, account_type, currency, opening_balance_paise, opening_date, archived, notes,
      created_at, updated_at, deleted_at, delete_batch_id
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL)`
  ).run(id, name, accountType, currency, openingBalancePaise, openingDate, notes, ts, ts);

  const created = getAccountById(db, id);
  logChange('Money Manager', 'create', 'account', id, `Created account "${name}" (${currency})`, null, created, false);
  return created;
}

export function updateAccount(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  patch: Record<string, unknown>
): MoneyAccount {
  const before = getAccountById(db, id);

  let nextName = before.name;
  if (patch.name !== undefined) {
    const trimmed = String(patch.name).trim();
    if (!trimmed || trimmed.length > 80) {
      throw new ServiceError(400, 'VALIDATION', 'Account name must be 1 to 80 characters.');
    }
    if (trimmed.toLowerCase() !== before.name.toLowerCase()) {
      const dup = db
        .prepare('SELECT id FROM money_accounts WHERE LOWER(name) = LOWER(?) AND deleted_at IS NULL AND id != ?')
        .get(trimmed, id) as { id: string } | undefined;
      if (dup) {
        throw new ServiceError(409, 'NAME_CONFLICT', `An account named "${trimmed}" already exists.`);
      }
    }
    nextName = trimmed;
  }

  const nextType =
    patch.accountType !== undefined ? String(patch.accountType).trim() || before.accountType : before.accountType;
  const nextNotes = patch.notes !== undefined ? String(patch.notes).trim() : before.notes || '';
  const nextArchived = patch.archived !== undefined ? Boolean(patch.archived) : before.archived;

  let nextOpeningDate = before.openingDate;
  if (patch.openingDate !== undefined) {
    const d = String(patch.openingDate).trim();
    if (!isValidLocalDate(d)) {
      throw new ServiceError(400, 'VALIDATION', 'Invalid opening date (expected YYYY-MM-DD).');
    }
    nextOpeningDate = d;
  }

  let nextOpeningBalance = before.openingBalancePaise;
  if (patch.openingBalancePaise !== undefined) {
    const val = Math.round(Number(patch.openingBalancePaise));
    if (!Number.isFinite(val)) {
      throw new ServiceError(400, 'VALIDATION', 'Opening balance must be a finite integer.');
    }
    nextOpeningBalance = val;
  }

  let nextCurrency = before.currency || 'INR';
  if (patch.currency !== undefined) {
    const requestedCurr = normalizeCurrency(patch.currency, nextCurrency);
    if (requestedCurr !== nextCurrency && before.transactionCount > 0) {
      throw new ServiceError(
        409,
        'CURRENCY_LOCKED',
        'Cannot change currency on an account that already has linked transactions.'
      );
    }
    nextCurrency = requestedCurr;
  }

  const ts = nowIso();
  db.prepare(
    `UPDATE money_accounts
     SET name = ?, account_type = ?, currency = ?, opening_balance_paise = ?, opening_date = ?,
         archived = ?, notes = ?, updated_at = ?
     WHERE id = ? AND deleted_at IS NULL`
  ).run(
    nextName,
    nextType,
    nextCurrency,
    nextOpeningBalance,
    nextOpeningDate,
    nextArchived ? 1 : 0,
    nextNotes,
    ts,
    id
  );

  const after = getAccountById(db, id);
  const summary =
    nextArchived !== before.archived
      ? `${nextArchived ? 'Archived' : 'Unarchived'} account "${nextName}"`
      : nextName !== before.name
        ? `Renamed account "${before.name}" -> "${nextName}"`
        : `Updated account "${nextName}"`;
  logChange('Money Manager', 'update', 'account', id, summary, before, after, true);
  return after;
}

export function getAccountImpact(db: DatabaseSync, id: string): AccountImpact {
  const account = getAccountById(db, id);

  const transactionsCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM financial_transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)')
      .get(id, id) as { c: number }
  ).c;

  const transferCount = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM financial_transactions WHERE deleted_at IS NULL AND tx_type = 'transfer' AND (account_id = ? OR to_account_id = ?)"
      )
      .get(id, id) as { c: number }
  ).c;

  const loanRows = db
    .prepare('SELECT id, principal_paise, repayments_json FROM loans WHERE deleted_at IS NULL AND account_id = ?')
    .all(id) as Array<{ id: string; principal_paise: number; repayments_json: string }>;
  const loanCount = loanRows.length;
  let activeLoanCount = 0;
  for (const lr of loanRows) {
    let repaid = 0;
    try {
      const reps = JSON.parse(lr.repayments_json || '[]') as Array<{ amountPaise?: number }>;
      repaid = reps.reduce((s, r) => s + Number(r.amountPaise || 0), 0);
    } catch {
      repaid = 0;
    }
    if (repaid < Number(lr.principal_paise)) {
      activeLoanCount += 1;
    }
  }

  const subscriptionCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM subscriptions WHERE deleted_at IS NULL AND account_id = ?')
      .get(id) as { c: number }
  ).c;

  const projectExpenseCount = (
    db
      .prepare(
        'SELECT COUNT(*) as c FROM financial_transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?) AND project_id IS NOT NULL'
      )
      .get(id, id) as { c: number }
  ).c;

  const inventoryPurchaseCount = (
    db
      .prepare(
        'SELECT COUNT(*) as c FROM financial_transactions WHERE deleted_at IS NULL AND account_id = ? AND inventory_item_id IS NOT NULL'
      )
      .get(id) as { c: number }
  ).c;

  const isEmptyZeroBalance =
    transactionsCount === 0 &&
    loanCount === 0 &&
    subscriptionCount === 0 &&
    account.openingBalancePaise === 0 &&
    account.currentBalancePaise === 0;

  const allAccounts = listAccounts(db, { includeArchived: false });
  const reassignmentTargets = allAccounts
    .filter((a) => a.id !== id && a.currency === account.currency)
    .map((a) => ({
      id: a.id,
      name: a.name,
      accountType: a.accountType,
      currency: a.currency,
      currentBalancePaise: a.currentBalancePaise,
    }));

  return {
    account,
    transactionsCount,
    transferCount,
    loanCount,
    activeLoanCount,
    subscriptionCount,
    projectExpenseCount,
    inventoryPurchaseCount,
    isEmptyZeroBalance,
    recommendArchive: !isEmptyZeroBalance,
    reassignmentTargets,
  };
}

export function previewAccountReassignment(
  db: DatabaseSync,
  sourceId: string,
  targetId: string
): {
  sourceAccount: MoneyAccount;
  targetAccount: MoneyAccount;
  eligibleTransactionCount: number;
  eligibleTransferCount: number;
  selfLoopTransferCount: number;
  subscriptionCount: number;
  loanCount: number;
  movedNetDeltaPaise: number;
  sourceRemainingBalancePaise: number;
  targetProjectedBalancePaise: number;
  compatible: boolean;
  blockReason: string | null;
} {
  if (sourceId === targetId) {
    throw new ServiceError(400, 'VALIDATION', 'Source and target account must be different.');
  }
  const source = getAccountById(db, sourceId);
  const target = getAccountById(db, targetId);

  if (target.archived) {
    throw new ServiceError(400, 'ACCOUNT_ARCHIVED', `Target account "${target.name}" is archived.`);
  }
  if (source.currency !== target.currency) {
    throw new ServiceError(
      409,
      'CURRENCY_MISMATCH',
      `Currency mismatch: "${source.name}" is ${source.currency} while "${target.name}" is ${target.currency}.`
    );
  }

  const txs = db
    .prepare(
      'SELECT id, tx_type, amount_paise, converted_amount_paise, account_id, to_account_id FROM financial_transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)'
    )
    .all(sourceId, sourceId) as Array<{
    id: string;
    tx_type: string;
    amount_paise: number;
    converted_amount_paise: number | null;
    account_id: string | null;
    to_account_id: string | null;
  }>;

  let eligibleTransactionCount = 0;
  let eligibleTransferCount = 0;
  let selfLoopTransferCount = 0;
  let movedNetDeltaPaise = 0;

  for (const tx of txs) {
    const amt = Number(tx.amount_paise || 0);
    if (tx.tx_type === 'transfer') {
      if (
        (tx.account_id === sourceId && tx.to_account_id === targetId) ||
        (tx.account_id === targetId && tx.to_account_id === sourceId)
      ) {
        selfLoopTransferCount += 1;
        continue;
      }
      eligibleTransferCount += 1;
      if (tx.account_id === sourceId) movedNetDeltaPaise -= amt;
      if (tx.to_account_id === sourceId) movedNetDeltaPaise += Number(tx.converted_amount_paise ?? amt);
    } else {
      eligibleTransactionCount += 1;
      if (tx.tx_type === 'income') movedNetDeltaPaise += amt;
      else if (tx.tx_type === 'expense') movedNetDeltaPaise -= amt;
      else movedNetDeltaPaise += amt;
    }
  }

  const subscriptionCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM subscriptions WHERE deleted_at IS NULL AND account_id = ?')
      .get(sourceId) as { c: number }
  ).c;
  const loanCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM loans WHERE deleted_at IS NULL AND account_id = ?')
      .get(sourceId) as { c: number }
  ).c;

  const sourceRemainingBalancePaise = source.openingBalancePaise;
  const targetProjectedBalancePaise = target.currentBalancePaise + movedNetDeltaPaise;

  let blockReason: string | null = null;
  if (selfLoopTransferCount > 0) {
    blockReason = `${selfLoopTransferCount} direct transfer(s) exist between "${source.name}" and "${target.name}" and cannot be reassigned into "${target.name}" as self-transfers.`;
  }

  return {
    sourceAccount: source,
    targetAccount: target,
    eligibleTransactionCount,
    eligibleTransferCount,
    selfLoopTransferCount,
    subscriptionCount,
    loanCount,
    movedNetDeltaPaise,
    sourceRemainingBalancePaise,
    targetProjectedBalancePaise,
    compatible: blockReason === null,
    blockReason,
  };
}

export function deleteAccount(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  opts: {
    mode?: 'delete_empty' | 'archive' | 'reassign_and_delete' | 'cascade_delete';
    targetAccountId?: string;
    confirmEmpty?: boolean;
    confirmCascade?: boolean;
    confirmNonzeroDecision?: boolean;
    nonzeroDecision?: 'transfer_opening_balance' | 'write_off_opening_balance' | 'acknowledge_removal';
  } = {}
): {
  ok: true;
  action: string;
  batchId: string | null;
  account: MoneyAccount;
  affectedCount: number;
} {
  const impact = getAccountImpact(db, id);
  const acct = impact.account;

  const mode = opts.mode || (impact.isEmptyZeroBalance ? 'delete_empty' : undefined);
  if (!mode) {
    throw new ServiceError(
      409,
      'ACCOUNT_HAS_HISTORY',
      `Account "${acct.name}" has transactions, linked records, or a non-zero balance. Choose to archive it, reassign records, or explicitly delete with history.`,
      { impact }
    );
  }

  if (mode === 'archive') {
    const updated = updateAccount(db, logChange, id, { archived: true });
    return { ok: true, action: 'archived', batchId: null, account: updated, affectedCount: 0 };
  }

  if (mode === 'delete_empty') {
    if (!impact.isEmptyZeroBalance) {
      throw new ServiceError(
        409,
        'ACCOUNT_NOT_EMPTY',
        `Account "${acct.name}" is not empty or has a non-zero balance (${acct.currency} ${(acct.currentBalancePaise / 100).toFixed(2)}). Archive it or choose a resolution option.`,
        { impact }
      );
    }
    const batchId = newId();
    const ts = nowIso();
    db.exec('BEGIN;');
    try {
      db.prepare('UPDATE money_accounts SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        id
      );
      db.prepare(
        'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
      ).run(
        batchId,
        'Money Manager',
        `Moved empty account "${acct.name}" to Recycle Bin`,
        JSON.stringify([{ entityType: 'account', id, title: acct.name }]),
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    logChange('Money Manager', 'delete', 'account', id, `Moved empty account "${acct.name}" to Recycle Bin`, acct, { batchId }, true, batchId);
    return { ok: true, action: 'deleted_empty', batchId, account: { ...acct, deletedAt: ts }, affectedCount: 0 };
  }

  if (mode === 'reassign_and_delete') {
    if (!opts.targetAccountId) {
      throw new ServiceError(400, 'VALIDATION', 'Target account is required for reassignment.');
    }
    const preview = previewAccountReassignment(db, id, opts.targetAccountId);
    if (!preview.compatible) {
      throw new ServiceError(409, 'SELF_TRANSFER_CONFLICT', preview.blockReason || 'Cannot reassign to target account.', preview);
    }

    if (preview.sourceRemainingBalancePaise !== 0 && !opts.confirmNonzeroDecision) {
      throw new ServiceError(
        409,
        'NONZERO_BALANCE_DECISION_REQUIRED',
        `Account "${acct.name}" has a remaining opening balance of ${acct.currency} ${(preview.sourceRemainingBalancePaise / 100).toFixed(2)}. Archive instead or explicitly confirm how to handle the opening balance.`,
        preview
      );
    }

    const batchId = newId();
    const ts = nowIso();
    const target = preview.targetAccount;
    let movedCount = 0;

    db.exec('BEGIN;');
    try {
      // Optional explicit opening balance transfer/adjustment on target BEFORE soft-deleting source
      if (preview.sourceRemainingBalancePaise !== 0 && opts.nonzeroDecision === 'transfer_opening_balance') {
        const openingAmt = Math.abs(preview.sourceRemainingBalancePaise);
        const adjType = preview.sourceRemainingBalancePaise > 0 ? 'income' : 'expense';
        const adjId = newId();
        db.prepare(
          `INSERT INTO financial_transactions (
            id, tx_type, date, amount_paise, account_id, to_account_id, category, currency, description, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL)`
        ).run(
          adjId,
          adjType,
          todayLocalDate(),
          openingAmt,
          target.id,
          adjType === 'income' ? 'Other Income' : 'General',
          target.currency,
          `Opening balance transfer from closed account "${acct.name}"`,
          ts,
          ts
        );
        db.prepare(
          `INSERT INTO account_deletion_journal (
            id, batch_id, account_id, target_table, record_id, field_name, action,
            prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
          ) VALUES (?, ?, ?, 'financial_transactions', ?, 'account_id', 'balance_adjusted', NULL, ?, ?, ?, NULL, ?)`
        ).run(newId(), batchId, id, adjId, target.id, ts, JSON.stringify({ openingAmt, adjType }), ts);
      }

      // Reassign transactions (account_id and to_account_id)
      const txRows = db
        .prepare(
          'SELECT id, account_id, to_account_id FROM financial_transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)'
        )
        .all(id, id) as Array<{ id: string; account_id: string | null; to_account_id: string | null }>;

      for (const tx of txRows) {
        if (tx.account_id === id) {
          db.prepare('UPDATE financial_transactions SET account_id = ?, updated_at = ? WHERE id = ?').run(target.id, ts, tx.id);
          db.prepare(
            `INSERT INTO account_deletion_journal (
              id, batch_id, account_id, target_table, record_id, field_name, action,
              prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
            ) VALUES (?, ?, ?, 'financial_transactions', ?, 'account_id', 'reassigned', ?, ?, ?, '{}', NULL, ?)`
          ).run(newId(), batchId, id, tx.id, id, target.id, ts, ts);
          movedCount += 1;
        }
        if (tx.to_account_id === id) {
          db.prepare('UPDATE financial_transactions SET to_account_id = ?, updated_at = ? WHERE id = ?').run(target.id, ts, tx.id);
          db.prepare(
            `INSERT INTO account_deletion_journal (
              id, batch_id, account_id, target_table, record_id, field_name, action,
              prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
            ) VALUES (?, ?, ?, 'financial_transactions', ?, 'to_account_id', 'reassigned', ?, ?, ?, '{}', NULL, ?)`
          ).run(newId(), batchId, id, tx.id, id, target.id, ts, ts);
          movedCount += 1;
        }
      }

      // Reassign subscriptions & loans
      const subRows = db
        .prepare('SELECT id FROM subscriptions WHERE deleted_at IS NULL AND account_id = ?')
        .all(id) as Array<{ id: string }>;
      for (const s of subRows) {
        db.prepare('UPDATE subscriptions SET account_id = ?, updated_at = ? WHERE id = ?').run(target.id, ts, s.id);
        db.prepare(
          `INSERT INTO account_deletion_journal (
            id, batch_id, account_id, target_table, record_id, field_name, action,
            prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
          ) VALUES (?, ?, ?, 'subscriptions', ?, 'account_id', 'reassigned', ?, ?, ?, '{}', NULL, ?)`
        ).run(newId(), batchId, id, s.id, id, target.id, ts, ts);
        movedCount += 1;
      }

      const loanRows = db
        .prepare('SELECT id FROM loans WHERE deleted_at IS NULL AND account_id = ?')
        .all(id) as Array<{ id: string }>;
      for (const l of loanRows) {
        db.prepare('UPDATE loans SET account_id = ?, updated_at = ? WHERE id = ?').run(target.id, ts, l.id);
        db.prepare(
          `INSERT INTO account_deletion_journal (
            id, batch_id, account_id, target_table, record_id, field_name, action,
            prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
          ) VALUES (?, ?, ?, 'loans', ?, 'account_id', 'reassigned', ?, ?, ?, '{}', NULL, ?)`
        ).run(newId(), batchId, id, l.id, id, target.id, ts, ts);
        movedCount += 1;
      }

      // Soft-delete source account
      db.prepare('UPDATE money_accounts SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        id
      );

      db.prepare(
        'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
      ).run(
        batchId,
        'Money Manager',
        `Moved account "${acct.name}" to Recycle Bin (reassigned ${movedCount} link${movedCount === 1 ? '' : 's'} to "${target.name}")`,
        JSON.stringify([{ entityType: 'account', id, title: acct.name }]),
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    logChange(
      'Money Manager',
      'delete',
      'account',
      id,
      `Deleted account "${acct.name}" after reassigning ${movedCount} records to "${target.name}"`,
      acct,
      { batchId, targetAccountId: target.id, movedCount, preview },
      true,
      batchId
    );
    return {
      ok: true,
      action: 'reassigned_and_deleted',
      batchId,
      account: { ...acct, deletedAt: ts },
      affectedCount: movedCount,
    };
  }

  if (mode === 'cascade_delete') {
    if (!opts.confirmCascade) {
      throw new ServiceError(400, 'CONFIRMATION_REQUIRED', 'Explicit confirmation is required to delete an account and its transactions.');
    }
    if (impact.activeLoanCount > 0) {
      throw new ServiceError(
        409,
        'UNRESOLVED_DEPENDENCIES',
        `Cannot cascade-delete account "${acct.name}" while ${impact.activeLoanCount} active Borrowed & Lent record(s) depend on it. Settle or reassign those first.`,
        { impact }
      );
    }
    if (acct.currentBalancePaise !== 0 && !opts.confirmNonzeroDecision) {
      throw new ServiceError(
        409,
        'NONZERO_BALANCE_DECISION_REQUIRED',
        `Account "${acct.name}" has a current balance of ${acct.currency} ${(acct.currentBalancePaise / 100).toFixed(2)}. Explicitly confirm removing this balance from active accounts or archive instead.`,
        { impact }
      );
    }

    const batchId = newId();
    const ts = nowIso();
    const batchItems: Array<{ entityType: string; id: string; title: string }> = [
      { entityType: 'account', id, title: acct.name },
    ];
    let affectedCount = 0;

    db.exec('BEGIN;');
    try {
      const txRows = db
        .prepare(
          'SELECT id, description FROM financial_transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)'
        )
        .all(id, id) as Array<{ id: string; description: string }>;

      for (const tx of txRows) {
        db.prepare(
          'UPDATE financial_transactions SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?'
        ).run(ts, batchId, ts, tx.id);
        db.prepare(
          `INSERT INTO account_deletion_journal (
            id, batch_id, account_id, target_table, record_id, field_name, action,
            prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
          ) VALUES (?, ?, ?, 'financial_transactions', ?, 'deleted_at', 'soft_deleted', ?, NULL, ?, '{}', NULL, ?)`
        ).run(newId(), batchId, id, tx.id, id, ts, ts);
        batchItems.push({ entityType: 'transaction', id: tx.id, title: tx.description || 'Transaction' });
        affectedCount += 1;
      }

      const subRows = db
        .prepare('SELECT id FROM subscriptions WHERE deleted_at IS NULL AND account_id = ?')
        .all(id) as Array<{ id: string }>;
      for (const s of subRows) {
        db.prepare('UPDATE subscriptions SET account_id = NULL, active = 0, updated_at = ? WHERE id = ?').run(ts, s.id);
        db.prepare(
          `INSERT INTO account_deletion_journal (
            id, batch_id, account_id, target_table, record_id, field_name, action,
            prev_account_id, new_account_id, prev_record_updated_at, metadata_json, restored_at, created_at
          ) VALUES (?, ?, ?, 'subscriptions', ?, 'account_id', 'unlinked_and_paused', ?, NULL, ?, '{}', NULL, ?)`
        ).run(newId(), batchId, id, s.id, id, ts, ts);
        affectedCount += 1;
      }

      db.prepare('UPDATE money_accounts SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ?').run(
        ts,
        batchId,
        ts,
        id
      );

      db.prepare(
        'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
      ).run(
        batchId,
        'Money Manager',
        `Moved account "${acct.name}" and ${txRows.length} linked transaction(s) to Recycle Bin`,
        JSON.stringify(batchItems),
        ts
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    logChange(
      'Money Manager',
      'delete',
      'account',
      id,
      `Cascade soft-deleted account "${acct.name}" (${affectedCount} linked records)`,
      acct,
      { batchId, affectedCount },
      true,
      batchId
    );
    return {
      ok: true,
      action: 'cascade_deleted',
      batchId,
      account: { ...acct, deletedAt: ts },
      affectedCount,
    };
  }

  throw new ServiceError(400, 'VALIDATION', 'Unsupported account deletion mode.');
}

export function getAccountTransactions(db: DatabaseSync, accountId: string): FinancialTransaction[] {
  // Works for both active and archived accounts (as long as not soft-deleted)
  getAccountById(db, accountId);
  const rows = db
    .prepare(
      `SELECT * FROM financial_transactions
       WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)
       ORDER BY date DESC, created_at DESC`
    )
    .all(accountId, accountId) as Array<Record<string, unknown>>;
  return rows.map(mapTransactionRow);
}

export function listTransactions(
  db: DatabaseSync,
  filters: {
    month?: string;
    fromDate?: string;
    toDate?: string;
    accountId?: string;
    txType?: string;
    category?: string;
    subcategory?: string;
    paymentMethod?: string;
    search?: string;
  } = {}
): FinancialTransaction[] {
  const conditions = ['deleted_at IS NULL'];
  const params: Array<string | number | null> = [];

  if (filters.month && /^\d{4}-\d{2}$/.test(filters.month)) {
    conditions.push('date LIKE ?');
    params.push(`${filters.month}%`);
  }
  if (filters.fromDate && isValidLocalDate(filters.fromDate)) {
    conditions.push('date >= ?');
    params.push(filters.fromDate);
  }
  if (filters.toDate && isValidLocalDate(filters.toDate)) {
    conditions.push('date <= ?');
    params.push(filters.toDate);
  }
  if (filters.accountId) {
    conditions.push('(account_id = ? OR to_account_id = ?)');
    params.push(filters.accountId, filters.accountId);
  }
  if (filters.txType && filters.txType !== 'all') {
    conditions.push('tx_type = ?');
    params.push(filters.txType);
  }
  if (filters.category && filters.category !== 'all') {
    conditions.push('(category = ? OR category_id = ?)');
    params.push(filters.category, filters.category);
  }
  if (filters.subcategory && filters.subcategory !== 'all') {
    conditions.push('(subcategory = ? OR subcategory_id = ?)');
    params.push(filters.subcategory, filters.subcategory);
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'all') {
    conditions.push('(payment_method = ? OR payment_method_id = ?)');
    params.push(filters.paymentMethod, filters.paymentMethod);
  }
  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(subcategory) LIKE ? OR LOWER(payment_method) LIKE ? OR LOWER(tags_json) LIKE ?)'
    );
    params.push(q, q, q, q, q, q);
  }

  const rows = db
    .prepare(`SELECT * FROM financial_transactions WHERE ${conditions.join(' AND ')} ORDER BY date DESC, created_at DESC`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapTransactionRow);
}

function validateAndResolveTxRefs(
  db: DatabaseSync,
  input: {
    txType: string;
    accountId: string | null;
    toAccountId: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
    subcategoryId?: string | null;
    subcategoryName?: string | null;
    paymentMethodId?: string | null;
    paymentMethod?: string | null;
    projectId?: string | null;
    convertedAmountPaise?: number | null;
    exchangeRate?: string | null;
    isEdit?: boolean;
    existingAccountId?: string | null;
    existingToAccountId?: string | null;
  }
): {
  currency: string;
  convertedAmountPaise: number | null;
  exchangeRate: string | null;
  category: string;
  categoryId: string | null;
  subcategory: string;
  subcategoryId: string | null;
  paymentMethod: string;
  paymentMethodId: string | null;
} {
  let currency = 'INR';
  let sourceCurrency = 'INR';
  let destCurrency = 'INR';

  if (input.accountId) {
    const acct = db
      .prepare('SELECT id, name, currency, archived, deleted_at FROM money_accounts WHERE id = ?')
      .get(input.accountId) as
      | { id: string; name: string; currency: string; archived: number; deleted_at: string | null }
      | undefined;
    if (!acct || acct.deleted_at) {
      throw new ServiceError(404, 'NOT_FOUND', 'Selected account does not exist or is in Recycle Bin.');
    }
    const isUnchangedArchived = input.isEdit && input.existingAccountId === input.accountId;
    if (acct.archived && !isUnchangedArchived) {
      throw new ServiceError(400, 'ACCOUNT_ARCHIVED', `Account "${acct.name}" is archived and cannot accept new transactions.`);
    }
    sourceCurrency = acct.currency || 'INR';
    currency = sourceCurrency;
  }

  let convertedAmountPaise: number | null =
    input.convertedAmountPaise !== undefined && input.convertedAmountPaise !== null
      ? Math.round(Number(input.convertedAmountPaise))
      : null;
  let exchangeRate: string | null = input.exchangeRate ? String(input.exchangeRate).trim() : null;

  if (input.txType === 'transfer') {
    if (!input.accountId || !input.toAccountId || input.accountId === input.toAccountId) {
      throw new ServiceError(400, 'VALIDATION', 'Transfer requires two distinct owned accounts.');
    }
    const toAcct = db
      .prepare('SELECT id, name, currency, archived, deleted_at FROM money_accounts WHERE id = ?')
      .get(input.toAccountId) as
      | { id: string; name: string; currency: string; archived: number; deleted_at: string | null }
      | undefined;
    if (!toAcct || toAcct.deleted_at) {
      throw new ServiceError(404, 'NOT_FOUND', 'Destination account does not exist or is in Recycle Bin.');
    }
    const isUnchangedToArchived = input.isEdit && input.existingToAccountId === input.toAccountId;
    if (toAcct.archived && !isUnchangedToArchived) {
      throw new ServiceError(
        400,
        'ACCOUNT_ARCHIVED',
        `Destination account "${toAcct.name}" is archived and cannot receive new transfers.`
      );
    }
    destCurrency = toAcct.currency || 'INR';
    if (destCurrency !== sourceCurrency) {
      if (!convertedAmountPaise || !Number.isFinite(convertedAmountPaise) || convertedAmountPaise <= 0) {
        throw new ServiceError(
          400,
          'CONVERSION_REQUIRED',
          `Cross-currency transfer (${sourceCurrency} -> ${destCurrency}) requires an explicit converted destination amount.`
        );
      }
    } else {
      convertedAmountPaise = null;
      exchangeRate = null;
    }
  } else {
    convertedAmountPaise = null;
    exchangeRate = null;
  }

  if (input.projectId) {
    const proj = db
      .prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(input.projectId) as { id: string } | undefined;
    if (!proj) {
      throw new ServiceError(404, 'NOT_FOUND', 'Linked project does not exist.');
    }
  }

  let category = String(input.categoryName || (input.txType === 'transfer' ? 'Transfer' : 'General')).trim();
  let categoryId: string | null = input.categoryId ? String(input.categoryId) : null;
  let subcategory = String(input.subcategoryName || '').trim();
  let subcategoryId: string | null = input.subcategoryId ? String(input.subcategoryId) : null;

  if (input.txType === 'expense' || input.txType === 'income') {
    const scope = input.txType === 'expense' ? 'expense' : 'income';
    const resolvedCat = resolveActiveCategory(db, scope, {
      categoryId,
      categoryName: category,
      allowArchivedForExisting: Boolean(input.isEdit),
    });
    if (resolvedCat) {
      category = resolvedCat.name;
      categoryId = resolvedCat.id;
    }

    if (subcategoryId || subcategory) {
      const resolvedSub = resolveActiveSubcategory(db, scope, categoryId, {
        subcategoryId,
        subcategoryName: subcategory,
        allowArchivedForExisting: Boolean(input.isEdit),
      });
      if (resolvedSub) {
        subcategory = resolvedSub.name;
        subcategoryId = resolvedSub.id;
      } else if (subcategoryId) {
        // Explicit invalid subcategoryId would already have thrown above
        subcategoryId = null;
      }
    }
  } else {
    subcategory = '';
    subcategoryId = null;
  }

  let paymentMethod = String(input.paymentMethod || '').trim();
  let paymentMethodId: string | null = input.paymentMethodId ? String(input.paymentMethodId) : null;
  if (paymentMethod || paymentMethodId) {
    const resolvedPm = resolveActiveCategory(db, 'payment_method', {
      categoryId: paymentMethodId,
      categoryName: paymentMethod,
      allowArchivedForExisting: Boolean(input.isEdit),
    });
    if (resolvedPm) {
      paymentMethod = resolvedPm.name;
      paymentMethodId = resolvedPm.id;
    }
  }

  return {
    currency,
    convertedAmountPaise,
    exchangeRate,
    category,
    categoryId,
    subcategory,
    subcategoryId,
    paymentMethod,
    paymentMethodId,
  };
}

export function createTransaction(
  db: DatabaseSync,
  logChange: BatchLogFn,
  body: Record<string, unknown>
): FinancialTransaction {
  const txType = String(body.txType || 'expense');
  if (!['income', 'expense', 'transfer', 'loan_disburse', 'loan_repay'].includes(txType)) {
    throw new ServiceError(400, 'VALIDATION', 'Unsupported transaction type.');
  }

  const amountPaise = Math.round(Number(body.amountPaise || 0));
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
    throw new ServiceError(400, 'VALIDATION', 'Amount must be greater than zero.');
  }

  const txDate = String(body.date || todayLocalDate()).trim();
  if (!isValidLocalDate(txDate)) {
    throw new ServiceError(400, 'VALIDATION', 'Invalid date (expected YYYY-MM-DD).');
  }

  const accountId = body.accountId ? String(body.accountId) : null;
  const toAccountId = txType === 'transfer' && body.toAccountId ? String(body.toAccountId) : null;
  const projectId = body.projectId ? String(body.projectId) : null;

  const refs = validateAndResolveTxRefs(db, {
    txType,
    accountId,
    toAccountId,
    categoryId: body.categoryId ? String(body.categoryId) : null,
    categoryName: body.category ? String(body.category) : null,
    subcategoryId: body.subcategoryId ? String(body.subcategoryId) : null,
    subcategoryName: body.subcategory ? String(body.subcategory) : null,
    paymentMethodId: body.paymentMethodId ? String(body.paymentMethodId) : null,
    paymentMethod: body.paymentMethod ? String(body.paymentMethod) : null,
    projectId,
    convertedAmountPaise:
      body.convertedAmountPaise !== undefined && body.convertedAmountPaise !== null
        ? Number(body.convertedAmountPaise)
        : null,
    exchangeRate: body.exchangeRate ? String(body.exchangeRate) : null,
    isEdit: false,
  });

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
  const description = normalizeMultilineDescription(body.description || '');
  const expenseNatureRaw = typeof body.expenseNature === 'string' ? body.expenseNature.trim().slice(0, 40) : '';
  const expenseNature = expenseNatureRaw || (body.reimbursable === true ? 'Reimbursable' : '');
  const tagsJson = JSON.stringify(parseTagsJson(body.tags));

  const id = newId();
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO financial_transactions (
        id, tx_type, date, amount_paise, account_id, to_account_id,
        category, category_id, subcategory, subcategory_id, expense_nature, tags_json,
        payment_method, payment_method_id,
        currency, converted_amount_paise, exchange_rate,
        title, description, project_id, inventory_item_id, inventory_item_name_snapshot,
        quantity, unit_rate_paise, loan_id, subscription_id, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      id,
      txType,
      txDate,
      amountPaise,
      accountId,
      toAccountId,
      refs.category,
      refs.categoryId,
      refs.subcategory,
      refs.subcategoryId,
      expenseNature,
      tagsJson,
      refs.paymentMethod,
      refs.paymentMethodId,
      refs.currency,
      refs.convertedAmountPaise,
      refs.exchangeRate,
      title,
      description,
      projectId,
      body.inventoryItemId ? String(body.inventoryItemId) : null,
      body.inventoryItemNameSnapshot ? String(body.inventoryItemNameSnapshot) : null,
      body.quantity !== undefined && body.quantity !== null ? Number(body.quantity) : null,
      body.unitRatePaise !== undefined && body.unitRatePaise !== null ? Math.round(Number(body.unitRatePaise)) : null,
      body.loanId ? String(body.loanId) : null,
      body.subscriptionId ? String(body.subscriptionId) : null,
      ts,
      ts
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const created = mapTransactionRow(
    db.prepare('SELECT * FROM financial_transactions WHERE id = ?').get(id) as Record<string, unknown>
  );
  logChange(
    'Money Manager',
    'create',
    'transaction',
    id,
    `Recorded ${txType} (${refs.currency} ${(amountPaise / 100).toFixed(2)})`,
    null,
    created,
    false
  );
  return created;
}

export function getTransactionImpact(db: DatabaseSync, id: string): TransactionImpact {
  const row = db
    .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Transaction not found.');
  }
  const tx = mapTransactionRow(row);

  let accountName: string | null = null;
  if (tx.accountId) {
    const a = db.prepare('SELECT name FROM money_accounts WHERE id = ?').get(tx.accountId) as
      | { name: string }
      | undefined;
    accountName = a?.name || null;
  }
  let toAccountName: string | null = null;
  if (tx.toAccountId) {
    const a = db.prepare('SELECT name FROM money_accounts WHERE id = ?').get(tx.toAccountId) as
      | { name: string }
      | undefined;
    toAccountName = a?.name || null;
  }

  let linkedProject: { id: string; title: string } | null = null;
  if (tx.projectId) {
    const p = db.prepare('SELECT id, title FROM projects WHERE id = ?').get(tx.projectId) as
      | { id: string; title: string }
      | undefined;
    if (p) linkedProject = p;
  }

  let linkedInventory: TransactionImpact['linkedInventory'] = null;
  if (tx.inventoryItemId) {
    const inv = db
      .prepare('SELECT id, name, quantity, unit, deleted_at FROM inventory_items WHERE id = ?')
      .get(tx.inventoryItemId) as
      | { id: string; name: string; quantity: number; unit: string; deleted_at: string | null }
      | undefined;
    if (inv && !inv.deleted_at) {
      linkedInventory = {
        id: inv.id,
        name: inv.name,
        currentQuantity: Number(inv.quantity || 0),
        purchasedQuantity: Number(tx.quantity || 0),
        unit: inv.unit || 'pcs',
      };
    }
  }

  let linkedLoan: { id: string; person: string; direction: string } | null = null;
  if (tx.loanId) {
    const l = db.prepare('SELECT id, person, direction FROM loans WHERE id = ?').get(tx.loanId) as
      | { id: string; person: string; direction: string }
      | undefined;
    if (l) linkedLoan = l;
  }

  let linkedSubscription: { id: string; name: string } | null = null;
  if (tx.subscriptionId) {
    const s = db.prepare('SELECT id, name FROM subscriptions WHERE id = ?').get(tx.subscriptionId) as
      | { id: string; name: string }
      | undefined;
    if (s) linkedSubscription = s;
  }

  const auditHistory = db
    .prepare(
      `SELECT id, action, summary, before_json, after_json, created_at
       FROM change_history
       WHERE entity_type = 'transaction' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 20`
    )
    .all(id) as Array<{
    id: string;
    action: string;
    summary: string;
    before_json: string | null;
    after_json: string | null;
    created_at: string;
  }>;

  return {
    transaction: tx,
    accountName,
    toAccountName,
    isTransfer: tx.txType === 'transfer',
    linkedProject,
    linkedInventory,
    linkedLoan,
    linkedSubscription,
    auditHistory: auditHistory.map((h) => ({
      id: h.id,
      action: h.action,
      summary: h.summary,
      beforeJson: h.before_json,
      afterJson: h.after_json,
      createdAt: h.created_at,
    })),
  };
}

export function updateTransaction(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  patch: Record<string, unknown>
): FinancialTransaction {
  const existingRow = db
    .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existingRow) {
    throw new ServiceError(404, 'NOT_FOUND', 'Transaction not found.');
  }
  const before = mapTransactionRow(existingRow);

  const txType = before.txType; // Preserve fundamental ledger txType on edit (transfers stay transfers)
  const nextDate = patch.date !== undefined ? String(patch.date).trim() : before.date;
  if (!isValidLocalDate(nextDate)) {
    throw new ServiceError(400, 'VALIDATION', 'Invalid date (expected YYYY-MM-DD).');
  }

  let nextQuantity = before.quantity;
  let nextUnitRate = before.unitRatePaise;
  let nextAmount = before.amountPaise;

  if (patch.quantity !== undefined && patch.quantity !== null) {
    const q = Number(patch.quantity);
    if (!Number.isFinite(q) || q <= 0) {
      throw new ServiceError(400, 'VALIDATION', 'Quantity must be positive.');
    }
    nextQuantity = q;
  }
  if (patch.unitRatePaise !== undefined && patch.unitRatePaise !== null) {
    const r = Math.round(Number(patch.unitRatePaise));
    if (!Number.isFinite(r) || r < 0) {
      throw new ServiceError(400, 'VALIDATION', 'Unit rate must be non-negative.');
    }
    nextUnitRate = r;
  }
  if (patch.amountPaise !== undefined) {
    const amt = Math.round(Number(patch.amountPaise));
    if (txType === 'loan_disburse' || txType === 'loan_repay') {
      if (!Number.isFinite(amt) || amt === 0) {
        throw new ServiceError(400, 'VALIDATION', 'Amount must be non-zero.');
      }
    } else if (!Number.isFinite(amt) || amt <= 0) {
      throw new ServiceError(400, 'VALIDATION', 'Amount must be greater than zero.');
    }
    nextAmount = amt;
  } else if (
    (patch.quantity !== undefined || patch.unitRatePaise !== undefined) &&
    nextQuantity !== null &&
    nextUnitRate !== null
  ) {
    nextAmount = multiplyQuantityRatePaise(nextQuantity, nextUnitRate);
  }

  const nextAccountId =
    patch.accountId !== undefined ? (patch.accountId ? String(patch.accountId) : null) : before.accountId;
  const nextToAccountId =
    txType === 'transfer'
      ? patch.toAccountId !== undefined
        ? patch.toAccountId
          ? String(patch.toAccountId)
          : null
        : before.toAccountId
      : null;
  const nextProjectId =
    patch.projectId !== undefined ? (patch.projectId ? String(patch.projectId) : null) : before.projectId;

  const categoryChanged =
    (patch.categoryId !== undefined && (patch.categoryId || null) !== (before.categoryId || null)) ||
    (patch.category !== undefined && String(patch.category).trim().toLowerCase() !== before.category.trim().toLowerCase());

  const refs = validateAndResolveTxRefs(db, {
    txType,
    accountId: nextAccountId,
    toAccountId: nextToAccountId,
    categoryId:
      patch.categoryId !== undefined
        ? patch.categoryId
          ? String(patch.categoryId)
          : null
        : patch.category !== undefined
          ? null
          : before.categoryId,
    categoryName: patch.category !== undefined ? String(patch.category) : before.category,
    subcategoryId:
      patch.subcategoryId !== undefined
        ? patch.subcategoryId
          ? String(patch.subcategoryId)
          : null
        : patch.subcategory !== undefined
          ? null
          : categoryChanged
            ? null
            : before.subcategoryId,
    subcategoryName:
      patch.subcategory !== undefined
        ? String(patch.subcategory)
        : patch.subcategoryId !== undefined
          ? null
          : categoryChanged
            ? ''
            : before.subcategory,
    paymentMethodId:
      patch.paymentMethodId !== undefined
        ? patch.paymentMethodId
          ? String(patch.paymentMethodId)
          : null
        : patch.paymentMethod !== undefined
          ? null
          : before.paymentMethodId,
    paymentMethod: patch.paymentMethod !== undefined ? String(patch.paymentMethod) : before.paymentMethod,
    projectId: nextProjectId,
    convertedAmountPaise:
      patch.convertedAmountPaise !== undefined
        ? patch.convertedAmountPaise !== null
          ? Number(patch.convertedAmountPaise)
          : null
        : before.convertedAmountPaise,
    exchangeRate:
      patch.exchangeRate !== undefined ? (patch.exchangeRate ? String(patch.exchangeRate) : null) : before.exchangeRate,
    isEdit: true,
    existingAccountId: before.accountId,
    existingToAccountId: before.toAccountId,
  });

  const nextTitle = patch.title !== undefined ? String(patch.title).trim().slice(0, 200) : before.title || '';
  const nextDescription =
    patch.description !== undefined ? normalizeMultilineDescription(patch.description) : before.description;
  const nextExpenseNature =
    patch.expenseNature !== undefined
      ? String(patch.expenseNature).trim().slice(0, 40)
      : patch.reimbursable === true
        ? 'Reimbursable'
        : patch.reimbursable === false && String(before.expenseNature || '').toLowerCase() === 'reimbursable'
          ? ''
          : before.expenseNature || '';
  const nextTagsJson =
    patch.tags !== undefined ? JSON.stringify(parseTagsJson(patch.tags)) : JSON.stringify(before.tags || []);
  const ts = nowIso();

  db.exec('BEGIN;');
  try {
    db.prepare(
      `UPDATE financial_transactions
       SET date = ?, amount_paise = ?, account_id = ?, to_account_id = ?,
           category = ?, category_id = ?, subcategory = ?, subcategory_id = ?,
           expense_nature = ?, tags_json = ?, payment_method = ?, payment_method_id = ?,
           currency = ?, converted_amount_paise = ?, exchange_rate = ?,
           title = ?, description = ?, project_id = ?, quantity = ?, unit_rate_paise = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`
    ).run(
      nextDate,
      nextAmount,
      nextAccountId,
      nextToAccountId,
      refs.category,
      refs.categoryId,
      refs.subcategory,
      refs.subcategoryId,
      nextExpenseNature,
      nextTagsJson,
      refs.paymentMethod,
      refs.paymentMethodId,
      refs.currency,
      refs.convertedAmountPaise,
      refs.exchangeRate,
      nextTitle,
      nextDescription,
      nextProjectId,
      nextQuantity,
      nextUnitRate,
      ts,
      id
    );

    // Explicit inventory stock adjustment ONLY if user opted in
    if (
      patch.adjustInventoryStock === true &&
      before.inventoryItemId &&
      nextQuantity !== null &&
      before.quantity !== null &&
      nextQuantity !== before.quantity
    ) {
      const delta = nextQuantity - before.quantity;
      db.prepare('UPDATE inventory_items SET quantity = MAX(0, quantity + ?), updated_at = ? WHERE id = ?').run(
        delta,
        ts,
        before.inventoryItemId
      );
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const after = mapTransactionRow(
    db.prepare('SELECT * FROM financial_transactions WHERE id = ?').get(id) as Record<string, unknown>
  );
  logChange(
    'Money Manager',
    'update',
    'transaction',
    id,
    `Edited ${txType} (${refs.currency} ${(nextAmount / 100).toFixed(2)})`,
    before,
    after,
    true
  );
  return after;
}

export function duplicateTransaction(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  overrides: Record<string, unknown> = {}
): FinancialTransaction {
  const existingRow = db
    .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existingRow) {
    throw new ServiceError(404, 'NOT_FOUND', 'Source transaction not found.');
  }
  const src = mapTransactionRow(existingRow);
  if (src.txType === 'loan_disburse' || src.txType === 'loan_repay') {
    throw new ServiceError(400, 'VALIDATION', 'Loan disbursement/repayment ledger entries cannot be duplicated directly.');
  }

  return createTransaction(db, logChange, {
    txType: src.txType,
    date: overrides.date !== undefined ? overrides.date : todayLocalDate(),
    amountPaise: overrides.amountPaise !== undefined ? overrides.amountPaise : src.amountPaise,
    accountId: overrides.accountId !== undefined ? overrides.accountId : src.accountId,
    toAccountId: overrides.toAccountId !== undefined ? overrides.toAccountId : src.toAccountId,
    category: overrides.category !== undefined ? overrides.category : src.category,
    categoryId: overrides.categoryId !== undefined ? overrides.categoryId : src.categoryId,
    subcategory: overrides.subcategory !== undefined ? overrides.subcategory : src.subcategory,
    subcategoryId: overrides.subcategoryId !== undefined ? overrides.subcategoryId : src.subcategoryId,
    expenseNature: overrides.expenseNature !== undefined ? overrides.expenseNature : src.expenseNature,
    tags: overrides.tags !== undefined ? overrides.tags : src.tags,
    paymentMethod: overrides.paymentMethod !== undefined ? overrides.paymentMethod : src.paymentMethod,
    paymentMethodId: overrides.paymentMethodId !== undefined ? overrides.paymentMethodId : src.paymentMethodId,
    convertedAmountPaise:
      overrides.convertedAmountPaise !== undefined ? overrides.convertedAmountPaise : src.convertedAmountPaise,
    exchangeRate: overrides.exchangeRate !== undefined ? overrides.exchangeRate : src.exchangeRate,
    title: overrides.title !== undefined ? overrides.title : src.title,
    description: overrides.description !== undefined ? overrides.description : src.description,
    projectId: overrides.projectId !== undefined ? overrides.projectId : src.projectId,
  });
}

export function deleteTransaction(
  db: DatabaseSync,
  logChange: BatchLogFn,
  id: string,
  opts: { reverseStock?: boolean } = {}
): { deleted: true; stockReversed: boolean; batchId: string } {
  const existing = db
    .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Transaction not found.');
  }
  const before = mapTransactionRow(existing);
  const batchId = newId();
  const ts = nowIso();
  let stockReversed = false;

  db.exec('BEGIN;');
  try {
    db.prepare(
      'UPDATE financial_transactions SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    ).run(ts, batchId, ts, id);

    if (opts.reverseStock && before.inventoryItemId && before.quantity && before.quantity > 0) {
      db.prepare('UPDATE inventory_items SET quantity = MAX(0, quantity - ?), updated_at = ? WHERE id = ?').run(
        before.quantity,
        ts,
        before.inventoryItemId
      );
      stockReversed = true;
    }

    db.prepare(
      'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
    ).run(
      batchId,
      'Money Manager',
      `Moved transaction "${before.title || before.description || before.category}" to Recycle Bin`,
      JSON.stringify([{ entityType: 'transaction', id, title: before.title || before.description || before.category }]),
      ts
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    'Money Manager',
    'delete',
    'transaction',
    id,
    `Moved ${before.txType} to Recycle Bin`,
    before,
    { batchId, stockReversed },
    true,
    batchId
  );
  return { deleted: true, stockReversed, batchId };
}

export function bulkDeleteTransactions(
  db: DatabaseSync,
  logChange: BatchLogFn,
  ids: string[],
  opts: { reverseStock?: boolean } = {}
): { deletedCount: number; stockReversedCount: number; batchId: string } {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'Provide at least one transaction ID to delete.');
  }

  const uniqueIds = Array.from(new Set(ids.map((x) => String(x || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'No valid transaction IDs provided.');
  }

  const batchId = newId();
  const ts = nowIso();
  const batchItems: Array<{ entityType: string; id: string; title: string }> = [];
  let stockReversedCount = 0;

  db.exec('BEGIN;');
  try {
    for (const txId of uniqueIds) {
      const row = db
        .prepare('SELECT * FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
        .get(txId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new ServiceError(
          404,
          'BULK_ITEM_NOT_FOUND',
          `Transaction "${txId}" does not exist or was already deleted. Entire bulk deletion rolled back.`
        );
      }
      db.prepare(
        'UPDATE financial_transactions SET deleted_at = ?, delete_batch_id = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
      ).run(ts, batchId, ts, txId);

      if (opts.reverseStock && row.inventory_item_id && Number(row.quantity || 0) > 0) {
        db.prepare('UPDATE inventory_items SET quantity = MAX(0, quantity - ?), updated_at = ? WHERE id = ?').run(
          Number(row.quantity),
          ts,
          String(row.inventory_item_id)
        );
        stockReversedCount += 1;
      }

      batchItems.push({
        entityType: 'transaction',
        id: txId,
        title: String(row.title || row.description || row.category || 'Transaction'),
      });
    }

    db.prepare(
      'INSERT INTO deletion_batches (id, module, summary, items_json, created_at, undone_at) VALUES (?, ?, ?, ?, ?, NULL)'
    ).run(
      batchId,
      'Money Manager',
      `Moved ${batchItems.length} transaction(s) to Recycle Bin`,
      JSON.stringify(batchItems),
      ts
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    'Money Manager',
    'bulk_delete',
    'transaction',
    batchId,
    `Bulk moved ${batchItems.length} transactions to Recycle Bin`,
    { ids: uniqueIds },
    { batchId, stockReversedCount },
    true,
    batchId
  );

  return {
    deletedCount: batchItems.length,
    stockReversedCount,
    batchId,
  };
}

// ---------------------------------------------------------------------------
// Local Gregorian Calendar Math (Zero UTC/DST Drift)
// ---------------------------------------------------------------------------

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parseIsoDateParts(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) return null;
  const maxD = daysInMonthLocal(y, mo);
  if (d < 1 || d > maxD) return null;
  return { y, m: mo, d };
}

export function daysInMonthLocal(y: number, m: number): number {
  if (m === 2) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

export function formatIsoDateParts(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts.y, parts.m - 1, parts.d + deltaDays));
  return formatIsoDateParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function dayOfWeekIso(iso: string): number {
  const parts = parseIsoDateParts(iso);
  if (!parts) return 0;
  return new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).getUTCDay();
}

export function formatDayLabelLocal(iso: string): string {
  const p = parseIsoDateParts(iso);
  if (!p) return iso;
  const wd = WEEKDAY_SHORT[dayOfWeekIso(iso)];
  return `${wd}, ${p.d} ${MONTH_SHORT[p.m - 1]} ${p.y}`;
}

export function getWeekBoundsLocal(
  isoDate: string,
  weekStart = 1
): { from: string; to: string; key: string; label: string } {
  const normalizedStart = ((Math.floor(Number(weekStart)) % 7) + 7) % 7;
  const dow = dayOfWeekIso(isoDate);
  const diff = (dow - normalizedStart + 7) % 7;
  const from = addDaysIso(isoDate, -diff);
  const to = addDaysIso(from, 6);
  const pf = parseIsoDateParts(from);
  const pt = parseIsoDateParts(to);
  let label = `${from} – ${to}`;
  if (pf && pt) {
    if (pf.y === pt.y) {
      label = `${pf.d} ${MONTH_SHORT[pf.m - 1]} – ${pt.d} ${MONTH_SHORT[pt.m - 1]} ${pt.y}`;
    } else {
      label = `${pf.d} ${MONTH_SHORT[pf.m - 1]} ${pf.y} – ${pt.d} ${MONTH_SHORT[pt.m - 1]} ${pt.y}`;
    }
  }
  return { from, to, key: `${from}..${to}`, label };
}

export function getMonthBoundsLocal(ym: string): { from: string; to: string; key: string; label: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) {
    const today = todayLocalDate();
    return getMonthBoundsLocal(today.slice(0, 7));
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const lastDay = daysInMonthLocal(y, mo);
  return {
    from: formatIsoDateParts(y, mo, 1),
    to: formatIsoDateParts(y, mo, lastDay),
    key: `${m[1]}-${m[2]}`,
    label: `${MONTH_LONG[mo - 1] || m[2]} ${y}`,
  };
}

export function shiftMonthIso(ym: string, deltaMonths: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return todayLocalDate().slice(0, 7);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + deltaMonths;
  const targetYear = y + Math.floor(mo / 12);
  const targetMonth = ((mo % 12) + 12) % 12 + 1;
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
}

export interface GroupedTransactionsOptions {
  groupBy?: 'day' | 'week' | 'month' | 'all';
  weekStart?: number;
  date?: string;
  month?: string;
  fromDate?: string;
  toDate?: string;
  txType?: string;
  category?: string;
  categoryId?: string;
  subcategory?: string;
  subcategoryId?: string;
  accountId?: string;
  paymentMethod?: string;
  minAmountPaise?: number;
  maxAmountPaise?: number;
  search?: string;
  sortBy?: 'date' | 'amount' | 'category';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface GroupedLedgerSubcategorySummary {
  id: string | null;
  name: string;
  totalPaise: number;
  count: number;
}

export interface GroupedLedgerCategorySummary {
  id: string | null;
  name: string;
  txType: 'expense' | 'income';
  totalPaise: number;
  count: number;
  subcategories: GroupedLedgerSubcategorySummary[];
}

export interface GroupedLedgerDayBreakdown {
  date: string;
  label: string;
  incomePaise: number;
  expensePaise: number;
  count: number;
}

export interface GroupedLedgerGroup {
  key: string;
  label: string;
  fromDate: string;
  toDate: string;
  incomePaise: number;
  expensePaise: number;
  netPaise: number;
  transferVolumePaise: number;
  count: number;
  dailyBreakdown: GroupedLedgerDayBreakdown[];
  transactions: FinancialTransaction[];
}

export interface GroupedTransactionsResponse {
  groupBy: 'day' | 'week' | 'month' | 'all';
  weekStart: number;
  window: { fromDate: string | null; toDate: string | null; label: string };
  summary: {
    totalIncomePaise: number;
    totalExpensePaise: number;
    netPaise: number;
    transferVolumePaise: number;
    transactionCount: number;
    expenseCount: number;
    incomeCount: number;
    transferCount: number;
    averageDailyExpensePaise: number;
    highestSpendDay: { date: string; expensePaise: number } | null;
    categoryBreakdown: GroupedLedgerCategorySummary[];
    previousPeriod: {
      fromDate: string;
      toDate: string;
      totalIncomePaise: number;
      totalExpensePaise: number;
      netPaise: number;
    } | null;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  groups: GroupedLedgerGroup[];
}

function queryFilteredTransactions(
  db: DatabaseSync,
  filters: {
    fromDate?: string | null;
    toDate?: string | null;
    txType?: string;
    category?: string;
    categoryId?: string;
    subcategory?: string;
    subcategoryId?: string;
    accountId?: string;
    paymentMethod?: string;
    minAmountPaise?: number;
    maxAmountPaise?: number;
    search?: string;
    sortBy?: 'date' | 'amount' | 'category';
    sortDir?: 'asc' | 'desc';
  }
): FinancialTransaction[] {
  const conditions = ['deleted_at IS NULL'];
  const params: Array<string | number | null> = [];

  if (filters.fromDate && isValidLocalDate(filters.fromDate)) {
    conditions.push('date >= ?');
    params.push(filters.fromDate);
  }
  if (filters.toDate && isValidLocalDate(filters.toDate)) {
    conditions.push('date <= ?');
    params.push(filters.toDate);
  }
  if (filters.accountId && filters.accountId !== 'all') {
    conditions.push('(account_id = ? OR to_account_id = ?)');
    params.push(filters.accountId, filters.accountId);
  }
  if (filters.txType && filters.txType !== 'all') {
    conditions.push('tx_type = ?');
    params.push(filters.txType);
  }
  if (filters.categoryId && filters.categoryId !== 'all') {
    conditions.push('category_id = ?');
    params.push(filters.categoryId);
  } else if (filters.category && filters.category !== 'all') {
    conditions.push('(category = ? OR category_id = ?)');
    params.push(filters.category, filters.category);
  }
  if (filters.subcategoryId && filters.subcategoryId !== 'all') {
    conditions.push('subcategory_id = ?');
    params.push(filters.subcategoryId);
  } else if (filters.subcategory && filters.subcategory !== 'all') {
    if (filters.subcategory === '__none__') {
      conditions.push("(subcategory = '' OR subcategory IS NULL)");
    } else {
      conditions.push('(subcategory = ? OR subcategory_id = ?)');
      params.push(filters.subcategory, filters.subcategory);
    }
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'all') {
    conditions.push('(payment_method = ? OR payment_method_id = ?)');
    params.push(filters.paymentMethod, filters.paymentMethod);
  }
  if (typeof filters.minAmountPaise === 'number' && Number.isFinite(filters.minAmountPaise)) {
    conditions.push('amount_paise >= ?');
    params.push(Math.round(filters.minAmountPaise));
  }
  if (typeof filters.maxAmountPaise === 'number' && Number.isFinite(filters.maxAmountPaise)) {
    conditions.push('amount_paise <= ?');
    params.push(Math.round(filters.maxAmountPaise));
  }
  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(subcategory) LIKE ? OR LOWER(payment_method) LIKE ? OR LOWER(tags_json) LIKE ?)'
    );
    params.push(q, q, q, q, q, q);
  }

  const dir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';
  let orderBy = `date ${dir}, created_at ${dir}`;
  if (filters.sortBy === 'amount') {
    orderBy = `amount_paise ${dir}, date DESC, created_at DESC`;
  } else if (filters.sortBy === 'category') {
    orderBy = `LOWER(category) ${dir}, LOWER(subcategory) ${dir}, date DESC`;
  }

  const rows = db
    .prepare(`SELECT * FROM financial_transactions WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy}`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapTransactionRow);
}

export function listGroupedTransactions(
  db: DatabaseSync,
  opts: GroupedTransactionsOptions = {}
): GroupedTransactionsResponse {
  const groupBy: 'day' | 'week' | 'month' | 'all' =
    opts.groupBy === 'day' || opts.groupBy === 'week' || opts.groupBy === 'month' || opts.groupBy === 'all'
      ? opts.groupBy
      : 'month';
  const weekStart =
    opts.weekStart !== undefined && Number.isFinite(Number(opts.weekStart))
      ? ((Math.floor(Number(opts.weekStart)) % 7) + 7) % 7
      : 1;

  let effectiveFrom: string | null = opts.fromDate && isValidLocalDate(opts.fromDate) ? opts.fromDate : null;
  let effectiveTo: string | null = opts.toDate && isValidLocalDate(opts.toDate) ? opts.toDate : null;
  let windowLabel = 'All Transactions';
  let prevWindow: { from: string; to: string } | null = null;

  if (effectiveFrom || effectiveTo) {
    windowLabel = `${effectiveFrom || 'Start'} – ${effectiveTo || 'Today'}`;
  } else if (groupBy === 'day' && opts.date && isValidLocalDate(opts.date)) {
    effectiveFrom = opts.date;
    effectiveTo = opts.date;
    windowLabel = formatDayLabelLocal(opts.date);
    const prevDay = addDaysIso(opts.date, -1);
    prevWindow = { from: prevDay, to: prevDay };
  } else if (groupBy === 'week' && opts.date && isValidLocalDate(opts.date)) {
    const wb = getWeekBoundsLocal(opts.date, weekStart);
    effectiveFrom = wb.from;
    effectiveTo = wb.to;
    windowLabel = `Week of ${wb.label}`;
    const prevStart = addDaysIso(wb.from, -7);
    prevWindow = { from: prevStart, to: addDaysIso(prevStart, 6) };
  } else if (groupBy === 'month' && opts.month && /^\d{4}-\d{2}$/.test(opts.month)) {
    const mb = getMonthBoundsLocal(opts.month);
    effectiveFrom = mb.from;
    effectiveTo = mb.to;
    windowLabel = mb.label;
    const prevMb = getMonthBoundsLocal(shiftMonthIso(opts.month, -1));
    prevWindow = { from: prevMb.from, to: prevMb.to };
  }

  const allMatched = queryFilteredTransactions(db, {
    fromDate: effectiveFrom,
    toDate: effectiveTo,
    txType: opts.txType,
    category: opts.category,
    categoryId: opts.categoryId,
    subcategory: opts.subcategory,
    subcategoryId: opts.subcategoryId,
    accountId: opts.accountId,
    paymentMethod: opts.paymentMethod,
    minAmountPaise: opts.minAmountPaise,
    maxAmountPaise: opts.maxAmountPaise,
    search: opts.search,
    sortBy: opts.sortBy,
    sortDir: opts.sortDir,
  });

  // Authoritative totals across ALL matching rows (transfers/loans excluded from income/expense)
  let totalIncomePaise = 0;
  let totalExpensePaise = 0;
  let transferVolumePaise = 0;
  let expenseCount = 0;
  let incomeCount = 0;
  let transferCount = 0;
  const spendByDate = new Map<string, number>();
  const catMap = new Map<
    string,
    {
      id: string | null;
      name: string;
      txType: 'expense' | 'income';
      totalPaise: number;
      count: number;
      subMap: Map<string, GroupedLedgerSubcategorySummary>;
    }
  >();

  for (const tx of allMatched) {
    if (tx.txType === 'income') {
      totalIncomePaise += tx.amountPaise;
      incomeCount += 1;
    } else if (tx.txType === 'expense') {
      totalExpensePaise += tx.amountPaise;
      expenseCount += 1;
      spendByDate.set(tx.date, (spendByDate.get(tx.date) || 0) + tx.amountPaise);
    } else if (tx.txType === 'transfer') {
      transferVolumePaise += tx.amountPaise;
      transferCount += 1;
    }

    if (tx.txType === 'expense' || tx.txType === 'income') {
      const catKey = `${tx.txType}::${tx.categoryId || tx.category.toLowerCase()}`;
      let catEntry = catMap.get(catKey);
      if (!catEntry) {
        catEntry = {
          id: tx.categoryId || null,
          name: tx.category || 'General',
          txType: tx.txType,
          totalPaise: 0,
          count: 0,
          subMap: new Map(),
        };
        catMap.set(catKey, catEntry);
      }
      catEntry.totalPaise += tx.amountPaise;
      catEntry.count += 1;
      const subName = tx.subcategory && tx.subcategory.trim() ? tx.subcategory.trim() : 'Uncategorized';
      const subKey = tx.subcategoryId || subName.toLowerCase();
      let subEntry = catEntry.subMap.get(subKey);
      if (!subEntry) {
        subEntry = { id: tx.subcategoryId || null, name: subName, totalPaise: 0, count: 0 };
        catEntry.subMap.set(subKey, subEntry);
      }
      subEntry.totalPaise += tx.amountPaise;
      subEntry.count += 1;
    }
  }

  let highestSpendDay: { date: string; expensePaise: number } | null = null;
  for (const [d, amt] of spendByDate.entries()) {
    if (!highestSpendDay || amt > highestSpendDay.expensePaise) {
      highestSpendDay = { date: d, expensePaise: amt };
    }
  }

  let spanDays = spendByDate.size;
  if (effectiveFrom && effectiveTo) {
    const pf = parseIsoDateParts(effectiveFrom);
    const pt = parseIsoDateParts(effectiveTo);
    if (pf && pt) {
      const diffMs = Date.UTC(pt.y, pt.m - 1, pt.d) - Date.UTC(pf.y, pf.m - 1, pf.d);
      spanDays = Math.max(1, Math.round(diffMs / 86400000) + 1);
    }
  }
  const averageDailyExpensePaise = spanDays > 0 ? Math.round(totalExpensePaise / spanDays) : 0;

  const categoryBreakdown: GroupedLedgerCategorySummary[] = Array.from(catMap.values())
    .map((c) => ({
      id: c.id,
      name: c.name,
      txType: c.txType,
      totalPaise: c.totalPaise,
      count: c.count,
      subcategories: Array.from(c.subMap.values()).sort((a, b) => b.totalPaise - a.totalPaise),
    }))
    .sort((a, b) => b.totalPaise - a.totalPaise);

  let previousPeriod: GroupedTransactionsResponse['summary']['previousPeriod'] = null;
  if (prevWindow) {
    const prevRows = queryFilteredTransactions(db, {
      fromDate: prevWindow.from,
      toDate: prevWindow.to,
      txType: opts.txType,
      category: opts.category,
      categoryId: opts.categoryId,
      subcategory: opts.subcategory,
      subcategoryId: opts.subcategoryId,
      accountId: opts.accountId,
      paymentMethod: opts.paymentMethod,
      minAmountPaise: opts.minAmountPaise,
      maxAmountPaise: opts.maxAmountPaise,
      search: opts.search,
    });
    let prevInc = 0;
    let prevExp = 0;
    for (const r of prevRows) {
      if (r.txType === 'income') prevInc += r.amountPaise;
      else if (r.txType === 'expense') prevExp += r.amountPaise;
    }
    previousPeriod = {
      fromDate: prevWindow.from,
      toDate: prevWindow.to,
      totalIncomePaise: prevInc,
      totalExpensePaise: prevExp,
      netPaise: prevInc - prevExp,
    };
  }

  // Compute full-bucket stats first so group totals stay authoritative even under pagination
  const bucketForTx = (tx: FinancialTransaction): { key: string; label: string; fromDate: string; toDate: string } => {
    if (groupBy === 'day') {
      return { key: tx.date, label: formatDayLabelLocal(tx.date), fromDate: tx.date, toDate: tx.date };
    }
    if (groupBy === 'week') {
      const wb = getWeekBoundsLocal(tx.date, weekStart);
      return { key: wb.key, label: wb.label, fromDate: wb.from, toDate: wb.to };
    }
    if (groupBy === 'month') {
      const mb = getMonthBoundsLocal(tx.date.slice(0, 7));
      return { key: mb.key, label: mb.label, fromDate: mb.from, toDate: mb.to };
    }
    return {
      key: 'all',
      label: effectiveFrom || effectiveTo ? windowLabel : 'All Transactions',
      fromDate: effectiveFrom || allMatched[allMatched.length - 1]?.date || todayLocalDate(),
      toDate: effectiveTo || allMatched[0]?.date || todayLocalDate(),
    };
  };

  const fullBucketStats = new Map<
    string,
    {
      meta: { key: string; label: string; fromDate: string; toDate: string };
      incomePaise: number;
      expensePaise: number;
      transferVolumePaise: number;
      count: number;
      daily: Map<string, GroupedLedgerDayBreakdown>;
    }
  >();

  for (const tx of allMatched) {
    const meta = bucketForTx(tx);
    let b = fullBucketStats.get(meta.key);
    if (!b) {
      b = { meta, incomePaise: 0, expensePaise: 0, transferVolumePaise: 0, count: 0, daily: new Map() };
      fullBucketStats.set(meta.key, b);
    }
    b.count += 1;
    if (tx.txType === 'income') b.incomePaise += tx.amountPaise;
    else if (tx.txType === 'expense') b.expensePaise += tx.amountPaise;
    else if (tx.txType === 'transfer') b.transferVolumePaise += tx.amountPaise;

    let d = b.daily.get(tx.date);
    if (!d) {
      d = { date: tx.date, label: formatDayLabelLocal(tx.date), incomePaise: 0, expensePaise: 0, count: 0 };
      b.daily.set(tx.date, d);
    }
    d.count += 1;
    if (tx.txType === 'income') d.incomePaise += tx.amountPaise;
    else if (tx.txType === 'expense') d.expensePaise += tx.amountPaise;
  }

  const pageSize = Math.min(1000, Math.max(1, Math.floor(Number(opts.pageSize || 200))));
  const totalItems = allMatched.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(opts.page || 1))));
  const pageSlice = allMatched.slice((page - 1) * pageSize, page * pageSize);

  const groupsMap = new Map<string, GroupedLedgerGroup>();
  const groupOrder: string[] = [];
  for (const tx of pageSlice) {
    const meta = bucketForTx(tx);
    let g = groupsMap.get(meta.key);
    if (!g) {
      const stats = fullBucketStats.get(meta.key)!;
      g = {
        key: meta.key,
        label: meta.label,
        fromDate: meta.fromDate,
        toDate: meta.toDate,
        incomePaise: stats.incomePaise,
        expensePaise: stats.expensePaise,
        netPaise: stats.incomePaise - stats.expensePaise,
        transferVolumePaise: stats.transferVolumePaise,
        count: stats.count,
        dailyBreakdown: Array.from(stats.daily.values()).sort((a, b) => b.date.localeCompare(a.date)),
        transactions: [],
      };
      groupsMap.set(meta.key, g);
      groupOrder.push(meta.key);
    }
    g.transactions.push(tx);
  }

  return {
    groupBy,
    weekStart,
    window: { fromDate: effectiveFrom, toDate: effectiveTo, label: windowLabel },
    summary: {
      totalIncomePaise,
      totalExpensePaise,
      netPaise: totalIncomePaise - totalExpensePaise,
      transferVolumePaise,
      transactionCount: totalItems,
      expenseCount,
      incomeCount,
      transferCount,
      averageDailyExpensePaise,
      highestSpendDay,
      categoryBreakdown,
      previousPeriod,
    },
    pagination: { page, pageSize, totalItems, totalPages },
    groups: groupOrder.map((k) => groupsMap.get(k)!),
  };
}

export function bulkReclassifyTransactions(
  db: DatabaseSync,
  logChange: BatchLogFn,
  input: {
    ids: string[];
    categoryId?: string | null;
    category?: string | null;
    subcategoryId?: string | null;
    subcategory?: string | null;
  }
): { updatedCount: number; ids: string[] } {
  if (!Array.isArray(input.ids) || input.ids.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'Select at least one transaction to reclassify.');
  }
  const uniqueIds = Array.from(new Set(input.ids.map((x) => String(x || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new ServiceError(400, 'VALIDATION', 'No valid transaction IDs provided.');
  }
  if (!input.categoryId && !String(input.category || '').trim()) {
    throw new ServiceError(400, 'VALIDATION', 'Target category is required.');
  }

  const ts = nowIso();
  db.exec('BEGIN;');
  try {
    for (const txId of uniqueIds) {
      const row = db
        .prepare('SELECT id, tx_type FROM financial_transactions WHERE id = ? AND deleted_at IS NULL')
        .get(txId) as { id: string; tx_type: string } | undefined;
      if (!row) {
        throw new ServiceError(404, 'NOT_FOUND', `Transaction "${txId}" not found. Bulk reclassification rolled back.`);
      }
      if (row.tx_type !== 'expense' && row.tx_type !== 'income') {
        throw new ServiceError(
          400,
          'VALIDATION',
          'Only expense and income transactions can be reclassified into categories/subcategories.'
        );
      }
      const scope = row.tx_type === 'expense' ? 'expense' : 'income';
      const resolvedCat = resolveActiveCategory(db, scope, {
        categoryId: input.categoryId ? String(input.categoryId) : null,
        categoryName: input.category ? String(input.category) : null,
      });
      if (!resolvedCat) {
        throw new ServiceError(400, 'VALIDATION', `Category does not match ${scope} scope.`);
      }
      let subName = '';
      let subId: string | null = null;
      if (input.subcategoryId || (input.subcategory && String(input.subcategory).trim())) {
        const resolvedSub = resolveActiveSubcategory(db, scope, resolvedCat.id, {
          subcategoryId: input.subcategoryId ? String(input.subcategoryId) : null,
          subcategoryName: input.subcategory ? String(input.subcategory) : null,
        });
        if (resolvedSub) {
          subName = resolvedSub.name;
          subId = resolvedSub.id;
        }
      }
      db.prepare(
        `UPDATE financial_transactions
         SET category = ?, category_id = ?, subcategory = ?, subcategory_id = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`
      ).run(resolvedCat.name, resolvedCat.id, subName, subId, ts, txId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logChange(
    'Money Manager',
    'update',
    'transaction',
    uniqueIds[0],
    `Bulk reclassified ${uniqueIds.length} transaction(s)`,
    { ids: uniqueIds },
    {
      categoryId: input.categoryId || null,
      category: input.category || null,
      subcategoryId: input.subcategoryId || null,
      subcategory: input.subcategory || null,
    },
    true
  );

  return { updatedCount: uniqueIds.length, ids: uniqueIds };
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) strictly on CSV export.
 * Never mutates stored database descriptions.
 */
export function neutralizeCsvFormulaCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value) || /^\s+[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function escapeCsvCell(raw: string): string {
  const safe = neutralizeCsvFormulaCell(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportTransactionsData(
  db: DatabaseSync,
  opts: GroupedTransactionsOptions,
  format: 'csv' | 'json' = 'csv'
): { contentType: string; filename: string; body: string } {
  const grouped = listGroupedTransactions(db, { ...opts, page: 1, pageSize: 100000 });
  const rows = grouped.groups.flatMap((g) => g.transactions);
  const accounts = listAccounts(db, { includeArchived: true });
  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));
  const stamp = todayLocalDate();

  if (format === 'json') {
    const payload = {
      exportedAt: nowIso(),
      groupBy: grouped.groupBy,
      window: grouped.window,
      summary: grouped.summary,
      transactions: rows.map((tx) => ({
        ...tx,
        accountName: tx.accountId ? accountNameById.get(tx.accountId) || null : null,
        toAccountName: tx.toAccountId ? accountNameById.get(tx.toAccountId) || null : null,
      })),
    };
    return {
      contentType: 'application/json; charset=utf-8',
      filename: `procurator-money-${stamp}.json`,
      body: JSON.stringify(payload, null, 2),
    };
  }

  const header = [
    'Date',
    'Type',
    'Title',
    'Category',
    'Subcategory',
    'Amount',
    'Currency',
    'Account',
    'ToAccount',
    'PaymentMethod',
    'ExpenseNature',
    'Tags',
    'Description',
  ].join(',');

  const lines = [header];
  for (const tx of rows) {
    const amtFormatted = (tx.amountPaise / 100).toFixed(2);
    const cols = [
      tx.date,
      tx.txType,
      tx.title || '',
      tx.category || '',
      tx.subcategory || '',
      amtFormatted,
      tx.currency || 'INR',
      tx.accountId ? accountNameById.get(tx.accountId) || '' : '',
      tx.toAccountId ? accountNameById.get(tx.toAccountId) || '' : '',
      tx.paymentMethod || '',
      tx.expenseNature || '',
      (tx.tags || []).join('; '),
      tx.description || '',
    ];
    lines.push(cols.map((c) => escapeCsvCell(String(c))).join(','));
  }

  return {
    contentType: 'text/csv; charset=utf-8',
    filename: `procurator-money-${stamp}.csv`,
    body: lines.join('\r\n'),
  };
}

