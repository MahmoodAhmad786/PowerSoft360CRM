import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { collection, doc, getDoc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  BellRing,
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  KeyRound,
  Landmark,
  LayoutDashboard,
  ListTodo,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  APP_AUTH_DOMAIN,
  appCredentialDocId,
  auth,
  db,
  formatDisplayUsername,
  googleProvider,
  handleFirestoreError,
  mapAuthErrorMessage,
  normalizeAppUsername,
  OperationType,
  resolveAppLoginEmail,
  testConnection,
} from './firebase';
import {
  Account,
  accountToCustomer,
  Agreement,
  Allocation,
  AppSession,
  AttendanceLog,
  AuditLog,
  AuthBootstrapMeta,
  ChatConversation,
  CompanyBankAccount,
  CompanyProfile,
  Employee,
  EmployeeClaim,
  EmployeeLeave,
  EmployeeLoan,
  HrLetter,
  HrLetterConfig,
  HrMobileConfig,
  Invoice,
  JournalEntry,
  LeaveAssignment,
  LeaveType,
  Milestone,
  MODULE_LABELS,
  ModuleKey,
  ModulePermissions,
  Payment,
  PayrollRun,
  Project,
  ProjectDefinition,
  Proposal,
  ProposalDraftTemplate,
  ReminderLog,
  Role,
  ServiceItem,
  StaffUser,
  Subscription,
  SUBSCRIPTION_DUE_DAYS,
  TodoItem,
  NotificationPrefs,
  formatCurrency,
  todayIso,
} from './types/cms';
import {
  claimFirstWorkspaceAdmin,
  DEFAULT_ROLES,
  ensureDefaultCompanyProfileSeeded,
  ensureDefaultRolesModulesSynced,
  ensureProjectDefinitionsSeeded,
  ensureProposalDraftsSeeded,
  ensureUserAccessInitialized,
  seedStarterWorkspaceData,
} from './services/seedWorkspace';
import {
  AutoSchedulePostingSummary,
  authenticateAppCredential,
  changeAppCredentialPassword,
  createNewSuperAdminUser,
  ingestMetaWebhookEvents,
  markTodoNotified,
  resetStaffUserToSuperAdmin,
  runDueSubscriptionSchedules,
  saveCompanyProfile,
  sendPaymentReminder,
  snoozeTodoNotification,
  syncCurrentMonthInvoicesDueAndBanks,
  toggleTodoStatus,
} from './services/cmsActions';
import {
  acknowledgeMetaWebhookEvents,
  fetchMetaChannelStatus,
  fetchPendingMetaWebhookEvents,
} from './services/metaApi';
import type { MetaChannelStatusResponse } from './types/meta';
import {
  computeInvoiceDueAlerts,
  computeTriggeredTodoAlerts,
  dispatchBrowserNotification,
  loadNotificationPrefs,
  playAlertChime,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
} from './services/notifications';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  APP_ICON_URL,
  DEFAULT_COMPANY_LOGO_URL,
  companyProfileToBranding,
  registerCompanyBrandingSaver,
  saveCompanyBranding,
} from './components/PrintTemplates';
import { DashboardView } from './components/views/DashboardView';
import { TodosView } from './components/views/TodosView';
import { ServiceItemsView } from './components/views/ServiceItemsView';
import { ProjectsView } from './components/views/ProjectsView';
import { ProposalsView } from './components/views/ProposalsView';
import { AutoScheduleRunInfo, SubscriptionsView } from './components/views/SubscriptionsView';
import { InvoicingView } from './components/views/InvoicingView';
import { AccountingView } from './components/views/AccountingView';
import { CashBankBookView } from './components/views/CashBankBookView';
import { HrPayrollView } from './components/views/HrPayrollView';
import { UnpostView } from './components/views/UnpostView';
import { RolesAccessView } from './components/views/RolesAccessView';
import { InboxSocialView } from './components/views/InboxSocialView';
import { EmployeeMobileApp } from './components/mobile/EmployeeMobileApp';
import { PWAInstallButton } from './components/PWAInstallButton';

const NAV_ICONS: Record<ModuleKey, React.FC<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  inbox: MessageSquare,
  todos: ListTodo,
  accounting: BookOpen,
  cash_book: Wallet,
  bank_book: Landmark,
  journal_entries: FileSpreadsheet,
  services: Wrench,
  proposals: FileText,
  agreements: FileCheck2,
  projects: FolderKanban,
  subscriptions: RefreshCw,
  invoicing: Receipt,
  hr_payroll: Users,
  unpost: RotateCcw,
  rbac: Shield,
};

const FULL_PERMS: ModulePermissions = {
  view: true,
  create: true,
  edit: true,
  delete: true,
  approve: true,
};

const APP_SESSION_STORAGE_KEY = 'powercrm_app_session_v1';
const MOBILE_PREVIEW_STORAGE_KEY = 'powercrm_mobile_preview_emp_id';
const ACTIVE_MODULE_STORAGE_KEY = 'powercrm_active_module';

function saveStoredAppSession(cloudUid: string, session: AppSession): void {
  if (typeof window === 'undefined' || !cloudUid) return;
  try {
    window.localStorage.setItem(
      APP_SESSION_STORAGE_KEY,
      JSON.stringify({ cloudUid, session })
    );
  } catch {
    // Ignore storage errors
  }
}

function loadStoredAppSession(cloudUid: string): AppSession | null {
  if (typeof window === 'undefined' || !cloudUid) return null;
  try {
    const raw = window.localStorage.getItem(APP_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cloudUid?: string; session?: AppSession };
    if (parsed?.cloudUid === cloudUid && parsed.session?.targetId && parsed.session?.userType) {
      return parsed.session;
    }
    return null;
  } catch {
    return null;
  }
}

function clearStoredAppSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(APP_SESSION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function saveCachedSelfEmployee(cloudUid: string, emp: Employee): void {
  if (typeof window === 'undefined' || !cloudUid) return;
  try {
    window.localStorage.setItem(`powercrm_self_emp_${cloudUid}`, JSON.stringify(emp));
  } catch {
    // Ignore
  }
}

function loadCachedSelfEmployee(cloudUid: string): Employee | null {
  if (typeof window === 'undefined' || !cloudUid) return null;
  try {
    const raw = window.localStorage.getItem(`powercrm_self_emp_${cloudUid}`);
    return raw ? (JSON.parse(raw) as Employee) : null;
  } catch {
    return null;
  }
}

function loadOfflineMobileBoot(): {
  cloudUid: string;
  session: AppSession;
  employee: Employee;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(APP_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cloudUid?: string; session?: AppSession };
    if (!parsed?.cloudUid || !parsed?.session || parsed.session.userType !== 'employee') {
      return null;
    }
    const emp = loadCachedSelfEmployee(parsed.cloudUid);
    if (!emp || emp.status === 'Terminated') return null;
    return {
      cloudUid: parsed.cloudUid,
      session: parsed.session,
      employee: emp,
    };
  } catch {
    return null;
  }
}

const HR_MOBILE_CONFIG_CACHE_KEY = 'powercrm_hr_mobile_config_v1';
const COMPANY_PROFILE_CACHE_KEY = 'powercrm_company_profile_v1';

function saveCachedHrMobileConfig(cfg: HrMobileConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HR_MOBILE_CONFIG_CACHE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
}

function loadCachedHrMobileConfig(): HrMobileConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(HR_MOBILE_CONFIG_CACHE_KEY);
    return raw ? (JSON.parse(raw) as HrMobileConfig) : null;
  } catch {
    return null;
  }
}

function saveCachedCompanyProfile(prof: CompanyProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COMPANY_PROFILE_CACHE_KEY, JSON.stringify(prof));
  } catch {
    // Ignore
  }
}

function loadCachedCompanyProfile(): CompanyProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COMPANY_PROFILE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as CompanyProfile) : null;
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

function AppContent() {
  const initialOfflineMobileBoot = useMemo(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return loadOfflineMobileBoot();
    }
    return null;
  }, []);

  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [offlineFallbackUid, setOfflineFallbackUid] = useState<string | null>(
    () => initialOfflineMobileBoot?.cloudUid || null
  );
  const [authReady, setAuthReady] = useState<boolean>(
    () => Boolean(auth.currentUser || initialOfflineMobileBoot)
  );
  const [bootingWorkspace, setBootingWorkspace] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const navSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    try {
      const saved = window.sessionStorage.getItem(ACTIVE_MODULE_STORAGE_KEY) as ModuleKey | null;
      return saved || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [rbacInitialTab, setRbacInitialTab] = useState<'users_rights' | 'company_profile' | 'activity'>('users_rights');
  const [previewRoleId, setPreviewRoleId] = useState<string>('');

  // Application-level Login & Initial Admin Setup states
  const [appSession, setAppSession] = useState<AppSession | null>(
    () => initialOfflineMobileBoot?.session || null
  );
  const [cloudGateStatus, setCloudGateStatus] = useState<
    | 'checking'
    | 'needs_admin_setup'
    | 'needs_app_login'
    | 'ready'
    | 'unauthorized_cloud'
    | 'disabled_account'
    | 'unlinked_mobile'
  >(() => (initialOfflineMobileBoot ? 'ready' : 'checking'));
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [setupName, setSetupName] = useState('');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [settingUpAdmin, setSettingUpAdmin] = useState(false);
  const setupInProgressRef = useRef(false);

  // Admin marker & workspace meta
  const [isAdminAccount, setIsAdminAccount] = useState(false);
  const [authBootstrap, setAuthBootstrap] = useState<AuthBootstrapMeta | null>(null);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null>(() => loadCachedCompanyProfile());

  // Self-service Change Password modal
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showPwdFields, setShowPwdFields] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  // Cloud Owner Super Admin Recovery (reset demoted logon or create new Super Admin)
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<'reset' | 'create'>('reset');
  const [recResetUsername, setRecResetUsername] = useState('');
  const [recResetNewPwd, setRecResetNewPwd] = useState('');
  const [recCreateName, setRecCreateName] = useState('');
  const [recCreateUsername, setRecCreateUsername] = useState('');
  const [recCreateEmail, setRecCreateEmail] = useState('');
  const [recCreatePwd, setRecCreatePwd] = useState('');
  const [recShowPwd, setRecShowPwd] = useState(false);
  const [recBusy, setRecBusy] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);

  // Live Firestore collections
  const [roles, setRoles] = useState<Role[]>([]);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [serviceItems, setServiceItems] = useState<ServiceItem[]>([]);
  const [projectDefinitions, setProjectDefinitions] = useState<ProjectDefinition[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [bankAccounts, setBankAccounts] = useState<CompanyBankAccount[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [reminderLogs, setReminderLogs] = useState<ReminderLog[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<AttendanceLog[]>([]);
  const [loans, setLoans] = useState<EmployeeLoan[]>([]);
  const [payrolls, setPayrolls] = useState<PayrollRun[]>([]);
  const [hrLetters, setHrLetters] = useState<HrLetter[]>([]);
  const [hrLetterConfig, setHrLetterConfig] = useState<HrLetterConfig | null>(null);
  const [hrLetterNextSeq, setHrLetterNextSeq] = useState<number>(1);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveAssignments, setLeaveAssignments] = useState<LeaveAssignment[]>([]);
  const [employeeLeaves, setEmployeeLeaves] = useState<EmployeeLeave[]>([]);
  const [employeeClaims, setEmployeeClaims] = useState<EmployeeClaim[]>([]);
  const [hrMobileConfig, setHrMobileConfig] = useState<HrMobileConfig | null>(() => loadCachedHrMobileConfig());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [proposalDrafts, setProposalDrafts] = useState<ProposalDraftTemplate[]>([]);
  const [agreements, setAgreements] = useState<Agreement[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [metaStatus, setMetaStatus] = useState<MetaChannelStatusResponse | null>(null);
  const metaSyncInFlightRef = useRef(false);
  const [editingInvoiceIdToOpen, setEditingInvoiceIdToOpen] = useState<string | null>(null);
  const [lastAutoScheduleInfo, setLastAutoScheduleInfo] = useState<AutoScheduleRunInfo | null>(null);
  const autoSubRunLockRef = useRef(false);
  const decInvoiceSyncLockRef = useRef(false);

  // Live To-Do & Invoice Due Date Notifications
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const notifDrawerRef = useRef<HTMLDivElement | null>(null);
  const [liveClockTick, setLiveClockTick] = useState<number>(() => Date.now());
  const announcedKeysRef = useRef<Set<string>>(new Set());
  const [bannerAlert, setBannerAlert] = useState<{
    title: string;
    message: string;
    tone: 'info' | 'warning' | 'danger';
    todo?: TodoItem;
    actionModule?: ModuleKey;
  } | null>(null);

  const isMobileUrl =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'mobile';
  const [loginModeTab, setLoginModeTab] = useState<'employee_direct' | 'workspace_google'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'mobile'
      ? 'employee_direct'
      : 'workspace_google'
  );
  const [sessionMode, setSessionMode] = useState<
    'resolving' | 'erp' | 'employee_mobile' | 'unlinked_mobile' | 'disabled_account'
  >(() => (initialOfflineMobileBoot ? 'employee_mobile' : 'resolving'));
  const [mobilePreviewEmpId, setMobilePreviewEmpId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return window.sessionStorage.getItem(MOBILE_PREVIEW_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [selfEmployee, setSelfEmployee] = useState<Employee | null>(
    () => initialOfflineMobileBoot?.employee || null
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(ACTIVE_MODULE_STORAGE_KEY, activeModule);
    } catch {
      // Ignore
    }
  }, [activeModule]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (mobilePreviewEmpId) {
        window.sessionStorage.setItem(MOBILE_PREVIEW_STORAGE_KEY, mobilePreviewEmpId);
      } else {
        window.sessionStorage.removeItem(MOBILE_PREVIEW_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
  }, [mobilePreviewEmpId]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (companyProfile?.companyName) {
      document.title = isMobileUrl
        ? `${companyProfile.companyName} · PowerSoft360-CRM Mobile`
        : `${companyProfile.companyName} — PowerSoft360-CRM`;
    } else {
      document.title = isMobileUrl ? 'PowerSoft360-CRM Mobile' : 'PowerSoft360-CRM — ERP & HR';
    }
  }, [companyProfile?.companyName, isMobileUrl]);

  const resolveCloudConnection = useCallback(
    async (nextUser: User) => {
      const emailLower = (nextUser.email || '').trim().toLowerCase();
      const isDirectAppAuthUser = emailLower.endsWith(`@${APP_AUTH_DOMAIN}`);
      const directUsername = isDirectAppAuthUser
        ? normalizeAppUsername(formatDisplayUsername(emailLower))
        : '';
      const isBrowserOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const cachedEmp = loadCachedSelfEmployee(nextUser.uid);
      const cachedSession = loadStoredAppSession(nextUser.uid);

      setAuthError(null);

      // Instant boot path for already-signed-in mobile employees (offline OR flaky cellular)
      if (
        cachedEmp &&
        cachedEmp.status !== 'Terminated' &&
        (isDirectAppAuthUser || isMobileUrl || cachedSession?.userType === 'employee')
      ) {
        setSelfEmployee(cachedEmp);
        setIsAdminAccount(false);
        setCompanyProfile((prev) => prev || loadCachedCompanyProfile());
        setHrMobileConfig((prev) => prev || loadCachedHrMobileConfig());

        const restoredSession: AppSession =
          cachedSession && cachedSession.userType === 'employee'
            ? cachedSession
            : {
                credentialId:
                  appCredentialDocId(directUsername) || cachedEmp.mobileAuthUid || cachedEmp.id,
                username: directUsername || cachedEmp.mobileUsername || emailLower,
                userType: 'employee',
                targetId: cachedEmp.id,
                displayName: cachedEmp.fullName,
                department: cachedEmp.department,
              };
        setAppSession(restoredSession);
        saveStoredAppSession(nextUser.uid, restoredSession);
        setLoginPassword('');
        setCloudGateStatus('ready');
        setSessionMode('employee_mobile');
        return;
      }

      setCloudGateStatus('checking');
      const netTimeoutMs = isBrowserOffline ? 300 : 3500;

      try {
        const lookupEmployeeByAuthIdentity = async (rawEmail: string): Promise<Employee | null> => {
          if (isBrowserOffline) return null;
          if (isDirectAppAuthUser && directUsername) {
            try {
              const snap = await withTimeout(
                getDocs(
                  query(
                    collection(db, 'employees'),
                    where('mobileLoginEnabled', '==', true),
                    where('mobileUsername', '==', directUsername)
                  )
                ),
                netTimeoutMs,
                null
              );
              if (snap && !snap.empty) {
                const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee));
                return docs.find((d) => d.status !== 'Terminated') || docs[0];
              }
            } catch {
              // Fallback to email matching below
            }
          }

          const candidates = Array.from(
            new Set([rawEmail.trim().toLowerCase(), rawEmail.trim()].filter(Boolean))
          );
          for (const candidate of candidates) {
            for (const field of ['mobileLoginEmail', 'email'] as const) {
              try {
                const snap = await withTimeout(
                  getDocs(
                    query(
                      collection(db, 'employees'),
                      where('mobileLoginEnabled', '==', true),
                      where(field, '==', candidate)
                    )
                  ),
                  netTimeoutMs,
                  null
                );
                if (snap && !snap.empty) {
                  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee));
                  return docs.find((d) => d.status !== 'Terminated') || docs[0];
                }
              } catch {
                // Try next field / candidate
              }
            }
          }
          return null;
        };

        const [adminSnap, bootstrapSnap, staffSnap, companySnap] = isBrowserOffline
          ? [null, null, null, null]
          : await withTimeout(
              Promise.all([
                getDoc(doc(db, 'admins', nextUser.uid)).catch(() => null),
                getDoc(doc(db, 'systemMeta', 'authBootstrap')).catch(() => null),
                getDoc(doc(db, 'staffUsers', nextUser.uid)).catch(() => null),
                getDoc(doc(db, 'companyProfile', 'default')).catch(() => null),
              ]),
              netTimeoutMs,
              [null, null, null, null]
            );

        if (companySnap && companySnap.exists()) {
          const prof = { id: companySnap.id, ...companySnap.data() } as CompanyProfile;
          setCompanyProfile(prof);
          saveCachedCompanyProfile(prof);
          saveCompanyBranding(companyProfileToBranding(prof));
        }

        const bootstrapData =
          bootstrapSnap && bootstrapSnap.exists()
            ? ({ id: bootstrapSnap.id, ...bootstrapSnap.data() } as AuthBootstrapMeta)
            : null;
        setAuthBootstrap(bootstrapData);

        if (isDirectAppAuthUser) {
          const directEmp =
            (await lookupEmployeeByAuthIdentity(nextUser.email || emailLower)) ||
            cachedEmp;
          setSelfEmployee(directEmp);
          setIsAdminAccount(false);

          if (directEmp && directEmp.status !== 'Terminated') {
            saveCachedSelfEmployee(nextUser.uid, directEmp);
            const restoredSession: AppSession = {
              credentialId:
                appCredentialDocId(directUsername) || directEmp.mobileAuthUid || directEmp.id,
              username: directUsername,
              userType: 'employee',
              targetId: directEmp.id,
              displayName: directEmp.fullName,
              department: directEmp.department,
            };
            setAppSession(restoredSession);
            saveStoredAppSession(nextUser.uid, restoredSession);
            setLoginPassword('');
            setCloudGateStatus('ready');
            setSessionMode('employee_mobile');
            return;
          }

          if (directEmp && directEmp.status === 'Terminated') {
            setCloudGateStatus('disabled_account');
            setSessionMode('disabled_account');
            return;
          }

          setCloudGateStatus('unlinked_mobile');
          setSessionMode('unlinked_mobile');
          return;
        }

        const isLegacyAdmin = emailLower === 'mahmoodahmad786@gmail.com';
        const isAdminUser =
          isLegacyAdmin ||
          Boolean(adminSnap && adminSnap.exists()) ||
          bootstrapData?.adminUid === nextUser.uid;
        setIsAdminAccount(isAdminUser);

        const hasActiveStaffRecord = Boolean(
          staffSnap && staffSnap.exists() && String(staffSnap.data()?.status || 'active') === 'active'
        );
        const hasCloudWorkspaceAccess = isAdminUser || hasActiveStaffRecord;

        if (!bootstrapData) {
          if (isMobileUrl) {
            const earlyEmp =
              (emailLower ? await lookupEmployeeByAuthIdentity(nextUser.email || emailLower) : null) ||
              cachedEmp;
            if (earlyEmp && earlyEmp.status !== 'Terminated') {
              saveCachedSelfEmployee(nextUser.uid, earlyEmp);
              setSelfEmployee(earlyEmp);
              setCloudGateStatus('ready');
              setSessionMode('employee_mobile');
              return;
            }
            setCloudGateStatus('unlinked_mobile');
            setSessionMode('unlinked_mobile');
            return;
          }
          if (cachedSession && cachedSession.userType !== 'employee' && isAdminUser) {
            setSelfEmployee(null);
            setAppSession(cachedSession);
            setCloudGateStatus('ready');
            setSessionMode('erp');
            return;
          }
          setSetupName((prev) => prev || nextUser.displayName || '');
          setSetupEmail((prev) => prev || nextUser.email || '');
          setCloudGateStatus('needs_admin_setup');
          setSessionMode('resolving');
          return;
        }

        if (hasCloudWorkspaceAccess) {
          if (isAdminUser && !isBrowserOffline) {
            await withTimeout(ensureUserAccessInitialized(nextUser), 2500, undefined);
          }

          if (cachedSession) {
            if (cachedSession.userType === 'employee') {
              const empSnap = isBrowserOffline
                ? null
                : await withTimeout(
                    getDoc(doc(db, 'employees', cachedSession.targetId)).catch(() => null),
                    netTimeoutMs,
                    null
                  );
              const emp =
                empSnap && empSnap.exists()
                  ? ({ id: empSnap.id, ...empSnap.data() } as Employee)
                  : cachedEmp;
              if (emp && emp.status !== 'Terminated' && emp.mobileLoginEnabled) {
                saveCachedSelfEmployee(nextUser.uid, emp);
                setSelfEmployee(emp);
                setAppSession(cachedSession);
                setCloudGateStatus('ready');
                setSessionMode('employee_mobile');
                return;
              }
              if (emp && (emp.status === 'Terminated' || !emp.mobileLoginEnabled)) {
                clearStoredAppSession();
              }
            } else {
              const savedStaffSnap = isBrowserOffline
                ? null
                : await withTimeout(
                    getDoc(doc(db, 'staffUsers', cachedSession.targetId)).catch(() => null),
                    netTimeoutMs,
                    null
                  );
              if (!savedStaffSnap || !savedStaffSnap.exists() || savedStaffSnap.data()?.status !== 'suspended') {
                setSelfEmployee(null);
                setAppSession(cachedSession);
                setCloudGateStatus('ready');
                setSessionMode('erp');
                return;
              }
              clearStoredAppSession();
            }
          }

          setCloudGateStatus('needs_app_login');
          setSessionMode('resolving');
          return;
        }

        // Personal Google account fallback when matched to an Employee profile
        const matchedEmp =
          (emailLower ? await lookupEmployeeByAuthIdentity(nextUser.email || emailLower) : null) ||
          cachedEmp;
        setSelfEmployee(matchedEmp);

        if (matchedEmp && matchedEmp.status !== 'Terminated') {
          saveCachedSelfEmployee(nextUser.uid, matchedEmp);
          setCloudGateStatus('ready');
          setSessionMode('employee_mobile');
          return;
        }

        if (isMobileUrl) {
          setCloudGateStatus('unlinked_mobile');
          setSessionMode('unlinked_mobile');
          return;
        }

        if (staffSnap && staffSnap.exists() && staffSnap.data()?.status === 'suspended') {
          setCloudGateStatus('disabled_account');
          setSessionMode('disabled_account');
          return;
        }

        setCloudGateStatus('unauthorized_cloud');
        setSessionMode('resolving');
      } catch (err) {
        if (cachedEmp && cachedEmp.status !== 'Terminated') {
          setSelfEmployee(cachedEmp);
          setCloudGateStatus('ready');
          setSessionMode('employee_mobile');
          return;
        }
        setAuthError(mapAuthErrorMessage(err));
        setCloudGateStatus(isDirectAppAuthUser ? 'unlinked_mobile' : 'unauthorized_cloud');
      }
    },
    [isMobileUrl]
  );

  useEffect(() => {
    testConnection();
    let cancelled = false;
    let authEventReceived = false;

    // Never trap offline/flaky mobile boots on "Initializing workspace..." if cached employee session exists
    const offlineAuthSafetyTimer = window.setTimeout(() => {
      if (cancelled || authEventReceived) return;
      const fallbackBoot = loadOfflineMobileBoot();
      if (fallbackBoot) {
        setOfflineFallbackUid(fallbackBoot.cloudUid);
        setAppSession(fallbackBoot.session);
        setSelfEmployee(fallbackBoot.employee);
        setCompanyProfile((prev) => prev || loadCachedCompanyProfile());
        setHrMobileConfig((prev) => prev || loadCachedHrMobileConfig());
        setCloudGateStatus('ready');
        setSessionMode('employee_mobile');
        setAuthReady(true);
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setAuthReady(true);
      }
    }, 900);

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (cancelled) return;
      authEventReceived = true;
      window.clearTimeout(offlineAuthSafetyTimer);

      if (!nextUser) {
        const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
        const offlineBootStillValid = isOfflineNow ? loadOfflineMobileBoot() : null;
        if (offlineBootStillValid) {
          setOfflineFallbackUid(offlineBootStillValid.cloudUid);
          setAppSession(offlineBootStillValid.session);
          setSelfEmployee(offlineBootStillValid.employee);
          setCompanyProfile((prev) => prev || loadCachedCompanyProfile());
          setHrMobileConfig((prev) => prev || loadCachedHrMobileConfig());
          setCloudGateStatus('ready');
          setSessionMode('employee_mobile');
          setAuthReady(true);
          return;
        }

        setUser(null);
        setOfflineFallbackUid(null);
        setAuthReady(true);
        clearStoredAppSession();
        setAppSession(null);
        setCloudGateStatus('checking');
        setSessionMode('resolving');
        setSelfEmployee(null);
        setMobilePreviewEmpId(null);
        setIsAdminAccount(false);
        setAuthBootstrap(null);
        setCompanyProfile(null);
        return;
      }

      setOfflineFallbackUid(null);
      setUser(nextUser);
      setAuthReady(true);

      if (setupInProgressRef.current) {
        return;
      }

      await resolveCloudConnection(nextUser);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(offlineAuthSafetyTimer);
      unsub();
    };
  }, [resolveCloudConnection]);

  // Attach real-time Firestore listeners once cloud connection + app session are unlocked
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      cloudGateStatus !== 'ready' ||
      sessionMode === 'resolving' ||
      sessionMode === 'unlinked_mobile' ||
      sessionMode === 'disabled_account'
    ) {
      return;
    }

    const emailLower = (user.email || '').trim().toLowerCase();

    const companyProfileUnsub = onSnapshot(
      doc(db, 'companyProfile', 'default'),
      (snap) => {
        if (snap.exists()) {
          const prof = { id: snap.id, ...snap.data() } as CompanyProfile;
          setCompanyProfile(prof);
          saveCachedCompanyProfile(prof);
          saveCompanyBranding(companyProfileToBranding(prof));
        } else {
          setCompanyProfile(null);
        }
      },
      () => {
        // Non-fatal if companyProfile/default hasn't been initialized yet
      }
    );

    if (sessionMode === 'employee_mobile') {
      const bindScoped = <T,>(
        q: ReturnType<typeof query> | ReturnType<typeof collection>,
        setter: React.Dispatch<React.SetStateAction<T[]>>,
        label: string
      ) =>
        onSnapshot(
          q,
          (snap) => {
            setter(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as T)));
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, label);
          }
        );

      const useAppEmpScope = Boolean(selfEmployee?.id);
      const scopeField = useAppEmpScope ? 'employeeId' : 'employeeEmail';
      const scopeValue = useAppEmpScope ? selfEmployee!.id : emailLower;

      const empListener = selfEmployee?.id
        ? onSnapshot(
            doc(db, 'employees', selfEmployee.id),
            (snap) => {
              if (snap.exists()) {
                const emp = { id: snap.id, ...snap.data() } as Employee;
                setEmployees([emp]);
                setSelfEmployee(emp);
                if (emp.status === 'Terminated' || !emp.mobileLoginEnabled) {
                  setCloudGateStatus('disabled_account');
                  setSessionMode('disabled_account');
                } else {
                  saveCachedSelfEmployee(user.uid, emp);
                }
              }
            },
            (err) => handleFirestoreError(err, OperationType.GET, `employees/${selfEmployee.id}`)
          )
        : onSnapshot(
            query(
              collection(db, 'employees'),
              where('mobileLoginEnabled', '==', true),
              where('mobileLoginEmail', '==', emailLower)
            ),
            (snap) => {
              const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee));
              setEmployees(list);
              if (list[0]) {
                setSelfEmployee(list[0]);
                saveCachedSelfEmployee(user.uid, list[0]);
              }
            },
            (err) => handleFirestoreError(err, OperationType.LIST, 'employees-self')
          );

      const unsubs = [
        companyProfileUnsub,
        empListener,
        bindScoped<AttendanceLog>(
          query(collection(db, 'attendance'), where(scopeField, '==', scopeValue)),
          setAttendance,
          'attendance-self'
        ),
        bindScoped<PayrollRun>(
          query(collection(db, 'payrolls'), where(scopeField, '==', scopeValue)),
          setPayrolls,
          'payrolls-self'
        ),
        bindScoped<EmployeeLoan>(
          query(collection(db, 'employeeLoans'), where(scopeField, '==', scopeValue)),
          setLoans,
          'loans-self'
        ),
        bindScoped<LeaveAssignment>(
          query(collection(db, 'leaveAssignments'), where(scopeField, '==', scopeValue)),
          setLeaveAssignments,
          'leaveAssignments-self'
        ),
        bindScoped<EmployeeLeave>(
          query(collection(db, 'employeeLeaves'), where(scopeField, '==', scopeValue)),
          setEmployeeLeaves,
          'employeeLeaves-self'
        ),
        bindScoped<EmployeeClaim>(
          query(collection(db, 'employeeClaims'), where(scopeField, '==', scopeValue)),
          setEmployeeClaims,
          'employeeClaims-self'
        ),
        bindScoped<LeaveType>(
          query(collection(db, 'leaveTypes'), where('status', '==', 'Active')),
          setLeaveTypes,
          'leaveTypes-active'
        ),
        ...(selfEmployee?.id
          ? [
              bindScoped<TodoItem>(
                query(collection(db, 'todos'), where('assignedEmployeeId', '==', selfEmployee.id)),
                setTodos,
                'todos-self'
              ),
            ]
          : []),
        onSnapshot(
          doc(db, 'hrMobileConfig', 'default'),
          (snap) => {
            if (snap.exists()) {
              const cfg = { id: snap.id, ...snap.data() } as HrMobileConfig;
              setHrMobileConfig(cfg);
              saveCachedHrMobileConfig(cfg);
            } else {
              setHrMobileConfig(null);
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, 'hrMobileConfig/default')
        ),
      ];
      return () => unsubs.forEach((u) => u());
    }

    const buildQuery = (colName: string) => collection(db, colName);

    const bind = <T,>(colName: string, setter: React.Dispatch<React.SetStateAction<T[]>>) =>
      onSnapshot(
        buildQuery(colName),
        (snap) => {
          setter(snap.docs.map((d) => ({ id: d.id, ...d.data() } as T)));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      );

    const unsubs = [
      companyProfileUnsub,
      bind<Role>('roles', setRoles),
      bind<StaffUser>('staffUsers', setStaffUsers),
      bind<ServiceItem>('serviceItems', setServiceItems),
      bind<ProjectDefinition>('projectDefinitions', setProjectDefinitions),
      bind<Project>('projects', setProjects),
      bind<Milestone>('milestones', setMilestones),
      bind<Allocation>('allocations', setAllocations),
      bind<Subscription>('subscriptions', setSubscriptions),
      bind<Invoice>('invoices', setInvoices),
      bind<CompanyBankAccount>('bankAccounts', setBankAccounts),
      bind<Payment>('payments', setPayments),
      bind<ReminderLog>('reminderLogs', setReminderLogs),
      bind<Account>('accounts', setAccounts),
      bind<JournalEntry>('journalEntries', setJournalEntries),
      bind<Employee>('employees', setEmployees),
      bind<AttendanceLog>('attendance', setAttendance),
      bind<EmployeeLoan>('employeeLoans', setLoans),
      bind<PayrollRun>('payrolls', setPayrolls),
      bind<HrLetter>('hrLetters', setHrLetters),
      bind<LeaveType>('leaveTypes', setLeaveTypes),
      bind<LeaveAssignment>('leaveAssignments', setLeaveAssignments),
      bind<EmployeeLeave>('employeeLeaves', setEmployeeLeaves),
      bind<EmployeeClaim>('employeeClaims', setEmployeeClaims),
      bind<AuditLog>('auditLogs', setAuditLogs),
      bind<Proposal>('proposals', setProposals),
      bind<ProposalDraftTemplate>('proposalDrafts', setProposalDrafts),
      bind<Agreement>('agreements', setAgreements),
      bind<TodoItem>('todos', setTodos),
      bind<ChatConversation>('conversations', setConversations),
      onSnapshot(
        doc(db, 'hrMobileConfig', 'default'),
        (snap) => {
          if (snap.exists()) {
            const cfg = { id: snap.id, ...snap.data() } as HrMobileConfig;
            setHrMobileConfig(cfg);
            saveCachedHrMobileConfig(cfg);
          } else {
            setHrMobileConfig(null);
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'hrMobileConfig/default');
        }
      ),
      onSnapshot(
        doc(db, 'hrLetterConfig', 'default'),
        (snap) => {
          setHrLetterConfig(
            snap.exists() ? ({ id: snap.id, ...snap.data() } as HrLetterConfig) : null
          );
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'hrLetterConfig/default');
        }
      ),
      onSnapshot(
        doc(db, 'hrLetterCounters', 'default'),
        (snap) => {
          if (snap.exists()) {
            const val = Number(snap.data().nextNumber);
            setHrLetterNextSeq(!Number.isNaN(val) && val >= 1 ? val : 1);
          } else {
            setHrLetterNextSeq(1);
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'hrLetterCounters/default');
        }
      ),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, cloudGateStatus, sessionMode, appSession?.userType, selfEmployee?.id]);

  // Unified Customer-in-Chart-of-Accounts derivation (Level 3, subType === 'Customer')
  const customers = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 3 && a.subType === 'Customer')
        .map(accountToCustomer),
    [accounts]
  );

  const currentStaffProfile = useMemo(() => {
    if (appSession?.userType === 'staff') {
      return (
        staffUsers.find(
          (u) =>
            u.id === appSession.targetId ||
            u.uid === appSession.targetId ||
            (u.username && u.username === appSession.username)
        ) || null
      );
    }
    return staffUsers.find((u) => u.uid === user?.uid) || null;
  }, [staffUsers, user?.uid, appSession]);

  const activeUsername = useMemo(() => {
    if (appSession?.username) return appSession.username;
    if (currentStaffProfile?.username) return currentStaffProfile.username;
    if (authBootstrap?.adminUsername && isAdminAccount) return authBootstrap.adminUsername;
    return formatDisplayUsername(user?.email);
  }, [appSession?.username, currentStaffProfile?.username, authBootstrap?.adminUsername, isAdminAccount, user?.email]);

  useEffect(() => {
    if (!user || cloudGateStatus !== 'ready' || sessionMode === 'employee_mobile') {
      registerCompanyBrandingSaver(null);
      return;
    }
    const saverName =
      currentStaffProfile?.displayName ||
      appSession?.displayName ||
      user.displayName ||
      activeUsername ||
      'Administrator';
    registerCompanyBrandingSaver(async (nextBranding) => {
      await saveCompanyProfile(
        user.uid,
        saverName,
        {
          companyName: nextBranding.companyName || companyProfile?.companyName || 'POWERSOFT360',
          legalName: companyProfile?.legalName || nextBranding.companyName || '',
          tagline: nextBranding.tagline ?? '',
          registrationNo: companyProfile?.registrationNo || '',
          taxId: nextBranding.taxId ?? companyProfile?.taxId ?? '',
          addressLine1: nextBranding.addressLine1 || companyProfile?.addressLine1 || 'Office Address',
          addressLine2: nextBranding.addressLine2 ?? '',
          addressLine3: nextBranding.addressLine3 ?? '',
          city: companyProfile?.city || '',
          country: companyProfile?.country || 'Pakistan',
          phone: nextBranding.phone || companyProfile?.phone || '-',
          email: nextBranding.email ?? '',
          letterEmail: nextBranding.letterEmail ?? companyProfile?.letterEmail ?? '',
          website: nextBranding.website ?? '',
          defaultCurrency: companyProfile?.defaultCurrency || 'PKR',
          defaultSignerName: companyProfile?.defaultSignerName || '',
          defaultSignerTitle: companyProfile?.defaultSignerTitle || '',
          logoDataUrl: nextBranding.logoDataUrl ?? '',
        },
        companyProfile
      );
    });
    return () => registerCompanyBrandingSaver(null);
  }, [
    user,
    cloudGateStatus,
    sessionMode,
    companyProfile,
    currentStaffProfile?.displayName,
    appSession?.displayName,
    activeUsername,
  ]);

  const isActualSuperAdmin = useMemo(() => {
    if (appSession?.userType === 'staff') {
      const effectiveRoleId = currentStaffProfile?.roleId || appSession.roleId;
      return effectiveRoleId === 'role_super_admin';
    }
    return (
      isAdminAccount ||
      currentStaffProfile?.roleId === 'role_super_admin' ||
      (Boolean(authBootstrap?.adminUid) && authBootstrap?.adminUid === user?.uid)
    );
  }, [appSession, currentStaffProfile?.roleId, isAdminAccount, authBootstrap?.adminUid, user?.uid]);

  const effectiveRole = useMemo(() => {
    if (previewRoleId) {
      return roles.find((r) => r.id === previewRoleId) || DEFAULT_ROLES.find((r) => r.id === previewRoleId);
    }
    const assignedRoleId = currentStaffProfile?.roleId || appSession?.roleId;
    if (assignedRoleId) {
      return (
        roles.find((r) => r.id === assignedRoleId) ||
        DEFAULT_ROLES.find((r) => r.id === assignedRoleId)
      );
    }
    if (isActualSuperAdmin) {
      return roles.find((r) => r.id === 'role_super_admin') || DEFAULT_ROLES[0];
    }
    return roles.find((r) => r.id === 'role_staff') || DEFAULT_ROLES[4];
  }, [previewRoleId, currentStaffProfile?.roleId, appSession?.roleId, roles, isActualSuperAdmin]);

  const getModulePerms = (mod: ModuleKey): ModulePermissions => {
    if (!previewRoleId && isActualSuperAdmin) {
      return effectiveRole?.permissions?.[mod] || FULL_PERMS;
    }
    if (effectiveRole?.permissions?.[mod]) {
      return effectiveRole.permissions[mod];
    }
    if (mod === 'cash_book' || mod === 'bank_book' || mod === 'journal_entries') {
      if (effectiveRole?.permissions?.accounting) {
        return effectiveRole.permissions.accounting;
      }
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.[mod];
      if (defaultRolePerms) return defaultRolePerms;
    }
    if (mod === 'unpost') {
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.unpost;
      if (defaultRolePerms) return defaultRolePerms;
      if (effectiveRole?.permissions?.accounting?.approve) {
        return effectiveRole.permissions.accounting;
      }
    }
    if (mod === 'proposals') {
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.proposals;
      if (defaultRolePerms) return defaultRolePerms;
      if (effectiveRole?.permissions?.projects) {
        return effectiveRole.permissions.projects;
      }
    }
    if (mod === 'agreements') {
      if (effectiveRole?.permissions?.proposals) {
        return effectiveRole.permissions.proposals;
      }
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.agreements;
      if (defaultRolePerms) return defaultRolePerms;
      if (effectiveRole?.permissions?.projects) {
        return effectiveRole.permissions.projects;
      }
    }
    if (mod === 'todos') {
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.todos;
      if (defaultRolePerms) return defaultRolePerms;
      return { view: true, create: true, edit: true, delete: false, approve: false };
    }
    if (mod === 'inbox') {
      const defaultRolePerms = DEFAULT_ROLES.find((r) => r.id === effectiveRole?.id)?.permissions?.inbox;
      if (defaultRolePerms) return defaultRolePerms;
      return { view: true, create: true, edit: true, delete: false, approve: false };
    }
    return {
      view: mod === 'dashboard',
      create: false,
      edit: false,
      delete: false,
      approve: false,
    };
  };

  const handleUpdateNotifPrefs = useCallback((next: NotificationPrefs) => {
    setNotifPrefs(next);
    saveNotificationPrefs(next);
  }, []);

  const showAlertBanner = useCallback(
    (
      title: string,
      message: string,
      tone: 'info' | 'warning' | 'danger' = 'info',
      options?: { todo?: TodoItem; actionModule?: ModuleKey }
    ) => {
      setBannerAlert({
        title,
        message,
        tone,
        todo: options?.todo,
        actionModule: options?.actionModule,
      });
    },
    []
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveClockTick(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notifDrawerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifDrawerRef.current && !notifDrawerRef.current.contains(e.target as Node)) {
        setNotifDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notifDrawerOpen]);

  const invoiceDueAlerts = useMemo(
    () => computeInvoiceDueAlerts(invoices, notifPrefs, new Date(liveClockTick)),
    [invoices, notifPrefs, liveClockTick]
  );

  const activeInvoiceDueAlerts = useMemo(
    () => invoiceDueAlerts.filter((a) => !a.isDismissedToday),
    [invoiceDueAlerts]
  );

  const triggeredTodoAlerts = useMemo(
    () => computeTriggeredTodoAlerts(todos, new Date(liveClockTick)),
    [todos, liveClockTick]
  );

  const totalNotificationCount = triggeredTodoAlerts.length + activeInvoiceDueAlerts.length;

  useEffect(() => {
    if (cloudGateStatus !== 'ready' || sessionMode !== 'erp' || bootingWorkspace) return;
    const today = todayIso();

    // 1. Check newly due To-Do reminders
    const freshTodo = triggeredTodoAlerts.find(
      (a) => !a.alreadyAcknowledged && !announcedKeysRef.current.has(`todo_${a.todo.id}_${a.triggerIso}`)
    );
    if (freshTodo) {
      const key = `todo_${freshTodo.todo.id}_${freshTodo.triggerIso}`;
      announcedKeysRef.current.add(key);
      if (notifPrefs.soundEnabled) playAlertChime();
      showAlertBanner(
        `Task Reminder: ${freshTodo.todo.title}`,
        `Due ${freshTodo.todo.dueDate}${freshTodo.todo.dueTime ? ` at ${freshTodo.todo.dueTime}` : ''} · Priority: ${freshTodo.todo.priority}`,
        freshTodo.isOverdue || freshTodo.todo.priority === 'Urgent' ? 'danger' : 'warning',
        { todo: freshTodo.todo, actionModule: 'todos' }
      );
      if (notifPrefs.browserPushEnabled) {
        dispatchBrowserNotification(
          `Task Reminder: ${freshTodo.todo.title}`,
          `Due ${freshTodo.todo.dueDate}${freshTodo.todo.dueTime ? ` ${freshTodo.todo.dueTime}` : ''}`,
          key
        );
      }
      markTodoNotified(freshTodo.todo.id).catch(() => {});
      return;
    }

    // 2. Check active Invoice due-date alerts (overdue or due today announced once per day)
    const urgentInvoices = activeInvoiceDueAlerts.filter(
      (a) =>
        (a.bucket === 'overdue' || a.bucket === 'due_today') &&
        !announcedKeysRef.current.has(`inv_${a.invoice.id}_${today}`)
    );
    if (urgentInvoices.length > 0) {
      for (const a of urgentInvoices) {
        announcedKeysRef.current.add(`inv_${a.invoice.id}_${today}`);
      }
      const first = urgentInvoices[0];
      const msg =
        urgentInvoices.length === 1
          ? `${first.invoice.invoiceNumber} (${first.invoice.customerName}) is ${first.label.toLowerCase()} · Balance ${formatCurrency(first.invoice.balanceDue)}.`
          : `${urgentInvoices.length} invoices require attention (including ${first.invoice.invoiceNumber} — ${first.label}).`;
      if (notifPrefs.soundEnabled) playAlertChime();
      showAlertBanner('Invoice Due Date Alert', msg, first.bucket === 'overdue' ? 'danger' : 'warning', {
        actionModule: 'invoicing',
      });
      if (notifPrefs.browserPushEnabled) {
        dispatchBrowserNotification('Invoice Due Date Alert', msg, `inv_due_${today}`);
      }
    }
  }, [
    cloudGateStatus,
    sessionMode,
    bootingWorkspace,
    triggeredTodoAlerts,
    activeInvoiceDueAlerts,
    notifPrefs.soundEnabled,
    notifPrefs.browserPushEnabled,
    showAlertBanner,
  ]);

  useEffect(() => {
    if (cloudGateStatus === 'ready' && user && isActualSuperAdmin) {
      ensureDefaultRolesModulesSynced(user).catch(() => {});
    }
  }, [cloudGateStatus, user, isActualSuperAdmin]);

  // Keep latest conversations & customers in refs for background Meta webhook sync
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const customersRef = useRef(customers);
  customersRef.current = customers;
  const notifPrefsRef = useRef(notifPrefs);
  notifPrefsRef.current = notifPrefs;

  const canSyncInboxWebhooks =
    cloudGateStatus === 'ready' &&
    sessionMode === 'erp' &&
    Boolean(user) &&
    !bootingWorkspace &&
    (getModulePerms('inbox').create || getModulePerms('inbox').edit);

  const refreshMetaStatus = useCallback(async () => {
    if (!user || cloudGateStatus !== 'ready' || sessionMode !== 'erp') return;
    try {
      const status = await fetchMetaChannelStatus();
      setMetaStatus(status);
    } catch {
      // Non-fatal if server Meta endpoints are momentarily unreachable
    }
  }, [user, cloudGateStatus, sessionMode]);

  const syncMetaWebhookQueue = useCallback(async (): Promise<number> => {
    if (!user || !canSyncInboxWebhooks) return 0;
    if (metaSyncInFlightRef.current) return 0;
    metaSyncInFlightRef.current = true;
    try {
      const pending = await fetchPendingMetaWebhookEvents();
      if (pending.length === 0) {
        return 0;
      }

      const res = await ingestMetaWebhookEvents(
        user.uid,
        pending,
        conversationsRef.current,
        customersRef.current
      );

      if (res.ingestedEventIds.length > 0) {
        await acknowledgeMetaWebhookEvents(res.ingestedEventIds);
      }

      if (res.newInboundCount > 0) {
        const title =
          res.newInboundCount === 1 && res.latestContactName
            ? `New Message from ${res.latestContactName}`
            : `${res.newInboundCount} New Social / WhatsApp Messages`;
        const body =
          res.latestPreview || 'New inbound customer message received in Inbox & Social.';
        if (notifPrefsRef.current.soundEnabled) playAlertChime();
        showAlertBanner(title, body, 'info', { actionModule: 'inbox' });
        if (notifPrefsRef.current.browserPushEnabled) {
          dispatchBrowserNotification(title, body, `meta_msg_${Date.now()}`);
        }
      }

      await refreshMetaStatus();
      return res.ingestedEventIds.length;
    } catch {
      return 0;
    } finally {
      metaSyncInFlightRef.current = false;
    }
  }, [user, canSyncInboxWebhooks, showAlertBanner, refreshMetaStatus]);

  useEffect(() => {
    if (!canSyncInboxWebhooks) {
      setMetaStatus(null);
      return;
    }
    refreshMetaStatus();
    syncMetaWebhookQueue();
    const timer = window.setInterval(() => {
      syncMetaWebhookQueue();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [canSyncInboxWebhooks, refreshMetaStatus, syncMetaWebhookQueue]);

  // Background Subscription Auto-Schedule Posting (10-Day Due Date)
  const subscriptionsRef = useRef(subscriptions);
  subscriptionsRef.current = subscriptions;
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const invoicesRef = useRef(invoices);
  invoicesRef.current = invoices;
  const bankAccountsRef = useRef(bankAccounts);
  bankAccountsRef.current = bankAccounts;

  const canRunSubAutoSchedule =
    cloudGateStatus === 'ready' &&
    sessionMode === 'erp' &&
    Boolean(user) &&
    !bootingWorkspace &&
    (isActualSuperAdmin || getModulePerms('subscriptions').create || getModulePerms('subscriptions').approve);

  const runSubscriptionAutoScheduleNow = useCallback(async (): Promise<AutoSchedulePostingSummary> => {
    if (!user || !canRunSubAutoSchedule) {
      return { postedCount: 0, skippedCount: 0, postedInvoices: [] };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { postedCount: 0, skippedCount: 0, postedInvoices: [] };
    }
    if (autoSubRunLockRef.current || accountsRef.current.length === 0) {
      return { postedCount: 0, skippedCount: 0, postedInvoices: [] };
    }
    autoSubRunLockRef.current = true;
    try {
      const summary = await runDueSubscriptionSchedules(
        user.uid,
        subscriptionsRef.current,
        accountsRef.current,
        customersRef.current,
        invoicesRef.current,
        bankAccountsRef.current
      );
      const message =
        summary.postedCount > 0
          ? `Auto-posted ${summary.postedCount} subscription invoice(s) (${summary.postedInvoices
              .map((i) => i.invoiceNumber)
              .join(', ')}) · Due +${SUBSCRIPTION_DUE_DAYS} days.`
          : 'No due auto-renew plans pending.';
      setLastAutoScheduleInfo({
        ranAtIso: new Date().toISOString(),
        postedCount: summary.postedCount,
        message,
      });

      if (summary.postedCount > 0) {
        if (notifPrefsRef.current.soundEnabled) playAlertChime();
        const alertTitle =
          summary.postedCount === 1
            ? `Auto-Schedule Posted: ${summary.postedInvoices[0].invoiceNumber}`
            : `Auto-Schedule Posted ${summary.postedCount} Subscription Invoices`;
        const alertBody =
          summary.postedCount === 1
            ? `${summary.postedInvoices[0].customerName} — ${formatCurrency(
                summary.postedInvoices[0].amount
              )} · Due ${summary.postedInvoices[0].dueDate} (+${SUBSCRIPTION_DUE_DAYS} days).`
            : `Issued & posted to GL (${summary.postedInvoices
                .map((x) => x.invoiceNumber)
                .join(', ')}). Due +${SUBSCRIPTION_DUE_DAYS} days.`;
        showAlertBanner(alertTitle, alertBody, 'info', { actionModule: 'subscriptions' });
        if (notifPrefsRef.current.browserPushEnabled) {
          dispatchBrowserNotification(alertTitle, alertBody, `sub_auto_${Date.now()}`);
        }
      }
      return summary;
    } finally {
      autoSubRunLockRef.current = false;
    }
  }, [user, canRunSubAutoSchedule, showAlertBanner]);

  const hasDueAutoSub = useMemo(() => {
    const today = todayIso();
    return subscriptions.some(
      (s) => s.status === 'Active' && s.autoRenew === true && Boolean(s.nextBillingDate) && s.nextBillingDate <= today
    );
  }, [subscriptions]);

  useEffect(() => {
    if (!canRunSubAutoSchedule || accounts.length === 0) return;
    const settleTimer = window.setTimeout(() => {
      runSubscriptionAutoScheduleNow().catch(() => {});
    }, 1800);
    const intervalTimer = window.setInterval(() => {
      runSubscriptionAutoScheduleNow().catch(() => {});
    }, 60000);
    return () => {
      window.clearTimeout(settleTimer);
      window.clearInterval(intervalTimer);
    };
  }, [canRunSubAutoSchedule, accounts.length, hasDueAutoSub, runSubscriptionAutoScheduleNow]);

  useEffect(() => {
    if (cloudGateStatus !== 'ready' || sessionMode !== 'erp' || bootingWorkspace) return;
    const canSyncDecInvoices = isActualSuperAdmin || getModulePerms('invoicing').edit;
    if (!canSyncDecInvoices || invoices.length === 0) return;

    const storageKey = 'powercrm_dec2026_due10_banks2_v2';
    try {
      if (typeof window !== 'undefined' && window.localStorage.getItem(storageKey)) return;
    } catch {
      // Ignore storage access errors in restricted frames
    }
    if (decInvoiceSyncLockRef.current) return;

    const targetMonthPrefix = '2026-12';
    const targetDueDate = '2026-12-10';
    const activeBankIds = new Set(bankAccounts.filter((b) => b.status === 'Active').map((b) => b.id));
    const expectedBankCount = Math.min(2, activeBankIds.size);
    const hasPendingDecSync = invoices.some((inv) => {
      if (!(inv.issueDate || '').startsWith(targetMonthPrefix)) return false;
      if (inv.dueDate !== targetDueDate) return true;
      if (expectedBankCount > 0) {
        const activeSnapCount = Array.isArray(inv.paymentBankAccounts)
          ? inv.paymentBankAccounts.filter((b) => activeBankIds.has(b.id)).length
          : 0;
        if (!inv.showBankAccounts || activeSnapCount < expectedBankCount) return true;
      }
      return false;
    });
    if (!hasPendingDecSync) {
      try {
        if (typeof window !== 'undefined') window.localStorage.setItem(storageKey, 'noop');
      } catch {
        // Ignore
      }
      return;
    }

    decInvoiceSyncLockRef.current = true;
    syncCurrentMonthInvoicesDueAndBanks(invoices, bankAccounts, targetMonthPrefix, targetDueDate)
      .then((res) => {
        try {
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(storageKey, new Date().toISOString());
          }
        } catch {
          // Ignore
        }
        if (res.updatedCount > 0) {
          showAlertBanner(
            'Dec 2026 Invoices Updated',
            `${res.updatedCount} invoice(s) for Dec 2026 set to Due Date 10 Dec 2026 with Active Bank Accounts attached.`,
            'info',
            { actionModule: 'invoicing' }
          );
        }
      })
      .catch(() => {
        decInvoiceSyncLockRef.current = false;
      });
  }, [
    cloudGateStatus,
    sessionMode,
    bootingWorkspace,
    isActualSuperAdmin,
    invoices,
    bankAccounts,
    showAlertBanner,
  ]);

  const handleEditCompleteInvoice = useCallback((invoiceId: string) => {
    setEditingInvoiceIdToOpen(invoiceId);
    setActiveModule('invoicing');
  }, []);

  const visibleModules = MODULE_LABELS.filter((m) => m.key !== 'agreements')
    .map((m) => (m.key === 'proposals' ? { ...m, label: 'Proposals & Agreements' } : m))
    .filter((m) => {
      if (m.key === 'proposals') {
        return getModulePerms('proposals').view || getModulePerms('agreements').view;
      }
      return getModulePerms(m.key).view;
    });

  const filteredModules = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return visibleModules;
    return visibleModules.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.key.toLowerCase().replace(/_/g, ' ').includes(q)
    );
  }, [visibleModules, navSearch]);

  const handleConnectGoogleWorkspace = async () => {
    setAuthError(null);
    setConnectingGoogle(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(mapAuthErrorMessage(err));
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleDirectEmployeeSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const cleanUsername = normalizeAppUsername(loginIdentifier);
    if (!cleanUsername || cleanUsername.length < 2) {
      setAuthError('Please enter your Employee User ID (e.g. chand.bibi).');
      return;
    }
    if (!loginPassword || loginPassword.length < 6) {
      setAuthError('Please enter your mobile login password (at least 6 characters).');
      return;
    }

    setSigningIn(true);
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
      const loginEmail = resolveAppLoginEmail(cleanUsername);
      await signInWithEmailAndPassword(auth, loginEmail, loginPassword);
      setLoginPassword('');
    } catch (err) {
      setAuthError(mapAuthErrorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleLockSwitchAppUser = () => {
    clearStoredAppSession();
    setAppSession(null);
    setSelfEmployee(null);
    setMobilePreviewEmpId(null);
    setPreviewRoleId('');
    setActiveModule('dashboard');
    setLoginPassword('');
    setAuthError(null);
    setCloudGateStatus('needs_app_login');
    setSessionMode('resolving');
  };

  const handleCredentialSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!user) return;
    if (!loginIdentifier.trim()) {
      setAuthError('Please enter your Application Username / Login ID.');
      return;
    }
    if (!loginPassword) {
      setAuthError('Please enter your application password.');
      return;
    }

    setSigningIn(true);
    try {
      const session = await authenticateAppCredential(loginIdentifier, loginPassword);

      if (session.userType === 'employee') {
        const empSnap = await getDoc(doc(db, 'employees', session.targetId));
        if (!empSnap.exists()) {
          throw new Error('Linked Employee profile no longer exists. Contact HR.');
        }
        const emp = { id: empSnap.id, ...empSnap.data() } as Employee;
        if (emp.status === 'Terminated' || !emp.mobileLoginEnabled) {
          throw new Error('Mobile login is currently disabled for this employee.');
        }
        saveCachedSelfEmployee(user.uid, emp);
        saveStoredAppSession(user.uid, session);
        setSelfEmployee(emp);
        setAppSession(session);
        setLoginPassword('');
        setCloudGateStatus('ready');
        setSessionMode('employee_mobile');
        return;
      }

      // Staff user login
      const staffSnap = await getDoc(doc(db, 'staffUsers', session.targetId)).catch(() => null);
      if (staffSnap && staffSnap.exists() && staffSnap.data()?.status === 'suspended') {
        setCloudGateStatus('disabled_account');
        setSessionMode('disabled_account');
        setLoginPassword('');
        return;
      }

      saveStoredAppSession(user.uid, session);
      setSelfEmployee(null);
      setAppSession(session);
      setLoginPassword('');
      setActiveModule('dashboard');
      setPreviewRoleId('');
      setCloudGateStatus('ready');
      setSessionMode('erp');

      if ((staffSnap?.data()?.roleId || session.roleId) === 'role_super_admin') {
        setBootingWorkspace(true);
        try {
          await ensureDefaultCompanyProfileSeeded(
            user,
            authBootstrap?.workspaceOwnerUid || user.uid
          );
          await seedStarterWorkspaceData(user);
          await ensureDefaultRolesModulesSynced(user);
          await ensureProjectDefinitionsSeeded(user);
          await ensureProposalDraftsSeeded(user);
        } finally {
          setBootingWorkspace(false);
        }
      }
    } catch (err) {
      setAuthError(mapAuthErrorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleInitialAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAuthError(null);
    const cleanName = setupName.trim();
    const cleanUsername = setupUsername.trim().toLowerCase();

    if (!cleanName) {
      setAuthError('Please enter the Administrator Full Name.');
      return;
    }
    if (cleanUsername.length < 2) {
      setAuthError('Admin Username must be at least 2 characters.');
      return;
    }
    if (setupPassword.length < 6) {
      setAuthError('Password must be at least 6 characters long.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setAuthError('Password confirmation does not match.');
      return;
    }

    setSettingUpAdmin(true);
    setupInProgressRef.current = true;
    try {
      const result = await claimFirstWorkspaceAdmin(user, {
        displayName: cleanName,
        username: cleanUsername,
        password: setupPassword,
        contactEmail: setupEmail.trim() || user.email || undefined,
      });

      if (!result) {
        await resolveCloudConnection(user);
        setAuthError(
          'A workspace Administrator already exists. Please sign in with your Application Username & Password.'
        );
        return;
      }

      saveStoredAppSession(user.uid, result.session);
      setAuthBootstrap(result.meta);
      setIsAdminAccount(true);
      setAppSession(result.session);
      setSetupPassword('');
      setSetupConfirm('');
      setCloudGateStatus('ready');
      setSessionMode('erp');

      setBootingWorkspace(true);
      try {
        await ensureDefaultCompanyProfileSeeded(user, result.meta.workspaceOwnerUid);
        await seedStarterWorkspaceData(user);
        await ensureDefaultRolesModulesSynced(user);
        await ensureProjectDefinitionsSeeded(user);
        await ensureProposalDraftsSeeded(user);
      } finally {
        setBootingWorkspace(false);
      }
    } catch (err) {
      setAuthError(mapAuthErrorMessage(err));
    } finally {
      setupInProgressRef.current = false;
      setSettingUpAdmin(false);
    }
  };

  const handleSelfPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (!activeUsername) {
      setPwdError('No active application username found.');
      return;
    }
    if (newPwd.length < 6) {
      setPwdError('New password must be at least 6 characters long.');
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError('New passwords do not match.');
      return;
    }
    setPwdBusy(true);
    try {
      await changeAppCredentialPassword(activeUsername, curPwd, newPwd);
      setPwdSuccess('Your application password has been updated.');
      setCurPwd('');
      setNewPwd('');
      setConfirmPwd('');
      window.setTimeout(() => {
        setPasswordModalOpen(false);
        setPwdSuccess(null);
      }, 1100);
    } catch (err) {
      setPwdError(mapAuthErrorMessage(err));
    } finally {
      setPwdBusy(false);
    }
  };

  const openSuperAdminRecovery = (mode: 'reset' | 'create', defaultUsername?: string) => {
    setRecError(null);
    setRecoveryMode(mode);
    if (defaultUsername !== undefined) {
      setRecResetUsername(defaultUsername);
    } else if (!recResetUsername) {
      setRecResetUsername(
        loginIdentifier || authBootstrap?.adminUsername || activeUsername || ''
      );
    }
    setRecoveryOpen(true);
  };

  const syncWorkspaceAfterSuperAdminSwitch = async () => {
    if (!user) return;
    setBootingWorkspace(true);
    try {
      await ensureDefaultCompanyProfileSeeded(
        user,
        authBootstrap?.workspaceOwnerUid || user.uid
      );
      await seedStarterWorkspaceData(user);
      await ensureDefaultRolesModulesSynced(user);
      await ensureProjectDefinitionsSeeded(user);
      await ensureProposalDraftsSeeded(user);
    } finally {
      setBootingWorkspace(false);
    }
  };

  const handleResetToSuperAdmin = async (
    overrideTargetStaffId?: string,
    overrideUsername?: string
  ) => {
    if (!user || !isAdminAccount) return;
    setRecError(null);
    const targetUsername = (
      overrideUsername ??
      (recResetUsername.trim() ||
        loginIdentifier.trim() ||
        authBootstrap?.adminUsername ||
        activeUsername ||
        '')
    ).trim();

    if (!targetUsername && !overrideTargetStaffId) {
      setRecError('Please enter the Application Username to reset to Super Admin.');
      return;
    }

    setRecBusy(true);
    try {
      const nextSession = await resetStaffUserToSuperAdmin(user, {
        username: targetUsername,
        targetStaffId: overrideTargetStaffId,
        newPassword: overrideTargetStaffId ? undefined : recResetNewPwd,
        workspaceOwnerUid: authBootstrap?.workspaceOwnerUid || user.uid,
      });

      saveStoredAppSession(user.uid, nextSession);
      setSelfEmployee(null);
      setAppSession(nextSession);
      setPreviewRoleId('');
      setLoginPassword('');
      setRecResetNewPwd('');
      setCloudGateStatus('ready');
      setSessionMode('erp');
      setActiveModule('rbac');
      setRecoveryOpen(false);
      showAlertBanner(
        'Super Admin Restored',
        `@${nextSession.username} now has full Super Admin access.`,
        'info',
        { actionModule: 'rbac' }
      );
      await syncWorkspaceAfterSuperAdminSwitch();
    } catch (err) {
      const message = mapAuthErrorMessage(err);
      setRecError(message);
      if (overrideTargetStaffId) {
        openSuperAdminRecovery('reset', targetUsername);
        setRecError(message);
      }
    } finally {
      setRecBusy(false);
    }
  };

  const handleCreateSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdminAccount) return;
    setRecError(null);
    setRecBusy(true);
    try {
      const nextSession = await createNewSuperAdminUser(user, {
        displayName: recCreateName,
        username: recCreateUsername,
        password: recCreatePwd,
        contactEmail: recCreateEmail,
        workspaceOwnerUid: authBootstrap?.workspaceOwnerUid || user.uid,
      });

      saveStoredAppSession(user.uid, nextSession);
      setSelfEmployee(null);
      setAppSession(nextSession);
      setPreviewRoleId('');
      setRecCreateName('');
      setRecCreateUsername('');
      setRecCreateEmail('');
      setRecCreatePwd('');
      setCloudGateStatus('ready');
      setSessionMode('erp');
      setActiveModule('rbac');
      setRecoveryOpen(false);
      showAlertBanner(
        'New Super Admin Created',
        `Created and signed in as @${nextSession.username} (Super Admin).`,
        'info',
        { actionModule: 'rbac' }
      );
      await syncWorkspaceAfterSuperAdminSwitch();
    } catch (err) {
      setRecError(mapAuthErrorMessage(err));
    } finally {
      setRecBusy(false);
    }
  };

  const activeCompanyLogo = companyProfile?.logoDataUrl || DEFAULT_COMPANY_LOGO_URL;
  const logonBrandAlt = companyProfile?.companyName || 'PowerSoft360-CRM';

  const isOfflineMobileFallbackActive =
    !user && Boolean(offlineFallbackUid) && sessionMode === 'employee_mobile' && Boolean(selfEmployee);

  if (!authReady && !isOfflineMobileFallbackActive) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#F8FAFC] dark:bg-slate-950 text-sm text-slate-500">
        <img
          src={APP_ICON_URL}
          alt="PowerSoft360-CRM"
          className="w-14 h-14 rounded-2xl object-contain shadow-sm"
        />
        <span>Initializing workspace...</span>
      </div>
    );
  }

  if (sessionMode === 'employee_mobile' && selfEmployee && (user || offlineFallbackUid)) {
    const mobileSelfTodos = todos.filter(
      (t) =>
        t.assignedEmployeeId === selfEmployee.id ||
        (Boolean(selfEmployee.mobileUsername) && t.assignedToUsername === selfEmployee.mobileUsername)
    );
    const activeMobileUid = user?.uid || offlineFallbackUid || '';
    const isDirectUser =
      (user?.email || '').toLowerCase().endsWith(`@${APP_AUTH_DOMAIN}`) ||
      Boolean(offlineFallbackUid);
    return (
      <EmployeeMobileApp
        uid={activeMobileUid}
        employee={selfEmployee}
        mobileConfig={hrMobileConfig}
        companyProfile={companyProfile}
        attendance={attendance}
        payrolls={payrolls}
        loans={loans}
        leaveTypes={leaveTypes}
        leaveAssignments={leaveAssignments}
        employeeLeaves={employeeLeaves}
        claims={employeeClaims}
        todos={mobileSelfTodos}
        activeUsername={appSession?.username}
        onSignOut={() => {
          if (appSession && !isDirectUser && user) {
            handleLockSwitchAppUser();
          } else {
            clearStoredAppSession();
            setOfflineFallbackUid(null);
            setAppSession(null);
            setSelfEmployee(null);
            setSessionMode('resolving');
            setCloudGateStatus('checking');
            signOut(auth).catch(() => {});
          }
        }}
      />
    );
  }

  if (!user) {
    const showDirectFormFirst = isMobileUrl || loginModeTab === 'employee_direct';
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 sm:p-8 space-y-5 shadow-sm">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2.5 rounded-xl bg-white border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 shadow-2xs">
              <img
                src={APP_ICON_URL}
                alt="PowerSoft360-CRM"
                className="h-9 w-9 rounded-lg object-contain shrink-0"
              />
              <img
                src={activeCompanyLogo}
                alt={logonBrandAlt}
                className="h-8 w-auto max-w-[155px] object-contain"
              />
            </div>
            {isMobileUrl && (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                PowerSoft360-CRM Mobile
              </span>
            )}
          </div>

          {/* Mode Switcher Tabs: Direct Employee User ID vs Workspace Admin Google */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setLoginModeTab('employee_direct');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                showDirectFormFirst
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Employee Login
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setLoginModeTab('workspace_google');
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                !showDirectFormFirst
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              Workspace Admin
            </button>
          </div>

          {authError && (
            <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg leading-relaxed">
              {authError}
            </div>
          )}

          {showDirectFormFirst ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Employee Direct Sign In
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  No Gmail account required. Enter the Employee User ID and Password provided by HR to open your mobile portal.
                </p>
              </div>

              <form onSubmit={handleDirectEmployeeSignIn} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Employee User ID
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    placeholder="e.g. chand.bibi"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your mobile password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full py-2.5 px-4 text-sm font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {signingIn ? 'Signing In...' : 'Sign In as Employee'}
                </button>
              </form>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  type="button"
                  onClick={handleConnectGoogleWorkspace}
                  disabled={connectingGoogle}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
                >
                  {connectingGoogle ? 'Connecting Google...' : 'Have a linked Gmail / Workspace account? Sign in with Google'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-indigo-600 dark:text-indigo-400">
                  <Cloud className="w-3.5 h-3.5" />
                  POWERCRM · ERP &amp; HR WORKSPACE
                </div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Connect Cloud Workspace
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Administrators and office terminals connect with the Workspace Google account, then unlock Staff or Admin sessions with Username &amp; Password. Employees without Gmail can use the <strong>Employee Login</strong> tab above.
                </p>
              </div>

              <button
                type="button"
                onClick={handleConnectGoogleWorkspace}
                disabled={connectingGoogle}
                className="w-full py-3 px-4 text-sm font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                <Cloud className="w-4 h-4" />
                {connectingGoogle ? 'Connecting Google Workspace...' : 'Connect Workspace with Google'}
              </button>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Employees on mobile phones don’t need a Workspace Google account — switch to <strong>Employee Login</strong> to sign in directly with User ID &amp; Password.
              </div>
            </div>
          )}

          <div className="flex items-center justify-center pt-1">
            <PWAInstallButton />
          </div>
        </div>
      </div>
    );
  }

  if (cloudGateStatus === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-sm text-slate-500">
        Verifying cloud workspace connection...
      </div>
    );
  }

  if (cloudGateStatus === 'needs_admin_setup') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-5 shadow-sm">
          <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="inline-flex items-center gap-2.5 rounded-xl bg-white border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 shadow-2xs">
              <img
                src={APP_ICON_URL}
                alt="PowerSoft360-CRM"
                className="h-9 w-9 rounded-lg object-contain shrink-0"
              />
              <img
                src={activeCompanyLogo}
                alt={logonBrandAlt}
                className="h-8 w-auto max-w-[165px] object-contain"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="text-xs font-semibold tracking-wide text-indigo-600 dark:text-indigo-400">
              FIRST-TIME APPLICATION CREDENTIAL SETUP
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Create Initial Super Admin Login
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Cloud connected as <span className="font-medium text-slate-800 dark:text-slate-200">{user.email}</span>. Set your primary Application Username &amp; Password below. Afterward, staff &amp; employees log in with their own application usernames without needing Gmail.
            </p>
          </div>

          {authError && (
            <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg leading-relaxed">
              {authError}
            </div>
          )}

          <form onSubmit={handleInitialAdminSetup} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Administrator Full Name *
              </label>
              <input
                type="text"
                required
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                placeholder="e.g. Mahmood Ahmad"
                className="w-full px-3.5 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Admin Username *
                </label>
                <input
                  type="text"
                  required
                  value={setupUsername}
                  onChange={(e) =>
                    setSetupUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))
                  }
                  placeholder="admin"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Contact Email (Optional)
                </label>
                <input
                  type="email"
                  value={setupEmail}
                  onChange={(e) => setSetupEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  App Password (min 6) *
                </label>
                <div className="relative">
                  <input
                    type={showSetupPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    className="w-full px-3.5 py-2 pr-9 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSetupPassword((s) => !s)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400"
                    aria-label="Toggle setup password visibility"
                  >
                    {showSetupPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Confirm Password *
                </label>
                <input
                  type={showSetupPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={setupConfirm}
                  onChange={(e) => setSetupConfirm(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={settingUpAdmin}
              className="w-full py-2.5 px-4 text-sm font-medium rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              {settingUpAdmin ? 'Initializing Super Admin...' : 'Create Super Admin & Enter Workspace'}
            </button>
          </form>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
            <span className="truncate">{user.email}</span>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="text-slate-700 dark:text-slate-300 font-medium hover:underline shrink-0 ml-2"
            >
              Switch Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cloudGateStatus === 'needs_app_login') {
    const loginBrand = companyProfile?.companyName || 'PowerSoft360-CRM';
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-6 shadow-sm">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2.5 rounded-xl bg-white border border-slate-200/80 dark:border-slate-700 px-3 py-2 shadow-2xs">
              <img
                src={APP_ICON_URL}
                alt="PowerSoft360-CRM"
                className="h-10 w-10 rounded-lg object-contain shrink-0"
              />
              <img
                src={activeCompanyLogo}
                alt={loginBrand}
                title={loginBrand}
                className="h-9 w-auto max-w-[180px] object-contain"
              />
            </div>
            <div className="text-[11px] font-semibold tracking-wide text-indigo-600 dark:text-indigo-400">
              {isMobileUrl ? 'POWERSOFT360-CRM · EMPLOYEE MOBILE SIGN IN' : 'APPLICATION CREDENTIAL LOGIN'}
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isMobileUrl
              ? 'Enter the Employee Mobile Username & Password issued by HR to access your attendance, payslips, leaves, and ID card.'
              : 'Sign in with your Application Username & Password (Admin, Staff, or Employee Mobile).'}
          </p>

          {authError && (
            <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg leading-relaxed">
              {authError}
            </div>
          )}

          <form onSubmit={handleCredentialSignIn} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Application Username / Login ID
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={loginIdentifier}
                onChange={(e) => setLoginIdentifier(e.target.value)}
                placeholder={isMobileUrl ? 'e.g. chand.bibi' : `e.g. ${authBootstrap?.adminUsername || 'admin'} or bilal.finance`}
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Application Password
              </label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your application password"
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 px-4 text-sm font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {signingIn ? 'Verifying Credentials...' : 'Sign In to Application'}
            </button>
          </form>

          {isAdminAccount && !isMobileUrl && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setRecError(null);
                  if (!recResetUsername) {
                    setRecResetUsername(loginIdentifier || authBootstrap?.adminUsername || '');
                  }
                  setRecoveryOpen((prev) => !prev);
                }}
                className="w-full py-2 px-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 transition-colors"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                {recoveryOpen
                  ? 'Hide Super Admin Recovery'
                  : 'Changed role or locked out? Reset / Create Super Admin'}
              </button>

              {recoveryOpen && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/70 space-y-3">
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('reset');
                        setRecError(null);
                      }}
                      className={`py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors ${
                        recoveryMode === 'reset'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Reset to Super Admin
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('create');
                        setRecError(null);
                      }}
                      className={`py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors ${
                        recoveryMode === 'create'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      New Super Admin
                    </button>
                  </div>

                  {recError && (
                    <div className="p-2.5 text-[11px] bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                      {recError}
                    </div>
                  )}

                  {recoveryMode === 'reset' ? (
                    <div className="space-y-2.5">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        Verified as Cloud Owner (<span className="font-mono">{user.email}</span>). Restore any demoted logon back to <strong>Super Admin</strong>.
                      </p>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Username to Reset *
                        </label>
                        <input
                          type="text"
                          value={recResetUsername}
                          onChange={(e) => setRecResetUsername(e.target.value)}
                          placeholder={authBootstrap?.adminUsername || 'e.g. admin'}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          New Password (optional — leave blank to keep)
                        </label>
                        <div className="relative">
                          <input
                            type={recShowPwd ? 'text' : 'password'}
                            value={recResetNewPwd}
                            onChange={(e) => setRecResetNewPwd(e.target.value)}
                            placeholder="Optional 6+ char password"
                            className="w-full px-3 py-2 pr-9 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => setRecShowPwd((s) => !s)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            aria-label={recShowPwd ? 'Hide password' : 'Show password'}
                          >
                            {recShowPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={recBusy}
                        onClick={() => handleResetToSuperAdmin()}
                        className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {recBusy ? 'Restoring...' : 'Reset to Super Admin & Sign In'}
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleCreateSuperAdmin} className="space-y-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Full Name *
                        </label>
                        <input
                          type="text"
                          required
                          value={recCreateName}
                          onChange={(e) => setRecCreateName(e.target.value)}
                          placeholder="e.g. Mahmood Ahmad"
                          className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          New Super Admin Username *
                        </label>
                        <input
                          type="text"
                          required
                          value={recCreateUsername}
                          onChange={(e) =>
                            setRecCreateUsername(
                              e.target.value.toLowerCase().replace(/[^a-z0-9._@-]/g, '')
                            )
                          }
                          placeholder="e.g. super.admin"
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Password (min 6 chars) *
                        </label>
                        <div className="relative">
                          <input
                            type={recShowPwd ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={recCreatePwd}
                            onChange={(e) => setRecCreatePwd(e.target.value)}
                            placeholder="Minimum 6 characters"
                            className="w-full px-3 py-2 pr-9 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => setRecShowPwd((s) => !s)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            aria-label={recShowPwd ? 'Hide password' : 'Show password'}
                          >
                            {recShowPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={recBusy}
                        className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        {recBusy ? 'Creating...' : 'Create Super Admin & Sign In'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
            <span className="truncate">Cloud: {user.email}</span>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="text-slate-700 dark:text-slate-300 font-medium hover:underline shrink-0 ml-2"
            >
              Disconnect Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cloudGateStatus === 'unauthorized_cloud') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 space-y-5 shadow-sm">
          <div className="text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 mx-auto flex items-center justify-center">
              <Smartphone className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold">Employee Direct Sign In</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Google account <strong className="font-mono">{user.email}</strong> is not a Workspace connector. Sign in directly below using your <strong>Employee User ID &amp; Password</strong> (no Gmail needed):
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg leading-relaxed">
              {authError}
            </div>
          )}

          <form onSubmit={handleDirectEmployeeSignIn} className="space-y-3 text-left">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Employee User ID
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={loginIdentifier}
                onChange={(e) => setLoginIdentifier(e.target.value)}
                placeholder="e.g. chand.bibi"
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your mobile password"
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {signingIn ? 'Signing In...' : 'Sign In as Employee'}
            </button>
          </form>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                await signOut(auth);
                await handleConnectGoogleWorkspace();
              }}
              className="w-full py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Switch Google
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Disconnect
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (sessionMode === 'disabled_account' || cloudGateStatus === 'disabled_account') {
    const isDirectUser = (user.email || '').toLowerCase().endsWith(`@${APP_AUTH_DOMAIN}`);
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-7 space-y-5 text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold">Application Account Suspended</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Access for <strong className="font-mono">@{activeUsername || formatDisplayUsername(user.email)}</strong> has been marked suspended or inactive by your Administrator.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {!isDirectUser && (
              <button
                type="button"
                onClick={handleLockSwitchAppUser}
                className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                Switch Application User
              </button>
            )}
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              {isDirectUser ? 'Sign Out & Return to Login' : 'Disconnect Google Workspace'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (sessionMode === 'unlinked_mobile' || cloudGateStatus === 'unlinked_mobile') {
    const isDirectUser = (user.email || '').toLowerCase().endsWith(`@${APP_AUTH_DOMAIN}`);
    const displayId = isDirectUser ? `@${formatDisplayUsername(user.email)}` : user.email;
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F4F8] dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-7 space-y-5 text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 mx-auto flex items-center justify-center">
            <Smartphone className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold">Mobile Profile Not Linked Yet</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Signed in as <strong className="font-mono">{displayId}</strong>, which is not matched to an active Employee Profile with Mobile Login enabled.
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {isDirectUser
                ? `Ask HR to open HR & Payroll -> Employees -> Edit on your profile, enable Mobile Login, and ensure Mobile User ID is set to ${formatDisplayUsername(user.email)}.`
                : `Ask HR to open HR & Payroll -> Employees -> Edit on your profile, check Enable Mobile Login, and set Linked Gmail (or Email) to ${user.email}.`}
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => resolveCloudConnection(user)}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              Retry Link Check
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {isDirectUser ? 'Sign Out & Try Another User ID' : 'Switch Account / Sign Out'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if ((mobilePreviewEmpId || (isMobileUrl && isActualSuperAdmin)) && employees.length > 0) {
    const targetEmp =
      employees.find((e) => e.id === mobilePreviewEmpId) ||
      employees.find((e) => e.mobileLoginEnabled) ||
      employees[0];
    if (targetEmp) {
      const previewTodos = todos.filter(
        (t) =>
          t.assignedEmployeeId === targetEmp.id ||
          (Boolean(targetEmp.mobileUsername) && t.assignedToUsername === targetEmp.mobileUsername)
      );
      return (
        <EmployeeMobileApp
          uid={user.uid}
          employee={targetEmp}
          mobileConfig={hrMobileConfig}
          companyProfile={companyProfile}
          attendance={attendance}
          payrolls={payrolls}
          loans={loans}
          leaveTypes={leaveTypes}
          leaveAssignments={leaveAssignments}
          employeeLeaves={employeeLeaves}
          claims={employeeClaims}
          todos={previewTodos}
          onSignOut={handleLockSwitchAppUser}
          isAdminPreview
          allEmployees={employees}
          onSwitchPreviewEmployee={(empId) => setMobilePreviewEmpId(empId)}
          onExitMobilePreview={() => {
            setMobilePreviewEmpId(null);
            if (isMobileUrl && typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              url.searchParams.delete('mode');
              window.history.replaceState({}, '', url.toString());
            }
          }}
        />
      );
    }
  }

  const activeLabel =
    activeModule === 'proposals'
      ? 'Proposals & Agreements'
      : MODULE_LABELS.find((m) => m.key === activeModule)?.label || 'Analytics Dashboard';
  const isWorkspaceAdmin = (!previewRoleId && isActualSuperAdmin) || effectiveRole?.id === 'role_super_admin';
  const displayCompanyName = companyProfile?.companyName || 'PowerSoft360-CRM';
  const actorName =
    currentStaffProfile?.displayName ||
    appSession?.displayName ||
    user.displayName ||
    activeUsername ||
    'Workspace User';
  const actorEmail =
    currentStaffProfile?.email ||
    resolveAppLoginEmail(activeUsername) ||
    user.email ||
    'user@powersoft360-crm.app';
  const effectiveNextLetterSeq = Math.max(
    hrLetterNextSeq,
    hrLetters.reduce((max, item) => {
      const parsed = parseInt((item.letterNumber || '').replace(/^LT-/, ''), 10);
      return !Number.isNaN(parsed) && parsed >= max ? parsed + 1 : max;
    }, 1)
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 print:block print:min-h-0 print:h-auto print:bg-white print:text-black">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden print:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Collapsible Desktop Rail / Mobile Drawer) */}
      <aside
        className={`print:hidden fixed lg:static inset-y-0 left-0 z-50 w-64 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        } shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-all duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          <div
            className={`h-16 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 shrink-0 ${
              sidebarCollapsed ? 'px-5 justify-between lg:px-2 lg:justify-center' : 'px-4 justify-between'
            }`}
          >
            {sidebarCollapsed && (
              <img
                src={APP_ICON_URL}
                alt={displayCompanyName}
                title={displayCompanyName}
                className="hidden lg:block w-8 h-8 rounded-lg object-contain shrink-0"
              />
            )}
            <div className={`flex items-center min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <div
                className="inline-flex items-center gap-2 rounded-lg bg-white border border-slate-200/70 dark:border-slate-700 px-2 py-1 max-w-full"
                title={displayCompanyName}
              >
                <img
                  src={APP_ICON_URL}
                  alt="PowerSoft360-CRM"
                  className="w-7 h-7 rounded-md object-contain shrink-0"
                />
                <img
                  src={activeCompanyLogo}
                  alt={displayCompanyName}
                  className="h-7 w-auto max-w-[136px] object-contain"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                className="hidden lg:inline-flex p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                title={sidebarCollapsed ? 'Show left menu' : 'Hide left menu'}
                aria-label={sidebarCollapsed ? 'Show left menu' : 'Hide left menu'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="lg:hidden p-1.5 rounded-md text-slate-500"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search Menu Option (Full input when expanded, search icon only when hidden/collapsed) */}
          <div className={`px-3 pt-3 shrink-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={navSearchInputRef}
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Search menu..."
                className="w-full pl-8 pr-7 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-400/20"
                aria-label="Search left menu"
              />
              {navSearch && (
                <button
                  type="button"
                  onClick={() => setNavSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Clear menu search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {sidebarCollapsed && (
            <div className="hidden lg:flex justify-center px-2 pt-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSidebarCollapsed(false);
                  setTimeout(() => navSearchInputRef.current?.focus(), 80);
                }}
                title={navSearch.trim() ? `Search menu (${navSearch})` : 'Search menu'}
                aria-label="Search menu"
                className={`w-10 h-10 flex items-center justify-center rounded-lg border transition-colors ${
                  navSearch.trim()
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
          )}

          <nav className="p-3 space-y-1 overflow-y-auto flex-1">
            {filteredModules.map((mod) => {
              const Icon = NAV_ICONS[mod.key];
              const isActive =
                activeModule === mod.key || (mod.key === 'proposals' && activeModule === 'agreements');
              return (
                <button
                  key={mod.key}
                  type="button"
                  onClick={() => {
                    if (mod.key === 'rbac') {
                      setRbacInitialTab('users_rights');
                    }
                    setActiveModule(mod.key);
                    setSidebarOpen(false);
                  }}
                  title={mod.label}
                  aria-label={mod.label}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    sidebarCollapsed ? 'lg:justify-center lg:px-2' : ''
                  } ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className={sidebarCollapsed ? 'truncate lg:hidden' : 'truncate'}>{mod.label}</span>
                  {mod.key === 'inbox' &&
                    !sidebarCollapsed &&
                    conversations.reduce((s, c) => s + (c.unreadCount || 0), 0) > 0 && (
                      <span className="ml-auto px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-mono tabular-nums font-semibold">
                        {conversations.reduce((s, c) => s + (c.unreadCount || 0), 0)}
                      </span>
                    )}
                </button>
              );
            })}
            {filteredModules.length === 0 && (
              <div
                className={`px-3 py-4 text-center text-xs text-slate-400 ${
                  sidebarCollapsed ? 'lg:hidden' : ''
                }`}
              >
                No matching menu items
              </div>
            )}
          </nav>
        </div>

        {/* User & RBAC Role Perspective Footer */}
        <div
          className={`border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0 ${
            sidebarCollapsed ? 'p-4 lg:p-2' : 'p-4'
          }`}
        >
          {isAdminAccount && !isActualSuperAdmin && (
            <button
              type="button"
              onClick={() => openSuperAdminRecovery('reset', activeUsername)}
              className={`w-full py-2 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-colors ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
              title="Restore Super Admin Access or Create New Super Admin"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Restore Super Admin</span>
            </button>
          )}

          {isActualSuperAdmin && (
            <div className={sidebarCollapsed ? 'lg:hidden' : ''}>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Preview Role Perspective
              </label>
              <select
                value={previewRoleId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setPreviewRoleId(nextId);
                  setActiveModule('dashboard');
                }}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-950"
              >
                <option value="">Super Admin (Actual)</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    Simulate: {r.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <div className="text-xs font-semibold truncate">{actorName}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {effectiveRole?.name || 'Staff'} · @{activeUsername}
              </div>
            </div>
            <div
              className={`flex items-center gap-1 shrink-0 ${
                sidebarCollapsed ? 'lg:flex-col lg:w-full' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setPwdError(null);
                  setPwdSuccess(null);
                  setPasswordModalOpen(true);
                }}
                className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Change Application Password"
                aria-label="Change Application Password"
              >
                <KeyRound className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleLockSwitchAppUser}
                className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Lock & Switch Application User"
                aria-label="Lock & Switch Application User"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="p-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Disconnect Google Workspace"
                aria-label="Disconnect Google Workspace"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col print:block print:min-h-0">
        {/* Top Bar Contract */}
        <header className="print:hidden h-16 px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-600 dark:text-slate-300"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:inline-flex p-1.5 -ml-2 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              title={sidebarCollapsed ? 'Show left menu' : 'Hide left menu'}
              aria-label={sidebarCollapsed ? 'Show left menu' : 'Hide left menu'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>{displayCompanyName}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton compact />
            {getModulePerms('rbac').view && (
              <button
                type="button"
                onClick={() => {
                  setRbacInitialTab('company_profile');
                  setActiveModule('rbac');
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                Company Profile
              </button>
            )}
            {employees.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstMobile =
                    employees.find((e) => e.mobileLoginEnabled) || employees[0];
                  if (firstMobile) setMobilePreviewEmpId(firstMobile.id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 whitespace-nowrap"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Employee Mobile App
              </button>
            )}
            {/* Notification Center Bell & Popover */}
            <div className="relative" ref={notifDrawerRef}>
              <button
                type="button"
                onClick={() => setNotifDrawerOpen((o) => !o)}
                className={`relative inline-flex items-center gap-1.5 p-2 rounded-lg border transition-colors ${
                  totalNotificationCount > 0
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100/80'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
                title="To-Do & Invoice Due Date Notifications"
                aria-label="Open notifications"
              >
                {totalNotificationCount > 0 ? (
                  <BellRing className="w-4 h-4" />
                ) : (
                  <Bell className="w-4 h-4" />
                )}
                {totalNotificationCount > 0 && (
                  <span className="text-[11px] font-bold font-mono tabular-nums px-1.5 py-0.5 rounded bg-rose-600 text-white leading-none">
                    {totalNotificationCount}
                  </span>
                )}
              </button>

              {notifDrawerOpen && (
                <div className="absolute right-0 mt-2 w-[360px] sm:w-[420px] max-h-[80vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Notifications ({totalNotificationCount})
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {triggeredTodoAlerts.length} task alert(s) · {activeInvoiceDueAlerts.length} invoice due alert(s)
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateNotifPrefs({
                            ...notifPrefs,
                            soundEnabled: !notifPrefs.soundEnabled,
                          })
                        }
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                        title={notifPrefs.soundEnabled ? 'Mute alert chime' : 'Enable alert chime'}
                      >
                        {notifPrefs.soundEnabled ? (
                          <Volume2 className="w-3.5 h-3.5" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifDrawerOpen(false)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Close notifications"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                    {/* Section 1: Invoice Due Date Notifications */}
                    <div className="p-3 space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Invoice Due Date Alerts ({activeInvoiceDueAlerts.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModule('invoicing');
                            setNotifDrawerOpen(false);
                          }}
                          className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          Open Invoicing
                        </button>
                      </div>

                      {activeInvoiceDueAlerts.length === 0 ? (
                        <div className="px-2 py-3 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                          No overdue or upcoming due invoices right now.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {activeInvoiceDueAlerts.slice(0, 6).map((alert) => (
                            <div
                              key={alert.invoice.id}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {alert.bucket === 'overdue' ? (
                                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                    ) : (
                                      <CalendarClock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    )}
                                    <span className="truncate">{alert.invoice.customerName}</span>
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                                    {alert.invoice.invoiceNumber} · Due {alert.invoice.dueDate} ·{' '}
                                    <span
                                      className={
                                        alert.bucket === 'overdue'
                                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                          : 'text-amber-700 dark:text-amber-400 font-semibold'
                                      }
                                    >
                                      {alert.label}
                                    </span>
                                  </div>
                                </div>
                                <span className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                                  {formatCurrency(alert.invoice.balanceDue)}
                                </span>
                              </div>
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const today = todayIso();
                                    handleUpdateNotifPrefs({
                                      ...notifPrefs,
                                      dismissedInvoiceDateMap: {
                                        ...notifPrefs.dismissedInvoiceDateMap,
                                        [alert.invoice.id]: today,
                                      },
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                                >
                                  <Check className="w-3 h-3" />
                                  Acknowledge
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveModule('invoicing');
                                    setNotifDrawerOpen(false);
                                  }}
                                  className="px-2 py-1 text-[11px] font-medium rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                                >
                                  View
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Section 2: To-Do Task Reminders */}
                    <div className="p-3 space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          To-Do Reminders ({triggeredTodoAlerts.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveModule('todos');
                            setNotifDrawerOpen(false);
                          }}
                          className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          Open To-Do List
                        </button>
                      </div>

                      {triggeredTodoAlerts.length === 0 ? (
                        <div className="px-2 py-3 text-xs text-slate-500 dark:text-slate-400">
                          No triggered task reminders at this moment.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {triggeredTodoAlerts.slice(0, 6).map((item) => (
                            <div
                              key={item.todo.id}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
                            >
                              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {item.todo.title}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                {item.todo.priority} · Due {item.todo.dueDate}
                                {item.todo.dueTime ? ` ${item.todo.dueTime}` : ''}
                              </div>
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => snoozeTodoNotification(item.todo.id, 15)}
                                  className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                                >
                                  Snooze 15m
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleTodoStatus(item.todo, 'Completed')}
                                  className="px-2 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700"
                                >
                                  Mark Done
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('todos');
                        setNotifDrawerOpen(false);
                      }}
                      className="text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-indigo-600"
                    >
                      Manage To-Do List &amp; Alert Settings →
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto print:block print:p-0 print:max-w-none">
          {bootingWorkspace ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center text-sm text-slate-500">
              Synchronizing Chart of Accounts, projects, and ledger records...
            </div>
          ) : (
            <>
              {isAdminAccount && !isActualSuperAdmin && (
                <div className="print:hidden mb-5 p-4 rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/30 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                        Cloud Owner Recovery Available
                      </div>
                      <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                        You are signed in via Google Owner (<span className="font-mono">{user.email}</span>), while logon <strong className="font-mono">@{activeUsername}</strong> currently uses <strong>{effectiveRole?.name || 'Staff'}</strong> rights.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={recBusy}
                      onClick={() =>
                        handleResetToSuperAdmin(
                          appSession?.targetId || currentStaffProfile?.id || user.uid,
                          activeUsername
                        )
                      }
                      className="px-3.5 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {recBusy ? 'Restoring...' : `Reset @${activeUsername} to Super Admin`}
                    </button>
                    <button
                      type="button"
                      onClick={() => openSuperAdminRecovery('create', activeUsername)}
                      className="px-3.5 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-xs font-medium hover:bg-amber-100/60 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Create New Super Admin
                    </button>
                  </div>
                </div>
              )}

              {activeModule === 'inbox' && (
                <InboxSocialView
                  uid={user.uid}
                  actorName={actorName}
                  conversations={conversations}
                  customers={customers}
                  invoices={invoices}
                  staffUsers={staffUsers}
                  companyProfile={companyProfile}
                  permissions={getModulePerms('inbox')}
                  onNavigateModule={setActiveModule}
                  onShowAlertBanner={(title, message, tone) =>
                    showAlertBanner(title, message, tone, { actionModule: 'inbox' })
                  }
                  metaStatus={metaStatus}
                  onRefreshMetaStatus={refreshMetaStatus}
                  onSyncMetaEventsNow={syncMetaWebhookQueue}
                />
              )}

              {activeModule === 'todos' && (
                <TodosView
                  uid={user.uid}
                  actorName={actorName}
                  activeUsername={activeUsername}
                  todos={todos}
                  invoices={invoices}
                  customers={customers}
                  projects={projects}
                  employees={employees}
                  staffUsers={staffUsers}
                  permissions={getModulePerms('todos')}
                  invoicingPermissions={getModulePerms('invoicing')}
                  prefs={notifPrefs}
                  onUpdatePrefs={handleUpdateNotifPrefs}
                  onRequestBrowserPermission={requestBrowserNotificationPermission}
                  invoiceDueAlerts={invoiceDueAlerts}
                  triggeredTodoAlerts={triggeredTodoAlerts}
                  onNavigateModule={setActiveModule}
                  onShowAlertBanner={(title, message, tone) =>
                    showAlertBanner(title, message, tone)
                  }
                />
              )}

              {activeModule === 'dashboard' && (
                <DashboardView
                  customers={customers}
                  projects={projects}
                  milestones={milestones}
                  allocations={allocations}
                  subscriptions={subscriptions}
                  invoices={invoices}
                  accounts={accounts}
                  employees={employees}
                  payrolls={payrolls}
                  journalEntries={journalEntries}
                  attendance={attendance}
                  loans={loans}
                  employeeLeaves={employeeLeaves}
                  claims={employeeClaims}
                  onNavigate={setActiveModule}
                  onDispatchReminder={async (inv) => {
                    const cust = customers.find((c) => c.id === inv.customerId);
                    await sendPaymentReminder(user.uid, inv, cust, 'Manual Dispatch');
                  }}
                  permissions={getModulePerms('invoicing')}
                />
              )}

              {activeModule === 'accounting' && (
                <AccountingView
                  key="accounting"
                  uid={user.uid}
                  accounts={accounts}
                  customers={customers}
                  journalEntries={journalEntries}
                  invoices={invoices}
                  payments={payments}
                  projects={projects}
                  subscriptions={subscriptions}
                  bankAccounts={bankAccounts}
                  permissions={getModulePerms('accounting')}
                  isAdmin={isWorkspaceAdmin}
                  actorName={actorName}
                  companyProfile={companyProfile}
                />
              )}

              {activeModule === 'cash_book' && (
                <CashBankBookView
                  key="cash_book"
                  uid={user.uid}
                  accounts={accounts}
                  journalEntries={journalEntries}
                  permissions={getModulePerms('cash_book')}
                  isAdmin={isWorkspaceAdmin}
                  initialBookMode="Cash"
                  lockBookMode
                  companyProfile={companyProfile}
                />
              )}

              {activeModule === 'bank_book' && (
                <CashBankBookView
                  key="bank_book"
                  uid={user.uid}
                  accounts={accounts}
                  journalEntries={journalEntries}
                  permissions={getModulePerms('bank_book')}
                  isAdmin={isWorkspaceAdmin}
                  initialBookMode="Bank"
                  lockBookMode
                  companyProfile={companyProfile}
                />
              )}

              {activeModule === 'journal_entries' && (
                <AccountingView
                  key="journal_entries"
                  uid={user.uid}
                  accounts={accounts}
                  customers={customers}
                  journalEntries={journalEntries}
                  invoices={invoices}
                  payments={payments}
                  projects={projects}
                  subscriptions={subscriptions}
                  bankAccounts={bankAccounts}
                  permissions={getModulePerms('journal_entries')}
                  isAdmin={isWorkspaceAdmin}
                  actorName={actorName}
                  initialTab="journals"
                  hideSubTabs
                  companyProfile={companyProfile}
                />
              )}

              {activeModule === 'services' && (
                <ServiceItemsView
                  uid={user.uid}
                  serviceItems={serviceItems}
                  permissions={getModulePerms('services')}
                />
              )}

              {(activeModule === 'proposals' || activeModule === 'agreements') && (
                <ProposalsView
                  uid={user.uid}
                  actorName={companyProfile?.defaultSignerName || actorName}
                  proposals={proposals}
                  proposalDrafts={proposalDrafts}
                  agreements={agreements}
                  customers={customers}
                  projects={projects}
                  accounts={accounts}
                  bankAccounts={bankAccounts}
                  permissions={getModulePerms('proposals')}
                  agreementPermissions={getModulePerms('agreements')}
                  initialTab={activeModule === 'agreements' ? 'agreements' : undefined}
                  onNavigateModule={setActiveModule}
                  companyProfile={companyProfile}
                />
              )}

              {activeModule === 'projects' && (
                <ProjectsView
                  uid={user.uid}
                  projectDefinitions={projectDefinitions}
                  projects={projects}
                  customers={customers}
                  milestones={milestones}
                  allocations={allocations}
                  employees={employees}
                  accounts={accounts}
                  permissions={getModulePerms('projects')}
                />
              )}

              {activeModule === 'subscriptions' && (
                <SubscriptionsView
                  uid={user.uid}
                  subscriptions={subscriptions}
                  customers={customers}
                  projects={projects}
                  accounts={accounts}
                  invoices={invoices}
                  bankAccounts={bankAccounts}
                  companyProfile={companyProfile}
                  journalEntries={journalEntries}
                  permissions={getModulePerms('subscriptions')}
                  isAdmin={isWorkspaceAdmin}
                  onEditInvoice={handleEditCompleteInvoice}
                  onOpenInvoicing={() => setActiveModule('invoicing')}
                  onRunAutoSchedule={runSubscriptionAutoScheduleNow}
                  lastAutoScheduleInfo={lastAutoScheduleInfo}
                />
              )}

              {activeModule === 'invoicing' && (
                <InvoicingView
                  uid={user.uid}
                  invoices={invoices}
                  bankAccounts={bankAccounts}
                  customers={customers}
                  projects={projects}
                  serviceItems={serviceItems}
                  accounts={accounts}
                  journalEntries={journalEntries}
                  reminderLogs={reminderLogs}
                  employees={employees}
                  allocations={allocations}
                  attendance={attendance}
                  permissions={getModulePerms('invoicing')}
                  isAdmin={isWorkspaceAdmin}
                  onOpenUnpost={() => setActiveModule('unpost')}
                  companyProfile={companyProfile}
                  initialEditInvoiceId={editingInvoiceIdToOpen}
                  onClearInitialEditInvoice={() => setEditingInvoiceIdToOpen(null)}
                />
              )}

              {activeModule === 'hr_payroll' && (
                <HrPayrollView
                  uid={user.uid}
                  actorName={actorName}
                  actorEmail={actorEmail}
                  isAdmin={isWorkspaceAdmin}
                  employees={employees}
                  attendance={attendance}
                  loans={loans}
                  payrolls={payrolls}
                  accounts={accounts}
                  permissions={getModulePerms('hr_payroll')}
                  hrLetters={hrLetters}
                  hrLetterConfig={hrLetterConfig}
                  nextLetterSequence={effectiveNextLetterSeq}
                  leaveTypes={leaveTypes}
                  leaveAssignments={leaveAssignments}
                  employeeLeaves={employeeLeaves}
                  claims={employeeClaims}
                  hrMobileConfig={hrMobileConfig}
                  companyProfile={companyProfile}
                  onOpenMobilePreview={(empId) => setMobilePreviewEmpId(empId)}
                />
              )}

              {activeModule === 'unpost' && (
                <UnpostView
                  invoices={invoices}
                  payments={payments}
                  journalEntries={journalEntries}
                  payrolls={payrolls}
                  loans={loans}
                  accounts={accounts}
                  permissions={getModulePerms('unpost')}
                  isAdmin={isWorkspaceAdmin}
                  onEditInvoice={handleEditCompleteInvoice}
                />
              )}

              {activeModule === 'rbac' && (
                <RolesAccessView
                  key={`rbac_${rbacInitialTab}`}
                  uid={user.uid}
                  actorName={actorName}
                  isAdmin={isWorkspaceAdmin}
                  roles={roles}
                  staffUsers={staffUsers}
                  auditLogs={auditLogs}
                  companyProfile={companyProfile}
                  permissions={getModulePerms('rbac')}
                  currentUserEmail={actorEmail}
                  activeUsername={activeUsername}
                  initialSubTab={rbacInitialTab}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Change My Password Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600" />
                <h3 className="text-base font-semibold">Change Application Password</h3>
              </div>
              <button type="button" onClick={() => setPasswordModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Account: <span className="font-mono text-slate-700 dark:text-slate-300">@{activeUsername}</span>
            </p>
            {pwdError && (
              <div className="p-2.5 text-xs rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
                {pwdError}
              </div>
            )}
            {pwdSuccess && (
              <div className="p-2.5 text-xs rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
                {pwdSuccess}
              </div>
            )}
            <form onSubmit={handleSelfPasswordChange} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Current Password *</label>
                <input
                  type={showPwdFields ? 'text' : 'password'}
                  required
                  value={curPwd}
                  onChange={(e) => setCurPwd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">New Password (min 6 chars) *</label>
                <input
                  type={showPwdFields ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Confirm New Password *</label>
                <input
                  type={showPwdFields ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPwdFields}
                  onChange={(e) => setShowPwdFields(e.target.checked)}
                />
                Show passwords
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pwdBusy}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {pwdBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Cloud Owner Super Admin Recovery Modal */}
      {recoveryOpen && cloudGateStatus === 'ready' && isAdminAccount && (
        <div className="print:hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-base font-semibold">Super Admin Recovery</h3>
              </div>
              <button
                type="button"
                onClick={() => setRecoveryOpen(false)}
                aria-label="Close recovery dialog"
              >
                <X className="w-4 h-4 text-slate-400 hover:text-slate-600" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  setRecoveryMode('reset');
                  setRecError(null);
                }}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors ${
                  recoveryMode === 'reset'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Reset Existing User
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecoveryMode('create');
                  setRecError(null);
                }}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors ${
                  recoveryMode === 'create'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create New Super Admin
              </button>
            </div>

            {recError && (
              <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                {recError}
              </div>
            )}

            {recoveryMode === 'reset' ? (
              <div className="space-y-3 text-sm">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Promote an existing application username back to <strong>Super Admin</strong> and activate it immediately.
                </p>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Application Username *</label>
                  <input
                    type="text"
                    value={recResetUsername}
                    onChange={(e) => setRecResetUsername(e.target.value)}
                    placeholder={activeUsername || authBootstrap?.adminUsername || 'e.g. admin'}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    New Password (optional — leave blank to keep current)
                  </label>
                  <div className="relative">
                    <input
                      type={recShowPwd ? 'text' : 'password'}
                      value={recResetNewPwd}
                      onChange={(e) => setRecResetNewPwd(e.target.value)}
                      placeholder="Leave blank to keep existing password"
                      className="w-full pl-3 pr-10 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => setRecShowPwd((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label={recShowPwd ? 'Hide password' : 'Show password'}
                    >
                      {recShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setRecoveryOpen(false)}
                    className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={recBusy}
                    onClick={() => handleResetToSuperAdmin()}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {recBusy ? 'Restoring...' : 'Reset to Super Admin'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateSuperAdmin} className="space-y-3 text-sm">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Display Name *</label>
                  <input
                    type="text"
                    required
                    value={recCreateName}
                    onChange={(e) => setRecCreateName(e.target.value)}
                    placeholder="e.g. Mahmood Ahmad"
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">New Super Admin Username *</label>
                  <input
                    type="text"
                    required
                    value={recCreateUsername}
                    onChange={(e) =>
                      setRecCreateUsername(
                        e.target.value.toLowerCase().replace(/[^a-z0-9._@-]/g, '')
                      )
                    }
                    placeholder="e.g. super.admin"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Contact Email (optional)</label>
                  <input
                    type="email"
                    value={recCreateEmail}
                    onChange={(e) => setRecCreateEmail(e.target.value)}
                    placeholder={user.email || 'admin@company.com'}
                    className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Initial Password (min 6 chars) *</label>
                  <div className="relative">
                    <input
                      type={recShowPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={recCreatePwd}
                      onChange={(e) => setRecCreatePwd(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full pl-3 pr-10 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => setRecShowPwd((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label={recShowPwd ? 'Hide password' : 'Show password'}
                    >
                      {recShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setRecoveryOpen(false)}
                    className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={recBusy}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {recBusy ? 'Creating...' : 'Create & Switch to Super Admin'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      {/* Live In-App To-Do & Invoice Due Notification Banner */}
      {bannerAlert && (
        <div className="print:hidden fixed bottom-5 right-5 z-50 max-w-sm w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing
                className={`w-4 h-4 shrink-0 ${
                  bannerAlert.tone === 'danger'
                    ? 'text-rose-600'
                    : bannerAlert.tone === 'warning'
                    ? 'text-amber-600'
                    : 'text-indigo-600'
                }`}
              />
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {bannerAlert.title}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBannerAlert(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {bannerAlert.message}
          </p>
          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {bannerAlert.todo && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (bannerAlert.todo) {
                      snoozeTodoNotification(bannerAlert.todo.id, 15);
                    }
                    setBannerAlert(null);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                >
                  Snooze 15m
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (bannerAlert.todo) {
                      toggleTodoStatus(bannerAlert.todo, 'Completed');
                    }
                    setBannerAlert(null);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  Mark Done
                </button>
              </>
            )}
            {bannerAlert.actionModule && (
              <button
                type="button"
                onClick={() => {
                  if (bannerAlert.actionModule) setActiveModule(bannerAlert.actionModule);
                  setBannerAlert(null);
                }}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              >
                Open
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
