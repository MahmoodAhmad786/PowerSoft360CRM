import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  LayoutDashboard,
  MapPin,
  Navigation,
  Pencil,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings2,
  Smartphone,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  Account,
  AttendanceLog,
  CompanyProfile,
  Employee,
  EmployeeClaim,
  EmployeeLeave,
  EmployeeLoan,
  HrLetter,
  HrLetterConfig,
  HrMobileConfig,
  LeaveAssignment,
  LeaveType,
  ModulePermissions,
  PayrollRun,
  formatCompactCurrency,
  formatCurrency,
  suggestNextAccountCode,
  todayIso,
} from '../../types/cms';
import {
  DEFAULT_HR_MOBILE_CONFIG,
  approveAndDisburseRequestedLoan,
  approveAndPayPayroll,
  createEmployee,
  deleteEmployeeRecord,
  generateMonthlyPayroll,
  issueEmployeeLoan,
  recordBiometricAttendance,
  regenerateUnpostedPayroll,
  resolveLinkedEmployeeEmail,
  saveChartAccount,
  saveHrMobileConfig,
  syncEmployeeEmailAcrossRecords,
  updateEmployee,
  updateEmployeeClaimStatus,
  updateEmployeeLeaveStatus,
  upsertAppCredential,
} from '../../services/cmsActions';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  APP_AUTH_DOMAIN,
  db,
  formatDisplayUsername,
  mapAuthErrorMessage,
  normalizeAppUsername,
  provisionFirebaseAppAuthUser,
} from '../../firebase';
import { CsvImportModal } from '../CsvImportModal';
import { HrLettersPanel } from './HrLettersPanel';
import { HrLeavesPanel } from './HrLeavesPanel';

interface HrPayrollViewProps {
  uid: string;
  actorName: string;
  actorEmail: string;
  isAdmin: boolean;
  employees: Employee[];
  attendance: AttendanceLog[];
  loans: EmployeeLoan[];
  payrolls: PayrollRun[];
  accounts: Account[];
  permissions: ModulePermissions;
  hrLetters: HrLetter[];
  hrLetterConfig: HrLetterConfig | null;
  nextLetterSequence: number;
  leaveTypes: LeaveType[];
  leaveAssignments: LeaveAssignment[];
  employeeLeaves: EmployeeLeave[];
  claims: EmployeeClaim[];
  hrMobileConfig: HrMobileConfig | null;
  companyProfile?: CompanyProfile | null;
  onOpenMobilePreview?: (employeeId: string) => void;
}

type HrTab =
  | 'dashboard'
  | 'employees'
  | 'leaves'
  | 'claims'
  | 'leave_types'
  | 'mobile_config'
  | 'new_letter'
  | 'issued_letters'
  | 'letter_config'
  | 'biometric'
  | 'loans'
  | 'payroll';

export const HrPayrollView: React.FC<HrPayrollViewProps> = ({
  uid,
  actorName,
  actorEmail,
  isAdmin,
  employees,
  attendance,
  loans,
  payrolls,
  accounts,
  permissions,
  hrLetters,
  hrLetterConfig,
  nextLetterSequence,
  leaveTypes,
  leaveAssignments,
  employeeLeaves,
  claims,
  hrMobileConfig,
  companyProfile,
  onOpenMobilePreview,
}) => {
  const [tab, setTab] = useState<HrTab>('dashboard');
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [hrDrillMode, setHrDrillMode] = useState<'all' | 'mobile' | 'on_leave' | 'department'>('department');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [preselectedEmployeeId, setPreselectedEmployeeId] = useState<string | null>(null);
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [empModal, setEmpModal] = useState(false);
  const [editingEmployeeId, setEditingEmployeeId] = useState<string | null>(null);
  const [empModalError, setEmpModalError] = useState<string | null>(null);
  const [empSaving, setEmpSaving] = useState(false);
  const [showMobilePassword, setShowMobilePassword] = useState(false);
  const [deletingEmployee, setDeletingEmployee] = useState<Employee | null>(null);
  const [cleanupPendingChildDocs, setCleanupPendingChildDocs] = useState(true);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [punchModal, setPunchModal] = useState(false);
  const [loanModal, setLoanModal] = useState(false);
  const [approveLoanModal, setApproveLoanModal] = useState<EmployeeLoan | null>(null);
  const [viewingClaim, setViewingClaim] = useState<EmployeeClaim | null>(null);
  const [payModal, setPayModal] = useState<PayrollRun | null>(null);
  const [regeneratingPayroll, setRegeneratingPayroll] = useState(false);
  const [regeneratingRowId, setRegeneratingRowId] = useState<string | null>(null);
  const [payrollPeriodFilter, setPayrollPeriodFilter] = useState<'all' | 'selected'>('all');
  const [importMode, setImportMode] = useState<'employees' | 'biometric' | 'loans' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const cashBankAccounts = accounts.filter((a) => a.level === 3 && (a.subType === 'Bank' || a.subType === 'Cash'));
  const salaryExpenseAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 3 && a.accountType === 'Expense')
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );
  const loanLedgerAccounts = useMemo(
    () =>
      accounts
        .filter(
          (a) =>
            a.level === 3 &&
            a.accountType === 'Asset' &&
            a.subType !== 'Cash' &&
            a.subType !== 'Bank' &&
            a.subType !== 'Customer'
        )
        .sort((a, b) => {
          if (a.code === '01-001-0004') return -1;
          if (b.code === '01-001-0004') return 1;
          return a.code.localeCompare(b.code);
        }),
    [accounts]
  );
  const defaultSalaryAccountId = useMemo(
    () =>
      salaryExpenseAccounts.find((a) => a.code === '05-001-0001')?.id ||
      salaryExpenseAccounts[0]?.id ||
      '',
    [salaryExpenseAccounts]
  );
  const defaultLoanLedgerAccountId = useMemo(
    () =>
      loanLedgerAccounts.find((a) => a.code === '01-001-0004')?.id ||
      loanLedgerAccounts.find((a) => a.name.toLowerCase().includes('advance'))?.id ||
      loanLedgerAccounts[0]?.id ||
      '',
    [loanLedgerAccounts]
  );

  const [selectedPayAccountId, setSelectedPayAccountId] = useState(cashBankAccounts[0]?.id || '');
  const [selectedPaySalaryAccountId, setSelectedPaySalaryAccountId] = useState('');
  const [approveLoanAccountId, setApproveLoanAccountId] = useState('');
  const [creatingSalaryAcct, setCreatingSalaryAcct] = useState(false);
  const [creatingLoanAcct, setCreatingLoanAcct] = useState(false);

  const [mobileCfgForm, setMobileCfgForm] = useState({
    companyName: hrMobileConfig?.companyName || DEFAULT_HR_MOBILE_CONFIG.companyName,
    officeName: hrMobileConfig?.officeName || DEFAULT_HR_MOBILE_CONFIG.officeName,
    officeLat: String(hrMobileConfig?.officeLat ?? DEFAULT_HR_MOBILE_CONFIG.officeLat),
    officeLng: String(hrMobileConfig?.officeLng ?? DEFAULT_HR_MOBILE_CONFIG.officeLng),
    geofenceRadiusMeters: String(
      hrMobileConfig?.geofenceRadiusMeters ?? DEFAULT_HR_MOBILE_CONFIG.geofenceRadiusMeters
    ),
    defaultShiftStart: hrMobileConfig?.defaultShiftStart || DEFAULT_HR_MOBILE_CONFIG.defaultShiftStart,
    defaultShiftEnd: hrMobileConfig?.defaultShiftEnd || DEFAULT_HR_MOBILE_CONFIG.defaultShiftEnd,
    allowOfflinePunch: hrMobileConfig?.allowOfflinePunch ?? DEFAULT_HR_MOBILE_CONFIG.allowOfflinePunch,
  });
  const [coordsQuickInput, setCoordsQuickInput] = useState('');
  const [gpsAccuracyNote, setGpsAccuracyNote] = useState<string | null>(null);
  const [mobileCfgError, setMobileCfgError] = useState<string | null>(null);
  const [savingMobileCfg, setSavingMobileCfg] = useState(false);

  React.useEffect(() => {
    if (hrMobileConfig) {
      setMobileCfgForm({
        companyName: hrMobileConfig.companyName,
        officeName: hrMobileConfig.officeName,
        officeLat: String(hrMobileConfig.officeLat),
        officeLng: String(hrMobileConfig.officeLng),
        geofenceRadiusMeters: String(hrMobileConfig.geofenceRadiusMeters),
        defaultShiftStart: hrMobileConfig.defaultShiftStart,
        defaultShiftEnd: hrMobileConfig.defaultShiftEnd,
        allowOfflinePunch: hrMobileConfig.allowOfflinePunch,
      });
    }
  }, [hrMobileConfig]);

  const latestMobilePunchWithGps = useMemo(() => {
    return [...attendance]
      .filter((a) => typeof a.punchInLat === 'number' && typeof a.punchInLng === 'number')
      .sort((a, b) => {
        const ta = a.punchInTimeIso || a.date || '';
        const tb = b.punchInTimeIso || b.date || '';
        return tb.localeCompare(ta);
      })[0] || null;
  }, [attendance]);

  const parseCoordsOrMapsUrl = (raw: string): { lat: number; lng: number } | null => {
    const clean = (raw || '').trim();
    if (!clean) return null;
    const patterns = [
      /@(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
      /[?&](?:q|ll|center|destination)=(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
      /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
      /(-?\d{1,2}\.\d{3,})\s*[,\s]\s*(-?\d{1,3}\.\d{3,})/,
    ];
    for (const regex of patterns) {
      const match = clean.match(regex);
      if (match) {
        const lat = Number(match[1]);
        const lng = Number(match[2]);
        if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          return { lat, lng };
        }
      }
    }
    return null;
  };

  const [empForm, setEmpForm] = useState({
    empCode: `EMP-${Math.floor(106 + Math.random() * 890)}`,
    fullName: '',
    email: '',
    phone: '',
    department: 'Engineering',
    designation: 'Software Engineer',
    joinDate: todayIso(),
    baseSalary: '220000',
    hourlyRate: '1400',
    bankAccount: '',
    salaryAccountId: '',
    biometricDeviceId: `BIO-FP-0${Math.floor(106 + Math.random() * 800)}`,
    bloodGroup: '',
    shiftStart: '09:00',
    shiftEnd: '18:00',
    assignedLocationName: 'Head office',
    mobileLoginEnabled: true,
    mobileUsername: '',
    mobileLoginEmail: '',
    mobileAuthUid: '',
    mobilePassword: '',
    mobilePin: '',
    status: 'Active' as Employee['status'],
  });

  const [punchForm, setPunchForm] = useState({
    employeeId: employees[0]?.id || '',
    date: todayIso(),
    checkIn: '09:00',
    checkOut: '18:30',
    biometricTerminal: 'ZK-BioGate-HQ-01',
    verificationMethod: 'Fingerprint' as AttendanceLog['verificationMethod'],
    hoursWorked: '9.5',
    overtimeHours: '1.5',
    status: 'Present' as AttendanceLog['status'],
  });

  const [loanForm, setLoanForm] = useState({
    employeeId: employees[0]?.id || '',
    loanType: 'Salary Advance' as EmployeeLoan['loanType'],
    principalAmount: '100000',
    monthlyInstallment: '25000',
    disbursedAccountId: cashBankAccounts[0]?.id || '',
    loanAccountId: defaultLoanLedgerAccountId,
    issueDate: todayIso(),
    reason: '',
  });

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const openNewEmployeeModal = () => {
    setEditingEmployeeId(null);
    setEmpModalError(null);
    setShowMobilePassword(false);
    setEmpForm({
      empCode: `EMP-${Math.floor(106 + Math.random() * 890)}`,
      fullName: '',
      email: '',
      phone: '',
      department: 'Engineering',
      designation: 'Software Engineer',
      joinDate: todayIso(),
      baseSalary: '220000',
      hourlyRate: '1400',
      bankAccount: '',
      salaryAccountId: defaultSalaryAccountId,
      biometricDeviceId: `BIO-FP-0${Math.floor(106 + Math.random() * 800)}`,
      bloodGroup: '',
      shiftStart: hrMobileConfig?.defaultShiftStart || '09:00',
      shiftEnd: hrMobileConfig?.defaultShiftEnd || '18:00',
      assignedLocationName: hrMobileConfig?.officeName || 'Head office',
      mobileLoginEnabled: true,
      mobileUsername: '',
      mobileLoginEmail: '',
      mobileAuthUid: '',
      mobilePassword: '',
      mobilePin: '',
      status: 'Active',
    });
    setEmpModal(true);
  };

  const openEditEmployeeModal = (emp: Employee) => {
    setEditingEmployeeId(emp.id);
    setEmpModalError(null);
    setShowMobilePassword(false);
    setEmpForm({
      empCode: emp.empCode,
      fullName: emp.fullName,
      email: emp.email,
      phone: emp.phone || '',
      department: emp.department,
      designation: emp.designation,
      joinDate: emp.joinDate || todayIso(),
      baseSalary: String(emp.baseSalary ?? 0),
      hourlyRate: String(emp.hourlyRate ?? 0),
      bankAccount: emp.bankAccount || '',
      salaryAccountId: emp.salaryAccountId || defaultSalaryAccountId,
      biometricDeviceId: emp.biometricDeviceId,
      bloodGroup: emp.bloodGroup || '',
      shiftStart: emp.shiftStart || hrMobileConfig?.defaultShiftStart || '09:00',
      shiftEnd: emp.shiftEnd || hrMobileConfig?.defaultShiftEnd || '18:00',
      assignedLocationName: emp.assignedLocationName || hrMobileConfig?.officeName || 'Head office',
      mobileLoginEnabled: Boolean(emp.mobileLoginEnabled),
      mobileUsername:
        emp.mobileUsername ||
        formatDisplayUsername(emp.mobileLoginEmail || emp.email || ''),
      mobileLoginEmail: (() => {
        const resolved = resolveLinkedEmployeeEmail(emp);
        return resolved && !resolved.endsWith(`@${APP_AUTH_DOMAIN}`) ? resolved : '';
      })(),
      mobileAuthUid: emp.mobileAuthUid || '',
      mobilePassword: '',
      mobilePin: emp.mobilePin || '',
      status: emp.status || 'Active',
    });
    setEmpModal(true);
  };

  const handleAutoCreateEmployeeSalaryAccount = async () => {
    const cleanName = empForm.fullName.trim();
    if (!cleanName) return;
    const targetName = `Salary — ${cleanName}`;
    const existing = salaryExpenseAccounts.find(
      (a) => a.name.trim().toLowerCase() === targetName.toLowerCase()
    );
    if (existing) {
      setEmpForm((f) => ({ ...f, salaryAccountId: existing.id }));
      showNotice(`Selected existing salary account ${existing.code} — ${existing.name}.`);
      return;
    }
    const parent =
      accounts.find((a) => a.code === '05-001-0000') ||
      accounts.find((a) => a.level === 2 && a.accountType === 'Expense') ||
      accounts.find((a) => a.level === 1 && a.accountType === 'Expense');
    const code = parent ? suggestNextAccountCode(accounts, 3, parent.id) : `05-001-${String(salaryExpenseAccounts.length + 1).padStart(4, '0')}`;
    setCreatingSalaryAcct(true);
    try {
      const newId = await saveChartAccount(uid, {
        code,
        name: targetName,
        level: 3,
        accountType: 'Expense',
        subType: 'Standard',
        parentId: parent?.id,
        openingBalance: 0,
      });
      setEmpForm((f) => ({ ...f, salaryAccountId: newId }));
      showNotice(`Created individual Salary A/c ${code} — ${targetName}.`);
    } finally {
      setCreatingSalaryAcct(false);
    }
  };

  const handleAutoCreateLoanLedgerAccount = async (
    employeeId: string,
    target: 'issue' | 'approve'
  ) => {
    const emp = employees.find((x) => x.id === employeeId);
    const empName = emp?.fullName.trim();
    if (!empName) return;
    const targetName = `Loan Ledger — ${empName}`;
    const existing = loanLedgerAccounts.find(
      (a) => a.name.trim().toLowerCase() === targetName.toLowerCase()
    );
    if (existing) {
      if (target === 'issue') setLoanForm((f) => ({ ...f, loanAccountId: existing.id }));
      else setApproveLoanAccountId(existing.id);
      showNotice(`Selected existing Loan Ledger ${existing.code} — ${existing.name}.`);
      return;
    }
    const parent =
      accounts.find((a) => a.code === '01-001-0000') ||
      accounts.find((a) => a.level === 2 && a.accountType === 'Asset') ||
      accounts.find((a) => a.level === 1 && a.accountType === 'Asset');
    const code = parent ? suggestNextAccountCode(accounts, 3, parent.id) : `01-001-${String(loanLedgerAccounts.length + 10).padStart(4, '0')}`;
    setCreatingLoanAcct(true);
    try {
      const newId = await saveChartAccount(uid, {
        code,
        name: targetName,
        level: 3,
        accountType: 'Asset',
        subType: 'Standard',
        parentId: parent?.id,
        openingBalance: 0,
      });
      if (target === 'issue') setLoanForm((f) => ({ ...f, loanAccountId: newId }));
      else setApproveLoanAccountId(newId);
      showNotice(`Created employee Loan Ledger A/c ${code} — ${targetName}.`);
    } finally {
      setCreatingLoanAcct(false);
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpModalError(null);
    const cleanEmail = empForm.email.trim().toLowerCase();
    const cleanLinkedGmail = empForm.mobileLoginEmail.trim().toLowerCase();
    const loginIdentifier = (
      empForm.mobileUsername ||
      cleanLinkedGmail ||
      cleanEmail
    ).trim();
    const cleanMobileUsername = normalizeAppUsername(loginIdentifier);
    const resolvedMobileEmail = resolveLinkedEmployeeEmail({
      email: cleanEmail,
      mobileLoginEmail: cleanLinkedGmail,
      mobileUsername: cleanMobileUsername,
    });
    const rawPassword = empForm.mobilePassword.trim();

    if (rawPassword && rawPassword.length < 6) {
      setEmpModalError('Mobile login password must be at least 6 characters (or leave blank to set later).');
      return;
    }

    if (empForm.mobileLoginEnabled && rawPassword.length >= 6 && (!cleanMobileUsername || cleanMobileUsername.length < 2)) {
      setEmpModalError('Please enter a valid Mobile Login Username (at least 2 characters) before setting a password.');
      return;
    }

    setEmpSaving(true);
    try {
      let provisionedAuthUid = empForm.mobileAuthUid || '';
      const finalMobileEmail = resolvedMobileEmail;
      const finalMobileUsername = cleanMobileUsername;

      if (editingEmployeeId) {
        let directProvisionStatus: Awaited<ReturnType<typeof provisionFirebaseAppAuthUser>> | null = null;
        if (empForm.mobileLoginEnabled && rawPassword.length >= 6) {
          provisionedAuthUid = await upsertAppCredential(uid, {
            username: finalMobileUsername,
            userType: 'employee',
            targetId: editingEmployeeId,
            displayName: empForm.fullName,
            department: empForm.department,
            password: rawPassword,
            isActive: empForm.mobileLoginEnabled && empForm.status === 'Active',
            workspaceOwnerUid: uid,
          });
          directProvisionStatus = await provisionFirebaseAppAuthUser(finalMobileUsername, rawPassword);
        } else if (empForm.mobileAuthUid && finalMobileUsername) {
          const existingCred = await getDoc(doc(db, 'appCredentials', empForm.mobileAuthUid)).catch(() => null);
          if (existingCred && existingCred.exists()) {
            await upsertAppCredential(uid, {
              username: finalMobileUsername,
              userType: 'employee',
              targetId: editingEmployeeId,
              displayName: empForm.fullName,
              department: empForm.department,
              isActive: empForm.mobileLoginEnabled && empForm.status === 'Active',
              workspaceOwnerUid: uid,
            });
          }
        }

        await updateEmployee(editingEmployeeId, {
          empCode: empForm.empCode,
          fullName: empForm.fullName,
          email: empForm.email,
          phone: empForm.phone,
          department: empForm.department,
          designation: empForm.designation,
          joinDate: empForm.joinDate || todayIso(),
          baseSalary: Number(empForm.baseSalary) || 0,
          hourlyRate: Number(empForm.hourlyRate) || 0,
          bankAccount: empForm.bankAccount,
          salaryAccountId: empForm.salaryAccountId || undefined,
          biometricDeviceId: empForm.biometricDeviceId,
          bloodGroup: empForm.bloodGroup,
          shiftStart: empForm.shiftStart,
          shiftEnd: empForm.shiftEnd,
          assignedLocationName: empForm.assignedLocationName,
          mobileLoginEnabled: empForm.mobileLoginEnabled,
          mobileUsername: finalMobileUsername || undefined,
          mobileLoginEmail: finalMobileEmail,
          mobileAuthUid: provisionedAuthUid || undefined,
          mobilePin: empForm.mobilePin,
          status: empForm.status,
        });

        if (finalMobileEmail) {
          await syncEmployeeEmailAcrossRecords(finalMobileEmail, {
            attendanceIds: attendance.filter((a) => a.employeeId === editingEmployeeId).map((a) => a.id),
            loanIds: loans.filter((l) => l.employeeId === editingEmployeeId).map((l) => l.id),
            payrollIds: payrolls.filter((p) => p.employeeId === editingEmployeeId).map((p) => p.id),
            leaveAssignmentIds: leaveAssignments
              .filter((la) => la.employeeId === editingEmployeeId)
              .map((la) => la.id),
            employeeLeaveIds: employeeLeaves
              .filter((el) => el.employeeId === editingEmployeeId)
              .map((el) => el.id),
            claimIds: claims.filter((c) => c.employeeId === editingEmployeeId).map((c) => c.id),
          });
        }

        setEmpModal(false);
        setEditingEmployeeId(null);
        if (directProvisionStatus?.status === 'provider_disabled') {
          showNotice(
            `Updated @${finalMobileUsername}. Enable Email/Password in Firebase Auth Console for direct User ID login without Gmail.`
          );
        } else if (directProvisionStatus?.status === 'password_mismatch') {
          showNotice(
            `Updated Workspace credentials for @${finalMobileUsername}. Direct mobile sign-in keeps its existing Firebase password unless you assign a new Mobile User ID.`
          );
        } else {
          showNotice(
            rawPassword
              ? `Updated ${empForm.fullName} & activated direct mobile login (@${finalMobileUsername}).`
              : `Updated employee & mobile logon settings for ${empForm.fullName}.`
          );
        }
        return;
      }

      const newEmpId = await createEmployee(uid, {
        empCode: empForm.empCode,
        fullName: empForm.fullName,
        email: empForm.email,
        phone: empForm.phone,
        department: empForm.department,
        designation: empForm.designation,
        joinDate: empForm.joinDate || todayIso(),
        baseSalary: Number(empForm.baseSalary) || 0,
        hourlyRate: Number(empForm.hourlyRate) || 0,
        bankAccount: empForm.bankAccount,
        salaryAccountId: empForm.salaryAccountId || undefined,
        biometricDeviceId: empForm.biometricDeviceId,
        bloodGroup: empForm.bloodGroup,
        shiftStart: empForm.shiftStart,
        shiftEnd: empForm.shiftEnd,
        assignedLocationName: empForm.assignedLocationName,
        mobileLoginEnabled: empForm.mobileLoginEnabled,
        mobileUsername: finalMobileUsername || undefined,
        mobileLoginEmail: finalMobileEmail,
        mobilePin: empForm.mobilePin,
        status: empForm.status,
      });

      let newDirectProvision: Awaited<ReturnType<typeof provisionFirebaseAppAuthUser>> | null = null;
      if (empForm.mobileLoginEnabled && rawPassword.length >= 6) {
        const credId = await upsertAppCredential(uid, {
          username: finalMobileUsername,
          userType: 'employee',
          targetId: newEmpId,
          displayName: empForm.fullName,
          department: empForm.department,
          password: rawPassword,
          isActive: empForm.status === 'Active',
          workspaceOwnerUid: uid,
        });
        newDirectProvision = await provisionFirebaseAppAuthUser(finalMobileUsername, rawPassword);
        await updateDoc(doc(db, 'employees', newEmpId), {
          mobileAuthUid: credId,
          updatedAt: serverTimestamp(),
        });
      }

      setEmpModal(false);
      if (newDirectProvision?.status === 'provider_disabled') {
        showNotice(
          `Onboarded ${empForm.fullName} (@${finalMobileUsername}). Enable Email/Password in Firebase Auth Console for direct login without Gmail.`
        );
      } else {
        showNotice(
          rawPassword
            ? `Onboarded ${empForm.fullName} with direct mobile login @${finalMobileUsername}.`
            : `Onboarded ${empForm.fullName} with biometric ID ${empForm.biometricDeviceId}.`
        );
      }
    } catch (err) {
      setEmpModalError(mapAuthErrorMessage(err));
    } finally {
      setEmpSaving(false);
    }
  };

  const handleSaveMobileConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setMobileCfgError(null);
    const lat = Number(mobileCfgForm.officeLat);
    const lng = Number(mobileCfgForm.officeLng);
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setMobileCfgError('Please enter valid Latitude (-90 to 90) and Longitude (-180 to 180) coordinates.');
      return;
    }
    setSavingMobileCfg(true);
    try {
      await saveHrMobileConfig(
        uid,
        actorName,
        {
          companyName: mobileCfgForm.companyName,
          officeName: mobileCfgForm.officeName,
          officeLat: lat,
          officeLng: lng,
          geofenceRadiusMeters: Number(mobileCfgForm.geofenceRadiusMeters) || 150,
          defaultShiftStart: mobileCfgForm.defaultShiftStart,
          defaultShiftEnd: mobileCfgForm.defaultShiftEnd,
          allowOfflinePunch: mobileCfgForm.allowOfflinePunch,
        },
        hrMobileConfig
      );
      setGpsAccuracyNote(null);
      showNotice(`Saved Office Geofence (${lat.toFixed(6)}, ${lng.toFixed(6)}). Mobile devices sync automatically.`);
    } catch (err) {
      setMobileCfgError(mapAuthErrorMessage(err));
    } finally {
      setSavingMobileCfg(false);
    }
  };

  const mobilePortalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?mode=mobile` : '/?mode=mobile';

  const copyMobilePortalLink = async () => {
    try {
      await navigator.clipboard.writeText(mobilePortalUrl);
      showNotice(`Copied Employee Mobile App link: ${mobilePortalUrl}`);
    } catch {
      showNotice(`Mobile link: ${mobilePortalUrl}`);
    }
  };

  const handleRecordPunch = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === punchForm.employeeId);
    if (!emp) return;
    await recordBiometricAttendance(uid, {
      employeeId: emp.id,
      employeeName: emp.fullName,
      date: punchForm.date,
      checkIn: punchForm.checkIn,
      checkOut: punchForm.checkOut,
      biometricTerminal: punchForm.biometricTerminal,
      verificationMethod: punchForm.verificationMethod,
      hoursWorked: Number(punchForm.hoursWorked) || 0,
      overtimeHours: Number(punchForm.overtimeHours) || 0,
      status: punchForm.status,
    });
    setPunchModal(false);
    showNotice(`Recorded biometric ${punchForm.verificationMethod} log for ${emp.fullName}.`);
  };

  const handleIssueLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === loanForm.employeeId);
    const acct = cashBankAccounts.find((a) => a.id === loanForm.disbursedAccountId) || cashBankAccounts[0];
    const ledgerAcct =
      loanLedgerAccounts.find((a) => a.id === loanForm.loanAccountId) ||
      loanLedgerAccounts.find((a) => a.id === defaultLoanLedgerAccountId);
    if (!emp || !acct) return;
    await issueEmployeeLoan(
      uid,
      {
        employeeId: emp.id,
        employeeName: emp.fullName,
        employeeEmail: emp.mobileLoginEmail || emp.email,
        loanType: loanForm.loanType,
        principalAmount: Number(loanForm.principalAmount),
        monthlyInstallment: Number(loanForm.monthlyInstallment),
        disbursedAccount: acct,
        loanAccount: ledgerAcct,
        issueDate: loanForm.issueDate,
        reason: loanForm.reason,
      },
      accounts
    );
    setLoanModal(false);
    showNotice(
      `Disbursed ${loanForm.loanType} (PKR) to ${emp.fullName} & tracked in ${
        ledgerAcct ? `${ledgerAcct.code} — ${ledgerAcct.name}` : 'Employee Advances'
      }.`
    );
  };

  const handleImportEmployees = async (rows: Record<string, string>[]): Promise<number> => {
    let count = 0;
    for (const row of rows) {
      if (!row.fullName || !row.email) continue;
      await createEmployee(uid, {
        empCode: row.empCode || `EMP-${Math.floor(200 + Math.random() * 799)}`,
        fullName: row.fullName,
        email: row.email,
        phone: row.phone || '',
        department: row.department || 'Engineering',
        designation: row.designation || 'Software Engineer',
        joinDate: row.joinDate || todayIso(),
        baseSalary: Number(row.baseSalary) || 0,
        hourlyRate: Number(row.hourlyRate) || 0,
        bankAccount: row.bankAccount || '',
        biometricDeviceId: row.biometricDeviceId || `BIO-FP-${Math.floor(1000 + Math.random() * 8999)}`,
        status: 'Active',
      });
      count++;
    }
    showNotice(`Imported ${count} employee record(s) with PKR salaries.`);
    return count;
  };

  const handleImportBiometric = async (rows: Record<string, string>[]): Promise<number> => {
    let count = 0;
    for (const row of rows) {
      const empQ = (row.empCode || row.employeeName || '').trim().toLowerCase();
      const emp = employees.find(
        (e) =>
          e.empCode.toLowerCase() === empQ ||
          e.fullName.toLowerCase() === empQ ||
          e.fullName.toLowerCase().includes(empQ)
      );
      if (!emp) continue;
      const methodRaw = (row.verificationMethod || 'Fingerprint').trim();
      const method: AttendanceLog['verificationMethod'] =
        methodRaw === 'FaceID' || methodRaw === 'RFID' ? methodRaw : 'Fingerprint';
      const statusRaw = (row.status || 'Present').trim();
      const status: AttendanceLog['status'] =
        statusRaw === 'Late' || statusRaw === 'Half-Day' || statusRaw === 'Absent' || statusRaw === 'On Leave'
          ? statusRaw
          : 'Present';
      await recordBiometricAttendance(uid, {
        employeeId: emp.id,
        employeeName: emp.fullName,
        date: row.date || todayIso(),
        checkIn: row.checkIn || '09:00',
        checkOut: row.checkOut || '18:00',
        biometricTerminal: row.biometricTerminal || 'ZK-BioGate-HQ-01',
        verificationMethod: method,
        hoursWorked: Number(row.hoursWorked) || 8,
        overtimeHours: Number(row.overtimeHours) || 0,
        status,
      });
      count++;
    }
    showNotice(`Imported ${count} biometric attendance log(s).`);
    return count;
  };

  const handleImportLoans = async (rows: Record<string, string>[]): Promise<number> => {
    const defaultAcct = cashBankAccounts[0];
    if (!defaultAcct) return 0;
    let count = 0;
    for (const row of rows) {
      const empQ = (row.empCode || row.employeeName || '').trim().toLowerCase();
      const emp = employees.find(
        (e) =>
          e.empCode.toLowerCase() === empQ ||
          e.fullName.toLowerCase() === empQ ||
          e.fullName.toLowerCase().includes(empQ)
      );
      const principal = Number(row.principalAmount) || 0;
      if (!emp || principal <= 0) continue;
      const acct =
        (row.accountCode && cashBankAccounts.find((a) => a.code === row.accountCode.trim())) || defaultAcct;
      const loanType: EmployeeLoan['loanType'] =
        row.loanType === 'Personal Loan' || row.loanType === 'Equipment Loan'
          ? row.loanType
          : 'Salary Advance';
      await issueEmployeeLoan(
        uid,
        {
          employeeId: emp.id,
          employeeName: emp.fullName,
          loanType,
          principalAmount: principal,
          monthlyInstallment: Number(row.monthlyInstallment) || Math.round(principal / 4),
          disbursedAccount: acct,
          issueDate: row.issueDate || todayIso(),
          reason: row.reason || 'Imported employee facility',
        },
        accounts
      );
      count++;
    }
    showNotice(`Imported & disbursed ${count} employee advance/loan record(s) in PKR.`);
    return count;
  };

  const handleGeneratePayroll = async () => {
    const count = await generateMonthlyPayroll(uid, period, employees, attendance, loans, payrolls);
    if (count === 0) {
      showNotice(`Payroll for ${period} is already generated. Click "Re-Generate Un-Posted" to refresh attendance & salary changes.`);
    } else {
      showNotice(`Generated ${count} PKR payroll slip(s) for ${period} using biometric attendance & loan schedules.`);
    }
  };

  const handleRegenerateUnpostedPayroll = async () => {
    setRegeneratingPayroll(true);
    try {
      const res = await regenerateUnpostedPayroll(uid, isAdmin, period);
      if (res.updated === 0 && res.created === 0) {
        if (res.skippedPaid > 0) {
          showNotice(
            `Refreshed ${res.refreshedAttendanceCount} attendance log(s) for ${period}: ${res.skippedPaid} slip(s) are already Paid. Un-post them in Accounting › Un-Post first to recalculate.`
          );
        } else {
          showNotice(`No un-posted Draft slips or active employees found for ${period}.`);
        }
      } else {
        const parts: string[] = [];
        if (res.updated > 0) parts.push(`re-generated ${res.updated} un-posted Draft slip(s)`);
        if (res.created > 0) parts.push(`created ${res.created} new slip(s)`);
        if (res.skippedPaid > 0) parts.push(`preserved ${res.skippedPaid} Paid slip(s)`);
        showNotice(
          `Attendance refreshed (${res.refreshedAttendanceCount} logs in ${period}): ${parts.join(', ')}.`
        );
      }
    } finally {
      setRegeneratingPayroll(false);
    }
  };

  const handleRegenerateSingleRow = async (p: PayrollRun) => {
    setRegeneratingRowId(p.id);
    try {
      const res = await regenerateUnpostedPayroll(uid, isAdmin, p.period, p.id);
      if (res.updated > 0) {
        showNotice(
          `Refreshed attendance (${res.refreshedAttendanceCount} logs in ${p.period}) & updated Draft salary for ${p.employeeName}.`
        );
      } else {
        showNotice(`Could not re-generate slip for ${p.employeeName} (already Paid or employee removed).`);
      }
    } finally {
      setRegeneratingRowId(null);
    }
  };

  const handlePaySlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    const acct = cashBankAccounts.find((a) => a.id === selectedPayAccountId) || cashBankAccounts[0];
    if (!acct) return;
    const salaryAcct =
      salaryExpenseAccounts.find((a) => a.id === selectedPaySalaryAccountId) ||
      salaryExpenseAccounts.find((a) => a.id === defaultSalaryAccountId);
    await approveAndPayPayroll(uid, payModal, acct, accounts, loans, employees, salaryAcct);
    setPayModal(null);
    showNotice(
      `Paid ${payModal.employeeName} (PKR), posted Salary Voucher to ${
        salaryAcct ? `${salaryAcct.code} — ${salaryAcct.name}` : 'Salaries Expense'
      }, and updated loan ledger.`
    );
  };

  const initials = (name: string) =>
    name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

  const openDeleteEmployeeModal = (emp: Employee) => {
    setDeletingEmployee(emp);
    setCleanupPendingChildDocs(true);
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!deletingEmployee) return;
    setDeletingBusy(true);
    try {
      const empId = deletingEmployee.id;
      const empName = deletingEmployee.fullName;
      await deleteEmployeeRecord(
        empId,
        cleanupPendingChildDocs
          ? {
              leaveAssignmentIds: leaveAssignments.filter((la) => la.employeeId === empId).map((la) => la.id),
              pendingLeaveIds: employeeLeaves
                .filter((el) => el.employeeId === empId && el.status === 'Pending')
                .map((el) => el.id),
              draftPayrollIds: payrolls
                .filter((p) => p.employeeId === empId && p.status === 'Draft')
                .map((p) => p.id),
              requestedLoanIds: loans
                .filter((l) => l.employeeId === empId && (l.status === 'Requested' || l.status === 'Rejected'))
                .map((l) => l.id),
              waitingClaimIds: claims
                .filter((c) => c.employeeId === empId && (c.status === 'Waiting' || c.status === 'Withdrawn'))
                .map((c) => c.id),
            }
          : undefined
      );
      setDeletingEmployee(null);
      showNotice(`Deleted employee record for ${empName}. Historical GL & issued letters remain preserved.`);
    } finally {
      setDeletingBusy(false);
    }
  };

  // HR Dashboard Analytics
  const todayStr = todayIso();
  const activeEmps = useMemo(() => employees.filter((e) => e.status === 'Active'), [employees]);
  const onLeaveEmps = useMemo(() => employees.filter((e) => e.status === 'On Leave'), [employees]);
  const terminatedEmps = useMemo(() => employees.filter((e) => e.status === 'Terminated'), [employees]);
  const mobileEnabledEmps = useMemo(() => employees.filter((e) => e.mobileLoginEnabled), [employees]);
  const totalBasePayroll = useMemo(
    () => activeEmps.reduce((s, e) => s + (e.baseSalary || 0), 0),
    [activeEmps]
  );

  const todayLogs = useMemo(() => attendance.filter((a) => a.date === todayStr), [attendance, todayStr]);
  const presentTodayEmpIds = useMemo(
    () =>
      new Set(
        todayLogs
          .filter((a) => a.status === 'Present' || a.status === 'Late' || Boolean(a.checkIn))
          .map((a) => a.employeeId)
      ),
    [todayLogs]
  );
  const lateTodayCount = useMemo(
    () => todayLogs.filter((a) => a.status === 'Late').length,
    [todayLogs]
  );

  const pendingLeaveReqs = useMemo(
    () => employeeLeaves.filter((l) => l.status === 'Pending'),
    [employeeLeaves]
  );
  const waitingClaimReqs = useMemo(() => claims.filter((c) => c.status === 'Waiting'), [claims]);
  const requestedLoanReqs = useMemo(() => loans.filter((l) => l.status === 'Requested'), [loans]);
  const activeLoanExposure = useMemo(
    () => loans.filter((l) => l.status === 'Active').reduce((s, l) => s + (l.remainingBalance || 0), 0),
    [loans]
  );

  const departmentBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { department: string; total: number; active: number; mobileCount: number; salaryTotal: number }
    >();
    for (const emp of employees) {
      const dept = emp.department?.trim() || 'Unassigned';
      const entry = map.get(dept) || {
        department: dept,
        total: 0,
        active: 0,
        mobileCount: 0,
        salaryTotal: 0,
      };
      entry.total += 1;
      if (emp.status === 'Active') {
        entry.active += 1;
        entry.salaryTotal += emp.baseSalary || 0;
      }
      if (emp.mobileLoginEnabled) entry.mobileCount += 1;
      map.set(dept, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || b.salaryTotal - a.salaryTotal);
  }, [employees]);

  const hrDrilldownEmployees = useMemo(() => {
    if (hrDrillMode === 'mobile') return mobileEnabledEmps;
    if (hrDrillMode === 'on_leave') return onLeaveEmps;
    if (selectedDepartment) {
      return employees.filter((e) => (e.department?.trim() || 'Unassigned') === selectedDepartment);
    }
    return employees;
  }, [hrDrillMode, mobileEnabledEmps, onLeaveEmps, selectedDepartment, employees]);

  const periodAttendanceLogs = useMemo(
    () => attendance.filter((a) => a.date?.startsWith(period)),
    [attendance, period]
  );
  const periodOvertimeHours = useMemo(
    () => Number(periodAttendanceLogs.reduce((s, a) => s + (Number(a.overtimeHours) || 0), 0).toFixed(1)),
    [periodAttendanceLogs]
  );
  const periodAbsentCount = useMemo(
    () => periodAttendanceLogs.filter((a) => a.status === 'Absent' || a.status === 'Half-Day').length,
    [periodAttendanceLogs]
  );
  const periodPayrolls = useMemo(() => payrolls.filter((p) => p.period === period), [payrolls, period]);
  const periodDraftPayrolls = useMemo(
    () => periodPayrolls.filter((p) => p.status !== 'Paid'),
    [periodPayrolls]
  );
  const periodPaidPayrolls = useMemo(
    () => periodPayrolls.filter((p) => p.status === 'Paid'),
    [periodPayrolls]
  );
  const periodDraftTotal = useMemo(
    () => periodDraftPayrolls.reduce((s, p) => s + (p.netPay || 0), 0),
    [periodDraftPayrolls]
  );
  const periodPaidTotal = useMemo(
    () => periodPaidPayrolls.reduce((s, p) => s + (p.netPay || 0), 0),
    [periodPaidPayrolls]
  );
  const displayedPayrolls = useMemo(
    () => (payrollPeriodFilter === 'selected' ? periodPayrolls : payrolls),
    [payrollPeriodFilter, periodPayrolls, payrolls]
  );

  const filteredEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        e.empCode.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.designation.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        (e.phone || '').toLowerCase().includes(q)
    );
  }, [employees, employeeSearch]);

  return (
    <div className="space-y-6">
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 whitespace-nowrap">
              Operations
            </span>
            {[
              { id: 'dashboard', label: 'HR Dashboard' },
              { id: 'employees', label: `Employees (${employees.length})` },
              { id: 'leaves', label: `Leaves (${employeeLeaves.length})` },
              { id: 'claims', label: `Claims (${claims.length})` },
              { id: 'new_letter', label: 'New letter' },
              { id: 'issued_letters', label: `Issued letters (${hrLetters.length})` },
              { id: 'biometric', label: `Biometric (${attendance.length})` },
              { id: 'loans', label: `Loans (${loans.length})` },
              { id: 'payroll', label: `Payroll (${payrolls.length})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as HrTab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 whitespace-nowrap">
              Configuration
            </span>
            <button
              type="button"
              onClick={() => setTab('leave_types')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'leave_types'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" /> Leave types ({leaveTypes.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('letter_config')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'letter_config'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" /> Letter wording and signer
            </button>
            <button
              type="button"
              onClick={() => setTab('mobile_config')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === 'mobile_config'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" /> Office &amp; Mobile Settings
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.create && (tab === 'employees' || tab === 'dashboard') && (
            <>
              <button
                type="button"
                onClick={() => setImportMode('employees')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={openNewEmployeeModal}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" /> Onboard Employee
              </button>
            </>
          )}
          {permissions.create && tab === 'biometric' && (
            <>
              <button
                type="button"
                onClick={() => setImportMode('biometric')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import Terminal CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setPunchForm((f) => ({ ...f, employeeId: employees[0]?.id || '' }));
                  setPunchModal(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Fingerprint className="w-4 h-4" /> Log Biometric Punch
              </button>
            </>
          )}
          {permissions.create && tab === 'loans' && (
            <>
              <button
                type="button"
                onClick={() => setImportMode('loans')}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  const defaultEmp = employees[0];
                  const matchedLoanAcct = defaultEmp
                    ? loanLedgerAccounts.find((a) =>
                        a.name.toLowerCase().includes(defaultEmp.fullName.toLowerCase())
                      )
                    : undefined;
                  setLoanForm((f) => ({
                    ...f,
                    employeeId: defaultEmp?.id || '',
                    disbursedAccountId: cashBankAccounts[0]?.id || '',
                    loanAccountId: matchedLoanAcct?.id || defaultLoanLedgerAccountId,
                  }));
                  setLoanModal(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Banknote className="w-4 h-4" /> Issue Advance / Loan
              </button>
            </>
          )}
          {(permissions.create || permissions.edit) && tab === 'payroll' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
              />
              {permissions.create && (
                <button
                  type="button"
                  onClick={handleGeneratePayroll}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" /> Generate {period} Payroll
                </button>
              )}
              <button
                type="button"
                disabled={regeneratingPayroll}
                onClick={handleRegenerateUnpostedPayroll}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
                title="Refresh attendance punches, updated salary structure, and active loans for all un-posted Draft salary slips in this period"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${regeneratingPayroll ? 'animate-spin' : ''}`} />
                {regeneratingPayroll ? 'Refreshing...' : `Re-Generate Un-Posted (${periodDraftPayrolls.length})`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TAB 0: HR DASHBOARD WITH INTERACTIVE DRILLDOWNS & EMPLOYEE MANAGEMENT */}
      {tab === 'dashboard' && (
        <div className="space-y-6">
          {/* Colorful Workforce Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => {
                setHrDrillMode('all');
                setSelectedDepartment(null);
              }}
              className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-indigo-50/90 via-white to-blue-50/40 dark:from-indigo-950/35 dark:via-slate-900 dark:to-blue-950/20 ${
                hrDrillMode === 'all' && !selectedDepartment
                  ? 'border-indigo-500 ring-2 ring-indigo-500/30 dark:border-indigo-400'
                  : 'border-indigo-200/80 dark:border-indigo-800/60 hover:border-indigo-400 dark:hover:border-indigo-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </span>
                  <span className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 truncate">
                    Total Workforce
                  </span>
                </div>
              </div>
              <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {employees.length}
              </div>
              <div className="mt-1.5 text-xs text-indigo-700 dark:text-indigo-400 font-medium">
                {activeEmps.length} Active · {onLeaveEmps.length} On Leave · {terminatedEmps.length} Terminated
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTab('biometric')}
              className="text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/40 dark:from-emerald-950/35 dark:via-slate-900 dark:to-teal-950/20 border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-400 dark:hover:border-emerald-700"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </span>
                  <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                    Attendance Today ({todayStr})
                  </span>
                </div>
              </div>
              <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {presentTodayEmpIds.size} / {activeEmps.length}
              </div>
              <div className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                {lateTodayCount} late · {mobileEnabledEmps.length} mobile GPS enabled
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTab('payroll')}
              className="text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-sky-50/90 via-white to-cyan-50/40 dark:from-sky-950/35 dark:via-slate-900 dark:to-cyan-950/20 border-sky-200/80 dark:border-sky-800/60 hover:border-sky-400 dark:hover:border-sky-700"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                    <Banknote className="w-4 h-4" />
                  </span>
                  <span className="text-xs font-semibold text-sky-900 dark:text-sky-200 truncate">
                    Monthly Base Payroll
                  </span>
                </div>
              </div>
              <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCompactCurrency(totalBasePayroll)}
              </div>
              <div className="mt-1.5 text-xs text-sky-700 dark:text-sky-400 font-mono tabular-nums font-medium">
                Active loans {formatCompactCurrency(activeLoanExposure)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setHrDrillMode('mobile');
                setSelectedDepartment(null);
              }}
              className={`text-left rounded-xl p-5 border transition-all bg-gradient-to-br from-amber-50/90 via-white to-orange-50/40 dark:from-amber-950/35 dark:via-slate-900 dark:to-orange-950/20 ${
                hrDrillMode === 'mobile'
                  ? 'border-amber-500 ring-2 ring-amber-500/30 dark:border-amber-400'
                  : 'border-amber-200/80 dark:border-amber-800/60 hover:border-amber-400 dark:hover:border-amber-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <ClipboardCheck className="w-4 h-4" />
                  </span>
                  <span className="text-xs font-semibold text-amber-900 dark:text-amber-200 truncate">
                    Pending HR Actions
                  </span>
                </div>
              </div>
              <div className="mt-3 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {pendingLeaveReqs.length + waitingClaimReqs.length + requestedLoanReqs.length}
              </div>
              <div className="mt-1.5 text-xs text-amber-700 dark:text-amber-400 font-medium">
                {pendingLeaveReqs.length} leaves · {waitingClaimReqs.length} claims · {requestedLoanReqs.length} loans
              </div>
            </button>
          </div>

          {/* Department Breakdown + Interactive Workforce Drilldown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-6 py-4 border-b border-cyan-100 dark:border-cyan-900/50 bg-gradient-to-r from-cyan-50/90 via-sky-50/50 to-white dark:from-cyan-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-cyan-600 text-white flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-cyan-950 dark:text-cyan-200 truncate">
                      Department Headcount &amp; Payroll Cost
                    </h3>
                    <p className="text-xs text-cyan-800/75 dark:text-slate-400 truncate">
                      Click a department to filter and manage its employees
                    </p>
                  </div>
                </div>
                {selectedDepartment && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDepartment(null);
                      setHrDrillMode('all');
                    }}
                    className="text-xs font-medium text-cyan-800 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    Show All
                  </button>
                )}
              </div>

              <div className="p-6 space-y-2.5">
                {departmentBreakdown.map((dept) => {
                  const pct = employees.length > 0 ? Math.round((dept.total / employees.length) * 100) : 0;
                  const isSel = hrDrillMode === 'department' && selectedDepartment === dept.department;
                  return (
                    <button
                      key={dept.department}
                      type="button"
                      onClick={() => {
                        setHrDrillMode('department');
                        setSelectedDepartment((curr) => (curr === dept.department ? null : dept.department));
                      }}
                      className={`w-full text-left p-3 rounded-lg border transition-colors ${
                        isSel
                          ? 'border-cyan-600 dark:border-cyan-400 bg-cyan-50/60 dark:bg-cyan-950/30'
                          : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {dept.department}{' '}
                          <span className="font-normal text-slate-500">· {dept.total} staff</span>
                        </span>
                        <span className="font-mono tabular-nums text-cyan-800 dark:text-cyan-300 font-semibold">
                          {formatCompactCurrency(dept.salaryTotal)}/mo
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-cyan-600 dark:bg-cyan-500 transition-all duration-300"
                          style={{ width: `${Math.max(5, pct)}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
                {departmentBreakdown.length === 0 && (
                  <div className="py-6 text-center text-xs text-slate-500">
                    No employees onboarded yet. Click Onboard Employee to start.
                  </div>
                )}
              </div>
            </div>

            {/* Interactive Workforce Drilldown Roster with Edit, Letter, Mobile & Delete */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-6 py-4 border-b border-indigo-100 dark:border-indigo-900/50 bg-gradient-to-r from-indigo-50/90 via-violet-50/40 to-white dark:from-indigo-950/35 dark:via-slate-900 dark:to-slate-900 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-indigo-950 dark:text-indigo-200 truncate">
                      {hrDrillMode === 'mobile'
                        ? `Mobile App Enabled Staff (${hrDrilldownEmployees.length})`
                        : hrDrillMode === 'on_leave'
                        ? `Employees On Leave (${hrDrilldownEmployees.length})`
                        : selectedDepartment
                        ? `${selectedDepartment} Roster (${hrDrilldownEmployees.length})`
                        : `All Employees (${hrDrilldownEmployees.length})`}
                    </h3>
                    <p className="text-xs text-indigo-800/75 dark:text-slate-400 truncate">
                      Quick access to edit, issue letters, preview mobile app, or delete employee records
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('employees')}
                  className="text-xs font-medium text-indigo-800 dark:text-indigo-300 hover:underline whitespace-nowrap shrink-0"
                >
                  Full Directory →
                </button>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-4">Role / Dept</th>
                      <th className="py-2.5 px-4">Mobile No</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {hrDrilldownEmployees.slice(0, 8).map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{emp.fullName}</div>
                          <div className="text-xs font-mono text-slate-500">{emp.empCode} · {emp.status}</div>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div className="text-slate-800 dark:text-slate-200">{emp.designation}</div>
                          <div className="text-slate-500">{emp.department}</div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {emp.phone?.trim() || '—'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {permissions.edit && (
                              <button
                                type="button"
                                onClick={() => openEditEmployeeModal(emp)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="Edit employee"
                                aria-label={`Edit ${emp.fullName}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onOpenMobilePreview && (
                              <button
                                type="button"
                                onClick={() => onOpenMobilePreview(emp.id)}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="Open Mobile App Preview"
                                aria-label={`Preview mobile app for ${emp.fullName}`}
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {permissions.delete && (
                              <button
                                type="button"
                                onClick={() => openDeleteEmployeeModal(emp)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap"
                                title="Delete employee"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {hrDrilldownEmployees.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-xs text-slate-500">
                          No employees match the current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Pending Approvals & Today's Attendance Feed */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Pending Approvals Queue */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-amber-100 dark:border-amber-900/50 bg-gradient-to-r from-amber-50/90 via-orange-50/40 to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <ClipboardCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-amber-950 dark:text-amber-200 truncate">
                      HR Approval Queue
                    </h3>
                    <p className="text-xs text-amber-800/75 dark:text-slate-400 truncate">
                      Pending leave requests, mobile expense claims &amp; advance requests
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs shrink-0">
                  <button type="button" onClick={() => setTab('leaves')} className="text-amber-800 dark:text-amber-300 font-medium hover:underline">Leaves</button>
                  <span className="text-amber-300 dark:text-slate-600">·</span>
                  <button type="button" onClick={() => setTab('claims')} className="text-amber-800 dark:text-amber-300 font-medium hover:underline">Claims</button>
                  <span className="text-amber-300 dark:text-slate-600">·</span>
                  <button type="button" onClick={() => setTab('loans')} className="text-amber-800 dark:text-amber-300 font-medium hover:underline">Loans</button>
                </div>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {pendingLeaveReqs.slice(0, 3).map((lv) => (
                  <div key={lv.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {lv.employeeName} · <span className="text-slate-500 font-normal">{lv.leaveName}</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {lv.startDate} → {lv.endDate} ({lv.daysCount}d)
                      </div>
                    </div>
                    {permissions.approve && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            await updateEmployeeLeaveStatus(lv.id, 'Approved', actorName);
                            showNotice(`Approved ${lv.leaveName} for ${lv.employeeName}.`);
                          }}
                          className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await updateEmployeeLeaveStatus(lv.id, 'Rejected');
                            showNotice(`Rejected leave request for ${lv.employeeName}.`);
                          }}
                          className="px-2.5 py-1 text-xs font-medium rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {waitingClaimReqs.slice(0, 3).map((cl) => (
                  <div key={cl.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {cl.employeeName} · <span className="text-slate-500 font-normal">{cl.title}</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        Claim {cl.claimNumber} · {formatCurrency(cl.totalAmount)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewingClaim(cl)}
                        className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Review
                      </button>
                    </div>
                  </div>
                ))}

                {requestedLoanReqs.slice(0, 3).map((ln) => (
                  <div key={ln.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {ln.employeeName} · <span className="text-slate-500 font-normal">{ln.loanType} Request</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {formatCurrency(ln.principalAmount)} · {formatCurrency(ln.monthlyInstallment)}/mo
                      </div>
                    </div>
                    {permissions.approve && (
                      <button
                        type="button"
                        onClick={() => {
                          const matchedLoanAcct = loanLedgerAccounts.find((a) =>
                            a.name.toLowerCase().includes(ln.employeeName.toLowerCase())
                          );
                          setSelectedPayAccountId(cashBankAccounts[0]?.id || '');
                          setApproveLoanAccountId(
                            ln.loanAccountId || matchedLoanAcct?.id || defaultLoanLedgerAccountId
                          );
                          setApproveLoanModal(ln);
                        }}
                        className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shrink-0"
                      >
                        Approve &amp; Disburse
                      </button>
                    )}
                  </div>
                ))}

                {pendingLeaveReqs.length === 0 && waitingClaimReqs.length === 0 && requestedLoanReqs.length === 0 && (
                  <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    No pending leave applications, claims, or loan requests awaiting action.
                  </div>
                )}
              </div>
            </div>

            {/* Today's Mobile GPS & Biometric Attendance Feed */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-emerald-100 dark:border-emerald-900/50 bg-gradient-to-r from-emerald-50/90 via-teal-50/40 to-white dark:from-emerald-950/35 dark:via-slate-900 dark:to-slate-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Fingerprint className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-emerald-950 dark:text-emerald-200 truncate">
                      Today&apos;s Attendance Feed ({todayStr})
                    </h3>
                    <p className="text-xs text-emerald-800/75 dark:text-slate-400 truncate">
                      Live punches from ZK-BioGate terminals &amp; Employee Mobile GPS App
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('biometric')}
                  className="text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:underline whitespace-nowrap shrink-0"
                >
                  All Logs →
                </button>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {todayLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="px-6 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{log.employeeName}</div>
                      <div className="text-xs text-slate-500 truncate">
                        {log.verificationMethod}
                        {log.punchInLocationStatus ? ` · ${log.punchInLocationStatus}` : ''}
                        {typeof log.punchInDistanceMeters === 'number' ? ` (${log.punchInDistanceMeters}m)` : ''}
                        {log.punchOutReason ? ` · Out Reason: ${log.punchOutReason}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono tabular-nums text-xs font-semibold">
                        {log.checkIn || '—'} → {log.checkOut || 'Active'}
                      </div>
                      <div className={`text-[11px] font-medium ${log.status === 'Late' ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {log.status}
                      </div>
                    </div>
                  </div>
                ))}
                {todayLogs.length === 0 && (
                  <div className="p-6 text-xs text-slate-500">
                    No attendance punches recorded for {todayStr} yet.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: EMPLOYEES */}
      {tab === 'employees' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Showing {filteredEmployees.length} of {employees.length} employee record(s)
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={employeeSearch}
                onChange={(e) => setEmployeeSearch(e.target.value)}
                placeholder="Search name, EMP code, department, mobile..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Employee</th>
                  <th className="py-3 px-4">Department &amp; Role</th>
                  <th className="py-3 px-4">Biometric ID</th>
                  <th className="py-3 px-4">Mobile No</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredEmployees.map((emp) => (
                  <tr key={emp.id}>
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-3">
                        {emp.avatarUrl ? (
                          <img
                            src={emp.avatarUrl}
                            alt={emp.fullName}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                            {initials(emp.fullName)}
                          </div>
                        )}
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{emp.fullName}</div>
                          <div className="text-xs text-slate-500 font-mono">{emp.empCode} · {emp.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-800 dark:text-slate-200">{emp.designation}</div>
                      <div className="text-xs text-slate-500">
                        {emp.department} · Joined <span className="font-mono">{emp.joinDate || '—'}</span>
                      </div>
                      {(() => {
                        const salAcct = emp.salaryAccountId
                          ? accounts.find((a) => a.id === emp.salaryAccountId)
                          : undefined;
                        return (
                          <div className="text-[11px] font-mono text-indigo-700 dark:text-indigo-400 mt-0.5 truncate max-w-[240px]">
                            Salary A/c: {salAcct ? `${salAcct.code} — ${salAcct.name}` : '05-001-0001 (Default)'}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono text-xs text-slate-600 dark:text-slate-300">
                        {emp.biometricDeviceId}
                      </div>
                      {emp.mobileLoginEnabled && (() => {
                        const linkedGmail = resolveLinkedEmployeeEmail(emp);
                        const hasExternalGmail =
                          Boolean(linkedGmail) && !linkedGmail.endsWith(`@${APP_AUTH_DOMAIN}`);
                        return (
                          <div className="space-y-0.5 mt-0.5">
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-medium flex items-center gap-1 flex-wrap">
                              <Smartphone className="w-3 h-3 text-indigo-600 shrink-0" />
                              <span className="font-mono">
                                @{emp.mobileUsername || formatDisplayUsername(emp.mobileLoginEmail || emp.email)}
                              </span>
                              {emp.mobileAuthUid && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px]">
                                  App Login
                                </span>
                              )}
                            </div>
                            {hasExternalGmail && (
                              <div className="text-[10px] text-indigo-700 dark:text-indigo-400 font-mono truncate max-w-[200px]" title={`Linked Google Account: ${linkedGmail}`}>
                                Google: {linkedGmail}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {emp.phone?.trim() || '—'}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-xs font-medium ${
                        emp.status === 'Active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : emp.status === 'On Leave'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {emp.status}
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {onOpenMobilePreview && (
                          <button
                            type="button"
                            onClick={() => onOpenMobilePreview(emp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                            title="Preview Employee Mobile App as this employee"
                          >
                            <Smartphone className="w-3.5 h-3.5" /> Mobile App
                          </button>
                        )}
                        {emp.mobileLoginEnabled && (
                          <button
                            type="button"
                            onClick={copyMobilePortalLink}
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0"
                            title="Copy mobile install/login URL"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {permissions.edit && (
                          <button
                            type="button"
                            onClick={() => openEditEmployeeModal(emp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setPreselectedEmployeeId(emp.id);
                            setTab('new_letter');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" /> Letter
                        </button>
                        {permissions.delete && (
                          <button
                            type="button"
                            onClick={() => openDeleteEmployeeModal(emp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0"
                            title="Delete employee"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredEmployees.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                      No employees match &ldquo;{employeeSearch}&rdquo;.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(tab === 'leaves' || tab === 'leave_types') && (
        <HrLeavesPanel
          mode={tab === 'leave_types' ? 'leave_setup' : 'leave_tracker'}
          uid={uid}
          actorName={actorName}
          permissions={permissions}
          employees={employees}
          leaveTypes={leaveTypes}
          leaveAssignments={leaveAssignments}
          employeeLeaves={employeeLeaves}
          onNotice={showNotice}
          onNavigateTab={(nextTab) => setTab(nextTab)}
        />
      )}

      {(tab === 'new_letter' || tab === 'issued_letters' || tab === 'letter_config') && (
        <HrLettersPanel
          mode={tab}
          uid={uid}
          actorName={actorName}
          actorEmail={actorEmail}
          isAdmin={isAdmin}
          permissions={permissions}
          employees={employees}
          hrLetters={hrLetters}
          hrLetterConfig={hrLetterConfig}
          companyProfile={companyProfile}
          nextSequenceNumber={nextLetterSequence}
          preselectedEmployeeId={preselectedEmployeeId}
          onClearPreselectedEmployee={() => setPreselectedEmployeeId(null)}
          onLetterIssued={() => setTab('issued_letters')}
          onNotice={showNotice}
        />
      )}

      {/* TAB: EXPENSE CLAIMS */}
      {tab === 'claims' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-semibold">Employee Mobile Expense Claims</h3>
            </div>
            <span className="text-xs text-slate-500">{claims.length} total claim(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Claim #</th>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Title &amp; Lines</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Amount (PKR)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {claims.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                      No expense claims submitted from Mobile App yet.
                    </td>
                  </tr>
                ) : (
                  claims.map((cl) => (
                    <tr key={cl.id}>
                      <td className="py-3.5 px-6 font-mono text-xs">{cl.claimNumber}</td>
                      <td className="py-3.5 px-4 font-medium">{cl.employeeName}</td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{cl.title}</div>
                        <div className="text-xs text-slate-500">
                          {cl.lines.length} line(s){cl.receiptPhoto ? ' · Receipt attached' : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs">{cl.claimDate}</td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(cl.totalAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-semibold">
                        <span
                          className={`px-2.5 py-0.5 rounded-full ${
                            cl.status === 'Paid'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : cl.status === 'Approved'
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                              : cl.status === 'Waiting'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                              : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                          }`}
                        >
                          {cl.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingClaim(cl)}
                            className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            View
                          </button>
                          {permissions.approve && cl.status === 'Waiting' && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await updateEmployeeClaimStatus(cl.id, 'Approved', actorName);
                                  showNotice(`Approved claim ${cl.claimNumber} for ${cl.employeeName}.`);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await updateEmployeeClaimStatus(cl.id, 'Rejected', actorName);
                                  showNotice(`Rejected claim ${cl.claimNumber}.`);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Reject
                              </button>
                            </>
                          )}
                          {permissions.approve && cl.status === 'Approved' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateEmployeeClaimStatus(cl.id, 'Paid', actorName);
                                showNotice(`Marked claim ${cl.claimNumber} as Paid.`);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                            >
                              Mark Paid
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: OFFICE & MOBILE SETTINGS */}
      {tab === 'mobile_config' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-2xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-semibold">Office Geofence &amp; Employee Mobile App Settings</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure company branding for Digital ID Cards, GPS office geofence coordinates, default shift hours, and offline punching.
              </p>
            </div>
            <button
              type="button"
              onClick={copyMobilePortalLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Employee Mobile Link
            </button>
          </div>

          <form onSubmit={handleSaveMobileConfig} className="space-y-4 text-sm">
            {mobileCfgError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                {mobileCfgError}
              </div>
            )}

            {/* Quick Import from Google Maps link or Lat, Lng */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-indigo-600" /> Quick Set from Google Maps Link or Coordinates
                </label>
                {hrMobileConfig && (
                  <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    Cloud Saved: {hrMobileConfig.officeLat.toFixed(6)}, {hrMobileConfig.officeLng.toFixed(6)}
                  </span>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={coordsQuickInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCoordsQuickInput(val);
                    const parsed = parseCoordsOrMapsUrl(val);
                    if (parsed) {
                      setMobileCfgForm((f) => ({
                        ...f,
                        officeLat: parsed.lat.toFixed(6),
                        officeLng: parsed.lng.toFixed(6),
                      }));
                      setGpsAccuracyNote(null);
                    }
                  }}
                  placeholder="Paste Google Maps URL or 31.520400, 74.358700"
                  className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                />
                {latestMobilePunchWithGps && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileCfgForm((f) => ({
                        ...f,
                        officeLat: latestMobilePunchWithGps.punchInLat!.toFixed(6),
                        officeLng: latestMobilePunchWithGps.punchInLng!.toFixed(6),
                      }));
                      setGpsAccuracyNote(
                        `Loaded phone GPS from ${latestMobilePunchWithGps.employeeName}'s latest punch (±${Math.round(
                          latestMobilePunchWithGps.punchInAccuracyMeters || 0
                        )}m accuracy). Click Save Mobile & Office Settings below to apply.`
                      );
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 shrink-0"
                  >
                    <Navigation className="w-3.5 h-3.5" /> Use Latest Mobile Punch GPS
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tip: Desktop PCs do not have a GPS chip and browser location can be 5–10 km off (Wi-Fi/ISP tower). For pinpoint accuracy, drop a pin on Google Maps and paste the link/coordinates above, or use a recent punch captured on a phone.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Company Name (on ID Card) *</label>
                <input
                  required
                  value={mobileCfgForm.companyName}
                  onChange={(e) => setMobileCfgForm({ ...mobileCfgForm, companyName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Office Location Label *</label>
                <input
                  required
                  value={mobileCfgForm.officeName}
                  onChange={(e) => setMobileCfgForm({ ...mobileCfgForm, officeName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Office Latitude *</label>
                <input
                  required
                  type="number"
                  step="any"
                  value={mobileCfgForm.officeLat}
                  onChange={(e) => setMobileCfgForm({ ...mobileCfgForm, officeLat: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Office Longitude *</label>
                <input
                  required
                  type="number"
                  step="any"
                  value={mobileCfgForm.officeLng}
                  onChange={(e) => setMobileCfgForm({ ...mobileCfgForm, officeLng: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Geofence Radius (meters) *</label>
                <input
                  required
                  type="number"
                  min="10"
                  max="50000"
                  value={mobileCfgForm.geofenceRadiusMeters}
                  onChange={(e) =>
                    setMobileCfgForm({ ...mobileCfgForm, geofenceRadiusMeters: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!navigator.geolocation) {
                      showNotice('Geolocation is not supported by this browser.');
                      return;
                    }
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        const acc = Math.round(pos.coords.accuracy || 0);
                        setMobileCfgForm((f) => ({
                          ...f,
                          officeLat: pos.coords.latitude.toFixed(6),
                          officeLng: pos.coords.longitude.toFixed(6),
                        }));
                        if (acc > 250) {
                          setGpsAccuracyNote(
                            `Warning: Browser location accuracy is ±${acc}m (typical desktop Wi-Fi/ISP estimate). Verify on Google Maps before saving, or use "Use Latest Mobile Punch GPS" from an employee phone.`
                          );
                        } else {
                          setGpsAccuracyNote(
                            `Captured GPS coordinates (±${acc}m accuracy). Click Save Mobile & Office Settings below to apply.`
                          );
                        }
                      },
                      () => showNotice('Unable to fetch GPS location from browser.'),
                      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <MapPin className="w-3.5 h-3.5 text-indigo-600" /> Use Current Browser GPS
                </button>
                {mobileCfgForm.officeLat && mobileCfgForm.officeLng && (
                  <a
                    href={`https://maps.google.com/?q=${encodeURIComponent(
                      `${mobileCfgForm.officeLat},${mobileCfgForm.officeLng}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Check Pin on Map
                  </a>
                )}
              </div>
              {gpsAccuracyNote && (
                <div className="sm:col-span-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                  {gpsAccuracyNote}
                </div>
              )}
              <div>
                <label className="block text-xs text-slate-500 mb-1">Default Shift Start</label>
                <input
                  type="time"
                  value={mobileCfgForm.defaultShiftStart}
                  onChange={(e) =>
                    setMobileCfgForm({ ...mobileCfgForm, defaultShiftStart: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Default Shift End</label>
                <input
                  type="time"
                  value={mobileCfgForm.defaultShiftEnd}
                  onChange={(e) =>
                    setMobileCfgForm({ ...mobileCfgForm, defaultShiftEnd: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={mobileCfgForm.allowOfflinePunch}
                onChange={(e) =>
                  setMobileCfgForm({ ...mobileCfgForm, allowOfflinePunch: e.target.checked })
                }
              />
              Allow employees to log punches offline and sync automatically when online returns
            </label>

            {(isAdmin || permissions.edit) && (
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={savingMobileCfg}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {savingMobileCfg ? 'Saving Settings...' : 'Save Mobile & Office Settings'}
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* TAB 2: BIOMETRIC ATTENDANCE */}
      {tab === 'biometric' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Terminal &amp; GPS Verification</th>
                  <th className="py-3 px-4 font-mono">Check In / Out</th>
                  <th className="py-3 px-4 text-right">Hours (OT)</th>
                  <th className="py-3 px-6">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {attendance.map((a) => (
                  <tr key={a.id}>
                    <td className="py-3 px-6 font-mono text-xs">{a.date}</td>
                    <td className="py-3 px-4 font-medium">{a.employeeName}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      <div>
                        {a.biometricTerminal} · {a.verificationMethod}
                      </div>
                      {a.verificationMethod === 'Mobile GPS' && (
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span>
                            {a.punchInLocationStatus || a.punchOutLocationStatus || 'GPS'}
                            {typeof a.punchInDistanceMeters === 'number'
                              ? ` (${a.punchInDistanceMeters}m)`
                              : ''}
                          </span>
                          {a.offlineLogged && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-medium">
                              Offline Synced
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono tabular-nums text-xs">
                        {a.checkIn || '—'} → {a.checkOut || '—'}
                      </div>
                      {a.punchOutReason && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5 max-w-[240px] truncate" title={a.punchOutReason}>
                          Out Reason: {a.punchOutReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {a.hoursWorked}h <span className="text-emerald-700 dark:text-emerald-400">(+{a.overtimeHours}h)</span>
                    </td>
                    <td className="py-3 px-6 text-xs font-medium">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ADVANCES & LOANS */}
      {tab === 'loans' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-6">Employee</th>
                  <th className="py-3 px-4">Facility Type</th>
                  <th className="py-3 px-4">Loan Ledger A/c (COA)</th>
                  <th className="py-3 px-4">Issue Date</th>
                  <th className="py-3 px-4 text-right">Principal (PKR)</th>
                  <th className="py-3 px-4 text-right">Monthly Ded. (PKR)</th>
                  <th className="py-3 px-4 text-right">Remaining (PKR)</th>
                  <th className="py-3 px-6 text-right">Status / Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {loans.map((loan) => {
                  const ledgerAcct =
                    (loan.loanAccountId ? accounts.find((a) => a.id === loan.loanAccountId) : undefined) ||
                    accounts.find((a) => a.code === '01-001-0004');
                  return (
                    <tr key={loan.id}>
                      <td className="py-3.5 px-6">
                        <div className="font-medium">{loan.employeeName}</div>
                        <div className="text-xs text-slate-500">{loan.reason || 'Employee facility'}</div>
                      </td>
                      <td className="py-3.5 px-4">{loan.loanType}</td>
                      <td className="py-3.5 px-4">
                        {ledgerAcct ? (
                          <div>
                            <div className="text-xs font-mono text-indigo-700 dark:text-indigo-400 font-medium">
                              {ledgerAcct.code} — {ledgerAcct.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              GL Bal: {formatCurrency(ledgerAcct.balance)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Default Advances A/c</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs">{loan.issueDate}</td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">{formatCurrency(loan.principalAmount)}</td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">{formatCurrency(loan.monthlyInstallment)}</td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(loan.remainingBalance)}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        {loan.status === 'Requested' && permissions.approve ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const matchedLoanAcct = loanLedgerAccounts.find((a) =>
                                  a.name.toLowerCase().includes(loan.employeeName.toLowerCase())
                                );
                                setSelectedPayAccountId(cashBankAccounts[0]?.id || '');
                                setApproveLoanAccountId(
                                  loan.loanAccountId || matchedLoanAcct?.id || defaultLoanLedgerAccountId
                                );
                                setApproveLoanModal(loan);
                              }}
                              className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                            >
                              Approve &amp; Disburse
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await updateDoc(doc(db, 'employeeLoans', loan.id), {
                                  status: 'Rejected',
                                  updatedAt: serverTimestamp(),
                                });
                                showNotice(`Rejected loan request for ${loan.employeeName}.`);
                              }}
                              className="px-2.5 py-1 text-xs font-medium rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs font-medium">{loan.status}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PAYROLL GENERATION & UN-POSTED RE-GENERATION */}
      {tab === 'payroll' && (
        <div className="space-y-5">
          {/* Colorful Payroll Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl p-4 border border-sky-200/80 dark:border-sky-800/60 bg-gradient-to-br from-sky-50/90 via-white to-indigo-50/40 dark:from-sky-950/35 dark:via-slate-900 dark:to-indigo-950/20">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                  <Fingerprint className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                  Attendance ({period})
                </span>
              </div>
              <div className="mt-2.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {periodAttendanceLogs.length} log(s)
              </div>
              <div className="mt-1 text-xs text-sky-700 dark:text-sky-400 font-medium">
                {periodOvertimeHours}h OT · {periodAbsentCount} absent/half-day
              </div>
            </div>

            <div className="rounded-xl p-4 border border-amber-200/80 dark:border-amber-800/60 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/40 dark:from-amber-950/35 dark:via-slate-900 dark:to-orange-950/20">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Un-Posted Draft Slips
                </span>
              </div>
              <div className="mt-2.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCompactCurrency(periodDraftTotal)}
              </div>
              <div className="mt-1 text-xs text-amber-700 dark:text-amber-400 font-medium">
                {periodDraftPayrolls.length} Draft slip(s) ready to refresh or pay
              </div>
            </div>

            <div className="rounded-xl p-4 border border-emerald-200/80 dark:border-emerald-800/60 bg-gradient-to-br from-emerald-50/90 via-white to-teal-50/40 dark:from-emerald-950/35 dark:via-slate-900 dark:to-teal-950/20">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Paid Slips ({period})
                </span>
              </div>
              <div className="mt-2.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCompactCurrency(periodPaidTotal)}
              </div>
              <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                {periodPaidPayrolls.length} locked &amp; posted to GL
              </div>
            </div>

            <div className="rounded-xl p-4 border border-violet-200/80 dark:border-violet-800/60 bg-gradient-to-br from-violet-50/90 via-white to-fuchsia-50/40 dark:from-violet-950/35 dark:via-slate-900 dark:to-fuchsia-950/20">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-violet-600 text-white flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </span>
                <span className="text-xs font-semibold text-violet-900 dark:text-violet-200">
                  Total Period Payroll
                </span>
              </div>
              <div className="mt-2.5 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatCompactCurrency(periodDraftTotal + periodPaidTotal)}
              </div>
              <div className="mt-1 text-xs text-violet-700 dark:text-violet-400 font-medium">
                {periodPayrolls.length} slip(s) in {period}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-indigo-100 dark:border-indigo-900/50 bg-gradient-to-r from-indigo-50/90 via-sky-50/50 to-white dark:from-indigo-950/35 dark:via-slate-900 dark:to-slate-900 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-indigo-950 dark:text-indigo-200">
                    Monthly Payroll Register &amp; Attendance Sync
                  </h3>
                  <p className="text-xs text-indigo-800/75 dark:text-slate-400">
                    Un-posted Draft slips recalculate with latest employee salary &amp; attendance punches when you click Re-Generate
                  </p>
                </div>
              </div>
              <div className="flex items-center p-0.5 bg-white/80 dark:bg-slate-800 border border-indigo-200/70 dark:border-slate-700 rounded-md text-xs">
                <button
                  type="button"
                  onClick={() => setPayrollPeriodFilter('all')}
                  className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                    payrollPeriodFilter === 'all'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All Periods ({payrolls.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPayrollPeriodFilter('selected')}
                  className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                    payrollPeriodFilter === 'selected'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {period} ({periodPayrolls.length})
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-6">Period</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4 text-right">Base Salary</th>
                    <th className="py-3 px-4 text-right">Overtime Pay</th>
                    <th className="py-3 px-4 text-right">Deductions</th>
                    <th className="py-3 px-4 text-right">Net Payable (PKR)</th>
                    <th className="py-3 px-6 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {displayedPayrolls.map((p) => {
                    const liveEmp = employees.find((e) => e.id === p.employeeId);
                    const salaryChanged =
                      p.status !== 'Paid' &&
                      liveEmp &&
                      Math.abs((liveEmp.baseSalary || 0) - (p.baseSalary || 0)) > 0.01;
                    const isRowBusy = regeneratingRowId === p.id;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 px-6 font-mono text-xs">{p.period}</td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{p.employeeName}</div>
                          {(() => {
                            const salAcctId = p.salaryAccountId || liveEmp?.salaryAccountId;
                            const salAcct = salAcctId ? accounts.find((a) => a.id === salAcctId) : undefined;
                            return (
                              <div className="text-[11px] font-mono text-indigo-700 dark:text-indigo-400">
                                Voucher A/c: {salAcct ? `${salAcct.code} — ${salAcct.name}` : '05-001-0001 (Default)'}
                              </div>
                            );
                          })()}
                          {salaryChanged && liveEmp && (
                            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              Updated salary: {formatCurrency(liveEmp.baseSalary)} — click Re-Generate
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums">{formatCurrency(p.baseSalary)}</td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          +{formatCurrency(p.overtimePay)} ({p.overtimeHours}h)
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          <div>-{formatCurrency(p.loanDeduction + p.absenceDeduction)}</div>
                          {(p.loanDeduction > 0 || p.absenceDeduction > 0) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {p.loanDeduction > 0 ? `Loan -${formatCompactCurrency(p.loanDeduction)}` : ''}
                              {p.loanDeduction > 0 && p.absenceDeduction > 0 ? ' · ' : ''}
                              {p.absenceDeduction > 0 ? `Att. -${formatCompactCurrency(p.absenceDeduction)}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(p.netPay)}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          {p.status === 'Paid' ? (
                            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              Paid
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              {(permissions.create || permissions.edit) && (
                                <button
                                  type="button"
                                  disabled={isRowBusy || regeneratingPayroll}
                                  onClick={() => handleRegenerateSingleRow(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 disabled:opacity-50 whitespace-nowrap"
                                  title="Refresh attendance and recalculate this un-posted Draft salary slip"
                                >
                                  <RefreshCw className={`w-3 h-3 ${isRowBusy ? 'animate-spin' : ''}`} />
                                  {isRowBusy ? 'Refreshing' : 'Re-Generate'}
                                </button>
                              )}
                              {permissions.approve ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedPayAccountId(cashBankAccounts[0]?.id || '');
                                    setSelectedPaySalaryAccountId(
                                      p.salaryAccountId || liveEmp?.salaryAccountId || defaultSalaryAccountId
                                    );
                                    setPayModal(p);
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                                >
                                  Approve &amp; Pay
                                </button>
                              ) : (
                                <span className="text-xs text-slate-500">{p.status}</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {displayedPayrolls.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        No payroll slips generated for {payrollPeriodFilter === 'selected' ? period : 'any period'} yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Employee Add / Edit Modal */}
      {empModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">
                {editingEmployeeId ? 'Edit Employee Record' : 'Onboard Employee (PKR Payroll)'}
              </h3>
              <button type="button" onClick={() => { setEmpModal(false); setEditingEmployeeId(null); }}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEmployee} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Employee Code *</label>
                  <input required value={empForm.empCode} onChange={(e) => setEmpForm({ ...empForm, empCode: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Biometric Device ID *</label>
                  <input required value={empForm.biometricDeviceId} onChange={(e) => setEmpForm({ ...empForm, biometricDeviceId: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Full Name *</label>
                  <input required value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Email *</label>
                  <input required type="email" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Mobile No</label>
                  <input value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} placeholder="+92-300-..." className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Status *</label>
                  <select value={empForm.status} onChange={(e) => setEmpForm({ ...empForm, status: e.target.value as Employee['status'] })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                    <option value="Active">Active</option>
                    <option value="On Leave">On Leave</option>
                    <option value="Terminated">Terminated</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Department *</label>
                  <input required value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Designation *</label>
                  <input required value={empForm.designation} onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Joining Date *</label>
                  <input type="date" required value={empForm.joinDate} onChange={(e) => setEmpForm({ ...empForm, joinDate: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Bank Account / IBAN</label>
                  <input value={empForm.bankAccount} onChange={(e) => setEmpForm({ ...empForm, bankAccount: e.target.value })} placeholder="PK.." className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Monthly Base Salary (PKR) *</label>
                  <input required type="number" min="0" value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Hourly Rate (PKR/hr) *</label>
                  <input required type="number" min="0" value={empForm.hourlyRate} onChange={(e) => setEmpForm({ ...empForm, hourlyRate: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div className="col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs text-slate-500">
                      Individual Salary Expense A/c (For Salary Voucher)
                    </label>
                    <button
                      type="button"
                      disabled={!empForm.fullName.trim() || creatingSalaryAcct}
                      onClick={handleAutoCreateEmployeeSalaryAccount}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      {creatingSalaryAcct ? 'Creating...' : 'Auto-Create Individual Salary A/c'}
                    </button>
                  </div>
                  <select
                    value={empForm.salaryAccountId}
                    onChange={(e) => setEmpForm({ ...empForm, salaryAccountId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="">Default Salaries Expense (05-001-0001)</option>
                    {salaryExpenseAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Employee Mobile App Logon & ID Card Details */}
              <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                    <Smartphone className="w-3.5 h-3.5" /> Employee Mobile App Credentials &amp; ID Card
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empForm.mobileLoginEnabled}
                      onChange={(e) => setEmpForm({ ...empForm, mobileLoginEnabled: e.target.checked })}
                    />
                    Enable Mobile Login
                  </label>
                </div>
                {empModalError && (
                  <div className="p-2.5 text-xs rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
                    {empModalError}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs text-slate-500">
                        Linked Gmail / Google Account (For Direct Google Mobile Sign-In)
                      </label>
                      {empForm.email.trim() &&
                        empForm.mobileLoginEmail.trim().toLowerCase() !== empForm.email.trim().toLowerCase() && (
                          <button
                            type="button"
                            onClick={() =>
                              setEmpForm({
                                ...empForm,
                                mobileLoginEmail: empForm.email.trim().toLowerCase(),
                              })
                            }
                            className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            Use Employee Email ({empForm.email.trim()})
                          </button>
                        )}
                    </div>
                    <input
                      type="email"
                      value={empForm.mobileLoginEmail}
                      onChange={(e) =>
                        setEmpForm({ ...empForm, mobileLoginEmail: e.target.value })
                      }
                      placeholder={empForm.email.trim() || 'employee@gmail.com'}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      When the employee signs into Mobile with Google, this Gmail (or their Employee Email above) unlocks their mobile profile automatically.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">
                      Mobile Login Username / ID
                    </label>
                    <input
                      type="text"
                      value={empForm.mobileUsername}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          mobileUsername: e.target.value,
                        })
                      }
                      placeholder={
                        formatDisplayUsername(empForm.email) || 'e.g. chand.bibi'
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                    <p className="text-[10px] text-slate-400 mt-1 truncate">
                      Login Username: @{normalizeAppUsername(empForm.mobileUsername || empForm.mobileLoginEmail || empForm.email) || '—'}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1 flex items-center gap-1">
                      <KeyRound className="w-3 h-3" />
                      {empForm.mobileAuthUid
                        ? 'New Mobile Password (optional)'
                        : 'Mobile Password (min 6 chars)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showMobilePassword ? 'text' : 'password'}
                        value={empForm.mobilePassword}
                        onChange={(e) => setEmpForm({ ...empForm, mobilePassword: e.target.value })}
                        placeholder={
                          empForm.mobileAuthUid
                            ? 'Leave blank to keep current'
                            : 'Create login password'
                        }
                        className="w-full px-3 py-2 pr-8 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowMobilePassword((s) => !s)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label="Toggle mobile password visibility"
                      >
                        {showMobilePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {empForm.mobileAuthUid
                        ? 'Credentials active — employee signs in without Gmail.'
                        : 'Optional: lets employee sign in with Username + Password too.'}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Mobile PIN (4-6 digits, optional)</label>
                    <input
                      value={empForm.mobilePin}
                      maxLength={6}
                      onChange={(e) => setEmpForm({ ...empForm, mobilePin: e.target.value.replace(/[^0-9]/g, '') })}
                      placeholder="e.g. 1234"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Blood Group (ID Card)</label>
                    <input
                      value={empForm.bloodGroup}
                      onChange={(e) => setEmpForm({ ...empForm, bloodGroup: e.target.value })}
                      placeholder="O+, A+, B+..."
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Assigned Office</label>
                    <input
                      value={empForm.assignedLocationName}
                      onChange={(e) => setEmpForm({ ...empForm, assignedLocationName: e.target.value })}
                      placeholder="Head office"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Shift Start</label>
                      <input
                        type="time"
                        value={empForm.shiftStart}
                        onChange={(e) => setEmpForm({ ...empForm, shiftStart: e.target.value })}
                        className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Shift End</label>
                      <input
                        type="time"
                        value={empForm.shiftEnd}
                        onChange={(e) => setEmpForm({ ...empForm, shiftEnd: e.target.value })}
                        className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => { setEmpModal(false); setEditingEmployeeId(null); }} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" disabled={empSaving} className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50">
                  {empSaving ? 'Saving...' : editingEmployeeId ? 'Save Changes' : 'Save Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Biometric Punch Modal */}
      {punchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Biometric Terminal Attendance Punch</h3>
              <button type="button" onClick={() => setPunchModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleRecordPunch} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Employee *</label>
                <select value={punchForm.employeeId} onChange={(e) => setPunchForm({ ...punchForm, employeeId: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.biometricDeviceId})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Date *</label>
                  <input type="date" required value={punchForm.date} onChange={(e) => setPunchForm({ ...punchForm, date: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Method</label>
                  <select value={punchForm.verificationMethod} onChange={(e) => setPunchForm({ ...punchForm, verificationMethod: e.target.value as AttendanceLog['verificationMethod'] })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                    <option value="Fingerprint">Fingerprint</option>
                    <option value="FaceID">FaceID</option>
                    <option value="RFID">RFID</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Hours Worked</label>
                  <input type="number" step="0.5" min="0" max="24" value={punchForm.hoursWorked} onChange={(e) => setPunchForm({ ...punchForm, hoursWorked: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Overtime Hours</label>
                  <input type="number" step="0.5" min="0" max="16" value={punchForm.overtimeHours} onChange={(e) => setPunchForm({ ...punchForm, overtimeHours: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setPunchModal(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">Record Log</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Loan / Advance Modal */}
      {loanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Issue Employee Advance or Loan (PKR)</h3>
              <button type="button" onClick={() => setLoanModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleIssueLoan} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Employee *</label>
                <select
                  value={loanForm.employeeId}
                  onChange={(e) => {
                    const nextEmpId = e.target.value;
                    const nextEmp = employees.find((x) => x.id === nextEmpId);
                    const matchedLedger = nextEmp
                      ? loanLedgerAccounts.find((a) =>
                          a.name.toLowerCase().includes(nextEmp.fullName.toLowerCase())
                        )
                      : undefined;
                    setLoanForm({
                      ...loanForm,
                      employeeId: nextEmpId,
                      loanAccountId: matchedLedger?.id || defaultLoanLedgerAccountId,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Facility Type</label>
                  <select value={loanForm.loanType} onChange={(e) => setLoanForm({ ...loanForm, loanType: e.target.value as EmployeeLoan['loanType'] })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                    <option value="Salary Advance">Salary Advance</option>
                    <option value="Personal Loan">Personal Loan</option>
                    <option value="Equipment Loan">Equipment Loan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Disburse From (Cash / Bank)</label>
                  <select value={loanForm.disbursedAccountId} onChange={(e) => setLoanForm({ ...loanForm, disbursedAccountId: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                    {cashBankAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                  </select>
                </div>
                <div className="col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs text-slate-500">
                      Loan Ledger A/c (Track in Accounts) *
                    </label>
                    <button
                      type="button"
                      disabled={!loanForm.employeeId || creatingLoanAcct}
                      onClick={() => handleAutoCreateLoanLedgerAccount(loanForm.employeeId, 'issue')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      {creatingLoanAcct ? 'Creating...' : 'Auto-Create Employee Loan Ledger'}
                    </button>
                  </div>
                  <select
                    value={loanForm.loanAccountId}
                    onChange={(e) => setLoanForm({ ...loanForm, loanAccountId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  >
                    {loanLedgerAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} — {a.name} ({formatCurrency(a.balance)})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Debits this Loan Ledger on disbursement and credits it automatically during payroll loan recovery.
                  </p>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Principal (PKR) *</label>
                  <input type="number" min="1" required value={loanForm.principalAmount} onChange={(e) => setLoanForm({ ...loanForm, principalAmount: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Monthly Installment (PKR) *</label>
                  <input type="number" min="1" required value={loanForm.monthlyInstallment} onChange={(e) => setLoanForm({ ...loanForm, monthlyInstallment: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Reason</label>
                <input value={loanForm.reason} onChange={(e) => setLoanForm({ ...loanForm, reason: e.target.value })} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setLoanModal(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">Disburse &amp; Post GL</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Payroll Slip Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Approve &amp; Pay Payroll — {payModal.employeeName}</h3>
              <button type="button" onClick={() => setPayModal(null)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handlePaySlip} className="space-y-4 text-sm">
              <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1 text-xs font-mono tabular-nums">
                <div className="flex justify-between"><span>Base + Overtime</span><span>{formatCurrency(payModal.baseSalary + payModal.overtimePay)}</span></div>
                <div className="flex justify-between text-amber-700 dark:text-amber-400"><span>Loan Recovery</span><span>-{formatCurrency(payModal.loanDeduction)}</span></div>
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-slate-200 dark:border-slate-800"><span>Net Disbursement (PKR)</span><span>{formatCurrency(payModal.netPay)}</span></div>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Salary Expense A/c (Debit on Salary Voucher) *</label>
                <select
                  value={selectedPaySalaryAccountId}
                  onChange={(e) => setSelectedPaySalaryAccountId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                >
                  {salaryExpenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Pay From Bank / Cash Account *</label>
                <select value={selectedPayAccountId} onChange={(e) => setSelectedPayAccountId(e.target.value)} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs">
                  {cashBankAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name} ({formatCurrency(a.balance)})</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">Disburse Salary &amp; Post GL</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Approve & Disburse Requested Mobile Loan Modal */}
      {approveLoanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Approve &amp; Disburse Loan — {approveLoanModal.employeeName}</h3>
              <button type="button" onClick={() => setApproveLoanModal(null)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const acct = cashBankAccounts.find((a) => a.id === selectedPayAccountId) || cashBankAccounts[0];
                if (!acct) return;
                const ledgerAcct =
                  loanLedgerAccounts.find((a) => a.id === approveLoanAccountId) ||
                  loanLedgerAccounts.find((a) => a.id === defaultLoanLedgerAccountId);
                await approveAndDisburseRequestedLoan(uid, approveLoanModal, acct, accounts, ledgerAcct);
                setApproveLoanModal(null);
                showNotice(
                  `Approved & disbursed ${approveLoanModal.loanType} for ${approveLoanModal.employeeName} in ${
                    ledgerAcct ? `${ledgerAcct.code} — ${ledgerAcct.name}` : 'Employee Advances'
                  }.`
                );
              }}
              className="space-y-4 text-sm"
            >
              <div className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1 text-xs font-mono">
                <div className="flex justify-between"><span>Type</span><span>{approveLoanModal.loanType}</span></div>
                <div className="flex justify-between"><span>Principal</span><span>{formatCurrency(approveLoanModal.principalAmount)}</span></div>
                <div className="flex justify-between"><span>Monthly Installment</span><span>{formatCurrency(approveLoanModal.monthlyInstallment)}</span></div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs text-slate-500">Loan Ledger A/c (Track in Accounts) *</label>
                  <button
                    type="button"
                    disabled={creatingLoanAcct}
                    onClick={() => handleAutoCreateLoanLedgerAccount(approveLoanModal.employeeId, 'approve')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    {creatingLoanAcct ? 'Creating...' : 'Auto-Create Loan Ledger'}
                  </button>
                </div>
                <select
                  value={approveLoanAccountId}
                  onChange={(e) => setApproveLoanAccountId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                >
                  {loanLedgerAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({formatCurrency(a.balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Disburse From Account *</label>
                <select value={selectedPayAccountId} onChange={(e) => setSelectedPayAccountId(e.target.value)} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs">
                  {cashBankAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name} ({formatCurrency(a.balance)})</option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setApproveLoanModal(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">Approve &amp; Post GL</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Employee Claim Detail Modal */}
      {viewingClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">{viewingClaim.title}</h3>
                <p className="text-xs text-slate-500">{viewingClaim.claimNumber} · {viewingClaim.employeeName}</p>
              </div>
              <button type="button" onClick={() => setViewingClaim(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {viewingClaim.lines.map((ln) => (
                <div key={ln.id} className="py-2 flex justify-between gap-2">
                  <div>
                    <div className="font-semibold">{ln.category}</div>
                    <div className="text-slate-500">{ln.description}</div>
                  </div>
                  <div className="font-mono font-semibold">{formatCurrency(ln.amount)}</div>
                </div>
              ))}
            </div>
            {viewingClaim.receiptPhoto && (
              <img src={viewingClaim.receiptPhoto} alt="Receipt" className="w-full max-h-60 object-contain rounded-lg border border-slate-200 dark:border-slate-700" />
            )}
            <div className="flex justify-between font-bold text-sm pt-2 border-t border-slate-200 dark:border-slate-800">
              <span>Total Claim</span>
              <span className="font-mono">{formatCurrency(viewingClaim.totalAmount)}</span>
            </div>
            {permissions.approve && viewingClaim.status === 'Waiting' && (
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    await updateEmployeeClaimStatus(viewingClaim.id, 'Rejected', actorName);
                    showNotice(`Rejected claim ${viewingClaim.claimNumber}.`);
                    setViewingClaim(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await updateEmployeeClaimStatus(viewingClaim.id, 'Approved', actorName);
                    showNotice(`Approved claim ${viewingClaim.claimNumber}.`);
                    setViewingClaim(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  Approve Claim
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Employee Confirmation Modal */}
      {deletingEmployee && (() => {
        const empId = deletingEmployee.id;
        const paidPayrollCount = payrolls.filter((p) => p.employeeId === empId && p.status === 'Paid').length;
        const draftPayrollCount = payrolls.filter((p) => p.employeeId === empId && p.status === 'Draft').length;
        const activeLoans = loans.filter((l) => l.employeeId === empId && l.status === 'Active' && l.remainingBalance > 0);
        const activeLoanBal = activeLoans.reduce((s, l) => s + l.remainingBalance, 0);
        const assignmentCount = leaveAssignments.filter((la) => la.employeeId === empId).length;
        const pendingLeavesCount = employeeLeaves.filter((el) => el.employeeId === empId && el.status === 'Pending').length;
        const lettersCount = hrLetters.filter((lt) => lt.employeeId === empId).length;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-rose-50 dark:bg-rose-950/50 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Delete Employee Record
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {deletingEmployee.fullName} · {deletingEmployee.empCode}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeletingEmployee(null)}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Department / Role</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {deletingEmployee.department} · {deletingEmployee.designation}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Linked Records</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {paidPayrollCount} paid slips · {lettersCount} HR letters
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pending Items</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {assignmentCount} leave quotas · {pendingLeavesCount} pending leaves · {draftPayrollCount} draft slips
                  </span>
                </div>
              </div>

              {activeLoans.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                  Note: This employee has {activeLoans.length} active loan(s) with{' '}
                  <span className="font-mono font-semibold">{formatCurrency(activeLoanBal)}</span> remaining. Ledger loan balances remain preserved.
                </div>
              )}

              <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanupPendingChildDocs}
                  onChange={(e) => setCleanupPendingChildDocs(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Also clean up leave quota assignments, pending leave requests, draft payroll slips, and unapproved claims/loan requests (paid payrolls, GL entries, and issued HR letters stay intact).
                </span>
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => setDeletingEmployee(null)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={handleConfirmDeleteEmployee}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {deletingBusy ? 'Deleting...' : 'Delete Employee'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CSV Import Modals */}
      <CsvImportModal
        open={importMode === 'employees'}
        title="Import Employees Roster (PKR)"
        description="Bulk onboard SoftwareHouse employees with biometric device IDs and PKR salary structure."
        headers={['empCode', 'fullName', 'email', 'phone', 'department', 'designation', 'baseSalary', 'hourlyRate', 'biometricDeviceId']}
        sampleFilename="powercrm-employees-template.csv"
        sampleRows={[
          ['EMP-106', 'Bilal Mahmood', 'bilal.mahmood@powercrm.pk', '+92-300-5511223', 'Backend Engineering', 'Senior Node Engineer', '280000', '1800', 'BIO-FP-0106'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportEmployees}
      />

      <CsvImportModal
        open={importMode === 'biometric'}
        title="Import Biometric Attendance Logs"
        description="Import attendance punches exported from ZK-BioGate / FaceID terminals matched by empCode or employeeName."
        headers={['empCode', 'employeeName', 'date', 'checkIn', 'checkOut', 'biometricTerminal', 'verificationMethod', 'hoursWorked', 'overtimeHours', 'status']}
        sampleFilename="powercrm-biometric-template.csv"
        sampleRows={[
          ['EMP-104', 'Omar Farooq', todayIso(), '09:00', '19:00', 'ZK-BioGate-HQ-01', 'Fingerprint', '10', '2', 'Present'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportBiometric}
      />

      <CsvImportModal
        open={importMode === 'loans'}
        title="Import Employee Advances & Loans (PKR)"
        description="Import salary advances and loans matched by empCode or employeeName, automatically posting GL entries."
        headers={['empCode', 'employeeName', 'loanType', 'principalAmount', 'monthlyInstallment', 'accountCode', 'issueDate', 'reason']}
        sampleFilename="powercrm-loans-template.csv"
        sampleRows={[
          ['EMP-105', 'Hannah Brooks', 'Salary Advance', '80000', '20000', '01-001-0002', todayIso(), 'Annual advance'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportLoans}
      />
    </div>
  );
};
