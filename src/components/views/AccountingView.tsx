import React, { useMemo, useState } from 'react';
import {
  Award,
  Ban,
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileText,
  ImagePlus,
  Layers,
  Mail,
  Pencil,
  Phone,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Account,
  AccountSubType,
  AccountType,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  CustomerStatus,
  Invoice,
  JournalEntry,
  JournalLine,
  LoyaltyTier,
  ModulePermissions,
  Payment,
  Project,
  Subscription,
  accountToCustomer,
  formatCurrency,
  suggestNextAccountCode,
  todayIso,
} from '../../types/cms';
import { auth } from '../../firebase';
import {
  TwoLevelCoaDraftRow,
  clearChartAccounts,
  postJournalEntry,
  saveChartAccount,
  saveTwoLevelCoaAccounts,
  updateCustomerBlacklistStatus,
} from '../../services/cmsActions';
import { compressLogoFileToDataUrl } from '../../utils/logoImage';
import { InvoicePrintLayout, triggerBrowserPrint } from '../../utils/invoicePdf';
import { TWO_LEVEL_COA_TEMPLATE } from '../../services/seedWorkspace';
import { CsvImportModal } from '../CsvImportModal';
import {
  CashReceiptPrintModal,
  PowersoftLogo,
  PrintableReceiptItem,
  ServiceInvoicePrintModal,
  cleanAddressLines,
  useCompanyBranding,
} from '../PrintTemplates';
import { CashBankBookView } from './CashBankBookView';
import {
  InvoiceDrilldownModal,
  LedgerReportPanel,
  VoucherDrilldownModal,
  findLinkedInvoiceAndPayment,
} from './LedgerReportPanel';

const STOP_SERVICE_PRESET_REASONS = [
  'Overdue balance / non-payment',
  'Dishonoured cheque / payment dispute',
  'Contract breach / SLA suspension',
  'Compliance / KYC hold',
  'Client requested service stop',
];

interface AccountingViewProps {
  uid: string;
  accounts: Account[];
  customers: Customer[];
  journalEntries: JournalEntry[];
  invoices: Invoice[];
  payments: Payment[];
  projects: Project[];
  subscriptions: Subscription[];
  bankAccounts?: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  permissions: ModulePermissions;
  isAdmin?: boolean;
  actorName?: string;
  initialTab?: 'coa' | 'customers' | 'cashbank' | 'journals' | 'ledger' | 'reports';
  hideSubTabs?: boolean;
}

export const AccountingView: React.FC<AccountingViewProps> = ({
  uid,
  accounts,
  customers,
  journalEntries,
  invoices,
  payments,
  projects,
  subscriptions,
  bankAccounts = [],
  companyProfile,
  permissions,
  isAdmin: isAdminProp,
  actorName: actorNameProp,
  initialTab = 'coa',
  hideSubTabs = false,
}) => {
  const [companyBranding] = useCompanyBranding(companyProfile);
  const isAdmin = isAdminProp ?? false;
  const resolvedActorName =
    actorNameProp || auth.currentUser?.displayName || auth.currentUser?.email || 'Workspace User';
  const [tab, setTab] = useState<'coa' | 'customers' | 'cashbank' | 'journals' | 'ledger' | 'reports'>(initialTab);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [acctModalOpen, setAcctModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [jeModalOpen, setJeModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'accounts' | 'journals' | null>(null);
  const [reportType, setReportType] = useState<'trial' | 'pnl' | 'bs' | 'ledger'>('trial');
  const [ledgerAccountId, setLedgerAccountId] = useState<string>('');
  const [ledgerFromDate, setLedgerFromDate] = useState<string>('');
  const [ledgerToDate, setLedgerToDate] = useState<string>('');
  const [drilldownVoucher, setDrilldownVoucher] = useState<JournalEntry | null>(null);
  const [drilldownInvoice, setDrilldownInvoice] = useState<Invoice | null>(null);
  const [drilldownPrintInvoices, setDrilldownPrintInvoices] = useState<{
    items: Invoice[];
    layout: InvoicePrintLayout;
  } | null>(null);
  const [drilldownPrintReceipts, setDrilldownPrintReceipts] = useState<PrintableReceiptItem[] | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 2-Level COA Auto-Populate Draft Staging (populates without saving until Save is clicked, with Clear control)
  const [coaDraftRows, setCoaDraftRows] = useState<TwoLevelCoaDraftRow[]>([]);
  const [savingDraftCoa, setSavingDraftCoa] = useState(false);
  const [confirmClearCoa, setConfirmClearCoa] = useState(false);
  const [clearingCoa, setClearingCoa] = useState(false);

  // Customer filter & Ledger Drawer state (unified inside Chart of Accounts)
  const [custSearch, setCustSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | LoyaltyTier>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | CustomerStatus>('ALL');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  // Stop Service / Blacklist Modal state
  const [blacklistTarget, setBlacklistTarget] = useState<Customer | null>(null);
  const [blacklistReasonInput, setBlacklistReasonInput] = useState('');
  const [blacklistBusy, setBlacklistBusy] = useState(false);
  const [blacklistModalError, setBlacklistModalError] = useState<string | null>(null);

  // Add / Edit Account state
  const [acctForm, setAcctForm] = useState({
    code: '',
    name: '',
    level: 3 as 2 | 3,
    accountType: 'Asset' as AccountType,
    subType: 'Standard' as AccountSubType,
    parentId: '',
    openingBalance: '0',
    contactPerson: '',
    contactDesignation: '',
    logoUrl: '',
    email: '',
    mobile: '',
    phone: '',
    address: '',
    taxId: '',
    totalSpent: '0',
    loyaltyTier: 'Bronze' as LoyaltyTier,
    customerStatus: 'Active' as CustomerStatus,
    blacklistReason: '',
  });

  // Journal Entry state
  const level3Accounts = useMemo(
    () => accounts.filter((a) => a.level === 3).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const [jeDate, setJeDate] = useState(todayIso());
  const [jeDesc, setJeDesc] = useState('');
  const [jeLines, setJeLines] = useState<Array<{ accountId: string; debit: string; credit: string; memo: string }>>([
    { accountId: '', debit: '25000', credit: '0', memo: '' },
    { accountId: '', debit: '0', credit: '25000', memo: '' },
  ]);

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const openAccountLedger = (accountId: string, insideReports = false) => {
    setLedgerAccountId(accountId);
    setSelectedCustomer(null);
    if (insideReports) {
      setTab('reports');
      setReportType('ledger');
    } else {
      setTab('ledger');
    }
  };

  // Compute rolled-up balance for Level 1 & Level 2 from Level 3 children
  const rolledBalance = (acct: Account): number => {
    if (acct.level === 3) return acct.balance;
    const directChildren = accounts.filter((c) => c.parentId === acct.id);
    if (acct.level === 2) {
      return directChildren.reduce((s, c) => s + c.balance, 0);
    }
    return directChildren.reduce((s, l2) => s + rolledBalance(l2), 0);
  };

  const level1 = accounts.filter((a) => a.level === 1).sort((a, b) => a.code.localeCompare(b.code));
  const getChildren = (parentId: string) =>
    accounts.filter((a) => a.parentId === parentId).sort((a, b) => a.code.localeCompare(b.code));

  const isExpanded = (id: string) => expanded[id] !== false;

  const findCustomerParentId = () => {
    return (
      accounts.find((a) => a.id === 'coa_01_002_0000')?.id ||
      accounts.find((a) => a.level === 2 && a.code === '01-002-0000')?.id ||
      accounts.find((a) => a.level === 2 && a.name.toLowerCase().includes('customer'))?.id ||
      accounts.find((a) => a.level === 2)?.id ||
      ''
    );
  };

  const inferDefaultSubTypeForParent = (
    parentAcc: Account | undefined,
    pool: Account[] = accounts
  ): AccountSubType => {
    if (!parentAcc) return 'Standard';
    const lname = parentAcc.name.toLowerCase();
    if (parentAcc.code === '01-002-0000' || lname.includes('customer')) {
      return 'Customer';
    }
    if (
      parentAcc.id === 'coa_01_001_0000' ||
      parentAcc.code === '01-001-0000' ||
      (lname.includes('cash') && lname.includes('bank'))
    ) {
      const hasCashSibling = pool.some(
        (a) => a.level === 3 && a.parentId === parentAcc.id && a.subType === 'Cash'
      );
      return hasCashSibling ? 'Bank' : 'Cash';
    }
    return 'Standard';
  };

  const openCreateAccountModal = (presetSubType: AccountSubType = 'Standard') => {
    setEditingAccount(null);
    const l2Accounts = accounts.filter((a) => a.level === 2).sort((a, b) => a.code.localeCompare(b.code));
    const defaultParent =
      presetSubType === 'Customer' ? findCustomerParentId() : l2Accounts[0]?.id || '';
    const parentAcc = accounts.find((a) => a.id === defaultParent);
    const suggested = suggestNextAccountCode(accounts, 3, defaultParent);
    const resolvedSubType =
      presetSubType === 'Standard' ? inferDefaultSubTypeForParent(parentAcc) : presetSubType;

    setAcctForm({
      code: suggested,
      name: '',
      level: 3,
      accountType: parentAcc?.accountType || 'Asset',
      subType: resolvedSubType,
      parentId: defaultParent,
      openingBalance: '0',
      contactPerson: '',
      contactDesignation: '',
      logoUrl: '',
      email: '',
      mobile: '',
      phone: '',
      address: '',
      taxId: '',
      totalSpent: '0',
      loyaltyTier: 'Bronze',
      customerStatus: 'Active',
      blacklistReason: '',
    });
    setErrorMsg(null);
    setAcctModalOpen(true);
  };

  const openEditAccountModal = (acc: Account) => {
    setEditingAccount(acc);
    setAcctForm({
      code: acc.code,
      name: acc.name,
      level: acc.level === 2 ? 2 : 3,
      accountType: acc.accountType,
      subType: acc.subType,
      parentId: acc.parentId || '',
      openingBalance: String(acc.subType === 'Customer' ? acc.openingBalance ?? acc.balance : acc.balance),
      contactPerson: acc.contactPerson || '',
      contactDesignation: acc.contactDesignation || '',
      logoUrl: acc.logoUrl || '',
      email: acc.email || '',
      mobile: acc.mobile || '',
      phone: acc.phone || '',
      address: acc.address || '',
      taxId: acc.taxId || '',
      totalSpent: String(acc.totalSpent ?? 0),
      loyaltyTier: acc.loyaltyTier || 'Bronze',
      customerStatus: acc.customerStatus || 'Active',
      blacklistReason: acc.blacklistReason || '',
    });
    setErrorMsg(null);
    setAcctModalOpen(true);
  };

  const handleModalLevelChange = (nextLevel: 2 | 3) => {
    const candidateParents = accounts
      .filter((a) => a.level === (nextLevel === 3 ? 2 : 1))
      .sort((a, b) => a.code.localeCompare(b.code));
    const nextParentId = candidateParents[0]?.id || '';
    const nextParent = accounts.find((a) => a.id === nextParentId);
    const suggested = editingAccount
      ? acctForm.code
      : suggestNextAccountCode(accounts, nextLevel, nextParentId);

    setAcctForm((prev) => ({
      ...prev,
      level: nextLevel,
      parentId: nextParentId,
      accountType: nextParent?.accountType || prev.accountType,
      subType: nextLevel === 2 ? 'Group' : prev.subType === 'Group' ? 'Standard' : prev.subType,
      code: suggested,
    }));
  };

  const handleModalParentChange = (nextParentId: string) => {
    const parentAcc = accounts.find((a) => a.id === nextParentId);
    const suggested = editingAccount
      ? acctForm.code
      : suggestNextAccountCode(accounts, acctForm.level, nextParentId);
    const inferredSubType =
      !editingAccount && acctForm.level === 3
        ? inferDefaultSubTypeForParent(parentAcc)
        : undefined;
    setAcctForm((prev) => ({
      ...prev,
      parentId: nextParentId,
      accountType: parentAcc?.accountType || prev.accountType,
      ...(inferredSubType ? { subType: inferredSubType } : {}),
      code: suggested,
    }));
  };

  const handleModalSubTypeChange = (nextSubType: AccountSubType) => {
    if (!editingAccount && nextSubType === 'Customer') {
      const custParentId = findCustomerParentId();
      const parentAcc = accounts.find((a) => a.id === custParentId);
      const suggested = suggestNextAccountCode(accounts, 3, custParentId);
      setAcctForm((prev) => ({
        ...prev,
        level: 3,
        subType: 'Customer',
        parentId: custParentId,
        accountType: parentAcc?.accountType || 'Asset',
        code: suggested,
      }));
    } else {
      setAcctForm((prev) => ({ ...prev, subType: nextSubType }));
    }
  };

  const handleAutoPopulateTwoLevel = () => {
    setErrorMsg(null);
    const drafted: TwoLevelCoaDraftRow[] = TWO_LEVEL_COA_TEMPLATE.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      level: t.level as 1 | 2,
      accountType: t.accountType as AccountType,
      subType: 'Group',
      parentId: 'parentId' in t ? t.parentId : undefined,
      normalBalance: t.normalBalance as 'Debit' | 'Credit',
      isSystem: t.isSystem,
    }));
    setCoaDraftRows(drafted);
    showNotice('Populated 13 Level-1 & Level-2 accounts in draft preview. Review and click Save to commit, or Clear to discard.');
  };

  const handleSaveTwoLevelDraft = async () => {
    if (coaDraftRows.length === 0) return;
    setSavingDraftCoa(true);
    setErrorMsg(null);
    try {
      const savedCount = await saveTwoLevelCoaAccounts(uid, coaDraftRows, accounts);
      setCoaDraftRows([]);
      showNotice(`Saved ${savedCount} Level-1 & Level-2 Chart of Accounts to database.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save 2-level COA.');
    } finally {
      setSavingDraftCoa(false);
    }
  };

  const handleClearTwoLevelDraft = () => {
    setCoaDraftRows([]);
    showNotice('Cleared auto-populated 2-level COA draft.');
  };

  const handleClearSavedCoa = async () => {
    setClearingCoa(true);
    setErrorMsg(null);
    try {
      const count = await clearChartAccounts(accounts, isAdmin);
      setConfirmClearCoa(false);
      setCoaDraftRows([]);
      showNotice(`Cleared ${count} account(s) from Chart of Accounts.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clear Chart of Accounts.');
    } finally {
      setClearingCoa(false);
    }
  };

  const openBlacklistModal = (c: Customer) => {
    setBlacklistTarget(c);
    setBlacklistReasonInput(c.blacklistReason || '');
    setBlacklistModalError(null);
  };

  const handleConfirmBlacklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blacklistTarget) return;
    const reason = blacklistReasonInput.trim();
    if (reason.length < 3) {
      setBlacklistModalError('Please enter a Stop Service / Blacklist reason (at least 3 characters).');
      return;
    }
    setBlacklistBusy(true);
    setBlacklistModalError(null);
    try {
      await updateCustomerBlacklistStatus(blacklistTarget.id, {
        blacklist: true,
        reason,
        actorName: resolvedActorName,
      });
      setBlacklistTarget(null);
      setBlacklistReasonInput('');
      showNotice(`Blacklisted ${blacklistTarget.companyName} — services stopped. Reason: ${reason}`);
    } catch (err) {
      setBlacklistModalError(err instanceof Error ? err.message : 'Unable to blacklist customer.');
    } finally {
      setBlacklistBusy(false);
    }
  };

  const handleRestoreCustomerService = async (c: Customer) => {
    setBlacklistBusy(true);
    setErrorMsg(null);
    try {
      await updateCustomerBlacklistStatus(c.id, {
        blacklist: false,
        actorName: resolvedActorName,
      });
      showNotice(`Restored service for ${c.companyName} (Status set to Active).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to restore customer service.');
    } finally {
      setBlacklistBusy(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (
      acctForm.level === 3 &&
      acctForm.subType === 'Customer' &&
      acctForm.customerStatus === 'Blacklisted' &&
      acctForm.blacklistReason.trim().length < 3
    ) {
      setErrorMsg('Please provide a Stop Service / Blacklist reason (at least 3 characters).');
      return;
    }
    const parent = accounts.find((a) => a.id === acctForm.parentId);
    try {
      await saveChartAccount(uid, {
        id: editingAccount?.id,
        code: acctForm.code,
        name: acctForm.name,
        level: acctForm.level,
        accountType: parent ? parent.accountType : acctForm.accountType,
        subType: acctForm.level === 2 ? 'Group' : acctForm.subType,
        parentId: acctForm.parentId || undefined,
        openingBalance: Number(acctForm.openingBalance) || 0,
        contactPerson: acctForm.contactPerson,
        contactDesignation: acctForm.contactDesignation,
        logoUrl: acctForm.logoUrl,
        email: acctForm.email,
        mobile: acctForm.mobile,
        phone: acctForm.phone,
        address: acctForm.address,
        taxId: acctForm.taxId,
        totalSpent: Number(acctForm.totalSpent) || 0,
        loyaltyTier: editingAccount ? acctForm.loyaltyTier : undefined,
        customerStatus: acctForm.customerStatus,
        blacklistReason: acctForm.blacklistReason,
        blacklistedAt:
          acctForm.customerStatus === 'Blacklisted' ? editingAccount?.blacklistedAt : undefined,
        blacklistedByName:
          acctForm.customerStatus === 'Blacklisted'
            ? editingAccount?.blacklistedByName || resolvedActorName
            : undefined,
        actorName: resolvedActorName,
      });
      setAcctModalOpen(false);
      showNotice(
        editingAccount
          ? `Updated account ${acctForm.code} — ${acctForm.name}.`
          : `Account ${acctForm.code} — ${acctForm.name} added to Chart of Accounts.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save ledger account.');
    }
  };

  const handleImportAccounts = async (rows: Record<string, string>[]): Promise<number> => {
    let imported = 0;
    const workingAccounts = [...accounts];

    for (const row of rows) {
      const name = row.name || row.companyName;
      if (!name) continue;
      const rawLevel = Number(row.level) === 2 ? 2 : 3;
      const validSubs: AccountSubType[] = ['Group', 'Cash', 'Bank', 'Customer', 'Receivable', 'Payable', 'Standard'];
      const explicitSub = (row.subType || '').trim();
      let subType: AccountSubType =
        rawLevel === 2
          ? 'Group'
          : validSubs.find((s) => s.toLowerCase() === explicitSub.toLowerCase()) ||
            (row.contactPerson || row.mobile ? 'Customer' : 'Standard');

      let parentAcc = workingAccounts.find((a) => a.code === (row.parentCode || '').trim());
      if (!parentAcc && subType === 'Customer') {
        const cpid = findCustomerParentId();
        parentAcc = workingAccounts.find((a) => a.id === cpid);
      }
      if (!parentAcc) {
        parentAcc = workingAccounts.find((a) => a.level === (rawLevel === 3 ? 2 : 1));
      }
      if (!explicitSub && rawLevel === 3 && subType === 'Standard') {
        subType = inferDefaultSubTypeForParent(parentAcc, workingAccounts);
      }

      const code =
        (row.code || '').trim() ||
        suggestNextAccountCode(workingAccounts, rawLevel, parentAcc?.id || '');
      const validTypes: AccountType[] = ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'];
      const acctType: AccountType =
        parentAcc?.accountType ||
        validTypes.find((t) => t.toLowerCase() === (row.accountType || '').toLowerCase()) ||
        'Asset';

      const newId = await saveChartAccount(uid, {
        code,
        name,
        level: rawLevel,
        accountType: acctType,
        subType,
        parentId: parentAcc?.id,
        openingBalance: Number(row.openingBalance) || 0,
        contactPerson: row.contactPerson,
        email: row.email,
        mobile: row.mobile,
        phone: row.phone,
        address: row.address,
        taxId: row.taxId,
        totalSpent: Number(row.totalSpent) || 0,
        customerStatus:
          row.customerStatus === 'Blacklisted' && (row.blacklistReason || '').trim().length >= 3
            ? 'Blacklisted'
            : row.customerStatus === 'On Hold' || row.customerStatus === 'Archived'
              ? row.customerStatus
              : 'Active',
        blacklistReason:
          row.customerStatus === 'Blacklisted' ? (row.blacklistReason || '').trim() : undefined,
        actorName: resolvedActorName,
      });

      workingAccounts.push({
        id: newId,
        code,
        name,
        level: rawLevel,
        accountType: acctType,
        subType,
        parentId: parentAcc?.id,
        normalBalance: acctType === 'Asset' || acctType === 'Expense' ? 'Debit' : 'Credit',
        balance: Number(row.openingBalance) || 0,
        isSystem: false,
        ownerUid: uid,
      });
      imported++;
    }
    showNotice(`Imported ${imported} Chart of Account / Customer record(s).`);
    return imported;
  };

  const handleImportJournals = async (rows: Record<string, string>[]): Promise<number> => {
    let posted = 0;
    for (const row of rows) {
      const debitAcc = level3Accounts.find((a) => a.code === (row.debitAccountCode || '').trim());
      const creditAcc = level3Accounts.find((a) => a.code === (row.creditAccountCode || '').trim());
      const amt = Number(row.amount) || 0;
      if (!debitAcc || !creditAcc || amt <= 0) continue;

      await postJournalEntry(
        uid,
        {
          entryDate: row.entryDate || todayIso(),
          description: row.description || `Imported Journal: ${debitAcc.name} / ${creditAcc.name}`,
          referenceType: 'Manual',
          lines: [
            {
              accountId: debitAcc.id,
              accountCode: debitAcc.code,
              accountName: debitAcc.name,
              debit: amt,
              credit: 0,
              memo: row.memo || '',
            },
            {
              accountId: creditAcc.id,
              accountCode: creditAcc.code,
              accountName: creditAcc.name,
              debit: 0,
              credit: amt,
              memo: row.memo || '',
            },
          ],
        },
        accounts
      );
      posted++;
    }
    showNotice(`Imported & posted ${posted} balanced journal voucher(s).`);
    return posted;
  };

  const totalJeDebit = jeLines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalJeCredit = jeLines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  const handlePostJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const resolvedLines: JournalLine[] = jeLines.map((l) => {
      const acct = level3Accounts.find((a) => a.id === l.accountId) || level3Accounts[0];
      return {
        accountId: acct.id,
        accountCode: acct.code,
        accountName: acct.name,
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
        memo: l.memo,
      };
    });
    try {
      const jeNum = await postJournalEntry(
        uid,
        { entryDate: jeDate, description: jeDesc, referenceType: 'Manual', lines: resolvedLines },
        accounts
      );
      setJeModalOpen(false);
      showNotice(`Posted balanced journal voucher ${jeNum}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post journal entry.');
    }
  };

  // Customer balances helper
  const getCustomerBalances = (c: Customer) => {
    const custInvoices = invoices.filter((i) => i.customerId === c.id);
    const custPayments = payments.filter((p) => p.customerId === c.id);
    const totalBilled = custInvoices.reduce(
      (s, i) => s + (i.totalAmount - (i.includePreviousBalance ? i.previousBalanceAmount : 0)),
      0
    );
    const totalPaid = custPayments.reduce((s, p) => s + p.amount, 0);
    const outstanding = Math.max(0, Number((c.openingBalance + totalBilled - totalPaid).toFixed(2)));
    return { custInvoices, custPayments, totalBilled, totalPaid, outstanding };
  };

  const activeSelectedCustomer = useMemo(
    () =>
      selectedCustomer
        ? customers.find((c) => c.id === selectedCustomer.id) || selectedCustomer
        : null,
    [customers, selectedCustomer]
  );

  const blacklistedCount = useMemo(
    () => customers.filter((c) => c.status === 'Blacklisted').length,
    [customers]
  );

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (tierFilter !== 'ALL' && c.loyaltyTier !== tierFilter) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!custSearch.trim()) return true;
      const q = custSearch.toLowerCase();
      return (
        c.companyName.toLowerCase().includes(q) ||
        (c.code || '').toLowerCase().includes(q) ||
        c.contactPerson.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.blacklistReason || '').toLowerCase().includes(q)
      );
    });
  }, [customers, custSearch, tierFilter, statusFilter]);

  const tierTextClass = (tier: LoyaltyTier) => {
    if (tier === 'Gold') return 'text-amber-700 dark:text-amber-400 font-semibold';
    if (tier === 'Silver') return 'text-slate-600 dark:text-slate-300 font-semibold';
    return 'text-orange-700 dark:text-orange-400 font-semibold';
  };

  // Financial Reports Calculations
  const revenueAccounts = level3Accounts.filter((a) => a.accountType === 'Revenue');
  const expenseAccounts = level3Accounts.filter((a) => a.accountType === 'Expense');
  const assetAccounts = level3Accounts.filter((a) => a.accountType === 'Asset');
  const liabilityAccounts = level3Accounts.filter((a) => a.accountType === 'Liability');
  const equityAccounts = level3Accounts.filter((a) => a.accountType === 'Equity');

  const totalRevenue = revenueAccounts.reduce((s, a) => s + a.balance, 0);
  const totalExpense = expenseAccounts.reduce((s, a) => s + a.balance, 0);
  const netIncome = totalRevenue - totalExpense;

  const totalAssets = assetAccounts.reduce((s, a) => s + a.balance, 0);
  const totalLiabilities = liabilityAccounts.reduce((s, a) => s + a.balance, 0);
  const totalEquity = equityAccounts.reduce((s, a) => s + a.balance, 0) + netIncome;

  const trialDebitSum = level3Accounts.reduce(
    (s, a) => s + (a.normalBalance === 'Debit' ? a.balance : 0),
    0
  );
  const trialCreditSum = level3Accounts.reduce(
    (s, a) => s + (a.normalBalance === 'Credit' ? a.balance : 0),
    0
  );

  const exportReportCsv = () => {
    const rows = [
      ['Code', 'Account Name', 'Category', 'Type', 'Debit (PKR)', 'Credit (PKR)'],
      ...level3Accounts.map((a) => [
        a.code,
        `"${a.name}"`,
        a.subType,
        a.accountType,
        a.normalBalance === 'Debit' ? a.balance.toFixed(2) : '0.00',
        a.normalBalance === 'Credit' ? a.balance.toFixed(2) : '0.00',
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powercrm-trial-balance-pkr-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasDrilldownPrintOpen = Boolean(drilldownPrintInvoices || drilldownPrintReceipts);

  return (
    <>
    <div className={hasDrilldownPrintOpen ? 'print:hidden space-y-6' : 'space-y-6'}>
      {toast && (
        <div
          className={
            tab === 'cashbank'
              ? 'fixed bottom-5 right-5 z-40 px-4 py-2.5 text-xs font-medium bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-lg shadow-lg pointer-events-none'
              : 'px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg'
          }
        >
          {toast}
        </div>
      )}
      {errorMsg && !acctModalOpen && !jeModalOpen && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 rounded-lg print:hidden">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {hideSubTabs ? (
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Double-Entry Journal Entries ({journalEntries.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Balanced General Ledger vouchers in PKR across Chart of Accounts, Cash/Bank, Invoicing, and Payroll.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg print:hidden">
            {[
              { id: 'coa', label: '3-Level Chart of Accounts' },
              { id: 'customers', label: `Customer Accounts (${customers.length})` },
              { id: 'cashbank', label: 'Cash & Bank Book' },
              { id: 'journals', label: 'Journal Entries' },
              { id: 'ledger', label: 'Account Ledger' },
              { id: 'reports', label: 'Financial Reports' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.create && tab === 'coa' && (
            <>
              <button
                type="button"
                onClick={handleAutoPopulateTwoLevel}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Auto-Populate 2-Level COA
              </button>
              {coaDraftRows.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={savingDraftCoa}
                    onClick={handleSaveTwoLevelDraft}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingDraftCoa ? 'Saving...' : 'Save 2-Level COA'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearTwoLevelDraft}
                    className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    Clear Draft
                  </button>
                </>
              )}
              {permissions.delete && accounts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClearCoa(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear COA
                </button>
              )}
              <button
                type="button"
                onClick={() => setImportMode('accounts')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={() => openCreateAccountModal('Standard')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> Add Ledger Account
              </button>
            </>
          )}
          {permissions.create && tab === 'customers' && (
            <>
              <button
                type="button"
                onClick={() => setImportMode('accounts')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import Customers CSV
              </button>
              <button
                type="button"
                onClick={() => openCreateAccountModal('Customer')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> Add Customer Account
              </button>
            </>
          )}
          {permissions.create && tab === 'journals' && (
            <>
              <button
                type="button"
                onClick={() => setImportMode('journals')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import Journals CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setJeLines([
                    { accountId: level3Accounts[0]?.id || '', debit: '25000', credit: '0', memo: '' },
                    { accountId: level3Accounts[1]?.id || level3Accounts[0]?.id || '', debit: '0', credit: '25000', memo: '' },
                  ]);
                  setJeModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> Post Journal Entry
              </button>
            </>
          )}
          {tab === 'reports' && reportType !== 'ledger' && (
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <button
                type="button"
                onClick={exportReportCsv}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" /> Export Trial Balance CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  const ok = triggerBrowserPrint();
                  if (!ok) {
                    setErrorMsg(
                      'Browser print dialog is blocked in this embedded preview frame. Use Export Trial Balance CSV or open the app in a standalone browser tab to print.'
                    );
                  }
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" /> Print Report
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Inline Clear COA Confirmation Banner */}
      {confirmClearCoa && tab === 'coa' && (
        <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-red-800 dark:text-red-200">
            <strong>Clear Chart of Accounts?</strong> This will remove{' '}
            {isAdmin ? `all ${accounts.length}` : `${accounts.filter((a) => !a.isSystem).length} custom`} ledger account(s) from Firestore. You can re-populate anytime with Auto-Populate 2-Level COA.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearCoa(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={clearingCoa}
              onClick={handleClearSavedCoa}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {clearingCoa ? 'Clearing...' : 'Confirm Clear COA'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: 3-LEVEL CHART OF ACCOUNTS (01-001-0000 FORMAT WITH CUSTOMER COLUMNS) */}
      {tab === 'coa' && (
        <div className="space-y-4">
          {coaDraftRows.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-lg overflow-hidden">
              <div className="px-5 py-3 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Populated 2-Level COA Preview (Unsaved · {coaDraftRows.length} Accounts)
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    Edit account codes or titles below if needed, then click Save 2-Level COA to store in Firestore or Clear to discard.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClearTwoLevelDraft}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={savingDraftCoa}
                    onClick={handleSaveTwoLevelDraft}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingDraftCoa ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500">
                      <th className="py-2 px-4">Code (XX-YYY-ZZZZ)</th>
                      <th className="py-2 px-4">Account Title</th>
                      <th className="py-2 px-4">Level</th>
                      <th className="py-2 px-4">Type</th>
                      <th className="py-2 px-4">Normal Bal.</th>
                      <th className="py-2 px-4 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {coaDraftRows.map((row) => (
                      <tr key={row.id} className={row.level === 1 ? 'bg-slate-50/60 dark:bg-slate-800/30 font-semibold' : ''}>
                        <td className="py-1.5 px-4">
                          <input
                            value={row.code}
                            onChange={(e) =>
                              setCoaDraftRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, code: e.target.value } : r))
                              )
                            }
                            className="w-32 px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="py-1.5 px-4">
                          <input
                            value={row.name}
                            onChange={(e) =>
                              setCoaDraftRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r))
                              )
                            }
                            className="w-full min-w-[240px] px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="py-1.5 px-4 text-slate-500">Level {row.level}</td>
                        <td className="py-1.5 px-4 text-slate-500">{row.accountType}</td>
                        <td className="py-1.5 px-4 text-slate-500">{row.normalBalance}</td>
                        <td className="py-1.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setCoaDraftRows((prev) => prev.filter((r) => r.id !== row.id))}
                            className="text-slate-400 hover:text-red-600 p-1"
                            aria-label="Remove draft row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Hierarchy &amp; Account Name</th>
                  <th className="py-3 px-4">Account Code</th>
                  <th className="py-3 px-4">Category / Sub-Type</th>
                  <th className="py-3 px-4">Customer Contact / Mobile / Tier</th>
                  <th className="py-3 px-4 text-right">Opening Bal.</th>
                  <th className="py-3 px-4 text-right">Live Balance (PKR)</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {level1.map((l1) => {
                  const l2List = getChildren(l1.id);
                  const l1Open = isExpanded(l1.id);
                  return (
                    <React.Fragment key={l1.id}>
                      <tr className="bg-slate-50/60 dark:bg-slate-800/40 font-semibold">
                        <td className="py-3 px-6">
                          <button
                            type="button"
                            onClick={() => setExpanded((p) => ({ ...p, [l1.id]: !l1Open }))}
                            className="inline-flex items-center gap-2 text-slate-900 dark:text-slate-100"
                          >
                            {l1Open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            {l1.name}
                          </button>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">{l1.code}</td>
                        <td className="py-3 px-4 text-xs text-slate-500">Level 1 · {l1.accountType}</td>
                        <td className="py-3 px-4 text-xs text-slate-400">—</td>
                        <td className="py-3 px-4 text-right text-xs text-slate-400">—</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(rolledBalance(l1))}
                        </td>
                        <td className="py-3 px-6 text-right text-xs text-slate-400">Root</td>
                      </tr>

                      {l1Open &&
                        l2List.map((l2) => {
                          const l3List = getChildren(l2.id);
                          const l2Open = isExpanded(l2.id);
                          return (
                            <React.Fragment key={l2.id}>
                              <tr className="font-medium">
                                <td className="py-2.5 pl-11 pr-6">
                                  <button
                                    type="button"
                                    onClick={() => setExpanded((p) => ({ ...p, [l2.id]: !l2Open }))}
                                    className="inline-flex items-center gap-2 text-slate-800 dark:text-slate-200"
                                  >
                                    {l2Open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                    {l2.name}
                                  </button>
                                </td>
                                <td className="py-2.5 px-4 font-mono text-xs text-slate-500">{l2.code}</td>
                                <td className="py-2.5 px-4 text-xs text-slate-500">Level 2 Group</td>
                                <td className="py-2.5 px-4 text-xs text-slate-400">—</td>
                                <td className="py-2.5 px-4 text-right text-xs text-slate-400">—</td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {formatCurrency(rolledBalance(l2))}
                                </td>
                                <td className="py-2.5 px-6 text-right">
                                  {permissions.create && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const defaultSub = inferDefaultSubTypeForParent(l2);
                                        setEditingAccount(null);
                                        setAcctForm({
                                          code: suggestNextAccountCode(accounts, 3, l2.id),
                                          name: '',
                                          level: 3,
                                          accountType: l2.accountType,
                                          subType: defaultSub,
                                          parentId: l2.id,
                                          openingBalance: '0',
                                          contactPerson: '',
                                          contactDesignation: '',
                                          logoUrl: '',
                                          email: '',
                                          mobile: '',
                                          phone: '',
                                          address: '',
                                          taxId: '',
                                          totalSpent: '0',
                                          loyaltyTier: 'Bronze',
                                          customerStatus: 'Active',
                                          blacklistReason: '',
                                        });
                                        setErrorMsg(null);
                                        setAcctModalOpen(true);
                                      }}
                                      className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                                    >
                                      + Add Child
                                    </button>
                                  )}
                                </td>
                              </tr>

                              {l2Open &&
                                l3List.map((l3) => {
                                  const isCustBlacklisted =
                                    l3.subType === 'Customer' && l3.customerStatus === 'Blacklisted';
                                  return (
                                    <tr
                                      key={l3.id}
                                      className={
                                        isCustBlacklisted
                                          ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
                                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                                      }
                                    >
                                      <td className="py-2.5 pl-18 pr-6 text-slate-800 dark:text-slate-200 font-medium">
                                        <div>{l3.name}</div>
                                        {isCustBlacklisted && (
                                          <div className="text-[11px] font-normal text-red-600 dark:text-red-400 flex items-center gap-1 mt-0.5">
                                            <Ban className="w-3 h-3 shrink-0" />
                                            <span>
                                              Blacklisted · Service Stopped
                                              {l3.blacklistReason ? ` — ${l3.blacklistReason}` : ''}
                                            </span>
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500">{l3.code}</td>
                                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                                        {l3.subType === 'Customer' ? (
                                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                                            Customer
                                          </span>
                                        ) : (
                                          l3.subType
                                        )}
                                      </td>
                                      <td className="py-2.5 px-4 text-xs">
                                        {l3.subType === 'Customer' ? (
                                          <div>
                                            <div className="text-slate-800 dark:text-slate-200">
                                              {l3.contactPerson || '—'} ·{' '}
                                              <span className={tierTextClass(l3.loyaltyTier || 'Bronze')}>
                                                {l3.loyaltyTier || 'Bronze'}
                                              </span>
                                            </div>
                                            <div className="font-mono text-slate-500">
                                              {l3.mobile || '—'} · {l3.email || '—'}
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="text-slate-400">—</span>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-500">
                                        {l3.subType === 'Customer'
                                          ? formatCurrency(l3.openingBalance ?? 0)
                                          : '—'}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                        {formatCurrency(l3.balance)}
                                      </td>
                                      <td className="py-2.5 px-6 text-right">
                                        <div className="inline-flex items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() => openAccountLedger(l3.id)}
                                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                            title="Open General Ledger report with Invoice & Voucher drilldown"
                                          >
                                            <BookOpen className="w-3 h-3" /> GL Ledger
                                          </button>
                                          {l3.subType === 'Customer' && (
                                            <button
                                              type="button"
                                              onClick={() => setSelectedCustomer(accountToCustomer(l3))}
                                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                            >
                                              <Eye className="w-3 h-3" /> Profile
                                            </button>
                                          )}
                                          {l3.subType === 'Customer' && permissions.edit && (
                                            isCustBlacklisted ? (
                                              <button
                                                type="button"
                                                disabled={blacklistBusy}
                                                onClick={() => handleRestoreCustomerService(accountToCustomer(l3))}
                                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap"
                                              >
                                                <RotateCcw className="w-3 h-3" /> Restore
                                              </button>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => openBlacklistModal(accountToCustomer(l3))}
                                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                                              >
                                                <Ban className="w-3 h-3" /> Blacklist
                                              </button>
                                            )
                                          )}
                                          {permissions.edit && (
                                            <button
                                              type="button"
                                              onClick={() => openEditAccountModal(l3)}
                                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                            >
                                              <Pencil className="w-3 h-3" /> Edit
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                            </React.Fragment>
                          );
                        })}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            {level1.length === 0 && (
              <div className="p-10 text-center space-y-3">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Chart of Accounts is empty
                </div>
                <p className="text-xs text-slate-500">
                  Click Auto-Populate 2-Level COA above to load the 01-000-0000 .. 05-002-0000 structure, review it, and click Save.
                </p>
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMER ACCOUNTS INSIDE CHART OF ACCOUNTS (CATEGORY: CUSTOMER) */}
      {tab === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={custSearch}
                onChange={(e) => setCustSearch(e.target.value)}
                placeholder="Search customer code, name, contact, mobile..."
                className="pl-9 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-80 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
                {(['ALL', 'Active', 'On Hold', 'Blacklisted', 'Archived'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? st === 'Blacklisted'
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {st === 'ALL'
                      ? 'All Status'
                      : st === 'Blacklisted'
                        ? `Blacklisted (${blacklistedCount})`
                        : st}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
                {(['ALL', 'Gold', 'Silver', 'Bronze'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTierFilter(t)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      tierFilter === t
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t === 'ALL' ? 'All Tiers' : `${t} Tier`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-6">COA Code &amp; Client Account</th>
                    <th className="py-3 px-4">Contact Person &amp; Mobile</th>
                    <th className="py-3 px-4">Loyalty Tier</th>
                    <th className="py-3 px-4 text-right">Opening Bal. (PKR)</th>
                    <th className="py-3 px-4 text-right">Total Spent (PKR)</th>
                    <th className="py-3 px-4 text-right">Outstanding (PKR)</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredCustomers.map((c) => {
                    const { outstanding } = getCustomerBalances(c);
                    const rawAcc = accounts.find((a) => a.id === c.id);
                    const isBlacklisted = c.status === 'Blacklisted';
                    return (
                      <tr
                        key={c.id}
                        className={
                          isBlacklisted
                            ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="py-3.5 px-6">
                          <div className="flex items-start gap-2.5">
                            {c.logoUrl && (
                              <img
                                src={c.logoUrl}
                                alt={c.companyName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 object-contain bg-white shrink-0 mt-0.5"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-mono text-xs text-slate-500">{c.code} · Category: Customer</div>
                              <div className="font-medium text-slate-900 dark:text-slate-100">{c.companyName}</div>
                              {isBlacklisted ? (
                                <div className="mt-1 space-y-0.5">
                                  <div className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400">
                                    <Ban className="w-3.5 h-3.5 shrink-0" />
                                    <span>Blacklisted · Service Stopped</span>
                                  </div>
                                  {c.blacklistReason && (
                                    <div
                                      className="text-xs text-red-600 dark:text-red-300 max-w-sm truncate"
                                      title={c.blacklistReason}
                                    >
                                      Reason: {c.blacklistReason}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {c.status} · {c.taxId || 'No NTN/Tax ID'}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-800 dark:text-slate-200">
                            {c.contactPerson}
                            {c.contactDesignation ? ` · ${c.contactDesignation}` : ''}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {c.mobile} · {c.email}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className={`inline-flex items-center gap-1.5 text-xs ${tierTextClass(c.loyaltyTier)}`}>
                            <Award className="w-3.5 h-3.5" />
                            {c.loyaltyTier}
                          </span>
                          <div className="text-xs text-slate-400 font-mono tabular-nums">
                            {c.loyaltyPoints ?? Math.round(c.totalSpent / 100)} pts
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatCurrency(c.openingBalance)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
                          {formatCurrency(c.totalSpent)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                          <span className={outstanding > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>
                            {formatCurrency(outstanding)}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedCustomer(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Ledger
                            </button>
                            {permissions.edit && (
                              isBlacklisted ? (
                                <button
                                  type="button"
                                  disabled={blacklistBusy}
                                  onClick={() => handleRestoreCustomerService(c)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap shrink-0"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Restore Service
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openBlacklistModal(c)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap shrink-0"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  Blacklist
                                </button>
                              )
                            )}
                            {permissions.edit && rawAcc && (
                              <button
                                type="button"
                                onClick={() => openEditAccountModal(rawAcc)}
                                className="px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCustomers.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 px-6 text-center text-sm text-slate-500">
                        No customer accounts found under Chart of Accounts.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CASH & BANK BOOK (DUAL RECEIPTS / PAYMENTS REGISTER) */}
      {tab === 'cashbank' && (
        <CashBankBookView
          uid={uid}
          accounts={accounts}
          journalEntries={journalEntries}
          companyProfile={companyProfile}
          permissions={permissions}
          isAdmin={isAdmin}
          onNotice={showNotice}
        />
      )}

      {/* TAB 4: DOUBLE-ENTRY JOURNAL ENTRIES */}
      {tab === 'journals' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
          {journalEntries.map((je) => {
            const { invoice: linkedInvoice } = findLinkedInvoiceAndPayment(je, invoices, payments);
            return (
              <div key={je.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                      <button
                        type="button"
                        onClick={() => setDrilldownVoucher(je)}
                        className="font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                      >
                        {je.entryNumber}
                      </button>
                      <span>·</span>
                      <span>{je.entryDate}</span>
                      <span>·</span>
                      <span>{je.referenceType}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-1">
                      {je.description}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDrilldownVoucher(je)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        Voucher
                      </button>
                      {linkedInvoice && (
                        <button
                          type="button"
                          onClick={() => setDrilldownInvoice(linkedInvoice)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/30"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {linkedInvoice.invoiceNumber}
                        </button>
                      )}
                    </div>
                    <div className="text-right font-mono tabular-nums text-xs">
                      <div className="text-slate-500">Balanced Total (PKR)</div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(je.totalDebit)}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
                        <th className="py-2 px-3">Account</th>
                        <th className="py-2 px-3">Memo</th>
                        <th className="py-2 px-3 text-right">Debit (PKR)</th>
                        <th className="py-2 px-3 text-right">Credit (PKR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {je.lines.map((line, i) => (
                        <tr key={i}>
                          <td className="py-2 px-3 font-medium">
                            <span className="font-mono text-slate-500 mr-2">{line.accountCode}</span>
                            {line.accountName}
                          </td>
                          <td className="py-2 px-3 text-slate-500">{line.memo || '—'}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {line.debit > 0 ? formatCurrency(line.debit) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {line.credit > 0 ? formatCurrency(line.credit) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 4B: ACCOUNT / GENERAL LEDGER REPORT WITH INVOICE & VOUCHER DRILLDOWN */}
      {tab === 'ledger' && (
        <LedgerReportPanel
          accounts={accounts}
          customers={customers}
          journalEntries={journalEntries}
          invoices={invoices}
          payments={payments}
          projects={projects}
          bankAccounts={bankAccounts}
          companyProfile={companyProfile}
          selectedAccountId={ledgerAccountId || level3Accounts[0]?.id || ''}
          onSelectAccountId={setLedgerAccountId}
          fromDate={ledgerFromDate}
          toDate={ledgerToDate}
          onChangeFromDate={setLedgerFromDate}
          onChangeToDate={setLedgerToDate}
          onNotice={showNotice}
          onError={setErrorMsg}
        />
      )}

      {/* TAB 5: AUTOMATED FINANCIAL REPORTS */}
      {tab === 'reports' && (
        <div className="space-y-4">
          {/* Corporate Letterhead Header for Summary Financial Reports (Screen + Print) */}
          {reportType !== 'ledger' && (
            <div className="bg-white text-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-6 py-4 flex flex-wrap items-center justify-between gap-4 print:border-0 print:border-b-2 print:border-slate-900 print:rounded-none print:px-0">
              <div className="flex items-center gap-4">
                <PowersoftLogo branding={companyBranding} compact />
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div className="font-bold text-slate-900">{companyBranding.companyName}</div>
                  {cleanAddressLines(companyBranding) && (
                    <div>{cleanAddressLines(companyBranding)}</div>
                  )}
                  {companyBranding.phone && <div>Tel: {companyBranding.phone}</div>}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Financial Statement (PKR)
                </div>
                <div className="text-sm font-bold text-slate-900">
                  {reportType === 'trial'
                    ? 'Automated Trial Balance'
                    : reportType === 'pnl'
                    ? 'Statement of Profit & Loss'
                    : 'Balance Sheet'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">As of {todayIso()}</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit print:hidden">
            {[
              { id: 'trial', label: 'Trial Balance' },
              { id: 'pnl', label: 'Profit & Loss' },
              { id: 'bs', label: 'Balance Sheet' },
              { id: 'ledger', label: 'Account Ledger' },
            ].map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setReportType(r.id as typeof reportType)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  reportType === r.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {reportType === 'ledger' && (
            <LedgerReportPanel
              accounts={accounts}
              customers={customers}
              journalEntries={journalEntries}
              invoices={invoices}
              payments={payments}
              projects={projects}
              bankAccounts={bankAccounts}
              companyProfile={companyProfile}
              selectedAccountId={ledgerAccountId || level3Accounts[0]?.id || ''}
              onSelectAccountId={setLedgerAccountId}
              fromDate={ledgerFromDate}
              toDate={ledgerToDate}
              onChangeFromDate={setLedgerFromDate}
              onChangeToDate={setLedgerToDate}
              onNotice={showNotice}
              onError={setErrorMsg}
            />
          )}

          {reportType === 'trial' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold">Automated Trial Balance — PKR (As of {todayIso()})</h3>
                <span className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  Net Delta: {formatCurrency(trialDebitSum - trialCreditSum)}
                </span>
              </div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <th className="py-2.5 px-6">Code</th>
                    <th className="py-2.5 px-4">Ledger Account</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4 text-right">Debit (PKR)</th>
                    <th className="py-2.5 px-6 text-right">Credit (PKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {level3Accounts.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-6 font-mono text-xs text-slate-500">{a.code}</td>
                      <td className="py-2.5 px-4 font-medium">
                        <button
                          type="button"
                          onClick={() => openAccountLedger(a.id, true)}
                          className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                          title="Open Account Ledger with Invoice & Voucher drilldown"
                        >
                          {a.name}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-500">
                        {a.accountType} · {a.subType}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {a.normalBalance === 'Debit' ? formatCurrency(a.balance) : '—'}
                      </td>
                      <td className="py-2.5 px-6 text-right font-mono tabular-nums">
                        {a.normalBalance === 'Credit' ? formatCurrency(a.balance) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 dark:border-slate-700 font-semibold bg-slate-50 dark:bg-slate-800/40">
                    <td colSpan={3} className="py-3 px-6">Totals (PKR)</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatCurrency(trialDebitSum)}</td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums">{formatCurrency(trialCreditSum)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {reportType === 'pnl' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-6">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex justify-between items-center">
                <h3 className="text-base font-semibold">Statement of Profit &amp; Loss (PKR)</h3>
                <span className="text-xs text-slate-500 font-mono">Click any account to open Ledger</span>
              </div>
              <div className="space-y-4">
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">REVENUE (04-000-0000)</h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {revenueAccounts.map((a) => (
                      <div key={a.id} className="py-2 flex justify-between text-sm">
                        <button
                          type="button"
                          onClick={() => openAccountLedger(a.id, true)}
                          className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                        >
                          {a.code} · {a.name}
                        </button>
                        <span className="font-mono tabular-nums">{formatCurrency(a.balance)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between text-sm font-semibold">
                    <span>Total Revenue</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totalRevenue)}</span>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">OPERATING EXPENSES (05-000-0000)</h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {expenseAccounts.map((a) => (
                      <div key={a.id} className="py-2 flex justify-between text-sm">
                        <button
                          type="button"
                          onClick={() => openAccountLedger(a.id, true)}
                          className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                        >
                          {a.code} · {a.name}
                        </button>
                        <span className="font-mono tabular-nums">{formatCurrency(a.balance)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between text-sm font-semibold">
                    <span>Total Operating Expenses</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totalExpense)}</span>
                  </div>
                </div>

                <div className="pt-4 border-t-2 border-slate-900 dark:border-slate-600 flex justify-between text-base font-bold">
                  <span>Net Operating Income (PKR)</span>
                  <span className={`font-mono tabular-nums ${netIncome >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}`}>
                    {formatCurrency(netIncome)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {reportType === 'bs' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-6">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex justify-between items-center">
                <h3 className="text-base font-semibold">Statement of Financial Position (Balance Sheet — PKR)</h3>
                <span className="text-xs font-mono text-slate-500">Click any account to open Ledger</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-500">ASSETS (01-000-0000)</h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {assetAccounts.map((a) => (
                      <div key={a.id} className="py-2 flex justify-between text-sm">
                        <button
                          type="button"
                          onClick={() => openAccountLedger(a.id, true)}
                          className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                        >
                          {a.code} · {a.name}
                        </button>
                        <span className="font-mono tabular-nums">{formatCurrency(a.balance)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t-2 border-slate-900 dark:border-slate-600 flex justify-between text-sm font-bold">
                    <span>Total Assets</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totalAssets)}</span>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-500">LIABILITIES (02-000-0000)</h4>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {liabilityAccounts.map((a) => (
                        <div key={a.id} className="py-2 flex justify-between text-sm">
                          <button
                            type="button"
                            onClick={() => openAccountLedger(a.id, true)}
                            className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                          >
                            {a.code} · {a.name}
                          </button>
                          <span className="font-mono tabular-nums">{formatCurrency(a.balance)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-500">EQUITY &amp; CURRENT EARNINGS (03-000-0000)</h4>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {equityAccounts.map((a) => (
                        <div key={a.id} className="py-2 flex justify-between text-sm">
                          <button
                            type="button"
                            onClick={() => openAccountLedger(a.id, true)}
                            className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                          >
                            {a.code} · {a.name}
                          </button>
                          <span className="font-mono tabular-nums">{formatCurrency(a.balance)}</span>
                        </div>
                      ))}
                      <div className="py-2 flex justify-between text-sm">
                        <span>Current Period Net Income</span>
                        <span className="font-mono tabular-nums">{formatCurrency(netIncome)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="pt-3 border-t-2 border-slate-900 dark:border-slate-600 flex justify-between text-sm font-bold">
                    <span>Total Liabilities &amp; Equity</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totalLiabilities + totalEquity)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Customer 360 Statement & Opening Balance Payment Ledger Drawer */}
      {activeSelectedCustomer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Building2 className="w-3.5 h-3.5" />
                  <span className="font-mono">{activeSelectedCustomer.code}</span>
                  <span>·</span>
                  <span>COA Client Ledger</span>
                  <span>·</span>
                  <span className={tierTextClass(activeSelectedCustomer.loyaltyTier)}>
                    {activeSelectedCustomer.loyaltyTier} Tier
                  </span>
                </div>
                <div className="flex items-center gap-3 mt-1">
                  {activeSelectedCustomer.logoUrl && (
                    <img
                      src={activeSelectedCustomer.logoUrl}
                      alt={activeSelectedCustomer.companyName}
                      referrerPolicy="no-referrer"
                      className="h-10 max-w-[100px] object-contain border border-slate-200 dark:border-slate-700 rounded p-1 bg-white"
                    />
                  )}
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                    {activeSelectedCustomer.companyName}
                  </h2>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openAccountLedger(activeSelectedCustomer.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  GL Ledger Report
                </button>
                {permissions.edit && activeSelectedCustomer.status !== 'Blacklisted' && (
                  <button
                    type="button"
                    onClick={() => openBlacklistModal(activeSelectedCustomer)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Blacklist / Stop Service
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Close customer drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {activeSelectedCustomer.status === 'Blacklisted' && (
              <div className="border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 rounded-lg p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-800 dark:text-red-200">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Customer Blacklisted — Services Stopped</span>
                  </div>
                  <div className="text-xs text-red-700 dark:text-red-300">
                    <strong>Reason:</strong> {activeSelectedCustomer.blacklistReason || 'Service stopped by administrator.'}
                  </div>
                  {(activeSelectedCustomer.blacklistedByName || activeSelectedCustomer.blacklistedAt) && (
                    <div className="text-[11px] font-mono text-red-600/90 dark:text-red-400">
                      {activeSelectedCustomer.blacklistedByName ? `By ${activeSelectedCustomer.blacklistedByName}` : ''}
                      {activeSelectedCustomer.blacklistedAt ? ` · ${activeSelectedCustomer.blacklistedAt.slice(0, 10)}` : ''}
                    </div>
                  )}
                </div>
                {permissions.edit && (
                  <button
                    type="button"
                    disabled={blacklistBusy}
                    onClick={() => handleRestoreCustomerService(activeSelectedCustomer)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore Service
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Primary Contact</div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  {activeSelectedCustomer.contactPerson}
                  {activeSelectedCustomer.contactDesignation ? ` · ${activeSelectedCustomer.contactDesignation}` : ''}
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  {activeSelectedCustomer.email}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Mobile &amp; Office</div>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                  {activeSelectedCustomer.mobile}
                </div>
                {activeSelectedCustomer.phone && (
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {activeSelectedCustomer.phone}
                  </div>
                )}
                {activeSelectedCustomer.address && (
                  <div className="text-xs text-slate-500 dark:text-slate-400">{activeSelectedCustomer.address}</div>
                )}
              </div>
            </div>

            {(() => {
              const { custInvoices, custPayments, totalBilled, totalPaid, outstanding } =
                getCustomerBalances(activeSelectedCustomer);
              const custProjects = projects.filter((p) => p.customerId === activeSelectedCustomer.id);
              const custSubs = subscriptions.filter((s) => s.customerId === activeSelectedCustomer.id);

              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Opening Balance</div>
                      <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(activeSelectedCustomer.openingBalance)}
                      </div>
                    </div>
                    <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-xs text-slate-500 dark:text-slate-400">New Charges</div>
                      <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(totalBilled)}
                      </div>
                    </div>
                    <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Payments Recv.</div>
                      <div className="mt-1 text-base font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(totalPaid)}
                      </div>
                    </div>
                    <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Net Outstanding</div>
                      <div className="mt-1 text-base font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {formatCurrency(outstanding)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Assigned Projects ({custProjects.length}) &amp; Subscriptions ({custSubs.length})
                    </h3>
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                      {custProjects.map((p) => (
                        <div key={p.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-slate-500">{p.code}</span>
                              <span className="font-medium text-slate-900 dark:text-slate-100">{p.name}</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                · {p.projectType || 'Cloud'} · {p.supportModel}
                              </span>
                            </div>
                            {p.description && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                                {p.description}
                              </div>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {formatCurrency(p.contractValue)}
                          </span>
                        </div>
                      ))}
                      {custSubs.map((s) => (
                        <div key={s.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-medium text-slate-900 dark:text-slate-100">{s.planName}</span>
                            <span className="text-slate-400"> · {s.billingCycle} Subscription</span>
                          </div>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {formatCurrency(s.amount)}
                          </span>
                        </div>
                      ))}
                      {custProjects.length === 0 && custSubs.length === 0 && (
                        <div className="px-4 py-3 text-xs text-slate-500">No projects or subscriptions assigned yet.</div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Invoice Ledger ({custInvoices.length})
                    </h3>
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                      {custInvoices.map((inv) => (
                        <div key={inv.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <button
                              type="button"
                              onClick={() => setDrilldownInvoice(inv)}
                              className="font-mono font-medium text-sky-700 dark:text-sky-400 hover:underline"
                            >
                              {inv.invoiceNumber}
                            </button>
                            <span className="text-slate-500 dark:text-slate-400">
                              {' '}· Issued {inv.issueDate} · {inv.status}
                            </span>
                          </div>
                          <div className="font-mono tabular-nums text-right">
                            <span className="text-slate-900 dark:text-slate-100">{formatCurrency(inv.totalAmount)}</span>
                            <span className="text-slate-400"> (Due {formatCurrency(inv.balanceDue)})</span>
                          </div>
                        </div>
                      ))}
                      {custInvoices.length === 0 && (
                        <div className="px-4 py-3 text-xs text-slate-500">No invoices issued yet.</div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Payment History ({custPayments.length})
                    </h3>
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                      {custPayments.map((pmt) => (
                        <div key={pmt.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-medium text-slate-900 dark:text-slate-100">{pmt.method}</span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {' '}· {pmt.paymentDate} · {pmt.accountName} {pmt.reference ? `(${pmt.reference})` : ''}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                            +{formatCurrency(pmt.amount)}
                          </span>
                        </div>
                      ))}
                      {custPayments.length === 0 && (
                        <div className="px-4 py-3 text-xs text-slate-500">No payments recorded yet.</div>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Add / Edit Account Modal (with Auto-Suggested XX-YYY-ZZZZ ID & Unified Customer Fields) */}
      {acctModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-semibold">
                {editingAccount
                  ? `Edit Ledger Account — ${editingAccount.code}`
                  : 'Add Account to 3-Level COA (01-001-0000 Format)'}
              </h3>
              <button type="button" onClick={() => setAcctModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAccount} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Hierarchy Level *</label>
                  <select
                    disabled={Boolean(editingAccount)}
                    value={acctForm.level}
                    onChange={(e) => handleModalLevelChange(Number(e.target.value) as 2 | 3)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value={2}>Level 2 (Group)</option>
                    <option value={3}>Level 3 (Posting / Customer)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Account Category *
                  </label>
                  <select
                    disabled={Boolean(editingAccount) || acctForm.level === 2}
                    value={acctForm.level === 2 ? 'Group' : acctForm.subType}
                    onChange={(e) => handleModalSubTypeChange(e.target.value as AccountSubType)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    {acctForm.level === 2 ? (
                      <option value="Group">Group</option>
                    ) : (
                      <>
                        <option value="Standard">Standard Ledger</option>
                        <option value="Customer">Customer</option>
                        <option value="Cash">Cash</option>
                        <option value="Bank">Bank</option>
                        <option value="Receivable">Receivable</option>
                        <option value="Payable">Payable</option>
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-500">
                      Account Code *
                    </label>
                    {!editingAccount && (
                      <button
                        type="button"
                        onClick={() =>
                          setAcctForm((prev) => ({
                            ...prev,
                            code: suggestNextAccountCode(accounts, prev.level, prev.parentId),
                          }))
                        }
                        className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        Auto-Suggest
                      </button>
                    )}
                  </div>
                  <input
                    required
                    disabled={Boolean(editingAccount)}
                    value={acctForm.code}
                    onChange={(e) => setAcctForm({ ...acctForm, code: e.target.value })}
                    placeholder="01-001-0001"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Parent Account *</label>
                  <select
                    required
                    disabled={Boolean(editingAccount)}
                    value={acctForm.parentId}
                    onChange={(e) => handleModalParentChange(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    {accounts
                      .filter((a) => a.level === (acctForm.level === 3 ? 2 : 1))
                      .sort((a, b) => a.code.localeCompare(b.code))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name} ({p.accountType})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    {acctForm.subType === 'Customer' ? 'Customer / Company Name *' : 'Account Name *'}
                  </label>
                  <input
                    required
                    value={acctForm.name}
                    onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })}
                    placeholder={
                      acctForm.subType === 'Customer'
                        ? 'e.g. Crescent Logistics (Pvt) Ltd'
                        : 'e.g. Allied Bank Operating PKR'
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              {acctForm.level === 3 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Opening Balance (PKR)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={acctForm.openingBalance}
                      onChange={(e) => setAcctForm({ ...acctForm, openingBalance: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                    />
                  </div>
                  {acctForm.subType === 'Customer' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1">
                        Historical Total Spent (PKR — Loyalty Basis)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={acctForm.totalSpent}
                        onChange={(e) => setAcctForm({ ...acctForm, totalSpent: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Unified Customer Fields shown directly inside COA when Account Category === 'Customer' */}
              {acctForm.level === 3 && acctForm.subType === 'Customer' && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 bg-slate-50/60 dark:bg-slate-950/40">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Customer Account Profile Columns (Category: Customer)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Contact Person *</label>
                      <input
                        required
                        value={acctForm.contactPerson}
                        onChange={(e) => setAcctForm({ ...acctForm, contactPerson: e.target.value })}
                        placeholder="Bilal Siddiqui"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Contact Designation</label>
                      <input
                        value={acctForm.contactDesignation}
                        onChange={(e) => setAcctForm({ ...acctForm, contactDesignation: e.target.value })}
                        placeholder="CEO / Director Finance"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Mobile Number *</label>
                      <input
                        required
                        value={acctForm.mobile}
                        onChange={(e) => setAcctForm({ ...acctForm, mobile: e.target.value })}
                        placeholder="+92-300-8421190"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Billing Email *</label>
                      <input
                        required
                        type="email"
                        value={acctForm.email}
                        onChange={(e) => setAcctForm({ ...acctForm, email: e.target.value })}
                        placeholder="billing@client.pk"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Office Phone</label>
                      <input
                        value={acctForm.phone}
                        onChange={(e) => setAcctForm({ ...acctForm, phone: e.target.value })}
                        placeholder="+92-42-35761120"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">NTN / Tax ID</label>
                      <input
                        value={acctForm.taxId}
                        onChange={(e) => setAcctForm({ ...acctForm, taxId: e.target.value })}
                        placeholder="NTN-4192014-8"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-500 mb-1">Billing Address</label>
                      <input
                        value={acctForm.address}
                        onChange={(e) => setAcctForm({ ...acctForm, address: e.target.value })}
                        placeholder="Gulberg III, Lahore"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
                      {acctForm.logoUrl && (
                        <img
                          src={acctForm.logoUrl}
                          alt="Customer Logo"
                          referrerPolicy="no-referrer"
                          className="h-10 max-w-[110px] object-contain border border-slate-200 dark:border-slate-700 rounded p-1 bg-white"
                        />
                      )}
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                        <ImagePlus className="w-3.5 h-3.5" />
                        {acctForm.logoUrl ? 'Change Customer Logo' : 'Upload Customer Logo'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const dataUrl = await compressLogoFileToDataUrl(file);
                              setAcctForm((prev) => ({ ...prev, logoUrl: dataUrl }));
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Unable to process logo.'
                              );
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                      {acctForm.logoUrl && (
                        <button
                          type="button"
                          onClick={() => setAcctForm((prev) => ({ ...prev, logoUrl: '' }))}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Remove Logo
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {editingAccount && (
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Loyalty Tier</label>
                        <select
                          value={acctForm.loyaltyTier}
                          onChange={(e) => setAcctForm({ ...acctForm, loyaltyTier: e.target.value as LoyaltyTier })}
                          className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                        >
                          <option value="Gold">Gold</option>
                          <option value="Silver">Silver</option>
                          <option value="Bronze">Bronze</option>
                        </select>
                      </div>
                    )}
                    <div className={editingAccount ? '' : 'sm:col-span-2'}>
                      <label className="block text-xs text-slate-500 mb-1">Customer Status</label>
                      <select
                        value={acctForm.customerStatus}
                        onChange={(e) =>
                          setAcctForm({
                            ...acctForm,
                            customerStatus: e.target.value as CustomerStatus,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      >
                        <option value="Active">Active</option>
                        <option value="On Hold">On Hold</option>
                        <option value="Blacklisted">Blacklisted (Stop Service)</option>
                        <option value="Archived">Archived</option>
                      </select>
                    </div>
                  </div>
                  {acctForm.customerStatus === 'Blacklisted' && (
                    <div className="p-3 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 rounded-lg space-y-1.5">
                      <label className="block text-xs font-semibold text-red-700 dark:text-red-300">
                        Stop Service / Blacklist Reason *
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={acctForm.blacklistReason}
                        onChange={(e) =>
                          setAcctForm({ ...acctForm, blacklistReason: e.target.value })
                        }
                        placeholder="State reason for stopping service (e.g. overdue balance, payment default, SLA breach)..."
                        className="w-full px-3 py-2 text-xs border border-red-200 dark:border-red-800 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                  )}
                </div>
              )}

              {errorMsg && acctModalOpen && (
                <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                  {errorMsg}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setAcctModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  {editingAccount ? 'Save Changes' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Blacklist Customer / Stop Service Modal */}
      {blacklistTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 shrink-0">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Blacklist Customer &amp; Stop Service
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {blacklistTarget.code ? `${blacklistTarget.code} · ` : ''}
                    {blacklistTarget.companyName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBlacklistTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 text-xs text-red-800 dark:text-red-200">
              Blacklisting immediately stops new Service Invoices, Subscription Billing Cycle runs, Project attachments, and Proposal/Agreement conversions for this customer. Existing ledger history and overdue payment collection remain accessible.
            </div>

            <form onSubmit={handleConfirmBlacklist} className="space-y-4 text-sm">
              <div>
                <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Quick Reason Presets
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {STOP_SERVICE_PRESET_REASONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setBlacklistReasonInput(preset);
                        setBlacklistModalError(null);
                      }}
                      className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                        blacklistReasonInput.trim() === preset
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Reason for Stop Service / Blacklist *
                </label>
                <textarea
                  rows={3}
                  required
                  value={blacklistReasonInput}
                  onChange={(e) => {
                    setBlacklistReasonInput(e.target.value);
                    if (blacklistModalError) setBlacklistModalError(null);
                  }}
                  placeholder="Enter exact reason (e.g., 90+ days overdue balance PKR 420,000, service suspended until settlement)..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              {blacklistModalError && (
                <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                  {blacklistModalError}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBlacklistTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={blacklistBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 font-medium whitespace-nowrap"
                >
                  <Ban className="w-4 h-4" />
                  {blacklistBusy ? 'Stopping Service...' : 'Confirm Blacklist & Stop Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Journal Entry Modal */}
      {jeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Post Balanced Journal Entry (PKR)</h3>
              <button type="button" onClick={() => setJeModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            {errorMsg && (
              <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handlePostJournal} className="space-y-4 text-sm">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Entry Date *</label>
                  <input type="date" required value={jeDate} onChange={(e) => setJeDate(e.target.value)} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs text-slate-500 mb-1">Narration / Description *</label>
                  <input required value={jeDesc} onChange={(e) => setJeDesc(e.target.value)} placeholder="e.g. Monthly office lease & utilities (PKR)" className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
              </div>

              <div className="space-y-2">
                {jeLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.accountId}
                      onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, accountId: e.target.value } : x)))}
                      className="col-span-5 px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                    >
                      {level3Accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="Memo"
                      value={line.memo}
                      onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, memo: e.target.value } : x)))}
                      className="col-span-3 px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Debit PKR"
                      value={line.debit}
                      onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, debit: e.target.value } : x)))}
                      className="col-span-2 px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Credit PKR"
                      value={line.credit}
                      onChange={(e) => setJeLines((p) => p.map((x, i) => (i === idx ? { ...x, credit: e.target.value } : x)))}
                      className="col-span-2 px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setJeLines((p) => [...p, { accountId: level3Accounts[0]?.id || '', debit: '0', credit: '0', memo: '' }])}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400"
                >
                  + Add Journal Line
                </button>
              </div>

              <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div>
                  Debits: <strong>{formatCurrency(totalJeDebit)}</strong> · Credits: <strong>{formatCurrency(totalJeCredit)}</strong>
                </div>
                <span className={Math.abs(totalJeDebit - totalJeCredit) < 0.01 && totalJeDebit > 0 ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600'}>
                  {Math.abs(totalJeDebit - totalJeCredit) < 0.01 && totalJeDebit > 0 ? 'Balanced' : 'Unbalanced'}
                </span>
              </div>

              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setJeModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                  Post Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      {/* CSV Import Modal for Accounts / Customers */}
      <CsvImportModal
        open={importMode === 'accounts'}
        title="Import Chart of Accounts & Customer Accounts (PKR)"
        description="Import Level 2/3 ledger accounts or Customer accounts (subType = Customer) in 01-001-0000 format. Blank codes are auto-suggested from parentCode."
        headers={[
          'code',
          'name',
          'level',
          'parentCode',
          'subType',
          'openingBalance',
          'contactPerson',
          'mobile',
          'email',
          'taxId',
          'address',
          'totalSpent',
        ]}
        sampleFilename="powercrm-coa-customers-template.csv"
        sampleRows={[
          [
            '',
            'Faysal Bank Corporate PKR',
            '3',
            '01-001-0000',
            'Bank',
            '1250000',
            '',
            '',
            '',
            '',
            '',
            '0',
          ],
          [
            '',
            'Karachi Maritime Logistics',
            '3',
            '01-002-0000',
            'Customer',
            '85000',
            'Zainab Raza',
            '+92-301-8892211',
            'finance@kml.pk',
            'NTN-5591021-4',
            'Shahrah-e-Faisal, Karachi',
            '920000',
          ],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportAccounts}
      />

      {/* CSV Import Modal for Journal Entries */}
      <CsvImportModal
        open={importMode === 'journals'}
        title="Import Balanced Journal Vouchers (PKR)"
        description="Import balanced double-entry journal vouchers using Level 3 account codes (e.g. 05-002-0002 and 01-001-0002)."
        headers={['entryDate', 'description', 'debitAccountCode', 'creditAccountCode', 'amount', 'memo']}
        sampleFilename="powercrm-journals-template.csv"
        sampleRows={[
          [todayIso(), 'Office Internet & Fiber Lease', '05-002-0002', '01-001-0002', '32000', 'Monthly fiber invoice'],
          [todayIso(), 'Petty Cash Replenishment', '01-001-0001', '01-001-0002', '50000', 'HQ cash float'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportJournals}
      />

      {/* Shared Drilldown Modals (Journal Entries Tab & Customer 360 Drawer) */}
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
          onJumpToAccountLedger={(accountId) => openAccountLedger(accountId)}
          onOpenReceiptPrint={(rcpt) => setDrilldownPrintReceipts([rcpt])}
          onNotice={showNotice}
        />
      )}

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
            setDrilldownPrintInvoices({ items: [inv], layout })
          }
          onNotice={showNotice}
        />
      )}
    </div>

      {drilldownPrintInvoices && (
        <ServiceInvoicePrintModal
          invoices={drilldownPrintInvoices.items}
          customers={customers}
          projects={projects}
          bankAccounts={bankAccounts}
          companyProfile={companyProfile}
          initialLayout={drilldownPrintInvoices.layout}
          onClose={() => setDrilldownPrintInvoices(null)}
        />
      )}

      {drilldownPrintReceipts && (
        <CashReceiptPrintModal
          receipts={drilldownPrintReceipts}
          accounts={accounts}
          companyProfile={companyProfile}
          onClose={() => setDrilldownPrintReceipts(null)}
        />
      )}
    </>
  );
};
