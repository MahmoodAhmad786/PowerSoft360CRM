import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  FileEdit,
  Filter,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  Account,
  EmployeeLoan,
  Invoice,
  isInvoicePosted,
  JournalEntry,
  ModulePermissions,
  Payment,
  PayrollRun,
  formatCurrency,
} from '../../types/cms';
import {
  reverseOrDeleteJournalEntry,
  unpostEmployeeLoan,
  unpostInvoicePayment,
  unpostPayrollRun,
  unpostServiceInvoice,
} from '../../services/cmsActions';

export type UnpostFormCategory =
  | 'ALL'
  | 'ServiceInvoice'
  | 'Subscription'
  | 'InvoicePayment'
  | 'CashVoucher'
  | 'BankTransfer'
  | 'Manual'
  | 'Payroll'
  | 'LoanDisbursement';

interface UnpostRowItem {
  key: string;
  category: Exclude<UnpostFormCategory, 'ALL'>;
  formLabel: string;
  docNumber: string;
  date: string;
  partyOrAccount: string;
  description: string;
  journalNumber: string;
  amount: number;
  blockedReason?: string;
  invoice?: Invoice;
  payment?: Payment;
  journalEntry?: JournalEntry;
  payroll?: PayrollRun;
  loan?: EmployeeLoan;
}

interface UnpostViewProps {
  invoices: Invoice[];
  payments: Payment[];
  journalEntries: JournalEntry[];
  payrolls: PayrollRun[];
  loans: EmployeeLoan[];
  accounts: Account[];
  permissions: ModulePermissions;
  isAdmin: boolean;
  onEditInvoice?: (invoiceId: string) => void;
}

const CATEGORY_TABS: Array<{ id: UnpostFormCategory; label: string }> = [
  { id: 'ALL', label: 'All Posted Forms' },
  { id: 'ServiceInvoice', label: 'Service Invoices' },
  { id: 'Subscription', label: 'Subscription Billing' },
  { id: 'InvoicePayment', label: 'Invoice Payments' },
  { id: 'CashVoucher', label: 'Cash Book' },
  { id: 'BankTransfer', label: 'Bank Book' },
  { id: 'Manual', label: 'Journal Vouchers' },
  { id: 'Payroll', label: 'Payroll Runs' },
  { id: 'LoanDisbursement', label: 'Employee Loans' },
];

export const UnpostView: React.FC<UnpostViewProps> = ({
  invoices,
  payments,
  journalEntries,
  payrolls,
  loans,
  accounts,
  permissions,
  isAdmin,
  onEditInvoice,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<UnpostFormCategory>('ALL');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [confirmTarget, setConfirmTarget] = useState<{
    rows: UnpostRowItem[];
    openEditorAfter?: boolean;
  } | null>(null);
  const [lastUnpostedInvoice, setLastUnpostedInvoice] = useState<{
    id: string;
    invoiceNumber: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canUnpost = isAdmin || permissions.approve || permissions.edit || permissions.delete;

  const postedRows = useMemo<UnpostRowItem[]>(() => {
    const rows: UnpostRowItem[] = [];
    const activeJournals = journalEntries.filter((je) => je.status === 'Posted');
    const claimedJeIds = new Set<string>();

    // 1. Service Invoices & Subscription Billing Invoices
    for (const inv of invoices) {
      if (!isInvoicePosted(inv, journalEntries)) continue;
      const isSub = Boolean(inv.subscriptionId);
      const linkedJe = activeJournals.find(
        (je) =>
          je.id === inv.postedJournalEntryId ||
          (je.referenceId === inv.id &&
            (je.referenceType === 'ServiceInvoice' ||
              je.referenceType === 'Subscription' ||
              je.referenceType === 'Manual'))
      );
      if (linkedJe) claimedJeIds.add(linkedJe.id);

      rows.push({
        key: `inv:${inv.id}`,
        category: isSub ? 'Subscription' : 'ServiceInvoice',
        formLabel: isSub ? 'Subscription Billing' : 'Service Invoice',
        docNumber: inv.invoiceNumber,
        date: inv.issueDate,
        partyOrAccount: inv.customerName,
        description:
          inv.lineItems.map((l) => l.description).join(', ') ||
          inv.notes ||
          'Billed services',
        journalNumber: linkedJe?.entryNumber || 'AR/Revenue Posted',
        amount: inv.totalAmount,
        blockedReason:
          (Number(inv.paidAmount) || 0) > 0.01
            ? 'Payment recorded — un-post payment first'
            : undefined,
        invoice: inv,
      });
    }

    // 2. Invoice Payments
    for (const pmt of payments) {
      const linkedJe = activeJournals.find(
        (je) => je.referenceType === 'InvoicePayment' && je.referenceId === pmt.id
      );
      if (linkedJe) claimedJeIds.add(linkedJe.id);

      rows.push({
        key: `pmt:${pmt.id}`,
        category: 'InvoicePayment',
        formLabel: 'Invoice Payment',
        docNumber: pmt.invoiceNumber,
        date: pmt.paymentDate,
        partyOrAccount: `${pmt.customerName} -> ${pmt.accountName}`,
        description: `${pmt.method}${pmt.reference ? ` · Ref: ${pmt.reference}` : ''}`,
        journalNumber: linkedJe?.entryNumber || 'GL Payment',
        amount: pmt.amount,
        payment: pmt,
      });
    }

    // 3. Paid Payroll Runs
    for (const pay of payrolls) {
      if (pay.status !== 'Paid') continue;
      const linkedJe = activeJournals.find(
        (je) => je.referenceType === 'Payroll' && je.referenceId === pay.id
      );
      if (linkedJe) claimedJeIds.add(linkedJe.id);

      const paidAcc = accounts.find((a) => a.id === pay.paidAccountId);
      rows.push({
        key: `pay:${pay.id}`,
        category: 'Payroll',
        formLabel: 'Payroll Run',
        docNumber: `PAY-${pay.period}`,
        date: pay.paidAt ? pay.paidAt.slice(0, 10) : `${pay.period}-28`,
        partyOrAccount: `${pay.employeeName}${paidAcc ? ` (${paidAcc.name})` : ''}`,
        description: `Period ${pay.period} · Base + OT - Deductions`,
        journalNumber: linkedJe?.entryNumber || 'Payroll GL',
        amount: pay.netPay,
        payroll: pay,
      });
    }

    // 4. Disbursed Employee Loans
    for (const loan of loans) {
      const linkedJe = activeJournals.find(
        (je) => je.referenceType === 'LoanDisbursement' && je.referenceId === loan.id
      );
      if (linkedJe) claimedJeIds.add(linkedJe.id);

      const blockingPayroll = payrolls.find(
        (p) => p.loanId === loan.id && p.status === 'Paid'
      );
      const disbAcc = accounts.find((a) => a.id === loan.disbursedAccountId);

      rows.push({
        key: `loan:${loan.id}`,
        category: 'LoanDisbursement',
        formLabel: 'Employee Loan',
        docNumber: `LN-${loan.issueDate.replace(/-/g, '').slice(2)}`,
        date: loan.issueDate,
        partyOrAccount: `${loan.employeeName}${disbAcc ? ` <- ${disbAcc.name}` : ''}`,
        description: `${loan.loanType}${loan.reason ? ` · ${loan.reason}` : ''}`,
        journalNumber: linkedJe?.entryNumber || 'Loan GL',
        amount: loan.principalAmount,
        blockedReason: blockingPayroll
          ? `Used in Paid Payroll (${blockingPayroll.period})`
          : undefined,
        loan,
      });
    }

    // 5. Cash Book, Bank Book, and Standalone Journal Vouchers
    for (const je of activeJournals) {
      if (claimedJeIds.has(je.id)) continue;

      let cat: UnpostRowItem['category'] = 'Manual';
      let label = 'Journal Voucher';
      if (je.referenceType === 'CashVoucher') {
        cat = 'CashVoucher';
        label = 'Cash Book';
      } else if (je.referenceType === 'BankTransfer') {
        cat = 'BankTransfer';
        label = 'Bank Book';
      } else if (je.referenceType === 'ServiceInvoice') {
        cat = 'ServiceInvoice';
        label = 'Service Invoice JE';
      } else if (je.referenceType === 'Subscription') {
        cat = 'Subscription';
        label = 'Subscription JE';
      } else if (je.referenceType === 'InvoicePayment') {
        cat = 'InvoicePayment';
        label = 'Payment JE';
      } else if (je.referenceType === 'Payroll') {
        cat = 'Payroll';
        label = 'Payroll JE';
      } else if (je.referenceType === 'LoanDisbursement') {
        cat = 'LoanDisbursement';
        label = 'Loan JE';
      }

      const summaryAccounts = je.lines
        .map((l) => `${l.accountCode} ${l.accountName}`)
        .slice(0, 2)
        .join(' <-> ');

      rows.push({
        key: `je:${je.id}`,
        category: cat,
        formLabel: label,
        docNumber: je.entryNumber,
        date: je.entryDate,
        partyOrAccount: summaryAccounts || 'General Ledger',
        description: je.description,
        journalNumber: je.entryNumber,
        amount: je.totalDebit,
        journalEntry: je,
      });
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }, [invoices, payments, journalEntries, payrolls, loans, accounts]);

  const categoryCounts = useMemo(() => {
    const counts: Record<UnpostFormCategory, number> = {
      ALL: postedRows.length,
      ServiceInvoice: 0,
      Subscription: 0,
      InvoicePayment: 0,
      CashVoucher: 0,
      BankTransfer: 0,
      Manual: 0,
      Payroll: 0,
      LoanDisbursement: 0,
    };
    for (const r of postedRows) {
      counts[r.category]++;
    }
    return counts;
  }, [postedRows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return postedRows.filter((row) => {
      if (categoryFilter !== 'ALL' && row.category !== categoryFilter) return false;
      if (dateFrom && row.date < dateFrom) return false;
      if (dateTo && row.date > dateTo) return false;
      if (q) {
        const hay = `${row.formLabel} ${row.docNumber} ${row.partyOrAccount} ${row.description} ${row.journalNumber}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [postedRows, categoryFilter, dateFrom, dateTo, search]);

  const selectableFiltered = useMemo(
    () => filtered.filter((r) => !r.blockedReason),
    [filtered]
  );

  const allSelectableChecked =
    selectableFiltered.length > 0 &&
    selectableFiltered.every((r) => selectedKeys.includes(r.key));

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleSelectAll = () => {
    if (allSelectableChecked) {
      const visibleKeys = new Set(selectableFiltered.map((r) => r.key));
      setSelectedKeys((prev) => prev.filter((k) => !visibleKeys.has(k)));
    } else {
      const merged = new Set([...selectedKeys, ...selectableFiltered.map((r) => r.key)]);
      setSelectedKeys(Array.from(merged));
    }
  };

  const canHardDelete = Boolean(isAdmin || permissions.delete);

  const executeSingleUnpost = async (row: UnpostRowItem) => {
    if (row.invoice) {
      await unpostServiceInvoice(row.invoice, journalEntries, accounts, canHardDelete);
    } else if (row.payment) {
      await unpostInvoicePayment(row.payment, invoices, journalEntries, accounts, canHardDelete);
    } else if (row.payroll) {
      await unpostPayrollRun(row.payroll, journalEntries, accounts, loans, canHardDelete);
    } else if (row.loan) {
      await unpostEmployeeLoan(row.loan, payrolls, journalEntries, accounts, canHardDelete);
    } else if (row.journalEntry) {
      await reverseOrDeleteJournalEntry(row.journalEntry, accounts, canHardDelete);
    }
  };

  const handleConfirmUnpost = async () => {
    if (!confirmTarget || confirmTarget.rows.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    let successCount = 0;
    const processedKeys: string[] = [];
    let unpostedInv: Invoice | undefined;

    try {
      for (const item of confirmTarget.rows) {
        if (item.blockedReason) continue;
        await executeSingleUnpost(item);
        if (item.invoice) unpostedInv = item.invoice;
        successCount++;
        processedKeys.push(item.key);
      }
      const shouldOpenEditor = Boolean(confirmTarget.openEditorAfter && unpostedInv && onEditInvoice);
      setSelectedKeys((prev) => prev.filter((k) => !processedKeys.includes(k)));
      setConfirmTarget(null);

      if (shouldOpenEditor && unpostedInv && onEditInvoice) {
        onEditInvoice(unpostedInv.id);
        return;
      }

      if (confirmTarget.rows.length === 1 && unpostedInv) {
        setLastUnpostedInvoice({ id: unpostedInv.id, invoiceNumber: unpostedInv.invoiceNumber });
      } else {
        setLastUnpostedInvoice(null);
      }

      setToast(
        `Un-posted ${successCount} posted record(s) and reversed General Ledger & Chart of Accounts balances.`
      );
      setTimeout(() => setToast(null), 6000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete un-post.');
    } finally {
      setBusy(false);
    }
  };

  const totalFilteredValue = filtered.reduce((s, r) => s + r.amount, 0);

  return (
    <div className="space-y-6">
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg flex flex-wrap items-center justify-between gap-3">
          <span>{toast}</span>
          {lastUnpostedInvoice && onEditInvoice && (
            <button
              type="button"
              onClick={() => onEditInvoice(lastUnpostedInvoice.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <FileEdit className="w-3.5 h-3.5" />
              Edit Complete Invoice ({lastUnpostedInvoice.invoiceNumber})
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Header & Bulk Un-Post Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Centralized Un-Post Forms &amp; Vouchers
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Un-post Service Invoices, Subscription Bills, Invoice Payments, Cash/Bank Book Vouchers, Journal Entries, Payroll Runs, or Employee Loans to reverse GL balances and return drafts for editing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canUnpost && selectedKeys.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const chosen = postedRows.filter(
                  (r) => selectedKeys.includes(r.key) && !r.blockedReason
                );
                if (chosen.length > 0) setConfirmTarget({ rows: chosen });
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Un-Post Selected ({selectedKeys.length})
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Posted Forms</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {postedRows.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Posted Invoices &amp; Subs</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {categoryCounts.ServiceInvoice + categoryCounts.Subscription}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Cash, Bank &amp; Journals</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {categoryCounts.CashVoucher + categoryCounts.BankTransfer + categoryCounts.Manual}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Filtered Posted Value</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {formatCurrency(totalFilteredValue)}
          </div>
        </div>
      </div>

      {/* Inline Confirmation Banner */}
      {confirmTarget && confirmTarget.rows.length > 0 && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-sm">
                {confirmTarget.openEditorAfter && confirmTarget.rows[0]
                  ? `Confirm Un-Post & Edit Complete Invoice (${confirmTarget.rows[0].docNumber})?`
                  : `Confirm Un-Post of ${confirmTarget.rows.length} Posted Form(s)?`}
              </div>
              <div className="mt-0.5">
                {confirmTarget.rows.length === 1
                  ? `${confirmTarget.rows[0].formLabel} (${confirmTarget.rows[0].docNumber}) — ${formatCurrency(confirmTarget.rows[0].amount)} will be reversed from the General Ledger & Account Balances.`
                  : `${confirmTarget.rows.map((c) => c.docNumber).slice(0, 5).join(', ')}${confirmTarget.rows.length > 5 ? ` +${confirmTarget.rows.length - 5} more` : ''} will be reversed from the General Ledger.`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmTarget(null)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmUnpost}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {busy
                ? 'Un-Posting...'
                : confirmTarget.openEditorAfter
                  ? 'Confirm Un-Post & Open Editor'
                  : 'Confirm Un-Post'}
            </button>
          </div>
        </div>
      )}

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
        {CATEGORY_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setCategoryFilter(t.id);
              setSelectedKeys([]);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              categoryFilter === t.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.label} ({categoryCounts[t.id]})
          </button>
        ))}
      </div>

      {/* Search & Date Filter Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by invoice #, voucher #, customer, employee, or narration..."
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          <label className="text-slate-500">From:</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
          />
          <label className="text-slate-500">To:</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
          />
          {(search || dateFrom || dateTo || categoryFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDateFrom('');
                setDateTo('');
                setCategoryFilter('ALL');
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Unified Posted Forms Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                <th className="py-3 pl-5 pr-2 w-10">
                  {canUnpost && (
                    <input
                      type="checkbox"
                      checked={allSelectableChecked}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300 dark:border-slate-600"
                      aria-label="Select all un-postable records"
                    />
                  )}
                </th>
                <th className="py-3 px-4">Form / Source</th>
                <th className="py-3 px-4">Document / Voucher #</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Party / Ledger Accounts</th>
                <th className="py-3 px-4">GL Ref</th>
                <th className="py-3 px-4 text-right">Amount (PKR)</th>
                <th className="py-3 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {filtered.map((row) => {
                const isBlocked = Boolean(row.blockedReason);
                const isChecked = selectedKeys.includes(row.key);

                return (
                  <tr key={row.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 pl-5 pr-2">
                      {canUnpost && (
                        <input
                          type="checkbox"
                          disabled={isBlocked}
                          checked={isChecked}
                          onChange={() => toggleSelect(row.key)}
                          className="rounded border-slate-300 dark:border-slate-600 disabled:opacity-30"
                          title={row.blockedReason || `Select ${row.docNumber}`}
                        />
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                        <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        {row.formLabel}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {row.docNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {row.date}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {row.partyOrAccount}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-md">
                        {row.description}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500">
                      {row.journalNumber}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(row.amount)}
                    </td>
                    <td className="py-3 px-6 text-right">
                      {isBlocked ? (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400"
                          title={row.blockedReason}
                        >
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          {row.blockedReason}
                        </span>
                      ) : canUnpost ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmTarget({ rows: [row] })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Un-Post
                          </button>
                          {row.invoice && onEditInvoice && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmTarget({ rows: [row], openEditorAfter: true })}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                              title="Un-post from GL and immediately open Complete Invoice Editor"
                            >
                              <FileEdit className="w-3.5 h-3.5" />
                              Un-Post &amp; Edit
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">View Only</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 px-6 text-center text-sm text-slate-500">
                    No posted forms match the current filter.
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
