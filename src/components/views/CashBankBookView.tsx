import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Landmark,
  MoreHorizontal,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  Account,
  CompanyProfile,
  JournalEntry,
  ModulePermissions,
  classifyCashBankRole,
  formatCurrency,
  todayIso,
} from '../../types/cms';
import {
  reverseOrDeleteJournalEntry,
  saveCashBankVoucherBatch,
} from '../../services/cmsActions';
import {
  CashReceiptPrintModal,
  PowersoftLogo,
  PrintableReceiptItem,
  cleanAddressLines,
  useCompanyBranding,
} from '../PrintTemplates';
import { triggerBrowserPrint } from '../../utils/invoicePdf';

interface CashBankBookViewProps {
  uid: string;
  accounts: Account[];
  journalEntries: JournalEntry[];
  permissions: ModulePermissions;
  isAdmin: boolean;
  companyProfile?: CompanyProfile | null;
  initialBookMode?: 'Cash' | 'Bank';
  lockBookMode?: boolean;
  onNotice?: (msg: string) => void;
}

interface VoucherDraftRow {
  tempId: string;
  voucherNo: string;
  counterAccountId: string;
  narration: string;
  amount: string;
}

interface SavedVoucherRow {
  entry: JournalEntry;
  voucherNo: string;
  counterAccountId: string;
  counterAccountCode: string;
  counterAccountName: string;
  narration: string;
  amount: number;
}

interface ActivityLedgerRow {
  id: string;
  entryDate: string;
  voucherNo: string;
  direction: 'Receipt' | 'Payment';
  counterCode: string;
  counterName: string;
  narration: string;
  amount: number;
}

interface FrozenCashBankSnapshot {
  savedReceipts: SavedVoucherRow[];
  savedPayments: SavedVoucherRow[];
  receiptDrafts: VoucherDraftRow[];
  paymentDrafts: VoucherDraftRow[];
  openingBalance: number;
  totalReceipts: number;
  totalPayments: number;
  closingBalance: number;
  liveBalance: number;
  monthSummary: { count: number; receipts: number; payments: number };
  daysWithEntries: Set<number>;
  accountActivityCount: number;
  displayedActivityRows: ActivityLedgerRow[];
}

const MONTHS = [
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

function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function formatBookHeaderDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: '2-digit',
  });
}

function buildNextVoucherCode(prefix: string, dateStr: string, seq: number): string {
  const clean = dateStr.replace(/-/g, '');
  const yymm = clean.slice(2, 6) || '2611';
  return `${prefix}-${yymm}${String(seq).padStart(4, '0')}`;
}

export const CashBankBookView: React.FC<CashBankBookViewProps> = ({
  uid,
  accounts,
  journalEntries,
  permissions,
  isAdmin,
  companyProfile,
  initialBookMode = 'Cash',
  lockBookMode = false,
  onNotice,
}) => {
  const [companyBranding] = useCompanyBranding(companyProfile);
  const [bookMode, setBookMode] = useState<'Cash' | 'Bank'>(initialBookMode);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso());
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [activeSection, setActiveSection] = useState<'receipt' | 'payment'>('receipt');
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const savingRef = useRef(false);
  const [frozenView, setFrozenView] = useState<FrozenCashBankSnapshot | null>(null);
  const [localToast, setLocalToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    if (onNotice) {
      onNotice(msg);
    } else {
      setLocalToast(msg);
      setTimeout(() => setLocalToast(null), 4500);
    }
  };

  // Draft rows per section
  const [receiptDrafts, setReceiptDrafts] = useState<VoucherDraftRow[]>([]);
  const [paymentDrafts, setPaymentDrafts] = useState<VoucherDraftRow[]>([]);

  // Searchable Account Lookup Modal ("..." button)
  const [lookupTarget, setLookupTarget] = useState<
    | { kind: 'bookAccount' }
    | { kind: 'row'; section: 'receipt' | 'payment'; tempId: string }
    | null
  >(null);
  const [lookupQuery, setLookupQuery] = useState('');

  const level3Accounts = useMemo(
    () => accounts.filter((a) => a.level === 3).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  // Identify Cash & Bank accounts whether tagged via subType ('Cash' / 'Bank') OR added under 01-001-* Current & Liquid Assets
  const allCashBankAccounts = useMemo(
    () => level3Accounts.filter((a) => classifyCashBankRole(a) !== null),
    [level3Accounts]
  );

  const cashAccounts = useMemo(
    () => allCashBankAccounts.filter((a) => classifyCashBankRole(a) === 'Cash'),
    [allCashBankAccounts]
  );

  const bankAccounts = useMemo(
    () => allCashBankAccounts.filter((a) => classifyCashBankRole(a) === 'Bank'),
    [allCashBankAccounts]
  );

  const bookAccounts = useMemo(() => {
    const modeMatches = bookMode === 'Cash' ? cashAccounts : bankAccounts;
    if (modeMatches.length > 0) return modeMatches;
    return allCashBankAccounts;
  }, [bookMode, cashAccounts, bankAccounts, allCashBankAccounts]);

  const activeBookAccount = useMemo(
    () =>
      bookAccounts.find((a) => a.id === selectedAccountId) ||
      bookAccounts[0] ||
      null,
    [bookAccounts, selectedAccountId]
  );

  useEffect(() => {
    if (bookAccounts.length === 0) {
      if (selectedAccountId !== '') setSelectedAccountId('');
      return;
    }
    if (!bookAccounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(bookAccounts[0].id);
    }
  }, [bookAccounts, selectedAccountId]);

  const parsedYear = Number(selectedDate.slice(0, 4)) || new Date().getFullYear();
  const parsedMonth0 = Math.max(0, Math.min(11, (Number(selectedDate.slice(5, 7)) || 1) - 1));
  const parsedDay = Number(selectedDate.slice(8, 10)) || 1;
  const daysInMonth = getDaysInMonth(parsedYear, parsedMonth0);

  // Extract posted journal entries affecting activeBookAccount
  const postedEntriesForAccount = useMemo(() => {
    if (!activeBookAccount) return [];
    return journalEntries.filter(
      (je) =>
        je.status !== 'Reversed' &&
        je.lines.some((l) => l.accountId === activeBookAccount.id)
    );
  }, [journalEntries, activeBookAccount]);

  // Days in selected month that have activity on the active Cash/Bank account
  const activeMonthPrefix = `${parsedYear}-${String(parsedMonth0 + 1).padStart(2, '0')}-`;
  const [activityScope, setActivityScope] = useState<'month' | 'all'>('all');
  const daysWithEntries = useMemo(() => {
    const set = new Set<number>();
    for (const je of postedEntriesForAccount) {
      if (je.entryDate.startsWith(activeMonthPrefix)) {
        const d = Number(je.entryDate.slice(8, 10));
        if (d >= 1 && d <= 31) set.add(d);
      }
    }
    return set;
  }, [postedEntriesForAccount, activeMonthPrefix]);

  // Monthly & all-time activity summary for active account
  const accountActivityRows = useMemo(() => {
    if (!activeBookAccount) return [];
    const rows: ActivityLedgerRow[] = [];
    for (const je of postedEntriesForAccount) {
      const bookLine = je.lines.find((l) => l.accountId === activeBookAccount.id);
      if (!bookLine) continue;
      const counterLine =
        je.lines.find((l) => l.accountId !== activeBookAccount.id) || bookLine;
      const debitAmt = Number(bookLine.debit) || 0;
      const creditAmt = Number(bookLine.credit) || 0;
      if (debitAmt > 0) {
        rows.push({
          id: `${je.id}_dr`,
          entryDate: je.entryDate,
          voucherNo: je.entryNumber,
          direction: 'Receipt',
          counterCode: counterLine.accountCode,
          counterName: counterLine.accountName,
          narration: je.description || counterLine.memo || '',
          amount: debitAmt,
        });
      }
      if (creditAmt > 0) {
        rows.push({
          id: `${je.id}_cr`,
          entryDate: je.entryDate,
          voucherNo: je.entryNumber,
          direction: 'Payment',
          counterCode: counterLine.accountCode,
          counterName: counterLine.accountName,
          narration: je.description || counterLine.memo || '',
          amount: creditAmt,
        });
      }
    }
    return rows.sort((a, b) => b.entryDate.localeCompare(a.entryDate));
  }, [postedEntriesForAccount, activeBookAccount]);

  const monthSummary = useMemo(() => {
    const inMonth = accountActivityRows.filter((r) =>
      r.entryDate.startsWith(activeMonthPrefix)
    );
    const receipts = inMonth
      .filter((r) => r.direction === 'Receipt')
      .reduce((s, r) => s + r.amount, 0);
    const payments = inMonth
      .filter((r) => r.direction === 'Payment')
      .reduce((s, r) => s + r.amount, 0);
    return { count: inMonth.length, receipts, payments };
  }, [accountActivityRows, activeMonthPrefix]);

  const displayedActivityRows = useMemo(
    () =>
      activityScope === 'month'
        ? accountActivityRows.filter((r) => r.entryDate.startsWith(activeMonthPrefix))
        : accountActivityRows,
    [accountActivityRows, activityScope, activeMonthPrefix]
  );

  // Split selectedDate's saved entries into Receipts (Cash/Bank debited) and Payments (Cash/Bank credited)
  const { savedReceipts, savedPayments } = useMemo(() => {
    const receipts: SavedVoucherRow[] = [];
    const payments: SavedVoucherRow[] = [];
    if (!activeBookAccount) return { savedReceipts: receipts, savedPayments: payments };

    for (const je of postedEntriesForAccount) {
      if (je.entryDate !== selectedDate) continue;
      const bookLine = je.lines.find((l) => l.accountId === activeBookAccount.id);
      if (!bookLine) continue;
      const counterLine =
        je.lines.find((l) => l.accountId !== activeBookAccount.id) || bookLine;

      const rowBase = {
        entry: je,
        voucherNo: je.entryNumber,
        counterAccountId: counterLine.accountId,
        counterAccountCode: counterLine.accountCode,
        counterAccountName: counterLine.accountName,
        narration: je.description || counterLine.memo || '',
      };

      if ((Number(bookLine.debit) || 0) > 0) {
        receipts.push({ ...rowBase, amount: Number(bookLine.debit) || 0 });
      }
      if ((Number(bookLine.credit) || 0) > 0) {
        payments.push({ ...rowBase, amount: Number(bookLine.credit) || 0 });
      }
    }

    return { savedReceipts: receipts, savedPayments: payments };
  }, [postedEntriesForAccount, activeBookAccount, selectedDate]);

  // Opening balance as of selectedDate = current live balance - sum of (debit - credit) for all entries on or after selectedDate
  const openingBalance = useMemo(() => {
    if (!activeBookAccount) return 0;
    let deltaOnOrAfter = 0;
    for (const je of postedEntriesForAccount) {
      if (je.entryDate >= selectedDate) {
        for (const l of je.lines) {
          if (l.accountId === activeBookAccount.id) {
            deltaOnOrAfter += (Number(l.debit) || 0) - (Number(l.credit) || 0);
          }
        }
      }
    }
    return Number((activeBookAccount.balance - deltaOnOrAfter).toFixed(2));
  }, [activeBookAccount, postedEntriesForAccount, selectedDate]);

  const totalSavedReceipts = savedReceipts.reduce((s, r) => s + r.amount, 0);
  const totalDraftReceipts = receiptDrafts.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const totalReceipts = Number((totalSavedReceipts + totalDraftReceipts).toFixed(2));

  const totalSavedPayments = savedPayments.reduce((s, p) => s + p.amount, 0);
  const totalDraftPayments = paymentDrafts.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const totalPayments = Number((totalSavedPayments + totalDraftPayments).toFixed(2));

  const closingBalance = Number((openingBalance + totalReceipts - totalPayments).toFixed(2));

  const makeBlankDraft = (
    section: 'receipt' | 'payment',
    indexOffset = 1,
    existingDraftCount?: number
  ): VoucherDraftRow => {
    const prefix =
      bookMode === 'Cash'
        ? section === 'receipt'
          ? 'CRV'
          : 'CPV'
        : section === 'receipt'
          ? 'BRV'
          : 'BPV';
    const currentDraftLen =
      existingDraftCount !== undefined
        ? existingDraftCount
        : section === 'receipt'
          ? receiptDrafts.length
          : paymentDrafts.length;
    const baseCount =
      (section === 'receipt' ? savedReceipts.length : savedPayments.length) +
      currentDraftLen +
      indexOffset;
    return {
      tempId: `draft_${section}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      voucherNo: buildNextVoucherCode(prefix, selectedDate, baseCount),
      counterAccountId: '',
      narration: '',
      amount: '',
    };
  };

  // Ensure each grid always has at least one ready-to-type blank row when user has create permission
  useEffect(() => {
    if (permissions.create && receiptDrafts.length === 0) {
      setReceiptDrafts([makeBlankDraft('receipt', 1, 0)]);
    }
  }, [selectedDate, selectedAccountId, bookMode, permissions.create]);

  useEffect(() => {
    if (permissions.create && paymentDrafts.length === 0) {
      setPaymentDrafts([makeBlankDraft('payment', 1, 0)]);
    }
  }, [selectedDate, selectedAccountId, bookMode, permissions.create]);

  const setDateParts = (year: number, month0: number, day: number) => {
    const maxDay = getDaysInMonth(year, month0);
    const clampedDay = Math.max(1, Math.min(maxDay, day));
    const nextIso = `${year}-${String(month0 + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    setSelectedDate(nextIso);
    setSelectedRowKey(null);
  };

  const handleAddItem = (targetSection: 'receipt' | 'payment' = activeSection) => {
    const nextRow = makeBlankDraft(
      targetSection,
      1,
      targetSection === 'receipt' ? receiptDrafts.length : paymentDrafts.length
    );
    if (targetSection === 'receipt') {
      setReceiptDrafts((prev) => [...prev, nextRow]);
      setActiveSection('receipt');
    } else {
      setPaymentDrafts((prev) => [...prev, nextRow]);
      setActiveSection('payment');
    }
    setSelectedRowKey(nextRow.tempId);
  };

  const handleDraftAmountChange = (
    section: 'receipt' | 'payment',
    tempId: string,
    nextAmount: string
  ) => {
    const updater = (prev: VoucherDraftRow[]): VoucherDraftRow[] => {
      const updated = prev.map((row) =>
        row.tempId === tempId ? { ...row, amount: nextAmount } : row
      );
      const isLastRow = prev.length > 0 && prev[prev.length - 1].tempId === tempId;
      if (isLastRow && (Number(nextAmount) || 0) > 0) {
        return [...updated, makeBlankDraft(section, 1, updated.length)];
      }
      return updated;
    };

    if (section === 'receipt') {
      setReceiptDrafts(updater);
    } else {
      setPaymentDrafts(updater);
    }
  };

  const handleRetrieve = () => {
    setReceiptDrafts(permissions.create ? [makeBlankDraft('receipt', 1, 0)] : []);
    setPaymentDrafts(permissions.create ? [makeBlankDraft('payment', 1, 0)] : []);
    setSelectedRowKey(null);
    notify(`Retrieved ${bookMode} Book entries for ${selectedDate}.`);
  };

  const handleSaveBook = async () => {
    if (!activeBookAccount) {
      notify('Add or select a Cash/Bank account in Chart of Accounts before saving vouchers.');
      return;
    }

    const validReceipts = receiptDrafts.filter(
      (r) => r.counterAccountId && (Number(r.amount) || 0) > 0
    );
    const validPayments = paymentDrafts.filter(
      (p) => p.counterAccountId && (Number(p.amount) || 0) > 0
    );

    if (validReceipts.length === 0 && validPayments.length === 0) {
      notify('Enter an Account ID and Amount > 0 on a Receipt or Payment row before saving.');
      return;
    }

    const refType = bookMode === 'Cash' ? 'CashVoucher' : 'BankTransfer';
    const batchPayload: Array<{
      entryNumber: string;
      entryDate: string;
      description: string;
      referenceType: 'CashVoucher' | 'BankTransfer';
      lines: JournalEntry['lines'];
    }> = [];

    for (const r of validReceipts) {
      const counter = level3Accounts.find((a) => a.id === r.counterAccountId);
      const amt = Number(r.amount) || 0;
      if (!counter || amt <= 0) continue;
      const desc = r.narration.trim() || `${bookMode} Receipt from ${counter.name}`;
      batchPayload.push({
        entryNumber: r.voucherNo.trim() || buildNextVoucherCode(bookMode === 'Cash' ? 'CRV' : 'BRV', selectedDate, 1),
        entryDate: selectedDate,
        description: desc,
        referenceType: refType,
        lines: [
          {
            accountId: activeBookAccount.id,
            accountCode: activeBookAccount.code,
            accountName: activeBookAccount.name,
            debit: amt,
            credit: 0,
            memo: desc,
          },
          {
            accountId: counter.id,
            accountCode: counter.code,
            accountName: counter.name,
            debit: 0,
            credit: amt,
            memo: desc,
          },
        ],
      });
    }

    for (const p of validPayments) {
      const counter = level3Accounts.find((a) => a.id === p.counterAccountId);
      const amt = Number(p.amount) || 0;
      if (!counter || amt <= 0) continue;
      const desc = p.narration.trim() || `${bookMode} Payment to ${counter.name}`;
      batchPayload.push({
        entryNumber: p.voucherNo.trim() || buildNextVoucherCode(bookMode === 'Cash' ? 'CPV' : 'BPV', selectedDate, 1),
        entryDate: selectedDate,
        description: desc,
        referenceType: refType,
        lines: [
          {
            accountId: counter.id,
            accountCode: counter.code,
            accountName: counter.name,
            debit: amt,
            credit: 0,
            memo: desc,
          },
          {
            accountId: activeBookAccount.id,
            accountCode: activeBookAccount.code,
            accountName: activeBookAccount.name,
            debit: 0,
            credit: amt,
            memo: desc,
          },
        ],
      });
    }

    if (batchPayload.length === 0 || savingRef.current) return;

    savingRef.current = true;
    setFrozenView({
      savedReceipts,
      savedPayments,
      receiptDrafts,
      paymentDrafts,
      openingBalance,
      totalReceipts,
      totalPayments,
      closingBalance,
      liveBalance: activeBookAccount.balance,
      monthSummary,
      daysWithEntries,
      accountActivityCount: accountActivityRows.length,
      displayedActivityRows,
    });
    try {
      const postedCount = await saveCashBankVoucherBatch(uid, batchPayload, accounts);
      setReceiptDrafts([makeBlankDraft('receipt', 1 + validReceipts.length, 0)]);
      setPaymentDrafts([makeBlankDraft('payment', 1 + validPayments.length, 0)]);
      setSelectedRowKey(null);
      setFrozenView(null);
      notify(`Saved ${postedCount} ${bookMode} Book voucher(s) for ${selectedDate}.`);
    } catch (err) {
      setFrozenView(null);
      notify(err instanceof Error ? err.message : 'Unable to save voucher batch.');
    } finally {
      savingRef.current = false;
    }
  };

  const handleDeleteSelected = async () => {
    if (!selectedRowKey) {
      notify('Select a row in Receipts or Payments first to delete.');
      return;
    }

    if (receiptDrafts.some((r) => r.tempId === selectedRowKey)) {
      setReceiptDrafts((prev) => {
        const next = prev.filter((r) => r.tempId !== selectedRowKey);
        return next.length > 0 ? next : [makeBlankDraft('receipt', 1)];
      });
      setSelectedRowKey(null);
      return;
    }

    if (paymentDrafts.some((p) => p.tempId === selectedRowKey)) {
      setPaymentDrafts((prev) => {
        const next = prev.filter((p) => p.tempId !== selectedRowKey);
        return next.length > 0 ? next : [makeBlankDraft('payment', 1)];
      });
      setSelectedRowKey(null);
      return;
    }

    const savedRow =
      savedReceipts.find((r) => r.entry.id === selectedRowKey) ||
      savedPayments.find((p) => p.entry.id === selectedRowKey);

    if (savedRow) {
      await reverseOrDeleteJournalEntry(savedRow.entry, accounts, isAdmin);
      setSelectedRowKey(null);
      notify(
        `${isAdmin ? 'Deleted' : 'Reversed'} voucher ${savedRow.voucherNo} and updated account balances.`
      );
    }
  };

  const handleAccountPicked = (acct: Account) => {
    if (!lookupTarget) return;
    if (lookupTarget.kind === 'bookAccount') {
      setSelectedAccountId(acct.id);
    } else if (lookupTarget.section === 'receipt') {
      setReceiptDrafts((prev) =>
        prev.map((r) =>
          r.tempId === lookupTarget.tempId ? { ...r, counterAccountId: acct.id } : r
        )
      );
    } else {
      setPaymentDrafts((prev) =>
        prev.map((p) =>
          p.tempId === lookupTarget.tempId ? { ...p, counterAccountId: acct.id } : p
        )
      );
    }
    setLookupTarget(null);
    setLookupQuery('');
  };

  const lookupPool = useMemo(() => {
    const base =
      lookupTarget?.kind === 'bookAccount'
        ? bookAccounts
        : level3Accounts.filter((a) => a.id !== activeBookAccount?.id);
    if (!lookupQuery.trim()) return base;
    const q = lookupQuery.toLowerCase();
    return base.filter(
      (a) =>
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.subType.toLowerCase().includes(q)
    );
  }, [lookupTarget, bookAccounts, level3Accounts, activeBookAccount?.id, lookupQuery]);

  const [printReceipts, setPrintReceipts] = useState<PrintableReceiptItem[]>([]);

  const toPrintableReceipt = (row: {
    voucherNo: string;
    date: string;
    counterAccountCode: string;
    counterAccountName: string;
    narration: string;
    amount: number;
    referenceNo?: string;
    depositAccountName?: string;
    paymentMode?: string;
  }): PrintableReceiptItem => ({
    voucherNo: row.voucherNo,
    referenceNo: row.referenceNo || 'N/A',
    date: row.date,
    customerIdCode: row.counterAccountCode,
    receivedFrom: row.counterAccountName,
    narration: row.narration,
    amount: row.amount,
    depositAccountName: row.depositAccountName || activeBookAccount?.name,
    paymentMode: row.paymentMode || (bookMode === 'Bank' ? 'Bank Transfer / Cheque' : 'Cash'),
  });

  const displaySavedReceipts = frozenView ? frozenView.savedReceipts : savedReceipts;
  const displaySavedPayments = frozenView ? frozenView.savedPayments : savedPayments;
  const displayReceiptDrafts = frozenView ? frozenView.receiptDrafts : receiptDrafts;
  const displayPaymentDrafts = frozenView ? frozenView.paymentDrafts : paymentDrafts;
  const displayOpeningBalance = frozenView ? frozenView.openingBalance : openingBalance;
  const displayTotalReceipts = frozenView ? frozenView.totalReceipts : totalReceipts;
  const displayTotalPayments = frozenView ? frozenView.totalPayments : totalPayments;
  const displayClosingBalance = frozenView ? frozenView.closingBalance : closingBalance;
  const displayLiveBalance = frozenView
    ? frozenView.liveBalance
    : activeBookAccount?.balance ?? 0;
  const displayMonthSummary = frozenView ? frozenView.monthSummary : monthSummary;
  const displayDaysWithEntries = frozenView ? frozenView.daysWithEntries : daysWithEntries;
  const displayAccountActivityCount = frozenView
    ? frozenView.accountActivityCount
    : accountActivityRows.length;
  const displayActivityRows = frozenView ? frozenView.displayedActivityRows : displayedActivityRows;

  const selectedSavedReceipt =
    displaySavedReceipts.find((r) => r.entry.id === selectedRowKey) || null;

  const totalReceiptRows = displaySavedReceipts.length + displayReceiptDrafts.length;
  const totalPaymentRows = displaySavedPayments.length + displayPaymentDrafts.length;

  const activeReceiptIdx = (() => {
    const savedIdx = displaySavedReceipts.findIndex((r) => r.entry.id === selectedRowKey);
    if (savedIdx >= 0) return savedIdx + 1;
    const draftIdx = displayReceiptDrafts.findIndex((r) => r.tempId === selectedRowKey);
    if (draftIdx >= 0) return displaySavedReceipts.length + draftIdx + 1;
    return totalReceiptRows > 0 ? 1 : 0;
  })();

  const activePaymentIdx = (() => {
    const savedIdx = displaySavedPayments.findIndex((p) => p.entry.id === selectedRowKey);
    if (savedIdx >= 0) return savedIdx + 1;
    const draftIdx = displayPaymentDrafts.findIndex((p) => p.tempId === selectedRowKey);
    if (draftIdx >= 0) return displaySavedPayments.length + draftIdx + 1;
    return totalPaymentRows > 0 ? 1 : 0;
  })();

  const saveBookRef = useRef(handleSaveBook);
  saveBookRef.current = handleSaveBook;
  const shortcutStateRef = useRef({
    canIntercept: false,
  });
  shortcutStateRef.current = {
    canIntercept: permissions.create && printReceipts.length === 0 && !lookupTarget,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        if (!shortcutStateRef.current.canIntercept) return;
        e.preventDefault();
        if (!savingRef.current) {
          void saveBookRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <>
      <div className={printReceipts.length > 0 ? 'print:hidden space-y-3' : 'space-y-3'}>
      {/* Print-Only Corporate Letterhead for Cash/Bank Book Report */}
      <div className="hidden print:flex items-start justify-between gap-6 pb-4 mb-3 border-b-2 border-slate-900 text-slate-900">
        <div className="space-y-1">
          <PowersoftLogo branding={companyBranding} compact />
          <div className="text-xs font-semibold text-slate-800">{companyBranding.companyName}</div>
          {cleanAddressLines(companyBranding) && (
            <div className="text-[11px] text-slate-600">{cleanAddressLines(companyBranding)}</div>
          )}
          {companyBranding.phone && (
            <div className="text-[11px] text-slate-500">Tel: {companyBranding.phone}</div>
          )}
        </div>
        <div className="text-right">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Financial Ledger Report
          </div>
          <div className="text-lg font-bold text-slate-900">
            {bookMode === 'Cash' ? 'Cash Book Register' : 'Bank Book Register'}
          </div>
          <div className="text-xs text-slate-600">{formatBookHeaderDate(selectedDate)}</div>
        </div>
      </div>
      {localToast && (
        <div className="fixed bottom-5 right-5 z-40 px-4 py-2.5 text-xs font-medium bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-lg shadow-lg pointer-events-none">
          {localToast}
        </div>
      )}
      {/* ERP Action Command Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-3">
        {lockBookMode ? (
          <div className="inline-flex items-center gap-2 px-2 py-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {bookMode === 'Cash' ? (
              <Wallet className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            ) : (
              <Landmark className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            )}
            <span>{bookMode === 'Cash' ? 'Cash Book Register' : 'Bank Book Register'}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setBookMode('Cash')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                bookMode === 'Cash'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              Cash Book
            </button>
            <button
              type="button"
              onClick={() => setBookMode('Bank')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                bookMode === 'Bank'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Landmark className="w-3.5 h-3.5" />
              Bank Book
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleRetrieve}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retrieve
          </button>
          {permissions.create && (
            <>
              <button
                type="button"
                onClick={handleSaveBook}
                title="Save vouchers (Ctrl+S / Cmd+S)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
                <kbd className="hidden sm:inline-block px-1 py-0.5 text-[10px] font-mono leading-none rounded bg-white/15 dark:bg-slate-900/15 text-slate-200 dark:text-slate-700">
                  Ctrl+S
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => handleAddItem(activeSection)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Item
              </button>
            </>
          )}
          {(permissions.delete || permissions.create) && (
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Item
            </button>
          )}
          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5 hidden sm:block" />
          <button
            type="button"
            onClick={() => setDateParts(parsedYear, parsedMonth0, 1)}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            title="First Day of Month"
          >
            <ChevronFirst className="w-3.5 h-3.5" />
            First
          </button>
          <button
            type="button"
            onClick={() => setDateParts(parsedYear, parsedMonth0, Math.max(1, parsedDay - 1))}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Previous Day"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prior
          </button>
          <button
            type="button"
            onClick={() => setDateParts(parsedYear, parsedMonth0, Math.min(daysInMonth, parsedDay + 1))}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Next Day"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDateParts(parsedYear, parsedMonth0, daysInMonth)}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Last Day of Month"
          >
            Last
            <ChevronLast className="w-3.5 h-3.5" />
          </button>
          {selectedSavedReceipt && (
            <button
              type="button"
              onClick={() =>
                setPrintReceipts([
                  toPrintableReceipt({
                    voucherNo: selectedSavedReceipt.voucherNo,
                    date: selectedDate,
                    counterAccountCode: selectedSavedReceipt.counterAccountCode,
                    counterAccountName: selectedSavedReceipt.counterAccountName,
                    narration: selectedSavedReceipt.narration,
                    amount: selectedSavedReceipt.amount,
                  }),
                ])
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
              title="Print Selected Cash Receipt"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Receipt
            </button>
          )}
          {displaySavedReceipts.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setPrintReceipts(
                  displaySavedReceipts.map((r) =>
                    toPrintableReceipt({
                      voucherNo: r.voucherNo,
                      date: selectedDate,
                      counterAccountCode: r.counterAccountCode,
                      counterAccountName: r.counterAccountName,
                      narration: r.narration,
                      amount: r.amount,
                    })
                  )
                )
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              title="Print All Saved Receipts for Selected Day"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Receipts ({displaySavedReceipts.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const ok = triggerBrowserPrint();
              if (!ok && onNotice) {
                onNotice(
                  'Browser print dialog is blocked in this preview frame. Open in a browser tab or click Print Receipt / Print Receipts to download a vector PDF.'
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Book
          </button>
        </div>
      </div>

      {/* Main Cash/Bank Book Sheet Container */}
      <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden">
        {/* Book Window Title Bar */}
        <div className="px-4 py-2 bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            {bookMode} Book As Of - {formatBookHeaderDate(selectedDate)}
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Currency: PKR
          </div>
        </div>

        {/* Month Tabs + Date Selector */}
        <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-0.5">
            {MONTHS.map((mName, idx) => (
              <button
                key={mName}
                type="button"
                onClick={() => setDateParts(parsedYear, idx, parsedDay)}
                className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap ${
                  parsedMonth0 === idx
                    ? 'bg-white dark:bg-slate-800 font-semibold text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-600'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {mName}
              </button>
            ))}
          </div>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
            className="px-2.5 py-1 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            aria-label="Book date"
          />
        </div>

        {/* Account Selector + Opening & Closing Balances */}
        <div className="px-3 py-2.5 bg-slate-50/70 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          {bookAccounts.length === 0 && (
            <div className="px-3 py-2 text-xs bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 rounded">
              No Level 3 Cash or Bank accounts found yet. Add an account under <strong>01-001-0000 Current &amp; Liquid Assets</strong> (with Category set to <strong>Cash</strong> or <strong>Bank</strong>) in the 3-Level Chart of Accounts to start recording vouchers.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[260px]">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                {bookMode} A/C:
              </label>
              <select
                value={activeBookAccount?.id || ''}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="flex-1 max-w-md px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {bookAccounts.length === 0 ? (
                  <option value="">No Cash / Bank account configured</option>
                ) : (
                  bookAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} - {acc.name} ({acc.subType})
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={() => {
                  setLookupTarget({ kind: 'bookAccount' });
                  setLookupQuery('');
                }}
                className="px-2 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Browse Cash/Bank Accounts"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Opening:</span>
                <div className="px-3 py-1 min-w-[140px] text-right text-xs font-semibold font-mono tabular-nums bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-800 text-slate-900 dark:text-teal-200 rounded">
                  {formatCurrency(displayOpeningBalance)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Closing:</span>
                <div className="px-3 py-1 min-w-[140px] text-right text-xs font-semibold font-mono tabular-nums bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-800 text-slate-900 dark:text-teal-200 rounded">
                  {formatCurrency(displayClosingBalance)}
                </div>
              </div>
            </div>
          </div>

          {activeBookAccount && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 text-xs">
              <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <div className="text-[11px] text-slate-500">Selected Ledger Account</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeBookAccount.code} · {activeBookAccount.name}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <div className="text-[11px] text-slate-500">Current Live Balance</div>
                <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {formatCurrency(displayLiveBalance)}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <div className="text-[11px] text-slate-500">{MONTHS[parsedMonth0]} Receipts</div>
                <div className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatCurrency(displayMonthSummary.receipts)}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <div className="text-[11px] text-slate-500">{MONTHS[parsedMonth0]} Payments</div>
                <div className="font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                  {formatCurrency(displayMonthSummary.payments)}
                </div>
              </div>
              <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                <div className="text-[11px] text-slate-500">Cash &amp; Bank Accounts</div>
                <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {cashAccounts.length} Cash · {bankAccounts.length} Bank
                </div>
              </div>
            </div>
          )}
        </div>

        {/* SECTION 1: RECEIPTS LEDGER GRID */}
        <div
          className="flex border-b-2 border-slate-300 dark:border-slate-700"
          onClick={() => setActiveSection('receipt')}
        >
          <div className="w-7 shrink-0 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 flex items-center justify-center py-4">
            <span className="text-xs font-semibold tracking-wide text-slate-700 dark:text-slate-200 [writing-mode:vertical-rl] rotate-180 select-none">
              Receipts
            </span>
          </div>

          <div className="flex-1 min-w-0 flex flex-col">
            <div className="overflow-x-auto min-h-[190px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold">
                    <th className="py-1.5 px-2 w-10 text-center border-r border-slate-200 dark:border-slate-700">#</th>
                    <th className="py-1.5 px-2.5 w-32 border-r border-slate-200 dark:border-slate-700">Voucher #</th>
                    <th className="py-1.5 px-2.5 w-36 border-r border-slate-200 dark:border-slate-700">Account ID</th>
                    <th className="py-1.5 px-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-700">Name / Title of Account</th>
                    <th className="py-1.5 px-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-700">Narration</th>
                    <th className="py-1.5 px-2.5 w-36 text-right border-r border-slate-200 dark:border-slate-700">Amount (PKR)</th>
                    <th className="py-1.5 px-2 w-24 text-center">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {displaySavedReceipts.map((row, idx) => {
                    const isSel = selectedRowKey === row.entry.id;
                    return (
                      <tr
                        key={row.entry.id}
                        onClick={() => {
                          setActiveSection('receipt');
                          setSelectedRowKey(row.entry.id);
                        }}
                        className={`cursor-pointer ${
                          isSel
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-1.5 px-2 text-center font-mono text-slate-500 border-r border-slate-200 dark:border-slate-800">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800">
                          {row.voucherNo}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {row.counterAccountCode}
                        </td>
                        <td className="py-1.5 px-2.5 font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800">
                          {row.counterAccountName}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {row.narration}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 border-r border-slate-200 dark:border-slate-800">
                          {row.amount.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="py-1 px-2 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPrintReceipts([
                                toPrintableReceipt({
                                  voucherNo: row.voucherNo,
                                  date: selectedDate,
                                  counterAccountCode: row.counterAccountCode,
                                  counterAccountName: row.counterAccountName,
                                  narration: row.narration,
                                  amount: row.amount,
                                }),
                              ]);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                            title="Print Cash Receipt"
                          >
                            <Printer className="w-3 h-3" />
                            Print
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  {permissions.create &&
                    displayReceiptDrafts.map((draft, dIdx) => {
                      const counterAcc = level3Accounts.find((a) => a.id === draft.counterAccountId);
                      const isSel = selectedRowKey === draft.tempId;
                      return (
                        <tr
                          key={draft.tempId}
                          onClick={() => {
                            setActiveSection('receipt');
                            setSelectedRowKey(draft.tempId);
                          }}
                          className={
                            isSel
                              ? 'bg-sky-50/70 dark:bg-sky-950/30'
                              : 'bg-amber-50/30 dark:bg-slate-900'
                          }
                        >
                          <td className="py-1 px-2 text-center font-mono text-slate-500 border-r border-slate-200 dark:border-slate-800">
                            {displaySavedReceipts.length + dIdx + 1}.
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <input
                              value={draft.voucherNo}
                              onChange={(e) =>
                                setReceiptDrafts((prev) =>
                                  prev.map((r) =>
                                    r.tempId === draft.tempId ? { ...r, voucherNo: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 font-mono text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate flex-1 px-1">
                                {counterAcc ? counterAcc.code : '- -'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLookupTarget({
                                    kind: 'row',
                                    section: 'receipt',
                                    tempId: draft.tempId,
                                  });
                                  setLookupQuery('');
                                }}
                                className="px-1.5 py-0.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700"
                                title="Lookup Account"
                              >
                                ...
                              </button>
                            </div>
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <select
                              value={draft.counterAccountId}
                              onChange={(e) =>
                                setReceiptDrafts((prev) =>
                                  prev.map((r) =>
                                    r.tempId === draft.tempId
                                      ? { ...r, counterAccountId: e.target.value }
                                      : r
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            >
                              <option value="">Account Description</option>
                              {level3Accounts
                                .filter((a) => a.id !== activeBookAccount?.id)
                                .map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name} ({a.code})
                                  </option>
                                ))}
                            </select>
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <input
                              placeholder="Receipt narration..."
                              value={draft.narration}
                              onChange={(e) =>
                                setReceiptDrafts((prev) =>
                                  prev.map((r) =>
                                    r.tempId === draft.tempId ? { ...r, narration: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={draft.amount}
                              onChange={(e) =>
                                handleDraftAmountChange('receipt', draft.tempId, e.target.value)
                              }
                              className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                          <td className="p-1 text-center text-[11px] text-slate-400">Save first</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Receipts Totals Strip */}
            <div className="px-4 py-1.5 bg-amber-50/50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
              <div className="flex items-center gap-3">
                <span className="text-red-700 dark:text-amber-400 font-medium font-mono">
                  Row {activeReceiptIdx} of {totalReceiptRows}
                </span>
                {permissions.create && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAddItem('receipt');
                    }}
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                  >
                    + Add Receipt Row
                  </button>
                )}
              </div>
              <div className="flex items-center gap-4">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Total Receipts:
                </span>
                <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 min-w-[120px] text-right">
                  {formatCurrency(displayTotalReceipts)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: PAYMENTS LEDGER GRID */}
        <div
          className="flex border-b border-slate-200 dark:border-slate-800"
          onClick={() => setActiveSection('payment')}
        >
          <div className="w-7 shrink-0 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 flex items-center justify-center py-4">
            <span className="text-xs font-semibold tracking-wide text-slate-700 dark:text-slate-200 [writing-mode:vertical-rl] rotate-180 select-none">
              Payments
            </span>
          </div>

          <div className="flex-1 min-w-0 flex flex-col">
            <div className="overflow-x-auto min-h-[190px]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold">
                    <th className="py-1.5 px-2 w-10 text-center border-r border-slate-200 dark:border-slate-700">#</th>
                    <th className="py-1.5 px-2.5 w-32 border-r border-slate-200 dark:border-slate-700">Voucher #</th>
                    <th className="py-1.5 px-2.5 w-36 border-r border-slate-200 dark:border-slate-700">Account ID</th>
                    <th className="py-1.5 px-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-700">Name / Title of Account</th>
                    <th className="py-1.5 px-2.5 min-w-[200px] border-r border-slate-200 dark:border-slate-700">Narration</th>
                    <th className="py-1.5 px-2.5 w-36 text-right">Amount (PKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {displaySavedPayments.map((row, idx) => {
                    const isSel = selectedRowKey === row.entry.id;
                    return (
                      <tr
                        key={row.entry.id}
                        onClick={() => {
                          setActiveSection('payment');
                          setSelectedRowKey(row.entry.id);
                        }}
                        className={`cursor-pointer ${
                          isSel
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-1.5 px-2 text-center font-mono text-slate-500 border-r border-slate-200 dark:border-slate-800">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800">
                          {row.voucherNo}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {row.counterAccountCode}
                        </td>
                        <td className="py-1.5 px-2.5 font-medium text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800">
                          {row.counterAccountName}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {row.narration}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                          {row.amount.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    );
                  })}

                  {permissions.create &&
                    displayPaymentDrafts.map((draft, dIdx) => {
                      const counterAcc = level3Accounts.find((a) => a.id === draft.counterAccountId);
                      const isSel = selectedRowKey === draft.tempId;
                      return (
                        <tr
                          key={draft.tempId}
                          onClick={() => {
                            setActiveSection('payment');
                            setSelectedRowKey(draft.tempId);
                          }}
                          className={
                            isSel
                              ? 'bg-sky-50/70 dark:bg-sky-950/30'
                              : 'bg-amber-50/30 dark:bg-slate-900'
                          }
                        >
                          <td className="py-1 px-2 text-center font-mono text-slate-500 border-r border-slate-200 dark:border-slate-800">
                            {displaySavedPayments.length + dIdx + 1}.
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <input
                              value={draft.voucherNo}
                              onChange={(e) =>
                                setPaymentDrafts((prev) =>
                                  prev.map((p) =>
                                    p.tempId === draft.tempId ? { ...p, voucherNo: e.target.value } : p
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 font-mono text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate flex-1 px-1">
                                {counterAcc ? counterAcc.code : '- -'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLookupTarget({
                                    kind: 'row',
                                    section: 'payment',
                                    tempId: draft.tempId,
                                  });
                                  setLookupQuery('');
                                }}
                                className="px-1.5 py-0.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700"
                                title="Lookup Account"
                              >
                                ...
                              </button>
                            </div>
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <select
                              value={draft.counterAccountId}
                              onChange={(e) =>
                                setPaymentDrafts((prev) =>
                                  prev.map((p) =>
                                    p.tempId === draft.tempId
                                      ? { ...p, counterAccountId: e.target.value }
                                      : p
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            >
                              <option value="">Account Description</option>
                              {level3Accounts
                                .filter((a) => a.id !== activeBookAccount?.id)
                                .map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name} ({a.code})
                                  </option>
                                ))}
                            </select>
                          </td>
                          <td className="p-1 border-r border-slate-200 dark:border-slate-800">
                            <input
                              placeholder="Payment narration..."
                              value={draft.narration}
                              onChange={(e) =>
                                setPaymentDrafts((prev) =>
                                  prev.map((p) =>
                                    p.tempId === draft.tempId ? { ...p, narration: e.target.value } : p
                                  )
                                )
                              }
                              className="w-full px-1.5 py-1 text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={draft.amount}
                              onChange={(e) =>
                                handleDraftAmountChange('payment', draft.tempId, e.target.value)
                              }
                              className="w-full px-1.5 py-1 text-right font-mono tabular-nums text-xs bg-transparent focus:bg-white dark:focus:bg-slate-950 border border-transparent focus:border-slate-300 dark:focus:border-slate-700 rounded outline-none"
                            />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Payments Totals Strip */}
            <div className="px-4 py-1.5 bg-amber-50/50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
              <div className="flex items-center gap-3">
                <span className="text-red-700 dark:text-amber-400 font-medium font-mono">
                  Row {activePaymentIdx} of {totalPaymentRows}
                </span>
                {permissions.create && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAddItem('payment');
                    }}
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                  >
                    + Add Payment Row
                  </button>
                )}
              </div>
              <div className="flex items-center gap-4">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Total Payments:
                </span>
                <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 min-w-[120px] text-right">
                  {formatCurrency(displayTotalPayments)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Day-of-Month Strip (1 .. 30/31) */}
        <div className="px-2 py-1.5 bg-slate-50 dark:bg-slate-900 flex items-center gap-0.5 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((dayNum) => {
            const isSelected = dayNum === parsedDay;
            const hasActivity = displayDaysWithEntries.has(dayNum);
            return (
              <button
                key={dayNum}
                type="button"
                onClick={() => setDateParts(parsedYear, parsedMonth0, dayNum)}
                className={`flex-1 min-w-[26px] py-1 text-xs font-mono tabular-nums text-center rounded transition-colors ${
                  isSelected
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-bold'
                    : hasActivity
                      ? 'text-blue-700 dark:text-sky-400 font-semibold hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                }`}
                title={`${MONTHS[parsedMonth0]} ${dayNum}, ${parsedYear}${hasActivity ? ' (Has Entries)' : ''}`}
              >
                {dayNum}
              </button>
            );
          })}
        </div>

        {/* Account Register History Panel (guarantees full visibility across dates) */}
        {activeBookAccount && (
          <div className="bg-white dark:bg-slate-900">
            <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Posted Ledger Activity — {activeBookAccount.code} {activeBookAccount.name} ({displayActivityRows.length} entries)
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded text-xs">
                <button
                  type="button"
                  onClick={() => setActivityScope('all')}
                  className={`px-2.5 py-1 rounded ${
                    activityScope === 'all'
                      ? 'bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All Dates ({displayAccountActivityCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActivityScope('month')}
                  className={`px-2.5 py-1 rounded ${
                    activityScope === 'month'
                      ? 'bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {MONTHS[parsedMonth0]} {parsedYear} ({displayMonthSummary.count})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-60">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/50 dark:bg-slate-900">
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Voucher #</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Counter Account</th>
                    <th className="py-2 px-3">Narration</th>
                    <th className="py-2 px-3 text-right">Amount (PKR)</th>
                    <th className="py-2 px-3 text-right">View Day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {displayActivityRows.map((row) => (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        row.entryDate === selectedDate ? 'bg-sky-50/60 dark:bg-sky-950/20' : ''
                      }`}
                    >
                      <td className="py-1.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                        {row.entryDate}
                      </td>
                      <td className="py-1.5 px-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {row.voucherNo}
                      </td>
                      <td className="py-1.5 px-3">
                        <span
                          className={`font-semibold ${
                            row.direction === 'Receipt'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {row.direction}
                        </span>
                      </td>
                      <td className="py-1.5 px-3 text-slate-700 dark:text-slate-300">
                        <span className="font-mono text-slate-500">{row.counterCode}</span> · {row.counterName}
                      </td>
                      <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {row.narration}
                      </td>
                      <td
                        className={`py-1.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          row.direction === 'Receipt'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {formatCurrency(row.amount)}
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        <div className="inline-flex items-center gap-2.5">
                          {row.direction === 'Receipt' && (
                            <button
                              type="button"
                              onClick={() =>
                                setPrintReceipts([
                                  toPrintableReceipt({
                                    voucherNo: row.voucherNo,
                                    date: row.entryDate,
                                    counterAccountCode: row.counterCode,
                                    counterAccountName: row.counterName,
                                    narration: row.narration,
                                    amount: row.amount,
                                  }),
                                ])
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-sky-400 hover:underline"
                            >
                              <Printer className="w-3 h-3" />
                              Print Receipt
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(row.entryDate);
                              setSelectedRowKey(null);
                            }}
                            className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                          >
                            Open Day
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {displayActivityRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-5 px-4 text-center text-xs text-slate-500">
                        No posted vouchers yet for {activeBookAccount.code} — {activeBookAccount.name}. Current ledger balance is{' '}
                        <strong className="font-mono text-slate-800 dark:text-slate-200">
                          {formatCurrency(displayLiveBalance)}
                        </strong>
                        . Use the Receipts or Payments grid above and click <strong>Save</strong> to post a voucher.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Account Lookup Modal ("..." Button) */}
      {lookupTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {lookupTarget.kind === 'bookAccount'
                  ? `Select ${bookMode} A/C`
                  : 'Select Account ID / Title (Level 3 COA)'}
              </h3>
              <button type="button" onClick={() => setLookupTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder="Search by code (e.g. 01-002-0001) or account title..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              />
            </div>

            <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
              {lookupPool.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => handleAccountPicked(acc)}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {acc.name}
                    </div>
                    <div className="font-mono text-slate-500">
                      {acc.code} · {acc.subType}
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                    {formatCurrency(acc.balance)}
                  </span>
                </button>
              ))}
              {lookupPool.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No matching accounts found.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Cash Receipt Print Modal */}
      <CashReceiptPrintModal
        receipts={printReceipts}
        accounts={accounts}
        companyProfile={companyProfile}
        onClose={() => setPrintReceipts([])}
      />
    </>
  );
};
