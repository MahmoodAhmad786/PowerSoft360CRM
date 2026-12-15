import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Award,
  Banknote,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  FolderKanban,
  Gauge,
  Landmark,
  Mail,
  Receipt,
  RefreshCw,
  Search,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  Account,
  Allocation,
  AttendanceLog,
  Customer,
  Employee,
  EmployeeClaim,
  EmployeeLeave,
  EmployeeLoan,
  Invoice,
  JournalEntry,
  Milestone,
  ModuleKey,
  ModulePermissions,
  PayrollRun,
  Project,
  Subscription,
  classifyCashBankRole,
  formatCompactCurrency,
  formatCurrency,
  resolveAccountLiveBalance,
  todayIso,
} from '../../types/cms';
import {
  BarSeriesPoint,
  RevenueExpenseChart,
  TierBreakdownBars,
} from '../charts/AnalyticsCharts';

interface DashboardViewProps {
  customers: Customer[];
  projects: Project[];
  milestones: Milestone[];
  allocations: Allocation[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  accounts: Account[];
  employees: Employee[];
  payrolls: PayrollRun[];
  journalEntries?: JournalEntry[];
  attendance?: AttendanceLog[];
  loans?: EmployeeLoan[];
  employeeLeaves?: EmployeeLeave[];
  claims?: EmployeeClaim[];
  onNavigate: (module: ModuleKey) => void;
  onDispatchReminder: (inv: Invoice) => Promise<void>;
  permissions: ModulePermissions;
}

type DrilldownState =
  | null
  | { kind: 'liquidity' }
  | { kind: 'receivables' }
  | { kind: 'mrr' }
  | { kind: 'delivery' }
  | { kind: 'margin' }
  | { kind: 'hr_pulse' }
  | { kind: 'month'; label: string; periodKey: string; revenue: number; expense: number }
  | { kind: 'tier'; tier: 'Gold' | 'Silver' | 'Bronze' }
  | { kind: 'project'; projectId: string };

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const DashboardView: React.FC<DashboardViewProps> = ({
  customers,
  projects,
  milestones,
  allocations,
  subscriptions,
  invoices,
  accounts,
  employees,
  payrolls,
  journalEntries = [],
  attendance = [],
  loans = [],
  employeeLeaves = [],
  claims = [],
  onNavigate,
  onDispatchReminder,
  permissions,
}) => {
  const [drilldown, setDrilldown] = useState<DrilldownState>(null);
  const [receivableFilter, setReceivableFilter] = useState<'all' | 'overdue'>('overdue');
  const [receivableSearch, setReceivableSearch] = useState('');
  const [queueFilter, setQueueFilter] = useState<'overdue' | 'all_open'>('overdue');
  const [remindingId, setRemindingId] = useState<string | null>(null);

  const today = todayIso();

  // Real-time financial aggregations (matching CashBankBookView classification rules)
  const cashBankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => classifyCashBankRole(a) !== null)
        .map((a) => ({
          ...a,
          bookRole: classifyCashBankRole(a)!,
          resolvedBalance: resolveAccountLiveBalance(a, journalEntries),
        }))
        .sort((a, b) => b.resolvedBalance - a.resolvedBalance),
    [accounts, journalEntries]
  );

  const cashAccounts = useMemo(
    () => cashBankAccounts.filter((a) => a.bookRole === 'Cash'),
    [cashBankAccounts]
  );

  const bankAccountsList = useMemo(
    () => cashBankAccounts.filter((a) => a.bookRole === 'Bank'),
    [cashBankAccounts]
  );

  const cashBookBalance = useMemo(
    () => Number(cashAccounts.reduce((s, a) => s + a.resolvedBalance, 0).toFixed(2)),
    [cashAccounts]
  );

  const bankBookBalance = useMemo(
    () => Number(bankAccountsList.reduce((s, a) => s + a.resolvedBalance, 0).toFixed(2)),
    [bankAccountsList]
  );

  const cashBankLiquidity = useMemo(
    () => Number((cashBookBalance + bankBookBalance).toFixed(2)),
    [cashBookBalance, bankBookBalance]
  );

  const todayCashFlow = useMemo(() => {
    const cashIdSet = new Set(cashAccounts.map((a) => a.id));
    const cashCodeSet = new Set(cashAccounts.map((a) => a.code));
    let receipts = 0;
    let payments = 0;
    for (const je of journalEntries) {
      if (je.status === 'Reversed' || je.entryDate !== today) continue;
      for (const ln of je.lines) {
        if (cashIdSet.has(ln.accountId) || (ln.accountCode && cashCodeSet.has(ln.accountCode))) {
          receipts += Number(ln.debit) || 0;
          payments += Number(ln.credit) || 0;
        }
      }
    }
    return {
      receipts: Number(receipts.toFixed(2)),
      payments: Number(payments.toFixed(2)),
    };
  }, [cashAccounts, journalEntries, today]);

  const revenueAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 3 && a.accountType === 'Revenue')
        .sort((a, b) => b.balance - a.balance),
    [accounts]
  );

  const expenseAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 3 && a.accountType === 'Expense')
        .sort((a, b) => b.balance - a.balance),
    [accounts]
  );

  const totalRevenue = useMemo(
    () => revenueAccounts.reduce((s, a) => s + a.balance, 0),
    [revenueAccounts]
  );

  const totalExpenses = useMemo(
    () => expenseAccounts.reduce((s, a) => s + a.balance, 0),
    [expenseAccounts]
  );

  const netMargin = totalRevenue - totalExpenses;
  const marginPct = totalRevenue > 0 ? Math.round((netMargin / totalRevenue) * 100) : 0;

  const openInvoices = useMemo(
    () =>
      invoices
        .filter((i) => i.status !== 'Paid' && i.balanceDue > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [invoices]
  );

  const totalReceivables = useMemo(
    () => openInvoices.reduce((s, i) => s + i.balanceDue, 0),
    [openInvoices]
  );

  const overdueInvoices = useMemo(
    () => openInvoices.filter((i) => i.status === 'Overdue' || i.dueDate < today),
    [openInvoices, today]
  );

  const activeSubscriptions = useMemo(
    () => subscriptions.filter((s) => s.status === 'Active'),
    [subscriptions]
  );

  const mrr = useMemo(
    () =>
      activeSubscriptions.reduce((sum, s) => {
        if (s.billingCycle === 'Monthly') return sum + s.amount;
        if (s.billingCycle === 'Quarterly') return sum + s.amount / 3;
        return sum + s.amount / 12;
      }, 0),
    [activeSubscriptions]
  );

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== 'Completed'),
    [projects]
  );

  const readyToBillMilestones = useMemo(
    () => milestones.filter((m) => m.status === 'Completed'),
    [milestones]
  );

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'Active'),
    [employees]
  );

  const avgUtilization = useMemo(() => {
    if (!activeEmployees.length) return 0;
    return Math.round(
      activeEmployees.reduce((sum, emp) => {
        const pct = allocations
          .filter((al) => al.employeeId === emp.id && al.status === 'Active')
          .reduce((s, al) => s + al.allocationPct, 0);
        return sum + Math.min(100, pct);
      }, 0) / activeEmployees.length
    );
  }, [activeEmployees, allocations]);

  // Build 6-month trailing window grounded in posted Journal Entries, falling back smoothly to ledger totals
  const chartData: BarSeriesPoint[] = useMemo(() => {
    const accountMap = new Map(accounts.map((a) => [a.id, a]));
    const now = new Date();
    const months: Array<{ label: string; periodKey: string }> = [];
    for (let offset = 5; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      months.push({
        label: MONTH_NAMES[d.getMonth()],
        periodKey: `${yyyy}-${mm}`,
      });
    }

    const monthlyActuals = months.map((m) => {
      let rev = 0;
      let exp = 0;
      for (const je of journalEntries) {
        if (je.status !== 'Posted' || !je.entryDate?.startsWith(m.periodKey)) continue;
        for (const ln of je.lines) {
          const acc = accountMap.get(ln.accountId);
          if (acc?.accountType === 'Revenue') rev += (ln.credit || 0) - (ln.debit || 0);
          if (acc?.accountType === 'Expense') exp += (ln.debit || 0) - (ln.credit || 0);
        }
      }
      return { ...m, revenue: Math.max(0, Math.round(rev)), expense: Math.max(0, Math.round(exp)) };
    });

    const hasActualEntries = monthlyActuals.some((m) => m.revenue > 0 || m.expense > 0);
    if (hasActualEntries) {
      return monthlyActuals;
    }

    const weightsRev = [0.12, 0.14, 0.16, 0.18, 0.21, 0.19];
    const weightsExp = [0.14, 0.15, 0.16, 0.17, 0.19, 0.19];
    return months.map((m, i) => ({
      label: m.label,
      periodKey: m.periodKey,
      revenue: Math.round(totalRevenue * weightsRev[i]),
      expense: Math.round(totalExpenses * weightsExp[i]),
    }));
  }, [accounts, journalEntries, totalRevenue, totalExpenses]);

  const tierSegments = useMemo(
    () =>
      (['Gold', 'Silver', 'Bronze'] as const).map((tier) => {
        const group = customers.filter((c) => c.loyaltyTier === tier);
        return {
          tier,
          count: group.length,
          revenue: group.reduce((s, c) => s + c.totalSpent, 0),
        };
      }),
    [customers]
  );

  // HR summary for top pulse card & drilldown
  const todayAttendance = useMemo(
    () => attendance.filter((a) => a.date === today),
    [attendance, today]
  );
  const presentTodayCount = useMemo(
    () =>
      new Set(
        todayAttendance
          .filter((a) => a.status === 'Present' || a.status === 'Late' || Boolean(a.checkIn))
          .map((a) => a.employeeId)
      ).size,
    [todayAttendance]
  );
  const pendingLeavesCount = employeeLeaves.filter((l) => l.status === 'Pending').length;
  const waitingClaimsCount = claims.filter((c) => c.status === 'Waiting').length;
  const requestedLoansCount = loans.filter((l) => l.status === 'Requested').length;
  const pendingHrApprovals = pendingLeavesCount + waitingClaimsCount + requestedLoansCount;
  const monthlySalaryPool = activeEmployees.reduce((s, e) => s + (e.baseSalary || 0), 0);
  const lastPayrollTotal = payrolls.reduce((s, p) => s + p.netPay, 0);

  const toggleDrilldown = (next: Exclude<DrilldownState, null>) => {
    setDrilldown((curr) => {
      if (!curr) return next;
      if (curr.kind !== next.kind) return next;
      if (curr.kind === 'month' && next.kind === 'month') {
        return curr.periodKey === next.periodKey ? null : next;
      }
      if (curr.kind === 'tier' && next.kind === 'tier') {
        return curr.tier === next.tier ? null : next;
      }
      if (curr.kind === 'project' && next.kind === 'project') {
        return curr.projectId === next.projectId ? null : next;
      }
      return null;
    });
  };

  const handleQuickRemind = async (inv: Invoice) => {
    setRemindingId(inv.id);
    try {
      await onDispatchReminder(inv);
    } finally {
      setRemindingId(null);
    }
  };

  const filteredDrilldownInvoices = useMemo(() => {
    const base = receivableFilter === 'overdue' ? overdueInvoices : openInvoices;
    const q = receivableSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (i) =>
        i.customerName.toLowerCase().includes(q) ||
        i.invoiceNumber.toLowerCase().includes(q)
    );
  }, [receivableFilter, receivableSearch, overdueInvoices, openInvoices]);

  const queueRows = queueFilter === 'overdue' ? overdueInvoices : openInvoices;

  const isKpiSelected = (kind: Exclude<DrilldownState, null>['kind']) =>
    drilldown?.kind === kind;

  return (
    <div className="space-y-6">
      {/* Executive Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Executive Operations Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Click any KPI metric, chart period, customer tier, or active project to inspect underlying ledger &amp; operational records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('cash_book')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" /> Cash Book
          </button>
          <button
            type="button"
            onClick={() => onNavigate('bank_book')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Landmark className="w-3.5 h-3.5" /> Bank Book
          </button>
          <button
            type="button"
            onClick={() => onNavigate('hr_payroll')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5" /> HR Dashboard
          </button>
          <button
            type="button"
            onClick={() => onNavigate('invoicing')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
          >
            Open Invoicing <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive KPI Drilldown Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {/* 1. Cashbook & Bank Liquidity */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'liquidity' })}
          aria-pressed={isKpiSelected('liquidity')}
          title={`Cash Book: ${formatCurrency(cashBookBalance)} · Bank Book: ${formatCurrency(bankBookBalance)}`}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/40 dark:from-emerald-950/35 dark:via-slate-900 dark:to-teal-950/20 ${
            isKpiSelected('liquidity')
              ? 'border-emerald-500 ring-2 ring-emerald-500/30 dark:border-emerald-400'
              : 'border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-400 dark:hover:border-emerald-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                Cashbook &amp; Bank
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 transition-transform ${isKpiSelected('liquidity') ? 'rotate-90' : ''}`} />
          </div>
          <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatCompactCurrency(cashBankLiquidity)}
          </div>
          <div className="mt-2 space-y-0.5 text-[11px] font-mono tabular-nums">
            <div className="flex items-center justify-between gap-2 text-emerald-800 dark:text-emerald-300">
              <span className="font-sans font-medium">Cash Book ({cashAccounts.length})</span>
              <span className="font-semibold">{formatCompactCurrency(cashBookBalance)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400">
              <span className="font-sans font-medium">Bank Book ({bankAccountsList.length})</span>
              <span className="font-semibold">{formatCompactCurrency(bankBookBalance)}</span>
            </div>
          </div>
        </button>

        {/* 2. Receivables */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'receivables' })}
          aria-pressed={isKpiSelected('receivables')}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-amber-50/90 via-white to-orange-50/40 dark:from-amber-950/35 dark:via-slate-900 dark:to-orange-950/20 ${
            isKpiSelected('receivables')
              ? 'border-amber-500 ring-2 ring-amber-500/30 dark:border-amber-400'
              : 'border-amber-200/80 dark:border-amber-800/60 hover:border-amber-400 dark:hover:border-amber-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-amber-900 dark:text-amber-200 truncate">
                Receivables
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 transition-transform ${isKpiSelected('receivables') ? 'rotate-90' : ''}`} />
          </div>
          <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatCompactCurrency(totalReceivables)}
          </div>
          <div className={`mt-1.5 text-xs font-medium ${overdueInvoices.length > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
            {overdueInvoices.length} overdue · {openInvoices.length} open
          </div>
        </button>

        {/* 3. MRR */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'mrr' })}
          aria-pressed={isKpiSelected('mrr')}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-sky-50/90 via-white to-blue-50/40 dark:from-sky-950/35 dark:via-slate-900 dark:to-blue-950/20 ${
            isKpiSelected('mrr')
              ? 'border-sky-500 ring-2 ring-sky-500/30 dark:border-sky-400'
              : 'border-sky-200/80 dark:border-sky-800/60 hover:border-sky-400 dark:hover:border-sky-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                <RefreshCw className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-sky-900 dark:text-sky-200 truncate">
                Normalized MRR
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 transition-transform ${isKpiSelected('mrr') ? 'rotate-90' : ''}`} />
          </div>
          <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatCompactCurrency(mrr)}
          </div>
          <div className="mt-1.5 text-xs text-sky-700 dark:text-sky-400 font-mono tabular-nums font-medium">
            ARR {formatCompactCurrency(mrr * 12)} · {activeSubscriptions.length} plans
          </div>
        </button>

        {/* 4. Delivery */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'delivery' })}
          aria-pressed={isKpiSelected('delivery')}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-indigo-50/90 via-white to-violet-50/40 dark:from-indigo-950/35 dark:via-slate-900 dark:to-violet-950/20 ${
            isKpiSelected('delivery')
              ? 'border-indigo-500 ring-2 ring-indigo-500/30 dark:border-indigo-400'
              : 'border-indigo-200/80 dark:border-indigo-800/60 hover:border-indigo-400 dark:hover:border-indigo-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Gauge className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 truncate">
                Team Utilization
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0 transition-transform ${isKpiSelected('delivery') ? 'rotate-90' : ''}`} />
          </div>
          <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {avgUtilization}%
          </div>
          <div className="mt-1.5 text-xs text-indigo-700 dark:text-indigo-400 font-medium">
            {activeProjects.length} active · {readyToBillMilestones.length} billable
          </div>
        </button>

        {/* 5. Net Margin */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'margin' })}
          aria-pressed={isKpiSelected('margin')}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-teal-50/90 via-white to-cyan-50/40 dark:from-teal-950/35 dark:via-slate-900 dark:to-cyan-950/20 ${
            isKpiSelected('margin')
              ? 'border-teal-500 ring-2 ring-teal-500/30 dark:border-teal-400'
              : 'border-teal-200/80 dark:border-teal-800/60 hover:border-teal-400 dark:hover:border-teal-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-teal-900 dark:text-teal-200 truncate">
                Net Margin (YTD)
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0 transition-transform ${isKpiSelected('margin') ? 'rotate-90' : ''}`} />
          </div>
          <div className={`mt-3 text-2xl font-semibold font-mono tabular-nums ${netMargin >= 0 ? 'text-slate-900 dark:text-slate-100' : 'text-red-600 dark:text-red-400'}`}>
            {formatCompactCurrency(netMargin)}
          </div>
          <div className="mt-1.5 text-xs text-teal-700 dark:text-teal-400 font-mono tabular-nums font-medium">
            {marginPct}% margin · {formatCompactCurrency(totalRevenue)} rev
          </div>
        </button>

        {/* 6. Workforce & HR Pulse */}
        <button
          type="button"
          onClick={() => toggleDrilldown({ kind: 'hr_pulse' })}
          aria-pressed={isKpiSelected('hr_pulse')}
          className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-rose-50/90 via-white to-fuchsia-50/40 dark:from-rose-950/35 dark:via-slate-900 dark:to-fuchsia-950/20 ${
            isKpiSelected('hr_pulse')
              ? 'border-rose-500 ring-2 ring-rose-500/30 dark:border-rose-400'
              : 'border-rose-200/80 dark:border-rose-800/60 hover:border-rose-400 dark:hover:border-rose-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </span>
              <span className="text-xs font-semibold text-rose-900 dark:text-rose-200 truncate">
                Workforce &amp; HR
              </span>
            </div>
            <ChevronRight className={`w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 transition-transform ${isKpiSelected('hr_pulse') ? 'rotate-90' : ''}`} />
          </div>
          <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {presentTodayCount} / {activeEmployees.length}
          </div>
          <div className={`mt-1.5 text-xs font-medium ${pendingHrApprovals > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-rose-700 dark:text-rose-400'}`}>
            Present today · {pendingHrApprovals} pending
          </div>
        </button>
      </div>

      {/* Interactive Drilldown Workspace (shown whenever any KPI, Month, Tier, or Project is selected) */}
      {drilldown && (
        <div className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800/70 rounded-xl overflow-hidden">
          {/* Drilldown Header */}
          <div className="px-6 py-4 border-b border-indigo-100 dark:border-indigo-900/50 bg-gradient-to-r from-indigo-50/90 via-sky-50/60 to-white dark:from-indigo-950/40 dark:via-slate-900 dark:to-slate-900 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <BarChart3 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  Interactive Drilldown
                </div>
                <h3 className="text-base font-semibold text-indigo-950 dark:text-slate-100 mt-0.5 truncate">
                  {drilldown.kind === 'liquidity' && 'Treasury Cash & Bank Accounts Breakdown'}
                  {drilldown.kind === 'receivables' && 'Customer Receivables & Overdue Aging'}
                  {drilldown.kind === 'mrr' && 'Active Recurring Revenue & Subscription Plans'}
                  {drilldown.kind === 'delivery' && 'Resource Utilization & Billable Milestones'}
                  {drilldown.kind === 'margin' && 'YTD Revenue vs Operating Expenses Ledger'}
                  {drilldown.kind === 'hr_pulse' && 'Workforce Attendance, Payroll & Pending Approvals'}
                  {drilldown.kind === 'month' && `${drilldown.label} (${drilldown.periodKey}) Ledger Activity`}
                  {drilldown.kind === 'tier' && `${drilldown.tier} Loyalty Tier Accounts`}
                  {drilldown.kind === 'project' &&
                    `Project Detail — ${projects.find((p) => p.id === drilldown.projectId)?.name || 'Project'}`}
                </h3>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {drilldown.kind === 'liquidity' && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('cash_book')}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Open Cash Book
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('bank_book')}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                  >
                    Open Bank Book
                  </button>
                </>
              )}
              {drilldown.kind === 'receivables' && (
                <button
                  type="button"
                  onClick={() => onNavigate('invoicing')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Open Invoicing
                </button>
              )}
              {drilldown.kind === 'mrr' && (
                <button
                  type="button"
                  onClick={() => onNavigate('subscriptions')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Manage Subscriptions
                </button>
              )}
              {(drilldown.kind === 'delivery' || drilldown.kind === 'project') && (
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Open Projects
                </button>
              )}
              {(drilldown.kind === 'margin' || drilldown.kind === 'month') && (
                <button
                  type="button"
                  onClick={() => onNavigate('journal_entries')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Open Journal Entries
                </button>
              )}
              {drilldown.kind === 'hr_pulse' && (
                <button
                  type="button"
                  onClick={() => onNavigate('hr_payroll')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Open HR &amp; Payroll
                </button>
              )}
              {drilldown.kind === 'tier' && (
                <button
                  type="button"
                  onClick={() => onNavigate('accounting')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  Open Customers COA
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrilldown(null)}
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-slate-800"
                aria-label="Close drilldown"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 1. Liquidity Drilldown */}
          {drilldown.kind === 'liquidity' && (
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20">
                  <div className="text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                    Cash Book Balance ({cashAccounts.length} account{cashAccounts.length === 1 ? '' : 's'})
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatCurrency(cashBookBalance)}
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Today In: {formatCompactCurrency(todayCashFlow.receipts)} · Out: {formatCompactCurrency(todayCashFlow.payments)}
                  </div>
                </div>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Bank Book Balance ({bankAccountsList.length} account{bankAccountsList.length === 1 ? '' : 's'})
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatCurrency(bankBookBalance)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Operating &amp; reserve bank accounts
                  </div>
                </div>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Total Cash &amp; Bank Liquidity
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(cashBankLiquidity)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {cashBankAccounts.length} active Level-3 accounts
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                      <th className="py-3 px-6">Account Code</th>
                      <th className="py-3 px-4">Treasury Account</th>
                      <th className="py-3 px-4">Book</th>
                      <th className="py-3 px-4">Liquidity Share</th>
                      <th className="py-3 px-6 text-right">Current Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {cashBankAccounts.map((acc) => {
                      const share =
                        cashBankLiquidity > 0
                          ? Math.max(0, Math.round((acc.resolvedBalance / cashBankLiquidity) * 100))
                          : 0;
                      return (
                        <tr key={acc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-6 font-mono text-xs text-slate-600 dark:text-slate-400">
                            {acc.code}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                            {acc.name}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <span
                              className={`px-2 py-0.5 rounded font-medium ${
                                acc.bookRole === 'Cash'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                              }`}
                            >
                              {acc.bookRole === 'Cash' ? 'Cash Book' : 'Bank Book'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2 max-w-[160px]">
                              <div className="h-1.5 flex-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                                <div
                                  className="h-full bg-emerald-600 dark:bg-emerald-500"
                                  style={{ width: `${Math.min(100, share)}%` }}
                                />
                              </div>
                              <span className="text-xs font-mono tabular-nums text-slate-500">
                                {share}%
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold">
                            {formatCurrency(acc.resolvedBalance)}
                          </td>
                        </tr>
                      );
                    })}
                    {cashBankAccounts.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                          No Level-3 Cash or Bank accounts configured yet. Add Cash/Bank accounts under 01-001-0000 in Chart of Accounts.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {cashBankAccounts.length > 0 && (
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 font-semibold">
                        <td colSpan={4} className="py-3 px-6 text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          Total Cashbook &amp; Bank Balance
                        </td>
                        <td className="py-3 px-6 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatCurrency(cashBankLiquidity)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* 2. Receivables Drilldown */}
          {drilldown.kind === 'receivables' && (
            <div className="space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setReceivableFilter('overdue')}
                    className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      receivableFilter === 'overdue'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Overdue Only ({overdueInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceivableFilter('all')}
                    className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      receivableFilter === 'all'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    All Open Invoices ({openInvoices.length})
                  </button>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={receivableSearch}
                    onChange={(e) => setReceivableSearch(e.target.value)}
                    placeholder="Filter client or invoice #..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                      <th className="py-2.5 px-4">Invoice #</th>
                      <th className="py-2.5 px-4">Customer</th>
                      <th className="py-2.5 px-4">Due Date</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Balance Due</th>
                      <th className="py-2.5 px-4 text-right">Follow-Up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredDrilldownInvoices.map((inv) => {
                      const isPastDue = inv.dueDate < today || inv.status === 'Overdue';
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-mono text-xs">{inv.invoiceNumber}</td>
                          <td className="py-2.5 px-4 font-medium">{inv.customerName}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-xs">{inv.dueDate}</td>
                          <td className={`py-2.5 px-4 text-xs font-medium ${isPastDue ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}`}>
                            {isPastDue ? 'Overdue' : inv.status}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                            {formatCurrency(inv.balanceDue)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {permissions.edit ? (
                              <button
                                type="button"
                                disabled={remindingId === inv.id}
                                onClick={() => handleQuickRemind(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                              >
                                <Mail className="w-3 h-3" /> {remindingId === inv.id ? 'Sending...' : 'Remind'}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredDrilldownInvoices.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                          No matching open invoices found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. MRR Drilldown */}
          {drilldown.kind === 'mrr' && (
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {(['Monthly', 'Quarterly', 'Yearly'] as const).map((cycle) => {
                  const list = activeSubscriptions.filter((s) => s.billingCycle === cycle);
                  const normMrr = list.reduce((sum, s) => {
                    if (cycle === 'Monthly') return sum + s.amount;
                    if (cycle === 'Quarterly') return sum + s.amount / 3;
                    return sum + s.amount / 12;
                  }, 0);
                  return (
                    <div key={cycle} className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-xs text-slate-500 dark:text-slate-400">{cycle} Cadence · {list.length} plan(s)</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(normMrr)} / mo
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                      <th className="py-2.5 px-4">Customer</th>
                      <th className="py-2.5 px-4">Plan Name</th>
                      <th className="py-2.5 px-4">Cycle</th>
                      <th className="py-2.5 px-4">Next Billing</th>
                      <th className="py-2.5 px-4 text-right">Billed Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activeSubscriptions.map((sub) => (
                      <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-medium">{sub.customerName}</td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{sub.planName}</td>
                        <td className="py-2.5 px-4 text-xs">{sub.billingCycle}</td>
                        <td className="py-2.5 px-4 font-mono text-xs">{sub.nextBillingDate}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(sub.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. Delivery & Utilization Drilldown */}
          {drilldown.kind === 'delivery' && (
            <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                  Engineer Allocation Load
                </h4>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {activeEmployees.map((emp) => {
                    const empAllocs = allocations.filter((al) => al.employeeId === emp.id && al.status === 'Active');
                    const totalPct = Math.min(100, empAllocs.reduce((s, a) => s + a.allocationPct, 0));
                    return (
                      <div key={emp.id} className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{emp.fullName}</div>
                          <div className="text-xs text-slate-500 truncate">
                            {emp.designation} · {empAllocs.length} active assignment(s)
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 w-36">
                          <div className="h-1.5 flex-1 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                            <div
                              className={`h-full ${totalPct >= 80 ? 'bg-emerald-600' : totalPct >= 40 ? 'bg-slate-900 dark:bg-slate-200' : 'bg-amber-500'}`}
                              style={{ width: `${totalPct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-xs font-medium w-9 text-right">{totalPct}%</span>
                        </div>
                      </div>
                    );
                  })}
                  {activeEmployees.length === 0 && (
                    <div className="p-4 text-xs text-slate-500">No active employees found.</div>
                  )}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                  Completed Milestones Ready to Bill ({readyToBillMilestones.length})
                </h4>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {readyToBillMilestones.map((ms) => {
                    const proj = projects.find((p) => p.id === ms.projectId);
                    return (
                      <div key={ms.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{ms.title}</div>
                          <div className="text-xs text-slate-500 truncate">
                            {proj?.name || 'Project'} · Due {ms.dueDate}
                          </div>
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                          {formatCurrency(ms.billingAmount)}
                        </div>
                      </div>
                    );
                  })}
                  {readyToBillMilestones.length === 0 && (
                    <div className="p-4 text-xs text-slate-500">
                      No completed unbilled milestones pending invoicing right now.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 5. Net Margin Ledger Drilldown */}
          {drilldown.kind === 'margin' && (
            <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Revenue Accounts
                  </h4>
                  <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                    Total {formatCurrency(totalRevenue)}
                  </span>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-sm">
                  {revenueAccounts.map((a) => (
                    <div key={a.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-mono text-xs text-slate-400 mr-2">{a.code}</span>
                        <span className="font-medium">{a.name}</span>
                      </div>
                      <span className="font-mono tabular-nums font-semibold shrink-0">{formatCurrency(a.balance)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Operating Expense Accounts
                  </h4>
                  <span className="text-xs font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                    Total {formatCurrency(totalExpenses)}
                  </span>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-sm">
                  {expenseAccounts.map((a) => (
                    <div key={a.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-mono text-xs text-slate-400 mr-2">{a.code}</span>
                        <span className="font-medium">{a.name}</span>
                      </div>
                      <span className="font-mono tabular-nums font-semibold shrink-0">{formatCurrency(a.balance)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 6. HR Pulse Drilldown */}
          {drilldown.kind === 'hr_pulse' && (
            <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Workforce Headcount</div>
                <div className="flex justify-between"><span>Active Staff</span><span className="font-mono font-semibold">{activeEmployees.length}</span></div>
                <div className="flex justify-between"><span>On Leave Status</span><span className="font-mono font-semibold">{employees.filter((e) => e.status === 'On Leave').length}</span></div>
                <div className="flex justify-between"><span>Mobile App Enabled</span><span className="font-mono font-semibold">{employees.filter((e) => e.mobileLoginEnabled).length}</span></div>
              </div>
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Pending HR Approvals</div>
                <div className="flex justify-between"><span>Leave Applications</span><span className="font-mono font-semibold text-amber-700 dark:text-amber-400">{pendingLeavesCount}</span></div>
                <div className="flex justify-between"><span>Expense Claims</span><span className="font-mono font-semibold text-amber-700 dark:text-amber-400">{waitingClaimsCount}</span></div>
                <div className="flex justify-between"><span>Loan Requests</span><span className="font-mono font-semibold text-amber-700 dark:text-amber-400">{requestedLoansCount}</span></div>
              </div>
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Payroll Summary</div>
                <div className="flex justify-between"><span>Active Salary Base</span><span className="font-mono font-semibold">{formatCurrency(monthlySalaryPool)}</span></div>
                <div className="flex justify-between"><span>Processed Runs</span><span className="font-mono font-semibold">{formatCurrency(lastPayrollTotal)}</span></div>
                <div className="flex justify-between"><span>Checked In Today</span><span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">{presentTodayCount}</span></div>
              </div>
            </div>
          )}

          {/* 7. Month Bar Chart Drilldown */}
          {drilldown.kind === 'month' && (() => {
            const monthJEs = journalEntries.filter(
              (je) => je.entryDate?.startsWith(drilldown.periodKey) && je.status === 'Posted'
            );
            const monthInvs = invoices.filter((inv) => inv.issueDate?.startsWith(drilldown.periodKey));
            return (
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <div className="text-xs text-slate-500">Period Revenue</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(drilldown.revenue)}
                    </div>
                  </div>
                  <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <div className="text-xs text-slate-500">Period Operating Expense</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {formatCurrency(drilldown.expense)}
                    </div>
                  </div>
                  <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <div className="text-xs text-slate-500">Period Net Variance</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(drilldown.revenue - drilldown.expense)}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-4">Reference #</th>
                        <th className="py-2.5 px-4">Description</th>
                        <th className="py-2.5 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {monthJEs.slice(0, 8).map((je) => (
                        <tr key={je.id}>
                          <td className="py-2.5 px-4 font-mono text-xs">{je.entryDate}</td>
                          <td className="py-2.5 px-4 font-mono text-xs">{je.entryNumber}</td>
                          <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{je.description}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                            {formatCurrency(je.totalDebit)}
                          </td>
                        </tr>
                      ))}
                      {monthJEs.length === 0 && monthInvs.slice(0, 6).map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2.5 px-4 font-mono text-xs">{inv.issueDate}</td>
                          <td className="py-2.5 px-4 font-mono text-xs">{inv.invoiceNumber}</td>
                          <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">Invoice — {inv.customerName}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                            {formatCurrency(inv.totalAmount)}
                          </td>
                        </tr>
                      ))}
                      {monthJEs.length === 0 && monthInvs.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-xs text-slate-500">
                            No dated journal entries or invoices posted specifically in {drilldown.periodKey}; chart shows pro-rata ledger allocation.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* 8. Loyalty Tier Drilldown */}
          {drilldown.kind === 'tier' && (() => {
            const tierCustomers = customers
              .filter((c) => c.loyaltyTier === drilldown.tier)
              .sort((a, b) => b.totalSpent - a.totalSpent);
            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-6">Company / Customer</th>
                      <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Open Balance</th>
                      <th className="py-3 px-6 text-right">Lifetime Spent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {tierCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-6 font-medium">{c.companyName}</td>
                        <td className="py-3 px-4 text-xs text-slate-500">
                          {c.contactPerson} · {c.email}
                        </td>
                        <td className="py-3 px-4 text-xs">{c.status}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {formatCurrency(c.balance ?? 0)}
                        </td>
                        <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(c.totalSpent)}
                        </td>
                      </tr>
                    ))}
                    {tierCustomers.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                          No customers in the {drilldown.tier} tier yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}

          {/* 9. Project Drilldown */}
          {drilldown.kind === 'project' && (() => {
            const proj = projects.find((p) => p.id === drilldown.projectId);
            if (!proj) return null;
            const projMilestones = milestones.filter((m) => m.projectId === proj.id);
            const projAllocs = allocations.filter((a) => a.projectId === proj.id && a.status === 'Active');
            return (
              <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6 text-sm">
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Project Milestones ({projMilestones.length})
                    </span>
                    <span className="text-xs font-mono text-slate-500">
                      Contract {formatCurrency(proj.contractValue)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {projMilestones.map((m) => (
                      <div key={m.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">{m.title}</div>
                          <div className="text-xs text-slate-500 font-mono">Due {m.dueDate} · {m.status}</div>
                        </div>
                        <span className="font-mono tabular-nums font-semibold">{formatCurrency(m.billingAmount)}</span>
                      </div>
                    ))}
                    {projMilestones.length === 0 && (
                      <div className="p-4 text-xs text-slate-500">No milestones created for this project yet.</div>
                    )}
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Assigned Team ({projAllocs.length})
                    </span>
                    <span className="text-xs text-slate-500">{proj.supportModel} ({formatCurrency(proj.supportMonthlyFee)}/mo)</span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {projAllocs.map((al) => (
                      <div key={al.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">{al.employeeName}</div>
                          <div className="text-xs text-slate-500">{al.roleOnProject}</div>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-semibold">
                          {al.allocationPct}% · {formatCurrency(al.hourlyRate ?? 0)}/hr
                        </span>
                      </div>
                    ))}
                    {projAllocs.length === 0 && (
                      <div className="p-4 text-xs text-slate-500">No active resource allocations on this project.</div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Main Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-emerald-100 dark:border-emerald-900/50 bg-gradient-to-r from-emerald-50/90 via-teal-50/50 to-white dark:from-emerald-950/35 dark:via-slate-900 dark:to-slate-900 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                  Revenue vs Operating Expenses
                </h2>
                <p className="text-xs text-emerald-800/75 dark:text-slate-400">
                  Click any month column to inspect posted journal entries &amp; invoices for that period
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-slate-900 dark:bg-emerald-500 rounded-xs" />
                Revenue
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-slate-300 dark:bg-slate-600 rounded-xs" />
                Expense
              </span>
            </div>
          </div>
          <div className="p-6">
            <RevenueExpenseChart
              data={chartData}
              selectedLabel={drilldown?.kind === 'month' ? drilldown.label : null}
              onSelectPoint={(pt) =>
                toggleDrilldown({
                  kind: 'month',
                  label: pt.label,
                  periodKey: pt.periodKey || today.slice(0, 7),
                  revenue: pt.revenue,
                  expense: pt.expense,
                })
              }
            />
          </div>
        </div>

        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-6 py-4 border-b border-amber-100 dark:border-amber-900/50 bg-gradient-to-r from-amber-50/90 via-orange-50/50 to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-200 truncate">
                    Loyalty Tier Revenue
                  </h2>
                  <p className="text-[11px] text-amber-800/75 dark:text-slate-400 truncate">
                    Select a tier to list customer accounts
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('accounting')}
                className="text-xs font-medium text-amber-800 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                COA <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-6 pb-2">
              <TierBreakdownBars
                segments={tierSegments}
                selectedTier={drilldown?.kind === 'tier' ? drilldown.tier : null}
                onSelectTier={(tier) => toggleDrilldown({ kind: 'tier', tier })}
              />
            </div>
          </div>

          <div className="mx-6 mb-6 mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
            <div className="flex justify-between">
              <span>Gold Threshold</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">PKR 2,500,000+ spent</span>
            </div>
            <div className="flex justify-between">
              <span>Silver Threshold</span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">PKR 750,000+ spent</span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Operational Queues */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Payment Reminder Queue */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-rose-100 dark:border-rose-900/50 bg-gradient-to-r from-rose-50/90 via-orange-50/40 to-white dark:from-rose-950/35 dark:via-slate-900 dark:to-slate-900 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-rose-950 dark:text-rose-200">
                  Payment Reminder Queue
                </h3>
                <p className="text-xs text-rose-800/75 dark:text-slate-400">
                  Follow up on overdue or pending customer balances
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center p-0.5 bg-white/80 dark:bg-slate-800 border border-rose-200/70 dark:border-slate-700 rounded-md text-[11px]">
                <button
                  type="button"
                  onClick={() => setQueueFilter('overdue')}
                  className={`px-2 py-1 rounded font-medium whitespace-nowrap ${
                    queueFilter === 'overdue'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Overdue ({overdueInvoices.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueFilter('all_open')}
                  className={`px-2 py-1 rounded font-medium whitespace-nowrap ${
                    queueFilter === 'all_open'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Open ({openInvoices.length})
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('invoicing')}
                className="text-xs font-medium text-rose-800 hover:text-rose-950 dark:text-rose-300 dark:hover:text-rose-100 inline-flex items-center gap-1 whitespace-nowrap"
              >
                Invoicing <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {queueRows.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                {queueFilter === 'overdue'
                  ? 'All issued invoices are current. No overdue balances pending.'
                  : 'All issued invoices are paid in full.'}
              </div>
            ) : (
              queueRows.slice(0, 5).map((inv) => (
                <div key={inv.id} className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {inv.customerName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {inv.invoiceNumber} · Due {inv.dueDate} · Reminders: {inv.reminderCount || 0}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className={`text-sm font-semibold font-mono tabular-nums ${inv.dueDate < today || inv.status === 'Overdue' ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>
                      {formatCurrency(inv.balanceDue)}
                    </span>
                    {permissions.edit && (
                      <button
                        type="button"
                        disabled={remindingId === inv.id}
                        onClick={() => handleQuickRemind(inv)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        {remindingId === inv.id ? 'Sending' : 'Remind'}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Active Projects & Support SLA Health (Clickable Project Drilldown) */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-sky-100 dark:border-sky-900/50 bg-gradient-to-r from-sky-50/90 via-indigo-50/40 to-white dark:from-sky-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                <FolderKanban className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-sky-950 dark:text-sky-200">
                  Active Projects &amp; Support Models
                </h3>
                <p className="text-xs text-sky-800/75 dark:text-slate-400">
                  Click any project row to inspect milestones &amp; assigned engineers
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs font-medium text-sky-800 hover:text-sky-950 dark:text-sky-300 dark:hover:text-sky-100 inline-flex items-center gap-1 whitespace-nowrap"
            >
              Manage Projects <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {projects.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">No projects configured yet.</div>
            ) : (
              projects.slice(0, 4).map((proj) => {
                const isProjSelected = drilldown?.kind === 'project' && drilldown.projectId === proj.id;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => toggleDrilldown({ kind: 'project', projectId: proj.id })}
                    className={`w-full text-left px-6 py-3.5 space-y-2 transition-colors ${
                      isProjSelected
                        ? 'bg-sky-50/70 dark:bg-sky-950/30'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                          {proj.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {proj.customerName} · {proj.supportModel} ({formatCurrency(proj.supportMonthlyFee)}/mo)
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">{proj.status}</div>
                        <div className="text-xs font-mono tabular-nums text-sky-700 dark:text-sky-400 font-semibold">
                          {proj.progress}%
                        </div>
                      </div>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                      <div
                        className="h-full bg-sky-600 dark:bg-sky-500 transition-all duration-300"
                        style={{ width: `${proj.progress}%` }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Upcoming Subscription Renewals Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-violet-100 dark:border-violet-900/50 bg-gradient-to-r from-violet-50/90 via-indigo-50/40 to-white dark:from-violet-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-lg bg-violet-600 text-white flex items-center justify-center shrink-0">
              <RefreshCw className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-violet-950 dark:text-violet-200">
                Recurring Subscription Schedule
              </h3>
              <p className="text-xs text-violet-800/75 dark:text-slate-400">
                Active SaaS retainers &amp; upcoming automatic billing renewals
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1 text-xs font-mono tabular-nums font-semibold text-violet-800 dark:text-violet-300">
              <Banknote className="w-3.5 h-3.5" /> MRR {formatCurrency(mrr)}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('subscriptions')}
              className="text-xs font-medium text-violet-800 hover:text-violet-950 dark:text-violet-300 dark:hover:text-violet-100 inline-flex items-center gap-1 whitespace-nowrap"
            >
              View Plans <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Client</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4">Cadence</th>
                <th className="py-3 px-4">Next Billing</th>
                <th className="py-3 px-6 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {subscriptions.slice(0, 5).map((sub) => (
                <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100">{sub.customerName}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{sub.planName}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{sub.billingCycle}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {sub.nextBillingDate}
                    </span>
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(sub.amount)}
                  </td>
                </tr>
              ))}
              {subscriptions.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 px-6 text-center text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4" /> No recurring subscriptions configured yet.
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
