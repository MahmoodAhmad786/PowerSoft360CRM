import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileEdit,
  Landmark,
  Lock,
  Mail,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Send,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  Account,
  Allocation,
  AttendanceLog,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  Employee,
  Invoice,
  InvoiceBankAccountInfo,
  InvoiceBillingMode,
  InvoiceLineItem,
  JournalEntry,
  ModulePermissions,
  Project,
  ReminderLog,
  ServiceItem,
  SUBSCRIPTION_DUE_DAYS,
  addDaysIso,
  formatCurrency,
  isInvoicePosted,
  todayIso,
} from '../../types/cms';
import {
  createCompanyBankAccount,
  createInvoice,
  deleteCompanyBankAccount,
  deleteRecord,
  postServiceInvoiceToLedger,
  recordInvoicePayment,
  resolveActiveBankSnapshots,
  sendPaymentReminder,
  syncCurrentMonthInvoicesDueAndBanks,
  unpostServiceInvoice,
  updateCompanyBankAccount,
  updateServiceInvoice,
} from '../../services/cmsActions';
import { CsvImportModal } from '../CsvImportModal';
import { CustomerCombobox } from '../CustomerCombobox';
import { PowersoftLogo, ServiceInvoicePrintModal, useCompanyBranding } from '../PrintTemplates';
import { InvoicePrintLayout, resolvePrintableInvoiceBankAccounts } from '../../utils/invoicePdf';

function getDefaultDueDateForIssue(issueIso: string): string {
  if (issueIso.startsWith('2026-12') && issueIso <= '2026-12-10') {
    return '2026-12-10';
  }
  return addDaysIso(issueIso, 14);
}

interface InvoicingViewProps {
  uid: string;
  invoices: Invoice[];
  bankAccounts: CompanyBankAccount[];
  customers: Customer[];
  projects: Project[];
  serviceItems: ServiceItem[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  reminderLogs: ReminderLog[];
  employees?: Employee[];
  allocations?: Allocation[];
  attendance?: AttendanceLog[];
  companyProfile?: CompanyProfile | null;
  permissions: ModulePermissions;
  isAdmin?: boolean;
  onOpenUnpost?: () => void;
  initialEditInvoiceId?: string | null;
  onClearInitialEditInvoice?: () => void;
}

export const InvoicingView: React.FC<InvoicingViewProps> = ({
  uid,
  invoices,
  bankAccounts,
  customers,
  projects,
  serviceItems,
  accounts,
  journalEntries,
  reminderLogs,
  employees = [],
  allocations = [],
  attendance = [],
  companyProfile,
  permissions,
  isAdmin = false,
  onOpenUnpost,
  initialEditInvoiceId = null,
  onClearInitialEditInvoice,
}) => {
  const [companyBranding] = useCompanyBranding(companyProfile);
  const [statusFilter, setStatusFilter] = useState<'ALL' | Invoice['status']>('ALL');
  const [activeTab, setActiveTab] = useState<'invoices' | 'bank_accounts' | 'reminders'>('invoices');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<Invoice | null>(null);
  const [confirmDeleteInv, setConfirmDeleteInv] = useState<Invoice | null>(null);
  const [selectedPrintIds, setSelectedPrintIds] = useState<string[]>([]);
  const [printInvoices, setPrintInvoices] = useState<Invoice[]>([]);
  const [printInitialLayout, setPrintInitialLayout] = useState<InvoicePrintLayout | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const postIntentRef = useRef<boolean>(false);

  const activeServiceItems = useMemo(
    () => serviceItems.filter((s) => s.status === 'Active'),
    [serviceItems]
  );

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts]
  );

  // Separate Bank Accounts modal state
  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<CompanyBankAccount | null>(null);
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankTitleInput, setBankTitleInput] = useState('');
  const [bankNumberInput, setBankNumberInput] = useState('');
  const [bankIbanInput, setBankIbanInput] = useState('');
  const [bankBranchInput, setBankBranchInput] = useState('');
  const [bankDefaultInput, setBankDefaultInput] = useState(false);
  const [bankStatusInput, setBankStatusInput] = useState<'Active' | 'Inactive'>('Active');
  const [confirmDeleteBank, setConfirmDeleteBank] = useState<CompanyBankAccount | null>(null);

  // Invoice builder / editor state (PKR)
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [projectId, setProjectId] = useState('');
  const [billingMode, setBillingMode] = useState<InvoiceBillingMode>('service');
  const [hoursPeriodFrom, setHoursPeriodFrom] = useState(`${todayIso().slice(0, 7)}-01`);
  const [hoursPeriodTo, setHoursPeriodTo] = useState(todayIso());
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(() => getDefaultDueDateForIssue(todayIso()));
  const [includePreviousBalance, setIncludePreviousBalance] = useState(true);
  const [discountType, setDiscountType] = useState<'Percentage' | 'Fixed'>('Percentage');
  const [discountValue, setDiscountValue] = useState('0');
  const [taxRate, setTaxRate] = useState('0');
  const [showBankAccountsOnInvoice, setShowBankAccountsOnInvoice] = useState(true);
  const [selectedBankIds, setSelectedBankIds] = useState<string[]>([]);
  const [agreementDescription, setAgreementDescription] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceLineItem[]>([
    { lineType: 'service', description: 'Software Engineering & Backend Retainer', qty: 1, unitPrice: 75000, total: 75000 },
  ]);

  // Payment modal state
  const cashBankAccounts = accounts.filter(
    (a) => a.level === 3 && (a.subType === 'Bank' || a.subType === 'Cash')
  );
  const [payAccountId, setPayAccountId] = useState(cashBankAccounts[0]?.id || '');
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayIso());
  const [payMethod, setPayMethod] = useState<'Bank Transfer' | 'Cash' | 'Card' | 'Wire' | 'Check'>('Bank Transfer');
  const [payRef, setPayRef] = useState('');

  // Compute previous unpaid balance for selected customer in builder
  const selectedCustomer = customers.find((c) => c.id === customerId);
  const customerPreviousBalance = useMemo(() => {
    if (!selectedCustomer) return 0;
    const unpaidInvoices = invoices
      .filter(
        (i) =>
          i.customerId === selectedCustomer.id &&
          i.id !== editingInvoice?.id &&
          i.status !== 'Paid' &&
          isInvoicePosted(i, journalEntries)
      )
      .reduce((s, i) => s + i.balanceDue, 0);
    return Number((selectedCustomer.openingBalance + unpaidInvoices).toFixed(2));
  }, [selectedCustomer, invoices, editingInvoice?.id, journalEntries]);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'Active'),
    [employees]
  );

  const getEmployeeBillingMeta = (empId: string) => {
    const emp = employees.find((e) => e.id === empId);
    const projectAlloc = projectId
      ? allocations.find((a) => a.employeeId === empId && a.projectId === projectId && a.status === 'Active')
      : allocations.find((a) => a.employeeId === empId && a.status === 'Active');
    const resolvedRate =
      (projectAlloc?.hourlyRate && projectAlloc.hourlyRate > 0 ? projectAlloc.hourlyRate : undefined) ??
      (emp?.hourlyRate && emp.hourlyRate > 0 ? emp.hourlyRate : 0);
    const roleOnProject = projectAlloc?.roleOnProject || emp?.designation || '';
    return { emp, resolvedRate, roleOnProject };
  };

  const getLoggedAttendanceHours = (empId: string, fromIso: string, toIso: string): number => {
    const total = attendance
      .filter(
        (log) =>
          log.employeeId === empId &&
          (!fromIso || log.date >= fromIso) &&
          (!toIso || log.date <= toIso)
      )
      .reduce((sum, log) => sum + (Number(log.hoursWorked) || 0) + (Number(log.overtimeHours) || 0), 0);
    return Number(total.toFixed(2));
  };

  const buildEmployeeLineItem = (
    emp?: Employee,
    overrideHours?: number,
    overrideRate?: number
  ): InvoiceLineItem => {
    const targetEmp = emp || activeEmployees[0];
    if (!targetEmp) {
      return {
        lineType: 'employee_hours',
        description: 'Employee Billable Working Hours',
        periodFrom: hoursPeriodFrom,
        periodTo: hoursPeriodTo,
        workingHours: 8,
        hourlyRate: 2500,
        qty: 8,
        unitPrice: 2500,
        total: 20000,
      };
    }
    const { resolvedRate, roleOnProject } = getEmployeeBillingMeta(targetEmp.id);
    const loggedHrs = getLoggedAttendanceHours(targetEmp.id, hoursPeriodFrom, hoursPeriodTo);
    const hours =
      overrideHours !== undefined
        ? overrideHours
        : loggedHrs > 0
        ? loggedHrs
        : 8;
    const rate = overrideRate !== undefined ? overrideRate : resolvedRate;
    const cleanHours = Number((Number(hours) || 0).toFixed(2));
    const cleanRate = Number((Number(rate) || 0).toFixed(2));
    return {
      lineType: 'employee_hours',
      employeeId: targetEmp.id,
      employeeCode: targetEmp.empCode,
      employeeName: targetEmp.fullName,
      employeeDesignation: targetEmp.designation,
      roleOnProject,
      periodFrom: hoursPeriodFrom,
      periodTo: hoursPeriodTo,
      description: `${targetEmp.fullName} (${roleOnProject || targetEmp.designation}) — Working Hours`,
      taskDetails: '',
      workingHours: cleanHours,
      hourlyRate: cleanRate,
      qty: cleanHours,
      unitPrice: cleanRate,
      total: Number((cleanHours * cleanRate).toFixed(2)),
    };
  };

  const employeeHoursSummary = useMemo(() => {
    const empLines = lines.filter((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
    const svcLines = lines.filter((l) => l.lineType !== 'employee_hours' && !l.employeeId);
    const totalHours = empLines.reduce((s, l) => s + (Number(l.workingHours ?? l.qty) || 0), 0);
    const empSubtotal = empLines.reduce((s, l) => s + (Number(l.total) || 0), 0);
    const svcSubtotal = svcLines.reduce((s, l) => s + (Number(l.total) || 0), 0);
    return {
      hasEmpLines: empLines.length > 0,
      hasSvcLines: svcLines.length > 0,
      empCount: empLines.length,
      svcCount: svcLines.length,
      totalHours: Number(totalHours.toFixed(2)),
      empSubtotal: Number(empSubtotal.toFixed(2)),
      svcSubtotal: Number(svcSubtotal.toFixed(2)),
    };
  }, [lines]);

  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const discAmt =
    discountType === 'Percentage'
      ? (subtotal * Math.min(100, Math.max(0, Number(discountValue) || 0))) / 100
      : Math.min(subtotal, Math.max(0, Number(discountValue) || 0));
  const afterDisc = Math.max(0, subtotal - discAmt);
  const taxAmt = (afterDisc * Math.min(100, Math.max(0, Number(taxRate) || 0))) / 100;
  const prevAmt = includePreviousBalance ? customerPreviousBalance : 0;
  const grandTotal = afterDisc + taxAmt + prevAmt;

  const updateLine = (idx: number, patch: Partial<InvoiceLineItem>) => {
    setLines((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        if (next.lineType === 'employee_hours') {
          const hrs =
            patch.workingHours !== undefined
              ? Number(patch.workingHours)
              : patch.qty !== undefined
              ? Number(patch.qty)
              : Number(next.workingHours ?? next.qty ?? 0);
          const rate =
            patch.hourlyRate !== undefined
              ? Number(patch.hourlyRate)
              : patch.unitPrice !== undefined
              ? Number(patch.unitPrice)
              : Number(next.hourlyRate ?? next.unitPrice ?? 0);
          next.workingHours = Number.isFinite(hrs) ? hrs : 0;
          next.qty = Number.isFinite(hrs) ? hrs : 0;
          next.hourlyRate = Number.isFinite(rate) ? rate : 0;
          next.unitPrice = Number.isFinite(rate) ? rate : 0;
        }
        next.total = Number(((Number(next.qty) || 0) * (Number(next.unitPrice) || 0)).toFixed(2));
        return next;
      })
    );
  };

  const handleSelectEmployeeLine = (idx: number, empId: string) => {
    if (!empId) {
      updateLine(idx, {
        employeeId: undefined,
        employeeCode: undefined,
        employeeName: undefined,
        employeeDesignation: undefined,
        roleOnProject: undefined,
      });
      return;
    }
    const { emp, resolvedRate, roleOnProject } = getEmployeeBillingMeta(empId);
    if (!emp) return;
    const loggedHrs = getLoggedAttendanceHours(emp.id, hoursPeriodFrom, hoursPeriodTo);
    const currentLine = lines[idx];
    const nextHours = loggedHrs > 0 ? loggedHrs : Number(currentLine?.workingHours ?? currentLine?.qty) || 8;
    updateLine(idx, {
      lineType: 'employee_hours',
      employeeId: emp.id,
      employeeCode: emp.empCode,
      employeeName: emp.fullName,
      employeeDesignation: emp.designation,
      roleOnProject,
      periodFrom: currentLine?.periodFrom || hoursPeriodFrom,
      periodTo: currentLine?.periodTo || hoursPeriodTo,
      description: `${emp.fullName} (${roleOnProject || emp.designation}) — Working Hours`,
      workingHours: nextHours,
      qty: nextHours,
      hourlyRate: resolvedRate,
      unitPrice: resolvedRate,
    });
  };

  const handleSwitchBillingMode = (nextMode: InvoiceBillingMode) => {
    setBillingMode(nextMode);
    if (nextMode === 'employee_hours') {
      const onlyPlaceholderService =
        lines.length === 1 &&
        lines[0].lineType !== 'employee_hours' &&
        !lines[0].employeeId &&
        (!lines[0].description.trim() ||
          lines[0].description === 'Software Engineering & Backend Retainer' ||
          lines[0].description === 'Software Engineering & Backend Support' ||
          Boolean(lines[0].serviceItemId));
      if (onlyPlaceholderService && lines.every((l) => l.lineType !== 'employee_hours')) {
        setLines([buildEmployeeLineItem()]);
      }
    } else if (nextMode === 'combined') {
      const hasEmp = lines.some((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
      if (!hasEmp) {
        setLines((prev) => [...prev, buildEmployeeLineItem()]);
      }
    } else if (nextMode === 'service') {
      const onlyUnmodifiedEmp =
        lines.length === 1 &&
        lines[0].lineType === 'employee_hours' &&
        !lines[0].taskDetails?.trim();
      if (onlyUnmodifiedEmp) {
        const firstSvc = activeServiceItems[0];
        setLines([
          firstSvc
            ? {
                lineType: 'service',
                serviceItemId: firstSvc.id,
                serviceType: firstSvc.serviceType,
                description: firstSvc.description
                  ? `${firstSvc.itemName} — ${firstSvc.description}`
                  : firstSvc.itemName,
                qty: 1,
                unitPrice: firstSvc.rate,
                total: firstSvc.rate,
              }
            : {
                lineType: 'service',
                description: 'Software Engineering & Backend Support',
                qty: 1,
                unitPrice: 75000,
                total: 75000,
              },
        ]);
      }
    }
  };

  const handleLoadEmployeesFromAttendance = () => {
    const projectAllocatedIds = projectId
      ? allocations
          .filter((a) => a.projectId === projectId && a.status === 'Active')
          .map((a) => a.employeeId)
      : [];

    const candidates =
      projectAllocatedIds.length > 0
        ? activeEmployees.filter((e) => projectAllocatedIds.includes(e.id))
        : activeEmployees;

    const roster = candidates.length > 0 ? candidates : activeEmployees;
    if (roster.length === 0) {
      setErrorMsg('No active employees found in HR & Payroll. Add employees first.');
      return;
    }

    const withLoggedHours = roster
      .map((emp) => ({
        emp,
        loggedHrs: getLoggedAttendanceHours(emp.id, hoursPeriodFrom, hoursPeriodTo),
      }))
      .filter((entry) => entry.loggedHrs > 0);

    const newEmpLines =
      withLoggedHours.length > 0
        ? withLoggedHours.map(({ emp, loggedHrs }) => buildEmployeeLineItem(emp, loggedHrs))
        : roster.map((emp) => buildEmployeeLineItem(emp, 8));

    setLines((prev) => {
      if (billingMode === 'combined') {
        const existingServiceLines = prev.filter((l) => l.lineType !== 'employee_hours' && !l.employeeId);
        return [...existingServiceLines, ...newEmpLines];
      }
      return newEmpLines;
    });

    setToast(
      withLoggedHours.length > 0
        ? `Loaded ${withLoggedHours.length} employee(s) with logged attendance hours (${hoursPeriodFrom} to ${hoursPeriodTo}).`
        : `No biometric/mobile attendance logs found for ${hoursPeriodFrom} to ${hoursPeriodTo}; loaded ${roster.length} employee(s) with editable default 8.00 hrs.`
    );
    setTimeout(() => setToast(null), 4500);
  };

  const handleSelectServiceItem = (idx: number, svcId: string) => {
    if (!svcId) {
      updateLine(idx, { serviceItemId: undefined, serviceType: undefined });
      return;
    }
    const svc = activeServiceItems.find((s) => s.id === svcId);
    if (!svc) return;

    updateLine(idx, {
      lineType: 'service',
      serviceItemId: svc.id,
      serviceType: svc.serviceType,
      description: svc.description ? `${svc.itemName} — ${svc.description}` : svc.itemName,
      unitPrice: svc.rate,
    });

    if (svc.isApplicationLicense && svc.agreementDescription) {
      setAgreementDescription((prev) => {
        if (!prev.trim()) return svc.agreementDescription || '';
        if (prev.includes(svc.agreementDescription || '')) return prev;
        return `${prev}\n\n${svc.agreementDescription}`;
      });
    }

    if (svc.termsAndConditions) {
      setTermsAndConditions((prev) => {
        if (!prev.trim()) return svc.termsAndConditions || '';
        if (prev.includes(svc.termsAndConditions || '')) return prev;
        return `${prev}\n${svc.termsAndConditions}`;
      });
    }
  };

  const getNextInvoiceNumber = () => {
    const year = new Date().getFullYear();
    const nums = invoices
      .map((i) => {
        const match = i.invoiceNumber.match(/(\d+)$/);
        return match ? Number(match[1]) : 0;
      })
      .filter((n) => !Number.isNaN(n) && n < 10000);
    const nextSeq = (nums.length > 0 ? Math.max(...nums) : 100) + 1;
    return `INV-${year}-${String(nextSeq).padStart(3, '0')}`;
  };

  const openBankModal = (ba?: CompanyBankAccount) => {
    setErrorMsg(null);
    if (ba) {
      setEditingBank(ba);
      setBankNameInput(ba.bankName);
      setBankTitleInput(ba.accountTitle);
      setBankNumberInput(ba.accountNumber);
      setBankIbanInput(ba.iban || '');
      setBankBranchInput(ba.branchName || '');
      setBankDefaultInput(ba.isDefault);
      setBankStatusInput(ba.status);
    } else {
      setEditingBank(null);
      setBankNameInput('');
      setBankTitleInput('');
      setBankNumberInput('');
      setBankIbanInput('');
      setBankBranchInput('');
      setBankDefaultInput(bankAccounts.length === 0);
      setBankStatusInput('Active');
    }
    setBankModalOpen(true);
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankNameInput.trim() || !bankTitleInput.trim() || !bankNumberInput.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      if (editingBank) {
        await updateCompanyBankAccount(editingBank.id, {
          bankName: bankNameInput,
          accountTitle: bankTitleInput,
          accountNumber: bankNumberInput,
          iban: bankIbanInput,
          branchName: bankBranchInput,
          isDefault: bankDefaultInput,
          status: bankStatusInput,
        });
        setToast(`Updated bank account ${bankNameInput.trim()} (${bankNumberInput.trim()}).`);
      } else {
        const newId = await createCompanyBankAccount(uid, {
          bankName: bankNameInput,
          accountTitle: bankTitleInput,
          accountNumber: bankNumberInput,
          iban: bankIbanInput,
          branchName: bankBranchInput,
          isDefault: bankDefaultInput,
          status: bankStatusInput,
        });
        // If created from inside the Service Invoice builder, auto-select it if < 2 selected
        if (createOpen && bankStatusInput === 'Active' && selectedBankIds.length < 2) {
          setShowBankAccountsOnInvoice(true);
          setSelectedBankIds((prev) => (prev.length < 2 && !prev.includes(newId) ? [...prev, newId] : prev));
        }
        setToast(`Added bank account ${bankNameInput.trim()} (${bankNumberInput.trim()}) to Bank List.`);
      }
      setBankModalOpen(false);
      setEditingBank(null);
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save bank account.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBankAccount = async (ba: CompanyBankAccount) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await deleteCompanyBankAccount(ba.id);
      setConfirmDeleteBank(null);
      setSelectedBankIds((prev) => prev.filter((id) => id !== ba.id));
      setToast(`Removed bank account ${ba.bankName} (${ba.accountNumber}).`);
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete bank account.');
    } finally {
      setBusy(false);
    }
  };

  const toggleInvoiceBankSelection = (bankId: string) => {
    setSelectedBankIds((prev) => {
      if (prev.includes(bankId)) {
        return prev.filter((id) => id !== bankId);
      }
      if (prev.length >= 2) {
        return prev;
      }
      return [...prev, bankId];
    });
  };

  // Merge active master bank accounts with any previously-selected snapshots on an invoice being edited
  const selectableBankOptions = useMemo(() => {
    const map = new Map<string, InvoiceBankAccountInfo & { isDefault?: boolean; status?: string }>();
    for (const ba of activeBankAccounts) {
      map.set(ba.id, {
        id: ba.id,
        bankName: ba.bankName,
        accountTitle: ba.accountTitle,
        accountNumber: ba.accountNumber,
        iban: ba.iban,
        branchName: ba.branchName,
        isDefault: ba.isDefault,
        status: ba.status,
      });
    }
    if (editingInvoice?.paymentBankAccounts) {
      for (const snap of editingInvoice.paymentBankAccounts) {
        if (!map.has(snap.id)) {
          map.set(snap.id, { ...snap, status: 'Saved Snapshot' });
        }
      }
    }
    return Array.from(map.values());
  }, [activeBankAccounts, editingInvoice]);

  const openInvoiceBuilder = () => {
    setEditingInvoice(null);
    setInvoiceNumber(getNextInvoiceNumber());
    setCustomerId(
      customers.find((c) => c.status !== 'Blacklisted')?.id || customers[0]?.id || ''
    );
    setProjectId('');
    setBillingMode('service');
    setHoursPeriodFrom(`${todayIso().slice(0, 7)}-01`);
    setHoursPeriodTo(todayIso());
    const defaultIssue = todayIso();
    setIssueDate(defaultIssue);
    setDueDate(getDefaultDueDateForIssue(defaultIssue));
    setIncludePreviousBalance(true);
    setDiscountType('Percentage');
    setDiscountValue('0');
    setTaxRate('0');
    setNotes('');
    setErrorMsg(null);
    const orderedActiveBanks = [
      ...activeBankAccounts.filter((b) => b.isDefault),
      ...activeBankAccounts.filter((b) => !b.isDefault),
    ];
    const initialBankSelection = orderedActiveBanks.slice(0, 2).map((b) => b.id);
    setShowBankAccountsOnInvoice(initialBankSelection.length > 0);
    setSelectedBankIds(initialBankSelection);

    const firstSvc = activeServiceItems[0];
    if (firstSvc) {
      setLines([
        {
          lineType: 'service',
          serviceItemId: firstSvc.id,
          serviceType: firstSvc.serviceType,
          description: firstSvc.description ? `${firstSvc.itemName} — ${firstSvc.description}` : firstSvc.itemName,
          qty: 1,
          unitPrice: firstSvc.rate,
          total: firstSvc.rate,
        },
      ]);
      setAgreementDescription(firstSvc.isApplicationLicense ? firstSvc.agreementDescription || '' : '');
      setTermsAndConditions(firstSvc.termsAndConditions || '');
    } else {
      setLines([{ lineType: 'service', description: 'Software Engineering & Backend Support', qty: 1, unitPrice: 75000, total: 75000 }]);
      setAgreementDescription('');
      setTermsAndConditions('');
    }
    setCreateOpen(true);
  };

  const openEditInvoiceModal = (inv: Invoice) => {
    if (isInvoicePosted(inv, journalEntries)) {
      setErrorMsg(
        `Invoice ${inv.invoiceNumber} is already posted to the ledger. Un-post it first to edit line items or amounts.`
      );
      return;
    }
    setErrorMsg(null);
    setEditingInvoice(inv);
    setInvoiceNumber(inv.invoiceNumber);
    setCustomerId(inv.customerId);
    setProjectId(inv.projectId || '');
    const hasEmp = inv.lineItems.some((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
    const onlyEmp =
      inv.lineItems.length > 0 &&
      inv.lineItems.every((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
    setBillingMode(inv.billingMode || (onlyEmp ? 'employee_hours' : hasEmp ? 'combined' : 'service'));
    const firstEmpLine = inv.lineItems.find((l) => l.periodFrom || l.periodTo);
    setHoursPeriodFrom(firstEmpLine?.periodFrom || `${todayIso().slice(0, 7)}-01`);
    setHoursPeriodTo(firstEmpLine?.periodTo || todayIso());
    setIssueDate(inv.issueDate);
    setDueDate(inv.dueDate);
    setIncludePreviousBalance(inv.includePreviousBalance);
    setDiscountType(inv.discountType);
    setDiscountValue(String(inv.discountValue));
    setTaxRate(String(inv.taxRate ?? 0));
    const existingBankIds = (inv.paymentBankAccounts || []).slice(0, 2).map((b) => b.id);
    setShowBankAccountsOnInvoice(inv.showBankAccounts ?? existingBankIds.length > 0);
    setSelectedBankIds(existingBankIds);
    setAgreementDescription(inv.agreementDescription || '');
    setTermsAndConditions(inv.termsAndConditions || '');
    setNotes(inv.notes || '');
    setLines(
      inv.lineItems.length > 0
        ? inv.lineItems.map((li) => ({
            ...li,
            lineType: li.lineType || (li.employeeId ? 'employee_hours' : 'service'),
          }))
        : [{ lineType: 'service', description: '', qty: 1, unitPrice: 0, total: 0 }]
    );
    setCreateOpen(true);
  };

  useEffect(() => {
    if (!initialEditInvoiceId) return;
    const target = invoices.find((i) => i.id === initialEditInvoiceId);
    if (!target) return;
    if (isInvoicePosted(target, journalEntries)) {
      return;
    }
    setActiveTab('invoices');
    openEditInvoiceModal(target);
    onClearInitialEditInvoice?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditInvoiceId, invoices, journalEntries]);

  const handleSubmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;

    if (selectedCustomer.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${selectedCustomer.companyName} is Blacklisted.${
          selectedCustomer.blacklistReason ? ` Reason: ${selectedCustomer.blacklistReason}` : ''
        } Restore customer service before creating or posting invoices.`
      );
      return;
    }

    const chosenBanks: InvoiceBankAccountInfo[] = selectedBankIds
      .slice(0, 2)
      .map((id) => selectableBankOptions.find((b) => b.id === id))
      .filter((b): b is InvoiceBankAccountInfo => Boolean(b))
      .map((b) => ({
        id: b.id,
        bankName: b.bankName,
        accountTitle: b.accountTitle,
        accountNumber: b.accountNumber,
        ...(b.iban ? { iban: b.iban } : {}),
        ...(b.branchName ? { branchName: b.branchName } : {}),
      }));

    if (showBankAccountsOnInvoice && chosenBanks.length === 0) {
      setErrorMsg('Please select 1 or 2 bank accounts for payment, or uncheck "Show Bank Account No. & Name for Payment".');
      return;
    }

    const shouldPost = postIntentRef.current;
    setErrorMsg(null);
    setBusy(true);
    try {
      if (editingInvoice) {
        const invNum = await updateServiceInvoice(
          uid,
          editingInvoice.id,
          editingInvoice,
          {
            invoiceNumber,
            customerId: selectedCustomer.id,
            customerName: selectedCustomer.companyName,
            projectId: projectId || undefined,
            billingMode,
            issueDate,
            dueDate,
            lineItems: lines,
            includePreviousBalance,
            previousBalanceAmount: customerPreviousBalance,
            discountType,
            discountValue: Number(discountValue) || 0,
            taxRate: Number(taxRate) || 0,
            showBankAccounts: showBankAccountsOnInvoice,
            paymentBankAccounts: showBankAccountsOnInvoice ? chosenBanks : [],
            agreementDescription,
            termsAndConditions,
            notes,
          },
          accounts,
          shouldPost
        );
        setCreateOpen(false);
        setEditingInvoice(null);
        setToast(
          shouldPost
            ? `Updated invoice ${invNum} and posted AR journal entry to General Ledger.`
            : `Updated draft invoice ${invNum} (still editable before posting).`
        );
      } else {
        const invNum = await createInvoice(
          uid,
          {
            invoiceNumber,
            customerId: selectedCustomer.id,
            customerName: selectedCustomer.companyName,
            projectId: projectId || undefined,
            billingMode,
            issueDate,
            dueDate,
            lineItems: lines,
            includePreviousBalance,
            previousBalanceAmount: customerPreviousBalance,
            discountType,
            discountValue: Number(discountValue) || 0,
            taxRate: Number(taxRate) || 0,
            showBankAccounts: showBankAccountsOnInvoice,
            paymentBankAccounts: showBankAccountsOnInvoice ? chosenBanks : [],
            agreementDescription,
            termsAndConditions,
            notes,
            status: shouldPost ? 'Sent' : 'Draft',
            postToLedger: shouldPost,
          },
          accounts
        );
        setCreateOpen(false);
        setToast(
          shouldPost
            ? `Created invoice ${invNum} in PKR and posted AR journal entry to ledger.`
            : `Saved draft invoice ${invNum} (editable — post to ledger when ready).`
        );
      }
      setTimeout(() => setToast(null), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save service invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handlePostSingleInvoice = async (inv: Invoice) => {
    const cust = customers.find((c) => c.id === inv.customerId);
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Cannot post invoice ${inv.invoiceNumber}: ${cust.companyName} is Blacklisted (Service Stopped).${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        }`
      );
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      const jeNum = await postServiceInvoiceToLedger(uid, inv, accounts, journalEntries);
      setToast(`Posted invoice ${inv.invoiceNumber} to General Ledger (${jeNum}).`);
      setTimeout(() => setToast(null), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post invoice to ledger.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnpostSingleInvoice = async (inv: Invoice) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await unpostServiceInvoice(inv, journalEntries, accounts, Boolean(isAdmin || permissions.delete));
      setToast(`Un-posted invoice ${inv.invoiceNumber}. It is now reverted to Draft and editable.`);
      setTimeout(() => setToast(null), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to un-post invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnpostAndEditInvoice = async (inv: Invoice) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await unpostServiceInvoice(inv, journalEntries, accounts, Boolean(isAdmin || permissions.delete));
      const draftCopy: Invoice = {
        ...inv,
        status: 'Draft',
        isPosted: false,
        postedJournalEntryId: undefined,
        postedAt: undefined,
      };
      setPreviewInvoice(null);
      setActiveTab('invoices');
      setErrorMsg(null);
      setEditingInvoice(draftCopy);
      setInvoiceNumber(draftCopy.invoiceNumber);
      setCustomerId(draftCopy.customerId);
      setProjectId(draftCopy.projectId || '');
      const hasEmp = draftCopy.lineItems.some((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
      const onlyEmp =
        draftCopy.lineItems.length > 0 &&
        draftCopy.lineItems.every((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId));
      setBillingMode(draftCopy.billingMode || (onlyEmp ? 'employee_hours' : hasEmp ? 'combined' : 'service'));
      const firstEmpLine = draftCopy.lineItems.find((l) => l.periodFrom || l.periodTo);
      setHoursPeriodFrom(firstEmpLine?.periodFrom || `${todayIso().slice(0, 7)}-01`);
      setHoursPeriodTo(firstEmpLine?.periodTo || todayIso());
      setIssueDate(draftCopy.issueDate);
      setDueDate(draftCopy.dueDate);
      setIncludePreviousBalance(draftCopy.includePreviousBalance);
      setDiscountType(draftCopy.discountType);
      setDiscountValue(String(draftCopy.discountValue));
      setTaxRate(String(draftCopy.taxRate ?? 0));
      const existingBankIds = (draftCopy.paymentBankAccounts || []).slice(0, 2).map((b) => b.id);
      setShowBankAccountsOnInvoice(draftCopy.showBankAccounts ?? existingBankIds.length > 0);
      setSelectedBankIds(existingBankIds);
      setAgreementDescription(draftCopy.agreementDescription || '');
      setTermsAndConditions(draftCopy.termsAndConditions || '');
      setNotes(draftCopy.notes || '');
      setLines(
        draftCopy.lineItems.length > 0
          ? draftCopy.lineItems.map((li) => ({
              ...li,
              lineType: li.lineType || (li.employeeId ? 'employee_hours' : 'service'),
            }))
          : [{ lineType: 'service', description: '', qty: 1, unitPrice: 0, total: 0 }]
      );
      setCreateOpen(true);
      setToast(`Un-posted invoice ${inv.invoiceNumber}. Complete Invoice Editor opened.`);
      setTimeout(() => setToast(null), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to un-post invoice for editing.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDraft = async (inv: Invoice) => {
    if (isInvoicePosted(inv, journalEntries)) {
      setErrorMsg(`Cannot delete posted invoice ${inv.invoiceNumber}. Un-post it first.`);
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await deleteRecord('invoices', inv.id);
      setConfirmDeleteInv(null);
      setSelectedPrintIds((prev) => prev.filter((id) => id !== inv.id));
      setToast(`Deleted draft invoice ${inv.invoiceNumber}.`);
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete draft invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncDecDueAndBanks = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await syncCurrentMonthInvoicesDueAndBanks(
        invoices,
        bankAccounts,
        '2026-12',
        '2026-12-10'
      );
      if (res.updatedCount > 0) {
        setToast(
          `Updated ${res.updatedCount} Dec 2026 invoice(s) to Due Date 10 Dec 2026 with Active Bank details.`
        );
      } else {
        setToast('All Dec 2026 invoices already have Due Date 10 Dec 2026 and Active Bank details.');
      }
      setTimeout(() => setToast(null), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update current month invoices.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportInvoices = async (rows: Record<string, string>[]): Promise<number> => {
    let created = 0;
    const defaultBanks = resolveActiveBankSnapshots(bankAccounts);
    for (const row of rows) {
      const custQuery = (row.customerCode || row.customerName || '').trim().toLowerCase();
      const cust = customers.find(
        (c) =>
          (c.code || '').toLowerCase() === custQuery ||
          c.companyName.toLowerCase() === custQuery ||
          c.companyName.toLowerCase().includes(custQuery)
      );
      if (!cust || cust.status === 'Blacklisted') continue;

      const svcCode = (row.serviceItemCode || '').trim().toLowerCase();
      const svc = svcCode ? serviceItems.find((s) => s.itemCode.toLowerCase() === svcCode) : undefined;
      const qty = Math.max(1, Number(row.qty) || 1);
      const unitPrice = Number(row.unitPrice) || svc?.rate || 0;
      const desc =
        row.description ||
        (svc ? `${svc.itemName}${svc.description ? ` — ${svc.description}` : ''}` : 'Imported Service Charge');
      const rowIssueDate = row.issueDate || todayIso();

      await createInvoice(
        uid,
        {
          invoiceNumber: row.invoiceNumber || undefined,
          customerId: cust.id,
          customerName: cust.companyName,
          issueDate: rowIssueDate,
          dueDate: row.dueDate || getDefaultDueDateForIssue(rowIssueDate),
          lineItems: [
            {
              ...(svc ? { serviceItemId: svc.id, serviceType: svc.serviceType } : {}),
              description: desc,
              qty,
              unitPrice,
              total: Number((qty * unitPrice).toFixed(2)),
            },
          ],
          includePreviousBalance: String(row.includePreviousBalance || '').toLowerCase() === 'true',
          previousBalanceAmount: Number(row.previousBalanceAmount) || cust.openingBalance || 0,
          discountType: row.discountType === 'Percentage' ? 'Percentage' : 'Fixed',
          discountValue: Number(row.discountValue) || 0,
          taxRate: Number(row.taxRate) || 0,
          showBankAccounts: defaultBanks.length > 0,
          paymentBankAccounts: defaultBanks,
          agreementDescription:
            row.agreementDescription || (svc?.isApplicationLicense ? svc.agreementDescription || '' : ''),
          termsAndConditions: row.termsAndConditions || svc?.termsAndConditions || '',
          notes: row.notes || 'Imported via CSV',
          status: row.status?.trim().toLowerCase() === 'draft' ? 'Draft' : 'Sent',
          postToLedger: row.status?.trim().toLowerCase() !== 'draft',
        },
        accounts
      );
      created++;
    }
    setToast(`Imported ${created} service invoice(s) in PKR.`);
    setTimeout(() => setToast(null), 4500);
    return created;
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentInvoice) return;
    const acct = cashBankAccounts.find((a) => a.id === payAccountId) || cashBankAccounts[0];
    if (!acct) return;
    setBusy(true);
    try {
      const cust = customers.find((c) => c.id === paymentInvoice.customerId);
      await recordInvoicePayment(
        uid,
        paymentInvoice,
        cust,
        acct,
        accounts,
        Number(payAmount),
        payDate,
        payMethod,
        payRef
      );
      setPaymentInvoice(null);
      setToast(`Payment recorded to ${acct.name} (PKR), customer loyalty tier evaluated, and GL updated.`);
      setTimeout(() => setToast(null), 4500);
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchReminder = async (inv: Invoice, triggerType: 'Automated Schedule' | 'Manual Dispatch') => {
    const cust = customers.find((c) => c.id === inv.customerId);
    await sendPaymentReminder(uid, inv, cust, triggerType);
    setToast(`Email reminder logged & queued for ${cust?.email || inv.customerName}.`);
    setTimeout(() => setToast(null), 4000);
  };

  const handleAutoDispatchOverdue = async () => {
    const overdueList = invoices.filter(
      (i) => i.balanceDue > 0 && (i.status === 'Overdue' || i.dueDate < todayIso())
    );
    if (overdueList.length === 0) {
      setToast('No overdue invoices require reminders right now.');
      setTimeout(() => setToast(null), 3500);
      return;
    }
    setBusy(true);
    try {
      for (const inv of overdueList) {
        const cust = customers.find((c) => c.id === inv.customerId);
        await sendPaymentReminder(uid, inv, cust, 'Automated Schedule');
      }
      setToast(`Automated email reminders dispatched for ${overdueList.length} overdue invoice(s).`);
      setTimeout(() => setToast(null), 4500);
    } finally {
      setBusy(false);
    }
  };

  const filtered = invoices.filter((inv) => statusFilter === 'ALL' || inv.status === statusFilter);
  const draftCount = invoices.filter((i) => !isInvoicePosted(i, journalEntries)).length;
  const selectedDraftInvoices = filtered.filter(
    (i) => selectedPrintIds.includes(i.id) && !isInvoicePosted(i, journalEntries)
  );
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((inv) => selectedPrintIds.includes(inv.id));

  const togglePrintSelection = (invoiceId: string) => {
    setSelectedPrintIds((prev) =>
      prev.includes(invoiceId) ? prev.filter((id) => id !== invoiceId) : [...prev, invoiceId]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredIds = new Set(filtered.map((i) => i.id));
      setSelectedPrintIds((prev) => prev.filter((id) => !filteredIds.has(id)));
    } else {
      const merged = new Set([...selectedPrintIds, ...filtered.map((i) => i.id)]);
      setSelectedPrintIds(Array.from(merged));
    }
  };

  const handleBulkPrintSelected = () => {
    const selected = filtered.filter((i) => selectedPrintIds.includes(i.id));
    if (selected.length > 0) {
      setPrintInvoices(selected);
    }
  };

  const handleBulkPostSelected = async () => {
    if (selectedDraftInvoices.length === 0) return;
    const blockedDraft = selectedDraftInvoices.find(
      (inv) => customers.find((c) => c.id === inv.customerId)?.status === 'Blacklisted'
    );
    if (blockedDraft) {
      setErrorMsg(
        `Cannot bulk-post: ${blockedDraft.customerName} (Invoice ${blockedDraft.invoiceNumber}) is Blacklisted (Service Stopped).`
      );
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      for (const inv of selectedDraftInvoices) {
        await postServiceInvoiceToLedger(uid, inv, accounts, journalEntries);
      }
      setToast(`Posted ${selectedDraftInvoices.length} draft service invoice(s) to General Ledger.`);
      setTimeout(() => setToast(null), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to bulk-post selected drafts.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className={printInvoices.length > 0 ? 'print:hidden space-y-6' : 'space-y-6'}>
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-xs underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {confirmDeleteInv && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300 rounded-lg">
          <span>
            Delete un-posted draft invoice <strong className="font-mono">{confirmDeleteInv.invoiceNumber}</strong> for{' '}
            <strong>{confirmDeleteInv.customerName}</strong>?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteInv(null)}
              className="px-3 py-1 text-xs font-medium rounded border border-red-300 dark:border-red-700 hover:bg-red-100/60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDeleteDraft(confirmDeleteInv)}
              className="px-3 py-1 text-xs font-semibold rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busy ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}

      {confirmDeleteBank && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-300 rounded-lg">
          <span>
            Delete bank account <strong>{confirmDeleteBank.bankName}</strong> (
            <span className="font-mono">{confirmDeleteBank.accountNumber}</span>)? Existing issued invoices keep their saved snapshot.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteBank(null)}
              className="px-3 py-1 text-xs font-medium rounded border border-red-300 dark:border-red-700 hover:bg-red-100/60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDeleteBankAccount(confirmDeleteBank)}
              className="px-3 py-1 text-xs font-semibold rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busy ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation & Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('invoices')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'invoices'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Service Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bank_accounts')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'bank_accounts'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Landmark className="w-3.5 h-3.5" />
            Payment Bank Accounts ({bankAccounts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reminders')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'reminders'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Email Reminder Logs ({reminderLogs.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'bank_accounts' && (permissions.create || permissions.edit || isAdmin) && (
            <button
              type="button"
              onClick={() => openBankModal()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Bank Account
            </button>
          )}
          {activeTab === 'invoices' && (permissions.approve || isAdmin) && selectedDraftInvoices.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleBulkPostSelected}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Post Selected Drafts ({selectedDraftInvoices.length})
            </button>
          )}
          {activeTab === 'invoices' && selectedPrintIds.length > 0 && (
            <button
              type="button"
              onClick={handleBulkPrintSelected}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Selected ({selectedPrintIds.length})
            </button>
          )}
          {activeTab === 'invoices' && filtered.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setPrintInitialLayout('corporate');
                  setPrintInvoices(filtered);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Bulk Print ({filtered.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  const targets =
                    selectedPrintIds.length > 0
                      ? filtered.filter((i) => selectedPrintIds.includes(i.id))
                      : filtered;
                  setPrintInitialLayout('letterpad');
                  setPrintInvoices(targets.length > 0 ? targets : filtered);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 whitespace-nowrap"
                title='Print on Pre-Printed Letterpad (2.5" Top Margin, 3" Bottom Margin, No Header, Bill No + Print Date)'
              >
                <Printer className="w-3.5 h-3.5" />
                Letterpad Print ({selectedPrintIds.length > 0 ? selectedPrintIds.length : filtered.length})
              </button>
            </>
          )}
          {activeTab === 'invoices' && onOpenUnpost && (isAdmin || permissions.approve) && (
            <button
              type="button"
              onClick={onOpenUnpost}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Un-Post Forms
            </button>
          )}
          {activeTab === 'invoices' && (permissions.edit || isAdmin) && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSyncDecDueAndBanks}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-800 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-950/50 whitespace-nowrap disabled:opacity-50"
              title="Update all Dec 2026 invoices to Due Date 10 Dec 2026 and sync Active Bank accounts"
            >
              <Clock className="w-3.5 h-3.5" />
              Set Dec Due: 10 Dec 2026
            </button>
          )}
          {activeTab === 'invoices' && permissions.edit && (
            <button
              type="button"
              disabled={busy}
              onClick={handleAutoDispatchOverdue}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Auto-Send Overdue Reminders
            </button>
          )}
          {activeTab === 'invoices' && permissions.create && (
            <>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={openInvoiceBuilder}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Create Service Invoice
              </button>
            </>
          )}
        </div>
      </div>

      {activeTab === 'invoices' ? (
        <>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
            {(['ALL', 'Draft', 'Sent', 'Partial', 'Overdue', 'Paid'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {st === 'ALL'
                  ? 'All Statuses'
                  : st === 'Draft'
                  ? `Draft (Un-Posted${draftCount > 0 ? `: ${draftCount}` : ''})`
                  : st}
              </button>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 pl-5 pr-2 w-10">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAllFiltered}
                        className="rounded border-slate-300 dark:border-slate-600"
                        aria-label="Select all invoices for bulk print or post"
                      />
                    </th>
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Dates</th>
                    <th className="py-3 px-4">Status &amp; Ledger</th>
                    <th className="py-3 px-4 text-right">Total (PKR)</th>
                    <th className="py-3 px-4 text-right">Balance Due (PKR)</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filtered.map((inv) => {
                    const posted = isInvoicePosted(inv, journalEntries);
                    const statusColor = !posted
                      ? 'text-slate-700 dark:text-slate-300 font-semibold'
                      : inv.status === 'Paid'
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : inv.status === 'Overdue'
                      ? 'text-red-600 dark:text-red-400 font-semibold'
                      : 'text-amber-700 dark:text-amber-400 font-medium';

                    return (
                      <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 pl-5 pr-2">
                          <input
                            type="checkbox"
                            checked={selectedPrintIds.includes(inv.id)}
                            onChange={() => togglePrintSelection(inv.id)}
                            className="rounded border-slate-300 dark:border-slate-600"
                            aria-label={`Select ${inv.invoiceNumber}`}
                          />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {inv.invoiceNumber}
                            </span>
                            {inv.subscriptionId && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                Subscription
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {inv.lineItems.length} item(s)
                            {(() => {
                              const empHrs = inv.lineItems
                                .filter((l) => l.lineType === 'employee_hours' || Boolean(l.employeeId))
                                .reduce((s, l) => s + (Number(l.workingHours ?? l.qty) || 0), 0);
                              return empHrs > 0 ? ` · ${empHrs.toFixed(2)} emp hrs` : '';
                            })()}
                            {inv.discountAmount > 0 ? ` · Disc ${formatCurrency(inv.discountAmount)}` : ''}
                            {inv.agreementDescription ? ' · License Agreement' : ''}
                          </div>
                          {inv.showBankAccounts !== false &&
                            inv.paymentBankAccounts &&
                            inv.paymentBankAccounts.length > 0 && (
                              <div className="text-[11px] text-sky-700 dark:text-sky-400 font-medium mt-0.5 truncate max-w-[230px]">
                                Bank: {inv.paymentBankAccounts.map((b) => b.bankName).join(' & ')}
                              </div>
                            )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{inv.customerName}</div>
                          {inv.includePreviousBalance && inv.previousBalanceAmount > 0 && (
                            <div className="text-xs text-slate-500 font-mono tabular-nums">
                              +{formatCurrency(inv.previousBalanceAmount)} prev. bal. shown
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <div>Issued: {inv.issueDate}</div>
                          <div>Due: {inv.dueDate}</div>
                        </td>
                        <td className={`py-3.5 px-4 text-xs ${statusColor}`}>
                          <div className="flex items-center gap-1.5">
                            <span>{posted ? inv.status : 'Draft'}</span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                posted
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                              }`}
                            >
                              {posted ? (
                                <>
                                  <Lock className="w-2.5 h-2.5" /> Posted GL
                                </>
                              ) : (
                                'Editable'
                              )}
                            </span>
                          </div>
                          {(inv.reminderCount || 0) > 0 && (
                            <div className="text-slate-400 font-normal mt-0.5">
                              {inv.reminderCount} reminder(s)
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatCurrency(inv.totalAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatCurrency(inv.balanceDue)}
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {!posted && permissions.edit && (
                              <button
                                type="button"
                                onClick={() => openEditInvoiceModal(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                title="Edit un-posted draft invoice"
                              >
                                <Pencil className="w-3.5 h-3.5" /> Edit
                              </button>
                            )}
                            {!posted && (permissions.edit || permissions.approve || isAdmin) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handlePostSingleInvoice(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap disabled:opacity-50"
                                title="Post Service Invoice to General Ledger"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Post
                              </button>
                            )}
                            {!posted && (permissions.delete || isAdmin) && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteInv(inv)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                                title="Delete draft invoice"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintInvoices([inv])}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              title="Print Service Invoice with Logo"
                            >
                              <Printer className="w-3.5 h-3.5" /> Print
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewInvoice(inv)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" /> Statement
                            </button>
                            {posted && permissions.edit && inv.balanceDue > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPaymentInvoice(inv);
                                    setPayAmount(String(inv.balanceDue));
                                    setPayAccountId(cashBankAccounts[0]?.id || '');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                                >
                                  <CreditCard className="w-3.5 h-3.5" /> Pay
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDispatchReminder(inv, 'Manual Dispatch')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                                >
                                  <Mail className="w-3.5 h-3.5" /> Remind
                                </button>
                              </>
                            )}
                            {posted && (inv.paidAmount || 0) <= 0.01 && (permissions.approve || permissions.edit || isAdmin) && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleUnpostSingleInvoice(inv)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 whitespace-nowrap disabled:opacity-50"
                                  title="Un-post from General Ledger so this invoice becomes editable"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" /> Un-Post
                                </button>
                                {permissions.edit && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleUnpostAndEditInvoice(inv)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap disabled:opacity-50"
                                    title="Un-post from GL and immediately open Complete Invoice Editor"
                                  >
                                    <FileEdit className="w-3.5 h-3.5" /> Un-Post &amp; Edit
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 px-6 text-center text-sm text-slate-500">
                        No service invoices match the selected filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : activeTab === 'bank_accounts' ? (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Company Bank Accounts for Service Invoice Payment
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Maintain your separate list of payment bank accounts here. Inside each Service Invoice, you can toggle showing bank details and choose 1 or 2 accounts to display for client remittance.
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-5">Bank Name</th>
                    <th className="py-3 px-4">Account Title / Name</th>
                    <th className="py-3 px-4">Bank Account No.</th>
                    <th className="py-3 px-4">IBAN &amp; Branch</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {bankAccounts.map((ba) => (
                    <tr key={ba.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span>{ba.bankName}</span>
                          {ba.isDefault && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              <Star className="w-2.5 h-2.5" /> Default
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-200 font-medium">
                        {ba.accountTitle}
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {ba.accountNumber}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400">
                        {ba.iban && <div className="font-mono text-slate-700 dark:text-slate-300">{ba.iban}</div>}
                        {ba.branchName && <div>{ba.branchName}</div>}
                        {!ba.iban && !ba.branchName && <span>—</span>}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-medium border ${
                            ba.status === 'Active'
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {ba.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {(permissions.edit || isAdmin) && (
                            <button
                              type="button"
                              onClick={() => openBankModal(ba)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" /> Edit
                            </button>
                          )}
                          {(permissions.delete || isAdmin) && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBank(ba)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                              title="Delete bank account"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {bankAccounts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 px-6 text-center text-sm text-slate-500">
                        No payment bank accounts defined yet. Click &ldquo;Add Bank Account&rdquo; above to define accounts for Service Invoices.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Timestamp</th>
                  <th className="py-3 px-4">Invoice &amp; Customer</th>
                  <th className="py-3 px-4">Recipient</th>
                  <th className="py-3 px-4">Trigger</th>
                  <th className="py-3 px-6">Email Subject &amp; Preview</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {reminderLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-6 font-mono text-xs text-slate-500">
                      {log.sentAt.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono font-medium text-slate-900 dark:text-slate-100">{log.invoiceNumber}</div>
                      <div className="text-xs text-slate-500">{log.customerName}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{log.recipientEmail}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{log.triggerType}</td>
                    <td className="py-3 px-6">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{log.subject}</div>
                      <div className="text-xs text-slate-500 truncate max-w-md">{log.bodyPreview}</div>
                    </td>
                  </tr>
                ))}
                {reminderLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 px-6 text-center text-sm text-slate-500">
                      No reminder emails dispatched yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Multi-Line Service Invoice Builder / Draft Editor Modal (PKR + Service Items + Agreement & Terms) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold">
                    {editingInvoice
                      ? `Edit Complete Invoice — ${editingInvoice.invoiceNumber}`
                      : 'Create Service Invoice (PKR)'}
                  </h3>
                  {editingInvoice?.subscriptionId && (
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                      Subscription Renewal Invoice
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Save as Draft to keep editing before posting, or Update &amp; Post directly to General Ledger &amp; Customer AR.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditingInvoice(null);
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitInvoice} className="space-y-5 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Invoice # *
                  </label>
                  <input
                    required
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="INV-2026-101"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Customer Account (COA) *
                  </label>
                  <CustomerCombobox
                    required
                    customers={customers}
                    value={customerId}
                    onChange={(nextId) => {
                      setCustomerId(nextId);
                      setProjectId('');
                    }}
                    placeholder="Select customer account..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Issue Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Due Date *
                    </label>
                    <button
                      type="button"
                      onClick={() => setDueDate(addDaysIso(issueDate, SUBSCRIPTION_DUE_DAYS))}
                      className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      title={`Set Due Date to ${SUBSCRIPTION_DUE_DAYS} days after Issue Date`}
                    >
                      +{SUBSCRIPTION_DUE_DAYS} Days
                    </button>
                  </div>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              {selectedCustomer?.status === 'Blacklisted' && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
                  <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Service Stopped — {selectedCustomer.companyName} is Blacklisted
                    </div>
                    <div className="mt-0.5">
                      Reason: {selectedCustomer.blacklistReason || 'Service suspended by administrator.'}
                    </div>
                    <div className="mt-0.5 text-red-700 dark:text-red-300">
                      New invoices cannot be created or posted while blacklisted. Collect payments on existing unpaid invoices from the list below.
                    </div>
                  </div>
                </div>
              )}

              {errorMsg && createOpen && (
                <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Linked Project (Optional)
                </label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  <option value="">General Services / Retainer / License</option>
                  {projects
                    .filter((p) => p.customerId === customerId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                </select>
              </div>

              {/* Billing Option Selector (Service Items / Employee Working Hours / Both) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Invoice Billing Method (Both Options Supported)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Bill using Standard Service Items, Employee-Wise Working Hours &amp; Hour Rate, or Both combined.
                    </div>
                  </div>
                  <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                    {[
                      { id: 'service', label: 'Service Items' },
                      { id: 'employee_hours', label: 'Employee Working Hours' },
                      { id: 'combined', label: 'Both (Service + Hours)' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSwitchBillingMode(opt.id as InvoiceBillingMode)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          billingMode === opt.id
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(billingMode === 'employee_hours' || billingMode === 'combined') && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-end gap-2.5 text-xs">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Hours Period From</label>
                        <input
                          type="date"
                          value={hoursPeriodFrom}
                          onChange={(e) => setHoursPeriodFrom(e.target.value)}
                          className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Hours Period To</label>
                        <input
                          type="date"
                          value={hoursPeriodTo}
                          onChange={(e) => setHoursPeriodTo(e.target.value)}
                          className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 font-mono"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleLoadEmployeesFromAttendance}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-950/70 whitespace-nowrap"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      Auto-Load Hours from Attendance &amp; Project Team
                    </button>
                  </div>
                )}
              </div>

              {/* Line Items (Service Items and/or Employee Working Hours) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {billingMode === 'employee_hours'
                      ? 'Employee-Wise Working Hours, Hour Rate & Detailed Breakdown'
                      : billingMode === 'combined'
                      ? 'Invoice Details — Service Line Items & Employee Working Hours'
                      : 'Service Line Items (Select from Service Item List to auto-fill rate, license agreement & T&C)'}
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {(billingMode === 'service' || billingMode === 'combined') && (
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) => [
                            ...prev,
                            { lineType: 'service', description: '', qty: 1, unitPrice: 25000, total: 25000 },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Service Item
                      </button>
                    )}
                    {(billingMode === 'employee_hours' || billingMode === 'combined') && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => [...prev, buildEmployeeLineItem()])}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                      >
                        <Users className="w-3.5 h-3.5" /> Add Employee Hours Row
                      </button>
                    )}
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                  {lines.map((line, idx) => {
                    const isEmpLine = line.lineType === 'employee_hours' || Boolean(line.employeeId);
                    return isEmpLine ? (
                      <div key={idx} className="p-3.5 space-y-2.5 bg-sky-50/30 dark:bg-sky-950/10">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                            <Clock className="w-3.5 h-3.5" />
                            Employee Working Hours #{idx + 1}
                            {(line.roleOnProject || line.employeeDesignation) && (
                              <span className="font-normal text-slate-500 dark:text-slate-400">
                                · {line.roleOnProject || line.employeeDesignation}
                              </span>
                            )}
                          </span>
                          {lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Remove
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] text-slate-500 mb-1">Employee *</label>
                            <select
                              value={line.employeeId || ''}
                              onChange={(e) => handleSelectEmployeeLine(idx, e.target.value)}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                            >
                              <option value="">Select employee...</option>
                              {employees.map((emp) => (
                                <option key={emp.id} value={emp.id}>
                                  {emp.empCode} · {emp.fullName} ({emp.designation} · {formatCurrency(emp.hourlyRate)}/hr)
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-4">
                            <label className="block text-[11px] text-slate-500 mb-1">Work / Billing Title *</label>
                            <input
                              required
                              placeholder="e.g. Senior Backend Development Hours"
                              value={line.description}
                              onChange={(e) => updateLine(idx, { description: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">Working Hours *</label>
                            <input
                              required
                              type="number"
                              min="0.01"
                              step="0.25"
                              value={line.workingHours ?? line.qty}
                              onChange={(e) =>
                                updateLine(idx, {
                                  workingHours: Number(e.target.value),
                                  qty: Number(e.target.value),
                                })
                              }
                              className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-500 mb-1">Hour Rate (PKR) *</label>
                            <input
                              required
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.hourlyRate ?? line.unitPrice}
                              onChange={(e) =>
                                updateLine(idx, {
                                  hourlyRate: Number(e.target.value),
                                  unitPrice: Number(e.target.value),
                                })
                              }
                              className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-6">
                            <input
                              placeholder="Detailed tasks / deliverables worked (printed under employee row)..."
                              value={line.taskDetails || ''}
                              onChange={(e) => updateLine(idx, { taskDetails: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <input
                              type="date"
                              value={line.periodFrom || ''}
                              onChange={(e) => updateLine(idx, { periodFrom: e.target.value })}
                              className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono"
                              title="Period From"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <input
                              type="date"
                              value={line.periodTo || ''}
                              onChange={(e) => updateLine(idx, { periodTo: e.target.value })}
                              className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono"
                              title="Period To"
                            />
                          </div>
                          <div className="sm:col-span-2 text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {formatCurrency(line.total)}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div key={idx} className="p-3 space-y-2">
                        <div className="grid grid-cols-12 gap-2 items-center">
                          <select
                            value={line.serviceItemId || ''}
                            onChange={(e) => handleSelectServiceItem(idx, e.target.value)}
                            className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                          >
                            <option value="">Custom Service Item...</option>
                            {activeServiceItems.map((svc) => (
                              <option key={svc.id} value={svc.id}>
                                {svc.itemCode} · {svc.itemName} ({svc.serviceType})
                              </option>
                            ))}
                          </select>
                          <input
                            required
                            placeholder="Service or milestone description"
                            value={line.description}
                            onChange={(e) => updateLine(idx, { description: e.target.value })}
                            className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                          />
                          <input
                            required
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={line.qty}
                            onChange={(e) => updateLine(idx, { qty: Number(e.target.value) })}
                            className="col-span-1 px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                          />
                          <input
                            required
                            type="number"
                            min="0"
                            step="0.01"
                            value={line.unitPrice}
                            onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) })}
                            className="col-span-2 px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono text-right"
                          />
                          <div className="col-span-1 flex items-center justify-end gap-1">
                            {lines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex justify-between text-[11px] text-slate-500">
                          <span>{line.serviceType ? `Service Type: ${line.serviceType}` : 'Custom service line item'}</span>
                          <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                            Line Total: {formatCurrency(line.total)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Previous Balance Option, Discount & Tax */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="space-y-3 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePreviousBalance}
                      onChange={(e) => setIncludePreviousBalance(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span className="text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                        Show &amp; Include Previous Account Balance
                      </span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        Prior Opening + Unpaid Invoices: {formatCurrency(customerPreviousBalance)}
                      </span>
                    </span>
                  </label>

                  <div className="grid grid-cols-3 gap-2 pt-2">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Discount Type</label>
                      <select
                        value={discountType}
                        onChange={(e) => setDiscountType(e.target.value as 'Percentage' | 'Fixed')}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                      >
                        <option value="Percentage">% Percent</option>
                        <option value="Fixed">PKR Fixed</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Discount</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={discountValue}
                        onChange={(e) => setDiscountValue(e.target.value)}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Tax %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        value={taxRate}
                        onChange={(e) => setTaxRate(e.target.value)}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Totals */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2 text-xs">
                  {employeeHoursSummary.hasEmpLines && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Total Employee Working Hours</span>
                        <span className="font-mono tabular-nums font-semibold text-sky-700 dark:text-sky-400">
                          {employeeHoursSummary.totalHours.toFixed(2)} hrs ({employeeHoursSummary.empCount} staff)
                        </span>
                      </div>
                      {employeeHoursSummary.hasSvcLines && (
                        <>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Service Items Subtotal</span>
                            <span className="font-mono tabular-nums">{formatCurrency(employeeHoursSummary.svcSubtotal)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Employee Working Hours Subtotal</span>
                            <span className="font-mono tabular-nums">{formatCurrency(employeeHoursSummary.empSubtotal)}</span>
                          </div>
                        </>
                      )}
                    </>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Current Line Subtotal</span>
                    <span className="font-mono tabular-nums">{formatCurrency(subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Discount Applied</span>
                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      -{formatCurrency(discAmt)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Tax</span>
                    <span className="font-mono tabular-nums">{formatCurrency(taxAmt)}</span>
                  </div>
                  {includePreviousBalance && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Previous Balance Carried Forward</span>
                      <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        +{formatCurrency(prevAmt)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-semibold">
                    <span>Total Payable (PKR)</span>
                    <span className="font-mono tabular-nums">{formatCurrency(grandTotal)}</span>
                  </div>
                </div>
              </div>

              {/* Populated Agreement Description & Terms and Conditions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Application License Agreement Description (Auto-Populated)
                  </label>
                  <textarea
                    rows={3}
                    value={agreementDescription}
                    onChange={(e) => setAgreementDescription(e.target.value)}
                    placeholder="Populates automatically when selecting an Application License service item..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Terms &amp; Conditions (Auto-Populated)
                  </label>
                  <textarea
                    rows={3}
                    value={termsAndConditions}
                    onChange={(e) => setTermsAndConditions(e.target.value)}
                    placeholder="Populates automatically from selected Service Item..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              {/* Payment Bank Accounts Selection (Show Bank Account No. & Name — Select 1 or 2) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 bg-slate-50/50 dark:bg-slate-950/40">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showBankAccountsOnInvoice}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setShowBankAccountsOnInvoice(checked);
                        if (checked && selectedBankIds.length === 0 && selectableBankOptions.length > 0) {
                          const defs = selectableBankOptions.filter((b) => b.isDefault).slice(0, 2);
                          setSelectedBankIds(
                            defs.length > 0 ? defs.map((b) => b.id) : [selectableBankOptions[0].id]
                          );
                        }
                      }}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span className="text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                        Show Bank Account No. &amp; Name for Payment on Service Invoice
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Select 1 or 2 bank accounts from your Bank Accounts list to print for client payment.
                      </span>
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    {showBankAccountsOnInvoice && (
                      <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300">
                        {selectedBankIds.length} / 2 Selected
                      </span>
                    )}
                    {(permissions.create || permissions.edit || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => openBankModal()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3" /> Add Bank Account
                      </button>
                    )}
                  </div>
                </div>

                {showBankAccountsOnInvoice && (
                  <>
                    {selectableBankOptions.length === 0 ? (
                      <div className="p-3 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-md">
                        No active bank accounts defined yet. Click &ldquo;Add Bank Account&rdquo; above (or open the Payment Bank Accounts tab) to define bank accounts.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {selectableBankOptions.map((ba) => {
                          const selectedIndex = selectedBankIds.indexOf(ba.id);
                          const isSelected = selectedIndex !== -1;
                          const isDisabled = !isSelected && selectedBankIds.length >= 2;
                          return (
                            <label
                              key={ba.id}
                              className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs transition-colors ${
                                isSelected
                                  ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30 dark:border-sky-700 cursor-pointer'
                                  : isDisabled
                                  ? 'border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/40 opacity-55 cursor-not-allowed'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={isDisabled}
                                onChange={() => toggleInvoiceBankSelection(ba.id)}
                                className="mt-0.5 rounded border-slate-300"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {ba.bankName}
                                  </span>
                                  {isSelected && (
                                    <span className="shrink-0 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-sky-600 text-white">
                                      Bank #{selectedIndex + 1}
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-600 dark:text-slate-300 truncate">
                                  {ba.accountTitle}
                                </div>
                                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                                  A/C: {ba.accountNumber}
                                </div>
                                {ba.iban && (
                                  <div className="font-mono text-[11px] text-slate-500 truncate">
                                    IBAN: {ba.iban}
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {selectedBankIds.length >= 2 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Maximum 2 bank accounts selected. Uncheck one account if you want to select a different bank.
                      </div>
                    )}
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Invoice Notes / Remittance Instructions
                </label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional payment instructions or loyalty discount note"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    setEditingInvoice(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || selectedCustomer?.status === 'Blacklisted'}
                  onClick={() => {
                    postIntentRef.current = false;
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {busy && !postIntentRef.current
                    ? 'Saving Draft...'
                    : editingInvoice
                    ? 'Update Draft (Editable)'
                    : 'Save as Draft (Editable)'}
                </button>
                <button
                  type="submit"
                  disabled={busy || selectedCustomer?.status === 'Blacklisted'}
                  onClick={() => {
                    postIntentRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 font-medium"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {busy && postIntentRef.current
                    ? 'Posting...'
                    : editingInvoice
                    ? 'Update & Post to Ledger'
                    : 'Save & Post to Ledger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Statement Preview Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-8 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="space-y-2">
                <PowersoftLogo branding={companyBranding} compact />
                <div className="text-xs font-semibold text-slate-500">
                  {(companyBranding.companyName || 'PowerSoft360-CRM').toUpperCase()} · SERVICE INVOICE (PKR)
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <h3 className="text-2xl font-bold font-mono">{previewInvoice.invoiceNumber}</h3>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded ${
                      isInvoicePosted(previewInvoice, journalEntries)
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    {isInvoicePosted(previewInvoice, journalEntries) ? 'Posted to GL' : 'Draft (Un-Posted)'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isInvoicePosted(previewInvoice, journalEntries) && permissions.edit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = previewInvoice;
                      setPreviewInvoice(null);
                      openEditInvoiceModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Draft
                  </button>
                )}
                {isInvoicePosted(previewInvoice, journalEntries) &&
                  (previewInvoice.paidAmount || 0) <= 0.01 &&
                  permissions.edit &&
                  (permissions.approve || permissions.edit || isAdmin) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUnpostAndEditInvoice(previewInvoice)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700"
                    >
                      <FileEdit className="w-3.5 h-3.5" />
                      Un-Post &amp; Edit Invoice
                    </button>
                  )}
                {!isInvoicePosted(previewInvoice, journalEntries) &&
                  (permissions.edit || permissions.approve || isAdmin) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const target = previewInvoice;
                        setPreviewInvoice(null);
                        await handlePostSingleInvoice(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Post to Ledger
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => {
                    const target = previewInvoice;
                    setPreviewInvoice(null);
                    setPrintInitialLayout('letterpad');
                    setPrintInvoices([target]);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Letterpad
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = previewInvoice;
                    setPreviewInvoice(null);
                    setPrintInitialLayout('corporate');
                    setPrintInvoices([target]);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Invoice
                </button>
                <button type="button" onClick={() => setPreviewInvoice(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <div className="text-slate-500">Billed To</div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {previewInvoice.customerName}
                </div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div>Issued: {previewInvoice.issueDate}</div>
                <div>Due Date: {previewInvoice.dueDate}</div>
                <div>Status: {previewInvoice.status}</div>
              </div>
            </div>

            {(() => {
              const hasEmp = previewInvoice.lineItems.some(
                (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
              );
              const totalEmpHrs = previewInvoice.lineItems
                .filter((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId))
                .reduce((s, li) => s + (Number(li.workingHours ?? li.qty) || 0), 0);
              return (
                <>
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-y border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                        <th className="py-2">{hasEmp ? 'Service / Employee Details' : 'Description'}</th>
                        <th className="py-2 text-right">{hasEmp ? 'Hours / Qty' : 'Qty'}</th>
                        <th className="py-2 text-right">{hasEmp ? 'Hour / Unit Rate' : 'Rate (PKR)'}</th>
                        <th className="py-2 text-right">Amount (PKR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {previewInvoice.lineItems.map((li, i) => {
                        const isEmp = li.lineType === 'employee_hours' || Boolean(li.employeeId);
                        const hrs = Number(li.workingHours ?? li.qty) || 0;
                        const rateVal = Number(li.hourlyRate ?? li.unitPrice) || 0;
                        return (
                          <tr key={i}>
                            <td className="py-2.5 pr-3">
                              {isEmp && li.employeeName && (
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {li.employeeName}
                                  {li.employeeCode ? ` (${li.employeeCode})` : ''}
                                  {(li.roleOnProject || li.employeeDesignation) && (
                                    <span className="text-xs font-normal text-sky-700 dark:text-sky-400 ml-1.5">
                                      · {li.roleOnProject || li.employeeDesignation}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className={isEmp && li.employeeName ? 'text-xs text-slate-600 dark:text-slate-300' : ''}>
                                {li.description}
                              </div>
                              {li.taskDetails && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Details: {li.taskDetails}
                                </div>
                              )}
                              {isEmp && (li.periodFrom || li.periodTo) && (
                                <div className="text-[11px] font-mono text-slate-400">
                                  Period: {li.periodFrom || '—'} to {li.periodTo || '—'}
                                </div>
                              )}
                              {!isEmp && li.serviceType && (
                                <div className="text-[11px] text-slate-400">Service Type: {li.serviceType}</div>
                              )}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums align-top">
                              {isEmp ? `${hrs.toFixed(2)} hrs` : li.qty}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums align-top">
                              {formatCurrency(rateVal)}
                              {isEmp ? '/hr' : ''}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums font-medium align-top">
                              {formatCurrency(li.total)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  <div className="ml-auto max-w-xs space-y-1.5 text-xs">
                    {hasEmp && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">Total Billed Hours</span>
                        <span className="font-mono tabular-nums font-semibold text-sky-700 dark:text-sky-400">
                          {totalEmpHrs.toFixed(2)} hrs
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-500">Subtotal</span>
                      <span className="font-mono tabular-nums">{formatCurrency(previewInvoice.subtotal)}</span>
                    </div>
              {previewInvoice.discountAmount > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Discount</span>
                  <span className="font-mono tabular-nums">-{formatCurrency(previewInvoice.discountAmount)}</span>
                </div>
              )}
              {previewInvoice.includePreviousBalance && previewInvoice.previousBalanceAmount > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Previous Balance Brought Forward</span>
                  <span className="font-mono tabular-nums">+{formatCurrency(previewInvoice.previousBalanceAmount)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-semibold">
                <span>Total Statement</span>
                <span className="font-mono tabular-nums">{formatCurrency(previewInvoice.totalAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Paid to Date</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  -{formatCurrency(previewInvoice.paidAmount)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold pt-1">
                <span>Balance Due (PKR)</span>
                <span className="font-mono tabular-nums">{formatCurrency(previewInvoice.balanceDue)}</span>
              </div>
            </div>
                </>
              );
            })()}

            {(() => {
              const previewBanks = resolvePrintableInvoiceBankAccounts(previewInvoice, bankAccounts);
              if (previewBanks.length === 0) return null;
              return (
                <div className="p-3.5 bg-sky-50/50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800/70 rounded-lg space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                    Bank Account Details for Payment ({previewBanks.length})
                  </div>
                  <div
                    className={`grid gap-3 ${
                      previewBanks.length >= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    {previewBanks.map((ba, idx) => (
                      <div
                        key={`${ba.id}_${idx}`}
                        className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-0.5"
                      >
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{ba.bankName}</div>
                        <div className="text-slate-600 dark:text-slate-300">Title: {ba.accountTitle}</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          Account No: {ba.accountNumber}
                        </div>
                        {ba.iban && (
                          <div className="font-mono text-[11px] text-slate-500">IBAN: {ba.iban}</div>
                        )}
                        {ba.branchName && (
                          <div className="text-[11px] text-slate-500">Branch: {ba.branchName}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {previewInvoice.agreementDescription && (
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Application License Agreement
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                  {previewInvoice.agreementDescription}
                </p>
              </div>
            )}

            {previewInvoice.termsAndConditions && (
              <div className="p-3.5 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Terms &amp; Conditions
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                  {previewInvoice.termsAndConditions}
                </p>
              </div>
            )}

            {previewInvoice.notes && (
              <div className="text-xs text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
                {previewInvoice.notes}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {paymentInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Record Payment — {paymentInvoice.invoiceNumber}</h3>
              <button type="button" onClick={() => setPaymentInvoice(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Deposit to Cash / Bank Account *
                </label>
                <select
                  required
                  value={payAccountId}
                  onChange={(e) => setPayAccountId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  {cashBankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({a.subType})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Amount (PKR) *</label>
                  <input
                    required
                    type="number"
                    min="0.01"
                    max={paymentInvoice.balanceDue}
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Date *</label>
                  <input
                    required
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Wire">Wire</option>
                    <option value="Cash">Cash</option>
                    <option value="Card">Card</option>
                    <option value="Check">Check</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Reference</label>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="IBFT / Cheque ref"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setPaymentInvoice(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  {busy ? 'Posting...' : 'Post Payment & GL'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal for Service Invoices */}
      <CsvImportModal
        open={importOpen}
        title="Import Service Invoices (PKR)"
        description="Import service invoices matched by customerCode (e.g. 01-002-0001) or customerName, and optional serviceItemCode (e.g. SVC-LIC-01) to auto-attach agreements."
        headers={[
          'invoiceNumber',
          'customerCode',
          'customerName',
          'serviceItemCode',
          'description',
          'qty',
          'unitPrice',
          'issueDate',
          'dueDate',
          'includePreviousBalance',
          'discountValue',
          'notes',
        ]}
        sampleFilename="powercrm-invoices-template.csv"
        sampleRows={[
          [
            'INV-2026-205',
            '01-002-0001',
            'Crescent Logistics (Pvt) Ltd',
            'SVC-LIC-01',
            'PowerERP Enterprise Application License Renewal',
            '1',
            '850000',
            todayIso(),
            new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
            'false',
            '0',
            'Annual renewal batch import',
          ],
          [
            'INV-2026-206',
            '01-002-0003',
            'Al-Shifa Diagnostics Network',
            'SVC-VST-01',
            'On-Site Engineering & Biometric Visit (2 Days)',
            '2',
            '25000',
            todayIso(),
            new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
            'false',
            '0',
            'Branch calibration visit',
          ],
        ]}
        onClose={() => setImportOpen(false)}
        onImport={handleImportInvoices}
      />
      </div>

      {/* Separate Payment Bank Account Create / Edit Modal */}
      {bankModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editingBank ? 'Edit Payment Bank Account' : 'Add Payment Bank Account'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  This account will appear in the separate Bank Accounts list for Service Invoice selection.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBankModalOpen(false);
                  setEditingBank(null);
                }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveBankAccount} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Bank Name *
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={bankNameInput}
                  onChange={(e) => setBankNameInput(e.target.value)}
                  placeholder="e.g. Meezan Bank Limited"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Account Title / Name *
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={bankTitleInput}
                  onChange={(e) => setBankTitleInput(e.target.value)}
                  placeholder="e.g. PowerSoft360-CRM (Pvt) Ltd"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Bank Account No. *
                  </label>
                  <input
                    required
                    minLength={3}
                    maxLength={64}
                    value={bankNumberInput}
                    onChange={(e) => setBankNumberInput(e.target.value)}
                    placeholder="e.g. 0214-0104829104"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    IBAN (Optional)
                  </label>
                  <input
                    maxLength={64}
                    value={bankIbanInput}
                    onChange={(e) => setBankIbanInput(e.target.value)}
                    placeholder="e.g. PK36MEZN0002140104829104"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Branch Name / Code (Optional)
                  </label>
                  <input
                    maxLength={120}
                    value={bankBranchInput}
                    onChange={(e) => setBankBranchInput(e.target.value)}
                    placeholder="e.g. Shahrah-e-Faisal Branch, Karachi"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Status
                  </label>
                  <select
                    value={bankStatusInput}
                    onChange={(e) => setBankStatusInput(e.target.value as 'Active' | 'Inactive')}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={bankDefaultInput}
                  onChange={(e) => setBankDefaultInput(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Auto-select as default bank account when creating new Service Invoices (up to 2 defaults)
              </label>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setBankModalOpen(false);
                    setEditingBank(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 font-medium disabled:opacity-50"
                >
                  {busy ? 'Saving...' : editingBank ? 'Update Bank Account' : 'Save Bank Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Formatted Single / Bulk Service Invoice Print Modal */}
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
