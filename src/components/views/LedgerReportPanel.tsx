import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Calendar,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Landmark,
  Layers,
  Printer,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import {
  Account,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  Invoice,
  JournalEntry,
  Payment,
  Project,
  formatCurrency,
  isInvoicePosted,
  todayIso,
} from '../../types/cms';
import {
  downloadServiceInvoicesPdf,
  InvoicePrintLayout,
  resolvePrintableInvoiceBankAccounts,
  triggerBrowserPrint,
} from '../../utils/invoicePdf';
import {
  downloadAccountLedgerPdf,
  downloadVoucherPdf,
  formatLedgerBalance,
  getJournalSourceLabel,
  getVoucherDocumentTitle,
  LedgerTransactionRow,
} from '../../utils/ledgerPdf';
import {
  CashReceiptPrintModal,
  PowersoftLogo,
  PrintableReceiptItem,
  ServiceInvoicePrintModal,
  cleanAddressLines,
  useCompanyBranding,
} from '../PrintTemplates';

export type LedgerAccountCategory =
  | 'ALL'
  | 'Customer'
  | 'CashBank'
  | 'Asset'
  | 'Liability'
  | 'Equity'
  | 'Revenue'
  | 'Expense';

export type LedgerSourceFilter =
  | 'ALL'
  | 'Invoices'
  | 'Payments'
  | 'CashBank'
  | 'PayrollLoan'
  | 'Manual';

export function findLinkedInvoiceAndPayment(
  je: JournalEntry,
  invoices: Invoice[],
  payments: Payment[]
): { invoice?: Invoice; payment?: Payment } {
  let payment: Payment | undefined;
  let invoice: Invoice | undefined;

  if (je.referenceType === 'ServiceInvoice' || je.referenceType === 'Subscription') {
    if (je.referenceId) {
      invoice = invoices.find((inv) => inv.id === je.referenceId);
    }
  } else if (je.referenceType === 'InvoicePayment' && je.referenceId) {
    payment = payments.find((p) => p.id === je.referenceId);
    if (payment?.invoiceId) {
      invoice = invoices.find((inv) => inv.id === payment!.invoiceId);
    }
  }

  // Fallback: match invoice number in narration or line memos (e.g., INV-2026-0001)
  if (!invoice) {
    const haystack = `${je.description || ''} ${je.lines.map((l) => l.memo || '').join(' ')}`;
    const match = haystack.match(/\bINV-[A-Z0-9-]+\b/i);
    if (match) {
      const token = match[0].toUpperCase();
      invoice = invoices.find((inv) => inv.invoiceNumber.toUpperCase() === token);
    }
  }

  if (!payment && invoice && je.referenceType === 'InvoicePayment') {
    payment = payments.find((p) => p.invoiceId === invoice!.id);
  }

  return { invoice, payment };
}

export function buildVoucherReceiptItem(
  je: JournalEntry,
  accounts: Account[],
  payments: Payment[],
  invoices: Invoice[]
): PrintableReceiptItem | null {
  const { invoice, payment } = findLinkedInvoiceAndPayment(je, invoices, payments);
  const cashBankLine = je.lines.find((l) => {
    const acc = accounts.find((a) => a.id === l.accountId || a.code === l.accountCode);
    return acc && (acc.subType === 'Cash' || acc.subType === 'Bank');
  });
  const counterLine =
    je.lines.find((l) => l !== cashBankLine) || je.lines[1] || je.lines[0];

  const isReceiptEntry =
    je.referenceType === 'InvoicePayment' ||
    (je.entryNumber || '').toUpperCase().startsWith('CRV') ||
    (je.entryNumber || '').toUpperCase().startsWith('BRV') ||
    Boolean(cashBankLine && cashBankLine.debit > 0);

  if (!isReceiptEntry) return null;

  const amount =
    cashBankLine && cashBankLine.debit > 0
      ? cashBankLine.debit
      : payment?.amount || je.totalDebit;
  if (!(amount > 0)) return null;

  const counterAcc = counterLine
    ? accounts.find((a) => a.id === counterLine.accountId || a.code === counterLine.accountCode)
    : undefined;

  return {
    voucherNo: je.entryNumber,
    referenceNo:
      payment?.reference ||
      je.lines.find((l) => l.referenceNo)?.referenceNo ||
      invoice?.invoiceNumber ||
      '',
    date: je.entryDate,
    customerIdCode: counterAcc?.code || counterLine?.accountCode || '—',
    receivedFrom:
      invoice?.customerName ||
      counterAcc?.name ||
      counterLine?.accountName ||
      'Account Holder',
    address: counterAcc?.address || undefined,
    cityPhone:
      [counterAcc?.mobile, counterAcc?.phone].filter(Boolean).join(' · ') || undefined,
    narration: counterLine?.memo || je.description || 'Payment Receipt',
    amount,
    depositAccountName: cashBankLine?.accountName || payment?.accountName,
    paymentMode:
      payment?.method ||
      ((je.entryNumber || '').toUpperCase().startsWith('BRV') ? 'Bank Transfer' : 'Cash'),
  };
}

function matchesSourceFilter(je: JournalEntry, filter: LedgerSourceFilter): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'Invoices') {
    return je.referenceType === 'ServiceInvoice' || je.referenceType === 'Subscription';
  }
  if (filter === 'Payments') {
    return je.referenceType === 'InvoicePayment';
  }
  if (filter === 'CashBank') {
    return je.referenceType === 'CashVoucher' || je.referenceType === 'BankTransfer';
  }
  if (filter === 'PayrollLoan') {
    return je.referenceType === 'Payroll' || je.referenceType === 'LoanDisbursement';
  }
  return je.referenceType === 'Manual' || !je.referenceType;
}

function accountMatchesCategory(acc: Account, cat: LedgerAccountCategory): boolean {
  if (cat === 'ALL') return true;
  if (cat === 'Customer') return acc.subType === 'Customer';
  if (cat === 'CashBank') return acc.subType === 'Cash' || acc.subType === 'Bank';
  return acc.accountType === cat;
}

/* ============================================================================
   VOUCHER DRILLDOWN MODAL
   ============================================================================ */
export const VoucherDrilldownModal: React.FC<{
  entry: JournalEntry;
  accounts: Account[];
  invoices: Invoice[];
  payments: Payment[];
  companyProfile?: CompanyProfile | null;
  onClose: () => void;
  onOpenInvoice?: (invoice: Invoice) => void;
  onJumpToAccountLedger?: (accountId: string) => void;
  onOpenReceiptPrint?: (receipt: PrintableReceiptItem) => void;
  onNotice?: (msg: string) => void;
}> = ({
  entry,
  accounts,
  invoices,
  payments,
  companyProfile,
  onClose,
  onOpenInvoice,
  onJumpToAccountLedger,
  onOpenReceiptPrint,
  onNotice,
}) => {
  const [branding] = useCompanyBranding(companyProfile);
  const [savingPdf, setSavingPdf] = useState(false);

  const { invoice: linkedInvoice, payment: linkedPayment } = useMemo(
    () => findLinkedInvoiceAndPayment(entry, invoices, payments),
    [entry, invoices, payments]
  );

  const receiptItem = useMemo(
    () => buildVoucherReceiptItem(entry, accounts, payments, invoices),
    [entry, accounts, payments, invoices]
  );

  const handleSavePdf = async () => {
    setSavingPdf(true);
    try {
      const filename = await downloadVoucherPdf({
        entry,
        linkedInvoice,
        linkedPayment,
        branding,
      });
      onNotice?.(`Saved voucher PDF: ${filename}`);
    } finally {
      setSavingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto print:hidden">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Top Action Bar */}
        <div className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {entry.entryNumber}
              </span>
              <span className="text-slate-400">·</span>
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                {getJournalSourceLabel(entry)}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-medium ${
                  entry.status === 'Posted'
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                }`}
              >
                {entry.status}
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">
              {getVoucherDocumentTitle(entry)}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {linkedInvoice && onOpenInvoice && (
              <button
                type="button"
                onClick={() => onOpenInvoice(linkedInvoice)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 text-white hover:bg-sky-700"
              >
                <FileText className="w-3.5 h-3.5" />
                Open Invoice {linkedInvoice.invoiceNumber}
              </button>
            )}
            {receiptItem && onOpenReceiptPrint && (
              <button
                type="button"
                onClick={() => onOpenReceiptPrint(receiptItem)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50"
              >
                <Receipt className="w-3.5 h-3.5" />
                Print Receipt
              </button>
            )}
            <button
              type="button"
              disabled={savingPdf}
              onClick={handleSavePdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {savingPdf ? 'Generating...' : 'Save Voucher PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close voucher drilldown"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Voucher Body */}
        <div className="p-6 space-y-5 text-sm">
          {/* Corporate Mini Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="bg-white rounded-md p-1.5 border border-slate-200">
                <PowersoftLogo branding={branding} compact />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  {branding.companyName}
                </div>
                {cleanAddressLines(branding) && <div>{cleanAddressLines(branding)}</div>}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
              <span className="text-slate-500">Voucher Date:</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                {entry.entryDate}
              </span>
              <span className="text-slate-500">Reference Type:</span>
              <span className="font-medium text-slate-800 dark:text-slate-200 text-right">
                {entry.referenceType}
              </span>
              {entry.referenceId && (
                <>
                  <span className="text-slate-500">Source Ref ID:</span>
                  <span className="font-mono text-slate-600 dark:text-slate-400 text-right truncate max-w-[160px]">
                    {entry.referenceId}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Narration & Linked Document Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Voucher Narration
              </div>
              <div className="text-sm text-slate-900 dark:text-slate-100">
                {entry.description || '—'}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Linked Documents
              </div>
              {linkedInvoice ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {linkedInvoice.invoiceNumber}
                    </span>
                    <span className="text-slate-500"> · {linkedInvoice.customerName}</span>
                    <div className="text-[11px] text-slate-500">
                      Total {formatCurrency(linkedInvoice.totalAmount)} · Balance{' '}
                      {formatCurrency(linkedInvoice.balanceDue)} ({linkedInvoice.status})
                    </div>
                  </div>
                  {onOpenInvoice && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(linkedInvoice)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/30 font-medium shrink-0"
                    >
                      Inspect <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-500">No linked invoice document.</div>
              )}
              {linkedPayment && (
                <div className="pt-1 border-t border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
                  Payment: <span className="font-medium">{linkedPayment.method}</span> ·{' '}
                  <span className="font-mono">{formatCurrency(linkedPayment.amount)}</span>
                  {linkedPayment.reference ? ` · Ref: ${linkedPayment.reference}` : ''}
                </div>
              )}
            </div>
          </div>

          {/* Balanced Double-Entry Lines */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Ledger Account</th>
                  <th className="py-2.5 px-4">Memo / Tracking Refs</th>
                  <th className="py-2.5 px-4 text-right">Debit (PKR)</th>
                  <th className="py-2.5 px-4 text-right">Credit (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {entry.lines.map((line, idx) => {
                  const matchedAcct = accounts.find(
                    (a) => a.id === line.accountId || a.code === line.accountCode
                  );
                  const refs = [
                    line.memo,
                    line.referenceNo ? `Ref: ${line.referenceNo}` : '',
                    line.lcNo ? `LC: ${line.lcNo}` : '',
                    line.clrNo ? `CLR: ${line.clrNo}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <tr
                      key={`${line.accountId}_${idx}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-500">
                        {line.accountCode}
                      </td>
                      <td className="py-2.5 px-4">
                        {matchedAcct && onJumpToAccountLedger ? (
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToAccountLedger(matchedAcct.id);
                              onClose();
                            }}
                            className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 inline-flex items-center gap-1 text-left"
                            title="Switch Ledger Report to this account"
                          >
                            <span>{line.accountName}</span>
                            <ArrowRight className="w-3 h-3 opacity-60" />
                          </button>
                        ) : (
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {line.accountName}
                          </span>
                        )}
                        {matchedAcct && (
                          <div className="text-[11px] text-slate-400">
                            {matchedAcct.accountType} · {matchedAcct.subType}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        {refs || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {line.debit > 0 ? formatCurrency(line.debit) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {line.credit > 0 ? formatCurrency(line.credit) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 dark:bg-slate-800/70 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100">
                  <td colSpan={3} className="py-3 px-4">
                    Balanced Voucher Total (PKR)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatCurrency(entry.totalDebit)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatCurrency(entry.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   INVOICE DRILLDOWN MODAL
   ============================================================================ */
export const InvoiceDrilldownModal: React.FC<{
  invoice: Invoice;
  customers: Customer[];
  projects?: Project[];
  payments: Payment[];
  journalEntries: JournalEntry[];
  bankAccounts?: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  onClose: () => void;
  onOpenVoucher?: (entry: JournalEntry) => void;
  onOpenInvoicePrint?: (invoice: Invoice, layout: InvoicePrintLayout) => void;
  onNotice?: (msg: string) => void;
}> = ({
  invoice,
  customers,
  projects = [],
  payments,
  journalEntries,
  bankAccounts = [],
  companyProfile,
  onClose,
  onOpenVoucher,
  onOpenInvoicePrint,
  onNotice,
}) => {
  const [branding] = useCompanyBranding(companyProfile);
  const [savingPdf, setSavingPdf] = useState(false);

  const customer = customers.find((c) => c.id === invoice.customerId);
  const project = invoice.projectId
    ? projects.find((p) => p.id === invoice.projectId)
    : undefined;
  const posted = isInvoicePosted(invoice);
  const printableBanks = useMemo(
    () => resolvePrintableInvoiceBankAccounts(invoice, bankAccounts),
    [invoice, bankAccounts]
  );

  const invoicePayments = useMemo(
    () => payments.filter((p) => p.invoiceId === invoice.id),
    [payments, invoice.id]
  );

  const linkedVouchers = useMemo(() => {
    const paymentIds = new Set(invoicePayments.map((p) => p.id));
    const invToken = invoice.invoiceNumber.toUpperCase();
    return journalEntries.filter((je) => {
      if (
        (je.referenceType === 'ServiceInvoice' || je.referenceType === 'Subscription') &&
        je.referenceId === invoice.id
      ) {
        return true;
      }
      if (je.referenceType === 'InvoicePayment' && je.referenceId && paymentIds.has(je.referenceId)) {
        return true;
      }
      const text = `${je.description || ''} ${je.lines.map((l) => l.memo || '').join(' ')}`.toUpperCase();
      return text.includes(invToken);
    });
  }, [journalEntries, invoice, invoicePayments]);

  const handleDownloadPdf = async (layoutMode: InvoicePrintLayout = 'corporate') => {
    setSavingPdf(true);
    try {
      const filename = await downloadServiceInvoicesPdf([invoice], {
        customers,
        projects,
        bankAccounts,
        branding,
        layoutMode,
      });
      onNotice?.(`Saved invoice PDF: ${filename}`);
    } finally {
      setSavingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto print:hidden">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Top Bar */}
        <div className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                #{invoice.invoiceNumber}
              </span>
              <span className="text-slate-400">·</span>
              <span
                className={`font-semibold ${
                  posted
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {posted ? `${invoice.status} · Posted to GL` : 'Draft · Un-Posted'}
              </span>
              {(invoice.subscriptionId || invoice.billingMode) && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">
                    {invoice.subscriptionId
                      ? 'Subscription Billing'
                      : invoice.billingMode === 'employee_hours'
                      ? 'Employee Hours'
                      : invoice.billingMode === 'combined'
                      ? 'Combined Billing'
                      : 'Service Billing'}
                  </span>
                </>
              )}
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">
              {invoice.customerName}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenInvoicePrint && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenInvoicePrint(invoice, 'corporate')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print A4
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInvoicePrint(invoice, 'letterpad')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Letterpad
                </button>
              </>
            )}
            <button
              type="button"
              disabled={savingPdf}
              onClick={() => handleDownloadPdf('corporate')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {savingPdf ? 'Saving...' : 'Save Invoice PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close invoice drilldown"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Invoice Content */}
        <div className="p-6 space-y-5 text-sm">
          {/* Customer & Invoice Dates */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 text-xs">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Billed To
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {invoice.customerName}
              </div>
              {customer?.code && (
                <div className="font-mono text-slate-500">Account: {customer.code}</div>
              )}
              {customer?.contactPerson && (
                <div className="text-slate-600 dark:text-slate-300">
                  Attn: {customer.contactPerson}
                  {customer.mobile ? ` · ${customer.mobile}` : ''}
                </div>
              )}
              {customer?.address && (
                <div className="text-slate-500">{customer.address}</div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 content-start">
              <span className="text-slate-500">Issue Date:</span>
              <span className="font-mono font-medium text-right text-slate-900 dark:text-slate-100">
                {invoice.issueDate}
              </span>
              <span className="text-slate-500">Due Date:</span>
              <span className="font-mono font-medium text-right text-slate-900 dark:text-slate-100">
                {invoice.dueDate}
              </span>
              {project && (
                <>
                  <span className="text-slate-500">Project:</span>
                  <span className="font-medium text-right text-slate-900 dark:text-slate-100">
                    {project.code} · {project.name}
                  </span>
                </>
              )}
              {invoice.postedAt && (
                <>
                  <span className="text-slate-500">Posted At:</span>
                  <span className="font-mono text-right text-slate-800 dark:text-slate-200">
                    {invoice.postedAt.slice(0, 10)}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Line Items */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="py-2.5 px-4 w-10">#</th>
                  <th className="py-2.5 px-4">Service / Resource Description</th>
                  <th className="py-2.5 px-4 text-right">Qty / Hrs</th>
                  <th className="py-2.5 px-4 text-right">Rate (PKR)</th>
                  <th className="py-2.5 px-4 text-right">Amount (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {invoice.lineItems.map((li, idx) => {
                  const isEmp = li.lineType === 'employee_hours';
                  const hrs = Number(li.workingHours ?? li.qty) || 0;
                  const rateVal = Number(li.hourlyRate ?? li.unitPrice) || 0;
                  return (
                    <tr key={idx}>
                      <td className="py-2.5 px-4 font-mono text-slate-400">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 px-4">
                        {isEmp && li.employeeName && (
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {li.employeeName}
                            {li.employeeCode ? ` (${li.employeeCode})` : ''}
                            {li.roleOnProject || li.employeeDesignation
                              ? ` · ${li.roleOnProject || li.employeeDesignation}`
                              : ''}
                          </div>
                        )}
                        <div
                          className={
                            isEmp && li.employeeName
                              ? 'text-slate-700 dark:text-slate-300'
                              : 'font-semibold text-slate-900 dark:text-slate-100'
                          }
                        >
                          {li.description}
                        </div>
                        {li.taskDetails && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {li.taskDetails}
                          </div>
                        )}
                        {isEmp && (li.periodFrom || li.periodTo) && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Period: {li.periodFrom || '—'} to {li.periodTo || '—'}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {isEmp ? `${hrs.toFixed(2)} hrs` : li.qty}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatCurrency(rateVal)}
                        {isEmp ? '/hr' : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(li.total)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals & Payment / GL Vouchers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-3">
              {/* Linked GL Vouchers */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Linked GL Journal Vouchers ({linkedVouchers.length})
                </div>
                {linkedVouchers.length > 0 ? (
                  <div className="space-y-2">
                    {linkedVouchers.map((je) => (
                      <div
                        key={je.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {je.entryNumber} · {je.entryDate}
                          </div>
                          <div className="text-slate-500 truncate">{je.description}</div>
                        </div>
                        {onOpenVoucher && (
                          <button
                            type="button"
                            onClick={() => onOpenVoucher(je)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium shrink-0 hover:opacity-90"
                          >
                            Voucher <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    {posted
                      ? 'No matching GL voucher found by reference.'
                      : 'Draft invoice — GL voucher posts upon Finalize & Post.'}
                  </div>
                )}
              </div>

              {/* Recorded Payments */}
              {invoicePayments.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Receipts Applied ({invoicePayments.length})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {invoicePayments.map((pmt) => (
                      <div key={pmt.id} className="py-1.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {pmt.method}
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            · {pmt.paymentDate}
                            {pmt.reference ? ` (${pmt.reference})` : ''}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          +{formatCurrency(pmt.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {printableBanks.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-1.5 text-xs">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Remittance Bank Accounts
                  </div>
                  {printableBanks.map((ba) => (
                    <div key={ba.id || ba.accountNumber} className="text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {ba.bankName}
                      </span>{' '}
                      · A/C: <span className="font-mono">{ba.accountNumber}</span>
                      {ba.iban ? ` · IBAN: ${ba.iban}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Totals Breakdown */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2 text-xs self-start">
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Subtotal</span>
                <span className="font-mono tabular-nums font-medium">
                  {formatCurrency(invoice.subtotal)}
                </span>
              </div>
              {invoice.discountAmount > 0 && (
                <div className="flex justify-between py-1 text-rose-600 dark:text-rose-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatCurrency(invoice.discountAmount)}
                  </span>
                </div>
              )}
              {invoice.includePreviousBalance && invoice.previousBalanceAmount > 0 && (
                <div className="flex justify-between py-1">
                  <span className="text-slate-500">Previous Balance B/F</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(invoice.previousBalanceAmount)}
                  </span>
                </div>
              )}
              <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-slate-100">
                <span>Total Invoice Amount</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(invoice.totalAmount)}
                </span>
              </div>
              <div className="flex justify-between py-1 text-emerald-700 dark:text-emerald-400">
                <span>Amount Paid</span>
                <span className="font-mono tabular-nums font-semibold">
                  {formatCurrency(invoice.paidAmount)}
                </span>
              </div>
              <div className="flex justify-between py-2 border-t-2 border-slate-900 dark:border-slate-600 text-sm font-bold">
                <span>Net Balance Due</span>
                <span
                  className={`font-mono tabular-nums ${
                    invoice.balanceDue > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {formatCurrency(invoice.balanceDue)}
                </span>
              </div>
              {invoice.notes && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-slate-500">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Notes:</span>{' '}
                  {invoice.notes}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   MAIN ACCOUNT / GENERAL LEDGER REPORT PANEL
   ============================================================================ */
interface LedgerReportPanelProps {
  accounts: Account[];
  customers: Customer[];
  journalEntries: JournalEntry[];
  invoices: Invoice[];
  payments: Payment[];
  projects?: Project[];
  bankAccounts?: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  selectedAccountId: string;
  onSelectAccountId: (accountId: string) => void;
  fromDate: string;
  toDate: string;
  onChangeFromDate: (d: string) => void;
  onChangeToDate: (d: string) => void;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export const LedgerReportPanel: React.FC<LedgerReportPanelProps> = ({
  accounts,
  customers,
  journalEntries,
  invoices,
  payments,
  projects = [],
  bankAccounts = [],
  companyProfile,
  selectedAccountId,
  onSelectAccountId,
  fromDate,
  toDate,
  onChangeFromDate,
  onChangeToDate,
  onNotice,
  onError,
}) => {
  const [branding] = useCompanyBranding(companyProfile);
  const [categoryFilter, setCategoryFilter] = useState<LedgerAccountCategory>('ALL');
  const [accountQuery, setAccountQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<LedgerSourceFilter>('ALL');
  const [txSearch, setTxSearch] = useState('');
  const [savingPdf, setSavingPdf] = useState(false);

  // Drilldown state
  const [drilldownVoucher, setDrilldownVoucher] = useState<JournalEntry | null>(null);
  const [drilldownInvoice, setDrilldownInvoice] = useState<Invoice | null>(null);
  const [printInvoices, setPrintInvoices] = useState<{
    items: Invoice[];
    layout: InvoicePrintLayout;
  } | null>(null);
  const [printReceipts, setPrintReceipts] = useState<PrintableReceiptItem[] | null>(null);

  const level3Accounts = useMemo(
    () => accounts.filter((a) => a.level === 3).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const filteredAccountOptions = useMemo(() => {
    const q = accountQuery.trim().toLowerCase();
    return level3Accounts.filter((a) => {
      if (!accountMatchesCategory(a, categoryFilter)) return false;
      if (!q) return true;
      return (
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.subType.toLowerCase().includes(q) ||
        a.accountType.toLowerCase().includes(q)
      );
    });
  }, [level3Accounts, categoryFilter, accountQuery]);

  const activeAccount = useMemo(() => {
    return (
      level3Accounts.find((a) => a.id === selectedAccountId) ||
      filteredAccountOptions[0] ||
      level3Accounts[0] ||
      null
    );
  }, [level3Accounts, selectedAccountId, filteredAccountOptions]);

  // Compute chronological ledger with backward-reconciled opening balance from activeAccount.balance
  const ledgerComputation = useMemo(() => {
    if (!activeAccount) {
      return {
        openingBalance: 0,
        closingBalance: 0,
        totalDebit: 0,
        totalCredit: 0,
        periodRows: [] as LedgerTransactionRow[],
      };
    }

    const lineDelta = (debit: number, credit: number) =>
      activeAccount.normalBalance === 'Debit' ? debit - credit : credit - debit;

    const matchingEntries: Array<{
      je: JournalEntry;
      lineIdx: number;
      debit: number;
      credit: number;
      memo: string;
      referenceNo?: string;
      lcNo?: string;
      clrNo?: string;
    }> = [];

    for (const je of journalEntries) {
      if (je.status !== 'Posted') continue;
      je.lines.forEach((line, lineIdx) => {
        if (line.accountId === activeAccount.id || line.accountCode === activeAccount.code) {
          matchingEntries.push({
            je,
            lineIdx,
            debit: Number(line.debit) || 0,
            credit: Number(line.credit) || 0,
            memo: line.memo || '',
            referenceNo: line.referenceNo,
            lcNo: line.lcNo,
            clrNo: line.clrNo,
          });
        }
      });
    }

    matchingEntries.sort((a, b) => {
      const dateCmp = (a.je.entryDate || '').localeCompare(b.je.entryDate || '');
      if (dateCmp !== 0) return dateCmp;
      const numCmp = (a.je.entryNumber || '').localeCompare(b.je.entryNumber || '');
      if (numCmp !== 0) return numCmp;
      return a.lineIdx - b.lineIdx;
    });

    // All posted activity on or after `fromDate` (or all activity when fromDate is empty)
    const deltaOnOrAfterStart = matchingEntries.reduce((sum, item) => {
      if (fromDate && item.je.entryDate < fromDate) return sum;
      return sum + lineDelta(item.debit, item.credit);
    }, 0);

    const openingBalance = Number(((activeAccount.balance || 0) - deltaOnOrAfterStart).toFixed(2));

    let running = openingBalance;
    let totalDebit = 0;
    let totalCredit = 0;
    const periodRows: LedgerTransactionRow[] = [];

    for (const item of matchingEntries) {
      if (fromDate && item.je.entryDate < fromDate) continue;
      if (toDate && item.je.entryDate > toDate) continue;

      running = Number((running + lineDelta(item.debit, item.credit)).toFixed(2));
      totalDebit = Number((totalDebit + item.debit).toFixed(2));
      totalCredit = Number((totalCredit + item.credit).toFixed(2));

      const contraLines = item.je.lines.filter((_, idx) => idx !== item.lineIdx);
      const contraLabel =
        contraLines.length === 0
          ? item.je.description
          : contraLines.length === 1
          ? `${contraLines[0].accountCode} · ${contraLines[0].accountName}`
          : `${contraLines[0].accountCode} · ${contraLines[0].accountName} (+${contraLines.length - 1})`;

      const refs = [
        item.referenceNo ? `Ref:${item.referenceNo}` : '',
        item.lcNo ? `LC:${item.lcNo}` : '',
        item.clrNo ? `CLR:${item.clrNo}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const { invoice: linkedInvoice, payment: linkedPayment } = findLinkedInvoiceAndPayment(
        item.je,
        invoices,
        payments
      );

      periodRows.push({
        key: `${item.je.id}_${item.lineIdx}`,
        entry: item.je,
        lineIndex: item.lineIdx,
        date: item.je.entryDate,
        voucherNo: item.je.entryNumber,
        sourceLabel: getJournalSourceLabel(item.je),
        contraLabel,
        narration: item.memo || item.je.description || '—',
        referenceText: refs,
        debit: item.debit,
        credit: item.credit,
        runningBalance: running,
        linkedInvoice,
        linkedPayment,
      });
    }

    return {
      openingBalance,
      closingBalance: running,
      totalDebit,
      totalCredit,
      periodRows,
    };
  }, [activeAccount, journalEntries, fromDate, toDate, invoices, payments]);

  const visibleRows = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return ledgerComputation.periodRows.filter((row) => {
      if (!matchesSourceFilter(row.entry, sourceFilter)) return false;
      if (!q) return true;
      return (
        row.voucherNo.toLowerCase().includes(q) ||
        row.sourceLabel.toLowerCase().includes(q) ||
        row.contraLabel.toLowerCase().includes(q) ||
        row.narration.toLowerCase().includes(q) ||
        row.referenceText.toLowerCase().includes(q) ||
        (row.linkedInvoice?.invoiceNumber || '').toLowerCase().includes(q) ||
        (row.linkedInvoice?.customerName || '').toLowerCase().includes(q)
      );
    });
  }, [ledgerComputation.periodRows, sourceFilter, txSearch]);

  const isFilteredView = sourceFilter !== 'ALL' || txSearch.trim().length > 0;

  const setDatePreset = (preset: 'thisMonth' | 'lastMonth' | 'thisYear' | 'all') => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const fmt = (dt: Date) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
        dt.getDate()
      ).padStart(2, '0')}`;
    if (preset === 'thisMonth') {
      onChangeFromDate(fmt(new Date(y, m, 1)));
      onChangeToDate(fmt(new Date(y, m + 1, 0)));
    } else if (preset === 'lastMonth') {
      onChangeFromDate(fmt(new Date(y, m - 1, 1)));
      onChangeToDate(fmt(new Date(y, m, 0)));
    } else if (preset === 'thisYear') {
      onChangeFromDate(`${y}-01-01`);
      onChangeToDate(todayIso());
    } else {
      onChangeFromDate('');
      onChangeToDate('');
    }
  };

  const handleExportCsv = () => {
    if (!activeAccount) return;
    const openFmt = formatLedgerBalance(
      ledgerComputation.openingBalance,
      activeAccount.normalBalance
    );
    const closeFmt = formatLedgerBalance(
      ledgerComputation.closingBalance,
      activeAccount.normalBalance
    );
    const csvRows = [
      [
        'Account Code',
        'Account Name',
        'Date',
        'Voucher #',
        'Source',
        'Invoice #',
        'Contra Account',
        'Narration',
        'Debit (PKR)',
        'Credit (PKR)',
        'Running Balance (PKR)',
        'Dr/Cr',
      ],
      [
        activeAccount.code,
        `"${activeAccount.name.replace(/"/g, '""')}"`,
        fromDate || 'Opening',
        'OPENING',
        'Balance b/f',
        '',
        '',
        '"Opening Balance b/f"',
        '0.00',
        '0.00',
        Math.abs(ledgerComputation.openingBalance).toFixed(2),
        openFmt.side,
      ],
      ...visibleRows.map((row) => {
        const rbFmt = formatLedgerBalance(row.runningBalance, activeAccount.normalBalance);
        return [
          activeAccount.code,
          `"${activeAccount.name.replace(/"/g, '""')}"`,
          row.date,
          row.voucherNo,
          `"${row.sourceLabel}"`,
          row.linkedInvoice?.invoiceNumber || '',
          `"${row.contraLabel.replace(/"/g, '""')}"`,
          `"${row.narration.replace(/"/g, '""')}"`,
          row.debit.toFixed(2),
          row.credit.toFixed(2),
          Math.abs(row.runningBalance).toFixed(2),
          rbFmt.side,
        ];
      }),
      [
        activeAccount.code,
        `"${activeAccount.name.replace(/"/g, '""')}"`,
        toDate || todayIso(),
        'CLOSING',
        'Period Totals & c/f',
        '',
        '',
        '"Closing Balance c/f"',
        ledgerComputation.totalDebit.toFixed(2),
        ledgerComputation.totalCredit.toFixed(2),
        Math.abs(ledgerComputation.closingBalance).toFixed(2),
        closeFmt.side,
      ],
    ];
    const csv = csvRows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-${activeAccount.code}-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotice?.(`Exported Ledger CSV for ${activeAccount.code} — ${activeAccount.name}.`);
  };

  const handleSaveLedgerPdf = async () => {
    if (!activeAccount) return;
    setSavingPdf(true);
    try {
      const filename = await downloadAccountLedgerPdf({
        account: activeAccount,
        fromDate,
        toDate,
        openingBalance: ledgerComputation.openingBalance,
        closingBalance: ledgerComputation.closingBalance,
        totalDebit: ledgerComputation.totalDebit,
        totalCredit: ledgerComputation.totalCredit,
        rows: visibleRows,
        branding,
      });
      onNotice?.(`Saved Ledger PDF: ${filename}`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Unable to generate Ledger PDF.');
    } finally {
      setSavingPdf(false);
    }
  };

  const hasSubPrintModalOpen = Boolean(printInvoices || printReceipts);
  const openFmt = activeAccount
    ? formatLedgerBalance(ledgerComputation.openingBalance, activeAccount.normalBalance)
    : null;
  const closeFmt = activeAccount
    ? formatLedgerBalance(ledgerComputation.closingBalance, activeAccount.normalBalance)
    : null;

  return (
    <div className="space-y-4">
      <div className={hasSubPrintModalOpen ? 'print:hidden space-y-4' : 'space-y-4'}>
        {/* Print-only Corporate Letterhead Header for Account Ledger */}
        {activeAccount && (
          <div className="hidden print:flex bg-white text-slate-900 border-b-2 border-slate-900 pb-4 items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <PowersoftLogo branding={branding} compact />
              <div className="text-xs text-slate-600 space-y-0.5">
                <div className="font-bold text-slate-900">{branding.companyName}</div>
                {cleanAddressLines(branding) && <div>{cleanAddressLines(branding)}</div>}
                {branding.phone && <div>Tel: {branding.phone}</div>}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                General Ledger Statement (PKR)
              </div>
              <div className="text-sm font-bold text-slate-900">
                {activeAccount.code} — {activeAccount.name}
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                {fromDate || toDate
                  ? `${fromDate || 'Beginning'} to ${toDate || 'Present'}`
                  : 'All Dates'}
              </div>
            </div>
          </div>
        )}

        {/* Filter & Export Toolbar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Account Ledger Report &amp; Document Drilldown
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Inspect running balances across any COA, Customer, Cash, or Bank account and drill directly into Vouchers or Invoices.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!activeAccount}
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={!activeAccount || savingPdf}
                onClick={handleSaveLedgerPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {savingPdf ? 'Generating PDF...' : 'Save Ledger PDF'}
              </button>
              <button
                type="button"
                disabled={!activeAccount}
                onClick={() => {
                  const ok = triggerBrowserPrint();
                  if (!ok) {
                    onError?.(
                      'Browser print dialog is blocked in this preview frame. Use Save Ledger PDF or Export CSV instead.'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Ledger
              </button>
            </div>
          </div>

          {/* Account Category Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'All Accounts' },
                { id: 'Customer', label: 'Customers' },
                { id: 'CashBank', label: 'Cash & Bank' },
                { id: 'Asset', label: 'Assets' },
                { id: 'Liability', label: 'Liabilities' },
                { id: 'Equity', label: 'Equity' },
                { id: 'Revenue', label: 'Revenue' },
                { id: 'Expense', label: 'Expenses' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat.id);
                  const firstMatch = level3Accounts.find((a) => accountMatchesCategory(a, cat.id));
                  if (firstMatch && (!activeAccount || !accountMatchesCategory(activeAccount, cat.id))) {
                    onSelectAccountId(firstMatch.id);
                  }
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  categoryFilter === cat.id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Primary Controls Grid */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Filter Account List
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  value={accountQuery}
                  onChange={(e) => setAccountQuery(e.target.value)}
                  placeholder="Code or name..."
                  className="w-full pl-8 pr-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Ledger Account ({filteredAccountOptions.length})
              </label>
              <select
                value={activeAccount?.id || ''}
                onChange={(e) => onSelectAccountId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-medium"
              >
                {filteredAccountOptions.length === 0 ? (
                  <option value="">No matching accounts</option>
                ) : (
                  filteredAccountOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({a.subType}) · {formatCurrency(a.balance)}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                From Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => onChangeFromDate(e.target.value)}
                  className="w-full pl-8 pr-2 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                To Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => onChangeToDate(e.target.value)}
                  className="w-full pl-8 pr-2 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Source Type
              </label>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as LedgerSourceFilter)}
                className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              >
                <option value="ALL">All Sources</option>
                <option value="Invoices">Invoices / Billing</option>
                <option value="Payments">Payments / Receipts</option>
                <option value="CashBank">Cash &amp; Bank Vouchers</option>
                <option value="PayrollLoan">Payroll &amp; Loans</option>
                <option value="Manual">Manual Journals</option>
              </select>
            </div>
          </div>

          {/* Quick Date Presets & Transaction Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 mr-1">Period:</span>
              <button
                type="button"
                onClick={() => setDatePreset('thisMonth')}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => setDatePreset('lastMonth')}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Last Month
              </button>
              <button
                type="button"
                onClick={() => setDatePreset('thisYear')}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                This Year
              </button>
              <button
                type="button"
                onClick={() => setDatePreset('all')}
                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                All Dates
              </button>
            </div>

            <div className="relative w-full sm:w-72 text-xs">
              <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Search voucher #, invoice #, memo..."
                className="w-full pl-8 pr-7 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              />
              {txSearch && (
                <button
                  type="button"
                  onClick={() => setTxSearch('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Account Banner & 4 KPI Cards */}
        {activeAccount ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Opening Balance {fromDate ? `(as of ${fromDate})` : '(b/f)'}
                </div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {openFmt?.formatted}{' '}
                  <span className="text-xs font-semibold text-slate-500">{openFmt?.side}</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Period Total Debit
                </div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatCurrency(ledgerComputation.totalDebit)}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Period Total Credit
                </div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {formatCurrency(ledgerComputation.totalCredit)}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Closing Balance {toDate ? `(as of ${toDate})` : '(c/f)'}
                </div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {closeFmt?.formatted}{' '}
                  <span className="text-xs font-semibold">{closeFmt?.side}</span>
                </div>
              </div>
            </div>

            {/* Main Ledger Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {activeAccount.subType === 'Customer' ? (
                    <Building2 className="w-4 h-4 text-sky-600" />
                  ) : activeAccount.subType === 'Bank' || activeAccount.subType === 'Cash' ? (
                    <Landmark className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Layers className="w-4 h-4 text-slate-500" />
                  )}
                  <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                    {activeAccount.code}
                  </span>
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {activeAccount.name}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {activeAccount.accountType} · {activeAccount.subType}
                  </span>
                  <span className="text-slate-500">
                    ({activeAccount.normalBalance} Normal)
                  </span>
                </div>

                <div className="text-xs text-slate-500 font-mono">
                  {isFilteredView
                    ? `Showing ${visibleRows.length} of ${ledgerComputation.periodRows.length} entries`
                    : `${visibleRows.length} posted transaction(s)`}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Voucher / Doc #</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Source</th>
                      <th className="py-2.5 px-4">Particulars / Contra Account</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Debit (PKR)</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Credit (PKR)</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Balance</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap print:hidden">
                        Drilldown
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {/* Opening Balance Row */}
                    <tr className="bg-slate-50/90 dark:bg-slate-800/30 font-semibold">
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                        {fromDate || 'Opening'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">OPENING</td>
                      <td className="py-2.5 px-3 text-slate-500">—</td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        Opening Balance Brought Forward (b/f)
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-400">—</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {openFmt?.formatted}{' '}
                        <span className="text-[11px] text-slate-500">{openFmt?.side}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-400 print:hidden">—</td>
                    </tr>

                    {visibleRows.map((row) => {
                      const rb = formatLedgerBalance(
                        row.runningBalance,
                        activeAccount.normalBalance
                      );
                      return (
                        <tr
                          key={row.key}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setDrilldownVoucher(row.entry)}
                              className="font-mono font-semibold text-sky-700 dark:text-sky-400 hover:underline text-left"
                              title="Inspect Voucher Details"
                            >
                              {row.voucherNo}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {row.sourceLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 max-w-md">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {row.contraLabel}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {row.narration}
                              {row.referenceText ? ` · ${row.referenceText}` : ''}
                            </div>
                            {row.linkedInvoice && (
                              <button
                                type="button"
                                onClick={() => setDrilldownInvoice(row.linkedInvoice!)}
                                className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 text-[11px] font-mono hover:bg-sky-100 dark:hover:bg-sky-950/50"
                              >
                                <FileText className="w-3 h-3" />
                                {row.linkedInvoice.invoiceNumber}
                                <span className="font-sans">
                                  ({row.linkedInvoice.status})
                                </span>
                              </button>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {row.debit > 0 ? formatCurrency(row.debit) : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {row.credit > 0 ? formatCurrency(row.credit) : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                            <span
                              className={
                                rb.isOpposite
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }
                            >
                              {rb.formatted}
                            </span>{' '}
                            <span className="text-[11px] text-slate-500">{rb.side}</span>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap print:hidden">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDrilldownVoucher(row.entry)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                              >
                                <Receipt className="w-3 h-3" />
                                Voucher
                              </button>
                              {row.linkedInvoice && (
                                <button
                                  type="button"
                                  onClick={() => setDrilldownInvoice(row.linkedInvoice!)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/30 font-medium"
                                >
                                  <FileText className="w-3 h-3" />
                                  Invoice
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {visibleRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 px-4 text-center text-xs text-slate-500 dark:text-slate-400"
                        >
                          No posted transactions found for {activeAccount.code} — {activeAccount.name} in the selected filter range.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 dark:bg-slate-800/70 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-slate-100">
                      <td colSpan={4} className="py-3 px-4">
                        Period Totals &amp; Closing Balance Carried Forward (c/f)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatCurrency(ledgerComputation.totalDebit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatCurrency(ledgerComputation.totalCredit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {closeFmt?.formatted}{' '}
                        <span className="text-[11px] text-slate-500">{closeFmt?.side}</span>
                      </td>
                      <td className="py-3 px-4 print:hidden" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center text-sm text-slate-500">
            No Level-3 posting accounts found in Chart of Accounts. Add accounts under 3-Level Chart of Accounts first.
          </div>
        )}
      </div>

      {/* Voucher Drilldown Modal */}
      {drilldownVoucher && (
        <VoucherDrilldownModal
          entry={drilldownVoucher}
          accounts={accounts}
          invoices={invoices}
          payments={payments}
          companyProfile={companyProfile}
          onClose={() => setDrilldownVoucher(null)}
          onOpenInvoice={(inv) => {
            setDrilldownVoucher(null);
            setDrilldownInvoice(inv);
          }}
          onJumpToAccountLedger={(accountId) => onSelectAccountId(accountId)}
          onOpenReceiptPrint={(rcpt) => setPrintReceipts([rcpt])}
          onNotice={onNotice}
        />
      )}

      {/* Invoice Drilldown Modal */}
      {drilldownInvoice && (
        <InvoiceDrilldownModal
          invoice={drilldownInvoice}
          customers={customers}
          projects={projects}
          payments={payments}
          journalEntries={journalEntries}
          bankAccounts={bankAccounts}
          companyProfile={companyProfile}
          onClose={() => setDrilldownInvoice(null)}
          onOpenVoucher={(je) => {
            setDrilldownInvoice(null);
            setDrilldownVoucher(je);
          }}
          onOpenInvoicePrint={(inv, layout) =>
            setPrintInvoices({ items: [inv], layout })
          }
          onNotice={onNotice}
        />
      )}

      {/* Printable Corporate / Letterpad Invoice Modal */}
      {printInvoices && (
        <ServiceInvoicePrintModal
          invoices={printInvoices.items}
          customers={customers}
          projects={projects}
          bankAccounts={bankAccounts}
          companyProfile={companyProfile}
          initialLayout={printInvoices.layout}
          onClose={() => setPrintInvoices(null)}
        />
      )}

      {/* Printable Official Receipt Modal */}
      {printReceipts && (
        <CashReceiptPrintModal
          receipts={printReceipts}
          accounts={accounts}
          companyProfile={companyProfile}
          onClose={() => setPrintReceipts(null)}
        />
      )}
    </div>
  );
};
