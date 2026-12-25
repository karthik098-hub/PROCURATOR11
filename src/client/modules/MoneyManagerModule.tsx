import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  Building2,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FolderTree,
  HandCoins,
  History,
  MoreVertical,
  Pencil,
  PieChart as PieChartIcon,
  Plus,
  Receipt,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCurrency, rupeesToPaise, todayLocalDate } from '../../shared/domainLogic';
import type {
  FinancialTransaction,
  LoanRecord,
  MoneyAccount,
  ProjectRecord,
  SubscriptionRecord,
  TransactionImpact,
} from '../../shared/types';
import { api, downloadAuthorizedFile } from '../api';
import { AccountDeleteModal } from '../components/AccountDeleteModal';
import { CategoryManagerModal } from '../components/CategoryManagerModal';
import { CategoryHierarchyModal } from '../components/money/CategoryHierarchyModal';
import { CategorySubcategoryPicker } from '../components/money/CategorySubcategoryPicker';
import { useProcurator } from '../context/ProcuratorContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { useSelectionDeleteShortcut } from '../hooks/useSelectionDeleteShortcut';

type MoneyArea = 'transactions' | 'accounts' | 'loans' | 'subscriptions' | 'analytics';

interface AccountWithBalance extends MoneyAccount {
  currentBalancePaise: number;
}

const CHART_COLORS = [
  'var(--pr-chart-1)',
  'var(--pr-chart-2)',
  'var(--pr-chart-3)',
  'var(--pr-chart-4)',
  'var(--pr-success)',
  'var(--pr-warning)',
];

const CURRENCY_OPTIONS = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'SGD'];

type MoneyViewMode = 'day' | 'week' | 'month' | 'all' | 'range';

interface GroupedLedgerSubcategorySummary {
  id: string | null;
  name: string;
  totalPaise: number;
  count: number;
}

interface GroupedLedgerCategorySummary {
  id: string | null;
  name: string;
  txType: 'expense' | 'income';
  totalPaise: number;
  count: number;
  subcategories: GroupedLedgerSubcategorySummary[];
}

interface GroupedLedgerGroup {
  key: string;
  label: string;
  fromDate: string;
  toDate: string;
  incomePaise: number;
  expensePaise: number;
  netPaise: number;
  transferVolumePaise: number;
  count: number;
  dailyBreakdown: Array<{ date: string; label: string; incomePaise: number; expensePaise: number; count: number }>;
  transactions: FinancialTransaction[];
}

interface GroupedLedgerResponse {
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
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
  groups: GroupedLedgerGroup[];
}

function shiftIsoDaysLocal(iso: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return todayLocalDate();
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function shiftMonthYmLocal(ym: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return todayLocalDate().slice(0, 7);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + delta;
  const ty = y + Math.floor(mo / 12);
  const tm = ((mo % 12) + 12) % 12 + 1;
  return `${String(ty).padStart(4, '0')}-${String(tm).padStart(2, '0')}`;
}

export const MoneyManagerModule: React.FC = () => {
  const {
    currentLocation,
    navigate,
    preferences,
    updatePreferences,
    refreshCategories,
    getCategoriesForScope,
    dataRevision,
    bumpDataRevision,
    toast,
  } = useProcurator();

  const [area, setArea] = useState<MoneyArea>(() => {
    const a = currentLocation.params?.area;
    if (a === 'transactions' || a === 'accounts' || a === 'loans' || a === 'subscriptions' || a === 'analytics') {
      return a;
    }
    return 'transactions';
  });

  useEffect(() => {
    if (currentLocation.moduleId !== 'money-manager') return;
    const a = currentLocation.params?.area;
    if (a === 'transactions' || a === 'accounts' || a === 'loans' || a === 'subscriptions' || a === 'analytics') {
      setArea(a);
    } else if (!a) {
      setArea('transactions');
    }
  }, [currentLocation.key, currentLocation.moduleId, currentLocation.params]);
  const [selectedMonth, setSelectedMonth] = useState(todayLocalDate().slice(0, 7));
  const [viewMode, setViewMode] = useState<MoneyViewMode>(
    () => (preferences.moneyPreferences?.defaultView as MoneyViewMode) || 'month'
  );
  const [anchorDate, setAnchorDate] = useState(todayLocalDate());
  const [weekStart, setWeekStart] = useState<number>(() => preferences.moneyPreferences?.weekStart ?? 1);
  const [groupedLedger, setGroupedLedger] = useState<GroupedLedgerResponse | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [expandedDescIds, setExpandedDescIds] = useState<Record<string, boolean>>({});

  const [accounts, setAccounts] = useState<AccountWithBalance[]>([]);
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);

  // Transaction filters & selection
  const [fromDate, setFromDate] = useState(`${todayLocalDate().slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(todayLocalDate());
  const [txFilterType, setTxFilterType] = useState('all');
  const [txFilterAccountId, setTxFilterAccountId] = useState('all');
  const [txFilterCategory, setTxFilterCategory] = useState('all');
  const [txFilterSubcategory, setTxFilterSubcategory] = useState('all');
  const [txFilterPaymentMethod, setTxFilterPaymentMethod] = useState('all');
  const [txSearch, setTxSearch] = useState('');
  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);

  // Context & Category Manager modals
  const [catManagerModal, setCatManagerModal] = useState<{
    open: boolean;
    scope: 'expense' | 'income' | 'payment_method';
  }>({ open: false, scope: 'expense' });
  const [catHierarchyModal, setCatHierarchyModal] = useState<{
    open: boolean;
    scope: 'expense' | 'income';
  }>({ open: false, scope: 'expense' });

  // Bulk Reclassify Modal
  const [bulkReclassifyOpen, setBulkReclassifyOpen] = useState(false);
  const [bulkReclassifyScope, setBulkReclassifyScope] = useState<'expense' | 'income'>('expense');
  const [bulkCatId, setBulkCatId] = useState<string | null>(null);
  const [bulkCatName, setBulkCatName] = useState('');
  const [bulkSubId, setBulkSubId] = useState<string | null>(null);
  const [bulkSubName, setBulkSubName] = useState('');

  // Create / Edit / Duplicate Transaction Modal
  const [txModalMode, setTxModalMode] = useState<'closed' | 'create' | 'edit' | 'duplicate'>('closed');
  const [txEditingSource, setTxEditingSource] = useState<FinancialTransaction | null>(null);
  const [txType, setTxType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [txTitle, setTxTitle] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txDate, setTxDate] = useState(todayLocalDate());
  const [txAccountId, setTxAccountId] = useState('');
  const [txToAccountId, setTxToAccountId] = useState('');
  const [txCategoryId, setTxCategoryId] = useState<string | null>(null);
  const [txCategory, setTxCategory] = useState('General');
  const [txSubcategoryId, setTxSubcategoryId] = useState<string | null>(null);
  const [txSubcategory, setTxSubcategory] = useState('');
  const [txExpenseNature, setTxExpenseNature] = useState('');
  const [txTagsText, setTxTagsText] = useState('');
  const [txPaymentMethod, setTxPaymentMethod] = useState('');
  const [txDesc, setTxDesc] = useState('');
  const [txProjectId, setTxProjectId] = useState('');
  const [txConvertedAmount, setTxConvertedAmount] = useState('');
  const [txExchangeRate, setTxExchangeRate] = useState('');
  const [txAdjustInventoryStock, setTxAdjustInventoryStock] = useState(false);

  // Transaction Detail & Audit / Single Delete / Bulk Delete Modals
  const [txDetailImpact, setTxDetailImpact] = useState<TransactionImpact | null>(null);
  const [txDeleteTarget, setTxDeleteTarget] = useState<FinancialTransaction | null>(null);
  const [txDeleteImpact, setTxDeleteImpact] = useState<TransactionImpact | null>(null);
  const [txDeleteReverseStock, setTxDeleteReverseStock] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkReverseStock, setBulkReverseStock] = useState(false);

  // Row / Account Menus
  const [txRowMenu, setTxRowMenu] = useState<{ tx: FinancialTransaction; x: number; y: number } | null>(null);
  const [accMenu, setAccMenu] = useState<{ acc: AccountWithBalance; x: number; y: number } | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Account Create / Edit / Delete / History state
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<MoneyAccount['accountType']>('Bank');
  const [accCurrency, setAccCurrency] = useState(preferences.currency || 'INR');
  const [accOpening, setAccOpening] = useState('0');
  const [accNotes, setAccNotes] = useState('');

  const [editingAccount, setEditingAccount] = useState<AccountWithBalance | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccType, setEditAccType] = useState<MoneyAccount['accountType']>('Bank');
  const [editAccCurrency, setEditAccCurrency] = useState('INR');
  const [editAccOpening, setEditAccOpening] = useState('0');
  const [editAccOpeningDate, setEditAccOpeningDate] = useState(todayLocalDate());
  const [editAccNotes, setEditAccNotes] = useState('');

  const [deleteAccountTarget, setDeleteAccountTarget] = useState<AccountWithBalance | null>(null);
  const [historyAccount, setHistoryAccount] = useState<{
    account: AccountWithBalance;
    transactions: FinancialTransaction[];
  } | null>(null);

  // Loan form & repay modal
  const [loanPerson, setLoanPerson] = useState('');
  const [loanDir, setLoanDir] = useState<'lent' | 'borrowed'>('lent');
  const [loanAmount, setLoanAmount] = useState('');
  const [loanDueDate, setLoanDueDate] = useState('');
  const [loanAccountId, setLoanAccountId] = useState('');
  const [loanNotes, setLoanNotes] = useState('');
  const [repayLoan, setRepayLoan] = useState<LoanRecord | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayAccountId, setRepayAccountId] = useState('');
  const [repayNote, setRepayNote] = useState('');

  // Subscription form
  const [subName, setSubName] = useState('');
  const [subAmount, setSubAmount] = useState('');
  const [subRecurrence, setSubRecurrence] = useState<SubscriptionRecord['recurrence']>('monthly');
  const [subNextDate, setSubNextDate] = useState(todayLocalDate());
  const [subAccountId, setSubAccountId] = useState('');
  const [subCategory, setSubCategory] = useState('Subscription');

  const txTableContainerRef = useRef<HTMLDivElement | null>(null);
  const accountsGridRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [accs, txs, lns, subs, projs] = await Promise.all([
        api.get<AccountWithBalance[]>('/api/money/accounts?includeArchived=true'),
        api.get<FinancialTransaction[]>('/api/money/transactions'),
        api.get<LoanRecord[]>('/api/money/loans'),
        api.get<SubscriptionRecord[]>('/api/money/subscriptions'),
        api.get<ProjectRecord[]>('/api/projects'),
      ]);
      setAccounts(accs);
      setTransactions(txs);
      setLoans(lns);
      setSubscriptions(subs);
      setProjects(projs);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load financial data', 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  // Close menus on outside click / Escape
  useEffect(() => {
    if (!txRowMenu && !accMenu) return;
    const close = () => {
      setTxRowMenu(null);
      setAccMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [txRowMenu, accMenu]);

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.archived), [accounts]);
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const accountNameMap = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);

  const expenseCategories = useMemo(
    () => getCategoriesForScope('expense', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );
  const incomeCategories = useMemo(
    () => getCategoriesForScope('income', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );
  const paymentMethods = useMemo(
    () => getCategoriesForScope('payment_method', { includeArchived: false, includeUncategorized: true }),
    [getCategoriesForScope]
  );

  // 3 Core Summary Cards (transfers and loan movements excluded from Monthly Income / Monthly Expenses!)
  const availableBalancePaise = useMemo(
    () => activeAccounts.reduce((acc, a) => acc + a.currentBalancePaise, 0),
    [activeAccounts]
  );

  const monthTransactions = useMemo(
    () => transactions.filter((t) => t.date.startsWith(selectedMonth)),
    [transactions, selectedMonth]
  );

  const monthlyIncomePaise = useMemo(
    () => monthTransactions.filter((t) => t.txType === 'income').reduce((acc, t) => acc + t.amountPaise, 0),
    [monthTransactions]
  );

  const monthlyExpensesPaise = useMemo(
    () => monthTransactions.filter((t) => t.txType === 'expense').reduce((acc, t) => acc + t.amountPaise, 0),
    [monthTransactions]
  );

  const availableCategoryFilterValues = useMemo(() => {
    const set = new Set<string>();
    for (const c of expenseCategories) if (!c.parentId) set.add(c.name);
    for (const c of incomeCategories) if (!c.parentId) set.add(c.name);
    for (const tx of transactions) {
      if (tx.category) set.add(tx.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenseCategories, incomeCategories, transactions]);

  const availableSubcategoryFilterValues = useMemo(() => {
    const set = new Set<string>();
    const allCats = [...expenseCategories, ...incomeCategories];
    const selectedParentIds = new Set(
      txFilterCategory === 'all'
        ? allCats.filter((c) => !c.parentId).map((c) => c.id)
        : allCats
            .filter((c) => !c.parentId && c.name.toLowerCase() === txFilterCategory.toLowerCase())
            .map((c) => c.id)
    );
    for (const c of allCats) {
      if (c.parentId && (txFilterCategory === 'all' || selectedParentIds.has(c.parentId))) {
        set.add(c.name);
      }
    }
    for (const tx of transactions) {
      if (tx.subcategory && (txFilterCategory === 'all' || tx.category === txFilterCategory)) {
        set.add(tx.subcategory);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenseCategories, incomeCategories, transactions, txFilterCategory]);

  const availablePaymentFilterValues = useMemo(() => {
    const set = new Set<string>();
    for (const p of paymentMethods) set.add(p.name);
    for (const tx of transactions) {
      if (tx.paymentMethod) set.add(tx.paymentMethod);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [paymentMethods, transactions]);

  // Build query params for server-backed grouped ledger & export
  const buildLedgerQueryParams = useCallback(() => {
    const p = new URLSearchParams();
    p.set('groupBy', viewMode === 'range' ? 'day' : viewMode);
    p.set('weekStart', String(weekStart));
    if (viewMode === 'day' || viewMode === 'week') {
      p.set('date', anchorDate);
    } else if (viewMode === 'month') {
      p.set('month', selectedMonth);
    } else if (viewMode === 'range') {
      if (fromDate) p.set('fromDate', fromDate);
      if (toDate) p.set('toDate', toDate);
    }
    if (txFilterType !== 'all') p.set('txType', txFilterType);
    if (txFilterAccountId !== 'all') p.set('accountId', txFilterAccountId);
    if (txFilterCategory !== 'all') p.set('category', txFilterCategory);
    if (txFilterSubcategory !== 'all') p.set('subcategory', txFilterSubcategory);
    if (txFilterPaymentMethod !== 'all') p.set('paymentMethod', txFilterPaymentMethod);
    if (txSearch.trim()) p.set('search', txSearch.trim());
    return p;
  }, [
    viewMode,
    weekStart,
    anchorDate,
    selectedMonth,
    fromDate,
    toDate,
    txFilterType,
    txFilterAccountId,
    txFilterCategory,
    txFilterSubcategory,
    txFilterPaymentMethod,
    txSearch,
  ]);

  const loadGroupedLedger = useCallback(async () => {
    try {
      const params = buildLedgerQueryParams();
      const data = await api.get<GroupedLedgerResponse>(`/api/money/transactions/grouped?${params.toString()}`);
      setGroupedLedger(data);
    } catch {
      // Fallback safely to client list if transient error occurs
    }
  }, [buildLedgerQueryParams]);

  useEffect(() => {
    void loadGroupedLedger();
  }, [loadGroupedLedger, dataRevision]);

  const filteredTransactions = useMemo(() => {
    if (groupedLedger) {
      return groupedLedger.groups.flatMap((g) => g.transactions);
    }
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (viewMode === 'month' && !t.date.startsWith(selectedMonth)) return false;
      if (viewMode === 'day' && t.date !== anchorDate) return false;
      if (viewMode === 'range') {
        if (fromDate && t.date < fromDate) return false;
        if (toDate && t.date > toDate) return false;
      }
      if (txFilterType !== 'all' && t.txType !== txFilterType) return false;
      if (txFilterAccountId !== 'all' && t.accountId !== txFilterAccountId && t.toAccountId !== txFilterAccountId) {
        return false;
      }
      if (txFilterCategory !== 'all' && t.category !== txFilterCategory) return false;
      if (txFilterSubcategory !== 'all') {
        if (txFilterSubcategory === '__none__' && t.subcategory) return false;
        if (txFilterSubcategory !== '__none__' && (t.subcategory || '') !== txFilterSubcategory) return false;
      }
      if (txFilterPaymentMethod !== 'all' && (t.paymentMethod || '') !== txFilterPaymentMethod) return false;
      if (q) {
        const hay = `${t.title || ''} ${t.description} ${t.category} ${t.subcategory || ''} ${t.paymentMethod || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    groupedLedger,
    transactions,
    viewMode,
    anchorDate,
    selectedMonth,
    fromDate,
    toDate,
    txFilterType,
    txFilterAccountId,
    txFilterCategory,
    txFilterSubcategory,
    txFilterPaymentMethod,
    txSearch,
  ]);

  const visibleSelectedTxIds = useMemo(() => {
    const visibleSet = new Set(filteredTransactions.map((t) => t.id));
    return selectedTxIds.filter((id) => visibleSet.has(id));
  }, [filteredTransactions, selectedTxIds]);

  const hasAnyModalOpen =
    txModalMode !== 'closed' ||
    Boolean(txDetailImpact) ||
    Boolean(txDeleteTarget) ||
    bulkDeleteOpen ||
    bulkReclassifyOpen ||
    Boolean(editingAccount) ||
    Boolean(deleteAccountTarget) ||
    Boolean(historyAccount) ||
    Boolean(repayLoan) ||
    catManagerModal.open ||
    catHierarchyModal.open;

  // Keyboard Delete shortcut for Transactions selection
  useSelectionDeleteShortcut({
    enabled: area === 'transactions' && !hasAnyModalOpen,
    hasSelection: visibleSelectedTxIds.length > 0,
    containerRef: txTableContainerRef,
    onDelete: () => {
      if (visibleSelectedTxIds.length === 1) {
        const tx = filteredTransactions.find((t) => t.id === visibleSelectedTxIds[0]);
        if (tx) void openSingleDeleteConfirm(tx);
      } else if (visibleSelectedTxIds.length > 1) {
        setBulkReverseStock(false);
        setBulkDeleteOpen(true);
      }
    },
  });

  // Keyboard Delete shortcut for selected Account card
  useSelectionDeleteShortcut({
    enabled: area === 'accounts' && !hasAnyModalOpen,
    hasSelection: Boolean(selectedAccountId),
    containerRef: accountsGridRef,
    onDelete: () => {
      const acc = accounts.find((a) => a.id === selectedAccountId);
      if (acc) setDeleteAccountTarget(acc);
    },
  });

  const expenseBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of monthTransactions) {
      if (tx.txType !== 'expense') continue;
      map.set(tx.category || 'Uncategorized', (map.get(tx.category || 'Uncategorized') || 0) + tx.amountPaise);
    }
    return Array.from(map.entries())
      .map(([name, paise]) => ({ name, value: paise / 100, paise }))
      .sort((a, b) => b.paise - a.paise);
  }, [monthTransactions]);

  const sixMonthTrend = useMemo(() => {
    const [yr, mo] = selectedMonth.split('-').map(Number);
    const months: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(yr, (mo || 1) - 1 - i, 1);
      months.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
    }
    return months.map((m) => {
      let inc = 0;
      let exp = 0;
      for (const tx of transactions) {
        if (!tx.date.startsWith(m)) continue;
        if (tx.txType === 'income') inc += tx.amountPaise;
        else if (tx.txType === 'expense') exp += tx.amountPaise;
      }
      return { month: m, Income: inc / 100, Expenses: exp / 100 };
    });
  }, [transactions, selectedMonth]);

  // Cross-currency detection in Tx modal
  const fromAccCurrency = txAccountId ? accountById.get(txAccountId)?.currency || preferences.currency : preferences.currency;
  const toAccCurrency = txToAccountId ? accountById.get(txToAccountId)?.currency || preferences.currency : preferences.currency;
  const isCrossCurrencyTransfer =
    txType === 'transfer' && Boolean(txAccountId) && Boolean(txToAccountId) && fromAccCurrency !== toAccCurrency;

  const openCreateTxModal = () => {
    const defaultExp = expenseCategories.find((c) => !c.parentId) || expenseCategories[0];
    setTxModalMode('create');
    setTxEditingSource(null);
    setTxType('expense');
    setTxTitle('');
    setTxAmount('');
    setTxDate(viewMode === 'day' ? anchorDate : todayLocalDate());
    setTxAccountId(activeAccounts[0]?.id || '');
    setTxToAccountId('');
    setTxCategoryId(defaultExp?.id || null);
    setTxCategory(defaultExp?.name || 'General');
    setTxSubcategoryId(null);
    setTxSubcategory('');
    setTxExpenseNature('');
    setTxTagsText('');
    setTxPaymentMethod(paymentMethods[0]?.name || '');
    setTxDesc('');
    setTxProjectId('');
    setTxConvertedAmount('');
    setTxExchangeRate('');
    setTxAdjustInventoryStock(false);
  };

  const openEditOrDuplicateTxModal = (tx: FinancialTransaction, mode: 'edit' | 'duplicate') => {
    const baseType: 'expense' | 'income' | 'transfer' =
      tx.txType === 'income' ? 'income' : tx.txType === 'transfer' ? 'transfer' : 'expense';
    setTxModalMode(mode);
    setTxEditingSource(tx);
    setTxType(baseType);
    setTxTitle(tx.title || '');
    setTxAmount((tx.amountPaise / 100).toFixed(2));
    setTxDate(mode === 'duplicate' ? todayLocalDate() : tx.date);
    setTxAccountId(tx.accountId || '');
    setTxToAccountId(tx.toAccountId || '');
    setTxCategoryId(tx.categoryId || null);
    setTxCategory(tx.category || (baseType === 'income' ? 'Other Income' : 'General'));
    setTxSubcategoryId(tx.subcategoryId || null);
    setTxSubcategory(tx.subcategory || '');
    setTxExpenseNature(tx.expenseNature || '');
    setTxTagsText((tx.tags || []).join(', '));
    setTxPaymentMethod(tx.paymentMethod || '');
    setTxDesc(tx.description || '');
    setTxProjectId(tx.projectId || '');
    setTxConvertedAmount(
      tx.convertedAmountPaise !== null && tx.convertedAmountPaise !== undefined
        ? (tx.convertedAmountPaise / 100).toFixed(2)
        : ''
    );
    setTxExchangeRate(tx.exchangeRate || '');
    setTxAdjustInventoryStock(false);
  };

  const saveTransactionCore = async () => {
    const amountPaise = rupeesToPaise(txAmount);
    if (amountPaise <= 0) {
      toast('Enter an amount greater than zero', 'warning');
      return;
    }

    const activeCatList = txType === 'income' ? incomeCategories : expenseCategories;
    const matchedCat =
      (txCategoryId ? activeCatList.find((c) => c.id === txCategoryId) : null) ||
      activeCatList.find((c) => !c.parentId && c.name === txCategory);
    const matchedPm = paymentMethods.find((p) => p.name === txPaymentMethod);
    const parsedTags = txTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: Record<string, unknown> = {
      txType,
      date: txDate,
      amountPaise,
      accountId: txAccountId || null,
      toAccountId: txType === 'transfer' ? txToAccountId || null : null,
      category: txType === 'transfer' ? 'Transfer' : matchedCat?.name || txCategory.trim() || 'Uncategorized',
      categoryId: txType === 'transfer' ? null : matchedCat?.id ?? txCategoryId ?? null,
      subcategory: txType === 'transfer' ? '' : txSubcategory.trim(),
      subcategoryId: txType === 'transfer' ? null : txSubcategoryId ?? null,
      expenseNature: txType === 'expense' ? txExpenseNature.trim() : '',
      tags: parsedTags,
      paymentMethod: txPaymentMethod.trim(),
      paymentMethodId: matchedPm?.id ?? null,
      title: txTitle.trim(),
      description: txDesc.replace(/\r\n?/g, '\n'),
      projectId: txType === 'expense' && txProjectId ? txProjectId : null,
    };

    if (isCrossCurrencyTransfer) {
      const convPaise = rupeesToPaise(txConvertedAmount);
      if (convPaise <= 0) {
        toast(`Enter explicit converted amount in ${toAccCurrency}`, 'warning');
        return;
      }
      payload.convertedAmountPaise = convPaise;
      payload.exchangeRate = txExchangeRate.trim() || null;
    }

    try {
      if (txModalMode === 'edit' && txEditingSource) {
        if (txEditingSource.inventoryItemId) {
          payload.adjustInventoryStock = txAdjustInventoryStock;
        }
        await api.put(`/api/money/transactions/${encodeURIComponent(txEditingSource.id)}`, payload);
        toast('Transaction updated', 'success');
      } else if (txModalMode === 'duplicate' && txEditingSource) {
        await api.post(`/api/money/transactions/${encodeURIComponent(txEditingSource.id)}/duplicate`, payload);
        toast('Transaction duplicated with new ID', 'success');
      } else {
        await api.post('/api/money/transactions', payload);
        toast('Transaction recorded', 'success');
      }
      setTxModalMode('closed');
      setTxEditingSource(null);
      await loadData();
      bumpDataRevision();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Transaction save failed', 'error');
    }
  };

  const handleSaveTransactionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveTransactionCore();
  };

  const handleExportLedger = async (format: 'csv' | 'json') => {
    try {
      const params = buildLedgerQueryParams();
      params.set('format', format);
      await downloadAuthorizedFile(
        `/api/money/export?${params.toString()}`,
        `procurator-money-${todayLocalDate()}.${format}`
      );
      toast(`Exported ledger as ${format.toUpperCase()}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  const handleSwitchViewMode = (mode: MoneyViewMode) => {
    setViewMode(mode);
    void updatePreferences({
      moneyPreferences: {
        defaultView: mode,
        weekStart,
        showTransfersInTotals: false,
      },
    });
  };

  const handleChangeWeekStart = (ws: number) => {
    setWeekStart(ws);
    void updatePreferences({
      moneyPreferences: {
        defaultView: viewMode,
        weekStart: ws,
        showTransfersInTotals: false,
      },
    });
  };

  const handleStepPeriod = (direction: -1 | 1) => {
    if (viewMode === 'day') {
      setAnchorDate((d) => shiftIsoDaysLocal(d, direction));
    } else if (viewMode === 'week') {
      setAnchorDate((d) => shiftIsoDaysLocal(d, direction * 7));
    } else if (viewMode === 'month') {
      setSelectedMonth((m) => shiftMonthYmLocal(m, direction));
    }
  };

  const handleJumpToday = () => {
    const t = todayLocalDate();
    setAnchorDate(t);
    setSelectedMonth(t.slice(0, 7));
  };

  const handleOpenBulkReclassify = () => {
    const selected = filteredTransactions.filter((t) => visibleSelectedTxIds.includes(t.id));
    const hasNonCat = selected.some((t) => t.txType !== 'expense' && t.txType !== 'income');
    if (hasNonCat) {
      toast('Select only expense or income transactions to reclassify', 'warning');
      return;
    }
    const scopes = new Set(selected.map((t) => t.txType));
    if (scopes.size > 1) {
      toast('Bulk reclassify requires all selected transactions to be either expenses or income', 'warning');
      return;
    }
    const sc = selected[0]?.txType === 'income' ? 'income' : 'expense';
    const firstParent = (sc === 'income' ? incomeCategories : expenseCategories).find((c) => !c.parentId);
    setBulkReclassifyScope(sc);
    setBulkCatId(firstParent?.id || null);
    setBulkCatName(firstParent?.name || '');
    setBulkSubId(null);
    setBulkSubName('');
    setBulkReclassifyOpen(true);
  };

  const handleConfirmBulkReclassify = async () => {
    if (visibleSelectedTxIds.length === 0 || (!bulkCatId && !bulkCatName)) return;
    try {
      const res = await api.post<{ updatedCount: number }>('/api/money/transactions/bulk-reclassify', {
        ids: visibleSelectedTxIds,
        categoryId: bulkCatId,
        category: bulkCatName,
        subcategoryId: bulkSubId,
        subcategory: bulkSubName,
      });
      setBulkReclassifyOpen(false);
      setSelectedTxIds([]);
      await loadData();
      bumpDataRevision();
      toast(`Reclassified ${res.updatedCount} transaction(s)`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Bulk reclassify failed', 'error');
    }
  };

  const openTransactionDetails = async (tx: FinancialTransaction) => {
    try {
      const impact = await api.get<TransactionImpact>(`/api/money/transactions/${encodeURIComponent(tx.id)}/impact`);
      setTxDetailImpact(impact);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load transaction details', 'error');
    }
  };

  const openSingleDeleteConfirm = async (tx: FinancialTransaction) => {
    setTxDeleteTarget(tx);
    setTxDeleteImpact(null);
    setTxDeleteReverseStock(false);
    try {
      const impact = await api.get<TransactionImpact>(`/api/money/transactions/${encodeURIComponent(tx.id)}/impact`);
      setTxDeleteImpact(impact);
    } catch {
      // Fallback: modal still shows tx basics
    }
  };

  const handleConfirmSingleDelete = async () => {
    if (!txDeleteTarget) return;
    try {
      const res = await api.del<{ deleted: boolean; batchId?: string }>(
        `/api/money/transactions/${encodeURIComponent(txDeleteTarget.id)}`,
        { reverseStock: txDeleteReverseStock }
      );
      setTxDeleteTarget(null);
      setTxDeleteImpact(null);
      setSelectedTxIds((prev) => prev.filter((id) => id !== txDeleteTarget.id));
      await loadData();
      bumpDataRevision();
      toast(
        'Transaction moved to Recycle Bin',
        'info',
        res.batchId ? { batchId: res.batchId } : undefined
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const selectedBulkHasInventory = useMemo(() => {
    const idSet = new Set(visibleSelectedTxIds);
    return filteredTransactions.some((t) => idSet.has(t.id) && Boolean(t.inventoryItemId));
  }, [filteredTransactions, visibleSelectedTxIds]);

  const handleConfirmBulkDelete = async () => {
    if (visibleSelectedTxIds.length === 0) return;
    try {
      const res = await api.post<{ deletedCount: number; batchId?: string }>('/api/money/transactions/bulk-delete', {
        ids: visibleSelectedTxIds,
        reverseStock: bulkReverseStock,
      });
      setBulkDeleteOpen(false);
      setSelectedTxIds([]);
      await loadData();
      bumpDataRevision();
      toast(
        `Moved ${res.deletedCount} transaction(s) to Recycle Bin`,
        'info',
        res.batchId ? { batchId: res.batchId } : undefined
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Bulk delete failed (no partial changes committed)', 'error');
    }
  };

  // Accessible keyboard dialog hooks (LIFO stack, focus trap, single-flight, safe Cancel default on bulk delete)
  const txModalDialog = useAccessibleDialog({
    open: txModalMode !== 'closed',
    onConfirm: saveTransactionCore,
    onCancel: () => setTxModalMode('closed'),
    enterConfirms: false,
    allowCtrlEnterSubmit: true,
    initialFocus: 'auto',
    ariaLabel: txModalMode === 'edit' ? 'Edit Transaction' : 'Record Transaction',
  });
  const txDetailDialog = useAccessibleDialog({
    open: Boolean(txDetailImpact),
    onCancel: () => setTxDetailImpact(null),
    enterConfirms: false,
    initialFocus: 'auto',
    ariaLabel: 'Transaction Details',
  });
  const singleDeleteDialog = useAccessibleDialog({
    open: Boolean(txDeleteTarget),
    onConfirm: handleConfirmSingleDelete,
    onCancel: () => setTxDeleteTarget(null),
    enterConfirms: Boolean(preferences.confirmEnterForReversibleDelete),
    initialFocus: 'cancel',
    ariaLabel: 'Delete Transaction',
  });
  const bulkDeleteDialog = useAccessibleDialog({
    open: bulkDeleteOpen,
    onConfirm: handleConfirmBulkDelete,
    onCancel: () => setBulkDeleteOpen(false),
    enterConfirms: false,
    initialFocus: 'cancel',
    ariaLabel: 'Bulk Delete Transactions',
  });
  const bulkReclassifyDialog = useAccessibleDialog({
    open: bulkReclassifyOpen,
    onConfirm: handleConfirmBulkReclassify,
    onCancel: () => setBulkReclassifyOpen(false),
    enterConfirms: false,
    allowCtrlEnterSubmit: true,
    initialFocus: 'auto',
    ariaLabel: 'Reclassify Transactions',
  });

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    try {
      await api.post('/api/money/accounts', {
        name: accName.trim(),
        accountType: accType,
        currency: accCurrency.trim().toUpperCase() || preferences.currency || 'INR',
        openingBalancePaise: rupeesToPaise(accOpening || 0),
        openingDate: todayLocalDate(),
        notes: accNotes.trim(),
      });
      setAccName('');
      setAccOpening('0');
      setAccNotes('');
      await loadData();
      bumpDataRevision();
      toast('Account added', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create account', 'error');
    }
  };

  const openEditAccount = (acc: AccountWithBalance) => {
    setEditingAccount(acc);
    setEditAccName(acc.name);
    setEditAccType(acc.accountType);
    setEditAccCurrency(acc.currency || 'INR');
    setEditAccOpening((acc.openingBalancePaise / 100).toFixed(2));
    setEditAccOpeningDate(acc.openingDate);
    setEditAccNotes(acc.notes || '');
  };

  const handleSaveEditAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || !editAccName.trim()) return;
    try {
      const payload: Record<string, unknown> = {
        name: editAccName.trim(),
        accountType: editAccType,
        openingBalancePaise: rupeesToPaise(editAccOpening || 0),
        openingDate: editAccOpeningDate,
        notes: editAccNotes.trim(),
      };
      if ((editingAccount.transactionCount || 0) === 0) {
        payload.currency = editAccCurrency.trim().toUpperCase() || 'INR';
      }
      await api.put(`/api/money/accounts/${encodeURIComponent(editingAccount.id)}`, payload);
      setEditingAccount(null);
      await loadData();
      bumpDataRevision();
      toast('Account updated', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update account', 'error');
    }
  };

  const openAccountHistory = async (acc: AccountWithBalance) => {
    try {
      const txs = await api.get<FinancialTransaction[]>(
        `/api/money/accounts/${encodeURIComponent(acc.id)}/transactions`
      );
      setHistoryAccount({ account: acc, transactions: txs });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load account history', 'error');
    }
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const principalPaise = rupeesToPaise(loanAmount);
    if (!loanPerson.trim() || principalPaise <= 0) return;
    try {
      await api.post('/api/money/loans', {
        person: loanPerson.trim(),
        direction: loanDir,
        principalPaise,
        date: todayLocalDate(),
        dueDate: loanDueDate || null,
        accountId: loanAccountId || null,
        notes: loanNotes.trim(),
      });
      setLoanPerson('');
      setLoanAmount('');
      setLoanDueDate('');
      setLoanNotes('');
      await loadData();
      bumpDataRevision();
      toast('Loan record saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create loan', 'error');
    }
  };

  const handleRepaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayLoan) return;
    const paise = rupeesToPaise(repayAmount);
    try {
      await api.post(`/api/money/loans/${repayLoan.id}/repay`, {
        amountPaise: paise,
        accountId: repayAccountId || null,
        note: repayNote.trim(),
        date: todayLocalDate(),
      });
      setRepayLoan(null);
      setRepayAmount('');
      setRepayNote('');
      await loadData();
      bumpDataRevision();
      toast('Repayment recorded', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Repayment failed', 'error');
    }
  };

  const handleCreateSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountPaise = rupeesToPaise(subAmount);
    if (!subName.trim() || amountPaise <= 0) return;
    try {
      await api.post('/api/money/subscriptions', {
        name: subName.trim(),
        amountPaise,
        recurrence: subRecurrence,
        nextRenewalDate: subNextDate,
        accountId: subAccountId || null,
        category: subCategory || 'Subscription',
      });
      setSubName('');
      setSubAmount('');
      await loadData();
      bumpDataRevision();
      toast('Subscription saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add subscription', 'error');
    }
  };

  const allVisibleSelected =
    filteredTransactions.length > 0 && visibleSelectedTxIds.length === filteredTransactions.length;

  const toggleSelectAllTx = () => {
    if (allVisibleSelected) {
      setSelectedTxIds([]);
    } else {
      setSelectedTxIds(filteredTransactions.map((t) => t.id));
    }
  };

  const toggleSelectOneTx = (id: string) => {
    setSelectedTxIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="p-5 max-w-[1400px] mx-auto space-y-5">
      {/* Header + Month Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-semibold tracking-tight" style={{ color: 'var(--pr-heading)' }}>
            Money Manager
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
            Exact minor-unit local ledger across accounts, transactions, borrowed &amp; lent, subscriptions, and analytics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => {
              setSelectedMonth(e.target.value);
              setViewMode('month');
            }}
            className="pr-input text-xs font-mono-tabular"
          />
          <button
            onClick={() => setCatHierarchyModal({ open: true, scope: 'expense' })}
            className="pr-btn text-xs"
          >
            <FolderTree size={13} /> Categories &amp; Subcategories
          </button>
          <button onClick={openCreateTxModal} className="pr-btn pr-btn-primary text-xs">
            <Plus size={14} /> Record Transaction
          </button>
        </div>
      </div>

      {/* 3 Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="pr-panel p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
            Available Balance
          </div>
          <div className="text-2xl font-mono-tabular font-semibold mt-1.5 tracking-tight" style={{ color: 'var(--pr-heading)' }}>
            {formatCurrency(availableBalancePaise, preferences.currency)}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
            Across {activeAccounts.length} active account{activeAccounts.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="pr-panel p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
            Monthly Income ({selectedMonth})
          </div>
          <div className="text-2xl font-mono-tabular font-semibold mt-1.5 tracking-tight" style={{ color: 'var(--pr-success)' }}>
            {formatCurrency(monthlyIncomePaise, preferences.currency)}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
            Excludes internal transfers &amp; loans
          </div>
        </div>

        <div className="pr-panel p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--pr-text-secondary)' }}>
            Monthly Expenses ({selectedMonth})
          </div>
          <div className="text-2xl font-mono-tabular font-semibold mt-1.5 tracking-tight" style={{ color: 'var(--pr-error)' }}>
            {formatCurrency(monthlyExpensesPaise, preferences.currency)}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--pr-text-secondary)' }}>
            Includes linked Project &amp; Component purchases
          </div>
        </div>
      </div>

      {/* EXACTLY 5 Area Tabs (NO Budget, NO Savings) */}
      <div className="pr-segmented flex-wrap">
        {(
          [
            ['transactions', 'Transactions', Receipt],
            ['accounts', 'Accounts', Building2],
            ['loans', 'Borrowed & Lent', HandCoins],
            ['subscriptions', 'Subscriptions', CalendarClock],
            ['analytics', 'Analytics', PieChartIcon],
          ] as Array<[MoneyArea, string, React.FC<{ size?: number }>]>
        ).map(([id, label, Icon]) => {
          const active = area === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setArea(id);
                navigate('money-manager', { params: { area: id }, label });
              }}
              data-active={active}
              className="pr-segmented-btn flex items-center gap-1.5"
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* AREA 1: TRANSACTIONS */}
      {area === 'transactions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-3">
            {/* Day / Week / Month / All / Range Selector + Navigation + Export */}
            <div className="pr-panel p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="pr-segmented flex-wrap">
                  {(
                    [
                      ['day', 'Day'],
                      ['week', 'Week'],
                      ['month', 'Month'],
                      ['all', 'All'],
                      ['range', 'Range'],
                    ] as Array<[MoneyViewMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      data-active={viewMode === mode}
                      onClick={() => handleSwitchViewMode(mode)}
                      className="pr-segmented-btn text-xs"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(viewMode === 'day' || viewMode === 'week' || viewMode === 'month') && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStepPeriod(-1)}
                        className="pr-btn p-1.5"
                        title="Previous period"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={handleJumpToday}
                        className="pr-btn text-xs px-2.5 py-1"
                      >
                        {viewMode === 'day' ? 'Today' : viewMode === 'week' ? 'This Week' : 'This Month'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStepPeriod(1)}
                        className="pr-btn p-1.5"
                        title="Next period"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </>
                  )}
                  {viewMode === 'day' && (
                    <input
                      type="date"
                      value={anchorDate}
                      onChange={(e) => setAnchorDate(e.target.value)}
                      className="pr-input text-xs font-mono-tabular"
                    />
                  )}
                  {viewMode === 'week' && (
                    <>
                      <input
                        type="date"
                        value={anchorDate}
                        onChange={(e) => setAnchorDate(e.target.value)}
                        className="pr-input text-xs font-mono-tabular"
                        title="Anchor date for week"
                      />
                      <select
                        value={weekStart}
                        onChange={(e) => handleChangeWeekStart(Number(e.target.value))}
                        className="pr-input text-xs"
                        title="Week start day"
                      >
                        <option value={1}>Week: Mon–Sun</option>
                        <option value={0}>Week: Sun–Sat</option>
                        <option value={6}>Week: Sat–Fri</option>
                      </select>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleExportLedger('csv')}
                    className="pr-btn text-xs px-2.5 py-1"
                    title="Export filtered ledger to CSV (RFC 4180 multiline-safe)"
                  >
                    <Download size={12} /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportLedger('json')}
                    className="pr-btn text-xs px-2.5 py-1"
                    title="Export filtered ledger to JSON"
                  >
                    <Download size={12} /> JSON
                  </button>
                </div>
              </div>

              {/* Search & Multi-Faceted Filter Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  placeholder="Search title, multiline notes, category, subcategory, tags..."
                  className="pr-input text-xs flex-1 min-w-[200px]"
                />
                <select
                  value={txFilterType}
                  onChange={(e) => setTxFilterType(e.target.value)}
                  className="pr-input text-xs"
                >
                  <option value="all">All Types</option>
                  <option value="expense">Expenses</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfers</option>
                  <option value="loan_disburse">Loan Disbursements</option>
                  <option value="loan_repay">Loan Repayments</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {viewMode === 'range' && (
                  <>
                    <input
                      type="date"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="pr-input text-xs"
                    />
                    <span className="text-xs" style={{ color: 'var(--pr-text-secondary)' }}>to</span>
                    <input
                      type="date"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="pr-input text-xs"
                    />
                  </>
                )}
                <select
                  value={txFilterAccountId}
                  onChange={(e) => setTxFilterAccountId(e.target.value)}
                  className="pr-input text-xs"
                >
                  <option value="all">All Accounts (incl. Archived)</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}{a.archived ? ' (Archived)' : ''}
                    </option>
                  ))}
                </select>
                <select
                  value={txFilterCategory}
                  onChange={(e) => {
                    setTxFilterCategory(e.target.value);
                    setTxFilterSubcategory('all');
                  }}
                  className="pr-input text-xs"
                >
                  <option value="all">All Categories</option>
                  {availableCategoryFilterValues.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={txFilterSubcategory}
                  onChange={(e) => setTxFilterSubcategory(e.target.value)}
                  className="pr-input text-xs"
                >
                  <option value="all">All Subcategories</option>
                  <option value="__none__">No Subcategory</option>
                  {availableSubcategoryFilterValues.map((sc) => (
                    <option key={sc} value={sc}>
                      {sc}
                    </option>
                  ))}
                </select>
                <select
                  value={txFilterPaymentMethod}
                  onChange={(e) => setTxFilterPaymentMethod(e.target.value)}
                  className="pr-input text-xs"
                >
                  <option value="all">All Payment Methods</option>
                  {availablePaymentFilterValues.map((pm) => (
                    <option key={pm} value={pm}>
                      {pm}
                    </option>
                  ))}
                </select>
              </div>

              {/* Active Window Summary Strip (Authoritative Full-Range Paise Totals) */}
              {groupedLedger && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-[11px]"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      {groupedLedger.window.label}
                    </span>
                    <span style={{ color: 'var(--pr-text-secondary)' }}>
                      {groupedLedger.summary.transactionCount} tx
                    </span>
                    <span className="font-mono" style={{ color: 'var(--pr-success)' }}>
                      +{formatCurrency(groupedLedger.summary.totalIncomePaise, preferences.currency)}
                    </span>
                    <span className="font-mono" style={{ color: 'var(--pr-error)' }}>
                      -{formatCurrency(groupedLedger.summary.totalExpensePaise, preferences.currency)}
                    </span>
                    <span className="font-mono font-semibold" style={{ color: 'var(--pr-heading)' }}>
                      Net {formatCurrency(groupedLedger.summary.netPaise, preferences.currency)}
                    </span>
                    {groupedLedger.summary.averageDailyExpensePaise > 0 && (
                      <span style={{ color: 'var(--pr-text-secondary)' }}>
                        Avg/day: {formatCurrency(groupedLedger.summary.averageDailyExpensePaise, preferences.currency)}
                      </span>
                    )}
                    {groupedLedger.summary.previousPeriod && (
                      <span style={{ color: 'var(--pr-text-secondary)' }}>
                        Prev exp: {formatCurrency(groupedLedger.summary.previousPeriod.totalExpensePaise, preferences.currency)}
                      </span>
                    )}
                  </div>
                  {groupedLedger.groups.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCollapsedGroups({})}
                        className="hover:underline"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        Expand all
                      </button>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next: Record<string, boolean> = {};
                          for (const g of groupedLedger.groups) next[g.key] = true;
                          setCollapsedGroups(next);
                        }}
                        className="hover:underline"
                        style={{ color: 'var(--pr-link)' }}
                      >
                        Collapse all
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Bulk Selection Toolbar */}
              {visibleSelectedTxIds.length > 0 && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border text-xs"
                  style={{
                    backgroundColor: 'var(--pr-accent-subtle-bg)',
                    borderColor: 'var(--pr-accent-border)',
                  }}
                >
                  <span className="font-medium" style={{ color: 'var(--pr-heading)' }}>
                    {visibleSelectedTxIds.length} transaction{visibleSelectedTxIds.length === 1 ? '' : 's'} selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => setSelectedTxIds([])} className="pr-btn text-[11px] py-1 px-2">
                      Clear
                    </button>
                    <button
                      onClick={handleOpenBulkReclassify}
                      className="pr-btn text-[11px] py-1 px-2.5"
                    >
                      <Tag size={12} /> Reclassify
                    </button>
                    <button
                      onClick={() => {
                        if (visibleSelectedTxIds.length === 1) {
                          const one = filteredTransactions.find((t) => t.id === visibleSelectedTxIds[0]);
                          if (one) void openSingleDeleteConfirm(one);
                        } else {
                          setBulkReverseStock(false);
                          setBulkDeleteOpen(true);
                        }
                      }}
                      className="pr-btn text-[11px] py-1 px-2.5 font-semibold"
                      style={{ color: 'var(--pr-error)' }}
                    >
                      <Trash2 size={12} /> Delete Selected ({visibleSelectedTxIds.length})
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div
              ref={txTableContainerRef}
              tabIndex={0}
              className="space-y-3 outline-none"
            >
              {(!groupedLedger || groupedLedger.groups.length === 0) ? (
                <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                  No matching transactions found for this period.
                </div>
              ) : (
                groupedLedger.groups.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.key]);
                  return (
                    <div key={group.key} className="pr-panel overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                        }
                        className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b text-left hover:opacity-90"
                        style={{
                          borderColor: isCollapsed ? 'transparent' : 'var(--pr-border)',
                          backgroundColor: 'var(--pr-panel-alt-bg)',
                        }}
                      >
                        <div className="flex items-center gap-2">
                          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                          <span className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                            {group.label}
                          </span>
                          <span className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                            ({group.count})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                          {group.incomePaise > 0 && (
                            <span style={{ color: 'var(--pr-success)' }}>
                              +{formatCurrency(group.incomePaise, preferences.currency)}
                            </span>
                          )}
                          {group.expensePaise > 0 && (
                            <span style={{ color: 'var(--pr-error)' }}>
                              -{formatCurrency(group.expensePaise, preferences.currency)}
                            </span>
                          )}
                          <span className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                            Net {formatCurrency(group.netPaise, preferences.currency)}
                          </span>
                        </div>
                      </button>

                      {/* Daily Breakdown Strip for Week / Month Groups */}
                      {!isCollapsed && (viewMode === 'week' || viewMode === 'month') && group.dailyBreakdown.length > 1 && (
                        <div
                          className="px-3.5 py-2 border-b flex flex-wrap gap-1.5"
                          style={{ borderColor: 'var(--pr-border)' }}
                        >
                          {group.dailyBreakdown.map((d) => (
                            <button
                              key={d.date}
                              type="button"
                              onClick={() => {
                                setAnchorDate(d.date);
                                handleSwitchViewMode('day');
                              }}
                              className="px-2 py-0.5 rounded border text-[10px] font-mono hover:opacity-80"
                              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                              title={`Inspect ${d.label}`}
                            >
                              {d.date.slice(5)}: -{formatCurrency(d.expensePaise, preferences.currency)}
                              {d.incomePaise > 0 ? ` / +${formatCurrency(d.incomePaise, preferences.currency)}` : ''}
                            </button>
                          ))}
                        </div>
                      )}

                      {!isCollapsed && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                                <th className="p-2.5 w-8">
                                  <button
                                    type="button"
                                    onClick={toggleSelectAllTx}
                                    aria-label={allVisibleSelected ? 'Deselect all transactions' : 'Select all transactions'}
                                  >
                                    {allVisibleSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                                  </button>
                                </th>
                                <th className="p-2.5">Date</th>
                                <th className="p-2.5">Transaction &amp; Notes</th>
                                <th className="p-2.5">Account</th>
                                <th className="p-2.5">Method</th>
                                <th className="p-2.5 text-right">Amount</th>
                                <th className="p-2.5 w-9"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.transactions.map((tx) => {
                                const isSelected = visibleSelectedTxIds.includes(tx.id);
                                const isPos = tx.txType === 'income' || (tx.txType.startsWith('loan_') && tx.amountPaise > 0);
                                const isTransfer = tx.txType === 'transfer';
                                const txAcc = tx.accountId ? accountById.get(tx.accountId) : null;
                                const txCurr = tx.currency || txAcc?.currency || preferences.currency;
                                const toAcc = tx.toAccountId ? accountById.get(tx.toAccountId) : null;
                                const displayTitle =
                                  tx.title?.trim() ||
                                  (tx.description ? tx.description.split('\n')[0].slice(0, 90) : '') ||
                                  tx.category;
                                const hasDetailedDesc =
                                  Boolean(tx.description?.trim()) &&
                                  (Boolean(tx.title?.trim()) || tx.description.includes('\n') || tx.description.length > 90);
                                const descLines = tx.description ? tx.description.split('\n') : [];
                                const isLongDesc = descLines.length > 3 || (tx.description?.length || 0) > 180;
                                const isExpanded = Boolean(expandedDescIds[tx.id]);
                                return (
                                  <tr
                                    key={tx.id}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      if (!isSelected) setSelectedTxIds([tx.id]);
                                      setTxRowMenu({
                                        tx,
                                        x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                                        y: Math.min(window.innerHeight - 210, Math.max(8, e.clientY)),
                                      });
                                    }}
                                    className="border-b last:border-b-0 transition-colors align-top"
                                    style={{
                                      borderColor: 'var(--pr-border)',
                                      backgroundColor: isSelected ? 'var(--pr-accent-subtle-bg)' : 'transparent',
                                    }}
                                  >
                                    <td className="p-2.5">
                                      <button
                                        type="button"
                                        onClick={() => toggleSelectOneTx(tx.id)}
                                        aria-label={`Select ${displayTitle}`}
                                      >
                                        {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                                      </button>
                                    </td>
                                    <td className="p-2.5 font-mono whitespace-nowrap">{tx.date}</td>
                                    <td className="p-2.5 min-w-[220px]">
                                      <div className="font-medium flex flex-wrap items-center gap-1.5" style={{ color: 'var(--pr-heading)' }}>
                                        <button
                                          type="button"
                                          onClick={() => void openTransactionDetails(tx)}
                                          className="text-left hover:underline"
                                        >
                                          {displayTitle}
                                        </button>
                                        {tx.expenseNature && (
                                          <span
                                            className="text-[10px] px-1.5 py-0.5 rounded border"
                                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                                          >
                                            {tx.expenseNature}
                                          </span>
                                        )}
                                        {tx.projectId && (
                                          <span
                                            className="text-[10px] px-1.5 py-0.5 rounded border"
                                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-accent)' }}
                                          >
                                            Project
                                          </span>
                                        )}
                                        {tx.inventoryItemId && (
                                          <span
                                            className="text-[10px] px-1.5 py-0.5 rounded border"
                                            style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-warning)' }}
                                          >
                                            Inventory
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] mt-0.5 flex flex-wrap items-center gap-1" style={{ color: 'var(--pr-text-secondary)' }}>
                                        <span>{tx.category}</span>
                                        {tx.subcategory && (
                                          <>
                                            <span>›</span>
                                            <span style={{ color: 'var(--pr-accent)' }}>{tx.subcategory}</span>
                                          </>
                                        )}
                                        {tx.txType === 'transfer' && tx.toAccountId && (
                                          <span>· → {accountNameMap.get(tx.toAccountId) || 'Account'}</span>
                                        )}
                                        {(tx.tags || []).map((tag) => (
                                          <span
                                            key={tag}
                                            className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--pr-border)] bg-[var(--pr-panel-alt-bg)] text-[var(--pr-text-primary)]"
                                          >
                                            #{tag}
                                          </span>
                                        ))}
                                      </div>
                                      {hasDetailedDesc && (
                                        <div className="mt-1">
                                          <div
                                            className={`text-[11px] whitespace-pre-wrap break-words ${isExpanded ? '' : 'line-clamp-3'}`}
                                            style={{ color: 'var(--pr-text-secondary)' }}
                                          >
                                            {tx.description}
                                          </div>
                                          {isLongDesc && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedDescIds((prev) => ({
                                                  ...prev,
                                                  [tx.id]: !prev[tx.id],
                                                }))
                                              }
                                              className="text-[10px] mt-0.5 hover:underline"
                                              style={{ color: 'var(--pr-link)' }}
                                            >
                                              {isExpanded ? 'Show less' : 'Show more'}
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                    <td className="p-2.5 whitespace-nowrap" style={{ color: 'var(--pr-text-secondary)' }}>
                                      {txAcc ? `${txAcc.name}${txAcc.archived ? ' (Archived)' : ''}` : '—'}
                                    </td>
                                    <td className="p-2.5 whitespace-nowrap" style={{ color: 'var(--pr-text-secondary)' }}>
                                      {tx.paymentMethod || '—'}
                                    </td>
                                    <td
                                      className="p-2.5 text-right font-mono font-medium whitespace-nowrap"
                                      style={{
                                        color: isTransfer
                                          ? 'var(--pr-accent)'
                                          : isPos
                                          ? 'var(--pr-success)'
                                          : 'var(--pr-error)',
                                      }}
                                    >
                                      {isTransfer ? '' : isPos ? '+' : '-'}
                                      {formatCurrency(Math.abs(tx.amountPaise), txCurr)}
                                      {isTransfer && tx.convertedAmountPaise && toAcc && toAcc.currency !== txCurr && (
                                        <div className="text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                                          → {formatCurrency(tx.convertedAmountPaise, toAcc.currency)}
                                        </div>
                                      )}
                                    </td>
                                    <td className="p-2.5 text-right">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                          setTxRowMenu({
                                            tx,
                                            x: Math.min(window.innerWidth - 190, Math.max(8, rect.right - 180)),
                                            y: Math.min(window.innerHeight - 210, Math.max(8, rect.bottom + 4)),
                                          });
                                        }}
                                        className="p-1 rounded hover:opacity-80"
                                        aria-label={`Actions for ${displayTitle}`}
                                      >
                                        <MoreVertical size={14} />
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Period Expense Breakdown Panel (Parent + Nested Subcategories) */}
          <div className="pr-panel p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Expense Breakdown ({groupedLedger?.window.label || selectedMonth})
              </h3>
              <button
                onClick={() => setCatManagerModal({ open: true, scope: 'payment_method' })}
                className="text-[11px] hover:underline"
                style={{ color: 'var(--pr-link)' }}
              >
                Payment Methods
              </button>
            </div>
            {(() => {
              const expCats = (groupedLedger?.summary.categoryBreakdown || []).filter(
                (c) => c.txType === 'expense'
              );
              const totalExp = groupedLedger?.summary.totalExpensePaise || 0;
              if (expCats.length === 0) {
                return (
                  <div className="py-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                    No expenses in this period.
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  {expCats.map((row) => {
                    const pct = totalExp > 0 ? Math.round((row.totalPaise / totalExp) * 100) : 0;
                    return (
                      <div key={row.id || row.name} className="space-y-1">
                        <div className="flex justify-between text-xs font-medium">
                          <span>{row.name}</span>
                          <span className="font-mono">
                            {formatCurrency(row.totalPaise, preferences.currency)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded overflow-hidden" style={{ backgroundColor: 'var(--pr-progress-track)' }}>
                          <div
                            className="h-full"
                            style={{ width: `${pct}%`, backgroundColor: 'var(--pr-progress-fill)' }}
                          />
                        </div>
                        {row.subcategories.length > 0 && (
                          <div className="pl-3 pt-0.5 space-y-0.5">
                            {row.subcategories.map((sub) => (
                              <div
                                key={sub.id || sub.name}
                                className="flex justify-between text-[11px]"
                                style={{ color: 'var(--pr-text-secondary)' }}
                              >
                                <span>↳ {sub.name}</span>
                                <span className="font-mono">
                                  {formatCurrency(sub.totalPaise, preferences.currency)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* AREA 2: ACCOUNTS */}
      {area === 'accounts' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateAccount} className="pr-panel p-4 grid grid-cols-1 md:grid-cols-6 gap-2">
            <input
              required
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Account name (e.g. SBI Savings, Cash Wallet)"
              className="pr-input text-xs md:col-span-2"
            />
            <select
              value={accType}
              onChange={(e) => setAccType(e.target.value as MoneyAccount['accountType'])}
              className="pr-input text-xs"
            >
              <option value="Bank">Bank</option>
              <option value="Cash">Cash</option>
              <option value="Wallet">Wallet</option>
              <option value="Custom">Custom</option>
            </select>
            <select
              value={accCurrency}
              onChange={(e) => setAccCurrency(e.target.value)}
              className="pr-input text-xs font-mono"
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              value={accOpening}
              onChange={(e) => setAccOpening(e.target.value)}
              placeholder="Opening balance"
              className="pr-input text-xs"
            />
            <button type="submit" className="pr-btn pr-btn-primary text-xs">
              <Plus size={13} /> Add Account
            </button>
            <input
              value={accNotes}
              onChange={(e) => setAccNotes(e.target.value)}
              placeholder="Optional local bookkeeping notes (never asks for bank credentials)"
              className="pr-input text-xs md:col-span-6"
            />
          </form>

          {accounts.length === 0 ? (
            <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No accounts added yet. Create a Cash, Bank, Wallet, or Custom account above.
            </div>
          ) : (
            <div ref={accountsGridRef} tabIndex={0} className="grid grid-cols-1 md:grid-cols-3 gap-3 outline-none">
              {accounts.map((acc) => {
                const isSelected = selectedAccountId === acc.id;
                const curr = acc.currency || preferences.currency || 'INR';
                return (
                  <div
                    key={acc.id}
                    onClick={() => setSelectedAccountId(acc.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSelectedAccountId(acc.id);
                      setAccMenu({
                        acc,
                        x: Math.min(window.innerWidth - 190, Math.max(8, e.clientX)),
                        y: Math.min(window.innerHeight - 210, Math.max(8, e.clientY)),
                      });
                    }}
                    className="pr-panel p-4 flex flex-col justify-between gap-3 cursor-pointer transition-colors"
                    style={{
                      borderColor: isSelected ? 'var(--pr-accent)' : undefined,
                      backgroundColor: isSelected ? 'var(--pr-accent-subtle-bg)' : undefined,
                    }}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm truncate" style={{ color: 'var(--pr-heading)' }}>
                            {acc.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded"
                              style={{ backgroundColor: 'var(--pr-panel-alt-bg)', color: 'var(--pr-text-secondary)' }}
                            >
                              {acc.accountType}
                            </span>
                            <span
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                              style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}
                            >
                              {curr}
                            </span>
                            <span className="text-[10px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                              {acc.transactionCount ?? 0} tx
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setSelectedAccountId(acc.id);
                            setAccMenu({
                              acc,
                              x: Math.min(window.innerWidth - 190, Math.max(8, rect.right - 180)),
                              y: Math.min(window.innerHeight - 210, Math.max(8, rect.bottom + 4)),
                            });
                          }}
                          className="p-1 rounded hover:opacity-80"
                          aria-label={`Actions for ${acc.name}`}
                        >
                          <MoreVertical size={14} />
                        </button>
                      </div>

                      <div className="text-lg font-mono font-semibold mt-2.5" style={{ color: 'var(--pr-heading)' }}>
                        {formatCurrency(acc.currentBalancePaise, curr)}
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                        Opening: {formatCurrency(acc.openingBalancePaise, curr)} ({acc.openingDate})
                      </div>
                      {acc.notes && (
                        <div className="text-[11px] mt-1.5 line-clamp-2" style={{ color: 'var(--pr-text-secondary)' }}>
                          {acc.notes}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap justify-between items-center gap-1.5 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                      <span className="text-[11px] font-medium" style={{ color: acc.archived ? 'var(--pr-warning)' : 'var(--pr-success)' }}>
                        {acc.archived ? 'Archived' : 'Active'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openAccountHistory(acc);
                          }}
                          className="pr-btn text-[11px] py-1 px-2"
                        >
                          <History size={11} /> History
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditAccount(acc);
                          }}
                          className="pr-btn text-[11px] py-1 px-2"
                        >
                          <Pencil size={11} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteAccountTarget(acc);
                          }}
                          className="pr-btn text-[11px] py-1 px-2"
                          style={{ color: 'var(--pr-error)' }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* AREA 3: BORROWED & LENT */}
      {area === 'loans' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateLoan} className="pr-panel p-4 grid grid-cols-1 md:grid-cols-6 gap-2">
            <select
              value={loanDir}
              onChange={(e) => setLoanDir(e.target.value as 'lent' | 'borrowed')}
              className="pr-input text-xs"
            >
              <option value="lent">Money Lent</option>
              <option value="borrowed">Money Borrowed</option>
            </select>
            <input
              required
              value={loanPerson}
              onChange={(e) => setLoanPerson(e.target.value)}
              placeholder="Person / Entity *"
              className="pr-input text-xs"
            />
            <input
              required
              type="number"
              step="0.01"
              min="0.01"
              value={loanAmount}
              onChange={(e) => setLoanAmount(e.target.value)}
              placeholder="Principal *"
              className="pr-input text-xs"
            />
            <input
              type="date"
              value={loanDueDate}
              onChange={(e) => setLoanDueDate(e.target.value)}
              className="pr-input text-xs"
            />
            <select value={loanAccountId} onChange={(e) => setLoanAccountId(e.target.value)} className="pr-input text-xs">
              <option value="">Account (optional)</option>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
            <button type="submit" className="pr-btn pr-btn-primary text-xs">
              <Plus size={13} /> Save Loan
            </button>
          </form>

          {loans.length === 0 ? (
            <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No borrowed or lent records.
            </div>
          ) : (
            <div className="space-y-2.5">
              {loans.map((loan) => {
                const paid = loan.repayments.reduce((acc, r) => acc + r.amountPaise, 0);
                const outstanding = loan.principalPaise - paid;
                return (
                  <div key={loan.id} className="pr-panel p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--pr-panel-alt-bg)',
                            color: loan.direction === 'lent' ? 'var(--pr-accent)' : 'var(--pr-warning)',
                          }}
                        >
                          {loan.direction}
                        </span>
                        <span className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                          {loan.person}
                        </span>
                      </div>
                      <div className="text-xs mt-1 font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                        Principal: {formatCurrency(loan.principalPaise, preferences.currency)} · Paid:{' '}
                        {formatCurrency(paid, preferences.currency)} · Outstanding:{' '}
                        <strong style={{ color: outstanding === 0 ? 'var(--pr-success)' : 'var(--pr-heading)' }}>
                          {formatCurrency(outstanding, preferences.currency)}
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {outstanding > 0 ? (
                        <button
                          onClick={() => {
                            setRepayLoan(loan);
                            setRepayAmount(String(outstanding / 100));
                            const linkedActive = activeAccounts.some((a) => a.id === loan.accountId);
                            setRepayAccountId(linkedActive && loan.accountId ? loan.accountId : '');
                          }}
                          className="pr-btn pr-btn-primary text-xs"
                        >
                          Record Repayment
                        </button>
                      ) : (
                        <span className="text-xs font-medium" style={{ color: 'var(--pr-success)' }}>
                          Settled
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* AREA 4: SUBSCRIPTIONS */}
      {area === 'subscriptions' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateSubscription} className="pr-panel p-4 grid grid-cols-1 md:grid-cols-7 gap-2">
            <input
              required
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="Service name *"
              className="pr-input text-xs"
            />
            <input
              required
              type="number"
              step="0.01"
              min="0.01"
              value={subAmount}
              onChange={(e) => setSubAmount(e.target.value)}
              placeholder="Amount *"
              className="pr-input text-xs"
            />
            <select
              value={subRecurrence}
              onChange={(e) => setSubRecurrence(e.target.value as SubscriptionRecord['recurrence'])}
              className="pr-input text-xs"
            >
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </select>
            <input
              type="date"
              value={subNextDate}
              onChange={(e) => setSubNextDate(e.target.value)}
              className="pr-input text-xs"
            />
            <select value={subCategory} onChange={(e) => setSubCategory(e.target.value)} className="pr-input text-xs">
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <select value={subAccountId} onChange={(e) => setSubAccountId(e.target.value)} className="pr-input text-xs">
              <option value="">Account (optional)</option>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
            <button type="submit" className="pr-btn pr-btn-primary text-xs">
              <Plus size={13} /> Add
            </button>
          </form>

          {subscriptions.length === 0 ? (
            <div className="pr-panel p-8 text-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
              No recurring subscriptions tracked yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {subscriptions.map((sub) => (
                <div key={sub.id} className="pr-panel p-4 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-semibold text-sm" style={{ color: 'var(--pr-heading)' }}>
                        {sub.name}
                      </div>
                      <div className="text-[11px] capitalize" style={{ color: 'var(--pr-text-secondary)' }}>
                        {sub.recurrence} · {sub.category || 'Subscription'} · Next: {sub.nextRenewalDate}
                      </div>
                    </div>
                    <div className="font-mono text-sm font-semibold">
                      {formatCurrency(sub.amountPaise, preferences.currency)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
                    <button
                      onClick={async () => {
                        await api.put(`/api/money/subscriptions/${sub.id}`, { active: !sub.active });
                        await loadData();
                      }}
                      className="pr-btn text-[11px]"
                    >
                      {sub.active ? 'Active (Pause)' : 'Paused (Resume)'}
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          await api.post('/api/money/transactions', {
                            txType: 'expense',
                            date: todayLocalDate(),
                            amountPaise: sub.amountPaise,
                            accountId: sub.accountId,
                            category: sub.category || 'Subscription',
                            description: `${sub.name} renewal`,
                            subscriptionId: sub.id,
                          });
                          await loadData();
                          bumpDataRevision();
                          toast(`Logged ${sub.name} renewal expense`, 'success');
                        } catch (err) {
                          toast(err instanceof Error ? err.message : 'Failed to log renewal', 'error');
                        }
                      }}
                      className="pr-btn text-[11px]"
                    >
                      Log Payment
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AREA 5: ANALYTICS */}
      {area === 'analytics' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="pr-panel p-4">
            <h3 className="text-xs font-semibold mb-3" style={{ color: 'var(--pr-heading)' }}>
              6-Month Income vs Expenses
            </h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sixMonthTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--pr-border)" />
                  <XAxis dataKey="month" stroke="var(--pr-text-secondary)" fontSize={11} />
                  <YAxis stroke="var(--pr-text-secondary)" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--pr-modal-bg)',
                      borderColor: 'var(--pr-border)',
                      color: 'var(--pr-text-primary)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="Income" fill="var(--pr-success)" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Expenses" fill="var(--pr-error)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pr-panel p-4">
            <h3 className="text-xs font-semibold mb-3" style={{ color: 'var(--pr-heading)' }}>
              Category Distribution ({selectedMonth})
            </h3>
            {expenseBreakdown.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs" style={{ color: 'var(--pr-text-secondary)' }}>
                No expense data for {selectedMonth}.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={expenseBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={82}
                      label={(entry) => `${entry.name}`}
                    >
                      {expenseBreakdown.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--pr-modal-bg)',
                        borderColor: 'var(--pr-border)',
                        color: 'var(--pr-text-primary)',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Transaction Row 3-dot / Right-Click Context Menu */}
      {txRowMenu && (
        <div
          className="fixed z-[75] w-48 pr-panel-elevated py-1 text-xs shadow-lg"
          style={{ left: txRowMenu.x, top: txRowMenu.y, backgroundColor: 'var(--pr-dropdown-bg)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const target = txRowMenu.tx;
              setTxRowMenu(null);
              void openTransactionDetails(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Eye size={13} /> View Details &amp; Audit
          </button>
          <button
            onClick={() => {
              const target = txRowMenu.tx;
              setTxRowMenu(null);
              openEditOrDuplicateTxModal(target, 'edit');
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Pencil size={13} /> Edit Transaction
          </button>
          <button
            onClick={() => {
              const target = txRowMenu.tx;
              setTxRowMenu(null);
              openEditOrDuplicateTxModal(target, 'duplicate');
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Copy size={13} /> Duplicate (Review First)
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
          <button
            onClick={() => {
              const target = txRowMenu.tx;
              setTxRowMenu(null);
              void openSingleDeleteConfirm(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 size={13} /> Delete...
          </button>
        </div>
      )}

      {/* Account Card 3-dot / Right-Click Context Menu */}
      {accMenu && (
        <div
          className="fixed z-[75] w-48 pr-panel-elevated py-1 text-xs shadow-lg"
          style={{ left: accMenu.x, top: accMenu.y, backgroundColor: 'var(--pr-dropdown-bg)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const target = accMenu.acc;
              setAccMenu(null);
              void openAccountHistory(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <History size={13} /> Transaction History
          </button>
          <button
            onClick={() => {
              const target = accMenu.acc;
              setAccMenu(null);
              openEditAccount(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Pencil size={13} /> Edit / Rename
          </button>
          <button
            onClick={async () => {
              const target = accMenu.acc;
              setAccMenu(null);
              try {
                await api.put(`/api/money/accounts/${encodeURIComponent(target.id)}`, {
                  archived: !target.archived,
                });
                await loadData();
                bumpDataRevision();
                toast(target.archived ? `Unarchived "${target.name}"` : `Archived "${target.name}"`, 'success');
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Account update failed', 'error');
              }
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
          >
            <Archive size={13} /> {accMenu.acc.archived ? 'Unarchive Account' : 'Archive Account'}
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--pr-border)' }} />
          <button
            onClick={() => {
              const target = accMenu.acc;
              setAccMenu(null);
              setDeleteAccountTarget(target);
            }}
            className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:opacity-80"
            style={{ color: 'var(--pr-error)' }}
          >
            <Trash2 size={13} /> Delete / Archive...
          </button>
        </div>
      )}

      {/* Record / Edit / Duplicate Transaction Modal */}
      {txModalMode !== 'closed' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setTxModalMode('closed')}
        >
          <div
            ref={txModalDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label={txModalMode === 'edit' ? 'Edit Transaction' : 'Record Transaction'}
            tabIndex={-1}
            className="pr-panel w-full max-w-lg max-h-[90vh] overflow-y-auto p-5"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {txModalMode === 'edit'
                    ? 'Edit Transaction'
                    : txModalMode === 'duplicate'
                    ? 'Duplicate Transaction (Review Before Saving)'
                    : 'Record Transaction'}
                </h2>
                {txModalMode === 'edit' && txEditingSource && (
                  <p className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--pr-text-secondary)' }}>
                    Preserves ID: {txEditingSource.id}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setTxModalMode('closed')} className="pr-btn p-1">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleSaveTransactionModal} className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-1.5">
                {(['expense', 'income', 'transfer'] as const).map((t) => (
                  <button
                    type="button"
                    key={t}
                    disabled={txModalMode === 'edit'}
                    onClick={() => {
                      setTxType(t);
                      if (t === 'expense') {
                        const def = expenseCategories.find((c) => !c.parentId) || expenseCategories[0];
                        setTxCategoryId(def?.id || null);
                        setTxCategory(def?.name || 'General');
                        setTxSubcategoryId(null);
                        setTxSubcategory('');
                      } else if (t === 'income') {
                        const def = incomeCategories.find((c) => !c.parentId) || incomeCategories[0];
                        setTxCategoryId(def?.id || null);
                        setTxCategory(def?.name || 'Other Income');
                        setTxSubcategoryId(null);
                        setTxSubcategory('');
                      }
                    }}
                    className="py-1.5 rounded text-xs font-medium capitalize border flex items-center justify-center gap-1 disabled:opacity-60"
                    style={{
                      backgroundColor: txType === t ? 'var(--pr-button-bg)' : 'transparent',
                      borderColor: txType === t ? 'var(--pr-accent)' : 'var(--pr-border)',
                    }}
                  >
                    {t === 'transfer' && <ArrowLeftRight size={12} />}
                    {t}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Title <span className="opacity-70">(short label, optional)</span>
                </label>
                <input
                  value={txTitle}
                  onChange={(e) => setTxTitle(e.target.value)}
                  maxLength={200}
                  placeholder={
                    txType === 'transfer'
                      ? 'e.g. Monthly savings transfer'
                      : txType === 'income'
                      ? 'e.g. Internship stipend'
                      : 'e.g. Grocery run, Metro recharge, Lab components'
                  }
                  className="pr-input w-full text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Amount ({fromAccCurrency}) *
                  </label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    className="pr-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    Date
                  </label>
                  <input
                    type="date"
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="pr-input w-full text-xs"
                  />
                </div>
              </div>

              <div className={txType === 'transfer' ? 'grid grid-cols-2 gap-2' : ''}>
                <div>
                  <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                    {txType === 'transfer' ? 'From Account *' : 'Account'}
                  </label>
                  <select
                    required={txType === 'transfer'}
                    value={txAccountId}
                    onChange={(e) => setTxAccountId(e.target.value)}
                    className="pr-input w-full text-xs"
                  >
                    <option value="">Select Account</option>
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                    {txAccountId && !activeAccounts.some((a) => a.id === txAccountId) && accountById.has(txAccountId) && (
                      <option value={txAccountId}>
                        {accountById.get(txAccountId)!.name} (Archived)
                      </option>
                    )}
                  </select>
                </div>

                {txType === 'transfer' && (
                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      To Account *
                    </label>
                    <select
                      required
                      value={txToAccountId}
                      onChange={(e) => setTxToAccountId(e.target.value)}
                      className="pr-input w-full text-xs"
                    >
                      <option value="">Select Destination</option>
                      {activeAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.currency})
                        </option>
                      ))}
                      {txToAccountId &&
                        !activeAccounts.some((a) => a.id === txToAccountId) &&
                        accountById.has(txToAccountId) && (
                          <option value={txToAccountId}>
                            {accountById.get(txToAccountId)!.name} (Archived)
                          </option>
                        )}
                    </select>
                  </div>
                )}
              </div>

              {txType !== 'transfer' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setCatHierarchyModal({
                          open: true,
                          scope: txType === 'income' ? 'income' : 'expense',
                        })
                      }
                      className="text-[10px] hover:underline"
                      style={{ color: 'var(--pr-link)' }}
                    >
                      Manage Categories &amp; Subcategories
                    </button>
                  </div>
                  <CategorySubcategoryPicker
                    scope={txType === 'income' ? 'income' : 'expense'}
                    categories={txType === 'income' ? incomeCategories : expenseCategories}
                    selectedCategoryId={txCategoryId}
                    selectedCategoryName={txCategory}
                    selectedSubcategoryId={txSubcategoryId}
                    selectedSubcategoryName={txSubcategory}
                    onChange={(next) => {
                      setTxCategoryId(next.categoryId);
                      setTxCategory(next.categoryName);
                      setTxSubcategoryId(next.subcategoryId);
                      setTxSubcategory(next.subcategoryName);
                    }}
                    onCategoryCreated={async () => {
                      await refreshCategories();
                    }}
                    onToast={toast}
                  />
                </div>
              )}

              {isCrossCurrencyTransfer && (
                <div
                  className="p-2.5 rounded border space-y-2"
                  style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <div className="font-semibold" style={{ color: 'var(--pr-warning)' }}>
                    Cross-Currency Transfer ({fromAccCurrency} → {toAccCurrency})
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] mb-1">Converted Amount ({toAccCurrency}) *</label>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={txConvertedAmount}
                        onChange={(e) => setTxConvertedAmount(e.target.value)}
                        className="pr-input w-full text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] mb-1">Exchange Rate Note</label>
                      <input
                        value={txExchangeRate}
                        onChange={(e) => setTxExchangeRate(e.target.value)}
                        placeholder="e.g. 1 USD = 84 INR"
                        className="pr-input w-full text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                      Payment Method
                    </label>
                    <button
                      type="button"
                      onClick={() => setCatManagerModal({ open: true, scope: 'payment_method' })}
                      className="text-[10px] hover:underline"
                      style={{ color: 'var(--pr-link)' }}
                    >
                      Manage
                    </button>
                  </div>
                  <select
                    value={txPaymentMethod}
                    onChange={(e) => setTxPaymentMethod(e.target.value)}
                    className="pr-input w-full text-xs"
                  >
                    <option value="">None / Unspecified</option>
                    {paymentMethods.map((pm) => (
                      <option key={pm.id} value={pm.name}>
                        {pm.name}
                      </option>
                    ))}
                    {txPaymentMethod && !paymentMethods.some((p) => p.name === txPaymentMethod) && (
                      <option value={txPaymentMethod}>{txPaymentMethod} (Historical)</option>
                    )}
                  </select>
                </div>

                {txType === 'expense' && (
                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                      Expense Nature
                    </label>
                    <select
                      value={txExpenseNature}
                      onChange={(e) => setTxExpenseNature(e.target.value)}
                      className="pr-input w-full text-xs"
                    >
                      <option value="">Unspecified</option>
                      <option value="Essential">Essential</option>
                      <option value="Fixed">Fixed / Recurring</option>
                      <option value="Variable">Variable</option>
                      <option value="Discretionary">Discretionary</option>
                      <option value="Academic">Academic / Study</option>
                      <option value="Project">Project / Lab</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--pr-text-secondary)' }}>
                  Tags <span className="opacity-70">(comma-separated, optional)</span>
                </label>
                <input
                  value={txTagsText}
                  onChange={(e) => setTxTagsText(e.target.value)}
                  placeholder="e.g. hostel, reimbursable, gate"
                  className="pr-input w-full text-xs"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px]" style={{ color: 'var(--pr-text-secondary)' }}>
                    Description / Detailed Notes <span className="opacity-70">(Enter for new line · Ctrl+Enter to save)</span>
                  </label>
                  <span className="text-[10px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                    {txDesc.length.toLocaleString()} / 20,000
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={20000}
                  value={txDesc}
                  onChange={(e) => setTxDesc(e.target.value)}
                  placeholder="Itemized bill breakdown, invoice reference, shared split notes, receipt details..."
                  className="pr-input w-full text-xs resize-y leading-relaxed"
                />
              </div>

              {txType === 'expense' && projects.length > 0 && (
                <select
                  value={txProjectId}
                  onChange={(e) => setTxProjectId(e.target.value)}
                  className="pr-input w-full text-xs"
                >
                  <option value="">Link to Project (optional)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              )}

              {txModalMode === 'edit' && txEditingSource?.inventoryItemId && (
                <label
                  className="flex items-start gap-2 p-2.5 rounded border text-[11px]"
                  style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
                >
                  <input
                    type="checkbox"
                    checked={txAdjustInventoryStock}
                    onChange={(e) => setTxAdjustInventoryStock(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Linked inventory purchase ({txEditingSource.inventoryItemNameSnapshot || 'Component'}). Keep unchecked to preserve physical stock counts unless explicitly adjusting inventory.
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  data-dialog-cancel="true"
                  onClick={() => setTxModalMode('closed')}
                  className="pr-btn text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={txModalDialog.submitting}
                  className="pr-btn pr-btn-primary text-xs"
                >
                  {txModalMode === 'edit' ? 'Save Changes' : txModalMode === 'duplicate' ? 'Create Duplicate' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transaction Detail & Audit Drawer/Modal */}
      {txDetailImpact && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setTxDetailImpact(null)}
        >
          <div
            ref={txDetailDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Transaction Details"
            tabIndex={-1}
            className="pr-panel-elevated w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  {txDetailImpact.transaction.title || 'Transaction Details & Audit Trail'}
                </h2>
                <p className="text-[10px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                  ID: {txDetailImpact.transaction.id}
                </p>
              </div>
              <button type="button" onClick={() => setTxDetailImpact(null)} className="p-1">
                <X size={16} />
              </button>
            </div>

            <div className="p-3 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Type / Date:</span>
                <span className="font-mono capitalize">
                  {txDetailImpact.transaction.txType} · {txDetailImpact.transaction.date}
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Amount:</span>
                <strong className="font-mono">
                  {formatCurrency(
                    txDetailImpact.transaction.amountPaise,
                    txDetailImpact.transaction.currency || preferences.currency
                  )}
                </strong>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Account:</span>
                <span>
                  {txDetailImpact.accountName || '—'}
                  {txDetailImpact.toAccountName ? ` → ${txDetailImpact.toAccountName}` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--pr-text-secondary)' }}>Category / Subcategory:</span>
                <span>
                  {txDetailImpact.transaction.category}
                  {txDetailImpact.transaction.subcategory ? ` › ${txDetailImpact.transaction.subcategory}` : ''}
                  {txDetailImpact.transaction.paymentMethod ? ` · ${txDetailImpact.transaction.paymentMethod}` : ''}
                </span>
              </div>
              {txDetailImpact.transaction.expenseNature && (
                <div className="flex justify-between">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Expense Nature:</span>
                  <span>{txDetailImpact.transaction.expenseNature}</span>
                </div>
              )}
              {(txDetailImpact.transaction.tags?.length || 0) > 0 && (
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Tags:</span>
                  <span className="text-right">{txDetailImpact.transaction.tags?.map((t) => `#${t}`).join(' ')}</span>
                </div>
              )}
              {txDetailImpact.linkedProject && (
                <div className="flex justify-between">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Linked Project:</span>
                  <span style={{ color: 'var(--pr-accent)' }}>{txDetailImpact.linkedProject.title}</span>
                </div>
              )}
              {txDetailImpact.linkedInventory && (
                <div className="flex justify-between">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Linked Inventory:</span>
                  <span>
                    {txDetailImpact.linkedInventory.name} (Purchased: {txDetailImpact.linkedInventory.purchasedQuantity}{' '}
                    {txDetailImpact.linkedInventory.unit} · Stock: {txDetailImpact.linkedInventory.currentQuantity})
                  </span>
                </div>
              )}
              {txDetailImpact.linkedSubscription && (
                <div className="flex justify-between">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Subscription:</span>
                  <span>{txDetailImpact.linkedSubscription.name}</span>
                </div>
              )}
              {txDetailImpact.linkedLoan && (
                <div className="flex justify-between">
                  <span style={{ color: 'var(--pr-text-secondary)' }}>Loan:</span>
                  <span>
                    {txDetailImpact.linkedLoan.person} ({txDetailImpact.linkedLoan.direction})
                  </span>
                </div>
              )}
            </div>

            {txDetailImpact.transaction.description && (
              <div className="space-y-1">
                <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Notes / Description
                </div>
                <div
                  className="p-3 rounded border whitespace-pre-wrap break-words leading-relaxed max-h-60 overflow-y-auto"
                  style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                >
                  {txDetailImpact.transaction.description}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Audit History ({txDetailImpact.auditHistory.length})
              </div>
              {txDetailImpact.auditHistory.length === 0 ? (
                <div style={{ color: 'var(--pr-text-secondary)' }}>No edit events recorded yet.</div>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {txDetailImpact.auditHistory.map((h) => (
                    <div
                      key={h.id}
                      className="p-2 rounded border text-[11px]"
                      style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-bg)' }}
                    >
                      <div className="flex justify-between font-medium">
                        <span className="capitalize">{h.action}</span>
                        <span className="font-mono text-[10px]" style={{ color: 'var(--pr-text-secondary)' }}>
                          {h.createdAt.slice(0, 19).replace('T', ' ')}
                        </span>
                      </div>
                      <div style={{ color: 'var(--pr-text-secondary)' }}>{h.summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button
                onClick={() => {
                  const tx = txDetailImpact.transaction;
                  setTxDetailImpact(null);
                  openEditOrDuplicateTxModal(tx, 'edit');
                }}
                className="pr-btn text-xs py-1 px-3"
              >
                <Pencil size={12} /> Edit
              </button>
              <button
                onClick={() => {
                  const tx = txDetailImpact.transaction;
                  setTxDetailImpact(null);
                  openEditOrDuplicateTxModal(tx, 'duplicate');
                }}
                className="pr-btn text-xs py-1 px-3"
              >
                <Copy size={12} /> Duplicate
              </button>
              <button onClick={() => setTxDetailImpact(null)} className="pr-btn pr-btn-primary text-xs py-1 px-3">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Transaction Delete Confirmation Modal */}
      {txDeleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setTxDeleteTarget(null)}
        >
          <div
            ref={singleDeleteDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Delete Transaction"
            tabIndex={-1}
            className="pr-panel-elevated w-full max-w-md p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--pr-heading)' }}>
                <Trash2 size={15} style={{ color: 'var(--pr-error)' }} /> Delete Transaction?
              </h2>
              <button type="button" onClick={() => setTxDeleteTarget(null)} className="p-1">
                <X size={16} />
              </button>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              "{txDeleteTarget.title || txDeleteTarget.description || txDeleteTarget.category}" (
              {formatCurrency(txDeleteTarget.amountPaise, txDeleteTarget.currency || preferences.currency)}) will be moved to the Recycle Bin and excluded from active balances and analytics.
            </p>
            {txDeleteImpact?.isTransfer && (
              <div className="p-2.5 rounded border" style={{ borderColor: 'var(--pr-accent)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                Paired transfer: both debit ({txDeleteImpact.accountName || 'source'}) and credit ({txDeleteImpact.toAccountName || 'destination'}) balance effects will be reversed together.
              </div>
            )}
            {txDeleteImpact?.linkedProject && (
              <div className="p-2.5 rounded border" style={{ borderColor: 'var(--pr-border)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                Linked Project Expense: <strong>{txDeleteImpact.linkedProject.title}</strong> expenditure total will update immediately.
              </div>
            )}
            {txDeleteImpact?.linkedInventory && (
              <div className="p-2.5 rounded border space-y-1.5" style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}>
                <div>
                  Linked Component Purchase: <strong>{txDeleteImpact.linkedInventory.name}</strong> (+
                  {txDeleteImpact.linkedInventory.purchasedQuantity} {txDeleteImpact.linkedInventory.unit}, current stock{' '}
                  {txDeleteImpact.linkedInventory.currentQuantity}).
                </div>
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={txDeleteReverseStock}
                    onChange={(e) => setTxDeleteReverseStock(e.target.checked)}
                  />
                  Also subtract {txDeleteImpact.linkedInventory.purchasedQuantity} {txDeleteImpact.linkedInventory.unit} from inventory stock
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button type="button" data-dialog-cancel="true" onClick={() => setTxDeleteTarget(null)} className="pr-btn text-xs py-1.5 px-3">
                Cancel
              </button>
              <button
                type="button"
                disabled={singleDeleteDialog.submitting}
                onClick={handleConfirmSingleDelete}
                className="pr-btn text-xs py-1.5 px-4 font-semibold"
                style={{ backgroundColor: 'var(--pr-error)', color: '#fff', borderColor: 'var(--pr-error)' }}
              >
                Move to Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Transaction Delete Confirmation Modal */}
      {bulkDeleteOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setBulkDeleteOpen(false)}
        >
          <div
            ref={bulkDeleteDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Bulk Delete Transactions"
            tabIndex={-1}
            className="pr-panel-elevated w-full max-w-md p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Delete {visibleSelectedTxIds.length} Selected Transactions?
              </h2>
              <button type="button" onClick={() => setBulkDeleteOpen(false)} className="p-1">
                <X size={16} />
              </button>
            </div>
            <p style={{ color: 'var(--pr-text-secondary)' }}>
              All selected transactions will move atomically to the Recycle Bin. Any failure rolls back the entire batch with zero balance corruption.
            </p>
            {selectedBulkHasInventory && (
              <label
                className="flex items-start gap-2 p-2.5 rounded border"
                style={{ borderColor: 'var(--pr-warning)', backgroundColor: 'var(--pr-panel-alt-bg)' }}
              >
                <input
                  type="checkbox"
                  checked={bulkReverseStock}
                  onChange={(e) => setBulkReverseStock(e.target.checked)}
                  className="mt-0.5"
                />
                <span>Also reverse purchased stock quantities for inventory-linked transactions in this batch</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button type="button" data-dialog-cancel="true" onClick={() => setBulkDeleteOpen(false)} className="pr-btn text-xs py-1.5 px-3">
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleteDialog.submitting}
                onClick={handleConfirmBulkDelete}
                className="pr-btn text-xs py-1.5 px-4 font-semibold"
                style={{ backgroundColor: 'var(--pr-error)', color: '#fff', borderColor: 'var(--pr-error)' }}
              >
                Delete {visibleSelectedTxIds.length} Transactions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Reclassify Modal */}
      {bulkReclassifyOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setBulkReclassifyOpen(false)}
        >
          <div
            ref={bulkReclassifyDialog.containerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Reclassify Selected Transactions"
            tabIndex={-1}
            className="pr-panel-elevated w-full max-w-md p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Reclassify {visibleSelectedTxIds.length} Transaction(s)
              </h2>
              <button type="button" onClick={() => setBulkReclassifyOpen(false)} className="p-1">
                <X size={16} />
              </button>
            </div>
            <CategorySubcategoryPicker
              scope={bulkReclassifyScope}
              categories={bulkReclassifyScope === 'income' ? incomeCategories : expenseCategories}
              selectedCategoryId={bulkCatId}
              selectedCategoryName={bulkCatName}
              selectedSubcategoryId={bulkSubId}
              selectedSubcategoryName={bulkSubName}
              onChange={(next) => {
                setBulkCatId(next.categoryId);
                setBulkCatName(next.categoryName);
                setBulkSubId(next.subcategoryId);
                setBulkSubName(next.subcategoryName);
              }}
              onCategoryCreated={async () => {
                await refreshCategories();
              }}
              onToast={toast}
            />
            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--pr-border)' }}>
              <button type="button" data-dialog-cancel="true" onClick={() => setBulkReclassifyOpen(false)} className="pr-btn text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={(!bulkCatId && !bulkCatName) || bulkReclassifyDialog.submitting}
                onClick={() => void handleConfirmBulkReclassify()}
                className="pr-btn pr-btn-primary text-xs"
              >
                Apply Category
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Account Modal */}
      {editingAccount && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setEditingAccount(null)}
        >
          <div
            className="pr-panel-elevated w-full max-w-md p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Edit Account — {editingAccount.name}
              </h2>
              <button onClick={() => setEditingAccount(null)} className="p-1">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveEditAccount} className="space-y-3">
              <div>
                <label className="block text-[11px] mb-1">Account Name *</label>
                <input
                  required
                  value={editAccName}
                  onChange={(e) => setEditAccName(e.target.value)}
                  className="pr-input w-full text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] mb-1">Type</label>
                  <select
                    value={editAccType}
                    onChange={(e) => setEditAccType(e.target.value as MoneyAccount['accountType'])}
                    className="pr-input w-full text-xs"
                  >
                    <option value="Bank">Bank</option>
                    <option value="Cash">Cash</option>
                    <option value="Wallet">Wallet</option>
                    <option value="Custom">Custom</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] mb-1">
                    Currency {(editingAccount.transactionCount || 0) > 0 ? '(Locked)' : ''}
                  </label>
                  <select
                    value={editAccCurrency}
                    disabled={(editingAccount.transactionCount || 0) > 0}
                    onChange={(e) => setEditAccCurrency(e.target.value)}
                    className="pr-input w-full text-xs font-mono disabled:opacity-60"
                    title={
                      (editingAccount.transactionCount || 0) > 0
                        ? 'Currency cannot be changed once transactions exist'
                        : undefined
                    }
                  >
                    {CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] mb-1">Opening Balance</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editAccOpening}
                    onChange={(e) => setEditAccOpening(e.target.value)}
                    className="pr-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] mb-1">Opening Date</label>
                  <input
                    type="date"
                    value={editAccOpeningDate}
                    onChange={(e) => setEditAccOpeningDate(e.target.value)}
                    className="pr-input w-full text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={editAccNotes}
                  onChange={(e) => setEditAccNotes(e.target.value)}
                  className="pr-input w-full text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingAccount(null)} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Account Transaction History Modal */}
      {historyAccount && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
          onClick={() => setHistoryAccount(null)}
        >
          <div
            className="pr-panel-elevated w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-4 text-xs"
            style={{ backgroundColor: 'var(--pr-modal-bg)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--pr-border)' }}>
              <div>
                <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                  Account Ledger — {historyAccount.account.name}
                </h2>
                <p className="text-[11px] font-mono" style={{ color: 'var(--pr-text-secondary)' }}>
                  Opening: {formatCurrency(historyAccount.account.openingBalancePaise, historyAccount.account.currency)} · Current:{' '}
                  {formatCurrency(historyAccount.account.currentBalancePaise, historyAccount.account.currency)}
                </p>
              </div>
              <button onClick={() => setHistoryAccount(null)} className="p-1">
                <X size={16} />
              </button>
            </div>
            {historyAccount.transactions.length === 0 ? (
              <div className="py-8 text-center" style={{ color: 'var(--pr-text-secondary)' }}>
                No transactions linked to this account yet.
              </div>
            ) : (
              <div className="border rounded overflow-hidden" style={{ borderColor: 'var(--pr-border)' }}>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left" style={{ borderColor: 'var(--pr-border)', color: 'var(--pr-text-secondary)' }}>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Description</th>
                      <th className="p-2.5">Category</th>
                      <th className="p-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyAccount.transactions.map((tx) => {
                      const isInflow =
                        tx.txType === 'income' ||
                        (tx.txType === 'transfer' && tx.toAccountId === historyAccount.account.id) ||
                        (tx.txType.startsWith('loan_') && tx.amountPaise > 0);
                      const amt =
                        tx.txType === 'transfer' && tx.toAccountId === historyAccount.account.id
                          ? tx.convertedAmountPaise ?? tx.amountPaise
                          : Math.abs(tx.amountPaise);
                      return (
                        <tr key={tx.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--pr-border)' }}>
                          <td className="p-2.5 font-mono">{tx.date}</td>
                          <td className="p-2.5">{tx.description || tx.category}</td>
                          <td className="p-2.5">{tx.category}</td>
                          <td
                            className="p-2.5 text-right font-mono font-semibold"
                            style={{ color: isInflow ? 'var(--pr-success)' : 'var(--pr-error)' }}
                          >
                            {isInflow ? '+' : '-'}
                            {formatCurrency(amt, historyAccount.account.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-between pt-2">
              <button
                onClick={() => {
                  const id = historyAccount.account.id;
                  setHistoryAccount(null);
                  setTxFilterAccountId(id);
                  setViewMode('all');
                  setArea('transactions');
                }}
                className="pr-btn text-xs"
              >
                Open Filtered in Transactions Tab
              </button>
              <button onClick={() => setHistoryAccount(null)} className="pr-btn pr-btn-primary text-xs">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Delete / Archive Safeguard Modal */}
      <AccountDeleteModal
        account={deleteAccountTarget}
        onClose={() => setDeleteAccountTarget(null)}
        onCompleted={() => {
          setSelectedAccountId(null);
          void loadData();
          bumpDataRevision();
        }}
      />

      {/* Category & Payment Method Manager Modal */}
      <CategoryManagerModal
        open={catManagerModal.open}
        initialScope={catManagerModal.scope}
        onClose={() => setCatManagerModal((s) => ({ ...s, open: false }))}
        onChanged={() => {
          void loadData();
        }}
      />

      {/* Two-Level Category & Subcategory Hierarchy Modal */}
      <CategoryHierarchyModal
        open={catHierarchyModal.open}
        initialScope={catHierarchyModal.scope}
        onClose={() => setCatHierarchyModal((s) => ({ ...s, open: false }))}
        onChanged={async () => {
          await refreshCategories();
          await loadData();
          bumpDataRevision();
        }}
        toast={toast}
      />

      {/* Loan Partial Repayment Modal */}
      {repayLoan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--pr-overlay-bg)' }}
          data-pr-modal-open="true"
        >
          <div className="pr-panel w-full max-w-sm p-5" style={{ backgroundColor: 'var(--pr-modal-bg)' }}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--pr-heading)' }}>
                Record Repayment — {repayLoan.person}
              </h2>
              <button onClick={() => setRepayLoan(null)} className="pr-btn p-1">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleRepaySubmit} className="space-y-3">
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                placeholder="Repayment amount"
                className="pr-input w-full text-xs"
              />
              <select
                value={repayAccountId}
                onChange={(e) => setRepayAccountId(e.target.value)}
                className="pr-input w-full text-xs"
              >
                <option value="">Account (optional)</option>
                {activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </select>
              <input
                value={repayNote}
                onChange={(e) => setRepayNote(e.target.value)}
                placeholder="Note (optional)"
                className="pr-input w-full text-xs"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRepayLoan(null)} className="pr-btn text-xs">
                  Cancel
                </button>
                <button type="submit" className="pr-btn pr-btn-primary text-xs">
                  Confirm Repayment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
