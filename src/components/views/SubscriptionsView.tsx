import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  FileEdit,
  Lock,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Account,
  BillingCycle,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  Invoice,
  isInvoicePosted,
  JournalEntry,
  ModulePermissions,
  Project,
  Subscription,
  SUBSCRIPTION_DUE_DAYS,
  formatCurrency,
  todayIso,
} from '../../types/cms';
import {
  AutoSchedulePostingSummary,
  createSubscription,
  deleteRecord,
  postServiceInvoiceToLedger,
  runDueSubscriptionSchedules,
  runSubscriptionBilling,
  unpostServiceInvoice,
  updateSubscription,
} from '../../services/cmsActions';
import { CsvImportModal } from '../CsvImportModal';
import { CustomerCombobox } from '../CustomerCombobox';
import { ServiceInvoicePrintModal } from '../PrintTemplates';
import type { InvoicePrintLayout } from '../../utils/invoicePdf';

export interface AutoScheduleRunInfo {
  ranAtIso: string;
  postedCount: number;
  message: string;
}

interface SubscriptionsViewProps {
  uid: string;
  subscriptions: Subscription[];
  customers: Customer[];
  projects: Project[];
  accounts: Account[];
  invoices: Invoice[];
  bankAccounts?: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  journalEntries?: JournalEntry[];
  permissions: ModulePermissions;
  isAdmin?: boolean;
  onEditInvoice?: (invoiceId: string) => void;
  onOpenInvoicing?: () => void;
  onRunAutoSchedule?: () => Promise<AutoSchedulePostingSummary>;
  lastAutoScheduleInfo?: AutoScheduleRunInfo | null;
}

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  uid,
  subscriptions,
  customers,
  projects,
  accounts,
  invoices,
  bankAccounts = [],
  companyProfile = null,
  journalEntries = [],
  permissions,
  isAdmin = false,
  onEditInvoice,
  onOpenInvoicing,
  onRunAutoSchedule,
  lastAutoScheduleInfo = null,
}) => {
  const [cycleFilter, setCycleFilter] = useState<'ALL' | BillingCycle>('ALL');
  const [subSearch, setSubSearch] = useState('');
  const [invFilter, setInvFilter] = useState<'ALL' | 'POSTED' | 'DRAFT' | 'PAID'>('ALL');
  const [invSearch, setInvSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [copyingFrom, setCopyingFrom] = useState<Subscription | null>(null);
  const [confirmDeleteSub, setConfirmDeleteSub] = useState<Subscription | null>(null);
  const [confirmUnpostInv, setConfirmUnpostInv] = useState<{
    invoice: Invoice;
    openEditorAfter: boolean;
  } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [printInvoices, setPrintInvoices] = useState<Invoice[]>([]);
  const [printInitialLayout, setPrintInitialLayout] = useState<InvoicePrintLayout | undefined>(undefined);
  const [autoRunning, setAutoRunning] = useState(false);
  const [invoiceBusyId, setInvoiceBusyId] = useState<string | null>(null);
  const [localRunInfo, setLocalRunInfo] = useState<AutoScheduleRunInfo | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    customerId: customers.find((c) => c.status !== 'Blacklisted')?.id || customers[0]?.id || '',
    projectId: '',
    planName: '',
    billingCycle: 'Monthly' as BillingCycle,
    amount: '75000',
    supportTier: 'Managed Cloud Retainer',
    nextBillingDate: todayIso(),
    autoRenew: true,
    status: 'Active' as Subscription['status'],
  });

  const today = todayIso();
  const activeSubs = subscriptions.filter((s) => s.status === 'Active');
  const autoRenewActiveCount = activeSubs.filter((s) => s.autoRenew).length;
  const dueAutoSubscriptions = useMemo(
    () =>
      activeSubs.filter((s) => {
        if (!s.autoRenew || !s.nextBillingDate || s.nextBillingDate > today) return false;
        const cust = customers.find((c) => c.id === s.customerId);
        return cust?.status !== 'Blacklisted';
      }),
    [activeSubs, customers, today]
  );

  const monthlyMrr = activeSubs.reduce((sum, s) => {
    if (s.billingCycle === 'Monthly') return sum + s.amount;
    if (s.billingCycle === 'Quarterly') return sum + s.amount / 3;
    return sum + s.amount / 12;
  }, 0);

  const cycleTotals = (['Monthly', 'Quarterly', 'Yearly'] as BillingCycle[]).map((c) => {
    const items = activeSubs.filter((s) => s.billingCycle === c);
    return {
      cycle: c,
      count: items.length,
      contracted: items.reduce((s, x) => s + x.amount, 0),
    };
  });

  const subscriptionInvoices = useMemo(
    () =>
      invoices
        .filter((i) => Boolean(i.subscriptionId))
        .sort((a, b) => {
          const dateCmp = (b.issueDate || '').localeCompare(a.issueDate || '');
          if (dateCmp !== 0) return dateCmp;
          return (b.invoiceNumber || '').localeCompare(a.invoiceNumber || '');
        }),
    [invoices]
  );

  const filtered = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return subscriptions.filter((s) => {
      if (cycleFilter !== 'ALL' && s.billingCycle !== cycleFilter) return false;
      if (!q) return true;
      const cust = customers.find((c) => c.id === s.customerId);
      const proj = s.projectId ? projects.find((p) => p.id === s.projectId) : undefined;
      const latestInv = subscriptionInvoices.find((i) => i.subscriptionId === s.id);
      const haystack = [
        s.planName,
        s.customerName,
        cust?.code,
        cust?.contactPerson,
        cust?.mobile,
        cust?.phone,
        proj?.code,
        proj?.name,
        s.supportTier,
        s.billingCycle,
        s.status,
        s.nextBillingDate,
        String(s.amount),
        s.autoRenew ? 'auto-schedule auto' : 'manual',
        latestInv?.invoiceNumber,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [subscriptions, cycleFilter, subSearch, customers, projects, subscriptionInvoices]);

  const filteredSubInvoices = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return subscriptionInvoices.filter((inv) => {
      const posted = isInvoicePosted(inv, journalEntries);
      if (invFilter === 'POSTED' && !(posted && inv.status !== 'Paid')) return false;
      if (invFilter === 'DRAFT' && posted) return false;
      if (invFilter === 'PAID' && inv.status !== 'Paid') return false;
      if (!q) return true;
      const cust = customers.find((c) => c.id === inv.customerId);
      const linkedSub = subscriptions.find((s) => s.id === inv.subscriptionId);
      const haystack = [
        inv.invoiceNumber,
        inv.customerName,
        cust?.code,
        linkedSub?.planName,
        inv.lineItems.map((li) => li.description).join(' '),
        inv.issueDate,
        inv.dueDate,
        posted ? inv.status : 'Draft',
        String(inv.totalAmount),
        String(inv.balanceDue),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [subscriptionInvoices, invFilter, invSearch, journalEntries, customers, subscriptions]);

  const subInvoiceCounts = useMemo(() => {
    let posted = 0;
    let draft = 0;
    let paid = 0;
    for (const inv of subscriptionInvoices) {
      const isPost = isInvoicePosted(inv, journalEntries);
      if (!isPost) draft++;
      else if (inv.status === 'Paid') paid++;
      else posted++;
    }
    return { all: subscriptionInvoices.length, posted, draft, paid };
  }, [subscriptionInvoices, journalEntries]);

  const canUnpostOrPost = Boolean(isAdmin || permissions.approve || permissions.edit);
  const canHardDeleteJe = Boolean(isAdmin || permissions.delete);
  const effectiveScheduleInfo = localRunInfo || lastAutoScheduleInfo;

  const openCreateModal = () => {
    setEditingSub(null);
    setCopyingFrom(null);
    setErrorMsg(null);
    setForm({
      customerId: customers.find((c) => c.status !== 'Blacklisted')?.id || customers[0]?.id || '',
      projectId: '',
      planName: '',
      billingCycle: 'Monthly',
      amount: '75000',
      supportTier: 'Managed Cloud Retainer',
      nextBillingDate: todayIso(),
      autoRenew: true,
      status: 'Active',
    });
    setModalOpen(true);
  };

  const openEditModal = (sub: Subscription) => {
    setEditingSub(sub);
    setCopyingFrom(null);
    setForm({
      customerId: sub.customerId,
      projectId: sub.projectId || '',
      planName: sub.planName,
      billingCycle: sub.billingCycle,
      amount: String(sub.amount),
      supportTier: sub.supportTier || 'Managed Cloud Retainer',
      nextBillingDate: sub.nextBillingDate || todayIso(),
      autoRenew: sub.autoRenew,
      status: sub.status,
    });
    setModalOpen(true);
  };

  const openCopyModal = (sub: Subscription) => {
    setEditingSub(null);
    setCopyingFrom(sub);
    setForm({
      customerId: sub.customerId,
      projectId: sub.projectId || '',
      planName: `${sub.planName} (Copy)`,
      billingCycle: sub.billingCycle,
      amount: String(sub.amount),
      supportTier: sub.supportTier || 'Managed Cloud Retainer',
      nextBillingDate: sub.nextBillingDate || todayIso(),
      autoRenew: sub.autoRenew,
      status: 'Active',
    });
    setModalOpen(true);
  };

  const handleCopyBillText = async () => {
    const cust = customers.find((c) => c.id === form.customerId);
    const proj = projects.find((p) => p.id === form.projectId);
    const summary = [
      `Subscription Bill: ${form.planName || 'Recurring Plan'}`,
      `Customer: ${cust ? `${cust.code ? `${cust.code} - ` : ''}${cust.companyName}` : '—'}`,
      ...(proj ? [`Project: ${proj.code} - ${proj.name}`] : []),
      `Billing Cycle: ${form.billingCycle}`,
      `Support Tier: ${form.supportTier}`,
      `Next Billing Date: ${form.nextBillingDate} (Invoice Due +${SUBSCRIPTION_DUE_DAYS} Days)`,
      `Amount: ${formatCurrency(Number(form.amount) || 0)}`,
      `Status: ${form.status} (${form.autoRenew ? 'Auto-Schedule Enabled' : 'Manual'})`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(summary);
      setToast('Copied subscription bill details to clipboard.');
      setTimeout(() => setToast(null), 3500);
    } catch {
      setToast('Clipboard copy is unavailable in this browser context.');
      setTimeout(() => setToast(null), 3500);
    }
  };

  const handleSaveSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const cust = customers.find((c) => c.id === form.customerId);
    if (!cust) return;
    if (cust.status === 'Blacklisted' && (!editingSub || form.status === 'Active')) {
      setErrorMsg(
        `Service Stopped: ${cust.companyName} is Blacklisted.${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        } Cannot create or keep an Active subscription until service is restored.`
      );
      return;
    }
    setErrorMsg(null);
    setSaving(true);
    try {
      if (editingSub) {
        await updateSubscription(editingSub.id, {
          customerId: cust.id,
          customerName: cust.companyName,
          projectId: form.projectId || undefined,
          planName: form.planName,
          billingCycle: form.billingCycle,
          amount: Number(form.amount) || 0,
          supportTier: form.supportTier,
          nextBillingDate: form.nextBillingDate,
          autoRenew: form.autoRenew,
          status: form.status,
        });
        setToast(`Updated subscription plan "${form.planName}" (${form.billingCycle}).`);
      } else {
        await createSubscription(uid, {
          customerId: cust.id,
          customerName: cust.companyName,
          projectId: form.projectId || undefined,
          planName: form.planName,
          billingCycle: form.billingCycle,
          amount: Number(form.amount) || 0,
          supportTier: form.supportTier,
          startDate: todayIso(),
          nextBillingDate: form.nextBillingDate,
          autoRenew: form.autoRenew,
          status: form.status,
        });
        setToast(`Created subscription plan "${form.planName}" (${form.billingCycle}).`);
      }
      setTimeout(() => setToast(null), 4000);
      setModalOpen(false);
      setEditingSub(null);
      setCopyingFrom(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSubscription = async (sub: Subscription) => {
    setDeletingId(sub.id);
    try {
      await deleteRecord('subscriptions', sub.id);
      setConfirmDeleteSub(null);
      setToast(`Deleted subscription plan "${sub.planName}" (${sub.customerName}).`);
      setTimeout(() => setToast(null), 4000);
    } finally {
      setDeletingId(null);
    }
  };

  const handleImportSubscriptions = async (rows: Record<string, string>[]): Promise<number> => {
    let created = 0;
    for (const row of rows) {
      const q = (row.customerCode || row.customerName || '').trim().toLowerCase();
      const cust = customers.find(
        (c) =>
          (c.code || '').toLowerCase() === q ||
          c.companyName.toLowerCase() === q ||
          c.companyName.toLowerCase().includes(q)
      );
      if (!cust || cust.status === 'Blacklisted' || !row.planName) continue;
      const rawCycle = (row.billingCycle || 'Monthly').trim();
      const cycle: BillingCycle =
        rawCycle === 'Quarterly' || rawCycle === 'Yearly' ? rawCycle : 'Monthly';
      await createSubscription(uid, {
        customerId: cust.id,
        customerName: cust.companyName,
        planName: row.planName,
        billingCycle: cycle,
        amount: Number(row.amount) || 0,
        supportTier: row.supportTier || 'Managed Cloud Retainer',
        startDate: row.startDate || todayIso(),
        nextBillingDate: row.nextBillingDate || todayIso(),
        autoRenew: String(row.autoRenew || 'true').toLowerCase() !== 'false',
        status: 'Active',
      });
      created++;
    }
    setToast(`Imported ${created} subscription plan(s) in PKR.`);
    setTimeout(() => setToast(null), 4000);
    return created;
  };

  const handleBillNow = async (sub: Subscription) => {
    const cust = customers.find((c) => c.id === sub.customerId);
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Billing Blocked: ${sub.customerName} is Blacklisted (Service Stopped).${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        }`
      );
      return;
    }
    setErrorMsg(null);
    setRunningId(sub.id);
    try {
      const unpaid = invoices
        .filter((i) => i.customerId === sub.customerId && i.status !== 'Paid' && isInvoicePosted(i, journalEntries))
        .reduce((s, i) => s + i.balanceDue, 0);
      const prevBal = Math.max(0, (cust?.openingBalance || 0) + unpaid);
      const res = await runSubscriptionBilling(uid, sub, accounts, prevBal, {
        bankAccounts,
      });
      setToast(
        `Generated & posted renewal invoice ${res.invoiceNumber} (Due ${res.dueDate}, +${SUBSCRIPTION_DUE_DAYS} days) to General Ledger.`
      );
      setTimeout(() => setToast(null), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run subscription billing cycle.');
    } finally {
      setRunningId(null);
    }
  };

  const handleRunDueAutoScheduleNow = async () => {
    setErrorMsg(null);
    setAutoRunning(true);
    try {
      const summary = onRunAutoSchedule
        ? await onRunAutoSchedule()
        : await runDueSubscriptionSchedules(uid, subscriptions, accounts, customers, invoices, bankAccounts);

      const message =
        summary.postedCount > 0
          ? `Auto-Schedule posted ${summary.postedCount} subscription invoice(s) (${summary.postedInvoices
              .map((i) => i.invoiceNumber)
              .join(', ')}) with Due Date +${SUBSCRIPTION_DUE_DAYS} days.`
          : 'Auto-Schedule checked: no due auto-renew subscriptions pending right now.';

      setLocalRunInfo({
        ranAtIso: new Date().toISOString(),
        postedCount: summary.postedCount,
        message,
      });
      setToast(message);
      setTimeout(() => setToast(null), 5500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run scheduled subscription posting.');
    } finally {
      setAutoRunning(false);
    }
  };

  const handleConfirmUnpostInvoice = async () => {
    if (!confirmUnpostInv) return;
    const { invoice, openEditorAfter } = confirmUnpostInv;
    setErrorMsg(null);
    setInvoiceBusyId(invoice.id);
    try {
      await unpostServiceInvoice(invoice, journalEntries, accounts, canHardDeleteJe);
      setConfirmUnpostInv(null);
      if (openEditorAfter && onEditInvoice) {
        onEditInvoice(invoice.id);
        return;
      }
      setToast(
        `Un-posted invoice ${invoice.invoiceNumber}. GL & Customer AR reversed — invoice is now Draft and ready for Complete Editing.`
      );
      setTimeout(() => setToast(null), 5500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to un-post subscription invoice.');
    } finally {
      setInvoiceBusyId(null);
    }
  };

  const handlePostDraftInvoice = async (inv: Invoice) => {
    const cust = customers.find((c) => c.id === inv.customerId);
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Cannot post invoice ${inv.invoiceNumber}: ${cust.companyName} is Blacklisted (Service Stopped).`
      );
      return;
    }
    setErrorMsg(null);
    setInvoiceBusyId(inv.id);
    try {
      const jeNum = await postServiceInvoiceToLedger(uid, inv, accounts, journalEntries);
      setToast(`Re-posted subscription invoice ${inv.invoiceNumber} to General Ledger (${jeNum}).`);
      setTimeout(() => setToast(null), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post subscription invoice.');
    } finally {
      setInvoiceBusyId(null);
    }
  };

  const modalSelectedCustomer = customers.find((c) => c.id === form.customerId);
  const modalBlocked =
    modalSelectedCustomer?.status === 'Blacklisted' && (!editingSub || form.status === 'Active');

  return (
    <>
    <div className={printInvoices.length > 0 ? 'print:hidden space-y-6' : 'space-y-6'}>
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}
      {errorMsg && !modalOpen && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-xs underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Auto-Schedule Posting Engine Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center shrink-0">
            <RefreshCw className={`w-4 h-4 text-indigo-600 dark:text-indigo-400 ${autoRunning ? 'animate-spin' : ''}`} />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Subscription Auto-Schedule Posting
              </h3>
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                Due Date: +{SUBSCRIPTION_DUE_DAYS} Days After Issue
              </span>
              {dueAutoSubscriptions.length > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  {dueAutoSubscriptions.length} Due Now
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {autoRenewActiveCount} active Auto-Renew plan(s) monitored automatically. On or after each plan&rsquo;s Next Billing Date, invoices post directly to GL with Due Date set {SUBSCRIPTION_DUE_DAYS} days ahead, then can be Un-Posted &amp; fully edited anytime.
            </p>
            {effectiveScheduleInfo && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Last auto-check: {effectiveScheduleInfo.ranAtIso.slice(0, 19).replace('T', ' ')} UTC · {effectiveScheduleInfo.message}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenInvoicing && (
            <button
              type="button"
              onClick={onOpenInvoicing}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Open Service Invoices
            </button>
          )}
          {canUnpostOrPost && (
            <button
              type="button"
              disabled={autoRunning}
              onClick={handleRunDueAutoScheduleNow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {autoRunning
                ? 'Running Auto-Schedule...'
                : dueAutoSubscriptions.length > 0
                  ? `Post ${dueAutoSubscriptions.length} Due Plan(s) Now`
                  : 'Run Auto-Schedule Check'}
            </button>
          )}
        </div>
      </div>

      {/* Recurring Revenue Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Normalized MRR / ARR (PKR)</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatCurrency(monthlyMrr)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            ARR {formatCurrency(monthlyMrr * 12)}
          </div>
        </div>
        {cycleTotals.map((ct) => (
          <div key={ct.cycle} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{ct.cycle} Plans</div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatCurrency(ct.contracted)}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {ct.count} active {ct.cycle.toLowerCase()} contracts
            </div>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={subSearch}
              onChange={(e) => setSubSearch(e.target.value)}
              placeholder="Search customer, plan, code, tier, invoice #..."
              aria-label="Search subscription plans"
              className="pl-9 pr-8 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-64 sm:w-72 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
            />
            {subSearch && (
              <button
                type="button"
                onClick={() => setSubSearch('')}
                aria-label="Clear subscription search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            {(['ALL', 'Monthly', 'Quarterly', 'Yearly'] as const).map((cycle) => (
              <button
                key={cycle}
                type="button"
                onClick={() => setCycleFilter(cycle)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  cycleFilter === cycle
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {cycle === 'ALL' ? 'All Plans' : cycle}
              </button>
            ))}
          </div>
        </div>

        {permissions.create && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" /> Import CSV
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Subscription Plan
            </button>
          </div>
        )}
      </div>

      {/* Inline Delete Confirmation Banner */}
      {confirmDeleteSub && (
        <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-red-800 dark:text-red-200">
            Delete <strong>{confirmDeleteSub.billingCycle}</strong> subscription plan{' '}
            <strong>&ldquo;{confirmDeleteSub.planName}&rdquo;</strong> for{' '}
            <strong>{confirmDeleteSub.customerName}</strong> ({formatCurrency(confirmDeleteSub.amount)})?
            Existing issued invoices will remain intact.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteSub(null)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingId === confirmDeleteSub.id}
              onClick={() => handleDeleteSubscription(confirmDeleteSub)}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deletingId === confirmDeleteSub.id ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}

      {/* Subscriptions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                <th className="py-3 px-6">Plan &amp; Schedule Mode</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Billing Cycle</th>
                <th className="py-3 px-4">Next Billing &amp; Latest Invoice</th>
                <th className="py-3 px-4 text-right">Plan Amount (PKR)</th>
                <th className="py-3 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {filtered.map((sub) => {
                const subCustomer = customers.find((c) => c.id === sub.customerId);
                const isCustBlacklisted = subCustomer?.status === 'Blacklisted';
                const isDueNow =
                  sub.status === 'Active' &&
                  sub.autoRenew &&
                  Boolean(sub.nextBillingDate) &&
                  sub.nextBillingDate <= today &&
                  !isCustBlacklisted;
                const latestInv = subscriptionInvoices.find((i) => i.subscriptionId === sub.id);
                const latestPosted = latestInv ? isInvoicePosted(latestInv, journalEntries) : false;

                return (
                  <tr
                    key={sub.id}
                    className={
                      isCustBlacklisted
                        ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }
                  >
                    <td className="py-3.5 px-6">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900 dark:text-slate-100">{sub.planName}</span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                            sub.autoRenew && sub.status === 'Active'
                              ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {sub.autoRenew ? 'Auto-Schedule' : 'Manual'}
                        </span>
                        {isDueNow && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            Due Today
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {sub.supportTier || 'Managed Service'} · {sub.status} · Due +{SUBSCRIPTION_DUE_DAYS}d
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                      <div>{sub.customerName}</div>
                      {isCustBlacklisted && (
                        <div className="mt-0.5 text-[11px] font-medium text-red-600 dark:text-red-400 flex items-center gap-1">
                          <Ban className="w-3 h-3 shrink-0" />
                          <span>
                            Service Stopped (Blacklisted)
                            {subCustomer?.blacklistReason ? ` · ${subCustomer.blacklistReason}` : ''}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300">{sub.billingCycle}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-slate-400" />
                        {sub.nextBillingDate}
                      </div>
                      {latestInv && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          Last: {latestInv.invoiceNumber} ({latestPosted ? 'Posted' : 'Draft'}) · Due {latestInv.dueDate}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(sub.amount)}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {permissions.create && sub.status === 'Active' && (
                          <button
                            type="button"
                            disabled={runningId === sub.id || isCustBlacklisted}
                            onClick={() => handleBillNow(sub)}
                            title={
                              isCustBlacklisted
                                ? `Billing blocked: ${subCustomer?.blacklistReason || 'Customer is Blacklisted'}`
                                : `Run billing cycle now and post invoice (Due +${SUBSCRIPTION_DUE_DAYS} days)`
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            {isCustBlacklisted
                              ? 'Service Stopped'
                              : runningId === sub.id
                                ? 'Generating...'
                                : 'Run Billing Cycle'}
                          </button>
                        )}
                        {permissions.create && (
                          <button
                            type="button"
                            onClick={() => openCopyModal(sub)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                            title="Copy Subscription Bill"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Copy Bill
                          </button>
                        )}
                        {permissions.edit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(sub)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                            title="Edit Subscription Plan"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        {permissions.delete && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSub(sub)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                            title="Delete Subscription Plan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 px-6 text-center text-sm text-slate-500">
                    {subSearch.trim()
                      ? `No recurring subscription plans match "${subSearch.trim()}".`
                      : 'No recurring subscription plans in this billing cycle.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Un-Post Confirmation Banner */}
      {confirmUnpostInv && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-sm">
                {confirmUnpostInv.openEditorAfter
                  ? `Un-Post & Edit Complete Invoice ${confirmUnpostInv.invoice.invoiceNumber}?`
                  : `Un-Post Subscription Invoice ${confirmUnpostInv.invoice.invoiceNumber}?`}
              </div>
              <div className="mt-0.5">
                This reverses the posted GL Journal Entry and Customer Receivable balance for{' '}
                <strong>{confirmUnpostInv.invoice.customerName}</strong> (
                {formatCurrency(confirmUnpostInv.invoice.totalAmount)}) and returns the invoice to editable Draft status.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={invoiceBusyId === confirmUnpostInv.invoice.id}
              onClick={() => setConfirmUnpostInv(null)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={invoiceBusyId === confirmUnpostInv.invoice.id}
              onClick={handleConfirmUnpostInvoice}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {invoiceBusyId === confirmUnpostInv.invoice.id
                ? 'Un-Posting...'
                : confirmUnpostInv.openEditorAfter
                  ? 'Confirm Un-Post & Open Complete Editor'
                  : 'Confirm Un-Post'}
            </button>
          </div>
        </div>
      )}

      {/* Posted & Generated Subscription Invoices — Post -> Un-Post -> Edit Complete Invoice */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Generated &amp; Auto-Scheduled Subscription Invoices
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Default Due Date is {SUBSCRIPTION_DUE_DAYS} days after Issue Date. After posting, click Un-Post or Un-Post &amp; Edit Invoice to modify all invoice lines, dates, taxes, discounts, and bank details, then re-post to GL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="Search invoice #, customer, plan..."
                aria-label="Search subscription invoices"
                className="pl-8 pr-7 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
              />
              {invSearch && (
                <button
                  type="button"
                  onClick={() => setInvSearch('')}
                  aria-label="Clear invoice search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {filteredSubInvoices.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPrintInitialLayout('corporate');
                    setPrintInvoices(filteredSubInvoices);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  title="Print or Save PDF for all filtered subscription invoices (1 page per invoice, Active Banks included)"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Bulk Print ({filteredSubInvoices.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintInitialLayout('letterpad');
                    setPrintInvoices(filteredSubInvoices);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 whitespace-nowrap"
                  title='Print on Pre-Printed Letterpad (2.5" Top / 3" Bottom, No Header, Bill No + Print Date)'
                >
                  <Printer className="w-3.5 h-3.5" />
                  Letterpad ({filteredSubInvoices.length})
                </button>
              </>
            )}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
              {(
                [
                  { id: 'ALL', label: `All (${subInvoiceCounts.all})` },
                  { id: 'POSTED', label: `Posted (${subInvoiceCounts.posted})` },
                  { id: 'DRAFT', label: `Draft Editable (${subInvoiceCounts.draft})` },
                  { id: 'PAID', label: `Paid (${subInvoiceCounts.paid})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInvFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    invFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                <th className="py-3 px-6">Invoice #</th>
                <th className="py-3 px-4">Customer &amp; Plan</th>
                <th className="py-3 px-4">Issue &amp; Due Date (+{SUBSCRIPTION_DUE_DAYS}d)</th>
                <th className="py-3 px-4">Ledger Status</th>
                <th className="py-3 px-4 text-right">Total (PKR)</th>
                <th className="py-3 px-4 text-right">Balance Due</th>
                <th className="py-3 px-6 text-right">Un-Post &amp; Edit Complete Invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {filteredSubInvoices.map((inv) => {
                const posted = isInvoicePosted(inv, journalEntries);
                const hasPayment = (Number(inv.paidAmount) || 0) > 0.01;
                const linkedSub = subscriptions.find((s) => s.id === inv.subscriptionId);
                const isBusyRow = invoiceBusyId === inv.id;

                return (
                  <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-6">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {inv.invoiceNumber}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {inv.lineItems.length} item(s)
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{inv.customerName}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                        {linkedSub?.planName || inv.lineItems[0]?.description || 'Recurring Plan'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <div>Issued: {inv.issueDate}</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Due: {inv.dueDate}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {posted ? inv.status : 'Draft'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                            posted
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {posted ? (
                            <>
                              <Lock className="w-2.5 h-2.5" /> Posted GL
                            </>
                          ) : (
                            'Editable Draft'
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(inv.totalAmount)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(inv.balanceDue)}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintInvoices([inv])}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          title="Print / Save PDF (includes Active Bank Accounts)"
                        >
                          <Printer className="w-3.5 h-3.5" /> Print / PDF
                        </button>
                        {posted && !hasPayment && canUnpostOrPost && (
                          <>
                            <button
                              type="button"
                              disabled={isBusyRow}
                              onClick={() => setConfirmUnpostInv({ invoice: inv, openEditorAfter: false })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50 whitespace-nowrap"
                              title="Un-post from GL and revert to Draft"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Un-Post
                            </button>
                            {onEditInvoice && permissions.edit && (
                              <button
                                type="button"
                                disabled={isBusyRow}
                                onClick={() => setConfirmUnpostInv({ invoice: inv, openEditorAfter: true })}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                                title="Un-post from GL and immediately open Complete Invoice Editor"
                              >
                                <FileEdit className="w-3.5 h-3.5" /> Un-Post &amp; Edit Invoice
                              </button>
                            )}
                          </>
                        )}

                        {!posted && (
                          <>
                            {onEditInvoice && permissions.edit && (
                              <button
                                type="button"
                                disabled={isBusyRow}
                                onClick={() => onEditInvoice(inv.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                title="Edit complete invoice (line items, dates, discounts, tax, banks, notes)"
                              >
                                <Pencil className="w-3.5 h-3.5" /> Edit Complete Invoice
                              </button>
                            )}
                            {canUnpostOrPost && (
                              <button
                                type="button"
                                disabled={isBusyRow}
                                onClick={() => handlePostDraftInvoice(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                                title="Post draft invoice to General Ledger"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {isBusyRow ? 'Posting...' : 'Post to GL'}
                              </button>
                            )}
                          </>
                        )}

                        {posted && hasPayment && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <Clock className="w-3 h-3" /> Payment Recorded
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredSubInvoices.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 px-6 text-center text-sm text-slate-500">
                    {invSearch.trim()
                      ? `No generated subscription invoices match "${invSearch.trim()}".`
                      : 'No generated subscription invoices match the current filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Subscription Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">
                {editingSub
                  ? `Edit Subscription Plan (${editingSub.billingCycle})`
                  : copyingFrom
                    ? `Copy Subscription Bill (${copyingFrom.billingCycle})`
                    : 'Create Recurring Subscription Plan (PKR)'}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyBillText}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  title="Copy formatted bill text to clipboard"
                >
                  <Copy className="w-3 h-3" />
                  Copy Text
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setEditingSub(null);
                    setCopyingFrom(null);
                  }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <form onSubmit={handleSaveSubscription} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Customer *</label>
                <CustomerCombobox
                  required
                  customers={customers}
                  value={form.customerId}
                  onChange={(nextId) => {
                    setForm({ ...form, customerId: nextId, projectId: '' });
                    setErrorMsg(null);
                  }}
                  placeholder="Select customer account..."
                />
              </div>
              {modalSelectedCustomer?.status === 'Blacklisted' && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                  <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Service Stopped — {modalSelectedCustomer.companyName} is Blacklisted
                    </div>
                    <div className="mt-0.5">
                      Reason: {modalSelectedCustomer.blacklistReason || 'Suspended by administrator.'}
                    </div>
                  </div>
                </div>
              )}
              {errorMsg && modalOpen && (
                <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Linked Project (Optional)
                </label>
                <select
                  value={form.projectId}
                  onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  <option value="">Standalone Service Plan</option>
                  {projects
                    .filter((p) => p.customerId === form.customerId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Plan Name *</label>
                <input
                  required
                  value={form.planName}
                  onChange={(e) => setForm({ ...form, planName: e.target.value })}
                  placeholder="e.g. Monthly Backend & Cloud SLA"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Cycle *</label>
                  <select
                    value={form.billingCycle}
                    onChange={(e) => setForm({ ...form, billingCycle: e.target.value as BillingCycle })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Monthly">Monthly</option>
                    <option value="Quarterly">Quarterly</option>
                    <option value="Yearly">Yearly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Amount (PKR) *</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Next Bill *</label>
                  <input
                    required
                    type="date"
                    value={form.nextBillingDate}
                    onChange={(e) => setForm({ ...form, nextBillingDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Support Tier
                  </label>
                  <select
                    value={form.supportTier}
                    onChange={(e) => setForm({ ...form, supportTier: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Dedicated SLA 24/7">Dedicated SLA 24/7</option>
                    <option value="Managed Cloud Retainer">Managed Cloud Retainer</option>
                    <option value="Standard Business Hours">Standard Business Hours</option>
                    <option value="On-Demand T&M">On-Demand T&amp;M</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Plan Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as Subscription['status'] })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Active">Active</option>
                    <option value="Paused">Paused</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.autoRenew}
                  onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Enable Auto-Schedule Posting (auto-posts invoice on Next Bill date, Due +{SUBSCRIPTION_DUE_DAYS} days)
              </label>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setEditingSub(null);
                    setCopyingFrom(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || modalBlocked}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {saving
                    ? 'Saving...'
                    : editingSub
                      ? 'Save Changes'
                      : copyingFrom
                        ? 'Save Copied Bill'
                        : 'Create Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CsvImportModal
        open={importOpen}
        title="Import Subscription Plans (PKR)"
        description="Import Yearly, Quarterly, or Monthly subscription billing plans matched by customerCode (01-002-XXXX) or customerName."
        headers={['customerCode', 'customerName', 'planName', 'billingCycle', 'amount', 'supportTier', 'nextBillingDate']}
        sampleFilename="powercrm-subscriptions-template.csv"
        sampleRows={[
          ['01-002-0001', 'Crescent Logistics (Pvt) Ltd', 'Quarterly DR & Backup SLA', 'Quarterly', '210000', 'Dedicated SLA 24/7', todayIso()],
          ['01-002-0004', 'Ravi Retail & POS Group', 'Yearly Backend Support Plan', 'Yearly', '540000', 'Standard Business Hours', todayIso()],
        ]}
        onClose={() => setImportOpen(false)}
        onImport={handleImportSubscriptions}
      />
    </div>
    <ServiceInvoicePrintModal
      invoices={printInvoices}
      customers={customers}
      projects={projects}
      bankAccounts={bankAccounts}
      companyProfile={companyProfile}
      initialLayout={printInitialLayout}
      onClose={() => {
        setPrintInvoices([]);
        setPrintInitialLayout(undefined);
      }}
    />
    </>
  );
};
